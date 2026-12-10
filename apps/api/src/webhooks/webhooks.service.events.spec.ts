/**
 * Webhook event subscriptions accept only events the platform delivers.
 *
 * `emergency.cleared` was once offered and accepted, but nothing dispatches
 * it, so a receiver subscribed to it never gets an all-clear. New
 * subscriptions to it are refused with a message that says so; webhooks
 * saved earlier with it still list it (read path unchanged).
 */
import { BadRequestException } from '@nestjs/common';
import { WebhooksService } from './webhooks.service';

function makePrisma(rows: any[] = []) {
  const tx = {
    tenantWebhook: { create: jest.fn(async ({ data }: any) => ({ id: 'wh_1', ...data })) },
    auditLog: { create: jest.fn(async () => ({})) },
  };
  return {
    tx,
    prisma: {
      client: {
        tenantWebhook: { findMany: jest.fn(async () => rows) },
        $transaction: jest.fn(async (fn: any) => fn(tx)),
      },
    } as any,
  };
}

const base = { tenantId: 't1', name: 'PA bridge', url: 'https://hooks.example.com/in', actorUserId: 'u1' };

describe('WebhooksService event subscriptions', () => {
  it('accepts emergency.triggered', async () => {
    const { prisma, tx } = makePrisma();
    const svc = new WebhooksService(prisma);
    await expect(svc.create({ ...base, events: ['emergency.triggered'] })).resolves.toMatchObject({ id: 'wh_1' });
    expect(tx.tenantWebhook.create).toHaveBeenCalledTimes(1);
  });

  it('refuses a new subscription to emergency.cleared with a clear message', async () => {
    const { prisma, tx } = makePrisma();
    const svc = new WebhooksService(prisma);
    const attempt = svc.create({ ...base, events: ['emergency.triggered', 'emergency.cleared'] });
    await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.create({ ...base, events: ['emergency.cleared'] })).rejects.toThrow(
      /emergency\.cleared is not delivered yet/,
    );
    expect(tx.tenantWebhook.create).not.toHaveBeenCalled();
  });

  it('does not list emergency.cleared as an allowed event', () => {
    expect(WebhooksService.ALLOWED_EVENTS).toEqual(['emergency.triggered']);
  });

  it('still refuses an unknown event', async () => {
    const { prisma } = makePrisma();
    const svc = new WebhooksService(prisma);
    await expect(svc.create({ ...base, events: ['screen.offline'] })).rejects.toThrow(/Unknown event: screen\.offline/);
  });

  it('keeps an existing webhook subscribed to emergency.cleared readable', async () => {
    const { prisma } = makePrisma([
      { id: 'wh_old', name: 'Old', url: 'https://x.example.com', events: '["emergency.triggered","emergency.cleared"]' },
    ]);
    const svc = new WebhooksService(prisma);
    const rows = await svc.list('t1');
    expect(rows[0].events).toEqual(['emergency.triggered', 'emergency.cleared']);
    expect(prisma.client.tenantWebhook.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tenantId: 't1' } }),
    );
  });
});
