# 2026-12-14 — "The newest choice wins" through save, reload and copy

Branch `claude/newest-choice-through-save`, cut from `origin/master` at `818767d`.
Web only: no schema, migration, API, CI workflow, emergency or alert-path change.

## What was asked

Editor invariant 4 (`upload-intent.ts`) was proven for the uploads known on
2026-12-13. A defect found in review came from a writer nobody had listed. Find
every place in the builder that writes into the template after waiting for
something, make each one keep the rule, prove it, and prove it across a save,
a reload or leave, and a copy.

## How the writers were found

From the code, not memory: a TypeScript-AST scan
(`apps/web/src/components/template-builder/__tests__/async-writers-scan.ts`)
over every non-test source in `components/template-builder/`, every file that
imports `useBuilderStore`, and `components/ai/AiImageGenerateButton.tsx` (it
hands images to builder pickers). A *writer* is a call to a store writer
(`setMeta`, `updateZone`, `addZone`, `addMediaZone`, `replaceDocument`,
`setScenes`, `setActiveSceneId`, `removePage`, `setServerUpdatedAt`,
`markClean`, `useBuilderStore.setState`, …), a prop or helper that ends in one
(`onConfigChange`, `setField`, `onChange`, `onPick`, `onGenerated`,
`assignMediaSource`, `applyBrandToAll`, …), or any function declared in the
same file that calls one. It is *asynchronous* when it runs after an `await`
in the same function, or inside a `.then` / `.catch` / `.finally` callback.
A manual read of every `await` / `.then(` in those files (the 20 files with
any) confirmed the list and found the cross-component case the scan cannot
see (`AiImageModal` → `AiImageGenerateButton` → `AssetLibraryModal.onPick` /
`TouchPropertyEditor`), which is why that file is scanned explicitly.

## The full list (29 writers when the branch was pushed; 30 after the Lead's review)

"Token" = takes a token from `upload-intent.ts` and checks it before writing.
"Equivalent" = its own check is as good, for the reason given. "Place" = what a
newer choice must be about to win over it. The authoritative copy of this table
is `ASYNC_WRITERS` in `__tests__/async-writers-registry.test.ts`.

| File › function | Waits for | Place | Before | Now |
|---|---|---|---|---|
| `BackgroundPanel.tsx` › `handleFile` | upload | design background | token | token (+ load epoch, close, copy) |
| `PropertiesPanel.tsx` › `CanvasBackdropSection.handleFile` | upload | design background | token | token |
| `BuilderZone.tsx` › `handleDrop` | upload, size | zone picture; carousel list (adds) | token | token, writes to the resolved zone (copy) |
| `BuilderCanvas.tsx` › `placeDroppedImageFiles` | upload, size | a new picture on its page (adds) | own check (template/page/epoch) | token; **told** when another design was opened |
| `AssetLibraryModal.tsx` › `handleUpload` | upload, conversion | whatever the open picker chooses for | open-check | equivalent (modal, blocks shortcuts; closed → notice) |
| `PropertiesPanel.tsx` › `ContentFields.setMediaField` | size | zone picture (Image / Logo / Video field) | config identity | **token** |
| `MediaInsertPicker.tsx` › `pick` | size | zone picture; one carousel slot; a board picture slot; new picture | picker revision + template | **token** (+ slot check) |
| `MediaInsertPicker.tsx` › `tightenWhenKnown` | size (20 s) | frame of a just-added picture | url + frame check | token (design) + same check |
| `media-source.ts` › `assignMediaSource` | size | zone picture, measuring moment | own check | equivalent (only called after a token check; checks design, widget, picture keys) |
| `SelectionControls.tsx` › `MediaQuickControls.fitFrame` | size | the zone's frame | template + same picture | **token** + frame unchanged |
| `PropertiesPanel.tsx` › `ContentFields` board picker `onChange` | fetch | HTML board zone's board | none | **token** |
| `ExternalHtmlTextEditor.tsx` › `QrUrlField.gen` | debounce + `qrcode` | a board's QR field | none | **equivalent**: sequence number + unmount |
| `MediaSourcePicker.tsx` › `onConnected` | provider check, list refresh | a board's streaming slot | none | **token** + what both slots held when Connect was pressed (Lead's review) |
| `WeekMenuEditor.tsx` › `LunchEmojiPicker` file `onload` | a picture read from disk | a lunch menu item's icon | none | **equivalent**: sequence number, same item, same value, current callback (Lead's review; found by the widened scan) |
| `BrandKitPanel.tsx` › `addLogoAt` | size | new logo zone (adds) | template only | **token** |
| `BrandKitPanel.tsx` › `handleScrape` | scrape + adopt | the design's brand styling | none | **token** (kit still adopted on the server) |
| `apps/AppConfigForm.tsx` › `handleDesignWithAi` | AI generation | new board, or the app zone it replaces | none | **token** |
| `usePages.ts` › `addPage` | create page | page list (adds), page shown | none | **token** |
| `usePages.ts` › `deletePage` | delete page | page list, save baseline | none | **token** |
| `usePages.ts` › first-page effect | create + mark start | a touch design's Home page | template only | token |
| `GoToPage.tsx` › `onChange` | `addPage` | a button's target page | — | equivalent (addPage returns null when the design is gone) |
| `BuilderShell.tsx` › `handleSave` | save | saved state, save baseline | none | **token** |
| `BuilderShell.tsx` › `handleReloadTheirs` | fetch saved copy | whole design | none | **token** |
| `BuilderShell.tsx` › `handleRestoreVersion` | restore | whole design | none | **token** (no direct test, see "not covered") |
| `BuilderShell.tsx` › `handleSaveAs` (copy write loop) | create, pages, writes | the copy's design | none | **token** (not a scan hit: it writes requests, not the store) |
| `BuilderShell.tsx` › `handleRestoreDraft`, `handleBack`, `handleDiscard` | the operator's answer in a modal dialog | whole design / leave | — | equivalent (handleDiscard → handleReloadTheirs's token) |
| `MakeItLive.tsx` › `apply`; `VariantPicker.tsx` › `QuickLayoutsSection.onPick` | the operator's answer in a modal dialog | widget type; page layout | — | equivalent |
| `ai/AiImageGenerateButton.tsx` › `AiImageModal.run` | AI image | whatever the asking picker is for | none | **equivalent**: handed on only while the button is mounted; else notice |

Not writers (checked): `HolidayMediaFields` fetch and `ExternalHtmlTextEditor`
field discovery write only local state; `WebsiteTabsEditor` checks write local
state; `WidgetRenderer`'s `.then`s are rendering; `AppConfigForm`'s social
status effect is local state.

## The rule, extended (`upload-intent.ts`)

- `beginZoneUpload` / `zoneUploadTarget` (new) — a zone token resolves to the
  id to write to; callers now write to that id, never the render-time one.
- `beginDesignWork` / `designStillOpen` / `designWorkPage` (new) — for work that
  ADDS (a widget, a page, a brand restyle) or answers for the whole design
  (save, reload, restore). Strict: same design, same load, not left.
- `noteDesignClosed` (new) — BuilderShell calls it when it stops showing a
  design (unmount or switch). A token from a closed design is not wanted.
  Before, the store was left holding the closed design and late uploads wrote
  into it.
- `noteCarriedToCopy` (new) — the copy rule below.

**The copy rule, in one sentence:** work still running when "Save as copy"
(or a starter's "Save to my templates") opens the copy that fills a place the
design already has — the background, a widget's picture, a carousel's photos —
follows the operator's unsaved work onto the copy, where it applies only if
that place has had no newer choice on either side; work that adds something
new lands only where it was started; the source keeps what it last saved.

## What failed first (red), the cause, the fix

All red runs are recorded below as test title → expected / received.

**Per-writer suite** `async-writers-zone-pictures.test.tsx` — 13 of 23 red:

- Properties ▸ Image: *an unrelated change made while it is measured (corner
  radius) is kept, and does not cancel the picture* — expected `new.jpg`,
  received `old.jpg`. Cause: `setMediaField` dropped the pick when the zone's
  config object changed at all. Fix: zone token; apply on the live zone.
- *a newer picture chosen for the zone meanwhile wins, and the operator is
  told* — notice expected, none. Fix: `builderPanel.mediaPickNotApplied`.
- Board picker: *a different board chosen while the directory board loads
  wins* — expected the plain board, received the directory board; *another
  design opened while it loads* — expected `''`, received the directory URL.
  Cause: fetch-then-`setField` with no check. Fix: zone token.
- QR field: *clearing the link while the code is being drawn wins* — last call
  expected `''`, received `data:qr-one`; *of two links, the newer wins* —
  received `data:qr-one` last; *a field closed while drawing writes nothing* —
  1 call, expected 0. Fix: sequence number + unmount guard.
- Media picker: *a picture dropped on the zone while the pick is measured
  wins* — expected `dropped.jpg`, received `library.jpg`; *the same design
  reopened* — received `library.jpg`, expected `old.jpg`. Fix: zone token.
- Fit frame: *the frame moved or resized meanwhile is kept* — expected
  `[5,6,30,20]`, received `[14.375,…,11.25]`; *the same design reopened* —
  received a refitted frame. Fix: design token + frame-unchanged check.
- Canvas drop: *another design opened: not placed, operator told* — notice
  calls 0, expected 1; *a design closed meanwhile* — a zone was placed.

**Design-level suite** `async-writers-design-adds.test.tsx` — 7 of 12 red:
logo added to the reopened design; detected brand applied to another design;
AI board added to another design; Add page returned `p2` and switched another
design to it; Delete page wrote the first design's revision into the second
(`serverUpdatedAt`) and removed a same-id page; an AI image was used after its
picker closed (1 call, expected 0); Add page wrote into a design the builder
had left.

**Crossings suite** `newest-choice-crossings.test.tsx` — 12 of 27 red on the
first run; 2 of those were this suite's own mistake (the save sends an empty
background as `null`; corrected in the test, no product change). The 10 real:

- Leave while an upload for the background / an image zone / a carousel is in
  flight: the late file was written into the closed design (e.g. received
  `"https://x/a.jpg https://…/big-photo.jpg"`, expected `"https://x/a.jpg"`).
- The draft a reload offers: *holds the uploaded background when the page is
  closed right after the file lands* — draft had `''`, expected the image;
  *holds the newer gradient* — no draft at all. Cause: the autosave writes 3 s
  after the last change and nothing wrote on `pagehide`, so a reload within
  3 s offered the OLDER draft (or none). Fix: `flushPending()` on `pagehide`.
- Save as copy: background / image zone / carousel — the file landing after
  the copy opened was dropped (and the background notice wrongly said "you
  chose a different background"). Fix: the copy carry.
- *A save of the first design does not hand its saved revision to the second*
  — expected `…09.000Z`, received `tpl-1-after-save` (the next save of the
  second design would have been refused as a conflict).
- *"Save as copy" never writes the design opened meanwhile into the copy* —
  the copy's design write contained the other design's `gym-only` picture.
- Added later, red then green: *"Reload theirs" answered after another design
  was opened does not replace that design* — the first design's saved copy
  replaced the second (name `Lobby (theirs)`, `bgColor #abcdef`).
- Added later, red then green: two **React Strict Mode** cases. `next dev`
  renders in Strict Mode, which runs each effect twice as a component mounts.
  The copy hand-off was consumed by the first run, so the second run lost both
  the carry of running work AND the existing carry of edits that land while
  the copy opens (*an edit landing while the copy opens, in React Strict Mode*
  — `late-edit` missing). Production does not double-run effects, so this was
  dev-only, but the browser specs run against `next dev`. Fix: the hand-off
  keeps what it took, and the effect's cleanup re-offers it for one tick.

**Browser spec** `tests/e2e/builder-newest-choice-through-save.spec.ts`: test 3
(copy) was red in Chromium before the Strict Mode fix — the copy showed
`Current backgroundSolid #123456`, expected `Image`.

**Static test** `async-writers-registry.test.ts`: proven to fail on wrong code.
With a guard removed from `BrandKitPanel.addLogoAt` and a new unguarded
`renameFromServer` added to `LayersPanel.tsx`, 2 of 10 failed, naming
`LayersPanel.tsx::renameFromServer (updateZone, line 246)` as missing and
`BrandKitPanel.tsx::BrandKitPanel>addLogoAt` as unguarded; both files were then
restored (verified with `git diff`). Its own examples also cover: a guard
elsewhere in the component does not count; `.then` callbacks and same-file
helpers are seen; writes before the await, React `setState` and `Map.set` are
not writers.

How each new suite fails when the product is wrong: every per-writer case
holds the work open with a deferred promise and asserts the final store (or
callback) value, so a writer that writes without the check, writes into the
wrong design, or drops the work on an unrelated edit flips the asserted value;
the registry fails on any unlisted or unguarded writer.

## What the operator now sees

- A late picture never overwrites a newer choice anywhere a picture can be
  chosen; a fit, radius or position change made meanwhile no longer cancels a
  chosen picture.
- When a pick loses: "The picture you chose was not applied, because that item
  changed meanwhile. It is still in your media library." When an AI image is
  ready after its picker closed: "Your AI image is ready and is in your media
  library. It was not applied, because the place it was for was closed while
  it was made." (en + es + zh; parity check passes.)
- A picture dropped on the canvas while another design was opened now gets the
  existing "kept in library" notice instead of silence.
- Saving while an upload runs saves what is on screen; when the file lands
  the design shows Unsaved and the next save carries it (or the follow-up save
  does, if it landed during the save).
- After "Save as copy", a background or picture still uploading lands on the
  copy as unsaved work.
- A reload right after a late file lands offers that file in the draft.

## Proof of mount (rule 9)

Module-graph walk from `src/app/[schoolId]/templates/builder/[id]/page.tsx`
(static imports, re-exports and dynamic `import()` through the `@/` alias),
568 modules reached. Every edited UI file is REACHABLE, e.g.
`page → BuilderShell → PropertiesPanel → ExternalHtmlTextEditor`,
`page → BuilderShell → ScenesPanel → usePages`,
`page → BuilderShell → AppLibraryPanel → AppConfigForm`,
`page → BuilderShell → PropertiesPanel → AiImageGenerateButton`.
Negative control: `BottomToolbar.tsx` (known unmounted) came back UNREACHABLE.
JSX mount sites: `<MediaInsertPicker />` and `<MediaQuickControls>` in
BuilderShell, `{panel === 'brand' && <BrandKitPanel />}`, `<QrUrlField>` in
ExternalHtmlTextEditor, `<AiImageGenerateButton>` in AssetLibraryModal and
TouchPropertyEditor. `QrUrlField` was made `export`ed for its test only.

## Not covered

- `handleRestoreVersion` has the same guard as `handleReloadTheirs` but no
  direct test (the history panel is mocked out of the shell suites).
- `MediaSourcePicker.onConnected` — closed in the Lead's review (below).
- Carousel slot replacement and a board's picture slot through the media picker
  — given their own cases in the Lead's review (below); the board slot was not
  in fact guarded.
- The leave crossing is proven for leaving the builder and for opening another
  or the same design; a full browser reload mid-upload is proven only through
  the draft cases (the upload itself dies with the page).
- `pnpm --filter web build` bundle numbers: see the report that accompanies the
  push.

## Decisions left to the Lead or the owner

1. *(Closed in the Lead's review: option (a), with the snapshot taken when
   Connect is pressed. The connect form is inline, not modal.)*
   **`MediaSourcePicker.onConnected`** spreads the binding as rendered and does
   not check the design. It runs while the modal connect dialog is open, so a
   competing change is unlikely, but it is not a full equivalent. Options: (a)
   add a `zoneId` prop, take an `'add'` zone token and read the live binding
   (small; needs a component test that drives the connect dialog); (b) leave it
   listed as is.
2. **Notice wording when the design was closed.** `bgUploadKeptInLibrary` says
   "because you chose a different background" even when the reason is that the
   design was left or another one was opened (the same is true of
   `mediaUploadKeptInLibrary`'s "that item changed"). Options: a second string
   per case (copy change, 3 languages) or keep one calm message. Not changed:
   it is user-facing copy nobody asked for.
3. **Closing the AI image dialog while it generates** (the picker still open):
   today the image is still applied when it arrives. Is closing that dialog a
   cancel? A product call; only the case where the whole picker closed is
   handled here.
4. **A dialog left open across a browser Back** (`appConfirm` is global): the
   confirm-gated writers (`MakeItLive`, quick layouts, restore draft) would
   act on whatever design is open when answered. Proposal: give `appConfirm`
   callers a `designStillOpen` check, or close builder dialogs on route change.
5. **"Save as copy" opened while the operator switched to another design**: the
   copy is written from the design as it was asked for (fixed), and the
   builder still navigates to the copy when it is done (unchanged). Keep, or
   stay where the operator went?
6. **Proposed rulebook text** for `apps/web/CLAUDE.md`, invariant 4 (the Lead
   adds it; the list is being edited on another branch):
   > 4. *The newest choice wins.* Work that finishes later than it started (an
   > upload, a size being read, a fetched board, a drawn QR, an AI design, a
   > page made on the server, a save) takes a token from `upload-intent.ts`
   > and writes only if its place has not been given another choice since, and
   > only into the design it started in — never a design the builder left or
   > another one opened. An unrelated edit must not cancel it. Work that fills
   > a place (the background, a picture) follows "Save as copy" onto the copy.
   > `__tests__/async-writers-registry.test.ts` fails when a new asynchronous
   > writer does not go through it or a listed equivalent
   > (`upload-newest-choice-wins.test.tsx`, `newest-choice-crossings.test.tsx`).

## The Lead's review (2026-12-14, Claude Fable 5.2)

Every product file on the branch was read; every suite was run again by the
Lead; each guarded file was put back to `origin/master` on its own to see its
suite fail (PropertiesPanel 4 cases, SelectionControls 2, usePages 3,
BrandKitPanel 2, BuilderShell 13, BuilderZone 2, AiImageGenerateButton 1) and
then restored. The token model and the copy carry stand as built. The review
found six things the branch did not, each fixed test-first on `lead/batch6`:

| Found | Where | What was wrong | Proof |
|---|---|---|---|
| The QR field never drew in `next dev` | `ExternalHtmlTextEditor.tsx` › `QrUrlField` | The "gone" flag set in the effect cleanup was never lowered again; React Strict Mode mounts, unmounts and mounts once, so the field was dead from the start in development. Production was not affected. | `async-writers-zone-pictures` (Strict Mode case) |
| A board's picture slot was overwritten by a late pick | `MediaInsertPicker.tsx` › `pick` | The comment said the slot was checked; only a carousel slot was. A newer picture put in the same board slot lost to the older pick. | `async-writers-zone-pictures` (six slot cases) |
| An AI design was dropped without a word | `apps/AppConfigForm.tsx` › `handleDesignWithAi` | When the design had been closed, or the app widget removed, the finished design vanished. Now the operator is told (`builderPanel.aiDesignNotAdded`, en/es/zh). | `async-writers-design-adds` |
| A menu icon read from disk wrote late | `WeekMenuEditor.tsx` › `LunchEmojiPicker` | A `FileReader` result landed through a stale callback: on another item after a row was removed, over an emoji picked meanwhile, and it wiped anything typed meanwhile. Leaving the "type any emoji" box without typing also cleared an uploaded icon. | `week-menu-icon-late-read` (7 of 10 failed before) |
| The scan could not see this class | `__tests__/async-writers-scan.ts` | It followed `await` and `.then` only. It now also treats timers, animation frames and load / error handlers (`onload`, `addEventListener('load')`, …) as "later"; that is how the menu icon was found. | registry self-tests |
| A streaming source bound late | `MediaSourcePicker.tsx` › `onConnected` | Open item 1. The connect form is inline, so the slots stay usable while the provider checks the source: a source chosen for the same slot meanwhile was overwritten, the other slot chosen during the list refresh was lost, and a reloaded or other design was written into. | `async-writers-zone-pictures` (9 of 14 failed before) |

Known limit of the scan, unchanged: it cannot follow a write made through a
ref (`commitRef.current()` inside a timer). Those are held by the focus/blur
and pending-commit suites, not by this registry.

A rule that came out of the first row, for the rulebook: **a flag lowered in an
effect cleanup is raised again in the effect body** — Strict Mode runs the
cleanup once before the component is ever used.

## Environment notes for the next session

- `pnpm install`, then build `@cms/api-types`, `@cms/scoreboard-cts` and
  `@cms/signage-design` before Jest or tsc (missing `dist/` otherwise).
- The pinned Playwright (1.59.1) wants a Chromium build this container does not
  have; the runs used a local, uncommitted config that points Chromium at
  `/opt/pw-browsers/chromium-1243`. WebKit was installed with
  `playwright install webkit` + `playwright install-deps webkit`.
