/**
 * EMG-01 (2026-11-21) — the tenant-wide alert carries an id, and an all-clear
 * for an older alert cannot end a newer one.
 *
 * THE SCENARIO. Operator A is looking at "Hold — all screens". Operator B
 * escalates the same tenant to LOCKDOWN. A types CLEAR to end the Hold. Before
 * this fix the tenant all-clear never compared the id it was sent, so the
 * LOCKDOWN ended on every screen.
 *
 * Driven through the REAL emergency controller and read back through the REAL
 * manifest handler (emergency.targeting.world.ts), so "unchanged" here means
 * what a screen would actually show. Sections:
 *   1. a stale id is refused (409 ALERT_CHANGED), nothing changes, nothing is
 *      pushed, the refusal is audited;
 *   2. the matching id clears;
 *   3. no id / a synthetic id / a pre-identity alert (stored id NULL) clears
 *      exactly as before;
 *   4. every trigger path writes the id (and every clearing write nulls it) —
 *      behaviourally and as a source guard over the controller;
 *   5. a trigger that lands between the all-clear's read and its commit still
 *      wins (the batch rolls back);
 *   6. /emergency/active names the tenant-wide alert.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';
import { ConflictException } from '@nestjs/common';
import {
  invalidateTenantState,
  resetManifestCacheForTests,
} from '../screens/manifest-hot-cache';
import {
  localTenantEmergencyEpoch,
  resetEmergencyRevForTests,
} from '../screens/emergency-rev';
import {
  DISTRICT,
  SCHOOL,
  SIBLING,
  OTHER,
  SCHOOL_IDS,
  EVERY_SCREEN,
  makeWorld,
  schoolAdmin,
  districtAdmin,
  delegatedStaff,
  clear,
  emergencyMap,
  only,
  makeWritesLazyAndTransactional,
} from './emergency.targeting.world';
import {
  ALERT_CHANGED_CODE,
  CLEAR_REFUSED_ACTION,
} from './tenant-alert-identity';

jest.mock('../security/required-secret', () => ({
  requireSecret: (_name: string, opts?: { devFallback?: string }) =>
    opts?.devFallback ?? 'test_secret_32_chars_padded_here_ok',
}));

type Scope = 'tenant' | 'group' | 'device';
const live = (scopeType: Scope, scopeId: string, type = 'lockdown') =>
  ({
    scopeType,
    scopeId,
    overridePayload: { type, severity: 'CRITICAL' },
  }) as any;
const drill = (scopeType: Scope, scopeId: string, type = 'lockdown') =>
  ({
    scopeType,
    scopeId,
    overridePayload: { type, severity: 'CRITICAL', isDrill: true },
  }) as any;

/** A panic phone's principal, exactly as panic-device.controller.ts builds it. */
const panicPhone = {
  user: {
    id: 'u-phone',
    userId: 'u-phone',
    email: 'phone@school.test',
    role: 'CONTRIBUTOR',
    tenantId: SCHOOL,
    schoolId: SCHOOL,
    canTriggerPanic: true,
    kind: 'panic-device',
    panicDeviceId: 'pd-1',
    panicDeviceIp: '203.0.113.9',
  },
};

beforeEach(() => {
  resetManifestCacheForTests();
  resetEmergencyRevForTests('origin-alert-identity');
  for (const id of [DISTRICT, SCHOOL, SIBLING, OTHER])
    invalidateTenantState(id);
});

/** Run the call and return the 409 it must refuse with. */
async function expectAlertChanged(p: Promise<unknown>): Promise<any> {
  let caught: unknown = null;
  try {
    await p;
  } catch (e) {
    caught = e;
  }
  expect(caught).toBeInstanceOf(ConflictException);
  const body = (caught as ConflictException).getResponse() as any;
  expect(body.code).toBe(ALERT_CHANGED_CODE);
  return body;
}

/** Hold on the school, then another operator escalates it to a Lockdown. */
async function holdThenLockdown(w: ReturnType<typeof makeWorld>) {
  const hold: any = await w.emergency.triggerEmergency(
    live('tenant', SCHOOL, 'hold'),
    schoolAdmin,
  );
  const lockdown: any = await w.emergency.triggerEmergency(
    live('tenant', SCHOOL, 'lockdown'),
    delegatedStaff,
  );
  expect(hold.overrideId).not.toBe(lockdown.overrideId);
  return { hold, lockdown };
}

// ═══ 1. A stale id is refused ═══════════════════════════════════════════════

describe('1. an all-clear naming an alert that was replaced is refused (409)', () => {
  it('the escalation scenario: clearing the Hold does NOT end the Lockdown', async () => {
    const w = makeWorld();
    const { hold, lockdown } = await holdThenLockdown(w);
    const before = { ...w.tenants.get(SCHOOL) };
    const publishedBefore = w.published.length;
    const auditBefore = w.auditLogs.length;

    const body = await expectAlertChanged(
      w.emergency.clearEmergency(
        hold.overrideId,
        clear('tenant', SCHOOL),
        schoolAdmin,
      ),
    );

    // The 409 names the alert that IS live, so the UI can say so.
    expect(body.requestedAlertId).toBe(hold.overrideId);
    expect(body.currentAlert).toMatchObject({
      alertId: lockdown.overrideId,
      scopeType: 'tenant',
      scopeId: SCHOOL,
      type: 'LOCKDOWN',
      severity: 'CRITICAL',
      isDrill: false,
    });
    // Status unchanged — the tenant row, and what every screen shows.
    expect(w.tenants.get(SCHOOL)).toEqual(before);
    expect(w.tenants.get(SCHOOL)).toMatchObject({
      emergencyStatus: 'CRITICAL',
      emergencyType: 'LOCKDOWN',
      emergencyAlertId: lockdown.overrideId,
    });
    expect(await emergencyMap(w)).toEqual(only(SCHOOL_IDS));
    // …and it is still the LOCKDOWN on the glass, not the Hold.
    for (const id of SCHOOL_IDS)
      expect((await w.manifest(id)).emergencyType).toBe('LOCKDOWN');
    // Nothing pushed: a refused all-clear never reaches a screen.
    expect(w.published.length).toBe(publishedBefore);
    // No clear recorded — only the refusal, with who, from where and both ids.
    expect(w.auditLogs.some((a) => a.action === 'CLEAR_EMERGENCY')).toBe(false);
    const added = w.auditLogs.slice(auditBefore);
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({
      action: CLEAR_REFUSED_ACTION,
      targetType: 'tenant',
      targetId: SCHOOL,
      tenantId: SCHOOL,
      userId: schoolAdmin.user.id,
    });
    expect(JSON.parse(added[0].details)).toMatchObject({
      reason: ALERT_CHANGED_CODE,
      requestedAlertId: hold.overrideId,
      currentAlertId: lockdown.overrideId,
      currentType: 'LOCKDOWN',
      stage: 'before-dispatch',
      scopeType: 'tenant',
      scopeId: SCHOOL,
      triggeredByTenant: SCHOOL,
    });
  });

  it('the operator then clears the CURRENT alert with its own id', async () => {
    const w = makeWorld();
    const { hold, lockdown } = await holdThenLockdown(w);
    await expectAlertChanged(
      w.emergency.clearEmergency(
        hold.overrideId,
        clear('tenant', SCHOOL),
        schoolAdmin,
      ),
    );
    const res: any = await w.emergency.clearEmergency(
      lockdown.overrideId,
      clear('tenant', SCHOOL),
      schoolAdmin,
    );
    expect(res.success).toBe(true);
    expect(await emergencyMap(w)).toEqual(only([]));
  });

  it('a district all-clear naming the district alert a newer district alert replaced is refused; every school keeps it', async () => {
    const w = makeWorld();
    const hold: any = await w.emergency.triggerEmergency(
      live('tenant', DISTRICT, 'hold'),
      districtAdmin,
    );
    const lockdown: any = await w.emergency.triggerEmergency(
      live('tenant', DISTRICT, 'lockdown'),
      districtAdmin,
    );
    await expectAlertChanged(
      w.emergency.clearEmergency(
        hold.overrideId,
        clear('tenant', DISTRICT),
        districtAdmin,
      ),
    );
    for (const tid of [DISTRICT, SCHOOL, SIBLING]) {
      expect(w.tenants.get(tid)).toMatchObject({
        emergencyStatus: 'CRITICAL',
        emergencyType: 'LOCKDOWN',
        emergencyAlertId: lockdown.overrideId,
      });
    }
    expect(await emergencyMap(w)).toEqual(
      only([
        'gym-1',
        'gym-2',
        'lobby',
        'office',
        'front',
        'back',
        'sib-1',
        'district-1',
      ]),
    );
  });

  it('an "End Drill" naming a drill that a newer drill replaced is refused too', async () => {
    const w = makeWorld();
    const d1: any = await w.emergency.triggerEmergency(
      drill('tenant', SCHOOL, 'hold'),
      schoolAdmin,
    );
    const d2: any = await w.emergency.triggerEmergency(
      drill('tenant', SCHOOL, 'lockdown'),
      schoolAdmin,
    );
    const body = await expectAlertChanged(
      w.emergency.clearEmergency(
        d1.overrideId,
        { ...clear('tenant', SCHOOL), isDrill: true },
        schoolAdmin,
      ),
    );
    expect(body.currentAlert).toMatchObject({
      alertId: d2.overrideId,
      isDrill: true,
      type: 'LOCKDOWN',
    });
    expect(w.tenants.get(SCHOOL)).toMatchObject({
      emergencyIsDrill: true,
      emergencyAlertId: d2.overrideId,
    });
  });
});

// ═══ 2. The matching id clears ══════════════════════════════════════════════

describe('2. an all-clear naming the alert the tenant holds clears it', () => {
  it('clears the row, its identity and every screen', async () => {
    const w = makeWorld();
    const res: any = await w.emergency.triggerEmergency(
      live('tenant', SCHOOL),
      schoolAdmin,
    );
    const cleared: any = await w.emergency.clearEmergency(
      res.overrideId,
      clear('tenant', SCHOOL),
      schoolAdmin,
    );
    expect(cleared.success).toBe(true);
    expect(w.tenants.get(SCHOOL)).toMatchObject({
      emergencyStatus: 'INACTIVE',
      emergencyType: null,
      emergencyAlertId: null,
      emergencyTriggeredAt: null,
    });
    expect(await emergencyMap(w)).toEqual(only([]));
    const row = w.auditLogs.find((a) => a.action === 'CLEAR_EMERGENCY');
    expect(JSON.parse(row!.details).overrideId).toBe(res.overrideId);
    expect(w.auditLogs.some((a) => a.action === CLEAR_REFUSED_ACTION)).toBe(
      false,
    );
    expect(w.published).toContain(`tenant:${SCHOOL}`);
  });

  it('a district all-clear with the district id clears every school, as before', async () => {
    const w = makeWorld();
    const res: any = await w.emergency.triggerEmergency(
      live('tenant', DISTRICT),
      districtAdmin,
    );
    await w.emergency.clearEmergency(
      res.overrideId,
      clear('tenant', DISTRICT),
      districtAdmin,
    );
    for (const tid of [DISTRICT, SCHOOL, SIBLING]) {
      expect(w.tenants.get(tid)).toMatchObject({
        emergencyStatus: 'INACTIVE',
        emergencyAlertId: null,
      });
    }
    expect(await emergencyMap(w)).toEqual(only([]));
  });

  it('a stale id on a tenant that is no longer in an alert is a harmless no-op clear, as before', async () => {
    const w = makeWorld();
    const res: any = await w.emergency.triggerEmergency(
      live('tenant', SCHOOL),
      schoolAdmin,
    );
    await w.emergency.clearEmergency(
      res.overrideId,
      clear('tenant', SCHOOL),
      schoolAdmin,
    );
    const again: any = await w.emergency.clearEmergency(
      res.overrideId,
      clear('tenant', SCHOOL),
      schoolAdmin,
    );
    expect(again.success).toBe(true);
  });
});

// ═══ 3. Backward compatibility — never leave an operator unable to clear ════

describe('3. a request that does not know the id behaves exactly as before', () => {
  it.each([
    [
      'a synthetic clear_<uuid> (older dashboard / panic bundle)',
      'clear_7f0c1c8e-2b47-4c55-9a3b-2f0a1b9f6c11',
    ],
    ['the legacy global_clear literal', 'global_clear'],
  ])('%s ends the current alert', async (_label, sentId) => {
    const w = makeWorld();
    await holdThenLockdown(w);
    const res: any = await w.emergency.clearEmergency(
      sentId,
      clear('tenant', SCHOOL),
      schoolAdmin,
    );
    expect(res.success).toBe(true);
    expect(w.tenants.get(SCHOOL)).toMatchObject({
      emergencyStatus: 'INACTIVE',
      emergencyAlertId: null,
    });
    expect(await emergencyMap(w)).toEqual(only([]));
    expect(w.auditLogs.some((a) => a.action === CLEAR_REFUSED_ACTION)).toBe(
      false,
    );
  });

  it('an alert raised before this deploy (stored id NULL) clears with whatever id the client sends', async () => {
    const w = makeWorld();
    await w.emergency.triggerEmergency(live('tenant', SCHOOL), schoolAdmin);
    // The row as the previous build left it: an active alert with no identity.
    Object.assign(w.tenants.get(SCHOOL)!, {
      emergencyAlertId: null,
      emergencyTriggeredAt: null,
    });
    const res: any = await w.emergency.clearEmergency(
      'ovr_from_an_old_browser_store',
      clear('tenant', SCHOOL),
      schoolAdmin,
    );
    expect(res.success).toBe(true);
    expect(w.tenants.get(SCHOOL)).toMatchObject({
      emergencyStatus: 'INACTIVE',
    });
    expect(await emergencyMap(w)).toEqual(only([]));
  });

  it('the root write for an id-less request is exactly the write it always was (no extra condition)', async () => {
    const w = makeWorld();
    await w.emergency.triggerEmergency(live('tenant', SCHOOL), schoolAdmin);
    w.client.tenant.update.mockClear();
    await w.emergency.clearEmergency(
      'clear_abc',
      clear('tenant', SCHOOL),
      schoolAdmin,
    );
    const call = w.client.tenant.update.mock.calls.find(
      (c: any[]) => c[0]?.data?.emergencyStatus === 'INACTIVE',
    );
    expect(call![0].where).toEqual({ id: SCHOOL });
  });
});

// ═══ 4. Every trigger path writes the id ════════════════════════════════════

describe('4. every path that raises a tenant-wide alert writes its id and raise time', () => {
  it.each([
    ['a dashboard session (school admin)', schoolAdmin],
    ['a delegated staffer with canTriggerPanic (/panic)', delegatedStaff],
    ['a panic phone', panicPhone],
  ])('%s', async (_label, who) => {
    const w = makeWorld();
    const t0 = Date.now();
    const res: any = await w.emergency.triggerEmergency(
      live('tenant', SCHOOL),
      who as any,
    );
    const row = w.tenants.get(SCHOOL)!;
    expect(row.emergencyAlertId).toBe(res.overrideId);
    expect(row.emergencyTriggeredAt).toBeInstanceOf(Date);
    expect((row.emergencyTriggeredAt as Date).getTime()).toBeGreaterThanOrEqual(
      t0 - 1000,
    );
  });

  it('a district alert writes the SAME id on the district and every descendant', async () => {
    const w = makeWorld();
    const res: any = await w.emergency.triggerEmergency(
      live('tenant', DISTRICT),
      districtAdmin,
    );
    const stamps = new Set<number>();
    for (const tid of [DISTRICT, SCHOOL, SIBLING]) {
      expect(w.tenants.get(tid)!.emergencyAlertId).toBe(res.overrideId);
      stamps.add((w.tenants.get(tid)!.emergencyTriggeredAt as Date).getTime());
    }
    expect(stamps.size).toBe(1);
    expect(w.tenants.get(OTHER)!.emergencyAlertId ?? null).toBeNull();
  });

  it('a drill writes its id; a live alert that ends a drill elsewhere nulls that drill’s id', async () => {
    const w = makeWorld();
    const d: any = await w.emergency.triggerEmergency(
      drill('tenant', DISTRICT, 'hold'),
      districtAdmin,
    );
    for (const tid of [DISTRICT, SCHOOL, SIBLING])
      expect(w.tenants.get(tid)!.emergencyAlertId).toBe(d.overrideId);
    const l: any = await w.emergency.triggerEmergency(
      live('tenant', SCHOOL),
      schoolAdmin,
    );
    expect(w.tenants.get(SCHOOL)).toMatchObject({
      emergencyAlertId: l.overrideId,
      emergencyIsDrill: false,
    });
    for (const tid of [DISTRICT, SIBLING]) {
      expect(w.tenants.get(tid)).toMatchObject({
        emergencyStatus: 'INACTIVE',
        emergencyAlertId: null,
        emergencyTriggeredAt: null,
      });
    }
  });

  it('source guard: every Tenant write in the emergency controller that sets emergencyStatus also sets emergencyAlertId', () => {
    const file = path.join(__dirname, 'emergency.controller.ts');
    const writes = tenantStatusWrites(fs.readFileSync(file, 'utf8'));
    // trigger (update), all-clear root (update + updateMany), all-clear
    // descendants (updateMany), live-ends-drill (updateMany) — at least these.
    expect(writes.length).toBeGreaterThanOrEqual(5);
    const missing = writes
      .filter((w) => !w.setsAlertId)
      .map((w) => `emergency.controller.ts:${w.line}`);
    expect(missing).toEqual([]);
  });
});

// ═══ 5. The race: a trigger between the all-clear's read and its commit ═════

describe('5. a trigger that lands after the all-clear read it still wins', () => {
  it('the root compare-and-set fails, the whole batch rolls back, 409, and the alert stays up', async () => {
    const w = makeWorld();
    makeWritesLazyAndTransactional(w);
    const hold: any = await w.emergency.triggerEmergency(
      live('tenant', DISTRICT, 'hold'),
      districtAdmin,
    );
    // What the all-clear's pre-dispatch read will see: the Hold, as it was
    // just before the escalation committed.
    const holdSnapshot = { ...w.tenants.get(DISTRICT) };
    const lockdown: any = await w.emergency.triggerEmergency(
      live('tenant', DISTRICT, 'lockdown'),
      districtAdmin,
    );
    const realFindUnique = w.client.tenant.findUnique;
    let staleReads = 0;
    w.client.tenant.findUnique = jest.fn((args: any) => {
      if (args?.select?.emergencyAlertId && staleReads === 0) {
        staleReads++;
        return Promise.resolve({ ...holdSnapshot });
      }
      return realFindUnique(args);
    });
    const auditBefore = w.auditLogs.length;

    const body = await expectAlertChanged(
      w.emergency.clearEmergency(
        hold.overrideId,
        clear('tenant', DISTRICT),
        districtAdmin,
      ),
    );
    expect(staleReads).toBe(1);
    expect(body.currentAlert).toMatchObject({
      alertId: lockdown.overrideId,
      type: 'LOCKDOWN',
    });

    // Nothing the all-clear built was committed — not the root, not the
    // schools, not a CLEAR_EMERGENCY row.
    for (const tid of [DISTRICT, SCHOOL, SIBLING]) {
      expect(w.tenants.get(tid)).toMatchObject({
        emergencyStatus: 'CRITICAL',
        emergencyType: 'LOCKDOWN',
        emergencyAlertId: lockdown.overrideId,
      });
    }
    const added = w.auditLogs.slice(auditBefore);
    expect(added.map((a) => a.action)).toEqual([CLEAR_REFUSED_ACTION]);
    expect(JSON.parse(added[0].details)).toMatchObject({
      stage: 'at-commit',
      requestedAlertId: hold.overrideId,
      currentAlertId: lockdown.overrideId,
    });
    // The pushed ALL_CLEAR only makes a screen re-read its manifest, and the
    // manifest still carries the Lockdown; the revision says an alert is up.
    expect(await emergencyMap(w)).toEqual(
      only(EVERY_SCREEN.filter((id) => !['other-1', 'stray'].includes(id))),
    );
    expect(localTenantEmergencyEpoch(DISTRICT)?.active).toBe(true);
    // Review round 1 — and on every school whose row still holds the alert,
    // not only the root: the fast path had dropped "an alert is up" on all.
    expect(localTenantEmergencyEpoch(SCHOOL)?.active).toBe(true);
    expect(localTenantEmergencyEpoch(SIBLING)?.active).toBe(true);
  });

  it('a P2025 while the root still holds the NAMED alert is the error it always was, never a 409 (review round 1)', async () => {
    const w = makeWorld();
    const hold: any = await w.emergency.triggerEmergency(
      live('tenant', SCHOOL, 'hold'),
      schoolAdmin,
    );
    const realUpdate = w.client.tenant.update;
    // 2026-12-02 — the all-clear's guarded write is now the compare-and-set
    // on the row as read (`emergencyStackRev`); it is retried on fresh reads
    // and, while the root still holds the named alert, ends as this error.
    w.client.tenant.update = jest.fn((args: any) => {
      if (args?.where?.emergencyStackRev !== undefined)
        return Promise.reject(
          Object.assign(new Error('Record to update not found.'), {
            code: 'P2025',
          }),
        );
      return realUpdate(args);
    });
    let caught: any = null;
    try {
      await w.emergency.clearEmergency(
        hold.overrideId,
        clear('tenant', SCHOOL),
        schoolAdmin,
      );
    } catch (e) {
      caught = e;
    }
    expect(caught?.code).toBe('P2025');
    expect(caught).not.toBeInstanceOf(ConflictException);
    expect(w.auditLogs.some((a) => a.action === CLEAR_REFUSED_ACTION)).toBe(
      false,
    );
  });
});

// ═══ 6. /emergency/active names the tenant-wide alert ═══════════════════════

describe('6. GET /emergency/active carries the tenant-wide alert’s id and raise time', () => {
  it('returns the id the trigger answered with, so the overlay and /panic can send it back', async () => {
    const w = makeWorld();
    const res: any = await w.emergency.triggerEmergency(
      live('tenant', SCHOOL, 'hold'),
      schoolAdmin,
    );
    const { alerts } = (await w.emergency.activeAlerts(schoolAdmin)) as any;
    const tenantWide = alerts.find((a: any) => a.scopeType === 'tenant');
    expect(tenantWide).toMatchObject({
      alertId: res.overrideId,
      scopeId: SCHOOL,
      type: 'HOLD',
    });
    expect(typeof tenantWide.triggeredAt).toBe('string');
    expect(Number.isNaN(Date.parse(tenantWide.triggeredAt))).toBe(false);
  });

  it('an alert from before alert identity still lists, with alertId null', async () => {
    const w = makeWorld();
    await w.emergency.triggerEmergency(live('tenant', SCHOOL), schoolAdmin);
    Object.assign(w.tenants.get(SCHOOL)!, {
      emergencyAlertId: null,
      emergencyTriggeredAt: null,
    });
    const { alerts } = (await w.emergency.activeAlerts(schoolAdmin)) as any;
    expect(alerts.find((a: any) => a.scopeType === 'tenant')).toMatchObject({
      alertId: null,
      triggeredAt: null,
    });
  });
});

// ═══ 7. The district path (review round 1) ═════════════════════════════════

/** District WEATHER on every school, then the school raises its own LOCKDOWN. */
async function districtWeatherThenSchoolLockdown(
  w: ReturnType<typeof makeWorld>,
) {
  const weather: any = await w.emergency.triggerEmergency(
    live('tenant', DISTRICT, 'weather'),
    districtAdmin,
  );
  const lockdown: any = await w.emergency.triggerEmergency(
    live('tenant', SCHOOL, 'lockdown'),
    schoolAdmin,
  );
  expect(w.tenants.get(SIBLING)).toMatchObject({
    emergencyAlertId: weather.overrideId,
  });
  expect(w.tenants.get(SCHOOL)).toMatchObject({
    emergencyType: 'LOCKDOWN',
    emergencyAlertId: lockdown.overrideId,
  });
  return { weather, lockdown };
}

describe('7. a district all-clear never ends a school’s own newer alert', () => {
  it('district WEATHER, school LOCKDOWN, district clears WEATHER: the school keeps its LOCKDOWN, and the district sees both', async () => {
    const w = makeWorld();
    // Location mode on the school, so its per-screen rows are in play too.
    w.tenants.get(SCHOOL)!.locationBasedEmergencyEnabled = true;
    const { weather, lockdown } = await districtWeatherThenSchoolLockdown(w);
    const schoolRowsBefore = [...w.overrides.values()]
      .filter((r) => r.tenantId === SCHOOL)
      .map((r) => ({ ...r }));
    expect(schoolRowsBefore.length).toBeGreaterThan(0);
    expect(
      schoolRowsBefore.every((r) => r.alertId === lockdown.overrideId),
    ).toBe(true);

    // The district admin's list shows the district alert AND the school's own.
    const before = (
      (await w.emergency.activeAlerts(districtAdmin)) as any
    ).alerts.filter((a: any) => a.scopeType === 'tenant');
    expect(before.map((a: any) => [a.scopeId, a.type, a.alertId])).toEqual([
      [DISTRICT, 'WEATHER', weather.overrideId],
      [SCHOOL, 'LOCKDOWN', lockdown.overrideId],
    ]);

    const publishedBefore = w.published.length;
    const auditBefore = w.auditLogs.length;
    const res: any = await w.emergency.clearEmergency(
      weather.overrideId,
      clear('tenant', DISTRICT),
      districtAdmin,
    );

    expect(res).toMatchObject({ success: true, keptTenantIds: [SCHOOL] });
    expect(res.affectedTenantIds).toEqual([DISTRICT, SIBLING]);
    // The school's row, its per-screen rows and its glass: still the LOCKDOWN.
    expect(w.tenants.get(SCHOOL)).toMatchObject({
      emergencyStatus: 'CRITICAL',
      emergencyType: 'LOCKDOWN',
      emergencyAlertId: lockdown.overrideId,
    });
    // 2026-12-02 — the school held the district's WEATHER under its own
    // LOCKDOWN (tenant-alert-stack.ts); the rows keep the LOCKDOWN on top and
    // no longer carry the WEATHER that ended (it must not come back when the
    // school ends its LOCKDOWN).
    const schoolRowsAfter = [...w.overrides.values()].filter(
      (r) => r.tenantId === SCHOOL,
    );
    expect(schoolRowsAfter.map((r) => r.screenId).sort()).toEqual(
      schoolRowsBefore.map((r) => r.screenId).sort(),
    );
    for (const r of schoolRowsAfter) {
      expect(r.alertId).toBe(lockdown.overrideId);
      expect(
        (r.displaced as any[]).some((e) => e.alertId === weather.overrideId),
      ).toBe(false);
    }
    for (const id of SCHOOL_IDS)
      expect((await w.manifest(id)).emergencyType).toBe('LOCKDOWN');
    expect(localTenantEmergencyEpoch(SCHOOL)?.active).toBe(true);
    // The district's WEATHER ended everywhere else.
    for (const tid of [DISTRICT, SIBLING])
      expect(w.tenants.get(tid)).toMatchObject({
        emergencyStatus: 'INACTIVE',
        emergencyAlertId: null,
      });
    expect(await emergencyMap(w)).toEqual(only(SCHOOL_IDS));
    // No ALL_CLEAR went to the school. 2026-12-02 — its trail records the
    // end of the district WEATHER it held under its LOCKDOWN, and that the
    // LOCKDOWN is still showing.
    expect(w.published.slice(publishedBefore)).not.toContain(
      `tenant:${SCHOOL}`,
    );
    const added = w.auditLogs.slice(auditBefore);
    expect(
      added
        .filter((a) => a.action === 'CLEAR_EMERGENCY')
        .map((a) => a.tenantId)
        .sort(),
    ).toEqual([DISTRICT, SCHOOL, SIBLING].sort());
    expect(
      JSON.parse(added.find((a) => a.tenantId === SCHOOL)!.details),
    ).toMatchObject({
      change: 'unchanged',
      stillShowing: { alertId: lockdown.overrideId, type: 'LOCKDOWN' },
    });
    expect(
      JSON.parse(added.find((a) => a.tenantId === DISTRICT)!.details),
    ).toMatchObject({
      expectedAlertId: weather.overrideId,
      keptTenants: [
        {
          tenantId: SCHOOL,
          alertId: lockdown.overrideId,
          type: 'LOCKDOWN',
          isDrill: false,
        },
      ],
    });

    // The district admin can still end it, by its own id, from the list.
    const after = (
      (await w.emergency.activeAlerts(districtAdmin)) as any
    ).alerts.filter((a: any) => a.scopeType === 'tenant');
    expect(after.map((a: any) => [a.scopeId, a.alertId])).toEqual([
      [SCHOOL, lockdown.overrideId],
    ]);
    await w.emergency.clearEmergency(
      lockdown.overrideId,
      clear('tenant', SCHOOL),
      districtAdmin,
    );
    expect(w.tenants.get(SCHOOL)).toMatchObject({
      emergencyStatus: 'INACTIVE',
      emergencyAlertId: null,
    });
    expect(await emergencyMap(w)).toEqual(only([]));
  });

  it('the same district clear WITHOUT a real id (an older client) clears every school, exactly as before', async () => {
    const w = makeWorld();
    await districtWeatherThenSchoolLockdown(w);
    const res: any = await w.emergency.clearEmergency(
      'clear_3f1b2c4d',
      clear('tenant', DISTRICT),
      districtAdmin,
    );
    expect(res.keptTenantIds).toEqual([]);
    expect(res.affectedTenantIds.sort()).toEqual(
      [DISTRICT, SCHOOL, SIBLING].sort(),
    );
    for (const tid of [DISTRICT, SCHOOL, SIBLING])
      expect(w.tenants.get(tid)).toMatchObject({ emergencyStatus: 'INACTIVE' });
    expect(await emergencyMap(w)).toEqual(only([]));
  });

  it('a school that raises its own alert AFTER the district clear read it keeps it (the descendants’ write is guarded)', async () => {
    const w = makeWorld();
    const weather: any = await w.emergency.triggerEmergency(
      live('tenant', DISTRICT, 'weather'),
      districtAdmin,
    );
    const schoolAsRead = { ...w.tenants.get(SCHOOL) };
    const lockdown: any = await w.emergency.triggerEmergency(
      live('tenant', SCHOOL, 'lockdown'),
      schoolAdmin,
    );
    // The all-clear's read of the schools sees the school as it was before
    // its LOCKDOWN committed. (2026-12-02: that one read — a read after the
    // commit sees the commit, as in Postgres; the all-clear's compare-and-set
    // fails on the stale row and the retry reads again.)
    makeWritesLazyAndTransactional(w);
    const realFindMany = w.client.tenant.findMany;
    let staleReads = 0;
    w.client.tenant.findMany = jest.fn(async (args: any) => {
      const rows = await realFindMany(args);
      const identityRead =
        args?.select?.emergencyAlertId && !args?.select?.name;
      return identityRead && staleReads++ === 0
        ? rows.map((r: any) =>
            r.id === SCHOOL ? { ...r, ...schoolAsRead } : r,
          )
        : rows;
    });

    await w.emergency.clearEmergency(
      weather.overrideId,
      clear('tenant', DISTRICT),
      districtAdmin,
    );

    expect(w.tenants.get(SCHOOL)).toMatchObject({
      emergencyType: 'LOCKDOWN',
      emergencyAlertId: lockdown.overrideId,
    });
    for (const id of SCHOOL_IDS)
      expect((await w.manifest(id)).emergencyType).toBe('LOCKDOWN');
    expect(w.tenants.get(SIBLING)).toMatchObject({
      emergencyStatus: 'INACTIVE',
    });
  });

  it('an End Drill that races a newer district drill does not end the newer drill in any school, and is the 409 (review round 3)', async () => {
    const w = makeWorld();
    // Production semantics: the batch's statements are lazy and all-or-nothing.
    makeWritesLazyAndTransactional(w);
    const first: any = await w.emergency.triggerEmergency(
      drill('tenant', DISTRICT, 'hold'),
      districtAdmin,
    );
    const asRead = new Map(
      [DISTRICT, SCHOOL, SIBLING].map((tid) => [
        tid,
        { ...w.tenants.get(tid) },
      ]),
    );
    const second: any = await w.emergency.triggerEmergency(
      drill('tenant', DISTRICT, 'lockdown'),
      districtAdmin,
    );
    // Every read the End Drill makes BEFORE its commit sees the first drill
    // (the second one commits after them); reads after it see the truth.
    let committing = false;
    const realTx = w.client.$transaction;
    w.client.$transaction = (ops: any) => {
      committing = true;
      return realTx(ops);
    };
    const realFindUnique = w.client.tenant.findUnique;
    w.client.tenant.findUnique = jest.fn((args: any) =>
      args?.select?.emergencyAlertId && !committing
        ? Promise.resolve({ ...asRead.get(args.where.id) })
        : realFindUnique(args),
    );
    const realFindMany = w.client.tenant.findMany;
    w.client.tenant.findMany = jest.fn(async (args: any) => {
      const rows = await realFindMany(args);
      const identityRead =
        args?.select?.emergencyAlertId && !args?.select?.name;
      return identityRead && !committing
        ? rows.map((r: any) => ({ ...r, ...(asRead.get(r.id) ?? {}) }))
        : rows;
    });
    const auditBefore = w.auditLogs.length;

    // Before round 3 the drill root's updateMany matched nothing, threw
    // nothing, and the batch committed DRILL_CLEAR rows reporting success.
    const body = await expectAlertChanged(
      w.emergency.clearEmergency(
        first.overrideId,
        { ...clear('tenant', DISTRICT), isDrill: true },
        districtAdmin,
      ),
    );
    expect(body.currentAlert).toMatchObject({
      alertId: second.overrideId,
      type: 'LOCKDOWN',
      isDrill: true,
    });
    for (const tid of [DISTRICT, SCHOOL, SIBLING]) {
      expect(w.tenants.get(tid)).toMatchObject({
        emergencyType: 'LOCKDOWN',
        emergencyIsDrill: true,
        emergencyAlertId: second.overrideId,
      });
    }
    // Nothing the End Drill built was committed: only the refusal's row.
    const added = w.auditLogs.slice(auditBefore);
    expect(added.map((a) => a.action)).toEqual([CLEAR_REFUSED_ACTION]);
    expect(JSON.parse(added[0].details)).toMatchObject({
      stage: 'at-commit',
      requestedAlertId: first.overrideId,
      currentAlertId: second.overrideId,
      drillIntent: true,
    });
    // The newer drill stays on the glass and in the preempt lane.
    for (const id of SCHOOL_IDS)
      expect((await w.manifest(id)).emergencyType).toBe('LOCKDOWN');
    for (const tid of [DISTRICT, SCHOOL, SIBLING])
      expect(localTenantEmergencyEpoch(tid)?.active).toBe(true);
  });

  it('a sub-tree alert lists once, at the tenant that holds it (no entry for a school that shares its parent’s id)', async () => {
    const w = makeWorld();
    const weather: any = await w.emergency.triggerEmergency(
      live('tenant', DISTRICT, 'weather'),
      districtAdmin,
    );
    // A middle tier: SCHOOL's alert also written on a child of SCHOOL.
    w.tenants.set('annex', {
      ...w.tenants.get(SIBLING)!,
      id: 'annex',
      name: 'annex name',
      parentId: SCHOOL,
    });
    const lockdown: any = await w.emergency.triggerEmergency(
      live('tenant', SCHOOL, 'lockdown'),
      schoolAdmin,
    );
    expect(w.tenants.get('annex')).toMatchObject({
      emergencyAlertId: lockdown.overrideId,
    });
    const listed = (
      (await w.emergency.activeAlerts(districtAdmin)) as any
    ).alerts.filter((a: any) => a.scopeType === 'tenant');
    expect(listed.map((a: any) => [a.scopeId, a.alertId])).toEqual([
      [DISTRICT, weather.overrideId],
      [SCHOOL, lockdown.overrideId],
    ]);
  });
});

// ═══ 8. The owner's kill switch (review round 1) ═════════════════════════════

describe('8. EMERGENCY_ALERT_IDENTITY_DISABLED turns the rule off: the all-clear behaves exactly as before EMG-01', () => {
  const withSwitch = async (value: string, fn: () => Promise<void>) => {
    const prev = process.env.EMERGENCY_ALERT_IDENTITY_DISABLED;
    process.env.EMERGENCY_ALERT_IDENTITY_DISABLED = value;
    try {
      await fn();
    } finally {
      if (prev === undefined)
        delete process.env.EMERGENCY_ALERT_IDENTITY_DISABLED;
      else process.env.EMERGENCY_ALERT_IDENTITY_DISABLED = prev;
    }
  };

  it('set: a stale id is not refused, the root write is exactly { id }, the tenant clears', async () => {
    await withSwitch('true', async () => {
      const w = makeWorld();
      const { hold } = await holdThenLockdown(w);
      const res: any = await w.emergency.clearEmergency(
        hold.overrideId,
        clear('tenant', SCHOOL),
        schoolAdmin,
      );
      expect(res.success).toBe(true);
      const rootWrite = (w.client.tenant.update as jest.Mock).mock.calls.find(
        (c: any[]) => c[0]?.data?.emergencyStatus === 'INACTIVE',
      );
      expect(rootWrite?.[0].where).toEqual({ id: SCHOOL });
      expect(w.tenants.get(SCHOOL)).toMatchObject({
        emergencyStatus: 'INACTIVE',
      });
      expect(w.auditLogs.some((a) => a.action === CLEAR_REFUSED_ACTION)).toBe(
        false,
      );
      const row = w.auditLogs.find((a) => a.action === 'CLEAR_EMERGENCY');
      expect(JSON.parse(row!.details)).toMatchObject({
        expectedAlertId: null,
        alertIdentityDisabled: true,
      });
    });
  });

  it('set: a district clear ends a school’s own alert too, as before', async () => {
    await withSwitch('1', async () => {
      const w = makeWorld();
      const { weather } = await districtWeatherThenSchoolLockdown(w);
      const res: any = await w.emergency.clearEmergency(
        weather.overrideId,
        clear('tenant', DISTRICT),
        districtAdmin,
      );
      expect(res.keptTenantIds).toEqual([]);
      for (const tid of [DISTRICT, SCHOOL, SIBLING])
        expect(w.tenants.get(tid)).toMatchObject({
          emergencyStatus: 'INACTIVE',
        });
    });
  });

  it('any other value leaves the rule on', async () => {
    await withSwitch('off', async () => {
      const w = makeWorld();
      const { hold } = await holdThenLockdown(w);
      await expectAlertChanged(
        w.emergency.clearEmergency(
          hold.overrideId,
          clear('tenant', SCHOOL),
          schoolAdmin,
        ),
      );
    });
  });
});

// ═══ 9. Review round 2 ═══════════════════════════════════════════════════════

/** SCHOOL gets a child location, so a school's own alert is written on two rows. */
function addAnnexUnderSchool(w: ReturnType<typeof makeWorld>) {
  w.tenants.set('annex', {
    ...w.tenants.get(SIBLING)!,
    id: 'annex',
    name: 'annex name',
    parentId: SCHOOL,
  });
}

describe('9. review round 2', () => {
  it('a calm district lists a school’s own alert ONCE, not once per location it was written on', async () => {
    // The reviewer's probe: before this, the list was
    // [["school", X], ["annex", X]] — two entries under one alertId, so the
    // dashboard and /panic keyed them the same and a click on the annex
    // selected (and cleared) the school.
    const w = makeWorld();
    addAnnexUnderSchool(w);
    const lockdown: any = await w.emergency.triggerEmergency(
      live('tenant', SCHOOL, 'lockdown'),
      schoolAdmin,
    );
    expect(w.tenants.get('annex')).toMatchObject({
      emergencyAlertId: lockdown.overrideId,
    });
    expect(w.tenants.get(DISTRICT)).toMatchObject({
      emergencyStatus: 'INACTIVE',
    });
    const listed = (
      (await w.emergency.activeAlerts(districtAdmin)) as any
    ).alerts.filter((a: any) => a.scopeType === 'tenant');
    expect(listed.map((a: any) => [a.scopeId, a.alertId])).toEqual([
      [SCHOOL, lockdown.overrideId],
    ]);
    // Every listed id is listed once.
    const ids = listed.map((a: any) => a.alertId);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('a calm district still lists each child’s own, DIFFERENT alert (the annex raised its own)', async () => {
    const w = makeWorld();
    addAnnexUnderSchool(w);
    const schoolAlert: any = await w.emergency.triggerEmergency(
      live('tenant', SCHOOL, 'hold'),
      schoolAdmin,
    );
    // The annex then raises its own alert (written by hand: no fixture admin
    // belongs to it). It holds a different id from its parent.
    Object.assign(w.tenants.get('annex')!, {
      emergencyStatus: 'CRITICAL',
      emergencyType: 'MEDICAL',
      emergencyAlertId: 'ovr_annex_medical',
    });
    const listed = (
      (await w.emergency.activeAlerts(districtAdmin)) as any
    ).alerts.filter((a: any) => a.scopeType === 'tenant');
    expect(listed.map((a: any) => [a.scopeId, a.alertId])).toEqual([
      [SCHOOL, schoolAlert.overrideId],
      ['annex', 'ovr_annex_medical'],
    ]);
  });

  it('children with NO id (alerts raised before alert identity) still list one by one, exactly as before', async () => {
    const w = makeWorld();
    addAnnexUnderSchool(w);
    await w.emergency.triggerEmergency(
      live('tenant', SCHOOL, 'lockdown'),
      schoolAdmin,
    );
    for (const id of [SCHOOL, 'annex'])
      Object.assign(w.tenants.get(id)!, {
        emergencyAlertId: null,
        emergencyTriggeredAt: null,
      });
    const listed = (
      (await w.emergency.activeAlerts(districtAdmin)) as any
    ).alerts.filter((a: any) => a.scopeType === 'tenant');
    expect(listed.map((a: any) => [a.scopeId, a.alertId])).toEqual([
      [SCHOOL, null],
      ['annex', null],
    ]);
  });

  it('the district pre-read is bounded: past the budget the all-clear goes ahead, and the school keeps its own alert by the guarded write', async () => {
    const w = makeWorld();
    w.tenants.get(SCHOOL)!.locationBasedEmergencyEnabled = true;
    const { weather, lockdown } = await districtWeatherThenSchoolLockdown(w);
    (w.emergency as any).districtPreReadBudgetMs = 25;
    // The schools' identity read before the dispatch stalls (a pooler stall)
    // and never answers; nothing else does. (2026-12-02: the all-clear now
    // reads the rows again after its dispatch, to plan each school; that
    // read is answered — the stall has passed.)
    const realFindMany = w.client.tenant.findMany;
    let stalled = 0;
    w.client.tenant.findMany = jest.fn((args: any) => {
      const identityRead =
        args?.select?.emergencyAlertId && !args?.select?.name;
      return identityRead && stalled++ === 0
        ? new Promise<never>(() => undefined)
        : realFindMany(args);
    });
    const warn = jest
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);
    try {
      const started = Date.now();
      const res: any = await w.emergency.clearEmergency(
        weather.overrideId,
        clear('tenant', DISTRICT),
        districtAdmin,
      );
      // It did not wait for the stalled read.
      expect(Date.now() - started).toBeLessThan(2_000);
      expect(res.success).toBe(true);
      // Nobody could be confirmed as kept before the dispatch, so every
      // school got the ALL_CLEAR, as before (it only makes a screen re-read
      // its manifest)…
      expect(w.published).toContain(`tenant:${SCHOOL}`);
      // …and the rows read after it show the school still holds its own
      // LOCKDOWN: it is kept, its row keeps the alert, every one of its
      // screens stays in LOCKDOWN, and its revision says an alert is up.
      expect(res.keptTenantIds).toEqual([SCHOOL]);
      expect(localTenantEmergencyEpoch(SCHOOL)?.active).toBe(true);
      expect(w.tenants.get(SCHOOL)).toMatchObject({
        emergencyStatus: 'CRITICAL',
        emergencyType: 'LOCKDOWN',
        emergencyAlertId: lockdown.overrideId,
      });
      for (const id of SCHOOL_IDS)
        expect((await w.manifest(id)).emergencyType).toBe('LOCKDOWN');
      for (const tid of [DISTRICT, SIBLING])
        expect(w.tenants.get(tid)).toMatchObject({
          emergencyStatus: 'INACTIVE',
        });
      expect(
        warn.mock.calls.some((c) =>
          String(c[0]).includes('district all-clear pre-read skipped'),
        ),
      ).toBe(true);
    } finally {
      warn.mockRestore();
    }
  });

  it('the subtree walk runs beside the root read, not after it (one round trip less before the dispatch)', async () => {
    const w = makeWorld();
    const hold: any = await w.emergency.triggerEmergency(
      live('tenant', SCHOOL, 'hold'),
      schoolAdmin,
    );
    const order: string[] = [];
    const realFindUnique = w.client.tenant.findUnique;
    w.client.tenant.findUnique = jest.fn(async (args: any) => {
      if (!args?.select?.emergencyAlertId) return realFindUnique(args);
      order.push('root-read:start');
      await new Promise((r) => setTimeout(r, 10));
      order.push('root-read:end');
      return realFindUnique(args);
    });
    const realFindMany = w.client.tenant.findMany;
    w.client.tenant.findMany = jest.fn((args: any) => {
      if (args?.where?.parentId) order.push('walk');
      return realFindMany(args);
    });
    await w.emergency.clearEmergency(
      hold.overrideId,
      clear('tenant', SCHOOL),
      schoolAdmin,
    );
    expect(order.indexOf('walk')).toBeGreaterThanOrEqual(0);
    expect(order.indexOf('walk')).toBeLessThan(order.indexOf('root-read:end'));
    expect(w.tenants.get(SCHOOL)).toMatchObject({
      emergencyStatus: 'INACTIVE',
    });
  });

  it('a refused all-clear with a failing subtree walk is still the 409, and a walk failure on an accepted one still fails it', async () => {
    const w = makeWorld();
    const { hold, lockdown } = await holdThenLockdown(w);
    const realFindMany = w.client.tenant.findMany;
    w.client.tenant.findMany = jest.fn((args: any) =>
      args?.where?.parentId
        ? Promise.reject(new Error('walk failed'))
        : realFindMany(args),
    );
    await expectAlertChanged(
      w.emergency.clearEmergency(
        hold.overrideId,
        clear('tenant', SCHOOL),
        schoolAdmin,
      ),
    );
    await expect(
      w.emergency.clearEmergency(
        lockdown.overrideId,
        clear('tenant', SCHOOL),
        schoolAdmin,
      ),
    ).rejects.toThrow('walk failed');
    // Nothing was cleared by either request.
    expect(w.tenants.get(SCHOOL)).toMatchObject({
      emergencyType: 'LOCKDOWN',
      emergencyAlertId: lockdown.overrideId,
    });
  });
});

// ═══ 10. Review round 3 ══════════════════════════════════════════════════════

describe('10. review round 3', () => {
  /** The tenant-wide entries `who`'s GET /emergency/active lists, as [scopeId, alertId]. */
  const tenantEntries = async (w: ReturnType<typeof makeWorld>, who: any) =>
    ((await w.emergency.activeAlerts(who)) as any).alerts
      .filter((a: any) => a.scopeType === 'tenant')
      .map((a: any) => [a.scopeId, a.alertId]);

  it('a kept school with a child location is reported ONCE (one entry per kept alert, as the list shows it); the audit keeps every location', async () => {
    // The reviewer's probe: before this, keptTenantIds was [school, annex]
    // while GET /emergency/active listed one entry, so the toast said
    // "2 locations keep their own alerts" for one listed alert.
    const w = makeWorld();
    addAnnexUnderSchool(w);
    const { weather, lockdown } = await districtWeatherThenSchoolLockdown(w);
    expect(w.tenants.get('annex')).toMatchObject({
      emergencyAlertId: lockdown.overrideId,
    });
    const auditBefore = w.auditLogs.length;

    const res: any = await w.emergency.clearEmergency(
      weather.overrideId,
      clear('tenant', DISTRICT),
      districtAdmin,
    );

    expect(res.keptTenantIds).toEqual([SCHOOL]);
    expect(res.keptListedForCaller).toBe(true);
    expect(res.message).toContain('; 1 child location(s) kept');
    // The count the operator is told is the number of entries listed.
    expect(await tenantEntries(w, districtAdmin)).toEqual([
      [SCHOOL, lockdown.overrideId],
    ]);
    // Both locations kept their alert, and the audit row names both.
    for (const tid of [SCHOOL, 'annex'])
      expect(w.tenants.get(tid)).toMatchObject({
        emergencyType: 'LOCKDOWN',
        emergencyAlertId: lockdown.overrideId,
      });
    const districtRow = w.auditLogs
      .slice(auditBefore)
      .find((a) => a.action === 'CLEAR_EMERGENCY' && a.tenantId === DISTRICT)!;
    const kept = JSON.parse(districtRow.details).keptTenants;
    expect(kept.map((k: any) => k.tenantId).sort()).toEqual(
      [SCHOOL, 'annex'].sort(),
    );
    // The audit shape is unchanged (no parentId leaks into it).
    expect(Object.keys(kept[0]).sort()).toEqual(
      ['alertId', 'isDrill', 'tenantId', 'type'].sort(),
    );
  });

  it('a school admin whose clear keeps a child’s own alert is told it is NOT in their list (keptListedForCaller false); a district admin is told it is', async () => {
    const setup = async () => {
      const w = makeWorld();
      addAnnexUnderSchool(w);
      const hold: any = await w.emergency.triggerEmergency(
        live('tenant', SCHOOL, 'hold'),
        schoolAdmin,
      );
      // The annex then raises its own alert (by hand: no fixture admin
      // belongs to it).
      Object.assign(w.tenants.get('annex')!, {
        emergencyStatus: 'CRITICAL',
        emergencyType: 'MEDICAL',
        emergencyAlertId: 'ovr_annex_medical',
      });
      return { w, hold };
    };

    const a = await setup();
    const bySchool: any = await a.w.emergency.clearEmergency(
      a.hold.overrideId,
      clear('tenant', SCHOOL),
      schoolAdmin,
    );
    expect(bySchool.keptTenantIds).toEqual(['annex']);
    expect(bySchool.keptListedForCaller).toBe(false);
    // …and it is true: the school admin's list shows only their own tenant.
    expect(await tenantEntries(a.w, schoolAdmin)).toEqual([]);
    expect(await tenantEntries(a.w, districtAdmin)).toEqual([
      ['annex', 'ovr_annex_medical'],
    ]);
    expect(a.w.tenants.get('annex')).toMatchObject({
      emergencyType: 'MEDICAL',
      emergencyAlertId: 'ovr_annex_medical',
    });

    const b = await setup();
    const byDistrict: any = await b.w.emergency.clearEmergency(
      b.hold.overrideId,
      clear('tenant', SCHOOL),
      districtAdmin,
    );
    expect(byDistrict.keptTenantIds).toEqual(['annex']);
    expect(byDistrict.keptListedForCaller).toBe(true);
  });

  it('with nothing kept the flag is false and the list is empty', async () => {
    const w = makeWorld();
    const hold: any = await w.emergency.triggerEmergency(
      live('tenant', SCHOOL, 'hold'),
      schoolAdmin,
    );
    const res: any = await w.emergency.clearEmergency(
      hold.overrideId,
      clear('tenant', SCHOOL),
      districtAdmin,
    );
    expect(res).toMatchObject({
      keptTenantIds: [],
      keptListedForCaller: false,
    });
  });

  it('keptAlertsListedFor mirrors GET /emergency/active’s window, and fails towards "not listed"', async () => {
    const w = makeWorld();
    const listed = (user: any, scopeId: string) =>
      (w.emergency as any).keptAlertsListedFor(user, scopeId);
    const superAt = (tenantId: string) => ({
      id: 'u-super',
      role: 'SUPER_ADMIN',
      tenantId,
    });
    expect(await listed(schoolAdmin.user, SCHOOL)).toBe(false);
    expect(await listed(delegatedStaff.user, SCHOOL)).toBe(false);
    expect(await listed(districtAdmin.user, DISTRICT)).toBe(true);
    expect(await listed(districtAdmin.user, SCHOOL)).toBe(true);
    // A super admin acting on a tenant outside their own subtree does not
    // see its alerts in their own list.
    expect(await listed(superAt(DISTRICT), SCHOOL)).toBe(true);
    expect(await listed(superAt(SCHOOL), SCHOOL)).toBe(true);
    expect(await listed(superAt(OTHER), SCHOOL)).toBe(false);
    w.client.tenant.findUnique = jest.fn(() =>
      Promise.reject(new Error('read failed')),
    );
    expect(await listed(superAt(DISTRICT), SCHOOL)).toBe(false);
  });

  it('an End Drill on a tenant whose drill already ended is still a harmless success (the drill guard matches a calm root)', async () => {
    const w = makeWorld();
    makeWritesLazyAndTransactional(w);
    const d1: any = await w.emergency.triggerEmergency(
      drill('tenant', SCHOOL, 'hold'),
      schoolAdmin,
    );
    const body = { ...clear('tenant', SCHOOL), isDrill: true };
    await w.emergency.clearEmergency(d1.overrideId, body, schoolAdmin);
    expect(w.tenants.get(SCHOOL)).toMatchObject({
      emergencyStatus: 'INACTIVE',
      emergencyAlertId: null,
    });
    const again: any = await w.emergency.clearEmergency(
      d1.overrideId,
      body,
      schoolAdmin,
    );
    expect(again.success).toBe(true);
  });

  it('an End Drill on a root a live alert with NO id replaced is a success that ends nothing, exactly as before', async () => {
    const w = makeWorld();
    makeWritesLazyAndTransactional(w);
    const d1: any = await w.emergency.triggerEmergency(
      drill('tenant', SCHOOL, 'hold'),
      schoolAdmin,
    );
    // A live alert from a writer that sets no id (a build from before EMG-01
    // during a deploy overlap).
    Object.assign(w.tenants.get(SCHOOL)!, {
      emergencyStatus: 'CRITICAL',
      emergencyType: 'LOCKDOWN',
      emergencyIsDrill: false,
      emergencyAlertId: null,
    });
    const res: any = await w.emergency.clearEmergency(
      d1.overrideId,
      { ...clear('tenant', SCHOOL), isDrill: true },
      schoolAdmin,
    );
    expect(res.success).toBe(true);
    expect(w.tenants.get(SCHOOL)).toMatchObject({
      emergencyStatus: 'CRITICAL',
      emergencyType: 'LOCKDOWN',
      emergencyIsDrill: false,
    });
    for (const id of SCHOOL_IDS)
      expect((await w.manifest(id)).emergencyType).toBe('LOCKDOWN');
  });

  it('the drill guard is the compare-and-set on the row as read, added only when the End Drill names an id', async () => {
    const w = makeWorld();
    const d1: any = await w.emergency.triggerEmergency(
      drill('tenant', SCHOOL, 'hold'),
      schoolAdmin,
    );
    w.client.tenant.update.mockClear();
    await w.emergency.clearEmergency(
      d1.overrideId,
      { ...clear('tenant', SCHOOL), isDrill: true },
      schoolAdmin,
    );
    // 2026-12-02 — one statement on the root: the write itself, matching
    // only the row as read (its revision and the drill on its screens), so a
    // newer alert since the read makes it match no row (the 409 path).
    const guards = w.client.tenant.update.mock.calls.filter(
      (c: any[]) => c[0]?.where?.id === SCHOOL,
    );
    expect(guards).toHaveLength(1);
    expect(guards[0][0].where).toMatchObject({
      emergencyAlertId: d1.overrideId,
      emergencyStackRev: expect.any(Number),
    });
    expect(guards[0][0].data).toMatchObject({
      emergencyStatus: 'INACTIVE',
      emergencyAlertId: null,
    });
    expect(w.tenants.get(SCHOOL)).toMatchObject({
      emergencyStatus: 'INACTIVE',
    });

    // An id-less End Drill (an older client) sends no guard: today's write.
    const d2: any = await w.emergency.triggerEmergency(
      drill('tenant', SCHOOL, 'hold'),
      schoolAdmin,
    );
    expect(d2.overrideId).toBeTruthy();
    w.client.tenant.update.mockClear();
    await w.emergency.clearEmergency(
      'clear_abc',
      { ...clear('tenant', SCHOOL), isDrill: true },
      schoolAdmin,
    );
    expect(
      w.client.tenant.update.mock.calls.filter(
        (c: any[]) => c[0]?.where?.id === SCHOOL,
      ),
    ).toEqual([]);
    expect(w.tenants.get(SCHOOL)).toMatchObject({
      emergencyStatus: 'INACTIVE',
    });
  });
});

// ── helpers ─────────────────────────────────────────────────────────────────

/**
 * Every `tenant.update / updateMany / upsert` in the controller whose data
 * sets `emergencyStatus`, and whether that same data sets `emergencyAlertId`.
 * Data written through a variable (`data: clearedState`) is followed to the
 * object literal it was initialised with.
 */
function tenantStatusWrites(
  text: string,
): Array<{ line: number; setsAlertId: boolean }> {
  const sf = ts.createSourceFile(
    'emergency.controller.ts',
    text,
    ts.ScriptTarget.Latest,
    true,
  );
  const unwrap = (n: ts.Expression): ts.Expression => {
    let e = n;
    while (
      ts.isAsExpression(e) ||
      ts.isParenthesizedExpression(e) ||
      ts.isNonNullExpression(e)
    )
      e = e.expression;
    return e;
  };
  const literals = new Map<string, ts.ObjectLiteralExpression[]>();
  const collect = (n: ts.Node): void => {
    if (
      ts.isVariableDeclaration(n) &&
      ts.isIdentifier(n.name) &&
      n.initializer
    ) {
      const init = unwrap(n.initializer);
      if (ts.isObjectLiteralExpression(init))
        literals.set(n.name.text, [...(literals.get(n.name.text) ?? []), init]);
    }
    ts.forEachChild(n, collect);
  };
  collect(sf);
  const names = (root: ts.Node, prop: string): boolean => {
    const followed = new Set<string>();
    let found = false;
    const walk = (n: ts.Node): void => {
      if (found) return;
      if (
        ts.isPropertyAssignment(n) &&
        n.name.getText(sf).replace(/['"]/g, '') === prop
      ) {
        // A `select: { emergencyStatus: true }` is a read, not a write.
        const v = unwrap(n.initializer);
        if (v.kind !== ts.SyntaxKind.TrueKeyword) {
          found = true;
          return;
        }
      }
      if (ts.isIdentifier(n) && literals.has(n.text) && !followed.has(n.text)) {
        followed.add(n.text);
        for (const lit of literals.get(n.text) ?? []) walk(lit);
      }
      ts.forEachChild(n, walk);
    };
    walk(root);
    return found;
  };
  const out: Array<{ line: number; setsAlertId: boolean }> = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      /(^|\.)tenant\.(update|updateMany|upsert)$/.test(
        node.expression.getText(sf).replace(/\s+/g, ''),
      )
    ) {
      const arg = node.arguments[0] ? unwrap(node.arguments[0]) : undefined;
      if (arg && ts.isObjectLiteralExpression(arg)) {
        const data = arg.properties.find(
          (p) => p.name && ['data', 'update'].includes(p.name.getText(sf)),
        );
        if (data && names(data, 'emergencyStatus')) {
          out.push({
            line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
            setsAlertId: names(data, 'emergencyAlertId'),
          });
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}
