# 2026-12-12 — Template editor: locked layers stay put, and only a real change costs Redo

Branch `claude/builder-lock-redo` (Claude Fable 5.2, Claude Code). Not pushed; the Lead
reviews and merges. Two owner-reported bugs, one cause: RC1 in
`2026-12-12-editor-world-class-plan.md` — there was no single place where an edit becomes
state. This is a first, bounded step of slice R1, not the whole refactor.

Base: `origin/master` plus `origin/claude/builder-overlay-shortcuts` (merged in as asked).
`origin/claude/editor-recovery-safety` does **not exist on the remote** (`git ls-remote`
lists no such ref), so it is not in this branch.

## The two bugs

| | What the owner saw | Root cause | Fix |
|---|---|---|---|
| B22 | A locked layer moved through Properties → "Position & size (advanced)" → "Align left", and saved at x = 0 %, still locked. Arrow keys were correctly refused. | The lock was enforced only in the bulk action (`updateZones`). The single-zone action (`updateZone`) clamped and wrote whatever it was given, and every control in that section calls it. Rotation (`defaultConfig._zoneRotation`) was protected only by checks in individual callers. | One zone mutation boundary in the store (`guardZoneEdit` / `commitZoneEdits`); both actions go through it. The controls are disabled and say why. |
| B24 | Edit a text, Undo, click the text area, Tab away without typing: Redo disabled, Ctrl+Y dead. | `beginTransaction` (called on focus) pushed the undo snapshot and cleared the redo chain immediately, before anything changed. Separately, `updateZone` cleared redo and marked the template unsaved even when the write changed nothing. | A transaction costs nothing until its first real change; a write that changes nothing is dropped at the same boundary. |

## What changed

`apps/web/src/components/template-builder/useBuilderStore.ts`

- **`guardZoneEdit(before, after)`** — the boundary every edit to an existing zone passes
  through, once: a locked zone keeps `x`, `y`, `width`, `height` and `_zoneRotation`
  whatever the patch asked for (and is not re-clamped); an unlocked zone is clamped; a
  Button's name follows its label; an edit that changed nothing returns the same object.
- **`commitZoneEdits(prev, zones, commit)`** — the one place such an edit becomes state. If
  the boundary returns the same array: no history entry, redo intact, not unsaved,
  `editRev` not advanced.
- `updateZone`, `updateZones`, `assignZonesToScene` are now thin callers of it;
  `setZoneWidget` runs its zone through the same guard (replacing the widget in a locked
  zone swaps it where it stands). `applyBulkPatch` is gone.
- **`stageDirtyingWrite`** — run by the store's own `set` and by the wrapped public
  `setState`: advances `editRev` (as before) and, for the first dirtying write of an open
  transaction, pushes the transaction's one opening snapshot and discards redo.
- `beginTransaction` only marks the transaction open. `endTransaction` drops the snapshot
  and gives redo back when the burst ended exactly where it began. `cancelTransaction`
  restores the redo chain it found, and is a no-op when nothing changed.
- `setMeta` ignores a write of the values already there.
- Two bookkeeping fields, never in a history snapshot: `txnOpened`, `txnFuture`.

`apps/web/src/components/template-builder/PropertiesPanel.tsx`

- Position & size: X, Y, Width, Height, Rotation (fields and their −/+ buttons), the six
  aligns, Fill Canvas and Fit Height are disabled for a locked layer, with a note —
  "This layer is locked. Unlock it in Layers to move, resize or rotate it." Opacity stays
  editable (not geometry).
- Multi-select align / distribute: every selected layer locked → buttons disabled with a
  note; mixed → enabled, with a note that the locked layers stay where they are.
- Strings `builderPanel.geometryLocked`, `alignAllLocked`, `alignSomeLocked` in en + es + zh.

### Geometry paths that now end at the boundary

Every one of these calls `updateZone` or `updateZones`, so none needed its own change:

- Properties: X / Y / Width / Height (% and px), Rotation, the six single-zone aligns,
  Fill Canvas, Fit Height
- Properties: multi-select Align (6) and Distribute H / V
- Canvas: drag, multi-drag, 8-handle resize, group resize, rotate handle, the 90° rotate button
- Arrow-key nudge (BuilderShell)
- Bottom bar: rotation inputs, "Fit frame to image / video" (SelectionControls)
- Replacing a picture or clip (media-source.ts, MediaInsertPicker, Properties) — the new
  source lands, the locked frame is not re-fitted
- Brand kit logo placement, app layouts (`AppConfigForm`), Review auto-fixes, chat-to-edit
- `setZoneWidget` (fill a placeholder / Replace)

Not routed, on purpose: paste and duplicate create **new** zones (they land unlocked, as
before); undo / redo, draft restore and reload replace the document wholesale.

## Behaviour that changed besides the two bugs

- A move the canvas edge clamps to nothing (nudging a layer already at the edge) no longer
  marks the template unsaved or costs an undo step.
- Escape during a drag, and a typing burst that ends on the original text, give the redo
  chain back. `isDirty` is deliberately **not** lowered in those cases: a save may have
  gone out mid-burst carrying the intermediate state.
- `cancelTransaction` with no open transaction used to pop the top undo entry; it now does
  nothing.
- B13 (group handles hidden when a selected zone is locked) is untouched; a mixed
  multi-selection still moves its unlocked members.

## Tests

- New: `apps/web/src/components/template-builder/__tests__/lock-and-redo-commit-boundary.test.tsx`
  — 25 tests, the owner's exact steps for both bugs through the mounted Properties panel plus
  the store rules. **Before the fix: 18 failed, 7 passed. After: 25 pass.**
- `src/components/template-builder` + `src/components/apps` (jest, `--maxWorkers=2`):
  114 suites, 1188 tests, all pass; with `src/components/widgets` and the upload test that
  imports the store: 196 suites, 2886 tests, all pass.
- **One existing test was edited** — `blank-touch-opens-clean.test.tsx`. Its set-up used
  `updateZone('ph', { x: 1 })` on the full-width placeholder as "an unsaved edit"; the
  canvas clamps that straight back to x = 0, which is exactly the no-op this change stops
  counting as an edit. The set-up is now `{ x: 1, width: 50 }` (a real edit); every
  assertion is unchanged. Please look at this one in review.
- New e2e: `apps/web/tests/e2e/builder-lock-redo.spec.ts` (real builder route, mocked API,
  save then reload for B22) — 2 / 2 in **WebKit** and 2 / 2 in **Chromium**, against
  `next dev` on this branch:
  `E2E_BASE=http://localhost:3127 npx playwright test -c playwright.sandbox.config.ts tests/e2e/builder-lock-redo.spec.ts`
- `tsc --noEmit` clean; i18n parity OK (8973 keys); eslint error counts on the two touched
  source files unchanged (127 / 2, all pre-existing), 0 on the new files.

## Unverified

- Not run on a production build, not on a physical screen, not in CI (nothing pushed).
- No e2e negative control (the jest negative control above covers both bugs).
- Also green in WebKit on this branch: `builder-overlay-shortcuts` (incl. Escape cancels a
  drag), `builder-canvas-selection` (incl. B13), `builder-pages-layers` (paste),
  `builder-save-integrity`, `builder-text-fixes` — 21 / 21. Not re-run in Chromium.
- The canvas gestures (drag, resize, rotate) on a locked zone were not driven in a browser
  here; they were already refused in the canvas and are now also refused in the store
  (unit-tested at the store).

## Left for the rest of R1

- `applyLayout` (Quick layout) still deletes locked zones on the page it replaces, and
  `removePage` deletes a page's locked zones. Deleting is not a geometry edit and both are
  confirmed actions, but the lock does not protect against them.
- The other actions (`addZone`, `duplicateZones`, `removeSelected`, `toggleLock`,
  `moveLayer`, `flipCanvas`, `setTouchEnabled`, …) still build their own
  "snapshot, clear redo, dirty". They get the transaction staging for free, but the single
  `commit(label, mutate)` of the plan is not here yet.
- Paste, draft restore and `apps/app-zone.ts` still write through `useBuilderStore.setState`.
- A cancelled gesture on a clean template leaves it marked unsaved (see above).
