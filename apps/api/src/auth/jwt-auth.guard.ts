import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Logger,
  UnauthorizedException,
  Optional,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Request } from 'express';

import { RedisService } from '../realtime/redis.service';
import { PrismaService } from '../prisma/prisma.service';
import { requireSecret } from '../security/required-secret';
import { deviceJwtSecretRing } from '../security/key-ring';
import { clientIpFromRequest } from '../security/client-ip';
import {
  classifyRevocationPurpose,
  isRevocationIndeterminateError,
  revocationPosture,
} from '../security/revocation-posture';
import { ApiKeysService } from '../api-keys/api-keys.service';
import { evaluateApiKeyScopes, parseApiKeyScopes } from '../api-keys/api-key-scopes';
import { USER_JWT_ALGORITHMS } from './jwt-algorithms';
import {
  alertContentTargetOf,
  alertContentUse,
  apiKeyAlertConfigDenial,
  type AlertContentDb,
} from './api-key-alert-config';

/** The answer an integration gets when it reaches for alert configuration. */
const API_KEY_ALERT_CONFIG_REFUSAL = {
  code: 'API_KEY_ALERT_CONFIG_REFUSED',
  message:
    'API keys cannot change emergency alert content, alert wiring or floor plans. ' +
    'These require a signed-in user.',
} as const;

/**
 * Routes an API key may NEVER reach, no matter what role the key carries and
 * no matter what scopes it holds (ACC-06, 2026-08-01).
 *
 * A tenant API key is a long-lived bearer string that lives in a script, a CI
 * secret, or a vendor's integration config. Minted with DISTRICT_ADMIN (the
 * default the UI offers) it satisfied `@RequireRoles` on POST
 * /api/v1/emergency/trigger — so a leaked key could put every screen in a
 * district into LOCKDOWN, and `/emergency/sos` was reachable at CONTRIBUTOR
 * too. That is a life-safety action; it requires a human identity with a
 * session, hold-to-trigger UX, and a named actor in the audit trail — none of
 * which a machine credential has.
 *
 * KEPT AS THE FIRST CHECK even now that per-key scopes exist (2026-08-03),
 * and it is NOT redundant with them:
 *   - it is UNCONDITIONAL. There is deliberately no `emergency:*` scope
 *     (api-key-scopes.ts explains why), so this cannot be granted around. An
 *     unrestricted legacy key — every key minted before scopes existed, all
 *     of which carry `scopes = NULL` and therefore skip scope narrowing
 *     entirely — is still refused here;
 *   - it is PREFIX-based, so a NEW emergency route is covered the moment it
 *     merges rather than the moment someone remembers to map it;
 *   - it runs before `req.user` is populated, so nothing downstream ever sees
 *     an api-key identity on an emergency request.
 * Scopes narrow what a key can do; this list is the floor under all of it.
 */
export const API_KEY_DENIED_PATH_PREFIXES: readonly string[] = ['/api/v1/emergency'];

/**
 * Identity, credential and tenant-control surfaces that no API key may reach,
 * whatever its role or scopes — including an UNRESTRICTED key (scopes = NULL).
 *
 * Each of these either hands out privilege or belongs to a human session:
 *   /api/v1/api-keys              — a key that can mint keys defeats expiry and revocation
 *   /api/v1/users                 — accounts, roles, capability grants, MFA resets
 *   /api/v1/auth                  — sign-in, sessions, MFA, passkeys, SSO sign-in
 *   /api/v1/support-access        — granting the vendor access to the tenant
 *   /api/v1/integrations/clever   — the roster feed that provisions accounts
 *   /api/v1/tenants/switch        — moving a session between tenants
 * plus any route under `/api/v1/tenants` whose path contains `/sso` (the
 * tenant's login-path configuration and domain proof) or `mfa-enforced` (the
 * tenant's two-factor policy) — see `isApiKeyIdentityDeniedPath`.
 *
 * Like the emergency prefix, this is checked before scopes so no grant can
 * reach it, and it is prefix-based so a new route under one of these families
 * is covered the day it merges.
 */
export const API_KEY_IDENTITY_DENIED_PATH_PREFIXES: readonly string[] = [
  '/api/v1/api-keys',
  '/api/v1/users',
  '/api/v1/auth',
  '/api/v1/support-access',
  '/api/v1/integrations/clever',
  '/api/v1/tenants/switch',
];

/**
 * Normalise a request path for the deny checks only: lower-cased, query
 * stripped, percent-decoding applied (when well-formed) and repeated slashes
 * collapsed. Every transformation can only make a deny MATCH more often.
 */
export function normalizeApiKeyDenyPath(path: string): string {
  let p = String(path || '').split('?')[0];
  try {
    p = decodeURIComponent(p);
  } catch {
    /* malformed escape — keep the raw form */
  }
  return p.replace(/\/+/g, '/').toLowerCase();
}

/** True when an api-key identity must be refused on this path, regardless of scopes. */
export function isApiKeyIdentityDeniedPath(path: string): boolean {
  const p = normalizeApiKeyDenyPath(path);
  if (API_KEY_IDENTITY_DENIED_PATH_PREFIXES.some((prefix) => p.startsWith(prefix))) return true;
  if (p.startsWith('/api/v1/tenants')) {
    const rest = p.slice('/api/v1/tenants'.length);
    if (rest.includes('/sso') || rest.includes('mfa-enforced')) return true;
  }
  return false;
}

/**
 * How long an identical scope-denial is suppressed from the audit log, per
 * replica (ms).
 *
 * A misconfigured integration retries in a loop; without this, one bad cron
 * writes an unbounded stream of rows into `audit_logs` — the largest table in
 * the product and one we already had to put on an egress diet. One row per
 * key/reason/route-family per minute keeps the forensic signal (you can still
 * see WHICH key probed WHAT, and when it started) while bounding the volume.
 *
 * This is NOISE SUPPRESSION, never a security control: the request is denied
 * either way, and the emergency deny is exempt from it entirely (a machine
 * credential reaching for a lockdown is rare and always worth a row).
 */
const API_KEY_DENIAL_LOG_WINDOW_MS = 60_000;

/** Hard cap on the suppression map so a key-id spray can't grow it forever. */
const API_KEY_DENIAL_LOG_MAX_ENTRIES = 500;

/** Paths whose actor's tenant must not be archived (ACC-05). */
const ARCHIVED_TENANT_DENIED_PATH_PREFIXES: readonly string[] = ['/api/v1/emergency'];

/** How long a tenant's archive state is cached in-process (ms). */
const ARCHIVE_CHECK_TTL_MS = 30_000;

/**
 * FIRST-LOGIN CREDENTIAL SETUP (2026-09-03) — the ONLY routes an account whose
 * `User.mustSetupCredentials` is still true may reach.
 *
 * WHY THE FLAG EXISTS. Bulk-provisioning a multi-location operator creates one
 * account per location with a PLACEHOLDER email (`riot-<site>@riotcolor.com`)
 * and a per-location starter password, because whoever will actually run that
 * location is not known at provisioning time. Such an account is a credential
 * several people have handled, attached to a mailbox nobody owns. It must
 * establish who it belongs to — its own work email, its own password — before
 * it is allowed to do anything else with the product.
 *
 * WHY THE GATE LIVES HERE. `JwtAuthGuard` is the single chokepoint every
 * authenticated route passes through. `RbacGuard` only engages where
 * `@RequireRoles` is present and is not mounted on every controller, so it
 * cannot express a complete "deny everything except…" rule. Here the rule is
 * complete by construction: a NEW controller is gated the moment it merges,
 * rather than the moment someone remembers to annotate it.
 *
 * WHAT IS ALLOWED, and nothing else:
 *   - the setup call itself, or the account could never leave the state;
 *   - logout, or an operator handed the wrong starter credential is trapped;
 *   - the session/me read, which is how the dashboard shell learns it must
 *     render the setup screen instead of the app.
 *
 * EMERGENCY ROUTES ARE DELIBERATELY *NOT* LISTED. `/api/v1/emergency/trigger`
 * puts every screen in a district into LOCKDOWN and stamps a named actor into
 * an immutable audit row. An account that has not yet established WHO it
 * belongs to cannot supply that name — the forensic record of who fired a
 * district-wide alert would read `riot-jacksonville@riotcolor.com`, an address
 * no human owns. That mirrors ACC-06's reasoning for refusing API keys on the
 * same prefix: a life-safety action needs a proven human identity, and setup
 * is precisely what proves it. The availability cost is bounded and tiny —
 * setup is one screen, forced at the very first sign-in, so no account is
 * left sitting in this state waiting for an incident.
 *
 * Matched on EXACT method + path (never a prefix), so widening this list is
 * always a deliberate, reviewable act.
 */
export const SETUP_REQUIRED_ALLOWED_ROUTES: readonly { method: string; path: string }[] = [
  { method: 'POST', path: '/api/v1/auth/complete-setup' },
  { method: 'POST', path: '/api/v1/auth/complete-setup/email-code' },
  { method: 'POST', path: '/api/v1/auth/logout' },
  { method: 'GET', path: '/api/v1/users/me' },
];

/**
 * SELF-SIGNUP EMAIL VERIFICATION (2026-10-11, launch security re-audit) — the
 * ONLY routes an account whose `User.emailVerificationPending` is true may
 * reach. A public self-signup admin has typed an address nobody has proven;
 * until the emailed code proves it, the account can verify, sign out and read
 * who it is — nothing else (no SSO / POS / invite / API-key / content routes).
 * Exact method + path, like SETUP_REQUIRED_ALLOWED_ROUTES.
 */
export const EMAIL_VERIFICATION_ALLOWED_ROUTES: readonly { method: string; path: string }[] = [
  { method: 'POST', path: '/api/v1/auth/verify-email/send' },
  { method: 'POST', path: '/api/v1/auth/verify-email/confirm' },
  { method: 'POST', path: '/api/v1/auth/logout' },
  { method: 'GET', path: '/api/v1/users/me' },
];

/**
 * How long a user's `mustSetupCredentials` state is cached in-process (ms).
 *
 * Only ever consulted on the FALLBACK path — a token carrying no `msc` claim.
 * Mirrors ARCHIVE_CHECK_TTL_MS.
 */
const SETUP_CHECK_TTL_MS = 30_000;

/** Hard cap on the setup-state cache so a token spray can't grow it forever. */
const SETUP_CACHE_MAX_ENTRIES = 1_000;

@Injectable()
export class JwtAuthGuard implements CanActivate {
  private readonly guardLogger = new Logger(JwtAuthGuard.name);

  /**
   * Short-lived cache of `tenantId → isArchived`. The archive check only runs
   * on the emergency prefix (a rare, high-stakes route), and archiving is a
   * deliberate admin action, so a 30s window is a sound trade against adding
   * a DB round-trip to a life-safety path.
   */
  private archiveCache = new Map<string, { archived: boolean; at: number }>();

  /** `${keyId}:${reason}:${family}` → last time we wrote a DENIED row for it. */
  private denialLogSeen = new Map<string, number>();

  /**
   * Short-lived cache of `userId → mustSetupCredentials`, used ONLY when the
   * presented token carries no `msc` claim (legacy tokens minted before this
   * shipped, and any session-mint path that does not stamp it). Tokens that
   * DO carry the claim never reach a database read at all, so the steady
   * state adds zero round-trips to the hot auth path.
   */
  private setupCache = new Map<string, { mustSetup: boolean; at: number }>();

  /**
   * `userId → emailVerificationPending`, consulted when the token does not
   * carry `evv: true` (see assertEmailVerified). Same TTL / cap as setupCache.
   */
  private verifyCache = new Map<string, { pending: boolean; at: number }>();

  constructor(
    private jwtService: JwtService,
    private redisService: RedisService,
    // Optional so the guard still loads in test contexts where the
    // ApiKeysModule isn't imported. In production app.module imports
    // ApiKeysModule globally so this is always present.
    @Optional() private apiKeys?: ApiKeysService,
    // Optional for the same reason. PrismaModule is @Global in the running
    // app, so this is always injected there.
    @Optional() private prisma?: PrismaService,
  ) { }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const token = this.extractTokenFromHeader(request);

    if (!token) {
      throw new UnauthorizedException('Authentication token missing');
    }

    // 2026-05-25 Developer area: tenant REST API keys (`vos_<32hex>`)
    // share the Bearer header with user / device JWTs. Detect the
    // format and route to a separate verification path that hashes
    // and looks up against the TenantApiKey table. On success we
    // attach a synthetic req.user with role + tenantId (userId = null
    // because this is a machine identity — AuditLog rows for API-
    // key-driven actions carry userId:null + apiKeyId for forensics).
    if (token.startsWith('vos_') && this.apiKeys) {
      const verified = await this.apiKeys.verify(token);
      if (!verified) {
        throw new UnauthorizedException('Invalid or revoked API key');
      }
      // The key's least-privilege grant. `null` = unrestricted (every key
      // minted before the `scopes` column existed) and is what keeps live
      // integrations working. Normalized through `parseApiKeyScopes` so a
      // partially-selected row or a caller that omits the field means
      // "unrestricted" — the same thing the DB's NULL means — rather than a
      // TypeError inside the auth path.
      const keyScopes = parseApiKeyScopes(verified.scopes);

      // ACC-06 — life-safety routes are off-limits to machine credentials.
      // Checked BEFORE req.user is populated so nothing downstream ever sees
      // an api-key identity on an emergency request, and BEFORE scopes so no
      // grant can reach it.
      const path = this.requestPath(request);
      const denyPath = normalizeApiKeyDenyPath(path);
      if (API_KEY_DENIED_PATH_PREFIXES.some((p) => path.startsWith(p) || denyPath.startsWith(p))) {
        this.guardLogger.warn(
          `API key ${verified.id} (tenant ${verified.tenantId}) was refused on ${path} — ` +
            `emergency actions require a human session.`,
        );
        this.recordApiKeyUse(request, verified, path, 'DENIED', {
          scopes: keyScopes,
          reason: 'emergency-path',
        });
        throw new ForbiddenException(
          'API keys cannot trigger or clear emergency actions. These require a signed-in ' +
            'user with emergency permissions.',
        );
      }

      // Identity, credential and tenant-control surfaces: refused for every
      // api-key identity, before scopes, so no grant (and no unrestricted
      // key) can reach them.
      if (isApiKeyIdentityDeniedPath(path)) {
        this.guardLogger.warn(
          `API key ${verified.id} (tenant ${verified.tenantId}) was refused on ${path} — ` +
            `account and sign-in settings require a signed-in user.`,
        );
        this.recordApiKeyUse(request, verified, path, 'DENIED', {
          scopes: keyScopes,
          reason: 'identity-path',
        });
        throw new ForbiddenException(
          'API keys cannot manage users, API keys, sign-in or security settings. ' +
            'These require a signed-in user.',
        );
      }

      // Alert configuration (2026-12-02): what an alert shows and which
      // screens it reaches — alert boards, a screen's emergency and drill
      // content, GPIO wiring and relays, floor plans. Writes only; refused
      // for every api-key identity, before scopes. See api-key-alert-config.ts.
      const alertConfig = apiKeyAlertConfigDenial(
        String((request as any)?.method || 'GET'),
        path,
        (request as any)?.body,
      );
      if (alertConfig) {
        this.refuseAlertConfig(request, verified, path, keyScopes, alertConfig);
      }

      // Per-key least privilege (2026-08-03). An unrestricted key passes
      // straight through; a scoped key must hold the family + access the
      // route maps to, and an unmapped route is refused (see
      // api-key-scopes.ts for why default-deny is the safe direction here).
      const scopeDecision = evaluateApiKeyScopes(
        keyScopes,
        String((request as any)?.method || 'GET'),
        path,
      );
      if (!scopeDecision.allowed) {
        this.guardLogger.warn(
          `API key ${verified.id} (tenant ${verified.tenantId}) was refused on ${path} — ` +
            `${scopeDecision.reason}` +
            (scopeDecision.requiredScope ? ` (needs '${scopeDecision.requiredScope}')` : ''),
        );
        this.recordApiKeyUse(request, verified, path, 'DENIED', {
          scopes: keyScopes,
          reason: scopeDecision.reason,
          requiredScope: scopeDecision.requiredScope,
          // Repeat-denial suppression: a looping integration must not be able
          // to flood audit_logs. Never applied to the emergency deny above.
          suppressionKey: `${verified.id}:${scopeDecision.reason}:${scopeDecision.requiredScope ?? path}`,
        });
        throw new ForbiddenException(
          scopeDecision.requiredScope
            ? `This API key does not have the '${scopeDecision.requiredScope}' scope.`
            : 'This API key is not scoped for this endpoint.',
        );
      }

      // A playlist, board or media file that IS alert content (protected, a
      // tenant or screen alert playlist, a live override's, a screen's alert
      // media) — the same `content:write` route as a menu board, so it is
      // looked up. Runs after the scope check so a request refused there
      // costs no query. Fails closed.
      const contentTarget = alertContentTargetOf(
        String((request as any)?.method || 'GET'),
        String((request as any)?.originalUrl ?? (request as any)?.url ?? (request as any)?.path ?? ''),
      );
      if (contentTarget) {
        const inUse = this.prisma
          ? await alertContentUse(this.prisma.client as unknown as AlertContentDb, verified.tenantId, contentTarget)
          : 'the alert-content check is unavailable';
        if (inUse) {
          this.refuseAlertConfig(request, verified, path, keyScopes, `${contentTarget.kind}: ${inUse}`);
        }
      }

      request['user'] = {
        // No real user — machine identity. id/userId left null so
        // AuditLog rows the API key triggers carry userId:null. The
        // apiKeyId field identifies WHICH key was used.
        id: null,
        userId: null,
        kind: 'api-key',
        role: verified.role,
        tenantId: verified.tenantId,
        apiKeyId: verified.id,
      };
      // ACC-06 — API-key actions were forensically ANONYMOUS: every AuditLog
      // row they produced carried `userId: null` and no key reference. The
      // guard writes its OWN row per state-changing API-key request, giving
      // the key, IP, method and route. Reads are skipped — this is about
      // attributing CHANGES, and logging every GET would be noise.
      //
      // 2026-08-03: `AuditLog.apiKeyId` now exists, so these rows are stamped
      // with the key as a first-class column instead of only inside `details`
      // JSON, and `auditActorFields()` (audit/audit-actor.ts) lets any other
      // writer stamp the ACTION row the same way. This request row stays
      // regardless — it is also the only record of DENIED attempts and of
      // requests refused before any action row could be written.
      if (this.isMutating(request)) {
        this.recordApiKeyUse(request, verified, path, 'ALLOWED', { scopes: keyScopes });
      }
      return true;
    }

    /**
     * The verified token's `msc` claim (FIRST-LOGIN CREDENTIAL SETUP), hoisted
     * out of the try so the gate can run AFTER it. Running the gate inside the
     * try would let its `ForbiddenException` be swallowed by the catch below
     * and re-thrown as a generic 401 — the client would see "invalid token"
     * instead of the actionable `SETUP_REQUIRED`.
     *
     * `undefined` means the token predates the claim (or came from a mint path
     * that doesn't stamp it); the gate then verifies against the live row.
     */
    let setupClaim: boolean | undefined;
    /** `evv` = email verified (self-signup verification). Only `true` skips the lookup. */
    let verifiedClaim: boolean | undefined;

    try {
      // Decode header WITHOUT verifying to learn which secret to use.
      // Device JWTs are signed with DEVICE_JWT_SECRET (kind: 'device');
      // user JWTs are signed with JWT_SECRET. Before this fix the guard
      // only tried JWT_SECRET, so /screens/:id/manifest requests carrying
      // a device token 401'd with 'Invalid or expired' — which surfaced
      // as 'unable to connect' on the paired browser player.
      const parts = token.split('.');
      let unverifiedKind: string | undefined;
      if (parts.length === 3) {
        try {
          const raw = Buffer.from(parts[1], 'base64url').toString('utf8');
          unverifiedKind = JSON.parse(raw)?.kind;
        } catch { /* malformed header — let verify throw below */ }
      }

      const isDeviceToken = unverifiedKind === 'device';
      // Device tokens verify against the DEVICE_JWT_SECRET key RING
      // (security/key-ring.ts): primary first, then — during a rotation
      // window only — the previous value, so a screen still holding a token
      // minted on the retiring key is not 401'd before it renews. User
      // tokens are unchanged (JWT_SECRET, one key).
      const deviceRing = isDeviceToken ? deviceJwtSecretRing() : null;
      const secret = deviceRing
        ? deviceRing.primary
        : requireSecret('JWT_SECRET', { devFallback: 'dev_only_jwt_secret_CHANGE_ME' });

      // SEC-010 follow-on (2026-09-05) — PIN THE ALGORITHM.
      //
      // `verifyAsync` with no `algorithms` accepts whatever the token's own
      // header declares. jsonwebtoken 9.x with a STRING secret already
      // refuses `alg: none` and refuses to check an RS/ES signature against
      // an HMAC key, so this is defence in depth rather than a live hole —
      // but SEC-001 pinned exactly this on the device leg
      // (`DEVICE_JWT_ALGORITHMS` in screens/device-auth.ts) and the user
      // session leg has no business being the looser of the two. An
      // allowlist is also what survives a future refactor that swaps the
      // secret for a key object, which is where the real confusion attack
      // lives.
      const payload = await this.jwtService
        .verifyAsync(token, { secret, algorithms: USER_JWT_ALGORITHMS })
        .catch(async (primaryError: unknown) => {
          // Previous key, device tokens only, and only when a window is open.
          // The PRIMARY's error is the one surfaced when both refuse, so the
          // 401 reads exactly as it did with a single key.
          if (!deviceRing?.previous) throw primaryError;
          try {
            return await this.jwtService.verifyAsync(token, {
              secret: deviceRing.previous,
              algorithms: USER_JWT_ALGORITHMS,
            });
          } catch {
            throw primaryError;
          }
        });

      // AUTH-01 (2026-08-04) — REJECT PARTIAL-FLOW TOKENS AS SESSIONS.
      //
      // The MFA challenge token is signed by the SAME JwtService, and therefore
      // the same JWT_SECRET, as a real session token (mfa-challenge-token.ts:32).
      // It is only distinguished by a `purpose: 'mfa_challenge'` claim, and
      // MfaController does check it (mfa.controller.ts:489, :770) — but that
      // check only runs on the MFA routes. This guard never looked at `purpose`
      // at all, so the half-authenticated token minted after the PASSWORD step
      // was accepted everywhere as a fully-authenticated session.
      //
      // That defeated the second factor outright. With only the password:
      //   POST /auth/login            -> { mfaRequired: true, mfaToken }
      //   POST /auth/change-password  with `Authorization: Bearer <mfaToken>`
      // returned a REAL access_token carrying the victim's role and tenant, and
      // revoked the victim's live sessions on the way past. POST /auth/mfa/disable
      // was reachable the same way and strips MFA from the account permanently.
      // The admin-forced `mfaRequired` policy mints the same token, so enforcing
      // 2FA on a user gave them no protection either.
      //
      // Fail closed on the CLAIM, not on a list of routes: no legitimate session
      // token sets `purpose`. Verified repo-wide — the only production writer is
      // issueMfaChallengeToken; session tokens (auth.service.ts:171, :252,
      // tenants.controller.ts:266) omit it, and device tokens are keyed by
      // `kind: 'device'` instead. So any token carrying `purpose` is a
      // partial-flow token being replayed where a session is required, and any
      // FUTURE partial token that follows the same convention is rejected here
      // automatically rather than needing this guard to be updated again.
      if (payload && typeof payload === 'object' && 'purpose' in payload && (payload as any).purpose) {
        throw new UnauthorizedException('Invalid or expired authentication token');
      }

      // Token revocation checks. Lane-1 P0 fix: previously a Redis error
      // here LOGGED AND ALLOWED the token (fail-open), so a brief Redis
      // hiccup let already-revoked tokens (logout, role downgrade) keep
      // working. Now we fail CLOSED — if we can't confirm the token isn't
      // revoked, we deny. Clients retry; transient Redis outages cause a
      // brief auth blip rather than an auth bypass.
      //
      // P1-4 (2026-05-28): this block was gated on
      // `process.env.NODE_ENV === 'production'`, making logout + every
      // revocation a SILENT NO-OP in staging / preview / misconfigured
      // deploys — while SSE (sse.controller.ts) and the WS gateway
      // (realtime.gateway.ts) checked unconditionally. Gate removed: the
      // check now runs in every environment and already fails closed, so
      // there is no remaining environment where a revoked token survives.
      try {
        // (a) Single-token revocation — the logout path SADDs the exact
        //     bearer token here.
        const isRevoked = await this.redisService.sismember('jwt_revoked_list', token);
        if (isRevoked) {
          throw new UnauthorizedException('Session revoked');
        }

        // (b) P1-1 — per-user mass revocation. Individual user JWTs carry
        //     no `jti` and a user can hold several live tokens, so the
        //     single-token set above can't revoke a demoted user's OTHER
        //     sessions. When an admin tightens a user's privileges (role
        //     downgrade, canTriggerPanic→false) the writer records a
        //     per-user "invalid-before" epoch; any token issued before it
        //     is rejected. Device tokens (sub=screenId, no `iat`-vs-user
        //     semantics) are exempt — this is a user-privilege control.
        if (unverifiedKind !== 'device' && payload?.sub && typeof payload.iat === 'number') {
          const invalidBefore = await this.redisService.getTokenInvalidBefore(payload.sub);
          if (invalidBefore != null && payload.iat < invalidBefore) {
            throw new UnauthorizedException('Session revoked');
          }
        }

        // Both stores answered — close any open outage window (and log the
        // recovery line with the counts) so the next outage gets a fresh,
        // freshly-logged grace period. See security/revocation-posture.ts.
        revocationPosture.observeConfirmed();
      } catch (redisError) {
        if (redisError instanceof UnauthorizedException) {
          throw redisError;
        }

        // ── SEC-012 (2026-09-04) — uncertainty is not permission ──────────
        //
        // Redis AND the Postgres mirror both failed. That used to answer
        // "not revoked" inside RedisService and let the request through; the
        // lookups now surface it, and the decision is made HERE because this
        // is the only revocation call site that can see the request and
        // therefore classify its purpose.
        //
        // Everything fails closed except ONE named, bounded, instrumented
        // case: a DEVICE credential doing a GET/HEAD, for at most ten
        // minutes after the outage opened. That is the manifest backstop
        // (apps/api/src/emergency/CLAUDE.md emergency safeguard #4) — it is served from an
        // in-process hot cache, so it still works while Postgres is down,
        // and it is how a lockdown reaches the fleet when the push channel
        // is gone. Refusing it would trade a confidentiality bug for a
        // life-safety availability bug during the exact incident most likely
        // to coincide with a real emergency.
        //
        // User sessions, API keys, every mutation, and device reads past the
        // grace window are all refused for the whole outage.
        if (isRevocationIndeterminateError(redisError)) {
          const decision = revocationPosture.decide(
            classifyRevocationPurpose({
              principalKind: isDeviceToken ? 'device' : 'user',
              method: request.method,
            }),
          );
          if (!decision.allow) {
            throw new UnauthorizedException('Auth check unavailable; please retry');
          }
          // Allowed under the continuity exception — fall through and build
          // the principal. `revocationPosture.decide` already logged it.
        } else {
          const msg = redisError instanceof Error ? redisError.message : String(redisError);
          console.warn('[JwtAuthGuard] Redis revocation check failed (failing closed):', msg);
          throw new UnauthorizedException('Auth check unavailable; please retry');
        }
      }

      if (isDeviceToken) {
        // Device identity — consumed by controllers that care (manifest,
        // cache-status, emergency-assets). kind='device' + sub=screenId
        // is the contract; no role / tenant assumptions here.
        request['user'] = {
          id: payload.sub,
          sub: payload.sub,
          kind: 'device',
          tenantId: payload.tenantId,
          fp: payload.fp,
        };
      } else {
        // Assign the structured payload to Request object for RbacGuard to consume
        // Token contains: { sub: user.id, tenantId, role } — see auth.service.ts
        // NOTE: both `id` and `userId` are populated. Most controllers read
        // req.user.id; a couple of older ones (tenants/switchTenant) still
        // read req.user.userId. Populating both avoids switch-500s when a
        // refactor only updates one call-site.
        request['user'] = {
          id: payload.sub,
          userId: payload.sub,
          email: payload.email,
          role: payload.role,
          tenantId: payload.tenantId,
          // 2026-07-25 — auth.service signs `tenantSlug` into the token but this
          // object never copied it, so every `req.user.tenantSlug` read was
          // undefined. BillingController.billingUrl fell back to the literal
          // 'dashboard', sending Stripe Checkout / Customer Portal returns to
          // /dashboard/settings/billing — a route that does not exist, i.e. a 404
          // for a customer who just paid.
          tenantSlug: payload.tenantSlug,
          districtId: payload.districtId,
          schoolId: payload.schoolId || payload.tenantId,
          canTriggerPanic: payload.canTriggerPanic,
          // ACC-07 — surface the CURRENT session's clock so any route that
          // re-mints a token (tenant switch) can cap the new token at the
          // remaining lifetime instead of silently extending it.
          tokenIat: typeof payload.iat === 'number' ? payload.iat : undefined,
          tokenExp: typeof payload.exp === 'number' ? payload.exp : undefined,
        };
        // FIRST-LOGIN CREDENTIAL SETUP — read the claim here, act on it after
        // the try/catch (see the `setupClaim` declaration for why).
        setupClaim = typeof payload.msc === 'boolean' ? payload.msc : undefined;
        verifiedClaim = typeof payload.evv === 'boolean' ? payload.evv : undefined;
      }
    } catch (error) {
      // Catching the specific error allows us to see if it was a token issue or a Redis crash
      if (error instanceof UnauthorizedException) {
        throw error;
      }
      throw new UnauthorizedException('Invalid or expired authentication token');
    }

    // FIRST-LOGIN CREDENTIAL SETUP — an account provisioned with a placeholder
    // email and a starter password may reach only the three routes in
    // SETUP_REQUIRED_ALLOWED_ROUTES until it has claimed its own credentials.
    // Runs BEFORE the archive check so a gated request never pays that lookup.
    await this.assertCredentialSetupComplete(request, setupClaim);
    await this.assertEmailVerified(request, verifiedClaim);

    // ACC-05 — an ARCHIVED tenant must not be able to fire a life-safety
    // action. Login is already blocked for archived tenants and archiving
    // revokes the tenant's live sessions, so reaching here means an edge case
    // (a tenant archived by a direct DB/script write that bypassed the
    // controller). This is the runtime backstop for exactly that.
    await this.assertActorTenantNotArchived(request);

    return true;
  }

  /** Lower-cased request path, without query string. Never throws. */
  private requestPath(request: Request): string {
    const raw =
      (request as any)?.originalUrl ?? (request as any)?.url ?? (request as any)?.path ?? '';
    return String(raw).split('?')[0].toLowerCase();
  }

  private isMutating(request: Request): boolean {
    const method = String((request as any)?.method || 'GET').toUpperCase();
    return method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS';
  }

  /**
   * Refuse an api-key write to alert configuration (2026-12-02): one log line,
   * one DENIED row naming the key and what it reached for, a 403 with a code.
   */
  private refuseAlertConfig(
    request: Request,
    verified: { id: string; tenantId: string; role: string },
    path: string,
    keyScopes: string[] | null,
    what: string,
  ): never {
    this.guardLogger.warn(
      `API key ${verified.id} (tenant ${verified.tenantId}) was refused on ${path} — ` +
        `alert configuration (${what}) requires a signed-in user.`,
    );
    this.recordApiKeyUse(request, verified, path, 'DENIED', {
      scopes: keyScopes,
      reason: 'alert-config',
      requiredScope: null,
      // A looping integration must not flood audit_logs; one row per key and
      // route per window still says which key reached for what, and when.
      suppressionKey: `${verified.id}:alert-config:${path}`,
    });
    throw new ForbiddenException({ ...API_KEY_ALERT_CONFIG_REFUSAL });
  }

  /**
   * Attributable forensic row for an API-key request (ACC-06). Fire-and-forget
   * — the auth path must never block or fail on an audit write.
   *
   * 2026-08-03: also stamps the first-class `apiKeyId` column, so this row is
   * returned by the same "everything key X did" query as the action rows
   * rather than only being findable by parsing `details` JSON.
   */
  private recordApiKeyUse(
    request: Request,
    verified: { id: string; tenantId: string; role: string },
    path: string,
    outcome: 'ALLOWED' | 'DENIED',
    extra?: {
      /** null = an unrestricted (pre-scopes) key. */
      scopes?: string[] | null;
      reason?: string;
      requiredScope?: string | null;
      /**
       * When present, an identical denial is written at most once per
       * `API_KEY_DENIAL_LOG_WINDOW_MS`. Omitted for the emergency deny, which
       * is always recorded.
       */
      suppressionKey?: string;
    },
  ): void {
    if (!this.prisma) return;
    if (extra?.suppressionKey && this.denialRecentlyLogged(extra.suppressionKey)) return;

    const details = JSON.stringify({
      apiKeyId: verified.id,
      role: verified.role,
      // `null` here means an unrestricted (pre-scopes) key — worth recording
      // verbatim so an investigator can tell "was granted everything" apart
      // from "was granted nothing".
      scopes: extra?.scopes ?? null,
      method: String((request as any)?.method || '').toUpperCase(),
      path,
      outcome,
      ...(extra?.reason ? { reason: extra.reason } : {}),
      ...(extra?.requiredScope ? { requiredScope: extra.requiredScope } : {}),
      ip: clientIpFromRequest(request),
      ua: ((request.headers?.['user-agent'] as string | undefined) || '').slice(0, 256),
    });
    this.prisma.client.auditLog
      .create({
        data: {
          tenantId: verified.tenantId,
          // No user — this IS the point of the row: the key is the actor, and
          // `apiKeyId` names it.
          userId: null,
          apiKeyId: verified.id,
          action: outcome === 'DENIED' ? 'API_KEY_REQUEST_DENIED' : 'API_KEY_REQUEST',
          targetType: 'TenantApiKey',
          targetId: verified.id,
          details,
        },
      })
      .catch((e: any) =>
        this.guardLogger.warn(`API-key audit row failed: ${e?.message ?? e}`),
      );
  }

  /**
   * True when an identical denial was already recorded inside the window.
   * Per-replica and best-effort by design — this only bounds log VOLUME; the
   * request is refused either way.
   */
  private denialRecentlyLogged(key: string): boolean {
    const now = Date.now();
    const last = this.denialLogSeen.get(key);
    if (last != null && now - last < API_KEY_DENIAL_LOG_WINDOW_MS) return true;
    if (this.denialLogSeen.size >= API_KEY_DENIAL_LOG_MAX_ENTRIES) {
      for (const [k, at] of this.denialLogSeen) {
        if (now - at >= API_KEY_DENIAL_LOG_WINDOW_MS) this.denialLogSeen.delete(k);
      }
      // Still full of live entries — drop the map rather than grow unbounded.
      // Worst case we write one extra row per key; that is the safe failure.
      if (this.denialLogSeen.size >= API_KEY_DENIAL_LOG_MAX_ENTRIES) {
        this.denialLogSeen.clear();
      }
    }
    this.denialLogSeen.set(key, now);
    return false;
  }

  /**
   * FIRST-LOGIN CREDENTIAL SETUP (2026-09-03) — refuse everything but
   * `SETUP_REQUIRED_ALLOWED_ROUTES` for an account that has not yet claimed
   * its own email + password. See that constant for the full rationale,
   * including why emergency routes are deliberately gated too.
   *
   * HOW THE STATE IS RESOLVED, in order:
   *
   *   1. The token's `msc` claim. Every session-mint path that reads the LIVE
   *      user row stamps it (`AuthService.login`, `refreshSession`,
   *      `signSessionToken`), so the overwhelmingly common case answers from
   *      the token with ZERO database work — the same trust model `role` and
   *      `canTriggerPanic` already use on this path.
   *
   *   2. Claim ABSENT → verify against the row, cached for
   *      SETUP_CHECK_TTL_MS. Absence is the FAIL-SAFE direction on purpose: a
   *      token minted by a path that does not stamp the claim (a legacy token
   *      from before this shipped, the MFA challenge trade-in, the
   *      workspace-switch mint) is CHECKED rather than trusted, so no mint
   *      site can silently become a bypass by forgetting to carry the flag.
   *
   * SETTING THE FLAG ON AN ACCOUNT THAT ALREADY HOLDS A LIVE SESSION must be
   * paired with `RedisService.markUserTokensInvalid(userId)` — exactly as
   * every other privilege TIGHTENING in this codebase is (see
   * `users.controller.revokeUserTokens`). Without that, the already-minted
   * `msc: false` token stays valid until it expires. Provisioning creates
   * accounts WITH the flag, before any session can exist, so the normal path
   * is unaffected.
   *
   * AVAILABILITY NOTE (deliberate): a FAILED lookup ALLOWS and logs at ERROR,
   * matching `assertActorTenantNotArchived` immediately below. This gate is a
   * provisioning-hygiene control, not a threat boundary — the credential
   * itself was already verified above. Failing closed here would 403 every
   * legacy-token holder fleet-wide on a single database blip, and a database
   * that cannot answer this query cannot serve the request being gated either.
   */
  private async assertCredentialSetupComplete(
    request: Request,
    setupClaim: boolean | undefined,
  ): Promise<void> {
    const user = (request as any).user;
    // Machine identities have no credentials to set up. API keys never reach
    // here (they return earlier); a device token is a paired screen, which
    // must keep playing content regardless of who administers its tenant.
    if (!user || user.kind === 'device' || user.kind === 'api-key') return;
    const userId: string | undefined = user.id ?? user.userId;
    if (!userId) return;

    let mustSetup: boolean;
    if (typeof setupClaim === 'boolean') {
      mustSetup = setupClaim;
    } else {
      if (!this.prisma) return;
      const cached = this.setupCache.get(userId);
      if (cached && Date.now() - cached.at < SETUP_CHECK_TTL_MS) {
        mustSetup = cached.mustSetup;
      } else {
        try {
          // ten-ok: identity SELF-lookup — id IS the authenticated JWT principal
          const row = await this.prisma.client.user.findUnique({
            where: { id: userId },
            select: { mustSetupCredentials: true },
          });
          mustSetup = !!row?.mustSetupCredentials;
          this.rememberSetupState(userId, mustSetup);
        } catch (e) {
          this.guardLogger.error(
            `Credential-setup check failed for user ${userId} (ALLOWING — see the ` +
              `availability note): ${e instanceof Error ? e.message : e}`,
          );
          return;
        }
      }
    }

    if (!mustSetup) return;

    const path = this.requestPath(request);
    const method = String((request as any)?.method || 'GET').toUpperCase();
    if (SETUP_REQUIRED_ALLOWED_ROUTES.some((r) => r.method === method && r.path === path)) {
      return;
    }

    this.guardLogger.warn(
      `Refused ${method} ${path} for user ${userId} — first-login credential setup is ` +
        `not complete.`,
    );
    // One wording for both setups: since launch QA S1 (2026-10-24) an account
    // given a temporary password by an admin sets up its password only — it
    // is never asked for an email.
    throw new ForbiddenException({
      code: 'SETUP_REQUIRED',
      message: 'Finish setting up your account before using VenueOS.',
    });
  }

  /**
   * SELF-SIGNUP EMAIL VERIFICATION (2026-10-11) — refuse everything but
   * EMAIL_VERIFICATION_ALLOWED_ROUTES while the account's email is unproven.
   *
   * Only a token carrying `evv: false` (minted while the email was unproven)
   * costs a lookup — against the live row, cached SETUP_CHECK_TTL_MS, so the
   * gate lifts within that window of the code being confirmed even before the
   * token is replaced. `evv: true` and an absent claim pass with NO database
   * work: only a public self-signup is ever pending, and every path that can
   * mint a session for one stamps the claim (see `emailVerifiedClaim`). A
   * FAILED lookup ALLOWS and logs (same availability note as the setup gate).
   */
  private async assertEmailVerified(request: Request, verifiedClaim: boolean | undefined): Promise<void> {
    const user = (request as any).user;
    if (!user || user.kind === 'device' || user.kind === 'api-key') return;
    const userId: string | undefined = user.id ?? user.userId;
    if (!userId) return;
    if (verifiedClaim !== false) return;
    if (!this.prisma) return;

    let pending: boolean;
    const cached = this.verifyCache.get(userId);
    if (cached && Date.now() - cached.at < SETUP_CHECK_TTL_MS) {
      pending = cached.pending;
    } else {
      try {
        // ten-ok: identity SELF-lookup — id IS the authenticated JWT principal
        const row = await this.prisma.client.user.findUnique({
          where: { id: userId },
          select: { emailVerificationPending: true },
        });
        pending = !!row?.emailVerificationPending;
        if (this.verifyCache.size >= SETUP_CACHE_MAX_ENTRIES) this.verifyCache.clear();
        this.verifyCache.set(userId, { pending, at: Date.now() });
      } catch (e) {
        this.guardLogger.error(
          `Email-verification check failed for user ${userId} (ALLOWING): ${e instanceof Error ? e.message : e}`,
        );
        return;
      }
    }
    if (!pending) return;

    const path = this.requestPath(request);
    const method = String((request as any)?.method || 'GET').toUpperCase();
    if (EMAIL_VERIFICATION_ALLOWED_ROUTES.some((r) => r.method === method && r.path === path)) return;
    throw new ForbiddenException({
      code: 'EMAIL_VERIFICATION_REQUIRED',
      message: 'Confirm your email address with the code we sent before using VenueOS.',
    });
  }

  /** Write the setup-state cache, sweeping expired entries when it fills. */
  private rememberSetupState(userId: string, mustSetup: boolean): void {
    const now = Date.now();
    if (this.setupCache.size >= SETUP_CACHE_MAX_ENTRIES) {
      for (const [k, v] of this.setupCache) {
        if (now - v.at >= SETUP_CHECK_TTL_MS) this.setupCache.delete(k);
      }
      // Still full of live entries — drop the map rather than grow unbounded.
      // Worst case we re-read a few rows; that is the safe failure.
      if (this.setupCache.size >= SETUP_CACHE_MAX_ENTRIES) this.setupCache.clear();
    }
    this.setupCache.set(userId, { mustSetup, at: now });
  }

  /**
   * ACC-05 — refuse emergency actions from a user whose tenant is archived.
   *
   * AVAILABILITY NOTE (deliberate): if the lookup itself FAILS we ALLOW and
   * log at ERROR. This is a housekeeping control (a retired location), not a
   * threat gate, and a life-safety product must never let a DB hiccup be the
   * reason a lockdown does not fire. A truly-down database fails the trigger
   * downstream anyway (it writes Tenant + AuditLog), so allowing here
   * forfeits nothing. Contrast the token-revocation checks above, which fail
   * CLOSED because there the check IS the security boundary.
   */
  private async assertActorTenantNotArchived(request: Request): Promise<void> {
    const path = this.requestPath(request);
    if (!ARCHIVED_TENANT_DENIED_PATH_PREFIXES.some((p) => path.startsWith(p))) return;
    const user = (request as any).user;
    const tenantId: string | undefined = user?.tenantId;
    if (!tenantId || !this.prisma) return;

    try {
      const cached = this.archiveCache.get(tenantId);
      let archived: boolean;
      if (cached && Date.now() - cached.at < ARCHIVE_CHECK_TTL_MS) {
        archived = cached.archived;
      } else {
        const row = await this.prisma.client.tenant.findUnique({
          where: { id: tenantId },
          select: { archivedAt: true },
        });
        archived = !!row?.archivedAt;
        this.archiveCache.set(tenantId, { archived, at: Date.now() });
      }
      if (archived) {
        this.guardLogger.warn(
          `Refused ${path} for archived tenant ${tenantId} (user ${user?.id ?? 'unknown'}).`,
        );
        throw new ForbiddenException(
          'This workspace is archived. Restore it before triggering emergency actions.',
        );
      }
    } catch (e) {
      if (e instanceof ForbiddenException) throw e;
      this.guardLogger.error(
        `Archived-tenant check failed for ${tenantId} on ${path} (ALLOWING — life-safety ` +
          `availability): ${e instanceof Error ? e.message : e}`,
      );
    }
  }

  private extractTokenFromHeader(request: Request): string | undefined {
    // Standard Bearer token extraction
    const [type, token] = request.headers.authorization?.split(' ') ?? [];
    return type === 'Bearer' ? token : undefined;
  }
}