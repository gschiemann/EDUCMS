import { Controller, Get, Post, Put, Delete, Body, Param, UseGuards, Request, BadRequestException, ForbiddenException, HttpCode, HttpException, HttpStatus, Logger, Optional } from '@nestjs/common';
import { PanicDeviceService } from '../emergency/panic-device/panic-device.service';
import { Throttle } from '@nestjs/throttler';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../realtime/redis.service';
import { screenScopeOf } from '../user-scope/user-scope.context';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RbacGuard } from '../auth/rbac.guard';
import { RequireRoles } from '../auth/roles.decorator';
import { AppRole } from '@cms/database';
import * as argon2 from 'argon2';
// auth-002 / BUG-005: role-escalation hardening. A caller can only
// assign roles strictly below their own rank. Shared with the
// onboarding invite / direct-create paths so the two cannot drift.
import { assertCallerCanAssignRole } from '../auth/role-assignment';
// 2026-09-21 — admin 2FA reset. The step-up check is the same one
// /auth/mfa/disable runs on the caller's own account; the durable half of a
// session lives in Postgres and is killed separately from the access-token
// epoch in Redis; the audit row records the IP by the right-counted rule.
import { accountHasNoOwnPassword, verifyReauthPassword } from '../auth/password-reauth';
import { SessionRefreshService } from '../auth/session-refresh.service';
import { MfaRateLimiter } from '../auth/mfa-rate-limiter';
import { EmailService } from '../email/email.service';
import { clientIpFromRequest } from '../security/client-ip';
import {
  USER_HAS_OTHER_LOCATIONS,
  assertNoOtherLocations,
  loadManageableTarget as loadManageableTargetShared,
} from './manageable-target';
import { retireAccount } from './retire-account';
import { workspaceConfigVersion } from './workspace-config-version';
import { assertSupportReach } from '../support-access/support-access.context';
import { ZodValidationPipe } from '../security/zod-validation.pipe';
import { AcceptTermsInputSchema, EULA_VERSION, type AcceptTermsInput } from '@cms/api-types';

function isValidEmail(email: string): boolean {
  // 254 is the longest valid address; the bound keeps this pattern linear
  // (CodeQL js/polynomial-redos).
  return typeof email === 'string' && email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

// P1-1 (2026-05-28) — privilege rank, HIGH→LOW. Used only to detect a
// role DOWNGRADE so we can revoke the target's live tokens on a
// tightening (never on a widening — a promotion already takes effect at
// the next privilege check that reads the live DB row, and revoking on
// promote would needlessly log the user out). Lower index = more
// privileged. An unknown role sorts to the bottom (least privileged) so
// any move INTO a known role from "unknown" is treated as a widening
// (no revoke), and any move to "unknown" is treated as a downgrade.
const ROLE_RANK: Record<string, number> = {
  [AppRole.SUPER_ADMIN]: 0,
  [AppRole.DISTRICT_ADMIN]: 1,
  [AppRole.SCHOOL_ADMIN]: 2,
  [AppRole.CONTRIBUTOR]: 3,
  [AppRole.RESTRICTED_VIEWER]: 4,
};

function isRoleDowngrade(fromRole: string, toRole: string): boolean {
  const from = ROLE_RANK[fromRole] ?? Number.MAX_SAFE_INTEGER;
  const to = ROLE_RANK[toRole] ?? Number.MAX_SAFE_INTEGER;
  // Higher rank number = less privileged. A downgrade is moving to a
  // strictly-less-privileged role.
  return to > from;
}

function validatePassword(password: string): void {
  if (!password || password.length < 8) {
    throw new BadRequestException({ code: 'USER_PASSWORD_TOO_SHORT', message: 'Password must be at least 8 characters.' });
  }
  if (password.length > 200) {
    throw new BadRequestException({ code: 'USER_PASSWORD_TOO_LONG', message: 'Password is too long.' });
  }
}

@Controller('api/v1/users')
@UseGuards(JwtAuthGuard, RbacGuard)
export class UsersController {
  private readonly logger = new Logger('UsersController');

  constructor(
    private readonly prisma: PrismaService,
    // P1-1 — RedisService is the per-user token-revocation store
    // (RealtimeModule is @Global, so no module wiring needed). Used to
    // burn a target user's live tokens the moment their privileges are
    // tightened. Optional-by-construction is unnecessary: every prod
    // boot has RealtimeModule, and the revoke path tolerates a missing
    // Redis publisher itself (see revokeUserTokens).
    private readonly redis: RedisService,
    // 2026-09-21 — the OTHER half of "sign them out everywhere". The Redis
    // epoch above only invalidates ACCESS tokens; the SEC-010 durable session
    // is an opaque rotating secret in Postgres that would happily mint a fresh
    // access token afterwards. Both must be burned or an admin 2FA reset does
    // not end the session it exists to end. AuthModule exports this service
    // and AppModule imports AuthModule, so no module wiring changes.
    private readonly sessions: SessionRefreshService,
    // Notifying the target is a security control, not a courtesy: it is how an
    // unexpected reset — the social-engineering case this endpoint creates —
    // reaches the account owner. Fire-and-forget; see notifyMfaReset.
    private readonly email: EmailService,
    // 2026-11-14 — panic phones end with a 2FA reset too (resetUserMfa).
    // Optional: every spec that builds this controller by hand passes four.
    @Optional() private readonly panicDevices?: PanicDeviceService,
    // 2026-12-25 — the wrong sign-in codes counted against the old factors go
    // with them (resetUserMfa).
    @Optional() private readonly mfaRateLimiter?: MfaRateLimiter,
  ) {}

  /**
   * P1-1 (2026-05-28) — revoke ALL of a user's live JWTs after a
   * privilege TIGHTENING (role downgrade, canTriggerPanic→false).
   *
   * Why this exists: `role` + `canTriggerPanic` are baked into the JWT
   * claim (auth.service.ts) and read straight off the token by
   * jwt-auth.guard.ts / rbac.guard.ts on the emergency path — they are
   * never re-checked against the live DB row. So a demoted user, or one
   * whose panic capability was just turned off, keeps the elevated
   * capability until their token expires — up to 30 days with
   * rememberMe. This stamps a per-user "invalid-before" epoch in Redis;
   * the guard then rejects every token issued before now, across all of
   * that user's devices/sessions.
   *
   * Best-effort by design: a Redis hiccup must not make the role/panic
   * write fail (the DB row — the durable source of truth — already
   * committed, and the guard itself fails CLOSED on Redis errors, so a
   * Redis outage can't be the thing that lets a stale token through).
   * We log a warning so a broken revocation path is visible rather than
   * silent — the lesson from the 2026-05-21 safeguard-theater incident.
   */
  private async revokeUserTokens(userId: string, reason: string): Promise<void> {
    try {
      await this.redis.markUserTokensInvalid(userId);
    } catch (e: any) {
      this.logger.warn(
        `Token revocation for user ${userId} (${reason}) did not take: ${e?.message ?? e}. ` +
          `DB row is updated; stale tokens persist until expiry if Redis stays down.`,
      );
    }
  }

  /**
   * 2026-08-03 — THE ONE GATE for "may this caller act ON this account?"
   *
   * WHY THIS EXISTS. Demote, disable and delete were all `@RequireRoles(
   * SUPER_ADMIN)`. A district that fired a staff member could not cut off
   * their own employee's access — they had to phone the vendor. The
   * revocation machinery underneath (`markUserTokensInvalid`, the durable
   * revocation list, soft-delete) was built and correct; it was simply
   * unreachable by the people who actually need it. Rather than sprinkle
   * bespoke scope checks across three endpoints, every lifecycle action now
   * resolves its target through here.
   *
   * THE RULES, all of which must pass:
   *   1. the row exists and is not already soft-deleted;
   *   2. SELF is refused unless the endpoint explicitly opts in (`allowSelf`)
   *      — see `updateRole`, where self-demote is deliberately legal;
   *   3. TENANT SUBTREE — SUPER_ADMIN is cross-tenant by design; a
   *      DISTRICT_ADMIN reaches their own tenant plus any tenant whose
   *      `parentId` is their tenant (exactly the reach `createInvite` already
   *      grants for adding users, so firing mirrors hiring); everyone else is
   *      confined to their own tenant;
   *   4. RANK — `assertCallerCanAssignRole` (strictly below my own rank).
   *      Nobody may act on a PEER or a SUPERIOR. This is the same table the
   *      role-grant paths use, so "who can I fire" can never drift from "who
   *      can I hire". It also subsumes the old CYCLE-4 auth-BUG-011 rule
   *      (a SUPER_ADMIN cannot strip another SUPER_ADMIN) — SUPER_ADMIN is
   *      absent from its own assignable list, so a peer super-admin is
   *      refused here for every action, not just role changes.
   *
   * SELF is exempt from the rank check only (never from #1/#3), because a
   * self-action is consented to by definition; the `allowSelf` flag is what
   * decides whether the endpoint permits it at all.
   *
   * `notFoundOnScopeMiss` (2026-09-21) changes ONLY the status code rule #3
   * answers with, never the rule itself. The long-standing lifecycle routes
   * keep their 403 `USER_NOT_IN_TENANT` because API clients and their tests
   * read that code. A route that must not confirm a stranger's existence —
   * `POST :id/mfa/reset`, where a probe would otherwise map out the admins of
   * every other tenant one id at a time — opts into 404 instead, so "not
   * yours" and "not real" are indistinguishable. Defaulting it false is what
   * keeps this a purely additive change to a gate four endpoints depend on.
   */
  private async loadManageableTarget(
    req: any,
    id: string,
    opts: { allowSelf?: boolean; notFoundOnScopeMiss?: boolean } = {},
  ): Promise<{ id: string; email: string; role: string; tenantId: string; status: string }> {
    // 2026-10-10 — the body moved, unchanged, to `manageable-target.ts` so the
    // account-administration routes (change email, setup links) run the SAME
    // gate rather than a copy that could drift from it.
    return loadManageableTargetShared(this.prisma.client, req, id, opts);
  }

  @Get()
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async list(@Request() req: any) {
    const tenantId = req.user.tenantId;
    const users = await this.prisma.client.user.findMany({
      where: { tenantId, deletedAt: null } as any,
      // 2026-05-11 — return firstName/lastName so the team list can
      // show real names instead of email prefixes.
      //
      // 2026-08-03 — `mfaRequired` + whether they have actually enrolled.
      // ACC-03 made `mfaRequired` a real login gate but nothing returned it,
      // so the Team Members list could not show (or set) the policy. The
      // enrolled flag is derived, never the timestamp itself: an admin has no
      // business knowing WHEN a colleague set up their authenticator, only
      // that the policy is satisfied.
      //
      // 2026-08-03 — `status`, so the Team Members list can show (and toggle)
      // who is disabled. Without it the new PUT /:id/disabled control would be
      // a button with no state to render.
      //
      // 2026-09-21 — `mfaEnrolled` was derived from `mfaTotpVerifiedAt` ALONE,
      // which stopped being the whole truth the day passkeys shipped: a user
      // who registered a passkey and turned the authenticator off read as "not
      // set up" in the only list an admin looks at. An admin about to reset
      // someone's second factor has to see what they are actually removing, so
      // the list now names the METHODS and derives the boolean from them. The
      // count rides the query the list already makes — no N+1 — and the raw
      // timestamp still never leaves the API (an admin has no business knowing
      // WHEN a colleague enrolled, only that the policy is satisfied).
      select: {
        id: true, email: true, role: true, createdAt: true,
        firstName: true, lastName: true,
        mfaRequired: true, mfaTotpVerifiedAt: true,
        status: true,
        // 2026-10-10 — still on its provisioning starter credentials? The
        // People page offers "Setup link" (one-time invite) for exactly these.
        mustSetupCredentials: true,
        // 2026-10-24 (launch QA S1) — set up with an admin's temporary
        // password: the email is the person's own and stays correctable.
        setupPasswordOnly: true,
        // 2026-10-11 — the People page's "Can trigger emergency alerts"
        // toggle (PUT /:id/can-trigger-panic). Without it the control would
        // have no state to render, and the capability stays invisible.
        canTriggerPanic: true,
        // 2026-10-11 — USER SCOPING: the People row says "3 locations" /
        // "Limited to screens" without a second request. Counts only.
        _count: { select: { passkeys: true, locationAccess: true, screenScopes: true } },
      } as any,
      orderBy: { createdAt: 'desc' },
    });
    return users.map((u: any) => {
      const { mfaTotpVerifiedAt, _count, ...rest } = u;
      const mfaMethods: Array<'totp' | 'passkey'> = [];
      if (mfaTotpVerifiedAt) mfaMethods.push('totp');
      if ((_count?.passkeys ?? 0) > 0) mfaMethods.push('passkey');
      return {
        ...rest,
        mfaMethods,
        mfaEnrolled: mfaMethods.length > 0,
        extraLocationCount: _count?.locationAccess ?? 0,
        screenLimited: (_count?.screenScopes ?? 0) > 0,
      };
    });
  }

  // 2026-05-11 — self-profile endpoints. Operator: "let's say Hi Greg
  // not gschiemann." Returns the caller's own profile + lets them
  // edit firstName / lastName. Any signed-in role can use these —
  // they only touch the caller's own row (resolved via req.user.id).
  // Restricted-viewer is also allowed to set their own name since
  // it's purely cosmetic and doesn't change permissions.
  @Get('me')
  async getMe(@Request() req: any) {
    // ten-ok: identity SELF-lookup — id IS the authenticated JWT principal; no narrower scope exists
    const me = await this.prisma.client.user.findUnique({
      where: { id: req.user.id },
      select: {
        id: true, email: true, role: true,
        firstName: true, lastName: true,
        canTriggerPanic: true, tenantId: true, createdAt: true,
        // FIRST-LOGIN CREDENTIAL SETUP (2026-09-03). This endpoint is one of
        // the three routes JwtAuthGuard leaves open to an account still on its
        // provisioning placeholder email — it is HOW the dashboard shell
        // learns to render the setup screen instead of the app. Read from the
        // live row, so a session whose cached user blob predates the flag
        // self-heals on the next ProfileHydrator reconcile.
        mustSetupCredentials: true,
        // SELF-SIGNUP EMAIL VERIFICATION (2026-10-11) — same idea: how the shell
        // learns to render the verify-email screen instead of the app.
        emailVerificationPending: true,
        // Launch QA S1 (2026-10-24) — the setup screen asks for a password
        // only when an admin set this account's (temporary) password.
        setupPasswordOnly: true,
        // Launch QA S2 (2026-10-24) — the EULA acceptance on the SERVER; the
        // dashboard asks once when this is not the current version.
        termsAcceptedVersion: true,
        termsAcceptedAt: true,
      } as any,
    });
    if (!me) throw new HttpException({ code: 'USER_NOT_FOUND', message: 'User not found' }, HttpStatus.NOT_FOUND);
    // 2026-06-01 — resolve the ACTIVE tenant from the JWT claim
    // (req.user.tenantId), NOT the user's home tenant relation. For a
    // multi-tenant user who switched accounts, this is the tenant they're
    // VIEWING. The flattened tenantVertical / tenantName / tenantSlug
    // mirror the login + switch response shapes so the dashboard's
    // ProfileHydrator can self-heal a stale cached session to the right
    // industry (else the UI would show "school" for a gym until logout).
    const activeTenantId: string = (req.user?.tenantId as string) || (me as any).tenantId;
    const tenant = activeTenantId
      ? await this.prisma.client.tenant.findUnique({
          where: { id: activeTenantId },
          // The config-bearing columns feed `workspaceConfigVersion` (DEV-005):
          // a short fingerprint the dashboard compares on focus / navigation
          // to know when another session changed the workspace setup.
          select: {
            vertical: true, name: true, slug: true,
            emergencyEnabled: true, locationBasedEmergencyEnabled: true,
            mfaEnforced: true, usbIngestEnabled: true, requireContentApproval: true,
          } as any,
        })
      : null;
    // USER SCOPING (2026-10-11): `homeTenantId` is the person's own location
    // (tenantId above is the ACTIVE one); `screenScope` says the person is
    // limited to some screens here — set by UserScopeInterceptor, which runs
    // on this route for every location role. Null for everyone else.
    const scope = screenScopeOf(req);
    return {
      ...me,
      homeTenantId: (me as any).tenantId,
      screenScope: scope ? { screenCount: scope.screenIds.length, groupCount: scope.groupIds.length } : null,
      tenantId: activeTenantId,
      tenantVertical: (tenant as any)?.vertical || 'K12',
      tenantName: (tenant as any)?.name ?? null,
      tenantSlug: (tenant as any)?.slug ?? activeTenantId,
      workspaceConfigVersion: tenant ? workspaceConfigVersion(tenant as any) : null,
      /** The EULA version the dashboard asks for (S2). */
      termsCurrentVersion: EULA_VERSION,
    };
  }

  /**
   * "I accept the End User License Agreement" — launch QA S2 (2026-10-24).
   *
   * Acceptance used to live only in one browser's localStorage: the API had no
   * record of who accepted which version when, and an invited teammate was
   * signed straight in without ever seeing it. This records it on the
   * person's OWN account (`termsAcceptedVersion` / `termsAcceptedAt`) and in
   * an immutable TERMS_ACCEPTED audit row — version, time, client address,
   * user agent, and how it was given (`sign-in`: ticked on the sign-in form;
   * `prompt`: the in-app screen).
   *
   * Only the CURRENT version can be accepted (`EULA_VERSION`, shared with the
   * dashboard) — an acceptance of a version nobody shows is not evidence of
   * anything. IDEMPOTENT: accepting the version already on file changes
   * nothing and writes no second row; the first acceptance stands.
   *
   * Any signed-in person (every role) may accept for THEMSELVES and only for
   * themselves — there is no id in the route. Not reachable by an account
   * still in first-login setup or email verification (JwtAuthGuard): the
   * dashboard asks for this AFTER those screens, so the person who accepts is
   * the person who now owns the account.
   */
  @Post('me/terms')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  async acceptTerms(
    @Request() req: any,
    @Body(new ZodValidationPipe(AcceptTermsInputSchema)) body: AcceptTermsInput,
  ) {
    const userId: string | undefined = req?.user?.id ?? req?.user?.userId;
    if (!userId || req?.user?.kind === 'api-key' || req?.user?.kind === 'device') {
      throw new ForbiddenException({ code: 'TERMS_NOT_APPLICABLE', message: 'Only a person can accept the terms.' });
    }
    if (body.version !== EULA_VERSION) {
      throw new BadRequestException({
        code: 'TERMS_VERSION_UNKNOWN',
        message: 'Those are not the current terms. Reload the page and try again.',
        currentVersion: EULA_VERSION,
      });
    }
    // ten-ok: identity SELF-lookup — id IS the authenticated JWT principal
    const me = await this.prisma.client.user.findUnique({
      where: { id: userId },
      select: { id: true, tenantId: true, termsAcceptedVersion: true, termsAcceptedAt: true } as any,
    }) as any;
    if (!me) throw new HttpException({ code: 'USER_NOT_FOUND', message: 'User not found' }, HttpStatus.NOT_FOUND);
    if (me.termsAcceptedVersion === EULA_VERSION && me.termsAcceptedAt) {
      return { version: EULA_VERSION, acceptedAt: me.termsAcceptedAt, recorded: false };
    }
    const acceptedAt = new Date();
    const method = body.method ?? 'prompt';
    // The acceptance and its forensic row land together, or neither does.
    await this.prisma.client.$transaction(async (tx: any) => {
      // ten-ok: identity SELF-update — only the authenticated principal's own row
      await tx.user.update({
        where: { id: me.id },
        data: { termsAcceptedVersion: EULA_VERSION, termsAcceptedAt: acceptedAt },
      });
      await tx.auditLog.create({
        data: {
          tenantId: me.tenantId,
          userId: me.id,
          action: 'TERMS_ACCEPTED',
          targetType: 'User',
          targetId: me.id,
          details: JSON.stringify({
            document: 'eula',
            version: EULA_VERSION,
            method,
            previousVersion: me.termsAcceptedVersion ?? null,
            ip: clientIpFromRequest(req),
            ua: ((req?.headers?.['user-agent'] as string | undefined) || '').slice(0, 256),
          }),
        },
      });
    });
    return { version: EULA_VERSION, acceptedAt, recorded: true };
  }

  @Put('me')
  async updateMe(
    @Request() req: any,
    @Body() body: { firstName?: string | null; lastName?: string | null },
  ) {
    // Cap names at 80 chars — generous, mostly protects the DB
    // column from a runaway client. Empty string → null so the
    // greeting falls back to email-prefix cleanly.
    const trim = (v: unknown): string | null => {
      if (typeof v !== 'string') return null;
      const t = v.trim();
      if (t.length === 0) return null;
      if (t.length > 80) throw new BadRequestException({ code: 'USER_NAME_TOO_LONG', message: 'Name too long (max 80 characters)' });
      return t;
    };
    const data: any = {};
    if (body.firstName !== undefined) data.firstName = trim(body.firstName);
    if (body.lastName !== undefined) data.lastName = trim(body.lastName);
    if (Object.keys(data).length === 0) {
      throw new BadRequestException({ code: 'USER_NOTHING_TO_UPDATE', message: 'Nothing to update' });
    }
    // The new name and its audit row land together, or neither does.
    return this.prisma.client.$transaction(async (tx) => {
      // ten-ok: identity SELF-lookup — id IS the authenticated JWT principal
      const before = await tx.user.findUnique({
        where: { id: req.user.id },
        select: { tenantId: true, firstName: true, lastName: true },
      });
      if (!before) throw new HttpException({ code: 'USER_NOT_FOUND', message: 'User not found' }, HttpStatus.NOT_FOUND);
      // The profile form also saves a name nobody changed: that is not an event.
      const changed = (['firstName', 'lastName'] as const).some((k) => data[k] !== undefined && data[k] !== before[k]);
      if (changed) {
        await tx.auditLog.create({
          data: {
            // The person's own organisation, as with TERMS_ACCEPTED above.
            tenantId: before.tenantId,
            userId: req.user.id,
            action: 'USER_NAME_CHANGED',
            targetType: 'User',
            targetId: req.user.id,
            details: JSON.stringify({ ...data, previousFirstName: before.firstName, previousLastName: before.lastName }),
          },
        });
      }
      // ten-ok: identity SELF-update — only touches the authenticated JWT principal's own row
      return tx.user.update({
        where: { id: req.user.id },
        data,
        select: {
          id: true, email: true, role: true,
          firstName: true, lastName: true,
          canTriggerPanic: true, tenantId: true,
        } as any,
      });
    });
  }

  @Post()
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN)
  async create(@Request() req: any, @Body() body: { email: string; password: string; role: string; firstName?: string; lastName?: string }) {
    const tenantId = req.user.tenantId;

    // CYCLE-1 auth-002: validate inputs and gate the role assignment so a
    // DISTRICT_ADMIN cannot escalate by posting role: 'SUPER_ADMIN'.
    const email = (body?.email || '').trim().toLowerCase();
    if (!isValidEmail(email)) {
      throw new BadRequestException({ code: 'USER_EMAIL_INVALID', message: 'A valid email is required.' });
    }
    validatePassword(body?.password);
    if (!body?.role || typeof body.role !== 'string') {
      throw new BadRequestException({ code: 'USER_ROLE_REQUIRED', message: 'Role is required.' });
    }
    assertCallerCanAssignRole(req.user.role, body.role);

    const passwordHash = await argon2.hash(body.password, {
      type: argon2.argon2id,
      memoryCost: 65536,
      timeCost: 3,
      parallelism: 4,
    });

    // 2026-05-11 — names captured at create time so the dashboard
    // greets new admins by name from day one instead of "Hi Pjones."
    const trim = (v: unknown): string | null => {
      if (typeof v !== 'string') return null;
      const t = v.trim();
      if (!t) return null;
      if (t.length > 80) throw new BadRequestException({ code: 'USER_NAME_TOO_LONG', message: 'Name too long (max 80 characters)' });
      return t;
    };

    // Create the user AND its immutable audit row atomically — a privileged
    // action (account + role grant) must never land without a forensic trail,
    // and the trail must not exist for a user that failed to create.
    const user = await this.prisma.client.$transaction(async (tx: any) => {
      const u = await tx.user.create({
        data: {
          tenantId,
          email,
          passwordHash,
          role: body.role,
          firstName: trim(body.firstName),
          lastName: trim(body.lastName),
          // Launch QA S1 (2026-10-24) — a password an admin chose for someone
          // else is TEMPORARY: first sign-in goes through first-login setup,
          // password only (the email is the person's own). Same rule as
          // OnboardingService.createUserDirect, which serves this route in the
          // running app (its controller registers POST /api/v1/users first).
          mustSetupCredentials: true,
          setupPasswordOnly: true,
        } as any,
        select: { id: true, email: true, role: true, createdAt: true, firstName: true, lastName: true } as any,
      });
      await tx.auditLog.create({
        data: {
          tenantId,
          userId: req.user.id,
          action: 'USER_CREATED',
          targetType: 'user',
          targetId: u.id,
          details: JSON.stringify({ email, role: body.role, byRole: req.user.role }),
        },
      });
      return u;
    });

    return user;
  }

  /**
   * 2026-08-03 — DISTRICT_ADMIN / SCHOOL_ADMIN can now demote inside their own
   * tenant subtree. This was SUPER_ADMIN-only, which meant a district could not
   * strip a departing employee's privileges without phoning the vendor.
   *
   * Two independent gates, both enforced:
   *   - `loadManageableTarget` — the target must be in the caller's subtree AND
   *     strictly below the caller's rank (so nobody demotes a peer or a
   *     superior). Self is permitted here because self-demote is a legitimate,
   *     consented action; it is the ONE lifecycle endpoint that allows it.
   *   - `assertCallerCanAssignRole(callerRole, body.role)` — the NEW role must
   *     also be strictly below the caller's rank, so this cannot be used to
   *     escalate (a DISTRICT_ADMIN posting role:'SUPER_ADMIN' is refused, on
   *     themselves as well as on anyone else).
   *
   * One role applies in every location a person can use, so RAISING it for
   * someone who also has another location is an organisation admin's to do
   * (`assertNoOtherLocations`). Lowering it never waits for anyone.
   */
  @Put(':id/role')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async updateRole(@Request() req: any, @Param('id') id: string, @Body() body: { role: string }) {
    // CYCLE-1 BUG-005: the role string was previously written into Prisma
    // without enum validation. A typo or a malicious caller riding a stolen
    // admin session could corrupt the role column. Validate against the
    // assignable allowlist.
    if (!body?.role || typeof body.role !== 'string') {
      throw new BadRequestException({ code: 'USER_ROLE_REQUIRED', message: 'Role is required.' });
    }
    assertCallerCanAssignRole(req.user.role, body.role);

    // Subtree + rank gate. Self-demote stays legal (CYCLE-4 auth-BUG-011: a
    // SUPER_ADMIN may drop their own privileges, but one SUPER_ADMIN can never
    // strip a peer's — that rule is now enforced generically by the rank check
    // inside the helper, for every role and every lifecycle action).
    const user = await this.loadManageableTarget(req, id, { allowSelf: true });
    // The user's OWN tenant owns this write and its audit row — not the
    // caller's, which differs when a DISTRICT_ADMIN acts on a child school.
    const tenantId = user.tenantId;
    // Snapshot the BEFORE role: it is what the audit row and the
    // downgrade-detection below both mean, and reading it after the write has
    // run is how a "revoke on tightening" check silently stops firing.
    const fromRole = user.role;
    // A raise: the reverse move would be a downgrade.
    if (isRoleDowngrade(body.role, fromRole)) {
      await assertNoOtherLocations(this.prisma.client, req.user, id);
    }

    // Role change + audit row atomically. "Who made this account an admin?"
    // must always be answerable; a privilege escalation with no record is
    // exactly the gap this closes.
    const updated = await this.prisma.client.$transaction(async (tx: any) => {
      // Scoped by the TARGET's tenant — defense-in-depth on a PRIVILEGE
      // write (the same {id, tenantId} pair verified above; updateMany
      // because a compound {id, tenantId} isn't a Prisma unique input).
      const cnt = await tx.user.updateMany({
        where: { id, tenantId },
        data: { role: body.role },
      });
      if (cnt.count !== 1) {
        throw new HttpException({ code: 'USER_NOT_FOUND', message: 'User not found' }, HttpStatus.NOT_FOUND);
      }
      const u = { id, email: user.email, role: body.role };
      await tx.auditLog.create({
        data: {
          tenantId,
          userId: req.user.id,
          action: 'USER_ROLE_CHANGED',
          targetType: 'user',
          targetId: id,
          details: JSON.stringify({ email: user.email, fromRole, toRole: body.role }),
        },
      });
      return u;
    });

    // P1-1 — on a DOWNGRADE only, revoke the target's live tokens so the
    // demotion takes effect immediately instead of lingering in their JWT
    // claim for up to 30 days (rememberMe ceiling). A widening (promotion)
    // is NOT revoked: the new privileges flow in at next login, and force-
    // logging-out a just-promoted user would be pure annoyance.
    if (isRoleDowngrade(fromRole, body.role)) {
      await this.revokeUserTokens(id, `role downgrade ${fromRole}→${body.role}`);
    }

    return updated;
  }

  /**
   * 2026-05-26 audit fix — close the "documented-but-unwritable
   * canTriggerPanic" gap.
   *
   * apps/api/src/emergency/CLAUDE.md "Emergency System" section says: an admin in the
   * dashboard (Settings → Team Members → toggle "Can trigger panic")
   * grants a non-admin user (receptionist, security guard, nurse,
   * physical panic-button operator) the ability to fire emergency
   * triggers WITHOUT meeting the @RequireRoles requirement on
   * /emergency/trigger. The bypass path in RbacGuard
   * (apps/api/src/auth/rbac.guard.ts:69) correctly reads
   * `typedUser.canTriggerPanic` and grants when true — but no writer
   * endpoint existed, so the field was always `false` in the JWT and
   * the bypass was UNREACHABLE in production. Documented capability
   * with no writer = audit theater. This endpoint is the missing
   * writer.
   *
   * Rules:
   *   - Only DISTRICT_ADMIN / SCHOOL_ADMIN / SUPER_ADMIN can flip
   *     the flag (same as /:id/role).
   *   - Target must belong to the caller's tenant (RBAC guard +
   *     tenantId scoping).
   *   - RESTRICTED_VIEWER is read-only by definition — flipping the
   *     flag on a RESTRICTED_VIEWER is rejected to keep the
   *     defense-in-depth invariant from RbacGuard intact.
   *   - SUPER_ADMIN can act cross-tenant; everyone else is tenant-
   *     scoped via the user lookup.
   *   - The permission applies in every location the person can use,
   *     so turning it ON for someone who also has another location is
   *     an organisation admin's to do (`assertNoOtherLocations`).
   *     Turning it OFF never waits for anyone.
   *   - Every flip writes an immutable AuditLog row with
   *     before/after so privilege creep is detectable post-hoc.
   *   - P1-1 (2026-05-28) — TIGHTENING now revokes immediately. When
   *     the flag is set to FALSE we burn the target's live tokens via
   *     RedisService.markUserTokensInvalid, so the just-removed panic
   *     capability stops working on the next request instead of
   *     lingering in the user's JWT claim for up to 30 days
   *     (rememberMe). Setting the flag to TRUE is a WIDENING and is NOT
   *     revoked — the new capability takes effect at their next login,
   *     and force-logging-out a user we just empowered would be pointless.
   */
  @Put(':id/can-trigger-panic')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async setCanTriggerPanic(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: { canTriggerPanic: boolean },
  ) {
    if (typeof body?.canTriggerPanic !== 'boolean') {
      throw new BadRequestException({ code: 'USER_CAN_TRIGGER_PANIC_INVALID', message: 'canTriggerPanic must be a boolean.' });
    }
    const callerTenantId = req.user.tenantId;
    const isSuper = req.user.role === AppRole.SUPER_ADMIN;

    // Tenant scoping: SUPER_ADMIN may target any user; others are
    // confined to their own tenant. Mirrors the /:id/role endpoint.
    // ten-ok: resolve-then-verify — target tenant asserted with 403 directly below; SUPER_ADMIN cross-tenant by design
    const target = await this.prisma.client.user.findUnique({
      where: { id },
      select: { id: true, email: true, role: true, tenantId: true, canTriggerPanic: true } as any,
    });
    if (!target) throw new HttpException({ code: 'USER_NOT_FOUND', message: 'User not found' }, HttpStatus.NOT_FOUND);
    if (!isSuper && (target as any).tenantId !== callerTenantId) {
      throw new ForbiddenException({ code: 'USER_NOT_IN_TENANT', message: 'Target user is not in your tenant.' });
    }
    await assertSupportReach(req.user, (target as any).tenantId); // SUPPORT ACCESS (2026-10-11)

    // RANK GATE (2026-08-04). This was the last endpoint in the user family
    // that scoped by tenant but NOT by rank — so a SCHOOL_ADMIN could grant
    // or REVOKE the panic capability on a DISTRICT_ADMIN peer or superior in
    // the same tenant.
    //
    // REVOKE is the dangerous direction: silently stripping canTriggerPanic
    // from the person meant to fire a lockdown is a life-safety denial that
    // only surfaces at the moment it matters. Every sibling action (role,
    // delete, disable) already enforces this; the capability deciding who can
    // START an emergency must not be the exception.
    //
    // assertCallerCanAssignRole refuses EQUAL rank too, so this also stops an
    // admin re-granting themselves a capability a superior just removed.
    assertCallerCanAssignRole(req.user.role, (target as any).role);

    // Defense-in-depth: never let a RESTRICTED_VIEWER carry the
    // bypass flag, regardless of how they got it. RbacGuard already
    // refuses the bypass for this role at request time
    // (rbac.guard.ts:72), but storing `canTriggerPanic=true` on a
    // RESTRICTED_VIEWER would be a footgun if that defense ever
    // regressed — refuse at the writer too.
    if (
      body.canTriggerPanic &&
      (target as any).role === AppRole.RESTRICTED_VIEWER
    ) {
      throw new ForbiddenException({ code: 'USER_RESTRICTED_VIEWER_PANIC_FORBIDDEN', message: 'RESTRICTED_VIEWER cannot receive panic-trigger capability.' });
    }
    // This route has its own lookup (above), so it makes its own call.
    if (body.canTriggerPanic) {
      await assertNoOtherLocations(this.prisma.client, req.user, (target as any).id);
    }

    const auditTenantId = (target as any).tenantId || callerTenantId;
    const fromValue = !!(target as any).canTriggerPanic;
    const toValue = body.canTriggerPanic;

    // No-op if already at the desired value — still audit-log it so
    // a forensic timeline shows "admin attempted to flip but it was
    // already there". Cheap; the value is small.
    const updated = await this.prisma.client.$transaction(async (tx: any) => {
      // ten-ok: write follows the resolve-then-verify above (403 on tenant mismatch); SUPER_ADMIN cross-tenant by design
      const u = await tx.user.update({
        where: { id },
        data: { canTriggerPanic: toValue } as any,
        select: { id: true, email: true, role: true, canTriggerPanic: true } as any,
      });
      await tx.auditLog.create({
        data: {
          tenantId: auditTenantId,
          userId: req.user.id,
          action: 'USER_CAN_TRIGGER_PANIC_CHANGED',
          targetType: 'user',
          targetId: id,
          details: JSON.stringify({
            email: (target as any).email,
            fromValue,
            toValue,
            byTenant: callerTenantId,
          }),
        },
      });
      return u;
    });

    // P1-1 — capability REMOVED (true→false) is a tightening: revoke the
    // target's live tokens so the stale `canTriggerPanic:true` claim
    // can't keep firing /emergency/trigger for up to 30 days. Only act
    // on an actual transition (skip a no-op false→false flip — nothing
    // to revoke, and we'd needlessly churn the Redis marker).
    if (fromValue && !toValue) {
      await this.revokeUserTokens(id, 'canTriggerPanic removed');
    }

    return updated;
  }

  /**
   * ACC-03 follow-up (2026-08-03) — the missing WRITER for `User.mfaRequired`.
   *
   * `mfaRequired` shipped as a schema column with an "admin can force 2FA"
   * story and no reader; ACC-03 (2026-08-01) made `AuthService.login` enforce
   * it. But nothing has ever WRITTEN it, so the enforcement was unreachable —
   * and the moment anyone set it by hand (a script, Prisma Studio) the target
   * had no way to satisfy it, because /auth/mfa/enroll needs the very session
   * the policy withholds. This endpoint plus the login page's
   * `mfaEnrollmentRequired` step are the two halves that make the flag a
   * CONTROL instead of a lockout. Do not ship one without the other.
   *
   * Rules:
   *   - DISTRICT_ADMIN / SCHOOL_ADMIN / SUPER_ADMIN only (same as
   *     /:id/can-trigger-panic);
   *   - the caller must OUTRANK the target (`assertCallerCanAssignRole`).
   *     Forcing a login policy onto an account is a privilege action over
   *     that account, so it obeys the same strictly-below-my-own-rank table
   *     as granting a role. It also means no admin can force the policy onto
   *     a PEER or onto themselves — self-service 2FA is Settings → Security,
   *     which needs no privilege at all;
   *   - target must be in the caller's tenant (SUPER_ADMIN is cross-tenant,
   *     matching /:id/can-trigger-panic);
   *   - for a person who also has another location, turning it OFF is an
   *     organisation admin's to do (`assertNoOtherLocations`);
   *   - every flip writes an immutable AuditLog row with before/after.
   *
   * TURNING IT ON REVOKES the target's live sessions. That is deliberate: a
   * policy that only takes effect at their next natural login leaves a
   * possibly-compromised session running for up to 30 days (rememberMe), so
   * the tightening would not actually tighten anything. Turning it OFF is a
   * widening and is NOT revoked — same asymmetry as the role and panic-flag
   * endpoints above.
   */
  @Put(':id/mfa-required')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async setMfaRequired(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: { mfaRequired: boolean },
  ) {
    if (typeof body?.mfaRequired !== 'boolean') {
      throw new BadRequestException({
        code: 'USER_MFA_REQUIRED_INVALID',
        message: 'mfaRequired must be a boolean.',
      });
    }
    const callerTenantId = req.user.tenantId;
    const isSuper = req.user.role === AppRole.SUPER_ADMIN;

    // ten-ok: resolve-then-verify — target tenant asserted with 403 directly below; SUPER_ADMIN cross-tenant by design
    const target = await this.prisma.client.user.findUnique({
      where: { id },
      select: { id: true, email: true, role: true, tenantId: true, mfaRequired: true } as any,
    });
    if (!target) {
      throw new HttpException({ code: 'USER_NOT_FOUND', message: 'User not found' }, HttpStatus.NOT_FOUND);
    }
    if (!isSuper && (target as any).tenantId !== callerTenantId) {
      throw new ForbiddenException({ code: 'USER_NOT_IN_TENANT', message: 'Target user is not in your tenant.' });
    }
    await assertSupportReach(req.user, (target as any).tenantId); // SUPPORT ACCESS (2026-10-11)

    // Rank gate. Throws 403 naming both roles, which is the message the UI
    // surfaces — so an admin who tries it on a peer learns why in one read.
    assertCallerCanAssignRole(req.user.role, (target as any).role);

    const fromValue = !!(target as any).mfaRequired;
    const toValue = body.mfaRequired;
    // Turning it OFF weakens the account everywhere the person works.
    if (!toValue) await assertNoOtherLocations(this.prisma.client, req.user, id);

    const updated = await this.prisma.client.$transaction(async (tx: any) => {
      // ten-ok: write follows the resolve-then-verify above (403 on tenant mismatch); SUPER_ADMIN cross-tenant by design
      const u = await tx.user.update({
        where: { id },
        data: { mfaRequired: toValue } as any,
        select: { id: true, email: true, role: true, mfaRequired: true } as any,
      });
      await tx.auditLog.create({
        data: {
          tenantId: (target as any).tenantId || callerTenantId,
          userId: req.user.id,
          action: 'USER_MFA_REQUIRED_CHANGED',
          targetType: 'user',
          targetId: id,
          details: JSON.stringify({
            email: (target as any).email,
            fromValue,
            toValue,
            byRole: req.user.role,
            byTenant: callerTenantId,
          }),
        },
      });
      return u;
    });

    if (!fromValue && toValue) {
      await this.revokeUserTokens(id, 'mfaRequired enabled');
    }

    return updated;
  }

  /**
   * 2026-09-21 — ADMIN RESET OF ANOTHER USER'S SECOND FACTOR. The missing
   * lever, and a launch blocker.
   *
   * THE GAP. `mfaTotp*: null` had exactly ONE writer in the whole product:
   * `POST /auth/mfa/disable`, acting on the CALLER. So a privileged user who
   * lost their phone and had spent (or lost) their ten backup codes was locked
   * out permanently and support had nothing to offer — while MFA becomes
   * mandatory for privileged roles on `MFA_REQUIRED_ENFORCE_AFTER`. Passkeys
   * widened the hole rather than closing it: an account can now be
   * passkey-only, so "just use your authenticator app" is not even a fallback.
   *
   * WHAT IT DOES, and the reasoning behind each part:
   *
   *  - AUTHORITY IS NOT A NEW HIERARCHY. The target is resolved through
   *    `loadManageableTarget`, the same gate `PUT :id/disabled` uses, so "who
   *    may reset this person's 2FA" is by construction the same set as "who
   *    may cut this person off", less the rule below about another location.
   *    That gate already refuses a PEER or a SUPERIOR for every role —
   *    including one SUPER_ADMIN against another, because SUPER_ADMIN is
   *    absent from its own assignable list — so the rank rule needs no code
   *    here, only this note. SELF is refused with its own code: an admin
   *    resetting themselves wants Settings → Security,
   *    which needs no privilege and no second person.
   *
   *  - OUT OF SCOPE ANSWERS 404, NEVER 403. This is the one lifecycle route
   *    whose target id an attacker would GUESS rather than read off a list, so
   *    a 403 would turn it into an oracle that maps every tenant's admins.
   *    See `notFoundOnScopeMiss`.
   *
   *  - THE STEP-UP RUNS BEFORE THE SCOPE CHECK, DELIBERATELY. A password
   *    re-auth exists to stop a HIJACKED SESSION, so a caller who cannot
   *    produce the password must learn nothing at all — not even whether the
   *    id they guessed is in their tenant. Ordering it after the scope check
   *    would hand a session thief a free enumeration primitive. Self is
   *    checked first only because it leaks nothing (the actor knows their own
   *    id) and failing fast there is kinder.
   *
   *  - SOMEONE WITH ANOTHER LOCATION is an organisation admin's to reset, not
   *    a location admin's (`assertNoOtherLocations`): the factor protects the
   *    person's sign-in in every location they can use.
   *
   *  - A WRONG PASSWORD IS 403, NOT 401. `apps/web/src/lib/api-client.ts`
   *    treats any 401 on an authenticated request as "session expired" and
   *    signs the operator out — so answering 401 here would log an admin out
   *    for a typo, mid-recovery. Same reason `/auth/mfa/disable` answers 403.
   *
   *  - PASSKEYS GO TOO. The lost/compromised device is exactly what the
   *    operator is recovering from, and leaving a registered passkey behind
   *    would leave whoever holds that device still able to sign in — the
   *    opposite of the intent. So a reset clears BOTH factors in one
   *    transaction, and the response says how many passkeys that was.
   *
   *  - THE PASSWORD IS NOT TOUCHED, and neither is `mfaRequired`, the role, or
   *    the status. This endpoint removes a FACTOR; it does not hand anybody a
   *    way in. If policy requires a factor for that account, their next
   *    password sign-in lands in the existing forced-enrollment flow
   *    (`AuthService.login` → `mfaEnrollmentRequired`), which is the property
   *    that makes this a recovery path rather than a bypass.
   *
   *  - SESSIONS DIE WITH THE FACTOR. Both halves: the Redis invalid-before
   *    epoch for access tokens, and the durable Postgres refresh family. A
   *    reset that left a live session running would be useless against the
   *    case it is most needed for — someone else holding the device.
   *
   *  - REFUSALS ARE AUDITED TOO (`USER_MFA_RESET_DENIED`). A privileged user
   *    probing ids, or guessing at a colleague's account, leaves a trail
   *    rather than a silence.
   */
  @Post(':id/mfa/reset')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  async resetUserMfa(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: { password?: string; reason?: string },
  ) {
    const actorId: string = req?.user?.id;
    const actorTenantId: string = req?.user?.tenantId;
    const ip = clientIpFromRequest(req);

    const password = typeof body?.password === 'string' ? body.password : '';
    if (!password || password.length > 256) {
      throw new BadRequestException({
        code: 'USER_MFA_RESET_PASSWORD_REQUIRED',
        message: 'Your own password is required to reset someone else’s two-factor sign-in.',
      });
    }
    const reason = this.trimResetReason(body?.reason);

    // 1. SELF — refused, and it leaks nothing, so it goes first.
    if (id === actorId) {
      await this.auditMfaResetDenied(actorTenantId, actorId, id, 'self', reason, ip);
      throw new BadRequestException({
        code: 'USE_SELF_SERVICE',
        message:
          'Use Settings → Security to change your own two-factor sign-in. ' +
          'This action is for resetting someone else’s.',
      });
    }

    // 2. STEP-UP on the ACTOR, before anything that could disclose the target.
    // ten-ok: identity SELF-lookup — id IS the authenticated JWT principal; the step-up
    // can only ever read the caller's own credential, so no narrower scope exists
    const actor = await this.prisma.client.user.findUnique({
      where: { id: actorId },
      select: { id: true, passwordHash: true, firstName: true, lastName: true, email: true } as any,
    });
    if (!actor) {
      // The session names a user row that is gone. Not a password problem.
      throw new HttpException({ code: 'USER_NOT_FOUND', message: 'User not found' }, HttpStatus.NOT_FOUND);
    }
    if (accountHasNoOwnPassword((actor as any).passwordHash)) {
      // An SSO-provisioned admin has no password to re-auth with. Say so
      // rather than answering "wrong password" and stranding them: this is a
      // RECOVERY feature, and a dead end here is the failure it exists to fix.
      await this.auditMfaResetDenied(actorTenantId, actorId, id, 'actor_has_no_password', reason, ip);
      throw new HttpException(
        {
          code: 'PASSWORD_REQUIRED',
          message:
            'Your account signs in through your identity provider and has no password to confirm with. ' +
            'Ask an administrator who signs in with a password to run this reset.',
        },
        HttpStatus.CONFLICT,
      );
    }
    if (!(await verifyReauthPassword((actor as any).passwordHash, password))) {
      await this.auditMfaResetDenied(actorTenantId, actorId, id, 'bad_password', reason, ip);
      throw new ForbiddenException({
        code: 'USER_MFA_RESET_BAD_PASSWORD',
        message: 'Password is incorrect.',
      });
    }

    // 3. AUTHORITY — "may this actor disable this user", with the scope miss
    // answering 404 instead of 403, plus the other-location rule (see the
    // docblock for both).
    let target: { id: string; email: string; role: string; tenantId: string; status: string };
    try {
      target = await this.loadManageableTarget(req, id, { notFoundOnScopeMiss: true });
      await assertNoOtherLocations(this.prisma.client, req.user, target.id);
    } catch (e: any) {
      const status = typeof e?.getStatus === 'function' ? e.getStatus() : 0;
      await this.auditMfaResetDenied(
        actorTenantId,
        actorId,
        id,
        status === HttpStatus.NOT_FOUND
          ? 'not_found_or_out_of_scope'
          : e?.response?.code === USER_HAS_OTHER_LOCATIONS
            ? 'has_other_locations'
            : 'rank_or_scope',
        reason,
        ip,
      );
      throw e;
    }

    const tenantId = target.tenantId;

    // 4. THE EFFECT — one transaction. The snapshot is read INSIDE it so the
    // numbers the response and the audit row report are the ones the writes
    // actually acted on, not a pre-read that another request could have moved.
    const outcome = await this.prisma.client.$transaction(async (tx: any) => {
      const before = await tx.user.findFirst({
        where: { id, tenantId, deletedAt: null },
        select: {
          email: true, firstName: true, lastName: true,
          mfaTotpSecret: true, mfaTotpVerifiedAt: true,
        } as any,
      });
      if (!before) {
        throw new HttpException({ code: 'USER_NOT_FOUND', message: 'User not found' }, HttpStatus.NOT_FOUND);
      }

      // `hadTotp` mirrors what the Users list calls "Authenticator app", i.e.
      // a VERIFIED enrollment — so the response can never tell an admin we
      // removed an authenticator the list told them did not exist. A merely
      // PROVISIONAL secret is also destroyed and is recorded separately.
      const hadTotp = !!(before as any).mfaTotpVerifiedAt;
      const hadProvisionalTotp = !(before as any).mfaTotpVerifiedAt && !!(before as any).mfaTotpSecret;

      // Tenant-scoped write (defense-in-depth; the whole transaction rolls
      // back if the verified row moved between check and write).
      const cnt = await tx.user.updateMany({
        where: { id, tenantId },
        data: {
          mfaTotpSecret: null,
          mfaTotpVerifiedAt: null,
          mfaBackupCodes: null,
        } as any,
      });
      if (cnt.count !== 1) {
        throw new HttpException({ code: 'USER_NOT_FOUND', message: 'User not found' }, HttpStatus.NOT_FOUND);
      }

      // Passkeys carry no tenantId of their own — they hang off the user row,
      // whose tenant was verified above and re-verified by the updateMany.
      const removed = await tx.passkey.deleteMany({ where: { userId: id } });
      const passkeysRemoved = removed?.count ?? 0;

      // A code already in their mailbox stands in for the factors that are gone. Sign-ins that are
      // half done end by this transaction's audit row (`endedByFactorReset`).
      const now = new Date();
      await tx.mfaEmailCode.updateMany({
        where: { userId: id, usedAt: null, expiresAt: { gt: now } },
        data: { expiresAt: now },
      });

      await tx.auditLog.create({
        data: {
          tenantId,
          userId: actorId,
          action: 'USER_MFA_RESET',
          targetType: 'user',
          targetId: id,
          details: JSON.stringify({
            email: target.email,
            role: target.role,
            hadTotp,
            hadProvisionalTotp,
            passkeysRemoved,
            reason,
            byRole: req.user.role,
            byTenant: actorTenantId,
            ip,
          }),
        },
      });

      return {
        hadTotp,
        passkeysRemoved,
        email: (before as any).email as string,
        firstName: (before as any).firstName as string | null,
        lastName: (before as any).lastName as string | null,
      };
    });

    // 5. END THE SESSIONS. Both stores, both best-effort: the factor is
    // already gone and the DB row is authoritative, so an infrastructure blip
    // must not roll back a recovery the operator is standing there waiting on.
    // Neither failure is silent — that is the 2026-05-21 safeguard-theater
    // lesson, and a revocation that did not take is a real security event.
    await this.revokeUserTokens(id, 'two-factor reset by admin');
    try {
      await this.sessions.revokeAllForUser(id, 'admin-mfa-reset');
    } catch (e: any) {
      this.logger.warn(
        `Durable session revoke for user ${id} (two-factor reset) did not take: ${e?.message ?? e}. ` +
          `Access tokens are already invalidated; a refresh cookie may survive until its family ceiling.`,
      );
    }
    // 2026-11-14 — and every PANIC PHONE of theirs. A panic credential does not
    // expire and is evaluated against the live row, which a 2FA reset does not
    // change, so without this the reset — the admin's "this account's factors
    // may be in the wrong hands" — would leave a phone that can still send an
    // alert. Best-effort like the two above, never silent; each phone turned
    // off writes its own PANIC_DEVICE_REVOKED row.
    try {
      await this.panicDevices?.revokeAllForUser({ userId: id, tenantId, byUserId: actorId, reason: 'admin-mfa-reset', ip });
    } catch (e: any) {
      this.logger.warn(`Panic phone revoke for user ${id} (two-factor reset) did not take: ${e?.message ?? e}.`);
    }
    // 2026-12-25 — wrong codes were counted against the factors that are gone
    // now. Without this, someone whose codes were paused would set up two-step
    // sign-in again and still have their new codes refused.
    try {
      await this.mfaRateLimiter?.clear(id);
    } catch (e: any) {
      this.logger.warn(
        `The count of wrong sign-in codes for user ${id} (two-factor reset) was not cleared: ${e?.message ?? e}. ` +
          `If their codes were paused they stay paused until the 24 hours are over, or until another reset.`,
      );
    }

    // 6. Tell the account owner. Never awaited into the response path.
    this.notifyMfaReset({
      to: outcome.email,
      actorName: this.displayName(actor),
      hadTotp: outcome.hadTotp,
      passkeysRemoved: outcome.passkeysRemoved,
    });

    return {
      ok: true as const,
      hadTotp: outcome.hadTotp,
      passkeysRemoved: outcome.passkeysRemoved,
      sessionsRevoked: true as const,
    };
  }

  /** Operator-supplied note for the audit row. Trimmed, capped, never logged
   *  anywhere but the immutable AuditLog `details`. */
  private trimResetReason(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    const t = raw.trim();
    if (!t) return null;
    if (t.length > 200) {
      throw new BadRequestException({
        code: 'USER_MFA_RESET_REASON_TOO_LONG',
        message: 'Reason is too long (max 200 characters).',
      });
    }
    return t;
  }

  /**
   * A REFUSED reset is still a privileged attempt against another account, so
   * it gets a row. Attributed to the ACTOR's tenant because a refusal often
   * means we never established the target's — and inventing one would write
   * into another tenant's forensic trail.
   *
   * Best-effort, like every audit helper here: a failed audit write must never
   * turn a 403 into a 500 and tell the caller something different about the
   * outcome than what happened.
   */
  private async auditMfaResetDenied(
    tenantId: string,
    actorId: string,
    targetId: string,
    reasonClass: string,
    reason: string | null,
    ip: string | null,
  ): Promise<void> {
    try {
      await this.prisma.client.auditLog.create({
        data: {
          tenantId,
          userId: actorId,
          action: 'USER_MFA_RESET_DENIED',
          targetType: 'user',
          targetId,
          // `reasonClass` is ours; `reason` is the operator's free text. Never
          // the password, and never anything derived from it.
          details: JSON.stringify({ reasonClass, reason, ip }),
        },
      });
    } catch (e: any) {
      this.logger.warn(`USER_MFA_RESET_DENIED audit row failed (${reasonClass}): ${e?.message ?? e}`);
    }
  }

  /** "Dee Admin", else the email — whatever the target will recognize. */
  private displayName(user: any): string {
    const name = [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim();
    return name || String(user?.email ?? 'An administrator');
  }

  /**
   * FIRE AND FORGET. A mail failure must never fail the reset: the factor is
   * already gone, the sessions are already burned, and re-running the reset to
   * "retry the email" would be a worse outcome than a missing email. Gated on
   * `isConfigured()` so a deploy with no Resend key does not write a
   * guaranteed-FAILED email_logs row on every reset.
   */
  private notifyMfaReset(params: {
    to: string;
    actorName: string;
    hadTotp: boolean;
    passkeysRemoved: number;
  }): void {
    try {
      if (!this.email?.isConfigured?.()) return;
      void this.email
        .sendMfaReset({
          to: params.to,
          actorName: params.actorName,
          hadTotp: params.hadTotp,
          passkeysRemoved: params.passkeysRemoved,
        })
        .catch((e: any) => {
          this.logger.warn(`Two-factor reset notice to ${params.to} failed: ${e?.message ?? e}`);
        });
    } catch (e: any) {
      // A SYNCHRONOUS throw (a stale test double, a missing provider) is
      // absorbed here for the same reason.
      this.logger.warn(`Two-factor reset notice could not be queued: ${e?.message ?? e}`);
    }
  }

  /**
   * 2026-08-03 — "our admin can't fire an employee", the reversible half.
   *
   * Delete is destructive and irreversible from the UI; DISABLE is the control
   * an operator actually reaches for when someone leaves, goes on leave, or is
   * under investigation. It was missing entirely: `User.status` gates login
   * (`AuthService.validateUser` refuses anything that is not `ACTIVE`) but
   * nothing outside the invite flow had ever written it.
   *
   * DISABLING IS A REAL CUT-OFF, not a display flag. Blocking login alone
   * would leave an already-issued JWT working for up to 30 days (the
   * rememberMe ceiling), so turning it on ALSO burns every live session via
   * the durable revocation list. Re-enabling is a widening and is not
   * revoked — same asymmetry as the role / panic / mfa endpoints.
   *
   * Only the ACTIVE ⇄ DISABLED pair is allowed. An `INVITED` row is refused in
   * both directions on purpose: "enabling" one would flip it to ACTIVE while
   * it still carries the random placeholder password from invite creation,
   * turning a lifecycle button into an account in an unknown credential state.
   * Those users are cancelled by deleting them or letting the invite lapse.
   */
  @Put(':id/disabled')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async setDisabled(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: { disabled: boolean },
  ) {
    if (typeof body?.disabled !== 'boolean') {
      throw new BadRequestException({ code: 'USER_DISABLED_INVALID', message: 'disabled must be a boolean.' });
    }
    // Self is refused: an admin disabling themselves is always a mistake, and
    // it can strand a single-admin tenant with nobody able to re-enable them.
    const target = await this.loadManageableTarget(req, id);

    const fromStatus = target.status || 'ACTIVE';
    const toStatus = body.disabled ? 'DISABLED' : 'ACTIVE';
    if (fromStatus !== 'ACTIVE' && fromStatus !== 'DISABLED') {
      throw new BadRequestException({
        code: 'USER_STATUS_NOT_TOGGLEABLE',
        message: `This account is ${fromStatus.toLowerCase()} and cannot be enabled or disabled. Remove them instead.`,
      });
    }
    const tenantId = target.tenantId;

    const updated = await this.prisma.client.$transaction(async (tx: any) => {
      // Tenant-scoped write (defense-in-depth; the audit row rolls back if the
      // verified row moved between check and write).
      const cnt = await tx.user.updateMany({
        where: { id, tenantId },
        data: { status: toStatus } as any,
      });
      if (cnt.count !== 1) {
        throw new HttpException({ code: 'USER_NOT_FOUND', message: 'User not found' }, HttpStatus.NOT_FOUND);
      }
      await tx.auditLog.create({
        data: {
          tenantId,
          userId: req.user.id,
          action: body.disabled ? 'USER_DISABLED' : 'USER_ENABLED',
          targetType: 'user',
          targetId: id,
          details: JSON.stringify({
            email: target.email,
            role: target.role,
            fromStatus,
            toStatus,
            byRole: req.user.role,
            byTenant: req.user.tenantId,
          }),
        },
      });
      return { id, email: target.email, role: target.role, status: toStatus };
    });

    // TIGHTENING → revoke. Without this, `status` would only be consulted at
    // the next login and an existing token would keep working for up to 30
    // days — i.e. the "fire this person" button would not fire anyone.
    if (body.disabled) {
      await this.revokeUserTokens(id, 'account disabled');
    }

    return updated;
  }

  /**
   * 2026-08-03 — opened to DISTRICT_ADMIN / SCHOOL_ADMIN. Same subtree + rank
   * gate as demote/disable (`loadManageableTarget`): own tenant, or a child
   * school for a DISTRICT_ADMIN, and strictly below the caller's own rank.
   */
  @Delete(':id')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async remove(@Request() req: any, @Param('id') id: string) {
    // CYCLE-4 auth-BUG-013: error responses were returning 200 with
    // `{ error: '...' }` bodies, which let callers' status-code-only
    // checks swallow the failure. Standardize on HttpException so the
    // HTTP status matches the outcome.
    // Prevent self-deletion (kept ahead of the shared gate so the long-standing
    // USER_CANNOT_DELETE_SELF code keeps its exact meaning for API clients).
    if (id === req.user.id) {
      throw new HttpException({ code: 'USER_CANNOT_DELETE_SELF', message: 'Cannot delete your own account' }, HttpStatus.BAD_REQUEST);
    }

    const user = await this.loadManageableTarget(req, id);
    // The deleted user's OWN tenant owns the write + the audit row.
    const tenantId = user.tenantId;

    // Soft-delete + audit atomically. A hard delete 500'd on any user with
    // history (3 required User relations default to FK Restrict, and the
    // audit_logs userId relation can't SetNull because audit_logs has an
    // immutability trigger). Soft-delete retains the row so every FK reference
    // and the audit trail stay intact; we anonymize the email to free the
    // @unique slot for re-invite and stamp deletedAt so the list + login
    // exclude it. (Wave 2 — full-company audit P1.)
    await this.prisma.client.$transaction(async (tx: any) => {
      await tx.auditLog.create({
        data: {
          tenantId,
          userId: req.user.id,
          action: 'USER_DELETED',
          targetType: 'user',
          targetId: id,
          details: JSON.stringify({ email: user.email, role: user.role }),
        },
      });
      // Tenant-scoped soft-delete (defense-in-depth; the audit row above
      // rolls back if the verified row vanished between check and write).
      if (!(await retireAccount(tx, { id, tenantId }))) {
        throw new HttpException({ code: 'USER_NOT_FOUND', message: 'User not found' }, HttpStatus.NOT_FOUND);
      }
    });
    // Burn the deleted user's live sessions immediately. Best-effort: the row
    // is already soft-deleted and the email freed, so they cannot re-login even
    // if this Redis call can't run.
    try {
      await this.redis.markUserTokensInvalid(id);
    } catch (e) {
      this.logger.warn(
        `markUserTokensInvalid failed for deleted user ${id}: ${e instanceof Error ? e.message : e}`,
      );
    }
    return { deleted: true };
  }
}
