/**
 * `checks.updates` in the /api/v1/health body. (2026-12-25)
 *
 * It tells a monitor whether this server can read the list of player releases.
 * It informs the body and nothing else: the HTTP code, `status` and the fields
 * monitors match on stay exactly as they are, because a missing update list
 * stops neither a screen nor an alert. Answered from memory.
 */
import { HealthController } from './health.controller';
import * as list from '../player-ota/release-list';

const build = (dbOk = true) =>
  new HealthController(
    { client: { $queryRaw: dbOk ? jest.fn().mockResolvedValue([1]) : jest.fn().mockRejectedValue(new Error('down')) } } as never,
    { publisher: { status: 'ready', ping: jest.fn().mockResolvedValue('PONG') } } as never,
    {} as never,
    {} as never,
    {} as never,
  );
const known = { versionName: '1.1.68', at: 1 };
const says = (state: 'ok' | 'unknown' | null) =>
  jest.spyOn(list, 'updateListStatus').mockReturnValue(
    state && {
      state,
      problem: state === 'unknown' ? 'no-access' : null,
      httpStatus: state === 'unknown' ? 404 : null,
      since: state === 'unknown' ? 2 : null,
      lastKnown: known,
    },
  );
/** The body as text, without the two values that move with the clock. */
const body = async (c = build()) => {
  const { uptime_s, uptime, ts, timestamp, ...rest } = await c.liveness();
  expect([typeof uptime_s, typeof uptime, typeof ts, typeof timestamp]).toEqual(['number', 'number', 'string', 'string']);
  return JSON.stringify(rest);
};

describe('GET /api/v1/health: checks.updates', () => {
  const realFetch = global.fetch;
  beforeEach(() => {
    global.fetch = jest.fn(async () => { throw new Error('no call expected'); }) as unknown as typeof fetch;
  });
  afterEach(() => {
    expect(global.fetch).not.toHaveBeenCalled();
    global.fetch = realFetch;
    jest.restoreAllMocks();
  });

  it('is absent until the first read after a start: the body is what it always was', async () => {
    says(null);
    expect(await body()).toBe(
      '{"status":"ok","checks":{"db":"ok","redis":"ok"},"commit":"dev","version":"dev","db":"ok","redis":"ok"}',
    );
  });

  it.each(['ok', 'unknown'] as const)('%s is added inside checks, and nothing else in the body moves', async (state) => {
    says(state);
    expect(await body()).toBe(
      `{"status":"ok","checks":{"db":"ok","redis":"ok","updates":"${state}"},"commit":"dev","version":"dev","db":"ok","redis":"ok"}`,
    );
  });

  it('never moves the status, in either direction', async () => {
    says('ok');
    expect((await build(false).liveness()).status).toBe('degraded');
    says('unknown');
    expect((await build(false).liveness()).status).toBe('degraded');
    expect((await build().liveness()).status).toBe('ok');
  });

  it('is not part of the readiness, started or emergency-path answers', async () => {
    says('unknown');
    expect((await build().readiness()).checks).toEqual({ db: 'ok' });
  });

  it('carries the word only: no version, no cause, no address', async () => {
    says('unknown');
    const text = await body();
    expect(text).not.toContain('1.1.68');
    expect(text).not.toContain('no-access');
  });
});
