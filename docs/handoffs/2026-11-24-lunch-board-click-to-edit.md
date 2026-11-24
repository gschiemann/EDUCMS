# 2026-11-24: elem-lunch-v3 "click-to-edit wrong" was the check reading before the board's report arrived

Branch `claude/lunch-board-click-settle`, cut from `origin/master` at cb0b052c1. Four commits: the fix; a repair round after the first three independent reviews; and two record-only rounds, after the second three reviews and after a document-accuracy review of the third commit (each changes this handoff and one script comment, no behaviour change). The "Review" sections are at the end. Test harness only: three scripts under `apps/web/tests/cross-browser/`. No board, no shim, no product code, nothing on the emergency path.

## Situation

The CI job "WebKit · Holiday bridge + sports celebration pack" (`.github/workflows/cross-browser.yml`, `pnpm --filter web run test:cross-browser`) failed once on PR #357 head f2cfe0332 with:

```
✗ elem-lunch-v3.html landscape editor contract: click-to-edit wrong: [{"type":"educms-field-click","key":"menu.title","kind":"text"}]
```

The check clicks `menu.title`, then the lead photo (`choice.0.photo`), and expects one `educms-field-click` report for each. Only the title's report was in the list it read. #357 changes only /panic. The job passed on its single re-run, on #357's previous head, on #355 and on #358.

## Root cause

`k12-menu-bridge.cjs` waited a fixed `delay(40)` after each `postMessage` and each click, then read `window.__menuMessages` or the DOM. The board receives messages and answers by `postMessage`, which the browser delivers as a later task. When the page's main thread stalls, the check's next `page.evaluate` can run before that task, so it reads before the board has handled the message or before the board's report has arrived.

- **Observed** at the unhide site in the same block, with no injection: on one CPU the `educms-overrides` unhide was handled 297 and 307 ms after it was posted, and the check failed "unhide via educms-overrides failed" (16 of 340 runs of the master code, 4 more of 100 in the repair round).
- **Inferred** at the click site, where CI failed. The CI run left no trace. At master's 40 ms wait the exact CI message reproduced here only with a main-thread stall injected after the photo click; in every such run the board had hit the right element and sent both reports, and the read ran first. The trigger is a main-thread gap that follows the photo click itself: the repaint for the editor's hover outline on the filtered 27 MP stress photo (confirmed below). On 2 and 4 CPUs (the shape of a CI runner) a gap of 18-45 ms starts between 5 ms before and 15 ms after the photo click in most runs (103 of 120 without CPU hogs). In a few runs it starts before the photo report is delivered and holds the report back: by 20-22 ms in 5 of 120 runs without CPU hogs, and by 24-29 ms in 3 of 200 runs with them (8 of 320 runs in all). The check reads about 42 ms after the click, so here the race happens but never by enough. With only the check's post-photo wait cut from 40 to 10 ms, the exact CI message appeared with no injection (2 of 150 runs); at 20 ms it did not (0 of 150). The CI failure is attributed to this click-time gap running past about 42 ms on the runner. **That last step is extrapolated, not reproduced**: no run here failed at the click at master's 40 ms wait without injection. See "What paused the page at the click" below.

The CI failure is a **test-harness defect**. The board's click-to-field path has no defect (evidence below). Separately, the round-2 product review confirmed a **pre-existing product defect** in the template builder that did not cause this failure: after a tab switch, the Properties panel does not jump to the clicked field (it never shows the wrong field). It is fixed on its own branch, `claude/builder-field-jump`, for a separate pull request, not here; see "A confirmed product defect…".

## Evidence

All runs: WebKit 26.4 (Playwright 1.59.1, browser revision 2272, the repo pin), this sandbox (4 CPUs, 16 GB). Every Playwright run went through the machine-wide lock (`heavy.sh`). The runners are scratch files, never committed, in the session scratch directory under `test-rootcause/lunch/runner/`:

- `focus.cjs` extracts the `CHOICE_BOARDS` editor-contract block **verbatim** from a given copy of `k12-menu-bridge.cjs` at run time and runs it for `elem-lunch-v3.html` landscape only, `ITER` times. `SRC=` picks the copy: the saved `origin/master` script (byte-identical, checked with `cmp` against `git show origin/master:…`) or a copy of the working tree.
- `make-vers.cjs` writes copies of the three scripts at `origin/master` ("master"), at this branch's first commit 3b5e7c723 ("c1") and from the working tree ("new"). The copies differ from their source only in resolving `public/` and `@playwright/test` by absolute path and using their own ports. Running "master" is running the branch with the fix reverted: that is the negative control.
- `fault2-preload.cjs`, a `node -r` preload: `CHROMIUM_1243=1` points Chromium at the preinstalled headless shell 1243; `POST_DELAY_MS=N` delivers every `window.postMessage` N ms late (in a top-level page the board's `parent.postMessage` is the same function, so its reports are late too); `MUTANT=<id>` injects one of the product mutants listed under "Mutation check".
- `diag-hook.js` (with `DIAG=1`): a passive recorder of every mousedown / mouseup / click with target and `elementFromPoint`, every `postMessage` on the send and receive side, and the check's own read. `STALL_MS` keeps the main thread busy for that long from a zero-delay timer queued right after the photo click is handled.

```
REPO=<worktree> SRC=<copy> ITER=20 DIAG=1 STALL_MS=150 PORT=8791 heavy.sh node runner/focus.cjs
REPO=<worktree> SRC=<copy> ITER=100 PORT=8791 heavy.sh taskset -c 0 node runner/focus.cjs
REPO=<worktree> SRC=<copy> ITER=20 POST_DELAY_MS=150 PORT=8791 heavy.sh node -r runner/fault2-preload.cjs runner/focus.cjs
REPO=<worktree> CHROMIUM_1243=1 POST_DELAY_MS=400 heavy.sh node -r runner/fault2-preload.cjs vers/<copy>/gym-media-boards.cjs
REPO=<worktree> CHROMIUM_1243=1 MUTANT=G5 heavy.sh node -r runner/fault2-preload.cjs vers/<copy>/gym-media-boards.cjs
cd apps/web && heavy.sh node tests/cross-browser/k12-menu-bridge.cjs
```

### Red: unmodified origin/master

| condition | failed / runs | message |
|---|---|---|
| idle machine | 0 / 100 | |
| one CPU (`taskset -c 0`) | 6 / 100, 5 / 100, then 4 / 100 in the repair round | all `unhide via educms-overrides failed`: the same race at the other `delay(40)` in this block |
| one CPU, with a 4 ms in-page heartbeat | 2 / 40 | same |
| one CPU, recorder + heartbeat (round-2 mechanism review) | 3 / 60 | all `unhide via educms-overrides failed` |
| 2 CPUs, recorder + heartbeat (round 2) | 0 / 60 | none; the photo report was held back 21-22 ms in 3 runs |
| 4 CPUs (unpinned), recorder + heartbeat (round 2) | 0 / 60 | none; held back 20 ms in 2 runs |
| 2 CPUs plus 3 CPU hogs; 2 CPUs plus 2 hogs at nice 5 (round 2) | 0 / 120; 0 / 80 | none; held back up to 29 ms |
| 150 ms stall after the photo click | 18 / 20, 20 / 20, then 19 / 20 in the repair round, 11 / 12 in round 2 | exactly the CI message |
| 1000 ms stall after the photo click | 10 / 10 | exactly the CI message |
| every `postMessage` 150 ms late | 20 / 20 | `unhide via educms-overrides failed; click-to-edit wrong: []` (edit mode arrived after the clicks) |

### Red: scratch copies of master with only the post-photo wait shortened (not master's own wait)

Each copy differs from `origin/master` only on the one `delay(40)` line after the photo click; its unhide site is master's code. 4 unpinned CPUs, no page instrumentation, round 2.

| post-photo wait | failed / runs | message |
|---|---|---|
| `delay(20)` | 1 / 150 | `unhide via educms-overrides failed`, at master's unhide wait: the sibling race is not one-CPU only. No failure at the click site |
| `delay(10)` | 2 / 150 | exactly the CI message, with no injection |

At master's own 40 ms wait the CI message reproduced only with the injected stall; with no injection it took a copy whose post-photo wait was cut to 10 ms. Every natural failure at master's own waits was the sibling `unhide` race: on one CPU, and once in 150 runs on 4 CPUs (in the `delay(20)` copy, whose unhide wait is master's). Both sites fail for the same reason, a fixed wait.

### The mechanism, seen rather than guessed

- **128 clicks over 64 instrumented runs: every click's target was the intended element, and so was `elementFromPoint` at the click point.** That includes all 26 failing runs.
- **In all 26 failing runs, both reports were in `__menuMessages` 500 ms later.** The board sent both. The check read too early.
- Injected stall, iteration 0: the photo report was sent at t = 992 ms and delivered at t = 1160 ms; the check's read ran at t = 1160 ms, ahead of it. Iterations 1 and 2: read 887 / delivered 887, read 880 / delivered 881. When the stall ends, Playwright's evaluate and the queued report are both pending, and the evaluate runs first. So a longer fixed wait would not have fixed this: any wait that ends during a stall loses.
- Natural one-CPU failures: the `educms-overrides` message was delivered 297 ms and 307 ms after it was posted, against a 40 ms wait. In the 38 passing runs it was delivered in 1 ms (median), 9 ms at most.
- Where the load stalls come from: a 4 ms in-page heartbeat while this board loads on one CPU (`runner/probe-gaps.cjs`, 10 loads each) measured a longest main-thread stall per load of 348 ms median (407 ms max) with the check's stress query, and 227 ms median (283 ms max) with the same query minus the `img` overrides. The stress photos are big: `quesadilla.jpg` is 6960 × 3915 (27 MP) and `teriyaki-chicken.jpg` 3840 × 4800. **This is evidence for the unhide site only.** Locally that load stall never reached the click site, which runs about 250 ms later; it is not the measured cause of the click failure.

### What paused the page at the click (mechanism reviews, rounds 1 and 2)

**One CPU (round 1).** A reviewer ran the master code 220 more times on one CPU, with 2 or 4 CPU hogs on it, and the recorder on every run:

- The photo report was delivered within 8 ms of the click in 100 of 100 recorded runs, and the check's read came at least 44 ms after delivery.
- 52 of those 100 runs had a main-thread gap of up to 120 ms starting within a few ms of the photo click. In all 52 the report had already been delivered when the gap began.
- A modelled slow frame (a 150 ms busy `requestAnimationFrame` armed on hover, 60 runs) fired 23-39 ms after the hover, always after delivery.
- The only failures were the sibling `unhide` message (2 / 60, 4 / 100), with the overrides delivery lag bimodal: 15 ms or less, or 553-646 ms.

From those runs, round 1 of this record concluded that the click does not cause the stall that failed CI, and looked for a pause independent of the click. **That holds on one CPU only, and is withdrawn.**

**2 and 4 CPUs (round 2).** The round-2 reviewer ran the same master code on 2 and 4 CPUs, the shape of a GitHub runner, with the passive recorder and a 4 ms in-page heartbeat and no injection (logs: `test-rootcause/lunch/v2m-run/` in the session scratch directory):

| CPUs | runs | runs with a gap starting −5 to +15 ms from the photo click | gap length | photo report held back | check's read, after the click | failures |
|---|---|---|---|---|---|---|
| 2 | 60 | 52 | 21-45 ms | 3 runs, by 21-22 ms | 41 ms or later | 0 |
| 4 (unpinned) | 60 | 51 | 18-34 ms | 2 runs, by 20 ms | 41 ms or later | 0 |
| 2, plus 3 CPU hogs | 120 | 62 | 24-43 ms | 2 runs, by 26 and 29 ms | 41 ms or later | 0 |
| 2, plus 2 hogs at nice 5 | 80 | 61 | 23-40 ms (and one of 49 ms starting 48 ms after the click) | 1 run, by 24 ms | 43 ms or later | 0 |
| 1, for comparison | 60 | 0 (5 runs had one starting 18-35 ms after the click) | 39-43 ms | none (6 ms at most) | 41 ms or later | 3, all `unhide` |

- On 2-4 CPUs the gap can start before the board's report is delivered; on one CPU it never did (the report is delivered within 8 ms there, and in round 2's one-CPU runs the gap started 18-35 ms after the click). Without hogs it did in 5 of 120 runs (about 4 %) and held the report back 20-22 ms; with hogs, in 3 of 200 runs (1.5 %), by 24-29 ms; 8 of 320 runs in all (2.5 %). Without hogs the check reads 41-53 ms after the click, median about 42 ms. In seven of the eight runs where the report was held back the read came 41-46 ms after the click, and in the eighth, a CPU-hog run held back 26 ms, 70 ms after it. So here the race happens but never by enough.
- Shortening only the check's own post-photo wait, in scratch copies of the master script with no page instrumentation at all (4 CPUs, 150 runs each): `delay(10)` gave exactly the CI message in 2 of 150 runs; `delay(20)` gave no failure at the click site (0 of 150; its one failure was the `unhide` race, in the Red table).
- The CI log gives an upper bound on the pause, not its size. Measured from the previous result line to the block's own line (the block collects its failures and prints them at the end, so a failing block runs the same steps as a passing one):

  | run | `elem-lunch-v3` landscape block | `elem-lunch-v2` landscape | `elem-lunch-v7` landscape | v3 longer than v2 / v7 by |
  |---|---|---|---|---|
  | #357, 2026-11-24, failed (job log line 1899) | 0.84 s | 0.78 s | 0.75 s | 0.06 / 0.08 s |
  | #318, 2026-11-14, this block passed | 1.07 s | 0.93 s | 0.96 s | 0.15 / 0.12 s |
  | #327, 2026-11-16, this block passed | 0.93 s | 0.77 s | 0.79 s | 0.16 / 0.14 s |

  The script and the board are unchanged on master since 2026-10-23, so all three runs ran the same block. The failing block was no longer than the same block when it passed, and no further from its v2 and v7 neighbours than in those runs; the v3 block is normally the slowest of the three. That rules out a stall of seconds or of several hundred milliseconds in that block. It neither shows nor sizes a pause of tens of milliseconds: a pause of that size is within the run-to-run spread.

**Attribution.** The CI failure is attributed to this click-time gap running past about 42 ms on the runner: about 1.5 times the longest hold-back measured here (29 ms). **That last step is extrapolated, not reproduced.** At master's 40 ms wait no run here failed at the click without injection: 320 recorded runs on 2-4 CPUs in round 2 and 40 more below, 440 one-CPU runs in round 1 and the 220 starved one-CPU runs above.

**What the gap is: the hover-outline repaint of the filtered lead photo**, confirmed on 4 CPUs while answering the round-2 reviews. The gap starts between 5 ms before and 15 ms after the photo click, which is when Playwright's pointer enters the photo and `armEdit` draws its dashed hover outline round `.lead-photo`, a box with a CSS `filter` (`saturate(.9) contrast(1.03)`) showing the 27 MP stress image (`quesadilla.jpg`). A scratch copy of the round-2 recorder added one init-time stylesheet and measured the master code again, 40 runs each, 4 unpinned CPUs, no injection (`test-rootcause/lunch/v3b-gapcause/` in the session scratch directory; the computed style of the photo was recorded at each click to prove the stylesheet applied):

| variant | runs with a gap starting −5 to +15 ms from the photo click | photo report held back | failures |
|---|---|---|---|
| unchanged board | 34 / 40, 17-30 ms long | 1 run, by 21 ms | 0 |
| `.lead-photo { filter: none !important }` | 0 / 40 | 1 ms at most | 0 |
| hot zones' `outline: none !important` (filter kept) | 0 / 40 | 1 ms at most | 0 |

Either change alone removes the gap, so it needs both: the outline appearing triggers the repaint, and the filter over a multi-megapixel image is what makes that repaint take 17-30 ms. `armEdit` runs only in edit mode, so a screen never draws this outline. The scratch stall hook injects its stall "the way a slow hover repaint of a 27-megapixel photo would", which is what this is, only shorter. Round 1 of this record called that comment wrong, from one-CPU data; that statement is withdrawn.

The click-site attribution is also supported by elimination. The photo click hit the right element and the board reported it:

- A wrong-target photo click would have added a second report with another key: every element overlapping the photo is a `data-field` or `data-imgslot`.
- A click that reported nothing needs the pointer to miss `.lead-photo`: an absolutely positioned 818 × 392 box clicked at its centre; the stamp covers only its top-left, and fonts cannot move it.
- A dead hot zone is indistinguishable from a late report in the master code's output: the dead-zone mutant K3 below prints exactly the CI message on master. The fixed check now tells them apart.

### Can a real operator click a field and get the wrong one? No.

- The board's hot zones are not a geometry map computed once. `armEdit` in the V15 shim puts a capture-phase click listener on every `[data-field]` / `[data-imgslot]` element, with a `closest()` guard so only the innermost zone answers, and for image and video slots the media-controls companion's document-level capture listener answers. Each reports **the clicked element's own attribute**. The browser hit-tests at click time, so a layout change from web fonts or auto-fit moves the element and its listener together. Nothing is computed early and left stale.
- Arming has no gap: the shim posts `educms-ready` on load, `PropertiesPanel.tsx` answers with `educms-edit-mode` (on top of its 0 / 400 / 1200 ms sends), and `applyAll` re-arms on `DOMContentLoaded` if edit mode arrived before the body was parsed.
- The traces above: 128 of 128 clicks hit and reported the intended field.
- Web fonts pending, then loaded (`runner/probe-hit-fonts.cjs`): the board's font files are held for 4 s with `page.route`, edit mode is armed right after `DOMContentLoaded`, and real mouse clicks land at the current centres of the title and the photo. The title's box was 379 × 55 with fonts pending and 349 × 58 after. In 5 of 5 runs both clicks reported `menu.title/text` then `choice.0.photo/img`, before and after the fonts loaded.
- **The way the dashboard really hosts it** (product review, its own probe, `v1-product-probe/probe.cjs` in the session scratch directory): the board inside a `sandbox="allow-scripts"` null-origin iframe, CSS-scaled, with a host page that arms edit mode like `PropertiesPanel`, and real mouse clicks at random points from frame commit through held web fonts and the stress photos decoding. Truth was the hot zone under the pointer, recorded inside the frame; the claim was what the host received. 252 of 252 hot-zone clicks were reported correctly, with none wrong, missed, unarmed or phantom: 103 / 103 at scale 0.7 on 4 CPUs, 74 / 74 on one CPU with the board HTML delayed 2000 ms (past the last 1200 ms arm timer, so only the `educms-ready` re-arm could work), and 75 / 75 at scale 0.43 on one CPU.
- The portrait warning `[["menu.title","clock.time"]]` is the over-budget stress copy wrapping into the clock's box, a warning on purpose (the operator's 2026-08-16 directive keeps the approved geometry). Probe (portrait, stress copy): the overlap is 9 × 11 px at the title's right edge; `elementFromPoint` at its centre and at 81 of 81 grid points over the title answered `menu.title`, and a real click at the overlap's centre reported `menu.title/text`.
- `PropertiesPanel.tsx` (`ExternalHtmlTextEditor`), `ExternalBoardFieldBridge.tsx` and `DirectoryBoardEditor.tsx` act inside the `message` listener on each delivered `educms-field-click`. A report delivered 170 ms late is handled 170 ms late, not lost, and none of the three reads a message list after a fixed wait. The fourth receiver, `BuilderShell.tsx`, does wait a fixed time, and that is a real defect: the next section. It loses the jump to the field, never the field.

### A confirmed product defect (round-2 product review): no jump to the field after a tab switch

**Scope.** In the template builder, a click on a board field made while any tab other than Properties is open (measured starting from the Widgets tab; the code path is the same from every other tab, because `PropertiesPanel` mounts only on its own) switches to Properties but does not jump to the field: the field's row is not scrolled to, focused or outlined. It happened in WebKit on 12 of 15 first clicks with zero added latency, and in both engines on every first click with 100 ms or more added. It never jumps to the wrong field. It predates this branch, and it is **not the cause of the CI failure**: the cross-browser check loads the board in a bare page, with no builder.

**Why.** `BuilderShell.tsx` (its `educms-field-click` effect) switches to the Properties tab and replays the click after a fixed 60 ms. `PropertiesPanel` mounts only when that tab is open, and `ExternalHtmlTextEditor` renders its `[data-edit-field]` rows only after it has fetched and parsed the board. When the replay arrives before that discovery, it finds no row and stops at `if (!row) return`. It is the same class of defect this branch fixes in the harness: a fixed wait after a `postMessage` instead of the readiness signal.

**How it was measured.** The real builder on a local prebuilt production server, with the API mocked the way `homebuilder-image-controls.spec.ts` does it and `elem-lunch-v3.html` as an EXTERNAL_HTML zone. The probe opens the builder, clicks the Widgets tab so Properties unmounts, then clicks `menu.title` in the board's iframe. It records whether the `[data-edit-field="menu.title"]` row existed when the replayed message arrived, and whether the row got its jump outline.

| engine | added delay on the editor's board fetch | first click did not jump |
|---|---|---|
| WebKit 2272 | 0 ms | 12 of 15 (2 of 3, then 10 of 12) |
| WebKit 2272 | 100 ms | 3 of 3 |
| WebKit 2272 | 400 ms | 3 of 3 |
| Chromium headless shell 1243 | 0 ms | 0 of 6 |
| Chromium headless shell 1243 | 100 ms | 6 of 6 |

- In every failing run the row was absent when the replay arrived. At zero added delay it appeared 15-54 ms later in 11 of the 12 WebKit failures, and 114 ms later in one.
- In every run the tab switched to Properties and the reported key was `menu.title`.
- Controls: a second click with Properties already open jumped in 33 of 33 runs, and with Properties open from the start the first click jumped in 9 of 9.
- Chromium passes at zero added delay because the row mounts about 33-45 ms after the click, inside the 60 ms.
- No committed test exercises this path. `openBuilder` in `homebuilder-image-controls.spec.ts` opens the builder with Properties already selected and asserts only that the row's button is visible.
- Limits: one board, one field, one starting tab (Widgets), 33 runs; Chromium was the headless shell 1243, not the pinned 1217; production cache headers for `/templates/` were not checked.
- Probe and logs, in the session scratch directory: `test-rootcause/lunch/runner/v2-product-replay-probe.spec.ts`, and `test-rootcause/lunch/v2-product-probe1.log` (Properties open from the start), `v2-product-probe2.log`, `v2-product-probe3-webkit-d0.log` and `v2-product-probe4-chromium.log`.

**Fix.** On its own branch, `claude/builder-field-jump`, for a separate pull request. When this was written that branch held two commits beyond `origin/master` (431626f45, a test, then 25c1b6f99, the fix); this record does not verify them, and that pull request carries its own evidence. This branch changes no product code.

### Green: with the fix (repair-round code)

| condition | failed / runs |
|---|---|
| 150 ms stall after the photo click | 0 / 20 (master: 19 / 20). The recorder confirms the stall fired in 20 of 20 runs, and the read came after the photo report in 20 of 20 |
| 1000 ms stall after the photo click | 0 / 10 (master: 10 / 10) |
| one CPU | 0 / 100 (master: 4 / 100) |
| every `postMessage` delivered 150 ms late | 0 / 20 (master: 20 / 20) |
| whole `k12-menu-bridge.cjs`, WebKit, natural, from its committed location | all checks passed (65 result lines, the same four stress-copy warnings as CI) |
| whole `gym-media-boards.cjs`, WebKit + Chromium, natural | 96 of 96 checks pass |
| whole `text-style-contract.cjs`, WebKit + Chromium, natural | 42 passed, 0 failed |
| `gym-media-boards.cjs`, every `postMessage` 400 ms late | 96 of 96 pass (master: "96 failure(s) of 96 checks", e.g. `fresh: labels do not say what this state means — "SOURCE NOT CONFIGURED ..."`: the previous state was read) |
| `text-style-contract.cjs`, every `postMessage` 400 ms late | 42 passed, 0 failed (master: 40 of 42 fail; only the two "no uncaught page errors" pass) |

The first commit had the same green under these conditions (0 / 20, 0 / 10, 0 / 200, 0 / 20; the three whole scripts green; both 400 ms runs green). Chromium here is the preinstalled headless shell 1243, not the pinned 1217, which this sandbox does not have. WebKit is the pinned 2272.

### Negative control: only the fix reverted

The "master" copies are the branch's scripts with the fix reverted, run from the same place with the same preloads; their numbers are the "master" figures in the table above (19 / 20, 10 / 10, 4 / 100, 20 / 20, 96 of 96 failing, 40 of 42 failing). In the first round the same control was done in the worktree itself (`git checkout origin/master -- <the three files>`, runs repeated, the fix re-applied from the saved patch with an identical diff): 20 / 20, 20 / 20, 3 / 100, 96 of 96 failing, 40 of 42 failing.

### Mutation check: no check observes less than master did

Each mutant makes the board handle a message correctly and then get it wrong a few ms later, or never answer. Injected as an init script, so no board file was touched. Run against the master code, the first commit (c1) and the repair-round code (new):

| mutant | what it does | master | c1 (first commit) | new |
|---|---|---|---|---|
| G5 | gym: an operator text override lands in `[data-mediafield]` 50 ms after the message (the absence check) | 28 failures | **96 / 96 pass: missed** | 28 failures, the same set |
| G6 | gym: 50 ms after a non-fresh media state, every source label says `LIVE · CONNECTED` | 128 failures | 13 failures (only where a previous state's mutant timer landed before the next read) | 128 failures, the same set |
| T3 | text-style: 50 ms after a style override, the field's inline style is wiped | 36 of 42 fail | **42 / 0 pass: missed** | 36 of 42 fail, the same set |
| K1 | k12: 20 ms after the live unhide, `side.2.name` is hidden again | 5 / 5 fail | **0 / 5: missed** | 5 / 5 fail |
| K2 | k12 Menu Lab: 20 ms after a click on the video slot, `playbackRate` resets to 1 | fails | **passes: missed** | fails |
| K3 | k12: a dead hot zone (clicks on `choice.0.photo` never reach the board) | fails with exactly the CI message, in 1.5 s a run | n/a | fails with the CI message plus `(no educms-field-click at all within 5 s of clicking choice.0.photo: a hot zone that never answered, not a late report)`, in about 6 s a run |

The test-integrity review found G5. The same narrowing was at four more sites (G6, T3, K1, K2): the first commit read as soon as the board had handled the message, so it watched the board for less time than master had. The repair round keeps master's window **after** the signal at every site where master had one. Every read now happens after the real signal and no sooner than master read it, and the failure sets for G5, G6 and T3 are identical to master's.

The review's own product mutants (M1-M5, K6, G1, G3, G4, T1, T2) were all killed by the first commit. They were not re-run on the repair round: each is a permanent breakage, and the repair round only adds waits after the signal, which cannot make a permanent breakage pass. Its note for whoever runs a mutation check next: removing `[data-imgslot]` from `armEdit`'s selector is **not** a valid mutant for image slots. The media-controls shim owns those clicks, so behaviour does not change and the test rightly stays green.

## What changed

`apps/web/tests/cross-browser/k12-menu-bridge.cjs`
- `postToBoard(page, message, { observeMs })` posts from inside the page and resolves when a listener added after the board's listeners sees the message. Listeners run in the order they were added, and the shim applies every message synchronously inside its listener, so by then the board has handled it. It uses no page timer, so it also works under `page.clock`. Then it waits `observeMs`, the window master waited before its read; that is no longer a delivery wait but the period the check observes the board for.
- `clickAndAwaitReport(page, click)` arms a one-shot listener for the next `educms-field-click`, performs the click, waits for that report and returns whether it came. `clickEachAndAwaitReports(page, steps, { observeMs })` runs a list of labelled clicks that way, then keeps master's window, and returns the labels that never reported. A click-to-edit failure appends `noReport(...)` to the same `click-to-edit wrong: […]` line, so CI's log search still matches and a failure now says "never reported" (a dead hot zone) apart from "reported the wrong key or kind".
- The waits are bounded at 5 s of Node time (`BOARD_MESSAGE_BOUND_MS`). That only matters when a message never arrives: the unchanged assertions then fail as before instead of the job hanging. A dead hot zone therefore fails about 5 s later than it used to (K3: about 6 s a run against 1.5 s; a review's whole-script run with a dead zone on three boards took 2 min 45 s against 42 s). A slow red run is a dead hot zone, not a hang.
- **A deliberate change:** the check used to fail a report that arrived more than about 40 ms after the click; it now waits up to 5 s for it. The real host acts on each report whenever it is delivered (see above), so a report that is late but under 5 s is not a defect.
- Matching is on the message type only. That is sound because every wait is awaited before the next click and each click yields exactly one report (`armEdit`'s innermost-zone guard plus `stopPropagation`; the media-controls shim's `stopImmediatePropagation`; the `__menuMessages` recorder is registered first by `addInitScript`). A board that posted two reports per click would let the next waiter resolve on the stale one. This is written in the helper's comment.
- Sites: the three-choice boards (unhide: `observeMs` 40; click-to-edit: 40), the MS carousel boards' clicks (none: master read right after them, and the `page.clock.fastForward(100)` stays), the news board (40) and the wayfinder (40), and the Menu Lab video slot (50). The Menu Lab used to post edit mode and click with **no** wait between them.
- `enterEditMode`, the same fix made for the MS boards' edit-mode message after CI 2026-10-12 and 2026-10-17, now calls `postToBoard`: one mechanism instead of two copies.
- The doc comment says the click-site attribution is inferred and the 297 / 307 ms figures belong to the unhide site, and (rounds 2 and 3) that on 2-4 CPUs the gap after the photo click held its report back 20-22 ms in 5 of 120 runs, and up to 29 ms with CPU hogs.
- The portrait line no longer says "hot zones". Portrait never clicked one (that block is `if (orientation === 'landscape')`), but its success line claimed it, and it read as "portrait passed its hot-zone check" in this very investigation.

`apps/web/tests/cross-browser/gym-media-boards.cjs`: the three `postMessage` + `waitForTimeout(140 | 200)` sites use a local `postToBoard`, which also waits one zero-delay timer (`_media-runtime.js` re-asserts its truth labels from `setTimeout(..., 0)` after a message with no `media` key; equal-delay timers run in the order they were set) and then the old 140 / 200 ms. For the "an operator text override changes nothing" check, the 200 ms is the whole observation period of an absence assertion, and the comment says so.

`apps/web/tests/cross-browser/text-style-contract.cjs`: `applyStyles` waits for the shim to have handled the message, then the old 250 ms. Both shims apply synchronously in their listener, and kiosk `applyAll` schedules nothing; the kiosk engine's `setTimeout(applyAll, 0)` follows its own renders, not the message. So no extra zero-delay timer is needed, and a style lost to a re-render inside the window is still seen (mutant T3).

No assertion was loosened, skipped or removed, and no timeout was raised. Each fixed wait that stood alone now follows its real signal (the board's listener has run, or the board's report has been delivered), and no read happens sooner than it did on master.

## The other scripts the job chains

| script | site | verdict |
|---|---|---|
| `holiday-bridge.cjs` | every `postMessage` and click | already polls the result (`waitUntilTruthy`, fixed 2026-06-08) |
| `holiday-bridge.cjs` | `delay(900)` before the 37 px pin read | waits past the board's own fit timers, then asserts the saved 37 px survived them. A stall that delays those timers can only make it pass before every fit pass ran (a weaker check), never fail falsely. No message is awaited. Not this class |
| `k12-backlog-bridge.cjs` | `delay(120 / 250 / 300 / 2600 / 80 / 160)` after `goto` | no `postMessage` or click; post-navigation settle for the live bell engine and brand paint. A different class, left alone |
| `gym-media-boards.cjs` | 3 × `postMessage` + `waitForTimeout(140 / 200)` | **same root cause, fixed** |
| `designer-fit-engine.cjs` | `waitForTimeout(2400)` after `setContent` | waits past the fit engine's 400 / 1200 / 2000 ms passes; no message. A different class |
| `text-style-contract.cjs` | `applyStyles`: `postMessage` + `delay(250)` | **same root cause, fixed** |
| `text-style-contract.cjs` | `delay(600)` after `goto` | post-navigation settle for the kiosk engine. A different class |
| `homebuilder-cms.cjs` | `waitForTimeout(180 / 6200 / 1300 / 300 / 4500)` | the long ones are the assertion (a 7 s carousel flips between 6.2 s and 7.5 s); the 180 ms follows a real `waitForFunction`. No message |
| `directory-photo.cjs` | every `postMessage` | already followed by `waitForFunction` on the result |
| `tools/check-port-fidelity.cjs` | | Chromium layout only, no message, no fixed wait |

## Investigation 1: why the check failed

It assumed a message is handled, and a report delivered, within 40 ms. On a fast, idle machine that always held (0 / 100 here). Whenever the page's main thread was busy, it did not. At the unhide site the busy thread is this board decoding its multi-megapixel stress photos while it loads, which on one CPU stalls the page for 300-400 ms. At the click site the busy thread is a gap that follows the photo click itself, the hover-outline repaint of the filtered stress photo: on 2-4 CPUs here it held the photo report back 20-22 ms in 5 of 120 runs without CPU hogs, and up to 29 ms with them, and on CI it is attributed to running past about 42 ms. That last step is extrapolated, not observed (above).

The three observations:

1. **#357 changes only /panic.** The outcome depends on the runner's timing, not on the code under test, so any PR can draw it.
2. **It passed on the re-run, on #357's previous head, on #355 and on #358.** It needs a stall to land inside a 40 ms window: 0 of 100 runs idle. At the sibling unhide site, about 5 % on one CPU here and once in 150 runs on 4 CPUs. At the click site, the gap holds the report back in 8 of 320 multi-CPU runs here (5 of 120 without CPU hogs), but by 29 ms at most, and no natural failure at master's wait was seen in 440 one-CPU runs, a reviewer's 220 starved one-CPU runs or 360 recorded runs on 2-4 CPUs. A rate of roughly one in a thousand (a few percent for the gap starting before delivery, times a few percent for it lasting past about 42 ms on a runner) fits one red on an unrelated PR that then passed on its re-run. That rate is an estimate, not a measurement.
3. **Portrait "passed its hot-zone check" and landscape passed "no clipping or text collisions".** Portrait never runs the click-to-edit block; its success line claimed "hot zones" regardless (fixed). The landscape "no clipping" line is the generic layout pass: a separate page load with default copy and no clicks. The portrait over-budget warning is the by-design stress-copy warning, unrelated to which element a click hits.

## Investigation 2: why our system let it reach CI and keep coming back

- **The same race was fixed before, at one site.** After CI 2026-10-12 and 2026-10-17, `enterEditMode` was made to wait for the board to handle its message. That fix had a comment explaining exactly this mechanism, but its siblings in the same file, and the same pattern in `gym-media-boards.cjs` and `text-style-contract.cjs`, kept their fixed waits. `holiday-bridge.cjs` learned the lesson again on 2026-06-08 with its own helper. The knowledge lived in comments, not in a shared helper or a check.
- **The job reports and does not block merge**, and runs once per PR. A race that fails rarely shows up as a red on a random, unrelated PR, gets re-run green, and is forgotten.
- **Local runs cannot see it.** A developer's idle machine gives 0 / 100. It took one-CPU pinning, an injected stall, or an in-page recorder on 2-4 CPUs (the race happens there, but never by enough to fail) to make it visible.
- **The failure message could not tell a late report from a dead hot zone** (mutant K3 prints the CI message exactly). It can now.
- **A success line claimed more than the check proved** ("hot zones" in portrait), which pointed the first reading of the log the wrong way.
- **Replacing a fixed wait with a signal can quietly shorten what a check observes.** The first commit did exactly that at five sites (the mutation table). The rule this branch now follows, and the one to apply next time: wait for the real signal, then keep the old window before reading, so the race is gone and nothing is observed for less time than before.
- Proposals, not done here: (a) one shared helper module for the cross-browser scripts (post and await handled, click and await report, both with the observation window). `postToBoard` now exists three times (k12; gym with the extra zero-delay timer; inline in text-style's `applyStyles`), and copies drift. (b) A grep in the same job that fails on a `postMessage` followed by `delay(` / `waitForTimeout(` within a few lines with no awaited signal between them. This is the third time the same lesson was fixed site by site.

## Unverified

- No CI run on this branch (it is not pushed). The fix is proven here under injected stalls, injected late delivery, one-CPU pinning, natural runs on 4 CPUs and mutants, not on a GitHub runner.
- At master's 40 ms wait the exact CI message never reproduced without injection: 0 / 100 idle, none in 440 one-CPU runs of the master code here, none in a reviewer's 220 starved one-CPU runs (60 of them with a modelled slow frame), none in 360 recorded runs on 2-4 CPUs. Every natural failure at master's waits was the sibling `unhide` failure. Without injection it reproduced only with the check's post-photo wait cut to 10 ms (2 / 150). That the CI runner's click-time gap ran past about 42 ms is extrapolated from a measured 29 ms at most. The CI log cannot settle it: its block timing rules out only a stall of several hundred milliseconds or more.
- The click-time gap's cause (the hover-outline repaint of the filtered lead photo) is confirmed on 4 CPUs here, 40 runs per variant; not on 2 CPUs and not on a runner.
- `gym-media-boards.cjs` and `text-style-contract.cjs` have no recorded CI failure from this race; their red here is under injected late delivery only.
- Chromium results used headless shell 1243, not the pinned 1217.
- The builder's no-jump defect is measured (above), on one board, one field and one starting tab. Its fix on `claude/builder-field-jump` is not verified by this record; that pull request carries its own evidence.
- Separate and not investigated: CI on PR #318 (2026-11-14) and PR #327 (2026-11-16) failed this script with `ms-lunch-signal-deck.html landscape carousel contract: slide 0 clipped/outside: choice.0.side`, a layout check, not this race.

## Review (round 1) and dispositions

Three independent reviews, none of which refuted the root cause.

**Mechanism.** Not refuted; it accepts the click-site attribution by elimination, not by observation.

| finding | disposition |
|---|---|
| The `postToBoard` comment and the first commit's message state as fact that CI read with the photo's report still queued and that the board had reported both fields | **Done.** The comment now says the click site is inferred and the unhide site is observed. The first commit's message cannot be changed without rewriting the branch; the repair commit's message carries the correction, so a squash merge should use the repair commit's wording |
| Add the narrowing result: under starvation the photo report arrived within 8 ms, and the hover-repaint gaps after the click always began after delivery, so the CI stall had to be independent of the click | **Done in round 1, withdrawn in round 2:** true on one CPU only. On 2-4 CPUs the gap after the click can start before delivery (round-2 mechanism review, below) |
| The 300-400 ms load-stall figure is evidence for the unhide site only | **Done:** said in the Evidence bullet, in Investigation 1 and in the k12 comment |
| Optional: make a click-to-edit failure say "late" versus "never" | **Done.** The check now waits up to 5 s for each report, so "late" no longer fails; a failure says which clicks never reported (`noReport`, demonstrated by mutant K3) |

**Test integrity.** Not refuted; one must-fix.

| finding | disposition |
|---|---|
| **Must fix:** gym's "an operator text override changes nothing" check is an absence assertion; the 200 ms was its observation window, and the first commit dropped it (mutant G5 caught by master, missed by the branch) | **Fixed**, and generalised. The same narrowing was at four positive sites (mutants G6, T3, K1, K2, all missed by the first commit). Every site now waits for the signal and then keeps master's window; all five mutants fail the new code with master's exact failure sets |
| text-style: consider a zero-delay timer after the handled signal on the kiosk page | **Covered** by keeping the 250 ms window after the signal. Kiosk `applyAll` schedules nothing; the engine's zero-delay re-apply follows its own renders. Mutant T3 shows a lost style is caught |
| Type-only matching: note that a board posting two reports per click would let the next waiter resolve on a stale one | **Done** in the `clickAndAwaitReport` comment and above |
| A dead hot zone now costs 5 s per click before failing | **Done:** written in the helper comment and in "What changed" |
| `postToBoard` is defined three times; a shared helper would stop drift | **Named, not done:** proposal (a) in Investigation 2. The three variants differ (gym's extra zero-delay timer, text-style's fixed message shape), and a shared module is a refactor beyond this fix |
| Record that removing `[data-imgslot]` from `armEdit` is not a valid image-slot mutant | **Done:** "Mutation check" |

**Product.** Not refuted; no product bug in the click-to-field path.

| finding | disposition |
|---|---|
| Follow-up: `BuilderShell.tsx`'s 60 ms replay can drop the jump to the field | Named in round 1 as an unverified code-reading note. **Measured and confirmed in round 2:** "A confirmed product defect…" |
| Reword `productBug: false` and open a tracked issue | Reworded in round 1. **Superseded in round 2:** the product defect is confirmed and recorded, scoped, above. Filing an issue is left to the Lead: this session does not write to GitHub |
| Note that the real host runs the board in a sandboxed null-origin scaled iframe, and that this was probed (252 / 252) | **Done:** "Can a real operator…" |
| Shared post-and-await helper plus a grep gate | **Named, not done:** proposals (a) and (b) in Investigation 2 |

## Review (round 2) and dispositions

Three more independent reviews of 29ad4276d. None refuted the harness root cause or the harness fix; the product review refuted the record's "no product bug". The third commit, the answer to these reviews, changes only this handoff and one comment in `k12-menu-bridge.cjs`; no script behaves differently.

**Mechanism.** Not refuted: a fixed `delay(40)` followed by a read that can run before the board's report is delivered, removed by the fix. One sub-claim was wrong.

| finding | disposition |
|---|---|
| **Must fix:** "the CI trigger was a pause independent of the click" holds only on one CPU. On 2-4 CPUs a gap follows the photo click in nearly every run and holds the report back 20-29 ms in about 4 % of them; a copy with only the post-photo wait cut to 10 ms gives the exact CI message 2 / 150 | **Done:** Root cause and "What paused the page at the click" rewritten with the multi-CPU measurements; the one-CPU numbers are kept and labelled; the attribution to a gap past about 42 ms on the runner is marked extrapolated |
| The `k12-menu-bridge.cjs` doc comment should say the multi-CPU runs saw the report held back 20-29 ms, not only an injected stall | **Done** (comment only) |
| Add the CI log's block timing (0.84 s against 0.75-0.78 s) | **Done in round 2, corrected in round 3:** the neighbour comparison is only an upper bound once the same block's timing in passing runs is the baseline (Review, round 3) |
| The gap's cause is inferred from timing; say so or confirm it | **Confirmed** by removing the filter, and separately the outline, in a scratch copy: the gap went from 34 / 40 runs to 0 / 40 either way ("What paused the page at the click") |
| Master's `unhide` also failed once in 150 runs on 4 unpinned CPUs | **Done:** a row in the Red table |
| Drop or reword "the stall-hook comment was wrong" | **Done:** withdrawn |

The same reviewer re-ran the fix at 29ad4276d: 150 ms injected stall 0 / 12 (master 11 / 12, the exact CI message); natural 0 / 100 on one CPU and 0 / 100 on 4 CPUs.

**Test integrity.** Not refuted; no must-fix. On the fixed scripts every product mutant it tried fails: a dead photo hot zone, the image kind reported as `text`, the title reporting another key, edit mode never arming, unhide never restoring or reverting 25 ms later, a gym text override landing in `[data-mediafield]`, and `bold:true` giving weight 700. A `menu.title` report posted 2 s late passes, which is the declared change under "What changed".

| finding | disposition |
|---|---|
| State the declared narrowing (a report up to 5 s late now passes) in the PR body, not only here | For the Lead's PR body |
| Optionally have `clickAndAwaitReport` compare the report's key with the step | **Named, not done:** a behaviour change, outside this record-only round. The unchanged key and kind assertion and the helper's comment cover it today |
| A red run is slower: 5 s per unanswered click | Already written under "What changed" |

**Product.** Refuted `productBug: false`.

| finding | disposition |
|---|---|
| **Must fix:** the record says there is no product bug and calls the `BuilderShell` replay a code-reading note for slow links; measured, WebKit loses the jump on 12 of 15 first clicks at zero added latency | **Done:** recorded as a confirmed, pre-existing product defect, scoped, with the measurements: "A confirmed product defect…" |
| **Must fix:** replace the fixed 60 ms with the readiness signal, plus a WebKit e2e from a non-Properties tab | **Not in this branch:** fixed on its own branch, `claude/builder-field-jump`, for a separate pull request |
| No committed e2e exercises the replay path | Recorded in the defect section; for that pull request |
| Cover one image slot in the new e2e | For that pull request |
| Re-run the replay probe on the pinned Chromium 1217 | **Named, not done:** this sandbox has only headless shell 1243 |
| Squash-merge with the later commits' wording | For the Lead: the first commit's message states the click-site mechanism as fact; the second commit's message says the CI pause was independent of the click, which round 2 withdrew. This commit's message carries the correction |

## Review (round 3) and dispositions

One independent document-accuracy review of the third commit, 63d3210dc. Not refuted. It recomputed the multi-CPU table, the shortened-wait copies, the stall controls, the gap-cause probe and the product probe from the logs and found them as written, confirmed the script change was comment-only (identical with block comments stripped; the other two scripts byte-identical), and ran `node --check` and `check-rulebook` itself. One must-fix and six should-fix items. The fourth commit, the answer, again changes only this handoff and the same comment in `k12-menu-bridge.cjs`; no script behaves differently. I re-derived each number below from the logs before writing it (`test-rootcause/lunch/v3c/recount.py` in the session scratch directory over `v2m-run/m-*.log`, and the three saved CI logs).

| finding | disposition |
|---|---|
| **Must fix:** "The CI log fits a pause of tens of milliseconds" (0.84 s against 0.78 s and 0.75 s) reads the baseline as the signal. In the two saved CI runs where this block passed, the v3 landscape block was 0.12-0.16 s slower than the same neighbours (1.07 s against 0.93 and 0.96 s; 0.93 s against 0.77 and 0.79 s); in the failing run it was only 0.06-0.08 s slower | **Done.** "What paused the page at the click" now gives the three runs side by side and states only the upper bound: no stall of seconds or of several hundred milliseconds; it neither shows nor sizes a pause of tens of milliseconds. Also said under Unverified. This commit's message carries the corrected wording; the third commit's message ("the CI log fits a pause of tens of ms") is superseded |
| "About 4 %" and "20-29 ms" are joined in the Root cause, Investigation 1 and the `k12-menu-bridge.cjs` comment, but come from different sets: 5 of 120 runs without hogs, 20-22 ms; 26 and 29 ms only with hogs; 8 of 320 (2.5 %) in all | **Done** in all three places, and in "What changed" and Investigation 1's observation 2, which had the same join. Recounted: held back 21, 22, 21 ms (2 CPUs), 20, 20 ms (4 CPUs), 26, 29 ms (3 hogs), 24 ms (nice 5) |
| Root cause says "a gap of 18-49 ms starts within a few ms of the photo click"; the 49 ms gap started 48 ms after the click. Gaps starting −5 to +15 ms from the click were 18-45 ms | **Done:** "18-45 ms … between 5 ms before and 15 ms after the photo click … (103 of 120 without CPU hogs)". The table row already said where the 49 ms gap started |
| "41-46 ms in the runs where the report was held back" leaves out one hog run read 70 ms after the click (held back 26 ms) | **Done:** "In seven of the eight … 41-46 ms …, and in the eighth … 70 ms" |
| "It is fixed on its own branch": at review time `claude/builder-field-jump` had no commit beyond `origin/master` | **Done.** When this was written the branch had two commits beyond `origin/master` (431626f45, a test, and 25c1b6f99, the fix). The "Fix." line says so and that this record does not verify them. The Lead should confirm that pull request's evidence before merging this wording |
| The scope line says "any tab other than Properties"; the probe started from Widgets only | **Done:** the scope line now says it was measured from Widgets and why the code path is the same from the other tabs |
| The Red table sits under "unmodified origin/master" but two rows are scratch copies with one wait shortened | **Done:** those two rows are now their own table, "Red: scratch copies of master with only the post-photo wait shortened (not master's own wait)" |

Gates this round: `node --check` on the three scripts, all ok; the whole `k12-menu-bridge.cjs` once in WebKit 2272 under the lock, from its committed location: 65 passes, 0 failures, the same four stress-copy warnings, exit 0, "K-12 menu WebKit canary: all checks passed"; `node scripts/check-rulebook.cjs`: PASS. The script diff to the third commit is the one comment, so no behaviour was re-proved: the green, red and negative-control numbers above stand as measured on 29ad4276d.

## Rollback

Revert the four commits. They touch only three test scripts and this handoff; nothing ships to a screen or the dashboard.
