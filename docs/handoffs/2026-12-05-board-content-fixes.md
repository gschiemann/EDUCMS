# Board and preset content fixes: blank widget presets, clock-relative copy, restaurant names, live-source labels

**Status.** Branch `claude/board-content-fixes`, cut from `origin/master` `3448fcdf1`. Four commits, one per item, plus this handoff. Not pushed, no pull request. Model: Claude Opus 5.5 (Claude Code). Nothing here touches the emergency path, auth, billing or the schema. Corporate/10 "Emergency info" is a static information board; only its decorative "Live" pill was removed.

| Commit | Item | Outcome |
|---|---|---|
| `3d64a5653` | Widget-built restaurant / retail presets render near-blank | Retired 15 presets from the gallery (archived, reversible) |
| `73561cf8d` | Time-of-day copy beside a live clock | Default copy made neutral on 16 boards |
| `7dc26c13d` | Restaurant names lead with trade jargon | Renamed; ids unchanged |
| `ed8d64ff9` | "Live" / "Property PMS" labels on boards with no feed | Labels removed or reworded; gallery descriptions mark sample data |

## 1. Widget-built restaurant and retail presets (`3d64a5653`)

**Cause.** Fourteen `qsr-*` presets in `restaurant-presets.ts` and `retail-holiday-seasonal` in `retail-presets.ts` are built from `RESTAURANT_*` / `RETAIL_*` widgets on a 3840×2160 canvas. Those widgets size type with pixel ceilings (`MenuBoardWidget` item name `clamp(13px, 2.2cqh, 26px)`, price 28px, `SpecialsCalloutWidget` 12–22px), about 1% of the canvas height, far under the 60px body / 50px support floor in `FLAGSHIP-TEMPLATE-STANDARDS.md`. The menu zones are `posSync: true` with no sample `items`, so a tenant without a POS opens two "Add your first menu item" panels; the callouts fall back to the widget default "Smash Burger Combo $5.99".

**Change.** The 15 ids join `SUPERSEDED_PRESET_IDS` in `apps/api/src/templates/ensure-system-presets.ts`. The boot pass archives them (not deleted; existing tenant copies keep working; delete a line to restore one). The QSR starter board moves from `qsr-modern-burger` to `preset-sig-qsr-12` / `preset-sig-qsr-15` (Drive-Thru Lane One / Counter The Pass); RESTAURANT keeps `preset-sig-menus-pos-01` with `preset-sig-menus-pos-06` as its fallback (`apps/api/src/onboarding/starter-board.service.ts`).

**Proof.** `apps/api/src/templates/widget-built-preset-retirement.spec.ts` lists every preset whose canvas long side is ≥ 3840 and which uses a `RESTAURANT_*` / `RETAIL_*` widget, and fails if any is still offered. Before the change it failed with exactly these 15 ids; after, it passes. `starter-board.service.spec.ts` (every starter candidate offerable) passes. **Render proof is limited:** I did not render the gallery after the change (it is served from the database, which this session does not have). The broken state was already on screenshots taken outside the repository; the structural test is the evidence for the fix.

**Owner decisions.**
- `retail-holiday-seasonal` was the only Seasonal retail board. Retiring it leaves retail with no Seasonal board until an HTML successor exists. Restore it by deleting its line if a weak board is preferred to none.
- `qsr-bakery-patisserie`, `qsr-sports-bar-grill`, `qsr-food-truck`, `qsr-wait-time-display` and `qsr-live-pos-menu` have no direct HTML successor.
- The longer fix (scale widget type to the canvas, give the presets sample rows, set `itemName` / `price` on the 15 `RESTAURANT_SPECIALS_CALLOUT` zones or omit the item row when blank) is not done. It changes widgets shipped to Taurus screens, so it needs its own change and render check.
- Bar and gym widget-built presets were not rendered and not touched. They use different widgets (`BAR_*`, `FITNESS_*`), so the same problem is unproven there.

## 2. Time-of-day copy beside a live clock (`73561cf8d`)

Default copy changed so it holds at any hour; operators can still type anything:

| Board | Was | Now |
|---|---|---|
| `hospitality/lobby-v1-arrival-atelier-*`, `lobby-v2-resort-current-*` | "Tuesday · …", "Good evening" / "Good afternoon" | "Today · …", "Welcome" |
| `hospitality/lobby-v3-grand-grid-*` | "Tuesday · Live Operations" / "Tuesday · Live" | "Today at the Grand" / "Today" |
| `hospitality/01-lobby-welcome-flagship` | "Good evening.", "In residence · Golden hour", spa badge "Open now" | "Glad you're here.", "In residence · The Marlowe", "Daily" |
| `worship/service-v1-now-next` (landscape + portrait) | "NOW · 33 MIN REMAIN", "STARTED 9:00", bar 58% filled | "FIRST · EVERY SUNDAY", "STARTS 9:00", full timeline bar |
| `worship/lobby-v1-foyer-edit`, `lobby-v2-campus-line` | "WORSHIP IS HAPPENING NOW", "11:00 AM · 1H 18M", "WORSHIP IN PROGRESS" | "SUNDAY WORSHIP", "11:00 AM · SUNDAYS", "SUNDAY WORSHIP" |
| `retail/02-storefront-aperture` | "OPEN", "Open now" | "SHOP", "Regular hours" |
| `retail/01-storefront-gallery-threshold` | "Open now" | "Regular hours" |
| `school/elem-schedule-v1..v3`, `hs/broadcast` | "Good morning, …", "Tuesday Morning Report" | "Hello, …", "Welcome, Westridge.", "Daily Report" |

The worship preset `preset-sig-worship-04` (+ portrait) is renamed "Service Times — Sunday Sequence" (was "Now / Next / Later"). Copy the boards already compute from the clock (the hospitality flagship's "● Now / Up next") is untouched. I chose neutral copy over clock-driven copy: driving a field from the clock would overwrite operator text unless the shim's pin logic is extended to that field, which is a shim change.

Guard: `apps/web/src/components/widgets/__tests__/board-clock-relative-copy.test.ts` scans every board that has a live clock field and fails on default `data-field` text naming a time of day ("Good morning/afternoon/evening", "min remain", "happening now", "worship in progress"). It was red on the four K-12 boards before they were changed.

## 3. Restaurant template names (`7dc26c13d`)

`apps/api/src/templates/system-presets.ts` and the builder picker `apps/web/src/components/widgets/signage-templates.ts`: "QSR · Drive-Thru — Lane One" → "Drive-Thru Menu — Lane One"; likewise Counter Menu, Coffee Menu, Pizza Menu (+ portraits); "QSR · LTO Promo" → "Limited-Time Offer"; "Beverages" → "Drinks Menu"; "Mobile Pickup" → "Mobile Order Pickup"; "Rewards" → "Rewards Program"; "Hours" → "Hours & Location"; "Menu · Menu" → "Menu · Full Menu"; "Menu · POS 86 Board" → "Menu · Sold-Out Items". Picker groups: "QSR" → "Quick-Service Restaurants", "Menus & POS" → "Restaurant Menus". Ids unchanged. The boot pass patches a system row's name from source.

The boot dedup archives ACTIVE system rows that share a name (case-insensitive), so every new name was checked against all 537 presets: the old drive-thru flagship would have collided with the retired `qsr-drive-thru-menu` and is "Drive-Thru Menu — Flagship". (One pre-existing duplicate remains, unrelated: "📌 Bulletin Board · Hallway".)

Not done: the restaurant gallery still has one "Menus" category tab; mapping presets to Specials & promos / Order pickup / Hours & info is a category change, not a rename. Preset names are not localized (es / zh); that is pre-existing for every preset.

## 4. Live-source labels and sample data (`ed8d64ff9`)

No board reads a feed: `inject-shim-v2.cjs` never reads `data-source` / `data-feed`. Changes:

- Removed the pulsing "Live" pill from `qsr/03-order-ready`, `qsr/07-mobile-pickup`, `qsr/01-drive-thru-flagship` and `qsr/02-counter-menu` ("Live · synced w/ kitchen"), `corporate/07-cafeteria`, `corporate/10-emergency-info`, `gym/01-floor-board-flagship` (its header keeps a spacer so the clock stays right).
- Hotel lobbies: "Property PMS" → "Updated by staff" (`arrival.source`, now editable); "Auto schedule" → "Today's plan" and "Event system sync" → "Updated by staff" (`events.source`, editable except the portrait's two-line form); "Live property day" → "Property day"; "Live directory" → "Event directory".
- Wayfinding `retail/06..08`: "Route clear · Live" → "Route clear"; "Live route" → "Your route". Gym tag "Floor board · live" → "· today".
- `qsr/03` rating "4.8 /5 · 142 reviews" was untagged; now `kpi.rating` + `kpi.ratingNote`.
- Gallery descriptions for qsr-03, qsr-07, menus-pos-10, healthcare-01, healthcare-08, veterinary-01, clinic-01, office-01 and hospitality-11/12/13 (+ portraits) now say the numbers and names are sample text and the board does not connect to a POS, queue, appointment, pharmacy, calendar or property system.

Guard: `apps/web/src/components/widgets/__tests__/board-live-source-labels.test.ts` (red on 15 boards before, green after).

**Owner decisions (not done).**
- Whether queue / now-serving / pickup / PMS boards stay in the catalogue at all with invented operations data (qsr-03, qsr-07, menus-pos-10, healthcare-01/08, clinic-01, veterinary-01, hospitality-11/12/13), or are quarantined until a real feed exists.
- `gym/01-floor-board-flagship` still shows "GYM CAPACITY NOW 62%" and a class marked "NOW · IN SESSION" as static sample text beside a live clock.
- Kiosks (`kiosk/qsr-pickup`, `vet`, `clinic`) say "Live · updates automatically"; `office` "Live availability"; `gym` "Live club occupancy". I did not establish whether the kiosk engine has a real source, so they are untouched.
- `data-source` / `data-feed` attributes remain in the HTML as inert metadata.
- A builder Review-tab warning for unedited sample values, and an editability check that fails on visible text outside `data-field`.

## Gates run (this worktree)

- `node apps/web/tools/check-board-editability.cjs`: 332 boards click-editable.
- `node apps/api/scripts/build-designer-exemplars.cjs --check`: up to date (regenerated in commit 2).
- `node apps/web/tools/check-poster-freshness.cjs`: 26 boards changed, every poster updated.
- Jest: `apps/api` `src/templates` + `src/onboarding` (530 passed); `apps/web` `src/components/widgets/__tests__` (1,521 passed before the two new guards; the new guards pass).
- `check-rulebook`, `check-i18n-parity`, `mobile-perf-guard`, `check-tenant-isolation`: pass.
- API `tsc -p tsconfig.build.json --noEmit` and web `tsc --noEmit`: pass (after building `@cms/api-types`, `@cms/signage-design` and `@cms/scoreboard-cts` in the fresh worktree).
- Not run: CI, Playwright click-to-edit specs, WebKit, any live screen. Gallery behaviour after the boot pass archives the 15 presets is **unverified** until a deploy.

## Notes for the next agent

- **132 signage boards and all 71 `school/` + `hs/` boards on master still carry `EDUCMS-SHIM-V15`.** Running `inject-shim-v2.cjs` on a subdirectory upgrades them all to V16. I kept the upgrade only on the boards I edited and reverted the rest; a full V15 → V16 sweep (with posters) is a separate change.
- `inject-media-controls.cjs` rebuilt here produces different minified identifiers on all 376 boards (a different local esbuild), with no functional change. Not committed.
- Posters were captured through the session's HTTPS proxy (Google Fonts) with a wrapper that only adds `proxy` and `ignoreHTTPSErrors` to the Chromium launch, using `apps/web/scripts/regen-posters.cjs` unchanged, against `python3 -m http.server` serving `apps/web/public`.
