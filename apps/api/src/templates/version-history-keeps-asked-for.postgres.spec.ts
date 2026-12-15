/**
 * Version history keeps the version the operator asked for, and a save that
 * changes nothing costs nothing — against a REAL database (2026-12-14,
 * owner-reported defects).
 *
 *  1. "Save, then restore" on the oldest of five versions: the save's version
 *     pushed the selected one out of the five kept, and the restore answered
 *     404 TEMPLATE_VERSION_NOT_FOUND.
 *  2. Saving an unchanged design five times replaced all five real versions
 *     with five identical copies.
 *
 * The unit spec (version-history-keeps-asked-for.spec.ts) proves the rules on
 * an in-memory history. What only a database proves: that the version write
 * and its retention are one transaction (a fault inside leaves the history as
 * it was), that a restore and its safety copy land together or not at all,
 * and that two saves racing at the limit are serialised on the template row.
 *
 * Same opt-in as template-document-save.postgres.spec.ts — only against an
 * explicitly supplied LOCAL scratch database:
 *   TEMPLATE_COPY_TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/scratch \
 *     pnpm --filter api exec jest src/templates/version-history-keeps-asked-for.postgres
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
    'Version history tests require an isolated local scratch database.',
  );
const suite = url ? describe : describe.skip;

async function compile(client: unknown): Promise<any> {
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

/**
 * The real client, except that inside an INTERACTIVE transaction the named
 * model method throws (after `after` successful calls). Everything else —
 * the batch transactions, every read and write outside — is the real thing.
 */
function withFaultInTransaction(
  db: PrismaClient,
  model: string,
  method: string,
  after = 0,
): unknown {
  const wrapTx = (tx: any) => {
    let calls = 0;
    return new Proxy(tx, {
      get(target, prop) {
        if (prop !== model) return target[prop];
        return new Proxy(target[model], {
          get(m, p) {
            if (p !== method) return m[p];
            return (...args: unknown[]) => {
              if (calls++ >= after)
                return Promise.reject(
                  new Error(`forced fault in ${model}.${method}`),
                );
              return m[p](...args);
            };
          },
        });
      },
    });
  };
  return new Proxy(db as any, {
    get(target, prop) {
      if (prop !== '$transaction') return target[prop];
      return (arg: any, opts?: any) =>
        typeof arg === 'function'
          ? target.$transaction((tx: any) => arg(wrapTx(tx)), opts)
          : target.$transaction(arg, opts);
    },
  });
}

const clock = (x: number) => ({
  name: 'Clock',
  widgetType: 'CLOCK',
  x,
  y: 10,
  width: 20,
  height: 10,
  zIndex: 0,
  sortOrder: 0,
  defaultConfig: { format: '12h' },
  touchAction: null,
  sceneId: null,
  locked: false,
});

suite('version history keeps the version asked for — real Postgres', () => {
  let db: PrismaClient;
  let ctrl: any;
  let tenantId: string;
  let otherTenantId: string;
  let userId: string;
  let templateId: string;
  let req: { user: { id: string; tenantId: string; role: AppRole } };

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } });
    ctrl = await compile(db);
  });
  afterAll(async () => {
    await db?.$disconnect();
  });

  const newTemplate = (tenant: string, name = 'Lobby') =>
    db.template.create({
      data: {
        tenantId: tenant,
        name,
        description: '',
        category: 'CUSTOM',
        orientation: 'LANDSCAPE',
        screenWidth: 1920,
        screenHeight: 1080,
      },
    });

  beforeEach(async () => {
    tenantId = randomUUID();
    otherTenantId = randomUUID();
    userId = randomUUID();
    for (const id of [tenantId, otherTenantId]) {
      await db.tenant.create({
        data: { id, name: `History test ${id}`, slug: `history-${id}` },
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
    req = { user: { id: userId, tenantId, role: AppRole.SCHOOL_ADMIN } };
    templateId = (await newTemplate(tenantId)).id;
  });

  const revision = async (id = templateId) =>
    (
      await db.template.findUniqueOrThrow({ where: { id } })
    ).updatedAt.toISOString();
  const body = (x: number, extra: Record<string, unknown> = {}) => ({
    name: 'Lobby',
    description: '',
    screenWidth: 1920,
    screenHeight: 1080,
    zones: [clock(x)],
    ...extra,
  });
  /** A guarded save of the clock at x %, as the editor sends it. */
  const save = async (
    x: number,
    extra: Record<string, unknown> = {},
    c: any = ctrl,
    id = templateId,
    r: any = req,
  ) =>
    c.saveDocument(r, id, {
      ...body(x),
      expectedUpdatedAt: await revision(id),
      ...extra,
    });
  const history = async (id = templateId) =>
    db.templateVersion.findMany({
      where: { templateId: id },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  const xsOf = async (id = templateId) =>
    (await history(id)).map((v: any) => v.zones[0]?.x);
  const liveX = async () =>
    (await db.templateZone.findMany({ where: { templateId } })).map((z) => z.x);
  /** Five saved versions, oldest first: 50, 40, 30, 20, 10 %. */
  const fiveVersions = async () => {
    for (const x of [50, 40, 30, 20, 10]) await save(x);
    const rows = await history();
    expect(rows.map((v: any) => v.zones[0].x)).toEqual([50, 40, 30, 20, 10]);
    return rows.map((v) => v.id);
  };

  it('the reported steps: save 15 % naming the oldest, then restore it — the oldest survives, exactly five rows, the next-oldest left, and the restore returns the 50 % design', async () => {
    const [v1, v2] = await fiveVersions();
    await save(15, { keepVersionId: v1 });
    const after = await history();
    expect(after).toHaveLength(5);
    expect(after.map((v) => v.id)).toContain(v1);
    expect(after.map((v) => v.id)).not.toContain(v2);
    expect(await xsOf()).toEqual([50, 30, 20, 10, 15]);

    const restored = await ctrl.restoreVersion(req, templateId, v1, {
      expectedUpdatedAt: await revision(),
    });
    expect(restored.zones.map((z: any) => z.x)).toEqual([50]);
    expect(await liveX()).toEqual([50]);
    // The work saved first (15 %) is in History and can itself be restored.
    const kept = (await history()).find((v: any) => v.zones[0].x === 15)!;
    expect((await history()).length).toBeLessThanOrEqual(5);
    const back = await ctrl.restoreVersion(req, templateId, kept.id, {
      expectedUpdatedAt: await revision(),
    });
    expect(back.zones.map((z: any) => z.x)).toEqual([15]);
  });

  it('the same steps without keepVersionId (what an older editor sends) are the reported defect: the oldest is pushed out and its restore is a 404', async () => {
    const [v1] = await fiveVersions();
    await save(15);
    expect((await history()).map((v) => v.id)).not.toContain(v1);
    await expect(
      ctrl.restoreVersion(req, templateId, v1, {
        expectedUpdatedAt: await revision(),
      }),
    ).rejects.toMatchObject({
      response: { code: 'TEMPLATE_VERSION_NOT_FOUND' },
    });
    expect(await liveX()).toEqual([15]);
  });

  it('a save refused as stale writes no version and deletes none', async () => {
    const ids = await fiveVersions();
    const stale = new Date(Date.parse(await revision()) - 60_000).toISOString();
    await expect(
      ctrl.saveDocument(req, templateId, {
        ...body(15),
        keepVersionId: ids[0],
        expectedUpdatedAt: stale,
      }),
    ).rejects.toMatchObject({
      response: { code: 'TEMPLATE_STALE' },
    });
    expect((await history()).map((v) => v.id)).toEqual(ids);
    expect(await liveX()).toEqual([10]);
  });

  it('a restore refused as stale changes nothing: design, revision and history', async () => {
    const ids = await fiveVersions();
    await db.templateZone.updateMany({
      where: { templateId },
      data: { x: 77 },
    }); // drift: a safety copy would be due
    const before = await revision();
    const stale = new Date(Date.parse(before) - 60_000).toISOString();
    await expect(
      ctrl.restoreVersion(req, templateId, ids[0], {
        expectedUpdatedAt: stale,
      }),
    ).rejects.toMatchObject({
      response: { code: 'TEMPLATE_STALE' },
    });
    expect((await history()).map((v) => v.id)).toEqual(ids);
    expect(await liveX()).toEqual([77]);
    expect(await revision()).toBe(before);
  });

  it("a fault inside the version write's transaction leaves the history exactly as it was, and the save itself still stands (best-effort)", async () => {
    const ids = await fiveVersions();
    const faulty = await compile(
      withFaultInTransaction(db, 'templateVersion', 'deleteMany'),
    );
    const res = await save(15, {}, faulty);
    expect(res.zones.map((z: any) => z.x)).toEqual([15]); // the save answered with the saved design
    expect(await liveX()).toEqual([15]);
    // The create ran before the fault and was rolled back with it.
    expect((await history()).map((v) => v.id)).toEqual(ids);
  });

  it('a fault inside the restore transaction (after its safety copy and the zone delete) leaves design and history untouched', async () => {
    const ids = await fiveVersions();
    await db.templateZone.updateMany({
      where: { templateId },
      data: { x: 77 },
    }); // drift: the safety copy IS written first
    const before = await revision();
    const faulty = await compile(
      withFaultInTransaction(db, 'templateZone', 'create'),
    );
    await expect(
      faulty.restoreVersion(req, templateId, ids[0], {
        expectedUpdatedAt: before,
      }),
    ).rejects.toThrow(/forced fault/);
    expect((await history()).map((v) => v.id)).toEqual(ids);
    expect(await liveX()).toEqual([77]);
    expect(await revision()).toBe(before);
  });

  it("restore's own safety copy spares the version being restored: restoring the oldest after a drift keeps it, and the drifted design", async () => {
    const [v1, v2] = await fiveVersions();
    await db.templateZone.updateMany({
      where: { templateId },
      data: { x: 77 },
    });
    const restored = await ctrl.restoreVersion(req, templateId, v1, {
      expectedUpdatedAt: await revision(),
    });
    expect(restored.zones.map((z: any) => z.x)).toEqual([50]);
    const ids = (await history()).map((v) => v.id);
    expect(ids).toHaveLength(5);
    expect(ids).toContain(v1);
    expect(ids).not.toContain(v2);
    expect(await xsOf()).toContain(77);
    const audit = await db.auditLog.findFirst({
      where: { tenantId, action: 'TEMPLATE_UPDATED' },
      orderBy: { createdAt: 'desc' },
    });
    expect(JSON.parse(audit!.details as string)).toMatchObject({
      via: 'version-restore',
      safetySnapshot: true,
    });
  });

  it.each([
    ['another template of the same tenant', false],
    ['a template of another tenant', true],
  ])(
    'a keepVersionId naming a version of %s is ignored (ordinary retention), and that row is untouched',
    async (_label, otherTenant) => {
      const ids = await fiveVersions();
      const owner = otherTenant ? otherTenantId : tenantId;
      const other = await newTemplate(owner, 'Elsewhere');
      let otherUser = userId;
      if (otherTenant) {
        otherUser = randomUUID();
        await db.user.create({
          data: {
            id: otherUser,
            tenantId: owner,
            email: `${otherUser}@example.test`,
            passwordHash: 'scratch-only-placeholder',
            role: AppRole.SCHOOL_ADMIN,
          },
        });
      }
      const otherReq = {
        user: { id: otherUser, tenantId: owner, role: AppRole.SCHOOL_ADMIN },
      };
      await save(33, {}, ctrl, other.id, otherReq);
      const [foreign] = await history(other.id);
      await save(15, { keepVersionId: foreign.id });
      expect((await history()).map((v) => v.id)).toEqual([
        ...ids.slice(1),
        expect.any(String),
      ]);
      const untouched = await db.templateVersion.findUnique({
        where: { id: foreign.id },
      });
      expect(untouched).toMatchObject({
        templateId: other.id,
        tenantId: owner,
      });
      expect((untouched!.zones as any)[0].x).toBe(33);
    },
  );

  it('five identical saves add at most one version and never remove a different one', async () => {
    const ids = await fiveVersions();
    for (let i = 0; i < 5; i++) await save(12);
    const after = (await history()).map((v) => v.id);
    expect(after).toHaveLength(5);
    expect(after.slice(0, 4)).toEqual(ids.slice(1));
    expect(await xsOf()).toEqual([40, 30, 20, 10, 12]);
    // And five saves of what is already the newest version add nothing at all.
    for (let i = 0; i < 5; i++) await save(12);
    expect((await history()).map((v) => v.id)).toEqual(after);
  });

  // 2026-12-15 (defect found in review) — History → restore version 3 · edit ·
  // Undo · Save sent version 3's design back, and the API kept a second copy
  // of it, pushing the oldest real save out.
  it('restore version 3 then save that same design back: no second copy, nothing pushed out', async () => {
    const ids = await fiveVersions();
    await ctrl.restoreVersion(req, templateId, ids[2], {
      expectedUpdatedAt: await revision(),
    });
    expect(await liveX()).toEqual([30]);
    await save(30);
    expect((await history()).map((v) => v.id)).toEqual(ids);
    expect(await liveX()).toEqual([30]);
  });

  it('after restoring version 3, a real change is a real version (the oldest goes)', async () => {
    const ids = await fiveVersions();
    await ctrl.restoreVersion(req, templateId, ids[2], {
      expectedUpdatedAt: await revision(),
    });
    await save(33);
    expect(await xsOf()).toEqual([40, 30, 20, 10, 33]);
    // …and saving 30 % again now is a real save too: the live design is 33 %,
    // not restored from anything.
    await save(30);
    expect(await xsOf()).toEqual([30, 20, 10, 33, 30]);
  });

  it('a save equal to an OLDER version the live design was not restored from is a real save (A, B, A)', async () => {
    await fiveVersions();
    await save(30);
    expect(await xsOf()).toEqual([40, 30, 20, 10, 30]);
  });

  it("a restore's safety copy is not written when the live design is the version it was restored from", async () => {
    const ids = await fiveVersions();
    await ctrl.restoreVersion(req, templateId, ids[2], {
      expectedUpdatedAt: await revision(),
    });
    await ctrl.restoreVersion(req, templateId, ids[0], {
      expectedUpdatedAt: await revision(),
    });
    expect(await liveX()).toEqual([50]);
    expect((await history()).map((v) => v.id)).toEqual(ids);
  });

  it('two saves racing at the limit (both naming the oldest) end with at most five rows and the oldest present — fifteen repetitions', async () => {
    await fiveVersions();
    // Repeated, because a race is timing: without the row lock a single
    // attempt ended with six rows only some of the time.
    for (let attempt = 0; attempt < 15; attempt++) {
      const oldest = (await history())[0].id;
      const at = await revision();
      // Overwrite-style (unguarded) so both commit; the version writes then race.
      const results = await Promise.allSettled([
        ctrl.saveDocument(req, templateId, {
          ...body(attempt * 2),
          keepVersionId: oldest,
        }),
        ctrl.saveDocument(req, templateId, {
          ...body(1 + attempt * 2),
          keepVersionId: oldest,
        }),
      ]);
      expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled']);
      expect(at).not.toBe(await revision());
      const ids = (await history()).map((v) => v.id);
      expect(ids.length).toBeLessThanOrEqual(5);
      expect(ids).toContain(oldest);
    }
  });
});
