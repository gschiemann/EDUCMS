/**
 * A district's Activity page lists its own activity AND that of the schools
 * directly below it, each with the school's name. A school reads only its own,
 * never a sibling's; nobody reads another customer's.
 *
 * The database double evaluates the whole `where`, so what is asserted is which
 * rows come back, not how the filter is written.
 */
import { AppRole } from '@cms/database';
import { AuditController } from './audit.controller';

type Row = Record<string, any>;

/**
 * The Prisma filters these routes use, with SQL's three answers: `contains` on
 * a NULL column is unknown (null), NOT unknown stays unknown, and only a row
 * whose whole filter is true comes back.
 */
type Truth = boolean | null;
const and = (all: Truth[]): Truth => (all.includes(false) ? false : all.includes(null) ? null : true);
const or = (all: Truth[]): Truth => (all.includes(true) ? true : all.includes(null) ? null : false);
const not = (t: Truth): Truth => (t === null ? null : !t);
function truth(row: Row, where: any): Truth {
  return and(Object.entries(where).map(([key, c]: [string, any]): Truth => {
    if (key === 'AND') return and(c.map((w: any) => truth(row, w)));
    if (key === 'OR') return or(c.map((w: any) => truth(row, w)));
    if (key === 'NOT') return not(truth(row, c));
    const v = row[key] ?? null;
    if (c === null || typeof c !== 'object') return v === c;
    return and(Object.entries(c).map(([op, x]: [string, any]): Truth => {
      if (op === 'in') return x.includes(v);
      if (op === 'not') return v !== x;
      if (op === 'contains') return v === null ? null : String(v).includes(x);
      throw new Error(`unsupported filter ${op}`);
    }));
  }));
}
const matches = (row: Row, where: any): boolean => truth(row, where) === true;

const PEOPLE: Record<string, Row> = {
  dana: { email: 'dana@d.test', role: 'DISTRICT_ADMIN', firstName: 'Dana', lastName: null, tenantId: 'district' },
  priya: { email: 'priya@d.test', role: 'SCHOOL_ADMIN', firstName: 'Priya', lastName: null, tenantId: 'high' },
};

function setup() {
  const tenants: Row[] = [
    { id: 'district', name: 'Maple Valley School District', parentId: null, archivedAt: null },
    { id: 'high', name: 'Maple Valley High', parentId: 'district', archivedAt: null },
    { id: 'cedar', name: 'Cedar Elementary', parentId: 'district', archivedAt: null },
    { id: 'closed', name: 'Closed School', parentId: 'district', archivedAt: new Date() },
    { id: 'annex', name: 'High Annex', parentId: 'high', archivedAt: null },
    { id: 'other', name: 'Another District', parentId: null, archivedAt: null },
    { id: 'other-school', name: 'Another School', parentId: 'other', archivedAt: null },
  ];
  const rows: Row[] = [];
  const log = (tenantId: string, userId: string | null, action: string, details: Row | null = {}, over: Row = {}) => {
    rows.push({
      id: `r${rows.length}`, tenantId, userId, apiKeyId: null, supportGrantId: null, action, targetType: 'tenant', targetId: tenantId,
      details: details && JSON.stringify(details), createdAt: new Date(Date.parse('2026-12-25T16:00:00Z') + rows.length * 60_000),
      user: userId ? PEOPLE[userId] : null, ...over,
    });
  };
  const own = { type: 'LOCKDOWN', propagatedFromTenantId: null };
  log('district', 'dana', 'PLAYLIST_CREATED', { name: 'Welcome' });
  log('high', 'priya', 'TRIGGER_EMERGENCY_DRILL', { ...own, isDrill: true });
  log('high', 'priya', 'CLEAR_EMERGENCY_DRILL', { ...own, isDrill: true });
  log('high', 'priya', 'TRIGGER_EMERGENCY', own);
  log('high', 'priya', 'CLEAR_EMERGENCY', own);
  // One district alert: the district's own row and one copy per school.
  log('district', 'dana', 'TRIGGER_EMERGENCY', { type: 'WEATHER', propagatedFromTenantId: null });
  for (const s of ['high', 'cedar']) log(s, 'dana', 'TRIGGER_EMERGENCY', { type: 'WEATHER', propagatedFromTenantId: 'district' });
  log('cedar', 'dana', 'TRIGGER_SCREEN_EMERGENCY', null, { targetType: 'screen', targetId: 's1' });
  // What the district office and a school's own staff did in a school.
  log('high', 'priya', 'PLAYLIST_CREATED', { name: 'Lunch menu' });
  log('high', 'dana', 'USER_INVITED', { email: 'new@d.test', role: 'CONTRIBUTOR' });
  log('cedar', 'dana', 'USER_ROLE_CHANGED', { email: 'sam@d.test', toRole: 'CONTRIBUTOR' });
  log('cedar', 'dana', 'USER_CAN_TRIGGER_PANIC_CHANGED', { email: 'sam@d.test', canTriggerPanic: true });
  // Never the district's to read here: machine rows, a closed school, two
  // levels down, another customer.
  log('high', null, 'TRIGGER_EMERGENCY', own);
  log('cedar', null, 'PLAYLIST_CREATED', { name: 'Machine' });
  log('closed', 'priya', 'TRIGGER_EMERGENCY', own);
  log('annex', 'priya', 'TRIGGER_EMERGENCY', own);
  log('other-school', 'priya', 'TRIGGER_EMERGENCY', own);

  const auditLog = {
    findMany: jest.fn(async ({ where, take = 1e9, skip = 0 }: any) =>
      rows.filter((r) => matches(r, where)).sort((a, b) => b.createdAt - a.createdAt).slice(skip, skip + take)),
    count: jest.fn(async ({ where }: any) => rows.filter((r) => matches(r, where)).length),
    create: jest.fn(async (_args: any) => ({})),
  };
  const tenant = { findMany: jest.fn(async ({ where }: any) => tenants.filter((t) => matches(t, where))) };
  const screen = { findMany: jest.fn(async () => [{ id: 's1', name: 'Library TV' }]) };
  return { auditLog, tenant, controller: new AuditController({ client: { auditLog, tenant, screen } } as any) };
}

const as = (role: AppRole, tenantId: string) => ({ user: { id: 'me', tenantId, role } });
const dana = as(AppRole.DISTRICT_ADMIN, 'district');

type Opts = { asked?: string; category?: string; action?: string; actorId?: string; view?: string; limit?: string; offset?: string };
const read = (w: ReturnType<typeof setup>, req: any, o: Opts = {}) =>
  w.controller.list(req, undefined, undefined, o.actorId, o.action, o.limit, o.offset, undefined, o.view, o.category, 'asked' in o ? o.asked : '1');
const lines = (res: { items: any[] }) => res.items.map((i) => `${i.location ?? '-'} ${i.action}`);

const HIGH = 'Maple Valley High';
const CEDAR = 'Cedar Elementary';
// Newest first.
const EVERYTHING = [
  `${CEDAR} USER_CAN_TRIGGER_PANIC_CHANGED`,
  `${CEDAR} USER_ROLE_CHANGED`,
  `${HIGH} USER_INVITED`,
  `${HIGH} PLAYLIST_CREATED`,
  `${CEDAR} TRIGGER_SCREEN_EMERGENCY`,
  '- TRIGGER_EMERGENCY',
  `${HIGH} CLEAR_EMERGENCY`,
  `${HIGH} TRIGGER_EMERGENCY`,
  `${HIGH} CLEAR_EMERGENCY_DRILL`,
  `${HIGH} TRIGGER_EMERGENCY_DRILL`,
  '- PLAYLIST_CREATED',
];

describe('GET /audit — a district\'s log covers the schools below it', () => {
  it('lists every school change with the school\'s name, a district alert once', async () => {
    const res = await read(setup(), dana);
    expect(lines(res)).toEqual(EVERYTHING);
    expect(res.total).toBe(EVERYTHING.length);
    expect(res.items[2]).toMatchObject({ actor: { kind: 'person', name: 'Dana' }, category: 'team', location: HIGH });
  });

  it('reads the children in one query, whatever their number', async () => {
    const w = setup();
    await read(w, dana);
    expect(w.tenant.findMany).toHaveBeenCalledTimes(1);
  });

  it('the other filters and paging hold for the schools\' rows too', async () => {
    const w = setup();
    expect(lines(await read(w, dana, { category: 'team' }))).toEqual(EVERYTHING.slice(1, 3));
    expect(lines(await read(w, dana, { actorId: 'priya' }))).toEqual(EVERYTHING.filter((_, i) => [3, 6, 7, 8, 9].includes(i)));
    expect(lines(await read(w, dana, { action: 'PLAYLIST_CREATED' }))).toEqual([`${HIGH} PLAYLIST_CREATED`, '- PLAYLIST_CREATED']);
    const second = await read(w, dana, { limit: '2', offset: '2' });
    expect(lines(second)).toEqual(EVERYTHING.slice(2, 4));
    expect(second.total).toBe(EVERYTHING.length);
  });

  it('a school reads its own rows only: never a sibling\'s, the district\'s or a stranger\'s', async () => {
    const w = setup();
    for (const role of [AppRole.SCHOOL_ADMIN, AppRole.DISTRICT_ADMIN]) {
      for (const school of ['high', 'cedar']) {
        const res = await read(w, as(role, school));
        const below = school === 'high' ? ['annex'] : [];
        expect(res.items.length).toBeGreaterThan(0);
        expect(res.items.every((i: any) => i.tenantId === school || (role === AppRole.DISTRICT_ADMIN && below.includes(i.tenantId)))).toBe(true);
      }
    }
    const stranger = await read(w, as(AppRole.DISTRICT_ADMIN, 'other'));
    expect(stranger.items.map((i: any) => i.tenantId)).toEqual(['other-school']);
  });

  it('an administrator without the district role reads one organisation even at the top', async () => {
    const w = setup();
    const res = await read(w, as(AppRole.SCHOOL_ADMIN, 'district'));
    expect(res.items.every((i: any) => i.tenantId === 'district' && !i.location)).toBe(true);
    expect(w.tenant.findMany).not.toHaveBeenCalled();
  });

  it('a request that does not ask (the drill log in Settings) and the raw trail stay one organisation', async () => {
    const w = setup();
    for (const res of [await read(w, dana, { asked: undefined }), await read(w, as(AppRole.SUPER_ADMIN, 'district'), { view: 'all' })]) {
      expect(res.items.length).toBeGreaterThan(0);
      expect(res.items.every((i: any) => i.tenantId === 'district')).toBe(true);
    }
    expect(w.tenant.findMany).not.toHaveBeenCalled();
  });

  it('the export holds the same rows, names the school in a last column, and its log entry says so', async () => {
    const w = setup();
    let body = '';
    const res: any = { setHeader: () => undefined, send: (b: string) => { body = b; } };
    await w.controller.exportCsv(dana, res, undefined, undefined, undefined, undefined, undefined, 'activity', undefined, '1');
    const [header, ...file] = body.split('\n');
    expect(header).toBe('timestamp,actorEmail,actorRole,action,targetType,targetId,details,apiKeyId,location');
    expect(file).toHaveLength(EVERYTHING.length);
    expect(file[0]).toMatch(/USER_CAN_TRIGGER_PANIC_CHANGED.*,Cedar Elementary$/);
    expect(file[file.length - 1]).toMatch(/,PLAYLIST_CREATED,.*,$/);
    expect(JSON.parse(w.auditLog.create.mock.calls[0][0].data.details).filters).toEqual({ locationAlerts: true });
  });
});
