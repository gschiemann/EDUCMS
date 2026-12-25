# 2026-12-12 — template builder: four owner-reported text bugs

Branch `claude/builder-text-fixes` (not pushed). Built on `origin/claude/editor-save-integrity`
+ `origin/claude/template-duplicate-pages` (merged first, as instructed) and on `origin/master`
at `43d23f4f2` (PR #452: `builder-shortcuts.ts`, `designEditingLocked`). One merge conflict, in
the BuilderShell keyboard effect's dependency list: resolved by keeping both sides
(`handleCustomize`, `template.isSystem` from the save branch; `previewOpen` from master).

Mount check (apps/web/CLAUDE.md rule 9): `app/[schoolId]/templates/builder/[id]/page.tsx` →
`BuilderShell` → `BuilderCanvas` → `BuilderZone` → `WidgetPreview` → `TextWidget`;
`BuilderShell` renders `PropertiesPanel` (panel === 'properties') and `BuilderBottomBar`
(not in previewMode). `beginInlineTextEdit` is imported only by `BuilderZone`.

## B03 (P1) — Ctrl/Cmd+S while typing on the canvas

- **Root cause.** `src/lib/inline-text-edit.ts` called `event.stopPropagation()` on every
  keydown in the active contenteditable, so the builder's window-level Ctrl+S handler never ran,
  and the typed text was only committed on Enter/blur.
- **Fix.** The save chord (Ctrl or Cmd + S, no Alt) commits the in-progress text first
  (`finish(true)` → `onCommit` → store, synchronously) and then lets the SAME event bubble to the
  BuilderShell handler, which saves once from the now-current store (and keeps the save branch's
  behaviour: Shift = Save as, starter template = "Save to my templates"). During IME composition
  the chord is swallowed (`preventDefault`, so no browser "Save page" dialog) and remembered; on
  `compositionend` the field commits and the chord is re-dispatched to the builder. All other keys
  still stay inside the field. The commit is one `updateZone(…, true)` step, so undo works.

## B04 (P1) — cleared text came back as "Your text here"

- **Root cause.** `TextWidget` (`WidgetRenderer.tsx`) drew `config.content || 'Your text here'`,
  so a saved `''` rendered the sample wording everywhere: editor, Preview, screens.
- **Fix.** An explicit string — including `''` — is drawn as saved. Only content that was never
  set (no `content` key) keeps the old sample wording, so no other existing template changes;
  new widgets are seeded with "Click to edit text" (`useBuilderStore` seedDefault) as before.
  When the content is `''` AND the builder passed `onConfigChange` (editor only — Preview,
  thumbnails and players never pass it), the empty paragraph gets a faint italic `::before` hint
  ("Empty text — click to type", en/es/zh `builderPanel.blankTextHint`). The hint is not text
  content, so inline editing starts from `''` and a blur without typing commits nothing.
  The hint component is the only `useTranslations` call and is rendered only in the builder.
  Taurus: no `inset`, no flex `gap` added; `check-inset-serialization.cjs` clean.

## B09 (P2) — alignment controls disagreed

- **Root cause.** The bottom-bar button wrote `textAlign` + `align`; the Properties select read
  and wrote only `alignment`; the zone style contract (`text-style-contract.ts`, used by the
  canvas and the players) applies `textAlign` with `!important`. So Properties said Left while
  every surface drew Right. The bar also showed "left" for a widget that draws centred.
- **Fix.** New `src/components/widgets/text-alignment.ts`: `textWidgetAlignment(cfg)` reads
  `textAlign` → `alignment` → `align` → `center` (textAlign first because it is what screens
  already draw when set, so older templates read as they render), and
  `textWidgetAlignmentPatch(v)` writes all three keys. For TEXT / RICH_TEXT the bottom bar, the
  Properties select and `TextWidget` itself all use it. Ticker and sport elements keep their own
  `textAlign`/`align` pair, unchanged.

## B10 (P2) — advertised text shortcuts did nothing

- **Root cause.** The Shortcuts dialog and button tooltips advertised Ctrl/Cmd+B / I / U and
  Ctrl/Cmd+Shift+X; no handler existed.
- **Fix.** New `text-format-shortcuts.ts` + a branch in the BuilderShell window handler, placed
  after the Preview lock (`designEditingLocked`) and after the typing-target return, so it never
  runs in Preview or inside a field/contenteditable (the browser keeps its behaviour there). It
  toggles exactly the key the button toggles (`bold`/`italic`/`underline`/`strikethrough`) on
  every selected widget that shows those buttons (TEXT, RICH_TEXT, TICKER, sport elements), in one
  `updateZones(…, true)` call — one undo step, template dirty. A mixed selection becomes uniform
  (on unless all on). With no such widget selected the key is left to the browser.

## Tests

- `src/lib/__tests__/inline-text-edit.test.ts` (+4), `__tests__/builder-text-fixes.test.tsx`
  (13), `__tests__/properties-text-alignment.test.tsx` (3). Negative control: with the four source
  files reverted, 3 of the inline-edit, 8 of builder-text-fixes and 2 of properties tests fail.
- `src/components/template-builder`, `src/components/widgets`, `src/components/apps`, inline-edit:
  190 suites / 2782 tests, all pass except `save-as-copy-pages.test.tsx` (2 tests) — see below.
- `tsc --noEmit` clean; eslint error counts on touched files unchanged; i18n parity OK;
  mobile-perf guard OK; inset-serialization guard OK.
- WebKit Playwright: `tests/e2e/builder-text-fixes.spec.ts` (real builder route, mocked API) —
  4/4 pass on a fresh production build of this branch. Run: `E2E_REBUILD=1 E2E_PORT=3117 npx
  playwright test tests/e2e/builder-text-fixes.spec.ts --project=webkit` (build `@cms/api-types`
  and `@cms/scoreboard-cts` first). No e2e negative control was run (the unit negative controls
  above cover each bug).

## Not mine, found on the way

`save-as-copy-pages.test.tsx` (from `claude/template-duplicate-pages`) fails 2 tests on the merge
of the two prerequisite branches, before any change of mine: a failed Save-as-copy now shows two
`role="alert"` elements (the duplicate-pages message and the save branch's `save-error-bar`), and
the test's `getByRole('alert')` finds both. It is a real double message to the operator, for the
Lead to settle when merging those two branches; I did not change either.

## Live screens

B04 and B09 change shared widget code that players run:
- A TEXT/RICH_TEXT zone saved with `content: ''` used to show "Your text here" on screens; it now
  shows nothing (the requested behaviour). Zones with no `content` key, or any non-empty text,
  render exactly as before.
- Alignment: no saved template changes on screen — the reader puts `textAlign` first, which the
  zone style contract already applied with `!important`. Only a zone carrying `align` alone (no
  `textAlign`/`alignment`) would now align by it; no control writes that combination.
B03 and B10 are editor-only.

## Unverified

Not run against the real API or on a deploy. Chromium e2e not run.
