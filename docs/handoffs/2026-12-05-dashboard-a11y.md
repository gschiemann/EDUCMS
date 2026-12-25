# Dashboard accessibility: contrast, titles, landmarks, high contrast, phone focus

**Status.** Branch `claude/dashboard-a11y`, cut from `origin/master` `bad67762a`. Local commits only: not pushed, no pull request. Model: Claude Opus 5.5 (Claude Code). The alert path is untouched: `/panic`, the emergency trigger dialog, its LIVE/DRILL switch and the emergency overlay have no code change, and the new forced-colors rule excludes them by name.

| Item | Outcome | Commit |
|---|---|---|
| Small grey and coloured text under 4.5:1 | Done for the Screens list (desktop and phone), the dashboard sites card and fleet line, account password and passkey cards, notifications footnote, assets upload hint, emergency content list, district-admin role badge | `b2ca1bb6d` |
| Every page titled "VenueOS"; two nested `main` landmarks | Done: "<Page> · <Organisation> · VenueOS", localized; one `main` per page | `c5c999bc2`, then `1944ef75d` (the title survives streamed metadata; found by the e2e run) |
| Selected state invisible in forced-colors mode | Done for the dashboard chrome; alert path left out (follow-up below) | `e0a2052a3` |
| Phone: hidden sidebar focusable; Screens card is a `role=button` holding a button | Done | `dfcc86332` |
| Phone polish: 36 px top-bar targets, report button over list actions | Done for the bell, avatar and report button sizes, and for the Screens list | `0d74c0d09` |
| End-to-end proof, and this handoff | `apps/web/tests/e2e/dashboard-a11y.spec.ts` | the commit that adds this file |

## 1. Contrast

`text-slate-400` measures 2.63:1 on white and 2.51:1 on `slate-50`; `emerald-600` 3.67:1, `amber-600` 3.19:1, `rose-600` 4.51:1 (4.31:1 on `slate-50`). Text now uses `slate-500` (4.77 / 4.55), `emerald-700` (5.37), `amber-700` (5.05), `rose-700`; a zero-count chip on `slate-100` uses `slate-600`. Icons and dots keep the lighter shades (they are decorative and `aria-hidden`).

**Why classes, not the token.** Remapping `--color-slate-400` for the whole dashboard was considered and rejected: 79 of the 201 dashboard files that use `text-slate-400` also draw dark surfaces (`bg-slate-800/900/950`, `bg-black`), where slate-400 is the readable shade (6.8:1 on slate-900) and slate-500 would fall to 3.7:1. The change is therefore per element, on the pages where axe measured failures. **Not done:** the remaining ~1,200 `text-slate-400` uses elsewhere in the dashboard. A ratchet (an axe `color-contrast` scan per route at phone and desktop widths, baseline down-only) is the right next step; `apps/web/scripts/a11y-audit.ts` scans desktop only.

**Dark theme.** The dashboard has no dark theme in use: nothing sets the `.dark` class and there is no `prefers-color-scheme` rule, so there is no dark surface for these elements to be measured on. Nothing here adds a `dark:` variant.

**Guard.** `ScreenOperationsV3.test.tsx` › "small text reads at WCAG AA contrast" fails when any element that carries its own text uses `text-slate-400`, `text-emerald-600`, `text-amber-600` or `text-rose-600`. Red on master (24 offenders listed), green after.

## 2. Page titles and the `main` landmark

- `lib/page-title.ts` maps the path to a `pageTitle.*` key (new namespace in en, es and zh) and composes "<Page> · <Organisation> · <Product>"; an unknown path names no page rather than a wrong one. `hooks/use-dashboard-title.ts` writes `document.title` from DashboardLayout, with the organisation from the shared `/branding/me` cache (no new request). It sets `document.title`, which rewrites the existing `<title>` text in place; no React node is removed (`apps/web/CLAUDE.md` rule 6).
- `BrandStyleInjector` no longer writes the title; before, it and the new hook would have raced.
- **Found by the e2e run, fixed in `1944ef75d`.** In a real browser Next streams the root `metadata` title into `<head>` after hydration and overwrote the effect's title with "VenueOS" (jsdom never showed it). The hook now observes `<head>` and restores the page title when the text changes, writing only when it differs.
- `components/layout/RootContentFrame.tsx`: the root layout's wrapper is `<main>` on every route except `/[schoolId]/*` (by `useParams().schoolId`, identical on server and first client render), where DashboardLayout owns `<main id="main-content">`. The template builder's full-screen branch and the first-login and email-verification screens, which render instead of the dashboard shell, carry their own `<main>`.
- **Guard.** `components/layout/__tests__/page-title-landmarks.test.tsx`. The landmark test is red against master's `app/layout.tsx` (a literal `<main>`), green after.

## 3. Forced colors

A `@media (forced-colors: active)` block at the end of `globals.css` outlines in `Highlight` any element whose ARIA state says it is selected: `aria-current`, `aria-selected` tabs and options, `aria-checked` radios (the `Segmented` control), switches and menu radios, `aria-pressed` toggles. An off switch gets a `ButtonText` track. Scope: `body:has([data-dashboard-chrome])`, so portalled menus are covered and `/panic` and the player never match. The sidebar's current link had no `aria-current`; it has now.

**Alert-path follow-up (not done, by instruction).** The `/panic` LIVE/DRILL switch (`components/emergency/LiveDrillSwitch.tsx`), the trigger dialog and the emergency overlay are excluded by `data-testid`. LIVE and DRILL still render identically in forced-colors mode. That fix belongs to an alert-path change (CHANGE class: different-vendor review, owner merge, on-glass drill). The same rule shape would work there: `[data-testid="emergency-mode-switch"] [role="radio"][aria-checked="true"] { outline: 2px solid Highlight }`.

Not covered: primary buttons that are only a filled background ("Pair screen") read as bare text in forced-colors mode. A `ButtonText` border on every button changes layout by a pixel, so it was left for a deliberate pass.

## 4. Phone focus and nesting

- Sidebar: `aria-hidden` and `inert` while closed below `md`, from `useIsMobile` (which now falls back to `resize` where `matchMedia` is missing) instead of a render-time `window.innerWidth` read. The landmark name is `nav.primaryNavigation`.
- Screens phone card: the `role="button"` wrapper is a plain `div`; the screen's own `<button>` (inner text moved from `<p>` to `<span>`, valid inside a button) opens the drawer and the action button is its sibling.
- **Guards.** `sidebar-a11y.test.tsx` (inert at 390 px, live at 1280 px, localized name) and `ScreenOperationsV3.test.tsx` › "no control inside another control". Red on master (4 failures), green after.

## 5. Phone polish

Bell, avatar and floating report button: `w-11 h-11 md:w-9 md:h-9`. On a phone the Screens page now mounts the report slot (`bug-reporter/report-slot.ts`, the mechanism Settings already uses), so the report button is drawn under the list and nothing floats over the row actions. **Not done:** the other list pages (Playlists, Assets) still float the button on phones; the row "More actions" popover still has no menu roles or arrow keys; `/panic` zoom and the Fire / Evacuate label overflow are alert-path items.

## Evidence

`apps/web/tests/e2e/dashboard-a11y.spec.ts` (mocked API, prebuilt `next start`, `--trace off`), on the final tree: **Chromium 3/3, WebKit 2/2 passed, 1 skipped** (forced-colors has no WebKit emulation, skipped with that reason). It asserts axe `color-contrast` on the desktop table and the phone cards; the title "Screens · A11y Test School · VenueOS"; one `main` and axe `landmark-no-duplicate-main`, `landmark-main-is-top-level`, `document-title`; in forced colors a `solid` outline on the current sidebar link and the checked view segment and none on their neighbours; at 390 px the sidebar `aria-hidden` + `inert`, axe `aria-hidden-focus` and `nested-interactive` clean, the bell at least 44 px, and the report button inside the Screens slot with no floating button.

The first run of that spec (before `1944ef75d`) failed the title assertion in both engines, which is how the streamed-metadata overwrite was found. Red for the other checks comes from the jest guards above (each run against the master version of the files) and from axe measurements taken on master; no master build was made for the e2e red, to save disk.

Regression run on the same build, both engines: `screens-bulk-actions`, `mobile-usability`, `settings-shell`, `settings-quick-fixes`, `screen-display-facts`, `sports-phone-run-view`, `corporate-screens`, `dashboard-polish`: **212 passed**.

Checks run on the final tree: web `tsc --noEmit` clean; jest for `src/components/{layout,screens,settings,notifications,branding,auth,bug-reporter,ui}`, `src/hooks` and `src/app/[schoolId]` all pass; `check-i18n-parity` OK (7,972 keys); `check-mobile-perf` clean; `scripts/check-rulebook.cjs` PASS. ESLint on the changed files: no new problems (per-file counts identical to `origin/master`; new files clean).

Reachability (module graph from every route entry, negative control: a test file comes back unreachable): `ScreenOperationsV3` ← `[schoolId]/screens/page`; `ChangePasswordCard`, `PasskeyCard` ← `[schoolId]/account/page`; `PanicContentEditor` ← `[schoolId]/settings/emergency/page`; `PeopleAccessEditor` ← `[schoolId]/settings/people/page`; `NotificationsInbox` ← `[schoolId]/notifications/page`; `Sidebar`, `TopToolbar`, `NotificationsBell`, `MobileTabBar` ← `DashboardLayout` ← `[schoolId]/layout`; `BugReporterButton` ← `app/layout`.
