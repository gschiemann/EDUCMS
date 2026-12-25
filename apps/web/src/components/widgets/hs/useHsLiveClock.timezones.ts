// Plain data split out of useHsLiveClock.ts so the template builder can list the
// time zones without bundling the hook. useHsLiveClock.ts re-exports it.

/**
 * Common US-timezone options for the editor SelectField. The empty
 * string at the top means "(use browser default)" and is the default
 * value — most operators in the US are running their browser in
 * their own timezone already, so this Just Works without a setting.
 *
 * Why hardcoded rather than dynamic: lobby displays mostly serve
 * one school in one timezone. A dropdown of the 6 common US zones
 * is faster than typing "America/Los_Angeles" by hand. Add more
 * zones here when international deployments come online.
 */
export const US_TIMEZONE_OPTIONS: ReadonlyArray<[string, string]> = [
  ['', '(Auto — use browser timezone)'],
  ['America/New_York', 'Eastern (ET)'],
  ['America/Chicago', 'Central (CT)'],
  ['America/Denver', 'Mountain (MT)'],
  ['America/Phoenix', 'Mountain – Arizona (no DST)'],
  ['America/Los_Angeles', 'Pacific (PT)'],
  ['America/Anchorage', 'Alaska (AKT)'],
  ['Pacific/Honolulu', 'Hawaii (HT)'],
];
