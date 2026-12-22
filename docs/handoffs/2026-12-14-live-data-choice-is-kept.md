# Live data: one store, read by every surface

**THE LAST COMMIT CHANGES WHAT A SCREEN DOES — AN OWNER DECISION.** The commit
"a packaged menu board set to Not connected stops asking for the menu" makes a
packaged HTML menu board (`/signage/qsr|menus-pos|bar/…`, not `redesign-*`)
whose zone says `posSync: false` stop polling `GET /api/v1/screens/:id/menu`.
Measured on a mocked screen, both engines, full-screen template and template
slide: **before, 3 menu requests in 35 s; after, 0.** A board with no `posSync`
key, or `posSync: true`, polls exactly as before (the control tests). Who is
affected: only boards an operator explicitly disconnected (the Live data
picker's "Not connected", `PosDriverPicker`'s "none", `PosBoundBoardPanel`'s
unbind). No shipped preset puts `posSync: false` on a packaged board (searched
`apps/api/src`, `apps/web/src`, `apps/web/public/templates` for `posSync: false`;
the one hit, `restaurant-presets.ts`, is a native `RESTAURANT_MENU_BOARD`, which
already honours it). It is one line in `packagedBoardReadsMenu`
(`apps/web/src/lib/live-data/template-live-data.ts`) plus its tests, alone in
the last commit so it can be dropped. If it is dropped: the editor still tells
the truth — a disconnected packaged board then reads back as "POS", because the
screen keeps polling — and three tests fail by design (the builder's "POS → Not
connected" and the two screen "never asks for the menu" tests). No periodic call
is added or made faster by any commit here.

**CUSTOM FEEDS DO NOT REACH PAIRED SCREENS — PROPOSAL FOR THE OWNER, NOT BUILT.**
A ticker set to a custom feed asks `POST /api/v1/data-source/fetch` every 60 s
through `apiFetch`, which sends no device credential (measured: no
`Authorization` header, both engines). The route is `JwtAuthGuard + RbacGuard`
with editor roles only (`apps/api/src/data-source/data-source.controller.ts`),
so on a screen the feed never loads and the ticker shows its own messages. The
picker now says exactly that: "CUSTOM FEED — EDITOR PREVIEW ONLY" and "Shows in
the editor preview; not yet on paired screens" (en/es/zh). The 60-s call is not
in `apps/web/tools/request-budget.json` today (the widget is outside the
scanned player paths); it costs nothing because it fails, but it is a periodic
request per screen per ticker. Proposal: a device-authenticated
`POST /api/v1/screens/:id/data-feed` (tenant from the device credential, the same
`safeFetch` SSRF gate, the same per-tenant limiter and audit row, the response
cached server-side per URL), called through the player's device fetch with a
budget entry. Cost at today's 60-s cadence: **1,440 requests per screen per day
for each ticker on glass** (+7% on the healthy ceiling of 20,448); at a 5-min
floor like the RSS feeds: **288 per screen per day**; two tickers on one feed
should share one request (they do not today: each zone polls).

## What was built (the store chosen: the widgets)

- `apps/web/src/lib/live-data/template-live-data.ts` — the one reader.
  `deriveTemplateLiveData(zones)` gives the game the scoreboard elements read,
  whether any board reads the POS menu, and the feed the tickers are switched to;
  `packagedBoardReadsMenu` is also what `ExternalHtmlWidget` asks before it
  starts its menu poll, and `GAME_STATE_WIDGET_TYPES` is the list the renderer
  wraps in a game provider. So the editor's claim and the screen's requests come
  from the same function.
- `TemplateLiveData.tsx` — Properties → Live data, a view of that reader; every
  choice writes the widgets. CTS asks for a game and writes `gameId` on every
  game-state element (Not connected removes it); with no game it says "NOT
  CONNECTED", never live, and writes nothing (Save stays disabled). POS switches
  `posSync` on every menu board (and the `dataSource` label packaged boards'
  own POS controls read, as `PosDriverPicker` writes it). Custom switches
  `customSync`; address and format are read from and written to the tickers.
- The three meta keys are gone from the store type and default
  (`useBuilderStore.ts`), from `init` and from the save payload
  (`BuilderShell.tsx`). No column, no migration, no API change.
- Per-widget cards (`PropertiesPanel.tsx` `ContentFields`): a scoreboard
  element's CTS card follows that element's own game binding (the old one-click
  "Connect CTS" set the unsaved template key; it is now the "Bind to game"
  picker in place); the POS and Custom cards follow the reader; "Connect POS" /
  "Connect feed" write only the widget. The custom card says "EDITOR PREVIEW
  ONLY". Touched strings in en/es/zh under `builderLiveData`.
- Old templates (widget settings only) open showing the truth with no data
  migration: the reader never looked anywhere else (unit test and the browser
  test "a template whose ticker carries a feed… opens showing that feed").

## Sibling surfaces (every other reader or writer of the template-level choice)

Search: `grep -rnE "meta\.(dataSource|dataUrl|dataFormat)|meta\?\.(dataSource|dataUrl|dataFormat)|\(template as any\)\.data(Source|Url|Format)|templateDataSource|setTemplateMeta|setMeta\(\{ ?data(Source|Url|Format)" apps/web/src apps/api/src packages`
— on master 5dd06e9: 32 hits (`BuilderShell.tsx` 6, `PropertiesPanel.tsx` 24, two
doc comments; the store type in `useBuilderStore.ts` declared the keys without
those forms); after: **0**.

| Surface | Verdict |
|---|---|
| Builder init and save (`BuilderShell.tsx`) | fixed — keys removed |
| Template picker (`TemplateProperties`) | fixed — `TemplateLiveData.tsx` |
| Per-widget POS, Custom, CTS cards (`ContentFields`, `CtsLiveCard`) | fixed — read the zones |
| `use-pos-menu-items.ts`, `use-custom-data.ts` doc comments | fixed — named the widget keys |
| API save / copy / duplicate / restore / export / import | not affected — never kept the keys; zone keys kept (`template-live-data.postgres.spec.ts`, 5/5) |
| Player and manifest (`apps/web/src/app/player`, `apps/web/src/components/player`, `apps/api/src/screens`) | not affected — `grep -rnE "\bdata(Source\|Url\|Format)\b"` there: 0 hits; screens read widget keys only |
| `PosDriverPicker`, `MenuMatchReport`, `ExternalHtmlTextEditor` — read a board as POS-on when `posSync === true \|\| dataSource === 'POS'` | not changed; kept consistent by the template picker now writing `dataSource` with `posSync` on packaged boards, as `PosDriverPicker` does |
| `PosBoundBoardPanel`, `ToastItemBindingsPanel`, `ChatToEditBox`, `ai/designer-pos-binding.ts`, presets | not affected — write the widget keys (`grep -rln dataSource apps/web/src apps/api/src`) |
| `CtsRibbonWidgets.tsx` `cfg.dataSource: 'auto'`, `PublicDataWidgets` / `data-widget-meta` `dataSource` field | not affected — different settings with the same name |
| Drafts kept on the device from before this change may carry `meta.dataSource` | not affected — nothing reads it and the save no longer sends it |

## Numbers (run on this branch, master 5dd06e9 merged)

- `pnpm --filter web exec tsc --noEmit`: clean.
- Browser spec `live-data-choice-is-kept.spec.ts`, 17 tests: **17/17 Chromium,
  17/17 WebKit** (9 builder, 8 screen). The 8 that failed in phase 1 pass; the 7
  guards pass; added: CTS with a game (bind, save, reload, unbind) and POS → Not
  connected on a packaged board. One phase-1 test changed its middle step: CTS
  with no game no longer saves anything, so it asserts Save is disabled and no
  request went out, then reloads (the rule "a save with nothing unsaved sends no
  request"). The `templateProperties` helper now clears the selection with
  Escape from the editor's own document: a press on the canvas landed in a
  full-canvas board's frame, where WebKit kept the key.
- Web Jest, whole suite: 886/889 suites, 13,398/13,399 tests in one run that
  ran beside the API suite and lost workers to the memory limit; the three
  suites that failed (`properties-focus-blur-sweep`, `useNetworkStatus`,
  `student-name-notice`) pass alone (21/21). New unit test
  `src/lib/live-data/__tests__/template-live-data.test.ts`.
- API Jest with `TEMPLATE_COPY_TEST_DATABASE_URL` (local Postgres): every
  `*.postgres.spec.ts` ran and passed, the live-data spec 5/5.
  `assets-accept-containers.controller.spec.ts` fails 12 tests here with or
  without this branch (stashed: same 12) — this container's media tooling, not
  this change.
- `check-i18n-parity` OK (9,163 keys ×3), `check-inset-serialization` OK,
  `check-request-budget` OK, `check-tenant-isolation` OK, `check-mobile-perf` OK.
  No rulebook file touched.
- Not run: the first commit on its own without the last one (by construction,
  the three tests named above would fail there).

## Phase 1 — the map, as found

What the operator sets → what is saved → what the screen reads → what it polls.

| Source | Operator sets | Saved (and kept by save, reopen, Save as copy, duplicate, restore, export/import) | Screen reads | Screen polls |
|---|---|---|---|---|
| Template picker (all three) | Properties → Live data → "Driven by" (`PropertiesPanel.tsx` `TemplateProperties`) writes `meta.dataSource/dataUrl/dataFormat` | **Nothing.** `BuilderShell.tsx` sends the three keys at the top of the save; `settingsData()` in `templates.controller.ts` keeps none; no `Template` column; `versionMeta`, `template-copy.ts`, export all ignore them. `BuilderShell` `init` reads them back from the missing keys → always "NONE". | Nothing | Nothing |
| Custom | Same picker also stamps every `TICKER` zone: `customSync`, `customUrl`, `customFormat`; per-ticker card adds `customColumn` | Zone `defaultConfig` — kept everywhere | `TickerWidget` → `useCustomData(customSync, customUrl, customFormat)` (`lib/data/use-custom-data.ts`); themed tickers ignore it | `POST /data-source/fetch` every 60 s while `customSync && customUrl` — unauthenticated from a screen (above) |
| POS, native widgets | Picker / per-widget toggle writes `posSync` on `RESTAURANT_MENU_BOARD`, `BAR_TAP_LIST`, `BAR_COCKTAIL_MENU`, `RESTAURANT_SPECIALS_CALLOUT`, `RESTAURANT_COMBO_CAROUSEL` | Zone `defaultConfig` — kept | `usePosMenuItems(!!posSync, posCategory)` | `GET /screens/:id/menu` every 30 s (`MENU_POLL_INTERVAL_MS`) only while `posSync` |
| POS, packaged HTML boards | Same picker writes `posSync` on `EXTERNAL_HTML` boards; presets and the AI designer (`ai/designer-pos-binding.ts`) write `posSync: true, dataSource: 'POS'`; bindings in `posItemBindings` | Zone `defaultConfig` — kept | `ExternalHtmlWidget` (`WidgetRenderer.tsx`): `menuDriven = !freeze && (boardHasMenuRuntime(url) \|\| bindings)` — **`posSync` is not read** | `GET /screens/:id/menu` every 30 s whether `posSync` is true, false or absent |
| CTS | Picker writes only `meta.dataSource = 'CTS'`; per-element "Reads from CTS field" writes `ctsField`; the "Bind to game" control writes `gameId` | `ctsField`, `gameId` on the zone — kept | A game-state widget reads `useGameState()`; on a screen that needs `config.gameId` (per-zone `GameStateProvider`, `WidgetRenderer.tsx` `WidgetPreview`) or the `/board/[gameId]` routes. With no `gameId` a screen shows the neutral empty state. `ctsField` picks which field of that game. CTS consoles feed games, not templates. | `GET /sports/board/:gameId` every 750 ms per bound zone, only when `gameId` is set and `dataMode !== 'manual'` |
| Not this feature | `cfg.dataSource: 'auto'` on CTS ribbon sponsor/roster widgets (`CtsRibbonWidgets.tsx`, `PropertiesPanel.tsx` "Auto — pull from Sponsor table") is a different switch: sponsor table vs typed slots. `cfg.dataSource: 'POS'` on menu zones is a label nothing on a screen reads. | | | |

So the CTS picker today claims "CTS — LIVE SCORE & CLOCK FEED" for a template
whose scoreboards name no game: a screen would show no live score at all. The
honest claim is "live from game X" when the zones name one, and "not connected"
otherwise.

## Phase 1 tests (as written, before the fix)

Run on this branch with `claude/history-recovery-copies-keep-work` merged in (the new save, copy and version code): the results below are the same before and after that merge.

- `apps/web/tests/e2e/live-data-choice-is-kept.spec.ts` — builder with a fake API
  that keeps what the real API keeps; screen with every request mocked. Both
  engines, 15 tests each: **8 fail, 7 pass, the same in Chromium and WebKit.**
  - fail: Custom → save → reload shows NONE (want CUSTOM, address, CSV)
  - fail: Custom → Save as copy → the copy shows NONE
  - fail: a ticker carrying a feed (duplicate, restored version, older save) opens NONE
  - fail: CTS with no game says "CTS — LIVE SCORE & CLOCK FEED"
  - fail: a scoreboard bound to a game opens NONE (want CTS)
  - fail: a packaged menu board that polls on a screen opens NONE (want POS)
  - fail ×2: a packaged menu board with `posSync: false` makes 3 menu requests in 35 s (want 0), full-screen and as a slide
  - pass (guards): Custom → Not connected writes `customSync: false` and reloads NONE; a ticker with `customSync: false` and its address kept makes 0 feed requests (×2 paths); the two controls (a connected ticker and an untouched packaged board do poll, ×2 paths) — so "0 requests" means something.
- `apps/api/src/templates/template-live-data.postgres.spec.ts` — real Postgres.
  **5/5 pass today:** the widgets' live-data keys (`customSync/Url/Format/Column`,
  `posSync`, `posCategory`, `gameId`, `ctsField`) come back unchanged after
  Save → reopen, Save as copy, duplicate, version restore (which also undoes a
  later disconnect) and export → import; the three top-level keys are not
  stored. This is the evidence that the proposed store already travels every
  path, with no API change.

## Phase 1 proposal: (a) — the widgets are the one store; the picker is a view of them

- **Load:** derive the picker from the zones (one pure function, used by the
  picker, the per-widget cards and anything else that asks "is this template
  live"):
  - Custom = any `TICKER` with `customSync && customUrl`; show its address and
    format (if tickers disagree, show the first and say "differs per ticker").
  - POS = any native menu widget with `posSync`, or any packaged board for which
    the renderer's own predicate is true — the same function the renderer uses.
  - CTS = any game-state zone with a `gameId` (and not `dataMode: 'manual'`);
    show which game. No game → "Not connected", never "live".
- **Write:** the picker only writes the widgets (it already stamps them for
  Custom and POS); `meta.dataSource/dataUrl/dataFormat` leave the store and the
  save payload. Choosing CTS asks for the game and writes `gameId` to the
  template's game-state zones; without a game it stays "Not connected" with a
  line saying a scoreboard needs a game to be live.
- **Screen:** `ExternalHtmlWidget` also requires `posSync !== false` — the one
  behaviour change flagged at the top. Absent stays live, so old templates do
  what they do today.
- **Honest copy:** Custom says what is true on a screen today (see the second
  fact above) until the feed route accepts a screen's credential; strings in
  en + es + zh.
- Old templates need no data migration: they only ever had the widget keys,
  and the view reads those.

**Rejected: (b) new `Template` columns.** It makes a second store beside the one
the screen plays. The two can disagree (an AI build, a preset, a per-widget
toggle, a restore of a version older than the columns all write widgets only),
so the picker could say Custom over a ticker that is off — the same lie in a new
place. It needs a migration, the owner's go, a backfill of every existing
template, and every copy, version and export path to learn the columns. Were it
chosen, the migration would be (not in the tree):

```sql
SET lock_timeout = '5s';
ALTER TABLE "templates" ADD COLUMN IF NOT EXISTS "data_source" TEXT;
ALTER TABLE "templates" ADD COLUMN IF NOT EXISTS "data_url" TEXT;
ALTER TABLE "templates" ADD COLUMN IF NOT EXISTS "data_format" TEXT;
```

## Phase 1 questions for the owner (answered by the Lead: build (a); Custom stays honest; the posSync change ships as its own last commit)

1. A packaged menu board an operator set to "Not connected" stops asking for
   the menu (today it keeps polling every 30 s). Yes?
2. Custom feeds do not load on paired screens today (the route needs a logged-in
   editor). Fixing that is an API change to a public-ish fetch proxy (device
   credential, tenant from the device, the same SSRF gate and rate limits, an
   entry in the request budget). Until then the picker will say the feed shows
   in the editor's preview, not on screens. Build the route next, or keep the
   honest wording?

## How to run

- Browser: a dev server on :3100 with `NEXT_PUBLIC_API_URL=http://api.invalid/api/v1`,
  then `E2E_BASE=http://localhost:3100 pnpm --filter web exec playwright test -c playwright.sandbox.config.ts tests/e2e/live-data-choice-is-kept.spec.ts --trace off`
  (where the pinned Playwright's Chromium is missing, point the chromium project's
  `launchOptions.executablePath` at an installed Chromium).
- Database: `TEMPLATE_COPY_TEST_DATABASE_URL=postgresql://…@127.0.0.1:5432/scratch pnpm --filter api exec jest src/templates/template-live-data.postgres`
  (schema from `prisma db push`, workspace packages built).
