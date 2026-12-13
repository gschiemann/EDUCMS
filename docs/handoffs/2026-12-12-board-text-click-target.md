# 2026-12-12 — Clicking a board's text selected the photo behind it

Owner-reported bug: on the "Now Pouring" board (`signage/bar/05-now-pouring.html`) a click on "Eagle Rare", and on "Beverages" (`signage/qsr/06-beverages.html`) a click on "Brown Sugar Oat Cold Brew", opened `hero.photo_url` / `featured.photo_url` in the editor instead of the text, at the centre and at both ends of the words.
Branch `claude/board-text-click-target`. Author: Claude Opus 5.5 (Claude Code, agent worktree); reviewed and pushed by the Lead (Claude Fable 5.2).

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

- The sweep spec judges each click by the element the browser actually dispatched it to (a capture listener installed as an init script, so it runs before any board or shim listener). A field whose centre another element covers at that moment, or whose layout moved between measuring and the press, is recorded as **obscured** and not asserted (it is re-pressed up to three times first).
- The sweep's parent page is served from the board's own origin (a routed `/__board-text-sweep__` URL), as the builder is, and every board must yield at least one clicked text field. See "A defect in the sweep itself" below for why both matter.

## Results

Static board server (`apps/web/public` served as-is) for the sweep; `next dev` with the mocked API for the builder spec. "Before" = the original shims (`HEAD` before this branch); "after" = this branch.

**Builder spec** (`board-text-click-target.spec.ts`, 2 tests × 2 engines)

| | Chromium | WebKit |
|---|---|---|
| before | 2 failed | 2 failed |
| after | 2 passed | 2 passed |

Before, every failure was the first click (left end of the words) opening `hero.photo_url` / `featured.photo_url`.

**Full-corpus sweep** (`BOARD_TEXT_SWEEP=all`: 330 boards + the discovery test = 331 tests per engine; 11,273–11,274 text-field clicks per engine)

| | Chromium | WebKit |
|---|---|---|
| before | 10 failed, 321 passed — 29 misses on 10 boards; 11,168 clicks asserted, 105 obscured | 10 failed, 321 passed — the same 29 misses on the same 10 boards; 11,147 asserted, 126 obscured |
| after | **331 passed — 0 misses**; 11,166 asserted, 107 obscured | **331 passed — 0 misses**; 11,147 asserted, 127 obscured |

**Default sample** (36 tests per engine: 10 regression pins + the first board of every discovered family; after merging `origin/master` d0892f441, `--workers=1`)

| | Chromium | WebKit |
|---|---|---|
| before | 10 failed, 26 passed (2.4 min) | 10 failed, 26 passed (9.7 min) |
| after | **36 passed** (1.5 min) | **36 passed** (5.0 min) |

The ten failures before are the ten boards listed below, in both engines. The ten are pinned in `REGRESSION_PINS`, so the default run in CI catches a regression on any of them.

**Fields that missed before and pass now** (identical in both engines; `field -> what the editor opened`):

- `signage/bar/05-now-pouring.html`: `hero.t1`, `hero.t2`, `hero.lede`, `s.0`, `s.1`, `s.2`, `s.3` -> `hero.photo_url`
- `signage/qsr/06-beverages.html`: `featured.name`, `featured.description` -> `featured.photo_url`
- `signage/qsr/01-drive-thru-flagship.html`: `featured.ribbon` -> `featured.photo_url`
- `signage/menus-pos/03-daily-special.html`: `special.ribbon` -> `special.photo_url`
- `kiosk/museum.html`: `home.museum`, `home.title`, `home.subtitle` -> `hero.image`
- `kiosk/food-nutrition.html`: `dish.{harvest,sesame,mezze,smash,crispy,wrap}.kcal` -> `dish.*.image`
- `kiosk/real-estate.html`: `hero.label` -> `hero.image`; `stat.{0,1,2,3}.sub` (and `stat.1.k`, whose centre lands on its nested `sub`) -> `stat.*.k`
- `kiosk/bar-jukebox.html`: `nowplaying.artlabel` -> `nowplaying.art`
- `kiosk/real-estate-models.html`: `home.ctaTour` -> `model.tour` (label inside the action button)
- `kiosk/vet.html`: `bar.help` -> `help.call` (label inside the action button)

The four menu boards are the owner's four (11 fields here; the owner's sample counted 12 — the twelfth is most likely `hero.eye`, which is obscured, see below). The six kiosk boards are the same defect in the kiosk shim, found by the full sweep. Kiosk action buttons now follow the generic shim's rule: a click on the button's label edits the label; a click on the rest of the button configures the action.

**Other checks:** `external-html-clickedit.spec.ts` 124 passed (both engines); `builder-media-editing.spec.ts -g "drive-thru|kiosk/school"` 4 passed (menu and kiosk photos still open the photo toolbar); `node apps/web/tests/cross-browser/kiosk-edit-shim.cjs` 5 passed; `check-board-editability.cjs` OK (332); `check-poster-freshness.cjs origin/master` OK (30 boards); `build-designer-exemplars.cjs --check` up to date; `scripts/check-rulebook.cjs` PASS; `check-scene-css.cjs` and `check-inset-serialization.cjs` clean. No `apps/web/src` file changed, so no web build or bundle-budget run.

## A defect in the sweep itself

Found in review, before anything was pushed. The first version of the sweep built its parent page with `page.setContent`, which leaves the parent at `about:blank`. The web server sends every board with `X-Frame-Options: SAMEORIGIN` and `frame-ancestors 'self'` (checked with `curl -I` against `next dev`), so against the real server the browser refused the frame, the test found an error page with no text fields, clicked nothing, and passed. A plain static server sends neither header, which is why the numbers above, taken on a static server, were real while the same test would have been empty in CI.

Two changes close it:

- The parent page is now a routed page on the board's own origin (`/__board-text-sweep__`), as the builder's page is.
- A board with no clicked text field fails the test, and so does a board whose every field was obscured. Both checks used to be skipped when the click list was empty.

The per-board time budget is 240 s in both modes. The time a board takes grows with its number of fields; 90 s was enough on a quiet machine and not on a busy one (see the reviewer's run).

## The reviewer's own run

`next dev` (the real server, with the frame headers above), `playwright.sandbox.config.ts`, `--workers=1`, both specs (36 sweep tests + 2 builder tests), on a 4-core machine that was also running other builds (load average 15 to 20).

| | Chromium | WebKit |
|---|---|---|
| before (master's boards, shims and injector; this branch's tests) | **12 failed**, 26 passed: the ten pinned boards and both builder tests | not run |
| after (this branch) | **38 passed** (1.5 min) | 35 passed, 3 ran out of time at the old 90 s budget (22.1 min for the run): `bar/01-tap-list-flagship`, `corporate/directory/atrium-register-landscape`, `menus-pos/01-fullservice-menu`. No assertion failed. Re-run alone with the 240 s budget: **3 passed** (1.9, 3.0 and 1.5 min each, same busy machine). So 38 of 38 across the two runs. |

## Posters

The 30 re-injected boards' provenance hashes in `_thumbs/poster-manifest.json` are updated; **their PNGs are deliberately unchanged and `POSTER_VERSION` is not bumped.** The committed posters were captured on macOS (the bar boards use Didot / system fonts); a Linux capture here renders fallback fonts, so regenerating here would have replaced 28 posters with visibly worse ones. The shim only acts after `educms-edit-mode`, so the board pixels cannot change: HEAD and this branch captured on Linux were byte-identical on the 11 boards whose capture is deterministic, and the other 19 differ between two captures of HEAD itself (live clocks, animation timing). If the Lead wants the rule followed literally, regenerate on a Mac (`node apps/web/scripts/gen-template-posters.cjs http://localhost:8910 <the 30 paths>`) and bump `POSTER_VERSION` in `apps/web/src/lib/template-poster.ts`; the PNGs should come out byte-identical.

## Text that still does not answer its click (board layout, not the shim)

The obscured fields above are not shim failures: at the centre of the text, another element is on top, or the text does not take pointer events. Diagnosed with `elementFromPoint` in an armed board, sampled 16 times over 5 s. Visible text, confirmed by screenshot or by its CSS:

- `signage/bar/02-cocktail-menu.html` `feat.t1`, `feat.t2` ("Smoked Old" / "Fashioned"): `.feature-lines{pointer-events:none}` wraps them, so a click anywhere on the words reaches no editable element. The strongest candidate for a one-line board fix.
- `signage/bar/05-now-pouring.html` `hero.eye`: the empty-photo placeholder label (`.ph`, absolutely positioned) sits over the eyebrow's centre, so that click selects the photo. Goes away once a photo is set.
- `signage/church/01-welcome-flagship.html`, `01-welcome-light`, `02-series`, `02-series-light` (`wel.pre` / `ser.pre`), `signage/hospitality/07-group-welcome.html` `hero.t2`, `signage/bar/06-tonight-live.html` `feat.time`: the big headline's line box overlaps the small line, so the click opens the headline.
- `signage/worship/weekly-v2-weekline.html` `event.2.day`, `event.4.day`: a timeline dot is drawn over the middle of "WEDNESDAY"; the ends of the word work.
- `hs/caf-today.html`, `hs/ath-broadcast.html` `ticker.tag`: the scrolling message paints over the tag (intermittent).
- `kiosk/qsr.html` `deal.d{1,2,3}.save` ("Save $4" pills): the click lands on the deal image (`deal.*.image`).
- `school/ms-bell-rotation-radar.html` `period.*`: the centre of each (wide) field box is empty space to the right of the words and hits the row, which opens `board.background`; the words themselves were not checked.

Not visible at that moment, so nothing to click: `hs/caf-today` `spot.tomorrow.*` (back face of a flip card, `pointer-events:none`), `signage/qsr/11-dominos-pizza-board` `sand.*` (hidden category), `signage/hospitality/05-dining-tonight` `hero.*` (clipped under the next card), `school.initials` on the news boards (under the logo image), `signage/gym/02-leaderboard` `champ.tag`, `signage/bar/redesign-tap-list-v3-draft-lab` (lab draft). The remaining obscured fields (about a dozen per engine: scrims, `.alert` banners, ghost text behind product images or other text, overlapping schedule rows, and a handful seen only in WebKit that did not reproduce at rest in Chromium) were not individually classified.

## Other findings not fixed here

- **Beverages' photo is not a registered media slot:** `<section class="hero" data-widget="featured-drink" data-slot="featured-drink" data-field="featured.photo_url">` has no `data-widget="image-slot"`, so the media companion does not list it and a click on the photo opens a `featured.photo_url` *text* row whose value is the whole panel's copy. Pre-existing; the builder spec asserts this unchanged behaviour.
- **The AI designer's shim** (`apps/api/src/ai/designer-edit-shim.ts`, `DESIGNER_EDIT_SHIM`, EDUCMS-SHIM-V7 body) still has the outer-wins capture listener. Not a packaged EXTERNAL_HTML board and an API change, so not touched.
- **Unbaked drift:** `node apps/web/scripts/inject-media-controls.cjs` with no arguments rewrites the companion on 376 boards (the committed build differs from `board-media-controls.ts` as built here), and `node apps/web/scripts/inject-shim-v2.cjs` would re-bake 212 boards still on V15 to V16. Both are unrelated to this bug and were reverted; whoever owns those bakes should run them deliberately.
- **WebKit press/release on kiosks:** WebKit occasionally dispatches a click to the common ancestor of the press and release targets when the layout under the pointer changes between them, so neither element reports. Pre-existing; the sweep sees it through the real click target and re-presses.
- The `inset`/`gap` strings in this diff (`display:flex;gap:25px`, grid `gap`) are pre-existing board CSS on lines the injector re-emitted; nothing new.

## Unverified

Not deployed, not tried on a Taurus controller or on glass (edit mode never runs on a player; the shim change is inert there). CI's result is on the pull request, not here. The full 330-board sweep was run on a static server only; the reviewer's run on the real server covered the default sample. Posters not regenerated on macOS (see Posters).
