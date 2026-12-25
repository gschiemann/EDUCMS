/** Work in progress: what the update routes answer for each state of GitHub's release list, over real HTTP. */
import 'reflect-metadata';
import { writeFileSync } from 'node:fs';

jest.mock('../screens/device-auth', () => ({ verifyDeviceForScreen: jest.fn().mockResolvedValue({ ok: true }) }));

const SCREEN = '0f0f0f0f-0f0f-4f0f-8f0f-0f0f0f0f0f01';
const TENANT = '1e1e1e1e-1e1e-4e1e-8e1e-1e1e1e1e1e01';
const realFetch = global.fetch;
const out: Record<string, unknown> = {};

const LIST = [
  {
    tag_name: 'player-v1.1.68', draft: false, prerelease: false,
    assets: [
      { id: 1, name: 'venueos-manager-v1.1.68.apk', url: 'https://api.github.com/a/1', browser_download_url: 'https://github.com/gschiemann/EDUCMS/releases/download/player-v1.1.68/venueos-manager-v1.1.68.apk' },
      { id: 2, name: 'venueos-player-v1.1.68.apk', url: 'https://api.github.com/a/2', browser_download_url: 'https://github.com/gschiemann/EDUCMS/releases/download/player-v1.1.68/venueos-player-v1.1.68.apk' },
    ],
  },
  { tag_name: 'player-v1.1.29', draft: false, prerelease: false, assets: [{ id: 3, name: 'edu-cms-player-v1.1.29.apk', url: 'https://api.github.com/a/3', browser_download_url: 'https://github.com/gschiemann/EDUCMS/releases/download/player-v1.1.29/edu-cms-player-v1.1.29.apk' }] },
];

type Mode = 'ok' | 'network' | '500' | '403-rate' | '401' | '404' | 'empty' | 'html' | 'object';
let mode: Mode = 'ok';
let calls: string[] = [];

function install() {
  calls = [];
  global.fetch = jest.fn(async (url: any) => {
    const u = String(url);
    calls.push(u.replace('https://api.github.com/repos/gschiemann/EDUCMS', ''));
    const isList = /\/releases\?/.test(u);
    if (!isList && mode === 'ok') {
      if (/\/releases\/tags\/player-v1\.1\.68$/.test(u)) return new Response(JSON.stringify(LIST[0]), { status: 200 });
      if (/\/a\/\d+$/.test(u)) return new Response(Buffer.from('apk-bytes'), { status: 200 });
      return new Response('{"message":"Not Found"}', { status: 404 });
    }
    switch (mode) {
      case 'ok': return new Response(JSON.stringify(LIST), { status: 200 });
      case 'network': throw new TypeError('fetch failed');
      case '500': return new Response('oops', { status: 500 });
      case '403-rate': return new Response('{"message":"API rate limit exceeded"}', { status: 403, headers: { 'x-ratelimit-remaining': '0' } });
      case '401': return new Response('{"message":"Bad credentials"}', { status: 401 });
      case '404': return new Response('{"message":"Not Found"}', { status: 404 });
      case 'empty': return new Response('[]', { status: 200 });
      case 'html': return new Response('<html>', { status: 200 });
      case 'object': return new Response('{}', { status: 200 });
    }
  }) as any;
}

async function boot() {
  jest.resetModules();
  const { Global, Module } = require('@nestjs/common');
  const { Test } = require('@nestjs/testing');
  const { JwtService } = require('@nestjs/jwt');
  const { PlayerOtaController } = require('./player-ota.controller');
  const { PrismaService } = require('../prisma/prisma.service');
  const { RedisService } = require('../realtime/redis.service');
  const { JwtAuthGuard } = require('../auth/jwt-auth.guard');
  const screenRow = {
    id: SCREEN, tenantId: TENANT, name: 'S', status: 'ONLINE', playerVersionCode: 10160,
    forceApkUpdatePendingAt: new Date(),
    tenant: { autoUpdatePlayerEnabled: false, canaryFleetPercent: 100 },
  };
  const prisma = {
    client: {
      screenEmergencyOverride: { findUnique: jest.fn().mockResolvedValue(null) },
      tenant: { findUnique: jest.fn(async ({ where }: any) => ({ id: where.id, parentId: null, archivedAt: null, emergencyStatus: 'INACTIVE' })) },
      emergencyMessage: { findFirst: jest.fn().mockResolvedValue(null) },
      screen: { findFirst: jest.fn(async () => screenRow), findMany: jest.fn().mockResolvedValue([]), updateMany: jest.fn(async () => ({ count: 1 })) },
      auditLog: { findFirst: jest.fn(async () => null), findMany: jest.fn(async () => []), create: jest.fn(async (a: any) => a.data) },
      screenDeviceInventory: { findUnique: jest.fn().mockResolvedValue(null) },
      $transaction: jest.fn(async (fn: any) => fn(prisma.client)),
    },
  } as any;
  class FakeInfraModule {}
  Global()(FakeInfraModule);
  Module({
    providers: [
      { provide: PrismaService, useValue: prisma },
      { provide: RedisService, useValue: { publish: jest.fn(), sismember: jest.fn(async () => false), publisher: null } },
      { provide: JwtService, useValue: {} },
    ],
    exports: [PrismaService, RedisService, JwtService],
  })(FakeInfraModule);
  const ref = await Test.createTestingModule({ imports: [FakeInfraModule], controllers: [PlayerOtaController] })
    .overrideGuard(JwtAuthGuard)
    .useValue({ canActivate: (ctx: any) => { ctx.switchToHttp().getRequest().user = { role: 'SUPER_ADMIN', tenantId: TENANT }; return true; } })
    .compile();
  const app = ref.createNestApplication({ logger: false });
  app.set('trust proxy', true);
  await app.init();
  return app;
}

const request = require('supertest');
const check = (http: any, versionName: string, versionCode: number, abi: string | undefined = 'armeabi-v7a') =>
  request(http).post('/api/v1/player/update-check').set('Authorization', 'Bearer t').set('X-Forwarded-Proto', 'https').set('Host', 'api.example.test')
    .send({ fingerprint: 'android-0123456789abcdef', versionCode, versionName, ...(abi ? { abi } : {}), device: 'x', sdk: 30 });

let nowSpy: jest.SpyInstance | undefined;
afterEach(() => { nowSpy?.mockRestore(); nowSpy = undefined; global.fetch = realFetch; });
afterAll(() => {
  if (process.env.OTA_RECORD_FILE) writeFileSync(process.env.OTA_RECORD_FILE, JSON.stringify(out, null, 1));
});

const MODES: Mode[] = ['ok', 'network', '500', '403-rate', '401', '404', 'empty', 'html', 'object'];
for (const warm of [false, true]) {
  for (const m of MODES) {
    it(`${warm ? 'warm' : 'cold'} ${m}`, async () => {
      const app = await boot();
      const http = app.getHttpServer();
      const rec: Record<string, unknown> = {};
      try {
        if (warm) {
          mode = 'ok'; install();
          await check(http, '1.1.60', 10160);
          await request(http).get('/api/v1/player/latest-version');
          const base = Date.now();
          nowSpy = jest.spyOn(Date, 'now').mockImplementation(() => base + 6 * 60_000);
        }
        mode = m; install();
        const say = (r: any) => `${r.status} ${r.text}`;
        rec.behindAbi = say(await check(http, '1.1.60', 10160));
        rec.behindNoAbi = say(await check(http, '1.1.60', 10160, ''));
        rec.current = say(await check(http, '1.1.68', 10168));
        rec.ahead = say(await check(http, '1.1.69-field.1', 10169));
        const c0 = calls.length;
        rec.callsAfter4Checks = c0;
        rec.latest = say(await request(http).get('/api/v1/player/latest-version'));
        rec.latestPublic = say(await request(http).get('/api/v1/player/latest-version-public'));
        rec.callsForTwoLatest = calls.length - c0;
        const c1 = calls.length;
        for (let i = 0; i < 5; i++) await check(http, '1.1.60', 10160);
        rec.callsForFiveMoreChecks = calls.length - c1;
        rec.manager = say(await request(http).post('/api/v1/player/manager-update-check').send({ fingerprint: 'f', versionCode: 10024, versionName: '1.0.24' }));
        const c2 = calls.length;
        rec.unknownVc = say(await request(http).get('/api/v1/player/apk/v/10099'));
        rec.unknownVcAgain = say(await request(http).get('/api/v1/player/apk/v/10099'));
        rec.callsForUnknownVcTwice = calls.slice(c2);
      } finally {
        out[`${warm ? 'warm' : 'cold'} ${m}`] = rec;
        await app.close();
      }
    }, 60_000);
  }
}
