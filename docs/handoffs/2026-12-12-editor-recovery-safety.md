# 2026-12-12 — Template editor: four ways it lost work, closed

Branch `claude/editor-recovery-safety` (Claude Fable 5.2, Claude Code), cut from `origin/master` with
`origin/claude/builder-text-fixes` and `origin/claude/builder-pages-layers` merged in first (so it does
not conflict with them). Not pushed; the Lead reviews and merges. Owner-reported bugs B16, B17, B18, B21.

**Touches the API: yes** — `POST /templates` and `POST /templates/:id/duplicate` accept an optional
`idempotencyKey`. **No schema change, no migration, no new environment variable.** The save path's
semantics (`PUT /templates/:id`, `PUT /templates/:id/zones`, the stale-write guard) are unchanged.
Treat the API part as consequential for review (different vendor).

This is the smallest change that fixes the four bugs while moving toward the plan in
`2026-12-12-editor-world-class-plan.md`: it adds the first "replace the whole document as one undoable
step" entry point on the store (toward R1's `commit`), and gives a draft the base revision R7 needs. It
does **not** do R5 (the atomic document save) — "Save as copy" is still the client-side sequence; it is
now resumable and idempotent instead.

## What was wrong, and what changed

### B16 — a version restore silently destroyed unsaved edits (Critical)

*Cause.* `handleRestoreVersion` sent the restore with no check of `isDirty`, then called `init()` — which
resets the undo history — and `clearDraft()`. Unsaved text was gone from the canvas, from undo and from
local storage in one click.

*Fix* (`BuilderShell.tsx` `handleRestoreVersion`, `useBuilderStore.ts` `replaceDocument`):

- With unsaved edits, Restore asks first: **Save, then restore** · **Restore and keep a copy** · **Keep editing**.
  "Save, then restore" restores only if the save landed.
- Before the request, the dirty state is written to this device as a *kept copy* (its own storage key,
  never cleared by a save; it goes when restored, discarded, or after 14 days). It is offered back in the
  recovery bar immediately after the restore.
- The restore is applied with `replaceDocument` — one undo step. Ctrl+Z returns exactly what was on the
  canvas, unsaved text included.
- A **failed** restore changes nothing (canvas, dirty flag, draft) and says so in the history panel
  (`restore-error`); it used to set an error nobody rendered. A **conflicting** restore (409) changes
  nothing and raises the existing conflict bar; "Overwrite" retries without asking a second time.
- Found on the way, in both engines: the history panel sat on top of the conflict bar's "Overwrite"
  button, so a blocked restore could not be overwritten at all. The panel now closes when the conflict
  bar appears.

### B17 — draft recovery overwrote newer work, with no Undo (Critical)

*Cause.* The draft carried only a wall-clock `savedAt`, compared with the server's `updatedAt`; applying
it wrote the store directly and set `past: []`. Work typed after the editor reopened was replaced with
no way back. An offer left on screen kept working after a newer Save. And the reopened editor wrote its
new draft over the very draft it was offering.

*Fix* (`draft-sessions.ts`, `BuilderShell.tsx`):

- A draft records the saved copy it was based on (`baseUpdatedAt`). Same base as the loaded copy → plain
  unsaved work. Different base → *diverged*: still offered, but the bar says the saved copy changed after
  it and that restoring replaces that copy on the next save. Both ages are shown. A device clock behind
  the server's can no longer make unsaved work vanish.
- Restore is `replaceDocument` — one undo step; the replaced state (the saved copy, or newer work) comes
  back with Ctrl+Z. If the design changed since the offer appeared, Restore asks first.
- Restore re-reads the draft from storage; an offer whose draft is gone restores nothing.
- A Save withdraws open offers and marks those drafts passed over (not offered again, not deleted — they
  age out).
- Each editor mount is its own writing session with its own key, so new work never overwrites an offered
  draft.

### B18 — a save in one tab erased another tab's draft (Critical)

*Cause.* One storage key per template (`educms_builder_draft_<id>`), shared by every tab; every
successful save called `clearDraft(template.id)`.

*Fix.* Keys are `educms_builder_draft_<templateId>::<sessionId>` (`::kept-<ms>` for kept copies; the old
key is still read). A save clears its own session's draft only. On open: drafts of sessions that are
still open in another tab are not offered (they belong to that tab); the rest are listed newest first,
three at most, with the count of older ones. Drafts older than 14 days, unreadable entries and more than
six per template are pruned on open.

Tabs find each other over a `BroadcastChannel` (no network, no polling; one 400 ms one-shot when a tab
returns to the foreground, to forget tabs that crashed). Each tab shows "This template is also open in
another tab…", and "…was just saved in another tab" after the other one saves. Where `BroadcastChannel`
is missing the notice is simply absent, other sessions' drafts are offered with their age, and the
server's stale-write guard still protects the saved copy.

### B21 — retrying a failed copy made a second template (High)

*Cause.* "Try again" re-ran the whole "Save as copy" from `POST /templates`; the first attempt's
template stayed behind, half-written (in the reported case: without the lock, which only the later zone
write carries). `apiFetch` also retries a mutation on a network error by itself, so a lost response had
the same effect with no click at all. The gallery's Duplicate had no protection either.

*Fix.*

- **API** (`apps/api/src/templates/copy-idempotency.ts`, `templates.controller.ts`): with an
  `idempotencyKey` (16–128 url-safe characters) the copy's primary key is derived from
  sha-256(tenant, user, operation, key). A repeated key finds that row — the read constrains `tenantId` —
  and returns it; two requests racing on one key collide on the primary key and the loser returns the
  winner's row; a copy deleted since is made again. No key → exactly the old behaviour. A malformed key
  is a 400 (`TEMPLATE_IDEMPOTENCY_KEY_INVALID`), never silently ignored. A replay writes no second
  `TEMPLATE_CREATED` audit row (nothing was created). The key travels in the JSON body, not a header:
  the API's CORS `allowedHeaders` does not list `Idempotency-Key`, and a body field needs no change there.
- **Editor** (`BuilderShell.tsx` `handleSaveAs`): one operation per user action — one key, and the id of
  the template the first attempt made. "Try again", or asking for the same copy again after dismissing
  the error, continues that copy: it is not created twice, a page the first attempt made is reused
  (`pages.ts` `copyPagesToTemplate`, matched by name), and the zone write (locks, page links, content)
  runs again on the same template. Nothing is rolled back by deleting; the only delete is the existing
  one for a copy that could not get its pages. This part works against an API that predates the key.
- **Gallery** (`use-api.ts` `useDuplicateTemplate`, `lib/copy-idempotency.ts`): a key per pending
  duplicate, reused until it succeeds (or ten minutes pass). Bulk duplicate drops each template from the
  selection as its copy lands, so re-running after a failure copies only the rest.
- **One message.** A failed save showed three: the global error toast, the "Save failed" chip
  (`role="alert"`) and the save-error bar. The editor's save mutations now opt out of the toast, and the
  chip stays quiet while the bar is up.

## Tests

Written first and run against the unfixed code: `editor-recovery-safety.test.tsx` 22 of 24 failed (the
two that passed are the guards for behaviour already on master); the API spec 6 of 12 failed.

| Where | What | Result |
|---|---|---|
| `apps/web/src/components/template-builder/__tests__/editor-recovery-safety.test.tsx` | The reported steps for B16 (successful, failed, conflicting restores), B17, B18, B21, plus the "Saved → unsaved on the next edit" guard | 25 pass |
| `…/__tests__/draft-sessions.test.ts` | Session keys, standing, offers, kept copies, pruning, tab presence | 19 pass |
| `apps/web/src/lib/__tests__/copy-idempotency.test.ts` | Client key ring | 4 pass |
| `apps/api/src/templates/template-copy-idempotency.spec.ts` | Replay, race, tenant/user scope, deleted copy, malformed key, no-key behaviour | 12 pass |
| `apps/web/tests/e2e/builder-recovery-safety.spec.ts` | Six browser flows incl. two tabs in one context | 6 pass in **WebKit**, 6 in Chromium |
| Neighbouring specs: `builder-save-integrity`, `builder-pages-layers`, `builder-text-fixes`, `builder-canvas-selection` | Regression | 17 pass in WebKit |
| `apps/web` jest, whole suite (`--maxWorkers=2`) | | 840 of 841 suites; the one failure was a worker killed for memory (`mp4-inspect.test.ts`), which passes alone. Run before the last two edits; `template-builder`, `ui`, `hooks`, `lib` and the templates page re-run after: all pass |
| `apps/api` jest `src/templates` | | 46 suites, 475 tests pass |
| `tsc` (web), i18n parity (en/es/zh, 8,991 keys), tenant-isolation scan, request budget, mobile-perf guard, rulebook, schema-has-migration | | all OK |

The browser specs ran against a dev server with the API mocked (`playwright.sandbox.config.ts`), not the
prebuilt server CI uses.

## Unverified

- ~~Against a real database~~ — **done in review, see "Review" below.**
- **Real Safari / an iPad**, and a browser without `BroadcastChannel` (the fallback is unit-tested only).
- **Deploy order.** Web and API deploy separately. New web + old API: the key is ignored (the create
  schema is `passthrough`), so a *lost create response* can still duplicate until the API is out; the
  reported zone-write failure is fixed by the editor alone. New API + old web: no key, unchanged.
- Not on `master`, CI not run, nothing deployed.

## Known limits (deliberate, for R5/R7)

- "Save as copy" is still several requests. A copy abandoned half-way (the operator closes the tab after
  a failure, or retries under a different name) stays as an incomplete template. The atomic document
  save (R5/R6) is the real end of that.
- Drafts hold zones and settings, not pages (pages are saved the moment they change). A draft zone whose
  page has since been deleted is restored as shared.
- A draft written before this change has no base; it keeps the old rule (offered only if newer than the
  saved copy).
- Storage is this browser's `localStorage`: a draft does not follow the operator to another device.
- The other-tab notice covers tabs of one browser profile, not another person or device; that is what
  the 409 conflict bar is for.

## New strings

`builderRecovery.*` (21 keys) in `en.json`, `es.json`, `zh.json`. The older bars' English-only strings
("Someone saved this template…", the history panel) were left as they were.


## Review (2026-12-12, the Lead, before merge)

Read every product line of the change; merged `origin/master` (the dialog/Escape change) in cleanly.

- **Real PostgreSQL, the part that was unproven.** New `apps/api/src/templates/template-copy-idempotency.postgres.spec.ts`
  runs the real controller against a real primary key (PostgreSQL 16, a local scratch cluster, schema by
  `prisma db push`): the same key twice; **five requests at once** on one key, for `POST /templates` and for
  `POST /templates/:id/duplicate` of a two-page touch board; the key scoped to user and tenant; a deleted
  copy made again under the same id; no key = a new template each time. One template, its zones once, both
  pages, page links pointing at the copy's pages, one `TEMPLATE_CREATED` audit row. 7 of 7, four runs.
  It follows the repository's existing pattern for real-database specs: it runs only when
  `TEMPLATE_COPY_TEST_DATABASE_URL` names a local database and is skipped everywhere else, CI included.
  Both copy writes are a single nested `create`, so the request that loses the race waits for the winner's
  transaction and reads a whole copy, never a partial one.
- **One defect found and fixed.** `createTabPresence().ping()` swapped the channel's handler for the length
  of a roll-call. A second ping inside that window (the tab coming forward twice in a row) had its listener
  removed when the first finished, and then forgot a tab that was open — the "also open in another tab"
  notice would drop. Now one roll-call at a time. `draft-sessions.test.ts` gained the case; it failed before
  the fix (1 of 20) and passes after.
- **Re-run after the merge:** web `tsc` clean; `template-builder` + hooks + templates page + key ring jest
  147 suites / 1,383 tests (one unrelated AI-dialog test timed out under load in the combined run and
  passed 19 of 19 alone); `apps/api` `src/templates` 46 suites / 475 tests; tenant-isolation scan and
  translation parity OK. Browser flows on a dev server with the API mocked: the six recovery flows pass in
  Chromium; in WebKit they pass together with `builder-save-integrity` and `builder-overlay-shortcuts`
  (13 flows) — "a failed restore and a blocked restore change nothing" timed out once on a click in the
  first WebKit run and then passed 9 times out of 9 (alone seven times, and the whole file twice: 12 of 12). Not explained;
  the machine was under memory pressure from other work. Watch that spec in CI.
- **Noted, not changed.** On open, a draft that another OPEN tab is still writing can be offered for the
  few milliseconds before that tab answers the roll-call, then is withdrawn. When storage is full the
  oldest draft on the device is evicted, and that can be a kept copy. Both are small; neither loses the
  work on screen.
- **Still owed:** a different vendor's review of the API part, real Safari / an iPad.
