import { HttpException } from '@nestjs/common';
import { SuperLicenseController } from './super-license.controller';

/**
 * 2026-12-25 — the older plan buttons on /super ("Standard", "Enterprise",
 * "Comp seats") send a plan, a seat count, a billing method and a status. The
 * rest of the customer's license (paid-until date, price, notes, card period)
 * must read the same afterwards. A plan without an end date never ends.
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

  it('"Comp seats" keeps the plan, the date, the price and the notes', async () => {
    const { ctrl, table, audit } = build(PAID);
    await ctrl.comp('t1', { seatLimit: 12 }, req);
    expect(table.row).toEqual({ ...PAID, seatLimit: 12, billingMode: 'COMP', status: 'ACTIVE' });
    expect(audit).toHaveLength(1);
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
