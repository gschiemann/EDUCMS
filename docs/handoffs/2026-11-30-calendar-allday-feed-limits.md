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
  - Second round: COUNT together with UNTIL, and a series with an `EXRULE`, are
    treated like any other rule that cannot be honoured exactly (own start only,
    flagged). "Still current" is judged for a screen anywhere: a calendar date or
    a time written without a zone stays in the result for 12 hours longer (the
    westernmost offset), so today's all-day event no longer leaves the result at
    00:00 UTC — mid-afternoon of the same day for a screen west of UTC. A
    document with more than 2,000 occurrences is still cut there, and now says so
    (`meta.collectionLimitReached`). Each distinct zone name is resolved once per
    document, and at most 64 unknown names are looked up.
- `ics-timezone.ts` (new): IANA names, vendor-prefixed IANA names, 70 Windows zone
  names and 11 Outlook display names, resolved with `Intl` (Node 22 full ICU).
  A wall time that happens twice is its first occurrence; one that never happens
  is read with the offset before the change (RFC 5545 §3.3.5). Second round: the
  zone's offset at the surrounding UTC midnights is remembered (bounded map), so
  a time nowhere near a change of offset costs no further `Intl` call.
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
  design) and `WidgetRenderer.tsx` (`formatIcsEventDate`) use it. Correction from
  review: `formatIcsEventDate` is not reached on the CALENDAR route today — every
  calendar, the standard one included, is wrapped by `withCalendarFeed`, which
  formats with `calendarDisplayEvents` and hands the design `feedUrl: ""`, so
  `mergeCalendarEvents` never runs with live events. It is fixed and now tested
  directly (exported for the test) so it is right if it is ever reached again.
  These were the only two places that format a feed event's date or time: searched
  `apps/web/src`, `apps/web/public/templates`, `packages`, `apps/player/app/src`,
  `apps/renderer`, `apps/edge` for `feeds/ics`, `allDay`, `calendarDisplayEvents`
  and `new Date(<event>.start)`; boards and the APK do not read the ICS route.
- `use-live-feed.ts` passes the API's `stale` through; the calendar's status line
  reads "Calendar refresh delayed" (an existing string) for a stale copy instead
  of "Connected calendar".

## Evidence

Machine: Node 22.23.4, Linux. Commands run from the app directory.

Round 1 (commit 9a128e4b4), kept for the record:

| Area | Command | Before the fix | With the fix |
|---|---|---|---|
| API parser | `npx jest src/feeds/ics-parser` | 146 failed / 65 passed (211) | 211 passed |
| API limiter, cache, service | `npx jest src/feeds/feeds` | 16 failed / 57 passed (73) | 73 passed |
| API feeds, all suites | `npx jest src/feeds` | — | 17 suites, 356 passed |
| Web widgets | `npx jest calendar-feed-dates calendar-feed-boundary feed-widgets` (full paths) | 7 failed / 39 passed (46) | 46 passed |

Round 2 (this commit), same commands:

| Area | Before | With the fix |
|---|---|---|
| API limiter, cache, service against master's service + limiter + cache | 22 failed / 60 passed (82) | 82 passed |
| New parser spec (`ics-parser.current-and-limits`) against master's parser | 21 failed / 19 passed (40) | 40 passed |
| The same spec against the round-1 parser and zone file | 21 failed / 19 passed (40) | 40 passed |
| API feeds, all suites | — | 18 suites, 405 passed |
| Web widgets against master's two formatters | 11 failed / 39 passed (50) | 50 passed |
| Web widgets against master's `WidgetRenderer.tsx` only | 3 failed / 47 passed (50) | 50 passed |

"Before the fix" is the new and changed specs run against the source files from
`origin/master` (parser; service + limiter + cache; the two web formatters), then
the fixed files restored. It is also the negative control: only the fix was
reverted. For the service run, master's files had the constant names the new spec
imports appended and an ignored third parameter on `check`, so the suite compiles;
behaviour was master's. For the parser runs the collection constant was exported
the same way.

Round 2 also reverted one mechanism at a time (file swapped, suite run, file
restored), because whole-file reverts do not show which test guards which line:

| Change to the fixed service | Result of `npx jest src/feeds/feeds` (82) |
|---|---|
| Address key not passed to the allowance | 4 failed: "asks the allowance per address" and "one address over its own allowance", both kinds |
| Failure hold 60 minutes, last good calendar 30 days | 4 failed: the two "figures" tests and "fetched once per failure hold", both kinds |
| Host-only allowance of 60 an hour, hold kept | 6 failed: the two per-address tests and "many healthy addresses", both kinds |
| No failure hold, per-address allowance kept | 8 failed: the four hold tests, both kinds; the starvation test passes, as it should — the per-address allowance alone protects the other address |
| Neither (host-only 60, no hold) | the starvation test fails, both kinds |
| Master's service and limiter | the starvation test fails at the healthy address's request with the host refusal (429), not at a count |
| Midnight-offset shortcut narrowed to one day (zone file) | 2 failed: the round-trip against `Intl` in Australia/Sydney and Australia/Lord_Howe |

Parse time, one document, this machine, measured with a throwaway spec (not
committed): 60 events with COUNT and UNTIL on a zoned start, 8 KB — 3,277 ms on
the round-1 parser, 18 ms now; 38,000 events each naming a different unknown
zone, 3.4 MB — 3,199 ms, now 357 ms; 1,900 zoned daily series with every
occurrence in the window excluded, 3.5 MB — 2,636 ms, now 502 ms. These are
measurements, not assertions; the committed "stays fast" bound is unchanged.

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
- The offset shortcut assumes a zone does not change offset twice within three
  days; the round-trip spec checks nine zones over 2026–2027, not every zone.
- An all-day or unzoned event now stays in the API result up to 36 hours after
  its start; no screen-side check was made of how each calendar design presents
  an event from the previous day (they presented one before, for up to 24 hours).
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
5. An event whose own `TZID` cannot be resolved is shown as written. Using the
   calendar's `X-WR-TIMEZONE` for it instead would be a guess about what the
   unknown name meant; say if that guess is wanted.
6. `meta.collectionLimitReached` is on the response but no screen says anything
   for it; showing it would need a new string in three languages.

## Review

Round 1 was checked by two independent verifiers (correctness; test integrity,
with single-line reverts in a separate worktree). Neither refuted the change.
Each finding and what was done with it:

Must-fix (test integrity):

1. The test "an address that keeps failing does not use up the allowance of
   another address on the same host" never filled the old host allowance (one
   request a minute is 59 in an hour), so it passed for the wrong reason and
   failed on master only at a fetch count. **Fixed.** Three screens now retry
   once a minute for half an hour (90 requests); the healthy address must be
   fetched once and be fresh. On master it fails at the healthy request with the
   host refusal. The count assertion is its own test, named after the failure
   hold, with the figure written out (18).
2. No spec proved the service passes a per-address key to the allowance.
   **Fixed.** Two service-level tests: one spies on the real limiter and asserts
   host, ceiling (600) and key — the same key for one address, a different one
   for another on the same host; one spends an address's 20 fetches under the
   key the service used and asserts that address is served stale while another
   on the host is fetched. Both fail when the third argument is dropped.

Should-fix (test integrity):

3. Nothing bounded the failure hold or the last-good periods, since expected
   values came from the exported constants. **Fixed**: a block writes the figures
   out (600 s and inside 300–900; 24 h; 1 h; 20; 600).
4. `feeds.ssrf.spec.ts` "never surfaces the resolved private IP" was answered
   from the remembered refusal of an earlier test. **Fixed**: its own address.
5. `formatIcsEventDate` untested and not reached on the CALENDAR route.
   **Fixed and stated** (see "What changed"): tested directly in all four zones;
   red against master's `WidgetRenderer.tsx` in Chicago, Los Angeles and Tokyo.
6. "Shows the right date in the standard calendar widget" depended on an English
   machine. **Fixed**: day numbers only; passes with `LC_ALL=de_DE.UTF-8`.
7. Collection stops at 2,000 occurrences without saying so. **Fixed**:
   `meta.collectionLimitReached`, with specs for a long document, a single long
   series, and a document read to the end. No screen shows this flag yet.
8. Record these results here. **Done**; the single-mechanism reverts are now in
   "Evidence".

Should-fix (correctness):

9. Today's all-day event left the result at 00:00 UTC (present on master too).
   **Fixed** as described in "What changed"; specs in four process zones, red on
   master and on round 1. A real instant is kept no longer than before (asserted).
10. Parse cost of COUNT with UNTIL, and of many unknown zone names. **Fixed**:
    the first is no longer expanded (the RFC forbids the pair), offsets are
    remembered per day, unknown-name lookups are capped per document. Figures in
    "Evidence".
11. `EXRULE` ignored (present on master too). **Fixed**: such a series shows only
    its own start and is flagged.
12. Same as 7.
13. Many failing addresses on one large host can still fill the 600-an-hour host
    ceiling (about 100 of them, at 6 an hour each). **Not changed** — owner
    decision 1; healthy calendars would then be served stale, not refused.
14. A feed that has never loaded is still retried by the screen every 60 s.
    **Not changed** — owner decision 3; the retries make no outbound call.
15. Controller comment did not list `floating` and `stale`. **Fixed.**
16. An unknown `TZID` is shown as written even when the calendar has an
    `X-WR-TIMEZONE`. **Not changed** — owner decision 5.

### Round 2 must-fix items, fixed by the Lead (2026-12-02)

| Finding | Disposition |
|---|---|
| Correctness: all-day dates, floating times and real instants were sorted on one UTC axis, so on screens west of UTC an evening meeting sorted below the next day's all-day event (and the reverse east of UTC) | Fixed. `calendarEventSortKey` / `sortCalendarEventsForScreen` in `calendar-feed-format.ts` sort on the screen: a date or floating time at its written wall clock in the screen's zone, a real instant at itself (no Intl; stable). Used by `calendarDisplayEvents` and `mergeCalendarEvents`. New test "lists events in the order a person in this zone reads them" in Chicago, Los Angeles, Tokyo and UTC. Green 58/58 (calendar-feed-dates, calendar-feed-boundary, feed-widgets); with only the sort reverted 3 fail (Chicago, Los Angeles, Tokyo; UTC's order is the API's). |
| Test integrity: the floating-time display on the CALENDAR route had no test, so master's `toLocaleTimeString` line passed | Fixed. Test "gives every calendar design a time written without a zone exactly as written" on `calendarDisplayEvents` in all four zones. |
| Limitation | Manual rows stay first; only live rows are re-sorted. |
