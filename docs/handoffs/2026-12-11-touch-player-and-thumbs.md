# Touch player, thumbnails and touch widget sizing (2026-12-11)

Branch `claude/touch-player-and-thumbs`, cut from `origin/master` at `be4f5a10e`. Follows the
"Not fixed (with designs)" and "Review" sections of `docs/handoffs/2026-12-02-touch-from-scratch.md`.
Model: Claude Opus 5.5 (Claude Code, workflow subagent). Commits are local; nothing pushed.

## Situation

Six open items on touch templates, all on the screen side or in thumbnails: Back went to the start
page, no warning before the idle return, an illegible empty-page card, an unknown page id blanked the
glass, thumbnails outside the gallery stacked every page, and Touch & interactive widgets were cut off
in narrow zones while a coloured tap tile painted a rectangle plus a disc.

## What changed, per item

| # | Item | Status | Commit |
|---|---|---|---|
| 1 | Back opens the previous page; idle return clears the history | done | `a8b4342f6` |
| 2 | "Are you still there?" before the idle return | done | `a8b4342f6` |
| 3 | "This section is empty" legible on any background | done | `a8b4342f6` |
| 4 | Go to page with an unknown page id stays put, logs once | done | `a8b4342f6` |
| 5 | Thumbnails outside the gallery draw the start page only | done | `915a5a420` |
| 6a | Touch & interactive widgets fit their box | done | `10c7ee3de` |
| 6b | A tap tile paints its background on its own shape only | done | `f485a4f27` |

Items 1 to 4 share one commit: they are the same listener and render branch of `player/page.tsx`.

1. **Page walk** (`apps/web/src/app/player/touchPageHistory.ts`, pure). The player keeps the page on
   the glass plus the pages the visitor came from. Back is `goto-scene` with the target
   `PREVIOUS_PAGE` (`__previous__`), so a zone tap, a Button list row and a kiosk button all carry it
   with no new event. Back pops the newest page; with none, it opens the start page. Opening the start
   page (a Home button) starts the visit over and clears the history; the idle return and a template
   change clear it too. History capped at 32. **Saved data:** Back tiles were dropped linked to the
   start page (`defaultTapActionFor`); on the glass a Back-variant tile linked to the start page is read
   as Back (`tapTargetForZone`). A Back tile the operator pointed at another page keeps that page, and
   Home / Close tiles are unchanged. The builder's Preview uses the same walk. The builder still writes
   the start page as a Back tile's link; no builder dropdown option for "Previous page" was added (the
   player reads the tile as Back either way, and the builder belongs to another lane).
2. **Still there.** `stillThereLeadMs`: 10 s before a 60 s idle return (a quarter of shorter ones, none
   under 15 s, so the e2e's 5 s idle return has no notice). Shown only after a visitor touched the
   screen since the last return, so an untouched kiosk never shows it; hidden by any pointer or key
   (the same window listeners that re-arm the idle timer), and never while an alert is up. A focused
   "I'm still here" button for a remote. Two `setTimeout`s, no interval, no network call.
   Strings `touchPlayer.*` in en / es / zh.
3. **Empty page** card: its own dark panel with white text (was white text straight on the template
   colour); Back now uses the page walk. Strings moved into `touchPlayer.*`.
4. **Unknown page id**: `navigatePage` returns `unknown`, the glass stays as it is,
   `console.warn` once per id (cleared on template change). Before, any string became
   `currentSceneId` and filtered every widget off the glass.
5. **Thumbnails.** `GET /playlists` (both list queries) now selects every page's
   `{ id, isDefault, sortOrder }` (was the first page's id, by order); `GET /screens/fleet` adds zone
   `sceneId` and the pages. Read-only `select` changes inside the existing tenant-scoped `where`, no
   schema change. `templatePreviewOf` picks the START page (marked default, else first by order — the
   player's rule via `startPage`) and keeps `scenes` on the preview, so `TemplateContentThumb` passes
   them to `ScaledTemplateThumbnail`.
6a. **Fit.** `v2/_shared/scaleToFit.tsx`: `fitBox` (pure), `useScaleToFit`, `withScaleToFit`. A box at
   least 16:10 renders exactly as `withMeasuredHeight` did; a narrower one lays out at 16:10 and scales
   down to the box width, centred. Only the registry wrappers of the ten widgets changed;
   `TouchEngageWidgets.tsx` is untouched (its behaviour belongs to another lane).
6b. **Tile background.** `widgets/zone-background.ts`: for a visible TOUCH_POINT tile the zone-wide
   background rule is off in the player, the builder canvas and Preview; the tile paints `bgColor` on
   its own disc or pill as before. An invisible hotspot keeps the zone fill.

## Evidence

- New jest: `player/__tests__/touchPageHistory.test.ts` (16), `widgets/v2/__tests__/touch-widgets-fit-box.test.tsx` (14),
  two cases in `lib/__tests__/template-preview.test.ts` (the start-page one failed before the fix), the
  tile case in `template-builder/__tests__/touch-from-scratch.test.ts`.
- That last file's Preview background assertion used a TOUCH_POINT zone, which is exactly the
  rectangle-plus-disc case; it now asserts the fill on a TEXT zone (same strength) and pins that a
  visible tile gets none while a hotspot keeps it.
- Gates run here: web `tsc --noEmit` clean; API `tsc -p tsconfig.build.json` clean;
  `check-tenant-isolation` OK; jest `src/app/player` 143 suites / 2171 tests, and templates, playlists,
  ExpectedThumb, widgets, template-builder 200 suites / 3080 tests, all green; API
  `playlists.summary-delivery.spec` green; `check-i18n-parity`, `check-inset-serialization`,
  `check-taurus-safety`, `check-scene-css`, `check-request-budget`, `pnpm mobile-perf-guard`,
  `scripts/check-rulebook.cjs` all OK.

## Risk

- Back now means "previous page" for every Back tile linked to the start page. A kiosk whose Back
  tile was meant to go Home from a deep page now steps back one page. That is what the tile says.
- The still-there card sits over the template (z 950, below alert layers, and gated off during an
  alert). Its first tap only dismisses; it never reaches a widget underneath.
- The fit wrapper leaves empty bands above and below a touch widget in a portrait zone instead of
  cutting it off.

## Validation still owed (unverified)

- Not on `master`, CI not run, not deployed: **unverified** by the rulebook's definition.
- The touch e2e (`apps/web/tests/e2e/touch-template-from-scratch.spec.ts`) was not run. By reading:
  its Back taps go Lunch→Home and Staff→Home (history holds Home, so Back lands on Home) and its 5 s
  idle return has no notice.
- No WebKit, Chromium 83 (Taurus) or real touch panel run; the notice, empty card and fitted widgets
  were not seen on glass. Styles use longhand sides and no flex gap; the Taurus gates pass.

## Rollback

Revert the four commits; no data or schema moved. The API change is a wider read-only `select`.
