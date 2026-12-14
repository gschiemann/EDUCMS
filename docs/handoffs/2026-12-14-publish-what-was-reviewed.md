# Publish what was reviewed: "Put on a screen" (2026-12-14)

Branch `claude/publish-what-was-reviewed`, one commit on `master` at `e5206fd`. No pull request opened; the Lead reviews, re-runs and merges.

## Defect 1: a clean editor published content the operator never saw

**Root cause.** `POST /playlists` took `{ name, templateId }` and checked only that the template belonged to the tenant or was a system preset. A template-backed playlist plays whatever the template is when the screen reads it. "Put on a screen" sent no revision. So an editor tab showing a 10 %-wide clock, with nothing unsaved and no conflict bar, created a playlist that played the 30 % version another tab had saved. The gallery card had the same gap: it published whatever was current, not the row it showed.

**Unsaved work, as it was and as it is now.** On `master`, "Put on a screen" saved first (the button's title says so) and published only if that save landed. The gap was a value still being typed in a field. The handler checked `isDirty` before committing pending field edits, so a store that was still clean skipped the save and published the saved copy without the typed value. Now the typed value is committed first (`commitPendingFieldEdits`), then saved, then published. The publish names the revision that save produced. A save that does not land (conflict, error, an edit made while it ran) publishes nothing; its own bar or chip is already showing. Covered by `put-on-screen-from-editor.test.ts` (unit). I did not reproduce the typed-value case in a browser.

**What changed**
- `packages/api-types/src/index.ts`: `PlaylistCreateSchema` gains optional `expectedTemplateUpdatedAt` (`BoundedText(64)`).
- `apps/api/src/playlists/playlists.controller.ts` `create`:
  - The existing tenant/system ownership read now also selects `updatedAt`.
  - When the field is present and is not exactly that instant (older, newer, or not a date), the API creates nothing, writes no audit row, and answers 409 `{ code: 'PLAYLIST_TEMPLATE_CHANGED', updatedAt }`.
  - When the field is absent, behaviour is unchanged.
  - The ownership 404 comes first, so another tenant's revision never leaks.
  - The `PLAYLIST_CREATED` audit row is kept and now also records `templateUpdatedAt`.
  - Emergency and protected playlists are not on this path and are unchanged.
- `apps/web/src/lib/put-on-screen.ts` (`usePutOnScreen`):
  - Sends the revision.
  - Returns an outcome (`leaving | changed | stayed | failed | skipped`) instead of only navigating.
  - Suppresses the global error toast (it reports its own failures).
  - Remembers the playlist it made for a template.
  - Strings are now localized.
- `apps/web/src/components/template-builder/put-on-screen-from-editor.ts` (new): the editor's flow.
  - On 409 it asks "This design was changed somewhere else", with **Load the newer version** (the editor's own `handleReloadTheirs`, with all its protection of unsaved work, not a second copy of it) or **Not now**. Neither answer publishes.
  - After the newer version is on the canvas, a second dialog offers **Put this version on a screen** with focus resting on **Look first**, so Enter never publishes from there.
  - Focus is taken off the "Put on a screen" button after the dialog. Otherwise a reflex Enter, or WebKit's keypress after the Enter that closed the dialog, presses it again.
  - One press at a time.
- `apps/web/src/components/template-builder/BuilderShell.tsx`: 13 lines in 3 hunks.
  - An import.
  - `handlePutOnScreen` now calls the file above. It moved below `handleReloadTheirs`: calling that before its declaration made the React Compiler skip optimizing the whole component (eslint `react-hooks`). Lint count is equal to master after the move.
  - `beforeunload` reads the store at the moment of leaving instead of the render closure (see Defect 2).
- `apps/web/src/app/[schoolId]/templates/page.tsx` (gallery): on 409 it refetches the templates. It then asks "Show the current version" / "Not now"; Enter only opens the preview of the refreshed row. Publishing happens from that preview, carrying the refreshed row's `updatedAt`.
- `apps/web/src/components/ui/app-dialog.tsx`: `appConfirm` gains optional `initialFocus: 'confirm' | 'cancel'`. Unset keeps today's behaviour exactly: Confirm, or Cancel for `danger`.
- `apps/web/src/hooks/use-api.ts`: `useCreatePlaylist({ suppressGlobalError })` and the new body field.
- i18n: new `putOnScreen` namespace, 17 keys in en, es and zh.

**Red, then green**
- API, `apps/api/src/playlists/playlist-create-reviewed-revision.spec.ts` (9 tests): red on master, **6 failed / 3 passed**. The 3 that passed are the unchanged-behaviour controls: no field, a tenant 404, a plain playlist. The failures are the right ones: a playlist was created on a changed revision, and the schema accepted a non-string. Green: **9/9**; `src/playlists` **12 suites, 135 tests**.
- Browser, `apps/web/tests/e2e/builder-put-on-screen-reviewed.spec.ts` (8 cases), run with web source at master and the spec in place:
  - Chromium: 9 failed out of this file plus `templates-delete-in-use.spec.ts`.
  - WebKit: 8 failed, 7 of them from this file. The one that passes on master is the "Leave site? → Leave" control, which should.
  - The first assertion that failed on master was `expectedTemplateUpdatedAt` = `undefined` (1 and 2). In Stay, the button stayed disabled.
  - Green: **19/19 chromium, 19/19 webkit** (with `templates-delete-in-use.spec.ts`).
- `templates-delete-in-use.spec.ts`: its "Put on a screen" case asserted the exact old request body. It now expects the row's `expectedTemplateUpdatedAt` as well; that is the intended change, not a weakened check.

Screenshots (WebKit): `docs/handoffs/2026-12-14-publish-what-was-reviewed/put-on-screen-changed-elsewhere.png`, `put-on-screen-newer-loaded.png`, `gallery-put-on-screen-changed.png`.

## Defect 2: "Stay" after a cancelled navigation left "Put on a screen" dead

**Root cause.**
- The busy id was cleared only in `catch`. A navigation the browser cancels ("Leave site?" → Stay) throws nothing, so the button stayed disabled until a reload.
- The playlist was created before the editor knew the page could be left, and nothing remembered it. A press after a reload made a second one.
- The editor's `beforeunload` guard read `isDirty` from the render closure. Edits made while the create request was out, or a save that landed just before navigating without a re-render yet, made the browser prompt.

**Design (the cause removed, plus a backstop):**
1. The editor settles unsaved work with its own dialog before the page is left: "You changed the design while it was being published", with **Save and continue** or **Keep editing**. Keep editing returns `stayed`. Nothing spins, and the button works.
2. The hook remembers `templateId → playlistId` while the surface is mounted. A later press goes on with that playlist, never a second one. It first re-reads the template (one GET, only on that second press) so a design saved elsewhere meanwhile is still shown first.
3. `beforeunload` now reads `useBuilderStore.getState().isDirty` at the moment of leaving.
4. Backstop for any other guard that makes the browser ask: the busy state is released `PUT_ON_SCREEN_NAV_GRACE_MS` (1.5 s) after navigating. If the page was not left, the button works again. This is a one-shot timer per press, not polling.

**Tests** (both engines, real `beforeunload` prompts answered by Playwright):
- Edit during the create request → the editor's question → Keep editing: button enabled, no spinner, the edit still unsaved. A second press saves and opens the **same** playlist: exactly one POST, one playlist, no schedule, no browser prompt.
- Same, answered Save and continue: saved, then the playlist page.
- Another guard forces a real "Leave site?" → Stay: the button is enabled within 5 s, no spinner. A second press → the prompt again → Leave: the same playlist id in the URL, one POST, one playlist, no schedule.
- Same prompt answered Leave on the first press: the playlist page.

**Gallery call site.** The same hook, so it gets the same release and reuse. The gallery registers no `beforeunload` of its own. Its dead-button path needed another surface's guard, or a browser-cancelled navigation, and is covered by the hook backstop.

## Siblings: every other way a template reaches a playlist or a screen

From a read-only survey of the code (not run). None of these shows the operator a canvas of a known revision when they commit. They work from list rows, thumbnails built from cached list data, or names. Per the brief, I did not change them: a template-backed playlist follows its template after publishing.

| Path | Where | Reviewed canvas? | Revision sent |
|---|---|---|---|
| Template slide in a mixed playlist (editor) | `ClassicPlaylistsPage.tsx` `handleAddTemplateSlide` → `PUT /playlists/:id/items` | No: picker tile (saved artwork) | No (item rows have no such field) |
| Template slide in the create wizard | `PlaylistCreateWizard.tsx` `addTemplateSlide` → `POST /playlists` + `PUT …/items` | No: picker tile | No |
| "Publish" / Save draft in the playlist editor | `ClassicPlaylistsPage.tsx` `submitSchedule` → `POST /schedules` | No: screen list; Content shows a thumbnail | No (a schedule names a playlist) |
| Add screens / Schedule dialogs | `components/playlists/v1/PlaylistDialogs.tsx` → `POST /schedules` | No: screen list | No |
| Per-screen on/off | `playlists/[playlistId]/page.tsx` → `PUT /playlists/:id/screens/:screenId/active` | No: screen row | No |
| Submit for review → approve | `handleSubmitForReview` → draft schedules → `POST /submissions/:id/approve` | No (approver's view not traced) | No |
| Duplicate playlist | `playlists/page.tsx` `handleDuplicate` → `POST /playlists {templateId}` + items | No: gallery menu | No |
| Create-playlist wizard, Template kind | `PlaylistCreateWizard.tsx` `Step2Template` → `POST /playlists {name, templateId}` then schedules or fleet | No: frozen mini-render from list data; review step is text | No |
| AI / Concierge | none found: no playlist, schedule or item writes under `apps/api/src/ai` | n/a | n/a |
| Fleet publish | `PublishToLocationsModal.tsx` → `POST /playlists/:id/publish-to-fleet` | No: location list | No (refuses custom templates; copies system slides only) |
| Sports "Show on board" | `RunMoreMenu.tsx` / `useShowControl.ts` → `POST /sports/games/:id/scene` | No: menu row by name | No |
| Gallery "Use for a game" | link to `/sports?templateId=…&newGame=1` | No: card, then a dropdown | No |
| Starter board | `onboarding/starter-board.service.ts` creates a template playlist with no schedule | n/a | n/a |

The survey's inference, not run: **Duplicate playlist** rebuilds item rows with `assetId` only (`playlists/page.tsx` around `handleDuplicate`), so duplicating a mixed playlist that contains a template slide may fail item validation after the copy is created. This is worth a separate look; it is outside this change.

## What I did not change, and why
- No schema change, migration, CI workflow, dependency, baseline or environment variable. Emergency path, player manifest and credential code, and `apps/player` are untouched.
- The check-then-create in `POST /playlists` is not one transaction. A template save that lands between the ownership read and the insert is a save **after** publishing, and the product model (the playlist follows the template) already covers it. Making it atomic would need a row lock (raw SQL) for no change in what the operator sees.
- The sibling paths above: no reviewed canvas exists there, and the brief keeps the product model.
- `window.location.href` stays: it is the existing full navigation (eslint warns, as it did before).

## Decisions for the owner (what an operator now sees)
1. **New dialog in the editor** when the design was saved elsewhere: "This design was changed somewhere else", Load the newer version / Not now (`put-on-screen-changed-elsewhere.png`). Then "The newer version is on the canvas", Put this version on a screen / Look first, with focus on Look first (`put-on-screen-newer-loaded.png`).
2. **New dialog in the editor** when the design was edited while the playlist was being created: Save and continue / Keep editing.
3. **New dialog in the gallery**: "This design was changed somewhere else", Show the current version / Not now (`gallery-put-on-screen-changed.png`). Publishing then happens from the preview.
4. A failed "Put on a screen" now shows only its own dialog. It was also raising the global error toast; I believe that showed twice, but I did not check that against master.

## Checks run (this container)
- `pnpm --filter web exec tsc --noEmit`: clean, after building `@cms/api-types`, `@cms/scoreboard-cts` and `@cms/signage-design`; unbuilt, `@cms/scoreboard-cts` fails unrelated files.
- Web Jest, whole suite: **882 suites, 13,247 tests; 4 suites / 1 test failed** in a run that shared memory with the API suite and was OOM-killed in part. Those 4 suites re-run alone: **18/18 suites, 161/161 tests pass**. Builder folder after the last change: **142 suites, 1,562 tests pass**. New unit test `put-on-screen-from-editor.test.ts`: 7/7.
- API Jest, whole suite: **712 of 719 suites run, 7 skipped; 109 tests skipped; 3 suites / 13 tests failed** under the same memory pressure. Re-run alone, two pass. `assets/assets-accept-containers.controller.spec.ts` fails 12 tests on **master too** (`ffmpeg-failed`, this container's ffmpeg), so it is unrelated.
- Playwright, both engines (sandbox config, dev server):
  - This spec plus `templates-delete-in-use`: **19/19** each.
  - `builder-conflict-flows`, `builder-canvas-text-unsaved`, `builder-atomic-save`, `builder-save-integrity`, `builder-recovery-safety`, `homebuilder-image-controls`, `playlists-gallery-v2`, `corporate-playlist-wizard`: **35/35** each.
  - After the final `BuilderShell` move, this spec plus `templates-delete-in-use` plus `builder-conflict-flows`: **21/21** each.
- `node apps/api/tools/check-tenant-isolation.cjs`: OK, 0 unscoped.
- `node apps/web/tools/check-i18n-parity.cjs`: OK, 9,084 keys.
- `node apps/web/tools/check-mobile-perf.cjs`: clean.
- eslint: no new errors in the changed files (BuilderShell 47 = master); one warning on the existing `window.location.href`.
- No rulebook file touched.
- The Next dev overlay showed "2 Issues" / "3 Issues" during the editor runs; I did not read them. Unverified whether any come from this change; the expected 409 network response is one likely source.
