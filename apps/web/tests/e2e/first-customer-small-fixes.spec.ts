/**
 * Small faults two browser walks found (2026-12-25), each at the owner's own
 * window (1325×758), in both engines and a mocked API:
 *
 *   1. the owner's customer list follows the address through Back and Forward;
 *   2. every column of the district dashboard's Locations table is on screen;
 *   3. the Uptime card's four counts never touch each other, nor lie under the
 *      floating bug button;
 *   4. the template editor's top bar holds in every language: one line per
 *      label, nothing cut, nothing outside the bar;
 *   5. a screen row's action button is one line in every language.
 *
 * Every API call is intercepted. `SMALL_FIXES_SHOTS=<dir>` also saves pictures.
 */
import { test, expect, type Page } from '@playwright/test';
import { E2E_ORIGIN } from './helpers/e2e-origin';

const HQ = 'small-fixes-hq';
const SHOTS = process.env.SMALL_FIXES_SHOTS;
const MIN = 60_000;
const iso = (ago: number) => new Date(Date.now() - ago).toISOString();

const scr = (id: string, tenant: string, over: Record<string, unknown> = {}) => ({
  id, name: id, status: 'ONLINE', screenGroup: null, sourceTenant: { id: tenant, name: tenant, slug: tenant },
  renderHealth: 'OK', renderStale: false, renderStaleSeconds: 10, pushChannel: 'live',
  lastPingAt: iso(30_000), lastRenderedAt: iso(20_000), lastCacheReport: null, ...over,
});
const PLACES = [
  { id: HQ, name: 'Pine Ridge Schools', slug: HQ },
  { id: 'middle', name: 'Pine Ridge Middle', slug: 'middle' },
  { id: 'hamilton', name: 'Alexander Hamilton Elementary School', slug: 'hamilton' },
  { id: 'annex', name: 'Pine Ridge Annex', slug: 'annex' },
];
const FLEET = {
  root: { id: HQ, name: 'Pine Ridge Schools', slug: HQ, vertical: 'K12' },
  locations: PLACES,
  stats: { total: 5, online: 3, offline: 2, locationCount: 4 },
  screens: [
    scr('hq-1', HQ, { status: 'OFFLINE', lastPingAt: iso(3 * 60 * MIN) }),
    scr('mid-1', 'middle', { status: 'OFFLINE', lastPingAt: iso(2 * 60 * MIN) }),
    scr('ham-1', 'hamilton', { pushChannel: 'stale', pendingRefreshAtMs: Date.now() - 20 * MIN, lastCacheReport: { emergency: { count: 6, bytes: 9000 } }, lastCacheReportAt: iso(MIN) }),
    scr('ham-2', 'hamilton', { pushChannel: 'stale', pendingRefreshAtMs: Date.now() - 20 * MIN, lastCacheReport: { emergency: { count: 6, bytes: 9000 } }, lastCacheReportAt: iso(MIN) }),
    scr('ham-3', 'hamilton'),
  ],
};
const PULSE_SERIES = Array.from({ length: 96 }, (_, i) => ({ ts: Date.now() - (96 - i) * 15 * MIN, online: i > 60 ? 0 : 1, offline: i > 60 ? 1 : 0, notPainting: 0, total: 1 }));
const deployment = (tenantId: string, ago: number) => ({
  id: `d-${tenantId}`, tenantId, label: 'Lobby loop', createdAt: iso(ago), valueMs: Date.now() - ago, targetCount: 1,
  convergence: { converged: 0, painting: 0, done: false }, targets: [],
});

const customer = (id: string, name: string) => ({
  id, name, slug: id, vertical: 'K12', createdAt: '2026-01-01T00:00:00Z', archived: false, plan: 'ANNUAL', billingMode: 'INVOICE',
  licenseStatus: 'ACTIVE', status: 'active', seatLimit: 5, seatsUsed: 2, locations: 0, monthlyPriceCents: 2000,
  renewalDate: '2027-07-01T00:00:00Z', lastActivityAt: null, openInvoiceCents: 0, overdueInvoices: 0,
});
const CUSTOMERS = [customer('acme', 'Acme Schools'), customer('pine', 'Pine Ridge Schools'), customer('cafe', 'Card Cafe')];

const SITE_SCREENS = [
  scr('Front Entrance', HQ, { lastPingAt: iso(20_000) }),
  scr('Main Office', HQ, { status: 'OFFLINE', lastPingAt: iso(6 * 60 * MIN), renderHealth: 'STALE', renderStale: true, lastRenderedAt: iso(6 * 60 * MIN), pushChannel: 'stale' }),
  scr('Cafeteria Left', HQ, { lastPingAt: iso(20_000), renderHealth: 'STALE', renderStale: true, renderStaleSeconds: 5400, lastRenderedAt: iso(90 * MIN) }),
];
const BOARD = {
  id: 'board', name: 'Welcome board', description: null, tenantId: HQ, isSystem: false, isTouchEnabled: false, status: 'ACTIVE',
  category: 'LOBBY', orientation: 'LANDSCAPE', screenWidth: 1920, screenHeight: 1080, bgColor: '#ffffff', bgImage: null, bgGradient: null,
  createdAt: iso(60 * MIN), updatedAt: iso(60 * MIN), scenes: [],
  zones: [{ id: 'z1', templateId: 'board', name: 'Hours', widgetType: 'TEXT', x: 5, y: 10, width: 50, height: 20, zIndex: 1, sortOrder: 0, sceneId: null, touchAction: null, locked: false, defaultConfig: { content: 'Open at 8' } }],
};

async function open(page: Page, role: string, locale = 'en', pulse = false) {
  const user = { id: 'me', email: 'owner@example.test', role, tenantId: HQ, canTriggerPanic: true };
  await page.setViewportSize({ width: 1325, height: 758 });
  await page.context().addCookies([{ name: 'venueos_locale', value: locale, url: E2E_ORIGIN }]);
  await page.route('**/api/v1/**', (route) => {
    const headers = {
      'Access-Control-Allow-Origin': E2E_ORIGIN, 'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with',
      'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
    };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers, body: '' });
    const url = new URL(route.request().url());
    const path = url.pathname.replace(/^.*\/api\/v1/, '');
    let body: unknown = path.endsWith('s') ? [] : {};
    if (path === '/auth/me') body = user;
    if (path === '/tenants') body = { id: HQ, name: 'Pine Ridge Schools', slug: HQ, vertical: 'K12', emergencyStatus: 'INACTIVE', emergencyEnabled: true, emergencyEnabledEffective: true };
    if (path === '/tenants/accessible') body = PLACES;
    if (path === '/branding/me') body = { displayName: 'Pine Ridge Schools', primaryColor: '#4f46e5' };
    if (path === '/screens/fleet') body = FLEET;
    if (path === '/screens/fleet-pulse') body = { fleet: pulse ? PULSE_SERIES : [], locations: { [HQ]: PULSE_SERIES, middle: PULSE_SERIES, hamilton: PULSE_SERIES } };
    if (path === '/screens/deployments') body = { deployments: [deployment(HQ, 25 * MIN), deployment('middle', 59 * MIN), deployment('hamilton', 23 * 60 * MIN)] };
    if (path === '/emergency/readiness/district') {
      body = { delivery: { key: 'delivery', status: 'ok' }, notReadyCount: 3, schools: [
        { tenantId: HQ, isSelf: true, verdict: 'NOT_CONFIGURED', missingTypes: [] }, { tenantId: 'middle', verdict: 'NOT_CONFIGURED', missingTypes: [] },
        { tenantId: 'hamilton', verdict: 'NEEDS_ATTENTION', missingTypes: [] }, { tenantId: 'annex', verdict: 'NOT_CONFIGURED', missingTypes: [] },
      ] };
    }
    if (path === '/screens') body = SITE_SCREENS;
    if (path === '/templates/board') body = BOARD;
    if (path === '/audit') body = { items: [], total: 0, limit: 1, offset: 0 };
    if (path === '/audit/recent') body = [];
    if (path === '/submissions/pending-counts') body = { byTenant: [], total: 0 };
    if (path === '/super/customers') {
      const q = url.searchParams.get('q')?.toLowerCase();
      const rows = CUSTOMERS.filter((c) => (!q || c.name.toLowerCase().includes(q)) && (!url.searchParams.get('renewal') || c.id === 'cafe'));
      body = { total: rows.length, page: 1, pageSize: 25, pages: 1, rows };
    }
    return route.fulfill({ status: 200, contentType: 'application/json', headers, body: JSON.stringify(body) });
  });
  await page.route('**/api/build-info', (route) => route.fulfill({ contentType: 'application/json', body: '{}' }));
  await page.addInitScript((u) => {
    localStorage.setItem('edu_cms_eula_accepted_v1.0', '1');
    const b64 = (v: unknown) => btoa(JSON.stringify(v)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
    sessionStorage.setItem('edu_cms_token', `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: u.id, tenantId: u.tenantId, role: u.role, exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`);
    sessionStorage.setItem('edu_cms_user', JSON.stringify(u));
  }, user);
}

const shot = async (page: Page, name: string, engine: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${engine}.png` });
};

test('owner console: after a typed word, Back and Forward each show the list as it was left, search box included', async ({ page, browserName }) => {
  await open(page, 'SUPER_ADMIN');
  const rows = page.getByTestId('customer-row');
  const box = page.locator('main input[type=search], input[type=search]').first();
  await page.goto('/super/customers?renewal=due30', { waitUntil: 'domcontentloaded' });
  await expect(rows).toHaveCount(1, { timeout: 30_000 });
  await page.locator('a[href="/super/customers"]:visible').first().click();
  await expect(rows).toHaveCount(3);
  await box.fill('pine');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('Pine Ridge');
  await page.goBack();
  await expect(page).toHaveURL(/renewal=due30$/);
  await expect(rows).toContainText('Card Cafe');
  await expect(box).toHaveValue('');
  await page.waitForTimeout(600); // the search box's own delay is over
  await page.goForward();
  await expect(page).toHaveURL(/\/super\/customers$/);
  await expect(box).toHaveValue('pine');
  await shot(page, 'customers-forward', browserName);
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('Pine Ridge');
});

for (const locale of ['en', 'es', 'zh'] as const) {
  test(`district dashboard (${locale}): every column of the Locations table is on screen`, async ({ page, browserName }) => {
    await open(page, 'DISTRICT_ADMIN', locale);
    await page.goto(`/${HQ}/dashboard`, { waitUntil: 'domcontentloaded' });
    const table = page.locator('table').filter({ hasText: 'Alexander Hamilton' });
    await expect(table).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('html')).toHaveAttribute('lang', new RegExp(`^${locale}`));
    await page.evaluate(() => document.fonts.ready);
    await table.scrollIntoViewIfNeeded();
    await shot(page, `locations-${locale}`, browserName);
    for (const width of [1325, 1440, 1536, 1920]) {
      await page.setViewportSize({ width, height: 758 });
      const m = await table.evaluate((el) => {
        const box = el.parentElement!;
        const b = box.getBoundingClientRect();
        const cells = [...el.querySelectorAll('tr')].map((r) => r.lastElementChild!.getBoundingClientRect().right);
        // Text drawn outside its own cell would run into the next column.
        const spilled = [...el.querySelectorAll('td, th')].filter((c) => c.scrollWidth > c.clientWidth + 1).map((c) => c.textContent);
        return { columns: el.querySelectorAll('th').length, right: Math.max(...cells), boxRight: b.right, scroll: box.scrollWidth - box.clientWidth, spilled };
      });
      expect(m.columns, `${width}px`).toBe(9);
      expect(m.right, `${width}px: last column`).toBeLessThanOrEqual(m.boxRight + 0.5);
      expect(m.scroll, `${width}px: sideways scroll`).toBeLessThanOrEqual(0);
      expect(m.spilled, `${width}px: text outside its cell`).toEqual([]);
    }
  });

  for (const pulse of [false, true]) {
    test(`Uptime card (${locale}, ${pulse ? 'with' : 'before'} a day of history): the four counts stand clear of each other and of the bug button`, async ({ page, browserName }) => {
      await open(page, 'DISTRICT_ADMIN', locale, pulse);
      await page.goto(`/${HQ}/dashboard`, { waitUntil: 'domcontentloaded' });
      const card = page.getByTestId('uptime-card');
      await expect(card).toBeVisible({ timeout: 30_000 });
      await expect(page.locator('html')).toHaveAttribute('lang', new RegExp(`^${locale}`));
      await expect(page.getByTestId('bug-reporter-fab')).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await card.evaluate((el) => el.scrollIntoView({ block: 'end' }));
      await shot(page, `uptime-${locale}-${pulse ? 'history' : 'new'}`, browserName);
      const { labels, bug, clipped } = await card.evaluate((el) => {
        const text = (n: Element) => {
          const r = document.createRange();
          r.selectNodeContents(n);
          const b = r.getBoundingClientRect();
          return { t: n.textContent, l: b.left, r: b.right, top: b.top, b: b.bottom };
        };
        const strongs = [...el.querySelectorAll('strong')].filter((s) => s.nextElementSibling?.tagName === 'SPAN' && /^\d+$/.test(s.textContent ?? ''));
        const frame = el.parentElement!;
        return {
          labels: strongs.map((s) => text(s.nextElementSibling!)),
          bug: document.querySelector('[data-testid=bug-reporter-fab]')!.getBoundingClientRect().left,
          clipped: frame.scrollHeight - frame.clientHeight,
        };
      });
      expect(labels).toHaveLength(4);
      for (let i = 0; i < 4; i++) {
        // The button floats, so any scroll position can bring a label level with it.
        expect(labels[i].r, `"${labels[i].t}" reaches under the bug button`).toBeLessThanOrEqual(bug);
        for (let j = i + 1; j < 4; j++) {
          const x = Math.min(labels[i].r, labels[j].r) - Math.max(labels[i].l, labels[j].l);
          const y = Math.min(labels[i].b, labels[j].b) - Math.max(labels[i].top, labels[j].top);
          expect(x > 0 && y > 0, `"${labels[i].t}" runs into "${labels[j].t}"`).toBe(false);
        }
      }
      expect(clipped).toBeLessThanOrEqual(0);
    });
  }
}

/** Every piece of visible text in `sel`: how many lines it takes and where it is drawn. */
const linesOf = (page: Page, sel: string) => page.evaluate((q) => [...document.querySelectorAll(q)].map((root) => {
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const text: { t: string; lines: number; l: number; r: number; top: number; b: number }[] = [];
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (!n.textContent?.trim()) continue;
    const range = document.createRange();
    range.selectNodeContents(n);
    const rects = [...range.getClientRects()].filter((x) => x.width > 0.5 && x.height > 0.5);
    if (!rects.length) continue;
    text.push({
      t: n.textContent.trim(), lines: new Set(rects.map((x) => Math.round(x.top))).size,
      l: Math.min(...rects.map((x) => x.left)), r: Math.max(...rects.map((x) => x.right)),
      top: Math.min(...rects.map((x) => x.top)), b: Math.max(...rects.map((x) => x.bottom)),
    });
  }
  const box = root.getBoundingClientRect();
  return { text, l: box.left, r: box.right, top: box.top, b: box.bottom };
}), sel);

const BAR = 'div.h-14:has([data-touch-toggle])';

for (const locale of ['en', 'es', 'zh'] as const) {
  test(`template editor (${locale}): the top bar holds, one line per label, nothing cut or outside`, async ({ page, browserName }) => {
    test.setTimeout(90_000);
    await open(page, 'SCHOOL_ADMIN', locale);
    await page.goto(`/${HQ}/templates/builder/board`, { waitUntil: 'domcontentloaded' });
    const bar = page.locator(BAR);
    await expect(bar).toBeVisible({ timeout: 60_000 });
    await expect(page.locator('html')).toHaveAttribute('lang', new RegExp(`^${locale}`));
    await page.evaluate(() => document.fonts.ready);
    const check = async (state: string) => {
      for (const width of [1325, 1280, 1440, 1024]) {
        await page.setViewportSize({ width, height: 758 });
        // The bar fits itself once the browser reports its new width, which a
        // busy machine does late: until then the old bar would pass, and the
        // new one be measured half-way. It must settle, and then hold.
        await page.waitForFunction((w) => window.innerWidth === w, width);
        await page.evaluate(() => new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)); }));
        await expect(() => holds(state, width)).toPass({ timeout: 10_000 });
        await page.waitForTimeout(150);
        await holds(state, width);
        if (width !== 1024) await shot(page, `builder-${locale}-${state}-${width}`, browserName);
      }
    };
    const holds = async (state: string, width: number) => {
      const at = `${state}, ${width}px`;
      const [m] = await linesOf(page, BAR);
      expect(m.text.filter((x) => x.lines > 1).map((x) => x.t), `${at}: wrapped`).toEqual([]);
      // The board's own name may shorten; no other text may.
      expect(m.text.filter((x) => x.t !== BOARD.name && (x.top < m.top || x.b > m.b || x.l < m.l || x.r > m.r)).map((x) => x.t), `${at}: outside the bar`).toEqual([]);
      const buttons = await bar.locator('button:visible').evaluateAll((els) => els.map((e) => {
        const b = e.getBoundingClientRect();
        return { name: (e.getAttribute('aria-label') || e.textContent || e.getAttribute('title') || '').trim(), title: e.getAttribute('title') ?? '', words: (e as HTMLElement).innerText.trim(), l: b.left, r: b.right, top: b.top, b: b.bottom };
      }));
      expect(buttons.length, at).toBe(10);
      for (const [i, b] of buttons.entries()) {
        expect(b.name, `${at}: a button without a name`).not.toBe('');
        if (!b.words && i > 0) expect(b.title, `${at}: "${b.name}" shows only its icon`).not.toBe('');
        expect(b.l >= m.l && b.r <= m.r && b.top >= m.top && b.b <= m.b, `${at}: "${b.name}" leaves the bar`).toBe(true);
        if (i) expect(b.l, `${at}: "${b.name}" lies on "${buttons[i - 1].name}"`).toBeGreaterThanOrEqual(buttons[i - 1].r);
      }
      // English at the owner's window keeps every word.
      if (locale === 'en' && state === 'saved' && width !== 1024) {
        for (const word of ['Touch screen', 'Put on a screen', 'Discard changes', 'Save as copy', 'Save', 'Close']) {
          expect(m.text.map((x) => x.t), at).toContain(word);
        }
      }
    };
    await check('saved');
    await bar.locator('[data-touch-toggle]').click();
    await expect(bar.locator('[data-discard-changes]')).toBeEnabled();
    await check('unsaved');
  });

  test(`Screens list (${locale}): each row's action button is one line and on screen`, async ({ page, browserName }) => {
    await open(page, 'SCHOOL_ADMIN', locale);
    await page.goto(`/${HQ}/screens`, { waitUntil: 'domcontentloaded' });
    const table = page.locator('table').filter({ hasText: 'Main Office' });
    await expect(table).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('html')).toHaveAttribute('lang', new RegExp(`^${locale}`));
    await page.evaluate(() => document.fonts.ready);
    await shot(page, `screens-${locale}`, browserName);
    const actions = await linesOf(page, 'table tbody tr td:last-child button');
    const worded = actions.filter((a) => a.text.length);
    expect(worded).toHaveLength(SITE_SCREENS.length);
    const edge = await table.evaluate((el) => ({ right: el.parentElement!.getBoundingClientRect().right, scroll: el.parentElement!.scrollWidth - el.parentElement!.clientWidth }));
    for (const a of worded) {
      expect(a.text.map((x) => x.lines), a.text[0].t).toEqual([1]);
      expect(a.r, `"${a.text[0].t}" is cut`).toBeLessThanOrEqual(edge.right);
    }
    expect(edge.scroll, 'sideways scroll').toBeLessThanOrEqual(0);
  });
}
