/**
 * What the second sign-in step uses up ONCE (2026-12-25): a code from the
 * authenticator app, a backup code, and a sign-in challenge. And how many
 * wrong codes a person may type in a day, with every way back in walked.
 *
 * The REAL MfaController and PasskeyController with the one real
 * MfaRateLimiter they share, and really signed partial tokens. The clock is
 * moved by hand: a code lives in 30-second steps.
 */
import { HttpException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';

import {
  buildHarness,
  makeUser,
  pinAllowedOrigins,
  CEREMONY,
  TEST_PASSWORD,
  type FakeUser,
  type Harness,
} from '../../test/passkey-harness';
import { softAuthenticator } from '../../test/webauthn-test-authenticator';
import { fakeRedis } from '../../test/fake-redis';
import { RedisService } from '../realtime/redis.service';
import { UsersController } from '../users/users.controller';
import { AuthModule } from './auth.module';
import { issueBackupCodes } from './mfa-backup-codes';
import { issueMfaChallengeToken, mfaChallengeId, MFA_CHALLENGE_PURPOSE } from './mfa-challenge-token';
import { MfaRateLimiter, MFA_WRONG_CODES_PER_DAY } from './mfa-rate-limiter';
import { openMfaSecret, sealMfaSecret } from './mfa-secret-cipher';
import { base32Decode, generateTotpSecret, TotpInternals } from './totp';

jest.setTimeout(60_000);

const STEP_MS = TotpInternals.TOTP_PERIOD_SECONDS * 1000;
const ALREADY_USED = {
  status: 409,
  code: 'MFA_CODE_ALREADY_USED',
  message: 'That code was already used. Wait for the next one.',
};

let restoreEnv: () => void;
let now: number;
let realJwt: JwtService;
beforeAll(() => {
  restoreEnv = pinAllowedOrigins();
  realJwt = new JwtService({ secret: process.env.JWT_SECRET });
});
afterAll(() => restoreEnv());
beforeEach(() => {
  now = 1_800_000_000_000;
  jest.spyOn(Date, 'now').mockImplementation(() => now);
});
afterEach(() => jest.restoreAllMocks());

/** The code the app shows `steps` steps from now. */
const codeAt = (secret: string, steps = 0) =>
  TotpInternals.hotp(base32Decode(secret), Math.floor(now / STEP_MS) + steps);

/** People with the authenticator app on, and the partial token a password gives them. */
async function build(over: Partial<FakeUser> = {}, ids = ['user-1']) {
  const secret = generateTotpSecret().secretBase32;
  const users = await Promise.all(
    ids.map((id) =>
      makeUser({ id, email: `${id}@example.test`, mfaTotpSecret: sealMfaSecret(secret), mfaTotpVerifiedAt: new Date(now), ...over }),
    ),
  );
  const h = await buildHarness(users);
  h.jwt.verifyAsync.mockImplementation((token: string, opts: any) => realJwt.verifyAsync(token, opts));
  return { h, secret, password: (id = ids[0]) => issueMfaChallengeToken(realJwt, id, false) };
}

async function refusal(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    if (e instanceof HttpException) return { status: e.getStatus(), ...(e.getResponse() as object) } as any;
    throw e;
  }
  throw new Error('expected the call to be refused');
}

const settle = async (calls: Promise<unknown>[]) => {
  const all = await Promise.allSettled(calls);
  return {
    in: all.filter((r) => r.status === 'fulfilled').length,
    refused: all.flatMap((r) => (r.status === 'rejected' ? [(r.reason.getResponse() as any).code] : [])),
  };
};

/** Adds a passkey; the answer uses it as the second step of a sign-in. */
async function addPasskey(h: Harness) {
  const device = softAuthenticator();
  const reg = await h.controller.registerOptions({ password: TEST_PASSWORD }, h.req());
  await h.controller.registerVerify(
    { response: device.register({ ...CEREMONY, challenge: reg.options.challenge }) } as any,
    h.req(),
  );
  return async (mfaToken: string) => {
    const { options } = await h.controller.mfaPasskeyOptions({ mfaToken }, h.req());
    return h.controller.mfaPasskeyVerify(
      { mfaToken, response: device.authenticate({ ...CEREMONY, challenge: options.challenge }) } as any,
      h.req(),
    );
  };
}

describe('a code from the authenticator app is accepted once', () => {
  it('the same code does not finish a second sign-in; the next one does', async () => {
    const { h, secret, password } = await build();
    const code = codeAt(secret);
    const session: any = await h.mfa.challenge({ mfaToken: password(), code });
    expect(session.access_token).toBe('final-jwt');

    const second = password();
    expect(await refusal(h.mfa.challenge({ mfaToken: second, code }))).toMatchObject(ALREADY_USED);
    now += STEP_MS;
    expect(await refusal(h.mfa.challenge({ mfaToken: second, code }))).toMatchObject(ALREADY_USED);
    await expect(h.mfa.challenge({ mfaToken: second, code: codeAt(secret) })).resolves.toMatchObject({ access_token: 'final-jwt' });
    expect(h.auth.login).toHaveBeenCalledTimes(2);
  });

  it('typing it again is not a wrong code: no lock, and a row says what happened', async () => {
    const { h, secret, password } = await build();
    const code = codeAt(secret);
    await h.mfa.challenge({ mfaToken: password(), code });
    const second = password();
    for (let i = 0; i < 6; i++) {
      expect(await refusal(h.mfa.challenge({ mfaToken: second, code }))).toMatchObject(ALREADY_USED);
    }
    expect(h.auditDetails('mfa.challenge_failed')).toEqual({ reason: 'code_already_used' });
    now += STEP_MS;
    await expect(h.mfa.challenge({ mfaToken: second, code: codeAt(secret) })).resolves.toBeDefined();
  });

  it('two requests at the same moment: one sign-in', async () => {
    const { h, secret, password } = await build();
    const code = codeAt(secret);
    const out = await settle([
      h.mfa.challenge({ mfaToken: password(), code }),
      h.mfa.challenge({ mfaToken: password(), code }),
    ]);
    expect(out).toEqual({ in: 1, refused: ['MFA_CODE_ALREADY_USED'] });
    expect(h.auth.login).toHaveBeenCalledTimes(1);
  });

  it('the code that turned the app on in Settings is not accepted at the next sign-in, or in Settings again', async () => {
    const { h, password } = await build({ mfaTotpSecret: null, mfaTotpVerifiedAt: null });
    const secret = generateTotpSecret().secretBase32;
    const user = h.users.get('user-1')!;
    user.mfaTotpSecret = sealMfaSecret(secret);
    const code = codeAt(secret);
    expect((await h.mfa.verify({ code }, h.req())).success).toBe(true);
    expect(await refusal(h.mfa.challenge({ mfaToken: password(), code }))).toMatchObject(ALREADY_USED);
    user.mfaTotpVerifiedAt = null;
    // Settings goes through apiFetch, which signs the person out on any 401.
    expect(await refusal(h.mfa.verify({ code }, h.req()))).toMatchObject(ALREADY_USED);
  });

  it('nor the code that finished the required set-up', async () => {
    const { h, password } = await build({ mfaTotpSecret: null, mfaTotpVerifiedAt: null });
    const first = password();
    await h.mfa.requiredEnroll({ mfaToken: first });
    const secret = openMfaSecret(h.users.get('user-1')!.mfaTotpSecret!);
    const code = codeAt(secret);
    await expect(h.mfa.requiredVerify({ mfaToken: first, code })).resolves.toMatchObject({ access_token: 'final-jwt' });
    expect(await refusal(h.mfa.challenge({ mfaToken: password(), code }))).toMatchObject(ALREADY_USED);
  });

  it('is per person', async () => {
    const { h, secret, password } = await build({}, ['user-1', 'user-2']);
    const code = codeAt(secret);
    await h.mfa.challenge({ mfaToken: password('user-1'), code });
    await expect(h.mfa.challenge({ mfaToken: password('user-2'), code })).resolves.toBeDefined();
  });
});

describe('a sign-in challenge is finished once', () => {
  const OVER = { status: 401, code: 'MFA_TOKEN_INVALID' };

  it('no way through is left on a finished one, and a backup code offered to it stays unused', async () => {
    const backup = await issueBackupCodes();
    const { h, secret, password } = await build({ mfaBackupCodes: backup.stored });
    const token = password();
    await h.mfa.challenge({ mfaToken: token, code: codeAt(secret) });
    now += STEP_MS;
    expect(await refusal(h.mfa.challenge({ mfaToken: token, code: codeAt(secret) }))).toMatchObject(OVER);
    expect(await refusal(h.mfa.challenge({ mfaToken: token, backupCode: backup.plain[0] }))).toMatchObject(OVER);
    expect(await refusal(h.controller.mfaPasskeyOptions({ mfaToken: token }, h.req()))).toMatchObject(OVER);
    expect(h.users.get('user-1')!.mfaBackupCodes).toHaveLength(10);
    // The code was not used up by the refusal: a new sign-in takes it.
    await expect(h.mfa.challenge({ mfaToken: password(), code: codeAt(secret) })).resolves.toBeDefined();
  });

  it('two right codes on one challenge at the same moment: one sign-in', async () => {
    const { h, secret, password } = await build();
    const token = password();
    const out = await settle([
      h.mfa.challenge({ mfaToken: token, code: codeAt(secret) }),
      h.mfa.challenge({ mfaToken: token, code: codeAt(secret, 1) }),
    ]);
    expect(out).toEqual({ in: 1, refused: ['MFA_TOKEN_INVALID'] });
    expect(h.auth.login).toHaveBeenCalledTimes(1);
  });

  it('a passkey finishes it too', async () => {
    const { h, secret, password } = await build();
    const usePasskey = await addPasskey(h);
    const token = password();
    await usePasskey(token);
    expect(await refusal(h.mfa.challenge({ mfaToken: token, code: codeAt(secret) }))).toMatchObject(OVER);
  });

  it('each sign-in has its own id; a token from before the id existed is finished once as well', async () => {
    const { h, secret, password } = await build();
    const ids = [password(), password()].map((t) => mfaChallengeId(realJwt.decode(t), t));
    expect(new Set(ids).size).toBe(2);

    const old = realJwt.sign({ sub: 'user-1', purpose: MFA_CHALLENGE_PURPOSE, rememberMe: false }, { expiresIn: '5m' });
    expect(mfaChallengeId(realJwt.decode(old), old)).toMatch(/^[0-9a-f]{32}$/);
    await h.mfa.challenge({ mfaToken: old, code: codeAt(secret) });
    now += STEP_MS;
    expect(await refusal(h.mfa.challenge({ mfaToken: old, code: codeAt(secret) }))).toMatchObject(OVER);
  });
});

describe('a backup code is spent once', () => {
  async function withCodes() {
    const codes = await issueBackupCodes(3);
    const t = await build({ mfaBackupCodes: codes.stored });
    return { ...t, plain: codes.plain, left: () => (t.h.users.get('user-1')!.mfaBackupCodes as unknown[]).length };
  }

  it('two requests with the same code at the same moment: one sign-in', async () => {
    const { h, password, plain, left } = await withCodes();
    const out = await settle([
      h.mfa.challenge({ mfaToken: password(), backupCode: plain[0] }),
      h.mfa.challenge({ mfaToken: password(), backupCode: plain[0] }),
    ]);
    expect(out).toEqual({ in: 1, refused: ['MFA_INVALID_CODE'] });
    expect(h.auth.login).toHaveBeenCalledTimes(1);
    expect(left()).toBe(2);
  });

  it('two different codes at the same moment: both sign in, and both are spent', async () => {
    const { h, password, plain, left } = await withCodes();
    const both = [plain[0], plain[2]];
    expect(await settle(both.map((backupCode) => h.mfa.challenge({ mfaToken: password(), backupCode })))).toEqual({ in: 2, refused: [] });
    expect(left()).toBe(1);
    for (const backupCode of both) {
      expect(await refusal(h.mfa.challenge({ mfaToken: password(), backupCode }))).toMatchObject({ code: 'MFA_INVALID_CODE' });
    }
  });

  it('no sign-in when the code could not be taken off the list', async () => {
    const { h, password, plain } = await withCodes();
    (h as any).mfa.prisma.client.user.updateMany.mockResolvedValue({ count: 0 });
    expect(await refusal(h.mfa.challenge({ mfaToken: password(), backupCode: plain[0] }))).toMatchObject({ code: 'MFA_INVALID_CODE' });
    expect(h.auth.login).not.toHaveBeenCalled();
  });
});

describe('20 wrong codes in 24 hours', () => {
  const DAY_MS = 24 * 60 * 60_000;
  const PAUSED = {
    status: 429,
    code: 'MFA_DAY_LIMIT',
    message:
      'Too many wrong codes, so codes are paused for up to 24 hours. ' +
      'Use your passkey, or ask an admin to reset your two-step sign-in.',
  };

  async function counted(over: Partial<FakeUser> = {}, ids?: string[]) {
    const t = await build(over, ids);
    const redis = fakeRedis(() => now);
    (t.h.rateLimiter as any).redis = { publisher: redis };
    const code = () => codeAt(t.secret);
    const wrong = () => ['000000', '111111', '222222', '333333'].find((c) => ![-1, 0, 1].some((n) => codeAt(t.secret, n) === c))!;
    const signIn = (body: { code: string } | { backupCode: string }, id?: string) => t.h.mfa.challenge({ mfaToken: t.password(id), ...body });
    /** Four a minute: the five-a-minute lock stays out of it. */
    const miss = async (times: number, body = () => ({ code: wrong() }) as { code: string } | { backupCode: string }) => {
      for (let i = 0; i < times; i++) {
        if (i % 4 === 0) now += 61_000;
        expect(await refusal(signIn(body()))).toMatchObject({ status: 401, code: 'MFA_INVALID_CODE' });
      }
    };
    return { ...t, redis, code, wrong, signIn, miss };
  }

  it('then codes are refused for that person, the right one too, until 24 hours after the first', async () => {
    const { h, code, signIn, miss } = await counted();
    await miss(1);
    const first = now;
    await miss(MFA_WRONG_CODES_PER_DAY - 2);
    expect(h.auditActions()).not.toContain('mfa.codes_paused');
    await miss(1);
    expect(h.auditDetails('mfa.codes_paused')).toEqual({ wrongCodes: 20 });

    now += 5 * 60_000;
    expect(await refusal(signIn({ code: code() }))).toMatchObject({ ...PAUSED, retryAfterSeconds: (first + DAY_MS - now) / 1000 });
    now = first + DAY_MS - 1;
    expect(await refusal(signIn({ code: code() }))).toMatchObject(PAUSED);
    now = first + DAY_MS;
    await expect(signIn({ code: code() })).resolves.toMatchObject({ access_token: 'final-jwt' });
    expect(h.auditActions().filter((a) => a === 'mfa.codes_paused')).toHaveLength(1);
  });

  it('a right code is not counted and does not start the count again; nor is one that was already used counted', async () => {
    const { code, signIn, miss } = await counted();
    await miss(MFA_WRONG_CODES_PER_DAY - 1);
    const used = code();
    await expect(signIn({ code: used })).resolves.toBeDefined();
    for (let i = 0; i < 3; i++) expect(await refusal(signIn({ code: used }))).toMatchObject(ALREADY_USED);
    await miss(1);
    expect(await refusal(signIn({ code: code() }))).toMatchObject(PAUSED);
  });

  it('backup codes count with them, and one that is refused stays unused', async () => {
    const backup = await issueBackupCodes(1);
    const { h, signIn, miss } = await counted({ mfaBackupCodes: backup.stored });
    await miss(MFA_WRONG_CODES_PER_DAY / 2);
    await miss(MFA_WRONG_CODES_PER_DAY / 2, () => ({ backupCode: 'WRONG-CODE' }));
    expect(await refusal(signIn({ backupCode: backup.plain[0] }))).toMatchObject(PAUSED);
    expect(h.users.get('user-1')!.mfaBackupCodes).toHaveLength(1);
  });

  it('tries at the same moment do not add up to more', async () => {
    const { signIn, wrong } = await counted();
    const out = await settle(Array.from({ length: 30 }, () => signIn({ code: wrong() })));
    expect(out.refused.filter((c) => c === 'MFA_INVALID_CODE')).toHaveLength(MFA_WRONG_CODES_PER_DAY);
    expect(out.refused.filter((c) => c === 'MFA_DAY_LIMIT')).toHaveLength(10);
  });

  it('is per person', async () => {
    const { code, signIn, miss } = await counted({}, ['user-1', 'user-2']);
    await miss(MFA_WRONG_CODES_PER_DAY);
    await expect(signIn({ code: code() }, 'user-2')).resolves.toBeDefined();
  });

  it('the way back: a passkey', async () => {
    const { h, code, signIn, miss, password } = await counted();
    const usePasskey = await addPasskey(h);
    await miss(MFA_WRONG_CODES_PER_DAY);
    expect(await refusal(signIn({ code: code() }))).toMatchObject(PAUSED);
    await expect(usePasskey(password())).resolves.toMatchObject({ access_token: 'final-jwt' });
  });

  it('the way back: an admin resets two-step sign-in, it is set up again, and the new codes sign in', async () => {
    const { h, code, signIn, miss, password } = await counted();
    await miss(MFA_WRONG_CODES_PER_DAY);
    // The last four came within a minute; a fifth starts that lock as well.
    h.rateLimiter.record('user-1', false);
    expect(await refusal(signIn({ code: code() }))).toMatchObject({ status: 429, code: 'MFA_LOCKED_OUT' });

    // The REAL admin route, on the same people, passkeys and limiter.
    h.users.set('admin-1', await makeUser({ id: 'admin-1', email: 'admin@example.test', role: 'DISTRICT_ADMIN' }));
    const db = (h.mfa as any).prisma.client;
    const client: any = {
      ...db,
      user: { ...db.user, findFirst: db.user.findUnique },
      mfaEmailCode: { updateMany: async () => ({ count: 0 }) },
    };
    client.$transaction = (work: (tx: unknown) => unknown) => work(client);
    const users = new UsersController(
      { client } as any,
      { markUserTokensInvalid: jest.fn() } as any,
      { revokeAllForUser: jest.fn() } as any,
      { isConfigured: () => false } as any,
      undefined,
      h.rateLimiter,
    );
    const admin = { user: { id: 'admin-1', role: 'DISTRICT_ADMIN', tenantId: 'tenant-1' }, headers: {}, ip: '203.0.113.7' };
    await expect(users.resetUserMfa(admin, 'user-1', { password: TEST_PASSWORD })).resolves.toMatchObject({ ok: true, hadTotp: true });

    // A sign-in from the second of the reset itself counts as one from before it.
    now += 1000;
    const setUp = password();
    await h.mfa.requiredEnroll({ mfaToken: setUp });
    const secret = openMfaSecret(h.users.get('user-1')!.mfaTotpSecret!);
    await expect(h.mfa.requiredVerify({ mfaToken: setUp, code: codeAt(secret) })).resolves.toMatchObject({ access_token: 'final-jwt' });
    now += STEP_MS;
    await expect(signIn({ code: codeAt(secret) })).resolves.toMatchObject({ access_token: 'final-jwt' });
  });

  it('the app gives the admin reset the limiter the sign-in uses', () => {
    expect(Reflect.getMetadata('exports', AuthModule)).toContain(MfaRateLimiter);
    expect(Reflect.getMetadata('design:paramtypes', UsersController)).toContain(MfaRateLimiter);
  });

  it('a count that lost its end still ends', async () => {
    const { redis, code, signIn } = await counted();
    for (let i = 0; i < MFA_WRONG_CODES_PER_DAY; i++) await redis.incr('auth:mfa:wrong:user-1');
    expect(await refusal(signIn({ code: code() }))).toMatchObject({ ...PAUSED, retryAfterSeconds: DAY_MS / 1000 });
    now += DAY_MS;
    await expect(signIn({ code: code() })).resolves.toBeDefined();
  });

  it('no Redis, or one that does not answer: nobody is refused for the day, and five a minute still lock', async () => {
    const down = new Proxy({}, { get: () => async () => { throw new Error('down'); } });
    for (const publisher of [null, down]) {
      const { h, code, signIn, miss } = await counted();
      (h.rateLimiter as any).redis = { publisher };
      await miss(MFA_WRONG_CODES_PER_DAY + 4);
      await expect(signIn({ code: code() })).resolves.toBeDefined();
      for (let i = 0; i < 5; i++) h.rateLimiter.record('user-1', false);
      expect(await refusal(signIn({ code: code() }))).toMatchObject({ code: 'MFA_LOCKED_OUT' });
    }
  });
});

describe('where "once" is remembered', () => {
  const limiter = (publisher: unknown) => new MfaRateLimiter({ publisher } as any);

  it('in Redis: two processes share it, a restart does not forget it, and it lasts as long as the code could be typed', async () => {
    const redis = fakeRedis(() => now);
    const [a, b] = [limiter(redis), limiter(redis)];
    expect(await a.claimTotpStep('user-1', 7)).toBe(true);
    expect(await b.claimTotpStep('user-1', 7)).toBe(false);
    expect(await a.finishChallenge('c1')).toBe(true);
    expect(await b.challengeFinished('c1')).toBe(true);
    expect(await b.finishChallenge('c1')).toBe(false);
    // Three steps: a code is accepted from one step early to one step late.
    now += 3 * STEP_MS;
    expect(await limiter(redis).claimTotpStep('user-1', 7)).toBe(false);
  });

  it('the app hands the limiter its shared Redis', async () => {
    const redis = fakeRedis(() => now);
    const set = jest.spyOn(redis, 'set');
    const app = await Test.createTestingModule({
      providers: [MfaRateLimiter, { provide: RedisService, useValue: { publisher: redis } }],
    }).compile();
    await app.get(MfaRateLimiter).claimTotpStep('user-1', 7);
    expect(set).toHaveBeenCalledWith('auth:mfa:totp:user-1:7', '1', 'PX', 120_000, 'NX');
  });

  it.each<[string, unknown]>([
    ['no Redis', null],
    ['a Redis that does not answer', { set: async () => { throw new Error('down'); }, exists: async () => { throw new Error('down'); } }],
  ])('%s: this process remembers, and nobody is refused for it', async (_label, publisher) => {
    const l = limiter(publisher);
    expect(await l.challengeFinished('c1')).toBe(false);
    expect(await l.claimTotpStep('user-1', 7)).toBe(true);
    expect(await l.claimTotpStep('user-1', 7)).toBe(false);
    expect(await l.finishChallenge('c1')).toBe(true);
    expect(await l.challengeFinished('c1')).toBe(true);
    expect(await l.finishChallenge('c1')).toBe(false);
  });
});
