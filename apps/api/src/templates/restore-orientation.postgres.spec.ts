/**
 * Restore in place against a REAL PostgreSQL — owner-reported bug
 * (2026-12-13): restoring a version brought back the old canvas size but not
 * its orientation. Save at 1920×1080 (LANDSCAPE), flip to 1080×1920 and save
 * (PORTRAIT), restore the first version: the row was 1920×1080 PORTRAIT.
 *
 * Saves go through PUT :id/document with the body the editor sends
 * (BuilderShell handleSave: orientation derived from the size it sends).
 *
 * Runs only against an explicitly supplied local scratch database:
 *   TEMPLATE_COPY_TEST_DATABASE_URL=postgresql://…@127.0.0.1:…/db
 * (schema applied with `prisma migrate deploy`). Skipped everywhere else.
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
  throw new Error('Restore orientation tests require an isolated local scratch database.');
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

const orientationOf = (w: number, h: number) => (h > w ? 'PORTRAIT' : 'LANDSCAPE');
const zone = { name: 'Headline', widgetType: 'TEXT', x: 0, y: 0, width: 50, height: 20, defaultConfig: { text: 'Hello' } };

suite('restore in place — orientation follows the restored size, real Postgres (owner-reported bug, 2026-12-13)', () => {
  let db: PrismaClient;
  let ctrl: TemplatesController;
  let tenantId: string;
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
    const userId = randomUUID();
    await db.tenant.create({ data: { id: tenantId, name: 'Orientation', slug: `orient-${tenantId}` } });
    await db.user.create({
      data: { id: userId, tenantId, email: `${userId}@example.test`, passwordHash: 'scratch-only-placeholder', role: 'SCHOOL_ADMIN' },
    });
    req = { user: { id: userId, tenantId, role: AppRole.SCHOOL_ADMIN } };
  });

  async function newTemplate(w: number, h: number) {
    const tpl = await db.template.create({
      data: { tenantId, name: 'Board', category: 'CUSTOM', orientation: orientationOf(w, h), screenWidth: w, screenHeight: h },
    });
    return tpl.id;
  }

  /** One editor Save at this canvas size (the body BuilderShell sends). */
  async function saveAt(id: string, w: number, h: number) {
    const row = await db.template.findUniqueOrThrow({ where: { id } });
    await ctrl.saveDocument(req, id, {
      name: 'Board',
      orientation: orientationOf(w, h),
      screenWidth: w,
      screenHeight: h,
      zones: [zone],
      expectedUpdatedAt: row.updatedAt.toISOString(),
    } as any);
  }

  const row = (id: string) => db.template.findUniqueOrThrow({ where: { id } });
  const shape = async (id: string) => {
    const r = await row(id);
    return { screenWidth: r.screenWidth, screenHeight: r.screenHeight, orientation: r.orientation };
  };
  /** Versions newest first. */
  const versions = (id: string) => db.templateVersion.findMany({ where: { templateId: id }, orderBy: { createdAt: 'desc' } });

  it('landscape → portrait → restore the landscape version: 1920×1080 LANDSCAPE', async () => {
    const id = await newTemplate(1920, 1080);
    await saveAt(id, 1920, 1080);
    await saveAt(id, 1080, 1920);
    expect(await shape(id)).toEqual({ screenWidth: 1080, screenHeight: 1920, orientation: 'PORTRAIT' });
    const [, v1] = await versions(id);
    const restored: any = await ctrl.restoreVersion(req, id, v1.id, { expectedUpdatedAt: (await row(id)).updatedAt.toISOString() });
    expect(await shape(id)).toEqual({ screenWidth: 1920, screenHeight: 1080, orientation: 'LANDSCAPE' });
    expect(restored).toMatchObject({ id, screenWidth: 1920, screenHeight: 1080, orientation: 'LANDSCAPE' });
  });

  it('portrait → landscape → restore the portrait version: 1080×1920 PORTRAIT', async () => {
    const id = await newTemplate(1080, 1920);
    await saveAt(id, 1080, 1920);
    await saveAt(id, 1920, 1080);
    const [, v1] = await versions(id);
    await ctrl.restoreVersion(req, id, v1.id, {});
    expect(await shape(id)).toEqual({ screenWidth: 1080, screenHeight: 1920, orientation: 'PORTRAIT' });
  });

  it('a square version restored over a portrait row is LANDSCAPE (today\'s policy for a square)', async () => {
    const id = await newTemplate(1080, 1080);
    await saveAt(id, 1080, 1080);
    await saveAt(id, 1080, 1920);
    const [, v1] = await versions(id);
    await ctrl.restoreVersion(req, id, v1.id, {});
    expect(await shape(id)).toEqual({ screenWidth: 1080, screenHeight: 1080, orientation: 'LANDSCAPE' });
  });

  it('a version with no size in its meta: size and orientation stay exactly as they are', async () => {
    const id = await newTemplate(1920, 1080);
    await saveAt(id, 1920, 1080);
    await saveAt(id, 1080, 1920);
    const [, v1] = await versions(id);
    // The meta as a very old server wrote it: no size.
    const { screenWidth: _w, screenHeight: _h, ...noSize } = v1.meta as any;
    await db.templateVersion.update({ where: { id: v1.id }, data: { meta: noSize } });
    await ctrl.restoreVersion(req, id, v1.id, {});
    expect(await shape(id)).toEqual({ screenWidth: 1080, screenHeight: 1920, orientation: 'PORTRAIT' });
  });

  it('the version meta still records no orientation, and a plain save-then-restore spends no history slot', async () => {
    const id = await newTemplate(1920, 1080);
    await saveAt(id, 1920, 1080);
    await saveAt(id, 1080, 1920);
    const before = await versions(id);
    expect(before).toHaveLength(2);
    for (const v of before) expect(v.meta as any).not.toHaveProperty('orientation');
    await ctrl.restoreVersion(req, id, before[1].id, {});
    expect(await versions(id)).toHaveLength(2);
    const logRow = await db.auditLog.findFirst({ where: { tenantId, targetId: id }, orderBy: { createdAt: 'desc' } });
    expect(JSON.parse(logRow!.details as string)).toMatchObject({ via: 'version-restore', safetySnapshot: false });
  });

  it('restore-copy is unchanged: the copy takes the version\'s size and orientation, the original is untouched', async () => {
    const id = await newTemplate(1920, 1080);
    await saveAt(id, 1920, 1080);
    await saveAt(id, 1080, 1920);
    const [, v1] = await versions(id);
    const copy: any = await ctrl.restoreVersionAsCopy(req, id, v1.id);
    expect(copy.id).not.toBe(id);
    expect(await shape(copy.id)).toEqual({ screenWidth: 1920, screenHeight: 1080, orientation: 'LANDSCAPE' });
    expect(await shape(id)).toEqual({ screenWidth: 1080, screenHeight: 1920, orientation: 'PORTRAIT' });
  });

  it('a restore that loses the revision race answers 409 and changes nothing', async () => {
    const id = await newTemplate(1920, 1080);
    await saveAt(id, 1920, 1080);
    await saveAt(id, 1080, 1920);
    const [, v1] = await versions(id);
    const base = await row(id);
    const zonesBefore = await db.templateZone.findMany({ where: { templateId: id }, orderBy: { sortOrder: 'asc' } });

    // Another save commits between the restore's read (and its early guard)
    // and its own write: the second templateVersion.findFirst in
    // restoreVersion (the newest-row check) is where the other save lands.
    let lookups = 0;
    const racing = new Proxy(db, {
      get(target, prop) {
        if (prop === 'templateVersion') {
          return {
            findFirst: async (args: any) => {
              lookups += 1;
              if (lookups === 2) {
                await db.template.update({
                  where: { id },
                  data: { name: 'Saved elsewhere', updatedAt: new Date(base.updatedAt.getTime() + 60_000) },
                });
              }
              return db.templateVersion.findFirst(args);
            },
            findMany: (args: any) => db.templateVersion.findMany(args),
            create: (args: any) => db.templateVersion.create(args),
            deleteMany: (args: any) => db.templateVersion.deleteMany(args),
          };
        }
        const v = Reflect.get(target, prop);
        return typeof v === 'function' ? v.bind(target) : v;
      },
    });
    const racingCtrl = await compile(racing);

    await expect(
      racingCtrl.restoreVersion(req, id, v1.id, { expectedUpdatedAt: base.updatedAt.toISOString() }),
    ).rejects.toMatchObject({ status: 409, response: { code: 'TEMPLATE_STALE' } });
    expect(lookups).toBe(2);
    const after = await row(id);
    expect(after.name).toBe('Saved elsewhere');
    expect({ screenWidth: after.screenWidth, screenHeight: after.screenHeight, orientation: after.orientation }).toEqual({
      screenWidth: 1080,
      screenHeight: 1920,
      orientation: 'PORTRAIT',
    });
    const zonesAfter = await db.templateZone.findMany({ where: { templateId: id }, orderBy: { sortOrder: 'asc' } });
    expect(zonesAfter.map((z) => z.id)).toEqual(zonesBefore.map((z) => z.id));
  });

  it('an already-wrong row heals on the next ordinary editor save', async () => {
    const id = await newTemplate(1920, 1080);
    // The state the bug left behind: a landscape size labelled PORTRAIT.
    await db.template.update({ where: { id }, data: { orientation: 'PORTRAIT' } });
    await saveAt(id, 1920, 1080);
    expect(await shape(id)).toEqual({ screenWidth: 1920, screenHeight: 1080, orientation: 'LANDSCAPE' });
  });
});
