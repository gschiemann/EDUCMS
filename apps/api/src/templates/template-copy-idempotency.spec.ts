/**
 * One copy per user action (owner-reported bug, 2026-12-12: "retrying a
 * failed copy creates duplicate templates").
 *
 * "Save as copy" and "Duplicate" created a new template on every request, so a
 * retry after a failure — or after a response that was slow or never arrived
 * (the web client retries a mutation on a network error by itself) — left two
 * copies. The client now sends one `idempotencyKey` per user action; these pin
 * what the API does with it: a repeated key returns the copy already made, two
 * requests racing on one key make one copy, the key is scoped to the caller's
 * tenant and user, and a request without a key behaves exactly as before.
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
import { idempotentTemplateId } from './copy-idempotency';

const KEY = '3f0c2a52-8a0d-4a7e-9d59-0d7a3c1f6b11';
const OTHER_KEY = 'a1b2c3d4-0000-4000-8000-aaaaaaaaaaaa';
const userOf = (tenantId: string, id = 'u1') => ({
  user: { id, tenantId, role: AppRole.SCHOOL_ADMIN },
});
const req = userOf('t1');

/**
 * An in-memory `template` table with the one property that matters here: the
 * primary key is unique (P2002 on a second insert of the same id), and a
 * create can be held open to stand in for a slow request.
 */
function fakeDb(seed: any[] = []) {
  const rows = new Map<string, any>(seed.map((r) => [r.id, r]));
  const audits: any[] = [];
  let n = 0;
  let gate: Promise<void> | null = null;
  const template = {
    findFirst: jest.fn(async ({ where }: any) => {
      const row = rows.get(where.id);
      if (!row) return null;
      if (where.OR) {
        const ok = where.OR.some((c: any) =>
          c.isSystem ? row.isSystem === true : row.tenantId === c.tenantId,
        );
        return ok ? row : null;
      }
      if (where.tenantId !== undefined && row.tenantId !== where.tenantId)
        return null;
      return row;
    }),
    create: jest.fn(async ({ data }: any) => {
      if (gate) await gate;
      const id = data.id ?? `random-${++n}`;
      if (rows.has(id))
        throw Object.assign(new Error('Unique constraint failed'), {
          code: 'P2002',
        });
      const flatten = (list: any[] | undefined, sceneId: string | null) =>
        (list ?? []).map((z, i) => ({
          id: `${id}-z${sceneId ?? ''}${i}`,
          templateId: id,
          sceneId,
          ...z,
        }));
      const scenes = (data.scenes?.create ?? []).map((s: any) => ({
        ...s,
        templateId: id,
        zones: undefined,
      }));
      const zones = [
        ...flatten(data.zones?.create, null),
        ...(data.scenes?.create ?? []).flatMap((s: any) =>
          flatten(s.zones?.create, s.id),
        ),
      ];
      const row = { ...data, id, zones, scenes, isSystem: false };
      rows.set(id, row);
      return row;
    }),
    deleteMany: jest.fn(async ({ where }: any) => {
      const row = rows.get(where.id);
      if (row && row.tenantId === where.tenantId) rows.delete(where.id);
      return { count: row ? 1 : 0 };
    }),
  };
  return {
    rows,
    audits,
    hold() {
      let release!: () => void;
      gate = new Promise<void>((r) => {
        release = r;
      });
      return () => {
        gate = null;
        release();
      };
    },
    client: {
      template,
      tenantBranding: { findUnique: jest.fn().mockResolvedValue(null) },
      tenant: {
        findUnique: jest.fn().mockResolvedValue(null),
        findFirst: jest.fn().mockResolvedValue(null),
      },
      auditLog: {
        create: jest.fn(async ({ data }: any) => {
          audits.push(data);
          return data;
        }),
      },
    },
  };
}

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

const copyBody = (extra: Record<string, unknown> = {}) => ({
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
  ],
  ...extra,
});

const source = () => ({
  id: 'src',
  tenantId: 't1',
  isSystem: false,
  name: 'Lobby',
  description: null,
  category: 'CUSTOM',
  orientation: 'LANDSCAPE',
  screenWidth: 1920,
  screenHeight: 1080,
  bgColor: '#101010',
  bgImage: null,
  bgGradient: null,
  brandKit: null,
  isTouchEnabled: false,
  idleResetMs: null,
  scenes: [
    {
      id: 'sc-home',
      templateId: 'src',
      name: 'Home',
      sortOrder: 0,
      isDefault: true,
    },
  ],
  zones: [
    {
      id: 'z1',
      templateId: 'src',
      name: 'Title',
      widgetType: 'TEXT',
      x: 0,
      y: 0,
      width: 50,
      height: 20,
      zIndex: 1,
      sortOrder: 0,
      defaultConfig: JSON.stringify({ text: 'Hi' }),
      sceneId: 'sc-home',
      locked: true,
      touchAction: null,
    },
  ],
});

const templatesOf = (db: ReturnType<typeof fakeDb>, tenantId: string) =>
  [...db.rows.values()].filter(
    (r) => r.tenantId === tenantId && r.id !== 'src',
  );

describe('POST /templates — "Save as copy" is one template per user action', () => {
  it('a retry with the same key returns the copy the first attempt made', async () => {
    const db = fakeDb();
    const ctrl = await controllerWith(db.client);
    const first: any = await ctrl.create(
      req,
      copyBody({ idempotencyKey: KEY }) as any,
    );
    const retry: any = await ctrl.create(
      req,
      copyBody({ idempotencyKey: KEY }) as any,
    );
    expect(retry.id).toBe(first.id);
    expect(templatesOf(db, 't1')).toHaveLength(1);
    // The lock the first attempt wrote is on the copy the retry gets.
    expect(retry.zones[0].locked).toBe(true);
    // Nothing was created the second time, so nothing is audited as created.
    expect(
      db.audits.filter((a) => a.action === 'TEMPLATE_CREATED'),
    ).toHaveLength(1);
  });

  it('a retry that arrives while the first request is still running makes ONE copy', async () => {
    const db = fakeDb();
    const ctrl = await controllerWith(db.client);
    const release = db.hold();
    const slow = ctrl.create(req, copyBody({ idempotencyKey: KEY }) as any);
    const retry = ctrl.create(req, copyBody({ idempotencyKey: KEY }) as any);
    release();
    const [a, b]: any[] = await Promise.all([slow, retry]);
    expect(a.id).toBe(b.id);
    expect(templatesOf(db, 't1')).toHaveLength(1);
  });

  it('a new user action (a new key) is a new copy, and no key behaves as before', async () => {
    const db = fakeDb();
    const ctrl = await controllerWith(db.client);
    const a: any = await ctrl.create(
      req,
      copyBody({ idempotencyKey: KEY }) as any,
    );
    const b: any = await ctrl.create(
      req,
      copyBody({ idempotencyKey: OTHER_KEY }) as any,
    );
    const c: any = await ctrl.create(req, copyBody() as any);
    const d: any = await ctrl.create(req, copyBody() as any);
    expect(new Set([a.id, b.id, c.id, d.id]).size).toBe(4);
  });

  it('the key is scoped to the tenant and the user: the same key elsewhere never returns this copy', async () => {
    const db = fakeDb();
    const ctrl = await controllerWith(db.client);
    const mine: any = await ctrl.create(
      req,
      copyBody({ idempotencyKey: KEY }) as any,
    );
    const otherTenant: any = await ctrl.create(
      userOf('t2'),
      copyBody({ idempotencyKey: KEY }) as any,
    );
    const otherUser: any = await ctrl.create(
      userOf('t1', 'u2'),
      copyBody({ idempotencyKey: KEY }) as any,
    );
    expect(otherTenant.id).not.toBe(mine.id);
    expect(otherTenant.tenantId).toBe('t2');
    expect(otherUser.id).not.toBe(mine.id);
    // Every replay read constrains the caller's tenant.
    for (const call of db.client.template.findFirst.mock.calls) {
      expect(call[0].where.tenantId ?? call[0].where.OR).toBeDefined();
    }
  });

  it('a copy that was deleted since is made again, not answered with a missing template', async () => {
    const db = fakeDb();
    const ctrl = await controllerWith(db.client);
    const first: any = await ctrl.create(
      req,
      copyBody({ idempotencyKey: KEY }) as any,
    );
    db.rows.delete(first.id);
    const again: any = await ctrl.create(
      req,
      copyBody({ idempotencyKey: KEY }) as any,
    );
    expect(again.id).toBe(first.id);
    expect(templatesOf(db, 't1')).toHaveLength(1);
  });

  it('a malformed key is refused, not silently ignored', async () => {
    const db = fakeDb();
    const ctrl = await controllerWith(db.client);
    await expect(
      ctrl.create(req, copyBody({ idempotencyKey: 'short' }) as any),
    ).rejects.toBeInstanceOf(HttpException);
    await expect(
      ctrl.create(
        req,
        copyBody({ idempotencyKey: 'has spaces and / slashes!!' }) as any,
      ),
    ).rejects.toMatchObject({
      response: { code: 'TEMPLATE_IDEMPOTENCY_KEY_INVALID' },
    });
    expect(templatesOf(db, 't1')).toHaveLength(0);
  });
});

describe('POST /templates/:id/duplicate — one copy per click', () => {
  it('the same key twice returns the same copy, with its pages', async () => {
    const db = fakeDb([source()]);
    const ctrl = await controllerWith(db.client);
    const first: any = await ctrl.duplicate(req, 'src', {
      idempotencyKey: KEY,
    } as any);
    const retry: any = await ctrl.duplicate(req, 'src', {
      idempotencyKey: KEY,
    } as any);
    expect(retry.id).toBe(first.id);
    expect(templatesOf(db, 't1')).toHaveLength(1);
    expect(retry.scenes).toHaveLength(1);
    expect(retry.zones).toHaveLength(1);
    expect(
      db.audits.filter((a) => a.action === 'TEMPLATE_CREATED'),
    ).toHaveLength(1);
  });

  it('two requests racing on one key make one copy', async () => {
    const db = fakeDb([source()]);
    const ctrl = await controllerWith(db.client);
    const release = db.hold();
    const a = ctrl.duplicate(req, 'src', { idempotencyKey: KEY } as any);
    const b = ctrl.duplicate(req, 'src', { idempotencyKey: KEY } as any);
    release();
    const [x, y]: any[] = await Promise.all([a, b]);
    expect(x.id).toBe(y.id);
    expect(templatesOf(db, 't1')).toHaveLength(1);
  });

  it('without a key every request is a new copy (unchanged behaviour)', async () => {
    const db = fakeDb([source()]);
    const ctrl = await controllerWith(db.client);
    const a: any = await ctrl.duplicate(req, 'src', {} as any);
    const b: any = await ctrl.duplicate(req, 'src', {} as any);
    expect(a.id).not.toBe(b.id);
  });

  it('another tenant cannot reach a copy through its key, nor the source', async () => {
    const db = fakeDb([source()]);
    const ctrl = await controllerWith(db.client);
    await ctrl.duplicate(req, 'src', { idempotencyKey: KEY } as any);
    await expect(
      ctrl.duplicate(userOf('t2'), 'src', { idempotencyKey: KEY } as any),
    ).rejects.toMatchObject({ status: 404 });
  });
});

describe('idempotentTemplateId', () => {
  const scope = { tenantId: 't1', userId: 'u1', operation: 'create' as const };
  it('is stable for one action and UUID-shaped', () => {
    const id = idempotentTemplateId({ ...scope, key: KEY });
    expect(id).toBe(idempotentTemplateId({ ...scope, key: KEY }));
    expect(id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });
  it('differs by tenant, user, operation and key; absent key is null', () => {
    const base = idempotentTemplateId({ ...scope, key: KEY });
    expect(
      idempotentTemplateId({ ...scope, tenantId: 't2', key: KEY }),
    ).not.toBe(base);
    expect(idempotentTemplateId({ ...scope, userId: 'u2', key: KEY })).not.toBe(
      base,
    );
    expect(
      idempotentTemplateId({ ...scope, operation: 'duplicate:src', key: KEY }),
    ).not.toBe(base);
    expect(idempotentTemplateId({ ...scope, key: OTHER_KEY })).not.toBe(base);
    expect(idempotentTemplateId({ ...scope, key: undefined })).toBeNull();
  });
});
