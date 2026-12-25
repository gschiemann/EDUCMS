/**
 * What the second sign-in step uses up ONCE (2026-12-25): a code from the
 * authenticator app, a backup code, and a sign-in challenge.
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
import { RedisService } from '../realtime/redis.service';
import { issueBackupCodes } from './mfa-backup-codes';
import { issueMfaChallengeToken, mfaChallengeId, MFA_CHALLENGE_PURPOSE } from './mfa-challenge-token';
import { MfaRateLimiter } from './mfa-rate-limiter';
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
    const device = softAuthenticator();
    const reg = await h.controller.registerOptions({ password: TEST_PASSWORD }, h.req());
    await h.controller.registerVerify(
      { response: device.register({ ...CEREMONY, challenge: reg.options.challenge }) } as any,
      h.req(),
    );
    const token = password();
    const { options } = await h.controller.mfaPasskeyOptions({ mfaToken: token }, h.req());
    await h.controller.mfaPasskeyVerify(
      { mfaToken: token, response: device.authenticate({ ...CEREMONY, challenge: options.challenge }) } as any,
      h.req(),
    );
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

describe('where "once" is remembered', () => {
  /** SET NX PX and EXISTS, on the test's clock. */
  function fakeRedis() {
    const until = new Map<string, number>();
    const live = (k: string) => (until.get(k) ?? 0) > now;
    return {
      set: jest.fn(async (k: string, _v: string, _px: 'PX', ms: number, _nx: 'NX') =>
        live(k) ? null : (until.set(k, now + ms), 'OK'),
      ),
      exists: jest.fn(async (k: string) => (live(k) ? 1 : 0)),
    };
  }
  const limiter = (publisher: unknown) => new MfaRateLimiter({ publisher } as any);

  it('in Redis: two processes share it, a restart does not forget it, and it lasts as long as the code could be typed', async () => {
    const redis = fakeRedis();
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
    const redis = fakeRedis();
    const app = await Test.createTestingModule({
      providers: [MfaRateLimiter, { provide: RedisService, useValue: { publisher: redis } }],
    }).compile();
    await app.get(MfaRateLimiter).claimTotpStep('user-1', 7);
    expect(redis.set).toHaveBeenCalledWith('auth:mfa:totp:user-1:7', '1', 'PX', 120_000, 'NX');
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
