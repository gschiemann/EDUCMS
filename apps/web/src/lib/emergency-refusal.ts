/**
 * Why the server refused an alert or an all-clear (an HTTP 403), 2026-12-25.
 *
 * A 403 has several reasons, and each asks for something different: finish
 * setting up the account, confirm the email, ask an administrator. /panic
 * showed every one of them as "Your account no longer has emergency-trigger
 * authority". The API's `code` says which one it is; where the code is only
 * the generic FORBIDDEN, the API's own sentence does.
 *
 * Nothing here guesses. A refusal this file does not know is handed on in the
 * server's words, and one that came with no words is called unexplained.
 */
import { failedStatusOf } from './panic-auth';

export type EmergencyRefusal =
  /** First-login setup is not finished (apps/api/src/auth/jwt-auth.guard.ts). */
  | { kind: 'setup' }
  /** The email of a self-signup is not confirmed yet (the same guard). */
  | { kind: 'email' }
  /** The session's location is no longer one of this person's (user-scope.interceptor.ts). */
  | { kind: 'location' }
  /** This phone's own credential cannot send at the moment (/api/panic/trigger). */
  | { kind: 'phone' }
  /** No emergency authority: the role check (apps/api/src/auth/rbac.guard.ts). */
  | { kind: 'authority' }
  /** Any other reason, in the server's own words. */
  | { kind: 'server'; message: string }
  /** No reason given, e.g. a web filter answered in the server's place. */
  | { kind: 'unexplained' };

/**
 * The role check's sentence. Its code is the generic FORBIDDEN, which other
 * refusals carry too, so the sentence is what tells it apart. A test compares
 * this with the guard's source; if they ever differ, the new sentence is shown
 * as the server wrote it, never a wrong reason.
 */
export const ROLE_REFUSAL_MESSAGE = "You don't have permission to do this. Ask an administrator if you need access.";

/** The code /panic gives a send that /api/panic/trigger answered 403 "unavailable". */
export const PANIC_PHONE_UNAVAILABLE = 'PANIC_DEVICE_UNAVAILABLE';

/** The server's sentence in "Emergency broadcast failed: 403 — …", or ''. */
function serverMessageOf(error: string): string {
  return /failed:\s*\d{3}\s+—\s+([\s\S]+)$/.exec(error)?.[1].trim() ?? '';
}

/**
 * Why a `broadcastEmergency` / `allClearEmergency` result was refused, or null
 * when it is not a 403.
 */
export function emergencyRefusalOf(result: { error?: string; code?: string } | null | undefined): EmergencyRefusal | null {
  const error = result?.error ?? '';
  if (failedStatusOf(error) !== 403) return null;
  const code = result?.code;
  switch (code) {
    case 'SETUP_REQUIRED':
      return { kind: 'setup' };
    case 'EMAIL_VERIFICATION_REQUIRED':
      return { kind: 'email' };
    case 'LOCATION_ACCESS_REVOKED':
      return { kind: 'location' };
    case PANIC_PHONE_UNAVAILABLE:
      return { kind: 'phone' };
  }
  const message = serverMessageOf(error);
  // An all-clear's result carries the code but not the sentence. FORBIDDEN is
  // then read as the role check, as it always was.
  if (message === ROLE_REFUSAL_MESSAGE || (!message && code === 'FORBIDDEN')) return { kind: 'authority' };
  if (message || code) return { kind: 'server', message: message || code! };
  return { kind: 'unexplained' };
}
