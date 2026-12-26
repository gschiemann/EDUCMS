/**
 * What a go-live ends besides the rules that are on: a publish that still waits
 * for its 1080p copy. The whole walk, with the worker and two requests at once,
 * is held-publish.postgres.spec.ts; these cases run in CI, which has no database.
 */
import { displaceCompetingActiveSchedules } from './schedule-displacement';

const HOUR = 3_600_000;
const rule = (id: string, over: Record<string, unknown> = {}) => ({
  id, tenantId: 't1', playlistId: `pl-${id}`, screenId: 'lobby', screenGroupId: null, mode: 'replace', priority: 0,
  isActive: true, pendingMedia: false, pendingMediaError: null,
  startTime: new Date(Date.now() - HOUR), endTime: null, daysOfWeek: null, timeStart: null, timeEnd: null, ...over,
});
const waiting = (id: string, over: Record<string, unknown> = {}) => rule(id, { isActive: false, pendingMedia: true, ...over });
type Rule = ReturnType<typeof rule>;

function matches(row: any, where: any): boolean {
  return Object.entries(where).every(([k, v]: [string, any]) => {
    if (k === 'OR') return v.some((w: any) => matches(row, w));
    if (v && typeof v === 'object' && 'in' in v) return v.in.includes(row[k]);
    if (v && typeof v === 'object' && 'not' in v) return row[k] !== v.not;
    return row[k] === v;
  });
}

function database(rules: Rule[]) {
  const cancelled: any[] = [];
  const tx = {
    schedule: {
      findMany: jest.fn(async ({ where }: any) => rules.filter((r) => matches(r, where)).map((r) => ({ ...r }))),
      updateMany: jest.fn(async ({ where, data }: any) => {
        const hit = rules.filter((r) => matches(r, where));
        hit.forEach((r) => Object.assign(r, data));
        return { count: hit.length };
      }),
    },
    auditLog: { createMany: jest.fn(async ({ data }: any) => { cancelled.push(...data.map((d: any) => d.targetId)); }) },
  };
  const states = () => Object.fromEntries(rules.map((r) => [r.id, r.isActive ? 'on' : r.pendingMedia ? 'waiting' : 'off']));
  return { tx, cancelled, states };
}

const goLive = (tx: any, more: Record<string, unknown> = {}) =>
  displaceCompetingActiveSchedules(tx, {
    tenantId: 't1', screenId: 'lobby', screenGroupId: null, incoming: { mode: 'replace', startTime: new Date() }, incomingPlaylistId: 'new', ...more,
  });

describe('displaceCompetingActiveSchedules and a publish that waits', () => {
  it('ends both what is on and what waits, with one read and an audit row for the one that waited', async () => {
    const { tx, cancelled, states } = database([rule('menu'), waiting('promo'), waiting('failed', { pendingMediaError: 'no copy' }), waiting('hall', { screenId: 'hall' })]);
    expect(await goLive(tx)).toBe(1);
    expect(states()).toEqual({ menu: 'off', promo: 'off', failed: 'waiting', hall: 'waiting' });
    expect(cancelled).toEqual(['promo']);
    expect(tx.schedule.findMany).toHaveBeenCalledTimes(1);
  });

  // An approval runs this for every screen: no more statements than before the cancellation.
  it('with nothing waiting it is one read and one write', async () => {
    const { tx } = database([rule('menu')]);
    await goLive(tx);
    expect([tx.schedule.findMany, tx.schedule.updateMany, tx.auditLog.createMany].map((f) => f.mock.calls.length)).toEqual([1, 1, 0]);
  });

  it('a rule that went live since it was read stays on, and nobody says it was cancelled', async () => {
    const rules = [waiting('promo'), waiting('launch')];
    const { tx, cancelled, states } = database(rules);
    const read = tx.schedule.findMany.getMockImplementation()!;
    tx.schedule.findMany.mockImplementationOnce(async (q: any) => {
      const found = await read(q);
      Object.assign(rules[0], { isActive: true, pendingMedia: false }); // the worker was faster
      return found;
    });
    await goLive(tx);
    expect(states()).toEqual({ promo: 'on', launch: 'off' });
    expect(cancelled).toEqual(['launch']);
  });

  it('the worker’s own go-live is no new decision: it leaves alone what waits, and what was decided since', async () => {
    const { tx, states } = database([rule('menu'), rule('since'), waiting('promo')]);
    await goLive(tx, { newerRuleIds: ['since'] });
    expect(states()).toEqual({ menu: 'off', since: 'on', promo: 'waiting' });
  });
});
