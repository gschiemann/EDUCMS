/**
 * An alert raised by an organisation ABOVE the caller (2026-12-25).
 *
 * THE SCENARIO. A district drill is on. A school's own person opens the alert
 * list and ends it. The school's screens keep showing the district's alert
 * (the manifest reads it from the organisation above), which is right; but the
 * all-clear answered "success", the school was told "All Clear", and the alert
 * left the school's list while it was still on the glass.
 *
 * The rule: such an all-clear is refused with the raiser's name, audited, and
 * changes nothing; the list shows the alert as raised above. An alert the
 * caller's own organisation raised ends exactly as before.
 *
 * Driven through the REAL emergency controller and read back through the REAL
 * manifest handler (emergency.targeting.world.ts).
 */
import { type CanActivate, type ExecutionContext, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AllExceptionsFilter } from '../common/all-exceptions.filter';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../realtime/redis.service';
import { GpioService } from '../screens/gpio.service';
import { WebsocketSignerService } from '../security/websocket-signer.service';
import { WebhookDispatchService } from '../webhooks/webhook-dispatch.service';
import { invalidateTenantState, resetManifestCacheForTests } from '../screens/manifest-hot-cache';
import { localTenantEmergencyEpoch, resetEmergencyRevForTests } from '../screens/emergency-rev';
import { EmergencyController } from './emergency.controller';
import { mintDrillOverrideId } from './drill/synthetic-drill.registry';
import { CLEAR_REFUSED_ACTION, isSendableAlertId } from './tenant-alert-identity';
import {
  DISTRICT,
  EVERY_SCREEN,
  GYM,
  OTHER,
  SCHOOL,
  SCHOOL_IDS,
  SIBLING,
  clear,
  delegatedStaff,
  districtAdmin,
  emergencyMap,
  makeWorld,
  only,
  schoolAdmin,
  tenantRow,
} from './emergency.targeting.world';

jest.mock('../security/required-secret', () => ({
  requireSecret: (_name: string, opts?: { devFallback?: string }) =>
    opts?.devFallback ?? 'test_secret_32_chars_padded_here_ok',
}));

const CODE = 'ALERT_RAISED_ABOVE';
const DISTRICT_SCREENS = EVERY_SCREEN.filter((id) => id !== 'other-1' && id !== 'stray');

const body = (scopeId: string, type: string, isDrill = false) =>
  ({
    scopeType: 'tenant',
    scopeId,
    overridePayload: { type, severity: 'CRITICAL', ...(isDrill ? { isDrill: true } : {}) },
  }) as any;

type World = ReturnType<typeof makeWorld>;
const listFor = async (w: World, who: any): Promise<any[]> => ((await w.emergency.activeAlerts(who)) as any).alerts;

async function refusal(p: Promise<unknown>): Promise<any> {
  try {
    await p;
  } catch (e: any) {
    expect(e.getStatus?.()).toBe(403);
    return e.getResponse();
  }
  throw new Error('the all-clear was accepted');
}

beforeEach(() => {
  resetManifestCacheForTests();
  resetEmergencyRevForTests('origin-raised-above');
  for (const id of [DISTRICT, SCHOOL, SIBLING, OTHER]) invalidateTenantState(id);
});
afterEach(() => {
  delete process.env.EMERGENCY_ALERT_IDENTITY_DISABLED;
});

describe('a school ends an alert its district raised', () => {
  it.each([
    ['a drill, by a delegated Editor', true, delegatedStaff],
    ['a drill, by the school administrator', true, schoolAdmin],
    ['a LIVE alert, by the school administrator', false, schoolAdmin],
  ])('%s: refused with the raiser’s name, audited, nothing changed', async (_n, isDrill, who) => {
    const w = makeWorld();
    w.tenants.get(SCHOOL)!.locationBasedEmergencyEnabled = true;
    const raised: any = await w.emergency.triggerEmergency(body(DISTRICT, 'evacuate', isDrill), districtAdmin);
    const tenantBefore = { ...w.tenants.get(SCHOOL)! };
    const rowsBefore = [...w.overrides.values()].map((r) => ({ ...r }));
    expect(rowsBefore.length).toBeGreaterThan(0);
    const published = w.published.length;
    const audits = w.auditLogs.length;
    w.client.$transaction.mockClear();

    const res = await refusal(
      w.emergency.clearEmergency(
        raised.overrideId,
        { ...clear('tenant', SCHOOL), ...(isDrill ? { isDrill: true } : {}) },
        who,
      ),
    );

    expect(res).toMatchObject({ code: CODE, raisedByName: 'district name', raisedById: DISTRICT });
    expect(res.message).toContain('district name');
    expect(w.tenants.get(SCHOOL)).toEqual(tenantBefore);
    expect([...w.overrides.values()]).toEqual(rowsBefore);
    expect(w.published).toHaveLength(published);
    expect(w.client.$transaction).not.toHaveBeenCalled();
    expect(localTenantEmergencyEpoch(SCHOOL)?.active).toBe(true);
    expect(await emergencyMap(w)).toEqual(only(DISTRICT_SCREENS));

    const added = w.auditLogs.slice(audits);
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({
      action: CLEAR_REFUSED_ACTION,
      targetType: 'tenant',
      targetId: SCHOOL,
      tenantId: SCHOOL,
      userId: who.user.id,
    });
    expect(JSON.parse(added[0].details)).toMatchObject({
      reason: CODE,
      requestedAlertId: raised.overrideId,
      alertId: raised.overrideId,
      raisedByTenantId: DISTRICT,
      raisedByName: 'district name',
      isDrill,
    });
  });

  it('is refused whatever the request claims: no id, an older id, one screen as the target', async () => {
    const w = makeWorld();
    w.tenants.get(SCHOOL)!.locationBasedEmergencyEnabled = true;
    const raised: any = await w.emergency.triggerEmergency(body(DISTRICT, 'lockdown'), districtAdmin);
    for (const [id, scope] of [
      ['clear_3f1b2c4d', clear('tenant', SCHOOL)],
      ['ovr_older', clear('tenant', SCHOOL)],
      ['clear_3f1b2c4d', { ...clear('tenant', SCHOOL), isDrill: true }],
      [raised.overrideId, clear('device', 'lobby')],
      [raised.overrideId, clear('group', 'group-gym')],
    ] as const) {
      expect((await refusal(w.emergency.clearEmergency(id, scope, schoolAdmin))).code).toBe(CODE);
    }
    expect(await emergencyMap(w)).toEqual(only(DISTRICT_SCREENS));
    expect(w.auditLogs.filter((a) => a.action === CLEAR_REFUSED_ACTION)).toHaveLength(5);
    expect(w.auditLogs.some((a) => a.action.startsWith('CLEAR_EMERGENCY') && a.action !== CLEAR_REFUSED_ACTION)).toBe(false);
  });

  it('an organisation named in the body is never authority: the district as the target is the 403 it always was', async () => {
    const w = makeWorld();
    const raised: any = await w.emergency.triggerEmergency(body(DISTRICT, 'lockdown'), districtAdmin);
    await expect(
      w.emergency.clearEmergency(
        raised.overrideId,
        { ...clear('tenant', DISTRICT), raisedBy: SCHOOL } as any,
        schoolAdmin,
      ),
    ).rejects.toMatchObject({ status: 403 });
    expect(await emergencyMap(w)).toEqual(only(DISTRICT_SCREENS));
  });

  it('the refusal stands when its audit row cannot be written', async () => {
    const w = makeWorld();
    const raised: any = await w.emergency.triggerEmergency(body(DISTRICT, 'lockdown'), districtAdmin);
    w.client.auditLog.create.mockRejectedValueOnce(new Error('db down'));
    expect((await refusal(w.emergency.clearEmergency(raised.overrideId, clear('tenant', SCHOOL), schoolAdmin))).code).toBe(CODE);
    expect(await emergencyMap(w)).toEqual(only(DISTRICT_SCREENS));
  });

  it('names the organisation that raised it, not one in between', async () => {
    const w = makeWorld();
    w.tenants.set('annex', tenantRow('annex', SCHOOL));
    const raised: any = await w.emergency.triggerEmergency(body(DISTRICT, 'lockdown'), districtAdmin);
    const annexAdmin = { user: { id: 'u-annex', role: 'SCHOOL_ADMIN', tenantId: 'annex' } };
    const res = await refusal(w.emergency.clearEmergency(raised.overrideId, clear('tenant', 'annex'), annexAdmin));
    expect(res).toMatchObject({ raisedByName: 'district name', raisedById: DISTRICT });
    expect((await listFor(w, annexAdmin))[0].raisedAbove).toEqual({ tenantId: DISTRICT, tenantName: 'district name' });
  });
});

/** Reading the row of `id` fails (or never answers) until the returned function is called. */
function failReadsOf(w: World, id: string, how: 'throws' | 'hangs' = 'throws') {
  const real = w.client.tenant.findUnique.getMockImplementation()!;
  w.client.tenant.findUnique.mockImplementation(async (a: any) => {
    if (a.where.id !== id) return real(a);
    if (how === 'hangs') return new Promise(() => undefined);
    throw new Error('pooler stall');
  });
  return () => w.client.tenant.findUnique.mockImplementation(real);
}

describe('whose alert it is cannot be read: in doubt the alert stays (2026-12-26)', () => {
  const refused = async (w: World, id: string, scope: any, who: any = schoolAdmin) => {
    const published = w.published.length;
    const audits = w.auditLogs.length;
    const rows = [...w.overrides.values()].map((r) => ({ ...r }));
    const tenant = { ...w.tenants.get(SCHOOL)! };
    w.client.$transaction.mockClear();
    let e: any = null;
    try {
      await w.emergency.clearEmergency(id, scope, who);
    } catch (x) {
      e = x;
    }
    expect(e?.getStatus?.()).toBe(503);
    expect(e.getResponse()).toMatchObject({ code: 'ALERT_RAISER_UNKNOWN' });
    expect(e.getResponse().message).toMatch(/nothing was cleared.*Try again/);
    expect(w.published).toHaveLength(published);
    expect(w.client.$transaction).not.toHaveBeenCalled();
    expect([...w.overrides.values()]).toEqual(rows);
    expect(w.tenants.get(SCHOOL)).toEqual(tenant);
    return w.auditLogs.slice(audits);
  };

  it.each([
    ['throws', DISTRICT],
    ['hangs', DISTRICT],
    ['throws', SCHOOL],
  ] as const)('the read %s (%s): refused before anything is sent, audited, and the next try is judged', async (how, which) => {
    const w = makeWorld();
    (w.emergency as any).districtPreReadBudgetMs = 30;
    const raised: any = await w.emergency.triggerEmergency(body(DISTRICT, 'lockdown'), districtAdmin);
    const heal = failReadsOf(w, which, how);
    const added = await refused(w, raised.overrideId, clear('tenant', SCHOOL));
    expect(localTenantEmergencyEpoch(SCHOOL)?.active).toBe(true);
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ action: CLEAR_REFUSED_ACTION, tenantId: SCHOOL, targetType: 'tenant', targetId: SCHOOL, userId: schoolAdmin.user.id });
    expect(JSON.parse(added[0].details)).toMatchObject({ reason: 'ALERT_RAISER_UNKNOWN', requestedAlertId: raised.overrideId });
    heal();
    expect(await emergencyMap(w)).toEqual(only(DISTRICT_SCREENS));
    expect((await refusal(w.emergency.clearEmergency(raised.overrideId, clear('tenant', SCHOOL), schoolAdmin))).code).toBe(CODE);
  });

  it('its own alert too: not provable without that read, and ended by the next try', async () => {
    const w = makeWorld();
    const own: any = await w.emergency.triggerEmergency(body(SCHOOL, 'hold'), schoolAdmin);
    const heal = failReadsOf(w, DISTRICT);
    await refused(w, own.overrideId, clear('tenant', SCHOOL));
    heal();
    await w.emergency.clearEmergency(own.overrideId, clear('tenant', SCHOOL), schoolAdmin);
    expect(await emergencyMap(w)).toEqual(only([]));
  });

  it('one screen as the target, naming the alert: the same', async () => {
    const w = makeWorld();
    w.tenants.get(SCHOOL)!.locationBasedEmergencyEnabled = true;
    const raised: any = await w.emergency.triggerEmergency(body(DISTRICT, 'lockdown'), districtAdmin);
    failReadsOf(w, DISTRICT);
    await refused(w, raised.overrideId, clear('device', 'lobby'));
  });

  /** The all-clear's own read of the target row fails; everything else answers. */
  const failRootState = (w: World) => {
    const real = w.client.tenant.findUnique.getMockImplementation()!;
    w.client.tenant.findUnique.mockImplementation(async (a: any) => {
      if (a.select?.emergencyAlertId && !a.select?.name) throw new Error('pooler stall');
      return real(a);
    });
  };

  it('its own row cannot be read while an alert is on above: refused when the request does not name that alert', async () => {
    const w = makeWorld();
    await w.emergency.triggerEmergency(body(DISTRICT, 'lockdown'), districtAdmin);
    failRootState(w);
    await refused(w, 'clear_3f1b2c4d', clear('tenant', SCHOOL));
  });

  it('its own row cannot be read and nothing is on above: ends as before', async () => {
    const w = makeWorld();
    const own: any = await w.emergency.triggerEmergency(body(SCHOOL, 'hold'), schoolAdmin);
    failRootState(w);
    await expect(
      w.emergency.clearEmergency(own.overrideId, clear('tenant', SCHOOL), schoolAdmin),
    ).resolves.toMatchObject({ success: true });
  });

  it('an organisation whose own row says nothing is above it never waits for, or depends on, the walk', async () => {
    const w = makeWorld();
    const raised: any = await w.emergency.triggerEmergency(body(DISTRICT, 'lockdown'), districtAdmin);
    (w.emergency as any).organisationsAboveCaller = async () => null;
    await expect(
      w.emergency.clearEmergency(raised.overrideId, clear('tenant', DISTRICT), districtAdmin),
    ).resolves.toMatchObject({ success: true });
  });

  it('an audit row that fails, or never answers, changes nothing about the refusal', async () => {
    const w = makeWorld();
    (w.emergency as any).refusalAuditBudgetMs = 30;
    const raised: any = await w.emergency.triggerEmergency(body(DISTRICT, 'lockdown'), districtAdmin);
    failReadsOf(w, DISTRICT);
    w.client.auditLog.create.mockRejectedValueOnce(new Error('db down'));
    expect(await refused(w, raised.overrideId, clear('tenant', SCHOOL))).toEqual([]);
    w.client.auditLog.create.mockImplementationOnce(() => new Promise(() => undefined));
    expect(await refused(w, raised.overrideId, clear('tenant', SCHOOL))).toEqual([]);
  });

  it('an organisation with nothing above it ends its alert as before', async () => {
    const w = makeWorld();
    const raised: any = await w.emergency.triggerEmergency(body(DISTRICT, 'lockdown'), districtAdmin);
    await w.emergency.clearEmergency(raised.overrideId, clear('tenant', DISTRICT), districtAdmin);
    expect(await emergencyMap(w)).toEqual(only([]));
  });
});

describe('what ends as before', () => {
  it('the district ends its own alert everywhere', async () => {
    const w = makeWorld();
    const raised: any = await w.emergency.triggerEmergency(body(DISTRICT, 'lockdown'), districtAdmin);
    await w.emergency.clearEmergency(raised.overrideId, clear('tenant', DISTRICT), districtAdmin);
    expect(await emergencyMap(w)).toEqual(only([]));
  });

  it('an alert the district aimed at one school belongs to that school, and the school ends it', async () => {
    const w = makeWorld();
    const raised: any = await w.emergency.triggerEmergency(body(SCHOOL, 'hold'), districtAdmin);
    expect((await listFor(w, schoolAdmin))[0].raisedAbove).toBeUndefined();
    await w.emergency.clearEmergency(raised.overrideId, clear('tenant', SCHOOL), schoolAdmin);
    expect(await emergencyMap(w)).toEqual(only([]));
  });

  it('a school ends its OWN alert while a district alert is on: its own ends, the district’s stays and stays listed', async () => {
    const w = makeWorld();
    const district: any = await w.emergency.triggerEmergency(body(DISTRICT, 'weather'), districtAdmin);
    const own: any = await w.emergency.triggerEmergency(body(SCHOOL, 'lockdown'), schoolAdmin);

    const before = await listFor(w, schoolAdmin);
    expect(before.map((a) => [a.alertId, a.type, a.raisedAbove ?? null])).toEqual([
      [own.overrideId, 'LOCKDOWN', null],
      [district.overrideId, 'WEATHER', { tenantId: DISTRICT, tenantName: 'district name' }],
    ]);
    // The school's own alert is what its screens show, so nothing is claimed
    // about the glass for the one underneath.
    expect(before[1].confirmedCount).toBeNull();

    const res: any = await w.emergency.clearEmergency(own.overrideId, clear('tenant', SCHOOL), schoolAdmin);
    expect(res.success).toBe(true);
    for (const id of SCHOOL_IDS) expect((await w.manifest(id)).emergencyType).toBe('WEATHER');

    const after = await listFor(w, schoolAdmin);
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({
      alertId: district.overrideId,
      type: 'WEATHER',
      scopeType: 'tenant',
      scopeId: SCHOOL,
      screenCount: SCHOOL_IDS.length,
      raisedAbove: { tenantId: DISTRICT, tenantName: 'district name' },
    });
    // Its row is calm now; ending the district's is still refused.
    expect(
      (await refusal(w.emergency.clearEmergency(district.overrideId, clear('tenant', SCHOOL), schoolAdmin))).code,
    ).toBe(CODE);
  });

  it('a one-screen alert of the school ends while the district alert is on', async () => {
    const w = makeWorld();
    await w.emergency.triggerEmergency(body(DISTRICT, 'weather'), districtAdmin);
    const nurse: any = await w.emergency.triggerEmergency(
      { scopeType: 'device', scopeId: 'office', overridePayload: { type: 'medical', severity: 'CRITICAL' } } as any,
      schoolAdmin,
    );
    expect((await w.manifest('office')).emergencyType).toBe('MEDICAL');
    await w.emergency.clearEmergency(nurse.overrideId, clear('device', 'office'), schoolAdmin);
    expect((await w.manifest('office')).emergencyType).toBe('WEATHER');
  });

  it('EMERGENCY_ALERT_IDENTITY_DISABLED: a failed read above refuses nothing either', async () => {
    const w = makeWorld();
    const raised: any = await w.emergency.triggerEmergency(body(DISTRICT, 'lockdown'), districtAdmin);
    failReadsOf(w, DISTRICT);
    process.env.EMERGENCY_ALERT_IDENTITY_DISABLED = '1';
    await expect(
      w.emergency.clearEmergency(raised.overrideId, clear('tenant', SCHOOL), schoolAdmin),
    ).resolves.toMatchObject({ success: true });
  });

  it('EMERGENCY_ALERT_IDENTITY_DISABLED turns the refusal and the marking off', async () => {
    const w = makeWorld();
    const raised: any = await w.emergency.triggerEmergency(body(DISTRICT, 'lockdown'), districtAdmin);
    process.env.EMERGENCY_ALERT_IDENTITY_DISABLED = '1';
    expect((await listFor(w, schoolAdmin))[0].raisedAbove).toBeUndefined();
    await expect(
      w.emergency.clearEmergency(raised.overrideId, clear('tenant', SCHOOL), schoolAdmin),
    ).resolves.toMatchObject({ success: true });
  });
});

describe('GET /emergency/active for a school under a district alert', () => {
  it('lists it as raised above; the district’s own list does not carry the mark', async () => {
    const w = makeWorld();
    const raised: any = await w.emergency.triggerEmergency(body(DISTRICT, 'evacuate', true), districtAdmin);
    const school = await listFor(w, delegatedStaff);
    expect(school).toHaveLength(1);
    expect(school[0]).toMatchObject({
      alertId: raised.overrideId,
      isDrill: true,
      raisedAbove: { tenantId: DISTRICT, tenantName: 'district name' },
    });
    const district = await listFor(w, districtAdmin);
    expect(district).toHaveLength(1);
    expect(district[0].raisedAbove).toBeUndefined();
  });

  it('an alert raised beside or below the caller carries no organisation to go to', async () => {
    const w = makeWorld();
    await w.emergency.triggerEmergency(body(SIBLING, 'hold'), districtAdmin);
    const own: any = await w.emergency.triggerEmergency(body(SCHOOL, 'secure'), schoolAdmin);
    const lists = [...(await listFor(w, schoolAdmin)), ...(await listFor(w, districtAdmin))];
    expect(lists.map((a) => a.alertId)).toContain(own.overrideId);
    expect(lists.every((a) => a.raisedAbove === undefined)).toBe(true);
  });

  it('a school created after the alert went out sees it too', async () => {
    const w = makeWorld();
    const raised: any = await w.emergency.triggerEmergency(body(DISTRICT, 'evacuate'), districtAdmin);
    w.tenants.set('late', tenantRow('late', DISTRICT));
    const lateAdmin = { user: { id: 'u-late', role: 'SCHOOL_ADMIN', tenantId: 'late' } };
    expect(await listFor(w, lateAdmin)).toMatchObject([
      { alertId: raised.overrideId, scopeId: 'late', raisedAbove: { tenantId: DISTRICT, tenantName: 'district name' } },
    ]);
  });

  it('an organisation with nothing above it makes no extra read; one with a parent makes one per level', async () => {
    const w = makeWorld();
    w.client.tenant.findUnique.mockClear();
    await listFor(w, districtAdmin);
    expect(w.client.tenant.findUnique).not.toHaveBeenCalled();
    await listFor(w, schoolAdmin);
    expect(w.client.tenant.findUnique).toHaveBeenCalledTimes(1);
  });
});

/**
 * The dashboard decides whether to show its alert view from GET /tenants. A
 * school's own all-clear leaves the school's row calm, so while the district's
 * alert was still on the school's screens the school's dashboard looked normal.
 */
describe('GET /emergency/active when the organisations above cannot be read', () => {
  it('lists what it could read and says the rest is unknown; nothing extra once it can', async () => {
    const w = makeWorld();
    await w.emergency.triggerEmergency(body(DISTRICT, 'evacuate'), districtAdmin);
    w.tenants.set('late', tenantRow('late', DISTRICT));
    const lateAdmin = { user: { id: 'u-late', role: 'SCHOOL_ADMIN', tenantId: 'late' } };
    const heal = failReadsOf(w, DISTRICT);
    expect(await w.emergency.activeAlerts(lateAdmin)).toEqual({ alerts: [], aboveUnknown: true });
    heal();
    const known: any = await w.emergency.activeAlerts(lateAdmin);
    expect(known).not.toHaveProperty('aboveUnknown');
    expect(known.alerts).toHaveLength(1);
  });
});

describe('a row that is not found is a failed read, never "nothing above" (2026-12-26)', () => {
  it.each([
    ['the organisation above', DISTRICT],
    ['the caller’s own', SCHOOL],
  ])('%s: the list says "unknown", and an all-clear for a group alert is refused', async (_n, missing) => {
    const w = makeWorld();
    const raised: any = await w.emergency.triggerEmergency(
      { scopeType: 'group', scopeId: GYM, overridePayload: { type: 'hold', severity: 'CRITICAL' } } as any,
      schoolAdmin,
    );
    const published = w.published.length;
    w.tenants.delete(missing);
    expect(await w.emergency.activeAlerts(schoolAdmin)).toMatchObject({ aboveUnknown: true });
    await expect(w.emergency.clearEmergency(raised.overrideId, clear('group', GYM), schoolAdmin)).rejects.toMatchObject({
      status: 503,
      response: { code: 'ALERT_RAISER_UNKNOWN' },
    });
    expect(w.published).toHaveLength(published);
    expect(w.overrides.size).toBe(2);
  });

  it('an archived organisation above still ends the walk, and a caller of no organisation is as before', async () => {
    const w = makeWorld();
    w.tenants.get(DISTRICT)!.archivedAt = new Date();
    expect(await w.emergency.activeAlerts(schoolAdmin)).toEqual({ alerts: [] });
    expect(await w.emergency.activeAlerts({ user: { id: 'u-none', role: 'SUPER_ADMIN' } })).toEqual({ alerts: [] });
  });
});

describe('a refused scope leaves an audit row on the caller’s own organisation', () => {
  const attempt = async (w: World, p: () => Promise<unknown>, status: number) => {
    const audits = w.auditLogs.length;
    const published = w.published.length;
    await expect(p()).rejects.toMatchObject({ status });
    expect(w.published).toHaveLength(published);
    return w.auditLogs.slice(audits);
  };

  it.each([
    ['the district', 'tenant', DISTRICT, 403],
    ['a screen that does not exist', 'device', 'no-such-screen', 404],
    ['a screen of another organisation', 'device', 'other-1', 403],
  ] as const)('an all-clear for %s', async (_n, scopeType, scopeId, status) => {
    const w = makeWorld();
    const raised: any = await w.emergency.triggerEmergency(body(DISTRICT, 'lockdown'), districtAdmin);
    const added = await attempt(
      w,
      () => w.emergency.clearEmergency(raised.overrideId, { ...clear(scopeType, scopeId), isDrill: true }, schoolAdmin),
      status,
    );
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ action: CLEAR_REFUSED_ACTION, tenantId: SCHOOL, userId: schoolAdmin.user.id, targetType: scopeType, targetId: scopeId });
    expect(JSON.parse(added[0].details)).toMatchObject({ reason: 'SCOPE_REFUSED', status, isDrill: true, requestedAlertId: raised.overrideId });
    expect(await emergencyMap(w)).toEqual(only(DISTRICT_SCREENS));
  });

  it.each([
    ['a drill', true, 'TRIGGER_EMERGENCY_DRILL_REFUSED'],
    ['a live alert', false, 'TRIGGER_EMERGENCY_REFUSED'],
  ])('%s for the district, by a school', async (_n, isDrill, action) => {
    const w = makeWorld();
    const added = await attempt(w, () => w.emergency.triggerEmergency(body(DISTRICT, 'lockdown', isDrill), schoolAdmin), 403);
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ action, tenantId: SCHOOL, userId: schoolAdmin.user.id, targetType: 'tenant', targetId: DISTRICT });
    expect(JSON.parse(added[0].details)).toMatchObject({ reason: 'SCOPE_REFUSED', status: 403, isDrill });
  });

  it('the refusal stands when that row cannot be written, and a very long target is cut', async () => {
    const w = makeWorld();
    w.client.auditLog.create.mockRejectedValueOnce(new Error('db down'));
    expect(await attempt(w, () => w.emergency.clearEmergency('ovr_x', clear('tenant', DISTRICT), schoolAdmin), 403)).toEqual([]);
    const [row] = await attempt(w, () => w.emergency.clearEmergency('ovr_x', clear('tenant', 'x'.repeat(5000)), schoolAdmin), 403);
    expect(row.targetId).toHaveLength(200);
  });
});

describe('an alert is never sent with an id an all-clear reads as "no id given"', () => {
  const targets = [['tenant', SCHOOL], ['group', GYM], ['device', 'gym-1']] as const;
  const ids = [
    'clear_3f0e9a52-6d1c-4b7e-9a55-0c2f6c1d8e11', 'global_clear', ' clear_x ',
    // Not a plain path segment.
    'a/b', '..', 'ovr 1', 'ovr_é', 'x'.repeat(129),
  ];
  const send = (scopeType: string, scopeId: string, overrideId: string, isDrill: boolean) =>
    ({ scopeType, scopeId, overridePayload: { type: 'lockdown', severity: 'CRITICAL', overrideId, ...(isDrill ? { isDrill } : {}) } }) as any;

  it.each(
    targets.flatMap(([t, id]) => ids.flatMap((o) => [false, true].map((d) => [t, o, d ? 'drill' : 'live', id] as const))),
  )('%s, %j, %s: refused 400; no push, no override row, one audit row', async (scopeType, overrideId, mode, scopeId) => {
    const w = makeWorld();
    const isDrill = mode === 'drill';
    await expect(w.emergency.triggerEmergency(send(scopeType, scopeId, overrideId, isDrill), schoolAdmin)).rejects.toMatchObject({
      status: 400,
      response: { code: 'ALERT_ID_RESERVED', message: expect.stringContaining('not sent') },
    });
    expect(w.published).toEqual([]);
    expect(w.client.screenEmergencyOverride.upsert).not.toHaveBeenCalled();
    expect(w.tenants.get(SCHOOL)!.emergencyStatus).toBe('INACTIVE');
    expect(await emergencyMap(w)).toEqual(only([]));
    expect(w.auditLogs).toHaveLength(1);
    expect(w.auditLogs[0]).toMatchObject({
      action: isDrill ? 'TRIGGER_EMERGENCY_DRILL_REFUSED' : 'TRIGGER_EMERGENCY_REFUSED',
      tenantId: SCHOOL, userId: schoolAdmin.user.id, targetType: scopeType, targetId: scopeId,
    });
    expect(JSON.parse(w.auditLogs[0].details)).toMatchObject({ reason: 'ALERT_ID_RESERVED', status: 400, isDrill, requestedAlertId: overrideId });
  });

  it('the ids this system mints pass, the scheduled drill’s included', () => {
    expect(isSendableAlertId(mintDrillOverrideId())).toBe(true);
    expect(isSendableAlertId('ovr_3f0e9a52-6d1c-4b7e-9a55-0c2f6c1d8e11')).toBe(true);
    expect(isSendableAlertId('x'.repeat(128))).toBe(true);
  });

  it.each(targets)('%s: an ordinary id still works', async (scopeType, scopeId) => {
    const w = makeWorld();
    const res: any = await w.emergency.triggerEmergency(send(scopeType, scopeId, 'ovr_ordinary', false), schoolAdmin);
    expect(res).toMatchObject({ success: true, overrideId: 'ovr_ordinary' });
    expect((await emergencyMap(w))['gym-1']).toBe(true);
  });
});

describe('GET /tenants — the dashboard is told of an alert from above for as long as the screens show it', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { TenantsController } = require('../tenants/tenants.controller');
  const infoFor = (w: World, who: any): Promise<any> =>
    new TenantsController({ client: w.client }, {} as any, {} as any).getTenantInfo(who);

  it.each([
    ['a live alert', false],
    ['a drill', true],
  ])('%s from the district, the school raises its own and ends it: still active, until the district ends it', async (_n, isDrill) => {
    const w = makeWorld();
    const district: any = await w.emergency.triggerEmergency(body(DISTRICT, 'weather', isDrill), districtAdmin);
    expect(await infoFor(w, schoolAdmin)).toMatchObject({ emergencyStatus: 'CRITICAL', emergencyIsDrill: isDrill });

    const own: any = await w.emergency.triggerEmergency(body(SCHOOL, 'secure', isDrill), schoolAdmin);
    expect(await infoFor(w, schoolAdmin)).toMatchObject({ emergencyStatus: 'CRITICAL', emergencyAlertId: own.overrideId });

    await w.emergency.clearEmergency(
      own.overrideId,
      { ...clear('tenant', SCHOOL), ...(isDrill ? { isDrill: true } : {}) },
      schoolAdmin,
    );
    // The school's own row is calm, and its screens are back on the district's alert.
    expect(w.tenants.get(SCHOOL)!.emergencyStatus).toBe('INACTIVE');
    for (const id of SCHOOL_IDS) expect((await w.manifest(id)).emergencyType).toBe('WEATHER');
    for (const who of [schoolAdmin, delegatedStaff]) {
      expect(await infoFor(w, who)).toMatchObject({
        id: SCHOOL,
        name: tenantRow(SCHOOL, DISTRICT).name,
        emergencyStatus: 'CRITICAL',
        emergencyIsDrill: isDrill,
        emergencyAlertId: district.overrideId,
        emergencyScopedAlertActive: false,
      });
    }
    // Being told of it changes nothing about who may end it.
    expect(w.tenants.get(SCHOOL)!.emergencyStatus).toBe('INACTIVE');
    expect(
      (await refusal(w.emergency.clearEmergency(district.overrideId, clear('tenant', SCHOOL), schoolAdmin))).code,
    ).toBe(CODE);

    await w.emergency.clearEmergency(
      district.overrideId,
      { ...clear('tenant', DISTRICT), ...(isDrill ? { isDrill: true } : {}) },
      districtAdmin,
    );
    expect(await infoFor(w, schoolAdmin)).toMatchObject({ emergencyStatus: 'INACTIVE' });
  });

  it('a school created after the alert went out is told too', async () => {
    const w = makeWorld();
    await w.emergency.triggerEmergency(body(DISTRICT, 'evacuate'), districtAdmin);
    w.tenants.set('late', tenantRow('late', DISTRICT));
    const lateAdmin = { user: { id: 'u-late', role: 'SCHOOL_ADMIN', tenantId: 'late' } };
    expect((await infoFor(w, lateAdmin)).emergencyStatus).toBe('CRITICAL');
  });

  it('a school’s alert is not the district’s, nor another school’s', async () => {
    const w = makeWorld();
    await w.emergency.triggerEmergency(body(SCHOOL, 'hold'), schoolAdmin);
    expect((await infoFor(w, districtAdmin)).emergencyStatus).toBe('INACTIVE');
    const siblingAdmin = { user: { id: 'u-sib', role: 'SCHOOL_ADMIN', tenantId: SIBLING } };
    expect((await infoFor(w, siblingAdmin)).emergencyStatus).toBe('INACTIVE');
  });

  it('when the organisations above cannot be read it says so: "unknown", never "nothing is on", and never an error', async () => {
    const w = makeWorld();
    const heal = failReadsOf(w, DISTRICT);
    expect(await infoFor(w, schoolAdmin)).toMatchObject({ emergencyStatus: 'INACTIVE', emergencyStateUnknown: true });
    heal();
    expect(await infoFor(w, schoolAdmin)).not.toHaveProperty('emergencyStateUnknown');
    expect(await infoFor(w, districtAdmin)).not.toHaveProperty('emergencyStateUnknown');
  });

  it('when the one-screen and group alerts cannot be read it says so too', async () => {
    const w = makeWorld();
    w.client.screenEmergencyOverride.findMany.mockRejectedValueOnce(new Error('pooler stall'));
    expect(await infoFor(w, schoolAdmin)).toMatchObject({ emergencyScopedAlertActive: false, emergencyStateUnknown: true });
  });

  it('EMERGENCY_ALERT_IDENTITY_DISABLED: its own row only, like the alert list', async () => {
    const w = makeWorld();
    await w.emergency.triggerEmergency(body(DISTRICT, 'evacuate'), districtAdmin);
    w.tenants.set('late', tenantRow('late', DISTRICT));
    process.env.EMERGENCY_ALERT_IDENTITY_DISABLED = '1';
    const lateAdmin = { user: { id: 'u-late', role: 'SCHOOL_ADMIN', tenantId: 'late' } };
    expect((await infoFor(w, lateAdmin)).emergencyStatus).toBe('INACTIVE');
  });

  it('costs one read per level above, and none with nothing above or an alert of its own', async () => {
    const w = makeWorld();
    const reads = async (who: any) => {
      w.client.tenant.findUnique.mockClear();
      await infoFor(w, who);
      return w.client.tenant.findUnique.mock.calls.length;
    };
    expect(await reads(districtAdmin)).toBe(1);
    expect(await reads(schoolAdmin)).toBe(2);
    await w.emergency.triggerEmergency(body(SCHOOL, 'hold'), schoolAdmin);
    expect(await reads(schoolAdmin)).toBe(1);
  });
});

describe('over real HTTP', () => {
  let app: INestApplication | undefined;
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it('403 with the code and the raiser’s name and id on the wire, and nothing else about the district', async () => {
    const w = makeWorld();
    const raised: any = await w.emergency.triggerEmergency(body(DISTRICT, 'lockdown'), districtAdmin);
    class SchoolSession implements CanActivate {
      canActivate(ctx: ExecutionContext): boolean {
        ctx.switchToHttp().getRequest().user = { ...schoolAdmin.user };
        return true;
      }
    }
    const moduleRef = await Test.createTestingModule({
      controllers: [EmergencyController],
      providers: [
        { provide: PrismaService, useValue: { client: w.client } },
        { provide: RedisService, useValue: w.redis },
        { provide: WebsocketSignerService, useValue: { signMessage: () => ({ signature: 'sig' }) } },
        { provide: WebhookDispatchService, useValue: { dispatch: jest.fn() } },
        { provide: GpioService, useValue: { driveStatusLampForEmergency: jest.fn() } },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue(new SchoolSession())
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();

    const res = await request(app.getHttpServer())
      .post(`/api/v1/emergency/${raised.overrideId}/all-clear`)
      .send({ scopeType: 'tenant', scopeId: SCHOOL });

    expect(res.status).toBe(403);
    expect(res.body).toEqual({
      error: true,
      code: CODE,
      message: 'This alert was raised by district name. Only they can end it, so nothing was cleared.',
      raisedByName: 'district name',
      raisedById: DISTRICT,
    });
  });
});
