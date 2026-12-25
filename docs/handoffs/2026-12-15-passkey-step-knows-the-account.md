# Sign-in: the passkey way in, as on every other passkey site (2026-12-15)

Owner, 2026-12-15, the day before launch: "I just went to login and the passkey workflow still asks for a password... I thought we fixed that so that if you had a passkey it skipped password and just asked for passkey." Then: "It should be like every other passkey site in the world."

Branch `claude/passkey-step-knows-the-account`, cut from `origin/master` at `c75a1838c`. Not pushed. Ledger row: `docs/handoffs/OWNER-REQUESTS.md`, 2026-12-15.

## Situation

The sign-in page asks for the email first. After Continue it showed the passkey step only when this browser had kept its own note (`lib/passkey-on-device.ts`, a hashed tag in localStorage) that it holds a passkey for that address. The note is written after a passkey sign-in or setup on this same browser.

Any of these meant no note, so the person got the password form:

- a passkey made on another device and synced (iCloud Keychain, Google Password Manager);
- a new browser, or a private window;
- cleared site data.

The email field's passkey autofill and the "Sign in with a passkey" button had been switched off on 2026-12-11 (PR #427, `PASSKEY_AUTOFILL_AND_SIGN_IN_BUTTONS = false`). So there was no other passkey way in before the password.

## Cause, and why it reached the owner

**Why the product failed.** The page could only know what this browser remembered. The server's lookup (`POST /auth/sign-in-options`) answered only about the email's domain (single sign-on or not), by design: it said nothing about the account.

**Why our system let it through.** The 2026-12-11 instruction ("next page knows if u got passkey or needs password") was built as "knows if this device remembers a passkey". That is a narrower reading than the owner meant. Every test of that change started from a device that already had the note. No test asked: "the account has a passkey, and this device has never seen it". That is the owner's own case, and it is now pinned in both Jest and Playwright.

## What changed

### API: `apps/api/src/sso/sign-in-options.controller.ts`

- The answer now has `passkey: true` when the address belongs to an account that may sign in and holds at least one passkey. It has `passkey: false` otherwise.
- "May sign in" means the same gates as passkey sign-in:
  - `isLoginEligible`: not deleted, tenant not archived, status active;
  - not a single-sign-on account provisioned with no password (`isSsoProvisionedNoPassword`).
- The request is still `{ email }`. The address is normalised as at login (`EmailString`: trimmed, lower-cased).
- The user query runs on every request: one `findUnique` by the unique email, with a `_count` of passkeys. It runs in parallel with the domain query, and it runs whether or not the domain has single sign-on.
- Every "no" is the same bytes: unknown address, no passkey, invited, deleted, archived tenant, or a single-sign-on account.
- The single-sign-on part of the answer is unchanged.
- No log line is written.
- A failed user query leaves the field out (never a guess).
- The per-IP throttle is unchanged: 20 per minute (`@Throttle`, `ClientIpThrottlerGuard`).

### Kill switch: `SIGN_IN_PASSKEY_LOOKUP_DISABLED`

- Set it to `1`, `true` or `yes` (any case). The field disappears and the user query is not run.
- It is declared in `apps/api/src/config/env-schema.ts`, and `docs/ENVIRONMENT.md` and `.env.example` were regenerated.
- Unset is today's new behaviour.
- **Failure direction: closed.** When the switch is set, or the query fails, the field is withheld. The page then falls back to its device note, exactly as before this change. It is never a lockout: the password is always there.

### Web: `apps/web/src/app/login/page.tsx`, `apps/web/src/lib/sign-in-steps.ts`, `apps/web/src/lib/passkey-sign-in-mode.ts`

All three parts of the usual passkey sign-in are on.

1. **Autofill.** The email field has `autocomplete="username webauthn"`, and one discoverable request waits on it (no email sent). Picking the saved passkey from the field's suggestions signs in with no password. Continue aborts that waiting request before anything else asks the browser (one WebAuthn request at a time, through the existing abort service), and its options are reused.
2. **A visible button.** "Sign in with a passkey" sits on the email step next to Continue. It shows where the browser can do passkeys and this browser has accepted the agreement. The tap starts the prompt with its options already fetched (the Safari tap rule).
3. **The step after the email knows the account.**
   - When to show the passkey step: the browser can do passkeys AND (this device's note OR the server's exact `passkey: true`).
   - The step's prompt opens by itself on arrival, once per arrival:
     - It never re-opens after a cancel, a refusal or a refused verify.
     - It never opens after a sign-in the autofill already finished (the `sessionStartedRef` guard).
   - Safari refuses a prompt that no tap started. When the prompt is refused within 2 seconds (`EXPIRED_ACTIVATION_MAX_MS`), the step shows no error and no note. "Use your passkey" is the one tap.
   - "Use your password instead" is always one tap away. It is never disabled, and it abandons an open prompt.
   - When the server alone chose the step, the words claim only what is known: "This account has a passkey. When your device asks, choose the passkey for {email}." (en, es, zh).
   - The server's answer never clears the note and never writes one.
   - A passkey that works on this device writes the note. A passkey answered from another device (QR code or a phone nearby) does not.
   - With no field (an older API, the switch set, a 429, or a timeout), the device note decides, as before.

Unchanged: single sign-on still comes first, whatever the server says about a passkey. The user-handle binding on the step is kept. The password path still asks for the passkey as its second step. 429 handling is kept.

`passkey-sign-in-mode.ts` now has three switches, each a subtractive kill switch (set to `false` for the behaviour before 2026-12-15):

| Switch | Value | Controls |
|---|---|---|
| `PASSKEY_FIRST_ON_KNOWN_DEVICE` | `true` | the passkey step at all |
| `PASSKEY_STEP_OPENS_ITSELF` | `true` | whether the step opens its prompt by itself |
| `PASSKEY_AUTOFILL_AND_SIGN_IN_BUTTONS` | `true` — `false` since later on 2026-12-15 (below) | the autofill and the button |

**Later on 2026-12-15:** asked whether to keep the autofill and the button, the owner chose the recommendation ("what u recommend"): off. Sign-in is the email, then the passkey step (or the password where the account has none). Branch `claude/passkey-email-then-passkey`. The tests of both positions stay: `passkey-account-step.test.tsx` pins the shipped value and runs groups 1 and 2 with the switch on; the browser spec `sign-in-steps.spec.ts` now proves that a passkey on the device does not sign in from step 1.

The file's comment records that the owner's 2026-12-11 instruction ("you enter email / password and then passkey") is superseded by 2026-12-15.

## The privacy trade-off, plainly

Anyone who types an address can now learn one fact: whether that address belongs to an account that may sign in and holds a passkey. That fact also tells them the address has an account. This is the owner's decision ("like every other passkey site in the world"). Most large passkey sites accept the same trade.

What limits it:

- the per-IP throttle, unchanged at 20 per minute;
- every "no" is the same bytes;
- the work per address is the same: one indexed query, known or unknown;
- no log row records the address.

What it does not limit:

- A distributed enumeration from many addresses.
- A small timing difference between "row found" and "no row". This is not measured.

If that becomes a concern, set `SIGN_IN_PASSKEY_LOOKUP_DISABLED=1`. Autofill and the button still work, because they never needed the lookup.

## Evidence

### Red first: new tests against master's code

| Test | Result on master's code |
|---|---|
| `apps/api/src/sso/sign-in-options.controller.spec.ts` | 27 failed, 31 green, 58 total |
| `apps/web/src/app/login/__tests__/passkey-account-step.test.tsx` (new) | 13 failed, 9 green, 22 total. The failures were for the expected reasons: no passkey step from the server's answer, no `webauthn` autofill attribute, no button. |
| `apps/web/src/lib/__tests__/sign-in-steps.test.ts` | 2 failed, 43 green, 45 total |
| The autofill-then-step guard test, with the guard removed | 1 failed |
| Playwright `sign-in-steps.spec.ts`, the "step 1" group, Chromium + WebKit, run against master's login files on the same dev server | 10 failed, 5 green, 3 skipped |

One of those 10 Playwright failures is the old "Change and Back" test in Chromium. It is not one of the new tests. It is probably the dev server recompiling after the files were swapped. It is green on the branch. Not investigated further.

### Green on the branch

**API**
- `sign-in-options.controller.spec.ts`: 58/58.
- `env-schema.spec.ts`, `two-tenant-role-matrix.spec.ts` and `csrf.middleware.spec.ts`: 3 suites, 653 tests.
- The whole `apps/api/src/auth` folder: 41 suites, 909 tests. With `src/sso` added: 46 suites, 1063 tests.

**Web**
- The whole `apps/web/src/app/login/__tests__` folder: 12 suites, 238 tests. With the lib test added: 13 suites, 283 tests.

**Playwright** (`playwright.sandbox.config.ts`, dev server on port 3461, `NEXT_PUBLIC_API_URL=http://api.invalid/api/v1`, Chromium + WebKit)
- `sign-in-steps.spec.ts`: 51 green, 7 skipped, 8 failed.
  - The 3 new Chromium-only virtual-authenticator tests are skipped on WebKit. The other 4 skips were already in the spec.
  - The 8 failures are WebKit first-time-browser tests: EULA first time ×3, keyboard first-time, layout ×3, axe single sign-on first-time. On step 1, Continue does nothing in this environment.
  - All 8 fail the same way with master's `page.tsx`, `passkey-sign-in-mode.ts`, `sign-in-steps.ts` and `en.json` checked out. They were there before this change.
- The step-1 group: 15 green, 3 skipped.
- `passkey-other-device`, `passkey-phone-setup`, `passkey-tap-activation`, `sign-in-form-helper` and `mobile-usability`: 41 green, 5 skipped.
- `launch-qa-decisions.local-stack.spec.ts` needs the local stack and was not run. It has no passkey assertion.

**Guards**
- `pnpm --filter web exec tsc --noEmit -p tsconfig.json`: exit 0.
- `apps/api` `npx tsc --noEmit -p tsconfig.build.json`: exit 0.
- `check-tenant-isolation.cjs`: OK, 0 unscoped. The baseline is unchanged; the new query is annotated `ten-ok` (pre-session, by the globally unique email).
- `check-env-declared.cjs`: 0 errors, 0 warnings.
- `generate-env-docs.cjs --check`: ok for both files.
- `check-i18n-parity.cjs`: 9181 keys agree.
- `check-rulebook.cjs`: no offences.
- `check-mobile-perf.cjs`: clean.
- eslint, on `page.tsx`: the same 12 findings as master's copy. On the other changed files: clean.

### Test assertions that changed, and why

All of these changed with the owner's instruction, not because of a regression.

**`apps/web/tests/e2e/sign-in-steps.spec.ts`**
- "the email and Continue": `autocomplete` is now `username webauthn`, not `username`. The autofill is back on.
- "step 1 offers no passwordless way in" became "step 1 offers 'Sign in with a passkey' beside Continue". It used to check for no button, 1 card button and 0 options requests. It now checks:
  - the button is there;
  - 2 card buttons, 1 submit;
  - an options request is made;
  - a refused options request is still silent.
- The remembered-device test that tapped "Use your passkey" is now three real-ceremony tests (CDP virtual authenticator, Chromium):
  - autofill signs in from step 1 with no lookup and no password;
  - a device note's step opens its prompt by itself (`?autofill=off`);
  - the owner's case: no note, the server says `passkey: true`.
- New in both engines: a Safari-like WebAuthn refuses the prompt nobody tapped for.
  - Continue is pressed with Enter. The step stays quiet.
  - It makes exactly one attempt by itself.
  - The tap opens the prompt within the tap, with no request in front of it.
  - The password signs in.
- In the owner's case, "Keep me signed in" starts unticked: no note names the account on this browser, so its remembered choice is unknown before the ceremony.
  - As built, the step then sent that untouched `false`. A person who keeps sessions on that browser got a short one, and the finished sign-in recorded "not kept", so every later passkey sign-in there was short too. Found in the Lead's review.
  - Fixed (`passkeyStepKeepChoice` in `page.tsx`): on a step the server alone chose, an untouched, unticked box sends nothing, and the assertion's user handle finds the account's own choice on this browser, as the email field's autofill does. A ticked box, a box touched on the step, or a step chosen by this device's note sends what the box says.
  - Tests in `passkey-account-step.test.tsx`: the owner's case (failed before the fix), another account on the same browser, and a box unticked on the step.

**Jest**
- `passkey-first-step.test.tsx`: the old "an extra account-ish field changes nothing" became "only an exact `passkey: true` counts". It also gained two kill-switch tests.
- `passkey-login`, `passkey-offer` and `sign-in-steps` (`.test.tsx`): these keep the autofill switch OFF as kill-switch state. Their headers and describe titles now say that, instead of "off by default".

## What could not be run

- **A real Safari, iPhone or Mac, by hand.** The prompt that opens by itself depends on Safari's tap rule. Playwright's Linux WebKit has no usable WebAuthn (`typeof PublicKeyCredential` is `"object"`), so WebKit is covered only by the Safari-like stub. Expected on real Safari:
  - the prompt may open by itself when the lookup is fast;
  - otherwise it is refused, quietly, and "Use your passkey" is one tap.

  This needs one hand check before launch.
- **A real synced passkey** (iCloud Keychain or Google Password Manager) on a browser with no note.
- **A different-vendor review.** This touches auth, which is consequential under `AGENTS.md`.
- **No rulebook describes the sign-in step,** so no rulebook line was added. Searched every `*.md` for `sign-in-options`, `passkey step`, `identifier-first` and the switch names. Only the changelog, the environment document and handoffs matched.

## Open points for the Lead

- Password soft-lock and licence suspension are not in the lookup. Neither gates passkey sign-in (the soft-lock is password-only; suspension is enforced after sign-in), and the lookup copies passkey sign-in's own gates. An account locked for password attempts will still read `passkey: true`.
- The `passkey` field is also sent alongside a single-sign-on answer. The page ignores it there, because single sign-on wins.
- The throttle stays at 20 per minute per IP now that the endpoint says one thing about an account. A school signing in at 8 a.m. shares one address, and a 429 only falls back to the device note.
- The "Sign in with a passkey" button also shows on the password step (the same switch), as before PR #427.

## Found in the Lead's review (2026-12-15)

- **"Keep me signed in"** — see the owner's case under "Test assertions that changed": fixed, with a red-first unit test and the Chromium ceremony test corrected (it had asserted the short session).
- **Change, then Back, could leave the page.** "Change" drops step 2's history entry with `history.back()`, whose popstate arrives later. A Continue that reached step 2 first had its new entry undone, so the browser's Back left the sign-in page. The e2e "Change and Back" test lost this race on the branch (WebKit about 2 runs in 3, Chromium now and then) and never on master's code (4 of 4): the branch's Continue is fast enough to win it. Fixed in `page.tsx` (`stepHistoryDropPendingRef`): step 2 adds no entry while that traversal is pending and adds it when the traversal lands; one page-long listener tells the drop from the person's Back. Unit test in `sign-in-steps.test.tsx` (red on the page before, green after); the e2e test then passed 12 of 12 in WebKit and 10 of 10 in Chromium.
- **WebKit failures on this machine, branch against master's login code:** the same seven first-time-browser and layout tests fail on both (EULA ×3, keyboard first-time, layout ×3); master's code also fails the single-sign-on axe test, which passes on the branch.
