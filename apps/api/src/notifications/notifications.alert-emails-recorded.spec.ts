/**
 * PUT /api/v1/notifications/alert-emails — turning one's own alert emails on or
 * off (or changing their language) is recorded. The change and its audit row are
 * saved together, or neither is.
 *
 * The in-memory database rolls a failed transaction back, so these check what is
 * left in the tables rather than which method was called.
 */
import { AppRole } from '@cms/database';
import { AuditController } from '../audit/audit.controller';
import { makeSportsPrismaFake } from '../sports/sports-prisma-fake';
import { NotificationsController } from './notifications.controller';

const HOME = 'district-1';

function setup() {
  const { client, tables } = makeSportsPrismaFake({ user: {}, auditLog: {} });
  tables.user.rows.push(
    { id: 'maria', tenantId: HOME, role: AppRole.DISTRICT_ADMIN, alertEmailsEnabled: true, alertEmailLocale: null, deletedAt: null },
    { id: 'sam', tenantId: HOME, role: AppRole.SCHOOL_ADMIN, alertEmailsEnabled: true, alertEmailLocale: null, deletedAt: null },
  );
  const controller = new NotificationsController({} as any, { client } as any);
  return {
    tables,
    mail: (id = 'maria') => {
      const { alertEmailsEnabled, alertEmailLocale } = tables.user.rows.find((u) => u.id === id)!;
      return { enabled: alertEmailsEnabled, locale: alertEmailLocale };
    },
    entries: () => tables.auditLog.rows.map((r) => ({ ...r, details: JSON.parse(r.details) })),
    /** What another administrator reads on the Activity page, newest first. */
    activity: async () => (await new AuditController({ client } as any).list(
      { user: { id: 'sam', tenantId: HOME, role: AppRole.SCHOOL_ADMIN } },
    )).items as Array<{ action: string; facts: { on?: boolean | null } }>,
    save: (body: Record<string, unknown>, user: Record<string, unknown> = {}) =>
      controller.setAlertEmails({ user: { id: 'maria', tenantId: HOME, role: AppRole.DISTRICT_ADMIN, ...user } } as any, body),
  };
}

describe('PUT /notifications/alert-emails — the switch is recorded', () => {
  it('turning them off, and on again: one entry each, with what it was before', async () => {
    const w = setup();
    await expect(w.save({ enabled: false })).resolves.toMatchObject({ enabled: false });
    await expect(w.save({ enabled: true })).resolves.toMatchObject({ enabled: true });

    expect(w.mail('sam')).toEqual({ enabled: true, locale: null });
    const own = { tenantId: HOME, userId: 'maria', action: 'USER_ALERT_EMAILS_CHANGED', targetType: 'User', targetId: 'maria' };
    expect(w.entries()).toEqual([
      expect.objectContaining({ ...own, details: { enabled: false, previousEnabled: true } }),
      expect.objectContaining({ ...own, details: { enabled: true, previousEnabled: false } }),
    ]);
  });

  it('a change of language is recorded as that, and says nothing about the switch', async () => {
    const w = setup();
    await w.save({ locale: 'es' });
    expect(w.mail()).toEqual({ enabled: true, locale: 'es' });
    expect(w.entries().map((e) => e.details)).toEqual([{ locale: 'es', previousLocale: null }]);
  });

  it('an administrator reads it in the activity log: on, off, or a change of language', async () => {
    const w = setup();
    await w.save({ enabled: false });
    await w.save({ enabled: true });
    await w.save({ locale: 'zh' });
    const read = await w.activity();
    expect(read.map((i) => i.action)).toEqual(Array(3).fill('USER_ALERT_EMAILS_CHANGED'));
    expect(read.map((i) => i.facts.on)).toEqual([null, true, false]);
  });

  it('saving what is already set writes no entry', async () => {
    const w = setup();
    await expect(w.save({ enabled: true, locale: null })).resolves.toMatchObject({ enabled: true });
    expect(w.entries()).toEqual([]);
  });

  it('the entry is kept in the person’s own organisation, wherever they are working', async () => {
    const w = setup();
    await w.save({ enabled: false }, { tenantId: 'school-7' });
    expect(w.entries()).toEqual([expect.objectContaining({ tenantId: HOME, userId: 'maria' })]);
  });

  it('when the entry cannot be written, the switch stays as it was', async () => {
    const w = setup();
    w.tables.auditLog.create = async () => { throw new Error('audit unavailable'); };
    await expect(w.save({ enabled: false })).rejects.toThrow('audit unavailable');
    expect(w.mail()).toEqual({ enabled: true, locale: null });
  });

  it('refused input changes and records nothing', async () => {
    const w = setup();
    await expect(w.save({ enabled: 'no' })).rejects.toMatchObject({ status: 400 });
    await expect(w.save({ enabled: false }, { id: 'nobody' })).rejects.toMatchObject({ status: 404 });
    expect(w.mail()).toEqual({ enabled: true, locale: null });
    expect(w.entries()).toEqual([]);
  });
});
