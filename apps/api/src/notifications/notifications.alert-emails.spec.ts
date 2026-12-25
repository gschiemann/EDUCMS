/**
 * GET / PUT /api/v1/notifications/alert-emails (2026-10-23) — a person's own
 * alert-email switch + language. Only the signed-in user's own row, strict
 * input, admins flagged eligible.
 */
import { NotificationsController } from './notifications.controller';
import { OfflineScreenScanner } from './offline-screen-scanner';

function build(user: any) {
  const row = { ...user };
  const client = {
    user: {
      findFirst: jest.fn(async ({ where }: any) => (where.id === row.id && !row.deletedAt ? row : null)),
      updateMany: jest.fn(async ({ where, data }: any) => {
        if (where.id !== row.id || row.deletedAt) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      }),
    },
    auditLog: { create: jest.fn(async () => ({})) },
    $transaction: async (work: (tx: any) => Promise<unknown>): Promise<unknown> => work(client),
  };
  const prisma = { client };
  const ctrl = new NotificationsController({} as any, prisma as any);
  const req = { user: { id: row.id, tenantId: 't1', role: row.role } };
  return { ctrl, req, row, prisma };
}

const MODE_ENV = ['CUSTOMER_ALERT_EMAILS_MODE', 'CUSTOMER_ALERT_EMAILS_DISABLED'] as const;
const savedEnv: Record<string, string | undefined> = {};
beforeEach(() => {
  for (const k of MODE_ENV) {
    savedEnv[k] = process.env[k];
    delete process.env[k];
  }
});
afterEach(() => {
  for (const k of MODE_ENV) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});

describe('alert-email preferences', () => {
  it('reads the default: ON, no language chosen, eligible for an admin — and not live (shadow is the default)', async () => {
    const { ctrl, req } = build({ id: 'u1', role: 'SCHOOL_ADMIN', alertEmailsEnabled: true, alertEmailLocale: null });
    await expect(ctrl.getAlertEmails(req)).resolves.toEqual({ enabled: true, locale: null, eligible: true, mode: 'shadow', live: false });
  });

  it('a contributor is not eligible (they never receive alert emails)', async () => {
    const { ctrl, req } = build({ id: 'u1', role: 'CONTRIBUTOR', alertEmailsEnabled: true, alertEmailLocale: null });
    await expect(ctrl.getAlertEmails(req)).resolves.toMatchObject({ eligible: false });
  });

  it('turns them off and sets the language — on the caller’s own row only', async () => {
    const { ctrl, req, row, prisma } = build({ id: 'u1', role: 'DISTRICT_ADMIN', alertEmailsEnabled: true, alertEmailLocale: null });
    await expect(ctrl.setAlertEmails(req, { enabled: false, locale: 'es' })).resolves.toEqual({
      enabled: false,
      locale: 'es',
      eligible: true,
      mode: 'shadow',
      live: false,
    });
    expect(row).toMatchObject({ alertEmailsEnabled: false, alertEmailLocale: 'es' });
    expect(prisma.client.user.updateMany.mock.calls[0][0].where).toEqual({ id: 'u1', deletedAt: null });
  });

  it('refuses junk', async () => {
    const { ctrl, req } = build({ id: 'u1', role: 'SCHOOL_ADMIN', alertEmailsEnabled: true, alertEmailLocale: null });
    await expect(ctrl.setAlertEmails(req, { enabled: 'yes' })).rejects.toMatchObject({ status: 400 });
    await expect(ctrl.setAlertEmails(req, { locale: 'fr' })).rejects.toMatchObject({ status: 400 });
    await expect(ctrl.setAlertEmails(req, {})).rejects.toMatchObject({ status: 400 });
  });

  it('a request with no tenant (a device token) is refused before any read', async () => {
    const { ctrl, prisma } = build({ id: 'u1', role: 'SCHOOL_ADMIN', alertEmailsEnabled: true });
    await expect(ctrl.getAlertEmails({ user: { id: 'u1' } })).rejects.toBeTruthy();
    expect(prisma.client.user.findFirst).not.toHaveBeenCalled();
  });
});

describe('alert-email preferences report whether the sender is live', () => {
  const admin = { id: 'u1', role: 'SCHOOL_ADMIN', alertEmailsEnabled: true, alertEmailLocale: null };

  it('CUSTOMER_ALERT_EMAILS_MODE=on → mode on, live', async () => {
    process.env.CUSTOMER_ALERT_EMAILS_MODE = 'on';
    const { ctrl, req } = build(admin);
    await expect(ctrl.getAlertEmails(req)).resolves.toMatchObject({ mode: 'on', live: true });
  });

  it('CUSTOMER_ALERT_EMAILS_MODE=shadow → not live', async () => {
    process.env.CUSTOMER_ALERT_EMAILS_MODE = 'shadow';
    const { ctrl, req } = build(admin);
    await expect(ctrl.getAlertEmails(req)).resolves.toMatchObject({ mode: 'shadow', live: false });
  });

  it('CUSTOMER_ALERT_EMAILS_MODE=off → not live', async () => {
    process.env.CUSTOMER_ALERT_EMAILS_MODE = 'off';
    const { ctrl, req } = build(admin);
    await expect(ctrl.getAlertEmails(req)).resolves.toMatchObject({ mode: 'off', live: false });
  });

  it('an unknown value reads as shadow → not live', async () => {
    process.env.CUSTOMER_ALERT_EMAILS_MODE = 'onn';
    const { ctrl, req } = build(admin);
    await expect(ctrl.getAlertEmails(req)).resolves.toMatchObject({ mode: 'shadow', live: false });
  });

  it('the kill switch wins over mode on → off, not live', async () => {
    process.env.CUSTOMER_ALERT_EMAILS_MODE = 'on';
    process.env.CUSTOMER_ALERT_EMAILS_DISABLED = '1';
    const { ctrl, req } = build(admin);
    await expect(ctrl.getAlertEmails(req)).resolves.toMatchObject({ mode: 'off', live: false });
  });

  it('a save answers with the same live state', async () => {
    process.env.CUSTOMER_ALERT_EMAILS_MODE = 'on';
    const { ctrl, req } = build(admin);
    await expect(ctrl.setAlertEmails(req, { enabled: false })).resolves.toMatchObject({ enabled: false, mode: 'on', live: true });
  });
});

describe('the offline scanner hands its read to the alert emails — and survives them failing', () => {
  it('passes the scan result through; a throwing alert worker does not fail the tick', async () => {
    const result = { found: 1, notified: 0, infraEvents: 0, crossings: 0, recovered: 0, seeded: false, offline: [] };
    const notifications = { scanOfflineScreens: jest.fn(async () => result) };
    const alertEmails = { onOfflineScan: jest.fn(async () => { throw new Error('boom'); }) };
    const lease = { tryAcquire: jest.fn(async () => ({ leader: true })) };
    const scanner = new OfflineScreenScanner(notifications as any, lease as any, alertEmails as any);
    await expect((scanner as any).tick(5)).resolves.toBeUndefined();
    expect(alertEmails.onOfflineScan).toHaveBeenCalledWith(result);
    expect((scanner as any).running).toBe(false);
  });
});
