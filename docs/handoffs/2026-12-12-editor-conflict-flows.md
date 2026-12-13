# 2026-12-12 — Template editor: the save-conflict flows no longer lose or overwrite work

Branch `claude/editor-conflict-flows` (Claude Opus 5.5, Claude Code), cut from `master` with
`claude/builder-lock-redo` (e699ab03c: recovery-safety + lock/redo + review fix) merged in first.
Not pushed; the Lead reviews and merges. Two owner-reported bugs. **Client only** — nothing under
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

| What | Result |
|---|---|
| `editor-conflict-flows.test.tsx` (new, 19) | 19 pass; on the unfixed code 17 fail / 2 pass (guards) |
| `draft-sessions.test.ts` (+4 for `saveBaselineFor`) | in the suite run below |
| jest `src/components/template-builder` (`--maxWorkers=2`) | 111 suites, 1,108 tests, all pass |
| web `tsc --noEmit` | clean |
| `check-i18n-parity.cjs` | OK, 9,000 keys (6 new `builderRecovery.*` keys + 1 changed, en/es/zh) |
| `check-scene-css.cjs` | OK |
| e2e `builder-conflict-flows` (2) + `builder-recovery-safety` (6), Chromium | 8 / 8 |
| same, WebKit | 8 / 8 |
| `builder-conflict-flows` alone, WebKit, earlier runs | 2/2 twice; before that two runs failed the Bug B spec at the local-draft poll (draft not yet rewritten within 10 s, then 20 s) while the machine was out of memory (`dmesg` shows OOM kills of browsers and dev servers); a run with a debug wait showed the draft written and the test passing. The poll is 20 s now. Not fully explained — watch it in CI. |
| bundle | see below |

E2E against `next dev` with the API mocked (`playwright.sandbox.config.ts`), not the prebuilt server.

## Bundle

BUNDLE_PLACEHOLDER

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
- new `apps/web/tests/e2e/builder-conflict-flows.spec.ts`
