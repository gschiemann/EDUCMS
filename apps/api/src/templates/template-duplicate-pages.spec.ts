/**
 * Duplicating a multi-page touch kiosk keeps every page and every link
 * (owner-reported bug, 2026-12-12).
 *
 * "Duplicate" and "Use this template" on a database system board copied only
 * the zones: the pages were not copied, each zone's page and its own tap were
 * dropped, and the page links inside widgets were cleared. The copy of a kiosk
 * opened as one flat page with every widget of every page stacked on it and
 * no button that went anywhere — silently.
 *
 * These pin: every page is copied (names, order, start page) under NEW ids;
 * every zone lands on the copy of its own page; every link (a zone's tap, a
 * Button list row, a Directory search entry, a Floor map pin) opens the copy's
 * page, never the source's; anything that cannot be copied fails loudly and
 * leaves no half copy behind.
 */
import { Test, TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { HttpException } from '@nestjs/common';
import { TemplatesController } from './templates.controller';
import { PrismaService } from '../prisma/prisma.service';
import { AiService } from '../ai/ai.service';
import { BrandingScraperService } from '../branding/branding-scraper.service';
import { SupabaseStorageService } from '../storage/supabase-storage.service';
import { RedisService } from '../realtime/redis.service';
import { AppRole } from '@cms/database';
import { planTemplateCopy, remapTouchAction } from './template-copy';

const TENANT = 't1';
const req = {
  user: { id: 'u1', tenantId: TENANT, role: AppRole.SCHOOL_ADMIN },
};

async function controllerWith(client: any): Promise<TemplatesController> {
  const module: TestingModule = await Test.createTestingModule({
    controllers: [TemplatesController],
    providers: [
      { provide: PrismaService, useValue: { client } },
      { provide: AiService, useValue: {} },
      { provide: BrandingScraperService, useValue: {} },
      { provide: SupabaseStorageService, useValue: {} },
      {
        provide: JwtService,
        useValue: { sign: jest.fn(), verifyAsync: jest.fn() },
      },
      {
        provide: RedisService,
        useValue: { sismember: jest.fn().mockResolvedValue(false) },
      },
    ],
  }).compile();
  return module.get(TemplatesController);
}

const zone = (
  name: string,
  widgetType: string,
  cfg: unknown,
  extra: Record<string, unknown> = {},
) => ({
  id: `z-${name}`,
  templateId: 'src',
  name,
  widgetType,
  x: 0,
  y: 0,
  width: 20,
  height: 20,
  zIndex: 1,
  sortOrder: 0,
  defaultConfig: cfg === undefined ? null : JSON.stringify(cfg),
  sceneId: null,
  locked: false,
  touchAction: null,
  ...extra,
});

const SOURCE_PAGE_IDS = ['sc-home', 'sc-peds', 'sc-cardio'];

function kiosk(overrides: Record<string, unknown> = {}) {
  return {
    id: 'src',
    tenantId: TENANT,
    isSystem: false,
    name: 'Hospital kiosk',
    description: 'Lobby',
    category: 'CUSTOM',
    orientation: 'PORTRAIT',
    screenWidth: 1080,
    screenHeight: 1920,
    bgColor: '#101010',
    bgImage: null,
    bgGradient: null,
    brandKit: null,
    isTouchEnabled: true,
    idleResetMs: 45000,
    scenes: [
      {
        id: 'sc-home',
        templateId: 'src',
        name: 'Home',
        sortOrder: 0,
        isDefault: true,
      },
      {
        id: 'sc-peds',
        templateId: 'src',
        name: 'Pediatrics',
        sortOrder: 1,
        isDefault: false,
      },
      {
        id: 'sc-cardio',
        templateId: 'src',
        name: 'Cardiology',
        sortOrder: 2,
        isDefault: false,
      },
    ],
    zones: [
      // Shared: shown on every page.
      zone(
        'Logo',
        'LOGO',
        { url: 'https://x/logo.png' },
        { sortOrder: 0, locked: true },
      ),
      zone(
        'Menu',
        'TOUCH_MENU',
        {
          buttons: [
            { label: 'Peds', goToPage: 'sc-peds' },
            {
              label: 'Cardio',
              action: { type: 'goto-scene', target: 'sc-cardio' },
            },
            { label: 'Back', goToPage: '__previous__' },
          ],
        },
        { sceneId: 'sc-home', sortOrder: 1 },
      ),
      zone(
        'Directory',
        'TOUCH_POINT',
        {
          variant: 'directory-search',
          entries: [
            { name: 'Dr. Park', goToPage: 'sc-peds' },
            { name: 'Dr. Chen', goToPage: 'sc-cardio' },
          ],
        },
        { sceneId: 'sc-home', sortOrder: 2 },
      ),
      zone(
        'Map',
        'TOUCH_POINT',
        {
          variant: 'wayfinding-floor-map',
          pins: [{ label: 'Peds', x: 1, y: 1, goToPage: 'sc-peds' }],
        },
        { sceneId: 'sc-home', sortOrder: 3 },
      ),
      zone(
        'To cardio',
        'TOUCH_BUTTON',
        { label: 'Heart' },
        {
          sceneId: 'sc-peds',
          sortOrder: 4,
          touchAction: { type: 'goto-scene', target: 'sc-cardio' },
        },
      ),
      zone(
        'Home button',
        'TOUCH_BUTTON',
        { label: 'Home' },
        {
          sceneId: 'sc-cardio',
          sortOrder: 5,
          touchAction: { type: 'goto-scene', target: 'sc-home' },
        },
      ),
      zone(
        'Web',
        'TOUCH_BUTTON',
        { label: 'Site' },
        {
          sceneId: 'sc-cardio',
          sortOrder: 6,
          touchAction: { type: 'open-url', target: 'https://example.org' },
        },
      ),
      zone(
        'Board',
        'EXTERNAL_HTML',
        { url: '/templates/hospital/board.html', fields: { title: 'Welcome' } },
        { sceneId: 'sc-peds', sortOrder: 7 },
      ),
    ],
    ...overrides,
  };
}

/** A Prisma stand-in that performs the nested create the way the engine does:
 *  a page's zones belong to that page, the template's own zones to none. */
function prismaFor(source: any, opts: { dropZones?: number } = {}) {
  const create = jest.fn().mockImplementation(async ({ data }: any) => {
    const scenes = data.scenes?.create ?? [];
    const zones = [
      ...(data.zones?.create ?? []).map((z: any) => ({ ...z, sceneId: null })),
      ...scenes.flatMap((s: any) =>
        (s.zones?.create ?? []).map((z: any) => ({ ...z, sceneId: s.id })),
      ),
    ].sort((a, b) => a.sortOrder - b.sortOrder);
    return {
      ...data,
      id: data.id ?? 'copy',
      zones: opts.dropZones ? zones.slice(opts.dropZones) : zones,
      scenes: scenes.map(({ zones: _z, ...s }: any) => s),
    };
  });
  return {
    template: {
      findFirst: jest.fn().mockResolvedValue(source),
      create,
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    tenantBranding: { findUnique: jest.fn().mockResolvedValue(null) },
    auditLog: { create: jest.fn().mockResolvedValue({}) },
  };
}

function expectWholeCopy(copy: any, createData: any) {
  // Every page, in order, with the same start page — under NEW ids.
  expect(copy.scenes.map((s: any) => s.name)).toEqual([
    'Home',
    'Pediatrics',
    'Cardiology',
  ]);
  expect(copy.scenes.map((s: any) => s.isDefault)).toEqual([
    true,
    false,
    false,
  ]);
  const pageId = new Map<string, string>(
    copy.scenes.map((s: any) => [s.name, s.id]),
  );
  for (const id of pageId.values()) expect(SOURCE_PAGE_IDS).not.toContain(id);

  const byName = new Map<string, any>(copy.zones.map((z: any) => [z.name, z]));
  expect(copy.zones).toHaveLength(8);
  // Each zone on the copy of its own page.
  expect(byName.get('Logo').sceneId).toBeNull();
  expect(byName.get('Logo').locked).toBe(true);
  expect(byName.get('Menu').sceneId).toBe(pageId.get('Home'));
  expect(byName.get('Directory').sceneId).toBe(pageId.get('Home'));
  expect(byName.get('To cardio').sceneId).toBe(pageId.get('Pediatrics'));
  expect(byName.get('Board').sceneId).toBe(pageId.get('Pediatrics'));
  expect(byName.get('Home button').sceneId).toBe(pageId.get('Cardiology'));

  // A zone's own tap opens the copy's page; any other action is kept.
  expect(byName.get('To cardio').touchAction).toEqual({
    type: 'goto-scene',
    target: pageId.get('Cardiology'),
  });
  expect(byName.get('Home button').touchAction).toEqual({
    type: 'goto-scene',
    target: pageId.get('Home'),
  });
  expect(byName.get('Web').touchAction).toEqual({
    type: 'open-url',
    target: 'https://example.org',
  });

  // Links inside widgets open the copy's pages; Back stays Back.
  const menu = JSON.parse(byName.get('Menu').defaultConfig);
  expect(menu.buttons).toEqual([
    { label: 'Peds', goToPage: pageId.get('Pediatrics') },
    {
      label: 'Cardio',
      action: { type: 'goto-scene', target: pageId.get('Cardiology') },
    },
    { label: 'Back', goToPage: '__previous__' },
  ]);
  const dir = JSON.parse(byName.get('Directory').defaultConfig);
  expect(dir.entries.map((e: any) => e.goToPage)).toEqual([
    pageId.get('Pediatrics'),
    pageId.get('Cardiology'),
  ]);
  const map = JSON.parse(byName.get('Map').defaultConfig);
  expect(map.pins[0].goToPage).toBe(pageId.get('Pediatrics'));

  // The EXTERNAL_HTML board's data travels whole.
  expect(JSON.parse(byName.get('Board').defaultConfig)).toMatchObject({
    url: '/templates/hospital/board.html',
    fields: { title: 'Welcome' },
  });

  // Nothing written points back at the source board.
  const written = JSON.stringify(createData);
  for (const id of SOURCE_PAGE_IDS) expect(written).not.toContain(id);
  expect(written).not.toContain('"z-');
}

describe('POST /templates/:id/duplicate — a multi-page kiosk', () => {
  it('copies every page, puts every zone on its own page and points every link at the copy', async () => {
    const client = prismaFor(kiosk());
    const c = await controllerWith(client);
    const copy: any = await c.duplicate(req, 'src', {} as any);
    const data = client.template.create.mock.calls[0][0].data;
    expect(data.tenantId).toBe(TENANT);
    expect(data.isTouchEnabled).toBe(true);
    expect(data.idleResetMs).toBe(45000);
    expectWholeCopy(copy, data);
    // The read carries the pages and stays tenant-scoped.
    const read = client.template.findFirst.mock.calls[0][0];
    expect(read.where).toEqual({
      id: 'src',
      OR: [{ tenantId: TENANT }, { isSystem: true }],
    });
    expect(read.include.scenes).toBeTruthy();
    // The audit row says what was copied.
    const audit = client.auditLog.create.mock.calls[0][0].data;
    expect(JSON.parse(audit.details)).toMatchObject({
      via: 'duplicate',
      pagesCopied: 3,
      zonesCopied: 8,
      pageLinksRemapped: 7,
      pageLinksCleared: 0,
    });
  });

  it('a link to a page the source no longer has is cleared, not left pointing at another board', async () => {
    const src = kiosk();
    src.zones[4] = {
      ...src.zones[4],
      touchAction: { type: 'goto-scene', target: 'sc-deleted' },
    } as any;
    const client = prismaFor(src);
    const c = await controllerWith(client);
    const copy: any = await c.duplicate(req, 'src', {} as any);
    const z = copy.zones.find((x: any) => x.name === 'To cardio');
    expect(z.touchAction ?? null).toBeNull();
    expect(
      JSON.stringify(client.template.create.mock.calls[0][0].data),
    ).not.toContain('sc-deleted');
  });

  it('a widget whose settings cannot be read fails the duplicate loudly; nothing is written', async () => {
    const src = kiosk();
    src.zones[2] = { ...src.zones[2], defaultConfig: '{"entries": [' } as any;
    const client = prismaFor(src);
    const c = await controllerWith(client);
    await expect(c.duplicate(req, 'src', {} as any)).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'TEMPLATE_DUPLICATE_INCOMPLETE',
        widgets: ['Directory'],
      }),
    });
    expect(client.template.create).not.toHaveBeenCalled();
  });

  it('a copy that comes back short is removed and reported, never handed back as whole', async () => {
    const client = prismaFor(kiosk(), { dropZones: 2 });
    const c = await controllerWith(client);
    const err = await c.duplicate(req, 'src', {} as any).catch((e) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect((err as HttpException).getResponse()).toMatchObject({
      code: 'TEMPLATE_DUPLICATE_INCOMPLETE',
    });
    const createdId = client.template.create.mock.calls[0][0].data.id;
    expect(client.template.deleteMany).toHaveBeenCalledWith({
      where: { id: createdId, tenantId: TENANT },
    });
  });

  it('a board with no pages still duplicates as before (one flat board)', async () => {
    const client = prismaFor(
      kiosk({ scenes: [], zones: [zone('Clock', 'CLOCK', { format: '12h' })] }),
    );
    const c = await controllerWith(client);
    const copy: any = await c.duplicate(req, 'src', {} as any);
    expect(copy.scenes).toEqual([]);
    expect(copy.zones).toHaveLength(1);
    expect(JSON.parse(copy.zones[0].defaultConfig)).toMatchObject({
      format: '12h',
    });
  });
});

describe('POST /templates/from-preset/:id — a database system kiosk ("Use this template")', () => {
  it('copies every page and link, the same as Duplicate', async () => {
    const client = prismaFor(
      kiosk({ id: 'sys-kiosk', tenantId: null, isSystem: true }),
    );
    const c = await controllerWith(client);
    const copy: any = await c.createFromPreset(req, 'sys-kiosk', {} as any);
    const data = client.template.create.mock.calls[0][0].data;
    expect(data.tenantId).toBe(TENANT);
    expect(data.isTouchEnabled).toBe(true);
    expectWholeCopy(copy, data);
    expect(client.template.findFirst.mock.calls[0][0].where).toEqual({
      id: 'sys-kiosk',
      isSystem: true,
    });
  });
});

describe('template-copy helpers', () => {
  it('remapTouchAction: page → copy page, unknown page → cleared, anything else kept', () => {
    const ids = new Map([['a', 'A']]);
    expect(
      remapTouchAction({ type: 'goto-scene', target: ' a ' }, ids).action,
    ).toEqual({ type: 'goto-scene', target: 'A' });
    expect(remapTouchAction({ type: 'goto-scene', target: 'b' }, ids)).toEqual({
      action: null,
      changed: true,
      cleared: true,
    });
    const back = { type: 'goto-scene', target: '__previous__' };
    expect(remapTouchAction(back, ids).action).toBe(back);
    const url = { type: 'open-url', target: 'https://x' };
    expect(remapTouchAction(url, ids).action).toBe(url);
    expect(remapTouchAction(null, ids).action).toBeNull();
  });

  it('a source with pages but none marked as start starts the copy on its first page', () => {
    const plan = planTemplateCopy({
      scenes: [
        { id: 'p2', name: 'B', sortOrder: 1, isDefault: false },
        { id: 'p1', name: 'A', sortOrder: 0, isDefault: false },
      ],
      zones: [],
    });
    expect(plan.scenes.map((s) => [s.name, s.isDefault])).toEqual([
      ['A', true],
      ['B', false],
    ]);
  });
});
