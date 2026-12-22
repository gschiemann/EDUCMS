/**
 * BUILDER — four owner-reported bugs (2026-12-13), in a real browser. Run in
 * BOTH engines:
 *   E2E_BASE=http://localhost:3200 npx playwright test -c playwright.sandbox.config.ts \
 *     tests/e2e/builder-canvas-size-upload-order.spec.ts --project=chromium --workers=1 --trace off
 *   (then --project=webkit)
 *
 * 1. Looking at a canvas dimension (focus + Tab / Enter) resized the design:
 *    15360×1080 → 10000×1080, 1920×128 → 1920×200, and marked it changed.
 * 2. A slow background upload overwrote a background chosen while it uploaded.
 * 3. Landscape Preview cut off the right edge (scale from the padded box).
 * 4. "Flip to portrait" on a square design marked it changed and did nothing.
 *
 * The API is mocked as in builder-preview-rotation.spec.ts; the upload's
 * storage PUT is HELD by the route until the test releases it.
 */
import { test, expect, type Page, type Route } from '@playwright/test';
import { E2E_ORIGIN } from './helpers/e2e-origin';

const SCHOOL_ID = 'e2e-school';
const ORIGIN = E2E_ORIGIN;
const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': ORIGIN,
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with,x-upsert,cache-control',
};
const FAKE_USER = { id: 'u1', email: 'e2e@example.com', role: 'SCHOOL_ADMIN', tenantId: SCHOOL_ID, canTriggerPanic: false };

const STORAGE = 'https://storage.invalid';
const NEW_IMG = `${STORAGE}/assets/t/big-photo.png`;
// 1×1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

function template(id: string, screenWidth: number, screenHeight: number) {
  return {
    id, name: `E2E ${screenWidth}×${screenHeight}`, tenantId: SCHOOL_ID, isSystem: false,
    screenWidth, screenHeight, bgColor: '#123456', bgGradient: '', bgImage: '',
    zones: [{
      id: `${id}-text`, templateId: id, name: 'Headline', widgetType: 'TEXT',
      x: 10, y: 10, width: 30, height: 20, zIndex: 1, sortOrder: 0,
      defaultConfig: { content: 'Headline text' }, sceneId: null,
    }],
    scenes: [],
  };
}

interface Held { release: () => void; started: Promise<void> }

async function installApiMocks(page: Page, tpl: ReturnType<typeof template>, opts: { holdUpload?: boolean } = {}) {
  const cors = (route: Route, respond: () => unknown) =>
    route.request().method() === 'OPTIONS'
      ? route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' })
      : respond();
  const okJson = (route: Route, body: unknown, status = 200) =>
    cors(route, () => route.fulfill({ status, contentType: 'application/json', headers: CORS_HEADERS, body: JSON.stringify(body) }));
  const empty = (route: Route) => cors(route, () => route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' }));

  await page.route(/http:\/\/api\.invalid\/.*/, empty);
  await page.route('**/api/v1/**', empty);
  await page.route('**/auth/me', (route) => okJson(route, FAKE_USER));
  await page.route('**/tenants', (route) => okJson(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID, vertical: 'K12' }]));
  await page.route('**/tenants/accessible', (route) => okJson(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID }]));
  await page.route(`**/templates/${tpl.id}`, (route) => okJson(route, tpl));
  await page.route(`**/templates/${tpl.id}/**`, (route) => okJson(route, tpl));
  await page.route('**/templates', (route) => okJson(route, [tpl]));
  await page.route('**/branding/me', (route) => okJson(route, {}));
  await page.route('**/screens', (route) => okJson(route, []));
  await page.route('**/playlists', (route) => okJson(route, []));
  await page.route('**/assets**', (route) => okJson(route, []));

  // Direct upload: presign → signed PUT to storage (held) → complete.
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  let markStarted!: () => void;
  const started = new Promise<void>((r) => { markStarted = r; });
  await page.route('**/assets/presign', (route) => okJson(route, {
    signedUrl: `${STORAGE}/upload/sign/assets/t/big-photo.png?token=t`, storagePath: 't/big-photo.png', fileUrl: NEW_IMG, mimeType: 'image/png', resumable: null,
  }));
  await page.route('**/assets/complete-upload', (route) => okJson(route, {
    id: 'asset-new', fileUrl: NEW_IMG, mimeType: 'image/png', fileSize: PNG.length, originalName: 'big-photo.png', status: 'PUBLISHED',
  }));
  await page.route(`${STORAGE}/**`, async (route) => {
    const storageCors = { ...CORS_HEADERS, 'Access-Control-Allow-Origin': '*' };
    delete (storageCors as Record<string, string>)['Access-Control-Allow-Credentials'];
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: storageCors, body: '' });
    if (route.request().method() === 'PUT') {
      markStarted();
      if (opts.holdUpload) await gate;
      return route.fulfill({ status: 200, contentType: 'application/json', headers: storageCors, body: JSON.stringify({ Key: 'assets/t/big-photo.png' }) });
    }
    return route.fulfill({ status: 200, contentType: 'image/png', headers: storageCors, body: PNG });
  });
  return { release, started } as Held;
}

async function openBuilder(page: Page, tpl: ReturnType<typeof template>, opts: { holdUpload?: boolean } = {}) {
  const held = await installApiMocks(page, tpl, opts);
  await page.addInitScript(() => {
    try { localStorage.setItem('edu_cms_eula_accepted_v1.0', '1'); } catch { /* ignore */ }
  });
  await page.setViewportSize({ width: 1440, height: 900 }); // the builder sits behind a `lg:` wall
  await page.goto(`/${SCHOOL_ID}/templates/builder/${tpl.id}`, { waitUntil: 'domcontentloaded' });
  await page.locator(`[data-zone-id="${tpl.id}-text"]`).first().waitFor({ state: 'visible', timeout: 90_000 });
  return held;
}

const sizeBadge = (page: Page) => page.getByText(/^\d+×\d+$/).first();
const unsaved = (page: Page) => page.getByRole('status').filter({ hasText: 'Unsaved' });

async function openDesignProperties(page: Page) {
  await page.keyboard.press('Escape'); // nothing selected → the design's own properties
  await page.getByRole('tab', { name: /^properties$/i }).click();
  await expect(page.getByRole('spinbutton', { name: 'Width (px)' })).toBeVisible();
}

test.describe('builder — canvas size, upload order, Preview fit, square flip', () => {
  test.setTimeout(240_000); // a cold dev server compiles the builder route on first hit

  // ── Bug 1 ────────────────────────────────────────────────────────────────
  for (const [w, h, field] of [[15360, 1080, 'Width (px)'], [1920, 128, 'Height (px)']] as const) {
    test(`1. a ${w}×${h} design keeps its size when ${field} is focused and left`, async ({ page }) => {
      const tpl = template(`e2e-size-${w}x${h}`, w, h);
      await openBuilder(page, tpl);
      await openDesignProperties(page);
      const input = page.getByRole('spinbutton', { name: field, exact: true });
      for (const key of ['Tab', 'Enter', 'Escape']) {
        await input.click();
        await page.keyboard.press(key);
        if (key === 'Escape') await page.locator('body').click({ position: { x: 5, y: 5 } }).catch(() => undefined);
        await expect(sizeBadge(page)).toHaveText(`${w}×${h}`);
        await expect(unsaved(page)).toHaveCount(0);
      }
      await expect(input).toHaveValue(String(field.startsWith('Width') ? w : h));
    });
  }

  test('1. a typed size outside the range is refused with a message; a valid one lands', async ({ page }) => {
    const tpl = template('e2e-size-typed', 1920, 128);
    await openBuilder(page, tpl);
    await openDesignProperties(page);
    const input = page.getByRole('spinbutton', { name: 'Height (px)', exact: true });
    await input.fill('20000');
    await input.press('Enter');
    await expect(page.getByRole('alert').filter({ hasText: 'Enter a size from 100 to 15360 pixels. The canvas is still 128 px.' })).toBeVisible();
    await expect(input).toHaveValue('128');
    await expect(sizeBadge(page)).toHaveText('1920×128');
    await expect(unsaved(page)).toHaveCount(0);
    await input.fill('1080');
    await input.press('Enter');
    await expect(sizeBadge(page)).toHaveText('1920×1080');
    await expect(unsaved(page)).toHaveCount(1);
  });

  // ── Bug 2 ────────────────────────────────────────────────────────────────
  async function startBackgroundUpload(page: Page) {
    await page.getByRole('tab', { name: /^background$/i }).click();
    await page.locator('input[type="file"]').first().setInputFiles({ name: 'big-photo.png', mimeType: 'image/png', buffer: PNG });
  }
  const currentBg = (page: Page) => page.getByText('Current background').locator('xpath=..');

  test('2. an ordinary background upload still applies', async ({ page }) => {
    const tpl = template('e2e-upload-plain', 1920, 1080);
    const held = await openBuilder(page, tpl, { holdUpload: true });
    await startBackgroundUpload(page);
    await held.started;
    held.release();
    await expect(currentBg(page)).toContainText('Image');
  });

  test('2. the Sunset gradient chosen while the image uploads wins', async ({ page }) => {
    const tpl = template('e2e-upload-sunset', 1920, 1080);
    const held = await openBuilder(page, tpl, { holdUpload: true });
    await startBackgroundUpload(page);
    await held.started;
    await page.getByTitle('Sunset', { exact: true }).click();
    await expect(currentBg(page)).toContainText('Gradient / Pattern');
    held.release();
    await expect(page.getByText('Your image finished uploading and is in your media library.', { exact: false })).toBeVisible();
    await expect(currentBg(page)).toContainText('Gradient / Pattern');
    await expect(currentBg(page)).not.toContainText('Image');
  });

  test('2. Remove background while the image uploads wins', async ({ page }) => {
    const tpl = template('e2e-upload-remove', 1920, 1080);
    const held = await openBuilder(page, tpl, { holdUpload: true });
    await startBackgroundUpload(page);
    await held.started;
    await page.getByTitle('Remove background').click();
    held.release();
    await expect(page.getByText('Your image finished uploading and is in your media library.', { exact: false })).toBeVisible();
    await expect(currentBg(page)).toContainText('None (transparent)');
  });

  // ── Bug 3 ────────────────────────────────────────────────────────────────
  const DESIGNS = [[1920, 1080], [1080, 1920], [1080, 1080]] as const;
  // A 390×844 phone cannot open the builder at all (it shows "Larger screen
  // required" below 1024 px), so the smallest window the builder allows is
  // measured instead; the phone geometry is covered at component level in
  // preview-fits-content-box.test.tsx.
  const VIEWPORTS = [[1280, 720], [1440, 1000], [1920, 1080], [1024, 768]] as const;
  for (const [dw, dh] of DESIGNS) {
    test(`3. Preview shows the whole ${dw}×${dh} composition at every window size`, async ({ page }) => {
      const tpl = template(`e2e-preview-${dw}x${dh}`, dw, dh);
      await openBuilder(page, tpl);
      await page.getByRole('button', { name: /fullscreen preview/i }).click();
      const dialog = page.getByRole('dialog', { name: /^Preview:/ });
      await expect(dialog).toBeVisible();
      for (const [vw, vh] of VIEWPORTS) {
        await page.setViewportSize({ width: vw, height: vh });
        const measure = () => dialog.evaluate((d) => {
          const stage = d.querySelector(':scope > .flex-1') as HTMLElement;
          const box = stage.firstElementChild as HTMLElement;
          const s = stage.getBoundingClientRect();
          const cs = getComputedStyle(stage);
          const b = box.getBoundingClientRect();
          return {
            clip: { left: s.left + parseFloat(cs.paddingLeft), top: s.top + parseFloat(cs.paddingTop), right: s.right - parseFloat(cs.paddingRight), bottom: s.bottom - parseFloat(cs.paddingBottom) },
            stageRight: s.right, stageBottom: s.bottom,
            box: { left: b.left, top: b.top, right: b.right, bottom: b.bottom, width: b.width, height: b.height },
          };
        });
        const fillOf = (m: Awaited<ReturnType<typeof measure>>) =>
          Math.max(m.box.width / (m.clip.right - m.clip.left), m.box.height / (m.clip.bottom - m.clip.top));
        // The fit follows the window (ResizeObserver): wait for it to settle.
        await expect.poll(async () => Math.abs(fillOf(await measure()) - 1), { timeout: 5_000 }).toBeLessThan(0.01);
        const g = await measure();
        const where = `${dw}×${dh} at ${vw}×${vh}`;
        expect(g.box.width, where).toBeGreaterThan(0);
        expect(g.box.left, `${where} left`).toBeGreaterThanOrEqual(g.clip.left - 0.5);
        expect(g.box.top, `${where} top`).toBeGreaterThanOrEqual(g.clip.top - 0.5);
        expect(g.box.right, `${where} right edge inside the clip`).toBeLessThanOrEqual(g.clip.right + 0.5);
        expect(g.box.bottom, `${where} bottom edge inside the clip`).toBeLessThanOrEqual(g.clip.bottom + 0.5);
        // The largest fit: one axis fills the content box.
        expect(Math.abs(fillOf(g) - 1), `${where} fills one axis exactly`).toBeLessThan(0.01);
        // Proportions kept.
        expect(Math.abs(g.box.width / g.box.height - dw / dh), `${where} aspect`).toBeLessThan(0.01);
      }
    });
  }

  // ── Bug 4 ────────────────────────────────────────────────────────────────
  test('4. on a square design the flip is disabled with a reason and changes nothing', async ({ page }) => {
    const tpl = template('e2e-square', 1080, 1080);
    await openBuilder(page, tpl);
    const reason = 'This canvas is square, so turning it would not change anything.';
    const flip = page.getByRole('button', { name: reason });
    await expect(flip).toHaveAttribute('aria-disabled', 'true');
    await flip.focus();
    await expect(page.getByRole('tooltip').filter({ hasText: reason })).toBeVisible();
    await flip.click({ force: true });
    await expect(sizeBadge(page)).toHaveText('1080×1080');
    await expect(unsaved(page)).toHaveCount(0);
  });

  test('4. a landscape design still flips', async ({ page }) => {
    const tpl = template('e2e-flip-landscape', 1920, 1080);
    await openBuilder(page, tpl);
    await page.getByRole('button', { name: 'Flip to portrait' }).click();
    await expect(sizeBadge(page)).toHaveText('1080×1920');
    await expect(unsaved(page)).toHaveCount(1);
  });
});
