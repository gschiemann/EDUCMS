# 2026-12-12 — Template builder: canvas fit, zoom scroll and selection (owner-reported bugs)

Branch `claude/builder-canvas-selection` (not pushed). Built on top of the unmerged
`claude/editor-save-integrity` and `claude/template-duplicate-pages`, plus `origin/master`
at `43d23f4f2` (keeps `rotated-bounds.ts` and `builder-shortcuts.ts`; one trivial conflict
in BuilderShell's keyboard-effect dependency list, resolved as the union).

Mount check (apps/web/CLAUDE.md rule 9): route `app/[schoolId]/templates/builder/[id]/page.tsx`
→ `BuilderShell` → `BuilderCanvas` → `BuilderZone` / `SelectionChrome`; `CanvasContextMenu`
is mounted by BuilderShell. All six bugs reproduced in the real builder route (e2e) or
through BuilderShell's real keyboard handler (jest) before the fix.

| Bug | Root cause | Fix |
|---|---|---|
| B05 square doesn't fit | `canvas-frame-style.ts` sized one axis (`width: 100%`) and relied on `max-height: 100%` + `aspect-ratio` for the other; Chromium kept the width and cut the height (828×574), WebKit kept the aspect and overflowed. | `fitFrameSize` fits the largest box of the design's aspect into the measured area (ResizeObserver, `useCanvasArea` in BuilderCanvas) in whole pixels × zoom. The percentage path stays only as the pre-measure fallback (its tests are unchanged). |
| B06 zoom clips left edge | The canvas area had `items-center justify-center`; an overflowing flex item is centred into negative overflow that a scroll container cannot reach (191 px at 150 %). `margin: auto` collapses to 0 when negative, so `justify-content` then wins. | Removed the centring classes from the area; `margin: auto` alone centres when it fits and start-aligns when it overflows. |
| B08 duplicate needs many undos | Ctrl+D (and the context menu) called `duplicateZone` once per selected zone: one snapshot each, and each call replaced the selection. | New store action `duplicateZones(ids)`: one snapshot, all copies, copies selected. `duplicateZone` delegates to it. |
| B11 Shift-click fails | BuilderZone's pointerdown added the unselected zone, then the click toggled it back out (two toggles per press). Body drags also toggled via a stale `selectedIds` closure in `onZonePointerDown`. | A per-press flag (`additiveHandledRef`) makes the click skip the toggle the press already did; a modifier click is selection-only (no text-field arm). `onZonePointerDown` reads selection fresh and only ADDS on a modifier press. 4 px threshold and idle-hotspot drag untouched. |
| B12 nudge collapses spacing | The nudge added the step to every zone and the store clamped each zone separately at the edge. | `group-nudge.ts` `groupNudgeDelta`: one delta clamped by the movable group's collective bounds; a no-op nudge spends no undo step. |
| B13 inert handles with a locked zone | Group handles rendered for any 2+ selection; the gesture drops locked zones and refuses a group of < 2 unlocked. | Handles hidden when any selected zone is locked; the dashed box stays and a note explains (`builderCanvas.groupResizeLocked`, en + es + zh). Lock protection unchanged. |

## Evidence

- Jest: `__tests__/builder-canvas-selection.test.tsx`, `__tests__/builder-group-keyboard.test.tsx`
  — 10 of 13 failed on the pre-fix sources, all pass after. Whole `template-builder` folder:
  962 / 964 pass; the 2 failures are `save-as-copy-pages.test.tsx` and fail identically WITHOUT
  this change (see below).
- Playwright `apps/web/tests/e2e/builder-canvas-selection.spec.ts`, chromium + webkit against the
  dev server (`playwright.sandbox.config.ts`, E2E_BASE :3100): 9 of 12 failed pre-fix (B05 ×3
  viewports, B06 ×2 canvases, B11), 14 / 14 pass after (B13 added after the fix).
- `tsc --noEmit` clean; eslint: new files clean, modified files' error count unchanged (74 → 74,
  all pre-existing `any`); `check-i18n-parity.cjs` OK; `check-rulebook.cjs` PASS.

## Open

- `save-as-copy-pages.test.tsx` (from `claude/template-duplicate-pages`) fails two tests once
  `claude/editor-save-integrity` is also merged: the save-error bar adds a second `role="alert"`
  and `getByRole('alert')` finds two. Not touched here — whoever lands the second of those two
  branches must reconcile it.
- Not verified on glass / in a real Safari: Playwright WebKit only. Circle-vs-Preview was checked
  as frame aspect (|w − h| ≤ 1 px), not by comparing screenshots against Preview.
- Resize-handle reachability at the canvas edge is bounded by the canvas's own `overflow: hidden`
  (pre-existing); the e2e proves every frame corner is scroll-reachable at every preset.
