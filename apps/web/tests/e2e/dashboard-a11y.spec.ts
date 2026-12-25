/**
 * Dashboard accessibility on the real Screens page, every API call mocked.
 *
 * Proves, in Chromium AND WebKit:
 *   1. small text reads at WCAG AA contrast (axe `color-contrast`) on the
 *      desktop table and the phone cards;
 *   2. the tab is titled for the page and the organisation, and the page has
 *      exactly one main landmark;
 *   3. in forced-colors mode the current sidebar page and the chosen view
 *      segment keep a visible outline (Chromium: WebKit has no forced-colors
 *      emulation);
 *   4. on a phone the hidden sidebar is out of the tab order and no control
 *      sits inside another (axe `aria-hidden-focus`, `nested-interactive`);
 *   5. on a phone the top-bar bell is a 44 px target and "Report a problem"
 *      is drawn under the list, not floating over the row actions.
 */
import { test, expect, type Page } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';
import { emptyDistrictReadiness, emptyScreenEvents, screenEventsScreenId } from '../fixtures/api-contract';

const SCHOOL = 'a11y-test-school';
const USER = { id: 'a11y-user', email: 'operator@example.test', role: 'SCHOOL_ADMIN', tenantId: SCHOOL, canTriggerPanic: false };
const groups = [
  { id: 'g-lobby', tenantId: SCHOOL, name: 'Lobby', address: null },
  { id: 'g-gym', tenantId: SCHOOL, name: 'Gym', address: null },
];
const now = new Date().toISOString();
const screen = (id: string, name: string, group: typeof groups[number] | null, status = 'ONLINE') => ({
  id, name, tenantId: SCHOOL, status, screenGroupId: group?.id ?? null, screenGroup: group,
  hardwareModel: 'Test LCD', resolution: '1920x1080', lastPingAt: now, renderHealth: 'OK', renderStale: false,
  lastRenderedAt: now, lastRenderedHash: 'idle:no-content', pushChannel: 'live', authState: 'PROVEN',
});
const screens = [
  screen('s-lobby-1', 'Lobby Left', groups[0]),
  screen('s-lobby-2', 'Lobby Right', groups[0]),
  screen('s-gym-1', 'Gym Scoreboard', groups[1]),
  screen('s-front', 'Front Desk', null),
];

async function open(page: Page, width: number) {
  await page.route('**/api/v1/**', async (route) => {
    const req = route.request();
    const headers = {
      'Access-Control-Allow-Origin': new URL(page.url() || 'http://localhost').origin,
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with',
      'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
    };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers, body: '' });
    const apiPath = new URL(req.url()).pathname.replace('/api/v1', '');
    let body: unknown = [];
    if (apiPath === '/auth/me') body = USER;
    if (apiPath === '/tenants') body = { id: SCHOOL, name: 'A11y Test School', vertical: 'EDU' };
    if (apiPath === '/tenants/accessible') body = { current: SCHOOL, tenants: [{ id: SCHOOL, slug: SCHOOL, name: 'A11y Test School' }] };
    if (apiPath === '/branding/me') body = { displayName: 'A11y Test School', primaryColor: '#4f46e5' };
    if (apiPath === '/screens') body = screens;
    if (apiPath === '/screen-groups') body = groups;
    if (apiPath === '/emergency/readiness/district') body = emptyDistrictReadiness();
    const eventsScreen = screenEventsScreenId(apiPath);
    if (eventsScreen) body = emptyScreenEvents(eventsScreen);
    return route.fulfill({ status: 200, contentType: 'application/json', headers, body: JSON.stringify(body) });
  });
  await page.route('**/api/build-info', (route) => route.fulfill({ contentType: 'application/json', body: '{}' }));
  await page.addInitScript((user) => {
    localStorage.setItem('edu_cms_eula_accepted_v1.0', '1');
    const b64 = (v: unknown) => btoa(JSON.stringify(v)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
    sessionStorage.setItem('edu_cms_token', `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: user.id, tenantId: user.tenantId, role: user.role, exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`);
    sessionStorage.setItem('edu_cms_user', JSON.stringify(user));
  }, USER);
  await page.setViewportSize({ width, height: width < 768 ? 844 : 1000 });
  await page.goto(`/${SCHOOL}/screens`, { waitUntil: 'domcontentloaded' });
}

const summarize = (violations: { id: string; nodes: { html: string }[] }[]) =>
  violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 120)).join(' | ')}`);

test('desktop: AA contrast on the table, a page title, one main landmark', async ({ page }) => {
  test.setTimeout(120_000);
  await open(page, 1325);
  const table = page.getByTestId('screens-desktop');
  await expect(table.getByText('Lobby Left')).toBeVisible({ timeout: 90_000 });

  const contrast = await new AxeBuilder({ page }).include('[data-testid="screens-desktop"]').withRules(['color-contrast']).analyze();
  expect(summarize(contrast.violations)).toEqual([]);

  await expect(page).toHaveTitle('Screens · A11y Test School · VenueOS');
  expect(await page.locator('main, [role="main"]').count()).toBe(1);
  const landmarks = await new AxeBuilder({ page }).withRules(['landmark-no-duplicate-main', 'landmark-main-is-top-level', 'document-title']).analyze();
  expect(summarize(landmarks.violations)).toEqual([]);
});

test('forced colors: the current page and the chosen view keep a visible outline', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'WebKit has no forced-colors emulation');
  test.setTimeout(120_000);
  await open(page, 1325);
  await expect(page.getByTestId('screens-desktop').getByText('Lobby Left')).toBeVisible({ timeout: 90_000 });
  await page.emulateMedia({ forcedColors: 'active' });
  const outline = (el: Element) => getComputedStyle(el).outlineStyle;
  const nav = page.getByRole('complementary');
  await expect(nav.getByRole('link', { name: 'Screens' })).toHaveAttribute('aria-current', 'page');
  expect(await nav.getByRole('link', { name: 'Screens' }).evaluate(outline)).toBe('solid');
  expect(await nav.getByRole('link', { name: 'Dashboard' }).evaluate(outline)).not.toBe('solid');
  const view = page.getByTestId('screens-view-switch');
  expect(await view.getByRole('radio', { checked: true }).first().evaluate(outline)).toBe('solid');
  expect(await view.getByRole('radio', { checked: false }).first().evaluate(outline)).not.toBe('solid');
});

test('iPhone: hidden sidebar out of reach, no nested controls, AA contrast, 44 px bell, report button under the list', async ({ page }) => {
  test.setTimeout(120_000);
  await open(page, 390);
  const groupToggle = page.getByRole('button', { name: /Lobby/ }).first();
  await expect(groupToggle).toBeVisible({ timeout: 90_000 });
  const card = page.getByTestId('mobile-screen-open').first();
  if (!(await card.isVisible())) await groupToggle.click();
  await expect(page.getByTestId('mobile-screen-open').first()).toBeVisible();

  const aside = page.locator('aside');
  await expect(aside).toHaveAttribute('aria-hidden', 'true');
  await expect(aside).toHaveAttribute('inert', '');

  const rules = await new AxeBuilder({ page }).withRules(['aria-hidden-focus', 'nested-interactive']).analyze();
  expect(summarize(rules.violations)).toEqual([]);
  const contrast = await new AxeBuilder({ page }).include('#main-content ul').withRules(['color-contrast']).analyze();
  expect(summarize(contrast.violations)).toEqual([]);

  const bell = await page.getByRole('button', { name: /Notifications/ }).first().boundingBox();
  expect(bell && Math.min(bell.width, bell.height)).toBeGreaterThanOrEqual(44);

  const slot = page.getByTestId('screens-report-slot');
  await expect(slot.getByTestId('bug-reporter-inline')).toBeVisible();
  await expect(page.getByTestId('bug-reporter-fab')).toHaveCount(0);
});
