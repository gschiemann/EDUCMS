/**
 * A district's Activity page lists the alerts and drills its schools raised
 * themselves, each with the school's name — and nothing else of theirs.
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
  // Never the district's to read here: other work of a school, machine rows,
  // a closed school, two levels down, another customer.
  log('high', 'priya', 'PLAYLIST_CREATED', { name: 'Lunch menu' });
  log('high', 'priya', 'USER_INVITED', { email: 'new@d.test' });
  log('high', null, 'TRIGGER_EMERGENCY', own);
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

const SCHOOLS_OWN = [
  'Cedar Elementary TRIGGER_SCREEN_EMERGENCY',
  '- TRIGGER_EMERGENCY',
  'Maple Valley High CLEAR_EMERGENCY',
  'Maple Valley High TRIGGER_EMERGENCY',
  'Maple Valley High CLEAR_EMERGENCY_DRILL',
  'Maple Valley High TRIGGER_EMERGENCY_DRILL',
];

describe('GET /audit — the alerts a district\'s schools raised', () => {
  it('lists each school alert with the school\'s name, a district alert once, and nothing else of a school', async () => {
    const res = await read(setup(), dana);
    expect(lines(res)).toEqual([...SCHOOLS_OWN, '- PLAYLIST_CREATED']);
    expect(res.total).toBe(7);
    expect(res.items[2]).toMatchObject({ actor: { kind: 'person', name: 'Priya' }, category: 'emergency' });
  });

  it('the other filters hold for the schools\' rows too', async () => {
    const w = setup();
    expect(lines(await read(w, dana, { category: 'emergency' }))).toEqual(SCHOOLS_OWN);
    expect(lines(await read(w, dana, { category: 'content' }))).toEqual(['- PLAYLIST_CREATED']);
    expect(lines(await read(w, dana, { actorId: 'priya' }))).toEqual(SCHOOLS_OWN.slice(2));
    expect(lines(await read(w, dana, { action: 'PLAYLIST_CREATED' }))).toEqual(['- PLAYLIST_CREATED']);
    const second = await read(w, dana, { limit: '2', offset: '2' });
    expect(lines(second)).toEqual(SCHOOLS_OWN.slice(2, 4));
    expect(second.total).toBe(7);
  });

  it('a school administrator reads their own school only, whatever the request asks', async () => {
    const w = setup();
    const res = await read(w, as(AppRole.SCHOOL_ADMIN, 'high'));
    expect(res.items.every((i: any) => i.tenantId === 'high' && !i.location)).toBe(true);
    expect(w.tenant.findMany).not.toHaveBeenCalled();
    // An administrator without the district role reads one organisation even at the top.
    expect((await read(w, as(AppRole.SCHOOL_ADMIN, 'district'))).items.every((i: any) => i.tenantId === 'district')).toBe(true);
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
    await w.controller.exportCsv(dana, res, undefined, undefined, undefined, undefined, undefined, 'activity', 'emergency', '1');
    const [header, ...file] = body.split('\n');
    expect(header).toBe('timestamp,actorEmail,actorRole,action,targetType,targetId,details,apiKeyId,location');
    expect(file).toHaveLength(6);
    expect(file[0]).toMatch(/TRIGGER_SCREEN_EMERGENCY.*,Cedar Elementary$/);
    expect(file[1]).toMatch(/,TRIGGER_EMERGENCY,.*,$/);
    expect(JSON.parse(w.auditLog.create.mock.calls[0][0].data.details).filters).toEqual({ category: 'emergency', locationAlerts: true });
  });
});
