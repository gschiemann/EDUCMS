/**
 * DELETE /templates/:id/scenes/:sceneId — what happens to the page's widgets
 * and to the buttons that opened it (2026-12-02).
 *
 * A walkthrough of "build a touch template from scratch" deleted a page with
 * five widgets on it: all five moved onto the Home page, and the Home button
 * that opened the deleted page kept a `goto-scene` to an id that no longer
 * existed — on a screen that tap draws only the shared widgets, i.e. nothing.
 *
 *   - `?zones=delete` removes the page's own zones. Without it the old
 *     behaviour (move them to the default page) is kept for an older client.
 *   - In BOTH modes a `goto-scene` that pointed at the page is cleared.
 */
import { Test, TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { TemplatesController } from './templates.controller';
import { PrismaService } from '../prisma/prisma.service';
import { AiService } from '../ai/ai.service';
import { BrandingScraperService } from '../branding/branding-scraper.service';
import { SupabaseStorageService } from '../storage/supabase-storage.service';
import { RedisService } from '../realtime/redis.service';
import { AppRole, Prisma } from '@cms/database';

describe('scene delete — widgets and links', () => {
  let controller: TemplatesController;
  let client: any;
  const req = { user: { id: 'u1', tenantId: 't1', role: AppRole.SCHOOL_ADMIN } };
  // `defaultConfig` as it is stored: a JSON string.
  const linkWidgets = [
    { id: 'z-menu', defaultConfig: JSON.stringify({ gap: 8, buttons: [
      { label: 'Lunch', goToPage: 'lunch', bgColor: '#111111' },
      { label: 'Staff', goToPage: 'staff' },
      { label: 'Old lunch', action: { type: 'goto-scene', target: 'lunch' } },
      { label: 'Site', action: { type: 'url', target: 'https://example.com' }, goToPage: 'staff' },
    ] }) },
    { id: 'z-old-button', defaultConfig: JSON.stringify({ label: 'Lunch', action: { type: 'goto-scene', target: 'lunch' } }) },
    { id: 'z-other-menu', defaultConfig: JSON.stringify({ buttons: [{ label: 'Staff', goToPage: 'staff' }] }) },
    { id: 'z-broken', defaultConfig: '{not json' },
    { id: 'z-empty', defaultConfig: null },
    // On the doomed page itself: deleted with the page in delete mode, cleared when it moves.
    { id: 'z-menu-on-lunch', defaultConfig: JSON.stringify({ buttons: [{ label: 'Again', goToPage: 'lunch' }] }) },
  ];

  beforeEach(async () => {
    client = {
      // 2026-12-12 — the delete also reads and advances the template revision
      // (one design revision, like a Save).
      template: {
        findFirst: jest.fn().mockResolvedValue({ id: 'tpl1', tenantId: 't1', isSystem: false, updatedAt: new Date('2026-12-12T10:00:00.000Z') }),
        update: jest.fn().mockImplementation(({ data }: any) => Promise.resolve({ updatedAt: data.updatedAt })),
      },
      templateScene: {
        findFirst: jest.fn().mockImplementation(({ where }: any) =>
          Promise.resolve(where.isDefault
            ? { id: 'home', templateId: 'tpl1', name: 'Home', isDefault: true }
            : where.id === 'lunch' ? { id: 'lunch', templateId: 'tpl1', name: 'Lunch', isDefault: false }
            : where.id === 'home' ? { id: 'home', templateId: 'tpl1', name: 'Home', isDefault: true }
            : null)),
        delete: jest.fn().mockResolvedValue({}),
      },
      templateZone: {
        // The zones ON the page; the Button / Button list zones (links kept in
        // their config); every zone with a tap action.
        findMany: jest.fn().mockImplementation(({ where }: any) =>
          Promise.resolve(where.sceneId === 'lunch'
            ? [{ id: 'z-pizza' }, { id: 'z-back' }, { id: 'z-menu-on-lunch' }]
            : where.widgetType ? linkWidgets
            : [
                { id: 'z-go-lunch', touchAction: { type: 'goto-scene', target: 'lunch' } },
                { id: 'z-go-staff', touchAction: { type: 'goto-scene', target: 'staff' } },
                { id: 'z-web', touchAction: { type: 'open-url', target: 'https://example.com' } },
                // On the doomed page itself, pointing home: deleted with the page, not "cleared".
                { id: 'z-back', touchAction: { type: 'goto-scene', target: 'home' } },
              ])),
        deleteMany: jest.fn().mockImplementation(({ where }: any) => Promise.resolve({ count: where.id.in.length })),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
      $transaction: jest.fn().mockImplementation((fn: any) => fn(client)),
    };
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
    controller = module.get(TemplatesController);
  });

  it('zones=delete removes the page\'s widgets and never moves them to the default page', async () => {
    await controller.deleteScene(req, 'tpl1', 'lunch', 'delete', '3');

    expect(client.templateZone.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['z-pizza', 'z-back', 'z-menu-on-lunch'] }, templateId: 'tpl1', sceneId: 'lunch' } });
    expect(client.templateScene.delete).toHaveBeenCalledWith({ where: { id: 'lunch' } });
    const moved = client.templateZone.updateMany.mock.calls.filter((c: any) => 'sceneId' in c[0].data);
    expect(moved).toEqual([]);
    // Zones go before the page: the FK is ON DELETE SET NULL.
    expect(client.templateZone.deleteMany.mock.invocationCallOrder[0]).toBeLessThan(client.templateScene.delete.mock.invocationCallOrder[0]);
  });

  it('advances the template revision first, guarded on the one the editor holds, and returns the new one', async () => {
    const res: any = await controller.deleteScene(req, 'tpl1', 'lunch', 'delete', '3', '2026-12-12T10:00:00.000Z');

    expect(client.template.update).toHaveBeenCalledTimes(1);
    const [{ where, data }] = client.template.update.mock.calls[0];
    expect(where).toEqual({ id: 'tpl1', tenantId: 't1', updatedAt: new Date('2026-12-12T10:00:00.000Z') });
    expect(data.updatedAt.getTime()).toBeGreaterThan(new Date('2026-12-12T10:00:00.000Z').getTime());
    expect(client.template.update.mock.invocationCallOrder[0]).toBeLessThan(client.templateZone.deleteMany.mock.invocationCallOrder[0]);
    expect(res).toEqual({ ok: true, updatedAt: data.updatedAt.toISOString() });
  });

  it('an editor holding an older revision is refused before anything is written', async () => {
    await expect(controller.deleteScene(req, 'tpl1', 'lunch', 'delete', '3', '2026-12-12T09:00:00.000Z')).rejects.toMatchObject({
      status: 409,
      response: { code: 'TEMPLATE_STALE', serverUpdatedAt: '2026-12-12T10:00:00.000Z' },
    });
    expect(client.$transaction).not.toHaveBeenCalled();
    expect(client.templateScene.delete).not.toHaveBeenCalled();
  });

  it('clears exactly the buttons that opened the deleted page', async () => {
    await controller.deleteScene(req, 'tpl1', 'lunch', 'delete', '3');

    const cleared = client.templateZone.updateMany.mock.calls.filter((c: any) => 'touchAction' in c[0].data);
    expect(cleared).toHaveLength(1);
    expect(cleared[0][0]).toEqual({ where: { id: { in: ['z-go-lunch'] }, templateId: 'tpl1' }, data: { touchAction: Prisma.DbNull } });
  });

  it('without the flag the widgets still move to the default page (older client), and the dead link is still cleared', async () => {
    await controller.deleteScene(req, 'tpl1', 'lunch');

    expect(client.templateZone.deleteMany).not.toHaveBeenCalled();
    expect(client.templateZone.updateMany).toHaveBeenCalledWith({ where: { id: { in: ['z-pizza', 'z-back', 'z-menu-on-lunch'] } }, data: { sceneId: 'home' } });
    const cleared = client.templateZone.updateMany.mock.calls.filter((c: any) => 'touchAction' in c[0].data);
    expect(cleared.map((c: any) => c[0].where.id.in)).toEqual([['z-go-lunch']]);
  });

  // 2026-12-03 — a Button list row ("Opens page"), an older row's action and an
  // older Button's own action are page links too; they were left pointing at
  // the deleted page and the screen followed them onto nothing.
  const configWrites = () => client.templateZone.updateMany.mock.calls
    .filter((c: any) => 'defaultConfig' in c[0].data)
    .map((c: any) => ({ where: c[0].where, config: JSON.parse(c[0].data.defaultConfig) }));

  it('zones=delete clears the Button list rows and the older Button that opened the page, and nothing else', async () => {
    await controller.deleteScene(req, 'tpl1', 'lunch', 'delete', '3');

    expect(configWrites()).toEqual([
      { where: { id: 'z-menu', templateId: 'tpl1' }, config: { gap: 8, buttons: [
        { label: 'Lunch', bgColor: '#111111' },
        { label: 'Staff', goToPage: 'staff' },
        { label: 'Old lunch' },
        { label: 'Site', action: { type: 'url', target: 'https://example.com' }, goToPage: 'staff' },
      ] } },
      { where: { id: 'z-old-button', templateId: 'tpl1' }, config: { label: 'Lunch' } },
    ]);
    const row = client.auditLog.create.mock.calls[0]?.[0]?.data;
    expect(JSON.parse(row.details)).toMatchObject({ linksCleared: 1, rowLinksCleared: 3 });
  });

  it('without the flag the rows are cleared too, including on the widgets that moved to the default page', async () => {
    await controller.deleteScene(req, 'tpl1', 'lunch');

    expect(configWrites().map((w: any) => w.where.id)).toEqual(['z-menu', 'z-old-button', 'z-menu-on-lunch']);
    expect(configWrites()[2].config).toEqual({ buttons: [{ label: 'Again' }] });
  });

  // 2026-12-11 — Directory search entries and Floor map pins (TOUCH_POINT
  // variants) keep a page link too; their zones are read for the clean-up.
  it('reads the Directory search and Floor map zones (TOUCH_POINT) for links as well', async () => {
    await controller.deleteScene(req, 'tpl1', 'lunch', 'delete', '3');
    const read = client.templateZone.findMany.mock.calls.map((c: any) => c[0].where).find((w: any) => w.widgetType);
    expect(read).toEqual({ templateId: 'tpl1', widgetType: { in: ['TOUCH_MENU', 'TOUCH_BUTTON', 'TOUCH_POINT'] } });
  });

  it('still refuses to delete the default page, in either mode', async () => {
    await expect(controller.deleteScene(req, 'tpl1', 'home', 'delete', '0')).rejects.toMatchObject({
      response: { code: 'TEMPLATE_SCENE_CANNOT_DELETE_DEFAULT' },
    });
    expect(client.templateScene.delete).not.toHaveBeenCalled();
    expect(client.templateZone.deleteMany).not.toHaveBeenCalled();
  });

  it('writes the audit row with what was deleted and cleared', async () => {
    await controller.deleteScene(req, 'tpl1', 'lunch', 'delete', '3');
    const row = client.auditLog.create.mock.calls[0]?.[0]?.data;
    expect(JSON.stringify(row)).toContain('scene-delete');
    expect(JSON.stringify(row)).toContain('zonesDeleted');
  });
  // 2026-12-12 (owner-reported bug) — the builder's dialog counted its own
  // copy of the page (an unsaved "move to Shared" made a saved widget look
  // gone), the delete acted on the stored rows: "this page is empty" deleted
  // a saved widget. The confirmed count must be the stored count.
  describe('the count the operator confirmed', () => {
    it('refuses, and writes nothing, when the stored page holds more widgets than the dialog said', async () => {
      await expect(controller.deleteScene(req, 'tpl1', 'lunch', 'delete', '0')).rejects.toMatchObject({
        status: 409,
        response: { code: 'TEMPLATE_SCENE_DELETE_COUNT_MISMATCH', storedZoneCount: 3, expectedZoneCount: 0 },
      });
      expect(client.$transaction).not.toHaveBeenCalled();
      expect(client.templateScene.delete).not.toHaveBeenCalled();
      expect(client.auditLog.create).not.toHaveBeenCalled();
    });

    it('refuses when the dialog said more than the page holds', async () => {
      await expect(controller.deleteScene(req, 'tpl1', 'lunch', 'delete', '4')).rejects.toMatchObject({ status: 409 });
      expect(client.templateZone.deleteMany).not.toHaveBeenCalled();
    });

    it('an older client that states no count cannot delete a page that holds widgets', async () => {
      await expect(controller.deleteScene(req, 'tpl1', 'lunch', 'delete')).rejects.toMatchObject({
        response: { code: 'TEMPLATE_SCENE_DELETE_COUNT_MISMATCH', expectedZoneCount: null },
      });
      expect(client.templateScene.delete).not.toHaveBeenCalled();
    });

    it('rolls back when a save changed the page between the check and the delete', async () => {
      client.templateZone.deleteMany.mockResolvedValueOnce({ count: 2 });
      await expect(controller.deleteScene(req, 'tpl1', 'lunch', 'delete', '3')).rejects.toMatchObject({ status: 409 });
      // The page delete never ran: the throw inside the transaction rolls it back.
      expect(client.templateScene.delete).not.toHaveBeenCalled();
    });

    it('moving the widgets to the default page (no delete) needs no count: nothing is lost', async () => {
      await controller.deleteScene(req, 'tpl1', 'lunch');
      expect(client.templateScene.delete).toHaveBeenCalled();
    });
  });
});
