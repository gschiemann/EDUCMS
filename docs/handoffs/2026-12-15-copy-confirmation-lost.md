# 2026-12-15 — A save whose answer is lost is read back, never resent blind

Cut from `origin/master` at `684e4eede`.
Web only: no API, schema, migration, CI workflow, baseline or emergency-path
change. The fix is commit `882852742`; this note is the commit after it.

## The defect (a defect found in review)

"Save as copy" writes the copy's design (`PUT /templates/:id/document` with
`expectedUpdatedAt`). The write commits on the server and only its answer is
lost on the way back. The editor then says the copy was "changed somewhere
else", although the copy holds exactly the operator's edit and nobody else
touched it. A template's own Save did the same thing with the conflict bar.

## Cause

- `apps/web/src/lib/api-client.ts` (master, lines 263–266 and 474–489):
  `apiFetch` resends every request, writes included, after a network failure
  (`TypeError`). It waits 1 s, 3 s and 7 s and tries up to three more times.
  The resend still names the old revision. The first send had landed, so the
  server refuses the resend as stale: 409 TEMPLATE_STALE.
- `apps/web/src/components/template-builder/BuilderShell.tsx` (master, lines
  1731–1732): the copy write turned every stale refusal into
  `CopyChangedElsewhere` (the question) without comparing designs. The plain
  Save (master, line 919) turned it into the conflict bar.
- `apps/web/src/lib/copy-operation.ts` (master, line 179): when "Try again"
  found the copy moved and holding exactly what was sent, `judgeRetry` said
  "continue". The result was a second write of the same design and an extra
  revision.

React Query retries no mutation (`providers.tsx`); `apiFetch` is the only
thing that resent the write.

## The rule

A write that names the revision it was given is never sent again blind. When
it gets no answer, the record is read back and judged before anything is
written again or the operator is asked (`apps/web/src/lib/guarded-write.ts`):

| The read shows | Verdict | What the editor does |
|---|---|---|
| still the revision the write named | not landed | sends it once more, on that revision |
| moved, and holds what was sent (compared on what the API **stores**) | landed | adopts that revision and writes nothing (Save as copy then opens the copy) |
| moved, and holds something else | changed elsewhere | asks, as before (the question, or the conflict bar) |
| no answer, or no revision | cannot tell | "We could not confirm…", with Check again (and Open the copy) and Dismiss. It never says "changed somewhere else" |

- A 409 that answers a send made after an unanswered one is judged the same
  way, because the earlier send may have landed late.
- The hooks (`apps/web/src/hooks/use-api.ts` `guardedWrite`) set `_noRetry`
  for every write that names a revision. `apiFetch` marks a network failure
  `unanswered`.
- The explicit Overwrite (no revision named) keeps the network retry.

"What the API stores" is mirrored in `copy-operation.ts` (`storedSettings`,
`storedZone`, `designMatches`):

- Text is trimmed.
- With no background field stated, the background becomes `#ffffff`.
- The idle time is clamped to 5–600 s.
- Zone defaults: `zIndex 0`, `sortOrder` = the position, an empty config is
  null, `touchAction` is null, `sceneId` is null, `locked` is false.
- Pages and page links, compared by page name.

A field that was not sent compares as null, so an unknown leans towards asking.

## Evidence

All browser runs used a production build (`NEXT_PUBLIC_API_URL=http://api.invalid/api/v1 pnpm run build`),
`E2E_PORT=3170`, one worker. None used `next dev`.

- **Red on master** (`apps/web/tests/e2e/builder-copy-retry-keeps-newer-work.spec.ts`):
  - Chromium: 4 failed, 8 passed. WebKit: 4 failed, 8 passed.
  - The four failures were the same in both engines: the copy's lost answer,
    the copy that cannot be read back, the two-page kiosk, and the plain Save's
    lost answer. Each one shows the question or the conflict bar (expected
    count 0, received 1).
  - The two "never reached the server" cases succeed on master, because a blind
    resend is correct when nothing landed. They are kept as the success-path
    guard.
- **Fixed:**
  - Chromium: 12 of 12. WebKit: 12 of 12. The six earlier tests are unchanged
    and green.
  - `--repeat-each=7` of the copy's lost answer and the plain Save's lost
    answer: Chromium 14 of 14, WebKit 14 of 14.
- **Unit tests (jest):**
  - `jest src/components/template-builder src/lib src/hooks/__tests__/use-api.guarded-write-no-blind-resend.test.tsx --silent`:
    287 of 288 suites and 4650 tests passed. One suite (`mp4-inspect`) did
    not run because the kernel killed its worker for lack of memory. Run
    alone, it passed 6 of 6. Total: 288 suites and 4656 tests, all green.
  - New: `apps/web/src/lib/__tests__/guarded-write.test.ts` and
    `apps/web/src/hooks/__tests__/use-api.guarded-write-no-blind-resend.test.tsx`.
  - Extended: `apps/web/src/lib/__tests__/copy-operation.test.ts`,
    `apps/web/src/components/template-builder/__tests__/save-as-copy-retry-keeps-newer-work.test.tsx`
    and `apps/web/src/lib/__tests__/api-client.test.ts`.
  - Two older unit expectations encoded the second write and now expect the
    new rule: copy-operation "the lost answer … landed", and BuilderShell
    "the copy is field for field what it last sent … no second write".
- **Other checks:**
  - `tsc --noEmit -p apps/web`: clean.
  - i18n parity: 9232 keys agree in en, es and zh.
  - eslint: every changed file has the same counts as on master, and the new
    files are clean.
  - The async-writers registry is green: no new store write after an await.
- **Mutation check** (each mutation was undone from git afterwards):

| Mutation | Result |
|---|---|
| `guardedWrite` returns `{}`, so the blind resend is back | hook test: 3 failed. Chromium e2e on a build with it: 4 failed, 8 passed (the same four as on master) |
| `apiFetch` no longer marks `unanswered` | api-client test: 1 failed |
| the judge never answers "landed" | 8 failed (guarded-write and BuilderShell suites) |
| `judgeRetry` "landed" becomes "continue" (the old second write) | 3 failed (copy-operation and BuilderShell suites) |

## Sibling surfaces (search: `grep -rn expectedUpdatedAt apps/web/src`)

| Writer | Status |
|---|---|
| Save, the document write (`BuilderShell` `handleSave`) | **covered**: two e2e cases in both engines and five unit tests |
| Save, the older two-request path (`useUpdateTemplate` + `useUpdateTemplateZones`) | **covered** by `writeGuarded` and the hook test. Residual: if the settings half lands and the zones half does not, Check again can judge it "changed". This only happens against an API without the document route (deploy skew) |
| Save as copy, the document write and the older two-request path | **covered** |
| Save as copy, the create (`POST /templates`) | **not affected**: it carries `idempotencyKey`, so a resend returns the same copy, which `afterCreate` judges |
| Version restore (`POST /templates/:id/versions/:vid/restore` with `expectedUpdatedAt`; `BuilderShell` restore, `use-api.ts` `useRestoreTemplateVersion`) | **affected, open.** `apiFetch` still resends it after a lost answer. The restore moved the revision, so the resend gets 409 TEMPLATE_STALE and the editor shows the conflict bar. Judging it needs the version's content to compare the read against. Next step: mark it `_noRetry` and judge it against the version's own design |
| Page delete (`DELETE /templates/:id/scenes/:sid?expectedUpdatedAt=…`; `usePages.ts` `deleteScene`) | **affected, open.** The API checks staleness before it looks for the page, so a resend after a landed delete gets 409 TEMPLATE_STALE. Next step: `_noRetry`, then on no answer read the pages and treat "page gone, revision moved" as landed |
| Restore as a copy (`POST …/restore-copy`) | not a guarded writer, but **open** for a different defect: no idempotency key, so a lost answer plus a resend could make two copies |

## Not run

- The PostgreSQL specs (`apps/api/src/templates/*.postgres.spec.ts`): the API
  and its save path were not touched (`git diff origin/master --stat` lists
  only `apps/web/` and this note).
- Firefox: not part of this spec's projects.
- No on-glass or player check: this is the editor only.
