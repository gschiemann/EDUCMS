# Settings quick fixes (2026-12-04)

Branch `claude/settings-quick-fixes`, cut from `origin/master` `beaf6db28`, with `origin/master` `51327fbca` merged in. Web dashboard only (`apps/web`). Not life-safety: no emergency trigger, clear or drill code, no auth, schema, CI or billing logic was changed.

## Situation

The owner could not find the Android player app download and called the Settings pages badly designed. A review of Settings on a phone and a desktop produced a list of small fixes and a set of larger decisions. This branch is the small fixes only. Nothing the owner still has to decide was touched: the menu and its areas, which pages the menu lists, the per-screen update control, who sees the Screen PIN, filtering Connections by customer type, the name "Advanced", the invite default, redirects for alias addresses, and the emergency page.

## What changed

| # | Problem | Change | State |
|---|---|---|---|
| 1 | The player app download could not be found from Settings; its only link was an inline text link | Settings search has a job "Get the player app" (apk, download, android, install, player, pair, TV box, new screen, in en, es and zh) that opens `settings/player#player-app`. That page has a full-width download button. The Screens page's "How to connect a screen" button has a text label. The Pair-screen dialog links to the installer. Help offers it under Quick actions and above the "Pair a screen" article. No menu change. | fixed |
| 2 | Phone: the Details button did nothing | It scrolls to and focuses the Details section at the end of the page | fixed |
| 3 | Phone: the tab strip was cut mid-word with no sign it scrolls | 44 px chevron buttons appear at whichever end has more tabs (scroll listener and `ResizeObserver`, no timer) | fixed |
| 4 | Viewers and Editors had an "Invite Teammate" link that led to a no-access card | The link is shown to admins only | fixed |
| 5 | Search missed plain-language and multi-word queries | Word-by-word matching in any order (`searchMatch.ts`); new jobs for the screen PIN, removing a person, the next bill, screen updates, USB download, sports data and personal two-step sign-in; an empty result offers "Search Help instead", which opens Help with the same words | fixed, except words with no destination (see below) |
| 6 | School wording shown to every customer type | "district administrator" became "organization administrator" in the two-step, student-privacy, single sign-on and API-key messages; the single sign-on domain placeholder is neutral; school-only search words (clever, roster, ferpa) answer only for customer types that have the page | fixed |
| 7 | API keys & webhooks page was English only; a few status words stayed English | The page reads from the catalogs in en, es and zh; plan, invoice and point-of-sale status words are translated | partly (see below) |
| 8 | Details and search text stayed English after another language loaded | The memoised page descriptions on six Connections pages now depend on the locale | fixed |
| 9 | The store-mapping warning named one point-of-sale provider for all | It names the connected provider | fixed |
| 10 | Phone: many controls were under 44 px | 44 px below the `md` breakpoint on People, single sign-on, Locations, API keys, Billing, Point of sale, AI key, Screen PIN, Logo & colors, Connections and the shared section buttons; desktop sizes unchanged | partly (see below) |
| 11 | Phone: invoice and API-key tables were wider than the screen | Stacked cards below `md`, the table from `md` up | fixed |
| 12 | Phone: the "Remove <email>?" title was clipped | Dialog titles wrap anywhere; the remove dialog leads with the person's name | fixed |
| 13 | iPhone Safari: opening a playlist card menu moved the page 35 px left | The invisible sort `<select>` was laid out as wide as its longest option and made the page 428 px wide on a 393 px phone; its wrapper now clips it | fixed |
| 14 | Old USB addresses landed on Playlists with no explanation; the action had two names | `settings/usb` and `settings/player/offline` land on Playlists with a note that stays until dismissed; the action is "Download to USB" everywhere | fixed |
| 15 | Jargon | Plain words for the single sign-on metadata heading, the point-of-sale badges and the dashboard-appearance choices | partly (see below) |
| 16 | One feature, several names | "Live video", "Point of sale" and "Staff sync (Clever)" are used in the tab, breadcrumb and page head | partly: the Emergency tab label was left |
| 17 | Viewers and Editors on a Settings sub-page got an empty Settings frame | They are sent to My account with a one-line note; `/settings/imports` now forwards for every signed-in role | fixed |
| 18 | The old test-integrations address sent customers to an "Owner-only area" page | Staff still reach the tool; everyone else goes to the Settings home; a session with no role goes to My account once the sign-in restore has finished, instead of waiting | fixed |
| 19 | Unlabelled controls | Labels on the AI model select, the API-key field and the point-of-sale store select; accessible names on icon-only buttons | fixed |
| 20 | Two `h1` headings on every page | The brand name in the side menu is no longer a heading | partly: the closed side menu was not made inert |
| 21 | Phone: location names truncated; small polish | Names wrap; "Invite user" stays on one line; no dangling "·" on the Settings home | fixed |
| 22 | No help choosing a role when inviting | The chosen role's description shows under the select; one submit label | fixed |
| 23 | The report-a-problem button covered row actions on a phone | On a phone Settings page it is a button at the foot of the page, in the flow of the page, and nothing floats; elsewhere and on desktop the floating button is unchanged | fixed for Settings pages |
| 24 | Billing, Support access and AI used different primary buttons | All use the brand primary, as the Save button does | fixed |
| — | A support grant of an unknown kind printed its catalog key | Falls back to "Other support access" | fixed |
| — | Help's "Set up your … in one sitting" was English only | Translated, selecting on the customer type | fixed |

One side effect to know about: Help was unreachable on a phone because the whole drawer sat inside a wrapper hidden below `sm`. Only the Help button is hidden there now, so "Search Help instead" can open the drawer on a phone. The phone header is unchanged. Focus moves into the drawer when it opens and back to the control that opened it (or that opened the search) when it closes.

## Not done, and why

- **Words with no destination** (sponsor, ads, notification): there is no page to send them to without a menu decision. The empty state offers Help.
- **Text that comes from the API**, not the web catalogs ("Monthly", provider names and blurbs): unchanged.
- **44 px**: the two-step and password cards on My account (auth components), the "can send an alert" switch on People and everything on the emergency page were left alone. The inline "Learn more" link in help text is still text-sized.
- **Jargon**: "Remove brand" and "Change logo" are unchanged; "Remove brand" removes the whole brand record by design.
- **The Emergency tab label** ("Alerts" under "Emergency"): emergency page, owner decision.
- **Inert closed side menu**: global chrome; it already carries `aria-hidden`.
- **Report-a-problem button** outside Settings: still floats on a phone. Moving it into the More menu is a menu change.
- **The store-mapping prompt** still shows for one-location accounts; that is commerce logic.
- **The Templates page** has the same invisible sort `<select>` as fix 13; it was not measured or changed.

## Evidence

Run from `apps/web` unless noted. The e2e run used a production build (`NEXT_PUBLIC_API_URL=http://api.invalid/api/v1`) served on port 3493 and a scratch Playwright config that only points the two projects at the browsers installed on this machine.

| Step | Command | Result |
|---|---|---|
| Types | `npx tsc --noEmit -p tsconfig.json` | clean |
| Unit | `npx jest` | after the merge: 741 suites, 11,438 passed, 0 failed. (One earlier full run had a single failure in `EmergencyTriggerModal.targeting.test.tsx`, a file this branch does not touch; it passed alone and in every later run.) |
| Unit, new | `npx jest src/components/settings/shell/__tests__/settings-search.test.ts` | 38 passed |
| e2e, new | `npx playwright test settings-quick-fixes` | Chromium 24 passed, WebKit 24 passed (17 at iPhone 15 size, 7 at 1440 × 900, each engine) |
| e2e, neighbours | `usb-download local-dashboard-layout dashboard-polish mobile-usability playlists-gallery-v2 pill-cleanup pill-wave-admin organization-url`, after the merge | Chromium 49 passed; WebKit 48 passed, 1 skipped (a Chrome-only test) |
| e2e, wider | 18 specs touching Settings, Screens, Playlists and the dashboard, on the build before the last three edits | 181 passed, 3 skipped, 16 failed; all 16 were one heading ("Quick Actions") whose capitalisation had changed, restored and re-run above |
| Lint | ESLint on each changed file, compared with the same file at `beaf6db28` | no new errors or warnings (the note in fix 14 reads the address with `useSyncExternalStore`, not an effect) |
| Gates | `check-i18n-parity`, `check-pill-rules`, `check-inset-serialization`, `check-taurus-safety`, `check-mobile-perf`, `check-request-budget`, `scripts/check-rulebook.cjs` | all pass (7,789 keys in each language; pills 58, none above baseline) |
| Bundle | `node tools/check-bundle-budget.cjs` after the production build | passes, on tolerance only: the largest chunk (`2x3wj7vgvz-iw.js`) is 211,596 bytes gzipped, above the 207,654-byte ceiling and under the +2 % limit of 211,807 bytes by 211 bytes. The chunk is byte-identical on `beaf6db28`, so this branch did not cause it; `master` at that commit was that close to failing. Total 20.05 MB. After merging `origin/master` `51327fbca` the chunks split differently: the largest is `063k2ah4qxknm.js` at 203,696 bytes gzipped, under the ceiling without the tolerance; total 20.08 MB |
| Mounted | module-graph walk from the 139 route entrypoints | every edited component reachable; an unused control file reported unreachable |

Measured on WebKit at iPhone 15 size (393 px wide) on this branch:

| Control | Before (from the review) | After |
|---|---|---|
| Player app download | inline text link, 18 px tall | 261 × 48 button, the width of its card |
| Details button | no effect | 90 × 44; scrolls to and focuses the section |
| Tab strip | no cue | 44 × 44 chevron; `data-more-end="true"` |
| Invoice actions | column at x 367–472 | "View" 129 × 44 at x 64, "PDF" 129 × 44 at x 201 |
| API key Revoke | 58 × 16, table to x 593 | 269 × 44 at x 62 |
| Webhook Delete | 53 × 16 | 269 × 44 |
| Remove a person | 34 × 34 | 44 × 44 |
| "How to connect a screen" | icon only | 223 × 44 with a label |
| Playlists page width | 428 px, moved 35 px on menu open | 393 px, does not move |
| Page scroll width on Billing, API keys, People, Connections | — | 393 px |

## Unverified

- No real iPhone or Safari; WebKit through Playwright only.
- Spanish and Chinese were checked for presence and shape by the parity gate and for search by the unit test. Nobody who reads them has reviewed the wording.
- The full e2e suite was not run; only the specs named above.
- CI has not run on this branch.

## Rollback

Revert the branch's commits. No schema, configuration or API change is involved.
