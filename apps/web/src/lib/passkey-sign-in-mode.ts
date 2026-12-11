/**
 * Where a passkey comes into sign-in (owner, 2026-12-11).
 *
 * Owner: "enter email then enter passkey... no, you enter email / password
 * and then passkey." A passkey is the SECOND step after the password, never a
 * way round it. The API already works that way: a password sign-in on an
 * account that has a passkey returns `mfaRequired` with `mfaMethods`
 * including 'passkey' (auth.service.ts), and the page shows the passkey step.
 *
 * What this switch turns off on the sign-in page is the PASSWORDLESS entry:
 *  - the email field's passkey autofill (conditional mediation, and the
 *    `webauthn` autocomplete token that asks the browser for it);
 *  - the "Sign in with a passkey" button on the email step and on the
 *    password step.
 *
 * `true` restores those exactly as they were (the code behind them is kept).
 * The second-factor passkey step, the post-sign-in passkey offer and
 * "Set up a passkey on this phone" are not affected.
 */
export const PASSWORDLESS_PASSKEY_SIGN_IN = false;
