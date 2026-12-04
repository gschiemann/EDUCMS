# Themed weather looks: one live-weather path, no built-in place (2026-11-30)

Branch `claude/weather-looks-live-location`, cut from `origin/master` `2cd91e258`. `apps/web` (widget code and its tests) and, from the second round, three files in `apps/api` (one preset value, one spec, two lines of text). No schema, migration, endpoint, CI, environment or emergency-path change.

Who: Claude Fable 5.2, a workflow subagent in Claude Code on the web (author, both rounds). Two independent verifiers reviewed round 1 and refuted it on three points; round 2 answers them (see Review). Not yet reviewed by a second vendor.

## Situation

A themed weather look with no location set showed live weather for a city written into the code, and seven looks also saved that city's name into a new zone. A school that had not set a location saw another place's temperature as its own. The Newsroom look did the same for its local column with a built-in ZIP.

Separately, 20 themed looks fetched the weather once and never refreshed, only honoured one of the three spellings of the Celsius setting (`celsius`; the settings panel also writes `metric`), ignored the override fields the settings panel promises, and showed `--° Loading…` permanently after one failed request (two of them rendered nothing at all, or a placeholder sun).

## What changed

1. **Every themed weather look reads `useLiveWeather`** (`apps/web/src/components/widgets/use-live-weather.ts`) instead of fetching for itself. 20 looks under `apps/web/src/components/widgets/themes/` (achievement-hall, art-studio, bulletin-board, campus-quad, field-day, gym-pe, jumbotron-pro, locker-hallway, morning-news, news-studio-pro, rainbow-ribbon, scorebug, scrapbook, senior-countdown, spirit-rally, stem-lab, storybook, sunshine-academy, track-day, varsity-athletic) and the Sunny Meadow look inside `WidgetRenderer.tsx`. They now get the hook's 15-minute refresh, °C/°F for `metric` / `celsius` / `c`, the override fields, the one-hour hold on a failed refresh, and the dash.
2. **No literal place anywhere in a weather look.** The `|| 'Springfield'` fallbacks are gone, the three hook-based looks that labelled their builder sample with that city (bus-loop, final-chance, modern-2026) no longer do, and the seven registered looks that seeded `location: 'Springfield'` into a new zone (`variants-register.ts`) seed none.
3. **Empty state.** With no reading on a real screen a look shows `—`, no number, no place name, and no condition art (the art states a condition). In the builder the look keeps the sample the other looks already use (72°F, or 22°C when the zone is metric), stamped SAMPLE, with no place name. The existing `CurrentWeatherBoundary` strip under every weather zone is unchanged and still reads "Set a weather location" / "Weather forecast unavailable".
4. **Newsroom local column.** No built-in ZIP in the widget, its registered defaults, or the settings field. With no place there is no local request and no place in the masthead (it reads "Newsroom"); national and international carry on. The captured-preview path is unchanged.
5. **Hook additions** (additive): `code` (the WMO code behind the shown condition), `wind` (mph, live), and the builder sample follows the units setting. The Scorebug look now shows the live wind instead of `WIND -- MPH` (the field it used to read is not in the API reply).
6. **Tests** (new, `apps/web/src/components/widgets/__tests__/`):
   - `themed-weather-looks.test.tsx` — each of the 21 looks: no location, a location, both metric spellings, a failed request, the 15-minute refresh, the builder sample.
   - `weather-no-built-in-place.test.ts` — source check: fails when a literal place default returns to a weather look, a weather default config, or the Newsroom field, and when a themed look calls `fetchWeather` itself. The detector is tested against known-bad and known-good lines.
   - `themed-weather-request-count.test.tsx` — the real `fetchWeather` against a counted `fetch`.
   - `newsroom-local-place.test.tsx` — the local column with and without a place.

7. **Round 2: the animated lobby preset.** `apps/api/src/templates/system-presets.ts`: the portrait animated-welcome preset (`preset-lobby-animated-rainbow-portrait`) shipped a town in `weatherLocation`, which every board made from it copied; that scene draws current weather on a screen. It now ships the field empty, as the landscape version already did. New spec `apps/api/src/templates/preset-weather-place.spec.ts` walks every zone of every preset and fails on a place (text or number) under `weatherLocation`, `newsLocation`, `zipCode`, `zip`, `postalCode`, `lat`/`lon`/`lng`/`latitude`/`longitude` anywhere in the config, and under `location`/`city` on a zone that draws current weather. It runs in the API jest job, which is one of the required checks.
8. **Round 2: a look shows a reading as soon as any request for its place brings one in.** `weather-api.ts` gained `onWeatherReading(place, units, listener)`; `fetchWeather` tells the listeners when a new reading lands in the cache; `useLiveWeather` listens. No request is added. Two effects: a look whose first request failed shows the reading the strip's one-minute retry gets (before, it stayed on the dash until its own next 15-minute tick); and on a screen the look moves forward every 15 minutes with the strip's request (before, it ran one cycle behind; see "How often the reading moves").
9. **Round 2: the recurrence checks were rebuilt** (they missed the natural forms; see Review):
   - `weather-no-built-in-place.test.ts`: the source detector now recognises a place-like name by its words (`locationName`, `weatherLocation`, `DEFAULT_CITY`, `townName`, `zipCode`, `config['location']`), reads through `?.trim()`, `.trim()`, `|| ''` and brackets to the default, and treats a number under a ZIP or coordinate name as a place. 20 known-bad and 15 known-good lines pin it. The registry check flags any place-like key in a weather look's defaults, text or number.
   - `themed-weather-looks.test.tsx`: a place check that names no banned city, for **every registered weather look** (34, read from the registry, on both surfaces, through the component the registry hands out). Each look is drawn with no location and again with a made-up location whose request fails; with the made-up name removed, the first drawing may hold no word the second does not, apart from a short list of generic words ("set", "location", "local", "weather", ...). Also new: the coverage test compares the registry's ids against the lists in the file, so a newly registered look fails until it is tested; a typed temperature beats a live reading (per look and in the hook); Sunny Meadow prints °C on a metric zone; Scorebug prints the live wind.
   - `themed-weather-request-count.test.tsx`: the counted request now takes 300 ms to answer, and the test asserts the real cadence, with and without the strip, and the recovery after a failed first request.
10. **Round 2: text the Concierge is given.** `apps/api/src/ai/venueos-capability-map.ts` told the model that a weather widget with no location shows a placeholder city. It now says the widget shows a dash and no weather (and a code comment in `ai.service.ts` says the same).

Not changed, and why:
- **Tenant or school address as a default.** No address reaches a widget: the manifest and `WidgetPreview` carry none. Defaulting from it needs new plumbing, which this item excludes.
- **`EXTERNAL_HTML` boards** under `apps/web/public/templates`: none is a live weather look and none was edited, so no injector, poster or `POSTER_VERSION` change. **24 boards are left as they are and named here** because they carry a `weather.*` text field holding a reading the board's designer typed (for example `☀ 72°`, `68° · Clear`, `76`): `hs/broadcast.html`; `school/campus-pulse/01-campus-magazine.html` to `06-aurora-fold.html` (6); `school/elem-news-storybook.html`; `school/elem-schedule-v1.html` to `-v3.html` (3); `signage/corporate/11-corporate-signal.html`, `12-signal-ribbon.html`; `signage/hospitality/01-lobby-welcome-flagship.html`, `02-concierge-board.html`, `03-events-board.html`, `04-pool-spa-day.html`, `lobby-v1-arrival-atelier-{landscape,portrait}.html`, `lobby-v2-resort-current-{landscape,portrait}.html`, `lobby-v3-grand-grid-{landscape,portrait}.html`; `signage/retail/02-storefront-aperture.html`. They name no city and make no weather request; a screen shows the typed reading as text until someone edits it. Found with `grep -rlE 'data-field="[^"]*weather[^"]*"' --include=*.html apps/web/public/templates`. See Owner decisions.
- **`weather-api.ts`**, the v2 weather pack, `CurrentWeatherBoundary`, `ForecastWeatherWidget`: already on a refreshing, no-default path. The v2 pack prints generic words ("CAMPUS", "Local") where a place name goes; those name no place and stay.
- **`AIR_SAMPLE_LOCATION`** in `v2/LiveDataWidgets.tsx` (air quality, not weather): a builder-only stamped sample, already kept off real screens by `live-data-real-screen.test.tsx`.
- **`NEWSROOM_PUBLISHERS`**: a pick-list of outlets, three of them regional. It is not a default (the default is "automatic variety"), so it stays; named under Owner decisions.

## Evidence

Commands run from `apps/web` unless they name `apps/api`. Heavy ones ran through the machine-wide lock. Numbers are for the branch after round 2.

**The four web test files:** `npx jest src/components/widgets/__tests__/themed-weather-looks.test.tsx src/components/widgets/__tests__/weather-no-built-in-place.test.ts src/components/widgets/__tests__/newsroom-local-place.test.tsx src/components/widgets/__tests__/themed-weather-request-count.test.tsx`

- **Red** (every non-test source change since `origin/master` reverted with `git apply -R`, tests kept): 4 suites failed, **220 failed / 154 passed / 374**, no suite failing to run and no TypeError or ReferenceError.
- **Green** (the same patch re-applied): **374 passed / 374**, 4 suites.
- **Negative control** is that red run: only the fix was reverted and only the fix was put back.

**The API spec:** from `apps/api`, `npx jest src/templates/preset-weather-place.spec.ts` → red against the old preset line **1 failed / 2 passed / 3** (it names `preset-lobby-animated-rainbow-portrait → weatherLocation`), green after **3 / 3**; reverting the preset line alone is red again (it is part of the reverted patch above).

**Round 2, the listener alone** (only `weather-api.ts` and `use-live-weather.ts` round-2 changes reverted): `themed-weather-request-count.test.tsx` → **2 failed / 3 passed / 5** ("on a screen the look shows a new reading every 15 minutes" and "a look whose first request failed shows the reading the strip brings in"); re-applied → 5 / 5.

**Mutations rerun in round 2** (each one change to source, the four files plus `live-data-real-screen.test.tsx`, 436 tests; every one is now caught):

| Mutation | Failed tests |
|---|---|
| Sunshine look: `live.locationName \|\| '<a city>'` | 3 |
| Bus Board look: `config.location?.trim() \|\| '<a city>'` | 3 |
| Bus Board look: the same fallback built so no source pattern can see it | 2 |
| Sunny Meadow: unit fixed at °F | 1 |
| Scorebug: live wind dropped | 1 |
| Coordinates seeded into a look's defaults | 1 |
| Hook: live reading wins over a typed temperature | 22 |

**Wider suites:** `npx jest src/components/widgets src/components/template-builder src/components/apps --maxWorkers=2` → 152 suites, **2445 passed**. From `apps/api`: `npx jest src/templates src/ai/signage-concierge.spec.ts --maxWorkers=2` → 41 suites, **477 passed** (after building `packages/signage-design`, which those suites import).

**WebKit (2272)**, through the dev-only widget lab (`/dev/widget-lab?...&surface=player`) on `next dev` at port 3231, the weather route fulfilled by the script (scratch, not committed). Four looks (Storybook, Scorebug, Sunshine Academy, Sunny Meadow) × no location, a location, metric, a failed request; plus, on Storybook and Sunshine Academy, a first request that fails and a later one that succeeds: **42 checks**.
- final code: **42/42**. No location → `—`, 0 requests, strip "Set a weather location". Location → `48°`, 1 request, `units=imperial`. Metric → `9°`, 1 request, `units=metric`. Failed (503) → `—`, strip "Weather forecast unavailable", no "Loading". Recovery → the dash while both requests had failed, then `48°` 65 seconds after load when the strip's retry succeeded, 3 requests.
- the round-2 listener reverted: **40/42**; the two recovery checks fail (the look still shows `—` at 90 seconds under a strip that credits the forecast).
- round 1's control (the whole round-1 fix reverted, 36 checks): 13/36.

**How often the reading moves** (`themed-weather-request-count.test.tsx`, the real `fetchWeather`, a counted `fetch` that answers in 300 ms):
- Looks on their own (no strip), five for one place: 1 request at mount, **still 1 at 15 minutes, 2 at 30 minutes**, 3 at 60. The look asks every 15 minutes, but the shared cache also lasts 15 minutes, so every second ask is answered from the cache: a look alone gets a new reading every 30 minutes. Round 1 claimed "one per 15-minute refresh (3 after 30 minutes)"; that held only because the test's request answered in zero time. It was wrong.
- On a screen (the look inside the source-credit strip, which is how every current-weather zone is drawn): 1 request at mount, shared; the strip asks again just after 15 minutes and **the look shows that reading at once**; 3 requests in a little over 30 minutes. So on the glass the reading moves every 15 minutes for one request per place per 15 minutes. Before the round-2 listener the look showed each reading one cycle late.
- No place: 0 requests in an hour. Metric: 1 request carrying `units=metric`.
- A failed request is made twice (the look, then the strip 600 ms later) and then once a minute by the strip until one succeeds. That retry rate is the strip's and is unchanged.

**Request budget:** `node apps/web/tools/check-request-budget.cjs` → OK, totals and timer baselines unchanged (44 / 8). **That check does not look at widget code**: `request-budget.json` lists no widget call and its timer baselines cover only `apps/web/src/app/player` and `apps/web/src/components/player`. So it says nothing about this change. The claim that requests do not grow rests on the two things above: one cached reading and one in-flight request per place and units in `fetchWeather`, and the strip's existing 15-minute request for the same place and units. Twenty looks did move from one request per mount to asking every 15 minutes; on a screen those asks are answered from the cache the strip keeps fresh.

**Gates:** `npx tsc --noEmit -p tsconfig.json` in `apps/web` exit 0 and in `apps/api` (`-p tsconfig.build.json`) exit 0 · `node apps/web/tools/check-inset-serialization.cjs` clean · no `inset`, no flex `gap` added · `node apps/web/tools/check-i18n-parity.cjs` OK (no new user-facing string) · `node apps/api/tools/check-tenant-isolation.cjs`, `generate-env-docs.cjs --check`, `check-env-declared.cjs` all pass (no query or variable was added) · `node scripts/check-rulebook.cjs` PASS · ESLint on the new API spec and on the lines added to `weather-api.ts`: clean · the pre-commit hook ran on each commit.

## Investigation 1: why the product failed

Each themed look was written as a copy of the last one, with its own `useEffect(() => fetchWeather(location, isCelsius).then(setWeather))`. The copy carried three decisions that were reasonable for a picker thumbnail and wrong on a wall: a fallback city so the tile is never blank, a single fetch, and "Loading…" as the only non-data state. `useLiveWeather` was added later to fix exactly this, and nine looks moved to it; the other twenty-one kept the copy. Seven registrations then wrote the fallback city into the zone config as well, which turned a display default into saved data. The Newsroom look took a built-in ZIP as its default the same way.

## Investigation 2: why our system let it ship

- The rule "a real screen never shows the sample" was enforced by a test that listed four themed looks by name (`live-data-real-screen.test.tsx`). A look not on the list was not checked, and nothing failed when a new look skipped the hook. The new source check covers every file in `themes/` and every registered weather look by iteration, not by list.
- No jest test rendered these looks at all: most use `FitText`, which needs `ResizeObserver`, absent in jsdom, so a direct render throws. The new tests stub it.
- A preset is data in `apps/api`, and the web checks never read it. The only preset check of this kind was for countdown dates. The new API spec covers every preset list.
- Round 1's own recurrence check repeated the mistake it described: a pattern that matched the old spelling of the fallback and a hand-written list of looks. A verifier's mutations walked past both. The checks now compare behaviour (what the look prints with and without a place) and read the registry.
- Round 1's request-count test answered in zero time, which hid how the timer and the cache line up. A test double that is faster than the real thing can prove a cadence that never happens.
- A fallback city is live data from a real place, so it passes every "is there a number on the tile" check, the legibility measurer included. Only a check for the *request* (none without a place) catches it; that is now asserted per look.

## Risk

- **A look whose zone has no location now shows `—` on the wall** where it showed another city's weather. That is the intent, and operators see "Set a weather location" under it, but it is a visible change on any screen that relied on the fallback.
- **Override precedence changed for these 21 looks**: a typed override (temp, high, low, condition) now wins over live, as the settings panel says and as the other looks behave. Before, live won. A zone with a stale typed temperature will show it.
- **Location label**: looks that print the place now print the resolved name from the weather reply ("Erie, PA") when there is one, else what was typed.
- **Sunny Meadow** no longer prints "Checking the sky..." / "Location not found"; it shows the dash, and the strip below says which case it is.
- **Newsroom**: a zone that never had `newsLocation` saved (it relied on the built-in ZIP) loses its local column until a place is set. Zones created from the picker have the old ZIP saved in their config and are unchanged; see Owner decisions.
- **The preset change reaches the database at the next deploy.** `ensure-system-presets.ts` syncs the `defaultConfig` of single-zone system presets at boot, so the system row for `preset-lobby-animated-rainbow-portrait` gets the empty `weatherLocation` (one zone row, the existing mechanism, idempotent). Boards customers already made from the preset are separate rows and keep the town; see Owner decisions.
- **The listener** hands every reading that lands in the cache to the looks showing that place. A listener that throws is caught so the others still get the reading. A look unmounting removes its listener.
- **Newsroom prompt:** with coverage set to Local only and no place, a screen reads "Choose coverage", which is the wrong prompt (coverage was chosen; the place is missing), and in the builder the Local column is simply absent. Not changed: the right fix is a new line of copy in three languages. Named under Owner decisions.
- Layout: the condition art is absent with no reading, so those looks are emptier. Checked in WebKit for four looks, not all 21.

## Rollback

Revert the commit. No data, schema or config migration; nothing to undo on screens beyond the next page load.

## Unverified

- **Not pushed, no CI run, not on master, not deployed.** Author-side evidence plus one round of independent verification.
- **Zones already saved with a built-in place** still ask for it: the seven looks' seeded city, Newsroom zones holding the old ZIP, and boards already made from the animated portrait preset. Only new zones and new boards are fixed. See Owner decisions.
- **A look with no strip** (anywhere a themed look is drawn outside `CurrentWeatherBoundary`) gets a new reading every 30 minutes, not 15. Measured, not fixed: changing it means changing the cache window or the timer, which is request timing.
- **The guard's reach in CI:** the web tests here, the recurrence check included, run in the `Web Jest (unit)` job of `deploy-reliability.yml`, which is not one of the nine required checks. A returning built-in place in web code reports red but does not block a merge. The API preset spec runs in the required `Build, Lint & Test` job and does block.
- **Chromium 83 (Taurus) and the APK WebView**: not run. The change adds no `inset`, no flex `gap` and no new CSS.
- **Chromium** was not run; the browser proof is WebKit only, against `next dev` and the dev-only widget lab on a player surface, not a production build of `/player`. No e2e spec was committed.
- **In a browser:** round 1 proved four looks, the verifier five others (news-studio-pro, jumbotron-pro, field-day, gym-pe, morning-news); the remaining twelve are proved in jest only.
- **The animated welcome scene itself** was not opened in a browser after the preset change; the landscape preset already ships the same empty value.
- Lint: the touched theme files carry many existing lint errors; only the new API spec and the added lines of `weather-api.ts` were checked clean.

## Owner decisions

1. **Saved zones that still hold a built-in place** (one decision, three cases): the seven looks' seeded city; Newsroom zones holding the old ZIP; boards already made from `preset-lobby-animated-rainbow-portrait`, which hold its town. Options: leave them; or treat the exact old value as "not set" on real screens; or a one-time data cleanup. Recommendation: the second, as a follow-up with its own test. The code already does exactly this elsewhere: `ownLabel()` and `isSeededAirReading()` in `apps/web/src/components/widgets/v2/_shared/live-data-truth.tsx` / `v2/LiveDataWidgets.tsx`, and `isPlaceholder()` in `apps/web/src/components/widgets/hs/useHsLiveWeather.ts`. The cost: a school really in a town of that name must retype it with a state. It needs your go because it changes what saved boards show.
2. **Default from the school's address.** Needs the address (or a place string) carried to the screen in the manifest; a separate device-facing change.
3. **Newsroom outlet pick-list** names three regional outlets from one metro area. Keep, or national outlets only.
4. **A look with no strip refreshes every 30 minutes.** Accept (every current-weather zone on a screen has the strip), or shorten the cache window below the timer (a few more requests when two zones for one place mount far apart).
5. **Typed overrides now win over live** on these 21 looks, as the settings panel says. Confirm that is wanted for zones holding an old typed temperature.
6. **Should widget data polls be in the request budget?** Today `request-budget.json` and its check cover the player's own calls only, so a widget poll made faster by mistake would not be caught there.
7. **24 `EXTERNAL_HTML` boards show a typed weather reading** as text (listed under "Not changed"). Leave as authored sample copy, blank the field in the boards, or wire it to live data: each is a board edit under `apps/web/public/templates/CLAUDE.md` (injectors, editability check, posters, `POSTER_VERSION`).
8. **Newsroom "Local only" with no place** shows "Choose coverage". Approve a new line of copy (en + es + zh) that names the missing place.

## Review

Round 1 was checked by two independent verifiers (product / UX, and test integrity). Both refuted it. Every finding and what was done:

| # | Finding | Disposition |
|---|---|---|
| P1 (must) | A system preset still wrote a town into the animated portrait welcome scene, which draws current weather; the recurrence check never read `apps/api`. | **Fixed.** The preset ships the field empty. New API spec over every preset, red on the old line (1 failed / 3), green after. Existing boards made from the preset are named under Unverified and Owner decision 1; the boot sync of the system row is under Risk. |
| T1 (must) | The recurrence check missed the natural forms of a fallback (10 of 10), and the "no place" tests asserted nothing about place text; two mutations survived. | **Fixed.** Detector rebuilt and pinned with 20 bad and 15 good lines, including all the forms reported. Behavioural place check for all 34 registered weather looks on both surfaces, with no list of banned names. Both mutations, and a third that no source pattern can see, now fail (3, 3, 2 tests). |
| T2 (must) | The request-count test passed only because its request answered in zero time; the claimed 15-minute refresh did not happen. | **Fixed, and the claim corrected.** The request takes 300 ms; the test asserts 1 / 1 / 2 for looks on their own. The cadence is stated as fact above. In addition the hook now shows a reading as soon as the strip's request lands, so on a screen the look does move every 15 minutes; proved red (2 failed / 5) then green. The no-strip case is Owner decision 4. |
| P-s1 | After a failed first request the look stayed blank up to 15 minutes under a strip crediting the forecast. | **Fixed** by the listener (item 8). jest red/green and WebKit 40/42 → 42/42. |
| P-s2 | Saved zones still hold the old defaults; cite the existing precedent. | **Named.** Owner decision 1 cites the three helpers. Not changed. |
| P-s3 | Newsroom shows "Choose coverage" when the place is what is missing. | **Named** under Risk and Owner decision 8. Not changed (new copy in three languages). |
| P-s4 | The Concierge's capability map described the old placeholder city. | **Fixed** (item 10). `signage-concierge.spec.ts` passes. |
| P-s5 | Name the `EXTERNAL_HTML` boards left unchanged. | **Done**: 24 boards listed under "Not changed", Owner decision 7. |
| P-s6 | Say plainly what the request budget does and does not cover; record that a failed request is made twice. | **Done** in Evidence. |
| P-s7 / T-s7 | The Review section was empty. | **Done** (this table). |
| T-s1 | The request-budget check is blind to widget code. | **Stated** in Evidence; Owner decision 6. |
| T-s2 | The web tests run only in a job that is not required. | **Stated** under Unverified. The preset spec is in a required job. No workflow file was changed. |
| T-s3 | The coverage test only measured its own list. | **Fixed.** It compares the registry's ids with the lists in the file. |
| T-s4 | No test for the Sunny Meadow °C label, Scorebug wind, or typed-over-live. | **Fixed.** Three tests added; the three mutations now fail (1, 1, 22). |
| T-s5 | The registry seeded-place check covered five key names and no numbers. | **Fixed.** Any place-like key, text or number; the coordinate mutation fails. |
| T-s6 | The scratch browser proof checks "no place" by one city's name. | **Not changed** (scratch, not committed). If it becomes an e2e spec it should use the made-up-place comparison from the jest check. |

No second-vendor review has happened yet.

### Round 2 must-fix items, fixed by the Lead (2026-12-02)

| Finding | Disposition |
|---|---|
| No test kept a reading with its own place and units (mutations M06: every watcher gets every reading; M07: both unit settings get one reading) | Fixed. New `themed-weather-reading-isolation.test.tsx`: a look for place B (whose request fails) keeps the dash and no digit after place A's reading lands; a metric look never shows the imperial number. Under M06 both fail. |
| The place check compared printed words only, so a look that requested a built-in place without printing its name passed (M08, M09) | Fixed. Each registered look, drawn with no place, must make no weather request (`fetchWeather` not called) and no `/feeds/forecast?location=…` request (the multi-day outlook's own path). M08 (a `Springfield` fallback in the diner chalkboard) now fails both the player and the builder case. Investigation 2's claim now covers all registered looks. |

Green: 247/247 (`themed-weather-reading-isolation`, `themed-weather-looks`).
