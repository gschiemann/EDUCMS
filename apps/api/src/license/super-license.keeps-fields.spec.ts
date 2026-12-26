import { HttpException } from '@nestjs/common';
import { SuperLicenseController } from './super-license.controller';
import { LicenseService } from './license.service';
import { FakeDb } from '../customers/customer-console.fakedb-spec';

/**
 * 2026-12-25 — the older plan buttons on /super ("Standard", "Enterprise",
 * "Comp seats") send a plan, a seat count, a billing method and a status. The
 * rest of the customer's license (paid-until date, price, notes, card period)
 * must read the same afterwards. "Comp seats" is the exception by meaning: free,
 * with no end date, so it clears the dates and the price itself.
 */
describe('POST /super/tenants/:id/license and /comp — only what was sent', () => {
  const PAID = {
    tenantId: 't1',
    tier: 'ANNUAL',
    seatLimit: 10,
    billingMode: 'INVOICE',
    status: 'PAST_DUE',
    monthlyPriceCents: 2000,
    currentPeriodStart: new Date('2026-07-01T00:00:00Z'),
    currentPeriodEnd: new Date('2027-07-01T00:00:00Z'),
    expiresAt: new Date('2027-07-01T00:00:00Z'),
    notes: 'Signed by the district on paper.',
  };

  /** A one-row license table that behaves like `upsert`. */
  function build(row: Record<string, unknown> | null) {
    const table: { row: Record<string, unknown> | null } = { row: row ? { ...row } : null };
    const audit: any[] = [];
    const client: any = {
      tenant: { findUnique: jest.fn().mockResolvedValue({ id: 't1' }) },
      license: {
        upsert: jest.fn(async ({ create, update }: any) => {
          table.row = table.row ? { ...table.row, ...update } : { ...create };
          return table.row;
        }),
      },
      auditLog: { create: jest.fn(async ({ data }: any) => { audit.push(data); return data; }) },
    };
    client.$transaction = async (fn: any) => fn(client);
    return { ctrl: new SuperLicenseController({ client } as any, {} as any, {} as any), table, audit };
  }
  const req = { user: { userId: 'owner' } };

  it('"Standard" changes plan, seats, billing and status, and nothing else', async () => {
    const { ctrl, table, audit } = build(PAID);
    await ctrl.upsertLicense('t1', { tier: 'STANDARD', seatLimit: 25, billingMode: 'INVOICE', status: 'ACTIVE' }, req);
    expect(table.row).toEqual({ ...PAID, tier: 'STANDARD', seatLimit: 25, status: 'ACTIVE' });
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ action: 'LICENSE_UPSERT', tenantId: 't1', targetId: 't1', userId: 'owner' });
    expect(JSON.parse(audit[0].details)).toEqual({ tier: 'STANDARD', seatLimit: 25, billingMode: 'INVOICE', status: 'ACTIVE' });
  });

  const FREE = { billingMode: 'COMP', status: 'ACTIVE', monthlyPriceCents: 0, currentPeriodStart: null, currentPeriodEnd: null, expiresAt: null };

  it('"Comp seats" is free with no end date; the plan and the notes stay', async () => {
    const { ctrl, table, audit } = build(PAID);
    await ctrl.comp('t1', { seatLimit: 12 }, req);
    expect(table.row).toEqual({ ...PAID, ...FREE, seatLimit: 12 });
    expect(audit).toHaveLength(1);
    expect(JSON.parse(audit[0].details)).toEqual({ ...FREE, seatLimit: 12 });
  });

  it.each(['expiresAt', 'currentPeriodEnd'])('"Comp seats" on a plan whose %s has passed lets the customer pair screens again', async (field) => {
    /** The check a new screen goes through, on the license as it is stored. */
    const pair = (row: Record<string, unknown>) => {
      const db = new FakeDb();
      db.addTenant({ id: 't1', name: 'Ended' });
      db.addLicense({ ...row, tenantId: 't1' });
      return new LicenseService({ client: db.client } as any).assertSeatAvailable('t1');
    };
    const { ctrl, table } = build({ ...PAID, tier: 'STANDARD', status: 'ACTIVE', expiresAt: null, [field]: new Date('2026-01-01T00:00:00Z') });
    await expect(pair(table.row!)).rejects.toMatchObject({ response: { code: 'LICENSE_EXPIRED' } });
    await ctrl.comp('t1', { seatLimit: 12 }, req);
    await expect(pair(table.row!)).resolves.toBeUndefined();
    expect(table.row).toMatchObject({ tier: 'STANDARD', notes: PAID.notes });
  });

  it('a billing method or status that was not sent stays too', async () => {
    const { ctrl, table } = build(PAID);
    await ctrl.upsertLicense('t1', { tier: 'ENTERPRISE', seatLimit: 10 }, req);
    expect(table.row).toEqual({ ...PAID, tier: 'ENTERPRISE' });
  });

  it('an explicit null still clears a field, and a sent value is written', async () => {
    const { ctrl, table } = build(PAID);
    await ctrl.upsertLicense('t1', { tier: 'STANDARD', seatLimit: 10, expiresAt: null, notes: 'New note' }, req);
    expect(table.row).toMatchObject({ expiresAt: null, notes: 'New note', monthlyPriceCents: 2000 });
  });

  it('a customer without a license gets the same first license as before', async () => {
    const first = build(null);
    await first.ctrl.upsertLicense('t1', { tier: 'STANDARD', seatLimit: 5 }, req);
    expect(first.table.row).toMatchObject({ tenantId: 't1', tier: 'STANDARD', seatLimit: 5, billingMode: 'COMP', status: 'ACTIVE' });
    const comp = build(null);
    await comp.ctrl.comp('t1', { seatLimit: 5 }, req);
    expect(comp.table.row).toMatchObject({ tenantId: 't1', tier: 'PILOT', seatLimit: 5, billingMode: 'COMP', status: 'ACTIVE', monthlyPriceCents: 0 });
    expect(comp.table.row!.notes).toMatch(/^Comp'd by SUPER_ADMIN at /);
  });

  it.each([
    [{ tier: 'PIZZA', seatLimit: 5 }],
    [{ tier: 'STANDARD', seatLimit: 0 }],
    [{ tier: 'STANDARD', seatLimit: Number.NaN }],
    [{ tier: '', seatLimit: 5 }],
    [{ tier: 'STANDARD', seatLimit: 100_001 }],
  ])('refuses %j and writes nothing', async (body) => {
    const { ctrl, table, audit } = build(PAID);
    await expect(ctrl.upsertLicense('t1', body, req)).rejects.toBeInstanceOf(HttpException);
    expect(table.row).toEqual(PAID);
    expect(audit).toHaveLength(0);
  });
});
