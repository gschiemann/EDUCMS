/**
 * The passwordless passkey routes' per-IP throttles (2026-12-11).
 *
 * The sign-in page's passkey step (web `lib/passkey-sign-in-mode.ts`,
 * `PASSKEY_FIRST_ON_KNOWN_DEVICE`) fetches `POST /auth/passkeys/login/options`
 * as soon as a device that remembers a passkey opens the step — before any
 * tap, and again after a dismissed sheet. A school signing in at 8 a.m.
 * shares one address. So the OPTIONS route gets three times the login cap,
 * while VERIFY — where a credential is actually tested — stays at the login
 * cap.
 */
import 'reflect-metadata';
import { PasskeyController } from './passkey.controller';
import { AuthController } from './auth.controller';

const methodOf = (proto: object, name: string): object =>
  Object.getOwnPropertyDescriptor(proto, name)?.value as object;

describe('passwordless passkey throttles', () => {
  it('login/options: 30 a minute per IP — fetched before the tap, and cheap (no account, no credential)', () => {
    const handler = methodOf(PasskeyController.prototype, 'loginOptions');
    expect(Reflect.getMetadata('path', handler)).toBe('passkeys/login/options');
    expect(Reflect.getMetadata('THROTTLER:LIMITdefault', handler)).toBe(30);
    expect(Reflect.getMetadata('THROTTLER:TTLdefault', handler)).toBe(60_000);
  });

  it('login/verify stays at the /auth/login cap: 10 a minute per IP', () => {
    const handler = methodOf(PasskeyController.prototype, 'loginVerify');
    expect(Reflect.getMetadata('THROTTLER:LIMITdefault', handler)).toBe(10);
    expect(Reflect.getMetadata('THROTTLER:TTLdefault', handler)).toBe(60_000);
    expect(
      Reflect.getMetadata(
        'THROTTLER:LIMITdefault',
        methodOf(AuthController.prototype, 'login'),
      ),
    ).toBe(10);
  });
});
