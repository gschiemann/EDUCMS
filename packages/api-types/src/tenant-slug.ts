/**
 * Tenant URL labels — the words a tenant slug may never be.
 *
 * A tenant's slug is the first path segment of its dashboard
 * (`/<slug>/dashboard`), so it shares ONE namespace with every top-level route
 * the web origin serves: the Next app directories, the static folders under
 * `apps/web/public`, and the framework's own prefixes. A tenant named after one
 * of those would be unreachable at best (the static route wins the match) and
 * would shadow a real page at worst.
 *
 * THIS IS THE ONLY LIST. Every path that mints or accepts a tenant slug on the
 * API (rename, add-a-location, self-signup) and the dashboard's URL
 * canonicalizer read it from here — a second copy is how the first one drifts.
 * `apps/api/src/tenants/reserved-tenant-slugs.spec.ts` reads the web app's
 * directories from disk and fails when a new top-level route is not listed, so
 * adding a route and forgetting this file is a red test, not a claimable URL.
 */
export const RESERVED_TENANT_SLUGS: ReadonlySet<string> = new Set([
  'api', '_next', 'login', 'logout', 'signup', 'super', 'player', 'pair',
  'console', 'connect', 'demo', 'auth', 'onboarding', 'invite', 'reset-password',
  'forgot-password', 'verify-email', 'privacy', 'terms', 'templates',
  'accept-invite', 'admin', 'setup-account', 'assets', 'athlete', 'board', 'cdn', 'coppa', 'dashboard',
  'dev', 'download', 'dpa', 'ferpa', 'guide', 'help', 'launch', 'overlay', 'panic', 'pricing',
  'ribbon', 'schedules', 'scorebug', 'screens', 'status',
  // Vulnerability disclosure policy (2026-10-22) + the security.txt folder.
  'security', '.well-known',
  // Customer console (2026-10-10): the owner-link landing + the suspended page.
  'claim-account', 'account-suspended',
  // Static folders under apps/web/public that are served at `/<name>`.
  // `locales` is generated there by scripts/emit-locale-catalogs.cjs
  // (gitignored), so only the explicit assertion in the spec can see it in CI.
  'celebrations', 'holiday-templates', 'icons', 'locales',
]);

/** True when `slug` is a word the web origin already serves. Case-insensitive. */
export function isReservedTenantSlug(slug: string): boolean {
  return RESERVED_TENANT_SLUGS.has(slug.toLowerCase());
}

/** The longest URL label a tenant gets. */
export const TENANT_SLUG_MAX_LENGTH = 60;

/**
 * The URL label for an organization or location name: "Taquería La Paloma" is
 * `taqueria-la-paloma`. Accents are folded to the letter they sit on before
 * anything else is replaced. A name with no Latin letter or digit gives an
 * empty string, never a transliteration; the API then picks a neutral label
 * (`slugForNewTenant`, apps/api/src/tenants/tenant-slug.ts).
 *
 * One function for the API and the web, so a form shows the label the server saves.
 */
export function slugFromName(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-/, '')
    .slice(0, TENANT_SLUG_MAX_LENGTH)
    .replace(/-$/, '');
}

/**
 * The longest organization name `PATCH /tenants/me` accepts. The account URL is
 * derived from the name, so its bound sits beside the slug rules: the API
 * refuses a longer one (400) and the Settings field stops typing at it.
 */
export const ORGANIZATION_NAME_MAX_LENGTH = 120;
