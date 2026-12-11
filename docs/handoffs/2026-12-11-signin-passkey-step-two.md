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

- New: `apps/web/src/app/login/__tests__/passkey-first-step.test.tsx`, 19 tests.
- Added to the lib tests:
  - `sign-in-steps.test.ts`: 4 reducer tests for the passkey step.
  - `passkey-on-device.test.ts`: 3 tests for the cross-device check.
- Existing tests changed:
  - Three page test files mock the switch module. Their mock now names the renamed switch and sets the new one as shipped.
  - Two tests in `passkey-phone-setup.test.tsx` signed in again on a device that remembers a passkey and expected the password form. They now reach the second-factor step through "Use your password instead". What they check about that step is unchanged.

## Not verified

None of this has been tried in a real browser with a real passkey. Still to check on real hardware:

- Safari (Mac and iPhone): the prefetched-options tap opens the sheet on the first try.
- Hybrid (QR) assertions report `cross-platform` on Safari and Chrome, so they are not remembered.
- The dismissed-sheet note appears on iOS when the sheet is closed.
- The client log shows the different-account case.
