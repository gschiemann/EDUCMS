/**
 * Adding an authenticator app from Settings asks who is asking (2026-12-25):
 * the password, or the grant of a sign-in that just finished — the two the
 * passkey page takes. An account without a password of its own (single sign-on)
 * confirms with a recent sign-in, so it can still add one.
 *
 * Every refusal here is a 403: the dashboard signs the person out on a 401.
 * The required set-up right after a first sign-in is another pair of routes and
 * has its own suite (`mfa.controller.required-enrollment.spec.ts`), unchanged.
 */
import { type ExecutionContext, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import * as jsonwebtoken from 'jsonwebtoken';
import request from 'supertest';

import {
  buildHarness,
  makeUser,
  pinAllowedOrigins,
  TEST_PASSWORD,
  type FakeUser,
  type Harness,
} from '../../test/passkey-harness';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './jwt-auth.guard';
import { MfaController } from './mfa.controller';
import { MfaRateLimiter } from './mfa-rate-limiter';
import {
  __resetPasskeyEnrollmentGrantsForTests,
  mintPasskeyEnrollmentGrant,
} from './passkey-enrollment-grant';
import { PrismaService } from '../prisma/prisma.service';
import { SSO_PROVISIONED_NO_PASSWORD_HASH } from './sso-provisioned-account';

const MINUTE = 60;
const nowSec = () => Math.floor(Date.now() / 1000);

let restoreOrigins: () => void;
beforeAll(() => (restoreOrigins = pinAllowedOrigins()));
afterAll(() => restoreOrigins());
beforeEach(() => __resetPasskeyEnrollmentGrantsForTests());

/** The status and code a refused call answers with. */
async function refusal(call: Promise<unknown>) {
  const e: any = await call.then(
    () => { throw new Error('expected a refusal'); },
    (err) => err,
  );
  return { status: e.getStatus?.(), code: e.getResponse?.().code };
}

/** A request whose session token carries exactly these claims. */
const reqWith = (h: Harness, claims: object | null) => ({
  ...h.req(),
  headers: claims
    ? { authorization: `Bearer ${jsonwebtoken.sign(claims, 'any-key', { noTimestamp: !('iat' in claims) })}` }
    : {},
});

const secretOf = (h: Harness) => h.users.get('user-1')!.mfaTotpSecret;

describe('POST /auth/mfa/enroll — a person with a password', () => {
  it('starts with the password, and the audit row says how it was confirmed', async () => {
    const h = await buildHarness([await makeUser()]);
    const out = await h.mfa.enroll({ password: TEST_PASSWORD }, h.req());

    expect(out.secret).toMatch(/^[A-Z2-7]+$/);
    expect(secretOf(h)).toBeTruthy();
    expect(h.auditDetails('mfa.enroll_started')).toEqual({ provisional: true, confirmedBy: 'password' });
  });

  it('a wrong password is a 403, and no set-up is started', async () => {
    const h = await buildHarness([await makeUser()]);
    expect(await refusal(h.mfa.enroll({ password: 'not-this-one' }, h.req()))).toEqual({
      status: 403,
      code: 'MFA_BAD_PASSWORD',
    });
    expect(secretOf(h)).toBeNull();
    expect(h.auditActions()).toEqual(['mfa.enroll_failed']);
    expect(h.auditDetails('mfa.enroll_failed')).toEqual({ reason: 'bad_password' });
  });

  it('no password is a 403 with its own code, however fresh the sign-in is', async () => {
    const h = await buildHarness([await makeUser()]);
    expect(await refusal(h.mfa.enroll({}, reqWith(h, { origIat: nowSec() })))).toEqual({
      status: 403,
      code: 'MFA_PASSWORD_REQUIRED',
    });
    expect(secretOf(h)).toBeNull();
  });

  it('the grant of a sign-in that just finished stands in for the password, once', async () => {
    const h = await buildHarness([await makeUser()]);
    const { grant } = (await mintPasskeyEnrollmentGrant(null, 'user-1'))!;

    await h.mfa.enroll({ enrollmentGrant: grant }, h.req());
    expect(h.auditDetails('mfa.enroll_started')).toMatchObject({ confirmedBy: 'enrollment-grant' });

    // Spent, for this page and for the passkey page alike.
    expect(await refusal(h.mfa.enroll({ enrollmentGrant: grant }, h.req()))).toEqual({
      status: 403,
      code: 'MFA_GRANT_INVALID',
    });
    expect(await refusal(h.controller.registerOptions({ enrollmentGrant: grant }, h.req()))).toEqual({
      status: 403,
      code: 'PASSKEY_GRANT_INVALID',
    });
  });

  it("another person's grant is refused here and stays good for its owner", async () => {
    const h = await buildHarness([await makeUser(), await makeUser({ id: 'user-2', email: 'two@example.test' })]);
    const { grant } = (await mintPasskeyEnrollmentGrant(null, 'user-2'))!;

    expect(await refusal(h.mfa.enroll({ enrollmentGrant: grant }, h.req()))).toMatchObject({ status: 403 });
    await expect(h.mfa.enroll({ enrollmentGrant: grant }, h.req({ userId: 'user-2' }))).resolves.toBeTruthy();
  });

  it('an app that is already on is said first, whatever was typed', async () => {
    const h = await buildHarness([await makeUser({ mfaTotpVerifiedAt: new Date() })]);
    expect(await refusal(h.mfa.enroll({ password: 'not-this-one' }, h.req()))).toEqual({
      status: 400,
      code: 'MFA_ALREADY_ENABLED',
    });
  });
});

describe('POST /auth/mfa/enroll — an account without a password of its own', () => {
  const ssoUser = (over: Partial<FakeUser> = {}) => makeUser({ passwordHash: 'sso:4f9a:1766620800000', ...over });

  it.each([
    ['made by single sign-on', 'sso:4f9a:1766620800000'],
    ['made by the roster sync', SSO_PROVISIONED_NO_PASSWORD_HASH],
    ['with no hash at all', ''],
  ])('%s: a sign-in of the last 10 minutes is enough', async (_name, passwordHash) => {
    const h = await buildHarness([await ssoUser({ passwordHash })]);
    // A single sign-on token says when it was issued, and nothing else.
    const out = await h.mfa.enroll({}, reqWith(h, { iat: nowSec() - 9 * MINUTE }));

    expect(out.secret).toMatch(/^[A-Z2-7]+$/);
    expect(h.auditDetails('mfa.enroll_started')).toMatchObject({ confirmedBy: 'recent-sign-in' });
  });

  it.each<[string, object | null]>([
    ['an older sign-in', { iat: nowSec() - 11 * MINUTE }],
    ['a session refreshed just now from an older sign-in', { iat: nowSec(), origIat: nowSec() - 11 * MINUTE }],
    ['a session that does not say when it began', {}],
    ['no session token to read', null],
  ])('%s is a 403 that says to sign in again', async (_name, claims) => {
    const h = await buildHarness([await ssoUser()]);
    expect(await refusal(h.mfa.enroll({}, reqWith(h, claims)))).toEqual({
      status: 403,
      code: 'MFA_SIGN_IN_AGAIN',
    });
    expect(secretOf(h)).toBeNull();
    expect(h.auditDetails('mfa.enroll_failed')).toEqual({ reason: 'sign_in_not_recent' });
  });

  it('a typed password decides nothing for it', async () => {
    const h = await buildHarness([await ssoUser()]);
    expect(
      await refusal(h.mfa.enroll({ password: TEST_PASSWORD }, reqWith(h, { iat: nowSec() - 11 * MINUTE }))),
    ).toMatchObject({ code: 'MFA_SIGN_IN_AGAIN' });
  });

  it('GET /auth/mfa/status says there is no password to ask for', async () => {
    const h = await buildHarness([await ssoUser()]);
    expect(await h.mfa.status(h.req())).toMatchObject({ hasPassword: false });
  });
});

describe('POST /auth/mfa/enroll — over HTTP', () => {
  let app: INestApplication;
  afterEach(() => app.close());

  it('a request without a body reaches the rule; the password and the grant together do not', async () => {
    const h = await buildHarness([await makeUser()]);
    const module = await Test.createTestingModule({
      controllers: [MfaController],
      providers: [
        MfaRateLimiter,
        { provide: PrismaService, useValue: (h.mfa as any).prisma },
        { provide: JwtService, useValue: h.jwt },
        { provide: AuthService, useValue: h.auth },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (ctx: ExecutionContext) => {
          ctx.switchToHttp().getRequest().user = { id: 'user-1' };
          return true;
        },
      })
      .compile();
    app = module.createNestApplication();
    await app.init();
    const post = () => request(app.getHttpServer()).post('/api/v1/auth/mfa/enroll');

    expect((await post()).body).toMatchObject({ code: 'MFA_PASSWORD_REQUIRED' });
    expect((await post().send({ password: 'a', enrollmentGrant: 'b' })).status).toBe(400);
    expect((await post().send({ password: 'not-this-one' })).status).toBe(403);
    expect((await post().send({ password: TEST_PASSWORD })).status).toBe(200);
  });
});
