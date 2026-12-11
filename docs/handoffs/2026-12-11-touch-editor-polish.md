# Touch templates: editor polish (2026-12-11)

Branch `claude/touch-editor-polish`, cut from `origin/master` be4f5a10e. It finishes the small items
that `2026-12-02-touch-from-scratch.md` listed as not done. Written by Claude Opus 5.5 in Claude Code.

Scope: the web builder, the create-template flow, the screens page and the playlist "Add screens"
dialog. Not touched: the API, the schema, migrations, environment variables, CI and the emergency path.
No new periodic network call. Locally committed only, not pushed.

## What changed, one commit each

| Commit | Change |
|---|---|
| 3489655e4 | Picking the Touch Kiosks category (`KIOSK`) switches touch on. Picking another category leaves the switch as it was (`touchAfterCategoryPick`). "Start from blank" and "Describe it" now sit above the gallery, so they are visible without scrolling at 900 px tall. |
| 643e0d778 | A new Button is named after its label ("Lunch"), or "Button" if it has no label. While the name is still automatic (the label, the type word, or an old "Button N"), editing the label renames it. Once the user types a name, it stays (`zone-naming.ts`). |
| f685bd5d8 | Opening a blank touch board is not an unsaved edit. The placeholder is moved onto the new Home page with `adoptZonesIntoPage`, which adds no history entry and leaves `isDirty` alone, so the first Ctrl+Z no longer un-assigns it. The page assignment is saved with the user's first real save. |
| 5bd6ffe76 | `largestFreeRect` / `placeInFreeSpace` (`free-space.ts`). `addZone` with no drop point centres the new widget in the largest free rectangle on the current page that fits it, and falls back to the old offset when nothing fits. |
| adfb88f76, 3e9479723, b8e294f3b | The bottom bar stays on one row at 1440 × 900. With a widget selected, zoom/grid/snap/guides sit behind one "View and zoom" button. With a widget selected the bar also uses 2 px gaps and drops the dividers around View, and the font picker is a fixed 112 px. "Add an image" stays on the bar. While one text field is being styled (a Button label, a board field), rotation and the duplicate, layer, lock and delete actions sit behind a "More" button ("Rotate, order and delete"). Escape closes both popovers. |
| 3305dd90e | A permanent "Put on a screen" button in the toolbar. When there are unsaved changes, its title says it saves first. Next to Save, a "Live on N screens" chip. N comes from the usage summary (`useTemplateUsageSummary` → `deriveTemplateUsage`) and the chip shows only when the usage is proven live (never a guessed zero), rather than `_count.playlists`. |
| fff545e68 | Room finder "Map zone id" and wayfinding "Room id" are now a pick-list of the board's widgets by name, labelled "Shows this widget when tapped". An id that no longer exists stays visible as missing. The help text is in plain words. Properties shows a hint for arrow-key moves (desktop only). |
| 8d8181bd9 | "Pair a screen" in the playlist "Add screens" dialog opens `/<school>/screens?pair=1&returnTo=…`. Once the screen is paired, the user is taken back to the playlist with `?addScreens=1` to finish the assignment. A banner on the screens page says so. `returnTo` must be a same-school path (`safeReturnTo`). |

Every new string is in en, es and zh.

## Tests

- New unit tests:
  - create-flow-touch
  - zone-naming
  - blank-touch-opens-clean
  - free-space
  - toolbar-put-on-screen-live
  - reveal-targets
  - reveal-and-arrow-hint
  - pair-return
  - the "pair, then come back" describe in ScreensPageSwitch
- Red→green was checked by reverting the source for the category switch, naming, blank-board, free-space, reveal and pair-return items.
- Existing tests that changed, and why:
  - `touch-from-scratch.test.ts`: the expected default name is now "Button", not "Button 1" (the intended change).
  - `e3-put-on-screen.test.tsx`: the dirty-state test now expects exactly one permanent Put on a screen button carrying the saves-first title, and "Unsaved". Same intent, stricter.
  - `PlaylistDialogs.test.tsx`: the no-screens link now asserts `/lincoln/screens`, `pair=1` and `returnTo`.
  - Seven builder tests that mock `@/hooks/use-api` gained `useTemplateUsageSummary`.
- E2E: `tests/e2e/touch-template-from-scratch.spec.ts` gained a 1440 × 900 test. It measures the rows of `[data-builder-bottom-bar]` in the browser with a Text box selected and with a Button label selected, then opens and Escape-closes both popovers. Before b8e294f3b this test failed: both cases wrapped to two rows, and the earlier estimate that it fitted was wrong.
- E2E results: the whole spec (24 tests) passes in Chromium and in WebKit against `next dev` (`playwright.sandbox.config.ts`).
- Running the e2e locally needs two things:
  - The dev server needs `NEXT_PUBLIC_API_URL=http://api.invalid/api/v1`, or every page shows "Can't reach the server".
  - In this sandbox, Chromium had to be pointed at the installed headless shell (revision 1243). Playwright 1.59.1 expects 1217. WebKit 2272 matched.
- Gates:
  - web `tsc --noEmit` clean
  - `jest src/components/template-builder`: 870/870
  - screens, playlists and pair-return: 1698/1698
  - i18n parity OK (8534 keys)
  - inset-serialization clean
  - mobile-perf-guard clean
  - check-rulebook PASS

## Not done

- Back on a touch board goes to the start page, not the previous page.
- No "Are you still there?" notice before the idle return (optional).
- Thumbnails outside the gallery (`PlaylistPreviewThumb`, the screens page's `ExpectedThumb`) still stack every page. The fix is in the 2026-12-02 handoff (select `scenes` and zone `sceneId` in those includes; that is an API change).
- The ten "Touch & interactive" picture widgets (`TouchEngageWidgets.tsx`) are still pictures — the
  largest gap, out of this branch's scope (see the 2026-12-02 handoff).

## Unverified

- Not on master; CI has not run.
- The 1440 px bar was measured only for a Text box and a Button label. Other widgets, such as tickers with their many options or the countdown, can still wrap.
- The "Live on N screens" chip and the pair-and-return round trip are covered by unit tests only, not on a real screen.

## Rollback

Revert the commits. There is no stored data change. The only thing saved differently is when a blank board's placeholder page assignment is saved: with the first save, not on open.

## Independent review (same day)

- 16fead86c — `?pair=1` opened the pair dialog for any role; a CONTRIBUTOR got a dialog the API answers
  with 403. It now opens only under the page's own pair gate (admin roles, not company view), and other
  roles see a banner that says an admin pairs screens, with the way back. Red→green in ScreensPageSwitch.
- 2d5b3562c — the "Live on N screens" tooltip said the screens are showing the template; the count is
  schedule eligibility (the gallery's "Active"), so it now says their schedule plays it now.
- Left as is, noted: a blank board opened and left without saving keeps its Home page on the server but
  the placeholder's page assignment is not saved, so on reopen the placeholder is shared across pages.
  The "Start another way" label in the create flow is English-only, like the rest of that file.
