# The alert trigger and the all-clear go straight to the API

Date: 2026-12-05 · Branch: `claude/alert-trigger-direct-api` · Model: Claude Opus 5.5 (Claude Code) · Class: life safety, CHANGE (≤ L1, different-vendor review, the owner's merge, an on-glass drill)

## Situation

`/panic`, the dashboard trigger modal and the active-alert overlay sent the alert and the all-clear through a Next.js Server Action (`apps/web/src/actions/trigger-emergency.ts`). A Server Action is addressed by an id that belongs to one build of the web app. A page opened before a web deploy can hold an id the current deployment does not recognise; its send is then refused before any code runs, and the operator sees "NOT broadcast" until the page is reloaded.

## What changed

- `apps/web/src/actions/trigger-emergency.ts` moved to `apps/web/src/lib/emergency-send.ts`, a plain module (no `"use server"`). `broadcastEmergency` and `allClearEmergency` keep their signatures and results. They now run in the browser and POST to `${API_URL}/emergency/trigger` and `${API_URL}/emergency/:overrideId/all-clear`, the same URLs the action called from the server, and the same transport those pages already use for `GET /emergency/active` and `GET /emergency/targets` (`emergency-api.ts`).
- Kept as they were: the 12 s request bound and the 3 s body-read bound, the 409 handling (`EMERGENCY_DRILL_BLOCKED_BY_LIVE_ALERT` and `ALERT_CHANGED` with `currentAlert`), the alert-identity fields (`overrideId`, `keptTenantIds`, `keptListedForCaller`), drill versus live, targeting (the bodies come from `emergencyTriggerBody` / `emergencyAllClearBody`, unchanged), the error strings the pages route on (status first, `network` / `fetch` for connectivity), and the `/panic` credential handling in `panic-auth.ts` (one restore and one resend on a 401).
- An all-clear that names no alert still mints `clear_<uuid>`. Where `crypto.randomUUID` is missing (a non-secure origin, an older browser), the id comes from `crypto.getRandomValues`.
- Callers changed only their import: `apps/web/src/app/panic/page.tsx`, `apps/web/src/components/emergency/EmergencyTriggerModal.tsx`, `apps/web/src/components/layout/EmergencyOverlay.tsx`. The `apps/web/src/actions/` directory is gone; nothing imports it.
- The panic-phone path (`/api/panic/*` route handlers, HttpOnly cookie, `SESSION_BFF_SECRET`) is untouched.
- Review fix (same day): a same-origin fallback. When the direct request fails before any HTTP response, the same request is sent once more through `POST /api/emergency/send` (`apps/web/src/app/api/emergency/send/route.ts`, contract and validation in `apps/web/src/lib/emergency-relay.ts`). See "The same-origin fallback" below.
- Comments only, outside the web app: `apps/api/src/emergency/tenant-alert-identity.ts` (the path of the client that mints `clear_<uuid>`), `apps/api/src/emergency/emergency.controller.ts` (what `requestIp` holds) and `docs/CSRF.md`.

## Why direct to the API first

The browser already holds the credential the action used. The action received the operator's bearer token as an argument from the page and forwarded it as `Authorization: Bearer`; it sent no cookie. The browser now sends that same header, with `credentials: 'omit'`, so the API receives what it received before. The API's CSRF middleware already passes any request that carries a bearer token, and the production CORS allowlist already admits the dashboard origin for bearer requests (the `GET /emergency/*` reads on the same pages prove it). Going direct keeps Vercel off the alert path in the common case and saves a hop. The route handler below covers the networks that cannot reach the API host. No new periodic call: one POST per press, as before, plus at most one fallback POST when the first never got an answer.

## The same-origin fallback

**Why.** An independent review found the regression in the first version of this branch: a browser that reaches the web origin but not the API host (a K-12 web filter that blocks the API domain, a captive network) used to send the alert through the web server, and with the direct send alone it failed. `/panic` deliberately carries on when `/users/me` cannot be reached (`apps/web/src/lib/panic-auth.ts`, `pass()`: offline or hung, a held token plus the cached user is enough to try), so such a browser does reach the send.

**What.** `POST /api/emergency/send` on the web origin, a Next route handler. Its URL is the file's location, so it is the same for every build (a Server Action id is not; `emergency-send.stable-url.test.ts` pins that it is a route handler, not a `"use server"` module). It does what the action did, from the web server:

- exactly two operations, `{ op: 'trigger', body }` → `POST <API>/emergency/trigger`, and `{ op: 'all-clear', alertId, body }` → `POST <API>/emergency/<alertId>/all-clear`. The upstream path is built by the relay from a fixed base (`INTERNAL_API_URL`, else `NEXT_PUBLIC_API_URL`, the base the action used); the id must match `^[A-Za-z0-9_-]{1,128}$`, so it cannot change the path; any other field, operation or shape is a 400 and nothing is sent; a body over 32 KiB is a 413. It is not a proxy of the API;
- forwards only `Content-Type` and the caller's own `Authorization: Bearer` header. No cookie is read or forwarded, no other request header, and none of the API's response headers but its content type are copied back (a `Set-Cookie` cannot pass through);
- the same 12 s bound for the API to answer and 3 s for its body; the API's status and body are passed through unchanged, the 409 `EMERGENCY_DRILL_BLOCKED_BY_LIVE_ALERT` and `ALERT_CHANGED` (with `currentAlert`) included. A body that stalls past 3 s passes the status on without a body, which every caller already reads as "no detail";
- when the API cannot be reached or does not answer within 12 s, the relay answers 502 with `x-venueos-emergency-upstream: unreachable`, a header the API never sets, and the browser reports it as the connectivity failure it is ("NOT broadcast — notify security manually"), never as "failed: 502";
- the same CSRF gate as the session and panic routes (`verifySameOriginRequest`: the `x-venueos-session: 1` header a cross-site form cannot send, and `Origin` equal to `Host`). The bearer is what authorizes; the API decides, as it did for the action.

**When the browser uses it** (`apps/web/src/lib/emergency-send.ts`, `isNetworkLevelFailure` and `relayAllowed`). Only after the direct request failed at the network level: `fetch` rejected with a `TypeError` (DNS failure, connection refused or reset, a blocked host, a refused CORS preflight). Never after an HTTP response of any status, 4xx or 5xx: the API answered, and that is the verdict. Never after the direct request's own 12 s timeout: it may have reached the API and still be running. Once: the relay itself is never retried. The browser's bound on the relay is 17 s (its 12 s and 3 s, plus 2 s), so the relay's own verdict arrives first. Worst case for the operator: the direct failure, then 17 s.

**Which path was used, and why.** Every send writes one line to the client log (`apps/web/src/lib/client-logger.ts`: the console and the in-page ring buffer the bug report attaches; no network call of its own): `[emergency] trigger answered { via: 'direct' | 'relay', status }`, and on a direct failure `{ via, reason: '<error name>: <message>' }` with whether it was retried. Never the token or the body. The relay logs one line per use on the web server: `[emergency-relay] op=… outcome=… status=…`.

### Double-send analysis

A network-level failure does not prove the POST never arrived. On the network the fallback exists for, it did not: the trigger and the all-clear carry `Authorization` and a JSON body, so the browser must first get a CORS preflight through, and a blocked host, a failed DNS lookup or a refused connection fails before the POST is sent. But a connection that drops after the request was written (a phone moving from Wi-Fi to cellular) also rejects with a `TypeError`, after the API may have acted. What a duplicate does, read from `apps/api/src/emergency/emergency.controller.ts`:

| Operation | A duplicate on the API | Fallback |
|---|---|---|
| Trigger (live or drill, any scope) | The body names no alert id, so the API mints a new `ovr_<uuid>`; the second trigger of the same type and scope **replaces** the first on its target (the tenant's one alert slot; for a group or a screen, `alert-stack.ts`: a new alert on the same target replaces the old one rather than stacking). The same alert is raised again: a second signed push, a second `TRIGGER_EMERGENCY(_DRILL)` audit row, record email and webhook. The page keeps the second id, which is the one the target now holds, so its all-clear ends it. A drill retried after a live alert went up is refused 409, as any drill is. | Yes |
| All-clear naming a real alert, tenant scope | A compare-and-set on the alert's identity (`tenant-alert-identity.ts`). If the first landed, the second finds the tenant clear and changes nothing but a second `CLEAR_EMERGENCY` row and an `ALL_CLEAR` push to screens already clear. If a newer alert went up in between, it is refused 409 `ALERT_CHANGED` with nothing ended. | Yes |
| All-clear of a drill (`isDrill: true`), any scope | The API lets it end drill state only, never a live alert. | Yes |
| All-clear of a live alert naming no real alert (`clear_<uuid>`, `global_clear`) | Matched by scope, not identity: a duplicate arriving after a newer alert on the same tenant would end that newer alert. | **No** |
| All-clear of a live alert at group or screen scope | Matched by identity while the alert exists; once the first all-clear removed it, `matchedByAlert` is false and the API falls back to matching by scope, so a duplicate would end a newer alert aimed at the same group or screen. | **No** |

So the fallback can never end a live alert it was not sent for. The two all-clears it does not retry fail as they did before this review ("NOT sent"); the alert stays on the glass, the safe direction, and can be ended from a network that reaches the API.


## Authorization: nothing widened

- No API guard, role list, `@AllowPanicBypass` use, CORS rule, CSRF exemption or environment variable changed.
- The request carries the same bearer and no cookie (`credentials: 'omit'`, pinned in `emergency-send.test.ts`).
- The audit rows are written by the same API handlers. One visible difference: `requestIp`, where a row records it, is now the operator's address as the API resolves it, not the web server's.
- One extra request: the browser sends a CORS preflight before the first POST (cached for an hour by the API's `maxAge`).
- The fallback carries the same bearer and no cookie, through the same CSRF gate the session and panic routes use, to the same two API handlers. Audit rows of a send that went through it record the web server's address in `requestIp`, as every row did while the send was a Server Action. (Forwarding the operator's address with the gateway's shared secret, as the player gateway does, is possible; it was left out to keep this fix from touching a secret.)

## Evidence

- New: `apps/web/src/lib/__tests__/emergency-send.stable-url.test.ts` walks the module graph (imports, re-exports, dynamic imports) from the three trigger surfaces and fails on any `"use server"` module. Red on the old code (all three surfaces reach `actions/trigger-emergency.ts`), green on the new.
- `apps/web/src/lib/__tests__/emergency-send.test.ts` (moved from `actions/__tests__/trigger-emergency.test.ts`) keeps every byte-for-byte body test and adds: the exact URLs under `API_URL`, the bearer, `credentials: 'omit'`, `cache: 'no-store'`, no header without a token, a `clear_<uuid>` with and without `randomUUID`, a network failure reported as one, and a refused drill's 409.
- E2E: `emergency-targeting.spec.ts`, `emergency-confirm-input.spec.ts` and `emergency-trigger-keyboard.spec.ts` now record the requests the API receives (bearer and JSON body) and assert that no request carries a `Next-Action` header. A new targeting case answers every `Next-Action` POST the way Next answers an unknown id (409, `x-nextjs-action-not-found`) and still sends the alert and its all-clear from `/panic`.

### Runs on this branch (local production build, `NEXT_PUBLIC_API_URL=http://api.invalid/api/v1`)

| Run | Result |
|---|---|
| Jest: `emergency-send*`, `app/panic`, `components/emergency`, `EmergencyOverlay*`, `panic-auth` | 266 passed |
| `emergency-send.stable-url.test.ts` with the three surfaces and the action restored from `origin/master` | 3 failed (each surface reaches `actions/trigger-emergency.ts`) |
| Emergency path set (`emergency-path.yml`), Chromium | 48 passed, 1 skipped |
| Emergency path set, WebKit | 48 passed, 1 skipped |
| `emergency-targeting`, `emergency-confirm-input`, `emergency-trigger-keyboard`, WebKit | 51 passed, 2 failed at 2 workers; the 2 (button-geometry checks that send nothing) passed when re-run alone |
| The same three specs, Chromium | 53 passed |
| web `tsc --noEmit`, `check-i18n-parity`, `mobile-perf-guard`, `check-request-budget`, `check-tenant-isolation`, `check-rulebook` | clean |

Not run: the new stale-id E2E case against a build of the old code (it would need a second production build); the old code's failure on an unknown action id is the documented Next.js behaviour the case simulates.

### The same-origin fallback (review fix): tests and runs

- `apps/web/src/app/api/emergency/__tests__/emergency-send-route.test.ts` (the real route handler): both operations forwarded to the exact URL with only `Content-Type` and the bearer (a cookie on the request is not forwarded, the API's `Set-Cookie` is not copied back); every refusal passed through unchanged, both 409 codes included; 14 shapes refused 400 with nothing sent (unknown or path-like operations, ids with `/`, `%2F`, `.`, `?`, an over-long id, extra `url` / `path` fields, non-object bodies), non-JSON 400, oversized 413; the CSRF gate (no custom header, another origin) 403 with nothing sent; a malformed `Authorization` not forwarded; an unreachable API 502 with the relay-only header; the 12 s bound; the 3 s body bound.
- `apps/web/src/lib/__tests__/emergency-send.test.ts`: direct success (one request); direct network failure then relay success (bearer, `x-venueos-session`, `credentials: 'omit'`, the exact body, the log lines); a relayed 409 for each code; a direct HTTP 400/401/403/404/409/429/500/502/503 never falls back; the direct 12 s timeout never falls back; a hung relay cut off at 17 s; a relay that cannot reach the API reads as a network error; a live all-clear with no real id, `global_clear`, group or screen scope is not retried; a drill all-clear is, with the same minted id; a non-`TypeError` failure is not retried.
- `emergency-send.stable-url.test.ts`: still no `"use server"` module under the three surfaces; the relay is a route handler at the path the send module names.
- E2E, `emergency-targeting.spec.ts`: "the API host is blocked: /panic still sends the alert and its all-clear through the same-origin relay" (direct POSTs aborted; the relay requests carry the op, the id, the exact body, the bearer, the CSRF header and no cookie) and "…the relay cannot reach the API either: /panic says NOT broadcast" (the real route handler of the production build answers 502 `unreachable`; the page shows "NOTIFY SECURITY MANUALLY", never "sent").

Runs after merging `origin/master` (local production build, `NEXT_PUBLIC_API_URL=http://api.invalid/api/v1`, `CI=true`; no retries or flaky results in any log):

| Run | Result |
|---|---|
| Jest: `emergency-send*`, `app/api/emergency`, `app/panic`, `components/emergency`, `EmergencyOverlay*`, `panic-auth`, `app/api/panic` | 18 suites, 334 passed |
| Emergency path set (`emergency-path.yml`), Chromium | 48 passed, 1 skipped |
| Emergency path set, WebKit | 48 passed, 1 skipped |
| `emergency-targeting`, `emergency-confirm-input`, `emergency-trigger-keyboard`, Chromium | 55 passed |
| The same three specs, WebKit | 55 passed |
| web `tsc --noEmit`, `check-request-budget`, `mobile-perf-guard`, `check-rulebook`, `check-i18n-parity` | clean |

Not covered by an automated test: the real relay reaching a live API and succeeding. Server-side `fetch` from the production build cannot be intercepted by Playwright, so that half is pinned by the route's unit tests; drill step 6 below covers it on the glass.

## Risk

- **The trade, honestly.** Direct-only, a browser that reaches the web origin but not the API host could not send the alert, where the Server Action could. The first version of this handoff said such a network was "already broken for `/panic`"; that was wrong: `/panic` proceeds when `/users/me` is unreachable (`panic-auth.ts`), so the send was the first thing to fail. The same-origin fallback above now covers it: on such a network the alert, a tenant all-clear that names its alert, and every drill all-clear go through the web origin, as they did through the action.
- **Not covered by the fallback, on such a network:** the all-clear of a live alert at group or screen scope, and of a live alert whose id the page does not know. Both fail "NOT sent" (the alert stays up); they are not retried because a duplicate could end a newer alert. Before this branch the action carried them. If that matters more than the duplicate risk, the API would need an idempotent all-clear (a client-minted request id) first.
- **Duplicate trigger, the residual.** If a direct trigger did reach the API and only its answer was lost, AND another operator raised a different alert on the same target in the seconds before the retry, the retry replaces that alert with this operator's type: last trigger wins, as when an operator presses again by hand. An alert stays on the glass either way; nothing is released. With the owner's kill switch `EMERGENCY_ALERT_IDENTITY_DISABLED` set, the tenant all-clear's compare-and-set is off and a duplicate tenant all-clear is as exposed as the cases not retried.
- **Latency on such a network:** the direct failure (normally immediate) plus up to 17 s for the relay, against 12 s plus 3 s for the action.
- **Vercel back on the path, for the fallback only:** one function invocation per fallback send. Not a periodic call; `check-request-budget` is unchanged.
- `NEXT_PUBLIC_API_URL` must be set for the web build (it already must be: every dashboard call uses it). The relay reads `INTERNAL_API_URL` first, as the action did.

## Validation (drill steps; bench screens, a test tenant, drills only, never a live alert)

1. On a test tenant with a bench screen, open `/panic` signed in. Switch to DRILL, hold Lockdown for 3 s. The bench screen shows the drill board; Activity shows `TRIGGER_EMERGENCY_DRILL` with your user. In the browser's network panel the POST goes to `<API host>/api/v1/emergency/trigger`, not to `/panic`.
2. From the dashboard, open the Emergency trigger, choose Drill, type the word, send. Same checks.
3. End each drill from the overlay (CLEAR) and from `/panic` (hold to end). The screen returns to its content; Activity shows `CLEAR_EMERGENCY_DRILL`.
4. Leave `/panic` and the dashboard open. Deploy any web change (or redeploy the web app without build cache). Without reloading, send a drill from each page, then end it. Both must work.
5. On the same pages, sign out in another tab, then send a drill: the page must say sign-in is needed (one restore attempt, then the message), never "sent".
6. The fallback. In the browser's developer tools, block the API host (Network → Block request domain), keep the web origin. On `/panic`, send a drill and end it. Both work; the network panel shows the blocked POST to the API host, then `POST /api/emergency/send` answered 201; the console shows `[emergency] trigger direct send failed at the network level; retrying once through the web origin` and `trigger answered { via: 'relay', status: 201 }`. Activity shows the two drill rows once each.

## Rollback

Revert the pull request. Nothing on the API or in the database depends on it. A page opened on the reverted build uses the Server Action again.

## Decision

The owner merges after a different vendor's review and the drill above.
