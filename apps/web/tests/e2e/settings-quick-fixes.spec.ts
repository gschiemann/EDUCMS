/**
 * Settings on a phone and on a desktop (2026-12-04).
 *
 * What a customer could not do before, pinned from the outside:
 *   - find the Android player app from Settings search, and tap a button for
 *     it that is as big as a finger;
 *   - use the Details button on a phone (it did nothing);
 *   - tell that the tab strip scrolls;
 *   - search with more than one word;
 *   - read the invoice and API-key lists on a 393 px screen without the page
 *     scrolling sideways;
 *   - and a Viewer no longer gets an "Invite teammate" link that led to a
 *     no-access card.
 *
 * Every API call is mocked (helpers/settings-mock.ts); nothing here can reach
 * a real account, and the mock refuses every alert action.
 */
import { test, expect, devices, type Locator, type Page } from '@playwright/test';
import { E2E_ORIGIN } from './helpers/e2e-origin';
import { installMocks, type MockLog } from './helpers/settings-mock';
import { personaFromId } from './helpers/settings-personas';

// An iPhone 15, in whichever engine the project runs. `defaultBrowserType` is
// a project-level option, so it is left out here.
const { defaultBrowserType: _engine, ...IPHONE_15 } = devices['iPhone 15'];
void _engine;

/** Apple's and Google's floor for something a finger has to hit. */
const TAP = 44;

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
  expect(b.height, `${name}: height`).toBeGreaterThanOrEqual(TAP);
  expect(b.width, `${name}: width`).toBeGreaterThanOrEqual(TAP);
}

/** The page itself must not scroll sideways (a table may, inside its own box). */
async function expectNoSidewaysScroll(page: Page, name: string) {
  const { scroll, client } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(scroll, `${name}: page scroll width vs ${client}px viewport`).toBeLessThanOrEqual(client + 1);
}

async function openSearch(page: Page, schoolId: string) {
  await page.goto(`/${schoolId}/settings`);
  // 2026-12-11 (one navigation): the Overview has no search box of its own.
  // Search is the shell's — in the rail on a desktop, in the header on a
  // phone — and is the same control on every Settings address.
  await page.getByTestId('settings-search-button').click();
  const input = page.getByRole('dialog').getByRole('combobox');
  await expect(input).toBeVisible();
  return input;
}

test.describe('Settings on a phone', () => {
  test.use({ ...IPHONE_15 });

  test('"apk" in Settings search opens a full-width download button', async ({ page }) => {
    const { schoolId, log } = await signIn(page, 'k12-single');
    const input = await openSearch(page, schoolId);
    await input.fill('apk');
    const hit = page.getByTestId('settings-palette-result-job:getPlayerApp');
    await expect(hit).toBeVisible();
    await expectTapTarget(hit, 'search result');
    await hit.click();

    await expect(page).toHaveURL(new RegExp(`/${schoolId}/settings/screens`));
    const button = page.getByTestId('player-app-download');
    await expect(button).toHaveAttribute('href', '/download/player');
    await expect(button).toBeInViewport();
    const b = await box(button);
    expect(b.height).toBeGreaterThanOrEqual(TAP);
    // As wide as its card allows (the card's own padding aside): a button,
    // not the 18 px inline link it used to be.
    const card = await box(page.locator('#player-app'));
    expect(b.width).toBeGreaterThanOrEqual(card.width - 40);
    expect(b.width).toBeGreaterThanOrEqual(240);
    expect(log.pageErrors).toEqual([]);
  });

  for (const query of ['download', 'android', 'install', 'new screen', 'tv box']) {
    test(`"${query}" finds the player app too`, async ({ page }) => {
      const { schoolId } = await signIn(page, 'restaurant-single');
      const input = await openSearch(page, schoolId);
      await input.fill(query);
      await expect(page.getByTestId('settings-palette-result-job:getPlayerApp')).toBeVisible();
    });
  }

  test('a search with several words finds the job', async ({ page }) => {
    const { schoolId } = await signIn(page, 'k12-org');
    const input = await openSearch(page, schoolId);
    await input.fill('add location');
    await expect(page.getByTestId('settings-palette-result-job:addLocation')).toBeVisible();
    await input.fill('remove user');
    await expect(page.getByTestId('settings-palette-result-job:removeUser')).toBeVisible();
    await input.fill('next bill');
    await expect(page.getByTestId('settings-palette-result-job:nextBill')).toBeVisible();
  });

  test('a search with no result offers Help, and Help has the player app', async ({ page }) => {
    const { schoolId } = await signIn(page, 'k12-single');
    const input = await openSearch(page, schoolId);
    await input.fill('zzqqxx');
    await expect(page.getByTestId('settings-palette-empty')).toBeVisible();
    const help = page.getByTestId('settings-palette-help');
    await expectTapTarget(help, 'Search Help instead');
    await help.click();
    // Help opens (on a phone too, where the header has no Help button) with
    // the same words already typed.
    const drawer = page.getByRole('dialog', { name: 'Help Center' });
    await expect(drawer).toBeVisible();
    const helpSearch = drawer.getByRole('searchbox');
    await expect(helpSearch).toHaveValue('zzqqxx');
    const panel = await box(drawer);
    expect(panel.x).toBeGreaterThanOrEqual(0);
    expect(panel.x + panel.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    // Its front page carries the player app.
    // Focus moved into Help, not left on a button that is gone.
    expect(await drawer.evaluate((el) => el === document.activeElement || el.contains(document.activeElement))).toBe(true);
    await helpSearch.fill('');
    const link = drawer.getByTestId('help-player-app').first();
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute('href', '/download/player');
    await expectTapTarget(link, 'Help: player app');
    // Closing Help hands focus back to what opened the search.
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
    await expect(page.getByTestId('settings-search-button')).toBeFocused();
  });

  test('"Report a problem" is part of the page, not floating over its controls', async ({ page }) => {
    const { schoolId } = await signIn(page, 'k12-org');
    await page.goto(`/${schoolId}/settings/integrations`);
    const inline = page.getByTestId('bug-reporter-inline');
    await inline.scrollIntoViewIfNeeded();
    await expectTapTarget(inline, 'Report a problem');
    await expect(page.getByTestId('bug-reporter-fab')).toHaveCount(0);
    // In the flow of the page: it scrolls with it.
    expect(await inline.evaluate((el) => {
      for (let n: HTMLElement | null = el as HTMLElement; n; n = n.parentElement) {
        if (getComputedStyle(n).position === 'fixed') return 'fixed';
      }
      return 'in flow';
    })).toBe('in flow');
    await inline.click();
    await expect(page.locator('[data-bug-modal]')).toBeVisible();
  });

  // 2026-12-04 (redesign) — the Details button is gone. What it opened is the
  // last thing on the page, closed until asked for, and it opens with a tap.
  test('what the Details button held is at the end of the page and opens with a tap', async ({ page }) => {
    const { schoolId } = await signIn(page, 'k12-single');
    await page.goto(`/${schoolId}/settings/billing`);
    await expect(page.getByTestId('settings-details-button')).toHaveCount(0);
    const about = page.getByTestId('settings-about-page');
    await expect(about).toBeAttached();
    const summary = about.locator('summary');
    await summary.scrollIntoViewIfNeeded();
    await expectTapTarget(summary, 'More about this page');
    await summary.click();
    expect(await about.evaluate((el) => (el as HTMLDetailsElement).open)).toBe(true);
    await expect(about.getByText('Screen seats', { exact: false }).first()).toBeVisible();
  });

  // 2026-12-04 (redesign) — the strip that scrolled sideways is gone. The
  // area's pages are a select: every page is one tap away, none is cut off.
  test('every page of an area is reachable from the page select, with nothing cut off', async ({ page }) => {
    const { schoolId } = await signIn(page, 'k12-org');
    await page.goto(`/${schoolId}/settings/integrations`);
    const select = page.getByTestId('settings-tab-select');
    await expectTapTarget(select, 'Page select');
    // 2026-12-11: the select lists every page, grouped by area; the area's
    // own pages are the group under its name.
    await expect(select.locator('optgroup[label="Connections"] option')).toHaveText(['All', 'Staff sync (Clever)', 'AI', 'Point of sale', 'Live video']);
    await expect(page.getByTestId('settings-tabs-wrap')).toHaveCount(0);
    const b = await box(select);
    expect(b.x).toBeGreaterThanOrEqual(0);
    expect(b.x + b.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    await select.selectOption('rosters');
    await expect(page).toHaveURL(new RegExp(`/${schoolId}/settings/integrations/clever$`));
    await expectNoSidewaysScroll(page, 'Connections');
  });

  test('invoices are cards with finger-sized buttons, and the page does not scroll sideways', async ({ page }) => {
    const { schoolId } = await signIn(page, 'k12-single');
    await page.goto(`/${schoolId}/settings/billing`);
    const cards = page.getByTestId('invoice-cards');
    await expect(cards).toBeVisible();
    await expect(cards.getByRole('listitem')).toHaveCount(3);
    await expectTapTarget(cards.getByTestId('invoice-view').first(), 'View invoice');
    await expectTapTarget(cards.getByTestId('invoice-pdf').first(), 'Invoice PDF');
    // The table is the desktop form of the same list.
    await expect(page.getByRole('table')).toHaveCount(0);
    await expectNoSidewaysScroll(page, 'Billing');
    // Every invoice button is inside the screen.
    const width = page.viewportSize()!.width;
    for (const link of await cards.getByRole('link').all()) {
      const b = await box(link);
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width).toBeLessThanOrEqual(width);
    }
  });

  test('API keys are cards with a finger-sized Revoke, and the page does not scroll sideways', async ({ page }) => {
    const { schoolId } = await signIn(page, 'k12-single');
    await page.goto(`/${schoolId}/settings/developer`);
    const cards = page.getByTestId('api-keys-cards');
    await expect(cards).toBeVisible();
    const revoke = cards.getByTestId('api-key-revoke').first();
    await expectTapTarget(revoke, 'Revoke');
    const b = await box(revoke);
    expect(b.x + b.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    await expectTapTarget(page.getByTestId('webhook-delete').first(), 'Delete webhook');
    await expectNoSidewaysScroll(page, 'API keys & webhooks');
  });

  test('the controls a finger has to hit are at least 44 px', async ({ page }) => {
    const { schoolId } = await signIn(page, 'k12-org');

    await page.goto(`/${schoolId}/settings/people`);
    // A person's actions open under the row's one "Manage" button (F-30).
    const manage = page.getByTestId(/^people-row-menu-/).first();
    await expectTapTarget(manage, 'Manage a person');
    await manage.click();
    await expectTapTarget(page.getByTestId('people-remove-user').first(), 'Remove a person');
    await expectTapTarget(page.getByRole('button', { name: /invite user/i }), 'Invite user');
    await expectNoSidewaysScroll(page, 'People');

    await page.goto(`/${schoolId}/settings/billing`);
    await expectTapTarget(page.getByTestId('billing-manage'), 'Manage billing');

    await page.goto(`/${schoolId}/settings/player`);
    await expectTapTarget(page.getByTestId('player-app-download'), 'Download the player app');

    await page.goto(`/${schoolId}/screens`);
    const how = page.getByTestId('screens-how-to-connect');
    await expectTapTarget(how, 'How to connect a screen');
    // A label, not a bare icon.
    await expect(how).toHaveText(/\S{3,}/);
  });

  test('opening a playlist card menu does not move the page sideways', async ({ page }) => {
    // The way to "Download to USB". In WebKit the page was 35 px wider than
    // the phone, and focusing the menu button scrolled it left for good.
    const persona = personaFromId('k12-single');
    await installMocks(page, persona);
    const playlist = (i: number) => ({
      id: `pl-${i}`, name: `Morning announcements ${i}`, tenantId: persona.tenant.id, items: [], itemCount: 0,
      _count: { items: 0 }, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      status: 'DRAFT', isLive: false, screens: [], schedules: [],
    });
    await page.route('http://api.invalid/api/v1/playlists', (route) => (route.request().method() === 'GET'
      ? route.fulfill({
        contentType: 'application/json',
        headers: { 'Access-Control-Allow-Origin': E2E_ORIGIN, 'Access-Control-Allow-Credentials': 'true' },
        body: JSON.stringify([playlist(1), playlist(2)]),
      })
      : route.fallback()));
    await page.goto(`/${persona.tenant.slug}/playlists`);
    const more = page.getByTestId('card-more').first();
    const before = await box(more);
    const widths = () => page.evaluate(() => {
      const main = document.getElementById('main-content')!;
      return { scroll: main.scrollWidth, client: main.clientWidth, left: main.scrollLeft, page: window.scrollX };
    });
    const start = await widths();
    expect(start.scroll, 'the page is no wider than the phone').toBeLessThanOrEqual(start.client + 1);

    await more.tap();
    await expect(page.getByRole('menu')).toBeVisible();
    const open = await widths();
    expect(open.left).toBe(0);
    expect(open.page).toBe(0);
    expect((await box(more)).x).toBeCloseTo(before.x, 0);
    // The menu is inside the screen.
    const menu = await box(page.getByRole('menu'));
    expect(menu.x).toBeGreaterThanOrEqual(0);
    expect(menu.x + menu.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    await expect(page.getByRole('menuitem', { name: /download to usb/i })).toBeVisible();
  });

  test('an old USB settings address lands on Playlists and says why, until dismissed', async ({ page }) => {
    const { schoolId } = await signIn(page, 'k12-single');
    await page.goto(`/${schoolId}/settings/usb`);
    await expect(page).toHaveURL(new RegExp(`/${schoolId}/playlists$`));
    const note = page.getByTestId('usb-moved-hint');
    await expect(note).toBeVisible();
    await expect(note).toContainText(/usb/i);
    // Still there after a refresh; gone for good once dismissed.
    await page.reload();
    await expect(note).toBeVisible();
    const dismiss = note.getByRole('button');
    await expectTapTarget(dismiss, 'Dismiss');
    await dismiss.click();
    await expect(note).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(note).toHaveCount(0);
  });

  test('a Viewer has no Invite link, and an old Settings link lands on My account', async ({ page }) => {
    const { schoolId } = await signIn(page, 'k12-viewer');
    await page.goto(`/${schoolId}/dashboard`);
    await expect(page.locator('main, body').first()).toBeVisible();
    await page.waitForLoadState('networkidle');
    await expect(page.locator('a[href*="/settings/people"]')).toHaveCount(0);

    await page.goto(`/${schoolId}/settings/billing`);
    await expect(page).toHaveURL(new RegExp(`/${schoolId}/account`));
    await expect(page.getByTestId('account-from-settings')).toBeVisible();
    // No empty Settings frame on the way.
    await expect(page.getByTestId('settings-no-access')).toHaveCount(0);
  });
});

test.describe('Settings on a desktop', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('"apk" in Settings search opens the download button', async ({ page }) => {
    const { schoolId, log } = await signIn(page, 'k12-single');
    const input = await openSearch(page, schoolId);
    await input.fill('apk');
    await page.getByTestId('settings-palette-result-job:getPlayerApp').click();
    await expect(page).toHaveURL(new RegExp(`/${schoolId}/settings/screens`));
    const button = page.getByTestId('player-app-download');
    await expect(button).toHaveAttribute('href', '/download/player');
    const b = await box(button);
    expect(b.height).toBeGreaterThanOrEqual(TAP);
    expect(log.pageErrors).toEqual([]);
  });

  test('an admin still has the Invite link; a Viewer does not', async ({ page }) => {
    const admin = await signIn(page, 'k12-single');
    await page.goto(`/${admin.schoolId}/dashboard`);
    await expect(page.locator('a[href*="/settings/people?invite=1"]').first()).toBeVisible();
  });

  test('a Viewer has no Invite link', async ({ page }) => {
    const { schoolId } = await signIn(page, 'k12-viewer');
    await page.goto(`/${schoolId}/dashboard`);
    await expect(page.locator(`a[href$="/${schoolId}/screens"]`).first()).toBeVisible();
    await expect(page.locator('a[href*="/settings/people"]')).toHaveCount(0);
  });

  test('invoices and API keys keep their tables', async ({ page }) => {
    const { schoolId } = await signIn(page, 'k12-single');
    await page.goto(`/${schoolId}/settings/billing`);
    await expect(page.getByRole('table').first()).toBeVisible();
    await expect(page.getByTestId('invoice-cards')).toBeHidden();
    await expectNoSidewaysScroll(page, 'Billing');

    await page.goto(`/${schoolId}/settings/developer`);
    await expect(page.getByRole('table').first()).toBeVisible();
    await expect(page.getByTestId('api-keys-cards')).toBeHidden();
    await expectNoSidewaysScroll(page, 'API keys & webhooks');
  });

  test('"Report a problem" still floats in its corner', async ({ page }) => {
    const { schoolId } = await signIn(page, 'k12-org');
    await page.goto(`/${schoolId}/settings/integrations`);
    const fab = page.getByTestId('bug-reporter-fab');
    const b = await box(fab);
    expect(b.x + b.width).toBeGreaterThan(1440 - 80);
    await expect(page.getByTestId('bug-reporter-inline')).toHaveCount(0);
  });

  test('the Help button still opens Help and takes focus back on close', async ({ page }) => {
    const { schoolId } = await signIn(page, 'k12-single');
    await page.goto(`/${schoolId}/settings`);
    const button = page.getByRole('button', { name: 'Open help' });
    await button.click();
    const drawer = page.getByRole('dialog', { name: 'Help Center' });
    await expect(drawer).toBeVisible();
    expect(await drawer.evaluate((el) => el === document.activeElement || el.contains(document.activeElement))).toBe(true);
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
    await expect(button).toBeFocused();
  });

  // 2026-12-04 (redesign) — no tab strip on a desktop either: the area's
  // pages are listed in the rail, all of them visible, none scrolled away.
  test('every page of the open area is listed in the rail', async ({ page }) => {
    const { schoolId } = await signIn(page, 'k12-org');
    await page.goto(`/${schoolId}/settings/integrations`);
    await expect(page.getByTestId('settings-tabs-wrap')).toHaveCount(0);
    // 2026-12-11: every area's pages are listed, so the area is named here.
    const pages = page.locator('[data-testid="settings-rail-pages"][data-area="connections"]').getByRole('link');
    await expect(pages).toHaveText(['All', 'Staff sync (Clever)', 'AI', 'Point of sale', 'Live video']);
    for (const link of await pages.all()) await expect(link).toBeInViewport();
  });
});
