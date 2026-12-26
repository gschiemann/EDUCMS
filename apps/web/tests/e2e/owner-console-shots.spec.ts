/**
 * Pictures of every owner-console page at the owner's window and on a phone.
 * Off unless a folder is named: OWNER_CONSOLE_SHOTS=<folder> (optional
 * OWNER_CONSOLE_LOCALE=es|zh and OWNER_CONSOLE_PAGES=overview,bugs).
 */
import { test } from '@playwright/test';
import { mockOwnerConsole } from './fixtures/owner-console';

const out = process.env.OWNER_CONSOLE_SHOTS;
const locale = (process.env.OWNER_CONSOLE_LOCALE || 'en') as 'en' | 'es' | 'zh';
const PAGES: Record<string, string> = {
  overview: '/super', customers: '/super/customers', customer: '/super/customers/c1', 'customer-new': '/super/customers/new', invoices: '/super/invoices',
  profit: '/super/profit', 'player-updates': '/super/player-updates', 'field-builds': '/super/field-builds', bugs: '/super/bugs', bug: '/super/bugs/b1', ai: '/super/ai',
  efficiency: '/super/efficiency', simulator: '/super/cts-simulator', 'test-integrations': '/super/test-integrations', 'emergency-drill': '/super/emergency-drill',
  'platform-tools': '/super?tools=1#platform-tools', 'bug-unknown': '/super/bugs/does-not-exist', 'customer-unknown': '/super/customers/does-not-exist',
  // The app itself, for the side-by-side comparison of the two menus.
  'app-dashboard': '/internal/settings',
};
const wanted = process.env.OWNER_CONSOLE_PAGES?.split(',') ?? Object.keys(PAGES);

for (const [size, viewport] of Object.entries({ desktop: { width: 1325, height: 758 }, phone: { width: 390, height: 844 } })) {
  test.describe(`${size} pictures`, () => {
    test.skip(!out, 'set OWNER_CONSOLE_SHOTS to a folder');
    test.use({ viewport });
    for (const name of wanted) {
      test(name, async ({ page }) => {
        await mockOwnerConsole(page, { locale });
        await page.goto(PAGES[name]);
        await page.waitForTimeout(name.endsWith('unknown') ? 1500 : 2500);
        await page.screenshot({ path: `${out}/${name}-${size}${locale === 'en' ? '' : `-${locale}`}.png`, animations: 'disabled' });
      });
    }
  });
}
