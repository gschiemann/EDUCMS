import { test, expect, type Page, type Route } from '@playwright/test';

/**
 * PLAYER PAGE ROTATION — three owner-reported bugs with multi-page templates,
 * pinned in a real browser (the pure rules are in `app/player/pageRotation.ts`
 * and its jest suite).
 *
 * 1. Touch off, the start page is empty, one other page has content: the
 *    player showed nothing at all.
 * 2. Touch on, a visitor on a page that a new content revision (same template
 *    id) removes: only the shared footer stayed on the glass.
 * 3. Touch off, a running one-page board gets a second page in a new content
 *    revision (same template id): it never started rotating until a reload.
 *
 * Harness rules (apps/web/src/app/player/CLAUDE.md rule 14): never replace
 * window.WebSocket wholesale (delegate non-/realtime URLs); mocks key on
 * STATE; fake API base only. A content revision is delivered the way a screen
 * gets one: the manifest changes and a signed-looking SYNC push asks for it.
 */

const FAKE_SCREEN_ID = '00000000-0000-4000-8000-0000000000c1';
const FAKE_TENANT_ID = '00000000-0000-4000-8000-0000000000d1';
const FAKE_FINGERPRINT = 'test-fp-page-rotation';
const BOOT_TOKEN = `test.${Buffer.from(JSON.stringify({ kind: 'device', sub: FAKE_SCREEN_ID, tenantId: FAKE_TENANT_ID, exp: 4_102_444_800 })).toString('base64url')}.not-a-real-signature`;

type Scene = { id: string; name: string; isDefault?: boolean; sortOrder: number };
type Zone = { id: string; sceneId: string | null; text: string; y?: number; height?: number };
type Board = { rev: string; touch: boolean; scenes: Scene[]; zones: Zone[] };
type MockState = { board: Board };

function manifestFor(board: Board) {
  return [{
    id: 'pl-pages',
    name: 'Pages probe',
    contentRev: board.rev,
    template: {
      id: 'tpl-pages',
      name: 'Pages probe',
      bgColor: '#123456',
      screenWidth: 1920,
      screenHeight: 1080,
      isTouchEnabled: board.touch,
      scenes: board.scenes,
      zones: board.zones.map((z, i) => ({
        id: z.id,
        sceneId: z.sceneId,
        x: 0, y: z.y ?? 0, width: 100, height: z.height ?? 80, zIndex: i + 1,
        widgetType: 'TEXT',
        defaultConfig: { sizeMode: 'absolute', content: z.text, fontSize: 90, fontWeight: 800, color: 'white', alignment: 'center' },
      })),
    },
    items: [],
  }];
}

async function installMocks(page: Page, state: MockState) {
  const ok = (route: Route, body: unknown, status = 200) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

  await page.addInitScript(({ token }) => {
    try { localStorage.setItem('edu_device_token', token); } catch { /* ignore */ }
  }, { token: BOOT_TOKEN });

  await page.route('**/api/v1/screens/register', (route) => ok(route, {
    screenId: FAKE_SCREEN_ID, deviceToken: BOOT_TOKEN, paired: true,
    tenantId: FAKE_TENANT_ID, tenantName: 'Pages Tenant', status: 'ONLINE',
  }));
  await page.route(`**/api/v1/screens/${FAKE_SCREEN_ID}/manifest*`, (route) => ok(route, {
    screenId: FAKE_SCREEN_ID,
    screenName: 'Pages Screen',
    tenantId: FAKE_TENANT_ID,
    tenantName: 'Pages Tenant',
    orientation: 'LANDSCAPE',
    isEmergency: false,
    playlists: manifestFor(state.board),
  }));
  await page.route(`**/api/v1/screens/${FAKE_SCREEN_ID}/status`, (route) => ok(route, { ok: true }));
  await page.route(`**/api/v1/screens/${FAKE_SCREEN_ID}/cache-status`, (route) => route.fulfill({ status: 204, body: '' }));
  await page.route(`**/api/v1/screens/${FAKE_SCREEN_ID}/render-proof`, (route) => ok(route, { ok: true }, 201));
  await page.route(`**/api/v1/screens/${FAKE_SCREEN_ID}/telemetry`, (route) => ok(route, { ok: true }));
  await page.route(`**/api/v1/screens/${FAKE_SCREEN_ID}/emergency-rev*`, (route) => ok(route, { rev: 'pages' }));
  await page.route('**/api/v1/emergency/status*', (route) => ok(route, { active: [] }));
  await page.route('**/api/v1/emergency/messages*', (route) => ok(route, { active: [] }));
  await page.route('**/api/v1/analytics/**', (route) => route.fulfill({ status: 204, body: '' }));
  await page.route('**/api/v1/notifications/**', (route) => route.fulfill({ status: 204, body: '' }));
  await page.route('**/api/v1/player/latest-version-public', (route) => ok(route, {}));
  await page.route('**/api/v1/player/update-check', (route) => ok(route, { available: false }));
  await page.route('**/api/v1/realtime/time*', (route) => ok(route, { serverTime: Date.now() }));
}

/** Delegating WS stub — only `/realtime` is stubbed; HMR keeps the real one. */
async function installWsStub(page: Page) {
  await page.addInitScript(() => {
    const RealWS = window.WebSocket;
    const sockets: any[] = [];
    function StubOrReal(this: unknown, url: string, protocols?: unknown) {
      if (!String(url).includes('/realtime')) return new (RealWS as any)(url, protocols);
      const listeners: Record<string, Array<(ev: any) => void>> = {};
      const inst: any = {
        url, readyState: RealWS.CONNECTING,
        onopen: null, onmessage: null, onerror: null, onclose: null,
        send() { /* swallow */ },
        close(code = 1000, reason = '') { inst.readyState = RealWS.CLOSED; emit('close', { code, reason }); },
        addEventListener(type: string, fn: (ev: any) => void) { (listeners[type] ||= []).push(fn); },
        removeEventListener(type: string, fn: (ev: any) => void) { listeners[type] = (listeners[type] || []).filter((f) => f !== fn); },
      };
      sockets.push(inst);
      const emit = (type: string, ev: any) => {
        const prop = inst['on' + type];
        if (typeof prop === 'function') prop.call(inst, ev);
        for (const fn of listeners[type] || []) fn(ev);
      };
      setTimeout(() => {
        inst.readyState = RealWS.OPEN; emit('open', {});
        setTimeout(() => emit('message', { data: JSON.stringify({
          type: 'AUTH_OK', payload: { serverTime: Date.now() }, idempotencyKey: 'auth-ok-pages', timestamp: Date.now(),
        }) }), 10);
      }, 5);
      return inst;
    }
    (StubOrReal as any).CONNECTING = RealWS.CONNECTING;
    (StubOrReal as any).OPEN = RealWS.OPEN;
    (StubOrReal as any).CLOSING = RealWS.CLOSING;
    (StubOrReal as any).CLOSED = RealWS.CLOSED;
    (window as any).WebSocket = StubOrReal;
    (window as any).__pagesPush = (type: string, payload: unknown = {}) => {
      const socket = [...sockets].reverse().find(s => s.readyState === RealWS.OPEN && s.onmessage);
      if (!socket) return false;
      socket.onmessage({ data: JSON.stringify({ type, timestamp: Date.now(), eventId: `${type}-${Date.now()}-${Math.random()}`, signature: 'pages-test-signature', payload }) });
      return true;
    };
  });
}

/** The zone ids on the glass right now, sorted. */
const zonesOnGlass = (page: Page): Promise<string[]> =>
  page.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>('[data-edu-player-root="template"] [data-zone-id]'))
    .map((el) => el.getAttribute('data-zone-id') || '')
    .sort());

async function boot(page: Page, state: MockState) {
  await installWsStub(page);
  await installMocks(page, state);
  await page.goto(`/player?fp=${FAKE_FINGERPRINT}&client=android&w=1920&h=1080`);
  await expect(page.locator('[data-edu-player-root="template"]')).toBeVisible({ timeout: 90_000 });
}

/** Deliver a new content revision: change the manifest, push SYNC. */
async function revise(page: Page, state: MockState, board: Board) {
  state.board = board;
  await expect.poll(() => page.evaluate(() => (window as any).__pagesPush('SYNC'))).toBe(true);
}

/** One sample per second for `seconds`, the zone ids each time. */
async function sample(page: Page, seconds: number): Promise<string[][]> {
  const out: string[][] = [];
  for (let i = 0; i < seconds; i++) {
    out.push(await zonesOnGlass(page));
    await page.waitForTimeout(1000);
  }
  return out;
}

const HOME: Scene = { id: 'home', name: 'Home', isDefault: true, sortOrder: 0 };
const EVENTS: Scene = { id: 'events', name: 'Events', sortOrder: 1 };
const FOOTER = (text = 'Footer v1'): Zone => ({ id: 'z-footer', sceneId: null, text, y: 85, height: 15 });

test.describe('player page rotation (owner-reported bugs)', () => {
  test.use({ viewport: { width: 1920, height: 1080 } });

  test('bug 1 — touch off, empty start page: the populated page is shown, never a blank player', async ({ page }) => {
    test.setTimeout(150_000);
    const state: MockState = {
      board: {
        rev: 'r1', touch: false,
        scenes: [HOME, EVENTS],
        zones: [{ id: 'z-events', sceneId: 'events', text: 'Only performance' }],
      },
    };
    await boot(page, state);
    await expect.poll(() => zonesOnGlass(page), { timeout: 20_000 }).toEqual(['z-events']);
    await expect(page.getByText('Only performance')).toBeVisible();
    // It stays: one populated page needs no rotation and never blanks.
    const samples = await sample(page, 10);
    expect(samples.every((s) => s.length === 1 && s[0] === 'z-events')).toBe(true);
  });

  test('bug 1 — the same board with a shared footer shows the populated page with the footer', async ({ page }) => {
    test.setTimeout(150_000);
    const state: MockState = {
      board: {
        rev: 'r1', touch: false,
        scenes: [HOME, EVENTS],
        zones: [{ id: 'z-events', sceneId: 'events', text: 'Only performance' }, FOOTER()],
      },
    };
    await boot(page, state);
    await expect.poll(() => zonesOnGlass(page), { timeout: 20_000 }).toEqual(['z-events', 'z-footer']);
    // The empty start page is never rotated onto: a footer alone is not a page.
    const samples = await sample(page, 10);
    expect(samples.every((s) => s.join(',') === 'z-events,z-footer')).toBe(true);
  });

  test('bug 2 — touch on, the visitor\'s page is removed by a new revision: the start page shows at once', async ({ page }) => {
    test.setTimeout(150_000);
    const state: MockState = {
      board: {
        rev: 'r1', touch: true,
        scenes: [HOME, EVENTS],
        zones: [
          { id: 'z-home', sceneId: 'home', text: 'Welcome home' },
          { id: 'z-events', sceneId: 'events', text: 'Events today' },
          FOOTER('Footer v1'),
        ],
      },
    };
    await boot(page, state);
    await expect.poll(() => zonesOnGlass(page), { timeout: 20_000 }).toEqual(['z-footer', 'z-home']);
    // The visitor opens Events.
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('edu:touch-scene-change', { detail: { sceneId: 'events', transition: 'cut' } })));
    await expect.poll(() => zonesOnGlass(page)).toEqual(['z-events', 'z-footer']);
    // New revision, same template id: Events removed, new Home content, changed footer.
    await revise(page, state, {
      rev: 'r2', touch: true,
      scenes: [HOME],
      zones: [{ id: 'z-home2', sceneId: 'home', text: 'New home content' }, FOOTER('Footer v2')],
    });
    await expect(page.getByText('Footer v2')).toBeVisible({ timeout: 20_000 });
    await expect.poll(() => zonesOnGlass(page), { timeout: 5_000 }).toEqual(['z-footer', 'z-home2']);
    await expect(page.getByText('New home content')).toBeVisible();
    // Back on the start page with the history cleared: Back stays here.
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('edu:touch-scene-change', { detail: { sceneId: '__previous__', transition: 'cut' } })));
    await page.waitForTimeout(500);
    expect(await zonesOnGlass(page)).toEqual(['z-footer', 'z-home2']);
  });

  test('bug 2 — a revision that keeps the visitor\'s page keeps the visit', async ({ page }) => {
    test.setTimeout(150_000);
    const state: MockState = {
      board: {
        rev: 'r1', touch: true,
        scenes: [HOME, EVENTS],
        zones: [
          { id: 'z-home', sceneId: 'home', text: 'Welcome home' },
          { id: 'z-events', sceneId: 'events', text: 'Events today' },
          FOOTER('Footer v1'),
        ],
      },
    };
    await boot(page, state);
    await expect.poll(() => zonesOnGlass(page), { timeout: 20_000 }).toEqual(['z-footer', 'z-home']);
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('edu:touch-scene-change', { detail: { sceneId: 'events', transition: 'cut' } })));
    await expect.poll(() => zonesOnGlass(page)).toEqual(['z-events', 'z-footer']);
    await revise(page, state, {
      rev: 'r2', touch: true,
      scenes: [HOME, EVENTS],
      zones: [
        { id: 'z-home', sceneId: 'home', text: 'Welcome home' },
        { id: 'z-events', sceneId: 'events', text: 'Events tonight' },
        FOOTER('Footer v2'),
      ],
    });
    await expect(page.getByText('Events tonight')).toBeVisible({ timeout: 20_000 });
    expect(await zonesOnGlass(page)).toEqual(['z-events', 'z-footer']);
    // Back still goes to Home: the visit's history survived the revision.
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('edu:touch-scene-change', { detail: { sceneId: '__previous__', transition: 'cut' } })));
    await expect.poll(() => zonesOnGlass(page)).toEqual(['z-footer', 'z-home']);
  });

  test('bug 3 — touch off, a second populated page added by a new revision starts rotation without a reload', async ({ page }) => {
    test.setTimeout(180_000);
    const state: MockState = {
      board: {
        rev: 'r1', touch: false,
        scenes: [HOME],
        zones: [{ id: 'z-home', sceneId: 'home', text: 'Slide one v1' }],
      },
    };
    await boot(page, state);
    await expect(page.getByText('Slide one v1')).toBeVisible({ timeout: 20_000 });
    await revise(page, state, {
      rev: 'r2', touch: false,
      scenes: [HOME, EVENTS],
      zones: [
        { id: 'z-home', sceneId: 'home', text: 'Slide one v2' },
        { id: 'z-events', sceneId: 'events', text: 'Slide two' },
      ],
    });
    await expect(page.getByText('Slide one v2')).toBeVisible({ timeout: 20_000 });
    // About 8 s a page: within 11 one-second samples the second page shows.
    const samples = await sample(page, 11);
    expect(samples.some((s) => s.length === 1 && s[0] === 'z-events')).toBe(true);
    // Never a blank interval.
    expect(samples.every((s) => s.length === 1)).toBe(true);

    // Two → one: the second page goes away, the board stays on the first.
    await revise(page, state, {
      rev: 'r3', touch: false,
      scenes: [HOME],
      zones: [{ id: 'z-home', sceneId: 'home', text: 'Slide one v3' }],
    });
    await expect(page.getByText('Slide one v3')).toBeVisible({ timeout: 20_000 });
    const after = await sample(page, 10);
    expect(after.every((s) => s.length === 1 && s[0] === 'z-home')).toBe(true);
  });
});
