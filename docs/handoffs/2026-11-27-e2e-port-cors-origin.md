# E2E: `E2E_PORT` now moves the CORS origin too (2026-11-27)

**Status.** Branch `claude/e2e-port-cors-origin`, cut from `origin/master` `2cd91e258`. Test harness only: no product code, no CI workflow file. Not pushed, no pull request. Written by Claude Fable 5.2 in Claude Code; not yet reviewed by a second vendor.

## Situation

`apps/web/playwright.config.ts` has an opt-in `E2E_PORT` so a local run can serve its own prebuilt build beside another session's server on :3000. It moved the server and the browser's `baseURL`. It did not move the origin the specs' mocked API answers CORS for: 27 specs took that from `process.env.E2E_BASE || 'http://localhost:3000'`, 8 more wrote `http://localhost:3000` as a literal (5 as the CORS origin, 3 as a URL to load or a fallback), 2 built it from `E2E_PORT` on their own, and 1 read `E2E_BASE` with no fallback at all. With `E2E_PORT=3201` and nothing else, the page is on :3201, the mock allows :3000, and the browser refuses every credentialed mocked response. The specs then fail on a missing element or "can't reach the server", which reads like a product failure. Four earlier handoffs each rediscovered this and worked around it by also setting `E2E_BASE`.

## What changed

- `apps/web/tests/e2e-base.ts` (new): the one resolver. Neither variable set gives `http://localhost:3000`; `E2E_PORT` alone gives that port's origin; `E2E_BASE` alone names the port; both with the same port is fine; both with different ports is an error, because that run could not agree with itself.
- `apps/web/playwright.config.ts`: calls the resolver and exports the answer (`E2E_BASE`, `E2E_PORT`, and `PLAYWRIGHT_BASE_URL` if unset, as before) so workers, `global-setup.ts` and `e2e-webserver.cjs` read the same thing.
- `apps/web/tests/e2e/helpers/e2e-origin.ts` (new): `E2E_ORIGIN` for specs. 38 specs now import it instead of reading the environment or writing the port.
- `apps/web/playwright.sandbox.config.ts` + `tests/e2e-sandbox-default.ts` (new): the sandbox default (:3100) is set before the base config resolves, so the sandbox run also has one origin. Before, with nothing set, the sandbox browsed :3100 while the specs allowed :3000.
- `apps/web/tests/e2e/e2e-origin-contract.spec.ts` (new, 3 tests, no page opened): the spec origin equals the `baseURL` origin; the resolver's cases; and a scan that fails when any file under `tests/e2e/` writes `localhost:3000` / `127.0.0.1:3000` in code or reads `E2E_BASE` / `E2E_PORT` itself. It runs in the existing E2E shards, so the rule has a mechanism without a workflow change.
- `apps/web/tests/global-setup.ts`: its fallback now comes from the resolver rather than a literal.

Not changed: `apps/web/tests/e2e-webserver.cjs` still reads `E2E_PORT` with a `'3000'` fallback (it is CommonJS and the config always passes the resolved port). The repo-root `playwright.config.ts` and `tests/` are a different suite (they need a live API on :3000) and are out of scope.

## Evidence

All runs on one 16 GB / 4 CPU machine through the machine-wide lock, against one production build of this tree (`NEXT_PUBLIC_API_URL=http://api.invalid/api/v1 pnpm --filter web build`; only test files differ between red and green). Every Playwright run: `CI=true E2E_PREBUILT=1 … --workers=1 --retries=0`, with `E2E_BASE`, `E2E_PORT` and `PLAYWRIGHT_BASE_URL` removed from the environment first. WebKit is Playwright's build 2272 through the repo config. Chromium is the preinstalled headless shell 1243 through a scratch config (the repo pins a different build). Logs were in the session scratch directory and are not durable.

**The resolved config, nothing set (what CI runs).** Printed before and after by importing `playwright.config.ts` and serialising the default export, once with no variables and once with `CI=true E2E_PREBUILT=1`. The config object is byte-identical in both: `use.baseURL` `http://localhost:3000`, `webServer.url` `http://localhost:3000`, `webServer.env.E2E_PORT` `"3000"`, and every other field. The one difference is in the environment the config exports: `E2E_BASE` and `E2E_PORT` were unset and are now `http://localhost:3000` and `3000` (`PLAYWRIGHT_BASE_URL` was and is `http://localhost:3000`). No workflow sets any of the three (`grep -rnE "E2E_BASE|E2E_PORT|PLAYWRIGHT_BASE_URL" .github` returns nothing). `playwright test --list --project=webkit` with nothing set: 1144 tests in 119 files.

| Setting | Before | After |
|---|---|---|
| nothing | browser :3000, specs allow :3000 | same |
| `E2E_PORT=3201` | browser :3201, specs allow :3000 | browser :3201, specs allow :3201 |
| `E2E_BASE=http://localhost:3201` | browser and server :3000, specs allow :3201 | browser, server and specs :3201 |
| both, :3201 | all :3201 | same |
| `E2E_PORT=3201`, `E2E_BASE=…:3999` | browser :3201, specs allow :3999 | refused with a message naming both |
| sandbox config, nothing | browser :3100, specs allow :3000 | browser :3100, specs allow :3100 |

**Red (master's files, `E2E_PORT=3201`, WebKit).**
`E2E_PORT=3201 pnpm exec playwright test --config playwright.config.ts tests/e2e/{builder-tile-click-adds-widget,templates-delete-in-use,template-preview-and-startup,organization-url,assets-bulk-delete,operator-followups,homebuilder-image-controls,screen-settings-location,broadcast-composer,pill-wave-admin}.spec.ts --project=webkit`
64 tests: **42 failed, 22 passed** (31.1 min). Failed files: `builder-tile-click-adds-widget` 3/3, `templates-delete-in-use` 11/11, `template-preview-and-startup` 13/13, `organization-url` 4/4, `assets-bulk-delete` 5/5, `operator-followups` 2/2, `homebuilder-image-controls` 4 of 5. The three files that passed take the origin from the page (`screen-settings-location`, `broadcast-composer`) or from `E2E_PORT` (`pill-wave-admin`).
That it is CORS and nothing else: the same command for `builder-tile-click-adds-widget` and `organization-url` with `--trace=on` failed 7 of 7, and the recorded browser console holds 467 lines of `Origin http://localhost:3201 is not allowed by Access-Control-Allow-Origin. Status code: 200` and 48 of the same with `Status code: 204` (the preflights).

**Green (this branch, same build, same command plus the contract spec).** 67 tests: **67 passed, 0 failed** (4.6 min).

**Wider green, WebKit, `E2E_PORT=3201`.** All 38 changed specs plus the contract: 253 tests, **240 passed, 13 skipped, 0 failed** (23.1 min). The 13 are the specs' own existing in-test skips (Chromium-only passkey ceremonies, screenshot runs gated on a variable, the sign-up tests).

**Default port, WebKit, nothing set.** Contract + `builder-tile-click-adds-widget` + `organization-url`: 10 passed, 0 failed.

**Negative control.** Only the fix reverted (the helper back to `E2E_BASE || 'http://localhost:3000'`, the config no longer exporting `E2E_BASE`), `E2E_PORT=3201`, WebKit, contract + the two specs above: **9 failed, 1 passed**. Both origin tests of the contract fail, all 7 product tests fail, and the console again holds 467 + 48 of the `not allowed by Access-Control-Allow-Origin` line. Restored, then the wider green above was run.
Scan control: a scratch spec containing `const WEB = 'http://localhost:3000'` makes the third contract test fail and name the file and line; removed afterwards.

**Chromium, `E2E_PORT=3201`.** Contract + the ten named specs: 67 tests, 66 passed, 1 failed. The failure is not this change; see the next section.

**Static.** `pnpm exec tsc --noEmit` in `apps/web`: exit 0. `eslint` on the changed harness files: 0 errors (2 existing unused-directive warnings in `global-setup.ts`).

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

CI runs only the default, where the three answers coincide, so nothing could go red. The cost landed on local runs, where it looked like a product failure; each session that hit it wrote the workaround into its own handoff instead of fixing the harness, and one handoff recorded it as "a one-line fix, not done here". There was no check that the spec origin equals the browser origin. The contract spec is that check, and it runs where the specs run.

## Risk

- A run that sets `E2E_BASE` and `E2E_PORT` to different ports used to start and now stops with an error. That combination could not pass any credentialed-mock spec before; the two specs that used `E2E_PORT` for CORS and the 27 that used `E2E_BASE` would disagree.
- `E2E_BASE` alone under the default config now also moves the server port and `baseURL` to it. Before, it moved only the CORS origin, which could not work.
- Scratch configs that spread the base config keep working: they import `playwright.config.ts`, which exports the resolved values.
- 38 spec files changed by one import and one line each. A branch that edits the same line of the same spec will conflict; the resolution is to keep `E2E_ORIGIN`.
- The scan treats a line starting with `//`, `*` or `/*` as a comment. A literal origin placed after code on the same line as a trailing comment is still caught; one hidden inside a multi-line template string that starts with `*` would be missed.

## Rollback

Revert the commit. Nothing else depends on it; CI's resolved config is the same either way.

## Unverified

- CI itself: nothing was pushed. The claim that CI is unaffected rests on the printed config being identical and no workflow setting the variables, not on a CI run.
- The full suite at a non-default port. 39 of 119 spec files ran on WebKit at :3201; the other 80 were not changed and were not run here.
- Chromium on the pinned build. Only build 1243 is installed here.
- The sandbox config against a real dev server. Its resolved values were printed (nothing set: :3100 everywhere; `E2E_BASE=http://localhost:3417`: :3417 everywhere); no spec was run through it.
- Whether the "canvas text moves" intermittency occurs on CI.

## Review

No review round has run yet. Findings and their disposition go here.

| Finding | Disposition |
|---|---|
| (none yet) | |
