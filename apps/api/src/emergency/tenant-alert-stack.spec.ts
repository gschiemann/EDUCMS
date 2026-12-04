/**
 * tenant-alert-stack.ts — the precedence and the bookkeeping, as pure
 * functions (2026-12-02). The controller-level combinations (school then
 * district, district then school, each clear order, live and drill) are in
 * emergency.district-school-stack.spec.ts.
 */
import {
  MAX_COVERED_TENANT_ALERTS,
  TENANT_ALERT_SEVERITY_RANK,
  TENANT_ALERT_TYPE_RANK,
  compareTenantAlerts,
  glassAlertSource,
  parseCoveredTenantAlerts,
  placeTenantAlert,
  planTenantClear,
  rankTenantAlerts,
  removeTenantAlert,
  sameTargetFor,
  stackEntries,
  tenantAlertCanBeOutranked,
  tenantAlertStackDisabled,
  tenantStackColumns,
  tenantStackFromRow,
  type TenantAlertEntry,
  type TenantAlertStack,
} from './tenant-alert-stack';

let seq = 0;
const at = (minute: number) => new Date(Date.UTC(2026, 11, 2, 9, minute)).toISOString();
function alert(type: string | null, over: Partial<TenantAlertEntry> = {}): TenantAlertEntry {
  seq += 1;
  return {
    alertId: `ovr_${seq}`,
    originTenantId: 'district',
    severity: 'CRITICAL',
    type,
    playlistId: null,
    portraitPlaylistId: null,
    isDrill: false,
    triggeredAt: at(seq),
    ...over,
  };
}
const empty: TenantAlertStack = { shown: null, covered: [], rev: 0 };
const byOrigin = (origin: string) => (e: TenantAlertEntry) => e.originTenantId === origin;

describe('compareTenantAlerts — the one precedence', () => {
  it('a live alert outranks a drill, whatever the type', () => {
    expect(compareTenantAlerts(alert('MEDICAL'), alert('LOCKDOWN', { isDrill: true }))).toBeGreaterThan(0);
  });

  it('then severity: CRITICAL > HIGH > MODERATE > LOW > anything else', () => {
    const order = ['CRITICAL', 'HIGH', 'MODERATE', 'LOW', 'SOMETHING'].map((severity) =>
      alert('HOLD', { severity }),
    );
    expect(rankTenantAlerts([...order].reverse()).map((e) => e.severity)).toEqual(
      order.map((e) => e.severity),
    );
  });

  it('then the incident type: LOCKDOWN > EVACUATE > WEATHER > SECURE > HOLD > MEDICAL > none', () => {
    const types = ['LOCKDOWN', 'EVACUATE', 'WEATHER', 'SECURE', 'HOLD', 'MEDICAL', null];
    // Raised in the reverse order, so "newer" would give the opposite answer.
    const raised = [...types].reverse().map((t) => alert(t));
    expect(rankTenantAlerts(raised).map((e) => e.type)).toEqual(types);
  });

  it('then the newer alert, then the id: a total order, the same on every replica', () => {
    const older = alert('HOLD', { triggeredAt: at(1) });
    const newer = alert('HOLD', { triggeredAt: at(2) });
    expect(compareTenantAlerts(newer, older)).toBeGreaterThan(0);
    const a = alert('HOLD', { alertId: 'ovr_a', triggeredAt: at(5) });
    const b = alert('HOLD', { alertId: 'ovr_b', triggeredAt: at(5) });
    expect(compareTenantAlerts(b, a)).toBeGreaterThan(0);
    expect(compareTenantAlerts(a, b)).toBeLessThan(0);
    expect(compareTenantAlerts(a, { ...a })).toBe(0);
  });

  it('reads the type in any case', () => {
    expect(compareTenantAlerts(alert('lockdown'), alert('HOLD'))).toBeGreaterThan(0);
  });
});

describe('placeTenantAlert', () => {
  it('a lower alert is kept UNDER the one shown; a higher one goes on top', () => {
    const lockdown = alert('LOCKDOWN', { originTenantId: 'school' });
    const s1 = placeTenantAlert(empty, lockdown, byOrigin('school')).stack;
    const hold = alert('HOLD', { originTenantId: 'district' });
    const under = placeTenantAlert(s1, hold, byOrigin('district'));
    expect(under.wins).toBe(false);
    expect(under.stack.shown).toBe(lockdown);
    expect(under.stack.covered).toEqual([hold]);

    // Same type and severity, raised later: the newer one goes on top.
    const later = alert('LOCKDOWN', { originTenantId: 'district' });
    const over = placeTenantAlert(s1, later, byOrigin('district'));
    expect(over.wins).toBe(true);
    expect(over.stack.covered).toEqual([lockdown]);
  });

  it('a new alert from the same origin REPLACES its earlier one (an escalation)', () => {
    const hold = alert('HOLD', { originTenantId: 'district' });
    const own = alert('MEDICAL', { originTenantId: 'school' });
    let s = placeTenantAlert(empty, hold, byOrigin('district')).stack;
    s = placeTenantAlert(s, own, byOrigin('school')).stack;
    const lockdown = alert('LOCKDOWN', { originTenantId: 'district' });
    const r = placeTenantAlert(s, lockdown, byOrigin('district'));
    expect(r.replaced).toEqual([hold]);
    expect(stackEntries(r.stack)).toEqual([lockdown, own]);
  });

  it('the same id written twice is one alert', () => {
    const hold = alert('HOLD');
    const s = placeTenantAlert(empty, hold, () => false).stack;
    const again = placeTenantAlert(s, { ...hold }, () => false);
    expect(stackEntries(again.stack)).toHaveLength(1);
    expect(again.replaced).toEqual([]);
  });

  it('a LIVE alert ends every drill the tenant holds, shown or covered', () => {
    const d1 = alert('LOCKDOWN', { isDrill: true, originTenantId: 'district' });
    const d2 = alert('HOLD', { isDrill: true, originTenantId: 'school' });
    let s = placeTenantAlert(empty, d1, byOrigin('district')).stack;
    s = placeTenantAlert(s, d2, byOrigin('school')).stack;
    expect(stackEntries(s)).toHaveLength(2);
    const live = alert('MEDICAL', { originTenantId: 'other' });
    const r = placeTenantAlert(s, live, byOrigin('other'), { liveEndsDrills: true });
    expect(r.endedDrills).toEqual([d1, d2]);
    expect(stackEntries(r.stack)).toEqual([live]);
  });

  it('is bounded: past the bound the LOWEST-ranked alert falls off, and is named', () => {
    let s = empty;
    const all: TenantAlertEntry[] = [];
    for (let i = 0; i < MAX_COVERED_TENANT_ALERTS + 2; i++) {
      const e = alert(i === 0 ? 'MEDICAL' : 'HOLD', { originTenantId: `t${i}` });
      all.push(e);
      const r = placeTenantAlert(s, e, byOrigin(`t${i}`));
      s = r.stack;
      if (i === MAX_COVERED_TENANT_ALERTS + 1) expect(r.dropped).toEqual([all[0]]);
    }
    expect(s.covered).toHaveLength(MAX_COVERED_TENANT_ALERTS);
    expect(stackEntries(s)).not.toContain(all[0]);
  });

  it('kill switch: the tenant holds the new alert alone, as before', () => {
    const lockdown = alert('LOCKDOWN', { originTenantId: 'school' });
    const s = placeTenantAlert(empty, lockdown, byOrigin('school')).stack;
    const hold = alert('HOLD', { originTenantId: 'district' });
    const r = placeTenantAlert(s, hold, byOrigin('district'), { stackDisabled: true });
    expect(r.wins).toBe(true);
    expect(stackEntries(r.stack)).toEqual([hold]);
  });
});

describe('removeTenantAlert', () => {
  const lockdown = alert('LOCKDOWN', { originTenantId: 'district' });
  const hold = alert('HOLD', { originTenantId: 'school' });
  const both: TenantAlertStack = { shown: lockdown, covered: [hold], rev: 3 };

  it('ending the shown alert RESTORES the next one the tenant holds', () => {
    const r = removeTenantAlert(both, lockdown.alertId);
    expect(r.change).toBe('restored');
    expect(r.stack.shown).toBe(hold);
    expect(r.stack.covered).toEqual([]);
  });

  it('ending a covered alert leaves the screens UNCHANGED', () => {
    const r = removeTenantAlert(both, hold.alertId);
    expect(r.change).toBe('unchanged');
    expect(r.stack.shown).toBe(lockdown);
  });

  it('ending the only alert RELEASES; an alert the tenant does not hold is NONE', () => {
    const only: TenantAlertStack = { shown: hold, covered: [], rev: 1 };
    expect(removeTenantAlert(only, hold.alertId).change).toBe('released');
    expect(removeTenantAlert(only, 'ovr_other').change).toBe('none');
  });

  it('an End Drill never ends a live alert', () => {
    const r = removeTenantAlert(both, lockdown.alertId, { drillOnly: true });
    expect(r.change).toBe('none');
    expect(r.stack).toBe(both);
  });

  it('no id (an older client): everything goes, as it always did', () => {
    expect(removeTenantAlert(both, null)).toMatchObject({ change: 'released', removed: [lockdown, hold] });
  });

  it('an alert with no id (raised before alert identity) goes with any all-clear, as it always did', () => {
    const legacy: TenantAlertStack = { shown: alert('LOCKDOWN', { alertId: null, originTenantId: null }), covered: [], rev: 0 };
    expect(removeTenantAlert(legacy, 'ovr_anything').change).toBe('released');
  });

  it('kill switch: only the alert on the screens is looked at; nothing is kept under it', () => {
    expect(removeTenantAlert(both, hold.alertId, { stackDisabled: true }).change).toBe('none');
    expect(removeTenantAlert(both, lockdown.alertId, { stackDisabled: true })).toMatchObject({
      change: 'released',
      stack: { shown: null, covered: [] },
    });
  });
});

describe('reading and writing the row', () => {
  it('a damaged covered list reads as covering nothing; only the literal true is a drill', () => {
    expect(parseCoveredTenantAlerts('nope')).toEqual([]);
    expect(parseCoveredTenantAlerts({ a: 1 })).toEqual([]);
    const parsed = parseCoveredTenantAlerts([
      null,
      { severity: 'INACTIVE' },
      { alertId: 'ovr_1', severity: 'critical', type: 'hold', isDrill: 'true', triggeredAt: 'garbage' },
    ]);
    expect(parsed).toEqual([
      expect.objectContaining({ alertId: 'ovr_1', severity: 'CRITICAL', type: 'HOLD', isDrill: false, triggeredAt: null }),
    ]);
  });

  it('a row whose columns say calm covers nothing (a write from before this module ended everything)', () => {
    const row = { emergencyStatus: 'INACTIVE', emergencyDisplaced: [alert('HOLD')], emergencyStackRev: 4 };
    expect(tenantStackFromRow(row)).toEqual({ shown: null, covered: [], rev: 4 });
  });

  it('round-trips through the columns, and calm writes no covered list', () => {
    const lockdown = alert('LOCKDOWN', { playlistId: 'pl-1' });
    const hold = alert('HOLD');
    const cols = tenantStackColumns({ shown: lockdown, covered: [hold], rev: 0 });
    expect(cols).toMatchObject({
      emergencyStatus: 'CRITICAL',
      emergencyType: 'LOCKDOWN',
      emergencyPlaylistId: 'pl-1',
      emergencyAlertId: lockdown.alertId,
      emergencyOriginTenantId: 'district',
    });
    const back = tenantStackFromRow({ ...cols, emergencyDisplaced: JSON.parse(JSON.stringify(cols.emergencyDisplaced)) });
    expect(back.shown).toEqual(lockdown);
    expect(back.covered).toEqual([hold]);
    expect(tenantStackColumns(empty)).toMatchObject({ emergencyStatus: 'INACTIVE', emergencyDisplaced: null, emergencyAlertId: null });
  });
});

describe('sameTargetFor — alerts raised before this module (no recorded origin)', () => {
  const legacy = (alertId: string | null) => alert('HOLD', { alertId, originTenantId: null });
  it('replaces one on the scope row itself, one with no id, and one the scope row also holds', () => {
    const scope: TenantAlertStack = { shown: legacy('ovr_d'), covered: [], rev: 0 };
    expect(sameTargetFor('district', scope, 'district')(legacy('ovr_x'))).toBe(true);
    expect(sameTargetFor('district', scope, 'school')(legacy(null))).toBe(true);
    expect(sameTargetFor('district', scope, 'school')(legacy('ovr_d'))).toBe(true);
  });
  it('keeps a school its own older alert the district never held', () => {
    const scope: TenantAlertStack = { shown: legacy('ovr_d'), covered: [], rev: 0 };
    expect(sameTargetFor('district', scope, 'school')(legacy('ovr_s'))).toBe(false);
  });
});

describe('planTenantClear', () => {
  it('names what the all-clear does to each tenant, and leaves out a tenant with no row', () => {
    const lockdown = alert('LOCKDOWN', { originTenantId: 'district' });
    const hold = alert('HOLD', { originTenantId: 'school' });
    const own = alert('MEDICAL', { originTenantId: 'annex' });
    const rows = new Map<string, unknown>([
      ['district', tenantStackColumns({ shown: lockdown, covered: [], rev: 0 })],
      ['school', tenantStackColumns({ shown: lockdown, covered: [hold], rev: 0 })],
      ['sibling', tenantStackColumns({ shown: hold, covered: [lockdown], rev: 0 })],
      ['annex', tenantStackColumns({ shown: own, covered: [], rev: 0 })],
      ['calm', tenantStackColumns(empty)],
    ]);
    const plan = planTenantClear(['district', 'school', 'sibling', 'annex', 'calm', 'gone'], rows, lockdown.alertId);
    expect([...plan].map(([tid, s]) => [tid, s.kind])).toEqual([
      ['district', 'released'],
      ['school', 'restored'],
      ['sibling', 'unchanged'],
      ['annex', 'kept'],
      ['calm', 'released'],
    ]);
  });
});

describe('EMERGENCY_ALERT_STACK_DISABLED', () => {
  it('1, true and yes turn the rule off; anything else (or unset) leaves it on', () => {
    for (const v of ['1', 'true', 'TRUE', ' yes '])
      expect(tenantAlertStackDisabled({ EMERGENCY_ALERT_STACK_DISABLED: v } as any)).toBe(true);
    for (const v of [undefined, '', '0', 'false', 'off', 'no'])
      expect(tenantAlertStackDisabled({ EMERGENCY_ALERT_STACK_DISABLED: v } as any)).toBe(false);
  });
});

describe('glassAlertSource: the alert the manifest shows, from the tenant and its ancestors', () => {
  it('a calm tenant shows its nearest ancestor alert; nothing up anywhere is null', () => {
    const hold = alert('HOLD');
    const lockdown = alert('LOCKDOWN');
    expect(glassAlertSource(null, [null, hold, lockdown])).toBe(1);
    expect(glassAlertSource(null, [null, null])).toBeNull();
    expect(glassAlertSource(null, [])).toBeNull();
  });
  it('an ancestor alert shows over the tenant only when it outranks it; a tie keeps the tenant alert', () => {
    const own = alert('HOLD', { originTenantId: 'school' });
    expect(glassAlertSource(own, [alert('LOCKDOWN')])).toBe(0);
    expect(glassAlertSource(own, [alert('MEDICAL')])).toBe(-1);
    // Same rank, newer: still the tenant's own (raise time is not part of the manifest read).
    expect(glassAlertSource(own, [alert('HOLD')])).toBe(-1);
    // A live tenant alert is never outranked by an ancestor drill.
    expect(glassAlertSource(own, [alert('LOCKDOWN', { isDrill: true })])).toBe(-1);
    // The highest of several ancestors.
    expect(glassAlertSource(own, [alert('SECURE'), alert('LOCKDOWN'), alert('EVACUATE')])).toBe(1);
  });
  it('with the kill switch the tenant alert always shows, and a calm tenant still inherits', () => {
    const own = alert('HOLD', { originTenantId: 'school' });
    expect(glassAlertSource(own, [alert('LOCKDOWN')], { stackDisabled: true })).toBe(-1);
    expect(glassAlertSource(null, [alert('LOCKDOWN')], { stackDisabled: true })).toBe(0);
  });
});

describe('tenantAlertCanBeOutranked: the alert the trigger sends with no read of an ancestor', () => {
  it('a live alert at the top severity and type is never outranked: an equal ancestor is a tie, and a tie keeps own', () => {
    const own = alert('LOCKDOWN', { originTenantId: 'school' });
    expect(tenantAlertCanBeOutranked(own)).toBe(false);
    // The rule the skip rests on, pinned beside it.
    expect(glassAlertSource(own, [alert('LOCKDOWN')])).toBe(-1);
    for (const type of Object.keys(TENANT_ALERT_TYPE_RANK))
      for (const severity of Object.keys(TENANT_ALERT_SEVERITY_RANK))
        for (const isDrill of [false, true])
          expect(glassAlertSource(own, [alert(type, { severity, isDrill })])).toBe(-1);
    // In its own stack it wins too: among equals the newer shows.
    const older = alert('LOCKDOWN');
    const newer = alert('LOCKDOWN', { originTenantId: 'school' });
    const placed = placeTenantAlert({ shown: older, covered: [], rev: 0 }, newer, () => false);
    expect(placed.wins).toBe(true);
  });
  it('anything an alert could outrank says so: a drill, a lower severity, a lower or missing type', () => {
    expect(tenantAlertCanBeOutranked(alert('LOCKDOWN', { isDrill: true }))).toBe(true);
    expect(tenantAlertCanBeOutranked(alert('LOCKDOWN', { severity: 'HIGH' }))).toBe(true);
    expect(tenantAlertCanBeOutranked(alert('LOCKDOWN', { severity: 'UNKNOWN' }))).toBe(true);
    expect(tenantAlertCanBeOutranked(alert(null))).toBe(true);
    for (const type of Object.keys(TENANT_ALERT_TYPE_RANK).filter((t) => t !== 'LOCKDOWN'))
      expect(tenantAlertCanBeOutranked(alert(type))).toBe(true);
    // Every alert it calls "can be outranked" really has an alert above it.
    for (const type of Object.keys(TENANT_ALERT_TYPE_RANK).filter((t) => t !== 'LOCKDOWN'))
      expect(glassAlertSource(alert(type), [alert('LOCKDOWN')])).toBe(0);
  });
});
