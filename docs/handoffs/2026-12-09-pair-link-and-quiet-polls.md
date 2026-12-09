# 2026-12-09 — /pair reads its link; quieter idle polling

Branch `claude/pair-link-and-quiet-polls`, cut from `origin/master` d87dbd91f. Web only; no API, schema, CI or emergency-path change.

## 1. /pair fills in the code from its link and signs a phone in first

**Before.** The dashboard's "Scan instead with phone" QR encodes `${origin}/pair?code=XXXXXX` (`apps/web/src/app/[schoolId]/screens/page.tsx`). `/pair` never read the query, so a phone camera opened an empty form. A phone that was not signed in got a bare "Unauthorized" on submit (`api-client.ts` throws it on a no-token 401; `AuthExpirationGuard` excludes `/pair`).

**Now.**
- `apps/web/src/lib/pair-link.ts`: read and validate the code (`[A-Z0-9]{4,12}`, uppercased), build `/login?redirect=/pair?code=XXXXXX`, and `isPairReturnPath` (exact `/pair` or `/pair?code=[A-Z0-9]{4,12}`, nothing else).
- `apps/web/src/app/pair/page.tsx`: on mount, a valid `?code=` fills the field. A signed-out phone goes to sign-in once the remembered-session restore has settled (`authRestoring`); a 401 on submit does the same instead of showing "Unauthorized". The navigation is a hard `location.replace`, latched to once.
- `apps/web/src/app/login/page.tsx`: the existing `?redirect=` mechanism accepts the two `/pair` shapes alongside `/panic`, both after a sign-in and when a restored session lands on the page. Sign-in itself is unchanged; anything else on a `/pair` link still goes to the home dashboard.

**Tests.** `apps/web/src/app/pair/__tests__/pair-page-link.test.tsx` (new: helpers, prefill, malformed code ignored, signed-out redirect, waits for restore, 401 redirect, other errors still shown). Four of its page tests fail against master's page and pass now. `sign-in-steps.test.tsx` adds the restored-session return to `/pair?code=` and a refusal of `/pair?code=…&next=//evil.com`. `pair-page-i18n.test.tsx` now signs in first so it still sees the form.

## 2. Quieter idle polling

**Cause.** TanStack Query 5 runs one interval timer per observer, so every component that calls a polling hook adds its own poll of the same URL. On Playlists: the list read `/screens` and `/screen-groups` at 10 s, the always-mounted create wizard read both again at 10 s, and several shell components each polled `/tenants` at 30 s.

**Now.**
- `useScreens` / `useScreenGroups` take an optional `refetchInterval`; the default stays 10 s. The Playlists list passes `SLOW_POLL_MS` (30 s, the shell's existing cadence).
- `PlaylistCreateWizard` enables those two reads only while `open`.
- `useTenantStatus({ poll: false })` reads the shared cache without a timer. Used by Sidebar, the dashboard page, MobileDashboard (both calls) and the account page. `DashboardLayout` wraps every tenant route (`[schoolId]/layout.tsx`) and keeps the 30 s poll.
- Hidden-tab pausing was already there (`refetchIntervalInBackground: false` everywhere); nothing to add.
- `apps/web/tools/request-budget.json` lists only the player's periodic calls, so it did not change; `check-request-budget.cjs` passes.

**Tests.** `apps/web/src/hooks/__tests__/use-api.quiet-polls.test.tsx` (fake timers): one poller plus three readers make one `/tenants` call per 30 s; readers see the data; the Playlists reads plus a closed wizard make 2 calls a minute per URL; the default cadence elsewhere is still 10 s.

## Left, on purpose

- `TopToolbar` still polls `/tenants` itself (another change owns the top bar). Passing `{ poll: false }` there is one line once that work lands.
- `EmergencyOverlay` and `use-emergency-drill.ts` unchanged (alert path).
- `/notifications` is polled by both `NotificationsBell` (in TopToolbar) and `MobileTabBar` / `MobileNavV1`. Not folded: which one is mounted on a phone depends on the top bar.
- The Playlists workspace page (`playlists/[playlistId]`) still reads screens and groups at 10 s.

## Unverified

- The per-minute request count on a real phone was not measured after the change; the numbers above come from the hook tests and reading the mounts.
- The /pair flow was not run in a browser (no WebKit pass): the camera, the sign-in round trip and the return to `/pair?code=` are covered by unit tests only.
