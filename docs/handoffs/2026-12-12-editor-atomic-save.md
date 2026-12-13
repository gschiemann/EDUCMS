# Editor Save: one atomic, commit-guarded revision (2026-12-12)

Branch `claude/editor-atomic-save`, merged with `origin/master` at f234cadbb. Builder agent, Claude Code. Not pushed; the Lead reviews, pushes and merges.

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

### Green after the merge

Counts are below, under Checks.

## Checks (after the merge with f234cadbb)

See the Lead report for the final counts of the browser runs and the bundle check; they are repeated here once known.

- **Real database** (`TEMPLATE_COPY_TEST_DATABASE_URL`, local Postgres):
  - `template-document-save.postgres` 27/27;
  - master's `template-pages-integrity.postgres`;
  - `template-copy-idempotency.postgres`.
  - The three suites together: 44/44.
- **API Jest `src/templates`:** 47 suites passed, 3 skipped. 493 tests passed, 44 skipped.
- **Tenant isolation:** OK. 0 unscoped, 136 ten-ok, 0 grandfathered.
- **`pnpm --filter api build`:** exit 0.
- **Web `tsc --noEmit`:** exit 0, no errors.
- **i18n parity:** OK, 9004 keys.

## Not verified

- **No real two-person session against the staging database has been run.**
- **A lost response can make the editor conflict with itself.** `apiFetch` retries a mutation on a pure network failure. If the document PUT committed and its response was lost, the retry gets 409 against the editor's own save. The conflict bar appears and Overwrite resolves it. The proper fix is an idempotency key on the save.
- **Not added: an API-key "REFUSED" row for `/document` in the auth spec.** The API-key alert-config guard covers it by pattern (`/api/v1/templates/:id/*`), but no auth-spec row asserts that. Auth code was out of scope.
- **Skew between an older client and this API.** A page deleted from an older web build advances the revision without that client adopting it. Its next Save shows the conflict bar instead of landing.

## Rollback

Revert the PR. There is no schema change and no migration. The older client keeps working against the new API because both legacy routes remain.
