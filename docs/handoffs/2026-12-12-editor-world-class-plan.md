# 2026-12-12 — Template editor: the world-class plan

Branch `claude/editor-world-class-plan` (Claude Fable 5.2, Claude Code). A plan only — no
product code changed. Not pushed; the Lead reviews and merges.

**The bar.** At or above Canva, Adobe Express, VistaCreate and ScreenCloud Canvas *for the
job our customers do*: designing signage boards and multi-page touch-kiosk templates that
play on real screens, including Chromium 83 on NovaStar Taurus LED controllers. That last
clause is where we can be better than all four: none of them knows what a screen is.

**How this was produced.** Reading the mounted code path, plus one local run of the dev
server in headless Chromium with the mocked API (1440×900, deviceScaleFactor 1, a two-page
touch template; then 54 / 204 / 404 zones for the drag timing; then 390×844). Not run in
WebKit, not run on a physical screen. Anything marked *observed* comes from that run;
everything else is a code reading with a file and line. Treat the scores as **unverified on
glass**.

---

## 0. What is actually mounted

Route `apps/web/src/app/[schoolId]/templates/builder/[id]/page.tsx` → `BuilderShell`
(2,671 lines). `BuilderShell` imports: `BuilderToolbar`, `BuilderCanvas` (→ `BuilderZone`,
`SelectionChrome`), `PropertiesPanel` (13,656 lines), `LayersPanel`, `PageStrip`,
`ScenesPanel`, `BackgroundPanel`, `VariantPicker`, `SuggestionsPanel`, `SelectionControls`,
`CanvasContextMenu`, `MediaInsertPicker`, `ExternalBoardFieldBridge`, `BrandKitPanel` (via
the Brand tab) and the store `useBuilderStore.ts` (1,256 lines). The floating bottom bar is
a function **inside** `BuilderShell.tsx` (`BuilderBottomBar`, line 1651).

Not mounted:

- `BottomToolbar.tsx` (330 lines) — imported by nothing outside tests. Delete it in slice R3.
- The store's `previewMode` / `setPreviewMode` — no production caller (the Preview an
  operator reaches is `TemplatePreviewModal`, `previewOpen` state in `BuilderShell`).
- `D6_MULTIPLAYER_DEFERRED.md` — a note, not code.

Three editing architectures share the one canvas (`apps/web/public/templates/CLAUDE.md`):
React-zone widgets, EXTERNAL_HTML boards in a null-origin iframe edited through injected
shims, and holiday boards on their own bridge. Most of section 2 follows from that.

---

## 1. Scorecard — today against a Canva-class editor

Scale: 0 absent · 1 token · 2 works with real gaps · 3 solid · 4 competitive · 5 Canva-class.
"Target" is where the roadmap in section 3 lands it.

| # | Capability | Today | Target | Evidence |
|---|---|---|---|---|
| 1 | Selection | 2.5 | 4.5 | Click, Shift/Ctrl-click, marquee (`BuilderCanvas.tsx:601`). No Select All — *observed*: Ctrl+A selects the page's text, zero zones. No groups, no click-through to the object underneath, no Tab cycling. *Observed*: Shift-click on a button entered label editing instead of adding to the selection (owner-reported). |
| 2 | Transform / rotate / snap | 3 | 4.5 | Move, 8-handle resize with aspect-lock and from-centre (`BuilderCanvas.tsx:187`), rotate with 90° and Shift-15° snaps (`:759`), group resize (`:598`), Alt-drag duplicate (`:645`). No flip, no multi-rotate, no live W×H / angle read-out. Rotation lives in `defaultConfig._zoneRotation` (`:706`), not on the zone. |
| 3 | Text editing & typography | 2 | 4 | Whole-box formatting only (`PropertiesPanel.tsx:11052` `FormatToggles`): font, size, B/I/U/S, line height, colour, alignment. No per-range styling, lists, effects, or auto-fit modes for free text. *Observed*: while typing on the canvas the panel's field still shows the old text — the edit lives in the DOM until blur, and a save in that state sent the old text. |
| 4 | Images: crop / masks / filters | 1.5 | 4 | Replace, Fit (contain / cover), opacity, corner radius, rotate (`SelectionControls.tsx:74`). No crop, no reposition inside the frame, no masks or frames, no filters. `objectPosition` exists only in the carousel (`widgets/NativeImageCarousel.tsx:113`). *Observed*: double-clicking an image does nothing. |
| 5 | Layers & pages | 2.5 | 4.5 | Layers: select, forward / back, lock, duplicate, delete (`LayersPanel.tsx`). The list is **every page's zones at once** (`LayersPanel.tsx:46`, `:67`), no hide toggle for zones, no drag-reorder, no groups. Pages: strip with schematic block thumbnails (`PageStrip.tsx:235`), rename, move, start page, "Shared" layer. No duplicate page, no drag-reorder, page operations are not undoable. |
| 6 | Undo / redo & history | 2.5 | 4.5 | 50 whole-document snapshots (`useBuilderStore.ts:11`), transactions for drags and typing bursts. Pages are outside history (`useBuilderStore.ts:168`), selection is not restored, three call sites write the store around the history rules (section 2, RC1). No history list. |
| 7 | Save / autosave / recovery / versions | 2 | 4.5 | Manual Save only; two sequential requests, not one (`BuilderShell.tsx:445`, `:471`). A local draft in `localStorage` every 3 s / 30 s (`autosave-draft.ts`) with a restore prompt. Stale-write guard (409). Five most recent saves kept (`templates.controller.ts:3415`), listed by time only. Zone ids are regenerated on every save (`templates.controller.ts:3326`). |
| 8 | Keyboard | 2 | 4.5 | 14 shortcuts, hand-listed in a dialog (`BuilderShell.tsx:2614`), one `window` handler with a 13-item dependency list (`:978`–`:1070`). Missing: select all, group, layer order, zoom, fit, lock, Tab cycling, text alignment. *Observed*: Ctrl+wheel and Ctrl+= do not zoom. |
| 9 | Templates & brand kit | 3.5 | 4.5 | The strongest area: about 330 packaged boards (school, kiosk, fitness and 16 industry folders), variants, a brand kit that re-themes a board (`BrandKitPanel.tsx`, `brand-kit-actions.ts`), live data bindings (POS, scores, schedules) no general design tool has. Gap: a board's internal layout is field-editable, not freely editable, and the two models feel different under the hand. |
| 10 | Align / distribute / guides | 3 | 4.5 | Six aligns, two distributes on rotated-aware boxes (`PropertiesPanel.tsx:2532`), snapping to edges, centres, canvas thirds and equal gaps (`snap-engine.ts`). No distance read-outs, no rulers or custom guides, no size matching. The snap threshold is 1.5 **percent** (`constants.ts:592`): on 16:9 that is 29 design px sideways and 16 down, and it grows and shrinks with zoom. |
| 11 | Zoom & navigation | 1.5 | 4.5 | Buttons only, 25–300 % (`useBuilderStore.ts:1178`, `BuilderShell.tsx:2019`). No wheel or pinch zoom, no keyboard zoom, no hand / Space-drag pan, no zoom-to-selection (*observed*). |
| 12 | Preview fidelity vs the screen | 3 | 5 | Preview uses the same `WidgetRenderer` as the player at native resolution, scaled (`TemplatePreviewModal.tsx:55`, `:271`), and taps work. But it is today's Chromium, not Chromium 83; nothing tells the designer that a font is too small to read at distance or that a feature will not survive a Taurus controller. "Put on a screen" exists — the proof loop does not. |
| 13 | Touch-kiosk authoring | 3.5 | 5 | Pages, twelve tap actions (`types.ts`), unreachable-page warnings (`pages.ts` `unreachablePages`), preview-and-test-taps, idle reset, tap counts on layers. Ahead of Canva and Adobe Express (who have none). Gaps: no flow map, no duplicate page, page operations bypass undo and Discard. |
| 14 | Accessibility (of the editor, and of what it produces) | 2 | 4 | Zones are focusable buttons with names (`BuilderZone.tsx:285`), handles and menus are labelled, alt text field exists. No keyboard resize / reorder, no live announcements, no contrast or legibility check on the design. |
| 15 | Performance on large boards | 2 | 4 | *Observed*, dev build, headless: 60 pointer moves while dragging one zone took 5.3 s with 54 zones, 10.1 s with 204, 17.2 s with 404 — cost per move grows with the zone count (≈ 89 → 168 → 286 ms). Every move writes the whole document to the store. Dev numbers overstate the absolute cost; the slope is the finding. |
| 16 | Collaboration | 0.5 | 3 | A stale-write guard only. No presence, comments or sharing for review. |
| 17 | Export | 0.5 | 3.5 | None in the builder. `apps/renderer` already renders a template to an image (`apps/renderer/src/contract.ts`, `POST /render`) — unused for this. |
| 18 | Mobile | 0 | 2.5 | *Observed* at 390 px: "Larger screen required" (`components/layout/DashboardLayout.tsx:82`). The owner runs the product from a phone. |

**Reading the card.** We are ahead where the product is about screens (9, 12, 13), level on
the mechanics of moving boxes (2, 10), and behind on everything a designer's hands do
without thinking: zoom, select-all, crop, text, never losing work (4, 7, 8, 11). The second
group is what makes an editor *feel* trustworthy; the first is why a customer buys ours.
The plan fixes trust first, then spends on the first group.

---

## 2. Why this class of defect keeps appearing

The owner-reported defects in flight are symptoms of seven structural causes. Each cause is
listed with the defects it explains, the evidence, and the change that removes the *class*.

### RC1 — There is no single way to change the document

Each store action hand-builds its own "push a snapshot, clear redo, set dirty"
(`useBuilderStore.ts` — `addZone` 762, `duplicateZone` 985, `removeSelected` 1025,
`updateZone` 1048, `setMeta` 1089, `toggleLock` 1130, `moveLayer` 1141 …). The edit counter
that makes "Saved" truthful is bumped by a wrapper around the store's *internal* `set`
(`useBuilderStore.ts:452`). Three call sites write the store from outside and miss it:

- Paste — `BuilderShell.tsx:952` — sets `isDirty` but never advances `editRev`, skips the
  bounds clamp (`x = min(95, x + 3)` with the original width), and keeps the copied zone's
  page.
- Draft restore — `BuilderShell.tsx:587`.
- "One undo step" for app layouts — `apps/app-zone.ts:254` — rewrites `past` after the fact.

Explains: *edits lost after "Saved"*, *full-width paste breaks saving*, *paste lands on the
wrong page*, *duplicate needs several undos* (`BuilderShell.tsx:1038` calls
`duplicateZone` once per zone, one history entry each).

**Change.** One `commit(label, mutate)` on the store: it takes a function over the
document, runs the invariants (clamp, lock, page scope, z-order normalisation) **once, in
one place**, pushes one history entry, bumps the revision. Every action becomes a thin
caller. `useBuilderStore.setState` is forbidden outside the store by a lint rule and a test
that greps for it. Size: M.

### RC2 — "Which page am I on?" is re-answered by every feature

All pages' zones live in one flat array and each feature filters it its own way. There are
three different predicates: own-page only (`pages.ts:63`, `useBuilderStore.ts:407`),
own-page plus shared (`pages.ts:110`, `BuilderCanvas.tsx:545`, `useBuilderStore.ts:896`),
and none at all (`LayersPanel.tsx:67`; `moveLayer` ranks every page's zones together at
`useBuilderStore.ts:1141`; `removeSelected` deletes whatever ids are selected at `:1025`).

Explains: *hidden-layer delete across pages*, *paste to the wrong page*, *z-order across
pages*, and the earlier Quick Layout incident the store comments describe.

**Change.** One module (`document-scope.ts`) exporting exactly three questions — what this
page **owns**, what is **visible** on it, what a command may **touch** — and no other file
is allowed to read `sceneId`. Selection is intersected with the page on every page switch.
Z-order is ranked per page. Size: M.

### RC3 — Two persistence regimes, neither atomic, and zones have no stable identity

- Zones and settings: saved when the operator presses Save, as **two requests in a row**
  (`BuilderShell.tsx:445` then `:471`). If the second fails the template is half saved.
- Pages: written to the server the moment they are added, renamed, reordered or deleted
  (`usePages.ts`), outside undo, outside the local draft, outside Discard.
- Save as copy: a client-side loop of create template → read its pages → create each page →
  patch → write zones (`BuilderShell.tsx:727`–`:840`), although the API has
  `POST /templates/:id/duplicate` (`templates.controller.ts:2855`).
- The zone save deletes every zone and creates new ones (`templates.controller.ts:3326`);
  the client never sends ids (`BuilderShell.tsx:471`). After the first save the ids in the
  editor and the ids in the database differ. Tap analytics keyed by zone id
  (`LayersPanel.tsx`, `useTouchAggregate` → `byZone`), comments, per-element history and co-editing all need an id that
  survives a save.
- Versions: the five most recent saves (`templates.controller.ts:3415`).

Explains: *duplicate loses pages*, and it is the reason collaboration, comments and real
version history have nowhere to stand.

**Change.** The template becomes one **document** — settings, pages, zones — saved by one
request that upserts by client-supplied zone id inside one transaction, guarded by the
revision it was based on. Pages become ordinary, undoable document edits. Save-as calls the
server's duplicate. Size: L (API + web), no new column needed for stable ids; consequential
(owner's written go, different-vendor review) because it rewrites the save path.

### RC4 — Three content models, three selection models, every command dispatches by hand

A zone selection (`selectedIds`), a board text field (`activeFieldName`) and a board image
slot (`activeMediaField`) are three parallel "what is selected" states
(`useBuilderStore.ts:177`, `:206`, `:207`). Delete, nudge, duplicate and format each
contain their own "is it a board field?" branch (`BuilderShell.tsx:1029`–`:1065`,
`ExternalBoardFieldBridge.tsx:22`–`:52`). Formatting has three surfaces — the Properties
panel, the floating bar, and the canvas itself — fed by `window` CustomEvents (ten
dispatch sites in the builder) and `postMessage`.

Explains: *alignment controls disagreeing*, *Ctrl+B / I / U doing nothing*, *cleared text
showing the placeholder*, *Ctrl+S while typing*, *locked-selection resize handles*.

**Change.** A selection is a list of **targets** (`{zoneId}` or `{zoneId, fieldKey, kind}`),
and each target answers a small capability interface (`canMove`, `canResize`, `canDelete`,
`canFormatText`, `canCrop`, `read(style)`, `write(style)`). Commands ask the target; the
three surfaces render from the same `read`. Inline text typing writes to the store inside a
transaction as the operator types, so the panel, the canvas and Save always see one value.
Size: L, in two slices (R4 text, then W3/W8 build on it).

### RC5 — The zone is too thin, so real properties hide in an untyped bag

`Zone` (`types.ts`) has position, size, z, lock, page. Rotation, opacity, visibility, style
and everything a widget needs live in `defaultConfig: Record<string, unknown>`. The
5,000-line `ContentFields` takes `zone: any; updateZone: any`
(`PropertiesPanel.tsx:2782`). There is no group.

Explains: *rotated overlap* (geometry code did not know a zone could be rotated),
*group nudge spacing*, and why every new property costs a search through 13,656 lines.

**Change.** A typed `transform` (rotation, flip, opacity, hidden, crop) read through one
accessor with the old keys as fallback — no data migration — and a per-widget config
schema. `PropertiesPanel.tsx` is split into one lazily loaded file per widget family.
Size: M for the accessor, L (mechanical, several PRs) for the split.

### RC6 — Shortcuts are a closure, not a table

One `window` keydown handler closes over React state (`BuilderShell.tsx:978`–`:1070`). It
cannot be asked "what does Ctrl+B do right now?", so the shortcuts dialog is a second,
hand-written list (`:2614`) that already claims Ctrl+B / I / U work on text widgets.

Explains: *Delete in Preview*, *Ctrl+S while typing*, *Ctrl+B / I / U no-ops*, and the
missing keys in row 8.

**Change.** A keymap: rows of `{keys, command, when}` where `when` names a context
(canvas · typing · board field · preview · dialog). The handler, the context menu, the
shortcuts dialog and a test all read the same rows. Size: M.

### RC7 — A drag re-renders the document

Every pointer move during a drag calls `updateZone` (`BuilderCanvas.tsx:810`, `:843`),
which maps the whole zones array (`useBuilderStore.ts:1048`); the canvas re-derives and
re-renders from it. Cost per move scales with zone count (row 15).

**Change.** During a gesture, move the DOM nodes by `transform` through refs and keep the
proposed geometry in a transient ref; commit once on pointer-up. Subscribe each zone to its
own slice. Size: M.

### The single biggest fix

**RC1 + RC2 + the client half of RC3, taken together: one document, one commit path.**
Every mutation — a drag, a paste, a page delete, a restore, an AI edit, later a remote
collaborator's change — enters through `commit()`, where the invariants, the history entry,
the revision and the page scope are applied once. Seven of the nineteen owner-reported
defects are directly an edit that went around one of those four things (lost edits after
"Saved", full-width paste, paste to the wrong page, delete across pages, z-order across
pages, duplicate losing pages, duplicate needing several undos); most of the rest fall to
RC4 and RC6. It is also the
precondition for autosave we can trust, version history, comments and co-editing; none of
those can be built soundly on what is there now.

---

## 3. Roadmap — PR-sized slices, in order

Sizes: S ≤ 300 changed lines · M ≤ 900 · L ≤ 2,000 (or two PRs). Model: **Fable** = top
tier, for anything that changes an invariant, the save path, WebKit `contenteditable`, or
shared render code; **mid** = a Sonnet-class model; **small** = a Haiku-class model for
mechanical work. Every slice: en + es + zh strings, `pnpm --filter web run
test:cross-browser`, and the new browser spec run with `--project=webkit` as well as
Chromium. "Taurus" says whether code that ships to a Chromium 83 controller changes — the
editor chrome itself never does.

### Phase R — reliability (ship all of it before any new feature is announced)

| # | Outcome the operator sees | Files | Risk | Tests | Taurus | Size · model |
|---|---|---|---|---|---|---|
| **R1** | "Saved" is always true. Paste, duplicate, restore-draft and app layouts are each one undo step and can never produce an unsaveable template. | `useBuilderStore.ts` (add `commit`, move invariants into `normalizeDocument`), `BuilderShell.tsx` (paste, restore draft, multi-duplicate), `apps/app-zone.ts`, new ESLint rule + `__tests__/no-external-setstate.test.ts` | Medium — touches every mutation; behaviour-preserving by design | Property test: any sequence of commands leaves every zone in bounds, on an existing page, with unique z per page, and `editRev` strictly increasing. Existing 914 tests stay green. Browser: edit during an in-flight save, in WebKit | None | M · **Fable** |
| **R2** | What I select, delete, reorder, paste or see in Layers is always on the page I am looking at. | new `document-scope.ts`; `LayersPanel.tsx`, `BuilderCanvas.tsx:545`, `pages.ts`, store actions, `CanvasContextMenu.tsx` | Medium — the point fixes in flight must be rebased onto it | Table test: each command × {own page, other page, shared, hidden, locked}. Lint: `sceneId` read outside the module fails | None | M · mid, Fable review |
| **R3** | Every shortcut in the dialog works, and the usual ones exist: select all, Tab / Shift+Tab through objects, `[` `]` layer order, lock, zoom keys. | new `keymap.ts`; `BuilderShell.tsx` (handler, `ShortcutsModal`), `CanvasContextMenu.tsx`, `builder-shortcuts.ts`; delete `BottomToolbar.tsx` | Low | Unit: every row resolves to a command in every context; the dialog is rendered from the rows. Browser: Safari reserves some ⌘ keys — assert each one in WebKit | None | M · mid |
| **R4** | Typing on the canvas, in the panel or with the bar is one text; Ctrl+S mid-word saves the word; clearing a text leaves it empty; B / I / U act on what is selected. | `BuilderZone.tsx` (inline edit), `lib/inline-text-edit`, `BuilderShell.tsx` bottom bar, `PropertiesPanel.tsx` `StyleableField`, new `targets.ts` | High — `contenteditable`, IME composition and caret handling differ in WebKit | Browser (WebKit + Chromium): type, IME composition, paste rich text, undo granularity, Escape, blur by clicking another zone, Save mid-edit | None | M · **Fable** |
| **R5** | Saving is all-or-nothing, and an element keeps its identity for life. | API: `templates.controller.ts` (new `PUT /templates/:id/document`, upsert by id in one transaction, old routes kept), `packages/api-types`; web: `use-api.ts`, `BuilderShell.tsx` `handleSave` | High — the save path. No schema change. Rollback = revert; the old endpoints stay | API specs: partial failure leaves the template untouched; ids round-trip; two-tenant matrix; stale guard. Web: ids unchanged after save, reload, restore | None | L · **Fable**, different-vendor review, owner's go |
| **R6** | Adding, deleting, renaming and reordering pages can be undone and discarded like anything else; "Save as copy" never loses a page. | `usePages.ts`, `PageStrip.tsx`, `ScenesPanel.tsx`, store (`pages` in the document and in history), `BuilderShell.tsx` `handleSaveAs` → server duplicate, API document route | High — depends on R5 | Browser: delete a page, undo, save, reload; discard after adding pages; save-as on 1, 2 and 12 pages; links between pages survive the copy | None | L · **Fable** |
| **R7** | Work is saved without asking. The chip says "Saving… / Saved / Offline — kept on this device". | `autosave-draft.ts` → `autosave.ts`, `BuilderToolbar.tsx` chip, `BuilderShell.tsx`, flag in `feature-flags.ts`, `docs/ENVIRONMENT.md` if a variable is added | Medium. Kill switch: flag off = today's manual Save. Failure direction: on any error keep the local draft and say "not saved"; back off, never retry faster (rulebook §13). One request per idle pause, none while clean | Fake-timer unit tests on the scheduler; browser: edit, wait, reload; go offline, edit, come back | None | M · mid, Fable review |
| **R8** | Dragging stays smooth on a 300-element board. | `BuilderCanvas.tsx` (gesture layer), `BuilderZone.tsx` (per-zone selector), `SelectionChrome.tsx` | Medium — snapping and guides must read the transient geometry | A scripted drag on a 300-zone fixture against a production build, with a frame-time budget; WebKit run | None | M · **Fable** |

### Phase W — the features that make it world class

| # | Outcome | Files | Risk | Tests | Taurus | Size · model |
|---|---|---|---|---|---|---|
| **W1** | Zoom with Ctrl/⌘+wheel and pinch at the pointer, pan with Space-drag or two fingers, Ctrl+0 fit, Ctrl+1 100 %, Shift+2 zoom to selection. | `BuilderCanvas.tsx`, `canvas-frame-style.ts`, `keymap.ts`, bottom bar | Low. WebKit sends `gesturechange`, not ctrl-wheel, for trackpad pinch | Unit on the anchor maths; browser in both engines | None | M · mid |
| **W2** | Smart guides with distances (spec 4.3). | `snap-engine.ts`, `BuilderCanvas.tsx`, `constants.ts` | Low–medium | Unit tables on the engine; one browser spec | None | M · mid |
| **W3** | Crop and reposition any picture or clip (spec 4.1). | `widgets/` shared `crop-style.ts`, `WidgetRenderer.tsx` image/video/logo, `SelectionControls.tsx`, new `CropOverlay.tsx`; second PR: `scripts/board-media-controls.ts` + injector, posters, exemplars | High — shared render code | Unit on the maths; browser in both engines; `player-chromium83-shim.spec.ts` case; `check-inset-serialization.cjs`; `board-media-compatibility.spec.ts` for the board PR | **Yes** — must render without `aspect-ratio`, `inset`, `object-view-box` or flex `gap` | L (two PRs) · **Fable** |
| **W4** | Version history you can browse, name and restore (spec 4.2). | API versions routes + additive migration; new `VersionHistoryPanel.tsx`; `BuilderShell.tsx` | High — schema & migration | API specs incl. tenancy; browser: browse, restore, restore as copy, conflict | None | L · **Fable**, owner's go |
| **W5** | Group / ungroup (Ctrl+G), double-click to enter a group, groups in Layers. | `types.ts` (`groupId` via the transform accessor), store, `BuilderCanvas.tsx`, `LayersPanel.tsx` | Medium | Command table tests; browser | None | M · mid, Fable review |
| **W6** | Layers that match the page: drag to reorder, eye to hide while editing (distinct from "hidden on screen"), rename in place. | `LayersPanel.tsx` | Low | Browser incl. keyboard reorder | None | M · small |
| **W7** | Real page thumbnails, duplicate page, drag to reorder, and a flow map showing which button opens which page and which pages nothing reaches. | `PageStrip.tsx`, new `FlowMap.tsx`, `pages.ts` | Low–medium (thumbnail cost: render lazily, one at a time) | Unit on link remapping (exists in `pages.ts`); browser | None | M · mid |
| **W8** | Text that fits: fixed box / grow with text / shrink to fit with a legibility floor; letter spacing; outline and shadow; later, styled ranges. | `widgets/` text renderers, `measure-font-size.ts`, panel text section | High — shared render code, font metrics differ per engine | Visual snapshots in both engines; Chromium 83 shim spec | **Yes** | L · **Fable** |
| **W9** | "Ready for the screen": a check that flags text too small for the stated viewing distance, low contrast, fonts or effects a Taurus controller will not draw, off-pixel positions on low-resolution LED walls, missing media — each with a one-click fix. | `suggestions.ts`, `SuggestionsPanel.tsx`, new `screen-checks.ts` | Low. Copy must claim only what the check proves | Unit per rule with fixtures | None (it protects Taurus) | M · mid |
| **W10** | Download a page as PNG or the template as PDF; MP4 afterwards. | API route in front of `apps/renderer` `POST /render` (tenant-scoped, rate-limited), toolbar menu | Medium — a new authenticated route and renderer load | API spec incl. tenancy; browser download | None | M · mid (MP4: L · Fable) |
| **W11** | (Enabling) The Properties panel opens instantly and each widget's settings are typed. | Split `PropertiesPanel.tsx` per widget family | Low, mechanical, large diff | Existing tests; bundle-size check | None | L in 4–6 PRs · small |
| **W12** | Comments pinned to an element and a share-for-review link; then presence; co-editing last. | Needs R5 ids; new tables and a channel — design first | High — schema, real-time, permissions | Design note before code | None | XL · **Fable**, owner's go |
| **W13** | Phone "quick edit": change text, prices and pictures of a template from a phone, no canvas gymnastics; tablet gets the full editor with touch gestures. | New route-level layout under 1024 px reusing the field editors | Medium | `mobile-usability.spec.ts`, mobile perf guard | None | L · mid |
| **W14** | The editor is operable by keyboard and screen reader: move / resize / reorder with announcements; a contrast read-out on every text. | `BuilderZone.tsx`, `SelectionChrome.tsx`, live region | Low | `dashboard-a11y.spec.ts` extension | None | M · small |

**Order.** R1 → R2 → R3 → R4 → R5 → R6 → R7 → R8, then W1 → W2 → W3 → W4 → W6 → W5 → W7 →
W9 → W8 → W10 → W14 → W13 → W12, with W11 running alongside from R3 onward (it conflicts
with nothing once R4 has landed). R1–R4 touch only the web app and can start now; R5–R6
are the consequential pair and need the owner's go before they start.

**Relation to the defects in flight.** Those branches fix each defect where it shows. R1,
R2, R3 and R4 then move each fix behind the mechanism that makes it impossible to
reintroduce; each of those slices lists the defect's regression test as a test it must
keep green.

---

## 4. Interaction specs

### 4.1 Crop and reposition (W3)

**Model.** `crop = { x, y, w, h }`, fractions of the *source* picture (0–1), meaning "the
frame shows this rectangle of the picture". Absent = today's behaviour, unchanged. Stored
through the transform accessor (RC5) for zones, and in `mediaStyles[key].crop` for a board's
picture slot. Fit modes stay: a crop replaces "Fill" the first time the operator moves the
picture.

**Rendering** — one shared helper used by editor, preview, thumbnails and player, written
for Chromium 83: a wrapper with `overflow: hidden; position: relative` and the media
absolutely placed with `left = −x / w`, `top = −y / h`, `width = 1 / w`, `height = 1 / h`
(as percentages), each side written longhand. No `aspect-ratio`, no `inset`,
no `object-view-box`.

**Entering crop mode.** Double-click the picture · Enter with it selected · "Crop" in the
floating bar · context menu. Not offered for an empty frame, a locked zone, or a
multi-selection.

**States.**

| State | What is on screen |
|---|---|
| Selected | Normal handles. "Crop" in the bar. |
| Cropping | The whole picture is visible; the part outside the frame is dimmed to 40 %. The frame shows corner brackets and edge bars. A thirds grid appears while dragging. The bar becomes: zoom slider (100–500 %), Fill, Fit, Reset, Cancel, Done. Other objects do not react to the pointer. |
| Dragging the picture | The picture moves under a fixed frame. It always covers the frame — it stops at its own edges. |
| Dragging a frame handle | The frame changes; the picture stays put on the canvas. The frame cannot leave the picture. |
| Committed | One undo step for the whole session, however many drags. |

**Pointer.** Drag inside = move picture. Drag a bracket / bar = resize frame (Shift keeps the
frame's proportions, Alt resizes from the centre). Wheel or pinch = zoom the picture about
the pointer. Click outside the picture, or Done = commit.

**Keyboard.** Arrows move the picture 1 design px, Shift+arrows 10. `+` / `−` zoom 5 %.
`0` = Fill, `1` = Fit, `R` = reset. Enter = commit. Escape = cancel and restore the crop
from before the session. Tab moves between slider and buttons; focus is trapped in crop
mode and returns to the zone on exit. Undo inside crop mode steps back one drag; after
commit it undoes the session.

**Touch.** One finger moves the picture, two fingers zoom, brackets have 44 px targets, the
bar shows Done and Cancel as text buttons.

**Edge cases.**

- Rotated zone: pointer deltas are rotated into the zone's own axes (`zone-geometry.ts`
  already does this for resize).
- Replacing the picture: keep the frame; keep the crop if the proportions match within 1 %,
  otherwise centre and fill.
- Video: same model; the clip is paused on its poster frame while cropping.
- Picture carousel: crop is per slide; without one a slide falls back to Fill.
- Low resolution: when the cropped area has fewer source pixels than the frame has on the
  template's stated resolution, show "This will look soft on a 4K screen" — a notice, never
  a block.
- Picture fails to load: crop mode does not open; the bar says why.
- A brand kit or data binding swaps the picture at play time: crop is stored per slot, so it
  applies to the new picture by proportion; the designer sees a note that the slot is live.
- Boards: the same overlay drives a board's picture slot through the media-controls
  companion. After that PR: re-run the injectors, regenerate posters, bump
  `POSTER_VERSION`, rebuild the designer exemplars.

**Done when.** The same template shows the same pixels in the editor, the Preview, the
gallery thumbnail and the Chromium 83 shim test, in WebKit and Chromium.

### 4.2 Version history and restore (W4)

**What is kept.**

| Kind | Made when | Kept |
|---|---|---|
| Checkpoint | Autosave, at most one per 10 minutes of editing, and when the editor closes | All for 24 h, then one per day for 30 days |
| Named | The operator names a version ("Fall open house") | Until deleted (limit 50) |
| On screens | The template was sent to a screen or a playlist using it was published | The latest 10 |
| Before restore | Automatically, just before any restore | 30 days |

Each row stores the whole document (R5), who, when, the page count and a thumbnail of the
start page. Additive migration on the existing versions table (kind, label, author,
thumbnail, pinned) — consequential, the owner's go.

**Panel.** A drawer on the right, opened from the clock icon or Ctrl+Alt+H. Rows grouped by
day: thumbnail, time, author, label, badges ("On screens", "Named"). A filter: All · Named ·
On screens.

**States.**

| State | Behaviour |
|---|---|
| Browsing | Selecting a row shows that version on the canvas, read-only. A banner: "Viewing Tuesday 3:14 PM, saved by Dana — Restore · Restore as a copy · Back to current". The page strip browses that version's pages. Nothing has changed yet. |
| Unsaved work when opening | Saved first as a checkpoint ("Your latest changes"), so browsing can never cost work. |
| Restore | Makes a "Before restore" version of the current document, replaces the document in one transaction, closes the drawer, toast "Restored — Undo". |
| Restore as a copy | Creates a new template from the version; the current one is untouched. Offered first when the template is playing on screens. |
| Playing on screens | Restore asks once: "This template is on 12 screens. They change at their next update." |
| Someone saved meanwhile | The stale guard answers; offer "See their version" or "Restore anyway". |

**Keyboard.** Up / Down move through rows (the canvas follows), Enter = Restore, Shift+Enter
= Restore as a copy, `N` = name, Delete = delete a named version (confirm), Escape = back to
current. The list is a listbox; the banner is announced.

**Pointer and touch.** Click or tap a row to view; the banner carries the actions. No
hover-only controls.

**Edge cases.**

- A version uses media since deleted: shown with a "missing picture" frame and a count in
  the banner; restore is allowed.
- A version has a different canvas size or orientation: it is shown at its own size; restore
  brings the size back, and says so.
- Pages: restore keeps links between pages intact (the remapping in `pages.ts` and
  `m0-6-restore-preserves-scenes.spec.ts`).
- System templates: no history. Restricted viewers: no drawer. Restore requires the same
  role as Save and is recorded like every other privileged action.
- Thumbnails are made on save, off the request path; a row without one shows the schematic.

**Done when.** A designer can answer "what was on the lobby screen last Friday?" and put it
back in two clicks, without losing today's work.

### 4.3 Smart guides (W2)

**What an object snaps to**, in priority order when two are within reach:

1. Another object's centre line.
2. Another object's edge.
3. Equal spacing with its neighbours in a row or column.
4. Equal size with another object (while resizing).
5. The canvas centre, edges, and the template's safe margin.
6. Guides the operator placed.
7. The grid, when it is on.

Candidates are objects on the current page plus shared ones (R2), hidden ones excluded,
locked ones included — a locked logo is the best anchor on the board. A rotated object
offers the edges of its visible bounds and its true centre.

**Feel.** The reach is **6 screen pixels**, the same at every zoom and the same sideways and
down (today it is 1.5 % of each axis). It releases at 10 px, so an object does not chatter
between two guides. On templates up to 1,024 px wide — LED walls — positions and sizes also
round to whole design pixels, because half a pixel on a 192 × 96 wall is a blurred letter.

**What is drawn.**

- A 1 px line through both objects for an edge or centre match.
- Distance pills in design pixels between the moving object and its nearest neighbour on
  each side, and to the canvas edge when nothing is between.
- Matching "=" pills on equal gaps and on equal widths / heights.
- A pill at the pointer: X, Y while moving · W × H while resizing · degrees while rotating.

**Pointer.** Drag = snap. Hold Ctrl/⌘ = no snapping for this drag (guides hide). Hold Shift
= keep to one axis (move) or keep proportions (resize, per today's rules). With an object
selected, hold Alt and point at another = measure: red distance lines between the two, no
drag needed. Drag from a ruler = a new guide; drag it back to remove; double-click to type
its position.

**Keyboard.** Arrow nudges are exact and never snap; when a nudge lands on an alignment the
matching guide flashes for 300 ms. `Ctrl+;` shows / hides guides, `Ctrl+'` the grid,
`Shift+R` rulers.

**Touch.** Same snapping and pills; no measure mode; guides are placed from the ruler with a
long press.

**States.** Idle (placed guides only) · dragging (candidate lines appear at reach) · snapped
(line solid, pills shown) · suspended (Ctrl/⌘ held) · measuring (Alt).

**Edge cases.**

- Multi-selection: the selection's bounding box snaps as one object; members never snap to
  each other.
- More than 200 objects: consider only those in view, nearest first, to stay inside the
  frame budget from R8.
- Rotation: snaps to 0 / 45 / 90° within 3°, and to every 15° with Shift (today's rule).
- Placed guides and the safe margin are per page, saved with the template, and never drawn
  on a screen.
- Guides are aids: with snapping off, every value is still typeable in the panel.

**Done when.** Laying out a five-row menu with equal spacing takes one drag per row and no
typing, and the result is on whole pixels on a 256 px-wide LED template.

---

## 5. What stays out, and what needs the owner

- **Out for now:** a general vector / pen tool, background removal, stock libraries, and
  free-form editing of a board's internal layout. They are where the four competitors
  spend; our customers' work is screens, pages and live data.
- **Owner's written go** (rulebook: schema & migrations; the save path): R5, R6, W4, W12.
- **Before a broad launch:** the bench check on physical screens already on the ledger
  still stands; nothing here replaces it. W9 is the product form of it.

## 6. Housekeeping from this session

- Dev server on port 3137 and the browser run were local to this worktree and are stopped.
  Screenshots were for this analysis only and are not in the repository.
- No tests were run or changed. No file other than this one is in the commit.
