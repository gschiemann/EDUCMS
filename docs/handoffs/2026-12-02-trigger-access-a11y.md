# Alert trigger: who sees it, which content counts, and keyboard and assistive-tech access

Branch `claude/trigger-access-and-a11y`. Life-safety CHANGE class: different-vendor review, the owner's go, an on-glass drill before merge.

## Situation

Four gaps on the paths that send and end an alert:

1. **Who sees the desktop trigger.** The sidebar's red "Emergency" button (the desktop's only trigger; the phone header's is `md:hidden`) was wrapped in `<RoleGate allowedRoles={['admin']}>`. Staff an administrator had deliberately given alert authority (`canTriggerPanic`) saw no trigger on a desktop, while the server would have accepted their alert and the phone header and `/panic` already followed the capability.
2. **Which content counts.** The sidebar and the phone header decided "trigger or Set up alerts" from three of the six types (Lockdown, Weather, Evacuate), landscape only, and `GET /tenants` returned only those three playlist fields. A school that set up only Hold, Secure or Medical, or only a portrait board, was told to set up alerts it already had.
3. **The desktop trigger window was not a dialog for assistive tech.** No dialog role, no initial focus, no focus trap, no Escape, the alert types said nothing about which one was chosen and had `outline-none`, and the "alert sent" announcement for "Send another alert" was spoken by a live region inside the window that closes in the same commit.
4. **`/panic`.** The hold buttons had `outline-none`; the page locked zoom (`maximumScale: 1`, `userScalable: false`); a screen reader, switch control or voice control activates a button with one click and no press of its own, so the 3-second hold could not start from them. And two follow-ups on the typed confirmation: a word typed in DRILL stayed in the field when the mode switched to LIVE (leaving the LIVE button enabled), and the field's screen-reader label in DRILL named the live button.

## What changed

- `apps/web/src/lib/emergency-content.ts` (new): `hasAlertContent` counts all twelve fields (six types, landscape and portrait); `showsAlertTrigger(tenant, canSetUpAlerts)` is the chrome's one rule. Someone who can open Emergency settings sees "Set up alerts" until any content exists; delegated staff (who cannot open those settings) always get the trigger — every type already shows its standard wording without content of its own.
- `apps/api/src/tenants/tenants.controller.ts` `getTenantInfo`: selects the other nine playlist fields (same tenant-scoped `where: { id: tenantId }`).
- `apps/web/src/components/layout/Sidebar.tsx`: the emergency block renders on `hasPanicAuthority(user)` instead of the admin role; both chrome surfaces (`Sidebar`, `TopToolbar`) use `showsAlertTrigger`.
- `apps/web/src/lib/emergency-capability.ts`: `hasPanicAuthority` refuses `RESTRICTED_VIEWER` whatever the flag, as the API does (`rbac.guard.ts` `@AllowPanicBypass` branch, `panic-device.policy.ts`). The old unit test asserted the opposite; it now asserts what the server does.
- `apps/web/src/components/emergency/EmergencyTriggerModal.tsx`: `role="dialog"`, `aria-modal`, named by its title; the shared `useBottomSheet` gives initial focus (the close button), the focus trap, focus return and the overlay lock the modal already held; Escape closes it except while the alert is being sent; while "Choose screens" is open on top, Escape and Tab belong to the picker (`paused`). Alert types: `type="button"`, `aria-pressed`, a visible 3 px focus outline. Switching LIVE and DRILL empties the typed word. In DRILL the field's label is "Type {word} to confirm, then press Enter or Start Drill" (en, es, zh). New optional `announceOutcome` prop: the overlay's "Send another alert" passes its own announcer, rendered in the overlay, so "Drill started: …" / "Sent: …" is spoken after the window closes.
- `apps/web/src/hooks/use-bottom-sheet.ts`: optional `paused` (read at key time, synced in a layout effect).
- `apps/web/src/components/emergency/HoldAlternative.tsx` (new) and its use in `apps/web/src/app/panic/page.tsx` and `PanicActiveAlertsSheet.tsx`: a click that ends no pointer or key press of its own on that button arms a confirmation (`role="alertdialog"`). It names the type, the screens and LIVE or DRILL as they were when it was armed; focus starts on Cancel; its Confirm is `aria-disabled` and does nothing until the same 3 seconds have passed (the button and the guard inside `take()`); Cancel and Escape close it with nothing sent; it withdraws itself after 30 s unanswered; Confirm calls the page's own send (the same credential check, request and audit row as a completed hold). A finger, a mouse and Space / Enter still hold, and their own click never arms, however long the press lasted (the release renews it). The scrim takes no action.
- `/panic`: a 3 px focus outline on the hold buttons (an outline, since their inline box-shadow would hide a ring); `apps/web/src/app/panic/layout.tsx` allows pinch-zoom (`maximumScale: 5`, `userScalable: true`); every hold button keeps `touch-action: none` and pointer capture.
- i18n: `emergency.drill.confirmAria`, `emergency.holdAlt.*`, and the three hold buttons' labels now mention the second step — en, es, zh.
- `apps/api/src/emergency/CLAUDE.md` safeguards 5 and 8 record the above.
- Tests: `EmergencyTriggerModal.a11y.test.tsx`, `HoldAlternative.test.tsx`, `sidebar-trigger-access.test.tsx`, `emergency-content.test.ts`, `panic-page.test.tsx` section 9, `tenants.emergency-enabled.spec.ts`, and the e2e `tests/e2e/emergency-trigger-keyboard.spec.ts`. One pinned class string in `panic-page.test.tsx` 8.1 was updated for the one deliberate class change (outline-none to the focus outline); the assertion is still exact.

## Evidence

Commands run from `apps/web` unless noted (Jest with `-w 1`).

**Red first** — the new and changed tests against `origin/master` sources (tests kept, sources and catalogs reverted, the two new modules removed):
`npx jest -w 1 src/components/emergency/__tests__/EmergencyTriggerModal.a11y.test.tsx src/app/panic/__tests__/panic-page.test.tsx src/components/layout/__tests__/sidebar-trigger-access.test.tsx src/lib/__tests__/emergency-capability.test.ts src/lib/__tests__/emergency-content.test.ts src/components/emergency/__tests__/HoldAlternative.test.tsx src/components/emergency/__tests__/emergency-confirm-input.test.tsx`
→ **25 failed, 137 passed** (162), 2 suites unable to load (the new modules). Failing: every dialog, Escape, focus-trap and aria-pressed case; both mode-switch cases and the drill label; "Send another" spoken; delegated staff (trigger and pill); Hold-only, Secure-only, Medical-only, portrait-only; the RESTRICTED_VIEWER case; `/panic` 9.1–9.4, 9.6, 9.7; 8.1. Passing on master as controls: administrator sees the trigger, staff without the grant see nothing, an administrator with no content sees "Set up alerts", 9.5 (short presses send nothing; a full keyboard hold sends once), and the whole `emergency-confirm-input.test.tsx` suite.
API (from `apps/api`): `npx jest -w 1 src/tenants/tenants.emergency-enabled.spec.ts` on master's controller → **1 failed, 8 passed**.

**Green**: `npx jest -w 1 src/components/emergency src/app/panic src/components/layout src/lib/__tests__/emergency-capability.test.ts src/lib/__tests__/emergency-content.test.ts` → **29 suites, 400 tests passed** (402 after the follow-up in the E2E section); the other suites that import the changed modules (`ai-boards-ui`, `AppToaster.zindex`, `prohibited-language`) → 33 passed. API spec → **9 passed**.

**Negative controls** (one mutation at a time, the named test file re-run, then restored):

| Mutation | Result |
|---|---|
| mode switch keeps the typed word | 2 failed (both mode-switch cases) |
| content check back to the old three fields | 4 failed (Hold, Secure, Medical, portrait-only) |
| sidebar back to administrator roles only | 3 failed (delegated trigger, delegated pill, delegated no-content) |
| `take()` without its time check | 1 failed (hook: take before 3 s) |
| Confirm ready at once | 1 failed (`/panic` 9.1) |
| overlay passes no announcer | 1 failed ("Send another" spoken) |
| Escape closes while sending | 1 failed |
| DRILL label = LIVE label | 1 failed |
| RESTRICTED_VIEWER flag honoured | 1 failed |

**Gates**: `check-i18n-parity` OK (7710 keys); `check-inset-serialization` 0 confirmed; `check-mobile-perf` clean; `check-request-budget` OK (no new periodic call); `check-tenant-isolation` OK (0 unscoped); `check-env-declared` and `generate-env-docs --check` OK (no new variable); `check-rulebook` PASS. ESLint on the 16 touched files: 33 findings against master's 35 for the same files — no new `jsx-a11y` or `react-hooks` finding.

E2E results are in the section below.

## Investigation 1 — why the product failed

- The sidebar trigger predates delegated authority and kept its role gate when `emergency-capability.ts` became the one answer for the phone header and `/panic` (2026-09-01); the desktop was the surface left behind.
- "Has content" was written when only three types existed; the three newer types and the portrait twins were added to the schema, the settings page and the readiness service, but neither the chrome check nor `GET /tenants` grew with them.
- The trigger modal was built as a styled overlay; the dialog behaviour lived in `useBottomSheet`, written later for mobile sheets and never applied to it.
- The hold was designed for touch; the keyboard hold was added (WCAG 2.1.1) but an activation with no press of its own was never considered.

## Investigation 2 — why our system let it reach a customer

- No test rendered the Sidebar for a non-admin with the flag; the capability module's tests were pure and could not see a surface that did not call it.
- No test covered a school with only Hold, Secure or Medical content; the e2e fixtures all set `panicLockdownPlaylistId`.
- The accessibility check (`apps/web/scripts/a11y-audit.ts`) runs axe on page loads; a modal that opens on click, a focus trap and a hold gesture are outside what it sees. The `/panic` zoom lock was recorded there as a warning and left.
- The emergency e2e suite drives the trigger with a mouse and `locator.fill`; nothing drove it by keyboard alone or by an activation without a press.

## E2E

Final build: `NEXT_PUBLIC_API_URL=http://api.invalid/api/v1 pnpm run build` in `apps/web` (exit 0), served prebuilt (`E2E_PREBUILT=1`, `CI=true`, 2 workers, 0 retries). One command per engine:

`npx playwright test --project=<engine> --workers=2 --retries=0 tests/e2e/emergency-trigger-keyboard.spec.ts tests/e2e/emergency-confirm-input.spec.ts tests/e2e/emergency-targeting.spec.ts tests/e2e/emergency-path.spec.ts tests/e2e/emergency-drill-paint-proof.spec.ts tests/e2e/emergency-instant-board.spec.ts tests/e2e/player-native-dual-video.spec.ts tests/e2e/player-offline-lazy-renderer.spec.ts`

| Spec | Chromium | WebKit |
|---|---|---|
| `emergency-trigger-keyboard` (new) | 5 passed | 5 passed |
| `emergency-confirm-input` | 2 passed | 2 passed |
| `emergency-targeting` | 44 passed | 44 passed |
| `emergency-path` | 27 passed | 27 passed |
| `emergency-drill-paint-proof` | 3 passed, 1 skipped | 4 passed |
| `emergency-instant-board` | 6 passed | 6 passed |
| `player-native-dual-video` | 9 passed | 9 passed |
| `player-offline-lazy-renderer` | 3 passed | 2 passed, 1 skipped |
| **Total** | **99 passed, 1 skipped, 0 failed** | **99 passed, 1 skipped, 0 failed** |

The two skips are the specs' own per-engine conditions, unchanged by this branch (the only e2e file this branch touches is the new one). The Chromium run used the machine's installed headless shell through a scratch config that was not committed.

What the new spec proves in a real browser, both engines: an administrator whose school has only a portrait Secure board gets the trigger; delegated staff open the window, operate it and send a drill with the keyboard alone, the window is a named dialog that holds focus and closes on Escape, and a word typed for a drill leaves LIVE disarmed after the switch; on `/panic` the viewport allows zoom, the hold buttons keep `touch-action: none` and show a focus outline, and Space held 3 s sends the drill; a click with no press arms the confirmation, which sends nothing until 3 s have passed and then sends once; the all-clear has the same path.

**Follow-up in this resume (a hold's release owns its own click).** The press-tail window was measured from the press only, so a finger kept on "Hold to send all-clear" after the hold completed and the send failed, lifted more than 5 s after it went down, opened the confirmation. Nothing could be sent from it without its own 3 s wait and Confirm, but the window was unexpected. The release now renews the press (`noteRelease`, called from pointer-up and key-up on every hold button).
- Red: `npx jest -w 1 src/app/panic/__tests__/panic-page.test.tsx -t "9\."` before the wiring → **1 failed (9.8), 8 passed**.
- Green: `npx jest -w 1 src/components/emergency src/app/panic src/components/layout src/lib/__tests__/emergency-capability.test.ts src/lib/__tests__/emergency-content.test.ts` → **29 suites, 402 tests passed**.
- Negative control: `noteRelease` made a no-op → `HoldAlternative.test.tsx` **1 failed, 4 passed**; restored → 5 passed.
- ESLint on the three files touched: 9 findings, none on a changed line (all on lines this branch did not write).

## Risk

- **The arm-then-confirm path is a second way to send.** It is no weaker than the hold: two deliberate acts on two controls at least 3 seconds apart, the second on a control that names the alert, the screens and the mode; the same send function, credential check and audit row. It opens only for a click that ended no press on that button; touch, mouse and keyboard users see exactly what they saw before.
- **Pinch-zoom on `/panic`.** A pinch made with a second finger while one finger holds is decided by the browser; if it cancels the hold, nothing is sent and the button resets (`pointercancel`), the same outcome as lifting the finger. A touch that starts on a hold button is never taken for a pan or zoom (`touch-action: none`).
- **A RESTRICTED_VIEWER with the flag** no longer sees emergency controls in the web app; the API already refused them on every emergency route.
- **Delegated staff in a school with no content of its own** now see the trigger; the manifest's fallback board shows each type's standard wording, as it always did for `/panic`.
- `GET /tenants` returns nine more playlist ids of the same kind it already returned.

## Rollback

Revert the merge commit. No schema change, no migration, no environment variable. The API change is additive fields in one read; an older web build ignores them.

## Unverified

- **Real screen readers.** Nothing here ran VoiceOver, TalkBack, Switch Control or Voice Control. The e2e proves the arm path for an activation that sends a click with no pointer or key press (an `element.click()`). What each assistive technology actually dispatches is the open question:
  - iOS VoiceOver (Safari): a double-tap may be delivered with synthesized pointer events. If it is, the click reads as the end of a short press and does NOT arm; the operator then needs VoiceOver's double-tap-and-hold (pass-through) for 3 seconds, which is the hold itself. Test both on a real iPhone and record which happens.
  - Android TalkBack (Chrome): a double-tap is expected to arrive as a click without a press (arms the confirmation). Test on a real phone.
  - macOS VoiceOver (Safari and Chrome) on the desktop trigger window: the dialog's name, "toggle button, pressed / not pressed" on the types, the DRILL field label, and "Drill started: …" after "Send another alert".
  - iOS Switch Control and Voice Control ("Tap Lockdown") on `/panic`.
- The real-device pinch-zoom on `/panic` and that a hold still completes on an iPhone and an Android phone after zooming.
- The a11y audit's `/panic` meta-viewport warning should disappear; `apps/web/scripts/a11y-warning-baseline.json` `warningBaseline` can then be ratcheted down from the CI measurement (not run here: it needs the seeded database).
- `docs/compliance/ACR-DRAFT.md` (1.4.4 row) still describes the `/panic` zoom lock; updating that draft is left to its owner.
- Deployed behaviour: nothing here is on master or deployed.

## Drill steps (on-glass, bench screens or a test tenant only — never LIVE)

Preconditions: a test tenant with one bench screen paired and showing ordinary content; Hold content configured and no other type (or note what is configured); three accounts: an administrator, a CONTRIBUTOR with "can send alerts", a CONTRIBUTOR without it.

1. Desktop, Chrome and Safari. Sign in as each account in turn on `/[school]/screens`:
   - administrator: red "Emergency" in the sidebar (Hold-only content);
   - delegated CONTRIBUTOR: red "Emergency";
   - CONTRIBUTOR without the grant: no emergency block at all.
   In a tenant with no alert content at all, the administrator sees "Set up alerts" and the delegated CONTRIBUTOR sees "Emergency".
2. As the delegated CONTRIBUTOR, keyboard only: Tab to "Emergency", Enter. The window opens with focus inside; Tab and Shift+Tab never leave it; Escape closes it and focus returns to "Emergency". Enter again.
3. Choose Drill (Enter on the switch). Tab to Lockdown: a white outline is visible; Enter selects it. Type LOCKDOWN. Shift+Tab to Live, Enter: the field is empty and the button disabled. Back to Drill, type LOCKDOWN, Enter.
4. On the glass: the bench screen shows the Lockdown DRILL board. Record the time from Enter to paint. Confirm the `TRIGGER_EMERGENCY` audit row (drill, the CONTRIBUTOR's id, override id).
5. In the overlay: Tab to "Send another alert", Enter; Drill, Hold, type HOLD, Enter. With macOS VoiceOver on, "Drill started: Hold on all N screens." is spoken after the window closes. The glass shows Hold DRILL.
6. End the drill: type CLEAR, End Drill. The glass returns to its content; the `CLEAR_EMERGENCY` row is written.
7. iPhone, Safari, `/panic`, signed in as the delegated CONTRIBUTOR. Pinch-zoom works on the page. Zoom back out. Drill. Hold Lockdown 3 s with a finger: the drill goes out (glass, audit row); end it from the alerts sheet by holding 3 s.
8. Same phone with VoiceOver on: Drill, double-tap Lockdown. Record what happens: either "Start this drill?" opens (Confirm unavailable for 3 s, then double-tap Start drill: the glass shows the drill), or nothing opens and double-tap-and-hold for 3 s sends it. Open the alerts sheet, double-tap "Send all-clear": "End this alert?" opens; after 3 s, Send all-clear; the glass returns to content. Cancel and the 30-second expiry send nothing.
9. Android phone, Chrome, TalkBack on: repeat 8.
10. Each drill and all-clear has its immutable audit row; no LIVE alert was sent at any step.

## Owner decisions

1. The arm-then-confirm path on `/panic` (alerts and all-clear) as the assistive-tech alternative to the hold, with the same 3-second minimum, 30-second expiry, and a scrim that takes no action.
2. `/panic` allows pinch-zoom (reverses the 2026-05-23 zoom lock; the hold buttons keep `touch-action: none`).
3. Delegated staff see the trigger even before the school has content of its own (no "Set up alerts" dead end for someone who cannot open the settings).
4. A RESTRICTED_VIEWER with the flag sees no emergency controls (the web mirrors the API).
5. Ratchet the a11y warning baseline once CI measures it, and update the ACR draft's 1.4.4 row.

## Review

Needs a different-vendor review of: `HoldAlternative.tsx` and its two call sites (that no click from a finger, mouse or key arms; that Confirm can never act early; that type, screens and mode are fixed at arming), the modal's Escape-while-sending rule, the zoom change, and the `RESTRICTED_VIEWER` change. Then the on-glass drill above and the owner's go.
