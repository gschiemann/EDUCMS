/**
 * The emergency sends put EXACTLY the right bytes on the wire
 * (alert targeting, 2026-10-05), straight from the browser to the API
 * (2026-12-05).
 *
 * `emergency-target.test.ts` pins the body builders; this pins that the
 * sends actually send them — the default call (no target) produces the
 * request every trigger has always produced, and a chosen group / screen and
 * an alert's own all-clear carry their scope.
 */
import { allClearEmergency, broadcastEmergency } from '@/lib/emergency-send';
import { API_URL } from '@/lib/api-url';

const fetchMock = jest.fn();

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({ success: true, overrideId: 'ovr_123' }),
  });
  (global as unknown as { fetch: typeof fetch }).fetch = fetchMock as unknown as typeof fetch;
  // The sends log which path carried them (client log → console).
  jest.spyOn(console, 'info').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

const sent = () => {
  const [url, init] = fetchMock.mock.calls[0];
  return { url: String(url), body: String(init.body), auth: init.headers?.Authorization };
};

describe('the transport (2026-12-05): the public API URL, the bearer only, no cookies', () => {
  it('the trigger goes to `${API_URL}/emergency/trigger` with the bearer and credentials omitted', async () => {
    await broadcastEmergency({ schoolId: 't1', type: 'lockdown', triggeredBy: 'u1', token: 'tok' });
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(`${API_URL}/emergency/trigger`);
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('omit');
    expect(init.cache).toBe('no-store');
    expect(init.headers).toEqual({ 'Content-Type': 'application/json', Authorization: 'Bearer tok' });
  });

  it('the all-clear goes to `${API_URL}/emergency/<id>/all-clear` the same way', async () => {
    fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ success: true }) });
    await allClearEmergency({ schoolId: 't1', token: 'tok', overrideId: 'ovr_1' });
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(`${API_URL}/emergency/ovr_1/all-clear`);
    expect(init.credentials).toBe('omit');
    expect(init.headers).toEqual({ 'Content-Type': 'application/json', Authorization: 'Bearer tok' });
  });

  it('no token: no Authorization header (the API refuses, as before)', async () => {
    await broadcastEmergency({ schoolId: 't1', type: 'lockdown', triggeredBy: 'u1' });
    expect(fetchMock.mock.calls[0][1].headers).toEqual({ 'Content-Type': 'application/json' });
  });

  it('an all-clear that names no alert mints a fresh clear_<uuid> id, also without randomUUID', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ success: true }) });
    await allClearEmergency({ schoolId: 't1', token: 'tok' });
    const original = (crypto as { randomUUID?: unknown }).randomUUID;
    try {
      Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true });
      await allClearEmergency({ schoolId: 't1', token: 'tok' });
    } finally {
      Object.defineProperty(crypto, 'randomUUID', { value: original, configurable: true });
    }
    const ids = fetchMock.mock.calls.map(([u]) => /\/emergency\/([^/]+)\/all-clear$/.exec(String(u))?.[1]);
    for (const id of ids) expect(id).toMatch(/^clear_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(ids[0]).not.toBe(ids[1]);
  });

  it('a network failure is reported as one ("network"/"fetch"), never thrown', async () => {
    // The direct send and its one same-origin retry both fail (2026-12-05).
    fetchMock.mockRejectedValueOnce(new TypeError('Load failed')).mockRejectedValueOnce(new TypeError('Load failed'));
    await expect(broadcastEmergency({ schoolId: 't1', type: 'lockdown', triggeredBy: 'u1', token: 'tok' })).resolves.toEqual({
      success: false,
      error: 'Network error reaching the server (fetch): Load failed; through the web origin: Load failed',
    });
  });

  it('a drill refused over a live alert (409) keeps its status, reason and code', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 409,
      json: async () => ({ code: 'EMERGENCY_DRILL_BLOCKED_BY_LIVE_ALERT', message: 'A live alert is active.' }),
    });
    await expect(
      broadcastEmergency({ schoolId: 't1', type: 'lockdown', triggeredBy: 'u1', token: 'tok', isDrill: true }),
    ).resolves.toEqual({
      success: false,
      error: 'Emergency broadcast failed: 409 — A live alert is active.',
      code: 'EMERGENCY_DRILL_BLOCKED_BY_LIVE_ALERT',
    });
    expect(String(fetchMock.mock.calls[0][1].body)).toBe(
      '{"scopeType":"tenant","scopeId":"t1","overridePayload":{"severity":"CRITICAL","type":"lockdown","isDrill":true}}',
    );
  });
});

describe('broadcastEmergency', () => {
  it('All screens (no target) sends the exact pre-targeting request', async () => {
    const res = await broadcastEmergency({ schoolId: 't1', type: 'lockdown', triggeredBy: 'u1', token: 'tok' });
    expect(res).toEqual({ success: true, overrideId: 'ovr_123' });
    const { url, body, auth } = sent();
    expect(url).toMatch(/\/emergency\/trigger$/);
    expect(body).toBe('{"scopeType":"tenant","scopeId":"t1","overridePayload":{"severity":"CRITICAL","type":"lockdown"}}');
    expect(auth).toBe('Bearer tok');
  });

  it('one screen: the same request with the screen as its scope', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ success: true, overrideId: 'ovr_9', affectedScreenCount: 2 }),
    });
    const res = await broadcastEmergency({
      schoolId: 't1', type: 'medical', triggeredBy: 'u1', token: 'tok',
      target: { scopeType: 'device', scopeId: 's-lobby' },
    });
    expect(res).toEqual({ success: true, overrideId: 'ovr_9', affectedScreenCount: 2 });
    expect(sent().body).toBe('{"scopeType":"device","scopeId":"s-lobby","overridePayload":{"severity":"CRITICAL","type":"medical"}}');
  });

  it('one group', async () => {
    await broadcastEmergency({ schoolId: 't1', type: 'hold', triggeredBy: 'u1', target: { scopeType: 'group', scopeId: 'g-gym' } });
    expect(sent().body).toBe('{"scopeType":"group","scopeId":"g-gym","overridePayload":{"severity":"CRITICAL","type":"hold"}}');
  });

  it('a refused trigger is reported, never thrown', async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 403, json: async () => ({}) });
    await expect(
      broadcastEmergency({ schoolId: 't1', type: 'lockdown', triggeredBy: 'u1', target: { scopeType: 'device', scopeId: 'foreign' } }),
    ).resolves.toEqual({ success: false, error: 'Emergency broadcast failed: 403' });
  });
});

describe('allClearEmergency', () => {
  it('with no scope: the whole organisation, as before', async () => {
    fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ success: true }) });
    await allClearEmergency({ schoolId: 't1', token: 'tok', overrideId: 'ovr_1' });
    const { url, body } = sent();
    expect(url).toMatch(/\/emergency\/ovr_1\/all-clear$/);
    expect(body).toBe('{"scopeType":"tenant","scopeId":"t1"}');
  });

  it('a group / one-screen alert ends exactly itself: its id in the URL, its scope in the body', async () => {
    fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ success: true }) });
    const res = await allClearEmergency({ schoolId: 't1', token: 'tok', overrideId: 'ovr_gym', scopeType: 'group', scopeId: 'g-gym' });
    expect(res).toEqual({ success: true });
    const { url, body } = sent();
    expect(url).toMatch(/\/emergency\/ovr_gym\/all-clear$/);
    expect(body).toBe('{"scopeType":"group","scopeId":"g-gym"}');
  });

  it('a failed all-clear is reported, so no surface can claim it worked', async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({}) });
    await expect(
      allClearEmergency({ schoolId: 't1', overrideId: 'ovr_1', scopeType: 'device', scopeId: 's-lobby' }),
    ).resolves.toEqual({ success: false, error: 'All clear failed: 500' });
  });

  // EMG-01 (2026-11-21) — the server refuses an all-clear naming an alert a
  // newer one replaced. The action passes the code and the newer alert's type
  // through, and keeps the "All clear failed: <status>" head the surfaces route on.
  it('a 403 ALERT_RAISED_ABOVE is reported with its code and who raised the alert', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 403,
      json: async () => ({ error: true, code: 'ALERT_RAISED_ABOVE', message: 'm', raisedByName: 'Lincoln District', raisedById: 'd1' }),
    });
    expect(
      await allClearEmergency({ overrideId: 'ovr_1', scopeType: 'tenant', scopeId: 't1', clearedBy: 'u1', token: 'tok' } as never),
    ).toMatchObject({ success: false, code: 'ALERT_RAISED_ABOVE', raisedByName: 'Lincoln District', raisedById: 'd1' });
  });

  it('a 409 ALERT_CHANGED is reported with its code and the type of the alert that is live now', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 409,
      json: async () => ({
        code: 'ALERT_CHANGED',
        message: 'A newer LOCKDOWN alert is active.',
        requestedAlertId: 'ovr_hold',
        currentAlert: { alertId: 'ovr_lockdown', scopeType: 'tenant', scopeId: 't1', type: 'LOCKDOWN' },
      }),
    });
    await expect(allClearEmergency({ schoolId: 't1', token: 'tok', overrideId: 'ovr_hold' })).resolves.toEqual({
      success: false,
      error: 'All clear failed: 409',
      code: 'ALERT_CHANGED',
      currentAlertType: 'LOCKDOWN',
      // Review round 2 — the alert that is live now, so the next fresh CLEAR
      // can name it even when the list cannot be re-read.
      currentAlert: { alertId: 'ovr_lockdown', scopeId: 't1', type: 'LOCKDOWN', isDrill: false },
    });
    expect(sent().url).toMatch(/\/emergency\/ovr_hold\/all-clear$/);
  });

  // EMG-01 review round 1 — the body exactly as the API's method-scoped
  // filter puts it on the wire (tenant-alert-changed.filter.ts); and a body
  // that carries only the flat field still yields the type.
  it('reads the newer alert’s type from the real wire body, nested or flat', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 409,
      json: async () => ({
        error: true,
        code: 'ALERT_CHANGED',
        message: 'A newer LOCKDOWN alert is active.',
        requestedAlertId: 'ovr_hold',
        currentAlert: { alertId: 'ovr_lockdown', scopeType: 'tenant', scopeId: 't1', type: 'LOCKDOWN', severity: 'CRITICAL', isDrill: false, triggeredAt: '2026-11-21T10:00:00.000Z' },
        currentAlertId: 'ovr_lockdown',
        currentAlertType: 'LOCKDOWN',
        currentAlertSeverity: 'CRITICAL',
        currentAlertIsDrill: false,
        currentAlertTriggeredAt: '2026-11-21T10:00:00.000Z',
      }),
    });
    await expect(allClearEmergency({ schoolId: 't1', token: 'tok', overrideId: 'ovr_hold' })).resolves.toMatchObject({
      code: 'ALERT_CHANGED',
      currentAlertType: 'LOCKDOWN',
    });
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 409,
      json: async () => ({ error: true, code: 'ALERT_CHANGED', message: 'x', currentAlertType: 'EVACUATE' }),
    });
    await expect(allClearEmergency({ schoolId: 't1', token: 'tok', overrideId: 'ovr_hold' })).resolves.toMatchObject({
      code: 'ALERT_CHANGED',
      currentAlertType: 'EVACUATE',
    });
  });

  // EMG-01 review round 2.
  it('passes the live alert’s id through from the flat wire fields too, and only on ALERT_CHANGED', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 409,
      json: async () => ({ error: true, code: 'ALERT_CHANGED', currentAlertId: 'ovr_evac', currentAlertType: 'EVACUATE', currentAlertIsDrill: true }),
    });
    await expect(allClearEmergency({ schoolId: 't1', token: 'tok', overrideId: 'ovr_hold' })).resolves.toMatchObject({
      currentAlert: { alertId: 'ovr_evac', scopeId: null, type: 'EVACUATE', isDrill: true },
    });
    // Another 409 (a drill refused over a live alert, say) carries no aim.
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 409,
      json: async () => ({ error: true, code: 'LIVE_ALERT_ACTIVE', currentAlertId: 'ovr_x' }),
    });
    const other = await allClearEmergency({ schoolId: 't1', token: 'tok', overrideId: 'ovr_hold' });
    expect(other).not.toHaveProperty('currentAlert');
    // An ALERT_CHANGED with no id (an older API) carries no aim either.
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 409,
      json: async () => ({ error: true, code: 'ALERT_CHANGED', currentAlertType: 'LOCKDOWN' }),
    });
    expect(await allClearEmergency({ schoolId: 't1', token: 'tok', overrideId: 'ovr_hold' })).not.toHaveProperty('currentAlert');
  });

  it('a district all-clear reports the locations it left in their own alert; any other success body is plain success', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 201,
      json: async () => ({ success: true, affectedTenantIds: ['d1', 's2'], keptTenantIds: ['s1'] }),
    });
    await expect(allClearEmergency({ schoolId: 'd1', token: 'tok', overrideId: 'ovr_w' })).resolves.toEqual({
      success: true,
      keptTenantIds: ['s1'],
      // Review round 3 — a body without the flag reads as "not listed".
      keptListedForCaller: false,
    });
    fetchMock.mockResolvedValueOnce({ ok: true, status: 201, json: async () => ({ success: true, keptTenantIds: [] }) });
    await expect(allClearEmergency({ schoolId: 'd1', token: 'tok', overrideId: 'ovr_w' })).resolves.toEqual({ success: true });
    fetchMock.mockResolvedValueOnce({ ok: true, status: 201, json: async () => { throw new Error('no body'); } });
    await expect(allClearEmergency({ schoolId: 'd1', token: 'tok', overrideId: 'ovr_w' })).resolves.toEqual({ success: true });
  });

  // EMG-01 review round 3 — one entry per kept alert, and whether the
  // caller's own alert list shows them.
  it('passes keptListedForCaller through, and counts each kept location once', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 201,
      json: async () => ({ success: true, keptTenantIds: ['s1', 's1', 's2'], keptListedForCaller: true }),
    });
    await expect(allClearEmergency({ schoolId: 'd1', token: 'tok', overrideId: 'ovr_w' })).resolves.toEqual({
      success: true,
      keptTenantIds: ['s1', 's2'],
      keptListedForCaller: true,
    });
    // Anything but `true` is "not listed" — the copy that claims less.
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 201,
      json: async () => ({ success: true, keptTenantIds: ['annex'], keptListedForCaller: 'yes' }),
    });
    await expect(allClearEmergency({ schoolId: 's1', token: 'tok', overrideId: 'ovr_h' })).resolves.toMatchObject({
      keptListedForCaller: false,
    });
  });
});

// EMG-01 review round 3 — `fetchWithTimeout` bounds a request until its
// headers arrive, then clears its timer. A BODY that stalls after that must
// never hold the operator: the status is the verdict, and a body that does
// not arrive within 3 s reads as "no body".
describe('a response body that stalls is bounded (review round 3)', () => {
  const stalledBody = (status: number) => ({
    ok: status >= 200 && status < 300,
    status,
    json: () => new Promise<never>(() => undefined),
  });
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  /** Settle `p` while advancing fake time by `ms`; returns what it resolved with, or 'pending'. */
  const settleWithin = async <T,>(p: Promise<T>, ms: number): Promise<T | 'pending'> => {
    let out: T | 'pending' = 'pending';
    void p.then((v) => {
      out = v;
    });
    await jest.advanceTimersByTimeAsync(ms);
    return out;
  };

  it('an all-clear whose 2xx body stalls is a success, never left pending', async () => {
    fetchMock.mockResolvedValueOnce(stalledBody(201));
    const p = allClearEmergency({ schoolId: 't1', token: 'tok', overrideId: 'ovr_1' });
    // Not settled a moment before the budget…
    expect(await settleWithin(p, 2_900)).toBe('pending');
    // …and settled, as plain success, once it has passed.
    expect(await settleWithin(p, 200)).toEqual({ success: true });
  });

  it('a refused all-clear whose body stalls is still the refusal, with its status', async () => {
    fetchMock.mockResolvedValueOnce(stalledBody(409));
    const p = allClearEmergency({ schoolId: 't1', token: 'tok', overrideId: 'ovr_1' });
    expect(await settleWithin(p, 3_100)).toEqual({ success: false, error: 'All clear failed: 409' });
  });

  it('a trigger whose 2xx body stalls is a success without an overrideId (its all-clear then clears as before alert identity)', async () => {
    fetchMock.mockResolvedValueOnce(stalledBody(201));
    const p = broadcastEmergency({ schoolId: 't1', type: 'lockdown', triggeredBy: 'u1', token: 'tok' });
    expect(await settleWithin(p, 3_100)).toEqual({ success: true, overrideId: undefined });
  });

  it('a refused trigger whose body stalls is still the refusal, with its status', async () => {
    fetchMock.mockResolvedValueOnce(stalledBody(503));
    const p = broadcastEmergency({ schoolId: 't1', type: 'lockdown', triggeredBy: 'u1', token: 'tok' });
    expect(await settleWithin(p, 3_100)).toEqual({ success: false, error: 'Emergency broadcast failed: 503' });
  });

  it('a body that arrives in time is read as before', async () => {
    fetchMock.mockResolvedValueOnce({ ok: true, status: 201, json: async () => ({ success: true, overrideId: 'ovr_7' }) });
    const p = broadcastEmergency({ schoolId: 't1', type: 'lockdown', triggeredBy: 'u1', token: 'tok' });
    expect(await settleWithin(p, 0)).toEqual({ success: true, overrideId: 'ovr_7' });
  });
});

// 2026-12-05 (review) — the same-origin fallback. A browser that reaches the
// web origin but not the API host retries ONCE through POST
// /api/emergency/send, only after a failure BEFORE any HTTP response, and
// only where a duplicate cannot end a newer alert (`relayAllowed`).
describe('the same-origin fallback (2026-12-05)', () => {
  const ok = (body: unknown, status = 201) => ({ ok: true, status, headers: new Headers(), json: async () => body });
  const refused = (status: number, body: unknown = {}) => ({ ok: false, status, headers: new Headers(), json: async () => body });
  const blocked = () => new TypeError('Failed to fetch');
  const hung = (_u: string, init: RequestInit) =>
    new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    });
  const relayCall = (n = 1) => {
    const [url, init] = fetchMock.mock.calls[n];
    return { url: String(url), init, sent: JSON.parse(String(init.body)) };
  };
  beforeEach(() => {
    jest.spyOn(console, 'info').mockImplementation(() => undefined);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('direct success: one request, to the API, no fallback', async () => {
    fetchMock.mockResolvedValueOnce(ok({ success: true, overrideId: 'ovr_1' }));
    await expect(broadcastEmergency({ schoolId: 't1', type: 'lockdown', triggeredBy: 'u1', token: 'tok' })).resolves.toEqual({
      success: true,
      overrideId: 'ovr_1',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toBe(`${API_URL}/emergency/trigger`);
    expect(console.info).toHaveBeenCalledWith('[emergency]', 'trigger answered', { via: 'direct', status: 201 });
  });

  it('direct network failure → the trigger is sent once through /api/emergency/send, with the bearer and no cookie', async () => {
    fetchMock
      .mockRejectedValueOnce(blocked())
      .mockResolvedValueOnce(ok({ success: true, overrideId: 'ovr_2', affectedScreenCount: 3 }));
    await expect(
      broadcastEmergency({
        schoolId: 't1', type: 'lockdown', triggeredBy: 'u1', token: 'tok',
        target: { scopeType: 'group', scopeId: 'g1' },
      }),
    ).resolves.toEqual({ success: true, overrideId: 'ovr_2', affectedScreenCount: 3 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const r = relayCall();
    expect(r.url).toBe('/api/emergency/send');
    expect(r.init.method).toBe('POST');
    expect(r.init.credentials).toBe('omit');
    expect(r.init.cache).toBe('no-store');
    expect(r.init.headers).toEqual({ 'Content-Type': 'application/json', 'x-venueos-session': '1', Authorization: 'Bearer tok' });
    // The exact body the direct request carried, wrapped with its operation.
    expect(r.sent).toEqual({ op: 'trigger', body: JSON.parse(String(fetchMock.mock.calls[0][1].body)) });
    // Logged: which path, and why the direct one failed.
    expect(console.warn).toHaveBeenCalledWith(
      '[emergency]',
      'trigger direct send failed at the network level; retrying once through the web origin',
      { via: 'relay', reason: 'TypeError: Failed to fetch' },
    );
    expect(console.info).toHaveBeenCalledWith('[emergency]', 'trigger answered', { via: 'relay', status: 201 });
  });

  it('the relay passes the API’s refusal through: a 409 keeps its status, reason and code', async () => {
    fetchMock
      .mockRejectedValueOnce(new TypeError('Load failed'))
      .mockResolvedValueOnce(refused(409, { code: 'EMERGENCY_DRILL_BLOCKED_BY_LIVE_ALERT', message: 'A live alert is active.' }));
    await expect(
      broadcastEmergency({ schoolId: 't1', type: 'lockdown', triggeredBy: 'u1', token: 'tok', isDrill: true }),
    ).resolves.toEqual({
      success: false,
      error: 'Emergency broadcast failed: 409 — A live alert is active.',
      code: 'EMERGENCY_DRILL_BLOCKED_BY_LIVE_ALERT',
    });
  });

  it.each([400, 401, 403, 404, 409, 429, 500, 502, 503])('a direct HTTP %i is the verdict: no fallback', async (status) => {
    fetchMock.mockResolvedValueOnce(refused(status));
    const res = await broadcastEmergency({ schoolId: 't1', type: 'lockdown', triggeredBy: 'u1', token: 'tok' });
    expect(res).toEqual({ success: false, error: `Emergency broadcast failed: ${status}` });
    fetchMock.mockResolvedValueOnce(refused(status));
    const clr = await allClearEmergency({ schoolId: 't1', token: 'tok', overrideId: 'ovr_1' });
    expect(clr).toMatchObject({ success: false, error: `All clear failed: ${status}` });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    for (const [url] of fetchMock.mock.calls) expect(String(url)).not.toContain('/api/emergency/send');
  });

  it('the direct request’s own 12 s timeout is never retried (it may have reached the server)', async () => {
    jest.useFakeTimers();
    try {
      fetchMock.mockImplementationOnce(hung);
      let out: unknown = 'pending';
      void broadcastEmergency({ schoolId: 't1', type: 'lockdown', triggeredBy: 'u1', token: 'tok' }).then((v) => {
        out = v;
      });
      await jest.advanceTimersByTimeAsync(11_900);
      expect(out).toBe('pending');
      await jest.advanceTimersByTimeAsync(200);
      expect(out).toEqual({
        success: false,
        error: expect.stringMatching(/^Network error reaching the server \(fetch\): Network timeout after 12000ms/),
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('a hung relay is cut off at its own bound (12 s + 3 s + 2 s) and reads as NOT sent', async () => {
    jest.useFakeTimers();
    try {
      fetchMock.mockRejectedValueOnce(blocked()).mockImplementationOnce(hung);
      let out: unknown = 'pending';
      void broadcastEmergency({ schoolId: 't1', type: 'lockdown', triggeredBy: 'u1', token: 'tok' }).then((v) => {
        out = v;
      });
      await jest.advanceTimersByTimeAsync(16_900);
      expect(out).toBe('pending');
      await jest.advanceTimersByTimeAsync(200);
      expect(out).toEqual({
        success: false,
        error: expect.stringMatching(
          /^Network error reaching the server \(fetch\): Failed to fetch; through the web origin: Network timeout after 17000ms/,
        ),
      });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it('the relay could not reach the API either: NOT sent, a connectivity error (never "failed: 502")', async () => {
    fetchMock.mockRejectedValueOnce(blocked()).mockResolvedValueOnce({
      ok: false,
      status: 502,
      headers: new Headers({ 'x-venueos-emergency-upstream': 'unreachable' }),
      json: async () => ({}),
    });
    await expect(broadcastEmergency({ schoolId: 't1', type: 'lockdown', triggeredBy: 'u1', token: 'tok' })).resolves.toEqual({
      success: false,
      error: 'Network error reaching the server (fetch): Failed to fetch; the web origin could not reach the API either',
    });
  });

  it('the relay request itself fails: NOT sent, both reasons in the error, exactly two requests', async () => {
    fetchMock.mockRejectedValueOnce(blocked()).mockRejectedValueOnce(new TypeError('Load failed'));
    await expect(broadcastEmergency({ schoolId: 't1', type: 'lockdown', triggeredBy: 'u1', token: 'tok' })).resolves.toEqual({
      success: false,
      error: 'Network error reaching the server (fetch): Failed to fetch; through the web origin: Load failed',
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('an all-clear naming a real alert at tenant scope falls back, with its id', async () => {
    fetchMock.mockRejectedValueOnce(blocked()).mockResolvedValueOnce(ok({ success: true }));
    await expect(
      allClearEmergency({ schoolId: 't1', token: 'tok', overrideId: 'ovr_9', scopeType: 'tenant', scopeId: 't1' }),
    ).resolves.toEqual({ success: true });
    expect(relayCall().sent).toEqual({ op: 'all-clear', alertId: 'ovr_9', body: { scopeType: 'tenant', scopeId: 't1' } });
  });

  it('the relay passes a 409 ALERT_CHANGED through with the newer alert', async () => {
    fetchMock.mockRejectedValueOnce(blocked()).mockResolvedValueOnce(
      refused(409, { code: 'ALERT_CHANGED', currentAlert: { alertId: 'ovr_l', scopeId: 't1', type: 'LOCKDOWN', isDrill: false } }),
    );
    await expect(allClearEmergency({ schoolId: 't1', token: 'tok', overrideId: 'ovr_hold' })).resolves.toEqual({
      success: false,
      error: 'All clear failed: 409',
      code: 'ALERT_CHANGED',
      currentAlertType: 'LOCKDOWN',
      currentAlert: { alertId: 'ovr_l', scopeId: 't1', type: 'LOCKDOWN', isDrill: false },
    });
  });

  it('an all-clear of a DRILL falls back at any scope, even without a real id (the API ends drill state only)', async () => {
    fetchMock.mockRejectedValueOnce(blocked()).mockResolvedValueOnce(ok({ success: true }));
    await allClearEmergency({ schoolId: 't1', token: 'tok', scopeType: 'group', scopeId: 'g1', isDrill: true });
    const r = relayCall();
    expect(r.sent.op).toBe('all-clear');
    expect(r.sent.alertId).toMatch(/^clear_/);
    // The same minted id on both attempts.
    expect(String(fetchMock.mock.calls[0][0])).toBe(`${API_URL}/emergency/${r.sent.alertId}/all-clear`);
    expect(r.sent.body).toEqual(JSON.parse(String(fetchMock.mock.calls[0][1].body)));
  });

  it.each([
    ['names no alert (clear_<uuid>)', { schoolId: 't1', token: 'tok' }],
    ['names the legacy global_clear', { schoolId: 't1', token: 'tok', overrideId: 'global_clear' }],
    ['is aimed at a group', { schoolId: 't1', token: 'tok', overrideId: 'ovr_g', scopeType: 'group' as const, scopeId: 'g1' }],
    ['is aimed at one screen', { schoolId: 't1', token: 'tok', overrideId: 'ovr_d', scopeType: 'device' as const, scopeId: 's1' }],
  ])('a LIVE all-clear that %s is NOT retried (a duplicate could end a newer alert)', async (_label, payload) => {
    fetchMock.mockRejectedValueOnce(blocked());
    await expect(allClearEmergency(payload)).resolves.toEqual({
      success: false,
      error: 'Network error reaching the server (fetch): Failed to fetch',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(console.warn).toHaveBeenCalledWith(
      '[emergency]',
      'all-clear direct send failed at the network level; not retried (a duplicate could end a newer alert)',
      { via: 'direct', reason: 'TypeError: Failed to fetch' },
    );
  });

  it('a failure that is not network-level (not a TypeError) is not retried', async () => {
    fetchMock.mockRejectedValueOnce(new Error('something else'));
    await broadcastEmergency({ schoolId: 't1', type: 'lockdown', triggeredBy: 'u1', token: 'tok' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('no token: the relay request carries no Authorization either', async () => {
    fetchMock.mockRejectedValueOnce(blocked()).mockResolvedValueOnce(refused(401));
    await broadcastEmergency({ schoolId: 't1', type: 'lockdown', triggeredBy: 'u1' });
    expect(relayCall().init.headers).toEqual({ 'Content-Type': 'application/json', 'x-venueos-session': '1' });
  });
});
