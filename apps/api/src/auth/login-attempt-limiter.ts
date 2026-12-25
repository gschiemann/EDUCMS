/**
 * Password sign-in throttle for one email address (2026-10-11, launch security
 * re-audit V-5; counted per network since 2026-12-25).
 *
 * `POST /auth/login` already has a per-IP `@Throttle` (10/min). This counts
 * FAILED password attempts per normalized email, in Redis so every replica
 * shares the counts. Two counts, both over 15 minutes:
 *
 * PER ADDRESS AND NETWORK (`clientNetwork`: an IPv4 address, an IPv6 /64). It
 * holds the address on that network only:
 *   - failures 1..4 within the window: no delay;
 *   - from the 5th: exponential backoff — the next attempt is refused until
 *     2^(n-5) seconds have passed (1 s, 2 s, 4 s … capped at 60 s);
 *   - at 20 failures: a 15-minute soft lock.
 *
 * PER ADDRESS, all networks together: at 100 failures a 15-minute soft lock on
 * every network.
 *
 * A CORRECT password during a backoff or lock is refused too (that is the
 * point).
 *
 * NOT AN ACCOUNT ORACLE: the key is the address the caller typed, whether or
 * not an account exists, so a known and an unknown address are throttled and
 * answered identically.
 *
 * FAILS OPEN to the per-IP limit: if Redis is unreachable, `check` allows and
 * `record*` are no-ops (logged once per minute). Sign-in must never be taken
 * down by a Redis blip; the per-IP throttle and argon2's cost still apply.
 *
 * Success clears that network's failure count (not an active lock — the lock is
 * checked before the password is ever verified); the count over all networks
 * runs out on its own. A COMPLETED password reset clears everything on every
 * network, the locks included (`clearAfterPasswordReset`): the refusal message
 * offers the reset as the way out, and proving control of the mailbox through
 * a single-use link is a stronger proof than a correct password.
 */
import { HttpException, HttpStatus, Logger } from '@nestjs/common';
import { createHash, randomUUID } from 'crypto';
import { clientNetwork } from '../security/client-ip';

export const LOGIN_FAIL_WINDOW_MS = 15 * 60_000;
export const LOGIN_BACKOFF_AFTER = 5;
export const LOGIN_LOCK_AFTER = 20;
/** Failures for one address over all networks together. */
export const LOGIN_ADDRESS_LOCK_AFTER = 100;
export const LOGIN_LOCK_MS = 15 * 60_000;
const BACKOFF_CAP_MS = 60_000;
/** Longer than any count or lock lives, so nothing from before a reset can come back. */
const RESET_MARK_MS = LOGIN_FAIL_WINDOW_MS + LOGIN_LOCK_MS;

export const AUTH_TEMP_LOCKED = 'AUTH_TEMP_LOCKED';

/** The subset of ioredis this needs (so a test can hand in a fake). */
export interface LimiterRedis {
  get(key: string): Promise<string | null>;
  incr(key: string): Promise<number>;
  pexpire(key: string, ms: number): Promise<number>;
  set(key: string, value: string, mode: 'PX', ms: number): Promise<unknown>;
  pttl(key: string): Promise<number>;
  del(...keys: string[]): Promise<number>;
}

export function normalizeLoginEmail(email: string): string {
  return String(email || '').trim().toLowerCase();
}

function keyId(...parts: string[]): string {
  return createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 32);
}

const resetKey = (email: string) => `auth:login:reset:${keyId(normalizeLoginEmail(email))}`;

export function backoffMsFor(failures: number): number {
  if (failures < LOGIN_BACKOFF_AFTER) return 0;
  return Math.min(BACKOFF_CAP_MS, 1000 * 2 ** (failures - LOGIN_BACKOFF_AFTER));
}

export function lockedRefusal(retryAfterMs: number): HttpException {
  const retryAfterSeconds = Math.max(1, Math.ceil(retryAfterMs / 1000));
  return new HttpException(
    {
      code: AUTH_TEMP_LOCKED,
      message:
        'Too many sign-in attempts. Wait a few minutes and try again, or reset your password.',
      retryAfterSeconds,
    },
    HttpStatus.TOO_MANY_REQUESTS,
  );
}

export class LoginAttemptLimiter {
  private readonly logger = new Logger('LoginAttemptLimiter');
  private lastWarnAt = 0;

  constructor(private readonly redis: () => LimiterRedis | null | undefined) {}

  private warn(e: unknown) {
    const now = Date.now();
    if (now - this.lastWarnAt < 60_000) return;
    this.lastWarnAt = now;
    this.logger.warn(`per-account login throttle unavailable (falling back to the per-IP limit): ${(e as Error)?.message ?? e}`);
  }

  /**
   * What an address is counted under: on this network, and on every network.
   * The mark a completed reset leaves is part of both, so one write there
   * starts all of them afresh, whatever networks there were.
   */
  private async idsFor(r: LimiterRedis, email: string, ip: string | null) {
    const address = normalizeLoginEmail(email);
    const mark = (await r.get(resetKey(email))) ?? '';
    return { here: keyId(address, mark, clientNetwork(ip)), everywhere: keyId(address, mark) };
  }

  /** One more failure under `id`. The `lockAfter`-th locks it and starts a fresh count. */
  private async countFailure(r: LimiterRedis, id: string, lockAfter: number): Promise<number> {
    const failures = await r.incr(`auth:login:fail:${id}`);
    if (failures === 1) await r.pexpire(`auth:login:fail:${id}`, LOGIN_FAIL_WINDOW_MS);
    if (failures >= lockAfter) {
      await r.set(`auth:login:lock:${id}`, '1', 'PX', LOGIN_LOCK_MS);
      await r.del(`auth:login:fail:${id}`);
    }
    return failures;
  }

  /**
   * Throws 429 AUTH_TEMP_LOCKED while the address is backed off or locked on
   * this network, or locked on every network. `ip` is `clientIpFromRequest`.
   */
  async check(email: string, ip: string | null): Promise<void> {
    const r = this.redis();
    if (!r) return;
    let wait = 0;
    try {
      const { here, everywhere } = await this.idsFor(r, email, ip);
      const left = await Promise.all([
        r.pttl(`auth:login:lock:${here}`),
        r.pttl(`auth:login:next:${here}`),
        r.pttl(`auth:login:lock:${everywhere}`),
      ]);
      wait = Math.max(0, ...left);
    } catch (e) {
      this.warn(e);
      return;
    }
    if (wait > 0) throw lockedRefusal(wait);
  }

  /**
   * Record one failed password attempt. Returns the failure count in the
   * window and the lock this failure started, if any (for the caller's audit):
   * on this network, or on the address everywhere. Null when Redis is
   * unavailable.
   */
  async recordFailure(
    email: string,
    ip: string | null,
  ): Promise<{ failures: number; locked: false | 'network' | 'address' } | null> {
    const r = this.redis();
    if (!r) return null;
    try {
      const { here, everywhere } = await this.idsFor(r, email, ip);
      const failures = await this.countFailure(r, here, LOGIN_LOCK_AFTER);
      const total = await this.countFailure(r, everywhere, LOGIN_ADDRESS_LOCK_AFTER);
      // A reset's mark stays while anything is counted under it.
      await r.pexpire(resetKey(email), RESET_MARK_MS);
      if (total >= LOGIN_ADDRESS_LOCK_AFTER) return { failures: total, locked: 'address' };
      if (failures >= LOGIN_LOCK_AFTER) return { failures, locked: 'network' };
      const backoff = backoffMsFor(failures);
      if (backoff > 0) await r.set(`auth:login:next:${here}`, '1', 'PX', backoff);
      return { failures, locked: false };
    } catch (e) {
      this.warn(e);
      return null;
    }
  }

  /**
   * Called after a password reset has been completed and committed: the locks,
   * the backoffs and the failure counts for that address end on every network,
   * so the account can sign in with its new password at once. Best-effort like
   * the rest of this class: a Redis failure never fails the reset (the lock
   * then lapses on its own, at most `LOGIN_LOCK_MS` later).
   */
  async clearAfterPasswordReset(email: string): Promise<void> {
    const r = this.redis();
    if (!r) return;
    try {
      await r.set(resetKey(email), randomUUID(), 'PX', RESET_MARK_MS);
    } catch (e) {
      this.warn(e);
    }
  }

  async recordSuccess(email: string, ip: string | null): Promise<void> {
    const r = this.redis();
    if (!r) return;
    try {
      const { here } = await this.idsFor(r, email, ip);
      await r.del(`auth:login:fail:${here}`, `auth:login:next:${here}`);
    } catch (e) {
      this.warn(e);
    }
  }
}
