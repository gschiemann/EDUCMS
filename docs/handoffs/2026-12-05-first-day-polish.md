# First-day polish — what a new customer sees on day one (2026-12-05)

Branch `claude/first-day-polish`, cut from `origin/master`, merged with `origin/master` again before the final checks. Model: Claude Opus 5.5, Claude Code. Local commits only; not pushed.

## Commits

| Commit | Change |
|---|---|
| `61a51f9fa` | People: the invite form and each member's role menu offer only the roles the caller can grant (the client mirror in `apps/web/src/lib/role-assignment.ts`, via `components/settings/people/people-roles.ts`). A rank refusal from the API reads as a translated sentence instead of the server text. API authorization unchanged. |
| `d25e708cc` | People: the platform operator's role is listed only to a caller who holds it, or when such a member is in the list. The page's sentences use the menu names (Super Admin / Admin / Editor / Viewer) instead of "organization admin(istrator)" / "Contributor"; the activity feed's role names follow the same labels. |
| `a17708306` | "Can't reach the server" on sign-in, set-up link, first-login set-up and sign-up no longer shows the API address, and the misconfiguration message no longer names hosting providers or an environment variable. `apiFetch`'s network failure is the existing customer-safe sentence; the address stays in its `clog` line. |
| `c129b76dd` | First-login set-up after a claim link: an address on a reserved `.invalid` domain (RFC 2606) is a placeholder the person was never given, so the screen asks them to choose an email and password and hides the address. Per-location provisioned accounts keep their explanation. |
| `693af1aa6` | API: the owner's set-up email (customer console claim link) greets the reader, names the organization, says what happens next, gives the expiry in words, signs off and has an HTML part. Same mailer, sender and kind; `email_logs` keeps the text with the token redacted and never the HTML. |
| `aa781c3cb` | Player: "Connecting to VenueOS" (not "your CMS"), translated splash chip and status lines, the canvas dimension strip only on LED-canvas hardware or `?debug=1`, a plain reconnect sentence with the technical reason in small print, the Heartbeat row derived from the last answered status report (`app/player/statusCopy.ts`), the update-worker row only where the native bridge exists. |
| `717104f3c` | Merge of `origin/master` (conflicts in `KioskSplash.tsx` imports and the three catalogs' tails; both sides kept). |

## Checks run

- Jest, red then green for every item: `components/settings/people`, `lib/__tests__/customer-safe-unreachable.test.ts`, `components/auth`, `app/login`, `app/signup`, `app/setup-account`, `components/player/__tests__/KioskSplash*`, `app/player/__tests__/statusCopy.test.ts`, `app/player` (2136/2137), API `src/email` + `src/customers` (204 pass).
- `check-i18n-parity`, `check-tenant-isolation`, `mobile-perf-guard`, `check-rulebook`, `check-taurus-safety`, `check-inset-serialization`: clean.
- Web `tsc --noEmit`: no error in any changed file. The remaining errors, and the one failing player suite (`pushedEmergencyMessage.banner`, `BroadcastBannerBar`), come from this worktree resolving `@cms/api-types` to an older build outside it (missing `bannerSizeOf`, `BannerSize`, `identityKeysFor`); they are not from this branch. CI builds the package fresh.

## Not done, and open questions

- Whether an organization owner may add a second top-level admin is a product decision; today the API refuses equal rank and the page states "You can only give roles below your own."
- The first-login set-up screen has no language switcher and asks for no name; not changed here.
- Other first-day naming (Assets / Media / Library, Sites / Locations, Reviews / Approvals, "Invite user" vs "Add user") is not changed here.
- The rest of the player's diagnostics card and splash (pairing instructions, chip labels such as "Display") is still English only.
- The owner email copy is customer-facing: it needs the owner's go before merge. Existing `email_logs` rows are unaffected.
- Not verified on a device or in WebKit; e2e specs were updated for the new text but not run.
