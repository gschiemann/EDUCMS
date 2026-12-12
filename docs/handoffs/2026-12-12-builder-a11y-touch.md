# 2026-12-12 — Builder: image alt text (B23), visible keyboard focus (B26), tablet drag (B27)

Branch `claude/builder-a11y-touch`. Cut from `origin/master` (1c983297d) with
`origin/claude/builder-overlay-shortcuts` merged in first, as asked (fast-forward to
91efdf271). The second branch I was asked to merge, `origin/claude/editor-recovery-safety`,
**does not exist on origin**: `git fetch` answered "couldn't find remote ref", and
`git ls-remote` lists no branch with that name. Nothing from it is in this branch.
After the work was committed, `origin/master` (d0892f441) was merged in cleanly; master
touched only 2 files here. Not pushed. Author: Claude Opus 5.5 (Claude Code, agent
worktree).

All three bugs were reported by the owner, and **all three reproduced**. For each one, the
browser spec below fails against the pre-fix source and passes with the fix.

## B23 (P1) — image alt text never reached the image (reproduced)

**Repro (owner):** add a native IMAGE. In Properties, set "Alt text (for screen readers)"
to "North entrance with ramp". Save and reload. On the canvas, in fullscreen Preview and
on the player, the image has `alt=""` and no aria-label.

**Root cause.** There were two defects.
1. `PropertiesPanel.tsx` (IMAGE case) wrote the text to `config.assetName`. The classic
   template editor (`app/[schoolId]/templates/page.tsx`) uses that same key for the
   uploaded **file name** (`assetName: asset.originalName`), so one key held two meanings.
2. `ImageWidget` in `WidgetRenderer.tsx` hard-coded `alt=""`, so nothing was ever read.

The canvas, Preview (`TemplatePreviewModal`) and the player (`app/player/page.tsx`) all
render through `WidgetPreview` → `ImageWidget`, which is why all three were wrong.

**Fix.**
- `apps/web/src/components/widgets/image-alt.ts` is a new, pure, Taurus-safe helper:
  - `config.alt` holds the author's description. If `alt` is present as a string, it
    wins, even when empty, because an empty value means the author cleared it.
  - `config.altDecorative === true` renders `alt=""`. This is kept separate from both the
    description and the file name.
  - **Older templates:** when `alt` is absent, `assetName` counts as alt text **only if it
    does not look like a file name**. A file name here means an image extension, or the
    last segment of the asset URL. This picks up text saved by the old builder field, and
    a classic-editor file name stays unannounced.
  - When nothing is authored, the image keeps today's `alt=""`, so no file names start
    being announced.
- `ImageWidget` now renders `alt={resolveImageAlt(config)}`.
- In Properties (IMAGE), the "Alt text" field writes `alt` and displays
  `authoredImageAlt(cfg)`. A new switch, **"Decorative image (screen readers skip it)"**,
  writes `altDecorative`. While the switch is on, the description field is disabled but
  keeps its text, plus a hint line. The new strings are `builderPanel.altDecorative` and
  `builderPanel.altDecorativeHint` in en, es and zh. `TextField` (`field-controls.tsx`)
  gained an optional `disabled` prop.
- **Not changed:** the themed logo variants (`theme: 'principals-office'` and similar),
  the carousel and other image widgets. Only the native IMAGE path was in the report.
- **Not changed on the canvas:** each zone is a `role="button"` named
  "`<Type>` zone: `<name>`". ARIA treats button children as presentational, so the canvas
  `<img>` now carries the alt **attribute**, but a screen reader on the editor hears the
  zone's button name. The accessibility-tree checks therefore run on Preview and on the
  player, which are the surfaces where the image is real content.

## B26 (P2) — invisible keyboard focus (reproduced)

**Repro (owner):** two text boxes. Focus "First" and press Enter to select it. Tab to
"Second". It matches `:focus-visible` but has no outline or ring (identical pixels).
Delete then removes "First".

**Root cause.** The zone's inline `outline` style (`none`, or the selection ring) beats
every stylesheet rule, so the browser's focus ring never drew and nothing replaced it.

**Fix.** BuilderCanvas renders `ZONE_FOCUS_RING_CSS` once. It is an `::after` layer drawn
over the widget, inside the zone edge: a 3 px **dashed amber** border (#f59e0b) with a 2 px
dark inner line (#1e293b), `pointer-events: none`. The selection ring is unchanged and
stays **solid indigo outside** the zone, so both marks can show at once and look
different. Every declaration needs `!important`, because the app's reset styles every
`::after` with a specificity-boosted selector
(`:not(#\#):not(#\#)::after { border: 0 solid }`, measured over CDP in Chromium) that
outranks a plain attribute selector. The ring is drawn in canvas-frame CSS pixels, and the
frame is sized in real pixels at every zoom (`canvas-frame-style.ts`), so its on-screen
width is the same at 50 % and 200 %. The e2e spec checks this. It is editor chrome only:
players never render BuilderCanvas.

**Kept, as asked:** Delete, the arrow keys and Ctrl+D act on the **selection**, never on
focus. The Shortcuts dialog already says "Remove selected". Enter on a focused zone
selects it, and Shift/Ctrl/Cmd+Enter adds it to the selection, so multi-select is
unchanged. Focus does not change the selection.

## B27 (P2) — tablet drag fails (reproduced, both stages)

**Repro (owner):** a 1180×820 touch viewport (Playwright hasTouch, Chromium). A text zone
at (10 %, 20 %). Touch-drag 120 px right and 36 px down over 12 events, starting 9 px
inside the corner. The result is `pointercancel` and no movement. With
`touch-action: none` the gesture ends in `pointerup` and still does not move.

**Root cause.** There are two defects, one for each observation.
1. Zones had no `touch-action`, so the browser claimed the touch as a pan and fired
   `pointercancel`.
2. A touch or pen pointer is **implicitly captured** by the element it went down on (the
   zone body or a resize handle). `captureGesture` moves capture to the canvas, and the
   browser then fires `lostpointercapture` on the zone. That event bubbles to the canvas's
   window listener, which ended the gesture before the first move. A mouse has no implicit
   capture, so only tablets broke. This was confirmed in real Chromium: with only the
   `touch-action` fix, the gesture reaches `pointerup` and moves 0 px.

There was also a third issue: `pointercancel` *committed* a half-made move as an undo step.

**Fix.**
- `BuilderZone`: `touchAction: 'none'` on movable zones. Locked zones and Preview keep the
  browser default. The resize and rotate handles already had it. The canvas background and
  the scroll area keep `auto`, so a pan outside the zones still scrolls the zoomed canvas.
  The e2e spec checks this.
- `BuilderCanvas` drag effect:
  - `lostpointercapture` ends the gesture only when the **canvas** loses capture
    (`e.target === canvasRef.current`), so a capture really lost still ends it.
  - `pointercancel` calls `finish(true)`. This is the Escape-cancel path from
    builder-overlay-shortcuts (B20): the pre-gesture geometry comes back and no undo entry
    is left.
- Unchanged: the 4 px threshold, measured from pointerdown the same way for every pointer
  type, and pointer capture on the canvas. A release still commits one undo step.

**Unverified:** real iPad and Android touch hardware. That is a bench check. The coverage that exists is Chromium touch
emulation through CDP `Input.dispatchTouchEvent` (real touch-action and implicit-capture
behaviour) and WebKit with `hasTouch`. Playwright has no touch-move API for WebKit, so the
WebKit run checks computed `touch-action` and replays synthetic `pointerType: "touch"`
events, including the `lostpointercapture` hand-off.

## Tests

**Jest, written failing first.** The B23 render tests and all the B26/B27 canvas tests
failed before the fix.
- `apps/web/src/components/widgets/__tests__/image-alt.test.tsx` (11 tests): the
  resolver, plus `WidgetPreview` IMAGE with live on and off, covering the informative,
  legacy, decorative and file-name cases.
- `apps/web/src/components/template-builder/__tests__/image-alt-field.test.tsx` (4 tests):
  the Properties field writes `alt`, shows legacy text, the decorative switch works, and the
  en/es/zh keys exist.
- `apps/web/src/components/template-builder/__tests__/builder-touch-focus.test.tsx`
  (10 tests):
  - touch-action, plus a touch drag and a touch resize across the capture hand-off;
  - the canvas losing capture still ends the gesture;
  - pointercancel restores the geometry and leaves no undo entry;
  - a mouse control;
  - the focus-ring CSS, and Enter / Shift+Enter.

Suite runs after the master merge:
- `src/components/template-builder` plus the image-alt suite: 110 suites / 1039 tests,
  all green.
- Before the merge, `src/components/widgets`, `src/i18n` and `src/app/player`: 239 suites /
  4000 tests, all green.

**Playwright.** `apps/web/tests/e2e/builder-a11y-touch.spec.ts` (9 tests), run with
`playwright.sandbox.config.ts` against `next dev`, `--workers=1 --retries=0`, after the
master merge:

| Engine | Passed | Skipped | Failed |
|---|---|---|---|
| Chromium | 9 | 0 | 0 |
| WebKit | 7 | 2 (the two CDP touch tests are Chromium-only) | 0 |

Against the pre-fix source, 8 of the 9 Chromium tests failed. The one that passed is the
page-scroll control, which is meant to pass on both. With only the `touch-action` fix
applied, the owner's touch drag recorded `pointerup`, no `pointercancel` and **0 px** of
movement. That is the owner's second observation, and it confirms the capture-hand-off
root cause.

What the spec checks:
- **B23:**
  - the canvas `alt` attribute, and a live edit through Properties (including the
    decorative switch);
  - the accessibility tree of fullscreen Preview and of the player, with one informative
    and one decorative image. Playwright's ARIA engine runs in both engines; Chromium also
    reads the browser's own AX tree over CDP.
- **B26:**
  - the screenshot pixels differ once the zone has focus;
  - the computed `::after` is dashed `rgb(245, 158, 11)`, against the solid indigo
    selection ring;
  - Delete removes the selected "First", not the focused "Second";
  - Enter selects the focused zone;
  - the ring's on-screen width matches at 50 % and 200 % zoom.
- **B27:**
  - Chromium, real CDP touch: the owner's exact gesture moves the zone the same distance as
    a mouse, a touch resize works, each gesture is one undo step, and a pan outside the
    zones scrolls the zoomed canvas;
  - both engines, synthetic touch pointers: the drag survives the capture hand-off, and
    pointercancel restores the geometry with no undo entry.

**Neighbouring builder specs after the merge:**
- `builder-overlay-shortcuts`, `builder-canvas-selection` and `builder-text-fixes`: 30/30
  pass across Chromium and WebKit.
- `builder-media-editing` (Chromium): see the report.

**Guards:**
- web `tsc --noEmit` (`NODE_OPTIONS=--max-old-space-size=4096`; tsconfig includes
  `tests/`): clean;
- `check-i18n-parity.cjs`: OK, 8972 keys;
- `check-scene-css.cjs`: OK;
- `check-inset-serialization.cjs`: clean.

**Bundle.** Production `next build`, then `check-bundle-budget.cjs` reported OK. The
baseline was not touched. Master was built from the same tree with only the touched files
reverted.

| | This branch | Master | Delta | Ceiling (baseline + tolerance) |
|---|---|---|---|---|
| Largest chunk, raw | 879,603 B | 878,559 B | +1,044 B | 1,074,538 B |
| Largest chunk, gzip | 210,964 B | 210,679 B | +285 B | 211,807 B (843 B left) |
| Total | 21,296,280 B | 21,290,651 B | +5,629 B | 21,321,000 B (24.7 KB left) |

The largest chunk is the builder chunk.

## Live screens

- `ImageWidget` runs on players, including Chromium-83 Taurus. The only player-visible
  change is the `<img alt>` attribute: authored text, or `""` exactly as before. Pixels and
  layout are unchanged.
- `image-alt.ts` is plain ES string code with no CSS.
- Everything else (the focus ring, touch-action, the drag fixes and the Properties field)
  is builder-only.
