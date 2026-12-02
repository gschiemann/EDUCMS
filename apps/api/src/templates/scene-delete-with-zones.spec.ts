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

  beforeEach(async () => {
    client = {
      template: { findFirst: jest.fn().mockResolvedValue({ id: 'tpl1', tenantId: 't1', isSystem: false }) },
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
        // First call: the zones ON the page. Second: every zone with a tap action.
        findMany: jest.fn().mockImplementation(({ where }: any) =>
          Promise.resolve(where.sceneId === 'lunch'
            ? [{ id: 'z-pizza' }, { id: 'z-back' }]
            : [
                { id: 'z-go-lunch', touchAction: { type: 'goto-scene', target: 'lunch' } },
                { id: 'z-go-staff', touchAction: { type: 'goto-scene', target: 'staff' } },
                { id: 'z-web', touchAction: { type: 'open-url', target: 'https://example.com' } },
                // On the doomed page itself, pointing home: deleted with the page, not "cleared".
                { id: 'z-back', touchAction: { type: 'goto-scene', target: 'home' } },
              ])),
        deleteMany: jest.fn().mockResolvedValue({ count: 2 }),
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
    await controller.deleteScene(req, 'tpl1', 'lunch', 'delete');

    expect(client.templateZone.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['z-pizza', 'z-back'] }, templateId: 'tpl1' } });
    expect(client.templateScene.delete).toHaveBeenCalledWith({ where: { id: 'lunch' } });
    const moved = client.templateZone.updateMany.mock.calls.filter((c: any) => 'sceneId' in c[0].data);
    expect(moved).toEqual([]);
    // Zones go before the page: the FK is ON DELETE SET NULL.
    expect(client.templateZone.deleteMany.mock.invocationCallOrder[0]).toBeLessThan(client.templateScene.delete.mock.invocationCallOrder[0]);
  });

  it('clears exactly the buttons that opened the deleted page', async () => {
    await controller.deleteScene(req, 'tpl1', 'lunch', 'delete');

    const cleared = client.templateZone.updateMany.mock.calls.filter((c: any) => 'touchAction' in c[0].data);
    expect(cleared).toHaveLength(1);
    expect(cleared[0][0]).toEqual({ where: { id: { in: ['z-go-lunch'] }, templateId: 'tpl1' }, data: { touchAction: Prisma.DbNull } });
  });

  it('without the flag the widgets still move to the default page (older client), and the dead link is still cleared', async () => {
    await controller.deleteScene(req, 'tpl1', 'lunch');

    expect(client.templateZone.deleteMany).not.toHaveBeenCalled();
    expect(client.templateZone.updateMany).toHaveBeenCalledWith({ where: { id: { in: ['z-pizza', 'z-back'] } }, data: { sceneId: 'home' } });
    const cleared = client.templateZone.updateMany.mock.calls.filter((c: any) => 'touchAction' in c[0].data);
    expect(cleared.map((c: any) => c[0].where.id.in)).toEqual([['z-go-lunch']]);
  });

  it('still refuses to delete the default page, in either mode', async () => {
    await expect(controller.deleteScene(req, 'tpl1', 'home', 'delete')).rejects.toMatchObject({
      response: { code: 'TEMPLATE_SCENE_CANNOT_DELETE_DEFAULT' },
    });
    expect(client.templateScene.delete).not.toHaveBeenCalled();
    expect(client.templateZone.deleteMany).not.toHaveBeenCalled();
  });

  it('writes the audit row with what was deleted and cleared', async () => {
    await controller.deleteScene(req, 'tpl1', 'lunch', 'delete');
    const row = client.auditLog.create.mock.calls[0]?.[0]?.data;
    expect(JSON.stringify(row)).toContain('scene-delete');
    expect(JSON.stringify(row)).toContain('zonesDeleted');
  });
});
