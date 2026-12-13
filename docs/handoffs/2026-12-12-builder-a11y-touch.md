# 2026-12-12 — Builder: image alt text (B23), visible keyboard focus (B26), tablet drag (B27), group resize handles

Branch `claude/builder-a11y-touch`, worktree `.claude/worktrees/agent-a297f181e0f58daa4`.
Not pushed. Author: Claude Opus 5.5 (Claude Code, agent worktree).

How the branch was built:
- It was cut from `origin/master` (1c983297d). `origin/claude/builder-overlay-shortcuts` was
  merged in first, as asked (fast-forward to 91efdf271).
- The second branch I was asked to merge, `origin/claude/editor-recovery-safety`, **does
  not exist on origin**. `git fetch` answered "couldn't find remote ref", and
  `git ls-remote` lists no branch with that name. Nothing from it is in this branch.
- `origin/master` was merged in twice, both cleanly: d0892f441, then f234cadbb (merge
  commit 8003b38ad). No lockfile change came in. On 2026-12-13, `origin/master` is still
  f234cadbb, which is an ancestor of this branch.

These were four bugs reported by the owner, and **all four reproduced**. For each one, a
Jest test and a browser test fail against the pre-fix source and pass with the fix.

| Bug | Reproduced | Failing first (Jest) | Failing first (browser) | After the fix |
|---|---|---|---|---|
| B23 image alt text | yes | `image-alt.test.tsx` 3 failed / 8 passed; `image-alt-field.test.tsx` 2 failed / 2 passed | Chromium spec, B23 cases | green; see Tests |
| B23 follow-up: a failed load painted the alt text | yes | `image-alt.test.tsx` 2 failed / 12 passed | the player case with a 404 image (computed `visibility` was `visible`) | green |
| B26 keyboard focus | yes | `builder-touch-focus.test.tsx` 7 failed / 3 passed (B26 and B27 together) | Chromium spec, B26 cases | green |
| B27 tablet drag | yes, both stages | as above | Chromium spec, B27 cases | green |
| Group handles inside `aria-hidden` | yes | `group-resize-handles-a11y.test.tsx` 7 failed / 1 passed | Chromium: "focused "Resize group nw" sits inside aria-hidden" | green |

Against the pre-fix source, 8 of the 9 original Chromium browser tests failed. The one that
passed is the page-scroll control, which is meant to pass both before and after. In every
Jest suite, the tests that passed before the fix are controls: the resolver, and the
decorative and file-name cases that were already `alt=""`. In the group-handle suite, the
control is the single-selection guard.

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
- **Failed load (lead review).** With alt text present, an image whose load fails (an
  offline asset or an expired URL) would paint the browser's broken-image icon and the
  alt text on the glass, where `alt=""` painted nothing. The `<img>` now sets
  `visibility: hidden` on `error` and clears it on `load`. Assistive tech keeps the
  description, the glass shows nothing, and a new `assetUrl` after an error shows again.
  The box keeps its size, so layout does not move. The success path is unchanged: opacity,
  fit and the `sigd-anim` Ken Burns class are covered by a test that passes before and
  after. This uses `visibility` with no new CSS, so it is Taurus-safe.
- **Not changed on the canvas:** each zone is a `role="button"` named
  "`<Type>` zone: `<name>`". ARIA treats button children as presentational, so the canvas
  `<img>` now carries the alt **attribute**, but a screen reader on the editor hears the
  zone's button name. The accessibility-tree checks therefore run on Preview and on the
  player, which are the surfaces where the image is real content.

### Themed image and logo variants: not changed

The native IMAGE path is the one that was reported and the one that changed. The themed
variants below are LOGO variants, plus one IMAGE variant (Library Frame). None of them
reads `config.alt`, and none of them changed.

My earlier note said there were five `<img>` variants; there are **seven**. That count
missed LobbyWelcomeLogo and CampusQuadLogo, and it was re-checked function by function
against `variants-register.ts`.

The seven are **not fixed**, because the fix is not the same one-liner as the main path:
- Each one has a fixed fallback that is announced today ("Logo", initials, the school
  name). Swapping in `resolveImageAlt` would silence those whenever no alt is authored.
- `LobbyWelcomeLogo` and `LibraryQuietImage` read `config.url`, not `assetUrl`.
- LOGO has no alt field in Properties.

A correct fix needs a helper that keeps the fallback, and a Properties field for LOGO.

**`<img>` variants** (they announce a fixed text today):

| Variant | File | How it paints | What a screen reader gets today | Changed |
|---|---|---|---|---|
| AthleticsLogo | `themes/high-school-athletics.tsx` | `<img src={assetUrl}>` over a CSS background | "Logo" | no |
| DinerChalkboardLogo | `themes/diner-chalkboard.tsx` | `<img src={assetUrl}>` | "Logo" | no |
| LobbyWelcomeLogo | `themes/lobby-welcome.tsx` | `<img src={config.url}>` | "Logo" | no |
| NewsStudioProLogo | `themes/news-studio-pro.tsx` | `<img src={assetUrl}>` | the school initials | no |
| CampusQuadLogo | `themes/campus-quad.tsx` | `<img src={assetUrl}>` | the school name, else "School logo" | no |
| ScorebugLogo | `themes/scorebug.tsx` | `<img src={assetUrl}>` | "logo" | no |
| LibraryQuietImage (IMAGE "Library Frame") | `themes/library-quiet.tsx` | `<img src={config.url}>` | "Book" | no |

**SVG `<image>` variants**, some with a CSS `url()` background as well. They have no
title, role or aria attribute, so the picture has no accessible name; any visible text in
the badge is read as text:
- RainbowRibbonLogo, BulletinBoardLogo, SpiritRallyLogo, StemLabLogo, MorningNewsLogo,
  SeniorCountdownLogo, TrackDayLogo (SVG only);
- FieldDayLogo, StorybookLogo, ScrapbookLogo, LockerHallwayLogo, ArtStudioLogo,
  VarsityAthleticLogo, AchievementHallLogo, JumbotronProLogo (SVG plus a CSS background).

None of these changed.

**Text only** (no image element, so the visible text is what is read; none changed):
BackToSchoolLogo, MSHallLogo, FinalChanceLogo, PrincipalsOfficeLogo, OfficeDashboardLogo,
LogoCircle, LogoWordmark.

## B26 (P2) — invisible keyboard focus (reproduced)

**Repro (owner):** two text boxes. Focus "First" and press Enter to select it. Tab to
"Second". It matches `:focus-visible` but has no outline or ring (identical pixels).
Delete then removes "First".

**Root cause.** The zone's inline `outline` style (`none`, or the selection ring) beats
every stylesheet rule, so the browser's focus ring never drew and nothing replaced it.

**Fix.** BuilderCanvas renders `ZONE_FOCUS_RING_CSS` once.
- It is an `::after` layer drawn over the widget, inside the zone edge: a 3 px **dashed
  amber** border (#f59e0b) with a 2 px dark inner line (#1e293b), `pointer-events: none`.
- The selection ring is unchanged and stays **solid indigo outside** the zone, so both
  marks can show at once and look different.
- Every declaration needs `!important`. The app's reset styles every `::after` with a
  specificity-boosted selector (`:not(#\#):not(#\#)::after { border: 0 solid }`, measured
  over CDP in Chromium), and that outranks a plain attribute selector.
- The ring is drawn in canvas-frame CSS pixels, and the frame is sized in real pixels at
  every zoom (`canvas-frame-style.ts`), so its on-screen width is the same at 50 % and
  200 %. The e2e spec checks this.
- It is editor chrome only: players never render BuilderCanvas.

**Kept, as asked:**
- Delete, the arrow keys and Ctrl+D act on the **selection**, never on focus. The
  Shortcuts dialog already says "Remove selected".
- Enter on a focused zone selects it, and Shift/Ctrl/Cmd+Enter adds it to the selection,
  so multi-select is unchanged.
- Focus does not change the selection.

## Group resize handles — focusable controls inside `aria-hidden` (reproduced)

**Repro (owner):** select two objects. Tab from the canvas object. Focus walks onto the
eight "Resize group …" buttons, which sit inside the `aria-hidden` group box, so a screen
reader user lands on controls that are not announced.

**Root cause.** The group box `<div data-group-selection-box>` carried `aria-hidden`, and
its eight handle `<button>`s were in the tab order. The handles also had no keyboard
behaviour and no visible focus.

**Choice: (a) real, labelled controls with keyboard resizing.** Option (b) would remove
them from the tab order and rely on an equivalent elsewhere. There is no equivalent today:
Properties has no width or height fields for a multi-selection, only align and
distribute. Removing the handles from Tab would have left keyboard users with no way to
resize a group.

**Fix** (all in `BuilderCanvas.tsx`; attributes, focus styling and a keyboard handler
only, with no change to the pointer math):
- `aria-hidden` is removed from the group box. The box itself has no role and no text, so
  it adds nothing to the accessibility tree.
- Each handle keeps its name, `aria-label="Resize group <nw|n|ne|e|se|s|sw|w>"`, which
  existing tests use.
- Each handle gains:
  - `aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight"`;
  - a `title` with the key help (`builderCanvas.groupResizeKeys`, in en, es and zh);
  - a 3 px solid amber `:focus-visible` outline, offset 2 px, in the same `<style>` as the
    zone ring.
- **Arrow keys on a handle** move that handle's edges by 1 % of the canvas (Shift: 10 %,
  Alt: 0.1 %). They scale every selected zone in the box with the same edge rules and 3 %
  floor as a pointer drag, through `scaleZoneInBox`. Each key press is one undo step.
- The handler stops propagation, so the canvas's window-level arrow nudge does not also
  move the group. Tab is never captured. A selection that includes a locked zone has no
  handles, as before.

**Single-selection handles (`SelectionChrome.tsx`), checked and not changed.** They are
not inside any `aria-hidden` subtree, and each is named ("Resize nw" … "Rotate
selection"). Rotate already has keyboard support. The eight resize buttons are reachable
by Tab but do nothing on keys. A single zone has width and height fields in Properties,
which is the accessible equivalent.

I did not add keys to them, for two reasons: the brief kept this work out of the files
where two other builders are changing drag and resize math, and an equivalent already
exists. It is a follow-up worth doing.

**Owed: real screen-reader testing** (VoiceOver on macOS and iPad, NVDA, TalkBack). The
checks here are Playwright's ARIA engine in both engines plus jsdom role queries; neither
is a screen reader.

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

**Board zones (EXTERNAL_HTML), measured.** The question was whether a zone's
`touch-action: none` reaches into a board's iframe and stops a pan over a full-canvas
board. It does not.
- A standalone probe was run in Playwright 1.59.1's Chromium: a scroll area, a zone with
  `touch-action: none`, and a null-origin sandboxed iframe inside it, driven by real CDP
  touch.
- The area still scrolled when the pan started on the board content (250 px; 207 px with
  `auto`), and the same happened with a same-origin iframe.
- So a zoomed full-canvas board can still be panned by touch.
- The corollary is also unchanged: a touch drag that starts *inside* a board still gets
  `pointercancel` inside the board, as it did before. Board-internal touch editing was not
  part of this report.

**Unverified:** real iPad and Android touch hardware. That is a bench check.
- The coverage that exists is Chromium touch emulation through CDP
  `Input.dispatchTouchEvent`, which gives real touch-action and implicit-capture behaviour,
  and WebKit with `hasTouch`.
- Playwright has no touch-move API for WebKit. The WebKit run therefore checks computed
  `touch-action` and replays synthetic `pointerType: "touch"` events, including the
  `lostpointercapture` hand-off.

## Tests

**Jest, written failing first.** The red counts are in the table at the top. Final counts,
all green:

| Suite | Tests |
|---|---|
| `apps/web/src/components/widgets/__tests__/image-alt.test.tsx` | 14 |
| `apps/web/src/components/template-builder/__tests__/image-alt-field.test.tsx` | 4 |
| `apps/web/src/components/template-builder/__tests__/builder-touch-focus.test.tsx` | 10 |
| `apps/web/src/components/template-builder/__tests__/group-resize-handles-a11y.test.tsx` | 8 |

What the suites cover:
- **`image-alt.test.tsx`:**
  - the resolver;
  - `WidgetPreview` IMAGE with live on and off, covering the informative, legacy,
    decorative and file-name cases;
  - a failed load hides the image and a load shows it;
  - a new `assetUrl` after an error shows again;
  - the success path keeps opacity, fit and `sigd-anim`.
- **`image-alt-field.test.tsx`:** the Properties field writes `alt`, shows legacy text, the
  decorative switch works, and the en/es/zh keys exist.
- **`builder-touch-focus.test.tsx`:**
  - touch-action;
  - a touch drag and a touch resize across the capture hand-off;
  - the canvas losing capture still ends the gesture;
  - pointercancel restores the geometry and leaves no undo entry;
  - a mouse control;
  - the focus-ring CSS, and Enter / Shift+Enter.
- **`group-resize-handles-a11y.test.tsx`:**
  - no tab stop inside `aria-hidden`;
  - the eight handles are found by role, name, title and `aria-keyshortcuts`;
  - the single-selection handles are not inside `aria-hidden`;
  - arrow keys resize the group in one undo step and do not reach the window nudge
    listener;
  - the west handle grows the group left, with the 3 % floor;
  - Tab is not captured;
  - the handle focus CSS;
  - the en/es/zh key.

Final suite runs, `--maxWorkers=2`, after the f234cadbb merge and the group-handle change:
- `src/components/template-builder`: 111 suites / 1039 tests, all green.
- `src/components/widgets` and `src/i18n`: 86 suites / 1749 tests, all green.
- Earlier on this branch, before the group-handle change, `template-builder`, `widgets`,
  `i18n` and `app/player` together: 350 suites / 5067 tests, all green.

**Playwright.** `apps/web/tests/e2e/builder-a11y-touch.spec.ts` has 10 tests. It was run
with `playwright.sandbox.config.ts` against `next dev`, `--workers=1 --trace off`, one
engine at a time, on the final tree:

| Engine | Passed | Skipped | Failed |
|---|---|---|---|
| Chromium | 10 | 0 | 0 |
| WebKit | 8 | 2 (the two CDP touch tests are Chromium-only) | 0 |

What the spec checks:
- **B23:**
  - the canvas `alt` attribute, and a live edit through Properties (including the
    decorative switch);
  - the accessibility tree of fullscreen Preview and of the player, with one informative
    and one decorative image. Playwright's ARIA engine runs in both engines; Chromium also
    reads the browser's own AX tree over CDP;
  - on the player, a 404 image with alt text has computed `visibility: hidden`.
- **B26:**
  - the screenshot pixels differ once the zone has focus;
  - the computed `::after` is dashed `rgb(245, 158, 11)`, against the solid indigo
    selection ring;
  - Delete removes the selected "First", not the focused "Second";
  - Enter selects the focused zone;
  - the ring's on-screen width matches at 50 % and 200 % zoom.
- **Group handles:**
  - Shift-select two images and Tab on from the last selected one;
  - every element that takes focus has no `aria-hidden` ancestor, has a name, and is the
    element `getByRole('button', { name })` finds;
  - all eight "Resize group …" handles are reached, and each shows a solid 3 px
    `rgb(245, 158, 11)` outline;
  - Shift+ArrowRight on the south-east handle moves the right edge and leaves the left
    edge;
  - one Ctrl+Z puts it back.
  - Against the pre-fix `BuilderCanvas.tsx`, this test failed in Chromium on its first
    focused handle: "focused "Resize group nw" sits inside aria-hidden".
- **B27:**
  - Chromium, real CDP touch: the owner's exact gesture moves the zone the same distance as
    a mouse, a touch resize works, each gesture is one undo step, and a pan outside the
    zones scrolls the zoomed canvas;
  - both engines, synthetic touch pointers: the drag survives the capture hand-off, and
    pointercancel restores the geometry with no undo entry.

**Neighbouring builder specs:**
- `builder-canvas-selection` (it also drives the group box), after the group-handle
  change: Chromium 7/7, WebKit 7/7.
- `builder-overlay-shortcuts`, `builder-canvas-selection` and `builder-text-fixes`, before
  the last master merge: 30/30 across Chromium and WebKit.
- `builder-media-editing`, Chromium:
  - A full run on a loaded machine gave 36 passed / 20 failed. The failures were timeouts,
    "Page crashed" and `newPage` timeouts, and `dmesg` showed the kernel OOM-killing
    `chrome-headless` and `next-server` processes during that run.
  - Every failed case was rerun on its own, and every one passes except line 517:
    - lines 162, 193, 216 and 235 (rotation and resize gestures);
    - the built-in media cases for Clinic 02 (both orientations; they failed twice under
      load), MyChart, Corporate 20 and Commencement;
    - the large-location directory cases for Metropolitan Ledger.
  - The one remaining failure, line 517 ("adapted portrait directory…", the `fillsScreen`
    poll at line 531), **also fails on the master source**, so it predates this branch.
  - None of these cases renders a native IMAGE, the group box or a focused zone.

**Guards on the final tree:**
- web `tsc --noEmit` (`NODE_OPTIONS=--max-old-space-size=4096`; tsconfig includes
  `tests/`): clean;
- `check-i18n-parity.cjs`: OK, 8982 keys in en, es and zh;
- `check-scene-css.cjs`: OK. "237 `<style>` tags across 169 widget files all route through
  sceneCss()". The new focus-ring `<style>` is in `template-builder/BuilderCanvas.tsx`,
  which is editor chrome outside that guard's widget scan. The failed-load guard adds no
  CSS;
- `check-inset-serialization.cjs`: clean (0 confirmed landmines). The 5 conservative flags
  are in files this branch does not touch;
- eslint: no new error in either count CI gates (jsx-a11y errors against
  `.a11y-baseline`, and `react-hooks/rules-of-hooks`). Each changed file was compared with
  its master version, linted over stdin under the same file name:
  - all new files: 0 errors, 0 warnings;
  - `BuilderZone`, `PropertiesPanel`, `field-controls`: the same counts as master;
  - `BuilderCanvas`: **+1 `react-hooks/refs` error**. It is reported on master's own,
    unchanged `onPointerDown={(e) => onGroupResizePointerDown(e, h)}`. The React Compiler
    lint surfaces it as soon as any attribute on that handle button changes; adding only
    the `title` is enough. The new key handler reads no ref. Fixing it means reworking
    `onGroupResizePointerDown`, which is pointer-path code that other builders are
    changing, so I left it. It is not a gated rule;
  - `WidgetRenderer`: **+1 warning**, `jsx-a11y/no-noninteractive-element-interactions`,
    for `onError`/`onLoad` on the `<img>`. The rule is set to "warn" with no handler list,
    so it also counts image load events. Warnings are not gated.

**Bundle.** A production `next build` was run under the shared heavy-process lock with no
dev server running, then `check-bundle-budget.cjs` reported OK. The baseline was not
touched.

| | Final (this branch) | Before the group-handle change | Delta | Ceiling (baseline + tolerance) |
|---|---|---|---|---|
| Largest chunk, raw | 881,638 B | 880,555 B | +1,083 B | 1,074,538 B |
| Largest chunk, gzip | 211,599 B | 211,257 B | +342 B | 211,807 B (**208 B left**) |
| Total | 21,304,707 B | 21,301,555 B | +3,152 B | 21,321,000 B (16.3 KB left) |

The largest chunk is the builder chunk (`3sw-0aem5iny-.js`).

Against master d0892f441, built from the same tree with only the touched files reverted,
the first commit cost +1,044 B raw, +285 B gzip and +5,629 B in total. So the branch adds
roughly 630 B gzip to the builder chunk.

**Watch:** only 208 B of gzip headroom remains on that chunk. The next builder change may
red the gate, and the gate's own rule is to shrink the chunk, not raise the baseline.

## Live screens

- `ImageWidget` runs on players, including Chromium-83 Taurus. Two things change there:
  - the `<img alt>` attribute carries the authored text, or `""` exactly as before;
  - an image whose load fails is now `visibility: hidden`, so the glass shows nothing
    instead of the broken-image icon with alt text. With `alt=""` that case already
    painted nothing.
- Pixels and layout of loaded images are unchanged.
- `image-alt.ts` is plain ES string code with no CSS.
- Everything else is builder-only, so players never render it: the focus rings,
  touch-action, the drag fixes, the group handles and the Properties field.

## Still unverified

- Real iPad and Android touch hardware (a bench check).
- Real screen readers: VoiceOver, NVDA, TalkBack.
- Keyboard resizing for single-selection handles (not built; see above).
- The seven `<img>` themed variants keep their fixed alt text (not fixed; see the table).
