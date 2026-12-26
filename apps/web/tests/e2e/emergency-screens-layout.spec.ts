/**
 * The alert screens at the sizes people have open (2026-12-25).
 *
 * 1325 × 758 is a 13-inch laptop's Safari window. At that size the Emergency
 * button in the left menu was partly under the name card, and the all-clear
 * control of the full-page alert view was half below the window's edge. This
 * file measures real boxes in both engines, on the production build:
 *
 *   1. the left menu: the Emergency button and the set-up link lie above the
 *      name card and inside the window, and a click on the button's lower edge
 *      reaches the button. When the menu does not fit, the page links scroll;
 *   2. the alert view: every control a person needs is on screen without
 *      scrolling; with a long list the view scrolls, by wheel and by keyboard;
 *   3. /panic: where an alert goes is on the page before a button is pressed,
 *      without costing the trigger buttons their size; a drill is drawn as a
 *      drill; a location's alert carries its name; the list closes once the
 *      last alert has ended.
 *
 * Every API call is mocked. The only all-clear here goes to the mock.
 */
import { test, expect, type Locator, type Page } from '@playwright/test';
import { emptyDistrictReadiness } from '../fixtures/api-contract';

const SCHOOL = { id: 'layout-school', slug: 'layout-school', name: 'Maple Valley High', parentId: 'layout-district' };
const DISTRICT = { id: 'layout-district', slug: 'layout-district', name: 'Maple Valley School District', parentId: null };
const PERSON = {
  id: 'layout-user', email: 'priya@maple-valley.test', firstName: 'Priya', lastName: 'Shah', role: 'SCHOOL_ADMIN',
  tenantId: SCHOOL.id, tenantSlug: SCHOOL.slug, tenantName: SCHOOL.name,
  // A school's menu is the longest: it has Sports.
  tenantVertical: 'K12', canTriggerPanic: true,
};

const tenantAlert = (over: Record<string, unknown> = {}) => ({
  alertId: 'ovr_1', scopeType: 'tenant', scopeId: SCHOOL.id, targetName: SCHOOL.name, tenantId: SCHOOL.id, tenantName: SCHOOL.name,
  type: 'LOCKDOWN', severity: 'CRITICAL', isDrill: false, screenCount: 24, showingCount: null, confirmedCount: 21,
  triggeredAt: new Date().toISOString(), ...over,
});
const LIVE = tenantAlert();
const DRILL = tenantAlert({ isDrill: true });
const FROM_ABOVE = tenantAlert({ raisedAbove: { tenantId: DISTRICT.id, tenantName: DISTRICT.name } });

interface World {
  alerts: Record<string, unknown>[];
  clears: string[];
  /** The server cannot read the organisations above. */
  aboveUnknown?: boolean;
}

async function setUp(
  page: Page,
  opts: { alerts?: Record<string, unknown>[]; tenant?: Record<string, unknown>; person?: Record<string, unknown>; colour?: string; bodies?: Record<string, unknown> } = {},
): Promise<World> {
  const world: World = { alerts: opts.alerts ?? [], clears: [] };
  const person = { ...PERSON, ...opts.person };
  await page.addInitScript((u) => {
    localStorage.setItem('edu_cms_eula_accepted_v1.0', '1');
    const b64 = (v: unknown) => btoa(JSON.stringify(v)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
    const claims = { sub: u.id, tenantId: u.tenantId, role: u.role, exp: Math.floor(Date.now() / 1000) + 3600 };
    sessionStorage.setItem('edu_cms_token', `${b64({ alg: 'none', typ: 'JWT' })}.${b64(claims)}.sig`);
    sessionStorage.setItem('edu_cms_user', JSON.stringify(u));
  }, person as typeof PERSON);
  await page.route('**/api/build-info', (route) => route.fulfill({ contentType: 'application/json', body: '{}' }));
  await page.route('**/api/v1/**', (route) => {
    const headers = {
      'Access-Control-Allow-Origin': new URL(page.url()).origin, 'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with',
      'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
    };
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers, body: '' });
    const path = new URL(req.url()).pathname.replace(/^.*\/api\/v1/, '');
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', headers, body: JSON.stringify(body) });
    const clear = /^\/emergency\/([^/]+)\/all-clear$/.exec(path);
    if (req.method() === 'POST' && clear) {
      const id = decodeURIComponent(clear[1]);
      world.clears.push(id);
      world.alerts = world.alerts.filter((a) => a.alertId !== id);
      return json({ success: true }, 201);
    }
    const on = world.alerts.length > 0;
    const drill = on && world.alerts.every((a) => a.isDrill === true);
    const bodies: Record<string, unknown> = {
      '/auth/me': person, '/users/me': person,
      '/tenants': {
        ...SCHOOL, vertical: 'K12', panicLockdownPlaylistId: 'layout-lockdown',
        emergencyStatus: on ? 'CRITICAL' : 'INACTIVE', emergencyAlertId: on ? world.alerts[0].alertId : null,
        emergencyIsDrill: drill, emergencyScopedAlertActive: false, ...opts.tenant,
        ...(world.aboveUnknown ? { emergencyStateUnknown: true } : {}),
      },
      '/tenants/accessible': { current: person.tenantId, tenants: [SCHOOL, DISTRICT] },
      '/tenants/children': { districtId: DISTRICT.id, children: [] },
      '/branding/me': { displayName: SCHOOL.name, ...(opts.colour ? { palette: { primary: opts.colour } } : {}) }, '/branding/context': {},
      '/emergency/active': { alerts: world.alerts, ...(world.aboveUnknown ? { aboveUnknown: true } : {}) },
      '/emergency/targets': {
        tenantId: person.tenantId, tenantName: person.tenantName, allScreensCount: 24,
        groups: [{ id: 'g-gym', name: 'Gym', tenantId: person.tenantId, tenantName: person.tenantName, screenCount: 6 }], screens: [],
      },
      '/emergency/readiness/district': emptyDistrictReadiness(),
      '/submissions/pending-counts': { byTenant: [], total: 0 },
      '/deployments': { deployments: [] },
      '/audit': { items: [], total: 0 },
      '/assets/storage-summary': { totalBytes: 0, totalFiles: 0, images: { bytes: 0, files: 0 }, videos: { bytes: 0, files: 0 }, other: { bytes: 0, files: 0 } },
    };
    return json(opts.bodies?.[path] ?? bodies[path] ?? []);
  });
  return world;
}

/** Screenshots a person looks at; kept outside the run's own folder when asked. */
async function look(page: Page, name: string) {
  const info = test.info();
  const file = `${name}-${info.project.name}.png`;
  await page.screenshot({ path: process.env.ALERT_SHOTS ? `${process.env.ALERT_SHOTS}/${file}` : info.outputPath(file) });
}

async function box(locator: Locator) {
  const b = await locator.boundingBox();
  if (!b) throw new Error('not drawn');
  return { top: b.y, bottom: b.y + b.height, left: b.x, right: b.x + b.width, height: b.height, width: b.width };
}

/** What a click there reaches: true when it is the element or something in it. */
const hit = (locator: Locator, edge: 'top' | 'bottom') =>
  locator.evaluate((el, at) => {
    const r = el.getBoundingClientRect();
    const found = document.elementFromPoint(r.left + r.width / 2, at === 'top' ? r.top + 2 : r.bottom - 2);
    return !!found && el.contains(found);
  }, edge);

/**
 * The line a person types in is on screen, inside the box that scrolls, with
 * nothing over it. Not "the whole field": WebKit on Linux brings the line with
 * the caret to the window's edge and leaves the field's lower padding below it.
 */
async function lineShown(field: Locator, scroller: Locator) {
  const input = await field.elementHandle();
  return scroller.evaluate((box, el) => {
    const r = (el as HTMLElement).getBoundingClientRect();
    const middle = r.top + r.height / 2;
    const top = box.getBoundingClientRect().top + box.clientTop;
    const bottom = Math.min(window.innerHeight, top + box.clientHeight);
    // Half a line of text above and below the field's middle.
    return middle - 9 >= Math.max(0, top) && middle + 9 <= bottom && document.elementFromPoint(r.left + r.width / 2, middle) === el;
  }, input);
}

/**
 * How dark the page's own paint is in a thin strip of the links area, just
 * inside its upper or lower edge and left of the links: 0 = white. This is
 * where the "there is more" shadow shows, read from the rendered pixels.
 */
async function edgeShade(page: Page, nav: Locator, edge: 'top' | 'bottom') {
  const b = await box(nav);
  const png = await page.screenshot({
    clip: { x: Math.ceil(b.left) + 4, y: edge === 'top' ? Math.ceil(b.top) + 1 : Math.floor(b.bottom) - 4, width: 6, height: 3 },
  });
  return page.evaluate(async (data) => {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(bitmap, 0, 0);
    const px = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data;
    let darkest = 255;
    for (let i = 0; i < px.length; i += 4) darkest = Math.min(darkest, px[i]);
    return 255 - darkest;
  }, png.toString('base64'));
}

/** The classic phone chrome opens the same menu as a drawer (the default one has no drawer). */
const classicPhone = (page: Page) => page.addInitScript(() => localStorage.setItem('venueos_mobile_shell', 'classic'));
async function openDrawer(page: Page) {
  await page.locator('header button.md\\:hidden:has(svg.lucide-menu)').click({ timeout: 30_000 });
  await expect(page.getByTestId('sidebar-emergency-trigger')).toBeInViewport({ ratio: 1 });
}

/** The page links' boxes, the links area, and how much of it is out of sight. */
const menuLinks = (page: Page) =>
  page.locator('aside nav').evaluate((nav) => {
    const n = nav.getBoundingClientRect();
    return {
      top: n.top, bottom: n.bottom, hidden: nav.scrollHeight - nav.clientHeight,
      links: Array.from(nav.querySelectorAll('a')).map((a) => {
        const r = a.getBoundingClientRect();
        return { name: a.textContent, top: r.top, bottom: r.bottom, height: r.height };
      }),
    };
  });

const SIZES = [
  { width: 1325, height: 758 },
  { width: 1280, height: 720 },
  { width: 1440, height: 900 },
];

test.describe('the left menu: the Emergency button is whole', () => {
  for (const size of SIZES) {
    for (const contentSet of [true, false]) {
      test(`${size.width}x${size.height}, ${contentSet ? 'alert content set' : 'no alert content of its own'}`, async ({ page }) => {
        await page.setViewportSize(size);
        await setUp(page, contentSet ? {} : { tenant: { panicLockdownPlaylistId: null } });
        await page.goto(`/${SCHOOL.slug}/playlists`, { waitUntil: 'domcontentloaded' });
        const button = page.getByTestId('sidebar-emergency-trigger');
        const link = page.getByTestId('sidebar-emergency-setup');
        await expect(button).toBeVisible({ timeout: 30_000 });
        if (contentSet) await expect(link).toHaveCount(0);
        else await expect(link).toBeVisible();
        await page.waitForTimeout(300);
        await look(page, `menu-${size.width}x${size.height}-${contentSet ? 'set' : 'unset'}`);

        const signOut = page.locator('aside').getByRole('button', { name: 'Sign out' });
        const card = await box(signOut.locator('xpath=..'));
        expect(card.bottom).toBeLessThanOrEqual(size.height);
        for (const control of contentSet ? [button] : [button, link]) {
          const b = await box(control);
          expect.soft(b.top).toBeGreaterThanOrEqual(0);
          expect.soft(b.bottom, 'fully above the name card').toBeLessThanOrEqual(card.top);
          expect.soft(await hit(control, 'top'), 'its upper edge').toBe(true);
          expect.soft(await hit(control, 'bottom'), 'its lower edge').toBe(true);
        }
        // On the owner's laptop everything is there without scrolling; where
        // it is not, the edge says that there is more.
        const menu = await menuLinks(page);
        expect(menu.links).toHaveLength(9);
        for (const l of menu.links) expect.soft(l.height, `${l.name}: height`).toBeGreaterThanOrEqual(40);
        if (size.height >= 758) {
          for (const l of menu.links) {
            expect.soft(l.top, `${l.name}: top`).toBeGreaterThanOrEqual(menu.top);
            expect.soft(l.bottom, `${l.name}: bottom`).toBeLessThanOrEqual(menu.bottom);
          }
          expect.soft(menu.hidden).toBeLessThanOrEqual(0);
        }
        const nav = page.locator('aside nav');
        const shade = await edgeShade(page, nav, 'bottom');
        if (menu.hidden > 0) expect.soft(shade, 'more below').toBeGreaterThanOrEqual(8);
        else expect.soft(shade, 'nothing below').toBeLessThanOrEqual(1);
        console.log(`[menu] ${size.width}x${size.height} ${contentSet ? 'set' : 'unset'}: link ${menu.links[0].height} px, hidden ${menu.hidden}, to spare ${(card.top - (await box(contentSet ? button : link)).bottom).toFixed(1)}, shade ${shade}`);

        // Whatever does not fit scrolls: the last page link can be reached, and
        // the button has not moved for it.
        const before = await box(button);
        const last = page.locator('aside nav a:not([data-testid="sidebar-emergency-setup"])').last();
        await last.scrollIntoViewIfNeeded();
        expect.soft(await hit(last, 'bottom'), 'the last page link').toBe(true);
        expect.soft((await box(button)).top).toBe(before.top);
        await button.click({ position: { x: 20, y: before.height - 2 } });
        await expect(page.getByTestId('emergency-reach')).toBeVisible();
      });
    }
  }
});

test.describe('the left menu: when the links do not fit', () => {
  for (const size of [{ width: 1366, height: 650 }, { width: 390, height: 664 }]) {
    test(`${size.width}x${size.height}: a shadow at the edge where more is hidden, and only there`, async ({ page }) => {
      const phone = size.width < 768;
      await page.setViewportSize(size);
      if (phone) await classicPhone(page);
      await setUp(page, { tenant: { panicLockdownPlaylistId: null } });
      await page.goto(`/${SCHOOL.slug}/playlists`, { waitUntil: 'domcontentloaded' });
      if (phone) await openDrawer(page);
      const nav = page.locator('aside nav');
      await expect(nav.locator('a')).toHaveCount(9, { timeout: 30_000 });
      await expect(page.getByTestId('sidebar-emergency-trigger')).toBeInViewport({ ratio: 1 });
      await page.waitForTimeout(500);
      const menu = await menuLinks(page);
      expect(menu.hidden).toBeGreaterThan(0);
      for (const l of menu.links) expect.soft(l.height, `${l.name}: height`).toBeGreaterThanOrEqual(phone ? 44 : 40);
      const edges = async () => ({ top: await edgeShade(page, nav, 'top'), bottom: await edgeShade(page, nav, 'bottom') });
      const scrollTo = async (y: number) => {
        await nav.evaluate((el, to) => { el.scrollTop = to; }, y);
        await page.waitForTimeout(150);
      };
      await look(page, `menu-${size.width}x${size.height}-top`);
      const start = await edges();
      await scrollTo(menu.hidden / 2);
      await look(page, `menu-${size.width}x${size.height}-middle`);
      const middle = await edges();
      await scrollTo(menu.hidden);
      await look(page, `menu-${size.width}x${size.height}-end`);
      const end = await edges();
      console.log(`[menu] ${size.width}x${size.height}: link ${menu.links[0].height} px, hidden ${menu.hidden}, shades`, JSON.stringify({ start, middle, end }));
      expect.soft(start.top).toBeLessThanOrEqual(1);
      expect.soft(start.bottom).toBeGreaterThanOrEqual(8);
      expect.soft(end.top).toBeGreaterThanOrEqual(8);
      expect.soft(end.bottom).toBeLessThanOrEqual(1);
    });
  }

  test('390x844: the phone drawer keeps its own spacing', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await classicPhone(page);
    await setUp(page);
    await page.goto(`/${SCHOOL.slug}/playlists`, { waitUntil: 'domcontentloaded' });
    await openDrawer(page);
    await expect(page.locator('aside nav a')).toHaveCount(9, { timeout: 30_000 });
    await page.waitForTimeout(500);
    await look(page, 'menu-390x844-drawer');
    for (const l of (await menuLinks(page)).links) expect.soft(l.height, `${l.name}: height`).toBeGreaterThanOrEqual(44);
  });

  test('1325x758, the owner: ten links and the set-up link fit too', async ({ page }) => {
    await page.setViewportSize(SIZES[0]);
    await setUp(page, { person: { role: 'SUPER_ADMIN' }, tenant: { panicLockdownPlaylistId: null } });
    await page.goto(`/${SCHOOL.slug}/playlists`, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('aside nav a')).toHaveCount(10, { timeout: 30_000 });
    await page.waitForTimeout(300);
    await look(page, 'menu-1325x758-owner');
    expect((await menuLinks(page)).hidden).toBeLessThanOrEqual(0);
    await expect(page.getByTestId('sidebar-emergency-setup')).toBeInViewport({ ratio: 1 });
  });

  test('1325x758 in Spanish: no label wraps and the alert controls are whole', async ({ page, context, baseURL }) => {
    await context.addCookies([{ name: 'venueos_locale', value: 'es', url: baseURL! }]);
    await page.setViewportSize(SIZES[0]);
    await setUp(page, { tenant: { panicLockdownPlaylistId: null } });
    await page.goto(`/${SCHOOL.slug}/playlists`, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('aside nav')).toContainText('Pantallas', { timeout: 30_000 });
    await page.waitForTimeout(500);
    await look(page, 'menu-1325x758-es');
    const menu = await menuLinks(page);
    expect(menu.links).toHaveLength(9);
    expect.soft(menu.hidden).toBeLessThanOrEqual(0);
    expect.soft(new Set(menu.links.map((l) => l.height)).size, 'one line each').toBe(1);
    for (const id of ['sidebar-emergency-trigger', 'sidebar-emergency-setup']) {
      await expect(page.getByTestId(id)).toBeInViewport({ ratio: 1 });
      expect.soft(await hit(page.getByTestId(id), 'bottom'), id).toBe(true);
    }
  });
});

/**
 * The contrast of the drill view's labels and icons against what is really
 * behind them: the ink is the element's own colour; the ground is read from a
 * screenshot of the same place with the ink (and the pulse) taken away.
 */
async function drillInk(page: Page) {
  const parts = [
    ['ACTIVE ALERTS', page.getByTestId('emergency-active-alerts').locator('h2')],
    ['ALL-CLEAR AUTHORIZATION', page.locator('label[for="all-clear-input"]')],
    ['the big icon', page.locator('#emergency-overlay-title').locator('xpath=../preceding-sibling::div[1]').locator('svg')],
    ['the list icon', page.getByTestId('emergency-active-alerts').locator('li svg').first()],
  ] as const;
  const still = await page.addStyleTag({ content: '*{animation:none!important;transition:none!important}' });
  const out: { name: string; ink: number[]; ground: number[]; ratio: number }[] = [];
  for (const [name, el] of parts) {
    const b = await box(el);
    await el.evaluate((node) => { (node as HTMLElement).style.visibility = 'hidden'; });
    const png = await page.screenshot({ clip: { x: b.left, y: b.top, width: b.right - b.left, height: b.bottom - b.top } });
    await el.evaluate((node) => { (node as HTMLElement).style.visibility = ''; });
    out.push(await el.evaluate(async (node, { data, label }) => {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
      canvas.width = canvas.height = 1;
      ctx.fillStyle = getComputedStyle(node).color;
      ctx.fillRect(0, 0, 1, 1);
      const ink = Array.from(ctx.getImageData(0, 0, 1, 1).data).slice(0, 3);
      const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type: 'image/png' }));
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      ctx.drawImage(bitmap, 0, 0);
      const px = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data;
      const lum = (c: number[]) => {
        const [r, g, bl] = c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
        return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
      };
      const ratioTo = (c: number[]) => {
        const [hi, lo] = [lum(ink), lum(c)].sort((x, y) => y - x);
        return (hi + 0.05) / (lo + 0.05);
      };
      // The least favourable spot behind it.
      let ratio = Infinity;
      let ground = [0, 0, 0];
      for (let i = 0; i < px.length; i += 4) {
        const c = [px[i], px[i + 1], px[i + 2]];
        const at = ratioTo(c);
        if (at < ratio) { ratio = at; ground = c; }
      }
      return { name: label, ink, ground, ratio: Math.round(ratio * 100) / 100 };
    }, { data: png.toString('base64'), label: name }));
  }
  await still.evaluate((node) => (node as Element).remove());
  return out;
}

/** Computed colours as [r, g, b, alpha], whatever notation the engine reports them in. */
const paint = (locator: Locator, props: string[]) =>
  locator.evaluate((el, names) => {
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    const style = getComputedStyle(el);
    return names.map((name) => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = style.getPropertyValue(name);
      ctx.fillRect(0, 0, 1, 1);
      return Array.from(ctx.getImageData(0, 0, 1, 1).data);
    });
  }, props);
const near = (seen: number[], wanted: number[], what: string) =>
  seen.forEach((v, i) => expect.soft(Math.abs(v - wanted[i]), `${what}: ${seen} is not ${wanted}`).toBeLessThanOrEqual(3));
/** Contrast of a control's outline against the ground right beside it, from the pixels. */
async function outline(page: Page, el: Locator) {
  const still = await page.addStyleTag({ content: '*{animation:none!important;transition:none!important}' });
  const b = await box(el);
  // A column down through the middle of the top edge: ground, line, inside.
  const png = await page.screenshot({ clip: { x: Math.round(b.left + b.width / 2), y: Math.round(b.top) - 3, width: 1, height: 7 } });
  await still.evaluate((node) => (node as Element).remove());
  return page.evaluate(async (data) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type: 'image/png' }));
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(bitmap, 0, 0);
    const px = ctx.getImageData(0, 0, 1, bitmap.height).data;
    const lums: number[] = [];
    for (let i = 0; i < px.length; i += 4) {
      const [r, g, bl] = [px[i], px[i + 1], px[i + 2]].map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
      lums.push(0.2126 * r + 0.7152 * g + 0.0722 * bl);
    }
    const ratios = lums.map((l) => (Math.max(l, lums[0]) + 0.05) / (Math.min(l, lums[0]) + 0.05));
    return Math.round(Math.max(...ratios) * 100) / 100;
  }, png.toString('base64'));
}
const INDIGO = {
  200: [199, 210, 254, 255], 500: [99, 102, 241, 255], 600: [79, 70, 229, 255], 700: [67, 56, 202, 255], 950: [30, 27, 75, 255],
};

test.describe('the alert view: its controls are on screen', () => {
  const VIEWS = [
    { name: 'live', alerts: [LIVE], control: 'emergency-overlay-terminate' },
    { name: 'drill', alerts: [DRILL], control: 'emergency-overlay-terminate' },
    { name: 'above', alerts: [FROM_ABOVE], control: 'emergency-switch-to-raiser' },
  ];
  const open = async (page: Page, alerts: Record<string, unknown>[], colour?: string) => {
    const world = await setUp(page, { alerts, colour });
    await page.goto(`/${SCHOOL.slug}/playlists`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('emergency-active-alerts')).toBeVisible({ timeout: 30_000 });
    // The entrance is a 500 ms zoom.
    await page.waitForTimeout(800);
    return world;
  };

  for (const size of [SIZES[0], SIZES[1], { width: 390, height: 844 }]) {
    for (const view of VIEWS) {
      test(`${size.width}x${size.height}, ${view.name}`, async ({ page }) => {
        await page.setViewportSize(size);
        await open(page, view.alerts);
        await look(page, `view-${size.width}x${size.height}-${view.name}`);
        const overlay = page.getByTestId('emergency-overlay');
        expect(await overlay.evaluate((el) => el.scrollTop), 'nothing scrolled it').toBe(0);
        // One alert from above: one way to it, not two.
        if (view.name === 'above') await expect(page.getByTestId(view.control)).toHaveCount(1);
        const needed = [page.locator('#emergency-overlay-title'), page.getByTestId(view.control).last()];
        if (view.name !== 'above') needed.push(page.locator('#all-clear-input'));
        for (const control of needed) {
          const b = await box(control);
          expect.soft(b.top).toBeGreaterThanOrEqual(8);
          expect.soft(b.bottom, 'inside the window').toBeLessThanOrEqual(size.height - 8);
        }
        // The drill's labels: legible, and never the live alert's red.
        if (view.name === 'drill') {
          const seen = await drillInk(page);
          console.log(`[drill] ${size.width}x${size.height}`, JSON.stringify(seen));
          for (const part of seen) {
            expect.soft(part.ratio, part.name).toBeGreaterThanOrEqual(part.name.includes('icon') ? 3 : 4.5);
            expect.soft(part.ink[2], `${part.name}: not the red tone`).toBeGreaterThanOrEqual(part.ink[0]);
          }
          const line = await outline(page, page.getByTestId('emergency-overlay-send-another'));
          console.log(`[drill] ${size.width}x${size.height} outline`, line);
          expect.soft(line, 'the outline of "Send another alert"').toBeGreaterThanOrEqual(3);
        }
        // Nothing was taken away to make room.
        await expect(page.locator('#emergency-overlay-desc')).toBeVisible();
        await expect(page.getByTestId('emergency-alert-delivery')).toBeVisible();
        await expect(page.getByTestId('emergency-overlay-send-another')).toBeVisible();
      });
    }
  }

  // Indigo MEANS drill: it is the same at every organisation, whatever its own
  // colour. At a red one, a brand-coloured drill looked like a live alert.
  for (const [name, colour] of [['red', '#b91c1c'], ['yellow', '#facc15'], ['teal', '#0f766e']]) {
    test(`a drill at an organisation whose colour is ${name}: indigo, and the labels read`, async ({ page }) => {
      await page.setViewportSize(SIZES[0]);
      await open(page, [DRILL], colour);
      await look(page, `view-1325x758-drill-brand-${name}`);
      // The organisation's colour is in force on the page around it.
      const brand = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--brand-primary').trim().toLowerCase());
      expect(brand).toBe(colour);
      const [ground, edge] = await paint(page.getByTestId('emergency-overlay'), ['background-color', 'border-top-color']);
      near(ground, [...INDIGO[950].slice(0, 3), 230], 'the ground');
      near(edge, INDIGO[500], 'the border');
      near((await paint(page.getByTestId('emergency-overlay-terminate'), ['background-color']))[0], INDIGO[600], 'the all-clear button');
      near((await paint(page.getByTestId('sidebar-emergency-pill'), ['background-color']))[0], INDIGO[600], 'the menu mark');
      near((await paint(page.getByTestId('toolbar-emergency-pill'), ['background-color']))[0], INDIGO[600], 'the phone mark');
      near((await paint(page.getByTestId('toolbar-emergency-strip'), ['background-color']))[0], INDIGO[700], 'the phone strip');
      const seen = await drillInk(page);
      const line = await outline(page, page.getByTestId('emergency-overlay-send-another'));
      console.log(`[drill] ${name}`, JSON.stringify(seen), 'outline', line);
      for (const part of seen) expect.soft(part.ratio, part.name).toBeGreaterThanOrEqual(part.name.includes('icon') ? 3 : 4.5);
      expect.soft(line, 'the outline of "Send another alert"').toBeGreaterThanOrEqual(3);
      // The dialog in drill mode, opened from here.
      await page.getByTestId('emergency-overlay-send-another').click();
      await page.getByTestId('emergency-mode-drill').click();
      const dialog = page.getByTestId('emergency-trigger-dialog');
      await expect(dialog).toContainText('DRILL');
      expect(await dialog.evaluate((el) => getComputedStyle(el).getPropertyValue('--color-indigo-500').trim())).toBe('#6366f1');
      await page.waitForTimeout(500); // its entrance is a fade
      await look(page, `dialog-1325x758-drill-brand-${name}`);
    });
  }

  test('a live alert at an organisation whose colour is red stays red, not indigo', async ({ page }) => {
    await page.setViewportSize(SIZES[0]);
    await open(page, [LIVE], '#b91c1c');
    await look(page, 'view-1325x758-live-brand-red');
    const [ground] = await paint(page.getByTestId('emergency-overlay'), ['background-color']);
    expect(ground[0]).toBeGreaterThan(ground[2]);
  });

  test('/panic in drill mode is indigo, even with a red organisation’s colours on the page', async ({ page }) => {
    await page.setViewportSize(SIZES[0]);
    await open(page, [DRILL], '#b91c1c');
    // Leaving the dashboard puts the default colours back. The red ones are put
    // on the page again here: this page must not depend on that clean-up.
    const red = await page.evaluate(() => Array.from(document.documentElement.style).filter((n) => n.startsWith('--brand-'))
      .map((n) => [n, document.documentElement.style.getPropertyValue(n)]));
    await page.getByTestId('toolbar-emergency-strip').locator('a').evaluate((a) => (a as HTMLElement).click());
    await page.waitForURL(/\/panic/);
    await page.getByTestId('emergency-mode-drill').click();
    await expect(page.getByTestId('emergency-mode-switch')).toHaveAttribute('data-mode', 'drill');
    await page.evaluate((vars) => vars.forEach(([n, v]) => document.documentElement.style.setProperty(n, v)), red);
    const brand = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--brand-primary').trim().toLowerCase());
    expect(brand).toBe('#b91c1c');
    await page.waitForTimeout(400);
    await look(page, 'panic-1325x758-drill-brand-red');
    near((await paint(page.getByTestId('panic-hold-hint'), ['color']))[0], INDIGO[200], 'the hint');
  });

  test('the dashboard’s "Drill in progress" card is indigo at a red organisation', async ({ page }) => {
    await page.setViewportSize(SIZES[0]);
    await setUp(page, { alerts: [DRILL], colour: '#b91c1c' });
    await page.goto(`/${SCHOOL.slug}/dashboard`, { waitUntil: 'domcontentloaded' });
    const card = page.getByTestId('dashboard-drill-card');
    await expect(card).toBeAttached({ timeout: 30_000 });
    await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--brand-primary').trim().toLowerCase())).toBe('#b91c1c');
    near((await paint(card.locator('a'), ['color']))[0], INDIGO[700], 'the link on the card');
    near((await paint(card, ['--tw-gradient-from']))[0], INDIGO[700], 'the card');
  });

  for (const kind of ['live', 'drill'] as const) {
    test(`a ${kind} alert from above and the school's own: ending its own leaves the view up, also after a reload`, async ({ page }) => {
      const isDrill = kind === 'drill';
      await page.setViewportSize(SIZES[0]);
      const above = tenantAlert({ alertId: 'ovr_d', type: 'WEATHER', isDrill, raisedAbove: { tenantId: DISTRICT.id, tenantName: DISTRICT.name } });
      const world = await open(page, [tenantAlert({ isDrill }), above]);
      await page.locator('#all-clear-input').fill('CLEAR');
      await page.getByTestId('emergency-overlay-terminate').click();
      await expect.poll(() => world.clears, { timeout: 10_000 }).toEqual(['ovr_1']);
      const overlay = page.getByTestId('emergency-overlay');
      const only = async () => {
        await expect(overlay).toContainText(`Raised by ${DISTRICT.name}`, { timeout: 30_000 });
        await expect(overlay).toHaveAttribute('data-drill', String(isDrill));
        await expect(page.locator('#all-clear-input')).toHaveCount(0);
      };
      await only();
      await page.waitForTimeout(1500);
      await only();
      await page.reload({ waitUntil: 'domcontentloaded' });
      await only();
    });
  }

  /** Where the keyboard is: in the view (or in a dialog opened from it), or on the page behind. */
  const focusAt = (page: Page) =>
    page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      const view = document.querySelector('[data-testid="emergency-overlay"]')!;
      const name = el?.dataset.testid || el?.id || el?.getAttribute('aria-label') || el?.textContent?.trim().slice(0, 40) || el?.tagName || 'nothing';
      return { inside: !!el && view.contains(el), name };
    });
  /** Tab `presses` times; every stop must be inside `scope`. Returns the stops. */
  const tabRound = async (page: Page, presses: number, key = 'Tab', scope = '[data-testid="emergency-overlay"]') => {
    const stops: string[] = [];
    for (let i = 0; i < presses; i += 1) {
      await page.keyboard.press(key);
      const at = await focusAt(page);
      stops.push(at.name);
      expect.soft(await page.evaluate((sel) => !!document.querySelector(sel)?.contains(document.activeElement), scope), `${key} ${i + 1}: ${at.name}`).toBe(true);
    }
    return stops;
  };

  // 2026-12-25 — what ended and what did not is said IN the view: a toast lies under it.
  const PHONE = { width: 375, height: 812 };
  const STILL_ON = {
    en: { ended: 'Your alert has ended.', theirs: `Raised by ${DISTRICT.name}. Only they can end it.` },
    es: { ended: 'Su alerta ha terminado.', theirs: DISTRICT.name },
    zh: { ended: '您的警报已结束。', theirs: DISTRICT.name },
  };
  const endOwnUnderOneFromAbove = async (page: Page, isDrill: boolean) => {
    const above = tenantAlert({ alertId: 'ovr_d', type: 'WEATHER', isDrill, raisedAbove: { tenantId: DISTRICT.id, tenantName: DISTRICT.name } });
    const world = await open(page, [tenantAlert({ isDrill }), above]);
    await page.locator('#all-clear-input').fill('CLEAR');
    await page.getByTestId('emergency-overlay-terminate').click();
    await expect.poll(() => world.clears, { timeout: 10_000 }).toEqual(['ovr_1']);
    return world;
  };
  /** Whole, in the window, and nothing drawn over it: its middle and its corners are its own. */
  const readable = async (page: Page, note: Locator) => {
    await expect(note).toBeVisible();
    await page.waitForTimeout(600);
    const seen = await note.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const own = (x: number, y: number) => el.contains(document.elementFromPoint(x, y));
      return {
        inWindow: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
        own: [own(r.left + r.width / 2, r.top + r.height / 2), own(r.left + 14, r.top + 14), own(r.right - 14, r.bottom - 14)],
        cut: el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1,
      };
    });
    expect(seen).toEqual({ inWindow: true, own: [true, true, true], cut: false });
  };
  for (const [size, lang] of [[SIZES[0], 'en'], [PHONE, 'en'], [SIZES[0], 'es'], [PHONE, 'es'], [PHONE, 'zh']] as const) {
    for (const kind of ['live', 'drill'] as const) {
      test(`own ${kind} ended, one from above still on, ${size.width}x${size.height} ${lang}: the view says so, readably and once`, async ({ page, context, baseURL }) => {
        if (lang !== 'en') await context.addCookies([{ name: 'venueos_locale', value: lang, url: baseURL! }]);
        await page.setViewportSize(size);
        await endOwnUnderOneFromAbove(page, kind === 'drill');
        const view = page.getByTestId('emergency-overlay');
        const note = view.getByTestId('emergency-own-ended');
        await expect(note).toContainText(STILL_ON[lang].ended);
        await expect(note).toContainText(STILL_ON[lang].theirs);
        await readable(page, note);
        await look(page, `own-ended-${kind}-${size.width}-${lang}`);
        // Said once, by a status region, and by no toast under the view.
        await expect(page.getByRole('status').filter({ hasText: STILL_ON[lang].ended })).toHaveCount(1);
        await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
        await note.getByRole('button').click();
        await expect(note).toHaveCount(0);
        await expect(view).toBeVisible();
        expect((await focusAt(page)).inside).toBe(true);
      });
    }
  }

  test('a read of what is on above that failed never takes the view down; one that succeeds does', async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize(SIZES[0]);
    const world = await open(page, [FROM_ABOVE]);
    const answered = () => page.waitForResponse((r) => r.request().method() === 'GET' && r.url().endsWith('/api/v1/tenants'), { timeout: 45_000 });
    world.aboveUnknown = true;
    world.alerts = [];
    await answered();
    await page.waitForTimeout(1_000);
    await expect(page.getByTestId('emergency-overlay')).toBeVisible();
    world.aboveUnknown = false;
    await expect(page.getByTestId('emergency-overlay')).toHaveCount(0, { timeout: 45_000 });
  });

  test('the message that the own alert ended goes away by itself after about 20 seconds', async ({ page }) => {
    await page.setViewportSize(SIZES[0]);
    await endOwnUnderOneFromAbove(page, false);
    const note = page.getByTestId('emergency-own-ended');
    await expect(note).toBeVisible();
    await page.waitForTimeout(16_000);
    await expect(note).toBeVisible();
    await expect(note).toHaveCount(0, { timeout: 8_000 });
    await expect(page.getByTestId('emergency-overlay')).toBeVisible();
  });

  test('Tab and Shift+Tab stay in the alert view, and End still scrolls it', async ({ page }) => {
    await page.setViewportSize(SIZES[0]);
    await open(page, [
      LIVE,
      ...Array.from({ length: 7 }, (_, i) => tenantAlert({
        alertId: `ovr_s${i}`, scopeType: 'device', scopeId: `s${i}`, targetName: `Screen ${i + 1}`, screenCount: 1, confirmedCount: 1,
      })),
    ]);
    const forward = await tabRound(page, 24);
    // Not a trap on one control: the CLEAR field and "Send another alert" are both reached.
    expect(forward).toContain('all-clear-input');
    expect(forward).toContain('emergency-overlay-send-another');
    expect(await tabRound(page, 14, 'Shift+Tab')).toContain('all-clear-input');
    const overlay = page.getByTestId('emergency-overlay');
    await overlay.evaluate((el) => { el.scrollTop = 0; });
    await page.locator('#all-clear-input').focus();
    await page.keyboard.press('Shift+Tab');
    await overlay.evaluate((el) => { el.scrollTop = 0; });
    await page.keyboard.press('End');
    await expect.poll(() => overlay.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  });

  test('focus left on the page behind comes back into the alert view with one Tab', async ({ page }) => {
    await page.setViewportSize(SIZES[0]);
    await open(page, [LIVE]);
    await page.locator('aside nav a').first().focus();
    await tabRound(page, 3);
    await page.locator('aside nav a').first().focus();
    await tabRound(page, 1, 'Shift+Tab');
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    await tabRound(page, 3);
  });

  test('only an alert from above: the keyboard starts and stays in the view', async ({ page }) => {
    await page.setViewportSize(SIZES[0]);
    await open(page, [FROM_ABOVE]);
    expect((await focusAt(page)).inside).toBe(true);
    const stops = await tabRound(page, 6);
    expect(stops).toContain('emergency-overlay-send-another');
    expect(stops).toContain('emergency-switch-to-raiser');
  });

  test('what is opened from the view keeps the keyboard, and gives it back', async ({ page }) => {
    await page.setViewportSize(SIZES[0]);
    await open(page, [LIVE]);
    await page.getByTestId('emergency-overlay-send-another').click();
    const dialog = '[data-testid="emergency-trigger-dialog"]';
    await expect(page.locator(dialog)).toBeVisible();
    await page.waitForTimeout(300);
    const inDialog = await tabRound(page, 20, 'Tab', dialog);
    expect(new Set(inDialog).size, 'one stop per press, none skipped').toBeGreaterThan(8);
    await page.locator(`${dialog} button`, { hasText: 'Choose screens' }).click();
    const picker = '[data-testid="emergency-target-picker"]';
    await expect(page.locator(picker)).toBeVisible();
    await tabRound(page, 12, 'Tab', picker);
    await tabRound(page, 12, 'Shift+Tab', picker);
    await page.keyboard.press('Escape');
    await expect(page.locator(picker)).toHaveCount(0);
    await expect(page.locator(dialog)).toBeVisible();
    await expect(page.getByTestId('emergency-choose-screens')).toBeFocused();
    await tabRound(page, 2, 'Tab', dialog);
    await page.keyboard.press('Escape');
    await expect(page.locator(dialog)).toHaveCount(0);
    await tabRound(page, 6);
    await page.locator('#all-clear-input').fill('CLEAR');
    await expect(page.getByTestId('emergency-overlay-terminate')).toBeEnabled();
  });

  for (const field of ['the confirm word', 'the screen search'] as const) {
    test(`typing in ${field} when an alert starts: the focus and the text stay, and the view takes the keyboard after`, async ({ page }) => {
      await page.setViewportSize(SIZES[0]);
      const world = await setUp(page);
      await page.goto(`/${SCHOOL.slug}/playlists`, { waitUntil: 'domcontentloaded' });
      await page.getByTestId('sidebar-emergency-trigger').click({ timeout: 30_000 });
      const dialog = page.getByTestId('emergency-trigger-dialog');
      const picker = page.getByTestId('emergency-target-picker');
      await expect(dialog).toBeVisible();
      await page.waitForTimeout(300);
      if (field === 'the confirm word') await page.getByTestId('emergency-type-hold').click();
      else await page.getByTestId('emergency-choose-screens').click();
      const input = (field === 'the confirm word' ? dialog : picker).locator('input').first();
      await input.click();
      await page.keyboard.type('HO');
      world.alerts = [LIVE];
      // The dashboard's own 30 s poll brings the alert.
      await expect(page.getByTestId('emergency-overlay')).toBeAttached({ timeout: 40_000 });
      await page.waitForTimeout(500);
      await expect(input).toBeFocused();
      await page.keyboard.type('LD');
      await expect(input).toHaveValue('HOLD');
      await expect(page.locator('#all-clear-input')).toHaveValue('');
      await tabRound(page, 8, 'Tab', `[data-testid="${field === 'the confirm word' ? 'emergency-trigger-dialog' : 'emergency-target-picker'}"]`);
      if (field === 'the screen search') {
        await page.keyboard.press('Escape');
        await expect(picker).toHaveCount(0);
        // The Emergency dialog is still open: the view keeps waiting.
        await page.waitForTimeout(400);
        await expect(page.locator('#all-clear-input')).not.toBeFocused();
      }
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(page.locator('#all-clear-input')).toBeFocused();
    });
  }

  test('1325x758, more alerts than fit: it scrolls by wheel and by keyboard to the control', async ({ page }) => {
    await page.setViewportSize(SIZES[0]);
    await open(page, [
      LIVE,
      ...Array.from({ length: 7 }, (_, i) => tenantAlert({
        alertId: `ovr_s${i}`, scopeType: 'device', scopeId: `s${i}`, targetName: `Screen ${i + 1}`, screenCount: 1, confirmedCount: 1,
      })),
    ]);
    const overlay = page.getByTestId('emergency-overlay');
    const top = () => overlay.evaluate((el) => el.scrollTop);
    const toTop = async () => {
      await overlay.evaluate((el) => { el.scrollTop = 0; });
      await expect.poll(top).toBe(0);
    };
    await toTop();
    expect((await box(page.locator('#emergency-overlay-title'))).top, 'the top is not cut off').toBeGreaterThanOrEqual(8);
    await page.mouse.move(SIZES[0].width / 2, 300);
    await page.mouse.wheel(0, 3000);
    const end = page.getByTestId('emergency-overlay-send-another');
    await expect(end).toBeInViewport({ ratio: 1 });
    await look(page, 'view-1325x758-many');
    await toTop();
    await overlay.evaluate((el) => (el as HTMLElement).focus());
    await page.keyboard.press('PageDown');
    await expect.poll(top).toBeGreaterThan(100);
    // From the CLEAR field, where the keyboard starts, Tab brings each control into view.
    await toTop();
    const field = page.locator('#all-clear-input');
    expect(await lineShown(field, overlay), 'the field starts below the window').toBe(false);
    await field.focus();
    await expect.poll(() => lineShown(field, overlay), 'the line to type in is on screen').toBe(true);
  });
});

test.describe('/panic', () => {
  const open = async (page: Page, opts: Parameters<typeof setUp>[1] = {}) => {
    const world = await setUp(page, opts);
    await page.goto('/panic', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('panic-identity')).toHaveText(PERSON.email, { timeout: 30_000 });
    await expect(page.getByTestId('emergency-target-label')).toHaveText('All screens (24)');
    await page.waitForTimeout(400);
    return world;
  };
  const triggers = (page: Page) =>
    page.locator('button[data-mode]').evaluateAll((els) =>
      els.map((el) => { const r = el.getBoundingClientRect(); return { w: r.width, h: r.height, bottom: r.bottom }; }));

  // The smallest side of a trigger button on the page as it was before the
  // line, keep-ready card shown and no alert on: it must not get smaller.
  const PHONES = [
    { width: 390, height: 844, least: 143 },
    { width: 390, height: 664, least: 111 },
    { width: 1325, height: 758, least: 156 },
  ];
  for (const phone of PHONES) {
    test(`${phone.width}x${phone.height}: says where an alert goes before a button is pressed, and the buttons keep their size`, async ({ page }) => {
      await page.setViewportSize({ width: phone.width, height: phone.height });
      await open(page);
      await look(page, `panic-${phone.width}x${phone.height}-rest`);
      const six = await triggers(page);
      expect(six).toHaveLength(6);
      for (const b of six) {
        expect.soft(Math.min(b.w, b.h)).toBeGreaterThanOrEqual(phone.least);
        expect.soft(b.bottom).toBeLessThanOrEqual(phone.height);
      }
      await expect(page.getByTestId('panic-reach')).toHaveText(`Goes to ${SCHOOL.name}: all 24 screens`);
      await expect(page.getByTestId('panic-reach')).toBeInViewport({ ratio: 1 });
    });
  }

  test('a drill is drawn as a drill, a live alert as live, and both together as live', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const world = await open(page, { alerts: [DRILL] });
    const banner = page.getByTestId('panic-active-alerts');
    await expect(banner).toHaveAttribute('data-drill', 'true');
    await look(page, 'panic-drill-banner');
    const drillColour = await banner.evaluate((el) => getComputedStyle(el).backgroundColor);
    await banner.click();
    await expect(page.getByTestId('panic-alerts-sheet')).toBeVisible();
    await look(page, 'panic-drill-sheet');
    await page.keyboard.press('Escape');
    world.alerts = [DRILL, tenantAlert({ alertId: 'ovr_2', scopeType: 'group', scopeId: 'g-gym', targetName: 'Gym', screenCount: 6 })];
    await expect(banner).toHaveAttribute('data-drill', 'false', { timeout: 10_000 });
    expect(await banner.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe(drillColour);
    await look(page, 'panic-live-and-drill-banner');
  });

  for (const [lang, words] of [['es', 'Panel de activación de emergencias listo'], ['zh', '紧急触发面板已就绪']]) {
    test(`${lang}: the line only a screen reader reads is in that language`, async ({ page, context, baseURL }) => {
      await context.addCookies([{ name: 'venueos_locale', value: lang, url: baseURL! }]);
      await setUp(page);
      await page.goto('/panic', { waitUntil: 'domcontentloaded' });
      await expect(page.getByTestId('panic-identity')).toHaveText(PERSON.email, { timeout: 30_000 });
      await expect(page.locator('[role="status"][aria-live="assertive"]').first()).toContainText(words);
    });
  }

  test('from the district, a school’s alert carries the school’s name', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, {
      person: { role: 'DISTRICT_ADMIN', tenantId: DISTRICT.id, tenantSlug: DISTRICT.slug, tenantName: DISTRICT.name },
      alerts: [tenantAlert({ isDrill: true, screenCount: 1 })],
    });
    await expect(page.getByTestId('panic-active-alerts')).toContainText(SCHOOL.name);
    await page.getByTestId('panic-active-alerts').click();
    await expect(page.locator('[data-testid^="panic-alert-tenant"]')).toContainText(SCHOOL.name);
    await look(page, 'panic-district-sheet');
  });

  for (const size of [{ width: 390, height: 844 }, SIZES[0]]) {
    test(`${size.width}x${size.height}: the list closes once the last alert ended, and the panel works at once`, async ({ page }) => {
      await page.setViewportSize(size);
      const world = await open(page, { alerts: [LIVE] });
      await page.getByTestId('panic-active-alerts').click();
      const end = await box(page.getByTestId('panic-hold-to-end'));
      await page.mouse.move((end.left + end.right) / 2, (end.top + end.bottom) / 2);
      await page.mouse.down();
      await expect.poll(() => world.clears, { timeout: 10_000 }).toEqual(['ovr_1']);
      // The finger is still down when the list goes, over whatever is behind it.
      await expect(page.getByTestId('panic-alerts-sheet')).toHaveCount(0, { timeout: 3_000 });
      await page.mouse.up();
      await look(page, `panic-${size.width}x${size.height}-ended`);
      await expect(page.getByTestId('panic-ended')).toHaveText('All-clear sent: Lockdown — all 24 screens');
      await expect(page.getByTestId('panic-confirm')).toHaveCount(0);
      await page.getByTestId('emergency-mode-drill').click();
      await expect(page.getByTestId('emergency-mode-switch')).toHaveAttribute('data-mode', 'drill');
    });
  }
});

test.describe('"Practice with a drill" opens one page in DRILL, for the person who pressed it', () => {
  const mode = (page: Page) => page.getByTestId('emergency-mode-switch');
  const settings = async (page: Page) => {
    await setUp(page, {
      tenant: { emergencyEnabled: true, emergencyEnabledEffective: true },
      // What Settings → Emergency reads besides (its own spec looks at that page).
      bodies: {
        '/emergency/readiness': {
          verdict: 'READY', score: 100, computedAt: new Date().toISOString(),
          items: [{ key: 'delivery', status: 'ok', label: 'Delivery chain', detail: 'All responded.', fixHint: '' }],
        },
        '/tenants/me/location-based-emergency': { enabled: false },
        ...Object.fromEntries(['lockdown', 'weather', 'evacuate', 'hold', 'secure', 'medical'].map((k) => [`/panic-content/${k}`, { items: [] }])),
      },
    });
    await page.goto(`/${SCHOOL.slug}/settings/emergency`);
    const link = page.getByTestId('emergency-practice-link');
    await expect(link).toHaveAttribute('href', /practice=/);
    return link;
  };

  test('pressed: DRILL, with a plain address; the page opened again is LIVE', async ({ page }) => {
    await (await settings(page)).click();
    await expect(mode(page)).toHaveAttribute('data-mode', 'drill');
    await expect(page).toHaveURL(/\/panic\?schoolId=[^&]+$/);
    await page.reload();
    await expect(mode(page)).toHaveAttribute('data-mode', 'live');
    await expect(page.getByTestId('panic-practice-refused')).toHaveCount(0);
  });

  test('the address alone: LIVE, and it says so', async ({ page }) => {
    const href = (await (await settings(page)).getAttribute('href'))!;
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(href);
    await expect(page.getByTestId('panic-practice-refused')).toBeVisible();
    await expect(mode(page)).toHaveAttribute('data-mode', 'live');
    await look(page, 'practice-refused-375');
  });

  test('pressed, and the page never came: a later plain visit in that tab is LIVE', async ({ page }) => {
    const link = await settings(page);
    await link.evaluate((el) => el.addEventListener('click', (e) => e.preventDefault()));
    await link.click();
    await page.goto('/panic');
    await expect(mode(page)).toHaveAttribute('data-mode', 'live');
    await expect(page.getByTestId('panic-practice-refused')).toHaveCount(0);
  });
});
