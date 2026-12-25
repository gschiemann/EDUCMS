/**
 * How many paid AI calls run at once for an organisation, and how many one person starts
 * (ai-call-limits.ts).
 *
 * The AI vendor is held open by each test, so "at once" is exact: a call counts as running until
 * the test lets it finish. The Redis stand-in keeps sorted sets and runs a MULTI in one go, like
 * the real one.
 */
jest.mock('./ai-providers', () => {
  const actual = jest.requireActual('./ai-providers');
  return { ...actual, dispatchAi: jest.fn() };
});

import { type INestApplication, HttpException, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { AddressInfo } from 'net';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RbacGuard } from '../auth/rbac.guard';
import { RedisService } from '../realtime/redis.service';
import { _resetIngestRateLimitMemoryForTests } from '../security/ingest-rate-limit';
import { TemplatesController } from '../templates/templates.controller';
import {
  AI_CALLS_AT_ONCE,
  AI_CALLS_AT_ONCE_MIN,
  AI_CALLS_PER_PERSON_PER_MINUTE,
  AiPersonLimitGuard,
  PLACE_LONGEST_MS,
  PLACE_TTL_MS,
  takeAiCallPlace,
} from './ai-call-limits';
import { AiController } from './ai.controller';
import { dispatchAi } from './ai-providers';
import { AiService } from './ai.service';

const dispatchMock = dispatchAi as unknown as jest.Mock;

const PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const BOARD =
  '<!doctype html><html><head><style>.stage{width:1920px;height:1080px;position:absolute;top:0;left:0;background:#23282f;color:#fff}</style></head>' +
  '<body><div class="stage"><h1 data-field="headline">Board</h1><script>var s=1;</script></div></body></html>';

/** Enough turns of the event loop for every request started so far to reach the vendor. */
const settle = async () => {
  for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r));
};

/** Sorted sets, with a MULTI that runs its commands together and answers `[error, reply]` each. */
function redisStandIn() {
  const sets = new Map<string, Map<string, number>>();
  const set = (key: string) => {
    if (!sets.has(key)) sets.set(key, new Map());
    return sets.get(key)!;
  };
  const run = {
    zremrangebyscore: (key: string, min: number, max: number) => {
      const gone = [...set(key)].filter(([, s]) => s >= min && s <= max);
      gone.forEach(([member]) => set(key).delete(member));
      return gone.length;
    },
    zadd: (key: string, score: number, member: string) => {
      const isNew = !set(key).has(member);
      set(key).set(member, score);
      return isNew ? 1 : 0;
    },
    zrange: (key: string) => [...set(key).keys()],
    zcard: (key: string) => set(key).size,
    zrem: (key: string, member: string) => (set(key).delete(member) ? 1 : 0),
    pexpire: () => 1,
  };
  type Command = keyof typeof run;
  const client: any = {
    status: 'ready',
    sets,
    multi() {
      const queued: Array<() => unknown> = [];
      const chain: any = {
        exec: async () => queued.map((command) => [null, command()]),
      };
      for (const name of Object.keys(run) as Command[]) {
        chain[name] = (...args: any[]) => {
          queued.push(() => (run[name] as any)(...args));
          return chain;
        };
      }
      return chain;
    },
  };
  for (const name of Object.keys(run) as Command[]) {
    client[name] = jest.fn(async (...args: any[]) =>
      (run[name] as any)(...args),
    );
  }
  /** Calls holding a place, whatever they are for. */
  client.places = () =>
    [...sets]
      .filter(([key]) => key.startsWith('ai:running:'))
      .reduce((n, [, s]) => n + s.size, 0);
  client.failures = () =>
    [...sets]
      .filter(([key]) => key.includes('fail'))
      .reduce((n, [, s]) => n + s.size, 0);
  return client;
}

/** `t1` and `t2` are locations of one organisation, `other` is another. */
const ORG: Record<string, string> = { t1: 'org', t2: 'org', other: 'other' };

/** An allowance counted from the ledger, as the real one is: what is included, less what was made. */
function allowanceOf(included: number, ledger: any[]) {
  const left = () => Math.max(0, included - ledger.length);
  const check = async (_tenantId: string, needed = 1) => {
    if (left() < needed) {
      throw new HttpException(
        { code: 'AI_CAP_REACHED', message: 'used up' },
        402,
      );
    }
    return { left: left() };
  };
  return {
    orgTenantIdFor: jest.fn(async (id: string) => ORG[id] ?? id),
    entitlement: jest.fn(async () => ({ plan: 'ai' })),
    snapshot: jest.fn(async () => ({
      orgTenantId: 'org',
      screens: 3,
      includedMicros: 7_500_000,
      usedMicros: 0,
      includedCredits: 750,
      usedCredits: 0,
      resetAt: '2026-12-31T00:00:00.000Z',
      perScreenUsd: 2.5,
      floorUsd: 5,
    })),
    assertImagesAvailable: jest.fn((id: string) => check(id)),
    assertBoardsAvailable: jest.fn((id: string, n: number) => check(id, n)),
  };
}

function setUp({
  included = 100,
  redis = redisStandIn(),
  ownKey = false,
}: { included?: number; redis?: any; ownKey?: boolean } = {}) {
  const ledger: any[] = [];
  const tenant = (id: string) => ({
    id,
    parentId: null,
    name: 'Riverside',
    aiModel: null,
    aiProvider: ownKey ? 'openai' : null,
    aiKeyEncrypted: ownKey ? 'enc' : null,
  });
  const prisma = {
    client: {
      tenant: {
        findUnique: jest.fn(async ({ where }: any) => tenant(where.id)),
        update: jest.fn(async () => ({})),
      },
      tenantBranding: { findUnique: jest.fn(async () => null) },
      auditLog: { create: jest.fn(async ({ data }: any) => data) },
      asset: {
        create: jest.fn(async ({ data }: any) => ({ id: 'a1', ...data })),
      },
    },
  };
  const allowance = allowanceOf(included, ledger);
  const meter = {
    record: jest.fn(async () => 0),
    recordFixed: jest.fn(async (row: any) => ledger.push(row)),
  };
  const service = new AiService(
    prisma as any,
    { publisher: redis } as any,
    {
      upload: jest.fn(async (p: string) => `https://files.example/${p}`),
      delete: jest.fn(),
    } as any,
    { analyzeDesignReference: jest.fn(async () => null) } as any,
    { isConfigured: () => false, search: jest.fn(async () => null) } as any,
    {
      resolveMenuForLocation: jest.fn(async () => ({
        categories: [],
        items: [],
      })),
    } as any,
    meter as any,
    allowance as any,
  );
  return { service, redis, allowance, ledger };
}

/** Start `n` calls, let them get as far as they can, and say how each one stands. */
async function start(n: number, call: () => Promise<unknown>) {
  const results: Array<'running' | 'done' | HttpException> =
    Array(n).fill('running');
  const all = Array.from({ length: n }, (_, i) =>
    call().then(
      () => void (results[i] = 'done'),
      (e) => void (results[i] = e),
    ),
  );
  await settle();
  return {
    all: Promise.all(all),
    results,
    running: () => results.filter((r) => r === 'running').length,
    refused: () =>
      results.filter((r): r is HttpException => r instanceof HttpException),
  };
}

const BUSY = {
  code: 'AI_CALLS_BUSY',
  message:
    'Other AI requests are still running for this account, so this one did not start and nothing was used. Try again when one finishes.',
};

let fetchSpy: jest.SpyInstance;
/** Answer the vendor calls that are waiting, oldest first; all of them unless `n` is given. */
let answer: (n?: number, ok?: boolean) => Promise<void>;
let waiting: Array<(ok: boolean) => void>;

beforeEach(() => {
  process.env.ANTHROPIC_API_KEY = 'sk-ant-platform';
  process.env.OPENAI_API_KEY = 'sk-openai-platform';
  delete process.env.AI_CALL_LIMITS_DISABLED;
  _resetIngestRateLimitMemoryForTests();
  waiting = [];
  answer = async (n = waiting.length, ok = true) => {
    waiting.splice(0, n).forEach((finish) => finish(ok));
    await settle();
  };
  const image = { data: [{ b64_json: PNG_B64 }] };
  fetchSpy = jest.spyOn(global, 'fetch' as any).mockImplementation(
    () =>
      new Promise((resolve) =>
        waiting.push((ok) =>
          resolve({
            ok,
            status: ok ? 200 : 500,
            json: async () => (ok ? image : { error: { message: 'boom' } }),
            text: async () =>
              JSON.stringify(ok ? image : { error: { message: 'boom' } }),
          }),
        ),
      ),
  );
  dispatchMock.mockReset();
  dispatchMock.mockImplementation(
    () =>
      new Promise((resolve) =>
        waiting.push((ok) =>
          resolve(
            ok
              ? { raw: BOARD }
              : { raw: '', errorStatus: 500, errorBody: 'boom' },
          ),
        ),
      ),
  );
});
afterEach(() => {
  fetchSpy.mockRestore();
  jest.restoreAllMocks();
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.OPENAI_API_KEY;
  delete process.env.AI_CALL_LIMITS_DISABLED;
});

const image = (service: AiService, tenantId = 't1') =>
  service.generateImage({
    tenantId,
    userId: 'u1',
    role: 'SCHOOL_ADMIN',
    prompt: 'a lion mascot',
  });
/** A confirmed brief, so the only vendor calls are the boards themselves. */
const boards = (
  service: AiService,
  count: number,
  hooks?: any,
  tenantId = 't1',
) =>
  service.generateDesignerBoardCandidates(
    {
      tenantId,
      userId: 'u1',
      prompt: 'a welcome board',
      count,
      brief: { headline: 'Welcome back' } as any,
    },
    hooks,
  );
const edit = (service: AiService) =>
  service.refineDesignerBoard({
    tenantId: 't1',
    userId: 'u1',
    html: BOARD,
    instruction: 'make it blue',
  });

describe('AI calls an organisation runs at once', () => {
  it('ten pictures asked for together with one left: three are made, seven are told to try again', async () => {
    const { service, ledger } = setUp({ included: 1 });
    const calls = await start(10, () => image(service));

    expect(fetchSpy).toHaveBeenCalledTimes(AI_CALLS_AT_ONCE_MIN);
    expect(calls.refused()).toHaveLength(7);
    for (const refusal of calls.refused()) {
      expect(refusal.getStatus()).toBe(429);
      expect(refusal.getResponse()).toEqual(BUSY);
    }

    await answer();
    await calls.all;
    expect(ledger).toHaveLength(AI_CALLS_AT_ONCE_MIN);
    // Used up now, so the allowance itself answers the next one.
    await expect(image(service)).rejects.toMatchObject({ status: 402 });
  });

  it('with plenty left, ten run at once and the eleventh is told to try again', async () => {
    const { service, redis } = setUp();
    const calls = await start(11, () => image(service));
    expect(calls.running()).toBe(AI_CALLS_AT_ONCE);
    expect(calls.refused()).toHaveLength(1);

    // One finishes: its place is free for the next.
    await answer(1);
    const next = await start(1, () => image(service));
    expect(next.running()).toBe(1);

    await answer();
    await Promise.all([calls.all, next.all]);
    expect(redis.places()).toBe(0);
  });

  it('as many run at once as there are left', async () => {
    const { service } = setUp({ included: 6 });
    const calls = await start(10, () => image(service));
    expect(calls.running()).toBe(6);
    await answer();
    await calls.all;
  });

  it('locations of one organisation share its places; another organisation has its own', async () => {
    const { service } = setUp({ included: 1 });
    const first = await start(2, () => image(service, 't1'));
    const second = await start(2, () => image(service, 't2'));
    expect([first.running(), second.running()]).toEqual([2, 1]);
    const other = await start(1, () => image(service, 'other'));
    expect(other.running()).toBe(1);
    await answer();
    await Promise.all([first.all, second.all, other.all]);
  });

  it('a request for two boards counts as two, an edit with words as one', async () => {
    const { service } = setUp({ included: 2 });
    const pair = await start(1, () => boards(service, 2));
    const one = await start(1, () => edit(service));
    const another = await start(1, () => edit(service));
    expect([pair.running(), one.running()]).toEqual([1, 1]);
    expect(another.refused()[0].getResponse()).toEqual(BUSY);
    expect(dispatchMock).toHaveBeenCalledTimes(3);
    await answer();
    await answer();
    await Promise.all([pair.all, one.all]);
  });

  it('the largest request there is runs when nothing else does', async () => {
    const { service } = setUp({ included: 3 });
    const three = await start(1, () => boards(service, 3));
    expect(three.running()).toBe(1);
    await answer();
    await answer();
    await three.all;
    expect(three.results).toEqual(['done']);
  });

  it('pictures and boards are counted apart, like their allowances', async () => {
    const { service } = setUp({ included: 1 });
    const pictures = await start(3, () => image(service));
    const words = await start(1, () => edit(service));
    expect([pictures.running(), words.running()]).toEqual([3, 1]);
    await answer();
    await answer();
    await Promise.all([pictures.all, words.all]);
  });

  it('an account on its own AI key runs ten at once', async () => {
    jest
      .spyOn(require('./ai-key-cipher'), 'openAiKey')
      .mockReturnValue('sk-openai-tenant');
    const { service, allowance } = setUp({ included: 0, ownKey: true });
    const calls = await start(11, () => image(service));
    expect(calls.running()).toBe(AI_CALLS_AT_ONCE);
    expect(allowance.assertImagesAvailable).not.toHaveBeenCalled();
    await answer();
    await calls.all;
  });

  it('a call that fails gives its place back', async () => {
    const { service, redis } = setUp({ included: 1 });
    const calls = await start(3, () => image(service));
    await answer(3, false);
    await calls.all;
    expect(calls.refused()).toHaveLength(3);
    expect(redis.places()).toBe(0);
    const next = await start(3, () => image(service));
    expect(next.running()).toBe(3);
    await answer();
    await next.all;
  });

  it('a board that fails gives its places back', async () => {
    const { service, redis } = setUp({ included: 2 });
    const pair = await start(1, () => boards(service, 2));
    expect(redis.places()).toBe(1);
    for (let i = 0; i < 6; i++) await answer(undefined, false);
    await pair.all;
    expect(pair.refused()).toHaveLength(1);
    expect(redis.places()).toBe(0);
  });

  it('a call that did not start is not counted as a failed one', async () => {
    const { service, redis } = setUp({ included: 1 });
    const pictures = await start(8, () => image(service));
    const words = await start(8, () => edit(service));
    expect(pictures.refused().length + words.refused().length).toBe(10);
    expect(redis.failures()).toBe(0);
    await answer();
    await answer();
    await Promise.all([pictures.all, words.all]);
  });

  it('a queued job draws whatever else is running, and takes no place', async () => {
    const { service, redis } = setUp({ included: 2 });
    const edits = await start(3, () => edit(service));
    expect(edits.running()).toBe(3);
    const job = await start(1, () => boards(service, 2, { queued: true }));
    expect(job.running()).toBe(1);
    expect(redis.places()).toBe(3);
    await answer();
    await answer();
    await Promise.all([edits.all, job.all]);
    expect(job.results).toEqual(['done']);
  });

  const down: Array<[string, () => any]> = [
    ['there is no Redis', () => null],
    [
      'Redis is down',
      () => ({
        ...redisStandIn(),
        multi: () => {
          throw new Error('Connection is closed.');
        },
      }),
    ],
    [
      'Redis answers with an error',
      () => {
        const redis = redisStandIn();
        const failing: any = new Proxy(
          {},
          {
            get: (_t, name) =>
              name === 'exec'
                ? async () => {
                    throw new Error('READONLY');
                  }
                : () => failing,
          },
        );
        return Object.assign(redis, { multi: () => failing });
      },
    ],
  ];
  it.each(down)(
    'when %s no call is refused; the allowance alone decides',
    async (_name, redis) => {
      jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined); // one line per call
      const { service } = setUp({ redis: redis(), included: 1 });
      const calls = await start(12, () => image(service));
      expect(calls.running()).toBe(12);
      await answer();
      await calls.all;
      await expect(image(service)).rejects.toMatchObject({ status: 402 });
    },
  );

  it('AI_CALL_LIMITS_DISABLED=1 takes the limit away', async () => {
    process.env.AI_CALL_LIMITS_DISABLED = '1';
    const { service, redis } = setUp({ included: 1 });
    const calls = await start(12, () => image(service));
    expect(calls.running()).toBe(12);
    expect(redis.places()).toBe(0);
    await answer();
    await calls.all;
  });
});

describe('how long a place is held', () => {
  beforeEach(() => void jest.useFakeTimers({ now: 1_000_000 }));
  afterEach(() => void jest.useRealTimers());

  /** Is there room for one more, when one is left? */
  const roomBeside = async (redis: any) => {
    const place = await takeAiCallPlace(redis, 'board', 'org');
    try {
      place.assertRoom(1);
      return true;
    } catch {
      return false;
    } finally {
      place.release();
    }
  };

  it('for as long as the call runs', async () => {
    const redis = redisStandIn();
    const place = await takeAiCallPlace(redis, 'board', 'org', 3);
    await jest.advanceTimersByTimeAsync(10 * 60_000);
    expect(await roomBeside(redis)).toBe(false);
    place.release();
    expect(await roomBeside(redis)).toBe(true);
  });

  it('for a minute at most when its process is gone', async () => {
    const redis = redisStandIn();
    await takeAiCallPlace(redis, 'board', 'org', 3);
    jest.clearAllTimers(); // the process went, and its renewals with it
    await jest.advanceTimersByTimeAsync(PLACE_TTL_MS - 1000);
    expect(await roomBeside(redis)).toBe(false);
    await jest.advanceTimersByTimeAsync(2000);
    expect(await roomBeside(redis)).toBe(true);
  });

  it('not forever by a call that never ends', async () => {
    const redis = redisStandIn();
    await takeAiCallPlace(redis, 'board', 'org', 3);
    await jest.advanceTimersByTimeAsync(PLACE_LONGEST_MS + 2 * PLACE_TTL_MS);
    expect(await roomBeside(redis)).toBe(true);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('a Redis that goes away meanwhile troubles nobody', async () => {
    const redis = redisStandIn();
    const place = await takeAiCallPlace(redis, 'board', 'org', 3);
    const gone = async () => {
      throw new Error('Connection is closed.');
    };
    const chain: any = { zadd: () => chain, pexpire: () => chain, exec: gone };
    Object.assign(redis, { multi: () => chain, zrem: gone });
    await jest.advanceTimersByTimeAsync(PLACE_TTL_MS);
    place.release();
    await jest.advanceTimersByTimeAsync(PLACE_TTL_MS);
  });
});

describe('AI calls one person starts', () => {
  let app: INestApplication;
  let base: string;
  const generateImage = jest.fn(async () => ({ id: 'a1' }));

  beforeEach(async () => {
    generateImage.mockClear();
    const moduleRef = await Test.createTestingModule({
      controllers: [AiController],
      providers: [
        { provide: AiService, useValue: { generateImage } },
        { provide: RedisService, useValue: { publisher: null } },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (ctx: any) => {
          const req = ctx.switchToHttp().getRequest();
          req.user = JSON.parse(req.headers['x-as']);
          return true;
        },
      })
      .overrideGuard(RbacGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    await app.listen(0, '127.0.0.1');
    base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
    fetchSpy.mockRestore();
  });
  afterEach(() => app.close());

  const ask = (as: object) =>
    fetch(`${base}/api/v1/ai/image`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-as': JSON.stringify(as),
      },
      body: JSON.stringify({ prompt: 'a lion mascot' }),
    });
  const maria = { id: 'maria', role: 'SCHOOL_ADMIN', tenantId: 't1' };
  const sam = { id: 'sam', role: 'SCHOOL_ADMIN', tenantId: 't1' };

  it('ten in a minute, each person counted alone although they share one address', async () => {
    for (let i = 0; i < AI_CALLS_PER_PERSON_PER_MINUTE; i++)
      expect((await ask(maria)).status).toBe(201);

    const refused = await ask(maria);
    expect(refused.status).toBe(429);
    expect(await refused.json()).toEqual({
      code: 'AI_CALLS_TOO_FAST',
      message:
        'That is more than 10 AI requests in a minute, so this one did not start and nothing was used. Wait a minute, then try again.',
    });
    expect(generateImage).toHaveBeenCalledTimes(AI_CALLS_PER_PERSON_PER_MINUTE);

    expect((await ask(sam)).status).toBe(201);
    // An API key is counted by the key.
    expect(
      (await ask({ id: null, kind: 'api-key', apiKeyId: 'k1', tenantId: 't1' }))
        .status,
    ).toBe(201);

    const now = Date.now();
    jest.spyOn(Date, 'now').mockImplementation(() => now + 61_000);
    expect((await ask(maria)).status).toBe(201);
  });

  it('AI_CALL_LIMITS_DISABLED=1 takes the limit away', async () => {
    process.env.AI_CALL_LIMITS_DISABLED = '1';
    for (let i = 0; i < AI_CALLS_PER_PERSON_PER_MINUTE + 2; i++)
      expect((await ask(maria)).status).toBe(201);
  });

  it.each([
    ['POST ai/image', AiController.prototype.generateImage],
    [
      'POST templates/generate-designer/candidates',
      TemplatesController.prototype.generateDesignerCandidates,
    ],
    [
      'POST templates/refine-designer',
      TemplatesController.prototype.refineDesigner,
    ],
    [
      'POST templates/:id/regenerate-image',
      TemplatesController.prototype.regenerateImage,
    ],
  ])('%s has the limit', (_route, handler) => {
    expect(Reflect.getMetadata('__guards__', handler)).toContain(
      AiPersonLimitGuard,
    );
  });
});
