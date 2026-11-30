/**
 * The one place a calendar-feed event's date and time are turned into text.
 *
 * An all-day event is a calendar DATE, not an instant: the API sends it as
 * midnight UTC of that date. Printed in the screen's own zone, a screen west
 * of UTC shows the day before ("No School" on the 26th appears on the 25th in
 * Chicago). So an all-day date — and a "floating" time, one the calendar
 * wrote without a time zone — is printed in UTC, i.e. exactly as written.
 * Every other time is a real instant and is printed in the screen's zone.
 *
 * Runs on Chromium 83 LED controllers too: `timeZone: 'UTC'` is supported by
 * every Intl implementation (it is the one zone the spec requires).
 */
import type { CalendarFeedEvent } from "./feed-types";

/** The zone to print this event in: UTC for a date or a time meant to be read
 *  as written, the screen's own zone (undefined) for a real instant. */
function zoneFor(event: Pick<CalendarFeedEvent, "allDay" | "floating">): "UTC" | undefined {
  return event.allDay || event.floating ? "UTC" : undefined;
}

/** "Nov 26" — the event's calendar date. `locales` undefined = the screen's. */
export function formatCalendarEventDate(
  event: Pick<CalendarFeedEvent, "start" | "allDay" | "floating">,
  locales?: string,
): string {
  const start = new Date(event.start);
  if (Number.isNaN(start.getTime())) return "";
  return start.toLocaleDateString(locales, {
    month: "short",
    day: "numeric",
    timeZone: zoneFor(event),
  });
}

/** "2:00 PM" — the event's start time, or "" for an all-day event. */
export function formatCalendarEventTime(
  event: Pick<CalendarFeedEvent, "start" | "allDay" | "floating">,
  locales?: string,
): string {
  if (event.allDay) return "";
  const start = new Date(event.start);
  if (Number.isNaN(start.getTime())) return "";
  return start.toLocaleTimeString(locales, {
    hour: "numeric",
    minute: "2-digit",
    timeZone: zoneFor(event),
  });
}
