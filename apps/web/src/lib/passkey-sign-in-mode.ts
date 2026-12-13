/**
 * Where a passkey comes into sign-in — two switches (owner, 2026-12-11).
 *
 * Both are the lead's subtractive kill switches: each one turns a way of
 * using a passkey ON; turning it off leaves the sign-in the owner had before
 * it existed. Neither adds anything to a server lookup: the email lookup
 * (`/auth/sign-in-options`) answers from the email's DOMAIN only, and the
 * passkey options request sends no email at all.
 *
 * ── PASSKEY_FIRST_ON_KNOWN_DEVICE (on) ─────────────────────────────────────
 * Owner: "login should start with just email and then next page knows if u
 * got passkey or needs password".
 *
 * Step 1 is the email and Continue only. After Continue (the same domain
 * lookup as before; single sign-on wins whenever the domain has it):
 *  • this browser can do passkeys AND this device remembers a passkey for
 *    that email (`lib/passkey-on-device.ts` — a hashed tag in localStorage,
 *    never a server answer) → the PASSKEY step: "Use your passkey" (the
 *    discoverable, passwordless ceremony) with "Use your password instead"
 *    under it;
 *  • otherwise → the password form, exactly as before. A password sign-in
 *    on an account with a passkey still gets the passkey as its second step
 *    (auth.service.ts `mfaRequired`), and the post-sign-in offer still
 *    offers to set one up.
 * The device is remembered when a passkey is created here or used here —
 * but not when the ceremony reports a cross-device authenticator (the QR code
 * / a phone nearby / a security key: `authenticatorAttachment:
 * 'cross-platform'`), because then the passkey is not on this device.
 *
 * `false` gives exactly the behaviour before this switch: step 2 is the
 * password form (or single sign-on) for every email, the device memory is
 * written only where it was before (a passkey created by the offer, a
 * duplicate refused there, a second-factor passkey that worked — without the
 * cross-device check), and nothing on the email step changes.
 *
 * ── PASSKEY_AUTOFILL_AND_SIGN_IN_BUTTONS (off) ────────────────────────────
 * The old passwordless entry, off since 2026-12-11 (owner: "you enter email /
 * password and then passkey"):
 *  • the email field's passkey autofill (conditional mediation, and the
 *    `webauthn` autocomplete token that asks the browser for it);
 *  • the "Sign in with a passkey" button on the email step and on the
 *    password step.
 * `true` restores those exactly as they were (the code behind them is kept).
 * This was `PASSWORDLESS_PASSKEY_SIGN_IN`.
 *
 * Neither switch touches the second-factor passkey step, the post-sign-in
 * passkey offer or "Set up a passkey on this phone".
 */
export const PASSKEY_FIRST_ON_KNOWN_DEVICE = true;

export const PASSKEY_AUTOFILL_AND_SIGN_IN_BUTTONS = false;
