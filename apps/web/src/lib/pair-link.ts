/**
 * The pairing link the dashboard's "Scan instead with phone" QR encodes:
 * `${origin}/pair?code=XXXXXX` ('[schoolId]/screens/page.tsx'). These helpers
 * read the code from that link and build the sign-in URL that returns to it.
 */

/** Pairing codes are letters and digits, 4 to 12 characters (uppercased). */
export const PAIR_CODE_PATTERN = /^[A-Z0-9]{4,12}$/;

/** A pairing code normalised to uppercase, or null when it is not one. */
export function normalisePairCode(raw: string | null | undefined): string | null {
  const c = (raw ?? '').trim().toUpperCase();
  return PAIR_CODE_PATTERN.test(c) ? c : null;
}

/** The code in a `?code=` (or `?pairingCode=`) query, normalised, or null. */
export function readPairCodeFromSearch(search: string): string | null {
  const params = new URLSearchParams(search);
  return normalisePairCode(params.get('code') ?? params.get('pairingCode'));
}

/** The /pair path to return to after sign-in, keeping a valid code. */
export function pairReturnPath(code: string | null | undefined): string {
  const c = normalisePairCode(code);
  return c ? `/pair?code=${c}` : '/pair';
}

/** The sign-in page, told to come back to /pair (with the code) afterwards. */
export function pairSignInUrl(code: string | null | undefined): string {
  return `/login?redirect=${encodeURIComponent(pairReturnPath(code))}`;
}

/** A hard navigation that replaces this history entry (seam for tests). */
export function replaceLocation(url: string): void {
  window.location.replace(url);
}

/**
 * Whether a post-sign-in redirect is exactly one of the /pair return paths
 * above. Exact shapes only, so the sign-in page's open-redirect and
 * cross-tenant guard still holds: /pair re-resolves the caller's own tenant.
 */
export function isPairReturnPath(target: string | null | undefined): boolean {
  if (!target) return false;
  return target === '/pair' || /^\/pair\?code=[A-Z0-9]{4,12}$/.test(target);
}
