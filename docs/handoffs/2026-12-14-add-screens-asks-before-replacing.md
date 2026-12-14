# Add screens asks before it replaces — 2026-12-14

Branch `claude/add-screens-asks-before-replacing`. Web only. No schema, migration, CI workflow, dependency, baseline or API change. The emergency path, the player and `apps/player` are untouched.

**Merge order.** The client now sends `confirmedDisplacedScheduleIds` on every replacing `POST /schedules` and handles the 409 `SCHEDULE_DISPLACEMENT_UNCONFIRMED` answer. Today's API accepts the field and ignores it (`ScheduleCreateSchema` is `.passthrough()`, `packages/api-types/src/index.ts`), so this branch is safe on its own. The server half (branch `claude/schedule-replace-is-one-transaction`) is what makes the field binding. My browser tests mock that server contract; they were not run against the real server half, which was not pushed when I worked.

## The rule behind all five items

A list that has not loaded, or failed to load, is not an empty list. `apps/web/src/components/playlists/v1/replacingRules.ts` makes that a type: `Known<T>` is `loading | failed(retry) | ready(data)`, and `knownFromQuery` treats a query that failed as `failed` **even while it still holds data from an earlier success**. The conflict check reads only `ready` lists. While any input is unknown, nothing that can replace is sent.

The same module holds the other shared pieces:
- `campaignWindowChoice`: the window new screens get.
- `predictDisplaced`: the server's displacement rule, mirrored, so the confirmed list covers it.
- `displacementRefusal` / `conflictsFromRefusal`: reading the server's 409.
- `sendReplacingRules`: one request per target, a re-ask on 409 with the server's own list, nothing ever sent twice.

`confirmReplacement.ts` is the one "check, ask, collect ids" step that every door uses.

The backstop is in `useCreateSchedule` (`apps/web/src/hooks/use-api.ts`). It refuses, before the network, any replacing create that lacks `confirmedDisplacedScheduleIds`. "Replacing" means not `mode: 'append'` and not a draft (`isActive: false`). The refusal is error code `DISPLACEMENT_NOT_CHECKED`.

## Item by item

The reproduction for every item is `apps/web/tests/e2e/add-screens-dialog.spec.ts`. It drives the real playlist workspace route with every API call mocked. A held request is released by the test itself, and absence is checked after two animation frames, never after a delay.

Red was run on the unchanged product code: my one source edit was stashed, and the dev server served `master`'s files.
- Chromium: 12 failed, 1 passed. The one that passes ("a successful add leaves nothing picked") already held on `master`.
- WebKit: 12 failed, 1 passed, same reasons.

Green on this branch: **13 passed in Chromium, 13 passed in WebKit.**

### 1. A replacement went out while the schedules were unknown
- **Root cause.** `page.tsx` passed `schedulesQuery.data ?? []` (and the same for playlists, screens and groups). The dialog skipped the check entirely when `playlists`/`allSchedules` were omitted, and found nothing in an empty list. So it posted `mode: 'replace'` in silence.
- **What changed.**
  - `AddScreensDialog` takes `Known` lists. It derives the screens it already plays on, and its own window, from the known schedules.
  - It shows "Checking what these screens play now…" or "We couldn't check… nothing will be sent" with **Retry**, and the submit is disabled. A forced click is proved inert.
  - Every rule carries `confirmedDisplacedScheduleIds`: the conflicts shown plus `predictDisplaced`.
  - On a 409 the dialog asks again with the server's list and resends only on yes.
  - Files: `PlaylistDialogs.tsx`, `[playlistId]/page.tsx`, `replacingRules.ts`, `confirmReplacement.ts`, `use-api.ts`.
- **Red (Chromium).** `Error: a replacing rule went out while the schedules were still loading`, Received one body with `mode: "replace"`. The 409 case: `confirmedDisplacedScheduleIds` Received `undefined`. The failed case: no Retry.
- **Green.** All three cases pass in both engines. A 503 is retried by the API client itself (502/503/504, `api-client.ts`), so the dialog stays on "checking" and still sends nothing. The spec uses a 500 to reach Retry promptly.

### 2. Cancel kept a selection the operator could not see
- **Root cause.** The dialog stays mounted while closed (`return null` after its hooks), so search text and picks survived. Escape did nothing.
- **What changed.**
  - All dialog state now lives in `AddScreensBody`, mounted only while open, so every way out clears it: Cancel, the X, Escape, the backdrop, "Skip", and a successful add.
  - The shared `Shell` gains Escape, moves focus into the panel, and returns focus to the opener on close.
  - The selection is listed by name under the picker ("Selected (2)", "Includes screens your search is hiding"), each row with its own remove button.
- **Red (Chromium and WebKit).** After Cancel, the X or the backdrop, the reopened search still read `"Lobby"`. Escape did not close the dialog. The "selected" list did not exist.
- **Green.** Four exit cases, plus the hidden-row case, plus the successful-add case, in both engines. Focus returns to "Add screens" in each exit case.

### 3. A screen added to a campaign started now and never ended
- **Root cause.** `submit` used `startTime: new Date()`, and `inheritedWindow` copied only days and hours. When rules disagreed it silently returned `{}`, meaning always on.
- **What changed.**
  - `campaignWindowChoice` replaces `inheritedWindow`.
  - When every rule of this playlist agrees, the whole window is carried: start date, end date, days and hours. A start still ahead stays ahead; a start already past means "from now".
  - When rules disagree, or the one window has already ended, the dialog shows a radio group: each live window, plus "All the time, from now". Nothing is pre-selected, and submit waits for a choice.
  - The dialog shows dates, days, hours and a time-zone line before submit.
- **Red.** The window panel did not exist, and no radiogroup existed.
- **Green.** Both engines. The sent body has the future `startTime`, the `endTime`, the days and the hours.

### 4. Partial success lied
- **Root cause.** `Promise.all`: one rejection threw away the others' results. The picks stayed, and the counts were computed from the wrong set ("2 of 1").
- **What changed.**
  - Each target shows its own result: Added / Sending… / Not added: reason / Not added, you chose not to replace.
  - The button becomes "Retry N screens" and sends only what is not added. An added target is never posted again.
  - Counts are counted from the targets.
  - The final result is announced from an `aria-live` region outside the dialog, so it is heard after the dialog closes.
- **Red.** No per-target status existed.
- **Green.** Both engines: Lobby added, Office "Not added: Database busy", "Retry 1 screen", the retry posts only `s4`, and Lobby is posted exactly once.

### 5. Cancel closed the dialog while the add was still being sent
- **What changed.** While asking or sending, the `Shell` is `busy`: Cancel, the X and the backdrop are disabled, and Escape is ignored. The footer's `aria-live` status says "Adding 1 screen… This stays open until the screens answer."
- **Red.** No pending text existed, and Cancel stayed enabled.
- **Green.** Both engines.

## Standing test against new callers

`apps/web/src/hooks/__tests__/replacing-rule-callers.test.tsx` (7 tests):
- It proves the real hook refuses an unconfirmed replacing create before `apiFetch` is called, including a body with no `mode`, since the server defaults to replace.
- It proves `[]` is accepted as an answer, and that drafts and appends need no list.
- It scans `apps/web/src` for every file that calls `useCreateSchedule(`. Each one must be listed with its proof and must send `confirmedDisplacedScheduleIds`.
- No raw `POST /schedules` may exist outside the hook.

**Negative control.** With `master`'s `use-api.ts` in place, the two guard tests fail (2 failed, 5 passed).

## Siblings

| Surface | Unloaded read as empty | Selection survives cancel | Carries the window | Partial failure honest | Closable mid-request |
|---|---|---|---|---|---|
| Add screens (workspace) | **Fixed**: e2e spec, `PlaylistDialogs.test.tsx` "while any list is still loading, or failed" | **Fixed**: e2e, four exits | **Fixed**: e2e | **Fixed**: e2e | **Fixed**: e2e |
| New-playlist wizard, screen step (`PlaylistCreateWizard.tsx`, mounted by `playlists/page.tsx`) | **Fixed.** `playlists`/`allSchedules` are now required `Known` props; unknown means an alert, a retry, and nothing created (`PlaylistCreateWizard.conflict.test.tsx` "while the schedules are unknown nothing is published"). | Not affected: the wizard resets every pick when it opens (`useEffect` "Reset state whenever the modal opens", `setSelectedScreenIds(new Set())`). | Not affected: the operator picks the window on its own step before Create. | **Fixed.** Per-target outcome; the "Playlist saved, publishing failed" alert names each screen not added and why. Nothing is resent; the saved playlist is handed back as before. | Not affected: its close and back controls are `disabled={creating}`. |
| Publish to screens sheet (Schedule tab, `ClassicPlaylistsPage.tsx` `submitSchedule`) | **Fixed**: `confirmReplacement` refuses unknown lists; the sheet stays open with its picks. | Not affected: targets are cleared each time it opens (`setSchedTargets([])` beside both `setShowPublishModal(true)` calls). | Not affected: the operator picks the window in the sheet. | **Fixed**: `sendReplacingRules`; the alert names each target not added. | **Not changed.** It closes before sending, by an earlier operator request ("hitting publish is painfully slow…", 2026-05-05). See decisions. |
| Retry publish (a window whose copy failed) | **Fixed**: asks again from known lists, sends the ids (`schedule-card-playback-copy.test.tsx` updated). | n/a | Same rule, same window. | One rule per click; error alert as before. | n/a |
| Add schedule (`ScheduleDialog`) | **Fixed.** It asked nothing before, though a new window can stand down another playlist on those screens. It now asks from known lists and sends the ids (`PlaylistDialogs.test.tsx` "ScheduleDialog — a new window asks"). | Not affected: Edit/Add state is created per open in the parent. | Not affected: the operator sets it. | **Fixed**: "Added X of Y…" in the dialog, no silent resend. | **Fixed**: `busy` Shell. |
| Screen power switch (workspace Screens tab) | **Fixed**: switching a screen ON refuses with an alert and a retry until all four lists are known. **No automated test**: the page is too heavy for jsdom and I did not add a browser case. | n/a | n/a | n/a | n/a |
| Start / Resume a playlist (gallery card, workspace) | Not affected by displacement: `setPlaylistActive` runs no server displacement (search: `displaceCompetingActiveSchedules` is called only from `schedules.controller.ts`, `media-publication.service.ts`, `submissions.controller.ts`). | — | — | — | — |
| Classic card on/off toggle (`ClassicPlaylistsPage.tsx`, card grid) | **Not changed; unreachable.** `ClassicPlaylistsPage` is mounted only by `[playlistId]/page.tsx` with `embedPlaylistId`, and the card grid sits in the no-selected-playlist branch. The wizard mount in that branch is unreachable for the same reason; it was updated to the new props anyway. | | | | |
| Publish to locations / company publish | Not changed: the fleet endpoint is not a schedule create and runs no displacement (same search). | | | | |
| Screens page, screen groups, mobile dashboard | Not affected: no file under `app/[schoolId]/screens`, `components/screens` or `components/dashboard` uses `useCreateSchedule`, `useSetPlaylistScreenActive`, `useSetPlaylistActive` or `usePublishToFleet` (search over `src`, the only users are the seven files in this table). | | | | |

## What I did not change, and why

- **The Publish sheet's optimistic close.** It closes before sending; that was an explicit operator request. Its failures and partials are now honest in the alert, but it can still be "closed mid-request" by design. Owner's call.
- **Its edit path deletes the original rule, then creates.** If the create is refused (a 409 the operator declines, or any error), the original is already gone. This was already true before this change.
- **The Editor's submit-for-review drafts send `mode: 'ADD'`** (`handleSubmitForReview`). The API's schema allows only `append | replace`, so I expect those draft creates fail with 400 today. They are not replacing (`isActive: false`), so they are outside this change; I did not run that path. Worth a separate look.
- **`Step3Screens` (the picker shared with the wizard) still has hard-coded English.** I translated only the strings this dialog adds or touches.
- **The time zone.** The dialog states that hours follow each screen's own location time zone. It does not name the zones: screen rows here do not carry one.

## Decisions for the owner (what operators will see differently)

1. **Add screens shows a "Selected (N)" list and a "When the new screens play" panel** before you add. Screenshots: `docs/handoffs/2026-12-14-add-screens-asks-before-replacing/2-selection-and-window.png`, and `3-choose-window.png` when the playlist's schedules differ.
2. **While the schedules are still loading, or failed, Add screens says so and cannot be pressed.** Screenshot: `1-checking.png`.
3. **A partly failed add stays open with each screen's result and a "Retry N screens" button.** Screenshot: `4-partial-result.png`.
4. **Add schedule now asks the "one screen, two playlists" question** when a new window would replace another playlist on those screens. It used to replace without asking.
5. **The wizard, the Publish sheet, Add schedule and the screen switch refuse to publish while what plays there is unknown**, with a short message, instead of replacing in silence.

## Run numbers (this branch, this container)

- `pnpm --filter web exec tsc --noEmit`: exit 0.
- Whole web Jest suite: 884 suites; 882 passed and 2 failed in the full run.
  - `schedule-card-playback-copy.test.tsx` asserted the exact old retry body; it was updated for the new field.
  - `properties-focus-blur-sweep.test.tsx`'s worker was killed for memory (SIGKILL). It has nothing to do with this change.
  - Re-run of those two suites: 14 passed. Playlist tests: 507 passed.
- `node apps/web/tools/check-i18n-parity.cjs`: OK, 9114 keys.
- `node apps/web/tools/check-mobile-perf.cjs`: clean.
- Browser: run against `next dev` (`playwright.sandbox.config.ts`), with Chromium pointed at the container's pre-installed build.
  - `add-screens-dialog.spec.ts`: 26/26 (13 per engine). Again with each test repeated twice on 3 workers: 52/52.
  - With the existing playlist and schedule specs (`corporate-playlist-wizard`, `operator-followups`, `playlists-bulk-select`, `playlists-gallery-v2`, `select-all-pattern`):
    - Chromium: 34/34.
    - WebKit: 33/34. The one failure was `corporate-playlist-wizard`'s own screenshot of the Review step ("element is not stable"), before Create is pressed. Re-run alone, repeated 3×: 12/12.
- ESLint on the touched files: no new errors.
  - `PlaylistCreateWizard.tsx`: 55 → 54.
  - `ClassicPlaylistsPage.tsx`: 119 → 114.
  - The other touched files: unchanged.
  - The new files: 0.
- `node scripts/check-rulebook.cjs`: not run; no rulebook file was touched.
