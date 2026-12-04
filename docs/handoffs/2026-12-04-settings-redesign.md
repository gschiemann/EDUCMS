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

## Phase 2 (R4, R5, R6, R8, decisions 6c and 10b) — what changed

Phase 2 sits on a merge of `origin/master` (dependency bumps). The owner's decisions were taken as the plan's recommendations.

### R6 — Organization → Screens (decisions 1c, 3b, 11a)

- New tab **Screens** under Organization, at `settings/screens` (`src/components/settings/cc/ScreensSettingsPage.tsx`). It holds: the player app installer (a full-width button to `/download/player`) with a QR code to the same address, drawn in the browser by a lazily loaded `qrcode`; three pairing steps and a link to Screens; the Screen PIN; LED poster defaults; and the note "Updates are managed by VenueOS".
- `settings/player` still opens and renders the same page (no redirect, so the address in old links and bookmarks is unchanged). The search jobs for the installer, the PIN and screen updates now land on `settings/screens`.
- **Screen PIN.** The card moved here from Organization profile unchanged. A location admin sees the section; whether they can change it is still the API's answer. No API permission was widened.
- **LED poster defaults** show only when the account has an LED wall: a screen whose hardware model is `novastar-taurus` or `goodview-ecbox3576`, a screen with its own canvas size, or a poster size already stored. The screen list is read once, with no interval.
- The per-screen "Automatic app updates" switch was not touched (decision 2 is held).

### R5 — fit to the customer type (decisions 4b, 9b, 12a)

- **Connections order.** "All" stays first, then the customer type's own integration: Staff sync for K-12, Point of sale for restaurants, bars, retail and fashion, Live video for sports venues and gyms. Point of sale is listed for every type.
- **Sports venues** get a "Scoreboard and sports data" section on Connections that links to Sports.
- **Privacy page.** The tab reads "Athlete and minor privacy" for a sports venue and a neutral name for other non-school types. A venue reads venue wording and gets no FERPA link; a school reads what it read before.
  - **The statement an administrator ticks was not reworded.** The API stores it with a version, so changing it in the web app would record consent to text the server does not hold. A venue sees a note under it: "This statement was written for schools and refers to a FERPA notice. Confirm it only if it is true for your organization."
  - **The owner's compliance owner should confirm the venue wording and decide whether venues need their own statement** (that is an API change with a new version).
- **Single-location accounts.** `SingleLocationProvider` (Settings layout) answers "one location, nothing above or under it". When true: the "Organization default" badge is hidden, Organization profile drops its "applies to N locations" module, Logo & colors drops the location count, and Point of sale drops the "Multiple locations" badge and the sentence about mapping stores. Emergency pages are not affected.
- **School-only pages opened by address.** Staff sync (Clever) opened by a non-school account stays reachable and reads a neutral description.

### Decisions 6c and 10b

- The "Advanced" area is now **Support & API**, with VenueOS support first and API keys & webhooks second. The area id in code is still `advanced`.
- The invite form opens on "email an invitation".

### R4 — pages on the kit

- **People (F-30).** A row is the person, the role, one status and one **Manage** button. Sign-in methods, access and every action open under it. The actions themselves are unchanged.
- **Point of sale.** Sections are `EditorSection`, the connection status is a `StatusPill`, "Sync now" is a kit `Button`, and connections are divided rows, not cards holding a card.
- **VenueOS support.** Buttons, fields and labels come from the kit; cards became divided sections; history uses `StatusPill`. The page lost its second heading (see R8).
- **Privacy, Screen PIN, LED poster defaults.** Card chrome replaced with `EditorSection`; kit buttons.
- **Class-level only** on Live video, API keys & webhooks, AI, Billing, Staff sync, Single sign-on, Logo & colors and My account: 44 px targets and the 12 px text floor (F-29). The password, two-step and passkey cards had classes changed and nothing else. Billing logic was not touched.
- The Emergency settings page was left alone.

### R8 — strings and the phone check

- Every string added in phase 2 is in en, es and zh; four hard-coded English labels on Live video moved into the catalogs. `check-i18n-parity` passes at 7,908 keys.
- New spec `tests/e2e/settings-audit.spec.ts`: 18 Settings pages × en, es, zh at the iPhone 15 profile. It fails a page for a control under 44 px, text under 12 px, a cut-off heading, label, button or tab, sideways page scroll, or a first control below the first screen. Links inside a sentence are exempt; text that is the customer's own value (a location name) is marked `data-user-value` and exempt. The Emergency page is measured and recorded, never failed.
- What the check found and phase 2 fixed: 42 px swatches, an 18 px "Clear address" button, 36 px copy and Clever buttons, 28–32 px Live video buttons, 32 px account buttons, 40 px links on the Settings home in es and zh, and VenueOS support, whose first control sat at 667 px of 659 in Spanish.
- **The spec is not wired into a CI workflow.** CI definitions need the owner's approval; it runs locally with the other e2e specs.

### Tests (phase 2)

- jest, Settings scope (59 suites): 615 passed.
- `settings-audit`: 54 of 54 in WebKit and 54 of 54 in Chromium.
- The twelve Settings-touching e2e specs: Chromium 102 passed; WebKit 98 passed, 4 skipped (three passkey tests and one USB test that skip themselves in WebKit).
- `tsc --noEmit` clean. Gates clean: i18n parity, mobile-perf, pill-rules (58 legacy, unchanged), inset serialization, taurus safety, request budget, font ceilings, bundle budget.

### Measurements (phase 2)

Bundle, all JS chunks: master 21,058,090 bytes, phase 1 21,069,338, phase 2 **21,086,594** (ceiling 21,218,000). Largest chunk 852,265 bytes, 199 KB gzipped, unchanged.

First control, WebKit at the iPhone 15 profile (659 px of page visible), en / es / zh:

| Page | en | es | zh |
|---|---|---|---|
| Settings home | 183 | 203 | 203 |
| Logo & colors | 218 | 276 | 199 |
| Profile | 337 | 354 | 337 |
| Locations | 199 | 199 | 234 |
| Screens | 274 | 310 | 274 |
| Privacy | 218 | 237 | 218 |
| People | 253 | 253 | 234 |
| Single sign-on | 358 | 358 | 325 |
| Connections | 277 | 277 | 277 |
| AI | 199 | 199 | 414 |
| Point of sale | 525 | 580 | 486 |
| Live video | 199 | 199 | 199 |
| Staff sync | 317 | 317 | 317 |
| Billing | 357 | 357 | 321 |
| VenueOS support | 559 | 599 | 500 |
| API keys & webhooks | 291 | 291 | 272 |
| My account | 287 | 287 | 287 |

## Phase 2b — R4 finished

One more commit after phase 2. No URL, role, API or Emergency-page change. On the password, two-step and passkey cards and on Billing, only markup and class names changed.

### Pages moved onto the kit

- **How.** Every hand-drawn button, text field, select and field label on these pages now takes its look from the kit: `Button`, `SelectInput`, or the kit's class exports (`settingsButtonClass`, `settingsControlClass`, `settingsLabelClass`, `settingsCheckRowClass`) where the element has to stay a native `<button>`, `<input>` or `<label>` because existing logic and tests hold on to it. Filled red buttons became the kit's outlined danger button.
- **Live video.** The "quick start" tile is gone: the page opens on an `EditorSection` with one primary button, "Add custom stream". Connections are divided rows with a `StatusPill`.
- **API keys & webhooks.** Kit buttons and fields. Webhook events are checkboxes, not a strip of pressable pills.
- **AI.** The key form and "AI boards" are sections of the page, not cards.
- **Billing.** The two remaining hand-drawn buttons use the kit; its sections and pills already did.
- **Staff sync, Single sign-on.** Kit buttons, fields and labels.
- **Logo & colors.** Kit buttons and field; the reset block inside "Apply to templates" lost its card.
- **My account.** One surface with divided sections (profile, sign-in and security, language, notifications, organization) in place of five cards holding three more. Password, two-step and passkeys are `EditorSection`s; their "On" marks are `StatusPill`s.
- **Connections.** The status filter is one `SelectInput`, not a row of pills.
- **LED poster defaults.** The presets are kit buttons.

### StatusPill wording

One word per state, sentence case, in en, es and zh.

- Kit defaults: Ready, Connected, Attention (also for "degraded"), Blocked, Not set up, External, Planned, Unsupported, Unknown.
- People: Limited; Required / Optional for the two-factor rule; On / Off for approval; Protected / Required / Unprotected for a person's sign-in, with the method names in words beside the pill; link state is Protected / Valid / Used / Expired / None, with the sentence beside it.
- Single sign-on: Enabled / Stored / Inactive. VenueOS support: Active / Waiting / None. Billing: Connected / Inactive for the payment service; "Past due" reads "Overdue".
- A count pill ("+2 locations") was left as it is; it is not a state.

### Clickable pills

`check-pill-rules` went from 58 in 34 files to **55 in 31**, and the baseline file was lowered with the tool's own `baseline` command. Gone: the webhook event chips, the Connections filter chips, the LED preset chips. The one left in Settings is on the Emergency page.

### Point of sale and VenueOS support lead with the action

- **Point of sale.** With nothing connected, the providers come first; once something is connected, the connections do. The "catalog sync is live" explanation moved to the end of the page.
- **VenueOS support.** With no access active, the form to give access comes first; "nobody has access" and the form's explanation sit under it.

### Tests (phase 2b)

- jest, Settings scope plus `components/ai` and `components/super` (66 suites): 671 passed. Seven assertions were updated to the new wording or the new control (select in place of a filter pill); none was removed.
- `settings-audit`: 54 of 54 in WebKit and in Chromium.
- The twelve Settings-touching e2e specs: Chromium 102 passed; WebKit 98 passed, 4 skipped (the same four that skip themselves).
- `tsc --noEmit` clean; i18n parity at 7,915 keys; mobile-perf, pill-rules, inset, taurus, request budget, font ceilings, bundle budget and rulebook clean.

### Measurements (phase 2b)

Bundle, all JS chunks: **21,041,632 bytes** (master 21,058,090; phase 2 21,086,594; ceiling 21,218,000). Largest chunk 852,265 bytes, 199 KB gzipped, unchanged.

First control, WebKit iPhone 15 profile, where it moved (en / es / zh):

| Page | before | after |
|---|---|---|
| Point of sale | 525 / 580 / 486 | 339 / 355 / 339 |
| VenueOS support | 559 / 599 / 500 | 330 / 330 / 311 |

Other pages are within a line of the phase 2 table. Two readings moved between runs with no layout change behind them (Locations in Spanish read 570 once, AI in Chinese 371 and 414): the check takes the first control present when the page first settles, so a late-loading list changes the number. Both stay inside the first screen.

## Review fixes (after phase 2b)

An independent review of phase 2b found two must-fix and six should-fix items. All are in one commit.

1. **LED poster defaults are read-only for a location admin.** `LedPosterStandardCard` now lets only SUPER_ADMIN and DISTRICT_ADMIN change the size, the same list as the Screen PIN card. Before phase 2 the section sat on a page only organization admins could open; on Organization → Screens a SCHOOL_ADMIN could edit it. Read-only roles still see a disabled Save and Reset in the card and no save bar. Pinned by jest (`is read-only for SCHOOL_ADMIN`) and by an e2e (`k12-local` with a NovaStar controller: both fields and every button disabled, no save bar, no write).
2. **Notifications name the area as it is now.** `notifications.server.supportRequestedBody`, `notifications.server.supportBreakGlassBody` and `customerConsole.support.none` say "Settings → Support & API → VenueOS support" (es "Soporte y API", zh "支持与 API"). The API strings in `support-access.service.ts` changed in wording only, with two assertions added to its spec. `notificationCopy.ts` reads the API text by pattern, so its two patterns now accept three forms: "Support access" (before 2026-10-26), "Advanced → VenueOS support" (until this change) and the new one. A stored row in either old form still reads and is shown with the current name; a test covers each.
3. **`settings-audit.spec.ts` takes the web origin from `helpers/e2e-origin`** instead of writing it. `e2e-origin-contract` passes in both engines.
4. **A link drawn as a kit `Button` goes through the unsaved-changes guard.** `inside-shell.ts` carries `GuardedNavigateContext`; the shell provides its `navigate`; `Button` with `href` calls it on a plain left click. A modified click, an `external` link and a `download` link are left to the browser. Outside Settings the context is null and the link is ordinary. Pinned by jest and by an e2e (type a PIN, click "Open Screens": the prompt appears, the PIN stays).
5. **Wording.** The default pill for "not configured" reads "Not set up" again. Spanish past due reads "Atrasado" (licence) and "Atrasada" (invoice); "Caducado" stays for expired. Chinese keeps "逾期", which means overdue and is distinct from "已过期" (expired).
6. **People: a closed row shows "Unprotected"** when two-step is required of that person and they have no method set up. The reason is in the pill's title and in screen-reader text. Not shown for a disabled account.
7. **Undo on the approval switch** uses `mutateAsync`, so the "undone" confirmation no longer depends on callbacks that are dropped when the section unmounts.
8. **Removed** `streamingSso.quickStartTitle` and `streamingSso.badgeOwnUrl` from en, es and zh.

### Tests (review fixes)

- jest, Settings scope plus `components/notifications` (69 suites): 755 passed. API `src/support-access` (4 suites): 119 passed.
- e2e, the twelve Settings specs plus `settings-audit` and `e2e-origin-contract`: Chromium 162 passed. WebKit 157 passed, 4 skipped, 1 failed: `settings-emergency.spec.ts` "desktop: shell header, §7.5 section order" read the section list before `emergency-setup` had rendered. Repeated three times it failed 2 of 21 in WebKit and is unchanged by this commit (no Emergency file is touched); the spec reads the list without waiting for the first section. It was left alone because the Emergency page and its tests are outside this work. A wait for `#emergency-setup` before the read would settle it.
- `tsc --noEmit` clean; i18n parity at 7,914 keys; mobile-perf, pill-rules (55 in 31), inset, taurus, request budget, font ceilings, bundle budget and rulebook clean.
- Bundle, all JS chunks: 21,042,883 bytes (phase 2b 21,041,632; ceiling 21,218,000). Largest chunk 852,265 bytes.

## Remaining

- **R4 leftovers.** Selectable tiles (POS providers, AI providers, the channel picker) and the dialogs on Live video and Point of sale are still drawn by hand: the kit has no tile or dialog. Icon-only buttons (delete, copy, close) are hand-drawn at 44 px: the kit has no icon button. The non-`applyOnly` branch of `BrandingSettingsCard.tsx` is not mounted anywhere and was not touched.
- **R5.** No SPORTS persona exists in the e2e mocks, so the venue paths (tab name, venue wording, the sports link, Live video first) are covered by jest only. Single-location hiding covers the places listed above, not every sentence in Settings.
- **R7 (Emergency page)** — not touched, by instruction. It holds the last clickable pill in Settings.
- **Compliance review** of the venue privacy wording and the school-worded statement (see R5).
- **Wire `settings-audit` into CI** if the owner approves.
- **One-word status wording** ("External", "Planned", "Overdue") is the model's choice; the owner may prefer other words. es and zh were not reviewed by a speaker.
- The dashboard chrome around Settings (top bar, tab bar) has 36 px buttons; the check scopes to Settings content and does not cover them.

## Not verified

- No real iPhone and no real Safari; WebKit here is Playwright's.
- Phase 2: the venue (SPORTS) paths were not seen in a browser, only in jest. The QR code was checked for being drawn, not scanned with a phone.
- Phase 2b: seven phone screenshots were looked at (My account, AI, Point of sale among them); the other pages and every desktop layout were checked by tests only. The customer console (`CustomerDetailView`, outside Settings) reads the same status strings, so it picks up the "Overdue" wording; it was not looked at.
- CI has not run on this branch. Only the settings-related e2e specs were run, not the whole e2e suite, and not `test:cross-browser`.
- One WebKit run in each of two full passes failed with "WebKit encountered an internal error" on a `page.goto`, in a different test each time; the same tests then passed 3 of 3 and 4 of 4 on repeat. Whether master shows the same flake was not measured.
- `eslint` is not clean in the shell files (refs read during render, set-state in effect) in the same style the files had before; web eslint is not a CI gate.
