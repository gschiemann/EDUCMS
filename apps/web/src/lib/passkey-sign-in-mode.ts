/**
 * Where a passkey comes into sign-in — three switches (owner, 2026-12-15).
 *
 * Owner, 2026-12-15: "I thought we fixed that so that if you had a passkey it
 * skipped password and just asked for passkey" and "It should be like every
 * other passkey site in the world." That SUPERSEDES the owner's 2026-12-11
 * instruction ("you enter email / password and then passkey"). Sign-in can
 * offer a passkey three ways:
 *
 *   1. the email field's passkey AUTOFILL (conditional mediation);
 *   2. a visible "Sign in with a passkey" BUTTON on the email step;
 *   3. identifier-first: after Continue, the PASSKEY STEP when this browser
 *      can do passkeys and either this device remembers a passkey for the
 *      address or the server says the account has one — and its prompt opens
 *      by itself where the browser allows it.
 *
 * Since later on 2026-12-15 only the third is on (the owner chose the
 * recommendation "email, then passkey"): 1 and 2 were on for some hours that
 * day and are off again (`PASSKEY_AUTOFILL_AND_SIGN_IN_BUTTONS`).
 *
 * Each switch is a lead's subtractive kill switch: turning it off leaves the
 * sign-in as it was before that way existed. None of them touches the
 * second-factor passkey step after a password, the post-sign-in passkey offer
 * or "Set up a passkey on this phone".
 *
 * ── PASSKEY_FIRST_ON_KNOWN_DEVICE (on) — the passkey step ─────────────────
 * Step 1 is the email, Continue (and the two ways above). After Continue
 * (single sign-on wins whenever the domain has it):
 *  • this browser can do passkeys AND (this device remembers a passkey for
 *    that email — `lib/passkey-on-device.ts`, a hashed tag in localStorage —
 *    OR the email lookup `/auth/sign-in-options` answered `passkey: true`,
 *    the account holds a passkey) → the PASSKEY step: "Use your passkey" (the
 *    discoverable, passwordless ceremony) with "Use your password instead"
 *    under it;
 *  • otherwise → the password form. A password sign-in on an account with a
 *    passkey still gets the passkey as its second step (auth.service.ts
 *    `mfaRequired`), and the post-sign-in offer still offers to set one up.
 * The server's answer (2026-12-15, the owner's decision: the lookup tells
 * whoever types an address whether that account has a passkey) never writes
 * or clears the device note. An answer without the field — an older API, the
 * API switch `SIGN_IN_PASSKEY_LOOKUP_DISABLED`, a failed or throttled lookup
 * — leaves the note to decide, exactly as before the field existed. When
 * only the server chose the step, the step says "This account has a passkey"
 * (it may be on another device), not "This device has a passkey".
 * The device is remembered when a passkey is created here or used here —
 * but not when the ceremony reports a cross-device authenticator (the QR code
 * / a phone nearby / a security key: `authenticatorAttachment:
 * 'cross-platform'`), because then the passkey is not on this device.
 *
 * `false` gives the behaviour before this switch: step 2 is the password form
 * (or single sign-on) for every email, the server's answer is ignored, the
 * device memory is written only where it was before (a passkey created by the
 * offer, a duplicate refused there, a second-factor passkey that worked —
 * without the cross-device check), and nothing on the email step changes.
 *
 * ── PASSKEY_STEP_OPENS_ITSELF (on) — the step's prompt starts on arrival ──
 * When the passkey step arrives (and this browser has already accepted the
 * agreement, and the options request is not throttled), the passkey prompt is
 * started once, without a tap. Chromium allows that. Safari may refuse a
 * prompt started after an awaited request, for want of a fresh tap: a refusal
 * that quick (a `NotAllowedError` in under 2 s) shows nothing at all, and
 * "Use your passkey" is the one tap. A prompt the person cancels shows the
 * calm "No passkey was used" note with the password one tap away. It opens at
 * most once per arrival on the step — never again by itself after a cancel, a
 * refusal or a refused verify. `false`: the step waits for the tap, as on
 * 2026-12-11.
 *
 * ── PASSKEY_AUTOFILL_AND_SIGN_IN_BUTTONS (off) — autofill and the button ──
 *  • the email field's passkey autofill (conditional mediation, and the
 *    `webauthn` autocomplete token that asks the browser for it). The
 *    waiting request is ended before any other passkey prompt starts — one
 *    WebAuthn request at a time, through the library's single abort service;
 *  • the "Sign in with a passkey" button on the email step and on the
 *    password step.
 * Both are the same discoverable request for every visitor (no email is
 * sent). Off since 2026-12-11, on for some hours on 2026-12-15, off again the
 * same day by the owner's choice: sign-in is the email, then the passkey step
 * (or the password where the account has no passkey). `false` takes them away
 * and leaves the passkey step; `true` brings both back, and the tests of both
 * modes stay. This was `PASSWORDLESS_PASSKEY_SIGN_IN`.
 */
export const PASSKEY_FIRST_ON_KNOWN_DEVICE = true;

export const PASSKEY_STEP_OPENS_ITSELF = true;

export const PASSKEY_AUTOFILL_AND_SIGN_IN_BUTTONS = false;
