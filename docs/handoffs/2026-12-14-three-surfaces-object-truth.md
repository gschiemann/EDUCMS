# One composition, three surfaces: the objects (2026-12-14)

Branch `claude/three-surfaces-object-truth`, cut from `origin/master` at `818767d25`. Web tests only. No product code changes, no player change, no schema, API, CI or emergency change.

## What was asked

Editor invariant 3 holds the canvas, Preview and the player to one background on the composition's own rectangle (`apps/web/tests/e2e/background-truth.spec.ts`). Nobody had asked the same question of the objects drawn on that background. This branch asks it: one saved template is opened on all three surfaces, and every object is compared on each.

A screen draws a template through two separate copies of the zone box, so the player is measured both ways, as two surfaces:
- **the full-screen path:** the playlist is the template (`apps/web/src/app/player/page.tsx`, zones `[data-zone-id]` under `[data-edu-player-root="template"]`);
- **the slide path:** the template is an item of a mixed playlist (`apps/web/src/app/player/TemplateSlide.tsx`, zones `[data-slide-zone-id]` under `[data-slide-kind="template"]`).

That makes four surfaces in all.

## What the suite does

`apps/web/tests/e2e/three-surfaces-object-truth.spec.ts`, run in both engines.

- **One template, 1920×1080, 14 objects.** Images:
  - fit cover;
  - fit contain (letterboxed inside its own box);
  - contain rotated 45°;
  - cover rotated 90°;
  - image opacity 0.5 with zone opacity 0.8;
  - corner radius 60 px.

  Text objects:
  - text aligned left;
  - centred text at 300 px in a small box, which the fit-scaler has to shrink;
  - text aligned right and rotated 30°;
  - rich text aligned right, bold, line height 1.1.

  Also two overlapping objects (the upper one is listed first, so document order alone would stack them wrong) and two objects partly off the canvas (right edge and bottom edge).
- **Surfaces.**
  - The builder canvas and Preview come from one builder load (1440×900). Preview is opened with the real "Fullscreen preview" button.
  - The web player is loaded at four display shapes: 1920×1080 (the design's shape), 1080×1920 portrait, 1080×1080 square and 3840×1080 ultra-wide. It is loaded once per shape on each path.
    - Full-screen path: the manifest's playlist carries the template.
    - Slide path: the manifest's playlist carries one item in the shape the API's `templateManifestItem` sends (`apps/api/src/screens/manifest-template.ts`: `kind: 'template'`, `url: ''`, `mime_type: application/x-venueos-template`, the same serialised template, `duration_ms` one hour). As the only item in the playlist, it stays on the glass while it is measured.

  That is nine page loads per engine.
- **Per object, on every surface:**
  - **The box.** The zone's box (the bounding box when rotated), normalised to the composition's rectangle, is compared with the saved geometry, worked out independently from x / y / width / height / rotation. Tolerance: 1 device pixel of the surface being measured.
  - **The drawn text.** For text objects, the box around the drawn text (a DOM `Range`) is normalised the same way and compared with the canvas's. Tolerance: 1 device pixel of the coarser surface.
  - **Colours.** 25–64 points are sampled per object and compared with the colour the saved settings give: the picture's quadrant, the template background where contain letterboxes or a rounded corner cuts the picture, the computed blend for opacity, the upper object where two overlap, and, past the composition's edge, anything but the object's own colour (clipping). Points within 10 design px of an edge in the picture are skipped, because resampling at another scale makes them ambiguous. Tolerance: 12 per channel.
- **It cannot pass by comparing nothing.** Each surface asserts it compared all 14 objects and more than 42 sample points, and an object with no sample compared is itself a disagreement.
- **It is data-driven from the editor's code.** The first test reads the following from source:
  - the fields of `Zone` (`template-builder/types.ts`);
  - the `_zone*` keys of the "Position & size" controls;
  - every control `key` in the Image case and in the Text / Rich text case of `PropertiesPanel.tsx`.

  Each property must be either set by an object (`props`) or listed in `NOT_DRAWN` with a reason. A property added later fails this test until someone places it, and a stale entry in either list fails too.
- **Web fonts.** The harness refuses every host except the app and the fake API on every surface, so no surface loads a web font that another does not. Service workers are blocked, so the player fetches the picture itself, which it does when it has no worker.

### Measured (both engines, all green as committed)

| Surface | Objects | Samples | Largest box offset (device px) | Largest text-box offset | Largest colour error |
|---|---|---|---|---|---|
| canvas, chromium / webkit | 14 / 14 | 470 / 470 | 0.02 / 0.30 | reference | 6 / 8 |
| Preview | 14 / 14 | 465 / 465 | 0.01 / 0.31 | 0.02 / 0.16 | 1 / 1 |
| screen 1920×1080 | 14 / 14 | 450 / 450 | 0.02 / 0.43 | 0.02 / 0.16 | 1 / 1 |
| screen 1080×1920 | 14 / 14 | 450 / 450 | 0.01 / 0.24 | 0.02 / 0.16 | 1 / 1 |
| screen 1080×1080 | 14 / 14 | 450 / 450 | 0.01 / 0.24 | 0.02 / 0.16 | 1 / 1 |
| screen 3840×1080 | 14 / 14 | 450 / 450 | 0.02 / 0.43 | 0.02 / 0.16 | 1 / 1 |
| slide 1920×1080 | 14 / 14 | 450 / 450 | 0.02 / 0.43 | 0.02 / 0.16 | 1 / 1 |
| slide 1080×1920 | 14 / 14 | 450 / 450 | 0.01 / 0.24 | 0.02 / 0.16 | 1 / 1 |
| slide 1080×1080 | 14 / 14 | 450 / 450 | 0.01 / 0.24 | 0.02 / 0.16 | 1 / 1 |
| slide 3840×1080 | 14 / 14 | 450 / 450 | 0.02 / 0.43 | 0.02 / 0.16 | 1 / 1 |

"screen" is the full-screen path and "slide" is the slide path. Both compare 15 fewer samples than Preview because their clipping check is left out (see "Found, not fixed").

**Time** (ten tests per engine):
- chromium: 20.7 s. The canvas and Preview take 3.9 s; each full-screen shape takes 1.9–2.4 s, and each slide shape 1.8–2.0 s.
- webkit: 37.9 s. The canvas and Preview take 9.1 s; each full-screen shape takes 3.3–4.2 s, and each slide shape 2.7–4.2 s.

Both runs used `next dev` with routes already compiled. A cold dev server adds compile time to the first test.

## How the suite was shown to fail when the product is wrong

None of these edits was committed; each was reverted after its run.

1. Temporary breakage in Preview (`TemplatePreviewModal.tsx`): zone `zIndex` forced to 0, the rotation sign flipped, and widget alignment forced to left. Temporary breakage on the canvas (`BuilderZone.tsx`): zone opacity ignored. Run in chromium, it went red with 64 canvas and 134 Preview disagreements:

   | Surface · object · check | Disagreements |
   |---|---|
   | canvas · `img-opacity` · colour (e.g. rgb(126,35,35) where 107,34,34 is wanted) | 64 |
   | Preview · `img-rot45` · colour | 48 |
   | Preview · `img-rot90` · colour | 64 |
   | Preview · `overlap-low` · colour | 8 |
   | Preview · `overlap-top` · colour | 8 |
   | Preview · `text-autofit` · text box | 1 |
   | Preview · `text-rot` · text box | 1 |
   | Preview · `text-rot` · colour | 4 |

   (Rich text stayed right-aligned under the forced-left mutation, correctly: the zone's own `textAlign` override CSS still applies there, as it does on every surface.)
2. Two temporary breakages of the slide path (`TemplateSlide.tsx`), each run alone in chromium with the assertion replaced by a log line so that all eight player tests report:

   | Breakage | Slide path, at each of the four shapes | Full-screen path |
   |---|---|---|
   | Rotation sign flipped (`rotate(${-rot}deg)`) | 117 disagreements: `img-rot45` colour 48, `img-rot90` colour 64, `text-rot` colour 4, `text-rot` text box 1 | 0 at every shape |
   | Zone opacity ignored | 64 disagreements, all `img-opacity` colour | 0 at every shape |

   The full-screen path staying at 0 shows that the two paths are measured separately: a defect in one cannot hide behind the other.
3. Temporary breakage in the editor: an Image control `key="flipX"` added to `PropertiesPanel.tsx`. The first test went red: `a property the editor sets is neither drawn by an object in this suite nor listed in NOT_DRAWN`, received `["Image: flipX"]`.

These runs also prove that the components are mounted (`apps/web/CLAUDE.md` rule 9). The suite opens the real route entries:
- the builder at `/[schoolId]/templates/builder/[id]`;
- Preview through its toolbar button;
- `/player`.

It finds zones only through attributes that the mounted components render: `[data-template-canvas]` comes from BuilderCanvas and `data-zone-id` from BuilderZone; `data-preview-zone` appears only in TemplatePreviewModal; `data-edu-player-root="template"` comes from `player/page.tsx`, with zones inside TemplateScaler; `data-slide-kind="template"` is rendered by `player/page.tsx` around `<TemplateSlide>`, and `data-slide-zone-id` only by `TemplateSlide.tsx`. An edit to `BuilderZone.tsx`, `TemplatePreviewModal.tsx` or `TemplateSlide.tsx` changed what the suite measured, which is a runtime proof that all three are on the rendered path. No UI file was edited in the committed change.

## The background on the slide path

`apps/web/tests/e2e/background-truth.spec.ts` held the canvas, Preview and the full-screen player to one background, but it never booted the slide path, even though `TemplateSlide.tsx` paints the background itself (`templateBackground` → `TemplateScaler`'s backdrop). Its screen tests now run on both paths, using the same slide item as the object suite. The template-path tests keep their titles; each slide copy adds " — as a slide of a mixed playlist". That is ten slide tests:

- **Transparent picture over a base colour** (bug 1 forms), at 1920×1080: white base, where the label stays black on white; and no base colour, where black shows through the transparency and blue under the opaque part.
- **Marker on the picture's colour boundary** (bug 2), at 1920×1080, 1080×1080, 1080×1920 and 3840×1080: the slide's marker and boundary coincide at every shape. Measured marker / boundary in CSS px: 480 / 480, 270 / 270, 270 / 270, 480 / 480.
- **Matching aspect, every pixel** (the hard constraint), at 1920×1080, 3840×2160, 1080×1920 and 2160×3840: the slide's paint equals the full-screen `cover` reference, with 0 differing pixels.

**Result:** the slide's background does not differ from the full-screen path's, in either engine.

| Engine | Player tests (both paths) | Time |
|---|---|---|
| chromium | 20/20 passed | 40.3 s |
| webkit | 20/20 passed | 1.3 min |

The ten slide tests add roughly half of each figure. The builder tests of that spec were not re-run; they are unchanged.

**Proof of failure** (local, reverted). I reintroduced the old defect in `TemplateSlide.tsx`: the picture painted `cover` over the whole slide box instead of on the composition (no backdrop). The slide's bug 2 test then failed at square, with the boundary at 60 px against the marker at 270; at portrait, where no boundary was found in the row; and at ultra-wide, with the boundary at 960 against 480. The design's shape and the matching-aspect tests still passed, which is correct: on a matching shape the two paints are identical.

## What the operator sees

Nothing changes: this branch adds a test and this note. The canvas and Preview agree with the saved template on every object and property covered, in both engines, to well under a device pixel.

## Found, not fixed

### The screen paints an object past the design's edge into the letterbox bars

- **Odd one out:** the player.
- **Shapes:** 1080×1920 portrait, 1080×1080 square and 3840×1080 ultra-wide, in both engines, on both player paths.
- **What the canvas and Preview do:** they clip an object at the composition's edge. The canvas frame and the Preview stage are both `overflow: hidden` on the composition's rectangle.
- **What the player does:** it clips only at the screen (`TemplateScaler`'s outer box is `overflow: hidden`; the scaled scene inside it is not). On a letterboxed display, the part of an object that hangs past the design's edge is drawn into the black bars.

**Measured.** With the clipping check on, at all three letterboxed shapes, in both engines, the full-screen path and the slide path give identical results: 15 of the 25 sample points of the off-edge object are painted in its own colour outside the composition (`off-bottom` on portrait and square, `off-right` on ultra-wide). That is 15 disagreements per shape per path, 0 at 1920×1080. The 1920×1080 screen has no bars, so the overhang is off the glass and nothing differs. The slide path has the same overhang because `TemplateSlide` draws its scene through the same `TemplateScaler`; its own wrapper is `overflow: hidden` only on the screen-sized box.

| Object | Overhang (design px) | Into the bar on portrait / square (scale 0.5625) | Into the bar on ultra-wide (scale 1) |
|---|---|---|---|
| `off-right` (x 93 %, width 14 %) | 134 | 76 CSS px into the side bar | 134 px into the right bar |
| `off-bottom` (y 92 %, height 16 %) | 86 | 49 CSS px into the bar below | — |

**Cause, as found.** `apps/web/src/app/player/TemplateScaler.tsx`, which both player paths use: the inner scene `<div>` (design size, `transform: scale(...)`) has no `overflow: hidden`. Zones are absolutely positioned at percentages and may extend beyond 100 %; the editor allows that (for example x 93 % with width 14 %, or any drag past the edge).

**Candidate fix, tried locally and reverted.** Add `overflow: 'hidden'` to that inner scene `<div>`. With it, all four shapes went green in chromium, clipping check on: 465 samples per letterboxed shape, 0 disagreements. That run measured the full-screen path, before the slide path was added. Because the slide path draws through the same component, the one change covers both; this was not re-run for the slide path.

**Why it is not fixed here:**
1. It changes what a screen in the field draws, which needs the owner's decision.
2. `TemplateScaler` is also imported by `apps/web/src/components/player/EmergencyOverlay.tsx`, so the change touches a component on the alert path. That is out of scope for this branch and needs the life-safety CHANGE class.
3. A clip on the scene would also cut any widget that deliberately draws outside its own design (none found, not searched exhaustively).

**The test the Lead can run.** In the player test of `three-surfaces-object-truth.spec.ts`, change `compare(m, await shoot(page), canvas, { clipping: false })` to `{ clipping: true }` and run both engines. This one line covers both paths. As the product stands it fails with 15 `clipping` disagreements on each of portrait, square and ultra-wide. With the candidate fix it passes. The tests are serial, so the first red test stops the run; use `{ clipping: kind === 'slide' }` to see the slide path on its own.

## What is not covered

- **Image properties the editor does not offer.** There is no crop position, flip or border for an Image zone. The Image controls are Image, Fit, Opacity, Corner radius, Alt text and Decorative. The coverage test will fail the day one is added.
- **Font family.** A web-font choice is not geometry, and the harness refuses font hosts on every surface. Listed in `NOT_DRAWN`.
- **v2 headline / shape-theme text fields** (`subtitle`, `eyebrow`, `byline`, `date`) and the Rich text `html` field. The plain renderers do not draw them; only themed renderers do. Listed in `NOT_DRAWN`.
- **Other widget types** (video, carousels, data widgets, EXTERNAL_HTML boards). This suite covers Image, Text and Rich text, as asked.
- **Other design shapes.** The template is landscape 1920×1080. A portrait design was not exercised.
- **Window shapes for the editor.** The canvas and Preview were measured at one browser window size, 1440×900.
- **The player's fit modes.** The player was measured in its default fit mode (`auto`, which resolves to contain on every non-matching shape tried here). The `cover` fit mode, a per-screen setting, was not exercised.
- **Scenes and pages.** All objects are on the one page. A slide shows its template's start page only (`templateSlideRules.ts`), so page choice is not drawing; `sceneId` stays in `NOT_DRAWN`, and its reason now names both rules.
- **The slide path's other behaviour.** Transitions between slides, the hidden next-up slide, and touch templates as slides (`interactive`) are not exercised. The slide is held on the glass as the only item.
- **Property coverage on the slide path.** Nothing extra is needed. The slide draws position, size, stacking, rotation and zone opacity with its own copy of the zone-box style, and the zone text styles with its own CSS builder (`slideZoneCss`), but these are the same properties the editor sets, and each one is now measured on the slide surface by the same objects. The slide draws nothing the editor sets that the full-screen path does not, and it dispatches no tap actions (`touchAction` was already listed in `NOT_DRAWN`).

## Environment notes for the next run

- **Browsers.** The container had no WebKit, and its pre-installed chromium is a different build from the one `@playwright/test@1.59.1` expects. Both were installed into a scratch `PLAYWRIGHT_BROWSERS_PATH` (`playwright install chromium-headless-shell webkit` plus `playwright install-deps webkit`). CI's shards are unaffected.
- **Workspace packages.** These must be built before `next dev` serves `/player`: `pnpm --filter ./packages/api-types run build`, likewise `scoreboard-cts` and `signage-design`.

## Decisions left to the Lead or the owner

1. **Owner:** should the screen clip objects at the design's edge on a letterboxed display, as the canvas and Preview do? If yes, it is the one-line candidate above, shipped under the life-safety CHANGE class because `EmergencyOverlay` shares `TemplateScaler`. Then the committed suite's `{ clipping: false }` becomes `{ clipping: true }`.
2. **Lead:** whether to add this suite to the editor invariants in `apps/web/CLAUDE.md`. Proposed text, as a new item 6 under "Editor invariants":

   > 6. *One composition, three surfaces — the objects too.* For every object, the canvas, Preview and the player (the full-screen template and a template slide of a mixed playlist) agree on its rectangle normalised to the composition's own rectangle (one device pixel), on the drawn text's box, and on colours sampled inside it, at four display shapes; the property list is read from `types.ts` and `PropertiesPanel.tsx`, so a new Image / Text / Rich text / Position control is either drawn by an object or named as not drawn (`apps/web/tests/e2e/three-surfaces-object-truth.spec.ts`, both engines).
3. **Lead:** the CI shard budget. The suite adds about 21 s in chromium and about 38 s in WebKit on a warm dev server. The slide copies in `background-truth.spec.ts` add about 20 s in chromium and about 40 s in WebKit.

## Proposals (not built)

- Run the same template with a portrait design (1080×1920) on a landscape screen. That is the mirror of the shapes covered here.
- Extend the object list to Video (fit, radius, opacity) once a deterministic first frame is available in the harness.
