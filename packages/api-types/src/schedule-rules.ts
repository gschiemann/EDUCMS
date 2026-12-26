/**
 * WHO PLAYS WHEN SEVERAL SCHEDULES REACH ONE SCREEN: one text for both apps.
 *
 * The API uses these functions to decide what a publish switches off and in
 * which order a screen receives its rules. The dashboard uses the same ones to
 * ask its question before the publish and to name what should be playing now.
 * Until 2026-12-26 each app had its own copy, held together by a comment.
 *
 * The owner's rule (2026-09-16): "you cant have a screen active in two playlist
 * at the same time unless its scheduled...example, i could have a playlist for
 * breakfast, another for lunch, and another for dinner with different schedules
 * but they cant be on at the same time". Sharing a screen is not a conflict;
 * sharing it at the same time is.
 *
 * What that means for a rule that is already there (`ruleOutcome`):
 *
 *   The one that begins later plays, in its own time. The other keeps whatever
 *   time it has left, and is switched off only when nothing is left of it.
 *
 * So a special for one day never ends the daily menus (they play every other
 * day), "from 5 January on" leaves today's content on until then, and something
 * already booked for a later date keeps its date. Overlapping HOURS on the same
 * days stay a replacement: brunch 9 to 12 takes breakfast 6 to 10, after the
 * operator was asked.
 *
 * Pure: no clock of its own beyond the default argument, no database, no I/O.
 */

/** The hours of a rule. Empty means no limit: every day, all day. */
export interface RuleWindow {
  daysOfWeek?: string | null;
  timeStart?: string | null;
  timeEnd?: string | null;
}

/** The dates a rule is on between. Empty means since ever, or without an end. */
export interface RuleDates {
  startTime?: Date | string | null;
  endTime?: Date | string | null;
}

export interface RuleFields extends RuleWindow, RuleDates {
  priority?: number | null;
  mode?: string | null;
}

const ALL_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const DAY = 24 * 60;
const WEEK = 7 * DAY;

const toMin = (hhmm: string | null | undefined, fallback: number): number => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm || '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : fallback;
};

/**
 * An empty daysOfWeek means EVERY day, never "no days": the zero-day case is
 * refused at the API boundary (schedule-window-validation.ts).
 */
const daysOf = (d: string | null | undefined): string[] =>
  !d ? ALL_DAYS : d.split(',').map((x) => x.trim()).filter(Boolean);

/** Milliseconds of a stored or sent date; null when there is none (or nonsense). */
function msOf(at: Date | string | null | undefined): number | null {
  if (at == null || at === '') return null;
  const t = new Date(at).getTime();
  return Number.isFinite(t) ? t : null;
}

const startOf = (r: RuleDates): number => msOf(r.startTime) ?? 0;
const endOf = (r: RuleDates): number => msOf(r.endTime) ?? Infinity;

/** Minutes a day; past midnight (22:00 to 06:00) counts through. */
const minutesOf = (w: RuleWindow): number => {
  const m = toMin(w.timeEnd, DAY) - toMin(w.timeStart, 0);
  return m > 0 ? m : m + DAY;
};

/**
 * When a window is open, in minutes of the week. A bar's 17:00 to 02:00 runs
 * past midnight and belongs to the day it begins on, as the player reads it.
 */
const stretchesOf = (w: RuleWindow): Array<[number, number]> =>
  daysOf(w.daysOfWeek).map((day) => {
    const from = ALL_DAYS.indexOf(day) * DAY + toMin(w.timeStart, 0);
    return [from, from + minutesOf(w)];
  });

/**
 * Are two windows ever open at the same time?
 *
 * "Always" collides with everything: a missing field is "no limit", not "no
 * overlap". Touching edges do not collide: 08:00-12:00 and 12:00-17:00 are back
 * to back. Dates are not looked at here.
 */
export function windowsCollide(a: RuleWindow, b: RuleWindow): boolean {
  const theirs = stretchesOf(b);
  return stretchesOf(a).some(([from, to]) =>
    theirs.some(([start, end]) => [-WEEK, 0, WEEK].some((w) => from < end + w && start + w < to)),
  );
}

/** True when a window sets no limit at all: on 24/7. */
export function isAlwaysOn(w: RuleWindow): boolean {
  return !w.daysOfWeek && !w.timeStart && !w.timeEnd;
}

const hasHours = (w: RuleWindow): boolean => !!w.timeStart || !!w.timeEnd;

/**
 * THE FALLBACK TIER, the "base playlist": an always-on rule at a negative
 * priority. Every publish door writes priority 0, so the convention needs no
 * column. It rides after every other replace rule and fills the hours nothing
 * else covers; a publish never switches it off, and publishing it never
 * switches off the content it is the net for.
 */
export const FALLBACK_PRIORITY = -1;

export function isFallbackRule(r: RuleWindow & { priority?: number | null }): boolean {
  return (r.priority ?? 0) < 0 && isAlwaysOn(r);
}

const isAppend = (r: { mode?: string | null }): boolean => (r.mode ?? 'replace') === 'append';

/**
 * A publish that means "now" is stamped by the browser a moment before the
 * server reads it, and a browser clock a little ahead must not read as "starts
 * later": two dates less than this apart are the same moment.
 */
export const START_SLACK_MS = 60_000;

/**
 * Does a rule cover only part of the time? True for a day or time window, for
 * an end date, and for a start that is still ahead.
 */
export function isTimeLimited(rule: RuleWindow & RuleDates, nowMs: number = Date.now()): boolean {
  if (!isAlwaysOn(rule)) return true;
  if (rule.endTime != null && rule.endTime !== '') return true;
  const start = msOf(rule.startTime);
  return start != null && start > nowMs + START_SLACK_MS;
}

/** Begun and not over? (Its hours are the player's business.) */
export function isOnByDate(rule: RuleDates, nowMs: number = Date.now()): boolean {
  return startOf(rule) <= nowMs + START_SLACK_MS && endOf(rule) >= nowMs;
}

/**
 * What a rule that is already on for a screen has to expect from a new one:
 *
 *   apart     nothing. They are never on together, or it is booked for later
 *             and takes over on its own date.
 *   base      it plays all the time, without an end, and becomes the fallback:
 *             it fills the hours the new one leaves (launch QA U15, 2026-10-24).
 *             Not one that is booked ahead of a special for a day after it
 *             begins: as the fallback it would come after the daily menus it is
 *             going to take over from.
 *   kept      it stays as it is. The new one goes first while it is on; before,
 *             after, on the other weekdays and in the rest of the day the old
 *             one plays.
 *   replaced  it is switched off: the new one covers all that is left of it.
 *
 * `replaceEverything` is the operator's explicit answer "Replace everything":
 * nothing that shares a moment with the new rule is kept, except what is booked
 * for a later date. (A loop without an end is not such a booking, whenever it
 * begins: the question named it.) It counts for a publish that begins now. One
 * that begins later switches nothing off today: the screen would be dark until
 * then.
 *
 * `samePlaylist`: one playlist needs no second rule for the same time, so its
 * own rules are not kept beside the new one. Its bookings for later dates are,
 * and so is the rule that plays it today when the new one begins later.
 */
export type RuleOutcome = 'apart' | 'base' | 'kept' | 'replaced';

export interface RuleQuestion {
  nowMs?: number;
  replaceEverything?: boolean;
  samePlaylist?: boolean;
}

export function ruleOutcome(existing: RuleFields, incoming: RuleFields, opts: RuleQuestion = {}): RuleOutcome {
  const nowMs = opts.nowMs ?? Date.now();
  if (isFallbackRule(existing) || isFallbackRule(incoming)) return 'apart';
  if (!windowsCollide(incoming, existing)) return 'apart';

  // Only what is still ahead counts: a rule that began last month and has no
  // end is on from now on, one that is over is not on at all.
  const now = { from: Math.max(nowMs, startOf(existing)), to: endOf(existing) };
  const next = { from: Math.max(nowMs, startOf(incoming)), to: endOf(incoming) };
  if (now.to <= next.from || next.to <= now.from) return 'apart';

  // An all-day special with an end date is no fallback: it goes before the
  // daily menus on its day, which the fallback tier never would.
  const appends = isAppend(existing);
  const isLoop = isAlwaysOn(existing) && now.to === Infinity && !appends;
  const everything = !!opts.replaceEverything && next.from <= nowMs + START_SLACK_MS;
  if (isLoop && !opts.samePlaylist && isTimeLimited(incoming, nowMs)) {
    const isBookedAhead = now.from > nowMs + START_SLACK_MS && next.from >= now.from;
    return everything ? 'replaced' : isBookedAhead ? 'kept' : 'base';
  }
  if (now.from > next.from + START_SLACK_MS) return 'apart';
  if (opts.samePlaylist && now.from < next.from - START_SLACK_MS) return 'kept';
  if (everything || opts.samePlaylist) return 'replaced';
  // It would go first even while the new one is on. No door writes a priority;
  // a rule that has one was given it through the API.
  if ((existing.priority ?? 0) > (incoming.priority ?? 0)) return 'replaced';
  // Added content plays along with whatever is on, so it cannot be kept beside
  // a "Replace" that begins now.
  if (appends && next.from <= nowMs + START_SLACK_MS) return 'replaced';

  if (now.to > next.to) return 'kept';
  if (now.from < next.from - START_SLACK_MS) return 'kept';
  const newDays = daysOf(incoming.daysOfWeek);
  if (daysOf(existing.daysOfWeek).some((d) => !newDays.includes(d))) return 'kept';
  if (!hasHours(existing) && hasHours(incoming)) return 'kept';
  return 'replaced';
}

/** The always-on playlist a time-limited publish turns into the fallback. */
export function keepsAsFallback(existing: RuleFields, incoming: RuleFields, nowMs: number = Date.now()): boolean {
  return ruleOutcome(existing, incoming, { nowMs }) === 'base';
}

/**
 * Is this active rule switched off to make room? Without `incoming` everything
 * is: callers that do not name the window going live displace all of it.
 */
export function shouldDisplace(
  existing: RuleFields,
  incoming?: RuleFields | null,
  opts: RuleQuestion = {},
): boolean {
  if (!incoming) return true;
  return ruleOutcome(existing, incoming, opts) === 'replaced';
}

/**
 * The start to store when a rule is switched on: now, unless its date is still
 * ahead (or it is over already, and nothing begins). "Begins later" decides who
 * goes first, so the start has to be the moment it went live, not a midnight
 * already passed or the day it was first made. A rule switched on again is the
 * newest decision.
 *
 * Two bookings for the same first day store the same midnight. `others` are the
 * active rules it meets: the new one begins one second after the latest of
 * them, so that the newest decision goes first on that day too.
 */
export function liveFrom(rule: RuleDates, nowMs: number = Date.now(), others: RuleDates[] = []): { startTime?: Date } {
  if (isOnByDate(rule, nowMs)) return { startTime: new Date(nowMs) };
  const from = startOf(rule);
  if (from <= nowMs) return {};
  const same = others.map(startOf).filter((s) => s >= from && s < from + START_SLACK_MS);
  return same.length ? { startTime: new Date(Math.max(...same) + 1000) } : {};
}

/** What the order of a screen's rules needs to know about each. */
export interface OrderableRule extends RuleFields {
  id: string;
  /** Set when the rule belongs to this one screen; otherwise it is its group's. */
  screenId?: string | null;
}

/**
 * The order in which a screen gets its rules: the player shows the FIRST
 * replace rule whose window is open at that moment.
 *
 *   0. replace rules before added ones; the fallback tier after every other
 *      replace rule
 *   1. the screen's own rule before its group's, unless the group's BEGAN LATER
 *      and has no lower priority. A group publish has always taken over the
 *      screens in it; since a rule may be booked ahead or kept, that has to
 *      hold on the day it begins, not only at the moment of the click.
 *   2. higher priority first
 *   3. the later start first: the newest decision wins
 *   4. begun together: the one that ends sooner, then the one on fewer
 *      weekdays, then the one for fewer hours a day
 *   5. the id, so that every server gives the same answer
 *
 * Rules that have not begun or are over must be left out by the caller
 * (`isOnByDate`); the manifest query does.
 */
export function orderRules<T extends OrderableRule>(rules: T[]): T[] {
  const sorted = [...rules].sort(byPrecedence);
  const replace = sorted.filter((r) => !isAppend(r));
  return [
    ...laterGroupRuleFirst(replace.filter((r) => !isFallbackRule(r))),
    ...laterGroupRuleFirst(replace.filter((r) => isFallbackRule(r))),
    ...sorted.filter((r) => isAppend(r)),
  ];
}

function byPrecedence(a: OrderableRule, b: OrderableRule): number {
  const own = (r: OrderableRule) => (r.screenId ? 0 : 1);
  if (own(a) !== own(b)) return own(a) - own(b);
  const byPriority = (b.priority ?? 0) - (a.priority ?? 0);
  if (byPriority !== 0) return byPriority;
  if (startOf(a) !== startOf(b)) return startOf(b) - startOf(a);
  if (endOf(a) !== endOf(b)) return endOf(a) < endOf(b) ? -1 : 1;
  const byDays = daysOf(a.daysOfWeek).length - daysOf(b.daysOfWeek).length;
  if (byDays !== 0) return byDays;
  if (minutesOf(a) !== minutesOf(b)) return minutesOf(a) - minutesOf(b);
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * Puts each group rule that began later in front of the screen's own rules it
 * takes over from. Both lists keep their own order. A merge and not one more
 * line in the comparison above, because with priorities the relation is not
 * transitive.
 */
function laterGroupRuleFirst<T extends OrderableRule>(sorted: T[]): T[] {
  const own = sorted.filter((r) => r.screenId);
  const shared = sorted.filter((r) => !r.screenId);
  const out: T[] = [];
  let next = 0;
  for (const mine of own) {
    let upTo = -1;
    shared.forEach((theirs, i) => {
      if ((theirs.priority ?? 0) >= (mine.priority ?? 0) && startOf(theirs) > startOf(mine)) upTo = i;
    });
    while (next <= upTo) out.push(shared[next++]);
    out.push(mine);
  }
  return [...out, ...shared.slice(next)];
}
