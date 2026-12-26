/**
 * A restaurant's first day on the branding page and the template preview
 * (first-customer walk, 2026-12-26), in both engines:
 *  - with no brand saved, "Update branding" already has the logo file field and
 *    the color pickers, and saving uses the hand-made endpoint;
 *  - a hand-made brand never shows `manual://admin`, a confidence or a claim
 *    about a website;
 *  - the live preview stays inside the window at 1325, 1100 and 390 wide;
 *  - the preview's sample words are a restaurant's;
 *  - Portrait chosen in a template preview is what "Use this template" opens.
 *
 * Every API call is mocked (helpers/settings-mock.ts). Set `BRANDING_SHOTS=<dir>`
 * to also save pictures.
 */
import { test, expect, type Page, type Route } from '@playwright/test';
import { installMocks } from './helpers/settings-mock';
import { personaFromId } from './helpers/settings-personas';
import { E2E_ORIGIN } from './helpers/e2e-origin';

const SHOTS = process.env.BRANDING_SHOTS;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jWZkAAAAASUVORK5CYII=', 'base64');
const HEADERS = {
  'Access-Control-Allow-Origin': E2E_ORIGIN,
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with,x-tenant-id,sentry-trace,baggage',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
};
const answer = (route: Route, body: unknown) =>
  route.request().method() === 'OPTIONS'
    ? route.fulfill({ status: 204, headers: HEADERS, body: '' })
    : route.fulfill({ status: 200, headers: HEADERS, contentType: 'application/json', body: JSON.stringify(body) });

const persona = personaFromId('restaurant-single');

const handMade = {
  id: 'brand-1', tenantId: persona.tenant.id, displayName: 'Harbor Grill', tagline: null, logoUrl: null, logoSvgInline: null,
  palette: { primary: '#b91c1c', accent: '#0f766e' }, fontHeading: null, fontBody: null,
  sourceUrl: 'manual://admin', scrapedAt: '2026-12-26T00:00:00.000Z', appearanceMode: 'branded',
};

async function openBranding(page: Page, brand: unknown, width: number, height: number) {
  await installMocks(page, persona);
  await page.route('http://api.invalid/api/v1/branding/me', (r) => answer(r, brand));
  await page.route('http://api.invalid/api/v1/branding/derive-palette', (r) => answer(r, { primary: '#1d4ed8', accent: '#0f766e' }));
  await page.route('http://api.invalid/api/v1/branding/me/manual', (r) => answer(r, { ok: true, branding: handMade }));
  await page.setViewportSize({ width, height });
  await page.goto(`/${persona.tenant.slug}/settings/branding`);
  const opener = page.locator('[aria-controls="brand-logo-editor"]');
  await opener.click();
  await expect(page.locator('#brand-logo-editor')).toBeVisible();
}

const editor = (page: Page) => page.locator('#brand-logo-editor');
const shot = async (page: Page, name: string, browserName: string) => {
  if (!SHOTS) return;
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/${browserName}-${name}.png` });
};

test.describe('branding, first day', () => {
  test.setTimeout(120_000);

  test('no brand yet: upload a logo and save it without scanning a website', async ({ page, browserName }) => {
    await openBranding(page, null, 1325, 758);
    const file = editor(page).locator('input[type="file"]');
    await expect(file).toHaveCount(1);
    await expect(editor(page).locator('input[type="color"]')).toHaveCount(2);
    await file.setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: PNG });
    await expect(editor(page).getByAltText('Your logo')).toBeVisible();
    await editor(page).getByTestId('brand-live-preview').scrollIntoViewIfNeeded();
    await shot(page, 'a-no-brand-1325', browserName);
    await editor(page).locator('input[type="color"]').first().scrollIntoViewIfNeeded();
    await shot(page, 'a-no-brand-controls-1325', browserName);
    const sent = page.waitForRequest((r) => r.url().endsWith('/branding/me/manual') && r.method() === 'POST');
    await editor(page).getByRole('button', { name: 'Adopt branding' }).click();
    expect((await sent).postDataJSON().logoDataUrl).toContain('data:image/png;base64,');
  });

  test('a hand-made brand shows nothing about a website, and restaurant sample words', async ({ page, browserName }) => {
    await openBranding(page, handMade, 1325, 758);
    await expect(editor(page).getByLabel('Your website address')).toHaveValue('');
    await expect(editor(page)).not.toContainText('manual://');
    await expect(editor(page)).not.toContainText('How sure we are');
    await expect(editor(page)).not.toContainText('block automatic scans');
    const preview = editor(page).getByTestId('brand-live-preview');
    await expect(preview).toContainText('Dining Room');
    await expect(preview).not.toContainText(/Cafeteria|Gym Entry|Emergency drills/);
    await preview.scrollIntoViewIfNeeded();
    await shot(page, 'b-hand-made-1325', browserName);
  });

  for (const [width, height] of [[1325, 758], [1100, 758], [390, 844]] as const) {
    test(`the live preview stays inside a ${width} wide window`, async ({ page, browserName }) => {
      await openBranding(page, handMade, width, height);
      const preview = editor(page).getByTestId('brand-live-preview');
      await preview.scrollIntoViewIfNeeded();
      await shot(page, `c-preview-${width}`, browserName);
      await expect.poll(async () => {
        const box = (await preview.boundingBox())!;
        // Also inside the column it sits in, not only inside the window.
        const column = (await editor(page).boundingBox())!;
        return Math.max(box.x + box.width - width, box.x + box.width - (column.x + column.width));
      }).toBeLessThanOrEqual(1);
      const overflow = await page.evaluate(() => {
        const wide: number[] = [document.documentElement.scrollWidth - document.documentElement.clientWidth];
        for (let el = document.querySelector('#brand-logo-editor') as HTMLElement | null; el; el = el.parentElement) {
          if (getComputedStyle(el).overflowX !== 'visible') wide.push(el.scrollWidth - el.clientWidth);
        }
        return Math.max(...wide);
      });
      expect(overflow).toBeLessThanOrEqual(1);
    });
  }
});

const board = (id: string, orientation: 'LANDSCAPE' | 'PORTRAIT') => ({
  id, name: 'Counter Menu, The Pass', category: 'MENU', orientation, isSystem: true, status: 'ACTIVE',
  screenWidth: orientation === 'PORTRAIT' ? 1080 : 1920, screenHeight: orientation === 'PORTRAIT' ? 1920 : 1080,
  bgColor: '#111827', zones: [], scenes: [],
});

test('Portrait chosen in the preview is the board "Use this template" opens', async ({ page, browserName }) => {
  test.setTimeout(120_000);
  await installMocks(page, persona);
  const boards = [board('preset-pass', 'LANDSCAPE'), board('preset-pass-portrait', 'PORTRAIT')];
  await page.route(/api\.invalid\/api\/v1\/templates(\?.*)?$/, (r) => answer(r, boards));
  await page.route(/api\.invalid\/api\/v1\/templates\/preset-pass(-portrait)?(\?.*)?$/, (r) =>
    answer(r, r.request().url().includes('portrait') ? boards[1] : boards[0]));
  await page.setViewportSize({ width: 1325, height: 758 });
  await page.goto(`/${persona.tenant.slug}/templates`);
  await page.getByRole('button', { name: /Counter Menu, The Pass/ }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Portrait' }).click();
  await expect(dialog).toContainText('1080×1920');
  await shot(page, 'e-preview-portrait-1325', browserName);
  await dialog.getByRole('button', { name: /Use this template/ }).click();
  await expect(page).toHaveURL(/templates\/builder\/preset-pass-portrait$/);
});
