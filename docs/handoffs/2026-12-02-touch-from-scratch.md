# A basic user builds a touch template from scratch (2026-12-02)

Branch `claude/touch-from-scratch`, cut from `origin/master` 8bfc3ff6f. Web builder, the gallery, the
playlist "Add screens" dialog, two touch widgets the player draws, and one API route (page delete).
No schema change, no migration, no environment variable, no new periodic call. Nothing on the emergency
path or the alert UI changed (one shared component, the colour picker, is used by the broadcast composer;
see Risk). Written by Claude Opus 5.5 in Claude Code. An earlier session on the same branch stopped
before committing; this one reviewed its uncommitted work, corrected five things in it (listed under
Review) and finished it. A verifier then refuted the first commit (the canvas scale drew stage-based
boards a second time smaller); repair round 1, which fixes that, is under Review and Evidence.

## Situation

The owner's words: "building a touch template from scratch and that it's easy, it works, and any basic
user could do it." A walkthrough the same day (real API, local database, WebKit and Chromium) found that
a first-time user could not get there without tricks. Once a template reached a screen it worked (taps,
idle return, live update). Everything before the screen was the problem: no way to test taps, a
"Touch Button" tile that made an invisible box, text drawn four times too big in the editor, touch mode
and pages hidden, and a set of traps (a colour picker that saved nothing, "Discard" deleting the
template, page delete piling widgets onto Home, a false "tab crashed" banner).

## The journey, before and after

| Step | Before (origin/master) | After |
|---|---|---|
| New template | No question about touch. | "Will people touch this screen?" No / Yes, a touch screen. Yes opens the board as a touch template. |
| First open | "1 zone · v2 builder", no pages, touch switch at the bottom of Properties. | "Touch screen: On" switch in the top bar; the strip shows one page, **Home**, starred as the start page; the hint says "This is Home, the page your screen starts on". |
| First button | "Touch Button" tile → an empty, label-less, transparent box named `TOUCH_BUTTON 3`. Filling the blank board's placeholder made a full-screen button. | "Button" leads the palette on a touch template: a filled, labelled 40 % × 10 % button named "Button 1", with "Button label" and "When tapped" in Properties. |
| Text size | 48 px title drawn at 48 CSS px inside a ~250 px canvas (4× too big). | The canvas is a scale model: 48 px on a 1080-wide template is 48/1080 of the canvas width; the size box still says 48. |
| Pages | First page "Page 1", no start page; its hint pointed at itself. | Home exists; "+ New page…" under When tapped creates and links a page; Home / Back / Close tiles land already linked to the start page and show "→ Home". |
| Idle return | 60 s, no control. | "Go back to the first page after this many seconds without a touch" (5–600). |
| Preview | Every page drawn on top of the others; taps did nothing. Gallery card and gallery preview the same pile. | One page at a time, starting on Home; taps follow Go to page; "Back to start"; the page name is shown. Card and gallery preview show the start page. Preview also draws the operator's text styles (a 72 px label is 72 px). |
| Colour | Picker showed blue ticked for an unset colour; "blue, Done" saved nothing. | Nothing ticked for an unset colour; picking the starting blue applies it. |
| Discard | Red "Discard" permanently deleted the template (even one on a screen). | "Discard changes" goes back to the last save; disabled when nothing is unsaved; never deletes. |
| Delete a page | Its widgets moved onto Home; buttons that opened it silently did nothing; Review said "No layout issues". | Its widgets are deleted with it; the dialog says how many and names the buttons that will stop working; the links are cleared; Review flags "Button does nothing", "Opens a page that is gone", "No button opens: <page>". |
| Save, close, reopen | A "you have unsaved changes… tab closed or crashed" banner over a fully saved template. | No banner after a save, nor after a deliberate Leave. |
| Put on a screen, no screens | "This playlist already plays on every screen you have." | "You have no screens yet" with a "Pair a screen" link. |
| On the screen | Worked. | Still works: tap through every page, idle returns Home at the time set in the builder (proved at 5 s). |

## What changed, per finding

- **T01 Preview / thumbnails.** `TemplatePreviewModal.tsx` takes the pages and draws one at a time
  through `zonesForPage` (`pages.ts`), the player's own filter; a zone whose tap is Go to page opens that
  page; a Button list row is heard through the event the player already uses
  (`edu:touch-scene-change`); "Back to start"; other actions show a note instead of doing nothing
  silently. `zone-style-css.ts` (new) gives Preview the same text-style CSS the screen builds. The
  gallery list (`templates.controller.ts` `list`) now returns each zone's `sceneId` and each template's
  pages (id, isDefault, sortOrder); `ScaledTemplateThumbnail` draws the start page when pages exist.
- **T02 Touch Button / Touch Menu.** `canonicalWidgetType` collapsed every `TOUCH_` type to the hotspot.
  `TOUCH_BUTTON` and `TOUCH_MENU` are now themselves (`isTouchPointTile`), seeded with a label / three
  rows, renamed "Button" and "Button list", and lead the Touch & interactive row. A Button list row has
  "Opens page".
- **T03 Canvas scale.** `canvas-scale.ts` (new): `BuilderCanvas` publishes canvas width ÷ design width
  as `--builder-canvas-scale`. `BuilderZone` lays each widget body out at the size the SCREEN gives its
  zone (the zone box ÷ the factor) and shrinks the whole body with one `transform: scale(factor)`, the
  way Preview and the thumbnails shrink the whole stage. Inside a widget body a CSS px is a screen px, so
  a size somebody set, a widget's own default size and a board on a fixed-size stage are all to scale,
  and the size readers (`measure-font-size.ts`, the bottom bar stepper) read screen pixels directly. The
  zone box, the press / drag / resize handling and the selection chrome are outside the transform.
  (Repair round 2, below, replaced the first design, which multiplied only the px font sizes somebody
  had set and needed a DOM heuristic to exempt stage boards.)
- **T05 Image drag.** `BuilderZone` cancels the browser's native drag inside a widget body, which had
  turned a press on an `<img>` into `dragstart` + `pointercancel`.
- **T06 Touch is findable.** The create question (`CreateTemplateFlow.tsx`, `create-template-flow.ts`,
  the templates page sets `isTouchEnabled` after create) and the top-bar switch (`BuilderToolbar.tsx`).
- **T07 Home page.** `usePages.ts` makes one page named Home, marks it the start page and moves the
  loose widgets onto it, for a blank board or when touch is switched on in this session
  (`touchOnAtOpen` in the store). Opening an existing touch template that already has widgets and no
  pages writes nothing. The start page is "the marked one, else the first", as on the player.
- **T08 A plain Button.** Above, plus: a touch tile on a portrait canvas is square, filling the full-
  screen placeholder with a touch widget gives a button-sized zone, zones are never named after a raw
  type, the hotspot help text is plain words.
- **T09 Canvas height.** Portrait page thumbnails are height-capped (76 px); the card is 148 px wide so
  the page controls fit on one row. A 1080 × 1920 canvas at 1440 × 900 is taller than 520 px (was ~440).
- **T10 Colour picker.** `color-picker.tsx` `unset`: nothing ticked; picking the starting colour applies
  it. A picker on a field that holds a colour is unchanged.
- **T11 Discard.** "Discard changes" reloads the last save (`handleReloadTheirs`), never deletes.
- **T12 Page delete.** `DELETE /templates/:id/scenes/:sceneId?zones=delete` deletes the page's widgets;
  without the flag they still move (older clients). Every link to the page is cleared in both modes: a
  zone's own "When tapped", a Button list row's "Opens page" (or an older row's own action) and an older
  Button's own saved action (`scene-links.ts` in the API, `configWithoutPageLinks` in `pages.ts`; the
  first commit cleared only the zone's own tap, repair round 2 below). The audit row records widgets
  deleted, links cleared and row links cleared. The builder sends the flag, mirrors the result
  (`removePage`), and the dialog says what is lost, rows included ("Main menu › Lunch"). `suggestions.ts`
  gains the touch checks, including a dead link inside a Button list or an older Button.
- **T13 Idle.** A seconds field in template Properties when touch is on.
- **T14 No screens.** `AddScreensDialog` with zero screens says so and links to pairing.
- **T15 False banner.** The autosave timer writes nothing when nothing is unsaved (a Save landed
  first); Leave clears the local draft.
- **T17 (part).** Page controls 26 px (were 20); "1 zone · v2 builder" is "N widgets".

## Evidence

All on this machine, 2026-12-02. E2E: production `next build` with `NEXT_PUBLIC_API_URL=http://api.invalid/api/v1`,
`next start`, one worker, **no retries**, Chromium headless shell 1243 and WebKit 2272.

**The new spec, red on master.** `tests/e2e/touch-template-from-scratch.spec.ts` (the journey plus one
test per fix) against a production build of master 01b3ed68b (its `apps/web/src` differs from
`origin/master` 8bfc3ff6f only in the emergency typed-confirmation files): **10 of 11 fail in both
engines**, each at its finding:

| Test | On master |
|---|---|
| The whole journey | Step 1: there is no "Will people touch this screen?" |
| Touch switch makes Home | No touch switch in the top bar |
| Button / Button list tiles | No "Button" tile (only "Touch Button", the invisible box) |
| Text drawn to scale | 37 px off: 48 px drawn at 48 CSS px in a ~250 px canvas |
| Image drag | Moved 0 px (Chromium) / 6 px (WebKit) for a 90 px drag |
| Colour picker | One swatch shown as chosen on an unset colour |
| Discard changes | No "Discard changes"; the red button deletes the template |
| Page delete | Dialog: "Its 2 widgets move to the start page." |
| Review | No "No button opens: Visitor Info" |
| No false banner | "You have unsaved changes" after a saved template is reloaded |

The one that passes on master, "opening an existing touch template that has widgets and no pages changes
nothing", guards this change's own Home-page rule.

**Green here.** The new spec plus the existing specs this change could affect
(`builder-pages-strip`, `builder-tile-click-adds-widget`, `builder-media-editing`,
`builder-apps-add-to-canvas`, `template-preview-and-startup`, `website-tabs`): **93 passed, 0 failed,
0 flaky** in Chromium-1243 (10.0 min) and **93 passed** in WebKit (15.0 min). On the screen the journey
taps every Button and Back with touch emulation and sees the idle return at the 5 s set in the builder.
After a last edit to the spec's fixture (the mocked user carries no email address), the new spec again:
11 passed in Chromium (51 s) and 11 passed in WebKit (2.4 min).

**Unit.** Web jest over every touched directory (template-builder, widgets, playlists, templates, ui,
hooks, the templates page): 231 suites, 3036 tests pass; after the last edits the affected suites were
rerun (touch-from-scratch 28, color-picker-unset 2, touch-widgets, TouchPropertyEditor, PlaylistDialogs,
BuilderShell and save tests: all pass). API `src/templates`: 40 suites, 431 tests, including
`scene-delete-with-zones.spec.ts`. Re-run once more on the final tree just before the commit (a third
session, after a usage-limit stop): web jest over the same directories 232 suites, 3039 tests pass; API
`src/templates` 40 suites, 431 tests pass; web `tsc --noEmit` and API `tsconfig.build.json` clean; every
gate listed below OK again. No source file changed after the e2e runs above.

**Real database.** A throwaway local Postgres 16 with all 175 migrations; the controller's page-delete
code copied verbatim: `zones=delete` deletes the page's widgets and clears only links to it; without the
flag they move to the start page and the link is still cleared; shared and unrelated zones untouched;
the gallery list's `sceneId` / `scenes` selection returns as expected. The cluster was deleted after.

**Gates.** Web `tsc --noEmit` and the `next build` typecheck: clean. API `tsconfig.build.json`: clean
(the spec-inclusive `tsconfig.json` has 465 errors, all in untouched spec files, as on master).
`check-i18n-parity` (7735 keys, en = es = zh), `check-inset-serialization`, `check-request-budget`,
`mobile-perf-guard`, `check-rulebook`, `check-taurus-safety`, `check-scene-css`,
`check-variant-registry`, `check-widget-truth`, `check-font-ceilings`, `check-tenant-isolation`: all
OK. ESLint on the changed web files: no error on any added line.

The one edit to an existing spec, `builder-pages-strip.spec.ts`: its mocked route now reads the page id
from the URL path, because a page delete now carries `?zones=delete`. Its assertions are unchanged.

## Risk

- **Player.** `WidgetRenderer.tsx` ships to screens. The Button and Button list draw plain px / rem /
  `clamp` lengths, as on `master`, and know nothing about the canvas. What differs from `master` on a
  screen: the Button's colour is read from `buttonColor` (falling back to `bgColor`), the icon and row
  spacing are margins instead of flex `gap` (which Chromium 83 ignores), and a Button list row with
  "Opens page" sends the same event a zone's Go to page already sends.
- **Every widget on the canvas is drawn through a transform (builder only).** A widget body is laid out
  at its screen size and shrunk, so a widget that measures itself now measures screen pixels, as it does
  in Preview and on the player. Checked by eye on 16 common widgets in both orientations and both
  engines (canvas next to Preview) and by the builder e2e specs listed under repair round 2. Not swept:
  every one of the 728 palette variants. A widget sized in `vw` / `vh` reads the browser window, not the
  design size, on the canvas (as before; the Button label's `clamp(1rem, 3vw, 2rem)` reaches its 2rem cap
  in any window at least 1067 px wide). A packaged HTML board's iframe now gets the screen-size viewport
  it has on a screen.
- **Gallery list response.** Each zone gains a short `sceneId`; each template gains its pages (three
  small fields each; most templates have none).
- **Page delete.** The new behaviour needs `?zones=delete`; without it the route behaves as before except
  that a dangling Go to page link is now cleared (it pointed at nothing).
- **The Home page is a server write the builder makes by itself** (one page row, at once, like "Add
  page"), for a blank touch board or when touch is switched on. Moving the widgets onto it is an
  ordinary unsaved edit, so such a board shows "unsaved" until the first Save; left unsaved, the screen
  still draws the same thing (Home plus shared widgets).
- **The touch switch in the top bar** makes turning touch off one click. Turning touch off on a template
  with several pages makes a screen cycle its pages (existing behaviour of the Properties switch). Undo
  and the switch itself reverse it.
- **Shared colour picker.** The emergency broadcast composer uses `ColorPickerField` with a colour always
  set, so it never takes the new `unset` branch; `color-picker-unset.test.tsx` pins that re-picking a set
  colour still emits nothing.

## Rollback

Revert the commit. No migration; the API keeps answering the old delete (no flag) as before, and a
newer client against an older API gets the old move-to-Home behaviour.

## Unverified

- Not on `master`, CI not run, not deployed: by the rulebook's definition this is **unverified** until
  the commit is on `master`, CI is green and `/api/v1/health` reports the merge SHA.
- The e2e spec runs the real dashboard and the real web player against a mocked API. The two API changes
  (page delete with `?zones=delete`, the gallery list's pages) were run against a throwaway local
  Postgres with every migration applied, using the controller's exact queries, not against a deployed API.
- The create flow's second write (`PUT /templates/:id` with `isTouchEnabled`) is mocked in the e2e; that
  the real handler accepts it alone was read from the code (it takes the field, and the staleness guard
  opts out when `expectedUpdatedAt` is omitted).
- No Chromium-83 (NovaStar Taurus) run. The Button and Button list use plain px / rem / `clamp` lengths
  and margins (all in Chromium 83) and the Taurus gates pass.
- The APK's native player and a real touch panel were not used; the e2e taps the web player with
  touch emulation.
- The gallery-card e2e mocks the list API; that the real list query returns `sceneId` and the pages was
  run against the throwaway Postgres above, not a deployed API.
- Firefox was not run.

## Not fixed (with designs)

- **T04 (L): ten Touch & interactive widgets are pictures.** `TouchEngageWidgets.tsx` (photo booth,
  sign-in pad, language picker, accessibility tray, feedback smileys, trivia, spin wheel, directory search,
  floor map, donation thermometer) has no state, inputs or tap handlers, and its sample content has no
  editor. Design, in order:
  1. *Now (S, needs the owner's go because it changes the palette):* label them "Picture only, not
     tappable yet" in the palette and Properties, or move them out of the Touch row, so a builder is
     never promised an interaction that does not happen.
  2. *Directory search:* the entries become a list edited in Properties (name, department, room, page to
     open); chips are the distinct departments; the search box opens the existing On-screen Keyboard and
     filters by name; a row tap opens its page (`goto-scene`) or an overlay with directions; the state
     resets on the player's idle return. A player e2e taps a chip, types, opens a row.
  3. *Visitor sign-in:* collects personal data and notifies a host, so it is consequential twice
     (privacy; it messages people). Storage, retention, consent text and delivery are the owner's call;
     until then it is not offered as working.
  4. *Smileys, trivia, spin wheel:* reuse the Quick Poll tally path, which already works on the glass,
     rather than new endpoints; thermometer and floor map become display widgets with editable values.
  Each with en / es / zh strings and plain field labels.
- **T16 (M, polish; outside the S/M blocker/bug/confusing/missing-basic scope).** Done in part: the Button
  paints one shape (`buttonColor` instead of the zone-wide `bgColor`). Not done: new widgets drop into
  free space (design: a pure "largest free rectangle on this page" function over the zone boxes, unit
  tested, used by `addZone` when no drop point is given); Touch & interactive widgets fit their box
  (design: the existing `useScaleToFit`); a tap tile with a background paints a rectangle plus a disc
  (design: paint the background on the tile's own shape only).
- **T17 (S, polish), in part.** Done: page controls 26 px (were 20) with labels; "1 zone · v2 builder" is
  "N widgets"; hotspot and tap-tile help in plain words. Not done: "Start from blank" visible without
  scrolling at 900 px; a permanent "Put on a screen" button; "Live on N screens" beside Save (the
  gallery already has `_count.playlists`); "Map zone id (optional)" wording; a hint for arrow-key moves.
- **Parts of fixed findings left out (each S, named so nobody assumes them):** picking the Touch Kiosks
  category does not switch touch on (T06); a Button is named "Button 1", not after its label, and Back
  goes to the start page, not the previous page (T08); the selection toolbar still wraps to two rows at
  1440 px (T09); no "Are you still there?" notice before the idle return (T13, optional in the finding);
  "Pair a screen" does not come back to finish the assignment afterwards (T14).
- **Left from the repair-round verifier's should-fix list (named so nobody assumes them done):**
  - Thumbnails outside the gallery (`PlaylistPreviewThumb`, the screens page's `ExpectedThumb`) still
    stack every page: `TemplateContentThumb` passes `template.scenes`, but the playlist and screen API
    includes do not select scenes or zone `sceneId`. Fix: add `scenes { id, isDefault, sortOrder }` and
    `sceneId` to those includes.
  - Opening a blank touch board marks it unsaved at once (the placeholder is moved onto the new Home
    page as an ordinary edit), so it asks "Leave without saving?" before the user has done anything and
    the first Ctrl+Z un-assigns the placeholder. Design: assign without a history entry and mark clean,
    or save the assignment with the page.
  - T04 is still the largest gap for the stated goal: the ten "Touch & interactive" picture widgets are
    still offered as touch widgets and do nothing when tapped (design and the owner decision above).

## Review

This session reviewed the earlier session's uncommitted work before finishing it and changed:

1. **Home page on open.** It made a Home page on the server, and moved every widget onto it, whenever
   ANY touch template without pages was opened. Now only for a blank board or when touch is switched on
   in this session (`touchOnAtOpen`); an e2e test pins "opening an existing touch template changes
   nothing".
2. **Screen-shipped CSS.** The Button and Button list used container-query units and raw `<style>`
   blocks; `check-taurus-safety` and `check-scene-css` both failed. Replaced with `calc`/`var`/`clamp`
   multiplied by the canvas scale, with the old radius (18) and padding, so existing screens draw the
   same pixels.
3. **Colour picker on the alert surface.** Its "re-picking a colour applies it" change applied to every
   picker, including the emergency broadcast composer, where it would have turned the severity colour
   into a fixed choice. Limited to unset fields; `color-picker-unset.test.tsx` pins both sides.
4. Smaller: the "Pair a screen" link from route params, `as any` casts typed, a `setState` in an effect
   rewritten as the reset-on-prop-change pattern, a missing hook dependency.
5. The "no false banner" e2e added a Button tile master does not have, so on master it failed before
   reaching the banner; it now adds a Text widget and fails on master at the banner itself.

Not a consequential class by `AGENTS.md` (no emergency path, auth, schema, CI or fleet action), but it
changes a delete route and code that ships to screens, so a different-vendor review is recommended
before merge: the page-delete route, `WidgetRenderer.tsx` Button / Button list, `usePages.ts`.

### Repair round 1 (after the verifier refuted the first commit)

The verifier passed the journey and most fixes in both engines, and refuted the commit on one point:
T03's canvas factor also multiplied the font sizes of widgets that draw a fixed design-size stage and
fit it with a transform (an `HS_VARSITY` field set to 200 px drew at 0.506 of its Preview size; the
font-size stepper divided the stage's own pixels by the canvas factor, so one "+" could save a size 2
to 4 times what the canvas showed). Done across four sessions (the first three stopped at a usage limit
before committing; the third reviewed the earlier uncommitted work, kept it, closed one gap in it and
ran the browsers; the fourth reviewed the diff again and committed):

1. **Must-fix: stages keep their own scale.** `BuilderZone` finds a design-size stage in a widget body
   and sets `--builder-canvas-scale` back to 1 on that body; `readCanvasScale` reads the value the
   measured element inherits, so the steppers show (and "+" saves) the board's own pixels. The verifier
   suggested marking each stage component; the DOM test was chosen instead because 47 widget files
   draw through `HsStage` and seven more components fit their own stage, it covers a new stage widget without anyone
   remembering to mark it, and no code that ships to screens changes. The second session replaced the
   first session's test ("laid out 25% larger than the body, drawn no larger") with the fixed-inline-
   size signature under Risk, because the first missed a small stage drawn LARGER than its design size
   (a 300 px rainbow countdown in a wide zone) and could claim a text fitter, and its single look at
   mount could run before a layout-effect stage (the scoreboards) had fitted itself; it now looks again
   on a schedule and on changes. The third session added one more case: a stage the canvas happens to
   draw at exactly its design size (measured scale 1, so "drawn scaled" could not see it) counts when it
   carries its own inline `scale(...)`, which every stage in the library does (unit test). Two e2e tests
   pin it: the verifier's `HS_VARSITY` 200 px field (canvas vs Preview within ±15 %, the stepper shows
   Preview's size and "+" saves that + 2) and the rainbow countdown drawn about 1.9 times its design
   size.
2. **Should-fix done:** an e2e for "Leave clears the local draft"; an e2e for a Button list row with
   "Opens page" in Preview and on the player with touch; an e2e for a gallery card drawing only the start
   page (and the shared widgets); filling an EMPTY slot the user placed with a
   touch tile keeps the slot's box (only the seeded full-screen placeholder is re-boxed); Review counts
   a Button's own saved `action` and a Button list row's `action` (`isPlainButton`, `unreachablePages`);
   the Button list's flex `gap` (ignored by Chromium 83) is margins; a page delete ends undo history,
   so Ctrl+Z cannot bring back widgets on a page the server has already deleted (unit test red without
   it).
3. **Should-fix left, named under "Not fixed":** scenes in the playlist and screen thumbnails' API
   includes (an API change outside this round's must-fix), a blank touch board marked unsaved on open
   (marking it clean would leave the placeholder unassigned on the server, so a later fill would land on
   every page; it needs the assignment saved with the page), and T04.

**Evidence for repair round 1** (2026-12-03, same machine and method as Evidence above). Web
`tsc --noEmit` clean; web jest over `template-builder` and `widgets` passes. On a production build of
this tree, the new spec plus `builder-pages-strip`, `builder-tile-click-adds-widget`,
`builder-media-editing`, `builder-apps-add-to-canvas`, `builder-brand-tab`,
`template-preview-and-startup`, `website-tabs` and `board-font-editing`: **109 passed, 0 failed** in
Chromium-1243 (10.0 min) and **109 passed** in WebKit (16.7 min), one worker, no retries. Red: a build
with the stage reset, the Leave draft clear, the Button list row's "Opens page" and the gallery page
filter undone fails exactly the five new tests (both HS / rainbow stage tests, the Button list row, the
gallery card, Leave) in both engines; the other 11 pass. A fourth session (the one that committed)
read the whole uncommitted diff, confirmed the source files are byte-identical to the copies those runs
were built from, reran the light gates (i18n parity, inset serialization, request budget, rulebook,
Taurus safety, scene CSS, variant registry, widget truth, font ceilings, mobile perf: all OK) and
committed. Its own rebuild and browser rerun did not start (the machine's build lock was held by other
work), so the browser evidence is the third session's.

### Repair round 2 (after the verifier refuted repair round 1)

The verifier kept everything in repair round 1 and refuted it on two points. Both are fixed here, with
the should-fix items it listed. `origin/master` was merged in first (no conflicts).

1. **Must-fix: a Button list row that opens a deleted page stayed dead.** A page link also lives inside
   two widgets: a Button list row ("Opens page", or an older row's own action) and a Button saved before
   "When tapped" moved to the zone. The screen follows all of them, and the delete dialog, the clean-up,
   the API and Review looked only at a zone's own tap. Now every one of them counts the same links:
   - `pages.ts`: `configPageLinks`, `rowPageTarget`, `configWithoutPageLinks`; `zonesLinkingTo` and
     `zonesAfterPageDelete` use them; `unreachablePages` uses the same reader.
   - `usePages.ts`: the delete dialog names the rows ("Main menu › Lunch").
   - API `scene-links.ts` and the scene delete in `templates.controller.ts`: the links inside
     `TOUCH_MENU` / `TOUCH_BUTTON` configs are cleared in both modes (`?zones=delete` and move), in the
     same transaction, tenant-scoped through the template; the audit row adds `rowLinksCleared`.
   - `suggestions.ts`: Review flags a dead link inside a Button list (by row) or an older Button.
   - Properties: a row whose page is gone shows "A page that was deleted" instead of "Nothing"; an
     older row's page shows in "Opens page"; an older Button says which page it still opens, with a way
     to clear it.
   The T12 line above is corrected.
2. **Must-fix: the font-size "+" lied for text with no size set (a regression from `master`).** The
   first design multiplied only the sizes somebody had set by the canvas factor, while the steppers
   divided everything they measured by it. The verifier's preferred design replaced it: `BuilderZone`
   lays each widget body out at the size the screen gives its zone and shrinks the whole body with one
   `transform: scale(factor)` (`canvas-scale.ts` `designSizeBodyStyle`). Default sizes, set sizes and
   boards on a fixed-size stage are all to scale, the per-rule font arithmetic and the stage-detection
   heuristic are deleted (so are its false positives), and the steppers read the computed size as it
   is. `measure-font-size.ts` measures only the widget body and only elements that hold text themselves
   (a Button once read 16 from a wrapper). The zone box, press / drag / resize and the selection chrome
   are outside the transform. `WidgetRenderer.tsx` no longer knows about the canvas: the Button and
   Button list draw the lengths they draw on `master`.
3. **Should-fix done:** the WebKit Leave test waits for the gallery before reopening; the journey's
   "Button label" step has a 15 s timeout; the Button and Button list editor labels are in en / es / zh;
   the Button list spaces rows with margins, not flex `gap`; stage detection is gone.
4. **Should-fix left:** the player's "This section is empty" fallback is still white on a white
   template, and the player still accepts an unknown page id (player code; links are now cleared when
   the page is deleted, so a new template cannot reach it, but one saved before this change can until
   it is opened and saved, where Review now flags it). The rest is under "Not fixed" above.

**Evidence for repair round 2** (2026-12-03, this machine, one worker, no retries, production build
with `NEXT_PUBLIC_API_URL=http://api.invalid/api/v1`, Chromium headless shell 1243 and WebKit 2272; all
run in the session that committed, except where a line says otherwise).

- Web `tsc --noEmit`: clean. Web jest over `template-builder` and `widgets`: 150 suites, 2384 tests
  pass. API `tsc -p tsconfig.build.json`: clean. API jest over `src/templates`: 41 suites, 436 tests
  pass.
- The touch spec (21 tests: the 16 from repair round 1 plus five new) passes 21 / 21 in Chromium and
  21 / 21 in WebKit. New: one "+" on a fresh Text box and a fresh Button is one step (24 to 26) and
  canvas, Preview and the screen keep the same share; a 72 px Button label and a 200 px HS field are the
  same share of their zone on canvas, in Preview and on the screen within 3 %; a press on the text of a
  Text box or a Button still drags and a click still edits; deleting a page a row opens; a template
  saved with a dead row or an older Button.
- With the builder specs this could affect (`builder-pages-strip`, `builder-tile-click-adds-widget`,
  `builder-media-editing`, `builder-apps-add-to-canvas`, `builder-apps-functional`, `builder-brand-tab`,
  `template-preview-and-startup`, `website-tabs`, `board-font-editing`, `ai-board-builder-edit`,
  `homebuilder-image-controls`, `holiday-hotzone`, `streaming-widget`): 130 tests per engine.
  **Chromium: 129 passed, 1 failed.** **WebKit: 129 passed, 1 failed.** Neither failure is in the touch
  spec, and they are different tests:
  - Chromium, `homebuilder-image-controls` "canvas text moves ... (portrait)": the restored caption is
    0.0743 of the stage away from where it was moved to. This is the intermittent failure
    `docs/handoffs/2026-11-08-release-train-ci-fixes.md` records on `master` with the same number
    (14 of 15 there). Rerun here 16 times (8 portrait, 8 landscape): 13 pass, 3 fail. With this round's
    transform switched off (mutant M2 below) the same 16: 15 pass, 1 fails, the same way. So the failure
    is not new, and it is not caused by the transform; whether the transform makes it more frequent
    (4 of 17 against 1 of 16) is not settled by samples this small. An earlier session of this round
    ran the same tree and saw it pass in both engines. The board's iframe now gets the screen-size
    viewport (3840 x 2160 in that test) instead of a canvas-size one, which is the likeliest reason
    a timing race in the board's restore path would show more often.
  - WebKit, `builder-media-editing` "video picker adds the actual clip ...": the picker dialog was still
    open 5 s after the clip was chosen, before any widget exists. Rerun 8 times: 8 pass.
- The WebKit Leave test: 10 of 10 in an earlier session of this round on the same spec file and source
  tree; in this session it passed in the full run and in both mutant runs (3 of 3).
- **Red.** Two builds, each with several fixes undone, the whole touch spec in both engines:
  - *M1* (the page delete and the dialog see only zone taps; Properties shows a dead row as "Nothing"
    and hides an older Button's link; the steppers divide by the canvas factor; the API leaves config
    links): 4 fail and 17 pass in Chromium and in WebKit, the same four. The fresh "+" test (stepper
    shows 83, the screen draws 24), the HS stepper (860 against 320), the row page delete (the dialog
    does not name the rows) and the saved dead row (the select does not show the deleted page). Unit:
    7 of 40 fail in `touch-from-scratch.test.ts`; API `scene-delete-with-zones.spec.ts` 2 of 7 fail.
  - *M2* (Review does not look inside widgets; the widget body is drawn in canvas pixels; the measure
    takes any element that contains text): 5 fail and 16 pass in Chromium and in WebKit, the same five.
    Text drawn to scale (34 px off), the fresh "+" test (canvas and Preview shares 69 % apart), the
    72 px / 200 px share test (5.7 % against the 3 % limit), the HS stage test (0.938 against 0.97) and
    the saved dead row (Review does not flag it). Unit: 3 of 40 fail (the body style, the label
    measure reading 60 instead of 32, Review's dead rows).
- Gates: `check-i18n-parity` (7772 keys, en = es = zh), `check-inset-serialization`,
  `check-request-budget`, `mobile-perf-guard`, `check-rulebook`, `check-taurus-safety` (within
  baseline), `check-scene-css`, `check-variant-registry`, `check-widget-truth`, `check-font-ceilings`,
  `check-tenant-isolation`, `check-env-declared`: all OK. No email address or model id on an added line.

**Unverified in repair round 2.** Not pushed, not on `master`, CI not run. The API change was run
against mocked Prisma in jest, not a database. Every widget on the canvas is now drawn through a
transform: the specs above and 16 common widgets (an earlier session, by eye, both engines) were
checked, not all 728 palette variants. No Chromium-83 run, no APK, no real touch panel, no Firefox.

### Repair round 3 (two regressions of the canvas transform)

An independent review of repair round 2 confirmed its results and found two things the transform on the
widget body broke, in Chromium and WebKit. Both are fixed here; nothing else in round 2 changed.

1. **Builder-only chrome inside the body shrank with it.** On a 1080 × 1920 template in a 1440 × 900
   window (factor 0.39) the "Set up Vimeo" button was 40 × 11 px with a 4.7 px label.
   - `AppSetupCard` is drawn beside the widget body in `BuilderZone`, outside the transform. It is also
     no longer restyled by the zone's text rules or read by the font-size stepper.
   - `widgets/editor-chrome.ts` holds the inverse of the body's factor, read from the variable the canvas
     publishes (unset anywhere else, so the styles are the identity on a screen, in Preview and in a
     thumbnail): a layer that covers its parent and lays out in UI pixels, a corner badge, and a UI
     length. Used for: the play button and the file-name badge on a paused video and video carousel; the
     "Add Image / Photos / Video / Videos / Logo" and playlist empty states; the "Pick a … style" hint;
     the "Missing style" badge; the fixed-size SAMPLE chip (`live-data-truth.tsx`); the Website tabs
     builder card (its type is sized in `vw`); the dotted / dashed outlines on editable text and the
     outline while typing (`inline-text-edit.ts`), which were 0.4 px wide.
   - Left as they are, on purpose: chrome inside a board's own fixed-size stage (the SAMPLE watermark on
     the sports boards, the edit hotspots on the animated boards) — the stage's fit sizes it and the
     canvas transform did not change it; stamps sized off the tile's height, which are to scale with the
     tile as before.
2. **The Sunshine ticker grew on the canvas.** `useTickerFit` measured the strip with `clientWidth` (a
   layout size) and the text with a rect (what is drawn, shrunk by the transform), so the text looked
   2.5 times narrower than it is. The text's width is now taken back to layout pixels by the strip's own
   drawn ÷ layout ratio (`layoutWidthOfDrawn`). **This reaches the glass** (corrected after review; this
   line first said a screen computes what it did): the player's `TemplateScaler` draws the template
   through `transform: scale(s)`, so on every screen that is not the template's own size the old fit was
   wrong in the same way. Only at s = 1 is the result identical. See "After the review of round 3". A search of `components/widgets`, `components/player`, `app/player` and `lib` for a rect
   mixed with a layout size found no other fit that does this: the other hits are comments, a native
   view rectangle on a real screen, and a click position.

**Evidence for repair round 3** (2026-12-03, this machine, one worker, no retries, production build with
`NEXT_PUBLIC_API_URL=http://api.invalid/api/v1`; Chromium headless shell 1243 and WebKit 2272 through an
uncommitted scratch config, because the repo pins builds this machine does not have).

- Two new tests in the touch spec and one new unit suite (`widgets/__tests__/editor-chrome.test.ts`).
- Measured on the canvas, factor 0.39, before → after. "Set up Vimeo" button: 40 × 11 px, label 4.7 px →
  102 × 28 px, label 12 px, both engines. Empty Image icon 32 px, paused-video play button 40 px after.
  A 48 px Text box next to them is still drawn at 48 × factor (the control). Sunshine ticker in a
  100 % × 8 % zone, default messages: canvas 60.3 px → 36.8 px, the screen 36.8 px (36.9 in WebKit); a
  longer list: canvas 38.9 px and not scrolling → 29.16 px and scrolling, the screen 29.16 px and
  scrolling.
- **Red.** With the source fix undone and the new tests kept: both new tests fail in Chromium and in
  WebKit (4 of 4), at "the card is inside the scaled body" and at the ticker size (0.64 apart against
  the 3 % limit).
- **Green.** The touch spec, now 23 tests: 23 / 23 in Chromium and 23 / 23 in WebKit, including the
  round 2 acceptance (one "+" on a fresh Text box is 24 to 26; a 72 px Button label and a 200 px HS
  field are the same share on canvas, in Preview and on the screen within 3 %). With
  `builder-apps-functional`, `builder-apps-add-to-canvas`, `website-tabs`, `builder-media-editing`,
  `streaming-widget`, `template-preview-and-startup`, `board-font-editing` and
  `builder-tile-click-adds-widget`: Chromium 92 passed, 3 skipped (the three `streaming-widget` tests
  that skip themselves when their public test stream is unreachable); WebKit 95 passed.
- Web `tsc --noEmit`: clean. Web jest over `template-builder`, `widgets`, `lib` and `apps`: 265 suites,
  4487 tests pass. ESLint: no finding on a changed or added line (the files touched carry 126 older
  `no-explicit-any` findings). Gates OK: `check-inset-serialization`, `check-i18n-parity` (7772 keys; no
  string was added), `check-taurus-safety` (within baseline), `check-scene-css`, `check-widget-truth`,
  `check-font-ceilings`, `check-mobile-perf`, `check-request-budget`, `check-rulebook`.

**Unverified in repair round 3.** Not pushed, not on `master`, CI not run. No Chromium-83 run: the new
styles are `calc()` over a custom property inside `transform` and lengths, with the property unset on a
screen. Not every builder-only element in the 728 palette variants was looked at: the list above came
from a search for `!live` / `!isLive` / "builder only" / "editor only" and the empty states in
`WidgetRenderer.tsx`; a fixed-pixel builder stamp inside a variant that is not on a stage may still be
drawn small (the 13 px SAMPLE chip in `v2/SportsScoreboardWidgets.tsx`, named here first, is fixed in
the next commit). Seen while testing,
not changed: in headless WebKit the factor the canvas publishes followed a late canvas resize (424 px to
404 px on load) by about a second, during which a body is laid out 5 % narrow; the new tests wait for
the factor to settle.

#### After the review of round 3 (one more commit)

The review did not refute round 3 and asked for three things.

1. **The ticker fix changes screens, for the better, and is now tested there.** A Sunshine ticker on a
   screen that is not the template's size was fitted against text measured in drawn pixels. The
   reviewer's numbers for a 1080 × 1920 template: on a 540 × 960 screen (s = 0.5) the short message was
   73.7 px capped to 60.3 where the design-size screen draws 36.8, and the long list did not scroll and
   was cut off where it now scrolls at 29.2; a one-third-width zone 24.4 → 12.2; a 1920 × 1080 landscape
   template at s = 0.5625, 65.5 → 36.8. The touch spec's ticker test now also opens the template on a
   540 × 960 screen and holds it to the design-size screen: measured here, short 36.8158 px on both
   (36.9452 in WebKit), long 29.16 px and scrolling on both, drawn ÷ layout 0.5.
2. **The scoreboard's SAMPLE stamp** (`data-sb-sample-stamp`) sits on the widget root, outside the fitted
   stage, so it was about 5 px on the canvas. It is a corner badge now: measured 12.8 px type, 14 px
   from the right edge and 12 px from the bottom of its zone, both engines. (It renders in the mocked
   builder when the zone carries its variant: `widgetType: 'SCOREBOARD'`,
   `defaultConfig: { variant: 'scoreboard-hs', tier: 'hs', gameId: '' }`.)
3. **The "Missing style" badge** limited its width to 90 % of the body before being scaled back up, so it
   could be drawn wider than its zone. The limit is 90 % × the factor (`editorChromeShare`).

Evidence for this commit is in its message and in the session report; same machine, same scratch browser
config, one worker, no retries. Still unverified: not pushed, CI not run, no Chromium-83 run, no real
panel. Screens in the field that are not at their template's size will draw a Sunshine ticker smaller
than they do today (correctly fitted, and scrolling where it was cut off) once this is deployed.
