import { Test, TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { TemplatesController } from './templates.controller';
import { PrismaService } from '../prisma/prisma.service';
import { AiService } from '../ai/ai.service';
import { BrandingScraperService } from '../branding/branding-scraper.service';
import { SupabaseStorageService } from '../storage/supabase-storage.service';
import { RedisService } from '../realtime/redis.service';
import { AppRole } from '@cms/database';

/**
 * Owner-reported bug (2026-12-13) — restoring a template version IN PLACE
 * brought back the old canvas size but not its orientation. Save at
 * 1920×1080 (LANDSCAPE), flip to 1080×1920 and save (PORTRAIT), restore the
 * first version: the row was 1920×1080 and still said PORTRAIT.
 *
 * The rule is the one every other writer uses (create, persist-generated,
 * duplicate/adapt, restore-copy): `screenHeight > screenWidth ? 'PORTRAIT' :
 * 'LANDSCAPE'`, so a square is LANDSCAPE. A version whose meta holds no
 * numeric size leaves size and orientation exactly as they are.
 *
 * Mock-Prisma style follows c3-version-history.spec.ts and
 * m0-6-restore-preserves-scenes.spec.ts; the real-PostgreSQL proof is
 * restore-orientation.postgres.spec.ts.
 */
describe('restore in place — orientation follows the restored size (owner-reported bug, 2026-12-13)', () => {
  let controller: TemplatesController;
  let prismaService: any;

  const req = { user: { id: 'u1', tenantId: 't1', role: AppRole.SCHOOL_ADMIN } };
  const REVISION = new Date('2026-12-13T12:00:00.000Z');

  function liveTemplate(overrides: Record<string, unknown> = {}) {
    return {
      id: 'tpl1',
      tenantId: 't1',
      isSystem: false,
      updatedAt: REVISION,
      name: 'Lobby',
      description: 'd',
      category: 'CUSTOM',
      orientation: 'PORTRAIT',
      screenWidth: 1080,
      screenHeight: 1920,
      bgColor: null,
      bgGradient: null,
      bgImage: null,
      isTouchEnabled: false,
      idleResetMs: 60000,
      zones: [],
      scenes: [],
      ...overrides,
    };
  }

  function meta(over: Record<string, unknown> = {}) {
    return {
      name: 'Lobby',
      description: 'd',
      screenWidth: 1920,
      screenHeight: 1080,
      bgColor: null,
      bgGradient: null,
      bgImage: null,
      isTouchEnabled: false,
      idleResetMs: 60000,
      pages: [],
      ...over,
    };
  }

  /** The `data` of the first write of the restore transaction. */
  function restoreWrite(): Record<string, unknown> {
    const calls = prismaService.client.template.update.mock.calls;
    expect(calls).toHaveLength(1);
    return calls[0][0].data;
  }

  beforeEach(async () => {
    prismaService = {
      client: {
        template: {
          findFirst: jest.fn().mockResolvedValue(liveTemplate()),
          findUnique: jest.fn().mockResolvedValue(liveTemplate()),
          update: jest.fn().mockImplementation(({ data }: any) => Promise.resolve(liveTemplate({ ...data }))),
        },
        templateZone: {
          deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
          create: jest.fn().mockResolvedValue({}),
        },
        templateVersion: {
          create: jest.fn().mockResolvedValue({ id: 'ver-new' }),
          findMany: jest.fn().mockResolvedValue([]),
          deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
          findFirst: jest.fn().mockResolvedValue(null),
        },
        templateScene: { findMany: jest.fn().mockResolvedValue([]) },
        auditLog: { create: jest.fn().mockResolvedValue({}) },
        // The row lock a version write takes first (SELECT … FOR UPDATE, 2026-12-14).
        $queryRaw: jest.fn().mockResolvedValue([]),
        $transaction: jest.fn().mockImplementation((opsOrFn: any) =>
          typeof opsOrFn === 'function' ? opsOrFn(prismaService.client) : Promise.all(opsOrFn),
        ),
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

  /** First findFirst = the version being restored; the second = the newest row. */
  function arrangeVersion(versionMeta: Record<string, unknown>) {
    prismaService.client.templateVersion.findFirst
      .mockReset()
      .mockResolvedValueOnce({ id: 'ver-old', templateId: 'tpl1', zones: [], meta: versionMeta })
      .mockResolvedValue(null);
  }

  it('landscape → portrait → restore the landscape version: the row says LANDSCAPE again', async () => {
    prismaService.client.template.findFirst.mockResolvedValue(
      liveTemplate({ orientation: 'PORTRAIT', screenWidth: 1080, screenHeight: 1920 }),
    );
    arrangeVersion(meta({ screenWidth: 1920, screenHeight: 1080 }));
    await controller.restoreVersion(req, 'tpl1', 'ver-old', {});
    expect(restoreWrite()).toMatchObject({ screenWidth: 1920, screenHeight: 1080, orientation: 'LANDSCAPE' });
  });

  it('portrait → landscape → restore the portrait version: the row says PORTRAIT again', async () => {
    prismaService.client.template.findFirst.mockResolvedValue(
      liveTemplate({ orientation: 'LANDSCAPE', screenWidth: 1920, screenHeight: 1080 }),
    );
    arrangeVersion(meta({ screenWidth: 1080, screenHeight: 1920 }));
    await controller.restoreVersion(req, 'tpl1', 'ver-old', {});
    expect(restoreWrite()).toMatchObject({ screenWidth: 1080, screenHeight: 1920, orientation: 'PORTRAIT' });
  });

  it('a square version restored over a portrait row is LANDSCAPE (today\'s policy for a square)', async () => {
    arrangeVersion(meta({ screenWidth: 1080, screenHeight: 1080 }));
    await controller.restoreVersion(req, 'tpl1', 'ver-old', {});
    expect(restoreWrite()).toMatchObject({ screenWidth: 1080, screenHeight: 1080, orientation: 'LANDSCAPE' });
  });

  it('a version with no size in its meta leaves size and orientation untouched', async () => {
    const { screenWidth: _w, screenHeight: _h, ...noSize } = meta();
    arrangeVersion(noSize);
    await controller.restoreVersion(req, 'tpl1', 'ver-old', {});
    const data = restoreWrite();
    expect(data).not.toHaveProperty('screenWidth');
    expect(data).not.toHaveProperty('screenHeight');
    expect(data).not.toHaveProperty('orientation');
  });

  it('a version whose size is not numeric (e.g. a string) is treated as no size', async () => {
    arrangeVersion(meta({ screenWidth: '1920', screenHeight: null }));
    await controller.restoreVersion(req, 'tpl1', 'ver-old', {});
    const data = restoreWrite();
    expect(data).not.toHaveProperty('screenWidth');
    expect(data).not.toHaveProperty('screenHeight');
    expect(data).not.toHaveProperty('orientation');
  });

  it('a version with only one numeric side: orientation follows the size the row ends up with', async () => {
    // Live 1080×1920 PORTRAIT; the version holds only a width of 2400, so the
    // row becomes 2400×1920 — wider than tall.
    arrangeVersion(meta({ screenWidth: 2400, screenHeight: undefined }));
    await controller.restoreVersion(req, 'tpl1', 'ver-old', {});
    const data = restoreWrite();
    expect(data).toMatchObject({ screenWidth: 2400, orientation: 'LANDSCAPE' });
    expect(data).not.toHaveProperty('screenHeight');
  });

  it('does not add orientation to the version meta (the safety-snapshot comparison stays as it was)', async () => {
    // The newest version IS the live row, recorded without an orientation key:
    // the restore must stay slot-neutral, exactly as before this change.
    const live = liveTemplate();
    prismaService.client.template.findFirst.mockResolvedValue(live);
    prismaService.client.templateVersion.findFirst
      .mockReset()
      .mockResolvedValueOnce({ id: 'ver-old', templateId: 'tpl1', zones: [], meta: meta() })
      .mockResolvedValue({ zones: [], meta: meta({ screenWidth: 1080, screenHeight: 1920 }) });
    await controller.restoreVersion(req, 'tpl1', 'ver-old', {});
    expect(prismaService.client.templateVersion.create).not.toHaveBeenCalled();
    const details = JSON.parse(prismaService.client.auditLog.create.mock.calls.at(-1)[0].data.details);
    expect(details).toMatchObject({ via: 'version-restore', safetySnapshot: false });
  });

  it('a restore that loses the revision race still answers 409', async () => {
    const newer = new Date('2026-12-13T12:05:00.000Z');
    prismaService.client.template.findFirst
      .mockResolvedValueOnce(liveTemplate())
      .mockResolvedValue({ updatedAt: newer });
    prismaService.client.template.update.mockRejectedValue(Object.assign(new Error('not found'), { code: 'P2025' }));
    arrangeVersion(meta());
    await expect(
      controller.restoreVersion(req, 'tpl1', 'ver-old', { expectedUpdatedAt: REVISION.toISOString() }),
    ).rejects.toMatchObject({ status: 409 });
    // The guard is still on the first write, orientation or not.
    expect(prismaService.client.template.update.mock.calls[0][0].where).toEqual({
      id: 'tpl1',
      tenantId: 't1',
      updatedAt: REVISION,
    });
  });

  it('restore-copy still derives orientation from the version\'s size (unchanged)', async () => {
    const write = jest
      .spyOn(controller as any, 'writeTemplateCopy')
      .mockImplementation(async (_req: any, _plan: any, data: any) => ({ id: 'copy1', zones: [], ...data }));
    arrangeVersion(meta({ screenWidth: 1920, screenHeight: 1080 }));
    await controller.restoreVersionAsCopy(req, 'tpl1', 'ver-old');
    expect(write.mock.calls[0][2]).toMatchObject({ screenWidth: 1920, screenHeight: 1080, orientation: 'LANDSCAPE' });
    expect(prismaService.client.template.update).not.toHaveBeenCalled();
  });
});
