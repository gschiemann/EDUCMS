/**
 * DELETE /api/v1/screens/:id — a screen, its schedules and the audit row that
 * says who removed it go together: when one cannot be written, the screen stays.
 *
 * The in-memory database rolls a failed transaction back, so these check what is
 * left in the tables rather than which method was called.
 */
import { AppRole } from '@cms/database';
import { makeSportsPrismaFake } from '../sports/sports-prisma-fake';
import { ScreensController } from './screens.controller';

const SCHOOL = 'school-1';

function setup() {
  const { client, tables } = makeSportsPrismaFake({ screen: {}, schedule: {}, auditLog: {} });
  tables.screen.rows.push(
    { id: 'lobby', tenantId: SCHOOL, name: 'Lobby TV', faceOfScreenId: null },
    { id: 'lobby-back', tenantId: SCHOOL, name: 'Lobby TV, back', faceOfScreenId: 'lobby' },
    { id: 'gym', tenantId: SCHOOL, name: 'Gym', faceOfScreenId: null },
  );
  tables.schedule.rows.push(
    { id: 'on-lobby', tenantId: SCHOOL, screenId: 'lobby' },
    { id: 'on-lobby-back', tenantId: SCHOOL, screenId: 'lobby-back' },
    { id: 'on-gym', tenantId: SCHOOL, screenId: 'gym' },
  );
  const seats = jest.fn(async () => undefined);
  const controller = new ScreensController(
    { client } as any, {} as any, {} as any, {} as any, { syncSubscriptionQuantity: seats } as any, {} as any,
  );
  const sync = jest.fn();
  (controller as any).notifySync = sync;
  return {
    tables, seats, sync,
    ids: (table: string) => tables[table].rows.map((r) => r.id),
    remove: (id: string, tenantId = SCHOOL) =>
      controller.remove({ user: { id: 'maria', userId: 'maria', tenantId, role: AppRole.SCHOOL_ADMIN } }, id),
  };
}

describe('DELETE /screens/:id — the removal is recorded', () => {
  it('removes the screen and its schedules with one entry naming it', async () => {
    const w = setup();
    await expect(w.remove('lobby')).resolves.toEqual({ deleted: true });

    expect(w.ids('screen')).not.toContain('lobby');
    expect(w.ids('schedule')).toEqual(['on-gym']);
    expect(w.tables.auditLog.rows).toEqual([expect.objectContaining({
      tenantId: SCHOOL, userId: 'maria', action: 'SCREEN_DELETED', targetType: 'Screen', targetId: 'lobby',
    })]);
    expect(JSON.parse(w.tables.auditLog.rows[0].details)).toEqual({ name: 'Lobby TV', faces: 1 });
    expect(w.sync).toHaveBeenCalledWith(SCHOOL);
    expect(w.seats).toHaveBeenCalledWith(SCHOOL);
  });

  it('when the entry cannot be written, the screen and its schedules stay, and nothing else is told', async () => {
    const w = setup();
    w.tables.auditLog.create = async () => { throw new Error('audit unavailable'); };
    await expect(w.remove('lobby')).rejects.toThrow('audit unavailable');

    expect(w.ids('screen')).toEqual(['lobby', 'lobby-back', 'gym']);
    expect(w.ids('schedule').sort()).toEqual(['on-gym', 'on-lobby', 'on-lobby-back']);
    expect(w.sync).not.toHaveBeenCalled();
    expect(w.seats).not.toHaveBeenCalled();
  });

  it('when the screen cannot be removed, no entry says that it was', async () => {
    const w = setup();
    w.tables.screen.delete = async () => { throw new Error('database unavailable'); };
    await expect(w.remove('lobby')).rejects.toThrow('database unavailable');
    expect(w.tables.auditLog.rows).toEqual([]);
    expect(w.ids('schedule').sort()).toEqual(['on-gym', 'on-lobby', 'on-lobby-back']);
  });

  it('another organisation’s screen is not found, and nothing is written', async () => {
    const w = setup();
    await expect(w.remove('lobby', 'school-2')).rejects.toMatchObject({ status: 404 });
    expect(w.ids('screen')).toContain('lobby');
    expect(w.tables.auditLog.rows).toEqual([]);
  });
});
