# Version history keeps the version asked for; a save that changes nothing costs nothing — 2026-12-14

Branch `claude/history-keeps-the-version-asked-for`, cut from `claude/newest-choice-through-save`
(9488ad8). Two owner-reported defects, both ways for an operator to lose work. API
(`apps/api/src/templates/`, `packages/api-types/`) and editor (`BuilderShell.tsx`:
`handleSave`, and in `handleRestoreVersion` only the `choice === 'confirm'` branch and one new
`catch` case). No schema change, no migration, no CI change, nothing under the emergency path,
the player or any alert path. The cap stays at five versions.

## Defect 1 — "Save, then restore" deleted the version it was about to restore

**As reproduced (red).** Five versions of a clock, oldest first 50/40/30/20/10 %; the design is
moved to 15 % and not saved; History → Restore on the OLDEST → "Save, then restore".

- Real database (`version-history-keeps-asked-for.postgres.spec.ts`, old product code): after the
  save the oldest version's id was gone — expected it in the list, received five ids none of which
  was the oldest; the restore then answered 404 `TEMPLATE_VERSION_NOT_FOUND`.
- Unit (`version-history-keeps-asked-for.spec.ts`): expected ids `[v1, v3, v4, v5, new]`,
  received `[v2, v3, v4, v5, new]`.
- Browser (`builder-history-keeps-asked-for.spec.ts` (a), Chromium and WebKit, old editor):
  `keepVersionId` expected `"v1"`, received `undefined`.

**Cause.** `snapshotVersion` kept the newest five rows by position (`skip: 5`), so the save's own
new version pushed the oldest out — the one selected. Nothing told the save which version the
operator was about to restore. The restore's own safety copy (written when the design has drifted
from the newest version) had the same flaw, and it was written in its own transaction before the
restore: a restore that then failed still left that copy behind and could have pushed out a
version for nothing.

**Fix (as the Lead decided).**

1. `PUT /templates/:id/document` accepts optional `keepVersionId` (`TemplateDocumentSchema`,
   `BoundedText(64).nullish()`). `saveDocument` takes it out of the body before anything else, so it
   never reaches `settingsData`, the audit row's `changedFields`, or Prisma (unit test asserts both).
2. Version write (`writeVersionRow`, used by `snapshotVersion` and by the restore): reads every
   version id of THIS template and tenant, newest first (ties broken by id), and removes all but
   five via `versionIdsToEvict` (`version-snapshot.ts`). The named version is never the one that
   leaves; the oldest OTHER one does. A `keepVersionId` that is not one of that list is ignored:
   never an error, never a sixth row, and since only ids from that list are ever deleted (and the
   delete is also filtered on `templateId` + `tenantId`), never a way to touch another template's or
   tenant's rows.
3. `restoreVersion` is now ONE interactive transaction: the guarded revision write, then (when the
   design has drifted) the safety copy — sparing the version being restored — then the page and zone
   changes and the read-back. They land together or not at all. Timeout 30 s / maxWait 10 s (it used
   to be a batch; a large layout now runs one statement at a time).
4. Editor: "Save, then restore" calls `handleSave({ keepVersionId: versionId })`; the document save
   sends it (`saveRequestBody`, `save-request.ts`). Nothing else sends it (Jest + browser assert a
   plain save carries none). The two-request fallback for an API without the document route cannot
   carry it; that case ends in the message below.
5. A restore answered `404 TEMPLATE_VERSION_NOT_FOUND` now shows a plain message (below), re-reads
   the History list, and leaves the canvas, the unsaved flag and the draft alone.

**Also fixed in the same write (found while proving it).** Two saves at the limit could each see six
rows and each delete the same oldest one, leaving six: the "cap can never slip" comment was false
under concurrency. The version write now locks the template row first
(`SELECT id FROM templates WHERE id = … AND tenant_id = … FOR UPDATE`, inside the version
transaction), so version writes for one template run one after the other. On the old code the
real-database race test ended with 6 rows (received `6`, expected `<= 5`).

## Defect 2 — Ctrl+S on a design with nothing to save erased the history

**As reproduced (red).**
- Browser (b), both engines, old editor: five Ctrl+S on a clean design — expected 0 save requests,
  received 5 (each with the unchanged layout).
- Jest (`history-keeps-the-version-asked-for.test.tsx`): "five Ctrl+S on a clean design" expected 0
  calls, received 5; "the Save button …" expected 0, received 1.
- API unit: five identical saves — expected the five original ids, received five new ids; real
  database: same, the four older ids replaced.

**Cause.** Both halves. The Ctrl+S branch called `handleSave()` whatever the state (the button is
disabled when clean, the shortcut was not), and `snapshotVersion` wrote a row for every save, equal
or not, evicting the oldest each time.

**Fix.**
1. Editor (`save-request.ts`, used at the top of `handleSave`, so the button, the shortcut, "Save,
   then restore", "Try again" and put-on-screen all get it): after `commitPendingFieldEdits()`
   (invariant 2), a save with nothing unsaved sends nothing and answers with the existing "Saved"
   state for 2.5 s. `{ overwrite: true }` (the conflict bar's "Overwrite") always goes. A starter
   template's Ctrl+S (Save to my templates) and Shift+Ctrl+S are untouched (they never reach this
   rule). The Ctrl+S branch itself needed no change.
2. API: `writeVersionRow` writes nothing when the state equals the newest version — zones (as a set:
   ids not compared, order not compared, each zone's own `sortOrder`/`zIndex` is), the recorded
   settings, and the pages it reads in its own transaction, via the restore's own
   `snapshotMatchesLiveState`. A skipped write deletes nothing. Holds for every caller
   (`saveDocument`, legacy `replaceZones`, restore's safety copy).
   - **Exactness check on the save path, and two gaps found and closed:** the comparison did NOT
     include `locked` — a save that only locked a widget would have been read as "unchanged" and not
     recorded, while restore reads `locked` back from the version. It now compares
     `locked === true` (a version from before the column reads as unlocked, as the column defaults).
     And it compared zones position by position: two zones that share a `sortOrder` come back from
     the database in no defined order, so an unchanged design could read as changed (that only ever
     cost an extra version, never a lost one). It now compares as a set.

## What the operator sees now, word for word

- **Ctrl+S (or Save) with nothing unsaved:** no dialog; the save chip shows the existing
  "Saved · Put on a screen" button (the plain "Saved" chip where there is no put-on-screen) for
  2.5 s, exactly as after a save that went.
- **Restore with unsaved work:** unchanged dialog — title "You have unsaved changes", body "Restoring
  this version replaces what is on the canvas. Save your changes first, or restore now and keep a copy
  of them on this device. If the version has the same pages as now, Undo also brings them back.",
  buttons "Save, then restore" / "Restore and keep a copy" / "Keep editing". "Save, then restore" at
  the limit now ends on the chosen version, with the work saved first listed in History.
- **Restore of a version no longer in History**, in the History panel under the existing bold
  "This version was not restored.":
  - nothing unsaved (or after "Save, then restore"): en "It is no longer in the history: only the
    five newest versions are kept, and newer saves have taken its place. Nothing was changed, and
    your work is saved." · es "Ya no está en el historial: solo se guardan las cinco versiones más
    recientes y otras más nuevas ocuparon su lugar. No se cambió nada y tu trabajo está guardado." ·
    zh "它已不在历史记录中：只保留最新的五个版本，较新的保存已取代了它。没有任何更改，你的作品已保存。"
  - with unsaved work still on the canvas ("Restore and keep a copy"): en "It is no longer in the
    history: only the five newest versions are kept, and newer saves have taken its place. Nothing
    was changed. Your changes are still on the canvas and not saved yet; save them when you are
    ready." · es "Ya no está en el historial: solo se guardan las cinco versiones más recientes y
    otras más nuevas ocuparon su lugar. No se cambió nada. Tus cambios siguen en el lienzo y aún no
    están guardados; guárdalos cuando quieras." · zh "它已不在历史记录中：只保留最新的五个版本，较新的保存已取代了它。没有任何更改。你的修改仍在画布上，尚未保存；准备好后再保存即可。"
  - The History list is read again; the panel stays open; the canvas is untouched.

## Mount proof (rule 9)

Module-graph walk from `src/app/[schoolId]/templates/builder/[id]/page.tsx` (static, re-export and
dynamic imports through the `@/*` alias; 570 modules reached):
`page.tsx → BuilderShell.tsx → save-request.ts`; `BuilderToolbar.tsx` reachable. Negative controls:
`BottomToolbar.tsx` (known unmounted) UNREACHABLE, `VariantPicker.tsx` REACHABLE. The browser spec
also drives the History panel and the save on the real route in both engines.

## Proof

Red runs used the old product files with the new specs (product files stashed); green on this branch.

| Check | Result |
|---|---|
| New API unit spec `version-history-keeps-asked-for.spec.ts` | red on old code: 6 of its 13 defect/guard tests failed (as reported); green: 21/21 (13 + 8 pure-function tests) |
| New real-database spec `version-history-keeps-asked-for.postgres.spec.ts` | red on old code: 11/11 failed (one only for the hook reason below); green: 11/11, six runs in a row |
| All real-database specs (`TEMPLATE_COPY_TEST_DATABASE_URL` = local PostgreSQL 16 scratch, `prisma db push`) | 5 suites ran, 64 tests passed; 1 suite (`customers/customer-business.postgres.spec.ts`) skipped — it reads a different variable |
| Whole API Jest (`--maxWorkers=2`, database variable set) | 717 of 720 suites ran; 14,607 passed, 56 skipped, **12 failed — all in `assets/assets-accept-containers.controller.spec.ts`**, `reason: "ffmpeg-failed"` from this container's ffmpeg; the same failure on the base commit 9488ad8 in a separate worktree, and nothing I changed is in its path. Not mine; not fixed. |
| API typecheck, build config (`tsc -p tsconfig.build.json --noEmit`) | 0 errors. (The spec-inclusive `tsconfig.json` reports 465 errors before AND after this change — the same count; none new.) |
| Tenant-isolation scan | 0 unscoped accesses, 0 grandfathered |
| `packages/api-types` build | OK (web and API both see `keepVersionId`) |
| New web Jest `history-keeps-the-version-asked-for.test.tsx` | red on old editor: 5 failed / 4 passed (the 4 guard unchanged behaviour); green: 9/9 |
| Whole web Jest (`--ci --maxWorkers=2`) | 882 suites, 13,237 tests, all passed |
| Web typecheck (`tsc --noEmit`) | 0 errors |
| eslint on changed files | new files clean; `BuilderShell.tsx` 42 errors + 5 warnings, identical to HEAD (all pre-existing) |
| eslint, API | `templates.controller.ts` 1,422 problems at base → 1,468 now (+27 `prettier/prettier`, +6 `no-unsafe-call`, +6 `no-unsafe-return`, +7 `no-unsafe-member-access`, +2 `no-unsafe-argument`, −2 `no-unsafe-assignment`); I did not run prettier on it: the file has 612 formatting findings at base and reformatting it would rewrite other people's code. `version-snapshot.ts` 13 → 14. `c3-version-history.spec.ts` 161 → 183. Other edited specs unchanged. The two new spec files are prettier-clean; what remains in them is the `no-unsafe-*` / `require-await` family every mocked spec in this folder carries. |
| i18n parity | OK, 9,068 keys in en/es/zh |
| `scripts/check-rulebook.cjs` | PASS |
| `pnpm --filter web build` + `check-bundle-budget.cjs` | build OK; 2,237 chunks, 19.77 MB total, largest 0.79 MB (192 KB gzipped) — within the ceiling |
| New browser spec `builder-history-keeps-asked-for.spec.ts` | red on old editor: (a) and (b) failed in Chromium and WebKit, (c) passed; green: 3/3 Chromium, 3/3 WebKit |
| Every builder spec that touches save, history, copy or recovery (24 files, 173 tests each engine, incl. `builder-conflict-flows`, `builder-atomic-save`, `builder-copy-in-flight-edits`, `builder-newest-choice-through-save`, `builder-recovery-safety`, `builder-restore-pages`, `builder-save-integrity`, `builder-number-field-commit`) | Chromium: 171 passed, 2 failed; WebKit: 170 passed, 2 skipped (skips in the specs themselves), 1 failed. The failure in both engines was `builder-newest-choice-through-save` test 1 (see "Existing tests changed"); after its fix that file passed 3/3 in both engines. The other Chromium failure, `builder-media-editing` "07-tour-takeaway (landscape)" ("Replace image" not found), did not reproduce: 1/1 twice alone and 56/56 for the whole file — a timing failure in the long run, no save involved. |

Browsers: the image's Playwright browsers did not match the pinned 1.59.1, so I downloaded that version's Chromium headless shell and WebKit (`playwright install`) and WebKit's system libraries (`install-deps webkit`) into this container.

**A test that cannot fail proves nothing — the one-line changes that turn each new suite red again**
(each checked on the unit spec; the lock on the real database):
- `saveDocument` passing no `keepVersionId` to `snapshotVersion` → 1 unit test red (the reported steps).
- `return { written: false }` removed (no skip for an unchanged design) → 3 unit red.
- `kept[limit - 1] = keepId` removed from `versionIdsToEvict` → 4 unit red.
- restore's safety copy called without `versionId` → 1 unit red.
- `locked` dropped from the zone comparison → 2 unit red.
- the `FOR UPDATE` lock removed → the real-database race test red in 6 of 6 runs (15 racing repetitions per
  run; with one repetition it caught it 1 run in 3, which is why it runs 15).
- Web Jest: `saveHasWork` returning `true` → the clean-save tests red (they were red on the old
  editor: 0 expected, 5 and 1 received); `saveRequestBody` returning `{}` → the "Save, then restore"
  test red (received `undefined`); the new `catch` case removed → both "no longer in the history"
  tests red (text not found).
- Browser: (a) and (b) red on the old editor in both engines (above). (c) passed before and after —
  it guards invariant 2 under the new rule, it is not a red test.

**Not a product red, said plainly:** the real-database "fault inside the restore transaction" test
also failed on the old code, but only because my fault hook acts inside interactive transactions and
the old restore was a batch. What it shows on the old code is real (the restore succeeded and the
safety copy was in a separate transaction), but the red is not a forced-fault result.

**Existing tests changed (no assertion loosened):**
- Six API spec mocks gained `$queryRaw` (the row lock); `inj003-live-content-gate.spec.ts` gained
  `templateScene.findMany`, `template-document-save.spec.ts` gained `templateVersion.findFirst` (both
  read by the version write now that the restore's copy is inside the restore).
- `c3-version-history.spec.ts`: "cap-at-5" asserted the old call shape (`skip: 5`, delete by id
  only); it now feeds seven ids and asserts the two beyond five are deleted, filtered on template AND
  tenant. The two "atomicity" tests feed six ids (one over the limit) instead of one, because
  retention now reads the whole list. The two restore tests that looked for a batch transaction now
  assert exactly one interactive transaction and the order inside it (revision write → safety copy →
  zone delete → zone creates → read-back), and that the guarded revision write ran with the read
  revision.
- `m0-7-zone-lock-persistence.test.tsx`: its "dirty it" step moved a 100 %-wide zone to x = 5, which
  the bounds clamp back to 0 — nothing changed, and it passed only because a clean save used to be
  sent. Now `y: 70`, and it asserts the design is unsaved before saving. (A defect found in review.)
- `newest-choice-crossings.test.tsx`: the two "Save while an upload is in flight" cases saved a clean
  design to get a save in flight; they now make an unrelated edit (the name) first, asserting it is
  unsaved. Every original assertion stands — and the late file still is not cancelled by that edit.
- `tests/e2e/builder-newest-choice-through-save.spec.ts` test 1: its "something unsaved" step clicked
  the headline and pressed ArrowRight — the click puts the caret in the text, so it only moved the
  caret; nothing was unsaved and the save went out only because a clean save used to be sent
  (checked: zero "Unsaved" after the key, focus in the editable paragraph). Now it types one
  character and asserts "Unsaved" first; the rest is unchanged. (A defect found in review.)
- `tests/e2e/builder-restore-pages.spec.ts`: pressed Ctrl+S on a just-restored (clean) design and
  waited for a write. Now: that Ctrl+S must send nothing (proves Undo left nothing unsaved), then one
  ArrowRight nudge + Ctrl+S must write only the restored widget on Home — the original checks.

## Siblings checked

| Where | What | Found |
|---|---|---|
| `templates.controller.ts` `replaceZones` (legacy layout route) | writes a version per save | now skips an unchanged design (unit test); sends no `keepVersionId` (an older editor) — ordinary retention |
| `templates.controller.ts` `restoreVersion` safety copy | same eviction as the save | fixed: spares the restored version; atomic with the restore |
| `templates.controller.ts` `listVersions` / restore's newest-version read | order and tenant | now `tenantId`-filtered and ordered `(createdAt desc, id desc)`, the order retention uses; the limit is the shared `VERSION_HISTORY_LIMIT` |
| `templates.controller.ts` `restoreVersionAsCopy` | writes versions? | no (creates a new template only) |
| `templates.controller.ts` `update` (`PUT :id`) | writes versions? | no |
| other capped histories in the API | `grep` for `skip: N` retention / `*Version`/`*Revision`/`*History` models | `TemplateVersion` is the only versioned model; other `skip:` uses are cursor paging |
| `BuilderShell` `handlePutOnScreen` | saves first | only when unsaved — unchanged |
| `BuilderShell` `handleRetrySave` ("Try again") | `handleSave()` | gets the rule; only shown after a failed save, so normally unsaved |
| `BuilderShell` queued follow-up save (`saveRequestedRef`) | `handleSave(again)` | gets the rule; queued only when edits landed during a save |
| `BuilderShell` `handleOverwrite` | `{ overwrite: true }` | always goes (Jest) |
| `BuilderShell` `handleCustomize` / Save as copy | copies | untouched (Jest: starter Ctrl+S still copies) |
| `BuilderShell` restore-as-copy inside the "pages missing" case | `catch` shows "restoreCopyFailed" for any error | NOT changed (outside my functions): a `TEMPLATE_VERSION_NOT_FOUND` there still gets the generic copy-failed line. Finding for the Lead. |

**State a Save carries that the dirty flag does not cover** (read: every `set(` in
`useBuilderStore.ts` that touches zones, meta, touch, idle time or pages; every caller of
`handleSave`; every `markClean`):
- `adoptZonesIntoPage` (`usePages.ts`, after auto-creating "Home" on a blank touch board or one switched
  to touch in this session): moves the loose zones onto Home **without** marking unsaved, on purpose
  (2026-12-11, "a blank board stays saved"). The server's zones keep `sceneId = null` until the next
  real edit is saved. With the new rule a Ctrl+S right after does not send that. Visible effect: none
  that I can find (`null` = shown on every page, and the board has one page), but the stored design
  and the canvas differ until the next edit. **Finding for the Lead**, not papered over.
- `removePage`: mirrors a delete the server already made — not a gap.
- `cancelTransaction`: restores zones and leaves the flag as it was (stays unsaved if it was) — not a gap.
- `endTextInProgress(cancelled)`: clears the flag only when typing alone made it unsaved and nothing
  else moved the revision — not a gap.
- Everything else that changes zones, meta, touch, idle time or pages sets `isDirty: true`.

## Not covered

- Fault injection proves the version write and the restore roll back as one; it does not cover a
  connection dropped between the save's commit and its version write (best-effort, as documented:
  the save stands, the version is not written).
- The browser spec's server is a mock that imitates the API's rule; it proves the editor only.
- A restore with hundreds of zones now runs as an interactive transaction (one statement at a time)
  under a 30 s timeout; not measured against Supavisor.
- Firefox not run.

## Decisions for the Lead / owner

1. **A restore whose safety copy cannot be written is now refused** (error, nothing changed), where
   before the copy was best-effort and the restore went ahead without it — overwriting a drifted
   design with no way back. I chose "no overwrite without a way back". Reverse = catch inside
   `writeVersionRow` for the restore call, at the cost of the atomicity proof.
2. The row lock serialises version writes per template (milliseconds). Alternative would be an
   advisory lock; the row lock was chosen because every design write already takes that row first,
   so the lock order is the same everywhere (template row, then versions) and cannot deadlock.
3. `keepVersionId` is honoured on `PUT :id/document` only; the legacy `PUT :id/zones` (older editor
   tabs) does not take it — such a tab gets the new "no longer in the history" message.
4. The `adoptZonesIntoPage` gap above.
5. The restore-as-copy `catch` above.

## Proposed rulebook text (for the Lead to add, not added by me)

Under "Editor invariants" in `apps/web/CLAUDE.md`:

> 6. *A save with nothing to save sends nothing.* Every caller of the editor's save goes through
>    `save-request.ts`: after the field being typed is committed, a design with nothing unsaved sends
>    no request (the shortcut still answers "Saved"); only the conflict bar's Overwrite goes anyway.
>    The server agrees: a version is written only for a change, and a version the operator named
>    ("Save, then restore") is never the one retention removes
>    (`apps/web/src/components/template-builder/__tests__/history-keeps-the-version-asked-for.test.tsx`,
>    `apps/web/tests/e2e/builder-history-keeps-asked-for.spec.ts`, both engines;
>    `apps/api/src/templates/version-history-keeps-asked-for*.spec.ts`).
