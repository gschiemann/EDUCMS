/**
 * The server-side sign-up switch (signup-switch.ts): the self-serve sign-up route answers 403
 * `SIGNUP_DISABLED` and writes nothing, unless this deploy opens it with `SIGNUP_OPEN=1`;
 * `SIGNUP_DISABLED=1` closes it whatever else is set; and the routes that add people to an EXISTING
 * organisation never read the switch.
 */
import * as fs from 'fs';
import * as path from 'path';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import { OnboardingController } from './onboarding.controller';
import { OnboardingService } from './onboarding.service';
import { SIGNUP_DISABLED_CODE, SignupOpenGuard, assertSignupOpen, signupOpen, signupSwitchWarning } from './signup-switch';
import { AllExceptionsFilter } from '../common/all-exceptions.filter';

const SRC = path.resolve(__dirname, '..');

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith('.ts') && !e.name.endsWith('.spec.ts') && !e.name.endsWith('.d.ts')) out.push(p);
  }
  return out;
}

describe('SIGNUP_OPEN / SIGNUP_DISABLED — the API sign-up switch', () => {
  const NAMES = ['SIGNUP_OPEN', 'SIGNUP_DISABLED'] as const;
  const saved = NAMES.map((n) => process.env[n]);
  const set = (values: Partial<Record<(typeof NAMES)[number], string>>) =>
    NAMES.forEach((n) => { if (values[n] === undefined) delete process.env[n]; else process.env[n] = values[n]; });
  beforeEach(() => set({}));
  afterAll(() => set({ SIGNUP_OPEN: saved[0], SIGNUP_DISABLED: saved[1] }));

  /** A service whose every collaborator records a call, so "wrote nothing" is provable. */
  function service() {
    const touched: string[] = [];
    const recorder = (name: string): any =>
      new Proxy(function () {}, {
        get: (_t, prop) => (prop === 'then' ? undefined : recorder(`${name}.${String(prop)}`)),
        apply: () => {
          touched.push(name);
          throw new Error(`unexpected call: ${name}`);
        },
      });
    const svc = new OnboardingService(
      recorder('prisma'),
      recorder('auth'),
      recorder('email'),
      recorder('sampleData'),
      recorder('starterBoard'),
      recorder('redis'),
    );
    return { svc, touched };
  }

  const body = { districtName: 'Lincoln Schools', adminEmail: 'owner@lincoln.example', password: 'correct horse battery', vertical: 'K12' };

  it('is closed unless it is opened with exactly "1"', () => {
    for (const v of [undefined, '', '0', 'false', 'true', 'yes', ' 1']) {
      expect(signupOpen({ SIGNUP_OPEN: v })).toBe(false);
      expect(() => assertSignupOpen({ SIGNUP_OPEN: v })).toThrow('Sign-up is not open right now.');
    }
    expect(signupOpen({ SIGNUP_OPEN: '1' })).toBe(true);
    expect(() => assertSignupOpen({ SIGNUP_OPEN: '1' })).not.toThrow();
  });

  it('SIGNUP_DISABLED=1 closes it again, whatever SIGNUP_OPEN says', () => {
    for (const v of [undefined, '', '0', '1']) expect(signupOpen({ SIGNUP_OPEN: v, SIGNUP_DISABLED: '1' })).toBe(false);
    for (const v of ['', '0', 'true']) expect(signupOpen({ SIGNUP_OPEN: '1', SIGNUP_DISABLED: v })).toBe(true);
  });

  // The value convention is the repository's ("1"). A closing value that is not "1" leaves an
  // opened sign-up open, so it is said out loud once instead of passing silently.
  it('while open, a SIGNUP_DISABLED other than "1" yields a warning that names the variable and never the value', () => {
    expect(signupSwitchWarning({ SIGNUP_OPEN: '1' })).toBeNull();
    expect(signupSwitchWarning({ SIGNUP_OPEN: '1', SIGNUP_DISABLED: '' })).toBeNull();
    expect(signupSwitchWarning({ SIGNUP_OPEN: '1', SIGNUP_DISABLED: '1' })).toBeNull();
    for (const v of ['true', 'TRUE', 'yes', 'on', ' 1', '0', 'false']) {
      const w = signupSwitchWarning({ SIGNUP_OPEN: '1', SIGNUP_DISABLED: v });
      expect(w).toEqual(expect.stringContaining('SIGNUP_DISABLED'));
      expect(w).toEqual(expect.stringContaining('OPEN'));
      expect(signupSwitchWarning({ SIGNUP_DISABLED: v })).toBeNull(); // closed anyway: nothing to warn about
    }
  });

  it('the guard logs that warning once, and still lets the request through', () => {
    set({ SIGNUP_OPEN: '1', SIGNUP_DISABLED: 'true' });
    const warn = jest.fn();
    const guard = new SignupOpenGuard();
    (guard as any).logger = { warn };
    expect(guard.canActivate()).toBe(true);
    expect(guard.canActivate()).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
    set({ SIGNUP_OPEN: '1', SIGNUP_DISABLED: '1' });
    const quiet = new SignupOpenGuard();
    (quiet as any).logger = { warn };
    expect(() => quiet.canActivate()).toThrow();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  // The web sign-up page reads `code` from the body the client receives, i.e. after the global
  // exception filter has rewritten it.
  it('on the wire: 403 with code SIGNUP_DISABLED at the top level of the body', () => {
    let thrown: unknown = null;
    try {
      new SignupOpenGuard().canActivate();
    } catch (e) {
      thrown = e;
    }
    const json = jest.fn();
    const res: any = { headersSent: false, status: jest.fn(() => ({ json })) };
    const host: any = { switchToHttp: () => ({ getRequest: () => ({ method: 'POST', url: '/api/v1/signup' }), getResponse: () => res }) };
    new AllExceptionsFilter().catch(thrown, host);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(json.mock.calls[0][0]).toEqual({
      error: true,
      code: SIGNUP_DISABLED_CODE,
      message: 'Sign-up is not open right now. Contact us to get started.',
    });
  });

  it('POST /signup carries the guard, so the refusal comes before the body is validated', () => {
    const guards = Reflect.getMetadata(GUARDS_METADATA, OnboardingController.prototype.signup) as unknown[] | undefined;
    expect(guards).toEqual([SignupOpenGuard]);
  });

  // Over HTTP, because the order of guard and body check is the framework's.
  it('a closed route says so to any request; an open one looks at what was sent', async () => {
    const signup = jest.fn(async () => ({ access_token: 'session' }));
    const module = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 100 }])],
      controllers: [OnboardingController],
      providers: [{ provide: OnboardingService, useValue: { signup } }],
    }).useMocker(() => ({})).compile();
    const app = module.createNestApplication();
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.listen(0, '127.0.0.1');
    try {
      const url = `${await app.getUrl()}/api/v1/signup`;
      const post = async (payload: unknown) => {
        const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
        return { status: res.status, code: (await res.json()).code };
      };
      for (const payload of [{}, body]) expect(await post(payload)).toEqual({ status: 403, code: SIGNUP_DISABLED_CODE });
      expect(signup).not.toHaveBeenCalled();
      set({ SIGNUP_OPEN: '1' });
      expect((await post({})).status).toBe(400);
      expect((await post(body)).status).toBe(200);
      expect(signup).toHaveBeenCalledTimes(1);
    } finally {
      await app.close();
    }
  });

  it('OnboardingService.signup refuses with 403 SIGNUP_DISABLED and touches nothing', async () => {
    for (const env of [{}, { SIGNUP_DISABLED: '1' }, { SIGNUP_OPEN: '1', SIGNUP_DISABLED: '1' }]) {
      set(env);
      const { svc, touched } = service();
      await expect(svc.signup(body)).rejects.toMatchObject({ status: 403, response: { code: SIGNUP_DISABLED_CODE } });
      expect(touched).toEqual([]);
    }
  });

  it('opened: sign-up goes on to its ordinary work', async () => {
    set({ SIGNUP_OPEN: '1' });
    const { svc, touched } = service();
    await expect(svc.signup(body)).rejects.toThrow(/unexpected call: prisma\.client\./);
    expect(touched.length).toBeGreaterThan(0);
  });

  it('only sign-up reads the switch: invitations, claim links, resets and sign-in never do', () => {
    const readers = walk(SRC)
      .filter((f) => /signupOpen\(|assertSignupOpen\(|SignupOpenGuard|SIGNUP_(OPEN|DISABLED)/.test(fs.readFileSync(f, 'utf8')))
      .map((f) => path.relative(SRC, f).replace(/\\/g, '/'))
      .sort();
    expect(readers).toEqual([
      'config/env-schema.ts',
      'onboarding/onboarding.controller.ts',
      'onboarding/onboarding.service.ts',
      'onboarding/signup-switch.ts',
    ]);
    // In the controller it sits on `signup` alone.
    for (const handler of ['requestReset', 'completeReset', 'listPendingInvites', 'createInvite', 'createUserDirect', 'inviteDetails', 'acceptInvite'] as const) {
      const guards = (Reflect.getMetadata(GUARDS_METADATA, OnboardingController.prototype[handler]) as unknown[] | undefined) ?? [];
      expect(guards).not.toContain(SignupOpenGuard);
    }
  });

  // An organisation is a Tenant row. These are the only files that create one; of them only
  // onboarding.service.ts (`signup`) can be reached without an existing account. A new writer
  // turns this red so its author decides whether it is self-serve and needs SignupOpenGuard.
  it('every writer of a Tenant row is accounted for', () => {
    const writers = walk(SRC)
      .filter((f) => /\btenant\s*\.\s*(create|createMany|upsert)\s*\(/.test(fs.readFileSync(f, 'utf8')))
      .map((f) => path.relative(SRC, f).replace(/\\/g, '/'))
      .sort();
    expect(writers).toEqual([
      'customers/customer-business.service.ts', // owner console: a location under an existing customer
      'customers/customer-console.service.ts', // owner console: a new customer
      'onboarding/onboarding.service.ts', // self-serve sign-up — guarded
      'security/system-tenant.ts', // the internal system tenant, at boot
      'tenants/tenants.controller.ts', // a signed-in admin adds a location to their own organisation
    ]);
  });
});
