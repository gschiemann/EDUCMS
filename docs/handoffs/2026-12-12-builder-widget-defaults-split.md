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
- **Proof the moves are complete:** every line removed from PropertiesPanel was found in the new files. After the reshape: 3,374 lines removed, 0 missing (24 differ only by an added `export`).
- **Mount lines:** each lazy editor keeps its name in PropertiesPanel as `const X = dynamic(() => import('./X').then(m => ({ default: m.X })), { ssr: false, loading: () => null })`, written where the function was. So `ContentFields` is not edited at all.
- **Merge-friendly diff:** PropertiesPanel's diff is 13 added lines (imports, re-exports, mounts) and pure deletions.
  - Under git's histogram/patience diff it reads cleanly. The default myers display realigns the hunks confusingly. merge-ort uses histogram.
  - `ListItemsEditor` and its fields stay in PropertiesPanel (see "Reshape" below).

**Lazy leaves (each its own module, loaded on demand):**

| Module | Moved declarations | Chunk |
|---|---|---|
| `ExternalHtmlTextEditor.tsx` | the editor + KioskActionRow, RepeatCountField, QrUrlField, SettingCheck, PosItemBindField/Controls, the board-key constants | `2lu8hzt5__ona.js` 35,162 B / 10,891 gzip-9 |
| `AssetLibraryModal.tsx` | AssetLibraryModal + TabButton. The `AssetLibraryModal` name exported from PropertiesPanel and from `properties-panel-fields` is now the dynamic wrapper. BuilderShell and MediaInsertPicker are unchanged. | |
| `WeekMenuEditor.tsx` | WeekMenuEditor + LunchEmojiPicker + cafe types | `1ubjk3wa87bwj.js` 7,836 B / 2,744 |
| `MenuMatchReport.tsx` | | `224xftl-s6ry2.js` 5,514 B / 2,450 |
| `PosDriverPicker.tsx` | | |
| `HolidayPanelExtras.tsx` | | |

**Light shared module (static, imported by PropertiesPanel and by the lazy leaves; it never imports PropertiesPanel):**
- `properties-panel-fields.tsx`: label helpers, StyleableField/AreaField, Setting*, TextAreaField, ToggleField, AssetPickerField, AssetListPickerField, PhotoPlaybackFields, VideoThumb, resolveAssetUrl, and the AssetLibraryModal dynamic wrapper. Chunk `1_5r4irgrs_la.js` 38,943 B / 11,975.

**Kept in PropertiesPanel because a Jest test renders them synchronously and the test was not changed:** MainScoreboardFields, ScheduleRowsField, DayHoursField, YouAreHereField. TemplateProperties and TapActionEditor were not moved because they render on every selection or with no selection; loading them on demand would flash the panel.

**Leaf proof:** a script (kept out of the repo) computed each piece's transitive top-level dependencies inside PropertiesPanel. It refused any move where a lazy module would need something still in PropertiesPanel. Shared dependencies went to the light modules.

**Loading state:** every `loading` is `null`. What the operator sees on a slow connection:
- **Modal:** nothing until the chunk arrives, then the modal, the same as it opens today. The first open per session waits for the chunk; after that it is cached.
- **External-HTML editor:** before its board fetch it rendered an empty `space-y-3` box, so `null` matches.
- **Per-widget editors:** the section appears when its chunk lands, on the first selection of that widget type only.

Nothing is prefetched.

## Reshape: the total is the tighter ceiling now

The first carve commit moved 11 modules and cost about 81 KB of total bytes. A follow-up commit put the last five back into PropertiesPanel, text unchanged: `ContentFieldEditors`, `ScheduleTimeEditors`, `SportsVenueEditor`, `properties-panel-list-fields` and `panel-time-field`. The six lazy leaves in the table above stay.

**Which moves cost total bytes, and why.** A dependency leaves the builder's initial chunks when the last static user of a module moves behind `next/dynamic`. Then each builder-context async chunk that also needs that module carries its own copy. Before, those chunks found it in the parent. Measured by putting moves back one group at a time (same source, pre-merge):

| Move | Module it pushed out of the initial chunks | Effect | Total bytes |
|---|---|---|---|
| `SportsVenueEditor` | `sports-venue-editor.ts`, and through it `widgets/v2/sports-venue-data.ts` (7,448 B) | the data module went from 1 copy to 9 (8 sports-widget chunks plus 1) | +61,772 |
| `HolidayMediaFields`, `IconPickerField` (in `ContentFieldEditors`) | `HolidayWidget` and `IconWidget` | a new holiday chunk for the builder's async editors | +12,148 |
| the rest of `ContentFieldEditors`, `ScheduleTimeEditors`, `panel-time-field` | none | Next's dynamic-import runtime (10 modules, about 4,830 B) went from one shared chunk for the two playlists pages to one copy each. The rest is per-chunk wrapper overhead | +7,083 |
| `properties-panel-list-fields` | none | | −4 (none) |

**Points on the curve** (one production build each; `bundle-bytes.cjs` numbers):

| Variant | Total | Largest gzip chunk |
|---|---|---|
| all 11 moves (carve commit, pre-merge) | 21,271,726 | 179,600 (shared chunk; PropertiesPanel 174,993) |
| 11 minus SportsVenueEditor/HolidayMediaFields/IconPickerField/list-fields (pre-merge) | 21,197,802 | 183,438 (PropertiesPanel) |
| **six moves (chosen, pre-merge)** | **21,190,719** | **187,014 (PropertiesPanel)** |
| six moves, merged with master 9489426e3 | **21,197,938** | **187,358 (PropertiesPanel)** |

On the same pre-merge source, the chosen point is 81,007 bytes under the carve commit. The cost is 7,414 B more gzip on PropertiesPanel's chunk than the full carve. After the merge: 123,062 B under the 21,321,000 total ceiling and 24,449 B under the 211,807 gzip ceiling. Master's merged changes added 7,219 B to the total and 344 B gzip to PropertiesPanel's chunk.

The budget tool's line after the merge: `Bundle budget: 2218 chunks, total 20.22 MB, largest 0.76 MB (19vkd3rffcj66.js), largest gzipped 183 KB (19vkd3rffcj66.js).` / `OK`.

**To get the rest back without that cost:** keep a static use of a module in PropertiesPanel when a lazy editor would otherwise take it away from the canvas widgets. Or move the widgets' shared data (`sports-venue-data`) to a module the builder imports up front.

### Top 20 modules by bytes wasted in duplicate copies, all chunks (report only, merged build)

Waste = (copies − 1) × size. Across the whole build, 2,708 modules have more than one copy, wasting 6,396,494 bytes.

| Waste | Copies × size | Module | Example chunks |
|---|---|---|---|
| 177,072 | 32 × 5,712 | `widgets/hs/useHsLiveClock.ts` | `0-xpeak0s0jk2`, `00d3k7x__odim`, `0194hvvtwjok2` |
| 116,424 | 67 × 1,764 | `widgets/lib/useLiveTemplateData.ts` (date formatters) | same family of widget chunks |
| 105,012 | 10 × 11,668 | `DecorationWidget`'s `DECORATION_VARIANTS` | `0b6xs2zfpozqb`, `0yyhizbyci4by`, `1g4adf7-k2kts` |
| 96,906 | 94 × 1,042 | `widgets/hs/HsStage.tsx` | `0-xpeak0s0jk2`, `00d3k7x__odim`, `0194hvvtwjok2` |
| 86,886 | 7 × 14,481 | `widgets/sports/SportElementWidgets.tsx` (tier fonts) | `0ccwwlb81m9nq`, `0fsc7lfgcjxri`, `1jgl6o6i4_1mi` |
| 86,800 | 6 × 17,360 | `lib/designer-safe-srcdoc.ts` | `0-nlpcak82aph`, `0cp1aiehkm49h`, `0ogvpxeegp_7e` |
| 79,040 | 20 × 4,160 | `widgets/themes/FitText.tsx` | `052594rdbja21`, `0992f72gzr6dr`, `0dp6tm9_22quu` |
| 74,523 | 4 × 24,841 | the swim/meet board (`SwimDiveWidgets` / `StadiumMeetBoardWidget`) | `0r07xfrot02b4`, `0xdghw9ox2p27`, `1bf4okz1qc6sv` |
| 73,108 | 15 × 5,222 | `widgets/sports/cts-fields.ts` | `0-av-yu290khm`, `0-px9izlz56p5`, `062fr1y2407b1` |
| 68,106 | 4 × 22,702 | the `buffer` polyfill | `05-bkbkxb1hoh`, `18n1z2d320kc7`, `1o0nqj2nl668v` |
| 67,298 | 8 × 9,614 | `lib/direct-upload.ts` | `0xkxz8ym6nrek`, `1e17c37saa_vl`, `1ouc883khzkr4` |
| 62,455 | 6 × 12,491 | `widgets/v2/_shared/sports-situational.tsx` | `057ejhmg8gp3o`, `0883w2z-hpkdz`, `0h2gy1_fdgjbm` |
| 52,676 | 27 × 2,026 | `widgets/WidgetEmptyState.tsx` | `0-nlpcak82aph`, `02_j0ttbv-_b1`, `049wxemig1j8_` |
| 49,440 | 2 × 49,440 | `MsFieldnotesWidget` | `0lv48otc9tsql`, `13jqcmydk54mr` |
| 48,888 | 3 × 24,444 | `MsArcadePortraitWidget` | `1bb-rmcca0fc7`, `1p1mwb0zi_zlx`, `2afspiox_8fqw` |
| 47,241 | 4 × 15,747 | `widgets/sports/SportElementWidgets.sports.tsx` | `19f7z59n7sawx`, `1jgl6o6i4_1mi`, `22t1wssgfk2gg` |
| 47,019 | 2 × 47,019 | `MsPlaylistPortraitWidget` | `1vgv1shkli1xd`, `30epes7uor35r` |
| 46,320 | 6 × 9,264 | `components/ui/date-field.tsx` | `0io-974su1j41`, `0xkxz8ym6nrek`, `1u2g-y9p3du50` |
| 45,225 | 6 × 9,045 | `components/settings/shell/primitives.tsx` | `02_iy5efjuo14`, `09atyrbviz5a9`, `1r4rgcbgidvgf` |
| 43,792 | 2 × 43,792 | `MsHomeroomWidget` | `0hezy9dw664kp`, `2w96osb_wpphb` |

The module names come from string literals matched back to the source. The ids are Turbopack's and change per build.

## Numbers (original carve, kept for the record)

| | Before carve (part 1 build) | After the 11-move carve (merged f234cadbb) |
|---|---|---|
| Largest chunk by gzip | `34_nc98onc4l8.js` (PropertiesPanel) 878,264 raw / **210,649** gzip-9 | `2f2e5jf1s24dr.js` (a shared all-routes chunk) 793,188 / **179,600** |
| Total | 21,070,465 (old master) | 21,271,726 |

## Checks

After the reshape and the merge of master 9489426e3:
- **`tsc --noEmit -p apps/web`:** clean.
- **Jest `src/components/template-builder` (`--maxWorkers=2`):** 110/110 suites, 1,037/1,037 tests.
  - The two AssetLibraryModal suites import the modal from `../AssetLibraryModal` rather than `../PropertiesPanel`. This follows how the BrandKitPanel suites test BuilderShell's dynamic panel; no assertion changed.
- **Browser** (dev server, one engine at a time, `--workers=1 --trace off`):
  - **Board text editor:** `ai-board-builder-edit.spec.ts`, Chromium 2/2, WebKit 2/2.
  - **Media library modal:** `builder-media-editing.spec.ts -g "media starts at the top"`, Chromium 1/1, WebKit 1/1.
  - **Moved widget editor:** `builder-lazy-widget-editor.spec.ts` covers the cafeteria WeekMenuEditor: loads, renames and adds an item, opens the emoji picker. Chromium 1/1, WebKit 1/1.
- **Earlier, on the 11-move carve:** ESLint errors unchanged at 127, `check-i18n-parity` OK, `check-scene-css` OK.

## Not run

- The full cross-browser suite.
- CI.

---

# Part 3 (2026-12-13): Position & size number fields — save and undo (owner-reported)

**Base:** `lead/train-466` at 1bee87b59, which includes the store's single edit boundary (`commitZoneEdits`, no-op writes leave no history).

## 1. Ctrl/Cmd+S with a number field focused saved the previous value — fixed

- **Cause:** `NumField` (PropertiesPanel) keeps what the operator types as a local draft and writes it only on blur or Enter. A keyboard save never moves focus, so the save read the old value from the store while the field showed the new one.
- **Fix:** a new module, `pending-field-commit.ts`.
  - A field registers a commit function while it holds a draft.
  - `commitPendingFieldEdits()` writes every draft through the field's normal path (same clamping, same single undo step) and leaves focus where it is.
  - An invalid draft is corrected exactly as a blur would correct it, so the save carries the value the field then shows. Example: 150 in X becomes 100, then 70 for a 30%-wide layer. An empty field shows and keeps its old value.
- **Call sites in `BuilderShell.tsx`:** each is one line, so the save-body rewrite on another branch can merge around them.
  - The first statement of `handleSave`: `commitPendingFieldEdits(); // a focused field's typed value is part of this save`.
  - In the Ctrl/Cmd+S branch, after `if (e.repeat) return;`: `commitPendingFieldEdits(); // also before Save As / Save to my templates`. This also covers Ctrl+Shift+S and the starter-template path.
  - Plus the import. The Save button already blurred the field before its click; it now also goes through the top of `handleSave`.
- **Wired today:** `NumField`, which covers X, Y, width, height (percent and pixel modes), rotation, opacity and every other `NumField` in the panel.
- **Not wired yet, same pattern:** other draft-on-blur fields in the builder could register the same way if they show the same symptom. These are `ControlledUrlInput` in `properties-panel-fields.tsx` and the draft inputs in PropertiesPanel around the `onBlur={() => { if (draft !== value) onChange(draft); }}` editor.

## 2. Enter then two Undos — does not reproduce on this base

On 1bee87b59, Enter, Tab and a click away are each one undo step, Redo restores in one step, and typing the value already there is no step and leaves the template clean. Tested for X, width and opacity, plus X in pixel mode, in Jest, Chromium and WebKit. The tests passed before any change.

The cause was the double write: Enter committed, then the blur that Enter triggers committed again. The store's no-op boundary now drops that second write. `NumField` no longer writes twice anyway: Enter only blurs, and the blur commits once. The new tests pin the behaviour.

## Tests

- **`__tests__/number-field-commit.test.tsx`** (29 tests). It mounts the real Properties panel next to `BuilderShell` with the API mocked.
  - Save path: Ctrl+S and Cmd+S; clean and already-dirty templates; X/Y/width/height in percent and pixel modes; rotation; opacity; the toolbar Save while focused; out-of-range and empty drafts; no re-dirty on a later blur.
  - Undo path: Enter, Tab and click away for X, width and opacity; Redo; equal value.
  - Before the fix, the 16 save tests failed and the 13 undo tests passed.
- **`tests/e2e/builder-number-field-commit.spec.ts`** (4 tests).
  - Before the fix: Chromium 3 failed and 1 passed; WebKit 3 failed and 1 passed. The undo test passed both times.
  - After the fix: Chromium 4/4, WebKit 4/4. `builder-lock-redo.spec.ts` (which uses the same fields): 2/2 in each engine.
- **`tsc --noEmit -p apps/web`:** clean.
- **Jest `src/components/template-builder`:** 118/118 suites, 1,181/1,181 tests.
- **ESLint on PropertiesPanel and BuilderShell:** the same counts as the base.
- **Strings:** none changed.
- **Production build** (`bundle-bytes.cjs`):
  - Total: 21,226,077 (94,923 under the ceiling).
  - Largest gzip: 191,557 (20,250 under).
  - The base 1bee87b59 was not built separately, so this change's own share is not isolated. It adds about 40 lines of source.

# Part 4 (2026-12-13): text still being typed is unsaved work (owner-reported)

**Base:** `lead/batch-3` at 1284a4410.

**The report:** "Text still being typed on the canvas has no draft and no reload warning."

## Cause

- **Canvas text** (`beginInlineTextEdit`, `src/lib/inline-text-edit.ts`) holds the typed text in the `contenteditable` until blur, Enter or Escape. Until then the store did not change:
  - `isDirty` stayed false, so the Save button stayed disabled and `beforeunload` was not armed;
  - the autosave scheduler saw nothing, so no draft was written;
  - a reload lost the text with no warning.
- **Ctrl/Cmd+S already worked:** the editor's own chord handler commits and then lets the key bubble to the save. The Save button could not be clicked, because it was disabled.
- **Two Properties fields hold text until you leave them and showed the same loss:**
  - `ControlledUrlInput`, the URL box of every `AssetPickerField` (image and video pickers);
  - `SmartLocationField`, the weather location box.
  - In both, typing did not mark the template unsaved, and Ctrl+S saved the old value.

## Fix

- **Store** (`useBuilderStore.ts`): `textInProgress` / `textInProgressBase`, set by `noteTextInProgress(zoneId, config)` and cleared by `endTextInProgress(cancelled)`.
  - Written with the raw setter: no history entry. `isDirty` becomes true and `editRev` advances, so a save already in flight cannot mark the template clean.
  - Cancelling (Escape, or text that ends as it began) restores the clean state only if the typing alone made the template unsaved and nothing else changed meanwhile (`zones`/`meta` identity).
  - A call with no zone and no config (a Properties field) marks the template unsaved without a draftable value, and never replaces canvas text's value.
- **`inline-text-edit.ts`:** an optional 4th argument of hooks: `onStart(commitNow)`, `onInput(text)`, `onFinish(committed)`. Without hooks it behaves exactly as before.
- **`BuilderZone.enterFieldEdit`:**
  - each keystroke records the zone's whole config with the typed text in it;
  - the first keystroke registers the edit's commit with `pending-field-commit.ts`, so a save (toolbar, Put on screen, any `handleSave`) commits the text first, as one undo step;
  - finishing the edit unregisters it and calls `endTextInProgress`.
- **`BuilderShell` autosave:**
  - the draft snapshot applies `textInProgress`, so the draft holds the typed text;
  - a change to it schedules a write;
  - cancelled typing that was the only unsaved thing removes this session's draft.
- **Properties fields:** a new hook, `held-text-field.ts` (`useHeldTextField(draft !== value, commit)`), used by `ControlledUrlInput` and `SmartLocationField`. While the draft differs from the stored value, it registers a pending commit and marks the template unsaved.
- **No strings changed. No API change.**

## Reach: what is and is not covered

- **Native canvas text widgets** (every `[data-field]` edited in place): covered. The draft carries the typed text and a reopen offers it.
- **Properties URL and location boxes:** unsaved indicator, leave warning and save-commits-first are covered. **The autosave draft does not carry their typed text**: it holds the last written state, so the draft is only scheduled by other changes. Canvas text is the only typing with a draftable value.
- **Generic HTML boards** (inject-shim-v2, click shim, kiosk shim): the shims only post `educms-field-click`, and the text is edited in Properties `TextField`/`StyleableField`. Those write on every keystroke inside one transaction, so they were already protected. Nothing to change.
- **Corporate directory boards — NOT covered:**
  - `scripts/directory-text-edit.ts` runs `beginInlineTextEdit` inside the null-origin sandboxed iframe and posts `arc-directory-text-change` only on commit.
  - The parent cannot read text still being typed there, and Ctrl/Cmd+S pressed inside the iframe never reaches the parent window.
  - Covering it needs a shim protocol change: a new in-progress message type, a parent-side handler in `DirectoryBoardEditor.tsx`, a key relay for the save chord, and a re-sync with `scripts/sync-directory-text-edit.cjs`. That re-sync rewrites every directory board and the hashes in `docs/templates/corporate-directory-touch-install-manifest.json`. Not done here.
  - The boards' bundled editor was not re-synced. It still runs the previous `inline-text-edit.ts`, which behaves the same because the new hooks are optional. No check compares the bundled copy with the source.
- **Also holds a draft and is not wired for the unsaved state: `NumField`.** Part 3 made its draft save-commits-first, but typing a number still does not light the indicator until you leave the field. `useHeldTextField` would cover it in one line. Left for a decision.

## Found and fixed during the work

`BuilderZone`'s `setByPath` returns a patch (only the edited key), not the whole config. My first version stored that patch as the in-progress config, so the draft's text zone lost every other setting (colour, size and so on). The Jest test now pins the whole config, and it failed before the correction.

## Tests (red, then green)

- **`__tests__/canvas-text-unsaved.test.tsx`** (7 tests). It mounts the real `BuilderShell`, `BuilderCanvas` and `BuilderZone`; the widget body is a stub with a `[data-field]`.
  - Covers: the owner's steps (unsaved, `beforeunload` stopped, `hasUnsavedWork()`, draft after 3.5 s offered on reopen with the whole config); Ctrl+S as one undo step; `commitPendingFieldEdits()`; Escape restoring a clean state; Escape keeping other unsaved edits; Enter as one undo step; opening without typing changes nothing.
  - Red: 2 failed, 5 passed. Green: 7/7.
- **`__tests__/held-text-fields-unsaved.test.tsx`** (8 tests, 4 per field). It mounts the real Properties panel next to `BuilderShell`.
  - Covers: typing marks the template unsaved and arms the warning; Ctrl+S saves the typed text as one undo step; typing back to the original and leaving restores a clean state; leaving writes once.
  - Red: 4 failed (the unsaved state and Ctrl+S, for each field), 4 passed. Green: 8/8.
- **`tests/e2e/builder-canvas-text-unsaved.spec.ts`** (4 tests).
  - Covers: the owner's steps (Save button enabled; `beforeunload` stopped; a localStorage draft with the typed text; a real reload raises a `beforeunload` dialog; the reload offers the draft; Restore brings the text back); Ctrl/Cmd+S; the Save button while typing; Escape.
  - Red against the base: Chromium 3 failed / 1 passed, WebKit 3 failed / 1 passed. Ctrl+S passed both times.
  - Green: Chromium 4/4, WebKit 4/4.
- **`tests/e2e/builder-number-field-commit.spec.ts`:** its mock recorded only PUT `/zones`, and since batch 3 the editor saves with one PUT to `/document`. Updated to record both, as `builder-text-fixes.spec.ts` does. No assertion changed.
- **Related e2e:** `builder-text-fixes` 4/4, `builder-number-field-commit` 4/4 and `builder-lock-redo` 2/2, in both Chromium and WebKit.
- **Jest `src/components/template-builder`:** 126/127 suites, 1,332/1,333 tests. The one failure is `carousel-photos.test.tsx` "a board saved by the old bar (objectFit + fit) reads as its choice", which fails the same way on the base 1284a4410 without this work.
- **`src/lib/__tests__/inline-text-edit.test.ts`:** 7/7.
- **`tsc --noEmit -p apps/web`:** clean.
- **ESLint on changed files:** the same counts as the base. The new files are clean.
- **Production build** (`bundle-bytes.cjs`):
  - Total: 21,244,282 (76,718 under the ceiling).
  - Largest gzip: 194,622 (17,185 under).
  - The base was not built separately.

## Unverified

- Real Safari and real Chrome were not tried; Playwright Chromium and WebKit were.
- No touch device was tried.
- No browser spec covers the two Properties fields; Jest covers them.
- The directory-board limit above was read from the code, not exercised in a browser. `DirectoryBoardEditor.test.tsx` passes inside the template-builder Jest run above.
