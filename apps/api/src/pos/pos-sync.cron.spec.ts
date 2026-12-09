import { PosSyncCron } from './pos-sync.cron';

describe('POS sync cadence', () => {
  afterEach(() => jest.restoreAllMocks());

  it('checks Toast every five minutes while preserving hourly sync for other providers', async () => {
    const connections = [
      { id: 'toast-1', providerId: 'toast', tenantId: 'tenant-1' },
      { id: 'square-1', providerId: 'square', tenantId: 'tenant-1' },
    ];
    const prisma = { client: { posProviderConnection: { findMany: jest.fn().mockResolvedValue(connections) } } };
    const svc = { syncToastIfChanged: jest.fn().mockResolvedValue(false), syncConnection: jest.fn().mockResolvedValue({ status: 'ok' }) };
    const cron = new PosSyncCron(prisma as any, svc as any);
    const now = jest.spyOn(Date, 'now');

    now.mockReturnValue(Date.parse('2026-09-22T12:01:00Z'));
    await (cron as any).tick();
    now.mockReturnValue(Date.parse('2026-09-22T12:04:00Z'));
    await (cron as any).tick();
    expect(svc.syncToastIfChanged).toHaveBeenCalledTimes(1);
    expect(svc.syncConnection).toHaveBeenCalledTimes(1);

    now.mockReturnValue(Date.parse('2026-09-22T12:06:00Z'));
    await (cron as any).tick();
    expect(svc.syncToastIfChanged).toHaveBeenCalledTimes(2);
    expect(svc.syncConnection).toHaveBeenCalledTimes(1);

    now.mockReturnValue(Date.parse('2026-09-22T13:01:00Z'));
    await (cron as any).tick();
    expect(svc.syncToastIfChanged).toHaveBeenCalledTimes(3);
    expect(svc.syncConnection).toHaveBeenCalledTimes(2);
  });
});

/**
 * A connection whose last sync failed is retried by the schedule, more slowly
 * the longer it has been failing; a connection that needs the customer to
 * reconnect is left alone.
 */
describe('POS sync retry of failed connections', () => {
  const HOUR = 60 * 60 * 1000;
  const T0 = Date.parse('2026-12-05T12:01:00Z');

  /** A findMany that honours the status filter the cron sends. */
  function makePrisma(rows: any[]) {
    const findMany = jest.fn(async ({ where }: any = {}) => {
      const want = where?.status;
      return rows.filter((r) => {
        if (want === undefined) return true;
        if (typeof want === 'string') return r.status === want;
        return Array.isArray(want.in) && want.in.includes(r.status);
      });
    });
    return { client: { posProviderConnection: { findMany } } };
  }
  const svcMock = () => ({
    syncToastIfChanged: jest.fn().mockResolvedValue(false),
    syncConnection: jest.fn().mockResolvedValue({ status: 'ok' }),
  });
  const errorRow = (over: Record<string, unknown> = {}): any => ({
    id: 'clover-1', providerId: 'clover', tenantId: 'tenant-1', status: 'ERROR',
    lastSyncedAt: new Date(T0 - 2 * HOUR), updatedAt: new Date(T0 - HOUR), createdAt: new Date(T0 - 100 * HOUR),
    ...over,
  });

  afterEach(() => {
    jest.restoreAllMocks();
    delete process.env.POS_ERROR_RETRY_DISABLED;
  });

  it('retries an ERROR connection on the next hourly run', async () => {
    const svc = svcMock();
    const cron = new PosSyncCron(makePrisma([errorRow()]) as any, svc as any);
    jest.spyOn(Date, 'now').mockReturnValue(T0);
    await (cron as any).tick();
    expect(svc.syncConnection).toHaveBeenCalledTimes(1);
    expect(svc.syncConnection).toHaveBeenCalledWith('tenant-1', expect.objectContaining({ id: 'clover-1' }), null);
  });

  it('spaces retries out as the outage ages: hourly, then every 3 h, then every 6 h', async () => {
    const attempts = async (outageHours: number, sinceLastAttemptHours: number) => {
      const svc = svcMock();
      const row = errorRow({
        lastSyncedAt: new Date(T0 - outageHours * HOUR),
        updatedAt: new Date(T0 - sinceLastAttemptHours * HOUR),
      });
      const cron = new PosSyncCron(makePrisma([row]) as any, svc as any);
      jest.spyOn(Date, 'now').mockReturnValue(T0);
      await (cron as any).tick();
      jest.restoreAllMocks();
      return svc.syncConnection.mock.calls.length;
    };
    // Under 6 h of outage: every hourly run.
    expect(await attempts(3, 1)).toBe(1);
    // 6 h to 24 h: every third hour.
    expect(await attempts(10, 1)).toBe(0);
    expect(await attempts(10, 2)).toBe(0);
    expect(await attempts(10, 3)).toBe(1);
    // Beyond 24 h: every sixth hour, and it never stops.
    expect(await attempts(30, 5)).toBe(0);
    expect(await attempts(30, 6)).toBe(1);
    expect(await attempts(24 * 90, 6)).toBe(1);
  });

  it('never retries a failed connection faster than the healthy cadence, Toast included', async () => {
    const svc = svcMock();
    const row = errorRow({ id: 'toast-1', providerId: 'toast' });
    const cron = new PosSyncCron(makePrisma([row]) as any, svc as any);
    const now = jest.spyOn(Date, 'now');
    now.mockReturnValue(T0);
    await (cron as any).tick();
    // A failed Toast connection gets a full sync, not the metadata check.
    expect(svc.syncConnection).toHaveBeenCalledTimes(1);
    expect(svc.syncToastIfChanged).not.toHaveBeenCalled();
    // The attempt failed again a moment ago; the five-minute Toast ticks in
    // the same hour must not retry it.
    row.updatedAt = new Date(T0);
    for (const minutes of [5, 10, 30, 55]) {
      now.mockReturnValue(T0 + minutes * 60_000);
      await (cron as any).tick();
    }
    expect(svc.syncConnection).toHaveBeenCalledTimes(1);
    expect(svc.syncToastIfChanged).not.toHaveBeenCalled();
    now.mockReturnValue(T0 + HOUR);
    await (cron as any).tick();
    expect(svc.syncConnection).toHaveBeenCalledTimes(2);
  });

  it('uses the creation time as the outage start when a connection never synced', async () => {
    const svc = svcMock();
    const row = errorRow({ lastSyncedAt: null, createdAt: new Date(T0 - 30 * HOUR), updatedAt: new Date(T0 - 2 * HOUR) });
    const cron = new PosSyncCron(makePrisma([row]) as any, svc as any);
    jest.spyOn(Date, 'now').mockReturnValue(T0);
    await (cron as any).tick();
    expect(svc.syncConnection).not.toHaveBeenCalled();
  });

  it('does not retry a connection that needs the customer to reconnect', async () => {
    const svc = svcMock();
    const rows = [errorRow({ id: 'a', status: 'EXPIRED' }), errorRow({ id: 'b', status: 'REVOKED' }), errorRow({ id: 'c', status: 'PENDING' })];
    const cron = new PosSyncCron(makePrisma(rows) as any, svc as any);
    jest.spyOn(Date, 'now').mockReturnValue(T0);
    await (cron as any).tick();
    await cron.runAll();
    expect(svc.syncConnection).not.toHaveBeenCalled();
  });

  it('keeps syncing healthy connections alongside failed ones', async () => {
    const svc = svcMock();
    const rows = [
      errorRow({ id: 'waiting', lastSyncedAt: new Date(T0 - 30 * HOUR), updatedAt: new Date(T0 - HOUR) }),
      { id: 'healthy', providerId: 'square', tenantId: 'tenant-2', status: 'ACTIVE' },
    ];
    const cron = new PosSyncCron(makePrisma(rows) as any, svc as any);
    jest.spyOn(Date, 'now').mockReturnValue(T0);
    await (cron as any).tick();
    expect(svc.syncConnection).toHaveBeenCalledTimes(1);
    expect(svc.syncConnection).toHaveBeenCalledWith('tenant-2', expect.objectContaining({ id: 'healthy' }), null);
  });

  it('runAll includes failed connections', async () => {
    const svc = svcMock();
    const cron = new PosSyncCron(makePrisma([errorRow({ updatedAt: new Date(T0) })]) as any, svc as any);
    await cron.runAll();
    expect(svc.syncConnection).toHaveBeenCalledTimes(1);
  });

  it('POS_ERROR_RETRY_DISABLED=1 restores the previous selection: ACTIVE only', async () => {
    process.env.POS_ERROR_RETRY_DISABLED = '1';
    const svc = svcMock();
    const prisma = makePrisma([errorRow()]);
    const cron = new PosSyncCron(prisma as any, svc as any);
    jest.spyOn(Date, 'now').mockReturnValue(T0);
    await (cron as any).tick();
    await cron.runAll();
    expect(svc.syncConnection).not.toHaveBeenCalled();
    expect(prisma.client.posProviderConnection.findMany).toHaveBeenCalledWith({ where: { status: 'ACTIVE' } });
  });
});
