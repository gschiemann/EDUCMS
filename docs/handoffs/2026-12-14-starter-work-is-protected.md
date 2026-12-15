# 2026-12-14 — A starter's edits are protected; Ctrl+S in Preview sends nothing; the selected Properties section stays readable

Branch `claude/starter-work-is-protected`, cut from `master` at `e5206fd`, with
`claude/history-recovery-copies-keep-work` (pull request #478) merged in at
`3ba1984` before item A was built. Web only: no schema, migration, API, CI
workflow, dependency, emergency, player or `apps/player` change. No baseline
file touched (`.a11y-baseline`, `apps/web/scripts/a11y-warning-baseline.json`
unchanged). No new user-facing string.

Each item has a test written from the steps that show the defect, failing on the code as
it was for the stated reason; the red and green numbers are below.

---

## A — edits to a starter disappear when its copy fails

### Root cause

A starter (`template.isSystem`) cannot be saved in place; Ctrl+S and "Save to
my templates" run `handleCustomize` → `handleSaveAs`. Every protection for
unsaved work returned early for a starter, on the old reasoning that "system
presets aren't editable": the drafts effect (no offer on reopen, no other-tab
detection), the autosave scheduler (nothing written to the device), the
`beforeunload` effect (no "Leave site?"), `handleBack` (left silently, both
Back buttons), `handleDiscard` and the toolbar's Discard (hidden), the
other-tab notice and the backup-failed notice (hidden). While the copy
succeeded nobody noticed; when it failed, the edit lived only on the canvas.

The `beforeunload` effect also returned while `previewMode` was on ("no edits
happen there"), so edits made before Preview were unprotected while it showed.

### What changed

| File | Change |
|---|---|
| `apps/web/src/components/template-builder/BuilderShell.tsx` | The early returns above are gone. Drafts are read and written under `draftsId` (below) everywhere the shell used `template.id` for a draft. The leave prompt reads the store's `isDirty` and nothing else. Discard is offered for a starter (asks, then puts the starter back as published; no write). The backup-failed notice's Save is "Save to my templates" for a starter. After a successful copy of a starter, the starter's draft is removed only when the copy holds every edit (the edit revision written equals the current one); edits that landed after the last write still go over as unsaved work and the starter's draft stays. |
| `apps/web/src/components/template-builder/draft-sessions.ts` | New `draftsIdFor(templateId, { isSystem, tenantId, userId })`, `draftOwner`; `owner` on a draft; `listDrafts` / `countDrafts` / `offerableDrafts` take the reader's owner; `pruneDrafts` counts per design and owner. |
| `apps/web/src/components/template-builder/KeptOnDevice.tsx` | Lists and counts only the reader's own entries (and un-owned old ones). |
| `apps/web/CLAUDE.md` | Invariant 8 now says a starter is no exception, names `draftsIdFor`, and that the leave prompt depends on unsaved work alone. |

### How drafts are keyed, and the shared computer

Drafts live in this browser's localStorage under
`educms_builder_draft_<id>::<writing session>` (plus `::kept-<ms>` for kept
copies). Before this change `<id>` was the template id and nothing in a draft
said whose it was.

- **A starter:** its id is the SAME for every account on every tenant, so a
  starter draft keyed by template id alone would offer one school's work to a
  person of another school on a shared computer. Starter drafts are kept under
  `<starterId>~tenant-<tenant>~user-<user>` (`draftsIdFor`; the tenant is the
  builder's own route `schoolId`, so one browser holding two tenants keeps
  them apart).
- **A tenant's own template: the same leak applied, and is closed without
  re-keying.** Two people of one school on one browser profile who can both
  open a template were each offered the other's unsaved draft of it (proof:
  the test "a template of the tenant's own: user A's work … is not offered,
  listed or counted for user B" fails when the owner check is removed — the
  behaviour on `master`). Every draft now records `owner` = `<tenant>/<user>`
  (`draftOwner`), and the recovery bar (`offerableDrafts`), "Kept on this
  device" (`listDrafts`, `countDrafts`) skip a draft whose owner is another
  person. Keys are unchanged, so every draft already on a device is still
  found; a draft written before owners existed cannot be attributed and stays
  visible to whoever opens the design, as before.
- **Prune and the room-making write:** `removeDraftRubbish`
  (`draft-storage.ts`) and the age rule remove only unreadable entries and
  drafts their owner was shown and saved past — nothing anyone else does
  changes that. The per-design count in `pruneDrafts` now counts per design
  AND per owner, so one person's drafts never push another's out (the test
  "B filling the store does not push A's passed-over draft out" fails without
  it).
- Unsaved work nobody answered still has no age and no count, for a starter as
  for any design (invariants 7 and 8).
- **Nobody known yet is not "unknown somebody".** The account can arrive after
  the first render: a remembered session restored from the HttpOnly cookie
  sets the token first and the user later, and a failed `/me` leaves it
  empty. Drafts made in that window record NO owner (visible to whoever opens
  the design, like drafts from before owners), and a starter's are filed
  under the starter and the route's spelling of the tenant,
  `<starter>~tenant-<label>`. A known person also reads that id under every
  spelling of their own tenant (`draftsIdsToRead`: their tenant id, their
  tenant slug, the route segment), so the work is offered to them and never
  to a person of another tenant. When the person becomes known in the middle
  of a session, the session's draft is rewritten under their id and owner,
  read back, and only then is the old one removed; the autosave scheduler is
  no longer re-made on that change (a pending write used to be dropped with
  it) — it reads where to write at the moment it writes.
- **One tenant, two spellings.** The builder's route segment can be the
  tenant's slug, an old slug (until `TenantUrlCanonicalizer` re-labels it) or
  an id (`canonicalTenantPath` accepts `other.id === segment`). A known
  person's key and owner therefore use the account's own `tenantId`, never
  the route; the route's spelling is used only to find no-person drafts.

### Red, then green

Unit — `apps/web/src/components/template-builder/__tests__/starter-unsaved-work.test.tsx`
(real BuilderShell, store and draft storage; API hooks record every write):

- On `master` code: **7 failed, 2 passed** of the first 9 — no draft written,
  no leave prompt, Back did not ask, no offer after reopening, no prompt after
  a failed copy, no prompt in Preview (a custom template and a starter).
- On this branch: **25 passed** — the 9, plus, for a starter AND for a
  tenant's own template: user A's work on a shared browser is not offered,
  listed or counted for user B, survives B's prune, and is offered to A again;
  the same person in another tenant is not offered a starter's work; B's
  drafts do not push A's passed-over draft out of the count; a draft from
  before owners stays visible; a tenant's own template keeps its old key;
  Discard on a starter asks and writes nothing to it; "Kept on this device"
  opens from the starter notice with a passed-over copy and no offers (and
  there is no link with nothing kept); work edited while nobody was signed in
  is offered to user A once A signs in (a starter and a tenant's own
  template); a person becoming known mid-session takes the session's work
  with them, whether its draft was written or still pending, and nothing is
  left under no one; one tenant under its slug and its id finds the same
  starter work (known person, and no-person work); no-person work of one
  tenant is not offered to a person of another.
- On `1ce6ad3` (before these two rules) 6 of those 7 fail; the seventh, the
  other-tenant guard, held already. Re-making the autosave scheduler on the
  change fails the "still pending" case alone.
- Each sharing rule is shown to bite by removing it: no owner check (the
  `master` behaviour for a tenant's own template) → the tenant's-own case
  fails; prune counted per design only → the count case fails. Removing the
  tenant from the starter key alone leaves the tests green, because the owner
  check (which names the tenant) closes the same gap: either rule is enough.
- "Try again" after a 503 (one create operation, one idempotency key, the
  copy holds 13 %, no write to the starter) passed before and after: the retry
  itself was already right. Its test needs the create answer to carry
  `createdAt === updatedAt`, as the API's does, since the merged copy-revision
  rule (invariant 10) only trusts a repeated create that nobody has written.

Browser — `apps/web/tests/e2e/builder-starter-unsaved-work.spec.ts` (the copy
request answers 503 because the test says so; no delays):

- On the code before the fix (BuilderShell and draft-sessions from `3ba1984`):
  **6 failed, 2 passed** across Chromium and WebKit — refresh showed no
  `beforeunload` dialog (`[]` instead of `['beforeunload']`), Back by the arrow
  and by Close asked nothing. "Try again" passed in both.
- On this branch: **4 passed in Chromium, 4 passed in WebKit** — refresh asks,
  the reopened starter offers the work, Restore puts the heading back at 13 %;
  both Back buttons ask and "Keep editing" stays; "Try again" makes ONE
  template (two POSTs of one operation) holding 13 %, and the server log has no
  request to the starter's id.

### Sibling table — every `isSystem` branch in the builder

| Where | What it skips | Now |
|---|---|---|
| `BuilderShell` drafts effect | offers on open, other-tab presence | **changed**: runs for a starter (test: "reopening the starter … offers") |
| `BuilderShell` autosave effect | the device copy | **changed** (test: "written to this device") |
| `BuilderShell` `beforeunload` | the leave prompt | **changed**, and no longer skipped in Preview (tests: "a refresh …", the three Preview tests; e2e refresh) |
| `BuilderShell` `handleBack` | the Back question | **changed** (unit "Back asks"; e2e arrow and Close) |
| `BuilderShell` `handleDiscard` + toolbar `onDiscard` | Discard | **changed** (unit "Discard on a starter") |
| `BuilderShell` other-tab notice | "open in another tab" | **changed**: shown for a starter (same presence code; not separately tested) |
| `BuilderShell` backup-failed notice | "could not keep a copy" | **changed**: shown; its Save is "Save to my templates" (not separately tested) |
| `BuilderShell` Ctrl+S | in-place Save | still `handleCustomize` — right |
| `BuilderShell` `useTemplateVersions` / usage summary | version history, "used on N screens" | unchanged — a starter has no versions or screens of the operator's; right |
| `BuilderShell` History panel's "Kept on this device" button | — | the History button stays hidden for a starter (it has no versions of the operator's); **changed**: the starter notice now carries "Kept on this device (N)" whenever the device keeps anything for that starter and person, so a passed-over or replaced starter copy is always reachable (invariant 8). Reuses the `historyKept` string; the list itself takes focus and closes on Escape as before. Test: "a starter with one passed-over copy and no offers: the list opens from the starter notice and shows it" — fails on `5be366e`, passes now |
| `BuilderShell` starter banner | — | unchanged — right |
| `BuilderToolbar` (`isSystem`) | Save, Save as copy, History, Put on screen; shows "Save to my templates" | unchanged — right; "Save to my templates" is `handleCustomize`, the same path as Ctrl+S (covered by the "Try again" tests) |
| `BrandKitPanel` (`isSystem`) | brand scrape, logo placing (with a note) | unchanged — it refuses those edits on a starter; not a protection issue |
| `PropertiesPanel` (`!t.isSystem`) | lists only own templates as link targets | unchanged — right |
| Mobile/touch builder | — | not affected: there is no separate shell; `apps/web/src/app/[schoolId]/templates/builder/[id]/page.tsx` mounts the one `BuilderShell` (search: `grep -rln "BuilderShell" apps/web/src/app`) |
| The Back question's "Save to my templates" | — | the Back question is a plain confirm (Leave / Keep editing) with no save choice, on a starter as on any template |

---

## B — Ctrl+S still saved while Preview was open

### Root cause

In BuilderShell's window key handler the `mod && key === 's'` branch sat
above the Preview lock (`designEditingLocked`) and the overlay lock, so it
saved (and Ctrl+Shift+S opened "Save as copy", and on a starter made a copy)
behind the fullscreen Preview and behind any dialog, menu or popover.

### What changed

| File | Change |
|---|---|
| `builder-shortcuts.ts` | `BUILDER_SHORTCUTS` — every shortcut the builder knows, with the key presses that reach the handler and a kind; `isSaveShortcut`. |
| `BuilderShell.tsx` | Ctrl/Cmd+S and Ctrl/Cmd+Shift+S are still prevented at once (the browser's "save page" never opens) and acted on only below both locks. The Keyboard shortcuts dialog renders `BUILDER_SHORTCUTS` (same rows and text as before). |

Delete protection and focus return are as they were. After Preview closes the
design is still unsaved and Ctrl+S saves it (tested in unit and browser).

### Red, then green

- Unit — `__tests__/BuilderShell.preview-keyboard.test.tsx`: a table of every
  press in `BUILDER_SHORTCUTS` (30 presses) × {fullscreen Preview, store
  preview mode, behind a blocking dialog}; each asserts no change to zones,
  meta, dirty flag, edit revision or history, no write of any kind, no name
  dialog, no shortcuts dialog, and `defaultPrevented` for the save keys. A
  last test reads the handler's source and fails on a key it reads that the
  list does not carry. On `master` code: **17 failed, 85 passed** (every save
  row in all three settings, the starter case, "after Preview closes …").
  On this branch: **116 passed** together with `BuilderShell.overlay-keyboard.test.tsx`.
- Browser — `tests/e2e/builder-overlay-shortcuts.spec.ts`, new test: heading
  12 → 13 %, focus the Preview button, open it with Enter, Ctrl+S and
  Ctrl+Shift+S (both prevented), Escape → focus is back on the Preview button,
  the design is unsaved, Ctrl+S makes exactly one document PUT, after Preview,
  holding 13 %. On `master` code: **failed in Chromium and WebKit** (the "Save
  as copy" dialog opened in Preview). On this branch: that spec and
  `builder-preview-rotation.spec.ts`, **14 passed** (both engines).

### Ctrl+S with focus inside a board's iframe (described, not changed)

The key never reaches the builder: a board is a sandboxed, null-origin
iframe, its keydown is dispatched in the frame's own window, and no shim
forwards keys (`grep -n keydown apps/web/scripts/inject-shim-v2.cjs
apps/web/scripts/inject-click-shim.cjs apps/web/scripts/inject-media-controls.cjs`
finds nothing). So nothing is saved, and the browser's own "Save page as"
opens (in Preview and in editing alike). Forwarding the key from the shim is a
board change (re-run injectors, posters, `POSTER_VERSION`), left for a
decision.

---

## C — the selected section's small label was below 4.5 : 1

### Root cause

The selected section (`[data-field-section].is-active-section` in
`apps/web/src/app/globals.css`) gets an indigo tint, and for 1.4 s the pink
pulse (`.aw-section-flash`: a gradient plus an animated background colour)
under its text; the text kept its colour. Measured on `master` code by the new
sweep, 950 sections of 96 widget types, the same in Chromium and WebKit:
slate-500 labels 4.29 : 1 at rest (axe 4.27) and 3.38 : 1 at the pulse's start;
slate-400 hints 2.37 : 1 at rest; the indigo headings 4.02 : 1 at rest
(3.27 at the start); one indigo-600 link 4.49 : 1 at the start. 6,578 findings
in Chromium, 6,552 in WebKit (axe and computed together), none unmeasured.

### What changed

`apps/web/src/app/globals.css` only: inside a selected section, slate-400 and
slate-500 text is drawn in slate-600, indigo-500 and indigo-600 text in
indigo-700, with no colour transition (a link's 150 ms transition showed the
paler colour at the moment of selection). Tint, ring, side bar and pulse are
unchanged, so the selected state looks the same apart from that text being one
or two steps darker.

### The test

`apps/web/tests/e2e/properties-active-section-contrast.spec.ts` — one variant
of every widget type (`tests/e2e/fixtures/properties-widget-types.json`, kept
equal to the widget registry by
`src/components/template-builder/__tests__/properties-widget-types-fixture.test.ts`,
the selection rule of `properties-focus-blur-sweep.test.tsx`), in 8 shards.
Each `[data-field-section]` is selected through the app's own
`template-edit-field` event; the pulse animation is paused at 0, half and end,
then the pulse class is removed (what the app's 1.4 s timer does) for "at
rest". Each moment is measured by axe-core's color-contrast rule AND computed
from the painted colours (any CSS colour normalised through a canvas; every
background layer composited from the page down; a gradient at its most opaque
stop; element opacity). Sections that re-render before they are measured are
listed as failures, never skipped (none were). Ten widget types render no
`[data-field-section]` (BACKGROUND, CELEBRATION, CHART, CORPORATE, EMPTY,
HEALTHCARE, HOSPITALITY, LIVE_DATA, RETAIL, WORSHIP) — nothing of theirs can
be selected.

Green: see "Run numbers".

---

## Run numbers (this branch, this machine)

| Run | Result |
|---|---|
| `pnpm --filter web exec tsc --noEmit` | exit 0 |
| Whole web Jest suite (`pnpm exec jest --silent --maxWorkers=3`) | 889 of 890 suites passed, 13,342 tests passed, 0 failed. The 890th (`celebration-real-screen.test.tsx`) was killed by the kernel for memory (the dev server shares this container) before it ran; run alone it passes. Earlier full runs lost other suites the same way (`BuilderShell.preview-keyboard`, a 5 s timeout in `LanePadSection`); run alone, those four suites pass: 286 tests. |
| Every `tests/e2e/builder-*.spec.ts` (33 files), Chromium + WebKit | 427 passed, 2 skipped, 1 failed: the alignment-agreement test in `builder-text-fixes.spec.ts`, in Chromium (a colour input over the Align button). It fails the same way on `master` at `e5206fd` and on `3ba1984`, so it predates this branch; not changed here. |
| `properties-active-section-contrast.spec.ts`, Chromium + WebKit | 18 passed: 950 sections per engine, 0 findings (axe and computed), 0 unmeasured |
| `builder-starter-unsaved-work.spec.ts` | 4 passed in Chromium, 4 passed in WebKit |
| After per-owner drafts (merged with `master` at `5dd06e9`): every Jest suite in `src/components/template-builder/__tests__/` | 149 suites, 1,782 tests passed; `tsc --noEmit` exit 0 |
| After per-owner drafts: `builder-starter-unsaved-work`, `builder-recovery-copy-before-replace`, `builder-recovery-safety`, Chromium + WebKit | 30 passed |
| `properties-widget-types-fixture.test.ts` | passed (fixture equals the registry: 96 widget types) |
| `node apps/web/tools/check-i18n-parity.cjs` | OK (9,116 keys in en, es, zh) |
| `node apps/web/tools/check-mobile-perf.cjs` | OK |
| `node apps/web/tools/check-inset-serialization.cjs` | OK (0 confirmed landmines) |
| `node scripts/check-rulebook.cjs` | PASS |

The browser runs used `playwright.sandbox.config.ts` against `next dev` on
:3100 with `NEXT_PUBLIC_API_URL=http://api.invalid/api/v1`.

---

## Decisions for the owner

1. **A starter now asks before you leave it with changes** (Back, Close,
   refresh, closing the tab), shows Discard, and offers its unsaved changes
   back when it is opened again on the same device by the same person. Before,
   a starter left silently.
2. **Ctrl+S does nothing while Preview is open or a dialog, menu or popover
   has the keyboard** — including a key pressed inside a bottom-bar popover or
   the AI "Review" card, where it used to save. The browser's own save dialog
   still never opens.
3. **The selected section's grey and indigo text is one or two shades darker**
   while it is selected.
4. **A tenant's own template: drafts are now per person on a shared
   browser** (owner recorded in the draft, keys unchanged). Drafts written
   before this change name no owner and stay visible to anyone who opens the
   design, as before; they go when answered.
5. **A starter's notice shows "Kept on this device (N)"** whenever this
   device keeps something for that starter and the person signed in — the
   History panel, where the list lives for other designs, does not exist for
   a starter. N counts this session's own draft too, so it appears after the
   first edit.
6. **Ctrl+S inside a board's frame opens the browser's "Save page as".**
   Forwarding it is a board-shim change.
7. **Brand colours:** the darker indigo comes from `--color-indigo-700`. A
   tenant brand sets indigo-500, -600 and -700 all to `--brand-primary-strong`,
   so under a custom brand the darkening does nothing for indigo text; its
   contrast then depends on the brand colour. The sweep runs on the default
   brand.

Screenshots (Chromium, the TEXT widget's first selected section, at rest):
`docs/handoffs/img/2026-12-14-selected-section-before-chromium.png` (`master`)
and `docs/handoffs/img/2026-12-14-selected-section-after-chromium.png` (this
branch) — the "Set up AI" link goes from a pale grey to slate-600; nothing
else on the section moves. Items A and B change behaviour, not looks: a
"Leave site?" / "Unsaved changes" question where a starter used to leave
silently, and nothing happening on Ctrl+S in Preview.
