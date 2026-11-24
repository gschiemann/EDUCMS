# Off-hours update e2e: the nightly test raced the realtime AUTH_OK (2026-11-24)

Branch `claude/offhours-update-cold-start`, cut from `origin/master` `cb0b052c1`. Test-harness change only: `apps/web/tests/e2e/player-offhours-update.spec.ts` and `apps/web/tests/e2e/helpers/mock-player.ts`. No product code, no emergency code, no schema, no CI definition. Not pushed; the Lead owns the pull request and the merge.

Who: Claude Opus 5.5, a workflow subagent in Claude Code on the web. No other model has reviewed this.

## Situation

`player-offhours-update.spec.ts` test 2 ("inside the nightly window: reloads at an item boundary...") failed in CI WebKit with `the nightly window did not arm`. The `expect.poll` after `page.clock.fastForward(31_000)` timed out after 10 s. It failed on PR #358 head `4f495705d`: attempt 1 took 16.1 s, retry #1 took 11.7 s, and retry #2 passed in 2.4 s. Per the CI record the Lead gathered, it also failed on PR #357 and PR #355 and on the first attempt on master `cb0b052c1`. Each time it was test #1 of `webkit 4/4`, so it was the first test in a fresh worker. It passed when test 1 ran before it in the same worker (PR #359, master `d3bc9e210`), and it has not been seen failing in Chromium.

**Verdict: a test-harness defect, not a product defect.** The product does what it was designed to do on 2026-11-14 (`updateClock.ts`). A real screen whose first window decision comes before its first server-clock measurement measures the clock and arms at the next 30 s tick. That is proved below on the real page.

## Evidence

The setup was the same for every local run. WebKit 2272 (the build Playwright 1.59.1 expects). The prebuilt production server (`next build`, then `next start`) from this worktree at `origin/master`, on :3131. `CI=true`, `E2E_PREBUILT=1`, `NEXT_PUBLIC_API_URL=http://api.invalid/api/v1`, one worker, retries 2, `serviceWorkers: 'block'`. Each run is a fresh `next start` and a fresh worker, so the selected test is the first test against a just-started server in a fresh browser, which is the CI shard-4 condition. The scratch scripts (`run-cold.sh <label> <runs> [grep|ALL] [config]`, a config that only narrows the repo config to WebKit or Chromium on port 3131, and `stats.py`) live in the session scratch directory and are not committed. Each batch is `heavy.sh bash run-cold.sh <label> <N>`, which runs `playwright test --config <scratch config> tests/e2e/player-offhours-update.spec.ts -g "2. inside the nightly window"`.

### Red, on unmodified master `cb0b052c1`

| Batch | Runs | First attempt failed | All attempts failed | Failed after 2 retries |
|---|---|---|---|---|
| uninstrumented, earlier session | 20 | 15/20 | 34/46 | 8/20 |
| instrumented: clock state at the fastForward | 12 | 9/12 | 20/27 | 5/12 |
| instrumented: boot milestones | 6 | 4/6 | 11/14 | 3/6 |
| smoke, this session | 1 | 1/1 | 3/3 | 1/1 |
| **test 2 first in a fresh worker (total)** | **39** | **29/39 (74%)** | **68/90** | **17/39** |
| test 1 runs first in the same worker (`ALL`, file order), two batches | 9 | 2/9 | | |
| Chromium (headless shell 1243), test 2 first in a fresh worker | 8 | 0/8 | 0/8 | 0/8 |

Retries fail at the same rate as first attempts: in the 20-run batch, 19 of 26 retry attempts failed. A retry gets a new worker and browser but the same, already warm server. So the server's warmth is not the variable. The fresh browser is.

### Root cause, seen rather than guessed

Temporary instrumentation (removed; the patches are in scratch) recorded three things in test 2: `__eduBundleUpdate.state().clock` just before the fastForward, the player's own decision log lines, and the times at which the runner saw the WebSocket stub dial, the stub's AUTH_OK, `page.goto` resolving, the three slides, and `markLive` returning.

- **Decision versus outcome, 56 attempts.** When the first window decision was `wait:clock-unverified`, the test failed: 34 of 34. When the first decision was `nightly window open - applying at the next item boundary`, it passed: 22 of 22. Every failing attempt logged the same thing: `clock-unverified`, then `server clock measured for the update window: offset 380xxxxxxx-383xxxxxxx ms`, then nothing else before the 10 s poll ran out.
- **What the 44-day offset is.** The re-measure asks `GET /api/v1/realtime/time`. The shared helper answered that with Node's `Date.now()` (`serverNow: Date.now()` in `mock-player.ts`), while the page's clock is installed at 2026-10-11 03:30 Chicago. The measured offset was +3.84e9 ms, about 44.4 days. The stub's own AUTH_OK stamps `serverTime` with the page's `Date.now()`. So the mock server ran two clocks, and a real API has one.
- **Why the arm never came inside the poll.** In those attempts AUTH_OK landed 46-420 ms after the test's fastForward. Per the code, it then resets the offset to about 0 ms. The next `evaluate` is the 30 s `UPDATE_TICK_MS` interval, and the clock flows in real time after a fastForward. So the next decision was 30 real seconds away, well past the 10 s poll.
- **Why WebKit and not Chromium (observation 4).** The time from the stub dialling (`[Player WS] Connecting`) to the runner seeing AUTH_OK was a median of 352 ms in WebKit (range 265-545 ms, n=14). In Chromium it was a median of 29 ms (range 12-38 ms, n=8). The stub only waits 5 ms and then 10 ms on the page clock. In Chromium, AUTH_OK landed before the test saw the slides in 8 of 8 runs. In WebKit the AUTH_OK chain takes longer than the gap the test usually leaves. Why WebKit runs these two short page-clock timers 10-30 times slower is **unverified**. Playwright's fake clock fires page timers one per real macrotask, and WebKit is busy with first-boot work at that moment, but that was not isolated.
- **Why first in a fresh worker (observations 1 and 3).** In a fresh WebKit browser, `page.goto` (the `load` event) resolved later: a median of 622 ms from test start on first attempts, against 346 ms when test 1 had warmed the same browser. The app still dialled the socket at about the same moment (median 1121 ms against 1091 ms). So the test's first slide checks landed just after the slides rendered. When the clock was still unverified just before the fastForward, the test had seen the three slides 26-226 ms after the dial (median 77 ms, n=12, fresh browser) or 7-70 ms after it (n=3, warmed browser). When the clock was verified, it saw them 287-493 ms after the dial (n=6), which was after AUTH_OK. How the fresh browser shifts `load` relative to the boot is measured, not explained. When #355 reshuffled the shards, test 2 moved to first in `webkit 4/4`. A latent race became a frequent one.
- **Observation 2 (attempt 1 failed in 16.1 s, retry #1 failed in 11.7 s, retry #2 passed in 2.4 s).** Each attempt is an independent draw at about 74% failure. The 16.1 s is about 6 s for the first page in a fresh CI browser against a cold server, plus the 10 s poll. The 11.7 s is about 1.7 s plus 10 s. Locally, 17 of 39 runs failed all three attempts, which is close to 0.74 cubed.
- **CI logs.** The `4f495705d` log matches the table. In the `f2cfe0332` log that was downloaded for this task, test 2 is #10 and **passed** (2.4 s) right after test 1 (#9). That job failed on `streaming-widget.spec.ts`. The failing run for #357 must be a different attempt that is not in hand, so it is not verified here.

### The product question: can a real screen miss its window this way?

No. This was proved with a scratch spec (not committed; it is in the scratch directory). The realtime socket never authenticates (`wsMode: 'fail'`), so no AUTH_OK ever stamps the clock. The only measurement is the window's own re-measure. The clock was installed at 03:30 Chicago, the test fast-forwarded to the first check, then one more 30 s tick:

| `realtime/time` answers on | First decision | Measured offset | Next tick | Runs |
|---|---|---|---|---|
| Node's clock (master's helper) | `wait:clock-unverified` | +3,838,434,193 ms | `wait:outside-window`, never armed (judged on the runner's real 12:44 Chicago) | 3/3 |
| the page's clock (one-clock server) | `wait:clock-unverified` | -11 to 0 ms | `apply:nightly:item`, armed | 3/3 |
| the fixed helper, with no override | `wait:clock-unverified` | 0 to 7 ms | `apply:nightly:item`, armed | 3/3 |

A real API answers `/realtime/time` on the same clock that stamps AUTH_OK. So the product's cost for a cold first decision is one `UPDATE_TICK_MS` (30 s) inside a window of at least 40 minutes (03:00 + jitter of up to 20 minutes, to 04:00). The re-measure is single-flight and at least 30 s apart, with a backoff that caps at 15 minutes, so a reachable API is measured many times inside the window. This path (a cold first decision, then a re-measure, then the next tick arms) has no committed test. The unit tests and the `updateClockWiring` source guard cover its pieces. A committed e2e for it is a recommended follow-up (a proposal, not in this change).

### The fix

1. **`player-offhours-update.spec.ts`, `markLive`:** after the slides and the render proof, the test also waits for `__eduBundleUpdate.state().clock.verified === true`. That is the exact input the nightly branch reads (`decideUpdateApply` returns `clock-unverified` without it, `updateClock.ts` rule 1). Before the first build-info check it can only come from the realtime AUTH_OK. The window's own re-measure runs only after a decision, and the stale-drop relearn only after a dropped push, which none of these tests deliver before then. It is the right readiness signal because the test's premise is a live screen inside the window, and a live screen has measured its server clock. It is a state hook, which harness rule 14 allows, and no timeout changed: it reuses the 20 s bound `markLive` already gives the render proof. Normally it resolves in under 400 ms. Tests 1 and 4 also call `markLive`, and the wait is correct for them too.
2. **`helpers/mock-player.ts`:** `GET /api/v1/realtime/time` now answers with the page's own `Date.now()` (`page.evaluate`), which is the clock the stub's AUTH_OK is stamped on. If the page cannot answer (mid-navigation) the request is aborted, so the measurement fails and is not replaced with a wrong value. Without this, any spec that installs `page.clock` and lets the player re-measure has the nightly window, and the stale-drop relearn, judged on the CI runner's wall clock. Four mock-player specs install a page clock: this one, `player-live-deployment`, `player-never-interrupt` and `player-bad-file`. Their daytime premises (for example 14:00 UTC in `player-live-deployment`, whose own comment says a live CI clock can enter the window) would then flip to "inside the window" whenever a re-measure happened during 03:00-04:00 at the runner. That follows from the code; it was not observed. For specs that do not install a page clock, the answer is the same instant within a few milliseconds.

### Green, with the fix

| Batch | Runs | First attempt failed | Failed after retries |
|---|---|---|---|
| test 2 first in a fresh worker (the red condition), WebKit | 20 | **0/20** | 0/20 |
| the same, instrumented to check whether the wait was exercised | 10 | **0/10** | 0/10 |

In 7 of the 10 instrumented green runs the clock was **not yet verified** when the render proof matched. That is the state in which all 34 failing master attempts were. The new wait held them for 370-393 ms, until AUTH_OK, and then the window armed. In the other 3 the clock was already verified (wait of 5-9 ms). If master were at its lowest observed rate (50% first-attempt failure), 30 clean first attempts in a row would have a chance of about 1e-9.

### Negative controls

| What was reverted | Runs | First attempt failed | Failed after 2 retries |
|---|---|---|---|
| only the `markLive` clock wait (helper fix kept) | 12 | 6/12 | 5/12 |
| the whole fix (back to master) | 10 | 5/10 | 5/10 |

Both are red again. The helper fix alone does not fix test 2: the next decision is still 30 s away. It removes the wrong offset, not the race. The fix was then restored byte for byte (the diff was compared against the saved patch).

### Gates run

- `eslint` on both changed files: 0 errors. One warning, already present on master: an unused `eslint-disable no-console` in test 2.
- `tsc --noEmit -p apps/web/tsconfig.json` (the whole web project, tests included): clean.
- The four page-clock mock-player specs (`player-offhours-update`, `player-live-deployment`, `player-never-interrupt`, `player-bad-file`), one fresh server, CI knobs: **WebKit 19/19 passed, Chromium (headless shell 1243) 19/19 passed**, every one on the first attempt.
- The other 20 mock-player spec files (92 tests), WebKit, one fresh server, CI knobs, to cover the shared helper change: **75 passed, 17 skipped, 0 failed, 0 flaky**. The 17 skips are the specs' own static `test.skip` conditions on the browser (Chromium-only video and service-worker cases), which this diff does not touch.
- Jest, the related player unit tests (`offHoursUpdate`, `updateClock`, `updateClockWiring`), as a sanity run (no player code changed): 3 suites, 51 tests passed.
- `node scripts/check-rulebook.cjs`: PASS, no offences.
- Not run, because it does not apply: the cross-browser `k12-menu-bridge` script. It exercises board templates, not the player e2e, and nothing it covers changed.

## Investigation 1: why the test failed

The nightly branch gained a precondition on 2026-11-14 (`d2e83572e`, "decide the nightly update window on the server clock"): no verified server clock means `wait:clock-unverified`. That commit changed the unit tests and the source guard, but not this e2e, whose premise now depends on that precondition. Nor did it change the mock helper, whose `realtime/time` had answered on Node's clock since it was written. That was harmless until the window began to trust a re-measure as a clock. Test 2 never waited for the clock. Its first decision raced the stub's AUTH_OK, and in a fresh WebKit browser AUTH_OK usually lost. Losing meant the arm was 30 s away, and with the two-clock mock the window was also judged on the runner's real time.

## Investigation 2: why our system let it reach CI and keep failing intermittently

1. **A new precondition with no readiness audit of its e2e.** The 2026-11-14 change added an input to the decision under test. Nothing ties a decision's inputs to the readiness waits of the specs that assert that decision. Harness rule 14 says what to wait on ("a rendered element or an exposed state hook"), but not that a new decision input needs its own wait.
2. **Mocks that are internally inconsistent go unnoticed.** The helper's header promises "mocks key on STATE". No check makes sure the mock server tells one story: here, the WS `serverTime` and the HTTP `serverNow` came from two clocks.
3. **Retries turn a 74% race into an occasional red.** At about 74% per attempt, three attempts all fail only about 40% of the time. Behind test 1 the rate is about 22% per attempt, so about 1% of jobs. Playwright reports a pass on retry as green (flaky). So the defect reached master and lived there quietly until a shard reshuffle (#355 added tests) put test 2 first in `webkit 4/4`.
4. **The browser that sees it is the one nobody runs locally.** Chromium lands AUTH_OK in about 30 ms and never loses the race. WebKit e2e runs in CI shards, not in `pnpm preflight` or the pre-push hook.
5. **The earlier guess was half right.** "The shard reshuffle moved it to first; cold-start timing around the build-info check" was correct about the trigger and the place. The timing is the AUTH_OK chain against the test's slide checks in a fresh browser, not the server's first request.

## What is unverified

- The fix in CI. Nothing is pushed. The proof is local, with WebKit 2272 on this 4-CPU container. The first CI WebKit shard run on a PR is the real check.
- Why WebKit runs the stub's 5 ms and 10 ms page-clock timers about 350 ms late, and why a fresh browser delays `load` relative to the boot. Both were measured, not isolated.
- The failing #357 (`f2cfe0332`) run. The log in hand shows test 2 passing behind test 1, and that job failed on `streaming-widget`.
- Chromium was measured with headless shell 1243, not the repo's pinned 1217.
- The off-hours update on real glass. This change proves the e2e and the product's recovery path in a browser, not a screen (the hardware matrix is the fleet claim).

## Rollback

Revert the commit. It touches only two test files and this document. The product, the deploy and the fleet are unaffected either way.
