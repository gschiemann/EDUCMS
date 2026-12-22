import { Test, TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { TemplatesController } from './templates.controller';
import { PrismaService } from '../prisma/prisma.service';
import { AiService } from '../ai/ai.service';
import { BrandingScraperService } from '../branding/branding-scraper.service';
import { SupabaseStorageService } from '../storage/supabase-storage.service';
import { RedisService } from '../realtime/redis.service';
import { AppRole } from '@cms/database';
import { idempotentTemplateId } from './copy-idempotency';
import { liveHoldsVersion } from './version-snapshot';

/**
 * 2026-12-19 — the siblings of the 2026-12-15 defect found in review
 * (docs/handoffs/2026-12-15-copy-confirmation-lost.md): a restore whose
 * answer is lost.
 *
 *  - Restore a version in place: the builder no longer resends it blind. It
 *    asks the API whether the template now holds that version
 *    (`GET :id/versions/:versionId/held`), and judges by the revision and that
 *    answer (apps/web/src/lib/guarded-write.ts).
 *  - Restore a version as a separate copy: it now takes the same idempotency
 *    key as "Duplicate" (copy-idempotency.ts), so a resend after a lost answer
 *    returns the copy already made instead of making a second one. No new
 *    column: the copy's id is derived from the key.
 *
 * Mock-Prisma style follows restore-orientation.spec.ts.
 */

const req = { user: { id: 'u1', tenantId: 't1', role: AppRole.SCHOOL_ADMIN } };
const KEY = '3f0c2a52-8a0d-4a7e-9d59-0d7a3c1f6b11';
const REVISION = new Date('2026-12-19T10:00:00.000Z');

const HOME = { id: 'home', name: 'Home', sortOrder: 0, isDefault: true };
const MENU = { id: 'menu', name: 'Menu', sortOrder: 1, isDefault: false };

/** A zone row as the database (and a version snapshot) holds it. */
function zoneRow(over: Record<string, unknown> = {}) {
  return {
    id: 'z1',
    templateId: 'tpl1',
    name: 'Title',
    widgetType: 'TEXT',
    x: 0,
    y: 0,
    width: 50,
    height: 20,
    zIndex: 0,
    sortOrder: 0,
    defaultConfig: JSON.stringify({ text: 'Earlier' }),
    touchAction: null,
    sceneId: 'home',
    locked: false,
    ...over,
  };
}

function versionMeta(over: Record<string, unknown> = {}) {
  return {
    name: 'Lobby',
    description: 'd',
    screenWidth: 1920,
    screenHeight: 1080,
    bgColor: '#000000',
    bgGradient: null,
    bgImage: null,
    isTouchEnabled: true,
    idleResetMs: 60000,
    pages: [HOME, MENU],
    ...over,
  };
}

function liveTemplate(over: Record<string, unknown> = {}) {
  return {
    id: 'tpl1',
    tenantId: 't1',
    isSystem: false,
    updatedAt: REVISION,
    name: 'Lobby',
    description: 'd',
    category: 'CUSTOM',
    orientation: 'LANDSCAPE',
    screenWidth: 1920,
    screenHeight: 1080,
    bgColor: '#000000',
    bgGradient: null,
    bgImage: null,
    isTouchEnabled: true,
    idleResetMs: 60000,
    zones: [zoneRow()],
    scenes: [{ ...HOME, templateId: 'tpl1' }, { ...MENU, templateId: 'tpl1' }],
    ...over,
  };
}

describe('liveHoldsVersion — does the template hold exactly what restoring this version writes', () => {
  const version = { zones: [zoneRow()], meta: versionMeta() };
  const live = (over: Record<string, unknown> = {}) => {
    const t = liveTemplate(over);
    return { zones: t.zones as any[], scenes: t.scenes as any[], meta: t as any };
  };

  it('the template as the restore leaves it: holds', () => {
    expect(liveHoldsVersion(version, live())).toBe(true);
  });

  it('a widget whose text differs: does not hold', () => {
    expect(liveHoldsVersion(version, live({ zones: [zoneRow({ defaultConfig: JSON.stringify({ text: 'Newer' }) })] }))).toBe(false);
  });

  it('a setting the version records that differs: does not hold', () => {
    expect(liveHoldsVersion(version, live({ bgColor: '#ffffff' }))).toBe(false);
  });

  it('a page the version did not have: does not hold', () => {
    expect(liveHoldsVersion(version, live({ scenes: [{ ...HOME }, { ...MENU }, { id: 'extra', name: 'Extra', sortOrder: 2, isDefault: false }] }))).toBe(false);
  });

  it('a page made again by the restore under a new id, with the widget on it and the link to it re-pointed: holds', () => {
    const v = {
      zones: [zoneRow(), zoneRow({ id: 'z2', name: 'Lunch', sceneId: 'menu-old', sortOrder: 1, touchAction: null }), zoneRow({ id: 'z3', name: 'Go', sortOrder: 2, touchAction: { type: 'goto-scene', target: 'menu-old' } })],
      meta: versionMeta({ pages: [HOME, { ...MENU, id: 'menu-old' }] }),
    };
    const restored = live({
      scenes: [{ ...HOME }, { ...MENU, id: 'menu-new' }],
      zones: [zoneRow(), zoneRow({ id: 'r2', name: 'Lunch', sceneId: 'menu-new', sortOrder: 1 }), zoneRow({ id: 'r3', name: 'Go', sortOrder: 2, touchAction: { type: 'goto-scene', target: 'menu-new' } })],
    });
    expect(liveHoldsVersion(v, restored)).toBe(true);
  });

  it('a version with no zones array: does not hold (fails toward asking)', () => {
    expect(liveHoldsVersion({ zones: null, meta: versionMeta() }, live())).toBe(false);
  });
});

describe('restore-confirmation routes', () => {
  let controller: TemplatesController;
  let prismaService: any;
  let rows: Map<string, any>;

  beforeEach(async () => {
    rows = new Map();
    prismaService = {
      client: {
        template: {
          findFirst: jest.fn().mockImplementation(async ({ where }: any) => {
            if (where.id === 'tpl1' && where.tenantId === 't1') return liveTemplate();
            const row = rows.get(where.id);
            return row && row.tenantId === where.tenantId ? row : null;
          }),
          update: jest.fn(),
        },
        templateVersion: {
          findFirst: jest.fn().mockResolvedValue({ id: 'ver-old', templateId: 'tpl1', zones: [zoneRow()], meta: versionMeta() }),
        },
        auditLog: { create: jest.fn().mockResolvedValue({}) },
      },
    };
    const module: TestingModule = await Test.createTestingModule({
      controllers: [TemplatesController],
      providers: [
        { provide: PrismaService, useValue: prismaService },
        { provide: AiService, useValue: {} },
        { provide: BrandingScraperService, useValue: {} },
        { provide: SupabaseStorageService, useValue: {} },
        { provide: JwtService, useValue: { sign: jest.fn(), verifyAsync: jest.fn() } },
        { provide: RedisService, useValue: { sismember: jest.fn().mockResolvedValue(false) } },
      ],
    }).compile();
    controller = module.get<TemplatesController>(TemplatesController);
  });

  describe('GET :id/versions/:versionId/held', () => {
    it('answers the template as GET :id does, its revision, and whether it holds the version', async () => {
      const out: any = await (controller as any).versionHeld(req, 'tpl1', 'ver-old');
      expect(out.id).toBe('tpl1');
      expect(new Date(out.updatedAt).toISOString()).toBe(REVISION.toISOString());
      expect(out.holdsVersion).toBe(true);
      // Tenant-scoped reads, both of them.
      expect(prismaService.client.template.findFirst.mock.calls[0][0].where).toMatchObject({ id: 'tpl1', tenantId: 't1' });
      expect(prismaService.client.templateVersion.findFirst.mock.calls[0][0].where).toEqual({ id: 'ver-old', templateId: 'tpl1', tenantId: 't1' });
    });

    it('holdsVersion is false when the template holds something else', async () => {
      prismaService.client.templateVersion.findFirst.mockResolvedValue({ id: 'ver-old', templateId: 'tpl1', zones: [zoneRow({ x: 10 })], meta: versionMeta() });
      const out: any = await (controller as any).versionHeld(req, 'tpl1', 'ver-old');
      expect(out.holdsVersion).toBe(false);
    });

    it('another tenant\'s template is not found', async () => {
      await expect((controller as any).versionHeld({ user: { ...req.user, tenantId: 't2' } }, 'tpl1', 'ver-old')).rejects.toMatchObject({ status: 404 });
    });

    it('a version that is gone is not found', async () => {
      prismaService.client.templateVersion.findFirst.mockResolvedValue(null);
      await expect((controller as any).versionHeld(req, 'tpl1', 'ver-old')).rejects.toMatchObject({ status: 404 });
    });
  });

  describe('POST :id/versions/:versionId/restore-copy with an idempotency key', () => {
    const copyId = () => idempotentTemplateId({ tenantId: 't1', userId: 'u1', operation: 'restore-copy:tpl1:ver-old', key: KEY });

    it('the copy is made under the id derived from the key', async () => {
      const write = jest
        .spyOn(controller as any, 'writeTemplateCopy')
        .mockImplementation(async (_r: any, plan: any, data: any) => {
          const row = { id: plan.templateId, tenantId: 't1', zones: [], scenes: [], ...data };
          rows.set(row.id, row);
          return row;
        });
      const copy: any = await controller.restoreVersionAsCopy(req, 'tpl1', 'ver-old', { idempotencyKey: KEY });
      expect(write).toHaveBeenCalledTimes(1);
      expect(copy.id).toBe(copyId());
    });

    it('a resend of the same key (the first answer was lost) returns the copy already made, and makes no second one', async () => {
      const write = jest
        .spyOn(controller as any, 'writeTemplateCopy')
        .mockImplementation(async (_r: any, plan: any, data: any) => {
          const row = { id: plan.templateId, tenantId: 't1', zones: [], scenes: [], ...data };
          rows.set(row.id, row);
          return row;
        });
      const first: any = await controller.restoreVersionAsCopy(req, 'tpl1', 'ver-old', { idempotencyKey: KEY });
      const again: any = await controller.restoreVersionAsCopy(req, 'tpl1', 'ver-old', { idempotencyKey: KEY });
      expect(write).toHaveBeenCalledTimes(1);
      expect(again.id).toBe(first.id);
      expect(prismaService.client.auditLog.create).toHaveBeenCalledTimes(1);
    });

    it('two requests racing on one key: the loser returns the winner\'s copy', async () => {
      jest.spyOn(controller as any, 'writeTemplateCopy').mockImplementation(async (_r: any, plan: any, data: any) => {
        rows.set(plan.templateId, { id: plan.templateId, tenantId: 't1', zones: [], scenes: [], ...data, name: 'winner' });
        throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
      });
      const copy: any = await controller.restoreVersionAsCopy(req, 'tpl1', 'ver-old', { idempotencyKey: KEY });
      expect(copy.id).toBe(copyId());
      expect(copy.name).toBe('winner');
    });

    it('a malformed key is refused, not ignored', async () => {
      await expect(controller.restoreVersionAsCopy(req, 'tpl1', 'ver-old', { idempotencyKey: 'short' })).rejects.toMatchObject({ status: 400 });
    });

    it('no key: as before, a new copy every time (a random id)', async () => {
      const write = jest
        .spyOn(controller as any, 'writeTemplateCopy')
        .mockImplementation(async (_r: any, plan: any, data: any) => ({ id: plan.templateId, zones: [], ...data }));
      await controller.restoreVersionAsCopy(req, 'tpl1', 'ver-old');
      await controller.restoreVersionAsCopy(req, 'tpl1', 'ver-old', {});
      expect(write).toHaveBeenCalledTimes(2);
      expect((write.mock.calls[0] as any[])[1].templateId).not.toBe((write.mock.calls[1] as any[])[1].templateId);
    });
  });
});
