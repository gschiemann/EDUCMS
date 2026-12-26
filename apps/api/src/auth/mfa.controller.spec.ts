/**
 * Unit tests for the MFA controller — verifies the core security
 * properties listed in the audit ticket (P0-4):
 *
 *   - enroll generates a secret + valid otpauth URL
 *   - verify accepts a valid TOTP code, rejects an invalid one
 *   - backup codes are exactly 10 entries, each exactly 8 chars
 *   - disable requires password re-auth
 *   - challenge consumes backup codes (single-use)
 *
 * Tests are unit-level — Prisma + JwtService + AuthService are
 * mocked. The TOTP / cipher logic is tested through the controller
 * surface, with the totp module's deterministic `nowMs` parameter
 * threaded via spies where needed.
 */
import { Test, TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { UnauthorizedException, BadRequestException, ForbiddenException } from '@nestjs/common';
import * as argon2 from 'argon2';

import { MfaController } from './mfa.controller';
import { MfaRateLimiter } from './mfa-rate-limiter';
import { JwtAuthGuard } from './jwt-auth.guard';
import { AuthService } from './auth.service';
import { PrismaService } from '../prisma/prisma.service';
import { cryptoPlatformConfig } from './crypto.config';
import {
  generateTotpSecret,
  verifyTotpCode,
  buildOtpauthUrl,
  generateBackupCodes,
  TotpInternals,
  base32Decode,
} from './totp';
import { sealMfaSecret } from './mfa-secret-cipher';
import { MFA_CHALLENGE_PURPOSE } from './mfa-challenge-token';

// Use a deterministic secret + master key for tests so the cipher
// round-trip is reproducible.
process.env.DEVICE_SECRET_KEY =
  process.env.DEVICE_SECRET_KEY ||
  // 64 hex chars = 32 bytes. Pinned for reproducibility; never used
  // outside test scope.
  '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

interface FakeUser {
  id: string;
  email: string;
  tenantId: string;
  role: string;
  canTriggerPanic: boolean;
  mfaRequired: boolean;
  passwordHash: string;
  firstName: string | null;
  lastName: string | null;
  mfaTotpSecret: string | null;
  mfaTotpVerifiedAt: Date | null;
  mfaBackupCodes: any;
  /**
   * The joined tenant policy row (2026-09-11). Defaults to ENFORCED because
   * that is what every tenant alive when per-tenant enforcement shipped was
   * backfilled to — a test fixture that defaulted to "optional" would be a
   * softer world than production and would hide exactly the regressions this
   * file exists to catch.
   */
  tenant: { mfaEnforced?: boolean | null; archivedAt?: Date | null } | null;
  deletedAt?: Date | null;
  status?: string | null;
}

function makeUser(overrides: Partial<FakeUser> = {}): FakeUser {
  return {
    id: 'user-1',
    email: 'user@example.com',
    tenantId: 'tenant-1',
    role: 'SCHOOL_ADMIN',
    canTriggerPanic: false,
    mfaRequired: false,
    passwordHash: '', // filled in by individual tests as needed
    firstName: null,
    lastName: null,
    mfaTotpSecret: null,
    mfaTotpVerifiedAt: null,
    mfaBackupCodes: null,
    tenant: { mfaEnforced: true },
    ...overrides,
  };
}

describe('MfaController', () => {
  let controller: MfaController;
  let prisma: {
    client: {
      user: {
        findUnique: jest.Mock;
        update: jest.Mock;
        updateMany: jest.Mock;
      };
      auditLog: {
        create: jest.Mock;
        findFirst: jest.Mock;
      };
    };
  };
  let jwt: { signAsync: jest.Mock; sign: jest.Mock; verifyAsync: jest.Mock };
  let auth: { login: jest.Mock };

  // Stable timestamp for TOTP verification — tests pin time so the
  // generated code is reproducible.
  const FIXED_NOW = 1_700_000_000_000;

  beforeEach(async () => {
    prisma = {
      client: {
        user: {
          findUnique: jest.fn(),
          update: jest.fn().mockResolvedValue({}),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        auditLog: {
          create: jest.fn().mockResolvedValue({}),
          findFirst: jest.fn().mockResolvedValue(null),
        },
      },
    };
    jwt = {
      signAsync: jest.fn().mockResolvedValue('signed-token'),
      sign: jest.fn().mockReturnValue('signed-token'),
      verifyAsync: jest.fn(),
    };
    auth = {
      login: jest.fn().mockResolvedValue({
        access_token: 'final-jwt',
        user: { id: 'user-1' },
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MfaController,
        MfaRateLimiter,
        { provide: PrismaService, useValue: prisma },
        { provide: JwtService, useValue: jwt },
        { provide: AuthService, useValue: auth },
      ],
    })
      // We call the controller methods directly in these tests (no
      // HTTP layer), so the guard is never consulted — but Nest tries
      // to construct it for the metadata graph anyway. Override with
      // a stub that always allows the request through.
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<MfaController>(MfaController);
  });

  // ---- enroll ------------------------------------------------------

  describe('enroll', () => {
    // Who may start is `mfa-enroll-confirm.spec.ts`.
    const password = 'horse-battery-staple';

    it('returns a base32 secret + valid otpauth URL', async () => {
      prisma.client.user.findUnique.mockResolvedValue(
        makeUser({ passwordHash: await argon2.hash(password, cryptoPlatformConfig) }),
      );
      const req = { user: { id: 'user-1' } } as any;
      const out = await controller.enroll({ password }, req);

      expect(out.secret).toMatch(/^[A-Z2-7]+$/);
      expect(out.secret.length).toBeGreaterThanOrEqual(16);
      expect(out.otpauthUrl).toMatch(/^otpauth:\/\/totp\/VenueOS:user%40example\.com\?/);
      expect(out.otpauthUrl).toContain('secret=');
      expect(out.otpauthUrl).toContain('issuer=VenueOS');
      expect(out.otpauthUrl).toContain('algorithm=SHA1');
      expect(out.otpauthUrl).toContain('digits=6');
      expect(out.otpauthUrl).toContain('period=30');

      // Persisted as a SEALED blob (base64), not the raw secret.
      const update = prisma.client.user.updateMany.mock.calls[0][0];
      expect(update.where).toEqual({ id: 'user-1', mfaTotpVerifiedAt: null });
      expect(update.data.mfaTotpSecret).toBeTruthy();
      expect(update.data.mfaTotpSecret).not.toBe(out.secret); // encrypted
      // Audit log entry written.
      expect(prisma.client.auditLog.create).toHaveBeenCalled();
      const audit = prisma.client.auditLog.create.mock.calls[0][0].data;
      expect(audit.action).toBe('mfa.enroll_started');
    });

    it('refuses enrollment when MFA is already verified', async () => {
      prisma.client.user.findUnique.mockResolvedValue(
        makeUser({ mfaTotpVerifiedAt: new Date() }),
      );
      const req = { user: { id: 'user-1' } } as any;
      await expect(controller.enroll({ password }, req)).rejects.toThrow(BadRequestException);
    });

    it('requires an authenticated request', async () => {
      const req = { user: null } as any;
      await expect(controller.enroll({ password }, req)).rejects.toThrow(UnauthorizedException);
    });
  });

  // ---- verify ------------------------------------------------------

  describe('verify', () => {
    it('accepts a valid TOTP code and issues 10 backup codes of 8 chars', async () => {
      const { secretBase32 } = generateTotpSecret();
      prisma.client.user.findUnique.mockResolvedValue(
        makeUser({
          mfaTotpSecret: sealMfaSecret(secretBase32),
          mfaTotpVerifiedAt: null,
        }),
      );

      // Build the current code from the secret.
      const code = computeTotpCodeForSecret(secretBase32, FIXED_NOW);
      jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW);

      const req = { user: { id: 'user-1' } } as any;
      const out = await controller.verify({ code }, req);

      expect(out.success).toBe(true);
      expect(out.backupCodes).toHaveLength(10);
      for (const bc of out.backupCodes) {
        expect(bc).toMatch(/^[A-Z2-7]{8}$/);
      }
      // Persistence: mfaTotpVerifiedAt set + backup codes stored as
      // an array of { hash, createdAt } objects.
      const update = prisma.client.user.updateMany.mock.calls[0][0];
      expect(update.data.mfaTotpVerifiedAt).toBeInstanceOf(Date);
      expect(update.data.mfaBackupCodes).toHaveLength(10);
      for (const entry of update.data.mfaBackupCodes) {
        expect(entry.hash).toMatch(/^\$argon2id\$/);
      }
      // Audit log: success.
      const audits = prisma.client.auditLog.create.mock.calls.map(
        (c: any[]) => c[0].data.action,
      );
      expect(audits).toContain('mfa.enabled');
    });

    it('rejects an invalid TOTP code', async () => {
      const { secretBase32 } = generateTotpSecret();
      prisma.client.user.findUnique.mockResolvedValue(
        makeUser({
          mfaTotpSecret: sealMfaSecret(secretBase32),
          mfaTotpVerifiedAt: null,
        }),
      );
      jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW);
      const req = { user: { id: 'user-1' } } as any;
      await expect(controller.verify({ code: '000000' }, req)).rejects.toThrow(
        ForbiddenException,
      );
      expect(prisma.client.user.update).not.toHaveBeenCalled();
      expect(prisma.client.user.updateMany).not.toHaveBeenCalled();
    });

    it('refuses if no enrollment exists', async () => {
      prisma.client.user.findUnique.mockResolvedValue(makeUser());
      const req = { user: { id: 'user-1' } } as any;
      await expect(controller.verify({ code: '123456' }, req)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('refuses if MFA is already verified', async () => {
      const { secretBase32 } = generateTotpSecret();
      prisma.client.user.findUnique.mockResolvedValue(
        makeUser({
          mfaTotpSecret: sealMfaSecret(secretBase32),
          mfaTotpVerifiedAt: new Date(),
        }),
      );
      const req = { user: { id: 'user-1' } } as any;
      await expect(controller.verify({ code: '123456' }, req)).rejects.toThrow(
        BadRequestException,
      );
    });
  });

  // ---- disable -----------------------------------------------------

  describe('disable', () => {
    it('requires password re-auth — rejects bad password', async () => {
      const passwordHash = await argon2.hash('correctpw', cryptoPlatformConfig);
      prisma.client.user.findUnique.mockResolvedValue(
        makeUser({ passwordHash, mfaTotpVerifiedAt: new Date() }),
      );
      const req = { user: { id: 'user-1' } } as any;
      await expect(controller.disable({ password: 'wrongpw' }, req)).rejects.toThrow(
        ForbiddenException,
      );
      expect(prisma.client.user.update).not.toHaveBeenCalled();
      expect(prisma.client.user.updateMany).not.toHaveBeenCalled();
    });

    it('clears all MFA columns with correct password when the policy does not require it', async () => {
      const passwordHash = await argon2.hash('correctpw', cryptoPlatformConfig);
      prisma.client.user.findUnique.mockResolvedValue(
        makeUser({
          passwordHash,
          // The tenant has opted out, so a SCHOOL_ADMIN is no longer covered
          // by the derived policy and MAY turn their own factor off.
          tenant: { mfaEnforced: false },
          mfaTotpSecret: 'sealed-blob',
          mfaTotpVerifiedAt: new Date(),
          mfaBackupCodes: [{ hash: 'h', createdAt: 'x' }],
        }),
      );
      const req = { user: { id: 'user-1' } } as any;
      const out = await controller.disable({ password: 'correctpw' }, req);
      expect(out.success).toBe(true);
      const update = prisma.client.user.update.mock.calls[0][0];
      expect(update.data.mfaTotpSecret).toBeNull();
      expect(update.data.mfaTotpVerifiedAt).toBeNull();
      expect(update.data.mfaBackupCodes).toBeNull();
      const audits = prisma.client.auditLog.create.mock.calls.map(
        (c: any[]) => c[0].data.action,
      );
      expect(audits).toContain('mfa.disabled');
    });

    // ── FAIL-OPEN #4 (recon 2026-09-11) ────────────────────────────────
    // This route used to consult NO policy at all: a correct password plus a
    // session removed a second factor the organization requires. Its select
    // did not even load `role` / `canTriggerPanic` / `mfaRequired`, so it
    // COULD not have. Each case below fails without the policy check.
    describe('refuses to remove a factor the policy still requires', () => {
      async function attemptDisable(user: Partial<FakeUser>) {
        const passwordHash = await argon2.hash('correctpw', cryptoPlatformConfig);
        prisma.client.user.findUnique.mockResolvedValue(
          makeUser({ passwordHash, mfaTotpSecret: 'sealed', mfaTotpVerifiedAt: new Date(), ...user }),
        );
        return controller.disable({ password: 'correctpw' }, { user: { id: 'user-1' } } as any);
      }

      it('a SCHOOL_ADMIN in an ENFORCING tenant is refused — password is not an opt-out', async () => {
        await expect(attemptDisable({ role: 'SCHOOL_ADMIN', tenant: { mfaEnforced: true } }))
          .rejects.toMatchObject({ response: { code: 'MFA_REQUIRED_BY_POLICY' } });
        expect(prisma.client.user.update).not.toHaveBeenCalled();
      });

      it('the refusal is audited, so an attempt is visible', async () => {
        await expect(attemptDisable({ tenant: { mfaEnforced: true } })).rejects.toThrow();
        const audits = prisma.client.auditLog.create.mock.calls.map((c: any[]) => c[0].data.action);
        expect(audits).toContain('mfa.disable_refused');
      });

      it('the PER-USER override survives an optional tenant (ACC-03 is not weakened)', async () => {
        await expect(
          attemptDisable({
            role: 'CONTRIBUTOR',
            mfaRequired: true,
            tenant: { mfaEnforced: false },
          }),
        ).rejects.toMatchObject({ response: { code: 'MFA_REQUIRED_BY_POLICY' } });
      });

      it('FAILS CLOSED when the tenant row was not loaded at all', async () => {
        // The exact shape of the fail-open the recon named: a narrow select
        // that never joined the tenant. `undefined` must read as ENFORCE.
        await expect(attemptDisable({ tenant: null })).rejects.toMatchObject({
          response: { code: 'MFA_REQUIRED_BY_POLICY' },
        });
      });

      it('a CONTRIBUTOR the policy does not cover keeps self-service, even in an enforcing tenant', async () => {
        const out = await attemptDisable({ role: 'CONTRIBUTOR', tenant: { mfaEnforced: true } });
        expect(out.success).toBe(true);
      });
    });
  });

  // ---- challenge ---------------------------------------------------

  describe('challenge', () => {
    it('finalizes login on valid TOTP code', async () => {
      const { secretBase32 } = generateTotpSecret();
      const user = makeUser({
        mfaTotpSecret: sealMfaSecret(secretBase32),
        mfaTotpVerifiedAt: new Date(),
      });
      prisma.client.user.findUnique.mockResolvedValue(user);
      jwt.verifyAsync.mockResolvedValue({
        sub: 'user-1',
        purpose: MFA_CHALLENGE_PURPOSE,
        rememberMe: true,
      });
      jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW);
      const code = computeTotpCodeForSecret(secretBase32, FIXED_NOW);

      const out = await controller.challenge({ mfaToken: 't', code });
      expect(out).toEqual({ access_token: 'final-jwt', user: { id: 'user-1' } });
      // SEC-008: the third argument is not cosmetic. `mfaAlreadySatisfied`
      // tells AuthService.login the factor was proven in THIS request; without
      // it the role-derived policy re-challenges the user it just verified,
      // which is a permanent login loop for every admin.
      expect(auth.login).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'user-1' }),
        true,
        { mfaAlreadySatisfied: true },
      );
    });

    it('rejects an invalid TOTP code', async () => {
      const { secretBase32 } = generateTotpSecret();
      prisma.client.user.findUnique.mockResolvedValue(
        makeUser({
          mfaTotpSecret: sealMfaSecret(secretBase32),
          mfaTotpVerifiedAt: new Date(),
        }),
      );
      jwt.verifyAsync.mockResolvedValue({
        sub: 'user-1',
        purpose: MFA_CHALLENGE_PURPOSE,
      });
      await expect(
        controller.challenge({ mfaToken: 't', code: '000000' }),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('rejects an mfaToken without the right purpose claim', async () => {
      jwt.verifyAsync.mockResolvedValue({
        sub: 'user-1',
        purpose: 'something_else',
      });
      await expect(
        controller.challenge({ mfaToken: 't', code: '123456' }),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('consumes a backup code on use (single-use)', async () => {
      const plainCode = 'ABCDEFGH';
      const hash = await argon2.hash(plainCode, cryptoPlatformConfig);
      const otherHash = await argon2.hash('UNUSED11', cryptoPlatformConfig);
      const storedCodes = [
        { hash, createdAt: '2026-01-01T00:00:00Z' },
        { hash: otherHash, createdAt: '2026-01-01T00:00:00Z' },
      ];
      prisma.client.user.findUnique.mockResolvedValue(
        makeUser({
          mfaTotpSecret: sealMfaSecret(generateTotpSecret().secretBase32),
          mfaTotpVerifiedAt: new Date(),
          mfaBackupCodes: storedCodes,
        }),
      );
      jwt.verifyAsync.mockResolvedValue({
        sub: 'user-1',
        purpose: MFA_CHALLENGE_PURPOSE,
      });

      const out = await controller.challenge({
        mfaToken: 't',
        backupCode: plainCode,
      });
      expect(out).toEqual({ access_token: 'final-jwt', user: { id: 'user-1' } });
      // The consumed code should be REMOVED from the stored array.
      const update = prisma.client.user.updateMany.mock.calls[0][0];
      const remaining = update.data.mfaBackupCodes as Array<{ hash: string }>;
      expect(remaining).toHaveLength(1);
      expect(remaining[0].hash).toBe(otherHash);
    });

    // ── THE LOST-PHONE PATH FOR A PASSKEY-ONLY USER (2026-09-21) ──────────
    // Found by the lead's end-to-end run, not by a unit test: the guard read
    // `mfaTotpVerifiedAt` alone, so someone who kept only a passkey and then
    // lost the device was answered MFA_NOT_ENABLED with a valid recovery code
    // in hand. A lockout, on the one path that exists to prevent lockouts.
    it('a PASSKEY-ONLY user (no authenticator app) gets in with a backup code, and it is consumed', async () => {
      const plainCode = 'ABCDEFGH';
      const hash = await argon2.hash(plainCode, cryptoPlatformConfig);
      const otherHash = await argon2.hash('UNUSED11', cryptoPlatformConfig);
      prisma.client.user.findUnique.mockResolvedValue(
        makeUser({
          mfaTotpSecret: null,
          mfaTotpVerifiedAt: null,
          mfaBackupCodes: [
            { hash, createdAt: '2026-01-01T00:00:00Z' },
            { hash: otherHash, createdAt: '2026-01-01T00:00:00Z' },
          ],
          _count: { passkeys: 1 },
        }),
      );
      jwt.verifyAsync.mockResolvedValue({ sub: 'user-1', purpose: MFA_CHALLENGE_PURPOSE });

      const out = await controller.challenge({ mfaToken: 't', backupCode: plainCode });
      expect(out).toEqual({ access_token: 'final-jwt', user: { id: 'user-1' } });
      const update = prisma.client.user.updateMany.mock.calls[0][0];
      const remaining = update.data.mfaBackupCodes as Array<{ hash: string }>;
      expect(remaining).toHaveLength(1);
      expect(remaining[0].hash).toBe(otherHash);
    });

    it('a PASSKEY-ONLY user cannot use an authenticator CODE — and it does not burn the attempt budget', async () => {
      prisma.client.user.findUnique.mockResolvedValue(
        makeUser({ mfaTotpSecret: null, mfaTotpVerifiedAt: null, mfaBackupCodes: [], _count: { passkeys: 2 } }),
      );
      jwt.verifyAsync.mockResolvedValue({ sub: 'user-1', purpose: MFA_CHALLENGE_PURPOSE });
      await expect(controller.challenge({ mfaToken: 't', code: '123456' })).rejects.toMatchObject({
        response: { code: 'MFA_TOTP_NOT_ENABLED' },
      });
      expect(prisma.client.user.update).not.toHaveBeenCalled();
    });

    it('a user with NEITHER factor is still refused — a recovery code alone is never a way in', async () => {
      const hash = await argon2.hash('ABCDEFGH', cryptoPlatformConfig);
      prisma.client.user.findUnique.mockResolvedValue(
        makeUser({
          mfaTotpSecret: null,
          mfaTotpVerifiedAt: null,
          mfaBackupCodes: [{ hash, createdAt: '2026-01-01T00:00:00Z' }],
          _count: { passkeys: 0 },
        }),
      );
      jwt.verifyAsync.mockResolvedValue({ sub: 'user-1', purpose: MFA_CHALLENGE_PURPOSE });
      await expect(controller.challenge({ mfaToken: 't', backupCode: 'ABCDEFGH' })).rejects.toMatchObject({
        response: { code: 'MFA_NOT_ENABLED' },
      });
    });

    it('rejects a backup code that has already been consumed', async () => {
      // Simulate the post-consumption state: the entry for 'USEDCODE'
      // is no longer in the stored array.
      const otherHash = await argon2.hash('UNUSED11', cryptoPlatformConfig);
      prisma.client.user.findUnique.mockResolvedValue(
        makeUser({
          mfaTotpSecret: sealMfaSecret(generateTotpSecret().secretBase32),
          mfaTotpVerifiedAt: new Date(),
          mfaBackupCodes: [{ hash: otherHash, createdAt: 'x' }],
        }),
      );
      jwt.verifyAsync.mockResolvedValue({
        sub: 'user-1',
        purpose: MFA_CHALLENGE_PURPOSE,
      });
      await expect(
        controller.challenge({ mfaToken: 't', backupCode: 'USEDCODE' }),
      ).rejects.toThrow(UnauthorizedException);
    });

    describe('issues no session to an account that may not sign in', () => {
      async function challengeWith(overrides: Partial<FakeUser>) {
        const { secretBase32 } = generateTotpSecret();
        prisma.client.user.findUnique.mockResolvedValue(
          makeUser({
            mfaTotpSecret: sealMfaSecret(secretBase32),
            mfaTotpVerifiedAt: new Date(),
            ...overrides,
          }),
        );
        jwt.verifyAsync.mockResolvedValue({ sub: 'user-1', purpose: MFA_CHALLENGE_PURPOSE });
        jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW);
        const code = computeTotpCodeForSecret(secretBase32, FIXED_NOW);
        return controller.challenge({ mfaToken: 't', code });
      }

      it.each<[string, Partial<FakeUser>]>([
        ['a DISABLED account', { status: 'DISABLED' }],
        ['an INVITED account', { status: 'INVITED' }],
        ['a soft-deleted account', { deletedAt: new Date() }],
        ['an account whose tenant is archived', { tenant: { mfaEnforced: true, archivedAt: new Date() } }],
      ])('refuses %s with a valid code', async (_label, overrides) => {
        await expect(challengeWith(overrides)).rejects.toMatchObject({
          response: { code: 'MFA_TOKEN_INVALID' },
        });
        expect(auth.login).not.toHaveBeenCalled();
      });

      it('refuses a backup code for a DISABLED account without consuming it', async () => {
        const hash = await argon2.hash('ABCDEFGH', cryptoPlatformConfig);
        prisma.client.user.findUnique.mockResolvedValue(
          makeUser({
            mfaTotpSecret: sealMfaSecret(generateTotpSecret().secretBase32),
            mfaTotpVerifiedAt: new Date(),
            mfaBackupCodes: [{ hash, createdAt: 'x' }],
            status: 'DISABLED',
          }),
        );
        jwt.verifyAsync.mockResolvedValue({ sub: 'user-1', purpose: MFA_CHALLENGE_PURPOSE });
        await expect(controller.challenge({ mfaToken: 't', backupCode: 'ABCDEFGH' })).rejects.toThrow(
          UnauthorizedException,
        );
        expect(prisma.client.user.update).not.toHaveBeenCalled();
        expect(auth.login).not.toHaveBeenCalled();
      });

      it('loads the account with its tenant joined, so the archived-tenant gate can run', async () => {
        await challengeWith({ status: 'ACTIVE' });
        const select = prisma.client.user.findUnique.mock.calls[0][0].select;
        expect(select).toMatchObject({ deletedAt: true, status: true, tenant: { select: { archivedAt: true } } });
      });
    });
  });

  // ---- backup-codes regeneration -----------------------------------

  describe('regenerateBackupCodes', () => {
    it('returns exactly 10 codes of exactly 8 chars after password re-auth', async () => {
      const passwordHash = await argon2.hash('correctpw', cryptoPlatformConfig);
      prisma.client.user.findUnique.mockResolvedValue(
        makeUser({ passwordHash, mfaTotpVerifiedAt: new Date() }),
      );
      const req = { user: { id: 'user-1' } } as any;
      const out = await controller.regenerateBackupCodes(
        { password: 'correctpw' },
        req,
      );
      expect(out.success).toBe(true);
      expect(out.backupCodes).toHaveLength(10);
      for (const c of out.backupCodes) {
        expect(c).toHaveLength(8);
        expect(c).toMatch(/^[A-Z2-7]{8}$/);
      }
    });

    it('rejects without password re-auth', async () => {
      const passwordHash = await argon2.hash('correctpw', cryptoPlatformConfig);
      prisma.client.user.findUnique.mockResolvedValue(
        makeUser({ passwordHash, mfaTotpVerifiedAt: new Date() }),
      );
      const req = { user: { id: 'user-1' } } as any;
      await expect(
        controller.regenerateBackupCodes({ password: 'wrong' }, req),
      ).rejects.toThrow(ForbiddenException);
    });
  });
});

// ---- helpers --------------------------------------------------------

/**
 * Compute the canonical 6-digit TOTP for a given secret + clock time.
 * Mirrors the verifier's math so tests can hand the controller a code
 * we know is correct without depending on real wall-clock time.
 */
function computeTotpCodeForSecret(secretBase32: string, nowMs: number): string {
  const counter = Math.floor(nowMs / 1000 / TotpInternals.TOTP_PERIOD_SECONDS);
  const secret = base32Decode(secretBase32);
  return TotpInternals.hotp(secret, counter);
}
