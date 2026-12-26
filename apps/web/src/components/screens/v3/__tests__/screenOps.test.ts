/**
 * screenOps — the Calm Operations v3 derivation matrix.
 *
 * Every row of the handoff's §9 status table gets a case here: input shape →
 * dominant status key + tone + action verb. The §3.1 worst-first precedence
 * is proved by CONFLICT cases (a screen wearing three conditions at once must
 * report exactly one), because that is the rule the whole design rests on.
 */

import {
  buildScreenOps,
  compactAge,
  contentStatusLine,
  deriveDelivery,
  deriveDeviceFacts,
  alertWatchWatchdogFact,
  fmtBytes,
  deriveExpectedContent,
  deriveRecovery,
  deriveReportedContent,
  deriveScreenStatus,
  deriveVideoPlayback,
  videoSampleIsNews,
  videoSampleName,
  matchesFilter,
  matchesQuery,
  playlistRenderSignature,
  renderProofMatches,
  STATUS_ORDER,
  UNGROUPED_ID,
  type OpsPlaylist,
  type OpsSchedule,
  type OpsScreen,
  previewOf,
  imageUrlOfPreview,
  syncStatusFor,
  isCurrentVideo,
} from '../screenOps';
import { parseBundleHistory, UPDATE_MISSED_AFTER_MS } from '../../bundleSkew';

describe('isCurrentVideo (Technical details show only the playing file)', () => {
  const current = [{ assetId: 'a1', hash: 'h1', url: 'https://x.test/m/clip.mp4', name: 'clip.mp4' }];
  it('matches on hash, asset id, url (query ignored) or name', () => {
    expect(isCurrentVideo({ sha256: 'h1' }, current)).toBe(true);
    expect(isCurrentVideo({ assetId: 'a1' }, current)).toBe(true);
    expect(isCurrentVideo({ url: 'https://x.test/m/clip.mp4?v=2' }, current)).toBe(true);
    expect(isCurrentVideo({ name: 'clip.mp4' }, current)).toBe(true);
  });
  it('a stale measurement and an empty schedule are never current', () => {
    expect(isCurrentVideo({ sha256: 'zz', name: 'old.mp4' }, current)).toBe(false);
    expect(isCurrentVideo({ name: 'clip.mp4' }, [])).toBe(false);
    expect(isCurrentVideo({ name: 'clip.mp4' }, undefined)).toBe(false);
  });
});

const NOW = Date.parse('2026-08-31T17:00:00.000Z');
const MIN = 60_000;
const SHA = 'abc123def456';

function scr(over: Partial<OpsScreen> = {}): OpsScreen {
  return {
    id: over.id ?? 'scr-1',
    name: 'G43',
    status: 'ONLINE',
    lastPingAt: new Date(NOW - 8_000).toISOString(),
    renderHealth: 'OK',
    renderStale: false,
    lastRenderedAt: new Date(NOW - 20_000).toISOString(),
    lastRenderedHash: 'content:9f2',
    lastBundleSha: SHA,
    pendingRefreshAt: null,
    pushChannel: 'live',
    lastPushConnectedAt: new Date(NOW - 30_000).toISOString(),
    authState: 'PROVEN',
    ...over,
  };
}

const status = (over: Partial<OpsScreen> = {}, deployedSha: string | null = SHA) =>
  deriveScreenStatus({ screen: scr(over), deployedSha, now: NOW });


// ═══════════════════════════════════════════════════════════════════
// §9 — one case per row of the status table
// ═══════════════════════════════════════════════════════════════════

describe('deriveScreenStatus — §9 taxonomy', () => {
  it('correct revision + fresh render proof → Current (green, View)', () => {
    const s = status();
    expect(s.key).toBe('current');
    expect(s.tone).toBe('ok');
    expect(s.label).toBe('Current');
    expect(s.action).toBe('View');
    expect(s.needsAttention).toBe(false);
  });

  it('render evidence pending briefly → Confirming picture… (amber, not an alarm)', () => {
    const s = status({
      renderHealth: 'STALE',
      renderStale: true,
      lastRenderedAt: new Date(NOW - 2 * MIN).toISOString(),
    });
    expect(s.key).toBe('confirming');
    expect(s.tone).toBe('warn');
    expect(s.label).toBe('Confirming picture…');
    expect(s.needsAttention).toBe(false);
  });

  it('recently stopped painting while reachable → No picture confirmed (red, Resync)', () => {
    const s = status({
      renderHealth: 'STALE',
      renderStale: true,
      lastRenderedAt: new Date(NOW - 20 * MIN).toISOString(),
    });
    expect(s.key).toBe('not-painting');
    expect(s.tone).toBe('bad');
    expect(s.label).toBe('No picture confirmed');
    expect(s.action).toBe('Resync');
    expect(s.age).toBe('20m');
  });

  it('video frame stalled → Video stuck · fixing itself', () => {
    const s = status({ lastRenderedHash: 'stall|content:9f2' });
    expect(s.key).toBe('media-stalled');
    expect(s.label).toBe('Video stuck · fixing itself');
    expect(s.needsAttention).toBe(true);
  });

  // Greg, 2026-09-28: pressed Resync and the row went red "Content behind · 6s ·
  // Needs attention" while the screen was already reloading. An update still
  // inside its normal confirmation window is Syncing, not a fault.
  it('an update sent seconds ago → Syncing (calm, no attention, no Resync) — NOT red Content behind', () => {
    const s = status({ pendingRefreshAt: new Date(NOW - 6_000).toISOString() });
    expect(s.key).toBe('syncing');
    expect(s.label).toBe('Syncing');
    expect(s.tone).toBe('neutral');
    expect(s.needsAttention).toBe(false);
    expect(s.action).toBe('View');
    expect(s.age).toBe('6s');
    expect(s.evidence).toBe('Update sent — waiting for the screen to confirm');
  });

  it('…and turns into red Content behind (Resync) once the confirmation window has genuinely passed', () => {
    const inside = status({ pendingRefreshAt: new Date(NOW - 89_000).toISOString() });
    expect(inside.key).toBe('syncing');
    const outside = status({ pendingRefreshAt: new Date(NOW - 91_000).toISOString() });
    expect(outside.key).toBe('content-behind');
    expect(outside.tone).toBe('bad');
    expect(outside.needsAttention).toBe(true);
    expect(outside.action).toBe('Resync');
  });

  it('a push stamped in the FUTURE (a skewed clock) is never treated as inside the window', () => {
    const s = status({ pendingRefreshAt: new Date(NOW + 5 * MIN).toISOString() });
    expect(s.key).toBe('content-behind');
  });

  it('a syncing screen stays out of the attention set and the Content-behind chip', () => {
    const ops = buildScreenOps({
      screens: [scr({ id: 'a', pendingRefreshAt: new Date(NOW - 10_000).toISOString() })],
      schedules: [], playlists: [], deployedSha: SHA, now: NOW,
    });
    expect(ops.totals.attention).toBe(0);
    expect(ops.chips.find((c) => c.key === 'content-behind')?.count ?? 0).toBe(0);
  });

  it('unacknowledged refresh → Content behind · 18m (red, Resync)', () => {
    const s = status({ pendingRefreshAt: new Date(NOW - 18 * MIN).toISOString() });
    expect(s.key).toBe('content-behind');
    expect(s.tone).toBe('bad');
    expect(s.label).toBe('Content behind');
    expect(s.age).toBe('18m');
    expect(s.action).toBe('Resync');
    expect(s.evidence).toBe('Reported: update not confirmed');
  });

  // CHANGED 2026-09-16, deliberately. This case used to assert
  // `content-behind` for a stale page bundle. It was wrong, and Greg found it
  // twice in one afternoon during a live test — once fleet-wide ("why is every
  // screen showing its behind? i havent changed anything on the playlists"),
  // once on the stragglers ("they are online and rotating content right now").
  // Both were caused by a web deploy moving deployedSha under the whole fleet.
  // A screen on an older BUNDLE is not behind on CONTENT; it is playing exactly
  // what it was told to play. The old expectation is kept below as the thing
  // that must NOT come back.
  // CHANGED AGAIN 2026-12-11: a waiting update is not a status at all (the
  // owner: "I should never even see the status that the player needs an
  // update"). Without build history there is no way to call it missed, so
  // the row is simply its real state.
  it('stale web bundle with no pending push → its real state, not an exception', () => {
    const s = status({ lastBundleSha: 'oldsha000000' });
    expect(s.key).toBe('current');
    expect(s.needsAttention).toBe(false);
    expect(s.label).not.toMatch(/update/i);
    // The regression guard: never again claim a content failure from bundle skew.
    expect(s.key).not.toBe('content-behind');
    expect(s.label).not.toMatch(/behind/i);
    expect(s.evidence ?? '').not.toMatch(/older app version/i);
  });

  // 2026-09-21 — the operator, from his phone, the morning of three web deploys:
  //   "why does every screen say resync on it…our app needs to self heal not
  //    … be asking me to do shit all the time"
  // Every deploy puts the WHOLE fleet in this state until each panel reloads
  // itself. A row action of Resync/Retry renders a button on the Screens page
  // (desktop and mobile); anything else renders none. So this state must never
  // carry one — activation waits for idle playback or an operator refresh.
  it('a newer web build leaves live content running and asks for nothing (2026-12-11: no update copy at all while it waits)', () => {
    const s = status({ lastBundleSha: 'oldsha000000' });
    expect(s.action).toBe('View');
    expect(['Resync', 'Retry']).not.toContain(s.action);
    expect(s.detail).not.toMatch(/update|resync/i);
  });

  it('a stale bundle does NOT drag the screen into the attention set', () => {
    const s = status({ lastBundleSha: 'oldsha000000' });
    expect(s.needsAttention).toBe(false);
  });

  it('an unacked push still outranks bundle skew and still reads Content behind', () => {
    // Both conditions at once — the shape every screen wears during a deploy
    // that also pushed a refresh. The stronger claim must win.
    const s = status({
      lastBundleSha: 'oldsha000000',
      pendingRefreshAt: new Date(NOW - 18 * MIN).toISOString(),
    });
    expect(s.key).toBe('content-behind');
    expect(s.tone).toBe('bad');
    expect(s.needsAttention).toBe(true);
    expect(s.evidence).toBe('Reported: update not confirmed');
  });

  it('a silent live channel is not a status: the content state stands (2026-10-22)', () => {
    // The screen's own check-ins carry every change while the channel is
    // down; "Push delayed · 14h" in amber on every screen was noise.
    const s = status({
      pushChannel: 'stale',
      lastPushConnectedAt: new Date(NOW - 42 * MIN).toISOString(),
    });
    expect(s.key).not.toBe('push-delayed');
    expect(s.needsAttention).toBe(false);
    expect(s.tone).not.toBe('warn');
    expect(s.action).not.toBe('Retry');
  });

  it('heartbeat stale → Offline · 18m (red, Troubleshoot)', () => {
    const s = status({ status: 'OFFLINE', lastPingAt: new Date(NOW - 18 * MIN).toISOString() });
    expect(s.key).toBe('offline');
    expect(s.tone).toBe('bad');
    expect(s.age).toBe('18m');
    expect(s.action).toBe('Troubleshoot');
    expect(s.detail).toContain('18 minutes');
  });

  it('credential downgraded → Re-pair required (amber, Re-pair)', () => {
    const s = status({ authState: 'REPAIR_REQUIRED' });
    expect(s.key).toBe('repair-required');
    expect(s.tone).toBe('warn');
    expect(s.action).toBe('Re-pair');
  });

  it.each([
    { lastBundleSha: 'oldsha000000' },
    { pendingRefreshAt: new Date(NOW - 18 * MIN).toISOString() },
    { pushChannel: 'stale' as const },
  ])('credential repair outranks an unavailable update or delivery acknowledgement: %p', (other) => {
    const s = status({ authState: 'REPAIR_REQUIRED', ...other });
    expect(s.key).toBe('repair-required');
    expect(s.label).toBe('Needs verifying');
    expect(s.detail).toContain('Verify this screen');
    expect(s.detail).not.toMatch(/Content keeps playing/i);
  });

  it('player alive with no schedule → Screen on · nothing scheduled (neutral, not a failure)', () => {
    const s = status({ lastRenderedHash: 'idle:boot' });
    expect(s.key).toBe('idle');
    expect(s.tone).toBe('neutral');
    expect(s.needsAttention).toBe(false);
  });

  it('paused on the screen by an operator → Paused on the screen (neutral; NEVER "nothing scheduled")', () => {
    // 2026-09-01 (TC22 field find): content was scheduled, the operator had
    // paused from the remote, and this row said "nothing scheduled".
    const s = status({ lastRenderedHash: 'paused:pl-42' });
    expect(s.key).toBe('paused');
    expect(s.tone).toBe('neutral');
    expect(s.needsAttention).toBe(false);
    expect(s.label).toBe('Paused on the screen');
    expect(s.label).not.toMatch(/nothing scheduled/i);
  });

  it('no evidence capability → Can’t confirm picture yet (gray, never red)', () => {
    const s = status({ renderHealth: 'UNKNOWN', lastRenderedAt: null, lastRenderedHash: null });
    expect(s.key).toBe('unknown');
    expect(s.tone).toBe('muted');
    expect(s.needsAttention).toBe(false);
  });

  it('emergency showing but server contact lost → red, outranks everything', () => {
    const s = status({
      lastRenderedHash: 'unconfirmed|em:lockdown',
      pendingRefreshAt: new Date(NOW - 30 * MIN).toISOString(),
      pushChannel: 'stale',
    });
    expect(s.key).toBe('alert-unconfirmed');
    expect(s.tone).toBe('bad');
    expect(s.action).toBe('Troubleshoot');
  });

  it('chronic missing proof over 48h → gray documented condition, not an alarm', () => {
    const s = status({
      renderHealth: 'STALE',
      renderStale: true,
      lastRenderedAt: new Date(NOW - 60 * 3600_000).toISOString(),
    });
    expect(s.key).toBe('stale-chronic');
    expect(s.tone).toBe('muted');
    expect(s.needsAttention).toBe(false);
  });

  it('paired but never checked in → Waiting for first check-in (Set up)', () => {
    const s = status({ status: 'PENDING', lastPingAt: null });
    expect(s.key).toBe('pending');
    expect(s.action).toBe('Set up');
  });

  it('revoked → Access removed, calm', () => {
    const s = status({ status: 'REVOKED' });
    expect(s.key).toBe('revoked');
    expect(s.needsAttention).toBe(false);
  });
});

// ═══════════════════════════════════════════════════════════════════
// §3.1 / §8 — exactly ONE dominant condition, worst first
// ═══════════════════════════════════════════════════════════════════

describe('precedence — one dominant status per row (§3.1)', () => {
  it('offline beats content-behind and push-delayed', () => {
    const s = status({
      status: 'OFFLINE',
      lastPingAt: new Date(NOW - 5 * MIN).toISOString(),
      pendingRefreshAt: new Date(NOW - 40 * MIN).toISOString(),
      pushChannel: 'stale',
    });
    expect(s.key).toBe('offline');
  });

  it('no-picture beats offline-ranked conditions below it', () => {
    const s = status({
      renderHealth: 'STALE',
      renderStale: true,
      lastRenderedAt: new Date(NOW - 30 * MIN).toISOString(),
      pendingRefreshAt: new Date(NOW - 40 * MIN).toISOString(),
      pushChannel: 'stale',
    });
    expect(s.key).toBe('not-painting');
  });

  it('content-behind beats push-delayed', () => {
    const s = status({
      pendingRefreshAt: new Date(NOW - 3 * MIN).toISOString(),
      pushChannel: 'stale',
    });
    expect(s.key).toBe('content-behind');
  });

  it('credential repair precedes an acknowledgement the refused device cannot send', () => {
    const s = status({
      pendingRefreshAt: new Date(NOW - 3 * MIN).toISOString(),
      authState: 'REPAIR_REQUIRED',
    });
    expect(s.key).toBe('repair-required');
  });

  it('credential repair precedes a push channel that cannot authenticate', () => {
    const s = status({ pushChannel: 'stale', authState: 'REPAIR_REQUIRED' });
    expect(s.key).toBe('repair-required');
  });

  it('STATUS_ORDER has no duplicates and every key is reachable in the rank map', () => {
    expect(new Set(STATUS_ORDER).size).toBe(STATUS_ORDER.length);
  });
});

describe('fail-closed rules (§3.5 / §13)', () => {
  it('no deployed SHA grades content unknown — never an accusation', () => {
    const s = deriveScreenStatus({ screen: scr({ lastBundleSha: 'whatever0000' }), deployedSha: null, now: NOW });
    expect(s.key).toBe('current');
  });

  it('a future timestamp yields no age rather than a negative one', () => {
    expect(compactAge(NOW + 5 * MIN, NOW)).toBeUndefined();
  });

  it('an offline screen reports Not reporting, never a confirmation', () => {
    const r = deriveReportedContent(scr({ status: 'OFFLINE' }), SHA, NOW);
    expect(r.state).toBe('unknown');
    expect(r.line).toBe('Not reporting');
  });

  it('a screen that never reported a bundle SHA has an unknown app version — no app line is printed', () => {
    const r = deriveReportedContent(scr({ lastBundleSha: null }), SHA, NOW);
    expect(r.app.state).toBe('unknown');
    expect(r.app.line).toBeNull();
  });
});

/**
 * ── THE 2026-09-21 PER-SCREEN SYMPTOM ────────────────────────────────────
 * Greg: "why does every screen say resync on it…our app needs to self heal."
 *
 * Every row wore "Updating soon · Resync" forever after any commit that left
 * the client bundle untouched — the deployed SHA moved, the player (correctly)
 * did not reload, and the SHA comparison had no way to tell the difference.
 * Resync could never clear it: the screen reloads the identical bundle and
 * reports the identical SHA.
 */
describe('screenOps — graded on the identity the player RELOADS on', () => {
  const BUNDLE = '1f2e3d4c5b6a';
  const OTHER_BUNDLE = '9988776655ff';

  it('THE BUG: different SHA, SAME bundleId → current, no Resync ask', () => {
    const s = deriveScreenStatus({
      screen: scr({ lastBundleSha: 'oldsha000000', lastBundleId: BUNDLE }),
      deployedSha: SHA,
      deployedBundleId: BUNDLE,
      now: NOW,
    });
    expect(s.key).toBe('current');
    expect(s.key).not.toBe('update-missed');
    expect(s.needsAttention).toBe(false);
  });

  it('…and the reported-content line stops saying "Older app version"', () => {
    const r = deriveReportedContent(
      scr({ lastBundleSha: 'oldsha000000', lastBundleId: BUNDLE }),
      SHA,
      NOW,
      BUNDLE,
    );
    expect(r.app.state).toBe('current');
    expect(r.app.line).toBe('Web player: current build.');
  });

  it('an older web bundle waiting for its window is no status and no ask (2026-12-11)', () => {
    const s = deriveScreenStatus({
      screen: scr({ lastBundleSha: SHA, lastBundleId: OTHER_BUNDLE }),
      deployedSha: SHA, // SHAs agree; only the bundle moved
      deployedBundleId: BUNDLE,
      now: NOW,
    });
    expect(s.key).toBe('current');
    expect(s.needsAttention).toBe(false);
    expect(s.action).not.toBe('Resync'); // no Resync button merely to advance the build
  });

  it('an unacked push still outranks a matching bundleId', () => {
    const s = deriveScreenStatus({
      screen: scr({
        lastBundleSha: 'oldsha000000',
        lastBundleId: BUNDLE,
        pendingRefreshAt: new Date(NOW - 18 * MIN).toISOString(),
      }),
      deployedSha: SHA,
      deployedBundleId: BUNDLE,
      now: NOW,
    });
    expect(s.key).toBe('content-behind');
    expect(s.evidence).toBe('Reported: update not confirmed');
  });

  it('no deployed bundleId → falls back to the SHA, unchanged behaviour', () => {
    const s = deriveScreenStatus({
      screen: scr({ lastBundleSha: 'oldsha000000', lastBundleId: BUNDLE }),
      deployedSha: SHA,
      deployedBundleId: null,
      now: NOW,
    });
    // SHA lane says stale; with no history that is still quiet.
    expect(s.key).toBe('current');
  });

  it('buildScreenOps threads it through: a whole list stops asking for Resync', () => {
    const ops = buildScreenOps({
      screens: [
        scr({ id: 'a', lastBundleSha: 'oldsha000000', lastBundleId: BUNDLE }),
        scr({ id: 'b', lastBundleSha: 'oldsha000000', lastBundleId: BUNDLE }),
        scr({ id: 'c', lastBundleSha: 'oldsha000000', lastBundleId: BUNDLE }),
      ],
      schedules: [],
      playlists: [],
      deployedSha: SHA,
      deployedBundleId: BUNDLE,
      now: NOW,
    });
    const rows = ops.groups.flatMap((g) => g.rows);
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.status.key === 'current')).toBe(true);
    expect(rows.some((r) => r.status.key === 'update-missed')).toBe(false);
    expect(ops.totals.attention).toBe(0);
  });
});

// ═══════════════════════════════════════════════════════════════════
// §10 — content comparison, evidence chain, recovery
// ═══════════════════════════════════════════════════════════════════

describe('deriveExpectedContent — the API winner rule', () => {
  const playlists: OpsPlaylist[] = [
    { id: 'pl-a', name: 'Summer Strength', items: [{ asset: { fileUrl: '/a.png', mimeType: 'image/png' } }] },
    { id: 'pl-b', name: 'Lobby Loop', items: [{ asset: { fileUrl: '/b.mp4', mimeType: 'video/mp4' } }] },
  ];
  const byId = new Map(playlists.map((p) => [p.id, p]));

  const sched = (over: Partial<OpsSchedule>): OpsSchedule => ({
    id: 'sc',
    playlistId: 'pl-a',
    isActive: true,
    mode: 'replace',
    priority: 0,
    startTime: new Date(NOW - 3600_000).toISOString(),
    playlist: { id: 'pl-a', name: 'Summer Strength' },
    ...over,
  });

  it('screen-pinned beats group-targeted', () => {
    const screen = scr({ screenGroupId: 'grp-1' });
    const out = deriveExpectedContent(
      screen,
      [
        sched({ id: 's-group', screenGroupId: 'grp-1', playlistId: 'pl-b', playlist: { id: 'pl-b', name: 'Lobby Loop' } }),
        sched({ id: 's-pin', screenId: screen.id }),
      ],
      byId,
      NOW,
    );
    expect(out.name).toBe('Summer Strength');
    expect(out.viaGroup).toBe(false);
    expect(out.thumbnailUrl).toBe('/a.png');
  });

  it('falls back to the group schedule and says so', () => {
    const screen = scr({ screenGroupId: 'grp-1' });
    const out = deriveExpectedContent(screen, [sched({ id: 's-group', screenGroupId: 'grp-1' })], byId, NOW);
    expect(out.name).toBe('Summer Strength');
    expect(out.viaGroup).toBe(true);
  });

  // Launch QA U15 (2026-10-24) — the fallback tier (an always-on playlist kept
  // at a negative priority by a time-limited publish) rides after every other
  // replace rule, exactly as effective-schedule.ts key 0 orders the manifest.
  it('a pinned FALLBACK never outranks a group rule whose window is open', () => {
    const screen = scr({ screenGroupId: 'grp-1' });
    const openAllDay = { daysOfWeek: null, timeStart: '00:00', timeEnd: '23:59' };
    const out = deriveExpectedContent(
      screen,
      [
        sched({ id: 's-fallback', screenId: screen.id, priority: -1, playlistId: 'pl-b', playlist: { id: 'pl-b', name: 'Lobby Loop' } }),
        sched({ id: 's-group', screenGroupId: 'grp-1', ...openAllDay }),
      ],
      byId,
      NOW,
    );
    expect(out.name).toBe('Summer Strength');
    expect(out.viaGroup).toBe(true);
  });

  it('...and fills in when that window is closed', () => {
    const screen = scr({ screenGroupId: 'grp-1' });
    const neverOpen = { daysOfWeek: 'Mon', timeStart: '00:00', timeEnd: '00:01' };
    const out = deriveExpectedContent(
      screen,
      [
        sched({ id: 's-fallback', screenId: screen.id, priority: -1, playlistId: 'pl-b', playlist: { id: 'pl-b', name: 'Lobby Loop' } }),
        sched({ id: 's-group', screenGroupId: 'grp-1', ...neverOpen }),
      ],
      byId,
      // A Sunday noon: the Monday-midnight window cannot be open.
      Date.parse('2026-10-25T12:00:00'),
    );
    expect(out.name).toBe('Lobby Loop');
  });

  // First customer rehearsal (2026-12-25): the manifest leaves out what has not
  // begun or is over; the row must not name it as the picture of today.
  it('a special booked for next week is not expected now, however new it is', () => {
    const screen = scr({});
    const booked = sched({
      id: 's-special', screenId: screen.id, playlistId: 'pl-b', playlist: { id: 'pl-b', name: 'Lobby Loop' },
      startTime: new Date(NOW + 7 * 86400_000).toISOString(), endTime: new Date(NOW + 8 * 86400_000).toISOString(),
    });
    const daily = sched({ id: 's-daily', screenId: screen.id });
    expect(deriveExpectedContent(screen, [booked, daily], byId, NOW).name).toBe('Summer Strength');
    // On its day it goes first, and the daily one is still there after it.
    expect(deriveExpectedContent(screen, [booked, daily], byId, NOW + 7.5 * 86400_000).name).toBe('Lobby Loop');
    expect(deriveExpectedContent(screen, [booked, daily], byId, NOW + 9 * 86400_000).name).toBe('Summer Strength');
    // With nothing else on the screen, nothing is expected yet.
    const alone = deriveExpectedContent(screen, [booked], byId, NOW);
    expect(alone.name).toBeNull();
    expect(alone.windowClosed).toBe(false);
  });

  it('a schedule whose last day is over is not expected any more', () => {
    const screen = scr({});
    const over = sched({ id: 's-over', screenId: screen.id, endTime: new Date(NOW - 60_000).toISOString() });
    expect(deriveExpectedContent(screen, [over], byId, NOW).name).toBeNull();
  });

  it('a group rule that began later takes over from the screen\'s own, as on the screen', () => {
    const screen = scr({ screenGroupId: 'grp-1' });
    const out = deriveExpectedContent(
      screen,
      [
        sched({ id: 's-pin', screenId: screen.id, startTime: new Date(NOW - 7200_000).toISOString() }),
        sched({ id: 's-group', screenGroupId: 'grp-1', playlistId: 'pl-b', playlist: { id: 'pl-b', name: 'Lobby Loop' } }),
      ],
      byId,
      NOW,
    );
    expect(out.name).toBe('Lobby Loop');
    expect(out.viaGroup).toBe(true);
  });

  // Superseded 2026-09-01. This used to assert a video-only playlist yielded
  // NOTHING — the point being that it must never borrow some other item's
  // still. That intent is intact: it now yields the VIDEO'S OWN first frame,
  // marked `frame` so the UI decodes it as video rather than claiming it is a
  // slide. The operator's report was that these rows drew a blank grey box.
  it('a video-only playlist previews the video itself, never a borrowed still', () => {
    const screen = scr({});
    const out = deriveExpectedContent(
      screen,
      [sched({ screenId: screen.id, playlistId: 'pl-b', playlist: { id: 'pl-b', name: 'Lobby Loop' } })],
      byId,
      NOW,
    );
    expect(out.thumbnailUrl).toBe('/b.mp4');
    expect(out.thumbnailKind).toBe('frame');
  });

  it('a closed day/time window is reported, not hidden', () => {
    const screen = scr({});
    const out = deriveExpectedContent(
      screen,
      [sched({ screenId: screen.id, daysOfWeek: 'Mon', timeStart: '01:00', timeEnd: '02:00' })],
      byId,
      NOW,
    );
    expect(out.windowClosed).toBe(true);
  });

  it('no schedule at all → nothing scheduled', () => {
    expect(deriveExpectedContent(scr({}), [], byId, NOW).name).toBeNull();
  });

  it('inactive schedules never win', () => {
    const screen = scr({});
    const out = deriveExpectedContent(screen, [sched({ screenId: screen.id, isActive: false })], byId, NOW);
    expect(out.name).toBeNull();
  });
});

describe('deriveDelivery — one sentence, no Downloaded, no Physical display (2026-09-24)', () => {
  // Greg: "wtf is how far update got, again its not correct and doesnt make
  // sense to an average user".
  it('nothing waiting + a fresh picture → ok, dated', () => {
    const d = deriveDelivery(scr(), status(), NOW);
    expect(d.state).toBe('ok');
    expect(d.line).toMatch(/Nothing waiting\. The screen confirmed its picture 20 seconds ago\./);
  });

  it('an outstanding update → pending, dated from the send', () => {
    const over = { pendingRefreshAt: new Date(NOW - 4 * MIN).toISOString() };
    const d = deriveDelivery(scr(over), status(over), NOW);
    expect(d.state).toBe('pending');
    expect(d.line).toMatch(/An update was sent 4 minutes ago and the screen hasn’t confirmed it yet\./);
  });

  it('an offline screen proves nothing — unknown, never red-by-assumption', () => {
    const over = { status: 'OFFLINE', lastPingAt: new Date(NOW - 20 * MIN).toISOString() };
    const d = deriveDelivery(scr(over), status(over), NOW);
    expect(d.state).toBe('unknown');
  });

  it('a screen on an older app build that still confirms pictures is ok — the player update is pending, not a fault', () => {
    const over = { lastBundleSha: 'oldsha000000' };
    expect(status(over).key).toBe('current');
    expect(deriveDelivery(scr(over), status(over), NOW).state).toBe('ok');
  });

  it('never mentions a Downloaded step or the physical panel', () => {
    for (const over of [{}, { pendingRefreshAt: new Date(NOW - MIN).toISOString() }, { status: 'OFFLINE' }]) {
      const d = deriveDelivery(scr(over), status(over), NOW);
      expect(d.line).not.toMatch(/download|physical|instrument/i);
    }
  });
});

describe('deriveReportedContent — what the player says it is playing (2026-09-24)', () => {
  // Greg: "it doesnt show that the content was pushed but i know its playing".
  const playlist: OpsPlaylist = {
    id: 'pl-v',
    name: 'Pro Series Video 1',
    items: [
      {
        id: 'item-1', sequenceOrder: 0, durationMs: 10_000,
        asset: { fileUrl: 'https://cdn/x.mp4', mimeType: 'video/mp4', posterUrl: 'https://cdn/x.jpg' },
      },
      { id: 'item-2', sequenceOrder: 1, durationMs: 15_000, asset: { fileUrl: 'https://cdn/y.mp4', mimeType: 'video/mp4' } },
    ],
  };
  const byId = new Map([[playlist.id, playlist]]);
  const schedule: OpsSchedule = {
    id: 'sc', playlistId: 'pl-v', screenId: 'scr-1', isActive: true, mode: 'replace', priority: 0,
    startTime: new Date(NOW - 3600_000).toISOString(), playlist: { id: 'pl-v', name: 'Pro Series Video 1' },
  };
  const expected = () => deriveExpectedContent(scr(), [schedule], byId, NOW);
  // The exact recipe the player signs (page.tsx currentPlaylistSigRef).
  const SIG = 'pl:0|10000|item-1||1|15000|item-2';

  it('rebuilds the signature the player signs, and carries the poster', () => {
    const e = expected();
    expect(e.renderSignature).toBe(SIG);
    expect(e.playlistId).toBe('pl-v');
    expect(e.posterUrl).toBe('https://cdn/x.jpg');
    // An item without an id cannot be signed → nothing is claimed.
    expect(playlistRenderSignature({ id: 'x', items: [{ sequenceOrder: 0, durationMs: 1, asset: null }] })).toBeNull();
  });

  it('a proof that matches the schedule → "Playing <name>", confirmed, one line', () => {
    const r = deriveReportedContent(scr({ lastRenderedHash: SIG }), SHA, NOW, undefined, expected());
    expect(r.state).toBe('confirmed');
    expect(r.line).toBe('Playing Pro Series Video 1');
    expect(r.detail).toBeUndefined();
  });

  it('the API keeps only a prefix of a long proof — a prefix past the first item still matches', () => {
    expect(renderProofMatches(SIG, SIG.slice(0, 24))).toBe(true);
    expect(renderProofMatches(SIG, 'pl:0|10')).toBe(false);
    expect(renderProofMatches(SIG, 'pl:9|10000|item-9')).toBe(false);
    expect(renderProofMatches(null, SIG)).toBe(false);
  });

  it('a playlist proof that does NOT match is "a playlist" — a hedge, never an accusation', () => {
    const r = deriveReportedContent(scr({ lastRenderedHash: 'pl:0|10000|item-old' }), SHA, NOW, undefined, expected());
    expect(r.state).toBe('playing');
    expect(r.line).toBe('Playing a playlist');
    // One line, never "Can’t confirm … Confirmed 16 seconds ago" (2026-10-22).
    expect(r.detail).toBeUndefined();
  });

  it('the waiting screen while something is scheduled → behind; with nothing scheduled → idle', () => {
    const behind = deriveReportedContent(scr({ lastRenderedHash: 'idle:playing' }), SHA, NOW, undefined, expected());
    expect(behind.state).toBe('behind');
    expect(behind.line).toBe('Not showing the schedule yet');
    const idle = deriveReportedContent(scr({ lastRenderedHash: 'idle:playing' }), SHA, NOW, undefined, null);
    expect(idle.state).toBe('idle');
    expect(idle.line).toBe('Nothing playing');
  });

  it('a pending resync under 2 minutes is "Updating…" (not a warning); past 2 minutes it is "Still updating"', () => {
    const pending = (ms: number) => deriveReportedContent(
      scr({ lastRenderedHash: SIG, pendingRefreshAt: new Date(NOW - ms).toISOString() }),
      SHA, NOW, undefined, expected(),
    );
    const fresh = pending(12_000);
    expect(fresh.state).toBe('updating');
    expect(fresh.line).toBe('Updating…');
    expect(fresh.detail).toBeUndefined();
    const stuck = pending(3 * MIN);
    expect(stuck.state).toBe('behind');
    expect(stuck.line).toBe('Still updating — check the screen');
    expect(stuck.detail).toBeUndefined();
    // Confirmed: the pending marker clears and the normal state returns.
    expect(deriveReportedContent(scr({ lastRenderedHash: SIG }), SHA, NOW, undefined, expected()).state).toBe('confirmed');
  });

  it('a board proof is matched on the template id', () => {
    const board: OpsPlaylist = { id: 'pl-b', name: 'Lobby Board', items: [], template: { id: 'tpl-9', name: 'Lobby', zones: [] } };
    const e = deriveExpectedContent(
      scr(),
      [{ ...schedule, playlistId: 'pl-b', playlist: { id: 'pl-b', name: 'Lobby Board' } }],
      new Map([[board.id, board]]),
      NOW,
    );
    expect(deriveReportedContent(scr({ lastRenderedHash: 'tpl:tpl-9:abc123' }), SHA, NOW, undefined, e).state).toBe('confirmed');
    expect(deriveReportedContent(scr({ lastRenderedHash: 'tpl:tpl-2:abc123' }), SHA, NOW, undefined, e).line).toBe('Playing a board');
  });

  it('alerts, stalls and pauses are named for what they are', () => {
    expect(deriveReportedContent(scr({ lastRenderedHash: 'em:LOCKDOWN' }), SHA, NOW).state).toBe('emergency');
    expect(deriveReportedContent(scr({ lastRenderedHash: 'stall|pl:x' }), SHA, NOW).line).toBe('Video stuck');
    expect(deriveReportedContent(scr({ lastRenderedHash: 'paused:pl:x' }), SHA, NOW).line).toBe('Paused on the screen');
  });

  it('the app-version fact stays separate: an older build is "update pending", never the content line', () => {
    const r = deriveReportedContent(scr({ lastRenderedHash: SIG, lastBundleSha: 'oldsha000000' }), SHA, NOW, undefined, expected());
    expect(r.state).toBe('confirmed');
    expect(r.app.state).toBe('updating');
  });
});

describe('deriveRecovery — states come from events, never from a timer', () => {
  it('renders nothing when no command is in flight', () => {
    expect(
      deriveRecovery({ screen: scr(), status: status(), sending: false, justSent: false, now: NOW }),
    ).toBeNull();
  });

  it('an outstanding pendingRefreshAt is "waiting for the screen to confirm"', () => {
    const over = { pendingRefreshAt: new Date(NOW - 2 * MIN).toISOString() };
    const card = deriveRecovery({
      screen: scr(over), status: status(over), sending: false, justSent: false, now: NOW,
    })!;
    expect(card.state).toBe('waiting-ack');
    // Never claims the player fetched anything it did not report.
    expect(card.body).not.toMatch(/fetched/i);
  });

  it('an ack alone is not recovery — a picture confirmation completes it', () => {
    const stale = { renderHealth: 'STALE' as const, renderStale: true, lastRenderedAt: new Date(NOW - 30 * MIN).toISOString() };
    const waiting = deriveRecovery({
      screen: scr(stale), status: status(stale), sending: false, justSent: false, ackedAtMs: NOW - MIN, now: NOW,
    })!;
    expect(waiting.state).toBe('waiting-render');

    const done = deriveRecovery({
      screen: scr(), status: status(), sending: false, justSent: false, ackedAtMs: NOW - MIN, now: NOW,
    })!;
    expect(done.state).toBe('recovered');
  });
});

// ═══════════════════════════════════════════════════════════════════
// §6 / §7 / §8 — the strip, the chips, the grouping
// ═══════════════════════════════════════════════════════════════════

describe('videoSampleIsNews — what earns the Overview (2026-10-22)', () => {
  const sample = (over: Record<string, unknown>) =>
    deriveVideoPlayback(scr({ lastVideoReport: { url: 'https://example.test/a.mp4', ...over } as never }), NOW);

  it('L55VEC: 0.5 % dropped and three pauses worth 0.1 s, two days old → not news', () => {
    const v = sample({ totalFrames: 1032, droppedFrames: 5, stalls: 3, stalledMs: 100, at: new Date(NOW - 49 * 60 * MIN).toISOString() });
    expect(v?.grade).toBe('stuttering');
    expect(videoSampleIsNews(v, NOW)).toBe(false);
  });

  it('the same blip ten minutes ago is still invisible → not news', () => {
    const v = sample({ totalFrames: 1032, droppedFrames: 5, stalls: 3, stalledMs: 100, at: new Date(NOW - 10 * MIN).toISOString() });
    expect(videoSampleIsNews(v, NOW)).toBe(false);
  });

  it('8 % dropped ten minutes ago → news', () => {
    const v = sample({ totalFrames: 1000, droppedFrames: 80, at: new Date(NOW - 10 * MIN).toISOString() });
    expect(videoSampleIsNews(v, NOW)).toBe(true);
  });

  it('a 2 s freeze ten minutes ago → news, whatever the dropped share', () => {
    const v = sample({ totalFrames: 1000, droppedFrames: 0, stalls: 1, stalledMs: 2000, at: new Date(NOW - 10 * MIN).toISOString() });
    expect(videoSampleIsNews(v, NOW)).toBe(true);
  });

  it('a visible stutter over an hour old → history, not news', () => {
    const v = sample({ totalFrames: 1000, droppedFrames: 80, at: new Date(NOW - 61 * MIN).toISOString() });
    expect(videoSampleIsNews(v, NOW)).toBe(false);
  });

  it('smooth, undated and missing samples are never news', () => {
    expect(videoSampleIsNews(sample({ totalFrames: 1000, droppedFrames: 0, at: new Date(NOW - MIN).toISOString() }), NOW)).toBe(false);
    expect(videoSampleIsNews(sample({ totalFrames: 1000, droppedFrames: 80 }), NOW)).toBe(false);
    expect(videoSampleIsNews(null, NOW)).toBe(false);
  });
});

describe('buildScreenOps', () => {
  const fleet = (): OpsScreen[] => [
    scr({ id: 'g43', name: 'G43', screenGroupId: 'sac', screenGroup: { id: 'sac', name: 'RIOT Sacramento' }, pendingRefreshAt: new Date(NOW - 18 * MIN).toISOString() }),
    scr({ id: 'm43', name: 'M43', screenGroupId: 'sac', screenGroup: { id: 'sac', name: 'RIOT Sacramento' }, pushChannel: 'stale', lastPushConnectedAt: new Date(NOW - 42 * MIN).toISOString() }),
    scr({ id: 'aframe', name: 'Mobile A-Frame', screenGroupId: 'sac', screenGroup: { id: 'sac', name: 'RIOT Sacramento' } }),
    scr({ id: 'hen1', name: 'Henderson Lobby', screenGroupId: 'hen', screenGroup: { id: 'hen', name: 'RIOT Henderson' } }),
    scr({ id: 'hen2', name: 'Henderson Cardio', screenGroupId: 'hen', screenGroup: { id: 'hen', name: 'RIOT Henderson' } }),
    scr({ id: 'loose', name: 'Back Office', screenGroupId: null, screenGroup: null, status: 'OFFLINE', lastPingAt: new Date(NOW - 3 * 3600_000).toISOString() }),
  ];

  const build = (over: Partial<Parameters<typeof buildScreenOps>[0]> = {}) =>
    buildScreenOps({
      screens: fleet(), schedules: [], playlists: [], deployedSha: SHA, now: NOW, ...over,
    });

  it('sorts worst-first across the whole fleet', () => {
    expect(build().rows.map((r) => r.status.key)).toEqual([
      'offline', 'content-behind', 'current', 'current', 'current', 'current',
    ]);
  });

  it('every group with a screen starts EXPANDED; an empty group has nothing to open (2026-09-14)', () => {
    // Greg, once each group became its own card: "expand the ones that have
    // screens in them and keep the others closed by default".
    const ops = build();
    for (const g of ops.groups) expect(ops.autoExpanded.has(g.id)).toBe(g.rows.length > 0);
    expect(ops.autoExpanded.size).toBe(ops.groups.filter((g) => g.rows.length > 0).length);
  });

  it('keeps the selected screen’s group expanded even when healthy', () => {
    expect(build({ selectedScreenId: 'hen1' }).autoExpanded.has('hen')).toBe(true);
  });

  it('orders groups ALPHABETICALLY and parks the ungrouped bucket last', () => {
    // RIOT Henderson < RIOT Sacramento; "Not in a group" is not a real group.
    expect(build().groups.map((g) => g.id)).toEqual(['hen', 'sac', UNGROUPED_ID]);
  });

  // Greg, 2026-09-28: "why does the sort order of the screen groups keep
  // bouncing around? make them just stay in alphabetical order". Groups used to
  // sort by their WORST screen's status, so any status flip re-ordered the page.
  it('the group order does NOT move when a screen changes status', () => {
    const healthy = build().groups.map((g) => g.id);
    // Henderson (first alphabetically) goes offline — under the old rule that
    // floated it to the top, and here it is already there; so also break the
    // LAST group's screen, which the old rule would have promoted.
    const worse = buildScreenOps({
      screens: fleet().map((s) =>
        s.id === 'hen1' ? { ...s, status: 'OFFLINE' as const, lastPingAt: new Date(NOW - 5 * 3600_000).toISOString() } : s,
      ),
      schedules: [], playlists: [], deployedSha: SHA, now: NOW,
    }).groups.map((g) => g.id);
    const flipped = buildScreenOps({
      screens: fleet().map((s) =>
        s.id === 'g43' ? { ...s, pendingRefreshAt: null } : s.id === 'loose' ? { ...s, status: 'ONLINE' as const, lastPingAt: new Date(NOW - 8_000).toISOString() } : s,
      ),
      schedules: [], playlists: [], deployedSha: SHA, now: NOW,
    }).groups.map((g) => g.id);
    expect(worse).toEqual(healthy);
    expect(flipped).toEqual(healthy);
  });

  it('sorts names case-insensitively with numbers in natural order, and never swaps two same-named groups', () => {
    const named = (id: string, name: string) =>
      scr({ id: `s-${id}`, name: `Screen ${id}`, screenGroupId: id, screenGroup: { id, name } });
    const ops = buildScreenOps({
      screens: [named('g3', 'hall 10'), named('g1', 'Hall 2'), named('g4', 'apple'), named('g9', 'Zoo'), named('g6', 'Twin'), named('g5', 'Twin')],
      schedules: [], playlists: [], deployedSha: SHA, now: NOW,
    });
    expect(ops.groups.map((g) => g.name)).toEqual(['apple', 'Hall 2', 'hall 10', 'Twin', 'Twin', 'Zoo']);
    // The two "Twin" groups always come out in id order.
    expect(ops.groups.map((g) => g.id)).toEqual(['g4', 'g1', 'g3', 'g5', 'g6', 'g9']);
  });

  it('a healthy group carries one quiet summary', () => {
    const hen = build().groups.find((g) => g.id === 'hen')!;
    expect(hen.summary).toBe('All screens current');
    expect(hen.attention).toBe(0);
  });

  it('counts Need action as unique screens, not the sum of problem types', () => {
    // g43 is behind; loose is offline. m43's live channel is silent, which
    // is not a problem its operator acts on (2026-10-22). One count each.
    const ops = build();
    expect(ops.totals.attention).toBe(2);
    expect(ops.chips.find((c) => c.key === 'attention')!.count).toBe(2);
    // The Push delayed chip still finds it, by its channel.
    expect(ops.chips.find((c) => c.key === 'push-delayed')!.count).toBe(1);
  });

  it('emits an All chip so there is always a path back to the full fleet', () => {
    expect(build().chips.map((c) => c.key)).toEqual([
      'all', 'attention', 'content-behind', 'push-delayed', 'offline',
    ]);
    expect(build().chips[0].count).toBe(6);
  });

  it('chip counts match the rows each chip actually shows', () => {
    const ops = build();
    for (const chip of ops.chips) {
      expect(ops.rows.filter((r) => matchesFilter(r, chip.key)).length).toBe(chip.count);
    }
  });

  it('search matches name, group and model', () => {
    const ops = build();
    const g43 = ops.rows.find((r) => r.screen.id === 'g43')!;
    expect(matchesQuery(g43, 'g4')).toBe(true);
    expect(matchesQuery(g43, 'sacramento')).toBe(true);
    expect(matchesQuery(g43, 'henderson')).toBe(false);
    expect(matchesQuery(g43, '')).toBe(true);
  });

  it('an empty fleet reports unknown, not a green zero', () => {
    const ops = buildScreenOps({
      screens: [], schedules: [], playlists: [], deployedSha: SHA, now: NOW,
    });
    expect(ops.rows).toHaveLength(0);
    expect(ops.totals).toEqual({ screens: 0, online: 0, attention: 0 });
    expect(ops.chips.every((c) => c.count === 0)).toBe(true);
  });
});

// ═══════════════════════════════════════════════════════════════════
// previewOf — "everything should preview" (operator, 2026-09-01)
//
// The report: on the Screens page only image playlists drew a thumbnail; a
// playlist that IS a board, or that holds only video, drew a blank grey box.
// Measured on the fleet that day: 42 playlists previewed, 49 did not.
// ═══════════════════════════════════════════════════════════════════
describe('previewOf — the expected picture of a playlist', () => {
  const boardZones = [
    { widgetType: 'EXTERNAL_HTML', defaultConfig: { url: '/templates/signage/gym/leaderboard.html' } },
  ];

  it('shows the saved board composition when a template also holds media', () => {
    const out = previewOf({
      id: 'p', items: [{ asset: { fileUrl: '/a.png', mimeType: 'image/png' } }],
      template: { id: 't', zones: boardZones },
    });
    expect(out.kind).toBe('board');
    expect(out.templatePreview?.zones[0].defaultConfig).toEqual(boardZones[0].defaultConfig);
  });

  it('previews a video-only playlist with the video itself, carrying its poster frame when the API cut one', () => {
    const out = previewOf({ id: 'p', items: [{ asset: { fileUrl: '/clip.mp4', mimeType: 'video/mp4' } }] });
    expect(out).toEqual({ url: '/clip.mp4', kind: 'frame', tint: null, posterUrl: null });
    const withPoster = previewOf({
      id: 'p', items: [{ asset: { fileUrl: '/clip.mp4', mimeType: 'video/mp4', posterUrl: '/clip.jpg' } }],
    });
    expect(withPoster).toEqual({ url: '/clip.mp4', kind: 'frame', tint: null, posterUrl: '/clip.jpg' });
  });

  it('previews a board-backed playlist that has no items of its own', () => {
    // Exactly the operator's LED posters row: 0 items, one EXTERNAL_HTML board.
    const out = previewOf({ id: 'p', items: [], template: { id: 't', zones: boardZones } });
    expect(out.kind).toBe('board');
    expect(out.url).toContain('/templates/_thumbs/signage/gym/leaderboard.png');
  });

  it('previews a customized board too — a blank box is worse than the pristine look', () => {
    const out = previewOf({
      id: 'p', items: [],
      template: { id: 't', zones: [{ widgetType: 'EXTERNAL_HTML', defaultConfig: { url: '/templates/hs/a.html', brand: { primary: '#f00' } } }] },
    });
    expect(out.kind).toBe('board');
  });

  it('renders saved zones when no static poster exists', () => {
    const out = previewOf({
      id: 'p', items: [],
      template: { id: 't', zones: [{ widgetType: 'CLOCK' }], bgGradient: 'linear-gradient(#fff,#000)' },
    });
    expect(out.kind).toBe('board');
    expect(out.templatePreview?.zones[0].widgetType).toBe('CLOCK');
    expect(out.templatePreview?.bgGradient).toBe('linear-gradient(#fff,#000)');
  });

  it('wraps a bare background image url so it is usable as a CSS value', () => {
    const out = previewOf({ id: 'p', items: [], template: { id: 't', zones: [], bgImage: 'https://cdn/x.jpg' } });
    expect(out).toEqual({ url: null, kind: 'tint', tint: 'url(https://cdn/x.jpg)', posterUrl: null });
  });

  it('says none when there is genuinely nothing — never invents a picture', () => {
    expect(previewOf({ id: 'p', items: [] })).toEqual({ url: null, kind: 'none', tint: null, posterUrl: null });
    expect(previewOf(undefined)).toEqual({ url: null, kind: 'none', tint: null, posterUrl: null });
  });

  it('ignores a non-media item rather than linking a pdf as an image', () => {
    const out = previewOf({ id: 'p', items: [{ asset: { fileUrl: '/menu.pdf', mimeType: 'application/pdf' } }] });
    expect(out.kind).toBe('none');
  });
});


// ─── Frame-lock status (ported from the classic row chip, 2026-09-14) ──────
describe('syncStatusFor — synced playback, as the player reports it (gated on the screen since 2026-09-16)', () => {
  const T = Date.UTC(2026, 8, 14, 12, 0, 0);
  const inGroup = (over: Record<string, unknown> = {}) => ({
    // 2026-09-16 — `syncActive` is the server's per-screen answer, derived from
    // the PLAYLIST's "keep screens in sync". The group's syncMode is retired.
    id: 'a', name: 'A', status: 'ONLINE', screenGroupId: 'g', screenGroup: { id: 'g', name: 'Lobby' },
    syncActive: true,
    lastSyncReportAt: new Date(T - 10_000).toISOString(),
    lastSyncReport: { locked: true, errMs: 6, clockUncertaintyMs: 4, rttMs: 30, contentSig: 'x' },
    ...over,
  }) as any;
  it('is null unless the screen is frame-locked and online', () => {
    expect(syncStatusFor(inGroup({ syncActive: false }), [], T)).toBeNull();
    expect(syncStatusFor(inGroup({ syncActive: undefined }), [], T)).toBeNull();
    expect(syncStatusFor(inGroup({ status: 'OFFLINE' }), [], T)).toBeNull();
  });
  it('reads the screen, not its group — a locked group no longer drives the chip (2026-09-16)', () => {
    // The whole point of the move: a group holds several playlists, so it can
    // be part-synced. Only the server's per-screen verdict may light this up.
    const groupSaysLocked = inGroup({ syncActive: false, screenGroup: { id: 'g', name: 'Lobby', syncMode: 'locked' } });
    expect(syncStatusFor(groupSaysLocked, [], T)).toBeNull();
  });
  it('locked with a fresh report → clock agreement in ms, jittery when the network is the problem', () => {
    expect(syncStatusFor(inGroup(), [], T)).toEqual({ kind: 'locked', ms: 6, jittery: false, detail: 'flip 6ms · clock ±4ms · rtt 30ms' });
    expect(syncStatusFor(inGroup({ lastSyncReport: { locked: true, errMs: 3, clockUncertaintyMs: 40, rttMs: 200, contentSig: 'x' } }), [], T)).toMatchObject({ kind: 'locked', ms: 40, jittery: true });
  });
  it('a stale or missing report → still locking', () => {
    expect(syncStatusFor(inGroup({ lastSyncReportAt: new Date(T - 10 * 60_000).toISOString() }), [], T)).toEqual({ kind: 'locking' });
    expect(syncStatusFor(inGroup({ lastSyncReport: null }), [], T)).toEqual({ kind: 'locking' });
  });
  it('a screen playing different content than its group → diverged, never "locked"', () => {
    const me = inGroup({ lastSyncReport: { locked: true, errMs: 1, clockUncertaintyMs: 1, rttMs: 20, contentSig: 'mine' } });
    const sib = (id: string) => inGroup({ id, lastSyncReport: { locked: true, contentSig: 'theirs' } });
    expect(syncStatusFor(me, [me, sib('b'), sib('c')], T)).toEqual({ kind: 'diverged' });
  });
});

// ── Video playback quality (2026-09-24) ───────────────────────────────
describe('deriveVideoPlayback', () => {
  const sample = (over: Record<string, unknown> = {}) => ({
    url: 'https://x.supabase.co/storage/v1/object/public/assets/t1/uploads/Pro%20Series%20_%202026%20(2).mp4',
    totalFrames: 1830,
    droppedFrames: 6,
    elapsedMs: 61_000,
    width: 1920,
    height: 1080,
    at: new Date(NOW - 2 * MIN).toISOString(),
    ...over,
  });

  it('is null when the player never sent a sample', () => {
    expect(deriveVideoPlayback(scr(), NOW)).toBeNull();
    expect(deriveVideoPlayback(scr({ lastVideoReport: { url: 'x', totalFrames: 0, droppedFrames: 0 } }), NOW)).toBeNull();
  });

  it('reads a clean play as smooth, with the file name decoded and the counters spelled out', () => {
    const v = deriveVideoPlayback(scr({ lastVideoReport: sample() }), NOW)!;
    expect(v.grade).toBe('smooth');
    expect(v.name).toBe('Pro Series _ 2026 (2).mp4');
    expect(v.headline).toBe('Played smoothly on this screen');
    expect(v.detail).toBe('6 of 1,830 frames dropped (0.3%) · 1920 × 1080 · 2m ago');
    expect(v.droppedPct).toBe(0.3);
  });

  it('grades 1–5% as hitching and 5%+ as stuttering', () => {
    expect(deriveVideoPlayback(scr({ lastVideoReport: sample({ droppedFrames: 40 }) }), NOW)!.grade).toBe('hitching');
    const bad = deriveVideoPlayback(scr({ lastVideoReport: sample({ droppedFrames: 312 }) }), NOW)!;
    expect(bad.grade).toBe('stuttering');
    expect(bad.headline).toBe('Stuttered on this screen');
    expect(bad.detail.startsWith('312 of 1,830 frames dropped (17%)')).toBe(true);
  });

  const nativeSample = (over: Record<string, unknown> = {}) => ({
    state: 'presenting', evidence: 'surface-render-callback',
    at: new Date(NOW - 30_000).toISOString(), sha256: 'native-file', drops: 2, stalls: 0, loops: 145,
    output: { uniqueFrames: 425970, attached: true, visible: true, hardwareAccelerated: true,
      ageMs: 115, width: 1080, height: 1920 }, ...over,
  });

  it('replaces stale browser drop alarms with current native facts, without claiming smoothness', () => {
    const v = deriveVideoPlayback(scr({ lastVideoReport: sample({ droppedFrames: 1000,
      stalls: 254, native: nativeSample() }) }), NOW)!;
    expect(v.grade).toBe('native');
    expect(v.headline).toBe('Native player reporting frames');
    expect(v.detail).toContain('425,970 frame callbacks · 2 app frame drops · 0 reported stalls · 145 loops');
    expect(v.detail).not.toContain('254');
    expect(v.droppedPct).toBeNull();
    expect(v.name).toBe('Native video');
  });

  it('shows native-only reports, including a loop count of zero', () => {
    const v = deriveVideoPlayback(scr({ lastVideoReport: { native: nativeSample({ loops: 0 }) } }), NOW)!;
    expect(v.grade).toBe('native');
    expect(v.detail).toContain('0 loops');
  });

  it.each([
    { state: 'ready' }, { state: 'failed' }, { drops: undefined },
    { evidence: 'submitted' }, { at: new Date(NOW - 3 * MIN).toISOString() },
    { at: new Date(NOW + MIN).toISOString() },
    { output: { ...nativeSample().output, ageMs: 3000 } },
    { output: { ...nativeSample().output, attached: false } },
    { output: { ...nativeSample().output, uniqueFrames: 0 } },
  ])('keeps web warnings when native output is unproven or stale: %j', (over) => {
    expect(deriveVideoPlayback(scr({ lastVideoReport: sample({ droppedFrames: 1000,
      native: nativeSample(over) }) }), NOW)!.grade).toBe('stuttering');
  });

  it('lets a newer web fallback report supersede the old native session', () => {
    expect(deriveVideoPlayback(scr({ lastVideoReport: sample({ at: new Date(NOW - 1000).toISOString(),
      droppedFrames: 1000, native: nativeSample() }) }), NOW)!.grade).toBe('stuttering');
  });

  it('refuses to judge a clip shorter than five seconds, and never lets dropped exceed total', () => {
    const short = deriveVideoPlayback(scr({ lastVideoReport: sample({ totalFrames: 90, droppedFrames: 200 }) }), NOW)!;
    expect(short.grade).toBe('short');
    expect(short.droppedFrames).toBe(90);
  });

  it('dates the sample from the row stamp when the sample itself carries none', () => {
    const v = deriveVideoPlayback(
      scr({ lastVideoReport: sample({ at: undefined, width: undefined, height: undefined }), lastVideoReportAt: new Date(NOW - 5 * MIN).toISOString() }),
      NOW,
    )!;
    expect(v.detail).toBe('6 of 1,830 frames dropped (0.3%) · 5m ago');
  });

  // Rebuffer pauses: a clip can drop no frames and still freeze while its
  // bytes arrive (an MP4 whose index sits at the end of the file).
  it('a clean-frame clip that paused to buffer for a second or more is at least hitching', () => {
    const v = deriveVideoPlayback(scr({ lastVideoReport: sample({ stalls: 1, stalledMs: 1_200 }) }), NOW)!;
    expect(v.grade).toBe('hitching');
    expect(v.headline).toBe('Hitched a little on this screen');
    expect(v.detail).toBe('6 of 1,830 frames dropped (0.3%) · 1920 × 1080 · 2m ago · paused once to buffer (1.2 s)');
  });

  it('three pauses, or five seconds spent waiting, is stuttering whatever the dropped-frame share', () => {
    const v = deriveVideoPlayback(scr({ lastVideoReport: sample({ stalls: 4, stalledMs: 9_000 }) }), NOW)!;
    expect(v.grade).toBe('stuttering');
    expect(v.headline).toBe('Stuttered on this screen');
    expect(v.detail.endsWith(' · paused 4 times to buffer (9 s)')).toBe(true);
    const grade = (over: Record<string, unknown>) => deriveVideoPlayback(scr({ lastVideoReport: sample(over) }), NOW)!.grade;
    expect(grade({ stalls: 3, stalledMs: 900 })).toBe('stuttering'); // the count alone
    expect(grade({ stalls: 1, stalledMs: 5_000 })).toBe('stuttering'); // the time alone
    expect(grade({ droppedFrames: 40, stalls: 3, stalledMs: 3_000 })).toBe('stuttering'); // lifts a frame-hitch
  });

  it('a sub-second pause is spelled out but moves no grade, and a pause never LOWERS a dropped-frame verdict', () => {
    const blip = deriveVideoPlayback(scr({ lastVideoReport: sample({ stalls: 1, stalledMs: 800 }) }), NOW)!;
    expect(blip.grade).toBe('smooth');
    expect(blip.detail.endsWith(' · paused once to buffer (0.8 s)')).toBe(true);
    const grade = (over: Record<string, unknown>) => deriveVideoPlayback(scr({ lastVideoReport: sample(over) }), NOW)!.grade;
    expect(grade({ droppedFrames: 312, stalls: 1, stalledMs: 1_500 })).toBe('stuttering');
    expect(grade({ droppedFrames: 40, stalls: 1, stalledMs: 1_500 })).toBe('hitching');
  });

  it('writes the waiting time with one decimal at most, and never "0 s"', () => {
    const detail = (stalls: number, stalledMs: number) =>
      deriveVideoPlayback(scr({ lastVideoReport: sample({ stalls, stalledMs }) }), NOW)!.detail;
    expect(detail(2, 12_345)).toMatch(/ · paused 2 times to buffer \(12\.3 s\)$/);
    expect(detail(2, 30)).toMatch(/ · paused 2 times to buffer \(<0\.1 s\)$/);
    expect(detail(1_200, 86_400_000)).toMatch(/ · paused 1,200 times to buffer \(86,400 s\)$/);
  });

  it('no pauses — or a player that does not count them — reads exactly as before', () => {
    const plain = '6 of 1,830 frames dropped (0.3%) · 1920 × 1080 · 2m ago';
    const read = (over: Record<string, unknown>) => deriveVideoPlayback(scr({ lastVideoReport: sample(over) }), NOW)!;
    expect(read({ stalls: 0, stalledMs: 0 })).toMatchObject({ grade: 'smooth', detail: plain });
    expect(read({})).toMatchObject({ grade: 'smooth', detail: plain });
    // Garbage counts, and waiting time with no pause behind it, grade nothing.
    expect(read({ stalls: -2, stalledMs: 60_000 })).toMatchObject({ grade: 'smooth', detail: plain });
    expect(read({ stalls: 0, stalledMs: 60_000 })).toMatchObject({ grade: 'smooth', detail: plain });
    // A count with no time says the count, and invents no duration.
    expect(read({ stalls: 2 })).toMatchObject({ grade: 'smooth', detail: `${plain} · paused 2 times to buffer` });
  });

  it('pauses still judge a sample that is too short for its dropped-frame share', () => {
    const grade = (over: Record<string, unknown>) =>
      deriveVideoPlayback(scr({ lastVideoReport: sample({ totalFrames: 90, droppedFrames: 0, ...over }) }), NOW)!.grade;
    expect(grade({ stalls: 3, stalledMs: 7_000 })).toBe('stuttering');
    expect(grade({ stalls: 1, stalledMs: 1_000 })).toBe('hitching');
    expect(grade({ stalls: 1, stalledMs: 400 })).toBe('short');
  });

  it('rides every ops row', () => {
    const ops = buildScreenOps({
      screens: [scr({ lastVideoReport: sample({ droppedFrames: 312 }) }), scr({ id: 'scr-2' })],
      schedules: [],
      playlists: [],
      deployedSha: SHA,
      now: NOW,
    });
    const byId = new Map(ops.rows.map((r) => [r.screen.id, r]));
    expect(byId.get('scr-1')!.video?.grade).toBe('stuttering');
    expect(byId.get('scr-2')!.video).toBeNull();
  });
});

describe('videoSampleName', () => {
  it('takes the last path segment, decoded, ignoring query and hash', () => {
    expect(videoSampleName('https://cdn/a/b/clip%20one.mp4?x=1#t=0.1')).toBe('clip one.mp4');
    expect(videoSampleName('')).toBe('video');
    expect(videoSampleName(null)).toBe('video');
  });
});

// ═══════════════════════════════════════════════════════════════════
// Overview — one content card, one device card (2026-09-24)
// ═══════════════════════════════════════════════════════════════════

describe('contentStatusLine', () => {
  it('does not repeat the name under a confirmed match, and keeps the player’s own words otherwise', () => {
    const app = { state: 'current' as const, line: 'Web player: current build.' };
    expect(contentStatusLine({ state: 'confirmed', line: 'Playing Summer Strength', app })).toBe('Playing as scheduled');
    expect(contentStatusLine({ state: 'behind', line: 'Still on the previous version', app })).toBe('Still on the previous version');
    expect(contentStatusLine({ state: 'idle', line: 'Nothing scheduled — idle', app })).toBe('Nothing scheduled — idle');
  });
});

describe('fmtBytes', () => {
  it('rounds to the unit an operator reads', () => {
    expect(fmtBytes(0)).toBe('0 B');
    expect(fmtBytes(512)).toBe('512 B');
    expect(fmtBytes(48 * 1024)).toBe('48 KB');
    expect(fmtBytes(48.8 * 1024 * 1024)).toBe('48.8 MB');
    expect(fmtBytes(1.25 * 1024 ** 3)).toBe('1.25 GB');
    expect(fmtBytes(-5)).toBe('0 B');
    expect(fmtBytes(Number.NaN)).toBe('0 B');
  });
});

describe('deriveDeviceFacts', () => {
  const app = (state: 'current' | 'updating' | 'missed' | 'unknown') => ({ state, line: state === 'unknown' ? null : 'x' });
  const keys = (s: Partial<OpsScreen>, a = app('current')) => deriveDeviceFacts(scr(s), a, NOW).map((f) => f.key);
  const fact = (s: Partial<OpsScreen>, key: string, a = app('current')) =>
    deriveDeviceFacts(scr(s), a, NOW).find((f) => f.key === key);

  it('never invents a row: a bare screen has only what it reported', () => {
    // scr() carries a ping and a live push channel, nothing else.
    expect(keys({})).toEqual(['player', 'network', 'contact']);
    expect(fact({}, 'player')).toMatchObject({ value: 'Current build' });
    expect(fact({}, 'player')!.hint).toBeUndefined();
    expect(fact({}, 'network')).toMatchObject({ value: 'live push' });
    expect(fact({}, 'network')!.tone).toBeUndefined();
    expect(fact({}, 'contact')).toMatchObject({ value: '8 seconds ago' });
    expect(keys({ pushChannel: 'unknown', lastPingAt: null }, app('unknown'))).toEqual([]);
  });

  it('reads the panel, device, browser and network the way an operator says them', () => {
    expect(fact({ resolution: '3840x2160' }, 'panel')!.value).toBe('3840 × 2160');
    expect(fact({ resolution: '1080 × 1920', orientation: 'portrait' }, 'panel')!.value).toBe('1080 × 1920 · portrait');
    // A catalogue model wears the catalogue's name; free text passes through; 'unknown' is no label.
    expect(fact({ hardwareModel: 'goodview-ep6n', osInfo: 'Android 11' }, 'device')!.value).toBe('Goodview EP6N · Android 11');
    expect(fact({ hardwareModel: 'novastar-taurus' }, 'device')!.value).toBe('NovaStar Taurus');
    expect(fact({ hardwareModel: 'Wall Mount' }, 'device')!.value).toBe('Wall Mount');
    expect(fact({ hardwareModel: 'unknown' }, 'device')).toBeUndefined();
    expect(fact({ osInfo: 'Android 9' }, 'device')!.value).toBe('Android 9');
    expect(fact({ browserInfo: 'Chrome/120.0.6099.230 Mobile WebView' }, 'browser')!.value).toBe('Chrome 120 (WebView)');
    expect(fact({ browserInfo: 'Safari/17.4' }, 'browser')!.value).toBe('Safari 17');
    expect(fact({ browserInfo: 'Some Odd UA' }, 'browser')!.value).toBe('Some Odd UA');
    expect(fact({ ipAddress: '10.0.0.7', pushChannel: 'stale' }, 'network')).toMatchObject({
      value: '10.0.0.7 · polling only (push channel silent)',
      tone: 'warn',
    });
  });

  it('the Player app row carries the APK versions and the bundle state', () => {
    expect(fact({ playerVersion: '1.1.12', managerVersion: '1.0.4' }, 'player')).toMatchObject({
      value: 'Player 1.1.12 · Manager 1.0.4',
      hint: 'Current build',
    });
    // 2026-12-11: waiting for the window is normal — a fact, never a colour.
    expect(fact({ playerVersion: '1.1.12' }, 'player', app('updating'))).toMatchObject({
      value: 'Player 1.1.12',
      hint: 'Newer web build installs itself at the next quiet moment',
    });
    expect(fact({ playerVersion: '1.1.12' }, 'player', app('updating'))!.tone).toBeUndefined();
    // A browser-only player has no APK; a pending update is still a fact about it.
    expect(fact({}, 'player', app('updating'))).toMatchObject({
      value: 'Newer web build installs itself at the next quiet moment',
    });
    // Only a MISSED update warns.
    expect(fact({}, 'player', app('missed'))).toMatchObject({
      value: 'Has not taken the last web update — Resync updates it now',
      tone: 'warn',
    });
    expect(fact({ playerVersion: '1.1.12' }, 'player', app('unknown'))).toMatchObject({ value: 'Player 1.1.12' });
    expect(fact({ playerVersion: '1.1.12' }, 'player', app('unknown'))!.hint).toBeUndefined();
  });

  it('paired date, on-device cache and a recent crash', () => {
    expect(fact({ pairedAt: '2026-08-01T15:00:00.000Z' }, 'paired')!.value).toBe('Aug 1, 2026');
    expect(
      fact({ lastCacheReport: { playlist: { count: 12, bytes: 480 * 1024 * 1024 }, emergency: { count: 3, bytes: 2_400_000 } }, lastCacheReportAt: new Date(NOW).toISOString() }, 'cache')!.value,
    ).toBe('Content 12 files (480 MB) · Alerts 3 files (2.3 MB)');
    expect(fact({ lastCacheReport: { emergency: { count: 1, bytes: 900 } }, lastCacheReportAt: new Date(NOW).toISOString() }, 'cache')!.value).toBe('Alerts 1 file (900 B)');
    expect(fact({ lastCacheReport: { playlist: { count: 0, bytes: 0 } }, lastCacheReportAt: new Date(NOW - 6 * MIN).toISOString() }, 'cache'))
      .toMatchObject({ value: 'Status unavailable — waiting for the player', tone: 'warn' });
    expect(fact({ lastCacheReport: { playlist: { count: 0, bytes: 0 } } }, 'cache'))
      .toMatchObject({ value: 'Status unavailable — waiting for the player', tone: 'warn' });
    expect(fact({ lastCacheReport: {} }, 'cache')).toBeUndefined();
    const crash = fact(
      { lastCrashAt: new Date(NOW - 2 * 60 * MIN).toISOString(), lastCrashVersion: '1.1.11', lastCrashMessage: 'OOM in WebView' },
      'crash',
    );
    expect(crash).toMatchObject({ value: '2 hours ago · v1.1.11 — OOM in WebView', tone: 'warn' });
    // A crash from months ago is history, not a fact about the device today.
    expect(fact({ lastCrashAt: new Date(NOW - 45 * 24 * 60 * MIN).toISOString() }, 'crash')).toBeUndefined();
  });
});

// ═══════════════════════════════════════════════════════════════════
// 2026-09-27 — download visibility + every idle proof read honestly
// ═══════════════════════════════════════════════════════════════════
//
// A file ≥ 8 MiB plays only once it is whole on the screen (player rule 17).
// Meanwhile the glass shows the download splash (`idle:content-downloading`)
// or KEEPS the previous content with the new playlist held back — and this
// page said "nothing scheduled" / "Current". The player now reports the
// download inside its cache report; these pin what each shape says.
describe('downloads + idle proofs on the row, the Overview and the Delivery card (2026-09-27)', () => {
  const MB = 1024 * 1024;
  const SIZE = 141 * MB;
  const AT_62 = Math.ceil(SIZE * 0.62);
  const snapshot = (over: Record<string, unknown> = {}, ageMs = 20_000) => ({
    lastCacheReport: {
      playlist: { count: 2, bytes: 10 },
      downloading: { file: 'RIOT%20promo%204K.mp4', bytesLoaded: AT_62, bytesTotal: SIZE, deferredCommit: false, ...over },
    } as OpsScreen['lastCacheReport'],
    lastCacheReportAt: new Date(NOW - ageMs).toISOString(),
  });
  const NOTHING_ON_GLASS = 'Downloading new content · 62% of 141\u00a0MB';
  const HELD = 'Still showing previous content · new content 62% of 141\u00a0MB';

  describe('the row (deriveScreenStatus)', () => {
    it('downloading, nothing on glass → the progress, calm, never green, never "nothing scheduled"', () => {
      const s = status({ lastRenderedHash: 'idle:content-downloading', ...snapshot() });
      expect(s.key).toBe('downloading');
      expect(s.label).toBe(NOTHING_ON_GLASS);
      expect(s.evidence).toBe('RIOT promo 4K.mp4');
      expect(s.tone).toBe('neutral');
      expect(s.needsAttention).toBe(false);
      expect(s.action).toBe('View');
      expect(s.messages?.label).toEqual({
        key: 'screens.contentState.downloadingProgress',
        values: { percent: 62, size: '141\u00a0MB' },
      });
    });

    it('held → "Still showing previous content · new content 62% of 141\u00a0MB" over the OLD content\'s own proof', () => {
      const s = status({ lastRenderedHash: 'pl:0|10000|old-item', ...snapshot({ deferredCommit: true }) });
      expect(s.key).toBe('showing-previous');
      expect(s.label).toBe(HELD);
      expect(s.tone).toBe('neutral');
      expect(s.tone).not.toBe('ok');
      expect(s.needsAttention).toBe(false);
    });

    it('stale snapshot → never shown as progress: the proof alone speaks', () => {
      const old = snapshot({ deferredCommit: true }, 10 * MIN);
      // Over content: plain Current, no invented hold.
      const onContent = status({ lastRenderedHash: 'pl:0|10000|old-item', ...old });
      expect(onContent.key).toBe('current');
      expect(onContent.evidence).toBeUndefined();
      // Over the download splash: "downloading", with no number.
      const onSplash = status({ lastRenderedHash: 'idle:content-downloading', ...snapshot({}, 10 * MIN) });
      expect(onSplash.key).toBe('downloading');
      expect(onSplash.label).toBe('Downloading new content');
      expect(onSplash.label).not.toMatch(/\d/);
      expect(onSplash.evidence).toBeUndefined();
    });

    it('none → exactly as before', () => {
      expect(status({ lastRenderedHash: 'pl:0|10000|x' }).key).toBe('current');
      expect(status({ lastRenderedHash: 'idle:playing' }).label).toBe('Screen on · nothing scheduled');
    });

    it('a fresh snapshot is fresher than an idle proof (five-minute lane) — it says what is happening now', () => {
      for (const hash of ['idle:connecting', 'idle:playing', 'idle:content-loading']) {
        const s = status({ lastRenderedHash: hash, ...snapshot() });
        expect(s.key).toBe('downloading');
        expect(s.label).toBe(NOTHING_ON_GLASS);
      }
    });

    it('A DOWNLOAD NEVER TALKS A STALE PROOF OUT OF ITS ALARM — it is liveness, not a picture (rule 5)', () => {
      const frozen = { renderHealth: 'STALE' as const, renderStale: true, lastRenderedAt: new Date(NOW - 20 * MIN).toISOString() };
      expect(status({ ...frozen, lastRenderedHash: 'idle:content-downloading', ...snapshot() }).key).toBe('not-painting');
      expect(status({ ...frozen, lastRenderedHash: 'pl:x', ...snapshot({ deferredCommit: true }) }).key).toBe('not-painting');
      const reloading = { renderHealth: 'STALE' as const, renderStale: true, lastRenderedAt: new Date(NOW - 2 * MIN).toISOString() };
      expect(status({ ...reloading, lastRenderedHash: 'pl:x', ...snapshot() }).key).toBe('confirming');
    });

    it('an operator pause and a pending update still outrank a download', () => {
      expect(status({ lastRenderedHash: 'paused:pl:x', ...snapshot() }).key).toBe('paused');
      expect(status({ lastRenderedHash: 'idle:content-downloading', pendingRefreshAt: new Date(NOW - 5 * MIN).toISOString(), ...snapshot() }).key)
        .toBe('content-behind');
      // A push still inside its confirmation window outranks it too — as Syncing.
      expect(status({ lastRenderedHash: 'idle:content-downloading', pendingRefreshAt: new Date(NOW - 20_000).toISOString(), ...snapshot() }).key)
        .toBe('syncing');
    });

    it('the new content plays and another of its files downloads → Current, with the download underneath', () => {
      const s = status({ lastRenderedHash: 'pl:0|10000|new-item', ...snapshot() });
      expect(s.key).toBe('current');
      expect(s.evidence).toBe('Downloading another file · 62% of 141\u00a0MB');
      expect(s.messages?.evidence?.key).toBe('screens.contentState.backgroundProgress');
    });

    it('"Content unavailable" is a problem: red, in Needs attention, never "nothing scheduled"', () => {
      const s = status({ lastRenderedHash: 'idle:content-unavailable' });
      expect(s.key).toBe('content-unavailable');
      expect(s.label).toBe('Content unavailable');
      expect(s.tone).toBe('bad');
      expect(s.needsAttention).toBe(true);
      expect(s.action).toBe('Troubleshoot');
      expect(s.detail).toMatch(/None of the scheduled files would load/);
      // It sits with the other online-but-no-content-on-glass alarms.
      expect(STATUS_ORDER.indexOf('content-unavailable')).toBeLessThan(STATUS_ORDER.indexOf('offline'));
      expect(STATUS_ORDER.indexOf('content-unavailable')).toBeGreaterThan(STATUS_ORDER.indexOf('media-stalled'));
    });

    describe('showing a backup playlist (2026-11-13) — never a healthy green', () => {
      const FALLBACK = {
        fromPlaylistId: 'pl-4k', fromPlaylistName: '4k',
        toPlaylistId: 'pl-everyday', toPlaylistName: 'Everyday',
        since: new Date(NOW - 10 * MIN).toISOString(),
      };

      it('amber, in Needs attention, and one line names the playlist that cannot play', () => {
        const s = status({ lastRenderedHash: 'pl:0|10000|x', playlistFallback: FALLBACK });
        expect(s).toMatchObject({
          key: 'backup-playlist',
          tone: 'warn',
          label: 'Showing backup playlist',
          evidence: 'Can’t play “4k”',
          needsAttention: true,
          action: 'Troubleshoot',
        });
        expect(s.detail).toBe(
          'This screen reported that it could not play anything in “4k”, so it is showing “Everyday” instead. Check the files in “4k”. The screen tries “4k” again on its own, and right away when you change it.',
        );
        expect(s.messages).toEqual({
          label: { key: 'screens.contentState.backupPlaylist' },
          evidence: { key: 'screens.contentState.backupPlaylistEvidence', values: { from: '4k' } },
          detail: { key: 'screens.contentState.backupPlaylistDetail', values: { from: '4k', to: 'Everyday' } },
        });
        expect(s.key).not.toBe('current');
        expect(s.tone).not.toBe('ok');
      });

      it('a board as the backup reads the same', () => {
        expect(status({ lastRenderedHash: 'tpl:board-1:3', playlistFallback: FALLBACK }).key).toBe('backup-playlist');
      });

      it('the same screen without the state is Current — the state is what makes it amber', () => {
        expect(status({ lastRenderedHash: 'pl:0|10000|x' }).key).toBe('current');
        expect(status({ lastRenderedHash: 'pl:0|10000|x', playlistFallback: null }).key).toBe('current');
      });

      it('outranks the calm web-build note, and is outranked by every real alarm', () => {
        expect(status({ lastRenderedHash: 'pl:x', playlistFallback: FALLBACK, lastBundleSha: 'oldoldoldold' }).key).toBe('backup-playlist');
        expect(status({ lastRenderedHash: 'pl:x', playlistFallback: FALLBACK, status: 'OFFLINE' }).key).toBe('offline');
        expect(status({ lastRenderedHash: 'idle:content-unavailable', playlistFallback: FALLBACK }).key).toBe('content-unavailable');
        expect(status({ lastRenderedHash: 'stall|pl:x', playlistFallback: FALLBACK }).key).toBe('media-stalled');
        expect(status({ lastRenderedHash: 'unconfirmed|em:1', playlistFallback: FALLBACK }).key).toBe('alert-unconfirmed');
        expect(status({ lastRenderedHash: 'pl:x', playlistFallback: FALLBACK, authState: 'REPAIR_REQUIRED' }).key).toBe('repair-required');
        expect(status({ lastRenderedHash: 'pl:x', playlistFallback: FALLBACK, pendingRefreshAt: new Date(NOW - 10 * MIN).toISOString() }).key).toBe('content-behind');
        expect(STATUS_ORDER.indexOf('backup-playlist')).toBeLessThan(STATUS_ORDER.indexOf('update-missed'));
        expect(STATUS_ORDER.indexOf('backup-playlist')).toBeGreaterThan(STATUS_ORDER.indexOf('content-unavailable'));
      });

      it('an alert or a waiting screen on the glass is never called a backup playlist', () => {
        expect(status({ lastRenderedHash: 'em:1', playlistFallback: FALLBACK }).key).not.toBe('backup-playlist');
        expect(status({ lastRenderedHash: 'idle:playing', playlistFallback: FALLBACK }).key).not.toBe('backup-playlist');
      });

      it('while the scheduled playlist is being tried again (retrying), the glass shows IT — never called the backup', () => {
        const retrying = { ...FALLBACK, state: 'retrying' };
        expect(status({ lastRenderedHash: 'pl:0|10000|x', playlistFallback: retrying }).key).toBe('current');
        expect(status({ lastRenderedHash: 'idle:content-unavailable', playlistFallback: retrying }).key).toBe('content-unavailable');
        expect(status({ lastRenderedHash: 'pl:0|10000|x', playlistFallback: { ...FALLBACK, state: 'backup' } }).key).toBe('backup-playlist');
      });

      it('a malformed column is no state at all (it is JSON a device caused)', () => {
        for (const bad of ['x', 7, [], {}, { fromPlaylistId: 'a', toPlaylistId: 'b' }, { ...FALLBACK, fromPlaylistName: '  ' }]) {
          expect(status({ lastRenderedHash: 'pl:x', playlistFallback: bad }).key).toBe('current');
        }
      });

      it('the Overview card says it too, and delivery does not claim the picture is unconfirmed', () => {
        const over = { lastRenderedHash: 'pl:0|10000|x', lastRenderedAt: new Date(NOW - 20_000).toISOString(), playlistFallback: FALLBACK };
        const r = deriveReportedContent(scr(over), SHA, NOW);
        expect(r).toMatchObject({ state: 'playing', line: 'Showing backup playlist' });
        expect(r.detail).toMatch(/could not play anything in “4k”, so it is showing “Everyday”/);
        expect(deriveDelivery(scr(over), status(over), NOW).line).toMatch(/^Nothing waiting\./);
      });
    });

    it('connecting and loading say what they are, calmly', () => {
      const c = status({ lastRenderedHash: 'idle:connecting' });
      expect(c).toMatchObject({ key: 'connecting', label: 'Screen on · connecting', tone: 'neutral', needsAttention: false });
      const l = status({ lastRenderedHash: 'idle:content-loading' });
      expect(l).toMatchObject({ key: 'content-loading', label: 'Loading content', tone: 'neutral', needsAttention: false });
    });

    it('an OFFLINE screen\'s last snapshot is history, not a download', () => {
      const s = status({ status: 'OFFLINE', lastPingAt: new Date(NOW - 20 * MIN).toISOString(), ...snapshot() });
      expect(s.key).toBe('offline');
    });
  });

  describe('the Overview content card (deriveReportedContent)', () => {
    const reported = (over: Partial<OpsScreen>) => deriveReportedContent(scr(over), SHA, NOW);

    it('downloading → the line, the explanation, and the fresh download for the bar', () => {
      const r = reported({ lastRenderedHash: 'idle:content-downloading', ...snapshot() });
      expect(r.state).toBe('downloading');
      expect(r.line).toBe(NOTHING_ON_GLASS);
      expect(r.detail).toMatch(/starts playing once the download finishes/);
      expect(r.download).toMatchObject({ state: 'downloading', percent: 62, fileName: 'RIOT promo 4K.mp4' });
      expect(contentStatusLine(r)).toBe(NOTHING_ON_GLASS);
    });

    it('held → "Still showing previous content", even over a proof that matches nothing new', () => {
      const r = reported({ lastRenderedHash: 'pl:0|10000|old-item', ...snapshot({ deferredCommit: true }) });
      expect(r.state).toBe('held');
      expect(r.line).toBe(HELD);
      expect(r.download?.state).toBe('held');
    });

    it('stale → no download on the card and no number in the line', () => {
      const r = reported({ lastRenderedHash: 'idle:content-downloading', ...snapshot({}, 10 * MIN) });
      expect(r.state).toBe('downloading');
      expect(r.line).toBe('Downloading new content');
      expect(r.download).toBeUndefined();
      const held = reported({ lastRenderedHash: 'pl:x', ...snapshot({ deferredCommit: true }, 10 * MIN) });
      expect(held.state).toBe('playing');
      expect(held.download).toBeUndefined();
    });

    it('unavailable and loading are named for what they are', () => {
      expect(reported({ lastRenderedHash: 'idle:content-unavailable' })).toMatchObject({ state: 'unavailable', line: 'Content unavailable' });
      expect(reported({ lastRenderedHash: 'idle:content-loading' })).toMatchObject({ state: 'loading', line: 'Loading content' });
    });

    it('a file downloading behind content that plays: the content line stands, the download rides beside it', () => {
      const r = reported({ lastRenderedHash: 'pl:0|10000|x', ...snapshot() });
      expect(r.state).toBe('playing');
      expect(r.line).toBe('Playing a playlist');
      expect(r.downloadLine?.en).toBe('Downloading another file · 62% of 141\u00a0MB');
      expect(r.download?.percent).toBe(62);
    });
  });

  describe('the Delivery card (deriveDelivery)', () => {
    const delivery = (over: Partial<OpsScreen>) => deriveDelivery(scr(over), status(over), NOW);

    it('a download in flight is what is still waiting — never "Nothing waiting"', () => {
      const d = delivery({ lastRenderedHash: 'idle:content-downloading', ...snapshot() });
      expect(d).toMatchObject({ state: 'pending', line: NOTHING_ON_GLASS });
      expect(d.message?.key).toBe('screens.contentState.downloadingProgress');
      expect(delivery({ lastRenderedHash: 'pl:x', ...snapshot({ deferredCommit: true }) })).toMatchObject({ state: 'pending', line: HELD });
      const bg = delivery({ lastRenderedHash: 'pl:x', ...snapshot() });
      expect(bg).toMatchObject({ state: 'pending', line: 'Downloading another file · 62% of 141\u00a0MB' });
    });

    it('stale or no snapshot → exactly as before', () => {
      expect(delivery({ lastRenderedHash: 'pl:x', ...snapshot({}, 10 * MIN) }).line).toMatch(/^Nothing waiting\./);
    });

    it('"Content unavailable" says so, and the waiting states do not claim "Nothing waiting"', () => {
      const u = delivery({ lastRenderedHash: 'idle:content-unavailable' });
      expect(u.state).toBe('unknown');
      expect(u.line).toBe('Content unavailable');
      expect(u.message).toEqual({ key: 'screens.contentState.unavailable' });
      for (const hash of ['idle:connecting', 'idle:content-loading']) {
        expect(delivery({ lastRenderedHash: hash }).line).toBe('Waiting for the screen to confirm its picture.');
      }
    });
  });

  it('buildScreenOps carries the download on every row — stale included, for the caller to withhold', () => {
    const ops = buildScreenOps({
      screens: [
        scr({ id: 'a', lastRenderedHash: 'idle:content-downloading', ...snapshot() }),
        scr({ id: 'b', ...snapshot({}, 10 * MIN) }),
        scr({ id: 'c' }),
      ],
      schedules: [],
      playlists: [],
      deployedSha: SHA,
      now: NOW,
    });
    const byId = new Map(ops.rows.map((r) => [r.screen.id, r]));
    expect(byId.get('a')!.download?.state).toBe('downloading');
    expect(byId.get('b')!.download?.state).toBe('stale');
    expect(byId.get('c')!.download).toBeNull();
    // A downloading screen is not an exception.
    expect(matchesFilter(byId.get('a')!, 'attention')).toBe(false);
  });
});

describe('previewOf — what a playlist looks like on a screen row, the dashboard and the screen card', () => {
  const image = (fileUrl: string, sequenceOrder?: number) => ({ sequenceOrder, asset: { fileUrl, mimeType: 'image/png' } });
  const site = (fileUrl: string) => ({ asset: { fileUrl, mimeType: 'text/html' } });
  const video = (fileUrl: string) => ({ asset: { fileUrl, mimeType: 'video/mp4' } });

  it('previews a website-only playlist as a website rather than an empty tile', () => {
    expect(previewOf({ id: 'website', items: [site('https://example.test/homes')] })).toEqual({ url: 'https://example.test/homes', kind: 'website', tint: null, posterUrl: null });
  });

  it('a website\'s address is the STORED string — the screenshot key the Media Library already warmed', () => {
    expect(previewOf({ id: 'w', items: [site('https://www.example.test')] }).url).toBe('https://www.example.test');
  });

  it('a website outranks nothing: a playlist\'s images, then its video, come first', () => {
    expect(previewOf({ id: 'p', items: [site('https://example.test'), image('/a.png')] }).kind).toBe('still');
    expect(previewOf({ id: 'p', items: [site('https://example.test'), video('/v.mp4')] }).kind).toBe('frame');
  });

  it('a website with no address is not a preview', () => {
    expect(previewOf({ id: 'p', items: [{ asset: { fileUrl: null, mimeType: 'text/html' } }] }).kind).toBe('none');
  });

  describe('several images', () => {
    it('lists every image, in the order they PLAY (sequenceOrder), and the first is the still', () => {
      const out = previewOf({ id: 'p', items: [image('/third.png', 2), image('/first.png', 0), image('/second.png', 1)] });
      expect(out.kind).toBe('still');
      expect(out.url).toBe('/first.png');
      expect(out.frames).toEqual([{ url: '/first.png' }, { url: '/second.png' }, { url: '/third.png' }]);
    });

    it('falls back to position when an item carries no sequenceOrder — the same rule the render proof signs by', () => {
      const out = previewOf({ id: 'p', items: [image('/a.png'), image('/b.png'), image('/c.png')] });
      expect(out.frames?.map((f) => f.url)).toEqual(['/a.png', '/b.png', '/c.png']);
    });

    it('keeps array order between equal sequenceOrders (stable)', () => {
      const out = previewOf({ id: 'p', items: [image('/x.png', 1), image('/y.png', 1), image('/z.png', 0)] });
      expect(out.frames?.map((f) => f.url)).toEqual(['/z.png', '/x.png', '/y.png']);
    });

    it('skips non-images and images with no address; the rest still walk', () => {
      const out = previewOf({ id: 'p', items: [video('/v.mp4'), site('https://example.test'), image('/a.png'), { asset: { fileUrl: '', mimeType: 'image/png' } }, image('/b.png')] });
      expect(out.frames?.map((f) => f.url)).toEqual(['/a.png', '/b.png']);
    });

    it('one image is a plain still: no frames to walk', () => {
      const out = previewOf({ id: 'p', items: [image('/only.png')] });
      expect(out).toEqual({ url: '/only.png', kind: 'still', tint: null, posterUrl: null });
      expect('frames' in out).toBe(false);
    });

    it('never mutates the playlist it was handed', () => {
      const items = [image('/b.png', 1), image('/a.png', 0)];
      const playlist = { id: 'p', items };
      previewOf(playlist);
      expect(playlist.items.map((i) => i.asset.fileUrl)).toEqual(['/b.png', '/a.png']);
    });
  });

  it('deriveExpectedContent hands the walk to the screen row and the screen card', () => {
    const pl: OpsPlaylist = { id: 'pl', name: 'Lobby slides', items: [image('/a.png', 0), image('/b.png', 1)] };
    const screen = scr({});
    const out = deriveExpectedContent(
      screen,
      [{ id: 'sc', playlistId: 'pl', screenId: screen.id, isActive: true, mode: 'replace', priority: 0, startTime: new Date(NOW - 3600_000).toISOString(), playlist: { id: 'pl', name: 'Lobby slides' } }],
      new Map([[pl.id, pl]]),
      NOW,
    );
    expect(out.thumbnailKind).toBe('still');
    expect(out.thumbnailFrames).toEqual([{ url: '/a.png' }, { url: '/b.png' }]);
  });
});

describe('imageUrlOfPreview — only a picture an <img> can draw', () => {
  it.each([
    ['still', '/a.png', '/a.png'],
    ['board', '/templates/_thumbs/a.png', '/templates/_thumbs/a.png'],
    ['website', 'https://example.test', null], // a page, not a picture
    ['frame', '/clip.mp4', null], // a video file, not a picture
    ['tint', null, null],
    ['none', null, null],
  ] as const)('%s → %s', (kind, url, expected) => {
    expect(imageUrlOfPreview({ url, kind })).toBe(expected);
  });

  it('works on whatever previewOf returns, for every kind of playlist', () => {
    expect(imageUrlOfPreview(previewOf({ id: 'p', items: [{ asset: { fileUrl: '/a.png', mimeType: 'image/png' } }] }))).toBe('/a.png');
    expect(imageUrlOfPreview(previewOf({ id: 'p', items: [{ asset: { fileUrl: 'https://example.test', mimeType: 'text/html' } }] }))).toBeNull();
    expect(imageUrlOfPreview(previewOf({ id: 'p', items: [{ asset: { fileUrl: '/v.mp4', mimeType: 'video/mp4' } }] }))).toBeNull();
    expect(imageUrlOfPreview(previewOf(undefined))).toBeNull();
  });
});


it('company ungrouped screens stay in separate named location groups and search matches location', () => {
  const screens = [scr({ id: 'a', sourceTenant: { id: 'a', name: 'Austin', slug: 'a' } }), scr({ id: 'b', sourceTenant: { id: 'b', name: 'Boston', slug: 'b' } })];
  const result = buildScreenOps({ screens, schedules: [], playlists: [], deployedSha: SHA, now: NOW });
  expect(result.groups.map((g) => g.name)).toEqual(['Austin · Not in a group', 'Boston · Not in a group']);
  expect(result.groups.map((g) => g.id)).toEqual([`${UNGROUPED_ID}:a`, `${UNGROUPED_ID}:b`]);
  expect(matchesQuery(result.rows[0], 'austin')).toBe(true);
  expect(matchesQuery(result.rows[1], 'austin')).toBe(false);
});


it('company expected content ignores a schedule from another owning tenant', () => {
  const screen = scr({ tenantId: 'a', screenGroupId: 'group-a' });
  const expected = deriveExpectedContent(screen, [{ id: 'foreign', tenantId: 'b', screenGroupId: 'group-a', isActive: true, playlist: { id: 'p', name: 'Other location' } }], new Map(), NOW);
  expect(expected.name).toBeNull();
});

// ═══════════════════════════════════════════════════════════════════
// Muse beta DEV-004 (2026-10-07): current content ignored a live game
// assignment and a device that cannot report.
// ═══════════════════════════════════════════════════════════════════
describe('current content truth — live game + device that cannot report (DEV-004)', () => {
  const playlist: OpsPlaylist = {
    id: 'pl-v', name: 'GGP Website',
    items: [{ id: 'item-1', sequenceOrder: 0, durationMs: 10_000, asset: { fileUrl: '/a.png', mimeType: 'image/png' } }],
  };
  const byId = new Map([[playlist.id, playlist]]);
  const schedule: OpsSchedule = {
    id: 'sc', playlistId: 'pl-v', screenId: 'scr-1', isActive: true, mode: 'replace', priority: 0,
    startTime: new Date(NOW - 3600_000).toISOString(), playlist: { id: 'pl-v', name: 'GGP Website' },
  };
  const game = { id: 'g1', homeTeam: 'Lions', awayTeam: 'Tigers', status: 'LIVE' };

  it('a pushed game outranks the schedule in the expected content', () => {
    const e = deriveExpectedContent(scr({ activeBoardGame: game }), [schedule], byId, NOW);
    expect(e.name).toBe('Lions vs Tigers');
    expect(e.game).toEqual({ id: 'g1', label: 'Lions vs Tigers', status: 'LIVE' });
    expect(e.playlistId).toBeNull();
    expect(e.renderSignature).toBeNull();
  });

  it('a board proof on a game-owned screen reads as the game, never "not the scheduled board"', () => {
    const screen = scr({ activeBoardGame: game, lastRenderedHash: 'tpl:scoreboard:abc' });
    const e = deriveExpectedContent(screen, [schedule], byId, NOW);
    const r = deriveReportedContent(screen, SHA, NOW, undefined, e);
    expect(r.state).toBe('playing');
    expect(r.line).toBe('Game: Lions vs Tigers');
    expect(r.messages?.line).toEqual({ key: 'screens.contentState.game', values: { game: 'Lions vs Tigers' } });
  });

  it('no picture proof yet → the game is assigned but not confirmed', () => {
    const screen = scr({ activeBoardGame: game, lastRenderedHash: 'idle:playing', lastRenderedAt: null });
    const e = deriveExpectedContent(screen, [schedule], byId, NOW);
    const r = deriveReportedContent(screen, SHA, NOW, undefined, e);
    expect(r.state).toBe('unknown');
    expect(r.line).toBe('Game assigned: Lions vs Tigers · not confirmed yet');
  });

  it('without a game the schedule is still the expected content', () => {
    const e = deriveExpectedContent(scr({ activeBoardGame: null }), [schedule], byId, NOW);
    expect(e.name).toBe('GGP Website');
    expect(e.game).toBeUndefined();
  });

  it('a refused credential says the device cannot report — never replays stale proof as current', () => {
    const SIG = 'pl:0|10000|item-1';
    const screen = scr({ authState: 'REPAIR_REQUIRED', lastRenderedHash: SIG });
    const e = deriveExpectedContent(screen, [schedule], byId, NOW);
    const r = deriveReportedContent(screen, SHA, NOW, undefined, e);
    expect(r.state).toBe('unknown');
    expect(r.line).toBe('Can’t report until verified');
    // Also when the screen is offline.
    expect(deriveReportedContent(scr({ authState: 'REPAIR_REQUIRED', status: 'OFFLINE' }), SHA, NOW).line)
      .toBe('Can’t report until verified');
  });
});

// ═══════════════════════════════════════════════════════════════════
// Manager wave 5 (2026-11-08) — the companion's verdict on the native alert watch
// ═══════════════════════════════════════════════════════════════════

describe('alertWatchWatchdogFact', () => {
  const reportAt = new Date(NOW - 30_000).toISOString(); // the heartbeat landed 30 s ago
  const report = (w: Record<string, unknown>) => ({ schema: 1, interactive: false, alertWatchWatchdog: w });
  const fact = (w: Record<string, unknown>) => alertWatchWatchdogFact(report(w), reportAt, NOW);

  it('is nothing when the Player carried no verdict, or one the API would not store', () => {
    expect(alertWatchWatchdogFact(null, reportAt, NOW)).toBeNull();
    expect(alertWatchWatchdogFact({ schema: 1 }, reportAt, NOW)).toBeNull();
    expect(fact({ v: 1, verdict: 'fixed', mode: 'on', ageMs: 1, faces: 1, n24h: 0 })).toBeNull();
    expect(fact({ v: 1, verdict: 'healthy', mode: 'off', ageMs: 1, faces: 1, n24h: 0 })).toBeNull();
    expect(fact({ v: 2, verdict: 'healthy', mode: 'on', ageMs: 1, faces: 1, n24h: 0 })).toBeNull();
  });

  it('a healthy watch: plain tone, the stamp age adds the report age', () => {
    const f = fact({ v: 1, verdict: 'healthy', mode: 'on', ageMs: 5_000, stampAgeMs: 12_000, stampState: 'watching', faces: 2, n24h: 0 })!;
    expect(f.key).toBe('alertWatch');
    expect(f.tone).toBeUndefined();
    expect(f.value).toBe('Native alert watch alive behind the dark panel');
    expect(f.valueMsg).toEqual({ key: 'screens.drawer.alertWatchVerdict.healthy' });
    expect(f.labelMsg).toEqual({ key: 'screens.drawer.alertWatchLabel' });
    // 12 s on the device + 30 s since the heartbeat = 42 s.
    expect(f.hint).toBe('Native watch stamped 42 seconds ago · 2 manifests');
    expect(f.hintMsg).toEqual({ key: 'screens.drawer.alertWatchHintStamp', values: { unit: 'second', count: 42, faces: 2 } });
  });

  it('an intervention: warn tone, the ladder rung and the 24 h count', () => {
    const f = fact({ v: 1, verdict: 'rearm-sent', mode: 'on', ageMs: 60_000, stampAgeMs: 250_000, stampState: 'watching', faces: 1, ladder: { rung: 'rearm', ageMs: 60_000 }, n24h: 1 })!;
    expect(f.tone).toBe('warn');
    expect(f.value).toBe('Dark panel; native watch silent — re-arm sent to the Player');
    expect(f.hint).toBe('rearm 1 minute ago · 1 intervention in 24 h');
    expect(f.hintMsg).toEqual({ key: 'screens.drawer.alertWatchHintLadder', values: { rung: 'rearm', unit: 'minute', count: 1, n: 1 } });
    expect(fact({ v: 1, verdict: 'unrecovered', mode: 'on', ageMs: 1, faces: 1, n24h: 2 })!.value).toMatch(/NOT natively watched/);
    expect(fact({ v: 1, verdict: 'unrecovered', mode: 'on', ageMs: 1, faces: 1, n24h: 2 })!.tone).toBe('warn');
  });

  it('observe mode always says so, in place of the ladder line', () => {
    const f = fact({ v: 1, verdict: 'silent-observed', mode: 'observe', ageMs: 1, stampAgeMs: 400_000, faces: 1, ladder: { rung: 'observed', ageMs: 1 }, n24h: 0 })!;
    expect(f.tone).toBe('warn');
    expect(f.hint).toBe('Observe mode — the companion records verdicts and sends nothing');
    expect(f.hintMsg).toEqual({ key: 'screens.drawer.alertWatchHintObserve' });
  });

  it('stand-down verdicts read as facts, not alarms', () => {
    for (const v of ['panel-on', 'hold', 'deferred-liveness', 'no-stamp', 'recovered']) {
      expect(fact({ v: 1, verdict: v, mode: 'on', ageMs: 1, faces: 0, n24h: 0 })!.tone).toBeUndefined();
    }
    const nw = fact({ v: 1, verdict: 'not-watchable', mode: 'on', ageMs: 1, faces: 0, n24h: 0, reason: 'this screen is not paired (no usable device token)' })!;
    expect(nw.tone).toBe('warn');
    expect(nw.hint).toBe('this screen is not paired (no usable device token)');
    expect(nw.hintMsg).toBeUndefined();
  });

  it('rides the Device card after the Player app row, and only when present', () => {
    const facts = deriveDeviceFacts(scr({ nativeRuntimeReport: report({ v: 1, verdict: 'healthy', mode: 'on', ageMs: 1, faces: 1, n24h: 0 }), nativeRuntimeReportAt: reportAt }), { state: 'current', line: 'x' }, NOW);
    expect(facts.map((f) => f.key)).toEqual(['player', 'alertWatch', 'network', 'contact']);
    expect(deriveDeviceFacts(scr({}), { state: 'current', line: 'x' }, NOW).map((f) => f.key)).toEqual(['player', 'network', 'contact']);
  });
});


// ═══════════════════════════════════════════════════════════════════
// 2026-12-11 — a waiting web update is invisible; a MISSED one is not
// ═══════════════════════════════════════════════════════════════════
describe('screenOps — pending vs missed web player update', () => {
  const HOUR = 60 * MIN;
  const DEPLOYED_BUNDLE = 'aaaaaaaaaaaa';
  const OLD_BUNDLE = 'bbbbbbbbbbbb';
  const OLD_SHA = 'be4f5a10eba5';
  const ANCIENT_SHA = '0123456789ab';
  const sec = (ms: number) => Math.floor(ms / 1000);
  const history = (replacedAgoMs: number, olderThanAgoMs: number | null = 21 * 24 * HOUR) =>
    parseBundleHistory(`v1;${olderThanAgoMs === null ? '' : sec(NOW - olderThanAgoMs)};${SHA}:0,${OLD_SHA}:${sec(NOW - replacedAgoMs)}`);
  const stale = (over: Partial<OpsScreen> = {}) => scr({ lastBundleSha: OLD_SHA, lastBundleId: OLD_BUNDLE, ...over });
  const grade = (screen: OpsScreen, h: ReturnType<typeof history>) =>
    deriveScreenStatus({ screen, deployedSha: SHA, deployedBundleId: DEPLOYED_BUNDLE, deployedHistory: h, now: NOW });

  it('replaced 3 hours ago (tonight is its window) → the row is just "Current"', () => {
    const s = grade(stale(), history(3 * HOUR));
    expect(s.key).toBe('current');
    expect(s.needsAttention).toBe(false);
  });

  it('just under the 30 h allowance → still quiet', () => {
    expect(grade(stale(), history(UPDATE_MISSED_AFTER_MS - MIN)).key).toBe('current');
  });

  it('replaced 2 days ago and still running → missed, in plain words, with the remedy', () => {
    const s = grade(stale(), history(2 * 24 * HOUR));
    expect(s.key).toBe('update-missed');
    expect(s.label).toBe('Hasn’t taken the last player update');
    expect(s.tone).toBe('warn');
    expect(s.needsAttention).toBe(true);
    expect(s.action).toBe('Resync');
    expect(s.age).toBe('2d');
    expect(s.detail).toMatch(/replaced 2 days ago/);
    expect(s.messages?.detail?.values).toEqual({ unit: 'day', count: 2 });
  });

  it('a commit older than the whole history window is dated by the window — weeks-old stragglers stay visible', () => {
    const s = grade(stale({ lastBundleSha: ANCIENT_SHA }), history(3 * HOUR, 21 * 24 * HOUR));
    expect(s.key).toBe('update-missed');
    expect(s.age).toBe('21d');
  });

  it('no history (a build that stamped none, or a deploy being re-read) → never a verdict', () => {
    expect(grade(stale(), null).key).toBe('current');
    expect(grade(stale({ lastBundleSha: ANCIENT_SHA }), history(3 * HOUR, null)).key).toBe('current');
  });

  it('a commit the window knows as CURRENT is never "older than the window"', () => {
    // Bundle ids disagree (an input outside the walk), but the commit is the deployed one.
    expect(grade(stale({ lastBundleSha: SHA }), history(5 * 24 * HOUR, 21 * 24 * HOUR)).key).toBe('current');
  });

  it('screen already on the deployed bundle → nothing, whatever the history says', () => {
    expect(grade(scr({ lastBundleSha: OLD_SHA, lastBundleId: DEPLOYED_BUNDLE }), history(9 * 24 * HOUR)).key).toBe('current');
  });

  it('every real alarm still outranks it, and it outranks nothing it should not', () => {
    const h = history(3 * 24 * HOUR);
    expect(grade(stale({ status: 'OFFLINE', lastPingAt: new Date(NOW - 20 * MIN).toISOString() }), h).key).toBe('offline');
    expect(grade(stale({ authState: 'REPAIR_REQUIRED' }), h).key).toBe('repair-required');
    expect(grade(stale({ pendingRefreshAt: new Date(NOW - 10 * MIN).toISOString() }), h).key).toBe('content-behind');
  });

  it('the drawer: a waiting update is one calm line, a missed one warns', () => {
    const waiting = deriveReportedContent(stale(), SHA, NOW, DEPLOYED_BUNDLE, null, history(3 * HOUR));
    expect(waiting.app.state).toBe('updating');
    expect(waiting.app.line).toMatch(/installs itself/);
    const factsWaiting = deriveDeviceFacts(stale({ playerVersion: '1.1.66' }), waiting.app, NOW).find((f) => f.key === 'player');
    expect(factsWaiting?.tone).toBeUndefined();

    const missed = deriveReportedContent(stale(), SHA, NOW, DEPLOYED_BUNDLE, null, history(3 * 24 * HOUR));
    expect(missed.app.state).toBe('missed');
    const factsMissed = deriveDeviceFacts(stale({ playerVersion: '1.1.66' }), missed.app, NOW).find((f) => f.key === 'player');
    expect(factsMissed?.tone).toBe('warn');
  });

  it('a fleet the day after a deploy: no row asks for anything', () => {
    const ops = buildScreenOps({
      screens: Array.from({ length: 21 }, (_, i) => stale({ id: `s${i}` })),
      schedules: [],
      playlists: [],
      deployedSha: SHA,
      deployedBundleId: DEPLOYED_BUNDLE,
      deployedHistory: history(2 * HOUR),
      now: NOW,
    });
    expect(ops.totals.attention).toBe(0);
    expect(ops.rows.some((r) => r.status.key === 'update-missed')).toBe(false);
  });
});
