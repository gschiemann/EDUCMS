/**
 * Deterministic manifest schedule ordering (2026-08-30 player reliability
 * program, W1-8 / audit P0-3).
 *
 * THE PROBLEM. The manifest handler returned every active schedule targeting
 * the screen OR its group as an UNORDERED bag (`findMany` with no orderBy —
 * i.e. whatever the database felt like, per replica, per plan). The player
 * then applied its own rule: "any playlist with a template wins absolutely."
 * Net effect: a months-old GROUP template schedule could silently shadow a
 * brand-new screen-specific media publish forever — a confirmed independent
 * stale-content path from the 1.1.6 audit. And because a direct screen
 * publish CANNOT deactivate a group schedule (that would black out the other
 * member screens — see schedule-displacement.ts), both rows legitimately
 * coexist; the missing piece was a deterministic precedence.
 *
 * THE RULE itself is `orderRules` in `@cms/api-types` (packages/api-types/src/
 * schedule-rules.ts): the dashboard names "what should be on now" with the same
 * function. Replace rows compete, append rows never do; the screen's own rule
 * goes before its group's unless the group's began later; then priority, then
 * the newest start, and the id so that every replica gives the same answer.
 *
 * The API SORTS (winner first) and LABELS (`pin`, `mode`) — the player picks
 * the first replace row whose day/time window is open right now, which keeps
 * window evaluation client-side where it always lived (server-side window
 * evaluation would go stale for up to the manifest hot-cache TTL at every
 * lunch-menu boundary).
 *
 * Pure and Prisma-free so it unit-tests in microseconds.
 */
import { orderRules, type OrderableRule } from '@cms/api-types';

export type OrderableSchedule = OrderableRule & { screenGroupId?: string | null };

/** 'screen' when the row is pinned to this exact screen, else 'group'. */
export function schedulePin(s: OrderableSchedule): 'screen' | 'group' {
  return s.screenId ? 'screen' : 'group';
}

/**
 * Sort schedules into manifest order: effective replace winner FIRST, then
 * the rest of the replace rows in precedence order, then append rows (which
 * keep the same precedence order among themselves: their order only
 * matters for item concatenation).
 */
export function orderSchedulesForManifest<T extends OrderableSchedule>(schedules: T[]): T[] {
  return orderRules(schedules);
}
