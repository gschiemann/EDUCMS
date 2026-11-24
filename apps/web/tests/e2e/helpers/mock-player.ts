/**
 * A fully mocked player, shared by the render-proof and refresh-ack specs.
 *
 * Every request is intercepted (a catch-all on the fake `api.invalid` origin
 * NXDOMAINs anything unmocked) — no real ids or tokens, the repo is public. The
 * WebSocket is stubbed the way emergency-path.spec.ts does it: non-/realtime
 * sockets go to the real one (Next dev HMR uses one — replacing it wholesale
 * stalls the page boot with no errors), the realtime one auto-AUTH_OKs.
 */
import type { Page, Route } from '@playwright/test';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';

const SLOT_MS = 1_200;

const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

export const ok = (route: Route, body: unknown, status = 200) =>
  route.fulfill({
    status,
    contentType: 'application/json',
    headers: { 'Access-Control-Allow-Origin': '*' },
    body: JSON.stringify(body),
  });

export function playerIds(tag: string) {
  return {
    screenId: `test-screen-proof-${tag}`,
    fingerprint: `test-fp-proof-${tag}`,
    deviceToken: `fake.device.token.proof.${tag}`,
  };
}

export type MockKind = 'images' | 'website' | 'video';

export function playerManifest(screenId: string, kind: MockKind, playback?: { loopMode: string }, copies = 1, mp4 = false, mp4Fixture = 'loop-clip.mp4') {
  const items =
    kind === 'video'
      ? // `copies` > 1 is the same clip added several times (RIOT Cleveland's playlist).
        Array.from({ length: Math.max(1, copies) }, (_, i) => ({
          item_id: i === 0 ? 'item-video' : `item-video-${i + 1}`,
          asset_id: 'asset-video',
          url: 'http://api.invalid/assets/loop-clip.' + (mp4 ? 'mp4' : 'webm'),
          ...(mp4 ? { asset_hash: createHash('sha256').update(fs.readFileSync(path.join(__dirname, '..', 'fixtures', mp4Fixture))).digest('hex') } : {}),
          duration_ms: 2500,
          sequence: i,
          mime_type: mp4 ? 'video/mp4' : 'video/webm',
          transition_type: i === 0 ? 'NONE' : 'FADE',
          muted: true,
        }))
      : kind === 'images'
      ? Array.from({ length: 3 }, (_, i) => ({
          item_id: `item-${i}`,
          asset_id: `asset-${i}`,
          url: `http://api.invalid/assets/slide-${i}.png`,
          duration_ms: SLOT_MS,
          sequence: i,
          mime_type: 'image/png',
          transition_type: 'NONE',
          muted: true,
        }))
      : [
          {
            item_id: 'item-web',
            asset_id: 'asset-web',
            url: 'https://site.invalid/menu',
            duration_ms: 60_000,
            sequence: 0,
            mime_type: 'text/html',
            transition_type: 'NONE',
            muted: true,
          },
        ];
  return {
    version: '1.0',
    screenId,
    tenantId: 'test-tenant-proof',
    tenantName: 'Proof Test Tenant',
    generatedAt: new Date().toISOString(),
    isEmergency: false,
    orientation: 'LANDSCAPE',
    ...(playback ? { playback } : {}),
    canvasW: null,
    canvasH: null,
    repeats: 1,
    playlists: [
      {
        id: 'pl-proof',
        name: kind === 'images' ? 'Scan slideshow' : kind === 'video' ? 'Solo video' : 'Website',
        schedule: { daysOfWeek: null, timeStart: null, timeEnd: null, mutedOverride: null },
        items,
      },
    ],
  };
}

export interface Posted {
  render?: { hash?: string } | null;
}

export interface BootOptions {
  tag: string;
  /** Fake UUID identities for protocols that validate the production identity shape. */
  identity?: ReturnType<typeof playerIds>;
  kind: MockKind;
  /** The manifest's `playback` block (per-screen switches), e.g. `{ loopMode: 'twodeck' }`. */
  playback?: { loopMode: string };
  /** For kind 'video': answer every request for the clip AFTER the first with this status (a standby that cannot load). */
  videoFailAfterFirst?: number;
  /** For kind 'video': how many requests the clip has had. */
  videoRequests?: { count: number };
  /** For kind 'video': the SAME clip added this many times (default 1). */
  videoCopies?: number;
  videoMp4?: boolean;
  /** A synthetic MP4 fixture, used consistently for its manifest digest and bytes. */
  videoMp4Fixture?: string;
  /** localStorage seeded BEFORE the page's scripts run (e.g. a persisted refresh ack). */
  storage?: Record<string, string>;
  /**
   * Advertise an APK bridge with exactly these methods (the document-start
   * `__eduCmsNativeChannelMethods` manifest), e.g. `['checkForUpdates']` so a
   * pushed CHECK_FOR_UPDATES raises the operator's update prompt. The website
   * kind advertises its own set; this option is for every other kind.
   */
  nativeMethods?: string[];
  /**
   * `'fail'` makes every realtime WebSocket error+close instead of opening,
   * so the page walks its fallback ladder onto the stubbed EventSource
   * (three WS failures → SSE). A spec then delivers SSE events through
   * `window.__eduTestSse.deliver(name, message)`. Default `'ok'`.
   */
  wsMode?: 'ok' | 'fail';
  /** Normal-playlist integration fixtures; defaults leave existing scenarios unchanged. */
  manifest?: ReturnType<typeof playerManifest>;
  videoFixtures?: Record<string, string>;
  /** HTTP statuses `POST …/refresh-ack` answers with, in order; the last one repeats. Default [200]. */
  refreshAckStatuses?: number[];
  /**
   * Extra routes, registered AFTER the helper's own (so they win over its
   * `api.invalid` catch-all) and before the page loads — e.g. a broken file.
   */
  extraRoutes?: (page: Page) => Promise<void>;
  /** Extra query string appended to the player URL (e.g. `&face=1` — a double-sided unit's back face document). */
  query?: string;
}

export interface BootedPlayer {
  /** Every telemetry POST body the page made. */
  telemetry: Posted[];
  /** Every `refresh-ack` POST: its parsed body and whether it carried a bearer token. */
  refreshAcks: Array<{ body: unknown; hasBearer: boolean; at: number }>;
}

export async function bootMockPlayer(page: Page, opts: BootOptions): Promise<BootedPlayer> {
  const { tag, kind } = opts;
  const id = opts.identity ?? playerIds(tag);
  const telemetry: Posted[] = [];
  const refreshAcks: BootedPlayer['refreshAcks'] = [];

  await page.addInitScript(
    ({ deviceToken, fingerprint, native, storage, nativeMethods, wsFail }) => {
      try {
        localStorage.setItem('edu_device_token', deviceToken);
        localStorage.setItem('edu_device_fp', fingerprint);
        // Seed only what is not already there, so a page.reload() keeps the
        // page's own writes (e.g. the "already reported" marker).
        for (const [k, v] of Object.entries(storage || {})) {
          if (localStorage.getItem(k) === null) localStorage.setItem(k, v);
        }
      } catch { /* ignore */ }

      // The APK's native channel: only the website case needs it. The player asks
      // `nativeHas('showUrlOverlay')` and hands the URL to the app's own WebView.
      if (native || nativeMethods) {
        const w = window as unknown as Record<string, unknown>;
        w.EduCmsNativeChannel = { postMessage: () => undefined };
        w.__eduCmsNativeChannelMethods = nativeMethods ?? ['showUrlOverlay', 'hideUrlOverlay', 'heartbeat'];
      }

      // Delegate every non-/realtime socket to the real WebSocket (Next dev HMR
      // uses one); auto-AUTH_OK the realtime one.
      const RealWS = window.WebSocket;
      function StubWebSocket(this: unknown, url: string, protocols?: unknown) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        if (!url.includes('/realtime')) return new (RealWS as any)(url, protocols);
        const inst: Record<string, unknown> = {
          url,
          readyState: RealWS.CONNECTING,
          onopen: null,
          onmessage: null,
          onerror: null,
          onclose: null,
          // Test hook: every frame the page sends (HELLO / HEARTBEAT …), so a
          // spec can read what a heartbeat carried — `window.__eduTestWsSent`.
          send(data: unknown) {
            const w = window as unknown as { __eduTestWsSent?: string[] };
            (w.__eduTestWsSent ||= []).push(String(data));
          },
          close() { inst.readyState = RealWS.CLOSED; },
          addEventListener() { /* unused */ },
          removeEventListener() { /* unused */ },
        };
        // Test hook: the most recent realtime stub, so a spec can deliver a
        // pushed message (e.g. a wedge-detector REFRESH_WEB) exactly as the
        // server would — `window.__eduTestRealtime.deliver({...})`.
        (window as unknown as { __eduTestRealtime?: unknown }).__eduTestRealtime = {
          deliver(message: unknown) {
            (inst.onmessage as ((e: MessageEvent) => void) | null)?.call(
              null,
              new MessageEvent('message', { data: JSON.stringify(message) }),
            );
          },
        };
        if (wsFail) {
          // A blocked upgrade: error, then a 1006 close — the page's
          // reconnect/backoff path counts it and escalates to SSE.
          setTimeout(() => {
            inst.readyState = RealWS.CLOSED;
            (inst.onerror as ((e: Event) => void) | null)?.call(null, new Event('error'));
            (inst.onclose as ((e: { code: number; reason: string }) => void) | null)?.call(null, { code: 1006, reason: '' });
          }, 5);
          return inst;
        }
        setTimeout(() => {
          inst.readyState = RealWS.OPEN;
          (inst.onopen as ((e: Event) => void) | null)?.call(null, new Event('open'));
          setTimeout(() => {
            (inst.onmessage as ((e: MessageEvent) => void) | null)?.call(
              null,
              new MessageEvent('message', {
                data: JSON.stringify({
                  type: 'AUTH_OK',
                  payload: { deviceId: 'fake-device', expiresAt: Date.now() + 3_600_000, serverTime: Date.now() },
                  idempotencyKey: 'auth-ok-1',
                  timestamp: Date.now(),
                }),
              }),
            );
          }, 10);
        }, 5);
        return inst;
      }
      Object.assign(StubWebSocket, {
        CONNECTING: RealWS.CONNECTING,
        OPEN: RealWS.OPEN,
        CLOSING: RealWS.CLOSING,
        CLOSED: RealWS.CLOSED,
      });
      try {
        Object.defineProperty(window, 'WebSocket', { value: StubWebSocket, writable: true, configurable: true });
      } catch {
        (window as unknown as { WebSocket: unknown }).WebSocket = StubWebSocket;
      }
      class StubEventSource {
        url: string;
        readyState = 0;
        onopen: ((e: Event) => void) | null = null;
        onerror: ((e: Event) => void) | null = null;
        private listeners: Record<string, Array<(e: { data: string }) => void>> = {};
        constructor(url: string) {
          this.url = url;
          // Test hook: the most recent stream, so a spec can deliver a named
          // SSE event exactly as the server would — `__eduTestSse.deliver`.
          (window as unknown as { __eduTestSse?: unknown }).__eduTestSse = {
            deliver: (name: string, message: unknown) => {
              for (const fn of this.listeners[name] || []) fn({ data: JSON.stringify(message) });
            },
          };
          setTimeout(() => { this.readyState = 1; this.onopen?.(new Event('open')); }, 5);
        }
        addEventListener(name: string, fn: (e: { data: string }) => void) {
          (this.listeners[name] ||= []).push(fn);
        }
        removeEventListener(name: string, fn: (e: { data: string }) => void) {
          this.listeners[name] = (this.listeners[name] || []).filter((f) => f !== fn);
        }
        close() { this.readyState = 2; }
      }
      (window as unknown as { EventSource: unknown }).EventSource = StubEventSource;
    },
    { deviceToken: id.deviceToken, fingerprint: id.fingerprint, native: kind === 'website', storage: opts.storage || {}, nativeMethods: opts.nativeMethods ?? null, wsFail: opts.wsMode === 'fail' },
  );

  // Catch-all FIRST (Playwright matches last-registered first).
  await page.route(/http:\/\/api\.invalid\/.*/, (route) => route.fulfill({ status: 204, body: '' }));
  await page.route('**/api/v1/screens/register', (route) =>
    ok(route, { paired: true, screenId: id.screenId, name: `Proof ${tag}`, deviceToken: id.deviceToken }),
  );
  await page.route(`**/api/v1/screens/${id.screenId}/manifest`, (route) => ok(route, opts.manifest ?? playerManifest(id.screenId, kind, opts.playback, opts.videoCopies, opts.videoMp4, opts.videoMp4Fixture)));
  await page.route(`**/api/v1/screens/${id.screenId}/emergency-assets`, (route) =>
    ok(route, { assets: [], setHash: 'empty-fake-hash' }),
  );
  await page.route(`**/api/v1/screens/${id.screenId}/cache-status`, (route) => route.fulfill({ status: 204, body: '' }));
  await page.route(`**/api/v1/screens/${id.screenId}/render-proof`, (route) => ok(route, { ok: true }));
  await page.route(`**/api/v1/screens/${id.screenId}/telemetry`, async (route) => {
    try {
      telemetry.push(route.request().postDataJSON() as Posted);
    } catch { /* malformed body — ignore */ }
    // The floor is 30 s (TELEMETRY_MIN_INTERVAL_MS); ask for exactly that.
    await ok(route, { ok: true, nextTelemetryInMs: 30_000 });
  });
  await page.route(/\/api\/v1\/screens\/status\//, (route) =>
    ok(route, { paired: true, screenId: id.screenId, name: 'Proof Screen', tenantId: 'test-tenant-proof' }),
  );
  await page.route('**/api/v1/emergency/status*', (route) => ok(route, { active: [] }));
  await page.route('**/api/v1/emergency/messages*', (route) => ok(route, []));
  await page.route('**/api/v1/notifications/**', (route) => route.fulfill({ status: 204, body: '' }));
  await page.route('**/api/v1/analytics/**', (route) => route.fulfill({ status: 204, body: '' }));
  await page.route('**/api/v1/player/latest-version-public', (route) => ok(route, {}));
  await page.route('**/api/v1/player/update-check', (route) => ok(route, { available: false }));
  await page.route('**/api/v1/security/**', (route) => route.fulfill({ status: 204, body: '' }));
  // The mock server has ONE clock, the page's, as a real API does: the stub's
  // AUTH_OK above stamps `serverTime` with the page's `Date.now()`, so this
  // answer must read the same clock. Node's `Date.now()` here was a second
  // clock: under a spec's `page.clock.install({ time })` it put the "server"
  // weeks away (2026-11-24: +44 days), and the player's own re-measure (the
  // update window's `clock-unverified` path, the stale-drop relearn) then
  // judged the nightly window on the CI runner's wall clock. When the page
  // cannot answer (mid-navigation), the measurement fails rather than lies.
  await page.route('**/api/v1/realtime/time*', async (route) => {
    // A real protocol round trip, not a page timer: the fake clock neither delays nor advances it.
    const serverNow = await page.evaluate(() => Date.now()).catch(() => null);
    if (serverNow === null) return route.abort('failed').catch(() => undefined);
    return ok(route, { serverNow });
  });
  // Tiny real PNGs so every <img> decodes instantly. CORS-readable, like
  // Supabase storage: the off-hours update's cover frame re-fetches the
  // active slide with `crossorigin` when the live canvas is tainted.
  await page.route('**/assets/slide-*.png', (route) =>
    route.fulfill({ status: 200, contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': '*' }, body: PNG_1PX }),
  );

  // The clip, served with Range support (a <video> seeks and re-requests).
  if (kind === 'video') {
    const clip = fs.readFileSync(path.join(__dirname, '..', 'fixtures', opts.videoMp4 ? (opts.videoMp4Fixture ?? 'loop-clip.mp4') : 'loop-clip.webm'));
    await page.route('**/assets/loop-clip.' + (opts.videoMp4 ? 'mp4' : 'webm'), (route) => {
      const n = (opts.videoRequests ? ++opts.videoRequests.count : 0);
      if (opts.videoFailAfterFirst && opts.videoRequests && n > 1) {
        return route.fulfill({ status: opts.videoFailAfterFirst, headers: { 'Access-Control-Allow-Origin': '*' }, body: '' });
      }
      const range = /^bytes=(\d*)-(\d*)$/.exec(route.request().headers()['range'] || '');
      const cors = { 'Access-Control-Allow-Origin': '*', 'Accept-Ranges': 'bytes', 'Content-Type': opts.videoMp4 ? 'video/mp4' : 'video/webm' };
      if (!range) return route.fulfill({ status: 200, headers: { ...cors, 'Content-Length': String(clip.length) }, body: clip });
      const start = range[1] === '' ? 0 : Number(range[1]);
      const end = range[2] === '' ? clip.length - 1 : Math.min(Number(range[2]), clip.length - 1);
      return route.fulfill({
        status: 206,
        headers: { ...cors, 'Content-Range': `bytes ${start}-${end}/${clip.length}`, 'Content-Length': String(end - start + 1) },
        body: clip.subarray(start, end + 1),
      });
    });
  }

  for (const [url, fixture] of Object.entries(opts.videoFixtures ?? {})) {
    const clip = fs.readFileSync(path.join(__dirname, '..', 'fixtures', fixture));
    await page.route(url, route => {
      const headers = { 'Access-Control-Allow-Origin': '*', 'Accept-Ranges': 'bytes', 'Content-Type': 'video/mp4' };
      const range = /^bytes=(\d*)-(\d*)$/.exec(route.request().headers()['range'] || '');
      if (!range) return route.fulfill({ status: 200, headers: { ...headers, 'Content-Length': String(clip.length) }, body: clip });
      const start = Number(range[1] || 0);
      const end = range[2] ? Math.min(Number(range[2]), clip.length - 1) : clip.length - 1;
      return route.fulfill({ status: 206, headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${clip.length}`, 'Content-Length': String(end - start + 1) }, body: clip.subarray(start, end + 1) });
    });
  }

  const statuses = opts.refreshAckStatuses && opts.refreshAckStatuses.length ? opts.refreshAckStatuses : [200];
  await page.route(`**/api/v1/screens/${id.screenId}/refresh-ack`, async (route) => {
    const req = route.request();
    let body: unknown = null;
    try { body = req.postDataJSON(); } catch { /* malformed */ }
    refreshAcks.push({ body, hasBearer: /^Bearer\s+\S+/.test(req.headers()['authorization'] || ''), at: Date.now() });
    const status = statuses[Math.min(refreshAcks.length - 1, statuses.length - 1)];
    await ok(route, status < 300 ? { ok: true, refreshAcked: true } : { code: 'X' }, status);
  });

  if (opts.extraRoutes) await opts.extraRoutes(page);

  await page.goto('/player?fp=' + id.fingerprint + (opts.query ?? ''));
  return { telemetry, refreshAcks };
}
