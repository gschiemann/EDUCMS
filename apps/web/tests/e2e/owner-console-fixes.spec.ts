/**
 * The owner's console (2026-12-25): the tools that looked finished and were
 * not, at the owner's own window (1325×758), in both engines, over a mocked
 * API that remembers what was written to it.
 *
 *   1. "Create another" on New customer opens an empty form;
 *   2. an older plan button names the customer and each change before it acts;
 *   3. Player updates has its Save bar and its list of versions, asks before a
 *      menu link drops a change, and says so when the server fails;
 *   4. an invoice changes only after the owner agrees;
 *      it opens from a link, and by its own address;
 *   5. a problem report is closed as fixed with a note, and reopened.
 *
 * `OWNER_CONSOLE_SHOTS=<dir>` also saves a picture of every page, taken before
 * the check, so the same run draws the older version of the page too.
 */
import { test, expect, type Page } from '@playwright/test';
import { E2E_ORIGIN } from './helpers/e2e-origin';

const SHOTS = process.env.OWNER_CONSOLE_SHOTS;
const now = new Date().toISOString();
const PAID_UNTIL = '2027-07-01T00:00:00.000Z';

type Write = { method: string; path: string; body: Record<string, unknown> };

async function open(page: Page, locale = 'en') {
  const writes: Write[] = [];
  const server = { down: false };
  const user = { id: 'me', email: 'owner@example.test', role: 'SUPER_ADMIN', tenantId: 'hq', tenantSlug: 'hq', canTriggerPanic: true };
  let otaWindow: Record<string, unknown> = { start: null, end: null, timezone: null };
  let canary: Record<string, unknown> = { percent: 100, setAt: null, autoPromote: true, soakHours: 24 };
  const invoice = {
    id: 'i1', number: 'LIN-1', amountCents: 120000, currency: 'usd', poNumber: 'PO-1', periodStart: null, periodEnd: null,
    sentAt: '2026-12-01T00:00:00Z', dueAt: '2099-01-01T00:00:00Z', paidAt: null as string | null, status: 'SENT', overdue: false, notes: null,
  };
  const bug: Record<string, unknown> = {
    id: 'bug-1', status: 'NEW', createdAt: now, description: 'The Screens page is blank after I sign in.',
    reporter: { userId: 'u-1', email: 'admin@school.example', tenantSlug: 'lincoln' }, pathname: '/lincoln/screens',
    screenshotUrl: null, aiConfidence: null, aiCostUsd: null, approvedById: null, approvedAt: null, fixBranchName: null,
    fixPrNumber: null, fixCommitSha: null, shippedAt: null, rejectedReason: null,
    capturedContext: {
      v: 1, clientTs: 0, url: 'https://app.example/lincoln/screens', pathname: '/lincoln/screens', pageTitle: 'Screens',
      reporter: { userId: 'u-1', email: 'admin@school.example', role: 'SCHOOL_ADMIN', tenantId: 't-1', tenantSlug: 'lincoln' },
      browser: { userAgent: 'test', language: 'en', viewport: { w: 1280, h: 800 }, dpr: 1, chromiumMajor: null },
      breadcrumbs: [], networkFailures: [], consoleEntries: [], reactQuery: [],
    },
    serverContext: {
      v: 1, serverTs: 0, apiCommitSha: null, apiUptimeSec: null, infraHealth: { db: 'ok', redis: 'ok' }, reporterAuditLog: [], tenantAuditLog: [],
    },
    aiAnalysis: { kind: 'unconfigured', error: 'The automatic analysis is not set up.' },
  };
  const screenOn = (id: string, playerVersion: string) => ({ id, name: id, status: 'ONLINE', lastPingAt: now, playerVersion, playerVersionAt: now });

  await page.setViewportSize({ width: 1325, height: 758 });
  await page.context().addCookies([{ name: 'venueos_locale', value: locale, url: E2E_ORIGIN }]);
  await page.route('**/api/v1/**', (route) => {
    const headers = {
      'Access-Control-Allow-Origin': E2E_ORIGIN, 'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with',
      'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
    };
    const request = route.request();
    const method = request.method();
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers, body: '' });
    const path = new URL(request.url()).pathname.replace(/^.*\/api\/v1/, '');
    const sent = method === 'GET' ? {} : ((request.postDataJSON() ?? {}) as Record<string, unknown>);
    if (method !== 'GET' && (path.startsWith('/super') || path.startsWith('/bugs') || path.startsWith('/tenants/me'))) writes.push({ method, path, body: sent });

    // The release list never answers here: the page has to work without it.
    if (server.down && path === '/player/latest-version') return undefined;
    if (server.down && path.startsWith('/tenants/me/')) return route.fulfill({ status: 500, contentType: 'application/json', headers, body: '{}' });

    let body: unknown = path.endsWith('s') ? [] : {};
    if (path === '/auth/me') body = user;
    if (path === '/tenants') body = { id: 'hq', name: 'Owner', slug: 'hq', vertical: 'K12', emergencyStatus: 'INACTIVE', emergencyEnabled: true, emergencyEnabledEffective: true };
    if (path === '/tenants/accessible') body = [{ id: 'hq', name: 'Owner', slug: 'hq' }];
    if (path === '/super/business') body = { revenue: { committedMonthlyCents: 0 }, receivables: { overdueCents: 0 }, profit: { monthlyCostCents: 0, estimatedMonthlyProfitCents: 0, marginPercent: null, coverage: 'complete' } };
    if (path === '/super/activation-funnel') return route.fulfill({ status: 500, contentType: 'application/json', headers, body: '{}' });
    if (path === '/super/customers' && method === 'GET') body = { rows: [], total: 0, page: 1, pageSize: 25, pages: 1 };
    if (path === '/super/customers/invoices') body = { rows: [{ ...invoice, customerId: 'c1', customerName: 'Lincoln High' }], total: 1, page: 1, pageSize: 25, pages: 1 };
    if (path === '/super/customers/c1/invoices/i1/document' || path === '/super/customers/invoices/i1/document') {
      body = { seller: { name: 'VenueOS' }, customer: { name: 'Lincoln High', slug: 'lincoln' }, invoice, branding: null, lines: [{ descriptionCode: 'subscription', description: '', quantity: 1, unitAmountCents: 120000, totalCents: 120000 }] };
    }
    if (path === '/super/tenants') {
      body = [{
        id: 'c1', name: 'Lincoln High', slug: 'lincoln', vertical: 'K12', parentId: null, createdAt: '2026-09-01T00:00:00Z', tier: 'ANNUAL',
        status: 'PAST_DUE', billingMode: 'PURCHASE_ORDER', seatLimit: 40, seatsUsed: 4, atLimit: false, monthlyPriceCents: 2000,
        expiresAt: PAID_UNTIL, notes: 'On paper', screensOnline: 4,
      }, {
        id: 'c2', name: 'Beta Church', slug: 'beta', vertical: 'K12', parentId: null, createdAt: '2026-09-01T00:00:00Z', tier: 'STANDARD',
        status: 'ACTIVE', billingMode: 'CARD', seatLimit: 10, seatsUsed: 2, atLimit: false, monthlyPriceCents: 2000,
        expiresAt: '2026-11-15T00:00:00.000Z', notes: null, screensOnline: 2,
      }];
    }
    if (path === '/super/customers' && method === 'POST') body = { id: 'c9', slug: 'sample', starterLink: { url: 'https://example.invalid/claim-account/x', expiresAt: PAID_UNTIL } };
    if (path === '/super/customers/c1') {
      body = {
        id: 'c1', name: 'Lincoln High', slug: 'lincoln', vertical: 'K12', createdAt: '2026-09-01T00:00:00Z', archived: false, status: 'active', seatsUsed: 4,
        license: {
          plan: 'ANNUAL', status: 'ACTIVE', billingMode: 'INVOICE', seatLimit: 40, monthlyPriceCents: 2000, renewalDate: PAID_UNTIL, contractRenewalDate: PAID_UNTIL,
          expiresAt: PAID_UNTIL, poNumber: 'PO-1', notes: null, suspendedAt: null, suspendReason: null, stripeManaged: false,
        },
        cardCheckout: false, locations: [], admins: [], starterLogin: { state: 'claimed', createdAt: null, expiresAt: null, claimedAt: null, ownerEmail: null },
        invoices: [invoice], branding: null, activity: [],
      };
    }
    if (path === '/super/customers/c1/invoices/i1') { Object.assign(invoice, sent); body = invoice; }
    if (path === '/screens') body = [screenOn('Front Entrance', '1.1.52'), screenOn('Main Office', '1.1.52'), screenOn('Cafeteria', '1.1.49')];
    if (path === '/player/latest-version') body = { versionName: '1.1.52', versionCode: 152, source: 'github' };
    if (path === '/tenants/me/auto-update-player') body = { enabled: false };
    if (path === '/tenants/me/ota-window') { if (method === 'PUT') otaWindow = sent; body = otaWindow; }
    if (path === '/tenants/me/canary-rollout') { if (method === 'PUT') canary = { ...canary, ...sent }; body = canary; }
    if (path === '/bugs/bug-1/close') Object.assign(bug, { status: 'SHIPPED', shippedAt: now, rejectedReason: sent.note });
    if (path === '/bugs/bug-1/reopen') Object.assign(bug, { status: 'NEW', shippedAt: null });
    if (path.startsWith('/bugs/bug-1')) body = bug;
    return route.fulfill({ status: 200, contentType: 'application/json', headers, body: JSON.stringify(body) });
  });
  await page.route('**/api/build-info', (route) => route.fulfill({ contentType: 'application/json', body: '{}' }));
  await page.addInitScript((u) => {
    localStorage.setItem('edu_cms_eula_accepted_v1.0', '1');
    const b64 = (v: unknown) => btoa(JSON.stringify(v)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
    sessionStorage.setItem('edu_cms_token', `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: u.id, tenantId: u.tenantId, role: u.role, exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`);
    sessionStorage.setItem('edu_cms_user', JSON.stringify(u));
  }, user);
  return Object.assign(writes, { server });
}

/** Let what the last click started settle, then picture it. */
const shot = async (page: Page, name: string, engine: string) => {
  if (!SHOTS) return;
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${SHOTS}/${name}-${engine}.png` });
};

test('New customer: "Create another" opens an empty form', async ({ page, browserName }) => {
  const writes = await open(page);
  await page.goto('/super/customers/new', { waitUntil: 'domcontentloaded' });
  const name = page.getByLabel('Organization name');
  await expect(name).toBeVisible({ timeout: 30_000 });
  await name.fill('Lincoln High');
  await page.getByLabel(/^Owner email/).fill('owner@example.invalid');
  const kept = [page.getByLabel('Custom package name'), page.getByLabel('PO number'), page.getByLabel(/^Owner first name/)];
  for (const field of kept) await field.fill('Lincoln');
  await page.getByRole('button', { name: 'Create customer' }).dblclick();
  await expect(page.getByTestId('customer-created')).toBeVisible();
  await page.getByRole('button', { name: 'Create another' }).click();
  await expect(name).toBeVisible();
  await shot(page, '1-create-another', browserName);
  await expect(name).toHaveValue('');
  for (const field of kept) await expect(field).toHaveValue('');
  await expect(page.getByLabel(/^Owner email/)).toHaveValue('');
  expect(writes.filter((w) => w.path === '/super/customers')).toHaveLength(1);
});

for (const locale of ['en', 'es', 'zh'] as const) {
  test(`older plan button (${locale}): names the customer and each change, and only then acts`, async ({ page, browserName }) => {
    const writes = await open(page, locale);
    await page.goto('/super', { waitUntil: 'domcontentloaded' });
    await page.locator('summary').filter({ hasText: /Advanced platform tools|avanzadas|高级/ }).click({ timeout: 30_000 });
    const standard = page.getByRole('row').filter({ hasText: 'Lincoln High' }).getByRole('button', { name: 'Standard', exact: true });
    const dialog = page.getByRole('dialog');
    await standard.click();
    await expect(dialog.locator('input')).toHaveValue('25');
    // Not a number: the box stays, says what is wrong, and keeps what was typed.
    // Typed as a person does: the box has the cursor and its text is selected.
    await page.keyboard.type('abc');
    await dialog.locator('input').press('Enter');
    await shot(page, `2-seats-not-a-number-${locale}`, browserName);
    await expect(dialog.locator('input')).toHaveValue('abc');
    await expect(dialog).toContainText(/whole number|número entero|整数/);
    await dialog.locator('input').fill('25');
    await dialog.locator('input').press('Enter');
    await expect(dialog.locator('input')).toHaveCount(0);
    await shot(page, `2-plan-change-${locale}`, browserName);
    await expect(dialog).toContainText('Lincoln High');
    await expect(dialog).toContainText('40 → 25');
    await expect(dialog).toContainText('2027');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    expect([...writes]).toEqual([]);

    await standard.click();
    await dialog.locator('input').press('Enter');
    await expect(dialog).toContainText('40 → 25');
    await dialog.getByRole('button').last().click();
    await expect.poll(() => writes.length).toBe(1);
    // Nothing about the date, the price or the notes is sent.
    expect(Object.keys(writes[0].body).filter((k) => /price|expires|notes/i.test(k))).toEqual([]);
    expect(writes[0].body).toMatchObject({ tier: 'STANDARD', seatLimit: 25, billingMode: 'INVOICE' });
  });
}

// The dialog's sentences are composed when the button is pressed, so the page
// must be in the test's language first: Spanish and Chinese arrive after English.
const TOOLS_HEADING = { en: /Advanced platform tools/, es: /avanzadas/, zh: /高级/ } as const;

for (const [locale, free] of [['en', 'Free, with no end date'], ['es', 'Gratis, sin fecha de fin'], ['zh', '免费，无截止日期']] as const) {
  test(`"Comp seats" (${locale}) says it is free with no end date, and that a card subscription goes on`, async ({ page, browserName }) => {
    const writes = await open(page, locale);
    await page.goto('/super', { waitUntil: 'domcontentloaded' });
    await page.locator('summary').filter({ hasText: TOOLS_HEADING[locale] }).click({ timeout: 30_000 });
    await page.getByRole('row').filter({ hasText: 'Beta Church' }).getByRole('button', { name: 'Comp seats' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.locator('input').press('Enter');
    await expect(dialog).toContainText(free);
    await shot(page, `2-comp-${locale}`, browserName);
    await expect(dialog).toContainText('2026');
    await expect(dialog).toContainText(/does not cancel a card subscription|no cancela una suscripción|不会取消银行卡订阅/);
    await dialog.getByRole('button').last().click();
    await expect.poll(() => writes.map((w) => [w.path, w.body])).toEqual([['/super/tenants/c2/comp', { seatLimit: 10 }]]);
  });
}

test('Player updates: the versions are listed and a change can be saved', async ({ page, browserName }) => {
  const writes = await open(page);
  await page.goto('/super/player-updates', { waitUntil: 'domcontentloaded' });
  const percent = page.locator('#canary-percent');
  await expect(percent).toBeVisible({ timeout: 30_000 });
  await percent.fill('10');
  await shot(page, '3-player-updates', browserName);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/3-player-updates-full-${browserName}.png`, fullPage: true });
  const details = page.getByTestId('player-updates-details');
  await expect(details).toContainText('v1.1.52');
  await expect(details).toContainText('v1.1.49');
  // A link in the console's own menu, outside the page.
  await page.locator('a[href="/super/customers"]:visible').first().click();
  const leave = page.getByRole('alertdialog');
  await expect(leave).toBeVisible();
  await shot(page, '3-player-updates-leave', browserName);
  await leave.getByRole('button').first().click();
  await expect(leave).toHaveCount(0);
  await expect(page).toHaveURL(/player-updates/);
  await expect(percent).toHaveValue('10');
  const save = page.getByTestId('settings-save');
  await expect(save).toBeInViewport();
  await save.click();
  // Fewer screens than before: the panel asks, as it always has.
  await page.getByRole('dialog').getByRole('button').last().click();
  await expect.poll(() => writes.map((w) => [w.path, w.body.percent])).toEqual([['/tenants/me/canary-rollout', 10]]);
  await expect(page.getByTestId('settings-save-bar')).toHaveCount(0);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(percent).toHaveValue('10', { timeout: 30_000 });
});

test('Player updates: a server that fails is said, never drawn as "Off"', async ({ page, browserName }) => {
  const { server } = await open(page);
  server.down = true;
  await page.goto('/super/player-updates', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 30_000 });
  if (SHOTS) await page.waitForTimeout(9_000); // the app asks three more times first
  await shot(page, '3-player-updates-failed', browserName);
  const retry = page.getByRole('button', { name: 'Retry' });
  await expect(retry).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('Off (recommended)')).toHaveCount(0);
  server.down = false;
  await retry.click();
  await expect(page.locator('#canary-percent')).toHaveValue('100');
});

test('Invoice: opens from the list, from the customer and by its own address', async ({ page, browserName }) => {
  await open(page);
  const document = page.locator('#invoice-print');
  await page.goto('/super/invoices', { waitUntil: 'domcontentloaded' });
  const link = page.locator('a[href^="/super/invoices/i1"]');
  await link.click({ timeout: 30_000 });
  await expect(page).toHaveURL(/\/super\/invoices\/i1/);
  await shot(page, '6-invoice-from-list', browserName);
  await expect(document).toContainText('LIN-1');

  await page.goto('/super/customers/c1', { waitUntil: 'domcontentloaded' });
  await page.getByRole('tab', { name: 'Billing' }).click({ timeout: 30_000 });
  await link.click();
  await expect(document).toContainText('$1,200.00');

  await page.goto('/super/invoices/i1', { waitUntil: 'domcontentloaded' });
  await shot(page, '6-invoice-own-address', browserName);
  await expect(document).toContainText('Lincoln High', { timeout: 30_000 });
});

test('Invoice: paid, past due and void each ask first', async ({ page, browserName }) => {
  const writes = await open(page);
  await page.goto('/super/customers/c1', { waitUntil: 'domcontentloaded' });
  await page.getByRole('tab', { name: 'Billing' }).click({ timeout: 30_000 });
  const dialog = page.getByRole('dialog');
  const paid = page.getByRole('button', { name: 'Mark paid', exact: true });
  await expect(paid).toBeVisible({ timeout: 30_000 });
  await paid.scrollIntoViewIfNeeded();
  for (const [name, picture] of [['Void', '4-invoice-void'], ['Mark past due', '4-invoice-past-due'], ['Mark paid', '4-invoice-paid']] as const) {
    await page.getByRole('button', { name, exact: true }).click();
    await shot(page, picture, browserName);
    await expect(dialog).toContainText('Lincoln High, $1,200.00');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  }
  expect([...writes]).toEqual([]);
  await paid.click();
  await dialog.getByRole('button', { name: 'Mark paid' }).click();
  await expect.poll(() => writes.map((w) => w.body)).toEqual([{ status: 'PAID' }]);
  await expect(paid).toHaveCount(0);
});

test('Problem report: closed as fixed with a note, then reopened', async ({ page, browserName }) => {
  const writes = await open(page);
  await page.goto('/super/bugs/bug-1', { waitUntil: 'domcontentloaded' });
  const approve = page.getByRole('button', { name: /Approve/ });
  await expect(approve).toBeVisible({ timeout: 30_000 });
  await approve.scrollIntoViewIfNeeded();
  await shot(page, '5-bug-open', browserName);
  const close = page.getByRole('button', { name: 'Close as fixed' });
  await close.click();
  await page.getByRole('textbox').last().fill('The menu was renamed.');
  await shot(page, '5-bug-note', browserName);
  await close.click();
  await expect(page.getByText('Closed as fixed')).toBeVisible();
  await expect(page.getByText('The menu was renamed.')).toBeVisible();
  await shot(page, '5-bug-closed', browserName);
  await page.getByRole('button', { name: 'Reopen' }).click();
  await expect(approve).toBeVisible();
  expect([...writes]).toEqual([
    { method: 'POST', path: '/bugs/bug-1/close', body: { note: 'The menu was renamed.' } },
    { method: 'POST', path: '/bugs/bug-1/reopen', body: {} },
  ]);
});
