/**
 * THE OWNER'S UPDATE-LIST ALARM. (2026-12-25)
 *
 * The real service over the real reader; only GitHub, Redis, the lease, the
 * mailer and the clock are doubles. A "process" is a fresh module registry, so
 * a deploy in the middle of an outage can be walked through.
 */
import 'reflect-metadata';

const MIN = 60_000;
const HOUR = 60 * MIN;
const T0 = Date.UTC(2026, 11, 28, 6, 0, 0);
const TOKEN = 'fake-token-for-this-test';
const REPO = 'some-owner/some-private-repo';
const saved = { ...process.env };
const realFetch = global.fetch;

type Mode = 'ok' | 'no-access' | 'rate-limited' | 'unreachable' | 'no-release';
let mode: Mode = 'ok';
let nowMs = T0;
let mails: Array<{ subject: string; body: string; kind: string; at: number }> = [];
let store: Map<string, string>;
let lists = 0;

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });

function process_({ leader = true, redis = true }: { leader?: boolean; redis?: boolean } = {}) {
  jest.resetModules();
  /* eslint-disable @typescript-eslint/no-require-imports */
  require('@nestjs/common').Logger.overrideLogger(false);
  const { UpdateListAlarmService } = require('./update-list-alarm.service');
  const list = require('./release-list');
  const controller = require('./player-ota.controller');
  /* eslint-enable @typescript-eslint/no-require-imports */
  const fakeRedis = {
    isConnected: () => redis,
    getString: async (k: string) => store.get(k) ?? null,
    setString: async (k: string, v: string) => { store.set(k, v); return true; },
  };
  const lease = { tryAcquire: jest.fn(async (name: string) => ({ name, leader, degraded: false, fence: 1 })) };
  const mailer = {
    sendAlert: jest.fn(async (subject: string, body: string, kind: string) => {
      mails.push({ subject, body, kind, at: nowMs });
    }),
  };
  const svc = new UpdateListAlarmService(fakeRedis, lease, mailer);
  svc.now = () => nowMs;
  /** Run the 10-minute tick for `ms`, starting now. */
  const run = async (ms: number) => {
    const actions: string[] = [];
    for (let t = 0; t < ms; t += 10 * MIN) {
      actions.push(await svc.evaluate());
      nowMs += 10 * MIN;
    }
    return actions.filter((a) => a !== 'none');
  };
  return { svc, run, list, controller, lease, mailer };
}

beforeEach(() => {
  mode = 'ok';
  nowMs = T0;
  mails = [];
  store = new Map();
  lists = 0;
  delete process.env.GH_TOKEN;
  delete process.env.GITHUB_TOKEN;
  delete process.env.UPDATE_LIST_ALARM_DISABLED;
  process.env.PLAYER_APK_GITHUB_REPO = REPO;
  jest.spyOn(Date, 'now').mockImplementation(() => nowMs);
  global.fetch = jest.fn(async () => {
    lists += 1;
    switch (mode) {
      case 'ok':
        return json(200, [{
          tag_name: 'player-v1.1.68', draft: false,
          assets: [{ name: 'venueos-player-v1.1.68.apk', browser_download_url: `https://github.com/${REPO}/x.apk` }],
        }]);
      case 'no-release': return json(200, []);
      case 'no-access': return json(404, { message: 'Not Found' });
      case 'rate-limited': return json(403, { message: 'API rate limit exceeded' }, { 'x-ratelimit-remaining': '0' });
      case 'unreachable': throw new TypeError('fetch failed');
    }
  }) as unknown as typeof fetch;
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  process.env = { ...saved };
  global.fetch = realFetch;
});

describe('when it mails', () => {
  it('a blip never mails, however often it comes back', async () => {
    const p = process_();
    for (let i = 0; i < 4; i++) {
      mode = 'unreachable';
      await p.run(HOUR + 50 * MIN);
      mode = 'ok';
      await p.run(20 * MIN);
    }
    expect(mails).toEqual([]);
  });

  it('a list that stays unreadable mails once after two hours, then at most every six', async () => {
    const p = process_();
    await p.run(10 * MIN); // one good read first
    mode = 'no-access';
    const from = nowMs;
    expect(await p.run(15 * HOUR)).toEqual(['alert', 'reminder', 'reminder']);
    expect(mails.map((m) => (m.at - from) / HOUR)).toEqual([2, 8, 14]);
    expect(mails.map((m) => m.kind)).toEqual(Array(3).fill('ALERT_UPDATE_LIST'));
    expect(mails[0].subject).toBe('[VenueOS] The update list cannot be read: no screen is offered an update');
    expect(mails[1].subject).toBe('[VenueOS] The update list still cannot be read: no screen is offered an update');
  });

  it('until the first mail the last good list still names the version; from then on nothing does', async () => {
    const p = process_();
    const named = () => p.controller.resolveLatestReleaseInfo().catch(() => null);
    await p.run(10 * MIN);
    mode = 'no-access';
    const seen: Array<string | null> = [];
    while (mails.length === 0) {
      await p.run(10 * MIN);
      seen.push((await named())?.versionName ?? null);
    }
    // Two hours from the last good read, which was ten minutes before the first failed one.
    expect(seen.filter(Boolean)).toEqual(Array(10).fill('1.1.68'));
    expect(seen.at(-1)).toBeNull(); // so "no screen is offered an update" is true when it is mailed
    expect(p.list.updateListStatus().state).toBe('unknown');
  });

  it('one note when the list is back, and only after a problem mail', async () => {
    const p = process_();
    mode = 'no-access';
    await p.run(3 * HOUR);
    mode = 'ok';
    expect(await p.run(HOUR)).toEqual(['recovered']);
    expect(mails.map((m) => m.kind)).toEqual(['ALERT_UPDATE_LIST', 'ALERT_UPDATE_LIST_RECOVERED']);
    expect(mails[1].body).toContain('v1.1.68');
    expect(mails[1].body).toContain('Nothing to do.');
  });

  it('the quiet period holds across incidents', async () => {
    const p = process_();
    mode = 'no-access';
    const from = nowMs;
    await p.run(2 * HOUR + 10 * MIN); // the first mail, at 2 h
    mode = 'ok';
    await p.run(20 * MIN);
    mode = 'no-access';
    await p.run(9 * HOUR);
    const problems = mails.filter((m) => m.kind === 'ALERT_UPDATE_LIST').map((m) => (m.at - from) / HOUR);
    expect(problems).toEqual([2, 8]);
  });

  it('costs one GitHub call per tick at most', async () => {
    const p = process_();
    mode = 'no-access';
    await p.run(6 * HOUR);
    expect(lists).toBeLessThanOrEqual(36);
  });
});

describe('a deploy in the middle of it', () => {
  it('neither restarts the clock nor repeats the mail, and the last known version is still named', async () => {
    const before = process_();
    await before.run(10 * MIN);
    mode = 'no-access';
    const from = nowMs;
    await before.run(HOUR);

    const after = process_();
    expect(await after.run(HOUR + 10 * MIN)).toEqual(['alert']);
    expect((mails[0].at - from) / HOUR).toBe(2);
    expect(mails[0].body).toContain('v1.1.68');
    expect(after.list.updateListStatus()).toMatchObject({
      state: 'unknown', problem: 'no-access', since: from, lastKnown: { versionName: '1.1.68' },
    });

    const third = process_();
    expect(await third.run(5 * HOUR)).toEqual([]);
    expect(await third.run(2 * HOUR)).toEqual(['reminder']);
  });

  it('sends the "it is back" note from the new process', async () => {
    const before = process_();
    mode = 'no-access';
    await before.run(3 * HOUR);
    mode = 'ok';
    expect(await process_().run(20 * MIN)).toEqual(['recovered']);
  });

  it('a stored value that cannot be read is a fresh start, not a crash', async () => {
    for (const raw of ['', 'not json', '[]', '7', '{"failingSinceMs":"x","lastKnown":{"versionName":"<b>","at":1}}']) {
      store = new Map([['venueos:update-list-alarm:v1', raw]]);
      mails = [];
      mode = 'no-access';
      expect(await process_().run(HOUR)).toEqual([]);
    }
  });

  it('without Redis it works from memory', async () => {
    const p = process_({ redis: false });
    mode = 'unreachable';
    expect(await p.run(9 * HOUR)).toEqual(['alert', 'reminder']);
    expect(store.size).toBe(0);
  });

  it('a replica that does not lead mails nothing and writes nothing', async () => {
    const p = process_({ leader: false });
    mode = 'no-access';
    expect(await p.run(9 * HOUR)).toEqual([]);
    expect(p.lease.tryAcquire).toHaveBeenCalledWith('player-ota:update-list-alarm', undefined);
    expect([mails.length, store.size]).toEqual([0, 0]);
  });
});

describe('what the mail says', () => {
  const mailFor = async (m: Mode, token = false) => {
    mails = [];
    store = new Map();
    if (token) process.env.GH_TOKEN = TOKEN;
    else delete process.env.GH_TOKEN;
    const p = process_();
    mode = m;
    await p.run(2 * HOUR + 10 * MIN);
    return mails[0];
  };

  it('names the cause and the one thing to do about it', async () => {
    const noAccess = await mailFor('no-access');
    expect(noAccess.body).toContain('(HTTP 404)');
    expect(noAccess.body).toContain('A GitHub token is NOT set on this server.');
    expect(noAccess.body).toContain('A private repository needs a token. Set GH_TOKEN on the API service');
    expect((await mailFor('no-access', true)).body).toContain('The token has expired, was revoked or cannot read this repository.');
    expect((await mailFor('rate-limited')).body).toContain('60 requests an hour');
    expect((await mailFor('unreachable')).body).toContain('githubstatus.com');
    expect((await mailFor('no-release')).body).toContain('names no player release with an app file');
  });

  it('says what it means for the screens: nothing stops, nothing is offered', async () => {
    const { body } = await mailFor('no-access');
    expect(body).toContain('no screen is offered an update. Every screen keeps the version it has and keeps playing,');
    expect(body).toContain('and alerts are not affected.');
    expect(body).toContain('since 2026-12-28 06:00Z (2 h 00 min)');
    expect(body).toContain('No last known version is on record.');
  });

  it('carries no token, no repository name and no address of it', async () => {
    for (const m of ['no-access', 'rate-limited', 'unreachable', 'no-release'] as const) {
      const mail = await mailFor(m, true);
      const text = `${mail.subject}\n${mail.body}`;
      expect(text).not.toContain(TOKEN);
      expect(text).not.toContain(REPO);
      expect(text).not.toMatch(/https?:\/\//);
      expect(text).toContain('A GitHub token is set on this server.');
    }
  });
});

describe('kill switch and lifecycle', () => {
  const armed = (env: Record<string, string | undefined>) => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
    for (const [k, v] of Object.entries(env)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    const { svc } = process_();
    const tick = jest.spyOn(svc, 'tick').mockResolvedValue(undefined);
    svc.onModuleInit();
    const timers = jest.getTimerCount();
    jest.advanceTimersByTime(21 * MIN);
    const ticks = tick.mock.calls.length;
    svc.onModuleDestroy();
    const left = jest.getTimerCount();
    jest.useRealTimers();
    return { timers, ticks, left };
  };

  it('unset: the first look comes 90 seconds after the start, then one every 10 minutes', () => {
    expect(armed({ NODE_ENV: 'production', UPDATE_LIST_ALARM_DISABLED: undefined })).toEqual({ timers: 2, ticks: 3, left: 0 });
  });

  it.each(['1', 'true', 'YES', ' yes '])('UPDATE_LIST_ALARM_DISABLED=%p: nothing is armed', (v) => {
    expect(armed({ NODE_ENV: 'production', UPDATE_LIST_ALARM_DISABLED: v })).toEqual({ timers: 0, ticks: 0, left: 0 });
  });

  it.each(['0', 'false', 'off', ''])('any other value (%p) leaves it on', (v) => {
    expect(armed({ NODE_ENV: 'production', UPDATE_LIST_ALARM_DISABLED: v }).timers).toBe(2);
  });

  it('off under NODE_ENV=test', () => {
    expect(armed({ NODE_ENV: 'test', UPDATE_LIST_ALARM_DISABLED: undefined }).timers).toBe(0);
  });

  it('a tick that fails is survived: the next one still mails', async () => {
    const p = process_();
    mode = 'no-access';
    await p.run(2 * HOUR);
    p.mailer.sendAlert.mockRejectedValueOnce(new Error('mail service down'));
    await expect(p.svc.tick()).resolves.toBeUndefined();
    expect(mails).toEqual([]);
    nowMs += 10 * MIN;
    await p.svc.tick();
    expect(mails).toHaveLength(1);
  });
});

it('the module gives the alarm its mailer, Redis and lease', async () => {
  jest.resetModules();
  /* eslint-disable @typescript-eslint/no-require-imports */
  const { Global, Module } = require('@nestjs/common');
  const { Test } = require('@nestjs/testing');
  const { JwtService } = require('@nestjs/jwt');
  const { PlatformAlertMailer } = require('../email/platform-alert-mailer.service');
  const { PrismaService } = require('../prisma/prisma.service');
  const { RedisService } = require('../realtime/redis.service');
  const { LeaderLeaseService } = require('../realtime/leader-lease.service');
  const { PlayerOtaModule } = require('./player-ota.module');
  const { UpdateListAlarmService } = require('./update-list-alarm.service');
  /* eslint-enable @typescript-eslint/no-require-imports */
  // Stands in for the two @Global modules of the real app (realtime, auth).
  class Infra {}
  Global()(Infra);
  const redis = {};
  const lease = {};
  Module({
    providers: [
      { provide: RedisService, useValue: redis },
      { provide: LeaderLeaseService, useValue: lease },
      { provide: JwtService, useValue: {} },
    ],
    exports: [RedisService, LeaderLeaseService, JwtService],
  })(Infra);
  const ref = await Test.createTestingModule({ imports: [Infra, PlayerOtaModule] })
    .overrideProvider(PrismaService)
    .useValue({ client: {} })
    .compile();
  const svc = ref.get(UpdateListAlarmService);
  expect(svc.mailer).toBeInstanceOf(PlatformAlertMailer);
  expect(svc.redis).toBe(redis);
  expect(svc.lease).toBe(lease);
  await ref.close();
});
