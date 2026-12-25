/**
 * Version history never loses the version the operator asked for, and a save
 * that changes nothing costs nothing (2026-12-14, owner-reported defects).
 *
 * 1. "Save, then restore" on the OLDEST of five versions: the save's own
 *    version used to push the selected one out of the five kept, and the
 *    restore then answered 404 TEMPLATE_VERSION_NOT_FOUND.
 * 2. Saving the same design again and again used to add a version every time,
 *    until the five real versions were gone and History held five copies.
 *
 * The fake below keeps the history as rows (in memory), so these tests read
 * what is LEFT in the history, not which calls were made. The real-database
 * proof (atomicity, races, the stale refusals) is
 * version-history-keeps-asked-for.postgres.spec.ts.
 */
import { Test, TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { HttpStatus } from '@nestjs/common';
import { AppRole } from '@cms/database';
import { TemplatesController } from './templates.controller';
import { PrismaService } from '../prisma/prisma.service';
import { AiService } from '../ai/ai.service';
import { BrandingScraperService } from '../branding/branding-scraper.service';
import { SupabaseStorageService } from '../storage/supabase-storage.service';
import { RedisService } from '../realtime/redis.service';
import {
  versionIdsToEvict,
  snapshotMatchesLiveState,
  stateHeldByHistory,
  versionRestoredFrom,
} from './version-snapshot';

type Row = {
  id: string;
  templateId: string;
  tenantId: string;
  zones: any;
  meta: any;
  createdAt: Date;
  byUserId: string | null;
};

const req = { user: { id: 'u1', tenantId: 't1', role: AppRole.SCHOOL_ADMIN } };
const clockZone = (x: number, extra: Record<string, unknown> = {}) => ({
  name: 'Clock',
  widgetType: 'CLOCK',
  x,
  y: 10,
  width: 20,
  height: 10,
  zIndex: 0,
  sortOrder: 0,
  defaultConfig: '{"format":"12h"}',
  touchAction: null,
  sceneId: null,
  locked: false,
  ...extra,
});
const META = {
  name: 'Lobby',
  description: '',
  screenWidth: 1920,
  screenHeight: 1080,
  bgColor: '#fff',
  bgGradient: null,
  bgImage: null,
  isTouchEnabled: false,
  idleResetMs: 60000,
};

function makeFakeDb() {
  let tick = 0;
  let zoneSeq = 0;
  const at = () => new Date(Date.UTC(2026, 11, 14, 9, 0, 0) + ++tick * 1000);
  const versions: Row[] = [];
  const template: any = {
    id: 'tpl1',
    tenantId: 't1',
    isSystem: false,
    updatedAt: at(),
    ...META,
    orientation: 'LANDSCAPE',
    zones: [] as any[],
    scenes: [] as any[],
  };
  const matches = (r: Row, where: any = {}) =>
    (where.id === undefined ||
      (typeof where.id === 'string'
        ? r.id === where.id
        : (where.id.in ?? []).includes(r.id))) &&
    (where.templateId === undefined || r.templateId === where.templateId) &&
    (where.tenantId === undefined || r.tenantId === where.tenantId);
  const newestFirst = (a: Row, b: Row) =>
    b.createdAt.getTime() - a.createdAt.getTime() || (b.id < a.id ? -1 : 1);
  const pick = (r: Row, select?: any) =>
    select
      ? Object.fromEntries(Object.keys(select).map((k) => [k, (r as any)[k]]))
      : { ...r };
  const readTemplate = () => ({
    ...template,
    zones: template.zones.map((z: any) => ({ ...z })),
    scenes: [...template.scenes],
  });

  const client: any = {
    template: {
      findFirst: jest.fn(async ({ where }: any) =>
        where.id === template.id && where.tenantId === template.tenantId
          ? readTemplate()
          : null,
      ),
      findUnique: jest.fn(async ({ where }: any) =>
        where.id === template.id ? readTemplate() : null,
      ),
      update: jest.fn(async ({ where, data }: any) => {
        if (
          where.updatedAt &&
          where.updatedAt.getTime() !== template.updatedAt.getTime()
        )
          throw Object.assign(new Error('gone'), { code: 'P2025' });
        Object.assign(template, data);
        return readTemplate();
      }),
    },
    templateZone: {
      deleteMany: jest.fn(async () => {
        const count = template.zones.length;
        template.zones = [];
        return { count };
      }),
      // Every save makes the zone rows again under NEW ids, as the database does.
      create: jest.fn(async ({ data }: any) => {
        const z = { id: `zone-${++zoneSeq}`, ...data };
        template.zones.push(z);
        return z;
      }),
    },
    templateScene: {
      findMany: jest.fn(async () => []),
      deleteMany: jest.fn(async () => ({ count: 0 })),
      updateMany: jest.fn(async () => ({ count: 0 })),
      create: jest.fn(async ({ data }: any) => data),
    },
    templateVersion: {
      create: jest.fn(async ({ data }: any) => {
        const row: Row = {
          id: `ver-new-${tick + 1}`,
          byUserId: null,
          ...data,
          createdAt: at(),
        };
        versions.push(row);
        return { id: row.id };
      }),
      findMany: jest.fn(async ({ where, skip = 0, take, select }: any) => {
        const rows = versions
          .filter((r) => matches(r, where))
          .sort(newestFirst)
          .slice(skip, take === undefined ? undefined : skip + take);
        return rows.map((r) => pick(r, select));
      }),
      findFirst: jest.fn(async ({ where, select }: any) => {
        const r = versions
          .filter((v) => matches(v, where))
          .sort(newestFirst)[0];
        return r ? pick(r, select) : null;
      }),
      deleteMany: jest.fn(async ({ where }: any) => {
        const before = versions.length;
        for (let i = versions.length - 1; i >= 0; i--)
          if (matches(versions[i], where)) versions.splice(i, 1);
        return { count: before - versions.length };
      }),
    },
    auditLog: { create: jest.fn(async () => ({})) },
    // The row lock snapshotVersion takes (a SELECT … FOR UPDATE).
    $queryRaw: jest.fn(async () => []),
    $transaction: jest.fn(async (opsOrFn: any) =>
      typeof opsOrFn === 'function' ? opsOrFn(client) : Promise.all(opsOrFn),
    ),
  };

  function seedVersion(id: string, x: number, over: Partial<Row> = {}) {
    versions.push({
      id,
      templateId: 'tpl1',
      tenantId: 't1',
      byUserId: 'u1',
      zones: [clockZone(x)],
      meta: { ...META, pages: [] },
      createdAt: at(),
      ...over,
    });
  }
  function setLive(x: number) {
    template.zones = [
      { id: `zone-${++zoneSeq}`, templateId: 'tpl1', ...clockZone(x) },
    ];
  }
  return { client, versions, template, seedVersion, setLive };
}

/** Five saved versions of the clock, oldest first: 50, 40, 30, 20, 10 %. The live design is the newest. */
function fiveVersions(db: ReturnType<typeof makeFakeDb>) {
  [50, 40, 30, 20, 10].forEach((x, i) => db.seedVersion(`v${i + 1}`, x));
  db.setLive(10);
}

const historyOf = (db: ReturnType<typeof makeFakeDb>, templateId = 'tpl1') =>
  db.versions
    .filter((v) => v.templateId === templateId)
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
const xs = (db: ReturnType<typeof makeFakeDb>) =>
  historyOf(db).map((v) => v.zones[0]?.x);
const ids = (db: ReturnType<typeof makeFakeDb>) =>
  historyOf(db).map((v) => v.id);

async function controllerFor(db: ReturnType<typeof makeFakeDb>) {
  const module: TestingModule = await Test.createTestingModule({
    controllers: [TemplatesController],
    providers: [
      { provide: PrismaService, useValue: { client: db.client } },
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

const doc = (x: number, extra: Record<string, unknown> = {}) => ({
  ...META,
  zones: [
    {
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
    },
  ],
  ...extra,
});

describe('"Save, then restore" keeps the version that was asked for', () => {
  it('five versions, save 15 % naming the oldest, then restore the oldest: it is still there, five rows, the next-oldest left, and the restore brings back 50 %', async () => {
    const db = makeFakeDb();
    fiveVersions(db);
    const ctrl = await controllerFor(db);

    await ctrl.saveDocument(
      req,
      'tpl1',
      doc(15, {
        keepVersionId: 'v1',
        expectedUpdatedAt: db.template.updatedAt.toISOString(),
      }) as any,
    );

    expect(historyOf(db)).toHaveLength(5);
    expect(ids(db)).toEqual([
      'v1',
      'v3',
      'v4',
      'v5',
      expect.stringMatching(/^ver-new/),
    ]);
    expect(xs(db)).toEqual([50, 30, 20, 10, 15]);

    const restored: any = await ctrl.restoreVersion(req, 'tpl1', 'v1', {
      expectedUpdatedAt: db.template.updatedAt.toISOString(),
    });
    expect(restored.zones[0].x).toBe(50);
    // The work saved first is still in History and can be restored.
    expect(xs(db)).toContain(15);
    expect(historyOf(db).length).toBeLessThanOrEqual(5);
  });

  it('keepVersionId never reaches the settings write or the audit row', async () => {
    const db = makeFakeDb();
    fiveVersions(db);
    const ctrl = await controllerFor(db);
    await ctrl.saveDocument(
      req,
      'tpl1',
      doc(15, { keepVersionId: 'v1' }) as any,
    );
    const settingsWrite = db.client.template.update.mock.calls[0][0];
    expect(settingsWrite.data).not.toHaveProperty('keepVersionId');
    const audit = JSON.parse(
      db.client.auditLog.create.mock.calls[0][0].data.details,
    );
    expect(audit.changedFields).not.toContain('keepVersionId');
  });

  it('without keepVersionId the save keeps the newest five (ordinary retention)', async () => {
    const db = makeFakeDb();
    fiveVersions(db);
    const ctrl = await controllerFor(db);
    await ctrl.saveDocument(req, 'tpl1', doc(15) as any);
    expect(ids(db).slice(0, 4)).toEqual(['v2', 'v3', 'v4', 'v5']);
    expect(historyOf(db)).toHaveLength(5);
  });

  it.each([
    ['another template', { templateId: 'tpl-other' }],
    ['another tenant', { tenantId: 't-other', templateId: 'tpl-other' }],
  ])(
    'a keepVersionId naming a version of %s is ignored, and that row is untouched',
    async (_label, over) => {
      const db = makeFakeDb();
      fiveVersions(db);
      db.seedVersion('foreign', 99, over as Partial<Row>);
      const ctrl = await controllerFor(db);
      await ctrl.saveDocument(
        req,
        'tpl1',
        doc(15, { keepVersionId: 'foreign' }) as any,
      );
      expect(ids(db).slice(0, 4)).toEqual(['v2', 'v3', 'v4', 'v5']);
      expect(historyOf(db)).toHaveLength(5);
      const foreign = db.versions.find((v) => v.id === 'foreign');
      expect(foreign).toBeTruthy();
      expect(foreign!.zones[0].x).toBe(99);
    },
  );

  it('a keepVersionId naming nothing is ignored: no error, never a sixth row', async () => {
    const db = makeFakeDb();
    fiveVersions(db);
    const ctrl = await controllerFor(db);
    await expect(
      ctrl.saveDocument(
        req,
        'tpl1',
        doc(15, { keepVersionId: 'no-such-version' }) as any,
      ),
    ).resolves.toBeTruthy();
    expect(historyOf(db)).toHaveLength(5);
    expect(ids(db)[0]).toBe('v2');
  });

  it("restore's own safety copy (the design had drifted from the newest version) never pushes out the version being restored", async () => {
    const db = makeFakeDb();
    fiveVersions(db);
    db.setLive(77); // changed outside a save (a brand apply, say): not in History
    const ctrl = await controllerFor(db);
    const restored: any = await ctrl.restoreVersion(req, 'tpl1', 'v1', {});
    expect(restored.zones[0].x).toBe(50);
    expect(ids(db)).toContain('v1');
    expect(xs(db)).toContain(77); // the drifted design is kept, so the restore can be undone
    expect(historyOf(db)).toHaveLength(5);
    expect(ids(db)).not.toContain('v2'); // the oldest one NOT asked for left
  });

  it('a restore of a version that is no longer in the history answers TEMPLATE_VERSION_NOT_FOUND and changes nothing', async () => {
    const db = makeFakeDb();
    fiveVersions(db);
    const ctrl = await controllerFor(db);
    const before = {
      ids: ids(db),
      x: db.template.zones[0].x,
      at: db.template.updatedAt,
    };
    await expect(
      ctrl.restoreVersion(req, 'tpl1', 'gone', {}),
    ).rejects.toMatchObject({
      status: HttpStatus.NOT_FOUND,
      response: { code: 'TEMPLATE_VERSION_NOT_FOUND' },
    });
    expect(ids(db)).toEqual(before.ids);
    expect(db.template.zones[0].x).toBe(before.x);
    expect(db.template.updatedAt).toBe(before.at);
  });
});

describe('a save that changes nothing costs nothing', () => {
  it('saving the same design five times adds at most one version and never removes a different one', async () => {
    const db = makeFakeDb();
    fiveVersions(db);
    const ctrl = await controllerFor(db);
    const original = ids(db);
    for (let i = 0; i < 5; i++)
      await ctrl.saveDocument(req, 'tpl1', doc(10) as any);
    // The live design equals the newest version (10 %), so not even one is added.
    expect(ids(db)).toEqual(original);
  });

  it('saving a changed design once and then the same again four times adds exactly one version', async () => {
    const db = makeFakeDb();
    fiveVersions(db);
    const ctrl = await controllerFor(db);
    for (let i = 0; i < 5; i++)
      await ctrl.saveDocument(req, 'tpl1', doc(12) as any);
    expect(xs(db)).toEqual([40, 30, 20, 10, 12]);
  });

  it('the legacy layout route (PUT :id/zones) follows the same rule', async () => {
    const db = makeFakeDb();
    fiveVersions(db);
    const ctrl = await controllerFor(db);
    const original = ids(db);
    for (let i = 0; i < 3; i++)
      await ctrl.replaceZones(req, 'tpl1', { zones: doc(10).zones } as any);
    expect(ids(db)).toEqual(original);
  });

  it('a change only to the lock is a change: it is recorded', async () => {
    const db = makeFakeDb();
    fiveVersions(db);
    const ctrl = await controllerFor(db);
    const locked = doc(10);
    locked.zones[0].locked = true;
    await ctrl.saveDocument(req, 'tpl1', locked as any);
    const newest = historyOf(db)[4];
    expect(newest.id).toMatch(/^ver-new/);
    expect(newest.zones[0].locked).toBe(true);
  });

  it('a change only to a setting a version records (the background) is a change: it is recorded', async () => {
    const db = makeFakeDb();
    fiveVersions(db);
    const ctrl = await controllerFor(db);
    await ctrl.saveDocument(
      req,
      'tpl1',
      doc(10, { bgColor: '#000000' }) as any,
    );
    expect(historyOf(db)[4].meta.bgColor).toBe('#000000');
  });
});

describe('the rules, as pure functions', () => {
  const six = ['n', 'a', 'b', 'c', 'd', 'oldest'];

  it('over the limit, the oldest leaves', () => {
    expect(versionIdsToEvict(six)).toEqual(['oldest']);
  });
  it('at or under the limit, nothing leaves (keepId or not)', () => {
    expect(versionIdsToEvict(six.slice(0, 5), 'n')).toEqual([]);
    expect(versionIdsToEvict([], 'x')).toEqual([]);
  });
  it('a named version that would leave stays; the oldest OTHER one leaves instead', () => {
    expect(versionIdsToEvict(six, 'oldest')).toEqual(['d']);
  });
  it('a named version already among the newest five changes nothing', () => {
    expect(versionIdsToEvict(six, 'b')).toEqual(['oldest']);
  });
  it('a name that is not in the list is ignored, and only listed ids are ever returned', () => {
    expect(versionIdsToEvict(six, 'elsewhere')).toEqual(['oldest']);
    expect(versionIdsToEvict(six, '')).toEqual(['oldest']);
    expect(versionIdsToEvict(six, null)).toEqual(['oldest']);
  });
  it('never keeps more than the limit, however far over the history is', () => {
    const nine = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
    expect(versionIdsToEvict(nine, '9')).toEqual(['5', '6', '7', '8']);
  });

  const meta = { ...META, pages: [] };
  it('zone ids and zone order do not make a design "changed"; the lock does', () => {
    const a = { ...clockZone(10), id: 'zone-a', sortOrder: 0 };
    const b = { ...clockZone(30), name: 'Other', id: 'zone-b', sortOrder: 0 };
    const newest = { zones: [a, b], meta };
    expect(
      snapshotMatchesLiveState(
        newest,
        // The same rows made again under new ids (a save re-creates them).
        [
          { ...b, id: 'new-1' },
          { ...a, id: 'new-2' },
        ] as Array<Record<string, unknown>>,
        meta,
      ),
    ).toBe(true);
    expect(
      snapshotMatchesLiveState(newest, [{ ...a, locked: true }, b], meta),
    ).toBe(false);
  });
  it('a version written before the lock existed reads as unlocked', () => {
    const old: Record<string, unknown> = { ...clockZone(10) };
    delete old.locked;
    expect(
      snapshotMatchesLiveState({ zones: [old], meta }, [clockZone(10)], meta),
    ).toBe(true);
  });
});

describe('a design restored from a version and saved back unchanged adds no copy (2026-12-15)', () => {
  const z = (x: number) => [
    {
      name: 'Clock',
      widgetType: 'CLOCK',
      x,
      y: 0,
      width: 10,
      height: 10,
      zIndex: 0,
      sortOrder: 0,
      defaultConfig: null,
      touchAction: null,
      sceneId: null,
    },
  ];
  const meta = { name: 'Lobby', pages: [] };
  const v = (x: number) => ({ zones: z(x), meta });
  const state = (x: number) => ({ zones: z(x), meta });
  const newestFirst = [v(10), v(20), v(30), v(40), v(50)];

  it('the restored-from version is read by state: the version the live design equals', () => {
    expect(versionRestoredFrom(newestFirst, state(30))).toBe(newestFirst[2]);
    expect(versionRestoredFrom(newestFirst, state(33))).toBeNull();
    expect(versionRestoredFrom(newestFirst, null)).toBeNull();
  });

  it('held: equal to the newest; equal to the version the live design was restored from', () => {
    expect(stateHeldByHistory(newestFirst, state(10))).toBe(true);
    expect(stateHeldByHistory(newestFirst, state(30), state(30))).toBe(true);
  });

  it('not held: a real change after a restore; an older version the live design was not restored from (A, B, A); no live design to read', () => {
    expect(stateHeldByHistory(newestFirst, state(33), state(30))).toBe(false);
    expect(stateHeldByHistory(newestFirst, state(30), state(10))).toBe(false);
    expect(stateHeldByHistory(newestFirst, state(30), state(33))).toBe(false);
    expect(stateHeldByHistory(newestFirst, state(30))).toBe(false);
  });
});
