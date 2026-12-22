# 2026-12-12 — Playwright E2E suite: triage and repair

Branch `claude/e2e-suite-repair` (not pushed), cut from `origin/master` 79d3b655f, merged with
`origin/master` d0892f441 and then f234cadbb (merges, not rebases) before the final runs. Model: Claude Opus 5.5, Claude Code
(subagent; the Lead reviews and merges). No API, schema, migration, workflow, emergency or
auth product code changed. One product fix, in the template builder.

## What was wrong

The full Playwright suite (`E2E Tests (Playwright / chromium|webkit)`) is not a required check.
It has had failing tests on every merge since about #429. Most of the red came from two
sources:

- **Stale tests.** These specs were written against UI that was later redesigned on purpose:
  - the screen drawer, in #444;
  - the newest-first playlists sort, in #434;
  - the onramp profile step, in #417;
  - the "Rotate, order and delete" popover, in b8e294f3b;
  - passkey sign-in moving from step 1 to step 2, in #427 and #432.
- **One product regression.** #458 floored both axes of the builder's canvas frame, so the
  frame's aspect drifted from the design's by up to a pixel.

From #444 on, the time-outs (each red test runs three times: once plus two retries) pushed
webkit 2/4, webkit 3/4 and chromium 2/2 past their 30-minute cap. Those shards were cancelled,
so every test after the cut-off point was never reported. The CI record is therefore a lower
bound.

## Classification table

Classes:

- **A**: product regression from a PR merged in #429–#462.
- **B**: stale test from an intended change.
- **C**: already red before #429.
- **D**: infrastructure, flake, or a race in the test.

"First red" is the first PR head (merge ref) whose E2E shard reported the test failing on its
final retry.

| Test | Engine(s) red in CI | Class | First red at | Cause | Action | Status (local, chromium, after merge) |
|---|---|---|---|---|---|---|
| builder-media-editing "adapted portrait directory fills the screen and saves numeric suite sorting" | chromium, webkit | A | #458 (passed at #457) | #458's `canvasFrameStyle` floored both width and height, so the frame aspect ≠ design aspect and the fill check misses by a fraction of a pixel | Product fix `canvas-frame-style.ts`: floor one axis, derive the other; jest test added | passes (see counts) |
| homebuilder-image-controls "canvas text … (landscape)", stage-width part | chromium, webkit | A (on top of C below) | masked by C; reproduced locally (stage width off by 5.33 px) | same #458 floor | same fix | passes |
| alert-watch-watchdog-drawer ×3 | both | B | #444 | drawer redesign: device facts moved from Overview → "Technical details" to Settings → Support tools → "Device details and measurements" | new helper `tests/e2e/helpers/screen-drawer.ts` (`openDeviceDetails`); same assertions | passes |
| companion-health ×2 (desktop, phone) | chromium ×2, webkit desktop | B | #444 | same; also the #444 drawer reads `/screens/:id/diagnostics` on open and the mock answered `[]` | `openDeviceDetails`; mock answers `emptyScreenDiagnostics()` | passes |
| corporate-screens "details and location map" | chromium | B | #444 | same | `openDeviceDetails` | passes |
| screen-device-settings ×2 | chromium ×2, webkit ×1 (cancelled shard) | B | #444 | Android and Wi-Fi controls moved into the Support tools rows `support-android` / `support-network` | open those rows; same per-PUT assertions | passes |
| screen-diagnostics ×4 (verdict pass/warn/fail, logs flow) | chromium | B | #444 | check and logs moved into Support tools rows `support-check` / `support-logs` | `openDiagnostics(page, 'check'\|'logs')` | passes |
| screen-display-facts ×4 | chromium | B | #444 | facts moved into device details; the "no native report" screen now shows the device card, not the content card | `openDeviceDetails`; asserts `screen-device-card`; tab panel `screen-panel-actions` | passes |
| screen-drawer-end-user ×2 | chromium | B | #444 | Technical details moved | `openDeviceDetails` | passes |
| screen-settings-location "inherits the group address…" | chromium | B | #444 | the address is now a collapsible Basics row; "Push update" → "Update now"; "Player app v… — up to date" → "App up to date" + "has 1.1.20" | reads the row and the new copy | passes |
| screen-tracked-push "a held push shows why…" | chromium, webkit (#462) | B | #444 | "Push update" → "Update now" | new label | passes |
| template-preview-and-startup ×4 | webkit (chromium shard never completed) | B | #444 | the drawer's diagnostics read; the `[]` mock took the drawer down | mock `/screens/display/diagnostics` with `emptyScreenDiagnostics()` | passes |
| playlists-bulk-select "check three, remove them" | both | B | #434 | gallery now sorts newest first; delete order is p1, p3, p5 | expected order updated | passes |
| playlists-gallery-v2 "desktop" | both | B | #434 | default sort is "updated"; "Playing now" is a sort option, not a default heading | asserts default value and no heading, then selects "playing" and asserts the heading | passes |
| passkey-phone-setup "two choices → … next visit: only 'Use your passkey'" | chromium | B | #432 (steady from #438) | the device memory now sends the next visit to the passkey step on step 2, which runs a discoverable-credential login the spec does not mock (it answers `/auth/passkeys/login/options` with 404) | **not fixed**: needs a real `/auth/passkeys/login/options` + `/verify` mock for the second visit; the edit touches the auth test path and I did not want to guess the intended second-visit contract | **still red** |
| local-dashboard-layout ×4 (child/standalone at 320/390 px) | both | C | before #424 | #417 added the "Add your name and language" profile step, which shows even when done | expected step count 4 → 5 and the profile link `/…/account` | **still red**: setup card is ≈370 px tall against the spec's `< 330` budget |
| operator-followups "getting started walks a new admin…" | both | C | before #424 | the #417 profile step | expects board, pair, publish, profile and the account link | passes |
| homebuilder-image-controls "canvas text …" (landscape + portrait) | both | C | #426 | b8e294f3b moved Delete into the "Rotate, order and delete" popover | opens the popover, then deletes; same restore and save assertions | passes |
| sign-in-steps "the email and Continue; nothing else to decide" | both | C | #427 | `autocomplete` on the email is now `username` (#427) | expects `username` | passes |
| sign-in-steps "passkeys: one visible 'Sign in with a passkey' button…" | chromium | C | #427 | passkey sign-in on step 1 was deliberately removed (#427, #432) | rewritten to assert the current design at the same strength: no passkey button, one submit, no options request, no alert, no "No passkey on this device" | passes |
| sign-in-steps "chromium: a passkey … signs in from step 1 — the real ceremony" | chromium | C | #427 | same | rewritten as "… signs in from step 2": seeds the device memory, runs the real ceremony against a CDP virtual authenticator, keeps the same verify-body assertions, one options call, zero password logins | passes |
| builder-save-integrity "Ctrl+S on a starter template saves the operator's own copy" | chromium (X), webkit (flaky) | D (race in the test) | #454 (spec added there) | the spec counted the copy's own settings PUT as a write to the preset; whether it landed before the check was timing | asserts the PUT ids equal `[COPY_ID]` after the URL settles (stronger: any preset write fails it) | passes |
| touch-template-from-scratch "deleting a page deletes its widgets, says which buttons stop working, and Review flags them" | webkit (chromium 2/2 cancelled before it) | B | #469 (PR heads c44cb442, dda7d3e4e) | #469 deliberately sends `expectZones=<count>` with the page delete so the API refuses a delete whose page changed underneath | expects `scene-lunch?zones=delete&expectZones=2` (stricter than before) | passes, both engines |
| streaming-widget "two streams on one board both play" | webkit | D | ≤ #424 | depends on the external `test-streams.mux.dev` HLS; frames stall | none (report only) | not run |
| sports-phone-run-view "K12-F15 … Escape cancels" | webkit | D (flake) | flaky once at #457 | intermittent | none | not run |
| Shard install failures | chromium 2/2 at #462, webkit 4/4 at #445, webkit 2/4 at #426 | D | — | `packages.microsoft.com` apt source returned 403 ("no longer signed") during `playwright install --with-deps`; at #426 apt could not find font packages | none (report only; see proposal) | — |

## Per-class counts

These count test × engine entries that were red in CI from #424 to #464. A test red on both
engines counts twice.

| Class | Red in CI | Fixed here | Still red |
|---|---|---|---|
| A | 2 (builder-media-editing:517 on chromium and webkit). The homebuilder landscape stage width is the same defect but is counted under C. | 2 | 0 |
| B | 36 (35 to #464, plus the #469 page-delete spec) | 35 | 1 (passkey-phone-setup, chromium) |
| C | 18 | 10 | 8 (local-dashboard-layout, 4 tests × 2 engines) |
| D | 4 test entries (streaming ×1, sports flake ×1, save-integrity race ×2), plus 3 shard install failures | 2 (the save-integrity race) | streaming and sports were not touched; install failures need a workflow change |

The fixes were verified locally on chromium. WebKit status is in the next section.

## How I ran things

- **CI evidence.** I used `gh api` REST: check-runs, then job logs for every E2E shard on the
  PR heads #424–#464. That is 187 shard logs. I parsed each test's final-retry result.
  - The webkit 2/4 and 3/4 and chromium 2/2 shards were cancelled at the 30-minute cap from
    #444 on, so I could not read the tests after their cut-off point. Those tests are not in
    the CI record.
  - #456, #461 and #463 have no E2E shards (docs-only or skipped). #464's E2E jobs were
    skipped.
- **Local setup.**
  - One `next dev` on port 3217 with `NEXT_PUBLIC_API_URL=http://api.invalid/api/v1`. Every
    API call is mocked by `page.route`; there is no database.
  - `playwright.sandbox.config.ts` with `E2E_BASE=http://localhost:3217`, run as
    `--workers=1 --trace off`.
  - The browsers were already present (no `playwright install`).
- **Runs after the merges** (chromium, `--retries=2` as in CI, one spec group at a time; the
  host was out of memory and the kernel was killing other sessions' browsers, see below):
  - After d0892f441:
    - playlists ×2, operator-followups, screen-tracked-push, screen-settings-location,
      homebuilder, sign-in-steps: **52 passed, 0 failed, 2 skipped** (the skips are by design).
    - Drawer specs (alert-watch, companion, corporate, device-settings, diagnostics,
      display-facts, drawer-end-user), template-preview, builder-save-integrity,
      builder-canvas-selection, local-dashboard-layout, passkey-phone-setup: **51 passed,
      5 failed, 2 flaky, 1 skipped**.
      - The 5 failures are the expected still-red tests: local-dashboard ×4 (370 vs < 330) and
        passkey-phone-setup.
      - The 2 flaky tests are template-preview :115 and :395, which passed on retry while
        chrome-headless processes were being OOM-killed.
  - After f234cadbb (chromium, no retries):
    - touch-template :1180, builder-pages-integrity, player-page-rotation: **10 passed**.
    - homebuilder, builder-save-integrity, builder-canvas-selection, builder-media-editing
      "commencement" ×2 and "adapted portrait": **15 passed**.
- **builder-media-editing** (the whole spec, 169-test combined run, chromium): the run was
  killed at 58 tests because other sessions were running the same spec on another dev server
  under one memory limit (about 1.9 GB free).
  - 48 passed, including `:517` "adapted portrait directory…" and every built-in-media case
    up to the clinic board.
  - 10 timed out after 1–2 min each: commencement ×2, standard React template, campus-grid ×2,
    atrium-register ×2, Brookfield copy ×2, forecast landscape.
  - None of those 10 is red in CI. A sibling session's run of the same spec without this
    branch, at the same time, timed out on a similar spread, including tests that passed
    here. I read these as contention, not as regressions.
  - Rerun of those cases with `--retries=2`: 9 passed, 1 flaky, 1 failed (commencement
    portrait: a poll timeout, then `page.goto: Page crashed`, an OOM).
  - After f234cadbb, with free memory and no retries, both commencement cases passed (see
    above). These cases are green on CI.
- **jest** (`--maxWorkers=2`): `canvas-frame-style.test.ts` + `builder-canvas-selection` tests,
  15/15 passed.
- **Earlier iterations** (chromium, before the merge):
  - 24 passed / 3 failed
  - 26 / 5
  - 83 / 11
  - 29 / 4 + 1 retry-pass
  - sign-in-steps + builder-save-integrity: 31 passed, 2 skipped (the screenshot-for-review
    tests that skip by design)
- **WebKit** (after f234cadbb, no retries):
  - First batch: touch-template :1180, builder-pages-integrity, player-page-rotation,
    alert-watch, companion-health, screen-tracked-push, sign-in-steps, template-preview,
    homebuilder, playlists ×2, operator-followups, local-dashboard-layout,
    screen-device-settings. Result: **64 passed, 16 failed, 3 skipped**.
    - 4 failures are local-dashboard (expected).
    - 9 are sign-in-steps tests I did not edit: :378 Back, the EULA tests, keyboard EULA,
      layout ×3, axe step 2 SSO. They fail the same way with **master's own copy of the
      spec** (checked by running `origin/master`'s file under a temporary name). They all
      pass on CI WebKit against the production build (the dda7d3e4e webkit 4/4 log shows
      them ✓).
    - So they are a local WebKit / `next dev` difference, not a regression and not my
      edit. I have not root-caused them.
    - 3 are template-preview: :59 ×2, which passed in the rerun, and :325 "cross-fade over
      about 250 ms", a local timing difference that passes on CI WebKit.
  - Second batch: builder-save-integrity, builder-canvas-selection, builder-media-editing
    (commencement ×2, adapted portrait), diagnostics, display-facts, drawer-end-user,
    corporate, settings-location. Result: **33 passed, 3 failed**.
    - The 3 failures are corporate-screens :171 ×2 and :194, tests I did not edit.
    - Run alone, corporate-screens passed **6/6 in WebKit and 6/6 in chromium**.
  - Per-test WebKit status for everything I changed: all pass, except local-dashboard and the
    sign-in tests I edited. Of those, :207 passes on WebKit; :229 and :261 are chromium-only
    tests.

## What is still red, and what I recommend

0. **WebKit shards 2/4 and 3/4 time out even when green**: see the section on cancelled shards; the six-shard diff needs the owner's go.
1. **local-dashboard-layout ×4 (both engines).** Setup card height ≈370 px against `< 330`.
   - The test is not stale in intent. It is a phone-height budget, and the card grew when
     #417 added a fifth step.
   - Either the budget is raised to fit five steps, or the card is made more compact (for
     example, the done profile step collapses).
   - This is a product/design decision for the Lead or owner. I did not raise the number.
2. **passkey-phone-setup chromium "… next visit: only 'Use your passkey'".** Since #432 the
   second visit goes to the step-2 passkey prompt and runs a real discoverable login.
   - The spec still answers `/auth/passkeys/login/options` with 404.
   - Fix: mock options and verify for the second visit, the same way `sign-in-steps` now does
     with a CDP virtual authenticator.
   - Test-only, but on the auth path; left for the Lead.
3. **streaming-widget webkit.** It depends on a public HLS host. Recommend serving a small
   local HLS fixture from the test server.
4. **Shard install failures (class D).** I propose this workflow change but did not make it,
   because I did not edit `.github/workflows/`:
   - Before `playwright install --with-deps`, remove the stale Microsoft apt source:
     `sudo rm -f /etc/apt/sources.list.d/microsoft-prod.list`.
   - Alternatively, run `apt-get update` with that source ignored.
   - This removes the 403 that failed chromium 2/2 at #462 and webkit 4/4 at #445.

## Why three shards end CANCELLED (webkit 2/4, webkit 3/4, chromium 2/2)

I read the runs; I did not guess.

- **Not a concurrency group.** The cancel came from the job timeout. On c44cb442 and
  dda7d3e4e the check-run annotations of the cancelled shards read "The job has exceeded the
  maximum execution time of 30m0s". Each ran 30m13s–30m17s from start to cancel, against
  `timeout-minutes: 30` on the `e2e` job.
- **Not a hung spec.** Every cancelled log keeps reporting tests up to the last second before
  the cancel. The only silent stretches are tests failing slowly, for example companion-health
  at 3.0 min per attempt.
- **What filled the 30 minutes.** These are failed attempts (each red test runs three times),
  summed from the logs:

  | Shard | Failed-attempt time | Notes |
  |---|---|---|
  | chromium 2/2 | about 30 worker-minutes over 2 workers, so about 15 wall minutes | 69 failed attempts. It reached test 517 of 677. |
  | webkit 2/4 | 9.4 min | companion-health ×3 at 3.0 min each. It reached about test 219 of 339. |
  | webkit 3/4 | 3.3 min | It reached test 326 of 338. |

- **What my branch fixes.** It turns all of chromium 2/2's red tests green except
  local-dashboard ×4 and passkey-phone-setup. It turns every webkit 2/4 red test green
  (companion-health, builder-media-editing :517). Webkit 3/4 keeps only local-dashboard ×4.
  That removes most of the wasted time.
- **What it does not fix: the WebKit shards are too big for the cap even when green.**
  - Green webkit 2/4 runs took **24.4–28.6 min** of test time (#438, #439, #443, #445, #446).
  - Green-ish webkit 3/4 runs took **26.1–28.8 min** (#429, #432, #434, #437, #438).
  - Add about 2 min of setup (checkout, install, browser install, unpack) and that is 27–31
    min against a 30-min cap.
  - The workflow's own comment still says "sized so a shard finishes in ~20 minutes" from
    measurements in October. The suite has grown about 15% since (328 → 339 tests per WebKit
    shard), and many specs are heavier.
- **Proposed fix (workflow change; not made, needs the owner's go).** Split WebKit into six
  shards. Each then holds about 225 tests, about 17–19 min, setup included. `e2e-report` and
  `e2e-shard-verdict.cjs` take any shard count (they glob `e2e-blob-<browser>-*`), so nothing
  else changes. Exact diff for `.github/workflows/ci.yml`:

  ```diff
  @@ jobs.e2e.strategy.matrix.include
             - { browser: chromium, shard: 1, of: 2, workers: 2 }
             - { browser: chromium, shard: 2, of: 2, workers: 2 }
  -          - { browser: webkit, shard: 1, of: 4, workers: 1 }
  -          - { browser: webkit, shard: 2, of: 4, workers: 1 }
  -          - { browser: webkit, shard: 3, of: 4, workers: 1 }
  -          - { browser: webkit, shard: 4, of: 4, workers: 1 }
  +          - { browser: webkit, shard: 1, of: 6, workers: 1 }
  +          - { browser: webkit, shard: 2, of: 6, workers: 1 }
  +          - { browser: webkit, shard: 3, of: 6, workers: 1 }
  +          - { browser: webkit, shard: 4, of: 6, workers: 1 }
  +          - { browser: webkit, shard: 5, of: 6, workers: 1 }
  +          - { browser: webkit, shard: 6, of: 6, workers: 1 }
  ```

  A secondary, optional change: lower CI `retries` from 2 to 1 for the E2E shards, so a red
  test costs two attempts, not three. I do not recommend it alone, because it reduces flake
  tolerance.
- **The other install-step fix** proposed above (removing the Microsoft apt source) is
  independent of this.

## Product observation (not fixed)

The #444 screen drawer reads `/screens/:id/diagnostics` when it opens. A response of the wrong
shape (`[]`) takes the whole drawer down, which detaches it mid-test. A real API that returned
a partial or older payload would do the same to an operator. A defensive parse there would keep
the drawer up. This is flagged here, not changed.

## The process gap

The E2E suite runs on every pull request and reports, but it is not a required check and
nobody read it. For a month, every merge carried 20–60 red tests. Most of them were honest
signals that a redesign had left its spec behind, and one was a real regression (#458). Each
red test burned three time-outs, which pushed shards past their cap and cancelled them. So the
suite stopped reporting most of its own tests exactly when it had the most to say, and "the E2E
job is red" became background noise. A suite that is allowed to stay red teaches everyone to
ignore it. The suite needs either:

- **an owner and a rule:** a redesign PR updates its specs, or the Lead does not merge on red
  E2E; or
- **a required, stable subset:** the screen drawer, builder canvas, sign-in and playlists specs
  would have caught every class A and B item above on the day it landed.
