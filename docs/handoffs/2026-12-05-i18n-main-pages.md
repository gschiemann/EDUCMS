# Spanish and Chinese on the most-used pages

**Status.** Branch `claude/i18n-main-pages`, cut from `origin/master` `3448fcdf1`. Local commits only: not pushed, no pull request. Model: Claude Opus 5.5 (Claude Code). Nothing here touches the emergency path, auth, billing or the schema.

**Why.** The en / es / zh catalogs were in perfect parity, but text written straight into JSX never reaches a catalog, so `check-i18n-parity.cjs` stayed green while a Spanish or Chinese operator read the words that say whether a screen works ("Offline", "Content behind", "Can’t confirm picture yet", "Troubleshoot") in English, next to translated chrome. The first-run starter-board card was English from end to end.

## What moved into the catalogs

| Page group | Files | New keys (each in en, es, zh) |
|---|---|---|
| Screens list and status words | `components/screens/v3/statusCopy.ts` (new), `screenOps.ts`, `ScreenOperationsV3.tsx`, `components/screens/ScreenMap.tsx`, `app/[schoolId]/screens/page.tsx` | 118 (`screens.status.*`, `screens.action.*`, `screens.filter.*`, `screens.facts.*`, `screensOps.*`, `fleetMap.*`) |
| Home dashboard and the first-run card | `app/[schoolId]/dashboard/page.tsx`, `components/dashboard/StarterBoardCard.tsx` | 30 (`dashboard.*`, `dashboard.starterBoard.*`) |
| Templates and the media library | `app/[schoolId]/templates/page.tsx` (gallery, empty and error states, preview modal, AI dialog header), `app/[schoolId]/assets/page.tsx` | 93 (`templatesPage.*`, `aiBoards.dialog.*`, `assetsLib.*`) |
| The rest | `app/pair/page.tsx`, `app/not-found.tsx` + `components/layout/NotFoundCopy.tsx` (new), `app/[schoolId]/sports/page.tsx` (Game Day list) | 41 (`pairPhone.*`, `notFound.*`, `sportsHub.*`) |

Total: 282 new keys per locale; the catalogs went from 7,950 to 8,232 keys and `check-i18n-parity.cjs` passes.

How the pure status code is translated: `deriveScreenStatus` has no `t`, so every descriptor now carries a catalogue reference (`messages.label / evidence / detail`) beside its English, the pattern the download states already used. Ages inside sentences ("last answered 3 hours ago") are a select on `unit` with a plural on `count` (`ageParts` in `statusCopy.ts`), so Spanish and Chinese pluralise correctly. Row action verbs and filter chips stay English enums in code and map to keys (`ACTION_KEYS`, `FILTER_KEYS`) at render.

Dates on the dashboard and in the media library now follow the UI language (`useLocale` → `LOCALE_HTML_LANG`) instead of a hard-coded `en-US` or the browser's language; the folder cards' "Updated 2 days ago" uses `Intl.RelativeTimeFormat` (English minutes now read "5 minutes ago" where they read "5 min ago").

Customer-owned values are not translated: screen, group, template, playlist, folder, file and team names, and the seeded starter playlist name.

## Tests

- `test-mocks/next-intl.tsx` gained `__setTestLocale(locale, messages)` so a suite can render under the real es catalog (English stays the default; every new suite puts it back in `afterAll`).
- Render tests that fail if a known English string appears under es: `ScreenOperationsV3.test.tsx` ("under the es catalogue"), `StarterBoardCard.test.tsx`, `templates/__tests__/gallery-states-calm-v1.test.tsx`, `assets/__tests__/media-library-v1.test.tsx`, `app/pair/__tests__/pair-page-i18n.test.tsx` (new).
- `screens/v3/__tests__/statusCopy.test.ts` (new): for 17 status scenarios the descriptor's English equals what the catalogue renders (label, evidence, detail), and es / zh hold a different, non-empty string for each key.
- One assertion adapted: `StarterBoardCard.test.tsx` "names the board + playlist" now matches the names inside the one catalogue sentence, because the test stand-in for next-intl renders rich text flat.

## Left in English, and why

- **/panic and the emergency path**: not touched, by instruction. Gaps there were not surveyed in this batch.
- **The dashboard page has no render test under es**: it pulls a dozen data hooks and there is no existing suite to extend. Its strings are covered by the catalog parity check only.
- **Screens drawer technical facts**: the labels are translated (`screens.facts.*`), but most VALUES are still built in English inside `deriveDeviceFacts` ("· portrait", "5m ago", the `en-US` "Paired" date, the crash text). Next in line on the Screens page.
- **Map pins and pin popups** (`ScreenMap.tsx` `buildIcon` / `buildPopupHtml` / location-disc aria label, "Emergency media cached" / "No emergency cache yet") are HTML strings built outside React; they need the labels passed in. The React parts of the map (stat tiles, legend, search, locations rail) are translated.
- **Templates page**: the rest of the AI dialog (intake form, pick grid, tweak / translate menus, errors), the legacy inline builder, `AdaptForLedModal`, `WidgetConfig`, the full-screen candidate preview.
- **Concierge and the other AI components** (`SignageConcierge.tsx`, `AiGenerateButton.tsx`, `ChatToEditBox.tsx`, `TranslateBoardButton.tsx`): only the AI dialog's title and subtitles moved. The English wording of the form subtitle ("Claude drafts it for you") was kept as it is and translated faithfully; whether it should name a model at all is for the owner.
- **Sports**: the New-game dialog (sport picker, team fields, layout pickers) is English; the Game Day list, empty state and card are translated.
- **Media library**: the short type badges on cards and rows (`typeBadge`) and anything in the upload panel not already in the catalog were not surveyed.
- **The 404 page title** (`metadata.title`) stays English: it is a server export and the locale is resolved on the client.
- **Help articles** (`apps/web/src/content/help`): most still have no es / zh file.
- **A source-level guard** that flags JSX text literals under `src/app/[schoolId]` and `components/dashboard|screens` does not exist yet; the parity check compares catalogs only. Worth adding as a ratchet with a baseline.

## Checks run

Run locally on the final tree. No `next build`, by design; CI and the deploy are **unverified**.

- `npx tsc --noEmit -p apps/web/tsconfig.json`: clean (after building `@cms/api-types` and `@cms/scoreboard-cts`, whose `dist/` is gitignored and was removed again).
- jest, `apps/web`: `src/components/screens` (50 suites), `src/components/dashboard`, `src/app/[schoolId]/templates/__tests__`, `src/app/[schoolId]/assets/__tests__`, `src/app/[schoolId]/sports`, `src/app/[schoolId]/dashboard`, `src/app/pair`, `src/components/layout`, `src/i18n`: all pass.
- `node apps/web/tools/check-i18n-parity.cjs`: OK, 8,232 keys.
- `node apps/web/tools/check-mobile-perf.cjs`: OK.
- `node scripts/check-rulebook.cjs`: PASS.

Commits, one per page group: screens, dashboard, templates + media library, the rest, then this file.
