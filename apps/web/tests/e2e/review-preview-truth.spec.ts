/**
 * TEMPLATE EDITOR — three owner-reported bugs (2026-12-12), in a real browser.
 * Run it in Chromium AND WebKit (`--project=chromium`, `--project=webkit`).
 *
 * 1. Preview did not match a touch-off screen: Touch off, two pages — the
 *    player moves from Home ("Admission") to Events ("Concert") after 8 s;
 *    Preview stayed on Home and invited taps.
 * 2. Review missed Parking and Directions, two pages that only link to each
 *    other and that no page reachable from the start opens.
 * 3. Review said nothing about a Button list row ("Find food") that opens
 *    nothing.
 *
 * The API is mocked as in builder-preview-rotation.spec.ts.
 *   E2E_BASE=http://localhost:3111 npx playwright test -c playwright.sandbox.config.ts \
 *     tests/e2e/review-preview-truth.spec.ts --project=webkit --workers=1 --trace off
 */
import { test, expect, type Page, type Route } from '@playwright/test';
import { E2E_ORIGIN } from './helpers/e2e-origin';

const SCHOOL_ID = 'e2e-school';
const ORIGIN = E2E_ORIGIN;
const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': ORIGIN,
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with',
};
const FAKE_USER = { id: 'u1', email: 'e2e@example.com', role: 'SCHOOL_ADMIN', tenantId: SCHOOL_ID, canTriggerPanic: false };

const scene = (templateId: string, id: string, name: string, sortOrder: number, isDefault = false) =>
  ({ id, templateId, name, sortOrder, isDefault });
const textZone = (templateId: string, id: string, sceneId: string | null, text: string, over: Record<string, unknown> = {}) => ({
  id, templateId, name: id, widgetType: 'TEXT', x: 10, y: 10, width: 40, height: 20, zIndex: 1, sortOrder: 0,
  defaultConfig: { content: text }, sceneId, ...over,
});

// Bug 1: Touch OFF, two pages. "To events" is linked text on Home.
const TOUCH_OFF_ID = 'e2e-touch-off-two-pages';
const TOUCH_OFF = {
  id: TOUCH_OFF_ID, name: 'Touch off two pages', tenantId: SCHOOL_ID, isSystem: false,
  screenWidth: 1920, screenHeight: 1080, bgColor: '#ffffff', isTouchEnabled: false,
  scenes: [scene(TOUCH_OFF_ID, 'home', 'Home', 0, true), scene(TOUCH_OFF_ID, 'events', 'Events', 1)],
  zones: [
    textZone(TOUCH_OFF_ID, 'z-admission', 'home', 'Admission'),
    textZone(TOUCH_OFF_ID, 'z-link', 'home', 'To events', { y: 60, touchAction: { type: 'goto-scene', target: 'events' } }),
    textZone(TOUCH_OFF_ID, 'z-concert', 'events', 'Concert'),
  ],
};

// Bugs 2 and 3: Touch ON. Home ↔ Events; Parking ↔ Directions only.
// A Button list on Home: "See music" → Events, "Find food" → nothing.
const TOUCH_ON_ID = 'e2e-touch-on-review';
const button = (id: string, sceneId: string, target: string, y = 70) => ({
  id, templateId: TOUCH_ON_ID, name: id, widgetType: 'TOUCH_BUTTON', x: 10, y, width: 20, height: 15, zIndex: 2, sortOrder: 1,
  defaultConfig: { label: id }, sceneId, touchAction: { type: 'goto-scene', target },
});
const touchOn = (extra: unknown[] = []) => ({
  id: TOUCH_ON_ID, name: 'Touch on review', tenantId: SCHOOL_ID, isSystem: false,
  screenWidth: 1920, screenHeight: 1080, bgColor: '#ffffff', isTouchEnabled: true,
  scenes: [
    scene(TOUCH_ON_ID, 'home', 'Home', 0, true), scene(TOUCH_ON_ID, 'events', 'Events', 1),
    scene(TOUCH_ON_ID, 'parking', 'Parking', 2), scene(TOUCH_ON_ID, 'directions', 'Directions', 3),
  ],
  zones: [
    {
      id: 'z-menu', templateId: TOUCH_ON_ID, name: 'Main menu', widgetType: 'TOUCH_MENU', x: 50, y: 10, width: 30, height: 40, zIndex: 3, sortOrder: 2,
      defaultConfig: { buttons: [{ label: 'See music', goToPage: 'events' }, { label: 'Find food' }] }, sceneId: 'home',
    },
    button('Back home', 'events', 'home'),
    button('To directions', 'parking', 'directions'),
    button('To parking', 'directions', 'parking'),
    ...extra,
  ],
});

async function openBuilder(page: Page, template: Record<string, unknown>, firstZone: string) {
  const id = String(template.id);
  const cors = (route: Route, respond: () => unknown) =>
    route.request().method() === 'OPTIONS' ? route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' }) : respond();
  const okJson = (route: Route, body: unknown, status = 200) =>
    cors(route, () => route.fulfill({ status, contentType: 'application/json', headers: CORS_HEADERS, body: JSON.stringify(body) }));
  const empty = (route: Route) => cors(route, () => route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' }));
  await page.route(/http:\/\/api\.invalid\/.*/, empty);
  await page.route('**/api/v1/**', empty);
  await page.route('**/auth/me', (route) => okJson(route, FAKE_USER));
  await page.route('**/tenants', (route) => okJson(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID, vertical: 'K12' }]));
  await page.route('**/tenants/accessible', (route) => okJson(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID }]));
  await page.route(`**/templates/${id}`, (route) => okJson(route, template));
  await page.route(`**/templates/${id}/scenes`, (route) => okJson(route, template.scenes));
  await page.route(`**/templates/${id}/**`, (route) => okJson(route, template));
  await page.route('**/templates', (route) => okJson(route, [template]));
  await page.route('**/branding/me', (route) => okJson(route, {}));
  await page.route('**/screens', (route) => okJson(route, []));
  await page.route('**/playlists', (route) => okJson(route, []));
  await page.route('**/assets**', (route) => okJson(route, []));
  await page.addInitScript(() => {
    try { localStorage.setItem('edu_cms_eula_accepted_v1.0', '1'); } catch { /* ignore */ }
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/${SCHOOL_ID}/templates/builder/${id}`, { waitUntil: 'domcontentloaded' });
  await page.locator(`[data-zone-id="${firstZone}"]`).first().waitFor({ state: 'visible', timeout: 90_000 });
}

async function openReview(page: Page) {
  await page.getByRole('tab', { name: 'Review', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Review' })).toBeVisible();
}

test.describe('template editor — Preview and Review tell the truth', () => {
  test.setTimeout(180_000); // a cold dev server compiles the builder route on first hit

  test('touch off: Preview plays the pages in turn like the player, and says what taps do', async ({ page }) => {
    await openBuilder(page, TOUCH_OFF, 'z-admission');
    await page.getByRole('button', { name: /fullscreen preview/i }).click();
    const preview = page.getByRole('dialog', { name: /^Preview:/ });
    await expect(preview.getByText('Admission', { exact: true })).toBeVisible();
    // Not a tap-to-test Preview: no "Tap the buttons" invitation.
    await expect(preview.getByText(/Tap the buttons/)).toHaveCount(0);
    await expect(preview.locator('[data-preview-mode="playback"]')).toBeVisible();
    await expect(preview.locator('[data-preview-taps-note]')).toContainText('until the next page turn');

    // The player moves to Events after 8 s; so does Preview.
    await expect(preview.getByText('Concert', { exact: true })).toBeVisible({ timeout: 10_000 });
    await expect(preview.getByText('Admission', { exact: true })).toHaveCount(0);
    await expect(preview.locator('[data-preview-page-name]')).toHaveText('Events');
    // …and back to Home 8 s later: the rotation loops.
    await expect(preview.getByText('Admission', { exact: true })).toBeVisible({ timeout: 10_000 });

    // The editor's own page control is labelled as such and pauses playback.
    const picker = preview.locator('[data-preview-editor-page]');
    await expect(picker).toHaveAccessibleName(/editor control/i);
    await picker.selectOption('events');
    await expect(preview.getByText('Concert', { exact: true })).toBeVisible();
    await expect(preview.locator('[data-preview-play]')).toContainText(/Paused/);
    await page.waitForTimeout(9_000);
    await expect(preview.getByText('Concert', { exact: true })).toBeVisible();

    // "Play like the screen" starts again on the start page.
    await preview.locator('[data-preview-play]').click();
    await expect(preview.getByText('Admission', { exact: true })).toBeVisible();

    // The player follows a tap on linked text even with Touch off (its tap
    // handler and page listener are not gated on Touch); Preview does too.
    await preview.getByText('To events', { exact: true }).click();
    await expect(preview.getByText('Concert', { exact: true })).toBeVisible();
    await expect(preview.locator('[data-preview-page-name]')).toHaveText('Events');
    // As on the player, the next turn continues from the page on the glass:
    // after Events comes Home.
    await expect(preview.getByText('Admission', { exact: true })).toBeVisible({ timeout: 10_000 });
    await expect(preview.locator('[data-preview-page-name]')).toHaveText('Home');
  });

  test('touch on: Review flags pages that only link to each other', async ({ page }) => {
    await openBuilder(page, touchOn(), 'z-menu');
    await openReview(page);
    await expect(page.getByText('Visitors can’t reach: Parking')).toBeVisible();
    await expect(page.getByText('Visitors can’t reach: Directions')).toBeVisible();
    await expect(page.getByText(/reach: Events/)).toHaveCount(0);
  });

  test('touch on: Home links to Parking — no page is unreachable', async ({ page }) => {
    await openBuilder(page, touchOn([button('To parking from home', 'home', 'parking', 80)]), 'z-menu');
    await openReview(page);
    await expect(page.getByText('Row does nothing: Main menu › Find food')).toBeVisible();
    await expect(page.getByText(/Visitors can’t reach/)).toHaveCount(0);
  });

  test('touch on: Review names the Button list row that opens nothing', async ({ page }) => {
    await openBuilder(page, touchOn(), 'z-menu');
    await openReview(page);
    await expect(page.getByText('Row does nothing: Main menu › Find food')).toBeVisible();
    await expect(page.getByText(/Row does nothing: Main menu › See music/)).toHaveCount(0);

    // Marking the row "Just a label" in its row editor clears the warning.
    await page.locator('[data-template-canvas] [data-zone-id="z-menu"]').first().click();
    await page.getByRole('tab', { name: 'Properties', exact: true }).click();
    await page.getByRole('checkbox', { name: /2 Just a label/ }).check();
    await openReview(page);
    await expect(page.getByText(/Row does nothing/)).toHaveCount(0);
  });
});
