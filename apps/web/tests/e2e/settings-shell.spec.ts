/**
 * The Settings shell after the redesign (phase 1, 2026-12-04), from the
 * outside, on an iPhone 15 and on a desktop, in both engines.
 *
 * What it pins:
 *   R2  one navigation model — desktop: the rail with every area's pages
 *       listed in it, no breadcrumb, no tab strip; phone: one header row
 *       (back, the page select, search), no card around the editor. Both are
 *       the same on the Overview and on every page (2026-12-11; the specs for
 *       that are in settings-one-navigation.spec.ts). The page title appears
 *       once. The first control of every area
 *       is on the first screen of the phone. One Activity link ends the page;
 *       the Details button is gone.
 *   R3  one save rule — a form that used to have its own Save inside a card
 *       (Brand voice, Screen PIN) raises the page's one Save / Discard bar and
 *       is covered by the leave-page prompt; a page with nothing unsaved shows
 *       no "No changes"; a save that FAILS keeps the bar, says so, and keeps
 *       what was typed.
 *   R1  a red brand colour does not make "Save" look like "Delete".
 *
 * Every API call is mocked (helpers/settings-mock.ts); nothing here can reach
 * a real account, and the mock refuses every alert action.
 */
import { test, expect, devices, type Locator, type Page } from '@playwright/test';
import { E2E_ORIGIN } from './helpers/e2e-origin';
import { installMocks, type MockLog } from './helpers/settings-mock';
import { personaFromId } from './helpers/settings-personas';

const { defaultBrowserType: _engine, ...IPHONE_15 } = devices['iPhone 15'];
void _engine;

const TAP = 44;
const CORS = {
  'Access-Control-Allow-Origin': E2E_ORIGIN,
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with,x-tenant-id,sentry-trace,baggage',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
};

async function signIn(page: Page, id: string): Promise<{ log: MockLog; schoolId: string }> {
  const persona = personaFromId(id);
  const log = await installMocks(page, persona);
  return { log, schoolId: persona.tenant.slug };
}

async function box(target: Locator) {
  await expect(target).toBeVisible();
  const b = await target.boundingBox();
  expect(b, 'the control has a box').not.toBeNull();
  return b!;
}

async function expectTapTarget(target: Locator, name: string) {
  const b = await box(target);
  expect(Math.round(b.height), `${name}: height`).toBeGreaterThanOrEqual(TAP);
  expect(Math.round(b.width), `${name}: width`).toBeGreaterThanOrEqual(TAP);
}

async function expectNoSidewaysScroll(page: Page, name: string) {
  const { scroll, client } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(scroll, `${name}: page scroll width vs ${client}px viewport`).toBeLessThanOrEqual(client + 1);
}

/** The page has loaded its data: the shell is up and no skeleton is left. */
async function settled(page: Page) {
  await expect(page.getByTestId('settings-shell')).toBeVisible();
  await expect(page.getByTestId('settings-content').locator('[aria-busy="true"]')).toHaveCount(0);
}

/** One area's pages in the desktop rail. */
function railPagesOf(page: Page, area: string) {
  return page.locator(`[data-testid="settings-rail-pages"][data-area="${area}"]`);
}

/** How many headings say exactly what the page title says. */
async function headingsSayingTheTitle(page: Page) {
  return page.evaluate(() => {
    const norm = (s: string | null) => (s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
    const title = norm(document.querySelector('[data-testid="settings-title"]')?.textContent ?? '');
    const shell = document.querySelector('[data-testid="settings-shell"]')!;
    const all = [...shell.querySelectorAll('h1, h2, h3, [role="heading"]')].filter((el) => (el as HTMLElement).offsetParent !== null);
    return {
      title,
      h1: shell.querySelectorAll('h1').length,
      same: all.filter((el) => norm(el.textContent) === title).length,
    };
  });
}

/**
 * The top edge of the first thing a person can operate inside the editor
 * (a button, a link, a field, a switch), in viewport pixels.
 */
async function firstControlTop(page: Page) {
  return page.evaluate(() => {
    const root = document.querySelector('[data-testid="settings-content"]');
    if (!root) return null;
    const controls = [...root.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, [role="switch"], [role="radio"], summary')];
    for (const el of controls) {
      if ((el as HTMLButtonElement).disabled || el.getAttribute('aria-hidden') === 'true') continue;
      if (el instanceof HTMLInputElement && el.type === 'hidden') continue;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      const style = getComputedStyle(el);
      if (style.visibility === 'hidden' || style.display === 'none') continue;
      return { top: Math.round(r.top + window.scrollY), what: (el.getAttribute('aria-label') || el.textContent || el.tagName).trim().slice(0, 40) };
    }
    return null;
  });
}

/** Make the next save of the brand voice fail the way a server error does. */
async function failVoiceSaves(page: Page) {
  await page.route('http://api.invalid/api/v1/branding/me/voice', (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS, body: '' });
    return route.fulfill({ status: 500, headers: CORS, contentType: 'application/json', body: JSON.stringify({ message: 'The server could not save the brand voice.' }) });
  });
}

// One page per area — where the area opens for an owner.
const AREA_HOMES = [
  { area: 'organization', path: 'settings/branding' },
  { area: 'emergency', path: 'settings/emergency' },
  { area: 'team', path: 'settings/people' },
  { area: 'connections', path: 'settings/integrations' },
  { area: 'billing', path: 'settings/billing' },
  // Support & API opens on VenueOS support (owner decision 6c, 2026-12-04).
  { area: 'advanced', path: 'settings/support-access' },
] as const;

test.describe('Settings shell on a phone', () => {
  test.use({ ...IPHONE_15 });

  // 2026-12-11 (one navigation): the title's place in the row is taken by the
  // page select, which is now on every Settings address and lists every page.
  // Before, the row held a title and the select sat under it, only in an area
  // with several pages.
  test('the header is one row: back, the page select, search', async ({ page }) => {
    const { schoolId } = await signIn(page, 'k12-org');
    await page.goto(`/${schoolId}/settings/branding`);
    await settled(page);
    await expect(page.getByTestId('settings-shell')).toHaveAttribute('data-layout', 'phone');

    const back = page.getByTestId('settings-back');
    const select = page.getByTestId('settings-tab-select');
    const search = page.getByTestId('settings-search-button');
    await expectTapTarget(back, 'Back');
    await expectTapTarget(search, 'Search');
    await expectTapTarget(select, 'Page select');
    // The select names the open page; the h1 says the same to a screen reader
    // and is not drawn, so the page name is not written twice.
    await expect(select).toHaveValue('brand');
    await expect(select.locator('option:checked')).toHaveText('Logo & colors');
    await expect(page.getByTestId('settings-title')).toHaveText('Logo & colors');
    const [b, sel, s] = [await box(back), await box(select), await box(search)];
    // One row: the select sits between the two buttons, inside their height.
    expect(b.x + b.width).toBeLessThanOrEqual(sel.x + 1);
    expect(sel.x + sel.width).toBeLessThanOrEqual(s.x + 1);
    expect(sel.y).toBeGreaterThanOrEqual(b.y - 1);
    expect(sel.y + sel.height).toBeLessThanOrEqual(b.y + b.height + 1);

    // The area's pages are in the select, under the area's name — not a strip
    // that scrolls sideways.
    await expect(select.locator('optgroup[label="Organization"] option')).toHaveText(['Logo & colors', 'Profile', 'Locations', 'Screens', 'Student privacy']);
    await expect(page.getByTestId('settings-tabs')).toHaveCount(0);
    await expect(page.getByTestId('settings-rail')).toHaveCount(0);
    await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toHaveCount(0);

    // The whole header ends within the first 120 px of the page.
    const header = await box(page.getByTestId('settings-phone-header'));
    const topOfPage = await page.evaluate(() => document.querySelector('[data-testid="settings-shell"]')!.getBoundingClientRect().top);
    expect(header.y + header.height - topOfPage).toBeLessThanOrEqual(120);
    // One row and nothing under it: the header is now a third shorter.
    expect(header.height).toBeLessThanOrEqual(64);

    // No card around the editor.
    const content = page.getByTestId('settings-content');
    expect(await content.evaluate((el) => {
      const cs = getComputedStyle(el);
      return [cs.borderTopWidth, cs.borderLeftWidth, cs.paddingLeft];
    })).toEqual(['0px', '0px', '0px']);
    await expectNoSidewaysScroll(page, 'Logo & colors');
  });

  test('the select opens another page of the area, and Back goes to all settings', async ({ page }) => {
    const { schoolId } = await signIn(page, 'k12-org');
    await page.goto(`/${schoolId}/settings/branding`);
    await settled(page);
    await page.getByTestId('settings-tab-select').selectOption('locations');
    await expect(page).toHaveURL(new RegExp(`/${schoolId}/settings/locations$`));
    // 2026-12-11: the (undrawn) title is the page, as on a desktop. It used to
    // name the area, because the select under it named the page.
    await expect(page.getByTestId('settings-title')).toHaveText('Locations');
    await expect(page.getByTestId('settings-tab-select')).toHaveValue('locations');
    await expect(page.getByTestId('settings-content')).toHaveAttribute('aria-label', 'Locations');

    await page.getByTestId('settings-back').click();
    await expect(page).toHaveURL(new RegExp(`/${schoolId}/settings$`));
  });

  // 2026-12-11 (one navigation): this test used to assert that an area with
  // one page has NO select. The header is now the same on every address, so
  // the select is there, and an area with one page is one entry in it.
  test('an area with one page has the same select, as one entry', async ({ page }) => {
    const { schoolId } = await signIn(page, 'k12-single');
    await page.goto(`/${schoolId}/settings/billing`);
    await settled(page);
    await expect(page.getByTestId('settings-title')).toHaveText('Plan & billing');
    const select = page.getByTestId('settings-tab-select');
    await expect(select).toHaveValue('billing');
    await expect(select.locator('option:checked')).toHaveText('Plan & billing');
    await expect(select.locator('optgroup[label="Plan & billing"]')).toHaveCount(0);
  });

  for (const home of AREA_HOMES) {
    test(`${home.area}: the first control is on the first screen, and the title appears once`, async ({ page }) => {
      const { schoolId } = await signIn(page, 'k12-single');
      await page.goto(`/${schoolId}/${home.path}`);
      await settled(page);
      const screenHeight = page.viewportSize()!.height;
      // A page draws its first control once its own data has loaded (Billing's
      // "Manage billing" waits for the subscription), so measure the settled
      // page: wait for a control on the first screen, then assert on it.
      await expect
        .poll(async () => (await firstControlTop(page))?.top ?? Number.POSITIVE_INFINITY, { message: `first control top vs the ${screenHeight}px screen` })
        .toBeLessThan(screenHeight);
      const first = await firstControlTop(page);
      expect(first, 'the page has a control').not.toBeNull();
      expect(first!.top, `first control ("${first!.what}") top vs the ${screenHeight}px screen`).toBeLessThan(screenHeight);

      const titles = await headingsSayingTheTitle(page);
      expect(titles.h1, 'one h1').toBe(1);
      expect(titles.same, `headings that say "${titles.title}"`).toBe(1);
      await expectNoSidewaysScroll(page, home.area);
    });
  }

  test('the page ends with "More about this page" and one Activity link; no Details button', async ({ page }) => {
    const { schoolId } = await signIn(page, 'k12-single');
    await page.goto(`/${schoolId}/settings/billing`);
    await settled(page);
    await expect(page.getByTestId('settings-details-button')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Details', exact: true })).toHaveCount(0);

    const end = page.getByTestId('settings-page-end');
    const about = page.getByTestId('settings-about-page');
    await about.scrollIntoViewIfNeeded();
    const summary = about.locator('summary');
    await expectTapTarget(summary, 'More about this page');
    expect(await about.evaluate((el) => (el as HTMLDetailsElement).open)).toBe(false);
    await summary.click();
    expect(await about.evaluate((el) => (el as HTMLDetailsElement).open)).toBe(true);
    await expect(about.getByText('Screen seats', { exact: false }).first()).toBeVisible();

    const link = end.getByTestId('settings-activity-link');
    await expect(end.getByRole('link')).toHaveCount(1);
    await expect(link).toHaveText('See Plan & billing activity');
    const b = await box(link);
    expect(Math.round(b.height)).toBeGreaterThanOrEqual(TAP);
    await link.click();
    await expect(page).toHaveURL(new RegExp(`/${schoolId}/audit\\?category=billing$`));
    // The log opens on that shelf, and the filter can be seen.
    await expect(page.getByRole('tab', { name: 'Plan & billing' })).toHaveAttribute('aria-selected', 'true');
  });

  test('Brand voice has no Save of its own: typing raises the page bar, and leaving asks first', async ({ page }) => {
    const { schoolId, log } = await signIn(page, 'k12-single');
    await page.goto(`/${schoolId}/settings/ai`);
    await settled(page);
    const voice = page.getByTestId('brand-voice-input');
    await expect(voice).toBeEnabled();

    // Nothing unsaved: no bar, no "No changes", no card-level Save.
    await expect(page.getByTestId('settings-save-bar')).toHaveCount(0);
    await expect(page.getByText('No changes', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Save voice' })).toHaveCount(0);

    await voice.fill('Warm and plainspoken, proud of our school.');
    const bar = page.getByTestId('settings-save-bar');
    await expect(bar).toBeVisible();
    await expect(bar).toHaveAttribute('data-state', 'dirty');
    await expectTapTarget(page.getByTestId('settings-save'), 'Save');
    await expectTapTarget(page.getByTestId('settings-discard'), 'Discard');
    // Pinned to the foot of the screen, inside it.
    const b = await box(bar);
    expect(Math.round(b.y + b.height)).toBeLessThanOrEqual(page.viewportSize()!.height + 1);

    // Leaving asks first.
    await page.getByTestId('settings-back').click();
    const prompt = page.getByRole('alertdialog');
    await expect(prompt).toBeVisible();
    await prompt.getByRole('button', { name: 'Stay here' }).click();
    await expect(prompt).toBeHidden();
    await expect(page).toHaveURL(new RegExp(`/${schoolId}/settings/ai$`));
    await expect(voice).toHaveValue('Warm and plainspoken, proud of our school.');

    // So does the page select.
    await page.getByTestId('settings-tab-select').selectOption('video');
    await expect(prompt).toBeVisible();
    await prompt.getByRole('button', { name: 'Stay here' }).click();
    await expect(page.getByTestId('settings-tab-select')).toHaveValue('ai');

    // Discard puts it back; Save sends it.
    await page.getByTestId('settings-discard').click();
    await expect(voice).toHaveValue('');
    await expect(bar).toHaveCount(0);

    await voice.fill('Warm and plainspoken.');
    await page.getByTestId('settings-save').click();
    await expect(bar).toHaveCount(0);
    await expect(page.getByTestId('brand-voice-saved')).toBeVisible();
    expect(log.writes.filter((w) => w.path === '/branding/me/voice')).toEqual([{ method: 'POST', path: '/branding/me/voice' }]);
  });

  test('a save that fails keeps the bar, says so, keeps the text, and "Try again" works', async ({ page }) => {
    const { schoolId, log } = await signIn(page, 'k12-single');
    await failVoiceSaves(page);
    await page.goto(`/${schoolId}/settings/ai`);
    await settled(page);
    const voice = page.getByTestId('brand-voice-input');
    await expect(voice).toBeEnabled();
    await voice.fill('Warm and plainspoken.');
    await page.getByTestId('settings-save').click();

    const bar = page.getByTestId('settings-save-bar');
    await expect(bar).toHaveAttribute('data-state', 'failed');
    const error = page.getByTestId('settings-save-error');
    await expect(error).toBeVisible();
    await expect(error).toHaveAttribute('role', 'alert');
    await expect(error).toHaveText('Not saved. Check the message on this page, then try again.');
    // The field says why, and is marked for a screen reader.
    await expect(page.getByTestId('settings-field-error')).toHaveText('The server could not save the brand voice.');
    await expect(voice).toHaveAttribute('aria-invalid', 'true');
    await expect(voice).toHaveValue('Warm and plainspoken.');
    await expect(page.getByTestId('brand-voice-saved')).toHaveCount(0);
    // The bar and its message fit the phone.
    const b = await box(bar);
    expect(Math.round(b.y + b.height)).toBeLessThanOrEqual(page.viewportSize()!.height + 1);
    await expectNoSidewaysScroll(page, 'AI, failed save');

    // "Save" from the leave-page prompt must not leave either.
    await page.getByTestId('settings-back').click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByRole('alertdialog')).toBeHidden();
    await expect(page).toHaveURL(new RegExp(`/${schoolId}/settings/ai$`));
    await expect(bar).toHaveAttribute('data-state', 'failed');
    expect(log.writes.filter((w) => w.path === '/branding/me/voice')).toEqual([]);

    // The server recovers.
    await page.unroute('http://api.invalid/api/v1/branding/me/voice');
    const retry = page.getByTestId('settings-save');
    await expect(retry).toHaveText('Try again');
    await retry.click();
    await expect(bar).toHaveCount(0);
    await expect(page.getByTestId('settings-field-error')).toHaveCount(0);
    await expect(page.getByTestId('brand-voice-saved')).toBeVisible();
  });
});

test.describe('Settings shell on a desktop', () => {
  test('two navigation layers: the product menu and the rail, with every area\'s pages listed in it', async ({ page }) => {
    const { schoolId } = await signIn(page, 'k12-org');
    await page.goto(`/${schoolId}/settings/branding`);
    await settled(page);
    const shell = page.getByTestId('settings-shell');
    await expect(shell).toHaveAttribute('data-layout', 'desktop');

    // Inside Settings there is exactly one navigation landmark: the rail.
    await expect(shell.getByRole('navigation')).toHaveCount(1);
    await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toHaveCount(0);
    await expect(page.getByTestId('settings-tabs')).toHaveCount(0);
    await expect(page.getByTestId('settings-tab-select')).toHaveCount(0);
    await expect(page.getByTestId('settings-details-button')).toHaveCount(0);

    const rail = page.getByTestId('settings-rail');
    for (const area of ['organization', 'emergency', 'team', 'connections', 'billing', 'advanced']) {
      await expect(rail.getByTestId(`settings-rail-${area}`)).toBeVisible();
    }
    // 2026-12-11 (one navigation): every area with several pages lists them,
    // open or not, so the rail keeps its shape from page to page. This used
    // to assert that only the open area did.
    await expect(rail.getByTestId('settings-rail-pages')).toHaveCount(4);
    const pages = railPagesOf(page, 'organization');
    await expect(pages.getByRole('link')).toHaveText(['Logo & colors', 'Profile', 'Locations', 'Screens', 'Student privacy']);
    await expect(pages.getByRole('link', { name: 'Logo & colors' })).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('[data-testid="settings-shell"] [aria-current="page"]')).toHaveCount(1);

    // The rail is left of the page, and the title is the page you opened.
    const [r, c] = [await box(rail), await box(page.getByTestId('settings-content'))];
    expect(r.x + r.width).toBeLessThanOrEqual(c.x);
    await expect(page.getByTestId('settings-title')).toHaveText('Logo & colors');

    // A nested page is one click away.
    await pages.getByRole('link', { name: 'Profile' }).click();
    await expect(page).toHaveURL(new RegExp(`/${schoolId}/settings/organization$`));
    await expect(page.getByTestId('settings-title')).toHaveText('Profile');
    await expect(pages.getByRole('link', { name: 'Profile' })).toHaveAttribute('aria-current', 'page');

    // Another area: its pages were already listed, and this area's still are
    // (it used to close). Only the highlight moves.
    await expect(railPagesOf(page, 'team').getByRole('link')).toHaveText(['People', 'Single sign-on']);
    await rail.getByTestId('settings-rail-team').click();
    await expect(page).toHaveURL(new RegExp(`/${schoolId}/settings/people$`));
    await expect(railPagesOf(page, 'team').getByRole('link')).toHaveText(['People', 'Single sign-on']);
    await expect(railPagesOf(page, 'team').getByRole('link', { name: 'People' })).toHaveAttribute('aria-current', 'page');
    await expect(pages.getByRole('link')).toHaveText(['Logo & colors', 'Profile', 'Locations', 'Screens', 'Student privacy']);
    await expect(page.locator('[data-testid="settings-shell"] [aria-current="page"]')).toHaveCount(1);
  });

  for (const home of [...AREA_HOMES, { area: 'organization (Profile)', path: 'settings/organization' }, { area: 'team (Single sign-on)', path: 'settings/people/sso' }, { area: 'connections (AI)', path: 'settings/ai' }]) {
    test(`${home.area}: the title appears once`, async ({ page }) => {
      const { schoolId } = await signIn(page, 'k12-org');
      await page.goto(`/${schoolId}/${home.path}`);
      await settled(page);
      const titles = await headingsSayingTheTitle(page);
      expect(titles.title.length).toBeGreaterThan(0);
      expect(titles.h1, 'one h1').toBe(1);
      expect(titles.same, `headings that say "${titles.title}"`).toBe(1);
    });
  }

  test('search lives in the rail and opens with a click or Ctrl+K', async ({ page }) => {
    const { schoolId } = await signIn(page, 'k12-single');
    await page.goto(`/${schoolId}/settings/people`);
    await settled(page);
    const search = page.getByTestId('settings-rail').getByTestId('settings-search-button');
    await search.click();
    const input = page.getByRole('dialog').getByRole('combobox');
    await expect(input).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(input).toBeHidden();
    await expect(search).toBeFocused();
  });

  test('old and duplicate addresses still open their page, on the right row of the rail', async ({ page }) => {
    const { schoolId } = await signIn(page, 'k12-org');
    const cases = [
      ['settings/sso', 'Single sign-on'],
      ['settings/people/sso', 'Single sign-on'],
      ['settings/pos', 'Point of sale'],
      ['settings/integrations/pos', 'Point of sale'],
      ['settings/streaming', 'Live video'],
      ['settings/integrations/streaming', 'Live video'],
      ['settings/ai', 'AI'],
      ['settings/integrations/ai', 'AI'],
      ['settings/integrations/clever', 'Staff sync (Clever)'],
      ['settings/sports', 'Student privacy'],
      ['settings/support-access', 'VenueOS support'],
    ] as const;
    for (const [path, title] of cases) {
      await page.goto(`/${schoolId}/${path}`);
      await settled(page);
      await expect(page, path).toHaveURL(new RegExp(`/${schoolId}/${path}$`));
      await expect(page.getByTestId('settings-title'), path).toHaveText(title);
      // Every area's pages are listed now, so the current row is found in the whole rail.
      await expect(page.getByTestId('settings-rail').locator('[aria-current="page"]'), path).toHaveText(title);
      await expect(page.getByTestId('settings-no-access'), path).toHaveCount(0);
    }
    // The old "Screen updates" address still opens: it is Organization → Screens.
    await page.goto(`/${schoolId}/settings/player`);
    await settled(page);
    await expect(page).toHaveURL(new RegExp(`/${schoolId}/settings/player$`));
    await expect(page.getByTestId('settings-title')).toHaveText('Screens');
    await expect(page.getByTestId('player-app-download')).toBeVisible();
  });

  // 2026-12-04 (owner decisions 1c and 3b).
  test('Organization → Screens: the installer and its QR code, pairing help, the PIN and who manages updates', async ({ page }) => {
    const { schoolId, log } = await signIn(page, 'k12-org');
    await page.goto(`/${schoolId}/settings/screens`);
    await settled(page);
    await expect(page.getByTestId('settings-title')).toHaveText('Screens');
    await expect(railPagesOf(page, 'organization').getByRole('link', { name: 'Screens', exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByTestId('player-app-download')).toHaveAttribute('href', '/download/player');
    // The QR code is drawn in the browser from the same address.
    await expect(page.getByTestId('player-app-qr')).toBeVisible();
    await expect(page.locator('#pair-a-screen')).toBeVisible();
    await expect(page.getByTestId('screen-pin-card')).toBeVisible();
    await expect(page.getByTestId('screen-updates-note')).toContainText('managed by VenueOS');
    // No update switch here: that decision is held.
    await expect(page.getByRole('switch')).toHaveCount(0);
    expect(log.pageErrors).toEqual([]);
  });

  // 2026-12-04 (review): the section moved to a page location admins can open.
  test('a location admin reads the LED poster defaults: fields and buttons disabled, no Save bar', async ({ page }) => {
    const { schoolId, log } = await signIn(page, 'k12-local');
    await page.route('http://api.invalid/api/v1/screens', (route) => {
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS, body: '' });
      return route.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify([{ id: 'led-1', name: 'Gym LED wall', hardwareModel: 'novastar-taurus', status: 'ONLINE' }]) });
    });
    await page.goto(`/${schoolId}/settings/screens`);
    await settled(page);
    const card = page.getByTestId('led-poster-standard-card');
    await expect(card).toBeVisible();
    for (const box of await card.getByRole('spinbutton').all()) await expect(box).toBeDisabled();
    expect(await card.getByRole('spinbutton').count()).toBe(2);
    for (const b of await card.getByRole('button').all()) await expect(b).toBeDisabled();
    await expect(card).toContainText('Read-only for your role');
    await expect(page.getByTestId('settings-save-bar')).toHaveCount(0);
    // The Screen PIN beside it is read-only for the same person.
    await expect(page.getByTestId('screen-pin-card')).toContainText('Only organization admins can change the screen PIN.');
    expect(log.writes).toEqual([]);
  });

  test('Support & API lists VenueOS support first', async ({ page }) => {
    const { schoolId } = await signIn(page, 'k12-org');
    await page.goto(`/${schoolId}/settings/support-access`);
    await settled(page);
    await expect(railPagesOf(page, 'advanced').getByRole('link')).toHaveText(['VenueOS support', 'API keys & webhooks']);
  });

  test('the Screen PIN saves with the page: no "Set PIN" button, one bar, and a mismatch is refused', async ({ page }) => {
    const { schoolId, log } = await signIn(page, 'k12-org');
    await page.goto(`/${schoolId}/settings/screens`);
    await settled(page);
    const card = page.getByTestId('screen-pin-card');
    await card.scrollIntoViewIfNeeded();
    // Nothing unsaved yet: no bar and no disabled "No changes" pill.
    await expect(page.getByTestId('settings-save-bar')).toHaveCount(0);
    await expect(page.getByText('No changes', { exact: true })).toHaveCount(0);
    await expect(card.getByRole('button', { name: /^(Set PIN|Change PIN)$/ })).toHaveCount(0);

    await card.getByTestId('screen-pin-input').fill('4821');
    const bar = page.getByTestId('settings-save-bar');
    await expect(bar).toBeVisible();
    // The bar stays in view while the page scrolls (sticky on a desktop).
    await expect(bar).toBeInViewport();

    // The two entries do not match: Save is refused and says so.
    await card.getByTestId('screen-pin-confirm').fill('4822');
    await page.getByTestId('settings-save').click();
    await expect(bar).toHaveAttribute('data-state', 'failed');
    await expect(card.getByTestId('screen-pin-messages')).toContainText('do not match');
    expect(log.writes.filter((w) => w.path === '/tenants/me/screen-pin')).toEqual([]);

    await card.getByTestId('screen-pin-confirm').fill('4821');
    await page.getByTestId('settings-save').click();
    await expect(bar).toHaveCount(0);
    expect(log.writes.filter((w) => w.path === '/tenants/me/screen-pin')).toEqual([{ method: 'PUT', path: '/tenants/me/screen-pin' }]);
    await expect(card.getByTestId('screen-pin-input')).toHaveValue('');
  });

  test('a page with nothing to edit has no Save bar and no "No changes"', async ({ page }) => {
    const { schoolId } = await signIn(page, 'k12-single');
    for (const path of ['settings/billing', 'settings/integrations', 'settings/player', 'settings/people']) {
      await page.goto(`/${schoolId}/${path}`);
      await settled(page);
      await expect(page.getByTestId('settings-save-bar'), path).toHaveCount(0);
      await expect(page.getByText('No changes', { exact: true }), path).toHaveCount(0);
    }
  });

  test('leaving a page with an unsaved card form asks first, from the rail too', async ({ page }) => {
    const { schoolId } = await signIn(page, 'k12-single');
    await page.goto(`/${schoolId}/settings/ai`);
    await settled(page);
    const voice = page.getByTestId('brand-voice-input');
    await expect(voice).toBeEnabled();
    await voice.fill('Warm.');
    await page.getByTestId('settings-rail-team').click();
    const prompt = page.getByRole('alertdialog');
    await expect(prompt).toBeVisible();
    await prompt.getByRole('button', { name: 'Discard and continue' }).click();
    await expect(page).toHaveURL(new RegExp(`/${schoolId}/settings/people$`));
  });

  // 2026-12-04 (review): a link drawn as a button asks too. "Open Screens"
  // used to leave at once and drop the PIN that was typed.
  test('a link button on the page asks before it drops what was typed', async ({ page }) => {
    const { schoolId } = await signIn(page, 'k12-org');
    await page.goto(`/${schoolId}/settings/screens`);
    await settled(page);
    await page.getByTestId('screen-pin-input').fill('4821');
    await expect(page.getByTestId('settings-save-bar')).toHaveAttribute('data-state', 'dirty');
    await page.getByTestId('screens-tab-open-screens').click();
    const prompt = page.getByRole('alertdialog');
    await expect(prompt).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/${schoolId}/settings/screens$`));
    await expect(page.getByTestId('screen-pin-input')).toHaveValue('4821');
    await prompt.getByRole('button', { name: 'Discard and continue' }).click();
    await expect(page).toHaveURL(new RegExp(`/${schoolId}/screens$`));
  });

  test('a save that fails shows in the bar and next to the field', async ({ page }) => {
    const { schoolId } = await signIn(page, 'k12-single');
    await failVoiceSaves(page);
    await page.goto(`/${schoolId}/settings/ai`);
    await settled(page);
    const voice = page.getByTestId('brand-voice-input');
    await expect(voice).toBeEnabled();
    await voice.fill('Warm and plainspoken.');
    await page.getByTestId('settings-save').click();
    const bar = page.getByTestId('settings-save-bar');
    await expect(bar).toHaveAttribute('data-state', 'failed');
    await expect(page.getByTestId('settings-save-error')).toHaveText('Not saved. Check the message on this page, then try again.');
    await expect(page.getByTestId('settings-field-error')).toHaveText('The server could not save the brand voice.');
    await expect(voice).toHaveValue('Warm and plainspoken.');
    await expect(bar).toBeInViewport();
  });

  test('a red brand colour does not make Save look like Delete', async ({ page }) => {
    const persona = personaFromId('k12-single');
    await installMocks(page, persona);
    const red = '#c8102e';
    for (const path of ['branding/me', 'tenants/me/branding']) {
      await page.route(`http://api.invalid/api/v1/${path}`, (route) => {
        if (route.request().method() !== 'GET') return route.fallback();
        return route.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify({
          id: 'brand-1', tenantId: persona.tenant.id, displayName: persona.tenant.name, tagline: null, logoUrl: null, logoSvgInline: null,
          palette: { primary: red, primaryInk: '#ffffff', secondary: '#111827', accent: '#111827', background: '#ffffff', text: '#0f172a' },
          fontHeading: 'Inter', fontBody: 'Inter', sourceUrl: null, scrapedAt: null, appearanceMode: 'branded', primaryColor: red, voice: null,
        }) });
      });
    }
    await page.goto(`/${persona.tenant.slug}/settings/ai`);
    await settled(page);
    const shell = page.getByTestId('settings-shell');
    // The brand colour really is red on this account…
    await expect.poll(() => shell.evaluate((el) => getComputedStyle(el).getPropertyValue('--brand-primary').trim().toLowerCase())).toBe(red);
    await expect(shell).toHaveAttribute('data-brand-reads-as-danger', 'true');

    const voice = page.getByTestId('brand-voice-input');
    await expect(voice).toBeEnabled();
    await voice.fill('Warm.');
    // …and Save is filled with ink, not with the red.
    const save = page.getByTestId('settings-save');
    await expect(save).toBeVisible();
    expect(await save.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgb(15, 23, 42)');
    expect(await save.evaluate((el) => getComputedStyle(el).color)).toBe('rgb(255, 255, 255)');

    // The danger button in the leave-page prompt is an outline: white, red text.
    await page.getByTestId('settings-rail-team').click();
    const discard = page.getByRole('alertdialog').getByRole('button', { name: 'Discard and continue' });
    expect(await discard.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgb(255, 255, 255)');
    // Engines report the text colour in different spaces (lab(), oklch(),
    // rgb()); paint it and read the pixel so the numbers are sRGB everywhere.
    const [r, g, b] = await discard.evaluate((el) => {
      const canvas = document.createElement('canvas');
      canvas.width = 1; canvas.height = 1;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = getComputedStyle(el).color;
      ctx.fillRect(0, 0, 1, 1);
      return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3);
    });
    expect(r).toBeGreaterThan(150);
    expect(g + b).toBeLessThan(120);
  });
});
