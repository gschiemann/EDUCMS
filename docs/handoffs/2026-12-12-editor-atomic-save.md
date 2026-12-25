# Editor Save: one atomic, commit-guarded revision (2026-12-12)

Branch `claude/editor-atomic-save`, merged with `origin/master` (f234cadbb, then 9489426e3) and with `lead/train-466`. Builder agent, Claude Code. Not pushed; the Lead reviews, pushes and merges.

## Situation

The owner reported four bugs in the template editor's Save:

1. **A second editor could silently undo the first.** If a second editor opened the template while the first editor's save was half-way through, the second editor's save could undo the first editor's change.
2. **A half-failed save hid a valid draft.** When a save half-failed, the editor's still-valid draft was hidden (offered as "diverged").
3. **"Try again" reported a competing editor that did not exist.** After that half-failure, the retry blamed another editor.
4. **Clearing the description did not save.**

## Cause

- **Two requests, and only one advanced the revision.** Save was two requests: `PUT /templates/:id` (settings), then `PUT /templates/:id/zones` (layout). The layout write replaced every zone row but did not advance `Template.updatedAt`, which is the revision.
- **The revision check came too early.** It was a read-then-compare in `assertNotStale`, not a check at commit.

Effects:

- **Bug 1.** An editor who opened between the two requests held a baseline that still matched, and their save overwrote the first editor's layout.
- **Bugs 2 and 3.** A save whose settings write landed and whose layout write failed had moved the revision with this session's own write. The draft and the retry then compared against that revision.
- **Bug 4.** The client sent `description: undefined` when the field was cleared, so the server kept the old value.

## Fix

### Server (`apps/api/src/templates/templates.controller.ts`)

**New `PUT /templates/:id/document`**
- Accepts settings and layout in one body (`TemplateDocumentSchema` in `packages/api-types`).
- Writes them in one batch `$transaction`. The first operation is the template row, filtered on `{ id, tenantId, updatedAt: <read> }` when the request is guarded: a compare-and-swap at commit. It also sets the next revision explicitly.
- If the filter matches nothing (P2025), the whole batch rolls back and the client gets 409 `TEMPLATE_STALE` carrying the real current revision.
- Each save writes exactly one audit row and one version row.
- The early `assertNotStale` stays, so a stale save is refused before validation.

**Legacy routes now advance the revision and are guarded at commit**
- `PUT /:id` (settings).
- `PUT /:id/zones` (layout). This one used to leave the revision alone.

**Other design writers**
- `restoreVersion`: master's `planVersionRestore` path, unchanged in behaviour. Its first write is now the same revision compare-and-swap.
- `deleteScene` (new in this merge):
  - It reads the revision and accepts `?expectedUpdatedAt=` (refused early if stale).
  - Its interactive transaction starts with the revision compare-and-swap, which also advances the revision.
  - It returns `{ ok, updatedAt }`.
  - As a result, an editor still holding the old revision gets `TEMPLATE_STALE` on its next Save. It never silently re-creates zones on a page that is gone.

**`snapshotVersion` remains the single writer of `meta.pages`.** Master's version reads the pages inside its own transaction. The document save and the legacy layout save both call it. `versionMeta` also carries the pages when the row was read with them; restore only compares that copy and never writes it.

### Client

- **`BuilderShell.handleSave` makes one request** (`useSaveTemplateDocument`).
  - It sends `description: ''` when the field is cleared.
- **Deploy-skew fallback.** A 404 or 405 whose code is not `TEMPLATE_NOT_FOUND` marks the route missing for the session and falls back to the two-request path:
  - the zones write is guarded with the settings response's `updatedAt`;
  - this session's own draft is re-stamped to that revision (`restampSessionDraft`).
- **Page delete (`usePages`) sends the revision it holds.**
  - Page delete was already refused while the editor is dirty (master).
  - On success it adopts the returned revision, so the deleting editor's own next Save is not refused.
  - On `TEMPLATE_STALE` it shows the new `builderPages.deleteStale` string (en, es and zh).
- **Merge with master's version-restore change.** `handleRestoreVersion` keeps master's `TEMPLATE_VERSION_PAGES_MISSING` → restore-as-copy branch. It reports failures through this branch's `restoreError` state.

## Design writers and the revision

| Writer | Advances the revision | Guarded at commit | Note |
|---|---|---|---|
| `PUT /:id/document` | yes | yes (when guarded) | new |
| `PUT /:id` settings | yes | yes | |
| `PUT /:id/zones` layout | yes (new) | yes | |
| `POST /:id/versions/:v/restore` | yes | yes | master's page-aware plan |
| `DELETE /:id/scenes/:s` | yes (new) | yes, when the builder sends `expectedUpdatedAt` (it does) | an older client is not guarded but still advances the revision |
| `POST /:id/versions/:v/restore-copy` | n/a | n/a | creates a new template; the original and its revision are untouched (tested) |
| `POST import`, create, duplicate, from-preset, designer | n/a | n/a | new rows only |
| `POST /:id/scenes` (create page), `PATCH /:id/scenes/:s` (rename, order, start page) | no | no | see below |
| branding apply-to-templates | only when the background or kit changes | no | another module; reported, not changed |
| `regenerateImage` | yes (`@updatedAt`) | no | gallery, not the builder |

Why create, rename, order and start page are not guarded:

- **They never touch zones,** and a Save never writes pages. A stale Save after one of them therefore loses nothing.
- **Bumping would cause self-conflicts.** The builder calls them without adopting a revision, so a bump would make the editor's own next Save self-409.
- **Follow-up, if wanted:** return the new revision from them the way `deleteScene` now does.

## Evidence

### Red before the fix

- **API real-database spec:** 17 failed, 3 passed.
  - Bug 1 (legacy): the promise resolved instead of being rejected.
  - Layout write: the revision did not advance.
  - Concurrent settings writes: both landed.
- **Web Jest:** 8 failed, 1 passed.
  - Bug 4: received `undefined`.
  - Bug 3: the conflict was shown.
  - Bug 2: standing was `'diverged'`.
- **Browser spec against the old web code, Chromium:** 6 failed, 1 passed.
- **New page-delete tests with the `deleteScene` revision write removed:** 4 failed, 3 passed.
  - "a stale editor saving after another session deleted a page" failed: the revision did not advance.
  - The stale-delete test resolved instead of being refused.
  - The race test: both requests landed.
  - The older-client test failed: no advance.

## Checks (on the branch merged with master 9489426e3 and lead/train-466)

| Check | Result |
|---|---|
| `template-document-save.postgres` (real Postgres) | 27/27 |
| `template-pages-integrity.postgres` (real Postgres) | 10/10 |
| `template-copy-idempotency.postgres` (real Postgres) | 7/7 |
| API Jest `src/templates` | 47 suites passed, 3 skipped (the opt-in database suites); 493 tests passed, 44 skipped |
| Tenant isolation scan | OK: 0 unscoped, 136 ten-ok, 0 grandfathered |
| `pnpm --filter api build` | exit 0 |
| Web `tsc --noEmit` | exit 0 |
| Web Jest: template-builder, hooks, templates pages | 155 suites, 1483 tests, all passed |
| i18n parity | OK, 9004 keys |
| Browser: `builder-atomic-save` + `builder-pages-integrity`, Chromium | 11/11 |
| Browser: same two specs, WebKit | 11/11 |
| Neighbour builder specs (8 files), WebKit, before the last two merges | 98/98 |
| Neighbour builder specs (8 files), Chromium, on the final merge | 108/109 on the first run. The one failure was `touch-template-from-scratch` "deleting a page deletes its widgets…": it asserted the exact DELETE query, which now also carries `expectedUpdatedAt`. The assertion was updated to that full query, and the case passed alone in Chromium (2/2 page-delete cases) and WebKit (2/2) |
| `next build` (under flock) + `check-bundle-budget.cjs` | build exit 0; 2223 chunks, 20.32 MB total, largest 0.76 MB, largest gzipped 175 KB: within the ceiling. Baseline not touched |

## What the server does with a zone whose page is gone

- **A guarded save** (`/document` or the legacy layout write carrying `expectedUpdatedAt`) from an editor that loaded before the page was deleted gets **409 `TEMPLATE_STALE`**. The early check refuses it before validation, and the compare-and-swap at commit refuses it if the delete lands in between. Nothing is written.
- **An unguarded save** (Overwrite, or a client that sends no revision) naming a page id that is not on this template gets **400 `TEMPLATE_ZONE_SCENE_MISMATCH`** from the page-id check before any write. Nothing is written.
- **The window between that check and the commit** (an unguarded save racing a page delete): the zone insert fails the page foreign key and the whole batch rolls back. Since 2026-12-13 that answers the same **400 `TEMPLATE_ZONE_SCENE_MISMATCH`** (it used to be a 500). Real-database spec: "an unguarded save racing a page delete…".

## Behaviour a client can observe differently

- `PUT /templates/:id/zones` now advances `updatedAt`, and it is refused at commit (409 `TEMPLATE_STALE`) when its guard no longer matches. Before, it was refused only by the early check.
- `PUT /templates/:id` is refused at commit in the same way, and the 409 body's `serverUpdatedAt` is the current revision.
- New route `PUT /templates/:id/document`: same roles as `PUT /:id` (CONTRIBUTOR included). It writes one audit row with `via: 'document'` and one version row.
- The legacy layout write's audit row now carries `via: 'replace-zones'`.
- `DELETE /templates/:id/scenes/:sceneId` advances `updatedAt`, accepts `?expectedUpdatedAt=` (409 `TEMPLATE_STALE` when it is old), and returns `{ ok: true, updatedAt }` instead of `{ ok: true }`.
- `POST /templates/:id/versions/:v/restore` is refused at commit, not only by the early check.
- `description: ''` clears the description; an omitted description is kept, as before.

## 2026-12-13: edits made while a copy is being saved (owner-reported bug)

**Report:** "Edits made while a copy is being saved (starter template or Save as copy) are missing from the copy."

**Reproduced.**
- **Jest** (`__tests__/save-as-copy-in-flight-edits.test.tsx`, the real BuilderShell and store, with deferred create and design writes): 6 failed, 1 passed (the no-edit control).
  - An edit made during the create: the copy got the old text ("Friday", not "Saturday").
  - An edit made during the design write: the copy got the old text, and the copy opened anyway.
  - A description changed meanwhile: not sent.
  - A starter template's "Save to my templates": the copy got the old text.
  - The newer edits' write fails: the copy opened anyway.
  - An edit made while the copy was opening: wiped when the copy opened.
- **Browser** (`tests/e2e/builder-copy-in-flight-edits.spec.ts`, the copy's create or design write held open, a widget nudged, then released), Chromium against the old code: 3 failed. Each time the copy held x = 10, not the nudged 15.

**Cause.** `handleSaveAs` took ONE snapshot of the editor when the copy started and wrote it through create, pages, settings and layout. It then opened the copy, whose builder re-initialises from the server. Anything typed meanwhile was never sent, and was wiped when the copy opened.

**Fix** (`BuilderShell.tsx`, client only):
- **The copy's design is written from the editor's state as it is at that moment, not at the start.** Settings and layout go in one request (`PUT /templates/:copy/document`). An older API gets the old two requests.
- **The design is written again while edits keep landing during the write.** Each write records the edit revision at its start, the same `editRev` pattern `handleSave` uses, for up to 5 writes.
- **The copy opens only once it holds what is on screen.** If a write fails, the copy is not opened: the error bar shows, the edits stay in the editor (dirty), and "Try again" continues the same copy.
- **An edit that lands after the last write, while the route is switching, is carried onto the copy.** It is taken from the store before the copy's `init()` and put back with `replaceDocument`, re-pointed at the copy's pages. The copy is then dirty, Undo returns to the copy as saved, the autosave keeps the edit as this session's draft under the copy's id, and the next Save writes it, guarded by the copy's revision.
- **The copy is never shown as saved while it is missing edits.**
- **Unchanged:** the half-made-copy clean-up (a page the copy did not get removes the copy) and the held idempotency key.

**Green.**
- New Jest file: 7/7.
- Browser spec: Chromium 3/3, WebKit 3/3.

**Two existing tests were updated** because the copy's settings now ride its one design write instead of a separate settings PUT. Each assertion moved to the design write and checks the same fields or more:
- `save-as-copy-pages.test.tsx` "keeps touch mode and its idle reset";
- `builder-save-integrity.spec.ts` "Ctrl+S on a starter template".

**Checks** (on the branch merged with `lead/batch-3` at 1284a4410):
- **Real database:** `template-document-save.postgres` 28/28 (adds the save racing a page delete), `template-pages-integrity.postgres` 10/10, `template-copy-idempotency.postgres` 7/7.
- **API Jest `src/templates`:** 47 suites passed, 3 skipped; 495 tests passed, 45 skipped.
- **API build:** exit 0.
- **Tenant isolation:** OK.
- **Web `tsc --noEmit`:** exit 0.
- **Web Jest (template-builder, hooks, templates pages):** 163 suites, 1645 tests, 1644 passed. The one failure is `carousel-photos.test.tsx` "a board saved by the old bar…" (expected `cover`, received `contain`). It comes from the merged batch, not from this change.
- **Browser** (`builder-copy-in-flight-edits`, `builder-save-integrity`, `builder-atomic-save`, `builder-recovery-safety`, `builder-pages-integrity`): Chromium 23/23, WebKit 23/23.
- **Bundle** (`next build` under flock): within the ceiling. Total 21,243,431 bytes (room 77,569); largest gzipped 194,656 (room 17,151).

**Limits.**
- **A page added to the source while the copy is saving is not copied.** The copy's pages are made from the pages at the start, so a widget on that new page lands on the copy as shared.
- **The source template's own session draft is left as it was.** Edits made in flight are still unsaved work on the source.
- **The copy still takes several requests** (create, pages, design). Only the design step is atomic.

## Not verified

- **No real two-person session against the staging database has been run.**
- **A lost response can make the editor conflict with itself.** `apiFetch` retries a mutation on a pure network failure. If the document PUT committed and its response was lost, the retry gets 409 against the editor's own save. The conflict bar appears and Overwrite resolves it. The proper fix is an idempotency key on the save.
- **Not added: an API-key "REFUSED" row for `/document` in the auth spec.** The API-key alert-config guard covers it by pattern (`/api/v1/templates/:id/*`), but no auth-spec row asserts that. Auth code was out of scope.
- **Skew between an older client and this API.** A page deleted from an older web build advances the revision without that client adopting it. Its next Save shows the conflict bar instead of landing.

## Rollback

Revert the PR. There is no schema change and no migration. The older client keeps working against the new API because both legacy routes remain.
