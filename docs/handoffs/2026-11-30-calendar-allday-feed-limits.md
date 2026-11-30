# Calendar feeds: exact dates on every screen, and a refresh allowance per address

Branch `claude/calendar-allday-feed-limits`, cut from `origin/master` `2cd91e258`.
Author: Claude Fable 5.2 (Claude Code, isolated worktree). Not pushed; not merged.
Class: feeds (not life safety). No schema, no environment variable, no CI file, no
emergency-path file, no new periodic network call.

## Situation

Two defects in the RSS / calendar (ICS) feed path.

1. **Dates.** An all-day event is a calendar date. The API sends it as midnight UTC
   of that date, and the web printed it in the screen's own time zone, so every
   screen west of UTC showed it a day early ("No School - Thanksgiving", 26 Nov,
   appeared on 25 Nov in Chicago). In the parser, a time written with a time-zone
   name was read as UTC (5–8 hours off in the US), recurrence rules the parser did
   not understand were expanded anyway onto dates the calendar never stated,
   cancelled events and excluded dates were still shown, and a moved occurrence
   appeared twice.
2. **Refresh allowance.** Outside fetches were limited per outside host (60 an
   hour) for all customers together, a failed fetch was not remembered, and the
   screen retries a failed feed about once a minute. So the calendars of unrelated
   customers on one large calendar host shared one small allowance, and an address
   that kept failing used it up. Calendar requests that arrived together each made
   their own outbound fetch.

## What changed

**API — `apps/api/src/feeds/`**

- `ics-parser.ts` (rewritten around one rule: a date is exactly what the calendar
  says, or it is not shown).
  - All-day events: unchanged on the wire (midnight UTC, `allDay: true`); a date
    that does not exist (30 Feb) is refused instead of rolled forward.
  - Timed events: `Z` is UTC; a `TZID` is resolved to the real instant, daylight
    saving included; a time with no zone uses the calendar's `X-WR-TIMEZONE` when
    there is one; a time whose zone cannot be resolved is returned as written with
    `floating: true`.
  - Recurrence, computed in the event's own wall-clock time: DAILY / WEEKLY /
    MONTHLY / YEARLY with INTERVAL, COUNT, UNTIL, WKST, BYDAY (lists, and ordinals
    such as `2TU`, `-1FR` within a month), BYMONTHDAY, BYMONTH, BYSETPOS (monthly,
    and yearly with BYMONTH). A month without the day (31st, 29 Feb) is skipped.
  - Any other rule (BYWEEKNO, BYYEARDAY, BYHOUR…, a malformed INTERVAL / COUNT /
    UNTIL, more than one RRULE) and RDATE: only the event's own start is shown and
    `meta.hasUnexpandedRecurrence` is set.
  - `STATUS:CANCELLED`, `EXDATE` and `RECURRENCE-ID` overrides are honoured.
  - The 200 events returned are the earliest 200 after sorting (collection used to
    stop at the first 200 found, in file order).
  - Work is bounded: 4,000 periods per rule, 200,000 per document; a rule without
    COUNT jumps straight to the window, so a daily event that began years ago is
    still shown.
  - Property parameters may be quoted and contain `:` or `;`.
- `ics-timezone.ts` (new): IANA names, vendor-prefixed IANA names, 70 Windows zone
  names and 11 Outlook display names, resolved with `Intl` (Node 22 full ICU).
  A wall time that happens twice is its first occurrence; one that never happens
  is read with the offset before the change (RFC 5545 §3.3.5).
- `feeds-rate-limiter.ts`: `check(host, limit, addressKey?)`. With an address key
  the allowance is per address (`PER_ADDRESS` = 20 an hour) under a per-host
  ceiling the caller passes (`FEED_HOST_CEILING` = 600 an hour for RSS / ICS). The
  two-argument form used by weather, news, rates and forecasts is unchanged
  (60 an hour per key). The 3,000-an-hour global ceiling is unchanged.
- `feeds.service.ts`: RSS and ICS share one path — fresh cache → one shared
  in-flight fetch per address → on failure, hold the address for
  `FAILURE_TTL_SECONDS` (10 minutes) and serve the last good copy marked
  `stale: true` (kept 24 h for a calendar, 1 h for headlines — the same periods
  the web already keeps a last good result on screen). A held failure answers
  with the same error class as the original, without diagnostic detail.
- `feeds-cache.ts`: three more cache kinds (`rss-last-good`, `ics-last-good`,
  `feed-failure`), each with its own in-memory LRU. New Redis keys only; the
  existing `feeds:rss:*` / `feeds:ics:*` entries keep their format.
- `feeds.types.ts`: `CalendarEvent.floating?`, `stale?` on both results.

**Web — `apps/web/src/components/widgets/`**

- `calendar-feed-format.ts` (new): the one place a feed event's date and time
  become text. All-day and floating values are printed with `timeZone: 'UTC'`
  (as written); real instants in the screen's zone.
- `CalendarFeedBoundary.tsx` (`calendarDisplayEvents`, used by every calendar
  design) and `WidgetRenderer.tsx` (`formatIcsEventDate`) use it. These were the
  only two places that format a feed event's date or time: searched
  `apps/web/src`, `apps/web/public/templates`, `packages`, `apps/player/app/src`,
  `apps/renderer`, `apps/edge` for `feeds/ics`, `allDay`, `calendarDisplayEvents`
  and `new Date(<event>.start)`; boards and the APK do not read the ICS route.
- `use-live-feed.ts` passes the API's `stale` through; the calendar's status line
  reads "Calendar refresh delayed" (an existing string) for a stale copy instead
  of "Connected calendar".

## Evidence

Machine: Node 22.23.4, Linux. Commands run from the app directory.

| Area | Command | Before the fix | With the fix |
|---|---|---|---|
| API parser | `npx jest src/feeds/ics-parser` | 146 failed / 65 passed (211) | 211 passed |
| API limiter, cache, service | `npx jest src/feeds/feeds` | 16 failed / 57 passed (73) | 73 passed |
| API feeds, all suites | `npx jest src/feeds` | — | 17 suites, 356 passed |
| Web widgets | `npx jest calendar-feed-dates calendar-feed-boundary feed-widgets` (full paths) | 7 failed / 39 passed (46) | 46 passed |

"Before the fix" is the new and changed specs run against the source files from
`origin/master` (parser; service + limiter + cache; the two web formatters), then
the fixed files restored. It is also the negative control: only the fix was
reverted. For the service run, master's files had the constant names the new spec
imports appended and an ignored third parameter on `check`, so the suite compiles;
behaviour was master's.

Time zones: the API parser spec and the web spec run every case with the process
in America/Chicago, America/Los_Angeles, Asia/Tokyo and UTC. Jest gives a test a
copy of `process.env`, so the specs set `TZ` on the real process
(`vm.runInThisContext('process')`), and the first test in each block asserts
`getTimezoneOffset()` for that zone — if the switch ever stops working the suite
fails rather than passing in UTC. On master the web failures are in Chicago and
Los Angeles only (Tokyo and UTC are east of or at UTC), which is the defect.

Expected values in the parser spec were worked out by hand from the calendar and
published zone offsets, not produced by the parser.

Gates run and clean: `check-env-declared.cjs`, `generate-env-docs.cjs --check`,
`check-tenant-isolation.cjs`, `check-inset-serialization.cjs`,
`check-request-budget.cjs`, `check-i18n-parity.cjs`, `scripts/check-rulebook.cjs`.

One existing assertion changed, and it was strengthened: the parser spec
"flags hasUnexpandedRecurrence when RRULE has unsupported modifiers" used
`BYDAY=MO,WE,FR` as its example of an unsupported rule. That rule is now honoured
exactly, so the example became `BYDAY=MO,WE,FR;BYHOUR=9,18`; both original
assertions are kept and the exact result is asserted too, and a new test pins the
exact dates for `BYDAY=MO,WE,FR`.

## Investigation 1 — why the product failed

- The parser's own header said that zone names were "treated as UTC" and that
  rules with unsupported modifiers were expanded "at our INTERVAL cadence" —
  documented approximations, in a product where the output is a date on a wall.
  An approximation that is a wrong date is worse than a missing row.
- An all-day date was modelled as an instant and each formatter chose its own
  zone. Nothing said which zone an all-day value must be printed in.
- The limiter was keyed by outside host on the reasoning that one feed is shared
  by many screens. Calendars are the opposite: one per customer, concentrated on
  a few hosts. Failures were not cached because the cache write sat after the
  parse, and the ICS path never got the shared in-flight fetch RSS had.

## Investigation 2 — why our system let it ship

- Every test ran in UTC, where an all-day date printed in local time is correct.
  No test set a zone; the web test for all-day events asserted only the words
  "All day", not the date.
- The recurrence tests asserted counts and "returns something", never dates, so
  an invented date satisfied them.
- The limiter spec proved the host bucket worked as designed; no spec asked what
  one address does to another, or how often a failing address is fetched.
- Proposed: a rule for feed/date code that a spec asserting a date must run in at
  least one zone west of UTC (the harness in these two specs can be lifted into a
  shared helper).

## Risk

- Parser behaviour changes for every calendar. Occurrences that were guessed now
  disappear (correct), and events with a zone move to their real time. A calendar
  whose times have no zone at all is now printed as written; before, it was
  shifted by the screen's UTC offset.
- A zone name outside the built-in tables resolves to "as written". That is right
  when the screen is in the calendar's zone (the normal case) and wrong by the
  zone difference otherwise.
- `FEED_HOST_CEILING` 600 an hour is ten times the old host figure. It is still a
  hard cap, and each address is capped at 20; the outside host sees at most one
  request per address per cache life.
- A failing feed is retried every 10 minutes instead of every minute: a calendar
  that comes back is picked up up to 10 minutes later.
- A stale copy is served for up to 24 h (calendar) / 1 h (headlines); it is marked
  and the calendar status line says so. RSS widgets do not show a stale marker
  (the field is on the response; no RSS surface reads it yet).
- Memory: three more LRUs of at most 500 entries each; address buckets swept past
  5,000.
- An older web bundle against the new API is unaffected (same fields; `floating`
  and `stale` are additive) but still has the all-day formatting defect until the
  screen loads the new bundle.

## Rollback

Revert the commit. No migration, no environment variable, no stored format
change: the new Redis keys (`feeds:rss-last-good:*`, `feeds:ics-last-good:*`,
`feeds:feed-failure:*`) expire by themselves within 24 h and the previous build
never reads them.

## Unverified

- Not run in a browser or on a screen (no Playwright run, no Chromium 83 device).
  The claim that `timeZone: 'UTC'` formatting works on Chromium 83 rests on the
  specification (UTC is the one zone every implementation must support), not on a
  device.
- Not run against live calendars from Google, Outlook or Apple; fixtures are
  hand-written in the shapes those products emit.
- The Windows zone table was written from the CLDR mapping from memory and
  spot-checked by the nine names in the spec; the other names are unverified
  beyond "ICU accepts the target".
- Redis-backed behaviour: specs use the in-memory fallback; the Redis path is the
  same `setCachedFeed` / `getCachedFeed` calls already in production.
- Not on master, CI not run, not deployed.

## Owner decisions

1. `FEED_HOST_CEILING` (600 an hour per outside host) and `PER_ADDRESS` (20 an
   hour) are constants chosen here; say if a different figure is wanted.
2. `FAILURE_TTL_SECONDS` is 10 minutes (the item allowed 5–15).
3. The screen still retries a failed feed about once a minute
   (`use-live-feed.ts`, `Math.min(intervalMs, 60_000)`). Those retries are now
   answered from memory and cost no outbound fetch, but a retry that is faster
   than the normal poll is against the cost rule ("an error slows a retry down").
   Left unchanged because it is shared by other polled widgets and is a
   request-budget change; recommended as a follow-up.
4. RDATE (extra dates) is flagged, not added.

## Review

No verifier findings yet — this is the author's first round. Dispositions will be
recorded here.
