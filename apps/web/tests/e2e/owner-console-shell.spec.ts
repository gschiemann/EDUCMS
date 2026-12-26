import { expect, test, type Page } from '@playwright/test';
import { mockOwnerConsole } from './fixtures/owner-console';

/**
 * The owner console's frame in a real browser, at the owner's window and on a
 * phone: the menu, the account, a page that cannot load, an address that names
 * nothing, and the questions asked before something changes for everyone.
 */
const SIZES = { desktop: { width: 1325, height: 758 }, phone: { width: 390, height: 844 } } as const;

const sideways = (page: Page) => page.evaluate(() => {
  const main = document.querySelector('main')!;
  return Math.max(document.documentElement.scrollWidth - innerWidth, main.scrollWidth - main.clientWidth);
});

test.describe('owner console at the desk', () => {
  test.use({ viewport: SIZES.desktop });

  test('the menu marks the page, folds the developer pages away and holds the account', async ({ page }) => {
    const console_ = await mockOwnerConsole(page);
    await page.goto('/super/bugs');
    const menu = page.getByRole('navigation', { name: 'Business navigation' });
    await expect(menu.locator('[aria-current="page"]')).toHaveText('Bug reports');
    await expect(menu.getByRole('link', { name: 'Scoreboard simulator' })).toBeHidden();
    await menu.getByRole('button', { name: 'For developers' }).click();
    await menu.getByRole('link', { name: 'Scoreboard simulator' }).click();
    await expect(page).toHaveURL(/cts-simulator/);
    await expect(menu.locator('[aria-current="page"]')).toHaveText('Scoreboard simulator');
    await page.reload();
    await expect(menu.locator('[aria-current="page"]')).toBeInViewport({ ratio: 1 });
    const side = page.getByRole('complementary', { name: 'Owner console' });
    await expect(side.getByText('Sam Owner')).toBeInViewport();
    await expect(side.getByRole('button', { name: /^sign out$/i })).toBeInViewport();
    await expect(page.locator('main')).toHaveCount(1);
    expect(console_.errors).toEqual([]);
  });

  test('the language changes the console too', async ({ page }) => {
    const console_ = await mockOwnerConsole(page);
    await page.goto('/super/customers');
    await page.getByRole('banner').getByRole('button', { name: 'SO' }).click();
    await page.getByRole('button', { name: /Español/ }).click();
    await expect(page.getByRole('complementary').getByRole('link', { name: 'Facturas' })).toBeVisible();
    await expect(page.getByRole('complementary').getByRole('button', { name: 'Para desarrolladores' })).toBeVisible();
    expect(console_.errors).toEqual([]);
  });

  test('the first stop skips the menu, and Platform tools opens unfolded', async ({ page }) => {
    await mockOwnerConsole(page);
    await page.goto('/super/customers');
    const skip = page.locator('a[href="#main-content"]');
    await expect(skip).toHaveCount(1);
    await skip.focus();
    await expect(skip).toBeInViewport();
    await skip.press('Enter');
    await expect(page.locator('#main-content')).toBeFocused();
    const menu = page.getByRole('navigation', { name: 'Business navigation' });
    await menu.getByRole('button', { name: 'For developers' }).click();
    await menu.getByRole('link', { name: 'Platform tools' }).click();
    await page.waitForLoadState('networkidle');
    await expect(page.locator('#platform-tools > summary')).toBeInViewport();
    await expect(page.getByPlaceholder(/Search tenants/)).toBeVisible();
  });

  test('an address that names nothing answers at once, with the way back', async ({ page }) => {
    const console_ = await mockOwnerConsole(page);
    for (const [path, sentence, back] of [
      ['/super/bugs/does-not-exist', 'There is no bug report at this address', 'See all bug reports'],
      ['/super/customers/does-not-exist', 'There is no customer at this address', 'See all customers'],
    ]) {
      await page.goto(path);
      await expect(page.getByText(sentence)).toBeVisible({ timeout: 3_000 });
      await expect(page.getByRole('link', { name: back })).toBeVisible();
      expect(console_.calls.filter((c) => path.endsWith(c.path)), path).toHaveLength(1);
    }
  });

  test('a list that failed says so and Try again brings it', async ({ page }) => {
    const console_ = await mockOwnerConsole(page, { failing: ['/super/customers'] });
    await page.goto('/super/customers');
    const retry = page.getByRole('alert').getByRole('button', { name: 'Try again' });
    await expect(retry).toBeVisible({ timeout: 15_000 });
    console_.failing.clear();
    await retry.click();
    await expect(page.getByText('Northstar Learning').first()).toBeVisible();
  });

  test('the home page says what needs the owner, and a failed screen count never stays on loading', async ({ page }) => {
    const console_ = await mockOwnerConsole(page);
    await page.goto('/super');
    const health = page.getByRole('region', { name: 'Does anything need me?' });
    await expect(health.getByText('3 screens are offline, of 22')).toBeVisible();
    await expect(health.getByText('1 new bug report')).toBeVisible();
    await expect(health.getByText('2 customers have not put anything on a screen yet')).toBeVisible();
    console_.failing.add('/super/tenants');
    await page.goto('/super?tools=1');
    await expect(health.getByText('Screens and alerts could not be checked')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/No tenants match/)).toHaveCount(0);
    console_.failing.clear();
    await health.getByRole('button', { name: 'Try again' }).click();
    await expect(health.getByText('3 screens are offline, of 22')).toBeVisible();
  });

  test('a change for every customer, or over a game, asks first', async ({ page }) => {
    const console_ = await mockOwnerConsole(page);
    const writes = () => console_.calls.filter((c) => c.method !== 'GET' && /ai|games/.test(c.path));
    await page.goto('/super/ai');
    const design = page.getByLabel('Design runs on');
    await expect(design.locator('option', { hasText: 'Claude' })).toHaveCount(0);
    await design.selectOption('google:standard');
    const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog'));
    await expect(dialog.getByText(/Gemini standard, for every customer/)).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel' }).last().click();
    await expect(design).toHaveValue('openai:premium');
    await page.goto('/super/cts-simulator');
    await page.getByRole('button', { name: /Rivera High vs Lakeside/ }).click();
    await page.getByRole('button', { name: /rehearsal/i }).click();
    await expect(dialog.getByText(/Rivera High – Lakeside\. It is 2–1 now/)).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel' }).last().click();
    expect(writes()).toEqual([]);
  });
});

test.describe('owner console on a phone', () => {
  test.use({ viewport: SIZES.phone, hasTouch: true });

  test('every page is one reach away, More closes on a choice, and nothing runs off the side', async ({ page }) => {
    const console_ = await mockOwnerConsole(page);
    await page.goto('/super');
    const bar = page.getByRole('navigation', { name: 'Business navigation' });
    for (const name of ['Overview', 'Customers', 'Invoices', 'Profit']) await expect(bar.getByRole('link', { name })).toBeInViewport();
    expect((await page.getByRole('banner').boundingBox())!.height).toBeLessThanOrEqual(74);
    await page.locator('#mobile-more-tab').click();
    const sheet = page.getByTestId('more-sheet');
    await expect(sheet.getByRole('button', { name: /Español/ })).toBeVisible();
    await expect(sheet.getByRole('button', { name: /^sign out$/i })).toBeVisible();
    await sheet.getByRole('link', { name: 'AI', exact: true }).click();
    await expect(page).toHaveURL(/\/super\/ai/);
    await expect(sheet).toHaveCount(0);
    for (const path of ['/super/ai', '/super', '/super/customers', '/super/profit', '/super/bugs', '/super/efficiency', '/super/test-integrations', '/super/cts-simulator']) {
      await page.goto(path);
      await expect(page.locator('main h1').first()).toBeVisible();
      await page.waitForLoadState('networkidle');
      expect(await sideways(page), path).toBeLessThanOrEqual(1);
    }
    expect(console_.errors).toEqual([]);
  });

  test('a customer is a card: nothing is cut off, and a tap anywhere on it opens their page', async ({ page }) => {
    await mockOwnerConsole(page);
    await page.goto('/super/customers');
    const card = page.getByTestId('customer-row').first();
    await expect(card).toBeVisible();
    await expect(card.getByText('Per month')).toBeVisible();
    const cut = await card.evaluate((row) => {
      const box = row.closest('table')!.parentElement!;
      return { inside: box.scrollWidth - box.clientWidth, page: document.documentElement.scrollWidth - window.innerWidth };
    });
    expect(cut.inside).toBeLessThanOrEqual(1);
    expect(cut.page).toBeLessThanOrEqual(1);
    const size = (await card.boundingBox())!;
    await card.tap({ position: { x: size.width / 2, y: size.height - 8 } });
    await expect(page).toHaveURL(/\/super\/customers\/c1$/);
  });

  test('the chosen section of a customer’s page is in sight', async ({ page }) => {
    await mockOwnerConsole(page);
    await page.goto('/super/customers/c1#customer-activity');
    const tab = page.getByRole('tab', { name: 'Activity' });
    await expect(tab).toHaveAttribute('aria-selected', 'true');
    await expect(tab).toBeInViewport({ ratio: 1 });
  });

  test('a bug report opens from the list', async ({ page }) => {
    await mockOwnerConsole(page);
    await page.goto('/super/bugs');
    await page.getByRole('link', { name: /playlist preview stays black/ }).tap();
    await expect(page).toHaveURL(/\/super\/bugs\/b1$/);
    await expect(page.getByText('Browser & device')).toBeVisible();
  });
});
