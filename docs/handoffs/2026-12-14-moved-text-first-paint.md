# A moved text is drawn at its saved place from the first frame (2026-12-14)

Branch `claude/moved-text-first-paint`, cut from `master` at 65dc04b. One push, no pull request.

## What an operator and a viewer see

**Before.** On the 28 photo boards (`signage/corporate/homebuilder/` and `custom/brookfield/`, each with `portrait/`), a text the operator had dragged was first drawn where the board's author put it, then jumped to where the operator put it. The jump came when the board's last script (`_native-image-carousel.js`, a `<script src>` at the end of the body) arrived and ran: about a tenth of a second on a fast local load, and as long as that file took on a slow one. A viewer saw it on a screen each time the board loaded. An operator saw it in Preview, and in the editor on every move, colour change or hide, because each such edit is part of the board frame's address and loads a new frame.

**After.** A moved text is never drawn at its original place: from the first frame it is at its saved place, on every surface I measured, in both engines. The time it is "not yet drawn" was zero frames in every recording (it is held unpainted only while the browser reads the board's markup and runs the board's sizing script, and no frame landed in that window). Texts without a move are untouched. If placement cannot run, the text is shown at its original place within 1.5 s, which is the old behaviour; it is never left invisible.

The editor still loads a new board frame on every text-style edit. That reload is a separate thing (see "Proposal", below) and was out of scope.

## Measurements

`apps/web/tests/e2e/moved-text-first-paint.spec.ts`, through `apps/web/playwright.sandbox.config.ts` against `next dev` (`NEXT_PUBLIC_API_URL=http://api.invalid/api/v1`), in this container (Chromium headless shell 1243, WebKit 2272).

**How it works.** A recorder in the board document logs, on every animation frame from its first script, where the moved text and an unmoved text are. A frame counts as "at the original place" when the moved text is painted (visibility visible, effective opacity > 0.02, has a box) nearer its original place than its saved place, with an offset of 320, −200 design px. The last script is delayed by a route. Each engine gets the recorder its own way: an init script in Chromium; in WebKit it is written into the board document by a route, because init scripts do not run in a sandboxed frame there. The spec fails if a board document produced no record.

**Subjects.**
- "Still": `custom/brookfield/07-tour-takeaway.html`, moved `tour.photoCaption`, unmoved `tour.title`.
- "Animated": `signage/corporate/homebuilder/03-welcome-gallery.html`, moved `welcome.title`, which carries its own reveal animation, unmoved `welcome.eyebrow`. Eight of the 28 boards have such a text: `welcome.title` on every 03 and `community.title` on every 06.

**Frames at the original place** (with the last such frame, in ms after the board document started):

| Surface | Engine | delay 0 | delay 400 ms | delay 2000 ms |
|---|---|---|---|---|
| Top level, still | Chromium | master 3 (196)¹ → **0** | master 29 (596) → **0** | master 124 (2177) → **0** |
| | WebKit | master 0² → **0** | master 0² → **0** | master 0² → **0** |
| Top level, animated | Chromium | master 2 (246) → **0** | master 21 (602) → **0** | master 124 (2204) → **0** |
| | WebKit | master 0 → **0** | master 0 → **0** | master 0 → **0** |
| Builder canvas, still | Chromium | — | master 21 (945) → **0** | master 121 (2400) → **0** |
| | WebKit | — | master 1 (631) → **0** | master 80 (2342) → **0** |
| Builder canvas, animated | Chromium | — | master 22 (760) → **0** | — |
| | WebKit | — | master 1 (383) → **0** | — |
| Preview, still | Chromium | — | master 13 (626) → **0** | master 97 (2130) → **0** |
| | WebKit | — | master 1 (467) → **0** | master 21 (2228) → **0** |
| Player, template playlist, still | Chromium | — | master 29 (797) → **0** | master 122 (2407) → **0** |
| | WebKit | — | master 0³ → **0** | master 45 (2412) → **0** |
| Player, two template slides (each board), still | Chromium | — | master 25 / 25 (622) → **0 / 0** | master 122 / 121 (2216) → **0 / 0** |
| | WebKit | — | master 1 / 1 (898) → **0 / 0** | master 29 / 30 (2428) → **0 / 0** |

**Held unpainted before first painted, with the fix.** 0 frames on every "still" row, both engines. On the animated rows, Chromium shows 2–3 frames where the title has opacity 0. That is the board's own fade-in: master shows the same 2–3 frames.

**Unmoved text, with the fix.** On no frame of any row is it hidden, given a transform, or given a visibility. On the animated board, `welcome.eyebrow` sits 75 px from its final place on the board's first frame, before the board's own fit settles. Master shows the same (2571 → 2646 design px in a direct per-frame dump of three loads each). The spec reports this and does not assert it.

¹ A second master run gave 6 frames (until 290 ms); the Lead measured 4.
² WebKit at top level ran no animation frame until the delayed script had arrived (first recorded frame at 711 / 1032 / 2373 ms), so no frame at the original place was seen there. The recorder sees frames, not pixels: this is consistent with WebKit not painting a top-level document while a parser-blocking script is pending, but does not prove it.
³ The board's first recorded frame came at 804 ms, after the 400 ms script.

**Does the player hide a board before showing it?** I measured this rather than assumed it: the slide test joins every board frame to its own slide's opacity on the player page.
- **Template playlist** (the full-screen template path): no. The board is on the glass while it loads, so on master the jump reached the glass (rows above).
- **Template slide in a mixed playlist** (`TemplateSlide`): the slide on the glass and the next-up slide are both mounted, the next-up one at opacity 0. At boot both boards load at once, and the first slide is visible while it loads, so on master its jump reached the glass. A later slide was loaded behind opacity 0 during the previous slide's duration (5 s here), so its jump was hidden unless the last script took longer than that.
- With the fix, every board frame on the glass had the text at its saved place (`atOriginalOnGlass` 0 for each board, both engines).

**Failure direction, with the fix.**
- **The last script never arrives** (route aborted): the text is placed by the inline placement and shown there from the first painted frame (106 ms in Chromium, 338 ms in WebKit, after the document started). It stays visible to the end, at its saved place, because placement no longer depends on that script.
- **Placement never runs** (inline call removed, observer disabled, last script aborted): the text is held, then released by the timer and shown at its original place with no transform. First painted at 1660 ms in Chromium and 1647 ms in WebKit, i.e. the 1500 ms bound plus a few frames; visible to the end.

**Final position.** The `final placement` test checks every movable text of all 28 boards, each moved by a different offset, against `translate(x, y) · base`. The expected value is computed independently from the same board drawn without moves (base = the element's computed transform with its animation off). A second case gives two fields an authored stylesheet transform and an inline transform before parse, checks the composed matrix, and checks that moving back to (0, 0) gives the inline transform back exactly. Both pass on master and on the fix in both engines: the result did not change. `board-text-offset-messages.test.ts` and `homebuilder-image-controls.spec.ts` are unchanged and green.

## The design

Two parts baked into each of the 28 boards by `apps/web/scripts/inject-text-first-paint.cjs`. It touches only boards that load `_native-image-carousel.js`.

**1. `EDUCMS-TEXT-FIRST-PAINT-V1`, right after `<meta charset>`, before every other script** (2.7 KB minified).
- It reads `?textStyles=`. If no text has a non-zero offset, it does nothing at all.
- Otherwise it sets a 1500 ms release timer, then adds one style rule that holds exactly the moved texts at `visibility: hidden !important`. That is visibility only, so layout and the board's auto-fit measure as before.
- It then places the moved texts at the microtask checkpoint right after the board's first body script, the one that sizes the stage (`--stage-scale`), applies the theme and fits the text. A MutationObserver it starts here notices the stage being sized and fires there.
- Placement uses the same rule as the editing script (`apps/web/scripts/homebuilder-text-place.ts`, `placeText`) and releases the hold in a `finally`.
- The timer is set before the gallery's freeze mode (in the edit shim, later in `<head>`) wraps and later clears the board's timers.

**2. `EDUCMS-TEXT-FIRST-PAINT-PLACE`, right after that first body script.** An inline call to the same placement, as the fallback. Whichever comes first places; the other does nothing.

The injector refuses a board with markup after the first body script, or whose first body script does not size the stage.

**The editing script** (`homebuilder-text-layout.ts`, in the last script) now shares that module. The authored transform is kept on the element, so whichever script places a text first records it and the other finds it. When the last script runs it reads each placed text's base transform again where it always did (`rereadBase`) and places the text again, so the final transform is computed exactly where it was before. On these boards no text has a base transform, so nothing moves then. Drag, arrow keys, Undo/Redo, hide/restore, `data-educms-layout-edit`, and the rule that only a message carrying `textStyles` speaks for text styles are unchanged. The editing code is the same apart from the shared helpers.

**WebKit and a text's own animation.** WebKit lets a CSS animation of `transform` beat an `!important` inline transform that was set before the animation started; the cascade says it must not, and Chromium does not let it. Placing before first paint sets the move before WebKit starts the board's `reveal` animation, so in my first version a moved, animated text was drawn at its original place in WebKit for the length of the reveal (1.8 s): 2 / 2 / 2 frames at top level and 38 in the builder, where master had 0 / 0 / 0 and 1. That version is commit `aab47cd`.

So placing a moved text now takes `transform` out of that text's own CSS animations, through Web Animations (`getKeyframes`/`setKeyframes`, feature-checked). The fade-in stays and the move holds, which is what Chromium already showed. Without Web Animations (Chromium 83, Safari 12) nothing changes, which is right there because Chromium already honours the cascade. Only the moved element's own animations are touched; an animated ancestor still moves it, as before.

**Old engines.**
- The inline parts parse as ES2019 (checked with acorn on the final build: 2,720 and 62 characters).
- They use `transform`, not the newer `translate` property; no `inset`, no flex `gap`.
- They are built by esbuild for `chrome83`/`safari12` like the bundle. The bundle parses as ES2020 (Chrome 80+), as before.
- MutationObserver is in every engine these boards run on, and is feature-checked anyway.

**Why 1500 ms.** The hold lasts, by design, only while the parser reads the body's markup and runs the board's sizing script; no frame landed in that window in any recording. The bound only matters when placement never runs. Its cost if too short is today's jump; its cost if too long is a text invisible for that long on a broken board. 1.5 s covers a slow LED controller parsing these 1.4 MB documents (most of it inline fonts in `<head>`, read after the timer starts, so the bound must absorb them). It is also short enough that a broken board shows its text within the time a viewer takes to look.

## Rejected

- **Hold until the last script runs, then reveal.** No jump, but the text is invisible for as long as that file takes (the whole 400 ms or 2 s in the delayed cases), on every editor edit. A blink there is nearly as bad as a jump.
- **Inline the whole carousel bundle into each board.** It removes the network wait, but adds 207 KB (React and the carousel) to each of 28 boards, and the editing code would still run after the board's own scripts.
- **Place just before the last script's tag** (after all the board's inline scripts). My first version. The parser yielded once between the stage and the placement (the board carries about 60 KB of inline script there), so Chromium painted one frame per load with the moved text held unpainted.
- **A separate placement script right after the markup, before the board's first body script.** My second version. Its forced style and layout came before the board sized its stage, and Chromium then painted one frame of the unscaled stage (scale 1, on 3 of 3 loads; master's first frame is always scaled). Placing at the checkpoint after the sizing script removed it.
- **Use the CSS `translate` property** to avoid composing with the base transform (and to sidestep WebKit's animation cascade): too new for Chromium 83, and the editing code and its tests read the inline `transform`.

## Not covered

- **A real screen.** Nothing here ran on a bench screen or on an LED controller (Chromium 83–87, NovaStar Taurus). The old-engine claims are static: syntax level, build target, no `inset`/`gap`. **A look on a real bench screen and on an LED controller is owed.**
- **Frame recordings cover two boards** (07 still, 03 animated). The other 26 are covered by the final-placement test (all fields) and by the injector's structural checks, not by frame recordings.
- **Frames, not pixels.** Recordings are per animation frame, not per composited pixel; a paint between frames would not be seen (see note ²).
- **A restarted animation.** A text moved back to (0, 0) without a reload keeps the reveal animation it had, without its slide. The editor reloads the frame on every such edit and the reveal has finished by then, so I know of no case where this shows. A board that restarts a text's animation later (none of the 28 does) would get the slide back on that text.
- The editor's frame reload per edit (below).

## Owed

1. **Posters.** `check-poster-freshness.cjs` will name these 28 boards: their HTML changed and their recorded provenance is master's HTML. I regenerated them here with `gen-template-posters.cjs` from master's HTML and from this branch, and all 28 are pixel-identical to each other. But this container's rendering differs from the committed posters by 1–28 % of pixels on master's own HTML, so committing them would change the gallery for reasons that are not this change. I committed no PNG, no provenance and no `POSTER_VERSION` bump. Owed: regenerate the 28 posters where the committed ones are made, record provenance, and bump `POSTER_VERSION` in `src/lib/template-poster.ts`. That comparison ran on the branch before its last two changes; both act only when a text has a move, which a poster never has.
2. **Injectors, as found on master** (not run into this branch).
   - `inject-shim-v2.cjs` on these two directories replaces the baked `EDUCMS-SHIM-V15` with V16 on all 28 boards (212 boards in the corpus carry V15 on master).
   - `inject-media-controls.cjs` rewrites the `EDUCMS-MEDIA-CONTROLS-V2` companion on them; the baked code differs from what the current source and esbuild produce, on master as well.
   - Both are changes to these boards that are not this fix, so I left them out. `inject-click-shim.cjs` skips these boards. `check-board-editability.cjs` passes.
3. **The install manifest.** `docs/templates/homebuilder-install-manifest.json` records a `sha256` per board that already matched none of the 28 on master (0 / 28). `scripts/install-homebuilder-templates.cjs` refuses on a mismatch. Not changed here.
4. **A bench-screen and an LED-controller look** (above).

## Re-running the board changes on a merged tree

Every board-file change on this branch is made by a command; none is by hand. From the repository root, in this order:

1. `node apps/web/scripts/build-homebuilder-carousel.cjs`. It rebuilds `apps/web/public/templates/_native-image-carousel.js` from `homebuilder-carousel.tsx`, which now imports `homebuilder-text-place.ts`.
2. `node apps/web/scripts/inject-text-first-paint.cjs`. It inserts or replaces the two parts in every board that loads that bundle (28 today). It is idempotent; `--check` exits 1 when a board is not current.
3. `node apps/web/tools/check-board-editability.cjs`.

Step 2 removes and re-adds only its own two markers. The other injectors replace only their own blocks (the edit shim sits at the end of `<head>`). Checked here: after `inject-shim-v2.cjs` ran over boards that already had step 2, step 2's `--check` still reported all 28 current, and running step 2 again changed nothing. So the order of step 2 and the shim injectors does not matter.

## Proposal: the editor's reload per edit (not done)

Every text-style edit rewrites the board frame's address. `ExternalHtmlWidget` keys the iframe by that address (`WidgetRenderer.tsx`, `` key={`${srcWithOverrides}|${boundFieldKeys}`} ``), so each edit loads a new document: fonts, photos and scripts again, and the carousel restarts. With this fix the text no longer jumps on that reload, but the whole board still reloads. The photo boards already apply `textStyles` live from an `educms-overrides` message without a reload.

The change: for a board that has said it can (`educms-layout-ready`), keep the iframe's address at the value it mounted with, and post later text styles as a message. What it takes:
- **(a)** the address still carries the styles at mount, for the first paint;
- **(b)** a message that carries text styles must carry the full map, so a removed style (Restore, Undo to nothing) is applied as removed. Every shim's handling of a smaller map needs checking, not only the photo boards';
- **(c)** hide/restore through the same path;
- **(d)** the specs that wait for the new frame (`homebuilder-image-controls.spec.ts`) change to wait for the message;
- **(e)** the player is unaffected, since it never edits.

It is a change to how the builder keys the board iframe, which this branch was told not to make.
