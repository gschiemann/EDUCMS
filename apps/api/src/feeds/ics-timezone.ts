/**
 * Time-zone resolution for the iCalendar parser: turns a wall-clock time in a
 * named zone into the real instant, using the ICU data Node ships (Node 22 has
 * full ICU). Pure — no network, no dependency.
 *
 * A TZID in the wild is one of:
 *   - an IANA name (`America/Chicago`) — Google, Apple;
 *   - an IANA name behind a vendor prefix (`/mozilla.org/20050126_1/Europe/Paris`);
 *   - a Windows zone name (`Central Standard Time`) or its display form
 *     (`(UTC-06:00) Central Time (US & Canada)`) — Outlook / Exchange.
 * Anything else resolves to null and the caller keeps the time as written.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** The Windows zone names Outlook / Exchange write, mapped to the IANA zone
 *  CLDR lists as the default territory for each (windowsZones.xml, "001"). */
const WINDOWS_ZONES: Record<string, string> = {
  'hawaiian standard time': 'Pacific/Honolulu',
  'alaskan standard time': 'America/Anchorage',
  'pacific standard time': 'America/Los_Angeles',
  'pacific standard time (mexico)': 'America/Tijuana',
  'us mountain standard time': 'America/Phoenix',
  'mountain standard time': 'America/Denver',
  'mountain standard time (mexico)': 'America/Mazatlan',
  'central standard time': 'America/Chicago',
  'central standard time (mexico)': 'America/Mexico_City',
  'central america standard time': 'America/Guatemala',
  'canada central standard time': 'America/Regina',
  'eastern standard time': 'America/New_York',
  'eastern standard time (mexico)': 'America/Cancun',
  'us eastern standard time': 'America/Indiana/Indianapolis',
  'sa pacific standard time': 'America/Bogota',
  'atlantic standard time': 'America/Halifax',
  'venezuela standard time': 'America/Caracas',
  'sa western standard time': 'America/La_Paz',
  'pacific sa standard time': 'America/Santiago',
  'newfoundland standard time': 'America/St_Johns',
  'e. south america standard time': 'America/Sao_Paulo',
  'argentina standard time': 'America/Argentina/Buenos_Aires',
  'sa eastern standard time': 'America/Cayenne',
  'azores standard time': 'Atlantic/Azores',
  'cape verde standard time': 'Atlantic/Cape_Verde',
  utc: 'UTC',
  'coordinated universal time': 'UTC',
  'gmt standard time': 'Europe/London',
  'greenwich standard time': 'Atlantic/Reykjavik',
  'morocco standard time': 'Africa/Casablanca',
  'w. europe standard time': 'Europe/Berlin',
  'central europe standard time': 'Europe/Budapest',
  'central european standard time': 'Europe/Warsaw',
  'romance standard time': 'Europe/Paris',
  'w. central africa standard time': 'Africa/Lagos',
  'e. europe standard time': 'Europe/Chisinau',
  'fle standard time': 'Europe/Kiev',
  'gtb standard time': 'Europe/Bucharest',
  'egypt standard time': 'Africa/Cairo',
  'south africa standard time': 'Africa/Johannesburg',
  'israel standard time': 'Asia/Jerusalem',
  'jordan standard time': 'Asia/Amman',
  'middle east standard time': 'Asia/Beirut',
  'turkey standard time': 'Europe/Istanbul',
  'russian standard time': 'Europe/Moscow',
  'arab standard time': 'Asia/Riyadh',
  'arabic standard time': 'Asia/Baghdad',
  'e. africa standard time': 'Africa/Nairobi',
  'iran standard time': 'Asia/Tehran',
  'arabian standard time': 'Asia/Dubai',
  'pakistan standard time': 'Asia/Karachi',
  'india standard time': 'Asia/Kolkata',
  'sri lanka standard time': 'Asia/Colombo',
  'nepal standard time': 'Asia/Kathmandu',
  'bangladesh standard time': 'Asia/Dhaka',
  'se asia standard time': 'Asia/Bangkok',
  'china standard time': 'Asia/Shanghai',
  'singapore standard time': 'Asia/Singapore',
  'taipei standard time': 'Asia/Taipei',
  'w. australia standard time': 'Australia/Perth',
  'tokyo standard time': 'Asia/Tokyo',
  'korea standard time': 'Asia/Seoul',
  'cen. australia standard time': 'Australia/Adelaide',
  'aus central standard time': 'Australia/Darwin',
  'e. australia standard time': 'Australia/Brisbane',
  'aus eastern standard time': 'Australia/Sydney',
  'tasmania standard time': 'Australia/Hobart',
  'west pacific standard time': 'Pacific/Port_Moresby',
  'new zealand standard time': 'Pacific/Auckland',
  'fiji standard time': 'Pacific/Fiji',
};

/** The display form Outlook writes for the North American zones, after the
 *  leading "(UTC-06:00) " is removed. */
const WINDOWS_DISPLAY_NAMES: Record<string, string> = {
  hawaii: 'Pacific/Honolulu',
  alaska: 'America/Anchorage',
  'pacific time (us & canada)': 'America/Los_Angeles',
  arizona: 'America/Phoenix',
  'mountain time (us & canada)': 'America/Denver',
  'central time (us & canada)': 'America/Chicago',
  saskatchewan: 'America/Regina',
  'eastern time (us & canada)': 'America/New_York',
  'indiana (east)': 'America/Indiana/Indianapolis',
  'atlantic time (canada)': 'America/Halifax',
  newfoundland: 'America/St_Johns',
};

/** By zone name in lower case: ICU reads capitals and small letters alike. */
const formatters = new Map<string, Intl.DateTimeFormat>();

/** The formatter for a zone, or null when ICU does not know the name. */
function formatterFor(zone: string): Intl.DateTimeFormat | null {
  const key = zone.toLowerCase();
  const hit = formatters.get(key);
  if (hit) return hit;
  try {
    const made = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    // The name comes from a fetched document, but the cache cannot outgrow the
    // few hundred names ICU knows: one it does not know is never kept.
    formatters.set(key, made);
    return made;
  } catch {
    return null;
  }
}

/** Resolve a TZID / X-WR-TIMEZONE value to an IANA zone ICU knows, or null. */
export function resolveTimeZone(raw: string | undefined | null): string | null {
  if (typeof raw !== 'string') return null;
  const id = raw.trim().replace(/^"(.*)"$/, '$1').trim();
  if (!id || id.length > 100) return null;

  const lower = id.toLowerCase();
  if (WINDOWS_ZONES[lower]) return WINDOWS_ZONES[lower];
  const display = lower.replace(/^\((?:utc|gmt)[^)]*\)\s*/, '');
  if (WINDOWS_DISPLAY_NAMES[display]) return WINDOWS_DISPLAY_NAMES[display];

  // IANA name, possibly behind a vendor prefix: try the last 3, 2, then 1
  // path segments ("America/Argentina/Buenos_Aires", "America/Chicago", "UTC").
  // A name must start with a letter — a bare offset says nothing about
  // daylight saving and is not accepted as a zone here.
  const segments = id.split('/').filter(Boolean);
  for (const take of [3, 2, 1]) {
    if (segments.length < take) continue;
    const candidate = segments.slice(segments.length - take).join('/');
    if (!/^[A-Za-z][A-Za-z0-9_+\-/]*$/.test(candidate)) continue;
    if (formatterFor(candidate)) return candidate;
  }
  return null;
}

/** Offset (ms, east of UTC positive) the zone observes at a UTC instant. */
function offsetAt(fmt: Intl.DateTimeFormat, utcMs: number): number {
  // "12/25/2026, 15:47:49": en-US, with the fields `formatterFor` asks for.
  const [month, day, year, hour, minute, second] = fmt.format(utcMs).split(/\D+/).map(Number);
  const asUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

const MAX_OFFSET_CACHE = 20_000;
const midnightOffsets = new Map<string, number>();

/** The zone's offset at 00:00 UTC of a day number (days since 1970-01-01). */
function midnightOffset(fmt: Intl.DateTimeFormat, zone: string, day: number): number {
  const key = `${zone.toLowerCase()}|${day}`;
  const hit = midnightOffsets.get(key);
  if (hit !== undefined) return hit;
  const offset = offsetAt(fmt, day * DAY_MS);
  // Bounded: the zone names come from fetched documents.
  if (midnightOffsets.size >= MAX_OFFSET_CACHE) midnightOffsets.clear();
  midnightOffsets.set(key, offset);
  return offset;
}

/**
 * The UTC instant of a wall-clock time in a zone. `wallMs` is the wall clock
 * written as if it were UTC (Date.UTC of its fields).
 *
 * A wall time that happens twice (clocks going back) is its first occurrence;
 * one that never happens (clocks going forward) is read with the offset in
 * force before the gap — both as RFC 5545 §3.3.5 says. Returns null when the
 * zone is unknown.
 */
export function wallTimeToInstant(wallMs: number, zone: string): number | null {
  const fmt = formatterFor(zone);
  if (!fmt) return null;
  // Almost every time is nowhere near a change of offset: the zone's offset
  // at the midnights (UTC) around it is the same, and that is the answer.
  // Those midnight offsets are remembered, so a long series costs two Intl
  // calls per day rather than two per occurrence.
  const day = Math.floor(wallMs / DAY_MS);
  const lower = midnightOffset(fmt, zone, day - 1);
  if (lower === midnightOffset(fmt, zone, day + 2)) return wallMs - lower;
  // The offsets on either side of the change near this time.
  const before = offsetAt(fmt, wallMs - DAY_MS);
  const after = offsetAt(fmt, wallMs + DAY_MS);
  if (before === after) return wallMs - before;
  const candidates = [wallMs - before, wallMs - after];
  const exact = candidates.filter((t) => t + offsetAt(fmt, t) === wallMs);
  if (exact.length) return Math.min(...exact);
  return Math.max(...candidates);
}
