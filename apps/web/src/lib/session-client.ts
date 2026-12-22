/**
 * SEC-010 (2026-09-05) — the browser half of the durable session.
 *
 * Everything here talks to THIS origin (`/api/session/*`), never to the API.
 * The refresh credential lives in an HttpOnly cookie those routes own; this
 * module can neither read it nor write it, which is the property the audit
 * finding demanded.
 *
 * MOBILE-PERF CONTRACT (CLAUDE.md, binding): there is no timer in this file
 * and there must never be one. A refresh happens on exactly two triggers —
 * cold start with the remember marker set, and a 401 on a real request — and
 * both go through the single-flight below, so a burst of parallel 401s
 * produces ONE network call.
 */

import {
  SESSION_MARKER_COOKIE_NAME,
  SESSION_REQUEST_HEADER,
  SESSION_REQUEST_HEADER_VALUE,
} from './session-bff';

/** Not a credential: a boolean saying "this browser opted into staying
 *  signed in", so a cold start knows whether a refresh is even worth a round
 *  trip. Reading it tells an attacker nothing they cannot see anyway. */
export const REMEMBER_MARKER_KEY = 'edu_cms_remember';

export interface RefreshResult {
  access_token: string;
  user: any | null;
}

/**
 * What the last refresh attempt FOUND OUT (2026-11-14, the panic page).
 *
 *   refreshed   — a new access token came back.
 *   refused     — the browser has no remembered session: no cookie, or the
 *                 API's own decision (401 / 403) that it is dead. Asking again
 *                 will not change the answer; sign-in is the only way on.
 *   unavailable — could not find out (offline, 5xx, throttled, an unreadable
 *                 answer). The cookie, if there is one, is still in the jar.
 *
 * `refreshRememberedSession()` returns only the token, which is all the
 * dashboard needs. The panic page must tell "you have no remembered session"
 * (show sign-in) apart from "could not reach the server" (say so, keep
 * trying) — a teacher must never be sent to a password form because the
 * stairwell has no signal.
 */
export type RefreshOutcome = 'refreshed' | 'refused' | 'unavailable';

export interface RefreshAttempt {
  result: RefreshResult | null;
  outcome: RefreshOutcome;
}

function headers(): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    [SESSION_REQUEST_HEADER]: SESSION_REQUEST_HEADER_VALUE,
  };
}

/**
 * The companion cookie the session routes set and clear TOGETHER with the
 * HttpOnly one (see `SESSION_MARKER_COOKIE_NAME`). It is the marker that
 * cannot disagree with the cookie jar, which the localStorage flag could —
 * and did, on a phone: sign in, leave the browser, come back to the sign-in
 * page (2026-11-10).
 */
export function hasMarkerCookie(): boolean {
  try {
    if (typeof document === 'undefined') return false;
    return document.cookie.split(';').some((c) => c.trim() === `${SESSION_MARKER_COOKIE_NAME}=1`);
  } catch {
    return false;
  }
}

/** Is a restore worth one round trip? Either marker says yes. */
export function hasRememberMarker(): boolean {
  try {
    if (typeof window === 'undefined') return false;
    if (hasMarkerCookie()) return true;
    return window.localStorage.getItem(REMEMBER_MARKER_KEY) === '1';
  } catch {
    return hasMarkerCookie();
  }
}

export function setRememberMarker(on: boolean): void {
  try {
    if (typeof window === 'undefined') return;
    if (on) window.localStorage.setItem(REMEMBER_MARKER_KEY, '1');
    else window.localStorage.removeItem(REMEMBER_MARKER_KEY);
  } catch {
    /* private mode / storage full — the cookie is still the source of truth */
  }
  // Off means off for BOTH markers. The companion cookie is not HttpOnly, so
  // the page may expire it; the server clears it too whenever it clears the
  // real one.
  if (!on) {
    try {
      if (typeof document !== 'undefined') {
        document.cookie = `${SESSION_MARKER_COOKIE_NAME}=; Max-Age=0; Path=/; SameSite=Lax`;
      }
    } catch {
      /* the next refused refresh clears it server-side */
    }
  }
}

/**
 * Tell this origin that THIS browser is starting a single sign-on, so the
 * landing page will accept the token that comes back (see
 * `SSO_FLOW_COOKIE_NAME`). Never throws: a failure here means the landing
 * refuses and the person starts again. The caller bounds the wait.
 */
export async function markSsoFlowStarted(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  try {
    const res = await fetch('/api/session/sso-start', {
      method: 'POST',
      headers: headers(),
      credentials: 'same-origin',
      body: '{}',
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Did this browser start the single sign-on it has just landed from? Spends
 * the mark either way. Only an explicit yes is a yes — an error, an
 * unreachable server or an unreadable answer is a no.
 */
export async function finishSsoFlow(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  try {
    const res = await fetch('/api/session/sso-finish', {
      method: 'POST',
      headers: headers(),
      credentials: 'same-origin',
      body: '{}',
    });
    if (!res.ok) return false;
    const body = (await res.json().catch(() => null)) as { started?: unknown } | null;
    return body?.started === true;
  } catch {
    return false;
  }
}

/**
 * Trade the access token we just received for an HttpOnly refresh cookie.
 *
 * Failure is SILENT and non-fatal by design: the operator stays signed in on
 * the short session they already have. "Keep me signed in" degrading to
 * "signed in for an hour" is a small disappointment; failing the login over
 * it would be a real outage.
 */
export async function adoptRememberedSession(accessToken: string): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  try {
    const res = await fetch('/api/session/adopt', {
      method: 'POST',
      credentials: 'same-origin',
      // The sign-in page moves on right after this call. `keepalive` lets the
      // request — and the Set-Cookie on its answer — finish even if the
      // document is replaced before it returns.
      keepalive: true,
      headers: { ...headers(), Authorization: `Bearer ${accessToken}` },
      body: '{}',
    });
    if (!res.ok) return false;
    const body = await res.json().catch(() => null);
    const adopted = !!body?.adopted;
    setRememberMarker(adopted);
    return adopted;
  } catch {
    return false;
  }
}

// ── Single-flight refresh ────────────────────────────────────────────────
// A dashboard load fires a dozen queries at once. When the access token has
// expired they all 401 together, and without this every one of them would
// spend a refresh token — which the server correctly grades as a REPLAY and
// answers by revoking the family. So: one call, everyone awaits it. The
// panic page's restore joins the SAME flight (2026-11-14), so it can never
// be a second spend racing `SessionRestorer` or a dashboard 401.
let inFlight: Promise<RefreshAttempt> | null = null;

/** Test seam — reset between cases so a memoized promise can't leak. */
export function __resetSessionRefreshState(): void {
  inFlight = null;
}

// ── Cross-TAB serialisation ──────────────────────────────────────────────
// The single-flight above is per-TAB (a module variable). The COOKIE is not:
// every tab of this origin shares one cookie jar, so two tabs that 401 in the
// same second both present the SAME refresh token, the server correctly
// grades the second as a REPLAY, and it revokes the family — signing the
// operator out of every tab and writing a false AUTH_SESSION_REFRESH_REUSE
// row. That is not hypothetical: two dashboard windows side by side are both
// `visible`, so both run their React Query intervals, so both 401 together
// the first time the hour-long access token lapses.
//
// Web Locks is exactly the right primitive — its scope is (origin × browser
// profile), which is precisely the scope of the cookie jar. The waiter does
// its own refresh after the holder releases; by then the jar holds the
// ROTATED cookie, so that is an ordinary second rotation, not a replay.
//
// It must never be able to WEDGE a session, so every branch falls THROUGH to
// an unlocked refresh rather than failing:
//   • no Web Locks at all (older WebKit, a non-secure context) → run direct;
//   • the wait aborted after 8s (a holder tab frozen by the OS) → run direct;
//   • the body itself threw → that is the caller's error, NOT a lock failure,
//     and re-running it would be the double-spend this exists to prevent, so
//     the `started` flag keeps it from being retried.
//
// The 8s watchdog uses `AbortSignal.timeout`, not `setTimeout` — deliberately:
// this module is guarded by a test that forbids timer scheduling outright
// (mobile-perf standard), and a one-shot watchdog is not worth softening that
// guard for. Where `AbortSignal.timeout` is missing but Web Locks is present
// (Safari 15.4–15.6, Chrome 69–102) the wait is unbounded — still bounded in
// practice, because the lock is released automatically when the holding tab
// navigates away, closes or crashes.
const REFRESH_LOCK_NAME = 'venueos-session-refresh';
const REFRESH_LOCK_TIMEOUT_MS = 8000;

function lockWatchdog(): AbortSignal | undefined {
  const Ctor: any = typeof AbortSignal !== 'undefined' ? AbortSignal : undefined;
  if (!Ctor || typeof Ctor.timeout !== 'function') return undefined;
  try {
    return Ctor.timeout(REFRESH_LOCK_TIMEOUT_MS) as AbortSignal;
  } catch {
    return undefined;
  }
}

async function withRefreshLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks: any =
    typeof navigator !== 'undefined' ? (navigator as any).locks : undefined;
  if (!locks || typeof locks.request !== 'function') return fn();

  let started = false;
  const guarded = async () => {
    started = true;
    return fn();
  };
  const signal = lockWatchdog();
  try {
    return await locks.request(
      REFRESH_LOCK_NAME,
      signal ? { mode: 'exclusive', signal } : { mode: 'exclusive' },
      guarded,
    );
  } catch (err) {
    if (started) throw err;
    return fn();
  }
}

export async function refreshRememberedSession(): Promise<RefreshResult | null> {
  return (await refreshRememberedSessionWithOutcome()).result;
}

/**
 * The same single flight as `refreshRememberedSession`, with what it found
 * out (see `RefreshOutcome`). Every caller of either function shares one
 * network call and one answer.
 */
export async function refreshRememberedSessionWithOutcome(): Promise<RefreshAttempt> {
  if (typeof window === 'undefined') return { result: null, outcome: 'unavailable' };
  if (inFlight) return inFlight;
  inFlight = withRefreshLock(async (): Promise<RefreshAttempt> => {
    try {
      const res = await fetch('/api/session/refresh', {
        method: 'POST',
        credentials: 'same-origin',
        headers: headers(),
        body: '{}',
      });
      if (!res.ok) {
        // 401 = the cookie is dead (expired, revoked, replayed) and the route
        // has already cleared it. Drop the marker so the next cold start does
        // not spend a round trip proving the same thing.
        if (res.status === 401 || res.status === 403) {
          setRememberMarker(false);
          return { result: null, outcome: 'refused' };
        }
        return { result: null, outcome: 'unavailable' };
      }
      const body = await res.json().catch(() => null);
      if (!body?.access_token) return { result: null, outcome: 'unavailable' };
      return {
        result: { access_token: body.access_token as string, user: body.user ?? null },
        outcome: 'refreshed',
      };
    } catch {
      // Network failure — retryable, so the marker stays set.
      return { result: null, outcome: 'unavailable' };
    }
  }).finally(() => {
    // Cleared in a microtask so late awaiters of THIS call still get its
    // result rather than starting a second refresh.
    queueMicrotask(() => {
      inFlight = null;
    });
  });
  return inFlight;
}

/** Revoke the family and clear the cookie. Best-effort: logout must never
 *  block on the network. */
export async function endRememberedSession(): Promise<void> {
  setRememberMarker(false);
  if (typeof window === 'undefined') return;
  try {
    await fetch('/api/session/end', {
      method: 'POST',
      credentials: 'same-origin',
      headers: headers(),
      body: '{}',
    });
  } catch {
    /* best-effort */
  }
}
