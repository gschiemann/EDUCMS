# 2026-12-12 — Builder: pages, Layers, paste and layer order

Branch `claude/builder-pages-layers` (built on top of the unmerged
`claude/editor-save-integrity` and `claude/template-duplicate-pages`, merged in
first). Model: Claude Opus 5.5, Claude Code (Agent SDK subagent). Not pushed.

Three owner-reported bugs on multi-page (touch) templates. All three had one
root cause: the store holds every page's zones in one list, and three editor
actions acted on that whole list instead of what the canvas shows.

## The rule now shared

`zoneVisibleInEditor(zone, activeSceneId)` in
`apps/web/src/components/template-builder/pages.ts` is the canvas's own
filter (a page shows its own widgets plus the shared layer; the "Shared" view
shows only shared). `BuilderCanvas` now calls it instead of an inline copy, and
the Layers list, `removeSelected` and `moveLayer` use the same function.

## B01 (P1) — Layers deleted a widget from another page

- Cause: `LayersPanel` listed every page's zones, so on Events you could
  select Home's "Admission" and press Delete; `removeSelected` deleted any
  selected zone.
- Fix: Layers lists only the zones the canvas shows. A shared widget's row says
  "On every page" (existing `builderPages.sharedHint`, already in en/es/zh — no
  new strings). `removeSelected` also refuses a selected zone that is not on the
  canvas (no history entry, not dirtied when nothing goes) — a backstop for any
  other route to a mixed selection.

## B02 (P1) — Paste edited the source page

- Cause: `pasteClipboard` in `BuilderShell.tsx` spread `...src`, so the copy
  kept the source page's `sceneId`.
- Fix: the copy takes `sceneId: activeSceneId` (the page being edited; null in
  the Shared view), the same as a newly added widget. `pastedZoneGeometry`
  from the save-integrity branch is unchanged. A shared widget pasted on a page
  gives that page its own copy.

## B07 (P2) — Bring forward spent its step on another page

- Cause: `moveLayer` swapped with the adjacent entry in the single stack, which
  could be another page's widget.
- Fix: forward / backward step past the next VISIBLE layer (this page plus the
  shared layer); to front / to back go above the top / below the bottom visible
  layer. Only the moved zone changes position, so other pages keep their
  relative order; zIndex is still renormalised to unique ranks. A zone that is
  not on the canvas (only possible from code) is ordered among its own page.
  Single-page templates behave exactly as before.

## Evidence

- Jest: `src/components/template-builder/__tests__/builder-pages-layers.test.tsx`
  (13 tests; 9 failed before the fix, all pass after). Full
  `src/components/template-builder` run: 97/98 suites, 941/943 tests pass; the
  two failures are in `save-as-copy-pages.test.tsx` and come from merging the
  two prerequisite branches together, not from this change (checked by running
  that suite on the merge commit without this change: same 2 failures).
  `getByRole('alert')` now finds two alerts: the copy message from
  template-duplicate-pages and the `save-error-bar` from editor-save-integrity.
  Whoever merges the second of those two branches needs to fix it.
- WebKit Playwright: `apps/web/tests/e2e/builder-pages-layers.spec.ts` (3
  tests, mocked API, dev server on a free port with
  `playwright.sandbox.config.ts`). All 3 fail with the fix reverted and pass with
  it. `builder-pages-strip.spec.ts` and `builder-save-integrity.spec.ts` also
  pass. One save-integrity test ("Ctrl+S on a starter template") failed once
  when run in parallel and passed when run on its own; it does not touch pages.
- `tsc --noEmit`: no errors in template-builder. ESLint: no findings on
  changed lines (the files already had findings).

## Not done / open

- Layers does not switch pages for you: it only lists the current page. To edit
  a widget on another page, open that page in the strip.
