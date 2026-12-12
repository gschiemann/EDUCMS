# 2026-12-12 — Builder: image alt text (B23), visible keyboard focus (B26), tablet drag (B27)

Branch `claude/builder-a11y-touch`. Cut from `origin/master` (1c983297d) with
`origin/claude/builder-overlay-shortcuts` merged in first, as asked (fast-forward to
91efdf271). The second branch I was asked to merge, `origin/claude/editor-recovery-safety`,
**does not exist on origin**: `git fetch` answered "couldn't find remote ref", and
`git ls-remote` lists no branch with that name. Nothing from it is in this branch.
Not pushed. Author: Claude Opus 5.5 (Claude Code, agent worktree).

All three bugs were reported by the owner.

## B23 (P1) — image alt text never reached the image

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

## B26 (P2) — invisible keyboard focus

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

## B27 (P2) — tablet drag fails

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

**Unverified:** real iPad and Android tablets. The coverage that exists is Chromium touch
emulation through CDP `Input.dispatchTouchEvent` (real touch-action and implicit-capture
behaviour) and WebKit with `hasTouch`. Playwright has no touch-move API for WebKit, so the
WebKit run checks computed `touch-action` and replays synthetic `pointerType: "touch"`
events, including the `lostpointercapture` hand-off.

## Tests

- **Jest, written failing first** (the B23 render tests and all B27/B26 canvas tests failed
  before the fix):
  - `apps/web/src/components/widgets/__tests__/image-alt.test.tsx`: the resolver, plus
    `WidgetPreview` IMAGE with live on and off, informative, legacy, decorative and
    file-name cases.
  - `apps/web/src/components/template-builder/__tests__/image-alt-field.test.tsx`: the
    Properties field writes `alt`, shows legacy text, the decorative switch, and en/es/zh
    keys.
  - `apps/web/src/components/template-builder/__tests__/builder-touch-focus.test.tsx`:
    touch-action, the touch drag and touch resize across the capture hand-off, canvas
    capture loss still ending the gesture, pointercancel restoring with no undo, a mouse
    control, the focus-ring CSS, and Enter / Shift+Enter.
  - Suites: `src/components/template-builder` 109 suites / 1028 tests green;
    `src/components/widgets src/i18n src/app/player` 239 suites / 4000 tests green.
- **Playwright:** `apps/web/tests/e2e/builder-a11y-touch.spec.ts`, run against the dev
  server with `playwright.sandbox.config.ts`.
  - Chromium: 9/9 pass.
  - WebKit: 7 pass, 2 skipped (both CDP-only touch tests).
  - Against the pre-fix source, 8 of 9 fail in Chromium. The one that passes is the
    page-scroll control.
  - What it checks:
    - B23: the canvas alt attribute and a live edit through Properties. On Preview and the
      player, the accessibility tree has one informative and one decorative image
      (Playwright's ARIA engine in both engines; in Chromium also the browser's own AX tree
      over CDP).
    - B26: the screenshot pixels differ, the computed `::after` is dashed amber against a
      solid indigo selection ring, Delete acts on the selection, Enter selects, and the
      ring's on-screen width matches at 50 % and 200 %.
    - B27: the owner's exact touch gesture moves the zone the same distance as a mouse, a
      touch resize works, there is one undo per gesture, a pan outside the zones scrolls,
      and in both engines the synthetic touch path survives the hand-off and pointercancel
      restores.
- `node apps/web/tools/check-inset-serialization.cjs` is clean.
  `node apps/web/tools/check-i18n-parity.cjs` is OK.

## Live screens

- `ImageWidget` runs on players, including Chromium-83 Taurus. The only player-visible
  change is the `<img alt>` attribute: authored text, or `""` exactly as before. Pixels and
  layout are unchanged.
- `image-alt.ts` is plain ES string code with no CSS.
- Everything else (the focus ring, touch-action, the drag fixes and the Properties field)
  is builder-only.
