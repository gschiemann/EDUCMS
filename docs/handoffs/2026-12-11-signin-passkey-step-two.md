# Sign-in: step 2 knows whether this device has your passkey (2026-12-11)

Owner: "login should start with just email and then next page knows if u got passkey or needs password".

Branch `claude/signin-passkey-step-two`, cut from `origin/master` at `3dd366d22` (after PR #427). Not pushed. Web only; the API is untouched.

## What a person sees now

Step 1 is the email and Continue. No passkey autofill, no passkey button (unchanged from PR #427).

After Continue the page runs the same domain lookup as before (`POST /auth/sign-in-options` with `{ email }`). Alongside it, the page asks this device's own memory (`lib/passkey-on-device.ts`, a hashed tag in localStorage) whether it remembers a passkey for that address.

- **The domain has single sign-on:** the SSO step, as before. It wins over the passkey step.
- **The browser can do passkeys and this device remembers a passkey for the address:** the passkey step.
  - It shows the address with "Change", one line saying which passkey to choose, and **Use your passkey** as the focused primary button.
  - **Use your password instead** sits under it as a full-width button. It is never disabled; if a sheet is still open, pressing it abandons the sheet.
  - The passkey options are fetched when the step opens. The tap starts the ceremony with no request in front of it (the Safari user-gesture rule).
  - A dismissed sheet leaves the person on the step. They see "No passkey was used. Try it again, or use your password instead.", both buttons stay, and fresh options are fetched for the next tap.
  - A refused verify shows the error banner, and both buttons stay.
  - A browser that has not accepted the EULA gets the checkbox (focused), and no ceremony starts without it.
  - Browser Back returns to step 1 with the address kept.
- **Otherwise:** the password form, exactly as before. A password sign-in on an account with a passkey still gets the passkey as its second step. The post-sign-in "set up a passkey" offer is unchanged.

The passkey step uses the existing passwordless ceremony unchanged: `handlePasswordlessPasskey`, a discoverable credential, `/auth/passkeys/login/options` with body `{}`, then `/auth/passkeys/login/verify`.

## Why it is not an account oracle

Nothing new goes to or comes from the server before a credential proves out:

- The lookup request is still exactly `{ email }`.
- Its reply is still read through `parseSignInOptions`, which reads only `sso` and `password`.
- The passkey options request carries no email.

The choice of step is made from this device's own memory. Tests assert all of this, including that a reply carrying extra account-shaped fields changes nothing.

## A passkey for a different account

The browser's sheet lists every passkey this device holds for the site, so someone can pick another account's passkey. The existing passwordless verify decides the outcome, unchanged: the account that owns the passkey is signed in.

Two things keep that from being confusing or polluting the device memory:

- The step's text names the address to choose.
- The device memory is updated for the account the server says signed in (`data.user.email`), never for the address that was typed. The client log records that it happened, with no address in the log.

## When the device is remembered

| Event | Before | Now |
|---|---|---|
| Passkey created by the post-sign-in offer | remembered | remembered unless it was saved on another device |
| Duplicate refused by the offer ("already on this device") | remembered | unchanged |
| Second-factor passkey that worked | remembered | remembered unless it answered from another device |
| Passkey created on the required two-step setup screen | not remembered | remembered unless it was saved on another device |
| Passwordless passkey that worked (the passkey step) | not remembered | remembered, for the account that signed in, unless it answered from another device |

"Another device" means WebAuthn reported `authenticatorAttachment: 'cross-platform'`: the QR code or a phone nearby, or a security key. That check is `passkeyIsOnThisDevice` in `lib/passkey-on-device.ts`. When the browser does not report it, the passkey counts as on this device, which is what the page always assumed. A wrong guess costs one sheet, with the password button right beside it.

## The switches (`lib/passkey-sign-in-mode.ts`)

- `PASSKEY_FIRST_ON_KNOWN_DEVICE = true` is the new behaviour above. Setting it to `false` gives exactly the master behaviour at `3dd366d22`:
  - no device lookup, no passkey step, no passkey options request;
  - the device memory is written only at its old sites, without the cross-device check.
- `PASSKEY_AUTOFILL_AND_SIGN_IN_BUTTONS = false` is the old step-1 and password-step passwordless entry (autofill and "Sign in with a passkey"). It is the old `PASSWORDLESS_PASSKEY_SIGN_IN` under a clearer name and is still off.

## Tests

- New: `apps/web/src/app/login/__tests__/passkey-first-step.test.tsx`, 37 tests after the review fixes.
- New (API): `apps/api/src/auth/passkey.login-throttle.spec.ts`.
- Added to the lib tests:
  - `sign-in-steps.test.ts`: 4 reducer tests for the passkey step.
  - `passkey-on-device.test.ts`: tests for the cross-device check, the stored handle and forgetting.
- Existing tests changed:
  - Three page test files mock the switch module. Their mock now names the renamed switch and sets the new one as shipped.
  - Two tests in `passkey-phone-setup.test.tsx` signed in again on a device that remembers a passkey and expected the password form. They now reach the second-factor step through "Use your password instead". What they check about that step is unchanged.

## After the independent review (second commit)

An independent review found no account oracle and no lockout. It flagged the items below, and each is now fixed.

**A passkey for a different account no longer signs in silently.**
- When the device remembers a passkey for an address, it now also stores the account's WebAuthn user handle beside the tag: `base64url(sha256(userId))`, from `passkeyUserHandleFor`. This is the value an assertion reports as `response.userHandle`.
- On the passkey step, if the passkey's handle differs from the stored one, nothing is sent to the server. The step shows: "That passkey belongs to a different account. Choose the one for {email}, or change the email."
- Entries written before handles existed have no handle to compare. For those, the page compares the signed-in account's email with the address typed, after verify. If they differ, it shows "You're signed in as X, not Y." with **Continue as X** (focused) and **Use a different account**. Nothing is stored until the person chooses.
- `completeLogin` now records the EULA and the post-sign-in offer's device memory under the account that signed in, not the address typed.

**Rate limit.**
- `POST /auth/passkeys/login/options` is now 30 a minute per IP. Verify stays at 10. The reasoning comment sits on the route, and `passkey.login-throttle.spec.ts` pins both numbers.
- On a 429, the passkey step shows a calm note: "Passkey sign-in is busy on this network right now…". The password button becomes the primary style.
- For 60 seconds after a 429 the page sends no further options request by itself: no prefetch, no focus refresh, no re-fetch after a tap. A tap still tries once, because the person asked.

**Stale entries are cleared** (`forgetPasskeyOnDevice`). This happens only after a credential proved the entry wrong:
- a password sign-in for the address whose reply is a session with no second step, or a second step whose `mfaMethods` lacks `'passkey'` (an older API that omits `mfaMethods` proves nothing and clears nothing);
- a 401 on the passkey step's verify.

**Leaving the passkey step** ("Use your password instead", Change, Back, a new Continue) now abandons what the step started:
- an open sheet is cancelled;
- a ceremony or verify that lands afterwards is ignored: no note, no re-fetch, no sign-in;
- the step's note is cleared;
- step 1's Continue is never left disabled.

**Keep me signed in** is shown on the passkey step, and the verify sends what it says. It starts ticked only when this account chose it last time on this browser.

**Focus.** The primary button is no longer `disabled` while busy, because that drops focus. It uses `aria-disabled`, and the handler refuses a second tap.

**The duplicate-refused write** (the post-sign-in offer, "already on this device") is kept as it was, and the reason is written at the call site:
- the browser raises it only after the person chose an authenticator holding one of the account's passkeys;
- the offer's sheet leads with this device's own authenticator;
- the screen already tells the person "This device already has a passkey";
- a wrong mark costs one sheet with the password beside it, and a 401 clears it.

**Test flakiness** (seen in combined runs). There were two causes, both test timing; the page behaved the same either way.
- *Continue's dispatch landed outside the test's `act()`.* The device-memory check ran WebCrypto on every Continue. That moved the step change outside `act()` in the tests, so an announcement assertion could run one render early. The check now answers without hashing when nothing is remembered on the device. The new tests wait for the announcement.
- *A background write from one test leaked into the next.* A "Keep me signed in" write from one test's finished sign-in (`completeLogin`, not awaited) could land in the next test and remove the handle that test had seeded. `sign-in-steps.test.tsx` now drains it in `afterEach`.

## Trade-offs to know

- **A local oracle.** Anyone using this browser can type an address and see whether this device remembers a passkey for it. The memory is a hash list in localStorage, so whoever can read it could do the same. The server learns nothing. That browser's own history usually tells more.
- **Security-key-only users never get the passkey step.** A security key reports `cross-platform`, so it is never remembered. Those users sign in with the password and then use the key as the second step, as before.
- **Safari may need a second tap.** Options older than 4 minutes are not handed out. If the step sits open longer than that and nothing refreshed it (the page refreshes on focus or visibility), the tap fetches first. Safari may then refuse the late ceremony, and the page says "tap again". The next tap has fresh options.
- **The 60-second back-off is fixed.** It matches the API's window and does not read `Retry-After`.

## Not verified

None of this has been tried in a real browser with a real passkey. Still to check on real hardware:

- Safari (Mac and iPhone): the prefetched-options tap opens the sheet on the first try.
- Hybrid (QR) assertions report `cross-platform` on Safari and Chrome, so they are not remembered.
- The dismissed-sheet note appears on iOS when the sheet is closed.
- The client log shows the different-account case.
- Real authenticators put the user handle in `response.userHandle` for discoverable passkeys on Safari, Chrome and Windows Hello.
- A 429 from a real throttler reaches the page with status 429 (not a CORS-blocked opaque error).
