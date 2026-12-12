/**
 * One copy per user action, against a REAL PostgreSQL primary key.
 *
 * template-copy-idempotency.spec.ts proves the controller's logic against an
 * in-memory table. What that cannot prove is the part the design leans on:
 * that Postgres + Prisma turn a second insert of the derived id into `P2002`
 * (and not some other error), that a request racing the first one waits for
 * it and then reads the WHOLE copy (zones and pages), and that a deleted copy
 * can be made again under the same id. This file runs the same controller
 * against a real database.
 *
 * Only runs against an explicitly supplied LOCAL scratch database:
 *   TEMPLATE_COPY_TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/scratch \
 *     pnpm --filter api exec jest src/templates/template-copy-idempotency.postgres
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
  throw new Error(
    'Template copy tests require an isolated local scratch database.',
  );
const suite = url ? describe : describe.skip;

const newKey = () => randomUUID();

suite('template copy idempotency — real Postgres', () => {
  let db: PrismaClient;
  let ctrl: TemplatesController;
  let tenantId: string;
  let otherTenantId: string;
  let userId: string;
  let secondUserId: string;
  let sourceId: string;
  const reqOf = (tenant: string, user: string) => ({
    user: { id: user, tenantId: tenant, role: AppRole.SCHOOL_ADMIN },
  });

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
    ctrl = module.get(TemplatesController);
  });

  afterAll(async () => {
    await db?.$disconnect();
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    otherTenantId = randomUUID();
    userId = randomUUID();
    secondUserId = randomUUID();
    for (const id of [tenantId, otherTenantId]) {
      await db.tenant.create({
        data: { id, name: `Copy test ${id}`, slug: `copy-${id}` },
      });
    }
    await db.user.create({
      data: {
        id: userId,
        tenantId,
        email: `${userId}@example.test`,
        passwordHash: 'scratch-only-placeholder',
        role: AppRole.SCHOOL_ADMIN,
      },
    });
    await db.user.create({
      data: {
        id: secondUserId,
        tenantId,
        email: `${secondUserId}@example.test`,
        passwordHash: 'scratch-only-placeholder',
        role: AppRole.SCHOOL_ADMIN,
      },
    });
    // A two-page touch board with a zone on each page and a shared zone.
    const home = randomUUID();
    const menu = randomUUID();
    const source = await db.template.create({
      data: {
        tenantId,
        name: 'Lobby',
        category: 'CUSTOM',
        orientation: 'LANDSCAPE',
        screenWidth: 1920,
        screenHeight: 1080,
        isTouchEnabled: true,
        scenes: {
          create: [
            { id: home, name: 'Home', sortOrder: 0, isDefault: true },
            { id: menu, name: 'Menu', sortOrder: 1, isDefault: false },
          ],
        },
      },
    });
    sourceId = source.id;
    await db.templateZone.createMany({
      data: [
        {
          templateId: sourceId,
          name: 'Logo',
          widgetType: 'TEXT',
          x: 0,
          y: 0,
          width: 20,
          height: 10,
          zIndex: 1,
          sortOrder: 0,
          defaultConfig: JSON.stringify({ text: 'Logo' }),
          sceneId: null,
          locked: true,
        },
        {
          templateId: sourceId,
          name: 'Go to menu',
          widgetType: 'TEXT',
          x: 10,
          y: 40,
          width: 30,
          height: 20,
          zIndex: 2,
          sortOrder: 1,
          defaultConfig: JSON.stringify({ text: 'Menu' }),
          sceneId: home,
          touchAction: { type: 'goto-scene', target: menu },
        },
        {
          templateId: sourceId,
          name: 'Back',
          widgetType: 'TEXT',
          x: 10,
          y: 40,
          width: 30,
          height: 20,
          zIndex: 2,
          sortOrder: 2,
          defaultConfig: JSON.stringify({ text: 'Back' }),
          sceneId: menu,
          touchAction: { type: 'goto-scene', target: home },
        },
      ],
    });
  });

  const body = (extra: Record<string, unknown> = {}) => ({
    name: 'Lobby copy',
    screenWidth: 1920,
    screenHeight: 1080,
    zones: [
      {
        name: 'Title',
        widgetType: 'TEXT',
        x: 0,
        y: 0,
        width: 50,
        height: 20,
        locked: true,
        defaultConfig: { text: 'Welcome' },
      },
      {
        name: 'Clock',
        widgetType: 'CLOCK',
        x: 50,
        y: 0,
        width: 50,
        height: 20,
        defaultConfig: {},
      },
    ],
    ...extra,
  });
  const copiesOf = (tenant: string) =>
    db.template.findMany({
      where: { tenantId: tenant, id: { not: sourceId } },
      include: { zones: true, scenes: true },
    });
  const createdAudits = (tenant: string) =>
    db.auditLog.count({
      where: { tenantId: tenant, action: 'TEMPLATE_CREATED' },
    });

  it('POST /templates: the same key twice is one template, and the retry gets the whole row', async () => {
    const req = reqOf(tenantId, userId);
    const key = newKey();
    const first: any = await ctrl.create(
      req,
      body({ idempotencyKey: key }) as any,
    );
    const retry: any = await ctrl.create(
      req,
      body({ idempotencyKey: key }) as any,
    );
    expect(retry.id).toBe(first.id);
    const rows = await copiesOf(tenantId);
    expect(rows).toHaveLength(1);
    expect(rows[0].zones).toHaveLength(2);
    expect(retry.zones).toHaveLength(2);
    expect(await createdAudits(tenantId)).toBe(1);
  });

  it('POST /templates: five requests at once on one key make one template with its zones once', async () => {
    const req = reqOf(tenantId, userId);
    const key = newKey();
    const results: any[] = await Promise.all(
      Array.from({ length: 5 }, () =>
        ctrl.create(req, body({ idempotencyKey: key }) as any),
      ),
    );
    expect(new Set(results.map((r) => r.id)).size).toBe(1);
    for (const r of results) expect(r.zones).toHaveLength(2);
    const rows = await copiesOf(tenantId);
    expect(rows).toHaveLength(1);
    expect(rows[0].zones).toHaveLength(2);
    expect(await createdAudits(tenantId)).toBe(1);
  });

  it('POST /templates: the key is scoped to the user and the tenant', async () => {
    const key = newKey();
    const a: any = await ctrl.create(
      reqOf(tenantId, userId),
      body({ idempotencyKey: key }) as any,
    );
    const b: any = await ctrl.create(
      reqOf(tenantId, secondUserId),
      body({ idempotencyKey: key }) as any,
    );
    const c: any = await ctrl.create(
      reqOf(otherTenantId, userId),
      body({ idempotencyKey: key }) as any,
    );
    expect(new Set([a.id, b.id, c.id]).size).toBe(3);
    expect(await copiesOf(tenantId)).toHaveLength(2);
    expect(await copiesOf(otherTenantId)).toHaveLength(1);
  });

  it('POST /templates: a copy deleted since is made again under the same key', async () => {
    const req = reqOf(tenantId, userId);
    const key = newKey();
    const first: any = await ctrl.create(
      req,
      body({ idempotencyKey: key }) as any,
    );
    await db.template.deleteMany({ where: { id: first.id, tenantId } });
    const again: any = await ctrl.create(
      req,
      body({ idempotencyKey: key }) as any,
    );
    expect(again.id).toBe(first.id);
    const rows = await copiesOf(tenantId);
    expect(rows).toHaveLength(1);
    expect(rows[0].zones).toHaveLength(2);
  });

  it('POST /templates/:id/duplicate: the same key twice is one copy with every page and link', async () => {
    const req = reqOf(tenantId, userId);
    const key = newKey();
    const first: any = await ctrl.duplicate(req, sourceId, {
      idempotencyKey: key,
    } as any);
    const retry: any = await ctrl.duplicate(req, sourceId, {
      idempotencyKey: key,
    } as any);
    expect(retry.id).toBe(first.id);
    const rows = await copiesOf(tenantId);
    expect(rows).toHaveLength(1);
    expect(rows[0].scenes).toHaveLength(2);
    expect(rows[0].zones).toHaveLength(3);
    expect(retry.scenes).toHaveLength(2);
    expect(retry.zones).toHaveLength(3);
    // Page links point at the COPY's pages, never back at the source's.
    const copyPages = new Set(rows[0].scenes.map((s) => s.id));
    for (const z of rows[0].zones) {
      if (z.sceneId) expect(copyPages.has(z.sceneId)).toBe(true);
      const tap = z.touchAction as { type?: string; target?: string } | null;
      if (tap) {
        expect(tap.type).toBe('goto-scene');
        expect(copyPages.has(String(tap.target))).toBe(true);
      }
    }
    expect(rows[0].zones.filter((z) => z.touchAction).length).toBe(2);
  });

  it('POST /templates/:id/duplicate: five requests at once on one key make one whole copy', async () => {
    const req = reqOf(tenantId, userId);
    const key = newKey();
    const results: any[] = await Promise.all(
      Array.from({ length: 5 }, () =>
        ctrl.duplicate(req, sourceId, { idempotencyKey: key } as any),
      ),
    );
    expect(new Set(results.map((r) => r.id)).size).toBe(1);
    for (const r of results) {
      expect(r.scenes).toHaveLength(2);
      expect(r.zones).toHaveLength(3);
    }
    const rows = await copiesOf(tenantId);
    expect(rows).toHaveLength(1);
    expect(rows[0].scenes).toHaveLength(2);
    expect(rows[0].zones).toHaveLength(3);
    expect(await createdAudits(tenantId)).toBe(1);
  });

  it('no key: every request is a new template, as before', async () => {
    const req = reqOf(tenantId, userId);
    const a: any = await ctrl.create(req, body() as any);
    const b: any = await ctrl.create(req, body() as any);
    const c: any = await ctrl.duplicate(req, sourceId, {} as any);
    const d: any = await ctrl.duplicate(req, sourceId, {} as any);
    expect(new Set([a.id, b.id, c.id, d.id]).size).toBe(4);
    expect(await copiesOf(tenantId)).toHaveLength(4);
  });
});
