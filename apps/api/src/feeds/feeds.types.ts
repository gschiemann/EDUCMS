/**
 * Shared normalized shapes for the feeds module (RSS/Atom + ICS).
 *
 * Both `GET /api/v1/feeds/rss` and `GET /api/v1/feeds/ics` return one of
 * these envelopes — a stable, widget-friendly shape regardless of the
 * upstream format quirks (RSS 2.0 vs Atom, VEVENT vs VEVENT+RRULE, etc.).
 */

export interface FeedItem {
  title: string;
  link: string;
  /** ISO-8601 string, or null when the source didn't provide one. */
  publishedAt: string | null;
  /** Feed-level title (channel/feed name), repeated on every item so a
   *  widget can show "via <source>" without a second lookup. */
  source: string;
  author?: string;
}

export interface RssFeedResult {
  title: string;
  items: FeedItem[];
  /** True when the upstream response was served from cache (RSS/ICS
   *  cache layer), so callers/tests can distinguish origin hits. */
  cached?: boolean;
  /** True when the source could not be refreshed and this is the last good
   *  copy — the caller must not present it as freshly connected. */
  stale?: boolean;
}

export interface CalendarEvent {
  title: string;
  /** ISO-8601 start. */
  start: string;
  /** ISO-8601 end, or null when the source only gave a start time. */
  end: string | null;
  location: string | null;
  /** An all-day event is a calendar DATE, not an instant: `start` is midnight
   *  UTC of that date and must be printed in UTC, or a screen west of UTC
   *  shows the day before. */
  allDay: boolean;
  /** Present (true) on a timed event whose source gave no time zone we could
   *  resolve: `start` / `end` carry the wall-clock time as written, as if it
   *  were UTC, and must be printed in UTC — as written, never shifted. */
  floating?: boolean;
}

export interface IcsFeedResult {
  events: CalendarEvent[];
  cached?: boolean;
  /** True when the calendar could not be refreshed and this is the last good
   *  copy — the caller must not present it as freshly connected. */
  stale?: boolean;
  meta: {
    /** How many VEVENTs carried an RRULE (recurrence). */
    recurringEventCount: number;
    /** Recurring events are expanded for this many days from "now" —
     *  see feeds.service.ts EXPAND_WINDOW_DAYS. Any occurrence beyond
     *  this window is simply not present in `events`; we never silently
     *  drop a recurring event without saying so here. */
    recurrenceExpansionDays: number;
    /** True if any recurring event used a form the parser does not expand
     *  exactly (see ics-parser.ts) — such an event is represented ONLY by
     *  its own start date, never by a guessed occurrence. Lets the UI show
     *  an honest caveat instead of silently under-representing a meeting. */
    hasUnexpandedRecurrence: boolean;
    /** Present (true) when the document held more occurrences than the
     *  parser collects (ics-parser.ts MAX_COLLECTED_EVENTS): events listed
     *  after that point were not read, so the list may be incomplete. */
    collectionLimitReached?: boolean;
  };
}
