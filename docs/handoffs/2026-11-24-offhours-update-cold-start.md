# Off-hours update e2e: the nightly test raced the realtime AUTH_OK (2026-11-24)

Branch `claude/offhours-update-cold-start`, cut from `origin/master` `cb0b052c1`. Test-harness change only: `apps/web/tests/e2e/player-offhours-update.spec.ts` and `apps/web/tests/e2e/helpers/mock-player.ts`. No product code, no emergency code, no schema, no CI definition. Not pushed; the Lead owns the pull request and the merge.

Who: workflow subagents in Claude Code on the web. The author of both rounds was Claude Opus 5.5 (the commits are signed so). Round 1 wrote the fix. The three round-1 reviewers (mechanism, test integrity, product) were Claude Fable 5.2 (corrected 2026-11-30; this line first named them as Claude Opus 5.5). Each failed to refute it, and all three asked for a committed e2e of the cold path. Round 2 added that test (test 5) and the reviewers' should-fix items. No different-vendor review yet.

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
- **Why WebKit and not Chromium (observation 4).** The time from the stub dialling (`[Player WS] Connecting`) to the runner seeing AUTH_OK was a median of 352 ms in WebKit (range 265-545 ms, n=14). In Chromium it was a median of 29 ms (range 12-38 ms, n=8). The stub only waits 5 ms and then 10 ms on the page clock. In Chromium, AUTH_OK landed before the test saw the slides in 8 of 8 runs. In WebKit the AUTH_OK chain takes longer than the gap the test usually leaves. **Why the two short timers run late** (found by the round-1 mechanism reviewer; checked against the Playwright 1.59.1 source, `lib/generated/clockSource.js`):
  - The fake clock runs the page timers that are due one at a time, and after each one awaits a real `setTimeout` (`_callFirstTimer`), so each due timer costs at least one real macrotask.
  - A batch (`_runTo(to)`) runs only timers due at its target `to`, which is fixed when the batch starts. While a batch is in flight the clock does not re-arm (`_updateRealTimeTimer` returns early). A timer that comes due meanwhile, like the stub's 5 ms "open" and then its 10 ms AUTH_OK, waits for the whole batch and the next real-time timer.
  - So the AUTH_OK chain queues behind every due app timer, the faked `requestAnimationFrame` callbacks (due on 16 ms page-time frames) and, in WebKit, the spec's 25 ms sampler (see below).
  - `fastForward` (`_innerFastForwardTo`) moves every timer due before its target to the target and runs that batch. The stub's "open" then fires at the target and schedules AUTH_OK 10 ms past it, outside the jump.
  - Dose-response, from the reviewer's runs: master plus one extra 10 ms page interval failed 10/10, and the fix under the same load passed 6/6.
  - Not measured: whether the browsers' 4 ms clamp on nested timeouts adds to each step.

  Chromium has the same mechanism, but there AUTH_OK landed in about 30 ms.
- **Why first in a fresh worker (observations 1 and 3).** In a fresh WebKit browser, `page.goto` (the `load` event) resolved later: a median of 622 ms from test start on first attempts, against 346 ms when test 1 had warmed the same browser. The app still dialled the socket at about the same moment (median 1121 ms against 1091 ms). So the test's first slide checks landed just after the slides rendered. When the clock was still unverified just before the fastForward, the test had seen the three slides 26-226 ms after the dial (median 77 ms, n=12, fresh browser) or 7-70 ms after it (n=3, warmed browser). When the clock was verified, it saw them 287-493 ms after the dial (n=6), which was after AUTH_OK. How the fresh browser shifts `load` relative to the boot is measured, not explained. When #355 reshuffled the shards, test 2 moved to first in `webkit 4/4`. A latent race became a frequent one.
- **Observation 2 (attempt 1 failed in 16.1 s, retry #1 failed in 11.7 s, retry #2 passed in 2.4 s).** Each attempt is an independent draw. Its failure rate depends on load, because it is a queue race. Two local figures, both for test 2 first in a fresh worker:
  - The author's batches: 29/39 first attempts failed (74%).
  - The mechanism reviewer's batches: 10/18 (56%). With one extra 10 ms page interval: 10/10.

  The 16.1 s is about 6 s for the first page in a fresh CI browser against a cold server, plus the 10 s poll. The 11.7 s is about 1.7 s plus 10 s. In the author's batches, 17 of 39 runs failed all three attempts, which is close to 0.74 cubed.
- **CI logs.** The `4f495705d` log matches the table. In the `f2cfe0332` log that was downloaded for this task, test 2 is #10 and **passed** (2.4 s) right after test 1 (#9). That job failed on `streaming-widget.spec.ts`. The failing run for #357 must be a different attempt that is not in hand, so it is not verified here.

### The product question: can a real screen miss its window this way?

No. This was proved with a scratch spec (not committed; it is in the scratch directory). The realtime socket never authenticates (`wsMode: 'fail'`), so no AUTH_OK ever stamps the clock. The only measurement is the window's own re-measure. The clock was installed at 03:30 Chicago, the test fast-forwarded to the first check, then one more 30 s tick:

| `realtime/time` answers on | First decision | Measured offset | Next tick | Runs |
|---|---|---|---|---|
| Node's clock (master's helper) | `wait:clock-unverified` | +3,838,434,193 ms | `wait:outside-window`, never armed (judged on the runner's real 12:44 Chicago) | 3/3 |
| the page's clock (one-clock server) | `wait:clock-unverified` | -11 to 0 ms | `apply:nightly:item`, armed | 3/3 |
| the fixed helper, with no override | `wait:clock-unverified` | 0 to 7 ms | `apply:nightly:item`, armed | 3/3 |

A real API answers `/realtime/time` on the same clock that stamps AUTH_OK. So the product's cost for a cold first decision is one `UPDATE_TICK_MS` (30 s) inside a window of at least 40 minutes (03:00 + jitter of up to 20 minutes, to 04:00). The re-measure is single-flight (`planClockRelearn`). A reachable API is measured once: the first re-measure succeeds, the clock is verified, and it is not measured again unless the device clock steps. Only failures repeat. The gap after k consecutive failures is 30 s × 2^k, capped at 15 minutes (`clockRelearnGapMs`), so retries come 1, 2, 4 and 8 minutes apart, then every 15 minutes. The round-1 product reviewer saw exactly that with an endpoint that failed twice: attempts at ticks 0, 2 and 6, armed at tick 7. Round 2 made this path a committed e2e, test 5 (next section).

### The cold path, now a committed e2e (round 2): test 5

All three round-1 reviewers asked for this. The `markLive` wait keeps tests 1, 2 and 4 off the cold path, so without test 5 a regression in `relearnClockIfDue` or `relearnServerClockOffset` was caught only by the unit tests and the `updateClockWiring` source guard. Test 5 is in the same describe and uses the same helpers. It is adapted from the round-1 scratch probe, which is not committed. It is deterministic: `wsMode: 'fail'`, so no AUTH_OK can arrive and nothing races, and it uses `fastForward` with no sleeps.

1. The clock is installed at 03:30 Chicago. The realtime socket fails and the SSE stub never authenticates. Three slides are up and the render proof matches. Precondition: `state().clock` equals `{ verified: false, reason: 'never-measured' }`.
2. `fastForward(31_000)` runs the first build-info check. The first decision's log line must contain `(clock-unverified;`, so the test really covers the path, and the window must not be armed.
3. The player measures the clock itself. `clock.verified` becomes true, the log says `server clock measured for the update window: offset <same value> ms`, and at least one `GET /api/v1/realtime/time` was made. **Sane offset:** at most 2,500 ms, which is half the 5 s round trip the player accepts. The two-clock mock gave +3.8e9 ms. `lastDecision` is still `wait:clock-unverified`, not armed.
4. `fastForward(30_000)`, one `UPDATE_TICK_MS`: the `nightly window open — applying at the next item boundary` line appears, after exactly one refusal.

| Run | Condition | Result |
|---|---|---|
| WebKit 2272, 10 runs, a fresh prebuilt `next start` and a fresh worker per run, test 5 alone, `CI=true`, retries 0 | clean build | **10/10 passed** first attempt (1.3-1.9 s). Measured offsets: 0, -11, 4, 0, -4, 0, 0, -1, 0, 0 ms. One time request each. |
| Chromium (headless shell 1243), 5 runs, same condition | clean build | **5/5 passed** (0.7-1.0 s). Offset 0 ms in all 5. |
| Whole spec file, WebKit, a fresh server, CI knobs (retries 2) | clean build | **5/5 passed**, every one on the first attempt |
| Whole spec file, Chromium 1243, same | clean build | **5/5 passed**, every one on the first attempt |

**Not vacuous.** The product mutations were temporary edits in `page.tsx`, gated on `navigator.language` and built once. The source was reverted (`git checkout`, empty diff) and rebuilt clean before the green runs above. Patch: `mutation-m1-m2.patch` in the session scratch directory.

| Mutation | Runs | Result |
|---|---|---|
| None (en-US) on the mutated build | 2 | passed 2/2 |
| M1 (fr-FR): `relearnClockIfDue` measures but never calls `noteServerClockMeasured(offset)` | 2 | **FAILED 2/2**: "the player never measured the server clock itself" |
| M2 (de-DE): `evaluate` no longer calls `relearnClockIfDue()` on `clock-unverified` | 2 | **FAILED 2/2**: same assertion |
| Test-side M3: the helper's `/realtime/time` back on Node's clock (the two-clock mock), clean build | 2 | **FAILED 2/2**: "measured offset 3848700046 ms" |
| Test-side M4: `wsMode: 'fail'` removed, so the stub's AUTH_OK can arrive, clean build | 3 WebKit + 3 Chromium | **FAILED 6/6** at the precondition: "no AUTH_OK measured the clock". The test refuses to pass when it is not on the cold path. |

M3 and M4 were temporary edits of the two test files, restored from a backup and checked by sha256.

### The fix

1. **`player-offhours-update.spec.ts`, `markLive`:** after the slides and the render proof, the test also waits for `__eduBundleUpdate.state().clock.verified === true`. That is the exact input the nightly branch reads (`decideUpdateApply` returns `clock-unverified` without it, `updateClock.ts` rule 1). Before the first build-info check it can only come from the realtime AUTH_OK. The window's own re-measure runs only after a decision, and the stale-drop relearn only after a dropped push, which none of these tests deliver before then. It is the right readiness signal because the test's premise is a live screen inside the window, and a live screen has measured its server clock. It is a state hook, which harness rule 14 allows, and no timeout changed: it reuses the 20 s bound `markLive` already gives the render proof. Normally it resolves in under 400 ms. Tests 1 and 4 also call `markLive`, and the wait is correct for them too.
2. **`helpers/mock-player.ts`:** `GET /api/v1/realtime/time` now answers with the page's own `Date.now()` (`page.evaluate`), which is the clock the stub's AUTH_OK is stamped on. If the page cannot answer (mid-navigation) the request is aborted, so the measurement fails and is not replaced with a wrong value. Without this, any spec that installs `page.clock` and lets the player re-measure has the nightly window, and the stale-drop relearn, judged on the CI runner's wall clock. Four mock-player specs install a page clock: this one, `player-live-deployment`, `player-never-interrupt` and `player-bad-file`. Their daytime premises (for example 14:00 UTC in `player-live-deployment`, whose own comment says a live CI clock can enter the window) would then flip to "inside the window" whenever a re-measure happened during 03:00-04:00 at the runner. That follows from the code; it was not observed. For specs that do not install a page clock, the answer is the same instant within a few milliseconds. The `page.evaluate` is a real protocol round trip, not a page timer, so the fake clock neither delays nor advances it (a comment in the helper now says so).
3. **Round 2, test 5:** the cold path as a committed e2e (section above).
4. **Round 2, comments:** the `markLive` comment now names the fake-clock queue mechanism. The sampler comment now gives the measured browser split (below).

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

### Two harness facts checked in round 2

**The 25 ms sampler in test 2 is a real interval in Chromium and a page-clock interval in WebKit.**
- The old comment said "a REAL interval, untouched by the page's fake clock". The round-1 mechanism reviewer said it is faked. Each is right in one browser. The comment now says so.
- Source, Playwright 1.59.1: `page.clock.install()` adds the clock as a context init script.
  - Chromium (`crPage.js`) registers each init script on the open page as it is added (`Page.addScriptToEvaluateOnNewDocument`), so the sampler, registered first, runs first and binds the native `setInterval`.
  - WebKit (`wkPage.js`) rebuilds one bootstrap script from `allInitScripts()`, with context scripts before page scripts, so the sampler binds the fake one.
- Scratch probe (an init script registered before `page.clock.install`, then a 500 ms real wait and a 31 s `fastForward`, before and after a reload):
  - WebKit: `Date` fake at init, `setInterval` not native, 20 ticks per real 500 ms, +1 per fastForward.
  - Chromium 1243: `Date` real at init, `setInterval` native, 20 ticks per 500 ms, +0 per fastForward.
- The sampler reads `Date.now()` per sample, so its `t` is the page clock in both.
- The sampler's behaviour is unchanged. Only the comment and the variable name changed. With the `markLive` wait it no longer decides the race (test 2 green, 30/30 in round 1).

**Eight specs answer `/realtime/time` themselves. Seven of those stubs are dead; the eighth is live and correct.**
- The player reads that endpoint in two places, and both read the key `serverNow`:
  - `relearnServerClockOffset` in `staleDropRecovery.ts` (`body?.serverNow`), used by the update window's re-measure and the stale-drop relearn;
  - the sync clock's HTTP fallback in `page.tsx` (`j.serverNow`), which runs only while the manifest has `sync.enabled`.
- `serverTime` is read only from a realtime AUTH_OK payload.
- The seven `serverTime` stubs on Node's clock: `player-chromium83-shim`, `player-deploy-skew`, `player-offline-lazy-renderer`, `website-tabs`, `player-poster-canvas`, `player-canvas-geometry` and `player-poster-explicit-canvas`.
  - They can never supply a clock. If one were asked, `offsetFromTimeSample` would get `undefined` and the measurement would fail, which is the same as an unreachable endpoint. The sync fallback would ignore it.
  - By code reading, not by a run, none of the seven reaches a reader. None installs a page clock or enables sync. None makes `/api/build-info` report a different bundle, so the update window never re-measures. The only pushes are `player-canvas-geometry`'s, stamped `Date.now()` after an AUTH_OK on the same clock, so no stale drop.
  - So they are dead, not latent. They cannot bring back two clocks while the key is wrong. The trap is a future edit that "fixes" the key to `serverNow` and keeps Node's `Date.now()` in a spec that installs a page clock. That spec should answer on the page clock, as the helper does.
- `multiscreen-sync` answers `serverNow: Date.now()` from Node. That answer is live: its manifest enables sync, so the HTTP fallback reads it whenever no WS `TIME_PONG` sample has landed in the last 25 s. It is also correct: that spec installs no page clock, and its premise is the one OS clock both pages share.
- None of the eight changed in this branch. None installs a page clock, so none is wrong for such a test today.

### Proposal only, not implemented

The round-1 product reviewer proposed this: when the update window's own re-measure succeeds, or an AUTH_OK lands just after a `clock-unverified` decision, call `evaluate()` at once instead of waiting for the next 30 s tick. The cost today is at most one 30 s tick in a window of at least 40 minutes, so this is optional. It is a product change to the player, so it belongs in its own reviewed change. Test 5 pins today's behaviour ("arms at the next tick"). That change would arm sooner and would need test 5's step 4 updated with it.

### Gates run

- `eslint` on both changed files: 0 errors. One warning, already present on master: an unused `eslint-disable no-console` in test 2.
- `tsc --noEmit -p apps/web/tsconfig.json` (the whole web project, tests included): clean.
- The four page-clock mock-player specs (`player-offhours-update`, `player-live-deployment`, `player-never-interrupt`, `player-bad-file`), one fresh server, CI knobs: **WebKit 19/19 passed, Chromium (headless shell 1243) 19/19 passed**, every one on the first attempt.
- The other 20 mock-player spec files (92 tests), WebKit, one fresh server, CI knobs, to cover the shared helper change: **75 passed, 17 skipped, 0 failed, 0 flaky**. The 17 skips are the specs' own static `test.skip` conditions on the browser (Chromium-only video and service-worker cases), which this diff does not touch.
- Jest, the related player unit tests (`offHoursUpdate`, `updateClock`, `updateClockWiring`), as a sanity run (no player code changed): 3 suites, 51 tests passed.
- `node scripts/check-rulebook.cjs`: PASS, no offences.
- Round 2: `eslint` on both changed files gave 0 errors, with the same pre-existing warning. `tsc --noEmit -p apps/web/tsconfig.json` (incremental; `--listFilesOnly` confirms both e2e files are in it) was clean. The test 5 runs and the whole-spec runs are in the table above. `node scripts/check-rulebook.cjs` passed.
- Not run, because it does not apply: the cross-browser `k12-menu-bridge` script. It exercises board templates, not the player e2e, and nothing it covers changed.

## Investigation 1: why the test failed

The nightly branch gained a precondition on 2026-11-14 (`d2e83572e`, "decide the nightly update window on the server clock"): no verified server clock means `wait:clock-unverified`. That commit changed the unit tests and the source guard, but not this e2e, whose premise now depends on that precondition. Nor did it change the mock helper, whose `realtime/time` had answered on Node's clock since it was written. That was harmless until the window began to trust a re-measure as a clock. Test 2 never waited for the clock. Its first decision raced the stub's AUTH_OK, and in a fresh WebKit browser AUTH_OK usually lost. Losing meant the arm was 30 s away, and with the two-clock mock the window was also judged on the runner's real time.

## Investigation 2: why our system let it reach CI and keep failing intermittently

1. **A new precondition with no readiness audit of its e2e.** The 2026-11-14 change added an input to the decision under test. Nothing ties a decision's inputs to the readiness waits of the specs that assert that decision. Harness rule 14 says what to wait on ("a rendered element or an exposed state hook"), but not that a new decision input needs its own wait.
2. **Mocks that are internally inconsistent go unnoticed.** The helper's header promises "mocks key on STATE". No check makes sure the mock server tells one story: here, the WS `serverTime` and the HTTP `serverNow` came from two clocks.
3. **Retries turn a frequent race into an occasional red.** The per-attempt rate depends on load: 74% in the author's batches and 56% in the mechanism reviewer's. At those rates, three attempts all fail in about 40% or about 18% of jobs. Behind test 1 the rate was about 22% per attempt, so about 1% of jobs. Playwright reports a pass on retry as green (flaky). So the defect reached master and lived there quietly until a shard reshuffle (#355 added tests) put test 2 first in `webkit 4/4`.
4. **The recovery path had no e2e.** The cold path (no clock, then a re-measure, then the arm) was covered only by unit tests and a source guard, and the e2e that should have exercised its premise raced into it by accident. Test 5 now covers it on purpose.
5. **The browser that sees it is the one nobody runs locally.** Chromium lands AUTH_OK in about 30 ms and never loses the race. WebKit e2e runs in CI shards, not in `pnpm preflight` or the pre-push hook.
6. **The earlier guess was half right.** "The shard reshuffle moved it to first; cold-start timing around the build-info check" was correct about the trigger and the place. The timing is the AUTH_OK chain against the test's slide checks in a fresh browser, not the server's first request.

## What is unverified

- The fix in CI. Nothing is pushed. The proof is local, with WebKit 2272 on this 4-CPU container. The first CI WebKit shard run on a PR is the real check.
- Why a fresh browser delays `load` relative to the boot. It was measured, not isolated. (Why the stub's AUTH_OK lands late is now explained by the fake clock's queue, above. The size of each step, including any 4 ms nested-timeout clamp, was not measured.)
- Test 5 in CI. It is proven locally: WebKit 10/10 and Chromium 1243 5/5, cold. CI's first run on both browsers is the real check.
- The failing #357 (`f2cfe0332`) run. The log in hand shows test 2 passing behind test 1, and that job failed on `streaming-widget`.
- Chromium was measured with headless shell 1243, not the repo's pinned 1217.
- The off-hours update on real glass. This change proves the e2e and the product's recovery path in a browser, not a screen (the hardware matrix is the fleet claim).

## Rollback

Revert the branch's commits (round 1 and round 2). They touch only two test files and this document. The product, the deploy and the fleet are unaffected either way.
