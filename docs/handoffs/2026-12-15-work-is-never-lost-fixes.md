# 2026-12-15 — Work is never lost: the last three classes

Branch `claude/work-is-never-lost-fixes`, cut from `8725f7c98` (head of pull
request #480). Builds on `docs/handoffs/2026-12-14-work-is-never-lost-model.md`
(the standing randomised hunt for lost editor work). No schema change, no
migration, no CI workflow, baseline or emergency-path change.

## What merged

`claude/work-is-never-lost-model` @ `c5d0a150c` (the hunt, its replays, the
pretend world and its handoff), merged with `--no-ff` (merge, not rebase).

### The hunt on this tree, before any fix (127 tests: 10 failed, 117 passed)

| Result | What it said | What was done |
|---|---|---|
| N2 replay, seeds 2 and 3 | listed but passed | N2 line deleted (invariant 8 already holds on this tree) |
| N5 replay, seeds 18 and 251 | listed but passed | N5 line deleted |
| N6 replay, seed 69 | listed but passed | N6 line deleted |
| seed 78 | still failed as N6 | **the check, not the product** — see "Check changes" (1) |
| seeds 30 and 74 | E: Ctrl+S on unsaved work sent nothing | **the check, not the product** — see "Check changes" (2) |

Classes 1–6, N1, N3, N4: every seed and replay passes on this tree.

### Check changes (each kept able to fail — mutation shown)

1. **Check B and the per-design count.** Invariant 8 lets a draft the operator
   was shown with its buttons and saved past leave by the per-design count. The
   hunt treated every count removal as N6. B now allows a `pruneDrafts` removal
   only for a draft that was passed over **and** that left the bar on a save
   (`world.passedBySave`). Seed 78's two removed drafts were exactly that.
   Mutation: removing `if (!extra.passedOver) continue;` from `pruneDrafts` →
   the N6 replay fails B (`removed-by:pruneDrafts`).
2. **Check E and Ctrl+S behind an overlay.** `86edc3c5` (newer than the hunt)
   made Ctrl+S inert while an overlay owns the keyboard. Seeds 30 and 74 pressed
   Ctrl+S with History still open after a restore answered 503. The plain-save
   promise now applies to Ctrl+S only when no overlay owns the keyboard
   (`overlayLocksDesignEditing`). A Ctrl+S behind one must send nothing and
   change nothing (new tag `locked-ctrl-s-acted`). Mutation: letting the save
   key through the overlay lock → seeds 30 and 74 fail `locked-ctrl-s-acted`.
3. **Check B and Undo back to the saved copy** (new with C-rev, below). A
   session's own draft removed by an Undo/Redo that lands on the saved copy
   (the canvas is the server's design) counts as the mirror moving, like its
   rewrite. Found by soak seed 1161 once C-rev was fixed. **Decision for the
   Lead**, below.

## The three classes

### N7 — a restored version saved back unchanged

- **Before:** History → restore version 3 · edit · Undo · Save. History got a
  second copy of version 3 and the oldest version went. `writeVersionRow`
  compared with the newest version only.
- **Rule:** the API writes no version equal to the newest one **or** to the
  version the live design was restored from.
- **Fix** (`apps/api/src/templates/version-snapshot.ts`
  `versionRestoredFrom`, `stateHeldByHistory`; `templates.controller.ts`
  `writeVersionRow`, `liveDesignBefore`). Nothing in the schema records a
  restore, so the restored-from version is read **by state**: the first listed
  version equal to the live design **before** this write. The save reads that
  design (its zones and pages; the settings are the row it already read) before
  its commit. Inside the version write's transaction, after the row lock, it
  reads every version. It skips the write when the new state equals that
  version. A restore's safety copy passes the live design itself, so a restore
  over a design that is a listed version spends nothing. Lock order and the
  one-transaction restore are unchanged. A failed read of the live design is
  `null` and means "write as before".
- **Red → green:** `version-history-keeps-asked-for.postgres.spec.ts`, 4 new
  cases, real PostgreSQL. With the old controller: **2 failed, 13 passed** (the
  restore-then-save-back case and the restore-over-a-restored-design case).
  With the fix: **15/15**. Pure-function cases in
  `version-history-keeps-asked-for.spec.ts`: 24/24. Mirrored in the hunt's
  pretend server (`heldByHistory`) and pinned in the pretend world (29/29).
- **Hunt:** the N7 replay failed as N7 on this tree. After the API fix it
  failed as C-rev only. After the C-rev fix it passes.

### C-rev — Undo/Redo onto the saved copy left the design unsaved

- **Before:** edit · Undo. The design stayed marked unsaved, Save sent the same
  design, the revision advanced, and a reload asked to leave.
- **Rule:** the unsaved flag is true exactly when the canvas differs from the
  saved copy.
- **Fix:** `save-request.ts` `designSaveBody` is now the one body the save sends
  (`handleSave` uses it), and `savedCopyKey` is that body as one sorted-key
  string. It covers touch mode and the idle return (outside zones/meta) and
  every zone field, and leaves out zone ids. The store (`useBuilderStore.ts`)
  keeps `savedCopy` (key and revision). `init` and a clean `replaceDocument` set
  it, and so does the save's answer (`noteSavedCopy`, from what that save
  sent). `undo` / `redo` compare with it (`historyStepDirt`): landing on it is
  clean, and the edit revision still advances so a save in flight never takes
  it for what it sent. A save that answers after an Undo moved the canvas off
  what it sent marks the design unsaved again. The shell drops this session's
  draft when Undo/Redo lands clean (`cleanByHistory`). Unknown saved copy, or
  text still being typed, means "unsaved", as before.
- **Red → green:**
  - store test `undo-to-saved-copy-is-clean.test.ts`: old store **6 of 7
    failed**; fixed **7/7**;
  - hunt replays "C-rev undo back, then Save" and "N7 …": **2 failed** →
    green; seeds 22 and 25: failed as C-rev → green;
  - browser `tests/e2e/builder-undo-to-saved-copy.spec.ts` (edit · Undo ·
    Save disabled · no leave prompt · no draft · Ctrl+S sends nothing · reload
    asks nothing and offers nothing · next edit is unsaved): old client **failed
    in Chromium and WebKit** at "Save is disabled"; fixed **passed in both**.

### N8 — a kept copy whose restore did not complete

- **Before:** "Restore and keep a copy", the restore answered 503 (or stale,
  or its answer lost), and this session's draft could not take the work back
  (storage nearly full). The kept copy stayed stored and was never offered.
- **Rule:** a kept copy that stays on the device is on the recovery bar.
- **Fix:** `handleRestoreVersion`'s catch. When `writeSessionDraft` fails, the
  kept copy goes on the bar (with its standing), instead of being left there
  unmentioned.
- **Red → green:** new replay "N8 a kept copy whose restore did not complete"
  (edit · storage holds 2 000 bytes · next restore answered 503 · History →
  restore → "Restore and keep a copy" · edit) **failed F
  (`kept-never-offered`)** → passes. Of the four soak seeds that first found
  N8, 1073, 1161, 1213 and 1363 (60 steps each) now come back green.

After these three, `known-defects.ts` held nothing. The probe below then found
two more paths, listed there with replays.

## Every number

| Run | Result |
|---|---|
| web `tsc --noEmit` | exit 0, no output |
| api `tsc --noEmit -p tsconfig.build.json` | exit 0 |
| eslint, web changed files (HEAD → now, per file) | BuilderShell 41e/6w → 41e/6w; useBuilderStore 2e → 2e; every other changed or new web file 0 |
| eslint, api changed files | `version-snapshot.ts` 12e → 12e; controller and the two specs add only the `no-unsafe-*` (`any`) pattern the surrounding code already uses, no Prettier problems in the new lines |
| lost-work folder (hunt 56 + replays 47 + pretend world 29) | **132/132** (the two replays listed below fail as listed) |
| `apps/web/src/components/template-builder/__tests__` | **154 suites, 1 935 tests, all passed** |
| whole web Jest (`--ci --maxWorkers=2`) | **902 suites, 14 067 tests, all passed** (313 s) |
| API `src/templates` with `TEMPLATE_COPY_TEST_DATABASE_URL` (local PostgreSQL 16, schema by `prisma db push`) | **56 suites, 607 tests, all passed, 0 skipped** (without the variable: 49 passed, 7 suites / 75 tests skipped, as CI) |
| browser, Chromium + WebKit, `playwright.sandbox.config.ts`, `next dev` with `NEXT_PUBLIC_API_URL=http://api.invalid/api/v1`, `--retries=0` | **52 passed, 0 failed, 0 skipped**: history-keeps-asked-for 3+3, recovery-copy-before-replace 5+5, recovery-safety 6+6, save-integrity 3+3, conflict-flows 2+2, copy-retry-keeps-newer-work 6+6, undo-to-saved-copy 1+1 |
| `node scripts/check-rulebook.cjs` | PASS |

### Fresh-seed probe on the fixed tree, and what it found

Seeds never used to pick CI seeds. (The soak's own "steps/s" line is meaningless
under fake timers; wall clock was about 11.5 min and 6.5 min.)

| Probe | Green | C-rev | N5 | Anything else |
|---|---|---|---|---|
| 400 seeds × 40 steps (3001–3400) | 388 | 8 | 4 | none |
| 200 seeds × 60 steps (1001–1200) | 187 | 12 | 1 | none |

None of the six, N1–N4, N6, N7 or N8. The two classes that showed up come by
paths other than the ones fixed here. Both are **listed in `known-defects.ts`
with a 5-step replay**, not fixed (outside this branch's brief):

- **N5b — a failed autosave, then the tab closes** (seeds 3039, 3154, 3252,
  3299, 1092). Edit · storage refuses every write · wait 3.1 s (the autosave
  fails) · storage accepts writes again · close ⇒ A: the work is nowhere. The
  failed write leaves no timer pending, so `pagehide` / `visibilitychange`
  (`createAutosaveScheduler` `flushPending`) write nothing. The smallest fix:
  `flushPending` writes whenever the design is unsaved (the 2026-12-14
  handoff's line), or a failed write re-arms the timer.
- **C-rev by a lost answer** (seeds 3038, 3082, 3203, 3261, 3266, 3282, 3394,
  3398; 1002, 1150 checked of the 60-step twelve). Each replay holds a write
  whose answer was lost. Overwrite, "Try again" or a "Save as copy" retry then
  resends a design the server already holds, and the revision advances (once,
  a copy's first version). Replay: edit · next document answer lost · Save ·
  Try again (refused as a conflict with that very save) · Overwrite. The client
  cannot know what the server holds. Closing it needs the API to skip a write
  equal to the live design (option iii of the 2026-12-14 handoff), or the
  client to read the copy before resending. **Decision for the Lead.**

## Decisions for the Lead

0. The two listed paths above (N5b, C-rev by a lost answer): fix, or rule as
   exceptions.
1. **Undo of a restored kept copy.** Restoring a row from "Kept on this
   device" moves it into this session's draft and removes the row. If the
   operator then undoes back to the saved copy, that work is only in Redo. With
   C-rev the session's draft is removed at the Undo. Before, the autosave
   rewrote it with the saved copy 3 s later. The content leaves the device
   either way, so this is not a new loss, but it is one. Check B now accepts it
   as the mirror moving ("Check changes" 3). If the Lead wants the redo state
   kept, keeping the session draft on a clean Undo would do it. But a reopen
   would then offer undone work, against "no draft kept as unsaved".
2. **Restored-from by state.** No column records which version the live design
   came from (no schema change was allowed). Reading it by state also covers a
   live design that equals a listed version by coincidence. Skipping is still
   safe there: that version already holds the state. A row written by a path
   that writes no version (brand apply, a page delete) and that happens to
   equal a listed version would be treated the same way.
3. **The N8 replay uses a 2 000-byte store.** The generator's own limit is
   4 000 bytes. The replay is hand-written, like the other replays.

## The Lead's rulings (2026-12-15)

0. **N5b: fixed** on the integration branch. The scheduler now remembers
   that the last write was not kept (`owed` in `createAutosaveScheduler`;
   the writer returns its `{ ok }`), and `flushPending` writes when a timer is
   pending **or** a write is owed. It does not write every time the design is
   unsaved: "nothing new since the last write that was kept, hiding the tab
   writes nothing" (`recovery-copy-before-replace.test.tsx`) stays true. The
   N5 line is gone from `known-defects.ts`, so the N5b replay must pass; it
   failed on the tree before the fix and passes after. A scheduler unit test
   (`c1-autosave-draft.test.ts`, "a write that was not kept…") failed on the
   old scheduler and passes on the new one.
   **C-rev by a lost answer: an exception until after launch.** No work is
   lost: the server already holds the design, and the only cost is one extra
   revision (or a copy's first version) after a network answer went missing.
   It stays listed in `known-defects.ts`. The fix, option iii (the API skips a
   write equal to the live design), is server work on the save path and goes
   after launch with its own real-database spec.
1. **Accepted.** An Undo that lands on the saved copy removes the session
   draft. A reopen must not offer undone work as unsaved. The work stays in
   Redo for as long as the tab is open.
2. **Accepted.** Reading restored-from by state is safe in every case the
   handoff names: the version it matches already holds the state.
3. **Accepted.** The N8 replay keeps its 2 000-byte store.

## What I could not verify

- Firefox: not run (the brief names Chromium and WebKit).
- The pinned Playwright (1.59.1) expects Chromium revision 1217. The container
  has 1243, so the Chromium runs used it through a local, uncommitted config
  that only sets `executablePath`. WebKit 2272 was installed for 1.59.1.
- The real-database specs ran against `prisma db push`, not the migration
  chain (as the specs' headers prescribe).
- Nothing deployed; no on-glass check (no player or emergency code changed).
