import { Test, TestingModule } from '@nestjs/testing';
import { EULA_VERSION } from '@cms/api-types';
import { OnboardingService, hashToken, PASSWORD_RESET_TTL_MS, PENDING_INVITES_REFRESH_MAX } from './onboarding.service';
import { AuthService } from '../auth/auth.service';
import { EmailService } from '../email/email.service';
import { PrismaService } from '../prisma/prisma.service';
import { SampleDataService } from '../sample-data/sample-data.service';
import { StarterBoardService } from './starter-board.service';
import { RedisService } from '../realtime/redis.service';
import { JwtService } from '@nestjs/jwt';
import { LOGIN_LOCK_AFTER, LoginAttemptLimiter, type LimiterRedis } from '../auth/login-attempt-limiter';
import { fakeRedis } from '../../test/fake-redis';
import { BadRequestException, ConflictException, HttpException } from '@nestjs/common';
import { SSO_PROVISIONED_NO_PASSWORD_HASH } from '../auth/sso-provisioned-account';
import { expireResetLinks } from '../auth/password-reset-links';
import { STARTER_EMAIL_DOMAIN } from '../customers/customer-console.policy';

type Row = Record<string, any>;

/** Does a row answer a `where` of plain values, `in`, `gt`? */
const matches = (row: Row, where: Row): boolean =>
  Object.entries(where).every(([k, v]) => {
    if (v && typeof v === 'object' && !(v instanceof Date)) {
      return ('in' in v ? v.in.includes(row[k]) : true) && ('gt' in v ? row[k] > v.gt : true);
    }
    return (row[k] ?? null) === v;
  });

function createInMemoryPrisma() {
  const tenants: Row[] = [];
  const users: Row[] = [];
  const auditLogs: Row[] = [];
  const resets: Row[] = [];
  const invites: Row[] = [];
  const emailLogs: Row[] = [];
  const licenses: Row[] = [];
  /** `user_location_access`: the OTHER locations a person was given. */
  const grants: Row[] = [];
  /** `tenant_sso_configs`: who has proven an email domain to be theirs. */
  const ssoConfigs: Row[] = [];

  const client: any = {
    userLocationAccess: {
      findMany: async ({ where }: any) =>
        grants.filter((g) => where.userId.in.includes(g.userId) && g.tenantId !== where.tenantId.not),
    },
    tenantSSOConfig: {
      findFirst: async ({ where }: any) =>
        ssoConfigs.find((c) => c.domainVerifiedAt && c.allowedEmailDomain.toLowerCase() === where.allowedEmailDomain.equals.toLowerCase()) || null,
    },
    license: {
      create: async ({ data }: any) => {
        const row = { id: `lic-${licenses.length + 1}`, createdAt: new Date(), ...data };
        licenses.push(row);
        return row;
      },
    },
    tenant: {
      findUnique: async ({ where }: any) =>
        tenants.find((t) => (where.id && t.id === where.id) || (where.slug && t.slug === where.slug)) || null,
      findMany: async ({ where }: any) => tenants.filter((t) => matches(t, where)),
      create: async ({ data }: any) => {
        const row = { id: `tenant-${tenants.length + 1}`, createdAt: new Date(), ...data };
        tenants.push(row);
        return row;
      },
    },
    user: {
      // A copy, like the real client: what the service read does not change
      // under it when the row does.
      findUnique: async ({ where }: any) => {
        const row = users.find((u) => (where.id && u.id === where.id) || (where.email && u.email === where.email));
        return row ? { ...row } : null;
      },
      updateMany: async ({ where, data }: any) => {
        const hits = users.filter((u) => matches(u, where));
        hits.forEach((u) => Object.assign(u, data));
        return { count: hits.length };
      },
      create: async ({ data }: any) => {
        // The columns the schema gives a default.
        const row = { id: `user-${users.length + 1}`, createdAt: new Date(), status: 'ACTIVE', canTriggerPanic: false, mustSetupCredentials: false, ...data };
        users.push(row);
        return row;
      },
      update: async ({ where, data }: any) => {
        const row = users.find((u) => matches(u, where));
        if (!row) throw Object.assign(new Error('User not found'), { code: 'P2025' });
        Object.assign(row, data);
        return row;
      },
    },
    // AuthService.login asks how many passkeys a user has (2026-09-21) and does
    // so WITHOUT a try/catch on purpose — a swallowed error there would grade a
    // passkey-only account "no second factor" and mint a password-only session.
    // So any double that reaches login() needs this model; nobody in these
    // onboarding flows has one. (Missed by the passkey work because it ran only
    // src/auth + src/users; the lead's full-suite run is what found it.)
    passkey: {
      count: async () => 0,
      deleteMany: async () => ({ count: 0 }),
    },
    auditLog: {
      count: async ({ where }: any) => auditLogs.filter((a) => matches(a, where)).length,
      create: async ({ data }: any) => {
        const row = { id: `audit-${auditLogs.length + 1}`, createdAt: new Date(), ...data };
        auditLogs.push(row);
        return row;
      },
    },
    passwordResetToken: {
      create: async ({ data }: any) => {
        const row = { id: `reset-${resets.length + 1}`, createdAt: new Date(), usedAt: null, ...data };
        resets.push(row);
        return row;
      },
      findUnique: async ({ where, include }: any) => {
        const row = resets.find((r) => r.tokenHash === where.tokenHash);
        if (!row) return null;
        if (include?.user) {
          return { ...row, user: users.find((u) => u.id === row.userId) };
        }
        return row;
      },
      update: async ({ where, data }: any) => {
        const row = resets.find((r) => r.id === where.id);
        if (!row) throw new Error('Reset not found');
        Object.assign(row, data);
        return row;
      },
      updateMany: async ({ where, data }: any) => {
        const hits = resets.filter((r) => matches(r, where));
        hits.forEach((r) => Object.assign(r, data));
        return { count: hits.length };
      },
    },
    userInvite: {
      create: async ({ data }: any) => {
        // `user_invites.user_id` is UNIQUE in the real schema. The fake did not
        // enforce it, which is how "invite the same person again" stayed broken
        // in production while these tests were green (2026-11-18).
        if (data.userId && invites.some((i) => i.userId === data.userId)) {
          throw new Error('Unique constraint failed on the fields: (`user_id`)');
        }
        const row = { id: `invite-${invites.length + 1}`, createdAt: new Date(), acceptedAt: null, ...data };
        invites.push(row);
        return row;
      },
      findFirst: async ({ where }: any) =>
        invites.find(
          (i) =>
            i.tenantId === where.tenantId &&
            i.userId === where.userId &&
            (where.acceptedAt === undefined || i.acceptedAt === where.acceptedAt),
        ) || null,
      findMany: async ({ where, take }: any) =>
        invites
          .filter((i) => i.tenantId === where.tenantId && (where.acceptedAt === undefined || i.acceptedAt === where.acceptedAt))
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
          .slice(0, take ?? invites.length)
          .map((i) => {
            const u = users.find((x) => x.id === i.userId);
            return { ...i, user: u ? { status: u.status, deletedAt: u.deletedAt ?? null } : null };
          }),
      findUnique: async ({ where, include }: any) => {
        const row = invites.find((i) => i.tokenHash === where.tokenHash);
        if (!row) return null;
        const out: any = { ...row };
        if (include?.user) out.user = users.find((u) => u.id === row.userId);
        if (include?.tenant) {
          const t = tenants.find((t) => t.id === row.tenantId);
          out.tenant = t ? { name: t.name, slug: t.slug } : null;
        }
        return out;
      },
      update: async ({ where, data }: any) => {
        const row = invites.find((i) => i.id === where.id);
        if (!row) throw new Error('Invite not found');
        Object.assign(row, data);
        return row;
      },
      updateMany: async ({ where, data }: any) => {
        const hits = invites.filter((i) => matches(i, where));
        hits.forEach((i) => Object.assign(i, data));
        return { count: hits.length };
      },
    },
    emailLog: {
      count: async ({ where }: any) => emailLogs.filter((e) => matches(e, where)).length,
      create: async ({ data }: any) => {
        const row = { id: `email-${emailLogs.length + 1}`, createdAt: new Date(), ...data };
        emailLogs.push(row);
        return row;
      },
      update: async ({ where, data }: any) => {
        const row = emailLogs.find((e) => e.id === where.id);
        if (row) Object.assign(row, data);
        return row;
      },
    },
    // Like the real one in the two ways these flows lean on: a refused
    // transaction leaves nothing behind, and transactions that hold the same
    // rows run one after the other.
    $transaction: (cb: any) => {
      const run = async () => {
        const before = tables.map((rows) => rows.map((row) => ({ row, copy: { ...row } })));
        try {
          return await cb(client);
        } catch (e) {
          tables.forEach((rows, i) => {
            rows.length = 0;
            for (const { row, copy } of before[i]) {
              for (const k of Object.keys(row)) delete row[k];
              rows.push(Object.assign(row, copy));
            }
          });
          throw e;
        }
      };
      const mine = lastTransaction.then(run, run);
      lastTransaction = mine.catch(() => undefined);
      return mine;
    },
  };
  const tables = [tenants, users, auditLogs, resets, invites, emailLogs, licenses, grants];
  let lastTransaction: Promise<unknown> = Promise.resolve();

  return { client, state: { tenants, users, resets, invites, auditLogs, emailLogs, licenses, grants, ssoConfigs } };
}

describe('OnboardingService', () => {
  let service: OnboardingService;
  let emailService: EmailService;
  let prisma: PrismaService;
  let state: ReturnType<typeof createInMemoryPrisma>['state'];
  let redisMock: { markUserTokensInvalid: jest.Mock; publisher: LimiterRedis };
  let starterBoardMock: jest.Mock;

  // Most tests here get their organisation from `signup`, which is closed unless a deploy opens it
  // (signup-switch.ts).
  beforeAll(() => { process.env.SIGNUP_OPEN = '1'; });
  afterAll(() => { delete process.env.SIGNUP_OPEN; });

  beforeEach(async () => {
    const mem = createInMemoryPrisma();
    state = mem.state;
    redisMock = { markUserTokensInvalid: jest.fn().mockResolvedValue(undefined), publisher: fakeRedis(() => 0) }; // a clock that stands still: no lock lapses here
    starterBoardMock = jest.fn().mockResolvedValue(undefined);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OnboardingService,
        EmailService,
        AuthService,
        { provide: PrismaService, useValue: { client: mem.client } },
        { provide: JwtService, useValue: { sign: jest.fn().mockReturnValue('signed.jwt') } },
        // OnboardingService.signup() fire-and-forgets sampleData.seedForNewTenant
        // (void, not awaited). A jest.fn() mock satisfies DI without affecting
        // any signup assertions. (Was missing → "can't resolve SampleDataService
        // at index [3]" failed the whole suite — added 2026-05-30.)
        { provide: SampleDataService, useValue: { seedForNewTenant: jest.fn().mockResolvedValue(undefined) } },
        // VERT-001 (2026-08-24): signup also fire-and-forgets the starter-board
        // seed (one branded template + "My first playlist"). Same deal — a
        // jest.fn() satisfies DI; the seeder's own behavior is covered
        // end-to-end in starter-board.service.spec.ts.
        { provide: StarterBoardService, useValue: { seedForNewTenant: starterBoardMock } },
        // ACC-02 (2026-08-01): completePasswordReset now revokes every live
        // session for the account (markUserTokensInvalid stamps the per-user
        // invalid-before epoch JwtAuthGuard already enforces).
        { provide: RedisService, useValue: redisMock },
      ],
    }).compile();

    service = module.get(OnboardingService);
    emailService = module.get(EmailService);
    prisma = module.get(PrismaService);

    // The durable email_logs row holds one-time links with the token
    // redacted, so tests read the token from what the mail actually carried.
    sentTokens = [];
    const realReset = emailService.sendPasswordReset.bind(emailService);
    jest.spyOn(emailService, 'sendPasswordReset').mockImplementation(async (params) => {
      sentTokens.push({ kind: 'reset', to: params.to, token: params.resetToken });
      return realReset(params);
    });
    const realInvite = emailService.sendUserInvite.bind(emailService);
    jest.spyOn(emailService, 'sendUserInvite').mockImplementation(async (params) => {
      sentTokens.push({ kind: 'invite', to: params.to, token: params.inviteToken });
      return realInvite(params);
    });
  });

  let sentTokens: Array<{ kind: 'reset' | 'invite'; to: string; token: string }> = [];
  function sentToken(kind: 'reset' | 'invite', to: string): string {
    const hit = [...sentTokens].reverse().find((t) => t.kind === kind && t.to === to);
    if (!hit) throw new Error(`no ${kind} mail was sent to ${to}`);
    return hit.token;
  }

  /** Ask for a reset link. The link is made and mailed after the answer; this waits for that too. */
  async function requestReset(email: string) {
    const answer = await service.requestPasswordReset(email);
    await new Promise((done) => setImmediate(done));
    return answer;
  }

  describe('signup — self-serve trial (2026-10-11)', () => {
    const KEYS = ['STRIPE_SECRET_KEY', 'STRIPE_PRICE_MONTHLY', 'STRIPE_PRICE_ANNUAL'] as const;
    afterEach(() => KEYS.forEach((k) => delete process.env[k]));

    it('card billing live: starts a 14-day / 3-screen FREE_TRIAL License in the signup language, audited', async () => {
      process.env.STRIPE_SECRET_KEY = 'sk_test_x';
      process.env.STRIPE_PRICE_MONTHLY = 'price_m';
      process.env.STRIPE_PRICE_ANNUAL = 'price_a';
      const before = Date.now();
      await service.signup({ districtName: 'Taco Town', adminEmail: 'o@taco.test', password: 'correct-horse-battery', locale: 'es' });
      expect(state.licenses).toHaveLength(1);
      const lic = state.licenses[0];
      expect(lic).toMatchObject({ tier: 'FREE_TRIAL', billingMode: 'CARD', status: 'ACTIVE', seatLimit: 3, noticeLocale: 'es' });
      const days = (lic.trialEndsAt.getTime() - before) / 86_400_000;
      expect(days).toBeGreaterThan(13.99);
      expect(days).toBeLessThan(14.01);
      expect(state.auditLogs.some((a) => a.action === 'BILLING_TRIAL_STARTED')).toBe(true);
    });

    it('card billing NOT live (production today): no License — the signup is exactly what it was', async () => {
      await service.signup({ districtName: 'Taco Town', adminEmail: 'o@taco.test', password: 'correct-horse-battery' });
      expect(state.licenses).toHaveLength(0);
      expect(state.auditLogs.some((a) => a.action === 'BILLING_TRIAL_STARTED')).toBe(false);
    });
  });

  // 2026-10-11 (launch security re-audit): self-signup stays open, but the
  // typed address must be proven before the admin can use anything.
  describe('signup — email verification pending (SETUP_EMAIL_VERIFICATION)', () => {
    const prev = process.env.SETUP_EMAIL_VERIFICATION;
    afterEach(() => {
      if (prev === undefined) delete process.env.SETUP_EMAIL_VERIFICATION;
      else process.env.SETUP_EMAIL_VERIFICATION = prev;
    });

    it('required: the new admin is created pending and the session says so', async () => {
      process.env.SETUP_EMAIL_VERIFICATION = 'required';
      const result: any = await service.signup({ districtName: 'Taco Town', adminEmail: 'o@taco.test', password: 'correct-horse-battery' });
      expect(state.users[0].emailVerificationPending).toBe(true);
      expect(result.user.emailVerificationPending).toBe(true);
    });

    it('off: nothing changes (no gate)', async () => {
      process.env.SETUP_EMAIL_VERIFICATION = 'off';
      const result: any = await service.signup({ districtName: 'Taco Town', adminEmail: 'o@taco.test', password: 'correct-horse-battery' });
      expect(!!state.users[0].emailVerificationPending).toBe(false);
      expect(result.user.emailVerificationPending).toBe(false);
    });
  });

  describe('signup', () => {
    it('creates a tenant + DISTRICT_ADMIN and returns an auth token (happy path)', async () => {
      const result = await service.signup({
        districtName: 'Springfield Unified',
        slug: 'springfield',
        adminEmail: 'super@springfield.edu',
        password: 'correct-horse-battery',
      });

      expect(result.access_token).toBe('signed.jwt');
      expect(result.user.email).toBe('super@springfield.edu');
      expect(state.tenants).toHaveLength(1);
      expect(state.tenants[0].slug).toBe('springfield');
      expect(state.users).toHaveLength(1);
      expect(state.users[0].role).toBe('DISTRICT_ADMIN');
      expect(state.auditLogs.some((a) => a.action === 'TENANT_SIGNUP')).toBe(true);
      expect(state.emailLogs.some((e) => e.kind === 'WELCOME')).toBe(true);
      // VERT-001 — the new tenant's first board is seeded from the signup path,
      // with the tenant id / admin id / vertical / display name it needs to
      // name the board. Fire-and-forget, so this asserts the CALL, not an await.
      expect(starterBoardMock).toHaveBeenCalledWith(
        state.tenants[0].id,
        state.users[0].id,
        'K12',
        'Springfield Unified',
      );
    });

    it('rejects duplicate slug with 409', async () => {
      await service.signup({
        districtName: 'Springfield',
        slug: 'springfield',
        adminEmail: 'a@a.com',
        password: 'password123',
      });
      await expect(
        service.signup({
          districtName: 'Other',
          slug: 'springfield',
          adminEmail: 'b@b.com',
          password: 'password123',
        }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('rejects a weak password', async () => {
      await expect(
        service.signup({
          districtName: 'X',
          slug: 'x',
          adminEmail: 'x@y.com',
          password: 'short',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    // A slug is the first URL segment of the dashboard, so a word the web origin
    // already serves can never be one — whether it was typed or derived from the
    // organization's name. Unavailable the same way a taken slug is (409), and
    // nothing is created.
    it.each(['player', 'super', 'login', 'locales', 'holiday-templates'])(
      'refuses the reserved slug "%s" with the same 409 as a taken slug, and creates nothing',
      async (word) => {
        await expect(
          service.signup({ districtName: 'Harbor Homes', slug: word, adminEmail: 'a@a.com', password: 'password123' }),
        ).rejects.toBeInstanceOf(ConflictException);
        expect(state.tenants).toHaveLength(0);
        expect(state.users).toHaveLength(0);
      },
    );

    it('checks the slug DERIVED from the organization name too, not only an explicit one', async () => {
      await expect(
        service.signup({ districtName: 'Dashboard', adminEmail: 'a@a.com', password: 'password123' }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(state.tenants).toHaveLength(0);
    });

    it('still accepts a slug that merely starts with a reserved word', async () => {
      const result = await service.signup({
        districtName: 'Player Development Academy',
        adminEmail: 'a@a.com',
        password: 'password123',
      });
      expect(result.access_token).toBe('signed.jwt');
      expect(state.tenants[0].slug).toBe('player-development-academy');
    });

    it.each([
      ['Taquería La Paloma', /^taqueria-la-paloma$/],
      ['海港办公室', /^organization-[0-9a-f]{8}$/],
    ])('derives a usable slug from "%s"', async (districtName, slug) => {
      await service.signup({ districtName, adminEmail: 'a@a.com', password: 'password123' });
      expect(state.tenants[0].slug).toMatch(slug);
    });
  });

  describe('password reset', () => {
    it('round-trips: request -> complete with new password', async () => {
      await service.signup({
        districtName: 'Acme',
        slug: 'acme',
        adminEmail: 'admin@acme.edu',
        password: 'original-password-1',
      });

      const result = await requestReset('admin@acme.edu');
      expect(result.ok).toBe(true);
      expect(state.resets).toHaveLength(1);

      // Reverse the hash by recreating the token path: we need the plaintext.
      // Test-trick: pull it from the email body since the service generated it.
      const email = state.emailLogs.find((e) => e.kind === 'PASSWORD_RESET');
      expect(email).toBeDefined();
      // The durable row holds the link with the token redacted; the token
      // itself is what the mail carried (captured from the send call).
      expect(email!.body).toMatch(/reset-password\/\[redacted\]/);
      const token = sentToken('reset', email!.toEmail);
      expect(email!.body).not.toContain(token);
      expect(hashToken(token)).toEqual(state.resets[0].tokenHash);

      await service.completePasswordReset({ token, newPassword: 'brand-new-password-2' });
      expect(state.resets[0].usedAt).toBeInstanceOf(Date);
    });

    // ── ACC-02 (2026-08-01) ────────────────────────────────────────────────
    // A password reset must be a CONTAINMENT action. Before this fix it only
    // rotated `passwordHash`: an attacker holding a stolen JWT (up to 30 days
    // on a rememberMe token) kept full access after the victim did the one
    // thing every security guide tells them to do.
    describe('ACC-02 — reset revokes existing sessions', () => {
      async function seedAndReset(newPassword: string) {
        await service.signup({
          districtName: 'Acme',
          slug: 'acme-revoke',
          adminEmail: 'revoke@acme.edu',
          password: 'original-password-1',
        });
        await requestReset('revoke@acme.edu');
        const email = state.emailLogs.find((e) => e.kind === 'PASSWORD_RESET');
        const token = sentToken('reset', email!.toEmail);
        const userId = state.users.find((u: any) => u.email === 'revoke@acme.edu')!.id;
        const res = await service.completePasswordReset({ token, newPassword });
        return { res, userId };
      }

      it('stamps the per-user invalid-before marker so live JWTs stop working', async () => {
        const { res, userId } = await seedAndReset('brand-new-password-2');
        expect(redisMock.markUserTokensInvalid).toHaveBeenCalledWith(userId);
        expect(res.sessionsRevoked).toBe(true);
      });

      it('still completes the reset (and reports it) when the revocation store is down', async () => {
        // The password is already committed at that point — failing the whole
        // request would leave the user unable to reset at all. We report the
        // partial outcome instead of silently claiming clean containment.
        redisMock.markUserTokensInvalid.mockRejectedValueOnce(new Error('redis down'));
        const { res } = await seedAndReset('brand-new-password-3');
        expect(res.ok).toBe(true);
        expect(res.sessionsRevoked).toBe(false);
        expect(state.resets[0].usedAt).toBeInstanceOf(Date);
      });

      it('does NOT revoke when the reset fails (no token consumed, no side effect)', async () => {
        await expect(
          service.completePasswordReset({ token: 'not-a-real-token', newPassword: 'abcdefgh1' }),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(redisMock.markUserTokensInvalid).not.toHaveBeenCalled();
      });
    });

    // The sign-in lockout tells the user to "reset your password"; a reset
    // that left the lock in place sent them straight back to the same refusal.
    describe('a completed reset clears the sign-in lock for that address', () => {
      const NETWORKS = ['198.51.100.7', '2001:db8:1:2::1'];
      async function lockThenReset(slug: string, opts: { complete: boolean }) {
        const email = `locked@${slug}.edu`;
        await service.signup({ districtName: 'Acme', slug, adminEmail: email, password: 'original-password-1' });
        const limiter = new LoginAttemptLimiter(() => redisMock.publisher);
        for (const ip of NETWORKS) {
          for (let i = 0; i < LOGIN_LOCK_AFTER; i++) await limiter.recordFailure(email, ip);
          await expect(limiter.check(email, ip)).rejects.toBeInstanceOf(HttpException);
        }
        await requestReset(email);
        if (opts.complete) {
          await service.completePasswordReset({ token: sentToken('reset', email), newPassword: 'brand-new-password-7' });
        }
        return { email, limiter };
      }

      it('the account can sign in at once after the reset, on every network', async () => {
        const { email, limiter } = await lockThenReset('acme-lock', { complete: true });
        for (const ip of NETWORKS) await expect(limiter.check(email, ip)).resolves.toBeUndefined();
      });

      it('requesting a reset alone does not clear the lock', async () => {
        const { email, limiter } = await lockThenReset('acme-lock-req', { complete: false });
        for (const ip of NETWORKS) await expect(limiter.check(email, ip)).rejects.toBeInstanceOf(HttpException);
      });

      it('a refused reset (bad token) leaves the lock in place', async () => {
        const { email, limiter } = await lockThenReset('acme-lock-bad', { complete: false });
        await expect(
          service.completePasswordReset({ token: 'not-a-real-token', newPassword: 'abcdefgh1' }),
        ).rejects.toBeInstanceOf(BadRequestException);
        for (const ip of NETWORKS) await expect(limiter.check(email, ip)).rejects.toBeInstanceOf(HttpException);
      });

      it('still completes the reset when the lock store is down', async () => {
        const down = new Error('redis down');
        redisMock.publisher = {
          get: async () => { throw down; }, incr: async () => { throw down; }, pexpire: async () => { throw down; },
          set: async () => { throw down; }, pttl: async () => { throw down; }, del: async () => { throw down; },
        };
        await service.signup({ districtName: 'Acme', slug: 'acme-lock-down', adminEmail: 'd@acme-lock-down.edu', password: 'original-password-1' });
        await requestReset('d@acme-lock-down.edu');
        const res = await service.completePasswordReset({ token: sentToken('reset', 'd@acme-lock-down.edu'), newPassword: 'brand-new-password-8' });
        expect(res.ok).toBe(true);
      });
    });

    describe('a reset token is spent exactly once', () => {
      async function seed(slug: string) {
        await service.signup({
          districtName: 'Acme', slug, adminEmail: `once@${slug}.edu`, password: 'original-password-1',
        });
        return `once@${slug}.edu`;
      }

      it('a token another request already spent is refused, and the password is not written twice', async () => {
        const email = await seed('acme-once');
        await requestReset(email);
        const token = sentToken('reset', email);
        // A concurrent completion spends the token between this request's
        // read and its write.
        const client = (prisma as any).client;
        const realUpdateMany = client.passwordResetToken.updateMany;
        client.passwordResetToken.updateMany = async (args: any) => {
          state.resets[0].usedAt = new Date();
          client.passwordResetToken.updateMany = realUpdateMany;
          return realUpdateMany(args);
        };
        const user = state.users.find((u) => u.email === email)!;
        const before = user.passwordHash;

        await expect(
          service.completePasswordReset({ token, newPassword: 'second-writer-pass-1' }),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(user.passwordHash).toBe(before);
        expect(redisMock.markUserTokensInvalid).not.toHaveBeenCalled();
      });

      it('a link that stops working while it is being used is refused, and no password is written', async () => {
        const email = await seed('acme-late');
        await requestReset(email);
        const user = state.users.find((u) => u.email === email)!;
        const before = user.passwordHash;
        // Between the look at the link and the write, the account's address or password changes.
        jest.spyOn((service as any).authService, 'hashPassword').mockImplementationOnce(async () => {
          await expireResetLinks((prisma as any).client, user.id);
          return 'somebody-elses-choice';
        });
        await expect(
          service.completePasswordReset({ token: sentToken('reset', email), newPassword: 'a-late-password-1' }),
        ).rejects.toThrow('This reset link has already been used or has expired.');
        expect(user.passwordHash).toBe(before);
        expect(state.resets[0].usedAt).toBeNull();
      });

      it('a successful reset retires every other outstanding reset link for the account', async () => {
        const email = await seed('acme-siblings');
        await requestReset(email);
        const first = sentToken('reset', email);
        await requestReset(email);
        const second = sentToken('reset', email);
        expect(first).not.toBe(second);
        expect(state.resets).toHaveLength(2);

        await service.completePasswordReset({ token: second, newPassword: 'brand-new-password-9' });
        expect(state.resets.every((r) => r.usedAt instanceof Date)).toBe(true);
        await expect(
          service.completePasswordReset({ token: first, newPassword: 'another-password-9' }),
        ).rejects.toBeInstanceOf(BadRequestException);
      });
    });

    it('rejects an expired reset token', async () => {
      await service.signup({
        districtName: 'Acme',
        slug: 'acme2',
        adminEmail: 'x@acme.edu',
        password: 'original-password',
      });
      await requestReset('x@acme.edu');
      // Force-expire the token in place.
      state.resets[0].expiresAt = new Date(Date.now() - 1_000);
      const email = state.emailLogs.find((e) => e.kind === 'PASSWORD_RESET')!;
      const token = sentToken('reset', email!.toEmail);

      await expect(
        service.completePasswordReset({ token, newPassword: 'a-new-password' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('silently accepts requests for unknown emails (no enumeration)', async () => {
      const result = await requestReset('nobody@nowhere.com');
      expect(result.ok).toBe(true);
      expect(state.resets).toHaveLength(0);
    });

    // 2026-12-25 — an account must not be told apart by how long the answer takes, or by what a
    // failing mail provider or database does to it.
    describe('one answer, at one moment, whatever the address is', () => {
      const ADDRESSES = ['known@acme-same.edu', 'sso@acme-same.edu', 'waiting@acme-same.edu', 'nobody@acme-same.edu'];
      const soon = <T,>(p: Promise<T>) => Promise.race([p, new Promise((r) => setTimeout(r, 500, 'still waiting'))]);

      beforeEach(async () => {
        await service.signup({ districtName: 'Acme', slug: 'acme-same', adminEmail: ADDRESSES[0], password: 'original-password-1' });
        const { tenantId, passwordHash } = state.users[0];
        state.users.push({ id: 'u-sso', tenantId, email: ADDRESSES[1], passwordHash: SSO_PROVISIONED_NO_PASSWORD_HASH, role: 'CONTRIBUTOR', status: 'ACTIVE' });
        state.users.push({ id: 'u-waiting', tenantId, email: ADDRESSES[2], passwordHash, role: 'CONTRIBUTOR', status: 'INVITED' });
      });

      it('nothing an account adds has begun when the answer is given', async () => {
        const log = jest.spyOn((service as any).logger, 'warn');
        const send = jest.spyOn(emailService, 'sendPasswordReset');
        const answers = [];
        for (const address of ADDRESSES) {
          answers.push(await service.requestPasswordReset(address));
          expect({ address, links: state.resets.length, mails: send.mock.calls.length, lines: log.mock.calls.length })
            .toEqual({ address, links: 0, mails: 0, lines: 0 });
          await new Promise((done) => setImmediate(done)); // now it does
          state.resets.length = 0;
          send.mockClear();
          log.mockClear();
        }
        for (const a of answers) expect(a).toEqual(answers[0]);
      });

      it('a mail provider that never answers keeps nobody waiting', async () => {
        jest.spyOn(emailService, 'sendPasswordReset').mockReturnValue(new Promise(() => undefined));
        for (const address of ADDRESSES) {
          expect(await soon(service.requestPasswordReset(address))).toEqual({ ok: true, emailConfigured: expect.any(Boolean) });
        }
      });

      it('a link that cannot be stored changes nothing in the answer, and is on the log without the address', async () => {
        const warn = jest.spyOn((service as any).logger, 'warn');
        const create = jest.spyOn((prisma as any).client.passwordResetToken, 'create').mockRejectedValue(new Error('no connection'));
        const answers = [];
        for (const address of ADDRESSES) answers.push(await requestReset(address));
        for (const a of answers) expect(a).toEqual(answers[0]);
        expect(create).toHaveBeenCalledTimes(2); // the account with a password and the one that waits
        const lines = warn.mock.calls.map((c) => String(c[0]));
        expect(lines.filter((l) => l.includes('no connection'))).toHaveLength(2);
        for (const address of ADDRESSES) expect(lines.join('\n')).not.toContain(address);
      });

      it('a database that cannot be read is told to everybody alike', async () => {
        jest.spyOn((prisma as any).client.user, 'findUnique').mockRejectedValue(new Error('database down'));
        for (const address of ADDRESSES) await expect(service.requestPasswordReset(address)).rejects.toThrow('database down');
      });
    });

    it('ttl is one hour', () => {
      expect(PASSWORD_RESET_TTL_MS).toBe(60 * 60 * 1000);
    });
  });

  describe('invite accept', () => {
    it('accepts an invite and activates the user', async () => {
      // Seed an admin/tenant.
      const signup = await service.signup({
        districtName: 'Acme',
        slug: 'acme3',
        adminEmail: 'admin@acme.edu',
        password: 'admin-password',
      });

      await service.createInvite({
        inviterId: signup.user.id,
        tenantId: signup.user.tenantId,
        email: 'new-teacher@acme.edu',
        role: 'CONTRIBUTOR',
      });

      expect(state.invites).toHaveLength(1);
      expect(state.users.find((u) => u.email === 'new-teacher@acme.edu')?.status).toBe('INVITED');

      const inviteEmail = state.emailLogs.find((e) => e.kind === 'INVITE')!;
      const token = sentToken('invite', inviteEmail!.toEmail);

      const result = await service.acceptInvite({ token, password: 'chosen-password-123' });
      expect(result.access_token).toBe('signed.jwt');
      expect(state.users.find((u) => u.email === 'new-teacher@acme.edu')?.status).toBe('ACTIVE');
      expect(state.invites[0].acceptedAt).toBeInstanceOf(Date);
      expect(state.auditLogs.some((a) => a.action === 'INVITE_ACCEPTED')).toBe(true);
      // No EULA ticked → nothing recorded (the dashboard asks instead).
      expect(state.users.find((u) => u.email === 'new-teacher@acme.edu')?.termsAcceptedVersion).toBeUndefined();
      expect(state.auditLogs.some((a) => a.action === 'TERMS_ACCEPTED')).toBe(false);
    });

    // Launch QA S2 (2026-10-24): an invited teammate was signed straight in
    // and never saw the EULA. The accept-invite form now carries it, and the
    // acceptance lands on THEIR account in the same transaction.
    async function inviteToken(slug: string, email: string) {
      const signup = await service.signup({ districtName: 'Acme', slug, adminEmail: `admin@${slug}.edu`, password: 'admin-password' });
      await service.createInvite({ inviterId: signup.user.id, tenantId: signup.user.tenantId, email, role: 'CONTRIBUTOR' });
      const inviteEmail = state.emailLogs.filter((e) => e.kind === 'INVITE').pop()!;
      return sentToken('invite', inviteEmail!.toEmail);
    }

    it('records the EULA ticked on the form — version, time, and a TERMS_ACCEPTED row saying how and from where', async () => {
      const token = await inviteToken('acme-terms', 'terms@acme.edu');
      await service.acceptInvite({ token, password: 'chosen-password-123', termsVersion: EULA_VERSION, ip: '203.0.113.7', userAgent: 'jest' });
      const row = state.users.find((u) => u.email === 'terms@acme.edu')!;
      expect(row.termsAcceptedVersion).toBe(EULA_VERSION);
      expect(row.termsAcceptedAt).toBeInstanceOf(Date);
      const audit = state.auditLogs.find((a) => a.action === 'TERMS_ACCEPTED')!;
      expect(audit.userId).toBe(row.id);
      expect(JSON.parse(audit.details)).toMatchObject({ document: 'eula', version: EULA_VERSION, method: 'invite', ip: '203.0.113.7' });
    });

    it('an unknown terms version records nothing — never a refusal that strands the invitee', async () => {
      const token = await inviteToken('acme-oldtab', 'oldtab@acme.edu');
      const result = await service.acceptInvite({ token, password: 'chosen-password-123', termsVersion: '0.9' });
      expect(result.access_token).toBe('signed.jwt');
      expect(state.users.find((u) => u.email === 'oldtab@acme.edu')?.termsAcceptedVersion).toBeUndefined();
      expect(state.auditLogs.some((a) => a.action === 'TERMS_ACCEPTED')).toBe(false);
    });

    // ── FAIL-OPEN #6 (recon 2026-09-11) ────────────────────────────────
    // acceptInvite used to pass `skipPolicyGate: true`, which mints a session
    // WITHOUT evaluating the MFA policy. Signup can defend that — a tenant one
    // second old cannot have switched enforcement on. This path cannot: it
    // joins an account to an EXISTING organization, so an admin invited into a
    // tenant that requires two-factor got a full hour of unenforced session
    // handed to them by the act of joining.
    describe('per-tenant MFA enforcement (fail-open #6)', () => {
      /**
       * @param role SCHOOL_ADMIN is the most privileged role a DISTRICT_ADMIN
       *   may invite (the rank table refuses a peer), and it IS in
       *   MFA_REQUIRED_ROLES — so it is the real shape of "an admin joining an
       *   existing organization".
       */
      async function inviteAndAccept(label: string, role: string) {
        const signup = await service.signup({
          districtName: 'Acme', slug: `acme-mfa-${label}`,
          adminEmail: `admin-${label}@acme.edu`, password: 'admin-password',
        });
        const email = `invitee-${label}@acme.edu`;
        await service.createInvite({
          inviterId: signup.user.id,
          tenantId: signup.user.tenantId,
          email,
          role: role as any,
        });
        const mail = state.emailLogs.filter((e) => e.kind === 'INVITE').slice(-1)[0]!;
        const token = sentToken('invite', mail!.toEmail);
        return {
          email,
          tenantId: signup.user.tenantId,
          accept: () => service.acceptInvite({ token, password: 'chosen-password-123' }),
        };
      }

      it('an invited ADMIN joining an ENFORCING tenant gets NO policy-free session', async () => {
        const { tenantId, accept } = await inviteAndAccept('enforcing', 'SCHOOL_ADMIN');
        state.tenants.find((t: any) => t.id === tenantId)!.mfaEnforced = true;

        const res: any = await accept();
        expect(res.access_token).toBeUndefined();
        expect(res.mfaEnrollmentRequired).toBe(true);
        expect(typeof res.mfaToken).toBe('string');
      });

      it('…and the invite still SUCCEEDED — the account is ACTIVE with its own password', async () => {
        // The recovery path, walked: the user signs in at /login with the
        // password they just chose and completes forced enrollment there.
        // The accept-invite page routes them to it.
        const { tenantId, email, accept } = await inviteAndAccept('recovery', 'SCHOOL_ADMIN');
        state.tenants.find((t: any) => t.id === tenantId)!.mfaEnforced = true;
        await accept();
        expect(state.users.find((u) => u.email === email)?.status).toBe('ACTIVE');
        expect(state.auditLogs.some((a) => a.action === 'INVITE_ACCEPTED')).toBe(true);
      });

      it('an invited ADMIN joining an OPTED-OUT tenant gets the normal session', async () => {
        const { tenantId, accept } = await inviteAndAccept('optional', 'SCHOOL_ADMIN');
        state.tenants.find((t: any) => t.id === tenantId)!.mfaEnforced = false;
        const res: any = await accept();
        expect(res.access_token).toBe('signed.jwt');
      });

      it('a CONTRIBUTOR invite is unaffected even in an enforcing tenant (no collateral damage)', async () => {
        const { tenantId, accept } = await inviteAndAccept('contributor', 'CONTRIBUTOR');
        state.tenants.find((t: any) => t.id === tenantId)!.mfaEnforced = true;
        const res: any = await accept();
        expect(res.access_token).toBe('signed.jwt');
      });
    });
  });

  // ─── email-fix #2 (2026-07-03) ────────────────────────────────────
  //
  // Overnight audit finding: sendWelcome runs AFTER the Tenant +
  // DISTRICT_ADMIN User are already committed. An unset RESEND_API_KEY
  // (or a flaky Resend call) makes EmailService throw in production
  // (EmailService's own fail-closed #dispatch behavior — intentional,
  // NOT touched by this fix). Signup must succeed regardless of what
  // the welcome-email side-effect does, otherwise the applicant is
  // stranded with an account that exists but a 500 response (a retry
  // hits "account already exists").
  describe('signup succeeds even when the welcome email fails (email-fix #2)', () => {
    it('returns the normal auth token + creates the tenant/user when sendWelcome throws', async () => {
      jest.spyOn(emailService, 'sendWelcome').mockRejectedValueOnce(new Error('RESEND_API_KEY not set'));

      const result = await service.signup({
        districtName: 'Riverside Unified',
        slug: 'riverside',
        adminEmail: 'admin@riverside.edu',
        password: 'correct-horse-battery',
      });

      expect(result.access_token).toBe('signed.jwt');
      expect(result.user.email).toBe('admin@riverside.edu');
      expect(state.tenants.some((t) => t.slug === 'riverside')).toBe(true);
      expect(state.users.some((u) => u.email === 'admin@riverside.edu')).toBe(true);
    });
  });

  // ─── email-fix #5 (2026-07-03) ────────────────────────────────────
  //
  // Overnight audit finding: sendPasswordReset ran unguarded. The
  // no-enumeration contract requires requestPasswordReset to ALWAYS
  // return {ok:true, emailConfigured} regardless of downstream email
  // behavior -- a Resend hiccup or unset RESEND_API_KEY must not 500
  // this endpoint (which would also leak "this email exists" via the
  // different error path, on top of just being broken).
  describe('password-reset request returns {ok:true} even when the send fails (email-fix #5)', () => {
    it('keeps the no-enumeration contract intact when sendPasswordReset throws', async () => {
      await service.signup({
        districtName: 'Acme',
        slug: 'acme-pwreset',
        adminEmail: 'reset-me@acme.edu',
        password: 'original-password-1',
      });

      jest.spyOn(emailService, 'sendPasswordReset').mockRejectedValueOnce(new Error('Resend 500'));

      const result = await requestReset('reset-me@acme.edu');
      expect(result).toEqual({ ok: true, emailConfigured: expect.any(Boolean) });
      // The token row is still durable even though the send failed.
      expect(state.resets).toHaveLength(1);
    });
  });

  // ─── CLV-03 (2026-09-02) ──────────────────────────────────────────
  //
  // The Clever roster sync creates local accounts with a placeholder
  // `passwordHash` and a comment claiming it "blocks password login". It does
  // block LOGIN (argon2 rejects a non-PHC string) — but it never blocked the
  // public password-reset request, so the holder of that mailbox could simply
  // SET a password. That turns a connected roster feed into a way to mint a
  // standing DISTRICT_ADMIN credential at an address the district controls.
  describe('CLV-03 — an SSO-provisioned account cannot be given a password by reset', () => {
    it('mints NO reset token for a clever-sso-no-password account, and still returns {ok:true}', async () => {
      await service.signup({
        districtName: 'Acme',
        slug: 'acme-clever',
        adminEmail: 'admin@acme-clever.edu',
        password: 'original-password-1',
      });
      // Exactly what CleverService.syncTenant writes for a roster user.
      state.users.push({
        id: 'user-clever-1',
        tenantId: state.tenants[0].id,
        email: 'roster@acme-clever.edu',
        passwordHash: SSO_PROVISIONED_NO_PASSWORD_HASH,
        role: 'DISTRICT_ADMIN',
      });
      const sendSpy = jest.spyOn(emailService, 'sendPasswordReset');

      const result = await requestReset('roster@acme-clever.edu');

      // Same shape as every other branch — no enumeration signal.
      expect(result).toEqual({ ok: true, emailConfigured: expect.any(Boolean) });
      expect(state.resets).toHaveLength(0);
      expect(sendSpy).not.toHaveBeenCalled();
    });

    it('mints NO reset token for an account provisioned from an OIDC assertion (sso:<random> hash)', async () => {
      await service.signup({
        districtName: 'Acme',
        slug: 'acme-oidc',
        adminEmail: 'admin@acme-oidc.edu',
        password: 'original-password-1',
      });
      // The shape SsoService.resolveOrProvisionUser writes.
      state.users.push({
        id: 'user-oidc-1',
        tenantId: state.tenants[0].id,
        email: 'idp@acme-oidc.edu',
        passwordHash: 'sso:k3j4h5:1700000000000',
        role: 'CONTRIBUTOR',
      });
      const sendSpy = jest.spyOn(emailService, 'sendPasswordReset');

      const result = await requestReset('idp@acme-oidc.edu');

      expect(result).toEqual({ ok: true, emailConfigured: expect.any(Boolean) });
      expect(state.resets).toHaveLength(0);
      expect(sendSpy).not.toHaveBeenCalled();
    });

    it('refuses to COMPLETE a reset for an account with no password of its own, even with an outstanding token', async () => {
      await service.signup({
        districtName: 'Acme',
        slug: 'acme-oidc-complete',
        adminEmail: 'admin@acme-oidc-complete.edu',
        password: 'original-password-1',
      });
      state.users.push({
        id: 'user-oidc-2',
        tenantId: state.tenants[0].id,
        email: 'idp2@acme-oidc-complete.edu',
        passwordHash: 'sso:abcdef:1700000000000',
        role: 'CONTRIBUTOR',
      });
      const token = 'outstanding-reset-token-for-idp-account';
      state.resets.push({
        id: 'reset-oidc', userId: 'user-oidc-2', tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + 60_000), usedAt: null, createdAt: new Date(),
      });

      await expect(
        service.completePasswordReset({ token, newPassword: 'attacker-chosen-1' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(state.users.find((u) => u.id === 'user-oidc-2')!.passwordHash).toBe('sso:abcdef:1700000000000');
      expect(state.resets[0].usedAt).toBeNull();
    });

    it('still mints a reset token for a NORMAL password account (the guard is narrow)', async () => {
      await service.signup({
        districtName: 'Acme',
        slug: 'acme-normal',
        adminEmail: 'normal@acme-normal.edu',
        password: 'original-password-1',
      });
      const result = await requestReset('normal@acme-normal.edu');
      expect(result).toEqual({ ok: true, emailConfigured: expect.any(Boolean) });
      expect(state.resets).toHaveLength(1);
    });
  });

  // ─── email-fix #1 + #3 (2026-07-03) ───────────────────────────────
  //
  // Overnight audit finding: createInvite returned
  // `emailDelivered: !!process.env.EMAIL_PROVIDER` -- EMAIL_PROVIDER is
  // an orphan env var referenced nowhere else in the repo, so this flag
  // was ALWAYS false and the invite UI always showed "email isn't
  // configured, copy the link" even when Resend WAS wired up
  // (email-fix #1). Separately, sendUserInvite ran unguarded AFTER the
  // UserInvite + placeholder User were already committed -- a throw
  // there used to 500 the whole request even though the invite row
  // existed, with no way for the admin to recover the link
  // (email-fix #3). Both fixes land in the same block: emailDelivered
  // is now `emailSent && emailService.isConfigured()`.
  describe('invite email side-effects (email-fix #1 + #3)', () => {
    it('returns the copy-link shape (emailDelivered:false + acceptUrl) when sendUserInvite throws, instead of throwing', async () => {
      const signup = await service.signup({
        districtName: 'Acme',
        slug: 'acme-invite-fail',
        adminEmail: 'admin@acme-invite-fail.edu',
        password: 'admin-password',
      });

      jest.spyOn(emailService, 'sendUserInvite').mockRejectedValueOnce(new Error('Resend 500'));

      const result = await service.createInvite({
        inviterId: signup.user.id,
        tenantId: signup.user.tenantId,
        email: 'new-teacher@acme-invite-fail.edu',
        role: 'CONTRIBUTOR',
      });

      // Must NOT throw -- must return the same success shape the happy
      // path uses, with emailDelivered:false so the frontend
      // (settings/page.tsx) renders the copy-the-link fallback UX
      // instead of "Could not send invitation."
      expect(result.emailDelivered).toBe(false);
      expect(result.acceptUrl).toMatch(/\/accept-invite\//);
      // The invite + placeholder user are still durable even though
      // the send failed.
      expect(state.invites).toHaveLength(1);
      expect(state.users.some((u) => u.email === 'new-teacher@acme-invite-fail.edu')).toBe(true);
    });

    it('emailDelivered reflects isConfigured() AND-ed with send success, not the dead EMAIL_PROVIDER env var', async () => {
      const signup = await service.signup({
        districtName: 'Acme',
        slug: 'acme-configured',
        adminEmail: 'admin@acme-configured.edu',
        password: 'admin-password',
      });

      // Simulate "email IS configured" regardless of what env vars are
      // set in the test runner -- isConfigured() is the correct gate,
      // NOT process.env.EMAIL_PROVIDER (referenced nowhere else in the
      // repo and always falsy).
      jest.spyOn(emailService, 'isConfigured').mockReturnValueOnce(true);

      const result = await service.createInvite({
        inviterId: signup.user.id,
        tenantId: signup.user.tenantId,
        email: 'configured-invitee@acme-configured.edu',
        role: 'CONTRIBUTOR',
      });

      expect(result.emailDelivered).toBe(true);

      // And the inverse: isConfigured() false -> emailDelivered false,
      // even though the send itself succeeds (dev-mode log-only dispatch
      // never throws).
      jest.spyOn(emailService, 'isConfigured').mockReturnValueOnce(false);
      const result2 = await service.createInvite({
        inviterId: signup.user.id,
        tenantId: signup.user.tenantId,
        email: 'unconfigured-invitee@acme-configured.edu',
        role: 'CONTRIBUTOR',
      });
      expect(result2.emailDelivered).toBe(false);
    });
  });

  // ─── ACC-09 (2026-08-03) — cross-tenant account hijack ────────────
  //
  // `createUserDirect` / `createInvite` look users up by GLOBAL email and
  // used to reject only when the row was already ACTIVE. A PENDING/INVITED
  // user belonging to ANOTHER tenant fell through: direct-create rewrote
  // their `tenantId` to the caller's tenant (with a caller-chosen password),
  // and invite-create bound a fresh token to the foreign row. `acceptInvite`
  // never checked that the invite's tenant matched the user's, so redeeming
  // the link landed the real invitee inside the attacker's tenant.
  //
  // Self-signup mints a DISTRICT_ADMIN + tenant with no email verification,
  // so the attacking account is free. These tests pin the fix from BOTH
  // ends: refuse to bind a foreign row, and refuse to redeem a mismatched
  // invite.
  describe('ACC-09 — never re-tenant an existing user', () => {
    /** Tenant A (the victim) with one PENDING invitee, plus tenant B (the attacker). */
    async function twoTenantsWithPendingInvitee() {
      const victimAdmin = await service.signup({
        districtName: 'Victim District',
        slug: 'victim',
        adminEmail: 'admin@victim.edu',
        password: 'victim-admin-password',
      });
      await service.createInvite({
        inviterId: victimAdmin.user.id,
        tenantId: victimAdmin.user.tenantId,
        email: 'pending@victim.edu',
        role: 'SCHOOL_ADMIN',
      });
      const attackerAdmin = await service.signup({
        districtName: 'Attacker District',
        slug: 'attacker',
        adminEmail: 'admin@attacker.evil',
        password: 'attacker-admin-password',
      });
      const pending = state.users.find((u) => u.email === 'pending@victim.edu')!;
      expect(pending.status).toBe('INVITED');
      expect(pending.tenantId).toBe(victimAdmin.user.tenantId);
      return { victimAdmin, attackerAdmin, pending };
    }

    it('createUserDirect REFUSES an INVITED user who belongs to another tenant (and leaves their row untouched)', async () => {
      const { victimAdmin, attackerAdmin, pending } = await twoTenantsWithPendingInvitee();
      const originalHash = pending.passwordHash;

      await expect(
        service.createUserDirect({
          inviterId: attackerAdmin.user.id,
          tenantId: attackerAdmin.user.tenantId,
          email: 'pending@victim.edu',
          role: 'CONTRIBUTOR',
          password: 'attacker-chosen-password',
        }),
      ).rejects.toThrow(ConflictException);

      const after = state.users.find((u) => u.email === 'pending@victim.edu')!;
      expect(after.tenantId).toBe(victimAdmin.user.tenantId);
      expect(after.status).toBe('INVITED');
      expect(after.passwordHash).toBe(originalHash);
      expect(state.auditLogs.some((a) => a.action === 'USER_CREATED_DIRECT')).toBe(false);
    });

    it('createInvite REFUSES to bind a fresh invite token to a foreign-tenant user', async () => {
      const { attackerAdmin } = await twoTenantsWithPendingInvitee();
      const invitesBefore = state.invites.length;

      await expect(
        service.createInvite({
          inviterId: attackerAdmin.user.id,
          tenantId: attackerAdmin.user.tenantId,
          email: 'pending@victim.edu',
          role: 'CONTRIBUTOR',
        }),
      ).rejects.toThrow(ConflictException);

      expect(state.invites).toHaveLength(invitesBefore);
    });

    it('createUserDirect refuses to seize a same-tenant PENDING row that OUTRANKS the caller', async () => {
      const districtAdmin = await service.signup({
        districtName: 'Rank District',
        slug: 'rank',
        adminEmail: 'admin@rank.edu',
        password: 'district-admin-password',
      });
      // A pending SCHOOL_ADMIN in this same tenant…
      await service.createInvite({
        inviterId: districtAdmin.user.id,
        tenantId: districtAdmin.user.tenantId,
        email: 'pending-principal@rank.edu',
        role: 'SCHOOL_ADMIN',
      });
      // …created directly by a SCHOOL_ADMIN peer must be refused.
      const peer = await service.createUserDirect({
        inviterId: districtAdmin.user.id,
        tenantId: districtAdmin.user.tenantId,
        email: 'peer@rank.edu',
        role: 'SCHOOL_ADMIN',
        password: 'peer-password-123',
      });

      await expect(
        service.createUserDirect({
          inviterId: peer.id,
          tenantId: districtAdmin.user.tenantId,
          email: 'pending-principal@rank.edu',
          role: 'CONTRIBUTOR',
          password: 'seized-password-123',
        }),
      ).rejects.toThrow();

      expect(state.users.find((u) => u.email === 'pending-principal@rank.edu')!.status).toBe('INVITED');
    });

    it('acceptInvite REJECTS a token whose invite tenant does not match the user tenant', async () => {
      const { attackerAdmin, pending } = await twoTenantsWithPendingInvitee();

      // Simulate an invite minted before this fix (or by any future path that
      // skips createInvite): attacker's tenant, victim's user row.
      const token = 'forged-cross-tenant-token';
      state.invites.push({
        id: 'invite-forged',
        tenantId: attackerAdmin.user.tenantId,
        email: pending.email,
        role: 'CONTRIBUTOR',
        tokenHash: hashToken(token),
        invitedById: attackerAdmin.user.id,
        userId: pending.id,
        expiresAt: new Date(Date.now() + 60_000),
        acceptedAt: null,
      });

      await expect(
        service.acceptInvite({ token, password: 'attacker-chosen-password' }),
      ).rejects.toThrow(BadRequestException);

      const after = state.users.find((u) => u.id === pending.id)!;
      expect(after.status).toBe('INVITED');
      expect(after.tenantId).not.toBe(attackerAdmin.user.tenantId);
    });

    it('the LEGITIMATE invite flow still works end to end (invite → accept → session in the RIGHT tenant)', async () => {
      const admin = await service.signup({
        districtName: 'Happy District',
        slug: 'happy',
        adminEmail: 'admin@happy.edu',
        password: 'admin-password-happy',
      });

      await service.createInvite({
        inviterId: admin.user.id,
        tenantId: admin.user.tenantId,
        email: 'teacher@happy.edu',
        role: 'CONTRIBUTOR',
      });

      const inviteEmail = [...state.emailLogs].reverse().find(
        (e) => e.kind === 'INVITE' && e.toEmail === 'teacher@happy.edu',
      )!;
      const token = sentToken('invite', inviteEmail!.toEmail);

      const result = await service.acceptInvite({ token, password: 'teacher-password-1' });
      expect(result.access_token).toBe('signed.jwt');

      const teacher = state.users.find((u) => u.email === 'teacher@happy.edu')!;
      expect(teacher.status).toBe('ACTIVE');
      expect(teacher.tenantId).toBe(admin.user.tenantId);
    });

    describe('an invitation that changes while it is being accepted', () => {
      const PASSWORD = 'teacher-password-1';
      const GONE = 'This invitation is no longer valid.';
      async function invited() {
        const admin = await service.signup({ districtName: 'Race District', slug: 'race', adminEmail: 'admin@race.edu', password: 'admin-password-race' });
        const send = () =>
          service.createInvite({ inviterId: admin.user.id, tenantId: admin.user.tenantId, email: 'teacher@race.edu', role: 'CONTRIBUTOR' });
        await send();
        const token = sentToken('invite', 'teacher@race.edu');
        const user = state.users.find((u) => u.email === 'teacher@race.edu')!;
        const invite = state.invites.find((i) => i.userId === user.id)!;
        return { send, token, user, invite };
      }
      /** Runs `meanwhile` between the look at the invitation and the write. */
      const acceptWhile = (token: string, meanwhile: () => unknown) => {
        const auth = (service as any).authService as AuthService;
        const hash = auth.hashPassword.bind(auth);
        jest.spyOn(auth, 'hashPassword').mockImplementationOnce(async (password) => {
          await meanwhile();
          return hash(password);
        });
        return service.acceptInvite({ token, password: PASSWORD });
      };

      it.each<[string, (c: Awaited<ReturnType<typeof invited>>) => unknown]>([
        ['sent again: only the newest link counts', (c) => c.send()],
        ['ran out', (c) => { c.invite.expiresAt = new Date(Date.now() - 1); }],
        ['accepted by another request', (c) => { c.invite.acceptedAt = new Date(); }],
        ['no longer bound to this person', (c) => { c.invite.userId = null; }],
        ['the person was switched off', (c) => { c.user.status = 'DISABLED'; }],
        ['the person already has an account', (c) => { c.user.status = 'ACTIVE'; }],
      ])('%s: refused, and nothing is written', async (_, change) => {
        const c = await invited();
        let before = '';
        await expect(acceptWhile(c.token, async () => {
          await change(c);
          before = JSON.stringify([state.users, state.invites, state.auditLogs]);
        })).rejects.toThrow(GONE);
        expect(JSON.stringify([state.users, state.invites, state.auditLogs])).toBe(before);
      });
    });

    it('an owner link is not an invitation: refused on this page, before anything is written', async () => {
      const admin = await service.signup({ districtName: 'Owner District', slug: 'owner', adminEmail: 'admin@owner.edu', password: 'admin-password-owner' });
      const email = `owner-0123456789ab@${STARTER_EMAIL_DOMAIN}`;
      // INVITED here, so that only the address tells the two apart.
      state.users.push({ id: 'owner-1', tenantId: admin.user.tenantId, email, passwordHash: 'x', role: 'DISTRICT_ADMIN', status: 'INVITED', deletedAt: null });
      const token = 'an-owner-link-token';
      state.invites.push({
        id: 'owner-invite', tenantId: admin.user.tenantId, email, role: 'DISTRICT_ADMIN', tokenHash: hashToken(token),
        invitedById: null, userId: 'owner-1', expiresAt: new Date(Date.now() + 60_000), acceptedAt: null,
      });
      const before = JSON.stringify([state.users, state.invites, state.auditLogs]);
      await expect(service.getInvitePreview(token)).rejects.toThrow('This invitation is no longer valid.');
      await expect(service.acceptInvite({ token, password: 'teacher-password-1' })).rejects.toThrow('This invitation is no longer valid.');
      expect(JSON.stringify([state.users, state.invites, state.auditLogs])).toBe(before);
    });

    it('a leftover invite token cannot UN-DISABLE an account the operator just cut off', async () => {
      const admin = await service.signup({
        districtName: 'Fired District',
        slug: 'fired',
        adminEmail: 'admin@fired.edu',
        password: 'admin-password-fired',
      });
      await service.createInvite({
        inviterId: admin.user.id,
        tenantId: admin.user.tenantId,
        email: 'leaver@fired.edu',
        role: 'CONTRIBUTOR',
      });
      const inviteEmail = [...state.emailLogs].reverse().find(
        (e) => e.kind === 'INVITE' && e.toEmail === 'leaver@fired.edu',
      )!;
      const token = sentToken('invite', inviteEmail!.toEmail);

      // The admin sets their password directly (invite email never arrived),
      // then later disables the account — the ORIGINAL token is still unused.
      await service.createUserDirect({
        inviterId: admin.user.id,
        tenantId: admin.user.tenantId,
        email: 'leaver@fired.edu',
        role: 'CONTRIBUTOR',
        password: 'handed-over-password',
      });
      const row = state.users.find((u) => u.email === 'leaver@fired.edu')!;
      row.status = 'DISABLED';

      await expect(
        service.acceptInvite({ token, password: 'back-in-please-1' }),
      ).rejects.toThrow(BadRequestException);
      expect(state.users.find((u) => u.email === 'leaver@fired.edu')!.status).toBe('DISABLED');
    });

    it('the SAME-tenant admin-sets-password recovery path still works on a PENDING row', async () => {
      const admin = await service.signup({
        districtName: 'Recovery District',
        slug: 'recovery',
        adminEmail: 'admin@recovery.edu',
        password: 'admin-password-recov',
      });
      await service.createInvite({
        inviterId: admin.user.id,
        tenantId: admin.user.tenantId,
        email: 'stuck@recovery.edu',
        role: 'CONTRIBUTOR',
      });

      const created = await service.createUserDirect({
        inviterId: admin.user.id,
        tenantId: admin.user.tenantId,
        email: 'stuck@recovery.edu',
        role: 'CONTRIBUTOR',
        password: 'admin-set-password-1',
      });

      expect(created.status).toBe('ACTIVE');
      const row = state.users.find((u) => u.email === 'stuck@recovery.edu')!;
      expect(row.tenantId).toBe(admin.user.tenantId);
      // Launch QA S1 — the admin-set password is temporary here too.
      expect(row).toMatchObject({ mustSetupCredentials: true, setupPasswordOnly: true });
    });
  });

  // 2026-12-25 — lapsed-invitation.ts. An address is unique across the platform
  // and an invitation makes the person's row at once, so an invitation nobody
  // ever used must not hold the address for good.
  describe('an address held by an invitation that ran out in another organisation', () => {
    const EMAIL = 'pat@people.test';
    const inUse = 'A user with that email already exists.';

    /** `first` invited Pat eight days ago and nobody used it; `second` now wants Pat too. */
    async function lapsed(role = 'SCHOOL_ADMIN') {
      const first = await service.signup({ districtName: 'First', slug: 'first-org', adminEmail: 'admin@first.test', password: 'admin-password-123' });
      const second = await service.signup({ districtName: 'Second', slug: 'second-org', adminEmail: 'admin@second.test', password: 'admin-password-123' });
      state.tenants.forEach((t) => { t.mfaEnforced = false; });
      await service.createInvite({ inviterId: first.user.id, tenantId: first.user.tenantId, email: EMAIL, role, firstName: 'Pat' });
      const old = state.users.find((u) => u.email === EMAIL)!;
      const eightDays = 8 * 24 * 60 * 60 * 1000;
      const invite = state.invites[0];
      invite.expiresAt = new Date(invite.expiresAt.getTime() - eightDays);
      state.emailLogs.forEach((e) => { e.createdAt = new Date(e.createdAt.getTime() - eightDays); });
      return { first, second, old, invite, oldToken: sentToken('invite', EMAIL) };
    }
    const inviteBy = (admin: any, over: Row = {}) =>
      service.createInvite({ inviterId: admin.user.id, tenantId: admin.user.tenantId, email: EMAIL, role: 'CONTRIBUTOR', ...over });
    const addBy = (admin: any) =>
      service.createUserDirect({ inviterId: admin.user.id, tenantId: admin.user.tenantId, email: EMAIL, role: 'CONTRIBUTOR', password: 'a-temporary-password-1' });
    /** Everything an answer of "in use" must leave exactly as it was. */
    const snapshot = () => JSON.stringify([state.users, state.invites, state.auditLogs]);

    it('the new organisation invites Pat: a new account of its own, and the old one is retired where it was', async () => {
      const { first, second, old } = await lapsed();
      await expect(inviteBy(second)).resolves.toMatchObject({ email: EMAIL, role: 'CONTRIBUTOR' });

      const pat = state.users.find((u) => u.email === EMAIL)!;
      expect(pat.id).not.toBe(old.id);
      expect(pat).toMatchObject({ tenantId: second.user.tenantId, role: 'CONTRIBUTOR', status: 'INVITED', firstName: null });
      expect(old).toMatchObject({ tenantId: first.user.tenantId, email: `deleted+${old.id}@deleted.local`, status: 'INVITED' });
      expect(old.deletedAt).toBeInstanceOf(Date);
    });

    it('the old link stays dead, and the new one signs Pat in to the new organisation with the new role', async () => {
      const { second, invite, oldToken } = await lapsed();
      await inviteBy(second);
      await expect(service.acceptInvite({ token: oldToken, password: 'a-long-enough-password-1' })).rejects.toThrow('This invitation has expired.');
      // Even a link whose date is still good does not reach a retired account.
      invite.expiresAt = new Date(Date.now() + 60_000);
      await expect(service.acceptInvite({ token: oldToken, password: 'a-long-enough-password-1' })).rejects.toThrow('This invitation is no longer valid.');

      const session: any = await service.acceptInvite({ token: sentToken('invite', EMAIL), password: 'a-long-enough-password-1' });
      expect(session.user).toMatchObject({ email: EMAIL, tenantId: second.user.tenantId, role: 'CONTRIBUTOR' });
    });

    it('an account that is retired while its link is being used stays retired', async () => {
      const { second, old, invite, oldToken } = await lapsed();
      const auth = (service as any).authService as AuthService;
      const hash = auth.hashPassword.bind(auth);
      invite.expiresAt = new Date(Date.now() + 60_000);
      // Between the look at the invitation and the write: it runs out, and the address is given away.
      jest.spyOn(auth, 'hashPassword').mockImplementationOnce(async (password) => {
        invite.expiresAt = new Date(Date.now() - 1);
        await inviteBy(second);
        return hash(password);
      });
      await expect(service.acceptInvite({ token: oldToken, password: 'a-long-enough-password-1' })).rejects.toThrow('This invitation is no longer valid.');
      expect(old).toMatchObject({ status: 'INVITED', email: `deleted+${old.id}@deleted.local` });
      expect(invite.acceptedAt).toBeNull();
      expect(state.auditLogs.some((a) => a.action === 'INVITE_ACCEPTED')).toBe(false);
    });

    it('both organisations have it on record, and neither record names the other', async () => {
      const { first, second, old } = await lapsed();
      const before = state.auditLogs.length;
      await inviteBy(second);
      const rows = state.auditLogs.slice(before).map((a) => ({ ...a, details: JSON.parse(a.details) }));
      expect(rows).toHaveLength(2);
      expect(rows.find((r) => r.tenantId === first.user.tenantId)).toMatchObject({
        action: 'USER_DELETED', targetId: old.id, userId: null,
        details: { email: EMAIL, role: 'SCHOOL_ADMIN', reason: 'invitation_expired' },
      });
      expect(rows.find((r) => r.tenantId === second.user.tenantId)).toMatchObject({
        action: 'USER_INVITED', userId: second.user.id, details: { email: EMAIL, role: 'CONTRIBUTOR', replacedExpiredInvitation: true },
      });
      const [theirs, ours] = [first, second].map((o) => JSON.stringify(rows.find((r) => r.tenantId === o.user.tenantId)));
      for (const mine of [second.user.tenantId, second.user.id]) expect(theirs).not.toContain(`"${mine}"`);
      for (const other of [first.user.tenantId, first.user.id, old.id]) expect(ours).not.toContain(`"${other}"`);
    });

    it('adding Pat with a temporary password works the same way', async () => {
      const { second, old } = await lapsed();
      await expect(addBy(second)).resolves.toMatchObject({ email: EMAIL, status: 'ACTIVE' });
      expect(old.deletedAt).toBeInstanceOf(Date);
      expect(state.users.find((u) => u.email === EMAIL)).toMatchObject({ tenantId: second.user.tenantId, mustSetupCredentials: true });
    });

    it('the first organisation is then told the address is in use, and gets it back once that invitation has run out', async () => {
      const { first, second } = await lapsed();
      await inviteBy(second);
      await expect(inviteBy(first)).rejects.toThrow(inUse);
      state.invites.at(-1)!.expiresAt = new Date(Date.now() - 1);
      await expect(inviteBy(first)).resolves.toMatchObject({ email: EMAIL });
      expect(state.users.find((u) => u.email === EMAIL)!.tenantId).toBe(first.user.tenantId);
    });

    describe('still in use, whoever asks and however', () => {
      const cases: Array<[string, (c: Awaited<ReturnType<typeof lapsed>>) => void]> = [
        ['the invitation has not run out', ({ invite }) => { invite.expiresAt = new Date(Date.now() + 60_000); }],
        ['Pat accepted it and has an account', ({ old, invite }) => { old.status = 'ACTIVE'; invite.acceptedAt = new Date(); }],
        ['Pat accepted it and was then switched off', ({ old, invite }) => { old.status = 'DISABLED'; invite.acceptedAt = new Date(); }],
        ['an invitation is recorded as accepted although the account still waits', ({ invite }) => { invite.acceptedAt = new Date(); }],
        ['the account waits for something other than an invitation', () => { state.invites.length = 0; }],
        ['it is the first owner of a customer VenueOS is setting up', ({ old }) => { old.mustSetupCredentials = true; }],
        ['the organisation that invited Pat has proven the email domain', ({ first }) => {
          state.ssoConfigs.push({ tenantId: first.user.tenantId, allowedEmailDomain: 'People.test', domainVerifiedAt: new Date() });
        }],
        ['a third organisation has proven the email domain', () => {
          state.ssoConfigs.push({ tenantId: 'a-third-organisation', allowedEmailDomain: 'people.test', domainVerifiedAt: new Date() });
        }],
      ];
      it.each(cases)('%s', async (_name, arrange) => {
        const c = await lapsed();
        arrange(c);
        const before = snapshot();
        await expect(inviteBy(c.second)).rejects.toThrow(inUse);
        await expect(addBy(c.second)).rejects.toThrow(inUse);
        expect(snapshot()).toBe(before);
      });

      it('it was another location of the same organisation: its own administrators decide there', async () => {
        const { first, old } = await lapsed();
        state.tenants.push({ id: 'north', name: 'North', slug: 'north', parentId: first.user.tenantId, archivedAt: null });
        old.tenantId = 'north';
        state.invites[0].tenantId = 'north';
        const before = snapshot();
        await expect(inviteBy(first)).rejects.toThrow(inUse);
        expect(snapshot()).toBe(before);
      });
    });

    it.each(['first', 'second'] as const)('both want Pat at the same moment: the one that writes first (the %s) has Pat, the other is told so', async (winner) => {
      const c = await lapsed();
      const invite = { first: () => inviteBy(c.first, { role: 'SCHOOL_ADMIN' }), second: () => inviteBy(c.second) };
      // The other one has passed every check and is about to write when the winner does.
      let write!: () => void;
      const winnerIsDone = new Promise<void>((r) => { write = r; });
      const checksPassed = new Promise<void>((r) => {
        jest.spyOn((service as any).authService, 'hashPassword').mockImplementationOnce(async () => { r(); await winnerIsDone; return 'a-placeholder'; });
      });
      const late = invite[winner === 'first' ? 'second' : 'first']();
      await checksPassed;
      await invite[winner]();
      write();
      await expect(late).rejects.toThrow(inUse);

      const pat = state.users.filter((u) => u.email === EMAIL);
      expect(pat).toHaveLength(1);
      expect(pat[0]).toMatchObject({ tenantId: c[winner].user.tenantId, status: 'INVITED' });
      expect(pat[0].deletedAt ?? null).toBeNull();
      await expect(service.acceptInvite({ token: sentToken('invite', EMAIL), password: 'a-long-enough-password-1' })).resolves.toBeTruthy();
    });

    it('the domain is the new organisation\'s own: it gets its person back', async () => {
      const { second } = await lapsed();
      state.ssoConfigs.push({ tenantId: second.user.tenantId, allowedEmailDomain: 'people.test', domainVerifiedAt: new Date() });
      await expect(inviteBy(second)).resolves.toMatchObject({ email: EMAIL });
    });
  });

  // Launch QA S1 (2026-10-24): "Set password now" — the admin knows this
  // password, so it is TEMPORARY. The account goes through first-login setup
  // (password only — the email is the person's own) at its first sign-in.
  describe('S1 — an admin-set password is temporary', () => {
    it('a new account is created in setup state, password-only, and the audit row says so', async () => {
      const admin = await service.signup({ districtName: 'Temp', slug: 'temp-pass', adminEmail: 'admin@temp.edu', password: 'admin-password' });
      await service.createUserDirect({
        inviterId: admin.user.id,
        tenantId: admin.user.tenantId,
        email: 'pat@temp.edu',
        role: 'CONTRIBUTOR',
        password: 'admin-chosen-1',
      });
      const row = state.users.find((u) => u.email === 'pat@temp.edu')!;
      expect(row).toMatchObject({ status: 'ACTIVE', mustSetupCredentials: true, setupPasswordOnly: true });
      const audit = state.auditLogs.find((a) => a.action === 'USER_CREATED_DIRECT')!;
      expect(JSON.parse(audit.details)).toMatchObject({ method: 'admin-set-password', temporaryPassword: true });
    });
  });

  // 2026-11-18 - two invitations reached the recipients' mail server and were
  // never seen. The administrator could not get the link (it is only returned
  // when the provider refuses the mail) and could not send it again (the
  // second insert hit the unique `user_id`).
  describe('invite again, and the list of pending invitations', () => {
    async function adminWithPendingInvite() {
      const admin = await service.signup({
        districtName: 'Houston Shop', slug: 'houston-shop', adminEmail: 'admin@shop.test', password: 'admin-password-123',
      });
      await service.createInvite({
        inviterId: admin.user.id, tenantId: admin.user.tenantId, email: 'new.person@corp.test', role: 'CONTRIBUTOR',
      });
      // The suite's own spy (beforeEach) records every invitation token as it is mailed.
      const tokens = () => sentTokens.filter((t) => t.kind === 'invite').map((t) => t.token);
      const sendSpy = emailService.sendUserInvite as unknown as jest.Mock;
      return { admin, tokens, sendSpy };
    }

    it('inviting the same pending person again issues a new link, retires the old one and mails it again', async () => {
      const { admin, tokens, sendSpy } = await adminWithPendingInvite();
      const again = await service.createInvite({
        inviterId: admin.user.id, tenantId: admin.user.tenantId, email: 'New.Person@corp.test', role: 'CONTRIBUTOR',
      });
      expect(tokens()).toHaveLength(2);
      expect(tokens()[1]).not.toBe(tokens()[0]);
      expect(again.acceptUrl).toContain(`/accept-invite/${tokens()[1]}`);
      // exactly one invitation row for the person, and it is the new one
      const mine = state.invites.filter((i) => i.email === 'new.person@corp.test');
      expect(mine).toHaveLength(1);
      await expect(service.getInvitePreview(tokens()[0])).rejects.toThrow();
      await expect(service.getInvitePreview(tokens()[1])).resolves.toBeTruthy();
      // one account, still waiting
      expect(state.users.filter((u) => u.email === 'new.person@corp.test')).toHaveLength(1);
      expect(sendSpy).toHaveBeenCalledTimes(2);
      // the audit trail says which one was a re-issue
      const audits = state.auditLogs.filter((a) => a.action === 'USER_INVITED').map((a) => JSON.parse(a.details));
      expect(audits).toHaveLength(2);
      expect(audits[0].reissued).toBeUndefined();
      expect(audits[1].reissued).toBe(true);
    });

    it('the old link cannot be accepted after a re-issue; the new one can', async () => {
      const { admin, tokens } = await adminWithPendingInvite();
      await service.createInvite({
        inviterId: admin.user.id, tenantId: admin.user.tenantId, email: 'new.person@corp.test', role: 'CONTRIBUTOR',
      });
      await expect(service.acceptInvite({ token: tokens()[0], password: 'a-long-enough-password-1' })).rejects.toThrow('Invalid invite link.');
      await expect(service.acceptInvite({ token: tokens()[1], password: 'a-long-enough-password-1' })).resolves.toBeTruthy();
    });

    it('an accepted person cannot be invited again', async () => {
      const { admin, tokens } = await adminWithPendingInvite();
      await service.acceptInvite({ token: tokens()[0], password: 'a-long-enough-password-1' });
      await expect(
        service.createInvite({ inviterId: admin.user.id, tenantId: admin.user.tenantId, email: 'new.person@corp.test', role: 'CONTRIBUTOR' }),
      ).rejects.toThrow('A user with that email already exists.');
    });

    // 2026-12-25 — the mail, the accept page and the audit trail all name the
    // role of the newest invitation; the account must be given that one too.
    describe('with another role', () => {
      const again = (admin: any, role: string, names: { firstName?: string; lastName?: string } = {}) =>
        service.createInvite({ inviterId: admin.user.id, tenantId: admin.user.tenantId, email: 'new.person@corp.test', role, ...names });
      const person = () => state.users.find((u) => u.email === 'new.person@corp.test')!;

      it.each([
        ['lowered', 'SCHOOL_ADMIN', 'RESTRICTED_VIEWER'],
        ['raised', 'CONTRIBUTOR', 'SCHOOL_ADMIN'],
      ])('%s: the account and the first session have the role of the newest invitation', async (_name, first, second) => {
        const { admin, tokens } = await adminWithPendingInvite();
        // This organisation does not require two-step sign-in, so accepting ends in a session.
        state.tenants[0].mfaEnforced = false;
        await again(admin, first);
        expect(person().role).toBe(first);
        await again(admin, second);
        expect(person()).toMatchObject({ role: second, status: 'INVITED' });
        expect((await service.getInvitePreview(tokens().at(-1)!)).role).toBe(second);
        const session: any = await service.acceptInvite({ token: tokens().at(-1)!, password: 'a-long-enough-password-1' });
        expect(session.user.role).toBe(second);
        expect(person()).toMatchObject({ role: second, status: 'ACTIVE' });
      });

      it('names given with it are kept too, and a name that is left out is not erased', async () => {
        const { admin } = await adminWithPendingInvite();
        await again(admin, 'SCHOOL_ADMIN', { firstName: 'Pat', lastName: 'Jones' });
        await again(admin, 'CONTRIBUTOR', { lastName: 'Smith' });
        expect(person()).toMatchObject({ role: 'CONTRIBUTOR', firstName: 'Pat', lastName: 'Smith' });
      });

      it('the audit row says what the role was, only when it changed', async () => {
        const { admin } = await adminWithPendingInvite();
        await again(admin, 'CONTRIBUTOR');
        await again(admin, 'RESTRICTED_VIEWER');
        const rows = state.auditLogs.filter((a) => a.action === 'USER_INVITED').map((a) => JSON.parse(a.details));
        expect(rows.map((r) => [r.role, r.fromRole])).toEqual([
          ['CONTRIBUTOR', undefined], ['CONTRIBUTOR', undefined], ['RESTRICTED_VIEWER', 'CONTRIBUTOR'],
        ]);
      });

      it('both ranks are still checked: neither a role nor a person above the caller', async () => {
        const { admin } = await adminWithPendingInvite();
        const lead = await service.createUserDirect({
          inviterId: admin.user.id, tenantId: admin.user.tenantId, email: 'lead@corp.test', role: 'SCHOOL_ADMIN', password: 'lead-password-123',
        });
        const byLead = (role: string) =>
          service.createInvite({ inviterId: lead.id, tenantId: admin.user.tenantId, email: 'new.person@corp.test', role });
        await expect(byLead('SCHOOL_ADMIN')).rejects.toThrow(/cannot assign role/i);
        expect(person().role).toBe('CONTRIBUTOR');
        await again(admin, 'SCHOOL_ADMIN');
        await expect(byLead('RESTRICTED_VIEWER')).rejects.toThrow(/cannot assign role/i);
        expect(person().role).toBe('SCHOOL_ADMIN');
      });

      it('someone who accepts while they are being invited again keeps their account as it is', async () => {
        const { admin, tokens } = await adminWithPendingInvite();
        const auth = (service as any).authService as AuthService;
        const hash = auth.hashPassword.bind(auth);
        jest.spyOn(auth, 'hashPassword').mockImplementationOnce(async (pw: string) => {
          await service.acceptInvite({ token: tokens()[0], password: 'a-long-enough-password-1' });
          return hash(pw);
        });
        await expect(again(admin, 'RESTRICTED_VIEWER')).rejects.toThrow('A user with that email already exists.');
        expect(person()).toMatchObject({ role: 'CONTRIBUTOR', status: 'ACTIVE' });
        expect(state.auditLogs.filter((a) => a.action === 'USER_INVITED')).toHaveLength(1);
        expect(tokens()).toHaveLength(1);
      });
    });

    it("the invitation mail carries the inviter's name when the account has one", async () => {
      const { admin, sendSpy } = await adminWithPendingInvite();
      expect(sendSpy.mock.calls[0][0].inviterName ?? null).toBeNull();
      const row = state.users.find((u) => u.id === admin.user.id)!;
      row.firstName = 'Pat';
      row.lastName = 'Jones';
      await service.createInvite({
        inviterId: admin.user.id, tenantId: admin.user.tenantId, email: 'second@corp.test', role: 'CONTRIBUTOR',
      });
      expect(sendSpy.mock.calls[1][0].inviterName).toBe('Pat Jones');
    });

    it('lists only this tenant, only people still waiting, with what the provider reported', async () => {
      const { admin, tokens } = await adminWithPendingInvite();
      await service.createInvite({
        inviterId: admin.user.id, tenantId: admin.user.tenantId, email: 'accepted@corp.test', role: 'CONTRIBUTOR',
      });
      await service.acceptInvite({ token: tokens()[1], password: 'a-long-enough-password-1' });
      const other = await service.signup({
        districtName: 'Other Shop', slug: 'other-shop', adminEmail: 'admin@other.test', password: 'admin-password-123',
      });
      await service.createInvite({
        inviterId: other.user.id, tenantId: other.user.tenantId, email: 'theirs@other.test', role: 'CONTRIBUTOR',
      });
      const delivery = jest.spyOn(emailService, 'inviteDelivery').mockResolvedValue({
        status: 'delivered', sentAt: new Date(), checkedAt: new Date('2026-11-18T17:30:00Z'),
      });
      const { invites } = await service.listPendingInvites({ tenantId: admin.user.tenantId });
      expect(invites.map((i) => i.email)).toEqual(['new.person@corp.test']);
      expect(invites[0]).toMatchObject({ role: 'CONTRIBUTOR', delivery: 'delivered', expired: false });
      expect(invites[0].expiresAt.getTime()).toBeGreaterThan(Date.now());
      expect(JSON.stringify(invites)).not.toContain('tokenHash');
      expect(delivery).toHaveBeenCalledTimes(1);
      expect(delivery.mock.calls[0][0]).toMatchObject({ to: 'new.person@corp.test', refresh: true });
      const theirs = await service.listPendingInvites({ tenantId: other.user.tenantId });
      expect(theirs.invites.map((i) => i.email)).toEqual(['theirs@other.test']);
    });

    it('a person who is no longer waiting is not listed, even with an unaccepted invitation row', async () => {
      const { admin } = await adminWithPendingInvite();
      await service.createInvite({
        inviterId: admin.user.id, tenantId: admin.user.tenantId, email: 'given-a-password@corp.test', role: 'CONTRIBUTOR',
      });
      await service.createInvite({
        inviterId: admin.user.id, tenantId: admin.user.tenantId, email: 'removed@corp.test', role: 'CONTRIBUTOR',
      });
      // one was then set up directly by an administrator, one was removed
      state.users.find((u) => u.email === 'given-a-password@corp.test')!.status = 'ACTIVE';
      state.users.find((u) => u.email === 'removed@corp.test')!.deletedAt = new Date();
      expect(state.invites.filter((i) => i.acceptedAt === null)).toHaveLength(3);
      jest.spyOn(emailService, 'inviteDelivery').mockResolvedValue({ status: 'sent', sentAt: null, checkedAt: null });
      const { invites } = await service.listPendingInvites({ tenantId: admin.user.tenantId });
      expect(invites.map((i) => i.email)).toEqual(['new.person@corp.test']);
    });

    it('only the newest few pending invitations may ask the provider in one load', async () => {
      const { admin } = await adminWithPendingInvite();
      for (let n = 0; n < PENDING_INVITES_REFRESH_MAX + 2; n++) {
        await service.createInvite({
          inviterId: admin.user.id, tenantId: admin.user.tenantId, email: `p${n}@corp.test`, role: 'CONTRIBUTOR',
        });
      }
      const delivery = jest.spyOn(emailService, 'inviteDelivery').mockResolvedValue({ status: 'sent', sentAt: null, checkedAt: null });
      const { invites } = await service.listPendingInvites({ tenantId: admin.user.tenantId });
      expect(invites).toHaveLength(PENDING_INVITES_REFRESH_MAX + 3);
      const flags = delivery.mock.calls.map((c) => c[0].refresh);
      expect(flags.filter((f) => f === true)).toHaveLength(PENDING_INVITES_REFRESH_MAX);
      expect(flags.filter((f) => f === false)).toHaveLength(3);
    });

    // 2026-12-25 — a link (or a temporary password) signs in to every location
    // the person was given, so for someone with another location it is an
    // organisation admin's to hand out.
    describe('a person still waiting who was also given another location', () => {
      async function waitingWithAnotherLocation() {
        const { admin, tokens, sendSpy } = await adminWithPendingInvite();
        // A location admin of the same tenant, and the waiting person's other location.
        const lead = await service.createUserDirect({
          inviterId: admin.user.id, tenantId: admin.user.tenantId, email: 'lead@corp.test', role: 'SCHOOL_ADMIN', password: 'lead-password-123',
        });
        const person = state.users.find((u) => u.email === 'new.person@corp.test')!;
        state.grants.push({ userId: person.id, tenantId: 'another-location' });
        const invite = (inviterId: string) =>
          service.createInvite({ inviterId, tenantId: admin.user.tenantId, email: 'new.person@corp.test', role: 'CONTRIBUTOR' });
        return { admin, lead, person, tokens, sendSpy, invite };
      }
      const refused = { status: 403, response: { code: 'USER_HAS_OTHER_LOCATIONS' } };

      it('a location admin cannot send it again: no new link, no mail, and the link they have keeps working', async () => {
        const { lead, tokens, sendSpy, invite } = await waitingWithAnotherLocation();
        await expect(invite(lead.id)).rejects.toMatchObject(refused);
        expect(sendSpy).toHaveBeenCalledTimes(1);
        await expect(service.acceptInvite({ token: tokens()[0], password: 'a-long-enough-password-1' })).resolves.toBeTruthy();
      });

      it('a location admin cannot set a temporary password for them either', async () => {
        const { admin, lead, person } = await waitingWithAnotherLocation();
        const before = { ...person };
        await expect(service.createUserDirect({
          inviterId: lead.id, tenantId: admin.user.tenantId, email: 'new.person@corp.test', role: 'CONTRIBUTOR', password: 'a-temporary-password-1',
        })).rejects.toMatchObject(refused);
        expect(person).toEqual(before);
      });

      it('an organisation admin does both', async () => {
        const { admin, tokens, invite } = await waitingWithAnotherLocation();
        await expect(invite(admin.user.id)).resolves.toMatchObject({ email: 'new.person@corp.test' });
        expect(tokens()).toHaveLength(2);
        await expect(service.createUserDirect({
          inviterId: admin.user.id, tenantId: admin.user.tenantId, email: 'new.person@corp.test', role: 'CONTRIBUTOR', password: 'a-temporary-password-1',
        })).resolves.toMatchObject({ status: 'ACTIVE' });
      });

      it('a location admin still invites, and invites again, everyone whose only location is their own', async () => {
        const { admin, lead, sendSpy } = await waitingWithAnotherLocation();
        const mine = (email: string) => service.createInvite({ inviterId: lead.id, tenantId: admin.user.tenantId, email, role: 'CONTRIBUTOR' });
        await expect(mine('mine@corp.test')).resolves.toMatchObject({ email: 'mine@corp.test' });
        const person = state.users.find((u) => u.email === 'mine@corp.test')!;
        state.grants.push({ userId: person.id, tenantId: admin.user.tenantId });
        await expect(mine('mine@corp.test')).resolves.toMatchObject({ email: 'mine@corp.test' });
        expect(sendSpy).toHaveBeenCalledTimes(3);
      });
    });

    // 2026-12-25 — invite-limits.ts: an invitation is a mail in somebody's inbox.
    describe('how many may go out', () => {
      const HOUR = 60 * 60 * 1000;
      const DAY = 24 * HOUR;
      /** Move everything that has been sent so far into the past. */
      const age = (ms: number) =>
        [...state.emailLogs, ...state.auditLogs].forEach((r) => { r.createdAt = new Date(r.createdAt.getTime() - ms); });
      const invite = (admin: any, email = 'new.person@corp.test', tenantId = admin.user.tenantId) =>
        service.createInvite({ inviterId: admin.user.id, tenantId, email, role: 'CONTRIBUTOR' });
      const addressLimit = { status: 429, response: { code: 'INVITE_ADDRESS_LIMIT' } };
      const dailyLimit = { status: 429, response: { code: 'INVITE_ORG_DAILY_LIMIT' } };

      it('the first mail and "Send again" twice go out; a fourth in the same hour is refused and the link they have keeps working', async () => {
        const { admin, tokens, sendSpy } = await adminWithPendingInvite();
        await expect(invite(admin)).resolves.toBeTruthy();
        await expect(invite(admin)).resolves.toBeTruthy();
        const row = { ...state.invites[0] };
        const audits = state.auditLogs.length;

        await expect(invite(admin)).rejects.toMatchObject(addressLimit);

        expect(sendSpy).toHaveBeenCalledTimes(3);
        expect(state.invites).toEqual([row]);
        expect(state.auditLogs).toHaveLength(audits);
        await expect(service.acceptInvite({ token: tokens()[2], password: 'a-long-enough-password-1' })).resolves.toBeTruthy();
      });

      it('an hour later it can be sent again', async () => {
        const { admin } = await adminWithPendingInvite();
        await invite(admin);
        await invite(admin);
        age(HOUR - 60_000);
        await expect(invite(admin)).rejects.toMatchObject(addressLimit);
        age(2 * 60_000);
        await expect(invite(admin)).resolves.toBeTruthy();
      });

      it('somebody else can be invited meanwhile', async () => {
        const { admin } = await adminWithPendingInvite();
        await invite(admin);
        await invite(admin);
        await expect(invite(admin)).rejects.toMatchObject(addressLimit);
        await expect(invite(admin, 'another@corp.test')).resolves.toMatchObject({ email: 'another@corp.test' });
      });

      it('the limit is the address\'s: removing the person does not start it again', async () => {
        const { admin } = await adminWithPendingInvite();
        for (let n = 0; n < 2; n++) {
          const person = state.users.find((u) => u.email === 'new.person@corp.test')!;
          Object.assign(person, { deletedAt: new Date(), email: `deleted+${person.id}@deleted.local` });
          await expect(invite(admin)).resolves.toBeTruthy();
        }
        const person = state.users.find((u) => u.email === 'new.person@corp.test')!;
        Object.assign(person, { deletedAt: new Date(), email: `deleted+${person.id}@deleted.local` });
        await expect(invite(admin)).rejects.toMatchObject(addressLimit);
        expect(state.users.some((u) => u.email === 'new.person@corp.test')).toBe(false);
      });

      it('requests that arrive together are counted one after the other', async () => {
        const { admin, tokens, sendSpy } = await adminWithPendingInvite();
        const answers = await Promise.allSettled(Array.from({ length: 8 }, () => invite(admin)));
        expect(answers.filter((a) => a.status === 'fulfilled')).toHaveLength(2);
        for (const a of answers) if (a.status === 'rejected') expect(a.reason).toMatchObject(addressLimit);
        expect(sendSpy).toHaveBeenCalledTimes(3);
        // The link that works is one that was mailed.
        expect(tokens().map(hashToken)).toContain(state.invites[0].tokenHash);
      });

      it('an organisation has a daily limit, all its locations together, and another organisation has its own', async () => {
        process.env.INVITES_PER_ORG_PER_DAY = '3';
        try {
          const { admin } = await adminWithPendingInvite();
          state.tenants.push({ id: 'north', name: 'North', slug: 'north', parentId: admin.user.tenantId, archivedAt: null, createdAt: new Date() });
          await invite(admin, 'a@corp.test', 'north');
          await invite(admin, 'b@corp.test');
          await expect(invite(admin, 'c@corp.test')).rejects.toMatchObject(dailyLimit);
          await expect(invite(admin, 'c@corp.test', 'north')).rejects.toMatchObject(dailyLimit);
          expect(state.users.some((u) => u.email === 'c@corp.test')).toBe(false);

          const other = await service.signup({ districtName: 'Other', slug: 'other-org', adminEmail: 'admin@other.test', password: 'admin-password-123' });
          await expect(invite(other, 'd@other.test')).resolves.toBeTruthy();

          age(DAY);
          await expect(invite(admin, 'c@corp.test')).resolves.toBeTruthy();
        } finally {
          delete process.env.INVITES_PER_ORG_PER_DAY;
        }
      });

      it('a caller who may not invite this person gets the answer they always got', async () => {
        const { admin } = await adminWithPendingInvite();
        await invite(admin);
        await invite(admin);
        const other = await service.signup({ districtName: 'Other', slug: 'other-org', adminEmail: 'admin@other.test', password: 'admin-password-123' });
        await expect(invite(other)).rejects.toThrow('A user with that email already exists.');
      });
    });

    it('an expired pending invitation is listed as expired, so it can be sent again', async () => {
      const { admin } = await adminWithPendingInvite();
      state.invites[0].expiresAt = new Date(Date.now() - 1000);
      jest.spyOn(emailService, 'inviteDelivery').mockResolvedValue({ status: 'unknown', sentAt: null, checkedAt: null });
      const { invites } = await service.listPendingInvites({ tenantId: admin.user.tenantId });
      expect(invites[0].expired).toBe(true);
    });
  });
});
