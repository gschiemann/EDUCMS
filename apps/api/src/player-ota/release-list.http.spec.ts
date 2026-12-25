/**
 * WHEN THE RELEASE LIST CANNOT BE READ: what every caller is told. (2026-12-25)
 *
 * The real controller in a real Nest app, over HTTP; only GitHub, the database
 * and the device verifier are doubles. Each case starts from a fresh module
 * registry, so "cold" is a server that has just started.
 *
 * What it holds:
 *   - for two hours the last good list stands in: every answer is what it was;
 *   - after that, or without one, an installed Player sees exactly the bytes it
 *     saw before, plus one added field at the end: no offer, no error, nothing
 *     else moved;
 *   - "checked, nothing newer" and "could not check" are different answers;
 *   - an outage costs one GitHub call per retry period, not one per screen;
 *   - the cause reaches the super admin and nobody else;
 *   - a versioned download asks GitHub only for a version that is published.
 *
 * The `BEFORE` texts were recorded over HTTP from the controller as it stood
 * before the field existed. They are literals on purpose: do not derive them.
 */
import 'reflect-metadata';
import request from 'supertest';

jest.mock('../screens/device-auth', () => ({ verifyDeviceForScreen: jest.fn().mockResolvedValue({ ok: true }) }));

const SCREEN = '0f0f0f0f-0f0f-4f0f-8f0f-0f0f0f0f0f01';
const TENANT = '1e1e1e1e-1e1e-4e1e-8e1e-1e1e1e1e1e01';
const MIN = 60_000;
const HOUR = 60 * MIN;
const realFetch = global.fetch;
const saved = { ...process.env };

// ─── What the routes answered before the field existed ────────────────────
const UP_TO_DATE = '{"uptoDate":true}';
const WRONG_ABI = '{"uptoDate":true,"noCompatibleApk":true,"reportedAbi":"armeabi-v7a"}';
const LATEST_UNKNOWN =
  '{"versionName":null,"versionCode":null,"source":"unknown","managerVersionName":null,"managerVersionCode":null}';
const PUBLIC_UNKNOWN = '{"versionName":null,"versionCode":null,"managerVersionName":null,"managerVersionCode":null}';
const BEFORE_HEALTHY = {
  behind:
    '{"latest":{"versionCode":10168,"versionName":"1.1.68","apkUrl":"https://api.example.test/api/v1/player/apk/v/10168",' +
    '"sha256":"1e10ba560383b17472b4cf72fef8f9e76c66815a3e6ae8c5a9b0c5e696b0bdf8","forced":false}}',
  current: '{"uptoDate":true,"latestVersionName":"1.1.68"}',
  latest:
    '{"versionName":"1.1.68","versionCode":10168,"source":"github","managerVersionName":"1.1.68","managerVersionCode":10168}',
  latestPublic:
    '{"versionName":"1.1.68","versionCode":10168,"managerVersionName":"1.1.68","managerVersionCode":10168}',
};
const plusField = (before: string) => `${before.slice(0, -1)},"couldNotCheck":true}`;

/** Every way a read can fail; `warmAbi` is what a server that once had a list answered a caller that names its ABI. */
const FAILURES = [
  { name: 'network failure', mode: 'network', problem: 'unreachable', warmAbi: UP_TO_DATE, retryMs: MIN },
  { name: 'no answer in time', mode: 'hang', problem: 'unreachable', warmAbi: UP_TO_DATE, retryMs: MIN },
  // Seen 2026-12-25 on a starved machine: the limit passed and the call still never settled.
  { name: 'a call that never comes back, limit or not', mode: 'wedge', problem: 'unreachable', warmAbi: UP_TO_DATE, retryMs: MIN },
  { name: 'HTTP 500', mode: '500', problem: 'unreachable', warmAbi: WRONG_ABI, retryMs: MIN },
  { name: 'HTTP 503', mode: '503', problem: 'unreachable', warmAbi: WRONG_ABI, retryMs: MIN },
  { name: 'a page instead of a list', mode: 'html', problem: 'unreachable', warmAbi: UP_TO_DATE, retryMs: MIN },
  { name: 'an object instead of a list', mode: 'object', problem: 'unreachable', warmAbi: WRONG_ABI, retryMs: MIN },
  { name: 'HTTP 403, allowance used up', mode: '403-rate', problem: 'rate-limited', warmAbi: WRONG_ABI, retryMs: 5 * MIN },
  { name: 'HTTP 403, secondary limit', mode: '403-secondary', problem: 'rate-limited', warmAbi: WRONG_ABI, retryMs: 5 * MIN },
  { name: 'HTTP 429', mode: '429', problem: 'rate-limited', warmAbi: WRONG_ABI, retryMs: 5 * MIN },
  { name: 'HTTP 403, not ours to read', mode: '403', problem: 'no-access', warmAbi: WRONG_ABI, retryMs: 5 * MIN },
  { name: 'HTTP 401', mode: '401', problem: 'no-access', warmAbi: WRONG_ABI, retryMs: 5 * MIN },
  { name: 'HTTP 404', mode: '404', problem: 'no-access', warmAbi: WRONG_ABI, retryMs: 5 * MIN },
] as const;
type Mode = 'ok' | 'empty' | 'no-files' | (typeof FAILURES)[number]['mode'];

// ─── GitHub, as a double ──────────────────────────────────────────────────
const release = (tag: string, names: string[]) => ({
  tag_name: tag,
  draft: false,
  prerelease: false,
  body: 'release notes',
  assets: names.map((name, i) => ({
    id: Number(tag.replace(/\D/g, '')) * 10 + i,
    name,
    url: `https://api.github.com/repos/gschiemann/EDUCMS/releases/assets/${name}`,
    browser_download_url: `https://github.com/gschiemann/EDUCMS/releases/download/${tag}/${name}`,
  })),
});
/** The newest releases, as the shared list holds them: 1.1.68, then 1.1.29 down to 1.1.16, and the last Manager with a tag of its own. */
const LIST = [
  release('player-v1.1.68', ['venueos-manager-v1.1.68.apk', 'venueos-player-v1.1.68.apk']),
  ...Array.from({ length: 14 }, (_, i) => release(`player-v1.1.${29 - i}`, [`edu-cms-player-v1.1.${29 - i}.apk`])),
  release('manager-v1.0.24', ['edu-cms-manager-v1.0.24.apk']),
  { ...release('player-v1.1.15', ['venueos-player-v1.1.15.apk']), draft: true },
];
/** Published too, but older than the newest thirty. */
const OLDER = [
  release('manager-v1.0.23', ['edu-cms-manager-v1.0.23.apk']),
  release('player-v1.0.54', ['edu-cms-player-v1.0.54.apk']),
];
const LIST_URL = 'https://api.github.com/repos/gschiemann/EDUCMS/releases?per_page=30';
const ALL_URL = 'https://api.github.com/repos/gschiemann/EDUCMS/releases?per_page=100&page=1';
/** The newest pair keeps the bytes of the recording; every other file has its own. */
const bytesOf = (name: string) => (name.includes('1.1.68') && !name.includes('manager') ? 'apk-bytes' : `bytes of ${name}`);

let mode: Mode = 'ok';
let listCalls: Array<{ url: string; signal: unknown }> = [];
/** Every call that reached GitHub, in order. */
let calls: string[] = [];
/** What GitHub answers when a file is asked for: a status, 'network', or 'wedge' (it never answers and never fails). */
let files: number | 'network' | 'wedge' = 200;
/** How long GitHub takes to answer. */
let takesMs = 0;
/** What the limit of a list read, and of a file download, is shortened to. */
let readLimitMs = 20;
let downloadLimitMs = 5_000;

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });

function github(): typeof fetch {
  return jest.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    calls.push(url);
    if (takesMs) await new Promise((r) => setTimeout(r, takesMs));
    if (/\/releases\?/.test(url)) {
      if (url === LIST_URL) listCalls.push({ url, signal: init?.signal });
      switch (mode) {
        case 'ok': return json(200, url === LIST_URL ? LIST : [...LIST, ...OLDER]);
        case 'empty': return json(200, []);
        case 'no-files': return json(200, [release('player-v1.1.69', [])]);
        case 'network': throw new TypeError('fetch failed');
        case 'hang':
          return new Promise<Response>((_, reject) => {
            init?.signal?.addEventListener('abort', () => reject(init.signal!.reason));
          });
        case 'wedge': return new Promise<Response>(() => undefined);
        case 'html': return new Response('<html>', { status: 200 });
        case 'object': return json(200, {});
        case '500': return new Response('oops', { status: 500 });
        case '503': return new Response('', { status: 503 });
        case '403-rate':
          return json(403, { message: 'API rate limit exceeded' }, { 'x-ratelimit-remaining': '0' });
        case '403-secondary': return json(403, { message: 'You have exceeded a secondary rate limit' });
        case '429': return json(429, { message: 'Too many requests' });
        case '403': return json(403, { message: 'Resource not accessible by personal access token' });
        case '401': return json(401, { message: 'Bad credentials' });
        case '404': return json(404, { message: 'Not Found' });
      }
    }
    const tag = /\/releases\/tags\/(.+)$/.exec(url)?.[1];
    if (tag) {
      const hit = [...LIST, ...OLDER].find((r) => r.tag_name === tag && !r.draft);
      return hit ? json(200, hit) : json(404, { message: 'Not Found' });
    }
    const file = /\/releases\/assets\/(.+)$/.exec(url)?.[1];
    if (file) {
      if (files === 'network') throw new TypeError('fetch failed');
      if (files === 'wedge') return new Promise<Response>(() => undefined);
      return new Response(files === 200 ? bytesOf(file) : 'refused', { status: files });
    }
    throw new Error(`unexpected call: ${url}`);
  }) as unknown as typeof fetch;
}

// ─── The server ───────────────────────────────────────────────────────────
let app: any;
let base = '';
let prisma: any;
let warnings: string[] = [];

/** A server that has just started: nothing read, nothing remembered. */
async function start() {
  await app?.close();
  jest.resetModules();
  /* eslint-disable @typescript-eslint/no-require-imports */
  const { Global, Logger, Module } = require('@nestjs/common');
  const { Test } = require('@nestjs/testing');
  const { JwtService } = require('@nestjs/jwt');
  const { PlayerOtaController } = require('./player-ota.controller');
  const { PrismaService } = require('../prisma/prisma.service');
  const { RedisService } = require('../realtime/redis.service');
  const { JwtAuthGuard } = require('../auth/jwt-auth.guard');
  /* eslint-enable @typescript-eslint/no-require-imports */
  warnings = [];
  jest.spyOn(Logger.prototype, 'warn').mockImplementation((m: unknown) => void warnings.push(String(m)));
  const row = {
    id: SCREEN, tenantId: TENANT, name: 'Lobby', status: 'ONLINE', playerVersionCode: 10160,
    forceApkUpdatePendingAt: new Date(), // an operator's push, so the check is admitted
    tenant: { autoUpdatePlayerEnabled: false, canaryFleetPercent: 100 },
  };
  prisma = {
    client: {
      screenEmergencyOverride: { findUnique: jest.fn().mockResolvedValue(null) },
      tenant: {
        findUnique: jest.fn(async ({ where }: any) => ({
          id: where.id, parentId: null, archivedAt: null, emergencyStatus: 'INACTIVE',
        })),
      },
      emergencyMessage: { findFirst: jest.fn().mockResolvedValue(null) },
      screen: {
        findFirst: jest.fn(async () => row),
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn(async () => ({ count: 1 })),
      },
      screenDeviceInventory: { findUnique: jest.fn().mockResolvedValue(null) },
      auditLog: { findFirst: jest.fn(async () => null), create: jest.fn(async (a: any) => a.data) },
      $transaction: jest.fn(async (fn: any) => fn(prisma.client)),
    },
  };
  class Infra {}
  Global()(Infra);
  Module({
    providers: [
      { provide: PrismaService, useValue: prisma },
      { provide: RedisService, useValue: { publish: jest.fn(), sismember: jest.fn(async () => false), publisher: null } },
      { provide: JwtService, useValue: {} },
    ],
    exports: [PrismaService, RedisService, JwtService],
  })(Infra);
  const ref = await Test.createTestingModule({ imports: [Infra], controllers: [PlayerOtaController] })
    .overrideGuard(JwtAuthGuard)
    .useValue({
      canActivate: (ctx: any) => {
        const req = ctx.switchToHttp().getRequest();
        req.user = { role: req.headers['x-test-role'], tenantId: TENANT };
        return true;
      },
    })
    .compile();
  app = ref.createNestApplication({ logger: false });
  app.set('trust proxy', true);
  await app.listen(0, '127.0.0.1');
  base = await app.getUrl();
}

const check = (versionName: string, versionCode: number, abi: string | null = 'armeabi-v7a') =>
  request(base)
    .post('/api/v1/player/update-check')
    .set('Authorization', 'Bearer device-token')
    .set('X-Forwarded-Proto', 'https')
    .set('Host', 'api.example.test')
    .send({ fingerprint: 'android-0123456789abcdef', versionCode, versionName, ...(abi ? { abi } : {}), device: 'Rockchip rk3288', sdk: 30 });
const behind = () => check('1.1.60', 10160);
const latest = (role = 'SUPER_ADMIN') =>
  request(base).get('/api/v1/player/latest-version').set('X-Test-Role', role);
const latestPublic = () => request(base).get('/api/v1/player/latest-version-public');

let clock: jest.SpyInstance;
let shift = 0;
const later = (ms: number) => { shift += ms; };

/** A server that read a good list `ago` and has not read another since. */
async function startWithAList(ago: number) {
  mode = 'ok';
  await start();
  await behind();
  await latest();
  later(ago);
  listCalls = [];
  calls = [];
}

beforeEach(() => {
  shift = 0;
  const now = Date.now.bind(Date);
  clock = jest.spyOn(Date, 'now').mockImplementation(() => now() + shift);
  // The real limits are seconds (a read) and minutes (a download); the double shortens both and keeps their meaning.
  jest.spyOn(AbortSignal, 'timeout').mockImplementation((ms: number) => {
    const c = new AbortController();
    const shortened = ms >= MIN ? downloadLimitMs : readLimitMs;
    setTimeout(() => c.abort(new DOMException(`timed out (${ms})`, 'TimeoutError')), shortened).unref();
    return c.signal;
  });
  mode = 'ok';
  files = 200;
  takesMs = 0;
  readLimitMs = 20;
  downloadLimitMs = 5_000;
  listCalls = [];
  calls = [];
  global.fetch = github();
  delete process.env.GH_TOKEN;
  delete process.env.GITHUB_TOKEN;
  delete process.env.PLAYER_APK_GITHUB_REPO;
  // Without the device key an offer's URL carries no signed download tag, as recorded.
  delete process.env.DEVICE_SECRET_KEY;
  // Nor is there a storage bucket: a file comes from GitHub or not at all.
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
});
afterEach(async () => {
  await app?.close();
  app = undefined;
  clock.mockRestore();
  jest.restoreAllMocks();
  process.env = { ...saved };
  global.fetch = realFetch;
});

// ─── The answers ──────────────────────────────────────────────────────────
describe('a list that was read: every answer is byte for byte what it was', () => {
  it('offers the newest release, and says "up to date" to a screen on or past it', async () => {
    await start();
    const offer = await behind();
    expect(offer.status).toBe(201);
    expect(offer.text).toBe(BEFORE_HEALTHY.behind);
    expect((await check('1.1.68', 10168)).text).toBe(BEFORE_HEALTHY.current);
    expect((await check('1.1.69-field.1', 10169)).text).toBe(BEFORE_HEALTHY.current);
    for (const role of ['SUPER_ADMIN', 'DISTRICT_ADMIN', 'SCHOOL_ADMIN']) {
      expect((await latest(role)).text).toBe(BEFORE_HEALTHY.latest);
    }
    expect((await latestPublic()).text).toBe(BEFORE_HEALTHY.latestPublic);
    // One read of the list served all of it, the companion's lookup included.
    expect(listCalls).toHaveLength(1);
  });

  it('whatever the version text looks like: what is kept of it does not change the answer', async () => {
    await start();
    for (const text of ['1.1.60 (special build)', '', 'x'.repeat(5_000)]) {
      expect((await check(text, 10160)).text).toBe(BEFORE_HEALTHY.behind);
    }
    for (const text of ['1.1.68 (special build)', `1.1.${'9'.repeat(5_000)}`]) {
      expect((await check(text, 10168)).text).toBe(BEFORE_HEALTHY.current);
    }
  });

  it.each(['empty', 'no-files'] as const)(
    'a list that names no player release (%s) is a finished check for a screen, and an unknown version for the dashboard',
    async (m) => {
      mode = m;
      await start();
      expect((await behind()).text).toBe(UP_TO_DATE);
      expect((await latestPublic()).text).toBe(PUBLIC_UNKNOWN);
      const admin = await latest('SCHOOL_ADMIN');
      expect(admin.text).toBe(plusField(LATEST_UNKNOWN));
      expect((await latest()).body.updateList).toMatchObject({ problem: 'no-release', lastKnownVersion: null });
    },
  );
});

describe.each(FAILURES)('$name', ({ mode: failing, problem, warmAbi, retryMs }) => {
  it('right after a start: no offer, no error, and one added field that says it could not check', async () => {
    mode = failing;
    await start();
    for (const [vn, vc] of [['1.1.60', 10160], ['1.1.68', 10168], ['1.1.69-field.1', 10169]] as const) {
      const res = await check(vn, vc);
      expect(res.status).toBe(201);
      expect(res.text).toBe(plusField(UP_TO_DATE));
      expect(res.body).not.toHaveProperty('latest'); // all an installed Player reads
    }
    expect(listCalls).toHaveLength(1);
  });

  it.each([6 * MIN, 2 * HOUR - MIN])('within two hours of a good read (%i ms): every answer is byte for byte what it was', async (ago) => {
    await startWithAList(ago);
    mode = failing;
    expect((await behind()).text).toBe(BEFORE_HEALTHY.behind);
    expect((await check('1.1.68', 10168)).text).toBe(BEFORE_HEALTHY.current);
    expect((await check('1.1.69-field.1', 10169)).text).toBe(BEFORE_HEALTHY.current);
    for (const role of ['DISTRICT_ADMIN', 'SCHOOL_ADMIN']) expect((await latest(role)).text).toBe(BEFORE_HEALTHY.latest);
    expect((await latestPublic()).text).toBe(BEFORE_HEALTHY.latestPublic);
    expect(listCalls).toHaveLength(1);
    // The owner hears of it at once: the same bytes, and the cause after them.
    const owner = await latest('SUPER_ADMIN');
    expect(owner.text.startsWith(BEFORE_HEALTHY.latest.slice(0, -1))).toBe(true);
    expect(owner.body.updateList).toMatchObject({ problem, lastKnownVersion: '1.1.68' });
    expect(owner.body).not.toHaveProperty('couldNotCheck');
  });

  it('two hours after the last good read: no offer any more, and nothing is offered from the old list', async () => {
    await startWithAList(2 * HOUR + MIN);
    mode = failing;
    expect((await behind()).text).toBe(plusField(warmAbi));
    expect((await check('1.1.60', 10160, null)).text).toBe(plusField(UP_TO_DATE));
    // An unknown never ends an operator's push: it stays pending for the next check.
    const writes = prisma.client.screen.updateMany.mock.calls.map((c: any) => c[0]);
    expect(writes.filter((w: any) => w.where.forceApkUpdatePendingAt && 'forceApkUpdatePendingAt' in w.data)).toEqual([]);
  });

  it('latest-version: the old fields stay, every admin learns it is unknown, only a super admin learns why', async () => {
    await startWithAList(3 * HOUR);
    const lastGood = Date.now() - 3 * HOUR;
    mode = failing;
    for (const role of ['SCHOOL_ADMIN', 'DISTRICT_ADMIN']) {
      const res = await latest(role);
      expect(res.status).toBe(200);
      expect(res.text).toBe(plusField(LATEST_UNKNOWN));
    }
    const owner = await latest('SUPER_ADMIN');
    expect(owner.text.startsWith(plusField(LATEST_UNKNOWN).slice(0, -1))).toBe(true);
    expect(owner.body.updateList).toEqual({
      problem,
      since: expect.any(String),
      lastKnownVersion: '1.1.68',
      lastKnownAt: expect.any(String),
    });
    expect(Math.abs(Date.parse(owner.body.updateList.since) - Date.now())).toBeLessThan(MIN);
    expect(Math.abs(Date.parse(owner.body.updateList.lastKnownAt) - lastGood)).toBeLessThan(MIN);
    // The screens' own twin of this route is unchanged.
    expect((await latestPublic()).text).toBe(PUBLIC_UNKNOWN);
  });

  it('is not asked again until the retry is due, and offers resume with the first good read', async () => {
    mode = failing;
    await start();
    for (let i = 0; i < 12; i++) await behind();
    await latest();
    await latestPublic();
    expect(listCalls).toHaveLength(1);
    later(retryMs - 5_000);
    await behind();
    expect(listCalls).toHaveLength(1);
    later(10_000);
    mode = 'ok';
    expect((await behind()).text).toBe(BEFORE_HEALTHY.behind);
    expect(listCalls).toHaveLength(2);
    expect((await latest()).text).toBe(BEFORE_HEALTHY.latest);
  });
});

describe('the read itself', () => {
  it('many checks arriving at once share one call', async () => {
    await start();
    const all = await Promise.all(Array.from({ length: 15 }, () => behind()));
    expect(new Set(all.map((r) => r.text))).toEqual(new Set([BEFORE_HEALTHY.behind]));
    expect(listCalls).toHaveLength(1);
  });

  it('is limited to 8 seconds, under the 15 an installed Player waits', async () => {
    await start();
    await behind();
    expect(AbortSignal.timeout).toHaveBeenCalledWith(8_000);
    expect(listCalls[0].signal).toBeInstanceOf(AbortSignal);
  });

  it('"since when" is the first failed read, whatever the later ones say', async () => {
    mode = '500';
    await start();
    const first = Date.parse((await latest()).body.updateList.since);
    later(10 * MIN);
    mode = '404';
    const owner = await latest();
    expect(owner.body.updateList.problem).toBe('no-access');
    expect(Date.parse(owner.body.updateList.since)).toBe(first);
  });

  it('the token is sent to GitHub and appears in no answer and no log line', async () => {
    process.env.GH_TOKEN = 'fake-token-for-this-test';
    mode = '401';
    await start();
    const texts = [(await behind()).text, (await latest()).text, (await latestPublic()).text, ...warnings].join('\n');
    const [, init] = (global.fetch as jest.Mock).mock.calls[0];
    expect(init.headers.Authorization).toBe('Bearer fake-token-for-this-test');
    expect(texts).toContain('authed=true');
    expect(texts).not.toContain('fake-token-for-this-test');
  });

  it('the log names the cause of an unread list, not a missing or an incompatible release', async () => {
    await startWithAList(3 * HOUR);
    mode = '404';
    await behind();
    expect(warnings.some((w) => w.includes('decision=uptoDate-no-release') && w.includes('reason=release-list-no-access'))).toBe(true);
  });
});

// ─── The versioned downloads ──────────────────────────────────────────────
// They answer anyone (the downloaders on the screens send no credential), and
// GitHub's allowance behind them also feeds the update check.
describe('the versioned downloads ask GitHub only for a version that is published', () => {
  const download = async (kind: 'player' | 'manager', vc: number) => {
    const res = await realFetch(`${base}/api/v1/player/${kind === 'player' ? 'apk' : 'manager-apk'}/v/${vc}`, { redirect: 'manual' });
    const text = await res.text();
    return { status: res.status, text, code: res.status === 404 ? JSON.parse(text).code : null, location: res.headers.get('location') };
  };
  const filesAsked = () => calls.filter((u) => /\/releases\/(tags|assets)\//.test(u));

  it('a version nobody published is a 404, and a hundred of them cost one read of each list', async () => {
    await start();
    for (let i = 0; i < 100; i++) {
      const kind = i % 2 ? 'player' : 'manager';
      const res = await download(kind, 20_000 + i);
      expect(res).toMatchObject({
        status: 404,
        code: kind === 'player' ? 'PLAYER_OTA_APK_NOT_FOUND' : 'PLAYER_OTA_MANAGER_APK_NOT_FOUND',
      });
    }
    expect(calls).toEqual([LIST_URL, ALL_URL]);
    // The update check answers from the same read.
    expect((await behind()).text).toBe(BEFORE_HEALTHY.behind);
    expect(listCalls).toHaveLength(1);
  });

  it('a day of asking costs one read of the list per five minutes and one of all releases per hour', async () => {
    await start();
    for (let t = 0; t < 24 * HOUR; t += 2 * MIN) {
      await download('player', 20_001);
      later(2 * MIN);
    }
    expect(calls.filter((u) => u === LIST_URL).length).toBeLessThanOrEqual(24 * 12);
    expect(calls.filter((u) => u === ALL_URL).length).toBeLessThanOrEqual(25);
    expect(filesAsked()).toEqual([]);
  });

  it.each([
    ['the newest', 'player', 10168, 'apk-bytes'],
    ['an older one', 'player', 10129, 'bytes of edu-cms-player-v1.1.29.apk'],
    ['one older than the newest thirty', 'player', 10054, 'bytes of edu-cms-player-v1.0.54.apk'],
    ['a Manager published inside its Player release', 'manager', 10168, 'bytes of venueos-manager-v1.1.68.apk'],
    ['a Manager with a tag of its own', 'manager', 10024, 'bytes of edu-cms-manager-v1.0.24.apk'],
    ['a Manager older than the newest thirty', 'manager', 10023, 'bytes of edu-cms-manager-v1.0.23.apk'],
  ] as const)('%s downloads, also as the first request after a start, and is then answered from memory', async (_, kind, vc, bytes) => {
    await start();
    expect(await download(kind, vc)).toMatchObject({ status: 200, text: bytes });
    const asked = calls.length;
    expect(filesAsked()).toHaveLength(2); // the release, then its file
    expect(await download(kind, vc)).toMatchObject({ status: 200, text: bytes });
    expect(calls).toHaveLength(asked);
  });

  it('a Player number never answers with the Manager beside it, and a draft is not published', async () => {
    await start();
    expect((await download('player', 10024)).status).toBe(404); // only a Manager has this number
    expect((await download('manager', 10129)).status).toBe(404); // that release carries no Manager
    expect((await download('player', 10115)).status).toBe(404); // a draft
    expect(filesAsked()).toEqual([]);
  });

  it.each(['network', '403-rate', '404'] as const)(
    'while the list cannot be read (%s) a version in the last good one still downloads, whatever its age',
    async (failing) => {
      await startWithAList(30 * HOUR);
      mode = failing;
      expect(await download('player', 10129)).toMatchObject({ status: 200, text: 'bytes of edu-cms-player-v1.1.29.apk' });
      for (let i = 0; i < 50; i++) expect((await download('player', 20_000 + i)).status).toBe(404);
      expect(filesAsked()).toHaveLength(2);
      expect(calls.filter((u) => !filesAsked().includes(u))).toEqual([LIST_URL, ALL_URL]);
    },
  );

  it('right after a start with no readable list, asking again costs nothing until the retry is due', async () => {
    mode = '403-rate';
    await start();
    for (let i = 0; i < 50; i++) expect((await download('player', 10168)).status).toBe(404);
    expect(calls).toEqual([LIST_URL, ALL_URL]);
    later(5 * MIN + 1_000);
    mode = 'ok';
    expect(await download('player', 10168)).toMatchObject({ status: 200, text: 'apk-bytes' });
  });

  it('a full list that could not be read is in the log, once per read', async () => {
    mode = '404';
    await start();
    const { Logger } = require('@nestjs/common');
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    for (let i = 0; i < 5; i++) await download('player', 10054);
    const lines = warn.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('full release list'));
    expect(lines).toEqual(['[ota] full release list not read: HTTP 404 authed=false; an older version may answer 404']);
  });

  it('many requests at once for one version share one download', async () => {
    await start();
    takesMs = 200;
    readLimitMs = 2_000; // a slow answer inside its limit
    const all = await Promise.all(Array.from({ length: 20 }, () => download('player', 10129)));
    expect(new Set(all.map((r) => r.text))).toEqual(new Set(['bytes of edu-cms-player-v1.1.29.apk']));
    expect(filesAsked()).toHaveLength(2);
  });

  it.each([
    ['network', MIN],
    ['wedge', MIN],
    [502, MIN],
    [403, 5 * MIN],
  ] as const)('a file that could not be fetched (%s) is not asked for again until %i ms later', async (answer, wait) => {
    await start();
    files = answer;
    downloadLimitMs = 300; // a download that never comes back ends at its limit
    for (let i = 0; i < 10; i++) expect((await download('player', 10168)).status).toBe(404);
    // The same memory serves the digest the update check needs: no digest, no offer, no second call.
    expect((await behind()).text).toBe(UP_TO_DATE);
    expect(filesAsked()).toHaveLength(2);
    later(wait - 5_000);
    expect((await download('player', 10168)).status).toBe(404);
    expect(filesAsked()).toHaveLength(2);
    files = 200;
    later(10_000);
    expect(await download('player', 10168)).toMatchObject({ status: 200, text: 'apk-bytes' });
    expect((await behind()).text).toBe(BEFORE_HEALTHY.behind);
  });

  it('versions other than the newest are fetched ten times an hour at most; the newest pair is never held back', async () => {
    await start();
    const older = Array.from({ length: 14 }, (_, i) => 10129 - i);
    const got = [];
    for (const vc of older) got.push((await download('player', vc)).status);
    expect(got).toEqual([...Array(10).fill(200), ...Array(4).fill(404)]);
    expect(await download('player', 10168)).toMatchObject({ status: 200 });
    expect(await download('manager', 10168)).toMatchObject({ status: 200 });
    expect((await behind()).text).toBe(BEFORE_HEALTHY.behind);
    later(HOUR);
    expect((await download('player', older[13])).status).toBe(200);
  });

  it('a version mirrored in storage is served from there without asking GitHub, published or not', async () => {
    process.env.SUPABASE_URL = 'https://storage.example.test';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'fake-service-key-for-this-test';
    const ask = global.fetch;
    global.fetch = (async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (!url.startsWith('https://storage.example.test/')) return ask(url, init);
      if (!url.includes('/player/v10102/edu-cms-player-v1.1.2.apk')) return new Response('', { status: 404 });
      if (url.endsWith('.sha256')) {
        // The digest committed for 1.1.2 (release-policy.ts), as its uploader recorded it.
        return new Response('2078a0c9323fd8dbf4dbba86eb5ea20788a0a30df05ec5363bde297778a819c6  edu-cms-player-v1.1.2.apk');
      }
      if (init?.method === 'POST') return json(200, { signedURL: '/object/sign/apks/player/v10102/x.apk?token=t' });
      return new Response(null, { status: 200 });
    }) as unknown as typeof fetch;
    mode = '404';
    await start();
    const res = await download('player', 10102);
    expect(res.status).toBe(302);
    expect(res.location).toContain('https://storage.example.test/storage/v1/object/sign/apks/player/v10102/x.apk');
    expect(calls).toEqual([]);
  });
});
