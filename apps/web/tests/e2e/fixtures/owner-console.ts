/**
 * The owner console (/super) against a mocked API: one signed-in owner and
 * synthetic answers for every request a console page makes. No live service.
 */
import type { Page } from '@playwright/test';
import { E2E_ORIGIN } from '../helpers/e2e-origin';

const DAY = 86_400_000;
const iso = (offsetDays = 0) => new Date(Date.now() + offsetDays * DAY).toISOString();

const customers = [
  { id: 'c1', name: 'Northstar Learning', slug: 'northstar', vertical: 'K12', createdAt: iso(-70), archived: false, plan: 'ANNUAL', billingMode: 'INVOICE', licenseStatus: 'ACTIVE', status: 'past_due', seatLimit: 24, seatsUsed: 18, locations: 3, monthlyPriceCents: 2000, packageName: 'Campus Plus', packagePriceCents: 84000, renewalDate: iso(20), expiresAt: iso(20), lastActivityAt: iso(-1), openInvoiceCents: 84000, overdueInvoices: 1 },
  { id: 'c2', name: 'Juniper Coffee', slug: 'juniper', vertical: 'QSR', createdAt: iso(-60), archived: false, plan: 'MONTHLY', billingMode: 'CARD', licenseStatus: 'ACTIVE', status: 'active', seatLimit: 6, seatsUsed: 4, locations: 1, monthlyPriceCents: 2500, renewalDate: iso(90), expiresAt: null, lastActivityAt: iso(-2), openInvoiceCents: 0, overdueInvoices: 0 },
];

const invoice = { id: 'i1', number: 'ARC-2026-1042', amountCents: 84000, currency: 'usd', poNumber: 'PO-1042', periodStart: iso(-60), periodEnd: iso(-30), sentAt: iso(-60), dueAt: iso(-30), paidAt: null, status: 'SENT', overdue: true, notes: null, attachment: null };

const customerDetail = {
  ...customers[0],
  license: { plan: 'ANNUAL', status: 'ACTIVE', billingMode: 'INVOICE', seatLimit: 24, monthlyPriceCents: 2000, packageName: 'Campus Plus', packagePriceCents: 84000, pooledSeats: true, renewalDate: null, contractRenewalDate: iso(20), poNumber: 'PO-1042', notes: '', suspendedAt: null, suspendReason: null, stripeManaged: false, aiIncluded: true },
  cardCheckout: false,
  locations: [
    { id: 'l1', name: 'North campus', slug: 'north-campus', parentId: 'c1', depth: 1, archived: false, seatsUsed: 8, allocatedSeats: 10 },
    { id: 'l2', name: 'South campus', slug: 'south-campus', parentId: 'c1', depth: 1, archived: false, seatsUsed: 6, allocatedSeats: 8 },
  ],
  admins: [{ id: 'u2', email: 'admin@example.invalid', name: 'Sample Admin', role: 'DISTRICT_ADMIN', status: 'ACTIVE', awaitingSetup: false, atLocation: false }],
  starterLogin: { state: 'pending', createdAt: iso(-70), expiresAt: iso(5), claimedAt: null, ownerEmail: null },
  invoices: [invoice],
  branding: { displayName: 'Northstar Learning', primary: '#4f46e5', accent: '#0ea5e9', logoUrl: null },
  activity: [],
};

const tenants = customers.map((c, i) => ({
  id: c.id, name: c.name, slug: c.slug, vertical: c.vertical, parentId: null, createdAt: c.createdAt, tier: 'ENTERPRISE', status: 'ACTIVE',
  billingMode: c.billingMode, seatLimit: c.seatLimit, seatsUsed: c.seatsUsed, atLimit: false, monthlyPriceCents: c.monthlyPriceCents,
  expiresAt: c.expiresAt, notes: null, screensOnline: i === 0 ? 15 : 4, emergencyActive: false, canaryPercent: 100, openIncidents24h: i === 0 ? 2 : 0,
}));

const bug = (id: string, status: string, description: string) => ({
  id, createdAt: iso(-1), status, description, screenshotUrl: null,
  reporter: { userId: 'u2', email: 'admin@example.invalid', tenantSlug: 'northstar' }, pathname: '/northstar/playlists', aiConfidence: null,
});
const bugs = [
  bug('b1', 'NEW', 'The playlist preview stays black after I change the order'),
  bug('b2', 'SHIPPED', 'Two buttons overlap on my phone'),
];
const bugDetail = {
  ...bugs[0], capturedContext: {
    url: 'https://example.invalid/northstar/playlists', pathname: '/northstar/playlists', pageTitle: 'Playlists', featureFlags: {},
    reporter: { userId: 'u2', email: 'admin@example.invalid', role: 'DISTRICT_ADMIN', tenantId: 'c1', tenantSlug: 'northstar', tenantVertical: 'K12' },
    browser: { userAgent: 'Sample browser', language: 'en-US', viewport: { w: 1325, h: 758 }, dpr: 2, chromiumMajor: null },
    consoleEntries: [], networkFailures: [], breadcrumbs: [], reactQuery: [],
  },
  serverContext: null, aiAnalysis: null, aiCostUsd: null, approvedById: null, approvedAt: null, fixBranchName: null, fixPrNumber: null, fixCommitSha: null, shippedAt: null, rejectedReason: null,
};

const model = (provider: string, tier: string) => ({ id: `${provider}-${tier}`, label: `${{ anthropic: 'Claude', openai: 'GPT', google: 'Gemini' }[provider]} ${tier}`, status: 'active', inputPer1M: 2, outputPer1M: 10 });
const PROVIDERS = ['anthropic', 'openai', 'google'];
const TIERS = ['standard', 'balanced', 'premium'];
const catalog = {
  version: 1, updatedAt: iso(), platformKeys: { anthropic: true, openai: true, google: false },
  tiers: PROVIDERS.map((provider) => ({ provider, tiers: TIERS.map((tier) => ({ tier, family: tier, ceilingOutputPer1M: 20, pinned: null, model: model(provider, tier), fallback: null })) })),
  jobs: [
    { job: 'fast', routes: [], preferred: { provider: 'anthropic', tier: 'standard', model: model('anthropic', 'standard') }, active: { provider: 'anthropic', tier: 'standard', model: model('anthropic', 'standard') }, effort: 'low' },
    { job: 'design', routes: [], preferred: { provider: 'openai', tier: 'premium', model: model('openai', 'premium') }, active: { provider: 'openai', tier: 'premium', model: model('openai', 'premium') }, effort: 'medium' },
  ],
  vision: { provider: 'openai', model: model('openai', 'balanced') }, jobEffort: { fast: 'low', design: 'medium' },
  models: PROVIDERS.flatMap((provider) => TIERS.map((tier) => ({ provider, family: tier, releasedAt: null, retiresAt: null, source: 'seed', ...model(provider, tier) }))),
  lastSync: { at: iso(), adopted: [], priceChanges: [], added: [], unassigned: [], disagreements: [], errors: [] },
  allowance: { perScreenUsd: 1, floorUsd: 5 },
};
const aiUsage = {
  month: '2026-12', resetAt: iso(7), totalPlatformUsd: 12.4, totalOwnKeyUsd: 0, platformByProvider: { openai: 10.1, anthropic: 2.3 },
  orgs: [{ orgTenantId: 'c1', name: 'Northstar Learning', platformUsd: 12.4, ownKeyUsd: 0, calls: 120, screens: 18, includedUsd: 18 }],
};
const game = { id: 'g1', sport: 'water_polo', homeTeam: 'Rivera High', awayTeam: 'Lakeside', homeScore: 2, awayScore: 1, clockMs: 300_000, clockRunning: false, segment: 2, status: 'LIVE', stats: {} };
const stageCounts = { SIGNED_UP: 1, BOARD_CREATED: 1, SCREEN_PAIRED: 0, PUBLISHED: 0, RENDER_PROVEN: 4 };
const funnelRow = (id: string, name: string, stage: string) => ({ id, name, slug: id, vertical: 'K12', signedUpAt: iso(-6), stage, stageReachedAt: iso(-5), daysInStage: 5 });

const page = (rows: unknown[]) => ({ rows, total: rows.length, page: 1, pageSize: 25, pages: 1 });

function answer(path: string, search: URLSearchParams): unknown {
  switch (path) {
    case '/security/csrf': return { token: 'fixture-csrf' };
    case '/super/tenants': return tenants;
    case '/super/business': return {
      asOf: iso(), costs: [], recommendations: [], revenue: { committedMonthlyCents: 94000, activeCustomers: 2, paidScreens: 22, unpricedCustomers: 0 },
      profit: { monthlyCostCents: 18750, estimatedMonthlyProfitCents: 75250, marginPercent: 80.05, coverage: 'partial' }, receivables: { openCents: 84000, overdueCents: 84000 },
    };
    case '/super/business/provider-usage': case '/super/provider-usage': return { asOf: iso(), sources: [] };
    case '/super/capacity': return { enabled: true, thresholds: { warnPct: 70, criticalPct: 85 }, metrics: [], checklist: [], note: 'No samples yet.' };
    case '/super/efficiency': return {
      window: { minutes: 60, from: null, to: null }, requests: { total: 0, bytes: 0, p50LatencyMs: 0, p95LatencyMs: 0 }, topRoutesByBytes: [], topRoutesByRequests: [], slowQueries: [],
      egress: { rollingBytes: 0, rollingGb: 0, budgetGb: 250, usedPct: 0, cacheHitRatioPct: null }, anomaly: { currentHourBytes: 0, baselineAvgBytes: 0, ratio: null, triggered: false },
      efficiency: { score: 100, worstOffenders: [] }, banner: { active: false, message: null }, meta: { budgetGb: 250, slowQueryThresholdMs: 200, note: 'Sample' },
    };
    case '/super/activation-funnel': return {
      customersNotStarted: [{ id: 'riverbend', name: 'Riverbend Library' }, { id: 'juniper', name: 'Juniper Coffee' }],
      recentTenants: [funnelRow('riverbend', 'Riverbend Library', 'SIGNED_UP'), funnelRow('juniper', 'Juniper Coffee', 'BOARD_CREATED')],
      aggregate: { totalTenants: 6, excludedTenants: 0, stageCounts, medianHoursToMilestone: { boardCreated: 1, screenPaired: 2, published: 3, renderProven: 4 }, activationRate: { overall: { reached: 4, total: 6, pct: 67 }, last30Days: { reached: 0, total: 2, pct: 0 } } },
      excluded: { count: 0, note: '' }, meta: { generatedAt: iso(), definition: '' },
    };
    case '/super/customers': {
      const none = search.get('seats') || search.get('renewal') === 'overdue';
      const some = search.get('status') === 'past_due' || search.get('renewal') === 'due30';
      return page(none ? [] : some ? [customers[0]] : customers);
    }
    case '/super/customers/c1': return customerDetail;
    case '/super/customers/invoices': return page([{ ...invoice, customerId: 'c1', customerName: customers[0].name }]);
    case '/bugs': return search.get('status') ? bugs.filter((b) => b.status === search.get('status')) : bugs;
    case '/bugs/b1': return bugDetail;
    case '/super/ai/catalog': return catalog;
    case '/super/ai/usage': return aiUsage;
    case '/sports/games': return [game];
    case '/sports/games/g1': return game;
    case '/super/field-builds/candidates': return { candidates: [] };
    case '/super/field-builds/windows': return { now: iso(), effective: 'none', active: null, windows: [], variables: { configured: false, candidate: null, tenantIds: [], screens: [], expiresAt: null, live: false }, limits: { minMinutes: 15, maxMinutes: 1440, maxPushScreens: 25, pushSettleMs: 60000, gateTtlMs: 30000 } };
    case '/super/emergency-drill': return { armed: true, disabledReason: null, mode: 'on-approval', nowMs: Date.now(), maxAheadMs: DAY, windowMs: 900_000, screens: [{ id: 's1', name: 'Bench screen', eligible: true }], approvals: [] };
    case '/health/integrations': return { generatedAt: iso(), generatedInMs: 10, summary: {}, rows: [{ id: 'comms-email', name: 'Email', category: 'communications', status: 'READY', message: 'Connected', latencyMs: 12, checkedAt: iso() }] };
    case '/tenants/me': case '/tenants': return { id: 'internal', name: 'VenueOS Lab', slug: 'internal', vertical: 'CORPORATE', parentId: null };
    case '/tenants/accessible': return { current: 'internal', tenants: [{ id: 'internal', slug: 'internal', name: 'VenueOS Lab', vertical: 'CORPORATE', parentId: null }] };
    case '/auth/me': case '/users/me': return owner;
    case '/passkeys': return { passkeys: [], max: 10 };
    case '/notifications': return { items: [], notifications: [], unreadCount: 0 };
    case '/screens': return [];
    default:
      if (path.endsWith('/payment-summary')) return { state: 'not_applicable', card: null, nextPayment: null, observedAt: iso() };
      if (path.endsWith('/support-access')) return { internal: false, active: null, pending: [], history: [], locations: customerDetail.locations };
      return {};
  }
}

/** The answer to one path (without /api/v1), for unit tests that need the same shapes. */
export const ownerConsoleAnswers = (path: string) => answer(path.split('?')[0], new URLSearchParams(path.split('?')[1]));

export const owner = { id: 'fixture-owner', role: 'SUPER_ADMIN', tenantId: 'internal', tenantSlug: 'internal', email: 'owner@example.invalid', firstName: 'Sam', lastName: 'Owner', setupComplete: true };

/** Routes that answer 404, like an address nobody has. */
const UNKNOWN = /^\/(bugs|super\/customers)\/does-not-exist/;

export interface OwnerConsole {
  calls: Array<{ path: string; method: string; body: string | null }>;
  errors: string[];
  /** Paths (without /api/v1) that answer 500 until they are taken out again. */
  failing: Set<string>;
}

interface MockOptions {
  locale?: 'en' | 'es' | 'zh';
  failing?: string[];
  /** A spec's own answer to one request; `undefined` leaves it to the fixture. `status` makes it a refusal. */
  answers?: (path: string, method: string, body: Record<string, unknown>) => { status?: number; json: unknown } | undefined;
}

export async function mockOwnerConsole(target: Page, opts: MockOptions = {}): Promise<OwnerConsole> {
  const state: OwnerConsole = { calls: [], errors: [], failing: new Set(opts.failing) };
  target.on('pageerror', (e) => state.errors.push(e.message));
  target.on('console', (m) => {
    if (m.type() === 'error' && /MISSING_MESSAGE|FORMATTING_ERROR|Route error boundary caught|Hydration/i.test(m.text())) state.errors.push(m.text());
  });
  if (opts.locale) await target.context().addCookies([{ name: 'venueos_locale', value: opts.locale, url: E2E_ORIGIN }]);
  await target.addInitScript((user) => {
    const payload = btoa(JSON.stringify({ sub: user.id, tenantId: user.tenantId, role: user.role, exp: 4102444800 }));
    sessionStorage.setItem('edu_cms_token', `fixture.${payload}.fixture`);
    sessionStorage.setItem('edu_cms_user', JSON.stringify(user));
    localStorage.setItem('edu_cms_eula_accepted_v1.0', '1');
  }, owner);
  await target.route('**/api/build-info', (route) => route.fulfill({ json: {} }));
  await target.context().route('**/api/v1/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace('/api/v1', '');
    const headers = {
      'access-control-allow-origin': E2E_ORIGIN, 'access-control-allow-credentials': 'true',
      'access-control-allow-headers': 'authorization,content-type,x-csrf-token,x-requested-with', 'access-control-allow-methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
    };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    state.calls.push({ path, method: req.method(), body: req.postData() });
    if (UNKNOWN.test(path)) return route.fulfill({ status: 404, headers, json: { statusCode: 404, message: 'Not found' } });
    if (state.failing.has(path)) return route.fulfill({ status: 500, headers, json: { statusCode: 500, message: 'Internal server error' } });
    const own = opts.answers?.(path, req.method(), (req.method() === 'GET' ? {} : (req.postDataJSON() ?? {})) as Record<string, unknown>);
    if (own) return route.fulfill({ status: own.status ?? 200, headers, json: own.json as object });
    return route.fulfill({ headers, json: answer(path, url.searchParams) as object });
  });
  return state;
}
