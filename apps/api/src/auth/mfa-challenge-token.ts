/**
 * The short-lived JWT minted between successful password verification
 * and successful MFA challenge. Lives in its own file so both
 * AuthService (issues) and MfaController (verifies) can import the
 * shared constants without a circular dep.
 *
 * Structure of the token payload:
 *   {
 *     sub: userId,
 *     purpose: 'mfa_challenge',
 *     rememberMe: boolean,   // passed back from /auth/login so the
 *                            //   finalized session honors the
 *                            //   user's "stay signed in" choice
 *     jti: 32 hex characters, // this challenge's id: it is finished once
 *                            //   (MfaRateLimiter.finishChallenge)
 *     iat, exp                // standard JWT claims
 *   }
 *
 * The `purpose` claim is the critical guard — a normal user JWT
 * lacks it, so an attacker can't trade an existing session token
 * for an MFA-bypass mid-flight.
 */

import { randomBytes } from 'crypto';
import type { JwtService } from '@nestjs/jwt';
import { requireSecret } from '../security/required-secret';
import { USER_JWT_ALGORITHMS } from './jwt-algorithms';

export const MFA_CHALLENGE_PURPOSE = 'mfa_challenge';
export const MFA_CHALLENGE_TTL = '5m';

export function issueMfaChallengeToken(
  jwt: JwtService,
  userId: string,
  rememberMe: boolean | undefined,
): string {
  return jwt.sign(
    {
      sub: userId,
      purpose: MFA_CHALLENGE_PURPOSE,
      rememberMe: !!rememberMe,
      jti: randomBytes(16).toString('hex'),
    },
    { expiresIn: MFA_CHALLENGE_TTL },
  );
}

/**
 * The id a challenge is finished under. A token minted before the id existed
 * (they live five minutes) goes by the first half of its signature: different
 * for every token, and in the same shape.
 */
export function mfaChallengeId(
  payload: { jti?: unknown } | null | undefined,
  token: string,
): string {
  const jti = payload?.jti;
  if (typeof jti === 'string' && /^[0-9a-f]{32}$/.test(jti)) return jti;
  return Buffer.from(token.split('.')[2] ?? '', 'base64url')
    .subarray(0, 16)
    .toString('hex');
}

/**
 * Verify a partial `mfaToken` and return its subject, or `null` for ANY
 * failure (bad signature, expired, wrong algorithm, a normal session token
 * that lacks the `purpose` claim). The same checks `MfaController.challenge`
 * and `PasskeyController.userIdFromMfaToken` run inline; the emailed-code
 * controller (2026-10-05) is the first caller of this shared copy.
 */
export async function verifyMfaChallengeToken(
  jwt: JwtService,
  token: string,
): Promise<{ userId: string; rememberMe: boolean; challengeId: string; issuedAt: number } | null> {
  let payload: { sub?: unknown; purpose?: unknown; rememberMe?: unknown; jti?: unknown; iat?: unknown };
  try {
    payload = await jwt.verifyAsync(token, {
      secret: requireSecret('JWT_SECRET', {
        devFallback: 'dev_only_jwt_secret_CHANGE_ME',
      }),
      // Pinned, same as the session guard — see jwt-algorithms.ts.
      algorithms: USER_JWT_ALGORITHMS,
    });
  } catch {
    return null;
  }
  // The `purpose` claim is the critical guard: a normal session JWT lacks it,
  // so a stolen access token cannot be traded for a second-factor pass.
  if (payload?.purpose !== MFA_CHALLENGE_PURPOSE) return null;
  if (typeof payload.sub !== 'string' || !payload.sub) return null;
  return {
    userId: payload.sub,
    rememberMe: payload.rememberMe === true,
    challengeId: mfaChallengeId(payload, token),
    issuedAt: mfaChallengeIssuedAt(payload),
  };
}

/** When a challenge was minted, in whole seconds. Unknown counts as the oldest there is. */
export function mfaChallengeIssuedAt(payload: { iat?: unknown } | null | undefined): number {
  return typeof payload?.iat === 'number' ? payload.iat : 0;
}

/**
 * Did an administrator reset this person's two-step sign-in after this sign-in began? Then it is
 * over: whoever knew the old password must not carry on, least of all to set up a factor of their
 * own on an account that has just lost its factors. The next sign-in is a new one.
 *
 * Read from the reset's own audit row, written in the same transaction as the reset, so it does not
 * depend on Redis. A challenge lives five minutes: only the tenant's newest rows are looked at. A
 * failed read throws, and the sign-in stops.
 */
export async function endedByFactorReset(
  client: { auditLog: { findFirst(args: any): Promise<unknown> } },
  user: { id: string; tenantId: string },
  issuedAt: number,
): Promise<boolean> {
  const reset = await client.auditLog.findFirst({
    where: {
      tenantId: user.tenantId,
      action: 'USER_MFA_RESET',
      targetId: user.id,
      createdAt: { gte: new Date(issuedAt * 1000) },
    },
    select: { id: true },
  });
  return !!reset;
}
