/**
 * GET /license/current — the price a customer reads on their own billing page. A customer billed
 * by invoice reads the price stored on their licence; a card customer reads the price of their tier.
 */
import { getLicenseTier } from '@cms/api-types';
import { LicenseController } from './license.controller';
import { LicenseService } from './license.service';
import { FakeDb } from '../customers/customer-console.fakedb-spec';

const ANNUAL = getLicenseTier('ANNUAL')!;

async function priceOf(license: Record<string, unknown>, tenantId = 'root') {
  const db = new FakeDb();
  db.addTenant({ id: 'root', name: 'Root' });
  db.addTenant({ id: 'east', name: 'East', parentId: 'root' });
  db.addLicense({ tenantId: 'root', tier: 'ANNUAL', ...license });
  const controller = new LicenseController(new LicenseService({ client: db.client } as any));
  const res: any = await controller.current({ user: { tenantId } });
  return res.monthlyPriceCents;
}

describe('GET /license/current price', () => {
  it.each(['INVOICE', 'PURCHASE_ORDER'])('%s: the price stored on the licence', async (billingMode) => {
    expect(await priceOf({ billingMode, monthlyPriceCents: 2400 })).toBe(2400);
  });

  it('INVOICE with AI: still the price stored on the licence', async () => {
    expect(await priceOf({ billingMode: 'INVOICE', monthlyPriceCents: 2400, aiIncluded: true })).toBe(2400);
  });

  it.each(['INVOICE', 'PURCHASE_ORDER'])('%s without a price: no price, never the tier price', async (billingMode) => {
    expect(await priceOf({ billingMode, monthlyPriceCents: null })).toBeNull();
    expect(await priceOf({ billingMode, monthlyPriceCents: null, aiIncluded: true })).toBeNull();
  });

  it('INVOICE with a fixed package price: no per-screen price', async () => {
    expect(await priceOf({ billingMode: 'INVOICE', monthlyPriceCents: null, packagePriceCents: 84000 })).toBeNull();
  });

  it('a location without a licence reads the price of the organization that pays', async () => {
    expect(await priceOf({ billingMode: 'INVOICE', monthlyPriceCents: 2400 }, 'east')).toBe(2400);
  });

  it('a hand-priced licence with no card subscription: its own price', async () => {
    expect(await priceOf({ billingMode: 'CARD', monthlyPriceCents: 2400 })).toBe(2400);
  });

  it('CARD subscription: the tier price, unchanged', async () => {
    expect(await priceOf({ billingMode: 'CARD', stripeSubscriptionId: 'sub_1', monthlyPriceCents: 2400 })).toBe(ANNUAL.monthlyPriceCents);
  });

  it('CARD subscription with AI: the tier price with AI, unchanged', async () => {
    expect(await priceOf({ billingMode: 'CARD', stripeSubscriptionId: 'sub_1', monthlyPriceCents: 2400, aiIncluded: true })).toBe(ANNUAL.aiMonthlyPriceCents);
  });
});
