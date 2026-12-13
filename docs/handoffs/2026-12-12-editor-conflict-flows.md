# 2026-12-12 — Template editor: the save-conflict flows no longer lose or overwrite work

Branch `claude/editor-conflict-flows` (Claude Opus 5.5, Claude Code), cut from `master` with
`claude/builder-lock-redo` (e699ab03c) merged in first; the fix is commit 25caa1bdb. Then
`lead/train-466` (7154cbda7) and `origin/master` (9489426e3) were merged in (no rebase). Not pushed;
the Lead reviews and merges.

**On the new base (train-466 + master): both bugs still reproduce.** The new test file run against
the product files of `lead/train-466` merged with `origin/master` (no fix): **17 of 19 fail, 2 pass**
(the same two guards), same reasons (`Expected "North hall" / Received "Welcome"`, no confirmation on
a slow reload, Undo returns the server copy).

### Merge notes (train-466)
- `replaceDocument` now takes both options: `scenes` (from the recovery branch: adopt the pages in
  the same step; a fresh history when the set of page ids changes; returns `{ undoable }`) and
  `undoBaseline` (this branch). The baseline entry is pushed only when the history is kept.
- `handleRestoreDraft`: the recovery branch's `fitZonesToPages` question runs first, then the save
  baseline from `saveBaselineFor` is applied to the fitted zones.
- `handleReloadTheirs`: adopts the saved copy's pages through `replaceDocument({ scenes })` (not a
  separate `setScenes` first, which would have kept undo entries naming pages that are gone); its
  kept copy records `pages`. If the set of pages changed, Undo cannot step back (fresh history), but
  the kept copy is still offered; the restore-only `restore-pages-notice` is not shown for a reload.
- `handleRestoreVersion`: master's `TEMPLATE_VERSION_PAGES_MISSING` block and `restore-pages-notice`
  kept; the re-written kept copy records `pages`. Two owner-reported bugs. **Client only** — nothing under
`apps/api`, no schema change, no migration, no new environment variable. `handleSave` is untouched
(another branch is changing it).

## Bug A — restoring a draft after a conflict let the next ordinary Save overwrite newer work

**Reproduced on the merged code (the build AFTER recovery-safety): yes.** Recovery-safety had made
the recovery bar *say* "Restoring replaces it when you next save", but the Save still went through.

*Red evidence (before any product change).*
- Jest, `editor-conflict-flows.test.tsx`, the reported steps with a fake server that enforces the
  API's `assertNotStale` rule: after restore + ordinary Save the server's text box 1 was `"Welcome"`,
  not A's `"North hall"` (`Expected: "North hall" / Received: "Welcome"`); a second Save called the
  zones PUT twice. Whole file on the unfixed code: **17 of 19 failed**; the 2 that passed are the
  guards for behaviour that must not change (a `current` draft saves with no conflict; a version
  restore's kept copy saves with no conflict).
- Browser, `builder-conflict-flows.spec.ts` with its two copy assertions removed (so it runs to the
  data step), two contexts on one fake server: **Chromium** — after the restore, the ordinary Save
  raised no conflict bar (`expect(conflictBar).toBeVisible()` → element not found) — it went through.
  **WebKit** — the probe failed one step earlier (B's *first*, correctly refused save; the bar was
  not visible within 5 s on a machine under memory pressure), so WebKit red for Bug A is
  inconclusive; the jest red stands.

*Cause, as found.* The Lead's reading was right. `handleRestoreDraft` replaced the document but left
the store's `serverUpdatedAt` at the copy just loaded; `handleSave` sends that as
`expectedUpdatedAt`, so the server's stale-write check passed and the zones PUT (delete-all-and-
recreate) replaced A's work. `draftStanding` already called the draft `diverged`; nothing used it at
save time.

*Fix.*
- `draft-sessions.ts` `saveBaselineFor(draft, loadedUpdatedAt)`: `current` → the loaded copy;
  `diverged` with a recorded base → **that base**; no recorded base (older draft format) that the
  clock calls newer → **one millisecond before the loaded copy** (its base is unknown, so it is
  treated as older: the save asks). Decision stated in the code: asking once too often is the price,
  overwriting unseen is not paid.
- `handleRestoreDraft` gives that baseline to `replaceDocument` (`serverUpdatedAt`), so the next
  ordinary Save is refused (409 `TEMPLATE_STALE`) and the existing conflict bar asks: **Overwrite**
  (keep mine) or **Reload theirs**. It stays refused on every ordinary Save until one is chosen. The
  adopted draft records the same base, so another page reload still offers it as `diverged`.
- The undo history now carries the save baseline across a whole-document replacement
  (`HistoryEntry.baseline/after`, `replaceDocument(..., { undoBaseline })`, `stepBaseline` in undo and
  redo). Without it, Undo after "Reload theirs" put the older draft back under the NEWER baseline and
  the next ordinary Save overwrote again. It is restored only while the baseline is still the one the
  replacement set (no save since). Undo after restoring a diverged draft returns the loaded copy's
  baseline, so editing on and saving does not conflict.
- A version restore's kept copy is rebased on the restored revision when the restore was guarded
  and landed (that proves nobody saved since the work's base); after an Overwrite it keeps its old
  base. Without this, the fix above would have made "restore the kept copy, Save" a false conflict.
- Recovery bar, before restoring a diverged draft: "The saved copy was changed after that ({age}).
  If you restore this, your next Save will ask before it replaces that copy." (en/es/zh; replaces
  "Restoring replaces it when you next save.")
- "Reload theirs" after a restore: see Bug B — the restored draft is kept on this device and offered
  back ("…before loading the saved copy…"), and Undo returns it.

## Bug B — a slow "Reload theirs" replaced edits made after the click, with no Undo

**Reproduced: yes**, in jest and in both browsers.

*Red evidence.* Jest: with the GET held, "New" typed, GET released → no confirmation
(`appConfirm` called 0 times), canvas replaced, draft list empty; Undo after a plain Reload theirs
returned `"Friday"` (the server copy), not `"Mine"`; Discard had the same hole; a slow version restore
kept only the pre-click state (`[["Welcome","Mine"]]`, not `["New","Mine"]`). Browser probe:
Chromium and WebKit both — after releasing the held GET no "Replace your latest changes?" question
appeared (element not found) and the edit was replaced.

*Cause, as found.* As read: `handleReloadTheirs` awaited the GET, then `init(...)` (new history) and
`clearSessionDraft` unconditionally. Also: the conflict bar stayed fully clickable during the GET,
and a failed GET set `saveError` without `saveStatus: 'error'`, so it was shown nowhere.

*Fix* (`BuilderShell.tsx` `handleReloadTheirs`, used by the conflict bar and by Discard):
- While the saved copy loads the conflict bar says "Loading the saved copy…" and both its buttons are
  disabled; a second press is ignored. Editing is **not** locked: instead `editRev` is compared on
  return (the brief's "OR" branch). Any edit made after the click → "Replace your latest changes?"
  (**Load the saved copy** / **Keep editing**). Keep editing changes nothing: canvas, dirty flag,
  draft and conflict bar all stay.
- The replacement is `replaceDocument(..., { clean: true })` — one undo step; pages are adopted with
  `setScenes` first, as the version restore does.
- From the conflict bar the unsaved work (including edits made during the load) is first written as a
  kept copy (`replacedBy: 'saved-copy'`) and offered in the recovery bar. Discard is "throw away what
  I have not saved" (already confirmed), so it keeps no copy — Undo only.
- This session's draft is cleared only when that work is held elsewhere (kept copy written), or the
  operator chose Discard, or there was nothing unsaved.
- A failed GET changes nothing and says so: "The saved copy could not be loaded. Nothing on the
  canvas changed." (`reload-error`, with Dismiss); the conflict bar stays.
- `handleRestoreVersion` had the same hole for edits typed while the restore request was out: the
  kept copy is now rewritten from the state at response time (same key), so those edits are kept,
  and Undo returns them (it already did — `replaceDocument`). The server has already restored by
  then, so it does not ask; nothing is lost.

## Checks (exact counts)

Final, on the merged branch (train-466 + master):

| What | Result |
|---|---|
| `editor-conflict-flows.test.tsx` (new, 19) | 19 pass. Unfixed: 17 fail / 2 pass, on the old base AND on train-466 + master |
| jest `src/components/template-builder` + `src/hooks` (`--maxWorkers=2`) | 137 suites, 1,279 tests, all pass |
| web `tsc --noEmit` | clean |
| `check-i18n-parity.cjs` | OK, 9,029 keys (6 new `builderRecovery.*` keys + 1 changed, en/es/zh) |
| `check-scene-css.cjs` | OK |
| e2e `builder-conflict-flows` (2) + `builder-recovery-safety` (6), **Chromium** | 8 / 8 |
| same, **WebKit** (run after Chromium) | 8 / 8 |

Browser red (before the fix, old base, the spec with its two copy assertions removed so it runs to
the data step): Chromium — Bug A: after the restore the ordinary Save raised no conflict bar (it
went through); Bug B: no "Replace your latest changes?" question, the edit was replaced. WebKit —
Bug B the same; Bug A inconclusive (that run failed one step earlier, on B's first correctly-refused
save, while the machine was out of memory). Earlier on the old base, under OOM kills, the Bug B spec
twice failed in WebKit at its local-draft poll and then passed 2/2 twice; the poll is 20 s. Watch it.

E2E against `next dev` with the API mocked (`playwright.sandbox.config.ts`), not the prebuilt server.

## Overlap with the atomic-save commit (09ad68a2f)

Hunks of this branch inside regions 09ad68a2f also changes, for ordering the merges:
- `BuilderShell.tsx`, the `./draft-sessions` import line: this branch adds `saveBaselineFor`, that
  commit adds `restampSessionDraft` on the same line — a one-line textual conflict; keep both names.
- `BuilderShell.tsx`, state declarations: this branch adds three lines (`reloadingSaved`,
  `reloadingSavedRef`, `reloadFailed`) after `restoreError`; that commit adds its `saveDocumentApi`
  hook after `updateZonesApi` a few lines lower. Separate hunks, close together.
- `draft-sessions.ts`: this branch adds `replacedBy` to `SessionDraft` and `saveBaselineFor` before
  `DraftOffer`; that commit adds `restampSessionDraft` after `markDraftPassedOver`. Separate hunks.
- **`handleSave`: no hunk of this branch.** The conflict bar JSX: that commit does not touch it.
- Behavioural dependency: this fix relies on `handleSave` sending `state.serverUpdatedAt` as
  `expectedUpdatedAt`. 09ad68a2f keeps exactly that (document request and the two-request fallback),
  so the fix holds after both land. `editor-conflict-flows.test.tsx` already mocks
  `useSaveTemplateDocument` with the same revision rule, and asserts on what the fake server holds
  rather than on which request ran, so it passes before and after that merge.

## Bundle

`pnpm --filter web build` (under the shared heavy lock) then `check-bundle-budget.cjs`, on the
merged branch: **OK** — 2,223 chunks, total 20.32 MB, largest chunk 0.76 MB, largest gzipped 175 KB
(ceiling 207,654 bytes). Baseline file untouched. (Before the train merge, on the old base, the same
check FAILED: largest gzipped 209 KB against the 203 KB ceiling — the builder chunk; the train's
properties-panel split is what brought it under.)

## Not done / unverified / judgement calls

- **Editing is not made inert during "Reload theirs"**; the `editRev` check + confirmation is the
  protection. Keyboard shortcuts still work during the load and are covered by the same check.
- **No "Save as copy" button on the conflict bar.** The conflict choices (Overwrite / Reload theirs,
  with the draft kept and offered) satisfy the acceptance; "Save as copy" remains in the toolbar.
- The conflict bar's own sentence is still the older English-only "Someone saved this template…".
  "Someone" can be the same person's other tab. Left as it was to keep the change small; worth an
  i18n pass.
- After restoring a diverged draft, other offers still on screen show "The saved copy is from …"
  with the draft's base time, not the loaded copy's (they read the store's baseline). Cosmetic.
- A legacy (no-base) draft restore will ask on the next Save even when nobody else saved — the
  stated price of not knowing its base.
- Not on `master`, CI not run, not deployed; no real Safari / iPad.

## Files

- `apps/web/src/components/template-builder/BuilderShell.tsx`
- `apps/web/src/components/template-builder/draft-sessions.ts`
- `apps/web/src/components/template-builder/useBuilderStore.ts`
- `apps/web/src/components/template-builder/types.ts`
- `apps/web/src/i18n/messages/{en,es,zh}.json`
- new `apps/web/src/components/template-builder/__tests__/editor-conflict-flows.test.tsx`
- `apps/web/src/components/template-builder/__tests__/draft-sessions.test.ts` (+4 tests)
- (the conflict bar gained `data-testid="save-conflict-bar"`)
- new `apps/web/tests/e2e/builder-conflict-flows.spec.ts`
