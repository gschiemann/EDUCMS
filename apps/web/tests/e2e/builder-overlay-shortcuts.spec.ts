/**
 * BUILDER — owner-reported (2026-12-12), in a real browser (run it in WebKit:
 * `--project=webkit`).
 *
 * B15  Delete (or Backspace, arrows, Ctrl+D / V / Z / Y…) pressed while a
 *      dialog, menu or popover was open edited the design BEHIND it. Repro:
 *      select "Original", open Keyboard shortcuts with Ctrl+/, press Delete →
 *      "Original" was gone. Same with Version history and the right-click
 *      menu. Escape must close the overlay only, never also deselect.
 * B20  Escape during a drag CANCELS it (owner-requested): drag, Escape while
 *      holding, release → the widget is back where it started.
 *
 * The API is mocked exactly as in builder-preview-rotation.spec.ts.
 *   E2E_BASE=http://localhost:3100 pnpm exec playwright test -c playwright.sandbox.config.ts \
 *     tests/e2e/builder-overlay-shortcuts.spec.ts --project=webkit
 */
import { test, expect, type Page, type Route } from '@playwright/test';
import { E2E_ORIGIN } from './helpers/e2e-origin';

const SCHOOL_ID = 'e2e-school';
const TEMPLATE_ID = 'e2e-overlay-shortcuts-template';
// The web origin the mocked API answers CORS for.
const ORIGIN = E2E_ORIGIN;
const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': ORIGIN,
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with',
};

const FAKE_USER = {
  id: 'u1',
  email: 'e2e@example.com',
  role: 'SCHOOL_ADMIN',
  tenantId: SCHOOL_ID,
  canTriggerPanic: false,
};

// Two objects, as in the owner's repro: "Original" and "Other".
const TEMPLATE = {
  id: TEMPLATE_ID,
  name: 'E2E overlay shortcuts board',
  tenantId: SCHOOL_ID,
  isSystem: false,
  screenWidth: 1920,
  screenHeight: 1080,
  bgColor: '#ffffff',
  zones: [
    {
      id: 'zone-original', templateId: TEMPLATE_ID, name: 'Original', widgetType: 'TEXT',
      x: 12, y: 40, width: 25, height: 20, zIndex: 1, sortOrder: 0,
      defaultConfig: { text: 'Original' }, sceneId: null,
    },
    {
      id: 'zone-other', templateId: TEMPLATE_ID, name: 'Other', widgetType: 'TEXT',
      x: 60, y: 40, width: 25, height: 20, zIndex: 2, sortOrder: 1,
      defaultConfig: { text: 'Other' }, sceneId: null,
    },
  ],
  scenes: [],
};

async function installApiMocks(page: Page) {
  const cors = (route: Route, respond: () => unknown) =>
    route.request().method() === 'OPTIONS'
      ? route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' })
      : respond();
  const okJson = (route: Route, body: unknown, status = 200) =>
    cors(route, () => route.fulfill({ status, contentType: 'application/json', headers: CORS_HEADERS, body: JSON.stringify(body) }));
  const empty = (route: Route) => cors(route, () => route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' }));

  // Broadest catch-alls FIRST (Playwright matches last-registered first).
  await page.route(/http:\/\/api\.invalid\/.*/, empty);
  await page.route('**/api/v1/**', empty);
  await page.route('**/auth/me', (route) => okJson(route, FAKE_USER));
  await page.route('**/tenants', (route) => okJson(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID, vertical: 'K12' }]));
  await page.route('**/tenants/accessible', (route) => okJson(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID }]));
  await page.route(`**/templates/${TEMPLATE_ID}`, (route) => okJson(route, TEMPLATE));
  await page.route(`**/templates/${TEMPLATE_ID}/**`, (route) => okJson(route, TEMPLATE));
  await page.route(`**/templates/${TEMPLATE_ID}/versions**`, (route) => okJson(route, []));
  await page.route('**/templates', (route) => okJson(route, [TEMPLATE]));
  await page.route('**/branding/me', (route) => okJson(route, {}));
  await page.route('**/screens', (route) => okJson(route, []));
  await page.route('**/playlists', (route) => okJson(route, []));
  await page.route('**/assets**', (route) => okJson(route, []));
}

async function openBuilder(page: Page) {
  await installApiMocks(page);
  await page.addInitScript(() => {
    try { localStorage.setItem('edu_cms_eula_accepted_v1.0', '1'); } catch { /* ignore */ }
  });
  await page.setViewportSize({ width: 1440, height: 900 }); // the builder sits behind a `lg:` wall
  await page.goto(`/${SCHOOL_ID}/templates/builder/${TEMPLATE_ID}`, { waitUntil: 'domcontentloaded' });
  await page.locator('[data-zone-id="zone-other"]').first().waitFor({ state: 'visible', timeout: 90_000 });
}

const canvasZone = (page: Page, id: string) => page.locator(`[data-template-canvas] [data-zone-id="${id}"]`);
const chrome = (page: Page, id: string) => page.locator(`[data-selection-chrome="${id}"]`);

async function selectOriginal(page: Page) {
  await openBuilder(page);
  await canvasZone(page, 'zone-original').click({ position: { x: 4, y: 4 } });
  await expect(chrome(page, 'zone-original')).toBeVisible();
}

async function pressEditingKeys(page: Page) {
  for (const k of ['Delete', 'Backspace', 'ArrowLeft', 'Control+d', 'Control+z', 'Control+v']) {
    await page.keyboard.press(k);
  }
}

async function expectBothZones(page: Page) {
  await expect(canvasZone(page, 'zone-original')).toHaveCount(1);
  await expect(canvasZone(page, 'zone-other')).toHaveCount(1);
  await expect(page.locator('[data-template-canvas] [data-zone-id]')).toHaveCount(2);
}

test.describe('builder — no design shortcut acts behind an overlay; Escape cancels a drag', () => {
  test.setTimeout(180_000); // a cold dev server compiles the builder route on first hit

  test('B15: Keyboard shortcuts dialog (Ctrl+/) — Delete keeps "Original"; Escape closes the dialog only', async ({ page }) => {
    await selectOriginal(page);
    await page.keyboard.press('Control+/');
    const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
    await expect(dialog).toBeVisible();
    await pressEditingKeys(page);
    await expectBothZones(page);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(chrome(page, 'zone-original')).toBeVisible(); // still selected
    // With the dialog closed, editing works again.
    await page.keyboard.press('Delete');
    await expect(canvasZone(page, 'zone-original')).toHaveCount(0);
  });

  test('B15: Version history — Delete keeps "Original"; Escape closes the panel only', async ({ page }) => {
    await selectOriginal(page);
    await page.getByTitle(/Version history/).click();
    const panel = page.getByRole('dialog', { name: 'Version history' });
    await expect(panel).toBeVisible();
    await pressEditingKeys(page);
    await expectBothZones(page);
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await expect(chrome(page, 'zone-original')).toBeVisible();
  });

  test('B15: right-click menu — Delete keeps "Original"; Escape closes the menu only', async ({ page }) => {
    await selectOriginal(page);
    await canvasZone(page, 'zone-original').click({ button: 'right' });
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    await pressEditingKeys(page);
    await expectBothZones(page);
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(chrome(page, 'zone-original')).toBeVisible();
  });

  test('Ctrl+S and Ctrl+Shift+S in Preview send nothing; after Preview closes the edit is still unsaved and Ctrl+S saves it', async ({ page }) => {
    const writes: Array<{ method: string; url: string; body: string | null; afterPreview: boolean }> = [];
    let previewClosed = false;
    page.on('request', (req) => {
      const m = req.method();
      if (m !== 'GET' && m !== 'OPTIONS' && /\/templates/.test(req.url())) {
        writes.push({ method: m, url: req.url(), body: req.postData(), afterPreview: previewClosed });
      }
    });
    await selectOriginal(page);
    // Move the heading right: 12 % → 13 %.
    await page.keyboard.press('ArrowRight');
    const saveButton = page.getByTitle('Save (Ctrl+S)');
    await expect(saveButton).toBeVisible();
    // Each Ctrl/Cmd+S that reaches the window: was the browser's own "save
    // page" prevented? Read once the event has finished dispatching — the
    // shell re-adds its listener on each render, so it may run after this one.
    await page.evaluate(() => {
      (window as any).__saveKeys = [];
      window.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
          setTimeout(() => (window as any).__saveKeys.push(e.defaultPrevented), 0);
        }
      });
    });

    // Open Preview from the keyboard.
    const previewButton = page.getByRole('button', { name: /fullscreen preview/i });
    await previewButton.focus();
    await page.keyboard.press('Enter');
    const preview = page.getByRole('dialog', { name: /^Preview:/ });
    await expect(preview).toBeVisible();
    await page.keyboard.press('Control+s');
    await page.keyboard.press('Control+Shift+S');
    await expect.poll(() => page.evaluate(() => (window as any).__saveKeys.length)).toBe(2);
    expect(await page.evaluate(() => (window as any).__saveKeys)).toEqual([true, true]);
    await expect(page.getByRole('dialog', { name: /save as copy/i })).toHaveCount(0);

    // Close Preview: focus goes back to the Preview button, the edit is still unsaved.
    await page.keyboard.press('Escape');
    await expect(preview).toHaveCount(0);
    previewClosed = true;
    await expect(page.locator('[data-template-canvas] [data-zone-id="zone-original"]')).toHaveCount(1);
    await expect(previewButton).toBeFocused();
    await expect(saveButton).toBeVisible();

    // Save works: exactly one write, after Preview, holding 13 %.
    const saved = page.waitForRequest((r) => r.method() === 'PUT' && r.url().includes(`/templates/${TEMPLATE_ID}/document`));
    await page.keyboard.press('Control+s');
    await saved;
    expect(writes.map((w) => `${w.method} ${new URL(w.url).pathname} ${w.afterPreview ? 'after' : 'DURING'}`))
      .toEqual([`PUT /api/v1/templates/${TEMPLATE_ID}/document after`]);
    const zones = (JSON.parse(writes[0].body || '{}').zones || []) as Array<{ name: string; x: number }>;
    expect(zones.find((z) => z.name === 'Original')?.x).toBe(13);
  });

  test('B20: Escape while dragging puts the widget back; the release does nothing', async ({ page }) => {
    await selectOriginal(page);
    const zone = canvasZone(page, 'zone-original');
    const before = (await zone.boundingBox())!;
    const canvas = (await page.locator('[data-template-canvas]').first().boundingBox())!;
    const sx = before.x + before.width / 2; const sy = before.y + before.height / 2;
    await page.mouse.move(sx, sy);
    await page.mouse.down();
    await page.mouse.move(sx + 20, sy, { steps: 4 });
    await page.mouse.move(sx + canvas.width * 0.13, sy, { steps: 6 });
    const during = (await zone.boundingBox())!;
    expect(during.x - before.x).toBeGreaterThan(canvas.width * 0.08); // it really moved
    await page.keyboard.press('Escape');
    await page.mouse.move(sx + canvas.width * 0.2, sy + 30, { steps: 3 });
    await page.mouse.up();
    const after = (await zone.boundingBox())!;
    expect(Math.abs(after.x - before.x)).toBeLessThan(1.5);
    expect(Math.abs(after.y - before.y)).toBeLessThan(1.5);
    await expect(chrome(page, 'zone-original')).toBeVisible(); // Escape did not also deselect
    // Nothing to undo from the cancelled drag: Ctrl+Z leaves it in place.
    await page.keyboard.press('Control+z');
    const afterUndo = (await zone.boundingBox())!;
    expect(Math.abs(afterUndo.x - before.x)).toBeLessThan(1.5);
  });
});
