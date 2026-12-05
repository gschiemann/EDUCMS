/**
 * The alert-targeting WORLD — one stateful in-memory store driven by the REAL
 * emergency controller and read by the REAL manifest handler.
 *
 * Extracted verbatim from emergency.targeting.spec.ts on 2026-10-10 so the
 * drill suite (emergency.drill.spec.ts) can prove its precedence rules
 * against the same fixture — see that spec's header for the tree. Not a
 * spec itself (no `.spec.` in the name), so Jest never runs it directly.
 *
 * FIXTURE
 *   district ─┬─ school   gym-1, gym-2 (group GYM) · lobby · office
 *             │           front (group FRONT) + back (its second face, NO group)
 *             └─ sibling  sib-1 (group SIB)
 *   district-1 sits on the district itself.
 *   other      other-1 (group OTHER)
 *   stray      a screen of `other` whose screenGroupId still points at GYM.
 *
 * 2026-10-10 additions, all inert for the targeting suite: `playlists` (a
 * map of id → { tenantId, items[] } that `playlist.findUnique/findFirst` and
 * `playlistItem.count` read — empty by default, so the manifest still falls
 * back to the system-default board exactly as before) and `emergencyIsDrill`
 * on `tenant.updateMany`'s where-clause (the drill all-clear's compare-and-set).
 *
 * 2026-11-21 (EMG-01), inert for every suite that names only an id: the
 * tenant writes honour `emergencyAlertId` / `emergencyStatus` / `OR` in their
 * where-clause (the tenant all-clear's compare-and-set), and `tenant.update`
 * on an existing row that the filter does not match throws P2025, as Prisma
 * does.
 *
 * 2026-12-02, inert for every suite that names only an id: the tenant writes
 * honour `emergencyStackRev` in their where-clause and `{ increment }` in
 * their data, and store Prisma's JSON null sentinels as NULL.
 */
import { Prisma } from '@cms/database';
import { EmergencyController } from './emergency.controller';
import { ScreensController } from '../screens/screens.controller';
import { resolveEmergencyRev, type EmergencyRevRefusal } from '../screens/emergency-rev';
import { confirmTenantWideAlert } from '../screens/tenant-emergency-state';

export const DISTRICT = 'district';
export const SCHOOL = 'school';
export const SIBLING = 'sibling';
export const OTHER = 'other';

export const GYM = 'group-gym';
export const FRONT_GROUP = 'group-front';
export const SIB_GROUP = 'group-sib';
export const OTHER_GROUP = 'group-other';

export type Row = Record<string, any>;

export function tenantRow(id: string, parentId: string | null, extra: Row = {}): Row {
  return {
    id,
    name: `${id} name`,
    parentId,
    archivedAt: null,
    emergencyStatus: 'INACTIVE',
    emergencyType: null,
    emergencyPlaylistId: null,
    emergencyPortraitPlaylistId: null,
    locationBasedEmergencyEnabled: false,
    ...extra,
  };
}

export function screenRow(id: string, tenantId: string, extra: Row = {}): Row {
  return {
    id,
    tenantId,
    name: `${id} name`,
    screenGroupId: null,
    status: 'ONLINE',
    resolution: '1920x1080',
    canvasW: null,
    canvasH: null,
    repeats: 1,
    config: null,
    activeBoardGameId: null,
    faceOfScreenId: null,
    faceIndex: null,
    faceContentMode: null,
    ...extra,
  };
}

export const idMatches = (value: any, clause: any): boolean => {
  if (clause === undefined) return true;
  if (clause === null) return value === null || value === undefined;
  if (clause && typeof clause === 'object') {
    if (Array.isArray(clause.in)) return clause.in.includes(value);
    if ('not' in clause) return value !== clause.not;
  }
  return value === clause;
};

export function makeWorld() {
  const tenants = new Map<string, Row>(
    [
      tenantRow(DISTRICT, null),
      tenantRow(SCHOOL, DISTRICT),
      tenantRow(SIBLING, DISTRICT),
      tenantRow(OTHER, null),
    ].map((t) => [t.id, t]),
  );
  const groups = new Map<string, Row>(
    [
      { id: GYM, tenantId: SCHOOL, name: 'Gym' },
      { id: FRONT_GROUP, tenantId: SCHOOL, name: 'Front entrance' },
      { id: SIB_GROUP, tenantId: SIBLING, name: 'Sibling hall' },
      { id: OTHER_GROUP, tenantId: OTHER, name: 'Other hall' },
    ].map((g) => [g.id, g]),
  );
  const screens = new Map<string, Row>(
    [
      screenRow('gym-1', SCHOOL, { screenGroupId: GYM }),
      screenRow('gym-2', SCHOOL, { screenGroupId: GYM, resolution: '1080x1920' }),
      screenRow('lobby', SCHOOL, { location: 'Main entrance' }),
      screenRow('office', SCHOOL),
      screenRow('front', SCHOOL, { screenGroupId: FRONT_GROUP }),
      // The back side of `front`. Created in the front's group; the front was
      // later moved, the back was not — group membership is per row.
      screenRow('back', SCHOOL, { faceOfScreenId: 'front', faceIndex: 1, faceContentMode: 'MIRROR' }),
      screenRow('sib-1', SIBLING, { screenGroupId: SIB_GROUP }),
      screenRow('district-1', DISTRICT),
      screenRow('other-1', OTHER, { screenGroupId: OTHER_GROUP }),
      screenRow('stray', OTHER, { screenGroupId: GYM }),
    ].map((s) => [s.id, s]),
  );
  const overrides = new Map<string, Row>();
  // 2026-10-10 — playlists the manifest can resolve (empty by default).
  const playlists = new Map<string, { id: string; tenantId: string; name: string; items: Row[] }>();
  const auditLogs: Row[] = [];
  const published: string[] = [];
  let overrideSeq = 0;

  const screenMatches = (row: Row, where: any): boolean => {
    if (!where) return true;
    if (where.tenantId !== undefined && !idMatches(row.tenantId, where.tenantId)) return false;
    if (where.id !== undefined && !idMatches(row.id, where.id)) return false;
    if (where.screenGroupId !== undefined && !idMatches(row.screenGroupId, where.screenGroupId)) return false;
    if (where.faceOfScreenId !== undefined && !idMatches(row.faceOfScreenId, where.faceOfScreenId)) return false;
    if (Array.isArray(where.OR) && !where.OR.some((c: any) => screenMatches(row, c))) return false;
    return true;
  };

  const tenantMatches = (t: Row, where: any): boolean => {
    if (!where) return true;
    if (where.id !== undefined && !idMatches(t.id, where.id)) return false;
    if (where.emergencyIsDrill !== undefined && (t.emergencyIsDrill === true) !== where.emergencyIsDrill) return false;
    if (where.emergencyAlertId !== undefined && !idMatches(t.emergencyAlertId ?? null, where.emergencyAlertId)) return false;
    if (where.emergencyStatus !== undefined && !idMatches(t.emergencyStatus, where.emergencyStatus)) return false;
    // 2026-12-02 — the alert stack's revision (a column default of 0).
    if (where.emergencyStackRev !== undefined && (t.emergencyStackRev ?? 0) !== where.emergencyStackRev) return false;
    if (Array.isArray(where.OR) && !where.OR.some((c: any) => tenantMatches(t, c))) return false;
    return true;
  };
  // A write as Postgres stores it: `{ increment }` adds, Prisma's DbNull /
  // JsonNull sentinels are NULL.
  const applyTenantData = (t: Row, data: any) => {
    for (const [k, v] of Object.entries(data ?? {})) {
      if (v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date) && 'increment' in (v as any)) {
        t[k] = (t[k] ?? 0) + (v as any).increment;
      } else if (v === Prisma.DbNull || v === Prisma.JsonNull) {
        t[k] = null;
      } else {
        t[k] = v;
      }
    }
  };

  const overrideMatches = (row: Row, where: any): boolean => {
    if (!where) return true;
    if (where.tenantId !== undefined && !idMatches(row.tenantId, where.tenantId)) return false;
    if (where.screenId !== undefined && !idMatches(row.screenId, where.screenId)) return false;
    if (where.alertId !== undefined && !idMatches(row.alertId ?? null, where.alertId)) return false;
    if (where.scopeType !== undefined && !idMatches(row.scopeType ?? null, where.scopeType)) return false;
    if (where.triggeredAt !== undefined) {
      const a = row.triggeredAt instanceof Date ? row.triggeredAt.getTime() : NaN;
      const b = where.triggeredAt instanceof Date ? where.triggeredAt.getTime() : NaN;
      if (a !== b) return false;
    }
    if (Array.isArray(where.OR) && !where.OR.some((c: any) => overrideMatches(row, c))) return false;
    return true;
  };

  // `tenant.findMany`'s where-clause. 2026-12-04: `OR` too (the trigger's
  // walk reads the root's row with its first level).
  const tenantListed = (t: Row, where: any): boolean => {
    if (where?.parentId !== undefined && !idMatches(t.parentId, where.parentId)) return false;
    if (where?.id !== undefined && !idMatches(t.id, where.id)) return false;
    if (where?.archivedAt === null && t.archivedAt !== null) return false;
    // "Live alerts always win" (2026-10-10): the tenants in a drill.
    if (where?.emergencyIsDrill !== undefined && (t.emergencyIsDrill === true) !== where.emergencyIsDrill) return false;
    if (Array.isArray(where?.OR) && !where.OR.some((c: any) => tenantListed(t, c))) return false;
    return true;
  };

  const client: any = {
    tenant: {
      findUnique: jest.fn(async ({ where }: any) => {
        const t = tenants.get(where.id);
        return t ? { ...t } : null;
      }),
      findMany: jest.fn(async ({ where }: any) =>
        [...tenants.values()]
          .filter((t) => tenantListed(t, where))
          .map((t) => ({ ...t })),
      ),
      update: jest.fn(async ({ where, data }: any) => {
        const t = tenants.get(where.id);
        // EMG-01 — a compare-and-set that matches no row is P2025, as in Prisma.
        if (t && !tenantMatches(t, where)) {
          throw Object.assign(new Error('Record to update not found.'), { code: 'P2025' });
        }
        if (t) applyTenantData(t, data);
        return t;
      }),
      updateMany: jest.fn(async ({ where, data }: any) => {
        let count = 0;
        for (const t of tenants.values()) {
          // The drill all-clear's compare-and-set (2026-10-10) and the tenant
          // all-clear's alert-identity guard (EMG-01).
          if (!tenantMatches(t, where)) continue;
          applyTenantData(t, data);
          count++;
        }
        return { count };
      }),
    },
    screenGroup: {
      findUnique: jest.fn(async ({ where }: any) => {
        const g = groups.get(where.id);
        return g ? { ...g } : null;
      }),
      findFirst: jest.fn(async ({ where }: any) => {
        const g = groups.get(where.id);
        if (!g) return null;
        if (where.tenantId !== undefined && !idMatches(g.tenantId, where.tenantId)) return null;
        return { ...g };
      }),
      findMany: jest.fn(async ({ where }: any = {}) =>
        [...groups.values()]
          .filter((g) => idMatches(g.tenantId, where?.tenantId))
          .filter((g) => idMatches(g.id, where?.id))
          .map((g) => ({ ...g })),
      ),
    },
    screen: {
      findUnique: jest.fn(async ({ where }: any) => {
        const s = screens.get(where.id);
        if (!s) return null;
        return { ...s, screenGroup: null, tenant: { name: tenants.get(s.tenantId)?.name ?? null } };
      }),
      findFirst: jest.fn(async ({ where }: any) => {
        const s = [...screens.values()].find((r) => screenMatches(r, where));
        return s ? { ...s } : null;
      }),
      findMany: jest.fn(async ({ where }: any = {}) =>
        [...screens.values()].filter((s) => screenMatches(s, where)).map((s) => ({ ...s })),
      ),
      update: jest.fn(async () => ({})),
      count: jest.fn(async ({ where }: any = {}) =>
        [...screens.values()].filter((s) => screenMatches(s, where)).length,
      ),
    },
    screenEmergencyOverride: {
      findUnique: jest.fn(async ({ where }: any) => {
        const o = overrides.get(where.screenId);
        return o ? { ...o } : null;
      }),
      findFirst: jest.fn(async ({ where }: any = {}) => {
        const o = [...overrides.values()].find((r) => overrideMatches(r, where));
        return o ? { ...o } : null;
      }),
      findMany: jest.fn(async ({ where }: any = {}) =>
        [...overrides.values()].filter((r) => overrideMatches(r, where)).map((r) => ({ ...r })),
      ),
      upsert: jest.fn(async ({ where, create, update }: any) => {
        const existing = overrides.get(where.screenId);
        const row = existing
          ? { ...existing, ...update }
          : { id: `ovrow-${++overrideSeq}`, triggeredAt: new Date(), ...create, screenId: where.screenId };
        overrides.set(where.screenId, row);
        return { ...row };
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const existing = overrides.get(where.screenId);
        if (!existing) throw new Error(`no override row for ${where.screenId}`);
        const row = { ...existing, ...data };
        overrides.set(where.screenId, row);
        return { ...row };
      }),
      updateMany: jest.fn(async ({ where, data }: any) => {
        let count = 0;
        for (const [screenId, row] of [...overrides.entries()]) {
          if (!overrideMatches(row, where)) continue;
          overrides.set(screenId, { ...row, ...data });
          count++;
        }
        return { count };
      }),
      delete: jest.fn(async ({ where }: any) => {
        const existing = overrides.get(where.screenId);
        overrides.delete(where.screenId);
        return existing;
      }),
      deleteMany: jest.fn(async ({ where }: any = {}) => {
        let count = 0;
        for (const [screenId, row] of [...overrides.entries()]) {
          if (!overrideMatches(row, where)) continue;
          overrides.delete(screenId);
          count++;
        }
        return { count };
      }),
    },
    playlist: {
      findFirst: jest.fn(async ({ where }: any = {}) => {
        const pl = where?.id ? playlists.get(where.id) : undefined;
        if (!pl) return null;
        if (where?.tenantId !== undefined && !idMatches(pl.tenantId, where.tenantId)) return null;
        return { id: pl.id, tenantId: pl.tenantId, name: pl.name };
      }),
      findUnique: jest.fn(async ({ where }: any) => {
        const pl = playlists.get(where.id);
        if (!pl) return null;
        return { id: pl.id, tenantId: pl.tenantId, name: pl.name, items: pl.items.map((i) => ({ ...i })) };
      }),
    },
    playlistItem: {
      count: jest.fn(async ({ where }: any = {}) => {
        let n = 0;
        for (const pl of playlists.values()) {
          if (!idMatches(pl.id, where?.playlistId)) continue;
          n += pl.items.length;
        }
        return n;
      }),
    },
    auditLog: {
      create: jest.fn(async ({ data }: any) => {
        auditLogs.push({ ...data, createdAt: new Date(Date.now() + auditLogs.length) });
        return data;
      }),
      // The "ended by a live alert" pass reads the tenant-wide drill's own id
      // back from its trigger row (2026-10-10). Newest first, like Prisma.
      findFirst: jest.fn(async ({ where }: any = {}) => {
        const rows = auditLogs
          .filter((a) => idMatches(a.tenantId, where?.tenantId))
          .filter((a) => idMatches(a.action, where?.action))
          .filter((a) => idMatches(a.targetType, where?.targetType));
        const row = rows[rows.length - 1];
        return row ? { details: row.details } : null;
      }),
    },
    emergencyMessage: {
      create: jest.fn(async ({ data }: any) => data),
      findMany: jest.fn(async () => []),
    },
    schedule: { findMany: jest.fn(async () => []), findFirst: jest.fn(async () => null) },
    game: { findFirst: jest.fn(async () => null) },
    displaySchedule: { findMany: jest.fn(async () => []) },
    displayVendorRecipe: { findMany: jest.fn(async () => []) },
    $transaction: jest.fn(async (ops: any) => {
      if (typeof ops === 'function') return ops(client);
      const out: any[] = [];
      // Prisma runs an array transaction's statements in order.
      for (const op of ops) out.push(await op);
      return out;
    }),
  };
  const prisma: any = { client };

  const redis: any = {
    publish: jest.fn(async (channel: string) => {
      published.push(channel);
      return true;
    }),
    isConnected: () => false,
    getString: jest.fn(async () => null),
    setString: jest.fn(async () => true),
    delKey: jest.fn(async () => true),
  };

  const emergency = new EmergencyController(
    redis,
    prisma,
    { signMessage: jest.fn((type: string, payload: any) => ({ type, payload, signature: 'sig', timestamp: Date.now() })) } as any,
    { dispatch: jest.fn() } as any,
    { driveStatusLampForEmergency: jest.fn(async () => ({ touched: 0 })) } as any,
  );
  const screensController = new ScreensController(prisma, redis, {} as any, {} as any, {} as any, {} as any);

  async function manifest(screenId: string): Promise<any> {
    let body: any = null;
    const res: any = {
      setHeader: jest.fn(),
      status: jest.fn(() => res),
      json: jest.fn((payload: any) => {
        body = payload;
        return res;
      }),
      send: jest.fn(() => res),
      end: jest.fn(() => res),
    };
    await screensController.getManifest(screenId, { headers: {} } as any, res);
    return body;
  }

  async function isEmergency(screenId: string): Promise<boolean> {
    return (await manifest(screenId))?.isEmergency === true;
  }

  /** Every descriptor `rev` refused, in order (2026-11-01). */
  const revRefusals: EmergencyRevRefusal[] = [];

  /**
   * The revision answer exactly as the endpoint's post-304 pass computes it:
   * WITH the database confirmation, read through the manifest's own tenant
   * read against this world's store (2026-11-01 — before then this called
   * with no deps at all, and a descriptor rode on Redis's word alone).
   */
  async function rev(screenId: string) {
    return resolveEmergencyRev(
      {
        redis,
        confirmTenantAlert: (tenantId: string) => confirmTenantWideAlert(client.tenant, tenantId),
        onDescriptorRefused: (refusal) => {
          revRefusals.push(refusal);
        },
      },
      screenId,
      screens.get(screenId)!.tenantId,
    );
  }

  /** Register a playlist the manifest can resolve; `itemCount` 0 = an empty (lazily created) bucket. */
  function addPlaylist(id: string, tenantId: string, itemCount: number, name = `${id} name`) {
    const items: Row[] = [];
    for (let i = 0; i < itemCount; i++) {
      items.push({
        id: `${id}-item-${i}`,
        assetId: `${id}-asset-${i}`,
        durationMs: 10_000,
        sequenceOrder: i,
        transitionType: 'FADE',
        asset: { id: `${id}-asset-${i}`, fileUrl: `https://cdn.test/${id}/${i}.jpg`, fileHash: null, mimeType: 'image/jpeg' },
      });
    }
    playlists.set(id, { id, tenantId, name, items });
  }

  return { tenants, groups, screens, overrides, playlists, addPlaylist, auditLogs, published, client, redis, emergency, manifest, isEmergency, rev, revRefusals };
}

export const SCHOOL_IDS = ['gym-1', 'gym-2', 'lobby', 'office', 'front', 'back'];
export const OUTSIDE_SCHOOL = ['sib-1', 'district-1', 'other-1', 'stray'];
export const EVERY_SCREEN = [...SCHOOL_IDS, ...OUTSIDE_SCHOOL];

export const schoolAdmin = { user: { id: 'u-school', role: 'SCHOOL_ADMIN', tenantId: SCHOOL } };
export const districtAdmin = { user: { id: 'u-district', role: 'DISTRICT_ADMIN', tenantId: DISTRICT } };
// A delegated staffer: no admin role, `canTriggerPanic` granted. The RBAC
// guard admits them on @AllowPanicBypass routes; the controller's scope rule
// must then confine them to their OWN tenant like any non-district caller.
export const delegatedStaff = { user: { id: 'u-staff', role: 'CONTRIBUTOR', tenantId: SCHOOL, canTriggerPanic: true } };

export const trigger = (scopeType: 'tenant' | 'group' | 'device', scopeId: string, type = 'lockdown', overrideId?: string) =>
  ({
    scopeType,
    scopeId,
    overridePayload: { type, severity: 'CRITICAL', ...(overrideId ? { overrideId } : {}) },
  }) as any;

export const clear = (scopeType: 'tenant' | 'group' | 'device', scopeId: string) => ({ scopeType, scopeId }) as any;

export async function emergencyMap(w: ReturnType<typeof makeWorld>, ids: string[] = EVERY_SCREEN) {
  const out: Record<string, boolean> = {};
  for (const id of ids) out[id] = await w.isEmergency(id);
  return out;
}

export const only = (lit: string[], ids: string[] = EVERY_SCREEN) =>
  Object.fromEntries(ids.map((id) => [id, lit.includes(id)]));

/**
 * Prisma statements are lazy (they run when awaited or when `$transaction`
 * runs them) and an array `$transaction` is all-or-nothing. The world runs a
 * write the moment it is built; this makes the emergency writes lazy and a
 * batch roll back on failure, so a race is judged by the semantics production
 * has (proved against Postgres for EMG-01). Opt-in per test. Moved
 * here from emergency.alert-identity.spec.ts on 2026-12-02 so the
 * district/school stacking spec can use it too.
 */
export function makeWritesLazyAndTransactional(w: ReturnType<typeof makeWorld>) {
  const models: Array<[any, string[]]> = [
    [w.client.tenant, ['update', 'updateMany']],
    [w.client.auditLog, ['create']],
    [
      w.client.screenEmergencyOverride,
      ['upsert', 'update', 'updateMany', 'delete', 'deleteMany'],
    ],
  ];
  for (const [model, methods] of models) {
    for (const m of methods) {
      const eager = model[m];
      model[m] = (...args: any[]) => {
        let p: Promise<any> | null = null;
        const run = () => (p ??= eager(...args));
        return {
          then: (a: any, b: any) => run().then(a, b),
          catch: (b: any) => run().catch(b),
          finally: (f: any) => run().finally(f),
        };
      };
    }
  }
  w.client.$transaction = async (ops: any) => {
    if (typeof ops === 'function') return ops(w.client);
    const tenants = new Map([...w.tenants].map(([k, v]) => [k, { ...v }]));
    const overrides = new Map([...w.overrides].map(([k, v]) => [k, { ...v }]));
    const auditLen = w.auditLogs.length;
    try {
      const out: any[] = [];
      for (const op of ops) out.push(await op);
      return out;
    } catch (e) {
      w.tenants.clear();
      for (const [k, v] of tenants) w.tenants.set(k, v);
      w.overrides.clear();
      for (const [k, v] of overrides) w.overrides.set(k, v);
      w.auditLogs.length = auditLen;
      throw e;
    }
  };
}
