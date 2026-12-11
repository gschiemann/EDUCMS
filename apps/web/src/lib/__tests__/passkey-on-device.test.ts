/**
 * "This device holds a passkey for this account" — the per-device memory
 * behind the phone's sign-in choices (2026-10-05). See
 * `lib/passkey-on-device.ts` for why it exists and why what is stored is a
 * hash, never the address.
 */
import { createHash, webcrypto } from 'crypto';
import { TextEncoder as NodeTextEncoder } from 'util';
import {
  PASSKEY_ON_DEVICE_KEY,
  forgetPasskeyOnDevice,
  passkeyIsOnThisDevice,
  passkeyOnDeviceRecord,
  passkeyOnDeviceTag,
  passkeyRememberedOnDevice,
  rememberPasskeyOnDevice,
} from '../passkey-on-device';

// jsdom has neither WebCrypto's `subtle` nor TextEncoder; real browsers on a
// secure origin (the only place WebAuthn exists) have both.
const realSubtle = Object.getOwnPropertyDescriptor(globalThis.crypto, 'subtle');
const realEncoder = (globalThis as { TextEncoder?: unknown }).TextEncoder;
beforeAll(() => {
  Object.defineProperty(globalThis.crypto, 'subtle', { value: webcrypto.subtle, configurable: true });
  (globalThis as { TextEncoder?: unknown }).TextEncoder = NodeTextEncoder;
});
afterAll(() => {
  if (realSubtle) Object.defineProperty(globalThis.crypto, 'subtle', realSubtle);
  else delete (globalThis.crypto as { subtle?: unknown }).subtle;
  (globalThis as { TextEncoder?: unknown }).TextEncoder = realEncoder;
});

beforeEach(() => localStorage.clear());

const stored = (): unknown => JSON.parse(localStorage.getItem(PASSKEY_ON_DEVICE_KEY) ?? 'null');

describe('what is stored', () => {
  it('is an opaque SHA-256 tag — never the address', async () => {
    await rememberPasskeyOnDevice('owner@venueos.example');
    const raw = localStorage.getItem(PASSKEY_ON_DEVICE_KEY) ?? '';
    expect(raw).not.toContain('owner');
    expect(raw).not.toContain('venueos.example');
    const expected = createHash('sha256')
      .update('venueos-passkey-on-device:owner@venueos.example')
      .digest('base64url');
    expect(stored()).toEqual([expected]);
    expect(await passkeyOnDeviceTag('owner@venueos.example')).toBe(expected);
  });

  it('the same address however it was typed (case, spaces) is the same account', async () => {
    await rememberPasskeyOnDevice('  Owner@VenueOS.example ');
    expect(await passkeyRememberedOnDevice('owner@venueos.example')).toBe(true);
  });
});

describe('remember → the next sign-in on this device knows', () => {
  it('an account never seen here is not remembered', async () => {
    expect(await passkeyRememberedOnDevice('owner@venueos.example')).toBe(false);
  });

  it('remembered for THAT account only — another person on the same phone still gets both choices', async () => {
    await rememberPasskeyOnDevice('owner@venueos.example');
    expect(await passkeyRememberedOnDevice('owner@venueos.example')).toBe(true);
    expect(await passkeyRememberedOnDevice('front-desk@venueos.example')).toBe(false);
  });

  it('remembering twice keeps one entry; the most recent account comes first; the list is capped at 8', async () => {
    await rememberPasskeyOnDevice('a@x.example');
    await rememberPasskeyOnDevice('a@x.example');
    expect(stored()).toHaveLength(1);
    for (let i = 0; i < 10; i += 1) await rememberPasskeyOnDevice(`user${i}@x.example`);
    const list = stored() as string[];
    expect(list).toHaveLength(8);
    expect(list[0]).toBe(await passkeyOnDeviceTag('user9@x.example'));
    // The account least recently seen here is the one that fell off.
    expect(await passkeyRememberedOnDevice('a@x.example')).toBe(false);
    expect(await passkeyRememberedOnDevice('user2@x.example')).toBe(true);
  });
});

describe('never fails a sign-in', () => {
  it('no WebCrypto (an insecure origin — no WebAuthn there either): not remembered, nothing written, no throw', async () => {
    Object.defineProperty(globalThis.crypto, 'subtle', { value: undefined, configurable: true });
    try {
      await expect(rememberPasskeyOnDevice('owner@venueos.example')).resolves.toBeUndefined();
      expect(localStorage.length).toBe(0);
      await expect(passkeyRememberedOnDevice('owner@venueos.example')).resolves.toBe(false);
    } finally {
      Object.defineProperty(globalThis.crypto, 'subtle', { value: webcrypto.subtle, configurable: true });
    }
  });

  it('storage that THROWS (Safari private mode, a locked-down kiosk): not remembered, no throw', async () => {
    const get = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('SecurityError'); });
    const set = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('QuotaExceededError'); });
    try {
      await expect(rememberPasskeyOnDevice('owner@venueos.example')).resolves.toBeUndefined();
      await expect(passkeyRememberedOnDevice('owner@venueos.example')).resolves.toBe(false);
    } finally {
      get.mockRestore();
      set.mockRestore();
    }
  });

  it('garbage in storage reads as "not remembered" and is replaced by the next write', async () => {
    localStorage.setItem(PASSKEY_ON_DEVICE_KEY, '{not json');
    expect(await passkeyRememberedOnDevice('owner@venueos.example')).toBe(false);
    localStorage.setItem(PASSKEY_ON_DEVICE_KEY, JSON.stringify({ owner: true }));
    expect(await passkeyRememberedOnDevice('owner@venueos.example')).toBe(false);
    await rememberPasskeyOnDevice('owner@venueos.example');
    expect(await passkeyRememberedOnDevice('owner@venueos.example')).toBe(true);
  });

  it('no address → nothing remembered, nothing written', async () => {
    await rememberPasskeyOnDevice('   ');
    expect(localStorage.length).toBe(0);
    expect(await passkeyRememberedOnDevice('')).toBe(false);
  });
});

describe('passkeyIsOnThisDevice — only a cross-device authenticator is "not here"', () => {
  it('platform (Touch ID, Face ID, Windows Hello, a synced passkey this device holds) → here', () => {
    expect(passkeyIsOnThisDevice({ authenticatorAttachment: 'platform' })).toBe(true);
  });
  it('cross-platform (the QR code, a phone nearby, a security key) → not here', () => {
    expect(passkeyIsOnThisDevice({ authenticatorAttachment: 'cross-platform' })).toBe(false);
  });
  it('not reported (an older browser) → here, as the page always assumed', () => {
    expect(passkeyIsOnThisDevice({})).toBe(true);
    expect(passkeyIsOnThisDevice(null)).toBe(true);
    expect(passkeyIsOnThisDevice(undefined)).toBe(true);
  });
});

describe('the account\'s user handle, kept beside the tag (2026-12-11)', () => {
  const HANDLE_A = 'aGFuZGxlLWE';
  const HANDLE_B = 'aGFuZGxlLWI';

  it('remembered with a handle → the record carries it; the address is still never stored', async () => {
    await rememberPasskeyOnDevice('owner@venueos.example', HANDLE_A);
    expect(await passkeyOnDeviceRecord('owner@venueos.example')).toEqual({ remembered: true, userHandle: HANDLE_A });
    expect(localStorage.getItem(PASSKEY_ON_DEVICE_KEY)).not.toContain('owner');
  });

  it('an old entry (a bare tag, written before handles) reads as remembered with no handle', async () => {
    const tag = await passkeyOnDeviceTag('owner@venueos.example');
    localStorage.setItem(PASSKEY_ON_DEVICE_KEY, JSON.stringify([tag]));
    expect(await passkeyOnDeviceRecord('owner@venueos.example')).toEqual({ remembered: true, userHandle: null });
    expect(await passkeyRememberedOnDevice('owner@venueos.example')).toBe(true);
  });

  it('remembering again WITHOUT a handle keeps the one already stored; WITH one replaces it', async () => {
    await rememberPasskeyOnDevice('owner@venueos.example', HANDLE_A);
    await rememberPasskeyOnDevice('owner@venueos.example');
    expect((await passkeyOnDeviceRecord('owner@venueos.example')).userHandle).toBe(HANDLE_A);
    await rememberPasskeyOnDevice('owner@venueos.example', HANDLE_B);
    expect((await passkeyOnDeviceRecord('owner@venueos.example')).userHandle).toBe(HANDLE_B);
    expect(stored()).toHaveLength(1);
  });

  it('a junk handle is not stored', async () => {
    await rememberPasskeyOnDevice('owner@venueos.example', 'not a handle!' as string);
    expect((await passkeyOnDeviceRecord('owner@venueos.example')).userHandle).toBeNull();
  });

  it('never remembered → { remembered: false, userHandle: null }', async () => {
    expect(await passkeyOnDeviceRecord('owner@venueos.example')).toEqual({ remembered: false, userHandle: null });
  });
});

describe('forgetPasskeyOnDevice — a stale entry is cleared once a credential proved it wrong', () => {
  it('forgets THAT account only', async () => {
    await rememberPasskeyOnDevice('owner@venueos.example', 'aGFuZGxl');
    await rememberPasskeyOnDevice('front-desk@venueos.example');
    await forgetPasskeyOnDevice('  Owner@VenueOS.example ');
    expect(await passkeyRememberedOnDevice('owner@venueos.example')).toBe(false);
    expect(await passkeyRememberedOnDevice('front-desk@venueos.example')).toBe(true);
  });

  it('nothing remembered, no address, or storage that throws: no throw', async () => {
    await expect(forgetPasskeyOnDevice('owner@venueos.example')).resolves.toBeUndefined();
    await expect(forgetPasskeyOnDevice('')).resolves.toBeUndefined();
    const set = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('QuotaExceededError'); });
    try {
      await expect(forgetPasskeyOnDevice('owner@venueos.example')).resolves.toBeUndefined();
    } finally {
      set.mockRestore();
    }
  });
});
