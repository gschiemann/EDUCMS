# 2026-12-13 — Moving objects with the mouse on the template canvas (three owner-reported bugs)

Branch `claude/canvas-drag-precision`, cut from `origin/master` at `f234cadbb`. Web only: no API, schema, migration, CI, emergency-path or auth change, and no new user-facing string. Resize, rotation, `SelectionChrome.tsx`, `suggestions.ts`, `PropertiesPanel.tsx` and the selection handles' `aria-*` / `tabIndex` were not touched.

**Files**
- `apps/web/src/components/template-builder/drag-math.ts` (new, pure): threshold, press-to-pointer delta, union of visible (rotated) footprints, the block clamp `clampGroupDelta`, and `groupMoveDelta` (snap the selection's visible union, then clamp). It carries its own copy of nothing: rotated footprints come from the existing `rotated-bounds.ts`. If the parallel branch's `visual-bounds.ts` lands, `visibleFootprint` / `selectionVisibleBounds` are the two functions to fold into it.
- `BuilderCanvas.tsx`: only the move-drag code — `onZonePointerDown` takes the press origin, a new `applyMove` replaces the old move branch, the release applies the final position. Resize, group resize and rotate branches are unchanged.
- `BuilderZone.tsx`: the 4 px threshold listener passes the press position (`origin`) to `onPointerDown`. The prop type gained one optional argument.
- `group-nudge.ts`: delegates to `clampGroupDelta`; takes an optional canvas size so a rotated member limits the arrow-key nudge by its visible corners. `BuilderShell.tsx`: one call site passes `meta.screenWidth/Height`.
- `snap-engine.ts`: not changed. The group snap calls the existing `snapMove` with the selection's union as the candidate.

**Mounted (rule 9):** module-graph walk from `src/app/[schoolId]/templates/builder/[id]/page.tsx` (492 modules reached): `page.tsx → BuilderShell.tsx → BuilderCanvas.tsx → {BuilderZone.tsx, drag-math.ts}` and `BuilderShell.tsx → group-nudge.ts`. Negative controls `AddSidebar.tsx` / `WidgetPalette.tsx` (deleted files) come back unreachable. The browser spec drives that route with the real mouse.

## Bug 1 — a multi-selection dragged into an edge squeezed its spacing, and saved that way

**Reproduced: yes**, Jest and both browsers. Red (master): Jest `dragging the left photo 15 % right stops the pair together at 50 / 85` — expected 50, received 62 (b stayed at 85: gap 8). Browser `1 — a selected pair dragged into the right edge…` — expected 50, received 60.999 (Chromium) / 60.968 (WebKit); the lower number is bug 2 dropping the first drag step on top. Rotated member (45°): its visible right edge ended at 101.78 %. Control: three Shift+Right nudges → 50 / 85 (passed on master, as reported).

**Cause, as found:** the reading in the report is right. The move branch computed one delta from the GRABBED zone and handed `orig + delta` for every member to `updateZones`; the store's `clampZone` then clamped each zone to 0–100 on its own, so the member at the wall stopped and the others kept the full delta. The keyboard path already used one block delta (`group-nudge.ts`) but on stored boxes only, so a rotated member's corners could leave the canvas.

**Fix:** one shared delta, clamped so that both the union of the members' VISIBLE (rotated) footprints and the union of their stored boxes stay inside 0–100 (the stored boxes must too: the store and the API's `TEMPLATE_ZONE_OVERFLOWS_CANVAS` check them, and a member rotated 90° can be visibly narrower than its stored box). Room is never negative, so a selection already past an edge is not yanked back. Locked members neither move nor limit the block (unchanged). Mouse and keyboard use the same function. The drag is still one transaction, so one Undo restores the whole move.

**Operator now sees:** the pair stops together at 50 / 85 — on the canvas, in the save request and after reopening; spacing intact at every edge, rotated members stop at their visible corner.

## Bug 2 — the same drag distance landed differently depending on the number of mouse events

**Reproduced: yes**, exactly as reported. Red (master, browser, 160 px drag of the photo body, snapping off, canvas 988 px wide): 1 event → x 19.999 % (0 px), 2 → 28.10 % (80 px), 20 → 35.38 % (152 px); expected 36.19 % (160 px) in both engines. Jest: x 20 / 25 / 29.5, expected 30. Jest also: a 3 px move pressed on the zone's border moved it (x 20.1875) and dirtied the template.

**Cause, as found:** the reading in the report is right, with two more pieces. (a) `BuilderZone` starts a body drag from its 4 px threshold listener and passed THAT move event to `onZonePointerDown`, which used its coordinates as the drag origin — the travel up to the threshold was dropped. (b) The canvas's move listener is attached in an effect after that event, so the threshold event itself was never applied, and nothing applied the release position — with one move event the drag moved nothing at all. (c) A press on the zone's border started the drag with no threshold, so any 1–3 px jitter moved the zone and dirtied the template. The "dirty without moving" in the one-event case: every `updateZones` call clamps into a fresh object, so a no-op patch still marked the template dirty.

**Fix:** the press position is kept as the origin (`BuilderZone` passes it; `onZonePointerDown` uses it). The event that crossed the threshold is applied as soon as the canvas listeners are attached, and the `pointerup` position is applied before the drag ends. Border presses get the same 4 px threshold in the canvas. A move that would leave every member where it already is writes nothing. Escape still cancels (the transaction is rolled back; a release after Escape does nothing); an idle text hotspot still drags after 4 px (click = edit, travel = drag — `hotspot-press-can-drag` stays green); z-order is not touched.

**Operator now sees:** a drag lands where the pointer is released, however many events the browser delivers; a click or a sub-threshold wobble does not move anything and leaves "Unsaved" off.

## Bug 3 — a selected pair snapped differently depending on which photo was grabbed

**Reproduced: yes.** Red (master): Jest, grid hidden, grabbing the left photo — expected the pair's right edge at 100, received 99.3; grabbing the right one snapped flush. Browser (both engines) — received 99.3 (Chromium) / 99.29 (WebKit). Note: the first browser variant (path straight from the press) was masked on master by bug 2 — the dropped first step left the pair 3 points short and neither grab snapped (96.87 / 96.86). A second variant starts with a 6 px lead-in step that crosses the threshold on its own, so it isolates bug 3; both variants are kept and both pass now.

**Cause, as found:** the reading in the report is right. `snapMove` received only the grabbed zone (with its own rotation) as the candidate, so the far edge of the selection was never a candidate.

**Fix:** the moving candidate is the union of the selection's visible footprints (`groupMoveDelta`); the result is then block-clamped, and a guide the clamp overrode is not drawn. Same path, edge and settings → same positions and guides whichever member is grabbed.

**Behaviour change to know about (grid visible):** the selection's CENTRE is now a candidate as well. On this fixture with the grid showing, the centre (70.3 %) is 0.3 points from the 70 % grid line, nearer than the far edge is to 100 % (0.7), so both grabs land with the centre on the grid (right edge at 99 %), where master happened to land flush. It is consistent for both grabs (Jest `grid visible: grabbing either photo gives the same positions and guides`). If the owner wants canvas edges to win over a nearer centre, that is a priority rule in `snap-engine.ts`, not done here.

## Found in the Lead's verification — a release delivered with the move that starts the drag

The move and release listeners are attached by an effect that runs when the drag state is set. A drag from a zone's body starts inside a `pointermove` (BuilderZone's 4 px threshold), and React renders a state change made there as low-urgency work, in a later task. When the page is busy the browser delivers the queued press, move and release back to back, and the release arrived before the effect: nobody was listening. The pending position was applied when the effect finally ran, so the object landed, late; but the drag stayed open (transaction open, drag state set) until the next pointer event, and an Escape pressed in between — meant to deselect — cancelled the move.

- Seen first as one WebKit miss of "a 160 px drag delivered as 1 mouse-move event" while a second browser was running on the same machine (the photo read 20 %, unmoved, right after the release).
- Reproduced on demand in Chromium and WebKit by dispatching press, one move and the release inside one script turn: the photo had not moved when the release returned, and after Escape it was back at 20 %.
- Fix (`BuilderCanvas.tsx`, `onZonePointerDown`): a threshold-started move sets its drag state inside `flushSync`, so the render and the effect run before the handler returns. A press that starts a drag directly (a border press, a resize or rotate handle) starts inside a `pointerdown`, which React already renders at once; those paths are unchanged.
- Test: `builder-canvas-drag-precision.spec.ts`, "press, one move and the release delivered in one burst land the photo and end the drag" — failed on both checks before the fix in both engines, passes after. The spec's API mock was also taught the one-request save (it recorded only the older layout request, so on the merged tree every case waited for a save that had already happened).

## Tests

New: `__tests__/canvas-drag-precision.test.tsx` (15, real BuilderCanvas + BuilderZone with pointer events), `__tests__/drag-math.test.ts` (13), `__tests__/group-nudge-rotated.test.ts` (3), `tests/e2e/builder-canvas-drag-precision.spec.ts` (9 per engine). No existing test was changed, skipped or loosened.

- Jest red on master: 10 failed / 8 passed across `canvas-drag-precision` (15) and `group-nudge-rotated` (3) (`drag-math.test.ts` was written after and cannot run on master — the module is new). One of those 10 was the grid-visible bug-3 case as first written ("lands flush"); it was rewritten after the fix to the invariance assertion described above, so it is a pin of the new behaviour, not a repro — on master both grabs happened to land flush. Green: whole `template-builder` folder 111 suites / 1048 tests passed (includes the three new files).
- Browser red on master: new spec 6 failed / 2 passed per engine (the passing two are the controls), plus the lead-in bug-3 variant failed in both. Green: new spec 9/9 in Chromium and in WebKit; with `builder-canvas-selection` (7), `builder-text-fixes` (4), `builder-overlay-shortcuts` (4): 24/24 in each engine. Repeat run (`--repeat-each=2`): 18/18 in Chromium, 18/18 in WebKit. (One WebKit repeat failure earlier ran while the source was briefly reverted under the dev server for a lint comparison — it tested master code; re-run on this branch: 9/9 for the bug-2 cases ×3, then 18/18 for the full spec.)
- Other builder specs re-run per engine (`builder-media-editing`, `builder-pages-layers`, `homebuilder-image-controls`, `builder-preview-rotation`): 63 passed / 3 failed in Chromium and in WebKit; all 3 failures are pre-existing (below).
- Pre-existing failure, not caused by this branch: `builder-media-editing.spec.ts` › "adapted portrait directory fills the screen and saves numeric suite sorting" fails at its line 531 (an iframe layout poll, before any pointer input) on master with this branch's changes stashed, identically.
- Pre-existing failures, not caused by this branch: `homebuilder-image-controls.spec.ts` › "canvas text moves, deletes, restores and saves independently of its scene" (landscape: the board's `.stage` width poll before any input; portrait: "Delete text element" never appears after clicking the caption). Both fail at the same assertions with master's `BuilderCanvas` / `BuilderZone` / `BuilderShell` / `group-nudge` restored, in Chromium; the WebKit run fails at the same tests.

## Unverified

- Real hardware mice / trackpads and touch: only Playwright-synthesised mouse events in Chromium and WebKit, and jsdom pointer events. Firefox not run.
- A touch drag on a phone (pointerType `touch` skips the `buttons` check) was not exercised.
- Not on master, not deployed.

## For the merge with the pending canvas batch (touch-action, capture-loss, store edit boundary, frame sizing)

- `useBuilderStore.ts`: **no hunks** from this branch. `canvas-frame-style.ts`: **no hunks**.
- Pointer math does not assume integer frame sizes: `pointerDeltaPct` divides by `canvas.getBoundingClientRect()` width/height as floats, and rotated footprints use the same rect.
- `BuilderCanvas.tsx`, every hunk of this branch (against master `9489426e3`), all inside the move drag:
  1. Imports: `snapMove` no longer imported (only `snapResize`); new `import { dragThresholdCrossed, groupMoveDelta, pointerDeltaPct } from './drag-math'`; `zoneRotationDeg` dropped from the `rotated-bounds` import (it became unused).
  2. After `gesturePointer`: two refs, `moveEngagedRef` (press past 4 px yet?) and `pendingMovePointerRef` (the threshold event's position, applied once listeners attach).
  3. `onZonePointerDown` signature gains `(_mode?: 'move', origin?: {x, y})`; at the top it sets `startX/startY` from `origin` (else the event), `moveEngagedRef = !!origin`, `pendingMovePointerRef = origin ? event position : null`.
  4. The alt-drag `setDragState` and 5. the normal `setDragState` use `startX, startY` instead of `e.clientX, e.clientY`.
  6. In the gesture effect, after `const end = …`: new `applyMove(clientX, clientY)` (threshold gate → `groupMoveDelta` → guides → skip when every member is already at the target → `updateZones`), then the one-time apply of `pendingMovePointerRef`.
  7. The `dragState.mode === 'move'` branch of `onMove` is now `applyMove(e.clientX, e.clientY)`.
  8. `onUp`: returns when `done` or a foreign pointer; on a `pointerup` of a move it calls `applyMove(e.clientX, e.clientY)` before `end()`. If the batch makes only canvas capture loss end a gesture, keep the "apply the release position first" step on whichever event ends a move with a real release (`pointerup`), never on `pointercancel` (which must restore).
- With the batch's "an edit that changes nothing leaves no history entry" boundary, hunk 6's "already at target" skip becomes belt-and-braces; keep it — it also avoids a dirty flag in the current store.

## Merge with master `9489426e3`, bundle budget

- Merged `origin/master` (9489426e3) into the branch — clean; the only file both sides touched is `BuilderShell.tsx` (master: Preview follows the Touch setting; this branch: the nudge call). After the merge: Jest `template-builder` 113 suites / 1068 tests + `widgets/__tests__/touch-widgets` green; `tsc --noEmit -p apps/web` clean; browser (drag spec + canvas-selection + text-fixes + overlay-shortcuts) 24/24 in Chromium and 24/24 in WebKit.
- Bundle budget (`node apps/web/tools/check-bundle-budget.cjs`, one production build of the merged branch): the first build FAILED — the template-builder chunk measured 211,860 gzip-9 bytes against the 211,807 ceiling (207,654 + 2 %). The same build with master's `BuilderCanvas` / `BuilderZone` / `BuilderShell` / `group-nudge` measured 211,339, so this branch added 521 bytes and master had 468 of headroom. Commit `perf(builder): tighten the drag math…` (one union over stored + visible boxes, snap options passed through, a one-member no-op check; behaviour unchanged, all tests green) brought it to **211,794 — PASS, 13 bytes under the ceiling**; total 21,306,240 (ceiling 21,321,000); largest raw chunk 0.84 MB. `bundle-budget-baseline.json` not touched. **The margin is 13 bytes**: the pending canvas batch, which adds code to the same chunk, will need headroom from somewhere (the PropertiesPanel split, or a `next/dynamic` split of the builder chunk).
