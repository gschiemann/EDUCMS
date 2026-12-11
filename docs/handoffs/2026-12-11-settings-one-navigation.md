# Settings: one navigation — handoff (2026-12-11)

Branch `claude/settings-one-navigation`, cut from `origin/master` at `3dd366d22` and merged with `origin/master` at `b9b626db7`. Not pushed by the agent, not merged, not deployed. Every "works" below means "passes the mocked e2e in Chromium and WebKit against `next dev`", not a production claim.

Written by Claude Fable 5.2 in Claude Code (a worktree agent).

## The complaint

The owner: "when I click on settings, it goes to this … weird overview page. Then I click at any of the buttons, it takes me to a whole nother menu type. Everything completely … different."

He was right. `/[schoolId]/settings` was drawn by `SettingsHome` on its own: a large "Settings" title, its own wide search box, "Needs attention", six area tiles, Activity and My account, and no rail. Every page under it was drawn by `SettingsShell`: a rail on the left (a small search box, six areas, the open area's pages nested), a page title and a card. Pressing a tile replaced the whole first layout with the second. On a phone the home had no header row at all, and a page had a back arrow, a title, a search icon and, in some areas only, a page select.

The 2026-12-04 redesign promised "one navigation model" and delivered it for the pages, but left the home outside the shell (`SettingsShell` returned the home's children bare).

## What changed

No role or permission logic, API, schema or setting behaviour changed. The Emergency settings page and its controls are untouched; only the menu around it changed.

### The Overview is a page of the shell

`SettingsShell.tsx` no longer has a separate branch for the home. `/settings` gets the same chrome as every page; its title is "Overview". The one exception is unchanged in effect: an Editor or Viewer who opens `/settings` is still sent to My account, and no menu is drawn around that message.

### Desktop: one rail, the same on every address

`SettingsIndex.tsx`:

- The search is on top, as before.
- **Overview** is the first row (`settings-rail-overview`). It replaces the small "SETTINGS" heading link that used to lead home.
- **Every area's pages are always listed**, not only the open area's. Opening a page moves the highlight and nothing else; the rail does not open and close. An area with one page for this role (Emergency, Plan & billing; Team and Support & API for a location admin) is one row.
- Rows are a little shorter with a mouse (36 px areas, 30 px pages; 44 px for touch, as before) so the full list fits. If the window is too short the rail scrolls by itself.
- Role and customer-type filtering is the registry's `visibleAreas` / `visibleTabs`, exactly as before.

This reverses one earlier decision: on 2026-12-04 only the open area was expanded (owner decision 5b). The Lead should confirm the owner wants the always-listed rail. Going back is one line (`nested` in `SettingsIndex.tsx`), but then the rail changes shape as you move, which is part of what he objected to.

### Phone: one header row, the same on every address

Back arrow, **page select**, search icon — one 44 px row.

- The select lists Overview and then every page, grouped by area. It names the page you are on. It is the same on the Overview and on every page.
- The drawn title is gone from the row; the select took its place. The `h1` is still there for screen readers (`sr-only`) and now names the page (it used to name the area).
- Back goes to the Overview. On the Overview it goes to the Dashboard and is labelled "Back to Dashboard".
- Pages in areas with several pages gained about 50 px, because the select moved up into the row. Emergency, which had no select, is where it was.
- The Overview also lists every area and page as plain rows under "Needs attention" (`settings-all-pages`). It is the same `SettingsIndex` component as the desktop rail, without the Overview row and the search. A person who does not think to open the select still sees where everything is. If the Lead finds this one list too many, removing it is the `isMobile &&` block in `SettingsHome.tsx`.

A page select was previously shown only in areas with several pages, and only listed that area. A page whose role is not allowed is never added to it.

### What the Overview shows now

`SettingsHome.tsx` is only the body of the page:

- the organization name and one line;
- "Needs attention" — unchanged logic (`home-attention.ts`), at most three lines, each with its fix;
- on a phone, "All settings" (above);
- "Status" — the Emergency readiness line and the plan line, each a row that opens its area. These are the two chips that used to sit on tiles;
- "More" — Activity and My account.

Removed: the page's own title, its own search box (`settings-home-search`) and the six area tiles. Nothing claims "all clear" when there is no attention list.

### Other routes

- `/settings/overview` already redirected to `/settings`; it still does, and that address is now the Overview. A test covers it.
- Every other address is unchanged. The existing test of old and duplicate addresses still passes.

### Strings

Three new keys, in en, es and zh: `settings.shell.overview` (Overview / Resumen / 概览), `settings.shell.backToDashboard` (Back to Dashboard / Volver al Panel / 返回仪表盘), `settings.shell.home.statusTitle` (Status / Estado / 状态). No key was removed; `settings.shell.areas.*.description` and `settings.shell.home.areasLabel` are no longer read by the Overview and can be dropped in a later tidy if nothing else uses them.

## Mount proof

Before editing, a script walked the module graph from every `page` / `layout` / `route` file under `src/app`, following imports through the `@/` alias:

- `SettingsShell.tsx` ← `app/[schoolId]/settings/layout.tsx`
- `SettingsIndex.tsx` ← `SettingsShell.tsx` ← that layout
- `SettingsHome.tsx` and `home-attention.ts` ← `app/[schoolId]/settings/page.tsx`
- Controls: `BuilderShell.tsx` came back reachable and a test file came back unreachable, so the walk can tell the two apart.

The after screenshots show the edited components on the page.

## Tests

### Changed, and why

Each change is where the owner's requirement changes what the test asserted. No test was skipped, removed or loosened.

`tests/e2e/settings-shell.spec.ts`
- "the header is one row…": the row is now back, page select, search. It asserts the select sits between the two buttons, names the page, and that the header is at most 64 px tall (it was allowed 120).
- "the select opens another page…": the hidden title now reads the page ("Locations"), not the area.
- "an area with one page has no select" became "…has the same select, as one entry". The old assertion is the opposite of "the same header on every page".
- "two navigation layers…": asserted that only the open area lists its pages. It now asserts four page lists, that opening Team leaves Organization's pages listed, and that exactly one row is current.
- Three lookups of "the page list" now name the area, because there is more than one list.

`tests/e2e/settings-quick-fixes.spec.ts` and `tests/e2e/settings-venue.spec.ts`
- Search is opened from `settings-search-button`, since the Overview has no search box of its own. Focus returning to it is still asserted.
- Page lists in the rail and options in the select are read for a named area.

`shell/__tests__/SettingsShell.save-rule.test.tsx`
- "only the open area is expanded" became "every area with several pages lists them", plus a new test that the Overview is drawn in the same shell with the same rail rows.

`home/__tests__/SettingsHome.test.tsx`
- The home no longer draws a title, a search box or tiles, so those assertions became their opposite (none of them is drawn here). The area links are asserted on the phone list. Role redirects, the attention list and the status lines are asserted as before.

### New: `tests/e2e/settings-one-navigation.spec.ts` (11 tests)

Desktop:
- Settings opens in the shell on Overview: one title, one navigation landmark, search in the rail, Overview first and current, every area and page listed, no tiles.
- The rail is identical — each row's text, address, position and size — on the Overview and on one page of each of the six areas.
- From the Overview to Team, to Single sign-on and back: the shell, rail, search and content are the same DOM elements throughout, and the rail and title position do not change.
- A status row on the Overview opens its page in the same shell.
- A location admin gets only their rows, the same on the Overview and on a page.
- An Editor is still sent to My account and is shown no menu.
- `/settings/overview` lands on the Overview.

Phone (iPhone 15 profile):
- The header row — which controls, where, and every entry of the select — is identical on the Overview and on one page of each area.
- The select moves from the Overview to a page, and to a page of another area directly; Back returns to the Overview; Back on the Overview goes to the Dashboard.
- The Overview's first control is on the first screen; its list has every area and page at 44 px or more; a row opens its page under the same header.
- A location admin's select offers only their pages.

## Gates

Run after the merge with `origin/master` unless noted.

| Gate | Result |
|---|---|
| `npx tsc --noEmit -p apps/web` | clean |
| jest, `src/components/settings` and `src/app/[schoolId]/settings` | 42 suites, 450 tests passed |
| e2e, Chromium: the six `settings-*` specs, `corporate-emergency-settings`, `e2e-origin-contract` | 144 of 144 passed, before the merge and again after it |
| e2e, WebKit: the same | 144 of 144 before the merge. After it: 140 passed and 4 failed in the full run; those two specs rerun alone passed 31 of 31 (see below) |
| `check-i18n-parity.cjs` | OK, 8,701 keys |
| `pnpm mobile-perf-guard` | clean |
| `check-inset-serialization.cjs` | clean, 0 confirmed |
| `scripts/check-rulebook.cjs` | PASS |
| `check-pill-rules.cjs` | 54 in 30 files, none above baseline |
| `check-font-ceilings.cjs` | OK |
| `pnpm --filter web build` then `check-bundle-budget.cjs` | built; 2,183 chunks, total 20.27 MB, largest 0.83 MB, 203 KB gzipped; within the ceiling |

Two things about running the e2e here:

- `next dev` was started without the `dev` script, so `node scripts/emit-locale-catalogs.cjs` has to be run by hand first. Without it the es and zh runs of `settings-audit` fail on a 404 for the catalog. That is the environment, not this change.
- The sandbox was short of memory while other agents ran. One Chromium run lost five tests to "Page crashed" and one lost the dev server.
- The WebKit run after the merge failed four tests, each waiting 5 s for an element that had not drawn yet: `settings-emergency` "capability off…", and `settings-quick-fixes` "the controls a finger has to hit…", "an old USB settings address…" and "invoices and API keys keep their tables". None of them is about the menu. `settings-emergency.spec.ts` and `settings-quick-fixes.spec.ts` run again with one worker passed 31 of 31. So there is no single WebKit run after the merge in which all 144 passed; that is listed under Unverified.

First control on a phone, Chromium at the iPhone 15 profile (659 px visible), from `settings-audit`, en / es / zh:

| Page | px |
|---|---|
| Overview | 290 / 290 / 272 |
| Logo & colors | 168 / 168 / 149 |
| Profile | 287 / 304 / 287 |
| Locations | 149 / 149 / 184 |
| Screens | 224 / 260 / 224 |
| Privacy | 168 / 187 / 168 |
| People | 203 / 203 / 184 |
| Single sign-on | 308 / 308 / 275 |
| Connections | 227 / 227 / 227 |
| AI | 149 / 149 / 363 |
| Point of sale | 289 / 305 / 289 |
| Live video | 149 / 149 / 149 |
| Staff sync | 267 / 267 / 267 |
| Billing | 357 / 357 / 321 |
| VenueOS support | 280 / 280 / 261 |
| API keys & webhooks | 241 / 241 / 222 |

The Overview's number is its first "fix" button when two attention lines are showing. Emergency is measured by that spec but not printed; `settings-shell.spec.ts` asserts its first control is on the first screen, and it passes.

## Screenshots

WebKit, persona `k12-org`, in the worktree under `tmp/settings-nav/` (ignored by git; copy them out if they are wanted):

- `tmp/settings-nav/before/` and `tmp/settings-nav/after/`, twelve files each
- `desktop-*.png` at 1440 × 900 and `phone-*.png` at the iPhone 15 profile, for: `home`, `organization-branding`, `emergency`, `team-people`, `connections`, `billing`

Before, desktop home: no rail; big title, wide search, attention, six tiles. Before, desktop page: rail with one area open.
After, desktop home and every page: the same rail in the same place, with Overview or the open page highlighted.
Before, phone home: title, search box, attention, tiles, no header row. Before, phone page: back, "Organization", search, and a select under it.
After, phone home and every page: back, select, search in one row.

## Unverified

- Nothing was checked on a real iPhone, in real Safari, or with real data. All API calls were mocked.
- With a real mouse the rail rows are 36 and 30 px. Playwright's desktop WebKit reports a coarse pointer, so the screenshots show the 44 px rows and a rail that runs past a 900 px window and scrolls. By arithmetic the mouse-size rail for an organization admin of a school district (the longest list, 21 rows) is about 760 px and fits a 900 px window. Nobody has looked at it with a mouse.
- The native select with groups was driven by Playwright (`selectOption`), not opened by hand on iOS.
- The es and zh wording of the three new strings is mine and has not been read by a native speaker.
- The bundle total on master was not measured in this session, so the change in bytes is not known; only that the build is under the ceiling.
- No single WebKit run after the merge passed all 144 (140, then the four failures passed on a rerun of their two specs). The merge brought no change to any Settings file.
- CI has not run on this branch.
- The always-listed rail reverses owner decision 5b of 2026-12-04, on the strength of this request's wording. The owner has not seen it.
