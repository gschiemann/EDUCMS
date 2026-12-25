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

## Phase 3 (to spec), 2026-12-05

Two branches, both cut from master and merged with master at cf70ec18c (after #394, #397 and #401):

- `claude/settings-to-spec`: everything below except the Emergency page.
- `claude/settings-emergency-kit`: the Emergency setup page (R7). It is a life-safety surface, so it is its own pull request and waits for the owner's go, a different-vendor review and an on-glass drill. It changes presentation only.

### The kit gains Tile, Dialog and IconButton (`components/settings/shell/kit.tsx`)

- **IconButton**: an icon-only button. Its `label` is required (it becomes the `aria-label` and the tooltip). It is 44 px wherever a finger is the pointer and 36 px only for a mouse at desktop width. Tones are `neutral` and `danger` (an outline, never filled). `loading` shows a spinner.
- **Tile**: one option among several. With `kind="button"` it is a pressable card; with `kind="radio"` it is a card around an sr-only radio, used inside a `role="radiogroup"`. It takes a title, a description, media, status tags and a `footer` that sits outside the pressable part (so a link in it is not nested in a label or a button). The `done` state disables it and shows a check.
- **Dialog**: the one modal. It has `role="dialog"` and `aria-modal`. It focuses the first control on open, keeps Tab and Shift+Tab inside, closes on Escape (only while focus is inside, so an `appConfirm` on top of it takes Escape first), returns focus to the opener, and hides the phone tab bar (`useOverlayLock`). The close button is a named IconButton, and `closeLabel` is required. It is a bottom sheet on a phone and centred from `sm` up.

### Pages moved onto them

- **Point of sale**: provider cards are Tiles with status tags (master's "sign-in not set up here" and "test mode" states are tags too). The connect flow is a Dialog, fields are kit inputs, disconnect is a named IconButton, and the webhook secret reveal uses kit buttons.
- **Live video**: the connect dialog and the channel picker are Dialogs, preset channels are Tiles, and disconnect and remove are named IconButtons ("Disconnect {name}", "Remove {name}").
- **AI**: provider choice is a radiogroup of radio Tiles, with master's per-vendor feature line in each description and "Get a key" in the footer. Show/hide key is an IconButton with `aria-pressed`.
- **Icon buttons**: SSO copy, MFA copy (was 16 px with no padding), passkey rename and remove (were 32 px) and People remove-user (34 px on desktop) use IconButton and keep their names and test ids.
- **Locations remove** is left as it is: it turns into its own confirm button and closes on blur, which IconButton does not model.

### Other changes

- **Primary buttons follow the red-brand rule everywhere in Settings.** Fifteen buttons (home, organization, locations, people, developer, branding, billing) and AI's Test and save painted `var(--brand-primary)` inline. That skipped the kit's swap to ink for a red brand. They now take the kit primary colour.
  - `shell/__tests__/no-inline-brand-fill.test.ts` walks the Settings and Account sources and fails if the inline fill comes back.
  - Emergency setup is outside that check; its one inline fill is removed on the emergency branch.
- **BrandingSettingsCard** is the reset action alone. Its only caller is the reset row under the wizard on /settings/branding (`<BrandingSettingsCard />`). The full card, the slim card, the apply-to-templates row and the logo thumbnail were reachable only through props no caller passed.
  - Those layouts and their 17 unused `brandingCard.*` keys are gone.
  - The mount was checked twice: by the module-graph reach check and by grep for `<BrandingSettingsCard`.
- **Sponsor and ad tools.** Connections ends with "Sponsor and ad tools are not available yet." (`connections-sponsors`). `/settings/monetize` and `/settings/integrations/monetization` land on that line. Searching ads, sponsor, monetization or revenue finds it (job `sponsorAds`, en/es/zh).
- **A sports venue in the e2e mocks.** The SPORTS persona is "Lakeshore Sports Complex", as an organization and as a single location. `tests/e2e/settings-venue.spec.ts` pins these, each against a school or a restaurant for contrast:
  - the venue privacy tab name, in the rail and in the phone page select;
  - the venue wording, with no FERPA link and the note that the statement was written for schools;
  - Live video right after All in Connections, plus the Sports section;
  - search for "scoreboard";
  - the monetize address landing on its line.

### Emergency setup (branch `claude/settings-emergency-kit`, presentation only)

No alert setting, API call, readiness rule or safeguard changes. No trigger, clear or drill control is touched.

- **Alerts off leads with its action.** While alerts are off, the on/off card comes first: the state, one sentence and "Turn on emergency alerts". It is one keyed element in both places, so turning alerts on moves it to its usual place without a remount, and its confirmation line stays. The on-state section order pinned by `settings-emergency.spec.ts` is unchanged, and the off-state order is now pinned too.
- **The floor-plan chips are a labelled select.** They were the last clickable pill in Settings; the pill baseline is now 54 in 30 files.
- **Links and controls are 44 px on touch.**
  - The practice, history, add-plan and choose-people links are kit buttons, and choose-people uses the kit primary instead of an inline brand fill.
  - The on/off and Live/Drill controls are 44 px wherever a finger is the pointer. The emergency status colours are unchanged.
- **Plain words** (en, es, zh):
  - the on/off section title is now "Emergency alerts on or off" (was "Emergency capability");
  - the description says "the people you allow" instead of "operators";
  - the off state points to the button "at the top of this page".

Left for the owner (logic, not presentation): one readiness verdict across the page, the home card and the menu; hiding "Apply to all current locations" for a single-location account (hiding it changes which call can be made); and the Landscape/Portrait control in `PanicContentEditor` (its containment test pins the layout).

### Tests (phase 3)

The e2e run used one build of both branches merged together (to-spec plus emergency, on master cf70ec18c), to save a build on a tight disk.

- jest, Settings scope plus `components/emergency`, `components/ai`, `components/sports` and `components/support-access` (62 suites): 689 passed.
- `tsc --noEmit` clean.
- e2e on the twelve Settings specs plus `settings-audit` and `settings-venue`:
  - Chromium: 166 passed.
  - WebKit: 162 passed and 4 skipped (the same four that skip themselves).
- e2e on the Emergency-path suite (`emergency-path`, `emergency-drill-paint-proof`, `emergency-instant-board`, `player-native-dual-video`, `player-offline-lazy-renderer`): 48 passed in Chromium and 48 passed in WebKit.
- Gates clean:
  - i18n parity at 8,035 keys;
  - mobile-perf, inset and taurus;
  - pill-rules: 54 in 30 with both branches, 55 in 31 on `claude/settings-to-spec` alone;
  - request budget, font ceilings, bundle budget and rulebook.

### Measurements (phase 3)

Bundle, sum of every JS chunk in `.next/static/chunks`:

| Build | Bytes |
|---|---|
| master cf70ec18c | 21,119,678 |
| both branches merged | 21,130,027 |
| Difference | +10,349 (+0.05%) |

Largest chunk: 0.81 MB, 199 KB gzipped, unchanged.

Phone screenshots (WebKit, iPhone 15 profile, mocked API) are on the lead's machine, not in the repository:

- Point of sale, with the connect dialog open as a bottom sheet;
- AI (radio Tiles);
- Live video;
- Connections;
- the venue privacy page;
- Emergency with alerts off (the on/off card first) and with alerts on;
- My account.

## Remaining

- **Owner items.**
  - Decision 2 (per-screen update controls) is held.
  - Wiring `settings-audit` into CI.
  - A compliance review of the venue privacy wording and the school-worded statement.
  - The Emergency items listed under phase 3.
  - The POS store-mapping panel for a single-location account (commerce logic).
- **Emergency setup** ships only with the owner's go: a different-vendor review, then an on-glass drill on a bench screen.
- **`PanicContentEditor`** is not on the kit (it is part of the Emergency surface).
- **One-word status wording** ("External", "Planned", "Overdue") is the model's choice. es and zh were not reviewed by a speaker.
- **"Update branding"** keeps its name because it opens the whole branding editor, not only the logo.
- **The dashboard chrome around Settings** (top bar, tab bar, the closed side menu not being inert) is outside Settings and was not touched.

## Not verified

- No real iPhone and no real Safari; WebKit here is Playwright's.
- Phase 2: the venue (SPORTS) paths were not seen in a browser, only in jest. The QR code was checked for being drawn, not scanned with a phone.
- Phase 2b: seven phone screenshots were looked at (My account, AI, Point of sale among them); the other pages and every desktop layout were checked by tests only. The customer console (`CustomerDetailView`, outside Settings) reads the same status strings, so it picks up the "Overdue" wording; it was not looked at.
- CI has not run on this branch. Only the settings-related e2e specs were run, not the whole e2e suite, and not `test:cross-browser`.
- One WebKit run in each of two full passes failed with "WebKit encountered an internal error" on a `page.goto`, in a different test each time; the same tests then passed 3 of 3 and 4 of 4 on repeat. Whether master shows the same flake was not measured.
- `eslint` is not clean in the shell files (refs read during render, set-state in effect) in the same style the files had before; web eslint is not a CI gate.
- Phase 3: the e2e ran on the two branches merged together, not on each branch alone. Each branch alone passed `tsc` and the Settings jest scope. Nine phone screenshots were looked at; three were read closely (the POS dialog, AI and Emergency off).
