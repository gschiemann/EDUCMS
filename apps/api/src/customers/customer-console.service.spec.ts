import { HttpException } from '@nestjs/common';
import { createHash } from 'crypto';
import { LicenseService } from '../license/license.service';
import { CustomerConsoleService } from './customer-console.service';
import { AuthController } from '../auth/auth.controller';
import { OrgSuspensionGate } from './org-suspension.interceptor';
import { FakeDb } from './customer-console.fakedb-spec';
import { addMonthsUtc, parseListQuery, STARTER_EMAIL_DOMAIN } from './customer-console.policy';

/**
 * CustomerConsoleService against an in-memory database that commits / rolls back like a real
 * one (customer-console.fakedb-spec.ts). These prove OUTCOMES — rows written, audit rows with
 * before/after, isolation between customers — not that a mock was called.
 */

const ORG_A = '11111111-1111-4111-8111-111111111111';
const SCHOOL_A1 = '11111111-1111-4111-8111-1111111111a1';
const ORG_B = '22222222-2222-4222-8222-222222222222';
const ORG_CARD = '33333333-3333-4333-8333-333333333333';
const SUPER = '99999999-9999-4999-8999-999999999999';

function setup() {
  const db = new FakeDb();
  db.addTenant({ id: ORG_A, name: 'Acme Schools', slug: 'acme', vertical: 'K12' });
  db.addTenant({ id: SCHOOL_A1, name: 'Acme North', slug: 'acme-north', parentId: ORG_A });
  db.addTenant({ id: ORG_B, name: 'Bravo Gym', slug: 'bravo', vertical: 'GYM' });
  db.addTenant({ id: ORG_CARD, name: 'Card Cafe', slug: 'card-cafe', vertical: 'QSR' });
  db.addLicense({ tenantId: ORG_A, billingMode: 'INVOICE', seatLimit: 5, poNumber: 'PO-77' });
  db.addLicense({ tenantId: ORG_B, billingMode: 'PURCHASE_ORDER', seatLimit: 2 });
  db.addLicense({ tenantId: ORG_CARD, billingMode: 'CARD', tier: 'MONTHLY', stripeSubscriptionId: 'sub_1' });
  db.addScreens(ORG_A, 2);
  db.addScreens(SCHOOL_A1, 4);
  db.addScreens(SCHOOL_A1, 3, false); // pending pairs never count
  db.addScreens(ORG_B, 1);
  const prisma = { client: db.client } as any;
  const auth = {
    hashPassword: jest.fn(async (p: string) => `hash:${p.length}`),
    login: jest.fn(async (user: any, _rm: any, opts: any) => ({ access_token: 'tok', user: { id: user.id, mustSetupCredentials: !!user.mustSetupCredentials }, opts })),
  };
  const license = new LicenseService(prisma);
  const gate = new OrgSuspensionGate(license);
  jest.spyOn(gate, 'invalidate');
  const sampleData = { seedForNewTenant: jest.fn(async () => undefined) };
  const starterBoard = { seedForNewTenant: jest.fn(async () => undefined) };
  const svc = new CustomerConsoleService(prisma, auth as any, license, gate, sampleData as any, starterBoard as any);
  return { db, svc, auth, gate, sampleData, starterBoard };
}

const code = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    const r = (e as HttpException).getResponse?.() as any;
    return { status: (e as HttpException).getStatus?.(), code: r?.code };
  }
  throw new Error('expected a rejection');
};

describe('CustomerConsoleService.list', () => {
  it('lists top-level organisations only, with screens rolled up from their locations', async () => {
    const { svc } = setup();
    const out = await svc.list(parseListQuery({}));
    expect(out.rows.map((r) => r.name)).toEqual(['Acme Schools', 'Bravo Gym', 'Card Cafe']);
    const acme = out.rows.find((r) => r.id === ORG_A)!;
    expect(acme.seatsUsed).toBe(6); // 2 at the org + 4 paired at the school; 3 pending ignored
    expect(acme.locations).toBe(1);
    expect(acme.seatLimit).toBe(5);
    expect(acme.billingMode).toBe('INVOICE');
  });

  it('filters server-side and paginates', async () => {
    const { svc } = setup();
    expect((await svc.list(parseListQuery({ seats: 'over' }))).rows.map((r) => r.id)).toEqual([ORG_A]);
    expect((await svc.list(parseListQuery({ billingMode: 'CARD' }))).rows.map((r) => r.id)).toEqual([ORG_CARD]);
    expect((await svc.list(parseListQuery({ vertical: 'gym' }))).rows.map((r) => r.id)).toEqual([ORG_B]);
    expect((await svc.list(parseListQuery({ q: 'bra' }))).rows.map((r) => r.id)).toEqual([ORG_B]);
    const page2 = await svc.list(parseListQuery({ pageSize: '2', page: '2' }));
    expect(page2).toMatchObject({ total: 3, pages: 2, page: 2 });
    expect(page2.rows).toHaveLength(1);
  });

  it('marks a customer past due when an ARC invoice is overdue, and reports last activity', async () => {
    const { svc, db } = setup();
    db.addInvoice({ tenantId: ORG_B, number: 'ARC-1', amountCents: 5000, status: 'SENT', dueAt: new Date('2026-01-01') });
    db.addAudit(SCHOOL_A1, new Date('2026-09-01T00:00:00Z'));
    const out = await svc.list(parseListQuery({}), new Date('2026-10-10'));
    const bravo = out.rows.find((r) => r.id === ORG_B)!;
    expect(bravo).toMatchObject({ status: 'past_due', openInvoiceCents: 5000, overdueInvoices: 1 });
    expect(out.rows.find((r) => r.id === ORG_A)!.lastActivityAt).toBe('2026-09-01T00:00:00.000Z');
  });
});

describe('a plan whose end date has passed', () => {
  it('reads "ended" in the list and on the customer page, on its end date, in the passed-date list', async () => {
    const { svc, db } = setup();
    const lic = db.s.licenses.find((l) => l.tenantId === ORG_A)!;
    // The end date decides, whatever later renewal date was typed.
    Object.assign(lic, { expiresAt: new Date('2026-12-24T00:00:00Z'), renewalDate: new Date('2027-06-01T00:00:00Z') });
    const now = new Date('2026-12-25T00:00:00Z');
    const out = await svc.list(parseListQuery({ renewal: 'overdue' }), now);
    expect(out.rows).toEqual([expect.objectContaining({ id: ORG_A, status: 'ended', renewalDate: '2026-12-24T00:00:00.000Z', expiresAt: '2026-12-24T00:00:00.000Z' })]);
    expect((await svc.detail(ORG_A, now)).status).toBe('ended');
  });

  it('a live card subscription between two periods is nobody’s follow-up', async () => {
    const { svc, db } = setup();
    Object.assign(db.s.licenses.find((l) => l.tenantId === ORG_CARD)!, { currentPeriodEnd: new Date('2026-12-24T00:00:00Z') });
    expect((await svc.list(parseListQuery({ renewal: 'overdue' }), new Date('2026-12-25T00:00:00Z'))).total).toBe(0);
  });
});

describe('CustomerConsoleService.detail', () => {
  it('refuses a location id — a school is not a customer', async () => {
    const { svc } = setup();
    expect(await code(svc.detail(SCHOOL_A1))).toEqual({ status: 400, code: 'CUSTOMER_NOT_TOP_LEVEL' });
  });

  it('returns only THIS customer’s invoices (tenant isolation)', async () => {
    const { svc, db } = setup();
    db.addInvoice({ tenantId: ORG_A, number: 'ARC-A' });
    db.addInvoice({ tenantId: ORG_B, number: 'ARC-B' });
    const d = await svc.detail(ORG_A);
    expect(d.invoices.map((i) => i.number)).toEqual(['ARC-A']);
    expect(d.seatsUsed).toBe(6);
    expect(d.locations).toEqual([expect.objectContaining({ id: SCHOOL_A1, seatsUsed: 4 })]);
  });

  it('404s an unknown customer', async () => {
    const { svc } = setup();
    expect(await code(svc.detail('00000000-0000-4000-8000-000000000000'))).toEqual({ status: 404, code: 'CUSTOMER_NOT_FOUND' });
  });
});

describe('CustomerConsoleService.updateLicense', () => {
  it('writes the license and ONE audit row with before / after / changed', async () => {
    const { svc, db } = setup();
    await svc.updateLicense(ORG_A, { seatLimit: 25, monthlyPriceCents: 1800, renewalDate: '2027-07-01', poNumber: 'PO-99' }, SUPER);
    const lic = db.s.licenses.find((l) => l.tenantId === ORG_A)!;
    expect(lic).toMatchObject({ seatLimit: 25, monthlyPriceCents: 1800, poNumber: 'PO-99' });
    const rows = db.s.audit.filter((a) => a.action === 'CUSTOMER_LICENSE_UPDATED');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ tenantId: ORG_A, userId: SUPER, targetType: 'License' });
    const d = JSON.parse(rows[0].details);
    expect(d.before).toMatchObject({ seatLimit: 5, poNumber: 'PO-77' });
    expect(d.after).toMatchObject({ seatLimit: 25, poNumber: 'PO-99', renewalDate: '2027-07-01T00:00:00.000Z' });
    expect(d.changed).toEqual(['monthlyPriceCents', 'poNumber', 'renewalDate', 'seatLimit']);
  });

  it('creates a first license for a customer that has none', async () => {
    const { svc, db } = setup();
    db.addTenant({ id: '44444444-4444-4444-8444-444444444444', name: 'New Org' });
    await svc.updateLicense('44444444-4444-4444-8444-444444444444', { seatLimit: 3 }, SUPER);
    expect(db.s.licenses.find((l) => l.tenantId === '44444444-4444-4444-8444-444444444444')).toMatchObject({ seatLimit: 3, billingMode: 'INVOICE' });
    const d = JSON.parse(db.s.audit.at(-1)!.details);
    expect(d.before).toBeNull();
  });

  it('refuses to move a live card subscription off CARD, and changes nothing', async () => {
    const { svc, db } = setup();
    expect(await code(svc.updateLicense(ORG_CARD, { billingMode: 'INVOICE' }, SUPER))).toEqual({ status: 409, code: 'CUSTOMER_CARD_SUBSCRIPTION_ACTIVE' });
    expect(await code(svc.updateLicense(ORG_CARD, { monthlyPriceCents: 100 }, SUPER))).toEqual({ status: 409, code: 'CUSTOMER_STRIPE_MANAGED' });
    expect(db.s.licenses.find((l) => l.tenantId === ORG_CARD)!.billingMode).toBe('CARD');
    expect(db.s.audit).toHaveLength(0);
  });

  it('refuses SUSPENDED through the generic edit (it has its own audited endpoint)', async () => {
    const { svc } = setup();
    expect(await code(svc.updateLicense(ORG_A, { status: 'SUSPENDED' }, SUPER))).toEqual({ status: 400, code: 'CUSTOMER_STATUS_INVALID' });
  });
});

describe('CustomerConsoleService suspend / reactivate', () => {
  it('suspends with a reason, audits before/after, and clears the gate cache', async () => {
    const { svc, db, gate } = setup();
    await svc.setSuspended(ORG_A, true, 'Unpaid since July', SUPER);
    expect(db.s.licenses.find((l) => l.tenantId === ORG_A)).toMatchObject({ status: 'SUSPENDED', suspendReason: 'Unpaid since July' });
    const row = db.s.audit.find((a) => a.action === 'CUSTOMER_SUSPENDED')!;
    const d = JSON.parse(row.details);
    expect(d.before.status).toBe('ACTIVE');
    expect(d.after.status).toBe('SUSPENDED');
    expect(gate.invalidate).toHaveBeenCalled();

    // The whole organisation is suspended — the school under it too.
    expect(await gate.isSuspended(SCHOOL_A1)).toBe(true);
    expect(await gate.isSuspended(ORG_B)).toBe(false);

    await svc.setSuspended(ORG_A, false, null, SUPER);
    expect(db.s.licenses.find((l) => l.tenantId === ORG_A)).toMatchObject({ status: 'ACTIVE', suspendedAt: null, suspendReason: null });
    expect(db.s.audit.map((a) => a.action)).toEqual(['CUSTOMER_SUSPENDED', 'CUSTOMER_REACTIVATED']);
  });

  it('refuses double-suspend, reactivating an active customer, and suspending with no license', async () => {
    const { svc, db } = setup();
    expect(await code(svc.setSuspended(ORG_A, false, null, SUPER))).toEqual({ status: 409, code: 'CUSTOMER_NOT_SUSPENDED' });
    await svc.setSuspended(ORG_A, true, null, SUPER);
    expect(await code(svc.setSuspended(ORG_A, true, null, SUPER))).toEqual({ status: 409, code: 'CUSTOMER_ALREADY_SUSPENDED' });
    db.addTenant({ id: '55555555-5555-4555-8555-555555555555', name: 'No License' });
    expect(await code(svc.setSuspended('55555555-5555-4555-8555-555555555555', true, null, SUPER))).toEqual({ status: 409, code: 'CUSTOMER_NO_LICENSE' });
  });

  it('a suspended organisation pairs no new screens — at a location under it too', async () => {
    const { svc, db } = setup();
    await svc.setSuspended(ORG_A, true, null, SUPER);
    const license = new LicenseService({ client: db.client } as any);
    expect(await code(license.assertSeatAvailable(SCHOOL_A1))).toEqual({ status: 402, code: 'ORG_SUSPENDED' });
    await expect(license.assertSeatAvailable(ORG_B)).resolves.toBeUndefined();
  });
});

describe('CustomerConsoleService invoices', () => {
  it('records an invoice for an invoice-billed customer, defaulting the PO and sent date, with an audit row', async () => {
    const { svc, db } = setup();
    const now = new Date('2026-10-10T12:00:00Z');
    const inv = await svc.createInvoice(ORG_A, { number: 'ARC-1001', amountCents: 50000, dueAt: '2026-11-09' }, SUPER, now);
    expect(inv).toMatchObject({ number: 'ARC-1001', status: 'SENT', poNumber: 'PO-77', sentAt: now.toISOString() });
    const row = db.s.audit.find((a) => a.action === 'CUSTOMER_INVOICE_CREATED')!;
    expect(row).toMatchObject({ tenantId: ORG_A, userId: SUPER });
    expect(JSON.parse(row.details)).toMatchObject({ before: null, after: { number: 'ARC-1001', amountCents: 50000 } });
  });

  it('refuses invoices for a CARD or COMP customer', async () => {
    const { svc } = setup();
    expect(await code(svc.createInvoice(ORG_CARD, { number: 'X-1', amountCents: 1 }, SUPER))).toEqual({ status: 409, code: 'CUSTOMER_NOT_INVOICE_BILLED' });
  });

  it('refuses a duplicate invoice number and rolls back (no audit row survives)', async () => {
    const { svc, db } = setup();
    await svc.createInvoice(ORG_A, { number: 'ARC-1', amountCents: 1 }, SUPER);
    expect(await code(svc.createInvoice(ORG_B, { number: 'ARC-1', amountCents: 1 }, SUPER))).toEqual({ status: 409, code: 'INVOICE_NUMBER_TAKEN' });
    expect(db.s.audit.filter((a) => a.action === 'CUSTOMER_INVOICE_CREATED')).toHaveLength(1);
  });

  it('marks paid (stamping the paid date) with before/after; another customer’s invoice is a 404', async () => {
    const { svc, db } = setup();
    const inv = await svc.createInvoice(ORG_A, { number: 'ARC-2', amountCents: 900 }, SUPER);
    const now = new Date('2026-10-12T00:00:00Z');
    const paid = await svc.updateInvoice(ORG_A, inv.id, { status: 'PAID' }, SUPER, now);
    expect(paid).toMatchObject({ status: 'PAID', paidAt: now.toISOString() });
    const d = JSON.parse(db.s.audit.find((a) => a.action === 'CUSTOMER_INVOICE_UPDATED')!.details);
    expect(d.changed).toEqual(['paidAt', 'status']);
    expect(d.before.status).toBe('SENT');

    // TENANT ISOLATION: ORG_B's URL cannot touch ORG_A's invoice.
    expect(await code(svc.updateInvoice(ORG_B, inv.id, { status: 'VOID' }, SUPER))).toEqual({ status: 404, code: 'INVOICE_NOT_FOUND' });
    expect(db.s.invoices.find((i) => i.id === inv.id)!.status).toBe('PAID');
  });
});

describe('CustomerConsoleService.markPaidYear', () => {
  const now = new Date('2026-12-24T18:00:00Z');
  const lic = (db: FakeDb, id = ORG_A) => db.s.licenses.find((l) => l.tenantId === id)!;

  it('turns the account on for 12 months, settles the invoice, and audits both', async () => {
    const { svc, db, gate } = setup();
    Object.assign(lic(db), { status: 'SUSPENDED', suspendedAt: now, suspendReason: 'Unpaid', tier: 'PILOT' });
    const inv = db.addInvoice({ tenantId: ORG_A, number: 'ARC-9' });
    const r = await svc.markPaidYear(ORG_A, { currentRenewalDate: null, invoiceId: inv.id }, SUPER, now);
    expect(r).toMatchObject({ termStart: '2026-12-24T18:00:00.000Z', termEnd: '2027-12-24T18:00:00.000Z' });
    expect(lic(db)).toMatchObject({ status: 'ACTIVE', suspendedAt: null, suspendReason: null, tier: 'ANNUAL', billingMode: 'INVOICE', seatLimit: 5 });
    expect(lic(db).expiresAt).toEqual(lic(db).renewalDate);
    expect(db.s.invoices[0]).toMatchObject({ status: 'PAID', paidAt: now, periodStart: now });
    expect(db.s.audit.map((a) => a.action)).toEqual(['CUSTOMER_INVOICE_UPDATED', 'CUSTOMER_PAID_YEAR']);
    expect(gate.invalidate).toHaveBeenCalled();
  });

  it('the customer view tells a typed renewal date from a paid term', async () => {
    const { svc, db } = setup();
    Object.assign(lic(db), { renewalDate: new Date('2027-12-25T00:00:00Z'), expiresAt: null });
    expect((await svc.detail(ORG_A)).license).toMatchObject({ contractRenewalDate: '2027-12-25T00:00:00.000Z', expiresAt: null });
    await svc.markPaidYear(ORG_A, { currentRenewalDate: '2027-12-25T00:00:00.000Z' }, SUPER, now);
    expect((await svc.detail(ORG_A)).license).toMatchObject({ contractRenewalDate: '2027-12-24T18:00:00.000Z', expiresAt: '2027-12-24T18:00:00.000Z' });
  });

  it('a renewal date that was only typed is not a paid term: the first payment gives 12 months from today', async () => {
    const { svc, db } = setup();
    for (const typed of ['2027-12-25T00:00:00.000Z', '2026-06-01T00:00:00.000Z']) {
      Object.assign(lic(db), { renewalDate: new Date(typed), expiresAt: null });
      expect(await svc.markPaidYear(ORG_A, { currentRenewalDate: typed, currentExpiresAt: null }, SUPER, now)).toMatchObject({
        termStart: '2026-12-24T18:00:00.000Z', termEnd: '2027-12-24T18:00:00.000Z',
      });
      expect(lic(db).renewalDate).toEqual(lic(db).expiresAt);
    }
  });

  it('a paid term is extended from its end, whatever the renewal date says', async () => {
    const { svc, db } = setup();
    const end = new Date('2027-02-01T00:00:00Z');
    const renewal = new Date('2027-09-01T00:00:00Z');
    Object.assign(lic(db), { renewalDate: renewal, expiresAt: end });
    expect(await svc.markPaidYear(ORG_A, { currentRenewalDate: renewal.toISOString(), currentExpiresAt: end.toISOString() }, SUPER, now)).toMatchObject({
      termStart: '2027-02-01T00:00:00.000Z', termEnd: '2028-02-01T00:00:00.000Z',
    });
  });

  it('refuses when the renewal date or the end date changed under the page', async () => {
    const { svc, db } = setup();
    const end = new Date('2027-02-01T00:00:00Z');
    Object.assign(lic(db), { renewalDate: end, expiresAt: end });
    const changed = { status: 409, code: 'CUSTOMER_TERM_CHANGED' };
    expect(await code(svc.markPaidYear(ORG_A, { currentRenewalDate: '2027-03-01T00:00:00.000Z', currentExpiresAt: end.toISOString() }, SUPER, now))).toEqual(changed);
    expect(await code(svc.markPaidYear(ORG_A, { currentRenewalDate: end.toISOString(), currentExpiresAt: null }, SUPER, now))).toEqual(changed);
    expect(lic(db).expiresAt).toEqual(end);
    expect(db.s.audit).toHaveLength(0);
  });

  it('renewing early adds the year to the end; renewing after it lapsed starts today', async () => {
    const { svc, db } = setup();
    const end = new Date('2027-02-01T00:00:00Z');
    Object.assign(lic(db), { renewalDate: end, expiresAt: end });
    expect((await svc.markPaidYear(ORG_A, { currentRenewalDate: end.toISOString() }, SUPER, now)).termEnd).toBe('2028-02-01T00:00:00.000Z');
    const lapsed = new Date('2026-06-01T00:00:00Z');
    Object.assign(lic(db, ORG_B), { renewalDate: lapsed, expiresAt: lapsed });
    expect((await svc.markPaidYear(ORG_B, { currentRenewalDate: lapsed.toISOString() }, SUPER, now)).termEnd).toBe('2027-12-24T18:00:00.000Z');
    expect(lic(db, ORG_B).billingMode).toBe('PURCHASE_ORDER');
  });

  it('a second click with the same date is refused, so one payment never buys two years', async () => {
    const { svc, db } = setup();
    await svc.markPaidYear(ORG_A, { currentRenewalDate: null }, SUPER, now);
    expect(await code(svc.markPaidYear(ORG_A, { currentRenewalDate: null }, SUPER, now))).toEqual({ status: 409, code: 'CUSTOMER_TERM_CHANGED' });
    expect(lic(db).renewalDate.toISOString()).toBe('2027-12-24T18:00:00.000Z');
  });

  it('refuses card, complimentary and unlicensed customers', async () => {
    const { svc, db } = setup();
    expect(await code(svc.markPaidYear(ORG_CARD, { currentRenewalDate: null }, SUPER))).toEqual({ status: 409, code: 'CUSTOMER_CARD_SUBSCRIPTION_ACTIVE' });
    lic(db).billingMode = 'COMP';
    expect(await code(svc.markPaidYear(ORG_A, { currentRenewalDate: null }, SUPER))).toEqual({ status: 409, code: 'CUSTOMER_COMPLIMENTARY' });
    db.s.licenses = db.s.licenses.filter((l) => l.tenantId !== ORG_B);
    expect(await code(svc.markPaidYear(ORG_B, { currentRenewalDate: null }, SUPER))).toEqual({ status: 409, code: 'CUSTOMER_NO_LICENSE' });
    expect(await code(svc.markPaidYear(ORG_A, {}, SUPER))).toEqual({ status: 400, code: 'CUSTOMER_TERM_REQUIRED' });
  });

  it('another customer’s invoice, or one already paid, rolls the whole thing back', async () => {
    const { svc, db } = setup();
    const other = db.addInvoice({ tenantId: ORG_B, number: 'B-1' });
    const paid = db.addInvoice({ tenantId: ORG_A, number: 'A-1', status: 'PAID' });
    expect(await code(svc.markPaidYear(ORG_A, { currentRenewalDate: null, invoiceId: other.id }, SUPER))).toEqual({ status: 404, code: 'INVOICE_NOT_FOUND' });
    expect(await code(svc.markPaidYear(ORG_A, { currentRenewalDate: null, invoiceId: paid.id }, SUPER))).toEqual({ status: 409, code: 'INVOICE_NOT_OPEN' });
    expect(lic(db).renewalDate).toBeNull();
    expect(db.s.audit).toHaveLength(0);
  });

  it('moving the renewal date by hand moves the end of a paid term with it, and only then', async () => {
    const { svc, db } = setup();
    await svc.markPaidYear(ORG_A, { currentRenewalDate: null }, SUPER, now);
    await svc.updateLicense(ORG_A, { renewalDate: '2028-01-31T00:00:00Z' }, SUPER);
    expect(lic(db).expiresAt.toISOString()).toBe('2028-01-31T00:00:00.000Z');
    await svc.updateLicense(ORG_B, { renewalDate: '2028-01-31T00:00:00Z' }, SUPER);
    expect(lic(db, ORG_B).expiresAt).toBeNull();
  });

  it('ends a leap-day term on Feb 28', () => {
    expect(addMonthsUtc(new Date('2028-02-29T12:00:00Z'), 12).toISOString()).toBe('2029-02-28T12:00:00.000Z');
  });
});

describe('CustomerConsoleService.createCustomer + the single-use owner link', () => {
  const body = {
    name: 'Riverside Unified',
    vertical: 'k12',
    seatLimit: 40,
    monthlyPriceCents: 2000,
    plan: 'ANNUAL',
    billingMode: 'PURCHASE_ORDER',
    poNumber: 'PO-2026-14',
    renewalDate: '2027-08-01',
    primaryColor: '#1d4ed8',
    displayName: 'Riverside Signage',
    ownerFirstName: 'Pat',
  };

  it('creates the organisation, license, branding, a starter owner held to setup, and a hashed single-use link', async () => {
    const { svc, db, sampleData, starterBoard } = setup();
    const out = await svc.createCustomer(body, SUPER);
    expect(out.slug).toBe('riverside-unified');
    const tenant = db.s.tenants.find((t) => t.id === out.id)!;
    expect(tenant).toMatchObject({ name: 'Riverside Unified', vertical: 'K12', parentId: null });
    expect(db.s.licenses.find((l) => l.tenantId === out.id)).toMatchObject({
      tier: 'ANNUAL', billingMode: 'PURCHASE_ORDER', seatLimit: 40, monthlyPriceCents: 2000, poNumber: 'PO-2026-14', status: 'ACTIVE',
    });
    expect(db.s.branding.find((b) => b.tenantId === out.id)).toMatchObject({ displayName: 'Riverside Signage' });

    const owner = db.s.users.find((u) => u.tenantId === out.id)!;
    expect(owner).toMatchObject({ role: 'DISTRICT_ADMIN', status: 'INVITED', mustSetupCredentials: true, mfaRequired: true, firstName: 'Pat' });
    expect(owner.email.endsWith(`@${STARTER_EMAIL_DOMAIN}`)).toBe(true);

    const token = out.starterLink.url.split('/claim-account/')[1];
    expect(token.length).toBeGreaterThanOrEqual(40);
    const invite = db.s.invites.find((i) => i.userId === owner.id)!;
    expect(invite.tokenHash).toBe(createHash('sha256').update(token).digest('hex'));
    // The token itself is stored nowhere and logged nowhere.
    expect(JSON.stringify(db.s)).not.toContain(token);

    const audit = db.s.audit.find((a) => a.action === 'CUSTOMER_CREATED')!;
    expect(audit).toMatchObject({ tenantId: out.id, userId: SUPER });
    expect(JSON.parse(audit.details).license.after).toMatchObject({ seatLimit: 40, billingMode: 'PURCHASE_ORDER' });
    expect(sampleData.seedForNewTenant).toHaveBeenCalledWith(out.id, owner.id, 'K12');
    expect(starterBoard.seedForNewTenant).toHaveBeenCalledWith(out.id, owner.id, 'K12', 'Riverside Unified');
  });

  it.each([
    ['Taquería La Paloma', /^taqueria-la-paloma$/],
    ['Señor', /^senor$/],
    ['Café Crème', /^cafe-creme$/],
    ['海港办公室', /^organization-[0-9a-f]{8}$/],
  ])('gives "%s" a readable account URL', async (name, slug) => {
    const { svc } = setup();
    expect((await svc.createCustomer({ ...body, name }, SUPER)).slug).toMatch(slug);
  });

  it('prebrands a new unclaimed customer with only a logo and audits the saved URL', async () => {
    const { svc, db } = setup();
    const logoUrl = 'https://brand.example/logo.png';
    const out = await svc.createCustomer({ name: 'Logo Only', vertical: 'K12', seatLimit: 1, logoUrl }, SUPER);
    expect(db.s.branding.find((b) => b.tenantId === out.id)).toMatchObject({ displayName: 'Logo Only', logoUrl });
    const audit = db.s.audit.find((a) => a.tenantId === out.id && a.action === 'CUSTOMER_CREATED')!;
    expect(JSON.parse(audit.details).branding.logoUrl).toBe(logoUrl);
  });

  it('refuses a taken or reserved account URL', async () => {
    const { svc } = setup();
    expect(await code(svc.createCustomer({ ...body, slug: 'acme' }, SUPER))).toEqual({ status: 409, code: 'CUSTOMER_SLUG_TAKEN' });
    expect(await code(svc.createCustomer({ ...body, slug: 'super' }, SUPER))).toEqual({ status: 409, code: 'CUSTOMER_SLUG_TAKEN' });
  });

  it('opens as often as needed until the account is finished, then never again', async () => {
    const { svc, db, auth } = setup();
    const out = await svc.createCustomer(body, SUPER);
    const token = out.starterLink.url.split('/claim-account/')[1];
    const owner = db.s.users.find((u) => u.tenantId === out.id)!;
    const invite = db.s.invites.find((i) => i.userId === owner.id)!;
    const expiresAt = invite.expiresAt.getTime();
    await expect(svc.claimPreview(token)).resolves.toMatchObject({ organizationName: 'Riverside Unified' });

    const session: any = await svc.claim(token);
    expect(session.access_token).toBe('tok');
    expect(session.user.mustSetupCredentials).toBe(true); // the dashboard renders CredentialSetupGate
    const firstOpened = invite.acceptedAt;
    expect(firstOpened).toBeInstanceOf(Date);
    expect((await svc.detail(out.id)).starterLogin).toMatchObject({ state: 'claimed' });

    // The tab was closed before an email and password were saved: the same link carries on.
    await expect(svc.claimPreview(token)).resolves.toMatchObject({ organizationName: 'Riverside Unified' });
    const again: any = await svc.claim(token);
    expect(again.user).toEqual({ id: owner.id, mustSetupCredentials: true });
    // Every opening is the same plain set-up sign-in: never "keep me signed in".
    expect(auth.login.mock.calls.map((c) => c.slice(1))).toEqual([[false, { skipPolicyGate: true }], [false, { skipPolicyGate: true }]]);
    // One row per opening; "Opened" keeps the first time; the expiry has not moved.
    expect(db.s.audit.filter((a) => a.action === 'CUSTOMER_STARTER_LINK_CLAIMED')).toHaveLength(2);
    expect(invite.acceptedAt).toEqual(firstOpened);
    expect(invite.expiresAt.getTime()).toBe(expiresAt);
    expect((await svc.detail(out.id)).starterLogin).toMatchObject({ state: 'claimed', claimedAt: firstOpened.toISOString() });

    owner.mustSetupCredentials = false;
    owner.email = 'pat@riverside.example';
    expect(await code(svc.claim(token))).toEqual({ status: 400, code: 'CLAIM_LINK_INVALID' });
    expect(await code(svc.claimPreview(token))).toEqual({ status: 410, code: 'CLAIM_LINK_USED' });
    invite.expiresAt = new Date(Date.now() - 1000); // and it still says "used" once it has also run out
    expect(await code(svc.claimPreview(token))).toEqual({ status: 410, code: 'CLAIM_LINK_USED' });
    expect(auth.login).toHaveBeenCalledTimes(2);
  });

  describe('an opened link that must not open again', () => {
    async function opened() {
      const ctx = setup();
      const out = await ctx.svc.createCustomer(body, SUPER);
      const token = out.starterLink.url.split('/claim-account/')[1];
      await ctx.svc.claim(token);
      const owner = ctx.db.s.users.find((u) => u.tenantId === out.id)!;
      const invite = ctx.db.s.invites.find((i) => i.userId === owner.id)!;
      return { ...ctx, out, token, owner, invite };
    }
    const stillOnce = (c: Awaited<ReturnType<typeof opened>>) => {
      expect(c.auth.login).toHaveBeenCalledTimes(1);
      expect(c.db.s.audit.filter((a) => a.action === 'CUSTOMER_STARTER_LINK_CLAIMED')).toHaveLength(1);
    };

    it('expired', async () => {
      const c = await opened();
      c.invite.expiresAt = new Date(Date.now() - 1000);
      expect(await code(c.svc.claimPreview(c.token))).toEqual({ status: 410, code: 'CLAIM_LINK_EXPIRED' });
      expect(await code(c.svc.claim(c.token))).toEqual({ status: 400, code: 'CLAIM_LINK_INVALID' });
      stillOnce(c);
    });

    it('replaced by a newer link', async () => {
      const c = await opened();
      const next = (await c.svc.issueStarterLink(c.out.id, SUPER)).url.split('/claim-account/')[1];
      expect(await code(c.svc.claimPreview(c.token))).toEqual({ status: 410, code: 'CLAIM_LINK_USED' });
      expect(await code(c.svc.claim(c.token))).toEqual({ status: 400, code: 'CLAIM_LINK_INVALID' });
      stillOnce(c);
      await expect(c.svc.claim(next)).resolves.toMatchObject({ access_token: 'tok' });
    });

    it.each([
      ['switched off', { status: 'DISABLED' }],
      ['removed', { deletedAt: new Date() }],
      ['in another organisation', { tenantId: ORG_B }],
      ['under another address', { email: 'someone@else.example' }],
    ])('its account is %s', async (_, over) => {
      const c = await opened();
      Object.assign(c.owner, over);
      expect(await code(c.svc.claimPreview(c.token))).toEqual({ status: 410, code: 'CLAIM_LINK_USED' });
      expect(await code(c.svc.claim(c.token))).toEqual({ status: 400, code: 'CLAIM_LINK_INVALID' });
      stillOnce(c);
    });

    it('a wrong token', async () => {
      const c = await opened();
      expect(await code(c.svc.claimPreview(`${c.token}x`))).toEqual({ status: 404, code: 'CLAIM_LINK_INVALID' });
      expect(await code(c.svc.claim(`${c.token}x`))).toEqual({ status: 400, code: 'CLAIM_LINK_INVALID' });
      stillOnce(c);
    });

    // Another tab changes something between reading the link and opening it.
    it.each([
      ['the account is finished', (c: any) => { c.owner.mustSetupCredentials = false; }],
      ['the account is switched off', (c: any) => { c.owner.status = 'DISABLED'; }],
      ['a newer link replaces it', (c: any) => { c.invite.userId = null; c.invite.expiresAt = new Date(); }],
    ])('%s at the same moment', async (what, change) => {
      const c = await opened();
      const read = (c.svc as any).findClaimable.bind(c.svc);
      jest.spyOn(c.svc as any, 'findClaimable').mockImplementationOnce(async (t: any) => {
        const found = structuredClone(await read(t));
        change(c);
        return found;
      });
      const before = c.owner.status;
      expect(await code(c.svc.claim(c.token))).toEqual({ status: 400, code: 'CLAIM_LINK_INVALID' });
      expect(c.db.s.users.find((u) => u.id === c.owner.id)!.status).toBe(what === 'the account is switched off' ? 'DISABLED' : before);
      stillOnce(c);
    });

    it('hands out no session when the account is finished while the session is being made', async () => {
      const c = await opened();
      c.auth.login.mockImplementationOnce(async () => {
        c.db.s.users.find((u) => u.id === c.owner.id)!.mustSetupCredentials = false;
        return { access_token: 'late' } as any;
      });
      expect(await code(c.svc.claim(c.token))).toEqual({ status: 400, code: 'CLAIM_LINK_INVALID' });
    });
  });

  it('a link is dead once the owner has finished setup, and an ordinary staff invite token is never a claim link', async () => {
    const { svc, db } = setup();
    const out = await svc.createCustomer(body, SUPER);
    const token = out.starterLink.url.split('/claim-account/')[1];
    db.s.users.find((u) => u.tenantId === out.id)!.mustSetupCredentials = false;
    expect(await code(svc.claimPreview(token))).toEqual({ status: 410, code: 'CLAIM_LINK_USED' });
    expect(await code(svc.claim(token))).toEqual({ status: 400, code: 'CLAIM_LINK_INVALID' });

    db.s.invites.push({ id: 'inv-staff', tenantId: ORG_A, email: 'teacher@acme.org', tokenHash: createHash('sha256').update('staff-token').digest('hex'), userId: null, acceptedAt: null, expiresAt: new Date(Date.now() + 1e6), createdAt: new Date() });
    expect(await code(svc.claimPreview('staff-token'))).toEqual({ status: 404, code: 'CLAIM_LINK_INVALID' });
    expect(await code(svc.claim('staff-token'))).toEqual({ status: 400, code: 'CLAIM_LINK_INVALID' });
  });

  it('re-issuing a link kills the previous one', async () => {
    const { svc, db } = setup();
    const out = await svc.createCustomer(body, SUPER);
    const first = out.starterLink.url.split('/claim-account/')[1];
    const again = await svc.issueStarterLink(out.id, SUPER);
    const second = again.url.split('/claim-account/')[1];
    expect(second).not.toBe(first);
    expect(await code(svc.claim(first))).toEqual({ status: 400, code: 'CLAIM_LINK_INVALID' });
    await expect(svc.claim(second)).resolves.toMatchObject({ access_token: 'tok' });
    expect(db.s.users.filter((u) => u.tenantId === out.id)).toHaveLength(1);
    expect(db.s.audit.find((a) => a.action === 'CUSTOMER_STARTER_LINK_ISSUED')).toMatchObject({ tenantId: out.id, userId: SUPER });
  });

  // The first link went to the wrong person, who opened it. The right one gets a new link.
  describe('replacing the owner link', () => {
    const START = Date.parse('2026-12-26T09:00:00.000Z');
    const seconds = () => Math.floor(Date.now() / 1000);
    beforeEach(() => jest.useFakeTimers({ now: START, doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] }));
    afterEach(() => jest.useRealTimers());

    async function openedByTheWrongPerson() {
      const { db, auth, gate } = setup();
      const prisma = { client: db.client } as any;
      const redis = { publisher: null, markUserTokensInvalid: jest.fn(async (..._: any[]) => undefined) };
      const sessions = { revokeAllForUser: jest.fn(async () => undefined) };
      const svc = new CustomerConsoleService(
        prisma, auth as any, new LicenseService(prisma), gate, undefined, undefined, undefined, undefined,
        redis as any, sessions as any,
      );
      const out = await svc.createCustomer(body, SUPER);
      const owner = () => db.s.users.find((u) => u.tenantId === out.id)!;
      const token = (url: string) => url.split('/claim-account/')[1];
      const first = token(out.starterLink.url);
      jest.advanceTimersByTime(60_000); // nobody opens a link in the second it was made
      await svc.claim(first);
      const wrong = { iat: seconds() };
      const signedIn = new AuthController(
        {
          hashPassword: async (p: string) => `new:${p}`, verifyPassword: async () => false,
          requiredEnrollmentEnvelope: async () => null, signSessionToken: () => 'session',
        } as any,
        redis as any, prisma,
      );
      const finish = (session: { iat?: number }, email: string) =>
        signedIn.completeSetup({ email, password: 'my-own-password-1' } as any, {
          headers: {}, ip: '203.0.113.5', user: { id: owner().id, userId: owner().id, tokenIat: session.iat },
        } as any);
      const replace = async (after = 60_000) => {
        jest.advanceTimersByTime(after);
        return token((await svc.issueStarterLink(out.id, SUPER)).url);
      };
      return { db, svc, auth, redis, sessions, out, owner, first, wrong, finish, replace };
    }

    it('ends every session an earlier link opened, and set-up links made for the same account', async () => {
      const c = await openedByTheWrongPerson();
      const link = { id: 'setup-1', tenantId: c.out.id, userId: c.owner().id, usedAt: null, revokedAt: null as Date | null };
      c.db.s.setupLinks.push(link);
      await c.replace();
      expect(c.redis.markUserTokensInvalid).toHaveBeenCalledWith(c.owner().id);
      expect(c.sessions.revokeAllForUser).toHaveBeenCalledWith(c.owner().id, expect.any(String));
      expect(link.revokedAt).toEqual(expect.any(Date));
    });

    it('a session from the old link cannot finish the account, even a request already past the sign-in check', async () => {
      const c = await openedByTheWrongPerson();
      const next = await c.replace();
      const before = structuredClone(c.owner());
      for (const session of [c.wrong, {}]) {
        expect(await code(c.finish(session, 'wrong@person.example'))).toEqual({ status: 401, code: 'SETUP_LINK_REPLACED' });
      }
      expect(c.owner()).toMatchObject({ email: before.email, passwordHash: before.passwordHash, mustSetupCredentials: true });

      jest.advanceTimersByTime(60_000);
      await c.svc.claim(next);
      await expect(c.finish({ iat: seconds() }, 'right@person.example')).resolves.toMatchObject({ success: true });
      expect(c.owner()).toMatchObject({ email: 'right@person.example', mustSetupCredentials: false });
    });

    it('somebody who opens the new link in the very second it is made gets a session that can finish', async () => {
      const c = await openedByTheWrongPerson();
      const next = await c.replace();
      let iat = 0;
      c.auth.login.mockImplementationOnce(async (u: any) => { iat = seconds(); return { access_token: 'tok', user: { id: u.id } }; });
      const opening = c.svc.claim(next);
      await jest.advanceTimersByTimeAsync(1_000);
      await opening;
      jest.advanceTimersByTime(300_000); // the form takes them five minutes
      await expect(c.finish({ iat }, 'right@person.example')).resolves.toMatchObject({ success: true });
    });

    it('a session made in the very second of the replacement belongs to the old link', async () => {
      const c = await openedByTheWrongPerson();
      await c.replace(0);
      expect(await code(c.finish(c.wrong, 'wrong@person.example'))).toEqual({ status: 401, code: 'SETUP_LINK_REPLACED' });
      expect(c.owner().mustSetupCredentials).toBe(true);
    });

    it('the replacement is written while the old session is finishing: the old session loses', async () => {
      const c = await openedByTheWrongPerson();
      jest.advanceTimersByTime(60_000);
      c.db.beforeTransaction = () => {
        const old = c.db.s.invites.find((i) => i.userId === c.owner().id)!;
        c.db.s.invites.push({ ...old, id: 'newer', tokenHash: 'newer', createdAt: new Date() });
        old.userId = null;
      };
      expect(await code(c.finish(c.wrong, 'wrong@person.example'))).toEqual({ status: 401, code: 'SETUP_LINK_REPLACED' });
      expect(c.owner().mustSetupCredentials).toBe(true);
    });

    it('two people finish at the same moment: one owns the account, the other changes nothing', async () => {
      const c = await openedByTheWrongPerson();
      const results = await Promise.allSettled([c.finish(c.wrong, 'one@person.example'), c.finish(c.wrong, 'two@person.example')]);
      expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
      const winner = results[0].status === 'fulfilled' ? 'one' : 'two';
      expect(c.owner().email).toBe(`${winner}@person.example`);
      expect((results.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason.getStatus()).toBe(403);
    });

    it('a link replaced while its session is being made hands out no session', async () => {
      const c = await openedByTheWrongPerson();
      c.auth.login.mockImplementationOnce(async () => {
        await c.replace();
        return { access_token: 'late' } as any;
      });
      expect(await code(c.svc.claim(c.first))).toEqual({ status: 400, code: 'CLAIM_LINK_INVALID' });
    });

    it('still makes the new link when the session store is away', async () => {
      const c = await openedByTheWrongPerson();
      c.redis.markUserTokensInvalid.mockRejectedValueOnce(new Error('redis down'));
      await c.replace();
      expect(await code(c.finish(c.wrong, 'wrong@person.example'))).toMatchObject({ status: 401 });
    });

    it('still hands out the new link when the sessions cannot be ended', async () => {
      const c = await openedByTheWrongPerson();
      c.sessions.revokeAllForUser.mockRejectedValueOnce(new Error('session store away'));
      const next = await c.replace();
      jest.advanceTimersByTime(60_000);
      await expect(c.svc.claim(next)).resolves.toBeDefined();
      expect(await code(c.finish(c.wrong, 'wrong@person.example'))).toMatchObject({ status: 401 });
    });

    it('an owner cannot finish without the record that proves it', async () => {
      const c = await openedByTheWrongPerson();
      const real = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(c.db), 'client')!.get!;
      Object.defineProperty(c.db, 'client', {
        get() {
          const client = real.call(this);
          client.auditLog.create = async () => { throw new Error('audit unavailable'); };
          return client;
        },
      });
      await expect(c.finish(c.wrong, 'one@person.example')).rejects.toThrow('audit unavailable');
      expect(c.owner()).toMatchObject({ mustSetupCredentials: true });
      expect(c.owner().email).not.toBe('one@person.example');
    });
  });

  // V-4 (2026-10-11 launch security re-audit): once a customer owns its
  // organisation, a new owner link is a support action like any other.
  describe('V-4 — starter link into a CLAIMED organisation needs support access', () => {
    function withSupport(allowed: boolean) {
      const ctx = setup();
      const supportAccess = {
        reach: jest.fn(async () =>
          allowed
            ? { allowed: true, basis: 'grant', grantId: 'grant-1', rootTenantId: 'x' }
            : { allowed: false, basis: null, grantId: null, rootTenantId: 'x' },
        ),
      };
      const notifications = { notify: jest.fn(async () => undefined) };
      const prisma = { client: ctx.db.client } as any;
      const svc = new CustomerConsoleService(
        prisma, ctx.auth as any, new LicenseService(prisma), ctx.gate, undefined, undefined,
        supportAccess as any, notifications as any,
      );
      return { ...ctx, svc, supportAccess, notifications };
    }
    const superPrincipal = { id: SUPER, role: 'SUPER_ADMIN' };

    async function claimedOrg(ctx: ReturnType<typeof withSupport>) {
      const out = await ctx.svc.createCustomer(body, SUPER);
      const owner = ctx.db.s.users.find((u) => u.tenantId === out.id)!;
      owner.mustSetupCredentials = false;
      owner.status = 'ACTIVE';
      owner.email = 'owner@riverside.example';
      return out;
    }

    it('without a grant: 403 SUPPORT_ACCESS_REQUIRED, no new user, the refusal is audited', async () => {
      const ctx = withSupport(false);
      const out = await claimedOrg(ctx);
      const usersBefore = ctx.db.s.users.length;
      expect(await code(ctx.svc.issueStarterLink(out.id, SUPER, superPrincipal))).toEqual({ status: 403, code: 'SUPPORT_ACCESS_REQUIRED' });
      expect(ctx.db.s.users.length).toBe(usersBefore);
      expect(ctx.db.s.audit.some((a) => a.action === 'CUSTOMER_STARTER_LINK_DENIED')).toBe(true);
    });

    it('with a grant: issued, the audit row carries supportGrantId, the customer is notified', async () => {
      const ctx = withSupport(true);
      const out = await claimedOrg(ctx);
      await expect(ctx.svc.issueStarterLink(out.id, SUPER, superPrincipal)).resolves.toHaveProperty('url');
      const row = ctx.db.s.audit.filter((a) => a.action === 'CUSTOMER_STARTER_LINK_ISSUED').pop()!;
      expect(row.supportGrantId).toBe('grant-1');
      expect(ctx.notifications.notify).toHaveBeenCalledWith(expect.objectContaining({ tenantId: out.id }));
    });

    it.each([
      ['switched off', { status: 'DISABLED' }],
      ['removed', { deletedAt: new Date() }],
    ])('an owner who finished and was then %s does not open it again', async (_, over) => {
      const ctx = withSupport(false);
      const out = await claimedOrg(ctx);
      Object.assign(ctx.db.s.users.find((u) => u.tenantId === out.id)!, over);
      expect(await code(ctx.svc.issueStarterLink(out.id, SUPER, superPrincipal))).toEqual({ status: 403, code: 'SUPPORT_ACCESS_REQUIRED' });
      expect(ctx.db.s.users.filter((u) => u.tenantId === out.id)).toHaveLength(1);
    });

    it('an owner who finishes while the new link is being made wins: no link, and the refusal is audited', async () => {
      const ctx = withSupport(false);
      const out = await ctx.svc.createCustomer(body, SUPER);
      const owner = ctx.db.s.users.find((u) => u.tenantId === out.id)!;
      ctx.db.beforeTransaction = () =>
        Object.assign(owner, { mustSetupCredentials: false, status: 'ACTIVE', email: 'owner@riverside.example' });
      expect(await code(ctx.svc.issueStarterLink(out.id, SUPER, superPrincipal))).toEqual({ status: 403, code: 'SUPPORT_ACCESS_REQUIRED' });
      expect(ctx.db.s.users.filter((u) => u.tenantId === out.id)).toHaveLength(1);
      expect(ctx.db.s.audit.some((a) => a.action === 'CUSTOMER_STARTER_LINK_ISSUED')).toBe(false);
      expect(ctx.db.s.audit.filter((a) => a.action === 'CUSTOMER_STARTER_LINK_DENIED')).toHaveLength(1);
    });

    it('an organisation with no finished owner stays open (brand-new provisioning)', async () => {
      const ctx = withSupport(false);
      const out = await ctx.svc.createCustomer(body, SUPER);
      await expect(ctx.svc.issueStarterLink(out.id, SUPER, superPrincipal)).resolves.toHaveProperty('url');
      expect(ctx.supportAccess.reach).not.toHaveBeenCalled();
    });
  });

  it('an expired link cannot be claimed', async () => {
    const { svc, db } = setup();
    const out = await svc.createCustomer(body, SUPER);
    const token = out.starterLink.url.split('/claim-account/')[1];
    db.s.invites.forEach((i) => (i.expiresAt = new Date(Date.now() - 1000)));
    expect(await code(svc.claimPreview(token))).toEqual({ status: 410, code: 'CLAIM_LINK_EXPIRED' });
    expect(await code(svc.claim(token))).toEqual({ status: 400, code: 'CLAIM_LINK_INVALID' });
  });
});

describe('CustomerConsoleService.billingAccount (the customer’s own Billing page)', () => {
  it('a school inside an invoice-billed district is invoice-billed: no card checkout, the district’s invoices', async () => {
    const { svc, db } = setup();
    db.addInvoice({ tenantId: ORG_A, number: 'ARC-A1', amountCents: 1234 });
    db.addInvoice({ tenantId: ORG_A, number: 'ARC-A0', status: 'VOID' });
    db.addInvoice({ tenantId: ORG_B, number: 'ARC-B1' });
    const acct = await svc.billingAccount(SCHOOL_A1);
    expect(acct).toMatchObject({ billingMode: 'INVOICE', cardCheckout: false, invoiceBilled: true, poNumber: 'PO-77' });
    expect(acct.invoices.map((i) => i.number)).toEqual(['ARC-A1']);
  });

  it('says when the plan ends, at a location too; a typed renewal date is not an end', async () => {
    const { svc, db } = setup();
    const lic = db.s.licenses.find((l) => l.tenantId === ORG_A)!;
    Object.assign(lic, { renewalDate: new Date('2026-12-24T00:00:00Z') });
    await expect(svc.billingAccount(SCHOOL_A1)).resolves.toMatchObject({ renewalDate: '2026-12-24T00:00:00.000Z', expiresAt: null });
    Object.assign(lic, { expiresAt: new Date('2026-12-24T00:00:00Z') });
    await expect(svc.billingAccount(SCHOOL_A1)).resolves.toMatchObject({ expiresAt: '2026-12-24T00:00:00.000Z' });
  });

  it('a card customer keeps checkout and sees no ledger', async () => {
    const { svc } = setup();
    await expect(svc.billingAccount(ORG_CARD)).resolves.toMatchObject({ cardCheckout: true, invoiceBilled: false, invoices: [] });
  });
});
