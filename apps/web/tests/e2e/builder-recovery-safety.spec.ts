/**
 * BUILDER — never lose work (owner-reported bugs, 2026-12-12).
 *
 *   - Restoring a version over unsaved edits asks first, keeps the edits on
 *     this device, and is one Undo.
 *   - Recovering a local draft over newer work says so, and is one Undo.
 *   - A save in one tab leaves the other tab's recovery draft alone, and each
 *     tab is told the template is open elsewhere (two pages, one context).
 *   - "Try again" after a failed "Save as copy" finishes the same copy and the
 *     failure is announced once.
 *
 * Real builder route, API mocked (same harness as builder-save-integrity.spec.ts).
 * Unit coverage: src/components/template-builder/__tests__/editor-recovery-safety.test.tsx,
 * draft-sessions.test.ts; API: apps/api/src/templates/template-copy-idempotency.spec.ts.
 */
import { test, expect, type BrowserContext, type Page, type Route } from '@playwright/test';
import { E2E_ORIGIN } from './helpers/e2e-origin';

const SCHOOL_ID = 'e2e-school';
const TEMPLATE_ID = 'e2e-recovery-template';
const COPY_ID = 'e2e-recovery-copy';
const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': E2E_ORIGIN,
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with',
};
const FAKE_USER = { id: 'u1', email: 'e2e@example.com', role: 'SCHOOL_ADMIN', tenantId: SCHOOL_ID, canTriggerPanic: false };
const DRAFT_PREFIX = `educms_builder_draft_${TEMPLATE_ID}`;

type ZoneRow = { id?: string; x: number; y: number; width: number; height: number; locked?: boolean };
/** One "server" for every page of a context: what is saved, and what was asked of it. */
type Server = {
  x: number;                 // the saved zone's x — the thing the tests watch move
  updatedAt: string;
  creates: Array<Record<string, unknown>>;
  zonePuts: Array<{ id: string; zones: ZoneRow[] }>;
  failZonePutsFor: Record<string, number>; // template id → how many zone PUTs still fail with 503
  restores: number;
  failRestore?: 'stale' | 'error';
};
const newServer = (): Server => ({
  x: 10, updatedAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
  creates: [], zonePuts: [], failZonePutsFor: {}, restores: 0,
});

function template(server: Server, id = TEMPLATE_ID, x = server.x) {
  return {
    id, name: 'E2E recovery board', tenantId: SCHOOL_ID, isSystem: false, isTouchEnabled: false,
    screenWidth: 1920, screenHeight: 1080, bgColor: '#ffffff', updatedAt: server.updatedAt,
    zones: [{
      // A clock: nothing to type into, so a click selects it and the arrow
      // keys / Ctrl+Z reach the editor's shortcuts.
      id: 'zone-clock', templateId: id, name: 'Clock', widgetType: 'CLOCK',
      x, y: 20, width: 20, height: 20, zIndex: 1, sortOrder: 0,
      defaultConfig: {}, sceneId: null, touchAction: null, locked: false,
    }],
    scenes: [],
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
  const stamp = () => (server.updatedAt = new Date().toISOString());

  await context.route(/http:\/\/api\.invalid\/.*/, empty);
  await context.route('**/api/v1/**', empty);
  await context.route('**/auth/me', (route) => okJson(route, FAKE_USER));
  await context.route('**/tenants', (route) => okJson(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID, vertical: 'K12' }]));
  await context.route('**/tenants/accessible', (route) => okJson(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID }]));
  await context.route('**/templates', async (route) => {
    if (route.request().method() === 'POST') {
      server.creates.push(JSON.parse(route.request().postData() || '{}'));
      return okJson(route, template(server, COPY_ID), 201);
    }
    return okJson(route, [template(server)]);
  });
  for (const id of [TEMPLATE_ID, COPY_ID]) {
    await context.route(`**/templates/${id}`, (route) => {
      if (route.request().method() === 'PUT') { stamp(); return okJson(route, template(server, id)); }
      return okJson(route, template(server, id));
    });
    await context.route(`**/templates/${id}/**`, (route) => okJson(route, template(server, id)));
    await context.route(`**/templates/${id}/scenes`, (route) => okJson(route, []));
    // Save is one request since 2026-12-12 (PUT …/document, carrying the layout);
    // the layout-only PUT is the fallback for an older API. Same answer for both.
    await context.route(`**/templates/${id}/{zones,document}`, (route) => {
      if (route.request().method() !== 'PUT') return okJson(route, []);
      const body = JSON.parse(route.request().postData() || '{}') as { zones: ZoneRow[] };
      server.zonePuts.push({ id, zones: body.zones });
      if ((server.failZonePutsFor[id] ?? 0) > 0) {
        server.failZonePutsFor[id] -= 1;
        return okJson(route, { message: 'Service unavailable' }, 503);
      }
      if (id === TEMPLATE_ID) server.x = body.zones[0]?.x ?? server.x;
      stamp();
      return okJson(route, template(server, id));
    });
  }
  await context.route(`**/templates/${TEMPLATE_ID}/versions`, (route) =>
    okJson(route, [{ id: 'v-earlier', createdAt: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(), byUser: { email: 'e2e@example.com' } }]));
  await context.route(`**/templates/${TEMPLATE_ID}/versions/v-earlier/restore`, (route) => {
    server.restores += 1;
    if (server.failRestore === 'error') return okJson(route, { message: 'Service unavailable' }, 503);
    if (server.failRestore === 'stale') {
      server.failRestore = undefined;
      return okJson(route, { code: 'TEMPLATE_STALE', message: 'stale', serverUpdatedAt: new Date().toISOString() }, 409);
    }
    server.x = 60; // the earlier version had the clock on the right
    stamp();
    return okJson(route, template(server));
  });
  await context.route('**/branding/me', (route) => okJson(route, {}));
  await context.route('**/screens', (route) => okJson(route, []));
  await context.route('**/playlists', (route) => okJson(route, []));
  await context.route('**/assets**', (route) => okJson(route, []));
  await context.addInitScript(() => {
    try { localStorage.setItem('edu_cms_eula_accepted_v1.0', '1'); } catch { /* ignore */ }
  });
}

async function openBuilder(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/${SCHOOL_ID}/templates/builder/${TEMPLATE_ID}`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('tab', { name: /^widgets$/i }).waitFor({ state: 'visible', timeout: 90_000 });
  await expect(page.locator('[data-zone-id]')).toHaveCount(1);
}

/** The clock's left edge as a percent of the canvas, to the nearest whole. */
async function clockX(page: Page): Promise<number> {
  return page.locator('[data-zone-id]').first().evaluate((el) => {
    const frame = (el as HTMLElement).offsetParent as HTMLElement;
    const a = el.getBoundingClientRect();
    const b = frame.getBoundingClientRect();
    return Math.round(((a.left - b.left) / b.width) * 100);
  });
}

/** An unsaved edit: nudge the clock right a few times. Returns where it ended. */
async function nudge(page: Page, times = 5): Promise<number> {
  const zone = page.locator('[data-zone-id]').first();
  await zone.click();
  await expect(zone).toHaveAttribute('aria-pressed', 'true');
  for (let i = 0; i < times; i++) await page.keyboard.press('ArrowRight');
  const x = await clockX(page);
  expect(x).toBeGreaterThan(10);
  return x;
}

const draftXs = (page: Page) => page.evaluate((prefix) => {
  const out: number[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i) || '';
    if (!key.startsWith(prefix)) continue;
    try { out.push(Math.round(JSON.parse(localStorage.getItem(key) || '{}').zones[0].x)); } catch { /* skip */ }
  }
  return out.sort((a, b) => a - b);
}, DRAFT_PREFIX);

async function openHistoryAndRestore(page: Page) {
  await page.getByTitle(/version history/i).click();
  await page.getByRole('dialog', { name: /version history/i }).getByRole('button', { name: /restore/i }).click();
}

test.describe('builder — never lose work', () => {
  test('restoring a version over unsaved edits asks, keeps them, and is one Undo', async ({ context, page }) => {
    const server = newServer();
    await mockApi(context, server);
    await openBuilder(page);
    const edited = await nudge(page);
    await expect.poll(() => draftXs(page), { timeout: 10_000 }).toEqual([edited]); // the 3 s local autosave

    await openHistoryAndRestore(page);
    await expect(page.getByText(/you have unsaved changes/i)).toBeVisible();
    expect(server.restores).toBe(0); // nothing happened on the first click
    await page.getByRole('button', { name: /keep editing/i }).click();
    expect(server.restores).toBe(0);
    expect(await clockX(page)).toBe(edited);

    await page.getByRole('dialog', { name: /version history/i }).getByRole('button', { name: /restore/i }).click();
    await page.getByRole('button', { name: /restore and keep a copy/i }).click();
    await expect.poll(() => clockX(page)).toBe(60);
    // The unsaved edit is still on this device, and offered back.
    expect(await draftXs(page)).toContain(edited);
    await expect(page.getByTestId('draft-offer')).toHaveAttribute('data-draft-kind', 'replaced');

    await page.keyboard.press('Control+z');
    await expect.poll(() => clockX(page)).toBe(edited);
  });

  test('a failed restore and a blocked restore change nothing', async ({ context, page }) => {
    const server = newServer();
    server.failRestore = 'error';
    await mockApi(context, server);
    await openBuilder(page);
    const edited = await nudge(page);

    await openHistoryAndRestore(page);
    await page.getByRole('button', { name: /restore and keep a copy/i }).click();
    await expect(page.getByTestId('restore-error')).toBeVisible();
    expect(await clockX(page)).toBe(edited);
    await expect.poll(() => draftXs(page)).toEqual([edited]);

    server.failRestore = 'stale';
    await page.getByRole('dialog', { name: /version history/i }).getByRole('button', { name: /restore/i }).click();
    await page.getByRole('button', { name: /restore and keep a copy/i }).click();
    await expect(page.getByRole('button', { name: /^overwrite$/i })).toBeVisible();
    expect(await clockX(page)).toBe(edited);
    await page.getByRole('button', { name: /^overwrite$/i }).click();
    await expect.poll(() => clockX(page)).toBe(60);
    await page.keyboard.press('Control+z');
    await expect.poll(() => clockX(page)).toBe(edited);
  });

  test('recovering a draft over newer work warns, and Undo returns the newer work', async ({ context, page }) => {
    const server = newServer();
    await mockApi(context, server);
    // A draft an earlier session left (clock at 35), based on the saved copy.
    await context.addInitScript(([key, base]) => {
      if (localStorage.getItem(key)) return; // only before the first load
      localStorage.setItem(key, JSON.stringify({
        templateId: key.replace('educms_builder_draft_', ''), savedAt: Date.now(), baseUpdatedAt: base,
        zones: [{ id: 'zone-clock', name: 'Clock', widgetType: 'CLOCK', x: 35, y: 20, width: 20, height: 20, zIndex: 1, sortOrder: 0, defaultConfig: {}, sceneId: null }],
        meta: { name: 'E2E recovery board', description: '', screenWidth: 1920, screenHeight: 1080, bgColor: '#ffffff', bgGradient: '', bgImage: '' },
      }));
    }, [DRAFT_PREFIX, server.updatedAt] as const);
    await openBuilder(page);
    const offer = page.getByTestId('draft-offer');
    await expect(offer).toBeVisible();

    const newer = await nudge(page); // new work since reopening, offer still open
    await offer.getByRole('button', { name: /^restore$/i }).click();
    await expect(page.getByText(/replace what you are working on/i)).toBeVisible();
    await page.getByRole('button', { name: /^restore$/i }).last().click();
    await expect.poll(() => clockX(page)).toBe(35);
    await page.keyboard.press('Control+z');
    await expect.poll(() => clockX(page)).toBe(newer);
  });

  test('a Save made before answering the recovery offer withdraws it', async ({ context, page }) => {
    const server = newServer();
    await mockApi(context, server);
    await context.addInitScript(([key, base]) => {
      if (localStorage.getItem(key)) return;
      localStorage.setItem(key, JSON.stringify({
        templateId: key.replace('educms_builder_draft_', ''), savedAt: Date.now(), baseUpdatedAt: base,
        zones: [{ id: 'zone-clock', name: 'Clock', widgetType: 'CLOCK', x: 35, y: 20, width: 20, height: 20, zIndex: 1, sortOrder: 0, defaultConfig: {}, sceneId: null }],
        meta: {},
      }));
    }, [DRAFT_PREFIX, server.updatedAt] as const);
    await openBuilder(page);
    await expect(page.getByTestId('draft-offer')).toBeVisible();
    const fresh = await nudge(page);
    await page.keyboard.press('Control+s');
    await expect.poll(() => server.zonePuts.length).toBe(1);
    await expect(page.getByTestId('draft-recovery-bar')).toHaveCount(0);
    expect(await clockX(page)).toBe(fresh);
  });

  test('two tabs: B\'s save leaves A\'s draft, both are told, and A recovers it by choice', async ({ context, page }) => {
    const server = newServer();
    await mockApi(context, server);
    const a = page;
    await openBuilder(a);
    const b = await context.newPage();
    await openBuilder(b);
    await expect(a.getByTestId('other-tab-notice')).toBeVisible();
    await expect(b.getByTestId('other-tab-notice')).toBeVisible();
    // A's own live draft is never offered to B as something to "recover".
    const bEdit = await nudge(b, 3);
    const aEdit = await nudge(a, 8);
    expect(aEdit).not.toBe(bEdit);
    await expect.poll(() => draftXs(a), { timeout: 10_000 }).toEqual([bEdit, aEdit].sort((x, y) => x - y));
    await expect(b.getByTestId('draft-recovery-bar')).toHaveCount(0);

    await b.bringToFront();
    await b.keyboard.press('Control+s');
    await expect.poll(() => server.zonePuts.length).toBe(1);
    await expect(b.getByText(/^Saved/).first()).toBeVisible();
    // B's save cleared B's draft only.
    await expect.poll(() => draftXs(a)).toEqual([aEdit]);

    // A is interrupted and comes back: B's version loads, A's draft is offered
    // as newer than a saved copy that changed, and restoring it is one Undo.
    await b.close();
    await a.reload({ waitUntil: 'domcontentloaded' });
    await a.getByRole('tab', { name: /^widgets$/i }).waitFor({ state: 'visible', timeout: 90_000 });
    await expect.poll(() => clockX(a)).toBe(bEdit);
    const offer = a.getByTestId('draft-offer');
    await expect(offer).toHaveAttribute('data-draft-standing', 'diverged');
    await offer.getByRole('button', { name: /^restore$/i }).click();
    await expect.poll(() => clockX(a)).toBe(aEdit);
    await a.locator('[data-zone-id]').first().click();
    await a.keyboard.press('Control+z');
    await expect.poll(() => clockX(a)).toBe(bEdit);
  });

  test('"Try again" after a failed Save as copy finishes the same copy, and the failure is said once', async ({ context, page }) => {
    const server = newServer();
    server.failZonePutsFor[COPY_ID] = 1;
    await mockApi(context, server);
    await openBuilder(page);
    await page.locator('[data-zone-id]').first().click();
    await page.keyboard.press('Control+Shift+S');
    await page.getByRole('button', { name: /create copy/i }).click();

    const bar = page.getByTestId('save-error-bar');
    await expect(bar).toBeVisible();
    // One message: the bar. No "Save failed" chip, no error toast. (Next's own
    // route announcer is an empty role=alert node, hence the text filter.)
    await expect(page.locator('[role="alert"]').filter({ hasText: /\S/ })).toHaveCount(1);
    await expect(page.getByText(/save failed/i)).toHaveCount(0);
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
    expect(server.creates).toHaveLength(1);

    await bar.getByRole('button', { name: /try again/i }).click();
    await expect(page).toHaveURL(new RegExp(`/templates/builder/${COPY_ID}$`), { timeout: 30_000 });
    expect(server.creates).toHaveLength(1); // one copy
    expect(String(server.creates[0].idempotencyKey)).toMatch(/^[A-Za-z0-9_-]{16,128}$/);
    const puts = server.zonePuts.filter((p) => p.id === COPY_ID);
    expect(puts).toHaveLength(2);
    expect(puts[1].zones).toHaveLength(1);
  });
});
