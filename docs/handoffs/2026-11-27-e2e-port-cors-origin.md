# E2E: `E2E_PORT` now moves the CORS origin too (2026-11-27)

**Status.** Branch `claude/e2e-port-cors-origin`, cut from `origin/master` `2cd91e258`. Test harness only: no product code, no CI workflow file. Written by Claude Fable 5.2 in Claude Code; two independent verification rounds have run (see Review); the round-2 must-fix was applied by the Lead (Claude Opus 5.5). The owner waived the different-vendor review in writing.

## Situation

`apps/web/playwright.config.ts` has an opt-in `E2E_PORT` so a local run can serve its own prebuilt build beside another session's server on :3000. It moved the server and the browser's `baseURL`. It did not move the origin the specs' mocked API answers CORS for: 27 specs took that from `process.env.E2E_BASE || 'http://localhost:3000'`, 8 more wrote `http://localhost:3000` as a literal (5 as the CORS origin, 3 as a URL to load or a fallback), 2 built it from `E2E_PORT` on their own, and 1 read `E2E_BASE` with no fallback at all. With `E2E_PORT=3201` and nothing else, the page is on :3201, the mock allows :3000, and the browser refuses every credentialed mocked response. The specs then fail on a missing element or "can't reach the server", which reads like a product failure. Four earlier handoffs each rediscovered this and worked around it by also setting `E2E_BASE`.

## What changed

- `apps/web/tests/e2e-base.ts` (new): the one resolver. Neither variable set gives `http://localhost:3000`; `E2E_PORT` alone gives that port's origin; `E2E_BASE` alone names the port; both with the same port is fine; both with different ports is an error, because that run could not agree with itself.
- `apps/web/playwright.config.ts`: calls the resolver and exports the answer (`E2E_BASE`, `E2E_PORT`, and `PLAYWRIGHT_BASE_URL` if unset, as before) so workers, `global-setup.ts` and `e2e-webserver.cjs` read the same thing.
- `apps/web/tests/e2e/helpers/e2e-origin.ts` (new): `E2E_ORIGIN` for specs. 38 specs now import it instead of reading the environment or writing the port.
- `apps/web/playwright.sandbox.config.ts` + `tests/e2e-sandbox-default.ts` (new): the sandbox default (:3100) is set before the base config resolves, so the sandbox run also has one origin. Before, with nothing set, the sandbox browsed :3100 while the specs allowed :3000.
- `apps/web/tests/e2e/e2e-origin-contract.spec.ts` (new, 4 tests, no page opened): the spec origin equals the `baseURL` origin; the resolver's cases; the real helper loaded in a process of its own on another port (so the check means something at the default port, the only one CI runs); and a scan that fails when any file under `tests/e2e/` or `tests/fixtures/` writes `localhost:3000` / `127.0.0.1:3000` in code or reads `E2E_BASE` / `E2E_PORT` itself. Only the contract spec is exempt from the scan; the helper every spec imports is scanned too. It runs in the existing E2E shards, so the rule has a mechanism without a workflow change.
- `apps/web/tests/global-setup.ts`: its fallback now comes from the resolver rather than a literal.

Not changed: `apps/web/tests/e2e-webserver.cjs` still reads `E2E_PORT` with a `'3000'` fallback (it is CommonJS and the config always passes the resolved port). The repo-root `playwright.config.ts` and `tests/` are a different suite (they need a live API on :3000) and are out of scope.

## Evidence

All runs on one 16 GB / 4 CPU machine through the machine-wide lock, against one production build of this tree (`NEXT_PUBLIC_API_URL=http://api.invalid/api/v1 pnpm --filter web build`; only test files differ between red and green). Every Playwright run: `CI=true E2E_PREBUILT=1 … --workers=1 --retries=0`, with `E2E_BASE`, `E2E_PORT` and `PLAYWRIGHT_BASE_URL` removed from the environment first. WebKit is Playwright's build 2272 through the repo config. Chromium is the preinstalled headless shell 1243 through a scratch config (the repo pins a different build). Logs were in the session scratch directory and are not durable.

**The resolved config, nothing set (what CI runs).** Printed before and after by importing `playwright.config.ts` and serialising the default export, once with no variables and once with `CI=true E2E_PREBUILT=1`. The config object is byte-identical in both: `use.baseURL` `http://localhost:3000`, `webServer.url` `http://localhost:3000`, `webServer.env.E2E_PORT` `"3000"`, and every other field. The one difference is in the environment the config exports: `E2E_BASE` and `E2E_PORT` were unset and are now `http://localhost:3000` and `3000` (`PLAYWRIGHT_BASE_URL` was and is `http://localhost:3000`). No workflow sets any of the three (`grep -rnE "E2E_BASE|E2E_PORT|PLAYWRIGHT_BASE_URL" .github` returns nothing). `playwright test --list` with nothing set: see "Collection" below (an earlier figure here, 1144 in 119 files, did not reproduce and is withdrawn).

| Setting | Before | After |
|---|---|---|
| nothing | browser :3000, specs allow :3000 | same |
| `E2E_PORT=3201` | browser :3201, specs allow :3000 | browser :3201, specs allow :3201 |
| `E2E_BASE=http://localhost:3201` | browser and server :3000, specs allow :3201 | browser, server and specs :3201 |
| both, :3201 | all :3201 | same |
| `E2E_PORT=3201`, `E2E_BASE=…:3999` | browser :3201, specs allow :3999 | refused with a message naming both |
| sandbox config, nothing | browser :3100, specs allow :3000 | browser :3100, specs allow :3100 |
| sandbox config, `E2E_PORT=3205` | browser :3100 (the port was ignored), specs allow :3000 (or :3205 in the two that read `E2E_PORT`) | browser :3205, specs allow :3205 |

**Red (master's files, `E2E_PORT=3201`, WebKit).**
`E2E_PORT=3201 pnpm exec playwright test --config playwright.config.ts tests/e2e/{builder-tile-click-adds-widget,templates-delete-in-use,template-preview-and-startup,organization-url,assets-bulk-delete,operator-followups,homebuilder-image-controls,screen-settings-location,broadcast-composer,pill-wave-admin}.spec.ts --project=webkit`
64 tests: **42 failed, 22 passed** (31.1 min). Failed files: `builder-tile-click-adds-widget` 3/3, `templates-delete-in-use` 11/11, `template-preview-and-startup` 13/13, `organization-url` 4/4, `assets-bulk-delete` 5/5, `operator-followups` 2/2, `homebuilder-image-controls` 4 of 5. Two of the three files that passed take the origin from the page (`screen-settings-location`, `broadcast-composer`). The third, `pill-wave-admin`, built its origin from `E2E_PORT`, but that is not why it passed: the verification round found it passes 8 of 8 even when every mocked response is refused for CORS, because its assertions do not depend on the mocked API. It is no evidence for or against this change; that insensitivity is older than this branch and is named under Unverified.
That it is CORS and nothing else: the same command for `builder-tile-click-adds-widget` and `organization-url` with `--trace=on` failed 7 of 7, and the recorded browser console holds 467 lines of `Origin http://localhost:3201 is not allowed by Access-Control-Allow-Origin. Status code: 200` and 48 of the same with `Status code: 204` (the preflights).

**Green (this branch, same build, same command plus the contract spec).** 67 tests: **67 passed, 0 failed** (4.6 min).

**Wider green, WebKit, `E2E_PORT=3201`.** All 38 changed specs plus the contract: 253 tests, **240 passed, 13 skipped, 0 failed** (23.1 min). The 13 are the specs' own existing in-test skips (Chromium-only passkey ceremonies, screenshot runs gated on a variable, the sign-up tests).

**Default port, WebKit, nothing set.** Contract + `builder-tile-click-adds-widget` + `organization-url`: 10 passed, 0 failed.

**Negative control.** Only the fix reverted (the helper back to `E2E_BASE || 'http://localhost:3000'`, the config no longer exporting `E2E_BASE`), `E2E_PORT=3201`, WebKit, contract + the two specs above: **9 failed, 1 passed**. Both origin tests of the contract fail, all 7 product tests fail, and the console again holds 467 + 48 of the `not allowed by Access-Control-Allow-Origin` line. Restored, then the wider green above was run.
Scan control: a scratch spec containing `const WEB = 'http://localhost:3000'` makes the third contract test fail and name the file and line; removed afterwards.

**Chromium, `E2E_PORT=3201`.** Contract + the ten named specs: 67 tests, 66 passed, 1 failed. The failure is not this change; see the next section.

**Static.** `pnpm exec tsc --noEmit` in `apps/web`: exit 0. `eslint` on the changed harness files: 0 errors (2 existing unused-directive warnings in `global-setup.ts`).

**Repair round (2026-11-29): the contract's own gap.** The verification round changed the helper to `export const E2E_ORIGIN = 'http://localhost:3000'` and the contract passed 3 of 3 with nothing set, because the scan exempted the helper and the first test compares :3000 with :3000 at the default. Fixed by exempting only the contract spec, adding the own-process test, scanning `tests/fixtures/`, and widening the patterns. Each row is `pnpm exec playwright test --config <scratch: the real config minus webServer and globalSetup> tests/e2e/e2e-origin-contract.spec.ts --project=webkit --workers=1 --retries=0`, the mutation applied to the one file and restored by `git checkout` afterwards. "Before" is the contract spec as first committed; reverting the contract spec to it is this round's negative control.

| Mutation | Before, nothing set | Before, `E2E_PORT=3206` | Now, nothing set | Now, `E2E_PORT=3206` |
|---|---|---|---|---|
| none | 3 passed | 3 passed | 4 passed | 4 passed |
| helper is a literal `'http://localhost:3000'` | **3 passed** (the gap) | 1 failed | 2 failed (own-process, scan) | 3 failed |
| helper is `process.env.E2E_BASE!` | 3 passed | 3 passed | 2 failed (own-process, scan) | 2 failed |
| helper is `resolveE2EBase({}).origin` | 3 passed | 1 failed | 1 failed (own-process) | 2 failed |
| a spec gains `` `http://localhost:${3000}` `` | 3 passed | 3 passed | 1 failed (scan) | 1 failed |
| `tests/fixtures/api-contract.ts` gains a literal origin | 3 passed | 3 passed | 1 failed (scan) | 1 failed |
| a spec gains `process.env?.E2E_BASE` | 3 passed | 3 passed | 1 failed (scan) | 1 failed |
| a spec gains `const { E2E_BASE: x } = process.env` | 3 passed | 3 passed | 1 failed (scan) | 1 failed |

Through the real config after the repair, `CI=true E2E_PREBUILT=1 … --workers=1 --retries=0`, contract + `builder-tile-click-adds-widget` + `organization-url`: WebKit at `E2E_PORT=3206` 11 passed, 0 failed; WebKit with nothing set (:3000, CI's path) 11 passed, 0 failed; Chromium 1243 (scratch config) at `E2E_PORT=3206` 11 passed, 0 failed. The contract alone with `--repeat-each=15 --workers=2` on WebKit: 60 passed. `pnpm exec tsc --noEmit` in `apps/web`: exit 0; `eslint` on the contract spec: clean.

**Collection, nothing set.** `pnpm exec playwright test --config playwright.config.ts --list --project=<name>`: webkit 1140 tests in 118 files, chromium 1141 in 119 (WebKit ignores one Chromium-only file). The verification round counted master at 1136 in 117 and 1137 in 118; the difference is the contract spec's 4 tests per project.

## A separate finding: `homebuilder-image-controls` "canvas text moves" is intermittent on Chromium 1243

The one Chromium failure is `homebuilder-image-controls.spec.ts` "canvas text moves, deletes, restores and saves independently of its scene", at the poll that expects the reopened text within 0.001 of its saved position (received 0.04 to 0.07). The page loaded and every mocked call worked, so it is not the origin. Measured on Chromium 1243 with `--repeat-each`:

| File version | Port | Failed / runs of that test |
|---|---|---|
| master's file, unchanged (copied to a scratch name) | :3000 | 2 / 16 |
| this branch's file | :3000 | 2 / 16 |
| this branch's file | :3201 | 3 / 8 |

Same assertion each time, landscape and portrait both. Master's own file fails at the default port, so this exists without this branch. The :3201 row is a small sample and I cannot rule out a different rate there. WebKit: 0 failures in 2 runs of the file at :3201. Not fixed here; it needs its own root cause (the test reopens the editor and compares a position while the canvas refits). Chromium 1243 is not the pinned build, so whether CI's Chromium shows it is unverified.

## Investigation 1: why it failed

A credentialed cross-origin response must name the page's exact origin in `Access-Control-Allow-Origin`. The suite had three separate answers to "what is the web origin": the config (`E2E_PORT`), the specs (`E2E_BASE`, defaulting to a literal), and literals. They agree only at the default. The port override was added on 2026-10-11 for the server and browser; the specs' `E2E_BASE` convention came from the sandbox config a month earlier and was never joined to it.

## Investigation 2: why our system let it through

CI runs only the default, where the three answers coincide, so nothing could go red. The cost landed on local runs, where it looked like a product failure; each session that hit it wrote the workaround into its own handoff instead of fixing the harness, and one handoff recorded it as "a one-line fix, not done here". There was no check that the spec origin equals the browser origin. The contract spec is that check, and it runs where the specs run. Its first version repeated the original blind spot in small: at the default port it could not tell a helper that follows the environment from one that says :3000, and CI only runs the default port. The own-process test and the unexempted scan close that (table above).

## Risk

- A run that sets `E2E_BASE` and `E2E_PORT` to different ports used to start and now stops with an error. That combination could not pass any credentialed-mock spec before; the two specs that used `E2E_PORT` for CORS and the 27 that used `E2E_BASE` would disagree.
- `E2E_BASE` alone under the default config now also moves the server port and `baseURL` to it. Before, it moved only the CORS origin, which could not work.
- Scratch configs that spread the base config keep working: they import `playwright.config.ts`, which exports the resolved values.
- 38 spec files changed by one import and one line each. A branch that edits the same line of the same spec will conflict; the resolution is to keep `E2E_ORIGIN`.
- The sandbox config now follows `E2E_PORT` when it is set alone; before, it browsed :3100 whatever the port said. Local only: no workflow uses the sandbox config.
- The own-process test starts `node --import tsx` three times (about 0.3 s each here) from `apps/web`. `tsx` is an existing devDependency of `apps/web`; if it were removed the test would fail loudly, not pass.
- The scan is a line-pattern check, not a parser. It covers member, optional-member, index and destructuring reads, a template-expression port of 3000, and (since review round 2) any template expression after `localhost:` (`const PORT = '3000'; \`http://localhost:${PORT}\``, `${process.env.PORT || '3000'}`). Still invisible to the contract at every port: an origin built by concatenation (`'local' + 'host:' + 3000`), an alias of `process.env` (`const e = process.env; e.E2E_BASE`), `new URL(...).origin + ':3000'`, a numeric separator (`${3_000}`), and a literal on a line that starts with an inline comment. A spec that did one of those would go red only on its own CORS assertions, and only at a non-default port, which is the misleading symptom this branch exists to remove. The contract runs in the E2E shards, which are not required checks, so it reports and does not block a merge.
- The scan treats a line starting with `//`, `*` or `/*` as a comment. A literal origin placed after code on the same line as a trailing comment is still caught; one hidden inside a multi-line template string that starts with `*` would be missed.

## Rollback

Revert the commit. Nothing else depends on it; CI's resolved config is the same either way.

## Unverified

- CI itself: nothing was pushed. The claim that CI is unaffected rests on the printed config being identical and no workflow setting the variables, not on a CI run.
- The full suite at a non-default port. 39 of 119 spec files ran on WebKit at :3201; the other 80 were not changed and were not run here.
- Chromium on the pinned build. Only build 1243 is installed here.
- The sandbox config against a real dev server. Its resolved values were printed (nothing set: :3100 everywhere; `E2E_BASE=http://localhost:3417`: :3417 everywhere); no spec was run through it.
- Whether the "canvas text moves" intermittency occurs on CI.
- `pill-wave-admin` passes with every mocked response refused for CORS (verification round, 8 of 8 at :3205). Its assertions do not exercise the mocked API. Not changed here: making it sensitive is a change to that spec's assertions and belongs in its own item.

## Review

Round 1, independent verification (test integrity lens), 2026-11-29. Verdict: the core claim was reproduced in a separate worktree and build (red on master's files, green on the branch, CI's resolved config identical, no assertion, skip, timeout or retry touched in the 38 specs). One must-fix and six should-fix.

| Finding | Disposition |
|---|---|
| Must-fix: the scan exempted `helpers/e2e-origin.ts`, so with nothing set (CI) the contract passed 3 of 3 on a helper changed to a literal `:3000` | Fixed. Only the contract spec is exempt. Re-proved: that mutation now fails 2 tests with nothing set and 3 at :3206; with the contract spec reverted it passes 3 of 3 again (table in Evidence). |
| Suggested with it: load the helper in a child process on another port so the origin check means something in CI | Done: test "the helper specs import follows the environment, in a process of its own" (`E2E_PORT=3299`, `E2E_BASE=http://127.0.0.1:3417`, nothing). It alone catches a helper that calls the resolver with an empty environment. |
| Should-fix: the scan did not cover `tests/fixtures/` | Fixed; the scan walks `tests/e2e/` and `tests/fixtures/` and asserts both were found. Mutation red. |
| Should-fix: a template-literal port and `process.env?.E2E_BASE` evaded the scan | Fixed, plus index and destructuring reads. Mutations red. What a line pattern still cannot see is listed under Risk. |
| Should-fix: `pill-wave-admin` passes with the wrong origin, so it is no evidence, and the handoff's reason for its pass was wrong | Sentence corrected in Evidence. The spec's insensitivity is older than this branch; not changed here, named under Unverified. |
| Should-fix: the collection count (1144 in 119 files) did not reproduce | Withdrawn and replaced with this round's own counts (Evidence, "Collection"). |
| Should-fix: the sandbox config now follows `E2E_PORT`, missing from the table | Row added to the table and a line under Risk. |
| Should-fix: fill in this section | Done. |

Round 2, independent verification (test integrity lens), 2026-11-30. Not refuted; the core claim, the 38 spec diffs and the own-process test held under its own mutations (200 of 200 with `--repeat-each=25`). One must-fix and four should-fix.

| Finding | Disposition |
|---|---|
| Must-fix: the scan passed on `const PORT = '3000'` with `` `http://localhost:${PORT}` `` (and `process.env.PORT \|\| '3000'`), the exact shape two specs had on master, so the claim "caught only at a non-default port" was false for the contract | Fixed by the Lead: `localhost:\$\{` added to the pattern (it matches nothing in `tests/e2e` or `tests/fixtures` today; the specs' own servers use `127.0.0.1:${port}` and stay allowed). WebKit, scratch config = the real config minus `webServer`/`globalSetup`: unmutated 4 passed with nothing set and at `E2E_PORT=3205`; with both shapes planted in a new file, 1 failed (the scan, naming both lines) at both ports; negative control, the previous pattern with the same plant: 4 passed at both ports. Risk rewritten to list what the contract still cannot see. |
| Should-fix: the config itself is not held to the contract at the default port (a literal `use.baseURL` passes with nothing set) | Not done here; named under Risk's successor work. Loading `playwright.config.ts` in the own-process child with `E2E_PORT=3299` would close it. |
| Should-fix: the contract reports in CI but cannot block a merge | Said under Risk. |
| Should-fix: `tests/global-setup.ts` and helpers at the `tests/` root are outside the scan | Not done; named here. |
| Should-fix: a line that starts with `/* ... */` and continues with code is skipped | Not done; listed under Risk among the evasions. |

