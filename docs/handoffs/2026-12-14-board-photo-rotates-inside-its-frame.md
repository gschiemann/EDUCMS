# A board photo turns inside its frame (2026-12-14)

**THIS CHANGES WHAT A SCREEN DRAWS FOR EVERY BOARD SLOT THAT HAS A SAVED ROTATION.** Until now a
saved turn rotated the slot element itself — the frame the board's designer drew — so a
non-square frame stood out of its place and covered its neighbours. From this change the
picture turns inside the frame and the frame stays exactly where it was. A slot with no saved
rotation draws exactly as before (measured, below). Before/after screenshots of the board where
the defect was found, in the editor, Preview and both player paths, in Chromium and WebKit:
`docs/handoffs/2026-12-14-board-photo-rotates-inside-its-frame/` (file names say surface,
engine, before/after).

## The defect and its cause

On "Brookfield Tour Takeaway" (`apps/web/public/templates/custom/brookfield/07-tour-takeaway.html`,
3840 × 2160) the photo slot is 1520 × 2160 design pixels and the title column starts at x = 1690.
A portrait photo, *Show whole image* (Contain), *Rotate right 90°*, Save, reopen: the photo was
drawn out to x = 1838 — 148 design pixels over the title column — in Chromium and in WebKit
(first commit, measured by the colours of a test picture, not by an element's box).

Cause: `apply()` in `apps/web/scripts/board-media-controls.ts` (the media companion baked into
every board) applied a saved rotation as `transform: rotate(N)` **on the slot element**. A
W × H frame turned a quarter is H × W around the same centre, so it stood out by half the
difference of its sides on two sides. An earlier change made rotated objects on the editor
*canvas* respect their rotated bounds (`rotated-bounds.ts`) — a different surface; it did not
touch boards.

## Slot kinds (derived by scanning, not guessed)

A real-browser scan of all 388 board files (330 under `public/templates`, 58 under
`public/holiday-templates`), every element the companion treats as a slot:

| kind | slots | how it is turned now |
|---|---|---|
| background-painted `<div>` (incl. `data-widget="image-slot"` menu items, kiosk cards) | 261 | one inner layer `[data-educms-turned-picture]` paints the slot's own background image turned, positioned in the slot's `background-origin` box, clipped to its `background-clip` box and corner curve, under the slot's content (z-index −1 in the slot's own stacking context); the slot's own image is set aside by a marker attribute and one injected rule |
| empty slot, painted on demand (becomes the kind above) | 257 | same |
| `<img>` that is the slot | 95 | the element's own transform draws the picture turned; `clip-path` holds it to the element's own box — or to the shape of the board's own `clip-path` (polygon, inset, circle, ellipse), carried through the inverse transform so it stays put on screen |
| `<video>` that is the slot (3 with a poster key) | 11 | same as `<img>`; the picture's shape is the poster's until the video first plays or seeks, then the video's |
| container whose pictures are child `<img>`s — the native carousel's two cross-fading layers (homebuilder, Brookfield) | 62 | each picture element as above; a copy of the picture the board's legacy painter also writes as the slot's own background is set aside |
| kiosk screens built when opened | (counted per screen in the sweep) | as above, by kind |

Not visible at load: 18 (news-board videos shown once they have a source, portrait-only and
off-screen elements) — the sweep paints every slot first and opens every kiosk screen one step deep.

## Which angles can be saved

`SelectionControls.tsx` (`RotationInputs`): two ±90° buttons **and a number input that accepts any
number**, normalised to [0, 360). Older saves can hold any number, a negative or a fraction. The
companion normalises any finite number (`normalizeTurn`) and treats anything else as no turn. At a
quarter turn every fit is exact without knowing the picture's size; at any other angle Contain uses
the picture's natural size (the largest undistorted picture whose turned outline fits), Cover
covers the frame (the smallest that does, once the size is known), Fill stretches to the frame's
box in the picture's axes; the frame clips whatever extends past it.

## What changed

Source:
- `apps/web/src/lib/board-media-rotation.ts` — the geometry, pure (Jest:
  `src/lib/__tests__/board-media-rotation.test.ts`, 301 cases). Written without destructuring: the
  companion's esbuild target (Chromium 83, Safari 12) refuses to lower it.
- `apps/web/scripts/board-media-controls.ts` — the companion: never transforms the slot; turns the
  picture per kind (table above); re-applies when a turned picture's source, poster, style or size
  changes (MutationObserver on turned elements only; ResizeObserver where the engine has it —
  Chromium 64+, Safari 13.1+); suspends a board's own *transform* transition on a turned picture
  (an in-between turn would escape the clip), keeping its other transitions; every inline write is
  restored when the turn is removed.
- `apps/web/scripts/inject-media-controls.cjs` — marker `EDUCMS-MEDIA-CONTROLS-V2` → `V3`.
- `apps/web/tools/check-board-editability.cjs` — looks for `V3`.
- `apps/web/public/templates/CLAUDE.md` — the V3 marker, the two `_editor` pages the full walk
  skips, and the rule "a rotation turns the picture, never the slot".

Generated (re-run, never hand-edited):
- 390 board files: `node apps/web/scripts/inject-media-controls.cjs` (388) plus the two `_editor`
  pages by path (the walk skips `_`-prefixed paths; the editability gate reads them).
- `apps/api/src/ai/designer-exemplars.generated.ts` — `node apps/api/scripts/build-designer-exemplars.cjs`
  (rulebook: board HTML feeds it). Only source hashes and the stripped runtime's name change
  (`…-V2` → `…-V3`); the exemplar content is identical. No API behaviour changes.

Tests:
- `tests/e2e/board-photo-rotation-frame.spec.ts` — the reported steps in the editor (first commit,
  red on master), then Preview and the player on both of its paths (full-screen template, and a
  template slide of a mixed playlist).
- `tests/e2e/board-photo-rotation-sweep.spec.ts` — the corpus sweep (below).
- `tests/e2e/board-photo-rotation-restore.spec.ts` — every way back from a turn, one board per kind.
- `tests/e2e/helpers/rotation-pixels.ts`, fixtures `rotation-{portrait,landscape}.{png,webm,mp4}`.
- Updated (they asserted the old behaviour — the slot element carrying the rotation matrix):
  `builder-media-editing.spec.ts`, `board-media-compatibility.spec.ts`,
  `board-media-source-restoration.spec.ts`.

## A drift found on master, and what this change ships

The companion baked into master's boards was built from an **older** source than master's own
`board-media-controls.ts`: master's source adds `safeMediaSource` (a protocol check on media
addresses that also rewrote every address to an absolute URL) that was never injected. Any
re-injection ships it. Shipped here: the protocol check, but the address written **as given**,
exactly as the boards on screens do today — with the absolute rewrite,
`board-media-source-restoration.spec.ts` (a relative authored poster restored on Undo) failed.
That one line (`safeMediaSource` returns `raw`) is the only change outside rotation.

## Evidence (numbers filled from the runs listed)

RESULTS_PLACEHOLDER

## What did not change, and why

- The canvas image widget (`rotated-bounds.ts`, `ImageWidget`, crop/position): another branch.
- The emergency path, the player's manifest and credential code, `apps/player`: not touched.
- No schema, migration, API, CI workflow, dependency or baseline change.
- Posters: not regenerated, `POSTER_VERSION` not bumped — measured unchanged (above).
- `<img>`/`<video>` slots with a board's own transform or animation: while turned, that transform is
  held at the value it had when the turn was first applied (as before this change — the old code
  froze it too). Background-painted slots keep their own animation now (the turned layer moves with
  the slot); before, turning froze it.
- Old screens without ResizeObserver (Safari < 13.1): a turned picture whose frame changes size
  later is re-turned on the next message, load or source change, not at the resize itself.

## Found, not fixed (outside this change)

1. **News boards hide their video for good after an interrupted play.** On `hs/morning-news*`,
   `school/*news*`, a `play()` cut short by a new source rejects, and the board's catch adds
   `failed` to the video frame (`display: none`) with nothing to remove it. Met with or without a
   turn (the restore spec's twin run without a turn hits it too). The sweep clears the class before
   measuring and counts it (`failedCleared`).
2. **Native-carousel boards race the companion's fit at load.** On the homebuilder/Brookfield
   boards a fit-only saved style sometimes ends with `background-position: center` and sometimes
   with the adapter's `0% 50% !important` — two runs of untouched master differ the same way.
3. **Linux WebKit never loads `hs/morning-news.html`'s video** in the test browser (readyState 0
   for the board's own file and a replacement). Named in the sweep's `NOT_JUDGED` for WebKit; the
   same slot kind is judged in WebKit on two other boards.
4. The companion source/bundle drift above: worth a check in CI (rebuild the companion and compare
   with one board's baked copy).

## Decisions for the owner

1. **Approve the visual change**: every saved turn on a board now draws inside its frame (the
   screenshots). Customers' saved designs keep their `rotation` value and now draw inside the frame;
   nothing in saved data changes.
2. The editor's rotation input accepts any angle. At a non-quarter angle the picture is centred
   (a board's alignment such as "hug the left" applies at quarter turns only) and Cover/Fill show
   the frame's corners filled by the turned picture. Keep any angle, or restrict the control to
   quarter turns? (No change made.)
3. The `safeMediaSource` drift: keep "check the protocol, write as given" (this change), or adopt
   the absolute rewrite and update the poster-restoration spec?
