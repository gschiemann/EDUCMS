/**
 * V-5 (launch security re-audit, 2026-10-11; per network since 2026-12-25) —
 * password sign-in throttle for one address. Wrong passwords from one network
 * are backed off and then soft-locked on that network; a hundred over all
 * networks lock the address everywhere; a correct password during a lock is
 * refused; known and unknown addresses get the same answer; Redis down falls
 * back to the per-IP limit (allows).
 */
import { HttpException, UnauthorizedException } from '@nestjs/common';
import { fakeRedis } from '../../test/fake-redis';
import { AuthController } from './auth.controller';
import {
  AUTH_TEMP_LOCKED,
  LOGIN_ADDRESS_LOCK_AFTER,
  LOGIN_LOCK_AFTER,
  LOGIN_LOCK_MS,
  LoginAttemptLimiter,
  backoffMsFor,
  type LimiterRedis,
} from './login-attempt-limiter';

function controllerWith(redis: LimiterRedis | null, validUserFor: (email: string, pw: string) => any) {
  const authService = {
    validateUser: jest.fn(async (e: string, p: string) => validUserFor(e, p)),
    tenantIdForEmail: jest.fn().mockResolvedValue(null),
    login: jest.fn().mockResolvedValue({ access_token: 't', user: {} }),
    mfaPolicyForUser: jest.fn().mockResolvedValue({ required: false, reasons: [], enrolled: false, blocking: false, enforceAfter: null, tenantEnforced: false, inGrace: false }),
  };
  const prisma = { client: { auditLog: { create: jest.fn().mockResolvedValue({}) }, tenant: { upsert: jest.fn().mockResolvedValue({}) } } };
  const controller = new AuthController(authService as any, { publisher: redis } as any, prisma as any);
  return { controller, authService, prisma };
}

const req = (ip: string): any => ({ ip, headers: { 'x-forwarded-for': ip, 'user-agent': 'jest' } });

async function outcome(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'ok';
  } catch (e) {
    if (e instanceof UnauthorizedException) return '401';
    if (e instanceof HttpException && e.getStatus() === 429) return `429:${(e.getResponse() as any).code}`;
    throw e;
  }
}

describe('V-5 per-account login throttle', () => {
  it('backoff grows exponentially from the 5th failure and caps at 60 s', () => {
    expect(backoffMsFor(4)).toBe(0);
    expect(backoffMsFor(5)).toBe(1000);
    expect(backoffMsFor(8)).toBe(8000);
    expect(backoffMsFor(19)).toBe(60_000);
  });

  describe('which sign-ins a run of wrong passwords holds', () => {
    const EMAIL = 'admin@acme.edu';
    const HOME = '203.0.113.50';
    let clock: { now: number };
    let nowSpy: jest.SpyInstance;
    let api: ReturnType<typeof controllerWith>;
    beforeEach(() => {
      clock = { now: 1_000_000 };
      nowSpy = jest.spyOn(Date, 'now').mockImplementation(() => clock.now);
      api = controllerWith(fakeRedis(() => clock.now), (_e, pw) => (pw === 'right' ? { id: 'u1', email: EMAIL, tenantId: 't1' } : null));
    });
    afterEach(() => nowSpy.mockRestore());

    const signIn = (password: string, from: string, email = EMAIL) =>
      outcome(api.controller.login({ email, password } as any, req(from)));
    /** `n` wrong passwords, each after the last one's backoff: only a LOCK may refuse. */
    const wrong = async (n: number, from: (i: number) => string) => {
      for (let i = 0; i < n; i++) {
        expect(await signIn(`guess-${i}`, from(i), 'Admin@Acme.edu')).toBe('401');
        clock.now += backoffMsFor(i + 1) + 1;
      }
    };
    const locks = () =>
      api.prisma.client.auditLog.create.mock.calls
        .map((c: any[]) => c[0].data)
        .filter((row: any) => row.action === 'AUTH_LOGIN_LOCKED')
        .map((row: any) => JSON.parse(row.details));

    it('twenty from one network hold the address there, the right password too, and nowhere else', async () => {
      // One network is the client address the rate limits use, whatever is written before or after it.
      await wrong(LOGIN_LOCK_AFTER, (i) => `192.0.2.${i}, 198.51.100.7, 10.0.4.${i}`);
      expect(await signIn('right', '198.51.100.7')).toBe(`429:${AUTH_TEMP_LOCKED}`);
      expect(await signIn('right', HOME)).toBe('ok');
      expect(locks()).toEqual([expect.objectContaining({ failures: LOGIN_LOCK_AFTER, lockMinutes: 15, scope: 'network' })]);
      // Signing in elsewhere does not end the lock; time does.
      expect(await signIn('right', '198.51.100.7')).toBe(`429:${AUTH_TEMP_LOCKED}`);
      clock.now += LOGIN_LOCK_MS + 1;
      expect(await signIn('right', '198.51.100.7')).toBe('ok');
    });

    it('a hundred over many networks hold the address on every network', async () => {
      for (let i = 0; i < LOGIN_ADDRESS_LOCK_AFTER; i++) expect(await signIn('guess', `198.51.100.${i}`)).toBe('401');
      expect(await signIn('right', HOME)).toBe(`429:${AUTH_TEMP_LOCKED}`);
      expect(locks()).toEqual([expect.objectContaining({ failures: LOGIN_ADDRESS_LOCK_AFTER, lockMinutes: 15, scope: 'address' })]);
      // Another person is not held.
      expect(await signIn('right', HOME, 'someone-else@acme.edu')).toBe('ok');
      clock.now += LOGIN_LOCK_MS + 1;
      expect(await signIn('right', HOME)).toBe('ok');
    });

    it('the addresses of one IPv6 /64 are one network, the next /64 is another', async () => {
      await wrong(LOGIN_LOCK_AFTER, (i) => `2001:db8:1:2::${(i + 1).toString(16)}`);
      expect(await signIn('right', '2001:db8:1:2:aaaa:bbbb:cccc:dddd')).toBe(`429:${AUTH_TEMP_LOCKED}`);
      expect(await signIn('right', '2001:db8:1:3::1')).toBe('ok');
    });

    it('a right password clears the wrong ones on its own network only', async () => {
      await wrong(LOGIN_LOCK_AFTER - 1, () => '198.51.100.7');
      await wrong(4, () => HOME);
      expect(await signIn('right', HOME)).toBe('ok');
      // At home the count starts again: four more misses are still no backoff.
      for (let i = 0; i < 4; i++) expect(await signIn('typo', HOME)).toBe('401');
      expect(await signIn('right', HOME)).toBe('ok');
      // On the other network the twentieth still locks.
      expect(await signIn('guess', '198.51.100.7')).toBe('401');
      expect(await signIn('right', '198.51.100.7')).toBe(`429:${AUTH_TEMP_LOCKED}`);
    });

    it('a right password does not clear the count over all networks', async () => {
      for (let i = 0; i < LOGIN_ADDRESS_LOCK_AFTER - 1; i++) await signIn('guess', `198.51.100.${i}`);
      expect(await signIn('right', HOME)).toBe('ok');
      expect(await signIn('guess', '192.0.2.1')).toBe('401');
      expect(await signIn('right', HOME)).toBe(`429:${AUTH_TEMP_LOCKED}`);
    });
  });

  it('rapid guesses past the 5th are refused with 429 before the password is checked', async () => {
    const clock = { now: 5_000_000 };
    const redis = fakeRedis(() => clock.now);
    const { controller, authService } = controllerWith(redis, () => null);
    for (let i = 0; i < 5; i++) {
      expect(await outcome(controller.login({ email: 'x@acme.edu', password: 'no' } as any, req('10.0.0.99')))).toBe('401');
    }
    const checksBefore = authService.validateUser.mock.calls.length;
    expect(await outcome(controller.login({ email: 'x@acme.edu', password: 'no' } as any, req('10.0.0.99')))).toBe(`429:${AUTH_TEMP_LOCKED}`);
    expect(authService.validateUser.mock.calls.length).toBe(checksBefore);
  });

  describe('attempts sent at the same moment', () => {
    const IP = '10.0.0.99';
    const PERSON = { id: 'u1', email: 'x@acme.edu', tenantId: 't1' };
    const at = (ip: string, password: string) => ({ email: 'x@acme.edu', password, ip });
    async function burst(
      { controller }: ReturnType<typeof controllerWith>,
      attempts: Array<{ email: string; password: string; ip: string }>,
    ) {
      const all = await Promise.all(attempts.map(({ ip, ...body }) => outcome(controller.login(body as any, req(ip)))));
      return { all, checked: all.filter((o) => !o.startsWith('429')).length };
    }

    it('from one network: five are checked, the rest are refused before the password is looked at', async () => {
      const clock = { now: 5_000_000 };
      const api = controllerWith(fakeRedis(() => clock.now), (_e, pw) => (pw === 'right' ? PERSON : null));
      const out = await burst(api, [...Array(60).fill(at(IP, 'no')), at(IP, 'right')]);
      expect(out.checked).toBe(5);
      expect(api.authService.validateUser).toHaveBeenCalledTimes(5);
      expect(out.all.at(-1)).toBe(`429:${AUTH_TEMP_LOCKED}`);
      // The refused ones are not failures: after the backoff the person signs in.
      clock.now += backoffMsFor(5) + 1;
      expect(await outcome(api.controller.login({ email: 'x@acme.edu', password: 'right' } as any, req(IP)))).toBe('ok');
    });

    it('after a backoff, one at a time', async () => {
      const clock = { now: 5_000_000 };
      const api = controllerWith(fakeRedis(() => clock.now), () => null);
      await burst(api, Array(5).fill(at(IP, 'no')));
      for (let n = 5; n < LOGIN_LOCK_AFTER; n++) {
        clock.now += backoffMsFor(n) + 1;
        expect((await burst(api, Array(10).fill(at(IP, 'no')))).checked).toBe(1);
      }
      clock.now += 60_001;
      expect((await burst(api, [at(IP, 'no')])).checked).toBe(0); // the twentieth locked it
    });

    it('from many networks: a hundred are checked, and the address is locked', async () => {
      const clock = { now: 5_000_000 };
      const api = controllerWith(fakeRedis(() => clock.now), () => null);
      const out = await burst(api, Array.from({ length: 240 }, (_, i) => at(`198.51.100.${i}`, 'no')));
      expect(out.checked).toBe(LOGIN_ADDRESS_LOCK_AFTER);
      expect((await burst(api, [at('203.0.113.50', 'no')])).checked).toBe(0);
      clock.now += LOGIN_LOCK_MS + 1;
      expect((await burst(api, [at('203.0.113.50', 'no')])).checked).toBe(1);
    });

    it('a password that could not be checked is not a wrong one', async () => {
      const clock = { now: 5_000_000 };
      const api = controllerWith(fakeRedis(() => clock.now), (_e, pw) => {
        if (pw === 'away') throw new Error('database away');
        return pw === 'right' ? PERSON : null;
      });
      for (let i = 0; i < 30; i++) {
        await expect(api.controller.login({ email: 'x@acme.edu', password: 'away' } as any, req(IP))).rejects.toThrow('database away');
      }
      expect(await outcome(api.controller.login({ email: 'x@acme.edu', password: 'right' } as any, req(IP)))).toBe('ok');
    });

    it('many right passwords over a day never add up to a lock', async () => {
      const clock = { now: 5_000_000 };
      const api = controllerWith(fakeRedis(() => clock.now), () => PERSON);
      for (let i = 0; i < LOGIN_ADDRESS_LOCK_AFTER + 20; i++) {
        expect(await outcome(api.controller.login({ email: 'x@acme.edu', password: 'right' } as any, req(IP)))).toBe('ok');
      }
    });
  });

  it('known and unknown addresses get identical answers (not an existence oracle)', async () => {
    const run = async (email: string) => {
      const clock = { now: 9_000_000 };
      const { controller } = controllerWith(fakeRedis(() => clock.now), () => null);
      const seq: string[] = [];
      for (let i = 0; i < 7; i++) seq.push(await outcome(controller.login({ email, password: 'no' } as any, req('10.1.0.1'))));
      return seq;
    };
    expect(await run('real.admin@acme.edu')).toEqual(await run('nobody-000@acme.edu'));
  });

  describe('a completed password reset (the refusal offers it as the way out)', () => {
    const A = '198.51.100.7';
    const B = '2001:db8:1:2::1';
    const HOME = '203.0.113.50';
    let clock: { now: number };
    let limiter: LoginAttemptLimiter;
    const fail = async (n: number, ip: (i: number) => string, email = 'Locked@Acme.edu') => {
      for (let i = 0; i < n; i++) await limiter.recordFailure(email, ip(i));
    };
    const held = (ip: string, email = 'locked@acme.edu') => limiter.check(email, ip).then(() => false, (e) => e instanceof HttpException);
    beforeEach(() => {
      clock = { now: 20_000_000 };
      const redis = fakeRedis(() => clock.now);
      limiter = new LoginAttemptLimiter(() => redis);
    });

    it('clears the lock on every network, and the counts', async () => {
      await fail(LOGIN_LOCK_AFTER, () => A);
      await fail(LOGIN_LOCK_AFTER, () => B);
      await fail(4, () => HOME);
      expect([await held(A), await held(B)]).toEqual([true, true]);
      // Same normalisation as the lock key: case and surrounding space do not matter.
      await limiter.clearAfterPasswordReset('  LOCKED@acme.edu ');
      expect([await held(A), await held(B)]).toEqual([false, false]);
      // The failure counts start again from zero: one more miss is not a backoff.
      for (const ip of [A, B, HOME]) {
        expect(await limiter.recordFailure('locked@acme.edu', ip)).toEqual({ failures: 1, locked: false });
        expect(await held(ip)).toBe(false);
      }
    });

    it('clears a lock on the address everywhere, and its count', async () => {
      await fail(LOGIN_ADDRESS_LOCK_AFTER, (i) => `198.51.100.${i}`);
      expect(await held(HOME)).toBe(true);
      await limiter.clearAfterPasswordReset('locked@acme.edu');
      expect(await held(HOME)).toBe(false);
      await fail(LOGIN_ADDRESS_LOCK_AFTER - 1, (i) => `198.51.100.${i}`);
      expect(await held(HOME)).toBe(false);
    });

    it('leaves other addresses locked', async () => {
      await fail(LOGIN_LOCK_AFTER, () => A, 'other@acme.edu');
      await limiter.clearAfterPasswordReset('someone-else@acme.edu');
      expect(await held(A, 'other@acme.edu')).toBe(true);
    });

    it('a lock that starts later holds its full 15 minutes, and clears with the next reset', async () => {
      await limiter.clearAfterPasswordReset('locked@acme.edu');
      clock.now += 29 * 60_000;
      await fail(LOGIN_LOCK_AFTER, () => A);
      clock.now += LOGIN_LOCK_MS - 1;
      expect(await held(A)).toBe(true);
      await limiter.clearAfterPasswordReset('locked@acme.edu');
      expect(await held(A)).toBe(false);
    });
  });

  it('Redis unavailable: fails open to the per-IP limit (no 429 from this layer)', async () => {
    const broken: LimiterRedis = {
      get: async () => { throw new Error('down'); },
      incr: async () => { throw new Error('down'); },
      decr: async () => { throw new Error('down'); },
      pexpire: async () => { throw new Error('down'); },
      set: async () => { throw new Error('down'); },
      pttl: async () => { throw new Error('down'); },
      del: async () => { throw new Error('down'); },
    };
    const limiter = new LoginAttemptLimiter(() => broken);
    await expect(limiter.check('a@b.c', '10.2.0.1')).resolves.toBeUndefined();
    await expect(limiter.reserve('a@b.c', '10.2.0.1')).resolves.toBeNull();
    await expect(limiter.recordFailure('a@b.c', '10.2.0.1')).resolves.toBeNull();
    await expect(limiter.recordSuccess('a@b.c', '10.2.0.1')).resolves.toBeUndefined();
    await expect(limiter.clearAfterPasswordReset('a@b.c')).resolves.toBeUndefined();
    const { controller } = controllerWith(null, (_e, pw) => (pw === 'right' ? { id: 'u1', email: 'a@b.c', tenantId: 't1' } : null));
    for (let i = 0; i < 25; i++) await outcome(controller.login({ email: 'a@b.c', password: 'no' } as any, req('10.2.0.1')));
    expect(await outcome(controller.login({ email: 'a@b.c', password: 'right' } as any, req('10.2.0.1')))).toBe('ok');
  });
});
