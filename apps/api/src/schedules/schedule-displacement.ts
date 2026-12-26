/**
 * GO-LIVE DISPLACEMENT — shared helper (extracted 2026-07-03).
 *
 * When a schedule goes LIVE in replace-mode, it must displace every OTHER
 * active schedule competing for the same target so the new one cleanly wins.
 * "Competing" = an active schedule that resolves onto the same screen(s):
 *
 *   - per-screen publish  → deactivate active rows pinned to that screenId.
 *   - group publish       → deactivate active rows on that screenGroupId AND
 *                           the per-screen pins on every MEMBER screen of the
 *                           group (the "publish reaches only 1 of N posters"
 *                           fix, 2026-06-26 — the single group schedule must
 *                           supersede stale member pins, or the manifest
 *                           returns both and each poster keeps its own pin).
 *
 * WHY THIS FILE EXISTS: the logic originally lived inline in
 * schedules.controller.ts `create()`, so it protected only the direct
 * publish path. The submit-for-review APPROVAL path
 * (submissions.controller.ts `decide()`) flips a staged DRAFT schedule to
 * active without going through create() — a second door to go-live that
 * silently bypassed this displacement. Result: approving a draft for
 * playlist B on a screen already showing playlist A (via an admin's live
 * schedule) left BOTH active, and the player interleaved A and B instead of
 * B replacing A. Any code path that flips a schedule to isActive=true MUST
 * run this helper first (inside its own transaction).
 *
 * Contract (matches create()'s original inline behavior EXACTLY):
 *  - Same-tenant only — never deactivate across tenants.
 *  - Replace-mode only: an APPEND-mode go-live deliberately does NOT displace
 *    (multiple playlists intentionally coexist on the target). Callers must
 *    skip this helper for append.
 *  - Only touches active rows OTHER than the one going live (excludeScheduleId).
 *  - Idempotent: no competing actives → deactivates nothing.
 *  - Runs inside the caller's transaction (`tx`) so the displacement + the
 *    go-live commit atomically.
 *
 *  - It also cancels a publish that still WAITS for its 1080p copy and would be
 *    switched off if it were on (2026-12-26): it would go live minutes later
 *    and replace this newer decision.
 *
 * `tx` is any Prisma-client-like object exposing `schedule.findMany` and
 * `schedule.updateMany` (the real client, or a `$transaction` tx handle).
 *
 * Returns the number of rows deactivated.
 */
import { HttpException, HttpStatus } from '@nestjs/common';
import { currentAuditActor } from '../audit/audit-actor';
import {
  FALLBACK_PRIORITY,
  keepsAsFallback,
  liveFrom,
  shouldDisplace,
  START_SLACK_MS,
  type RuleDates,
  type RuleFields,
} from './schedule-window-overlap';

/** The target's own pin/group plus, for a group, every member screen's pins. */
async function competingTargetOr(
  tx: any,
  tenantId: string,
  screenId: string | null,
  screenGroupId: string | null,
): Promise<any[]> {
  const replaceOr: any[] = [];
  if (screenId) replaceOr.push({ screenId });
  if (screenGroupId) {
    replaceOr.push({ screenGroupId });
    const memberScreens = await tx.screen.findMany({
      where: { tenantId, screenGroupId },
      select: { id: true },
    });
    const memberIds = memberScreens.map((m: { id: string }) => m.id);
    if (memberIds.length) replaceOr.push({ screenId: { in: memberIds } });
  }
  return replaceOr;
}

/**
 * KEEP THE ALWAYS-ON PLAYLIST AS THE FALLBACK (2026-10-24, launch QA U15).
 *
 * Run BEFORE `displaceCompetingActiveSchedules` when a TIME-LIMITED rule
 * (a day/time window, an end date, or a start still ahead) goes live in
 * replace mode — unless the operator explicitly chose "Replace everything".
 * Every ACTIVE, replace-mode, ALWAYS-ON rule of ANOTHER playlist on the same
 * screens is demoted to FALLBACK_PRIORITY instead of being switched off; the
 * displacement that follows exempts the fallback tier, and the manifest ranks
 * it after every other replace rule. So the new playlist plays inside its
 * hours and the old one fills the rest: the screen is never blank evenings and
 * weekends. (A rule with hours of its own needs no tier: the displacement
 * leaves it as it is, because the new one goes first while it is on.)
 *
 * Same target set and same transaction contract as the displacement below
 * (`tx` = the client or a `$transaction` handle). Filters in memory — the
 * spec fakes' `where` supports only OR / `in` / equality, and a `not` would
 * silently match nothing there. Idempotent: an already-fallback rule is not
 * touched again. Returns the ids it kept (for the publish's audit row).
 */
export async function keepAlwaysOnAsFallback(
  tx: any,
  opts: {
    tenantId: string;
    screenId: string | null;
    screenGroupId: string | null;
    /** The playlist going live — its own rules are never kept as a fallback for itself. */
    incomingPlaylistId: string;
    incoming: RuleFields;
    newerRuleIds?: string[];
    nowMs?: number;
  },
): Promise<string[]> {
  const { tenantId, screenId, screenGroupId, incomingPlaylistId, incoming, newerRuleIds } = opts;
  const nowMs = opts.nowMs ?? Date.now();
  // Cheap exit before any read: an always-on, current publish keeps nothing.
  if (!keepsAsFallback({}, incoming, nowMs)) return [];
  const replaceOr = await competingTargetOr(tx, tenantId, screenId, screenGroupId);
  if (!replaceOr.length) return [];
  const candidates = await tx.schedule.findMany({
    where: { tenantId, isActive: true, OR: replaceOr },
    select: RULE_COLUMNS,
  });
  const kept = (candidates ?? [])
    .filter((c: any) => c.playlistId !== incomingPlaylistId && !newerRuleIds?.includes(c.id))
    .filter((c: any) => keepsAsFallback(c, incoming, nowMs))
    .map((c: any) => c.id);
  if (!kept.length) return [];
  await tx.schedule.updateMany({
    where: { id: { in: kept } },
    data: { priority: FALLBACK_PRIORITY },
  });
  return kept;
}

export async function displaceCompetingActiveSchedules(
  tx: any,
  opts: {
    tenantId: string;
    screenId: string | null;
    screenGroupId: string | null;
    /** The row about to go live (or already live) — never deactivate it. */
    excludeScheduleId?: string | null;
    /**
     * The hours AND dates the incoming rule will occupy (hours since
     * 2026-09-16, dates since 2026-12-26). When supplied, only rows of which
     * nothing is left are stood down: breakfast beside lunch is the SUPPORTED
     * setup, and a special for one day never ends the daily menus
     * (`ruleOutcome` in `@cms/api-types`).
     *
     * OMITTED keeps the pre-2026-09-16 behaviour EXACTLY (displace every
     * competing active), which is what both existing displacement specs and
     * the 2026-06-26 group-supersession fix rely on.
     */
    incoming?: RuleFields | null;
  } & DisplacementAnswer,
): Promise<number> {
  const { tenantId, screenId, screenGroupId, excludeScheduleId, incoming } = opts;

  // Build the same OR set create() built: the target's own pin/group, plus —
  // for a group target — the per-screen pins on every member screen.
  const replaceOr = await competingTargetOr(tx, tenantId, screenId, screenGroupId);
  if (!replaceOr.length) return 0;

  // Never deactivate the row that IS going live (approval path: the draft is
  // still isActive=false at this point, so it can't match `isActive:true`
  // anyway — but exclude it defensively so re-ordering the flip is safe).
  const others = excludeScheduleId ? { id: { not: excludeScheduleId } } : {};

  // WINDOW-AWARE PATH (2026-09-16). Only taken when the caller told us what
  // window is going live; without it the behaviour below is byte-identical to
  // what shipped before, so no existing caller changes.
  //
  // The comparison cannot be expressed in this `where` (day-set intersection is
  // not SQL here), so the candidates are read and filtered in memory. That is
  // one indexed read on an already-narrow target set, for what is on and what
  // still waits together: an approval runs this once per screen. The worker's
  // go-live is no new decision, so what still waits is newer than it.
  if (incoming) {
    const states = opts.newerRuleIds ? [IS_ON] : [IS_ON, WAITS];
    const found = await tx.schedule.findMany({
      where: { tenantId, OR: replaceOr.flatMap((target) => states.map((state) => ({ ...target, ...state }))), ...others },
      select: RULE_COLUMNS,
    });
    const ended = endedBy(found, incoming, opts);
    await cancel(tx, replaceOr, ended.filter((r) => !r.isActive), opts);
    const doomed = ended.filter((r) => r.isActive).map((r) => r.id);
    if (!doomed.length) return 0;
    const res = await tx.schedule.updateMany({
      where: { id: { in: doomed } },
      data: { isActive: false },
    });
    return res?.count ?? 0;
  }

  const res = await tx.schedule.updateMany({
    where: { tenantId, isActive: true, OR: replaceOr, ...others },
    data: { isActive: false },
  });
  return res?.count ?? 0;
}

/** A rule the window-aware displacement would switch off. */
export interface DisplacedRule {
  id: string;
  playlistId: string;
  screenId: string | null;
  screenGroupId: string | null;
}

/** What else decides whether a competing rule is stood down. */
interface DisplacementAnswer {
  /**
   * The playlist going live. Its OWN other rules on the same screens give way
   * wherever they share a moment with the new one: one playlist needs no
   * second rule for the same time.
   */
  incomingPlaylistId?: string | null;
  /** The operator answered "Replace everything". */
  replaceEverything?: boolean;
  /**
   * Only from the worker that switches a held publish on: the active rules that
   * were decided after that publish (`rulesDecidedSince`). They stay as they are.
   */
  newerRuleIds?: string[];
  /** One clock for the whole request. */
  nowMs?: number;
}

/**
 * THE NEWER DECISION ALSO ENDS WHAT STILL WAITS (2026-12-26). A publish held for
 * its 1080p copy goes live by itself minutes later. Published over it in the
 * meantime, the newer playlist played until then, and was switched off by the
 * older one. So every waiting rule that this one would switch off if it were on
 * is cancelled with it; one that keeps some of its time goes on waiting.
 *
 * `displaceCompetingActiveSchedules` does this for each go-live. The doors that
 * decide without displacing (a publish that has to wait itself, a rule switched
 * on by its id) call it directly.
 */
export async function cancelWaitingPublishes(tx: any, opts: WaitingQuestion): Promise<void> {
  const replaceOr = await competingTargetOr(tx, opts.tenantId, opts.screenId, opts.screenGroupId);
  if (!replaceOr.length) return;
  const waiting = await tx.schedule.findMany({
    where: { tenantId: opts.tenantId, ...WAITS, OR: replaceOr },
    select: RULE_COLUMNS,
  });
  await cancel(tx, replaceOr, endedBy(waiting, opts.incoming, opts), opts);
}

interface WaitingQuestion extends DisplacementAnswer {
  tenantId: string;
  screenId: string | null;
  screenGroupId: string | null;
  excludeScheduleId?: string | null;
  incoming?: RuleFields | null;
}

/**
 * Every caller holds `lockScheduleTargets`. The update still repeats the whole
 * question: a rule that went live, failed or was deleted since it was read is
 * neither switched off nor said to be cancelled.
 */
async function cancel(tx: any, replaceOr: any[], waiting: DisplacedRule[], opts: WaitingQuestion): Promise<void> {
  if (!waiting.length) return;
  const { tenantId } = opts;
  const id = { in: waiting.map((w) => w.id) };
  const { count } = await tx.schedule.updateMany({
    where: { tenantId, id, ...WAITS, OR: replaceOr },
    data: { isActive: false, pendingMedia: false },
  });
  let cancelled = waiting;
  if (count !== waiting.length) {
    const off = await tx.schedule.findMany({ where: { tenantId, id, isActive: false, pendingMedia: false }, select: { id: true } });
    cancelled = waiting.filter((w) => off.some((r: { id: string }) => r.id === w.id));
    if (!cancelled.length) return;
  }
  const userId = currentAuditActor()?.userId ?? null;
  await tx.auditLog.createMany({
    data: cancelled.map((w) => ({
      tenantId,
      userId,
      action: 'SCHEDULE_WAITING_CANCELLED',
      targetType: 'Schedule',
      targetId: w.id,
      details: JSON.stringify({
        reason: 'newer_publish',
        playlistId: w.playlistId,
        screenId: w.screenId,
        screenGroupId: w.screenGroupId,
        newerPlaylistId: opts.incomingPlaylistId ?? null,
      }),
    })),
  });
}

/**
 * For the worker that switches a held publish on: which active rules on these
 * screens were decided after it (`sinceMs`)? Those that began since then, and
 * those published since then for a date that is still ahead.
 */
export async function rulesDecidedSince(
  tx: any,
  opts: { tenantId: string; screenId: string | null; screenGroupId: string | null; sinceMs: number; nowMs: number },
): Promise<string[]> {
  const { tenantId, sinceMs, nowMs } = opts;
  if (sinceMs >= nowMs) return [];
  const replaceOr = await competingTargetOr(tx, tenantId, opts.screenId, opts.screenGroupId);
  const active: Array<{ id: string; startTime: Date }> = replaceOr.length
    ? await tx.schedule.findMany({ where: { tenantId, isActive: true, OR: replaceOr }, select: RULE_COLUMNS })
    : [];
  if (!active?.length) return [];
  const published: Array<{ targetId: string | null }> = await tx.auditLog.findMany({
    where: {
      tenantId,
      action: { in: ['SCHEDULE_CREATED', 'SCHEDULE_TOGGLED'] },
      targetId: { in: active.map((r) => r.id) },
      createdAt: { gt: new Date(sinceMs) },
    },
    select: { targetId: true },
  });
  const since = new Set((published ?? []).map((a) => a.targetId));
  return active
    .filter((r) => {
      const began = new Date(r.startTime).getTime();
      return since.has(r.id) || (began > sinceMs && began <= nowMs);
    })
    .map((r) => r.id);
}

/** What `ruleOutcome` needs to know about a stored rule, and what names it. */
const RULE_COLUMNS = {
  id: true, playlistId: true, screenId: true, screenGroupId: true, mode: true, isActive: true,
  startTime: true, endTime: true,
  daysOfWeek: true, timeStart: true, timeEnd: true, priority: true,
} as const;

/** What a newer decision can end: a rule that is on, or a publish that waits for its copy. */
const IS_ON = { isActive: true };
const WAITS = { isActive: false, pendingMedia: true, pendingMediaError: null };

/** Of these stored rules, the ones of which nothing is left beside the incoming one. */
function endedBy(rules: any[] | null, incoming: RuleFields | null | undefined, answer: WaitingQuestion): Array<DisplacedRule & { isActive: boolean }> {
  return (rules ?? [])
    .filter((r) =>
      r.id !== answer.excludeScheduleId &&
      !answer.newerRuleIds?.includes(r.id) &&
      shouldDisplace(r, incoming, {
        nowMs: answer.nowMs ?? Date.now(),
        replaceEverything: !!answer.replaceEverything,
        samePlaylist: !!answer.incomingPlaylistId && r.playlistId === answer.incomingPlaylistId,
      }),
    )
    .map((r) => ({
      id: r.id,
      playlistId: r.playlistId,
      screenId: r.screenId ?? null,
      screenGroupId: r.screenGroupId ?? null,
      isActive: r.isActive !== false,
    }));
}

/**
 * READ-ONLY: exactly the rows `displaceCompetingActiveSchedules` (window-aware
 * path) would switch off, if it ran now in the same transaction. POST
 * /schedules uses it to refuse a publish whose operator was not shown a rule
 * it would switch off (`confirmedDisplacedScheduleIds`). Run it AFTER
 * `keepAlwaysOnAsFallback` in the same transaction, so a rule kept as the
 * fallback (and therefore exempt) is not listed.
 */
export async function previewCompetingDisplacement(
  tx: any,
  opts: {
    tenantId: string;
    screenId: string | null;
    screenGroupId: string | null;
    incoming: RuleFields;
  } & DisplacementAnswer,
): Promise<DisplacedRule[]> {
  const { tenantId, screenId, screenGroupId, incoming } = opts;
  const replaceOr = await competingTargetOr(tx, tenantId, screenId, screenGroupId);
  if (!replaceOr.length) return [];
  const active = await tx.schedule.findMany({ where: { tenantId, isActive: true, OR: replaceOr }, select: RULE_COLUMNS });
  return endedBy(active, incoming, opts).map(({ isActive: _on, ...rule }) => rule);
}

/**
 * The start to store for a rule that is switched on (`liveFrom`): now, or its
 * own date when that is still ahead. Two bookings for the same first day store
 * the same midnight, so one made later begins a second after the active ones it
 * meets on these screens: the newest decision goes first on that day too.
 * Reads the other rules only for a date still ahead. The worker that switches a
 * held publish on passes the moment it was decided as `nowMs`, and the rules
 * decided after it: those are to go first.
 */
export async function startWhenLive(
  tx: any,
  rule: RuleDates & { id?: string; tenantId: string; screenId?: string | null; screenGroupId?: string | null },
  nowMs: number = Date.now(),
  newerRuleIds: string[] = [],
): Promise<{ startTime?: Date }> {
  const from = rule.startTime ? new Date(rule.startTime).getTime() : 0;
  if (!(from > nowMs + START_SLACK_MS)) return liveFrom(rule, nowMs);
  const { tenantId, screenId = null, screenGroupId = null } = rule;
  const meets = await competingTargetOr(tx, tenantId, screenId, screenGroupId);
  if (screenId) {
    // Its group's rules play on this screen as well.
    const screen = await tx.screen.findFirst({ where: { id: screenId, tenantId }, select: { screenGroupId: true } });
    if (screen?.screenGroupId) meets.push({ screenId: null, screenGroupId: screen.screenGroupId });
  }
  if (!meets.length) return {};
  const others = await tx.schedule.findMany({
    where: { tenantId, isActive: true, startTime: { gte: new Date(from), lt: new Date(from + START_SLACK_MS) }, OR: meets },
    select: { id: true, startTime: true },
  });
  return liveFrom(rule, nowMs, (others ?? []).filter((r: { id: string }) => r.id !== rule.id && !newerRuleIds.includes(r.id)));
}

/**
 * For a transaction that sees ONE moment (Serializable: the file delete). What
 * another door changed while it waited for `lockScheduleTargets` is invisible to
 * it, so it would count on a rule that is off by now. Writing the rules that are
 * on there unchanged makes PostgreSQL refuse such a transaction (P2034), and its
 * caller (`withDbRetry`) starts it again with what is true now.
 */
export async function refuseOutdatedRules(
  tx: any,
  tenantId: string,
  targets: Array<{ screenId: string | null; screenGroupId: string | null }>,
): Promise<void> {
  const groupIds = targets.flatMap((t) => (t.screenGroupId ? [t.screenGroupId] : []));
  // The screens themselves (their group's rules play there too) and the members of a group.
  const screens: Array<{ id: string; screenGroupId: string | null }> = await tx.screen.findMany({
    where: {
      tenantId,
      OR: [{ id: { in: targets.flatMap((t) => (t.screenId ? [t.screenId] : [])) } }, { screenGroupId: { in: groupIds } }],
    },
    select: { id: true, screenGroupId: true },
  });
  const theirGroups = screens.flatMap((s) => (s.screenGroupId ? [s.screenGroupId] : []));
  await tx.schedule.updateMany({
    where: {
      tenantId,
      isActive: true,
      OR: [{ screenId: { in: screens.map((s) => s.id) } }, { screenGroupId: { in: [...new Set([...groupIds, ...theirGroups])] } }],
    },
    data: { isActive: true },
  });
}

/** Postgres `lock_not_available` (55P03) — the `lock_timeout` set below fired. */
export function isLockTimeout(e: any): boolean {
  const text = `${e?.code ?? ''} ${e?.meta?.code ?? ''} ${e?.message ?? ''}`;
  return /55P03|lock timeout/i.test(text);
}

/** The answer when the screens stay locked too long, or the rule changed meanwhile. */
export const scheduleTargetBusy = () =>
  new HttpException(
    { code: 'SCHEDULE_TARGET_BUSY', message: 'Another change to these screens is being saved. Try again in a moment.' },
    HttpStatus.SERVICE_UNAVAILABLE,
  );

/** Namespace (first key) of the advisory locks taken below. Arbitrary, fixed. */
export const SCHEDULE_TARGET_LOCK_NAMESPACE = 7_310_524;

/**
 * SERIALISE GO-LIVES ON ONE SCREEN (2026-12-14).
 *
 * Every door that switches a rule live in replace mode reads the competing
 * active rules, switches them off and then activates its own. Two of those
 * running at once each read the other's rule before it existed, and both
 * stayed on: measured on a real Postgres, two concurrent POST /schedules for
 * one screen left TWO active replacing rules in 24 of 25 rounds.
 *
 * Every door that takes a rule OFF calls it too (2026-12-26): of two removals at
 * the same moment each found the other's rule still on, so neither brought the
 * older playlist back and the screen was dark.
 *
 * Call this FIRST inside the transaction. It takes a transaction-scoped
 * advisory lock per screen the go-live can reach (the screen itself; for a
 * group, the group and every member screen), in one statement and in sorted
 * order so two callers can never deadlock. Advisory locks touch no table row:
 * the fleet's 25–30 s heartbeat UPDATE on `screens` is never blocked by a
 * publish. They are released at COMMIT or ROLLBACK. A wait is bounded by the
 * caller's `lock_timeout`.
 *
 * A client that cannot run raw SQL (a unit-test fake) has no database to lock;
 * the helper is then a no-op.
 */
export async function lockScheduleTargets(
  tx: any,
  opts: {
    tenantId: string;
    screenId?: string | null;
    screenGroupId?: string | null;
    /** Several targets locked together (the approval path) — one sorted statement, no deadlock. */
    targets?: Array<{ screenId: string | null; screenGroupId: string | null }>;
    /**
     * Sets `lock_timeout` for the rest of the transaction first, so a wait —
     * on these locks or on a row lock later — fails fast instead of queueing.
     */
    lockTimeoutMs?: number;
  },
): Promise<void> {
  if (typeof tx?.$executeRawUnsafe !== 'function') return;
  const { tenantId } = opts;
  if (opts.lockTimeoutMs && Number.isInteger(opts.lockTimeoutMs) && opts.lockTimeoutMs > 0) {
    // SET does not take bind parameters; the value is a validated integer.
    await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = ${opts.lockTimeoutMs}`);
  }
  const targets = [
    ...(opts.targets ?? []),
    ...(opts.screenId || opts.screenGroupId
      ? [{ screenId: opts.screenId ?? null, screenGroupId: opts.screenGroupId ?? null }]
      : []),
  ];
  const keys = new Set<string>();
  const groupIds = new Set<string>();
  for (const t of targets) {
    if (t.screenId) keys.add(`s:${t.screenId}`);
    if (t.screenGroupId) {
      keys.add(`g:${t.screenGroupId}`);
      groupIds.add(t.screenGroupId);
    }
  }
  if (groupIds.size) {
    const members = await tx.screen.findMany({
      where: { tenantId, screenGroupId: { in: [...groupIds] } },
      select: { id: true },
    });
    for (const m of members ?? []) keys.add(`s:${m.id}`);
  }
  if (!keys.size) return;
  // The sorted sub-select fixes the acquisition order inside one round trip.
  // The order is that of the lock numbers themselves, each taken once: two
  // names that hash to one number are one lock, and ordering by the names
  // could then have two requests take the same pair in opposite orders.
  await tx.$executeRawUnsafe(
    `SELECT pg_advisory_xact_lock($1::int, h)
       FROM (SELECT DISTINCT hashtext(k) AS h FROM unnest($2::text[]) AS k ORDER BY h) AS ordered`,
    SCHEDULE_TARGET_LOCK_NAMESPACE,
    [...keys],
  );
}

/**
 * The lock names `lockScheduleTargets` takes for these targets, for a caller
 * whose targets lie in SEVERAL locations (a playlist delete with its copies)
 * and who has read the group members itself. `lockScheduleTargetKeys` takes
 * them in the same single sorted statement, so every door keeps one order.
 */
export function scheduleTargetLockKeys(
  targets: ReadonlyArray<{ screenId?: string | null; screenGroupId?: string | null }>,
  groupMemberScreenIds: readonly string[] = [],
): string[] {
  const keys = new Set<string>(groupMemberScreenIds.map((id) => `s:${id}`));
  for (const t of targets) {
    if (t.screenId) keys.add(`s:${t.screenId}`);
    if (t.screenGroupId) keys.add(`g:${t.screenGroupId}`);
  }
  return [...keys];
}

export async function lockScheduleTargetKeys(tx: any, keys: readonly string[], lockTimeoutMs?: number): Promise<void> {
  if (typeof tx?.$executeRawUnsafe !== 'function') return;
  if (lockTimeoutMs && Number.isInteger(lockTimeoutMs) && lockTimeoutMs > 0) {
    await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = ${lockTimeoutMs}`);
  }
  if (!keys.length) return;
  await tx.$executeRawUnsafe(
    `SELECT pg_advisory_xact_lock($1::int, h)
       FROM (SELECT DISTINCT hashtext(k) AS h FROM unnest($2::text[]) AS k ORDER BY h) AS ordered`,
    SCHEDULE_TARGET_LOCK_NAMESPACE,
    [...keys],
  );
}
