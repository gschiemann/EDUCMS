# Handoff, 2026-12-25 evening

State as of 22:00 local (UTC-8), written with the fourth batch. Branch heads and PR mergeability were read at that time; re-read them before acting.

## State of master

Head: `bd5262f41` (merge of #531). API health and web build-info reported each merge commit below; `/health/ready` and `/health/emergency-path` answered 200. No schema change in these three.

**#529** `348629fa82a8807c439e1b43ec8b36399551c18d`, merged 17:11, confirmed live 17:13
- A lone "combined" board in a time window takes the screen; schedule edit reopens with saved days and times.
- "Paid - 12 months" is based on `expiresAt`; invoice plan page shows entered dates and the licence's own price.
- Accent-safe slugs; 503 `DATABASE_BUSY` when the database is busy; guide, help and security page text.

**#530** `7faaa9b3a049632c0eb6036553183dbaa104bb9c`, merged 18:53
- es/zh coverage for more dashboard, sign-in, Help and player text; ended and ending plans shown to owner and customer.
- Archiving a location with paired screens answers 409; district Activity includes its schools' alerts and drills.
- Support changes appear in the customer's Activity; alert e-mail link points at an existing page (e-mails are in shadow mode).

**#531** `bd5262f411fe0b7ba263e1b2a619cde934b7aa9d`, merged 20:02
- Screens ask the API (not the web origin) for live menus and social posts; new read-only `GET /pos/menu` feeds the builder preview.
- Disconnected POS items leave screens; the five menu widgets keep their frame on an empty section.
- Corrected sentences: screen removal, district readiness, pairing refusals, set-up link page, owner-console dates.

Earlier the same afternoon: #526 (`9ea0038e2`, includes a migration: unfinished accounts open by their set-up link only) and #527 (`82ae8a488`, the player release-list read is time-bounded).

## Built locally, not pushed

None of these branches is on `origin`.

**The fourth batch (the pull request this file ships in)**, branch `claude/first-customer-train-4`
- The translation batch (`claude/last-english`, head `dc1f3f41f`): es/zh for the screens pages, the classic dashboard, playlists, billing, the templates page and the builder's frame, media, menus, apps and the shared dialogs; the request layer's sentences through `apps/web/src/i18n/request-errors.ts` (code decides by `status`, `code` or `unanswered`, never by a sentence); guard test `apps/web/src/i18n/__tests__/keys-exist.test.ts`. An independent read-only review was done and its points fixed; the Lead read the logic files.
- Live-menu follow-ups (`claude/live-menu-gaps`, head `29bfadda9`): `apps/web/src/components/widgets/use-board-text-restore.ts` loads a packaged board's frame again, at most once a minute, when something it was given has left the current answer; the page is asked first, and the wait doubles to 15 minutes while it does not answer. `MENU_NO_SOURCE_RETRY_MS` is 120 s. Both menu intervals are rows of mode `menu` in `apps/web/tools/request-budget.json`. The Menu page's counting sentences read right for none, one and many.
- Small fixes (`claude/small-fixes`, head `df65da524`): the owner console's customer list is keyed by the address; the district Locations table fits a 1325 px window; the Uptime card's counts stand two by two.
- Web only: nothing under `apps/api`, `packages`, `apps/player`, `.github`, the web player's folder, the emergency components or the alert page.
- Bundle size: the largest gzipped chunk is 201 KB against a ceiling of about 208 KB. Split the message catalog before another large translation batch; never raise the ceiling without the owner.

**`claude/alert-bundle-2`**, head `bac6475cc` (supersedes `claude/alert-bundle` and `claude/alert-bundle-ui`)
- Contains #522 plus: practice link opens in DRILL; alert surfaces name where an alert goes; the session follows the address; district-raised alerts at school level; drill board text and drill colour; Emergency button for a new school; audit origin fields; layout fixes; matching help text. No schema change.
- Full check green (numbers below). A browser walk of the merged head was running; its result is not recorded yet.
- Owes: that walk, browser specs on the merged head, a different-vendor review, an on-glass drill on a bench screen.
- Approval: the owner's written yes (emergency path).

**`claude/unclaimed-customer-setup`**, head `f3b79e9f0`
- Owner console can set up a customer before anyone there has signed in; the set-up link lasts until the account is finished; matching mail, console and help text.
- Whole API suite on it: 763 suites, 16,642 tests passed; related web tests 121 passed; API build tsc 0; tenant isolation 0.
- Owes: `origin/master` merged in, a different-vendor review (offered to the owner together with the alert work).
- Approval: the owner's written yes (sign-in class).
- If it lands, re-check the set-up link page sentences released in #531, which say the link works once.

## Open pull requests and why each waits

| PR | Head | Mergeable when read | Waits for |
|---|---|---|---|
| #522 emergency page first sign-in | `1f20c8690` | yes | Owner go, different-vendor review, drill; carried by the alert bundle |
| #525 sign-in change | `99b3e70f4` | conflicting | Held for the owner |
| #528 one pending manifest retry | `431e8bf22` | conflicting | Owner yes: touches the fetch that carries the alert backstop |
| #384 district and school alert rule | `bfaff174d` | conflicting | Touches alerts; waiting |
| #380 folded LED posters | `1e44c315e` | conflicting | Touches alerts; waiting |

## Known leftovers

- A packaged board loads its frame again once when any item leaves the menu, also an item that was not on that board; during it the other rows show the board's typed prices for a moment. Not measured on slow hardware or a real screen.
- The player's service worker (`apps/web/public/sw-player.js`) stores image, video and audio answers, not a board's HTML (read from the code, not verified on a screen): check whether a packaged board loads after a restart without network.
- The search result "Invoices" lands above its heading for a customer billed by invoice: a card-billing section is drawn, scrolled to, then removed when the account loads.
- Playlists > Publish to Screens > Conflict Resolution says "Removes existing content scheduled to this hardware"; nothing is ever deleted. The sentence needs correcting in three languages.
- A board made by "Paste your menu" has no typed items of its own, so it is an empty page when live items are switched off.
- "Paid - 12 months" stores a moment, so the renewal day differs by time zone.
- A pasted menu cannot be removed by the customer.
- `scheduleWindow.ts` `isWindowOpen` includes the end minute, so back-to-back windows overlap for a minute; left unchanged on purpose, needs a bench check.
- Guide, "Pair a screen" and "Billing" help articles are English in es/zh; the properties panel and sports pages are largely untranslated.
- `organization-url.spec.ts` and the emergency browser specs: see the bundle's owed items; two WebKit `emergency-trigger-keyboard` tests fail on master on the Lead's machine too.

## How the checks were run

- Unit suites: whole API, web and `@cms/api-types` Jest; on macOS use `--watchman=false` (without it the run hangs).
- Types: web `tsc --noEmit`; API `tsc -p tsconfig.build.json`.
- Gates: i18n parity, request budget, tenant isolation, inset, declared env, rulebook, schema-has-migration, mobile-perf guard.
- Last full run on the fourth batch (`e67e1f539`): API 767 suites passed, 13 skipped, 16,668 tests passed, 141 skipped; web 959 suites, 14,812 tests; api-types 33 suites, 571 tests; both tsc 0; all eight gates exit 0; browser specs `live-data-choice-is-kept` and `first-customer-small-fixes` on a fresh production build, 58 passed in Chromium and WebKit; bundle budget within the ceiling.
- Last full run, on `bac6475cc`: API 769 suites passed, 13 skipped, 16,698 tests passed, 141 skipped; web 957 suites, 14,927 tests; api-types 33 suites, 583 tests; both tsc 0; all eight gates exit 0.
- Last full run on the released third batch: API 767 suites, 16,668 tests; web 951 suites, 14,705 tests; browser spec `live-data-choice-is-kept.spec.ts` 34/34 in Chromium and WebKit (`E2E_REBUILD=1` after app edits).
- The browser-walk copy (real API, database, cache, web build) runs from scripts in the Lead's scratch directory; build the web app with the package `build` script so the es/zh catalogs are emitted.
