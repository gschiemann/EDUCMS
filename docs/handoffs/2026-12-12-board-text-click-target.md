# 2026-12-12 — Clicking a board's text selected the photo behind it

Owner-reported bug: on the "Now Pouring" board (`signage/bar/05-now-pouring.html`) a click on "Eagle Rare", and on "Beverages" (`signage/qsr/06-beverages.html`) a click on "Brown Sugar Oat Cold Brew", opened `hero.photo_url` / `featured.photo_url` in the editor instead of the text, at the centre and at both ends of the words.
Branch `claude/board-text-click-target`, not pushed. Author: Claude Opus 5.5 (Claude Code, agent worktree).

## Root cause

Two of the three click-to-edit shims chose the wrong element whenever a text field sat inside another editable element:

- **Menu boards** (`signage/{bar,qsr,menus-pos}`, 30 boards) carry the additive click shim from `apps/web/scripts/inject-click-shim.cjs` (`EDUCMS-CLICK-V2`). It armed every `[data-field]`/`[data-slot]`/… with a **capture-phase** click listener that reported its own key and called `stopPropagation()`. Capture runs outermost first, so on Now Pouring the photo panel (`<div class="hero" data-slot="now-pouring" data-field="hero.photo_url">`) answered every click on the copy inside it and the text's own listener never ran. The generic baked shim (`inject-shim-v2.cjs`) fixed exactly this at V12 ("innermost wins"); the menu shim never got it.
- **Kiosk boards** load `apps/web/public/templates/kiosk/_edit-shim.js`, whose `armEdit` had the same capture-phase, outer-wins listener. Kiosk text inside a picture card or an action button (museum `home.title` on `hero.image`, food-nutrition `dish.*.kcal` on `dish.*.image`, vet `bar.help` inside the `help.call` button) could not be clicked.

The shared media companion (`EDUCMS-MEDIA-CONTROLS-V2`) was not at fault: it already stands down when the click is on a `[data-field]` inside the slot.

## Fix

- `inject-click-shim.cjs` → `EDUCMS-CLICK-V3`: each listener resolves the innermost editable element of the real event target (`closest()` over the armed selector, ignoring `#venueos-fields`), stands down when that element is armed (it reports itself later in the same capture pass), and otherwise reports that element's own key. The photo is still selected from any part of it with no text on it.
- The injector now strips CLICK-V1 **and V2** and re-injects. Its "hand-crafted click reporter" probe ignores the media-controls companion block, which posts `educms-field-click` on every board — without that, re-running the injector would have downgraded all 30 menu boards to freeze-only and removed their text click-to-edit. A board whose own click shim was just stripped always gets the full shim.
- `kiosk/_edit-shim.js`: the same innermost-wins rule in its `armEdit`.
- Re-ran `node apps/web/scripts/inject-click-shim.cjs` (30 menu boards updated; a second run changes nothing). Board markup was not edited.

## Tests

- `apps/web/tests/e2e/board-text-click-target.spec.ts` (new): the real builder route (`/[schoolId]/templates/builder/[id]`) with a mocked API, Chromium + WebKit. Clicks the left end, centre and right end of "Eagle Rare" and "Brown Sugar Oat Cold Brew" and asserts the panel row holding the caret is the text field (and no photo toolbar), then clicks the photo where it has no text and asserts the photo is selected (Now Pouring: the photo toolbar; Beverages: its `featured.photo_url` row, see below). **Against the original boards all 4 failed** (`hero.photo_url` / `featured.photo_url`); all 4 pass with the fix.
- `apps/web/tests/e2e/board-text-click-sweep.spec.ts` (new): loads each board the way the builder does (`sandbox="allow-scripts"` iframe, parent sends `educms-edit-mode`), clicks the centre of every visible text field with the real mouse, and asserts the reported key is the innermost editable element of the element the click was actually dispatched to. Default run: the pinned regression boards plus the first board of every discovered family (36 tests). `BOARD_TEXT_SWEEP=all` sweeps all 330 boards.

RESULTS_PLACEHOLDER

## Findings not fixed here

- **Obscured text (board CSS, not the shim):** Now Pouring `hero.eye` — the empty-photo placeholder `.ph` (absolutely positioned) paints over the eyebrow's centre, so that click selects the photo; it goes away once a photo is set (`.hero[data-has-image] .ph{display:none}`). `hs/caf-today` and `hs/ath-broadcast` `ticker.tag` — the scrolling `.msg` (animated, later sibling) paints over the static tag; giving `.ticker .tag` `position:relative;z-index:1` would fix it but changes the board, so it was left for a board pass.
- **Beverages' photo is not a registered media slot:** `<section class="hero" data-widget="featured-drink" data-slot="featured-drink" data-field="featured.photo_url">` has no `data-widget="image-slot"`, so the media companion does not list it and a click on the photo opens a `featured.photo_url` *text* row whose value is the whole panel's copy. Pre-existing; unchanged by this fix.
- **The AI designer's shim** (`apps/api/src/ai/designer-edit-shim.ts`, `DESIGNER_EDIT_SHIM`, EDUCMS-SHIM-V7 body) still has the outer-wins capture listener. Not an EXTERNAL_HTML packaged board and an API change, so not touched.
- **Unbaked drift:** `node apps/web/scripts/inject-media-controls.cjs` with no arguments rewrites the companion on 376 boards (the committed build differs from `board-media-controls.ts` as built here), and `node apps/web/scripts/inject-shim-v2.cjs` would re-bake 212 boards still on V15 to V16. Both are unrelated to this bug and were reverted; whoever owns those bakes should run them deliberately.
- **WebKit kiosk press/release:** on kiosk boards WebKit occasionally dispatches a click to the common ancestor of the press and release targets (the layout under the pointer changed between them), so neither element reports. Pre-existing; the sweep detects it through the real click target and re-presses.

## Unverified

Not run in CI, not deployed, not tried on glass. Not pushed.
