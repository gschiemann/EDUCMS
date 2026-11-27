# The typed confirmation on the alert path accepts the word a phone keyboard produces

2026-11-27 · branch `claude/emergency-confirm-input` · life-safety CHANGE class (the owner merges; different-vendor review; on-glass drill)

## Situation

The dashboard asks an operator to type a word before it sends an alert (HOLD / SECURE / LOCKDOWN / EVACUATE / SHELTER / MEDICAL) and before it ends one (CLEAR). Both fields upper-cased the input and compared it to the word **exactly**, and neither told the keyboard to leave the word alone.

On a phone that is not what typing the word produces. Accepting a keyboard suggestion appends a space, so the field held `LOCKDOWN ` and the send button stayed disabled with the right word on screen. Autocorrect was free to replace the word. And the dashboard's own focus-time spell-check default (2026-11-23) was switching spell check **on** for both fields, because neither stated a choice.

A control that cannot send an alert, or cannot end one, is an availability failure on this path.

## What changed

Every typed confirmation on the alert path — the list is complete (see "The search" below):

| Surface | File | Word | Used for |
|---|---|---|---|
| Trigger modal | `apps/web/src/components/emergency/EmergencyTriggerModal.tsx` | the chosen type's confirm word | a live alert and a drill, all screens / a group / one screen; also opened by "Send another alert" in the overlay |
| All-clear overlay | `apps/web/src/components/layout/EmergencyOverlay.tsx` | `CLEAR` | Terminate Emergency and End Drill, for a school's own alert and a district's |

Both now use one helper, `apps/web/src/lib/emergency-confirm.ts`:

- `CONFIRM_INPUT_PROPS` — `autoCorrect="off"`, `autoCapitalize="characters"`, `autoComplete="off"`, `spellCheck={false}`. The explicit `spellcheck="false"` is what keeps the focus-time default off the field (it never touches a field that states its own choice).
- `confirmMatches(typed, word)` — `typed.trim() === word`. Whitespace at the start and end is ignored; nothing else is. The button, the Enter key and the handler's own guard all read the same value.

Not changed: the words, the upper-casing, the hold-to-trigger on `/panic`, the request either action sends, any API code, the audit rows. No user-facing string changed.

### The search

- `grep -rnE "confirmKey|confirmWord|confirmText|typedConfirm|confirmInput|CONFIRM_WORD|type.*to confirm|typeToConfirm" apps/web/src` → the two files above, plus `components/screens/ScreenDisplayControls.tsx` (a remote reboot's dialog; not the alert path, and it has no typed word field).
- `toUpperCase()` on an input's value across `apps/web/src/**/*.tsx` → the two files above, the pairing-code fields and a team abbreviation; no other confirmation.
- Every `<input>` / `<textarea>` in a file whose path names emergency, panic, drill, alert, broadcast or target:
  - `/panic` (`app/panic/page.tsx`, `PanicActiveAlertsSheet.tsx`): no text input at all. Trigger is the 3-second hold; all-clear is a button.
  - `EmergencyTargetPicker.tsx`: two `type="search"` filter boxes (already `autoComplete="off"`), no confirmation.
  - `super/EmergencyDrillPanel.tsx`: radios and a date-time field, no typed word.
  - `[schoolId]/emergency/broadcast/page.tsx`: the message textarea, a number and checkboxes — free text that should keep spell check; no typed word.
  - `[schoolId]/settings/emergency/page.tsx`, `PanicContentEditor.tsx`, `ScreenEmergencyContentConfig.tsx`: content settings, no confirmation.
  - `DistrictCommandCenter.tsx`: a school filter box, no confirmation. A district alert goes through the same modal and the same overlay.

## Evidence

Machine: this sandbox. Playwright 1.59.1, WebKit 2272, Chromium headless shell 1243 (scratch config; the repo config is unchanged). E2E against a prebuilt production server on port 3161, `NEXT_PUBLIC_API_URL=http://api.invalid/api/v1`. Every API call and both server actions are intercepted in the spec; only a DRILL is ever "sent", and only to the spec's own handler.

Commands (from `apps/web`):

```
npx jest src/components/emergency/__tests__/emergency-confirm-input.test.tsx
pnpm --filter web build        # with NEXT_PUBLIC_API_URL=http://api.invalid/api/v1
E2E_PREBUILT=1 E2E_PORT=3161 npx playwright test --config <scratch config> tests/e2e/emergency-confirm-input.spec.ts
```

| Run | Tree | Unit (57 tests) | E2E (4 = desktop + iPhone profile, × Chromium + WebKit) |
|---|---|---|---|
| RED | the two components as on `origin/master` (`bceabdd2`), new tests present | **12 failed**, 45 passed | **4 failed**, 0 passed |
| GREEN | this branch | **57 passed** | **4 passed**; then `--repeat-each 3`: **12 passed** |
| NEGATIVE CONTROL | this branch with only the two component files put back to `origin/master` | **12 failed**, 45 passed | **4 failed**, 0 passed (its own build) |

What the red runs show, per engine and profile, on master:

- the confirm word field after focus: `autocorrect`, `autocapitalize`, `autocomplete` absent and `spellcheck="true"` (the focus-time default switched it on);
- `LOCKDOWN ` typed key by key: "the confirm word followed by a space must enable the drill button" — `toBeEnabled()` failed, in all four;
- the wrong-word steps (`lockdow`, `lockdow `, `hold`, `hold `, `lock down`, `lockdowns `) passed on master and pass now — they were never the problem and did not get easier.

The 45 unit tests that pass on master are exactly the "stays refused" cases and the helper's own table; the 12 that fail are the trailing/leading-whitespace cases, the Enter path and the attribute checks, for both fields.

Regression, on the green build: `tests/e2e/spellcheck-default.spec.ts` + `tests/e2e/emergency-targeting.spec.ts`, both engines — 89 passed, 1 skipped (the spell-check spec's own standing Chromium-only skip). Jest: `src/components/emergency`, `src/components/layout/__tests__/EmergencyOverlay*`, `src/lib/__tests__/spellcheck-default.test.ts` — 9 suites, 156 passed. `tsc --noEmit` over `apps/web`: clean. ESLint on the touched files: no errors. `node scripts/check-rulebook.cjs`: PASS.

## Investigation 1 — why the product failed

The comparison was written for a hardware keyboard: `value.toUpperCase() === word`. That holds when each key is a character. A phone keyboard's unit is the word: it capitalises, corrects and, when a suggestion is accepted, appends a separator. The field asked for a word and then compared keystrokes.

Two things made it worse. The field declared nothing about itself, so the platform's defaults applied (autocorrect on, sentence capitalisation). And on 2026-11-23 the dashboard gained a focus-time default that sets `spellcheck="true"` on any text field with no stated choice; the confirmation fields had none, so the life-safety fields were opted in to spell check by a change aimed at group names.

## Investigation 2 — why our system let it ship

- Every test of these fields set the value programmatically (`fireEvent.change(..., { value: 'lockdown' })`) with exactly the right characters. No test typed, and none typed what a phone produces.
- No end-to-end test drove the dashboard's trigger modal or the all-clear overlay in a browser at all: the search for the fire button's and the overlay's test ids under `apps/web/tests` finds only the Jest component tests. The required `Emergency path` check covers the player; `emergency-targeting.spec.ts` covers `/panic`, which has no typed word.
- The phone path was assumed covered by `/panic` (the default phone shell routes the trigger there). But the all-clear overlay is mounted by the dashboard layout on every screen size, the classic phone shell still opens the modal, the overlay's "Send another alert" opens it on any shell, and a tablet uses the sidebar's trigger.
- The spell-check change listed the fields it meant to protect by their own explicit opt-outs; fields that should have had one and did not were invisible to it.

What would have caught it: the spec added here. It runs in the full E2E job (`ci.yml` runs every spec under `apps/web/tests/e2e`, both engines), which reports and does not block.

**Proposed, not made (CI definition — the owner's decision):** add `tests/e2e/emergency-confirm-input.spec.ts` to the spec list in `.github/workflows/emergency-path.yml` (the `playwright test` line that names `emergency-path.spec.ts` and four others), so the required `chromium · Emergency path` and `webkit · Emergency path` checks cover the dashboard's two confirmations. Cost measured here: about 5 s per test in Chromium and 10–12 s in WebKit, two tests per engine. The cases were not put inside `emergency-path.spec.ts` because that file is the player's spec (mocked device, no dashboard session); this one needs a signed-in dashboard and the server-action interception.

## Risk

- **Does the safeguard get weaker?** Only by whitespace at the ends. `String.prototype.trim` removes Unicode white space and line terminators (space, tab, no-break space, newline, and the like) from the two ends and nothing from the middle. A partial word, a longer word, the word twice, another type's word, a space inside the word and whitespace alone are refused — pinned for both fields, for the button, for Enter and for a forced click.
- **`autoCapitalize="characters"`** shows the phone's capitals keyboard. The field already upper-cased, so the value is the same; only the keyboard's shift state differs.
- **Password managers / autofill**: `autoComplete="off"` is a request browsers may ignore; nothing depends on it.
- The overlay's "the alert changed under a typed CLEAR" reset still triggers on any non-empty field, including one holding only spaces — as before.
- No API, schema, audit or player change. Nothing a screen runs is touched.

## Rollback

Revert the commit. The helper has no other consumer; the two components return to the exact comparison. No data, migration or configuration is involved.

## What is unverified

- **A real iPhone.** The iPhone runs here are WebKit with the iPhone 13 viewport, scale, touch and user agent. Playwright has no software keyboard: QuickType and autocorrect themselves were not exercised. What is proven is the two things the fix rests on — the attributes a real keyboard reads are on the field, and the value a real keyboard leaves (`LOCKDOWN `) confirms. A check on a physical iPhone and an Android phone (type the word, accept the suggestion, see the button enable — in DRILL) is the on-glass step for this change.
- Chromium here is headless shell 1243, not the pinned build CI uses.
- Firefox was not run.
- CI has not run on this branch; nothing is pushed. Per the rulebook this is not "done" until it is on `master` with CI green and the deployed commit matching.
