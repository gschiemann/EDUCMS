/**
 * Setting up two-step sign-in when something else happens to the account at the same moment
 * (2026-12-26): a second set-up in another window, another sign-in for the same account, or an
 * administrator's reset. One of them takes effect; the other changes nothing: no stored factor, no
 * replaced backup codes, no session.
 *
 * The REAL MfaController and PasskeyController, really signed partial tokens, and a database double
 * whose transactions run one after the other and undo what a refused one wrote.
 */
import { HttpException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  buildHarness,
  CEREMONY,
  type FakeUser,
  type Harness,
  makeUser,
  pinAllowedOrigins,
  TEST_PASSWORD,
} from '../../test/passkey-harness';
import { softAuthenticator } from '../../test/webauthn-test-authenticator';
import { issueMfaChallengeToken } from './mfa-challenge-token';
import { openMfaSecret, sealMfaSecret } from './mfa-secret-cipher';
import { base32Decode, generateTotpSecret, TotpInternals } from './totp';

jest.setTimeout(60_000);

let restoreEnv: () => void;
let realJwt: JwtService;
let now: number;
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

const codeFor = (secret: string) =>
  TotpInternals.hotp(base32Decode(secret), Math.floor(now / 1000 / TotpInternals.TOTP_PERIOD_SECONDS));

async function build(over: Partial<FakeUser> = {}) {
  const h = await buildHarness([await makeUser(over)]);
  h.jwt.verifyAsync.mockImplementation((token: string, opts: any) => realJwt.verifyAsync(token, opts));
  return { h, user: h.users.get('user-1')!, password: () => issueMfaChallengeToken(realJwt, 'user-1', false) };
}

async function refusal(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    if (e instanceof HttpException) return { status: e.getStatus(), code: (e.getResponse() as any).code };
    throw e;
  }
  throw new Error('expected the call to be refused');
}
const START_AGAIN = { status: 401, code: 'MFA_TOKEN_INVALID' };

/** A passkey set-up, up to the point where the browser answers. */
async function passkeySetup(h: Harness, mfaToken: string) {
  const { options } = await h.controller.requiredPasskeyOptions({ mfaToken }, h.req({ userId: null }));
  const response = softAuthenticator().register({ ...CEREMONY, challenge: options.challenge });
  return () => h.controller.requiredPasskeyVerify({ mfaToken, response } as any, h.req({ userId: null })) as Promise<any>;
}

/** What `UsersController.resetUserMfa` leaves behind. */
function administratorResets(h: Harness, user: FakeUser) {
  Object.assign(user, { mfaTotpSecret: null, mfaTotpVerifiedAt: null, mfaBackupCodes: null });
  h.passkeys.splice(0);
  h.audits.push({
    action: 'USER_MFA_RESET', tenantId: user.tenantId, userId: 'admin', targetId: user.id, details: '{}', createdAt: new Date(now),
  });
}

/** Runs `meanwhile` when the request is making its backup codes: after its checks, before its write. */
function whileCodesAreMade(h: Harness, meanwhile: () => unknown) {
  const real = h.rateLimiter.record.bind(h.rateLimiter);
  jest.spyOn(h.rateLimiter, 'record').mockImplementationOnce((...args: any[]) => {
    (real as any)(...args);
    meanwhile();
  });
}

describe('the required set-up during sign-in: two at the same moment', () => {
  it('one sign-in brings two passkeys at once: one is stored, with the codes that were shown', async () => {
    const { h, user, password } = await build();
    const token = password();
    const first = await passkeySetup(h, token);
    // Taken by the first request before the second one asks for its own.
    const running = first();
    const second = (await passkeySetup(h, token))();
    const results = await Promise.allSettled([running, second]);

    const won = results.filter((r) => r.status === 'fulfilled') as PromiseFulfilledResult<any>[];
    expect(won).toHaveLength(1);
    expect(h.passkeys).toHaveLength(1);
    expect(h.auth.login).toHaveBeenCalledTimes(1);
    expect(user.mfaBackupCodes).toHaveLength(10);
    await expect(h.mfa.challenge({ mfaToken: password(), backupCode: won[0].value.backupCodes[0] })).resolves.toBeDefined();
  });

  it('another sign-in stored a passkey meanwhile: nothing is added and its codes stay', async () => {
    const { h, user, password } = await build();
    const finish = await passkeySetup(h, password());
    const theirs = [{ hash: 'theirs', createdAt: '' }];
    whileCodesAreMade(h, () => {
      h.passkeys.push({ id: 'theirs', userId: user.id, credentialId: 'theirs' } as any);
      user.mfaBackupCodes = theirs;
    });
    expect(await refusal(finish())).toEqual(START_AGAIN);
    expect(h.passkeys.map((p) => p.id)).toEqual(['theirs']);
    expect(user.mfaBackupCodes).toBe(theirs);
    expect(h.auth.login).not.toHaveBeenCalled();
    expect(h.auditActions()).not.toContain('PASSKEY_REGISTERED');
  });

  it('an authenticator app was confirmed meanwhile: no passkey is added and its codes stay', async () => {
    const { h, user, password } = await build();
    const finish = await passkeySetup(h, password());
    const theirs = [{ hash: 'theirs', createdAt: '' }];
    whileCodesAreMade(h, () => Object.assign(user, { mfaTotpVerifiedAt: new Date(now), mfaBackupCodes: theirs }));
    expect(await refusal(finish())).toEqual(START_AGAIN);
    expect(h.passkeys).toHaveLength(0);
    expect(user.mfaBackupCodes).toBe(theirs);
  });

  it('the sign-in was finished another way: no passkey, no codes', async () => {
    const { h, user, password } = await build();
    const finish = await passkeySetup(h, password());
    jest.spyOn(h.rateLimiter, 'finishChallenge').mockResolvedValueOnce(false);
    expect(await refusal(finish())).toEqual(START_AGAIN);
    expect(h.passkeys).toHaveLength(0);
    expect(user.mfaBackupCodes).toBeNull();
  });

  it('a passkey that is already registered leaves the set-up open, and an app finishes it', async () => {
    const { h, user, password } = await build();
    const token = password();
    const { options } = await h.controller.requiredPasskeyOptions({ mfaToken: token }, h.req({ userId: null }));
    const device = softAuthenticator();
    h.passkeys.push({ id: 'other', userId: 'somebody', credentialId: device.credentialId } as any);
    const response = device.register({ ...CEREMONY, challenge: options.challenge });
    expect(await refusal(h.controller.requiredPasskeyVerify({ mfaToken: token, response } as any, h.req({ userId: null })))).toEqual({
      status: 409, code: 'PASSKEY_ALREADY_REGISTERED',
    });
    expect(user.mfaBackupCodes).toBeNull();
    const { secret } = await h.mfa.requiredEnroll({ mfaToken: token });
    await expect(h.mfa.requiredVerify({ mfaToken: token, code: codeFor(secret) })).resolves.toMatchObject({ access_token: 'final-jwt' });
  });

  it('an app and a passkey for the same account at once: exactly one of them', async () => {
    const { h, user, password } = await build();
    const app = password();
    const { secret } = await h.mfa.requiredEnroll({ mfaToken: app });
    const finish = await passkeySetup(h, password());
    const results = await Promise.allSettled([h.mfa.requiredVerify({ mfaToken: app, code: codeFor(secret) }), finish()]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(h.passkeys.length + (user.mfaTotpVerifiedAt ? 1 : 0)).toBe(1);
  });
});

describe('an authenticator app: only the very code that was scanned and confirmed is switched on', () => {
  const SETTINGS = { status: 409, code: 'MFA_SETUP_CHANGED' };
  const newer = () => sealMfaSecret(generateTotpSecret().secretBase32);

  it('Settings: a newer code to scan was made meanwhile, so nothing is switched on', async () => {
    const { h, user } = await build();
    const { secret } = await h.mfa.enroll({ password: TEST_PASSWORD } as any, h.req());
    const replaced = newer();
    const claim = h.rateLimiter.claimTotpStep.bind(h.rateLimiter);
    jest.spyOn(h.rateLimiter, 'claimTotpStep').mockImplementationOnce(async (...args) => {
      user.mfaTotpSecret = replaced;
      return claim(...args);
    });
    expect(await refusal(h.mfa.verify({ code: codeFor(secret) } as any, h.req()))).toEqual(SETTINGS);
    expect(user).toMatchObject({ mfaTotpSecret: replaced, mfaTotpVerifiedAt: null, mfaBackupCodes: null });
    expect(h.auditActions()).not.toContain('mfa.enabled');
  });

  it('during sign-in: the same, and the sign-in starts again', async () => {
    const { h, user, password } = await build();
    const token = password();
    const { secret } = await h.mfa.requiredEnroll({ mfaToken: token });
    const replaced = newer();
    whileCodesAreMade(h, () => { user.mfaTotpSecret = replaced; });
    expect(await refusal(h.mfa.requiredVerify({ mfaToken: token, code: codeFor(secret) }))).toEqual(START_AGAIN);
    expect(user).toMatchObject({ mfaTotpSecret: replaced, mfaTotpVerifiedAt: null, mfaBackupCodes: null });
    expect(h.auth.login).not.toHaveBeenCalled();
  });

  it('a request for a new code to scan never replaces an app that was confirmed meanwhile', async () => {
    const { h, user, password } = await build();
    const confirmed = { mfaTotpSecret: newer(), mfaTotpVerifiedAt: new Date(now) };
    const token = password();
    const reads = h.mfa['prisma'].client.user.findUnique as unknown as jest.Mock;
    const read = reads.getMockImplementation()!;
    const confirmedAfterReading = async (args: any) => {
      const row = await read(args);
      Object.assign(user, confirmed);
      return row;
    };
    reads.mockImplementationOnce(confirmedAfterReading);
    expect(await refusal(h.mfa.enroll({ password: TEST_PASSWORD } as any, h.req()))).toEqual({ status: 400, code: 'MFA_ALREADY_ENABLED' });
    expect(user).toMatchObject(confirmed);

    Object.assign(user, { mfaTotpSecret: null, mfaTotpVerifiedAt: null });
    reads.mockImplementationOnce(confirmedAfterReading);
    expect(await refusal(h.mfa.requiredEnroll({ mfaToken: token }))).toEqual(START_AGAIN);
    expect(user).toMatchObject(confirmed);
  });

  it('a first passkey in Settings never replaces backup codes that were handed out meanwhile', async () => {
    const { h, user } = await build();
    const { options } = await h.controller.registerOptions({ password: TEST_PASSWORD }, h.req());
    const theirs = [{ hash: 'theirs', createdAt: '' }];
    const create = h.controller['prisma'].client.passkey.create as unknown as jest.Mock;
    const store = create.getMockImplementation()!;
    create.mockImplementationOnce(async (args: any) => {
      user.mfaBackupCodes = theirs;
      return store(args);
    });
    const out: any = await h.controller.registerVerify(
      { response: softAuthenticator().register({ ...CEREMONY, challenge: options.challenge }) } as any,
      h.req(),
    );
    expect(user.mfaBackupCodes).toBe(theirs);
    expect(out).not.toHaveProperty('backupCodes');
  });
});

describe('an administrator resets somebody’s two-step sign-in', () => {
  it('a sign-in that was half done is over, at every door that takes it', async () => {
    const secret = generateTotpSecret().secretBase32;
    const { h, user, password } = await build({ mfaTotpSecret: sealMfaSecret(secret), mfaTotpVerifiedAt: new Date() });
    const token = password();
    now += 60_000;
    administratorResets(h, user);
    const anybody = h.req({ userId: null });
    for (const door of [
      () => h.mfa.challenge({ mfaToken: token, code: codeFor(secret) }),
      () => h.mfa.requiredEnroll({ mfaToken: token }),
      () => h.mfa.requiredVerify({ mfaToken: token, code: '123456' }),
      () => h.controller.requiredPasskeyOptions({ mfaToken: token }, anybody),
      () => h.controller.requiredPasskeyVerify({ mfaToken: token, response: {} } as any, anybody),
      () => h.controller.mfaPasskeyVerify({ mfaToken: token, response: {} } as any, anybody),
    ]) expect(await refusal(door())).toEqual(START_AGAIN);
    expect(user).toMatchObject({ mfaTotpSecret: null, mfaTotpVerifiedAt: null, mfaBackupCodes: null });
    expect(h.auth.login).not.toHaveBeenCalled();
  });

  it('a passkey set-up that was past its checks stores nothing', async () => {
    const { h, user, password } = await build();
    const finish = await passkeySetup(h, password());
    now += 1000;
    whileCodesAreMade(h, () => administratorResets(h, user));
    expect(await refusal(finish())).toEqual(START_AGAIN);
    expect(h.passkeys).toHaveLength(0);
    expect(user.mfaBackupCodes).toBeNull();
  });

  it('the way back in: the next sign-in sets up a new app and is let in', async () => {
    const { h, user, password } = await build({ mfaTotpSecret: sealMfaSecret(generateTotpSecret().secretBase32), mfaTotpVerifiedAt: new Date() });
    administratorResets(h, user);
    now += 1000;
    const token = password();
    const { secret } = await h.mfa.requiredEnroll({ mfaToken: token });
    await expect(h.mfa.requiredVerify({ mfaToken: token, code: codeFor(secret) })).resolves.toMatchObject({ access_token: 'final-jwt' });
    expect(openMfaSecret(user.mfaTotpSecret!)).toBe(secret);
  });

  it('a reset of somebody else, or one before this sign-in began, ends nothing', async () => {
    const secret = generateTotpSecret().secretBase32;
    const { h, user, password } = await build({ mfaTotpSecret: sealMfaSecret(secret), mfaTotpVerifiedAt: new Date() });
    const row = { action: 'USER_MFA_RESET', tenantId: user.tenantId, userId: 'admin', details: '{}' };
    h.audits.push({ ...row, targetId: 'somebody', createdAt: new Date(now) });
    h.audits.push({ ...row, targetId: user.id, createdAt: new Date(now - 60_000) });
    await expect(h.mfa.challenge({ mfaToken: password(), code: codeFor(secret) })).resolves.toMatchObject({ access_token: 'final-jwt' });
  });
});
