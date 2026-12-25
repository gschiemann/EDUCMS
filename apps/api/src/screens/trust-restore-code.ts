/**
 * The restore code (2026-12-02).
 *
 * A screen whose credential needs repair runs on a temporary (bootstrap)
 * credential and keeps playing. The dashboard's "Restore trust" lets its next
 * register renew to a proven credential. That click names a screen ROW; it
 * says nothing about which device is holding which temporary credential. The
 * restore code is what ties the two together:
 *
 *   1. every temporary credential carries a short code in its `rc` claim, and
 *      the register response hands the same code to the player, which shows
 *      it on the glass;
 *   2. the operator types the code they read off the glass into "Restore
 *      trust"; the server keeps a hash of it on the screen row;
 *   3. the renewal is given only to a temporary credential whose `rc` hashes
 *      to the stored value, minted before the operator's action, inside the
 *      rotation window. It is one-shot: the renewal clears the stored hash.
 *
 * The code is not a secret on its own — it is on the glass. It selects one
 * credential; possession of that credential is still what is proven.
 *
 * FAILURE DIRECTION. No code typed, a mistyped code, a player too old to show
 * one, or a credential minted before codes existed: the renewal is refused
 * and the screen stays on its temporary credential. Content keeps playing and
 * the manifest poll keeps carrying alerts, exactly as before the operator
 * clicked. Nothing here can take a credential away from a screen.
 *
 * Pure module: no Prisma, no Nest, no clock.
 */
import * as crypto from 'crypto';

/** Same alphabet family as the pairing code: upper-case letters and digits. */
const RESTORE_CODE_SHAPE = /^[A-Z0-9]{6,8}$/;

/** Trim + upper-case what an operator typed; `null` when it cannot be a code. */
export function normalizeRestoreCode(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const code = input.replace(/[\s-]/g, '').toUpperCase();
  return RESTORE_CODE_SHAPE.test(code) ? code : null;
}

/** The value stored on `Screen.trustRestoreCodeHash`. Bound to the screen id. */
export function hashRestoreCode(screenId: string, code: string): string {
  return crypto.createHash('sha256').update(`${screenId}:${code}`).digest('hex');
}

/**
 * Is a restore waiting on this row? A code is stored, and the rotation that
 * armed it is younger than `windowMs` (the credential rotation window). An
 * operator's restore is honoured inside that window and never after it.
 */
export function restoreIsWaiting(
  storedHash: string | null | undefined,
  armedAt: Date | string | null | undefined,
  nowMs: number,
  windowMs: number,
): boolean {
  if (typeof storedHash !== 'string' || storedHash.length !== 64) return false;
  if (!armedAt) return false;
  const armedMs = new Date(armedAt).getTime();
  if (!Number.isFinite(armedMs)) return false;
  return nowMs - armedMs < windowMs;
}

/** The restore code a VERIFIED temporary credential carries, or `null`. */
export function restoreCodeFromClaim(decoded: unknown): string | null {
  if (!decoded || typeof decoded !== 'object') return null;
  return normalizeRestoreCode((decoded as { rc?: unknown }).rc);
}

/**
 * Does this verified credential carry the code an operator armed?
 * Constant-time on the hash; `false` whenever either side is missing.
 */
export function restoreCodeMatches(
  screenId: string,
  decoded: unknown,
  storedHash: string | null | undefined,
): boolean {
  if (typeof storedHash !== 'string' || storedHash.length !== 64) return false;
  const code = restoreCodeFromClaim(decoded);
  if (!code) return false;
  const presented = Buffer.from(hashRestoreCode(screenId, code), 'hex');
  const stored = Buffer.from(storedHash, 'hex');
  return presented.length === stored.length && crypto.timingSafeEqual(presented, stored);
}
