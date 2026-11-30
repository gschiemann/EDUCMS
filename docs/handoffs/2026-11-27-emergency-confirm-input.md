# The typed confirmation on the alert path accepts the word a phone keyboard produces

2026-11-27, repaired 2026-11-29 after review round 1, test gap closed by the Lead 2026-11-30 after review round 2 · branch `claude/emergency-confirm-input` · life-safety CHANGE class (the owner merges; different-vendor review; on-glass drill)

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
- `typedConfirms(value, word)` — the field's value as typed, upper-cased, then `confirmMatches`: `typed.trim() === word`. Whitespace at the start and end is ignored; nothing else is. The button, the Enter key and the handler's own guard all read the same value.
- `isConfirmEnter(event)` (round 2) — the Enter that submits. The Enter that commits an IME composition (`isComposing`, or keyCode 229, which is how Safari sends it) is not a submit. The all-clear field had this inline since 2026-11-14; the trigger modal — the side that sends — did not. Both now use the one predicate.
- Neither field rewrites its own value any more (round 2). Before, `onChange` stored `value.toUpperCase()`, so the page replaced the text under the keyboard on every lower-case key. The value is now kept as typed and upper-cased at the comparison; the capitals on screen are the `uppercase` class both fields already had. The set of accepted inputs is the same.

Not changed: the words, what is accepted beyond the two ends, the hold-to-trigger on `/panic`, the request either action sends, any API code, the audit rows. No user-facing string changed.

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

### Round 2 (2026-11-29), on the branch merged with `origin/master` `2cd91e258`

Port 3171, same scratch configuration, `--retries 0`, one worker. Commands as above, plus the wider Jest run:

```
npx jest src/components/emergency src/components/layout "src/app/\\[schoolId\\]/emergency" src/lib/__tests__/spellcheck-default src/lib/__tests__/emergency
```

| Run | Tree | Unit (67 tests) | E2E (4) |
|---|---|---|---|
| RED | round-1 components, round-2 helper and tests | **4 failed**, 63 passed: the IME-commit Enter sent from the modal (live and drill), and both fields rewrote the typed value | — (see the negative controls) |
| GREEN | this branch | **67 passed**; wider run 30 suites, **405 passed** | **4 passed**; `--repeat-each 3`: **12 passed** |
| NEGATIVE CONTROL A | only the modal's Enter put back to the bare `e.key === 'Enter'` | **2 failed**, 65 passed | **4 failed**, each at "the IME-commit Enter (composing) must not send the drill" (own build) |
| NEGATIVE CONTROL B | only the two `onChange` handlers put back to `toUpperCase()` | **2 failed**, 65 passed | **4 failed**, each at "the field keeps what was typed" (own build) |

Mutations, each caught by the committed unit file alone (67 tests):

| Mutation | Result |
|---|---|
| the modal handler's guard reduced to `if (!selectedType) return;` (survived round 1) | 12 failed |
| the overlay handler's guard reduced to `if (!mayClear) return;` (survived round 1) | 12 failed |
| `isConfirmEnter` without the keyCode 229 check | 4 failed |
| `isConfirmEnter` without the `isComposing` check | 4 failed (1 before the `isComposing` + keyCode 13 shape was added) |
| the overlay's Enter put back to the bare key | 1 failed |
| look-alike folding (NFKC) added to the comparison | 1 failed |

And one in the browser, on its own build: the modal's Enter path and handler guard made to ignore the word (the round-1 mutation that ended in a 180 s timeout) — **4 failed** of 4, each at `Enter on "lockdow" must send nothing`, in 1.3 to 4.1 s per test.

Not shown red on its own: the doubling the Chromium-only lower-case composition step guards against. Under negative control B the earlier "keeps what was typed" check fails first, in both engines, so that step is never reached there. The step itself can go red: the round-2 integrity verifier's trim-revert mutant fails it in Chromium ("a word composed in lower case must enable the drill button"). The doubling was observed by the round-1 product verifier on the round-1 code and is still not isolated by a mutant of its own.

After the mutations the tree was restored, rebuilt and the spec run again: 4 passed, both engines.

Regression on the green build: `emergency-confirm-input` + `spellcheck-default` + `emergency-targeting`, both engines — 93 passed, 1 skipped (the spell-check spec's standing Chromium-only skip). ESLint on the touched files: 0 errors (2 warnings on lines this change did not write). `node scripts/check-rulebook.cjs`: PASS. `node apps/web/tools/check-i18n-parity.cjs`: OK, 7691 keys. The production build (which runs the TypeScript pass): exit 0.

## Investigation 1 — why the product failed

The comparison was written for a hardware keyboard: `value.toUpperCase() === word`. That holds when each key is a character. A phone keyboard's unit is the word: it capitalises, corrects and, when a suggestion is accepted, appends a separator. The field asked for a word and then compared keystrokes.

Two things made it worse. The field declared nothing about itself, so the platform's defaults applied (autocorrect on, sentence capitalisation). And on 2026-11-23 the dashboard gained a focus-time default that sets `spellcheck="true"` on any text field with no stated choice; the confirmation fields had none, so the life-safety fields were opted in to spell check by a change aimed at group names.

## Investigation 2 — why our system let it ship

- Every test of these fields set the value programmatically (`fireEvent.change(..., { value: 'lockdown' })`) with exactly the right characters. No test typed, and none typed what a phone produces.
- No end-to-end test drove the dashboard's trigger modal or the all-clear overlay in a browser at all: the search for the fire button's and the overlay's test ids under `apps/web/tests` finds only the Jest component tests. The required `Emergency path` check covers the player; `emergency-targeting.spec.ts` covers `/panic`, which has no typed word.
- The phone path was assumed covered by `/panic` (the default phone shell routes the trigger there). But the all-clear overlay is mounted by the dashboard layout on every screen size, the classic phone shell still opens the modal, the overlay's "Send another alert" opens it on any shell, and a tablet uses the sidebar's trigger.
- The spell-check change listed the fields it meant to protect by their own explicit opt-outs; fields that should have had one and did not were invisible to it.

- (Round 2) No test drove an IME composition, and the trigger modal had no test for the Enter that commits one. The all-clear field got that rule and a test on 2026-11-14; the rule lived inline in one component, so the other field — and any future one — did not inherit it. It now lives in the shared helper and rule 8 of the emergency rulebook names it.
- (Round 2) The "a forced click sends nothing" tests could not fail: React never delivers a click to a disabled button, so they proved the disabled state twice and the handler's own guard not at all. The tests now call the handler directly, with a control that shows the direct call does send when the word is right.

What would have caught it: the spec added here. It runs in the full E2E job (`ci.yml` runs every spec under `apps/web/tests/e2e`, both engines), which reports and does not block.

**Proposed, not made (CI definition — the owner's decision):** add `tests/e2e/emergency-confirm-input.spec.ts` to the spec list in `.github/workflows/emergency-path.yml` (the `playwright test` line that names `emergency-path.spec.ts` and four others), so the required `chromium · Emergency path` and `webkit · Emergency path` checks cover the dashboard's two confirmations. Cost, re-measured in round 2 (each test now carries fifteen 700 ms no-send windows): 14.4 to 15.6 s per test on Chromium headless shell 1243 and 17.6 to 21.0 s on WebKit 2272, two tests per engine. The cases were not put inside `emergency-path.spec.ts` because that file is the player's spec (mocked device, no dashboard session); this one needs a signed-in dashboard and the server-action interception.

## Risk

- **Does the safeguard get weaker?** Only by whitespace at the ends. `String.prototype.trim` removes Unicode white space and line terminators (space, tab, no-break space, newline, and the like) from the two ends and nothing from the middle. A partial word, a longer word, the word twice, another type's word, a space inside the word and whitespace alone are refused — pinned for both fields, for the button, for Enter and for the handler called directly past the disabled button.
- **The IME-commit Enter** now does nothing in the trigger modal. That is stricter than before. A person using an IME presses Enter once more, or uses the button.
- **The value is kept as typed.** Anything that reads the field's value sees `lockdown`, not `LOCKDOWN`; the only readers are the two comparisons and the overlay's "non-empty" check. A screen reader reads the letters as typed. The accepted set is unchanged: upper-casing then trimming and trimming then upper-casing give the same answer.
- **Look-alike letters stay refused, beyond what upper-casing already folds — a decision, not an accident.** `toUpperCase` turns the dotless ı (U+0131) into I and the long ſ (U+017F) into S, so `medıcal` and `ſecure` confirm, exactly as on master (a fuzz of every single-edit variant over all Unicode code points found no other non-ASCII string that confirms). A full-width letter from a Chinese or Japanese IME left in full-width mode, the dotted capital İ (U+0130) that a Turkish or Azerbaijani layout produces for the i key when the capitals keyboard is up, a zero-width space (U+200B) at either end and a soft hyphen inside the word do not match; a word pasted from a chat or a web page can carry the last two and shows the right letters with the button disabled. The second is newly reachable: `autoCapitalize="characters"` raises the capitals keyboard, where before the lower-case i was upper-cased to I. It affects MEDICAL on those two layouts only; the operator can switch layout or use `/panic`. Folding such letters is a widening of a life-safety comparison and is left to the owner (below).
- **`autoCapitalize="characters"`** shows the phone's capitals keyboard. The field already upper-cased, so the value is the same; only the keyboard's shift state differs.
- **Password managers / autofill**: `autoComplete="off"` is a request browsers may ignore; nothing depends on it.
- The overlay's "the alert changed under a typed CLEAR" reset still triggers on any non-empty field, including one holding only spaces — as before.
- No API, schema, audit or player change. Nothing a screen runs is touched.

## Rollback

Revert the commit. The helper has no other consumer; the two components return to the exact comparison. No data, migration or configuration is involved.

## What is unverified

- **Composing keyboards on real devices.** The lower-case composition is proven only in Chromium through the DevTools protocol, which does not model a real keyboard re-syncing with the page. Still to do on glass, in DRILL: type the word with shift OFF on Android Gboard and Samsung Keyboard; a Chinese pinyin keyboard on iOS and Android; a desktop IME (zh, ja). Watch for doubled letters and for Enter sending before the word is committed.
- **A real iPhone.** The iPhone runs here are WebKit with the iPhone 13 viewport, scale, touch and user agent. Playwright has no software keyboard: QuickType and autocorrect themselves were not exercised. What is proven is the two things the fix rests on — the attributes a real keyboard reads are on the field, and the value a real keyboard leaves (`LOCKDOWN `) confirms. A check on a physical iPhone and an Android phone (type the word, accept the suggestion, see the button enable — in DRILL) is the on-glass step for this change.
- **The keyboard's Go / return key on real phones.** The modal now refuses an Enter with keyCode 229. In DRILL, with the right word typed, press the keyboard's action key on Android Gboard, Samsung Keyboard and iOS: it must send the drill, and End Drill must work through CLEAR the same way. If a keyboard reported 229 for its action key, only the Enter path would go quiet; the on-screen button still works, though it may sit behind the keyboard. Desktop Chromium and WebKit were probed with a real Enter only.
- **Dictation.** iOS dictation and Voice Control can add punctuation (`Lockdown.`), which is refused.
- Chromium here is headless shell 1243, not the pinned build CI uses.
- Firefox was not run.
- CI has not run on this branch; nothing is pushed. Per the rulebook this is not "done" until it is on `master` with CI green and the deployed commit matching.

## Owner decisions (proposed, not made)

1. **Make the spec a required check** — add `tests/e2e/emergency-confirm-input.spec.ts` to the list in `.github/workflows/emergency-path.yml` (CI definition). Both independent verifiers endorsed it: today a later weakening of the comparison would report, not block.
2. **Empty the typed word when the mode changes**, at least from DRILL to LIVE. Today a word typed in DRILL leaves the LIVE button enabled after the switch (choosing another type does empty it). It predates this change and changes what an operator sees, so it is a proposal.
3. **A drill wording for the field's screen-reader label.** `emergency.modal.confirmAria` says "the Trigger Emergency button" while the drill button reads "Start Drill". Three locales; predates this change.
4. **Whether to fold look-alike letters.** See Risk. Default here: do not. The round-2 life-safety verifier recommends folding the single code point U+0130 to I before the comparison (not NFKC). No confirm word differs from another by an I, so it cannot make another word match, and it restores MEDICAL on a Turkish or Azerbaijani capitals keyboard, the one availability loss this change introduces. The other options are `autoCapitalize="none"`, or trimming Unicode format characters (U+200B, U+FEFF) at the ends as whitespace already is.

## Review

Round 1 (2026-11-29): three independent verifiers — life safety, test integrity, product/UX. The first two did not refute; the third did, on the IME path.

| # | Finding | Lens | Disposition |
|---|---|---|---|
| 1 | **Must fix.** An Enter that commits an IME composition sends the alert from the trigger modal, LIVE included; the all-clear field refused it, and the shared helper carried no such rule | product | **Fixed.** `isConfirmEnter` in the helper, used by both fields; rule 8 names it as a third shared piece. Red 4 / green 67 / negative control A, numbers above |
| 2 | The field rewrites its value while a keyboard is composing; lower-case composition came out doubled in the Chromium model | product | **Fixed** by the verifier's alternative, not its candidate patch: the value is kept as typed and upper-cased at the comparison. The candidate (upper-case outside a composition and on `compositionend`) would have left a word still being composed in lower case unconfirmed until the keyboard committed it. Negative control B above |
| 3 | The "forced click" tests prove only the disabled state; the handler guards this change edits were pinned by no test (two surviving mutations) | integrity | **Fixed.** The tests call the handler directly; both mutations now fail 12 tests each; titles and the Risk line corrected |
| 4 | The browser spec's "a wrong word sends nothing" check ran before a request could arrive; a broken build ended in a 180 s timeout, not at the named check | integrity | **Fixed.** A watch for either action's POST opens before each Enter; a per-step named check; `typeOver` bounded at 10 s. Result under the same mutation above |
| 5 | Duplicate cases in the `ENDS` and DRILL tables | life safety, integrity | **Not duplicates:** the second entry was a literal no-break space, indistinguishable on screen. Now written as an escape (`NBSP`), plus a leading tab + no-break space case |
| 6 | Email-shaped fixtures in the two new test files | life safety, integrity | **Fixed.** Replaced with strings that are not addresses |
| 7 | The branch was behind `origin/master` | all three | **Done.** Merged `2cd91e258`, clean; every number in the round-2 table is on the merged tree |
| 8 | The handoff had no Review section; Investigation 2 lacked the IME gap | all three | **Done** (this section; two bullets added) |
| 9 | Device checks missing from "unverified": shift-off typing on Android keyboards, pinyin, desktop IME | product | **Added** to "What is unverified" |
| 10 | U+0130 on a Turkish layout is newly refused for MEDICAL; full-width letters refused | product | **Recorded as a decision** in the helper's comment and Risk, pinned by a test; folding is owner decision 4 |
| 11 | DRILL to LIVE keeps the typed word | life safety, product | **Not changed** — predates this change, changes what an operator sees; owner decision 2 |
| 12 | The field's screen-reader label names the live button in drill mode | product | **Not changed** — new strings in three locales; owner decision 3 |
| 13 | Make the spec a required check | life safety, integrity | **Not changed** — CI definition; owner decision 1 |
| 14 | Unverified: real phone keyboards, CI's pinned Chromium, Firefox, CI itself | all three | **Still unverified**, listed above |

Round 2 (2026-11-29): the same three lenses on head `1b8b24a21`. None refuted. One must-fix, from test integrity.

| # | Finding | Lens | Disposition |
|---|---|---|---|
| 15 | **Must fix.** In LIVE, wrong-word refusal on the trigger modal was tested nowhere. The mutant `const confirmed = isDrill ? typedConfirms(confirmKey, confirmWord) : confirmKey.trim() !== ''` passed the unit file, 405 tests around it and the E2E spec, which only ever sends a drill | integrity | **Fixed by the Lead (2026-11-30).** The modal's refusal table runs in LIVE and DRILL. Green 91 / 91 on the real code; the mutant fails 9 (the three whitespace-only cases are refused by the mutant's own non-empty check). Restored, tree clean |
| 16 | The overlay's refusal table ran only against a drill | integrity | **Fixed by the Lead.** The table also runs against a LIVE alert (Terminate Emergency). The mutant `selected?.isDrill === false ? confirmKey.trim() !== '' : typedConfirms(confirmKey, 'CLEAR')` fails 9 of 91; restored |
| 17 | The helper's header and Risk said look-alikes are not folded; `toUpperCase` folds U+0131 and U+017F | product | **Corrected** in `emergency-confirm.ts` and Risk |
| 18 | U+200B and the soft hyphen missing from the refused list | product | **Added** to Risk; trimming format characters added to owner decision 4 |
| 19 | The Go / return key under the keyCode 229 refusal, and dictation punctuation, on real phones | life safety, product | **Added** to "What is unverified" |
| 20 | Owner decision 4: fold only U+0130 | life safety | **Recorded** as the verifier's recommendation; not made |
| 21 | The E2E cost line predates round 2 | integrity | **Re-measured figures** in Investigation 2 |
| 22 | "Not shown red on its own" understated the composition step | integrity | **Corrected** |
| 23 | The Enter path's own word condition is backed only by the handler guard | integrity | **Not changed**, as recommended: defence in depth. The "Enter uses the same comparison" tests prove the handler, not the Enter condition on its own, and this handoff does not claim otherwise |
| 24 | Pre-existing: `handleTrigger` has no `isPending` guard of its own | integrity | **Not changed**, outside this change; a named follow-up |
| 25 | Build `@cms/api-types` and `@cms/scoreboard-cts` before the wider Jest run, or 7 suites fail to load | life safety, integrity | Noted here for whoever re-runs it |

