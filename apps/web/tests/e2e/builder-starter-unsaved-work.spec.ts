/**
 * BUILDER — edits to a starter are unsaved work until their copy exists.
 *
 * A starter (system template) cannot be saved in place: Ctrl+S and "Save to my
 * templates" make the operator's own copy carrying the edits. When that copy
 * fails, the edit must stay protected exactly like unsaved work on any other
 * template: a refresh asks first ("Leave site?"), Back asks, the edit is kept
 * on this device and offered back when the starter is opened again, and
 * "Try again" makes exactly one copy holding the edit — the starter itself is
 * never written.
 *
 * The copy request is answered by the test (HTTP 503 the first time), never
 * waited out. Real builder route, API mocked (the harness of
 * builder-copy-in-flight-edits.spec.ts). Unit coverage:
 * src/components/template-builder/__tests__/starter-unsaved-work.test.tsx.
 *
 *   E2E_BASE=http://localhost:3100 pnpm exec playwright test -c playwright.sandbox.config.ts \
 *     tests/e2e/builder-starter-unsaved-work.spec.ts --project=chromium --project=webkit
 */
import { test, expect, type BrowserContext, type Page, type Route } from '@playwright/test';
import { E2E_ORIGIN } from './helpers/e2e-origin';

const SCHOOL_ID = 'e2e-school';
const STARTER_ID = 'e2e-starter-lobby';
const COPY_ID = 'e2e-starter-copy';
const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': E2E_ORIGIN,
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with',
};
const FAKE_USER = { id: 'u1', email: 'e2e@example.com', role: 'SCHOOL_ADMIN', tenantId: SCHOOL_ID, canTriggerPanic: false };
const BASE_REV = Date.parse('2026-12-01T08:00:00.000Z');

type ZoneRow = { name: string; widgetType: string; x: number; y: number; width: number; height: number; [k: string]: unknown };
type Server = {
  /** POST /templates answers 503 this many more times. */
  failCreates: number;
  /** Templates the server holds, by the idempotency key that made them. */
  copies: Map<string, { name: string; zones: ZoneRow[]; rev: number; madeAt: number }>;
  /** Every non-GET request, in order. */
  log: string[];
};
const newServer = (): Server => ({ failCreates: 0, copies: new Map(), log: [] });

const starter = () => ({
  id: STARTER_ID, name: 'Lobby welcome', description: '', tenantId: null, isSystem: true, isTouchEnabled: false,
  screenWidth: 1920, screenHeight: 1080, bgColor: '#ffffff', updatedAt: new Date(BASE_REV).toISOString(),
  zones: [
    { id: 'starter-heading', templateId: STARTER_ID, name: 'Heading', widgetType: 'TEXT', x: 12, y: 30, width: 40, height: 20, zIndex: 1, sortOrder: 0, defaultConfig: { text: 'Welcome' }, sceneId: null, touchAction: null, locked: false },
  ],
  scenes: [],
});
const copyRow = (server: Server) => {
  const copy = [...server.copies.values()][0];
  return {
    id: COPY_ID, name: copy?.name ?? '', description: null, tenantId: SCHOOL_ID, isSystem: false, isTouchEnabled: false,
    screenWidth: 1920, screenHeight: 1080, bgColor: '#ffffff', updatedAt: new Date(copy?.rev ?? BASE_REV).toISOString(),
    createdAt: new Date(copy?.madeAt ?? BASE_REV).toISOString(),
    zones: (copy?.zones ?? []).map((z, i) => ({ ...z, id: `copy-zone-${i + 1}`, templateId: COPY_ID })),
    scenes: [],
  };
};

async function mockApi(context: BrowserContext, server: Server) {
  const cors = (route: Route, respond: () => unknown) =>
    route.request().method() === 'OPTIONS'
      ? route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' })
      : respond();
  const okJson = (route: Route, body: unknown, status = 200) =>
    cors(route, () => route.fulfill({ status, contentType: 'application/json', headers: CORS_HEADERS, body: JSON.stringify(body) }));
  const empty = (route: Route) => cors(route, () => route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' }));
  const logged = (route: Route) => {
    const m = route.request().method();
    if (m !== 'GET' && m !== 'OPTIONS') server.log.push(`${m} ${new URL(route.request().url()).pathname.replace(/^\/api\/v1/, '')}`);
  };
  const copyWrite = (route: Route, kind: 'settings' | 'zones' | 'document') => {
    logged(route);
    if (route.request().method() !== 'PUT') return okJson(route, copyRow(server));
    const copy = [...server.copies.values()][0];
    if (!copy) return okJson(route, { error: true, code: 'TEMPLATE_NOT_FOUND' }, 404);
    const body = JSON.parse(route.request().postData() || '{}') as Record<string, any>;
    if (kind !== 'settings' && Array.isArray(body.zones)) copy.zones = body.zones;
    copy.rev += 1000;
    return okJson(route, copyRow(server));
  };

  await context.route(/http:\/\/api\.invalid\/.*/, (route) => { logged(route); return empty(route); });
  await context.route('**/api/v1/**', (route) => { logged(route); return empty(route); });
  await context.route('**/auth/me', (route) => okJson(route, FAKE_USER));
  await context.route('**/tenants', (route) => okJson(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID, vertical: 'K12' }]));
  await context.route('**/tenants/accessible', (route) => okJson(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID }]));
  await context.route('**/templates', (route) => {
    logged(route);
    if (route.request().method() !== 'POST') return okJson(route, [starter()]);
    if (server.failCreates > 0) {
      server.failCreates -= 1;
      return okJson(route, { error: true, message: 'Service unavailable' }, 503);
    }
    const body = JSON.parse(route.request().postData() || '{}') as Record<string, any>;
    const key = String(body.idempotencyKey ?? route.request().headers()['idempotency-key'] ?? `no-key-${server.copies.size}`);
    if (!server.copies.has(key)) server.copies.set(key, { name: body.name, zones: body.zones ?? [], rev: BASE_REV + 5000, madeAt: BASE_REV + 5000 });
    return okJson(route, copyRow(server), 201);
  });
  await context.route(`**/templates/${STARTER_ID}`, (route) => { logged(route); return okJson(route, starter()); });
  await context.route(`**/templates/${STARTER_ID}/**`, (route) => { logged(route); return okJson(route, []); });
  await context.route(`**/templates/${COPY_ID}`, (route) => copyWrite(route, 'settings'));
  await context.route(`**/templates/${COPY_ID}/**`, (route) => { logged(route); return okJson(route, []); });
  await context.route(`**/templates/${COPY_ID}/zones`, (route) => copyWrite(route, 'zones'));
  await context.route(`**/templates/${COPY_ID}/document`, (route) => copyWrite(route, 'document'));
  await context.route('**/branding/me', (route) => okJson(route, {}));
  await context.route('**/screens', (route) => okJson(route, []));
  await context.route('**/playlists', (route) => okJson(route, []));
  await context.route('**/assets**', (route) => okJson(route, []));
  await context.addInitScript(() => {
    try { localStorage.setItem('edu_cms_eula_accepted_v1.0', '1'); } catch { /* ignore */ }
  });
}

async function openStarter(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/${SCHOOL_ID}/templates/builder/${STARTER_ID}`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('tab', { name: /^widgets$/i }).waitFor({ state: 'visible', timeout: 90_000 });
  await expect(page.locator('[data-template-canvas] [data-zone-id]')).toHaveCount(1);
}

const heading = (page: Page) => page.locator('[data-template-canvas] [data-zone-id]').first();
/** The heading's left edge as a percent of the canvas, to the nearest whole. */
const headingX = (page: Page) => heading(page).evaluate((el) => {
  const frame = (el as HTMLElement).offsetParent as HTMLElement;
  return Math.round(((el.getBoundingClientRect().left - frame.getBoundingClientRect().left) / frame.getBoundingClientRect().width) * 100);
});

/** Move the heading right, 12 % → 13 %, then Ctrl+S while the copy request answers 503. */
async function editThenFailCopy(page: Page, server: Server) {
  // The only object opens selected, its resize handles on its corners: select
  // it from the keyboard (focus, Enter) and move it with an arrow key.
  await heading(page).focus();
  if ((await heading(page).getAttribute('aria-pressed')) !== 'true') await page.keyboard.press('Enter');
  await expect(heading(page)).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => headingX(page)).toBe(12);
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => headingX(page)).toBe(13);
  server.failCreates = 1;
  await page.keyboard.press('Control+s');
  await expect.poll(() => server.log.filter((l) => l === 'POST /templates').length).toBe(1);
  await expect(page.getByRole('button', { name: /try again/i })).toBeVisible();
}

const starterWrites = (server: Server) => server.log.filter((l) => l.includes(`/templates/${STARTER_ID}`));

test.describe('builder — a changed starter stays protected until its copy exists', () => {
  test.setTimeout(180_000);

  test('a failed copy, then refresh: the browser asks first, and the reopened starter offers 13 % back', async ({ context, page }) => {
    const server = newServer();
    await mockApi(context, server);
    await openStarter(page);
    await editThenFailCopy(page, server);

    const dialogs: string[] = [];
    page.on('dialog', (d) => { dialogs.push(d.type()); void d.accept(); });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByRole('tab', { name: /^widgets$/i }).waitFor({ state: 'visible', timeout: 90_000 });
    expect(dialogs).toEqual(['beforeunload']);

    // The starter as saved (12 %), with the unsaved work offered back.
    await expect.poll(() => headingX(page)).toBe(12);
    const offer = page.getByTestId('draft-offer');
    await expect(offer).toBeVisible();
    await offer.getByRole('button', { name: /^restore$/i }).click();
    await expect.poll(() => headingX(page)).toBe(13);
    expect(starterWrites(server)).toEqual([]);
  });

  for (const back of [{ name: 'the arrow', locate: (p: Page) => p.getByRole('button', { name: 'Back to template gallery' }) },
    { name: 'Close', locate: (p: Page) => p.getByTitle('Close template') }]) {
    test(`a failed copy, then Back (${back.name}): the editor asks before leaving, and "Keep editing" stays`, async ({ context, page }) => {
      const server = newServer();
      await mockApi(context, server);
      await openStarter(page);
      await editThenFailCopy(page, server);
      await back.locate(page).click();
      const ask = page.getByRole('alertdialog').or(page.getByRole('dialog', { name: /unsaved/i }));
      await expect(ask).toBeVisible();
      await ask.getByRole('button', { name: /keep editing/i }).click();
      await expect(ask).toHaveCount(0);
      expect(page.url()).toContain(`/templates/builder/${STARTER_ID}`);
      await expect.poll(() => headingX(page)).toBe(13);
    });
  }

  test('"Try again" makes exactly ONE copy holding 13 %, and the starter receives no write', async ({ context, page }) => {
    const server = newServer();
    await mockApi(context, server);
    await openStarter(page);
    await editThenFailCopy(page, server);
    await page.getByRole('button', { name: /try again/i }).click();
    await page.waitForURL(`**/templates/builder/${COPY_ID}`, { timeout: 60_000 });
    expect(server.log.filter((l) => l === 'POST /templates')).toHaveLength(2); // the failed attempt and the retry
    expect(server.copies.size).toBe(1); // one template
    const copy = [...server.copies.values()][0];
    expect(copy.zones.find((z) => z.name === 'Heading')?.x).toBe(13);
    expect(starterWrites(server)).toEqual([]);
  });
});
