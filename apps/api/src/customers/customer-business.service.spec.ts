import { CustomerBusinessService } from './customer-business.service';
import { CustomerConsoleService } from './customer-console.service';
import { LicenseService } from '../license/license.service';
import { SeatChangeError } from '../billing/stripe.service';
import { FakeDb } from './customer-console.fakedb-spec';
import { SupportAccessService } from '../support-access/support-access.service';

function setup({ claimed = true } = {}) {
  const db = new FakeDb();
  db.addTenant({ id: 'root', name: 'Root' });
  db.addTenant({ id: 'foreign', name: 'Foreign' });
  db.addTenant({ id: 'location', name: 'Location', parentId: 'root' });
  db.addLicense({
    tenantId: 'root',
    billingMode: 'CARD',
    stripeSubscriptionId: 'sub_test',
  });
  // Most of this file is about a customer that is up and running: it has a working administrator.
  if (claimed) db.addAdmin('root');
  const prisma = { client: db.client } as any;
  const license = new LicenseService(prisma);
  const console = new CustomerConsoleService(
    prisma,
    {} as any,
    license,
    {} as any,
  );
  const support = { assertReach: jest.fn(async (..._: any[]): Promise<any> => undefined) };
  const onboarding = {
    createInvite: jest.fn(async () => ({
      acceptUrl: '/invite',
      emailDelivered: false,
    })),
  };
  const api = {
    subscriptions: {
      retrieve: jest.fn(async () => ({
        id: 'sub_test',
        status: 'active',
        default_payment_method: {
          card: { brand: 'visa', last4: '4242', exp_month: 12, exp_year: 2030 },
        },
      })),
    },
    invoices: {
      createPreview: jest.fn(async () => ({
        amount_due: 12345,
        currency: 'usd',
        next_payment_attempt: 1900000000,
      })),
    },
    paymentMethods: { retrieve: jest.fn() },
  };
  const stripe = {
    getClient: jest.fn(() => api),
    setSeatQuantity: jest.fn(async () => ({ previous: 1, seatLimit: 2 })),
  };
  const storage = {
    upload: jest.fn(async () => 'root/invoice/random.pdf'),
    remove: jest.fn(async () => undefined),
    download: jest.fn(async () => ({ url: 'signed' })),
  };
  const email = {
    sendStarterOwnerLink: jest.fn(async () => 'SENT'),
    isConfigured: jest.fn(() => true),
  };
  const svc = new CustomerBusinessService(
    prisma,
    console,
    license,
    onboarding as any,
    support as any,
    stripe as any,
    storage as any,
    email as any,
  );
  return { svc, db, console, support, onboarding, api, stripe, storage, email };
}
const actor = { id: 'owner', role: 'SUPER_ADMIN', tenantId: 'internal' };

describe('customer business boundaries', () => {
  it('uses masked provider truth for payment and never estimates from local contract', async () => {
    const { svc, api } = setup();
    const summary = await svc.paymentSummary('root');
    expect(summary).toMatchObject({
      state: 'available',
      card: { last4: '4242', brand: 'visa' },
      nextPayment: { amountCents: 12345, currency: 'usd' },
    });
    expect(api.invoices.createPreview).toHaveBeenCalledWith({
      subscription: 'sub_test',
    });
    expect(JSON.stringify(summary)).not.toContain('sub_test');
  });
  it('provider unavailable is explicit and not an empty success', async () => {
    const { svc, api } = setup();
    api.subscriptions.retrieve.mockRejectedValueOnce(new Error('offline'));
    expect(await svc.paymentSummary('root')).toMatchObject({
      state: 'unavailable',
      nextPayment: null,
      card: null,
    });
    api.invoices.createPreview.mockRejectedValueOnce(new Error('offline'));
    expect(await svc.paymentSummary('root')).toMatchObject({
      state: 'unavailable',
      nextPayment: null,
      card: { last4: '4242' },
    });
  });
  it('invoice accounts and unsubscribed accounts never call Stripe', async () => {
    const { svc, db, stripe } = setup();
    db.s.licenses[0].billingMode = 'INVOICE';
    expect(await svc.paymentSummary('root')).toMatchObject({
      state: 'not_applicable',
    });
    db.s.licenses[0].billingMode = 'CARD';
    db.s.licenses[0].stripeSubscriptionId = null;
    expect(await svc.paymentSummary('root')).toMatchObject({
      state: 'not_subscribed',
    });
    expect(stripe.getClient).not.toHaveBeenCalled();
  });
  it('cannot invite into another organization and consent failure prevents creating any invite', async () => {
    const { svc, onboarding, support } = setup();
    await expect(
      svc.invite(
        'root',
        { email: 'a@example.test', tenantId: 'foreign' },
        actor,
      ),
    ).rejects.toMatchObject({ status: 404 });
    support.assertReach.mockRejectedValueOnce(new Error('consent required'));
    await expect(
      svc.invite('root', { email: 'a@example.test' }, actor),
    ).rejects.toThrow('consent required');
    expect(onboarding.createInvite).not.toHaveBeenCalled();
  });
  it('delegates valid invitations to existing lifecycle with fixed admin role', async () => {
    const { svc, onboarding } = setup();
    await svc.invite(
      'root',
      { email: 'a@example.test', tenantId: 'location', role: 'SUPER_ADMIN' },
      actor,
    );
    expect(onboarding.createInvite).toHaveBeenCalledWith(
      expect.objectContaining({
        role: 'SCHOOL_ADMIN',
        tenantId: 'location',
        inviterId: 'owner',
      }),
    );
  });
  it('cannot change a card subscription without consent and explicit proration acknowledgment', async () => {
    const { svc, stripe, support } = setup();
    await expect(
      svc.cardSeats('root', { quantity: 2 }, actor),
    ).rejects.toMatchObject({ status: 400 });
    expect(stripe.setSeatQuantity).not.toHaveBeenCalled();
    support.assertReach.mockRejectedValueOnce(new Error('consent required'));
    await expect(
      svc.cardSeats('root', { quantity: 2, confirmProration: true }, actor),
    ).rejects.toThrow('consent required');
    await expect(
      svc.cardSeats('root', { quantity: 2, confirmProration: true }, actor),
    ).resolves.toMatchObject({ seatLimit: 2, proration: 'next_invoice' });
  });
  it('refuses foreign invoice upload before storage is touched', async () => {
    const { svc, db, storage } = setup();
    const inv = db.addInvoice({ tenantId: 'foreign', number: 'INV' });
    await expect(
      svc.uploadPdf('root', inv.id, undefined, null),
    ).rejects.toMatchObject({ status: 404 });
    expect(storage.upload).not.toHaveBeenCalled();
  });
  it('uses saved invoice amount for document even if current contract changed', async () => {
    const { svc, db } = setup();
    const inv = db.addInvoice({
      tenantId: 'root',
      number: 'INV',
      amountCents: 100,
    });
    db.s.licenses[0].packagePriceCents = 999999;
    const document = await svc.invoiceDocument('root', inv.id);
    expect(document.seller.name).toBe('VenueOS');
    expect(document.lines[0]).toMatchObject({
      totalCents: 100,
      descriptionCode: 'subscription',
    });
  });
  it('opens an invoice by its own address, without the customer', async () => {
    const { svc, db } = setup();
    const inv = db.addInvoice({ tenantId: 'root', number: 'INV', amountCents: 100 });
    expect(await svc.invoiceDocumentById(inv.id)).toEqual(
      await svc.invoiceDocument('root', inv.id),
    );
    await expect(svc.invoiceDocumentById('none')).rejects.toMatchObject({ status: 404 });
  });
  it('"Past due" lists every invoice that is past due, marked by hand or not', async () => {
    const { svc, db } = setup();
    const yesterday = new Date(Date.now() - 86_400_000);
    const tomorrow = new Date(Date.now() + 86_400_000);
    for (const [number, status, dueAt] of [
      ['MARKED', 'PAST_DUE', tomorrow], ['LATE', 'SENT', yesterday], ['NOT-YET', 'SENT', tomorrow],
      ['NO-DATE', 'SENT', null], ['PAID', 'PAID', yesterday], ['VOID', 'VOID', yesterday],
    ] as const) db.addInvoice({ tenantId: 'root', number, status, dueAt });
    const list = await svc.listInvoices({ status: 'PAST_DUE' });
    expect(list.rows.map((r) => r.number).sort()).toEqual(['LATE', 'MARKED']);
    expect(list.rows.every((r) => r.overdue)).toBe(true);
    expect(list.total).toBe(2);
    expect((await svc.listInvoices({ status: 'SENT' })).total).toBe(3);
  });
  it('emails only the existing gated starter link and reports unverified delivery honestly', async () => {
    const { svc, console, email } = setup();
    jest.spyOn(console, 'issueStarterLink').mockResolvedValueOnce({
      url: 'https://app.test/claim/single-use',
      expiresAt: '2030-01-01',
    });
    email.sendStarterOwnerLink.mockResolvedValueOnce('SENT_UNVERIFIED');
    expect(
      await svc.emailStarterLink('root', { email: 'a@example.test' }, actor),
    ).toMatchObject({
      emailDelivered: false,
      url: 'https://app.test/claim/single-use',
    });
    expect(console.issueStarterLink).toHaveBeenCalledWith(
      'root',
      'owner',
      actor,
    );
    // The link goes through the sender that redacts it in the stored email log, never a generic one.
    expect(email.sendStarterOwnerLink).toHaveBeenCalledWith({
      to: 'a@example.test',
      orgName: expect.any(String),
      claimUrl: 'https://app.test/claim/single-use',
      expiresAt: '2030-01-01',
      firstName: null,
    });
  });
  it('hands the mail the first name typed for the owner the link belongs to', async () => {
    const { svc, console, email, db } = setup();
    const owner = { tenantId: 'root', role: 'DISTRICT_ADMIN', status: 'INVITED', deletedAt: null, mustSetupCredentials: true };
    db.s.users.push(
      { ...owner, id: 'u1', email: 'owner-1@setup.venueos.invalid', firstName: 'Earlier', createdAt: new Date('2026-01-01') },
      { ...owner, id: 'u2', email: 'owner-2@setup.venueos.invalid', firstName: 'María', createdAt: new Date('2026-02-01') },
      { ...owner, id: 'u3', tenantId: 'foreign', email: 'owner-3@setup.venueos.invalid', firstName: 'Other', createdAt: new Date('2026-03-01') },
    );
    jest.spyOn(console, 'issueStarterLink').mockResolvedValue({ url: 'https://app.test/claim/x', expiresAt: '2030-01-01' });
    await svc.emailStarterLink('root', { email: 'a@example.test' }, actor);
    expect(email.sendStarterOwnerLink).toHaveBeenLastCalledWith(expect.objectContaining({ firstName: 'María' }));

    // A name that cannot be read never holds the mail back.
    jest.spyOn((svc as any).prisma.client.user, 'findFirst').mockRejectedValueOnce(new Error('database busy'));
    expect(await svc.emailStarterLink('root', { email: 'a@example.test' }, actor)).toMatchObject({ emailDelivered: true });
    expect(email.sendStarterOwnerLink).toHaveBeenLastCalledWith(expect.objectContaining({ firstName: null }));
  });
  it('refuses branding and location content changes without support consent', async () => {
    const { svc, support, db } = setup();
    support.assertReach.mockRejectedValue(new Error('consent required'));
    await expect(
      svc.updateBranding('root', { displayName: 'Changed' }, actor),
    ).rejects.toThrow('consent required');
    await expect(
      svc.createLocation('root', { name: 'Changed' }, actor),
    ).rejects.toThrow('consent required');
    expect(db.s.branding).toHaveLength(0);
    expect(db.s.tenants).toHaveLength(3);
  });
  it('cannot add a location under another customer even with a support grant', async () => {
    const { svc, db } = setup();
    await expect(
      svc.createLocation(
        'root',
        { name: 'Changed', parentId: 'foreign' },
        actor,
      ),
    ).rejects.toMatchObject({ status: 404 });
    expect(db.s.tenants).toHaveLength(3);
    expect(db.s.audit).toHaveLength(0);
  });
  it('never emails a starter credential when the existing consent gate refuses it', async () => {
    const { svc, console, email } = setup();
    jest
      .spyOn(console, 'issueStarterLink')
      .mockRejectedValue(new Error('consent required'));
    await expect(
      svc.emailStarterLink('root', { email: 'a@example.test' }, actor),
    ).rejects.toThrow('consent required');
    expect(email.sendStarterOwnerLink).not.toHaveBeenCalled();
  });
  it('preserves domain errors and hides provider error details on card quantity updates', async () => {
    const { svc, stripe } = setup();
    stripe.setSeatQuantity.mockRejectedValueOnce(
      new SeatChangeError('BILLING_SEATS_INVALID', 'Choose a valid quantity.'),
    );
    await expect(
      svc.cardSeats('root', { quantity: -1, confirmProration: true }, actor),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'BILLING_SEATS_INVALID' },
    });
    stripe.setSeatQuantity.mockRejectedValueOnce(
      new Error('provider secret details'),
    );
    await expect(
      svc.cardSeats('root', { quantity: 2, confirmProration: true }, actor),
    ).rejects.toMatchObject({
      status: 502,
      response: { code: 'CUSTOMER_CARD_CHANGE_FAILED' },
    });
    expect(stripe.setSeatQuantity).toHaveBeenCalledWith({
      tenantId: 'root',
      quantity: 2,
      actorUserId: 'owner',
    });
  });
  it('never exposes extra card fields returned by the provider', async () => {
    const { svc, api } = setup();
    api.subscriptions.retrieve.mockResolvedValueOnce({
      id: 'sub_test',
      status: 'active',
      cancel_at_period_end: true,
      default_payment_method: {
        card: {
          brand: 'visa',
          last4: '4242',
          exp_month: 12,
          exp_year: 2030,
          number: 'secret-card-number',
          cvc: 'secret-cvc',
        },
      },
    } as any);
    const result = await svc.paymentSummary('root');
    expect(result).toMatchObject({ state: 'available', nextPayment: null });
    expect(result.card).toEqual({
      brand: 'visa',
      last4: '4242',
      expMonth: 12,
      expYear: 2030,
    });
    expect(api.invoices.createPreview).not.toHaveBeenCalled();
  });
  it('confines customer downloads to their authenticated organization', async () => {
    const { svc, db, storage } = setup();
    const foreign = db.addInvoice({
      tenantId: 'foreign',
      number: 'FOREIGN',
      pdfStoragePath: 'foreign/path.pdf',
    });
    await expect(
      svc.ownDownloadPdf('location', foreign.id, null),
    ).rejects.toMatchObject({ status: 404 });
    expect(storage.download).not.toHaveBeenCalled();
    const own = db.addInvoice({
      tenantId: 'root',
      number: 'OWN',
      pdfStoragePath: 'root/path.pdf',
      pdfFileName: 'own.pdf',
    });
    await svc.ownDownloadPdf('location', own.id, null);
    expect(storage.download).toHaveBeenCalledWith(
      'root/path.pdf',
      'root',
      own.id,
      'own.pdf',
    );
    expect(db.s.audit).toEqual([
      expect.objectContaining({
        tenantId: 'root',
        action: 'CUSTOMER_INVOICE_PDF_DOWNLOADED',
        targetId: own.id,
      }),
    ]);
  });
  it('fails closed when audit persistence fails before signing a download', async () => {
    const { svc, db, storage } = setup();
    const own = db.addInvoice({
      tenantId: 'root',
      number: 'OWN',
      pdfStoragePath: 'root/path.pdf',
    });
    jest
      .spyOn(svc as any, 'audit')
      .mockRejectedValue(new Error('audit unavailable'));
    await expect(svc.downloadPdf('root', own.id, null)).rejects.toThrow(
      'audit unavailable',
    );
    expect(storage.download).not.toHaveBeenCalled();
  });
  it('rolls back an attachment on audit failure and removes only the new object', async () => {
    const { svc, db, storage } = setup();
    const invoice = db.addInvoice({
      tenantId: 'root',
      number: 'OWN',
      pdfStoragePath: 'old/path.pdf',
    });
    const file = {
      originalname: 'i.pdf',
      mimetype: 'application/pdf',
      buffer: Buffer.from(
        '%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n',
      ),
    } as Express.Multer.File;
    jest
      .spyOn(svc as any, 'audit')
      .mockRejectedValue(new Error('audit unavailable'));
    await expect(svc.uploadPdf('root', invoice.id, file, null)).rejects.toThrow(
      'audit unavailable',
    );
    expect(db.s.invoices[0].pdfStoragePath).toBe('old/path.pdf');
    expect(storage.remove).toHaveBeenCalledWith('root/invoice/random.pdf');
    expect(storage.remove).not.toHaveBeenCalledWith('old/path.pdf');
  });
  it('commits an attachment and audit together before retiring the previous object', async () => {
    const { svc, db, storage } = setup();
    const invoice = db.addInvoice({
      tenantId: 'root',
      number: 'OWN',
      pdfStoragePath: 'old/path.pdf',
    });
    const file = {
      originalname: 'i.pdf',
      mimetype: 'application/pdf',
      buffer: Buffer.from(
        '%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n',
      ),
    } as Express.Multer.File;
    await svc.uploadPdf('root', invoice.id, file, null);
    expect(db.s.invoices[0].pdfStoragePath).toBe('root/invoice/random.pdf');
    expect(db.s.audit).toEqual([
      expect.objectContaining({
        action: 'CUSTOMER_INVOICE_PDF_ATTACHED',
        targetId: invoice.id,
      }),
    ]);
    expect(storage.remove).toHaveBeenCalledWith('old/path.pdf');
  });
});

describe('setting a customer up before its first administrator has finished signing in', () => {
  /** No support access at all: only the "nobody has claimed it" rule can let an action through. */
  const noAccess = (opts?: { claimed?: boolean }) => {
    const ctx = setup(opts);
    ctx.support.assertReach.mockImplementation(async () => {
      throw SupportAccessService.refusal();
    });
    return ctx;
  };
  const refused = {
    status: 403,
    response: expect.objectContaining({ code: 'SUPPORT_ACCESS_REQUIRED' }),
  };
  const details = (db: FakeDb, action: string) =>
    JSON.parse(db.s.audit.find((a) => a.action === action)!.details);
  const everyAction = (svc: CustomerBusinessService) => [
    () => svc.updateBranding('root', { displayName: 'New' }, actor),
    () => svc.createLocation('root', { name: 'Downtown' }, actor),
    () => svc.createLocation('root', { name: 'Uptown', parentId: 'location' }, actor),
    () => svc.invite('root', { email: 'a@example.test' }, actor),
    () => svc.invite('root', { email: 'b@example.test', tenantId: 'location' }, actor),
  ];

  it('saves branding, adds a location and invites without support access, and says so in the trail', async () => {
    const { svc, db, onboarding, support } = noAccess({ claimed: false });
    for (const act of everyAction(svc)) await act();

    expect(db.s.branding).toEqual([expect.objectContaining({ tenantId: 'root', displayName: 'New' })]);
    expect(db.s.tenants.find((t) => t.name === 'Downtown')).toMatchObject({ parentId: 'root' });
    expect(db.s.tenants.find((t) => t.name === 'Uptown')).toMatchObject({ parentId: 'location' });
    expect(onboarding.createInvite).toHaveBeenCalledTimes(2);
    expect(onboarding.createInvite).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 'root', role: 'DISTRICT_ADMIN', inviterId: 'owner' }),
      { provisioning: { organisationId: 'root' } },
    );
    expect(details(db, 'CUSTOMER_BRANDING_UPDATED')).toMatchObject({ provisioning: true, after: { displayName: 'New' } });
    expect(details(db, 'CUSTOMER_LOCATION_CREATED')).toMatchObject({ provisioning: true, name: 'Downtown' });
    expect(db.s.audit.every((a) => a.tenantId === 'root' && a.userId === 'owner')).toBe(true);
    expect(support.assertReach).not.toHaveBeenCalled();
  });

  it('needs support access the moment an administrator has finished', async () => {
    const { svc, db, onboarding } = noAccess({ claimed: false });
    const admin = db.addAdmin('root', { mustSetupCredentials: true });
    await svc.createLocation('root', { name: 'Before' }, actor);
    admin.mustSetupCredentials = false;
    const written = db.s.audit.length;
    for (const act of everyAction(svc)) await expect(act()).rejects.toMatchObject(refused);
    expect(db.s.audit).toHaveLength(written);
    expect(db.s.branding).toHaveLength(0);
    expect(db.s.tenants).toHaveLength(4);
    expect(onboarding.createInvite).not.toHaveBeenCalled();
  });

  it.each([
    ['still setting up their sign-in', { mustSetupCredentials: true }],
    ['invited and not here yet', { status: 'INVITED' }],
    ['removed before they accepted', { status: 'INVITED', deletedAt: new Date() }],
    ['switched off before they finished', { status: 'DISABLED', mustSetupCredentials: true }],
    ['not an administrator of the organisation', { role: 'CONTRIBUTOR' }],
    ['the administrator of one location only', { role: 'SCHOOL_ADMIN', tenantId: 'location' }],
    ['the administrator of another customer', { tenantId: 'foreign' }],
  ])('a person who is %s has not claimed the customer', async (_, over) => {
    const { svc, db } = noAccess({ claimed: false });
    db.addAdmin('root', over);
    for (const act of everyAction(svc)) await act();
    expect(db.s.audit).toHaveLength(3);
  });

  // Once one person who can approve support access has finished, it is never open again.
  it.each([
    ['an administrator who was switched off', { status: 'DISABLED' }],
    ['an administrator who is inactive', { status: 'INACTIVE' }],
    ['an administrator who was removed', { deletedAt: new Date() }],
    ['a school administrator of the organisation itself', { role: 'SCHOOL_ADMIN' }],
    ['a district administrator who sits in a location', { tenantId: 'location' }],
    ['a district administrator of a location that was archived', { tenantId: 'closed' }],
  ])('%s has claimed the customer for good', async (_, over) => {
    const { svc, db, onboarding } = noAccess({ claimed: false });
    db.addTenant({ id: 'closed', name: 'Closed', parentId: 'root', archivedAt: new Date() });
    db.addAdmin('root', over);
    for (const act of everyAction(svc)) await expect(act()).rejects.toMatchObject(refused);
    expect(db.s.audit).toHaveLength(0);
    expect(onboarding.createInvite).not.toHaveBeenCalled();
  });

  describe('an account that no longer looks like a finished administrator', () => {
    const at = (n: number) => new Date(Date.UTC(2026, 11, n));
    const history = (person: Record<string, any>) => {
      const ctx = noAccess({ claimed: false });
      const who = ctx.db.addAdmin('root', person);
      const row = (day: number, action: string, over: Record<string, any>) =>
        ctx.db.addAudit(who.tenantId, at(day), action, over);
      return {
        ...ctx,
        finished: (day: number, action = 'USER_CREDENTIAL_SETUP_COMPLETED') => row(day, action, { userId: who.id }),
        role: (day: number, action: string, details: Record<string, any>) =>
          row(day, action, { userId: 'owner', targetId: who.id, details: JSON.stringify(details) }),
      };
    };
    const changed = 'USER_ROLE_CHANGED';
    const reissued = { role: 'DISTRICT_ADMIN', status: 'ACTIVE', mustSetupCredentials: true };

    it.each<[string, Record<string, any>, (h: ReturnType<typeof history>) => void]>([
      ['given a lower role later', { role: 'CONTRIBUTOR' }, (h) => {
        h.finished(1);
        h.role(2, changed, { fromRole: 'DISTRICT_ADMIN', toRole: 'CONTRIBUTOR' });
      }],
      ['given a lower role, with no record of finishing', { role: 'CONTRIBUTOR' }, (h) =>
        h.role(2, changed, { fromRole: 'SCHOOL_ADMIN', toRole: 'CONTRIBUTOR' })],
      ['made an administrator for a while', { role: 'CONTRIBUTOR' }, (h) => {
        h.finished(1, 'INVITE_ACCEPTED');
        h.role(2, changed, { fromRole: 'CONTRIBUTOR', toRole: 'DISTRICT_ADMIN' });
        h.role(3, changed, { fromRole: 'DISTRICT_ADMIN', toRole: 'CONTRIBUTOR' });
      }],
      ['given a new password to set up again', reissued, (h) => h.finished(1, 'INVITE_ACCEPTED')],
      ['set up again in a lower role', { ...reissued, role: 'CONTRIBUTOR' }, (h) => {
        h.role(1, 'USER_INVITED', { role: 'DISTRICT_ADMIN' });
        h.finished(2, 'INVITE_ACCEPTED');
        h.role(3, 'USER_CREATED_DIRECT', { role: 'CONTRIBUTOR' });
      }],
    ])('%s: the customer stays claimed', async (_, person, tell) => {
      const h = history(person);
      tell(h);
      const written = h.db.s.audit.length;
      for (const act of everyAction(h.svc)) await expect(act()).rejects.toMatchObject(refused);
      expect(h.db.s.audit).toHaveLength(written);
    });

    it.each<[string, Record<string, any>, (h: ReturnType<typeof history>) => void]>([
      ['whose role was lowered before they finished', { role: 'CONTRIBUTOR' }, (h) => {
        h.role(1, 'USER_INVITED', { role: 'DISTRICT_ADMIN' });
        h.role(2, 'USER_INVITED', { role: 'CONTRIBUTOR', fromRole: 'DISTRICT_ADMIN' });
        h.finished(3, 'INVITE_ACCEPTED');
      }],
      ['who has not finished', { ...reissued }, (h) => h.role(1, 'USER_CREATED_DIRECT', { role: 'DISTRICT_ADMIN' })],
    ])('a person %s has not claimed it', async (_, person, tell) => {
      const h = history(person);
      tell(h);
      for (const act of everyAction(h.svc)) await act();
    });
  });

  it.each([
    ['branding', 0], ['a location', 1],
  ])('an administrator who finishes while %s is being saved wins: nothing is written', async (_, index) => {
    const { svc, db } = noAccess({ claimed: false });
    const admin = db.addAdmin('root', { mustSetupCredentials: true });
    db.beforeTransaction = () => { admin.mustSetupCredentials = false; };
    await expect(everyAction(svc)[index]()).rejects.toMatchObject(refused);
    expect(db.s.branding).toHaveLength(0);
    expect(db.s.tenants).toHaveLength(3);
    expect(db.s.audit).toHaveLength(0);
  });

  it('with support access, a claimed customer is changed as before and the trail has no set-up marker', async () => {
    const { svc, db, onboarding, support } = setup();
    for (const act of everyAction(svc)) await act();
    expect(support.assertReach.mock.calls.map((c) => c[1])).toEqual(['root', 'root', 'location', 'root', 'location']);
    expect(details(db, 'CUSTOMER_BRANDING_UPDATED')).not.toHaveProperty('provisioning');
    expect(details(db, 'CUSTOMER_LOCATION_CREATED')).not.toHaveProperty('provisioning');
    expect((onboarding.createInvite.mock.calls as unknown[][]).every((c) => c.length === 1)).toBe(true);
  });

  it('never reaches another organisation, a location id, or an unknown id', async () => {
    const { svc, db, onboarding } = noAccess({ claimed: false });
    db.addAdmin('foreign');
    const missing = { status: 404 };
    await expect(svc.createLocation('root', { name: 'X', parentId: 'foreign' }, actor)).rejects.toMatchObject(missing);
    await expect(svc.invite('root', { email: 'a@example.test', tenantId: 'foreign' }, actor)).rejects.toMatchObject(missing);
    for (const id of ['location', 'nobody']) {
      await expect(svc.updateBranding(id, { displayName: 'X' }, actor)).rejects.toMatchObject(missing);
      await expect(svc.createLocation(id, { name: 'X' }, actor)).rejects.toMatchObject(missing);
      await expect(svc.invite(id, { email: 'a@example.test' }, actor)).rejects.toMatchObject(missing);
    }
    // The claimed neighbour is judged on its own administrators.
    await expect(svc.updateBranding('foreign', { displayName: 'X' }, actor)).rejects.toMatchObject(refused);
    expect(db.s.tenants).toHaveLength(3);
    expect(db.s.audit).toHaveLength(0);
    expect(onboarding.createInvite).not.toHaveBeenCalled();
  });

  it('billing stays behind support access, claimed or not', async () => {
    const { svc, stripe } = noAccess({ claimed: false });
    await expect(
      svc.cardSeats('root', { quantity: 2, confirmProration: true }, actor),
    ).rejects.toMatchObject(refused);
    expect(stripe.setSeatQuantity).not.toHaveBeenCalled();
  });

  it('changes nothing when it cannot be established who runs the customer', async () => {
    const { svc, db } = noAccess({ claimed: false });
    const user = { findMany: async () => { throw new Error('database away'); } };
    (svc as any).prisma = { client: { ...db.client, user } };
    await expect(svc.createLocation('root', { name: 'X' }, actor)).rejects.toThrow('database away');
    expect(db.s.tenants).toHaveLength(3);
  });
});
