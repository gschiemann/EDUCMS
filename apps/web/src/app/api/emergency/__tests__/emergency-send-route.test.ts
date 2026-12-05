/**
 * @jest-environment node
 *
 * The same-origin relay for the alert trigger and the all-clear (2026-12-05),
 * the real route handler. It does exactly what the Server Action did from the
 * web server: one bounded POST to the API's trigger or all-clear, with the
 * caller's bearer and no cookie, the API's status and body handed back
 * unchanged. Two operations only, a validated path, no open proxy.
 */
import { NextRequest } from 'next/server';
import { POST } from '../send/route';

const ORIGIN = 'https://venue-os.app';
const API = 'https://api.example.test/api/v1';
const upstream = jest.fn();
const realFetch = global.fetch;

function req(body: unknown, opts: { header?: boolean; origin?: string; bearer?: string | null; cookie?: boolean; raw?: string } = {}) {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    origin: opts.origin ?? ORIGIN,
    host: 'venue-os.app',
    'x-real-ip': '198.51.100.7',
    'x-forwarded-for': '198.51.100.7',
    'user-agent': 'iPhone',
  };
  if (opts.header !== false) headers['x-venueos-session'] = '1';
  if (opts.bearer !== null) headers.authorization = `Bearer ${opts.bearer ?? 'tok'}`;
  if (opts.cookie) headers.cookie = 'venueos_rt=secret-refresh; csrf-token=abc';
  return new NextRequest(`${ORIGIN}/api/emergency/send`, {
    method: 'POST',
    headers,
    body: opts.raw ?? JSON.stringify(body),
  });
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'set-cookie': 'x=1' } });

const TRIGGER_BODY = { scopeType: 'tenant', scopeId: 't1', overridePayload: { severity: 'CRITICAL', type: 'lockdown' } };
const CLEAR_BODY = { scopeType: 'tenant', scopeId: 't1' };

beforeEach(() => {
  upstream.mockReset();
  global.fetch = upstream as never;
  process.env.INTERNAL_API_URL = API;
  jest.spyOn(console, 'info').mockImplementation(() => undefined);
});
afterEach(() => {
  global.fetch = realFetch;
  delete process.env.INTERNAL_API_URL;
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe('the two operations, forwarded as the action forwarded them', () => {
  it('trigger: POST <api>/emergency/trigger with the bearer, JSON, and nothing else', async () => {
    upstream.mockResolvedValueOnce(json({ success: true, overrideId: 'ovr_1' }, 201));
    const res = await POST(req({ op: 'trigger', body: TRIGGER_BODY }, { cookie: true }));
    expect(upstream).toHaveBeenCalledTimes(1);
    const [url, init] = upstream.mock.calls[0];
    expect(url).toBe(`${API}/emergency/trigger`);
    expect(init.method).toBe('POST');
    // Only the bearer and the content type: no cookie, no client IP, no browser header.
    expect(init.headers).toEqual({ 'Content-Type': 'application/json', Authorization: 'Bearer tok' });
    expect(init.credentials).toBeUndefined();
    expect(init.body).toBe(JSON.stringify(TRIGGER_BODY));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ success: true, overrideId: 'ovr_1' });
    // The API's own headers are not copied (a Set-Cookie never reaches the browser through here).
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it('all-clear: POST <api>/emergency/<id>/all-clear, the id validated and encoded', async () => {
    upstream.mockResolvedValueOnce(json({ success: true }, 201));
    const res = await POST(req({ op: 'all-clear', alertId: 'ovr_7f1c-9a', body: CLEAR_BODY }));
    expect(upstream.mock.calls[0][0]).toBe(`${API}/emergency/ovr_7f1c-9a/all-clear`);
    expect(upstream.mock.calls[0][1].body).toBe(JSON.stringify(CLEAR_BODY));
    expect(res.status).toBe(201);
  });

  it('no bearer from the browser: none is sent (the API refuses, as it did for the action)', async () => {
    upstream.mockResolvedValueOnce(json({ error: true, message: 'Unauthorized' }, 401));
    const res = await POST(req({ op: 'trigger', body: TRIGGER_BODY }, { bearer: null }));
    expect(upstream.mock.calls[0][1].headers).toEqual({ 'Content-Type': 'application/json' });
    expect(res.status).toBe(401);
  });

  it('passes every refusal through unchanged, the 409 codes included', async () => {
    const changed = {
      error: true,
      code: 'ALERT_CHANGED',
      message: 'A newer LOCKDOWN alert is active.',
      currentAlert: { alertId: 'ovr_lockdown', scopeType: 'tenant', scopeId: 't1', type: 'LOCKDOWN', isDrill: false },
      currentAlertId: 'ovr_lockdown',
    };
    upstream.mockResolvedValueOnce(json(changed, 409));
    let res = await POST(req({ op: 'all-clear', alertId: 'ovr_hold', body: CLEAR_BODY }));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual(changed);

    const drill = { error: true, code: 'EMERGENCY_DRILL_BLOCKED_BY_LIVE_ALERT', message: 'A live alert is active.' };
    upstream.mockResolvedValueOnce(json(drill, 409));
    res = await POST(req({ op: 'trigger', body: TRIGGER_BODY }));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual(drill);

    for (const status of [400, 403, 404, 500, 503]) {
      upstream.mockResolvedValueOnce(json({ error: true, message: `m${status}` }, status));
      res = await POST(req({ op: 'trigger', body: TRIGGER_BODY }));
      expect(res.status).toBe(status);
      expect(await res.json()).toEqual({ error: true, message: `m${status}` });
      expect(res.headers.get('x-venueos-emergency-upstream')).toBeNull();
    }
  });
});

describe('not an open proxy', () => {
  it.each([
    ['an unknown operation', { op: 'broadcast', body: {} }],
    ['an operation spelled as a path', { op: '../users/me', body: {} }],
    ['a trigger that names an id', { op: 'trigger', alertId: 'x', body: TRIGGER_BODY }],
    ['an all-clear with no id', { op: 'all-clear', body: CLEAR_BODY }],
    ['an id with a slash', { op: 'all-clear', alertId: '../../users/me', body: CLEAR_BODY }],
    ['an id with an encoded slash', { op: 'all-clear', alertId: 'a%2Fb', body: CLEAR_BODY }],
    ['an id with a dot', { op: 'all-clear', alertId: 'a.b', body: CLEAR_BODY }],
    ['an id with a query', { op: 'all-clear', alertId: 'a?x=1', body: CLEAR_BODY }],
    ['an over-long id', { op: 'all-clear', alertId: 'a'.repeat(129), body: CLEAR_BODY }],
    ['a url field', { op: 'trigger', url: 'https://evil.test', body: TRIGGER_BODY }],
    ['a path field', { op: 'trigger', path: '/users', body: TRIGGER_BODY }],
    ['a body that is not an object', { op: 'trigger', body: 'x' }],
    ['a body that is an array', { op: 'trigger', body: [] }],
    ['a request that is an array', [{ op: 'trigger', body: TRIGGER_BODY }]],
  ])('refuses %s with 400 and sends nothing', async (_label, body) => {
    const res = await POST(req(body));
    expect(res.status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('refuses a body that is not JSON, and an oversized one', async () => {
    expect((await POST(req(null, { raw: 'op=trigger' }))).status).toBe(400);
    expect((await POST(req(null, { raw: JSON.stringify({ op: 'trigger', body: { x: 'a'.repeat(40_000) } }) }))).status).toBe(413);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('keeps the same-origin CSRF gate: no custom header, or another origin, is refused before anything is sent', async () => {
    expect((await POST(req({ op: 'trigger', body: TRIGGER_BODY }, { header: false }))).status).toBe(403);
    expect((await POST(req({ op: 'trigger', body: TRIGGER_BODY }, { origin: 'https://evil.test' }))).status).toBe(403);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('a malformed Authorization header is not forwarded', async () => {
    upstream.mockResolvedValueOnce(json({}, 401));
    const r = req({ op: 'trigger', body: TRIGGER_BODY }, { bearer: null });
    r.headers.set('authorization', 'Basic dXNlcjpwYXNz');
    await POST(r);
    expect(upstream.mock.calls[0][1].headers).toEqual({ 'Content-Type': 'application/json' });
  });
});

describe('bounded as the action was', () => {
  it('an API that cannot be reached is answered 502 with the relay-only header (the browser reads "NOT sent")', async () => {
    upstream.mockRejectedValueOnce(new TypeError('fetch failed'));
    const res = await POST(req({ op: 'trigger', body: TRIGGER_BODY }));
    expect(res.status).toBe(502);
    expect(res.headers.get('x-venueos-emergency-upstream')).toBe('unreachable');
  });

  it('a hung API is cut off at 12 s', async () => {
    jest.useFakeTimers();
    upstream.mockImplementationOnce((_u: string, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
      }),
    );
    let out: Response | undefined;
    void POST(req({ op: 'trigger', body: TRIGGER_BODY })).then((r) => {
      out = r;
    });
    await jest.advanceTimersByTimeAsync(11_900);
    expect(out).toBeUndefined();
    await jest.advanceTimersByTimeAsync(200);
    expect(out?.status).toBe(502);
    expect(out?.headers.get('x-venueos-emergency-upstream')).toBe('unreachable');
  });

  it('a body that stalls past 3 s: the status is still passed on, without the body', async () => {
    jest.useFakeTimers();
    upstream.mockResolvedValueOnce({
      status: 201,
      headers: new Headers({ 'content-type': 'application/json' }),
      text: () => new Promise<never>(() => undefined),
    });
    let out: Response | undefined;
    void POST(req({ op: 'trigger', body: TRIGGER_BODY })).then((r) => {
      out = r;
    });
    await jest.advanceTimersByTimeAsync(2_900);
    expect(out).toBeUndefined();
    await jest.advanceTimersByTimeAsync(200);
    expect(out?.status).toBe(201);
    expect(await out?.text()).toBe('');
  });
});
