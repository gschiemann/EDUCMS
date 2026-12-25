/**
 * How many paid AI calls run at once, and how many one person starts (2026-12-25).
 *
 * An image, a board or an "edit with words" takes a place for its organisation, then reads the
 * included allowance (in that order), and gives the place back when it ends, however it ends.
 *
 *   - An organisation runs as many at once as it has images (or boards) left, never more than
 *     AI_CALLS_AT_ONCE and never fewer than AI_CALLS_AT_ONCE_MIN. On its own AI key nothing runs
 *     out here, so it is AI_CALLS_AT_ONCE.
 *   - A person starts at most AI_CALLS_PER_PERSON_PER_MINUTE a minute (`AiPersonLimitGuard`).
 *
 * WHAT ONE CLICK IS, so nobody meets these in ordinary work: an AI picture, a Tweak, an "edit with
 * words" and "Design one with AI" are one call each, 10 seconds to 2 minutes long, and the button
 * waits for it. Generate on the Templates page is a queued job that draws two boards; the queue
 * takes no place here because it limits itself (two active jobs per location, three running per
 * process).
 *
 * FAILURE DIRECTION: open. Without Redis no place is counted and the allowance alone decides; the
 * person's count then runs in this process. A place whose process is gone expires in a minute, and
 * no call holds one longer than PLACE_LONGEST_MS.
 */
import {
  type CanActivate,
  type ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  Optional,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { RedisService } from '../realtime/redis.service';
import { checkIngestLimit } from '../security/ingest-rate-limit';

export const AI_CALLS_AT_ONCE = 10;
export const AI_CALLS_AT_ONCE_MIN = 3;
export const AI_CALLS_PER_PERSON_PER_MINUTE = 10;

/** A place lives this long unless its call renews it. */
export const PLACE_TTL_MS = 60_000;
const PLACE_RENEW_MS = 20_000;
/** Past the longest call there is; a call that never ends gives its place back all the same. */
export const PLACE_LONGEST_MS = 15 * 60_000;

/** AI_CALL_LIMITS_DISABLED=1 removes both limits. */
export function aiCallLimitsOff(): boolean {
  return process.env.AI_CALL_LIMITS_DISABLED === '1';
}

/** Which allowance the call draws on: images and boards are counted apart. */
export type AiCallKind = 'image' | 'board';

/** The organisation has as many calls running as it may. Nothing was sent, nothing was spent. */
export class AiCallsBusyException extends HttpException {
  constructor() {
    super(
      {
        code: 'AI_CALLS_BUSY',
        message:
          'Other AI requests are still running for this account, so this one did not start and nothing was used. Try again when one finishes.',
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}

export interface AiCallPlace {
  /** Throws AiCallsBusyException unless this call fits beside the ones running. `left`: the allowance. */
  assertRoom(left?: number): void;
  release(): void;
}

/** A call that is not counted: no Redis, the switch, or a caller with limits of its own. */
export const UNCOUNTED_PLACE: AiCallPlace = {
  assertRoom: () => undefined,
  release: () => undefined,
};

type PlacesRedis = Pick<
  NonNullable<RedisService['publisher']>,
  'multi' | 'zrem'
>;

/**
 * Take a place for `units` pictures or boards. The set holds one member per running call
 * (`<id>:<units>`, scored by when it expires), and is read in the same transaction it is written
 * in, so of two calls that start together one always sees the other. Throws when Redis does.
 */
export async function takeAiCallPlace(
  redis: PlacesRedis | null | undefined,
  kind: AiCallKind,
  orgTenantId: string,
  units = 1,
): Promise<AiCallPlace> {
  if (!redis || aiCallLimitsOff()) return UNCOUNTED_PLACE;
  const key = `ai:running:${kind}:${orgTenantId}`;
  const me = `${randomUUID()}:${units}`;
  const started = Date.now();
  const replies = await redis
    .multi()
    .zremrangebyscore(key, 0, started)
    .zadd(key, started + PLACE_TTL_MS, me)
    .zrange(key, 0, -1)
    .pexpire(key, PLACE_TTL_MS)
    .exec();
  const [error, running] = replies?.[2] ?? [];
  if (error || !Array.isArray(running)) {
    throw error ?? new Error('no answer about the AI calls running');
  }
  const others = (running as string[])
    .filter((member) => member !== me)
    .reduce((sum, member) => sum + (Number(member.split(':')[1]) || 1), 0);

  const renew = setInterval(() => {
    if (Date.now() - started > PLACE_LONGEST_MS) return clearInterval(renew);
    redis
      .multi()
      .zadd(key, Date.now() + PLACE_TTL_MS, me)
      .pexpire(key, PLACE_TTL_MS)
      .exec()
      .catch(() => undefined);
  }, PLACE_RENEW_MS);
  renew.unref();

  return {
    assertRoom(left = Infinity) {
      const room = Math.min(
        AI_CALLS_AT_ONCE,
        Math.max(AI_CALLS_AT_ONCE_MIN, left),
      );
      if (others > 0 && others + units > room) throw new AiCallsBusyException();
    },
    release() {
      clearInterval(renew);
      redis.zrem(key, me).catch(() => undefined);
    },
  };
}

/** On the routes that make a paid call. After the class guards, so the person is known. */
@Injectable()
export class AiPersonLimitGuard implements CanActivate {
  constructor(@Optional() private readonly redis?: RedisService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (aiCallLimitsOff()) return true;
    const { user } = context.switchToHttp().getRequest<{
      user?: { id?: string | null; apiKeyId?: string; tenantId?: string };
    }>();
    const { limited } = await checkIngestLimit(
      this.redis?.publisher,
      `ai-call:${user?.id ?? user?.apiKeyId ?? user?.tenantId}`,
      AI_CALLS_PER_PERSON_PER_MINUTE,
      60_000,
    );
    if (!limited) return true;
    throw new HttpException(
      {
        code: 'AI_CALLS_TOO_FAST',
        message: `That is more than ${AI_CALLS_PER_PERSON_PER_MINUTE} AI requests in a minute, so this one did not start and nothing was used. Wait a minute, then try again.`,
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}
