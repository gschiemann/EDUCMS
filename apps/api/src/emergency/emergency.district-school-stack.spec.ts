/**
 * A district alert and a school's own alert, together (2026-12-02).
 *
 * THE RULE. A tenant holds every tenant-wide alert aimed at it: the one on
 * its screens and the ones it covers (`Tenant.emergencyDisplaced`). The
 * screens show the alert that ranks highest (`tenant-alert-stack.ts`
 * `compareTenantAlerts`: live over drill, then severity, then incident type,
 * then the newer). Ending an alert takes it out of every tenant that holds
 * it; a tenant still holding another alert goes back to it, and the signed
 * push it gets names the alert its manifest now shows. A school's own
 * all-clear never ends the district's alert, and a district all-clear never
 * ends a school's own.
 *
 * Driven through the REAL emergency controller and read back through the
 * REAL manifest handler (emergency.targeting.world.ts), so every glass
 * assertion is what a screen would show. Every combination: school then
 * district, district then school, each clear order, live and drill.
 */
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
  makeWorld,
  makeWritesLazyAndTransactional,
  schoolAdmin,
  districtAdmin,
} from './emergency.targeting.world';

jest.mock('../security/required-secret', () => ({
  requireSecret: (_name: string, opts?: { devFallback?: string }) =>
    opts?.devFallback ?? 'test_secret_32_chars_padded_here_ok',
}));

type World = ReturnType<typeof makeWorld>;

const live = (scopeId: string, type: string) =>
  ({
    scopeType: 'tenant',
    scopeId,
    overridePayload: { type, severity: 'CRITICAL' },
  }) as any;
const drill = (scopeId: string, type: string) =>
  ({
    scopeType: 'tenant',
    scopeId,
    overridePayload: { type, severity: 'CRITICAL', isDrill: true },
  }) as any;
const clearBody = (scopeId: string, isDrill = false) =>
  ({ scopeType: 'tenant', scopeId, ...(isDrill ? { isDrill: true } : {}) }) as any;

const SIB = 'sib-1';
const DIST = 'district-1';

beforeEach(() => {
  resetManifestCacheForTests();
  resetEmergencyRevForTests('origin-district-school-stack');
  for (const id of [DISTRICT, SCHOOL, SIBLING, OTHER])
    invalidateTenantState(id);
  delete process.env.EMERGENCY_ALERT_STACK_DISABLED;
});
afterAll(() => {
  delete process.env.EMERGENCY_ALERT_STACK_DISABLED;
});

/** Every signed message the controller published, in order. */
function capture(w: World) {
  const sent: Array<{ channel: string; type: string; payload: any; at: number }> = [];
  const real = w.redis.publish;
  w.redis.publish = jest.fn(async (channel: string, msg: any) => {
    sent.push({ channel, type: msg?.type, payload: msg?.payload, at: performance.now() });
    return real(channel, msg);
  });
  return sent;
}

/** What a screen's manifest puts on the glass: the alert type, or null. */
async function glass(w: World, screenId: string): Promise<string | null> {
  const m = await w.manifest(screenId);
  return m?.isEmergency === true ? String(m.emergencyType) : null;
}

/** The glass of one school screen, the sibling and the district office. */
async function picture(w: World) {
  for (const id of [DISTRICT, SCHOOL, SIBLING]) invalidateTenantState(id);
  const school = await glass(w, 'lobby');
  // Every screen of the school shows the same tenant-wide alert.
  for (const id of SCHOOL_IDS) expect(await glass(w, id)).toBe(school);
  return { school, sibling: await glass(w, SIB), district: await glass(w, DIST) };
}

const trigger = (w: World, body: any, who: any) =>
  w.emergency.triggerEmergency(body, who) as Promise<any>;
const end = (w: World, id: string, scopeId: string, who: any, isDrill = false) =>
  w.emergency.clearEmergency(id, clearBody(scopeId, isDrill), who) as Promise<any>;

// ═══ 1. School first, then the district ════════════════════════════════════

describe('1. the school raises its own alert, then the district raises one', () => {
  it('school LOCKDOWN, district HOLD: the school keeps its LOCKDOWN on glass the whole time', async () => {
    const w = makeWorld();
    const sent = capture(w);
    const lockdown = await trigger(w, live(SCHOOL, 'lockdown'), schoolAdmin);
    sent.length = 0;
    const hold = await trigger(w, live(DISTRICT, 'hold'), districtAdmin);

    expect(await picture(w)).toEqual({ school: 'LOCKDOWN', sibling: 'HOLD', district: 'HOLD' });
    // The lower alert was not pushed to the school's screens: push and
    // manifest agree (the HOLD would have flashed over the LOCKDOWN).
    expect(sent.filter((m) => m.channel === `tenant:${SCHOOL}`)).toEqual([]);
    expect(hold.coveredTenantIds).toEqual([SCHOOL]);
    expect(w.tenants.get(SCHOOL)).toMatchObject({ emergencyAlertId: lockdown.overrideId });

    await end(w, hold.overrideId, DISTRICT, districtAdmin);
    expect(await picture(w)).toEqual({ school: 'LOCKDOWN', sibling: null, district: null });

    await end(w, lockdown.overrideId, SCHOOL, schoolAdmin);
    expect(await picture(w)).toEqual({ school: null, sibling: null, district: null });
  });

  it('school HOLD, district LOCKDOWN, district clears first: the school is back on its own HOLD', async () => {
    const w = makeWorld();
    const sent = capture(w);
    const hold = await trigger(w, live(SCHOOL, 'hold'), schoolAdmin);
    const lockdown = await trigger(w, live(DISTRICT, 'lockdown'), districtAdmin);
    expect(await picture(w)).toEqual({ school: 'LOCKDOWN', sibling: 'LOCKDOWN', district: 'LOCKDOWN' });

    sent.length = 0;
    const res = await end(w, lockdown.overrideId, DISTRICT, districtAdmin);
    expect(await picture(w)).toEqual({ school: 'HOLD', sibling: null, district: null });
    expect(w.tenants.get(SCHOOL)).toMatchObject({
      emergencyStatus: 'CRITICAL',
      emergencyType: 'HOLD',
      emergencyAlertId: hold.overrideId,
    });
    expect(res.restoredTenantIds).toEqual([SCHOOL]);
    // Push and manifest agree: the school is never told "all clear"; it gets
    // the signed alert its manifest shows, and its revision says one is up.
    const toSchool = sent.filter((m) => m.channel === `tenant:${SCHOOL}`);
    expect(toSchool.map((m) => m.type)).toEqual(['OVERRIDE']);
    expect(toSchool[0].payload).toMatchObject({ overrideId: hold.overrideId, type: 'hold' });
    expect(localTenantEmergencyEpoch(SCHOOL)).toMatchObject({ active: true });
    expect(String(localTenantEmergencyEpoch(SCHOOL)?.alert?.type).toUpperCase()).toBe('HOLD');
    // The sibling and the district were released.
    expect(sent.filter((m) => m.type === 'ALL_CLEAR').map((m) => m.channel).sort()).toEqual(
      [`tenant:${DISTRICT}`, `tenant:${SIBLING}`].sort(),
    );

    await end(w, hold.overrideId, SCHOOL, schoolAdmin);
    expect(await picture(w)).toEqual({ school: null, sibling: null, district: null });
  });

  it('school HOLD, district LOCKDOWN, school clears its own HOLD first: the district LOCKDOWN stays everywhere', async () => {
    const w = makeWorld();
    const hold = await trigger(w, live(SCHOOL, 'hold'), schoolAdmin);
    const lockdown = await trigger(w, live(DISTRICT, 'lockdown'), districtAdmin);

    await end(w, hold.overrideId, SCHOOL, schoolAdmin);
    expect(await picture(w)).toEqual({ school: 'LOCKDOWN', sibling: 'LOCKDOWN', district: 'LOCKDOWN' });
    // The school still holds the district's alert on its own row.
    expect(w.tenants.get(SCHOOL)).toMatchObject({
      emergencyStatus: 'CRITICAL',
      emergencyAlertId: lockdown.overrideId,
    });

    await end(w, lockdown.overrideId, DISTRICT, districtAdmin);
    // The HOLD the school ended does not come back.
    expect(await picture(w)).toEqual({ school: null, sibling: null, district: null });
  });
});

// ═══ 2. The district first, then the school ════════════════════════════════

describe('2. the district raises an alert, then the school raises its own', () => {
  it('district LOCKDOWN, school HOLD: the LOCKDOWN stays on the school; the school ending its HOLD leaves it there', async () => {
    const w = makeWorld();
    const sent = capture(w);
    const lockdown = await trigger(w, live(DISTRICT, 'lockdown'), districtAdmin);
    sent.length = 0;
    const hold = await trigger(w, live(SCHOOL, 'hold'), schoolAdmin);
    expect(await picture(w)).toEqual({ school: 'LOCKDOWN', sibling: 'LOCKDOWN', district: 'LOCKDOWN' });
    expect(sent.filter((m) => m.channel === `tenant:${SCHOOL}`)).toEqual([]);
    expect(hold.coveredTenantIds).toEqual([SCHOOL]);

    await end(w, hold.overrideId, SCHOOL, schoolAdmin);
    expect(await picture(w)).toEqual({ school: 'LOCKDOWN', sibling: 'LOCKDOWN', district: 'LOCKDOWN' });
    expect(w.tenants.get(SCHOOL)).toMatchObject({
      emergencyStatus: 'CRITICAL',
      emergencyAlertId: lockdown.overrideId,
    });

    await end(w, lockdown.overrideId, DISTRICT, districtAdmin);
    expect(await picture(w)).toEqual({ school: null, sibling: null, district: null });
  });

  it('district LOCKDOWN, school HOLD, district clears first: the school is back on its own HOLD', async () => {
    const w = makeWorld();
    const sent = capture(w);
    const lockdown = await trigger(w, live(DISTRICT, 'lockdown'), districtAdmin);
    const hold = await trigger(w, live(SCHOOL, 'hold'), schoolAdmin);
    sent.length = 0;
    await end(w, lockdown.overrideId, DISTRICT, districtAdmin);
    expect(await picture(w)).toEqual({ school: 'HOLD', sibling: null, district: null });
    const toSchool = sent.filter((m) => m.channel === `tenant:${SCHOOL}`);
    expect(toSchool.map((m) => [m.type, m.payload?.overrideId])).toEqual([['OVERRIDE', hold.overrideId]]);

    await end(w, hold.overrideId, SCHOOL, schoolAdmin);
    expect(await picture(w)).toEqual({ school: null, sibling: null, district: null });
  });

  it('district HOLD, school LOCKDOWN: the school ending its LOCKDOWN goes back to the district HOLD, on its own row', async () => {
    const w = makeWorld();
    const sent = capture(w);
    const hold = await trigger(w, live(DISTRICT, 'hold'), districtAdmin);
    const lockdown = await trigger(w, live(SCHOOL, 'lockdown'), schoolAdmin);
    expect(await picture(w)).toEqual({ school: 'LOCKDOWN', sibling: 'HOLD', district: 'HOLD' });

    sent.length = 0;
    await end(w, lockdown.overrideId, SCHOOL, schoolAdmin);
    expect(await picture(w)).toEqual({ school: 'HOLD', sibling: 'HOLD', district: 'HOLD' });
    expect(w.tenants.get(SCHOOL)).toMatchObject({
      emergencyStatus: 'CRITICAL',
      emergencyType: 'HOLD',
      emergencyAlertId: hold.overrideId,
    });
    // Nothing was pushed to the district or the sibling, and the school got
    // the HOLD its manifest now shows, never an all-clear.
    expect(sent.map((m) => [m.channel, m.type])).toEqual([[`tenant:${SCHOOL}`, 'OVERRIDE']]);

    await end(w, hold.overrideId, DISTRICT, districtAdmin);
    expect(await picture(w)).toEqual({ school: null, sibling: null, district: null });
  });

  it('district HOLD, school LOCKDOWN, district clears first: the school keeps its LOCKDOWN and gets no push', async () => {
    const w = makeWorld();
    const sent = capture(w);
    const hold = await trigger(w, live(DISTRICT, 'hold'), districtAdmin);
    const lockdown = await trigger(w, live(SCHOOL, 'lockdown'), schoolAdmin);
    sent.length = 0;
    const res = await end(w, hold.overrideId, DISTRICT, districtAdmin);
    expect(await picture(w)).toEqual({ school: 'LOCKDOWN', sibling: null, district: null });
    expect(res.keptTenantIds).toEqual([SCHOOL]);
    expect(sent.filter((m) => m.channel === `tenant:${SCHOOL}`)).toEqual([]);

    await end(w, lockdown.overrideId, SCHOOL, schoolAdmin);
    // The district HOLD that ended does not come back.
    expect(await picture(w)).toEqual({ school: null, sibling: null, district: null });
  });
});

// ═══ 3. Drills ═════════════════════════════════════════════════════════════

describe('3. drills stack the same way, and live still beats drill', () => {
  it('district LOCKDOWN drill, school HOLD drill: End Drill at the district gives the school its own drill back', async () => {
    const w = makeWorld();
    const d = await trigger(w, drill(DISTRICT, 'lockdown'), districtAdmin);
    const s = await trigger(w, drill(SCHOOL, 'hold'), schoolAdmin);
    expect(await picture(w)).toEqual({ school: 'LOCKDOWN', sibling: 'LOCKDOWN', district: 'LOCKDOWN' });

    await end(w, d.overrideId, DISTRICT, districtAdmin, true);
    expect(await picture(w)).toEqual({ school: 'HOLD', sibling: null, district: null });
    expect(w.tenants.get(SCHOOL)).toMatchObject({ emergencyIsDrill: true, emergencyAlertId: s.overrideId });

    await end(w, s.overrideId, SCHOOL, schoolAdmin, true);
    expect(await picture(w)).toEqual({ school: null, sibling: null, district: null });
  });

  it('school LOCKDOWN drill, district HOLD drill: the school keeps its drill; the school ending it leaves the district drill', async () => {
    const w = makeWorld();
    const s = await trigger(w, drill(SCHOOL, 'lockdown'), schoolAdmin);
    const d = await trigger(w, drill(DISTRICT, 'hold'), districtAdmin);
    expect(await picture(w)).toEqual({ school: 'LOCKDOWN', sibling: 'HOLD', district: 'HOLD' });

    await end(w, s.overrideId, SCHOOL, schoolAdmin, true);
    expect(await picture(w)).toEqual({ school: 'HOLD', sibling: 'HOLD', district: 'HOLD' });

    await end(w, d.overrideId, DISTRICT, districtAdmin, true);
    expect(await picture(w)).toEqual({ school: null, sibling: null, district: null });
  });

  it('a district drill, then a LIVE school alert: the live alert ends the drill everywhere, and it never comes back', async () => {
    const w = makeWorld();
    await trigger(w, drill(DISTRICT, 'hold'), districtAdmin);
    const live1 = await trigger(w, live(SCHOOL, 'medical'), schoolAdmin);
    expect(await picture(w)).toEqual({ school: 'MEDICAL', sibling: null, district: null });
    expect(w.tenants.get(SCHOOL)!.emergencyDisplaced ?? null).toBeNull();

    await end(w, live1.overrideId, SCHOOL, schoolAdmin);
    expect(await picture(w)).toEqual({ school: null, sibling: null, district: null });
  });

  it('a school drill, then a LIVE district alert: the drill ends, and the district clear releases everything', async () => {
    const w = makeWorld();
    await trigger(w, drill(SCHOOL, 'lockdown'), schoolAdmin);
    const d = await trigger(w, live(DISTRICT, 'hold'), districtAdmin);
    expect(await picture(w)).toEqual({ school: 'HOLD', sibling: 'HOLD', district: 'HOLD' });

    await end(w, d.overrideId, DISTRICT, districtAdmin);
    expect(await picture(w)).toEqual({ school: null, sibling: null, district: null });
  });

  it('a drill is still refused while a live alert is up anywhere in the organisation, either way round', async () => {
    const w = makeWorld();
    await trigger(w, live(SCHOOL, 'hold'), schoolAdmin);
    await expect(trigger(w, drill(DISTRICT, 'lockdown'), districtAdmin)).rejects.toMatchObject({ status: 409 });
    expect(await picture(w)).toEqual({ school: 'HOLD', sibling: null, district: null });

    const w2 = makeWorld();
    await trigger(w2, live(DISTRICT, 'hold'), districtAdmin);
    await expect(trigger(w2, drill(SCHOOL, 'lockdown'), schoolAdmin)).rejects.toMatchObject({ status: 409 });
    expect(await picture(w2)).toEqual({ school: 'HOLD', sibling: 'HOLD', district: 'HOLD' });
  });
});

// ═══ 4. The audit trail ════════════════════════════════════════════════════

describe('4. every trigger and every clear writes its row on every tenant it reached', () => {
  it('a covered district alert is on the school trail when it starts and when it ends', async () => {
    const w = makeWorld();
    const lockdown = await trigger(w, live(SCHOOL, 'lockdown'), schoolAdmin);
    const hold = await trigger(w, live(DISTRICT, 'hold'), districtAdmin);
    const startRow = w.auditLogs.find(
      (a) => a.tenantId === SCHOOL && a.action === 'TRIGGER_EMERGENCY' && JSON.parse(a.details).overrideId === hold.overrideId,
    );
    expect(JSON.parse(startRow!.details)).toMatchObject({
      shownOnGlass: false,
      coveredBy: { alertId: lockdown.overrideId, type: 'LOCKDOWN', isDrill: false },
    });

    await end(w, hold.overrideId, DISTRICT, districtAdmin);
    const cleared = w.auditLogs
      .filter((a) => a.action === 'CLEAR_EMERGENCY' && JSON.parse(a.details).overrideId === hold.overrideId)
      .map((a) => a.tenantId)
      .sort();
    expect(cleared).toEqual([DISTRICT, SCHOOL, SIBLING].sort());
    const schoolClear = w.auditLogs.find(
      (a) => a.tenantId === SCHOOL && a.action === 'CLEAR_EMERGENCY' && JSON.parse(a.details).overrideId === hold.overrideId,
    );
    expect(JSON.parse(schoolClear!.details)).toMatchObject({
      stillShowing: { alertId: lockdown.overrideId, type: 'LOCKDOWN' },
    });
  });
});

// ═══ 5. The lists the operators see ════════════════════════════════════════

describe('5. GET /emergency/active lists a covered alert, so its own operators can end it', () => {
  it('district LOCKDOWN over a school HOLD: both admins see both, the HOLD marked as not on the screens', async () => {
    const w = makeWorld();
    const lockdown = await trigger(w, live(DISTRICT, 'lockdown'), districtAdmin);
    const hold = await trigger(w, live(SCHOOL, 'hold'), schoolAdmin);

    const schoolList = ((await w.emergency.activeAlerts(schoolAdmin)) as any).alerts
      .filter((a: any) => a.scopeType === 'tenant')
      .map((a: any) => [a.scopeId, a.alertId, a.type, a.onGlass]);
    expect(schoolList).toEqual([
      [SCHOOL, lockdown.overrideId, 'LOCKDOWN', true],
      [SCHOOL, hold.overrideId, 'HOLD', false],
    ]);
    const districtList = ((await w.emergency.activeAlerts(districtAdmin)) as any).alerts
      .filter((a: any) => a.scopeType === 'tenant')
      .map((a: any) => [a.scopeId, a.alertId, a.onGlass]);
    expect(districtList).toEqual([
      [DISTRICT, lockdown.overrideId, true],
      [SCHOOL, hold.overrideId, false],
    ]);
    // The dashboard's confirm step words its note from this.
    expect(((await w.emergency.activeAlerts(districtAdmin)) as any).alertStack).toBe('on');
    process.env.EMERGENCY_ALERT_STACK_DISABLED = 'true';
    expect(((await w.emergency.activeAlerts(districtAdmin)) as any).alertStack).toBe('off');
  });
});

// ═══ 6. Location mode: the per-screen rows agree with the tenant ═══════════

describe('6. a school in location mode keeps the same picture on its per-screen rows', () => {
  it('school HOLD, district LOCKDOWN, district clears: every school screen is back on the HOLD', async () => {
    const w = makeWorld();
    w.tenants.get(SCHOOL)!.locationBasedEmergencyEnabled = true;
    const hold = await trigger(w, live(SCHOOL, 'hold'), schoolAdmin);
    const lockdown = await trigger(w, live(DISTRICT, 'lockdown'), districtAdmin);
    expect((await picture(w)).school).toBe('LOCKDOWN');
    await end(w, lockdown.overrideId, DISTRICT, districtAdmin);
    expect(await picture(w)).toEqual({ school: 'HOLD', sibling: null, district: null });
    for (const r of [...w.overrides.values()].filter((o) => o.tenantId === SCHOOL))
      expect(r.alertId).toBe(hold.overrideId);
    await end(w, hold.overrideId, SCHOOL, schoolAdmin);
    expect(await picture(w)).toEqual({ school: null, sibling: null, district: null });
  });

  it('school LOCKDOWN, district HOLD: the per-screen rows keep the LOCKDOWN on top', async () => {
    const w = makeWorld();
    w.tenants.get(SCHOOL)!.locationBasedEmergencyEnabled = true;
    await trigger(w, live(SCHOOL, 'lockdown'), schoolAdmin);
    const hold = await trigger(w, live(DISTRICT, 'hold'), districtAdmin);
    expect((await picture(w)).school).toBe('LOCKDOWN');
    await end(w, hold.overrideId, DISTRICT, districtAdmin);
    expect((await picture(w)).school).toBe('LOCKDOWN');
  });
});

// ═══ 7. A school cannot take a district alert off its own screens ══════════

describe('7. a school ending the district alert at its own building', () => {
  /** What reached the school's channel, and what its revision says. */
  const schoolSide = (sent: Array<{ channel: string; type: string; payload: any; at?: number }>) => ({
    pushes: sent
      .filter((m) => m.channel === `tenant:${SCHOOL}`)
      .map((m) => `${m.type}:${String(m.payload?.type ?? '')}`),
    rev: localTenantEmergencyEpoch(SCHOOL)?.active
      ? String(localTenantEmergencyEpoch(SCHOOL)?.alert?.type ?? '').toUpperCase()
      : null,
  });

  it('with its own lower alert underneath, the district LOCKDOWN stays on the glass, and the push and the revision say LOCKDOWN too', async () => {
    const w = makeWorld();
    const lockdown = await trigger(w, live(DISTRICT, 'lockdown'), districtAdmin);
    await trigger(w, live(SCHOOL, 'hold'), schoolAdmin);
    const sent = capture(w);
    const res = await end(w, lockdown.overrideId, SCHOOL, schoolAdmin);
    expect((await picture(w)).school).toBe('LOCKDOWN');
    // No lower alert's signed push and no all-clear reach the school while
    // its manifest shows the district LOCKDOWN; its revision describes it.
    expect(schoolSide(sent)).toEqual({ pushes: [], rev: 'LOCKDOWN' });
    expect(res.restoredTenantIds).toEqual([]);
    // The school's trail says what its screens show.
    const row = w.auditLogs
      .filter((a: any) => a.tenantId === SCHOOL && a.action === 'CLEAR_EMERGENCY')
      .map((a: any) => JSON.parse(a.details))
      .pop();
    expect(row.onScreensFromAbove).toMatchObject({ type: 'LOCKDOWN', originTenantId: DISTRICT });
  });

  it('with nothing of its own, the school gets no all-clear: the district LOCKDOWN stays on its glass', async () => {
    const w = makeWorld();
    const lockdown = await trigger(w, live(DISTRICT, 'lockdown'), districtAdmin);
    const sent = capture(w);
    await end(w, lockdown.overrideId, SCHOOL, schoolAdmin);
    expect((await picture(w)).school).toBe('LOCKDOWN');
    expect(schoolSide(sent)).toEqual({ pushes: [], rev: 'LOCKDOWN' });
  });

  it('a later, lower school alert is not pushed over the district LOCKDOWN its manifest shows', async () => {
    const w = makeWorld();
    const lockdown = await trigger(w, live(DISTRICT, 'lockdown'), districtAdmin);
    await trigger(w, live(SCHOOL, 'hold'), schoolAdmin);
    await end(w, lockdown.overrideId, SCHOOL, schoolAdmin);
    // The district's row is in the manifest's cache (a screen just read its
    // manifest), so the trigger has the answer when it dispatches.
    for (const id of [DISTRICT, SCHOOL, SIBLING]) invalidateTenantState(id);
    expect(await glass(w, 'lobby')).toBe('LOCKDOWN');
    const sent = capture(w);
    const secure = await trigger(w, live(SCHOOL, 'secure'), schoolAdmin);
    expect((await picture(w)).school).toBe('LOCKDOWN');
    expect(schoolSide(sent)).toEqual({ pushes: [], rev: 'LOCKDOWN' });
    expect(secure.coveredTenantIds).toEqual([SCHOOL]);
    // Once the district ends its LOCKDOWN, the school's own SECURE is pushed.
    sent.length = 0;
    await end(w, lockdown.overrideId, DISTRICT, districtAdmin);
    expect((await picture(w)).school).toBe('SECURE');
    expect(schoolSide(sent)).toEqual({ pushes: ['OVERRIDE:secure'], rev: 'SECURE' });
  });
});

// ═══ 8. The kill switch ════════════════════════════════════════════════════

describe('8. EMERGENCY_ALERT_STACK_DISABLED: one alert per tenant, the newest, as before', () => {
  it('set: the district alert replaces the school alert, and its clear leaves the school calm', async () => {
    process.env.EMERGENCY_ALERT_STACK_DISABLED = '1';
    const w = makeWorld();
    await trigger(w, live(SCHOOL, 'lockdown'), schoolAdmin);
    const hold = await trigger(w, live(DISTRICT, 'hold'), districtAdmin);
    expect(await picture(w)).toEqual({ school: 'HOLD', sibling: 'HOLD', district: 'HOLD' });
    await end(w, hold.overrideId, DISTRICT, districtAdmin);
    expect(await picture(w)).toEqual({ school: null, sibling: null, district: null });
  });

  it('set, district first: the newer school HOLD is what its manifest, its push and its revision all show', async () => {
    process.env.EMERGENCY_ALERT_STACK_DISABLED = '1';
    const w = makeWorld();
    await trigger(w, live(DISTRICT, 'lockdown'), districtAdmin);
    const sent = capture(w);
    await trigger(w, live(SCHOOL, 'hold'), schoolAdmin);
    expect(await picture(w)).toEqual({ school: 'HOLD', sibling: 'LOCKDOWN', district: 'LOCKDOWN' });
    const toSchool = sent.filter((m) => m.channel === `tenant:${SCHOOL}`);
    expect(toSchool.map((m) => `${m.type}:${m.payload?.type}`)).toEqual(['OVERRIDE:hold']);
    expect(String(localTenantEmergencyEpoch(SCHOOL)?.alert?.type).toUpperCase()).toBe('HOLD');
  });
});

// ═══ 9. Races: every write is a compare-and-set on the row as read ═════════

describe('9. a school alert that lands while the district acts is never lost', () => {
  it('the district trigger read the school calm, the school raised LOCKDOWN before the commit: the school keeps it on glass, the HOLD under it', async () => {
    const w = makeWorld();
    makeWritesLazyAndTransactional(w);
    const schoolCalm = { ...w.tenants.get(SCHOOL) };
    await trigger(w, live(SCHOOL, 'lockdown'), schoolAdmin);
    // The district trigger's walk sees the school as it was before its
    // LOCKDOWN committed (one read; a read after the commit sees it).
    const realFindMany = w.client.tenant.findMany;
    let stale = 0;
    w.client.tenant.findMany = jest.fn(async (args: any) => {
      const rows = await realFindMany(args);
      return (args?.where?.parentId || args?.where?.OR) && stale++ === 0
        ? rows.map((r: any) => (r.id === SCHOOL ? { ...r, ...schoolCalm } : r))
        : rows;
    });
    const hold = await trigger(w, live(DISTRICT, 'hold'), districtAdmin);
    expect(await picture(w)).toEqual({ school: 'LOCKDOWN', sibling: 'HOLD', district: 'HOLD' });
    expect(hold.coveredTenantIds).toEqual([SCHOOL]);
    // The school's revision carries the alert its screens show.
    expect(String(localTenantEmergencyEpoch(SCHOOL)?.alert?.type).toUpperCase()).toBe('LOCKDOWN');

    await end(w, hold.overrideId, DISTRICT, districtAdmin);
    expect(await picture(w)).toEqual({ school: 'LOCKDOWN', sibling: null, district: null });
  });

  it('the district all-clear read the school before it raised its own alert: the school keeps it', async () => {
    const w = makeWorld();
    makeWritesLazyAndTransactional(w);
    const lockdown = await trigger(w, live(DISTRICT, 'lockdown'), districtAdmin);
    const schoolAsRead = { ...w.tenants.get(SCHOOL) };
    const hold = await trigger(w, live(SCHOOL, 'hold'), schoolAdmin);
    const realFindMany = w.client.tenant.findMany;
    let stale = 0;
    w.client.tenant.findMany = jest.fn(async (args: any) => {
      const rows = await realFindMany(args);
      return args?.select?.emergencyStackRev && stale++ === 0
        ? rows.map((r: any) => (r.id === SCHOOL ? { ...r, ...schoolAsRead } : r))
        : rows;
    });
    const res = await end(w, lockdown.overrideId, DISTRICT, districtAdmin);
    expect(await picture(w)).toEqual({ school: 'HOLD', sibling: null, district: null });
    expect(res.restoredTenantIds).toEqual([SCHOOL]);
    expect(w.tenants.get(SCHOOL)).toMatchObject({ emergencyAlertId: hold.overrideId });
  });
});

// ═══ 10. The dispatch waits for no read, and no unanswered read withholds it ═

describe('10. the reads behind a push decision: never a later alert, never a withheld one', () => {
  /** Shortened budgets, so "did not wait" and "waited the budget" are far apart. */
  const BUDGET_MS = 300;
  /** Well under the budget: the dispatch did not wait for the read. */
  const AT_ONCE_MS = 120;

  const budgets = (w: World, ms = BUDGET_MS) => {
    (w.emergency as any).ancestorReadBudgetMs = ms;
  };
  /**
   * Make every read of one tenant's row (`findUnique` by id) throw, hang
   * (answer long after every budget), or answer late. Returns the calls it
   * saw.
   */
  const HANG_MS = 900;
  function rowRead(w: World, tenantId: string, how: 'throw' | 'hang' | number) {
    const calls: any[] = [];
    const real = w.client.tenant.findUnique;
    w.client.tenant.findUnique = jest.fn(async (args: any) => {
      if (args?.where?.id === tenantId) {
        calls.push(args);
        if (how === 'throw') throw new Error('read failed');
        await new Promise((r) => setTimeout(r, how === 'hang' ? HANG_MS : how));
      }
      return real(args);
    }) as any;
    return { calls, restore: () => (w.client.tenant.findUnique = real) };
  }
  const coldCache = () => {
    for (const id of [DISTRICT, SCHOOL, SIBLING]) invalidateTenantState(id);
  };
  const toSchool = (sent: ReturnType<typeof capture>) =>
    sent.filter((m) => m.channel === `tenant:${SCHOOL}`);
  const names = (sent: ReturnType<typeof capture>) =>
    toSchool(sent).map((m) => `${m.type}:${String(m.payload?.type ?? '')}`);
  const schoolRev = () =>
    localTenantEmergencyEpoch(SCHOOL)?.active
      ? String(localTenantEmergencyEpoch(SCHOOL)?.alert?.type ?? '').toUpperCase()
      : null;
  /** The district LOCKDOWN is on the district row only; the school holds its own HOLD. */
  async function lockdownFromAboveOnly(w: World) {
    const lockdown = await trigger(w, live(DISTRICT, 'lockdown'), districtAdmin);
    const hold = await trigger(w, live(SCHOOL, 'hold'), schoolAdmin);
    await end(w, lockdown.overrideId, SCHOOL, schoolAdmin);
    coldCache();
    return { lockdown, hold };
  }

  describe('a school trigger while the district row cannot be read', () => {
    for (const how of ['throw', 'hang'] as const) {
      it(`the read ${how}s: the school's own signed alert still goes out, at once`, async () => {
        const w = makeWorld();
        budgets(w);
        rowRead(w, DISTRICT, how);
        const sent = capture(w);
        const t0 = performance.now();
        const hold = await trigger(w, live(SCHOOL, 'hold'), schoolAdmin);
        expect(names(sent)).toEqual(['OVERRIDE:hold']);
        expect(toSchool(sent)[0].payload).toMatchObject({ overrideId: hold.overrideId });
        // Not after the budget: the dispatch never waited for the read.
        expect(toSchool(sent)[0].at - t0).toBeLessThan(AT_ONCE_MS);
        expect(schoolRev()).toBe('HOLD');
        expect(w.tenants.get(SCHOOL)).toMatchObject({
          emergencyStatus: 'CRITICAL',
          emergencyAlertId: hold.overrideId,
        });
        expect(hold.coveredTenantIds).toEqual([]);
      });
    }

    it('an alert nothing can outrank waits for no row and reads no ancestor', async () => {
      const w = makeWorld();
      budgets(w);
      const district = rowRead(w, DISTRICT, 'hang');
      const sent = capture(w);
      const t0 = performance.now();
      const lockdown = await trigger(w, live(SCHOOL, 'lockdown'), schoolAdmin);
      expect(names(sent)).toEqual(['OVERRIDE:lockdown']);
      expect(toSchool(sent)[0].at - t0).toBeLessThan(AT_ONCE_MS);
      // No read of the district's alert columns (the organisation walk of
      // the drill rules reads its parent link only, after the dispatch).
      expect(district.calls.filter((c) => !c?.select || c.select.emergencyStatus)).toEqual([]);
      expect(w.tenants.get(SCHOOL)).toMatchObject({ emergencyAlertId: lockdown.overrideId });
    });

    it("the walk does not return the school's own row: the alert goes to every tenant at once, then the higher alert the school holds", async () => {
      const w = makeWorld();
      budgets(w);
      const lockdown = await trigger(w, live(DISTRICT, 'lockdown'), districtAdmin);
      coldCache();
      const realFindMany = w.client.tenant.findMany;
      w.client.tenant.findMany = jest.fn(async (args: any) => {
        const rows = await realFindMany(args);
        return args?.where?.OR ? rows.filter((r: any) => r.id !== SCHOOL) : rows;
      }) as any;
      const sent = capture(w);
      const t0 = performance.now();
      const hold = await trigger(w, live(SCHOOL, 'hold'), schoolAdmin);
      // In doubt, the alert; then the LOCKDOWN the school's row holds on top.
      expect(names(sent)).toEqual(['OVERRIDE:hold', 'OVERRIDE:lockdown']);
      expect(toSchool(sent)[0].at - t0).toBeLessThan(AT_ONCE_MS);
      expect(toSchool(sent)[1].payload).toMatchObject({ overrideId: lockdown.overrideId });
      expect(schoolRev()).toBe('LOCKDOWN');
      expect(hold.coveredTenantIds).toEqual([SCHOOL]);
      expect((await picture(w)).school).toBe('LOCKDOWN');
    });
  });

  it("a district trigger whose walk does not return the district's own row goes to every tenant, a school under its own higher alert included", async () => {
    const w = makeWorld();
    budgets(w);
    const lockdown = await trigger(w, live(SCHOOL, 'lockdown'), schoolAdmin);
    const realFindMany = w.client.tenant.findMany;
    w.client.tenant.findMany = jest.fn(async (args: any) => {
      const rows = await realFindMany(args);
      return args?.where?.OR ? rows.filter((r: any) => r.id !== DISTRICT) : rows;
    }) as any;
    const sent = capture(w);
    const hold = await trigger(w, live(DISTRICT, 'hold'), districtAdmin);
    expect(names(sent)).toEqual(['OVERRIDE:hold', 'OVERRIDE:lockdown']);
    expect(toSchool(sent)[1].payload).toMatchObject({ overrideId: lockdown.overrideId });
    expect(schoolRev()).toBe('LOCKDOWN');
    expect(hold.coveredTenantIds).toEqual([SCHOOL]);
    expect(await picture(w)).toEqual({ school: 'LOCKDOWN', sibling: 'HOLD', district: 'HOLD' });
  });

  describe('dispatch, then correct', () => {
    it('the district answer is not in at the dispatch: the school alert goes out, then the higher alert its manifest shows', async () => {
      const w = makeWorld();
      budgets(w);
      const { lockdown } = await lockdownFromAboveOnly(w);
      rowRead(w, DISTRICT, 30);
      const sent = capture(w);
      const t0 = performance.now();
      const secure = await trigger(w, live(SCHOOL, 'secure'), schoolAdmin);
      expect(names(sent)).toEqual(['OVERRIDE:secure', 'OVERRIDE:lockdown']);
      expect(toSchool(sent)[0].at - t0).toBeLessThan(AT_ONCE_MS);
      expect(toSchool(sent)[1].payload).toMatchObject({ overrideId: lockdown.overrideId });
      // Push, revision, response and manifest agree once the read is in.
      expect(schoolRev()).toBe('LOCKDOWN');
      expect(secure.coveredTenantIds).toEqual([SCHOOL]);
      expect((await picture(w)).school).toBe('LOCKDOWN');
    });

    it('the district read never answers: the school alert stays pushed, and its revision says so', async () => {
      const w = makeWorld();
      budgets(w, 40);
      await lockdownFromAboveOnly(w);
      const district = rowRead(w, DISTRICT, 'hang');
      const sent = capture(w);
      await trigger(w, live(SCHOOL, 'secure'), schoolAdmin);
      expect(names(sent)).toEqual(['OVERRIDE:secure']);
      expect(schoolRev()).toBe('SECURE');
      // The manifest decides once the row can be read again.
      district.restore();
      expect((await picture(w)).school).toBe('LOCKDOWN');
    });

    it('the district alert ended while the trigger ran: the fresh read after the commit pushes the school alert', async () => {
      const w = makeWorld();
      budgets(w);
      await lockdownFromAboveOnly(w);
      // A screen read its manifest: the district LOCKDOWN is in the cache.
      expect(await glass(w, 'lobby')).toBe('LOCKDOWN');
      // The district row goes calm underneath the cached copy.
      Object.assign(w.tenants.get(DISTRICT)!, {
        emergencyStatus: 'INACTIVE',
        emergencyType: null,
        emergencyAlertId: null,
        emergencyDisplaced: null,
      });
      const sent = capture(w);
      const secure = await trigger(w, live(SCHOOL, 'secure'), schoolAdmin);
      expect(names(sent)).toEqual(['OVERRIDE:secure']);
      expect(schoolRev()).toBe('SECURE');
      expect(secure.coveredTenantIds).toEqual([]);
    });
  });

  it('the fresh read after the commit fails: the cached district alert is not trusted to withhold the school alert', async () => {
    const w = makeWorld();
    budgets(w);
    await lockdownFromAboveOnly(w);
    // A screen read its manifest: the district LOCKDOWN is in the cache.
    expect(await glass(w, 'lobby')).toBe('LOCKDOWN');
    // The district row goes calm underneath the cached copy, and can no
    // longer be read.
    Object.assign(w.tenants.get(DISTRICT)!, {
      emergencyStatus: 'INACTIVE',
      emergencyType: null,
      emergencyAlertId: null,
      emergencyDisplaced: null,
    });
    rowRead(w, DISTRICT, 'throw');
    const sent = capture(w);
    const secure = await trigger(w, live(SCHOOL, 'secure'), schoolAdmin);
    expect(names(sent)).toEqual(['OVERRIDE:secure']);
    expect(schoolRev()).toBe('SECURE');
    expect(secure.coveredTenantIds).toEqual([]);
  });

  it('a top-rank district alert over a school holding an equal alert raised later: the school keeps its own, with no push', async () => {
    const w = makeWorld();
    budgets(w);
    const own = await trigger(w, live(SCHOOL, 'lockdown'), schoolAdmin);
    // Raised later than the district's will be (a clock ahead of this one).
    w.tenants.get(SCHOOL)!.emergencyTriggeredAt = new Date(Date.now() + 60_000);
    coldCache();
    const sent = capture(w);
    const lockdown = await trigger(w, live(DISTRICT, 'lockdown'), districtAdmin);
    expect(names(sent)).toEqual([]);
    expect(lockdown.coveredTenantIds).toEqual([SCHOOL]);
    expect(w.tenants.get(SCHOOL)).toMatchObject({ emergencyAlertId: own.overrideId });
    expect(schoolRev()).toBe('LOCKDOWN');
    // The sibling and the district got it at once.
    expect(sent.filter((m) => m.type === 'OVERRIDE').map((m) => m.channel).sort()).toEqual(
      [`tenant:${DISTRICT}`, `tenant:${SIBLING}`].sort(),
    );
  });

  describe('a school all-clear while the district row cannot be read', () => {
    for (const how of ['throw', 'hang'] as const) {
      it(`the read ${how}s: the school's all-clear still goes out, within the budget`, async () => {
        const w = makeWorld();
        budgets(w);
        const hold = await trigger(w, live(SCHOOL, 'hold'), schoolAdmin);
        coldCache();
        rowRead(w, DISTRICT, how);
        const sent = capture(w);
        const t0 = performance.now();
        await end(w, hold.overrideId, SCHOOL, schoolAdmin);
        expect(names(sent)).toEqual(['ALL_CLEAR:']);
        expect(toSchool(sent)[0].at - t0).toBeLessThan(BUDGET_MS + AT_ONCE_MS);
        expect(w.tenants.get(SCHOOL)).toMatchObject({ emergencyStatus: 'INACTIVE' });
        expect(schoolRev()).toBeNull();
      });

      it(`the read ${how}s under a district alert the school shows from above: the alert stays on its glass`, async () => {
        const w = makeWorld();
        budgets(w, 40);
        const { lockdown, hold } = await lockdownFromAboveOnly(w);
        const district = rowRead(w, DISTRICT, how);
        const sent = capture(w);
        await end(w, hold.overrideId, SCHOOL, schoolAdmin);
        // In doubt the school is told to re-read its manifest (an all-clear
        // never takes an alert down by itself), and no other alert is pushed
        // over the one it shows. The district's row was never touched.
        expect(names(sent)).toEqual(['ALL_CLEAR:']);
        expect(w.tenants.get(DISTRICT)).toMatchObject({
          emergencyStatus: 'CRITICAL',
          emergencyAlertId: lockdown.overrideId,
        });
        district.restore();
        expect((await picture(w)).school).toBe('LOCKDOWN');
      });
    }

    it('the read fails before the dispatch and answers after the commit: the revision says the district alert is up', async () => {
      const w = makeWorld();
      budgets(w);
      const { hold } = await lockdownFromAboveOnly(w);
      const real = w.client.tenant.findUnique;
      let reads = 0;
      w.client.tenant.findUnique = jest.fn(async (args: any) => {
        if (args?.where?.id === DISTRICT && reads++ === 0) throw new Error('read failed');
        return real(args);
      }) as any;
      await end(w, hold.overrideId, SCHOOL, schoolAdmin);
      expect(reads).toBeGreaterThan(1);
      expect(schoolRev()).toBe('LOCKDOWN');
      expect((await picture(w)).school).toBe('LOCKDOWN');
    });
  });
});
