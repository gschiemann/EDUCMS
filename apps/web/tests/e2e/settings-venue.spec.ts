/**
 * Settings for a sports venue (customer type SPORTS), from the outside, in
 * both engines (2026-12-05).
 *
 * Until this spec the venue paths of the customer-type fit were covered by
 * jest only. What it pins, against a school and a restaurant for contrast:
 *   - the privacy tab is named for a venue ("Athlete and minor privacy"), on
 *     a desktop in the rail and on a phone in the page select;
 *   - the privacy page reads venue wording, has no FERPA link, and notes
 *     under the school-worded statement that it was written for schools;
 *   - Connections lists Live video right after "All", and has a
 *     "Scoreboard and sports data" section that opens Sports;
 *   - Settings search answers "scoreboard".
 *   - the old /settings/monetize address lands on the line in Connections that
 *     says sponsor and ad tools are not available yet.
 *
 * Every API call is mocked (helpers/settings-mock.ts); nothing here can reach
 * a real account, and the mock refuses every alert action.
 */
import { test, expect, devices, type Page } from '@playwright/test';
import { installMocks, type MockLog } from './helpers/settings-mock';
import { personaFromId } from './helpers/settings-personas';

const { defaultBrowserType: _engine, ...IPHONE_15 } = devices['iPhone 15'];
void _engine;

async function signIn(page: Page, id: string): Promise<{ log: MockLog; schoolId: string }> {
  const persona = personaFromId(id);
  const log = await installMocks(page, persona);
  return { log, schoolId: persona.tenant.slug };
}

async function settled(page: Page) {
  await expect(page.getByTestId('settings-shell')).toBeVisible();
  await expect(page.getByTestId('settings-content').locator('[aria-busy="true"]')).toHaveCount(0);
}

/**
 * The names of the pages listed under one area in the rail, in order.
 * 2026-12-11: the rail lists every area's pages, so the area is named.
 */
async function railPages(page: Page, area: string) {
  const pages = page.getByTestId('settings-rail').locator(`[data-testid="settings-rail-pages"][data-area="${area}"]`);
  await expect(pages).toBeVisible();
  return (await pages.getByRole('link').allInnerTexts()).map((s) => s.trim());
}

test.describe('Settings for a sports venue — desktop', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('the privacy tab is named for a venue, and its page reads venue wording', async ({ page }) => {
    const { schoolId, log } = await signIn(page, 'sports-org');
    await page.goto(`/${schoolId}/settings/sports`);
    await settled(page);

    await expect(page.getByTestId('settings-title')).toHaveText('Athlete and minor privacy');
    const pages = await railPages(page, 'organization');
    expect(pages).toContain('Athlete and minor privacy');
    expect(pages).not.toContain('Student privacy');
    await expect(page.getByTestId('settings-tab-privacy')).toHaveAttribute('aria-current', 'page');

    const card = page.getByTestId('student-privacy-settings');
    await expect(card).toBeVisible();
    await expect(card.getByRole('heading', { name: 'Athlete names' })).toBeVisible();
    await expect(card.getByRole('heading', { name: 'Athlete photos' })).toBeVisible();
    // A venue gets no FERPA link, and the page's own headings speak of athletes.
    await expect(card.getByRole('link', { name: /FERPA/ })).toHaveCount(0);
    await expect(card.getByRole('heading', { name: /student/i })).toHaveCount(0);
    // The statement the server stores is still the school one, so a venue is
    // told so under it before it ticks the box.
    await expect(card.getByTestId('sp-statement-note')).toHaveText(/written for schools/);
    expect(log.pageErrors).toEqual([]);
  });

  test('a school keeps "Student privacy" and its FERPA link (contrast)', async ({ page }) => {
    const { schoolId } = await signIn(page, 'k12-org');
    await page.goto(`/${schoolId}/settings/sports`);
    await settled(page);
    await expect(page.getByTestId('settings-title')).toHaveText('Student privacy');
    await expect(page.getByTestId('student-privacy-settings').getByRole('link', { name: /FERPA/ })).toBeVisible();
    await expect(page.getByTestId('sp-statement-note')).toHaveCount(0);
  });

  test('Connections: Live video comes right after All, and Sports is linked', async ({ page }) => {
    const { schoolId, log } = await signIn(page, 'sports-org');
    await page.goto(`/${schoolId}/settings/integrations`);
    await settled(page);

    expect(await railPages(page, 'connections')).toEqual(['All', 'Live video', 'AI', 'Point of sale']);

    const sports = page.getByTestId('connections-sports-link');
    await expect(sports).toBeVisible();
    await expect(sports.getByRole('heading', { name: 'Scoreboard and sports data' })).toBeVisible();
    const open = sports.getByRole('link', { name: 'Open Sports' });
    await expect(open).toHaveAttribute('href', `/${schoolId}/sports`);
    expect(log.pageErrors).toEqual([]);
  });

  test('Connections for a restaurant: Point of sale first, no sports section (contrast)', async ({ page }) => {
    const { schoolId } = await signIn(page, 'restaurant-org');
    await page.goto(`/${schoolId}/settings/integrations`);
    await settled(page);
    expect(await railPages(page, 'connections')).toEqual(['All', 'Point of sale', 'AI', 'Live video']);
    await expect(page.getByTestId('connections-sports-link')).toHaveCount(0);
  });

  test('the old monetize address lands on the one "not available yet" line', async ({ page }) => {
    const { schoolId } = await signIn(page, 'sports-org');
    await page.goto(`/${schoolId}/settings/monetize`);
    await settled(page);
    await expect(page).toHaveURL(new RegExp(`/${schoolId}/settings/integrations#connections-sponsors$`));
    await expect(page.getByTestId('connections-sponsors')).toHaveText('Sponsor and ad tools are not available yet.');
  });

  test('Organization lists the venue privacy tab; a restaurant has none', async ({ page }) => {
    const venue = await signIn(page, 'sports-org');
    await page.goto(`/${venue.schoolId}/settings/branding`);
    await settled(page);
    expect(await railPages(page, 'organization')).toContain('Athlete and minor privacy');

    const other = await page.context().newPage();
    const restaurant = await signIn(other, 'restaurant-org');
    await other.goto(`/${restaurant.schoolId}/settings/branding`);
    await settled(other);
    const pages = await railPages(other, 'organization');
    expect(pages.some((p) => /privacy/i.test(p))).toBe(false);
    await other.close();
  });
});

test.describe('Settings for a sports venue — phone', () => {
  test.use({ ...IPHONE_15 });

  test('the page select names the venue privacy tab', async ({ page }) => {
    const { schoolId } = await signIn(page, 'sports-single');
    await page.goto(`/${schoolId}/settings/sports`);
    await settled(page);
    const select = page.getByTestId('settings-tab-select');
    await expect(select).toBeVisible();
    await expect(select.locator('option:checked')).toHaveText('Athlete and minor privacy');
    await expect(select.locator('option', { hasText: 'Student privacy' })).toHaveCount(0);
  });

  test('"scoreboard" in Settings search finds sports data', async ({ page }) => {
    const { schoolId } = await signIn(page, 'sports-single');
    await page.goto(`/${schoolId}/settings`);
    // 2026-12-11: the Overview has no search box of its own; search is the
    // header's, the same control as on every page.
    await page.getByTestId('settings-search-button').click();
    const input = page.getByRole('dialog').getByRole('combobox');
    await input.fill('scoreboard');
    const hit = page.getByTestId('settings-palette-result-job:sportsData');
    await expect(hit).toBeVisible();
    await hit.click();
    await expect(page).toHaveURL(new RegExp(`/${schoolId}/sports`));
  });
});
