/**
 * MFA (TOTP) controller — RFC 6238 second factor for user login.
 *
 * Five endpoints, all under /api/v1/auth/mfa:
 *   POST /enroll             — enrolled-user: confirm who is asking
 *                              (`confirmWhoAsks`), generate fresh secret,
 *                              return otpauth URL + QR for the user's
 *                              Authenticator app. Secret is stored
 *                              encrypted but PROVISIONAL — login still
 *                              works password-only until /verify succeeds.
 *   POST /verify             — enrolled-user: confirm the user can read
 *                              codes from their app, flip the secret to
 *                              "verified", mint + return 10 single-use
 *                              backup codes (Argon2id-hashed at rest).
 *   POST /disable            — enrolled-user: password re-auth, clear
 *                              all MFA columns.
 *   POST /backup-codes       — enrolled-user: password re-auth,
 *                              regenerate the 10 backup codes
 *                              (invalidates any unused ones).
 *   POST /challenge          — UNAUTHENTICATED, takes the partial
 *                              `mfaToken` from /auth/login and a 6-digit
 *                              code OR backup code; returns the full
 *                              login envelope (access_token + user) on
 *                              success.
 *
 * Audit-logged every call (success AND failure). The MFA secret never
 * leaves this file's process scope in plaintext — sealed bytes go to
 * the DB, decrypted in-memory for verify, then discarded.
 */

import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Optional,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Throttle } from '@nestjs/throttler';
import * as argon2 from 'argon2';
import { z } from 'zod';
import type { Request } from 'express';

import { ZodValidationPipe } from '../security/zod-validation.pipe';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService } from './auth.service';
import { loginEligibility } from './login-eligibility';
import { JwtAuthGuard } from './jwt-auth.guard';
import { cryptoPlatformConfig } from './crypto.config';
import { requireSecret } from '../security/required-secret';
import { generateTotpSecret, buildOtpauthUrl, matchTotpStep } from './totp';
import { BACKUP_CODE_COUNT, issueBackupCodes, type StoredBackupCode } from './mfa-backup-codes';
import { sealMfaSecret, openMfaSecret } from './mfa-secret-cipher';
import { MFA_WRONG_CODES_PER_DAY, MfaRateLimiter } from './mfa-rate-limiter';
import { endedByFactorReset, MFA_CHALLENGE_PURPOSE, mfaChallengeId, mfaChallengeIssuedAt } from './mfa-challenge-token';
import { USER_JWT_ALGORITHMS } from './jwt-algorithms';
import { evaluateMfaPolicy } from './mfa-policy';
import { tenantMfaEnforced } from './tenant-mfa-enforcement';
// The gate on this file's unauthenticated enrollment door. It lived here as a
// private method until 2026-09-21, when `/auth/mfa/required/passkey/*` gave it
// a SECOND caller on another controller — see the module's header for why a
// copy of an inverted gate is not survivable.
import { assertEnrollmentRequired } from './mfa-required-enrollment-gate';
import { RedisService } from '../realtime/redis.service';
import {
  grantRedisFrom,
  PASSKEY_ENROLLMENT_GRANT_TTL_MS,
  redeemPasskeyEnrollmentGrant,
  withPasskeyEnrollmentOffer,
} from './passkey-enrollment-grant';
import { accountHasNoOwnPassword, verifyReauthPassword } from './password-reauth';

const PasswordReauthSchema = z
  .object({ password: z.string().min(1).max(256) })
  .strict();
type PasswordReauth = z.infer<typeof PasswordReauthSchema>;

/**
 * Who is adding an app: the password, or the grant a finished sign-in leaves
 * behind — the two the passkey page takes, never both. Neither (an empty or a
 * missing body) is for an account without a password of its own; see
 * `confirmWhoAsks`.
 */
const EnrollSchema = z
  .object({
    password: z.string().min(1).max(256).optional(),
    enrollmentGrant: z.string().min(1).max(256).optional(),
  })
  .strict()
  .refine((v) => !(v.password && v.enrollmentGrant), {
    message: 'Provide either password or enrollmentGrant, not both.',
  })
  .default({});
type Enroll = z.infer<typeof EnrollSchema>;

const VerifyEnrollSchema = z
  .object({
    // Accept whitespace tolerance in the code — some Authenticator
    // apps render "123 456" rather than "123456" and users will copy
    // it as displayed.
    code: z.string().min(6).max(10),
  })
  .strict();
type VerifyEnroll = z.infer<typeof VerifyEnrollSchema>;

const ChallengeSchema = z
  .object({
    mfaToken: z.string().min(10).max(2048),
    code: z.string().min(6).max(10).optional(),
    backupCode: z.string().min(8).max(20).optional(),
  })
  .strict()
  .refine((v) => Boolean(v.code) !== Boolean(v.backupCode), {
    message: 'Provide either code or backupCode, not both / neither.',
  });
type Challenge = z.infer<typeof ChallengeSchema>;

/**
 * ACC-03 — bodies for the REQUIRED-MFA enrollment pair. Both carry the
 * short-lived partial `mfaToken` that /auth/login hands back when a user has
 * `mfaRequired` set but has not enrolled yet; that token IS the authorization
 * (it is only minted after a successful password check).
 */
const RequiredEnrollSchema = z
  .object({ mfaToken: z.string().min(10).max(2048) })
  .strict();
type RequiredEnroll = z.infer<typeof RequiredEnrollSchema>;

const RequiredVerifySchema = z
  .object({
    mfaToken: z.string().min(10).max(2048),
    code: z.string().min(6).max(10),
  })
  .strict();
type RequiredVerify = z.infer<typeof RequiredVerifySchema>;

const ISSUER_NAME = process.env.MFA_ISSUER || 'VenueOS';

/** The partial `mfaToken` is expired, not ours, or its sign-in is finished. */
function challengeOver(): UnauthorizedException {
  return new UnauthorizedException({
    message: 'MFA token is invalid or expired. Sign in again.',
    code: 'MFA_TOKEN_INVALID',
  });
}

// The hashed-backup-codes JSON blob shape, and the code that mints it, both
// live in ./mfa-backup-codes — one issuer, because the passkey path is now a
// fifth caller and a divergent copy would mint codes that never verify here.

@Controller('api/v1/auth/mfa')
export class MfaController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
    private readonly jwt: JwtService,
    private readonly rateLimiter: MfaRateLimiter,
    // ONLY for the post-sign-in passkey offer's grant (see `challenge`).
    // Optional because the offer is a convenience: with no Redis on the deploy
    // the grant falls back to process memory, and with no RedisService at all
    // (a test module that never provided one) it degrades to the memory
    // backend too — never to a failed sign-in.
    @Optional() private readonly redis?: RedisService,
  ) {}

  /**
   * Generate a fresh TOTP secret + otpauth URL. The secret is stored
   * encrypted but marked PROVISIONAL — mfaTotpVerifiedAt stays null
   * until /verify succeeds. Calling /enroll twice replaces any
   * provisional secret with a new one (last-write-wins) so a user
   * who fails to scan can simply re-issue.
   */
  /**
   * GET /auth/mfa/status — is TOTP MFA enabled for the authenticated user?
   * Lets the settings UI render the correct enrolled state on a cold page
   * load (instead of inferring it only from an enroll-attempt 400). Reloads
   * the canonical DB row — JWT claims may be stale after a cross-session change.
   */
  @Get('status')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  async status(@Req() req: Request) {
    const reqUser = (req as any).user;
    if (!reqUser?.id) {
      throw new UnauthorizedException({ code: 'MFA_AUTH_REQUIRED', message: 'Authentication required' });
    }
    // ten-ok: identity SELF-lookup — id IS the authenticated JWT principal; no narrower scope exists
    const dbUser = await this.prisma.client.user.findUnique({
      where: { id: reqUser.id },
      select: { mfaTotpVerifiedAt: true, passwordHash: true, _count: { select: { passkeys: true } } },
    });
    return {
      // Unchanged meaning: TOTP specifically. The settings UI's "Authenticator
      // app" toggle reads this, and widening it to "has any factor" would make
      // that toggle claim TOTP is on for a passkey-only user.
      enabled: !!dbUser?.mfaTotpVerifiedAt,
      // Additive (2026-09-21) — lets the same screen render the passkey list
      // header and decide whether turning TOTP off would leave no factor.
      passkeyCount: dbUser?._count?.passkeys ?? 0,
      // Additive — whether `enroll` will want the password, so the card asks
      // only a person who has one.
      hasPassword: !accountHasNoOwnPassword(dbUser?.passwordHash),
    };
  }

  @Post('enroll')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  // 10/min/user is generous (typical enrollment is one call). The
  // tighter envelope is the JWT requirement plus `confirmWhoAsks`.
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  async enroll(
    @Body(new ZodValidationPipe(EnrollSchema)) body: Enroll,
    @Req() req: Request,
  ) {
    const reqUser = (req as any).user;
    if (!reqUser?.id) {
      throw new UnauthorizedException({ code: 'MFA_AUTH_REQUIRED', message: 'Authentication required' });
    }

    // Re-load the user row so we have the canonical state (the JWT
    // claims may be stale if the user just changed MFA from another
    // session).
    // ten-ok: identity SELF-lookup — id IS the authenticated JWT principal; no narrower scope exists
    const dbUser = await this.prisma.client.user.findUnique({
      where: { id: reqUser.id },
      select: {
        id: true,
        email: true,
        tenantId: true,
        mfaTotpVerifiedAt: true,
        passwordHash: true,
      },
    });
    if (!dbUser) {
      throw new UnauthorizedException({ code: 'MFA_USER_NOT_FOUND', message: 'User not found' });
    }

    // Already-enrolled users must /disable first. Otherwise an
    // attacker with a stolen JWT could enroll their OWN device and
    // hijack the second factor.
    if (dbUser.mfaTotpVerifiedAt) {
      throw new BadRequestException({
        message: 'MFA is already enabled. Disable it first to re-enroll.',
        code: 'MFA_ALREADY_ENABLED',
      });
    }

    const confirmedBy = await this.confirmWhoAsks(dbUser, body, req);

    const { secretBase32 } = generateTotpSecret();
    const otpauthUrl = buildOtpauthUrl(secretBase32, ISSUER_NAME, dbUser.email);

    // Only while no app is on: one that was confirmed a moment ago stays as it is.
    // ten-ok: identity SELF-update — dbUser was loaded by the authenticated JWT principal's own id
    const started = await this.prisma.client.user.updateMany({
      where: { id: dbUser.id, mfaTotpVerifiedAt: null },
      data: { mfaTotpSecret: sealMfaSecret(secretBase32) },
    });
    if (started.count !== 1) {
      throw new BadRequestException({
        message: 'MFA is already enabled. Disable it first to re-enroll.',
        code: 'MFA_ALREADY_ENABLED',
      });
    }

    await this.audit(dbUser.tenantId, dbUser.id, 'mfa.enroll_started', { provisional: true, confirmedBy });

    return {
      // Per spec: the secret is shown ONCE so the user can manually
      // type it into their Authenticator if QR scan fails. After
      // /verify it never leaves the DB in plaintext form again.
      secret: secretBase32,
      otpauthUrl,
      // QR rendering deferred to the client. The otpauthUrl is the
      // canonical input; clients can pass it to qrcode.react / a
      // server-side renderer / a stand-alone qrcode-svg npm package
      // without us pulling another dep into the API. Returning the
      // URL as `qrSvg` would require shipping the renderer in the
      // API; that's a follow-up.
      qrSvg: null as string | null,
      issuer: ISSUER_NAME,
      label: dbUser.email,
    };
  }

  /**
   * Verify the user can read codes from their Authenticator. On
   * success: mark verified, mint 10 backup codes, hash them with
   * Argon2id, return the plaintext codes ONCE.
   */
  @Post('verify')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  async verify(
    @Body(new ZodValidationPipe(VerifyEnrollSchema)) body: VerifyEnroll,
    @Req() req: Request,
  ) {
    const reqUser = (req as any).user;
    if (!reqUser?.id) {
      throw new UnauthorizedException({ code: 'MFA_AUTH_REQUIRED', message: 'Authentication required' });
    }

    // ten-ok: identity SELF-lookup — id IS the authenticated JWT principal; no narrower scope exists
    const dbUser = await this.prisma.client.user.findUnique({
      where: { id: reqUser.id },
      select: {
        id: true,
        tenantId: true,
        mfaTotpSecret: true,
        mfaTotpVerifiedAt: true,
      },
    });
    if (!dbUser?.mfaTotpSecret) {
      throw new BadRequestException({
        message: 'No pending MFA enrollment. Call /enroll first.',
        code: 'MFA_NOT_ENROLLED',
      });
    }
    if (dbUser.mfaTotpVerifiedAt) {
      throw new BadRequestException({
        message: 'MFA is already verified.',
        code: 'MFA_ALREADY_ENABLED',
      });
    }

    let secretBase32: string;
    try {
      secretBase32 = openMfaSecret(dbUser.mfaTotpSecret);
    } catch {
      // Corrupted / master-key mismatch. Refuse and require re-enroll.
      await this.audit(dbUser.tenantId, dbUser.id, 'mfa.verify_failed', {
        reason: 'cipher_open_failed',
      });
      throw new BadRequestException({
        message: 'MFA enrollment is corrupted. Please re-enroll.',
        code: 'MFA_CIPHER_INVALID',
      });
    }

    const ok = await this.acceptTotpCode(dbUser, secretBase32, body.code, 'mfa.verify_failed');
    if (!ok) {
      await this.audit(dbUser.tenantId, dbUser.id, 'mfa.verify_failed', {
        reason: 'invalid_code',
      });
      // 403, never 401: the dashboard ends the session on a 401.
      throw new ForbiddenException({
        message: 'Code does not match. Try again from your Authenticator app.',
        code: 'MFA_INVALID_CODE',
      });
    }

    // Generate + hash backup codes.
    // One issuer for the whole platform — see mfa-backup-codes.ts.
    const { plain: plainCodes, stored } = await issueBackupCodes();

    // The very secret the code was checked against, and only while it still waits: a newer one
    // nobody has confirmed is never switched on, and backup codes are never replaced twice.
    // ten-ok: identity SELF-update — dbUser was loaded by the authenticated JWT principal's own id
    const confirmed = await this.prisma.client.user.updateMany({
      where: { id: dbUser.id, mfaTotpSecret: dbUser.mfaTotpSecret, mfaTotpVerifiedAt: null },
      data: {
        mfaTotpVerifiedAt: new Date(),
        mfaBackupCodes: stored as any, // Json column
      },
    });
    if (confirmed.count !== 1) {
      await this.audit(dbUser.tenantId, dbUser.id, 'mfa.verify_failed', { reason: 'setup_changed' });
      // 409, never 401: the dashboard ends the session on a 401.
      throw new ConflictException({
        message: 'This set-up was changed in another window. Start again with the newest code to scan.',
        code: 'MFA_SETUP_CHANGED',
      });
    }

    await this.audit(dbUser.tenantId, dbUser.id, 'mfa.enabled', {
      backupCodesIssued: stored.length,
    });

    return {
      success: true,
      // SHOW ONCE — frontend must surface "save these codes" UX.
      backupCodes: plainCodes,
    };
  }

  /**
   * Disable MFA. Requires password re-auth so a stolen session
   * cannot single-handedly remove the second factor.
   *
   * ── 2026-09-11 — IT NOW CONSULTS THE POLICY, WHICH IT NEVER DID ────────
   * Until today the whole authorization was one password re-check followed by
   * an unconditional clear: a SCHOOL_ADMIN in an enforcing organization could
   * simply delete the factor their policy requires. That was bounded only
   * because both refresh gates re-evaluate against the live row, so the live
   * session died within the hour — a bound that depends on an unrelated
   * mechanism staying exactly as it is, which is not a control.
   *
   * So: refuse when the effective policy (per-user override OR the tenant's
   * derived requirement) still requires a second factor on this account. The
   * user is told to have the requirement lifted first, which is a real,
   * named path — not "contact support".
   *
   * The evaluation is deliberately done WITHOUT the user's current
   * `mfaTotpVerifiedAt`: the question is "would removing this leave the
   * account non-compliant?", and evaluating the row as it stands would answer
   * "enrolled, therefore not blocking" and permit every removal.
   */
  @Post('disable')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  async disable(
    @Body(new ZodValidationPipe(PasswordReauthSchema)) body: PasswordReauth,
    @Req() req: Request,
  ) {
    const reqUser = (req as any).user;
    if (!reqUser?.id) {
      throw new UnauthorizedException({ code: 'MFA_AUTH_REQUIRED', message: 'Authentication required' });
    }

    // ten-ok: identity SELF-lookup — id IS the authenticated JWT principal; no narrower scope exists
    const dbUser = await this.prisma.client.user.findUnique({
      where: { id: reqUser.id },
      select: {
        id: true,
        tenantId: true,
        email: true,
        passwordHash: true,
        // 2026-09-11 — the policy inputs. This select carried none of them,
        // so the route could not have consulted the policy even if it wanted
        // to. `tenant` is the per-tenant enforcement setting.
        role: true,
        canTriggerPanic: true,
        mfaRequired: true,
        tenant: { select: { mfaEnforced: true } },
        // WEBAUTHN (2026-09-21) — THE OPERATOR'S ACTUAL GOAL. "I'm sick of the
        // damn auth app" means turning TOTP off while keeping a second factor,
        // and this gate is what stood in the way: it evaluates the account as
        // it WOULD BE after the removal, and without the passkey count that
        // hypothetical account has no factor at all, so an enforcing policy
        // refuses every such removal. With it, a user holding a passkey is
        // still enrolled after TOTP goes, and the removal is allowed.
        _count: { select: { passkeys: true } },
      },
    });
    if (!dbUser) {
      throw new UnauthorizedException({ code: 'MFA_USER_NOT_FOUND', message: 'User not found' });
    }

    const passOk = await this.checkPassword(dbUser.passwordHash, body.password);
    if (!passOk) {
      await this.audit(dbUser.tenantId, dbUser.id, 'mfa.disable_failed', {
        reason: 'bad_password',
      });
      throw new ForbiddenException({
        message: 'Password is incorrect.',
        code: 'MFA_BAD_PASSWORD',
      });
    }

    // The password is right. The POLICY still may not be. Evaluate the account
    // AS IT WOULD BE after the removal — `mfaTotpVerifiedAt: null` — so the
    // question is "does this account still owe a second factor?" rather than
    // "is it compliant right now?" (it is, which is why the naive check
    // permits every removal).
    const wouldBlock = evaluateMfaPolicy(
      {
        role: dbUser.role,
        canTriggerPanic: dbUser.canTriggerPanic,
        mfaRequired: dbUser.mfaRequired,
        mfaTotpVerifiedAt: null,
        // NOT nulled out, unlike `mfaTotpVerifiedAt` above: disabling TOTP
        // does not touch passkeys, so the account this hypothetical describes
        // still holds every one of them. Zeroing it here would model a
        // removal that is not happening and refuse a compliant change.
        hasPasskey: (dbUser._count?.passkeys ?? 0) > 0,
      },
      { tenantEnforced: tenantMfaEnforced(dbUser.tenant) },
    ).blocking;
    if (wouldBlock) {
      await this.audit(dbUser.tenantId, dbUser.id, 'mfa.disable_refused', {
        reason: 'policy_requires_mfa',
      });
      throw new ForbiddenException({
        code: 'MFA_REQUIRED_BY_POLICY',
        message:
          'Two-factor authentication is required for this account, so it cannot be turned off. ' +
          'An administrator has to lift the requirement first.',
      });
    }

    // ten-ok: identity SELF-update — dbUser was loaded by the authenticated JWT principal's own id
    await this.prisma.client.user.update({
      where: { id: dbUser.id },
      data: {
        mfaTotpSecret: null,
        mfaTotpVerifiedAt: null,
        mfaBackupCodes: null as any,
      },
    });
    await this.audit(dbUser.tenantId, dbUser.id, 'mfa.disabled', {});
    return { success: true };
  }

  /**
   * Re-issue backup codes. Requires password re-auth. All previously
   * issued codes are invalidated atomically (the stored array is
   * replaced wholesale).
   */
  @Post('backup-codes')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  async regenerateBackupCodes(
    @Body(new ZodValidationPipe(PasswordReauthSchema)) body: PasswordReauth,
    @Req() req: Request,
  ) {
    const reqUser = (req as any).user;
    if (!reqUser?.id) {
      throw new UnauthorizedException({ code: 'MFA_AUTH_REQUIRED', message: 'Authentication required' });
    }

    // ten-ok: identity SELF-lookup — id IS the authenticated JWT principal; no narrower scope exists
    const dbUser = await this.prisma.client.user.findUnique({
      where: { id: reqUser.id },
      select: {
        id: true,
        tenantId: true,
        passwordHash: true,
        mfaTotpVerifiedAt: true,
      },
    });
    if (!dbUser) {
      throw new UnauthorizedException({ code: 'MFA_USER_NOT_FOUND', message: 'User not found' });
    }
    if (!dbUser.mfaTotpVerifiedAt) {
      throw new BadRequestException({
        message: 'MFA is not enabled.',
        code: 'MFA_NOT_ENABLED',
      });
    }

    const passOk = await this.checkPassword(dbUser.passwordHash, body.password);
    if (!passOk) {
      await this.audit(dbUser.tenantId, dbUser.id, 'mfa.backup_codes_failed', {
        reason: 'bad_password',
      });
      throw new ForbiddenException({
        message: 'Password is incorrect.',
        code: 'MFA_BAD_PASSWORD',
      });
    }

    // One issuer for the whole platform — see mfa-backup-codes.ts.
    const { plain: plainCodes, stored } = await issueBackupCodes();

    // ten-ok: identity SELF-update — dbUser was loaded by the authenticated JWT principal's own id
    await this.prisma.client.user.update({
      where: { id: dbUser.id },
      data: { mfaBackupCodes: stored as any },
    });
    await this.audit(dbUser.tenantId, dbUser.id, 'mfa.backup_codes_regenerated', {
      issued: stored.length,
    });

    return { success: true, backupCodes: plainCodes };
  }

  /**
   * Public (no JwtAuthGuard) — finishes a login that returned
   * `mfaRequired:true`. Verifies the partial mfaToken, runs the code
   * (TOTP or backup), then finalizes the session via authService.login.
   *
   * Rate-limited per user (in-memory limiter from this module) AND
   * per IP (Throttle decorator).
   */
  @Post('challenge')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  async challenge(@Body(new ZodValidationPipe(ChallengeSchema)) body: Challenge) {
    // 1. Decode and verify the mfaToken's signature + claims.
    let payload: { sub?: string; purpose?: string; rememberMe?: boolean; jti?: string; iat?: number };
    try {
      payload = await this.jwt.verifyAsync(body.mfaToken, {
        secret: requireSecret('JWT_SECRET', {
          devFallback: 'dev_only_jwt_secret_CHANGE_ME',
        }),
        // Pinned, same as the session guard — see jwt-algorithms.ts.
        algorithms: USER_JWT_ALGORITHMS,
      });
    } catch {
      throw challengeOver();
    }
    if (payload?.purpose !== MFA_CHALLENGE_PURPOSE || !payload?.sub) {
      throw new UnauthorizedException({
        message: 'MFA token is invalid.',
        code: 'MFA_TOKEN_INVALID',
      });
    }
    const challengeId = mfaChallengeId(payload, body.mfaToken);
    if (await this.rateLimiter.challengeFinished(challengeId)) throw challengeOver();

    const userId = payload.sub;
    // 2. Per-user rate limit check (BEFORE expensive cipher / argon
    //    verify operations).
    this.rateLimiter.check(userId);

    // ten-ok: identity SELF-lookup — userId is the sub of the VERIFIED partial mfaToken minted at password-check
    const dbUser = await this.prisma.client.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        role: true,
        tenantId: true,
        canTriggerPanic: true,
        firstName: true,
        lastName: true,
        mfaTotpSecret: true,
        mfaTotpVerifiedAt: true,
        mfaBackupCodes: true,
        // Same reason as the enrollment path's select — see the comment at the
        // login() call below. An already-enrolled user who still owes a
        // credential claim must not exit /challenge with an unrestricted
        // session.
        mustSetupCredentials: true,
        // The shared account gates (deleted, archived tenant, not ACTIVE),
        // checked below before any session is issued — the same list the
        // password, passkey and emailed-code paths apply.
        deletedAt: true,
        status: true,
        tenant: { select: { archivedAt: true } },
        _count: { select: { passkeys: true } },
      },
    });
    // Disabled, deleted, archived tenant — between the password and now: the
    // same answer as an expired token. No oracle for account state.
    if (dbUser && loginEligibility(dbUser) !== 'ok') {
      await this.audit(dbUser.tenantId, dbUser.id, 'mfa.challenge_refused', {
        reason: loginEligibility(dbUser),
      });
      throw new UnauthorizedException({
        message: 'MFA token is invalid or expired. Sign in again.',
        code: 'MFA_TOKEN_INVALID',
      });
    }
    if (dbUser && (await endedByFactorReset(this.prisma.client, dbUser, mfaChallengeIssuedAt(payload)))) throw challengeOver();
    // "MFA enabled" = an authenticator app OR a passkey (2026-09-21).
    //
    // This guard used to read `mfaTotpVerifiedAt` alone, for BOTH proofs this
    // endpoint accepts. With passkeys that is a LOCKOUT: someone who adds a
    // passkey, turns the authenticator app off (the whole point — "im sick of
    // the damn auth app"), and then loses the phone reaches this endpoint
    // with a valid RECOVERY CODE in hand and was answered MFA_NOT_ENABLED.
    // The controller specs all passed; the lead's end-to-end run (real
    // browser, virtual authenticator removed to simulate the lost device)
    // is what found it. Walk the recovery path before you ship the gate.
    //
    //  • a BACKUP code is accepted when EITHER factor is enrolled — the codes
    //    live on the User row and are issued with the first factor of either
    //    kind (mfa-backup-codes.ts);
    //  • an AUTHENTICATOR code still requires the authenticator app — there
    //    is no secret to check it against otherwise.
    const hasTotp = !!dbUser?.mfaTotpVerifiedAt && !!dbUser?.mfaTotpSecret;
    const hasPasskey = (dbUser?._count?.passkeys ?? 0) > 0;
    if (!dbUser || (!hasTotp && !hasPasskey)) {
      // The user removed their last factor between login and challenge —
      // treat as an invalid challenge and force a fresh login.
      throw new UnauthorizedException({
        message: 'MFA is not enabled on this account.',
        code: 'MFA_NOT_ENABLED',
      });
    }
    if (body.code && !hasTotp) {
      // Not a guess at a secret (there is none), so it does not burn the
      // per-user attempt budget — it is a wrong DOOR, and the copy says which
      // doors exist.
      throw new UnauthorizedException({
        message:
          'This account has no authenticator app set up. Use your passkey, or a backup code.',
        code: 'MFA_TOTP_NOT_ENABLED',
      });
    }

    // 3. Verify the code OR spend a backup code, unless this person's wrong
    //    codes for the day are used up.
    let backupCodesLeft = null as number | null;
    const { ok: success, usedUp } = await this.rateLimiter.withinDay(userId, async () => {
      if (body.backupCode) {
        backupCodesLeft = await this.spendBackupCode(dbUser, body.backupCode);
        return backupCodesLeft !== null;
      }
      let secretBase32: string;
      try {
        // `hasTotp` above guarantees the secret is present on this branch.
        secretBase32 = openMfaSecret(dbUser.mfaTotpSecret as string);
      } catch {
        // Cipher error is a hard fail — log + bail.
        await this.audit(dbUser.tenantId, dbUser.id, 'mfa.challenge_failed', {
          reason: 'cipher_open_failed',
        });
        throw new UnauthorizedException({
          message: 'MFA verification failed. Please contact support.',
          code: 'MFA_CIPHER_INVALID',
        });
      }
      return this.acceptTotpCode(dbUser, secretBase32, body.code as string, 'mfa.challenge_failed');
    });

    this.rateLimiter.record(userId, success);

    if (!success) {
      await this.audit(dbUser.tenantId, dbUser.id, 'mfa.challenge_failed', {
        reason: 'invalid_code',
        usedBackupCodePath: !!body.backupCode,
      });
      if (usedUp) {
        await this.audit(dbUser.tenantId, dbUser.id, 'mfa.codes_paused', { wrongCodes: MFA_WRONG_CODES_PER_DAY });
      }
      throw new UnauthorizedException({
        message: body.backupCode
          ? 'Backup code does not match. Each code is single-use.'
          : 'Code does not match. Try again from your Authenticator app.',
        code: 'MFA_INVALID_CODE',
      });
    }
    if (!(await this.rateLimiter.finishChallenge(challengeId))) throw challengeOver();

    await this.audit(dbUser.tenantId, dbUser.id, 'mfa.challenge_succeeded', {
      usedBackupCode: backupCodesLeft !== null,
      backupCodesRemaining: backupCodesLeft,
    });

    // 4. Finalize the login envelope using the same code path as a
    //    normal password login.
    //
    //    `mfaAlreadySatisfied` (SEC-008): the second factor was just proven,
    //    two dozen lines up. The curated object below deliberately carries no
    //    `mfa*` fields, so without this flag AuthService.login would re-derive
    //    the requirement from the ROLE and challenge an admin who has this
    //    instant passed their challenge — a permanent login loop.
    const session = await this.auth.login(
      {
        id: dbUser.id,
        email: dbUser.email,
        tenantId: dbUser.tenantId,
        role: dbUser.role,
        canTriggerPanic: dbUser.canTriggerPanic,
        firstName: dbUser.firstName,
        lastName: dbUser.lastName,
        // MUST be forwarded. `AuthService.login` derives the session's `msc`
        // claim as `!!user.mustSetupCredentials` from THIS object, not from a
        // fresh read — so omitting it silently mints a session claiming setup
        // is complete. That bypassed the whole first-login credential gate for
        // every privileged account that had not yet claimed its own password
        // (measured 2026-09-08 against production: GET /tenants returned 200
        // on a session minted here while the live row still said true).
        mustSetupCredentials: dbUser.mustSetupCredentials,
      },
      payload.rememberMe,
      { mfaAlreadySatisfied: true },
    );

    // 5. THE POST-SIGN-IN PASSKEY OFFER (2026-09-22) — mint site 2 of exactly
    //    3 (the others are AuthController.login and MfaEmailCodeController
    //    .verify; `passkey-enrollment-grant.spec` pins the count). The password
    //    AND a second factor just proved out, so this is a real, complete
    //    sign-in. Since 2026-10-05 an account whose passkey is on ANOTHER
    //    device (it used a code or a backup code HERE) is offered one for
    //    this device; never at the passkey cap, never behind the first-login
    //    setup gate.
    return withPasskeyEnrollmentOffer(
      session,
      dbUser,
      grantRedisFrom(this.redis),
    );
  }

  // ---- ACC-03: REQUIRED-MFA ENROLLMENT (unauthenticated, token-gated) ----
  //
  // WHY THESE EXIST. `User.mfaRequired` is now enforced at login
  // (AuthService.login): a user carrying the policy who has not enrolled gets
  // NO session, only a partial `mfaToken`. But /enroll and /verify above are
  // `@UseGuards(JwtAuthGuard)` — they need the very session the policy is
  // withholding. Without these two routes the policy would be a lockout, not
  // a control, so "enforce mfaRequired" would have meant "brick the account".
  //
  // The authorization here is the partial mfaToken itself: it is signed with
  // JWT_SECRET, carries `purpose: MFA_CHALLENGE_PURPOSE`, expires in minutes,
  // and is only ever minted AFTER a correct password. That is the same trust
  // the existing /challenge endpoint runs on. These routes deliberately do
  // NOTHING beyond enrollment: they cannot be used by an already-enrolled
  // user (they reject when `mfaTotpVerifiedAt` is set, so a stolen partial
  // token cannot re-enroll a device over someone's existing factor), and they
  // cannot be used by a user without the policy.

  /**
   * Issue a provisional TOTP secret for a user who MUST enroll before they
   * can finish signing in. Mirrors /enroll, but authorized by the partial
   * mfaToken instead of a session.
   */
  @Post('required/enroll')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  async requiredEnroll(
    @Body(new ZodValidationPipe(RequiredEnrollSchema)) body: RequiredEnroll,
  ) {
    const dbUser = await this.userFromChallengeToken(body.mfaToken);
    assertEnrollmentRequired(dbUser);

    const { secretBase32 } = generateTotpSecret();
    const otpauthUrl = buildOtpauthUrl(secretBase32, ISSUER_NAME, dbUser.email);

    // ten-ok: identity SELF-update — dbUser was loaded by the verified mfaToken principal's own id
    const started = await this.prisma.client.user.updateMany({
      where: { id: dbUser.id, mfaTotpVerifiedAt: null },
      data: { mfaTotpSecret: sealMfaSecret(secretBase32) },
    });
    // Set up a moment ago by another request: this sign-in starts again, with the app that is on.
    if (started.count !== 1) throw challengeOver();

    await this.audit(dbUser.tenantId, dbUser.id, 'mfa.enroll_started', {
      provisional: true,
      policy: 'mfaRequired',
    });

    return { secret: secretBase32, otpauthUrl, qrSvg: null as string | null, issuer: ISSUER_NAME, label: dbUser.email };
  }

  /**
   * Confirm the provisional secret and COMPLETE the held-back login. On
   * success the account is enrolled (backup codes issued once) and the caller
   * receives the real session envelope — the same shape /auth/login would
   * have returned had the policy not been in force.
   */
  @Post('required/verify')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  async requiredVerify(
    @Body(new ZodValidationPipe(RequiredVerifySchema)) body: RequiredVerify,
  ) {
    const { dbUser, rememberMe, challengeId } = await this.userFromChallengeTokenWithOpts(body.mfaToken);
    assertEnrollmentRequired(dbUser);
    if (!dbUser.mfaTotpSecret) {
      throw new BadRequestException({
        message: 'No pending MFA enrollment. Call /auth/mfa/required/enroll first.',
        code: 'MFA_NOT_ENROLLED',
      });
    }

    // Per-user throttle BEFORE the cipher/TOTP work, same as /challenge.
    this.rateLimiter.check(dbUser.id);

    let secretBase32: string;
    try {
      secretBase32 = openMfaSecret(dbUser.mfaTotpSecret);
    } catch {
      await this.audit(dbUser.tenantId, dbUser.id, 'mfa.verify_failed', {
        reason: 'cipher_open_failed',
        policy: 'mfaRequired',
      });
      throw new BadRequestException({
        message: 'MFA enrollment is corrupted. Please re-enroll.',
        code: 'MFA_CIPHER_INVALID',
      });
    }

    const ok = await this.acceptTotpCode(dbUser, secretBase32, body.code, 'mfa.verify_failed');
    this.rateLimiter.record(dbUser.id, ok);
    if (!ok) {
      await this.audit(dbUser.tenantId, dbUser.id, 'mfa.verify_failed', {
        reason: 'invalid_code',
        policy: 'mfaRequired',
      });
      throw new UnauthorizedException({
        message: 'Code does not match. Try again from your Authenticator app.',
        code: 'MFA_INVALID_CODE',
      });
    }
    if (await this.rateLimiter.challengeFinished(challengeId)) throw challengeOver();

    // One issuer for the whole platform — see mfa-backup-codes.ts.
    const { plain: plainCodes, stored } = await issueBackupCodes();

    // All of it or nothing: the very secret the code was checked against, still waiting, on an
    // account that got no factor meanwhile, for a sign-in nobody else finished. The write comes
    // first so that two requests for one account go one after the other.
    await this.prisma.client.$transaction(async (tx) => {
      // ten-ok: identity SELF-update — dbUser was loaded by the verified mfaToken principal's own id
      const confirmed = await tx.user.updateMany({
        where: { id: dbUser.id, mfaTotpSecret: dbUser.mfaTotpSecret, mfaTotpVerifiedAt: null },
        data: { mfaTotpVerifiedAt: new Date(), mfaBackupCodes: stored as any },
      });
      if (confirmed.count !== 1) throw challengeOver();
      if ((await tx.passkey.count({ where: { userId: dbUser.id } })) > 0) throw challengeOver();
      if (!(await this.rateLimiter.finishChallenge(challengeId))) throw challengeOver();
    });

    await this.audit(dbUser.tenantId, dbUser.id, 'mfa.enabled', {
      backupCodesIssued: stored.length,
      policy: 'mfaRequired',
    });

    // Finalize the login. The object passed here deliberately carries NO
    // mfa* fields (same as /challenge), and `mfaAlreadySatisfied` tells
    // AuthService.login that enrollment COMPLETED in this request — the row
    // it would otherwise re-read is the one we just wrote. Without the flag
    // the SEC-008 role-derived policy would challenge the user again the
    // instant they finished enrolling.
    const session = await this.auth.login(
      {
        id: dbUser.id,
        email: dbUser.email,
        tenantId: dbUser.tenantId,
        role: dbUser.role,
        canTriggerPanic: dbUser.canTriggerPanic,
        firstName: dbUser.firstName,
        lastName: dbUser.lastName,
        // MUST be forwarded. `AuthService.login` derives the session's `msc`
        // claim as `!!user.mustSetupCredentials` from THIS object, not from a
        // fresh read — so omitting it silently mints a session claiming setup
        // is complete. That bypassed the whole first-login credential gate for
        // every privileged account that had not yet claimed its own password
        // (measured 2026-09-08 against production: GET /tenants returned 200
        // on a session minted here while the live row still said true).
        mustSetupCredentials: dbUser.mustSetupCredentials,
      },
      rememberMe,
      { mfaAlreadySatisfied: true },
    );

    return { ...session, backupCodes: plainCodes };
  }

  // ---- Internal helpers --------------------------------------------

  /** Verify a partial mfaToken and load its user. Throws 401 on any doubt. */
  private async userFromChallengeTokenWithOpts(mfaToken: string) {
    let payload: { sub?: string; purpose?: string; rememberMe?: boolean; jti?: string; iat?: number };
    try {
      payload = await this.jwt.verifyAsync(mfaToken, {
        secret: requireSecret('JWT_SECRET', { devFallback: 'dev_only_jwt_secret_CHANGE_ME' }),
        // Pinned, same as the session guard — see jwt-algorithms.ts.
        algorithms: USER_JWT_ALGORITHMS,
      });
    } catch {
      throw challengeOver();
    }
    if (payload?.purpose !== MFA_CHALLENGE_PURPOSE || !payload?.sub) {
      throw new UnauthorizedException({ message: 'MFA token is invalid.', code: 'MFA_TOKEN_INVALID' });
    }
    const challengeId = mfaChallengeId(payload, mfaToken);
    if (await this.rateLimiter.challengeFinished(challengeId)) throw challengeOver();
    // ten-ok: identity SELF-lookup — sub is the principal of the VERIFIED partial mfaToken minted at password-check
    const dbUser = await this.prisma.client.user.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        email: true,
        role: true,
        tenantId: true,
        canTriggerPanic: true,
        firstName: true,
        lastName: true,
        mfaRequired: true,
        mfaTotpSecret: true,
        mfaTotpVerifiedAt: true,
        // FIRST-LOGIN CREDENTIAL SETUP (2026-09-08). Without this column the
        // hand-built object below carries `mustSetupCredentials: undefined`,
        // AuthService.login stamps `msc: !!undefined` = false, and a user who
        // has NOT claimed their credentials walks out of MFA with a full,
        // unrestricted session. See the comment at both login() call sites.
        mustSetupCredentials: true,
        // PER-TENANT MFA ENFORCEMENT (2026-09-11). The escape hatch must reach
        // the SAME verdict as AuthService.login or the account BRICKS (see
        // `mfa-required-enrollment-gate.ts`) — and login now reads the tenant.
        // A selected `tenantId` is NOT the policy; this join is. Removing it
        // is a build failure at `assertEnrollmentRequired()`, whose `tenant`
        // key is typed REQUIRED for exactly that reason.
        tenant: { select: { mfaEnforced: true, archivedAt: true } },
        // The shared account gates (see the check after this query).
        deletedAt: true,
        status: true,
        // ⚠️ WEBAUTHN (2026-09-21) — THE MOST LOAD-BEARING LINE IN THIS SELECT.
        // `assertEnrollmentRequired` is the one gate in the policy that runs
        // BACKWARDS: it OPENS when the policy blocks. Omitting `hasPasskey`
        // grades a passkey-only account as unenrolled, which makes the policy
        // "block", which OPENS this unauthenticated door — and the door
        // enrols a brand-new TOTP secret. A stolen partial `mfaToken` (minted
        // at password check, so: anyone with the password) could then install
        // their own authenticator over an account whose second factor is a
        // passkey, and walk in. With the count, such an account is graded
        // enrolled, the door answers MFA_NOT_REQUIRED, and the only way to add
        // a factor stays the session-gated one.
        _count: { select: { passkeys: true } },
      },
    });
    if (!dbUser) {
      throw new UnauthorizedException({ message: 'User not found.', code: 'MFA_USER_NOT_FOUND' });
    }
    // Disabled, deleted, archived tenant — between the password and now: no
    // enrollment and no session. Same answer as an expired token, as on the
    // challenge, passkey and emailed-code paths.
    if (loginEligibility(dbUser) !== 'ok') {
      await this.audit(dbUser.tenantId, dbUser.id, 'mfa.challenge_refused', {
        reason: loginEligibility(dbUser),
        policy: 'mfaRequired',
      });
      throw new UnauthorizedException({
        message: 'MFA token is invalid or expired. Sign in again.',
        code: 'MFA_TOKEN_INVALID',
      });
    }
    if (await endedByFactorReset(this.prisma.client, dbUser, mfaChallengeIssuedAt(payload))) throw challengeOver();
    return { dbUser, rememberMe: payload.rememberMe, challengeId };
  }

  private async userFromChallengeToken(mfaToken: string) {
    return (await this.userFromChallengeTokenWithOpts(mfaToken)).dbUser;
  }

  // The gate these two routes run on — `assertEnrollmentRequired` — moved to
  // `mfa-required-enrollment-gate.ts` on 2026-09-21, unchanged, when
  // `/auth/mfa/required/passkey/*` became its second caller. Its block comment
  // (including the SEC-008 lockstep warning and why two of its keys are typed
  // REQUIRED) went with it; read it there before touching either door.

  /**
   * Check a code from the authenticator app; `true` also uses it up for this
   * person. A right code that was already accepted is not a wrong code: it
   * gets its own answer, and no limiter counts it. 409 and never 401, because
   * Settings calls this too and the dashboard signs out on any 401.
   */
  private async acceptTotpCode(
    user: { id: string; tenantId: string },
    secretBase32: string,
    code: string,
    failedAction: string,
  ): Promise<boolean> {
    const step = matchTotpStep(secretBase32, code);
    if (step === null) return false;
    if (await this.rateLimiter.claimTotpStep(user.id, step)) return true;
    await this.audit(user.tenantId, user.id, failedAction, { reason: 'code_already_used' });
    throw new ConflictException({
      message: 'That code was already used. Wait for the next one.',
      code: 'MFA_CODE_ALREADY_USED',
    });
  }

  /**
   * Spend one backup code. Returns how many are left, or `null` when it
   * matches none of them.
   *
   * The list is replaced only while it is still the list that was read, so a
   * code is spent by ONE request, also when two bring it at the same moment.
   * When the list changed in between, the code is looked for in the new one:
   * two different codes used at once are both spent.
   */
  private async spendBackupCode(
    user: { id: string; mfaBackupCodes: unknown },
    candidate: string,
  ): Promise<number | null> {
    const cleaned = candidate.replace(/\s+/g, '').toUpperCase();
    let codes = (user.mfaBackupCodes as StoredBackupCode[] | null) || [];
    // Try each hash. Argon2 verify is intentionally slow (~45ms), so
    // 10 codes = ~450ms upper bound. Acceptable for a login flow.
    let hash: string | null = null;
    for (const entry of codes) {
      try {
        if (await argon2.verify(entry.hash, cleaned, cryptoPlatformConfig)) {
          hash = entry.hash;
          break;
        }
      } catch {
        // Skip malformed entries gracefully but keep the row.
      }
    }
    // One extra pass per code that can be spent in between, and no more.
    for (let pass = 0; hash && pass <= BACKUP_CODE_COUNT; pass++) {
      const rest = codes.filter((entry) => entry?.hash !== hash);
      if (rest.length === codes.length) return null; // spent in between
      // ten-ok: identity SELF-update — user was loaded by the verified mfaToken principal's own id
      const { count } = await this.prisma.client.user.updateMany({
        where: { id: user.id, mfaBackupCodes: { equals: codes as any } },
        data: { mfaBackupCodes: rest as any },
      });
      if (count === 1) return rest.length;
      // ten-ok: identity SELF-lookup — the same principal
      const now = await this.prisma.client.user.findUnique({
        where: { id: user.id },
        select: { mfaBackupCodes: true },
      });
      codes = (now?.mfaBackupCodes as unknown as StoredBackupCode[] | null) || [];
    }
    return null;
  }

  /**
   * Adding an authenticator app changes how the account signs in, so `enroll`
   * asks who is asking, the way adding a passkey does: the account password,
   * or the single-use grant a sign-in that just finished left behind.
   *
   * An account without a password of its own signs in with its organization's
   * identity provider. It confirms with that sign-in: one no older than the
   * grant would be.
   *
   * Every refusal is a 403. Never a 401: the dashboard ends the session on one.
   */
  private async confirmWhoAsks(
    user: { id: string; tenantId: string; passwordHash: string },
    body: Enroll,
    req: Request,
  ): Promise<'password' | 'enrollment-grant' | 'recent-sign-in'> {
    const refuse = async (reason: string, code: string, message: string): Promise<never> => {
      await this.audit(user.tenantId, user.id, 'mfa.enroll_failed', { reason });
      throw new ForbiddenException({ code, message });
    };

    if (accountHasNoOwnPassword(user.passwordHash)) {
      if (Date.now() - this.signedInAt(req) <= PASSKEY_ENROLLMENT_GRANT_TTL_MS) return 'recent-sign-in';
      return refuse(
        'sign_in_not_recent',
        'MFA_SIGN_IN_AGAIN',
        'Sign in again, then add the authenticator app within 10 minutes.',
      );
    }
    if (body.enrollmentGrant) {
      const redis = grantRedisFrom(this.redis);
      if (await redeemPasskeyEnrollmentGrant(redis, user.id, body.enrollmentGrant)) return 'enrollment-grant';
      return refuse(
        'invalid_enrollment_grant',
        'MFA_GRANT_INVALID',
        'That took too long. Enter your password to add an authenticator app.',
      );
    }
    if (!body.password) {
      // Nothing was tried, so there is nothing to audit. A page opened before
      // this rule sends no password; the message tells it how to get the box.
      throw new ForbiddenException({
        code: 'MFA_PASSWORD_REQUIRED',
        message:
          'Enter your password to add an authenticator app. If you see no box for it, reload the page.',
      });
    }
    if (await verifyReauthPassword(user.passwordHash, body.password)) return 'password';
    return refuse('bad_password', 'MFA_BAD_PASSWORD', 'Password is incorrect.');
  }

  /**
   * When the person behind this session signed in, in ms. A refreshed or
   * switched session carries that moment on as `origIat`; a token straight from
   * a sign-in may only have `iat`. JwtAuthGuard has verified the token. Unknown
   * reads as long ago.
   */
  private signedInAt(req: Request): number {
    const [, token] = req.headers.authorization?.split(' ') ?? [];
    const claims = token ? this.jwt.decode<{ origIat?: number; iat?: number } | null>(token) : null;
    const at = claims?.origIat ?? claims?.iat;
    return typeof at === 'number' ? at * 1000 : 0;
  }

  private async checkPassword(hash: string, candidate: string): Promise<boolean> {
    try {
      return await argon2.verify(hash, candidate, cryptoPlatformConfig);
    } catch {
      return false;
    }
  }

  private async audit(
    tenantId: string,
    userId: string | null,
    action: string,
    details: Record<string, unknown>,
  ): Promise<void> {
    // Audit writes are best-effort — never throw from the audit
    // path. Same shape as the AI key controller (proven pattern).
    // AuditLog.tenantId is NOT NULL in the schema; every MFA endpoint
    // here authenticates via JwtAuthGuard which loads tenantId from
    // the JWT claim, so it is always known.
    try {
      await this.prisma.client.auditLog.create({
        data: {
          tenantId,
          userId: userId ?? undefined,
          action,
          targetType: 'User',
          targetId: userId ?? undefined,
          details: JSON.stringify(details),
        },
      });
    } catch {
      /* swallow */
    }
  }
}

