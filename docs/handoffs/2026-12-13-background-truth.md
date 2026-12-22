# Background truth — three owner-reported bugs (2026-12-13)

Branch `claude/background-truth`, cut from `claude/editor-recovery-safety`. A template's background is now
decided by ONE pure helper, `apps/web/src/lib/template-background.ts` (`templateBackground`,
`templateBackgroundImageCss`), and the editor canvas, Preview and the screen (player template path and
template slides) all paint from it. On the screen the background is painted by `TemplateScaler` on the
same rectangle as the scaled design.

## Tests that carry the evidence

| What | File |
|---|---|
| Browser, both engines (14 tests) | `apps/web/tests/e2e/background-truth.spec.ts` |
| Editor components (BackgroundPanel, CanvasBackdropSection, BuilderCanvas, TemplatePreviewModal) | `apps/web/src/components/template-builder/__tests__/background-truth.test.tsx` |
| Player composition (real TemplateSlide + TemplateScaler, 3 fit modes × 5 display shapes, LED poster, letterbox) | `apps/web/src/app/player/__tests__/template-background-composition.test.tsx` |
| The helper, plus a 125-row proof that its CSS equals the old player expression | `apps/web/src/lib/__tests__/template-background.test.ts` |

Browser runs: `next dev -p 3200` with `NEXT_PUBLIC_API_URL=http://api.invalid/api/v1`, then
`playwright test -c playwright.sandbox.config.ts … --workers=1 --trace off`. The container had no browsers
for the pinned Playwright 1.59.1, so chromium-headless-shell 1217 and WebKit 2272 were installed into a
scratch `PLAYWRIGHT_BROWSERS_PATH` (and `playwright install-deps webkit`); nothing in the repository changed
for that.

## Bug 1 (blocker) — a transparent PNG background made black text disappear on the screen

**Reproduced: yes**, in the editor and Preview, both engines. On the base: after uploading the PNG over a
white background the save request carried `bgColor: null`; the canvas showed its light-grey workspace
through the transparent part (Chromium `rgb(212, 219, 228)`, WebKit `rgb(226, 232, 240)`; the white was
expected); a row with an image and no colour showed the same grey on the canvas where the screen shows black.
Jest on the base: 6 of the 6 bug-1 tests red (`Expected "#ffffff", Received ""`; canvas `Received "none"`;
Preview found no element painting the image, because jsdom rejects its `url(…) center/cover no-repeat`
shorthand — in a browser it painted the image with no colour under it).

The player half did NOT reproduce as a player defect: given a row WITH the colour, the base player already
painted it under the image (both engines: label lit over > 40 % of its box). The black-on-black on the glass
came from the saved row having lost its colour.

**Cause as found:** both upload paths cleared the colour — `BackgroundPanel.tsx` `applyImage`
(`bgColor: ''`) and `PropertiesPanel.tsx` `CanvasBackdropSection.handleFile` (`bgColor: ''`). The canvas
painted only the image (no colour), Preview's `bgStyle` dropped the colour whenever an image or gradient was
present, and the player painted `bgColor || '#000000'`.

**Fix:** applying an image keeps the colour (it still replaces a gradient). The helper's stack is the
player's long-standing one: a gradient (stored as `background` shorthand) owns the colour channel; an image
sits on `bgColor`, else black; a row with nothing uses the surface's own empty fallback (white paper in the
editor and Preview, black on the screen — `packages/api-types/src/template-background.ts` explains why that
case stays per surface and why the API never writes such a row). The canvas and Preview paint the layer on
its own element keyed by the paint's form (the forms use different CSS keys; React does not reliably move one
element between a shorthand and its longhands), with the `base` colour behind it — black under a gradient,
which is what the screen has always shown through a transparent gradient. A colour that is not fully opaque
(`transparent` is offered by the colour picker) is never a base: black is.

**Now:** the operator sees the white base under the PNG on the canvas, in Preview, after save and reopen;
the save request and so the manifest carry `bgColor: '#ffffff'`; the screen shows black text on white. An
existing row saved with the colour cleared looks the same on the screen as before (black under the picture)
and the canvas and Preview now show that black instead of the light workspace.

## Bug 2 (blocker) — on a square display the background slid away from the foreground

**Reproduced: yes**, both engines, exactly as reported: Chromium square 1080×1080 — boundary 60, marker 270
(210 px apart); native 1920×1080 both at 480; portrait 1080×1920 the boundary was off the screen; ultrawide
3840×1080 boundary 960, marker 480. Jest on the base: 14 of 17 red (only the three native cases passed).

**Cause as found:** as given. `page.tsx` painted `cover` on the root (the whole screen) while
`TemplateScaler` fitted the scene. `TemplateSlide.tsx` (a template inside a mixed playlist) had the same split.

**Fit modes the player has** (all in `TemplateScaler`): `contain`; `cover`; `auto` (cover when the aspect
differs by < 25 %, contain otherwise — the default); and, inside either, the LED-poster anchor (content at
≥ 1× and narrower than the frame is pinned left instead of centred). `fitMode` comes from `?fitMode=` /
`localStorage edu_fitMode` / `'auto'`. The emergency face stage sizes the root to the design, so it always
matches.

**Fix:** `TemplateScaler` takes `backdrop` (the helper's layer) and paints it on the composition rectangle it
computes for the scene (`compositionRect`, mirroring its own flex centring and transform origin), and on the
whole box (100 %) before the first measurement and whenever the rectangle IS the box. Native-zone holes
(Protocol 3) are passed in and translated to the backdrop's origin. The root (and the slide's box) paints only
the calm colour: the template's base colour, else black. No timer, no network call, no change to emergency
logic, sync, caching or the manifest fetch.

**Proof that a matching display does not change:** (1) in the spec, at 1920×1080, 3840×2160, 1080×1920 and
2160×3840, the player's screenshot equals a plain full-screen `cover` paint pixel for pixel — on the base and
after the fix, both engines (0 differing pixels); (2) a before/after capture of the real player at the same
four displays × five backgrounds (image on colour, image without colour, gradient, pattern, solid) with text
and marker zones, both engines: 0 differing pixels and identical zone geometry in all 40 matching-aspect
screenshots. (One Chromium portrait pair first showed 613 px inside the 2 %-wide marker's "I" glyph; a second
run of the fixed code matched the base exactly — glyph-fitting noise, present in the solid case too.)

**What changes on a mismatched display (for the owner):** the picture now stays registered with the
content. Before, a 16:9 design on a square, portrait or ultrawide screen showed the background image (or
gradient) stretched to fill the whole screen behind a letterboxed design, so the image's features sat in the
wrong place relative to the text and pictures on it. Now the background is fitted exactly like the content;
the bars outside the design are the template's base colour, or black when it has none (also black for a
gradient design — the gradient is not repeated at another scale in the bars). On a near-shape screen where
`auto` chooses cover (e.g. 1920×1200 for a 1920×1080 design) the background is cropped exactly like the
content instead of being fitted to the screen separately. Measured on the capture (share of pixels that change):
1080×1080 — image on colour 99 %, gradient 96 %, pattern 47 %, transparent image without colour 13 %, solid 0 %;
3840×1080 — 12–99 %, solid 0 %; 1920×1200 (auto → cover) — image on colour 98 %, gradient 83 %, pattern 5 %,
image without colour 0.05 %, solid 0 %.

**Preview:** paints the background on the stage box, the same box as the scaled scene (contain) — one
composition; no fix needed beyond bugs 1 and 3. **Thumbnails** (`ScaledTemplateThumbnail.tsx`): one
composition too (the card is the design's box and the scene is scaled into it), but its own stack — see the
list under bug 3.

## Bug 3 — Preview dropped a background given as `url(...)`

**Reproduced: yes**, both engines: the wrapped value painted on the canvas and Preview showed none
(Chromium `rgb(15, 19, 36)`, WebKit `rgb(11, 15, 33)` — the modal's dark backdrop); the raw URL (control)
passed. **Cause:** Preview's `bgStyle` built `url(${bgImage}) center/cover no-repeat`, so a wrapped value
became `url(url(…))` and the whole `background` declaration was invalid. **Fix:** the one normaliser,
`templateBackgroundImageCss` (an existing `url(…)` — any case — is used as it is; anything else is wrapped
once, untrimmed, exactly as the player always wrote it). **Now:** the image shows in Preview, before and after
save and reopen, wrapped or raw.

Every place that renders a template background (searched: `grep -rn "bgImage" apps/web/src` and the
`url(` constructions):

| Surface | Uses the helper? |
|---|---|
| `components/template-builder/BuilderCanvas.tsx` (editor canvas) | **yes** |
| `components/template-builder/TemplatePreviewModal.tsx` (Preview, editor and gallery) | **yes** |
| `app/player/page.tsx` → `TemplateScaler.tsx` (the screen) | **yes** |
| `app/player/TemplateSlide.tsx` (a template in a mixed playlist) | **yes** |
| `components/template-builder/BackgroundPanel.tsx` "Current background" swatch | the normaliser (it double-wrapped too) |
| `components/templates/ScaledTemplateThumbnail.tsx` (gallery cards, starter cards, playlist wizard, create flow, `TemplateContentThumb`) | no — recognises `url(`; WHITE under an image with no colour (the screen shows black); a pattern gradient (`colour url(svg) repeat`) is put in `background-image`, which rejects it, so only the colour shows |
| `app/[schoolId]/templates/page.tsx` ~L509 (card style) | no — recognises `url(`; white under an image with no colour |
| `app/[schoolId]/templates/page.tsx` ~L4035 (list-row thumb, zone-less templates) | no — **double-wraps** a `url(…)` value; grey `#f1f5f9` under an image with no colour |
| `app/[schoolId]/templates/page.tsx` ~L5987 (a canvas in that page) | no — recognises `url(`; white under an image with no colour |
| `components/player/TouchOverlay.tsx` (the player's touch overlay) | no — **double-wraps** a `url(…)` value (`url("url(…)")`); paints black, not `bgColor`, under an image |
| `components/screens/v3/screenOps.ts` ~L1258 (Expected preview tint) | no — recognises `url(` |
| `app/board/[gameId]/CustomScoreboardScene.tsx` ~L60 | no — recognises `url(` |
| `components/template-builder/PropertiesPanel.tsx` ~L8347 / ~L8426 (image preview, backdrop picker swatches) | no — strip a `url(` by slicing |

## Files and hunks

- `apps/web/src/lib/template-background.ts` (new) and its test.
- `BackgroundPanel.tsx`: the `applyImage` line (no longer clears `bgColor`) and the "Current background"
  swatch's image expression; one import. The upload-completion handler and the upload ordering are untouched.
- `PropertiesPanel.tsx`: `CanvasBackdropSection.handleFile` no longer clears `bgColor`.
- `BuilderCanvas.tsx`: the `background` constant replaced by `templateBackground(meta, { emptyFallback })`;
  the canvas element paints `paint.base`; a keyed, pointer-events-none layer element added before the grid.
- `TemplatePreviewModal.tsx`: `bgStyle` removed; the stage paints `paint.base` with a keyed layer element as
  its first child; two imports. The fit math (`compute`, `stageW/stageH`, the scaled scene) is untouched.
- `TemplateScaler.tsx`: `compositionRect`, `backdropBox`, the `backdrop` / `backdropHoles` props, the measured
  box state, and the backdrop element.
- `page.tsx`: `templateBg` is now the calm base colour; `TemplateScaler` receives the backdrop and the
  native holes; the `healPatternCss` import moved into the helper.
- `TemplateSlide.tsx`: same as `page.tsx` for slides.

## Not verified

- No real screen, LED controller or Chromium 83 run. The new code uses only `position/top/left/width/height`,
  `clip-path` (already used here) and background longhands — no `inset`, no flex `gap`
  (`check-inset-serialization.cjs` clean).
- Native-zone holes on the APK (Protocol 3) with the backdrop translated are covered by reading, not by a
  device: on a matching display the translation is 0 and the clip is the same as before.
- Thumbnails, the templates page, TouchOverlay and the other surfaces in the table were reported, not changed.
- Picking a SOLID colour after an image still removes the image (`applyColor` clears `bgImage`); whether
  the colour picker should instead change the colour under the image is a product decision.

## Suites run before the push (fix commit 0abb81e)

- `npx tsc --noEmit -p apps/web`: 0 errors.
- Web unit suite `pnpm --filter web exec jest --ci --maxWorkers=2`: 857 suites passed of 857; 12,822 tests passed of 12,822.
- New Jest on the unfixed base: 22 red, 4 green of 26 (editor + player component tests); after the fix 26 of 26.
  Helper suite: 135 of 135 (it does not exist on the base).
- `tests/e2e/background-truth.spec.ts`, 14 tests per engine. On the base: 6 red / 8 green in Chromium and in WebKit
  (the 8 green are the URL control, the two player checks of rows that already carry or lack a colour, native
  geometry, and the four matching-aspect pixel proofs, which are meant to pass on both). After the fix:
  14 of 14 in both engines.
- Regression set (background-truth, builder-preview-rotation, review-preview-truth, builder-save-integrity and all
  33 `player-*` specs) against `next dev`: Chromium 170 passed, 14 failed; WebKit 155 passed, 11 failed,
  18 skipped. Every failure was re-run on the unfixed base and fails there the same way, except Chromium
  `player-unpair-confirm.spec.ts:300`, which passed on the base and then passed twice in a row on the fix
  (7 of 7 both times), so it is a flake from the long run. The failures that also fail on the base:
  `player-live-deployment` (3), `player-media-fit` (2), `player-never-interrupt` #5, `player-offhours-update`
  (5) in both engines, and `player-offline-lazy-renderer` (2) in Chromium. These are deployment, update and
  offline paths that need a production build or a service worker; none paints a template.
- `node scripts/venueos.cjs verify` after `pnpm --filter web build`: 32 of 37 pass, 1 skipped (apk-debuggable).
  4 fail, none from this change: doc-age (untouched docs), node-security (renderer Dockerfile Node pin),
  pill-rules (the known red, ExternalHtmlTextEditor.tsx) and player-test-execution (the Android unit tests do
  not run in this container).
- `node apps/web/tools/check-bundle-budget.cjs`: OK (2,219 chunks, 20.25 MB; the largest gzipped chunk is 187 KB).
