# Template editor: rotated objects and resizing (2026-12-13)

Branch `claude/canvas-rotate-resize`, cut from `origin/master` f234cad. Five owner-reported bugs in the template editor, each about a rotated object or a resize. For each one: a failing test written first on master, then the fix, then the same test green in Chromium and WebKit.

## Shared pieces (new, pure)

- `apps/web/src/components/template-builder/visual-bounds.ts`: align, overflow, fit and group-scale, all done on the visible rotated footprint.
  - `alignInFrame` is the ONE align function. `alignZone` (Properties, single object) and `alignSelection` (multi-select row) both call it. `alignSelection` moved here from `rotated-bounds.ts`.
  - The other exports are `canvasOverflow`, `fitIntoCanvas` and `scaleZoneInVisualBox`.
- `apps/web/src/components/template-builder/resize-math.ts`: the size floor and the canvas limit.
  - `minZoneSize` / `minZoneSizePx` give the one documented minimum: **0.1 % for IMAGE / VIDEO / LOGO, 3 % for everything else**.
  - `limitDrag` limits pointer travel BEFORE a resize is applied.
  - The helpers are `edgeResize`, `fitsCanvas` and `snapRespectsMinimum`.
- Rule every result keeps: a stored box stays inside 0..100 on both axes. The API refuses anything else (`validateZoneBounds` in `apps/api/src/templates/templates.controller.ts`, `TEMPLATE_ZONE_OVERFLOWS_CANVAS`), and the store's `clampZone` enforces it.

## Every align entry point

Searched `apps/web/src` for `align` in `template-builder/` and `app/` (excluding text-align and flex-align uses).

| Entry point | Before | Now |
|---|---|---|
| Properties → Position & size → six buttons (`PropertiesPanel.tsx`) | inline `set({ x: 100 - zone.width })` … | `set(alignZone(zone, mode, meta))` |
| Properties → multi-select Align row (`MultiAlignButtons`) | `alignSelection` in rotated-bounds.ts | the same `alignSelection`, now in visual-bounds.ts, via `alignInFrame` |
| Bottom bar / selection controls (`SelectionControls.tsx`, `BuilderShell.tsx` bar) | no object-align action: the bar's align button is TEXT alignment | — |
| Canvas context menu (`CanvasContextMenu.tsx`) | no align action | — |

A separate, older inline editor in `apps/web/src/app/[schoolId]/templates/page.tsx` has its own "full width" buttons. That is not the builder route and was left alone.

## Bug 1 — Align right on a rotated image clips it or leaves a gap

- **Reproduced:** yes, both engines.
- **Red evidence on master:**
  - `R1 — Align right on a 45° photo…`: visible right edge expected ≤ 1922.5 design px; received 2081.28 (Chromium) and 2081.25 (WebKit). That is 161 px past the screen.
  - `R1 — all six … (landscape)`: Tilted left expected ≥ −2.5; received −8.78 (Chromium) and −8.82 (WebKit).
  - `(portrait)`: received −97.91 (Chromium) and −97.81 (WebKit).
- **Cause in code (confirmed by reading it):** `PropertiesPanel.tsx` single-object align wrote `x = 100 − zone.width`, `x = 0`, `(100 − width) / 2` and so on, all on the unrotated stored box, while the rotated box is what is drawn.
- **Fix:** all six buttons call `alignZone` → `alignInFrame`, which aligns the rotated footprint and writes the stored x/y, held to the legal range.
- **What the operator sees now:** Align right puts a 45° photo's visible corner exactly on the screen edge, on the canvas, in the save request and in Preview (the Preview rect is asserted).
- **Not fully fixed — needs an API decision:**
  - A wide frame turned 90° (40 % × 20 % on 1920×1080) has a visible footprint 11.25 % wide but a stored box 40 % wide. Its visible edge can only reach the screen edge if the stored box overhangs the canvas by 14.375 %.
  - The API refuses that (`TEMPLATE_ZONE_OVERFLOWS_CANVAS`), and so does the store clamp.
  - Align therefore goes as far as it legally can (x = 60), never past the edge. The 276 px gap remains in that one geometry, and `alignInFrame` returns `flush: false` for it.
  - The proper fix: the API accepts a zone whose rotated footprint fits even when its stored box does not, and `clampZone` uses the same rule. The player already draws such a zone correctly, since it rotates about the centre.
  - The Lead was told before any of this work landed. No API change was made.
  - Tests assert "never off-screen; flush where reachable" for exactly this case.
- **The rule change was scoped, investigated and NOT committed.** The Lead widened the scope to "a zone's VISIBLE footprint must lie inside the canvas" (API `validateZoneBounds` + store `clampZone`), as a separate last commit, with an instruction to stop if a consumer clips or mishandles an overhanging stored box. One does:
  - `apps/api/src/screens/native-video-items.ts` `zoneBox` (the `x < 0 || y < 0 || x + width > 100.001 …` line) returns `null` for a zone whose stored box leaves 0..100.
  - `nativeTemplateVideoZones` then leaves that zone out of its overlap check (`boxes.some((b, j) => !!b && …)`).
  - So a 90° image with an overhanging stored box, lying over a native-eligible VIDEO zone, would not count as overlapping. The video would play natively, and the native surface sits ABOVE the WebView ("1.1.41: above the window"), covering the image on the glass.
  - Fixing that means changing manifest and native-video eligibility code that reaches the fleet (player, hardware classes). That is beyond the scoped change, so it stopped there.
  - Second finding: `apps/web/src/components/templates/ScaledTemplateThumbnail.tsx` draws zones with `overflow-hidden` and applies no rotation at all. Thumbnails already misdraw every rotated zone, and an overhanging box would be clipped there.
  - Checked and fine for an overhang:
    - the web player's `TemplateSlide` / `page.tsx` (it rotates about the centre, and the slide's `overflow: hidden` only clips paint outside the slide);
    - `nativeZones.ts` (it measures the rotated bounding rect and clamps that);
    - the builder canvas and Preview (same CSS).
  - To finish the rule change later:
    1. `zoneBox` uses the rotated footprint, for eligibility and for overlap;
    2. thumbnails apply `_zoneRotation`;
    3. then the API and store rule.
  - API writers found:
    - call `validateZoneBounds`: `create`, `importTemplate`, `replaceZones`, `restoreVersion`, `restoreVersionAsCopy`;
    - do not call it: duplicate (`template-copy.ts`, which copies stored rows), `createFromPreset` (code presets), the AI writers (`persistGeneratedTemplate`, `refineSignage`) and the file-import commit (`imports/import-commit.service.ts`, which clamps in `parsers/units.ts`).

## Bug 2 — Review misses the clipped corner of a rotated photo

- **Reproduced:** yes, both engines, plus Jest.
- **Red evidence on master:**
  - `R2 — Review flags …` failed with `expect(locator).toBeVisible()`: element(s) not found. No off-screen card.
  - Jest: 5 failures in `canvas-rotate-resize.test.ts › owner-reported bug 2`. For example, "the 45° photo the old Align right left at x=76 is flagged…", Received: undefined.
- **Cause in code (confirmed by reading it):** `suggestions.ts` clamped the stored x/y/width/height to 0..100 and never looked at `_zoneRotation`.
- **Fix:** `offScreenSuggestion` in `suggestions.ts` (the off-screen check only; the touch-wiring part is untouched).
  - It measures the rotated footprint at design resolution (`canvasOverflow`), so it works for old designs and for manual positioning, not just after an align.
  - It names the worst edge and the amount in design px, plus a second edge if there is one. New i18n keys `touchBuild.reviewOffscreenTitle` / `reviewOffscreenBody`, in en + es + zh.
  - The fix moves the photo the least distance that brings its footprint fully on screen, keeping its size. Only a photo bigger than the screen is scaled down, uniformly, keeping proportions and rotation, never below the minimum.
  - Locked zones keep the diagnosis and lose the fix. The body then says the element is locked.
  - Unrotated zones are flagged and fixed exactly as before.
- **What the operator sees now:** "Off-screen: Tilted photo — Its right edge runs 162 px past the screen…", and "Bring into frame" fits it.

## Bug 3 — dragging a resize handle past the edge moves the opposite side

- **Reproduced:** yes, both engines.
- **Red evidence on master:**
  - `R3 — Resize e`: left edge expected 60; received 55 (Chromium) and 54.98 (WebKit).
  - `Resize se`: received 47.5 / 47.66.
  - `Resize e with Alt`: centre expected 77.5; received 72.5 / 72.48.
- **Cause in code (confirmed by reading it):** The `BuilderCanvas.tsx` resize branch proposed the new size unbounded, and `useBuilderStore.clampZone` then slid the whole frame back onto the canvas.
- **Fix:** every resize path computes its rectangle through `limitDrag`. That covers plain edges, modifier paths (aspect lock, Alt from the centre), the rotated single-zone path and group resize. `limitDrag` binary-searches the largest pointer travel whose result fits on the canvas: per axis first, then jointly, so a corner drag that runs out of room on one side still grows on the other.
  - A snap result that would leave the canvas is dropped, not clamped.
  - A zone already off the canvas (an old design) is not trapped: the drag passes unchanged.
  - Only the resize branches were edited. The move/drag code, `snap-engine.ts` and `group-nudge.ts` are untouched.
- **What the operator sees now:** the handle stops at the canvas edge. The opposite edge stays put, Alt keeps the centre, and image corners keep the aspect ratio.

## Bug 4 — a tiny resize triples a thin banner's height

- **Reproduced:** yes, both engines.
- **Red evidence on master:** `R4`: stored height after a 2 px drag expected < 2 %; received 3 in both engines.
- **Cause in code (confirmed by reading it):** Four places used a 3 % floor, while `clampZone`, corner drags (`resizeWithModifiers`) and the rotated path used 0.1 % for media:
  - the plain side-handle branch: `Math.max(3, …)`;
  - group resize;
  - the `PropertiesPanel` % fields: `min={3}`;
  - the px fields: `min=round(3 % × axis)` = 32 on 1080.
- **Fix:** one documented floor, `resize-math.ts` `minZoneSize` (0.1 % media / 3 % other), used by `clampZone`, `resizeWithModifiers`, every handle, the rotated path, group members and both numeric fields (`minZoneSizePx`: 1 px for media on 1080).
  - `snap-engine.ts` still has its own `Math.max(3, …)` when a snap fires. It belongs to the parallel move/snap builder, so I did not edit it. `snapRespectsMinimum` drops a snap that would only inflate a thin media frame to that 3 % floor.
  - **Suggested follow-up for the snap builder:** pass the floor into `snapResize`.
- **What the operator sees now:** a 2 px drag adds 2 px, and Height (px) keeps 12.

## Bug 5 — sideways group resize changes the height when a member is rotated

- **Reproduced:** yes, both engines.
- **Red evidence on master:** `R5 (90° and 270°)`: visible right edge expected to move by the 230.4 design px drag (± 4); received 199.77 (Chromium) and 200.01 (WebKit).
- **Cause in code (confirmed by reading it):** `boundingBoxOf` measured rotated footprints, but `scaleZoneInBox` scaled stored widths. A 90° member's stored width is its visible height.
- **Fix:** `visual-bounds.ts` `scaleZoneInVisualBox` scales each member's footprint with the frame and converts it back to stored geometry.
- **Behaviour for arbitrary angles (tested in Jest):**
  - 0° / 180°: identical to `scaleZoneInBox`.
  - 90° / 270°: the axes swap, converted in pixels. A horizontal drag changes the stored height; the visible top and bottom stay.
  - Other angles θ: the stored size is solved exactly from [|cos θ| |sin θ|; |sin θ| |cos θ|]·[w h] = [W′ H′] when |cos 2θ| ≥ 0.2 (within about 39° of an axis) and the answer is positive. Otherwise, near 45°, a footprint cannot widen without growing taller, so the member keeps its size and only its centre moves with the frame.
- **What the operator sees now:** the group grows sideways only. It is the same after save and reopen (asserted in the browser on the save request and after a reload).

## Tests

- **New Jest:** `apps/web/src/components/template-builder/__tests__/canvas-rotate-resize.test.ts`, 62 tests.
  - Red on master: the suite cannot load, because `visual-bounds` / `resize-math` do not exist there.
  - With the new modules present but unwired, 5 fail: all Bug 2, against master's `suggestions.ts`.
  - Green: 62/62. The whole `template-builder` Jest folder: 109 suites, 1079 tests passed.
- **New browser spec:** `apps/web/tests/e2e/builder-rotate-resize.spec.ts`, 10 tests on the real builder route with a mocked API.
  - It drives the real mouse and asserts canvas geometry, the zones in the save request and, for R1, the Preview bounding rect.
  - Red on master: 10/10 failed in Chromium and 10/10 in WebKit. Green: 10/10 in each.
- **Existing specs re-run** (`builder-canvas-selection`, `builder-media-editing`, `builder-preview-rotation`, plus the new spec), with the board-iframe group excluded (see below): **Chromium 38/38, WebKit 38/38 passed.**
  - The excluded tests are all in `builder-media-editing`: `built-in media has the same replace…`, `holiday photos…`, `Care Atlas…`, `adapted portrait directory…`, `large-location directory…`, `weather resize…`, `directory copy…`.
  - They fail in this container ON MASTER too, with the same errors: a board-internal element (`<article class="lane">`, a `[data-field]` span, `.canvas`, `footer.display-footer`) intercepts the click inside the board iframe, or the board slot never appears.
  - Checked on master code in Chromium: 6 of the `built-in media` tests, plus one per other category (holiday, Care Atlas, adapted portrait, large-location, directory copy, and weather resize). All failed.
  - None of them touches the geometry this branch changed. They are not counted as green, and they should be re-checked in CI.
- **Existing test changed:** `__tests__/rotated-bounds.test.ts`, import line only. `alignSelection` now comes from `../visual-bounds`. Its assertions are unchanged and pass.

## My hunks in files the next builder batch touches

These are listed so they can be carried across the store-boundary / touch-action batch. Hunks are against f234cad, from commit bb6b9c5.

- **`useBuilderStore.ts`** (three hunks):
  1. The `./constants` import drops `MIN_ZONE_SIZE`.
  2. New `import { minZoneSize } from './resize-math'`.
  3. In `clampZone`, the inline `['IMAGE','VIDEO','LOGO'].includes(...) ? 0.1 : MIN_ZONE_SIZE` becomes `minZoneSize(z.widgetType)`.
  - After the batch, that one line belongs in the new clamp boundary (`guardZoneEdit` / `commitZoneEdits`). No rotated-footprint clamp was added to the store; the rule change was not made (see Bug 1).
- **`BuilderCanvas.tsx`** (resize code only):
  - New imports: `scaleZoneInVisualBox` from `./visual-bounds`; `edgeResize`, `fitsCanvas`, `limitDrag`, `minZoneSize`, `snapRespectsMinimum` from `./resize-math`.
  - In `resizeWithModifiers`, `minimum` is now `minZoneSize(widgetType)`.
  - The whole `dragState.mode === 'resize'` branch is rewritten: the rotated path, the modifier path and the plain path, all through `limitDrag`, with a snap dropped (not clamped) when it would leave the canvas.
  - The whole group-resize `else` branch is rewritten: members are scaled by `scaleZoneInVisualBox`, the drag goes through `limitDrag`, and the box floor stays 3 %.
  - The pointer-effect dependency array gains `meta.screenWidth, meta.screenHeight`.
  - The batch's arrow-key group resize should use the same `limitDrag` + `scaleZoneInVisualBox`, or a rotated member will change height on an arrow-key resize the way it did on the pointer before this fix.
- **`suggestions.ts`** (three hunks):
  1. Imports from `./visual-bounds` and `./resize-math`.
  2. A new `offScreenSuggestion` function above `computeSuggestions`.
  3. In the per-zone loop, rule 1 is replaced by a call to `offScreenSuggestion` (the `fitW/fitH/fitX/fitY` locals are gone).
  - The touch-wiring rules, master's unreachable-page and dead-row checks, and the overlap rule are untouched. They merged cleanly into 9489426.
- **`canvas-frame-style.ts`**: no change from this branch.
- **i18n**: two keys, `touchBuild.reviewOffscreenTitle` / `reviewOffscreenBody` (en, es, zh). They are placed right after master's reworded `reviewUnreachable*` keys, which was the only merge conflict.

## Checks before the push

- `npx tsc --noEmit -p apps/web`: passed.
- `pnpm --filter web build`: passed.
- `node apps/web/tools/check-bundle-budget.cjs`: **FAILED.**
  - The largest chunk (the builder chunk) is **212,337 bytes** gzipped (level 9, as the tool measures). The ceiling is 207,654 + 2 % = 211,807.
  - Master f234cad built in the same container measures **210,991** bytes, which passes with 816 bytes of headroom.
  - So the branch adds **1,346 gzipped bytes** (3,028 raw) and is **530 bytes over**.
  - The growth is the whole of this change to the builder chunk: the resize branches in BuilderCanvas, the off-screen check, `visual-bounds.ts` / `resize-math.ts`, and the PropertiesPanel lines.
  - **After merging master 9489426** (one production build): largest gzipped chunk **212,667 B**, 860 B over the 211,807 ceiling; total **21,309,710 B** (20.32 MiB), within its own ceiling.
  - Not worked around; `bundle-budget-baseline.json` is untouched. The PropertiesPanel split on the other branch is expected to make the room.
- `node apps/web/tools/check-i18n-parity.cjs`: passed.
- ESLint on the touched files: no new findings (same 17 pre-existing as master).

## After merging master 9489426

- Only conflict: three i18n files, where master reworded `reviewUnreachable*` next to the new keys. Kept master's wording and added the two new keys after it; parity passes on 8993 keys.
- `npx tsc --noEmit -p apps/web`: passed.
- Jest, template-builder folder: 111 suites, 1099 tests passed.
- Browser (`builder-rotate-resize`, `builder-preview-rotation`, `builder-canvas-selection`): Chromium 19/19, WebKit 19/19.

## Unverified

- The rotated single-zone resize past the edge (the `limitDrag` call on the rotated path) is covered by code review and the shared `limitDrag` tests, not by its own browser test.
- On real player hardware. Bug 1's Preview check is the proof surface here. The player draws a rotated zone exactly as Preview does, and its draw code was not changed.
- The 90° residual gap (Bug 1) waits on the API decision above.
