import { Injectable, Logger, BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import * as argon2 from 'argon2';
import { randomBytes, createHash } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService } from '../auth/auth.service';
import { RedisService } from '../realtime/redis.service';
import { assertCallerCanAssignRole } from '../auth/role-assignment';
import { isSsoProvisionedNoPassword } from '../auth/sso-provisioned-account';
import { LoginAttemptLimiter } from '../auth/login-attempt-limiter';
import { assertStillUnclaimed } from '../customers/claimed-organisation.policy';
import { STARTER_EMAIL_DOMAIN } from '../customers/customer-console.policy';
import { EmailService } from '../email/email.service';
import { SampleDataService } from '../sample-data/sample-data.service';
import { StarterBoardService } from './starter-board.service';
import { AppRole } from '@cms/database';
import { EULA_VERSION, isReservedTenantSlug, isVertical, slugFromName } from '@cms/api-types';
import { slugForNewTenant } from '../tenants/tenant-slug';
import { cardBillingReady, newTrialEndsAt, TRIAL_SCREENS } from '../billing/trial-policy';
import { assertSupportReach } from '../support-access/support-access.context';
import { emailOwnershipProofRequired } from '../auth/setup-email-verification';
import { isValidEmail } from '../common/is-valid-email';
import { assertSignupOpen } from './signup-switch';
import { assertInviteWithinLimits, assertPersonWithinInviteLimit } from './invite-limits';
import { isLapsedElsewhere, retireLapsedInvitation } from './lapsed-invitation';
import { assertNoOtherLocations } from '../users/manageable-target';
import { expireResetLinks } from '../auth/password-reset-links';

export const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;     // 1 hour
export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;    // 7 days
/** The most pending invitations one People page load lists. */
export const PENDING_INVITES_MAX = 100;
/** How many of them (newest first) may ask the mail provider for their delivery state in one load. */
export const PENDING_INVITES_REFRESH_MAX = 5;

const ALLOWED_INVITE_ROLES: string[] = [
  AppRole.DISTRICT_ADMIN,
  AppRole.SCHOOL_ADMIN,
  AppRole.CONTRIBUTOR,
  AppRole.RESTRICTED_VIEWER,
];

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function generateToken(): string {
  return randomBytes(32).toString('base64url');
}

function validatePassword(password: string): void {
  if (!password || password.length < 8) {
    throw new BadRequestException('Password must be at least 8 characters.');
  }
  if (password.length > 200) {
    throw new BadRequestException('Password is too long.');
  }
}

/**
 * ACC-09 (2026-08-03) — CROSS-TENANT ACCOUNT HIJACK, both halves.
 *
 * THE BUG. `createInvite` and `createUserDirect` both look an existing user up
 * by GLOBAL email (`User.email` is `@unique` across the whole platform) and
 * both only refused when that row was already `ACTIVE`. So a row in
 * `INVITED`/`PENDING` state belonging to a DIFFERENT tenant fell through to
 * the "re-use the placeholder" branch:
 *
 *   • `createUserDirect` then wrote `tenantId: <caller's tenant>` onto that
 *     row AND set a password the caller chose — the victim's account was now
 *     inside the attacker's tenant with attacker-known credentials.
 *   • `createInvite` bound a fresh invite token to the foreign user; whoever
 *     held that token could `acceptInvite` and set the password on someone
 *     else's account.
 *
 * Self-signup mints a DISTRICT_ADMIN + tenant with no email verification, so
 * the attacking account costs nothing. That made every pending invitee in the
 * product one request away from takeover.
 *
 * THE RULE, fail-closed: an existing row may only be re-used as a placeholder
 * when it (a) is not ACTIVE, (b) is not soft-deleted, (c) ALREADY belongs to
 * the target tenant, and (d) does not outrank (or match) the caller — taking
 * over a pending account is an act ON that account, so it obeys the same
 * strictly-below-my-own-rank table as granting a role. Every refusal returns
 * the SAME "already exists" conflict, so this is not an oracle for "does
 * <email> have a pending invite in some other tenant."
 *
 * @param existing the row found by global email, or null
 * @param tenantId the tenant the caller is trying to create/invite into
 * @param callerRole the acting admin's role (rank gate)
 */
export function assertExistingUserIsReusable(
  existing: { status?: string | null; tenantId?: string | null; deletedAt?: Date | null; role?: string | null } | null,
  tenantId: string,
  callerRole: string,
): void {
  if (!existing) return;
  const conflict = new ConflictException('A user with that email already exists.');
  if (existing.status === 'ACTIVE') throw conflict;
  // A soft-deleted row has an anonymized email so it should never match here;
  // refuse anyway rather than resurrect a deleted account through a side door.
  if (existing.deletedAt) throw conflict;
  // THE HIJACK GUARD. Never re-tenant an existing user, whatever their status.
  if (existing.tenantId !== tenantId) throw conflict;
  // Same-tenant, but the pending row may still outrank the caller (a
  // SCHOOL_ADMIN must not be able to seize a pending DISTRICT_ADMIN account by
  // "re-creating" it with a password they chose).
  if (existing.role) assertCallerCanAssignRole(callerRole, existing.role);
}

const invitationInvalid = () => new BadRequestException('This invitation is no longer valid.');

/** A new customer's owner link is a `UserInvite` too, but only its own page (`/claim-account`) takes it. */
const isOwnerLink = (invite: { email: string }) => invite.email.toLowerCase().endsWith(`@${STARTER_EMAIL_DOMAIN}`);

@Injectable()
export class OnboardingService {
  private readonly logger = new Logger(OnboardingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly authService: AuthService,
    private readonly emailService: EmailService,
    private readonly sampleData: SampleDataService,
    // VERT-001 — the new tenant's FIRST BOARD. See starter-board.service.ts.
    private readonly starterBoard: StarterBoardService,
    // ACC-02 — password reset must END every live session for that account.
    // RealtimeModule is @Global, so this resolves without an extra import.
    private readonly redis: RedisService,
  ) {}

  /**
   * ACC-02 (2026-08-01) — burn every live session for a user after their
   * credentials change.
   *
   * THE HOLE: `completePasswordReset` rotated `passwordHash` and nothing else.
   * An attacker holding a stolen JWT (up to 30 days on a rememberMe token)
   * kept full access AFTER the victim did the one thing every security page
   * tells them to do. "Reset your password" was not a containment action.
   *
   * Stamps the per-user invalid-before epoch that JwtAuthGuard already
   * enforces (`iat < epoch → 401`) — the exact mechanism the role-downgrade
   * path uses, reused rather than reinvented.
   *
   * Best-effort on the Redis write itself: the password is already rotated and
   * committed, so throwing here would fail a request whose primary effect
   * succeeded. A failure is logged at ERROR (not swallowed silently) because a
   * reset that did not revoke is a security-relevant event an operator must
   * see. `markUserTokensInvalid` mirrors to Postgres BEFORE touching Redis, so
   * the revocation survives a Redis outage even on this path.
   */
  private async revokeSessionsAfterCredentialChange(
    userId: string,
    reason: string,
  ): Promise<boolean> {
    try {
      await this.redis.markUserTokensInvalid(userId);
      return true;
    } catch (e: any) {
      this.logger.error(
        `Session revocation FAILED after ${reason} for user ${userId}: ${e?.message ?? e}. ` +
          `The password is changed but pre-existing tokens may remain valid until they expire.`,
      );
      return false;
    }
  }

  /**
   * District self-signup: creates a Tenant + first DISTRICT_ADMIN User, then auto-logs them in.
   */
  async signup(input: {
    districtName: string;
    slug?: string;
    adminEmail: string;
    password: string;
    vertical?: string;
    // 2026-05-25 — auth-Phase-1: collect identity at signup so the
    // first admin has a real profile (first name shown on dashboard
    // greeting, last name on user-list rows) and so the 2FA setup
    // path later has a phone to fall back on for SMS recovery codes.
    // All three are optional — legacy callers + the "just paste an
    // email and go" path still work.
    firstName?: string;
    lastName?: string;
    phone?: string;
    address?: string;
    latitude?: number;
    longitude?: number;
    locale?: string;
  }) {
    // The server-side sign-up switch (signup-switch.ts). The route's guard already refused; this
    // is the same check for any other caller of this method.
    assertSignupOpen();
    const districtName = (input.districtName || '').trim();
    const typedSlug = (input.slug || '').trim();
    const rawSlug = typedSlug ? slugFromName(typedSlug) : slugForNewTenant(districtName);
    const email = (input.adminEmail || '').trim().toLowerCase();
    const firstName = (input.firstName || '').trim().slice(0, 80) || null;
    const lastName = (input.lastName || '').trim().slice(0, 80) || null;
    const address = (input.address || '').trim().slice(0, 500) || null;
    // 2026-05-25 — lat/lng come from the client-side autocomplete
    // pick. Bounds-checked against world ranges so a broken payload
    // can't write garbage coords. Only stored when BOTH are present
    // (a single coord without its pair is meaningless).
    const lat =
      typeof input.latitude === 'number' && input.latitude >= -90 && input.latitude <= 90
        ? input.latitude
        : null;
    const lon =
      typeof input.longitude === 'number' && input.longitude >= -180 && input.longitude <= 180
        ? input.longitude
        : null;
    const coordsValid = lat !== null && lon !== null;
    // Strip all non-digit chars except a leading +. Normalize at the
    // edge so downstream code never has to parse "(213) 555-1234" vs
    // "+1-213-555-1234". Empty after normalization → null.
    const phoneRaw = (input.phone || '').trim();
    const phoneNormalized = phoneRaw
      ? (phoneRaw.startsWith('+') ? '+' : '') + phoneRaw.replace(/\D/g, '')
      : '';
    const phone = phoneNormalized.length >= 5 ? phoneNormalized.slice(0, 32) : null;

    if (!districtName) throw new BadRequestException('Organization name is required.');
    if (!rawSlug) throw new BadRequestException('Slug is required.');
    if (!isValidEmail(email)) throw new BadRequestException('A valid admin email is required.');
    validatePassword(input.password);

    // VenueOS multi-vertical signup. Default K12 preserves the original
    // pilot behavior; new signups pass a vertical explicitly via the
    // picker. Validated against the canonical VERTICALS list
    // (packages/api-types/src/verticals.ts) — the single source of
    // truth, so adding a vertical there is the only change required.
    const requestedVertical = (input.vertical || 'K12').toUpperCase();
    if (!isVertical(requestedVertical)) {
      throw new BadRequestException('Invalid vertical.');
    }

    const [existingTenant, existingUser] = await Promise.all([
      this.prisma.client.tenant.findUnique({ where: { slug: rawSlug } }),
      this.prisma.client.user.findUnique({ where: { email } }),
    ]);
    // A reserved word (a route the web origin already serves) is unavailable in
    // exactly the way a taken slug is — same status, same message.
    if (existingTenant || isReservedTenantSlug(rawSlug)) throw new ConflictException('That slug is already taken.');
    if (existingUser) throw new ConflictException('An account with that email already exists.');

    const passwordHash = await this.authService.hashPassword(input.password);
    const emailVerificationPending = emailOwnershipProofRequired(this.emailService);

    const { tenant, user } = await this.prisma.client.$transaction(async (tx) => {
      const tenant = await tx.tenant.create({
        data: {
          name: districtName,
          slug: rawSlug,
          vertical: requestedVertical,
          address,
          ...(coordsValid ? { latitude: lat, longitude: lon } : {}),
        } as any,
      });
      const user = await tx.user.create({
        data: {
          tenantId: tenant.id,
          email,
          passwordHash,
          role: AppRole.DISTRICT_ADMIN,
          status: 'ACTIVE',
          firstName,
          lastName,
          phone,
          // 2026-10-11 (launch security re-audit): self-signup stays open, but
          // the typed address must be PROVEN before this admin can do anything
          // but verify it (JwtAuthGuard + auth/verify-email.controller.ts).
          // Only when this deploy can deliver mail to arbitrary recipients —
          // the SETUP_EMAIL_VERIFICATION rule — or nobody could ever finish.
          emailVerificationPending,
        } as any,
      });
      // 2026-10-11 — SELF-SERVE TRIAL (billing/trial-policy.ts). When card
      // billing is live on this deploy, a new organisation starts a real
      // 14-day / 3-screen trial: a License row with a clock, so the dashboard
      // can say "12 days left · Add payment" and a card added later keeps the
      // remaining days. When billing is NOT live nobody could pay, so signup
      // stays exactly what it was (no License → the no-card pilot default).
      if (cardBillingReady()) {
        const trialEndsAt = newTrialEndsAt(new Date());
        const license = await tx.license.create({
          data: {
            tenantId: tenant.id,
            tier: 'FREE_TRIAL',
            billingMode: 'CARD',
            status: 'ACTIVE',
            seatLimit: TRIAL_SCREENS,
            monthlyPriceCents: 0,
            trialEndsAt,
            noticeLocale: input.locale && ['en', 'es', 'zh'].includes(input.locale) ? input.locale : 'en',
          },
        });
        await tx.auditLog.create({
          data: {
            tenantId: tenant.id,
            userId: user.id,
            action: 'BILLING_TRIAL_STARTED',
            targetType: 'License',
            targetId: license.id,
            details: JSON.stringify({ trialEndsAt: trialEndsAt.toISOString(), seatLimit: TRIAL_SCREENS }),
          },
        });
      }
      await tx.auditLog.create({
        data: {
          tenantId: tenant.id,
          userId: user.id,
          action: 'TENANT_SIGNUP',
          targetType: 'Tenant',
          targetId: tenant.id,
          // Audit-log redaction: never persist the phone in plaintext
          // in the audit details (it's PII; the value lives on User.phone
          // exactly once). Email + slug are already in the row and safe
          // to repeat for forensics.
          details: JSON.stringify({
            email,
            slug: rawSlug,
            hasPhone: !!phone,
            hasFirstName: !!firstName,
            hasLastName: !!lastName,
          }),
        },
      });
      return { tenant, user };
    });

    // email-fix #2 (2026-07-03): sendWelcome runs AFTER the Tenant +
    // DISTRICT_ADMIN User are already committed above. A throw here
    // (unset RESEND_API_KEY in prod, or a flaky Resend call) used to 500
    // this whole request even though the account was already created —
    // the applicant would be stranded (a retry hits "account already
    // exists"). Guard it: on failure, log a warning and continue — the
    // email_logs FAILED row from EmailService's own #enqueue is the
    // durable record, and signup must succeed regardless of mail delivery.
    try {
      await this.emailService.sendWelcome({ to: user.email, districtName: tenant.name, tenantSlug: tenant.slug });
    } catch (e: any) {
      this.logger.warn(
        `signup(${tenant.id}): sendWelcome failed, continuing signup anyway: ${e?.message ?? e}`,
      );
    }

    // Auto-seed vertical-appropriate sample data so new tenants land on
    // a populated dashboard rather than a blank slate. Non-blocking:
    // failures are swallowed inside seedForNewTenant — signup always
    // completes. Idempotent: SampleDataService checks for existing
    // connections before inserting, so a retry is always safe.
    void this.sampleData.seedForNewTenant(tenant.id, user.id, requestedVertical);

    // VERT-001 (audit §20) — and auto-seed the tenant's FIRST REAL BOARD: one
    // vertical-appropriate template cloned from the flagship preset for their
    // industry, plus "My first playlist" holding it. UNSCHEDULED, so nothing
    // plays on a real screen until they publish it. Same fire-and-forget,
    // error-swallowing contract as the sample-data seed above (the service
    // catches everything internally) and idempotent on re-run, so signup can
    // never fail because of it. Deliberately a SEPARATE call from the
    // sample-data seed: a POS/streaming seeding failure must not cost the
    // operator their first board, and vice versa.
    void this.starterBoard.seedForNewTenant(tenant.id, user.id, requestedVertical, tenant.name);

    // SEC-008 — `skipPolicyGate`: signup mints the FIRST session at the
    // instant this DISTRICT_ADMIN comes into existence, and the signup screen
    // has no enrollment UI to hand an MFA challenge envelope to. The session
    // is minted without `rememberMe`, so it dies in 1 hour, and this account's
    // NEXT login goes through the policy gate like every other admin's.
    // See AuthService.LoginOptions for the full reasoning.
    return this.authService.login(user, undefined, { skipPolicyGate: true });
  }

  /**
   * Create a password-reset token. Always returns `{ ok: true }` even if the email
   * is unknown — we do not leak account existence. ALSO returns
   * `emailConfigured: false` when outbound mail isn't wired (2026-05-23
   * launch audit P0 — previously the UI said "check your inbox" even
   * when no email was ever sent, locking users out). The flag is
   * deployment-level info, not per-account, so it's safe to return
   * unconditionally without enabling email enumeration.
   */
  async requestPasswordReset(email: string): Promise<{ ok: true; emailConfigured: boolean }> {
    const emailConfigured = this.emailService.isConfigured();
    const normalized = (email || '').trim().toLowerCase();
    if (!isValidEmail(normalized)) {
      return { ok: true, emailConfigured }; // silently ignore to avoid enumeration
    }

    const user = await this.prisma.client.user.findUnique({ where: { email: normalized } });
    // SAME ANSWER, SAME MOMENT (2026-12-25), account or not: everything an account adds, the link
    // and the mail, starts once the answer is out.
    if (user) setImmediate(() => void this.mailResetLink(user));
    return { ok: true, emailConfigured };
  }

  /** The part of a reset request nobody waits for. It never throws: a failure is on the log. */
  private async mailResetLink(user: { id: string; email: string; passwordHash: string }): Promise<void> {
    // CLV-03 (2026-09-02) — an account provisioned by an external roster feed
    // has NO password and must never acquire one here. The Clever sync writes
    // a placeholder `passwordHash` and its comment claims that "blocks password
    // login" — true for the login path (argon2 rejects a non-PHC string), false
    // for THIS one, which would happily mint a reset link and let the holder of
    // that mailbox SET a password. That turns a roster feed into a standing
    // credential: a rogue or compromised connected district can provision a
    // DISTRICT_ADMIN at an address it controls and then simply reset it.
    if (isSsoProvisionedNoPassword(user.passwordHash)) {
      this.logger.warn(
        `requestPasswordReset(${user.id}): refused — SSO-provisioned account has no password to reset.`,
      );
      return;
    }

    // email-fix #5 (2026-07-03): the token row is durable before the send, and
    // email_logs FAILED (written by EmailService's own #enqueue) is the record
    // of a failed one.
    try {
      const token = generateToken();
      await this.prisma.client.passwordResetToken.create({
        data: { userId: user.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + PASSWORD_RESET_TTL_MS) },
      });
      await this.emailService.sendPasswordReset({ to: user.email, resetToken: token });
    } catch (e: any) {
      this.logger.warn(`requestPasswordReset(${user.id}): no reset link went out: ${e?.message ?? e}`);
    }
  }

  async completePasswordReset(input: { token: string; newPassword: string }) {
    validatePassword(input.newPassword);
    if (!input.token) throw new BadRequestException('Reset token is required.');

    const tokenHash = hashToken(input.token);
    const record = await this.prisma.client.passwordResetToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });
    if (!record) throw new BadRequestException('Invalid or expired reset link.');
    if (record.usedAt) throw new BadRequestException('This reset link has already been used.');
    if (record.expiresAt.getTime() < Date.now()) {
      throw new BadRequestException('This reset link has expired.');
    }
    // An account with no password of its own (provisioned by an identity
    // provider or a roster feed) never acquires one through this path, even
    // with a token minted before that rule existed — the same rule
    // `requestPasswordReset` applies when it refuses to mint one.
    if (isSsoProvisionedNoPassword(record.user?.passwordHash)) {
      throw new BadRequestException('Invalid or expired reset link.');
    }

    const passwordHash = await this.authService.hashPassword(input.newPassword);

    await this.prisma.client.$transaction(async (tx) => {
      const now = new Date();
      // A reset token is spent exactly once: the conditional update succeeds
      // for one caller only, so two concurrent submissions of the same link
      // cannot both set a password. The expiry is asked once more here: the
      // account may have changed since it was read (`expireResetLinks`).
      const spent = await tx.passwordResetToken.updateMany({
        where: { id: record.id, usedAt: null, expiresAt: { gt: now } },
        data: { usedAt: now },
      });
      if (spent.count !== 1) {
        throw new BadRequestException('This reset link has already been used or has expired.');
      }
      // ten-ok: unauthenticated password reset — there IS no caller tenant. `record.userId`
      // comes from a single-use reset token matched by its SHA hash, already checked for
      // used/expired above; the token row IS the proof of which account may be written.
      await tx.user.update({ where: { id: record.userId }, data: { passwordHash } });
      // Every other outstanding reset link for this account stops working
      // once the password has been reset.
      await tx.passwordResetToken.updateMany({
        where: { userId: record.userId, usedAt: null },
        data: { usedAt: now },
      });
      await tx.auditLog.create({
        data: {
          tenantId: record.user.tenantId,
          userId: record.userId,
          action: 'PASSWORD_RESET_COMPLETED',
          targetType: 'User',
          targetId: record.userId,
        },
      });
    });

    // ACC-02 — the reset is only containment if it also ends the attacker's
    // session. Runs AFTER the transaction commits so we never revoke sessions
    // for a password change that then rolled back.
    const sessionsRevoked = await this.revokeSessionsAfterCredentialChange(
      record.userId,
      'password reset',
    );

    // The sign-in lockout's own message offers the reset as the way out, so a
    // completed reset ends that address's lock, backoff and failure count.
    // Same key function and Redis as AuthController's limiter; best-effort
    // (a Redis failure is logged there and the lock lapses on its own).
    await new LoginAttemptLimiter(() => (this.redis as any)?.publisher ?? null).clearAfterPasswordReset(
      record.user.email,
    );

    return { ok: true, sessionsRevoked };
  }

  /**
   * Invite a new user by email. Admin enters email + role → a placeholder user (INVITED)
   * is created and a tokenized link is emailed. The recipient completes the signup via
   * `/accept-invite/[token]`.
   */
  async createInvite(input: {
    inviterId: string;
    tenantId: string;
    email: string;
    role: string;
    // 2026-05-11 — capture display name at invite time so the new
    // user's dashboard greeting reads correctly from their first
    // login, instead of guessing from the email prefix.
    firstName?: string;
    lastName?: string;
  }, opts: {
    /**
     * The owner console only (CustomerBusinessService.invite), after it established that the
     * customer has nobody yet who could approve support access; asked again inside the write. A
     * second argument on purpose: nothing in a request body can reach it. It lifts the
     * support-access check and nothing else, and it is written on the audit row.
     */
    provisioning?: { organisationId: string };
  } = {}) {
    const email = (input.email || '').trim().toLowerCase();
    const role = input.role;
    if (!isValidEmail(email)) throw new BadRequestException('A valid email is required.');
    if (!ALLOWED_INVITE_ROLES.includes(role)) {
      throw new BadRequestException(`Role must be one of: ${ALLOWED_INVITE_ROLES.join(', ')}`);
    }
    // Name validation — same 80-char cap as PUT /users/me + nullable.
    const trimName = (v: unknown): string | null => {
      if (typeof v !== 'string') return null;
      const t = v.trim();
      if (!t) return null;
      if (t.length > 80) throw new BadRequestException('Name too long (max 80 characters)');
      return t;
    };
    const firstName = trimName(input.firstName);
    const lastName = trimName(input.lastName);

    // ten-ok: identity self-lookup — `input.inviterId` is the AUTHENTICATED caller's own
    // user id (the controller passes req.user.id), read here to enforce the role-rank and
    // cross-tenant guards below. A SUPER_ADMIN inviter legitimately sits outside
    // `input.tenantId`, so scoping this read by that tenant would break the guard.
    const inviter = await this.prisma.client.user.findUnique({ where: { id: input.inviterId } });
    if (!inviter) throw new NotFoundException('Inviter not found.');

    // auth audit — a caller may only invite a role strictly below their
    // own rank. ALLOWED_INVITE_ROLES above is a coarse is-this-a-real-
    // role gate; THIS is the privilege-escalation guard (a SCHOOL_ADMIN
    // must not be able to invite a DISTRICT_ADMIN).
    assertCallerCanAssignRole(inviter.role, role);

    const tenant = await this.prisma.client.tenant.findUnique({ where: { id: input.tenantId } });
    if (!tenant) throw new NotFoundException('Tenant not found.');

    // Audit fix #7: cross-tenant invite injection guard. Without this, a
    // DISTRICT_ADMIN from Tenant A could invite a user into Tenant B by
    // crafting the request body. SUPER_ADMIN is allowed cross-tenant by
    // design; DISTRICT_ADMIN may invite into their own district OR a child
    // school of their district; everyone else is locked to their own
    // tenant.
    if (!opts.provisioning) await assertSupportReach(inviter, input.tenantId); // SUPPORT ACCESS (2026-10-11)
    if (inviter.role !== 'SUPER_ADMIN' && inviter.tenantId !== input.tenantId) {
      // Allow DISTRICT_ADMIN to invite into a child school of their district.
      if (inviter.role === 'DISTRICT_ADMIN') {
        const targetTenant = tenant.parentId === inviter.tenantId ? tenant : null;
        if (!targetTenant) {
          throw new BadRequestException("You can only invite users into tenants in your district.");
        }
      } else {
        throw new BadRequestException("You can only invite users into your own tenant.");
      }
    }

    const held = await this.prisma.client.user.findUnique({ where: { email } });
    // An invitation that ran out in another organisation no longer holds the
    // address: that row is retired below, and this one starts from nothing.
    const lapsed = (await isLapsedElsewhere(this.prisma.client, held, input.tenantId)) ? held : null;
    const existing = lapsed ? null : held;
    // ACC-09 (2026-08-03) — an existing row may only ever be RE-USED as this
    // invite's placeholder when it already belongs to THIS tenant. See
    // `assertExistingUserIsReusable` for the hijack this closes: without the
    // tenant check, an admin in tenant A could bind a fresh invite token to a
    // PENDING user who lives in tenant B, then accept it themselves and own
    // that person's account.
    assertExistingUserIsReusable(existing, input.tenantId, inviter.role);
    // Someone still waiting who was already given another location: a new link
    // signs in to both, so it is an organisation admin's to send.
    if (existing) {
      await assertNoOtherLocations(this.prisma.client, { role: inviter.role, tenantId: input.tenantId }, existing.id);
    }
    // Last, so a caller who may not invite this person never learns about a
    // limit; and before the link is made, so a refusal leaves the one they
    // already have working.
    await assertInviteWithinLimits(this.prisma.client, { tenantId: input.tenantId, email });

    const token = generateToken();
    const tokenHash = hashToken(token);
    const expiresAt = new Date(Date.now() + INVITE_TTL_MS);

    // Placeholder password hash — the recipient sets the real one at accept time.
    const placeholderHash = await this.authService.hashPassword(generateToken());

    const invite = await this.prisma.client.$transaction(async (tx) => {
      if (opts.provisioning) await assertStillUnclaimed(tx, opts.provisioning.organisationId);
      if (lapsed) await retireLapsedInvitation(tx, lapsed);
      let placeholderUser = existing;
      if (!placeholderUser) {
        placeholderUser = await tx.user.create({
          data: {
            tenantId: input.tenantId,
            email,
            passwordHash: placeholderHash,
            role,
            status: 'INVITED',
            firstName,
            lastName,
          } as any,
        });
      } else {
        const patch: { role?: string; firstName?: string; lastName?: string } = {};
        // Someone still waiting is given the role of the NEWEST invitation:
        // it is the one the mail, the accept page and the audit row name.
        // Both ranks were checked above, the old role's and the new one's.
        if (placeholderUser.status === 'INVITED') patch.role = role;
        // Names given this time are kept; one left out never erases another.
        if (firstName != null) patch.firstName = firstName;
        if (lastName != null) patch.lastName = lastName;
        if (Object.keys(patch).length > 0) {
          // Only while the account is what it was when it was checked. If the
          // person accepted a moment ago, their account stays as it is and
          // the answer is the usual one for an address in use.
          const written = await tx.user.updateMany({
            where: {
              id: placeholderUser.id, tenantId: input.tenantId,
              status: placeholderUser.status, role: placeholderUser.role, deletedAt: null,
            },
            data: patch,
          });
          if (written.count !== 1) throw new ConflictException('A user with that email already exists.');
        }
        await assertPersonWithinInviteLimit(tx, { tenantId: input.tenantId, userId: placeholderUser.id });
      }
      // 2026-11-18 - SEND AGAIN. `user_invites.user_id` is unique, so a second
      // invitation for a person who had not accepted the first could never be
      // written: the insert hit the constraint, and an administrator whose
      // mail had not arrived had no way to issue a fresh link. The earlier,
      // unaccepted invitation now takes the new token instead, inside this
      // transaction, so exactly one link is valid at a time: the newest. Its
      // `createdAt` moves too, because "when was this sent" means the newest
      // mail. An ACCEPTED invitation is never touched: an ACTIVE user is
      // refused by `assertExistingUserIsReusable` long before this point.
      const earlier = existing
        ? await tx.userInvite.findFirst({
            where: { tenantId: input.tenantId, userId: placeholderUser.id, acceptedAt: null },
            select: { id: true },
          })
        : null;
      const invite = earlier
        ? await tx.userInvite.update({
            where: { id: earlier.id, tenantId: input.tenantId },
            data: { email, role, tokenHash, invitedById: input.inviterId, expiresAt, createdAt: new Date() },
          })
        : await tx.userInvite.create({
            data: {
              tenantId: input.tenantId,
              email,
              role,
              tokenHash,
              invitedById: input.inviterId,
              userId: placeholderUser.id,
              expiresAt,
            },
          });
      await tx.auditLog.create({
        data: {
          tenantId: input.tenantId,
          userId: input.inviterId,
          action: 'USER_INVITED',
          targetType: 'User',
          targetId: placeholderUser.id,
          details: JSON.stringify({
            email,
            role,
            ...(earlier ? { reissued: true } : {}),
            ...(existing?.status === 'INVITED' && existing.role !== role ? { fromRole: existing.role } : {}),
            ...(lapsed ? { replacedExpiredInvitation: true } : {}),
            ...(opts.provisioning ? { provisioning: true } : {}),
          }),
        },
      });
      return invite;
    });

    // email-fix #3 (2026-07-03): sendUserInvite runs AFTER the UserInvite +
    // placeholder User are already committed above. A throw here (unset
    // RESEND_API_KEY in prod, or a flaky Resend call) used to 500 this
    // whole request while the invite row already existed — the admin saw
    // "Could not send invitation" with no way to recover the link. Guard
    // it: on failure, log (the email_logs FAILED row from EmailService's
    // own #enqueue is the durable record) and fall through to the same
    // success shape with emailDelivered:false so the caller gets the
    // copy-the-link fallback UX instead of an opaque error.
    let emailSent = true;
    try {
      await this.emailService.sendUserInvite({
        to: email,
        inviterEmail: inviter.email,
        inviterName: [inviter.firstName, inviter.lastName].filter(Boolean).join(' ') || null,
        tenantName: tenant.name,
        role,
        inviteToken: token,
      });
    } catch (e: any) {
      emailSent = false;
      this.logger.warn(
        `createInvite(${invite.id}): sendUserInvite failed, falling back to copy-link UX: ${e?.message ?? e}`,
      );
    }

    // Return the accept URL to the caller so the admin can copy + send it
    // manually whenever email isn't configured or dispatch failed —
    // otherwise invited users never learn they were invited.
    const baseUrl =
      process.env.PUBLIC_WEB_URL ||
      process.env.NEXT_PUBLIC_WEB_URL ||
      process.env.ALLOWED_ORIGINS?.split(',')[0]?.trim() ||
      '';
    const acceptUrl = baseUrl ? `${baseUrl.replace(/\/$/, '')}/accept-invite/${token}` : `/accept-invite/${token}`;

    // email-fix #1 (2026-07-03): EMAIL_PROVIDER is never set anywhere in
    // this repo (grepped — zero other references), so this flag was
    // ALWAYS false and the invite UI always showed the "email not
    // configured, copy the link" fallback even when Resend WAS wired up.
    // isConfigured() reflects RESEND_API_KEY (the actual dispatch gate),
    // AND-ed with whether this specific send actually succeeded above —
    // so a configured-but-transiently-failing send still tells the truth.
    const emailDelivered = emailSent && this.emailService.isConfigured();

    return {
      id: invite.id,
      email,
      role,
      expiresAt,
      acceptUrl,
      emailDelivered,
    };
  }

  /**
   * The tenant's invitations nobody has accepted yet, newest first, each with
   * what the mail provider last reported for it (2026-11-18).
   *
   * WHY. The People page could only say "Invitation sent". When the mail did
   * not arrive there was nothing to look at: no expiry, no delivery state.
   *
   * BOUNDED. At most PENDING_INVITES_MAX rows, and only the newest
   * PENDING_INVITES_REFRESH_MAX of them may ask the provider (each at most
   * once per 30 s and never once final, see `EmailService.inviteDelivery`).
   * Asked when an administrator opens the page; nothing polls it.
   */
  async listPendingInvites(input: { tenantId: string }) {
    const rows = await this.prisma.client.userInvite.findMany({
      where: { tenantId: input.tenantId, acceptedAt: null },
      orderBy: { createdAt: 'desc' },
      take: PENDING_INVITES_MAX,
      select: {
        userId: true, email: true, role: true, createdAt: true, expiresAt: true,
        user: { select: { status: true, deletedAt: true } },
      },
    });
    // Only an account that is still waiting counts: a removed or already
    // active account is not a pending invitation whatever its row says.
    const pending = rows.filter((r: any) => r.user && r.user.status === 'INVITED' && !r.user.deletedAt);
    const now = Date.now();
    const invites = await Promise.all(
      pending.map(async (r: any, i: number) => {
        const delivery = await this.emailService.inviteDelivery({
          to: r.email,
          since: r.createdAt,
          refresh: i < PENDING_INVITES_REFRESH_MAX,
        });
        return {
          userId: r.userId as string,
          email: r.email as string,
          role: r.role as string,
          sentAt: r.createdAt as Date,
          expiresAt: r.expiresAt as Date,
          expired: (r.expiresAt as Date).getTime() < now,
          delivery: delivery.status,
          deliveryCheckedAt: delivery.checkedAt,
        };
      }),
    );
    return { invites };
  }

  /**
   * Admin creates a user with a password directly — skips the email-invite
   * round-trip entirely. Useful while no transactional email provider is
   * wired up, or for environments where the admin wants to hand the
   * credentials over in-person / via Slack. Same RBAC + cross-tenant
   * rules as createInvite.
   */
  async createUserDirect(input: {
    inviterId: string;
    tenantId: string;
    email: string;
    role: string;
    password: string;
    firstName?: string;
    lastName?: string;
  }) {
    const email = (input.email || '').trim().toLowerCase();
    const role = input.role;
    if (!isValidEmail(email)) throw new BadRequestException('A valid email is required.');
    if (!ALLOWED_INVITE_ROLES.includes(role)) {
      throw new BadRequestException(`Role must be one of: ${ALLOWED_INVITE_ROLES.join(', ')}`);
    }
    validatePassword(input.password);
    // 2026-05-11 — display names captured at create time (same
    // cap/null-as-empty rules as PUT /users/me).
    const trimName = (v: unknown): string | null => {
      if (typeof v !== 'string') return null;
      const t = v.trim();
      if (!t) return null;
      if (t.length > 80) throw new BadRequestException('Name too long (max 80 characters)');
      return t;
    };
    const firstName = trimName(input.firstName);
    const lastName = trimName(input.lastName);

    // ten-ok: identity self-lookup — `input.inviterId` is the AUTHENTICATED caller's own
    // user id, read to enforce the role-rank guard on the next line. A SUPER_ADMIN
    // inviter legitimately belongs to a different tenant than `input.tenantId`.
    const inviter = await this.prisma.client.user.findUnique({ where: { id: input.inviterId } });
    if (!inviter) throw new NotFoundException('Inviter not found.');
    // auth audit — same role-rank escalation guard as createInvite.
    assertCallerCanAssignRole(inviter.role, role);
    const tenant = await this.prisma.client.tenant.findUnique({ where: { id: input.tenantId } });
    if (!tenant) throw new NotFoundException('Tenant not found.');

    // Same cross-tenant guard as createInvite.
    await assertSupportReach(inviter, input.tenantId); // SUPPORT ACCESS (2026-10-11)
    if (inviter.role !== 'SUPER_ADMIN' && inviter.tenantId !== input.tenantId) {
      if (inviter.role === 'DISTRICT_ADMIN') {
        if (tenant.parentId !== inviter.tenantId) {
          throw new BadRequestException("You can only add users to tenants in your district.");
        }
      } else {
        throw new BadRequestException("You can only add users to your own tenant.");
      }
    }

    const held = await this.prisma.client.user.findUnique({ where: { email } });
    // Same as createInvite: an invitation that ran out elsewhere lets go.
    const lapsed = (await isLapsedElsewhere(this.prisma.client, held, input.tenantId)) ? held : null;
    const existing = lapsed ? null : held;
    // ACC-09 (2026-08-03) — THE CROSS-TENANT ACCOUNT HIJACK. This lookup is
    // by GLOBAL email (User.email is @unique platform-wide), and the only
    // rejection used to be `status === 'ACTIVE'`. A PENDING/INVITED user
    // belonging to ANOTHER tenant fell straight through to the update branch
    // below, which rewrote `tenantId` to the caller's own tenant. Combined
    // with unverified self-signup (anyone can mint a DISTRICT_ADMIN + tenant
    // for free), that was a one-request takeover of any pending invitee in
    // the product. See `assertExistingUserIsReusable`.
    assertExistingUserIsReusable(existing, input.tenantId, inviter.role);
    // Same rule as createInvite: a temporary password is a way in to every
    // location the person was given.
    if (existing) {
      await assertNoOtherLocations(this.prisma.client, { role: inviter.role, tenantId: input.tenantId }, existing.id);
    }

    const passwordHash = await this.authService.hashPassword(input.password);

    const user = await this.prisma.client.$transaction(async (tx) => {
      if (lapsed) await retireLapsedInvitation(tx, lapsed);
      let u = existing;
      if (u) {
        // NOTE: `tenantId` is deliberately ABSENT from this patch. The guard
        // above already refuses a foreign-tenant row, and re-tenanting an
        // existing account is never a legitimate outcome of "create a user" —
        // keeping the column out of the write means a future edit to the guard
        // cannot silently re-open the hijack.
        // Launch QA S1 (2026-10-24): an admin-chosen password is TEMPORARY —
        // the first sign-in goes through first-login setup, narrowed to the
        // password (this email is the person's own). See `create` below.
        const patch: any = { role, status: 'ACTIVE', passwordHash, mustSetupCredentials: true, setupPasswordOnly: true };
        if (firstName != null) patch.firstName = firstName;
        if (lastName != null) patch.lastName = lastName;
        await expireResetLinks(tx, u.id);
        u = await tx.user.update({
          where: { id: u.id, tenantId: input.tenantId },
          data: patch,
        });
      } else {
        u = await tx.user.create({
          data: {
            tenantId: input.tenantId,
            email,
            passwordHash,
            role,
            status: 'ACTIVE',
            firstName,
            lastName,
            // Launch QA S1 (2026-10-24) — THE ADMIN KNOWS THIS PASSWORD. It
            // used to be a live credential for someone else's account forever
            // ("they can change it after their first sign-in" — nothing made
            // them), so the admin could sign in as that person indefinitely
            // and nothing under that user could be attributed with
            // confidence. Now it is temporary: the first sign-in is held at
            // the existing first-login setup screen until the person chooses
            // their own (JwtAuthGuard refuses everything else meanwhile, the
            // emergency trigger included), and `setupPasswordOnly` keeps the
            // email the admin typed — it is the person's own address.
            mustSetupCredentials: true,
            setupPasswordOnly: true,
          } as any,
        });
      }
      await tx.auditLog.create({
        data: {
          tenantId: input.tenantId,
          userId: input.inviterId,
          action: 'USER_CREATED_DIRECT',
          targetType: 'User',
          targetId: u.id,
          details: JSON.stringify({
            email, role, method: 'admin-set-password', temporaryPassword: true,
            ...(existing && existing.role !== role ? { fromRole: existing.role } : {}),
            ...(lapsed ? { replacedExpiredInvitation: true } : {}),
          }),
        },
      });
      return u;
    });

    return {
      id: user.id,
      email: user.email,
      role: user.role,
      status: user.status,
      createdAt: user.createdAt,
    };
  }

  async getInvitePreview(token: string) {
    if (!token) throw new BadRequestException('Invite token is required.');
    const tokenHash = hashToken(token);
    const invite = await this.prisma.client.userInvite.findUnique({
      where: { tokenHash },
      include: { tenant: { select: { name: true, slug: true } } },
    });
    if (!invite) throw new NotFoundException('Invalid invite link.');
    if (isOwnerLink(invite)) throw invitationInvalid();
    if (invite.acceptedAt) throw new BadRequestException('This invitation has already been accepted.');
    if (invite.expiresAt.getTime() < Date.now()) {
      throw new BadRequestException('This invitation has expired.');
    }
    return {
      email: invite.email,
      role: invite.role,
      tenantName: invite.tenant.name,
      expiresAt: invite.expiresAt,
    };
  }

  async acceptInvite(input: { token: string; password: string; termsVersion?: string; ip?: string | null; userAgent?: string | null }) {
    validatePassword(input.password);
    if (!input.token) throw new BadRequestException('Invite token is required.');

    const tokenHash = hashToken(input.token);
    const invite = await this.prisma.client.userInvite.findUnique({
      where: { tokenHash },
      include: { user: true },
    });
    if (!invite) throw new BadRequestException('Invalid invite link.');
    if (isOwnerLink(invite)) throw invitationInvalid();
    if (invite.acceptedAt) throw new BadRequestException('This invitation has already been accepted.');
    if (invite.expiresAt.getTime() < Date.now()) {
      throw new BadRequestException('This invitation has expired.');
    }
    if (!invite.userId) {
      throw new BadRequestException('Invite is missing its target user.');
    }

    // ─── ACC-09 (2026-08-03) — the SECOND half of the cross-tenant hijack ──
    //
    // Accepting an invite sets a password on `invite.userId` and then mints a
    // session for that row. Nothing ever checked that the invite and the user
    // it points at belong to the SAME tenant, so a UserInvite created in
    // tenant A against a user who lives in tenant B was honored: the real
    // invitee clicked their link and landed inside the ATTACKER's tenant (or,
    // in the mirror case, an attacker holding a token they minted took over
    // the victim's row in the victim's own tenant).
    //
    // `createInvite`/`createUserDirect` now refuse to bind a foreign row in
    // the first place, but this check is the one that matters at redemption
    // time: it also covers invites minted BEFORE this fix and any future path
    // that creates a UserInvite without going through those two methods.
    //
    // FAIL CLOSED — every mismatch is one error ("no longer valid"), never a
    // description of what differed.
    const target: any = (invite as any).user;
    const invalid = invitationInvalid();
    if (!target) throw invalid;
    if (target.deletedAt) throw invalid;
    // THE GUARD: invite tenant must equal the target user's tenant.
    if (!invite.tenantId || target.tenantId !== invite.tenantId) throw invalid;
    // The invite is addressed to an email; the row it points at must be that
    // same person (a re-pointed userId would otherwise redeem onto someone
    // else entirely).
    if (String(target.email || '').toLowerCase() !== String(invite.email || '').toLowerCase()) {
      throw invalid;
    }
    // The row must still be waiting on THIS invite. Anything else is a stale
    // token, and redeeming one is a credential write on an account that has
    // moved on: ACTIVE (already accepted, or the admin set their password
    // directly) would be a password reset by whoever kept the link, and
    // DISABLED would silently UN-fire a staff member the operator just cut off.
    if (target.status !== 'INVITED') throw invalid;

    const passwordHash = await this.authService.hashPassword(input.password);

    // Launch QA S2 (2026-10-24): the invitee ticks the End User License
    // Agreement on the accept-invite form, and it is recorded on THEIR account
    // here, in the same transaction. They used to be signed straight in
    // without ever seeing it. Only the current version is accepted; an unknown
    // one records nothing (the dashboard then asks), never a 400 that would
    // strand someone accepting an invite on an older tab.
    const termsAccepted = input.termsVersion === EULA_VERSION;
    const acceptedAt = new Date();

    const user = await this.prisma.client.$transaction(async (tx) => {
      // Both writes ask again for what was read above: the account may have been removed, switched off
      // or set up since, and the invitation sent again, used or run out. Then nothing is written.
      const taken = await tx.user.updateMany({
        where: { id: invite.userId!, tenantId: invite.tenantId, email: target.email, status: 'INVITED', deletedAt: null },
        data: {
          passwordHash,
          status: 'ACTIVE',
          ...(termsAccepted ? { termsAcceptedVersion: EULA_VERSION, termsAcceptedAt: acceptedAt } : {}),
        } as any,
      });
      if (taken.count !== 1) throw invalid;
      const used = await tx.userInvite.updateMany({
        where: {
          id: invite.id, tenantId: invite.tenantId, userId: invite.userId, tokenHash,
          acceptedAt: null, expiresAt: { gt: new Date() },
        },
        data: { acceptedAt },
      });
      if (used.count !== 1) throw invalid;
      await expireResetLinks(tx, invite.userId!);
      const user = await tx.user.findUnique({ where: { id: invite.userId!, tenantId: invite.tenantId } });
      if (!user) throw invalid;
      await tx.auditLog.create({
        data: {
          tenantId: invite.tenantId,
          userId: user.id,
          action: 'INVITE_ACCEPTED',
          targetType: 'User',
          targetId: user.id,
        },
      });
      if (termsAccepted) {
        await tx.auditLog.create({
          data: {
            tenantId: invite.tenantId,
            userId: user.id,
            action: 'TERMS_ACCEPTED',
            targetType: 'User',
            targetId: user.id,
            details: JSON.stringify({
              document: 'eula',
              version: EULA_VERSION,
              method: 'invite',
              ip: input.ip ?? null,
              ua: (input.userAgent || '').slice(0, 256),
            }),
          },
        });
      }
      return user;
    });

    // ── 2026-09-11 — `skipPolicyGate` REMOVED HERE (recon fail-open #6) ────
    // Signup keeps it and is genuinely safe: a tenant one second old cannot
    // have deliberately switched enforcement on. THIS path is different — it
    // joins an account to an EXISTING organization, so an admin invited into a
    // tenant that requires two-factor was getting a full hour of unenforced
    // session, minted by the very act of joining. "Bounded cost" was an
    // argument about a platform-wide dated deadline; it does not transfer to
    // an organization that made a deliberate choice.
    //
    // Removing it is not a lockout, and that was checked rather than assumed:
    //   - a CONTRIBUTOR / RESTRICTED_VIEWER invite is not covered by the
    //     derived policy, so `blocking` is false and they get the same full
    //     session they always did — the common case is unchanged;
    //   - an invite into a tenant that has NOT enabled enforcement likewise
    //     gets a normal session;
    //   - only an ADMIN joining an ENFORCING organization is held, and their
    //     password is ALREADY SET by the transaction above, so the recovery
    //     path is the ordinary one: sign in at /login and complete forced
    //     enrollment through the escape hatch. The accept-invite page detects
    //     the envelope and sends them there saying exactly that.
    return this.authService.login(user, undefined);
  }
}
