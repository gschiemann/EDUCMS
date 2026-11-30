/**
 * The server-side sign-up switch (signup-switch.ts): with `SIGNUP_DISABLED=1` the self-serve
 * sign-up route answers 403 `SIGNUP_DISABLED` and writes nothing; unset, nothing changes; and the
 * routes that add people to an EXISTING organisation never read the switch.
 */
import * as fs from 'fs';
import * as path from 'path';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { OnboardingController } from './onboarding.controller';
import { OnboardingService } from './onboarding.service';
import { SIGNUP_DISABLED_CODE, SignupOpenGuard, assertSignupOpen, signupDisabled } from './signup-switch';

const SRC = path.resolve(__dirname, '..');

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith('.ts') && !e.name.endsWith('.spec.ts') && !e.name.endsWith('.d.ts')) out.push(p);
  }
  return out;
}

describe('SIGNUP_DISABLED — the API sign-up switch', () => {
  const saved = process.env.SIGNUP_DISABLED;
  afterEach(() => {
    if (saved === undefined) delete process.env.SIGNUP_DISABLED;
    else process.env.SIGNUP_DISABLED = saved;
  });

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

  it('is on only for exactly "1"', () => {
    expect(signupDisabled({})).toBe(false);
    expect(signupDisabled({ SIGNUP_DISABLED: '' })).toBe(false);
    expect(signupDisabled({ SIGNUP_DISABLED: '0' })).toBe(false);
    expect(signupDisabled({ SIGNUP_DISABLED: 'true' })).toBe(false);
    expect(signupDisabled({ SIGNUP_DISABLED: '1' })).toBe(true);
    expect(() => assertSignupOpen({})).not.toThrow();
  });

  it('POST /signup carries the guard, so the refusal comes before the body is validated', () => {
    const guards = Reflect.getMetadata(GUARDS_METADATA, OnboardingController.prototype.signup) as unknown[] | undefined;
    expect(guards).toEqual([SignupOpenGuard]);
  });

  it('the guard answers 403 SIGNUP_DISABLED when set and lets the request through when unset', () => {
    delete process.env.SIGNUP_DISABLED;
    expect(new SignupOpenGuard().canActivate()).toBe(true);
    process.env.SIGNUP_DISABLED = '1';
    let thrown: any = null;
    try {
      new SignupOpenGuard().canActivate();
    } catch (e) {
      thrown = e;
    }
    expect(thrown?.getStatus?.()).toBe(403);
    expect(thrown?.getResponse?.()).toMatchObject({ code: SIGNUP_DISABLED_CODE });
  });

  it('OnboardingService.signup refuses with 403 SIGNUP_DISABLED and touches nothing', async () => {
    process.env.SIGNUP_DISABLED = '1';
    const { svc, touched } = service();
    await expect(svc.signup(body)).rejects.toMatchObject({ status: 403, response: { code: SIGNUP_DISABLED_CODE } });
    expect(touched).toEqual([]);
  });

  it('unset: sign-up goes on to its ordinary work', async () => {
    delete process.env.SIGNUP_DISABLED;
    const { svc, touched } = service();
    await expect(svc.signup(body)).rejects.toThrow(/unexpected call: prisma\.client\./);
    expect(touched.length).toBeGreaterThan(0);
  });

  it('only sign-up reads the switch: invitations, claim links, resets and sign-in never do', () => {
    const readers = walk(SRC)
      .filter((f) => /signupDisabled\(|assertSignupOpen\(|SignupOpenGuard|SIGNUP_DISABLED/.test(fs.readFileSync(f, 'utf8')))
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
