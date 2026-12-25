# 2026-12-05 — First-run onramp (help, guide, dashboard)

Branch `claude/first-run-onramp`, cut from `origin/master` at `bad67762a`. Local commits only; nothing pushed.
Author: Claude Opus 5.5 (Claude Code, Agent SDK). Different-vendor review is not required for these files (no emergency, auth, schema, CI or billing change), but the Lead decides.

## What changed

| Commit | Change |
|---|---|
| `81e7c6fbc` help | `getting-started.md` step 1 starts from the set-up link we send, names `venue-os.app/login` and the sales address for someone without a link; no "sign up at venue-os.app/signup" while sign-up is closed. `industries.md` no longer assumes the reader created the workspace. `help-content.test.ts` pins both and goes red when `NEXT_PUBLIC_SIGNUP_OPEN=1`, so the copy is revisited when sign-up reopens. |
| `47b1f95f5` guide | `/guide/getting-started`: Chapter 4's three live examples come from the marketing showcase's per-industry flagships (`IndustryShowcase` `INDUSTRIES`, now exported) via `guide-examples.ts` — the reader's own industry first when signed in (read after mount so the prerendered HTML matches), three different industries otherwise. School idioms removed; video limit read from `direct-upload.ts` (`DEFAULT_DIRECT_VIDEO_BYTES`, 500 MB); no typed catalogue count in the guide or the help article; "Chapter 3" reference fixed; retired "Settings → People & access" replaced by Settings → Team → People; no "admin login from the welcome email". |
| `8a4280ab7` dashboard | One onramp card (`components/dashboard/DashboardOnramp.tsx`, logic in `onramp.ts`) replaces the fixed three-step card and the separate starter-board card on the dashboard: starter board on its simulated TV beside the steps (`StarterBoardPreview`), "n of m done", next step named on a folded phone card, steps ticked from lists the page already loaded, retires by itself when all are done (X and "Show getting started" kept). Steps follow the API's role gates: admins board / pair / publish; Editor board / send for review; Viewer none. Status line: "No screens paired yet", "All n screens are online", "No screens are expected online right now", slow check-ins, or the existing attention count — never a green "All systems normal" with nothing measured. Hero says "No screens paired yet" instead of "0 of 0". Sites tile counts screens; a single implicit site is named after the location. |
| `cfb7b3203` dashboard | The first-run branding wizard (`/onboarding/branding` → `/onboarding/apps`) is the admins' first onramp step, "Make it yours", behind the existing `AUTO_BRANDING` flag; done once a logo or website is on file. No sign-in or set-up change. The local-dashboard e2e now counts four step links. |

Requests and timers: none added. The onramp reads `useScreens`, `usePlaylists`, `useAssets`, `useSchedules`, `useTenantBranding`, `useSubmissions` — all already mounted by the dashboard. The starter preview's one `GET /templates/:id` is the read the old starter card made. `check-request-budget` OK.

Reachability: `app/[schoolId]/dashboard/page.tsx` (route) imports `DashboardOnramp` → `StarterBoardPreview`; `app/guide/getting-started/page.tsx` (route) imports `guide-examples.ts` → `IndustryShowcase` (also imported by `app/page.tsx`).

## Checks run

- jest: `src/content/help`, `src/app/guide`, `src/components/dashboard` — all pass (red first for the new help assertions against the old article).
- `check-i18n-parity` OK (new keys under `dashboard.onramp`, `dashboard.status`, `dashboard.sitesSub`, `dashboard.sitesUngrouped`, en + es + zh); `pnpm mobile-perf-guard` OK; `check-request-budget` OK; `scripts/check-rulebook.cjs` PASS.
- web `tsc --noEmit -p apps/web/tsconfig.json`: 0 errors (after building `@cms/api-types` and `@cms/scoreboard-cts` in the worktree).
- Not run: Playwright (`tests/e2e/local-dashboard-layout.spec.ts` was edited to expect four links; its folded/expanded height limits of 100 px / 330 px are estimated to hold — mobile rows were tightened and descriptions hide below `sm` — **unverified**). No WebKit run. Nothing deployed: **unverified** on the glass of a browser.

## Owner decisions (not changed)

- **Trial promise.** `content/help/billing.md` ("Every new account starts with a 14-day free trial — no credit card required … 3 screens … 2 board designs and 2 images") and `generate-with-ai.md` (trial AI allowance) describe the offer. A console-created customer is not on that trial. Decide whether the help should say "if your account is on a free trial" or keep the promise as written.
- **Template counts in marketing.** Home page, showcase and pricing say "170+ templates"; `scripts/check-rulebook.cjs` derives 537 presets and 330 boards. Which number is the customer-facing one is a marketing decision; the guide and help no longer type any count.
- **Service promises in the guide's support page.** "Most replies under an hour", "Dedicated onboarding manager during your first 90 days", "Status Page venue-os.app/status" were left as they are.

## Left for later

- **Guide is English-only.** `/guide/getting-started` has no `useTranslations`; translating ~1,100 lines of printable copy was out of scope.
- **The wizard's own content.** `BrandingWizard`'s "Try an example" lists real third-party brands per industry and its live preview uses generic school-style rows; `/onboarding/branding` passes `vertical || 'K12'`. Not changed here.
- **`/onboarding/apps` hydration error.** A React #418 was reported on that page. I could not reproduce it in a jsdom hydrate test (server HTML without a session, hydrate with one — no recoverable error), so no fix was committed. Needs a real-browser reproduction (Playwright against `pnpm --filter web dev`).
- **`StarterBoardCard` is now unmounted.** Its only importers are the dashboard (no longer) and `MobileDashboard.tsx`, which no route imports. Its tests still pass; the card is reachable-only-from-tests. Remove it, or keep it as the source of `StarterBoardPreview` and drop the card body.
- Old message keys `dashboard.step1Title…step3Cta`, `dashboard.gettingStartedDesc`, `dashboard.allSystemsNormal` are now unused in `apps/web/src` (grep); not removed.
