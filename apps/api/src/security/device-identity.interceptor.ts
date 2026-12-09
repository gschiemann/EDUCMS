/**
 * DeviceIdentityInterceptor — re-derive a device principal's identity from
 * the LIVE Screen row, on every request (finding DT-03, 2026-08-03).
 *
 * THE BUG IT FIXES. `JwtAuthGuard` builds a device principal like this:
 *
 *     request['user'] = { id: payload.sub, sub: payload.sub,
 *                         kind: 'device', tenantId: payload.tenantId, … }
 *
 * — `tenantId` straight off a claim inside a multi-month token. Three
 * sibling paths in this codebase explicitly refuse to trust that claim and
 * say why: `emergency.controller` `/messages` ("a screen re-paired to
 * another tenant carries a stale claim until its token rotates; reading the
 * live row prevents a cross-tenant leak"), `realtime.gateway` (rejects the
 * socket when the claim disagrees with the DB), and `sse.controller`. Every
 * other device-reachable route — `/emergency/status`, `/notifications`,
 * `/tenants`, `/license/me`, `/branding/me` — trusted the claim, so a screen
 * that had been unpaired, re-homed to another district, or pulled out of a
 * school and dumpstered went on reading its FORMER tenant's live emergency
 * traffic for the life of the token. For a K-12 life-safety product that is
 * the highest-consequence read in the system.
 *
 * Fixing it in each handler is whack-a-mole: the next roleless route added
 * inherits the same trap. This interceptor fixes the principal itself, once,
 * for every route the guard protects:
 *
 *   • `tenantId` / `screenGroupId` come from the live `Screen` row.
 *   • a device whose screen has NO tenant (unpaired) is refused with 401,
 *     except on the few routes marked `@AllowUnpairedDevice()` (SDW-01,
 *     2026-11-23). There the principal carries `tenantId: undefined` and the
 *     handler reads the screen's own row. Everywhere else a handler can rely
 *     on a device principal's `tenantId` being a real tenant.
 *   • a device whose screen row is gone, is `REVOKED`, or whose credential
 *     epoch no longer matches is rejected with 401 — which is what makes
 *     the DT-01 revocation store actually bite on the guard-protected
 *     routes (`/screens/:id/manifest` above all).
 *
 * SCOPE / SAFETY:
 *   • It is a strict no-op for every non-device principal. User sessions,
 *     API keys and anonymous routes are untouched.
 *   • It only ever NARROWS a device's reach; it can never widen it.
 *   • Grandfathering: a token minted before the `ep` claim existed reads as
 *     epoch 0, which is `Screen.credentialEpoch`'s default, so the deployed
 *     fleet authenticates unchanged. See `screens/device-auth.ts`.
 *   • Cost: one indexed `Screen` lookup, served from the shared
 *     credential-snapshot cache (device-auth.ts) — request-scoped first, then
 *     in-process, then the cross-replica Redis tier — so the manifest poll and
 *     the 16 Hz `/game-state` post do not each become a database round trip on
 *     a `connection_limit=10` pool. Revocation does not depend on that cache:
 *     every writer invalidates it, so a retired credential is refused on its
 *     very next request. See DEVICE_IDENTITY_CREDENTIAL_MAX_AGE_MS.
 */

import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Observable } from 'rxjs';
import { from, switchMap } from 'rxjs';
import { PrismaService } from '../prisma/prisma.service';
import { hasTenantId } from '../auth/require-tenant';
import { ALLOW_UNPAIRED_DEVICE_KEY } from './allow-unpaired-device.decorator';
import {
  loadDeviceCredentialState,
  isEpochAcceptable,
  isEpochAcceptableFresh,
  epochFromClaim,
  decodeDeviceTokenUnsafe,
  isUnprovenDeviceClaim,
  isPrePairDeviceClaim,
  DEVICE_IDENTITY_CREDENTIAL_MAX_AGE_MS,
} from '../screens/device-auth';
import { stampRepairRequired } from './repair-required-stamp';

/**
 * SEC-001 (2026-09-04) — HTTP methods a BOOTSTRAP credential may never use on
 * the guard-protected surface.
 *
 * The guard surface is the second device-auth path (the first is
 * `verifyDeviceForScreen`, which refuses a bootstrap credential outright). It
 * carries the reads a screen needs to keep working — `/screens/:id/manifest`
 * above all, which is the documented HTTP-polling backstop that delivers a
 * lockdown to a screen whose credential has gone unproven, plus
 * `/emergency/status`, `/emergency/messages` and the template/asset playback
 * reads. Refusing those would turn a security fix into a dark screen, which on
 * this product is the failure mode the product exists to prevent. So the line
 * is drawn at capability, not at a route list:
 *
 *   an unproven credential may READ what its own screen already displays,
 *   and may never WRITE anything.
 *
 * Method-shaped on purpose. A route list has to be maintained and can be
 * forgotten; this cannot — a device-reachable mutation added tomorrow is
 * refused without anyone remembering this file exists. The residual read
 * exposure is named and tracked in the SEC-001 report; closing it needs an
 * operator-approved recovery flow, not a wider denylist.
 */
const UNPROVEN_FORBIDDEN_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** Reads route metadata only; it has no dependencies, so no injection. */
const reflector = new Reflector();

/**
 * SDW-01 — does the route being served accept a screen that has no tenant?
 * Handler metadata only (see allow-unpaired-device.decorator.ts). A context
 * that names no handler answers `false`: the refusal is the default.
 */
export function routeAllowsUnpairedDevice(context: ExecutionContext): boolean {
  const handler =
    typeof context.getHandler === 'function' ? context.getHandler() : undefined;
  if (!handler) return false;
  return reflector.get<boolean>(ALLOW_UNPAIRED_DEVICE_KEY, handler) === true;
}

@Injectable()
export class DeviceIdentityInterceptor implements NestInterceptor {
  constructor(private readonly prisma: PrismaService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const req = context.switchToHttp().getRequest();
    const user = req?.user;
    if (!user || user.kind !== 'device' || typeof user.sub !== 'string') {
      return next.handle();
    }
    return from(this.resolve(req, user, context)).pipe(
      switchMap(() => next.handle()),
    );
  }

  private async resolve(
    req: any,
    user: any,
    context: ExecutionContext,
  ): Promise<void> {
    // Request-scoped (`req`) so the handler behind this interceptor reuses
    // the snapshot instead of re-reading the same row, and the cross-replica
    // window (see DEVICE_IDENTITY_CREDENTIAL_MAX_AGE_MS) so a fleet polling
    // several endpoints a minute does not turn each one into a round trip.
    const state = await loadDeviceCredentialState(
      { prisma: this.prisma },
      user.sub,
      DEVICE_IDENTITY_CREDENTIAL_MAX_AGE_MS,
      req,
    );

    // Row gone → the credential has nothing left to authenticate against.
    // (Deleting a screen is therefore a complete, immediate revocation.)
    if (!state) throw new UnauthorizedException('Device credential invalid');
    if (state.status === 'REVOKED') throw new UnauthorizedException('Device credential revoked');

    // The guard does not surface the raw token's claims beyond the handful
    // it copies, so read the epoch off the bearer token directly. Signature
    // validity is already established by the guard; we only need the claim.
    const auth = typeof req.headers?.authorization === 'string' ? req.headers.authorization : '';
    const decoded = decodeDeviceTokenUnsafe(auth);
    const presentedEpoch = epochFromClaim(decoded);
    if (!(await isEpochAcceptableFresh({ prisma: this.prisma }, user.sub, presentedEpoch, state))) {
      throw new UnauthorizedException('Device credential revoked');
    }

    // ── SEC-001 — the bootstrap credential may not write ───────────────────
    // Stamped on the principal either way, so a handler that wants to narrow
    // its own response (or an audit row that wants to record which grade of
    // credential acted) can read one boolean instead of re-decoding the token.
    const unproven = isUnprovenDeviceClaim(decoded);
    user.unproven = unproven;
    if (unproven && UNPROVEN_FORBIDDEN_METHODS.has(String(req.method || '').toUpperCase())) {
      // 2026-09-04 — the refusal is also the SIGNAL. Refusing the write here
      // is what stops the server ever reaching the register branch that
      // stamps `Screen.authState`, so the fleet UI showed "no picture
      // confirmed" (a render fault) for a screen whose real problem is an
      // unproven credential. One state transition, deduped per screen —
      // never a row write per refused request. See repair-required-stamp.ts.
      await stampRepairRequired(this.prisma, user.sub, {
        trigger: 'guard-unproven-write',
        tenantId: state.tenantId ?? null,
      });
      throw new UnauthorizedException('Device credential unproven');
    }

    // ── 2026-12-02 — the pre-pair credential may not write to a paired screen ─
    // A credential minted while the screen had no tenant (see
    // `isPrePairDeviceClaim`) is refused outright by the shared admission that
    // every `verifyDeviceForScreen` route, the socket and the event stream use.
    // On THIS surface it gets the same split a bootstrap credential gets, and
    // for the same reason: the reads here are the polling backstop that puts
    // an alert on a screen (`/screens/:id/manifest`, `/emergency/status`,
    // `/emergency/messages`), and the holder is the screen an operator has
    // just paired, in the seconds before it exchanges the credential. It may
    // read what that screen is about to show; it may never write. The epoch
    // check above already limits it to the holder the pairing code was issued
    // to (`register` moves the epoch for any other caller), inside the
    // rotation window.
    const prePair = hasTenantId(state.tenantId) && isPrePairDeviceClaim(decoded);
    user.prePair = prePair;
    if (prePair && UNPROVEN_FORBIDDEN_METHODS.has(String(req.method || '').toUpperCase())) {
      throw new UnauthorizedException({
        code: 'DEVICE_CREDENTIAL_PREPAIR',
        message: 'This credential was issued before the screen was paired',
      });
    }

    // ── SDW-01 — a device principal belongs to a tenant ────────────────────
    // An unpaired screen (no tenant on its live row) holds a real, signed
    // credential: registration mints one so the pairing splash can heartbeat,
    // take OTA updates and report its orientation. Those calls go through
    // `verifyDeviceForScreen(…, { allowUnpaired: true })`, not this surface.
    // On the guard surface it may reach only the routes that say so with
    // `@AllowUnpairedDevice()`; everywhere else it is refused here, before
    // the handler runs. 401 with the same
    // meaning `screen_unpaired` has on the explicit device-auth path. A
    // paired screen never reaches this branch.
    if (!hasTenantId(state.tenantId) && !routeAllowsUnpairedDevice(context)) {
      throw new UnauthorizedException({
        code: 'DEVICE_SCREEN_UNPAIRED',
        message: 'This screen is not paired',
      });
    }

    // ── The DT-03 fix itself ──────────────────────────────────────────
    // Live row wins over the claim, always. `undefined` (not null) so the
    // `requireTenantId*` helpers treat an unpaired screen as "no tenant"
    // and refuse, rather than resolving a stale one. Only an
    // `@AllowUnpairedDevice()` route can see `undefined` here (SDW-01).
    user.tenantId = state.tenantId ?? undefined;
    user.screenGroupId = state.screenGroupId ?? undefined;
    user.credentialEpoch = state.credentialEpoch;
    user.ep = presentedEpoch;
    // A device principal must never be able to satisfy a district/school
    // scoped read via an alternate key that a handler happens to check
    // first (several read `schoolId || tenantId || districtId`).
    user.schoolId = state.tenantId ?? undefined;
    user.districtId = undefined;
  }
}
