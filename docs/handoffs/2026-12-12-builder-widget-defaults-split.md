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
