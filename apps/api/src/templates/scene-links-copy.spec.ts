/**
 * Page links kept inside a widget's config, on page delete and on a copy of
 * the board (2026-12-11).
 *
 * Directory search (`entries[i].goToPage`) and Floor map (`pins[i].goToPage`)
 * keep a page id like a Button list row does. They were unknown to the API:
 * a page delete left them pointing at nothing, and a copy kept the SOURCE
 * board's page ids, so a tap on the copy opened no page.
 *
 *   - delete: cleared like a row (`clearSceneLinksInConfig`, deleteScene);
 *   - duplicate: the copy gets none of the source's pages, so every link
 *     inside a widget is cleared (the zone's own tap is not copied either);
 *   - export / import: links travel by page NAME, like a zone's page, and
 *     land on the imported board's page ids.
 */
import { Test, TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { TemplatesController } from './templates.controller';
import { PrismaService } from '../prisma/prisma.service';
import { AiService } from '../ai/ai.service';
import { BrandingScraperService } from '../branding/branding-scraper.service';
import { SupabaseStorageService } from '../storage/supabase-storage.service';
import { RedisService } from '../realtime/redis.service';
import { AppRole } from '@cms/database';
import { clearSceneLinksInConfig, remapSceneLinksInConfig } from './scene-links';

const DIRECTORY = { variant: 'directory-search', entries: [
  { name: 'Dr. Park', department: 'Pediatrics', goToPage: 'sc-peds' },
  { name: 'Dr. Chen', goToPage: 'sc-cardio', directions: 'Floor 4' },
  { name: 'Gift shop', directions: 'Lobby', goToPage: '' },
] };
const FLOOR_MAP = { variant: 'wayfinding-floor-map', mapImageUrl: 'https://x/map.png', pins: [
  { label: 'Pediatrics', x: 20, y: 30, goToPage: 'sc-peds' },
  { label: 'Cafe', x: 60, y: 70 },
] };
const MENU = { buttons: [
  { label: 'Peds', goToPage: 'sc-peds' },
  { label: 'Old', action: { type: 'goto-scene', target: 'sc-cardio' } },
] };

describe('scene-links helpers', () => {
  it('a page delete clears Directory search entries and Floor map pins that opened it', () => {
    expect(clearSceneLinksInConfig(DIRECTORY, 'sc-peds')).toEqual({ cleared: 1, config: { variant: 'directory-search', entries: [
      { name: 'Dr. Park', department: 'Pediatrics' },
      { name: 'Dr. Chen', goToPage: 'sc-cardio', directions: 'Floor 4' },
      { name: 'Gift shop', directions: 'Lobby', goToPage: '' },
    ] } });
    expect(clearSceneLinksInConfig(FLOOR_MAP, 'sc-peds')).toEqual({ cleared: 1, config: { variant: 'wayfinding-floor-map', mapImageUrl: 'https://x/map.png', pins: [
      { label: 'Pediatrics', x: 20, y: 30 },
      { label: 'Cafe', x: 60, y: 70 },
    ] } });
    // Not mutated; nothing to clear gives the same object.
    expect(DIRECTORY.entries[0].goToPage).toBe('sc-peds');
    expect(clearSceneLinksInConfig(FLOOR_MAP, 'sc-cardio')).toEqual({ cleared: 0, config: FLOOR_MAP });
  });

  it('a remap points every link at the new page, and clears one the map does not name', () => {
    const ids = new Map([['sc-peds', 'new-peds']]);
    expect(remapSceneLinksInConfig(DIRECTORY, ids).config).toEqual({ variant: 'directory-search', entries: [
      { name: 'Dr. Park', department: 'Pediatrics', goToPage: 'new-peds' },
      { name: 'Dr. Chen', directions: 'Floor 4' },
      { name: 'Gift shop', directions: 'Lobby', goToPage: '' },
    ] });
    expect(remapSceneLinksInConfig(FLOOR_MAP, ids).config).toMatchObject({ pins: [{ goToPage: 'new-peds' }, { label: 'Cafe' }] });
    expect(remapSceneLinksInConfig(MENU, ids).config).toEqual({ buttons: [
      { label: 'Peds', goToPage: 'new-peds' },
      { label: 'Old' },
    ] });
    expect(remapSceneLinksInConfig({ label: 'Go', action: { type: 'goto-scene', target: 'sc-peds' } }, ids).config)
      .toEqual({ label: 'Go', action: { type: 'goto-scene', target: 'new-peds' } });
    const plain = { entries: [{ name: 'x' }] };
    expect(remapSceneLinksInConfig(plain, ids)).toEqual({ changed: 0, config: plain });
  });
});

const TENANT = 't1';
const req = { user: { id: 'u1', tenantId: TENANT, role: AppRole.SCHOOL_ADMIN } };

async function controllerWith(client: any): Promise<TemplatesController> {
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

const zoneRow = (id: string, cfg: unknown, extra: Record<string, unknown> = {}) => ({
  id, name: id, widgetType: 'TOUCH_POINT', x: 0, y: 0, width: 20, height: 20, zIndex: 1, sortOrder: 0,
  defaultConfig: JSON.stringify(cfg), sceneId: null, locked: false, touchAction: null, ...extra,
});

describe('POST /templates/:id/duplicate', () => {
  it('a copy keeps no link to the source board\'s pages', async () => {
    const source = {
      id: 'src', tenantId: TENANT, name: 'Lobby kiosk', description: null, category: 'CUSTOM', orientation: 'PORTRAIT',
      screenWidth: 1080, screenHeight: 1920, bgColor: '#000000', bgImage: null, bgGradient: null, brandKit: null,
      isTouchEnabled: true, idleResetMs: 45000,
      zones: [zoneRow('dir', DIRECTORY), zoneRow('map', FLOOR_MAP), zoneRow('menu', MENU, { widgetType: 'TOUCH_MENU' })],
    };
    const client: any = {
      template: {
        findFirst: jest.fn().mockResolvedValue(source),
        create: jest.fn().mockImplementation(async ({ data }: any) => ({ id: 'copy', ...data, zones: data.zones.create })),
      },
      tenantBranding: { findUnique: jest.fn().mockResolvedValue(null) },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    };
    const c = await controllerWith(client);
    await c.duplicate(req, 'src', {} as any);
    const created = client.template.create.mock.calls[0][0].data.zones.create.map((z: any) => JSON.parse(z.defaultConfig));
    const text = JSON.stringify(created);
    expect(text).not.toContain('sc-peds');
    expect(text).not.toContain('sc-cardio');
    // Everything else about the entries, pins and rows is kept.
    expect(created[0].entries.map((e: any) => e.name)).toEqual(['Dr. Park', 'Dr. Chen', 'Gift shop']);
    expect(created[1].pins).toEqual([{ label: 'Pediatrics', x: 20, y: 30 }, { label: 'Cafe', x: 60, y: 70 }]);
    expect(created[2].buttons).toEqual([{ label: 'Peds' }, { label: 'Old' }]);
    // The read stays tenant-scoped.
    expect(client.template.findFirst.mock.calls[0][0].where).toEqual({ id: 'src', OR: [{ tenantId: TENANT }, { isSystem: true }] });
  });
});

describe('export → import', () => {
  const kiosk = {
    id: 'tpl-1', tenantId: TENANT, name: 'Hospital kiosk', description: null, category: 'CUSTOM', orientation: 'PORTRAIT',
    screenWidth: 1080, screenHeight: 1920, bgColor: null, bgImage: null, bgGradient: null,
    isTouchEnabled: true, idleResetMs: 45000,
    scenes: [
      { id: 'sc-home', name: 'Home', sortOrder: 0, isDefault: true },
      { id: 'sc-peds', name: 'Pediatrics', sortOrder: 1, isDefault: false },
      { id: 'sc-cardio', name: 'Cardiology', sortOrder: 2, isDefault: false },
    ],
    zones: [
      zoneRow('dir', DIRECTORY, { sceneId: 'sc-home' }),
      zoneRow('map', { ...FLOOR_MAP, pins: [...FLOOR_MAP.pins, { label: 'Gone', x: 1, y: 1, goToPage: 'sc-deleted' }] }, { sceneId: 'sc-home' }),
      zoneRow('menu', MENU, { widgetType: 'TOUCH_MENU', sceneId: 'sc-peds' }),
    ],
  };

  it('the file carries in-widget page links by page name, never by id', async () => {
    const c: any = await controllerWith({ template: { findFirst: jest.fn().mockResolvedValue(kiosk) } });
    const out = await c.exportTemplate(req, 'tpl-1');
    const [dir, map, menu] = out.template.zones.map((z: any) => z.defaultConfig);
    expect(dir.entries.map((e: any) => e.goToPage)).toEqual(['Pediatrics', 'Cardiology', '']);
    // A link to a page the board no longer has is not carried.
    expect(map.pins.map((p: any) => p.goToPage)).toEqual(['Pediatrics', undefined, undefined]);
    expect(menu.buttons).toEqual([{ label: 'Peds', goToPage: 'Pediatrics' }, { label: 'Old', action: { type: 'goto-scene', target: 'Cardiology' } }]);
  });

  it('import points them at the imported board\'s own pages', async () => {
    const exporter: any = await controllerWith({ template: { findFirst: jest.fn().mockResolvedValue(kiosk) } });
    const envelope = await exporter.exportTemplate(req, 'tpl-1');

    const newIds: Record<string, string> = { Home: 'n-home', Pediatrics: 'n-peds', Cardiology: 'n-cardio' };
    let stored: Array<{ id: string; sortOrder: number; defaultConfig: string | null }> = [];
    const client: any = {
      template: {
        create: jest.fn().mockImplementation(async ({ data }: any) => {
          stored = data.zones.create.map((z: any, i: number) => ({ id: `nz-${i}`, sortOrder: z.sortOrder, defaultConfig: z.defaultConfig }));
          return { id: 'tpl-new', ...data, zones: stored };
        }),
      },
      tenantBranding: { findUnique: jest.fn().mockResolvedValue(null) },
      templateScene: { create: jest.fn().mockImplementation(async ({ data }: any) => ({ id: newIds[data.name] })) },
      templateZone: {
        findMany: jest.fn().mockImplementation(async () => stored),
        update: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    };
    const c: any = await controllerWith(client);
    await c.importTemplate(req, envelope);

    const writes = [...client.templateZone.update.mock.calls, ...client.templateZone.updateMany.mock.calls]
      .map((call: any) => call[0])
      .filter((a: any) => 'defaultConfig' in a.data);
    const byZone = new Map(writes.map((w: any) => [w.where.id, JSON.parse(w.data.defaultConfig)]));
    expect((byZone.get('nz-0') as any).entries.map((e: any) => e.goToPage)).toEqual(['n-peds', 'n-cardio', '']);
    expect((byZone.get('nz-1') as any).pins.map((p: any) => p.goToPage)).toEqual(['n-peds', undefined, undefined]);
    expect((byZone.get('nz-2') as any).buttons).toEqual([{ label: 'Peds', goToPage: 'n-peds' }, { label: 'Old', action: { type: 'goto-scene', target: 'n-cardio' } }]);
    // Every write is held to the new template.
    for (const w of writes) expect(w.where.templateId).toBe('tpl-new');
  });

  it('an older file (links by id) imports with those links cleared, never pointing at another board', async () => {
    const client: any = {
      template: {
        create: jest.fn().mockImplementation(async ({ data }: any) => ({ id: 'tpl-new', ...data, zones: data.zones.create })),
      },
      tenantBranding: { findUnique: jest.fn().mockResolvedValue(null) },
      templateScene: { create: jest.fn().mockResolvedValue({ id: 'n-home' }) },
      templateZone: {
        findMany: jest.fn().mockResolvedValue([{ id: 'nz-0', sortOrder: 0, defaultConfig: JSON.stringify(DIRECTORY) }]),
        update: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    };
    const c: any = await controllerWith(client);
    await c.importTemplate(req, { _format: 'educms.template', _version: 1, template: {
      name: 'Old file', screenWidth: 1080, screenHeight: 1920,
      scenes: [{ name: 'Home', sortOrder: 0, isDefault: true }],
      zones: [{ name: 'dir', widgetType: 'TOUCH_POINT', x: 0, y: 0, width: 20, height: 20, defaultConfig: DIRECTORY }],
    } });
    const write = client.templateZone.updateMany.mock.calls.map((call: any) => call[0]).find((a: any) => 'defaultConfig' in a.data);
    expect(JSON.parse(write.data.defaultConfig).entries.map((e: any) => e.goToPage)).toEqual([undefined, undefined, '']);
  });
});
