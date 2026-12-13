/**
 * BUILDER — the save-conflict flows (owner-reported bugs, 2026-12-12).
 *
 *   A  Two editors, one template. A saves; B (stale) is refused, reloads the
 *      page, restores its local draft and presses Save. That Save used to
 *      replace A's work with nobody choosing Overwrite. Now it is refused
 *      again and the conflict bar asks; "Reload theirs" brings A's copy and
 *      B's draft stays recoverable (Undo, and the recovery bar).
 *   B  A slow "Reload theirs": edits made while the saved copy is loading
 *      are not replaced without asking, and the replacement is one Undo.
 *
 * Real builder route, API mocked by ONE fake server shared by every browser
 * context, which enforces the API's revision rule: a write whose
 * `expectedUpdatedAt` is older than the row is refused with 409
 * TEMPLATE_STALE. The "content" each editor changes is a widget's position
 * (a clock: nothing to type into, so a click selects it and the arrow keys
 * move it), the same harness as builder-recovery-safety.spec.ts.
 * Unit coverage: src/components/template-builder/__tests__/editor-conflict-flows.test.tsx.
 */
import { test, expect, type Browser, type BrowserContext, type Page, type Route } from '@playwright/test';
import { E2E_ORIGIN } from './helpers/e2e-origin';

const SCHOOL_ID = 'e2e-school';
const TEMPLATE_ID = 'e2e-conflict-template';
const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': E2E_ORIGIN,
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with',
};
const FAKE_USER = { id: 'u1', email: 'e2e@example.com', role: 'SCHOOL_ADMIN', tenantId: SCHOOL_ID, canTriggerPanic: false };
const DRAFT_PREFIX = `educms_builder_draft_${TEMPLATE_ID}`;

type Server = {
  xs: [number, number];      // each clock's saved x
  updatedAt: string;
  rev: number;
  refused: number;           // writes refused as stale
  zonePuts: number;          // zone writes that landed
  holdGet: Promise<void> | null;
};
const newServer = (): Server => ({
  xs: [10, 60], updatedAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(), rev: 0, refused: 0, zonePuts: 0, holdGet: null,
});

function template(server: Server) {
  const clock = (i: 0 | 1) => ({
    id: `zone-c${i + 1}`, templateId: TEMPLATE_ID, name: `Clock ${i + 1}`, widgetType: 'CLOCK',
    x: server.xs[i], y: i === 0 ? 10 : 60, width: 20, height: 20, zIndex: 1, sortOrder: i,
    defaultConfig: {}, sceneId: null, touchAction: null, locked: false,
  });
  return {
    id: TEMPLATE_ID, name: 'E2E conflict board', tenantId: SCHOOL_ID, isSystem: false, isTouchEnabled: false,
    screenWidth: 1920, screenHeight: 1080, bgColor: '#ffffff', updatedAt: server.updatedAt,
    zones: [clock(0), clock(1)], scenes: [],
  };
}

async function mockApi(context: BrowserContext, server: Server) {
  const cors = (route: Route, respond: () => unknown) =>
    route.request().method() === 'OPTIONS'
      ? route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' })
      : respond();
  const okJson = (route: Route, body: unknown, status = 200) =>
    cors(route, () => route.fulfill({ status, contentType: 'application/json', headers: CORS_HEADERS, body: JSON.stringify(body) }));
  const empty = (route: Route) => cors(route, () => route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' }));
  const stamp = () => { server.rev += 1; server.updatedAt = new Date(Date.now() + server.rev).toISOString(); };
  /** The API's assertNotStale: refuse a write based on an older revision. */
  const stale = (body: { expectedUpdatedAt?: string }) =>
    !!body.expectedUpdatedAt && Date.parse(server.updatedAt) > Date.parse(body.expectedUpdatedAt);
  const refuse = (route: Route) => {
    server.refused += 1;
    return okJson(route, { code: 'TEMPLATE_STALE', message: 'This template was changed since you opened it.', serverUpdatedAt: server.updatedAt }, 409);
  };

  await context.route(/http:\/\/api\.invalid\/.*/, empty);
  await context.route('**/api/v1/**', empty);
  await context.route('**/auth/me', (route) => okJson(route, FAKE_USER));
  await context.route('**/tenants', (route) => okJson(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID, vertical: 'K12' }]));
  await context.route('**/tenants/accessible', (route) => okJson(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID }]));
  await context.route('**/templates', (route) => okJson(route, [template(server)]));
  await context.route(`**/templates/${TEMPLATE_ID}`, async (route) => {
    if (route.request().method() === 'PUT') {
      if (stale(JSON.parse(route.request().postData() || '{}'))) return refuse(route);
      stamp();
      return okJson(route, template(server));
    }
    if (route.request().method() === 'GET' && server.holdGet) await server.holdGet;
    return okJson(route, template(server));
  });
  await context.route(`**/templates/${TEMPLATE_ID}/**`, (route) => okJson(route, []));
  await context.route(`**/templates/${TEMPLATE_ID}/scenes`, (route) => okJson(route, []));
  // A Save is one request (PUT …/document: settings + the whole layout, one
  // revision, refused as a whole when stale); an editor tab from before that
  // route still sends the layout to …/zones. Same rule on both.
  const layoutWrite = (route: Route) => {
    if (route.request().method() !== 'PUT') return okJson(route, []);
    const body = JSON.parse(route.request().postData() || '{}') as { expectedUpdatedAt?: string; zones: Array<{ x: number }> };
    if (stale(body)) return refuse(route);
    server.xs = [body.zones[0].x, body.zones[1].x];
    server.zonePuts += 1;
    stamp();
    return okJson(route, template(server));
  };
  await context.route(`**/templates/${TEMPLATE_ID}/zones`, layoutWrite);
  await context.route(`**/templates/${TEMPLATE_ID}/document`, layoutWrite);
  await context.route('**/branding/me', (route) => okJson(route, {}));
  await context.route('**/screens', (route) => okJson(route, []));
  await context.route('**/playlists', (route) => okJson(route, []));
  await context.route('**/assets**', (route) => okJson(route, []));
  await context.addInitScript(() => {
    try { localStorage.setItem('edu_cms_eula_accepted_v1.0', '1'); } catch { /* ignore */ }
  });
}

async function waitForBuilder(page: Page) {
  await page.getByRole('tab', { name: /^widgets$/i }).waitFor({ state: 'visible', timeout: 90_000 });
  await expect(page.locator('[data-zone-id]')).toHaveCount(2);
}
async function openBuilder(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/${SCHOOL_ID}/templates/builder/${TEMPLATE_ID}`, { waitUntil: 'domcontentloaded' });
  await waitForBuilder(page);
}
async function newEditor(browser: Browser, server: Server) {
  const context = await browser.newContext();
  await mockApi(context, server);
  const page = await context.newPage();
  await openBuilder(page);
  return { context, page };
}

const clock = (page: Page, n: 1 | 2) => page.locator(`[data-zone-id="zone-c${n}"]`);
/** A clock's left edge as a percent of the canvas, to the nearest whole. */
async function clockX(page: Page, n: 1 | 2): Promise<number> {
  return clock(page, n).evaluate((el) => {
    const frame = (el as HTMLElement).offsetParent as HTMLElement;
    const a = el.getBoundingClientRect();
    const b = frame.getBoundingClientRect();
    return Math.round(((a.left - b.left) / b.width) * 100);
  });
}
/** An unsaved edit: nudge one clock right. Returns where it ended. */
async function nudge(page: Page, n: 1 | 2, times: number): Promise<number> {
  const before = await clockX(page, n);
  await clock(page, n).click();
  await expect(clock(page, n)).toHaveAttribute('aria-pressed', 'true');
  for (let i = 0; i < times; i++) await page.keyboard.press('ArrowRight');
  await expect.poll(() => clockX(page, n)).toBeGreaterThan(before);
  return clockX(page, n);
}
/** Each stored draft's clock positions. */
const drafts = (page: Page) => page.evaluate((prefix) => {
  const out: number[][] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i) || '';
    if (!key.startsWith(prefix)) continue;
    try { out.push(JSON.parse(localStorage.getItem(key) || '{}').zones.map((z: { x: number }) => Math.round(z.x))); } catch { /* skip */ }
  }
  return out;
}, DRAFT_PREFIX);
const conflictBar = (page: Page) => page.getByTestId('save-conflict-bar');

test.describe('builder — save conflicts', () => {
  test.setTimeout(180_000); // two editors, each a cold builder route on a dev server
  test('a draft restored after a conflict: the next ordinary Save asks, and nothing of the other editor\'s is replaced', async ({ browser }) => {
    const server = newServer();
    const a = await newEditor(browser, server);
    const b = await newEditor(browser, server);

    // A moves clock 1 and saves.
    await a.page.bringToFront();
    const aX = await nudge(a.page, 1, 6);
    await a.page.keyboard.press('Control+s');
    await expect.poll(() => server.zonePuts).toBe(1);
    expect(server.xs[0]).toBe(aX);

    // B, stale, moves clock 2 and is refused.
    await b.page.bringToFront(); // each editor has its own window; a backgrounded page's timers are throttled
    const bX = await nudge(b.page, 2, 4);
    await b.page.keyboard.press('Control+s');
    await expect(conflictBar(b.page)).toBeVisible();
    expect(server.refused).toBe(1);
    await expect.poll(() => drafts(b.page), { timeout: 20_000 }).toContainEqual([10, bX]); // the 3 s local autosave

    // B reloads the page: A's copy loads, B's draft is offered and says the Save will ask.
    await b.page.reload({ waitUntil: 'domcontentloaded' });
    await waitForBuilder(b.page);
    await expect.poll(() => clockX(b.page, 1)).toBe(aX);
    const offer = b.page.getByTestId('draft-offer');
    await expect(offer).toHaveAttribute('data-draft-standing', 'diverged');
    await expect(offer).toContainText(/save will ask/i);
    await offer.getByRole('button', { name: /^restore$/i }).click();
    await expect.poll(() => clockX(b.page, 2)).toBe(bX);
    await expect.poll(() => clockX(b.page, 1)).toBe(10);

    // An ordinary Save: refused, A's work untouched, the choices shown.
    await b.page.keyboard.press('Control+s');
    await expect(conflictBar(b.page)).toBeVisible();
    expect(server.refused).toBe(2);
    expect(server.zonePuts).toBe(1);
    expect(server.xs).toEqual([aX, 60]);

    // "Reload theirs": A's copy on screen; B's draft kept and offered, and Undo returns it.
    await conflictBar(b.page).getByRole('button', { name: /reload theirs/i }).click();
    await expect(conflictBar(b.page)).toHaveCount(0);
    await expect.poll(() => clockX(b.page, 1)).toBe(aX);
    await expect.poll(() => clockX(b.page, 2)).toBe(60);
    await expect(b.page.getByTestId('draft-offer').first()).toHaveAttribute('data-draft-kind', 'replaced');
    expect(await drafts(b.page)).toContainEqual([10, bX]);
    await clock(b.page, 1).click();
    await b.page.keyboard.press('Control+z');
    await expect.poll(() => clockX(b.page, 2)).toBe(bX);
    expect(server.xs).toEqual([aX, 60]);

    await a.context.close();
    await b.context.close();
  });

  test('a slow "Reload theirs": edits made while it loads are kept unless the operator replaces them, and it is one Undo', async ({ browser }) => {
    const server = newServer();
    const { context, page } = await newEditor(browser, server);
    const mine = await nudge(page, 2, 4);
    // Somebody else's save lands (clock 1 moved), then this Save is refused.
    server.xs = [30, 60];
    server.updatedAt = new Date().toISOString();
    await page.keyboard.press('Control+s');
    await expect(conflictBar(page)).toBeVisible();

    let release!: () => void;
    server.holdGet = new Promise<void>((res) => { release = res; });
    await conflictBar(page).getByRole('button', { name: /reload theirs/i }).click();
    await expect(conflictBar(page)).toContainText(/loading the saved copy/i);
    await expect(conflictBar(page).getByRole('button', { name: /reload theirs/i })).toBeDisabled();
    await expect(conflictBar(page).getByRole('button', { name: /^overwrite$/i })).toBeDisabled();
    // Editing while the saved copy loads, and the local draft catches it.
    const newer = await nudge(page, 1, 3);
    await expect.poll(() => drafts(page), { timeout: 20_000 }).toContainEqual([newer, mine]);

    server.holdGet = null;
    release();
    await expect(page.getByText(/replace your latest changes/i)).toBeVisible();
    await page.getByRole('button', { name: /keep editing/i }).click();
    expect(await clockX(page, 1)).toBe(newer);
    expect(await clockX(page, 2)).toBe(mine);
    await expect(conflictBar(page)).toBeVisible();
    expect(await drafts(page)).toContainEqual([newer, mine]);

    // Asked again with nothing typed meanwhile: no question, one Undo step.
    await conflictBar(page).getByRole('button', { name: /reload theirs/i }).click();
    await expect(conflictBar(page)).toHaveCount(0);
    await expect.poll(() => clockX(page, 1)).toBe(30);
    await expect.poll(() => clockX(page, 2)).toBe(60);
    expect(await drafts(page)).toContainEqual([newer, mine]);
    await clock(page, 1).click();
    await page.keyboard.press('Control+z');
    await expect.poll(() => clockX(page, 1)).toBe(newer);
    await expect.poll(() => clockX(page, 2)).toBe(mine);

    await context.close();
  });
});
