/**
 * Per-user rate limiter for the MFA challenge endpoint.
 *
 * Spec: 5 failed attempts per user per minute → 5-minute lockout.
 *
 * Why in-memory, not Redis: a malicious actor that scales attacks
 * across multiple API replicas to bypass an in-memory limiter is
 * already inside our perimeter. The `@Throttle` decorator on the
 * challenge route adds a per-IP layer through the NestJS global
 * limiter (in-memory / per-replica — see the ThrottlerModule note
 * in app.module.ts; effectively global at our committed
 * numReplicas:1), and the audit log records every failed attempt
 * for forensic review. The in-memory limiter is the third defense.
 *
 * If the API scales to >1 replica BOTH this limiter and the global
 * ThrottlerModule should migrate to Redis (SETNX-with-TTL here; a
 * fail-open Redis ThrottlerStorage there), but at our current size
 * the cost of a Redis round-trip per attempt outweighs the marginal
 * security gain.
 *
 * ── WHAT IS USED UP ONCE (2026-12-25) ─────────────────────────────────────
 * The same three controllers also ask here before they accept a second step:
 *   - a code from the authenticator app is accepted once per person and
 *     30-second step (`claimTotpStep`), on every path that takes one;
 *   - a sign-in challenge is finished once (`finishChallenge`), whichever
 *     second step finishes it.
 *
 * Each is one Redis `SET … PX … NX`, so replicas and restarts share it, and
 * this process also remembers what it granted.
 * FAILURE DIRECTION: when Redis does not answer, the memory of this process
 * decides alone. Sign-in keeps working; the claim then holds inside one
 * process and is forgotten at a restart.
 *
 * ── WRONG CODES OVER A DAY (2026-12-25) ───────────────────────────────────
 * Beside the five a minute: 20 WRONG codes for one person within 24 hours, and
 * sign-in codes (authenticator, backup, emailed) are refused for that person
 * until the window has moved on. `withinDay` checks one code under that rule.
 *   - Counted in Redis the way failed passwords are (login-attempt-limiter.ts).
 *   - A right code does not clear the count; it is not counted either.
 *   - The ways back in: a passkey, which is not counted or refused here; an
 *     admin's reset of two-step sign-in, which clears the count (`clear`); or
 *     waiting, 24 hours from the first wrong code at the most.
 *   - Setting an app up is not counted: that page has just shown the key.
 * FAILURE DIRECTION: when Redis does not answer, no day is counted and nobody
 * is refused for it; the five a minute above still hold.
 */

import { Injectable, HttpException, HttpStatus, Logger, Optional } from '@nestjs/common';
import { RedisService } from '../realtime/redis.service';

const MAX_ATTEMPTS_PER_MINUTE = 5;
const ATTEMPT_WINDOW_MS = 60_000;
const LOCKOUT_MS = 5 * 60_000;

/** A step is accepted for 90 s (its own 30 s and one step either side); the
 *  rest is room for clocks that differ. */
const TOTP_STEP_CLAIM_MS = 2 * 60_000;
/** Longer than a sign-in challenge can be open: its 5-minute token, plus the
 *  10 minutes of an emailed code sent at the end of it. */
const CHALLENGE_CLAIM_MS = 20 * 60_000;

export const MFA_WRONG_CODES_PER_DAY = 20;
const DAY_MS = 24 * 60 * 60_000;
const dayKey = (userId: string) => `auth:mfa:wrong:${userId}`;

interface UserAttemptState {
  attempts: number[]; // timestamps of failed attempts within window
  lockedUntil: number; // unix ms, 0 if not locked
}

@Injectable()
export class MfaRateLimiter {
  private readonly logger = new Logger('MfaRateLimiter');
  private states = new Map<string, UserAttemptState>();
  /** Claims this process granted: key → when it may be forgotten. */
  private claimed = new Map<string, number>();
  private lastWarnAt = 0;

  constructor(@Optional() private readonly redis?: RedisService) {}

  /**
   * Call BEFORE verifying the code. Throws 429 if the user is locked
   * out, otherwise returns silently.
   *
   * `userKey` should be the user id (not the email — the email may
   * not even reach us if the challenge token is opaque to the
   * client). Pre-challenge we trust the JWT sub.
   */
  check(userKey: string): void {
    const now = Date.now();
    const state = this.states.get(userKey);
    if (state?.lockedUntil && state.lockedUntil > now) {
      const secondsLeft = Math.ceil((state.lockedUntil - now) / 1000);
      throw new HttpException(
        {
          message: `Too many failed MFA attempts. Try again in ${secondsLeft} seconds.`,
          code: 'MFA_LOCKED_OUT',
          retryAfterSeconds: secondsLeft,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  /**
   * Call AFTER a verification attempt with the outcome. On
   * `success=true` the state is cleared. On failure the failed
   * timestamp is recorded and, if N-in-window exceeded, the user
   * is locked for LOCKOUT_MS.
   */
  record(userKey: string, success: boolean): void {
    const now = Date.now();
    if (success) {
      // Clear the slate on success — the user has proven they own the
      // account. A subsequent bad attempt resets the count.
      this.states.delete(userKey);
      return;
    }
    const existing = this.states.get(userKey) || { attempts: [], lockedUntil: 0 };
    existing.attempts = existing.attempts.filter((t) => t >= now - ATTEMPT_WINDOW_MS);
    existing.attempts.push(now);
    if (existing.attempts.length >= MAX_ATTEMPTS_PER_MINUTE) {
      existing.lockedUntil = now + LOCKOUT_MS;
      // Reset attempts after lockout starts so the lockout doesn't
      // immediately re-trigger on the next check.
      existing.attempts = [];
    }
    this.states.set(userKey, existing);
  }

  /**
   * Check one typed sign-in code, unless this person's wrong codes for the day
   * are used up: then it throws 429 MFA_DAY_LIMIT and the code is not looked at.
   *
   * The try is counted first and given back unless the code was wrong, so tries
   * made at the same moment never add up to more than the day allows.
   * `usedUp`: this was the wrong code that reached the limit.
   */
  async withinDay(
    userId: string,
    isRight: () => boolean | Promise<boolean>,
  ): Promise<{ ok: boolean; usedUp: boolean }> {
    const redis = this.redis?.publisher;
    const key = dayKey(userId);
    let tries = 0;
    let refusal: HttpException | null = null;
    try {
      tries = (await redis?.incr(key)) ?? 0;
      if (tries === 1) await redis!.pexpire(key, DAY_MS);
      if (tries > MFA_WRONG_CODES_PER_DAY) refusal = await this.dayRefusal(userId);
    } catch (e) {
      this.warn(e);
    }
    let wrong = false;
    try {
      if (refusal) throw refusal;
      wrong = !(await isRight());
      return { ok: !wrong, usedUp: wrong && tries === MFA_WRONG_CODES_PER_DAY };
    } finally {
      if (tries > 0 && !wrong) await redis!.decr(key).catch((e) => this.warn(e));
    }
  }

  /** The same refusal, asked for without trying a code; `null` = codes are open. */
  async dayUsedUp(userId: string): Promise<HttpException | null> {
    try {
      const wrong = Number((await this.redis?.publisher?.get(dayKey(userId))) ?? 0);
      return wrong >= MFA_WRONG_CODES_PER_DAY ? await this.dayRefusal(userId) : null;
    } catch (e) {
      this.warn(e);
      return null;
    }
  }

  private async dayRefusal(userId: string): Promise<HttpException> {
    const redis = this.redis!.publisher!;
    let left = await redis.pttl(dayKey(userId));
    if (left < 0) {
      // A count that lost its end would never lift.
      left = DAY_MS;
      await redis.pexpire(dayKey(userId), left);
    }
    return new HttpException(
      {
        code: 'MFA_DAY_LIMIT',
        message:
          'Too many wrong codes, so codes are paused for up to 24 hours. ' +
          'Use your passkey, or ask an admin to reset your two-step sign-in.',
        retryAfterSeconds: Math.max(1, Math.ceil(left / 1000)),
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }

  /** An admin reset this person's two-step sign-in: what was counted against
   *  the old one goes with it. Throws when Redis does not take it. */
  async clear(userId: string): Promise<void> {
    this.states.delete(userId);
    await this.redis?.publisher?.del(dayKey(userId));
  }

  /** True once per person and time step: this code is accepted now. False:
   *  it was already accepted, on this path or another. */
  claimTotpStep(userId: string, step: number): Promise<boolean> {
    return this.claim(`totp:${userId}:${step}`, TOTP_STEP_CLAIM_MS);
  }

  /** True once per sign-in challenge: the caller may finish the sign-in. */
  finishChallenge(challengeId: string): Promise<boolean> {
    return this.claim(`challenge:${challengeId}`, CHALLENGE_CLAIM_MS);
  }

  /** Was this challenge finished already? Asked first, so that a page whose
   *  answer got lost is sent back to the start and not asked for more codes. */
  async challengeFinished(challengeId: string): Promise<boolean> {
    const key = `challenge:${challengeId}`;
    if ((this.claimed.get(key) ?? 0) > Date.now()) return true;
    try {
      return (await this.redis?.publisher?.exists(`auth:mfa:${key}`)) === 1;
    } catch (e) {
      this.warn(e);
      return false;
    }
  }

  private async claim(key: string, ttlMs: number): Promise<boolean> {
    const now = Date.now();
    for (const [k, until] of this.claimed) if (until <= now) this.claimed.delete(k);
    if (this.claimed.has(key)) return false;
    // Before the await, so two requests in this process never both pass.
    this.claimed.set(key, now + ttlMs);
    try {
      // `null` is Redis saying the key exists. No Redis at all is `undefined`.
      return (await this.redis?.publisher?.set(`auth:mfa:${key}`, '1', 'PX', ttlMs, 'NX')) !== null;
    } catch (e) {
      this.warn(e);
      return true;
    }
  }

  private warn(e: unknown) {
    const now = Date.now();
    if (now - this.lastWarnAt < 60_000) return;
    this.lastWarnAt = now;
    this.logger.warn(
      `Redis did not answer; second-step claims are held in this process only, wrong codes per day are not counted: ${(e as Error)?.message ?? e}`,
    );
  }
}
