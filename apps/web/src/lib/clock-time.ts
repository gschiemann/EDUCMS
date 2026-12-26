/**
 * A stored schedule time ("23:45") in the reader's own clock, written like the
 * time of day in a page header ("11:45 PM" in English). Anything that is not a
 * time is handed back untouched.
 */
export function clockTime(hhmm: string, locale: string | undefined): string {
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm);
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return hhmm;
  return new Date(Date.UTC(2000, 0, 1, Number(m[1]), Number(m[2])))
    .toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' });
}
