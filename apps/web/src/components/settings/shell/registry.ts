/**
 * Settings — the six areas (Phase 1 simplification, 2026-10-26).
 *
 * Owner: "Our admin settings in the app are also crazy complex" → "Go" on the
 * audit's five recommendations (docs/research/2026-10-24-settings-simplification,
 * gitignored). Settings used to be 13 sections in four groups named after how
 * the system is built ("Player & offline", "Developer & audit"). It is now SIX
 * AREAS named after what an operator wants to do:
 *
 *   Organization · Emergency · Team · Connections · Plan & billing · Advanced
 *
 * Every page keeps its URL. An area is a list of TABS, and each tab points at
 * an existing route — `matches` lists every path (old aliases included) that
 * opens that tab, so `/settings/ai` and `/settings/integrations/ai` both light
 * up Connections → AI. The longest matching path wins (`people/sso` beats
 * `people`).
 *
 * Pages still register as a `SettingsSectionId` (`<SettingsPageFrame
 * section="brand">`) — a page id, not a menu row — so no page had to change to
 * move into an area.
 *
 * This is a PRESENTATION filter only. Every API route keeps its own guard;
 * hiding a tab here never grants or denies anything server-side.
 *
 * Who sees Settings at all: the three admin roles. Editors (CONTRIBUTOR) and
 * Viewers (RESTRICTED_VIEWER) get "My account" instead (owner decision 1).
 */
import type { ComponentType } from 'react';
import {
  Building2,
  ShieldAlert,
  Users,
  Plug,
  CreditCard,
  SlidersHorizontal,
} from 'lucide-react';

export type SettingsScope = 'account' | 'organization' | 'location';

/** A page id — what a route registers through `<SettingsPageFrame section>`. */
export type SettingsSectionId =
  | 'organization'
  | 'locations'
  | 'brand'
  | 'emergency'
  | 'sports'
  | 'player'
  | 'integrations'
  | 'people'
  | 'billing'
  | 'developer'
  | 'supportAccess'
  | 'security';

export type SettingsAreaId = 'organization' | 'emergency' | 'team' | 'connections' | 'billing' | 'advanced';

export type SettingsTabId =
  | 'profile'
  | 'brand'
  | 'locations'
  | 'screens'
  | 'privacy'
  | 'emergency'
  | 'people'
  | 'sso'
  | 'connections'
  | 'ai'
  | 'pos'
  | 'video'
  | 'rosters'
  | 'billing'
  | 'developer'
  | 'support';

export type SettingsRole =
  | 'SUPER_ADMIN'
  | 'DISTRICT_ADMIN'
  | 'SCHOOL_ADMIN'
  | 'CONTRIBUTOR'
  | 'RESTRICTED_VIEWER';

export const ALL_ROLES: readonly SettingsRole[] = [
  'SUPER_ADMIN',
  'DISTRICT_ADMIN',
  'SCHOOL_ADMIN',
  'CONTRIBUTOR',
  'RESTRICTED_VIEWER',
];
export const ADMIN_ROLES: readonly SettingsRole[] = ['SUPER_ADMIN', 'DISTRICT_ADMIN', 'SCHOOL_ADMIN'];
export const ORG_ADMIN_ROLES: readonly SettingsRole[] = ['SUPER_ADMIN', 'DISTRICT_ADMIN'];

/** Does this role see Settings at all? Editors and Viewers get My account instead. */
export function canSeeSettings(role: string | null | undefined): boolean {
  return !!role && (ADMIN_ROLES as readonly string[]).includes(role);
}

type IconType = ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;

export interface SettingsTabDefinition {
  id: SettingsTabId;
  /** The page id the route registers (`<SettingsPageFrame section>`). */
  section: SettingsSectionId;
  /** Canonical path under `/[schoolId]/settings/`. */
  path: string;
  /** Paths under `/settings/` that open this tab (old aliases included). Longest match wins. */
  matches: readonly string[];
  /** Roles that see the tab. Never the auth policy. */
  roles: readonly SettingsRole[];
  /** Verticals that see the tab (absent = every vertical). The route stays reachable. */
  verticals?: readonly string[];
}

export interface SettingsAreaDefinition {
  id: SettingsAreaId;
  icon: IconType;
  /** Tabs in display order; the first visible one is where the area opens. */
  tabs: readonly SettingsTabDefinition[];
  /** English search synonyms. Localized synonyms live in `settings.shell.areas.<id>.keywords`. */
  keywords: readonly string[];
  /**
   * Synonyms that only make sense for some customer types ("schools",
   * "ferpa", "clever"). A restaurant searching "clever" used to be sent to an
   * area with no such page. Search wording only — this hides no page and no
   * tab. Localized: `settings.shell.areas.<id>.scoped.<scopeId>`.
   */
  scopedKeywords?: readonly SettingsScopedKeywords[];
}

export interface SettingsScopedKeywords {
  id: string;
  verticals: readonly string[];
  keywords: readonly string[];
}

/** The scoped synonym groups of an area that apply to this customer type. */
export function scopedKeywordGroups(area: SettingsAreaDefinition, vertical?: string | null): SettingsScopedKeywords[] {
  return (area.scopedKeywords ?? []).filter((g) => !vertical || g.verticals.includes(vertical));
}

export const SETTINGS_AREAS: readonly SettingsAreaDefinition[] = [
  {
    id: 'organization',
    icon: Building2,
    keywords: ['name', 'address', 'time zone', 'timezone', 'logo', 'colors', 'colours', 'brand', 'locations', 'industry'],
    scopedKeywords: [
      { id: 'school', verticals: ['K12'], keywords: ['schools', 'campus'] },
      { id: 'privacy', verticals: ['K12', 'SPORTS'], keywords: ['student privacy', 'ferpa'] },
    ],
    // Logo & colors first: it is the day-1 job (name and industry are set at
    // signup), so the area opens where most people want to be.
    tabs: [
      { id: 'brand', section: 'brand', path: 'branding', matches: ['branding'], roles: ADMIN_ROLES },
      { id: 'profile', section: 'organization', path: 'organization', matches: ['organization'], roles: ORG_ADMIN_ROLES },
      // Org admins only: the page itself requires it (a location admin used to
      // be listed this row and then told "no access" — audit 2.4).
      { id: 'locations', section: 'locations', path: 'locations', matches: ['locations'], roles: ORG_ADMIN_ROLES },
      // Redesign R6 (2026-12-04, owner decisions 1c and 3b): the player app,
      // pairing help, the Screen PIN and LED poster defaults in one place.
      // `player` is the address the old "Screen updates" note lived at; it
      // keeps opening this page (decision 11a). No update control lives here.
      { id: 'screens', section: 'player', path: 'screens', matches: ['screens', 'player'], roles: ADMIN_ROLES },
      // K-12 sports launch (2026-09-27): what public screens may show about
      // students. Schools and sports venues only.
      { id: 'privacy', section: 'sports', path: 'sports', matches: ['sports'], roles: ADMIN_ROLES, verticals: ['K12', 'SPORTS'] },
    ],
  },
  {
    id: 'emergency',
    icon: ShieldAlert,
    keywords: ['lockdown', 'weather', 'fire', 'evacuate', 'evacuation', 'hold', 'secure', 'medical', 'alert', 'alerts', 'panic', 'drill', 'floor plan', 'readiness'],
    tabs: [
      { id: 'emergency', section: 'emergency', path: 'emergency', matches: ['emergency'], roles: ADMIN_ROLES },
    ],
  },
  {
    id: 'team',
    icon: Users,
    keywords: ['people', 'users', 'invite', 'roles', 'staff', 'two-step', '2fa', 'mfa', 'sign-in', 'login', 'sso', 'single sign-on', 'okta', 'content approval'],
    tabs: [
      { id: 'people', section: 'people', path: 'people', matches: ['people'], roles: ADMIN_ROLES },
      { id: 'sso', section: 'people', path: 'people/sso', matches: ['people/sso', 'sso'], roles: ORG_ADMIN_ROLES },
    ],
  },
  {
    id: 'connections',
    icon: Plug,
    keywords: ['integrations', 'ai', 'ai key', 'openai', 'anthropic', 'gemini', 'pos', 'menu', 'square', 'toast', 'clover', 'lightspeed', 'shopify', 'stream', 'live video', 'hls'],
    scopedKeywords: [{ id: 'rosters', verticals: ['K12'], keywords: ['clever', 'roster'] }],
    tabs: [
      { id: 'connections', section: 'integrations', path: 'integrations', matches: ['integrations', 'integrations/monetization', 'monetize'], roles: ADMIN_ROLES },
      { id: 'ai', section: 'integrations', path: 'ai', matches: ['ai', 'integrations/ai'], roles: ADMIN_ROLES },
      { id: 'pos', section: 'integrations', path: 'pos', matches: ['pos', 'integrations/pos'], roles: ADMIN_ROLES },
      { id: 'video', section: 'integrations', path: 'streaming', matches: ['streaming', 'integrations/streaming'], roles: ADMIN_ROLES },
      // Clever is a K-12 district roster sync (the page is district/super only).
      { id: 'rosters', section: 'integrations', path: 'integrations/clever', matches: ['integrations/clever'], roles: ORG_ADMIN_ROLES, verticals: ['K12'] },
    ],
  },
  {
    id: 'billing',
    icon: CreditCard,
    keywords: ['plan', 'billing', 'invoice', 'invoices', 'payment', 'card', 'subscription', 'trial', 'seats', 'ai add-on'],
    tabs: [
      // `/settings/billing` must resolve forever: Stripe return URLs, trial and
      // dunning emails all point here.
      { id: 'billing', section: 'billing', path: 'billing', matches: ['billing'], roles: ADMIN_ROLES },
    ],
  },
  {
    id: 'advanced',
    icon: SlidersHorizontal,
    keywords: ['api key', 'api keys', 'webhook', 'webhooks', 'developer', 'support access', 'venueos support', 'build'],
    // Owner decision 6c (2026-12-04): the area is labelled "Support & API"
    // and opens on VenueOS support — every admin can use that; only
    // organization admins use API keys. The id stays `advanced` (URLs, tests
    // and search entries key on it).
    tabs: [
      { id: 'support', section: 'supportAccess', path: 'support-access', matches: ['support-access'], roles: ADMIN_ROLES },
      { id: 'developer', section: 'developer', path: 'developer', matches: ['developer'], roles: ORG_ADMIN_ROLES },
    ],
  },
];

/**
 * Routes that keep working but are no longer a place in the menu:
 *   - `player` / `usb` — screen updates are managed by VenueOS now (owner
 *     decision 3); the page says so and the controls moved to /super.
 *   - `security` — moved to My account (/[schoolId]/account).
 *   - `test-integrations` — staff tool, moved to /super.
 *   - `overview` — replaced by the Settings home.
 *   - `imports` — design imports live in Templates.
 * Listed so the shell knows which page a hidden route belongs to.
 */
export const HIDDEN_ROUTE_SECTIONS: Readonly<Record<string, SettingsSectionId>> = {
  // `player` is a tab again since 2026-12-04 (Organization → Screens).
  usb: 'player',
  security: 'security',
};

/** Old addresses that only forward somewhere outside Settings. */
const REDIRECT_ONLY_ROUTES: ReadonlySet<string> = new Set(['imports']);

/** Pages a visitor of ANY role may open (they render their own message). */
const OPEN_TO_EVERY_ROLE: ReadonlySet<SettingsSectionId> = new Set<SettingsSectionId>(['player', 'security']);

export interface SettingsRouteMatch {
  area: SettingsAreaDefinition;
  tab: SettingsTabDefinition;
}

/** The part of a pathname after `/settings/`, without query or hash ('' for the home). */
export function settingsSubpath(pathname: string): string | null {
  const m = pathname.match(/\/settings(?:\/([^?#]*))?(?:[?#].*)?$/);
  if (!m) return null;
  return (m[1] ?? '').replace(/\/+$/, '');
}

/** Which area + tab a `/[schoolId]/settings/...` path opens. Longest match wins. */
export function routeForPathname(pathname: string): SettingsRouteMatch | null {
  const sub = settingsSubpath(pathname);
  if (!sub) return null;
  let best: SettingsRouteMatch | null = null;
  let bestLen = -1;
  for (const area of SETTINGS_AREAS) {
    for (const tab of area.tabs) {
      for (const m of tab.matches) {
        if ((sub === m || sub.startsWith(`${m}/`)) && m.length > bestLen) {
          best = { area, tab };
          bestLen = m.length;
        }
      }
    }
  }
  return best;
}

/** Which page a path belongs to (an area tab's page, or a hidden route's). */
export function sectionForPathname(pathname: string): SettingsSectionId | null {
  const route = routeForPathname(pathname);
  if (route) return route.tab.section;
  const sub = settingsSubpath(pathname);
  if (!sub) return null;
  const first = sub.split('/')[0];
  return HIDDEN_ROUTE_SECTIONS[first] ?? null;
}

function roleAllows(roles: readonly SettingsRole[], role: string | null | undefined): boolean {
  return !!role && (roles as readonly string[]).includes(role);
}
function verticalAllows(tab: SettingsTabDefinition, vertical?: string | null): boolean {
  return !vertical || !tab.verticals || tab.verticals.includes(vertical);
}

/**
 * Connections, fitted to the customer type (owner decision 4b, 2026-12-04):
 * the integration that customer type came for is listed right after "All".
 * Order only — nothing is hidden here; Point of sale stays for everyone.
 */
const CONNECTIONS_FIRST: Readonly<Record<string, SettingsTabId>> = {
  K12: 'rosters',
  RESTAURANT: 'pos', QSR: 'pos', BAR: 'pos', RETAIL: 'pos', FASHION: 'pos',
  SPORTS: 'video', GYM: 'video',
};

/** The Connections tab this customer type sees first after "All" (null = the default order). */
export function connectionsFirstTab(vertical?: string | null): SettingsTabId | null {
  return (vertical && CONNECTIONS_FIRST[vertical]) || null;
}

/** Tabs of one area this person sees, in order. */
export function visibleTabs(
  area: SettingsAreaDefinition,
  role: string | null | undefined,
  vertical?: string | null,
): SettingsTabDefinition[] {
  const tabs = area.tabs.filter((tab) => roleAllows(tab.roles, role) && verticalAllows(tab, vertical));
  const first = area.id === 'connections' ? connectionsFirstTab(vertical) : null;
  const own = first ? tabs.find((tab) => tab.id === first) : undefined;
  if (!own) return tabs;
  const rest = tabs.filter((tab) => tab !== own);
  const all = rest.findIndex((tab) => tab.id === 'connections');
  rest.splice(all + 1, 0, own);
  return rest;
}

/** Areas this person sees (an area with no visible tab is hidden). */
export function visibleAreas(role: string | null | undefined, vertical?: string | null): SettingsAreaDefinition[] {
  if (!canSeeSettings(role)) return [];
  return SETTINGS_AREAS.filter((area) => visibleTabs(area, role, vertical).length > 0);
}

/**
 * May this role open this route? Role only — a vertical filter hides a tab
 * from the menu but the route itself stays reachable (a link in an email, a
 * banner on another page).
 */
export function routeAllowed(pathname: string, role: string | null | undefined): boolean {
  // `/settings/player` has always opened for every signed-in role (the page
  // tells an Editor what it can); being a tab's alias now must not close it.
  if ((settingsSubpath(pathname) ?? '').split('/')[0] === 'player') return !!role;
  const route = routeForPathname(pathname);
  if (route) return roleAllows(route.tab.roles, role);
  const section = sectionForPathname(pathname);
  if (section && OPEN_TO_EVERY_ROLE.has(section)) return !!role;
  // Redirect stubs must RENDER to redirect: `/settings/imports` forwards to
  // Templates, which Editors and Viewers can open.
  const first = (settingsSubpath(pathname) ?? '').split('/')[0];
  if (REDIRECT_ONLY_ROUTES.has(first)) return !!role;
  return canSeeSettings(role);
}

/** The pages (section ids) this person can reach through the menu. */
export function visibleSections(role: string | null | undefined, vertical?: string | null): { id: SettingsSectionId }[] {
  const ids = new Set<SettingsSectionId>();
  for (const area of visibleAreas(role, vertical)) {
    for (const tab of visibleTabs(area, role, vertical)) ids.add(tab.section);
  }
  return [...ids].map((id) => ({ id }));
}

/**
 * The message key of a tab's name. One tab is named by customer type (owner
 * decision 9b, 2026-12-04): "Student privacy" is a school's phrase — a sports
 * venue reads "Athlete and minor privacy", and any other customer type that
 * opens the page by address gets a neutral name (decision 12a).
 */
export function tabLabelKey(tab: Pick<SettingsTabDefinition, 'id'>, vertical?: string | null): string {
  if (tab.id === 'privacy' && vertical && vertical !== 'K12') {
    return vertical === 'SPORTS' ? 'settings.shell.tabs.privacyVenue' : 'settings.shell.tabs.privacyNeutral';
  }
  return `settings.shell.tabs.${tab.id}`;
}

export function settingsHomeHref(schoolId: string): string {
  return `/${schoolId}/settings`;
}

export function tabHref(schoolId: string, tab: SettingsTabDefinition): string {
  return `/${schoolId}/settings/${tab.path}`;
}

/** Where an area opens for this person: its first visible tab. */
export function areaHref(
  schoolId: string,
  area: SettingsAreaDefinition,
  role?: string | null,
  vertical?: string | null,
): string {
  const tabs = role ? visibleTabs(area, role, vertical) : area.tabs;
  return tabHref(schoolId, tabs[0] ?? area.tabs[0]);
}

/** Canonical URL of a page (its first tab). Kept for callers that link by page id. */
export function settingsHref(schoolId: string, section: SettingsSectionId): string {
  for (const area of SETTINGS_AREAS) {
    const tab = area.tabs.find((t) => t.section === section);
    if (tab) return tabHref(schoolId, tab);
  }
  const hidden = Object.entries(HIDDEN_ROUTE_SECTIONS).find(([, id]) => id === section);
  return hidden ? `/${schoolId}/settings/${hidden[0]}` : settingsHomeHref(schoolId);
}

export function areaById(id: SettingsAreaId): SettingsAreaDefinition {
  return SETTINGS_AREAS.find((a) => a.id === id) ?? SETTINGS_AREAS[0];
}

/** The area a page belongs to, if any (`brand` → Organization). */
export function areaForSection(section: SettingsSectionId): SettingsAreaDefinition | null {
  return SETTINGS_AREAS.find((a) => a.tabs.some((t) => t.section === section)) ?? null;
}

// ── Search: jobs, not menu names ─────────────────────────────────────
//
// The search on the Settings home and in every area answers "how do I …"
// from anywhere (audit P9). Labels and synonyms are translated
// (`settings.shell.jobs.<id>.label` / `.keywords`); the English `keywords`
// here are extra synonyms. `href` is a path under /[schoolId] (no leading
// slug), optionally with a #anchor.

/** Where a job lives when it is not one of the six Settings areas. */
export type SettingsJobPlace = 'account' | 'activity' | 'screens' | 'playlists' | 'sports';
export const SETTINGS_JOB_PLACES: readonly SettingsJobPlace[] = ['account', 'activity', 'screens', 'playlists', 'sports'];

export interface SettingsJobDefinition {
  id: string;
  area: SettingsAreaId | SettingsJobPlace;
  href: string;
  keywords: readonly string[];
  roles: readonly SettingsRole[];
  verticals?: readonly string[];
}

export const SETTINGS_JOBS: readonly SettingsJobDefinition[] = [
  { id: 'changeLogo', area: 'organization', href: 'settings/branding', keywords: ['logo', 'brand', 'image'], roles: ADMIN_ROLES },
  { id: 'changeColors', area: 'organization', href: 'settings/branding', keywords: ['colors', 'colours', 'palette', 'theme'], roles: ADMIN_ROLES },
  { id: 'orgDetails', area: 'organization', href: 'settings/organization', keywords: ['name', 'address', 'time zone', 'timezone', 'industry'], roles: ORG_ADMIN_ROLES },
  { id: 'addLocation', area: 'organization', href: 'settings/locations', keywords: ['location', 'add location', 'second location', 'another location', 'campus', 'school', 'site', 'store', 'branch'], roles: ORG_ADMIN_ROLES },
  { id: 'screenPin', area: 'organization', href: 'settings/screens#screen-pin', keywords: ['pin', 'screen pin', 'exit code', 'lock screen'], roles: ADMIN_ROLES },
  { id: 'studentPrivacy', area: 'organization', href: 'settings/sports', keywords: ['ferpa', 'photo release', 'student names', 'minors'], roles: ADMIN_ROLES, verticals: ['K12', 'SPORTS'] },
  { id: 'alertMessages', area: 'emergency', href: 'settings/emergency#emergency-content', keywords: ['lockdown', 'evacuate', 'weather', 'message', 'wording', 'picture'], roles: ADMIN_ROLES },
  { id: 'whoCanSend', area: 'emergency', href: 'settings/people', keywords: ['panic', 'trigger', 'send alert', 'permission'], roles: ADMIN_ROLES },
  { id: 'practiceDrill', area: 'emergency', href: 'settings/emergency#emergency-practice', keywords: ['drill', 'practice', 'test alert'], roles: ADMIN_ROLES },
  { id: 'floorPlans', area: 'emergency', href: 'screens?view=floor', keywords: ['floor plan', 'map', 'building'], roles: ADMIN_ROLES },
  { id: 'invite', area: 'team', href: 'settings/people?invite=1', keywords: ['invite', 'add user', 'add person', 'teammate', 'staff'], roles: ADMIN_ROLES },
  { id: 'changeRole', area: 'team', href: 'settings/people', keywords: ['role', 'permissions', 'editor', 'viewer', 'admin'], roles: ADMIN_ROLES },
  { id: 'removeUser', area: 'team', href: 'settings/people', keywords: ['remove user', 'remove person', 'delete user', 'deactivate', 'offboard', 'left the company'], roles: ADMIN_ROLES },
  { id: 'require2Step', area: 'team', href: 'settings/people#mfa', keywords: ['2fa', 'mfa', 'two-step', 'two-factor', 'security'], roles: ADMIN_ROLES },
  { id: 'sso', area: 'team', href: 'settings/people/sso', keywords: ['sso', 'single sign-on', 'okta', 'azure', 'entra', 'oidc', 'google', 'microsoft', 'saml'], roles: ORG_ADMIN_ROLES },
  { id: 'aiKey', area: 'connections', href: 'settings/ai', keywords: ['ai', 'openai', 'anthropic', 'gemini', 'key'], roles: ADMIN_ROLES },
  { id: 'connectPos', area: 'connections', href: 'settings/pos', keywords: ['pos', 'menu', 'prices', 'square', 'toast', 'clover', 'lightspeed', 'shopify'], roles: ADMIN_ROLES },
  { id: 'liveVideo', area: 'connections', href: 'settings/streaming', keywords: ['stream', 'live', 'video', 'hls', 'm3u8', 'tv'], roles: ADMIN_ROLES },
  { id: 'clever', area: 'connections', href: 'settings/integrations/clever', keywords: ['clever', 'roster', 'students', 'sis'], roles: ORG_ADMIN_ROLES, verticals: ['K12'] },
  { id: 'plan', area: 'billing', href: 'settings/billing', keywords: ['plan', 'upgrade', 'seats', 'subscription', 'trial', 'cancel', 'downgrade'], roles: ADMIN_ROLES },
  { id: 'nextBill', area: 'billing', href: 'settings/billing', keywords: ['next bill', 'next payment', 'renewal', 'renews', 'charge', 'how much'], roles: ADMIN_ROLES },
  { id: 'invoices', area: 'billing', href: 'settings/billing#bill-invoices', keywords: ['invoice', 'receipt', 'payment', 'card'], roles: ADMIN_ROLES },
  { id: 'apiKeys', area: 'advanced', href: 'settings/developer', keywords: ['api', 'key', 'token', 'webhook', 'developer'], roles: ORG_ADMIN_ROLES },
  { id: 'supportAccess', area: 'advanced', href: 'settings/support-access', keywords: ['support', 'help', 'venueos', 'remote access'], roles: ADMIN_ROLES },
  { id: 'activity', area: 'activity', href: 'audit', keywords: ['audit', 'history', 'log', 'who changed', 'activity'], roles: ADMIN_ROLES },
  // Jobs that live OUTSIDE Settings. The search is where people look first
  // ("usb", "update", "apk"), so it answers and sends them to the right place.
  // The installer and the updates note are on Organization → Screens.
  { id: 'getPlayerApp', area: 'screens', href: 'settings/screens#player-app', keywords: ['apk', 'download', 'android', 'install', 'installer', 'player', 'player app', 'app', 'pair', 'tv box', 'media player', 'fire tv', 'new screen', 'set up a screen', 'sideload'], roles: ADMIN_ROLES },
  { id: 'screenUpdates', area: 'screens', href: 'settings/screens#screen-updates', keywords: ['update', 'updates', 'software', 'version', 'upgrade player', 'firmware', 'auto-update'], roles: ADMIN_ROLES },
  { id: 'usbCopy', area: 'playlists', href: 'playlists', keywords: ['usb', 'offline', 'export', 'no internet', 'thumb drive', 'flash drive', 'usb stick'], roles: ADMIN_ROLES },
  // Sponsor and ad tools are not built. The search answers that plainly
  // instead of returning nothing, and lands on the line in Connections.
  { id: 'sponsorAds', area: 'connections', href: 'settings/integrations#connections-sponsors', keywords: ['ads', 'advertising', 'sponsor', 'sponsors', 'sponsorship', 'monetize', 'monetization', 'revenue'], roles: ADMIN_ROLES },
  { id: 'sportsData', area: 'sports', href: 'sports', keywords: ['sports', 'scoreboard', 'score', 'game', 'game day', 'schedule', 'team'], roles: ADMIN_ROLES, verticals: ['K12', 'SPORTS'] },
  { id: 'my2Step', area: 'account', href: 'account#sec-mfa', keywords: ['2fa', 'mfa', 'two-step', '2-step', '2 step', 'two-factor', 'authenticator', 'authenticator app', 'totp', 'code'], roles: ALL_ROLES },
  { id: 'myPassword', area: 'account', href: 'account#sec-password', keywords: ['password', 'change password'], roles: ALL_ROLES },
  { id: 'myPasskey', area: 'account', href: 'account#sec-passkeys', keywords: ['passkey', 'face id', 'touch id', 'windows hello', 'fingerprint'], roles: ALL_ROLES },
  { id: 'myLanguage', area: 'account', href: 'account#account-language', keywords: ['language', 'spanish', 'español', 'chinese', '中文'], roles: ALL_ROLES },
];

export function visibleJobs(role: string | null | undefined, vertical?: string | null): SettingsJobDefinition[] {
  if (!role) return [];
  return SETTINGS_JOBS.filter(
    (job) => (job.roles as readonly string[]).includes(role) && (!vertical || !job.verticals || job.verticals.includes(vertical)),
  );
}
