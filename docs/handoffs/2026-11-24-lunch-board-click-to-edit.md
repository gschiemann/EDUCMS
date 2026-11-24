# 2026-11-24: elem-lunch-v3 "click-to-edit wrong" was the check reading before the board's report arrived

Branch `claude/lunch-board-click-settle`, cut from `origin/master` at cb0b052c1. Test harness only: three scripts under `apps/web/tests/cross-browser/`. No board, no shim, no product code, nothing on the emergency path.

## Situation

The CI job "WebKit · Holiday bridge + sports celebration pack" (`.github/workflows/cross-browser.yml`, `pnpm --filter web run test:cross-browser`) failed once on PR #357 head f2cfe0332 with:

```
✗ elem-lunch-v3.html landscape editor contract: click-to-edit wrong: [{"type":"educms-field-click","key":"menu.title","kind":"text"}]
```

The check clicks `menu.title`, then the lead photo (`choice.0.photo`), and expects one `educms-field-click` report for each. Only the title's report was in the list it read. #357 changes only /panic. The job passed on its single re-run, on #357's previous head, on #355 and on #358.

## Root cause (one sentence)

`k12-menu-bridge.cjs` waited a fixed `delay(40)` after each `postMessage` and each click, then read `window.__menuMessages`. The board answers by `postMessage`, which the browser delivers as a later task. When the page's main thread stalls, the check's next `page.evaluate` runs before that task, so it reads the list before the photo's report has been delivered. The board had hit the right element and sent the right report; the check looked too early.

It is a **test-harness defect, not a product defect** (evidence below).

## Evidence

All runs: WebKit 26.4 (Playwright 1.59.1, browser revision 2272, the repo pin), this sandbox (4 CPUs, 16 GB). Every Playwright run went through the machine-wide lock (`heavy.sh`). The runner is a scratch wrapper, never committed (`.../scratchpad/test-rootcause/lunch/runner/focus.cjs`). It extracts the `CHOICE_BOARDS` editor-contract block **verbatim** from a given copy of `k12-menu-bridge.cjs` at run time and runs it for `elem-lunch-v3.html` landscape only, `ITER` times, so what it runs is what CI runs. `SRC=` points it at a saved copy of the `origin/master` script (byte-identical, checked with `diff`).

```
# idle / one CPU / injected stall; DIAG=1 adds a passive event recorder (and with STALL_MS a fault)
REPO=<worktree> SRC=<master copy> ITER=100 PORT=8791 heavy.sh node runner/focus.cjs
REPO=<worktree> SRC=<master copy> ITER=100 PORT=8791 heavy.sh taskset -c 0 node runner/focus.cjs
REPO=<worktree> SRC=<master copy> ITER=20 DIAG=1 STALL_MS=150 PORT=8791 heavy.sh node runner/focus.cjs
# late delivery of every postMessage, any script (also points chromium at the 1243 shell)
cd apps/web && REPO=<worktree> CHROMIUM_1243=1 POST_DELAY_MS=400 heavy.sh node -r runner/fault-preload.cjs tests/cross-browser/gym-media-boards.cjs
# the whole scripts, natural
cd apps/web && heavy.sh node tests/cross-browser/k12-menu-bridge.cjs
cd apps/web && REPO=<worktree> CHROMIUM_1243=1 heavy.sh node -r runner/fault-preload.cjs tests/cross-browser/text-style-contract.cjs
```

`STALL_MS` keeps the page's main thread busy for that long from a zero-delay timer queued right after the photo click is handled (the hook is `runner/diag-hook.js`, added as an extra init script only in the scratch copy). `POST_DELAY_MS` (`runner/fault-preload.cjs`, a `node -r` preload) adds an init script to every page that delivers each `window.postMessage` that many milliseconds late; in a top-level page the board's `parent.postMessage` is the same function, so its reports are late too. The runners live in the session scratch directory, not in the repository; the commands above and the descriptions here are enough to rebuild them.

### Red: unmodified origin/master

| condition | failed / runs | message |
|---|---|---|
| idle machine | 0 / 100 | |
| one CPU (`taskset -c 0`) | 6 / 100, then 5 / 100 | all `unhide via educms-overrides failed`: the same race at the other `delay(40)` in this block |
| one CPU, with a 4 ms in-page heartbeat | 2 / 40 | same |
| 150 ms stall after the photo click | 18 / 20, then 20 / 20 | exactly the CI message |
| 1000 ms stall after the photo click | 10 / 10 | exactly the CI message |

The CI message itself was reproduced only with the injected stall. With no injection, one CPU gives the sibling failure (the `educms-overrides` unhide read 40 ms after its `postMessage`). Both come from the same fixed wait.

### The mechanism, seen rather than guessed

The DIAG traces record every mousedown / mouseup / click with its target and `elementFromPoint`, and every `postMessage` on both the send and the receive side, plus the check's own read:

- **128 clicks over 64 instrumented runs: every click's target was the intended element, and so was `elementFromPoint` at the click point.** That includes all 26 failing runs.
- **In all 26 failing runs, both reports were in `__menuMessages` 500 ms later.** The board sent both. The check read too early.
- Injected stall, iteration 0: the photo report was sent at t = 992 ms and delivered at t = 1160 ms; the check's read ran at t = 1160 ms, ahead of it. Iterations 1 and 2: read 887 / delivered 887, read 880 / delivered 881. When the stall ends, Playwright's evaluate and the queued report are both pending, and the evaluate runs first. So a longer fixed wait would not have fixed this: any wait that ends during a stall loses.
- Natural one-CPU failures: the `educms-overrides` message was delivered 297 ms and 307 ms after it was posted, against a 40 ms wait. In the 38 passing runs it was delivered in 1 ms (median), 9 ms at most.
- Where the stalls come from: a 4 ms in-page heartbeat while this board loads on one CPU (`runner/probe-gaps.cjs`, 10 loads each) measured a longest main-thread stall per load of 348 ms median (407 ms max) with the check's stress query, and 227 ms median (283 ms max) with the same query minus the `img` overrides. The stress photos are big: `quesadilla.jpg` is 6960 × 3915 (27 MP) and `teriyaki-chicken.jpg` 3840 × 4800.

### Can a real operator click a field and get the wrong one? No.

- The board's hot zones are not a geometry map computed once. `armEdit` in the V15 shim puts a click listener on every `[data-field]` / `[data-imgslot]` element, and for image and video slots the media-controls companion's document-level capture listener answers. Each reports **the clicked element's own attribute**. The browser hit-tests at click time, so a layout change from web fonts or auto-fit moves the element and its listener together. Nothing is computed early and left stale.
- The traces above: 128 of 128 clicks hit and reported the intended field.
- Web fonts pending, then loaded (`runner/probe-hit-fonts.cjs`): the board's font files (fonts.gstatic.com) are held for 4 s with `page.route`, edit mode is armed right after `DOMContentLoaded`, and real mouse clicks land at the current centres of the title and the photo. With the fonts pending (0 of 24 loaded) the title's box was 379 × 55; after they loaded, 349 × 58. In 5 of 5 runs both clicks reported `menu.title/text` then `choice.0.photo/img`, before and after the fonts loaded. (A first probe, `runner/probe-hit.cjs`, clicked right after `DOMContentLoaded` without holding the fonts and got the same pair in 10 of 10 runs, but there `document.fonts.status` was already `loaded`, so it proves less.)
- The portrait warning `[["menu.title","clock.time"]]` is the over-budget stress copy wrapping into the clock's box. It is a warning on purpose (the operator's 2026-08-16 directive keeps the approved geometry). Where two text boxes really overlap, a click reports the one painted on top at that point, which is the one the operator sees there. Probe (portrait, stress copy): the overlap is 9 × 11 px at the title's right edge. `elementFromPoint` at its centre and at 81 of 81 grid points over the title's box answered `menu.title`, and a real click at the overlap's centre reported `menu.title/text`.
- The editor host is event-driven. `PropertiesPanel.tsx` (`ExternalHtmlTextEditor`), `ExternalBoardFieldBridge.tsx` and `DirectoryBoardEditor.tsx` act inside the `message` listener on each delivered `educms-field-click`. None of them reads a message list after a fixed wait, so the race in this check does not exist there.
- One fixed-wait assumption does exist on the host side, found while answering that question. It is **not this bug and not fixed here**. When the operator is on a tab other than Properties, `BuilderShell.tsx` switches to Properties and replays the click 60 ms later. If `ExternalHtmlTextEditor` has not mounted, or has not finished its `fetch` of the board and rendered the field rows by then, the replay finds no row and is dropped. The tab switches but the panel does not jump to the field. Code reading only, **unverified** in a browser. Proposal: replay when the panel reports its rows are rendered, not after 60 ms.

### Green: with the fix

| condition | failed / runs |
|---|---|
| 150 ms stall after the photo click | 0 / 20 (master: 20 / 20) |
| 1000 ms stall after the photo click | 0 / 10 (master: 10 / 10) |
| one CPU | 0 / 100, then 0 / 100 (master: 6 / 100 and 5 / 100) |
| every `postMessage` delivered 150 ms late (`runner/fault-preload.cjs`, `POST_DELAY_MS=150`) | 0 / 20 |
| whole `k12-menu-bridge.cjs`, WebKit, natural | all checks passed (65 lines, 0 failures; the same four stress-copy warnings as CI) |
| whole `gym-media-boards.cjs`, WebKit + Chromium, natural | 96 of 96 checks pass |
| whole `text-style-contract.cjs`, WebKit + Chromium, natural | 42 passed, 0 failed |
| `gym-media-boards.cjs` with every `postMessage` 400 ms late | 96 of 96 checks pass |
| `text-style-contract.cjs` with every `postMessage` 400 ms late | 42 passed, 0 failed |

Chromium here is the preinstalled headless shell 1243, not the pinned 1217, which this sandbox does not have (`runner/fault-preload.cjs`, `CHROMIUM_1243=1`). WebKit is the pinned 2272.

### Negative control: only the fix reverted

The three scripts were put back to `origin/master` in the worktree (`git checkout origin/master -- <the three files>`), the same runs repeated, then the fix re-applied from the saved patch (`git diff` afterwards identical to before):

| condition | failed / runs |
|---|---|
| 150 ms stall after the photo click | 20 / 20, exactly the CI message |
| every `postMessage` 150 ms late | 20 / 20 (`unhide via educms-overrides failed; click-to-edit wrong: []`: edit mode arrived after the clicks) |
| one CPU | 3 / 100, `unhide via educms-overrides failed` |
| `gym-media-boards.cjs`, every `postMessage` 400 ms late | red: "96 failure(s) of 96 checks" (e.g. `fresh: labels do not say what this state means — "SOURCE NOT CONFIGURED ..."`: the previous state was read) |
| `text-style-contract.cjs`, every `postMessage` 400 ms late | 40 of 42 fail (only the two "no uncaught page errors" pass) |

## What changed

`apps/web/tests/cross-browser/k12-menu-bridge.cjs`
- `postToBoard(page, message)` posts from inside the page and resolves when a listener added after the board's listeners sees the message. Listeners run in the order they were added, and the shim applies every message synchronously inside its listener, so by then the board has handled it. It uses no page timer, so it also works under `page.clock`. A 5 s bound measured in Node only matters when a message never arrives; the caller's assertion then fails as before instead of the job hanging.
- `clickAndAwaitReport(page, click)` arms a one-shot listener for the next `educms-field-click`, performs the click, and waits for that report (same 5 s Node-side bound). The page's own `__menuMessages` recorder was registered first, so it already holds the report. The key and kind are still asserted exactly as before: a wrong field still fails, and a dead hot zone still fails, after 5 s.
- Every `postMessage` + `delay(40|50)` and every click + `delay(40)` at the click-to-edit and overrides sites now uses them: the three-choice boards (unhide and click-to-edit), the MS carousel boards' clicks, the news and wayfinder boards' clicks, and the Menu Lab video slot. The Menu Lab used to post edit mode and click with **no** wait between them.
- `enterEditMode`, the same fix made for the MS boards' edit-mode message after CI 2026-10-12 and 2026-10-17, now calls `postToBoard`. One mechanism instead of two copies.
- The portrait line no longer says "hot zones". Portrait never clicked a hot zone (that block is `if (orientation === 'landscape')`), but its success line claimed it, and it read as "portrait passed its hot-zone check" in this very investigation.

`apps/web/tests/cross-browser/gym-media-boards.cjs`: the three `postMessage` + `waitForTimeout(140 | 200)` sites now use a local `postToBoard`. It also waits one zero-delay timer, because `_media-runtime.js` re-asserts its truth labels from `setTimeout(..., 0)` after a message with no `media` key. Equal-delay timers run in the order they were set. This also makes the "an operator text override changed nothing" check honest: before, a late delivery made it pass without the override ever having been applied.

`apps/web/tests/cross-browser/text-style-contract.cjs`: `applyStyles` posted and waited `delay(250)`. It now resolves when the shim has handled the message: both the baked V15 shim and kiosk `_edit-shim.js` apply synchronously in their listener.

No assertion was loosened, skipped or removed, and no timeout was raised. Each fixed wait was replaced by the real signal: the board's listener has run, or the board's report has been delivered.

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

It assumed a message arrives within 40 ms. On a fast, idle machine it always did (0 / 100 here). Whenever the page's main thread was busy, it did not. This board loads with multi-megapixel stress photos, and on one CPU the page stalls for 300-400 ms while it loads. If a stall straddles the end of one of the 40 ms waits, the next evaluate reads the list first.

The three observations:

1. **#357 changes only /panic.** The outcome depends on the runner's timing, not on the code under test, so any PR can draw it.
2. **It passed on the re-run, on #357's previous head, on #355 and on #358.** It needs a stall to land inside a 40 ms window: 0 of 100 runs idle, 16 of 340 (about 5 %) on one CPU, and presumably rarer on a 4-vCPU CI runner. One failure in a handful of runs is what that rate looks like.
3. **Portrait "passed its hot-zone check" and landscape passed "no clipping or text collisions".** Portrait never runs the click-to-edit block; its success line claimed "hot zones" regardless (fixed). The landscape "no clipping" line is the generic layout pass: a separate page load with default copy and no clicks. The portrait over-budget warning is the by-design stress-copy warning, unrelated to which element a click hits.

## Investigation 2: why our system let it reach CI and keep coming back

- **The same race was fixed before, at one site.** After CI 2026-10-12 and 2026-10-17, `enterEditMode` was made to wait for the board to handle its message. That fix had a comment explaining exactly this mechanism, but its siblings in the same file, and the same pattern in `gym-media-boards.cjs` and `text-style-contract.cjs`, kept their fixed waits. `holiday-bridge.cjs` learned the lesson again on 2026-06-08 with its own helper. The knowledge lived in comments, not in a shared helper or a check.
- **The job reports and does not block merge**, and runs once per PR. A race that fails a few percent of the time shows up as a red on a random, unrelated PR, gets re-run green, and is forgotten.
- **Local runs cannot see it.** A developer's idle machine gives 0 / 100. It took one-CPU pinning or an injected stall to make it visible.
- **A success line claimed more than the check proved** ("hot zones" in portrait), which pointed the first reading of the log the wrong way.
- Proposal, not done here: a small shared helper module for the cross-browser scripts (post and await handled, click and await report), and a grep in the same job that fails on a `postMessage` followed by `delay(` / `waitForTimeout(` within a few lines.

## Unverified

- No CI run on this branch (it is not pushed). The fix is proven here under injected stalls, injected late delivery and one-CPU pinning, not on a GitHub runner.
- Without injection, the exact CI message never reproduced here: 0 / 100 idle, and none of the 16 failures in 340 one-CPU runs of the master code (6 / 100, 5 / 100, 3 / 100, 2 / 40); all 16 were the sibling `unhide` failure. The CI failure is explained by the same mechanism, which the traces show directly, but the CI run itself left no trace.
- `gym-media-boards.cjs` and `text-style-contract.cjs` have no recorded CI failure from this race; their red here is under injected late delivery only.
- Chromium results used headless shell 1243, not the pinned 1217.
- The `BuilderShell.tsx` 60 ms replay (above) is a code-reading finding, not run.
- Separate and not investigated: CI on PR #318 (2026-11-14) and PR #327 (2026-11-16) failed this script with `ms-lunch-signal-deck.html landscape carousel contract: slide 0 clipped/outside: choice.0.side`, a layout check, not this race.

## Rollback

Revert the commit. It touches only three test scripts and this handoff; nothing ships to a screen or the dashboard.
