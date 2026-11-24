# 2026-11-24: elem-lunch-v3 "click-to-edit wrong" was the check reading before the board's report arrived

Branch `claude/lunch-board-click-settle`, cut from `origin/master` at cb0b052c1. Two commits: the fix, then a repair round after three independent reviews (the "Review" section at the end). Test harness only: three scripts under `apps/web/tests/cross-browser/`. No board, no shim, no product code, nothing on the emergency path.

## Situation

The CI job "WebKit · Holiday bridge + sports celebration pack" (`.github/workflows/cross-browser.yml`, `pnpm --filter web run test:cross-browser`) failed once on PR #357 head f2cfe0332 with:

```
✗ elem-lunch-v3.html landscape editor contract: click-to-edit wrong: [{"type":"educms-field-click","key":"menu.title","kind":"text"}]
```

The check clicks `menu.title`, then the lead photo (`choice.0.photo`), and expects one `educms-field-click` report for each. Only the title's report was in the list it read. #357 changes only /panic. The job passed on its single re-run, on #357's previous head, on #355 and on #358.

## Root cause

`k12-menu-bridge.cjs` waited a fixed `delay(40)` after each `postMessage` and each click, then read `window.__menuMessages` or the DOM. The board receives messages and answers by `postMessage`, which the browser delivers as a later task. When the page's main thread stalls, the check's next `page.evaluate` can run before that task, so it reads before the board has handled the message or before the board's report has arrived.

- **Observed** at the unhide site in the same block, with no injection: on one CPU the `educms-overrides` unhide was handled 297 and 307 ms after it was posted, and the check failed "unhide via educms-overrides failed" (16 of 340 runs of the master code, 4 more of 100 in the repair round).
- **Inferred** at the click site, where CI failed. The CI run left no trace. Here the exact CI message reproduced only with a main-thread stall injected after the photo click, and in every such run the board had hit the right element and sent both reports; the read ran first. The trigger on the CI runner (a pause that starts in the ~50-100 ms between the title report and the photo report) was not observed; see "What the CI stall must have been" below.

It is a **test-harness defect, not a product defect** in the click-to-field path (evidence below). One separate, unverified host-side weakness is named under "Can a real operator…".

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
| 150 ms stall after the photo click | 18 / 20, 20 / 20, then 19 / 20 in the repair round | exactly the CI message |
| 1000 ms stall after the photo click | 10 / 10 | exactly the CI message |
| every `postMessage` 150 ms late | 20 / 20 | `unhide via educms-overrides failed; click-to-edit wrong: []` (edit mode arrived after the clicks) |

The CI message itself was reproduced only with the injected stall. Without injection, one CPU gives the sibling failure. Both come from the same fixed wait.

### The mechanism, seen rather than guessed

- **128 clicks over 64 instrumented runs: every click's target was the intended element, and so was `elementFromPoint` at the click point.** That includes all 26 failing runs.
- **In all 26 failing runs, both reports were in `__menuMessages` 500 ms later.** The board sent both. The check read too early.
- Injected stall, iteration 0: the photo report was sent at t = 992 ms and delivered at t = 1160 ms; the check's read ran at t = 1160 ms, ahead of it. Iterations 1 and 2: read 887 / delivered 887, read 880 / delivered 881. When the stall ends, Playwright's evaluate and the queued report are both pending, and the evaluate runs first. So a longer fixed wait would not have fixed this: any wait that ends during a stall loses.
- Natural one-CPU failures: the `educms-overrides` message was delivered 297 ms and 307 ms after it was posted, against a 40 ms wait. In the 38 passing runs it was delivered in 1 ms (median), 9 ms at most.
- Where the load stalls come from: a 4 ms in-page heartbeat while this board loads on one CPU (`runner/probe-gaps.cjs`, 10 loads each) measured a longest main-thread stall per load of 348 ms median (407 ms max) with the check's stress query, and 227 ms median (283 ms max) with the same query minus the `img` overrides. The stress photos are big: `quesadilla.jpg` is 6960 × 3915 (27 MP) and `teriyaki-chicken.jpg` 3840 × 4800. **This is evidence for the unhide site only.** Locally that load stall never reached the click site, which runs about 250 ms later; it is not the measured cause of the click failure.

### What the CI stall must have been (from the mechanism review)

A reviewer ran the master code 220 more times under CPU starvation (one CPU plus 2 or 4 CPU hogs) with the recorder on every run:

- The photo report was delivered within 8 ms of the click in 100 of 100 runs, and the check's read came at least 44 ms after delivery.
- 52 of those 100 runs had a main-thread gap of up to 120 ms starting within a few ms of the photo click (the hover repaint of the filtered 27 MP photo). In all 52 the report had already been delivered when the gap began.
- A modelled slow frame (a 150 ms busy `requestAnimationFrame` armed on hover, 60 runs) fired 23-39 ms after the hover, always after delivery.
- The only failures were the sibling `unhide` message (2 / 60, 4 / 100), with the overrides delivery lag bimodal: 15 ms or less, or 553-646 ms.

So the click does not cause the stall that failed CI. The scratch stall hook's comment ("the way a slow hover repaint of a 27-megapixel photo would") was wrong about that. What is left is a pause of 40 ms or more that is independent of the click and starts in the ~50-100 ms between the title report and the photo report: the load-phase decode stall landing later on a slower runner than it does here, or the web process being descheduled on a shared runner. That is plausible at a rate of one in hundreds, but it is not shown. The attribution of the CI failure is by elimination:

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
- The editor host is event-driven. `PropertiesPanel.tsx` (`ExternalHtmlTextEditor`), `ExternalBoardFieldBridge.tsx` and `DirectoryBoardEditor.tsx` act inside the `message` listener on each delivered `educms-field-click`. A report delivered 170 ms late is handled 170 ms late, not lost. None reads a message list after a fixed wait.
- **One host-side fixed-wait assumption does exist. It is not this bug, it is not fixed here, and it is unverified (code reading only).** When the operator is on a tab other than Properties, `BuilderShell.tsx` (its `educms-field-click` effect) switches to Properties and replays the click 60 ms later. `PropertiesPanel` mounts only when that tab is open, and `ExternalHtmlTextEditor` renders its `[data-edit-field]` rows only after `fetch(url)` of the board and a parse; `next.config.ts` sets no cache header for `/templates/`, so that fetch is probably a revalidation round trip. On a link slower than about 50 ms the replay would find no row and stop at `if (!row) return`: the tab switches, the panel does not jump to the field. The symptom is "no jump", never "wrong field", and it predates this branch. No test references `__replayed`. **Follow-up for the Lead to file as a tracked issue** (this session does not write to GitHub), and to take to the owner as a proposal because it is a user-facing change: hold the pending click in the builder store and have `ExternalHtmlTextEditor` consume it once its discovered fields are non-null, plus a WebKit e2e that clicks a field from a non-Properties tab with the board fetch delayed.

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
- The doc comment says the click-site attribution is inferred and the 297 / 307 ms figures belong to the unhide site.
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

It assumed a message is handled, and a report delivered, within 40 ms. On a fast, idle machine that always held (0 / 100 here). Whenever the page's main thread was busy, it did not. At the unhide site the busy thread is this board decoding its multi-megapixel stress photos while it loads, which on one CPU stalls the page for 300-400 ms. At the click site, CI needed a separate pause that starts between the two reports; that is inferred, not observed (above).

The three observations:

1. **#357 changes only /panic.** The outcome depends on the runner's timing, not on the code under test, so any PR can draw it.
2. **It passed on the re-run, on #357's previous head, on #355 and on #358.** It needs a stall to land inside a 40 ms window: 0 of 100 runs idle, about 5 % on one CPU here for the sibling site, and rarer still at the click site, where no natural failure was seen in 440 one-CPU runs here or in a reviewer's 220 runs under CPU starvation. One failure in a handful of CI runs is consistent with a rate of one in hundreds.
3. **Portrait "passed its hot-zone check" and landscape passed "no clipping or text collisions".** Portrait never runs the click-to-edit block; its success line claimed "hot zones" regardless (fixed). The landscape "no clipping" line is the generic layout pass: a separate page load with default copy and no clicks. The portrait over-budget warning is the by-design stress-copy warning, unrelated to which element a click hits.

## Investigation 2: why our system let it reach CI and keep coming back

- **The same race was fixed before, at one site.** After CI 2026-10-12 and 2026-10-17, `enterEditMode` was made to wait for the board to handle its message. That fix had a comment explaining exactly this mechanism, but its siblings in the same file, and the same pattern in `gym-media-boards.cjs` and `text-style-contract.cjs`, kept their fixed waits. `holiday-bridge.cjs` learned the lesson again on 2026-06-08 with its own helper. The knowledge lived in comments, not in a shared helper or a check.
- **The job reports and does not block merge**, and runs once per PR. A race that fails a few percent of the time shows up as a red on a random, unrelated PR, gets re-run green, and is forgotten.
- **Local runs cannot see it.** A developer's idle machine gives 0 / 100. It took one-CPU pinning or an injected stall to make it visible.
- **The failure message could not tell a late report from a dead hot zone** (mutant K3 prints the CI message exactly). It can now.
- **A success line claimed more than the check proved** ("hot zones" in portrait), which pointed the first reading of the log the wrong way.
- **Replacing a fixed wait with a signal can quietly shorten what a check observes.** The first commit did exactly that at five sites (the mutation table). The rule this branch now follows, and the one to apply next time: wait for the real signal, then keep the old window before reading, so the race is gone and nothing is observed for less time than before.
- Proposals, not done here: (a) one shared helper module for the cross-browser scripts (post and await handled, click and await report, both with the observation window). `postToBoard` now exists three times (k12; gym with the extra zero-delay timer; inline in text-style's `applyStyles`), and copies drift. (b) A grep in the same job that fails on a `postMessage` followed by `delay(` / `waitForTimeout(` within a few lines with no awaited signal between them. This is the third time the same lesson was fixed site by site.

## Unverified

- No CI run on this branch (it is not pushed). The fix is proven here under injected stalls, injected late delivery, one-CPU pinning and mutants, not on a GitHub runner.
- Without injection, the exact CI message never reproduced: 0 / 100 idle, none in 440 one-CPU runs of the master code here and none in a reviewer's 220 runs under CPU starvation (60 of them with a modelled slow frame). Every natural failure was the sibling `unhide` failure. The click-site attribution is by elimination (above), not by observation.
- `gym-media-boards.cjs` and `text-style-contract.cjs` have no recorded CI failure from this race; their red here is under injected late delivery only.
- Chromium results used headless shell 1243, not the pinned 1217.
- The `BuilderShell.tsx` 60 ms replay is a code-reading finding, not run.
- Separate and not investigated: CI on PR #318 (2026-11-14) and PR #327 (2026-11-16) failed this script with `ms-lunch-signal-deck.html landscape carousel contract: slide 0 clipped/outside: choice.0.side`, a layout check, not this race.

## Review (round 1) and dispositions

Three independent reviews, none of which refuted the root cause.

**Mechanism.** Not refuted; it accepts the click-site attribution by elimination, not by observation.

| finding | disposition |
|---|---|
| The `postToBoard` comment and the first commit's message state as fact that CI read with the photo's report still queued and that the board had reported both fields | **Done.** The comment now says the click site is inferred and the unhide site is observed. The first commit's message cannot be changed without rewriting the branch; the repair commit's message carries the correction, so a squash merge should use the repair commit's wording |
| Add the narrowing result: under starvation the photo report arrived within 8 ms, and the hover-repaint gaps after the click always began after delivery, so the CI stall had to be independent of the click | **Done:** "What the CI stall must have been" |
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
| Follow-up: `BuilderShell.tsx`'s 60 ms replay can drop the jump to the field | **Named, not done:** a user-facing change, so a proposal to the owner in a separate pull request; written up with a proposed fix and test under "Can a real operator…" |
| Reword `productBug: false` and open a tracked issue | **Reworded** ("no product bug in the click-to-field path; one unverified host-side replay drop, tracked separately"). Filing the issue is left to the Lead: this session does not write to GitHub |
| Note that the real host runs the board in a sandboxed null-origin scaled iframe, and that this was probed (252 / 252) | **Done:** "Can a real operator…" |
| Shared post-and-await helper plus a grep gate | **Named, not done:** proposals (a) and (b) in Investigation 2 |

## Rollback

Revert the two commits. They touch only three test scripts and this handoff; nothing ships to a screen or the dashboard.
