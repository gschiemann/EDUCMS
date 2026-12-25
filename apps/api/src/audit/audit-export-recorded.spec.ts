/**
 * GET /api/v1/audit/export — an export of the log is itself an entry in the log:
 * who took a copy, with which filters, how many rows, and whether the row limit
 * cut it. The entry is written before the file is sent.
 *
 * Runs on an in-memory database that evaluates every filter and keeps the rows
 * the route writes, so an export can be read back the way the next person would.
 */
import { AppRole } from '@cms/database';
import { makeSportsPrismaFake } from '../sports/sports-prisma-fake';
import { AUDIT_EXPORT_MAX_ROWS, AuditController } from './audit.controller';

const SCHOOL = 'school-1';
const OTHER = 'school-2';

function setup() {
  const { client, tables } = makeSportsPrismaFake({ auditLog: {} });
  const log = (tenantId: string, action: string, over: Record<string, unknown> = {}) =>
    tables.auditLog.create({ data: { tenantId, userId: 'maria', action, targetType: 'Playlist', targetId: 'p1', details: '{}', ...over } });
  const steps: string[] = [];
  const create = tables.auditLog.create;
  const controller = new AuditController({ client } as any);
  const sent: { body: string | null; headers: Record<string, string> } = { body: null, headers: {} };
  const res: any = {
    setHeader: (k: string, v: string) => { sent.headers[k] = v; },
    send: (body: string) => { steps.push('file sent'); sent.body = body; },
  };
  return {
    log, res, sent, steps, controller,
    /** From here on, note when the route writes to the log. */
    watch: () => { tables.auditLog.create = async (args: any) => { const row = await create(args); steps.push('entry written'); return row; }; },
    refuseWrites: () => { tables.auditLog.create = async () => { throw new Error('audit unavailable'); }; },
    entries: () => tables.auditLog.rows
      .filter((r) => r.action === 'AUDIT_LOG_EXPORTED')
      .map(({ tenantId, userId, targetType, targetId, details }) => ({ tenantId, userId, targetType, targetId, details: JSON.parse(details) })),
  };
}

const person = (role: AppRole, id = 'maria') => ({ user: { id, userId: id, tenantId: SCHOOL, role } });
const admin = person(AppRole.SCHOOL_ADMIN);

describe('an export of the audit log is recorded', () => {
  it('one entry: who, which log, how many rows, and that nothing was cut', async () => {
    const w = setup();
    await w.log(SCHOOL, 'PLAYLIST_CREATED');
    await w.log(SCHOOL, 'PLAYLIST_UPDATED');
    await w.log(SCHOOL, 'OTA_PUSH_HELD'); // a system event: not in the customer's log
    await w.log(OTHER, 'PLAYLIST_CREATED');
    await w.controller.exportCsv(admin, w.res);

    expect(w.sent.body!.split('\n')).toHaveLength(3); // the header and this school's two rows
    expect(w.entries()).toEqual([{
      tenantId: SCHOOL, userId: 'maria', targetType: 'AuditLog', targetId: null,
      details: { view: 'activity', filters: {}, rows: 2, truncated: false },
    }]);
  });

  it('the filters that shaped the file are in the entry', async () => {
    const w = setup();
    await w.log(SCHOOL, 'PLAYLIST_CREATED');
    await w.controller.exportCsv(
      admin, w.res, '2026-01-01T00:00:00.000Z', '2099-01-01T00:00:00.000Z', 'maria', 'PLAYLIST_CREATED', undefined, undefined, 'content',
    );
    expect(w.entries()[0].details).toEqual({
      view: 'activity',
      filters: {
        from: '2026-01-01T00:00:00.000Z', to: '2099-01-01T00:00:00.000Z',
        actorId: 'maria', action: 'PLAYLIST_CREATED', category: 'content',
      },
      rows: 1, truncated: false,
    });
  });

  it('the raw log is recorded as such', async () => {
    const w = setup();
    await w.log(SCHOOL, 'OTA_PUSH_HELD');
    await w.controller.exportCsv(person(AppRole.SUPER_ADMIN, 'staff'), w.res, undefined, undefined, undefined, undefined, undefined, 'all');
    expect(w.entries()).toEqual([expect.objectContaining({ userId: 'staff', details: { view: 'all', filters: {}, rows: 1, truncated: false } })]);
  });

  it('a file the row limit cut says so, with the rows it holds', async () => {
    const w = setup();
    for (let i = 0; i <= AUDIT_EXPORT_MAX_ROWS; i += 1) await w.log(SCHOOL, 'PLAYLIST_UPDATED');
    await w.controller.exportCsv(admin, w.res);
    expect(w.sent.headers['X-Export-Truncated']).toBe('1');
    expect(w.entries()[0].details).toMatchObject({ rows: AUDIT_EXPORT_MAX_ROWS, truncated: true });
  });

  it('an export that matched nothing is an export too', async () => {
    const w = setup();
    await w.log(SCHOOL, 'OTA_PUSH_HELD');
    await w.controller.exportCsv(admin, w.res, undefined, undefined, undefined, 'OTA_PUSH_HELD');
    expect(w.sent.body!.split('\n')).toHaveLength(1);
    expect(w.entries()[0].details).toMatchObject({ filters: { action: 'OTA_PUSH_HELD' }, rows: 0, truncated: false });
  });

  it('is written before the file is sent', async () => {
    const w = setup();
    await w.log(SCHOOL, 'PLAYLIST_CREATED');
    w.watch();
    await w.controller.exportCsv(admin, w.res);
    expect(w.steps).toEqual(['entry written', 'file sent']);
  });

  it('no entry, no file', async () => {
    const w = setup();
    await w.log(SCHOOL, 'PLAYLIST_CREATED');
    w.refuseWrites();
    await expect(w.controller.exportCsv(admin, w.res)).rejects.toThrow('audit unavailable');
    expect(w.sent).toEqual({ body: null, headers: {} });
  });

  it('the next administrator sees it: the export shows in the log and in the next export', async () => {
    const w = setup();
    await w.log(SCHOOL, 'PLAYLIST_CREATED');
    await w.controller.exportCsv(admin, w.res);
    expect(w.sent.body).not.toContain('AUDIT_LOG_EXPORTED'); // not part of the copy it describes

    await w.controller.exportCsv(person(AppRole.DISTRICT_ADMIN, 'sam'), w.res);
    expect(w.sent.body!.split('\n')[1]).toContain('AUDIT_LOG_EXPORTED');
  });

  it('a filter is kept short, and one that is not text is left out', async () => {
    const w = setup();
    await w.controller.exportCsv(admin, w.res, undefined, 'not a date', 'x'.repeat(5000), undefined, undefined, undefined, { a: '1' } as any);
    const { filters } = w.entries()[0].details;
    expect(Object.keys(filters)).toEqual(['actorId']);
    expect(filters.actorId.length).toBeLessThanOrEqual(120);
  });
});
