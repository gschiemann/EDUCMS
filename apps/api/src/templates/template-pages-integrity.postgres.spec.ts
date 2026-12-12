/**
 * A template's pages against a REAL PostgreSQL (owner-reported bugs,
 * 2026-12-12). Runs only against an explicitly supplied local scratch
 * database: `TEMPLATE_COPY_TEST_DATABASE_URL=postgresql://…@127.0.0.1:…/db`.
 *
 *  1. Deleting a page the dialog called empty destroyed a saved widget: the
 *     dialog counted the editor's unsaved page assignments, the delete acted
 *     on the stored ones.
 *  2. Export then import dropped Touch, the idle timeout and a button's own
 *     "Go to page" (its target was the OLD page id).
 *  3. Restoring a version after a page was deleted put the page's widgets on
 *     Home and revived links to the deleted page id.
 */
import { randomUUID } from 'crypto';
import { Test, TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { PrismaClient } from '@cms/database';
import { TemplatesController } from './templates.controller';
import { PrismaService } from '../prisma/prisma.service';
import { AiService } from '../ai/ai.service';
import { BrandingScraperService } from '../branding/branding-scraper.service';
import { SupabaseStorageService } from '../storage/supabase-storage.service';
import { RedisService } from '../realtime/redis.service';

const url = process.env.TEMPLATE_COPY_TEST_DATABASE_URL;
if (url && !['localhost', '127.0.0.1'].includes(new URL(url).hostname))
  throw new Error(
    'Template page tests require an isolated local scratch database.',
  );
const suite = url ? describe : describe.skip;

suite('template pages — real Postgres', () => {
  let db: PrismaClient;
  let controller: TemplatesController;
  let tenantId: string;
  let req: any;

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } });
    const module: TestingModule = await Test.createTestingModule({
      controllers: [TemplatesController],
      providers: [
        { provide: PrismaService, useValue: { client: db } },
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
    controller = module.get(TemplatesController);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  /** A two-page kiosk: Home (start) and Events, Concert on Events at the
   *  Home button's coordinates, a direct button and a Button list row to
   *  Events, a locked logo shared on every page. */
  async function kiosk() {
    tenantId = randomUUID();
    const userId = randomUUID();
    await db.tenant.create({
      data: { id: tenantId, name: 'Pages', slug: `pages-${tenantId}` },
    });
    await db.user.create({
      data: {
        id: userId,
        tenantId,
        email: `${userId}@example.test`,
        passwordHash: 'x',
        role: 'SCHOOL_ADMIN',
      },
    });
    req = { user: { id: userId, tenantId, role: 'SCHOOL_ADMIN' } };
    const tpl = await db.template.create({
      data: {
        tenantId,
        name: 'Kiosk',
        screenWidth: 1920,
        screenHeight: 1080,
        bgColor: '#000000',
        isTouchEnabled: true,
        idleResetMs: 45000,
      },
    });
    const home = await db.templateScene.create({
      data: { templateId: tpl.id, name: 'Home', sortOrder: 0, isDefault: true },
    });
    const events = await db.templateScene.create({
      data: { templateId: tpl.id, name: 'Events', sortOrder: 1 },
    });
    await db.templateZone.createMany({
      data: [
        {
          templateId: tpl.id,
          name: 'Logo',
          widgetType: 'LOGO',
          x: 0,
          y: 0,
          width: 10,
          height: 10,
          sortOrder: 0,
          locked: true,
        },
        {
          templateId: tpl.id,
          name: 'Go to events',
          widgetType: 'TOUCH_BUTTON',
          x: 40,
          y: 40,
          width: 20,
          height: 10,
          sortOrder: 1,
          sceneId: home.id,
          defaultConfig: JSON.stringify({ label: 'Events' }),
          touchAction: { type: 'goto-scene', target: events.id },
        },
        {
          templateId: tpl.id,
          name: 'Menu',
          widgetType: 'TOUCH_MENU',
          x: 0,
          y: 60,
          width: 30,
          height: 30,
          sortOrder: 2,
          sceneId: home.id,
          defaultConfig: JSON.stringify({
            buttons: [
              { label: 'Events', goToPage: events.id },
              { label: 'Back', goToPage: '__previous__' },
            ],
          }),
        },
        {
          templateId: tpl.id,
          name: 'Concert',
          widgetType: 'TEXT',
          x: 40,
          y: 40,
          width: 20,
          height: 10,
          sortOrder: 3,
          sceneId: events.id,
          defaultConfig: JSON.stringify({ text: 'Concert' }),
        },
      ],
    });
    return { tpl, home, events };
  }

  const zonesOf = (templateId: string) =>
    db.templateZone.findMany({
      where: { templateId },
      orderBy: { sortOrder: 'asc' },
    });
  const byName = async (templateId: string, name: string) =>
    (await zonesOf(templateId)).find((z) => z.name === name);
  const cfg = (z: { defaultConfig: string | null } | undefined) =>
    JSON.parse(z?.defaultConfig || '{}');

  /** What the builder sends on Save: the stored rows, config parsed. */
  async function save(templateId: string) {
    const zones = (await zonesOf(templateId)).map((z) => ({
      name: z.name,
      widgetType: z.widgetType,
      x: z.x,
      y: z.y,
      width: z.width,
      height: z.height,
      zIndex: z.zIndex,
      sortOrder: z.sortOrder,
      defaultConfig: cfg(z),
      touchAction: z.touchAction ?? null,
      sceneId: z.sceneId,
      locked: z.locked,
    }));
    await controller.replaceZones(req, templateId, { zones } as any);
  }

  describe('1 · deleting a page the dialog called empty', () => {
    it('refuses when the stored page still holds a widget the operator was told is not there', async () => {
      const { tpl, events } = await kiosk();
      // The editor moved Concert to "Shared" without saving, so its dialog
      // counted 0 widgets on Events; that is what the operator confirmed.
      await expect(
        controller.deleteScene(req, tpl.id, events.id, 'delete', '0'),
      ).rejects.toMatchObject({
        status: 409,
        response: {
          code: 'TEMPLATE_SCENE_DELETE_COUNT_MISMATCH',
          storedZoneCount: 1,
          expectedZoneCount: 0,
        },
      });
      expect(await byName(tpl.id, 'Concert')).toMatchObject({
        sceneId: events.id,
      });
      expect(await db.templateScene.count({ where: { id: events.id } })).toBe(
        1,
      );
    });

    it('a failed move-save followed by discard and reopen still finds the widget (nothing was deleted)', async () => {
      const { tpl, events } = await kiosk();
      // The move-save is refused (another session saved first) …
      await expect(
        controller.replaceZones(req, tpl.id, {
          zones: [],
          expectedUpdatedAt: '2000-01-01T00:00:00.000Z',
        } as any),
      ).rejects.toMatchObject({ status: 409 });
      // … the operator deletes the page anyway, the count from the unsaved move …
      await expect(
        controller.deleteScene(req, tpl.id, events.id, 'delete', '0'),
      ).rejects.toMatchObject({ status: 409 });
      // … then discards and reopens: Concert and Events are both still there.
      const reopened: any = await controller.get(req, tpl.id);
      expect(reopened.zones.map((z: any) => z.name)).toContain('Concert');
      expect(reopened.scenes.map((s: any) => s.name)).toEqual([
        'Home',
        'Events',
      ]);
    });

    it('an older client that states no count cannot delete a page that holds widgets', async () => {
      const { tpl, events } = await kiosk();
      await expect(
        controller.deleteScene(req, tpl.id, events.id, 'delete'),
      ).rejects.toMatchObject({ status: 409 });
      expect(await byName(tpl.id, 'Concert')).toBeTruthy();
    });

    it('deletes exactly the confirmed count, clears the links, and writes the audit row', async () => {
      const { tpl, events } = await kiosk();
      await controller.deleteScene(req, tpl.id, events.id, 'delete', '1');
      expect(await byName(tpl.id, 'Concert')).toBeUndefined();
      expect((await byName(tpl.id, 'Go to events'))?.touchAction).toBeNull();
      expect(cfg(await byName(tpl.id, 'Menu')).buttons).toEqual([
        { label: 'Events' },
        { label: 'Back', goToPage: '__previous__' },
      ]);
      const audit = await db.auditLog.findFirst({
        where: { tenantId, targetId: tpl.id },
        orderBy: { createdAt: 'desc' },
      });
      expect(JSON.parse(audit!.details as string)).toMatchObject({
        via: 'scene-delete',
        zonesDeleted: 1,
      });
    });

    it('a page that really is empty deletes with a count of 0', async () => {
      const { tpl } = await kiosk();
      const empty = await db.templateScene.create({
        data: { templateId: tpl.id, name: 'Empty', sortOrder: 2 },
      });
      await controller.deleteScene(req, tpl.id, empty.id, 'delete', '0');
      expect(await db.templateScene.count({ where: { id: empty.id } })).toBe(0);
    });
  });

  describe('2 · export then import', () => {
    it('keeps Touch, the idle timeout, every page link, shared content, locks and pages', async () => {
      const { tpl } = await kiosk();
      const file = await controller.exportTemplate(req, tpl.id);
      const imported: any = await controller.importTemplate(
        req,
        JSON.parse(JSON.stringify(file)),
      );

      const row = await db.template.findUniqueOrThrow({
        where: { id: imported.id },
        include: { scenes: { orderBy: { sortOrder: 'asc' } } },
      });
      expect(row.tenantId).toBe(tenantId);
      expect(row.isTouchEnabled).toBe(true);
      expect(row.idleResetMs).toBe(45000);
      expect(row.scenes.map((s) => [s.name, s.isDefault])).toEqual([
        ['Home', true],
        ['Events', false],
      ]);
      const [home, events] = row.scenes;
      // New ids, nothing pointing at the source board.
      expect([home.id, events.id]).not.toContain(
        (await db.templateScene.findFirst({
          where: { templateId: tpl.id, name: 'Events' },
        }))!.id,
      );

      expect(await byName(imported.id, 'Go to events')).toMatchObject({
        sceneId: home.id,
        touchAction: { type: 'goto-scene', target: events.id },
      });
      expect(cfg(await byName(imported.id, 'Menu')).buttons).toEqual([
        { label: 'Events', goToPage: events.id },
        { label: 'Back', goToPage: '__previous__' },
      ]);
      expect(await byName(imported.id, 'Concert')).toMatchObject({
        sceneId: events.id,
        x: 40,
        y: 40,
      });
      expect(await byName(imported.id, 'Logo')).toMatchObject({
        sceneId: null,
        locked: true,
      });
      expect(imported.importReport).toMatchObject({
        pages: 2,
        zones: 4,
        pageLinksRestored: 2,
        unresolvedLinks: [],
      });
    });

    it('an older export (direct target is the old page id) still imports, and the unresolved link is reported, not silently dropped', async () => {
      const { tpl, events } = await kiosk();
      const file: any = JSON.parse(
        JSON.stringify(await controller.exportTemplate(req, tpl.id)),
      );
      // The file as master wrote it: the button's own tap carries the page id.
      file.template.zones.find(
        (z: any) => z.name === 'Go to events',
      ).touchAction = { type: 'goto-scene', target: events.id };
      const imported: any = await controller.importTemplate(req, file);
      expect(
        (await byName(imported.id, 'Go to events'))?.touchAction,
      ).toBeNull();
      expect(imported.importReport.unresolvedLinks).toEqual([
        { widget: 'Go to events', count: 1 },
      ]);
      const audit = await db.auditLog.findFirst({
        where: { tenantId, action: 'TEMPLATE_IMPORTED' },
      });
      expect(JSON.parse(audit!.details as string)).toMatchObject({
        pageLinksUnresolved: 1,
      });
    });
  });

  describe('3 · restoring a version after its page was deleted', () => {
    it('brings the page back with its widget and its links, not onto Home', async () => {
      const { tpl, home, events } = await kiosk();
      await save(tpl.id); // version 1: Events with Concert, links to Events
      const [v1] = await controller.listVersions(req, tpl.id);
      await controller.deleteScene(req, tpl.id, events.id, 'delete', '1');

      const restored: any = await controller.restoreVersion(
        req,
        tpl.id,
        v1.id,
        {},
      );
      const scenes = await db.templateScene.findMany({
        where: { templateId: tpl.id },
        orderBy: { sortOrder: 'asc' },
      });
      expect(scenes.map((s) => [s.name, s.isDefault])).toEqual([
        ['Home', true],
        ['Events', false],
      ]);
      const back = scenes[1];
      expect(scenes[0].id).toBe(home.id);
      expect(await byName(tpl.id, 'Concert')).toMatchObject({
        sceneId: back.id,
      });
      expect(await byName(tpl.id, 'Go to events')).toMatchObject({
        sceneId: home.id,
        touchAction: { type: 'goto-scene', target: back.id },
      });
      expect(cfg(await byName(tpl.id, 'Menu')).buttons[0]).toEqual({
        label: 'Events',
        goToPage: back.id,
      });
      expect(restored.scenes.map((s: any) => s.id)).toEqual(
        scenes.map((s) => s.id),
      );
      // Nothing points at a page this template does not have.
      const ids = new Set(scenes.map((s) => s.id));
      for (const z of await zonesOf(tpl.id))
        if (z.sceneId) expect(ids.has(z.sceneId)).toBe(true);
    });

    it('puts back names, order and start page even when names were swapped since, and removes a page added after the version', async () => {
      const { tpl, home, events } = await kiosk();
      await save(tpl.id);
      const [v1] = await controller.listVersions(req, tpl.id);
      // Swap the two names, move the start page, add a page.
      await db.templateScene.update({
        where: { id: events.id },
        data: { name: 'Tmp' },
      });
      await db.templateScene.update({
        where: { id: home.id },
        data: { name: 'Events', sortOrder: 5, isDefault: false },
      });
      await db.templateScene.update({
        where: { id: events.id },
        data: { name: 'Home', isDefault: true },
      });
      const later = await db.templateScene.create({
        data: { templateId: tpl.id, name: 'Later', sortOrder: 9 },
      });

      await controller.restoreVersion(req, tpl.id, v1.id, {});
      const scenes = await db.templateScene.findMany({
        where: { templateId: tpl.id },
        orderBy: { sortOrder: 'asc' },
      });
      expect(scenes.map((s) => [s.id, s.name, s.isDefault])).toEqual([
        [home.id, 'Home', true],
        [events.id, 'Events', false],
      ]);
      expect(await db.templateScene.count({ where: { id: later.id } })).toBe(0);
      expect(await byName(tpl.id, 'Concert')).toMatchObject({
        sceneId: events.id,
      });
      const audit = await db.auditLog.findFirst({
        where: { tenantId, targetId: tpl.id },
        orderBy: { createdAt: 'desc' },
      });
      expect(JSON.parse(audit!.details as string)).toMatchObject({
        via: 'version-restore',
        pagesRestored: true,
        pagesRemoved: 1,
        pagesRecreated: 0,
      });
    });

    it('a version taken before pages were recorded: shows the impact and leaves the original alone; the recovery copy keeps the pages apart', async () => {
      const { tpl, home, events } = await kiosk();
      await save(tpl.id);
      const [v1] = await controller.listVersions(req, tpl.id);
      // The snapshot as an older server wrote it: no pages.
      const ver = await db.templateVersion.findUniqueOrThrow({
        where: { id: v1.id },
      });
      const { pages: _pages, ...oldMeta } = ver.meta as any;
      await db.templateVersion.update({
        where: { id: v1.id },
        data: { meta: oldMeta },
      });
      await controller.deleteScene(req, tpl.id, events.id, 'delete', '1');
      const before = (await zonesOf(tpl.id)).map((z) => [z.name, z.sceneId]);

      await expect(
        controller.restoreVersion(req, tpl.id, v1.id, {}),
      ).rejects.toMatchObject({
        status: 409,
        response: {
          code: 'TEMPLATE_VERSION_PAGES_MISSING',
          impact: {
            missingPages: 1,
            widgetsOnMissingPages: 1,
            linksToMissingPages: 2,
          },
        },
      });
      expect((await zonesOf(tpl.id)).map((z) => [z.name, z.sceneId])).toEqual(
        before,
      );

      const copy: any = await controller.restoreVersionAsCopy(
        req,
        tpl.id,
        v1.id,
      );
      expect(copy.id).not.toBe(tpl.id);
      const pages = await db.templateScene.findMany({
        where: { templateId: copy.id },
        orderBy: { sortOrder: 'asc' },
      });
      expect(pages).toHaveLength(2);
      const [cHome, recovered] = pages;
      expect(cHome).toMatchObject({ name: 'Home', isDefault: true });
      expect(await byName(copy.id, 'Concert')).toMatchObject({
        sceneId: recovered.id,
      });
      expect(await byName(copy.id, 'Go to events')).toMatchObject({
        sceneId: cHome.id,
        touchAction: { type: 'goto-scene', target: recovered.id },
      });
      expect(cfg(await byName(copy.id, 'Menu')).buttons[0]).toEqual({
        label: 'Events',
        goToPage: recovered.id,
      });
      expect(await byName(copy.id, 'Logo')).toMatchObject({
        sceneId: null,
        locked: true,
      });
      void home;
    });
  });
});
