# 2026-12-14 — "Looking is not editing" for every editor control outside Properties

Branch `claude/toolbar-looking-is-not-editing`, cut from `origin/master` at `818767d`. Author: Claude Opus 5.5 (Claude Code, cloud session). Pushed once; not a pull request — the Lead reviews, re-runs and merges.

Editor invariant 1 (focusing a field and leaving it without typing writes nothing, marks nothing unsaved and adds no Undo step) was proved only for the Properties panel. This extends the proof to every other control of the template builder that can write to the template, and its other half (invariant 2: what is typed is written once, as one Undo step, and a save started mid-typing carries it).

## How the mount was proved

1. Route entry `apps/web/src/app/[schoolId]/templates/builder/[id]/page.tsx` imports and renders `BuilderShell` (`@/components/template-builder/BuilderShell`).
2. `BuilderShell` renders, unconditionally or behind state the sweep sets: `BuilderToolbar` (top bar), the panel tab list and its panels (`VariantPicker`, `AppLibraryPanel`, `BackgroundPanel`, `LayersPanel`, `ScenesPanel` when interactive, `BrandKitPanel`, `SuggestionsPanel`; `PropertiesPanel` excluded — its own sweep), `BuilderCanvas`, `MediaInsertPicker`, `BuilderBottomBar` (the bar for a selection, defined in `BuilderShell.tsx`, which renders `RotationControls` / `MediaQuickControls` / `BoardMediaControls` from `SelectionControls.tsx`, and `DateField` from `components/ui/date-field.tsx` in the countdown popover), `CanvasContextMenu`, `PageStrip` (interactive), `ShortcutsModal`, the version-history panel, `TemplatePreviewModal`; `AppDialogHost` floats over it.
3. Second, non-textual method: the jsdom sweep mounts the **real** `BuilderShell` (only the API hooks, router and `apiFetch` are mocked) and every control it reports was found in that rendered DOM. Each fixed file is reachable that way: the defects were measured through the mounted shell, not on an isolated component. The browser spec repeats the key cases against `next dev`, through the real route.

## What was enumerated (from the mounted tree)

The sweep's own report lists every control it met with its classification; the final green run classified **984** button outcomes and ran **48** typed-value probes, with **0** findings. In summary:

| Area | Component (how reached) | Controls |
|---|---|---|
| Top toolbar | `BuilderToolbar` (always) | Back, Touch switch (`role=switch`), Preview (opens `TemplatePreviewModal`), Flip orientation, Put on a screen, Version history (opens the history panel: Close, Restore), Discard (disabled when clean), Save as copy (opens an app prompt: name field, Cancel, Create copy), Save (disabled when clean), Close; for a starter: Save to my templates |
| Panel tabs | `BuilderShell` tab list | Widgets, Apps, Background, Layers, Pages (interactive), Properties, Brand, Review |
| Bar, text / ticker / scoreboard element | `BuilderBottomBar` | Font family (select), Decrease / Font size (number) / Increase, Bold, Italic, Underline, Strikethrough, Text colour (colour input), Align cycle, Rotation (left, degrees, right), Duplicate, Bring forward, Send back, Lock, Delete, Undo, Redo, View and zoom (popover: Zoom out, Reset zoom, Zoom in, Grid, Snap, Guides), Add an image (opens the media picker) |
| Bar, a board's text field | same, `isPerFieldText` | the field's Font family / size / B I U S / colour / background / hide / align, "Brand colors, line height and reset" popover, "Rotate, order and delete" popover |
| Bar, picture / video / logo | `MediaQuickControls` | Replace/Choose (opens the media picker), Media fit (select), Fit frame |
| Bar, board picture | `BoardMediaControls` | Select template, Delete picture, Replace, fit, rotation |
| Bar, carousel | `BuilderBottomBar` | Replace image (opens the picker), Fit cycle |
| Bar, clock / weather / ticker | `BuilderBottomBar` | Format, Units, Speed toggles |
| Bar, countdown | `BuilderBottomBar` + `DateField` | Set target date (popover: date text field, Choose date → calendar with Previous / Next month and day grid) |
| Bar, web page | `BuilderBottomBar` | Edit URL (popover: Page URL field), Interactive toggle |
| Canvas right-click | `CanvasContextMenu` | Duplicate, Copy, Paste, Copy style, Paste style, Bring forward, Send back, Bring to front, Send to back, Lock, Delete |
| Layers | `LayersPanel` | each row (select), Bring forward, Send back, Lock, Duplicate, Delete; the Background row |
| Background | `BackgroundPanel` | swatches and gradients, Open colour picker (popover: hue / saturation sliders, Hex code field, Done), stock photo search, Upload, Advanced (Custom CSS gradient, Solid color (hex)) |
| Review | `SuggestionsPanel` | Select this element, fix buttons |
| Brand | `BrandKitPanel` | Website address (Enter starts a brand scan), brand actions |
| Pages | `ScenesPanel`, `PageStrip` | page select, Rename (inline editor: name field, Save, Cancel), Move left / right, Make start page, Delete, Add page |
| Widgets, Apps | `VariantPicker`, `AppLibraryPanel` | search (`type=search`), Filters popover (Category, Look, Where it goes), category "See all" views, tiles; Apps "Paste any link", "Describe your business" |
| Dialogs | `ShortcutsModal`, history panel, app prompt, `TemplatePreviewModal`, the media picker (`AssetLibraryModal`) | their close / confirm controls and fields |

## The sweeps

**The jsdom sweep** — `apps/web/src/components/template-builder/__tests__/`: `toolbar-sweep-scenarios.ts` (the scenarios and how they are grouped; plain data), `toolbar-sweep-harness.tsx` (everything else; not itself a test), seven test files `toolbar-sweep-{panels,catalogs,templates,text,media,inputs,boards}.test.tsx` (each calls `runSweep('<group>')`; each runs in about 1.5–2.5 minutes in one worker), and `toolbar-sweep-groups.test.ts` (every scenario is in exactly one group, every group has exactly its file, every listed exception names a scenario that runs — so the split can never drop a scenario silently). It was one 11-minute file in the first commit; see "The split" below. 27 scenarios (nothing selected on each panel, a starter template, an interactive template's pages, and a selection of each bar branch: TEXT, RICH_TEXT, TICKER, a scoreboard element, IMAGE, VIDEO, LOGO, IMAGE_CAROUSEL, CLOCK, WEATHER, COUNTDOWN with and without a date, WEBPAGE with and without an address, a board text field plain and styled, a board picture, a locked zone, two zones). Per scenario it discovers every focusable control by role (`textbox`, `spinbutton`, `combobox`, `slider`, `switch`/`checkbox`/`radio`, native pickers, `button`/`tab`/`menuitem`/`option`/link) and:

- **fails on a control it cannot classify**, and **fails on a control it cannot find again** after re-creating the state (it never skips silently);
- from a clean design: focus/blur, focus/Escape/blur, and for text and number fields focus/Enter/blur (Enter is not tried in a dialog's field — there it is the dialog's OK); a Tab walk across all controls;
- clicks each button once and classifies it by outcome — *wrote* (an action, a choice), *revealed controls* (a surface: opening must write nothing; it is then closed without choosing by Escape, by its own button and by a press outside, each checked; its controls are swept the same way, two levels deep), or *neither* (a view action, which must not mark unsaved or add an Undo step);
- for every text and number field: a typed value is written (on leaving, or on Enter for fields that commit on Enter), as **one** Undo step that one Undo takes back, and Ctrl+S pressed mid-typing saves it (for a starter: the "Save to my templates" copy carries it);
- after every probe: the design in the store deep-equals before, not unsaved, Undo and Redo stacks unchanged, no edit left open, no server write (every mutation hook and non-GET `apiFetch` is recorded).

Bounded on purpose (each says so in the code and the report):
- Controls that do not depend on the selection (top toolbar, panels, dialogs) are swept fully once per kind of template; the bar is swept fully in every scenario.
- A surface that reveals more than 40 controls (the Widgets "See all" views) gets one focus walk over all of them instead of per-tile probes.
- In the Widgets and Apps panels (catalogs of things to add — every tile click is a choice) buttons are not clicked; they get the looking probes and the Tab walk, and the panel's fields the typing probes.
- One named field, "Paste any link" (Apps), only prepares a button; it is on a list (with the scenario that must meet it) that fails the suite if it is ever not met.

**The split, and the two pieces of state that cross scenarios.** (1) *Each shared control is swept fully once:* a shared control (top toolbar, panels, dialogs) is owned by the FIRST scenario, in the global order of `SCENARIOS`, that shows it. Before a file runs a scenario, it *observes* every earlier scenario of that order that it does not run itself — mounts it and records its shared controls without probing them — so the dedupe set is exactly what one in-order run of all 27 builds, in whatever worker and order the files run. Measured: the red run of the seven files gives the same 84 findings, line for line, as the single file did. (2) *A listed exception that is no longer met fails:* each entry of `FEEDS_A_BUTTON` names its scenario; the file that runs that scenario checks it after its scenarios, and `toolbar-sweep-groups.test.ts` checks that every entry's scenario is in some group — so each entry is checked exactly once across files.

How it fails when the product is wrong: run against the product without the fixes below, **23 of its 28 tests fail with 84 findings** (listed next). The 5 that succeed there have no defect behind them: the Brand, Widgets and Apps panels, two zones selected (no per-zone bar), and the stale-list check.

**`apps/web/tests/e2e/builder-toolbar-looking-is-not-editing.spec.ts`** (Playwright, both engines, 10 tests, against `next dev` with the API mocked on the current save route `PUT /templates/:id/document`): a Tab walk across the editor; for a text widget, a web page without an address, a countdown and a picture, every bar field focused and left (Tab, Escape), every native select opened and dismissed, every popover opener (found by `aria-expanded`; the expected set is asserted, so an opener without it fails rather than being skipped; none may carry `aria-haspopup`; its `aria-controls` must name the popover that is shown) opened and closed by Escape and by its button, and its fields focused and left; Font size and Rotation typed are one Undo step and Ctrl/Cmd+S mid-typing saves them; the web page address and the countdown date are saved by Ctrl/Cmd+S mid-typing; the Background "Solid color" typed is one Undo step; Escape in the address popover discards what was typed (today's behaviour, recorded). "Clean" = Save shows "No changes to save", Undo disabled, no "Unsaved" chip, no save request.

## What failed first (red), with numbers

Recorded with the tests unchanged and the product files reverted (`git stash` of the five product files).

jsdom sweep, final version, product reverted: 23 failed / 5 passed (28), 84 findings — 74 are "typed value is N Undo steps" + "one Undo did not bring the design back" pairs (37 fields-in-context), 3 page-rename server writes, 3 web-page-address looking writes, 2 + 2 mid-typing saves that lost the value. Browser spec, product reverted: **9 of 10 fail in Chromium and 9 of 10 in WebKit** (the Tab walk is the one with no defect behind it). The defects:

1. **Bar → Font size** (text, rich text, ticker, scoreboard elements, a board's text field): typing "173" left **3 Undo steps** ("1", "17", "173"; a board field: 2), and one Undo did not bring the design back. Browser: Font size 40 → type 73 → one Undo shows **"7"**, expected "40" (Chromium and WebKit).
2. **Bar → Rotation in degrees** (every rotatable widget, the board-picture rotation too): same, **3 Undo steps**. Browser: 0 → type 173 → one Undo shows **"17"**, expected "0" (both engines).
3. **Bar → Edit URL → Page URL**: on a web page without an address, focus then blur (also with Escape or Enter) **changed the design, marked it unsaved and added an Undo step** (it wrote an empty address); and Ctrl+S while typing an address **saved without it** (both with and without an address; browser: no "Unsaved" while typing, both engines).
4. **Pages → Rename → Enter without typing** sent a rename to the server (`updateScene`) with the unchanged name.
5. **Background → Advanced → Custom CSS gradient / Solid color (hex)**: 11 typed characters = **11 Undo steps**. Browser: Solid color #ffffff → type #3a7bd5 → one Undo shows **"#3a7bd"**, expected "#ffffff" (both engines).
6. **Background → colour picker → Hex code**: a typed colour was **2 Undo steps** (the picker writes on every valid value and on every drag move).
7. **Bar → Set target date → date field**: Ctrl+S while typing **saved the old date** (browser: expected "2027-03-04", received "2027-01-01", both engines).
8. The bar's popover buttons (View and zoom, Edit URL, Set target date, "Brand colors, line height and reset", "Rotate, order and delete") did not say they open a popover (`aria-haspopup` / `aria-expanded` missing), so a role-based check could not find them (browser: the expected opener list came back empty, both engines). The first commit then marked them with `aria-haspopup` (`"true"` / `"dialog"`); the second makes them disclosures. Failing first against the first commit: `bar-popover-disclosure.test.tsx` 4 of 4 fail (16 problems: each of the five openers carries `aria-haspopup` and names no popover), and the browser spec's four popover cases fail in both engines ("no popover button claims a menu or dialog": expected 0, received 1–2).

Defects 5–7 were reached only after the sweep stopped crashing on two jsdom set-up gaps (a missing `QueryClientProvider`; a pages editor that Escape cannot close without focus), so they appear in the later red runs.

## The fix

- `apps/web/src/components/template-builder/edit-burst.tsx` (new): `useEditBurst` / `BurstInput`. A field that writes as it is typed in keeps one visit as **one** Undo step: it opens a store transaction on focus and closes it on blur or when it leaves the page. Opening a transaction is not an edit (the store pushes the snapshot on the first real change), so a visit that types nothing writes nothing. If an edit is already open (a gesture), the field joins it and leaves its closing to its owner. This is the pattern `field-controls.tsx` `TextField` already uses, made safe for unmount.
- Bar Font size (both the widget's and a board field's) and `RotationInputs` (bar and board picture) use `BurstInput`.
- Background Advanced fields use `BurstInput`; the colour picker opens the edit at its first pick and closes it with the picker (opening and closing without a pick holds nothing).
- `PageUrlField` (in `BuilderShell.tsx`): the address is a controlled draft, written on leaving or Enter **only if it differs**; while a typed address differs, `useHeldTextField` marks the design unsaved and makes a save commit it first.
- `DateField` gains an optional `useHeldDraft` hook prop (default: nothing). The countdown popover passes `useHeldTextField`, so a typed, uncommitted date is committed through the field’s own parse-and-commit (as Enter does) before a save. Other users of `DateField` are unchanged.
- `usePages.renamePage`: confirming the name that is already there closes the editor and sends nothing.
- The bar's five popover buttons are disclosures: `aria-expanded`, and `aria-controls` naming the popover while it is open (the View button's `aria-pressed` became `aria-expanded`, which is what it is). The first commit gave them `aria-haspopup` — `"true"` on three, `"dialog"` on two. A screen reader announces `aria-haspopup="true"` as a menu ("menu pop-up button" in VoiceOver) and `"dialog"` as a dialog, and promises that one's keyboard model (arrow keys in a menu; focus moved into and trapped in a dialog). These popovers are neither: plain groups of controls that stay in the Tab order, with focus left on the button. "Button, collapsed / expanded", with the popover named, is the truthful announcement, so `aria-haspopup` is gone from all five. `bar-popover-disclosure.test.tsx` (jsdom) checks all five by outcome — every enabled bar button is clicked; one that reveals controls, other than a modal dialog such as the media picker, must be expanded and name the element holding them — and the browser spec asserts the same for the three it reaches.

## What the operator now sees

- Typing a font size, a rotation, a CSS gradient or a hex colour and leaving: one Undo puts back what was there before, not a half-typed value.
- Clicking into the web page address and away, or pressing Enter on an unchanged page name: nothing becomes unsaved, nothing is sent.
- Typing an address or a countdown date and pressing Ctrl/Cmd+S without leaving the field: the typed value is saved; while typing the address, "Unsaved" shows.
- No visual change. Screen readers now hear that the bar's popover buttons open a popover and whether it is open.

## Not covered

- The canvas itself: widgets' own hotspots and contenteditable text, resize and rotate handles, the canvas drag — the canvas suites own those (`builder-canvas-*`, `canvas-text-unsaved`).
- The Properties panel (its own sweep).
- Widgets and Apps catalog tiles are not clicked (each click adds content, a choice), and the catalog filters inside "See all" views get the focus walk only (the same filters at the panel's top level get every probe).
- Native pickers (colour, date, file inputs) are focused and left; opening the OS picker is not possible in jsdom; the browser spec opens and dismisses native selects only.
- The jsdom sweep sweeps surfaces two levels deep; a deeper surface (the countdown calendar's month view inside the date popover) is classified, not recursed.
- The browser spec covers the bar for four widget types and the cases above; the jsdom sweep is the exhaustive one.

## Decisions left to the Lead or the owner

1. **Typing in the bar's Font size and Rotation still writes on every keystroke** (live preview: the canvas shows "7" then "73"); it is now one Undo step. The Properties number fields instead hold a draft until you leave. Whether the bar should also hold a draft is a product choice — not changed.
2. **Emptying the bar's Font size shows the measured size again** (select-all and type works; deleting first does not). Measured in both engines while writing the spec. Product decision; not changed.
3. **The Properties panel's `FontSizeField` writes on every keystroke with no transaction**, so typed sizes there are several Undo steps too. Outside this brief (Properties has its own sweep, which checks looking only). Recommend extending `properties-focus-blur-sweep.test.tsx` with the typed-value half.
4. **The Widgets "See all" views and the media picker do not close on Escape** in jsdom (the sweep had to remount to leave them). Worth a browser check; not changed.
5. **Brand → Website address + Enter starts a brand scan** (a server request). It is an action, so it is classified as one; noting it because it is the only text field where Enter alone sends something.
6. **Escape in the web page address popover discards what was typed.** Type an address, press Escape: the popover closes, the typed text is gone, the design is clean again (no "Unsaved"), nothing is saved. Confirmed in Chromium and WebKit (`builder-toolbar-looking-is-not-editing.spec.ts`, "Escape in the web page address popover discards the typed address"). Not new: before this work a blur committed the address and Escape unmounted the field first, losing it the same way. Escape-cancels matches the Properties number fields; the alternative is to commit on Escape. Owner's choice; not changed.
7. **Sweep heap between collections.** The seven files keep about 0.3–0.5 GB after a forced collection, but V8 lets a busy worker's heap grow well past that before collecting (up to a few GB when the machine has memory). If the CI runner is short of memory, a `workerIdleMemoryLimit` in `apps/web/jest.config.js` would recycle a worker between files; I did not change the Jest config.
8. Proposed rulebook text for `apps/web/CLAUDE.md`, editor invariant 1 (the Lead adds it; I did not edit the invariants list):
   > (…`properties-focus-blur-sweep.test.tsx` walks every Properties field of every widget type; the `toolbar-sweep-*.test.tsx` files walk every other control — top toolbar, the bar for a selection and its popovers, the panels, pages, dialogs — found by role, failing on a control it cannot classify or find again.) A field that writes as it is typed in keeps one visit as one Undo step (`edit-burst.tsx`); a popover button is a disclosure (`aria-expanded`, `aria-controls`; not `aria-haspopup`).

## Environment notes for whoever re-runs this

- `packages/*` must be built first (`pnpm --filter "./packages/*" build`) or Jest cannot resolve `@cms/api-types`.
- The repository pins Playwright 1.59.1; the cloud image ships other browser builds and no WebKit. I installed 1.59.1's Chromium headless shell and WebKit into a private path (`PLAYWRIGHT_BROWSERS_PATH=/root/pw-1591`, plus `playwright install-deps webkit`) — nothing in the repository changed for it.
- The sweep is seven files of about 1.5–2.5 minutes each (see the counts). In the first commit it was one 11-minute file, and running other heavy commands beside the full web suite got a different suite's worker killed by the kernel once.
- To measure what a sweep file really retains: `SWEEP_DEBUG=1 node --expose-gc ../../node_modules/jest/bin/jest.js <file> -i --logHeapUsage` from `apps/web` (with `--expose-gc` the harness collects before it prints each scenario's heap).
- A `SWEEP_REPORT=<prefix>` environment variable makes each sweep file write every classification, typed probe and finding to `<prefix>.<group>.txt`; `SWEEP_DEBUG=1` prints per-scenario time and heap.

## Counts after the first commit

All on the final tree, with the dev server stopped for the Jest and build runs.

| Check | Result |
|---|---|
| `pnpm --filter web exec tsc --noEmit` | exit 0 |
| `pnpm --filter web exec jest --ci --maxWorkers=2` (whole web suite, run alone) | **878 / 878 suites, 13,181 / 13,181 tests**, 712 s. An earlier full run, with tsc and eslint running beside it, had one unrelated suite's worker (`ScreenDetailDrawer.displayFacts`) killed by the kernel for memory; the run above, alone, is clean. |
| `toolbar-focus-blur-sweep.test.tsx` (the single file the second commit split up), fixes in | 28 / 28, 0 findings, 984 button outcomes classified, 48 typed-value probes, 673 s |
| same, product files reverted | 23 failed / 5 succeeded, 84 findings |
| `builder-toolbar-looking-is-not-editing.spec.ts`, Chromium / WebKit, fixes in | 10 / 10 and 10 / 10 |
| same, product files reverted | 9 / 10 fail in each engine |
| eslint, changed files | `edit-burst.tsx`, `SelectionControls.tsx`, `usePages.ts`, `date-field.tsx`, both test files: clean. `BuilderShell.tsx`: 47 problems, `BackgroundPanel.tsx`: 3 — the same counts as on `master` (none added). |
| `node scripts/check-rulebook.cjs` | PASS |
| `node apps/web/tools/check-i18n-parity.cjs` | OK (no new strings) |
| `pnpm --filter web build` + `node apps/web/tools/check-bundle-budget.cjs` | build exit 0; 2,237 chunks, 19.76 MB total, largest 0.79 MB / 192 KB gzipped — within the ceiling (baseline untouched) |

## Counts after the second commit (the sweep split; disclosure buttons)

Measured on the final tree, dev server stopped for the Jest and build runs.

**Whole web Jest suite, `--ci --maxWorkers=2`:**

| Tree | Suites | Tests | Wall time |
|---|---|---|---|
| without any sweep file (`--testPathIgnorePatterns toolbar-sweep bar-popover-disclosure`) — the suite before the sweep existed | 877 / 877 | 13,153 | **251 s** |
| first commit: the sweep as one file | 878 / 878 | 13,181 | **712 s** (that file alone 711 s in one worker) |
| second commit: seven sweep files + partition check + disclosure test | 886 / 886 | 13,188 | **691 s** |

The split ends the 11-minute, single-worker file, but it does not bring the suite's wall time back down. The sweep's work is the same, plus ~190 s of the split's own cost (each file loads the editor and mounts the earlier scenarios it observes): about 860 worker-seconds, which two workers cannot finish faster. Getting the wall time down needs either more workers for this job or the sweep in a job of its own beside "Build, Lint & Test" — a CI change, the Lead's call; not done.

**Per sweep file.** Time and Jest's end-of-file heap are from the 2-worker suite run above; the other two columns come from each file run alone with `node --expose-gc … -i --logHeapUsage` and `SWEEP_DEBUG=1`.

| File | Scenarios | Time, in the suite | Alone: largest heap after a forced collection | Alone: largest heap sampled between collections |
|---|---|---|---|---|
| `toolbar-sweep-panels` | 4 | 128 s | 399 MB | 913 MB |
| `toolbar-sweep-catalogs` | 2 (+ exception check) | 152 s | 320 MB | 959 MB |
| `toolbar-sweep-templates` | 4 | 125 s | 474 MB | 1,215 MB |
| `toolbar-sweep-text` | 4 | 100 s | 413 MB | 1,091 MB |
| `toolbar-sweep-media` | 6 | 127 s | 475 MB | 1,041 MB |
| `toolbar-sweep-inputs` | 4 | 106 s | 426 MB | 1,248 MB |
| `toolbar-sweep-boards` | 3 | 99 s | 412 MB | 1,132 MB |
| `bar-popover-disclosure` | 4 | 24 s | — | — |
| `toolbar-sweep-groups` | (3 static checks) | < 1 s | — | — |

What a file keeps is under 0.5 GB. Without a forced collection V8 lets the heap run past that: alone, samples reach 0.9–1.25 GB. In the 2-worker suite run, where Jest reuses a worker for several files, `SWEEP_DEBUG` sampled up to 4.7 GB in one worker and Jest reported 0.65–3.1 GB at the end of a file. That is garbage not yet collected on a machine with memory to spare, not retention; on a smaller runner V8 collects sooner. Decision 7 has the one-line Jest option if a worker should be recycled between files anyway.

**Red, with the five product files as on `master` (tests as committed):** the seven sweep files fail 23 scenario tests and report **84 findings in total** (panels 20, catalogs 0, templates 11, text 16, media 12, inputs 15, boards 10). That is the same 84 as the single file, line for line (diffed). The browser spec, with the opener semantics changed, was run red against the first commit: 4 popover cases fail in Chromium and in WebKit. `bar-popover-disclosure` against the first commit: 4 of 4 fail.

**Green:** sweep 7 files + partition 31 / 31, 0 findings. `bar-popover-disclosure` 4 / 4. Browser spec 11 / 11 in Chromium and 11 / 11 in WebKit; it now includes the Escape case, which also passes on the first commit, since that behaviour is unchanged. `tsc --noEmit` 0. Eslint is clean on every new or changed test file; `BuilderShell.tsx` stays at master's 47. `check-rulebook` PASS. Build exit 0; bundle budget OK (2,237 chunks, 19.76 MB, largest 0.79 MB / 192 KB gzipped).
