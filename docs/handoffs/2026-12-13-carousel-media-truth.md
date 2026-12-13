# 2026-12-13 — Image Carousel: Replace image, fit, and the file chooser (three owner-reported bugs)

Branch `claude/carousel-media-truth`, cut from `origin/master` at `f234cadbb`. No API, schema, migration, CI, emergency or auth change. `PropertiesPanel.tsx` and `BuilderCanvas.tsx` are **not** edited; `apps/web/tools/bundle-budget-baseline.json` is not touched.

**Which bar is the "bottom toolbar".** The bar operators see is `BuilderBottomBar` inside `BuilderShell.tsx` (`[data-builder-bottom-bar]`). `BottomToolbar.tsx` is **not mounted** (module-graph walk from the route, below) — it was left as is. The carousel's controls in the mounted bar are the `isImage && !isPlainMedia` block (IMAGE and LOGO are "plain media" and use `SelectionControls.tsx` `MediaQuickControls`, which this branch does not touch).

**Mount proof (rule 9, non-textual).** A walk of `import` / `export … from` / dynamic `import()` (with the `@/` alias) from `src/app/[schoolId]/templates/builder/[id]/page.tsx` reports REACHABLE for every edited file: `BuilderShell.tsx`, `MediaInsertPicker.tsx`, `useBuilderStore.ts`, `media-sizing.ts`, `carousel-photos.ts`, `widgets/carousel-fit.ts`, `widgets/WidgetRenderer.tsx`, `widgets/NativeImageCarousel.tsx` (via `TemplatePreviewModal`). From `src/app/player/page.tsx`: `NativeImageCarousel.tsx` and `carousel-fit.ts` are REACHABLE via `lazyRenderer.ts → rendererBundle.tsx → WidgetRenderer.tsx`. Negative control: `BottomToolbar.tsx` comes back UNREACHABLE from both. In JSX, `BuilderShell` renders `<MediaInsertPicker />` unconditionally and `{!previewMode && <BuilderBottomBar />}`; the browser tests below click the bar's controls on the real route.

## Bug 1 — "Replace image" on a carousel saved a new file but the old photo kept playing

**Reproduced: yes** (Chromium and WebKit, and Jest).
- Browser, master: after Replace image → landscape.png, the canvas carousel `img` src stayed `…/portrait.png` (expected `/landscape\.png/`); with two photos no "which photo" step existed.
- Jest, master (picker path): `urls` stayed `["/portrait.png"]`, expected `["/landscape.png"]`.

**Cause, as found:** the reading in the report is right. The bar's Replace button opened its own `AssetLibraryModal` whose `onPick` did `setCfg({ assetUrl: url, imageUrl: undefined })`. `ImageCarouselWidget` plays `config.urls || config.assetUrls`; it never reads `assetUrl`.

**Fix:**
- New pure module `template-builder/carousel-photos.ts`: `carouselPhotos(cfg)` (the renderer's read: `urls || assetUrls`) and `replaceCarouselPhoto(cfg, index, url)` → patch `{ urls, assetUrls: undefined, photos }` — the same saved shape the Properties photo list writes. Only the chosen item changes; order, timing keys and captions (`photos[i].caption`) are kept; an empty list or an out-of-range index appends (never a hole). `assetUrl` is never written.
- The bar's Replace button now calls `openMediaPicker({ kind: 'image', zoneId, carouselPhoto: 'ask' })` (new optional field on `MediaPickerRequest`). `MediaInsertPicker` resolves it (the dialog itself is `CarouselPhotoChooser.tsx`, loaded on demand): 0 or 1 photo → that slot directly (the target is unambiguous); 2+ photos → a "Which photo do you want to replace?" dialog with one numbered thumbnail per photo in playing order (`Photo n of N`), Cancel, Escape, backdrop click. Then the library; the pick replaces that item with one undo step.
- New strings (en, es, zh) under `builderPanel.carouselReplace`: `title`, `hint`, `photo`, `cancel`. `check-i18n-parity.cjs`: OK, 8983 keys in each catalog.

**What the operator now sees:** one photo — Replace image swaps it; the canvas, Preview and the saved board show the new file; timing and transition unchanged. Several photos — the editor asks which, replaces only that one, the rest keep their order and captions. After save + reload the chosen file is what plays.

## Bug 2 — the bar, Properties and the screen disagreed about which part of a photo is visible

**Reproduced: yes** (Chromium and WebKit, and Jest).
- Browser, master: cover, then the bar's Fit → canvas `objectFit` stayed `cover` (expected `contain`). Properties set to contain → the bar still said `Fit: cover (click to cycle)`. No explicit fit → the bar said `Fit: cover…` while the canvas drew `contain`. A board with the old bar's keys `{ objectFit: 'cover', fit: 'cover' }` drew `contain`.
- Jest, master: `WidgetPreview` for `{ objectFit: 'cover', fit: 'cover' }` drew `contain` (expected `cover`); after opening a design with no explicit fit, the store's `fitMode` (what Properties shows) was `undefined` (Properties' `|| 'cover'` then says cover).

**Cause, as found:** the reading in the report is right. The bar read `objectFit || fit || 'cover'` and wrote `{ objectFit, fit }`. Properties (`PhotoPlaybackFields`, `PropertiesPanel.tsx`) reads `cfg.fitMode || 'cover'` and writes `{ fitMode }`. `WidgetRenderer` passed `config.fitMode || 'contain'` and `NativeImageCarousel` mapped `stretch → fill`, default `contain`. Three readers, two fallbacks.

**Fix:**
- New pure module `widgets/carousel-fit.ts` (no CSS; ships to Chromium 83): `resolveCarouselFit(cfg)`, `CAROUSEL_DEFAULT_FIT = 'contain'`, `carouselFitPatch(fit)` → `{ fitMode: fit, fit: undefined, objectFit: undefined }`.
- `WidgetRenderer` (`ImageCarouselWidget`) and `NativeImageCarousel` both draw `resolveCarouselFit(config)` — Preview and the player share that path.
- `NativeImageCarousel` is also bundled for HTML boards (`scripts/homebuilder-carousel.tsx` → `public/templates/_native-image-carousel.js`, regenerated by `pnpm --filter web build` and committed). Those boards always pass `fitMode` (`media.<key>.fit`, else the slot's own cover/contain default), so their result is unchanged for `cover` / `contain` / `fill` / `stretch`; a non-fit string there (none was found) would now draw `contain` instead of being handed to CSS as-is.
- The bar reads `resolveCarouselFit(cfg)` and writes `carouselFitPatch(…)`. It toggles **cover ↔ contain** (the two choices Properties offers) instead of cycling cover → contain → fill.
- Properties is not edited. It reads `fitMode`, so the store now holds the true value: `useBuilderStore.init` passes each zone through `withCanonicalCarouselFit` (in `carousel-photos.ts`), which writes `resolveCarouselFit(cfg)` into `fitMode` for an IMAGE_CAROUSEL zone whose `fitMode` differs. It does not mark the design dirty or add an undo step. `seedDefaultConfig('IMAGE_CAROUSEL')` now seeds `{ fitMode: 'contain' }` so a new carousel agrees from the first click.

**How each saved shape is read (normalise on read — no migration, no API change):**

| Saved `defaultConfig` | Read as | Screen vs. before |
|---|---|---|
| no fit key at all | `contain` | unchanged (was `contain`) |
| `fitMode: X` (`contain`/`cover`/`fill`) | `X` | unchanged |
| `fitMode: 'stretch'` | `fill` | unchanged |
| `fitMode: X` plus `fit` / `objectFit` (e.g. the bug's "panel cover, then bar contain" board: `fitMode: cover, fit: contain, objectFit: contain`) | `X` (fitMode wins) | unchanged — the bar and Properties now both report `X` |
| `fit: Y` and/or `objectFit: Y`, no `fitMode` (saved by the old bar) | `fit` if valid, else `objectFit` | **changes when Y is `cover` or `fill`**: those drew `contain` before; they now draw the choice the old bar showed. `Y = contain` is unchanged. |
| invalid / empty / non-string value in a key | that key is skipped, next key, else `contain` | unchanged |

The explicit `fitMode` is written into the editor's copy when a design opens and reaches the database only when the operator next saves; the bar's write clears `fit` / `objectFit` so a saved board carries one answer. **Lead decision needed if you disagree with the last-but-one row:** the brief protects boards with *no explicit fit*; I treated the old bar's `fit`/`objectFit` as an explicit choice that must "keep working". If you want those screens frozen too, change `resolveCarouselFit` to ignore `fit`/`objectFit` (one line) — the tests in `carousel-fit.test.tsx` and the e2e "keeps its fill" test name the behaviour.

**What the operator now sees:** the bar's `Fit:` label, Properties' "Image fit" and the canvas agree; contain shows the whole portrait in the canvas, after reload and in Preview.

## Bug 3 — the carousel's file chooser opened below the visible screen

**Reproduced: yes.** Master, every viewport, both engines: the dialog's panel measured **48 px tall** (expected > 200). WebKit: an ordinary pointer click on `landscape.png` timed out (10 s); Chromium's click landed but stored nothing (bug 1).

**Cause, as found:** the reading in the report is right. The bar's own `AssetLibraryModal` rendered inside `BuilderBottomBar`'s root, whose `-translate-x-1/2` makes it the containing block for `position: fixed`. (The same trap was noted in the bar's "Add an image" comment in 2026-10.)

**Fix:** the bar no longer owns a chooser; Replace goes through the shell-mounted `MediaInsertPicker`, which now portals everything it draws (library, "which photo" step, busy toast) to `<body>`. The picker remembers the focused control when it opens and returns focus there when it closes (the library modal's own restore cannot cover the two-step path). Escape closes either step (the library already handled Escape at dialog level). The plain Image / Video / board-media pickers share the portal — same component, now positioned against the viewport whatever its ancestors do.

**What the operator now sees:** the chooser centred in the viewport; search, Close and the first library photo fully visible at 1440×1000, 1024×768 and 1280×720 (1920×1080 at 150 % zoom); Escape closes; focus is back on Replace image.

**Not tested: widths below 1024 px.** The desktop builder hides its bottom bar below 1024 px (at 960×640 the bar is `hidden`), so there is no carousel Replace control there to test.

## Tests

New:
- `apps/web/src/components/widgets/__tests__/carousel-fit.test.tsx` — 8 tests (reader + renderer via `WidgetPreview live`).
- `apps/web/src/components/template-builder/__tests__/carousel-photos.test.tsx` — 10 tests (list replace, picker incl. "which photo", Escape/Cancel, store normalisation).
- `apps/web/tests/e2e/builder-carousel-media.spec.ts` — 10 tests, real builder route, mocked API.

| | master (red) | branch (green) |
|---|---|---|
| Jest, behavioural blocks (run on master in temporary copies without the new-module imports) | 6 failed, 3 passed (the 3 passes are guards: today's no-fit `contain` and `fitMode` drawing) | — |
| Jest, the two new suites in full | both fail to load (`Cannot find module '../carousel-fit'` / `'../carousel-photos'`) | 18 / 18 |
| Jest, every suite that imports these modules (65 existing + the 2 new) | — | 67 suites, 589 tests passed |
| Chromium e2e | 10 failed / 10 | 10 passed / 10 |
| WebKit e2e | 10 failed / 10 | 10 passed / 10 |
| Same spec against the production build (`next start`) | — | Chromium 10/10, WebKit 10/10 |

No existing test was changed, skipped or deleted.

**Neighbouring builder specs** (`builder-media-editing`, `homebuilder-image-controls`, `builder-canvas-selection`, `builder-text-fixes`), production build, both engines: **68 passed, 4 failed** in each engine. The same 4 fail on **master `f234cadbb`** built and served the same way in this container (Chromium and WebKit, 4/4 identical), so they are not caused by this branch:
- `builder-media-editing.spec.ts:517` adapted portrait directory fills the screen (`fillsScreen` stays false);
- `homebuilder-image-controls.spec.ts:121` and `:210` ×2 (the board's `[data-imgslot="tour.image"] img` never appears within 20 s).
Also A/B'd: the `homebuilder-image-controls` failures are identical with master's `_native-image-carousel.js` swapped in. Cause not investigated (out of scope); worth a look by whoever owns those boards.

Guards: `check-inset-serialization.cjs` OK (0 confirmed landmines); `check-scene-css.cjs` OK; no `inset` or flex `gap` added under `widgets/` (the new chooser in `template-builder/` uses Tailwind `gap`; the builder is not Taurus-shipped). ESLint: new files clean; `BuilderShell.tsx` / `useBuilderStore.ts` / `WidgetRenderer.tsx` keep master's pre-existing counts exactly (37e/5w, 2e/0w, 92e/22w).

## Build and bundle

`npx tsc --noEmit -p apps/web`: clean. `pnpm --filter web build`: exit 0. `node apps/web/tools/check-bundle-budget.cjs`: **OK**. Largest chunk = the builder chunk (BuilderShell + PropertiesPanel + MediaInsertPicker), **211,279 bytes gzipped** (zlib level 9, the checker's method), ceiling 207,654 × 1.02 = 211,807. The same chunk on master `f234cadbb`, built in place: **210,991** → this branch adds **+288 bytes**, leaving 528 bytes of headroom (master had 816). The "which photo" dialog lives in its own lazily loaded chunk (`CarouselPhotoChooser.tsx`, `next/dynamic`) for exactly this reason; with it inline the chunk was 211,691 (+700, 116 bytes left). Removing the bar's own `AssetLibraryModal` and the `assetOpen` state offsets part of the rest.

## After merging `origin/master` 9489426e3

One production build of the merged tree: `tsc` clean, build exit 0, `check-bundle-budget` **OK** — largest gzip chunk is still the builder chunk, **211,631 bytes** (ceiling 211,807; master's growth since f234cadbb plus this branch's +288), total chunk bytes **21,312,233** (the checker prints 20.32 MB). i18n parity OK (8995 keys). Jest: 70 suites / 627 tests passed (my related set plus every test file the merge brought in). Browser, production build: `builder-carousel-media` + master's new `review-preview-truth` + `board-text-click-target` — Chromium 16/16, WebKit 16/16. Neighbour specs: Chromium 68 passed / the same 4 failed as on master; WebKit 68 passed / the same 4 failed as on master.

## Carry-over for the PropertiesPanel split / store-boundary batch

Merged with `origin/master` at `9489426e3` (merge commit, no conflicts). My hunks in the four files that batch rewrites, exactly (diff against `9489426e3`):

**`PropertiesPanel.tsx` — none. `BuilderCanvas.tsx` — none.**

**`useBuilderStore.ts` — three hunks:**
1. Imports, after `import { nameAfterEdit, nameFollowsLabel, nameForNewZone } from './zone-naming';`:
   ```ts
   import { withCanonicalCarouselFit } from './carousel-photos';
   import { CAROUSEL_DEFAULT_FIT } from '../widgets/carousel-fit';
   ```
2. `seedDefaultConfig`, a new case just before `case 'MUSIC_PLAYER':`:
   ```ts
   // A new carousel states the fit it draws (the shared default), so the
   // bar and Properties agree with the canvas from the first click.
   case 'IMAGE_CAROUSEL':    return { fitMode: CAROUSEL_DEFAULT_FIT };
   ```
3. `init`, the `zones:` line in the `set({ … })`:
   ```ts
   // A carousel's fit is read through the one shared reader as the design
   // opens, so Properties (which shows `fitMode`) reports what is drawn.
   zones: zones.map(z => withCanonicalCarouselFit({ ...z })),
   ```
   (was `zones: zones.map(z => ({ ...z })),`). It is a load-time read, not an edit to an existing zone, so it should stay outside the new edit boundary: no dirty flag, no undo step (pinned by `carousel-photos.test.tsx`, "opening a design reads each carousel fit…"). The picker's carousel replace calls `st.updateZone(zone.id, { defaultConfig: … }, true)` after its own `locked` check, so it goes through whatever boundary `updateZone` becomes.

**`WidgetRenderer.tsx` — two hunks:**
1. Import after `import { NativeImageCarousel } from './NativeImageCarousel';`: `import { resolveCarouselFit } from './carousel-fit';`
2. `ImageCarouselWidget`, the `NativeImageCarousel` config: `fitMode: config.fitMode || 'contain'` → `fitMode: resolveCarouselFit(config)`.

**Couplings the split will touch (not hunks of mine in those files, but they break if missed):**
- `MediaInsertPicker.tsx` imports `AssetLibraryModal` from `./PropertiesPanel` (unchanged line, pre-existing). When it moves to `AssetLibraryModal.tsx`, update that import.
- `__tests__/carousel-photos.test.tsx` and the existing `media-insert-hugs-picture.test.tsx` mock `'../PropertiesPanel'` for `AssetLibraryModal`; point the mock at the new module.
- This branch REMOVED `BuilderShell.tsx`'s own `AssetLibraryModal` import and usage (the carousel bar's private picker, and its `assetOpen` state); the split should not re-add it there.

## Unverified / left alone

- **On glass:** the player draws through `WidgetRenderer → NativeImageCarousel` (module graph + Jest render of `WidgetPreview live`). No real screen or APK was run.
- **Properties with a legacy `fill` board:** Properties offers only cover/contain, so for `fitMode: 'fill'` its select shows its first option. The bar reports `fill` truthfully. Fixing Properties' option list needs a `PropertiesPanel.tsx` edit — not done.
- **Themed carousels** (`config.theme`, and variants with their own `render`) never read a fit; unchanged.
- `BottomToolbar.tsx` (unmounted) still carries its own `fit || fitMode || 'cover'`; dead code, untouched.
- One-photo Replace skips the "which photo" step by design (one possible target).
