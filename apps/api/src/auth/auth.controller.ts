import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, HttpCode, HttpException, HttpStatus, Logger, Post, Req, UnauthorizedException, UseGuards, Optional } from '@nestjs/common';
import { createHash } from 'crypto';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { EmailString, LoginInputSchema, type LoginInput } from '@cms/api-types';
import { AuthService } from './auth.service';
import { EmailService } from '../email/email.service';
import { requireSecret } from '../security/required-secret';
import {
  SETUP_EMAIL_CODE_ACCOUNT_WINDOW_MS,
  SETUP_EMAIL_CODE_IP_WINDOW_MS,
  SETUP_EMAIL_CODE_SENDS_PER_ACCOUNT,
  SETUP_EMAIL_CODE_SENDS_PER_IP,
  emailOwnershipProofRequired,
  setupEmailChallengeHash,
} from './setup-email-verification';
import {
  MFA_EMAIL_CODE_TTL_MS,
  generateEmailCode,
  hashClientIp,
  hashEmailCode,
  normalizeEmailCode,
} from './mfa-email-code';
import { claimEmailCodeAttempt, spendEmailCode } from './email-code-claim';
import { ZodValidationPipe } from '../security/zod-validation.pipe';
import { JwtAuthGuard } from './jwt-auth.guard';
import { RedisService } from '../realtime/redis.service';
import { STARTER_EMAIL_DOMAIN } from '../customers/customer-console.policy';
import { LoginAttemptLimiter } from './login-attempt-limiter';
import { expireResetLinks } from './password-reset-links';
import { PrismaService } from '../prisma/prisma.service';
import { SYSTEM_TENANT_ID, ensureSystemTenant } from '../security/system-tenant';
import { clientIpFromRequest } from '../security/client-ip';
import {
  grantRedisFrom,
  withPasskeyEnrollmentOffer,
  type PasskeyOfferSubject,
} from './passkey-enrollment-grant';
import type { Request } from 'express';

/**
 * ACC-02 — body shape for POST /auth/change-password.
 *
 * `currentPassword` is capped like the login password (a 10MB string reaching
 * argon2.verify is a request-thread DoS). `newPassword` enforces the same
 * 8-char floor the reset + invite paths enforce, so the change-password door
 * can't be used to set a weaker password than the front door allows.
 */
const ChangePasswordSchema = z
  .object({
    currentPassword: z.string().min(1).max(256),
    newPassword: z.string().min(8).max(200),
  })
  .strict();
type ChangePasswordInput = z.infer<typeof ChangePasswordSchema>;

/**
 * FIRST-LOGIN CREDENTIAL SETUP (2026-09-03) — body shape for
 * POST /auth/complete-setup.
 *
 * `email` reuses `EmailString`, the one bounded email shape every credential
 * endpoint in the product validates against (login, signup, password reset) —
 * RFC-lenient enough for on-prem addresses, capped at the RFC 5321 254-char
 * envelope max so nothing oversized reaches the `@unique` column.
 *
 * `password` mirrors `ChangePasswordSchema.newPassword` EXACTLY (min 8 / max
 * 200 — the platform policy `validatePassword` enforces on signup, invite
 * accept and admin-direct-create). Deliberately the same literal bounds rather
 * than a second, subtly different rule: a setup door that admitted a weaker
 * password than the front door would be a downgrade dressed as onboarding.
 */
export const CompleteSetupSchema = z
  .object({
    // Optional since 2026-10-24 (launch QA S1): an account whose password an
    // admin set (`setupPasswordOnly`) keeps its email and sends only the new
    // password. Every other setup account still must send one (checked below).
    email: EmailString.optional(),
    password: z.string().min(8).max(200),
    /** The 6-digit code emailed to `email`; required once setup verifies the address. */
    emailCode: z.string().max(20).optional(),
  })
  .strict();
export const SetupEmailCodeSchema = z.object({ email: EmailString }).strict();
type SetupEmailCodeInput = z.infer<typeof SetupEmailCodeSchema>;
type CompleteSetupInput = z.infer<typeof CompleteSetupSchema>;

const setupCodeInvalid = () =>
  new BadRequestException({
    code: 'SETUP_EMAIL_CODE_INVALID',
    message: "That code isn't right. Check the email and try again.",
  });

const setupNotRequired = () =>
  new ForbiddenException({
    code: 'SETUP_NOT_REQUIRED',
    message:
      'This account has already been set up. Change your email or password from ' +
      'Settings instead.',
  });

const setupLinkReplaced = () =>
  new UnauthorizedException({
    code: 'SETUP_LINK_REPLACED',
    message: 'Your set-up link was replaced by a newer one. Open the newest link to finish.',
  });

@Controller('api/v1/auth')
export class AuthController {
  private readonly authLogger = new Logger('AuthController');
  /** One-shot guard: the sentinel "system" tenant row only needs to be
   *  ensured once per process. After the first successful upsert we skip
   *  the round-trip on every subsequent unknown-email failed login. */
  private systemTenantEnsured = false;

  constructor(
    private authService: AuthService,
    private redisService: RedisService,
    private prisma: PrismaService,
    @Optional() private emailService?: EmailService,
  ) {}

  /** V-5 — sign-in throttle per address and network (Redis; fails open to the per-IP limit). */
  private readonly loginLimiter = new LoginAttemptLimiter(() => (this.redisService as any)?.publisher ?? null);

  @HttpCode(HttpStatus.OK)
  @Post('login')
  // Per-IP rate limit: 10 attempts per minute. argon2's cost slows brute
  // force but doesn't stop it; without a per-IP gate, credential stuffing
  // against a leaked email list runs unbounded. Matches signup's pattern
  // (5/min) but a touch looser since legitimate users sometimes mistype
  // their password 3-4 times before resetting. The global 600/min default
  // throttle covers nothing for credential attacks because attackers
  // rotate IPs; this PER-IP one is the real defense.
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  async login(
    // Bounded shape — email is format-checked + length-capped (max 254
    // per RFC 5321), password length-capped (max 256). Pre-Zod the
    // body was `Record<string, any>`, which let a 10MB string reach
    // argon2.verify() and DoS the request thread for ~30s.
    @Body(new ZodValidationPipe(LoginInputSchema)) body: LoginInput,
    @Req() req: Request,
  ) {
    // V-5 (2026-10-11): backoff / soft lock, checked AND counted BEFORE the password
    // is verified, so a correct guess during a lock is refused too and attempts sent
    // at the same moment cannot share one count. Keyed on the
    // typed address, whether or not an account exists, and the network the
    // request came from (the client address the per-IP limits use).
    const ip = clientIpFromRequest(req);
    const attempt = await this.loginLimiter.reserve(body.email, ip);
    let user: Awaited<ReturnType<AuthService['validateUser']>>;
    try {
      user = await this.authService.validateUser(body.email, body.password);
    } catch (e) {
      await this.loginLimiter.release(attempt);
      throw e;
    }
    if (!user) {
      const outcome = await this.loginLimiter.recordFailure(body.email, ip, attempt);
      if (outcome?.locked) {
        await this.auditLoginAttempt(req, body.email, null, 'AUTH_LOGIN_LOCKED', {
          failures: outcome.failures,
          lockMinutes: 15,
          scope: outcome.locked,
        });
      }
      // P0-4 (2026-05-28) — credential check failed. Audit it for
      // forensics (credential stuffing: when, from which IP, against
      // which accounts). The throttler counter alone doesn't survive a
      // restart and isn't queryable per-account.
      await this.auditLoginAttempt(req, body.email, null, 'AUTH_LOGIN_FAILED', {
        reason: 'invalid_credentials',
      });
      throw new UnauthorizedException({ code: 'AUTH_INVALID_CREDENTIALS', message: 'Invalid credentials' });
    }
    await this.loginLimiter.recordSuccess(body.email, ip, attempt);
    const session = await this.authService.login(user, body.rememberMe);
    // THE POST-SIGN-IN PASSKEY OFFER (2026-09-22) — mint site 1 of exactly 3
    // (the others are MfaController.challenge and MfaEmailCodeController
    // .verify; `passkey-enrollment-grant.spec` pins the count). Only a FULL
    // session gets one — an `mfaRequired` envelope has not finished signing in
    // — and only for an account below the passkey cap that is not behind the
    // first-login setup gate (since 2026-10-05 an account with a passkey on
    // ANOTHER device is offered one for this device too). `_count` is the join
    // `validateUser` already made, so this costs no query.
    const result = await withPasskeyEnrollmentOffer(
      session,
      user as PasskeyOfferSubject,
      grantRedisFrom(this.redisService),
    );
    const passkeyEnrollmentOffered = 'passkeyEnrollment' in result;
    // P0-4 — credential check passed. `result` may be an MFA challenge
    // envelope (mfaRequired) rather than a full session; either way the
    // password proved out, so this is the success-of-credentials event.
    // The subsequent MFA step is audited separately in mfa.controller
    // (mfa.challenge_succeeded). We have the real user here, so the
    // tenant attribution is exact.
    //
    // SEC-008 — record WHY the policy did or did not hold. "This admin got a
    // password-only session on 2026-09-20" has to be answerable per login,
    // and after the grace deadline `graceRemaining: true` is the row that
    // proves an account slipped through a window rather than a hole. The
    // reasons live here rather than in the HTTP response on purpose (see
    // mfaPolicyNotice) — the forensic record is the right place for them.
    //
    // 2026-09-11 — resolved through AuthService so the per-tenant setting is
    // read the same way the GATE read it. A hand-built `evaluateMfaPolicy(user)`
    // here would have no tenant input at all (`validateUser` strips the join),
    // and the forensic row would then claim "not required" for every admin in
    // an enforcing organization — an audit trail that lies in the permissive
    // direction is worse than no audit trail.
    const mfaDecision = await this.authService.mfaPolicyForUser(user);
    await this.auditLoginAttempt(req, user.email, user.tenantId, 'AUTH_LOGIN_SUCCESS', {
      mfaRequired: !!(result as any)?.mfaRequired,
      mfaEnrollmentRequired: !!(result as any)?.mfaEnrollmentRequired,
      // Links a later PASSKEY_REGISTERED {reauth:'enrollment-grant'} to this sign-in.
      passkeyEnrollmentOffered,
      mfaPolicy: {
        required: mfaDecision.required,
        reasons: mfaDecision.reasons,
        enrolled: mfaDecision.enrolled,
        graceRemaining: mfaDecision.inGrace,
        enforceAfter: mfaDecision.enforceAfter,
        // 2026-09-11 — WHOSE decision this was. Without it, "required: false"
        // is ambiguous between "this organization opted out", "break-glass is
        // on" and "a gate silently read undefined".
        tenantEnforced: mfaDecision.tenantEnforced,
      },
    });
    return result;
  }

  /**
   * ACC-02 (2026-08-01) — authenticated password change.
   *
   * THE HOLE: there was NO change-password endpoint at all. The only way to
   * rotate a password was the emailed reset link, so a user who suspected
   * their session was compromised had no in-product way to lock it down, and
   * (until the sibling fix in OnboardingService) the reset didn't end sessions
   * either.
   *
   * The flow, in order:
   *   1. re-verify the CURRENT password via `validateUser` — a stolen session
   *      alone must not be enough to change the credential. Reusing
   *      `validateUser` also inherits its guards for free: soft-deleted users,
   *      non-ACTIVE (INVITED) users, ARCHIVED tenants (ACC-05), and the
   *      argon2 timing equalizer;
   *   2. hash the new one with the platform Argon2id config (`hashPassword` —
   *      one config, not a second copy that can drift);
   *   3. REVOKE every live session for the user, then hand back a replacement
   *      token pinned to the revocation epoch — so the attacker's tokens die
   *      and the legitimate caller is not signed out by their own action;
   *   4. audit it.
   */
  @Post('change-password')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  // Tight per-IP cap: this endpoint runs two argon2 operations (~90ms) and is
  // never called in a loop by a legitimate client.
  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  async changePassword(
    @Body(new ZodValidationPipe(ChangePasswordSchema)) body: ChangePasswordInput,
    @Req() req: Request,
  ) {
    const actor = (req as any).user;
    const userId: string | undefined = actor?.userId || actor?.id;
    // API keys and device tokens are machine identities with no password to
    // change; they must not reach this path.
    if (!userId || actor?.kind === 'api-key' || actor?.kind === 'device') {
      throw new UnauthorizedException({
        code: 'AUTH_PASSWORD_CHANGE_NOT_APPLICABLE',
        message: 'Only a signed-in user account can change its password.',
      });
    }

    // ten-ok: identity SELF-lookup — id IS the authenticated JWT principal
    const dbUser = await this.prisma.client.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, role: true, tenantId: true, canTriggerPanic: true },
    });
    if (!dbUser) {
      throw new UnauthorizedException({ code: 'AUTH_USER_NOT_FOUND', message: 'User not found' });
    }

    // 1. Re-auth with the CURRENT password.
    const verified = await this.authService.validateUser(dbUser.email, body.currentPassword);
    if (!verified) {
      await this.auditPasswordChange(dbUser.tenantId, dbUser.id, req, false, 'invalid_current_password');
      // 403, never 401: the dashboard ends the session on a 401.
      throw new ForbiddenException({
        code: 'AUTH_CURRENT_PASSWORD_INVALID',
        message: 'Your current password is incorrect.',
      });
    }
    if (body.newPassword === body.currentPassword) {
      throw new BadRequestException({
        code: 'AUTH_PASSWORD_UNCHANGED',
        message: 'Choose a password different from your current one.',
      });
    }

    // 2. Rotate the hash; reset links mailed before now stop working with it.
    const passwordHash = await this.authService.hashPassword(body.newPassword);
    await this.prisma.client.$transaction(async (tx) => {
      await expireResetLinks(tx, dbUser.id);
      // ten-ok: identity SELF-update — only touches the authenticated principal's own row
      await tx.user.update({ where: { id: dbUser.id }, data: { passwordHash } });
    });

    // 3. Kill every live session, then re-issue exactly one.
    //    `markUserTokensInvalid(userId, nowSec)` stores `nowSec + 1`; pinning
    //    the replacement token's `iat` to that same epoch makes it the first
    //    token that survives the cut (guard rejects on `iat < epoch`). Every
    //    other token the account holds — including a stolen one — is strictly
    //    older and is now dead.
    const nowSec = Math.floor(Date.now() / 1000);
    const revocationEpoch = nowSec + 1;
    let sessionsRevoked = true;
    try {
      await this.redisService.markUserTokensInvalid(dbUser.id, nowSec);
    } catch (e: any) {
      // The password IS changed at this point. Surface the partial outcome
      // rather than silently claiming a clean containment.
      sessionsRevoked = false;
      this.authLogger.error(
        `changePassword(${dbUser.id}): password rotated but session revocation FAILED: ${e?.message ?? e}`,
      );
    }
    const access_token = this.authService.signSessionToken(dbUser, {
      iatSeconds: revocationEpoch,
    });

    // 4. Audit.
    await this.auditPasswordChange(dbUser.tenantId, dbUser.id, req, true, null, sessionsRevoked);

    return {
      success: true,
      // Client swaps its stored token for this one; every other device is
      // signed out. `sessionsRevoked:false` means the revocation store was
      // unreachable — the UI should tell the user to sign out everywhere.
      access_token,
      sessionsRevoked,
    };
  }

  /**
   * FIRST-LOGIN CREDENTIAL SETUP (2026-09-03) — POST /auth/complete-setup.
   *
   * WHY. A multi-location operator provisions one account per site before
   * knowing who will run it, so each is created with a PLACEHOLDER email
   * (`riot-jacksonville@riotcolor.com`) and a per-location starter password.
   * That credential is handed around; the mailbox belongs to nobody. This is
   * the ONE door out of that state, and the only route (besides logout and the
   * session read) such an account can reach — see
   * `SETUP_REQUIRED_ALLOWED_ROUTES` in jwt-auth.guard.ts.
   *
   * THIS IS NOT A GENERAL EMAIL-CHANGE ROUTE. It is refused for any account
   * whose live `mustSetupCredentials` is false, checked against the DATABASE
   * ROW and never the token claim — otherwise a stale/forged claim would open
   * an unauthenticated-by-password identity change on any account. Changing
   * an established user's email stays an admin action.
   *
   * The flow, in order:
   *   1. resolve the LIVE row and confirm it is genuinely in setup state;
   *   2. reject the placeholder email being kept, and the starter password
   *      being kept — either would leave exactly the credential this exists to
   *      retire (the password check is one argon2 verify on a once-per-account
   *      call, which is cheap for what it buys);
   *   3. rotate BOTH credentials and clear the flag in ONE write, so an
   *      account can never end up with a new email and a live setup gate;
   *   4. REVOKE every other live session and hand back a single replacement
   *      token pinned past the revocation epoch — anyone still holding the
   *      shared starter credential's session is cut off at the moment of
   *      handover, and the legitimate caller is not signed out by their own
   *      action (the ACC-02 pattern, reused);
   *   5. audit it (§16 — this changes a login identity, which is about as
   *      privileged as an action gets).
   *
   * NOTE ON RE-AUTH: unlike `change-password`, this does NOT ask for the
   * current password. The user typed it seconds ago at the login screen that
   * produced this session, and asking a first-time operator to re-enter a
   * starter password they were handed on a sticky note is the kind of friction
   * that ends in a support call. The session itself is the proof, and step 4
   * limits what a stolen one could keep.
   */
  /**
   * FIRST-LOGIN EMAIL VERIFICATION (2026-10-06) — POST /auth/complete-setup/email-code.
   *
   * Setup swaps the placeholder email for the person's own, and nothing proved
   * the mailbox was real or theirs: a typo, or an address that never was an
   * inbox (Greg's RIOT Corporate claim, 2026-10-05), strands every sign-in
   * code and password reset — and a profile cannot change its email. So
   * setup emails a 6-digit code to the NEW address and finishes only with it.
   *
   * `{ required: false }` when verification is off for this deploy (auto mode
   * on the shared sender, which reaches nobody but the Resend account owner —
   * requiring a code there would make setup impossible); the form then goes
   * straight to `complete-setup`, exactly as before.
   *
   * The code is bound to (account, address), expires in 10 minutes, allows 5
   * wrong tries, and is never returned, logged or written to the audit row.
   * Reachable in setup state only (the guard allowlists this exact route).
   */
  @Post('complete-setup/email-code')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { ttl: 60_000, limit: 6 } })
  async sendSetupEmailCode(
    @Body(new ZodValidationPipe(SetupEmailCodeSchema)) body: SetupEmailCodeInput,
    @Req() req: Request,
  ) {
    const actor = (req as any).user;
    const userId: string | undefined = actor?.userId || actor?.id;
    if (!userId || actor?.kind === 'api-key' || actor?.kind === 'device') {
      throw new UnauthorizedException({
        code: 'AUTH_SETUP_NOT_APPLICABLE',
        message: 'Only a signed-in user account can complete first-login setup.',
      });
    }
    // ten-ok: identity SELF-lookup — id IS the authenticated JWT principal
    const dbUser = await this.prisma.client.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, tenantId: true, mustSetupCredentials: true, setupPasswordOnly: true } as any,
    }) as any;
    if (!dbUser) {
      throw new UnauthorizedException({ code: 'AUTH_USER_NOT_FOUND', message: 'User not found' });
    }
    if (!dbUser.mustSetupCredentials) {
      throw new ForbiddenException({
        code: 'SETUP_NOT_REQUIRED',
        message: 'This account has already been set up.',
      });
    }
    // Launch QA S1: a password-only setup keeps the email an admin entered —
    // nothing about the address changes, so there is nothing to prove.
    if (dbUser.setupPasswordOnly) return { required: false };
    if (!this.setupEmailVerificationRequired()) return { required: false };

    const email = body.email.trim().toLowerCase();
    if (email === dbUser.email.trim().toLowerCase()) {
      throw new BadRequestException({
        code: 'SETUP_EMAIL_UNCHANGED',
        message:
          'Enter your own work email — this is the temporary address the account was ' +
          'created with.',
      });
    }
    const taken = await this.prisma.client.user.findUnique({
      where: { email },
      select: { id: true },
    });
    if (taken && taken.id !== dbUser.id) {
      throw new ConflictException({
        code: 'SETUP_EMAIL_IN_USE',
        message: 'That email is already in use. Try another, or ask your administrator.',
      });
    }

    const now = Date.now();
    const ipHash = hashClientIp(clientIpFromRequest(req));
    // ten-ok: scoped to the verified principal's own id
    const recent = await this.prisma.client.mfaEmailCode.findMany({
      where: {
        userId: dbUser.id,
        createdAt: { gte: new Date(now - SETUP_EMAIL_CODE_ACCOUNT_WINDOW_MS) },
      },
      select: { createdAt: true },
      orderBy: { createdAt: 'asc' },
    });
    if (recent.length >= SETUP_EMAIL_CODE_SENDS_PER_ACCOUNT) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((recent[0].createdAt.getTime() + SETUP_EMAIL_CODE_ACCOUNT_WINDOW_MS - now) / 1000),
      );
      throw new HttpException(
        {
          code: 'SETUP_EMAIL_CODE_TOO_MANY',
          message: `Too many codes requested. Try again in ${Math.ceil(retryAfterSeconds / 60)} minutes.`,
          retryAfterSeconds,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    if (ipHash) {
      // ten-ok: a per-network rate limit, not a tenant read
      const fromThisNetwork = await this.prisma.client.mfaEmailCode.count({
        where: { ipHash, createdAt: { gte: new Date(now - SETUP_EMAIL_CODE_IP_WINDOW_MS) } },
      });
      if (fromThisNetwork >= SETUP_EMAIL_CODE_SENDS_PER_IP) {
        throw new HttpException(
          {
            code: 'SETUP_EMAIL_CODE_TOO_MANY',
            message: 'Too many codes requested from this network. Try again later.',
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    }

    const challengeHash = setupEmailChallengeHash(dbUser.id, email);
    const code = generateEmailCode();
    await this.prisma.client.$transaction([
      // A new code for the same address replaces the old one (and its attempt count).
      // ten-ok: the hash binds the verified principal's own id
      this.prisma.client.mfaEmailCode.deleteMany({ where: { challengeHash } }),
      // ten-ok: the row is created for the verified principal
      this.prisma.client.mfaEmailCode.create({
        data: {
          userId: dbUser.id,
          challengeHash,
          codeHash: hashEmailCode(this.codeSecret(), challengeHash, code),
          ipHash,
          expiresAt: new Date(now + MFA_EMAIL_CODE_TTL_MS),
        },
      }),
    ]);

    const status = (await this.emailService?.sendSetupEmailCode({ to: email, code })) ?? 'FAILED';
    if (status === 'FAILED') {
      // ten-ok: the hash binds the verified principal's own id
      await this.prisma.client.mfaEmailCode.deleteMany({ where: { challengeHash } }).catch(() => undefined);
      throw new HttpException(
        {
          code: 'SETUP_EMAIL_CODE_NOT_SENT',
          message: "We couldn't send the code. Check the address and try again in a minute.",
        },
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    try {
      await this.prisma.client.auditLog.create({
        data: {
          tenantId: dbUser.tenantId,
          userId: dbUser.id,
          action: 'USER_SETUP_EMAIL_CODE_SENT',
          targetType: 'User',
          targetId: dbUser.id,
          // Never the code. The address is already named by the completion row.
          details: JSON.stringify({ ip: clientIpFromRequest(req), newEmail: email }),
        },
      });
    } catch (e: any) {
      this.authLogger.warn(`audit(USER_SETUP_EMAIL_CODE_SENT) failed: ${e?.message ?? e}`);
    }
    return { required: true, sent: true, expiresInSeconds: Math.floor(MFA_EMAIL_CODE_TTL_MS / 1000) };
  }

  private setupEmailVerificationRequired(): boolean {
    return emailOwnershipProofRequired(this.emailService);
  }

  private codeSecret(): string {
    return requireSecret('JWT_SECRET', { devFallback: 'dev_only_jwt_secret_CHANGE_ME' });
  }

  /**
   * Prove the emailed code for (this account, this address) WITHOUT spending
   * it. The attempt is claimed atomically BEFORE the comparison (see
   * email-code-claim.ts — the 2026-10-10 review fix: parallel wrong guesses
   * used to all read `attempts = 0` and slip past the 5-try cap), so the
   * sixth guess is refused even when it is right. The caller spends the row in
   * the SAME transaction as the user update, so one code can never complete
   * setup twice and a spent code always means a finished setup.
   */
  private async checkSetupEmailCode(userId: string, email: string, raw: unknown): Promise<string> {
    const code = normalizeEmailCode(raw);
    if (!code) {
      throw new BadRequestException({
        code: 'SETUP_EMAIL_CODE_REQUIRED',
        message: 'Enter the 6-digit code we emailed to that address.',
      });
    }
    const result = await claimEmailCodeAttempt(this.prisma.client, {
      challengeHash: setupEmailChallengeHash(userId, email),
      userId,
      code,
      secret: this.codeSecret(),
    });
    if (result.ok) return result.rowId;
    if (result.reason === 'expired') {
      throw new BadRequestException({
        code: 'SETUP_EMAIL_CODE_EXPIRED',
        message: 'That code has expired. Ask for a new one.',
      });
    }
    if (result.reason === 'locked') {
      throw new HttpException(
        { code: 'SETUP_EMAIL_CODE_LOCKED', message: 'Too many wrong codes. Ask for a new one.' },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    throw setupCodeInvalid();
  }

  @Post('complete-setup')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  // Two argon2 operations (~90ms), and one SUCCESS ends the account's ability
  // to call this at all. Looser than change-password's 5/min for one concrete
  // reason: provisioning day clusters. A manager walking six new location
  // operators through setup on the office wifi shares one NAT address, and a
  // 5/min cap would start refusing them mid-training. 10/min still costs at
  // most ~1s of argon2 per minute per IP — nowhere near an abuse lane, and
  // this endpoint is reachable only with a valid session for an account the
  // DB says is in setup state.
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  async completeSetup(
    @Body(new ZodValidationPipe(CompleteSetupSchema)) body: CompleteSetupInput,
    @Req() req: Request,
  ) {
    const actor = (req as any).user;
    const userId: string | undefined = actor?.userId || actor?.id;
    // API keys and device tokens are machine identities with no human to hand
    // the account to; they must not reach this path.
    if (!userId || actor?.kind === 'api-key' || actor?.kind === 'device') {
      throw new UnauthorizedException({
        code: 'AUTH_SETUP_NOT_APPLICABLE',
        message: 'Only a signed-in user account can complete first-login setup.',
      });
    }

    // ten-ok: identity SELF-lookup — id IS the authenticated JWT principal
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
        passwordHash: true,
        mustSetupCredentials: true,
        setupPasswordOnly: true,
        termsAcceptedVersion: true,
      } as any,
    }) as any;
    if (!dbUser) {
      throw new UnauthorizedException({ code: 'AUTH_USER_NOT_FOUND', message: 'User not found' });
    }

    // 1. The LIVE row is the only thing that authorises this endpoint.
    if (!dbUser.mustSetupCredentials) throw setupNotRequired();

    // Launch QA S1 (2026-10-24) — PASSWORD-ONLY SETUP. An admin who set this
    // person's password ("Set password now") typed the person's OWN email, so
    // that email stays — whatever the body says — and only the password the
    // admin knows is retired. The live row decides, never the request.
    const passwordOnly = dbUser.setupPasswordOnly === true;
    if (!passwordOnly && !body.email) {
      throw new BadRequestException({
        code: 'SETUP_EMAIL_REQUIRED',
        message: 'Enter your own work email.',
      });
    }
    const email = passwordOnly ? dbUser.email.trim().toLowerCase() : body.email!.trim().toLowerCase();

    // 2. Neither provisioning credential may survive.
    if (!passwordOnly && email === dbUser.email.trim().toLowerCase()) {
      throw new BadRequestException({
        code: 'SETUP_EMAIL_UNCHANGED',
        message:
          'Enter your own work email — this is the temporary address the account was ' +
          'created with.',
      });
    }
    if (await this.authService.verifyPassword(dbUser.passwordHash, body.password)) {
      throw new BadRequestException({
        code: 'SETUP_PASSWORD_UNCHANGED',
        message: passwordOnly
          ? 'Choose a new password — this is the temporary password you were given.'
          : 'Choose a new password — this is the starter password you were given.',
      });
    }

    // Pre-check the globally-`@unique` email so the common case answers with a
    // clean 409 instead of a Prisma error. The write below still catches P2002:
    // this check and the update are not atomic, and two operators claiming the
    // same address in the same second must not produce a 500.
    const taken = passwordOnly
      ? null
      : await this.prisma.client.user.findUnique({
          where: { email },
          select: { id: true },
        });
    if (taken && taken.id !== dbUser.id) {
      throw new ConflictException({
        code: 'SETUP_EMAIL_IN_USE',
        message: 'That email is already in use. Try another, or ask your administrator.',
      });
    }

    // 2026-10-06: the new address must be proven with the emailed code (when
    // this deploy can deliver mail — see setup-email-verification.ts). A
    // password-only setup changes no address, so there is nothing to prove.
    const codeRowId = !passwordOnly && this.setupEmailVerificationRequired()
      ? await this.checkSetupEmailCode(dbUser.id, email, body.emailCode)
      : null;

    const passwordHash = await this.authService.hashPassword(body.password);

    // 3. ONE write. Splitting the email change from the flag clear would leave
    //    a window where the account has its real email but is still gated.
    //    The emailed code is spent INSIDE the same transaction: if another
    //    request spent it first, the update rolls back with it.
    try {
      await this.prisma.client.$transaction(async (tx: any) => {
        // First, and only while the account still waits exactly as it was read: of two requests at
        // the same moment one finishes it, and the other changes nothing.
        const finished = await tx.user.updateMany({
          where: {
            id: dbUser.id, tenantId: dbUser.tenantId, email: dbUser.email,
            status: 'ACTIVE', deletedAt: null, mustSetupCredentials: true,
          },
          data: { email, passwordHash, mustSetupCredentials: false, setupPasswordOnly: false } as any,
        });
        if (finished.count !== 1) throw setupNotRequired();
        // An owner link that was replaced: a session it opened is over, even one already in here.
        // Session times are whole seconds: one from the very second of the replacement is the old link's.
        if (dbUser.email.toLowerCase().endsWith(`@${STARTER_EMAIL_DOMAIN}`)) {
          const link = await tx.userInvite.findFirst({
            where: { userId: dbUser.id, tenantId: dbUser.tenantId },
            select: { createdAt: true },
          });
          const signedInAt = typeof actor.tokenIat === 'number' ? actor.tokenIat : 0;
          if (!link || signedInAt <= Math.floor(link.createdAt.getTime() / 1000)) throw setupLinkReplaced();
        }
        if (codeRowId && !(await spendEmailCode(tx, codeRowId))) throw setupCodeInvalid();
        await expireResetLinks(tx, dbUser.id);
        // Audit, in the same transaction: an account cannot be finished without this row, which is
        // also what proves later that an organisation was claimed (`hasBeenClaimed`). The emails are
        // stored in the clear ON PURPOSE, unlike the failed-login rows, which hash them: this row is
        // the ONLY record of which real person took ownership of which provisioned account, and a
        // hash cannot answer that. Both are in `users.email` anyway (before and after), so this
        // discloses nothing more; it adds the WHEN and the FROM-WHERE.
        await tx.auditLog.create({
          data: {
            tenantId: dbUser.tenantId,
            userId: dbUser.id,
            action: 'USER_CREDENTIAL_SETUP_COMPLETED',
            targetType: 'User',
            targetId: dbUser.id,
            details: JSON.stringify({
              ip: clientIpFromRequest(req),
              ua: ((req.headers['user-agent'] as string | undefined) || '').slice(0, 256),
              previousEmail: dbUser.email,
              newEmail: email,
              // S1 — the admin-set temporary password was retired; email kept.
              ...(passwordOnly ? { passwordOnly: true } : {}),
            }),
          },
        });
      });
    } catch (e: any) {
      // P2002 = unique constraint. Only `email` is unique on this write, so
      // someone claimed the address between the check above and here.
      if (e?.code === 'P2002') {
        throw new ConflictException({
          code: 'SETUP_EMAIL_IN_USE',
          message: 'That email is already in use. Try another, or ask your administrator.',
        });
      }
      throw e;
    }

    // 4. Kill every live session, then re-issue exactly one. Same mechanism +
    //    same epoch-pinning as change-password: `markUserTokensInvalid(id,
    //    nowSec)` stores `nowSec + 1`, and pinning the replacement token's
    //    `iat` there makes it the first token to survive the cut. Every other
    //    token this account holds — including one minted from the starter
    //    credential on someone else's laptop — is strictly older and now dead.
    const nowSec = Math.floor(Date.now() / 1000);
    const revocationEpoch = nowSec + 1;
    let sessionsRevoked = true;
    try {
      await this.redisService.markUserTokensInvalid(dbUser.id, nowSec);
    } catch (e: any) {
      // The credentials ARE changed at this point. Surface the partial outcome
      // rather than silently claiming a clean containment.
      sessionsRevoked = false;
      this.authLogger.error(
        `completeSetup(${dbUser.id}): credentials rotated but session revocation FAILED: ` +
          `${e?.message ?? e}`,
      );
    }

    // 4b. FIRST SIGN-IN ORDER (2026-10-10): the account has its own email now,
    //     so this is where the required two-step setup happens — not before.
    //     If the policy requires a factor this account does not hold, there is
    //     NO session yet: hand back the same enrollment envelope `/auth/login`
    //     would have, and the sign-in screen takes the person through it (the
    //     passkey / authenticator is registered under the REAL address). If the
    //     policy cannot be read, fail closed — no session, sign in again.
    let enrollment: Awaited<ReturnType<AuthService['requiredEnrollmentEnvelope']>> = null;
    let enrollmentUnknown = false;
    try {
      enrollment = await this.authService.requiredEnrollmentEnvelope(dbUser.id);
    } catch (e: any) {
      enrollmentUnknown = true;
      this.authLogger.error(
        `completeSetup(${dbUser.id}): credentials rotated but the two-step policy could not be ` +
          `read — no session issued, the person signs in again: ${e?.message ?? e}`,
      );
    }
    const access_token =
      enrollment || enrollmentUnknown
        ? null
        : this.authService.signSessionToken(
            { ...dbUser, email, mustSetupCredentials: false },
            { iatSeconds: revocationEpoch },
          );

    // 5. What the audit row, written with the account itself, could not know yet.
    this.authLogger.log(
      `completeSetup(${dbUser.id}): finished, sessionsRevoked=${sessionsRevoked} twoStepSetupNext=${!!enrollment}`,
    );

    // Mirror the login response's user shape so the client can replace its
    // stored session wholesale — the email it cached is now WRONG, and the
    // gate flag it is rendering from must flip to false.
    if (enrollment) {
      return { success: true, sessionsRevoked, email, ...enrollment };
    }
    if (!access_token) {
      return { success: true, sessionsRevoked, email, signInAgain: true };
    }

    const tenant = await this.prisma.client.tenant.findUnique({
      where: { id: dbUser.tenantId },
      select: { slug: true, vertical: true, name: true },
    });

    return {
      success: true,
      access_token,
      // `false` means the revocation store was unreachable — the UI should tell
      // the user to sign out everywhere.
      sessionsRevoked,
      user: {
        id: dbUser.id,
        email,
        role: dbUser.role,
        firstName: dbUser.firstName ?? null,
        lastName: dbUser.lastName ?? null,
        tenantId: dbUser.tenantId,
        tenantSlug: tenant?.slug || dbUser.tenantId,
        tenantName: tenant?.name || null,
        tenantVertical: tenant?.vertical || 'K12',
        canTriggerPanic: dbUser.canTriggerPanic,
        mustSetupCredentials: false,
        setupPasswordOnly: false,
        termsAcceptedVersion: dbUser.termsAcceptedVersion ?? null,
      },
    };
  }

  /**
   * Trust-wave D (2026-08-06) — sliding session refresh.
   *
   * A scorekeeper who logs in during warm-ups holds a 1h JWT (auth.module
   * signOptions) and was bounced to /login in the third quarter. The web
   * client now trades a STILL-VALID token for a fresh one here before it
   * expires; AuthService.refreshSession enforces the sliding cap (12h from
   * the original login for plain sessions, the existing 30d for rememberMe).
   *
   * Security posture — nothing is weakened:
   *   - guarded by the SAME JwtAuthGuard as every authed route, so an
   *     expired token, a token in `jwt_revoked_list`, and a token behind the
   *     per-user invalid-before epoch are all refused BEFORE this handler —
   *     refresh can never resurrect a revoked session;
   *   - claims are re-minted from the LIVE user row (see refreshSession);
   *   - CSRF: authed POSTs carry `Authorization: Bearer`, which the CSRF
   *     middleware already treats as non-forgeable (browsers never attach a
   *     Bearer header cross-site) — same path every other authed POST takes;
   *     the client still sends X-CSRF-Token like any mutation.
   */
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  // A legitimate client refreshes ~once per 45min; 10/min per IP is generous
  // headroom for a shared-NAT press box without enabling a mint loop.
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  async refresh(@Req() req: Request) {
    const [type, token] = req.headers.authorization?.split(' ') ?? [];
    if (type !== 'Bearer' || !token) {
      throw new UnauthorizedException({ code: 'AUTH_NO_BEARER_TOKEN', message: 'No bearer token' });
    }
    const actor = (req as any).user;
    const userId: string | undefined = actor?.userId || actor?.id;
    // Machine identities have their own lifecycles (API keys don't expire
    // mid-game; device tokens have a dedicated rotation path) — only a human
    // session slides here.
    if (!userId || actor?.kind === 'api-key' || actor?.kind === 'device') {
      throw new UnauthorizedException({
        code: 'AUTH_REFRESH_NOT_APPLICABLE',
        message: 'Only a signed-in user session can be refreshed.',
      });
    }

    const result = await this.authService.refreshSession(userId, token);

    // §16 — audit every privileged action. Low-noise by design: one row per
    // successful re-mint (~1/45min per active operator); a REFUSED refresh
    // changes no state and already surfaces in the request log as a 401.
    try {
      await this.prisma.client.auditLog.create({
        data: {
          tenantId: result.user.tenantId,
          userId: result.user.id,
          action: 'AUTH_TOKEN_REFRESH',
          targetType: 'User',
          targetId: result.user.id,
          details: JSON.stringify({
            ip: clientIpFromRequest(req),
            rememberMe: result.rememberClass,
          }),
        },
      });
    } catch (e: any) {
      // Best-effort, never silent (2026-05-21 lesson).
      this.authLogger.warn(`audit(AUTH_TOKEN_REFRESH) failed: ${e?.message ?? e}`);
    }

    // Mirror login's token response shape.
    return { access_token: result.access_token, user: result.user };
  }

  /** Immutable forensic row for a password-change attempt (success or not). */
  private async auditPasswordChange(
    tenantId: string,
    userId: string,
    req: Request,
    success: boolean,
    reason: string | null,
    sessionsRevoked?: boolean,
  ): Promise<void> {
    try {
      await this.prisma.client.auditLog.create({
        data: {
          tenantId,
          userId,
          action: success ? 'PASSWORD_CHANGED' : 'PASSWORD_CHANGE_FAILED',
          targetType: 'User',
          targetId: userId,
          details: JSON.stringify({
            ip: clientIpFromRequest(req),
            ua: ((req.headers['user-agent'] as string | undefined) || '').slice(0, 256),
            ...(reason ? { reason } : {}),
            ...(sessionsRevoked === undefined ? {} : { sessionsRevoked }),
          }),
        },
      });
    } catch (e: any) {
      this.authLogger.warn(`auditPasswordChange failed: ${e?.message ?? e}`);
    }
  }

  /**
   * P0-4 (2026-05-28) — write a login attempt to the immutable AuditLog.
   * Best-effort (a DB hiccup must never block or fail the login), but
   * NOT silent: failures are logged at warn so a broken audit path is
   * visible instead of masquerading as success — the lesson from the
   * 2026-05-21 safeguard-theater incident.
   *
   * `AuditLog.tenantId` is NOT NULL. On a FAILED attempt against a real
   * account we look the tenant up so the row lands on the right tenant.
   * On a failed attempt against an **unknown email** there is no natural
   * tenant — but credential-stuffing recon against non-existent accounts
   * is exactly the signal a SOC wants queryable in the durable trail, so
   * we attribute it to the dedicated sentinel `SYSTEM_TENANT_ID` (the row
   * carries `unknownAccount: true` in `details` so it's unmistakable and
   * never pollutes a real tenant's trail). The sentinel tenant row is
   * ensured idempotently here so the FK insert always lands.
   */
  private async auditLoginAttempt(
    req: Request,
    email: string,
    tenantId: string | null,
    action: 'AUTH_LOGIN_SUCCESS' | 'AUTH_LOGIN_FAILED' | 'AUTH_LOGIN_LOCKED',
    extra: Record<string, unknown> = {},
  ): Promise<void> {
    // Resolve a real tenant for the FAILED-against-real-account case.
    let resolvedTenantId = tenantId;
    if (!resolvedTenantId && action !== 'AUTH_LOGIN_SUCCESS') {
      resolvedTenantId = await this.authService.tenantIdForEmail(email);
    }

    const ip = clientIpFromRequest(req);
    const ua = ((req.headers['user-agent'] as string | undefined) || '').slice(0, 256);
    // Don't store the raw email in `details` (PII); a SHA-256 prefix is
    // enough to correlate repeated attempts against the same account
    // across rows without persisting the address in cleartext.
    const emailHash = createHash('sha256').update(email.toLowerCase()).digest('hex').slice(0, 16);

    // Unknown email on a failed login → no natural tenant. Attribute the
    // row to the sentinel "system" tenant so the recon attempt IS in the
    // durable, queryable trail (not just stdout, which doesn't survive a
    // restart and isn't queryable per-account). `unknownAccount` flags it
    // so forensics never confuse it with a real-tenant event.
    const unknownAccount = !resolvedTenantId;
    // After this, the tenant is always defined: a real tenant for a known
    // account, or the sentinel for an unknown one. (`resolvedTenantId` stays
    // `string | null` to TS, so pin the final value in a non-null const.)
    const auditTenantId: string = unknownAccount ? SYSTEM_TENANT_ID : (resolvedTenantId as string);

    const details = JSON.stringify({ ip, ua, emailHash, unknownAccount, ...extra });

    try {
      // Ensure the sentinel tenant exists before the FK insert. One-shot
      // per process for known-email rows it's never needed; for the
      // unknown-email path it's a cheap idempotent upsert that becomes a
      // no-op after the first call.
      if (unknownAccount && !this.systemTenantEnsured) {
        await ensureSystemTenant(this.prisma.client);
        this.systemTenantEnsured = true;
      }
      await this.prisma.client.auditLog.create({
        data: {
          tenantId: auditTenantId,
          userId: null, // not the actor's own action; identified via emailHash
          action,
          targetType: 'User',
          targetId: null,
          details,
        },
      });
    } catch (e: any) {
      // Best-effort — a DB hiccup must never block or fail the login. NOT
      // silent: warn so a broken audit path is visible (2026-05-21 lesson)
      // instead of masquerading as success.
      this.authLogger.warn(`auditLoginAttempt(${action}) failed: ${e?.message ?? e}`);
    }
  }

  /**
   * Server-side logout: revokes the bearer token by adding it to the Redis
   * revocation set, so JwtAuthGuard rejects it on the next request. Lane-1
   * P0 fix — previously "logout" was a pure client-side cookie clear and
   * the JWT remained valid for up to 30 days (rememberMe ceiling) even
   * after the user clicked "Log out."
   */
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  async logout(@Req() req: Request) {
    const [type, token] = req.headers.authorization?.split(' ') ?? [];
    if (type !== 'Bearer' || !token) {
      throw new UnauthorizedException({ code: 'AUTH_NO_BEARER_TOKEN', message: 'No bearer token' });
    }
    const user = (req as any).user;
    // Durable mirror FIRST (2026-07-10 durable-revocation fix; best-effort,
    // never throws): mirror the revocation to Postgres so it survives a
    // Redis outage/flush — JwtAuthGuard/SSE/WS fall back to this row when
    // Redis can't answer. Written before the Redis calls so the row lands
    // even on the 503 paths below; a mirror failure never fails the logout.
    await this.redisService.mirrorRevokedTokenDurable(token);
    // ─── 2026-08-03 — logout must not be able to SHORTEN a revocation ─────
    //
    // THE BUG. This used to reach past RedisService and call
    // `publisher.sadd(...)` + `publisher.expire('jwt_revoked_list', 30d)` on
    // the RAW client. `jwt_revoked_list` is ONE SHARED SET whose TTL is
    // per-KEY, not per-member: device revocation (`revokeScreenCredentials`)
    // deliberately EXTENDS that TTL to outlive a 180-day device token. A user
    // logging out therefore re-stamped the key at 30 days and quietly
    // un-protected every device token in the set — the revoked kiosk token
    // became valid again the moment the shortened expiry fired.
    //
    // `RedisService.sadd` already implements the extend-only TTL rule (and its
    // docblock named THIS call as the last remaining hole). Route through it.
    //
    // FAIL-CLOSED SEMANTICS PRESERVED. `sadd` never throws — it returns false
    // when Redis is unreachable or the write failed. Redis is still the
    // PRIMARY revocation store, so a false answer means we cannot confirm the
    // logout took on the hot path: 503 exactly as before (the durable mirror
    // above is a backstop, not the success criterion). Pairs with
    // jwt-auth.guard.ts, which fails CLOSED on Redis errors.
    const revoked = await this.redisService.sadd('jwt_revoked_list', token, {
      // 30 days = rememberMe ceiling — the JWT itself expires by then, so the
      // set never grows unboundedly. Applied as a FLOOR: only lengthens.
      ttlSeconds: 60 * 60 * 24 * 30,
    });
    if (!revoked) {
      throw new HttpException({ code: 'AUTH_REVOCATION_SERVICE_UNAVAILABLE', message: 'Revocation service unavailable; try again' }, HttpStatus.SERVICE_UNAVAILABLE);
    }
    // Lane-1 P2 fix: AuditLog every logout for incident forensics
    // ("when did the attacker burn the session?"). Best-effort — never
    // fail the logout if the audit row fails.
    //
    // `AuditLog.tenantId` is NOT NULL. A normal user JWT always carries
    // tenantId, but an unusual token state (e.g. an api-key/device
    // identity reaching here) can resolve to null — that `create` would
    // be guaranteed to throw on the FK/not-null. Guard it: skip the audit
    // row rather than fire a write we know can't land. The token
    // revocation above already happened, so the logout is still honored.
    const auditTenantId = user?.tenantId || user?.schoolId || user?.districtId || null;
    if (auditTenantId) {
      try {
        await this.prisma.client.auditLog.create({
          data: {
            tenantId: auditTenantId,
            userId: user?.userId || user?.id || null,
            action: 'AUTH_LOGOUT',
            targetType: 'User',
            targetId: user?.userId || user?.id || null,
            details: JSON.stringify({
              ip: clientIpFromRequest(req),
              ua: (req.headers['user-agent'] || '').slice(0, 256),
            }),
          },
        });
      } catch { /* best-effort */ }
    }
    return { success: true };
  }
}
