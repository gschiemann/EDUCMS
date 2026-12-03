/**
 * Capability Registry — the §21 "verification-before-claim" keystone.
 *
 * The 2026-07-12 world-class audit's linchpin finding (§21): "green CI can be
 * green without running, and product/help/marketing claims conflict with code."
 * The structural fix is ONE server-owned typed registry that every claim,
 * integration tile, and QA status resolves against — so a feature can never be
 * a "coming-soon wearing a real-button costume," and a VERIFIED capability can
 * never lack the evidence that proves it.
 *
 * This module is the registry + its typed contract. Its enforcing CONSUMER is
 * scripts/check-capability-registry.cjs (a CI gate) — without a consumer a
 * registry is just another dead catalog (the exact anti-pattern the audit flags
 * in the widget layer), so the gate is shipped WITH it.
 *
 * HONESTY RULE: a capability's `state` must reflect reality. VERIFIED /
 * PRODUCTION / HARDWARE_CERTIFIED REQUIRE a real `evidenceTest` (a spec path or
 * CI job that actually proves it). A `publicClaim` (customer-facing assertion)
 * is only allowed when the state is one a customer can rely on — never on
 * NOT_BUILT / EXPERIMENTAL / DEPRECATED / RETIRED. The gate enforces both.
 *
 * TRUTH-001 (built 2026-07-20): the gate also scans the public marketing +
 * signup surfaces against a curated claim-phrase list and fails CI when copy
 * claims a feature with no registered claimable capability — see
 * scanPublicClaims in scripts/check-capability-registry.cjs.
 */

/** Lifecycle state of a capability. Ordered least→most production-ready. */
export type CapabilityState =
  | 'NOT_BUILT' // does not exist; must never carry a publicClaim that says it works
  | 'INTERNAL' // exists for internal/testing use only
  | 'EXPERIMENTAL' // spike/prototype; not customer-relied-upon
  | 'BETA' // usable, limited, labeled Beta to customers
  | 'CONFIGURED' // wired up, but not proven by a real end-to-end operation
  | 'VERIFIED' // proven by an automated evidence test in CI
  | 'PRODUCTION' // VERIFIED + running in production with a live canary
  | 'HARDWARE_CERTIFIED' // proven on the physical target device/firmware
  | 'DEPRECATED' // still works but on a sunset path
  | 'RETIRED'; // removed / no longer works

/** States a customer may safely rely on — a publicClaim is only allowed here. */
export const CLAIMABLE_STATES: ReadonlySet<CapabilityState> = new Set([
  'BETA',
  'CONFIGURED',
  'VERIFIED',
  'PRODUCTION',
  'HARDWARE_CERTIFIED',
]);

/** States that REQUIRE a resolvable evidenceTest (they assert proven behavior). */
export const EVIDENCE_REQUIRED_STATES: ReadonlySet<CapabilityState> = new Set([
  'VERIFIED',
  'PRODUCTION',
  'HARDWARE_CERTIFIED',
]);

export interface Capability {
  /** kebab-case stable id. */
  id: string;
  name: string;
  domain: string;
  state: CapabilityState;
  /** Accountable owner (team/role). */
  owner: string;
  /** Where it surfaces (route, feature, integration). */
  surface: string;
  /** The customer-facing claim, if any. null = we make no public claim. */
  publicClaim: string | null;
  /** Repo-relative spec/test path OR a CI job name that proves the state.
   *  REQUIRED for VERIFIED/PRODUCTION/HARDWARE_CERTIFIED. */
  evidenceTest: string | null;
  /** ISO date the evidence last passed, or null. */
  verifiedAt: string | null;
  /** ISO expiry after which the evidence is considered stale, or null. */
  expiresAt: string | null;
  /** Honest limitations a reader must know. */
  limitations: string;
  /** Other capability ids this depends on. */
  dependsOn: string[];
}

/**
 * The registry. Seeded HONESTLY as of 2026-07-17 with what is actually true on
 * master — every VERIFIED entry points at a spec that exists and passes; every
 * unbuilt/deferred feature is stated as such with NO false publicClaim.
 */
export const CAPABILITY_REGISTRY: ReadonlyArray<Capability> = [
  // ── Verified this program (Wave-0 + launch-readiness) ──
  {
    id: 'pricing-plan-truth',
    name: 'Per-screen pricing is one source of truth',
    domain: 'billing',
    state: 'VERIFIED',
    owner: 'billing',
    surface: 'pricing page / signup / /license/tiers / billing UI / checkout',
    publicClaim: '$20 per screen / month or $200 / screen / year; with AI $25 / month or $250 / year.',
    evidenceTest: 'packages/api-types/src/billing.spec.ts',
    verifiedAt: '2026-07-16',
    expiresAt: null,
    limitations: 'Full PlanCatalog lifecycle (TRIALING→…→CANCELLED) + dunning is PLAN-001B, not yet built.',
    dependsOn: [],
  },
  {
    id: 'free-trial-14d-3screen',
    name: '14-day / 3-screen free trial',
    domain: 'billing',
    state: 'CONFIGURED',
    owner: 'billing',
    surface: 'signup / FREE_TRIAL tier',
    publicClaim: 'Free 14-day trial, up to 3 screens, no credit card.',
    evidenceTest: 'packages/api-types/src/billing.spec.ts',
    verifiedAt: '2026-07-16',
    limitations:
      'The no-license default seat ceiling is the env PILOT_SEAT_LIMIT (default 1000 for internal testing), NOT enforced at 3 until the PLAN-001A entitlement backfill lands. Set PILOT_SEAT_LIMIT=3 to enforce.',
    expiresAt: null,
    dependsOn: ['pricing-plan-truth'],
  },
  {
    id: 'emergency-signed-fanout-gate',
    name: 'Emergency messages HMAC-verified before Redis fan-out',
    domain: 'emergency',
    state: 'VERIFIED',
    owner: 'realtime/security',
    surface: 'emergency trigger/all-clear → Redis → WS/SSE → player',
    publicClaim: null,
    evidenceTest: 'apps/api/src/security/ws-signature.spec.ts',
    verifiedAt: '2026-07-16',
    expiresAt: null,
    limitations:
      'Server-side HMAC gate is the primary control. Player-side Ed25519 device verification (ControlEnvelopeV2, EVT-001) is the multi-week hardening, not yet built. NOT hardware-drilled on a physical fleet this cycle.',
    dependsOn: [],
  },
  {
    id: 'usb-offline-bundle-contract',
    name: 'USB export bundle matches the Android ingester contract',
    domain: 'storage',
    state: 'VERIFIED',
    owner: 'player/api',
    surface: 'usb-export → Android UsbIngester',
    publicClaim: null,
    evidenceTest: 'apps/api/src/usb-export/usb-bundle-contract.spec.ts',
    verifiedAt: '2026-07-16',
    expiresAt: null,
    limitations:
      'Contract + null-hash + per-screen emergency playlists verified in code. Android-side screen-binding/expiry enforcement + a physical device-lab ingest (AND-001) are NOT done.',
    dependsOn: [],
  },
  {
    id: 'ai-byok-no-silent-platform-spend',
    name: 'Unreadable BYOK key errors instead of silently spending platform credits',
    domain: 'ai',
    state: 'VERIFIED',
    owner: 'ai platform',
    surface: 'AI provider key resolution',
    publicClaim: null,
    evidenceTest: 'apps/api/src/ai/ai.service.spec.ts',
    verifiedAt: '2026-07-16',
    expiresAt: null,
    limitations:
      'Per-batch fan-out spend headroom is enforced; the atomic USD-micros cross-request reservation ledger (AI-003A/B) is NOT built.',
    dependsOn: [],
  },
  {
    id: 'boot-secret-validation',
    name: 'All load-bearing secrets validated at boot',
    domain: 'ops',
    state: 'VERIFIED',
    owner: 'platform',
    surface: 'API bootstrap',
    publicClaim: null,
    evidenceTest: 'apps/api/src/security/required-secret.spec.ts',
    verifiedAt: '2026-07-16',
    expiresAt: null,
    limitations: 'Sports feed secret ROTATION (W0-01) is a Railway env action, not code — still owner-pending.',
    dependsOn: [],
  },
  {
    id: 'oidc-multi-replica-login',
    name: 'OIDC SSO login survives a multi-replica callback',
    domain: 'auth',
    state: 'VERIFIED',
    owner: 'auth',
    surface: 'OIDC login/callback',
    publicClaim: null,
    evidenceTest: 'apps/api/src/sso/sso-oidc-state.spec.ts',
    verifiedAt: '2026-07-16',
    expiresAt: null,
    limitations: 'OIDC only. SAML is NOT built (see saml-sso). Needs a real Google/Entra/Okta test-tenant canary for PRODUCTION.',
    dependsOn: [],
  },
  {
    id: 'sse-revocation-recheck',
    name: 'Open SSE emergency stream closes on device-token revocation',
    domain: 'realtime',
    state: 'VERIFIED',
    owner: 'realtime',
    surface: 'SSE stream',
    publicClaim: null,
    evidenceTest: 'apps/api/src/realtime/sse.service.spec.ts',
    verifiedAt: '2026-07-16',
    expiresAt: null,
    limitations: 'Re-check is ~30s, fail-open on transient Redis error (never drops a live emergency stream on a blip).',
    dependsOn: [],
  },
  {
    id: 'template-quarantine',
    name: 'Broken / demo / licensing-risk templates are quarantined from the gallery',
    domain: 'templates',
    state: 'VERIFIED',
    owner: 'design system',
    surface: 'template gallery / builder picker / homepage / from-preset clone',
    publicClaim: null,
    evidenceTest: 'apps/api/src/templates/template-quarantine.spec.ts',
    verifiedAt: '2026-07-16',
    expiresAt: null,
    limitations: 'Interim hardcoded denylist. The full TemplateRelease approval pipeline (TPL-002) is NOT built.',
    dependsOn: [],
  },
  {
    id: 'tenant-isolation-static-gate',
    name: 'No new unscoped bare-id access to tenant-owned data',
    domain: 'security',
    state: 'VERIFIED',
    owner: 'backend security',
    surface: 'CI (Tenant Isolation workflow)',
    publicClaim: null,
    evidenceTest: 'apps/api/src/security/tenant-isolation-gate.spec.ts',
    verifiedAt: '2026-07-17',
    expiresAt: null,
    limitations:
      'Static gate over a 214-site ratchet-down baseline; blocks NEW leaks. Deny-by-default typed-tenant-repository migration (TEN-001 full) that burns the baseline to zero is NOT built.',
    dependsOn: [],
  },
  {
    id: 'ai-model-retirement-gate',
    name: 'CI warns before a shipped AI model retires; no dead default models',
    domain: 'ai',
    state: 'VERIFIED',
    owner: 'ai platform',
    surface: 'CI (model-retirement check)',
    publicClaim: null,
    evidenceTest: 'apps/api/tools/check-model-retirements.cjs',
    verifiedAt: '2026-07-16',
    expiresAt: null,
    limitations: 'Proves a KNOWN-retired id was removed; cannot prove a new id is GA — a live per-provider canary is still owed.',
    dependsOn: [],
  },
  {
    id: 'dependency-advisory-gate',
    name: 'Production dependency graph has no HIGH/CRITICAL advisories',
    domain: 'ops',
    state: 'VERIFIED',
    owner: 'platform',
    surface: 'CI (Production Dependency Audit)',
    publicClaim: null,
    evidenceTest: 'scripts/npm-advisory-audit.cjs',
    verifiedAt: '2026-07-16',
    expiresAt: null,
    limitations: 'Prod-closure via pnpm ls --prod → npm bulk advisory endpoint (the legacy pnpm-audit endpoint was retired).',
    dependsOn: [],
  },
  {
    id: 'taurus-chromium83-safety',
    name: 'No new Chromium-83-forbidden CSS in player/widget surfaces',
    domain: 'cross-browser',
    state: 'VERIFIED',
    owner: 'frontend/player',
    surface: 'CI (Taurus Safety)',
    publicClaim: null,
    evidenceTest: 'apps/web/tools/check-taurus-safety.cjs',
    verifiedAt: '2026-07-17',
    expiresAt: null,
    limitations: 'Static scan + inset-serialization AST guard. No exact Chromium-83 or physical Taurus runtime in CI (BROW-001).',
    dependsOn: [],
  },

  {
    id: 'audit-log-append-only',
    name: 'Audit history is append-only at the storage layer (UPDATE/DELETE/TRUNCATE blocked)',
    domain: 'forensics',
    state: 'VERIFIED',
    owner: 'security/backend',
    surface: 'audit_logs DB triggers',
    publicClaim: null,
    evidenceTest: 'apps/api/src/security/audit-immutability.spec.ts',
    verifiedAt: '2026-07-17',
    expiresAt: null,
    limitations:
      'Row trigger blocks UPDATE/DELETE (permitting only FK user-id anonymization); statement trigger blocks TRUNCATE. Behaviorally proven on real Postgres 16 (docker) and re-applied on every deploy via prisma migrate deploy. The API DB-role privilege restriction (INSERT/SELECT-only) + WORM export are the remaining §16 hardening, not done.',
    dependsOn: [],
  },

  // ── Honestly NOT verified / not built — NO false publicClaim ──
  {
    id: 'clever-rostering',
    name: 'Clever SIS rostering + staff sync',
    domain: 'auth',
    state: 'CONFIGURED',
    owner: 'integrations',
    surface: 'marketing landing / Clever integration (apps/api/src/integrations/clever/)',
    // 2026-12-02: the public copy no longer claims Clever rostering (it has only
    // run against a mock). Staff sync stays configurable; no public claim.
    publicClaim: null,
    evidenceTest: null,
    verifiedAt: null,
    expiresAt: null,
    limitations:
      'Clever OAuth + roster/staff sync service is wired (integration audit 2026-06-26 graded it REAL), but there is no automated CI evidence against a live Clever sandbox — hence CONFIGURED, not VERIFIED. Registered 2026-07-20 because the marketing landing already makes this claim (TRUTH-001).',
    dependsOn: [],
  },
  {
    id: 'design-file-import',
    name: 'Design file import (PDF / images / Canva-Slides-PowerPoint exports)',
    domain: 'templates',
    state: 'CONFIGURED',
    owner: 'templates',
    surface: 'Templates → Import design (/templates/imports)',
    publicClaim: 'Import a PDF, image, or a Canva / Google Slides / PowerPoint export as a template or playlist.',
    evidenceTest: null,
    verifiedAt: null,
    expiresAt: null,
    limitations:
      'FILE import only — upload the PDF/PNG the design tool exports. Canva Connect OAuth ("Sign in with Canva") and direct Google Slides / PowerPoint cloud sync are NOT built (Sprint 11 roadmap); any copy implying one-click cloud import is an overclaim. Page-preview → create-as-template/playlist flow shipped; no automated CI canary uploads a real file yet — hence CONFIGURED.',
    dependsOn: [],
  },
  {
    id: 'pos-connectors',
    name: 'Point-of-sale connectors (Toast / Square / Clover) + menu price binding',
    domain: 'integrations',
    state: 'CONFIGURED',
    owner: 'integrations',
    // 2026-09-23 (POS-A) — "auto-86" / "availability" was claimed for every
    // provider; only Square and the custom webhook report sold-out (see
    // POS_LIVE_FACTS in concierge-pos.ts). Menu-board zones follow live prices
    // (packaged boards by name, POS-bound AI boards by item); sold-out follows
    // where the POS reports it, or an 86 in the Menu console.
    surface: 'Settings → Point of Sale; menu-board zones follow live prices, and sold-out where the POS reports it',
    publicClaim: 'Connect Toast, Square, or Clover and your menu boards pull live prices — and sold-out items where your POS reports them.',
    evidenceTest: null,
    verifiedAt: null,
    expiresAt: null,
    limitations:
      'Connectors + menu-price binding + per-location overrides are wired and were graded REAL in the 2026-06-26 integration audit; there is no automated CI canary against live provider sandboxes — hence CONFIGURED, not VERIFIED. Registered 2026-07-21 when the menu-boards-pos help guide made the claim scannable (TRUTH-001).',
    dependsOn: [],
  },
  {
    id: 'ferpa-coppa-commitments',
    name: 'FERPA / COPPA data-commitment policy pages',
    domain: 'compliance',
    state: 'CONFIGURED',
    owner: 'legal/product',
    surface: '/ferpa + /coppa policy pages, linked from signup + footer',
    publicClaim: 'K-12 signups agree to our FERPA / COPPA data commitments (published policy pages).',
    evidenceTest: null,
    verifiedAt: null,
    expiresAt: null,
    limitations:
      'Published data-handling COMMITMENTS (policy pages at apps/web/src/app/ferpa + /coppa), NOT third-party certifications or audits. Certification-style claims (SOC 2 / HIPAA / PCI) remain TRUTH-001 tripwires via the unregistered compliance-attestation id.',
    dependsOn: [],
  },
  {
    id: 'saml-sso',
    name: 'SAML single sign-on',
    domain: 'auth',
    state: 'NOT_BUILT',
    owner: 'auth',
    surface: 'SSO',
    publicClaim: null, // MUST stay null until built — marketing must not claim SAML
    evidenceTest: null,
    verifiedAt: null,
    expiresAt: null,
    limitations:
      'passport-saml was removed (CVE-2025-54419); SSO endpoints fail closed. Ship/defer/remove is a Greg ADR (Non-delegable Definition of Ready). OIDC (Google/Microsoft/Okta) genuinely works — see oidc-multi-replica-login.',
    dependsOn: [],
  },
  {
    id: 'google-byok-image-gen',
    name: 'Google BYOK AI image generation',
    domain: 'ai',
    state: 'VERIFIED',
    owner: 'ai platform',
    surface: 'AI image (Google provider, tenant BYOK key)',
    publicClaim: null,
    evidenceTest: 'apps/api/src/ai/ai.service.spec.ts',
    verifiedAt: '2026-07-20',
    expiresAt: null,
    limitations:
      'Migrated 2026-07-20 off imagen-4.0-generate-001/:predict (Google shutdown 2026-08-17) to gemini-3.1-flash-image via generateContent. Spec-verified against the documented wire shape (mocked provider); a LIVE canary needs a tenant Google BYOK key — no platform Google key exists by design. BYOK only (no platform spend).',
    dependsOn: [],
  },
  {
    id: 'authed-axe-a11y',
    name: 'Authenticated accessibility (axe) coverage',
    domain: 'accessibility',
    state: 'CONFIGURED',
    owner: 'frontend/QA',
    surface: 'CI (Accessibility axe-core)',
    publicClaim: null,
    evidenceTest: null, // runs unauthenticated shells today — cannot claim VERIFIED
    verifiedAt: null,
    expiresAt: null,
    limitations:
      'axe currently scans mostly unauthenticated shells; authed dashboard/builder/emergency routes + the 221-error jsx-a11y backlog are A11Y-001, not done.',
    dependsOn: [],
  },
  // ── Sports score sources (K12-F33, 2026-09-27) ──
  // One entry per KIND of source in @cms/api-types sports-sources.ts
  // (SCORE_SOURCES names its capability; sports-sources.spec.ts keeps the two
  // in step). The TRUTH-001 scan below makes every provider name a tripwire on
  // public copy.
  {
    id: 'sports-manual-scoring',
    name: 'Run a game from the console or a scorekeeper link',
    domain: 'sports',
    state: 'VERIFIED',
    owner: 'sports',
    surface: '/sports/:gameId console · /console/:token scorekeeper pad',
    publicClaim: null,
    evidenceTest: 'apps/api/src/sports/sports-engine.spec.ts',
    verifiedAt: '2026-09-27',
    expiresAt: null,
    limitations:
      'Every sport in the engine. Rules profiles are source-checked where a listed source exists, otherwise labelled "not verified" (launch gate G01: an official scorer signs each profile).',
    dependsOn: [],
  },
  {
    id: 'sports-generic-score-feed',
    name: 'Signed JSON score feed (one URL + token per game)',
    domain: 'sports',
    state: 'VERIFIED',
    owner: 'sports',
    surface: 'POST /sports/board/:id/feed · Setup → External score feed',
    publicClaim: null,
    evidenceTest: 'apps/api/src/sports/sports-feed-token.spec.ts',
    verifiedAt: '2026-09-27',
    expiresAt: null,
    limitations:
      'The SENDER is the customer\'s: a vendor HTTP push, a relay or a script must post our JSON (score, clock, period). Ordering envelope + revocable token; no provider-side mapping, reconciliation or source-health beyond "packets arriving".',
    dependsOn: [],
  },
  {
    id: 'sports-vendor-feed-recipes',
    name: 'Sportzcast / Scorebird setup recipes on the generic score feed',
    domain: 'sports',
    state: 'CONFIGURED',
    owner: 'sports/partnerships',
    surface: 'Setup → External score feed (recipe cards)',
    publicClaim: null,
    evidenceTest: null,
    verifiedAt: null,
    expiresAt: null,
    limitations:
      'Instructions only, over sports-generic-score-feed. There is NO native Sportzcast or Scorebird adapter and no contract test against either vendor: their push (or a relay the venue runs) must send our JSON. Never label either as "connected" beyond "packets arriving".',
    dependsOn: ['sports-generic-score-feed'],
  },
  {
    id: 'sports-hardware-console',
    name: 'Daktronics / CTS hardware scoreboard ingest',
    domain: 'sports',
    state: 'EXPERIMENTAL',
    owner: 'sports/partnerships',
    surface: 'console bridge (player box on the console serial line) · Setup → Scoreboard console',
    publicClaim: null,
    evidenceTest: null,
    verifiedAt: null,
    expiresAt: null,
    limitations:
      'Decoders run in the player bridge; NO physical hardware certification (G03, SPT-001/003). CTS Gen 6 / Gen 7 / WTTC → water polo only; Daktronics All Sport 5000 → football, basketball, baseball, softball only (community-derived offsets, provisional). Any other sport is refused, never decoded with another sport\'s table. Do not market any console as "certified."',
    dependsOn: [],
  },
  {
    id: 'sports-league-data-connectors',
    name: 'Genius Sports / Sportradar / MaxPreps / GameChanger connectors',
    domain: 'sports',
    state: 'NOT_BUILT',
    owner: 'sports/partnerships',
    surface: 'none',
    publicClaim: null,
    evidenceTest: null,
    verifiedAt: null,
    expiresAt: null,
    limitations:
      'No connector exists for any of them: no authorized API access, mapping, revocation, source health or reconciliation. Listed as unavailable everywhere; never "connected".',
    dependsOn: [],
  },
  {
    id: 'nfhs-network-overlay',
    name: 'NFHS Network broadcast overlay',
    domain: 'sports',
    state: 'NOT_BUILT',
    owner: 'sports/partnerships',
    surface: 'none',
    publicClaim: null,
    evidenceTest: null,
    verifiedAt: null,
    expiresAt: null,
    limitations: 'Not built. The broadcast scorebug (/scorebug, /overlay) works as an OBS/vMix browser source for any stream; nothing talks to NFHS Network.',
    dependsOn: [],
  },
  {
    id: 'screen-display-control',
    // REBOOT dropped from the name 2026-08-13: the operator decided against
    // provisioning as Android device owner, so remote reboot is genuinely
    // unavailable on the whole fleet and the endpoint refuses it with
    // DISPLAY_REBOOT_UNAVAILABLE. The provider stays in the player for the
    // day a manufacturer preinstalls us platform-signed; until then naming it
    // here would be a claim we cannot honour.
    name: 'Remote screen volume / brightness / blank / wake',
    domain: 'fleet',
    state: 'CONFIGURED',
    owner: 'fleet/player',
    surface:
      'POST /screens/:id/display-control · POST|GET /screens/:id/display-capabilities · /display-schedules CRUD · manifest `display` block',
    // No publicClaim: the API half exists and is wired, but NOTHING has been
    // proven on a physical Goodview / Taurus / TCL panel yet. Claiming
    // "control any screen from the dashboard" before that is exactly the
    // "Coming soon wearing a real-button costume" this registry exists to
    // prevent.
    publicClaim: null,
    evidenceTest: null,
    verifiedAt: null,
    expiresAt: null,
    limitations:
      'API + contract only, no hardware certification. REMOTE REBOOT IS UNAVAILABLE: we do not provision as Android device owner (operator decision, 2026-08-13), so the endpoint refuses it with DISPLAY_REBOOT_UNAVAILABLE and the dashboard renders no reboot control; it lights up only on a manufacturer-preinstalled, platform-signed build. Volume and reboot are gated on the player-reported verdict and 409 otherwise. Blank/wake are always available because the software floor (window brightness + overlay) cannot fail — the verdict names the mechanism, not the availability. A screen that has never reported still accepts WAKE and a brightness raise (recovery), and refuses blank/volume/reboot/allowBlack (risk). Brightness on most boxes falls back to software dim, which dims composition only and saves no power on an LCD. Hard power-off has no public Android API at any privilege level (RS-232 is a candidate, not a shipped path). Scheduled on/off runs on-device from the manifest and has not been soak-tested across a DST boundary. Blank and dim are refused outright while an emergency alert is active on the screen.',
    dependsOn: [],
  },
];
