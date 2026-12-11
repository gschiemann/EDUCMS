# Four touch widgets that work on the glass (2026-12-11)

Branch `claude/touch-widgets-directory`, cut from `origin/master` be4f5a10e. Web only: no API, no
schema, no migration, no environment variable, no CI file, nothing on the emergency path or the alert
UI. No new periodic network call (the Language picker can fetch one locale catalog on a tap; the
catalog fetch already existed and is cached). Written by Claude Opus 5.5 in Claude Code.

## Situation

`docs/handoffs/2026-12-02-touch-from-scratch.md`, "Not fixed (with designs)", T04: the ten Touch &
interactive widgets in `apps/web/src/components/widgets/v2/TouchEngageWidgets.tsx` were pictures (no
state, no taps, no editor). This branch makes four of them work, following the design written there:
Directory search, Language picker, Accessibility tray, Floor map. The other six (photo booth, visitor
sign-in, smileys, trivia, spin wheel, donation thermometer) are unchanged and still pictures.

## What changed

Each widget is its own file next to `TouchEngageWidgets.tsx`; `TouchEngageWidgets.tsx` now re-exports
them under the names the registry has always imported, so `registry.ts` changed only in four
descriptions and the floor map's seed (no fake floors). The palette ids (`directory-search`,
`language-picker`, `accessibility-tray`, `wayfinding-floor-map`, all `TOUCH_POINT` variants) are
unchanged, so saved boards keep rendering through the same path.

- **Directory search** (`v2/DirectorySearchTouchWidget.tsx`). Entries edited in Properties: name,
  department, room or place, "Opens page", directions. Department buttons are the distinct departments
  plus "All" (tap again to clear). The search box opens the shared on-screen keyboard and filters by
  name. A row with a page sends the same `edu:touch-scene-change` + `edu:touch-action` a Button's Go to
  page sends (`v2/touch-go-to-page.ts`); a row without one shows a directions panel with Close. Older
  saved rows (`title`, `where`) read as department and room. With no entries the builder shows sample
  rows marked as samples; a real screen shows none (render-surface contract).
- **Language picker** (`v2/LanguagePickerTouchWidget.tsx`). Offers only the languages the app can
  switch to (en, es, zh; the editor ticks which). A tap on a screen calls the new
  `setVisitorLocale` in `i18n/I18nProvider.tsx`: switches in place, does NOT write the locale cookie,
  and goes back to the screen's own language on the board reset (below). What switches: every string
  that comes from the app catalogs (these four widgets, the player's own words). Text an operator typed
  into a Text widget has one language and does not change. In the builder and preview a tap marks the
  picker only, so the dashboard's language never changes.
- **Accessibility tray** (`v2/AccessibilityTrayTouchWidget.tsx`, `v2/touch-board-prefs.ts`). Larger
  text and high contrast (the editor ticks which to offer). On a screen they apply to the whole board
  through two `<html>` attributes and one module-owned stylesheet: `zoom: 1.25` on each
  `[data-zone-id]` zone's content, `filter: contrast(1.5)` on each zone. They outlive the tray leaving
  the page (the visitor moved to another page of the board) and switch off on the board reset. In the
  builder and preview a tap shows in the tray only.
- **Floor map** (`v2/FloorMapTouchWidget.tsx`). Map image picked from Assets; pins edited in Properties
  (label, across %, down %, "Opens page"). A pin with a page opens it; otherwise a tap shows its label.
  No image: the builder says "Pick a map image in Properties"; a screen shows no invented plan.
- **Board reset** (`lib/touch-board-reset.ts`, two calls in `app/player/page.tsx`). One window event,
  `edu:touch-board-reset`, sent when the touch idle timer returns the board to its start page, and when
  the touch board the screen shows changes or goes away (another item, an alert's playlist, touch off).
  Widget-local state (search, department, selected pin, open directions) needs nothing: the player
  already remounts every zone on the idle return.
- **On-screen keyboard** moved, with `TouchPressable`, from `WidgetRenderer.tsx` to
  `widgets/OnScreenKeyboard.tsx` so a v2 widget can open it without a static edge from the variant
  catalog back into the renderer (the P1-1 rule). Its Tailwind flex `gap-2` became 8 px margins (same
  look; Chromium 83 has no flex gap). The On-screen Keyboard and Room Finder widgets use it unchanged.
- **Properties** (`template-builder/TouchDirectoryEditors.tsx`, one branch at the top of PropertiesPanel's
  `TOUCH_POINT` case). Plain labels in en / es / zh (`touchWidgets.*` in the three catalogs). The
  panel's list and asset controls are passed in (the DirectoryBoardEditor pattern), so no import cycle.
  "Opens page" names a deleted page as "A page that was deleted".

## Evidence

- Red by construction, green after: the new tests assert test ids, taps and events that do not exist
  on master (the master widgets render no buttons and no rows).
- `apps/web/src/app/player/__tests__/touch-directory-search.test.tsx`: renders through the player's
  own zone renderer (`rendererBundle`, surface "player", `TOUCH_POINT` + `directory-search`), taps the
  Science chip, opens the keyboard, types A N, sees one row, taps it and gets
  `edu:touch-scene-change` with the row's page; a page-less row shows its directions and Close works;
  a screen with no entries shows no names.
- State-logic tests: `v2/__tests__/directory-search-touch.test.ts`, `floor-map-touch.test.ts`,
  `accessibility-tray-touch.test.tsx` (applies on a screen, survives unmount, reset clears, builder
  never touches `<html>`), `language-picker-touch.test.tsx` (real `I18nProvider`: a tap switches to es
  without writing the cookie, the reset brings en back; builder tap changes nothing).
- `template-builder/__tests__/touch-directory-editors.test.tsx`: each control writes the field the widget
  reads; labels are the plain English ones.
- Gates: web `tsc --noEmit` clean; `check-i18n-parity` OK (8567 keys); `check-inset-serialization`
  0 landmines; `check-taurus-safety` within baseline; `check-scene-css` clean; `check-request-budget`
  OK; `pnpm mobile-perf-guard` clean; `scripts/check-rulebook.cjs` PASS. ESLint error counts of
  `page.tsx`, `PropertiesPanel.tsx`, `WidgetRenderer.tsx` are unchanged from master; the new files are
  clean (the one remaining I18nProvider error, `setTimeZone` in an effect, is on master).

## Risk

- `I18nProvider.tsx` is used by every page. The change is additive: a new context function
  (`setVisitorLocale`, default no-op) and a listener for the board-reset event that does nothing unless
  a visitor locale is in effect. `setLocale` now also forgets a visitor choice.
- `page.tsx` (player): two calls that dispatch a window event; nothing else listens to it yet except
  the I18nProvider and the accessibility store.
- Larger text uses CSS `zoom`. Widgets that size their text from their own measured box (most v2
  widgets) measure the zoomed box and keep fitting it, so their text does not grow; text set in px
  (Text widgets, buttons) grows 25 %. Not checked on glass.
- Existing boards: a saved Floor map with no image now shows the map area empty on a screen (it used
  to show an invented hospital plan); a saved Directory search with no entries shows no rows on a
  screen (it used to show three invented doctors). Both are the honest-render contract.

## Rollback

Revert the branch's commits. Nothing is stored differently: the new config fields (`entries` rows with
`department` / `room` / `goToPage` / `directions`, `offer`, `controls`, `mapImageUrl`, `pins`) are
ignored by the old pictures.

## Unverified

- Not on `master`, CI not run, not deployed: **unverified** by the rulebook's definition.
- No Playwright run (jest + tsc only, by instruction); the existing touch e2e spec was not run. Nothing
  it covers (Button, Button list, pages, preview) changed, except that `TouchPressable` moved file.
- No WebKit, no Chromium-83 (Taurus), no real touch panel: the zoom and contrast look, the keyboard
  inside a small zone, and the Language picker's catalog fetch on a kiosk are unproven on glass.

## Left (named so nobody assumes them done)

- Page links inside these widgets (`entries[].goToPage`, `pins[].goToPage`) are not yet known to
  `configPageLinks` / `configWithoutPageLinks` (`template-builder/pages.ts`) or its API twin
  (`apps/api/src/templates/scene-links.ts`), so deleting a page does not clear them and Review does not
  flag them. The editor names a deleted page. Fix: add `entries` and `pins` next to `buttons` in both.
- The other six Touch & interactive widgets are still pictures (design in the 2026-12-02 handoff).
- The old picture implementations' sample languages beyond en/es/zh (fr, de, ar, vi, ko, ja) are not
  offered: the app has no catalogs for them.
