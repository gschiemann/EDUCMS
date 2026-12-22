/**
 * A template's live data lives on its widgets, and every way a template is
 * kept or copied keeps it — against a REAL database.
 *
 * The editor's "Live data" picker (Not connected / CTS / POS / Custom) used to
 * send three top-level keys with a save (`dataSource`, `dataUrl`,
 * `dataFormat`). The Template model has no such columns and the API keeps none
 * of them, so the picker reopened as "Not connected" while the widgets kept
 * their own settings — and the widgets' settings are what a screen plays:
 *
 *   Custom feed  → a TICKER zone's `customSync` / `customUrl` / `customFormat`
 *   POS          → a menu zone's `posSync` (+ `posCategory`, `posProvider`)
 *   CTS          → a scoreboard zone's `gameId` (the game it reads) and
 *                  `ctsField` (which field of that game it shows)
 *
 * This spec pins the single store the editor must read: the zone settings
 * survive Save, reopen, Save as copy, duplicate, a version restore, and
 * export → import, unchanged. It also states that the three top-level keys are
 * not stored, so no reader can rely on them.
 *
 * Same opt-in as template-document-save.postgres.spec.ts — only against an
 * explicitly supplied LOCAL scratch database:
 *   TEMPLATE_COPY_TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/scratch \
 *     pnpm --filter api exec jest src/templates/template-live-data.postgres
 * (schema loaded with `prisma db push`). Skipped everywhere else, CI included.
 */
import { randomUUID } from 'crypto';
import { Test, TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { PrismaClient, AppRole } from '@cms/database';
import { TemplatesController } from './templates.controller';
import { PrismaService } from '../prisma/prisma.service';
import { AiService } from '../ai/ai.service';
import { BrandingScraperService } from '../branding/branding-scraper.service';
import { SupabaseStorageService } from '../storage/supabase-storage.service';
import { RedisService } from '../realtime/redis.service';

const url = process.env.TEMPLATE_COPY_TEST_DATABASE_URL;
if (url && !['localhost', '127.0.0.1'].includes(new URL(url).hostname))
  throw new Error('Template live-data tests require an isolated local scratch database.');
const suite = url ? describe : describe.skip;

async function compile(client: unknown): Promise<TemplatesController> {
  const module: TestingModule = await Test.createTestingModule({
    controllers: [TemplatesController],
    providers: [
      { provide: PrismaService, useValue: { client } },
      { provide: AiService, useValue: {} },
      { provide: BrandingScraperService, useValue: {} },
      { provide: SupabaseStorageService, useValue: {} },
      { provide: JwtService, useValue: { sign: jest.fn(), verifyAsync: jest.fn() } },
      { provide: RedisService, useValue: { sismember: jest.fn().mockResolvedValue(false) } },
    ],
  }).compile();
  return module.get(TemplatesController);
}

const FEED = 'https://docs.example.test/spreadsheets/d/e/abc/pub?output=csv';
const GAME = '6f0c1d2e-0000-4000-8000-00000000c75a';

/** The three widgets, each carrying its own live-data settings. */
const LIVE_ZONES = [
  {
    name: 'News ticker', widgetType: 'TICKER', x: 0, y: 85, width: 100, height: 15, sortOrder: 0,
    defaultConfig: { messages: ['Welcome'], customSync: true, customUrl: FEED, customFormat: 'csv', customColumn: 'headline' },
  },
  {
    name: 'Menu', widgetType: 'RESTAURANT_MENU_BOARD', x: 0, y: 0, width: 50, height: 85, sortOrder: 1,
    defaultConfig: { posSync: true, posCategory: 'Burgers' },
  },
  {
    name: 'Home score', widgetType: 'SCORE_HOME', x: 50, y: 0, width: 50, height: 85, sortOrder: 2,
    defaultConfig: { gameId: GAME, ctsField: 'homeScore' },
  },
];
const LIVE_KEYS = ['customSync', 'customUrl', 'customFormat', 'customColumn', 'posSync', 'posCategory', 'gameId', 'ctsField'];

/** Only the live-data keys of each zone, by zone name — what a screen plays. */
function liveSettings(zones: Array<{ name: string; defaultConfig: unknown }>): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = {};
  for (const z of zones) {
    const cfg = (typeof z.defaultConfig === 'string' ? JSON.parse(z.defaultConfig) : z.defaultConfig ?? {}) as Record<string, unknown>;
    out[z.name] = Object.fromEntries(LIVE_KEYS.filter((k) => k in cfg).map((k) => [k, cfg[k]]));
  }
  return out;
}
const EXPECTED = liveSettings(LIVE_ZONES);

suite('template live data — kept on the widgets through every path (real Postgres)', () => {
  let db: PrismaClient;
  let ctrl: any;
  let tenantId: string;
  let userId: string;
  let templateId: string;
  let req: any;

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } });
    ctrl = await compile(db);
  });
  afterAll(async () => {
    await db?.$disconnect();
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    userId = randomUUID();
    await db.tenant.create({ data: { id: tenantId, name: `Live data ${tenantId}`, slug: `live-${tenantId}` } });
    await db.user.create({
      data: { id: userId, tenantId, email: `${userId}@example.test`, passwordHash: 'scratch-only-placeholder', role: AppRole.SCHOOL_ADMIN },
    });
    req = { user: { id: userId, tenantId, role: AppRole.SCHOOL_ADMIN } };
    const tpl = await db.template.create({
      data: { tenantId, name: 'Lobby', category: 'CUSTOM', orientation: 'LANDSCAPE', screenWidth: 1920, screenHeight: 1080 },
    });
    templateId = tpl.id;
  });

  /** The editor's Save: one document write, with what the picker used to send on top. */
  const save = async (id: string, zones = LIVE_ZONES) => {
    const t: any = await ctrl.get(req, id);
    return ctrl.saveDocument(req, id, {
      name: t.name,
      expectedUpdatedAt: new Date(t.updatedAt).toISOString(),
      dataSource: 'CUSTOM',
      dataUrl: FEED,
      dataFormat: 'csv',
      zones,
    } as any);
  };
  const reopen = async (id: string) => (await ctrl.get(req, id)) as any;

  it('Save then reopen: every widget keeps its live data; the top-level picker keys are not kept', async () => {
    await save(templateId);
    const t = await reopen(templateId);
    expect(liveSettings(t.zones)).toEqual(EXPECTED);
    // The one store is the widgets. Nothing above them answers for live data.
    expect(t.dataSource).toBeUndefined();
    expect(t.dataUrl).toBeUndefined();
    expect(t.dataFormat).toBeUndefined();
  });

  it('Save as copy (a new template created from the open design) keeps every widget\'s live data', async () => {
    await save(templateId);
    const src = await reopen(templateId);
    const copy: any = await ctrl.create(req, {
      name: 'Lobby (copy)',
      category: 'CUSTOM',
      screenWidth: 1920,
      screenHeight: 1080,
      zones: src.zones.map((z: any) => ({
        name: z.name, widgetType: z.widgetType, x: z.x, y: z.y, width: z.width, height: z.height,
        sortOrder: z.sortOrder, defaultConfig: z.defaultConfig,
      })),
    } as any);
    expect(liveSettings((await reopen(copy.id)).zones)).toEqual(EXPECTED);
  });

  it('duplicate from the gallery keeps every widget\'s live data', async () => {
    await save(templateId);
    const dup: any = await ctrl.duplicate(req, templateId, {} as any);
    expect(liveSettings((await reopen(dup.id)).zones)).toEqual(EXPECTED);
  });

  it('a version restore brings back the live data that version had — and a disconnect saved after it is undone by it', async () => {
    await save(templateId);
    const [v1] = await db.templateVersion.findMany({ where: { templateId }, orderBy: { createdAt: 'asc' } });
    // Disconnect everything and save.
    const off = LIVE_ZONES.map((z) => ({
      ...z,
      defaultConfig: { ...z.defaultConfig, customSync: false, posSync: false, gameId: undefined, ctsField: undefined },
    }));
    await save(templateId, off as any);
    expect(liveSettings((await reopen(templateId)).zones)['News ticker'].customSync).toBe(false);
    await ctrl.restoreVersion(req, templateId, v1.id, {});
    expect(liveSettings((await reopen(templateId)).zones)).toEqual(EXPECTED);
  });

  it('export then import keeps every widget\'s live data', async () => {
    await save(templateId);
    const file: any = await ctrl.exportTemplate(req, templateId);
    const imported: any = await ctrl.importTemplate(req, file);
    const id = imported?.id ?? imported?.template?.id;
    expect(typeof id).toBe('string');
    expect(liveSettings((await reopen(id)).zones)).toEqual(EXPECTED);
  });
});
