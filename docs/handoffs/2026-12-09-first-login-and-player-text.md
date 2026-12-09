# First sign-in name and language; player status text in en, es and zh (2026-12-09)

Branch `claude/first-login-and-player-text`, cut from `origin/master` at `d87dbd91f`. Local commits only, nothing pushed.

## 1. First sign-in: name and language

Where a new person lands:

- **Claim link and set-up link** go to `CredentialSetupGate`, which `app/[schoolId]/layout.tsx` mounts in place of the dashboard. While an account is in setup, it can reach only the routes in `SETUP_REQUIRED_ALLOWED_ROUTES` (`apps/api/src/auth/jwt-auth.guard.ts`): complete-setup, logout and `GET /users/me`. `PUT /users/me` is not on that list. So this screen cannot save a name, and adding the route would be an auth change. This screen now shows the same `LanguageSwitcherInline` as `/login`. The switcher sets a cookie on the device and sends no request.
- **Invitation** (`/accept-invite/[token]`): the form now has optional First name and Last name fields. When the accept returns a session, the page saves the name with the existing `PUT /users/me` (`apiFetch`) and updates the stored user. This is best effort: a failed save never blocks the accept. The accept request body has not changed. When the organization requires two-step sign-in, the accept returns no session, so the name is not saved there. The language switcher was already on this page (`AuthCardShell`).
- **Dashboard first steps** (`components/dashboard/onramp.ts`, `DashboardOnramp`): there is a new last step, `profile` ("Add your name and language"). It links to `/<tenant>/account` and is marked done once the user has a first or last name. It covers every account opened by a claim or set-up link. The dashboard page passes `hasName` from the real name fields; `userFirstName` was not used because it falls back to the email prefix. When `hasName` is omitted, no profile step is added.
- **My account** already had both pieces: Edit profile (`ProfileEditModal` → `PUT /users/me`) and the Language picker. It is unchanged.

No change to sign-in, setup, password rules or the schema.

## 2. Player text through the catalogs

This work did not touch the emergency rendering code or any styles. Every replaced string keeps its English wording, so the existing e2e text assertions still hold. The one exception is the Back menu's host fallback: "the CMS server" became "the VenueOS server", because `statusCopy.test.ts` bans "CMS" in `playerSplash`.

- `components/player/KioskSplash.tsx` (pairing splash): brand line, update banner and its stages, pairing instructions (`t.rich` with `<b>`), code label, orientation picker, device chips and their titles, and the LED canvas banner and set-up dialog.
- `app/player/page.tsx`:
  - The white paired card: loading phases, Playback Paused, Downloading content, the idle titles and bodies, the device card, Storage & Cache (counts use ICU plurals), Activity, the update banner (every stage, the headline, Install now / Install vX, Grant Manager permission), Update available, and the action buttons.
  - The Back menu ("Screen options") and the hint shown at the bottom of the screen.
  - The connectivity toast's Retry now and Exit buttons.
  - The `nothing-to-play` remote question (`playerMenu.nothingToPlay`).
- Tests:
  - `components/player/__tests__/KioskSplashCopy.test.tsx` renders the pairing card.
  - `app/player/__tests__/splashCatalogKeys.test.ts` scans `page.tsx` and `KioskSplash.tsx` for every `tSplash` / `t` / `tPlayerMenu` key. It checks that each key exists in en, es and zh and that es and zh are not copies of the English.

### Still in English (not done here)

- The update prompt overlay (`data-edu-update-prompt`, "Updating…", "Software update ready").
- "This section is empty".
- The crash boundary ("Player recovering…").
- `CanvasSizeEditor` ("Resize for LED").
- The old Manager-debug paragraph under the update banner.
- `downloadProgressLabel()` in `downloadProgress.ts`.
- Text drawn by `posterCanvas.ts`.

### Already in the code before this work (not changed)

The KioskSplash LED set-up dialog and several paired-card button rows use flex `gap`, which Taurus Chromium 83 ignores.

## Gates

| Gate | Result |
|---|---|
| Web `tsc --noEmit` (after building `@cms/api-types` and `@cms/scoreboard-cts`) | clean |
| Jest: `src/app/player` + `src/components/player` | 149 suites, all green |
| Jest: setup gate, accept-invite, onramp, DashboardOnramp | green |
| `check-i18n-parity` | OK, 8495 keys |
| `check-inset-serialization` | clean |
| Taurus grep | 21 hits, same as master; no `inset` or `gap` added in this work |
| `mobile-perf-guard` | clean |
| `check-rulebook` | PASS |

### Not verified

- No browser or on-glass run.
- No WebKit run.
- No e2e run. The player e2e specs assert the English text, which is unchanged.
