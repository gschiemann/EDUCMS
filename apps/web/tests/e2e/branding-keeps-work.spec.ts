/**
 * The brand editor in both engines:
 *  - opened from getting started it shows the saved brand, and a new logo alone
 *    leaves name, tagline and colors as they are;
 *  - Adopt pressed right after picking a color saves that color;
 *  - a second scan that fails keeps the first draft and names the address.
 *
 * Every API call is mocked. Set `BRANDING_SHOTS=<dir>` to also save pictures.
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
const answer = (route: Route, body: unknown, status = 200) =>
  route.request().method() === 'OPTIONS'
    ? route.fulfill({ status: 204, headers: HEADERS, body: '' })
    : route.fulfill({ status, headers: HEADERS, contentType: 'application/json', body: JSON.stringify(body) });

const persona = personaFromId('restaurant-single');
const brand = {
  id: 'brand-1', tenantId: persona.tenant.id, displayName: 'Harbor Grill', tagline: 'By the water', logoUrl: null,
  logoSvgInline: null, palette: { primary: '#0f766e', accent: '#f59e0b' }, fontHeading: null, fontBody: null,
  sourceUrl: 'manual://admin', scrapedAt: '2026-12-26T00:00:00.000Z', appearanceMode: 'branded',
};
const scan = {
  sourceUrl: 'https://harbor.example/', finalUrl: 'https://harbor.example/', displayName: 'Harbor Grill', tagline: 'Fresh daily',
  logos: [], favicon: null, ogImage: null, colors: [], palette: { primary: '#1d4ed8', accent: '#0f766e' },
  fonts: { heading: null, body: null, all: [] }, fontsCssUrl: null, heroImages: [],
  confidence: { logo: 0.6, palette: 0.8, fonts: 0.4, displayName: 0.9, overall: 0.7 }, warnings: [],
  scrapedAt: '2026-12-26T00:00:00.000Z', durationMs: 900,
};

async function openOnboarding(page: Page, width: number, height: number) {
  await installMocks(page, persona);
  await page.route('http://api.invalid/api/v1/branding/me', (r) => answer(r, brand));
  await page.route('http://api.invalid/api/v1/branding/derive-palette', async (r) => {
    const body = r.request().method() === 'POST' ? r.request().postDataJSON() : {};
    // Slower than a person's next press.
    await new Promise((done) => setTimeout(done, 600));
    await answer(r, { primary: body.primaryHex, accent: body.accentHex });
  });
  await page.route('http://api.invalid/api/v1/branding/me/manual', (r) => answer(r, { ok: true, branding: brand }));
  await page.route('http://api.invalid/api/v1/branding/adopt', (r) => answer(r, { ok: true, branding: brand }));
  await page.route('http://api.invalid/api/v1/branding/scrape', (r) =>
    r.request().method() === 'POST' && r.request().postData()?.includes('broken')
      ? answer(r, { message: 'That site refused the request.' }, 400)
      : answer(r, scan));
  await page.setViewportSize({ width, height });
  await page.goto('/onboarding/branding');
  await expect(page.getByPlaceholder('Display name')).toHaveValue('Harbor Grill', { timeout: 30_000 });
}

const shot = async (page: Page, name: string, browserName: string) => {
  if (!SHOTS) return;
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/${browserName}-${name}.png` });
};
const primary = (page: Page) => page.locator('input[type="color"]').first();
const adopt = (page: Page) => page.getByRole('button', { name: 'Adopt branding' }).filter({ visible: true }).first();
const posted = (page: Page, path: string) =>
  page.waitForRequest((r) => r.url().endsWith(path) && r.method() === 'POST');

test.describe('the brand editor keeps work', () => {
  test.setTimeout(120_000);

  test('a logo alone leaves the saved name, tagline and colors', async ({ page, browserName }) => {
    for (const [width, height] of [[1325, 758], [390, 844]] as const) {
      await openOnboarding(page, width, height);
      await expect(primary(page)).toHaveValue('#0f766e');
      await shot(page, `4-existing-brand-${width}`, browserName);
    }
    await page.locator('input[type="file"]').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: PNG });
    await expect(page.getByAltText('Your logo')).toBeVisible();
    const request = posted(page, '/branding/me/manual');
    await adopt(page).click();
    const body = (await request).postDataJSON();
    expect(body).toMatchObject({ primaryHex: '#0f766e', accentHex: '#f59e0b' });
    expect(body).not.toHaveProperty('displayName');
    expect(body).not.toHaveProperty('tagline');
  });

  test('Adopt pressed at once saves the color just picked, after a scan too', async ({ page, browserName }) => {
    await openOnboarding(page, 1325, 758);
    const address = page.getByLabel('Your website address');
    await address.fill('harbor.example');
    await address.press('Enter');
    await expect(primary(page)).toHaveValue('#1d4ed8');
    await address.fill('broken.example');
    await address.press('Enter');
    await expect(page.getByText(/We could not scan https:\/\/broken\.example/)).toBeVisible();
    await expect(primary(page)).toHaveValue('#1d4ed8');
    await shot(page, '12-failed-scan-1325', browserName);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByText(/We could not scan/).evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await shot(page, '12-failed-scan-390', browserName);
    await primary(page).fill('#b91c1c');
    const request = posted(page, '/branding/adopt');
    await adopt(page).click();
    const body = (await request).postDataJSON();
    expect(body.palette.primary).toBe('#b91c1c');
    expect(body.sourceUrl).toBe('https://harbor.example/');
  });
});
