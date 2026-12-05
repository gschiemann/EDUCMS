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
- Comments only, outside the web app: `apps/api/src/emergency/tenant-alert-identity.ts` (the path of the client that mints `clear_<uuid>`), `apps/api/src/emergency/emergency.controller.ts` (what `requestIp` holds) and `docs/CSRF.md`.

## Why direct to the API, not a same-origin route handler

The browser already holds the credential the action used. The action received the operator's bearer token as an argument from the page and forwarded it as `Authorization: Bearer`; it sent no cookie. The browser now sends that same header, with `credentials: 'omit'`, so the API receives what it received before. The API's CSRF middleware already passes any request that carries a bearer token, and the production CORS allowlist already admits the dashboard origin for bearer requests (the `GET /emergency/*` reads on the same pages prove it). A route handler under `app/api/` would also have a stable URL, but it would keep Vercel on the alert path and add a hop. No new periodic call: one POST per press, as before.

## Authorization: nothing widened

- No API guard, role list, `@AllowPanicBypass` use, CORS rule, CSRF exemption or environment variable changed.
- The request carries the same bearer and no cookie (`credentials: 'omit'`, pinned in `emergency-send.test.ts`).
- The audit rows are written by the same API handlers. One visible difference: `requestIp`, where a row records it, is now the operator's address as the API resolves it, not the web server's.
- One extra request: the browser sends a CORS preflight before the first POST (cached for an hour by the API's `maxAge`).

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

## Risk

- A browser that cannot reach the API host directly (a network that blocks it but allows the web origin) now fails the send. Before, the send went through the web server. The same pages already read `/emergency/active` and `/users/me` from the API directly, so such a network was already broken for `/panic`.
- `NEXT_PUBLIC_API_URL` must be set for the web build (it already must be: every dashboard call uses it).

## Validation (drill steps; bench screens, a test tenant, drills only, never a live alert)

1. On a test tenant with a bench screen, open `/panic` signed in. Switch to DRILL, hold Lockdown for 3 s. The bench screen shows the drill board; Activity shows `TRIGGER_EMERGENCY_DRILL` with your user. In the browser's network panel the POST goes to `<API host>/api/v1/emergency/trigger`, not to `/panic`.
2. From the dashboard, open the Emergency trigger, choose Drill, type the word, send. Same checks.
3. End each drill from the overlay (CLEAR) and from `/panic` (hold to end). The screen returns to its content; Activity shows `CLEAR_EMERGENCY_DRILL`.
4. Leave `/panic` and the dashboard open. Deploy any web change (or redeploy the web app without build cache). Without reloading, send a drill from each page, then end it. Both must work.
5. On the same pages, sign out in another tab, then send a drill: the page must say sign-in is needed (one restore attempt, then the message), never "sent".

## Rollback

Revert the pull request. Nothing on the API or in the database depends on it. A page opened on the reverted build uses the Server Action again.

## Decision

The owner merges after a different vendor's review and the drill above.
