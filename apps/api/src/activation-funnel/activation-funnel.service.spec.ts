import { ActivationFunnelService } from './activation-funnel.service';

/** The owner's home page said "42 customers have not put anything on a screen yet" for one of five (2026-12-26). */
it('names the customers with nothing on a screen; pictures and video count, a self-made board is not asked for', async () => {
  const day = new Date('2026-12-01T00:00:00Z');
  const tenant = (id: string, parentId: string | null = null) => ({ id, name: `Name of ${id}`, slug: id, vertical: 'K12', parentId, createdAt: day, archivedAt: null });
  const tenants = [tenant('district'), tenant('school', 'district'), tenant('cafe'), tenant('new')];
  const client = {
    tenant: { findMany: jest.fn(async ({ select }: any) => tenants.map((t: any) => Object.fromEntries(Object.keys(select).map((k) => [k, t[k]])))) },
    template: { groupBy: jest.fn(async () => []) },
    screen: { groupBy: jest.fn(async () => ['school', 'cafe'].map((tenantId) => ({ tenantId, _min: { pairedAt: day }, _max: { lastRenderedAt: day } }))) },
    auditLog: { groupBy: jest.fn(async () => [{ tenantId: 'district', _min: { createdAt: day } }]) },
    schedule: { groupBy: jest.fn(async () => [{ tenantId: 'cafe', _min: { startTime: day } }]) },
  };
  const res = await new ActivationFunnelService({ client } as any).getFunnel();
  expect(res.customersNotStarted).toEqual([{ id: 'new', name: 'Name of new' }]);
});
