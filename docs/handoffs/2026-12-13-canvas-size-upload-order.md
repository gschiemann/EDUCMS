# Handoff — canvas size, upload order, Preview fit, square flip (2026-12-13)

Branch `claude/canvas-size-upload-order`, cut from `claude/editor-recovery-safety`.
Four owner-reported template-editor bugs. Every bug was reproduced first: a Jest
test on the real components and a browser spec
(`apps/web/tests/e2e/builder-canvas-size-upload-order.spec.ts`), both failing on
the base and passing after the fix, in Chromium **and** WebKit.

Counts of every suite run before the push are in the Lead's hand-back message.

## Bug 1 — looking at a canvas dimension resized the design (blocker)

**Reproduced: yes.**

- Jest, base: `properties-focus-blur-sweep.test.tsx` — 4 of 5 red
  (`design 15360×1080 · Width (px) · blur (Tab): store changed (meta: screenWidth 15360→10000); marked dirty; undo history 0→1`,
  same for Enter and Escape; `1920×128 · Height (px) … 128→200`).
  `canvas-size-field.test.tsx` — 5 of 7 red.
- Browser, base: the three bug-1 tests red in both engines (size badge read
  `10000×1080` / `1920×200`, "Unsaved" showed).

**Cause as found.** `NumField` (PropertiesPanel.tsx) committed on every blur and
on Enter the value it *displayed*, clamped to its `min`/`max`, whether or not
anything was typed. The canvas fields used `min=200 max=10000`; the create flow
offers 100–15360. The display also rounds to 2 decimals, so the same mechanism
rewrote every zone's X/Y/Width/Height on a plain Tab. The shared `TimeField`
(`components/ui/time-field.tsx`) had the same shape: blur/Enter re-committed its
display text, turning a stored `8:00 AM` into `08:00`.

**Fix.**
- `apps/web/src/lib/canvas-size.ts` — the one range, `CANVAS_SIZE_MIN = 100`,
  `CANVAS_SIZE_MAX = 15360` (the widest any entry allowed before).
- `NumField` commits only a value the operator typed, and only if it differs
  from what was shown. Focus + Tab / Enter / Escape without typing writes
  nothing; Escape discards typing. New `outOfRangeMessage` prop: a typed value
  outside `[min, max]` is refused (old value stays, `role="alert"` message,
  `aria-invalid`) instead of clamped. Only the canvas fields use it; other
  number fields keep clamping a typed value as before.
- `TimeField` commits on blur/Enter only a pending draft or a highlighted menu
  option (the rule `DateField` already followed).
- Create flow (`CreateTemplateFlow.tsx`): custom W/H use the shared constants;
  out of range shows the message and disables Start blank / Describe / preset
  tiles. Adapt for LED (`templates/page.tsx`): same constants, keeps its
  existing clamp of a chip-computed size.

**Every design-size entry (grep for `15360|10000|8192|max={…}` near width/height
and `screenWidth` with a number input):**
| Entry | Before | Now |
|---|---|---|
| Editor ▸ Properties ▸ Canvas Resolution (`PropertiesPanel.tsx`) | 200–10000, clamped on any blur | 100–15360, typed only, refused with message |
| Gallery ▸ Create ▸ Custom size (`CreateTemplateFlow.tsx`) | `min/max` attributes only, **no enforcement** | 100–15360, message, start disabled |
| Gallery ▸ Adapt for LED ▸ Custom (`templates/page.tsx`) | clamp 100–15360 | clamp via shared constants |

Not design sizes (left alone, listed for completeness): `KioskSplash.tsx` and
`ScreenSettingsMenu.tsx` (a physical screen's canvas, 32–8192), `SurfacePreview.tsx`
(sports surface preview, 64–8192), the AI designer routes (API caps 8192).

**API range (reported, not changed).** `TemplateCreateSchema` /
`TemplateUpdateSchema` (`packages/api-types/src/index.ts`) take
`screenWidth: z.number().optional()` — any number; the column is
`Int @default(1920)`. The update handler writes it only when truthy. The AI
designer schemas cap at `.max(8192)`.

**What the operator sees.** Clicking into Width/Height and leaving changes
nothing. Typing 20000 shows "Enter a size from 100 to 15360 pixels. The canvas
is still 128 px." (en/es/zh) and the field shows the old value.

**Not verified / decision for the Lead.** The create flow had no enforcement, so
a size above 15360 or below 100 *could* be created by typing before today; it
is now refused. If any customer relies on that, widen `CANVAS_SIZE_MAX`.

### The sweep (`properties-focus-blur-sweep.test.tsx`)

Mounts the real Properties panel for the design (1920×1080, 15360×1080,
1920×128, 20000×50) and for one variant of each of the 96 registered widget
types plus TEXT in px mode, opens every collapsed section, discovers every
text-like and number input by query (1,137 fields), and leaves each by
blur (Tab), Enter and Escape. Asserts: store data deep-equal, not dirty, undo
and redo unchanged, no transaction left open. **Base: 1,194 failures.** Every
one traced to three fields/components, all fixed:

1. Canvas **Width (px)** / **Height (px)** — out-of-range designs (`NumField` clamp).
2. **Position & size X (%), Y (%), Width (%), Height (%)** — all 96 widget
   types (`NumField` re-committed its 2-decimal display).
3. **BELL_SCHEDULE period 1–7 start time / end time** (14 fields) — `TimeField`
   re-committed its display text.

Nothing was exempted. px mode was not caught (its value is already the rounded
integer, so the comparison matched).

## Bug 2 — a slow image upload overwrote a newer background choice (blocker)

**Reproduced: yes.**

- Jest, base: `upload-newest-choice-wins.test.tsx` — 16 of 21 red (the 5 green
  are the "ordinary upload still applies" controls).
- Browser, base: Sunset-mid-upload and Remove-mid-upload red in both engines;
  the plain-upload control green.

**Cause as found.** `BackgroundPanel.handleFile` (~L210) and the Properties
backdrop `handleFile` (`PropertiesPanel.tsx`, CanvasBackdropSection) applied the
upload result unconditionally after `await uploadAssetDirect`.

**Fix — an intent token, not a value comparison.** `useBuilderStore.ts` gains
`bgIntent`, `zoneIntent`, `loadEpoch` (monotonic, never reset, never in
history). `bgIntent` advances on any `setMeta` that names a background field
(even with the same value), on any write that changes a background field (undo,
redo, paste, draft restore — through both the store's `set` and the public
`setState`), on `init()` and on starting a background upload.
`upload-intent.ts` exposes `beginBackgroundUpload()` /
`backgroundUploadStillWanted()` and the zone equivalents. A losing upload shows
a calm toast ("…is in your media library. It was not applied, because you chose
a different background while it uploaded.", en/es/zh) and is not deleted.

**Other upload-then-apply handlers (grep `uploadAssetDirect` in the editor):**
| Handler | Had the bug? | Now |
|---|---|---|
| `BackgroundPanel.tsx` background upload | yes | token |
| `PropertiesPanel.tsx` ▸ Backdrop upload | yes | token |
| `BuilderZone.tsx` drop on IMAGE / LOGO / STAFF_SPOTLIGHT / IMAGE_CAROUSEL | yes — applied after a newer picture or Undo, and on another design with the same zone id; the carousel appended to the list as it was at drop time | `zoneIntent` token; reads the zone live at completion |
| `AssetLibraryModal.tsx` upload (image replace, logo, video poster, carousel photos — every picker in the panel goes through it) | yes — the result was applied after the picker was closed mid-upload | ignored after close, toast |
| `BuilderCanvas.tsx` `placeDroppedImageFiles` (adds a new image) | partly — already stopped on a design switch; placed on whichever page was open at completion | also stops on page switch / reload, notice via callback |
| `components/assets/AssetPicker.tsx` | not an editor handler (Media Library / playlists) | not changed, not tested |

Scenes: the background is the design's meta, shared by all pages, so switching
pages does not change the target; switching designs (or re-opening the same
one) does and is covered.

**Hunks in `BackgroundPanel.tsx`** (owned jointly with the background-paint
builder): imports (+3 lines at L9), `tPanel` (+1 at L132), and inside
`handleFile` only: `const intent = beginBackgroundUpload()` before the `try`, and
the `if (!backgroundUploadStillWanted(intent)) { toast(…); return; }` guard
before `applyImage(fileUrl)`. `applyImage` itself is untouched.

**Not verified.** A real slow network on a deployed build; the converted-video
path in AssetLibraryModal when closed mid-conversion (it aborts as before and
logs; no toast).

## Bug 3 — landscape Preview cut off the right edge

**Reproduced: yes.**

- Jest, base: `preview-fits-content-box.test.tsx` — 4 of 4 red (stage 1440 in
  a 1408 content box).
- Browser, base: all three Preview tests red in both engines (e.g. WebKit,
  1920×1080: the fit overshot the content box by 5%).

**Cause as found.** The scale came from `getBoundingClientRect()` of the stage,
which includes its `p-4` padding.

**Fix.** `compute` reads the content box: `clientWidth/Height` minus the
computed padding, still driven by the existing ResizeObserver. **Hunk in
`TemplatePreviewModal.tsx`:** the body of `compute` only (L216–229). Nothing
else in the file changed.

**Verified** in both engines: designs 1920×1080, 1080×1920, 1080×1080 at windows
1280×720, 1440×1000, 1920×1080 and 1024×768 — left/top/right/bottom edges inside
the clip, one axis filling it, aspect kept.

**Could not verify: 390×844 phone.** Below 1024 px the builder shows "Larger
screen required" and Preview cannot be opened; the phone geometry is covered by
the Jest test only. The gallery's own preview is a different component
(`TemplatePreviewModal` inside `app/[schoolId]/templates/page.tsx`) — not
examined.

## Bug 4 — "Flip to portrait" on a square marked it changed

**Reproduced: yes.** Jest base: 2 of 3 red; browser base: the square test red in
both engines.

**Fix.** `flipCanvas` returns early when width equals height (no dirty, no undo
entry). The toolbar control is `aria-disabled` on a square, with the reason as
its name, its `title` and a visible tooltip on hover and keyboard focus ("This
canvas is square, so turning it would not change anything.", en/es/zh).

**Orientation a square is saved with today: `LANDSCAPE`.** Derived as
`screenHeight > screenWidth ? 'PORTRAIT' : 'LANDSCAPE'` in `BuilderShell.tsx`
(both save paths, ~L560 and ~L1027), `create-template-flow.ts` `orientationOfSize`,
Adapt `resolveCanvas` (`templates/page.tsx`), and on the API in
`templates.controller.ts` (create, persist-generated, duplicate/adapt paths).
Not changed. The toolbar label next to the control still reads "Landscape" for
a square.

## Running the browser specs here

Playwright 1.59.1 is pinned; the container's pre-installed browser is a
different build and WebKit was absent. Browsers were installed to a scratch
`PLAYWRIGHT_BROWSERS_PATH` and WebKit's system libraries with
`npx playwright install-deps webkit`. Dev server:
`NEXT_PUBLIC_API_URL=http://api.invalid/api/v1 npx next dev -p 3200`.

## Changes made in the Lead's review, at merge (2026-12-13)

Everything above is the builder's record. These points were changed after
the Lead read the diff and ran the tests; where this section and the text
above disagree, this section describes what ships.

**1. A zone upload loses only to a later choice of PICTURE.** As built, the
zone counter advanced whenever a zone's config object was replaced, so setting
the corner radius, the fit, the opacity or the rotation while a file uploaded
threw the upload away with the "not applied" notice. The counter now advances
on a change to the zone's picture keys only (`zone-media-keys.ts`:
`assetUrl`, `imageUrl`, `logoUrl`, `url`, `photoUrl`), when the zone appears,
disappears or becomes another widget type, and when a newer replacement
upload starts. `upload-newest-choice-wins.test.tsx` fails if a drop writes a
picture key that list does not hold.

**2. A photo dropped on a carousel is an addition.** It takes a token with no
counter (`beginZoneUpload(id, 'add')`): it is appended to the list as it
stands when the upload finishes and is dropped only if the carousel is gone,
or the design was reloaded or replaced. Two drops in a row both land (as
built, the second cancelled the first).

**3. The moment after the upload.** `assignMediaSource` reads the picture's
size before applying it. It used to give up silently when the zone's config
object was no longer the one it started with. It now follows rule 1, keeps
any other change made in that moment, and answers whether it applied; the
drop handler shows the "in your media library" notice when it did not.

**4. The number field.** Merged with the held-draft work from the same batch:
it commits only a typed value that differs from what it showed (this
branch), and while such a value is held the template counts as unsaved and a
keyboard save writes it first (`held-text-field.ts`). That exposed a store
rule that compared only zones and canvas settings to decide "the typing
ended and nothing else was written": a number field whose write lands
elsewhere (the touch idle return) would have shown a changed template as
saved. `endTextInProgress` now decides by the edit revision
(`number-field-unsaved.test.tsx`).

**5. The toolbar label.** A square canvas reads "Square" (it read
"Landscape"). The orientation label and the flip control's name come from the
message files (en, es, zh). The orientation a square is SAVED with is still
`LANDSCAPE`, unchanged.

**Decisions on the builder's open questions.** The create flow refuses a
custom size outside 100–15360 px, the same range the editor and Adapt use —
accepted. A stored size outside the range is kept until a new value is typed.

**Known edge, not handled.** Picking, mid-upload, the very picture an item
already shows is not seen as a later choice (nothing changes), so the upload
still replaces it.
