/**
 * USB export — one at a time in this process, never two for one tenant.
 *
 * The package is assembled in the API process's memory, so a second export
 * while one is running is answered at once with a retryable 429 instead of
 * being built alongside the first. Every way an export can end — success, a
 * refused request, an error thrown part-way, the browser going away, the build
 * running out of time — must hand the turn back, or the next export would be
 * refused for nothing.
 */

import 'reflect-metadata';
import { EventEmitter } from 'events';
import { HttpException } from '@nestjs/common';
import JSZip from 'jszip';

jest.mock('../branding/safe-fetch', () => ({ safeFetch: jest.fn() }));
import { safeFetch } from '../branding/safe-fetch';
import { UsbExportController } from './usb-export.controller';
import { UsbExportGate, usbExportGate } from './usb-export-gate';

const mockedSafeFetch = safeFetch as jest.MockedFunction<any>;
const KEY_HEX =
  '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const Ctl = UsbExportController as any;
const DEFAULT_BUDGET_MS = 14 * 60_000;
const INITIAL_BUDGET_MS = Ctl.buildBudgetMs;

function item(n: number, extra: Record<string, unknown> = {}) {
  return {
    id: `it-${n}`,
    durationMs: 5000,
    sequenceOrder: n,
    transitionType: null,
    assetId: `as-${n}`,
    asset: {
      id: `as-${n}`,
      fileUrl: `https://cdn.test/f${n}.mp4`,
      mimeType: 'video/mp4',
      fileHash: null,
    },
    ...extra,
  };
}

function harness(
  opts: { tenantId?: string; items?: any[]; playlistFindMany?: jest.Mock } = {},
) {
  const tenantId = opts.tenantId ?? 'tenant-1';
  const tenant = {
    id: tenantId,
    slug: tenantId,
    usbIngestKey: KEY_HEX,
    emergencyPlaylistId: null,
  };
  const playlist = {
    id: 'pl-1',
    name: 'Lobby',
    template: null,
    items: opts.items ?? [item(0), item(1)],
  };
  const client = {
    tenant: {
      findUnique: jest.fn(async () => tenant),
      update: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    schedule: { findMany: jest.fn(async () => []) },
    screen: { findUnique: jest.fn().mockResolvedValue(null) },
    playlist: {
      findMany: opts.playlistFindMany ?? jest.fn(async () => [playlist]),
    },
    asset: { update: jest.fn().mockResolvedValue({}) },
    auditLog: { create: jest.fn().mockResolvedValue({}) },
  };
  const controller = new UsbExportController({ client } as any);
  const req = { user: { id: 'user-1', tenantId } } as any;
  return { controller, req, client };
}

/** An express-like response: headers, the buffer given to end(), and 'close'. */
function makeRes() {
  const res: any = new EventEmitter();
  res.headers = {} as Record<string, string>;
  res.body = null as Buffer | null;
  res.writableFinished = false;
  res.setHeader = (k: string, v: string) => {
    res.headers[k] = v;
  };
  res.end = (buf: Buffer) => {
    res.body = buf;
    res.writableEnded = true;
    res.writableFinished = true;
  };
  return res;
}

/**
 * A response whose caller downloads slowly: end() only queues the package.
 * It stays in this process until the test calls sent() (the last byte left)
 * or dropped() (the caller went away part-way through the download).
 */
function makeSlowRes() {
  const res = makeRes();
  res.end = (buf: Buffer) => {
    res.body = buf;
    res.writableEnded = true;
  };
  res.sent = () => {
    res.writableFinished = true;
    res.emit('finish');
    res.emit('close');
  };
  res.dropped = () => {
    res.destroyed = true;
    res.emit('close');
  };
  return res;
}

/** Lets every already-queued microtask and timer callback run. */
const settle = () => new Promise<void>((r) => setTimeout(r, 50));

const BODY = { playlistIds: ['pl-1'] };
const bytesFor = (url: string) => ({
  body: Buffer.from(`bytes:${url}`),
  contentType: 'video/mp4',
  finalUrl: url,
  status: 200,
});

/** A download the test finishes by hand, so an export can be held "running". */
function heldFetch() {
  let finish!: () => void;
  const started = new Promise<void>((resolveStarted) => {
    mockedSafeFetch.mockImplementationOnce(
      (url: string) =>
        new Promise((resolve) => {
          finish = () => resolve(bytesFor(url));
          resolveStarted();
        }),
    );
  });
  return { started, finish: () => finish() };
}

/** Resolves to 'started' if the download begins, 'never' if it has not within 250 ms. */
function startedOrNever(started: Promise<void>): Promise<'started' | 'never'> {
  return Promise.race([
    started.then(() => 'started' as const),
    new Promise<'never'>((r) => setTimeout(() => r('never'), 250)),
  ]);
}

async function expectBusy(p: Promise<unknown>, res: any) {
  const err = await p.then(
    () => new Error('the export was built instead of being refused as busy'),
    (e) => e,
  );
  expect(err).toBeInstanceOf(HttpException);
  expect(err.getStatus()).toBe(429);
  expect(err.getResponse()).toMatchObject({ code: 'USB_EXPORT_BUSY' });
  expect(res.headers['Retry-After']).toBe('60');
  expect(res.body).toBeNull();
}

async function expectExportWorks(tenantId = 'tenant-1') {
  mockedSafeFetch.mockReset();
  mockedSafeFetch.mockImplementation(async (url: string) => bytesFor(url));
  const { controller, req } = harness({ tenantId });
  const res = makeRes();
  await controller.bundle(req, res, BODY);
  expect(Buffer.isBuffer(res.body)).toBe(true);
  const zip = await JSZip.loadAsync(res.body);
  const manifest = JSON.parse(
    await zip.file('edu-cms-content/manifest.json')!.async('string'),
  );
  expect(manifest.assetCount).toBe(2);
  return manifest;
}

beforeEach(() => {
  mockedSafeFetch.mockReset();
  mockedSafeFetch.mockImplementation(async (url: string) => bytesFor(url));
});

afterEach(() => {
  jest.restoreAllMocks();
  Ctl.buildBudgetMs = DEFAULT_BUDGET_MS;
  usbExportGate.reset();
});

describe('USB export — one at a time', () => {
  it('has a 14-minute build budget', () => {
    expect(INITIAL_BUDGET_MS).toBe(DEFAULT_BUDGET_MS);
  });

  it('refuses a second export for the same tenant while one is running, then lets the first finish', async () => {
    const hold = heldFetch();
    const a = harness();
    const resA = makeRes();
    const first = a.controller.bundle(a.req, resA, BODY);
    expect(await startedOrNever(hold.started)).toBe('started');

    const b = harness();
    const resB = makeRes();
    await expectBusy(b.controller.bundle(b.req, resB, BODY), resB);
    // Refused before any work: no query, no download.
    expect(b.client.tenant.findUnique).not.toHaveBeenCalled();
    expect(mockedSafeFetch).toHaveBeenCalledTimes(1);

    hold.finish();
    await first;
    expect(Buffer.isBuffer(resA.body)).toBe(true);
    expect(usbExportGate.active()).toBe(0);
  });

  it('refuses another tenant too while one export is running (one per process)', async () => {
    const hold = heldFetch();
    const a = harness({ tenantId: 'tenant-1' });
    const first = a.controller.bundle(a.req, makeRes(), BODY);
    expect(await startedOrNever(hold.started)).toBe('started');

    const b = harness({ tenantId: 'tenant-2' });
    const resB = makeRes();
    await expectBusy(b.controller.bundle(b.req, resB, BODY), resB);

    hold.finish();
    await first;
  });

  it('hands the turn back after a successful export', async () => {
    await expectExportWorks();
    expect(usbExportGate.active()).toBe(0);
    await expectExportWorks('tenant-2');
    await expectExportWorks();
  });

  it('hands the turn back when the request is refused before the build starts', async () => {
    const hold = heldFetch();
    const { controller, req } = harness();
    const refused = controller.bundle(req, makeRes(), { playlistIds: [] });
    await expect(refused).rejects.toMatchObject({ status: 400 });
    expect(usbExportGate.active()).toBe(0);
    // The turn is free: the next export starts downloading.
    const next = harness();
    const run = next.controller.bundle(next.req, makeRes(), BODY);
    expect(await startedOrNever(hold.started)).toBe('started');
    hold.finish();
    await run;
  });

  it('hands the turn back when a query throws', async () => {
    const { controller, req } = harness({
      playlistFindMany: jest.fn().mockRejectedValue(new Error('db down')),
    });
    await expect(controller.bundle(req, makeRes(), BODY)).rejects.toThrow(
      'db down',
    );
    expect(usbExportGate.active()).toBe(0);
    await expectExportWorks();
  });

  it('hands the turn back when an error is thrown part-way through the build', async () => {
    // The first file is already downloaded when the second item blows up.
    const broken = item(1);
    Object.defineProperty(broken, 'durationMs', {
      get() {
        throw new Error('boom mid-build');
      },
    });
    const { controller, req } = harness({ items: [item(0), broken] });
    const res = makeRes();
    // While it is running the turn is taken …
    let activeDuringBuild = -1;
    mockedSafeFetch.mockImplementationOnce(async (url: string) => {
      activeDuringBuild = usbExportGate.active();
      return bytesFor(url);
    });
    await expect(controller.bundle(req, res, BODY)).rejects.toThrow(
      'boom mid-build',
    );
    expect(activeDuringBuild).toBe(1);
    expect(mockedSafeFetch).toHaveBeenCalledTimes(2);
    expect(res.body).toBeNull();
    // … and the throw gives it back.
    expect(usbExportGate.active()).toBe(0);
    await expectExportWorks();
  });

  it('stops and hands the turn back when the browser goes away mid-build', async () => {
    const hold = heldFetch();
    const { controller, req, client } = harness();
    const res = makeRes();
    const run = controller.bundle(req, res, BODY);
    expect(await startedOrNever(hold.started)).toBe('started');
    expect(usbExportGate.active()).toBe(1);

    res.emit('close'); // connection closed before a response was written
    hold.finish();
    await run;

    // The second file is never downloaded, nothing is written or recorded.
    expect(mockedSafeFetch).toHaveBeenCalledTimes(1);
    expect(res.body).toBeNull();
    expect(client.auditLog.create).not.toHaveBeenCalled();
    expect(usbExportGate.active()).toBe(0);
    await expectExportWorks();
  });

  it('a close after the response was written is not a cancellation, and leaves no listener behind', async () => {
    const { controller, req, client } = harness();
    const res = makeRes();
    await controller.bundle(req, res, BODY);
    res.emit('close');
    expect(Buffer.isBuffer(res.body)).toBe(true);
    expect(client.auditLog.create).toHaveBeenCalledTimes(1);
    expect(res.listenerCount('close')).toBe(0);
  });

  it('keeps the turn until the package has left this process, then hands it back', async () => {
    const { controller, req, client } = harness();
    const res = makeSlowRes();
    let returned = false;
    const run = controller.bundle(req, res, BODY).then(() => {
      returned = true;
    });
    await settle();
    // Built and queued, but the caller has not received it yet.
    expect(Buffer.isBuffer(res.body)).toBe(true);
    expect(client.auditLog.create).toHaveBeenCalledTimes(1);
    expect(returned).toBe(false);
    expect(usbExportGate.active()).toBe(1);

    const b = harness();
    const resB = makeRes();
    await expectBusy(b.controller.bundle(b.req, resB, BODY), resB);
    const c = harness({ tenantId: 'tenant-2' });
    const resC = makeRes();
    await expectBusy(c.controller.bundle(c.req, resC, BODY), resC);

    res.sent();
    await run;
    expect(usbExportGate.active()).toBe(0);
    expect(res.listenerCount('close')).toBe(0);
    expect(res.listenerCount('finish')).toBe(0);
    await expectExportWorks();
  });

  it('hands the turn back when the caller goes away part-way through the download', async () => {
    const { controller, req } = harness();
    const res = makeSlowRes();
    let returned = false;
    const run = controller.bundle(req, res, BODY).then(() => {
      returned = true;
    });
    await settle();
    expect(returned).toBe(false);
    expect(usbExportGate.active()).toBe(1);

    res.dropped();
    await run;
    expect(usbExportGate.active()).toBe(0);
    expect(res.listenerCount('close')).toBe(0);
    await expectExportWorks();
  });

  it('does not build for a caller who had already gone when the request was handled', async () => {
    const { controller, req, client } = harness();
    const res = makeRes();
    res.destroyed = true; // the connection closed before the handler ran
    await controller.bundle(req, res, BODY);
    expect(mockedSafeFetch).not.toHaveBeenCalled();
    expect(client.auditLog.create).not.toHaveBeenCalled();
    expect(res.body).toBeNull();
    expect(usbExportGate.active()).toBe(0);
    await expectExportWorks();
  });

  it('fails with a clear answer and hands the turn back when the build runs out of time', async () => {
    Ctl.buildBudgetMs = 60_000;
    let clock = 1_800_000_000_000;
    jest.spyOn(Date, 'now').mockImplementation(() => clock);
    // The first download uses up the whole budget.
    mockedSafeFetch.mockImplementationOnce(async (url: string) => {
      clock += 61_000;
      return bytesFor(url);
    });
    const { controller, req, client } = harness();
    const res = makeRes();

    const err = await controller.bundle(req, res, BODY).then(
      () => null,
      (e) => e,
    );
    expect(err).toBeInstanceOf(HttpException);
    expect(err.getStatus()).toBe(503);
    expect(err.getResponse()).toMatchObject({ code: 'USB_EXPORT_TIMED_OUT' });
    expect(mockedSafeFetch).toHaveBeenCalledTimes(1);
    expect(res.body).toBeNull();
    expect(client.auditLog.create).not.toHaveBeenCalled();
    expect(usbExportGate.active()).toBe(0);

    jest.restoreAllMocks();
    await expectExportWorks();
  });

  it('a download cut short by the build budget fails the export instead of being left out of it', async () => {
    Ctl.buildBudgetMs = 60_000;
    let clock = 1_800_000_000_000;
    jest.spyOn(Date, 'now').mockImplementation(() => clock);
    mockedSafeFetch.mockImplementationOnce(async () => {
      clock += 60_000;
      throw new Error('deadline');
    });
    const { controller, req } = harness();
    const res = makeRes();
    const err = await controller.bundle(req, res, BODY).then(
      () => null,
      (e) => e,
    );
    expect(err?.getResponse?.()).toMatchObject({
      code: 'USB_EXPORT_TIMED_OUT',
    });
    expect(res.body).toBeNull();
    expect(usbExportGate.active()).toBe(0);
  });

  it('never lets one download run past what is left of the build budget', async () => {
    Ctl.buildBudgetMs = 60_000;
    let clock = 1_800_000_000_000;
    jest.spyOn(Date, 'now').mockImplementation(() => clock);
    mockedSafeFetch.mockImplementationOnce(async (url: string) => {
      clock += 45_000;
      return bytesFor(url);
    });
    const { controller, req } = harness();
    await controller.bundle(req, makeRes(), BODY);
    expect(mockedSafeFetch.mock.calls[0][1].deadlineMs).toBe(60_000);
    expect(mockedSafeFetch.mock.calls[1][1].deadlineMs).toBe(15_000);
  });

  it('keeps the per-file size and idle limits it had', async () => {
    const { controller, req } = harness();
    await controller.bundle(req, makeRes(), BODY);
    const opts = mockedSafeFetch.mock.calls[0][1];
    expect(opts.maxBytes).toBe(600 * 1024 * 1024);
    expect(opts.timeoutMs).toBe(120_000);
    expect(opts.deadlineMs).toBeLessThanOrEqual(DEFAULT_BUDGET_MS);
    expect(opts.deadlineMs).toBeGreaterThan(DEFAULT_BUDGET_MS - 60_000);
  });
});

describe('UsbExportGate', () => {
  it('allows one export per tenant even when more than one slot is free', () => {
    const gate = new UsbExportGate(2);
    const a = gate.acquire('t1', 1000);
    expect(a).not.toBeNull();
    expect(gate.acquire('t1', 1000)).toBeNull();
    const b = gate.acquire('t2', 1000);
    expect(b).not.toBeNull();
    expect(b!.slot).not.toBe(a!.slot);
    expect(gate.acquire('t3', 1000)).toBeNull();
    gate.release(a!);
    expect(gate.acquire('t3', 1000)).not.toBeNull();
  });

  it('release is idempotent and never frees a lease held by someone else', () => {
    const gate = new UsbExportGate(1);
    const a = gate.acquire('t1', 1000)!;
    gate.release(a);
    const b = gate.acquire('t1', 1000)!;
    gate.release(a); // a late, second release from the first holder
    expect(gate.active()).toBe(1);
    expect(gate.acquire('t2', 1000)).toBeNull();
    gate.release(b);
    expect(gate.active()).toBe(0);
  });

  it('treats a holder that never released as gone once its lease expires', () => {
    let now = 0;
    const gate = new UsbExportGate(1, () => now);
    const stuck = gate.acquire('t1', 1000)!;
    now = 999;
    expect(gate.acquire('t2', 1000)).toBeNull();
    now = 1000;
    const next = gate.acquire('t2', 1000);
    expect(next).not.toBeNull();
    // The stuck holder waking up later cannot free the new holder's lease.
    gate.release(stuck);
    expect(gate.active()).toBe(1);
    expect(gate.acquire('t1', 1000)).toBeNull();
  });
});
