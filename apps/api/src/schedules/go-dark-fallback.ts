import { unapprovedDrafts } from '../submissions/submission-bundle';
import { isOnByDate } from './schedule-window-overlap';

/**
 * CC-2 go-dark fallback — shared helper (extracted 2026-07-01, launch-sprint
 * Day 1 P0-1).
 *
 * A screen must NEVER silently go dark. When the last ACTIVE schedule for a
 * target (screen or group) is removed/deactivated, promote the best inactive
 * candidate for the SAME target and write a SCHEDULE_AUTO_REACTIVATED audit
 * row.
 *
 * WHY THIS FILE EXISTS: the logic originally lived as a private method on
 * SchedulesController, so it protected only that controller's own mutation
 * routes. Deleting a PLAYLIST hard-deletes every schedule referencing it
 * (playlists.controller.ts) — a second door into the exact same go-dark
 * failure that silently bypassed the fallback. Any code path that removes or
 * deactivates schedules MUST call this helper inside its own transaction.
 *
 * Contract (unchanged from the original private method):
 *  - Exact-target semantics: a per-screen schedule matches rows with the
 *    same screenId AND screenGroupId IS NULL (and vice-versa for groups) —
 *    we restore like-for-like.
 *  - Idempotent: if an active schedule still covers the target, does nothing.
 *    "Covers" means on by date: a special booked for next week or one that is
 *    over plays nothing now (2026-12-26), and neither is brought back.
 *  - No candidate → returns null (target is genuinely empty; manifest-side
 *    defaults take over).
 *  - A GROUP publish switched off its members' own rules as well. When it goes
 *    and the group has no older rule, every member screen on which nothing
 *    plays any more gets its own newest one back (2026-12-26). Until then two
 *    screens with a playlist each stayed dark after a group publish was
 *    deleted.
 *  - Never an Editor's draft that nobody approved (2026-12-26). It is off like
 *    a rule that was replaced, and as the newest one it was the first choice:
 *    taking a playlist off a screen put a request still waiting for review, or
 *    one that had been rejected, on the wall.
 *  - Runs inside the caller's transaction (`tx`) so the removal and the
 *    fallback commit atomically — a screen is never momentarily dark
 *    between the two writes.
 *
 * Returns the id of the (first) schedule it re-activated, or null.
 */
export async function reactivateFallbackIfDark(
  tx: any,
  opts: FallbackQuestion & { userId: string | null },
): Promise<string | null> {
  const { tenantId, userId, removedScheduleId } = opts;
  const back = await findFallbackRules(tx, opts);
  const auditRows = back.map((rule) => ({
    tenantId,
    userId,
    action: 'SCHEDULE_AUTO_REACTIVATED',
    targetType: 'Schedule',
    targetId: rule.id,
    details: JSON.stringify({
      reason: 'prevent_screen_blank',
      removedScheduleId,
      playlistId: rule.playlistId,
      screenId: rule.screenId,
      screenGroupId: rule.screenGroupId,
      priority: rule.priority,
    }),
  }));

  if (back.length === 1) {
    await tx.schedule.update({ where: { id: back[0].id, tenantId }, data: { isActive: true } });
    await tx.auditLog.create({ data: auditRows[0] });
  } else if (back.length) {
    // The screens of a group: one statement each, however many they are.
    await tx.schedule.updateMany({ where: { tenantId, id: { in: back.map((r) => r.id) } }, data: { isActive: true } });
    await tx.auditLog.createMany({ data: auditRows });
  }
  return back[0]?.id ?? null;
}

/** Which target lost a rule, and what must not be brought back for it. */
export interface FallbackQuestion {
  tenantId: string;
  screenId: string | null;
  screenGroupId: string | null;
  /** The rule that was, or is about to be, taken away: never an answer, never "still covered". */
  removedScheduleId: string;
  /**
   * 2026-09-19: never promote a rule of THIS playlist. The per-screen "stop
   * this playlist on screen S" door switches off EVERY rule the playlist has on
   * S (a breakfast window and a dinner window are two rows), and
   * `removedScheduleId` can only exclude one of them, so without this the
   * fallback re-activated the sibling window and the click did nothing.
   */
  excludePlaylistId?: string;
  nowMs?: number;
}

export interface FallbackRule {
  id: string;
  playlistId: string;
  screenId: string | null;
  screenGroupId: string | null;
  priority: number;
}

/** A rule that may come back: switched off, and its media is ready. */
export const MAY_COME_BACK = { isActive: false, pendingMedia: false };
/**
 * Best first: priority, then the latest start (there is no updatedAt column).
 * The id settles a tie (two windows of one publish start together), so that the
 * dialog before a delete names the rule the delete then switches on.
 */
export const BEST_FIRST = [{ priority: 'desc' }, { startTime: 'desc' }, { id: 'asc' }];

/**
 * READ-ONLY: the switched-off rule that would be brought back for this target,
 * or null (something else still covers it, or there is nothing to bring back).
 * What a dialog says before a delete comes from `rulesAfterRemoval`
 * (removal-preview.ts), which decides the same way: change both or neither.
 */
export async function findFallbackRule(tx: any, opts: FallbackQuestion): Promise<FallbackRule | null> {
  const { tenantId, screenId, screenGroupId, removedScheduleId } = opts;
  const nowMs = opts.nowMs ?? Date.now();

  // A schedule targets exactly ONE thing. Build the exact-target match:
  // null means "match the rows whose column IS NULL", which is correct
  // here: a per-screen schedule has screenGroupId=null, a group schedule
  // has screenId=null. We restore like-for-like.
  const targetWhere: { screenId: string | null; screenGroupId: string | null } = screenId
    ? { screenId, screenGroupId: null }
    : { screenId: null, screenGroupId: screenGroupId };

  // Nothing to do if the removed schedule had no target at all (shouldn't
  // happen, create() requires one, but be defensive).
  if (!screenId && !screenGroupId) return null;

  // Is the target still covered by an active schedule? If so, leave it be. A
  // screen is also covered by a rule of its group: bringing an old rule of its
  // own back would put it over what the group plays.
  const groupOfScreen = screenId
    ? (await tx.screen.findFirst({ where: { id: screenId, tenantId }, select: { screenGroupId: true } }))?.screenGroupId
    : null;
  const active: Array<{ id: string; startTime: Date | null; endTime: Date | null }> = await tx.schedule.findMany({
    where: {
      tenantId,
      isActive: true,
      id: { not: removedScheduleId },
      ...(groupOfScreen ? { OR: [targetWhere, { screenId: null, screenGroupId: groupOfScreen }] } : targetWhere),
    },
    select: { id: true, startTime: true, endTime: true },
  });
  if ((active ?? []).some((r) => isOnByDate(r, nowMs))) return null;

  return (await candidatesFor(tx, opts, targetWhere, nowMs))[0] ?? null;
}

/**
 * READ-ONLY: everything that comes back when this rule goes. One rule for the
 * same target or, for a group that has no older one, the members' own rules.
 */
export async function findFallbackRules(tx: any, opts: FallbackQuestion): Promise<FallbackRule[]> {
  const same = await findFallbackRule(tx, opts);
  if (same) return [same];
  return opts.screenGroupId && !opts.screenId ? findMemberFallbackRules(tx, opts, opts.screenGroupId) : [];
}

/** For each member screen of a group on which nothing plays: its own best switched-off rule. */
async function findMemberFallbackRules(tx: any, opts: FallbackQuestion, groupId: string): Promise<FallbackRule[]> {
  const { tenantId, removedScheduleId } = opts;
  const nowMs = opts.nowMs ?? Date.now();
  const members: Array<{ id: string }> = await tx.screen.findMany({
    where: { tenantId, screenGroupId: groupId },
    select: { id: true },
  });
  const memberIds = (members ?? []).map((m) => m.id);
  if (!memberIds.length) return [];

  const active: Array<{ screenId: string | null; startTime: Date | null; endTime: Date | null }> = await tx.schedule.findMany({
    where: {
      tenantId,
      isActive: true,
      id: { not: removedScheduleId },
      OR: [{ screenId: null, screenGroupId: groupId }, { screenId: { in: memberIds }, screenGroupId: null }],
    },
    select: { screenId: true, startTime: true, endTime: true },
  });
  const covered = new Set((active ?? []).filter((r) => isOnByDate(r, nowMs)).map((r) => r.screenId));
  if (covered.has(null)) return []; // another rule of the group plays on all of them
  const dark = memberIds.filter((id) => !covered.has(id));
  if (!dark.length) return [];

  const best = new Map<string | null, FallbackRule>();
  for (const c of await candidatesFor(tx, opts, { screenId: { in: dark }, screenGroupId: null }, nowMs)) {
    if (!best.has(c.screenId)) best.set(c.screenId, c);
  }
  return [...best.values()];
}

/** The switched-off rules of a target that may come back, the best one first. */
async function candidatesFor(
  tx: any,
  opts: FallbackQuestion,
  targetWhere: { screenId: string | null | { in: string[] }; screenGroupId: string | null },
  nowMs: number,
): Promise<FallbackRule[]> {
  const { tenantId, removedScheduleId, excludePlaylistId } = opts;
  const found: Array<FallbackRule & { startTime: Date | null; endTime: Date | null }> = await tx.schedule.findMany({
    where: {
      tenantId,
      ...MAY_COME_BACK,
      id: { not: removedScheduleId },
      ...(excludePlaylistId ? { playlistId: { not: excludePlaylistId } } : {}),
      ...targetWhere,
    },
    orderBy: BEST_FIRST,
    select: { id: true, playlistId: true, screenId: true, screenGroupId: true, priority: true, startTime: true, endTime: true },
  });
  const candidates = (found ?? []).filter((c) => isOnByDate(c, nowMs));
  const drafts = new Set(await unapprovedDrafts(tx, tenantId, candidates.map((c) => c.id)));
  return candidates.filter((c) => !drafts.has(c.id));
}
