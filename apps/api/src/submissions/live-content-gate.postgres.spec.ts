/**
 * The approval gate against a REAL PostgreSQL. Runs only with an explicitly
 * supplied local scratch database:
 * `TEMPLATE_COPY_TEST_DATABASE_URL=postgresql://…@127.0.0.1:…/db`.
 *
 * `live-content-gate.spec.ts` covers every rule on an in-memory double. This
 * file proves the same lookups on the real query engine: a slide in a mixed
 * playlist, a button's target inside a JSON column and inside a board's saved
 * settings, a publish that waits for a video copy, and an ordinary playlist
 * chosen as emergency content. The designs are written by the real save route,
 * so the buttons are stored the way the editor stores them.
 */
import { randomUUID } from 'crypto';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { AppRole, PrismaClient } from '@cms/database';
import { TemplateDocumentSchema } from '@cms/api-types';
import { TemplatesController } from '../templates/templates.controller';
import { PrismaService } from '../prisma/prisma.service';
import { AiService } from '../ai/ai.service';
import { BrandingScraperService } from '../branding/branding-scraper.service';
import { SupabaseStorageService } from '../storage/supabase-storage.service';
import { RedisService } from '../realtime/redis.service';

const url = process.env.TEMPLATE_COPY_TEST_DATABASE_URL;
if (url && !['localhost', '127.0.0.1'].includes(new URL(url).hostname))
  throw new Error('The approval gate tests require an isolated local scratch database.');
const suite = url ? describe : describe.skip;

suite('the approval gate — real Postgres', () => {
  let db: PrismaClient;
  let controller: TemplatesController;
  let tenantId: string;
  let admin: any;
  let editor: any;

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } });
    const module = await Test.createTestingModule({
      controllers: [TemplatesController],
      providers: [
        { provide: PrismaService, useValue: { client: db } },
        { provide: AiService, useValue: {} },
        { provide: BrandingScraperService, useValue: {} },
        { provide: SupabaseStorageService, useValue: {} },
        { provide: JwtService, useValue: { sign: jest.fn(), verifyAsync: jest.fn() } },
        { provide: RedisService, useValue: { sismember: jest.fn().mockResolvedValue(false) } },
      ],
    }).compile();
    controller = module.get(TemplatesController);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    await db.tenant.create({ data: { id: tenantId, name: 'Gate', slug: `gate-${tenantId}` } });
    const person = async (role: AppRole) => {
      const id = randomUUID();
      await db.user.create({ data: { id, tenantId, email: `${id}@example.test`, passwordHash: 'x', role } });
      return { user: { id, tenantId, role } };
    };
    admin = await person(AppRole.SCHOOL_ADMIN);
    editor = await person(AppRole.CONTRIBUTOR);
  });

  const template = (name: string) => db.template.create({ data: { tenantId, name, screenWidth: 1920, screenHeight: 1080 } });

  /** One Save of the editor: a design holding one widget. */
  const design = (widget: Record<string, unknown> = {}) => TemplateDocumentSchema.parse({
    bgColor: '#101820',
    zones: [{ name: 'Title', widgetType: 'TEXT', x: 0, y: 0, width: 50, height: 20, ...widget }],
  });

  /** A playlist of one photo and the given template, as the playlist editor saves it. */
  async function playlistWithSlide(templateId: string, over: Record<string, unknown> = {}) {
    const photo = await db.asset.create({
      data: { tenantId, uploadedByUserId: admin.user.id, fileUrl: 'https://files.example.test/a.jpg', mimeType: 'image/jpeg' },
    });
    return db.playlist.create({
      data: {
        tenantId, name: 'Lobby loop', ...over,
        items: { create: [
          { assetId: photo.id, durationMs: 8000, sequenceOrder: 0 },
          { templateId, durationMs: 15000, sequenceOrder: 1 },
        ] },
      },
    });
  }

  /** Publish it on a screen named "Main Lobby". */
  async function publish(playlistId: string, over: Record<string, unknown> = {}) {
    const screen = await db.screen.create({ data: { tenantId, name: 'Main Lobby', deviceFingerprint: randomUUID() } });
    return db.schedule.create({
      data: { tenantId, playlistId, screenId: screen.id, startTime: new Date(Date.now() - 60_000), isActive: true, ...over },
    });
  }

  const refusedOnMainLobby = { status: 403, response: { code: 'REQUIRES_APPROVAL', reason: 'schedule', target: 'Main Lobby' } };

  it('holds a slide of a scheduled playlist: an Editor is refused on every route, and the design stays as it was', async () => {
    const board = await template('Welcome board');
    await controller.saveDocument(admin, board.id, design());
    await publish((await playlistWithSlide(board.id)).id);
    const before = await db.template.findUniqueOrThrow({ where: { id: board.id }, include: { zones: true, versions: true } });

    const change = design({ name: 'Changed' });
    for (const save of [
      () => controller.update(editor, board.id, { bgColor: '#ff0000' } as any),
      () => controller.replaceZones(editor, board.id, { zones: change.zones } as any),
      () => controller.saveDocument(editor, board.id, change),
      () => controller.restoreVersion(editor, board.id, before.versions[0].id, {}),
    ]) await expect(save()).rejects.toMatchObject(refusedOnMainLobby);

    expect(await db.template.findUniqueOrThrow({ where: { id: board.id }, include: { zones: true, versions: true } })).toEqual(before);
    expect(await db.auditLog.count({ where: { tenantId, action: 'CONTENT_EDIT_BLOCKED_REQUIRES_APPROVAL', userId: editor.user.id } })).toBe(4);

    // The admin is the approver: the same save goes through.
    await controller.saveDocument(admin, board.id, change);
    expect((await db.templateZone.findMany({ where: { templateId: board.id } })).map((z) => z.name)).toEqual(['Changed']);
  });

  it('holds a template that a button on a live one opens, one step or two away', async () => {
    const kiosk = await template('Lobby kiosk');
    const floors = await template('Floor list');
    const map = await template('Floor map');
    // A widget with its own tap action, and an HTML board with a wired button.
    await controller.saveDocument(admin, kiosk.id, design({
      widgetType: 'TOUCH_BUTTON', touchAction: { type: 'goto-template', target: floors.id },
    }));
    await controller.saveDocument(admin, floors.id, design({
      widgetType: 'EXTERNAL_HTML',
      defaultConfig: { url: '/templates/touch-kiosks/wayfinding.html', actionOverrides: { 'btn.map': { type: 'goto-template', target: map.id } } },
    }));
    await expect(controller.saveDocument(editor, map.id, design())).resolves.toBeTruthy(); // nothing is on a screen yet

    await publish((await playlistWithSlide(kiosk.id)).id);
    await expect(controller.saveDocument(editor, floors.id, design())).rejects.toMatchObject(refusedOnMainLobby);
    await expect(controller.saveDocument(editor, map.id, design())).rejects.toMatchObject(refusedOnMainLobby);
  });

  it('does not hold a template whose id only appears in a live one\'s text', async () => {
    const original = await template('Original');
    const live = await template('On screen');
    await controller.saveDocument(admin, live.id, design({
      widgetType: 'LOGO',
      defaultConfig: { url: `https://files.example.test/branding/templates/${original.id}/logo.png` },
    }));
    await publish((await playlistWithSlide(live.id)).id);
    await expect(controller.saveDocument(editor, original.id, design())).resolves.toBeTruthy();
  });

  it('holds the template of a publish that waits for a video copy, and lets go when the copy failed', async () => {
    const board = await template('Waiting');
    const waiting = await publish((await playlistWithSlide(board.id)).id, { isActive: false, pendingMedia: true });
    await expect(controller.saveDocument(editor, board.id, design())).rejects.toMatchObject(refusedOnMainLobby);
    await db.schedule.update({ where: { id: waiting.id }, data: { pendingMediaError: 'The copy could not be made' } });
    await expect(controller.saveDocument(editor, board.id, design())).resolves.toBeTruthy();
  });

  it('holds a slide of an ordinary playlist chosen as emergency content, scheduled or not', async () => {
    const board = await template('Lockdown board');
    const playlist = await playlistWithSlide(board.id);
    await expect(controller.saveDocument(editor, board.id, design())).resolves.toBeTruthy();
    await db.tenant.update({ where: { id: tenantId }, data: { panicLockdownPlaylistId: playlist.id } });
    await expect(controller.saveDocument(editor, board.id, design())).rejects.toMatchObject({
      status: 403, response: { code: 'REQUIRES_APPROVAL', reason: 'emergency' },
    });
  });
});
