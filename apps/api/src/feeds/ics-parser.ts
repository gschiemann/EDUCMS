/**
 * Pure iCalendar (RFC 5545) parser. No network, no NestJS deps — takes raw
 * .ics text, returns a normalized `IcsFeedResult`.
 *
 * Hand-rolled (no dependency — `node-ical`/`ical.js` do not exist anywhere
 * in this monorepo's dependency tree). The rule this file follows: a date on
 * a screen is either exactly what the calendar says or it is not shown. An
 * occurrence we cannot compute exactly is left out and flagged, never guessed.
 *
 * What it does:
 *   - VEVENT DTSTART/DTEND/SUMMARY/LOCATION.
 *   - All-day (VALUE=DATE) events are calendar DATES, not instants. They are
 *     returned as midnight UTC of that date with `allDay: true`; a formatter
 *     must print them in UTC (see the web `calendar-feed-format.ts`), or a
 *     screen west of UTC shows the day before.
 *   - Timed events: `...Z` is UTC. A `TZID` (IANA name, a vendor-prefixed
 *     IANA name, or one of the common Windows zone names Outlook writes) is
 *     resolved to the real instant with Intl, daylight saving included. A
 *     time with no zone uses the calendar's X-WR-TIMEZONE when it has one.
 *     A time whose zone cannot be resolved is returned as a wall-clock time
 *     with `floating: true` — printed as written, never shifted.
 *   - RRULE: FREQ=DAILY/WEEKLY/MONTHLY/YEARLY with INTERVAL, COUNT, UNTIL,
 *     WKST, BYDAY (weekday lists; ordinals such as 2TU / -1FR in a month),
 *     BYMONTHDAY, BYMONTH and BYSETPOS (monthly / yearly-with-BYMONTH),
 *     computed in the event's own wall-clock time for the next
 *     `EXPAND_WINDOW_DAYS` days. A month that lacks the day (the 31st, 29 Feb)
 *     is skipped, as the RFC says.
 *   - EXDATE exclusions, STATUS:CANCELLED events and RECURRENCE-ID overrides
 *     (a moved or cancelled single occurrence) are honoured.
 *   - Anything else (BYWEEKNO, BYYEARDAY, BYHOUR…, a malformed rule, COUNT
 *     together with UNTIL, an EXRULE, RDATE): only the event's own DTSTART is
 *     returned and `meta.hasUnexpandedRecurrence` is set, so the caller can
 *     say that some recurring events may be incomplete.
 *   - "Still current" is judged for the westernmost screen: a calendar date
 *     (or a time written without a zone) stays in the result until that date
 *     has been over for a day everywhere, not when it ends in UTC.
 *   - A document with more occurrences than `MAX_COLLECTED_EVENTS` is cut
 *     there and says so (`meta.collectionLimitReached`).
 */

import { CalendarEvent, IcsFeedResult } from './feeds.types';
import { resolveTimeZone, wallTimeToInstant } from './ics-timezone';

export const MAX_CALENDAR_EVENTS = 200;
export const EXPAND_WINDOW_DAYS = 30;
// Non-recurring ("one-off") events are shown out to a more generous horizon
// than the recurrence-EXPANSION window — expanding a WEEKLY RRULE out a full
// year would be thousands of wasted occurrences, but a single one-off event
// is one row regardless of how far out it is. Without a horizon at all,
// though, a calendar that lists holidays years into the future (a real
// shape — Google's public holiday calendars do this) would flood a signage
// "Upcoming Events" widget with entries a customer will never care about
// today. 120 days (~4 months) is a reasonable "what's actually upcoming"
// horizon for a lobby display; MAX_CALENDAR_EVENTS is the hard backstop
// regardless of horizon.
export const ONE_OFF_HORIZON_DAYS = 120;
const MAX_TITLE_LEN = 300;
const MAX_LOCATION_LEN = 300;

export class IcsParseError extends Error {
  constructor(msg: string) {
    super(msg);
    this.name = 'IcsParseError';
  }
}

interface RawProperty {
  name: string;
  params: Record<string, string>;
  value: string;
}

interface RawVEvent {
  props: RawProperty[];
}

/** RFC 5545 §3.1 line unfolding: a line starting with a space or tab is a
 *  continuation of the previous line (folded for 75-octet transport). */
function unfoldLines(text: string): string[] {
  const rawLines = text.split(/\r\n|\r|\n/);
  const out: string[] = [];
  for (const line of rawLines) {
    if ((line.startsWith(' ') || line.startsWith('\t')) && out.length > 0) {
      out[out.length - 1] += line.slice(1);
    } else {
      out.push(line);
    }
  }
  return out;
}

/** Parse one unfolded content line into NAME;PARAM=VAL;...:VALUE. A
 *  parameter value may be quoted and then contain ':' or ';' (Outlook writes
 *  TZID="(UTC-06:00) Central Time (US & Canada)"). */
function parseLine(line: string): RawProperty | null {
  let inQuote = false;
  let colonIdx = -1;
  const breaks: number[] = [];
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') inQuote = !inQuote;
    else if (!inQuote && ch === ';') breaks.push(i);
    else if (!inQuote && ch === ':') {
      colonIdx = i;
      break;
    }
  }
  if (colonIdx < 0) return null;
  const value = line.slice(colonIdx + 1);
  const parts: string[] = [];
  let from = 0;
  for (const b of breaks) {
    parts.push(line.slice(from, b));
    from = b + 1;
  }
  parts.push(line.slice(from, colonIdx));
  const name = (parts[0] || '').toUpperCase().trim();
  if (!name) return null;
  const params: Record<string, string> = {};
  for (let i = 1; i < parts.length; i++) {
    const eq = parts[i].indexOf('=');
    if (eq < 0) continue;
    params[parts[i].slice(0, eq).toUpperCase().trim()] = parts[i]
      .slice(eq + 1)
      .trim()
      .replace(/^"(.*)"$/, '$1');
  }
  return { name, params, value };
}

/** Unescape ICS TEXT value escaping (RFC 5545 §3.3.11): \\, \;, \,, \n. */
function unescapeText(v: string): string {
  return v
    .replace(/\\n/gi, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\');
}

function clamp(s: string, max: number): string {
  const t = s.trim();
  return t.length > max ? t.slice(0, max) : t;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** How a parsed time relates to the real timeline. */
type TimeBasis =
  /** `...Z` — the wall clock IS the instant. */
  | { kind: 'utc' }
  /** A wall clock in a zone ICU knows. */
  | { kind: 'zone'; zone: string }
  /** A calendar date, or a wall clock with no resolvable zone: shown as
   *  written wherever the screen is, never shifted. */
  | { kind: 'floating' };

/** How the zone names of one document are resolved. */
interface ZoneContext {
  /** The calendar's own zone (X-WR-TIMEZONE), for times written without one. */
  calendarZone: string | null;
  resolve(tzid: string): string | null;
}

/** A document may name any number of zones. Each distinct name is resolved
 *  once per parse; past this many names ICU does not know, further unknown
 *  names are not looked up — their times are kept as written, exactly like
 *  any other unknown zone — so a document cannot buy unbounded lookups. */
const MAX_UNKNOWN_ZONE_LOOKUPS = 64;

function zoneContext(calendarZoneRaw: string | undefined): ZoneContext {
  const seen = new Map<string, string | null>();
  let unknown = 0;
  const resolve = (tzid: string): string | null => {
    const hit = seen.get(tzid);
    if (hit !== undefined) return hit;
    if (unknown >= MAX_UNKNOWN_ZONE_LOOKUPS) return null;
    const zone = resolveTimeZone(tzid);
    if (!zone) unknown++;
    seen.set(tzid, zone);
    return zone;
  };
  return { calendarZone: calendarZoneRaw ? resolve(calendarZoneRaw) : null, resolve };
}

interface ParsedTime {
  /** The wall clock written as if it were UTC (Date.UTC of its fields). */
  wall: number;
  allDay: boolean;
  basis: TimeBasis;
}

/** Parse a DATE (YYYYMMDD) or DATE-TIME (YYYYMMDDTHHMMSS[Z]) value. Returns
 *  null if it is not a real date (the 30th of February is not rolled into
 *  March — it is refused). */
function parseIcsDate(
  value: string,
  params: Record<string, string>,
  zones: ZoneContext | null,
): ParsedTime | null {
  const v = value.trim();
  const isDateOnly = params['VALUE'] === 'DATE' || /^\d{8}$/.test(v);

  if (isDateOnly) {
    const m = v.match(/^(\d{4})(\d{2})(\d{2})$/);
    if (!m) return null;
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const date = new Date(Date.UTC(y, mo - 1, d));
    if (Number.isNaN(date.getTime())) return null;
    if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return null;
    return { wall: date.getTime(), allDay: true, basis: { kind: 'floating' } };
  }

  const m = v.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/i);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = [1, 2, 3, 4, 5, 6].map((i) => Number(m[i]));
  const date = new Date(Date.UTC(y, mo - 1, d, h, mi, s));
  if (Number.isNaN(date.getTime())) return null;
  if (
    date.getUTCFullYear() !== y ||
    date.getUTCMonth() !== mo - 1 ||
    date.getUTCDate() !== d ||
    date.getUTCHours() !== h ||
    date.getUTCMinutes() !== mi ||
    date.getUTCSeconds() !== s
  ) {
    return null;
  }
  const wall = date.getTime();
  if (m[7]) return { wall, allDay: false, basis: { kind: 'utc' } };
  const zone = zones ? (params['TZID'] ? zones.resolve(params['TZID']) : zones.calendarZone) : null;
  return { wall, allDay: false, basis: zone ? { kind: 'zone', zone } : { kind: 'floating' } };
}

/** The value a wall clock sorts and filters by: the real instant when the
 *  zone is known, the wall clock itself otherwise. */
function toInstant(wall: number, basis: TimeBasis): number {
  if (basis.kind !== 'zone') return wall;
  const instant = wallTimeToInstant(wall, basis.zone);
  return instant == null ? wall : instant;
}

/** Split VCALENDAR text into top-level VEVENT blocks (properties only —
 *  nested VALARM/VTIMEZONE blocks are skipped, not needed for our fields). */
function extractVEvents(lines: string[]): RawVEvent[] {
  const events: RawVEvent[] = [];
  let current: RawVEvent | null = null;
  let skipDepth = 0; // depth of nested BEGIN blocks we don't care about (VALARM, etc.)

  for (const raw of lines) {
    if (!raw) continue;
    const prop = parseLine(raw);
    if (!prop) continue;

    if (prop.name === 'BEGIN') {
      if (prop.value.toUpperCase() === 'VEVENT' && skipDepth === 0) {
        current = { props: [] };
      } else if (current) {
        skipDepth++; // inside VEVENT but a nested block (VALARM) — skip its props
      }
      continue;
    }
    if (prop.name === 'END') {
      if (prop.value.toUpperCase() === 'VEVENT' && skipDepth === 0 && current) {
        events.push(current);
        current = null;
      } else if (skipDepth > 0) {
        skipDepth--;
      }
      continue;
    }
    if (current && skipDepth === 0) {
      current.props.push(prop);
    }
  }
  return events;
}

function getProp(props: RawProperty[], name: string): RawProperty | undefined {
  return props.find((p) => p.name === name);
}

function getProps(props: RawProperty[], name: string): RawProperty[] {
  return props.filter((p) => p.name === name);
}

// ─── Recurrence ──────────────────────────────────────────────────────────
//
// Everything here works on whole DAY NUMBERS (days since 1970-01-01) in the
// event's own wall-clock calendar; the time of day is added back at the end
// and only then turned into an instant. That is what keeps a 3 pm meeting at
// 3 pm across a daylight-saving change.

type Freq = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';
const WEEKDAYS: Record<string, number> = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

interface Rule {
  freq: Freq;
  interval: number;
  count?: number;
  /** `instant`: compare against the occurrence's instant; otherwise against
   *  its wall clock (a DATE or a local DATE-TIME). */
  until?: { at: number; instant: boolean };
  /** Weekdays, as `nthWeekday` writes them. A set, like the two below: naming
   *  a day twice changes nothing. */
  byDay: Set<number>;
  byMonthDay: Set<number>;
  byMonth: number[];
  bySetPos: Set<number>;
  wkst: number;
}

/** ord 0 = every such weekday (0 = Sunday to 6); 2 = the second; -1 = the last. */
const nthWeekday = (ord: number, wd: number) => ord * 10 + wd;

const dayOf = (ms: number) => Math.floor(ms / DAY_MS);
const dayNumber = (y: number, m: number, d: number) => Math.floor(Date.UTC(y, m, d) / DAY_MS);
/** 0 = Sunday. 1970-01-01 was a Thursday. */
const weekdayOf = (day: number) => (((day + 4) % 7) + 7) % 7;
const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
const uniqueSorted = (xs: Iterable<number>) => Array.from(new Set(xs)).sort((a, b) => a - b);

function intList(value: string, maxAbs: number, allowNegative: boolean): Set<number> | null {
  const out = new Set<number>();
  for (const raw of value.split(',')) {
    if (!/^[+-]?\d{1,3}$/.test(raw)) return null;
    const n = parseInt(raw, 10);
    if (n === 0 || Math.abs(n) > maxAbs || (n < 0 && !allowNegative)) return null;
    out.add(n);
  }
  return out;
}

/** Parse an RRULE (RFC 5545 §3.3.10). Returns null for any rule this parser
 *  cannot expand EXACTLY — the caller then shows only the event's own start
 *  and flags the calendar, instead of approximating. */
function parseRRule(value: string): Rule | null {
  const parts: Record<string, string> = {};
  for (const kv of value.trim().split(';')) {
    if (!kv) continue;
    const eq = kv.indexOf('=');
    if (eq <= 0) return null;
    const key = kv.slice(0, eq).toUpperCase().trim();
    if (key in parts) return null;
    parts[key] = kv.slice(eq + 1).trim().toUpperCase();
  }
  const KNOWN = new Set(['FREQ', 'INTERVAL', 'COUNT', 'UNTIL', 'WKST', 'BYDAY', 'BYMONTHDAY', 'BYMONTH', 'BYSETPOS']);
  if (Object.keys(parts).some((k) => !KNOWN.has(k))) return null;

  const freq = parts['FREQ'] as Freq | undefined;
  if (!freq || !['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(freq)) return null;

  const rule: Rule = { freq, interval: 1, byDay: new Set(), byMonthDay: new Set(), byMonth: [], bySetPos: new Set(), wkst: 1 };
  let hasOrdinal = false;

  if (parts['INTERVAL'] !== undefined) {
    if (!/^\d{1,4}$/.test(parts['INTERVAL'])) return null;
    rule.interval = parseInt(parts['INTERVAL'], 10);
    if (rule.interval < 1) return null;
  }
  if (parts['COUNT'] !== undefined) {
    if (!/^\d{1,6}$/.test(parts['COUNT'])) return null;
    rule.count = parseInt(parts['COUNT'], 10);
    if (rule.count < 1) return null;
  }
  if (parts['UNTIL'] !== undefined) {
    const until = parseIcsDate(parts['UNTIL'], {}, null);
    if (!until) return null;
    rule.until = until.allDay
      ? { at: until.wall + DAY_MS - 1, instant: false } // through the end of that date
      : { at: until.wall, instant: until.basis.kind === 'utc' };
  }
  // RFC 5545 allows COUNT or UNTIL, never both: which one ends the series is
  // then undefined, so the rule is not expanded.
  if (rule.count != null && rule.until) return null;
  if (parts['WKST'] !== undefined) {
    if (!(parts['WKST'] in WEEKDAYS)) return null;
    rule.wkst = WEEKDAYS[parts['WKST']];
  }
  if (parts['BYDAY'] !== undefined) {
    for (const raw of parts['BYDAY'].split(',')) {
      const m = raw.match(/^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/);
      if (!m) return null;
      const ord = m[1] ? parseInt(m[1], 10) : 0;
      if (m[1] && (ord === 0 || Math.abs(ord) > 5)) return null;
      if (ord) hasOrdinal = true;
      rule.byDay.add(nthWeekday(ord, WEEKDAYS[m[2]]));
    }
  }
  if (parts['BYMONTHDAY'] !== undefined) {
    const list = intList(parts['BYMONTHDAY'], 31, true);
    if (!list) return null;
    rule.byMonthDay = list;
  }
  if (parts['BYMONTH'] !== undefined) {
    const list = intList(parts['BYMONTH'], 12, false);
    if (!list) return null;
    rule.byMonth = uniqueSorted(list);
  }
  if (parts['BYSETPOS'] !== undefined) {
    const list = intList(parts['BYSETPOS'], 366, true);
    if (!list) return null;
    rule.bySetPos = list;
  }

  // Which combinations are honoured exactly. Anything else: null.
  const monthScoped = freq === 'MONTHLY' || (freq === 'YEARLY' && rule.byMonth.length > 0);
  if (hasOrdinal && (!monthScoped || rule.byMonthDay.size > 0)) return null;
  if (rule.bySetPos.size && (!monthScoped || (!rule.byDay.size && !rule.byMonthDay.size))) return null;
  if (freq === 'WEEKLY' && rule.byMonthDay.size) return null;
  if (freq === 'YEARLY' && !rule.byMonth.length && (rule.byDay.size || rule.byMonthDay.size)) return null;

  return rule;
}

/** Whether BYMONTHDAY names this day of a month of `dim` days: -1 is its last. */
const namesMonthDay = (rule: Rule, dom: number, dim: number) =>
  rule.byMonthDay.has(dom) || rule.byMonthDay.has(dom - dim - 1);

/** The days of one month the rule selects, as day numbers, ascending. */
function monthDays(y: number, m: number, rule: Rule, startDom: number): number[] {
  const { byDay, byMonthDay } = rule;
  const dim = daysInMonth(y, m);
  const first = dayNumber(y, m, 1);
  // "Every month on the 31st" skips the months that have no 31st.
  if (!byDay.size && !byMonthDay.size) return startDom <= dim ? [first + startDom - 1] : [];
  const days: number[] = [];
  for (let dom = 1; dom <= dim; dom++) {
    const day = first + dom - 1;
    const wd = weekdayOf(day);
    if (
      (!byMonthDay.size || namesMonthDay(rule, dom, dim)) &&
      (!byDay.size ||
        byDay.has(wd) ||
        byDay.has(nthWeekday(Math.ceil(dom / 7), wd)) ||
        byDay.has(nthWeekday(-Math.ceil((dim - dom + 1) / 7), wd)))
    )
      days.push(day);
  }
  return days;
}

/** The days at the listed positions: 1 is the first of them, -1 the last. */
const applySetPos = (days: number[], positions: Set<number>): number[] =>
  positions.size ? days.filter((_, i) => positions.has(i + 1) || positions.has(i - days.length)) : days;

/** Period `k` of the rule (the k-th day / week / month / year at the rule's
 *  INTERVAL): its first calendar day and the days it selects. */
function period(k: number, rule: Rule, startDay: number): { first: number; days: number[] } {
  const start = new Date(startDay * DAY_MS);
  const [sy, sm, sd] = [start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate()];
  const inMonth = (day: number) =>
    !rule.byMonth.length || rule.byMonth.includes(new Date(day * DAY_MS).getUTCMonth() + 1);

  switch (rule.freq) {
    case 'DAILY': {
      const day = startDay + k * rule.interval;
      let ok = inMonth(day);
      if (ok && rule.byDay.size) ok = rule.byDay.has(weekdayOf(day));
      if (ok && rule.byMonthDay.size) {
        const d = new Date(day * DAY_MS);
        ok = namesMonthDay(rule, d.getUTCDate(), daysInMonth(d.getUTCFullYear(), d.getUTCMonth()));
      }
      return { first: day, days: ok ? [day] : [] };
    }
    case 'WEEKLY': {
      const weekStart = startDay - ((weekdayOf(startDay) - rule.wkst + 7) % 7) + k * rule.interval * 7;
      const wds = rule.byDay.size ? [...rule.byDay] : [weekdayOf(startDay)];
      const days = uniqueSorted(wds.map((wd) => weekStart + ((wd - rule.wkst + 7) % 7))).filter(inMonth);
      return { first: weekStart, days };
    }
    case 'MONTHLY': {
      const total = sy * 12 + sm + k * rule.interval;
      const y = Math.floor(total / 12);
      const m = total % 12;
      const first = dayNumber(y, m, 1);
      if (rule.byMonth.length && !rule.byMonth.includes(m + 1)) return { first, days: [] };
      return { first, days: applySetPos(monthDays(y, m, rule, sd), rule.bySetPos) };
    }
    case 'YEARLY': {
      const y = sy + k * rule.interval;
      const months = rule.byMonth.length ? rule.byMonth.map((mo) => mo - 1) : [sm];
      const days = months.flatMap((m) => monthDays(y, m, rule, sd));
      return { first: dayNumber(y, 0, 1), days: applySetPos(days, rule.bySetPos) };
    }
  }
}

/** A hostile or enormous calendar must not be able to hold the event loop:
 *  one rule walks at most this many periods, one document this many in all (a
 *  year counts once for each month its rule looks through). */
const MAX_PERIODS_PER_RULE = 4000;
const MAX_PERIODS_PER_DOCUMENT = 200_000;

/**
 * The rule's occurrences whose wall clock falls in [lowWall, highWall], as
 * wall-clock ms, ascending. `complete` is false when a walk limit stopped the
 * expansion early — the caller flags the calendar; nothing is invented.
 */
function expandRule(
  startWall: number,
  rule: Rule,
  basis: TimeBasis,
  lowWall: number,
  highWall: number,
  budget: { left: number },
): { walls: number[]; complete: boolean } {
  const startDay = dayOf(startWall);
  const timeOfDay = startWall - startDay * DAY_MS;
  const walls: number[] = [];

  // COUNT is counted from the first occurrence, so such a rule is walked
  // from its start; any other rule jumps straight to the window.
  let k = 0;
  if (rule.count == null) {
    const lowDay = dayOf(lowWall);
    const low = new Date(lowDay * DAY_MS);
    const start = new Date(startDay * DAY_MS);
    let jump = 0;
    if (rule.freq === 'DAILY') jump = (lowDay - startDay) / rule.interval;
    else if (rule.freq === 'WEEKLY') jump = (lowDay - startDay) / (7 * rule.interval) - 1;
    else if (rule.freq === 'MONTHLY') {
      jump =
        (low.getUTCFullYear() * 12 + low.getUTCMonth() - (start.getUTCFullYear() * 12 + start.getUTCMonth())) /
        rule.interval;
    } else jump = (low.getUTCFullYear() - start.getUTCFullYear()) / rule.interval;
    k = Math.max(0, Math.floor(jump));
  }

  let produced = 0;
  for (let walked = 0; ; walked++, k++) {
    if (walked >= MAX_PERIODS_PER_RULE || budget.left <= 0) return { walls, complete: false };
    budget.left -= rule.freq === 'YEARLY' ? rule.byMonth.length || 1 : 1;
    const { first, days } = period(k, rule, startDay);
    if (first * DAY_MS > highWall) break;
    for (const day of days) {
      if (day < startDay) continue;
      if (rule.count != null && produced >= rule.count) return { walls, complete: true };
      const wall = day * DAY_MS + timeOfDay;
      if (rule.until) {
        const at = rule.until.instant ? toInstant(wall, basis) : wall;
        if (at > rule.until.at) return { walls, complete: true };
      }
      produced++;
      if (wall > highWall) return { walls, complete: true };
      if (wall >= lowWall) walls.push(wall);
    }
    if (rule.count != null && produced >= rule.count) break;
  }
  return { walls, complete: true };
}

// ─── The parser ──────────────────────────────────────────────────────────

/** Events collected before sorting. The newest 200 by date are what is
 *  returned, so collection is allowed to run past 200 — otherwise a busy
 *  recurring event listed first would push out tomorrow's one-off. */
export const MAX_COLLECTED_EVENTS = 2000;
/** The furthest a screen's clock can be behind UTC. */
const WESTERNMOST_OFFSET_MS = 12 * 60 * 60 * 1000;

interface Exclusions {
  /** Excluded instants (EXDATE / RECURRENCE-ID with a time). */
  instants: Set<number>;
  /** Excluded calendar days (a DATE-valued EXDATE / RECURRENCE-ID). */
  days: Set<number>;
}

/** A time that is not `near` the days shown excludes none of them, and is not
 *  worth working out the instant of: a long series lists years of these. */
function addExclusion(into: Exclusions, prop: RawProperty, zones: ZoneContext, near: (wall: number) => boolean): void {
  for (const raw of prop.value.split(',')) {
    const parsed = parseIcsDate(raw, prop.params, zones);
    if (!parsed) continue;
    if (parsed.allDay) into.days.add(dayOf(parsed.wall));
    else if (near(parsed.wall)) into.instants.add(toInstant(parsed.wall, parsed.basis));
  }
}

export function parseIcs(text: string, now: Date = new Date()): IcsFeedResult {
  if (!text || !/BEGIN:VCALENDAR/i.test(text)) {
    throw new IcsParseError('Document was not a recognizable iCalendar (.ics) file');
  }

  const lines = unfoldLines(text);
  const vevents = extractVEvents(lines);

  // The calendar's own zone, for times written without one.
  const zoneLine = lines.find((l) => /^X-WR-TIMEZONE[;:]/i.test(l));
  const zones = zoneContext(zoneLine ? parseLine(zoneLine)?.value : undefined);

  const events: CalendarEvent[] = [];
  let recurringEventCount = 0;
  let hasUnexpandedRecurrence = false;
  let collectionLimitReached = false;
  const budget = { left: MAX_PERIODS_PER_DOCUMENT };

  const windowStart = now.getTime() - DAY_MS; // yesterday still counts as "current"
  // A calendar date, or a time written without a zone, is read on the screen
  // as written — and the screen may be anywhere. On the westernmost screens
  // (UTC-12) a date ends twelve hours after it ends in UTC, so such an event
  // stays "current" that much longer; otherwise today's all-day event leaves
  // the result in the afternoon of the same day for every screen west of UTC.
  const floatingWindowStart = windowStart - WESTERNMOST_OFFSET_MS;
  const windowEnd = now.getTime() + EXPAND_WINDOW_DAYS * DAY_MS;
  const oneOffHorizon = now.getTime() + ONE_OFF_HORIZON_DAYS * DAY_MS;
  // A wall clock and its instant are never more than a day apart; the wall
  // bounds below are only a cheap pre-filter, the instant decides.
  const WALL_SLACK = 2 * DAY_MS;
  const near = (wall: number) => wall >= windowStart - WALL_SLACK && wall <= oneOffHorizon + WALL_SLACK;

  // A VEVENT with a RECURRENCE-ID replaces one occurrence of the series that
  // shares its UID (moved, edited or cancelled). Collect those first so the
  // series does not also print the occurrence it replaced.
  const overrides = new Map<string, Exclusions>();
  for (const ev of vevents) {
    const rid = getProp(ev.props, 'RECURRENCE-ID');
    const uid = getProp(ev.props, 'UID')?.value.trim();
    if (!rid || !uid) continue;
    let set = overrides.get(uid);
    if (!set) overrides.set(uid, (set = { instants: new Set(), days: new Set() }));
    addExclusion(set, rid, zones, near);
  }

  for (const ev of vevents) {
    if (events.length >= MAX_COLLECTED_EVENTS) {
      collectionLimitReached = true;
      break;
    }

    const dtStartProp = getProp(ev.props, 'DTSTART');
    if (!dtStartProp) continue; // DTSTART is mandatory; skip anything without it
    const start = parseIcsDate(dtStartProp.value, dtStartProp.params, zones);
    if (!start) continue;

    // A cancelled event is not happening: it is never shown. (A cancelled
    // single occurrence was already registered as an override above.)
    if ((getProp(ev.props, 'STATUS')?.value || '').trim().toUpperCase() === 'CANCELLED') continue;

    const summaryProp = getProp(ev.props, 'SUMMARY');
    const dtEndProp = getProp(ev.props, 'DTEND');
    const locationProp = getProp(ev.props, 'LOCATION');
    const rruleProp = getProp(ev.props, 'RRULE');
    const isOverride = !!getProp(ev.props, 'RECURRENCE-ID');
    const uid = getProp(ev.props, 'UID')?.value.trim();

    const title = clamp(unescapeText(summaryProp?.value || '(untitled event)'), MAX_TITLE_LEN);
    const location = locationProp?.value ? clamp(unescapeText(locationProp.value), MAX_LOCATION_LEN) : null;
    const floating = !start.allDay && start.basis.kind === 'floating';
    const earliest = start.basis.kind === 'floating' ? floatingWindowStart : windowStart;

    // Worked out once, and only when an occurrence is actually returned.
    let durationMs: number | null = null;
    const duration = (): number => {
      if (durationMs != null) return durationMs;
      durationMs = 0;
      if (dtEndProp) {
        const end = parseIcsDate(dtEndProp.value, dtEndProp.params, zones);
        if (end) durationMs = toInstant(end.wall, end.basis) - toInstant(start.wall, start.basis);
      }
      return durationMs;
    };

    const pushEvent = (occInstant: number) => {
      const lengthMs = duration();
      const event: CalendarEvent = {
        title,
        start: new Date(occInstant).toISOString(),
        end: lengthMs > 0 ? new Date(occInstant + lengthMs).toISOString() : null,
        location,
        allDay: start.allDay,
      };
      if (floating) event.floating = true;
      events.push(event);
    };

    const exclusions: Exclusions = { instants: new Set(), days: new Set() };
    for (const ex of getProps(ev.props, 'EXDATE')) addExclusion(exclusions, ex, zones, near);
    const replaced = !isOverride && uid ? overrides.get(uid) : undefined;
    const isExcluded = (wall: number, instant: number) =>
      exclusions.instants.has(instant) ||
      exclusions.days.has(dayOf(wall)) ||
      (!!replaced && (replaced.instants.has(instant) || (start.allDay && replaced.days.has(dayOf(wall)))));

    /** One occurrence at its own start, when it is inside [yesterday, horizon]. */
    const pushOwnStart = () => {
      if (!near(start.wall)) return;
      const instant = toInstant(start.wall, start.basis);
      if (instant < earliest || instant > oneOffHorizon) return;
      if (isExcluded(start.wall, instant)) return;
      pushEvent(instant);
    };

    if (!rruleProp || isOverride) {
      // Non-recurring: include if it falls within [yesterday, ONE_OFF_HORIZON]
      // — a wider horizon than the (deliberately short, cost-bounded)
      // recurrence-expansion window, so a one-off event 60 days out doesn't
      // vanish just because we don't expand RECURRENCE that far. Still
      // BOUNDED (not unlimited) so a calendar listing entries years into the
      // future (real shape — public holiday .ics feeds do this) doesn't
      // flood a signage widget with dozens of irrelevant future rows.
      pushOwnStart();
      continue;
    }

    recurringEventCount++;
    // Extra dates (RDATE) are not added: the calendar is flagged instead.
    if (getProp(ev.props, 'RDATE')) hasUnexpandedRecurrence = true;

    // An exclusion RULE (EXRULE) is not expanded, so the series it trims is
    // not either: showing the full series would print the excluded dates.
    const rule =
      getProps(ev.props, 'RRULE').length === 1 && !getProp(ev.props, 'EXRULE') ? parseRRule(rruleProp.value) : null;
    if (!rule) {
      // A rule we cannot honour exactly. The event's own start is a date the
      // calendar states, so it is shown; no other occurrence is guessed.
      hasUnexpandedRecurrence = true;
      pushOwnStart();
      continue;
    }

    const { walls, complete } = expandRule(
      start.wall,
      rule,
      start.basis,
      windowStart - WALL_SLACK,
      windowEnd + WALL_SLACK,
      budget,
    );
    if (!complete) hasUnexpandedRecurrence = true;
    for (let i = 0; i < walls.length; i++) {
      const wall = walls[i];
      const instant = toInstant(wall, start.basis);
      if (instant < earliest || instant > windowEnd) continue;
      if (isExcluded(wall, instant)) continue;
      pushEvent(instant);
      if (events.length >= MAX_COLLECTED_EVENTS) {
        if (i < walls.length - 1) collectionLimitReached = true;
        break;
      }
    }
  }

  // Sort chronologically — VEVENTs in an .ics file are in no guaranteed
  // order, and recurrence expansion interleaves further.
  events.sort((a, b) => a.start.localeCompare(b.start));

  return {
    events: events.slice(0, MAX_CALENDAR_EVENTS),
    meta: {
      recurringEventCount,
      recurrenceExpansionDays: EXPAND_WINDOW_DAYS,
      hasUnexpandedRecurrence,
      ...(collectionLimitReached ? { collectionLimitReached: true } : {}),
    },
  };
}
