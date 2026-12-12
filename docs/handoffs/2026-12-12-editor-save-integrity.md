# 2026-12-12 — Template editor: save integrity (three owner-reported bugs)

Branch `claude/editor-save-integrity` (not pushed). Model: Claude Opus 5.5, Claude Code.
Mount verified: `app/[schoolId]/templates/builder/[id]/page.tsx` renders `<BuilderShell>`;
the toolbar is `BuilderToolbar` (mounted by BuilderShell). No API, schema or migration change.

## 1. Edits disappeared after the editor said "Saved"

**Root cause.** Saves are guarded by `editRev` (a save captures it at start and marks the
template clean only if it has not moved). `editRev` is bumped by the store's internal `set`
wrapper — but paste (`pasteClipboard`) and draft-restore in `BuilderShell.tsx` wrote with
`useBuilderStore.setState`, which bypassed that wrapper. A paste landing while a save was in
flight therefore looked like "no edits during the save": the save marked the template clean,
cleared the local draft and showed "Saved", although the server never got the pasted zone.
Two smaller lies on top: the chip flipped to "Saved" even when newer edits were queued for the
follow-up save, and `showsPutOnScreenCta` returned true for status `saved` regardless of
`isDirty` (an edit in the 2.5 s window kept reading "Saved").

**Fix.** `useBuilderStore.ts`: the public `useBuilderStore.setState` is wrapped the same way as
the internal `set` — any write with `isDirty: true` advances `editRev`, so no caller can forget.
`BuilderShell.handleSave`: with edits made during the save, status stays `saving` (the
follow-up save runs immediately) instead of `saved`. `BuilderToolbar.showsPutOnScreenCta`:
false whenever `isDirty`.

No refetch-overwrite was found: the init effect is keyed on `template.id` (fixed 2026-07-03),
and the 409 staleness guard is unchanged.

## 2. Pasting full-width elements broke saving

**Root cause.** Paste offset each copy `x: Math.min(95, x + 3)` without looking at the width, so
a zone with x=0, w=100 pasted at x=3, w=100 (same for y/height). The API's
`validateZoneBounds` (`templates.controller.ts`) refuses x+w > 100.01 with
`400 TEMPLATE_ZONE_OVERFLOWS_CANVAS`, failing the whole save. The refusal showed only as a
10px "Save failed" chip with the reason in a hover tooltip.

**Fix.** `zone-geometry.ts` `pastedZoneGeometry`: keep the source size (clamped into 0..100,
non-finite values fall back to the canvas edge), move by +3 only as far as the canvas allows
(full-width copy stays at x=0, right-aligned stays flush right). Name capped at the API's 200
characters. A refused save now shows a `role="alert"` bar under the toolbar
(`data-testid="save-error-bar"`) with the reason in words and **Try again** (repeats the
operation that failed: Save, or the starter's save-a-copy) / **Dismiss**. The overflow,
invalid-dimension and system-read-only codes map to plain sentences (new `builderSave.*`
keys in en/es/zh).

## 3. Ctrl+S / Cmd+S failed on starter templates

**Root cause.** The shortcut always called the in-place `handleSave`, which PUTs the system
template; the API refuses it (`403 TEMPLATE_SYSTEM_READ_ONLY`). The edits stayed only in memory
(system presets have no local draft either).

**Fix.** On a system template Ctrl/Cmd+S calls `handleCustomize` — exactly what the toolbar's
"Save to my templates" does (create the copy with every in-progress edit, reopen the builder
on it). `preventDefault` still runs first (no browser save-page dialog); auto-repeat is
ignored, and `handleSaveAs` is single-flight so a held key or double click makes one copy.

## Tests

- New `apps/web/src/components/template-builder/__tests__/editor-save-integrity.test.tsx`
  (9 tests). Before the fix 8 failed (the "copy still moves +3 when there is room" control
  passed); after, 9/9 pass.
- Template-builder + apps suites: 103 suites, 1072 tests, all pass (`--maxWorkers=2`).
- `check-i18n-parity.cjs` OK; eslint error counts on the touched files unchanged (pre-existing).
- New Playwright spec `apps/web/tests/e2e/builder-save-integrity.spec.ts` (real builder route,
  mocked API that enforces the same zone-bounds rule and the system-template 403). WebKit:
  3/3 pass on a fresh build of this branch; negative control — the same spec against a fresh
  build with the four source files reverted to `master` — 3/3 fail (invalid pasted geometry,
  no error bar, no copy created). Run: `E2E_REBUILD=1 E2E_PORT=3109 npx playwright test
  tests/e2e/builder-save-integrity.spec.ts --project=webkit` (needs `@cms/scoreboard-cts`
  built first). Chromium not run.

## Unverified

- Not exercised against the real API or on a deploy; "done" needs master + CI + health commit.
- If keyboard focus is inside a board's sandboxed iframe (EXTERNAL_HTML), keydown never reaches
  the parent window, so Ctrl+S there is still the browser's own. Fixing it means a shim change
  (forward the key by postMessage) plus re-running the injectors over every board — not done.
- Not tried in Safari proper or Firefox; Gecko not run.
