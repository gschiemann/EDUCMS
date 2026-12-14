# 2026-12-14 — Work is never lost: a standing hunt

Branch `claude/work-is-never-lost-model`, cut from `claude/newest-choice-through-save`
(`9488ad8`). **Test code only**: nothing outside
`apps/web/src/components/template-builder/__tests__/` and this handoff. No product,
schema, migration, API, CI workflow, baseline, emergency or alert-path change.

## Situation

Six owner-reported defects, each found by a person trying a sequence nobody had
tried, each a way to lose work without being told. They are being fixed as cases.
The owner's instruction is that the **class** does not come back. A list of cases
cannot promise that; a machine that tries sequences can. This branch is that
machine.

## What was built

| File | What it is |
|---|---|
| `__tests__/lost-work/pretend-server.ts` | The templates API in memory, with its real rules, two rule sets (`today`, `agreed`). |
| `__tests__/lost-work/pretend-storage.ts` | A `localStorage` that can refuse writes (all, above a size, above a total) and records which product function removed each key. |
| `__tests__/lost-work/driver.tsx` | Mounts the real editor from its route; the action generator; the six checks; the classifier; the reducer; the report. |
| `__tests__/lost-work/known-defects.ts` | **The one list** of defects the hunt is expected to find on this base, plus the rule-set switch. |
| `__tests__/lost-work-hunt.test.tsx` | The hunt: 60 fixed seeds × 40 steps in CI; the soak behind `LOST_WORK_SEEDS`. |
| `__tests__/lost-work-replays.test.tsx` | The six as short replays; six controls (one per check, each broken by a named product line); the route → `BuilderShell` module-graph proof. |
| `__tests__/lost-work-pretend-world.test.ts` | Unit tests of the pretend server (both rule sets) and the pretend storage. |

### What is real and what is pretend

Real: the route page `app/[schoolId]/templates/builder/[id]/page.tsx` (the driver
renders it, keyed by the route id the way the App Router keys a dynamic segment),
`BuilderShell`, `BuilderToolbar` (Save, History, Save as copy), every bar
`BuilderShell` draws (recovery offers, conflict, save error), `AppDialogHost` (the
"You have unsaved changes" choice, "Replace what you are working on?", the Save-as
prompt), the editor store, `draft-sessions.ts`, `autosave-draft.ts`, the keyboard
handler (Ctrl+S, Ctrl+Z, Ctrl+Shift+Z), `beforeunload` / `pagehide`.

Pretend: the network (every API hook and `apiFetch` go to the pretend server through
one function that also injects faults), `localStorage`, the canvas and the side
panels (rendered as nothing — their controls have their own standing suites). An
**edit** is the store call those controls make (`updateZone`, `addZone`+`updateZone`,
`setMeta`), each writing a unique marker, so every state is recognisable.

Mount proof (apps/web rule 9): the driver mounts the route page itself, and
`lost-work-replays.test.tsx` walks the static import graph from that page:
`app/[schoolId]/templates/builder/[id]/page.tsx → components/template-builder/BuilderShell.tsx`
(also reaching `draft-sessions.ts` and `BuilderToolbar.tsx`), with the negative
control that the hunt's own `driver.tsx` is **not** reachable.

## The pretend server, rule by rule

| Pretend rule (`pretend-server.ts`) | API function it stands for (`apps/api/src/templates/`) |
|---|---|
| A write's new revision is `max(now, previous + 1 ms)` | `templates.controller.ts` `nextRevision` (used by `commitDesign`, `restoreVersion`) |
| A write with `expectedUpdatedAt` older than the current revision → 409 `TEMPLATE_STALE` with `serverUpdatedAt`; missing or unparseable opts out | `assertNotStale` + `staleTemplateException` (and the compare-and-swap `revisionWhere` at commit) |
| A design save writes settings + zones in one step | `saveDocument` (PUT `/templates/:id/document`) → `commitDesign` |
| Every successful design save appends a version; the five newest are kept, the oldest is displaced (`today`) | `snapshotVersion` (create, then delete beyond `skip: 5`, newest first) called at the end of `saveDocument` |
| A restore: guard; unknown version → 404 `TEMPLATE_VERSION_NOT_FOUND`; a safety snapshot **only** when the live design differs from the newest version; the version's design as a new revision; the restored state itself appends no version | `restoreVersion` (+ `snapshotMatchesLiveState` in `version-snapshot.ts`) |
| `create` under an idempotency key: a repeated key returns the first copy; a deleted copy is made again under the same id; no key → a new copy every time; no version written | `create` (POST `/templates`) + `copy-idempotency.ts` `idempotentTemplateId` + `findIdempotentCopy` |
| `GET /templates/:id` returns the row with `updatedAt` | `get` |
| `DELETE /templates/:id` | `remove` |
| Zones get new ids on every write | the delete-all-and-recreate in `commitDesign` / `restoreVersion` |
| `agreed` only: a save may carry `keepVersionId`; that version is never the one displaced (the oldest other goes) | what the fixes are building |
| `agreed` only: a save whose design equals the live design changes nothing (no version, no new revision); a save equal to the newest version appends no version | what the fixes are building |

Not modelled (said plainly): pages (`scenes`) — every design here has none, so
`TEMPLATE_VERSION_PAGES_MISSING`, "restore as a copy" and page re-mapping are not
exercised; the two-request save fallback (the pretend API has the document route,
so a call to `useUpdateTemplate`/`useUpdateTemplateZones` is reported, not served);
`assertLayoutWritable`, Fan Cam and live-content gates; answers that arrive late or
out of order (every request settles inside its step); the App Router's hidden
`Activity` cache on back-navigation; `BroadcastChannel` presence (the second tab
does not speak it); a crash that kills the tab without `pagehide`.
Under `agreed` the restore's own safety snapshot keeps today's rule (the agreed rule
names only the save's `keepVersionId`).

## The world, the people and the faults

The world starts with `t1` "Lobby board" (three text widgets, **five versions in
History**) and `t2` "Cafeteria menu". Actors: the operator (through the editor);
**someone else** (opens a design — the open one, the newest one on the server, or
any — changes it and saves with a correct revision check); **a second tab** of the
same person (opens, edits — its draft stored through the real `writeSessionDraft` —
saves, closes); **earlier sessions** (drafts left on this device by closed tabs, then
the design is opened again).

Faults: the next request (design save / restore / create / any write) **fails before
reaching the server**, **reaches the server and its answer is lost**, or **is
answered 503**; storage **refuses every write**, **refuses values over 900 bytes**,
or **holds at most 4 000 bytes**; **close the tab** (the browser's leave warning,
then `pagehide`, then a new mount on the same storage and server); **time** (fake
timers: 3.1 s autosave, 2 min, 15 days).

Operator actions, all through the real controls found by role and text: edit, Save
(button), Ctrl+S, Ctrl+Z, Ctrl+Shift+Z, History → Restore (any listed version) with
each answer ("Save, then restore", "Restore and keep a copy", "Keep editing"),
"Reload theirs" (and the "Replace your latest changes?" answer), "Overwrite",
recovery bar "Restore" (and "Replace what you are working on?") and "Discard",
"Save as copy" (prompt → "Create copy"), "Try again", "Dismiss", close and reopen.

## The checks (after every step), and their exceptions

- **A — unsaved work is never destroyed.** When the canvas is replaced or left by
  anything but the operator's own edit/Undo/Redo, the unsaved state that was there is
  afterwards the server's current design, a listed version, the same work saved under
  another name (a copy), or a stored copy that is not passed over and not aged out.
  The **Undo stack is not a place** (a closed tab loses it).
- **B — a stored copy leaves only by hand or by age.** Every stored draft that
  disappears or changes content must have been restored/discarded by the operator in
  that step, or be older than 14 days. The report names the function that removed it
  (`evictOldest`, `pruneDrafts`, `clearSessionDraft`, …, read from the call stack).
- **C — History is spent only on real saves.** No save that equals the live design
  may append a version or advance the revision; a version disappears only when five
  newer saved states, each different from the one before it, displaced it; the version
  being restored is never the one displaced.
- **D — nobody's saved work is overwritten unseen.** An editor write (save, restore,
  delete) must replace a revision this editor was given: at open, by "Reload theirs",
  or in the answer to its own successful write — unless the operator answered
  "Overwrite" in that step. A 409's `serverUpdatedAt` does **not** count as given.
- **E — clean means equal.** When the editor is clean, the canvas equals the server's
  design at the revision the editor holds. A Save (button or Ctrl+S) on unsaved work,
  with no fault, no dialog, and the editor's revision equal to the server's, ends
  clean, with exactly the pre-save canvas written and on the server.
- **F — nothing is hidden.** Every stored draft of the open design (other than this
  session's own autosave, and other than one older than 14 days) is on screen as an
  offer, or counted in the bar's "N older drafts are also kept".

**Exceptions written into the checks — for the Lead to rule on:**

1. A (close): a tab closed **while the browser refuses every write**, after the
   leave-page warning, may lose its unsaved work (the browser cannot keep it; the
   warning was the operator's answer).
2. B: a session's own autosave draft is a mirror of its canvas: rewritten as the
   canvas moves, removed once what it held — or the session's newer canvas — is held
   elsewhere (the server, a version, another stored copy). The second tab's draft
   likewise when that tab saves.
3. C: "different" means each differs from the one before it (A, B, A, B, A are five
   real saves).
4. C: a version kept by name because it is being restored (`keepVersionId`) holds one
   of the five places, so the oldest other may go after four newer saves.
5. D: revisions "given" are the open, "Reload theirs", and the answers to the editor's
   own successful writes (see above).
6. E: "clean" is compared with the server's design at the revision the editor holds,
   not the newest one — another person's later save is invisible without polling, and
   polling is forbidden (`apps/web/CLAUDE.md`, mobile performance rule 1).
7. F: offers only shrink while a design is open (the product's rule: nothing appears
   under the pointer), so a draft **another writer** stored after the open waits for
   the next open.
8. F: an offer that was **on screen** when the operator's save landed is withdrawn
   (passed over) — that is the product's stated rule; one that was *not* on screen is
   defect 5.
9. F: a draft whose content is on the canvas, or one the operator answered (a refused
   write can leave the restored entry behind), is not hidden.

## Proof 1 — the hunt finds the six by itself

Rules `today`. The seeds come from plain random runs (1–600 at 40 steps, the same
generator CI uses); each listed seed fails with that defect **and nothing else**, and
passes once stand-ins for the six fixes are applied with rules `agreed` (Proof 5).
Reduced with the hunt's reducer (`LOST_WORK_REDUCE=1`).

| # | Seeds (CI) | Steps to the failure | Shortest sequence found |
|---|---|---|---|
| 1 | 121, 123 | 37 → **2** | edit · History → restore version 5 of 5 (the oldest) → "Save, then restore" ⇒ C: the save displaced v1, the version being restored (the restore then gets `TEMPLATE_VERSION_NOT_FOUND`) |
| 2 | 6, 18 | 25 → **1** | Ctrl+S with nothing unsaved ⇒ C: a save that changed nothing appended a version (and pushed v1 out with a duplicate) |
| 3 | 67, 96 | 12 → **3** | storage refuses every write · edit · History → restore → "Restore and keep a copy" ⇒ A: the restore went ahead, the unsaved work is nowhere |
| 4 | 195, 421 | 20 → **4** | next design write: answer lost · Save as copy (create lands, design write lands, answer lost: error bar) · History → restore on the source · Save as copy again (same name continues the operation) ⇒ D: the retry wrote the copy over a revision it was never given, unasked. Seed 421 reaches it through "Try again" (the copy's create and then its design write each land with the answer lost; the second "Try again" writes over a revision it was never given). The replay `defect 4` is exactly the reported one: 503 on the design write · Save as copy · someone else saves into the copy · Try again. |
| 5 | 50, 63 | 38 → **4** | edit · earlier sessions left 4 drafts, reopen (3 shown, "1 older draft is also kept") · restore offer 1 · Save ⇒ F: the never-shown draft is marked passed over and offered nowhere |
| 6 | 10, 11 | 37 → **5** | edit · close and reopen (a draft is stored) · storage refuses every write · edit · wait 3.1 s ⇒ B: the failed autosave removed the earlier draft (`removed-by: evictOldest`) and still failed. Seed 11 is the cross-design case (design A's kept copy removed by design B's autosave). |

Hand-written replays of all six are in `lost-work-replays.test.tsx` (`defect 1`…`defect 6`),
each in the operator's reported steps; they fail on this base with exactly their defect.

## Proof 2 — every check can fail (mutations)

Each control in `lost-work-replays.test.tsx` keeps work safe on this base; removing the
named product line makes it fail. Run on this base, product restored after each:

| Check | Product line removed | Result |
|---|---|---|
| A | `draft-sessions.ts` `put()`: `storage.setItem(key, serialized);` (the first write) | ✕ A — "the unsaved work on t1 was replaced (History → Restore … → alternate) and is now nowhere" |
| B | `draft-sessions.ts` `pruneDrafts()`: the line `if (!draft \|\| now - draft.savedAt > DRAFT_MAX_AGE_MS) {` and its closing brace | ✕ B — "the stored autosave copy t1::… was removed by close the tab … not restored, not discarded, not aged out" (and A) |
| C | `BuilderToolbar.tsx`: `disabled={saveStatus === 'saving' \|\| !isDirty}` on Save | ✕ C — "a save that changed nothing (click Save) appended a version on t1" |
| D | `BuilderShell.tsx` `handleSave`: `expectedUpdatedAt` in `saveDocumentApi.mutateAsync({ ...settings, zones, expectedUpdatedAt })` | ✕ D — "the editor's save replaced t1 at a revision it was never given … without asking (click Save)" |
| E | `BuilderShell.tsx` `handleSave`: `setServerUpdatedAt((result as any).updatedAt);` | ✕ E — "the editor says nothing is unsaved on t1, but the canvas is not the server's design at the revision it holds" |
| E (save half) | `BuilderShell.tsx` `handleSave`: `markClean(revAtStart);` | ✕ E — "a Save with the server reachable and nobody else writing did not end with exactly the canvas saved and nothing unsaved (still unsaved, 1 save write)" |
| F | `BuilderShell.tsx` `handleRestoreVersion`: the two lines `if (offer) setDraftOffers(…)` / `else setDraftOffers(…)` | ✕ F — "1 stored copy of t1 is neither on screen nor in the editor's list: replaced t1::…::kept-… (never shown)" |

## Proof 3 — found by the hunt, not previously reported

Each still fails with rules `agreed` **and** stand-ins for the six fixes applied, so
none is a shadow of the six. None is in the known list; CI's seeds avoid them (they
are listed here so the Lead can decide). Reduced sequences:

- **N1 — Restoring a recovery offer over newer unsaved work keeps that work only in
  Undo.** Seed 5 (3 steps): earlier sessions left 4 drafts, reopen · edit · recovery
  bar → Restore an offer → "Replace what you are working on?" → "Restore" ⇒ A. The
  dialog says "Undo brings it back"; the session's own draft is overwritten with the
  restored copy, so a closed tab loses the replaced work. (A version restore keeps a
  copy on the device in the same situation.) Most common new failure: ~20% of seeds.
- **N2 — A version restore takes unsaved-work offers off the bar for the rest of the
  session.** Seed 7 (3 steps): edit · close and reopen (offer shown) · History →
  restore ⇒ F. The draft stays stored and not passed over; it is offered again only on
  the next open. (`handleRestoreVersion` keeps only `replaced` offers.)
- **N3 — "Reload theirs" when the browser refuses the kept copy goes ahead.** Seed 20
  (5 steps): someone else saves · Ctrl+S (conflict) · storage refuses every write ·
  edit · Reload theirs ⇒ A. Same class as defect 3, through `handleReloadTheirs`.
  The defect-3 fix should cover this path too.
- **N4 — A restore over a design that differs from the newest version displaces the
  version being restored.** Seed 12 (2 steps): History → restore version 3 · History →
  restore version 5 of 5 ⇒ C. The second restore's safety snapshot (`restoreVersion`,
  live ≠ newest after the first restore) pushes the oldest out — the one being restored.
  The restore still applies (the row was read first) but the version vanishes from
  History. Server-side; the agreed `keepVersionId` covers only the save.
- **N5 — Unsaved work in a tab left open past 14 days is lost on the next open.** Seed
  338 (3 steps): edit · wait 15 days (tab open) · close the tab ⇒ A. `pagehide` writes
  nothing new (nothing pending), and the next open's `pruneDrafts` removes the draft by
  its age, measured from its last write, not from when the tab last held it. A tab left
  open over a school break is enough.
- **N6 — More than six stored drafts of one design: the next open deletes the oldest.**
  Seed 275 (3 steps): edit · earlier sessions left 5 drafts, reopen · 1 more, reopen ⇒
  B (`removed-by: pruneDrafts`). `MAX_DRAFTS_PER_TEMPLATE` removes drafts that may
  never have been shown. A deliberate product rule today; B as written says it is lost
  work. Lead's call: an exception, or a defect.

## Proof 4 — budget and determinism

Default run (what CI executes inside the web suite): 60 seeds × 40 steps plus the
replays — `lost-work-hunt.test.tsx` **22.5–25.4 s**, peak heap **≤ 471 MB** (Jest
`--logHeapUsage`) in one worker; `lost-work-replays.test.tsx` ~2.5 s. No real timers,
no network. Three runs of the default list with `LOST_WORK_REPORT` produced byte-identical
reports (2 347 lines; sha256 `fd2057354c1fe69db7734ff7d7e9b15cdb1b84d56a819c16eefb693abd1a7ac6`
three times).

Soak on this base, `LOST_WORK_SEEDS=2000 LOST_WORK_STEPS=60 LOST_WORK_FROM=1001`
(fresh seeds 1001–3000, none used to pick CI seeds): **55.8 min wall clock, 44 375 steps,
13.3 steps/s** (one worker; for part of that time the full web suite and the mutation
runs shared the machine — the uncontended rate measured on the default list is about
37 steps/s). Peak heap 1 020 MB at the end of the 2 000-seed soak (one Jest test holds
every report in memory for the summary); the default run stays under 471 MB.
Every failure falls in one of the six or in N1–N6 — the soak found **no other class**:

| Count | Class |
|---|---|
| 579 | defect 2 |
| 385 | defect 6 |
| 264 | N1 (A on recovery-offer restore) |
| 237 | N2 (F after a version restore) |
| 98 | pass (60 steps) |
| 65 | defect 3 |
| 63 | defect 5 |
| 52 | defect 1 |
| 38 | N3 (A on Reload theirs, storage refusing) |
| 31 | N4 (C, restore's own safety snapshot) |
| 35 | N6 (B, `removed-by: pruneDrafts`) |
| 22 | N5 (A on a reopen after 15 days; 18 via close, 4 via the earlier-drafts reopen) |
| 12 | defect 4 alone (and 15 together with defect 2 in the same step) |
| rest | the same classes two or three at once in one step; N2/N4 also reached through the conflict bar's Overwrite of a restore |

The soak test itself FAILS on this base, as it should: it fails on any failure that is
not one of the listed six (here N1–N6).

## Proof 5 — the list, the rules and the fixes

- With the list in place (rules `today`): hunt 60/60, replays 14/14 — green.
- With `KNOWN_DEFECTS` emptied (rules `today`): **18 failed, 56 passed** — exactly the 12
  listed seeds (121, 123, 6, 18, 67, 96, 195, 421, 50, 63, 10, 11) and the six replays.
- With rules `agreed`, the list emptied **and scratch stand-ins for the six fixes**
  (applied locally, never committed): **74/74 pass**. The stand-ins, so the fix
  builders can compare: (1) "Save, then restore" sends `keepVersionId` = the version;
  (2) Ctrl+S does nothing when nothing is unsaved; (3) a dirty restore whose kept copy
  cannot be written stops with an error, nothing restored; (4) the copy's design writes
  carry `expectedUpdatedAt` = the revision this operation was last given (the create's,
  then each write's), never the resume `GET`'s; (5) a save passes over only the offers
  on screen and keeps the rest listed; (6) a failed draft write evicts nothing.
  A 600-seed run under those stand-ins and `agreed` showed none of the six classes; what
  remains is N1–N6.

**When the fixes land:** in `lost-work/known-defects.ts` set `SERVER_RULES = 'agreed'` and
empty `KNOWN_DEFECTS`. Nothing else is listed anywhere.

## Proposed rulebook text (for the Lead to add to the "Editor invariants" list)

> 6. *Work is never lost without the operator's word.* Unsaved work that the editor
>    replaces or leaves (a restore, a reload of the saved copy, a recovery draft, a
>    copy, a reopen) is afterwards on the server, in History, or in a copy on this
>    device that the editor offers; a stored copy leaves only by the operator's hand or
>    by age; History is spent only on real saves; nobody's saved work is overwritten
>    before the operator is asked; "nothing unsaved" means the canvas is the saved
>    copy; and no stored copy is hidden. A change to saving, restoring, drafts or
>    copies adds its control or fault to the hunt
>    (`apps/web/src/components/template-builder/__tests__/lost-work-hunt.test.tsx`;
>    how: `docs/handoffs/2026-12-14-work-is-never-lost-model.md`, "Adding to the hunt").

## Adding to the hunt (one page)

Everything is in `__tests__/lost-work/driver.tsx`.

**A new operator action** (a new button that saves, restores, copies, discards…):

1. Add a variant to the `Action` union — plain data only (numbers in `0..1` to pick
   among what exists when it is played; an `answers: Answer[]` list if it opens dialogs).
2. Add its words to `describeAction` (the report reads like an operator's steps).
3. Give it a weight in `nextAction`, gated on what `Visible` shows (add a field to
   `Visible` if the generator needs to see something new, e.g. a new bar).
4. Play it in `play()` **through the real control**: find it by role and visible text
   (`byText(root, 'button', /^Label$/)`), click it with `clickEl`, then
   `answerDialogs(world, a.answers)`. If it acts on an offer or a version, record the
   React key of the row (`reactKey(row)`) in `world.handledKeys` / `world.restoreTargets`
   so B and C know it was the operator's hand.
5. If it replaces the canvas, A already covers it. If it ends in a write, D already
   covers it (writes go through `World.net`). If it is a read that the operator asked
   for (like "Reload theirs"), add its action name to the `known` rule in `World.net`.
6. Run a probe (`LOST_WORK_SEEDS=300 LOST_WORK_STEPS=40`), read every new failure, and
   either fix the product (another branch), or — when the behaviour is legitimate — add
   a written exception to the check with its reason and list it in a handoff.

**A new fault**:

- Network: add the target to `NetTarget` and route it in `World.net` (every request
  passes through `net(kind, templateId, fn)`; a fault is taken from `world.faults` by
  target). New kinds (a delayed answer, a duplicate answer) go in `net` too.
- Storage: add a mode to `StorageMode` in `pretend-storage.ts` and its rule in `setItem`.
- An API rule: add it to `pretend-server.ts` with the API function it stands for, add a
  row to the table above, and pin it in `lost-work-pretend-world.test.ts` (both rule
  sets where they differ).
- Another person or device: an action that calls the pretend server directly (like
  `otherSaves`) or the real draft functions (like `tab2Edit`).

**A new promise**: add it to `check()` with a letter, tags that say why, and a control in
`lost-work-replays.test.tsx` with the product line whose removal breaks it.

Then pick CI seeds again: one plain run over a range at 40 steps; a seed joins
`DEFAULT_SEEDS` only if it passes (or fails with exactly one listed defect).

## Checks run before pushing

- `pnpm --filter web exec tsc --noEmit` — exit 0.
- Whole web Jest suite (`pnpm exec jest --ci --maxWorkers=2` in `apps/web`, workspace
  packages built first): **884 suites, 13 328 tests, all passed** (364 s), with the
  known list in place. Of those, `lost-work-hunt.test.tsx` 26.0 s, replays and
  pretend-world under 3 s each.
- The two files that read the list, without it: 18 failed / 56 passed, exactly the 12
  listed seeds and six replays (Proof 5). (The rest of the suite does not read it.)
- eslint on every file changed — clean (0 problems).
- `node scripts/check-rulebook.cjs` — PASS, no offences.
- Determinism: three default runs, byte-identical reports (Proof 4).
- Not run: Playwright / WebKit (no UI change), the API suites (no API change).

## Open decisions for the Lead

1. Exceptions 1–9 above.
2. N1–N6: defects to fix, or exceptions to write in. N6 is a deliberate rule today.
3. Whether `agreed` should also protect the version a **restore** restores from its
   own safety snapshot (N4) — the task's agreed rule names only the save.
4. The soak is not wired into a workflow (no CI change was allowed); a nightly job with
   `LOST_WORK_SEEDS=2000` would keep looking for new classes.
