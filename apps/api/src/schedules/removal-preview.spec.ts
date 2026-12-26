/**
 * WHAT A DELETE SAYS BEFORE IT HAPPENS IS WHAT IT THEN DOES (2026-12-26).
 *
 * Deleting a playlist put playlists back on two screens that had been replaced
 * weeks before, and deleting one photo took the breakfast schedule with it; the
 * dialogs said neither. They now ask the server first. The preview decides on
 * all screens at once, the delete one by one, so the cases here run both on the
 * same rows, the preview first and the real delete after it, and the last block
 * does the same on a few hundred made-up venues.
 */
import 'reflect-metadata';
import { AssetsController } from '../assets/assets.controller';
import { PlaylistsController } from '../playlists/playlists.controller';
import { isOnByDate } from './schedule-window-overlap';
import type { FilesRemovalPreview, PlaceAfterRemoval } from './removal-preview';

type Row = Record<string, any>;
type Tables = Record<string, Row[]>;

/**
 * A database in memory that evaluates each query: `where` with Postgres' idea of
 * null (it matches no comparison), sorting, distinct, and only the selected
 * columns. A filter it does not know throws instead of matching everything.
 */
function memoryDb(tables: Tables) {
  const PARENT: Record<string, string> = { playlist: 'playlistId', tenant: 'tenantId', user: 'userId' };
  const same = (a: any, b: any) => (a instanceof Date || b instanceof Date ? +a === +b : a === b);
  const OPS: Record<string, (value: any, arg: any) => boolean> = {
    in: (v, a) => a.includes(v),
    notIn: (v, a) => !a.includes(v),
    not: (v, a) => !same(v, a),
    gte: (v, a) => v >= a,
    lte: (v, a) => v <= a,
    contains: (v, a) => v.includes(a),
  };
  const matches = (row: Row, where: Row = {}): boolean => Object.entries(where).every(([key, cond]) => {
    if (cond === undefined) return true;
    if (key === 'OR') return cond.some((w: Row) => matches(row, w));
    if (cond === null) return row[key] == null;
    if (typeof cond !== 'object' || cond instanceof Date) return row[key] != null && same(row[key], cond);
    if (PARENT[key]) {
      const parent = tables[key].find((r) => r.id === row[PARENT[key]]);
      return !!parent && matches(parent, cond);
    }
    return Object.entries(cond).every(([op, arg]) => {
      if (!OPS[op]) throw new Error(`the test database does not know ${key}.${op}`);
      return row[key] != null && OPS[op](row[key], arg);
    });
  });
  const sorted = (rows: Row[], orderBy: any) => [...rows].sort((a, b) => {
    for (const by of [orderBy ?? []].flat()) {
      const [key, dir] = Object.entries(by)[0];
      if (!same(a[key], b[key])) return (a[key] > b[key] ? 1 : -1) * (dir === 'desc' ? -1 : 1);
    }
    return 0;
  });
  const pick = (row: Row, select?: Row) =>
    (select ? Object.fromEntries(Object.keys(select).map((k) => [k, row[k]])) : { ...row });
  const table = (name: string) => {
    const find = async ({ where, orderBy, distinct, select }: any = {}) => {
      const rows = sorted(tables[name].filter((r) => matches(r, where)), orderBy);
      const key = (r: Row) => JSON.stringify(distinct.map((k: string) => r[k]));
      const once = distinct ? rows.filter((r, i) => rows.findIndex((o) => key(o) === key(r)) === i) : rows;
      return once.map((r) => pick(r, select));
    };
    const drop = async ({ where }: any) => {
      const before = tables[name].length;
      tables[name] = tables[name].filter((r) => !matches(r, where));
      return { count: before - tables[name].length };
    };
    return {
      findMany: jest.fn(find),
      findFirst: async (args: any) => (await find(args))[0] ?? null,
      count: async (args: any) => (await find(args)).length,
      create: async ({ data }: any) => { tables[name].push({ ...data }); return data; },
      createMany: async ({ data }: any) => { tables[name].push(...data.map((d: Row) => ({ ...d }))); return { count: data.length }; },
      updateMany: async ({ where, data }: any) => {
        const rows = tables[name].filter((r) => matches(r, where));
        rows.forEach((r) => Object.assign(r, data));
        return { count: rows.length };
      },
      update: async ({ where, data }: any) => Object.assign(tables[name].find((r) => matches(r, where))!, data),
      delete: drop,
      deleteMany: drop,
    };
  };
  const client: Row = Object.fromEntries(Object.keys(tables).map((name) => [name, table(name)]));
  // One after the other, as the deletes ask for (Serializable).
  let last: Promise<unknown> = Promise.resolve();
  client.$transaction = (work: (tx: any) => Promise<unknown>) => {
    const mine = last.then(() => work(client));
    last = mine.catch(() => undefined);
    return mine;
  };
  return client;
}

const DAY = 24 * 3600_000;
const LONG_AGO = Date.now() - 30 * DAY;
let made = 0;

/** A rule that is on, all day, on one screen (`left`) or for one group (`g:hall`). */
function rule(playlistId: string, target: string, over: Row = {}): Row {
  const group = target.startsWith('g:');
  made += 1;
  return {
    id: `rule-${made}`, tenantId: 'ours', playlistId,
    screenId: group ? null : target, screenGroupId: group ? target.slice(2) : null,
    isActive: true, pendingMedia: false, priority: 0,
    startTime: new Date(LONG_AGO + made * 1000), endTime: null, daysOfWeek: null, timeStart: null, timeEnd: null,
    ...over,
  };
}
const REPLACED = { isActive: false };
const BREAKFAST = { timeStart: '06:00', timeEnd: '10:00' };
const NEXT_MONTH = { startTime: new Date(Date.now() + 30 * DAY) };

/** Two single screens and a hall with three; every playlist is there. */
function venue(schedule: Row[], more: Tables = {}) {
  const tables: Tables = {
    tenant: [{ id: 'ours', parentId: null }, { id: 'school-1', parentId: 'ours' }, { id: 'school-2', parentId: 'ours' }, { id: 'theirs', parentId: null }],
    user: [{ id: 'boss', role: 'SCHOOL_ADMIN' }, { id: 'editor', role: 'CONTRIBUTOR' }],
    screenGroup: [{ id: 'hall', tenantId: 'ours', name: 'Hall' }],
    screen: [
      { id: 'left', tenantId: 'ours', name: 'Counter left', screenGroupId: null },
      { id: 'right', tenantId: 'ours', name: 'Counter right', screenGroupId: null },
      ...[1, 2, 3].map((n) => ({ id: `hall-${n}`, tenantId: 'ours', name: `Hall ${n}`, screenGroupId: 'hall' })),
    ],
    playlist: [
      ...['loop', 'old', 'older', 'morning', 'evening', 'special'].map((id) => ({
        id, tenantId: 'ours', name: `The ${id} list`, sourcePlaylistId: null, templateId: null, isProtected: false, protectedKind: null,
      })),
      { id: 'foreign', tenantId: 'theirs', name: 'Not ours', sourcePlaylistId: null, templateId: null, isProtected: false },
    ],
    playlistItem: [],
    asset: [{ id: 'photo', tenantId: 'ours', fileUrl: '/files/photo.jpg' }, { id: 'film', tenantId: 'ours', fileUrl: '/files/film.mp4' }],
    schedule,
    submission: [], auditLog: [], screenEmergencyOverride: [], emergencyMessage: [],
    ...more,
  };
  const db = memoryDb(tables);
  const playlists = new PlaylistsController(
    { client: db, ensurePlaylistMetadataColumns: async () => undefined } as any, {} as any, {} as any, {} as any,
  );
  (playlists as any).notifySync = async () => undefined;
  const assets = new AssetsController(
    { client: db } as any, { extractPath: () => null } as any, {} as any, {} as any, {} as any, {} as any,
  );
  const nameOf = (table: string, id: string) => tables[table].find((r) => r.id === id)?.name;
  const before = schedule.map((r) => ({ ...r }));
  /** The rules the delete switched back on, from the rows it wrote about them. */
  const back = () => tables.schedule.filter((r) =>
    r.isActive && tables.auditLog.some((a) => a.action === 'SCHEDULE_AUTO_REACTIVATED' && a.targetId === r.id));
  const broughtBack = () => back().map((r) =>
    `${r.screenId ? nameOf('screen', r.screenId) : nameOf('screenGroup', r.screenGroupId)}: ${nameOf('playlist', r.playlistId)}`).sort();
  /**
   * What the dialog should have announced: one line for each screen or group that
   * lost a rule which was on. Read from the rows before and after the real delete.
   */
  const happened = () => {
    const lost = before.filter((r) => r.isActive && isOnByDate(r as any) && !tables.schedule.some((now) => now.id === r.id));
    const on = tables.schedule.filter((r) => r.isActive && isOnByDate(r as any));
    return [...new Set(lost.map((r) => r.screenId ?? `g:${r.screenGroupId}`))].flatMap((target) => {
      const group = target.startsWith('g:') ? target.slice(2) : null;
      const place = group ? nameOf('screenGroup', group) : nameOf('screen', target);
      const own = back().find((r) => (group ? r.screenGroupId === group : r.screenId === target));
      if (own) return `${place}: ${nameOf('playlist', own.playlistId)}`;
      if (!group || on.some((r) => r.screenGroupId === group)) return [];
      const members = tables.screen.filter((s) => s.screenGroupId === group).map((s) => s.id);
      const theirs = back().filter((r) => members.includes(r.screenId)).map((r) => nameOf('playlist', r.playlistId));
      if (!theirs.length) return [];
      const empty = members.filter((id) => !on.some((r) => r.screenId === id)).length;
      return `${place}: ${new Set(theirs).size === 1 ? theirs[0] : 'their own'} on ${theirs.length}, ${empty} empty`;
    }).sort();
  };
  return { tables, db, playlists, assets, broughtBack, happened };
}

const boss = (userScope?: { screenIds: string[]; groupIds: string[] }): any =>
  ({ user: { id: 'boss', tenantId: 'ours', role: 'SCHOOL_ADMIN' }, userScope });
const announced = (places: PlaceAfterRemoval[]) => places.filter((p) => p.next === 'back')
  .map((p) => `${p.name}: ${p.playlist ?? 'their own'}${p.screens ? ` on ${p.screens}, ${p.empty ?? 0} empty` : ''}`).sort();
const inUse = (playlistId: string, ...assetIds: Array<string | null>) =>
  assetIds.map((assetId) => ({ id: `${playlistId}-${assetId}`, playlistId, assetId, templateId: assetId ? null : 'slide' }));

/** Asks first, then deletes "loop" for real: what was announced is what came back. */
async function askThenDelete(schedule: Row[], more: Tables = {}) {
  const v = venue(schedule, more);
  const preview = await v.playlists.removalPreview(boss(), 'loop');
  const before = JSON.stringify(v.tables);
  await v.playlists.removalPreview(boss(), 'loop');
  expect(JSON.stringify(v.tables)).toBe(before); // asking changes nothing
  await v.playlists.remove(boss(), 'loop', 'in-use');
  expect(v.tables.playlist.some((p) => p.id === 'loop')).toBe(false);
  expect(announced(preview.places)).toEqual(v.happened());
  return { ...preview, broughtBack: v.broughtBack() };
}

describe('GET /playlists/:id/removal says what the delete does', () => {
  it('names the older playlist that comes back, per screen', async () => {
    const { places, broughtBack } = await askThenDelete([
      rule('old', 'left', REPLACED), rule('older', 'right', REPLACED), rule('loop', 'left'), rule('loop', 'right'),
    ]);
    expect(places).toEqual([
      expect.objectContaining({ name: 'Counter left', next: 'back', playlist: 'The old list' }),
      expect.objectContaining({ name: 'Counter right', next: 'back', playlist: 'The older list' }),
    ]);
    expect(broughtBack).toHaveLength(2);
  });

  it('says when nothing is left', async () => {
    const { places, more } = await askThenDelete([rule('loop', 'left')]);
    expect({ places, more }).toEqual({ places: [{ name: 'Counter left', next: 'nothing' }], more: 0 });
  });

  it('says nothing about a screen where another playlist plays on', async () => {
    const { places } = await askThenDelete([rule('old', 'left', REPLACED), rule('older', 'left'), rule('loop', 'left', BREAKFAST)]);
    expect(places).toEqual([]);
  });

  it("says nothing about a screen where its group's playlist plays on", async () => {
    const { places } = await askThenDelete([rule('old', 'hall-1', REPLACED), rule('older', 'g:hall'), rule('loop', 'hall-1')]);
    expect(places).toEqual([]);
  });

  // The delete looks at dates only: with breakfast booked every day the screen
  // counts as covered, so nothing comes back and it is empty from ten o'clock on.
  it('says that only a playlist with set hours is left', async () => {
    const { places } = await askThenDelete([rule('old', 'left', REPLACED), rule('morning', 'left', BREAKFAST), rule('loop', 'left')]);
    expect(places).toEqual([
      { name: 'Counter left', next: 'limited', playlist: 'The morning list', others: 0, when: expect.objectContaining(BREAKFAST) },
    ]);
  });

  it('counts the others when several with set hours are left', async () => {
    const { places } = await askThenDelete([
      rule('evening', 'left', { timeStart: '17:00', timeEnd: '22:00' }), rule('morning', 'left', BREAKFAST), rule('loop', 'left'),
    ]);
    expect(places).toEqual([{ name: 'Counter left', next: 'limited', playlist: 'The morning list', others: 1 }]);
  });

  it('something booked for later takes nothing off the screen: only the booking goes', async () => {
    const { places } = await askThenDelete([rule('old', 'left', REPLACED), rule('loop', 'left', NEXT_MONTH)]);
    expect(places).toEqual([{ name: 'Counter left', next: 'booked', when: expect.objectContaining(NEXT_MONTH) }]);
  });

  it('a booking of another playlist does not keep the screen from being empty', async () => {
    const { places } = await askThenDelete([rule('special', 'left', NEXT_MONTH), rule('loop', 'left')]);
    expect(places).toEqual([{ name: 'Counter left', next: 'nothing' }]);
  });

  it('never names one that is over, still waiting for its video, or was only booked', async () => {
    const { places } = await askThenDelete([
      rule('old', 'left', { ...REPLACED, endTime: new Date(Date.now() - DAY) }),
      rule('older', 'left', { ...REPLACED, pendingMedia: true }),
      rule('special', 'left', { ...REPLACED, ...NEXT_MONTH }),
      rule('loop', 'left'),
    ]);
    expect(places).toEqual([{ name: 'Counter left', next: 'nothing' }]);
  });

  describe("an Editor's draft that nobody approved is never named", () => {
    const older = rule('older', 'left', REPLACED);
    const draft = rule('special', 'left', { ...REPLACED, startTime: new Date(Date.now() - 1000) });
    it.each([
      ['waiting for review', { submission: [{ tenantId: 'ours', status: 'PENDING', scheduleIds: draft.id }] }],
      ['rejected', { submission: [{ tenantId: 'ours', status: 'REJECTED', scheduleIds: draft.id }] }],
      ['never sent', { auditLog: [{ tenantId: 'ours', action: 'SCHEDULE_CREATED', targetId: draft.id, userId: 'editor' }] }],
    ])('%s', async (_state, rows) => {
      const { places } = await askThenDelete([{ ...older }, { ...draft }, rule('loop', 'left')], rows);
      expect(places).toEqual([expect.objectContaining({ next: 'back', playlist: 'The older list' })]);
    });

    it('once approved it is one like the others', async () => {
      const { places } = await askThenDelete([{ ...older }, { ...draft }, rule('loop', 'left')], {
        submission: [{ tenantId: 'ours', status: 'APPROVED', scheduleIds: draft.id }],
      });
      expect(places).toEqual([expect.objectContaining({ next: 'back', playlist: 'The special list' })]);
    });
  });

  it('of several it names the one the delete takes: the highest priority, then the newest', async () => {
    const byPriority = await askThenDelete([
      rule('old', 'left', { ...REPLACED, priority: 5 }), rule('older', 'left', REPLACED), rule('loop', 'left'),
    ]);
    expect(byPriority.broughtBack).toEqual(['Counter left: The old list']);
    // Two windows of one publish begin at the same moment.
    const sameMoment = { ...REPLACED, startTime: new Date(LONG_AGO) };
    const byId = await askThenDelete([
      rule('older', 'left', { ...sameMoment, id: 'b' }), rule('old', 'left', { ...sameMoment, id: 'a' }), rule('loop', 'left'),
    ]);
    expect(byId.broughtBack).toEqual(['Counter left: The old list']);
  });

  it('a playlist that comes back for a group also covers its screens', async () => {
    const { places } = await askThenDelete([
      rule('old', 'g:hall', REPLACED), rule('older', 'hall-1', REPLACED), rule('loop', 'g:hall'), rule('loop', 'hall-1'),
    ]);
    expect(places).toEqual([expect.objectContaining({ name: 'Hall', next: 'back', playlist: 'The old list' })]);
  });

  it('says for a group that nothing else is scheduled for it, unless all its screens have something of their own', async () => {
    const some = await askThenDelete([rule('loop', 'g:hall'), rule('old', 'hall-2')]);
    expect(some.places).toEqual([{ name: 'Hall', next: 'nothing', group: true }]);
    const onAll = (hours: Row) => [1, 2, 3].map((n) => rule('old', `hall-${n}`, hours));
    expect((await askThenDelete([rule('loop', 'g:hall'), ...onAll({})])).places).toEqual([]);
    // Breakfast on each of them leaves the hall empty from ten o'clock on.
    expect((await askThenDelete([rule('loop', 'g:hall'), ...onAll(BREAKFAST)])).places).toEqual(some.places);
  });

  // Publishing to a group switched the rules of its screens off as well.
  describe('a group that has no older playlist: its screens get their own back, in one line', () => {
    it('each a different one', async () => {
      const { places, broughtBack } = await askThenDelete([
        rule('old', 'hall-1', REPLACED), rule('older', 'hall-2', REPLACED), rule('morning', 'hall-3', REPLACED), rule('loop', 'g:hall'),
      ]);
      expect(places).toEqual([{ name: 'Hall', next: 'back', screens: 3 }]);
      expect(broughtBack).toEqual(['Hall 1: The old list', 'Hall 2: The older list', 'Hall 3: The morning list']);
    });

    it('names it when it is the same on all, with its hours when those are too', async () => {
      const onAll = (...hours: Row[]) => [1, 2, 3].map((n) => rule('old', `hall-${n}`, { ...REPLACED, ...hours[n % hours.length] }));
      const same = await askThenDelete([...onAll(BREAKFAST), rule('loop', 'g:hall')]);
      expect(same.places).toEqual([
        { name: 'Hall', next: 'back', screens: 3, playlist: 'The old list', when: expect.objectContaining(BREAKFAST) },
      ]);
      const differ = await askThenDelete([...onAll(BREAKFAST, {}), rule('loop', 'g:hall')]);
      expect(differ.places).toEqual([{ name: 'Hall', next: 'back', screens: 3, playlist: 'The old list' }]);
    });

    it('counts the ones left empty, not the ones with something of their own on, and comes before what only changes', async () => {
      const { places } = await askThenDelete([
        rule('old', 'hall-1', REPLACED), rule('older', 'hall-2'),
        rule('old', 'left', REPLACED), rule('loop', 'left'), rule('loop', 'g:hall'),
      ]);
      expect(places).toEqual([
        expect.objectContaining({ name: 'Hall', next: 'back', screens: 1, empty: 1, playlist: 'The old list' }),
        expect.objectContaining({ name: 'Counter left', next: 'back' }),
      ]);
    });

    it('not one that is over, or that nobody approved; and not while another playlist of the group is on', async () => {
      const draft = rule('special', 'hall-2', REPLACED);
      const { places } = await askThenDelete(
        [rule('old', 'hall-1', { ...REPLACED, endTime: new Date(Date.now() - DAY) }), draft, rule('loop', 'g:hall')],
        { submission: [{ tenantId: 'ours', status: 'PENDING', scheduleIds: draft.id }] },
      );
      expect(places).toEqual([{ name: 'Hall', next: 'nothing', group: true }]);
      const covered = await askThenDelete([rule('old', 'hall-1', REPLACED), rule('older', 'g:hall'), rule('loop', 'g:hall')]);
      expect(covered.places).toEqual([]);
    });

    it('asks no question per screen', async () => {
      const screen = Array.from({ length: 40 }, (_, i) => ({ id: `w${i}`, tenantId: 'ours', name: `Wall ${i}`, screenGroupId: 'hall' }));
      const v = venue([rule('loop', 'g:hall'), ...screen.map((s) => rule('old', s.id, REPLACED))], { screen });
      const { places } = await v.playlists.removalPreview(boss(), 'loop');
      expect(places).toEqual([expect.objectContaining({ name: 'Hall', next: 'back', screens: 40, playlist: 'The old list' })]);
      expect(v.db.schedule.findMany).toHaveBeenCalledTimes(3);
      expect(v.db.screen.findMany).toHaveBeenCalledTimes(1);
    });
  });

  it('what was only booked for a group brings nothing back for it, so a screen in it gets its own', async () => {
    const { places } = await askThenDelete([
      rule('old', 'g:hall', REPLACED), rule('older', 'hall-1', REPLACED), rule('loop', 'g:hall', NEXT_MONTH), rule('loop', 'hall-1'),
    ]);
    expect(places).toEqual([
      expect.objectContaining({ name: 'Hall 1', next: 'back', playlist: 'The older list' }),
      expect.objectContaining({ name: 'Hall', next: 'booked' }),
    ]);
  });

  it('where it is paused, or its time is over, nothing changes', async () => {
    const { places, more } = await askThenDelete([
      rule('old', 'left', REPLACED), rule('loop', 'left', REPLACED), rule('loop', 'right', { endTime: new Date(Date.now() - DAY) }),
    ]);
    expect({ places, more }).toEqual({ places: [], more: 0 });
  });

  it('names five places, empty ones first, and counts the rest', async () => {
    const walls = Array.from({ length: 12 }, (_, i) => ({ id: `w${i + 1}`, tenantId: 'ours', name: `Wall ${i + 1}`, screenGroupId: null }));
    const v = venue([
      ...walls.map((w) => rule('loop', w.id)),
      ...walls.slice(0, 10).map((w) => rule('old', w.id, REPLACED)),
    ], { screen: walls });
    const { places, more } = await v.playlists.removalPreview(boss(), 'loop');
    expect(places.map((p) => `${p.name} ${p.next}`)).toEqual(['Wall 11 nothing', 'Wall 12 nothing', 'Wall 1 back', 'Wall 2 back', 'Wall 3 back']);
    expect(more).toBe(7);
    // One question for all of them, not some per screen: a dialog is waiting.
    expect(v.db.schedule.findMany).toHaveBeenCalledTimes(3);
  });

  it('counts the other locations that have a copy, and only those below this one', async () => {
    const copy = (id: string, tenantId: string) =>
      ({ id, tenantId, name: 'The loop list', sourcePlaylistId: 'loop', templateId: null, isProtected: false });
    const v = venue([rule('loop', 'left')]);
    v.tables.playlist.push(copy('c1', 'school-1'), copy('c2', 'school-2'), copy('c3', 'theirs'));
    expect(await v.playlists.removalPreview(boss(), 'loop')).toMatchObject({ copies: 2 });
  });

  it("another location's playlist is not found, and nothing about it is read", async () => {
    const v = venue([rule('foreign', 'left', { tenantId: 'theirs' })]);
    await expect(v.playlists.removalPreview(boss(), 'foreign')).rejects.toMatchObject({
      status: 404, response: { code: 'PLAYLIST_NOT_FOUND', message: 'Not found' },
    });
    expect(v.db.schedule.findMany).not.toHaveBeenCalled();
  });
});

describe('deleting files says which schedules go with them', () => {
  /** Asks first, then deletes the photo for real. */
  async function askThenDeletePhoto(schedule: Row[], items: Row[]) {
    const v = venue(schedule, { playlistItem: items });
    const usage = await v.assets.usage(boss(), 'photo');
    const removal = usage.removal as FilesRemovalPreview;
    await v.assets.remove(boss(), 'photo', 'in-use');
    expect(announced(removal.places)).toEqual(v.happened());
    const gone = JSON.parse(v.tables.auditLog.find((a) => a.action === 'ASSET_DELETED')!.details).removedSchedules;
    return { usage, removal, gone };
  }

  it('the only file in a playlist: names the playlist, the place, the hours, and what plays there next', async () => {
    const { removal, gone } = await askThenDeletePhoto(
      [rule('old', 'left', REPLACED), rule('morning', 'left', BREAKFAST)],
      inUse('morning', 'photo'),
    );
    expect(removal).toEqual({
      playlists: [{ name: 'The morning list', schedules: [{ place: 'Counter left', when: expect.objectContaining(BREAKFAST) }], more: 0 }],
      morePlaylists: 0,
      places: [expect.objectContaining({ name: 'Counter left', next: 'back', playlist: 'The old list' })],
      more: 0,
    });
    expect(gone).toHaveLength(1);
  });

  it.each([
    ['has another file', inUse('morning', 'photo', 'film')],
    ['has a template slide', inUse('morning', 'photo', null)],
  ])('a playlist that %s keeps its schedules: nothing to say', async (_what, items) => {
    const { removal, gone } = await askThenDeletePhoto([rule('morning', 'left')], items);
    expect(removal).toEqual({ playlists: [], morePlaylists: 0, places: [], more: 0 });
    expect(gone).toEqual([]);
  });

  it('a playlist made of a template keeps its schedules too', async () => {
    const v = venue([rule('morning', 'left')], { playlistItem: inUse('morning', 'photo') });
    v.tables.playlist.find((p) => p.id === 'morning')!.templateId = 'board';
    expect((await v.assets.usage(boss(), 'photo')).removal).toMatchObject({ playlists: [], places: [] });
  });

  it('an older playlist that loses its only file as well is not the one that comes back', async () => {
    const { removal } = await askThenDeletePhoto(
      [rule('older', 'left', REPLACED), rule('old', 'left', REPLACED), rule('loop', 'left')],
      [...inUse('loop', 'photo'), ...inUse('old', 'photo')],
    );
    expect(removal.places).toEqual([expect.objectContaining({ next: 'back', playlist: 'The older list' })]);
    // It was replaced long ago: nobody would miss its rule.
    expect(removal.playlists.map((p) => p.name)).toEqual(['The loop list']);
  });

  // One of its playlists is on for the hall, another on a screen in it. While
  // the hall's is still on nothing comes back for the screen; then something does.
  it.each([
    ['the screen first', 'loop', 'old'],
    ['the hall first', 'old', 'loop'],
  ])('one file in a playlist for a hall and in one for a screen in it: %s', async (_order, onScreen, onHall) => {
    const { removal } = await askThenDeletePhoto(
      [rule('older', 'hall-1', REPLACED), rule(onScreen, 'hall-1'), rule(onHall, 'g:hall')],
      [...inUse('loop', 'photo'), ...inUse('old', 'photo')],
    );
    expect(announced(removal.places)).toEqual(['Hall 1: The older list', 'Hall: The older list on 1, 2 empty']);
  });

  it('a schedule for later is named, and the summary says when it begins instead of "not scheduled"', async () => {
    const { usage, removal } = await askThenDeletePhoto([rule('special', 'left', NEXT_MONTH)], inUse('special', 'photo'));
    expect(usage.playlists).toEqual([expect.objectContaining({
      name: 'The special list', scheduled: false, activeNow: false, screensReached: 0, bookedFrom: NEXT_MONTH.startTime,
    })]);
    expect(removal.playlists).toEqual([
      { name: 'The special list', schedules: [{ place: 'Counter left', when: expect.objectContaining(NEXT_MONTH) }], more: 0 },
    ]);
    expect(removal.places).toEqual([]);
  });

  it('the summary has no such date for a playlist that is on already, or never was', async () => {
    const { usage } = await askThenDeletePhoto(
      [rule('special', 'left', NEXT_MONTH), rule('special', 'right')],
      [...inUse('special', 'photo'), ...inUse('old', 'photo')],
    );
    expect(usage.playlists.map((p) => [p.name, p.scheduled, p.bookedFrom])).toEqual([
      ['The old list', false, null], ['The special list', true, null],
    ]);
  });

  it('several files that only together are all of a playlist', async () => {
    const v = venue([rule('old', 'left', REPLACED), rule('loop', 'left')], { playlistItem: inUse('loop', 'photo', 'film') });
    for (const id of ['photo', 'film']) {
      expect((await v.assets.usage(boss(), id)).removal).toMatchObject({ playlists: [] });
    }
    const { removal } = await v.assets.previewBatch(boss(), { ids: ['photo', 'film'] });
    expect(removal).toMatchObject({ playlists: [{ name: 'The loop list' }], places: [{ next: 'back', playlist: 'The old list' }] });
    await v.assets.removeBatch(boss(), { ids: ['photo', 'film'] }, 'in-use');
    expect(announced(removal!.places)).toEqual(v.happened());
    expect(v.broughtBack()).toEqual(['Counter left: The old list']);
  });

  it("another location's file tells nothing", async () => {
    const v = venue([rule('foreign', 'left', { tenantId: 'theirs' })], { playlistItem: inUse('foreign', 'photo') });
    v.tables.asset.push({ id: 'theirs', tenantId: 'theirs', fileUrl: '/files/theirs.jpg' });
    v.tables.playlistItem.push(...inUse('foreign', 'theirs'));
    await expect(v.assets.usage(boss(), 'theirs')).rejects.toMatchObject({ status: 404 });
    expect(await v.assets.previewBatch(boss(), { ids: ['theirs'] })).toEqual({
      removal: { playlists: [], morePlaylists: 0, places: [], more: 0 },
    });
  });

  it('somebody limited to some screens is told the number of the others, not their names', async () => {
    const v = venue(
      [rule('old', 'left', REPLACED), rule('older', 'right', REPLACED), rule('loop', 'left'), rule('loop', 'right')],
      { playlistItem: inUse('loop', 'photo') },
    );
    const { removal } = await v.assets.usage(boss({ screenIds: ['left'], groupIds: [] }), 'photo');
    expect(removal).toMatchObject({
      playlists: [{ schedules: [{ place: 'Counter left' }], more: 1 }],
      places: [{ name: 'Counter left' }],
      more: 1,
    });
    expect(JSON.stringify(removal)).not.toMatch(/right|older/);
  });

  it('a preview that cannot be read stops nobody: the summary answers without it', async () => {
    const v = venue([rule('loop', 'left')], { playlistItem: inUse('loop', 'photo') });
    v.db.screenGroup.findMany.mockRejectedValue(new Error('pool exhausted'));
    const usage = await v.assets.usage(boss(), 'photo');
    expect(usage).toMatchObject({ removal: null, totals: { playlists: 1, screensReached: 1 } });
    expect(await v.assets.previewBatch(boss(), { ids: ['photo'] })).toEqual({ removal: null });
  });

  it.each([[undefined], [[]], [[3]], [Array.from({ length: 501 }, (_, i) => `f${i}`)]])('refuses a selection it cannot read (%#)', async (ids) => {
    await expect(venue([]).assets.previewBatch(boss(), { ids })).rejects.toMatchObject({
      status: 400, response: { code: 'INVALID_ASSET_SELECTION' },
    });
  });
});

// Every mix of targets, dates, hours, priorities and drafts, not only the ones
// somebody thought of. The numbers are made from a seed, so a failure repeats.
describe('the preview and the delete agree on any venue', () => {
  function madeUp(seed: number) {
    let state = seed * 2654435761 % 4294967296;
    const draw = (n: number) => {
      state = (state * 1664525 + 1013904223) % 4294967296;
      return Math.floor((state / 4294967296) * n);
    };
    const one = <T,>(of: T[]): T => of[draw(of.length)];
    // Half of the halls had no playlist before this one, only their screens did.
    const hallHadOne = draw(2) === 0;
    const schedule = Array.from({ length: 3 + draw(14) }, () => {
      const playlistId = one(['loop', 'loop', 'old', 'older', 'morning', 'special']);
      // Most rules of a wall in use were replaced by a later one.
      const isActive = draw(playlistId === 'loop' ? 2 : 4) === 0;
      const target = one(['left', 'hall-1', 'hall-2', 'hall-3', 'g:hall', 'g:hall']);
      return rule(
        playlistId,
        target === 'g:hall' && !isActive && !hallHadOne ? one(['hall-1', 'hall-2', 'hall-3']) : target,
        {
          isActive,
          priority: one([0, 0, 0, 5, -100]),
          startTime: new Date(one([LONG_AGO, LONG_AGO + DAY, LONG_AGO + 2 * DAY, Date.now() + DAY])),
          endTime: one([null, null, new Date(Date.now() - DAY), new Date(Date.now() + DAY)]),
          ...one([{}, {}, BREAKFAST, { daysOfWeek: 'Mon,Tue' }]),
        },
      );
    }).map((r) => ({ ...r, pendingMedia: !r.isActive && draw(6) === 0 }));
    const parked = schedule.filter((r) => !r.isActive);
    const submission = parked.filter(() => draw(4) === 0)
      .map((r) => ({ tenantId: 'ours', status: one(['PENDING', 'REJECTED', 'APPROVED']), scheduleIds: r.id }));
    return { schedule, submission };
  }

  it('deleting a playlist, 400 times', async () => {
    const said: Record<string, number> = { nothing: 0, limited: 0, back: 0, unchanged: 0, theirOwn: 0, someEmpty: 0 };
    for (let seed = 1; seed <= 400; seed += 1) {
      const { schedule, submission } = madeUp(seed);
      const v = venue(schedule, { submission });
      const itsOwn = v.tables.schedule.filter((r) => r.playlistId === 'loop' && r.isActive);
      const wasOn = new Set(itsOwn.filter((r) => isOnByDate(r)).map((r) => r.screenId ?? r.screenGroupId));
      const booked = new Set(itsOwn.filter((r) => +r.startTime > Date.now() && !(+r.endTime && +r.endTime < Date.now()))
        .map((r) => r.screenId ?? r.screenGroupId).filter((target) => !wasOn.has(target)));
      const { places, more } = await v.playlists.removalPreview(boss(), 'loop');
      await v.playlists.remove(boss(), 'loop', 'in-use');

      expect({ seed, more, back: announced(places) }).toEqual({ seed, more: 0, back: v.happened() });
      // And what is on each place afterwards, read from the rows themselves.
      const on = v.tables.schedule.filter((r) => r.isActive && isOnByDate(r));
      expect({ seed, booked: places.filter((p) => p.next === 'booked').length }).toEqual({ seed, booked: booked.size });
      for (const target of wasOn) {
        const screen = v.tables.screen.find((s) => s.id === target);
        const name = screen?.name ?? 'Hall';
        const place = places.find((p) => p.name === name);
        const next = place?.next ?? 'unchanged';
        said[next] += 1;
        if (place?.screens) said.theirOwn += 1;
        if (place?.empty) said.someEmpty += 1;
        const plays = (rules: Row[]) => (!rules.length ? 'nothing'
          : rules.some((r) => !r.daysOfWeek && !r.timeStart && !r.endTime) ? 'all the time' : 'at times');
        const left = plays(on.filter((r) => r.screenId === target || r.screenGroupId === (screen ? screen.screenGroupId ?? 'none' : 'hall')));
        const each = v.tables.screen.filter((s) => s.screenGroupId === 'hall').map((s) => plays(on.filter((r) => r.screenId === s.id)));
        const expected = left === 'all the time' ? ['back', 'unchanged'] : left === 'at times' ? ['back', 'limited']
          : screen ? ['nothing'] : each.every((e) => e === 'all the time') ? ['back', 'unchanged'] : ['back', 'nothing'];
        expect({ seed, name, next, isOneOf: expected.includes(next) }).toEqual({ seed, name, next, isOneOf: true });
      }
    }
    // Each answer was given often enough to mean something.
    expect(Object.entries(said).filter(([, times]) => times < 20)).toEqual([]);
  });

  it('deleting a file that is all there is in one or more playlists, 400 times', async () => {
    const said = { cameBack: 0, theirOwn: 0, someEmpty: 0 };
    for (let seed = 1; seed <= 400; seed += 1) {
      const { schedule, submission } = madeUp(seed);
      const emptied = ['loop', 'morning', 'old', 'special'].filter((_, i) => i === seed % 4 || (seed >> 2) % 5 === i);
      const v = venue(schedule, { submission, playlistItem: emptied.flatMap((id) => inUse(id, 'photo')) });
      const { removal } = await v.assets.usage(boss(), 'photo');
      await v.assets.remove(boss(), 'photo', 'in-use');
      expect({ seed, back: announced(removal!.places) }).toEqual({ seed, back: v.happened() });
      said.cameBack += v.broughtBack().length;
      said.theirOwn += removal!.places.filter((p) => p.screens).length;
      said.someEmpty += removal!.places.filter((p) => p.empty).length;
    }
    expect(Object.entries(said).filter(([, times]) => times < 20)).toEqual([]);
  });
});
