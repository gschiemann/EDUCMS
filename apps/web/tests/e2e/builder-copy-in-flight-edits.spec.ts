/**
 * BUILDER — edits made while a copy is being saved reach the copy
 * (owner-reported bug, 2026-12-13).
 *
 * "Save as copy" (a custom template) and "Save to my templates" (a starter
 * template) create the copy, make its pages, write its design, then open it.
 * The operator can keep editing meanwhile. The copy's create request (or its
 * design write) is held open here, an edit is made, then the request is
 * released: the copy that opens must hold that edit, as saved.
 *
 * The fake server keeps the source template and the copy; a copy's design can
 * arrive through the one-request document write, or the older settings +
 * layout writes, so the spec does not depend on which route the editor uses.
 *
 * Real builder route, API mocked (same harness as builder-atomic-save.spec.ts).
 * Unit coverage: src/components/template-builder/__tests__/save-as-copy-in-flight-edits.test.tsx.
 */
import { test, expect, type BrowserContext, type Page, type Route } from '@playwright/test';
import { E2E_ORIGIN } from './helpers/e2e-origin';

const SCHOOL_ID = 'e2e-school';
const SOURCE_ID = 'e2e-copy-source';
const COPY_ID = 'e2e-copy-made';
const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': E2E_ORIGIN,
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with',
};
const FAKE_USER = { id: 'u1', email: 'e2e@example.com', role: 'SCHOOL_ADMIN', tenantId: SCHOOL_ID, canTriggerPanic: false };

type ZoneRow = { name: string; widgetType: string; x: number; y: number; width: number; height: number; [k: string]: unknown };
type Hold = { release: Promise<void>; reached: () => void };
type Server = {
  sourceIsSystem: boolean;
  copy: null | { name: string; description: string | null; zones: ZoneRow[]; rev: number };
  holdCreate?: Hold;
  holdDesign?: Hold;
  designWrites: number;
};
const BASE_REV = Date.parse('2026-12-13T08:00:00.000Z');
const SOURCE_ZONES: ZoneRow[] = [
  { name: 'Box 1', widgetType: 'CLOCK', x: 10, y: 10, width: 20, height: 20, zIndex: 1, sortOrder: 0, defaultConfig: {}, sceneId: null, touchAction: null, locked: false },
  { name: 'Box 2', widgetType: 'CLOCK', x: 10, y: 60, width: 20, height: 20, zIndex: 2, sortOrder: 1, defaultConfig: {}, sceneId: null, touchAction: null, locked: false },
];
const newServer = (sourceIsSystem = false): Server => ({ sourceIsSystem, copy: null, designWrites: 0 });

const source = (server: Server) => ({
  id: SOURCE_ID, name: 'E2E lobby', description: 'Front entrance', tenantId: server.sourceIsSystem ? null : SCHOOL_ID,
  isSystem: server.sourceIsSystem, isTouchEnabled: false, screenWidth: 1920, screenHeight: 1080, bgColor: '#ffffff',
  updatedAt: new Date(BASE_REV).toISOString(),
  zones: SOURCE_ZONES.map((z, i) => ({ ...z, id: `src-zone-${i + 1}`, templateId: SOURCE_ID })),
  scenes: [],
});
const copyRow = (server: Server) => ({
  id: COPY_ID, name: server.copy?.name ?? '', description: server.copy?.description ?? null, tenantId: SCHOOL_ID, isSystem: false,
  isTouchEnabled: false, screenWidth: 1920, screenHeight: 1080, bgColor: '#ffffff',
  updatedAt: new Date(server.copy?.rev ?? BASE_REV).toISOString(),
  zones: (server.copy?.zones ?? []).map((z, i) => ({ ...z, id: `copy-zone-${i + 1}`, templateId: COPY_ID })),
  scenes: [],
});

function hold(): { hold: Hold; release: () => void; reached: Promise<void> } {
  let release!: () => void;
  let reached!: () => void;
  const reachedP = new Promise<void>((r) => { reached = r; });
  return { hold: { release: new Promise<void>((r) => { release = r; }), reached }, release, reached: reachedP };
}

async function mockApi(context: BrowserContext, server: Server) {
  const cors = (route: Route, respond: () => unknown) =>
    route.request().method() === 'OPTIONS'
      ? route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' })
      : respond();
  const okJson = (route: Route, body: unknown, status = 200) =>
    cors(route, () => route.fulfill({ status, contentType: 'application/json', headers: CORS_HEADERS, body: JSON.stringify(body) }));
  const empty = (route: Route) => cors(route, () => route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' }));

  /** A design write to the copy (settings, layout, or both), applied as it arrives. */
  const copyWrite = async (route: Route, kind: 'settings' | 'zones' | 'document') => {
    if (route.request().method() === 'OPTIONS') return empty(route);
    if (route.request().method() !== 'PUT') return okJson(route, copyRow(server));
    const body = JSON.parse(route.request().postData() || '{}') as Record<string, any>;
    if (server.holdDesign && kind !== 'settings') {
      const { release, reached } = server.holdDesign;
      server.holdDesign = undefined;
      reached();
      await release;
    }
    if (!server.copy) return okJson(route, { error: true, code: 'TEMPLATE_NOT_FOUND' }, 404);
    if (kind !== 'zones') {
      if (typeof body.name === 'string' && body.name) server.copy.name = body.name;
      if (body.description !== undefined) server.copy.description = body.description;
    }
    if (kind !== 'settings') server.copy.zones = body.zones;
    server.copy.rev = Math.max(Date.now(), server.copy.rev + 1);
    server.designWrites += 1;
    return okJson(route, copyRow(server));
  };

  await context.route(/http:\/\/api\.invalid\/.*/, empty);
  await context.route('**/api/v1/**', empty);
  await context.route('**/auth/me', (route) => okJson(route, FAKE_USER));
  await context.route('**/tenants', (route) => okJson(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID, vertical: 'K12' }]));
  await context.route('**/tenants/accessible', (route) => okJson(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID }]));
  await context.route('**/templates', async (route) => {
    if (route.request().method() !== 'POST') return okJson(route, [source(server)]);
    // POST /templates — the copy is created; held when the test asks.
    const body = JSON.parse(route.request().postData() || '{}') as Record<string, any>;
    if (server.holdCreate) {
      const { release, reached } = server.holdCreate;
      server.holdCreate = undefined;
      reached();
      await release;
    }
    server.copy = server.copy ?? { name: body.name, description: body.description ?? null, zones: body.zones ?? [], rev: BASE_REV + 1000 };
    return okJson(route, copyRow(server), 201);
  });
  await context.route(`**/templates/${SOURCE_ID}`, (route) => okJson(route, source(server)));
  await context.route(`**/templates/${SOURCE_ID}/**`, (route) => okJson(route, []));
  await context.route(`**/templates/${COPY_ID}`, (route) => copyWrite(route, 'settings'));
  await context.route(`**/templates/${COPY_ID}/**`, (route) => okJson(route, []));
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

async function openSource(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/${SCHOOL_ID}/templates/builder/${SOURCE_ID}`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('tab', { name: /^widgets$/i }).waitFor({ state: 'visible', timeout: 90_000 });
  await expect(page.locator('[data-zone-id]')).toHaveCount(2);
}

const zoneAt = (page: Page, i: number) => page.locator('[data-zone-id]').nth(i);

/** A zone's left edge as a percent of the canvas, to the nearest whole. */
async function zoneX(page: Page, i: number): Promise<number> {
  return zoneAt(page, i).evaluate((el) => {
    const frame = (el as HTMLElement).offsetParent as HTMLElement;
    const a = el.getBoundingClientRect();
    const b = frame.getBoundingClientRect();
    return Math.round(((a.left - b.left) / b.width) * 100);
  });
}

/** An edit: nudge zone `i` right. Returns where it ended. */
async function nudge(page: Page, i: number, times = 5): Promise<number> {
  const zone = zoneAt(page, i);
  await zone.click();
  await expect(zone).toHaveAttribute('aria-pressed', 'true');
  for (let n = 0; n < times; n++) await page.keyboard.press('ArrowRight');
  const x = await zoneX(page, i);
  expect(x).toBeGreaterThan(10);
  return x;
}

async function startSaveAsCopy(page: Page) {
  await page.getByRole('button', { name: /^save as copy$/i }).click();
  await page.getByRole('button', { name: /^create copy$/i }).click();
}

async function expectCopyOpenWith(page: Page, server: Server, x: number) {
  await page.waitForURL(`**/templates/builder/${COPY_ID}`, { timeout: 60_000 });
  // What the copy holds, as saved…
  await expect.poll(() => Math.round(Number(server.copy?.zones?.[0]?.x))).toBe(x);
  // …and what the opened copy shows.
  await expect(page.locator('[data-zone-id]')).toHaveCount(2);
  await expect.poll(() => zoneX(page, 0)).toBe(x);
}

test.describe('builder — a copy keeps the edits made while it was saving', () => {
  test.describe.configure({ timeout: 180_000 });

  test('Save as copy: an edit made while the copy is being created is in the copy that opens', async ({ context, page }) => {
    const server = newServer();
    await mockApi(context, server);
    await openSource(page);

    const h = hold();
    server.holdCreate = h.hold;
    await startSaveAsCopy(page);
    await h.reached;
    const x = await nudge(page, 0);
    h.release();

    await expectCopyOpenWith(page, server, x);
  });

  test('Save as copy: an edit made while the copy\'s design is being written is written too', async ({ context, page }) => {
    const server = newServer();
    await mockApi(context, server);
    await openSource(page);

    const h = hold();
    server.holdDesign = h.hold;
    await startSaveAsCopy(page);
    await h.reached;
    const x = await nudge(page, 0);
    h.release();

    await expectCopyOpenWith(page, server, x);
  });

  test('a starter template\'s "Save to my templates": an edit made while it is saving is in the copy', async ({ context, page }) => {
    const server = newServer(true);
    await mockApi(context, server);
    await openSource(page);

    const h = hold();
    server.holdCreate = h.hold;
    await page.getByRole('button', { name: /^save to my templates$/i }).click();
    await h.reached;
    const x = await nudge(page, 0);
    h.release();

    await expectCopyOpenWith(page, server, x);
  });
});
