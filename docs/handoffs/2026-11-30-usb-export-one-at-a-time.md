# USB export: one at a time (2026-11-30)

Branch `claude/usb-export-one-at-a-time`, cut from `origin/master` `2cd91e258`. Author: Claude Fable 5.2 (Claude Code, Agent SDK). Not life-safety; API + dashboard copy. Not pushed.

## Situation

"Download to USB" (`POST /api/v1/usb-export/bundle`) assembles the whole package — up to the 2 GB package cap — in the memory of the API process, the same process that serves every other request. Nothing limited how many of these could run at once, and a build had no overall time limit, so it kept running after the browser that asked for it had gone.

## What changed

- `apps/api/src/usb-export/usb-export-gate.ts` (new): an in-memory lease with the same shape the asset ZIP download already uses (`apps/api/src/assets/asset-archives.service.ts`) — a tenant key plus a numbered slot, an owner token so a late release never frees another holder's lease, and an expiry as the fallback for a holder that never returns. One slot, so one export per process; the tenant key keeps "one per tenant" true if the slot count is ever raised. It is in memory rather than in Redis on purpose: what it protects is this process's heap, it has no dependency that can be unavailable, and it cannot outlive a restart.
- `apps/api/src/usb-export/usb-export.controller.ts`: `bundle()` takes the lease first and hands it back in `finally`; the previous body is `buildBundle()`, unchanged apart from four stop checks.
  - A request while one is running: `429`, `Retry-After: 60`, `{ code: "USB_EXPORT_BUSY" }`, before any query or download.
  - Build budget 14 minutes (`UsbExportController.buildBudgetMs`). A download is given `min(its own 15-minute limit, what is left of the budget)`. Out of time: `503`, `{ code: "USB_EXPORT_TIMED_OUT" }`; a download cut short by the budget fails the export and is never counted as a left-out file.
  - Caller disconnects before the response: the build stops at the next step (no further downloads, no audit row, nothing written). A caller who had already gone when the request was handled gets no build at all.
  - On success the lease is kept until the package has left the process (`untilSent`: the response's `finish` or `close`), not just until it was queued, because the finished package stays in memory while the caller downloads it. A caller who goes away part-way through the download releases it at once.
  - The lease expires 2 minutes after the budget (16 minutes after the request started), so a build or a download that never ends cannot refuse exports for good. That expiry now bounds build plus download.
- Dashboard: `apps/web/src/lib/usb-export.ts` throws `UsbExportBusyError` for `USB_EXPORT_BUSY`; `usbFailureLabel()` in `apps/web/src/components/playlists/UsbExport.tsx` turns it into `usbDelivery.busy` — "An export is already being prepared; try again in a minute." — used by the shared hook (playlists menu, playlist page) and by the create wizard. en + es + zh. The out-of-time answer is handled the same way: `UsbExportTimedOutError` for `USB_EXPORT_TIMED_OUT`, shown as `usbDelivery.timedOut` in en + es + zh.
- What a delivered package contains is unchanged. The count of left-out files was already reported (`X-Bundle-Skipped`, `manifest.skippedFiles`, README line); no change there.

## Evidence

Commands run from `apps/api` and `apps/web`.

| Step | Command | Result |
|---|---|---|
| Red (controller as on `origin/master`) | `npx jest --runInBand src/usb-export/usb-export.one-at-a-time.spec.ts` | 9 failed, 7 passed, 16 total |
| Green | `npx jest --runInBand src/usb-export` | 4 suites, 46 passed, 0 failed |
| Negative control 1 (whole controller change reverted) | same as red | 9 failed, 7 passed |
| Negative control 2 (only the `finally` release commented out) | same spec | 8 failed, 8 passed |
| Web red (lib, component, wizard, catalogs reverted) | `npx jest --runInBand src/components/playlists/__tests__/UsbExportBusy.test.tsx` | 8 failed, 3 passed, 11 total |
| Web green | same + `usbZipDoneKey.test.ts` | 2 suites, 14 passed |
| i18n | `node apps/web/tools/check-i18n-parity.cjs` | OK, 7692 keys in en/es/zh |
| Tenancy | `node apps/api/tools/check-tenant-isolation.cjs` | OK, 0 unscoped |
| Env | `node apps/api/tools/check-env-declared.cjs` | 0 errors (no new variable) |

Repair round (after review), same commands:

| Step | Result |
|---|---|
| API red (new specs, controller as in the first commit) | 3 failed, 16 passed, 19 total |
| API green, `npx jest --runInBand src/usb-export` | 4 suites, 49 passed |
| Negative control: only `await this.untilSent(res)` commented out | 2 failed, 17 passed |
| Negative control: `clientGone` starts `false` again | 1 failed, 18 passed |
| Web red (new tests, lib/component/catalogs as in the first commit) | 7 failed, 11 passed, 18 total |
| Web green, with `usbZipDoneKey.test.ts` | 2 suites, 21 passed |
| Negative control: only the `USB_EXPORT_TIMED_OUT` line in the lib removed | 3 failed, 15 passed |
| Reviewer's real-HTTP probe (express + the global exception filter), run against this code, not committed | 5 passed: with about 50 MB queued for a caller who was not reading, 1 lease held and a second request got 429; 0 leases after the caller finished; busy answer over HTTP is 429, `Retry-After: 60`, body `code: USB_EXPORT_BUSY`; disconnect during build and during download both release; a caller already gone gets no downloads and no audit row |
| i18n parity | OK, 7693 keys |
| Tenancy, env-declared, API build, web typecheck | all pass |

Release paths, each with its own spec: package fully sent; caller gone part-way through the download; caller gone before the request was handled; success; request refused before the build (400); a query that throws; an error thrown after the first file was downloaded; caller disconnect mid-download; build out of time; a download cut short by the budget; a holder that never releases (lease expiry); a late second release never frees the next holder.

| Wider API suites | `npx jest src/usb-export src/tenants/usb-ingest-authz.spec.ts src/common src/tenant-isolation` | 18 suites, 883 passed, 0 failed |
| Web typecheck | `npx tsc --noEmit -p tsconfig.json` (apps/web) | exit 0 |
| API build | `npx nest build` (apps/api) | exit 0 |

The first API build attempt failed on an unbuilt workspace package (`@cms/signage-design`, not part of this change); it passed once that package was built.

## Investigation 1 — why the product failed

The export was written for small image playlists and grew: the per-file ceiling went from 200 MB to 600 MB so large videos would be included, while the build stayed "collect every file in memory, then zip in memory, then send". The concurrency it could tolerate shrank as the files grew, and nothing bounded it. The only limit was a per-user request rate (30 per hour), which says nothing about how many run at the same moment.

## Investigation 2 — why our system let it ship

- The specs for this module assert what a package contains; none ran two exports at once or asked what a build costs.
- The asset ZIP download got a concurrency lease when it was built, but as a local decision in that service — there is no rule or check that says "a route that buffers large files in the API process takes a turn", so the neighbouring route was never compared against it.
- No memory measurement of the API under an export exists in CI or in the deploy checks.

Proposal (not done here): a short rule in the API rulebook that any route holding more than a stated amount of file data in process memory takes a lease, with the two existing leases named as the pattern.

## Risk

- Two admins exporting at the same moment: the second now gets "try again in a minute" where before both ran. Intended.
- A single very slow export now ends at 14 minutes with a clear error. Before, it would have continued in the background after the proxy had already ended the request.
- After a disconnect or a timeout the build stops at the next step, not mid-download: one in-flight download (bounded by its own limits and the remaining budget) can still finish before the memory is released. The lease is held until then, deliberately.
- The lease is now kept through the download, so a caller on a slow connection keeps other exports waiting ("try again in a minute") for as long as the download takes, up to the 16-minute expiry; past that it falls back to expiry. The hosting proxy's 15-minute limit normally ends the request first.
- The busy answer counts against the route's existing rate limit (30 per hour per client address). Several people behind one network address retrying every minute during a long export could reach it and then see the general rate-limit message. Not changed here.
- The busy check runs before the request body is validated, so a malformed request made while an export is running gets 429 rather than 400. Harmless.
- A download in progress when the caller leaves or the budget ends is not cancelled (the fetch helper takes no cancel signal); it finishes within its own limits and the remaining budget, then the build stops.
- If the final in-memory zip step alone ran longer than the 2-minute grace after the budget, the lease would expire while that build was still finishing. Not observed; the zip step stores already-compressed media without recompressing it.
- The gate is per process. With more than one API replica each would allow one export. The API runs one replica today.
- This limits concurrency; it does not reduce the memory one export uses. Streaming the package to the client is the real fix and is a larger change.

## Rollback

Revert the commit. No schema, no environment variable, no stored state; the lease lives only in memory.

## Unverified

- Not deployed; no measurement of API memory under a real 2 GB export before or after.
- Verified in the repair round, no longer open: the global exception filter passes `code: USB_EXPORT_BUSY` and `Retry-After` through to a real HTTP response (reviewer's probe, re-run here).
- The 15-minute proxy limit the 14-minute budget is derived from is taken from the existing comment in `asset-archives.service.ts`; not re-measured here.
- No browser run: the dashboard change is a string chosen in a hook, covered by jest with the real hook, lib and catalogs. Jest's next-intl stand-in renders English only, so the Spanish and Chinese sentences are asserted from the catalogs, not from a rendered page.
- es and zh wording was written by the model, not reviewed by a native speaker.

## Owner decisions

1. Accept 14 minutes as the build budget (anything longer already had nobody waiting for it), or choose another number.
2. Whether to schedule the streaming rewrite of the export so one export no longer needs the whole package in memory.
3. Whether to adopt the "large in-memory route takes a lease" rule proposed above.

## Review

Round 1, correctness review. Every finding and what was done:

| # | Finding | Disposition |
|---|---|---|
| 1 (must) | The lease was handed back when the package was queued for sending, not when it had left the process, so finished packages could accumulate while callers downloaded. | Fixed: `untilSent()` keeps the lease until the response's `finish`/`close`. Two new specs (sent; dropped part-way); negative control red; reviewer's real-HTTP probe green. |
| 2 (must) | The out-of-time sentence reached the dashboard in English only. | Fixed: `UsbExportTimedOutError` + `usbDelivery.timedOut` in en, es, zh; seven new web assertions; negative control red. |
| 3 (should) | A caller already gone when the request is handled still got a full build and an audit row. | Fixed: `clientGone` starts from `res.destroyed`; one new spec; negative control red. |
| 4 (should) | An in-flight download is not cancelled when the caller leaves or the budget ends. | Not done: needs a cancel signal on the shared fetch helper, which other paths use. Named under Risk. |
| 5 (should) | The busy answer counts against the route's rate limit. | Not changed; named under Risk. |
| 6 (should) | Move the "filter passes code and header through" item from Unverified to Evidence. | Done. |
| 7 (should) | State that the lease expiry now bounds build plus download. | Done (What changed, Risk). |
| 8 (should) | Busy check runs before body validation. | Left as is; named under Risk. |
| 9 (should) | Fill in this section. | Done. |
