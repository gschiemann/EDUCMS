/**
 * What VenueOS support changes under approved access is listed in the
 * customer's own activity, named, and attributed to VenueOS support. The rows
 * have the shape customer-business.service.ts and tenants.controller.ts write.
 */
import { customerActivityWhere, toActivityItems, type ActivityRow } from './customer-activity-feed';

const prisma = { client: new Proxy({}, { get: () => ({ findMany: async () => [] }) }) };

const row = (action: string, details: unknown, targetType = 'Customer'): ActivityRow =>
  ({
    id: action, tenantId: 'church', userId: 'staff', apiKeyId: null, supportGrantId: null, action, targetType, targetId: 'x1',
    details: JSON.stringify(details), createdAt: new Date('2026-12-25T00:30:14Z'),
    user: { email: 'staff@example.org', role: 'SUPER_ADMIN', firstName: null, lastName: null, tenantId: 'venueos' },
  }) as unknown as ActivityRow;

const ROWS = [
  row('CUSTOMER_LOCATION_CREATED', { name: 'Youth Center', slug: 'youth-center', parentId: 'church' }),
  row('TENANT_ARCHIVED', { name: 'Annex', slug: 'annex', parentTenantId: 'church' }, 'Tenant'),
  row('CUSTOMER_STARTER_EMAIL_REQUESTED', { email: 'ruth@example.org' }),
  row('tenant.content_approval.toggled', { enabled: true }, 'Tenant'),
];

describe('support changes in the customer activity', () => {
  it('the Activity query asks for them, and the Settings shelf holds the location rows', () => {
    const all = customerActivityWhere({ tenantId: 'church' }) as any;
    for (const r of ROWS) expect(all.action.in).toContain(r.action);
    expect(all.tenantId).toBe('church');
    const settings = customerActivityWhere({ tenantId: 'church' }, null, 'settings') as any;
    expect(settings.action.in).toEqual(expect.arrayContaining(['CUSTOMER_LOCATION_CREATED', 'TENANT_ARCHIVED']));
  });

  it('names what was changed and says VenueOS support did it, also when the row carries no grant id', async () => {
    const items = await toActivityItems(prisma as any, ROWS);
    expect(items.map((i) => [i.actor?.kind, i.subject])).toEqual([
      ['support', 'Youth Center'], ['support', 'Annex'], ['support', 'ruth@example.org'], ['support', null],
    ]);
    expect(items[3].facts?.on).toBe(true);
  });
});
