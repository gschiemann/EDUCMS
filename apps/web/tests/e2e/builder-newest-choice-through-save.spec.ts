/**
 * BUILDER — the newest choice wins through a save and a copy, in a real
 * browser. Run in BOTH engines:
 *   E2E_BASE=http://localhost:3100 pnpm exec playwright test -c playwright.sandbox.config.ts \
 *     tests/e2e/builder-newest-choice-through-save.spec.ts --project=chromium --trace off
 *   (then --project=webkit)
 *
 * A background image is uploading (its storage PUT is HELD by the route) when
 * the operator:
 *  1. saves — the save carries the background on screen, not the file still
 *     uploading; when the file lands the design is unsaved again and the next
 *     save carries it;
 *  2. chooses another background, then saves — the newer choice is saved and
 *     the late file changes nothing (it is in the library; a notice says so);
 *  3. makes a copy ("Save as copy") — the file landing after the copy opened
 *     goes onto the copy as unsaved work, the next save writes it there, and
 *     the source is not written.
 *
 * API mocked as in builder-canvas-size-upload-order.spec.ts and
 * builder-copy-in-flight-edits.spec.ts; saves answer PUT /templates/:id/document.
 * Unit coverage: src/components/template-builder/__tests__/newest-choice-crossings.test.tsx.
 */
import { test, expect, type BrowserContext, type Page, type Route } from '@playwright/test';
import { E2E_ORIGIN } from './helpers/e2e-origin';

const SCHOOL_ID = 'e2e-school';
const SOURCE_ID = 'e2e-newest-source';
const COPY_ID = 'e2e-newest-copy';
const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': E2E_ORIGIN,
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with,x-upsert,cache-control',
};
const FAKE_USER = { id: 'u1', email: 'e2e@example.com', role: 'SCHOOL_ADMIN', tenantId: SCHOOL_ID, canTriggerPanic: false };
const STORAGE = 'https://storage.invalid';
const NEW_IMG = `${STORAGE}/assets/t/big-photo.png`;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const BASE_REV = Date.parse('2026-12-14T08:00:00.000Z');

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- a request body as the browser sent it
type Body = Record<string, any>;
type Server = {
  saves: Record<string, Body[]>;
  copy: null | { name: string; zones: Body[]; rev: number; bgImage: string | null };
  release: () => void;
  uploadStarted: Promise<void>;
};

const zoneRows = (templateId: string) => [{
  id: `${templateId}-text`, templateId, name: 'Headline', widgetType: 'TEXT',
  x: 10, y: 10, width: 30, height: 20, zIndex: 1, sortOrder: 0, defaultConfig: { content: 'Headline text' }, sceneId: null, touchAction: null, locked: false,
}];
const sourceRow = () => ({
  id: SOURCE_ID, name: 'E2E lobby', description: '', tenantId: SCHOOL_ID, isSystem: false, isTouchEnabled: false,
  screenWidth: 1920, screenHeight: 1080, bgColor: '#123456', bgGradient: '', bgImage: '',
  updatedAt: new Date(BASE_REV).toISOString(), zones: zoneRows(SOURCE_ID), scenes: [],
});
const copyRow = (server: Server) => ({
  id: COPY_ID, name: server.copy?.name ?? '', description: '', tenantId: SCHOOL_ID, isSystem: false, isTouchEnabled: false,
  screenWidth: 1920, screenHeight: 1080, bgColor: '#123456', bgGradient: '', bgImage: server.copy?.bgImage ?? '',
  updatedAt: new Date(server.copy?.rev ?? BASE_REV).toISOString(),
  zones: (server.copy?.zones ?? []).map((z, i) => ({ ...z, id: `copy-zone-${i + 1}`, templateId: COPY_ID })),
  scenes: [],
});

async function mockApi(context: BrowserContext): Promise<Server> {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  let markStarted!: () => void;
  const uploadStarted = new Promise<void>((r) => { markStarted = r; });
  const server: Server = { saves: {}, copy: null, release, uploadStarted };

  const cors = (route: Route, respond: () => unknown) =>
    route.request().method() === 'OPTIONS' ? route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' }) : respond();
  const okJson = (route: Route, body: unknown, status = 200) =>
    cors(route, () => route.fulfill({ status, contentType: 'application/json', headers: CORS_HEADERS, body: JSON.stringify(body) }));
  const empty = (route: Route) => cors(route, () => route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' }));
  const document = (id: string) => (route: Route) => {
    if (route.request().method() !== 'PUT') return okJson(route, id === COPY_ID ? copyRow(server) : sourceRow());
    const body = JSON.parse(route.request().postData() || '{}') as Body;
    (server.saves[id] ??= []).push(body);
    if (id === COPY_ID && server.copy) {
      server.copy.zones = body.zones ?? server.copy.zones;
      server.copy.bgImage = body.bgImage ?? null;
      server.copy.rev = Math.max(Date.now(), server.copy.rev + 1);
      return okJson(route, copyRow(server));
    }
    return okJson(route, { ...sourceRow(), updatedAt: new Date(BASE_REV + 1000 * server.saves[id].length).toISOString() });
  };

  await context.route(/http:\/\/api\.invalid\/.*/, empty);
  await context.route('**/api/v1/**', empty);
  await context.route('**/auth/me', (route) => okJson(route, FAKE_USER));
  await context.route('**/tenants', (route) => okJson(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID, vertical: 'K12' }]));
  await context.route('**/tenants/accessible', (route) => okJson(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID }]));
  await context.route('**/templates', (route) => {
    if (route.request().method() !== 'POST') return okJson(route, [sourceRow()]);
    const body = JSON.parse(route.request().postData() || '{}') as Body;
    server.copy = server.copy ?? { name: body.name, zones: body.zones ?? [], rev: BASE_REV + 5000, bgImage: null };
    return okJson(route, copyRow(server), 201);
  });
  await context.route(`**/templates/${SOURCE_ID}`, (route) => okJson(route, sourceRow()));
  await context.route(`**/templates/${SOURCE_ID}/**`, (route) => okJson(route, []));
  await context.route(`**/templates/${SOURCE_ID}/document`, document(SOURCE_ID));
  await context.route(`**/templates/${COPY_ID}`, (route) => okJson(route, copyRow(server)));
  await context.route(`**/templates/${COPY_ID}/**`, (route) => okJson(route, []));
  await context.route(`**/templates/${COPY_ID}/document`, document(COPY_ID));
  await context.route('**/branding/me', (route) => okJson(route, {}));
  await context.route('**/screens', (route) => okJson(route, []));
  await context.route('**/playlists', (route) => okJson(route, []));
  await context.route('**/assets**', (route) => okJson(route, []));
  // Direct upload: presign → signed PUT to storage (HELD) → complete.
  await context.route('**/assets/presign', (route) => okJson(route, {
    signedUrl: `${STORAGE}/upload/sign/assets/t/big-photo.png?token=t`, storagePath: 't/big-photo.png', fileUrl: NEW_IMG, mimeType: 'image/png', resumable: null,
  }));
  await context.route('**/assets/complete-upload', (route) => okJson(route, {
    id: 'asset-new', fileUrl: NEW_IMG, mimeType: 'image/png', fileSize: PNG.length, originalName: 'big-photo.png', status: 'PUBLISHED',
  }));
  await context.route(`${STORAGE}/**`, async (route) => {
    const storageCors = { ...CORS_HEADERS, 'Access-Control-Allow-Origin': '*' };
    delete (storageCors as Record<string, string>)['Access-Control-Allow-Credentials'];
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: storageCors, body: '' });
    if (route.request().method() === 'PUT') {
      markStarted();
      await gate;
      return route.fulfill({ status: 200, contentType: 'application/json', headers: storageCors, body: JSON.stringify({ Key: 'assets/t/big-photo.png' }) });
    }
    return route.fulfill({ status: 200, contentType: 'image/png', headers: storageCors, body: PNG });
  });
  await context.addInitScript(() => {
    try { localStorage.setItem('edu_cms_eula_accepted_v1.0', '1'); } catch { /* ignore */ }
  });
  return server;
}

async function openSource(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/${SCHOOL_ID}/templates/builder/${SOURCE_ID}`, { waitUntil: 'domcontentloaded' });
  await page.locator(`[data-zone-id="${SOURCE_ID}-text"]`).first().waitFor({ state: 'visible', timeout: 90_000 });
}
async function startBackgroundUpload(page: Page, server: Server) {
  await page.getByRole('tab', { name: /^background$/i }).click();
  await page.locator('input[type="file"]').first().setInputFiles({ name: 'big-photo.png', mimeType: 'image/png', buffer: PNG });
  await server.uploadStarted;
}
const currentBg = (page: Page) => page.getByText('Current background').locator('xpath=..');
const unsaved = (page: Page) => page.getByRole('status').filter({ hasText: 'Unsaved' });
const saveNow = (page: Page) => page.keyboard.press(process.platform === 'darwin' ? 'Meta+s' : 'Control+s');
const savesOf = (server: Server, id: string) => server.saves[id] ?? [];

test.describe('builder — the newest choice wins through a save and a copy', () => {
  test.setTimeout(240_000); // a cold dev server compiles the builder route on first hit

  test('1. a save while the background uploads carries what is on screen; the file landing after it is saved next', async ({ context, page }) => {
    const server = await mockApi(context);
    await openSource(page);
    await startBackgroundUpload(page, server);

    // Something unsaved, so Save has work to do, then Save while the file uploads.
    // (2026-12-14: this was an ArrowRight, but the click puts the caret in the
    // headline's text, so it only moved the caret: nothing was unsaved, and the
    // save went out only because a save with nothing to save used to be sent.)
    await page.locator(`[data-zone-id="${SOURCE_ID}-text"]`).first().click();
    await page.keyboard.type('!');
    await expect(unsaved(page)).toHaveCount(1);
    await saveNow(page);
    await expect.poll(() => savesOf(server, SOURCE_ID).length).toBe(1);
    expect(savesOf(server, SOURCE_ID)[0].bgImage ?? null).toBeNull();
    await expect(unsaved(page)).toHaveCount(0);

    server.release();
    await page.keyboard.press('Escape');
    await page.getByRole('tab', { name: /^background$/i }).click(); // selecting the text opened Properties
    await expect(currentBg(page)).toContainText('Image');
    await expect(unsaved(page)).toHaveCount(1);

    await saveNow(page);
    await expect.poll(() => savesOf(server, SOURCE_ID).length).toBe(2);
    expect(savesOf(server, SOURCE_ID)[1].bgImage).toBe(NEW_IMG);
    await expect(unsaved(page)).toHaveCount(0);
  });

  test('2. a gradient chosen while the image uploads is what is saved; the late file changes nothing', async ({ context, page }) => {
    const server = await mockApi(context);
    await openSource(page);
    await startBackgroundUpload(page, server);
    await page.getByTitle('Sunset', { exact: true }).click();
    await saveNow(page);
    await expect.poll(() => savesOf(server, SOURCE_ID).length).toBe(1);
    expect(String(savesOf(server, SOURCE_ID)[0].bgGradient)).toContain('linear-gradient');
    expect(savesOf(server, SOURCE_ID)[0].bgImage ?? null).toBeNull();

    server.release();
    await expect(page.getByText('Your image finished uploading and is in your media library.', { exact: false })).toBeVisible();
    await expect(currentBg(page)).toContainText('Gradient / Pattern');
    await expect(unsaved(page)).toHaveCount(0);
  });

  test('3. "Save as copy" while the background uploads: the file lands on the copy, and the source is not written', async ({ context, page }) => {
    const server = await mockApi(context);
    await openSource(page);
    await startBackgroundUpload(page, server);

    await page.getByRole('button', { name: /^save as copy$/i }).click();
    await page.getByRole('button', { name: /^create copy$/i }).click();
    await page.waitForURL(`**/templates/builder/${COPY_ID}`, { timeout: 60_000 });
    await page.locator('[data-zone-id]').first().waitFor({ state: 'visible', timeout: 60_000 });
    const sourceSaves = savesOf(server, SOURCE_ID).length;

    server.release();
    await page.getByRole('tab', { name: /^background$/i }).click();
    await expect(currentBg(page)).toContainText('Image');
    await expect(unsaved(page)).toHaveCount(1);

    await saveNow(page);
    await expect.poll(() => savesOf(server, COPY_ID).map((b) => b.bgImage).includes(NEW_IMG)).toBe(true);
    expect(savesOf(server, SOURCE_ID)).toHaveLength(sourceSaves);
  });
});
