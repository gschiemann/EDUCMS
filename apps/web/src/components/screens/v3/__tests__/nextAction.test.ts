/**
 * nextAction.ts — the Overview's one button and its four health facts
 * (2026-12-11 drawer redesign). Every fixture is made up.
 */
import { NEED_PRIORITY, healthFacts, nextAction, updateWaitsForTap } from '../nextAction';
import { buildScreenOps, type OpsScreen } from '../screenOps';

const NOW = Date.parse('2026-12-11T15:00:00.000Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const MIN = 60_000;

describe('nextAction — one button, the rest one quiet line', () => {
  it('pins the approved priority: verify > storage full > update waiting for a tap > setup', () => {
    expect(NEED_PRIORITY).toEqual(['verify', 'storage', 'update', 'setup']);
  });

  it('nothing reported → nothing asked', () => {
    expect(nextAction({})).toEqual({ primary: null, others: [] });
  });

  it('everything at once: verify gets the button, the others follow in order', () => {
    expect(nextAction({ authState: 'REPAIR_REQUIRED', storageWarning: 'critical', updateWaitingForTap: true, setupStepsLeft: 3 }))
      .toEqual({ primary: 'verify', others: ['storage', 'update', 'setup'] });
  });

  it('storage outranks an update and setup when there is nothing to verify', () => {
    expect(nextAction({ authState: 'PROVEN', storageWarning: 'critical', updateWaitingForTap: true, setupStepsLeft: 1 }))
      .toEqual({ primary: 'storage', others: ['update', 'setup'] });
  });

  it('an update waiting for a tap outranks setup', () => {
    expect(nextAction({ updateWaitingForTap: true, setupStepsLeft: 2 })).toEqual({ primary: 'update', others: ['setup'] });
  });

  it('setup alone is the button', () => {
    expect(nextAction({ setupStepsLeft: 2 })).toEqual({ primary: 'setup', others: [] });
  });

  it('"almost full" storage, zero setup steps and an unknown setup are not needs', () => {
    expect(nextAction({ storageWarning: 'almost-full', setupStepsLeft: 0 })).toEqual({ primary: null, others: [] });
    expect(nextAction({ setupStepsLeft: null })).toEqual({ primary: null, others: [] });
  });

  it('only REPAIR_REQUIRED is a verify need', () => {
    for (const s of ['PROVEN', 'UNPROVEN', null, undefined]) {
      expect(nextAction({ authState: s }).primary).toBeNull();
    }
  });
});

describe('updateWaitsForTap', () => {
  it('a current NEEDS_TAP hold from the server', () => {
    expect(updateWaitsForTap({
      forceApkUpdatePendingAt: ago(30 * MIN), forceApkUpdateHold: 'NEEDS_TAP', forceApkUpdateHoldAt: ago(20 * MIN),
    }, NOW)).toBe(true);
  });

  it('not once the screen reports install progress after the hold (someone is at the panel)', () => {
    expect(updateWaitsForTap({
      forceApkUpdatePendingAt: ago(30 * MIN), forceApkUpdateHold: 'NEEDS_TAP', forceApkUpdateHoldAt: ago(20 * MIN),
      lastOtaState: 'INSTALLING', lastOtaAt: ago(MIN),
    }, NOW)).toBe(false);
  });

  it('a pending push that is only sent, or a bare old NEEDS_TAP state, is not a need', () => {
    expect(updateWaitsForTap({ forceApkUpdatePendingAt: ago(MIN), forceApkUpdateOfferCount: 1 }, NOW)).toBe(false);
    expect(updateWaitsForTap({ lastOtaState: 'NEEDS_TAP', lastOtaAt: ago(MIN) }, NOW)).toBe(false);
  });

  it('a fresh companion report of a pending install tap', () => {
    expect(updateWaitsForTap({
      managerHealth: { installTapPendingSince: ago(40 * MIN) }, managerHealthAt: ago(2 * MIN),
    }, NOW)).toBe(true);
  });

  it('…but not a stale one', () => {
    expect(updateWaitsForTap({
      managerHealth: { installTapPendingSince: ago(4 * 60 * MIN) }, managerHealthAt: ago(3 * 60 * MIN),
    }, NOW)).toBe(false);
  });
});

function row(over: Partial<OpsScreen> = {}) {
  const screen: OpsScreen = {
    id: 'scr-1', name: 'Lobby', status: 'ONLINE', lastPingAt: ago(8_000),
    renderHealth: 'OK', renderStale: false, lastRenderedAt: ago(20_000), lastRenderedHash: 'content:1',
    pendingRefreshAt: null, pushChannel: 'live', authState: 'PROVEN',
    ...over,
  };
  return buildScreenOps({ screens: [screen], schedules: [], playlists: [], deployedSha: null, now: NOW }).rows[0];
}

describe('healthFacts — four facts, each the screen’s own report', () => {
  it('a healthy screen: online, verified, a fresh picture report', () => {
    const facts = healthFacts(row(), NOW);
    expect(facts.map((f) => f.key)).toEqual(['connection', 'verified', 'content', 'picture']);
    expect(facts[0]).toMatchObject({ value: { key: 'online' }, tone: 'ok' });
    expect(facts[1]).toMatchObject({ value: { key: 'verified' }, tone: 'ok' });
    expect(facts[3]).toMatchObject({ value: { key: 'pictureReported', values: { ago: '20s' } }, tone: 'ok' });
  });

  it('a screen waiting for its code says so on Verified, and nothing else changes', () => {
    const facts = healthFacts(row({ authState: 'REPAIR_REQUIRED' }), NOW);
    expect(facts[1]).toMatchObject({ value: { key: 'needsCode' }, tone: 'warn' });
    expect(facts[0].tone).toBe('ok');
  });

  it('offline names when it last answered; an old picture report is amber, never green', () => {
    const facts = healthFacts(row({ status: 'OFFLINE', lastPingAt: ago(2 * 60 * MIN), lastRenderedAt: ago(3 * 60 * MIN) }), NOW);
    expect(facts[0]).toMatchObject({ value: { key: 'offlineSince', values: { ago: '2h' } }, tone: 'bad' });
    expect(facts[3]).toMatchObject({ value: { key: 'pictureReported', values: { ago: '3h' } }, tone: 'warn' });
  });

  it('no picture report and no credential state are "not reported" — never a guess', () => {
    const facts = healthFacts(row({ lastRenderedAt: null, authState: null }), NOW);
    expect(facts[1]).toMatchObject({ value: { key: 'notReported' }, tone: 'neutral' });
    expect(facts[3]).toMatchObject({ value: { key: 'notReported' }, tone: 'neutral' });
  });
});
