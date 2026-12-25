# Retrying "Save as copy" never writes over work saved into the copy elsewhere (2026-12-14)

Branch `claude/copy-retry-keeps-newer-work`, cut from `claude/newest-choice-through-save` (9488ad8). Web only. No schema change, no migration, no CI change, no product code under `apps/api`, nothing on an alert path.

## The defect, as reproduced

An owner-reported defect. "Save as copy" on a design with a clock at x = 10 %: the create succeeds, the copy's design write fails with 503, and the error bar offers "Try again". A second tab opens the copy, moves the clock to 18 % and saves. That save is guarded and accepted. The first tab presses "Try again". The retry fetched the copy, used only its id and sent 10 % with no `expectedUpdatedAt`. The server skips the check when that is missing (`assertNotStale`), so the 18 % was gone, silently, with exactly one copy.

**Red, browser** (`tests/e2e/builder-copy-retry-keeps-newer-work.spec.ts`, Chromium, against the unchanged `BuilderShell.tsx`):
- `the reproduction: after "Try again" the copy still holds 18 %, …` — expected `18`, received `10`.
- `a plain 503 retry with nobody else involved: …` — expected `expectedUpdatedAt` `"2026-12-14T08:00:02.000Z"`, received `undefined`.
- The three answer tests timed out waiting for the question's buttons (no question existed). The "Replace when a third change lands" test failed with "question: element(s) not found".
- All 6 tests failed. **Not done:** I did not run the red in WebKit, only the green.

**Red, component** (`src/components/template-builder/__tests__/save-as-copy-retry-keeps-newer-work.test.tsx`, run with `BuilderShell.tsx` swapped back to HEAD): 12 failed, 1 passed. The one that passed ("…and when nobody else is involved the half-made copy is still removed") is a non-regression check and passes on both. Sample numbers:
- Reproduction: `appChoose` expected 1 call, received 0. The write count went up: expected 1, received 2.
- Guarded writes: expected `"2026-12-14T08:00:04.000Z"`, received `undefined`.
- Separate copy: expected 2 records, received 1.

## The cause

`handleSaveAs` treated "the copy this operation made" as a permission that a fresh GET could renew. Nothing it kept told "the copy as this operation left it" apart from "the copy after somebody else's save". No design write it sent carried a revision. The removal of a half-made copy (`deleteTemplateApi` in the missing-pages path) had the same gap: it deleted whatever was under that id.

## The fix

**The rule.** A copy operation may write over the copy only on a revision the server gave THIS operation in answer to its own write.

**The pure module: `apps/web/src/lib/copy-operation.ts`.**
- `CopyOp` replaces the inline type of the operation. It adds:
  - `createSent`
  - `ownedRevision`, the revision from the answer to its own create or design write;
  - `lastSent`, the design it last sent, recorded before sending;
  - `knownPages` and `unansweredPages`.
- `afterCreate`:
  - A first create is answered with the copy it made, and that copy is owned.
  - A repeated create (same key) is owned only while `updatedAt === createdAt`.
  - An answer that states no revision never authorises a write.
- `judgeRetry`:
  - Owned revision and known pages → continue.
  - Another revision, but the copy is field for field `lastSent` and the pages are as known → it was this operation's own write whose answer was lost: continue, on the revision found.
  - Anything else → changed.
- `pagesUnchanged`: pages do not move the revision (proven below), so they are compared separately.
- `designMatches`: an exact comparison of every setting and zone field the operation writes. Nothing equals except missing/null/'' and key order. A value the server normalised (a clamped idle reset, a filled-in background) does not match, so it can only err towards asking.
- `staleRefusal`, `answerFromChoice`, `afterAnswer`, `CopyChangedElsewhere`.

**`BuilderShell.tsx`** (only `handleSaveAs`, plus the copy operation's three refs):
1. Every design write sends `expectedUpdatedAt: op.ownedRevision` and adopts its answer's revision:
   - the one-request route;
   - both requests of the fallback. The layout is sent on the revision the settings write returned. If that write returns none, it goes on the revision before it, which the API refuses, and the operator is asked.
   
   If an answer names no revision, the rounds stop and the remaining edits go onto the opened copy as unsaved work (the existing `copyHandoff`).
2. On a retry with a known copy, the copy and its pages are read and judged before anything is written. A GET error other than 404 now fails the retry. It used to fall through to a create, which a repeated create would also have caught.
3. A repeated create is judged by `afterCreate` and its pages before anything is written.
4. The half-made copy is deleted only when its revision is the owned one and its pages are as known. Otherwise it is kept and the operator is told it was changed elsewhere.
5. A 409 `TEMPLATE_STALE` at any round, or a "changed" verdict, writes nothing more and asks with `appChoose`:
   - **separate**: a new operation with a new key, so a new record.
   - **replace**: the same operation, `ownedRevision` set to the revision the question was asked about. It restarts through the normal retry path, so it re-reads, and a third change asks again before any write. A change landing between that read and the write is refused by the guard and also asks again.
   - **keep editing** (also Escape, or the design no longer on screen): nothing is written. The operation stays unfinished, so asking for the same copy again asks again.

**`handleRetrySave`, `handleCustomize` and `copyHandoff`** are unchanged. They all go through `handleSaveAs`, and `copyHandoff` writes nothing.

**`handleSaveAsRef`.** The restart after an answer goes through a ref to the latest `handleSaveAs` (declared beside `unfinishedCopyRef`, set in a one-line effect after the callback). A direct self-call trips `react-hooks/immutability`. It is the same pattern as the existing `handleSaveRef`.

**What I chose for point 5 (the lost answer).** `handleSave` never recognises its own half-landed save: its retry re-sends the old baseline, gets 409 and shows the conflict bar, so it always asks. For the copy I used the exact field-for-field comparison, because a design write in "Save as copy" carries everything the copy is. It has one direction of error: any difference, normalisation included, asks. One more question than needed is possible. An unseen overwrite is not, unless another editor saved, field for field, exactly this tab's design and pages. Then nothing of theirs differs from what is written.

## Proof that the API answers what this relies on

`apps/api/src/templates/template-copy-revision.postgres.spec.ts` is new, beside `template-copy-idempotency.postgres.spec.ts`. It ran against PostgreSQL 16 from the image (scratch cluster on 127.0.0.1:5433, `prisma db push`): **6 passed**. It is skipped without `TEMPLATE_COPY_TEST_DATABASE_URL` (6 skipped), and the existing real-database idempotency spec still passes (7). It proves:
- A fresh create answers `updatedAt === createdAt` (millisecond equal, as JSON), with or without a key.
- A repeated create of an unwritten copy answers the same, at the same revision as the first answer.
- After a guarded document write by "another tab", a repeated create answers `updatedAt > createdAt` and shows 18. A write guarded on the create revision is refused `TEMPLATE_STALE`, and the row keeps 18.
- Settings, legacy layout and document writes all move `updatedAt` off `createdAt`.
- A chain of guarded writes on each answer's revision succeeds, and a skipped link is refused.
- **What the revision does not cover:** creating or renaming a page leaves `updatedAt === createdAt`. That is why pages are compared separately.

## What the operator sees

**The question** (`appChoose`, the warning tone; the default focused button keeps both).

English:
> **This copy was changed somewhere else**
> The copy "NAME" was changed somewhere else after this copy was started — in another tab or by someone else — and the work in this tab is not in it. Nothing from this tab has been written over it. What would you like to do?
> [Save my work as a separate copy] [Replace that copy with my work] [Keep editing]

NAME is the copy's name on the server when it was read, else the name the operator gave.

Spanish:
> **Esta copia se cambió en otro lugar** · La copia "NAME" se cambió en otro lugar después de empezar esta copia (en otra pestaña o por otra persona) y el trabajo de esta pestaña no está en ella. No se ha escrito nada de esta pestaña encima. ¿Qué quieres hacer? · [Guardar mi trabajo como otra copia] [Reemplazar esa copia con mi trabajo] [Seguir editando]

Chinese:
> **此副本已在别处被更改** · 开始此副本后，副本"NAME"已在别处被更改（在另一个标签页中或由其他人更改），此标签页中的内容不在其中。此标签页没有覆盖它的任何内容。你想怎么做？ · [将我的内容另存为一个新副本] [用我的内容替换那个副本] [继续编辑]

**After each answer:**
- Separate: the new copy opens, as after any "Save as copy".
- Replace: the same copy opens, holding this tab's work.
- Keep editing: the dialog closes, the error bar is gone, the design stays open and "Unsaved" stays.

**A page the copy could not get, and the copy changed elsewhere meanwhile** (in the error bar; the copy is kept):
> The copy could not get {the page / # pages} "…". The copy "NAME" was changed somewhere else meanwhile, so it was left exactly as it is. Your work is still open here.

es and zh are in `builderSave.copyMissingPagesChanged`. The existing messages are unchanged: the copy was removed (`copyMissingPages`), and the copy could not be checked or removed (`copyMissingPagesKept`).

The six new keys are at the end of `builderSave` in all three catalogs. `check-i18n-parity`: 9072 keys, OK.

## Tests

**New:**
- `src/lib/__tests__/copy-operation.test.ts`: 27 tests, the rule as a pure module. It covers:
  - which revision is owned after each answer;
  - unchanged → continue; changed → ask; refused → ask;
  - the three answers;
  - the lost answer, matching and not;
  - pages;
  - a read alone never authorises.
- `src/components/template-builder/__tests__/save-as-copy-retry-keeps-newer-work.test.tsx`: 13 tests, the real shell against a fake server that enforces the guard. Beyond the reproduction and the three answers, it covers:
  - every round guarded on the previous answer;
  - a lost create answer;
  - a repeated create of a changed copy;
  - replace racing a third change;
  - never deleting a changed half-made copy, while still deleting an untouched one.
- `tests/e2e/builder-copy-retry-keeps-newer-work.spec.ts`: 6 tests, a real second tab, and a mock with one record per key that enforces `expectedUpdatedAt`. It covers:
  - the reproduction: 18 % kept, nothing written, the question on screen;
  - separate: 2 records, the first untouched at 18;
  - replace: 1 record at 10, guarded on the revision asked about;
  - replace with a third change: asks again, nothing sent;
  - keep: 1 record at 18, the source open at 10 and still "Unsaved", the source not saved;
  - the plain 503 retry: 1 record, no question, guarded on the create revision.

**The one-line product change that makes each new suite fail again** (each run, then reverted):
- `copy-operation.test.ts`: make the last line of `judgeRetry` return `{ kind: 'continue', revision }`. Then 9 tests across the two Jest suites fail.
- The component suite and the browser spec: drop `expectedUpdatedAt: op.ownedRevision` from the document write in `writeCopyDesign`. Then 6 of 13 fail. Run against the whole old shell, the component suite gave the red above.
- The real-database spec: add `updatedAt: new Date(Date.now() + 5)` to the create's data in `TemplatesController.create`. Then 3 of 6 fail.

**Existing Jest fixtures I changed (please review):** five builder suites mocked the create answer, and some write and GET answers, without the revision the real API always returns. One used the non-date `updatedAt: 'c1'`. The new rule refuses to write without one, so 28 tests failed.

I gave those fixtures what the API actually answers (`createdAt`/`updatedAt` on create, and the copy's GET stating its revision) and changed no assertion:
- `editor-recovery-safety.test.tsx`
- `editor-save-integrity.test.tsx`
- `newest-choice-crossings.test.tsx` (`'c1'` → an ISO revision)
- `save-as-copy-in-flight-edits.test.tsx`
- `save-as-copy-pages.test.tsx`

The alternative was to let an answer without a revision authorise unguarded writes. I rejected it because an unparseable `expectedUpdatedAt` makes the server fail open, which is the same hole.

## Counts (all on the final tree)

- `pnpm --filter web exec tsc --noEmit`: clean.
- Web Jest (`jest --ci --maxWorkers=2`): **883 suites, 13,268 tests, all passed.**
- ESLint:
  - New files (`copy-operation.ts`, its test, the component test, the e2e spec): 0 problems.
  - Changed files against HEAD: `BuilderShell.tsx` 42 errors / 5 warnings at HEAD and now. The 3 inside `handleSaveAs` are the pre-existing `as any` and `err: any` in `writeCopyDesign`. The five edited test files are unchanged against HEAD (9/0/0/7/1 errors).
- `node scripts/check-rulebook.cjs`: PASS.
- Browser, against `next dev` with `NEXT_PUBLIC_API_URL=http://api.invalid/api/v1`, **46 passed in Chromium and 46 passed in WebKit.** Per spec, the same in each engine:

| Spec | Tests |
|---|---|
| builder-copy-retry-keeps-newer-work | 6 |
| builder-atomic-save | 7 |
| builder-conflict-flows | 2 |
| builder-copy-in-flight-edits | 3 |
| builder-newest-choice-through-save | 3 |
| builder-recovery-safety | 6 |
| builder-save-integrity | 3 |
| builder-restore-pages | 2 |
| builder-pages-integrity | 4 |
| builder-canvas-text-unsaved | 4 |
| builder-number-field-commit | 4 |
| builder-lock-redo | 2 |

- **How the browser specs were run.** The image's Playwright browser does not match the repo's pinned 1.59.1. I ran through an uncommitted scratch config that imports `playwright.sandbox.config.ts` and only sets Chromium's `executablePath` to `/opt/pw-browsers/chromium`. WebKit was installed for 1.59.1 (`playwright install webkit` + `install-deps`).
- `pnpm --filter web build`: OK. `check-bundle-budget`: 2237 chunks, 19.77 MB total, largest 0.79 MB (194 KB gzipped). OK, within the ratcheted ceiling. No baseline touched.

## Proof of mount

I walked the import graph from `src/app/[schoolId]/templates/builder/[id]/page.tsx` through `import`/`export … from`/dynamic `import()` and the `@/*` alias:
- Reachable: `BuilderShell.tsx`, `lib/copy-operation.ts`, `components/ui/app-dialog.tsx`, and the positive control `VariantPicker.tsx`.
- Unreachable: the negative control `lib/__tests__/copy-operation.test.ts`.

The browser spec also shows the dialog rendered in the real route in both engines.

## Siblings checked

| Where | Can it write over or delete another editor's saved work without a check? |
|---|---|
| `BuilderShell` `handleSave` (not mine) | No. Guarded on `serverUpdatedAt`; "Overwrite" is explicit. Its own half-landed save is asked about (409, conflict bar). |
| `BuilderShell` `handleSaveAs` design writes, both routes | **Fixed here.** |
| `BuilderShell` `handleSaveAs` half-made copy delete | **Fixed here.** Deletes only an unchanged copy. Residual: the DELETE route takes no revision, so a save landing between the check and the DELETE is still possible (window of one round trip). Needs `DELETE /templates/:id?expectedUpdatedAt=` on the API. For the Lead and the API builder. |
| `handleSaveAs` page writes (`/scenes` POST, mark start) | Now happen only after the copy is judged unchanged. The scene routes have no revision guard, and pages do not move the revision (proven). |
| `handleCustomize` (starter "Save to my templates") | Goes through `handleSaveAs`: covered. |
| `handleRetrySave` | Goes through `handleSaveAs` with the same operation: covered. |
| `copyHandoff` onto the opened copy | Writes nothing. Carries edits as unsaved work, and the copy's next Save is guarded on its loaded revision. |
| Restore version (`useRestoreTemplateVersion`) | Guarded (`expectedUpdatedAt`, shared conflict bar). |
| Restore as a copy (`restore-copy`) | Creates a new record and writes over nothing. No idempotency key, so a retried request could make two copies. Not an overwrite; noted for the Lead. |
| `usePages` create / rename / reorder page (`useCreateScene`, `useUpdateScene`) | Unguarded. The API takes no revision and they do not move it, so two editors renaming one page: last wins, silently. Needs API support. Not mine; no test written. |
| `usePages` delete page (`useDeleteScene`) | Guarded (`expectedZones` + `expectedUpdatedAt`). |
| Templates page Duplicate (`useDuplicateTemplate`) | A new record under an idempotency key; writes over nothing. |
| Templates page create / preset follow-up `updateTemplate` (touch flag, resize, orientation flip) | Unguarded, but on the template that request just created and before anyone is shown it. Low risk; noted. |
| Templates page legacy inline `TemplateBuilder.executeSave` (`updateTemplate` + `updateZonesApi`, no `expectedUpdatedAt`) | **The same class of defect.** It is reached only when the `template_builder_v2` flag is off, or for a starter template, which the API refuses to save. The flag defaults on and is described as always on. Not in my functions and not fixed. For the Lead: fix, or delete the legacy editor. |

## Not covered

- A change by another editor that touches only which page is the start page (`isDefault`): it moves neither the revision nor the page ids or names, so it is not seen as a change.
- The race between the delete check and the DELETE, above.
- WebKit red on the old code was not run; WebKit green was.

## Decisions for the Lead or the owner

1. The Jest fixture edits above: accept them as the mocks matching the API, or say if you want the old revision-less answers kept and treated some other way.
2. "Separate copy" keeps the same name as the copy that was changed, so two templates share it. A different name (for example, appending "(2)") would be a user-facing change I did not make.
3. API work for the API builder: a revision guard on `DELETE /templates/:id` and on the scene create/rename routes.
4. The legacy inline `TemplateBuilder` in `templates/page.tsx`: fix or delete.

**Proposed rulebook line** (for the Lead to add to the "Editor invariants" if wanted):
> 6. *An operation writes only on a revision it was given.* A retried "Save as copy" writes over its copy only on the `updatedAt` from the answer to its own create or design write; a fresh read never authorises a write by itself, and a changed copy is asked about, never written over or deleted (`apps/web/src/lib/copy-operation.ts`, `apps/web/tests/e2e/builder-copy-retry-keeps-newer-work.spec.ts`).
