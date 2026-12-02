# A basic user builds a touch template from scratch (2026-12-02)

Branch `claude/touch-from-scratch`, cut from `origin/master` 8bfc3ff6f. Web builder, the gallery, the
playlist "Add screens" dialog, two touch widgets the player draws, and one API route (page delete).
No schema change, no migration, no environment variable, no new periodic call. Nothing on the emergency
path or the alert UI changed (one shared component, the colour picker, is used by the broadcast composer;
see Risk). Written by Claude Opus 5.5 in Claude Code. An earlier session on the same branch stopped
before committing; this one reviewed its uncommitted work, corrected five things in it (listed under
Review) and finished it.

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
  as `--builder-canvas-scale`; `BuilderZone` multiplies every px font-size override by it; the size
  readers (`measureZoneFontSize`, the bottom bar stepper) convert back to screen pixels. The Button and
  Button list multiply their own lengths by the same variable (unset on a screen and in Preview, so the
  factor there is 1 and the screen is unchanged).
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
  without the flag they still move (older clients). Buttons that opened the page are cleared in both
  modes; the audit row records widgets deleted and links cleared. The builder sends the flag, mirrors the
  result (`removePage`), and the dialog says what is lost. `suggestions.ts` gains the three touch checks.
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

- **Player.** `WidgetRenderer.tsx` ships to screens. The Button and Button list keep their old sizes on a
  screen (the scale variable is unset there; `calc(x * var(--builder-canvas-scale, 1))` is `x`), use only
  `calc`/`var`/`clamp` (Chromium 83 has all three), and add no `<style>` block. A Button list row with
  "Opens page" sends the same event a zone's Go to page already sends. A button saved with `bgColor`
  still draws it.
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
- No Chromium-83 (NovaStar Taurus) run. The Button and Button list use only `calc`, `var` and `clamp`
  (all in Chromium 83) and the Taurus gates pass; the factor is 1 on a screen.
- The APK's native player and a real touch panel were not used; the e2e taps the web player with
  touch emulation.
- No e2e asserts that a gallery card draws only the start page; that path is covered by the list query
  (real DB), `zonesForPage` (unit) and the same filter Preview uses (e2e).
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
