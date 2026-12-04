/**
 * Frontend mirror of apps/api/src/feeds/feeds.types.ts — kept as a plain
 * duplicate (not a shared package import) since apps/web and apps/api don't
 * share a types package for this domain and these shapes are tiny/stable.
 */

export interface FeedItem {
  title: string;
  link: string;
  publishedAt: string | null;
  source: string;
  author?: string;
}

export interface CalendarFeedEvent {
  title: string;
  start: string;
  end: string | null;
  location: string | null;
  /** A calendar DATE, not an instant: `start` is midnight UTC of that date.
   *  Print it through calendar-feed-format.ts, never in the screen's zone. */
  allDay: boolean;
  /** A time the calendar wrote without a usable time zone: `start` carries
   *  the wall-clock time as if it were UTC and is printed as written. */
  floating?: boolean;
}
