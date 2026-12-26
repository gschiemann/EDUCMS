/**
 * fleetCommand.ts — Fleet Command derivation (2026-08-31, Phase 1).
 *
 * Turns the SAME three payloads the classic district command center reads
 * (fleet / district readiness / pending approvals) plus the deployed bundle
 * SHA into the Fleet Command surface: five independent assurance signals, a
 * prioritized exception inbox, a live convergence summary, and a dense
 * per-location table.
 *
 * ── The five truths (design README, 2026-08-31) ──────────────────────
 * "Online" is ONE signal of five, never a synonym for healthy:
 *   1. CONTENT CURRENT — on the deployed bundle AND no unacknowledged
 *      refresh command outstanding. Ack is VALUE-identity (refreshAckMs
 *      echoes pendingRefreshAtMs) — never clock comparison.
 *   2. DEVICE ONLINE   — heartbeat within the liveness window (server-graded).
 *   3. PUSH LIVE       — realtime channel stamped live (vs polling backstop).
 *   4. EMERGENCY READY — the per-vertical readiness verdict, its own state,
 *      never inferred from ordinary content health.
 *   5. SHOWING CONTENT — render-proof: confirmed picture (grade 'painting').
 *
 * ── Never cry wolf (inherited from districtRollup) ───────────────────
 * A signal whose input never answered reports state 'unknown' and its pill
 * renders gray — counters are suppressed, not zeroed. Bundle skew with no
 * deployed SHA grades every screen 'unknown' (deriveBundleSkew fails closed).
 *
 * PURE — no React, no network, no wall clock. Unit-tested without mounting
 * the dashboard.
 */

import { deriveRenderTrustGrade } from '@/components/screens/renderTrust';
import { deriveBundleSkew, missedBundleUpdateSinceMs, type BundleHistory } from '@/components/screens/bundleSkew';
import {
  buildDistrictRollup,
  compareScorecards,
  type BuildDistrictRollupInput,
  type SchoolScorecard,
} from './districtRollup';

/**
 * The words. This module derives sentences, so the caller hands it the
 * operator's own language: `useTranslations('fleetCommand')` in a component,
 * the test translator in a suite. Required, never defaulted, so a surface
 * cannot silently print English.
 */
export type FleetT = (key: string, values?: Record<string, string | number>) => string;

/** The fleet-row subset this module reads (superset of FleetScreenLike). */
export interface FleetCommandScreen {
  id: string;
  name: string;
  status: string;
  renderHealth?: 'OK' | 'STALE' | 'UNKNOWN' | null;
  renderStale?: boolean | null;
  /** Last render proof, as the API sends it. `deriveRenderTrustGrade` reads
   *  the hash's `idle:` prefix to tell "nothing scheduled" from "should be
   *  painting and isn't"; before 2026-09-03 the row carried neither and
   *  `gradeOf`'s `as any` reads were always undefined, so every idle screen
   *  graded `not-painting` and opened an incident. */
  lastRenderedAt?: string | null;
  lastRenderedHash?: string | null;
  pushChannel?: 'live' | 'stale' | 'unknown' | null;
  lastBundleSha?: string | null;
  /** `Screen.lastBundleId` — the identity the player actually reloads on
   *  (2026-09-21). Preferred over the SHA whenever both sides report one. */
  lastBundleId?: string | null;
  pendingRefreshAtMs?: number | null;
  refreshAckMs?: number | null;
  /** Offline emergency tier as the screen last reported it (never-evict),
   *  plus the large download in flight (DV, 2026-09-27) as `downloading`. */
  lastCacheReport?: { emergency?: { count?: number }; downloading?: unknown } | null;
  /** When that report arrived — a download snapshot is progress only while fresh. */
  lastCacheReportAt?: string | null;
  /** Server-stamped credential verdict (2026-08-30). */
  authState?: string | null;
  /** Last heartbeat — the only thing that can date an offline screen. */
  lastPingAt?: string | null;
  sourceTenant: { id: string; name: string; slug: string } | null;
}

/**
 * 'off' (2026-09-24): the signal is deliberately not in play. Today only the
 * emergency pill uses it — when every location with screens has alerts turned
 * off. It is neither unknown (the data answered) nor a grade.
 */
export type AssuranceState = 'ok' | 'warn' | 'bad' | 'unknown' | 'off';

export interface AssurancePill {
  /** Numerator — screens (or locations) satisfying the signal. */
  n: number;
  /** Denominator the numerator is measured against. */
  total: number;
  state: AssuranceState;
}

export interface ExceptionRow {
  /** Worst-first order is the array order — no client re-sorting. */
  kind:
    | 'emergency'
    | 'not-painting'
    | 'offline'
    | 'content-behind'
    | 'push-stale'
    // 2026-09-04 — its OWN kind, not a flavour of 'not-painting'. Render
    // proof is a WRITE and SEC-001 refuses every write from an unproven
    // credential, so a downgraded screen posts no proof no matter how well
    // it is painting. Before this it fell out of the inbox entirely once
    // `deriveRenderTrustGrade` stopped calling it 'not-painting'.
    | 'repair-required'
    | 'approvals'
    | 'setup';
  /** Location this exception belongs to (switch target). */
  tenantId: string;
  tenantName: string;
  slug: string;
  /** One plain-English line, already worded for a standard user. */
  headline: string;
  detail: string;
  /** Where the fix lives inside that location. */
  path: string;
  /** Number of screens/items implicated (badge). */
  count: number;
  /**
   * The ONE screen this row is about (screen-level kinds). Absent on a
   * location-level row and on a "+N more" aggregate — which is exactly what
   * gates the per-screen recovery button: a control that claims to fix "3
   * screens at Peak West" would be a lie, so the aggregate never gets one.
   */
  screenId?: string;
  /**
   * That screen's display name, carried alongside the id so a surface that
   * lays the row out as LOCATION-then-screen (the Network Atlas inbox) never
   * has to re-parse it back out of `headline`.
   */
  screenName?: string;
  /** True on a "+N more at X" row — it names a count, never one screen. */
  aggregate?: boolean;
  /**
   * Compact age of the problem ("18m"), rendered as the accent in the
   * headline. ABSENT whenever we cannot date it — an undated row says
   * nothing rather than guessing, and a future-dated stamp (clock skew on a
   * signage box) is treated as no evidence, never as a negative age.
   */
  age?: string;
}

export interface ConvergenceSummary {
  /** Screens confirmed on current content (among gradeable online screens). */
  confirmed: number;
  /** Screens with an update still propagating (behind bundle or unacked refresh). */
  propagating: number;
  /** Online screens whose content state could actually be graded. */
  gradeable: number;
  /** True when nothing is propagating and at least one screen was gradeable. */
  settled: boolean;
}

/**
 * Why a location's readiness is NOT_CONFIGURED. Never "no alert content":
 * every alert type has a standard message (@cms/api-types emergency-wording),
 * so an armed location with nothing of its own can still show an alert.
 *   'delivery'  VenueOS itself cannot send alerts right now.
 *   'offline'   none of the location's screens was online at the check.
 */
export type AlertBlock = 'delivery' | 'offline';

export function alertBlockOf(
  readiness: SchoolScorecard['readiness'],
  deliveryStatus: string | null | undefined,
): AlertBlock | null {
  if (readiness !== 'NOT_CONFIGURED') return null;
  return deliveryStatus === 'missing' ? 'delivery' : 'offline';
}

export interface LocationRow extends SchoolScorecard {
  /** Set only when readiness is NOT_CONFIGURED — see `alertBlockOf`. */
  alertBlock?: AlertBlock | null;
  /**
   * Screens `gradeMapScreen` grades 'behind': an update was sent and is not
   * confirmed past the grace window. A screen on the previous web player is
   * NOT behind — it plays its content and updates itself.
   */
  contentBehind: number;
  /** `gradeMapScreen` → 'playing' (online, picture confirmed). */
  screensPlaying: number;
  /** `gradeMapScreen` → 'syncing' (update sent moments ago, confirmation due). */
  screensSyncing: number;
  /** `gradeMapScreen` → 'unconfirmed' (answering, no picture proof yet). */
  screensUnconfirmed: number;
  /** Playing on the previous web player — calm and self-healing, never an ask. */
  screensAppUpdating: number;
  /** Online screens on the polling backstop (no live push channel). */
  pushStale: number;
  /**
   * Screens holding emergency content locally — measured over ALL the
   * location's screens, not just the online ones, because the whole point of
   * the never-evict tier is that it survives the network going away. A screen
   * that has never reported a cache report counts as NOT cached (absence is
   * "no data", never a claim it is ready).
   */
  emergencyCached: number;
  /**
   * False when the location has no screens paired at all. A screenless
   * location can't display ANYTHING — its one actionable truth is "set up
   * a screen", so it gets a single calm 'setup' inbox row instead of an
   * emergency alarm, is excluded from the emergency-ready denominator,
   * and sorts to the bottom of the table (2026-08-31 operator feedback).
   */
  hasScreens: boolean;
}

export interface FleetCommand {
  assurance: {
    contentCurrent: AssurancePill;
    online: AssurancePill;
    pushLive: AssurancePill;
    emergencyReady: AssurancePill;
    showingContent: AssurancePill;
  };
  inbox: ExceptionRow[];
  /** Rows beyond the inbox cap (rendered as "+N more"). */
  inboxOverflow: number;
  /**
   * The SAME rows, uncapped, in the same worst-first order. The dashboard
   * card shows the top six; the Network Atlas groups the whole list by
   * category with real per-category counts, and a category whose rows were
   * silently truncated to six would report a lie in its own header.
   */
  inboxAll: ExceptionRow[];
  convergence: ConvergenceSummary;
  locations: LocationRow[];
  coverage: { readiness: boolean; approvals: boolean };
  allClear: boolean;
}

const INBOX_CAP = 6;

/**
 * Screens named individually per (kind, location) before the rest collapse
 * into one "+N more at X" row. Three is the mock's row count and the point
 * where a per-screen list stops being a to-do and starts being a wall.
 */
const ROWS_PER_KIND_PER_LOCATION = 3;

/**
 * Compact age ("42s" / "18m" / "3h" / "2d"), or undefined when there is no
 * evidence to date. A FUTURE timestamp returns undefined on purpose: signage
 * boxes run minutes of clock skew, and "-4m behind" is worse than silence.
 */
function ageLabel(t: FleetT, atMs: number | null | undefined, now: number): string | undefined {
  if (atMs == null || !Number.isFinite(atMs)) return undefined;
  const sec = Math.floor((now - atMs) / 1000);
  if (sec < 0) return undefined;
  if (sec < 60) return t('age.s', { n: sec });
  const min = Math.floor(sec / 60);
  if (min < 60) return t('age.m', { n: min });
  const hr = Math.floor(min / 60);
  if (hr < 24) return t('age.h', { n: hr });
  return t('age.d', { n: Math.floor(hr / 24) });
}

/** The same age spelled out for a sentence ("18 minutes"). */
function ageWords(t: FleetT, atMs: number | null | undefined, now: number): string | undefined {
  if (atMs == null || !Number.isFinite(atMs)) return undefined;
  const sec = Math.floor((now - atMs) / 1000);
  if (sec < 0) return undefined;
  const plural = (count: number, unit: string) => t(`ageWords.${unit}`, { count });
  if (sec < 60) return plural(sec, 'second');
  const min = Math.floor(sec / 60);
  if (min < 60) return plural(min, 'minute');
  const hr = Math.floor(min / 60);
  if (hr < 24) return plural(hr, 'hour');
  return plural(Math.floor(hr / 24), 'day');
}

/** Parsed heartbeat, or null — an unparseable stamp is no evidence. */
function pingMs(s: Pick<FleetCommandScreen, 'lastPingAt'>): number | null {
  if (!s.lastPingAt) return null;
  const t = Date.parse(s.lastPingAt);
  return Number.isFinite(t) ? t : null;
}

/**
 * Render grade, called with the SAME context the district rollup uses so the
 * per-screen rows can never name a screen the rollup's own counter doesn't
 * count. (`authState` reached this read only through a cast until the fleet
 * payload carried it — 2026-09-27; absent still reads as null.)
 */
function gradeOf(s: FleetCommandScreen, nowMs?: number) {
  return deriveRenderTrustGrade({
    status: s.status,
    renderHealth: s.renderHealth ?? null,
    renderStale: s.renderStale ?? null,
    lastRenderedAtMs: s.lastRenderedAt ? new Date(s.lastRenderedAt).getTime() : null,
    lastRenderedHash: s.lastRenderedHash ?? null,
    authState: s.authState ?? null,
    ...(nowMs != null ? { nowMs } : {}),
  });
}

/** Screen display name, never blank — an unnamed row is unactionable. */
function screenName(t: FleetT, s: FleetCommandScreen): string {
  return s.name?.trim() || t('unnamedScreen');
}

/**
 * WHY a screen is behind — the two causes are not the same fact, and saying
 * so is the whole point (2026-09-16).
 *
 *   'push-unacked'  an update was SENT to this screen and it has not confirmed
 *                   it. The assigned content really may not be on the glass.
 *   'stale-bundle'  the screen is running an older PAGE BUNDLE than the one
 *                   currently deployed. Its content is unaffected: it is
 *                   playing exactly what it was told to play, using slightly
 *                   older app code, and the drift detector reloads it on its
 *                   own (poll, then a 60-300s spread, then deferred behind
 *                   playback to a 12-minute cap).
 *
 * Greg, 2026-09-16, twice in one afternoon — first "why is every screen showing
 * its behind? i havent changed anything on the playlists", then "still getting
 * content behind on a few screens...they are online and rotating content right
 * now". Both times every row read "Content behind · Reported: older app
 * version", and both times the cause was a WEB DEPLOY I had just pushed, which
 * moves deployedSha out from under every panel at once. One of those rows had
 * NOTHING SCHEDULED and still claimed to be behind on content, which is not a
 * claim this data can support.
 *
 * `isContentBehind` keeps its exact truth table so every district surface,
 * count and inbox row is unchanged; only the per-screen page, which is where
 * the alarm was read, distinguishes the two.
 */
export type ContentBehindCause = 'push-unacked' | 'stale-bundle';

export function contentBehindCause(
  s: Pick<
    FleetCommandScreen,
    'status' | 'lastBundleSha' | 'lastBundleId' | 'pendingRefreshAtMs' | 'refreshAckMs'
  >,
  deployedSha: string | null,
  /**
   * The deployed client-bundle identity (2026-09-21). OPTIONAL so a caller
   * that has not been threaded through behaves exactly as it did before —
   * SHA comparison — rather than failing to compile or, worse, grading off a
   * half-supplied answer.
   */
  deployedBundleId?: string | null,
): ContentBehindCause | null {
  if (s.status !== 'ONLINE') return null;
  // An outstanding push outranks bundle skew: it is the stronger claim, and
  // during a deploy a screen commonly wears both.
  if (s.pendingRefreshAtMs != null && s.refreshAckMs !== s.pendingRefreshAtMs) return 'push-unacked';
  const skew = deriveBundleSkew({
    status: s.status,
    reportedSha: s.lastBundleSha,
    deployedSha,
    reportedBundleId: s.lastBundleId,
    deployedBundleId,
  });
  if (skew === 'stale') return 'stale-bundle';
  return null;
}

/** Is this screen behind on content? Fails closed to `false` on no evidence. */
export function isContentBehind(
  s: Pick<
    FleetCommandScreen,
    'status' | 'lastBundleSha' | 'lastBundleId' | 'pendingRefreshAtMs' | 'refreshAckMs'
  >,
  deployedSha: string | null,
  deployedBundleId?: string | null,
): boolean {
  return contentBehindCause(s, deployedSha, deployedBundleId) !== null;
}

/**
 * How long an outstanding push may go unconfirmed before it is a fault
 * (2026-09-28). A screen reloads within seconds of a Resync, but its
 * confirmation is a report it makes AFTER it is back — so for this window the
 * honest word is "syncing", never "behind". The Screens page (`screenOps.ts`)
 * re-exports this same constant.
 */
export const PUSH_CONFIRM_GRACE_MS = 90_000;

/**
 * THE per-screen verdict the fleet map prints (2026-10-12).
 *
 * Owner, RIOT Cleveland: the location card said "2 current · 1 behind", its
 * three screen tiles each said BEHIND, and the summary under the map said
 * "3 screens · 0 playing · 1 needs an update". Three graders were answering
 * three different questions:
 *   - the location row counted only an UNCONFIRMED PUSH as behind
 *     (`push-unacked`, the 2026-09-21 rule);
 *   - the tiles called `isContentBehind`, which ALSO counts a screen that is
 *     merely running the previous web player (`stale-bundle` — it plays its
 *     content and updates itself; after every web deploy that is nearly the
 *     whole fleet);
 *   - "playing" meant "needs nothing at all", so a stale-bundle screen that
 *     was showing its content counted as NOT playing.
 * Every map consumer — location counts, tiles, pin ring, chips, the summary
 * and "playing" — now reads THIS function. The states are mutually
 * exclusive, so a location's counts add up to its screen total.
 *
 * Precedence: offline > no picture > behind (an update was sent and is not
 * confirmed past the grace window) > syncing (inside it) > playing (online,
 * picture confirmed) > unconfirmed (answering but no picture proof — idle,
 * downloading, checking, chronic silence, re-pair … — or never paired).
 */
export type MapScreenState = 'offline' | 'no-picture' | 'behind' | 'syncing' | 'playing' | 'unconfirmed';

export interface MapScreenGrade {
  state: MapScreenState;
  /**
   * Running a web player build that was REPLACED longer ago than its update
   * window allows (2026-12-11, `missedBundleUpdateSinceMs`) — it has missed
   * the automatic update. NOT set for a screen whose newer build is merely
   * waiting for tonight's window: that is the auto-update working, and the
   * owner should never see it ("I should never even see the status that the
   * player needs an update"). False whenever the caller has no build history.
   */
  appUpdating: boolean;
  /** When the unconfirmed update was sent (behind / syncing only). */
  pushSentAtMs: number | null;
}

export function gradeMapScreen(
  s: FleetCommandScreen,
  deployedSha: string | null,
  deployedBundleId: string | null | undefined,
  now: number,
  /** When each recent build was replaced (`useDeployedBundle().history`). */
  history?: BundleHistory | null,
): MapScreenGrade {
  if (s.status === 'OFFLINE') return { state: 'offline', appUpdating: false, pushSentAtMs: null };
  const cause = contentBehindCause(s, deployedSha, deployedBundleId);
  const appUpdating =
    cause === 'stale-bundle' &&
    missedBundleUpdateSinceMs(
      { status: s.status, reportedSha: s.lastBundleSha, deployedSha, reportedBundleId: s.lastBundleId, deployedBundleId, history },
      now,
    ) !== null;
  const render = gradeOf(s, now);
  if (render === 'not-painting') return { state: 'no-picture', appUpdating, pushSentAtMs: null };
  if (cause === 'push-unacked') {
    const at = s.pendingRefreshAtMs ?? null;
    const since = at == null ? null : now - at;
    const syncing = since != null && since >= 0 && since < PUSH_CONFIRM_GRACE_MS;
    return { state: syncing ? 'syncing' : 'behind', appUpdating: false, pushSentAtMs: at };
  }
  if (s.status === 'ONLINE' && render === 'painting') return { state: 'playing', appUpdating, pushSentAtMs: null };
  return { state: 'unconfirmed', appUpdating, pushSentAtMs: null };
}

/**
 * Does this screen hold emergency content locally? Fails closed: a missing
 * report, a missing `emergency` block, or a zero count all read as NOT cached.
 * Never infer readiness from silence.
 */
function hasEmergencyCache(s: Pick<FleetCommandScreen, 'lastCacheReport'>): boolean {
  const count = s.lastCacheReport?.emergency?.count;
  return typeof count === 'number' && count > 0;
}

/** Can this screen's content state be graded at all? (online + any evidence) */
function isContentGradeable(
  s: Pick<FleetCommandScreen, 'status' | 'lastBundleSha' | 'lastBundleId' | 'pendingRefreshAtMs'>,
  deployedSha: string | null,
  deployedBundleId?: string | null,
): boolean {
  if (s.status !== 'ONLINE') return false;
  // Either identity being comparable on BOTH sides is evidence. Mirrors the
  // two lanes `deriveBundleSkew` will actually take, so "gradeable" can never
  // disagree with what the grade came out as — the denominator of "App
  // current n/total" and its numerator have to be answering the same question.
  const skewKnown =
    (!!deployedBundleId && !!s.lastBundleId) || (!!deployedSha && !!s.lastBundleSha);
  return skewKnown || s.pendingRefreshAtMs != null;
}

export function buildFleetCommand(input: {
  screens: FleetCommandScreen[];
  rollupInput: BuildDistrictRollupInput;
  deployedSha: string | null;
  /**
   * Deployed client-bundle identity (2026-09-21) — the identity the player
   * actually reloads on. OPTIONAL: a caller that does not supply it keeps
   * today's SHA comparison rather than breaking.
   */
  deployedBundleId?: string | null;
  /** When each recent build was replaced — see `gradeMapScreen`. */
  history?: BundleHistory | null;
  /**
   * The ONE clock read this module makes, injected so it stays testable and
   * so every age on a single render is measured against the same instant.
   * Only the inbox's age labels depend on it — every assurance count, the
   * convergence summary and the location table are clock-free.
   */
  now?: number;
  /** The operator's language, namespace `fleetCommand`. */
  t: FleetT;
}): FleetCommand {
  const { t } = input;
  const { screens, deployedSha, deployedBundleId, history } = input;
  const now = input.now ?? Date.now();
  const rollup = buildDistrictRollup(input.rollupInput);

  const online = screens.filter((s) => s.status === 'ONLINE');
  const offline = screens.filter((s) => s.status === 'OFFLINE');

  // ── per-screen truths ────────────────────────────────────────────
  const behind = online.filter((s) => isContentBehind(s, deployedSha, deployedBundleId));
  // THE EXCEPTION IS THE UNCONFIRMED PUSH, NOT THE OLDER BUILD (2026-09-21).
  // `behind` holds two very different screens: one that was SENT an update
  // and has not confirmed it ('push-unacked' — a real delivery question), and
  // one that is merely running an older page bundle ('stale-bundle'), which
  // plays its assigned content and reloads itself. The Screens page learned
  // that distinction on 2026-09-0x ('app-updating', calm, no ask); this page
  // never did, so after every web deploy the inbox named the whole fleet
  // "Behind on content", each row with a Resync button, under "N things need
  // attention" — the operator, from his phone: "our app needs to self heal
  // not … be asking me to do shit all the time". Only the unconfirmed push
  // is an inbox row and a location's "behind" count. The "App current" pill
  // still reads `behind`: it is a statement about app version, not an ask.
  //
  // 2026-10-12: a push still inside its confirmation window is 'syncing', not
  // behind — same rule, same constant, as the Screens page and the map.
  const pushUnacked = behind.filter(
    (s) =>
      contentBehindCause(s, deployedSha, deployedBundleId) === 'push-unacked'
      && gradeMapScreen(s, deployedSha, deployedBundleId, now).state !== 'syncing',
  );
  const gradeable = online.filter((s) => isContentGradeable(s, deployedSha, deployedBundleId));
  const pushStale = online.filter((s) => s.pushChannel === 'stale');
  const painting = online.filter((s) => gradeOf(s) === 'painting');
  // The SCREENS behind the rollup's not-painting counter — same grade call,
  // so a named row and the counter can never disagree.
  const notPaintingScreens = screens.filter((s) => gradeOf(s) === 'not-painting');
  // Screens whose CREDENTIAL is the story. Same single derivation, so a
  // screen appears in exactly one of these two buckets and the district's
  // "no picture confirmed" counter stops absorbing a credential incident.
  const repairRequiredScreens = screens.filter((s) => gradeOf(s) === 'repair-required');
  const notPainting = rollup.needsAction.notPaintingScreens;

  // ── per-location extension of the scorecards ─────────────────────
  // Every per-screen count on a location comes from ONE grader
  // (`gradeMapScreen`) — the tiles, chips, pin ring and summary read the same
  // numbers, so the card can never say "1 behind" over three BEHIND tiles.
  type MapCounts = Record<MapScreenState, number> & { appUpdating: number };
  const mapCountsByTenant = new Map<string, MapCounts>();
  for (const s of screens) {
    const tid = s.sourceTenant?.id;
    if (!tid) continue;
    let c = mapCountsByTenant.get(tid);
    if (!c) {
      c = { offline: 0, 'no-picture': 0, behind: 0, syncing: 0, playing: 0, unconfirmed: 0, appUpdating: 0 };
      mapCountsByTenant.set(tid, c);
    }
    const g = gradeMapScreen(s, deployedSha, deployedBundleId, now, history);
    c[g.state] += 1;
    if (g.appUpdating && g.state === 'playing') c.appUpdating += 1;
  }
  const pushStaleByTenant = new Map<string, number>();
  for (const s of pushStale) {
    const tid = s.sourceTenant?.id;
    if (tid) pushStaleByTenant.set(tid, (pushStaleByTenant.get(tid) ?? 0) + 1);
  }
  // Emergency cache is counted over EVERY screen (see LocationRow) — an
  // offline screen with the alert media already stored is the case this
  // column exists to prove.
  const cachedByTenant = new Map<string, number>();
  for (const s of screens) {
    const tid = s.sourceTenant?.id;
    if (tid && hasEmergencyCache(s)) cachedByTenant.set(tid, (cachedByTenant.get(tid) ?? 0) + 1);
  }
  const locations: LocationRow[] = rollup.schools
    .map((sc) => ({
      ...sc,
      // Same verdict the rollup reached (both are the graded not-painting
      // call); re-read here so every per-screen count on the row has ONE source.
      notPainting: mapCountsByTenant.get(sc.tenantId)?.['no-picture'] ?? 0,
      contentBehind: mapCountsByTenant.get(sc.tenantId)?.behind ?? 0,
      screensPlaying: mapCountsByTenant.get(sc.tenantId)?.playing ?? 0,
      screensSyncing: mapCountsByTenant.get(sc.tenantId)?.syncing ?? 0,
      screensUnconfirmed: mapCountsByTenant.get(sc.tenantId)?.unconfirmed ?? 0,
      screensAppUpdating: mapCountsByTenant.get(sc.tenantId)?.appUpdating ?? 0,
      pushStale: pushStaleByTenant.get(sc.tenantId) ?? 0,
      emergencyCached: cachedByTenant.get(sc.tenantId) ?? 0,
      hasScreens: sc.screensTotal > 0,
      alertBlock: alertBlockOf(sc.readiness, input.rollupInput.readiness?.delivery?.status),
    }))
    .sort((a, b) =>
      // Screenless locations park at the bottom — they have nothing to
      // alarm about and nothing to rank; within each half, worst first.
      Number(b.hasScreens) - Number(a.hasScreens) || compareScorecards(a, b),
    );

  // ── the five pills ───────────────────────────────────────────────
  const readinessKnown = rollup.coverage.readiness;
  // Emergency readiness is measured over locations that HAVE screens — a
  // screenless location can't display an alert (or anything else); it is
  // a setup task, not an emergency gap (2026-08-31 operator feedback).
  const screenful = rollup.schools.filter((s) => s.screensTotal > 0);
  // …and over locations whose alerts are ON (2026-09-24). A location with the
  // capability off (readiness DISABLED) is not graded: it is not in the
  // denominator, never a gap, and never an inbox row. Greg, on a print shop
  // the pill had counted against him: "i havent even enabled it".
  const armed = screenful.filter((s) => s.readiness !== 'DISABLED');
  const readyLocations = readinessKnown
    ? armed.filter((s) => s.readiness === 'READY').length
    : 0;

  const assurance: FleetCommand['assurance'] = {
    contentCurrent: {
      n: gradeable.length - behind.length,
      total: gradeable.length,
      state:
        gradeable.length === 0 ? 'unknown' : behind.length === 0 ? 'ok' : 'warn',
    },
    online: {
      n: online.length,
      total: screens.length,
      state:
        screens.length === 0 ? 'unknown'
        : online.length === screens.length ? 'ok'
        : online.length === 0 ? 'bad'
        : 'warn',
    },
    pushLive: {
      n: online.filter((s) => s.pushChannel === 'live').length,
      total: online.length,
      state:
        online.length === 0 ? 'unknown' : pushStale.length === 0 ? 'ok' : 'warn',
    },
    emergencyReady: {
      n: readyLocations,
      total: armed.length,
      state:
        !readinessKnown || screenful.length === 0 ? 'unknown'
        : armed.length === 0 ? 'off'
        : armed.some((s) => s.readiness === 'NOT_CONFIGURED') ? 'bad'
        : armed.some((s) => s.readiness === 'NEEDS_ATTENTION') ? 'warn'
        : 'ok',
    },
    showingContent: {
      n: painting.length,
      total: online.length,
      state:
        online.length === 0 ? 'unknown' : notPainting > 0 ? 'bad' : 'ok',
    },
  };

  // ── exception inbox, worst first ─────────────────────────────────
  // Order mirrors compareScorecards: emergency > not-painting > offline >
  // content-behind > push-stale > approvals.
  //
  // GRANULARITY (2026-08-31, design-mock parity): the four SCREEN-level kinds
  // emit ONE ROW PER SCREEN — the mock's "G43 · Behind on content · 18m", not
  // "Peak West · 3 screens behind". A row that names a screen can carry a
  // recovery button for that screen; a row that counts screens cannot, which
  // is why the aggregate tail row deliberately has no screenId. The three
  // LOCATION-level kinds (emergency, approvals, setup) stay one row per
  // location: they are properties of the location, not of any screen.
  const inbox: ExceptionRow[] = [];

  /** Screens of one kind, bucketed by owning location. */
  const bucketByTenant = (rows: FleetCommandScreen[]) => {
    const m = new Map<string, FleetCommandScreen[]>();
    for (const s of rows) {
      const tid = s.sourceTenant?.id;
      if (!tid) continue; // an unowned screen has no location to switch into
      const bucket = m.get(tid);
      if (bucket) bucket.push(s);
      else m.set(tid, [s]);
    }
    return m;
  };

  /**
   * Emit up to ROWS_PER_KIND_PER_LOCATION named rows for one kind, walking
   * locations in the already worst-first order, then one "+N more at X" row
   * per location that overflowed.
   *
   * `since` dates the problem: it drives both the age label and the row order
   * (OLDEST first, undated last), so the longest-running failure is the one
   * that survives the cap. Deterministic on ties via screen id — two screens
   * that broke in the same second must not swap places between renders.
   */
  const emitPerScreen = (
    kind: ExceptionRow['kind'],
    rows: FleetCommandScreen[],
    since: (s: FleetCommandScreen) => number | null,
    line: (s: FleetCommandScreen, age: string | undefined, words: string | undefined) =>
      { headline: string; detail: string },
    aggregateDetail: string,
  ) => {
    const byTenant = bucketByTenant(rows);
    for (const sc of locations) {
      const mine = byTenant.get(sc.tenantId);
      if (!mine?.length) continue;
      const built = mine
        .map((s) => {
          const at = since(s);
          const age = ageLabel(t, at, now);
          // A future stamp yields no age; it must also not sort as "newest".
          return { s, at: age === undefined ? null : at, age, ...line(s, age, ageWords(t, at, now)) };
        })
        .sort((a, b) =>
          (a.at == null ? 1 : 0) - (b.at == null ? 1 : 0) ||
          (a.at ?? 0) - (b.at ?? 0) ||
          a.s.id.localeCompare(b.s.id),
        );
      for (const b of built.slice(0, ROWS_PER_KIND_PER_LOCATION)) {
        inbox.push({
          kind, tenantId: sc.tenantId, tenantName: sc.name, slug: sc.slug,
          headline: b.headline, detail: b.detail, age: b.age,
          path: 'screens', count: 1, screenId: b.s.id, screenName: screenName(t, b.s),
        });
      }
      const extra = built.length - ROWS_PER_KIND_PER_LOCATION;
      if (extra > 0) {
        inbox.push({
          kind, tenantId: sc.tenantId, tenantName: sc.name, slug: sc.slug,
          headline: t('row.moreAt', { count: extra, name: sc.name }),
          detail: aggregateDetail,
          path: 'screens', count: extra, aggregate: true,
        });
      }
    }
  };

  for (const sc of locations) {
    if (!sc.hasScreens) continue; // screenless → single 'setup' row below
    if (sc.readiness === 'NOT_CONFIGURED') {
      if (sc.alertBlock === 'delivery') {
        inbox.push({
          kind: 'emergency', tenantId: sc.tenantId, tenantName: sc.name, slug: sc.slug,
          headline: t('row.cantAlert', { name: sc.name }),
          detail: t('row.cantAlertDetail'),
          path: 'settings/emergency', count: 1,
        });
        continue;
      }
      // An unstated industry (2026-09-24) is graded as a school by default —
      // say THAT, and point at the two ways out, instead of accusing a gym of
      // having no lockdown content. Greg: "emergency alert still showing even
      // though its not enabled".
      if (sc.emergencyVerticalStated === false) {
        inbox.push({
          kind: 'emergency', tenantId: sc.tenantId, tenantName: sc.name, slug: sc.slug,
          headline: t('row.industryUnset', { name: sc.name }),
          detail: t('row.industryUnsetDetail'),
          path: 'settings/organization', count: 1,
        });
        continue;
      }
      inbox.push({
        kind: 'emergency', tenantId: sc.tenantId, tenantName: sc.name, slug: sc.slug,
        headline: t('row.noScreenOnline', { name: sc.name }),
        detail: t('row.noScreenOnlineDetail'),
        path: 'settings/emergency', count: 1,
      });
    }
  }
  // No picture confirmed. Nothing dates it — the render-proof age is not on
  // the fleet row — so these rows carry no age rather than a guessed one.
  emitPerScreen(
    'not-painting',
    notPaintingScreens,
    () => null,
    (s) => ({
      headline: t('row.notPainting.headline', { name: screenName(t, s) }),
      detail: t('row.notPainting.detail'),
    }),
    t('row.notPainting.also'),
  );
  // Offline — the last heartbeat is the age, when there is one.
  emitPerScreen(
    'offline',
    offline,
    (s) => pingMs(s),
    (s, _age, words) => ({
      headline: t('row.offline.headline', { name: screenName(t, s) }),
      detail: words ? t('row.offline.lastSeen', { age: words }) : t('row.offline.detail'),
    }),
    t('row.offline.also'),
  );
  // Behind on content — dated from the outstanding push this screen has not
  // confirmed. Bundle-skew screens are NOT rows here: see `pushUnacked`.
  emitPerScreen(
    'content-behind',
    pushUnacked,
    (s) => (s.pendingRefreshAtMs != null && s.refreshAckMs !== s.pendingRefreshAtMs ? s.pendingRefreshAtMs : null),
    (s, _age, words) => ({
      headline: t('row.contentBehind.headline', { name: screenName(t, s) }),
      detail: words
        ? t('row.contentBehind.published', { age: words })
        : t('row.contentBehind.detail'),
    }),
    t('row.contentBehind.also'),
  );
  // On the polling backstop. Not a failure — content still arrives — so the
  // wording stays calm and it ranks below everything above it.
  emitPerScreen(
    'push-stale',
    pushStale,
    () => null,
    (s) => ({
      headline: t('row.pushStale.headline', { name: screenName(t, s) }),
      detail: t('row.pushStale.detail'),
    }),
    t('row.pushStale.also'),
  );
  // Needs re-pairing. Calm on purpose — content keeps playing on the
  // downgraded token — but it needs an operator, and the fix is one tap in
  // the screen's Actions tab, not a site visit. Undated: the fleet row does
  // not carry `authStateChangedAt`, and a guessed age is worse than none.
  emitPerScreen(
    'repair-required',
    repairRequiredScreens,
    () => null,
    (s) => ({
      headline: t('row.repairRequired.headline', { name: screenName(t, s) }),
      detail: t('row.repairRequired.detail'),
    }),
    t('row.repairRequired.also'),
  );
  for (const sc of locations) {
    if (sc.pendingApprovals > 0) {
      inbox.push({
        kind: 'approvals', tenantId: sc.tenantId, tenantName: sc.name, slug: sc.slug,
        headline: t('row.approvals.headline', { name: sc.name, count: sc.pendingApprovals }),
        detail: t('row.approvals.detail'),
        path: 'reviews', count: sc.pendingApprovals,
      });
    }
  }
  // Screenless locations LAST and CALM: one setup row, never an alarm.
  for (const sc of locations) {
    if (!sc.hasScreens) {
      inbox.push({
        kind: 'setup', tenantId: sc.tenantId, tenantName: sc.name, slug: sc.slug,
        headline: t('row.setup.headline', { name: sc.name }),
        detail: t('row.setup.detail'),
        path: 'screens', count: 1,
      });
    }
  }

  const convergence: ConvergenceSummary = {
    confirmed: gradeable.length - behind.length,
    propagating: behind.length,
    gradeable: gradeable.length,
    settled: gradeable.length > 0 && behind.length === 0,
  };

  return {
    assurance,
    inbox: inbox.slice(0, INBOX_CAP),
    inboxOverflow: Math.max(0, inbox.length - INBOX_CAP),
    inboxAll: inbox,
    convergence,
    locations,
    coverage: rollup.coverage,
    // All-clear requires every input to have ANSWERED (never cry wolf):
    // zeroed counters off a request that never returned are not calm.
    allClear:
      rollup.needsAction.allClear &&
      rollup.coverage.readiness &&
      rollup.coverage.approvals &&
      behind.length === 0 &&
      inbox.length === 0,
  };
}

// ═══════════════════════════════════════════════════════════════════
// Network Atlas derivation (design source:
// scratch/design/multi-location-dashboard/network-atlas-v1.png)
//
// Everything below is PURE and unit-tested. The Atlas component stays
// presentational: it never counts, never grades and never re-words — so the
// map, the grouped inbox and the selected-location panel are three drawings
// of ONE derivation and can never disagree with each other or with the
// table.
// ═══════════════════════════════════════════════════════════════════

// Category headings are the catalog's `fleetCommand.group.<kind>`, in
// STANDARD-USER language: the mock's own heading for the render-proof bucket
// ("Not painting") is engineer vocabulary, so it reads "No picture confirmed".
// `fleetCommand.short.<kind>` is the compact twin for a layout that puts the
// LOCATION on the bold line and the screen underneath ("G43 · Offline").

/** The dot beside a category heading — semantic severity, never brand. */
export const INBOX_GROUP_TONE: Record<ExceptionRow['kind'], 'bad' | 'warn' | 'muted'> = {
  emergency: 'bad',
  'not-painting': 'bad',
  offline: 'warn',
  'content-behind': 'warn',
  'push-stale': 'warn',
  'repair-required': 'warn',
  approvals: 'muted',
  setup: 'muted',
};

/** Worst-first, matching the order `buildFleetCommand` emits rows in. */
const INBOX_GROUP_ORDER: ExceptionRow['kind'][] = [
  'emergency', 'not-painting', 'offline', 'content-behind', 'push-stale', 'repair-required',
  'approvals', 'setup',
];

export interface InboxGroup {
  kind: ExceptionRow['kind'];
  label: string;
  tone: 'bad' | 'warn' | 'muted';
  /** Rows to draw — capped for layout. */
  rows: ExceptionRow[];
  /** The TRUE row count, which is what the header badge reports. */
  count: number;
  /** count − rows.length: how many this group is not drawing. */
  hidden: number;
}

/**
 * Bucket the inbox by category, worst-first, preserving the within-category
 * order the derivation already ranked (oldest problem first).
 *
 * `perGroupCap` bounds how many rows a single category DRAWS; `count` always
 * reports the real total, so a capped group can say "+2 more" instead of
 * quietly under-reporting itself.
 */
export function groupInbox(rows: ExceptionRow[], t: FleetT, perGroupCap = 6): InboxGroup[] {
  const byKind = new Map<ExceptionRow['kind'], ExceptionRow[]>();
  for (const r of rows) {
    const bucket = byKind.get(r.kind);
    if (bucket) bucket.push(r);
    else byKind.set(r.kind, [r]);
  }
  const groups: InboxGroup[] = [];
  for (const kind of INBOX_GROUP_ORDER) {
    const mine = byKind.get(kind);
    if (!mine?.length) continue;
    groups.push({
      kind,
      label: t(`group.${kind}`),
      tone: INBOX_GROUP_TONE[kind],
      rows: mine.slice(0, perGroupCap),
      count: mine.length,
      hidden: Math.max(0, mine.length - perGroupCap),
    });
  }
  return groups;
}

/**
 * The two lines the Atlas inbox draws for one row: the LOCATION on top (that
 * is what a map reader is looking for) and the screen + its one-phrase
 * problem underneath. An aggregate row has no screen to name, so it leads
 * with its own "+N more" headline instead.
 */
export function atlasRowLines(row: ExceptionRow, t: FleetT): { title: string; sub: string; age?: string } {
  if (row.aggregate) return { title: row.headline, sub: row.detail, age: row.age };
  if (row.screenName) {
    return { title: row.tenantName, sub: `${row.screenName} · ${t(`short.${row.kind}`)}`, age: row.age };
  }
  return { title: row.tenantName, sub: row.detail, age: row.age };
}

export interface LocationPanelStats {
  screensTotal: number;
  screensOnline: number;
  screensOffline: number;
  /** `gradeMapScreen` → playing (online, picture confirmed). */
  screensCurrent: number;
  /** `gradeMapScreen` → behind (update sent, not confirmed past the grace window). */
  screensBehind: number;
  screensSyncing: number;
  screensUnconfirmed: number;
  screensNoPicture: number;
  /** Of the playing screens, those on the previous web player (self-healing). */
  screensAppUpdating: number;
  /** Live channel vs the ~10s polling backstop vs nothing to grade. */
  push: 'live' | 'slow' | 'unknown';
  emergencyCached: number;
  readiness: LocationRow['readiness'];
  alertBlock: AlertBlock | null;
  statusLabel: string;
  statusTone: 'ok' | 'warn' | 'bad';
}

/**
 * THE FIVE ASSURANCE LABELS (`fleetCommand.assurance.*` in the catalogs), in
 * one place, because two surfaces draw them.
 *
 * Every one of these words was chosen to be exactly as strong as the evidence
 * behind it, and three of them were WEAKENED on 2026-09-01 after the truth
 * audit found them overclaiming: "Content current" became `App current`
 * (the comparison is a build SHA, not a content revision) and "Emergency
 * ready" became `Emergency setup ready` (the district check verifies wiring
 * and connectivity, not that alert media is cached on each device).
 *
 * A phone that re-typed these labels locally would be one careless edit away
 * from re-making the claim the audit just retracted — on the surface nobody
 * re-reads. So both surfaces read the label through this function. Changing a
 * claim now means changing it everywhere, which is the point.
 */
export function assuranceLabel(key: keyof FleetCommand['assurance'], t: FleetT): string {
  return t(`assurance.${key}`);
}

const WORST_TONE_CLS: Record<'muted' | 'warn' | 'bad', string> = {
  muted: 'text-slate-400',
  warn: 'text-amber-600',
  bad: 'text-rose-600',
};

/**
 * The single worst thing true about a location, worst-first — null when the
 * location is calm.
 *
 * Shared by the desktop table row, the map's selected-location card, the
 * atlas pin ring AND the phone's location list, so those surfaces can never
 * word (or color) the same location differently. It lived inside
 * FleetCommandCenter.tsx until 2026-09-01, when the phone build copied it and
 * the copy immediately drifted: the duplicate graded a location with no
 * screens `warn`, which is amber on a phone and gray on a laptop for the same
 * venue on the same fleet. Moved here rather than re-copied.
 */
export function worstLine(
  row: LocationRow,
  t: FleetT,
): { text: string; cls: string; tone: 'muted' | 'warn' | 'bad' } | null {
  const worst = worstFact(row);
  return worst && { text: t(`worst.${worst.key}`, { count: worst.count }), tone: worst.tone, cls: WORST_TONE_CLS[worst.tone] };
}

/** The wordless half of `worstLine`: the ring and the click target need only this. */
function worstFact(row: LocationRow): { key: string; tone: 'muted' | 'warn' | 'bad'; count: number } | null {
  if (!row.hasScreens) return { key: 'noScreens', tone: 'muted', count: 0 };
  if (row.alertBlock === 'delivery') return { key: 'cantAlert', tone: 'bad', count: 0 };
  if (row.readiness === 'NOT_CONFIGURED' && row.emergencyVerticalStated === false) return { key: 'industryUnset', tone: 'bad', count: 0 };
  if (row.readiness === 'NOT_CONFIGURED') return { key: 'noScreenOnline', tone: 'bad', count: 0 };
  if (row.notPainting > 0) return { key: 'noPicture', tone: 'bad', count: row.notPainting };
  if (row.screensOffline > 0) return { key: 'offline', tone: 'warn', count: row.screensOffline };
  if (row.contentBehind > 0) return { key: 'behind', tone: 'warn', count: row.contentBehind };
  return null;
}

/**
 * A location's ring color — the SAME precedence the table prints, plus the one
 * state the worst-line deliberately doesn't spend a whole row on (screens on
 * the ~10s polling backstop), which the table's own Push column grades amber.
 */
export function locationTone(row: LocationRow): 'ok' | 'warn' | 'bad' {
  const worst = worstFact(row);
  if (worst?.tone === 'bad') return 'bad';
  if (worst?.tone === 'warn') return 'warn';
  if (row.pushStale > 0) return 'warn';
  return 'ok';
}

/** Where a click on this location lands — keyed off the SAME precedence. */
export function worstPath(row: LocationRow): string {
  if (!row.hasScreens) return 'screens';
  if (row.alertBlock === 'delivery') return 'settings/emergency';
  if (row.readiness === 'NOT_CONFIGURED' && row.emergencyVerticalStated === false) return 'settings/organization';
  if (row.readiness === 'NOT_CONFIGURED') return 'settings/emergency';
  return worstFact(row) ? 'screens' : 'dashboard';
}

/**
 * Every number the selected-location panel prints, off the SAME LocationRow
 * the table and the pin ring read. `tone` is injected rather than re-derived
 * so the panel's status line can never disagree with the ring beside it.
 */
export function buildLocationPanel(row: LocationRow, tone: 'ok' | 'warn' | 'bad', t: FleetT): LocationPanelStats {
  // Straight off the row's `gradeMapScreen` counts — never "online minus
  // behind", which called every unconfirmed or syncing screen "current".
  return {
    screensTotal: row.screensTotal,
    screensOnline: row.screensOnline,
    screensOffline: row.screensOffline,
    screensCurrent: row.screensPlaying,
    screensBehind: row.contentBehind,
    screensSyncing: row.screensSyncing,
    screensUnconfirmed: row.screensUnconfirmed,
    screensNoPicture: row.notPainting,
    screensAppUpdating: row.screensAppUpdating,
    push: !row.hasScreens || row.screensOnline === 0 ? 'unknown' : row.pushStale > 0 ? 'slow' : 'live',
    emergencyCached: row.emergencyCached,
    readiness: row.readiness,
    alertBlock: row.alertBlock ?? null,
    statusLabel: t(`status.${tone}`),
    statusTone: tone,
  };
}

/**
 * "Sacramento, CA" out of a formatted address, or null.
 *
 * BEST-EFFORT BY DESIGN: it returns a city line only when the address really
 * looks like it ends with one — `…, <City>, <ST> <zip>` or `…, <City>, <ST>`.
 * Anything else (a bare street line, an international format, a typed
 * free-text address) returns null and the panel simply omits the line rather
 * than printing a guess under the location's name.
 */
export function parseCityState(address: string | null | undefined): string | null {
  if (!address) return null;
  const parts = address
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)
    .filter((p) => !/^(usa|u\.s\.a\.|united states)\.?$/i.test(p));
  if (parts.length < 2) return null;
  const tail = parts[parts.length - 1];
  // "CA" or "CA 95814" — a two-letter state, optionally with a ZIP.
  const m = tail.match(/^([A-Za-z]{2})(?:\s+\d{5}(?:-\d{4})?)?$/);
  if (!m) return null;
  const city = parts[parts.length - 2];
  // A street line ("1200 K St") is not a city; require a non-numeric start.
  if (!city || /^\d/.test(city)) return null;
  return `${city}, ${m[1].toUpperCase()}`;
}
