/**
 * PUT /api/v1/users/me — a person changes their own name. The change and its
 * audit row are saved together, or neither is.
 *
 * The in-memory database rolls a failed transaction back, so these check what is
 * left in the tables rather than which method was called.
 */
import { AppRole } from '@cms/database';
import { makeSportsPrismaFake } from '../sports/sports-prisma-fake';
import { UsersController } from './users.controller';

const HOME = 'district-1';

function setup() {
  const { client, tables } = makeSportsPrismaFake({ user: {}, auditLog: {} });
  tables.user.rows.push(
    { id: 'maria', tenantId: HOME, email: 'maria@school.test', role: AppRole.DISTRICT_ADMIN, firstName: 'Maria', lastName: 'Lopez' },
    { id: 'sam', tenantId: HOME, email: 'sam@school.test', role: AppRole.CONTRIBUTOR, firstName: 'Sam', lastName: null },
  );
  const controller = new UsersController(
    { client } as any,
    { markUserTokensInvalid: async () => undefined } as any,
    { revokeAllForUser: async () => undefined } as any,
    { isConfigured: () => false } as any,
  );
  return {
    tables,
    name: (id = 'maria') => {
      const { firstName, lastName } = tables.user.rows.find((u) => u.id === id)!;
      return { firstName, lastName };
    },
    entries: () => tables.auditLog.rows.map((r) => ({ ...r, details: JSON.parse(r.details) })),
    save: (body: Record<string, unknown>, user: Record<string, unknown> = {}) =>
      controller.updateMe({ user: { id: 'maria', userId: 'maria', tenantId: HOME, role: AppRole.DISTRICT_ADMIN, ...user } } as any, body as any),
  };
}

describe('PUT /users/me — a name change is recorded', () => {
  it('saves the name with one entry holding the new and the previous name', async () => {
    const w = setup();
    await expect(w.save({ firstName: ' Mari ', lastName: 'Lopez-Diaz' })).resolves.toMatchObject({ id: 'maria', firstName: 'Mari', lastName: 'Lopez-Diaz' });

    expect(w.name()).toEqual({ firstName: 'Mari', lastName: 'Lopez-Diaz' });
    expect(w.name('sam')).toEqual({ firstName: 'Sam', lastName: null });
    expect(w.entries()).toEqual([expect.objectContaining({
      tenantId: HOME, userId: 'maria', action: 'USER_NAME_CHANGED', targetType: 'User', targetId: 'maria',
      details: { firstName: 'Mari', lastName: 'Lopez-Diaz', previousFirstName: 'Maria', previousLastName: 'Lopez' },
    })]);
  });

  it('clearing one of the two names is a change of that one only', async () => {
    const w = setup();
    await w.save({ lastName: '' });
    expect(w.name()).toEqual({ firstName: 'Maria', lastName: null });
    expect(w.entries()[0].details).toEqual({ lastName: null, previousFirstName: 'Maria', previousLastName: 'Lopez' });
  });

  it('saving the same name again writes no entry', async () => {
    const w = setup();
    await expect(w.save({ firstName: 'Maria', lastName: 'Lopez' })).resolves.toMatchObject({ firstName: 'Maria' });
    expect(w.entries()).toEqual([]);
  });

  it('the entry is kept in the person’s own organisation, wherever they are working', async () => {
    const w = setup();
    await w.save({ firstName: 'Mari' }, { tenantId: 'school-7' });
    expect(w.entries()).toEqual([expect.objectContaining({ tenantId: HOME, userId: 'maria' })]);
  });

  it('when the entry cannot be written, the name stays as it was', async () => {
    const w = setup();
    w.tables.auditLog.create = async () => { throw new Error('audit unavailable'); };
    await expect(w.save({ firstName: 'Mari' })).rejects.toThrow('audit unavailable');
    expect(w.name()).toEqual({ firstName: 'Maria', lastName: 'Lopez' });
  });

  it('refused input changes and records nothing', async () => {
    const w = setup();
    await expect(w.save({ firstName: 'x'.repeat(81) })).rejects.toMatchObject({ status: 400 });
    await expect(w.save({})).rejects.toMatchObject({ status: 400 });
    await expect(w.save({ firstName: 'Mari' }, { id: 'nobody', userId: 'nobody' })).rejects.toMatchObject({ status: 404 });
    expect(w.name()).toEqual({ firstName: 'Maria', lastName: 'Lopez' });
    expect(w.entries()).toEqual([]);
  });
});
