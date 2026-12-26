/**
 * CC-2 (2026-06-27 launch beta) — a screen must NEVER silently go dark.
 *
 * Publishing a schedule deactivates the prior active one for the same
 * target; DELETING (or deactivating) that survivor previously left the
 * screen with ZERO active schedules → the manifest resolver returned an
 * empty playlist set → the physical screen went BLANK.
 *
 * These tests prove the go-dark fallback:
 *   - DELETE the active schedule on a target that has another (inactive)
 *     schedule → that other schedule is re-activated + an AUTO_REACTIVATED
 *     AuditLog row is written.
 *   - It picks the HIGHEST-priority candidate (startTime as tiebreak).
 *   - It does NOTHING when an active schedule already covers the target
 *     (idempotent) or when no other schedule exists (genuinely empty).
 *   - DEACTIVATE via /toggle gets the same protection.
 *   - PUT now honors isActive and routes a deactivation through the same
 *     fallback (no more /toggle-only inconsistency).
 *   - An Editor's draft that no admin approved is never the fallback
 *     (2026-12-26): waiting for review, rejected, or never sent.
 *   - Dates count (2026-12-26): something booked for later neither covers a
 *     screen now nor takes anything off it, a rule that is over is not brought
 *     back, and a screen its group still plays on is not dark.
 *   - A GROUP publish switched off the members' own rules too: when it goes and
 *     the group has no older rule, each dark member gets its own back
 *     (2026-12-26).
 *
 * Unit-level: the controller is constructed directly with a mocked Prisma
 * whose `$transaction` runs the callback against the same `tx` mocks, so we
 * can assert exactly which rows the fallback re-activated.
 */

import 'reflect-metadata';
import { AppRole } from '@cms/database';
import { SchedulesController } from './schedules.controller';

type Row = {
  id: string;
  tenantId: string;
  playlistId: string;
  screenId: string | null;
  screenGroupId: string | null;
  isActive: boolean;
  pendingMedia: boolean;
  priority: number;
  startTime: Date;
  endTime?: Date | null;
};

/**
 * Build a controller whose Prisma client is backed by an in-memory list of
 * Schedule rows. schedule.delete / update / findFirst all operate on `rows`
 * so the fallback's queries see the realistic post-delete state.
 */
function makeController(
  rows: Row[],
  submissions: Array<{ status: string; scheduleIds: string }> = [],
  stagedByEditor: string[] = [],
  groupOf: Record<string, string> = {},
) {
  const auditCreate = jest.fn().mockResolvedValue({});

  const scheduleClient = {
    findFirst: jest.fn(async ({ where, orderBy }: any) => {
      let matches = rows.filter((r) => matchWhere(r, where));
      if (orderBy) matches = sortByOrderBy(matches, orderBy);
      return matches[0] ?? null;
    }),
    findMany: jest.fn(async ({ where, orderBy }: any) =>
      sortByOrderBy(rows.filter((r) => matchWhere(r, where)), orderBy),
    ),
    delete: jest.fn(async ({ where }: any) => {
      const idx = rows.findIndex((r) => r.id === where.id);
      if (idx >= 0) rows.splice(idx, 1);
      return {};
    }),
    update: jest.fn(async ({ where, data }: any) => {
      const row = rows.find((r) => r.id === where.id);
      if (!row) throw new Error('row not found: ' + where.id);
      Object.assign(row, data);
      return { ...row };
    }),
    updateMany: jest.fn(async ({ where, data }: any) => {
      const hit = rows.filter((r) => matchWhere(r, where));
      hit.forEach((r) => Object.assign(r, data));
      return { count: hit.length };
    }),
  };
  // One recorder for both ways to write audit rows.
  const auditCreateMany = jest.fn(async ({ data }: any) => {
    data.forEach((d: any) => auditCreate({ data: d }));
    return { count: data.length };
  });

  const tx = {
    schedule: scheduleClient,
    screen: {
      findFirst: jest.fn(async ({ where }: any) => ({ screenGroupId: groupOf[where.id] ?? null })),
      findMany: jest.fn(async ({ where }: any) =>
        Object.keys(groupOf).filter((id) => groupOf[id] === where.screenGroupId).map((id) => ({ id })),
      ),
    },
    submission: {
      findMany: jest.fn(async ({ where }: any) =>
        submissions.filter((s) => where.OR.some((o: any) => s.scheduleIds.includes(o.scheduleIds.contains))),
      ),
    },
    auditLog: {
      create: auditCreate,
      createMany: auditCreateMany,
      findMany: jest.fn(async ({ where }: any) =>
        where.user.role === AppRole.CONTRIBUTOR
          ? stagedByEditor.filter((id) => where.targetId.in.includes(id)).map((targetId) => ({ targetId }))
          : [],
      ),
    },
  };

  const prisma: any = {
    client: {
      schedule: {
        // findFirst used by remove/toggle/update to load the target row
        // (with tenant scope) BEFORE the transaction.
        findFirst: jest.fn(async ({ where }: any) =>
          rows.find((r) => matchWhere(r, where)) ?? null,
        ),
        ...scheduleClient,
      },
      auditLog: { create: auditCreate },
      // Run the callback against the same tx mocks above.
      $transaction: jest.fn(async (cb: any) => cb(tx)),
      // Playlist/screen/group ownership checks (only used by update()).
      playlist: { findFirst: jest.fn().mockResolvedValue({ id: 'pl' }) },
      screen: { findFirst: jest.fn().mockResolvedValue({ id: 'scr' }) },
      screenGroup: { findFirst: jest.fn().mockResolvedValue({ id: 'grp' }) },
    },
  };
  const redis: any = { publish: jest.fn().mockResolvedValue(undefined) };
  const signer: any = { signMessage: jest.fn().mockReturnValue('signed') };
  const notify: any = { notify: jest.fn().mockResolvedValue({}) };

  const controller = new SchedulesController(prisma, redis, signer, notify);
  return { controller, rows, auditCreate, scheduleClient, tx };
}

// Minimal Prisma-where evaluator covering the shapes the controller uses:
//   { id, tenantId, isActive, screenId, screenGroupId }, { not }, { in }, OR
function matchWhere(r: Row, where: any): boolean {
  if (!where) return true;
  for (const [k, v] of Object.entries(where)) {
    if (k === 'OR') {
      if (!(v as any[]).some((w) => matchWhere(r, w))) return false;
      continue;
    }
    if (v && typeof v === 'object' && 'not' in (v as any)) {
      if ((r as any)[k] === (v as any).not) return false;
      continue;
    }
    if (v && typeof v === 'object' && 'in' in (v as any)) {
      if (!(v as any).in.includes((r as any)[k])) return false;
      continue;
    }
    if (v === undefined) continue;
    if ((r as any)[k] !== v) return false;
  }
  return true;
}

function sortByOrderBy(list: Row[], orderBy: any): Row[] {
  const clauses = Array.isArray(orderBy) ? orderBy : [orderBy];
  return [...list].sort((a, b) => {
    for (const clause of clauses) {
      const [field, dir] = Object.entries(clause)[0] as [keyof Row, 'asc' | 'desc'];
      const av = a[field] as any;
      const bv = b[field] as any;
      let cmp = 0;
      if (av instanceof Date && bv instanceof Date) cmp = av.getTime() - bv.getTime();
      else if (av < bv) cmp = -1;
      else if (av > bv) cmp = 1;
      if (cmp !== 0) return dir === 'desc' ? -cmp : cmp;
    }
    return 0;
  });
}

const adminReq = {
  user: { id: 'a1', userId: 'a1', role: AppRole.SCHOOL_ADMIN, tenantId: 't1' },
};

function row(over: Partial<Row> & Pick<Row, 'id'>): Row {
  return {
    tenantId: 't1',
    playlistId: 'pl-' + over.id,
    screenId: 'scr1',
    screenGroupId: null,
    isActive: false,
    pendingMedia: false,
    priority: 0,
    startTime: new Date('2026-06-01T00:00:00Z'),
    ...over,
  };
}

describe('CC-2 — delete the active schedule promotes another so the screen never goes dark', () => {
  it('reactivates the remaining inactive schedule on the same screen', async () => {
    const rows = [
      row({ id: 'live', isActive: true }),
      row({ id: 'prev', isActive: false, priority: 0 }),
    ];
    const { controller, auditCreate } = makeController(rows);

    await controller.remove(adminReq as any, 'live');

    // The deleted one is gone; the survivor is now ACTIVE.
    expect(rows.find((r) => r.id === 'live')).toBeUndefined();
    const prev = rows.find((r) => r.id === 'prev')!;
    expect(prev.isActive).toBe(true);

    // An AUTO_REACTIVATED audit row was written for the promoted schedule.
    const autoRow = auditCreate.mock.calls
      .map((c) => c[0].data)
      .find((d: any) => d.action === 'SCHEDULE_AUTO_REACTIVATED');
    expect(autoRow).toBeTruthy();
    expect(autoRow.targetId).toBe('prev');
    expect(JSON.parse(autoRow.details).removedScheduleId).toBe('live');
  });

  it('promotes the HIGHEST-priority candidate (startTime as tiebreak)', async () => {
    const rows = [
      row({ id: 'live', isActive: true }),
      row({ id: 'lowpri', isActive: false, priority: 1, startTime: new Date('2026-06-10T00:00:00Z') }),
      row({ id: 'hipri', isActive: false, priority: 5, startTime: new Date('2026-06-02T00:00:00Z') }),
    ];
    const { controller } = makeController(rows);

    await controller.remove(adminReq as any, 'live');

    expect(rows.find((r) => r.id === 'hipri')!.isActive).toBe(true);
    expect(rows.find((r) => r.id === 'lowpri')!.isActive).toBe(false);
  });

  it('does nothing when another active schedule already covers the screen', async () => {
    const rows = [
      row({ id: 'live', isActive: true }),
      row({ id: 'other-live', isActive: true }),
      row({ id: 'draft', isActive: false }),
    ];
    const { controller, auditCreate } = makeController(rows);

    await controller.remove(adminReq as any, 'live');

    // The other live schedule still covers the screen — the draft stays a draft.
    expect(rows.find((r) => r.id === 'draft')!.isActive).toBe(false);
    expect(
      auditCreate.mock.calls.some((c) => c[0].data.action === 'SCHEDULE_AUTO_REACTIVATED'),
    ).toBe(false);
  });

  it('does nothing when the screen genuinely has no other schedule', async () => {
    const rows = [row({ id: 'live', isActive: true })];
    const { controller, auditCreate } = makeController(rows);

    await controller.remove(adminReq as any, 'live');

    expect(rows.length).toBe(0);
    expect(
      auditCreate.mock.calls.some((c) => c[0].data.action === 'SCHEDULE_AUTO_REACTIVATED'),
    ).toBe(false);
  });

  it('does NOT promote a different target (cross-screen safety)', async () => {
    const rows = [
      row({ id: 'live', isActive: true, screenId: 'scrA' }),
      // An inactive schedule on a DIFFERENT screen must NOT be auto-promoted.
      row({ id: 'otherScreen', isActive: false, screenId: 'scrB' }),
    ];
    const { controller, auditCreate } = makeController(rows);

    await controller.remove(adminReq as any, 'live');

    expect(rows.find((r) => r.id === 'otherScreen')!.isActive).toBe(false);
    expect(
      auditCreate.mock.calls.some((c) => c[0].data.action === 'SCHEDULE_AUTO_REACTIVATED'),
    ).toBe(false);
  });

  it('does not run the fallback when the DELETED schedule was already a draft', async () => {
    const rows = [
      // Deleting a draft can't take the screen off the air — the live one
      // (if any) is untouched; the fallback should not fire.
      row({ id: 'draft', isActive: false }),
      row({ id: 'live', isActive: true }),
    ];
    const { controller, auditCreate } = makeController(rows);

    await controller.remove(adminReq as any, 'draft');

    expect(rows.find((r) => r.id === 'live')!.isActive).toBe(true);
    expect(
      auditCreate.mock.calls.some((c) => c[0].data.action === 'SCHEDULE_AUTO_REACTIVATED'),
    ).toBe(false);
  });
});

describe('dates count (2026-12-26)', () => {
  const inDays = (n: number) => new Date(Date.now() + n * 24 * 3_600_000);
  const promoted = (auditCreate: jest.Mock) =>
    auditCreate.mock.calls.filter((c) => c[0].data.action === 'SCHEDULE_AUTO_REACTIVATED').map((c) => c[0].data.targetId);

  it('taking away a special booked for next week brings nothing back', async () => {
    const rows = [
      row({ id: 'special', isActive: true, startTime: inDays(7), endTime: inDays(8) }),
      row({ id: 'old' }),
    ];
    const { controller, auditCreate } = makeController(rows);
    await controller.remove(adminReq as any, 'special');
    expect(promoted(auditCreate)).toEqual([]);
    expect(rows.find((r) => r.id === 'old')!.isActive).toBe(false);
  });

  it('a special booked for next week does not keep today’s screen lit', async () => {
    const rows = [
      row({ id: 'live', isActive: true }),
      row({ id: 'special', isActive: true, startTime: inDays(7), endTime: inDays(8) }),
      row({ id: 'old' }),
    ];
    const { controller, auditCreate } = makeController(rows);
    await controller.remove(adminReq as any, 'live');
    expect(promoted(auditCreate)).toEqual(['old']);
    // Its own start stays, so the special still takes over on its date.
    expect(rows.find((r) => r.id === 'old')!.startTime).toEqual(new Date('2026-06-01T00:00:00Z'));
  });

  it('a rule that is over is not brought back; the one before it is', async () => {
    const rows = [
      row({ id: 'live', isActive: true }),
      row({ id: 'last-weeks-special', startTime: inDays(-8), endTime: inDays(-7) }),
      row({ id: 'old' }),
    ];
    const { controller, auditCreate } = makeController(rows);
    await controller.remove(adminReq as any, 'live');
    expect(promoted(auditCreate)).toEqual(['old']);
  });

  it('a screen its group still plays on is not dark: no old rule goes over the group’s', async () => {
    const rows = [
      row({ id: 'live', isActive: true }),
      row({ id: 'old' }),
      row({ id: 'group', isActive: true, screenId: null, screenGroupId: 'g1' }),
    ];
    const { controller, auditCreate } = makeController(rows, [], [], { scr1: 'g1' });
    await controller.remove(adminReq as any, 'live');
    expect(promoted(auditCreate)).toEqual([]);
  });

  it('switched on again, a rule begins now; its date stays when that is still ahead', async () => {
    const rows = [
      row({ id: 'old' }),
      row({ id: 'special', startTime: inDays(7), endTime: inDays(8) }),
    ];
    const booked = rows[1].startTime;
    const { controller, auditCreate } = makeController(rows);
    await controller.toggle(adminReq as any, 'old');
    expect(Math.abs(rows[0].startTime.getTime() - Date.now())).toBeLessThan(5_000);
    await controller.update(adminReq as any, 'special', { isActive: true } as any);
    expect(rows[1]).toMatchObject({ isActive: true, startTime: booked });
    // The start is part of the switch, not a field somebody edited.
    expect(auditCreate.mock.calls.map((c) => c[0].data.action)).toEqual(['SCHEDULE_TOGGLED', 'SCHEDULE_TOGGLED']);
  });
});

describe('the fallback is never a draft nobody approved', () => {
  const start = (day: number) => new Date(Date.UTC(2026, 5, day));

  it.each([
    ['waits for review', [{ status: 'PENDING', scheduleIds: 'other,draft' }], []],
    ['was rejected', [{ status: 'REJECTED', scheduleIds: 'draft' }], []],
    ['was never sent', [], ['draft']],
  ])('a draft that %s stays off; the rule that played before comes back', async (_why, submissions, staged) => {
    const rows = [
      row({ id: 'live', isActive: true }),
      // The newest one, so it used to be the first choice.
      row({ id: 'draft', startTime: start(20) }),
      row({ id: 'prev', startTime: start(1) }),
    ];
    const { controller } = makeController(rows, submissions, staged);

    await controller.remove(adminReq as any, 'live');

    expect(rows.find((r) => r.id === 'draft')!.isActive).toBe(false);
    expect(rows.find((r) => r.id === 'prev')!.isActive).toBe(true);
  });

  it('with only such a draft left nothing is switched on', async () => {
    const rows = [row({ id: 'live', isActive: true }), row({ id: 'draft' })];
    const { controller, auditCreate } = makeController(rows, [{ status: 'PENDING', scheduleIds: 'draft' }]);

    await controller.remove(adminReq as any, 'live');

    expect(rows.find((r) => r.id === 'draft')!.isActive).toBe(false);
    expect(auditCreate.mock.calls.some((c) => c[0].data.action === 'SCHEDULE_AUTO_REACTIVATED')).toBe(false);
  });

  it('a draft that was approved and later replaced has played: it may come back', async () => {
    const rows = [row({ id: 'live', isActive: true }), row({ id: 'approved' })];
    const { controller } = makeController(rows, [{ status: 'APPROVED', scheduleIds: 'approved' }], ['approved']);

    await controller.remove(adminReq as any, 'live');

    expect(rows.find((r) => r.id === 'approved')!.isActive).toBe(true);
  });
});

describe('a draft nobody approved does not go live by its id either', () => {
  const on: Array<[string, (c: any) => Promise<any>]> = [
    ['toggle', (c) => c.toggle(adminReq, 'draft')],
    ['PUT isActive: true', (c) => c.update(adminReq, 'draft', { isActive: true })],
  ];
  const unapproved: Array<[string, any[], string[]]> = [
    ['waits for review', [{ status: 'PENDING', scheduleIds: 'other,draft' }], []],
    ['was rejected', [{ status: 'REJECTED', scheduleIds: 'draft' }], ['draft']],
    ['was never sent', [], ['draft']],
  ];

  it.each(on.flatMap(([door, press]) => unapproved.map(([why, submissions, staged]) => ({ door, press, why, submissions, staged }))))(
    '$door on one that $why: 409, and nothing is written', async ({ press, submissions, staged }) => {
      const rows = [row({ id: 'draft' }), row({ id: 'waits', pendingMedia: true })];
      const { controller, auditCreate, scheduleClient } = makeController(rows, submissions, staged);
      await expect(press(controller)).rejects.toMatchObject({ status: 409, response: { code: 'SCHEDULE_PENDING_REVIEW' } });
      expect(rows.map((r) => [r.isActive, r.pendingMedia])).toEqual([[false, false], [false, true]]);
      expect([auditCreate, scheduleClient.update, scheduleClient.updateMany].map((f) => f.mock.calls.length)).toEqual([0, 0, 0]);
    });

  it.each(on)('%s on one that was approved, or that an administrator made, still works', async (_door, press) => {
    for (const [submissions, staged] of [[[{ status: 'APPROVED', scheduleIds: 'draft' }], ['draft']], [[], []]] as any) {
      const rows = [row({ id: 'draft' })];
      await press(makeController(rows, submissions, staged).controller);
      expect(rows[0].isActive).toBe(true);
    }
  });

  it('an administrator may still edit such a draft, leave it off and delete it', async () => {
    const rows = [row({ id: 'draft' })];
    const { controller } = makeController(rows, [{ status: 'PENDING', scheduleIds: 'draft' }], ['draft']);
    await controller.update(adminReq as any, 'draft', { timeStart: '08:00', timeEnd: '12:00' } as any);
    await controller.update(adminReq as any, 'draft', { isActive: false } as any);
    expect(rows[0]).toMatchObject({ isActive: false, timeStart: '08:00' });
    await controller.remove(adminReq as any, 'draft');
    expect(rows).toEqual([]);
  });
});

describe('CC-2 — deactivating (not deleting) also keeps the screen lit', () => {
  it('toggle OFF the active schedule promotes the next-best one', async () => {
    const rows = [
      row({ id: 'live', isActive: true }),
      row({ id: 'prev', isActive: false }),
    ];
    const { controller } = makeController(rows);

    await controller.toggle(adminReq as any, 'live');

    expect(rows.find((r) => r.id === 'live')!.isActive).toBe(false);
    expect(rows.find((r) => r.id === 'prev')!.isActive).toBe(true);
  });

  it('PUT isActive:false honors the flag AND runs the fallback', async () => {
    const rows = [
      row({ id: 'live', isActive: true }),
      row({ id: 'prev', isActive: false }),
    ];
    const { controller, auditCreate } = makeController(rows);

    await controller.update(adminReq as any, 'live', { isActive: false } as any);

    // PUT actually flipped the row (previously isActive was silently ignored).
    expect(rows.find((r) => r.id === 'live')!.isActive).toBe(false);
    // And the survivor was promoted.
    expect(rows.find((r) => r.id === 'prev')!.isActive).toBe(true);
    // The deactivation was audited via the put path.
    const toggled = auditCreate.mock.calls
      .map((c) => c[0].data)
      .find((d: any) => d.action === 'SCHEDULE_TOGGLED');
    expect(toggled).toBeTruthy();
    expect(JSON.parse(toggled.details).via).toBe('put');
  });
});

// 2026-12-26. The race itself: schedule-removal-race.postgres.spec.ts.
describe('the rule as it is behind the lock decides, not the one read before it', () => {
  /** Another door finishes between this request's first read and its lock. */
  const meanwhile = (tx: any, change: () => void) => {
    const read = tx.schedule.findFirst.getMockImplementation();
    tx.schedule.findFirst
      .mockImplementationOnce(async (q: any) => ({ ...(await read(q)) }))
      .mockImplementationOnce(async (q: any) => {
        change();
        return read(q);
      });
  };
  const live = () => [row({ id: 'live', isActive: true }), row({ id: 'prev', startTime: new Date('2026-05-01T00:00:00Z') })];
  const isOn = (rows: Row[], id: string) => rows.find((r) => r.id === id)?.isActive;

  it('deleted by somebody else: "not found", and no second recovery', async () => {
    const rows = live();
    const { controller, tx, auditCreate } = makeController(rows);
    meanwhile(tx, () => rows.splice(0, 1));
    await expect(controller.remove(adminReq as any, 'live')).rejects.toMatchObject({ status: 404, response: { code: 'SCHEDULE_NOT_FOUND' } });
    expect(auditCreate).not.toHaveBeenCalled();
  });

  it('moved to another screen: refused, because this request was about the old one', async () => {
    const rows = live();
    const { controller, tx } = makeController(rows);
    meanwhile(tx, () => { rows[0].screenId = 'scr2'; });
    await expect(controller.remove(adminReq as any, 'live')).rejects.toMatchObject({ status: 503, response: { code: 'SCHEDULE_TARGET_BUSY' } });
    expect(isOn(rows, 'live')).toBe(true);
  });

  it('switched off by two people at once: off once, never on again', async () => {
    const rows = live();
    const { controller, tx, auditCreate } = makeController(rows);
    tx.schedule.findFirstOrThrow = tx.schedule.findFirst;
    meanwhile(tx, () => { rows[0].isActive = false; rows[1].isActive = true; });
    expect(await controller.toggle(adminReq as any, 'live')).toMatchObject({ id: 'live', isActive: false });
    expect([isOn(rows, 'live'), isOn(rows, 'prev')]).toEqual([false, true]);
    expect(auditCreate).not.toHaveBeenCalled();
  });

  it('new hours for a rule somebody switched off meanwhile: refused; switching it off is still possible', async () => {
    const rows = live();
    const { controller, tx } = makeController(rows);
    meanwhile(tx, () => { rows[0].isActive = false; });
    await expect(controller.update(adminReq as any, 'live', { isActive: true, timeStart: '08:00' } as any))
      .rejects.toMatchObject({ status: 503, response: { code: 'SCHEDULE_TARGET_BUSY' } });
    await controller.update(adminReq as any, 'live', { isActive: false } as any);
    expect(isOn(rows, 'live')).toBe(false);
  });

  it('a lock that takes too long is "try again", with nothing changed', async () => {
    const rows = live();
    const { controller, tx } = makeController(rows);
    (tx as any).$executeRawUnsafe = jest.fn().mockRejectedValue(new Error('canceling statement due to lock timeout'));
    for (const press of [() => controller.remove(adminReq as any, 'live'), () => controller.toggle(adminReq as any, 'live'),
      () => controller.update(adminReq as any, 'live', { isActive: false } as any)]) {
      await expect(press()).rejects.toMatchObject({ status: 503, response: { code: 'SCHEDULE_TARGET_BUSY' } });
    }
    expect(isOn(rows, 'live')).toBe(true);
  });

  // A rule that waited for its copy played nothing, so nothing is missing.
  it.each([
    ['cancelled by a toggle', (c: any) => c.toggle(adminReq, 'waits')],
    ['deleted', (c: any) => c.remove(adminReq, 'waits')],
    ['switched off by PUT', (c: any) => c.update(adminReq, 'waits', { isActive: false })],
  ])('a waiting publish %s wakes no older playlist', async (_how, press) => {
    const rows = [row({ id: 'waits', pendingMedia: true }), row({ id: 'prev' })];
    const { controller } = makeController(rows);
    await press(controller);
    expect(isOn(rows, 'prev')).toBe(false);
  });
});

describe('CC-2 — group-target fallback', () => {
  it('deleting an active group schedule promotes another group schedule', async () => {
    const rows = [
      row({ id: 'live', isActive: true, screenId: null, screenGroupId: 'grpA' }),
      row({ id: 'prev', isActive: false, screenId: null, screenGroupId: 'grpA' }),
    ];
    const { controller } = makeController(rows);

    await controller.remove(adminReq as any, 'live');

    expect(rows.find((r) => r.id === 'prev')!.isActive).toBe(true);
  });
});

/**
 * Finding 11 of the 2026-12-26 review. Two screens each had a playlist of their
 * own, the group got one for both, and the group's was taken away: both screens
 * stayed dark although each had something to show.
 */
describe('a group publish that goes gives its members their own rules back', () => {
  const group = (over: Partial<Row> & Pick<Row, 'id'>) => row({ screenId: null, screenGroupId: 'g1', ...over });
  const members = { scr1: 'g1', scr2: 'g1' };
  const on = (rows: Row[]) => rows.filter((r) => r.isActive).map((r) => r.id).sort();
  const promoted = (auditCreate: jest.Mock) =>
    auditCreate.mock.calls.map((c) => c[0].data).filter((d) => d.action === 'SCHEDULE_AUTO_REACTIVATED');
  const takeAway = {
    'deleted': (c: SchedulesController) => c.remove(adminReq as any, 'group'),
    'switched off': (c: SchedulesController) => c.toggle(adminReq as any, 'group'),
    'switched off by PUT': (c: SchedulesController) => c.update(adminReq as any, 'group', { isActive: false } as any),
  };

  it.each(Object.entries(takeAway))('%s: every member plays its own again, one audit row each', async (_how, act) => {
    const rows = [
      group({ id: 'group', isActive: true }),
      row({ id: 'a' }),
      row({ id: 'b', screenId: 'scr2' }),
    ];
    const { controller, auditCreate } = makeController(rows, [], [], members);
    await act(controller);
    expect(on(rows)).toEqual(['a', 'b']);
    const trail = promoted(auditCreate);
    expect(trail.map((d) => d.targetId).sort()).toEqual(['a', 'b']);
    expect(trail.every((d) => d.tenantId === 't1' && d.userId === 'a1')).toBe(true);
    expect(JSON.parse(trail[0].details)).toMatchObject({ removedScheduleId: 'group', screenId: 'scr1', screenGroupId: null });
  });

  it('a member that something still covers is left alone', async () => {
    const rows = [
      group({ id: 'group', isActive: true }),
      row({ id: 'own-live', isActive: true }),
      row({ id: 'a' }),
      row({ id: 'b', screenId: 'scr2' }),
    ];
    const { controller } = makeController(rows, [], [], members);
    await controller.remove(adminReq as any, 'group');
    expect(on(rows)).toEqual(['b', 'own-live']);
  });

  it('an older rule of the group comes back first, and with it every member is covered', async () => {
    const rows = [
      group({ id: 'group', isActive: true }),
      group({ id: 'older' }),
      row({ id: 'a' }),
      row({ id: 'b', screenId: 'scr2' }),
    ];
    const { controller } = makeController(rows, [], [], members);
    await controller.remove(adminReq as any, 'group');
    expect(on(rows)).toEqual(['older']);
  });

  it('another rule of the group that is still on covers them all', async () => {
    const rows = [group({ id: 'group', isActive: true }), group({ id: 'lunch', isActive: true }), row({ id: 'a' })];
    const { controller, auditCreate } = makeController(rows, [], [], members);
    await controller.remove(adminReq as any, 'group');
    expect(on(rows)).toEqual(['lunch']);
    expect(promoted(auditCreate)).toEqual([]);
  });

  it('the conditions are those of a single screen: approved, begun, not over, not waiting, the newest', async () => {
    const day = (n: number) => new Date(Date.now() + n * 24 * 3_600_000);
    const rows = [
      group({ id: 'group', isActive: true }),
      row({ id: 'draft', startTime: day(-1) }),
      row({ id: 'waiting', startTime: day(-1), pendingMedia: true }),
      row({ id: 'over', startTime: day(-3), endTime: day(-2) }),
      row({ id: 'booked', startTime: day(5) }),
      row({ id: 'last', startTime: day(-5) }),
      row({ id: 'first', startTime: day(-9) }),
      row({ id: 'only-a-draft', screenId: 'scr2', startTime: day(-1) }),
    ];
    const { controller } = makeController(
      rows, [{ status: 'PENDING', scheduleIds: 'draft' }], ['only-a-draft'], members,
    );
    await controller.remove(adminReq as any, 'group');
    expect(on(rows)).toEqual(['last']);
  });

  it('a hundred screens take a few queries, not a hundred', async () => {
    const screens = Array.from({ length: 100 }, (_, i) => `s${i}`);
    const rows = [
      group({ id: 'group', isActive: true }),
      ...screens.map((id) => row({ id: `own-${id}`, screenId: id })),
    ];
    const { controller, tx } = makeController(rows, [], [], Object.fromEntries(screens.map((id) => [id, 'g1'])));
    await controller.remove(adminReq as any, 'group');
    expect(on(rows)).toHaveLength(100);
    const queries = Object.entries(tx).flatMap(([, model]) => Object.values(model as Record<string, jest.Mock>))
      .reduce((n, fn) => n + (fn.mock?.calls.length ?? 0), 0);
    // `auditCreate` records each of the hundred rows that ONE createMany wrote.
    expect(queries - 100).toBeLessThan(15);
  });
});
