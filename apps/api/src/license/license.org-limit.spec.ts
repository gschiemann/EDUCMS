/**
 * The screen limit belongs to the ORGANIZATION, not to each location.
 *
 * A defect found in review: a location with no License of its own was
 * measured against the internal no-license ceiling and only its own screens,
 * so a 3-screen trial could add locations and pair far past 3. The limit is
 * the License that governs the location (its own, else the nearest one above
 * it), and the count is every paired screen that License meters: its holder
 * and all locations below it, down to a location holding its own License.
 */
import { LicenseService } from './license.service';
import { FakeDb } from '../customers/customer-console.fakedb-spec';

const KEYS = { STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_PRICE_MONTHLY: 'price_m', STRIPE_PRICE_ANNUAL: 'price_a' };
const DAY = 86_400_000;

beforeEach(() => Object.assign(process.env, KEYS));
afterEach(() => {
  for (const k of Object.keys(KEYS)) delete process.env[k];
});

function org() {
  const db = new FakeDb();
  db.addTenant({ id: 'root', name: 'Root' });
  db.addTenant({ id: 'east', name: 'East', parentId: 'root' });
  db.addTenant({ id: 'west', name: 'West', parentId: 'root' });
  db.addTenant({ id: 'west-gym', name: 'West Gym', parentId: 'west' });
  const svc = new LicenseService({ client: db.client } as any);
  return { db, svc };
}
const trial = { tenantId: 'root', tier: 'FREE_TRIAL', billingMode: 'CARD', seatLimit: 3, trialEndsAt: new Date(Date.now() + 10 * DAY) };
const paid = { tenantId: 'root', tier: 'MONTHLY', billingMode: 'CARD', seatLimit: 6, stripeSubscriptionId: 'sub_1' };
const exhausted = (extra: Record<string, unknown> = {}) => ({
  status: 402,
  response: expect.objectContaining({ code: 'LICENSE_EXHAUSTED', ...extra }),
});

describe('an ended plan', () => {
  it('is refused with 402, a code and the end date as a string (only primitives reach the client)', async () => {
    const { db, svc } = org();
    db.addLicense({ tenantId: 'root', tier: 'ANNUAL', billingMode: 'INVOICE', seatLimit: 5, expiresAt: new Date('2026-01-31T00:00:00.000Z') });
    await expect(svc.assertSeatAvailable('east', db.client)).rejects.toMatchObject({
      status: 402,
      response: { code: 'LICENSE_EXPIRED', expiresAt: '2026-01-31T00:00:00.000Z' },
    });
  });
});

describe('screen limit is organization-wide', () => {
  it('a trial cannot pair past its 3 screens by adding a location', async () => {
    const { db, svc } = org();
    db.addLicense(trial);
    db.addScreens('root', 3);
    await expect(svc.assertSeatAvailable('east', db.client)).rejects.toMatchObject(
      exhausted({ seatLimit: 3, seatsUsed: 3, canUpgrade: true }),
    );
  });

  it('a trial whose 3 screens sit in locations is full everywhere, at any depth', async () => {
    const { db, svc } = org();
    db.addLicense(trial);
    db.addScreens('east', 1);
    db.addScreens('west-gym', 2);
    for (const id of ['root', 'east', 'west', 'west-gym']) {
      await expect(svc.assertSeatAvailable(id, db.client)).rejects.toMatchObject(exhausted({ seatLimit: 3, seatsUsed: 3 }));
    }
  });

  it('a trial with room left still pairs in a location', async () => {
    const { db, svc } = org();
    db.addLicense(trial);
    db.addScreens('root', 1);
    db.addScreens('east', 1);
    await expect(svc.assertSeatAvailable('west-gym', db.client)).resolves.toBeUndefined();
  });

  it('a paid organization spreads its N screens across locations, and stops at N', async () => {
    const { db, svc } = org();
    db.addLicense(paid);
    db.addScreens('root', 1);
    db.addScreens('east', 2);
    db.addScreens('west-gym', 2);
    // 5 of 6 used: the sixth pairs wherever it is needed.
    await expect(svc.assertSeatAvailable('west', db.client)).resolves.toBeUndefined();
    db.addScreens('west', 1);
    for (const id of ['root', 'east', 'west', 'west-gym']) {
      await expect(svc.assertSeatAvailable(id, db.client)).rejects.toMatchObject(
        exhausted({ seatLimit: 6, seatsUsed: 6, canAddSeat: true }),
      );
    }
  });

  it('unpaired (pending) screens in a location do not use the organization limit', async () => {
    const { db, svc } = org();
    db.addLicense(trial);
    db.addScreens('root', 2);
    db.addScreens('east', 5, false);
    await expect(svc.assertSeatAvailable('east', db.client)).resolves.toBeUndefined();
  });

  it('a location with its own License is metered on that License, apart from the organization above it', async () => {
    const { db, svc } = org();
    db.addLicense(trial);
    db.addLicense({ tenantId: 'west', tier: 'MONTHLY', billingMode: 'CARD', seatLimit: 2, stripeSubscriptionId: 'sub_w' });
    db.addScreens('west', 1);
    db.addScreens('west-gym', 1);
    // West's two screens fill West's own plan and are not charged to the root's trial.
    await expect(svc.assertSeatAvailable('west-gym', db.client)).rejects.toMatchObject(exhausted({ seatLimit: 2, seatsUsed: 2 }));
    db.addScreens('east', 2);
    await expect(svc.assertSeatAvailable('root', db.client)).resolves.toBeUndefined();
    db.addScreens('root', 1);
    await expect(svc.assertSeatAvailable('east', db.client)).rejects.toMatchObject(exhausted({ seatLimit: 3, seatsUsed: 3 }));
  });

  it('an organization with no License shares one no-license ceiling across its locations', async () => {
    const { db, svc } = org();
    const ceiling = LicenseService.PILOT_SEAT_LIMIT;
    db.addScreens('east', ceiling - 1);
    await expect(svc.assertSeatAvailable('west', db.client)).resolves.toBeUndefined();
    db.addScreens('west', 1);
    await expect(svc.assertSeatAvailable('west-gym', db.client)).rejects.toMatchObject(
      exhausted({ seatLimit: ceiling, seatsUsed: ceiling }),
    );
  });
});
