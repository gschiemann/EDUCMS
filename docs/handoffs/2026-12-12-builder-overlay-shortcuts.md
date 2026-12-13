# 2026-12-12 — Builder: no shortcut edits behind an overlay (B15); Escape cancels a gesture (B20)

Branch `claude/builder-overlay-shortcuts`, cut from `origin/master` (45b7a6d98) with
`origin/claude/builder-text-fixes` and `origin/claude/builder-pages-layers` merged in
first, as asked (text-fixes carries canvas-selection). Not pushed.
Author: Claude Opus 5.5 (Claude Code, agent worktree).

## B15 — owner-reported: Delete behind an open dialog removed design content

**Repro (owner):** two objects; select "Original"; open Keyboard shortcuts (Ctrl+/);
press Delete; close; save → the payload held only "Other". Same with Version history.

**Root cause.** BuilderShell's window `keydown` handler gated only on Preview
(`designEditingLocked`). Any other overlay (Keyboard shortcuts, Version history, the
right-click menu, an app confirm or prompt, popovers) left Delete, Backspace, arrows,
Ctrl+D / V / Z / Y and the text-format shortcuts working on the selection behind it.
There was a second, Escape-only cause: an overlay that closes itself on Escape (the app
dialog closes in a capture listener and does not stop propagation) is already gone from
the DOM when the shell's bubble listener runs in a real browser, because React flushes
the discrete update between listeners. So Escape closed the dialog and then also
deselected.

**Fix: one general rule, read from the DOM, no per-dialog registration**
(`apps/web/src/components/template-builder/builder-shortcuts.ts`):
- `overlayContaining(target)`: is the key target inside `[role=dialog|alertdialog|menu|listbox]`,
  `[aria-modal=true]`, `dialog[open]` or `[data-builder-overlay]`?
- `blockingOverlayOpen()`: is a blocking overlay open anywhere? That means aria-modal,
  `dialog[open]`, alertdialog, menu, listbox, or a `role=dialog` without `data-overlay-inline`.
- Anything inside the design (`[data-builder-canvas-frame]`) is never an overlay, because
  widget previews can render their own `role=dialog`.
- `overlayLocksDesignEditing(e)`: true if the target is inside an overlay, focus is inside
  one, or a blocking overlay is open.
- `topmostOverlay()`: the overlay with the highest z-index; on a tie, the later one in
  document order.

BuilderShell takes a snapshot of `{locked, top}` for each keydown in a capture listener
that it registers once, at mount, so the snapshot is taken before any overlay's own
listener runs. The handler gates once, after Ctrl+S and the existing Preview gate. While
locked, nothing edits the design. Escape closes the topmost overlay only when the shell
owns it (`data-builder-overlay-id="shortcuts" | "history"`; Version history did not
close on Escape before), and it never deselects. The `?` / Ctrl+/ toggle still closes
the shortcuts dialog. Ctrl+S is unchanged.

Markers added:
- Bottom-bar Text, Arrange, View, Page-URL and Countdown-date popovers:
  `data-builder-overlay="popover"`. They do not close on an outside click, so they block
  only keys pressed inside them. With one open, Escape closes it and does not deselect.
- Inline AI cards (`ChatToEditBox` review, `InlineRewriteChips` suggestions and language
  menu): `data-overlay-inline`. They block only keys pressed inside them.

**Overlays found, from the mounted tree.**
- In BuilderShell: Keyboard shortcuts, Version history, TemplatePreviewModal,
  CanvasContextMenu, the MediaInsertPicker → AssetLibraryModal, and the bottom-bar
  popovers, including its AssetLibraryModal and the DateField calendar.
- In the panels: BackgroundPanel and ColorPicker popovers, the PropertiesPanel emoji
  picker, AnchoredMenu / OverflowMenu / TabRow menus, the TranslateBoardButton listbox,
  the AiGenerate / AiImageGenerate / AiPlanUpsell / BuyBoardsSheet dialogs, and the AI
  inline cards.
- App level: AppDialogHost (confirm, prompt, alert, choice), used by Save as, Discard,
  Back, Brand kit and Make it live.
- The builder route mounts no command palette. SettingsCommandPalette is mounted only
  in SettingsShell.

Every one of these carries a dialog, menu or listbox role, aria-modal, or the new
marker, so the generic rule covers it.

**Tests.**
- `__tests__/BuilderShell.overlay-keyboard.test.tsx` (14 tests), failing first (11 red)
  and green after the fix. It mounts these real overlays through BuilderShell: Keyboard
  shortcuts (the owner's repro, plus every editing shortcut at the body and inside the
  dialog), Version history, the right-click menu, an AppDialogHost confirm, the View
  popover, and a generic case for `<dialog open>`, aria-modal, role=dialog and
  role=listbox. Each Escape case closes only the overlay and keeps the selection. A
  control checks that a role=dialog inside the design does not lock editing.
- The existing `BuilderShell.preview-keyboard.test.tsx` still passes.
- `tests/e2e/builder-overlay-shortcuts.spec.ts` passes 4/4 in **WebKit** and 4/4 in
  Chromium against `next dev`. Negative control: with the fix files reverted, the WebKit
  shortcuts test and the B20 test failed. `builder-preview-rotation.spec.ts` passes in
  WebKit, which rechecks Preview and normal Delete.

## B20 — owner-requested: Escape during move, resize or rotate cancels it

**Was:** Escape in the drag effect called `finish()`, which committed the gesture: drag
from 12 % to 25 %, press Escape, release, save → 25 %.

**Now** (`BuilderCanvas.tsx`): Escape is handled in a capture-phase listener.
- It runs `cancelTransaction()` (only while the gesture's own transaction is open).
  That restores the snapshot taken at pointerdown and pops it, so no undo entry is left.
- It filters the selection down to zones that still exist, so an alt-drag copy goes away
  with the cancel.
- A per-gesture `done` latch makes the later release and any queued move do nothing.
- The key is default-prevented, and the shell skips a default-prevented Escape, so the
  selection stays.
- This covers move, multi-select move, resize, rotate and group resize.

**Tests.**
- `__tests__/canvas-gesture-escape-cancels.test.tsx` (7 tests; 5 red first). Controls:
  a normal release still gives one undo step, and an Escape with no gesture is not claimed.
- The e2e B20 case passes in WebKit and Chromium. It also checks that the selection
  survives and that Ctrl+Z afterwards changes nothing.

## Checks run
- jest `--maxWorkers=2` on `template-builder`, `ai` and `ui`: 1209 passed.
- `tsc --noEmit` (web): clean.
- eslint: the new and changed files add no problems. The error counts in
  BuilderShell and BuilderCanvas match the base, and `ChatToEditBox` /
  `InlineRewriteChips` errors were already there before this change.

## Not covered / follow-ups
- After a cancelled gesture, `isDirty` stays true (the store does not snapshot it).
  The design is restored, but the toolbar may still say "unsaved".
- Focus on a non-overlay toolbar or panel button plus Delete still deletes the canvas
  selection. That was the behaviour before and is out of scope.
- The Keyboard shortcuts dialog still lists "Escape — Deselect". It does not mention
  "cancels a drag", because adding a string needs en/es/zh.
- `AppDialogHost` itself was not changed. The shell's capture snapshot handles its
  Escape. A builder mounted while an app dialog is already open would miss the
  snapshot (theoretical).
