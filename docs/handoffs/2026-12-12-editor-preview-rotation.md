# 2026-12-12 — template editor: Preview deletes, rotated images overlap text

Two owner-reported bugs in the template builder. Branch `claude/editor-preview-rotation`
(Claude Opus 5.5, Claude Code). Not pushed; the Lead reviews and merges.

## Mount check (apps/web/CLAUDE.md rule 9)

Route `apps/web/src/app/[schoolId]/templates/builder/[id]/page.tsx` → `BuilderShell`
→ `BuilderToolbar` (`onPreview` → `TemplatePreviewModal`), `BuilderCanvas` →
`SelectionChrome`, `PropertiesPanel` → `MultiAlignButtons`. The store's
`setPreviewMode` has **no production caller**: the Preview an operator reaches is the
fullscreen `TemplatePreviewModal` (`previewOpen` state in `BuilderShell`). Both are
gated now.

## Bug 1 — Delete/Backspace in Preview removed elements

**Root cause.** `BuilderShell`'s window `keydown` handler did not know Preview was open.
Opening Preview does not clear the selection, so with the modal up, Delete/Backspace
called `removeSelected()` on the zone behind it; arrows nudged it, Ctrl/Cmd+D
duplicated, Ctrl/Cmd+V pasted, Ctrl/Cmd+Z/Y undid and redid.

**Fix.** `builder-shortcuts.ts`: `designEditingLocked({ previewMode, previewOpen })`.
The handler returns before every editing shortcut while it is true (Save stays; the
modal owns Escape). The store flag is read fresh with `getState()`, so a selection
carried into Preview can never be acted on. `isTypingTarget()` replaces the inline
check and also catches a node *inside* a `contenteditable` region and `role="textbox"`.
(In real browsers `isContentEditable` already covered the contenteditable case; the
jsdom test failed on it only because jsdom lacks that property. The hardening stays
because it costs nothing.)

## Bug 2 — rotated image overlapping neighbouring text

**Root cause.** A zone's rotation (`defaultConfig._zoneRotation`) is drawn as
`transform: rotate()` about the centre. The builder (`BuilderZone`), Preview and the
player (`TemplateSlide`) all draw it the same way, so **the render is correct and saved
designs do not move**. But the editor's geometry used the stored, unrotated box:
`snapMove` and `snapResize` (targets and candidate), the multi-select group box,
free-space placement for a palette click (`addZone`), and the multi-select
Align/Distribute buttons. An image snapped "flush" to a text box poked its rotated
corners into the text, and nothing on screen showed the footprint.

**Fix (editor only).** `rotated-bounds.ts` computes the axis-aligned bounds of the
rotated zone in pixel space (the canvas aspect matters) and maps them back to
percentages. It is used by:
- `snap-engine.ts`: with `opts.canvas`, neighbours offer their rotated edges and a rotated
  candidate snaps its rotated bounds. Without `canvas` the behaviour is the old one.
- `BuilderCanvas.tsx`: move and resize pass `canvas: rect`; `boundingBoxOf(zones, canvas)`
  makes the group chrome and the group-resize box use the rotated bounds.
- `useBuilderStore.addZone`: free-space obstacles are rotated bounds.
- `PropertiesPanel` `MultiAlignButtons`: `alignSelection()` and distribute work on the
  rotated bounds and write the stored x/y. Unrotated zones get exactly the old numbers.
- `SelectionChrome.tsx`: `RotatedBoundsOutline` draws a faint dashed box at the rotated
  bounds of a selected rotated zone (`data-rotated-bounds`, pointer-events none, no text).

No stored geometry changes and nothing in the render path changed, so live boards do not
move. Only later edits (a drag, an align, a placement) land differently.

## Not changed (named on purpose)

- The single-zone "align to canvas" buttons and `clampZone` still use the stored box. A
  rotated zone's corners can still sit past the canvas edge. That is not overlap with a
  neighbour, and clamping on rotated bounds would change how existing zones re-clamp.
- Group-resize scaling of a rotated member is still proportional on its stored box, which
  is approximate under a non-uniform scale (it was before too).
- There is no automatic overlap *warning*. The footprint is shown, and snapping and
  placement avoid the overlap.

## Evidence

- Jest (`--maxWorkers=2`, after `pnpm --filter @cms/api-types build`): `src/components/template-builder`
  99 suites, 935 tests pass. New: `BuilderShell.preview-keyboard.test.tsx` (mounts the real
  shell; 5 of 8 failed before the fix), `rotated-bounds.test.ts` (4 snap/placement cases
  failed before the fix), `rotated-bounds-chrome.test.tsx`.
- WebKit Playwright: `tests/e2e/builder-preview-rotation.spec.ts` against `next dev` on :3100
  with the mocked API, 2/2 pass. Mutation check: with the Preview gate removed, the Delete
  test goes red in WebKit (`Expected 1, Received 0`).
- `tsc --noEmit`: no errors in template-builder files (the 30 pre-existing errors elsewhere,
  e.g. `src/lib/swim-bridge.ts`, are unchanged). ESLint error counts on the touched files
  are the same as on master. The new files are clean.
- `check-inset-serialization.cjs` and `check-i18n-parity.cjs` are clean. No new user-facing strings.
- Not done: an on-glass check. The player render path is untouched.
