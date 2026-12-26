import { SuperLicenseController } from './super-license.controller';

/** The numbers behind "Does anything need me?" (2026-12-26). */
describe('GET /super/tenants, screens per organization', () => {
  const entry = (tenantId: string) => ({ id: tenantId, name: 's', tenantId, location: null, groupName: null, lastSeenAt: null, reason: null });
  function build(attention?: { forScope: jest.Mock }) {
    const org = (id: string, paired: number) => ({ id, name: id, slug: id, vertical: 'K12', parentId: null, createdAt: new Date(), emergencyStatus: 'INACTIVE', archivedAt: null, canaryFleetPercent: 100, license: null, _count: { screens: paired } });
    const notifications = jest.fn(async (_query: any) => [{ tenantId: 'a', _count: { _all: 1 } }]);
    const client = {
      tenant: { findMany: jest.fn(async () => [org('a', 9), org('b', 2)]) },
      screen: { groupBy: jest.fn(async () => [{ tenantId: 'a', _count: { _all: 4 } }, { tenantId: 'b', _count: { _all: 2 } }]) },
      notification: { groupBy: notifications },
    };
    return { ctrl: new SuperLicenseController({ client } as any, {} as any, {} as any, attention as any), notifications };
  }

  it('tells an outage from a screen that is off on purpose or inactive, for the organizations shown and no others', async () => {
    const forScope = jest.fn().mockResolvedValue({ generatedAt: '', down: [entry('a'), entry('a')], resting: [entry('a')], dormant: [entry('a'), entry('a')] });
    const rows = await build({ forScope }).ctrl.listTenants();
    expect(rows.map((r: any) => [r.id, r.screensDown, r.screensQuiet])).toEqual([['a', 2, 3], ['b', 0, 0]]);
    expect(forScope).toHaveBeenCalledWith({ tenantId: { in: ['a', 'b'] }, pairedAt: { not: null } });
  });

  it.each([['the read fails', { forScope: jest.fn().mockRejectedValue(new Error('down')) }], ['there is no such service', undefined]])('says nothing rather than zero when %s', async (_why, attention) => {
    const [row] = await build(attention).ctrl.listTenants() as any[];
    expect(row).not.toHaveProperty('screensDown');
    expect(row).not.toHaveProperty('screensQuiet');
    expect(row.screensOnline).toBe(4);
  });

  it('counts a site that dropped once: the copy its parent organization gets is left out', async () => {
    const { ctrl, notifications } = build();
    await ctrl.listTenants();
    expect(notifications.mock.calls[0][0].where).toMatchObject({ kind: 'INFRA_EVENT', NOT: { dedupeKey: { startsWith: 'infra-event-hq:' } } });
  });
});
