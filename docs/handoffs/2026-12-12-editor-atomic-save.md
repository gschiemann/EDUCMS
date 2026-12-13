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
- **The remaining window:** an unguarded save racing a page delete between that check and its commit. The zone insert then fails the page foreign key, the whole batch rolls back (nothing written), and the client sees a 500, not a 4xx. This was not changed.

## Behaviour a client can observe differently

- `PUT /templates/:id/zones` now advances `updatedAt`, and it is refused at commit (409 `TEMPLATE_STALE`) when its guard no longer matches. Before, it was refused only by the early check.
- `PUT /templates/:id` is refused at commit in the same way, and the 409 body's `serverUpdatedAt` is the current revision.
- New route `PUT /templates/:id/document`: same roles as `PUT /:id` (CONTRIBUTOR included). It writes one audit row with `via: 'document'` and one version row.
- The legacy layout write's audit row now carries `via: 'replace-zones'`.
- `DELETE /templates/:id/scenes/:sceneId` advances `updatedAt`, accepts `?expectedUpdatedAt=` (409 `TEMPLATE_STALE` when it is old), and returns `{ ok: true, updatedAt }` instead of `{ ok: true }`.
- `POST /templates/:id/versions/:v/restore` is refused at commit, not only by the early check.
- `description: ''` clears the description; an omitted description is kept, as before.

## Not verified

- **No real two-person session against the staging database has been run.**
- **A lost response can make the editor conflict with itself.** `apiFetch` retries a mutation on a pure network failure. If the document PUT committed and its response was lost, the retry gets 409 against the editor's own save. The conflict bar appears and Overwrite resolves it. The proper fix is an idempotency key on the save.
- **Not added: an API-key "REFUSED" row for `/document` in the auth spec.** The API-key alert-config guard covers it by pattern (`/api/v1/templates/:id/*`), but no auth-spec row asserts that. Auth code was out of scope.
- **Skew between an older client and this API.** A page deleted from an older web build advances the revision without that client adopting it. Its next Save shows the conflict bar instead of landing.

## Rollback

Revert the PR. There is no schema change and no migration. The older client keeps working against the new API because both legacy routes remain.
