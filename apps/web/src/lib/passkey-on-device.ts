/**
 * "THIS DEVICE HOLDS A PASSKEY FOR THIS ACCOUNT" — remembered per device
 * (2026-10-05).
 *
 * Owner, on his iPhone: "I just want to create a passkey on my phone and get
 * logged in." His only passkey was on his Mac, so "Use your passkey" on the
 * phone opened iOS's cross-device QR code. On a phone the second sign-in step
 * now starts with two equal choices — "Use your passkey" and "Set up a passkey
 * on this iPhone". Once this device HAS a passkey for the account the second
 * choice is noise, so later sign-ins here show only "Use your passkey". This
 * file is how the page knows.
 *
 * Written when a passkey is created on this device (the set-up path or the
 * post-sign-in offer), when the browser refuses a duplicate because this
 * device already holds one, and when "Use your passkey" just worked here.
 * Never cleared by a miss: a dismissed sheet and "no passkey here" are the
 * same error, and the list of other ways after a miss leads with "Set up a
 * passkey on this phone" either way — a stale entry costs one extra tap,
 * never a dead end.
 * Cleared (2026-12-11, `forgetPasskeyOnDevice`) only when a credential has
 * proved the entry wrong: a password sign-in for the address whose reply
 * shows the account has no passkey, or a 401 on the passkey step's verify.
 *
 * ── WHAT IS STORED ────────────────────────────────────────────────────────
 * Not the address: SHA-256 of a purpose prefix + the normalized email,
 * base64url, in a short capped list — the same "opaque value, capped, every
 * access wrapped" shape as `keep-signed-in.ts`. It decides which button is
 * shown and nothing else: it is not a credential, forging or deleting an
 * entry only changes which choices appear, and the server still decides
 * every sign-in.
 *
 * Every storage access is wrapped — Safari private mode and locked-down
 * kiosks THROW on storage, and a sign-in must never fail over a hint.
 */

export const PASSKEY_ON_DEVICE_KEY = 'venueos_passkey_on_device.v1';
/** A device is used by a handful of accounts at most; cap what is kept. */
const MAX_ENTRIES = 8;
/** Domain separation: this hash is only ever this hint. */
const PURPOSE = 'venueos-passkey-on-device:';

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * The opaque tag for an account on this device, or `null` where WebCrypto is
 * unavailable (an insecure origin — which has no WebAuthn either, so nothing
 * is lost) or there is no address.
 */
export async function passkeyOnDeviceTag(email: string): Promise<string | null> {
  try {
    const normalized = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const subtle = globalThis.crypto?.subtle;
    if (!normalized || !subtle) return null;
    const digest = await subtle.digest('SHA-256', new TextEncoder().encode(PURPOSE + normalized));
    return toBase64Url(new Uint8Array(digest));
  } catch {
    return null;
  }
}

/**
 * One remembered account. `h` (2026-12-11) is the account's WebAuthn user
 * handle — base64url(sha256(userId)), exactly what an assertion reports as
 * `response.userHandle` (`keep-signed-in.ts` `passkeyUserHandleFor`). It is
 * already an opaque hash; it lets the passkey step refuse, BEFORE verify, a
 * passkey that belongs to another account than the address typed. Entries
 * written before it are bare tag strings and read as "no handle".
 */
interface Entry {
  t: string;
  h: string | null;
}

const HANDLE_RE = /^[A-Za-z0-9_-]{8,128}$/;

function readEntries(): Entry[] {
  try {
    if (typeof window === 'undefined') return [];
    const raw = window.localStorage.getItem(PASSKEY_ON_DEVICE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    const out: Entry[] = [];
    for (const item of parsed) {
      if (typeof item === 'string') out.push({ t: item, h: null });
      else if (item && typeof item === 'object' && typeof (item as { t?: unknown }).t === 'string') {
        const h = (item as { h?: unknown }).h;
        out.push({ t: (item as { t: string }).t, h: typeof h === 'string' && HANDLE_RE.test(h) ? h : null });
      }
    }
    return out;
  } catch {
    return [];
  }
}

function writeEntries(entries: Entry[]): void {
  try {
    if (typeof window === 'undefined') return;
    // An entry with no handle is stored as the bare tag, as it always was.
    const value = entries.slice(0, MAX_ENTRIES).map((e) => (e.h ? { t: e.t, h: e.h } : e.t));
    window.localStorage.setItem(PASSKEY_ON_DEVICE_KEY, JSON.stringify(value));
  } catch {
    /* no storage — the next sign-in here simply offers both choices again */
  }
}

/**
 * This device now holds (or just used) a passkey for this account.
 * `userHandle`: the account's WebAuthn user handle when the caller knows it;
 * omitted, a handle already stored for the account is kept.
 */
export async function rememberPasskeyOnDevice(email: string, userHandle?: string | null): Promise<void> {
  const tag = await passkeyOnDeviceTag(email);
  if (!tag) return;
  const entries = readEntries();
  const previous = entries.find((e) => e.t === tag);
  const h = typeof userHandle === 'string' && HANDLE_RE.test(userHandle) ? userHandle : previous?.h ?? null;
  // Most recent first, so the cap drops the account least recently seen here.
  writeEntries([{ t: tag, h }, ...entries.filter((e) => e.t !== tag)]);
}

/** What this device remembers for the address: whether, and (when known) the account's user handle. */
export async function passkeyOnDeviceRecord(email: string): Promise<{ remembered: boolean; userHandle: string | null }> {
  // Nothing remembered on this device (most of them): answer without hashing,
  // so Continue waits on nothing but the lookup it always waited on.
  const entries = readEntries();
  if (!entries.length) return { remembered: false, userHandle: null };
  const tag = await passkeyOnDeviceTag(email);
  const entry = tag ? entries.find((e) => e.t === tag) : undefined;
  return { remembered: !!entry, userHandle: entry?.h ?? null };
}

/** Has this device held a passkey for this account? `false` when unknown. */
export async function passkeyRememberedOnDevice(email: string): Promise<boolean> {
  return (await passkeyOnDeviceRecord(email)).remembered;
}

/**
 * Forget the account on this device (2026-12-11). Called only once a
 * credential has proved the entry wrong — a password sign-in whose reply
 * shows the account has no passkey, or a passkey the server refused on the
 * passkey step — so it reveals nothing a sign-in had not already answered.
 */
export async function forgetPasskeyOnDevice(email: string): Promise<void> {
  const tag = await passkeyOnDeviceTag(email);
  if (!tag) return;
  const entries = readEntries();
  if (!entries.some((e) => e.t === tag)) return;
  writeEntries(entries.filter((e) => e.t !== tag));
}

/**
 * Was this ceremony's passkey on THIS device (2026-12-11)?
 *
 * WebAuthn reports where the authenticator lives: `'platform'` (built into
 * this device — Touch ID, Face ID, Windows Hello, a synced passkey this
 * device holds) or `'cross-platform'` (another device: a phone through the QR
 * code / nearby, or a security key). Only the second is answered `false`: the
 * passkey is not here, so remembering it would offer this device a passkey
 * step it cannot answer without the other device.
 *
 * Absent (an older browser that does not report it) is `true` — what the page
 * did before it looked. A wrong `true` costs one sheet and the password button
 * beside it, never a dead end.
 */
export function passkeyIsOnThisDevice(response: unknown): boolean {
  const attachment = (response as { authenticatorAttachment?: unknown } | null | undefined)?.authenticatorAttachment;
  return attachment !== 'cross-platform';
}
