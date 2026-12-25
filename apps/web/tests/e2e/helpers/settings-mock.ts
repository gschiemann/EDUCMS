/**
 * Route mocks for the Settings e2e specs (2026-12-04).
 *
 * The e2e build bakes NEXT_PUBLIC_API_URL=http://api.invalid/api/v1, which
 * never resolves, so anything not answered here fails loud and is LOGGED as
 * unmocked. Writes (POST/PUT/PATCH/DELETE) are answered { ok: true } and
 * logged, never forwarded. Anything that could start, end or simulate an alert
 * is REFUSED with 403 and logged, so a Settings spec cannot simulate one by
 * accident.
 */
import type { Page, Route } from '@playwright/test';
import { E2E_ORIGIN } from './e2e-origin';
import type { Persona } from './settings-personas';

export interface MockLog {
  unmocked: { method: string; path: string; status: number }[];
  writes: { method: string; path: string }[];
  refused: { method: string; path: string }[];
  failed: { url: string; error: string }[];
  httpErrors: { url: string; status: number }[];
  pageErrors: string[];
  consoleErrors: string[];
}

const PNG_1x1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jWZkAAAAASUVORK5CYII=', 'base64');
const now = Date.now();
const iso = (deltaMs = 0) => new Date(now + deltaMs).toISOString();
const DAY = 86_400_000;

function users(p: Persona) {
  const c = p.customer;
  const me = { id: p.user.id, email: p.user.email, firstName: p.user.firstName, lastName: p.user.lastName, role: p.role };
  const rows = [me, ...c.team.map((m, i) => ({
    id: `${c.key}-u${i}`, email: `${m.first.toLowerCase()}.${m.last.toLowerCase()}@${c.domain}`, firstName: m.first, lastName: m.last, role: m.role,
  }))];
  return rows.map((u, i) => ({
    ...u,
    tenantId: p.tenant.id,
    status: i === rows.length - 1 ? 'INVITED' : 'ACTIVE',
    canTriggerPanic: c.emergencyEnabled && (u.role !== 'RESTRICTED_VIEWER'),
    mfaRequired: u.role === 'DISTRICT_ADMIN',
    mfaEnrolled: i % 2 === 0,
    mfaMethods: i % 2 === 0 ? ['totp'] : [],
    mustSetupCredentials: i === rows.length - 1,
    setupPasswordOnly: false,
    screenLimited: false,
    extraLocationCount: p.shape === 'org' && u.role === 'SCHOOL_ADMIN' ? 1 : 0,
    lastLoginAt: i === rows.length - 1 ? null : iso(-(i + 1) * DAY),
    createdAt: iso(-90 * DAY),
  }));
}

function tenantBody(p: Persona) {
  const c = p.customer;
  return {
    id: p.tenant.id, name: p.tenant.name, slug: p.tenant.slug, vertical: c.vertical, parentId: p.tenant.parentId,
    address: p.tenant.address, timezone: p.tenant.timeZone, timeZone: p.tenant.timeZone, timeZoneSource: 'location', timeZoneAuto: p.tenant.timeZone,
    emergencyEnabled: c.emergencyEnabled, emergencyEnabledEffective: c.emergencyEnabled, emergencyEnabledLocked: false, emergencyVerticalStated: true,
    contentApprovalRequired: false, mfaEnforced: false, autoUpdatePlayer: true, posterStandardW: null, posterStandardH: null,
    createdAt: iso(-200 * DAY), isDistrict: p.shape === 'org', childCount: p.children.length,
    parent: p.org && p.tenant.parentId ? { id: p.org.id, name: p.org.name, slug: p.org.slug } : null,
  };
}

function screens(p: Persona) {
  const base = p.shape === 'org' ? p.children : [p.tenant];
  const names = {
    k12: ['Main Office Lobby', 'Cafeteria Menu', 'Gym Entrance'],
    restaurant: ['Drive-thru Menu', 'Counter Menu Left', 'Counter Menu Right'],
    sports: ['Main Scoreboard', 'Concourse Menu', 'Ticket Gate'],
  }[p.customer.key];
  return names.map((n, i) => ({
    id: `${p.customer.key}-screen-${i}`, name: n, tenantId: base[i % base.length].id, status: i === 2 ? 'OFFLINE' : 'ONLINE',
    lastSeenAt: iso(i === 2 ? -3 * DAY : -30_000), lastHeartbeat: iso(i === 2 ? -3 * DAY : -30_000), orientation: i === 1 ? 'PORTRAIT' : 'LANDSCAPE',
    resolution: '1920x1080', platform: i === 0 ? 'ANDROID' : 'WEB', playerVersion: '1.1.67', appVersion: '1.1.67', groupId: null,
    location: base[i % base.length].name, activePlaylistId: null, createdAt: iso(-60 * DAY), pairedAt: iso(-60 * DAY),
  }));
}

function body(p: Persona, method: string, path: string, url: URL): { status?: number; json: unknown } | null {
  const c = p.customer;
  const isOrg = p.shape === 'org';
  const key: string = c.key;
  // ── identity / tenancy ─────────────────────────────────────────
  if (path === '/auth/me' || path === '/users/me') {
    return { json: { id: p.user.id, email: p.user.email, role: p.role, firstName: p.user.firstName, lastName: p.user.lastName,
      canTriggerPanic: c.emergencyEnabled && p.role !== 'RESTRICTED_VIEWER', tenantId: p.tenant.id, tenantVertical: c.vertical,
      tenantName: p.tenant.name, tenantSlug: p.tenant.slug, mustSetupCredentials: false, emailVerificationPending: false, termsAcceptedVersion: null } };
  }
  if (path === '/tenants' || path === '/tenants/me') return { json: tenantBody(p) };
  if (path === '/tenants/accessible') {
    const list = [p.tenant, ...(p.org && p.org.id !== p.tenant.id ? [{ ...p.org, parentId: null }] : []), ...p.children.filter((ch) => ch.id !== p.tenant.id).map((ch) => ({ ...ch, parentId: p.org?.id ?? null }))];
    return { json: { current: p.tenant.id, tenants: (p.role === 'DISTRICT_ADMIN' ? list : [p.tenant]).map((t: { id: string; name: string; slug: string; parentId?: string | null }) => ({ id: t.id, name: t.name, slug: t.slug, parentId: t.parentId ?? null })) } };
  }
  if (path === '/tenants/children') {
    return { json: { districtId: p.org?.id ?? p.tenant.id, children: isOrg ? p.children.map((ch, i) => ({ ...ch, createdAt: iso(-(100 + i) * DAY), timezone: ch.timeZone, timeZoneSource: 'location', timeZoneAuto: ch.timeZone, screenCount: 3 - i, userCount: 4 - i, _count: { screens: 3 - i, users: 4 - i, playlists: 2 } })) : [] } };
  }
  if (path === '/tenants/panic-settings') return { json: { panicEnabled: c.emergencyEnabled, requireConfirm: true } };
  if (path === '/tenants/me/location-based-emergency') return { json: { enabled: false } };
  if (path === '/tenants/me/content-approval') return { json: { enabled: false, required: false } };
  if (path === '/tenants/me/mfa-enforced') return { json: { enforced: false, enabled: false } };
  if (path === '/tenants/me/screen-pin') return { json: { configured: true, pinSet: true, updatedAt: iso(-20 * DAY) } };
  if (path === '/tenants/me/auto-update-player') return { json: { enabled: true, autoUpdatePlayer: true } };
  if (path === '/tenants/me/auto-update-readiness') return { json: { screens: [], ready: 2, total: 3 } };
  if (path === '/tenants/me/ota-window') return { json: { enabled: true, start: '02:00', end: '05:00', timeZone: p.tenant.timeZone } };
  if (path === '/tenants/me/canary-rollout') return { json: { enabled: false, percent: 10, soakHours: 24 } };
  if (path === '/tenants/me/usb-ingest') return { json: { enabled: false, keyFingerprint: null } };
  if (path === '/tenants/me/usb-ingest/events') return { json: { items: [] } };
  if (/^\/tenants\/[^/]+\/poster-standard$/.test(path)) return { json: { w: 320, h: 1080, isDefault: true, storedW: null, storedH: null } };
  if (/^\/tenants\/[^/]+\/sso$/.test(path)) {
    const host = E2E_ORIGIN;
    return { json: { config: isOrg && c.key !== 'restaurant' ? {
      id: 'sso-1', tenantId: p.tenant.id, provider: key === 'k12' ? 'GOOGLE' : 'OKTA', enabled: true, metadataUrl: null, entityId: null, acsUrl: null,
      hasX509Cert: false, oidcIssuer: `https://login.${c.domain}`, oidcClientId: 'venueos-signage', hasOidcClientSecret: true, defaultRole: 'CONTRIBUTOR',
      allowedEmailDomain: c.domain, autoProvision: true,
      domainVerification: { domain: c.domain, txtRecord: 'venueos-verify=3f9a2c', verifiedAt: iso(-12 * DAY), method: 'dns' },
    } : null, sp: { entityId: `${host}/sso/${p.tenant.slug}`, acsUrl: `${host}/api/v1/sso/${p.tenant.slug}/acs`, oidcRedirectUri: `${host}/api/v1/sso/${p.tenant.slug}/callback` } } };
  }
  if (path === '/users') return { json: users(p) };
  if (path === '/invites') return { json: [{ id: 'inv-1', email: `new.hire@${c.domain}`, role: 'CONTRIBUTOR', status: 'PENDING', createdAt: iso(-2 * DAY), expiresAt: iso(5 * DAY) }] };
  if (path === '/users/setup-links') return { json: [] };
  if (/^\/users\/[^/]+\/panic-devices$/.test(path)) return { json: { devices: [], personCanSend: c.emergencyEnabled } };
  if (/^\/users\/[^/]+\/access$/.test(path)) return { json: { tenantIds: [p.tenant.id], locations: [] } };
  if (path === '/auth/mfa/status') return { json: { enabled: false, passkeyCount: 0 } };
  if (path === '/auth/passkeys') return { json: { passkeys: [], max: 10 } };
  // ── brand ──────────────────────────────────────────────────────
  if (path === '/branding/me' || path === '/tenants/me/branding') {
    return { json: { id: 'brand-1', tenantId: p.tenant.id, displayName: p.tenant.name, tagline: null, logoUrl: null, logoSvgInline: null,
      palette: { primary: c.primaryColor, secondary: c.secondaryColor, accent: c.secondaryColor, background: '#ffffff', text: '#0f172a' },
      fontHeading: 'Inter', fontBody: 'Inter', sourceUrl: `https://www.${c.domain}`, scrapedAt: iso(-30 * DAY), appearanceMode: 'branded', primaryColor: c.primaryColor, voice: null } };
  }
  // ── billing / license ──────────────────────────────────────────
  if (path === '/license/me') return { json: { tier: 'MONTHLY', seatLimit: 10, seatsUsed: 3, seatsAvailable: 7, status: 'ACTIVE', expiresAt: null, isPilot: false, atLimit: false } };
  if (path === '/license/current') return { json: { tier: 'MONTHLY', tierName: 'Monthly', seatLimit: 10, seatsUsed: 3, currentSeats: 3, status: 'ACTIVE', monthlyPriceCents: 2000, currentPeriodEnd: iso(18 * DAY), expiresAt: null, isPilot: false } };
  if (path === '/license/tiers') return { json: [
    { id: 'MONTHLY', name: 'Monthly', blurb: 'Per screen, billed monthly.', monthlyPriceCents: 2000, annualPriceCents: null, aiMonthlyPriceCents: 2500, aiAnnualPriceCents: null, features: ['Unlimited content', 'Emergency alerts', 'Every template'], recommended: false },
    { id: 'ANNUAL', name: 'Annual', blurb: 'Per screen, billed yearly. Two months free.', monthlyPriceCents: null, annualPriceCents: 20000, aiMonthlyPriceCents: null, aiAnnualPriceCents: 25000, features: ['Everything in Monthly', 'Two months free'], recommended: true },
  ] };
  if (path === '/billing/summary') return { json: { state: 'ACTIVE', billingReady: true, canManage: p.role === 'DISTRICT_ADMIN', canCheckout: true, cardOnFile: true, trialEndsAt: null, daysLeft: null, period: 'monthly', seatsUsed: 3, seatLimit: 10, renewsAt: iso(18 * DAY), prices: { monthlyCents: 2000, annualCents: 20000 }, aiPrices: { monthlyCents: 2500, annualCents: 25000 }, aiIncluded: false, aiPlan: 'none', aiAddonMonthlyCents: 500 } };
  if (path === '/billing/status') return { json: { stripeEnabled: true } };
  if (path === '/billing/invoices') return { json: { stripeEnabled: true, invoices: [0, 1, 2].map((i) => ({ id: `in_${i}`, number: `VOS-00${41 - i}`, status: 'paid', amountDueCents: 6000, amountPaidCents: 6000, currency: 'usd', created: Math.floor((now - (i + 1) * 30 * DAY) / 1000), hostedInvoiceUrl: `https://invoices.example.test/in_${i}`, invoicePdf: `https://invoices.example.test/in_${i}.pdf` })) } };
  if (path === '/billing/account') return { json: { billingMode: 'CARD', cardCheckout: true, invoiceBilled: false, comp: false, poNumber: null, renewalDate: iso(18 * DAY), invoices: [] } };
  if (path === '/billing/ai-plan') return { json: { plan: 'none', aiIncluded: false, aiAddonMonthlyCents: 500 } };
  if (path === '/billing/ai-packs') return { json: { enabled: true, packs: [{ id: 'pack-25', boards: 25, priceCents: 1000, label: '25 boards' }], validMonths: 12, purchases: [] } };
  if (path === '/ai/allowance') return { json: { source: 'platform', unlimited: false, boardsIncluded: 30, boardsUsed: 7, boardsPurchasedRemaining: 0, boardsLeft: 23, resetAt: new Date(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1, 1).toISOString(), screens: 3, packs: [], purchaseEnabled: true, plan: 'trial', period: 'month', imagesIncluded: 20, imagesUsed: 2, imagesLeft: 18, aiAddonMonthlyCents: 500 } };
  // ── AI key ─────────────────────────────────────────────────────
  if (path === '/ai/key') return { json: { configured: false, provider: null, model: null, keyMask: null, setAt: null, setByUserId: null, platformFallbackAvailable: true, inheritedFrom: null, usage: { used: 7, limit: 30 } } };
  if (path === '/ai/key/catalog') return { json: { providers: [
    { id: 'openai', label: 'OpenAI', description: 'GPT models', getKeyUrl: 'https://platform.openai.com/api-keys', models: [{ id: 'model-a', label: 'Standard', tagline: 'Balanced', inputPer1M: 2.5, outputPer1M: 10, estCostPerCallUsd: 0.01, default: true }] },
    { id: 'anthropic', label: 'Anthropic', description: 'Claude models', getKeyUrl: 'https://console.anthropic.com/', models: [{ id: 'model-b', label: 'Standard', tagline: 'Balanced', inputPer1M: 3, outputPer1M: 15, estCostPerCallUsd: 0.012, default: true }] },
    { id: 'gemini', label: 'Google Gemini', description: 'Gemini models', getKeyUrl: 'https://aistudio.google.com/', models: [{ id: 'model-c', label: 'Standard', tagline: 'Fast', inputPer1M: 1.25, outputPer1M: 5, estCostPerCallUsd: 0.005, default: true }] },
  ] } };
  // ── integrations ───────────────────────────────────────────────
  if (path === '/pos/providers') return { json: [
    { id: 'square', name: 'Square', scope: 'pos', integrationTier: 'DIRECT', blurb: 'Menu items, prices and sold-out status.', iconEmoji: '◼', auth: 'oauth2', capabilities: { menuSync: true, categorySync: true, availabilitySync: true, locationsSync: true, realtimeUpdates: true }, bestFor: ['QSR', 'RETAIL'] },
    { id: 'toast', name: 'Toast', scope: 'pos', integrationTier: 'PARTNER', blurb: 'Restaurant menus from Toast.', iconEmoji: '🍞', auth: 'machineClient', capabilities: { menuSync: true, categorySync: true, availabilitySync: true, locationsSync: true }, bestFor: ['RESTAURANT', 'QSR'] },
    { id: 'clover', name: 'Clover', scope: 'pos', integrationTier: 'DIRECT', blurb: 'Inventory and prices.', iconEmoji: '🍀', auth: 'oauth2', capabilities: { menuSync: true, categorySync: true } },
    { id: 'shopify', name: 'Shopify', scope: 'pos', integrationTier: 'DIRECT', blurb: 'Products and prices.', iconEmoji: '🛍', auth: 'oauth2', capabilities: { menuSync: true, categorySync: true, availabilitySync: true } },
    { id: 'lightspeed', name: 'Lightspeed', scope: 'pos', integrationTier: 'CLOSED', blurb: 'Sales-led partner programme.', auth: 'partnerKey', capabilities: { menuSync: true }, salesLedOnly: true, tierReason: 'Partner approval required' },
  ] };
  if (path === '/pos/connections') return { json: c.hasPos ? [{ id: 'posc-1', providerId: key === 'retail' ? 'shopify' : 'square', providerName: key === 'retail' ? 'Shopify' : 'Square', status: 'ACTIVE', lastSyncedAt: iso(-15 * 60_000), itemCount: key === 'retail' ? 412 : 86 }] : [] };
  if (/^\/pos\/connections\/[^/]+\/locations$/.test(path)) return { json: [{ id: 'L1', name: p.children[0]?.name ?? p.tenant.name, mappedTenantId: p.tenant.id }] };
  if (path === '/pos/items') return { json: c.hasPos ? [
    { id: 'i1', name: key === 'retail' ? 'Trail Jacket' : 'Classic Burger', priceCents: key === 'retail' ? 14900 : 1495, category: key === 'retail' ? 'Outerwear' : 'Mains', available: true },
    { id: 'i2', name: key === 'retail' ? 'Wool Beanie' : 'Fish Tacos', priceCents: key === 'retail' ? 2900 : 1395, category: key === 'retail' ? 'Accessories' : 'Mains', available: true },
    { id: 'i3', name: key === 'retail' ? 'Camp Mug' : 'Clam Chowder', priceCents: key === 'retail' ? 1800 : 895, category: key === 'retail' ? 'Gear' : 'Soups', available: false },
  ] : [] };
  if (path === '/pos/categories') return { json: [] };
  if (path === '/streaming/providers') return { json: [
    { id: 'custom-hls', name: 'Your own stream (HLS)', category: 'custom', integrationTier: 'DIRECT', blurb: 'Paste an .m3u8 address.', auth: 'customHls', playback: 'hls', commercialUseLegal: true, allowsAdOverlay: true },
    { id: 'youtube-live', name: 'YouTube Live', category: 'video', integrationTier: 'BRIDGE', blurb: 'Public live streams.', auth: 'none', playback: 'iframe', commercialUseLegal: true, allowsAdOverlay: false },
    { id: 'espn', name: 'ESPN', category: 'sports', integrationTier: 'CLOSED', blurb: 'Needs a commercial licence.', auth: 'license', playback: 'none', commercialUseLegal: false, allowsAdOverlay: false },
  ] };
  if (path === '/streaming/connections') return { json: c.hasStreaming ? [{ id: 'strc-1', providerId: 'custom-hls', providerName: 'Your own stream (HLS)', displayName: key === 'worship' ? 'Sunday service' : key === 'sports' ? 'Arena broadcast feed' : 'Lobby live feed', status: 'ACTIVE', channelCount: 1, createdAt: iso(-40 * DAY) }] : [] };
  if (path === '/streaming/channels') return { json: c.hasStreaming ? [{ id: 'ch-1', connectionId: 'strc-1', providerId: 'custom-hls', externalId: 'main', title: 'Main feed', playbackUrl: 'https://stream.example.test/live.m3u8', playbackType: 'hls', allowAdOverlay: true, status: 'ACTIVE' }] : [] };
  if (/^\/streaming\/providers\/[^/]+\/channels$/.test(path)) return { json: [] };
  if (path === '/integrations/clever/status') return { json: { connected: false, districtId: null, connectedAt: null, lastSync: null } };
  if (path === '/integrations/discover' || path === '/integrations/describe') return { json: { items: [] } };
  if (path === '/integrations/google-reviews/status') return { json: { connected: false } };
  // ── sports / privacy ───────────────────────────────────────────
  if (path === '/sports/student-privacy') {
    const k12 = c.vertical === 'K12';
    // A sports venue that has said it serves minors: the controls apply.
    const minors = c.vertical === 'SPORTS';
    const view = { allowed: false, own: null, source: null, needsReconfirm: false };
    return { json: { applies: k12 || minors, appliesBecause: k12 ? 'k12' : minors ? 'serves-minors' : null, servesMinors: k12 ? null : minors, names: view, photos: view,
      attestation: { version: '2026-09-27', text: { names: 'We have permission to show these names on public screens.', photos: 'We have photo releases on file for everyone shown.' } }, canChange: p.role !== 'RESTRICTED_VIEWER' && p.role !== 'CONTRIBUTOR' } };
  }
  if (path === '/sports/games') return { json: [] };
  if (path === '/sports/sponsors') return { json: [] };
  // ── emergency setup (read only) ────────────────────────────────
  if (path === '/emergency/readiness') return { json: { verdict: c.emergencyEnabled ? 'NEEDS_ATTENTION' : 'DISABLED', enabled: c.emergencyEnabled, locked: false, score: c.emergencyEnabled ? 72 : 0,
    items: c.emergencyEnabled ? [
      { key: 'content', status: 'ok', label: 'Alert messages', detail: 'Every alert type has a message.', fixHint: '', code: 'content.someStandard', params: { own: 2, total: 6, standard: 4 } },
      { key: 'screens', status: 'warn', label: 'Screens online', detail: '2 of 3 screens are online.', fixHint: 'Check the offline screen in Screens.', code: 'screens.someOffline', params: { total: 3, online: 2, fresh: 2 } },
      { key: 'staff', status: 'ok', label: 'People who can trigger', detail: '3 people can send an alert.', fixHint: '', code: 'staff.ok', params: { count: 3, here: 3, parent: 0 } },
      { key: 'exercise', status: 'warn', label: 'Last exercised', detail: 'No drill in the last 90 days.', fixHint: 'Run a practice drill on one screen.', code: 'exercise.stale', params: { days: 97 } },
    ] : [], computedAt: iso() } };
  if (path === '/emergency/readiness/district') return { json: { schools: (isOrg ? p.children : [p.tenant]).map((ch, i) => ({ tenantId: ch.id, name: ch.name, slug: ch.slug, isSelf: false, verdict: c.emergencyEnabled ? (i ? 'READY' : 'NEEDS_ATTENTION') : 'DISABLED', verticalStated: true, enabled: c.emergencyEnabled, locked: false, contentWired: 6, contentTotal: 6, lockdownWired: true, missingTypes: [], screensTotal: 3, screensOnline: 2 })) } };
  if (path === '/emergency/active') return { json: [] };
  if (path === '/emergency/targets') return { json: { screens: screens(p).map((s) => ({ id: s.id, name: s.name })), groups: [] } };
  if (path.startsWith('/panic-content/')) {
    const kind = path.split('/')[2];
    const orientation = url.searchParams.get('orientation') ?? 'landscape';
    return { json: { kind, orientation, playlistId: `${p.tenant.id}-${kind}-${orientation}`, items: [{ id: `${kind}-${orientation}-item`, assetId: `${kind}-asset`, durationMs: 10000, sequenceOrder: 0,
      asset: { id: `${kind}-asset`, originalName: `${kind}-default.png`, mimeType: 'image/png', fileUrl: `${E2E_ORIGIN}/__settings-e2e/alert.png` } }] } };
  }
  // ── developer / support ────────────────────────────────────────
  if (path === '/api-keys') return { json: [{ id: 'key-1', name: key === 'restaurant' ? 'Menu sync script' : 'Room booking bridge', prefix: 'vos_live_3f9a', role: 'CONTRIBUTOR', scopes: ['screens:read', 'playlists:write'], expiresAt: iso(300 * DAY), lastUsedAt: iso(-DAY), revokedAt: null, createdAt: iso(-60 * DAY), createdByUserId: p.user.id }] };
  if (path === '/api-keys/scopes') return { json: { scopes: ['screens:read', 'playlists:read', 'playlists:write', 'assets:write'], families: [
    { id: 'screens', label: 'Screens', blurb: 'See screens and their status.', access: ['read'] },
    { id: 'playlists', label: 'Playlists', blurb: 'Read and change what plays.', access: ['read', 'write'] },
    { id: 'assets', label: 'Media', blurb: 'Upload images and video.', access: ['write'] },
  ], defaultExpiryDays: 90, maxExpiryDays: 365 } };
  if (path === '/webhooks') return { json: [{ id: 'wh-1', name: 'Screen offline alerts', url: `https://hooks.${c.domain}/venueos`, events: ['screen.offline', 'screen.online'], isActive: true, lastDeliveryAt: iso(-3 * 3600_000), lastDeliveryStatus: 200, lastDeliveryError: null, createdAt: iso(-50 * DAY), createdByUserId: p.user.id }] };
  if (path === '/support-access') return { json: { tenantId: p.tenant.id, active: null, pending: [], history: [{ id: 'g-1', tenantId: p.tenant.id, kind: 'CUSTOMER_INVITE', status: 'EXPIRED', active: false, reason: 'Help setting up the menu boards', note: null, scopeTenantIds: [p.tenant.id], requestedDurationMinutes: 120, requestedByEmail: p.user.email, decidedByEmail: p.user.email, revokedByEmail: null, createdAt: iso(-20 * DAY), decidedAt: iso(-20 * DAY), startsAt: iso(-20 * DAY), expiresAt: iso(-20 * DAY + 7200_000), revokedAt: null }], locations: (isOrg ? p.children : [p.tenant]).map((t) => ({ id: t.id, name: t.name, slug: t.slug })), canDecide: p.role !== 'RESTRICTED_VIEWER' && p.role !== 'CONTRIBUTOR', reach: null } };
  // ── activity / notifications ───────────────────────────────────
  if (path === '/notifications') return { json: { items: [], unreadCount: 0 } };
  if (path === '/notifications/alert-emails') return { json: { enabled: true, recipients: [p.user.email] } };
  if (path === '/audit-log' || path === '/audit') return { json: { items: [
    { id: 'a1', action: 'USER_ROLE_CHANGED', targetType: 'User', targetId: `${c.key}-u1`, details: 'CONTRIBUTOR → SCHOOL_ADMIN', createdAt: iso(-4 * DAY), user: { email: p.user.email, role: p.role } },
    { id: 'a2', action: 'BRANDING_UPDATED', targetType: 'Tenant', targetId: p.tenant.id, details: null, createdAt: iso(-9 * DAY), user: { email: p.user.email, role: p.role } },
  ], total: 2, limit: Number(url.searchParams.get('limit') ?? 50), offset: 0 } };
  // ── player / screens ───────────────────────────────────────────
  if (path === '/screens/panel-target') return { json: { panelWidth: 1920, panelHeight: 1080 } };
  if (path === '/player/latest-version') return { json: { versionName: '1.1.68', versionCode: 10168, url: '/download/player', sha256: 'a'.repeat(64), releasedAt: iso(-6 * DAY) } };
  if (path === '/player/update-check') return { json: { updateAvailable: false } };
  if (path === '/screens') return { json: screens(p) };
  if (path === '/screens/fleet') return { json: { screens: screens(p), locations: (isOrg ? p.children : [p.tenant]).map((t) => ({ id: t.id, name: t.name })) } };
  if (path === '/screens/fleet-pulse') return { json: { buckets: [], online: 2, total: 3 } };
  if (path === '/screens/deployments') return { json: [] };
  if (path === '/screens/sync-trim-suggestions') return { json: [] };
  if (path === '/screen-groups' || path === '/playlists' || path === '/schedules' || path === '/display-schedules' || path === '/floor-plans' || path === '/templates' || path === '/submissions') return { json: [] };
  if (path === '/playlists/summary') return { json: [] };
  if (path === '/submissions/pending-counts') return { json: { total: 0 } };
  if (path === '/assets/pending') return { json: [] };
  if (path === '/hardware/catalog') return { json: [] };
  if (path === '/assets' || path === '/assets/folders') return { json: [] };
  if (path === '/geocode' || path.startsWith('/geocode/')) return { json: [] };
  return null;
}

/** True for any path that could start, end or simulate a live alert. */
function isEmergencyAction(method: string, path: string): boolean {
  if (method === 'GET') return false;
  return /^\/(emergency\/(trigger|broadcast|clear|all-clear|drill)|panic(\/|$)|super\/emergency-drill)/.test(path)
    || /\/(trigger|all-clear|drill)(\/|$)/.test(path);
}

export async function installMocks(page: Page, p: Persona): Promise<MockLog> {
  const log: MockLog = { unmocked: [], writes: [], refused: [], failed: [], httpErrors: [], pageErrors: [], consoleErrors: [] };
  page.on('pageerror', (e) => log.pageErrors.push(e.message.slice(0, 300)));
  page.on('console', (m) => { if (m.type() === 'error') log.consoleErrors.push(m.text().slice(0, 300)); });
  page.on('requestfailed', (r) => log.failed.push({ url: r.url(), error: r.failure()?.errorText ?? 'failed' }));
  page.on('response', (r) => { if (r.status() >= 400) log.httpErrors.push({ url: r.url(), status: r.status() }); });

  await page.route('**/__settings-e2e/alert.png', (route) => route.fulfill({ contentType: 'image/png', body: PNG_1x1 }));
  await page.route('**/api/build-info', (route) => route.fulfill({ contentType: 'application/json', body: '{}' }));
  // Third-party hosts are never reached from a spec.
  await page.route(/^https?:\/\/(?!localhost|127\.0\.0\.1|api\.invalid)/, (route) => {
    log.unmocked.push({ method: route.request().method(), path: route.request().url().slice(0, 160), status: 0 });
    return route.abort();
  });
  // The address autocomplete (Organization, Locations) asks two public geocoders as the page
  // opens; answer both with "no results" so the page behaves as offline-from-geocoder, not broken.
  await page.route(/^https:\/\/(photon\.komoot\.io|nominatim\.openstreetmap\.org)\//, (route) =>
    route.fulfill({ contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' },
      body: /photon/.test(route.request().url()) ? '{"type":"FeatureCollection","features":[]}' : '[]' }));
  await page.route('http://api.invalid/**', async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace(/^\/api\/v1/, '').replace(/\/+$/, '') || '/';
    const headers = {
      'Access-Control-Allow-Origin': E2E_ORIGIN, 'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with,x-tenant-id,sentry-trace,baggage',
      'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
    };
    const method = req.method();
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers, body: '' });
    if (isEmergencyAction(method, path)) {
      log.refused.push({ method, path });
      return route.fulfill({ status: 403, headers, contentType: 'application/json', body: JSON.stringify({ message: 'Refused by the Settings e2e mock: no alert actions.' }) });
    }
    if (method !== 'GET') {
      log.writes.push({ method, path });
      return route.fulfill({ status: 200, headers, contentType: 'application/json', body: JSON.stringify({ ok: true }) });
    }
    // The APK itself (what /download/player redirects to): a 4-byte stand-in, so a tap on any
    // "Download the player app" link completes as a download instead of a failed request.
    if (path === '/player/apk/latest' || /^\/player\/apk\/v\/\d+$/.test(path)) {
      return route.fulfill({ status: 200, headers: { ...headers, 'Content-Disposition': 'attachment; filename="venueos-player-1.1.68.apk"' },
        contentType: 'application/vnd.android.package-archive', body: Buffer.from('PK\u0003\u0004') });
    }
    const hit = body(p, method, path, url);
    if (!hit) {
      log.unmocked.push({ method, path: path + (url.search ? url.search : ''), status: 404 });
      return route.fulfill({ status: 404, headers, contentType: 'application/json', body: JSON.stringify({ message: 'Not mocked by the Settings e2e mock', path }) });
    }
    return route.fulfill({ status: hit.status ?? 200, headers, contentType: 'application/json', body: JSON.stringify(hit.json) });
  });

  // Signed-in session, the same way the repo's e2e specs do it.
  await page.addInitScript((u) => {
    try {
      localStorage.setItem('edu_cms_eula_accepted_v1.0', '1');
      const b64 = (v: unknown) => btoa(JSON.stringify(v)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
      sessionStorage.setItem('edu_cms_token', `${b64({ alg: 'none' })}.${b64({ sub: u.id, tenantId: u.tenantId, role: u.role, exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`);
      sessionStorage.setItem('edu_cms_user', JSON.stringify(u));
    } catch { /* storage blocked */ }
  }, { id: p.user.id, email: p.user.email, role: p.role, tenantId: p.tenant.id, firstName: p.user.firstName, lastName: p.user.lastName,
    tenantVertical: p.customer.vertical, tenantName: p.tenant.name, tenantSlug: p.tenant.slug, canTriggerPanic: p.customer.emergencyEnabled && p.role !== 'RESTRICTED_VIEWER' });
  return log;
}
