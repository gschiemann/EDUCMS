/**
 * The rules behind every door that can replace a playlist on a screen — the
 * pure half. The dialog's own behaviour is proved in a browser
 * (tests/e2e/add-screens-dialog.spec.ts, Chromium and WebKit).
 */
import {
  ALWAYS_ON,
  allKnown,
  campaignWindowChoice,
  conflictsFromRefusal,
  displacementRefusal,
  isReplacingCreate,
  knownFromQuery,
  predictDisplaced,
  windowRequestFields,
  type Known,
} from '../replacingRules';
import type { OpsScheduleRef } from '../playlistOps';

const NOW = Date.parse('2026-12-14T12:00:00Z');
const DAY = 86_400_000;
const at = (d: number) => new Date(NOW + d * DAY).toISOString();

describe('Known — an unloaded list is not an empty list', () => {
  const q = (over: Partial<{ data: unknown; isError: boolean; isFetching: boolean }>) => ({
    data: undefined, isError: false, isFetching: false, refetch: jest.fn(), ...over,
  });

  it('no data yet is loading, never ready-and-empty', () => {
    expect(knownFromQuery(q({ isFetching: true }), (d) => d as unknown[]).state).toBe('loading');
  });
  it('an empty array that really arrived is ready', () => {
    expect(knownFromQuery(q({ data: [] }), (d) => d as unknown[])).toEqual({ state: 'ready', data: [] });
  });
  it('a failure is failed — even while stale data from an earlier success is still held', () => {
    const k = knownFromQuery(q({ data: [{ id: 'old' }], isError: true }), (d) => d as unknown[]);
    expect(k.state).toBe('failed');
  });
  it('a retry in flight after a failure is loading, and retry calls refetch', () => {
    expect(knownFromQuery(q({ isError: true, isFetching: true }), (d) => d).state).toBe('loading');
    const refetch = jest.fn();
    const k = knownFromQuery({ data: undefined, isError: true, isFetching: false, refetch }, (d) => d);
    if (k.state !== 'failed') throw new Error('expected failed');
    k.retry();
    expect(refetch).toHaveBeenCalledTimes(1);
  });
  it('allKnown is ready only when every input is; a failure wins over loading and retries every failed one', () => {
    const r1 = jest.fn(); const r2 = jest.fn();
    const ready: Known<number> = { state: 'ready', data: 1 };
    expect(allKnown({ a: ready, b: { state: 'loading' } }).state).toBe('loading');
    const both = allKnown({ a: { state: 'failed', retry: r1 }, b: { state: 'loading' }, c: { state: 'failed', retry: r2 } });
    expect(both.state).toBe('failed');
    if (both.state === 'failed') both.retry();
    expect(r1).toHaveBeenCalled(); expect(r2).toHaveBeenCalled();
    expect(allKnown({ a: ready, b: { state: 'ready', data: 'x' } })).toEqual({ state: 'ready', data: { a: 1, b: 'x' } });
  });
});

describe('campaignWindowChoice — a new screen gets the whole campaign or a choice, never a silent default', () => {
  const rule = (over: Partial<OpsScheduleRef>): OpsScheduleRef => ({
    id: 'r', playlistId: 'p1', screenId: 's', isActive: true, priority: 0, startTime: at(-30), ...over,
  });

  it('no rules at all: always on, from now', () => {
    expect(campaignWindowChoice([], NOW)).toEqual({ kind: 'none', window: ALWAYS_ON });
  });

  it('every rule agrees: start date, end date, days and hours all carried; a future start stays in the future', () => {
    const w = { startTime: at(6), endTime: at(22), daysOfWeek: 'Mon,Fri', timeStart: '08:00', timeEnd: '15:00' };
    const c = campaignWindowChoice([rule({ id: 'a', ...w }), rule({ id: 'b', screenId: 't', ...w })], NOW);
    expect(c).toEqual({ kind: 'agreed', window: w });
    expect(windowRequestFields((c as any).window, NOW)).toEqual(w);
  });

  it('rules that started at different moments in the past still agree: both are "running", the new screen joins now', () => {
    const c = campaignWindowChoice([rule({ id: 'a', startTime: at(-30) }), rule({ id: 'b', startTime: at(-2) })], NOW);
    expect(c).toEqual({ kind: 'agreed', window: ALWAYS_ON });
    expect(windowRequestFields(ALWAYS_ON, NOW)).toEqual({ startTime: new Date(NOW).toISOString() });
  });

  it('rules that disagree: the operator chooses between them or always on — nothing is picked for them', () => {
    const c = campaignWindowChoice([
      rule({ id: 'a', daysOfWeek: 'Mon', timeStart: '08:00', timeEnd: '12:00' }),
      rule({ id: 'b', daysOfWeek: 'Sat', timeStart: '10:00', timeEnd: '18:00', endTime: at(5) }),
    ], NOW);
    expect(c.kind).toBe('choose');
    if (c.kind !== 'choose') return;
    expect(c.options).toHaveLength(3);
    expect(c.options[2]).toEqual(ALWAYS_ON);
    expect(c.options[1]).toMatchObject({ daysOfWeek: 'Sat', endTime: at(5) });
  });

  it('the one window has already ended: not copied (it could never play) — the operator chooses', () => {
    const c = campaignWindowChoice([rule({ endTime: at(-1), daysOfWeek: 'Mon' })], NOW);
    expect(c).toEqual({ kind: 'choose', options: [ALWAYS_ON] });
  });

  it('the fallback tier is the base layer, not the campaign: a dated campaign beside it is still agreed', () => {
    const c = campaignWindowChoice([
      rule({ id: 'fb', priority: -1 }),
      rule({ id: 'a', startTime: at(3), endTime: at(9) }),
    ], NOW);
    expect(c).toMatchObject({ kind: 'agreed', window: { startTime: at(3), endTime: at(9) } });
  });
});

describe('predictDisplaced — the server rule, mirrored', () => {
  const screens = [{ id: 's1' }, { id: 's2', screenGroupId: 'g' }, { id: 's3', screenGroupId: 'g' }];
  const groups = [{ id: 'g', screens: [{ id: 's2' }, { id: 's3' }] }];
  const S = (over: Partial<OpsScheduleRef>): OpsScheduleRef => ({ id: 'x', playlistId: 'other', isActive: true, priority: 0, ...over });
  const schedules = [
    S({ id: 'pin1', screenId: 's1' }),
    S({ id: 'pin2', screenId: 's2' }),
    S({ id: 'grp', screenGroupId: 'g' }),
    S({ id: 'paused', screenId: 's1', isActive: false }),
    S({ id: 'fallback', screenId: 's1', priority: -1 }),
    S({ id: 'evening', screenId: 's1', daysOfWeek: 'Mon', timeStart: '18:00', timeEnd: '22:00' }),
  ];

  const predict = (over: Partial<Parameters<typeof predictDisplaced>[0]>) => predictDisplaced({
    targets: [{ screenId: 's1' }], window: {}, playlistId: 'mine', replaceEverything: false, nowMs: NOW,
    schedules, screens, groups, ...over,
  });

  it('a screen target stands down only that screen\'s active pins (not its group\'s rule, not paused, not the fallback tier)', () => {
    expect(predict({})).toEqual(['pin1', 'evening']);
    expect(predict({ targets: [{ screenId: 's2' }] })).toEqual(['pin2']);
  });
  it('a group target stands down the group\'s rule and every member\'s pin', () => {
    expect(predict({ targets: [{ screenGroupId: 'g' }] }).sort()).toEqual(['grp', 'pin2']);
  });
  it('what the operator was told keeps playing is never in the list, until the answer is "Replace everything"', () => {
    // pin1 plays all the time: it becomes the fallback under a morning window.
    const morning = { daysOfWeek: 'Mon', timeStart: '08:00', timeEnd: '12:00' };
    expect(predict({ window: morning })).toEqual([]);
    expect(predict({ window: morning, replaceEverything: true })).toEqual(['pin1']);
  });
  it('the report (2026-12-25): a special for one Saturday lists none of the daily menus', () => {
    const daily = [
      S({ id: 'lunch', screenId: 's1', startTime: at(-30), timeStart: '11:00', timeEnd: '14:00' }),
      S({ id: 'dinner', screenId: 's1', startTime: at(-30), timeStart: '17:00', timeEnd: '21:00' }),
    ];
    const special = { startTime: at(7), endTime: at(8) };
    expect(predict({ window: special, schedules: daily })).toEqual([]);
    // Not after "Replace everything" either: the screen would be dark until then.
    expect(predict({ window: special, schedules: daily, replaceEverything: true })).toEqual([]);
    // One for today: only the answer "Replace everything" switches them off.
    const today = { endTime: at(1) };
    expect(predict({ window: today, schedules: daily })).toEqual([]);
    expect(predict({ window: today, schedules: daily, replaceEverything: true })).toEqual(['lunch', 'dinner']);
    // Without its dates it would be on every day, and there both menus end.
    expect(predict({ window: {}, schedules: daily })).toEqual(['lunch', 'dinner']);
  });
  it('the playlist\'s own rule for the same time goes with it; its booking for a later date stays', () => {
    const own = [
      S({ id: 'running', playlistId: 'mine', screenId: 's1', startTime: at(-30) }),
      S({ id: 'booked', playlistId: 'mine', screenId: 's1', startTime: at(7), endTime: at(8) }),
    ];
    expect(predict({ window: { timeStart: '08:00', timeEnd: '12:00' }, schedules: own })).toEqual(['running']);
    // Booked for a later date itself, it leaves the rule that plays it today.
    expect(predict({ window: { startTime: at(3), endTime: at(4) }, schedules: own })).toEqual([]);
  });
});

describe('the server refusal and the request guard', () => {
  it('reads a 409 SCHEDULE_DISPLACEMENT_UNCONFIRMED and nothing else', () => {
    const err = Object.assign(new Error('x'), {
      status: 409, code: 'SCHEDULE_DISPLACEMENT_UNCONFIRMED',
      body: { code: 'SCHEDULE_DISPLACEMENT_UNCONFIRMED', displaced: [{ id: 'd1', playlistId: 'p9', playlistName: 'Lunch', screenId: 's1', screenGroupId: null }] },
    });
    expect(displacementRefusal(err)).toEqual([{ id: 'd1', playlistId: 'p9', playlistName: 'Lunch', screenId: 's1', screenGroupId: null }]);
    expect(displacementRefusal(Object.assign(new Error('x'), { status: 500 }))).toBeNull();
    expect(displacementRefusal(null)).toBeNull();
  });
  it('turns the server list into the conflict prompt\'s shape, named', () => {
    const c = conflictsFromRefusal(
      [{ id: 'd1', playlistId: 'p9', playlistName: 'Lunch', screenId: 's1' }, { id: 'd2', playlistId: 'p9', playlistName: 'Lunch', screenGroupId: 'g' }],
      [{ id: 's1', name: 'Lobby' }], [{ id: 'g', name: 'Hall' }],
    );
    expect(c).toEqual([{ playlistId: 'p9', playlistName: 'Lunch', scheduleIds: ['d1', 'd2'], screenNames: ['Lobby', 'Hall'], fallbackScheduleIds: [], fallbackScreenNames: [], demoteScheduleIds: [] }]);
  });
  it('a create is replacing unless it appends or is a draft', () => {
    expect(isReplacingCreate({})).toBe(true);
    expect(isReplacingCreate({ mode: 'replace', isActive: true })).toBe(true);
    expect(isReplacingCreate({ mode: 'append' })).toBe(false);
    expect(isReplacingCreate({ isActive: false })).toBe(false);
  });
});

describe('sendReplacingRules — the server has the last word, and nothing is sent twice', () => {
  const refusal = (displaced: unknown[]) => Object.assign(new Error('409'), {
    status: 409, code: 'SCHEDULE_DISPLACEMENT_UNCONFIRMED', body: { code: 'SCHEDULE_DISPLACEMENT_UNCONFIRMED', displaced },
  });

  it('every request carries the confirmed ids; a 409 re-asks with the server list and resends only the refused target, with those ids', async () => {
    const sent: Array<Record<string, unknown>> = [];
    let first = true;
    const create = jest.fn(async (body: Record<string, unknown>) => {
      sent.push(body);
      if (body.screenId === 'b' && first) { first = false; throw refusal([{ id: 'x9', playlistId: 'p9', playlistName: 'Other', screenId: 'b' }]); }
      return { id: `new-${body.screenId}` };
    });
    const askAgain = jest.fn(async () => true);
    const { sendReplacingRules } = await import('../replacingRules');
    const out = await sendReplacingRules({
      targets: ['a', 'b'], confirmed: ['m1'], create, askAgain,
      bodyFor: (t, confirmed) => ({ screenId: t, confirmedDisplacedScheduleIds: confirmed }),
    });
    expect(askAgain).toHaveBeenCalledWith([{ id: 'x9', playlistId: 'p9', playlistName: 'Other', screenId: 'b' }]);
    expect(sent).toEqual([
      { screenId: 'a', confirmedDisplacedScheduleIds: ['m1'] },
      { screenId: 'b', confirmedDisplacedScheduleIds: ['m1'] },
      { screenId: 'b', confirmedDisplacedScheduleIds: ['m1', 'x9'] },
    ]);
    expect(out.added.map((a) => a.target)).toEqual(['a', 'b']);
    expect(out.failed).toEqual([]);
  });

  it('declining the server list sends nothing more; another error comes back as failed, never retried behind the operator\'s back', async () => {
    const create = jest.fn(async (body: Record<string, unknown>) => {
      if (body.screenId === 'a') throw refusal([{ id: 'x', playlistId: 'p' }]);
      throw Object.assign(new Error('Database busy'), { status: 500 });
    });
    const { sendReplacingRules } = await import('../replacingRules');
    const out = await sendReplacingRules({
      targets: ['a', 'b'], confirmed: [], create, askAgain: async () => false,
      bodyFor: (t, c) => ({ screenId: t, confirmedDisplacedScheduleIds: c }),
    });
    expect(create).toHaveBeenCalledTimes(2);
    expect(out.declined).toEqual(['a']);
    expect(out.failed.map((f) => f.target)).toEqual(['b']);
  });

  it('a screen another change is holding (503) comes back as failed, sent once, with the server\'s words', async () => {
    const busy = Object.assign(new Error('Another change to these screens is being saved. Try again in a moment.'), {
      status: 503, code: 'SCHEDULE_TARGET_BUSY', body: { code: 'SCHEDULE_TARGET_BUSY' },
    });
    const create = jest.fn(async (body: Record<string, unknown>) => {
      if (body.screenId === 'b') throw busy;
      return { id: `new-${body.screenId}` };
    });
    const askAgain = jest.fn(async () => true);
    const { sendReplacingRules } = await import('../replacingRules');
    const out = await sendReplacingRules({
      targets: ['a', 'b'], confirmed: [], create, askAgain,
      bodyFor: (t, c) => ({ screenId: t, confirmedDisplacedScheduleIds: c }),
    });
    expect(create).toHaveBeenCalledTimes(2);
    expect(askAgain).not.toHaveBeenCalled();
    expect(out.added.map((a) => a.target)).toEqual(['a']);
    expect(out.failed).toEqual([{ target: 'b', error: busy }]);
  });

  it('never has more than SEND_AT_ONCE requests in flight, sends every target once, and keeps each result with its target', async () => {
    const { sendReplacingRules, SEND_AT_ONCE } = await import('../replacingRules');
    const targets = Array.from({ length: 40 }, (_, i) => `s${i}`);
    let inFlight = 0;
    let peak = 0;
    const release: Array<() => void> = [];
    const create = jest.fn(async (body: Record<string, unknown>) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      // Held until the test lets it go: a limit that only "usually" holds
      // would pass a test that lets every request finish at once.
      await new Promise<void>((r) => release.push(r));
      inFlight--;
      if (body.screenId === 's7') throw new Error('refused');
      return { id: `new-${body.screenId}` };
    });
    const done = sendReplacingRules({
      targets, confirmed: [], create, askAgain: async () => true,
      bodyFor: (t, c) => ({ screenId: t, confirmedDisplacedScheduleIds: c }),
    });
    for (let sent = 0; sent < targets.length; ) {
      await new Promise((r) => setTimeout(r, 0));
      expect(inFlight).toBeLessThanOrEqual(SEND_AT_ONCE);
      const batch = release.splice(0);
      sent += batch.length;
      batch.forEach((r) => r());
    }
    const out = await done;
    expect(peak).toBe(SEND_AT_ONCE);
    expect(create).toHaveBeenCalledTimes(40);
    expect(out.added.map((a) => a.target)).toEqual(targets.filter((t) => t !== 's7'));
    expect(out.added.every((a) => (a.result as { id: string }).id === `new-${a.target}`)).toBe(true);
    expect(out.failed.map((f) => f.target)).toEqual(['s7']);
  });

  it('a server that keeps refusing stops after three sends and gives up with a failure', async () => {
    const create = jest.fn(async () => { throw refusal([{ id: `x${Math.random()}`, playlistId: 'p' }]); });
    const { sendReplacingRules } = await import('../replacingRules');
    const out = await sendReplacingRules({ targets: ['a'], confirmed: [], create, askAgain: async () => true, bodyFor: (t) => ({ t }) });
    expect(create).toHaveBeenCalledTimes(3);
    expect(out.failed).toHaveLength(1);
  });
});
