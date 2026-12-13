# Builder: scene-widget defaults split out of the widget modules (2026-12-12)

Branch `claude/builder-widget-defaults-split`, cut from master `d0892f441`. Not pushed; the Lead reviews, pushes and merges.

## Cause

`apps/web/src/components/template-builder/PropertiesPanel.tsx` imported one small constant (`DEFAULTS`) from each of 47 large scene widgets (16 `widgets/ms/`, 15 `widgets/fitness/`, 16 `widgets/hs/`). Every import pulled the whole widget module into the builder page's static chunks. Every other route loads those widgets on demand through `lazyWidget` in `widgets/widget-families.tsx`, so the builder shipped a second copy of each one.

## What moved

- **47 of 47 widgets** (ms 16, fitness 15, hs 16, landscape and portrait). `export const DEFAULTS` moved, text unchanged, into a sibling `<Widget>.defaults.ts`. That file has no runtime import of the widget, only `import type` for the config type. The widget file imports `DEFAULTS` back and keeps exporting it (`export { DEFAULTS };`), so existing imports and tests work as before. PropertiesPanel now imports from the `.defaults` modules.
  - Fitness widgets type `DEFAULTS` as `Record<string, string>`, so their defaults files need no type import.
  - The 8 hs portrait widgets type it as `Omit<Required<Cfg>, '__styles'>`, where `Cfg` is a local alias that is not exported. The alias (`type Cfg = HsXConfig;`) is copied into the defaults file, and `HsXConfig` is imported as a type from where the widget declares it. No widget's exports changed.
  - None of the 47 `DEFAULTS` objects refer to a helper, an asset or any other value in the widget module, so nothing was left behind.
  - Proof that no value changed: a script compared each original `DEFAULTS` statement (from `git show HEAD:`) with the new file. Result: 47 identical, 0 mismatches.
  - In the 15 fitness widgets, the existing `/* eslint-disable @typescript-eslint/quotes */ … enable` pair now surrounds `export { DEFAULTS };`. That is harmless. The new defaults files lint clean without it.
- **Step 2, same mistake elsewhere: fixed (pure moves, re-exported from the original module)**
  - `SHAPE_KINDS`: ShapeWidget.tsx → `ShapeWidget.kinds.ts`
  - `resolveMusicDisplay`: MusicPlayerWidget.tsx (22.7 KB source) → `MusicPlayerWidget.display.ts`
  - `US_TIMEZONE_OPTIONS`: hs/useHsLiveClock.ts → `hs/useHsLiveClock.timezones.ts`
  - After the build, the MusicPlayer widget module is in no builder chunk.
- **Step 2: found, not fixed**
  - `CTS_CUE_LABELS` (sports/CtsRibbonWidgets.tsx, 82 KB source): it is derived from `CUE_CATALOG`, whose entries hold the celebration components, so it is not a constant that moves cleanly. In the build, `CUE_CATALOG` exists in exactly one chunk (25,644 bytes), which is in the builder manifest. So it is not duplicated. It is only loaded eagerly by the builder.
  - `holidayFieldSchemaFor` / `getHolidayLiveFields` / `holidaySourceFor` (HolidayWidget.tsx, 96.6 KB source): `getHolidayLiveFields` reads a module-level cache that the mounted widget fills, so it is not a pure helper. Splitting it would move shared mutable state. Not done.
  - `searchIconNames` / `isValidIconName` (IconWidget.tsx): they depend on `iconNames` from `lucide-react/dynamic`, the same module as `DynamicIcon` (`iconNames = Object.keys(dynamicIconImports)`). Moving them saves nothing. The `lucide-react/dynamic` chunk in the builder is 59,150 bytes.
  - `SIGNAGE_TEMPLATES` (signage-templates.ts, 44 KB): the module is the data the builder needs. Nothing to split.
  - Other template-builder files: the remaining widget imports are small data/helper modules (under 25 KB source) or registry/picker modules (`v2/registry`, `variants-register`), which were out of scope. `StreamingSourceField.tsx` imports the `StreamingWidget` component itself, a 27.9 KB rendering use, so it was not touched.
  - Of the builder copies still duplicated after the change (10 modules ≥ 8 KB, 121,473 bytes), the largest are shared app modules: an API-client module (21,651 bytes), an AI-plan upsell (14,060), a screen-picker modal (13,919), `DecorationWidget`'s `DECORATION_VARIANTS` (11,668), a brand colour field (10,191), direct-upload (9,614), widget data samples (9,428), a time field (9,264) and an AI image modal (9,261). None is a scene widget.

## Numbers (one production build after the change, `pnpm --filter web build`, Turbopack)

| | before (Lead's build) | after |
|---|---|---|
| total bytes, `.next/static/chunks` | 21,338,958 | **21,070,465** (−268,493) |
| chunk count | 2,183 | 2,211 |
| builder copies of modules also shipped elsewhere (≥ 8 KB) | 55 modules, 1,296,694 B | **10 modules, 121,473 B** |
| largest chunk | (Lead has it) | `34_nc98onc4l8.js`, 878,264 B raw, 210,649 B gzip -9 (the budget tool reports 206 KB) |

`node apps/web/tools/check-bundle-budget.cjs`:
`Bundle budget: 2211 chunks, total 20.17 MB, largest 0.84 MB (34_nc98onc4l8.js), largest gzipped 206 KB (34_nc98onc4l8.js).` / `OK: bundle sizes within the ratcheted ceiling.`
The total is 250,535 bytes under the 21,321,000-byte limit. The baseline file was not touched.

**Why the total fell by only 268 KB, not 1.3 MB.** The builder's initial load lost about 1.17 MB of widget code. But Turbopack emits a separate builder-specific async chunk for each widget the builder now loads on demand. The builder's chunk group already holds some of each widget's dependencies (the `.defaults` module, the stage, `scene-css`), so its async chunk differs from the one other routes use. Measured: 65 modules ≥ 8 KB (1,194,867 bytes) sit both in an async chunk reachable from the builder's static chunks and in another route's chunk. Example, MS Homeroom:
- The widget module is in 2 chunks: `0hezy9dw664kp` (46,940 B), loaded by the builder's own `import()` in `1t52v_w3x06kb`, and `2w96osb_wpphb` (50,802 B), loaded by the other routes' loaders.
- Neither chunk is in the builder page's `page_client-reference-manifest.js`.
- Its defaults module is in the builder's static chunk `0_h3j9bwr4l6-` and in the 6,758 B chunk `1j6yogft9u1b-`.

So the widget is now on demand in the builder, but the bundle still holds two on-demand copies of it, one per loader context. The brief expected exactly one chunk. Removing the second copy is a chunk-grouping problem, not an import problem. It was not attempted here.

## Checks

- `NODE_OPTIONS=--max-old-space-size=4096 npx tsc --noEmit -p apps/web`: clean, exit 0.
- Web jest, `--maxWorkers=2`, run while the machine was loaded: the whole `src/components/template-builder` dir, `widgets/fitness`, `widgets/sports`, `templates/__tests__`, and the widget suites `fitness-livetv-embed-guard`, `external-html-pos-bindings`, `external-html-text-style-sender`, `variants-registry-elements` (imports `DEFAULTS`), `brand-identity-render`, `music-player-display` (`resolveMusicDisplay`), `scene-css`, `scene-css.corpus`, `widget-clock-contract`, `board-clock-relative-copy`, plus `lib/__tests__/sentry-client-options`.
  - Result: 137 suites, 136 passed, 1 failed. 1,376 tests, 1,375 passed, 1 failed.
  - The failure was `homebuilder-image-controls.test.tsx`, "reads a saved native slide list…": a `findByText('custom.jpg')` timed out. That is an ExternalHtml test, not touched by this change.
  - Re-run alone (`--maxWorkers=1`): 5 of 5 passed.
- `check-scene-css.cjs`: OK (237 `<style>` tags across 169 widget files).
- `check-inset-serialization.cjs`: OK (737 files scanned, 0 confirmed landmines, 92 non-uniform-but-safe, 5 conservative flags).
- Taurus grep from rule 10 of `apps/web/CLAUDE.md`: 21 hits. All are in files this change does not touch (comments and longhand fallbacks in player/KioskSplash/HsStage/monetize-music-tiles). The diff adds 0 lines containing `inset` or `gap`.
- `check-i18n-parity.cjs`: OK (8,970 keys in en/es/zh).
- ESLint: the new `.defaults.ts` files are clean. Error and warning counts on the edited widget files and PropertiesPanel are the same as on HEAD (spot-checked 4 files).
- Browser, new spec `apps/web/tests/e2e/builder-scene-widget-defaults.spec.ts`. It opens the builder on a template with one `MS_HOMEROOM` zone (API mocked) and asserts three things: the canvas shows the widget's default copy ("Home of the Otters"), selecting the zone works, and the Properties form shows the default "Westridge Middle" as a field placeholder.
  - Chromium: passed (2.0 min, cold compile).
  - WebKit: the first two runs failed with the builder never painting. The dev server was taking 2.8 min per request during cache compaction, and the kernel log shows OOM kills of chrome-headless and a next-server around then.
  - To check, the existing `builder-canvas-selection.spec.ts` B11 was run in WebKit. It also failed on this branch at that point. It then passed with master's `src` swapped in, and passed again on this branch.
  - The new spec then passed in WebKit (24.7 s).

## Unverified

- That chunk-level duplication across loader contexts existed for these widgets before this change. No before build was run, so before/after per-chunk composition is not compared.
- On-glass behaviour on players: there is no rendering, CSS or JSX change, and only constants moved, but no device was run.
- CI.

---

# Part 2 (2026-12-13): PropertiesPanel carve, behind `next/dynamic`

Merged `origin/master` (f234cadbb) first, then carved. The largest gzipped chunk was PropertiesPanel's own chunk, and that file alone set it. So any edit to it failed the required bundle check.

## What moved

Every move is a whole top-level declaration, text unchanged, plus an `export` keyword where another module needs the name.
- **Proof the moves are complete:** every line removed from PropertiesPanel was found in the new files. 5,086 lines removed, 0 missing.
- **Mount lines:** each lazy editor keeps its name in PropertiesPanel as `const X = dynamic(() => import('./X').then(m => ({ default: m.X })), { ssr: false, loading: () => null })`, written where the function was. So `ContentFields` is not edited at all.
- **Merge-friendly diff:** PropertiesPanel's diff is 17 added lines (imports, re-exports, mounts) and pure deletions.
  - Under git's histogram/patience diff it reads cleanly. The default myers display realigns the hunks confusingly. merge-ort uses histogram.
  - The TOUCH_MENU `ListItemsEditor` fields array inside `ContentFields` was not moved. Only the `ListItemsEditor` definition moved, re-exported under the same name.

**Lazy leaves (each its own module, loaded on demand):**

| Module | Moved declarations | Chunk |
|---|---|---|
| `ExternalHtmlTextEditor.tsx` | the editor + KioskActionRow, RepeatCountField, QrUrlField, SettingCheck, PosItemBindField/Controls, the board-key constants | `2lu8hzt5__ona.js` 35,162 B / 10,891 gzip-9 |
| `AssetLibraryModal.tsx` | AssetLibraryModal + TabButton. The `AssetLibraryModal` name exported from PropertiesPanel and from `properties-panel-fields` is now the dynamic wrapper. BuilderShell and MediaInsertPicker are unchanged. | |
| `WeekMenuEditor.tsx` | WeekMenuEditor + LunchEmojiPicker + cafe types | `1ubjk3wa87bwj.js` 7,836 B / 2,744 |
| `MenuMatchReport.tsx` | | `224xftl-s6ry2.js` 5,514 B / 2,450 |
| `PosDriverPicker.tsx` | | |
| `HolidayPanelExtras.tsx` | | |
| `SportsVenueEditor.tsx` | | |
| `ContentFieldEditors.tsx` | CustomColumnPicker, HolidayMediaFields, IconPickerField, PhotosArrayField, StreamingChannelPickerField, MenuCardsField, PosCategoryPickerField, WeatherOverrideAdvanced | `221su36lcrj0p.js` 16,503 B / 5,240 |
| `ScheduleTimeEditors.tsx` | BellScheduleEditor, BusinessHoursField, PeriodsEditor | `08sg_3wr1qvir.js` 8,253 B / 2,138 |

**Light shared modules (static, imported by PropertiesPanel and by the lazy leaves; they never import PropertiesPanel):**
- `properties-panel-fields.tsx`: label helpers, StyleableField/AreaField, Setting*, TextAreaField, ToggleField, AssetPickerField, AssetListPickerField, PhotoPlaybackFields, VideoThumb, resolveAssetUrl, and the AssetLibraryModal dynamic wrapper. Chunk `1_5r4irgrs_la.js` 38,943 B / 11,975.
- `properties-panel-list-fields.tsx`: GameBindField, SourcedField, parseTypedNumber, ColorField, ListItemsEditor, StringListEditor, re-exported from PropertiesPanel. Chunk `1-jk7h1zj35vx.js` 37,981 B / 10,462.
- `panel-time-field.tsx`: PanelTimeField, useCoarsePointer.

**Kept in PropertiesPanel because a Jest test renders them synchronously and the test was not changed:** MainScoreboardFields, ScheduleRowsField, DayHoursField, YouAreHereField. TemplateProperties and TapActionEditor were not moved because they render on every selection or with no selection; loading them on demand would flash the panel.

**Leaf proof:** a script (kept out of the repo) computed each piece's transitive top-level dependencies inside PropertiesPanel. It refused any move where a lazy module would need something still in PropertiesPanel. Shared dependencies went to the light modules.

**Loading state:** every `loading` is `null`. What the operator sees on a slow connection:
- **Modal:** nothing until the chunk arrives, then the modal, the same as it opens today. The first open per session waits for the chunk; after that it is cached.
- **External-HTML editor:** before its board fetch it rendered an empty `space-y-3` box, so `null` matches.
- **Per-widget editors:** the section appears when its chunk lands, on the first selection of that widget type only.

Nothing is prefetched.

## Numbers

All builds were `pnpm --filter web build`; the bundle numbers come from `node apps/web/tools/check-bundle-budget.cjs` (gzip level 9), and the chunk bytes are from the same files.

| | Before carve (part 1 build) | After carve (merged master) |
|---|---|---|
| Largest chunk by gzip | `34_nc98onc4l8.js` (PropertiesPanel) 878,264 raw / **210,649** gzip-9 | `2f2e5jf1s24dr.js` (a shared all-routes chunk, not the builder) 793,188 / **179,600** |
| PropertiesPanel's chunk | the one above | `37udydw6xinnc.js` 737,850 / **174,993** |
| Total | 21,070,465 (old master) | 21,271,726 (2,222 chunks) |

The budget tool's line: `Bundle budget: 2222 chunks, total 20.29 MB, largest 0.76 MB (2f2e5jf1s24dr.js), largest gzipped 175 KB (2f2e5jf1s24dr.js).` / `OK`.
- **Largest chunk:** down 31,049 B gzip. Headroom to the 211,807 ceiling is now 32,207 B.
- **PropertiesPanel's own chunk:** down 35,656 B gzip. It can grow 36,814 B before it hits the ceiling.
- **Floor:** the largest chunk can't go lower without touching the shared chunk `2f2e5jf1s24dr.js`, which is out of scope.
- **Mid-way build (after the first six moves only):** PropertiesPanel's chunk was 187,014 gzip-9 and the total 21,190,719. The later moves bought the last ~12 KB gzip.
- **Cost in total bytes:** about +81 KB. New chunk boundaries duplicate small modules (lucide icons, the colour picker) across chunks.
- **Total headroom is now 49,274 B** under 21,321,000. That is the tighter ceiling now; watch it.

## Checks

- **`tsc --noEmit -p apps/web`:** clean.
- **Jest `src/components/template-builder` (`--maxWorkers=2`):** 108/108 suites, 1,017/1,017 tests.
  - The two AssetLibraryModal suites now import the modal from `../AssetLibraryModal` rather than `../PropertiesPanel`. This follows how the BrandKitPanel suites test BuilderShell's dynamic panel; no assertion changed.
- **ESLint:** errors across PropertiesPanel and the new files are 127, the same as HEAD. Warnings went from 20 to 83, almost all unused imports left in PropertiesPanel on purpose so the diff stays block moves. A follow-up can prune them once the parallel PropertiesPanel branches land.
- **`check-i18n-parity`:** OK. **`check-scene-css`:** OK.
- **Browser** (dev server, one project at a time, `--workers=1`):
  - **Board text editor:** `ai-board-builder-edit.spec.ts`, Chromium 2/2, WebKit 2/2.
  - **Media library modal:** `builder-media-editing.spec.ts -g "media starts at the top"` opens and closes the library. Chromium 1/1, WebKit 1/1.
  - **Moved widget editor:** new `builder-lazy-widget-editor.spec.ts` covers the cafeteria WeekMenuEditor: loads the saved item, renames it, adds an item, opens the emoji picker. Chromium 1/1 (its first run failed on a spec selector, fixed to match by placeholder), WebKit 1/1.

## Not run

- The full cross-browser suite.
- CI.
