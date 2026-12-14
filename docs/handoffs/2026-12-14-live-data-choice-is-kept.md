# Live data: one store, read by every surface — phase 1 (map, proof, proposal)

**THIS CHANGES WHAT A SCREEN DOES (phase 2, when built).** A packaged HTML menu
board (`/signage/qsr|menus-pos|bar/…`, not `redesign-*`) whose zone says
`posSync: false` polls `GET /api/v1/screens/:id/menu` every 30 s today; after
the fix it would make **no** menu request. Before, measured in both engines with
a mocked screen: 3 menu requests in 35 s (full-screen template and template
slide alike). After: 0 — the failing test states it. Who is affected: only
boards an operator explicitly disconnected (the template picker's "Not
connected", or `PosDriverPicker` / `PosBoundBoardPanel` "unbind", which write
`posSync: false`). No shipped preset puts `posSync: false` on a packaged board
(searched `apps/api/src`, `apps/web/src`, `apps/web/public/templates` for
`posSync: false`; the one hit, `restaurant-presets.ts`, is a native
`RESTAURANT_MENU_BOARD`, which already honours it). A board with no `posSync`
key keeps polling exactly as today. Nothing else in the proposal changes a
screen's requests; no periodic call is added or made faster.

**A SECOND SCREEN FACT FOR THE OWNER (not fixed here — needs an API change).** A
ticker set to Custom asks `POST /api/v1/data-source/fetch` every 60 s from the
screen through `apiFetch`, with **no credential** (measured: the request
carried no `Authorization` header, both engines). The real route is
`JwtAuthGuard + RbacGuard` with editor roles only
(`apps/api/src/data-source/data-source.controller.ts`), so on a paired screen
the feed never loads and the ticker shows its typed messages — while the editor
says "CUSTOM DATA — LIVE FEED". The 60-s call is also not in
`apps/web/tools/request-budget.json` (the widget lives outside the scanned
player paths). What a screen does today, so the picker can only honestly claim
"the editor's preview reads this feed; screens do not yet".

## The map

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

## Tests written (fail today for the stated reason)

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

## Proposal: (a) — the widgets are the one store; the picker is a view of them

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

## Questions for the owner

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
