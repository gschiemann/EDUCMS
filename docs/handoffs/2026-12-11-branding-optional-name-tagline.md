# Handoff: the brand name and tagline are optional (2026-12-11)

Branch `claude/branding-optional-name-tagline`. It is cut from `origin/claude/rebrand-name-tagline` (PR #429 was still open when the work started) and then merged with `origin/master`. Model: Claude Opus 5.5 (Claude Code).

## The owner's complaint

> "If I don't want a tagline — or a name and a tagline — in my digital signage, it doesn't allow me to not have one. It forces me to put that in."

## What forced a name and tagline

1. **The wizard filled cleared fields back in.** In `BrandingWizard.tsx`, both the adopt payload and the live preview used `displayName || preview.displayName` and `tagline || preview.tagline`. If you cleared a box after a scan, the scanned value was saved anyway.
2. **Manual save turned an empty value into "never set".** On the first save, `POST /branding/me/manual` stored `body.displayName || null` (and the same for the tagline), so an empty name or tagline became null.
3. **Removing the tagline left it on the boards.** `brand-identity.ts` writes only values the brand actually has. A brand with no tagline therefore never blanked the old brand's tagline, and never blanked a board's own default copy such as "Your tagline goes here." Every board kept showing one.
4. **The wizard's dashboard preview always showed a sample tagline.** `BrandingLivePreview` showed its default line whenever the tagline was empty.

No API validation required either field. The adopt body is a plain type and nothing applies `IsNotEmpty` to it. The settings branding page (`settings/branding/page.tsx`) has no name or tagline inputs of its own. It embeds this same wizard, and its own Save bar sends only colour and appearance, echoing the stored name and tagline back with `??`, so `''` survives. The wizard's Adopt button is disabled only while a save is in flight. So "won't save with both blank" was item 1: the save went through, but it stored the scanned values.

## What changed

- **Wizard.**
  - The payload and the preview now take the field exactly as the operator left it, trimmed, through the new `adoptedIdentityValue`. The scan still proposes values through `scannedIdentityValue`.
  - Clearing a box counts as typing (`nameTypedRef` / `taglineTypedRef`), so a later scan keeps the empty field.
  - A new hint, `brandingWizard.identity.blankHint`, says "Leave blank to show no name or tagline on your screens." It is in en, es and zh.
- **API.**
  - New `identityText` / `identityPatch` helpers in `branding.controller.ts`. An empty string means the operator cleared the field and is stored as `''`. Null means it was never set. Values are trimmed.
  - The helpers are used by `adopt` (create and update), the per-template adopt snapshot, and `manualAdopt` (create and update; an absent field still leaves the stored value alone).
  - No schema migration: `''` fits the existing nullable columns.
- **`brand-identity.ts`.**
  - `identityFromBrand` now reports `nameCleared` and `taglineCleared`.
  - On EXTERNAL_HTML boards, a cleared tagline blanks the fields the brand owns: absent (the board's default copy), blank, or a value a previous brand stamped. It writes `''` to `textOverrides` and `{hidden:true, brandHidden:true}` to the per-field style map the renderer sends. That is `textStyles` when the zone has one, otherwise `_styles`, so the element collapses.
  - A cleared name does the same to the name fields, and to the initials and monogram fields because those are derived from the name.
  - Hand-typed text is never blanked, in any mode, including `override`.
  - When a later brand with a value fills the field, it removes only its own `brandHidden` hide. A hide or un-hide the operator set by hand is left alone.
- **`BrandingLivePreview`.** It shows the sample tagline only when the tagline was never set (`??` instead of `||`).

## Tests (written first; each failed before the fix and passes after)

- `apps/web/src/components/branding/__tests__/scanned-identity.test.ts`: clearing after a scan saves empty; a later scan keeps a cleared field; saved values are trimmed.
- `apps/api/src/branding/branding-optional-identity.spec.ts`: `adopt` stores `''` for both fields, and whitespace-only counts as cleared; `manualAdopt` keeps `''` on create; an absent field leaves the stored value alone.
- `apps/api/src/branding/brand-identity-cleared.spec.ts` (12 tests):
  - blanks and collapses the previous brand's tagline;
  - collapses the board's default copy;
  - keeps hand-typed text in fill-blanks and in override;
  - uses the `textStyles` map when the zone has one;
  - respects a field the operator un-hid;
  - is idempotent;
  - lifts its own hide when a later brand has a tagline;
  - with null (never set), writes nothing;
  - a cleared name also clears the initials and monogram;
  - React widgets are untouched.
- `brand-identity.spec.ts`: one existing test used `tagline: ''` to mean "no tagline, never blank". It now uses `null`, because `''` now means cleared. The `identityFromBrand` shape test gained the two new flags.

## Gates

- API `tsc -p tsconfig.build.json`: clean.
- Web `tsc`: see the final report.
- Jest, `src/branding` and `src/templates` (68 suites, 1292 tests): all passed except `branding-logo-selection.spec.ts`, which failed one test under load (it took 28 s) and passed 15/15 when re-run alone.
- Jest, `src/components/branding` (web): 51 passed.
- i18n parity: OK (8668 keys).
- `check-tenant-isolation`: OK.
- `check-rulebook`: PASS.
- No board HTML or shim was edited, so the injectors, editability check and posters were not needed.

## On-glass check (headless Chromium, not WebKit, not a real screen)

I rendered `signage/hospitality/01-lobby-welcome-flagship.html` (EDUCMS-SHIM-V16) twice: once as shipped, and once with the overrides `brand-identity.ts` writes for a brand that has a logo but a cleared name and tagline (`text` `''` and `textStyles` `{hidden:true}` on the identity keys, plus a logo in `brand.logo`).

- Before: the masthead shows the monogram, "The Marlowe" and "HOTEL · CHARLESTON · EST. 1929".
- After: `brand.name`, `brand.tagline` and `brand.monogram` all compute to `display:none` with height 0. The masthead shows the logo alone, with no gap.
- The board's hero copy ("The Marlowe", "Today at the Marlowe") belongs to other fields, not brand-stamped ones, so it stays.

## Known gaps (unverified or not done)

- **Not checked in WebKit, the builder, or on a real screen.** The only render check is the headless Chromium one above, on one board.
- **React widgets are not blanked.** LOGO v2, the hallway schedule and the HS/MS scenes paint a placeholder or decoration for an empty key (`|| 'every day a new adventure'`, the FALLBACK spread, `★ {tagline} ★`). Making a cleared tagline work there needs renderer changes.
- **The 30 hand-crafted menu-board shims ignore `hidden`.** These are the V5 shims in `signage/{qsr,menus-pos,bar}`. They still apply the `''` text, so the element is empty but keeps any padding or border it has.
- **The editor's "Brand this template" does not blank anything** (`brand-kit-actions.ts`, `applyBoardIdentity`). It has no record of what the brand owns, so it simply writes nothing for a cleared field.
- **The operator still has to click "Apply to templates"** to clear existing boards, the same as for any rebrand. New clones pick up the cleared state on their own.
- **Existing rows that already hold `''`** from older code paths will now count as "cleared" the next time someone applies the brand to templates.
