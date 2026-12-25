/**
 * What a failed POS sync leaves on the connection, and how it comes back.
 *
 *   - a provider outage leaves ERROR, which the schedule retries;
 *   - rejected credentials leave EXPIRED with a reason that tells the
 *     customer to reconnect, which the schedule does not retry;
 *   - a rejected access token is refreshed once before giving up;
 *   - a successful sync returns the connection to ACTIVE and clears the reason.
 */
import { PosService } from './pos.service';
import { PosSyncCron } from './pos-sync.cron';
import { sealCredentials } from '../streaming/creds-cipher';
import * as registry from './providers/registry';

const HOUR = 60 * 60 * 1000;
const T0 = Date.parse('2026-12-05T12:01:00Z');

function makeHarness(row: Record<string, any>) {
  const posProviderConnection = {
    findMany: jest.fn(async ({ where }: any = {}) => {
      const want = where?.status;
      const ok = want === undefined || (typeof want === 'string' ? row.status === want : want.in.includes(row.status));
      return ok ? [{ ...row }] : [];
    }),
    update: jest.fn(async ({ where, data }: any) => {
      // Every write names the tenant as well as the row.
      expect(where).toEqual({ id: row.id, tenantId: row.tenantId });
      Object.assign(row, data, { updatedAt: new Date(Date.now()) });
      return { ...row };
    }),
  };
  const client = {
    posProviderConnection,
    posCategory: { upsert: jest.fn(async () => ({})) },
    posMenuItem: { upsert: jest.fn(async () => ({})), updateMany: jest.fn(async () => ({})) },
    auditLog: { create: jest.fn(async () => ({})) },
  };
  const svc = new PosService({ client } as any, { ingestPosCatalog: jest.fn(async () => ({})) } as any);
  return { svc, client, row };
}

function makeRow(over: Record<string, any> = {}) {
  return {
    id: 'conn-1', tenantId: 'tenant-A', providerId: 'clover', status: 'ACTIVE', statusReason: null,
    lastSyncedAt: new Date(T0 - HOUR), updatedAt: new Date(T0 - HOUR), createdAt: new Date(T0 - 100 * HOUR), expiresAt: null,
    ...sealCredentials({ accessToken: 'tok-old', refreshToken: 'ref-old', storeId: 'M1' }),
    ...over,
  };
}

const SNAPSHOT = {
  categories: [{ externalId: 'c1', name: 'Mains', sortOrder: 1 }],
  items: [{ externalId: 'i1', name: 'Burger', priceCents: 899, available: true }],
};

function useConnector(over: Record<string, unknown>) {
  const connector: any = {
    refreshable: true,
    fetchCatalog: jest.fn(async () => SNAPSHOT),
    refreshAccessToken: jest.fn(async () => ({ accessToken: 'tok-new', refreshToken: 'ref-new', expiresAt: null, storeId: 'M1', scope: [] })),
    ...over,
  };
  jest.spyOn(registry, 'getConnector').mockReturnValue(connector);
  return connector;
}

describe('POS sync failure states', () => {
  beforeEach(() => jest.spyOn(Date, 'now').mockReturnValue(T0));
  afterEach(() => jest.restoreAllMocks());

  it('a provider outage leaves ERROR', async () => {
    const { svc, row } = makeHarness(makeRow());
    useConnector({ fetchCatalog: jest.fn(async () => { throw new Error('Clover items fetch failed: 503 upstream unavailable'); }) });
    const out = await svc.syncConnection(row.tenantId, row, null);
    expect(out.status).toBe('error');
    expect(row.status).toBe('ERROR');
    expect(row.statusReason).toContain('503');
  });

  it.each([
    ['Clover items fetch failed: 401 {"message":"Unauthorized"}'],
    ['Toast authentication failed (401). Check API access and credentials.'],
    ['Toast menu fetch failed for Main St (403). Check GUID, menus:read access and published menu.'],
  ])('rejected credentials leave EXPIRED and ask for a reconnect: %s', async (providerError) => {
    const { svc, row } = makeHarness(makeRow());
    useConnector({ refreshable: false, fetchCatalog: jest.fn(async () => { throw new Error(providerError); }) });
    const out = await svc.syncConnection(row.tenantId, row, null);
    expect(out.status).toBe('error');
    expect(row.status).toBe('EXPIRED');
    expect(row.statusReason).toMatch(/reconnect/i);
    expect(out.message).toMatch(/reconnect/i);
    expect(row.statusReason.length).toBeLessThanOrEqual(250);
  });

  it.each([
    ['Clover items fetch failed: 429 rate limited'],
    ['Clover items fetch failed: 500 {"id":"401403"}'],
    ['Clover items fetch failed: 404 not found'],
    ['fetch failed'],
  ])('a failure that is not a credential rejection stays retryable: %s', async (providerError) => {
    const { svc, row } = makeHarness(makeRow());
    useConnector({ fetchCatalog: jest.fn(async () => { throw new Error(providerError); }) });
    await svc.syncConnection(row.tenantId, row, null);
    expect(row.status).toBe('ERROR');
  });

  it('refreshes a rejected access token once and completes the sync', async () => {
    const { svc, row } = makeHarness(makeRow());
    const fetchCatalog = jest.fn()
      .mockRejectedValueOnce(new Error('Clover items fetch failed: 401 Unauthorized'))
      .mockResolvedValueOnce(SNAPSHOT);
    const connector = useConnector({ fetchCatalog });
    const out = await svc.syncConnection(row.tenantId, row, null);
    expect(out.status).toBe('ok');
    expect(connector.refreshAccessToken).toHaveBeenCalledTimes(1);
    expect(fetchCatalog).toHaveBeenCalledTimes(2);
    expect(fetchCatalog.mock.calls[1][0]).toBe('tok-new');
    expect(row.status).toBe('ACTIVE');
  });

  it('a rejected refresh token leaves EXPIRED', async () => {
    const { svc, row } = makeHarness(makeRow());
    const connector = useConnector({
      fetchCatalog: jest.fn(async () => { throw new Error('Clover items fetch failed: 401 Unauthorized'); }),
      refreshAccessToken: jest.fn(async () => { throw new Error('Clover token refresh failed: 400 {"error":"invalid_grant"}'); }),
    });
    await svc.syncConnection(row.tenantId, row, null);
    expect(connector.refreshAccessToken).toHaveBeenCalledTimes(1);
    expect(connector.fetchCatalog).toHaveBeenCalledTimes(1);
    expect(row.status).toBe('EXPIRED');
  });

  it('a refresh that could not reach the provider stays retryable', async () => {
    const { svc, row } = makeHarness(makeRow());
    useConnector({
      fetchCatalog: jest.fn(async () => { throw new Error('Clover items fetch failed: 401 Unauthorized'); }),
      refreshAccessToken: jest.fn(async () => { throw new Error('Clover token refresh failed: 502 bad gateway'); }),
    });
    await svc.syncConnection(row.tenantId, row, null);
    expect(row.status).toBe('ERROR');
  });

  it('a successful sync returns an ERROR connection to ACTIVE and clears the reason', async () => {
    const { svc, row } = makeHarness(makeRow({ status: 'ERROR', statusReason: 'Clover catalog fetch failed: 503', lastSyncedAt: null }));
    useConnector({});
    const out = await svc.syncConnection(row.tenantId, row, null);
    expect(out.status).toBe('ok');
    expect(row.status).toBe('ACTIVE');
    expect(row.statusReason).toBeNull();
    expect(row.lastSyncedAt).toBeInstanceOf(Date);
  });
});

describe('POS scheduled sync recovers a failed connection', () => {
  afterEach(() => jest.restoreAllMocks());

  it('one failed hourly sync is retried an hour later and the connection returns to ACTIVE', async () => {
    const { svc, client, row } = makeHarness(makeRow());
    const fetchCatalog = jest.fn()
      .mockRejectedValueOnce(new Error('Clover items fetch failed: 503 upstream unavailable'))
      .mockResolvedValue(SNAPSHOT);
    useConnector({ fetchCatalog });
    const cron = new PosSyncCron({ client } as any, svc);
    const now = jest.spyOn(Date, 'now');

    now.mockReturnValue(T0);
    await (cron as any).tick();
    expect(row.status).toBe('ERROR');

    now.mockReturnValue(T0 + HOUR);
    await (cron as any).tick();
    expect(fetchCatalog).toHaveBeenCalledTimes(2);
    expect(row.status).toBe('ACTIVE');
    expect(row.statusReason).toBeNull();
  });

  it('a connection with rejected credentials is not called again by the schedule', async () => {
    const { svc, client, row } = makeHarness(makeRow());
    const fetchCatalog = jest.fn(async () => { throw new Error('Shopify products fetch failed: 401 Unauthorized'); });
    useConnector({ refreshable: false, fetchCatalog });
    const cron = new PosSyncCron({ client } as any, svc);
    const now = jest.spyOn(Date, 'now');
    for (let h = 0; h < 30; h++) {
      now.mockReturnValue(T0 + h * HOUR);
      await (cron as any).tick();
    }
    expect(row.status).toBe('EXPIRED');
    expect(fetchCatalog).toHaveBeenCalledTimes(1);
  });
});
