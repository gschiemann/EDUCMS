# Themed weather looks: one live-weather path, no built-in place (2026-11-30)

Branch `claude/weather-looks-live-location`, cut from `origin/master` `2cd91e258`. Web only (`apps/web`): widget code and its tests. No schema, API, CI, environment or emergency-path change.

Who: Claude Fable 5.2, a workflow subagent in Claude Code on the web (author). Not yet reviewed by a second vendor; see Review.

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

Not changed, and why:
- **Tenant or school address as a default.** No address reaches a widget: the manifest and `WidgetPreview` carry none. Defaulting from it needs new plumbing, which this item excludes.
- **`EXTERNAL_HTML` boards** under `apps/web/public/templates`: none is a weather look touched here; none edited, so no injector, poster or `POSTER_VERSION` change.
- **`weather-api.ts`**, the v2 weather pack, `CurrentWeatherBoundary`, `ForecastWeatherWidget`: already on a refreshing, no-default path. The v2 pack prints generic words ("CAMPUS", "Local") where a place name goes; those name no place and stay.
- **`AIR_SAMPLE_LOCATION`** in `v2/LiveDataWidgets.tsx` (air quality, not weather): a builder-only stamped sample, already kept off real screens by `live-data-real-screen.test.tsx`.
- **`NEWSROOM_PUBLISHERS`**: a pick-list of outlets, three of them regional. It is not a default (the default is "automatic variety"), so it stays; named under Owner decisions.

## Evidence

All commands from `apps/web`. Heavy ones ran through the machine-wide lock.

**Red (the fix reverted with `git apply -R`, the four new test files kept):**
`npx jest src/components/widgets/__tests__/themed-weather-looks.test.tsx src/components/widgets/__tests__/weather-no-built-in-place.test.ts src/components/widgets/__tests__/newsroom-local-place.test.tsx src/components/widgets/__tests__/themed-weather-request-count.test.tsx`
→ 4 suites failed, **176 failed / 76 passed / 252**, every failure an assertion (0 runtime errors). By reason: 23 theme files name a default place; 20 call `fetchWeather` themselves; 21 looks ask for a place with none set; 21 ignore `metric`; 20 never refresh; 20 show Loading after a failed request; 19 draw condition art with no reading; plus the Newsroom, registry, WidgetRenderer and hook cases.

**Green (the fix applied):** the same command → **252 passed / 252**, 4 suites.

**Negative control:** the red run above *is* the control — only the fix was reverted (tracked files), the tests were untouched, and re-applying the same patch returned 252/252.

**Wider suites:** `npx jest src/components/widgets src/components/template-builder src/components/apps --maxWorkers=2` → 152 suites, **2323 passed**.

**WebKit (2272), four looks × four scenarios, 36 checks**, through the dev-only widget lab (`/dev/widget-lab?...&surface=player`) on `next dev` at port 3231, the weather route fulfilled by the test (scratch script, not committed):
- fix applied: **36/36**. No location → `—`, 0 requests. Location → `48°`, 1 request with `units=imperial`. Metric → `9°` (Sunny Meadow `9°C`, `↑ 11°C ↓ 4°C`), 1 request with `units=metric`. Failed request (503) → `—`, no "Loading".
- fix reverted: **13/36**. No location → `48°` with a place label nobody set and 1 request; metric → still `48°`; failed request → `--°Loading…`.
Looks: Storybook, Scorebug, Sunshine Academy, Sunny Meadow.

**Request count** (`themed-weather-request-count.test.tsx`, real `fetchWeather`): five looks for one place → 1 request, then 1 per 15-minute refresh (3 after 30 minutes, not 15); no place → 0 requests in an hour; metric → 1 request carrying `units=metric`.

**Gates:** `npx tsc --noEmit -p tsconfig.json` exit 0 · `node apps/web/tools/check-inset-serialization.cjs` clean (0 confirmed) · the `inset` grep in `apps/web/CLAUDE.md` returns 21, the documented baseline · `node apps/web/tools/check-request-budget.cjs` OK with unchanged totals and timer baselines (44 / 8) · `node apps/web/tools/check-i18n-parity.cjs` OK (7691 keys; this change adds no user-facing string) · `node scripts/check-rulebook.cjs` PASS, no offences · the pre-commit hook ran on the commit and passed.

## Investigation 1: why the product failed

Each themed look was written as a copy of the last one, with its own `useEffect(() => fetchWeather(location, isCelsius).then(setWeather))`. The copy carried three decisions that were reasonable for a picker thumbnail and wrong on a wall: a fallback city so the tile is never blank, a single fetch, and "Loading…" as the only non-data state. `useLiveWeather` was added later to fix exactly this, and nine looks moved to it; the other twenty-one kept the copy. Seven registrations then wrote the fallback city into the zone config as well, which turned a display default into saved data. The Newsroom look took a built-in ZIP as its default the same way.

## Investigation 2: why our system let it ship

- The rule "a real screen never shows the sample" was enforced by a test that listed four themed looks by name (`live-data-real-screen.test.tsx`). A look not on the list was not checked, and nothing failed when a new look skipped the hook. The new source check covers every file in `themes/` and every registered weather look by iteration, not by list.
- No jest test rendered these looks at all: most use `FitText`, which needs `ResizeObserver`, absent in jsdom, so a direct render throws. The new tests stub it.
- A fallback city is live data from a real place, so it passes every "is there a number on the tile" check, the legibility measurer included. Only a check for the *request* (none without a place) catches it; that is now asserted per look.

## Risk

- **A look whose zone has no location now shows `—` on the wall** where it showed another city's weather. That is the intent, and operators see "Set a weather location" under it, but it is a visible change on any screen that relied on the fallback.
- **Override precedence changed for these 21 looks**: a typed override (temp, high, low, condition) now wins over live, as the settings panel says and as the other looks behave. Before, live won. A zone with a stale typed temperature will show it.
- **Location label**: looks that print the place now print the resolved name from the weather reply ("Erie, PA") when there is one, else what was typed.
- **Sunny Meadow** no longer prints "Checking the sky..." / "Location not found"; it shows the dash, and the strip below says which case it is.
- **Newsroom**: a zone that never had `newsLocation` saved (it relied on the built-in ZIP) loses its local column until a place is set. Zones created from the picker have the old ZIP saved in their config and are unchanged; see Owner decisions.
- Layout: the condition art is absent with no reading, so those looks are emptier. Checked in WebKit for four looks, not all 21.

## Rollback

Revert the commit. No data, schema or config migration; nothing to undo on screens beyond the next page load.

## Unverified

- **Not on master, no CI run, not deployed.** Author-side evidence only.
- **Zones already saved with the seeded city.** The seven looks wrote `location: 'Springfield'` into every zone created from them. Those zones still ask for that place: the saved value cannot be told apart from a school that typed it. This change stops new zones being seeded; it does not touch saved boards. See Owner decisions.
- **Refresh age on a real screen.** The look's timer is 15 minutes and the shared cache in `weather-api.ts` also lasts 15 minutes, so a tick that lands just inside the cache window is served the cached reading; a reading on the glass can be up to about 30 minutes old. The jest refresh test uses a mocked `fetchWeather` and fake timers and does not measure this. Not changed here because it would change request timing.
- **Chromium 83 (Taurus) and the APK WebView**: not run. The change adds no `inset`, no flex `gap` and no new CSS feature; the detector and grep are clean.
- **Chromium**: the browser proof ran in WebKit only.
- **17 of the 21 looks** were proved in jest only, not in a browser.
- The WebKit proof ran against `next dev` and the widget lab on a player surface, not a production build of `/player`. No e2e spec was committed.
- Lint: the touched theme files carry many pre-existing lint errors (`any`); the changed lines were not checked against a clean baseline.

## Owner decisions

1. **Saved zones that still hold the seeded city.** Options: leave them (a school in a town of that name keeps working; everyone else keeps the wrong weather until they set a place); or treat the exact seeded value on those seven looks as "not set" on real screens (fixes everyone else, and a school really in that town must retype it with a state); or a one-time data cleanup. Recommendation: the second, as a follow-up with its own test — it needs your go because it changes what saved boards show.
2. **Newsroom zones that hold the old built-in ZIP** in saved config: same question, same options.
3. **Default from the school's address.** Needs the address (or a place string) carried to the screen in the manifest. Worth doing; it is plumbing through a device-facing payload, so it is a separate change.
4. **Newsroom outlet pick-list** names three regional outlets from one metro area. Keep, or replace with national outlets only.
5. **Cache window vs timer** (see Unverified): shorten the cache slightly so a 15-minute tick always refreshes, at the cost of occasional extra requests when two zones for one place are mounted far apart.

## Review

No verifier has reviewed this yet. Findings and their dispositions go here.

| Finding | Disposition |
|---|---|
| (none yet) | |
