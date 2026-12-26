import { Controller, Get, Put, Post, Patch, Delete, Body, Param, UseGuards, Request, HttpException, HttpStatus, Optional, UseFilters } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../realtime/redis.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RbacGuard } from '../auth/rbac.guard';
import { DenyDevicePrincipalGuard } from '../auth/deny-device-principal.guard';
import { RequireRoles } from '../auth/roles.decorator';
import { AppRole } from '@cms/database';
import {
  ORGANIZATION_NAME_MAX_LENGTH,
  isReservedTenantSlug,
  isVertical,
  effectiveEmergencyEnabled,
  emergencyEnablementLocked,
  emergencyVerticalStated,
  effectiveMfaEnforced,
  normalizeTimeZoneInput,
  resolveEffectiveTimeZone,
  slugFromName,
  studentPrivacyAppliesToVertical,
} from '@cms/api-types';
// 2026-10-24 — a location's automatic time zone, from its own coordinates
// (the same offline lookup the screen manifest uses).
import { autoTimeZoneFor } from '../screens/screen-time-zone';
import { evaluateMfaPolicy } from '../auth/mfa-policy';
import { tenantMfaEnforced } from '../auth/tenant-mfa-enforcement';
import { randomBytes, createHash, createHmac, timingSafeEqual } from 'crypto';
import { availableOrganizationSlug, slugForNewTenant, TenantUrlClaimConflict } from './tenant-slug';
import { collectDescendantTenantIds } from '../emergency/tenant-hierarchy';
import { nearestAlertAbove, organisationsAbove } from '../emergency/alert-raised-above';
import { alertIdentityDisabled, isTenantAlertActive } from '../emergency/tenant-alert-identity';
import { initializeEmergencyLocations } from './emergency-defaults';
import { SupportAccessService } from '../support-access/support-access.service';
import { buildAutoUpdateReport } from '../player-ota/auto-update-report';
import { TenantArchiveHasScreens, TenantArchiveHasScreensFilter } from './archive-has-screens';
import { customerTree, poolUsage } from '../license/license-pool';
import { assertSupportReach, currentSupportAccessFrame } from '../support-access/support-access.context';

/** Transaction attempts for a rename that loses a race for its new URL. */
const ORGANIZATION_RENAME_ATTEMPTS = 3;

/** A USB ingest outcome: a short UPPER_SNAKE code (DETECTED, NEEDS_ACCESS, REJECTED_HASH …). */
export const USB_INGEST_OUTCOME = /^[A-Z][A-Z_]{0,39}$/;

/** The people who read a location's USB history, and may add to it; the screens themselves need no role. */
export const USB_HISTORY_ROLES: readonly AppRole[] = [AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN];

/** Device-supplied text for the USB ingest trail: a string, trimmed and capped, or null. */
export function clipText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const t = value.trim();
  if (!t) return null;
  return t.length <= max ? t : t.slice(0, max);
}

/**
 * A LOCATION's time zone as the dashboard shows it (2026-10-24): the stored
 * setting when there is one, else the automatic zone from the location's own
 * coordinates, else null (screens there use the device's zone). Pure over
 * the row; the same resolver every screen's manifest runs
 * (`screen-time-zone.ts`), minus the per-screen levels.
 */
export function locationTimeZoneView(row: {
  timezone?: string | null;
  latitude?: number | null;
  longitude?: number | null;
}): { timeZone: string | null; timeZoneSource: 'location' | 'auto' | 'device'; timeZoneAuto: string | null } {
  const resolved = resolveEffectiveTimeZone({
    locationSetting: row.timezone ?? null,
    auto: autoTimeZoneFor({ location: { latitude: row.latitude ?? null, longitude: row.longitude ?? null } }),
  });
  return {
    timeZone: resolved.zone,
    timeZoneSource: resolved.source === 'screen' ? 'location' : resolved.source,
    timeZoneAuto: resolved.auto?.zone ?? null,
  };
}

@Controller('api/v1/tenants')
@UseGuards(JwtAuthGuard, RbacGuard)
export class TenantsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    // ACC-05 — archiving a tenant must also END its users' live sessions.
    // RealtimeModule is @Global so this resolves without an extra import.
    private readonly redis: RedisService,
    // SUPPORT ACCESS (2026-10-11) — @Global SupportAccessModule. Optional so the
    // many specs that build this controller by hand keep compiling; in the
    // running app it is always injected, and the request frame (opened by the
    // global interceptor) is the fallback (support-access.context.ts).
    @Optional() private readonly supportAccess?: SupportAccessService,
  ) {}

  /**
   * Returns the list of tenants (schools) the current user is allowed to switch into.
   * - SUPER_ADMIN: all tenants
   * - DISTRICT_ADMIN: the user's district plus its child schools
   * - Others: just their own tenant
   */
  @Get('accessible')
  @UseGuards(DenyDevicePrincipalGuard) // the dashboard's switcher; no screen calls it
  async listAccessible(@Request() req: any) {
    const role = req.user.role as string;
    const tenantId = req.user.tenantId as string;

    if (role === AppRole.SUPER_ADMIN) {
      const all = await this.prisma.client.tenant.findMany({
        where: { archivedAt: null }, // archived (retired/test) tenants hidden from the switcher
        select: { id: true, name: true, slug: true, parentId: true, isInternal: true } as any,
        orderBy: [{ parentId: 'asc' }, { name: 'asc' }],
      });
      // SUPPORT ACCESS (2026-10-11): names are console metadata and stay
      // listed; `supportAccess` says whether the switch would succeed —
      // 'internal' | 'home' | 'grant' | null (ask the customer first).
      const basis = this.supportAccess ? await this.supportAccess.reachableBasisBulk(req.user, all as any) : null;
      return {
        current: tenantId,
        tenants: all.map((t: any) => ({
          id: t.id,
          name: t.name,
          slug: t.slug,
          parentId: t.parentId,
          supportAccess: basis ? (basis.get(t.id) ?? null) : 'internal',
        })),
      };
    }

    if (role === AppRole.DISTRICT_ADMIN) {
      const me = await this.prisma.client.tenant.findUnique({
        where: { id: tenantId },
        select: { id: true, name: true, slug: true, parentId: true },
      });
      // District admins may belong to the district OR be represented via parent.
      const districtId = me?.parentId ?? me?.id;
      if (!districtId) return { current: tenantId, tenants: me ? [me] : [] };
      const tenants = await this.prisma.client.tenant.findMany({
        where: { AND: [{ archivedAt: null }, { OR: [{ id: districtId }, { parentId: districtId }] }] },
        select: { id: true, name: true, slug: true, parentId: true },
        orderBy: [{ parentId: 'asc' }, { name: 'asc' }],
      });
      return { current: tenantId, tenants };
    }

    // Single-school admins / contributors / viewers: their HOME location plus
    // every location they were given (USER SCOPING, 2026-10-11) — and nothing
    // else. A person with no extra locations gets exactly the old answer.
    const locationIds = await this.personLocationIds(req.user.userId ?? req.user.id);
    const ids = [...new Set([tenantId, ...locationIds])];
    if (ids.length === 1) {
      const me = await this.prisma.client.tenant.findUnique({
        where: { id: tenantId },
        select: { id: true, name: true, slug: true, parentId: true },
      });
      return { current: tenantId, tenants: me ? [me] : [] };
    }
    const tenants = await this.prisma.client.tenant.findMany({
      // The active tenant is listed even if archived (it is where the session
      // is); every other location only while live.
      where: { OR: [{ id: tenantId }, { id: { in: ids }, archivedAt: null }] },
      select: { id: true, name: true, slug: true, parentId: true },
      orderBy: [{ parentId: 'asc' }, { name: 'asc' }],
    });
    return { current: tenantId, tenants };
  }

  /**
   * USER SCOPING (2026-10-11): the person's HOME tenant plus the locations
   * they were given (`user_location_access`), read from the live rows — never
   * from the token. Only the same organisation counts: a row pointing outside
   * the home's organisation (which the People editor never writes) is ignored.
   */
  private async personLocationIds(userId: string | undefined): Promise<string[]> {
    if (!userId) return [];
    const client: any = this.prisma.client;
    // ten-ok: identity SELF-lookup — id IS the authenticated JWT principal
    const me = await client.user.findFirst({
      where: { id: userId, deletedAt: null },
      select: { tenantId: true, locationAccess: { select: { tenantId: true } } },
    });
    if (!me) return [];
    const extra: string[] = (me.locationAccess ?? []).map((r: { tenantId: string }) => r.tenantId);
    if (extra.length === 0) return [me.tenantId];
    const home = await client.tenant.findUnique({ where: { id: me.tenantId }, select: { id: true, parentId: true } });
    const rootId = home?.parentId ?? me.tenantId;
    const sameOrg = await client.tenant.findMany({
      where: { id: { in: extra }, OR: [{ id: rootId }, { parentId: rootId }] },
      select: { id: true },
    });
    return [me.tenantId, ...sameOrg.map((t: { id: string }) => t.id)];
  }

  /**
   * District-only — list child schools (tenants whose parentId === current
   * district id). Includes a quick screen count per child so the UI can
   * show "Lincoln HS · 12 screens" without a second query.
   */
  @Get('children')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN)
  async listChildren(@Request() req: any) {
    const tenantId = req.user.tenantId as string;
    const me = await this.prisma.client.tenant.findUnique({
      where: { id: tenantId },
      select: { id: true, parentId: true },
    });
    if (!me) throw new HttpException({ code: 'TENANT_NOT_FOUND', message: 'Tenant not found' }, HttpStatus.NOT_FOUND);
    // If the current user is on a child tenant, treat their parent as the
    // district. If they're already on the district itself, use their own id.
    const districtId = me.parentId ?? me.id;
    const children = await this.prisma.client.tenant.findMany({
      where: { parentId: districtId, archivedAt: null }, // archived children excluded from the locations list + count
      select: {
        id: true, name: true, slug: true, createdAt: true,
        // 2026-10-24 — each location's address + time-zone setting + saved
        // coordinates, so the Locations list can say "America/Chicago ·
        // automatic" per row (the automatic zone is derived from the
        // coordinates right here, never stored).
        address: true, latitude: true, longitude: true, timezone: true,
        _count: { select: { screens: true, users: true } },
      } as any,
      orderBy: { name: 'asc' },
    });
    return {
      districtId,
      children: (children as any[]).map((row) => ({ ...row, ...locationTimeZoneView(row) })),
    };
  }

  /**
   * District-only — create a new child school under the current district.
   * Caller must be DISTRICT_ADMIN of the parent (or SUPER_ADMIN). The new
   * tenant inherits the parent's emergency settings as defaults but is
   * otherwise independent.
   */
  @Post('children')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async createChild(
    @Request() req: any,
    @Body() body: { name?: string; slug?: string; address?: string; latitude?: number; longitude?: number },
  ) {
    const name = (body?.name || '').trim();
    // 2026-05-25 — operator: "why even show URL Slug...we dont need
    // to show the /name at all, it just happens." Slug is now
    // ALWAYS derived from name silently; the form no longer collects
    // it. Body.slug kept as a back-compat override for cron / API
    // callers but defaulted from name otherwise.
    // The form sends the label it derived from the name, so a name with no
    // Latin letters arrives with none, or with a lone digit; both get the
    // neutral label. A label somebody chose is used as it is, or refused.
    const askedSlug = (body?.slug || '').trim() ? slugFromName(body.slug as string) : null;
    const rawSlug = askedSlug === null || askedSlug === slugFromName(name) ? slugForNewTenant(name) : askedSlug;
    if (!name) throw new HttpException({ code: 'TENANT_LOCATION_NAME_REQUIRED', message: 'Location name is required' }, HttpStatus.BAD_REQUEST);
    if (!rawSlug || rawSlug.length < 2) throw new HttpException({ code: 'TENANT_SLUG_TOO_SHORT', message: 'Name must produce a slug of at least 2 characters' }, HttpStatus.BAD_REQUEST);
    // 2026-05-25 — optional address. Bounded length. If the client
    // used the AddressAutocomplete picker, lat/lng come along too
    // and we skip Sprint 8's geocoder roundtrip entirely. Bounds-
    // check the coords against world ranges so a broken payload
    // can't write garbage values. Coords only stored when BOTH
    // are present (a single coord alone is meaningless).
    const address = (body?.address || '').trim().slice(0, 500) || null;
    const lat =
      typeof body?.latitude === 'number' && body.latitude >= -90 && body.latitude <= 90
        ? body.latitude
        : null;
    const lon =
      typeof body?.longitude === 'number' && body.longitude >= -180 && body.longitude <= 180
        ? body.longitude
        : null;
    const coordsValid = lat !== null && lon !== null;

    const callerTenantId = req.user.tenantId as string;
    const callerTenant = await this.prisma.client.tenant.findUnique({
      where: { id: callerTenantId },
      select: { id: true, parentId: true, name: true, vertical: true },
    });
    if (!callerTenant) throw new HttpException({ code: 'TENANT_CALLER_NOT_FOUND', message: 'Caller tenant not found' }, HttpStatus.NOT_FOUND);
    // The district is either the caller (top-level) or its parent (if
    // they're already a child). Enforces that DISTRICT_ADMIN of a child
    // can't accidentally spawn siblings — they go to the district.
    const districtId = callerTenant.parentId ?? callerTenant.id;
    // 2026-08-31 — children INHERIT the organization's vertical. Without
    // this every "Add a gym" child defaulted to K12 and was then graded
    // against the K12 emergency set ("No content wired for: Lockdown,
    // Hold, Secure…" on a gym — the operator's screenshot). Read the
    // DISTRICT row's vertical (the caller may itself be a child).
    const districtVertical =
      districtId === callerTenant.id
        ? ((callerTenant as any).vertical as string | null)
        : (
            await this.prisma.client.tenant.findUnique({
              where: { id: districtId },
              select: { vertical: true },
            })
          )?.vertical ?? null;

    // Slug uniqueness is global across all tenants, not just per-district. A
    // reserved word (a route the web origin already serves) is unavailable in
    // exactly the way a taken slug is — same status, same code.
    const existing = await this.prisma.client.tenant.findUnique({ where: { slug: rawSlug } });
    if (existing || isReservedTenantSlug(rawSlug)) throw new HttpException({ code: 'TENANT_SLUG_TAKEN', message: 'That slug is already taken' }, HttpStatus.CONFLICT);

    const child = await this.prisma.client.$transaction(async (tx) => {
      const created = await tx.tenant.create({
        data: {
          name,
          slug: rawSlug,
          parentId: districtId,
          address,
          ...(districtVertical ? { vertical: districtVertical } : {}),
          ...(coordsValid ? { latitude: lat, longitude: lon } : {}),
        } as any,
        select: { id: true, name: true, slug: true, parentId: true, createdAt: true },
      });
      await tx.auditLog.create({
        data: {
          tenantId: districtId,
          userId: req.user.userId,
          action: 'CHILD_TENANT_CREATED',
          targetType: 'Tenant',
          targetId: created.id,
          // Audit records WHICH fields were provided (hasAddress)
          // but not the raw address itself (PII).
          details: JSON.stringify({ name, slug: rawSlug, parentTenantId: districtId, hasAddress: !!address, hasCoords: coordsValid }),
        },
      });
      return created;
    });

    return { success: true, child };
  }

  /**
   * Switch the caller into a different tenant they're authorized to
   * access (parent's children, or any tenant for SUPER_ADMIN). Issues
   * a NEW JWT scoped to the target tenant — without this, navigating
   * to /child-slug/dashboard leaves the old JWT in place and queries
   * still scope to the original tenant.
   *
   * Auth rules:
   *   - SUPER_ADMIN: can switch into any tenant
   *   - DISTRICT_ADMIN: can switch into their own tenant + any child of it
   *   - Other roles: 403
   *
   * The user's role is preserved on switch (DISTRICT_ADMIN of parent
   * becomes DISTRICT_ADMIN of the child). They retain full admin
   * powers in the child workspace.
   */
  @Post('switch')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async switchTenant(
    @Request() req: any,
    @Body() body: { tenantId?: string },
  ) {
    const targetId = (body?.tenantId || '').trim();
    if (!targetId) throw new HttpException({ code: 'TENANT_ID_REQUIRED', message: 'tenantId is required' }, HttpStatus.BAD_REQUEST);

    const role = req.user.role as string;
    const callerTenantId = req.user.tenantId as string;

    const target = await this.prisma.client.tenant.findUnique({
      where: { id: targetId },
      // `vertical` is REQUIRED here: the returned user object carries
      // tenantVertical, which the dashboard's useTenantCopy reads to pick
      // the industry-aware UI. Omitting it (the pre-2026-06-01 bug) made
      // EVERY account switch reset the displayed industry to the K12
      // ("school") default, because the client stored a user with no
      // vertical. Mirror the login response shape exactly.
      //
      // `mfaEnforced` (2026-09-11) — a switch mints a session scoped to a
      // DIFFERENT tenant, so the policy that applies is the TARGET's, not the
      // caller's. Without this, a DISTRICT_ADMIN signed into a tenant that
      // opted out could switch into a sibling that enforces and be handed a
      // full session there having never satisfied that organization's policy:
      // per-tenant enforcement would be advisory for exactly the identities it
      // most needs to cover. Dropping it from this select is a build failure
      // at `tenantMfaEnforced()` below.
      select: { id: true, name: true, slug: true, parentId: true, vertical: true, mfaEnforced: true },
    });
    if (!target) throw new HttpException({ code: 'TENANT_TARGET_NOT_FOUND', message: 'Target tenant not found' }, HttpStatus.NOT_FOUND);

    // Authorization
    let authorized = false;
    let supportGrantId: string | null = null;
    let supportBasis: string | null = null;
    if (role === AppRole.SUPER_ADMIN) {
      // SUPPORT ACCESS (2026-10-11): "SUPER_ADMIN can switch into any tenant"
      // is over. A VenueOS super admin enters an internal organisation or
      // their own home freely; a CUSTOMER organisation only under an active,
      // customer-approved SupportAccessGrant that covers the target
      // (`SupportAccessService.reach`). Otherwise 403 SUPPORT_ACCESS_REQUIRED
      // — the console is where to ask. The grant id rides into the audit row.
      const access = this.supportAccess ?? currentSupportAccessFrame()?.service ?? null;
      if (access) {
        const decision = await access.reach(req.user, target.id);
        if (!decision.allowed) throw SupportAccessService.refusal();
        supportGrantId = decision.grantId;
        supportBasis = decision.basis;
      }
      authorized = true;
    } else if (role === AppRole.DISTRICT_ADMIN) {
      // Allow if target is the caller's own tenant, the caller's parent,
      // or a sibling/child of either (covers both directions of the tree).
      const callerTenant = await this.prisma.client.tenant.findUnique({
        where: { id: callerTenantId },
        select: { id: true, parentId: true },
      });
      const districtId = callerTenant?.parentId ?? callerTenant?.id;
      authorized = target.id === districtId || target.parentId === districtId;
    } else if (role === AppRole.SCHOOL_ADMIN || role === AppRole.CONTRIBUTOR || role === AppRole.RESTRICTED_VIEWER) {
      // USER SCOPING (2026-10-11): a location role may switch between its HOME
      // and the locations it was given — live rows, same organisation — and
      // never into an archived one. Same role in each; the MFA policy of the
      // TARGET still applies below.
      const mine = await this.personLocationIds(req.user.userId ?? req.user.id);
      const archived = await this.prisma.client.tenant.findFirst({
        where: { id: target.id, archivedAt: { not: null } },
        select: { id: true },
      });
      authorized = mine.includes(target.id) && !archived;
    }
    if (!authorized) {
      throw new HttpException({ code: 'TENANT_SWITCH_NOT_AUTHORIZED', message: 'You are not authorized to switch into that tenant' }, HttpStatus.FORBIDDEN);
    }

    // Pull the user record so we have canTriggerPanic etc. in the new payload
    // ten-ok: identity SELF-lookup — id is the authenticated JWT principal building its own switch payload
    const user = await this.prisma.client.user.findUnique({
      where: { id: req.user.userId },
      // `mfaRequired` + `mfaTotpVerifiedAt` (2026-09-11) are the remaining
      // policy inputs — see the MFA gate immediately below.
      select: {
        id: true,
        email: true,
        role: true,
        canTriggerPanic: true,
        mfaRequired: true,
        mfaTotpVerifiedAt: true,
        // WEBAUTHN (2026-09-21) — a passkey satisfies the policy, so the gate
        // below reads it too. Without this count an admin whose second factor
        // is a passkey would be refused entry to every enforcing workspace
        // they legitimately administer.
        _count: { select: { passkeys: true } },
      },
    });
    if (!user) throw new HttpException({ code: 'TENANT_USER_NOT_FOUND', message: 'User not found' }, HttpStatus.NOT_FOUND);

    // ── SEC-008 / per-tenant enforcement (2026-09-11) — THE SIXTH GATE ────
    // This endpoint was the one user-session mint that never consulted the MFA
    // policy at all. Harmless while the policy was purely per-user (the
    // identity's own requirement had already been satisfied at login to get
    // the token that authorizes this call); a real cross-tenant bypass the
    // moment the policy became per-TENANT. Evaluated against the TARGET.
    //
    // A 403, not the enrollment envelope: the caller already holds a valid
    // session in their home workspace, so there is nothing to recover — they
    // are told plainly that this organization requires a second factor. Their
    // existing session is untouched.
    if (
      evaluateMfaPolicy(
        { ...user, hasPasskey: (user._count?.passkeys ?? 0) > 0 },
        { tenantEnforced: tenantMfaEnforced(target) },
      ).blocking
    ) {
      throw new HttpException(
        {
          code: 'TENANT_SWITCH_MFA_REQUIRED',
          message:
            'That organization requires two-factor authentication. Set up an authenticator on your account before switching into it.',
        },
        HttpStatus.FORBIDDEN,
      );
    }

    const payload = {
      sub: user.id,
      email: user.email,
      tenantId: target.id,
      role: user.role,
      canTriggerPanic: user.canTriggerPanic,
    };
    // ── ACC-07 (2026-08-01) — a tenant switch must not EXTEND the session ──
    // This unconditionally signed a 30-DAY token. A user who logged in
    // WITHOUT "remember me" holds a 1-hour session (auth.module signOptions),
    // and one click of the workspace switcher — a navigation action, not an
    // authentication one — silently upgraded it to the 30-day rememberMe
    // ceiling. On a shared district workstation that turns "I closed the tab"
    // into a month-long live credential, and it made the rememberMe policy
    // trivially bypassable. The replacement token now expires no later than
    // the one that authorized it: switching workspaces changes SCOPE, never
    // LIFETIME. (A floor of 60s keeps a switch made in the last seconds of a
    // session from handing back an already-dead token.)
    const nowSec = Math.floor(Date.now() / 1000);
    const currentExp = typeof req.user?.tokenExp === 'number' ? req.user.tokenExp : null;
    const remainingSec = currentExp !== null ? currentExp - nowSec : null;
    // ── Trust-wave D hardening (2026-08-09) — the ANCHOR rides through too ──
    // A switch-minted token used to omit `origIat`; POST /auth/refresh then
    // anchored its sliding cap at that token's own iat, so one click of
    // switch-to-HOME re-anchored the 12h/30d ceiling — a stolen token could
    // slide forever by re-switching. Same principle as ACC-07 above: a switch
    // changes SCOPE — never LIFETIME, and never the refresh ANCHOR. origIat
    // (and the rememberMe class marker) carry forward unchanged from the
    // token that authorized the switch; absent both (legacy token), the
    // incoming token's iat is the honest anchor — never "now".
    const [, priorRawToken] = req.headers?.authorization?.split(' ') ?? [];
    const prior = (priorRawToken ? this.jwtService.decode(priorRawToken) : null) as
      | Record<string, unknown>
      | null;
    const priorOrigIat =
      typeof prior?.origIat === 'number'
        ? prior.origIat
        : typeof prior?.iat === 'number'
          ? prior.iat
          : nowSec;
    const access_token = this.jwtService.sign(
      { ...payload, origIat: priorOrigIat, ...(prior?.rm === true ? { rm: true } : {}) },
      // No `exp` on the incoming token (shouldn't happen — every issuer sets
      // one) → fall back to the module default rather than inventing 30 days.
      remainingSec !== null ? { expiresIn: Math.max(60, remainingSec) } : undefined,
    );

    // Audit: this is a privileged action; log who switched into where.
    await this.prisma.client.auditLog.create({
      data: {
        tenantId: target.id,
        userId: user.id,
        action: 'TENANT_SWITCH',
        targetType: 'Tenant',
        targetId: target.id,
        ...(supportGrantId ? { supportGrantId } : {}),
        details: JSON.stringify({
          fromTenantId: callerTenantId,
          toTenantId: target.id,
          slug: target.slug,
          ...(supportBasis ? { supportAccess: supportBasis, supportGrantId } : {}),
        }),
      } as any,
    }).catch(() => { /* don't fail the switch on audit write */ });

    return {
      success: true,
      access_token,
      user: {
        id: user.id, email: user.email, role: user.role,
        tenantId: target.id, tenantSlug: target.slug,
        // 2026-06-01 — carry the TARGET tenant's industry + name so a
        // switch keeps the vertical-aware UI on the account you switched
        // INTO (was missing → every switch fell back to K12/"school").
        // Raw value; the client (useTenantCopy → normalizeVertical) maps
        // legacy aliases + falls back to K12 only for unknown.
        tenantVertical: (target as any).vertical || 'K12',
        tenantName: target.name ?? null,
        canTriggerPanic: user.canTriggerPanic,
      },
      tenant: target,
    };
  }

  /**
   * Update mutable fields on the CALLER'S tenant (not children): `vertical`,
   * `name`, `address` and coordinates. DISTRICT_ADMIN + SUPER_ADMIN only, and
   * it only ever writes `req.user.tenantId` — nothing in the body can name
   * another tenant.
   *
   * THE ACCOUNT URL FOLLOWS THE NAME (owner's decision, 2026-10): when the
   * organization's name actually CHANGES, its slug (the `[schoolId]` route
   * segment) is re-derived from the new name in the SAME transaction as the
   * rename and its audit row. Three rules keep that from ever surprising anyone:
   *
   *   1. Only a real name change touches the URL. A save that sends the same
   *      name back (a client that always posts name + address) leaves it alone,
   *      as do address-only and industry-only saves.
   *   2. An organization with a single-sign-on configuration keeps its URL.
   *      The identity provider has the callback / metadata URLs — which embed
   *      the slug — registered on ITS side, so renaming would silently break
   *      sign-in. The name still changes; the response says `urlKept: 'sso'`.
   *   3. The unique constraint on `Tenant.slug` is the real guard. The
   *      availability read in `availableOrganizationSlug` is only a courtesy; a
   *      competing claim between that read and the write surfaces as P2002 on
   *      the tenant update, which rolls the transaction back and retries with a
   *      suffix. Audit failures are NOT swallowed: they roll the rename back.
   *
   * LEAVING K-12 KEEPS STUDENT PRIVACY ON. A school's student names and photos
   * are off public outputs until an administrator confirms them; that rule is
   * tied to the K-12 industry. When the industry changes away from K-12 the same
   * transaction states "our athletes include minors" for the organisation, so
   * nothing starts showing because of the change. An administrator turns it off
   * on purpose under Settings, Sports (`PUT /sports/student-privacy/serves-minors`),
   * which records who did.
   */
  @Patch('me')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN)
  async updateMyTenant(
    @Request() req: any,
    @Body() body: {
      vertical?: string; name?: string; address?: string | null; latitude?: number; longitude?: number;
      // 2026-10-24 — the location's time-zone SETTING (IANA). `null` / `''`
      // clears it back to automatic (from the address); unknown → 400.
      timezone?: string | null;
    },
  ) {
    const tenantId = req.user.tenantId;
    const data: any = {};
    if (body.timezone !== undefined) {
      const verdict = normalizeTimeZoneInput(body.timezone);
      if (!verdict.ok) {
        throw new HttpException(
          { code: 'TENANT_TIMEZONE_INVALID', message: 'timezone must be an IANA zone such as America/Chicago, or empty for automatic' },
          HttpStatus.BAD_REQUEST,
        );
      }
      data.timezone = verdict.zone;
    }
    if (body.vertical) {
      const v = body.vertical.toUpperCase();
      // Validated against the canonical VERTICALS list
      // (packages/api-types/src/verticals.ts) — single source of truth.
      if (!isVertical(v)) throw new HttpException({ code: 'TENANT_VERTICAL_INVALID', message: 'Invalid vertical' }, HttpStatus.BAD_REQUEST);
      data.vertical = v;
    }
    if (body.name !== undefined) {
      // A string, trimmed, 1–120 characters — anything else is a 400 before any
      // read or write (a number used to reach `.trim()` and 500).
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      if (!name) throw new HttpException({ code: 'TENANT_NAME_REQUIRED', message: 'Organization name is required' }, HttpStatus.BAD_REQUEST);
      if (name.length > ORGANIZATION_NAME_MAX_LENGTH) throw new HttpException({ code: 'TENANT_NAME_TOO_LONG', message: `Organization name must be ${ORGANIZATION_NAME_MAX_LENGTH} characters or fewer` }, HttpStatus.BAD_REQUEST);
      data.name = name;
    }
    // 2026-05-25 — address editable here. Empty string explicitly
    // clears the field (operator might want to remove a wrong
    // address); null is also treated as "clear." A NON-empty trimmed
    // string overwrites. Anything outside those branches (e.g. the
    // body field absent entirely) leaves the column untouched.
    if (body.address !== undefined) {
      const trimmed = (body.address ?? '').trim().slice(0, 500);
      data.address = trimmed || null;
      // Whenever address changes we MUST invalidate the cached
      // lat/lng — Sprint 8's geocoder will re-run on the new value.
      // Without this, an operator who corrects "123 Main St" → "456
      // Oak St" would keep the old coords until manual refresh.
      data.latitude = null;
      data.longitude = null;
    }
    // 2026-05-25 — when the client used AddressAutocomplete it sends
    // lat/lng alongside the address. These OVERWRITE the null-out
    // above (since they're for the new address). Bounds-checked
    // against world ranges. Skipped if address change wasn't part
    // of this PATCH (lat/lng without an address change is also
    // accepted — operator might manually correct coords without
    // changing the string).
    if (typeof body.latitude === 'number' && body.latitude >= -90 && body.latitude <= 90) {
      data.latitude = body.latitude;
    }
    if (typeof body.longitude === 'number' && body.longitude >= -180 && body.longitude <= 180) {
      data.longitude = body.longitude;
    }
    if (Object.keys(data).length === 0) throw new HttpException({ code: 'TENANT_NOTHING_TO_UPDATE', message: 'Nothing to update' }, HttpStatus.BAD_REQUEST);

    // Everything below runs in ONE transaction per attempt: the single-sign-on
    // check, the URL availability reads, the tenant write and its audit row.
    // `tx` is the only handle used inside — a read or write through
    // `this.prisma.client` would sit OUTSIDE the transaction and survive its
    // rollback.
    for (let attempt = 1; attempt <= ORGANIZATION_RENAME_ATTEMPTS; attempt += 1) {
      try {
        return await this.prisma.client.$transaction(async (tx) => {
          const before = await tx.tenant.findUnique({
            where: { id: tenantId }, select: { name: true, slug: true, vertical: true },
          });
          if (!before) throw new HttpException({ code: 'TENANT_NOT_FOUND', message: 'Tenant not found' }, HttpStatus.NOT_FOUND);
          const patch = { ...data };
          const leavesK12 = patch.vertical !== undefined
            && studentPrivacyAppliesToVertical(before.vertical) && !studentPrivacyAppliesToVertical(patch.vertical);
          let urlKept: 'sso' | null = null;
          if (typeof patch.name === 'string' && patch.name !== before.name) {
            const sso = await tx.tenantSSOConfig.findUnique({ where: { tenantId }, select: { id: true } });
            if (sso) urlKept = 'sso';
            else patch.slug = await availableOrganizationSlug(tx, patch.name, tenantId);
          }
          const updated = await tx.tenant.update({
            where: { id: tenantId }, data: patch,
            select: { id: true, name: true, slug: true, vertical: true, address: true },
          }).catch((error: unknown) => {
            // Tag only the statement that wrote a URL: a uniqueness failure
            // anywhere else (the audit insert) must not be misread as a
            // competing URL claim and retried.
            if (patch.slug !== undefined && (error as { code?: string }).code === 'P2002') throw new TenantUrlClaimConflict();
            throw error;
          });
          if (leavesK12) {
            // Also over an earlier "no": that answer was about the time before it was a school.
            await tx.studentPrivacyPolicy.upsert({
              where: { tenantId },
              create: { tenantId, servesMinors: true },
              update: { servesMinors: true },
            });
          }
          await tx.auditLog.create({
            data: {
              tenantId, userId: req.user.userId ?? req.user.id ?? null,
              action: 'TENANT_UPDATED', targetType: 'Tenant', targetId: tenantId,
              details: JSON.stringify({
                ...patch, previousName: before.name, previousSlug: before.slug,
                ...(patch.vertical !== undefined ? { previousVertical: before.vertical } : {}),
                ...(leavesK12 ? { studentPrivacyKeptOn: true } : {}),
                ...(urlKept ? { urlKept } : {}),
              }),
            },
          });
          return { ...updated, urlKept };
        });
      } catch (error) {
        const retryable = error instanceof TenantUrlClaimConflict || (error as { code?: string }).code === 'P2034';
        if (!retryable) throw error;
        if (attempt === ORGANIZATION_RENAME_ATTEMPTS) break;
      }
    }
    throw new HttpException({ code: 'TENANT_URL_BUSY', message: 'The organization URL changed at the same time. Please save again.' }, HttpStatus.CONFLICT);
  }

  /**
   * Delete a child tenant. SUPER_ADMIN + DISTRICT_ADMIN of the parent.
   * Refuses to delete a tenant that:
   *   - has its own children (delete those first)
   *   - has any registered screens (would orphan paired devices)
   *   - has an active emergency override (life-safety guard)
   *   - is the caller's own current tenant (would lock them out)
   * Cascades via Prisma onDelete: Cascade for things like users,
   * playlists, assets, audit logs (per schema).
   */
  @Delete('children/:id')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN)
  async deleteChild(
    @Request() req: any,
    @Param('id') id: string,
  ) {
    if (!id) throw new HttpException({ code: 'TENANT_ID_REQUIRED', message: 'Tenant id required' }, HttpStatus.BAD_REQUEST);
    if (id === req.user.tenantId) {
      throw new HttpException({ code: 'TENANT_CANNOT_DELETE_CURRENT', message: 'You cannot delete the tenant you are currently in. Switch out first.' }, HttpStatus.BAD_REQUEST);
    }

    const target = await this.prisma.client.tenant.findUnique({
      where: { id },
      select: { id: true, name: true, slug: true, parentId: true, emergencyStatus: true },
    });
    if (!target) throw new HttpException({ code: 'TENANT_NOT_FOUND', message: 'Tenant not found' }, HttpStatus.NOT_FOUND);
    // SUPPORT ACCESS (2026-10-11): a super admin deletes a customer's location only under a grant.
    await assertSupportReach(req.user, target.id);

    // Authorization — only SUPER_ADMIN or DISTRICT_ADMIN of the parent
    if (req.user.role !== AppRole.SUPER_ADMIN) {
      const callerTenant = await this.prisma.client.tenant.findUnique({
        where: { id: req.user.tenantId },
        select: { id: true, parentId: true },
      });
      const districtId = callerTenant?.parentId ?? callerTenant?.id;
      if (target.parentId !== districtId) {
        throw new HttpException({ code: 'TENANT_DELETE_NOT_AUTHORIZED', message: 'You are not authorized to delete that tenant' }, HttpStatus.FORBIDDEN);
      }
    }

    // Safety checks
    // 2026-07-21 (functional depth audit) — the guard used to treat anything
    // other than 'NORMAL'/'' as an active emergency, but the fleet's at-rest
    // value is 'INACTIVE' (all-clear writes it; every calm tenant carries it)
    // — so EVERY tenant 409'd as "active emergency" and location deletion
    // NEVER worked, with an alarming false message. Calm set below; anything
    // else is a real severity written by the trigger path (e.g. CRITICAL).
    const CALM_EMERGENCY_STATUSES = ['', 'NORMAL', 'INACTIVE'];
    if (target.emergencyStatus && !CALM_EMERGENCY_STATUSES.includes(target.emergencyStatus)) {
      throw new HttpException({ code: 'TENANT_DELETE_ACTIVE_EMERGENCY', message: 'Cannot delete a tenant with an active emergency. Clear the alert first.' }, HttpStatus.CONFLICT);
    }
    const [childCount, screenCount] = await Promise.all([
      this.prisma.client.tenant.count({ where: { parentId: id } }),
      this.prisma.client.screen.count({ where: { tenantId: id } }),
    ]);
    if (childCount > 0) {
      throw new HttpException({ code: 'TENANT_DELETE_HAS_CHILDREN', message: `Cannot delete: this tenant has ${childCount} child tenant(s). Delete those first.` }, HttpStatus.CONFLICT);
    }
    if (screenCount > 0) {
      throw new HttpException({ code: 'TENANT_DELETE_HAS_SCREENS', message: `Cannot delete: this tenant has ${screenCount} paired screen(s). Unpair them first or contact support to migrate.` }, HttpStatus.CONFLICT);
    }

    // Audit + delete ATOMICALLY. Previously the audit write was
    // `.catch(() => {})` and the delete ran regardless — so if the audit
    // insert failed, an entire tenant (users, assets, playlists, screens)
    // was destroyed with NO record. Now both run in one transaction: if the
    // audit can't be written, the delete rolls back and nothing is lost.
    // The audit is scoped to the PARENT tenant (when present) so it survives
    // the child's cascade delete.
    try {
      await this.prisma.client.$transaction(async (tx) => {
        await tx.auditLog.create({
          data: {
            tenantId: target.parentId || target.id,
            userId: req.user.userId,
            action: 'CHILD_TENANT_DELETED',
            targetType: 'Tenant',
            targetId: target.id,
            details: JSON.stringify({ name: target.name, slug: target.slug, parentTenantId: target.parentId }),
          },
        });
        await tx.tenant.delete({ where: { id } });
      });
    } catch (e: any) {
      // 2026-07-21 (functional depth audit) — a tenant that has EVER done an
      // audited action carries audit_logs rows that are FK-RESTRICT'd AND
      // protected by the DB-level immutability trigger (§16 — never weaken).
      // Hard delete is therefore architecturally impossible for any tenant
      // with history; the old behavior surfaced that as an opaque 500
      // DATABASE_ERROR. Be honest instead. The real product answer is
      // archive/soft-delete (same precedent as user soft-delete, which hit
      // this exact wall) — tracked as a follow-up.
      if (e?.code === 'P2003') {
        throw new HttpException({
          code: 'TENANT_DELETE_HAS_HISTORY',
          message: 'This location has activity history (audit records) that is retained for compliance, so it cannot be permanently deleted. Location archiving is the supported path — contact support if you need this location hidden.',
        }, HttpStatus.CONFLICT);
      }
      throw e;
    }
    return { success: true, deletedId: id };
  }

  // ── Tenant archive (soft-delete) ──────────────────────────────────────
  // Hard delete is architecturally impossible for any tenant with audit
  // history (audit_logs FK RESTRICT + §16 immutability trigger). Archiving is
  // the supported retire/cleanup path: it's REVERSIBLE (unarchive), sets
  // archived_at, and every fleet/list/count/cascade query filters archivedAt:
  // null — so an archived location stops making a parent read as multi-location
  // "HQ" (the map goes away) and drops out of the switcher, without a data wipe.
  private readonly CALM_EMERGENCY = ['', 'NORMAL', 'INACTIVE'];

  private async setArchived(reqUser: any, id: string, archived: boolean) {
    if (!id) throw new HttpException({ code: 'TENANT_ID_REQUIRED', message: 'Tenant id required' }, HttpStatus.BAD_REQUEST);
    if (id === reqUser.tenantId) {
      throw new HttpException({ code: 'TENANT_CANNOT_ARCHIVE_CURRENT', message: 'You cannot archive the tenant you are currently in. Switch out first.' }, HttpStatus.BAD_REQUEST);
    }
    const target = await this.prisma.client.tenant.findUnique({
      where: { id },
      select: { id: true, name: true, slug: true, parentId: true, emergencyStatus: true, archivedAt: true },
    });
    if (!target) throw new HttpException({ code: 'TENANT_NOT_FOUND', message: 'Tenant not found' }, HttpStatus.NOT_FOUND);
    // SUPPORT ACCESS (2026-10-11): archiving a customer's location needs a grant too.
    await assertSupportReach(reqUser, target.id);
    // Scope (2026-08-30 — operator: "once I add a location I have no way to
    // delete it"): DISTRICT_ADMIN may archive/unarchive ONLY a direct child
    // of their own tenant. SUPER_ADMIN keeps the global reach. Never
    // cross-district, never self (guarded above), never an unrelated id.
    if (reqUser.role !== 'SUPER_ADMIN' && target.parentId !== reqUser.tenantId) {
      throw new HttpException(
        { code: 'TENANT_ARCHIVE_FORBIDDEN', message: 'You can only remove locations that belong to your organization.' },
        HttpStatus.FORBIDDEN,
      );
    }
    // Never archive a tenant mid-emergency (would hide an active life-safety
    // surface). Only a real severity blocks it; the at-rest 'INACTIVE' is calm.
    if (archived && target.emergencyStatus && !this.CALM_EMERGENCY.includes(target.emergencyStatus)) {
      throw new HttpException({ code: 'TENANT_ARCHIVE_ACTIVE_EMERGENCY', message: 'Cannot archive a tenant with an active emergency. Clear the alert first.' }, HttpStatus.CONFLICT);
    }
    // The screens of an archived location stop receiving alerts (every alert
    // path skips archived locations), so a location is not archived while a
    // screen is paired in it or anywhere below it. "Paired" is the licence
    // seat count's own rule and tree. No role overrides this.
    if (archived) {
      const { used } = await poolUsage(this.prisma.client, await customerTree(this.prisma.client, target.id));
      const count = [...used.values()].reduce((n, c) => n + c, 0);
      if (count > 0) throw new TenantArchiveHasScreens(count);
    }
    // Audit + flip atomically. Audit is scoped to the PARENT when present so it
    // survives independent of the (now-hidden) child.
    await this.prisma.client.$transaction(async (tx) => {
      await tx.auditLog.create({
        data: {
          tenantId: target.parentId || target.id,
          userId: reqUser.userId,
          action: archived ? 'TENANT_ARCHIVED' : 'TENANT_UNARCHIVED',
          targetType: 'Tenant',
          targetId: target.id,
          details: JSON.stringify({ name: target.name, slug: target.slug, parentTenantId: target.parentId }),
        },
      });
      await tx.tenant.update({ where: { id }, data: { archivedAt: archived ? new Date() : null } });
    });

    // ── ACC-05 (2026-08-01) — archiving must END the tenant's sessions ─────
    // Archiving was a DISPLAY-layer change only: the tenant vanished from
    // lists and maps while every one of its users kept logging in normally,
    // and an admin among them could still fire /emergency/trigger at real
    // screens belonging to a "retired" location. Blocking LOGIN (AuthService
    // + SsoService) closes the front door, but a token already issued stays
    // valid for up to 30 days — so archiving also revokes every live session
    // for the tenant's users, using the same per-user invalid-before marker
    // the role-downgrade path uses.
    //
    // Best-effort per user: archiving is an admin housekeeping action and
    // must not 500 because one Redis write failed. Failures are counted and
    // returned so the operator sees a partial outcome instead of a false
    // "done", and the runtime backstop in JwtAuthGuard still refuses
    // emergency actions from an archived tenant either way.
    let sessionsRevoked = 0;
    let sessionRevocationFailures = 0;
    if (archived) {
      const members = await this.prisma.client.user.findMany({
        where: { tenantId: id },
        select: { id: true },
      });
      for (const m of members) {
        try {
          await this.redis.markUserTokensInvalid(m.id);
          sessionsRevoked += 1;
        } catch {
          sessionRevocationFailures += 1;
        }
      }
      if (sessionRevocationFailures > 0) {
        console.warn(
          `[Tenants] archive ${id}: ${sessionRevocationFailures}/${members.length} session ` +
            `revocations failed; those tokens remain valid until they expire.`,
        );
      }
    }

    return { success: true, id, archived, sessionsRevoked, sessionRevocationFailures };
  }

  // DISTRICT_ADMIN allowed 2026-08-30 (direct children only — enforced in
  // setArchived). The UI affordance lives on the settings locations card.
  @Post(':id/archive')
  @UseFilters(TenantArchiveHasScreensFilter)
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN)
  async archiveTenant(@Request() req: any, @Param('id') id: string) {
    return this.setArchived(req.user, id, true);
  }

  @Post(':id/unarchive')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN)
  async unarchiveTenant(@Request() req: any, @Param('id') id: string) {
    return this.setArchived(req.user, id, false);
  }

  // Bulk archive — SUPER_ADMIN cleanup of a reviewed id list. Per-id failures
  // (emergency / paired screens / current / not-found) are collected, never aborting the batch.
  @Post('archive-bulk')
  @RequireRoles(AppRole.SUPER_ADMIN)
  async archiveBulk(@Request() req: any, @Body() body: { ids?: string[] }) {
    const ids = Array.isArray(body?.ids) ? body.ids.filter((x) => typeof x === 'string') : [];
    if (!ids.length) throw new HttpException({ code: 'TENANT_IDS_REQUIRED', message: 'ids[] required' }, HttpStatus.BAD_REQUEST);
    const archived: string[] = [];
    const skipped: Array<{ id: string; code: string }> = [];
    for (const id of ids) {
      try { await this.setArchived(req.user, id, true); archived.push(id); }
      catch (e: any) { skipped.push({ id, code: e?.response?.code || e?.code || 'ERROR' }); }
    }
    return { success: true, archivedCount: archived.length, archived, skipped };
  }

  /**
   * Is a group / one-screen emergency alert live where this user would see
   * it? (alert targeting, 2026-10-05)
   *
   * Same tenant window as GET /emergency/active: the user's own tenant, plus
   * the tenants below it for a DISTRICT_ADMIN / SUPER_ADMIN (who may target a
   * school's screen). A row from before alert identity (GPIO input, the
   * floor-plan endpoint) counts too — it is an alert on a screen and was
   * previously invisible to the dashboard. An expired row does not.
   *
   * FAIL-SOFT to `null`, "could not be read": this is a dashboard hint read on
   * every tenant poll and must never 500 the dashboard. It changes no screen: the override rows
   * the manifest reads are untouched by this read either way.
   */
  private async scopedEmergencyAlertActive(user: any, tenantId: string): Promise<boolean | null> {
    if (!tenantId) return false;
    try {
      const ids =
        user?.role === AppRole.DISTRICT_ADMIN || user?.role === AppRole.SUPER_ADMIN
          ? [tenantId, ...(await collectDescendantTenantIds(this.prisma.client.tenant as any, tenantId))]
          : [tenantId];
      const now = new Date();
      const candidates: Array<{ screenId: string }> = await (this.prisma.client as any).screenEmergencyOverride.findMany({
        where: {
          tenantId: { in: ids },
          OR: [{ scopeType: { in: ['group', 'device'] } }, { alertId: null }],
          AND: [{ OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] }],
        },
        select: { screenId: true },
        take: 200,
      });
      if (candidates.length === 0) return false; // the normal case: one query
      // A row whose screen was deleted shows nothing anywhere (deleting a
      // screen leaves its override row behind) and has no all-clear target —
      // it must not hold the dashboard lock up. Same rule as /emergency/active.
      const live = await this.prisma.client.screen.count({
        where: { tenantId: { in: ids }, id: { in: candidates.map((c) => c.screenId) } },
      });
      return live > 0;
    } catch {
      return null;
    }
  }

  /**
   * The alert of an organisation above, for a location whose own row is calm
   * (2026-12-25). Ending a location's own alert calms its row, and its screens
   * go back to the alert above it (the manifest's inheritance). A dashboard
   * reading only the row looked normal while that alert was still on them.
   *
   * Returned as the same four fields a district's send writes on the row, so
   * the dashboard shows the one state it already knows. The same walk and kill
   * switch as GET /emergency/active, which lists the alert, so the two agree.
   * Read-only: no row changes, and only the raiser can end it
   * (alert-raised-above.ts). One small read per level above; none for an
   * organisation with nothing above it or with an alert of its own.
   *
   * FAIL-SOFT to `null`, "could not be read", like the read above.
   */
  private async alertFromAbove(row: any): Promise<Record<string, unknown> | null> {
    if (!row.parentId || isTenantAlertActive(row) || alertIdentityDisabled()) return {};
    try {
      const alert = nearestAlertAbove(await organisationsAbove(this.prisma.client.tenant as any, row.parentId));
      if (!alert) return {};
      return {
        emergencyStatus: alert.emergencyStatus,
        emergencyIsDrill: alert.emergencyIsDrill === true,
        emergencyAlertId: alert.emergencyAlertId ?? null,
        emergencyTriggeredAt: alert.emergencyTriggeredAt ?? null,
      };
    } catch {
      return null;
    }
  }

  @Get()
  @UseGuards(DenyDevicePrincipalGuard) // tenant settings for the dashboard; no screen calls it
  async getTenantInfo(@Request() req: any) {
    const tenantId = req.user.tenantId;
    const tenant = await this.prisma.client.tenant.findUnique({
      where: { id: tenantId },
      select: {
        id: true,
        name: true,
        slug: true,
        // 2026-08-31 — child-location Fleet Command: the dashboard decides
        // "is this a child location?" from parentId (a child gets the same
        // command surface scoped to itself; a standalone leaf org keeps the
        // classic dashboard).
        parentId: true,
        vertical: true,
        // 2026-05-25 — expose address (+ future lat/lng) on the
        // current-tenant info endpoint so the edit-location UI
        // can prefill what's already stored.
        address: true,
        latitude: true,
        longitude: true,
        // 2026-10-24 — the location's time-zone setting (null = automatic);
        // the resolved `timeZone` view below is what the editor renders.
        timezone: true,
        emergencyStatus: true,
        // 2026-10-10 — whether the active tenant-wide alert is a DRILL, so the
        // dashboard overlay can say DRILL even when its alert list is down.
        emergencyIsDrill: true,
        // 2026-11-21 (EMG-01) — WHICH tenant-wide alert is active, so the
        // overlay's all-clear names it even when its alert list is down.
        // NULL = no alert, or one raised before alert identity existed.
        emergencyAlertId: true,
        emergencyTriggeredAt: true,
        // Which alert types have content of their own — all six types and
        // their portrait twins (2026-12-02). The dashboard chrome shows the
        // trigger once ANY is set (apps/web/src/lib/emergency-content.ts); it
        // used to see only the first three, so a school with only Hold,
        // Secure or Medical was told to set up alerts it already had.
        panicLockdownPlaylistId: true,
        panicWeatherPlaylistId: true,
        panicEvacuatePlaylistId: true,
        panicHoldPlaylistId: true,
        panicSecurePlaylistId: true,
        panicMedicalPlaylistId: true,
        panicLockdownPortraitPlaylistId: true,
        panicWeatherPortraitPlaylistId: true,
        panicEvacuatePortraitPlaylistId: true,
        panicHoldPortraitPlaylistId: true,
        panicSecurePortraitPlaylistId: true,
        panicMedicalPortraitPlaylistId: true,
        // Org-wide "require approval before content goes live" gate. Exposed
        // here so the settings page can render the current toggle state.
        requireContentApproval: true,
        // 2026-09-01 — standard LED poster module size (one panel). NULL on
        // both means "the built-in default" (DEFAULT_POSTER_STANDARD below);
        // the dashboard's LED-canvas picker and the settings card both read
        // it from here rather than from a second endpoint.
        posterStandardW: true,
        posterStandardH: true,
        // 2026-09-01 — emergency capability enablement. The RAW column is
        // nullable ("never stated"); `emergencyEnabledEffective` below is the
        // resolved answer the dashboard renders. Both ship because the
        // Settings editor has to distinguish "explicitly off" from "riding
        // the vertical default" (handoff §9.3 inheritance states).
        emergencyEnabled: true,
        // 2026-09-11 — per-tenant MFA enforcement. Same two-value shape as
        // emergency above: the RAW nullable column so the settings editor can
        // tell "explicitly optional" from "never stated", and the resolved
        // answer it actually renders (`mfaEnforcedEffective` below).
        mfaEnforced: true,
        // DEV-024 (Muse beta 2026-10-07): whether Export to USB is allowed,
        // so the playlists menu can say so up front instead of 403-ing after
        // the click. The boolean only — never the signing key.
        usbIngestEnabled: true,
      } as any,
    });
    if (!tenant) return tenant;
    const row = tenant as any;
    const vertical: unknown = row.vertical;
    const fromAbove = await this.alertFromAbove(row);
    const scopedActive = await this.scopedEmergencyAlertActive(req.user, tenantId);
    return {
      ...row,
      ...fromAbove,
      // 2026-12-26 — one of the two reads failed: "no alert" in this answer
      // means "not known". The dashboard keeps the alert view it has.
      ...(fromAbove === null || scopedActive === null ? { emergencyStateUnknown: true } : {}),
      // 2026-10-05 — alert targeting. `emergencyStatus` only describes the
      // tenant-wide ("All screens") alert; a group or one-screen alert never
      // touches it. The dashboard decides whether to raise its emergency
      // overlay from THIS endpoint (the 30 s poll it already runs), so the
      // second fact rides here instead of in a new poller.
      emergencyScopedAlertActive: scopedActive === true,
      emergencyEnabledEffective: effectiveEmergencyEnabled(vertical, row.emergencyEnabled),
      /** True for verticals that may never turn the capability off (K–12). */
      emergencyEnabledLocked: emergencyEnablementLocked(vertical),
      /** False when the industry was never stated — alerts then default to on as for a school, unlocked. */
      emergencyVerticalStated: emergencyVerticalStated(vertical),
      /** The resolved MFA posture — what the dashboard toggle renders. */
      mfaEnforcedEffective: effectiveMfaEnforced(row.mfaEnforced),
      // 2026-10-24 — the location's effective time zone: the setting when one
      // is stored, else the automatic zone from the saved coordinates, else
      // null (the device's own). `timeZoneAuto` is shown as "Automatic (X,
      // from the address)" whether or not a setting overrides it.
      ...locationTimeZoneView(row),
    };
  }

  // ──────────────────────────────────────────────────────────────────
  // Emergency capability enablement (2026-09-01, handoff §19.5).
  //
  // Replaces the browser-localStorage gate `emergencyEnabled:${tenantId}`,
  // which was per-device, per-profile and invisible to the server — two
  // admins in the same organization could see opposite answers about a
  // life-safety capability, and clearing a cache silently "turned it off".
  //
  // SCOPE: configuration only. This flag does NOT gate
  // POST /emergency/trigger or /all-clear, and it is NOT in the screen
  // manifest — nothing on the player path reads it, so nothing on the
  // player path changes. It decides whether the dashboard presents the
  // emergency configuration surface as an enabled capability.
  //
  // K–12 IS LOCKED ON. A school may not turn the capability off; the
  // request is refused with a message that says so rather than silently
  // succeeding or silently no-op'ing.
  // ──────────────────────────────────────────────────────────────────
  @Put('me/emergency-enabled')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async setEmergencyEnabled(
    @Request()
    req: { user: { tenantId: string; userId: string; role: AppRole } },
    @Body() body: { enabled?: boolean; applyToAllLocations?: boolean },
  ) {
    const tenantId = req.user.tenantId;
    const enabled = !!body?.enabled;
    const applyToAllLocations = body?.applyToAllLocations === true;
    if (
      body?.applyToAllLocations !== undefined &&
      typeof body.applyToAllLocations !== 'boolean'
    ) {
      throw new HttpException(
        {
          code: 'EMERGENCY_SCOPE_INVALID',
          message: 'Apply to all locations must be a boolean.',
        },
        HttpStatus.BAD_REQUEST,
      );
    }
    if (
      applyToAllLocations &&
      (!enabled ||
        (req.user.role !== AppRole.SUPER_ADMIN &&
          req.user.role !== AppRole.DISTRICT_ADMIN))
    ) {
      throw new HttpException(
        {
          code: 'EMERGENCY_SCOPE_FORBIDDEN',
          message:
            'Only company administrators turning emergency setup on can apply it to all locations.',
        },
        HttpStatus.FORBIDDEN,
      );
    }

    const current = (await this.prisma.client.tenant.findUnique({
      where: { id: tenantId },
      select: { vertical: true, emergencyEnabled: true } as any,
    })) as any;
    if (!current) {
      throw new HttpException(
        { code: 'TENANT_NOT_FOUND', message: 'Tenant not found' },
        HttpStatus.NOT_FOUND,
      );
    }

    if (!enabled && emergencyEnablementLocked(current.vertical)) {
      throw new HttpException(
        {
          code: 'EMERGENCY_ENABLEMENT_LOCKED',
          message:
            'Emergency alerts stay on for K-12 organizations and cannot be turned off. Change the organization industry first if this is not a school.',
        },
        HttpStatus.FORBIDDEN,
      );
    }

    // Update + immutable audit row in one transaction — the same shape the
    // other emergency-adjacent tenant mutations use. Details carry the
    // previous/next value only; no secrets (handoff §19.6).
    let initialization = {
      locationsEnabled: 0,
      locationsInitialized: 0,
      defaultBucketsLoaded: 0,
    };
    const previousEffective = effectiveEmergencyEnabled(
      current.vertical,
      current.emergencyEnabled,
    );
    const updated = await this.prisma.client.$transaction(
      async (tx) => {
        const t = (await tx.tenant.update({
          where: { id: tenantId },
          data: { emergencyEnabled: enabled } as any,
          select: { vertical: true, emergencyEnabled: true } as any,
        })) as any;
        if (applyToAllLocations) {
          const descendants = await collectDescendantTenantIds(
            tx.tenant,
            tenantId,
          );
          initialization = await initializeEmergencyLocations(
            tx,
            tenantId,
            descendants,
            req.user.userId,
          );
        }
        await tx.auditLog.create({
          data: {
            tenantId,
            userId: req.user.userId,
            action: 'EMERGENCY_ENABLED_CHANGED',
            targetType: 'Tenant',
            targetId: tenantId,
            details: JSON.stringify({
              scopeType: 'organization',
              scopeId: tenantId,
              changedFields: ['emergencyEnabled'],
              previous: {
                emergencyEnabled: current.emergencyEnabled ?? null,
                effective: previousEffective,
              },
              next: { emergencyEnabled: enabled, effective: enabled },
              applyToAllLocations,
              initialization,
            }),
          },
        });
        return t;
      },
      { timeout: 20_000 },
    );

    // Re-read authoritative state and return it — the editor shows success
    // only after the server confirms (§13.2, no optimistic success).
    return {
      ok: true,
      ...initialization,
      emergencyEnabled: updated.emergencyEnabled ?? null,
      emergencyEnabledEffective: effectiveEmergencyEnabled(
        updated.vertical,
        updated.emergencyEnabled,
      ),
      emergencyEnabledLocked: emergencyEnablementLocked(updated.vertical),
    };
  }

  // ──────────────────────────────────────────────────────────────────
  // Per-tenant MFA enforcement (2026-09-11).
  //
  // Greg: "i want people to have the options but for my riot accounts, leave
  // it turned on, we will keep that security so just new customers."
  //
  // ON  → this organization enforces the derived MFA policy: SUPER_ADMIN /
  //       DISTRICT_ADMIN / SCHOOL_ADMIN and anyone who can fire a panic must
  //       hold an authenticator before they get a full session.
  // OFF → optional. The per-user `mfaRequired` override still blocks, and
  //       anyone who has ALREADY set up an authenticator is still challenged
  //       for their code at sign-in — "optional" means "not forced to enrol",
  //       never "your existing factor is ignored".
  //
  // ⚠️ DELIBERATE DEVIATION FROM `me/emergency-enabled`, WHICH ALSO ALLOWS
  // SCHOOL_ADMIN. This write is SUPER_ADMIN / DISTRICT_ADMIN only. A
  // SCHOOL_ADMIN is INSIDE the set of accounts the policy covers, so letting
  // one flip it would be letting the governed party repeal the rule — a
  // self-service opt-out from a control that exists because a SCHOOL_ADMIN
  // can put a lockdown on every screen in a district. It matches
  // `me/content-approval` (read wider than write) for the same reason: an
  // org-wide policy is set by the org, not by one of its sites. SCHOOL_ADMIN
  // still READS the state through GET /tenants/me, and the dashboard renders
  // the control disabled for them rather than showing a button that 403s.
  //
  // NO SESSION FAN-OUT ON TIGHTEN, AND THAT IS STATED IN THE UI COPY. The
  // per-USER writer (`PUT /users/:id/mfa-required`) revokes that one user's
  // tokens; the equivalent here would be revoking every live session in the
  // organization from a settings toggle, which is a bigger, louder action
  // than the operator asked for. Existing sessions therefore keep running to
  // their own expiry — bounded, because BOTH refresh paths re-evaluate this
  // policy against the live row, so nothing slides past it — and the
  // requirement lands at each member's next sign-in. The toggle's copy says
  // exactly that; an operator must not have to infer it.
  // ──────────────────────────────────────────────────────────────────
  @Put('me/mfa-enforced')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN)
  async setMfaEnforced(@Request() req: any, @Body() body: { enabled?: boolean }) {
    const tenantId = req.user.tenantId as string;
    const enabled = !!body?.enabled;

    const current = (await this.prisma.client.tenant.findUnique({
      where: { id: tenantId },
      select: { mfaEnforced: true } as any,
    })) as any;
    if (!current) {
      throw new HttpException(
        { code: 'TENANT_NOT_FOUND', message: 'Tenant not found' },
        HttpStatus.NOT_FOUND,
      );
    }

    // Update + immutable audit row in ONE transaction — same shape as
    // EMERGENCY_ENABLED_CHANGED above. A security-policy change that could be
    // written without its audit row is not auditable.
    const previousEffective = effectiveMfaEnforced(current.mfaEnforced);
    const updated = await this.prisma.client.$transaction(async (tx) => {
      const t = (await tx.tenant.update({
        where: { id: tenantId },
        data: { mfaEnforced: enabled } as any,
        select: { mfaEnforced: true } as any,
      })) as any;
      await tx.auditLog.create({
        data: {
          tenantId,
          // Match the rest of this controller — req.user.userId is the
          // canonical id field on the JWT payload.
          userId: req.user.userId,
          action: 'TENANT_MFA_POLICY_CHANGED',
          targetType: 'Tenant',
          targetId: tenantId,
          details: JSON.stringify({
            scopeType: 'organization',
            scopeId: tenantId,
            changedFields: ['mfaEnforced'],
            previous: { mfaEnforced: current.mfaEnforced ?? null, effective: previousEffective },
            next: { mfaEnforced: enabled, effective: enabled },
            byRole: req.user.role,
          }),
        },
      });
      return t;
    });

    // Re-read authoritative state and return it — the editor shows success
    // only after the server confirms (§13.2, no optimistic success).
    return {
      ok: true,
      mfaEnforced: updated.mfaEnforced ?? null,
      mfaEnforcedEffective: effectiveMfaEnforced(updated.mfaEnforced),
    };
  }

  // ──────────────────────────────────────────────────────────────────
  // Standard LED poster size (2026-09-01).
  //
  // A NovaStar TB poster CANNOT report its own LED module size — the
  // controller only knows its output raster, not how many millimetres of
  // pitch are bolted in front of it. So the operator states it once, per
  // tenant, and every poster in that org inherits it until a screen sets
  // its own canvas. The stock 1.86 mm poster is 320×1080; a 1.56 mm one is
  // ~360×1200; both are in the fleet, hence the setting.
  //
  // NULL/NULL is a real value, not "unset-and-broken": it means "use the
  // built-in default", so an org that never opens this card behaves exactly
  // as it did before this shipped.
  //
  // Scope: the caller's OWN tenant only (`me` is accepted as an alias for
  // it). Any other id — including a sibling school, and including one a
  // SUPER_ADMIN could otherwise reach — is a 404, matching the panic-settings
  // rule that a tenant setting is written from INSIDE that tenant.
  // ──────────────────────────────────────────────────────────────────
  static readonly POSTER_STANDARD_MIN = 32;
  static readonly POSTER_STANDARD_MAX = 8192;

  @Put(':id/poster-standard')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async setPosterStandard(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: { w?: number | null; h?: number | null },
  ) {
    const tenantId = req.user.tenantId as string;
    if (id !== 'me' && id !== tenantId) {
      throw new HttpException(
        { code: 'TENANT_NOT_FOUND', message: 'Tenant not found' },
        HttpStatus.NOT_FOUND,
      );
    }

    const rawW = body?.w ?? null;
    const rawH = body?.h ?? null;
    let w: number | null = null;
    let h: number | null = null;
    // Both null = clear to the built-in default. Anything else must be a
    // COMPLETE pair — a half-set standard (width only) would silently pair a
    // custom width with a default height on every poster in the org.
    if (rawW !== null || rawH !== null) {
      const min = TenantsController.POSTER_STANDARD_MIN;
      const max = TenantsController.POSTER_STANDARD_MAX;
      const ok = (v: unknown): v is number =>
        typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
      if (!ok(rawW) || !ok(rawH)) {
        throw new HttpException(
          {
            code: 'TENANT_POSTER_STANDARD_INVALID',
            message: `w and h must both be integers between ${min} and ${max}, or both null to reset to the default.`,
          },
          HttpStatus.BAD_REQUEST,
        );
      }
      w = rawW;
      h = rawH;
    }

    const before = (await this.prisma.client.tenant.findUnique({
      where: { id: tenantId },
      select: { posterStandardW: true, posterStandardH: true } as any,
    })) as any;
    if (!before) {
      throw new HttpException(
        { code: 'TENANT_NOT_FOUND', message: 'Tenant not found' },
        HttpStatus.NOT_FOUND,
      );
    }

    // Write + immutable audit row in one transaction, through prisma.client
    // (never raw SQL) so the per-screen manifest hot cache busts on the write.
    const updated = (await this.prisma.client.$transaction(async (tx) => {
      const t = (await tx.tenant.update({
        where: { id: tenantId },
        data: { posterStandardW: w, posterStandardH: h } as any,
        select: { posterStandardW: true, posterStandardH: true } as any,
      })) as any;
      await tx.auditLog.create({
        data: {
          tenantId,
          userId: req.user.userId,
          action: 'TENANT_POSTER_STANDARD_CHANGED',
          targetType: 'Tenant',
          targetId: tenantId,
          details: JSON.stringify({
            from: { w: before.posterStandardW ?? null, h: before.posterStandardH ?? null },
            to: { w, h },
          }),
        },
      });
      return t;
    })) as any;

    return {
      success: true,
      posterStandardW: updated.posterStandardW ?? null,
      posterStandardH: updated.posterStandardH ?? null,
    };
  }

  // ──────────────────────────────────────────────────────────────────
  // Org-wide "Require approval before any content goes live" gate
  // (Appspace-parity enterprise control, 2026-06-26).
  //
  // OFF (default): a CONTRIBUTOR can stage + send content for review via
  // the explicit "Send for review" flow, but nothing forces it — single-
  // operator tenants keep today's behavior.
  //
  // ON: every CONTRIBUTOR publish/schedule is routed through the existing
  // submit-for-review queue instead of going live directly (enforced in
  // schedules.controller.ts). Admins bypass — they ARE the approvers.
  //
  // The flag itself is settable ONLY by DISTRICT_ADMIN / SUPER_ADMIN
  // (SCHOOL_ADMIN can read but not flip — it's an org-wide policy). Every
  // change writes an immutable AuditLog row.
  // ──────────────────────────────────────────────────────────────────
  @Get('me/content-approval')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async getContentApprovalConfig(@Request() req: any) {
    const t = await this.prisma.client.tenant.findUnique({
      where: { id: req.user.tenantId },
      select: { requireContentApproval: true } as any,
    }) as any;
    if (!t) throw new HttpException({ code: 'TENANT_CONTENT_APPROVAL_NOT_FOUND', message: 'Not found' }, HttpStatus.NOT_FOUND);
    return { enabled: !!t.requireContentApproval };
  }

  @Put('me/content-approval')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN)
  async setContentApprovalEnabled(@Request() req: any, @Body() body: { enabled?: boolean }) {
    const enabled = !!body?.enabled;
    const updated = await this.prisma.client.$transaction(async (tx) => {
      const t = await tx.tenant.update({
        where: { id: req.user.tenantId },
        data: { requireContentApproval: enabled } as any,
        select: { requireContentApproval: true } as any,
      }) as any;
      await tx.auditLog.create({
        data: {
          tenantId: req.user.tenantId,
          // Match the rest of this controller — req.user.userId is the
          // canonical id field on the JWT payload.
          userId: req.user.userId,
          action: 'tenant.content_approval.toggled',
          targetType: 'Tenant',
          targetId: req.user.tenantId,
          details: JSON.stringify({ enabled }),
        },
      });
      return t;
    });
    return { ok: true, enabled: !!updated.requireContentApproval };
  }

  @Put('panic-settings')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async updatePanicSettings(
    @Request() req: any,
    @Body() body: {
      panicLockdownPlaylistId?: string;
      panicWeatherPlaylistId?: string;
      panicEvacuatePlaylistId?: string;
    }
  ) {
    const tenantId = req.user.tenantId;

    // SECURITY (lane-2 P0): verify every referenced playlist belongs to the
    // caller's tenant. Without this a SCHOOL_ADMIN could paste another tenant's
    // playlist UUID, and on the next panic trigger the foreign content would
    // render on every screen in this tenant. Life-safety regression.
    const candidates = [
      body.panicLockdownPlaylistId,
      body.panicWeatherPlaylistId,
      body.panicEvacuatePlaylistId,
    ].filter((x): x is string => typeof x === 'string' && x.length > 0);
    if (candidates.length > 0) {
      const owned = await this.prisma.client.playlist.findMany({
        where: { id: { in: candidates }, tenantId },
        select: { id: true },
      });
      const ownedSet = new Set(owned.map((p) => p.id));
      const foreign = candidates.filter((id) => !ownedSet.has(id));
      if (foreign.length > 0) {
        throw new HttpException({ code: 'TENANT_PANIC_PLAYLIST_NOT_FOUND', message: `Playlist(s) not found in this tenant: ${foreign.join(', ')}` }, HttpStatus.NOT_FOUND);
      }
    }

    // Update + immutable audit row in one transaction (matches the pattern
    // used by every other emergency-adjacent mutation in this codebase).
    const updated = await this.prisma.client.$transaction(async (tx) => {
      const t = await tx.tenant.update({
        where: { id: tenantId },
        data: {
          panicLockdownPlaylistId: body.panicLockdownPlaylistId || null,
          panicWeatherPlaylistId: body.panicWeatherPlaylistId || null,
          panicEvacuatePlaylistId: body.panicEvacuatePlaylistId || null,
        },
      });
      await tx.auditLog.create({
        data: {
          tenantId,
          userId: req.user.userId,
          action: 'PANIC_SETTINGS_UPDATED',
          targetType: 'Tenant',
          targetId: tenantId,
          details: JSON.stringify({
            panicLockdownPlaylistId: body.panicLockdownPlaylistId || null,
            panicWeatherPlaylistId: body.panicWeatherPlaylistId || null,
            panicEvacuatePlaylistId: body.panicEvacuatePlaylistId || null,
          }),
        },
      });
      return t;
    });

    return {
      success: true,
      panicLockdownPlaylistId: updated.panicLockdownPlaylistId,
      panicWeatherPlaylistId: updated.panicWeatherPlaylistId,
      panicEvacuatePlaylistId: updated.panicEvacuatePlaylistId,
    };
  }

  // ─── USB sneakernet ingestion (Sprint 7B) ───
  // Read current USB ingest config for the calling tenant. Never returns
  // the raw HMAC key over the wire — admins must explicitly rotate to see
  // a new one (rotation is the only time the key is exposed).
  // ──────────────────────────────────────────────────────────────────
  // Sprint 8b — Location-based emergency mode toggle.
  //
  // OFF (default): every screen plays the same panic content from
  // `Tenant.panic*PlaylistId`. This is the simple, opinionated path
  // every new pilot lands on.
  //
  // ON: floor-plan editor + per-screen emergency content overrides
  // become live. The manifest endpoint reads `Screen.emergency*PlaylistId`
  // and `Screen.emergency*AssetUrl` to override the tenant default per
  // screen. Toggling back OFF is non-destructive — the per-screen rows
  // are kept in case the admin re-enables, but the manifest behaves
  // as if they were null.
  //
  // Admin-only by RBAC. Every flip writes a LOCATION_BASED_EMERGENCY_TOGGLED
  // audit row in the SAME transaction as the tenant update (PUT handler
  // below) — an earlier version of this comment said logging was "light";
  // it has not been since the 2026-09-05 re-audit.
  // ──────────────────────────────────────────────────────────────────
  @Get('me/location-based-emergency')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async getLocationBasedEmergencyConfig(@Request() req: any) {
    const t = await this.prisma.client.tenant.findUnique({
      where: { id: req.user.tenantId },
      select: { locationBasedEmergencyEnabled: true } as any,
    }) as any;
    if (!t) throw new HttpException({ code: 'TENANT_LOCATION_EMERGENCY_CONFIG_NOT_FOUND', message: 'Not found' }, HttpStatus.NOT_FOUND);
    return { enabled: !!t.locationBasedEmergencyEnabled };
  }

  @Put('me/location-based-emergency')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async setLocationBasedEmergencyEnabled(@Request() req: any, @Body() body: { enabled: boolean }) {
    // AUDIT (2026-09-08): this changes WHICH SCREENS a lockdown reaches. After
    // an incident, "was location scoping on at the time" is a question the
    // forensic record has to answer on its own — the flag's current value
    // cannot answer it retroactively.
    await this.prisma.client.$transaction(async (tx) => {
      await tx.tenant.update({
        where: { id: req.user.tenantId },
        data: { locationBasedEmergencyEnabled: !!body.enabled } as any,
      });
      await tx.auditLog.create({
        data: {
          tenantId: req.user.tenantId,
          userId: req.user.userId,
          action: 'LOCATION_BASED_EMERGENCY_TOGGLED',
          targetType: 'Tenant',
          targetId: req.user.tenantId,
          details: JSON.stringify({ enabled: !!body.enabled }),
        },
      });
    });
    return { ok: true, enabled: !!body.enabled };
  }

  // ──────────────────────────────────────────────────────────────────
  // Auto-update player toggle (2026-04-27).
  //
  // OFF (default): paired Android players are pinned at their current
  // APK version. /player/update-check returns uptoDate=true unless the
  // admin clicked "Push update" on a specific screen. Operator's exact
  // rationale: "i would hate to break a perfectly good working screen
  // with an update."
  //
  // ON: kiosks pull APK updates on their own 6h cadence. Same as the
  // pre-2026-04-27 behavior.
  //
  // Tenant-level. Admin-only. The flag is read at update-check time by
  // resolving the calling screen's tenant.
  // ──────────────────────────────────────────────────────────────────
  @Get('me/auto-update-player')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async getAutoUpdatePlayerConfig(@Request() req: any) {
    const t = await this.prisma.client.tenant.findUnique({
      where: { id: req.user.tenantId },
      select: { autoUpdatePlayerEnabled: true } as any,
    }) as any;
    if (!t) throw new HttpException({ code: 'TENANT_AUTO_UPDATE_CONFIG_NOT_FOUND', message: 'Not found' }, HttpStatus.NOT_FOUND);
    return { enabled: !!t.autoUpdatePlayerEnabled };
  }

  @Put('me/auto-update-player')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async setAutoUpdatePlayerEnabled(@Request() req: any, @Body() body: { enabled: boolean }) {
    await this.prisma.client.tenant.update({
      where: { id: req.user.tenantId },
      data: { autoUpdatePlayerEnabled: !!body.enabled } as any,
    });
    // 2026-10-11 — audited: this switch now decides which screens update
    // themselves unattended (opt-in, silent-only, off-hours).
    await this.prisma.client.auditLog.create({
      data: {
        action: 'AUTO_UPDATE_PLAYER_SET',
        targetType: 'tenant',
        targetId: req.user.tenantId,
        tenantId: req.user.tenantId,
        userId: req.user.id,
        details: JSON.stringify({ enabled: !!body.enabled }),
      },
    }).catch(() => { /* audit best-effort, same as the other tenant policy writes */ });
    return { ok: true, enabled: !!body.enabled };
  }

  // 2026-10-11 — per-screen view of AUTOMATIC updates: which screens would
  // take one silently in the off-hours window, which need someone on site to
  // tap Install, which have not reported. Read-only; same decisions as the
  // update-check gate (player-ota/auto-update-policy.ts).
  @Get('me/auto-update-readiness')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN, AppRole.CONTRIBUTOR)
  async getAutoUpdateReadiness(@Request() req: any) {
    return buildAutoUpdateReport(this.prisma, req.user.tenantId);
  }

  // Sprint 11 Phase A — OTA maintenance window.
  // Tenant configures the daily window when APK installs are allowed
  // to APPLY. Outside the window the kiosk still downloads in the
  // background but defers the install until the window opens.
  @Get('me/ota-window')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async getOtaWindow(@Request() req: any) {
    const t = await this.prisma.client.tenant.findUnique({
      where: { id: req.user.tenantId },
      select: {
        otaWindowStart: true,
        otaWindowEnd: true,
        otaWindowTimezone: true,
      } as any,
    }) as any;
    if (!t) throw new HttpException({ code: 'TENANT_OTA_WINDOW_NOT_FOUND', message: 'Not found' }, HttpStatus.NOT_FOUND);
    return {
      start: t.otaWindowStart ?? null,
      end: t.otaWindowEnd ?? null,
      timezone: t.otaWindowTimezone ?? null,
    };
  }

  @Put('me/ota-window')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async setOtaWindow(
    @Request() req: any,
    @Body() body: { start?: string | null; end?: string | null; timezone?: string | null },
  ) {
    // Allow clearing the window by sending {start:null,end:null,timezone:null}
    // (or omitting fields). Allow setting all three.
    const start = body.start === undefined ? undefined : (body.start || null);
    const end = body.end === undefined ? undefined : (body.end || null);
    const timezone = body.timezone === undefined ? undefined : (body.timezone || null);

    // Validate HH:MM format when set
    const hhmm = /^([01]\d|2[0-3]):[0-5]\d$/;
    if (start && !hhmm.test(start)) {
      throw new HttpException({ code: 'TENANT_OTA_WINDOW_START_INVALID', message: `Invalid start "${start}" — expected HH:MM` }, HttpStatus.BAD_REQUEST);
    }
    if (end && !hhmm.test(end)) {
      throw new HttpException({ code: 'TENANT_OTA_WINDOW_END_INVALID', message: `Invalid end "${end}" — expected HH:MM` }, HttpStatus.BAD_REQUEST);
    }
    // Validate timezone via Intl
    if (timezone) {
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: timezone });
      } catch {
        throw new HttpException({ code: 'TENANT_OTA_WINDOW_TIMEZONE_INVALID', message: `Invalid timezone "${timezone}"` }, HttpStatus.BAD_REQUEST);
      }
    }

    const data: any = {};
    if (start !== undefined) data.otaWindowStart = start;
    if (end !== undefined) data.otaWindowEnd = end;
    if (timezone !== undefined) data.otaWindowTimezone = timezone;

    const updated = await this.prisma.client.tenant.update({
      where: { id: req.user.tenantId },
      data,
      select: {
        otaWindowStart: true,
        otaWindowEnd: true,
        otaWindowTimezone: true,
      } as any,
    }) as any;

    await this.prisma.client.auditLog.create({
      data: {
        action: 'OTA_WINDOW_UPDATED',
        targetType: 'tenant',
        targetId: req.user.tenantId,
        tenantId: req.user.tenantId,
        userId: req.user.id,
        details: JSON.stringify({
          start: updated.otaWindowStart,
          end: updated.otaWindowEnd,
          timezone: updated.otaWindowTimezone,
        }),
      },
    }).catch(() => { /* audit best-effort */ });

    return {
      start: updated.otaWindowStart ?? null,
      end: updated.otaWindowEnd ?? null,
      timezone: updated.otaWindowTimezone ?? null,
    };
  }

  // ─── Sprint 11 Phase B — staged canary rollout ──────────────
  // Get / set the tenant's canary fleet percentage.
  //
  // canaryFleetPercent < 100 means only the hash-deterministic cohort
  // of screens is eligible for the latest APK. Combined with the
  // canarySoakHours timer + canaryAutoPromote flag, a cron will
  // auto-bump back to 100 once the soak elapses without install
  // errors — at which point the full fleet picks up the update.
  //
  // Setting percent to a lower value (e.g. dropping 100 → 10) stamps
  // canarySetAt so the soak timer starts. Setting percent back to
  // 100 manually clears canarySetAt.
  @Get('me/canary-rollout')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async getCanaryRollout(@Request() req: any) {
    const t = await this.prisma.client.tenant.findUnique({
      where: { id: req.user.tenantId },
      select: {
        canaryFleetPercent: true,
        canarySetAt: true,
        canaryAutoPromote: true,
        canarySoakHours: true,
      } as any,
    }) as any;
    if (!t) throw new HttpException({ code: 'TENANT_CANARY_ROLLOUT_NOT_FOUND', message: 'Not found' }, HttpStatus.NOT_FOUND);
    return {
      percent: t.canaryFleetPercent ?? 100,
      setAt: t.canarySetAt ?? null,
      autoPromote: t.canaryAutoPromote ?? true,
      soakHours: t.canarySoakHours ?? 24,
    };
  }

  @Put('me/canary-rollout')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async setCanaryRollout(
    @Request() req: any,
    @Body() body: {
      percent?: number;
      autoPromote?: boolean;
      soakHours?: number;
    },
  ) {
    const data: any = {};

    if (body.percent !== undefined) {
      const pct = Math.floor(Number(body.percent));
      if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
        throw new HttpException({ code: 'TENANT_CANARY_PERCENT_INVALID', message: `Invalid percent "${body.percent}" — expected 0..100` }, HttpStatus.BAD_REQUEST);
      }
      data.canaryFleetPercent = pct;
      // Stamp the soak-window start whenever percent moves BELOW 100.
      // 100 (full rollout) clears the timer.
      data.canarySetAt = pct < 100 ? new Date() : null;
    }
    if (body.autoPromote !== undefined) {
      data.canaryAutoPromote = !!body.autoPromote;
    }
    if (body.soakHours !== undefined) {
      const hours = Math.floor(Number(body.soakHours));
      if (!Number.isFinite(hours) || hours < 1 || hours > 720) {
        throw new HttpException({ code: 'TENANT_CANARY_SOAK_HOURS_INVALID', message: `Invalid soakHours "${body.soakHours}" — expected 1..720` }, HttpStatus.BAD_REQUEST);
      }
      data.canarySoakHours = hours;
    }

    if (Object.keys(data).length === 0) {
      throw new HttpException({ code: 'TENANT_CANARY_NOTHING_TO_UPDATE', message: 'No fields to update' }, HttpStatus.BAD_REQUEST);
    }

    const updated = await this.prisma.client.tenant.update({
      where: { id: req.user.tenantId },
      data,
      select: {
        canaryFleetPercent: true,
        canarySetAt: true,
        canaryAutoPromote: true,
        canarySoakHours: true,
      } as any,
    }) as any;

    await this.prisma.client.auditLog.create({
      data: {
        action: 'CANARY_ROLLOUT_UPDATED',
        targetType: 'tenant',
        targetId: req.user.tenantId,
        tenantId: req.user.tenantId,
        userId: req.user.id,
        details: JSON.stringify({
          percent: updated.canaryFleetPercent,
          autoPromote: updated.canaryAutoPromote,
          soakHours: updated.canarySoakHours,
          changedBy: req.user.email || req.user.id,
        }),
      },
    }).catch(() => { /* audit best-effort */ });

    return {
      percent: updated.canaryFleetPercent ?? 100,
      setAt: updated.canarySetAt ?? null,
      autoPromote: updated.canaryAutoPromote ?? true,
      soakHours: updated.canarySoakHours ?? 24,
    };
  }

  @Get('me/usb-ingest')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async getUsbIngestConfig(@Request() req: any) {
    const t = await this.prisma.client.tenant.findUnique({
      where: { id: req.user.tenantId },
      select: { usbIngestEnabled: true, usbIngestKeyRotatedAt: true, usbIngestKey: true },
    });
    if (!t) throw new HttpException({ code: 'TENANT_USB_INGEST_CONFIG_NOT_FOUND', message: 'Not found' }, HttpStatus.NOT_FOUND);
    return {
      enabled: t.usbIngestEnabled,
      hasKey: !!t.usbIngestKey,
      keyRotatedAt: t.usbIngestKeyRotatedAt,
    };
  }

  @Put('me/usb-ingest')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async setUsbIngestEnabled(@Request() req: any, @Body() body: { enabled: boolean }) {
    // AUDIT (2026-09-08): this switch decides whether content signed OUTSIDE
    // this system may be ingested from physical media. Turning it on widens
    // the trust boundary, so "who turned it on, and when" has to survive.
    // Written in the SAME transaction as the flag — a flip with no row is
    // exactly the state the audit trail exists to make impossible.
    await this.prisma.client.$transaction(async (tx) => {
      await tx.tenant.update({
        where: { id: req.user.tenantId },
        data: { usbIngestEnabled: !!body.enabled },
      });
      await tx.auditLog.create({
        data: {
          tenantId: req.user.tenantId,
          userId: req.user.userId,
          action: 'USB_INGEST_TOGGLED',
          targetType: 'Tenant',
          targetId: req.user.tenantId,
          details: JSON.stringify({ enabled: !!body.enabled }),
        },
      });
    });
    return { ok: true, enabled: !!body.enabled };
  }

  // Rotate the HMAC key. Returns the new raw key in the response — this is
  // the ONLY time the admin will see it. Display once, then store nowhere
  // (admin downloads a .key file alongside the bundler CLI).
  @Post('me/usb-ingest/rotate-key')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async rotateUsbIngestKey(@Request() req: any) {
    const newKey = randomBytes(32).toString('hex');
    // AUDIT (2026-09-08): rotating this key invalidates every bundle signed
    // with the old one, so a rotation an operator did not expect looks exactly
    // like content mysteriously failing to ingest. The row records WHO rotated
    // and WHEN. The key itself is NEVER written to the audit row — only the
    // fact of the rotation.
    await this.prisma.client.$transaction(async (tx) => {
      await tx.tenant.update({
        where: { id: req.user.tenantId },
        data: {
          usbIngestKey: newKey,
          usbIngestKeyRotatedAt: new Date(),
        },
      });
      await tx.auditLog.create({
        data: {
          tenantId: req.user.tenantId,
          userId: req.user.userId,
          action: 'USB_INGEST_KEY_ROTATED',
          targetType: 'Tenant',
          targetId: req.user.tenantId,
          details: JSON.stringify({ rotated: true }),
        },
      });
    });
    return {
      key: newKey,
      rotatedAt: new Date().toISOString(),
      warning: 'This key is shown ONCE. Save it now — the dashboard will never show it again. Use it with the usb-bundler CLI to sign content bundles.',
    };
  }

  // List recent USB ingest events for audit / dashboard display.
  @Get('me/usb-ingest/events')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async listUsbIngestEvents(@Request() req: any) {
    const events = await this.prisma.client.usbIngestEvent.findMany({
      where: { tenantId: req.user.tenantId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    // BigInt → string for JSON serialization
    return events.map(e => ({ ...e, totalBytes: e.totalBytes.toString() }));
  }

  // Public — the player POSTs here from the Android shell after every USB
  // ingest attempt. Hardened in audit fix #3:
  //   1. tenantId is derived from the trusted Screen.tenantId via the
  //      screenId in the URL — NOT from the body. Previously the body
  //      tenantId was trusted, allowing audit-log injection across tenants.
  //   2. operatorPin is SHA-256 hashed before storage; raw PINs were
  //      visible in plaintext in the audit log otherwise.
  //   3. Optional HMAC signature on the body — when present we verify it
  //      against the tenant's USB ingest key. The Android client should
  //      include `signature` (HMAC-SHA256 of canonical JSON body sans the
  //      signature field) once it knows the key; until then, the screenId
  //      derivation alone closes the IDOR.
  //   4. Rate-limited to 6 events / minute per IP — sticks plug in
  //      one-at-a-time, so anything faster is suspicious.
  @Post('me/usb-ingest/screens/:screenId/event')
  @Throttle({ default: { ttl: 60_000, limit: 6 } })
  async recordUsbIngestEvent(
    @Request() req: any,
    @Body() body: {
      deviceSerial?: string;
      bundleVersion?: string;
      assetCount?: number;
      totalBytes?: string;
      emergencyAssets?: boolean;
      outcome: string;
      reason?: string;
      operatorPin?: string;
      signature?: string; // hex HMAC-SHA256 (optional, forward-compat)
    },
  ) {
    const screenId = req.params?.screenId;
    if (!screenId || !body.outcome) {
      throw new HttpException({ code: 'TENANT_USB_INGEST_FIELDS_REQUIRED', message: 'screenId and outcome required' }, HttpStatus.BAD_REQUEST);
    }
    // 2026-10-26 — the APK now reports every state a stick reaches (DETECTED,
    // NEEDS_ACCESS, NO_PACKAGE, WAITING_KEY, REJECTED, IMPORTED; older APKs
    // ACCEPTED / REJECTED_*). The column stays free text — the vocabulary
    // grows without a migration — but a device's words land in a forensic
    // table, so an outcome must be an UPPER_SNAKE code and every text field is
    // capped (the APK caps its reason at 300 too).
    if (typeof body.outcome !== 'string' || !USB_INGEST_OUTCOME.test(body.outcome)) {
      throw new HttpException({ code: 'TENANT_USB_INGEST_OUTCOME_INVALID', message: 'outcome must be an UPPER_SNAKE code' }, HttpStatus.BAD_REQUEST);
    }

    // ── DT-07 (2026-08-03) — the screen must be the CALLER, not a path param.
    // This route has no @RequireRoles, so RbacGuard short-circuits and a
    // roleless device principal from ANY tenant reached it. `screenId` came
    // from the URL and was never tied to the caller, so a device token for
    // screen S in tenant T could write a `UsbIngestEvent` attributed to
    // screen X in tenant U — with attacker-chosen deviceSerial,
    // bundleVersion, assetCount, outcome and reason. That table is the
    // record an incident reviewer consults to answer "what content was
    // sideloaded onto this screen, and by whom".
    //
    // The old comment claimed "the screenId derivation alone closes the
    // IDOR". It closed the TENANT IDOR (the tenant is derived from the
    // screen row, not supplied) but not the SCREEN-TARGETING one. Bind it
    // to the token, exactly as every other device telemetry route does.
    //
    // A PERSON adds to this history only with one of the admin roles that read
    // it, in their own location (the tenant check below). The role is checked
    // here and not with @RequireRoles: a screen has no role, and its reports are
    // what this route is for.
    const principal = req.user || {};
    if (principal.kind === 'device') {
      if (principal.sub !== screenId) {
        throw new HttpException(
          { code: 'TENANT_USB_INGEST_SCREEN_MISMATCH', message: 'Device may only report USB ingest for its own screen' },
          HttpStatus.FORBIDDEN,
        );
      }
    } else if (!USB_HISTORY_ROLES.includes(principal.role)) {
      // Neither the screen itself nor an administrator → no basis on which to
      // write into anyone's forensic trail.
      throw new HttpException(
        { code: 'TENANT_USB_INGEST_FORBIDDEN', message: 'Only the screen itself or an administrator can add to its USB history' },
        HttpStatus.FORBIDDEN,
      );
    }

    // ten-ok: device-reported telemetry — the screen row IS the tenant resolver; usbIngestEnabled + optional HMAC verified directly below
    const screen = await this.prisma.client.screen.findUnique({
      where: { id: screenId },
      include: {
        tenant: { select: { id: true, usbIngestEnabled: true, usbIngestKey: true } },
      },
    });
    if (!screen?.tenantId || !screen.tenant) {
      throw new HttpException({ code: 'TENANT_USB_INGEST_SCREEN_UNKNOWN', message: 'Unknown or unpaired screen' }, HttpStatus.NOT_FOUND);
    }
    // No USB on/off setting any more (2026-10-22) — every paired screen may
    // report what its stick did.
    // DT-07, operator leg: a roled user may only write into their OWN
    // tenant's ingest trail. SUPER_ADMIN reaches another tenant only under a
    // support grant (2026-10-11).
    await assertSupportReach(principal, screen.tenantId);
    if (principal.kind !== 'device' && principal.role !== AppRole.SUPER_ADMIN) {
      const callerTenantId = principal.tenantId || principal.schoolId || principal.districtId || null;
      if (!callerTenantId || callerTenantId !== screen.tenantId) {
        throw new HttpException(
          { code: 'TENANT_USB_INGEST_SCREEN_UNKNOWN', message: 'Unknown or unpaired screen' },
          HttpStatus.NOT_FOUND,
        );
      }
    }

    // Optional HMAC signature verification (defense-in-depth).
    if (body.signature && screen.tenant.usbIngestKey) {
      try {
        const { signature, ...payload } = body;
        const canonical = JSON.stringify(payload);
        const expected = createHmac('sha256', Buffer.from(screen.tenant.usbIngestKey, 'hex'))
          .update(canonical)
          .digest('hex');
        const a = Buffer.from(expected);
        const b = Buffer.from(signature);
        if (a.length !== b.length || !timingSafeEqual(a, b)) {
          throw new HttpException({ code: 'TENANT_USB_INGEST_SIGNATURE_INVALID', message: 'Invalid event signature' }, HttpStatus.FORBIDDEN);
        }
      } catch (e) {
        if (e instanceof HttpException) throw e;
        throw new HttpException({ code: 'TENANT_USB_INGEST_SIGNATURE_VERIFICATION_FAILED', message: 'Signature verification failed' }, HttpStatus.FORBIDDEN);
      }
    }

    // Hash operator PIN before storage so the raw value never lands in the DB.
    const pinHash = body.operatorPin
      ? createHash('sha256').update(body.operatorPin).digest('hex')
      : null;

    await this.prisma.client.usbIngestEvent.create({
      data: {
        tenantId: screen.tenantId,           // trusted, derived from Screen lookup
        screenId,
        deviceSerial: clipText(body.deviceSerial, 128),
        bundleVersion: clipText(body.bundleVersion, 64),
        assetCount: Number.isInteger(body.assetCount) && (body.assetCount as number) >= 0 ? Math.min(body.assetCount as number, 1_000_000) : 0,
        // A non-numeric string used to throw inside BigInt() and 500 the report.
        totalBytes: BigInt(typeof body.totalBytes === 'string' && /^\d{1,18}$/.test(body.totalBytes) ? body.totalBytes : '0'),
        emergencyAssets: !!body.emergencyAssets,
        outcome: body.outcome,
        reason: clipText(body.reason, 300),
        operatorPin: pinHash,                // SHA-256 hex of the raw PIN
      },
    });
    return { ok: true };
  }
}
