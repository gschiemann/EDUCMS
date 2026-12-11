# Builder bottom bar: one row for every widget type (2026-12-11)

Branch `claude/builder-bar-one-row`, cut from `origin/master` 3dd366d22, then merged with `origin/master`.
Written by Claude Opus 5.5 in Claude Code. Committed locally; not pushed, no PR.

Scope: the template builder's bottom bar (`BuilderBottomBar` in `apps/web/src/components/template-builder/BuilderShell.tsx`)
and its e2e. Not touched: the API, the schema, environment variables, CI, the emergency path, the player.

The component is mounted from a route: `src/app/[schoolId]/templates/builder/[id]/page.tsx` imports `BuilderShell`,
and `BuilderShell` renders `<BuilderBottomBar />` when not in preview. The e2e opens that route and measures the bar.

## How it was measured

`tests/e2e/touch-template-from-scratch.spec.ts` now imports the palette catalog (`variants-register` + `listVariants`)
in Node and takes the first variant of each widget type: 95 types. They are split across four batch tests. Each
batch seeds one board, selects each widget from the Layers panel at 1440 x 900 and counts the rows of
`[data-builder-bottom-bar]`, the same way the #426 test does. When the bar shows "Click any text on the canvas to edit its
style" (a widget styled field by field), the test makes one field active the way a canvas click does
(`template-edit-field`). It uses a long field name and a field that already has a bold style and a background colour,
so the field name, "Clear text background" and "Reset field overrides" are all on the bar.

## Before and after

- Before: every plain selection fitted, including ticker, countdown and image. Every field-styled selection wrapped to
  two rows: 84 widget types, Chromium and WebKit alike. The #426 Button test missed this because its field had no
  style, so the background-clear and reset buttons were not shown.
- After the first change (brand colours, line height and reset moved behind one button), Clock, Countdown,
  Weather and Webpage still wrapped with a field styled (their own buttons come on top).
- After: no selection wraps, in Chromium or WebKit. The widest bars were measured at about 984 px (Ticker) and 964 px
  (Webpage with a field styled), against a 996 px limit.

## The change

- With a text field styled, the brand primary/accent colours, the line-height stepper and "Reset field overrides" sit
  behind one button, "Brand colors, line height and reset" (`builderPanel.textOptions`, en/es/zh). It is a labelled
  button that opens a labelled group (`data-builder-text-options`). Enter opens it and Escape closes it, like the
  other two popovers. Opening one popover closes the others.
- The field-name label is at most 80 px wide (it was 140). The full name stays in its title.
- With a widget selected, the divider after the per-field block and the divider between the widget and canvas
  sections use 2 px margins.
- No control removed.

## Tests

- e2e: four catalog batches, the "the palette catalog is read" check, and a keyboard/Escape test for the new button.
  All pass in Chromium and WebKit (`playwright.sandbox.config.ts` against `next dev` with
  `NEXT_PUBLIC_API_URL=http://api.invalid/api/v1`).
  - In one two-worker run, Chromium batch 1 hit "Target crashed" (memory pressure in the sandbox). It passed when
    re-run alone.
  - Red: run against the pre-change `BuilderShell`, the batches failed on field-styled wraps. That run timed out
    after two batches, which had recorded 36 wraps. The earlier full single-board run recorded all 84.
- Browsers in this sandbox: WebKit 2272 was installed into a scratch `PLAYWRIGHT_BROWSERS_PATH`, with
  `npx playwright install-deps webkit` for the system libraries. Chromium was the installed headless shell 1243,
  linked as 1217.
- Unit: `__tests__/bottom-bar-text-options.test.tsx` checks that the moved controls are off the bar, open from the new
  button, write `_styles` (line height, brand accent, reset) and close on Escape.
- Gates:
  - web `tsc --noEmit`: clean
  - `jest src/components/template-builder`: 94 suites, 889/889 tests
  - i18n parity OK (8668 keys)
  - inset-serialization clean
  - mobile-perf-guard clean
  - check-rulebook PASS

## Not covered

- An EXTERNAL_HTML board with a picture or video element selected (`BoardMediaControls`). That state comes from a
  click inside the board's iframe, not from the widget type, so the catalog test does not select it.
- The bar was measured at 1440 x 900 with the default panel width only. A narrower window can still wrap; that is
  allowed, because the bar has `flex-wrap`.
- Ticker has about 12 px to spare. A new control on the ticker bar would need to go behind "More".

## Unverified

- Not on master; CI has not run.

## Rollback

Revert the commit. No stored data changes.
