# 2026-12-14 — The copy kept on this device is real before anything is replaced

Branch `claude/recovery-copy-before-replace`, cut from `claude/newest-choice-through-save`
at `9488ad8` (not merged with master, as asked). Web only: no schema, migration,
API, CI workflow, emergency, player or alert-path change. No baseline file touched.

Three owner-reported defects, each a way for an operator to lose work. Each got
a failing test first, written from the reproduction; the red results are below.

## The rule this branch enforces

**Nothing replaces unsaved work unless a copy of exactly that work is verified
to be stored (written, then read back and found to be it), or the operator has
just said, in so many words, to discard it.** And: **a write that fails
destroys nothing that was readable before it.** And: **everything kept on this
device for a design can be looked at and acted on.**

## Files

| File | What |
|---|---|
| `apps/web/src/components/template-builder/draft-storage.ts` (new) | The one draft writer: removes only rubbish to make room, reads the write back, says why it failed (`full` / `too-large` / `blocked`). |
| `draft-sessions.ts` | Every write goes through it. `writeSessionDraft`, `markDraftPassedOver`, `restampSessionDraft` return `{ ok } \| { ok: false, reason }`; `writeKeptCopy` returns `{ ok: true, key, draft } \| { ok: false, reason }`. `evictOldest` is gone. `pruneDrafts` never removes a kept copy by count; new order (below). New `countDrafts`. `replacedBy: 'draft'`. |
| `autosave-draft.ts` | The old writer `writeDraft` goes through `storeDraftEntry`; `evictOldestDraft` is gone. Scheduler's `write` may return a value. |
| `recovery-copy.ts` (new) | The question asked when a copy cannot be kept (`askWhenCopyFails`), and the reason sentences. |
| `KeptOnDevice.tsx` (new) | `BackupFailedNotice` (the standing notice) and `KeptOnDeviceDialog` (the full list), `useKeptCount`. |
| `BuilderShell.tsx` | Only: `handleRestoreVersion` from the kept copy onward (plus `opts.answer` on the first `appChoose` line — see "Decisions"), `handleReloadTheirs`, `handleRestoreDraft` (sibling), a new `handleDiscardKept`, the autosave wiring, the save-success offers loop, the recovery bar, one button in the History panel, two refs. |
| `en.json` / `es.json` / `zh.json` | 39 new keys, together at the end of `builderRecovery`. |
| Tests | `__tests__/recovery-storage-failures.test.ts`, `__tests__/recovery-copy-before-replace.test.tsx`, `__tests__/storage-double.ts` (helper), `tests/e2e/builder-recovery-copy-before-replace.spec.ts`. |

## Defect 1 — "Restore and keep a copy" replaced the work when the copy could not be written

**Reproduced.** Jest, unchanged shell, storage refusing every draft write:
`Restore and keep a copy … changes nothing, sends nothing, and asks` —
`expect(restoreMutate).not.toHaveBeenCalled()`, expected 0 calls, **received 1**
(`{"expectedUpdatedAt":"2026-12-14T08:00:00.000Z","id":"tpl-1","versionId":"v-earlier"}`).
Browser, unchanged code, both engines: `server.restores` expected 0, **received 1**,
for the version with different pages and the one with the same pages.

**Cause.** `writeKeptCopy` returned `null` and `handleRestoreVersion` went on.
`handleReloadTheirs` had the same hole (`kept` may be `null`, `replaceDocument`
ran anyway). The second write after the request returned fell back to the older
copy (`?? kept`), so work typed while the restore was out was replaced.

**Fix.** `writeKeptCopy` now proves the copy (read back). Each replace path
replaces only on `ok: true`; otherwise nothing changes (canvas, selection,
Undo history, unsaved flag, session draft) and nothing is sent, and it asks.

**What the operator sees** (en; es and zh carry the same):

- Version restore, copy refused — title *Your unsaved changes could not be kept on this device*;
  message = the reason + *Nothing was restored and nothing on the canvas changed. To be safe, save your changes first: they become a saved version you can come back to. Or keep editing.*;
  buttons **Save, then restore** (default) · **Restore anyway and lose my changes** · **Keep editing**.
  "Save, then restore" re-enters the first dialog's own branch (`opts.answer = 'confirm'`), so the same save is sent; the first question is not asked again.
- Reload theirs, copy refused — same title; reason + *Nothing was loaded and nothing on the canvas changed. To be safe, save your changes as a copy: they go into a separate design. Or keep editing.*;
  **Save as copy** · **Load the saved copy and lose my changes** · **Keep editing**. The conflict bar stays.
- The second write (work typed while the restore was out) refused — title *The version was restored, but your newest changes could not be kept on this device*;
  reason + *You changed the design while the version was being restored. Those changes are still on the canvas, and the restored version is not shown yet. To be safe, save them as a copy: they go into a separate design. Or keep editing: your next Save will ask before it replaces the restored version.*;
  **Save as copy** · **Show the restored version and lose my newest changes** · **Keep editing**.
  If nothing was typed since the first (verified) copy, that copy is exactly the work and the restore goes ahead without asking.
- The three reasons: *This browser's storage for this site is full, so no copy of your unsaved changes could be kept here.* ·
  *This design's unsaved changes are too large to keep a copy of on this device.* (the 2 MB cap) ·
  *This browser is not allowing this site to store anything, so no copy of your unsaved changes could be kept here.* (storage blocked, a SecurityError, or a write that did not read back).

## Defect 2 — a failed autosave deleted another design's kept copy

**Reproduced.** Jest on the storage double, unchanged module:
`writeSessionDraft, storage full even after a removal: nothing of value removed` —
**design C's draft was missing after design B's failed write** (and the same for
`writeKeptCopy`, `markDraftPassedOver`, `restampSessionDraft` and the old
`writeDraft`; 29 of 30 red). Browser, both engines: A's kept copy
expected `{"kind":"replaced","x":15}`, **received `undefined`** after B's
autosave; real storage filled to the limit: another design's kept copy
**removed** (`Object {}` received).

**Cause.** `put()` answered a refused `setItem` with `evictOldest`, which removed
the oldest draft in the whole store, then failed the retry with the victim gone.
`autosave-draft.ts`'s `evictOldestDraft` did the same. **Can anything still
reach it?** No caller in production: `writeDraft` is only the default `write` of
`createAutosaveScheduler`, and BuilderShell passes its own writer (one test,
`touch-from-scratch.test.ts`, uses the default). It now goes through the same
safe writer anyway, and `evictOldestDraft` is deleted.

**Fix.** `storeDraftEntry`: on `full`, remove only rubbish (unreadable entries
under the prefix, and drafts past `DRAFT_MAX_AGE_MS`), retry once; a write is
counted only when read back, and a mismatch puts the key's previous value back.
A failed write therefore removes nothing of value by construction.

`pruneDrafts` order (decided here): a kept copy is never removed by count.
Of ordinary drafts, at most `MAX_DRAFTS_PER_TEMPLATE` (6) stay; those the
operator was shown and passed over by saving leave first, oldest first; then
the rest, oldest first. A draft nobody was shown is never passed over, so it
is the last kind to go.

**What the operator sees.** A standing rose notice above the recovery bar
(`data-testid="backup-failed-notice"`, `role="alert"`) while the autosave cannot
store: **Your unsaved changes are NOT being backed up on this device:** *this
browser's storage for this site is full.* (or *they are too large to keep here.*,
or *this browser is not allowing this site to store anything.*) *Saving does not
depend on this device's storage, so save now, or save them as a copy.* Buttons
**Save as copy** · **Save**. It goes when a later autosave lands or nothing is
unsaved any more (a save).

## Defect 3 — a save hid a draft the operator was never shown

**Reproduced.** Jest, unchanged shell: `passedOver(13)` expected `false`,
**received `true`**. Browser, both engines: passed-over drafts expected
`[15, 17, 19]`, **received `[13, 15, 17, 19]`**.

**Cause.** The save-success loop marked every offer in state as passed over,
including those behind the "older drafts" line.

**Fix.** Only the offers rendered with buttons (`draftOffers.slice(0, MAX_OFFERS_SHOWN)`)
are marked; the rest stay offered, marked `diverged` (older than the save).
`Restore` on such a draft keeps the existing protection (`saveBaselineFor`).

**What the operator sees.**
- On the next open the never-shown draft is offered: *Unsaved changes from … are kept on this device (… element). **The saved copy was changed after that (…). If you restore this, your next Save will ask before it replaces that copy.***
- The recovery bar has **Show everything kept on this device (N)**; History has **Kept on this device (N)** after the saved versions (reachable when the bar is not showing).
- The list, titled *Kept on this device*: *Unsaved changes this browser keeps for this design. None of this has been saved. Restore puts one on the canvas (Undo takes it off again). Discard deletes it from this device.* Each row: what it is and when (*Unsaved changes from {age}*, *Changes you had before restoring a version, from {age}*, *… before loading the saved copy …*, *… before restoring other kept changes …*, *A backup of the changes on the canvas now, from {age}*), the element count, *Made on the current saved copy.* or *Made before the current saved copy: if you restore it, your next Save will ask before it replaces that copy.*, and for a passed-over one *No longer shown above the canvas, because you saved after seeing it.*; buttons **Discard** / **Restore** (accessible names *Discard: …* / *Restore: …*). Escape or Close closes it; focus goes to Close on open and back on close. The current session's own backup has no buttons (it is what is on the canvas).
- Discard of a draft never shown asks: *Delete changes you have not looked at?* / *These unsaved changes from {age} have not been shown to you before. Discarding deletes them from this device for good.* — **Delete them** · **Keep editing**.
- Opening and closing the list reads storage only: no write, nothing marked unsaved (tested: snapshot and write count unchanged, `isDirty` false).

## Mount proof (module graph, not grep)

A walk of `import` / `export … from` / `import()` through the `@/` alias from
`src/app/[schoolId]/templates/builder/[id]/page.tsx` (572 modules reachable):

```
page.tsx -> BuilderShell.tsx -> KeptOnDevice.tsx
page.tsx -> BuilderShell.tsx -> recovery-copy.ts
page.tsx -> BuilderShell.tsx -> autosave-draft.ts -> draft-storage.ts
page.tsx -> BuilderShell.tsx -> draft-sessions.ts
```
Negative control: `__tests__/storage-double.ts` → UNREACHABLE. Inside
BuilderShell, the notice renders on `backupProblem`, the list on `keptListOpen`
(set by the bar's and History's buttons); the RTL suite clicks both in the
mounted shell, and the browser spec clicks both on the real route in both engines.

## Siblings checked

| Where | Found | Done |
|---|---|---|
| `BuilderShell › handleRestoreDraft` (restoring kept changes X over unsaved Y) | Y was held only by Undo; the session draft was then overwritten with X | Y is now written as a kept copy (`replacedBy: 'draft'`), verified, before X is applied, and offered back; refused → asks (**Save as copy** · **Restore anyway and lose my changes** · **Keep editing**). Tested both ways. |
| `handleRestoreDraft` adopt (`writeSessionDraft` then `removeDraftByKey`) | checked the write already | now checks `.ok` (the result is an object) |
| `handleRestoreVersion › catch` (kept copy handed back to the session draft) | removed the kept copy even if the session write failed | removes it only when that write is `ok` |
| `handleReloadTheirs({ discard: true })` (the toolbar's Discard, after its own confirm) | the operator said discard | unchanged: no copy, as before |
| `BuilderShell` init effect (`init()` on a template change) | loads a design; the previous design's work is held by its session draft — but a pending (< 3 s) autosave is dropped by `scheduler.dispose()` on an in-app route change | **not changed** — see proposals |
| Copy hand-off (`replaceDocument(carry)`) | puts the source's unsaved edits on the freshly opened copy; replaces nothing unsaved | none |
| `applyLayout`, AI board edits | undoable edits within the design, not a whole-design replacement | none |
| `writeSessionDraft` / `writeKeptCopy` / `markDraftPassedOver` / `restampSessionDraft` / `writeDraft` | every write under `educms_builder_draft_` | all through `storeDraftEntry` (grep: no other `localStorage` write under the prefix in `src/`) |
| `removeDraftByKey` callers: Discard, adopt, restore catch, pruning | only Discard deletes something of value on purpose; prune removes rubbish and count-excess ordinary drafts | as above |
| `clearSessionDraft` callers: save success, Escape-cancelled typing, restore/reload after a verified copy or an explicit "lose", leave-and-discard | each only after the work is saved, kept, or discarded by the operator | `discarded` flag added on the restore/reload "lose" paths |

## Tests — what was run here, and the counts

| Check | Result |
|---|---|
| `__tests__/recovery-storage-failures.test.ts` | red on the old module: 29 failed / 1 passed of 30; green: 30/30 |
| `__tests__/recovery-copy-before-replace.test.tsx` | red on the old shell: 19 failed / 4 passed of 23 (the 4 are the explicit "lose my changes" answers and the "load the saved copy" answer, which the old code also did); green: 23/23 |
| `tests/e2e/builder-recovery-copy-before-replace.spec.ts` | red on the old code: 5/5 failed in chromium AND 5/5 in webkit (restore sent, received 1, expected 0; A's kept copy `undefined`; passed over `[13,15,17,19]`; real full store removed another design's kept copy); green: 5/5 chromium, 5/5 webkit, twice each |
| The 13 save/history/copy/recovery specs (`builder-atomic-save`, `-canvas-size-upload-order`, `-canvas-text-unsaved`, `-conflict-flows`, `-copy-in-flight-edits`, `-lock-redo`, `-newest-choice-through-save`, `-number-field-commit`, `-pages-integrity`, `-recovery-copy-before-replace`, `-recovery-safety`, `-restore-pages`, `-save-integrity`) | chromium 56/56; webkit 55/56 then the one failure was my own spec reading storage before the save's answer was handled — fixed to wait for it (spec-only), then 5/5 in each engine twice |
| Whole web Jest (`jest --ci --maxWorkers=2`) | 882/883 suites, 13,276 tests passed; the 883rd (`properties-focus-blur-sweep`) had its worker SIGKILLed (memory, with a dev server and browsers running); alone it passed 5/5 |
| `tsc --noEmit` (web) | clean |
| eslint, new/changed files | clean, except `BuilderShell.tsx`: 42 errors / 5 warnings, the same count as the base commit (none new) |
| `check-i18n-parity.cjs` | OK, 9,105 keys in each language |
| `check-rulebook.cjs` | PASS |
| `pnpm --filter web build` + `check-bundle-budget.cjs` | build OK; 2,237 chunks, 19.78 MB total, largest 0.79 MB (195 KB gzipped); within the ceiling |

Browsers: this container's Playwright 1.59.1 had no matching browsers; chromium
headless shell and webkit were installed into a scratch `PLAYWRIGHT_BROWSERS_PATH`
(and webkit's system libraries with `playwright install-deps webkit`). No repo
config was changed. Runs were against `next dev` on :3100 with
`NEXT_PUBLIC_API_URL=http://api.invalid/api/v1`.

**Each new suite fails again when one line is undone** (each checked):

| One-line change | Suite | Result |
|---|---|---|
| `draft-storage.ts › removeDraftRubbish`: push every key, not only unreadable/aged ones | recovery-storage-failures | 13 failed |
| `draft-sessions.ts › pruneDrafts`: count kept copies like ordinary drafts | recovery-storage-failures | 1 failed |
| `handleRestoreVersion`: `if (answer !== 'alternate')` → `if (false)` | recovery-copy-before-replace | 7 failed |
| `handleReloadTheirs`: treat a refused copy as kept (`copy.ok \|\| true`) | recovery-copy-before-replace | 3 failed |
| autosave wiring: `setBackupProblem(null)` always | recovery-copy-before-replace | 4 failed |
| save-success loop: mark every offer, not only the shown ones | recovery-copy-before-replace | 1 failed |
| The browser spec | — | its red run is the old code itself (above) |

## Not covered

- An in-app route change to another design within 3 s of the last edit drops that pending autosave (the scheduler is disposed without `flushPending`). A page reload or close is covered (`pagehide`). Left alone: flushing on dispose would re-write a draft the toolbar's Discard just removed.
- The "late" case's **Keep editing** leaves the canvas on the old base with the version restored on the server; the next Save shows the existing conflict bar. Its words (*someone else saved*) are not exact for "you restored a version"; tests cover the canvas, not that bar's wording.
- Safari's old private mode reports `QuotaExceededError` with a quota of 0; it is shown as "storage is full", not "not allowing storage".
- Size is checked in UTF-16 characters, as before (`JSON.stringify(...).length`), not bytes.

## Decisions for the Lead or the owner

1. **One line outside my functions:** the first `appChoose` call in `handleRestoreVersion` reads `opts?.answer ?? await appChoose(...)`, so the copy-refused dialog's "Save, then restore" re-enters the very same branch (asked for) without asking the first question twice. The `choice === 'confirm'` branch itself is untouched. Merge note for the builder who owns that branch.
2. Two refs (`handleSaveAsRef`, `restoreVersionRef`) are declared next to the new state, and two one-line effects keep them current next to `handleSaveRef`'s.
3. The existing `c1-autosave-draft.test.ts` case *"evicts the oldest OTHER draft and retries once"* still passes **unchanged**, now for the right reason: its seeded draft has `savedAt: 1000` (1970), so it is rubbish by age. Its title describes the old behaviour; I did not edit it.
4. The full list is a separate dialog opened from History, not rows inside History: History's Restore buttons are found by name `/restore/i` in existing suites and specs.
5. Proposed rulebook line (for `apps/web/CLAUDE.md`, the Lead's to add): *"6. Nothing kept is lost in a write.* A draft write removes only rubbish to make room and is counted only once read back (`draft-storage.ts`); a whole-design replacement goes ahead only on a verified copy or an explicit 'lose my changes' (`__tests__/recovery-copy-before-replace.test.tsx`, `tests/e2e/builder-recovery-copy-before-replace.spec.ts`, both engines)."*

## Proposals (not built)

- Flush the pending autosave when the editor moves to another design in-app, except right after the toolbar's Discard.
- A conflict-bar wording for "the version you restored" in the late case.

## Changed after hand-in (the Lead, 2026-12-14)

The text above describes the branch as its builder handed it in. On the merged
tree these differ:

- **The per-design count.** It removes only drafts the operator was shown and
  saved past; a draft nobody has answered is never removed for being one too
  many (`pruneDrafts`).
- **Age.** "Drafts past `DRAFT_MAX_AGE_MS`" are no longer rubbish. Unsaved
  work nobody has answered, and a copy kept before a restore, have no age;
  only a draft that was shown with its buttons and saved past leaves by
  itself, two weeks after the later of its last write and that save
  (`draft-storage.ts`, `isDraftRubbish`). Found by the seeded lost-work hunt:
  age was counted from the last write and every open pruned before it
  offered, so work in a tab left open over a school break was deleted at the
  next open without ever being offered.
- **Decision 3 above no longer holds.** `c1-autosave-draft.test.ts`'s
  "evicts the oldest OTHER draft" case passed only because its fixture was
  dated 1970. It is rewritten to the rule: a refused write removes no other
  design's draft, however old, and says the store is full; an entry nobody
  can read makes room.
- **A version restore takes no offer off the recovery bar** (it used to drop
  every ordinary one, shown or not, unmarked). Only a save passes an offer
  over.
- **The tab going to the background** (`visibilitychange` → hidden) writes a
  pending draft at once, as `pagehide` does.
- "Kept on this device": a row that belongs to this design open in another
  tab is listed without Restore or Discard.
