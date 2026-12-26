/**
 * Which day a billing date is (2026-12-25).
 *
 * A TYPED date (renewal, due) is stored as exactly midnight UTC and means that
 * calendar day everywhere, so it is read in UTC. A PRESSED moment ("Sent",
 * "Paid – 12 months") is an ordinary instant and is read on the viewer's own
 * clock: pressed at 16:05 in Los Angeles on Dec 25, it is Dec 25, although it
 * is already Dec 26 in UTC. The owner's console and the customer's Plan &
 * billing page both go through here, so they show the same day.
 */
const isTypedDate = (d: Date) => d.getTime() % 86_400_000 === 0;

export function formatCalendarDay(
  iso: string | null | undefined,
  locale: string,
  month: 'short' | 'long' = 'short',
): string {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(locale, {
    year: 'numeric', month, day: 'numeric', ...(isTypedDate(d) ? { timeZone: 'UTC' } : {}),
  });
}

/** The same day as a date <input> value, "YYYY-MM-DD" (the Swedish locale writes exactly that). */
export function calendarDayInput(iso: string | null | undefined): string {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('sv-SE', {
    year: 'numeric', month: '2-digit', day: '2-digit', ...(isTypedDate(d) ? { timeZone: 'UTC' } : {}),
  });
}
