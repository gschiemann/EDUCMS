# Page links inside Directory search and Floor map (2026-12-11)

Branch `claude/touch-page-links`, cut from `origin/master` 3dd366d22. Web and API, no schema, no
migration, no environment variable, no CI file, nothing on the emergency path. Written by Claude
Opus 5.5 in Claude Code.

## Situation

Directory search (`TOUCH_POINT` variant `directory-search`, `entries[i].goToPage`) and Floor map
(`wayfinding-floor-map`, `pins[i].goToPage`) keep a page id inside the widget config. The builder
helper (`template-builder/pages.ts`) and the API helper (`apps/api/src/templates/scene-links.ts`)
knew only Button list rows and an older Button's own action. So deleting a page left entries and pins
pointing at it, and a copy of the board kept the source board's page ids.

## What changed

- **Builder** (`pages.ts`). `configPageLinks` lists entries (named by `name`) and pins (named by
  `label`), so the delete dialog names them, `zonesAfterPageDelete` / `removePage` clear them, and
  Review's "pages no button opens" counts them. `configWithoutPageLinks` now runs on one retarget
  routine shared with two new helpers: `configWithPageLinksRemapped(cfg, ids)` and
  `touchActionRemapped(action, ids)`.
- **Save as copy** (`BuilderShell.tsx` `handleSaveAs`). It sent `defaultConfig` and `touchAction`
  with the SOURCE page ids. It now passes both through the helpers above: every page link (the zone's
  own Go to page, Button list rows, an older Button's action, entries, pins) points at the copy's
  page, and one whose page the copy did not get is cleared. The first `POST /templates` sends the
  configs with page links cleared, so a failed follow-up zones PUT cannot leave the copy linked to
  the source board.
- **Save as copy lost the start page.** Its comment said `POST /templates` makes a default "Main"
  page; it makes none. The source's start page was mapped to a placeholder that was never resolved,
  so a Home/Menu/Map kiosk copied as Menu and Map, no start page, Home's widgets shared, and every
  link to Home erased. It now creates every source page in strip order and marks the copy of the
  source's start page as the start page (`PUT …/scenes/:id { isDefault: true }`). If the copy
  already has a default page, the source's start page maps to it.
- **Back and padded ids.** Both helpers (web and API) leave the Back target `__previous__`
  (`PREVIOUS_PAGE`, `app/player/touchPageHistory.ts`) untouched on delete and on copy, and compare
  page ids trimmed, as the widgets read them.
- **API** (`scene-links.ts`). `clearSceneLinksInConfig` covers entries and pins; new
  `remapSceneLinksInConfig` / `remapSceneLinksInStoredConfig` (a link the map does not name is
  cleared). `deleteScene` now reads `TOUCH_POINT` zones too (it read only `TOUCH_MENU` /
  `TOUCH_BUTTON`).
- **API copy paths** (`templates.controller.ts`). No API path remapped page ids on a copy; these are
  the paths that copy a board:
  - `POST :id/duplicate` copies no pages and no zone tap action, so in-widget page links are cleared
    (they could only point at the source board).
  - `GET :id/export` writes in-widget page links as page NAMES (as it already does for a zone's
    page); a link to a page the board does not have is left out.
  - `POST import` chooses the new pages' ids (`randomUUID`) BEFORE anything is written, points the
    in-widget links at them in memory, then creates the template and zones with the final ids and
    the pages with those ids. No write ever holds a page name where an id belongs, there is no
    follow-up config write, and the response carries the ids. An older file that carries ids has
    those links cleared. The audit row gains `pageLinksRestored` (pointed at a new page) and
    `pageLinksCleared` (removed), counted per link.
    Not one transaction: `create()` is the shared create path and writes the template and zones
    itself; the pages follow. Between the two writes the links name page ids that do not exist
    yet; if a page write fails the import fails as before, with those links dangling.
  - `from-preset`: no preset carries a page link (grep of `apps/api/src/templates/*presets*.ts` for
    `goToPage` / `goto-scene`: none), so it is unchanged.
- **Touch on when these widgets are added.** No change was needed: the four widgets are
  `TOUCH_POINT` palette tiles ("Touch & Engage" → `TOUCH_POINT` in `variants-register.ts`), and
  `addZone` / `setZoneWidget` already turn touch on for any `TOUCH_` type. New tests pin it for all
  four variants on both paths (drop and fill the blank placeholder); they passed before the fix.

## Evidence

- Red first: `apps/web/src/components/template-builder/__tests__/touch-page-links.test.ts` (8 of 16
  failed before the fix; the 8 touch-on cases passed on master) and
  `apps/api/src/templates/scene-links-copy.spec.ts` plus one new case in
  `scene-delete-with-zones.spec.ts` (7 of 14 failed before the fix). All green after.
- Second round, red first: `__tests__/save-as-copy-pages.test.tsx` renders `BuilderShell` and runs
  Save as copy (Ctrl+Shift+S) against a mocked API whose new template has no pages (3 of 3 failed:
  Home never created, links to Home erased, source ids in the first POST); two new cases in
  `touch-page-links.test.ts` (Back sentinel, padded id) failed; in the API spec 6 of 9 failed
  (cleared count, Back sentinel, padded id, import response and audit counts). All green after.
- Web jest `src/components/template-builder` + `src/components/widgets/v2`: 101 suites, 947 tests
  pass. API jest `src/templates` + `src/tenant-isolation`: 51 suites, 1223 tests pass.
- `tsc --noEmit -p apps/web` clean; `tsc --noEmit -p apps/api/tsconfig.build.json` clean.
- `check-tenant-isolation.cjs` OK (0 unscoped, no stale entries); `check-inset-serialization.cjs`
  0 landmines; `check-i18n-parity.cjs` OK (no strings added); `scripts/check-rulebook.cjs` PASS.

## Not done / unverified

- `rowLinksCleared` in the page-delete audit row now counts links, not rows (a row whose own action
  and "Opens page" both pointed at the deleted page counts 2). No existing test depended on the old
  count.
- A Contributor cannot create pages (`POST :id/scenes` is admin-only), so their Save as copy of a
  multi-page board still gets no pages and its links are cleared. Unchanged.
- Not run in a browser or on a screen. Save as copy and import are proven by unit tests on the
  helpers and the controller methods with the database doubled, not end to end.
- `POST :id/duplicate` (the templates list "Duplicate", and "Use this template" on a touch kiosk)
  still drops every page, every zone's page and every zone tap action: a multi-page board duplicates
  as a flat one. This change only stops its in-widget links from pointing at the source board.
  Copying the pages there is a separate change.
- Import still drops every zone's own tap action (the shared create path does not write
  `touchAction`), and the export writes it with page ids. Unchanged here.
- Turning touch OFF by hand on a board that holds a Language picker or Accessibility tray still
  leaves the visitor's choice without the idle reset. Not changed.
