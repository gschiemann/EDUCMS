# Settings redesign — handoff (2026-12-04)

Branch `claude/settings-redesign`, cut from `origin/master` at `c010c31ea`. Not pushed, not merged, not deployed. Nothing here is on a customer's screen: treat every "works" below as "passes the mocked e2e in Chromium and WebKit", not as a production claim.

## Phase 1 (R1, R2, R3) — what changed

### R1 — one component kit

New file `apps/web/src/components/settings/shell/kit.tsx`, exported from `shell/index.ts`.

| Piece | What it is |
|---|---|
| `Button` | `variant` primary / secondary (default) / danger; `loading`, `icon`, `href`, `external`, `fullWidthOnPhone`. 44 px tall on a touch screen, 36 px with a mouse at desktop width. 13 px text. |
| `Field` | label, control, help, error. A render prop hands the control its `id`, `aria-describedby` and `aria-invalid`. Label 13 px, help and error 12 px. The error is `role="alert"`. |
| `TextInput`, `TextArea`, `SelectInput` | the controls a `Field` takes; 44 px, 13 px text. `SelectInput` draws its own chevron so WebKit and Chromium look the same. |
| `ToggleRow` | a labelled `role="switch"` with a 44 px target. |
| `SettingsKitScope` | sets the two colour variables the kit reads (see the red-brand rule). The shell wraps every Settings page in it. |
| `useApplyNow` (`shell/apply-now.ts`) | applies a switch or select at once, with a toast and Undo. |

`StatusPill` (in `primitives.tsx`) stays the only status chip. Its doc comment now says so. Wording per state is still passed by some callers through `label`; making those one word each is phase 2 (R4), because it touches every page.

**The red-brand rule (decided here).** A primary button is filled with the tenant's brand colour. A danger button is never filled: white, red text, red border. So the two differ in shape, not only in hue. When the brand colour itself reads as red (hue 340°–20°, saturation ≥ 45 %, lightness 25–65 % — `readsAsDanger` in `kit.tsx`), `SettingsKitScope` switches the primary fill to ink (`#0f172a`) for Settings only. The rest of the dashboard keeps the brand colour. Covered by the e2e test "a red brand colour does not make Save look like Delete" and by `kit.test.tsx`.

### R2 — one shell

`SettingsShell.tsx` and `SettingsIndex.tsx` were rewritten; `SettingsTabs.tsx` is deleted.

- **Desktop:** the six-area rail, with the open area's pages nested under it. No tab strip, no breadcrumb. Two navigation layers: the dashboard sidebar and the rail. One `h1`, which is the page you opened.
- **Phone:** one row — back arrow, title, search icon. Under it the area's pages as a select when the area has more than one. No workspace card.
- **Title once.** `EditorHead` inside the shell draws only its description and badge (`data-testid="settings-page-lead"`), not a second title. Pass `showTitle` where the page title and the shell title differ on purpose (`OrganizationPage` does).
- **Details button and drawer removed.** What they held (`page.context`) is at the end of the page in a closed "More about this page" disclosure, followed by one Activity link.
- **Save bar** appears only when something is unsaved, saving or failed. "No changes" is gone.
- Every URL still resolves; the registry and its `matches` aliases are untouched. Roles, areas and who sees which tab are untouched.

Three things differ from the brief's wording. The Lead should accept or reject each:

1. **Activity link text is "See {area} activity", not "Activity for this page".** The Activity log filters by category, not by page, so the link opens `/audit?category=…` for the area. Saying "for this page" would claim more than the log can show. `audit/page.tsx` now reads `?category=`.
2. **On a phone, when the page select is shown, the header names the area** ("Organization") and the select names the page ("Logo & colors"). Otherwise the page name would be written twice, 60 px apart. The content region still carries the page name as its accessible name.
3. **`page.context` was kept, closed, at the page end** rather than dropped, because several pages put real content there (per-alert readiness, seat counts).

### R3 — one save rule

- `SettingsShellContext.tsx` gained **save participants**: `useSettingsSave(id, { dirty, saving, onSave, onDiscard })`. A card that calls it inside the shell gets `managed: true` and draws no Save button of its own; its work shows in the shell's one Save / Discard bar and is covered by the unsaved-changes guard (rail, phone back, in-page links, browser close, `registerUnsavedWork`).
- `saveAll` runs every dirty part and rejects if any fails. The bar then reads "Not saved…" with **Try again**, the failing field shows the server's message, and the typed text is kept. "Save and continue" in the leave prompt stays on the page when the save fails.
- Moved onto it: `BrandVoiceCard` (fully on the kit), `ScreenPinCard`, `LedPosterStandardCard`, `AiKeyCard`.
- Apply-at-once: the content-approval switch in `PeopleAccessEditor.tsx` now goes through `useApplyNow` — toast, and Undo that puts the previous value back.

### Tests

- New: `shell/__tests__/kit.test.tsx`, `shell/__tests__/SettingsShell.save-rule.test.tsx` (includes failing saves), `tests/e2e/settings-shell.spec.ts`.
- Changed because they asserted the old layout: `PlayerSettingsPage.test.tsx` (title → lead text), `settings-quick-fixes.spec.ts` (Details button and tab strip → page-end disclosure, page select, rail pages), `settings-emergency.spec.ts` (context modules open from the disclosure, not a drawer). No assertion about behaviour was removed.

### Measurements

WebKit, iPhone 15 profile (393 × 659 visible), persona `k12-org`. Top edge of the first control a person can operate, in px. "Before" is from the review that led to this work.

| Page | Before | After |
|---|---|---|
| People | 436 | 253 |
| Logo & colors | 460 | 218 |
| Player | 514 | 266 |
| Plan & billing | 547 | 357 |
| Point of sale | 736 | 636 |
| Emergency | 1044 | 648 |

Others, after only: organization 337, locations 199, sports 218, SSO 357, connections 277, AI 199, live video 199, developer 291, support access 637. No page scrolls sideways (393 / 393).

Emergency (648) and support access (637) are inside the first screen by about 10 px. That is the shell's share; the rest is the page's own content, which phase 1 was told not to touch.

Bundle, production build, `check-bundle-budget.cjs`: total 21,058,090 → 21,069,338 bytes (+11,248); largest chunk 852,265 bytes and 199 KB gzipped, both unchanged. Passes.

A bundle trap worth knowing: `primitives.tsx` must stay imported by `SettingsShell.tsx` (there is a bare `import './primitives'` with a comment). Without it each of 20 page chunks carries its own 9 KB copy and the total goes over the ceiling.

### Screenshots

These are in the session scratchpad, which is not durable. Copy them out if they are wanted.

- Before: `/tmp/claude-0/-home-user-EDUCMS/444616ee-cd66-508b-acce-14cae8646c24/scratchpad/settings-review/`
- After: `/tmp/claude-0/-home-user-EDUCMS/444616ee-cd66-508b-acce-14cae8646c24/scratchpad/redesign/shots/webkit-phone/` and `/tmp/claude-0/-home-user-EDUCMS/444616ee-cd66-508b-acce-14cae8646c24/scratchpad/redesign/shots/webkit-desktop/` (15 pages each, plus `save-bar-dirty.png` and `save-bar-failed.png`, and `measure.json`)

## How to move a page onto the kit

1. **Buttons.** Replace each hand-written `<button className="…">` with `<Button>`. Pick the variant by meaning: `primary` for the one action that completes the page's job, `danger` for something that removes or revokes, the default for everything else. A link that looks like a button is `<Button href>`. Delete the page's own height, radius and font-size classes.
2. **Fields.** Wrap each label + input + hint + error in `<Field label help error>{(p) => <TextInput {...p} … />}</Field>`. Do not write a `<label>` or an error paragraph by hand.
3. **Text that needs Save.** Call `useSettingsSave('<unique-id>', { dirty, saving, onSave, onDiscard })`. `onSave` must reject when the save fails. Render the card's own Save button only when `managed` is false (the card is used outside the shell). If the page already passes `save` to `SettingsPageFrame`, keep that and remove any card-level Save.
4. **Switches and selects that need no Save.** Use `ToggleRow` or `SelectInput` with `useApplyNow({ message, apply, undo })`. Leave `undo` out only when the API cannot reverse the change.
5. **Status.** Use `StatusPill` with its `kind`. Do not build a chip.
6. **Title.** Do not repeat the page title. `EditorHead` already drops it inside the shell.
7. **Strings** go in `en.json`, `es.json` and `zh.json` together; run `node apps/web/tools/check-i18n-parity.cjs`.
8. **Check** in WebKit at the iPhone 15 profile and at desktop width: add the page to `AREA_HOMES` in `tests/e2e/settings-shell.spec.ts` if it is where an area opens.

`BrandVoiceCard.tsx` is the worked example for steps 1–3; the approval switch in `PeopleAccessEditor.tsx` for step 4.

## Left for phase 2

- **R4** — move the remaining pages onto the kit. Most still draw their own buttons and fields. `check-pill-rules` still counts 58 legacy pills in 34 files.
- **R5, R6, R8** — not started.
- **R7 (Emergency page)** — not touched, by instruction. Its first control is at 648 px on the phone.
- **StatusPill wording** — callers still pass their own `label`; one word per state needs a pass over every page.
- **Other switches** — only content approval uses `useApplyNow`. The panic-permission switch has a confirm step and was left alone (emergency-adjacent).
- **My account** is outside the shell and unchanged.
- **`page.context`** — decide per page whether its content belongs in the page body or can go.
- es and zh strings added here were written by the model and not reviewed by a speaker.

## Not verified

- No real iPhone and no real Safari; WebKit here is Playwright's.
- CI has not run on this branch. Only the settings-related e2e specs were run, not the whole e2e suite, and not `test:cross-browser`.
- One WebKit run in each of two full passes failed with "WebKit encountered an internal error" on a `page.goto`, in a different test each time; the same tests then passed 3 of 3 and 4 of 4 on repeat. Whether master shows the same flake was not measured.
- `eslint` is not clean in the shell files (refs read during render, set-state in effect) in the same style the files had before; web eslint is not a CI gate.
