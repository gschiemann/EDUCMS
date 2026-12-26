/**
 * The drill log pairing (Settings → Emergency → Drill), 2026-10-10.
 */
import { drillDuration, pairDrillLog, type AuditRow } from '@/lib/drill-log';

const row = (action: string, createdAt: string, details: Record<string, unknown>, extra: Partial<AuditRow> = {}): AuditRow => ({
  id: `${action}-${createdAt}`,
  action,
  createdAt,
  details: JSON.stringify(details),
  targetType: 'tenant',
  targetId: 't1',
  user: { email: 'principal@school.test' },
  ...extra,
});

describe('pairDrillLog', () => {
  it('pairs a start with its own all-clear by overrideId, newest first, and marks an unended drill in progress', () => {
    const triggers = [
      row('TRIGGER_EMERGENCY_DRILL', '2026-10-10T10:00:00.000Z', { overrideId: 'ovr_a', type: 'LOCKDOWN', isDrill: true }),
      row('TRIGGER_EMERGENCY_DRILL', '2026-10-10T12:00:00.000Z', { overrideId: 'ovr_b', type: 'HOLD', isDrill: true }, { targetType: 'group', targetId: 'g1' }),
    ];
    const clears = [
      row('CLEAR_EMERGENCY_DRILL', '2026-10-10T10:04:12.000Z', { overrideId: 'ovr_a', isDrill: true }),
    ];
    const log = pairDrillLog(triggers, clears);
    expect(log.map((e) => e.overrideId)).toEqual(['ovr_b', 'ovr_a']);
    expect(log[1]).toMatchObject({ type: 'LOCKDOWN', scopeType: 'tenant', who: 'principal@school.test', endedAt: '2026-10-10T10:04:12.000Z' });
    expect(log[0]).toMatchObject({ type: 'HOLD', scopeType: 'group', scopeId: 'g1', endedAt: null });
  });

  it('a drill a LIVE alert ended closes by its id, and a tenant-wide drill closes by the "ended tenant drill" row', () => {
    const triggers = [
      row('TRIGGER_EMERGENCY_DRILL', '2026-10-10T10:00:00.000Z', { overrideId: 'ovr_a', type: 'LOCKDOWN', isDrill: true }),
      row('TRIGGER_EMERGENCY_DRILL', '2026-10-10T12:00:00.000Z', { overrideId: 'ovr_b', type: 'HOLD', isDrill: true }, { targetType: 'group', targetId: 'g1' }),
      row('TRIGGER_EMERGENCY_DRILL', '2026-10-10T14:00:00.000Z', { type: 'HOLD', isDrill: true }, { details: '{not json' }),
    ];
    const endedByLive = [
      row('DRILL_ENDED_BY_LIVE_ALERT', '2026-10-10T12:30:00.000Z', { liveOverrideId: 'ovr_live', endedTenantDrill: false, endedDrillOverrideIds: ['ovr_b'] }),
      row('DRILL_ENDED_BY_LIVE_ALERT', '2026-10-10T14:20:00.000Z', { liveOverrideId: 'ovr_live2', endedTenantDrill: true, endedDrillOverrideIds: [] }),
    ];
    const log = pairDrillLog(triggers, [], endedByLive);
    expect(log.map((e) => e.startedAt)).toEqual(['2026-10-10T14:00:00.000Z', '2026-10-10T12:00:00.000Z', '2026-10-10T10:00:00.000Z']);
    expect(log[1]).toMatchObject({ overrideId: 'ovr_b', endedAt: '2026-10-10T12:30:00.000Z', endedBy: 'live-alert' });
    // the tenant-wide drill with no readable id is closed by the tenant-drill end AFTER it, not the earlier one
    expect(log[0]).toMatchObject({ overrideId: null, scopeType: 'tenant', endedAt: '2026-10-10T14:20:00.000Z', endedBy: 'live-alert' });
    // ovr_a: no end row of its own (the tenant-drill end row was claimed by the
    // newer drill), so the newer tenant-wide drill is what replaced it.
    expect(log[2]).toMatchObject({ overrideId: 'ovr_a', endedAt: '2026-10-10T14:00:00.000Z', endedBy: 'replaced' });
    // an operator's all-clear reads as such
    const byClear = pairDrillLog([triggers[0]], [row('CLEAR_EMERGENCY_DRILL', '2026-10-10T10:05:00.000Z', { overrideId: 'ovr_a' })]);
    expect(byClear[0]).toMatchObject({ endedAt: '2026-10-10T10:05:00.000Z', endedBy: 'all-clear' });
  });

  // 2026-12-25 — a drill a newer one replaced has no end row of its own.
  it('a tenant-wide drill a newer one replaced ended when the newer one started; the newest is still in progress', () => {
    const at = (h: number, id: string) => row('TRIGGER_EMERGENCY_DRILL', `2026-10-10T1${h}:00:00.000Z`, { overrideId: id, type: 'HOLD' });
    const log = pairDrillLog([at(2, 'ovr_c'), at(0, 'ovr_a'), at(1, 'ovr_b')], []);
    expect(log.map((e) => [e.overrideId, e.endedAt, e.endedBy])).toEqual([
      ['ovr_c', null, null],
      ['ovr_b', '2026-10-10T12:00:00.000Z', 'replaced'],
      ['ovr_a', '2026-10-10T11:00:00.000Z', 'replaced'],
    ]);
  });

  it('a drill that was ended keeps its own end when a newer one starts later', () => {
    const log = pairDrillLog(
      [
        row('TRIGGER_EMERGENCY_DRILL', '2026-10-10T10:00:00.000Z', { overrideId: 'ovr_a' }),
        row('TRIGGER_EMERGENCY_DRILL', '2026-10-10T12:00:00.000Z', { overrideId: 'ovr_b' }),
      ],
      [row('CLEAR_EMERGENCY_DRILL', '2026-10-10T10:04:00.000Z', { overrideId: 'ovr_a' })],
    );
    expect(log[1]).toMatchObject({ endedAt: '2026-10-10T10:04:00.000Z', endedBy: 'all-clear' });
  });

  it('a group or one-screen drill is replaced only by the alert that names it', () => {
    const group = { targetType: 'group', targetId: 'g1' };
    const log = pairDrillLog(
      [
        row('TRIGGER_EMERGENCY_DRILL', '2026-10-10T10:00:00.000Z', { overrideId: 'ovr_a' }, group),
        row('TRIGGER_EMERGENCY_DRILL', '2026-10-10T10:30:00.000Z', { overrideId: 'ovr_lobby' }, { targetType: 'device', targetId: 's1' }),
        row('TRIGGER_EMERGENCY_DRILL', '2026-10-10T11:00:00.000Z', { overrideId: 'ovr_b', replacedAlertIds: ['ovr_a'] }, group),
        row('TRIGGER_EMERGENCY_DRILL', '2026-10-10T12:00:00.000Z', { overrideId: 'ovr_all' }),
      ],
      [],
    );
    const by = Object.fromEntries(log.map((e) => [e.overrideId, [e.endedAt, e.endedBy]]));
    expect(by).toEqual({
      ovr_a: ['2026-10-10T11:00:00.000Z', 'replaced'],
      ovr_b: [null, null],
      ovr_lobby: [null, null],
      ovr_all: [null, null],
    });
  });

  it('tolerates unreadable details and a clear older than its start', () => {
    const triggers = [row('TRIGGER_EMERGENCY_DRILL', '2026-10-10T10:00:00.000Z', {}, { details: '{not json' })];
    const clears = [row('CLEAR_EMERGENCY_DRILL', '2026-10-09T10:00:00.000Z', { overrideId: 'x' })];
    expect(pairDrillLog(triggers, clears)).toEqual([
      expect.objectContaining({ overrideId: null, type: null, endedAt: null, scopeType: 'tenant' }),
    ]);
  });
});

describe('drillDuration', () => {
  it('formats seconds, minutes and hours; null while in progress or for a bad range', () => {
    expect(drillDuration('2026-10-10T10:00:00Z', '2026-10-10T10:00:42Z')).toBe('42s');
    expect(drillDuration('2026-10-10T10:00:00Z', '2026-10-10T10:04:05Z')).toBe('4m 05s');
    expect(drillDuration('2026-10-10T10:00:00Z', '2026-10-10T11:03:00Z')).toBe('1h 03m');
    expect(drillDuration('2026-10-10T10:00:00Z', null)).toBeNull();
    expect(drillDuration('2026-10-10T10:00:00Z', '2026-10-10T09:00:00Z')).toBeNull();
  });
});
