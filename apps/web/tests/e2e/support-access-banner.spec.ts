/**
 * The 'VenueOS support has access' notice is a line across the top of the page:
 * the page under it stays usable on a phone and on a desktop. Every API call is
 * mocked (helpers/settings-mock.ts).
 */
import { test, expect } from '@playwright/test';
import { E2E_ORIGIN } from './helpers/e2e-origin';
import { installMocks } from './helpers/settings-mock';
import { personaFromId } from './helpers/settings-personas';

const grant = {
  id: 'g-live', kind: 'CUSTOMER_INVITE', status: 'ACTIVE', active: true, reason: null, note: null, scopeTenantIds: [],
  requestedDurationMinutes: 60, requestedByEmail: 'support@venue-os.app', decidedByEmail: null, revokedByEmail: null,
  createdAt: null, decidedAt: null, startsAt: null, expiresAt: '2099-01-01T12:00:00.000Z', revokedAt: null,
};

for (const [name, viewport] of [['phone', { width: 393, height: 852 }], ['desktop', { width: 1325, height: 758 }]] as const) {
  test(`${name}: the support notice is one line above the page`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const persona = personaFromId('k12-org');
    await installMocks(page, persona);
    await page.route(/\/api\/v1\/support-access$/, (route) =>
      route.request().method() !== 'GET'
        ? route.fallback()
        : route.fulfill({
            headers: { 'Access-Control-Allow-Origin': E2E_ORIGIN, 'Access-Control-Allow-Credentials': 'true' },
            json: { tenantId: persona.tenant.id, active: { ...grant, tenantId: persona.tenant.id }, pending: [], history: [], locations: [], canDecide: true },
          }),
    );
    await page.goto(`/${persona.tenant.slug}/settings`);

    const notice = page.getByTestId('support-access-banner');
    await expect(notice).toBeVisible();
    await expect(page.getByTestId('settings-shell')).toBeVisible();
    const line = (await notice.boundingBox())!;
    const main = (await page.locator('#main-content').boundingBox())!;
    expect(line.height, 'the notice is a line, not a column').toBeLessThan(viewport.height / 4);
    expect(line.y + line.height, 'the page starts under the notice').toBeLessThanOrEqual(main.y + 1);
    expect(Math.abs(line.width - main.width), 'as wide as the page').toBeLessThanOrEqual(1);
    expect(main.width, 'the page keeps its width').toBeGreaterThan(viewport.width * 0.7);
    if (process.env.SUPPORT_BANNER_SHOT) await page.screenshot({ path: `${process.env.SUPPORT_BANNER_SHOT}-${name}-${test.info().project.name}.png` });
  });
}
