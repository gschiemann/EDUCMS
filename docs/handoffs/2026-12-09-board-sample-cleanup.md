# Board and widget sample text — 2026-12-09

Branch `claude/board-sample-cleanup`, cut from `origin/master` 2438949ec. Four
changes, one commit each. Written by Claude Opus 5.5 (Claude Code).

## What changed

1. **Specials callout widget** (`RESTAURANT_SPECIALS_CALLOUT`). A new callout
   has no config. It rendered "Smash Burger Combo" and "$5.99" while its
   Properties fields were empty with grey placeholders. The widget and the
   panel now read the same function,
   `apps/web/src/components/widgets/restaurant/specials-callout-text.ts`: a
   never-set field shows the sample value in the panel, and a field the
   customer cleared renders empty. Saved callouts with typed values look the
   same as before. One behaviour change: a callout saved with a field cleared
   to `''` used to show the sample on screen and now shows that field empty,
   matching its panel. Reachability: `BuilderShell.tsx` mounts
   `<PropertiesPanel />`, and the builder route
   `app/[schoolId]/templates/builder/[id]/page.tsx` mounts `BuilderShell`. The
   widget renders through `WidgetRenderer` and `variants-register.ts`. Test:
   `apps/web/src/components/template-builder/__tests__/specials-callout-fields-match-canvas.test.tsx`
   (red before, green after).
2. **Restaurant gallery tabs.** `preset-sig-menus-pos-02` (wine list) and `-04`
   (cocktails) now have category `WINE`, and `-07` (prix fixe) has `SPECIALS`.
   These three were restaurant-only and in `MENUS_POS`, which no tab shows,
   so no other vertical's tabs change. The boot seed copies the new category
   onto existing rows (`ensure-system-presets.ts`, the `patch.category` sync).
   The Super Taco combo screen was left alone because it is screen 3 of a
   three-screen menu wall. Test:
   `apps/api/src/templates/restaurant-gallery-tabs.spec.ts`.
3. **Real-estate availability board.** The fixed "● Available now" pill is now
   the editable field `brand.status` ("Available now", no dot). Hiding it
   uses the shim's per-field `hidden` style. `board-live-source-labels.test.ts`
   now also flags a `class="live"` pill that has no `data-field`.
4. **Healthcare waiting room (`healthcare/01`).** The default provider line was
   "with Dr. Castellanos · Room 4" and is now "with your care team · Room 4".
   It is still the editable `now.dr` field. The gallery description already
   says the ticket numbers are sample text. Test:
   `board-now-seeing-sample.test.ts`.

For boards 3 and 4, `inject-shim-v2` brought each board from V15 to V16, and
the posters and provenance were regenerated. `POSTER_VERSION` is now
`20261209a`. The editability gate passes (332), and the designer exemplars are
unchanged (`--check` reports up to date).

## Found in passing (not changed)

- **The injectors do not reproduce master.** Running `inject-shim-v2.cjs`
  on `signage/healthcare` rewrites all 10 boards. They still carry V15, and
  V16 adds `_veNodes`, `_veMediaUrl` and an `e.source !== parent` check.
  Running `inject-media-controls.cjs` rewrites 376 boards even with no change
  to the companion: the minified variable names differ, for example
  `var I=` becomes `var z=`. Only the two edited boards were re-shimmed, and
  none were committed with media-controls output. Moving every board to V16
  should be its own reviewed change.
- `regen-posters.cjs` asks for the Playwright headless shell revision 1217,
  and this machine only has 1243. The posters were captured by preloading a
  `chromium.launch` override that sets `executablePath`; the script itself is
  unchanged.
- `healthcare/02` and `/08` also use the name "Castellanos" in their sample
  directory and pickup lists. Those are lists of names, not a "now seeing"
  claim, so they were left as they are.

## Not verified

No browser click-through in the builder, and no Playwright e2e run
(`external-html-clickedit.spec.ts`), was done. The new `brand.status` field's
click-to-edit and hide were not exercised in a real browser; the editability
gate and the unit tests stand in for that. Nothing has been pushed or
deployed.
