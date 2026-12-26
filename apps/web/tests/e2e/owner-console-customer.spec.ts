/**
 * A customer's page, used the way the owner uses it (2026-12-26), at the
 * owner's own window (1325×758) and on a phone, in both engines:
 *
 *   1. the customer said yes: one button opens their dashboard, a line there
 *      says whose it is and until when, "Leave" comes back to this page;
 *   2. a missing second sign-in step is said here, with the way to set it up;
 *   3. an open invoice is settled in the list of all invoices;
 *   4. the changes read as sentences, in three languages;
 *   5. back from a customer the list is as it was left, and the menu's
 *      "Customers" shows everyone;
 *   6. what needs the customer's approval is said above the form, and a
 *      customer with a lock opens the page where VenueOS asks them.
 *
 * Every request is mocked. OWNER_CONSOLE_SHOTS=<folder> keeps the pictures.
 */
import { test, expect, type Page } from '@playwright/test';
import { emptyDistrictReadiness } from '../fixtures/api-contract';
import { mockOwnerConsole, owner, ownerConsoleAnswers } from './fixtures/owner-console';

const SHOTS = process.env.OWNER_CONSOLE_SHOTS;
const look = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/customer-${name}-${test.info().project.name}.png`, animations: 'disabled' });
};
const SIZES = { desktop: { width: 1325, height: 758 }, phone: { width: 390, height: 844 } };
const ORGS = [
  { id: 'internal', slug: 'internal', name: 'VenueOS Lab', vertical: 'CORPORATE', parentId: null, supportAccess: 'internal' },
  { id: 'c1', slug: 'northstar', name: 'Northstar Learning', vertical: 'K12', parentId: null, supportAccess: 'grant' },
];
const until = () => new Date(Date.now() + 3 * 3_600_000).toISOString();
const access = () => ({
  internal: false, reach: 'grant', pending: [], history: [], locations: [],
  active: {
    id: 'g1', tenantId: 'c1', kind: 'REQUEST', status: 'ACTIVE', active: true, reason: 'Set up the first screens', note: null, scopeTenantIds: [],
    requestedDurationMinutes: 240, requestedByEmail: owner.email, decidedByEmail: 'admin@example.invalid', revokedByEmail: null,
    createdAt: new Date().toISOString(), decidedAt: new Date().toISOString(), startsAt: new Date().toISOString(), expiresAt: until(), revokedAt: null,
  },
});
const HISTORY = [
  ['CUSTOMER_PAID_YEAR', { termStart: '2026-12-26T12:00:00Z', termEnd: '2027-12-26T12:00:00Z', invoice: 'ARC-2026-1042' }],
  ['CUSTOMER_LICENSE_UPDATED', { before: { seatLimit: 12, status: 'ACTIVE' }, after: { seatLimit: 24, status: 'ACTIVE' }, changed: ['seatLimit', 'poNumber'] }],
  ['CUSTOMER_STARTER_EMAIL_REQUESTED', { email: 'admin@example.invalid' }],
  ['CUSTOMER_STARTER_LINK_ISSUED', { reissued: false }],
  ['CUSTOMER_CREATED', { name: 'Northstar Learning' }],
].map(([action, details], i) => ({ id: `a${i}`, action, at: new Date(Date.now() - i * 5_400_000).toISOString(), by: owner.email, details }));

/** What the customer's own dashboard asks for: a new customer without screens. */
const INSIDE: Record<string, unknown> = {
  '/branding/me': { displayName: 'Northstar Learning' }, '/branding/context': {}, '/tenants/children': { districtId: 'c1', children: [] },
  '/emergency/active': { alerts: [] }, '/emergency/readiness/district': emptyDistrictReadiness(),
  '/emergency/targets': { tenantId: 'c1', tenantName: 'Northstar Learning', allScreensCount: 0, groups: [], screens: [] },
  '/submissions/pending-counts': { byTenant: [], total: 0 }, '/deployments': { deployments: [] }, '/audit': { items: [], total: 0 },
  '/assets/storage-summary': { totalBytes: 0, totalFiles: 0, images: { bytes: 0, files: 0 }, videos: { bytes: 0, files: 0 }, other: { bytes: 0, files: 0 } },
};

/** The session's organization, as the server would know it after a switch. */
async function open(page: Page, path: string, opts: { locale?: 'en' | 'es' | 'zh'; refuse?: string; notAsked?: boolean } = {}) {
  let at = 'internal';
  const org = () => ORGS.find((o) => o.id === at)!;
  const me = () => ({ ...owner, tenantId: at, tenantSlug: org().slug, tenantName: org().name });
  const server = await mockOwnerConsole(page, {
    locale: opts.locale,
    answers: (route, method, body) => {
      if (route === '/tenants/switch' && method === 'POST') {
        if (opts.refuse) return { status: 403, json: { statusCode: 403, code: opts.refuse, message: 'no' } };
        at = String(body.tenantId);
        const claims = Buffer.from(JSON.stringify({ sub: owner.id, tenantId: at, role: owner.role, exp: 4102444800 })).toString('base64');
        return { json: { access_token: `fixture.${claims}.fixture`, user: me() } };
      }
      if (route === '/tenants/accessible') return { json: { current: at, tenants: ORGS.map((o) => (opts.notAsked && o.id === 'c1' ? { ...o, supportAccess: null } : o)) } };
      if (route === '/tenants' || route === '/tenants/me') return { json: org() };
      if (route === '/auth/me' || route === '/users/me') return { json: me() };
      if (route === '/super/customers/c1/support-access') return { json: opts.notAsked ? { ...access(), active: null, reach: null } : access() };
      if (route === '/super/customers/c1') {
        const customer = ownerConsoleAnswers(route) as { starterLogin: object };
        return { json: { ...customer, activity: HISTORY, ...(opts.notAsked ? { starterLogin: { ...customer.starterLogin, state: 'set_up' } } : {}) } };
      }
      return at === 'internal' || route.startsWith('/super') ? undefined : { json: INSIDE[route] ?? [] };
    },
  });
  await page.goto(path, { waitUntil: 'domcontentloaded' });
  return server;
}
const noSideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

for (const [size, viewport] of Object.entries(SIZES)) {
  test.describe(size, () => {
    test.use({ viewport });

    test('into the customer’s dashboard and back', async ({ page }) => {
      const server = await open(page, '/super/customers/c1#customer-access');
      const button = page.getByRole('button', { name: 'Open their dashboard' });
      await expect(button).toBeVisible({ timeout: 30_000 });
      await look(page, `access-${size}`);
      await button.click();
      await expect(page).toHaveURL(/\/northstar\/dashboard/);
      const bar = page.getByTestId('staff-inside-bar');
      await expect(bar).toContainText('You are in Northstar Learning as VenueOS support, until');
      await expect(bar).toBeInViewport({ ratio: 1 });
      // The dashboard itself is there, not an error page under our line.
      await expect(page.getByRole('main').getByRole('heading').first()).toBeVisible();
      await expect(page.getByText("This page couldn't load")).toHaveCount(0);
      // The shield stands beside the sentence, also on a phone.
      const [icon, sentence] = [await bar.locator('svg').first().boundingBox(), await bar.locator('span').first().boundingBox()];
      expect(sentence!.x).toBeGreaterThan(icon!.x + icon!.width);
      expect(await noSideways(page)).toBeLessThanOrEqual(0);
      await look(page, `inside-${size}`);
      await bar.getByRole('button', { name: 'Leave' }).click();
      await expect(page).toHaveURL(/\/super\/customers\/c1#customer-access$/);
      await expect(button).toBeVisible();
      await expect(bar).toHaveCount(0);
      expect(server.calls.filter((c) => c.path === '/tenants/switch').map((c) => JSON.parse(c.body!).tenantId)).toEqual(['c1', 'internal']);
      expect(server.errors).toEqual([]);
    });

    test('an open invoice is settled in the list of all invoices', async ({ page }) => {
      const server = await open(page, '/super/invoices');
      const row = page.getByRole('article').filter({ hasText: 'ARC-2026-1042' });
      await expect(row.getByRole('button', { name: 'Mark paid' })).toBeVisible({ timeout: 30_000 });
      expect(await noSideways(page)).toBeLessThanOrEqual(0);
      // Safari drew its own drop-down about half as tall as the fields beside it.
      expect((await page.getByLabel('Invoice status').boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await look(page, `invoices-${size}`);
      await row.getByRole('button', { name: 'Mark paid' }).click();
      const dialog = page.getByRole('dialog').or(page.getByRole('alertdialog'));
      await expect(dialog).toContainText('Northstar Learning, $840.00');
      await dialog.getByRole('button', { name: 'Mark paid' }).click();
      await expect.poll(() => server.calls.filter((c) => c.method === 'PATCH').map((c) => [c.path, c.body])).toEqual([
        ['/super/customers/c1/invoices/i1', '{"status":"PAID"}'],
      ]);
    });
  });
}

test('a missing second sign-in step is said here, with the way to set it up', async ({ page }) => {
  await page.setViewportSize(SIZES.desktop);
  await open(page, '/super/customers/c1#customer-access', { refuse: 'TENANT_SWITCH_MFA_REQUIRED' });
  await page.getByRole('button', { name: 'Open their dashboard' }).click({ timeout: 30_000 });
  await expect(page.getByText('This customer requires two-step sign-in')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Set it up on your account page' })).toHaveAttribute('href', '/internal/account#sec-mfa');
  await expect(page).toHaveURL(/\/super\/customers\/c1/);
  await look(page, 'two-step');
});

test('a customer’s own forms: every drop-down is as tall as a field', async ({ page }) => {
  for (const viewport of Object.values(SIZES)) {
    await page.setViewportSize(viewport);
    for (const path of ['/super/customers/c1#customer-billing', '/super/customers/c1#customer-people', '/super/customers/new']) {
      await open(page, path);
      await page.reload();
      await expect(page.locator('select:visible').first()).toBeVisible({ timeout: 30_000 });
      const heights = await page.locator('select:visible').evaluateAll((all) => all.map((el) => el.getBoundingClientRect().height));
      expect(Math.min(...heights), path).toBeGreaterThanOrEqual(40);
      await look(page, `${path.split(/[-/]/).pop()}-${viewport.width}`);
    }
  }
});

for (const [locale, sentence] of [['en', 'Paid for 12 months, until'], ['es', 'Pagado por 12 meses, hasta el'], ['zh', '已付 12 个月，有效至']] as const) {
  test(`the changes read as sentences (${locale})`, async ({ page }) => {
    await page.setViewportSize(SIZES.desktop);
    const server = await open(page, '/super/customers/c1#customer-activity', { locale });
    await expect(page.getByText(sentence)).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('#customer-panel-activity')).not.toContainText(/CUSTOMER_|LICENSE_/);
    await look(page, `activity-${locale}`);
    expect(server.errors).toEqual([]);
  });
}

test('back from a customer, the list is as it was left; the menu shows everyone', async ({ page }) => {
  await page.setViewportSize(SIZES.desktop);
  const server = await open(page, '/super/customers');
  const status = page.locator('select[aria-label="Status"]');
  const words = page.getByRole('searchbox');
  const customer = page.getByRole('link', { name: 'Northstar Learning' }).first();
  const lists: string[] = [];
  page.on('request', (r) => { if (r.url().includes('/super/customers?')) lists.push(r.url()); });
  await expect(customer).toBeVisible({ timeout: 30_000 });
  await page.getByText('Filters & sorting').click();
  await status.selectOption('past_due');
  await words.fill('north');
  await expect.poll(() => lists.at(-1)).toMatch(/q=north/);
  const asLeft = async () => {
    await expect(page).toHaveURL(/\/super\/customers$/);
    await expect(status).toBeVisible();
    await expect(status).toHaveValue('past_due');
    await expect(words).toHaveValue('north');
  };

  await customer.click();
  await expect(page.getByRole('tab', { name: 'Support access' })).toBeVisible();
  await page.goBack();
  await asLeft();

  await customer.click();
  await page.getByRole('link', { name: 'All customers' }).click();
  await asLeft();
  // A reload is the same visit.
  await page.reload();
  await asLeft();

  await customer.click();
  await expect(page.getByRole('tab', { name: 'Support access' })).toBeVisible();
  await page.getByRole('navigation').getByRole('link', { name: 'Customers', exact: true }).click();
  await expect(page).toHaveURL(/\/super\/customers$/);
  await expect(status).toHaveValue('');
  await expect(words).toHaveValue('');
  expect(server.errors).toEqual([]);
});

for (const [size, viewport] of Object.entries(SIZES)) {
  test(`a customer who has not said yes: said above the form, and one press to ask them (${size})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const server = await open(page, '/super/customers/c1#customer-locations', { notAsked: true });
    const panel = page.locator('#customer-panel-locations');
    await expect(panel).toContainText('Northstar Learning runs this account now.', { timeout: 30_000 });
    expect(await noSideways(page)).toBeLessThanOrEqual(0);
    await look(page, `approval-${size}`);
    await panel.getByRole('button', { name: 'Ask for support access' }).click();
    const access = page.getByRole('tab', { name: 'Support access' });
    await expect(access).toHaveAttribute('aria-selected', 'true');
    await expect(access).toBeFocused();

    // From the app: the customer is already known to the page, so it is drawn at once, before the
    // address has changed. The tab must still be the one the link names.
    await page.getByRole('link', { name: 'Back to dashboard' }).click();
    await expect(page).toHaveURL(/\/internal\/dashboard/);
    await page.getByRole('button', { name: /VenueOS Lab/ }).filter({ visible: true }).first().click();
    await page.getByRole('button', { name: /Northstar Learning/ }).click();
    await expect(page).toHaveURL(/\/super\/customers\/c1#customer-access$/);
    await expect(access).toHaveAttribute('aria-selected', 'true');
    expect(server.calls.filter((c) => c.path === '/tenants/switch')).toEqual([]);
    expect(server.errors).toEqual([]);
  });
}
