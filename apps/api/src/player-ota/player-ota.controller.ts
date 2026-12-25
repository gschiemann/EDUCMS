/**
 * Player OTA update endpoints.
 *
 * Two responsibilities:
 *
 * 1) POST /api/v1/player/update-check — the Android kiosk APK polls
 *    this every 6h with its current version + fingerprint + ABI. We
 *    auto-resolve the latest `player-v*` GitHub Release and reply
 *    with a pointer to the APK if the caller is stale. The APK is
 *    served from the GitHub Release asset URL — Railway never hosts
 *    the binary. Gated by per-screen / per-tenant auto-update flags,
 *    a canary cohort, and an optional maintenance window.
 *
 * 2) GET /api/v1/player/apk/latest — dashboard-facing convenience
 *    redirect so the 'Download Player APK' button in settings can
 *    link to a stable path. Issues a 302 to the current release
 *    asset. Zero-auth — the APK itself is public; sideloading it
 *    does nothing without a tenant pairing code, which IS auth'd.
 *
 * 2026-05-15 — the old `PLAYER_APK_LATEST_VERSION_CODE` /
 * `PLAYER_APK_URL` env-var "Path A" was REMOVED. A stale env var
 * silently pinned the whole fleet to an old build (it happened
 * twice). Shipping a new version is now ONLY:
 *   1. `scripts/release-apk.sh player x.y.z` (bumps + commits + tags)
 *   2. `git push origin master player-vx.y.z`
 *   CI builds + attaches the APK to the GitHub Release; every paired
 *   device pulls it within 6h. No Railway env var to touch or to go
 *   stale. The `apk-version-tag-sync` CI check guards the tag.
 *
 * Nova Taurus deployment: covered in docs/TAURUS_DEPLOYMENT_GUIDE.md
 * — the short version is "sideload the arm64-v8a APK via ViPlex
 * Express with auto-launch enabled." Once installed, this OTA flow
 * keeps it current; operators never have to re-sideload.
 */

import { Controller, Post, Get, Body, Req, Res, Logger, UseGuards, Param, NotFoundException, HttpException, HttpStatus } from '@nestjs/common';
import type { Request as ExpressReq, Response } from 'express';
import { Readable } from 'node:stream';
import { Throttle } from '@nestjs/throttler';
import { PrismaService } from '../prisma/prisma.service';
import { autoUpdateEnabledFor, decideAutomaticOffer, isValidTimeZone, resolveAutoUpdateWindow, silentUpdateReadiness, type AutomaticOfferDecision } from './auto-update-policy';
import { decidePushGate, holdSentence, type PushGate, type PushHold } from './push-tracking';
import { noteManagerCheckRefused } from './manager-lane-noise';
import { installViaPlayerAnswer, managerLaneMode } from './manager-update-lane';
import { RedisService } from '../realtime/redis.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RbacGuard } from '../auth/rbac.guard';
import { RequireRoles } from '../auth/roles.decorator';
import { AppRole } from '@cms/database';
import { isInCanaryCohort } from './canary-cohort';
// 2026-08-03 security wave: OTA-01 (authenticate the destructive write),
// OTA-03/04/05 (provenance pin, URL allowlist, rollback floor + kill switch).
// 2026-08-03 (later, launch fixes): the repo went PRIVATE on 08-01, which
// killed every anonymous GitHub fetch in this file — release lists 404'd,
// SHA fetches came back empty (fail-closed), and the advertised
// `browser_download_url` was un-downloadable by kiosks. All GitHub reads now
// authenticate with GH_TOKEN, and the fleet downloads through OUR versioned
// proxy (/apk/v/:vc, /manager-apk/v/:vc) instead of GitHub's CDN — which
// also retires the anonymous-CDN throttle that made a 12 MB APK take 13
// minutes (2026-05-12). blockedBySigningCutover keeps the pre-v1.1.0
// `-debug` fleet from being offered an update Android must refuse.
import { verifyDeviceForScreen } from '../screens/device-auth';
import { recordScreenEvent, versionChangeEvent } from '../screens/events/screen-events.service';
import {
  evaluateReleaseForFleet,
  evaluateManagerReleaseForFleet,
  isAllowedApkUrl,
  blockedBySigningCutover,
  semverGte,
  shaPins,
  managerShaPins,
} from './release-policy';
import {
  RELEASE_LIST_TTL_MS as RELEASE_TTL_MS,
  OTA_USER_AGENT,
  boundedBy,
  githubApiHeaders,
  heldReleases,
  noteNewestPlayer,
  noteUpdateListUnknown,
  readAllReleases,
  readReleaseList,
  releaseListProblem,
  releaseRepo,
  retryDelayMs,
  updateListStatus,
  type Release,
  type UpdateListStatus,
} from './release-list';
// 2026-09-02 efficiency audit P0-5 — APK BYTES MOVE OFF RAILWAY. The
// versioned proxies below now 302 to an immutable Supabase object when one
// exists and matches the digest this server vouches for, and keep piping
// the bytes themselves otherwise (every release published before the bucket
// existed, a bucket outage, a digest disagreement, or the kill switch). See
// apk-storage.ts for what deliberately does NOT change: the sha authority,
// the rollout/cohort/hold gates, and the device-side verification.
import { apkAssetName, legacyApkAssetName, resolveApkDelivery, type ApkDelivery, type ApkKind as StorageApkKind } from './apk-storage';
import { isFieldCandidateTarget, configuredFieldRelease, mintFieldTicket, verifyFieldTicket, verifiedFieldBytes } from './field-candidate';
import { fieldBenchVerdict, isFieldBenchScreen } from './fleet-push-policy';
import { signDownloadTag, verifyDownloadTag, DOWNLOAD_TAG_PARAM } from './download-tag';
import {
  heldForEmergencyAnswer,
  otaEmergencyHoldDisabled,
  otaHoldScreenFrom,
  resolveOtaEmergencyHold,
  OTA_EMERGENCY_HOLD_SCREEN_SELECT,
  type OtaEmergencyHoldScreen,
  type OtaEmergencyHoldScreenRow,
  type OtaEmergencyHoldVerdict,
} from './ota-emergency-hold';
import { reportedVersionName } from './update-check-body';

/** The legacy Manager lane's reading of the OTA emergency hold (FLT-04). */
type ManagerLaneHold = Pick<
  OtaEmergencyHoldVerdict,
  'held' | 'source' | 'unitScreenId'
>;

interface UpdateCheckBody {
  fingerprint?: string;
  versionCode?: number;
  versionName?: string;
  abi?: string;
  device?: string;
  sdk?: number;
}

/**
 * Added to an "up to date" answer that rests on a check this server could not
 * complete, because the release list could not be read. `uptoDate` keeps its
 * meaning for every installed Player: no update is offered, the screen keeps
 * the version it has. They read only `latest`, so the extra field changes
 * nothing for them; it is for the log, the dashboard and later Players.
 */
const COULD_NOT_CHECK = { couldNotCheck: true } as const;

@Controller('api/v1/player')
export class PlayerOtaController {
  private readonly logger = new Logger('PlayerOTA');
  // panel-user-tap audit dedup — screenId → last audit ms. In-memory and
  // per-replica by design: worst case on multi-replica is one duplicate
  // audit row per replica per 10 min, which is bounded noise, not a
  // correctness input (nothing reads this map but the audit write below).
  private static readonly userTapAuditAt = new Map<string, number>();
  // Private field-APK offer audit dedup (review P2, 2026-10-10): ONE row per
  // (screen, candidate digest, operator push). The push is identified by the
  // screen's `forceApkUpdatePendingAt`, so a NEW push of the same build is
  // audited again. This set only spares the DB lookup on repeat polls; the
  // authoritative "already audited?" answer is the audit table itself, so a
  // restart or a second replica never offers without a row.
  private readonly fieldOfferAudited = new Set<string>();
  // Unproven install claims: one audit row per screen per 10 minutes
  // (screenId → ms of the last row). The log line still names every claim.
  private readonly claimAuditAt = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly redisService: RedisService,
  ) {}

  /**
   * Write the PLAYER_FIELD_APK_OFFER audit row unless this exact offer —
   * (screen, digest, push) — is already on record. Throws when the lookup or
   * the write fails, so the caller holds the screen: an offer is never made
   * without its row existing.
   */
  private async auditFieldOfferOnce(
    screenId: string,
    tenantId: string,
    release: { versionName: string; versionCode: number; sha256: string; sourceUrl: string },
    pushAt: Date | null,
    fromVersion: string,
  ): Promise<void> {
    const pushIso = pushAt && Number.isFinite(pushAt.getTime()) ? pushAt.toISOString() : null;
    const key = pushIso ? `${screenId}|${release.sha256}|${pushIso}` : null;
    if (key && this.fieldOfferAudited.has(key)) return;
    if (pushIso) {
      const existing = await this.prisma.client.auditLog.findFirst({
        where: {
          tenantId,
          action: 'PLAYER_FIELD_APK_OFFER',
          targetType: 'screen',
          targetId: screenId,
          // (no createdAt bound: the push time is the API clock, createdAt
          // is Postgres's — skew must never turn a dedup into a miss)
          AND: [
            { details: { contains: `"sha256":"${release.sha256}"` } },
            { details: { contains: `"pushAt":"${pushIso}"` } },
          ],
        },
        select: { id: true },
      });
      if (!existing) {
        await this.prisma.client.auditLog.create({ data: {
          action: 'PLAYER_FIELD_APK_OFFER', targetType: 'screen', targetId: screenId, tenantId, userId: null,
          details: JSON.stringify({ versionName: release.versionName, versionCode: release.versionCode, sha256: release.sha256, pushAt: pushIso, sourceUrl: release.sourceUrl, fromVersion }),
        } });
      }
    } else {
      // No push identity to key on (cannot happen on the guarded path):
      // audit every offer rather than risk an unaudited one.
      await this.prisma.client.auditLog.create({ data: {
        action: 'PLAYER_FIELD_APK_OFFER', targetType: 'screen', targetId: screenId, tenantId, userId: null,
        details: JSON.stringify({ versionName: release.versionName, versionCode: release.versionCode, sha256: release.sha256, sourceUrl: release.sourceUrl, fromVersion }),
      } });
    }
    if (key) {
      if (this.fieldOfferAudited.size >= 5_000) this.fieldOfferAudited.clear();
      this.fieldOfferAudited.add(key);
    }
  }

  /**
   * OTA-01 — does this request carry a valid device credential bound to the
   * screen that owns `fingerprint`?
   *
   * Resolves the fingerprint to a screen id first (the OTA client speaks
   * fingerprints, the credential speaks screen ids), then runs the SHARED
   * device verifier — so a revoked, re-homed or deleted screen's token
   * counts as unauthenticated here too, not merely as "wrong screen".
   * Never throws: an unresolvable fingerprint or a DB hiccup is simply
   * "not authenticated", which is the safe direction.
   */
  private async isDeviceAuthenticated(
    req: ExpressReq | undefined,
    fingerprint: string | undefined,
  ): Promise<boolean> {
    const fp = (fingerprint || '').trim();
    if (!req || !fp) return false;
    const auth = req.headers?.authorization;
    if (typeof auth !== 'string' || !auth.toLowerCase().startsWith('bearer ')) return false;
    try {
      const screen = await this.prisma.client.screen.findFirst({
        where: { deviceFingerprint: fp },
        select: { id: true },
      });
      if (!screen) return false;
      const result = await verifyDeviceForScreen(
        { prisma: this.prisma, redis: this.redisService },
        req,
        screen.id,
        // SEC-001 (2026-09-04) — `allowUnpaired: true` is prior behaviour, now
        // stated (the shared verifier's default flipped to fail-closed): an
        // unclaimed kiosk must still be able to update itself. An UNPROVEN
        // credential now answers false, which is a DOWNGRADE of trust, not a
        // refusal of service: `update-check` only hard-requires device auth
        // under OTA_REQUIRE_DEVICE_AUTH, so a screen living on a downgraded
        // credential can still take the OTA that might fix it.
        { allowUnpaired: true },
      );
      return result.ok;
    } catch {
      return false;
    }
  }

  /**
   * Fire-and-forget: record the APK version the caller reported onto
   * their Screen row so the /screens list can show "1.0.8" per kiosk.
   * Debounced to 25 min per screen — the APK polls every 6h anyway,
   * so this write effectively runs at most once per check-in, and
   * never blocks the update-check response. Uses updateMany so
   * missing-row cases (e.g. a preview fingerprint that never paired)
   * no-op instead of throwing.
   */
  private async persistReportedVersion(
    body: UpdateCheckBody,
    ctx: { deviceAuthenticated: boolean } = { deviceAuthenticated: false },
  ): Promise<void> {
    const fp = (body?.fingerprint || '').trim();
    const vn = reportedVersionName(body?.versionName);
    if (!fp || !vn) return;
    const vc = Number.isFinite(body?.versionCode as number) ? Number(body?.versionCode) : null;
    // Security audit P0-SEC-3 (2026-04-28) — bootstrap calls have no
    // screen row to update; running findFirst + updateMany on every
    // call is a DB-spam amplifier for unauthenticated /update-check.
    // Fast-path: skip the DB read/write entirely when vc=0 (the
    // bootstrap signal — Player not installed yet, no row exists).
    if (!vc || vc === 0) return;
    try {
      // 2026-04-28 — operator: 'i rebooted the player and nothing
      // fucking happened... we are 16 versions of the player in and
      // i asked for OTA on the first version'. ROOT CAUSE: the
      // force-update flag was cleared OPTIMISTICALLY in the update-
      // check response path the first time we handed back a URL,
      // before the kiosk had actually installed. If the install
      // failed silently (permission, download, signature mismatch,
      // anything), the flag was gone and subsequent polls returned
      // uptoDate forever.
      //
      // Fix: stop clearing in update-check (see below). Clear here
      // ONLY when the kiosk reports a versionCode strictly GREATER
      // than what we previously stored — that's actual proof the
      // install succeeded. Until then, the flag persists and every
      // subsequent /update-check from this kiosk returns the latest
      // APK URL.
      const prior = await this.prisma.client.screen.findFirst({
        where: { deviceFingerprint: fp },
        select: {
          id: true, tenantId: true, playerVersionCode: true, forceApkUpdatePendingAt: true,
          forceApkUpdateTargetVersionCode: true,
        } as any,
      }) as any;
      const claimsInstall = !!(
        prior && prior.forceApkUpdatePendingAt && vc !== null
        && (prior.playerVersionCode == null || vc > Number(prior.playerVersionCode))
      );
      // 2026-10-18 (tracked pushes) — the push is ALSO satisfied when the
      // device reports the very build it was offered, even if the stored
      // version already moved: the Manager's anonymous update-check reports
      // the installed Player's version too, so it can bump playerVersionCode
      // before the Player's own authenticated report arrives — and pushes no
      // longer expire after 24 h to paper over that (push-tracking.ts).
      const reachedTarget = !!(
        prior && prior.forceApkUpdatePendingAt && vc !== null
        && typeof prior.forceApkUpdateTargetVersionCode === 'number'
        && vc >= prior.forceApkUpdateTargetVersionCode
      );

      // ── OTA-01 (2026-08-03): clearing a pending push is now PRIVILEGED ──
      //
      // The attack this closes: `POST /player/update-check` takes no
      // authentication of any kind, and this function is what clears
      // `forceApkUpdatePendingAt`. So anyone who knew ONE device
      // fingerprint — a value every CONTRIBUTOR (and, via the RBAC GET
      // pass-through, every RESTRICTED_VIEWER) could read off
      // `GET /screen-groups`, and that anyone with 60 seconds of adb on a
      // single kiosk can read — could POST a fabricated version bump and
      // silently cancel an operator's APK push. Looped, that holds the
      // whole tenant fleet off the patch channel INDEFINITELY, while the
      // dashboard's "push pending" chip clears as if the install had
      // succeeded. That is the exact channel that would ship the fix for
      // the confirmed debuggable-APK / stolen-token CRITICALs.
      //
      // Why not simply require auth on the route: the shipped Kotlin OTA
      // worker sends no Authorization header, and this change cannot ship
      // an APK. Requiring it would take the entire live fleet off updates —
      // the very outcome being defended against. So the READ path stays
      // open (the fleet keeps updating) and the one DESTRUCTIVE write is
      // gated. The real fleet loses nothing: after a successful install the
      // kiosk reports the new versionName, `semverGte` returns uptoDate, so
      // there is no re-download loop; the flag lingers until the kiosk's own
      // authenticated report (update-check, telemetry or status heartbeat)
      // shows the offered build — or an operator cancels the push. Pushes no
      // longer expire silently after 24 h (2026-10-18, push-tracking.ts).
      //
      // Flip OTA_REQUIRE_DEVICE_AUTH=true once a token-sending player build
      // is fleet-wide to make this a hard requirement.
      const installed = (claimsInstall || reachedTarget) && ctx.deviceAuthenticated;

      // The stored version is written ONLY from a device-authenticated
      // report (2026-11-16). It feeds the fleet-version chip, push tracking
      // and canary promotion, so a caller that cannot prove it is this
      // screen must not be able to set it. The current Player attaches its
      // device token to update-check; every screen also reports its version
      // on the device-authenticated status heartbeat and telemetry, so the
      // fleet chip stays fed. The update ANSWER below is unchanged for an
      // anonymous caller — only this write is withheld.
      if (ctx.deviceAuthenticated) await this.prisma.client.screen.updateMany({
        where: { deviceFingerprint: fp },
        data: {
          playerVersion: vn,
          playerVersionCode: vc,
          playerVersionAt: new Date(),
          // Clear the flag iff a DEVICE-AUTHENTICATED report shows the
          // install actually landed (versionCode bumped). Also clear the
          // maintenance-window override so it doesn't linger past the
          // install it was set for, and the sticky OTA failure stamp
          // (OTA-02) — a real install is the definitive "resolved".
          ...(installed
            ? {
                forceApkUpdatePendingAt: null as any,
                forceApkUpdateOverrideWindow: false as any,
                lastOtaErrorAt: null as any,
                lastOtaErrorMessage: null as any,
                lastOtaErrorAuthenticated: false as any,
              }
            : {}),
        } as any,
      });
      if (ctx.deviceAuthenticated) void recordScreenEvent(this.prisma, prior?.tenantId ? versionChangeEvent({ screenId: prior.id, tenantId: prior.tenantId, versionCode: vc, previousCode: prior.playerVersionCode, reportedCode: vc, versionName: vn, pushSatisfied: installed, authenticated: ctx.deviceAuthenticated }) : null, this.redisService); // interruption ledger (2026-10-18): a new Player build, best-effort
      if (installed) {
        this.logger.log(
          `[ota] flag-cleared-on-install screen=${prior.id} ` +
          `prev=${prior.playerVersionCode || 'null'} new=${vc}`,
        );
      } else if (claimsInstall) {
        // Refused. Leave a forensic record — the audit specifically called
        // out that this cancellation left none.
        this.logger.warn(
          `[ota][security] UNAUTHENTICATED install claim for screen=${prior.id} ` +
          `prev=${prior.playerVersionCode || 'null'} claimed=${vc} — pending push ` +
          `NOT cleared (OTA-01). Flag remains set until an authenticated report shows the offered build.`,
        );
        if (Date.now() - (this.claimAuditAt.get(prior.id) ?? 0) < 10 * 60_000) return;
        this.claimAuditAt.set(prior.id, Date.now());
        this.prisma.client.auditLog.create({
          data: {
            tenantId: (prior as any).tenantId || 'unknown',
            userId: null,
            action: 'OTA_UNAUTHENTICATED_INSTALL_CLAIM',
            targetType: 'Screen',
            targetId: prior.id,
            details: JSON.stringify({
              fingerprint: fp.slice(0, 24),
              priorVersionCode: prior.playerVersionCode ?? null,
              claimedVersionCode: vc,
              claimedVersionName: vn,
            }),
          },
        }).catch(() => { this.claimAuditAt.delete(prior.id); /* best-effort: the next claim writes it */ });
      }
    } catch (e: any) {
      // Non-fatal — next poll will try again.
      this.logger.warn(`Version persist failed: ${e?.message}`);
    }
  }

  /**
   * FLT-04 — the emergency hold for the Manager's legacy self-update lane
   * (only reached with MANAGER_SELF_UPDATE_LEGACY_LANE=on). The Manager speaks
   * fingerprints. A failed lookup holds. No matching screen row is logged and
   * not held: there is no alert recorded for it to read, and it has not been
   * proven on hardware that the Manager's `android-<ANDROID_ID>` always equals
   * the Player's stored fingerprint, so holding there could close the
   * owner-approved incident lane on every device (FLT-04 review round 1).
   */
  private async managerLaneEmergencyHold(fp: string): Promise<ManagerLaneHold> {
    // Kill switch first: with it set nothing is read, exactly as before.
    if (otaEmergencyHoldDisabled() || !fp) return { held: false, source: null };
    let screen: OtaEmergencyHoldScreen | null;
    try {
      const row = await this.prisma.client.screen.findFirst({
        where: { deviceFingerprint: fp },
        select: OTA_EMERGENCY_HOLD_SCREEN_SELECT,
      });
      screen = row ? otaHoldScreenFrom(row) : null;
    } catch (e: unknown) {
      this.logger.warn(
        `[mgr-ota] emergency-hold screen lookup failed fp=${fp.slice(0, 10)} ` +
          `err=${e instanceof Error ? e.message : String(e)} — holding`,
      );
      return { held: true, source: 'unreadable' };
    }
    if (!screen) {
      this.logger.warn(
        `[mgr-ota] emergency-hold: no screen row matches fp=${fp.slice(0, 10)} — no alert state to read, not held`,
      );
      return { held: false, source: null };
    }
    return resolveOtaEmergencyHold(this.prisma, screen);
  }

  /**
   * Facts for an automatic offer (auto-update-policy.ts): the screen's latest
   * device inventory and, when the org window has no timezone, the screen's
   * own on/off schedule timezone. Any read failure → no automatic offer.
   */
  private async automaticOfferFor(
    screen: any,
    callerSource: string,
    callerVc: number,
  ): Promise<AutomaticOfferDecision> {
    try {
      // ten-ok: keyed by the screen row resolved from this device's own
      // fingerprint above — the device is the principal, no narrower scope.
      const inv = await (this.prisma.client as any).screenDeviceInventory.findUnique({
        where: { screenId: screen.id },
        select: { report: true },
      });
      const t = screen.tenant ?? {};
      let scheduleTimezone: string | null = null;
      if (!isValidTimeZone(t.otaWindowTimezone)) {
        const rows = await this.prisma.client.displaySchedule.findMany({
          where: {
            tenantId: screen.tenantId,
            isActive: true,
            OR: [
              { screenId: screen.id },
              ...(screen.screenGroupId ? [{ screenGroupId: screen.screenGroupId }] : []),
            ],
          },
          select: { timezone: true, screenId: true },
          take: 10,
        });
        const own = rows.find((r: any) => r.screenId === screen.id && isValidTimeZone(r.timezone));
        const group = rows.find((r: any) => isValidTimeZone(r.timezone));
        scheduleTimezone = (own ?? group)?.timezone ?? null;
      }
      return decideAutomaticOffer({
        orgEnabled: t.autoUpdatePlayerEnabled,
        screenOverride: screen.autoUpdatePlayerOverride,
        callerSource,
        callerVersionCode: callerVc,
        inventoryReport: inv?.report ?? null,
        window: resolveAutoUpdateWindow({
          orgStart: t.otaWindowStart,
          orgEnd: t.otaWindowEnd,
          orgTimezone: t.otaWindowTimezone,
          scheduleTimezone,
        }),
        now: new Date(),
      });
    } catch (e: any) {
      this.logger.warn(`[ota] auto-facts-failed screen=${screen?.id} err=${e?.message}`);
      return { offer: false, reason: 'auto-facts-unavailable' };
    }
  }

  /**
   * The screen's latest device inventory report, or null. Read only when a
   * push is pending — never on the fleet's ordinary no-push poll.
   */
  private async inventoryReportFor(screenId: string): Promise<unknown> {
    try {
      // ten-ok: keyed by the screen row resolved from this device's own
      // fingerprint — the device is the principal, no narrower scope.
      const inv = await (this.prisma.client as any).screenDeviceInventory.findUnique({
        where: { screenId },
        select: { report: true },
      });
      return inv?.report ?? null;
    } catch (e: any) {
      this.logger.warn(`[ota] inventory-read-failed screen=${screenId} err=${e?.message}`);
      return null;
    }
  }

  /**
   * One operator push, one Player check: offer it, hold it, or let a committed
   * install finish landing (push-tracking.ts decides; this gathers the facts
   * and persists a NEW hold). `answer` = a complete update-check response,
   * returned before any release lookup.
   */
  private async evaluatePush(
    screen: any,
    caller: { versionCode: number; versionName: string; authenticated: boolean; person: boolean },
  ): Promise<{ offer: boolean; track: boolean; reason: string; answer?: Record<string, unknown> }> {
    const inventory = await this.inventoryReportFor(screen.id);
    // Can this screen install without a person? (Android 12+ AND the Player is
    // its own installer of record.) Only used to name WHY a build did not land.
    const readiness = silentUpdateReadiness(inventory, caller.versionCode).readiness;
    const gate: PushGate = decidePushGate({
      push: {
        pendingAt: screen.forceApkUpdatePendingAt ? new Date(screen.forceApkUpdatePendingAt) : null,
        hold: screen.forceApkUpdateHold ?? null,
        offerCount: Number(screen.forceApkUpdateOfferCount) || 0,
        lastOfferAt: screen.forceApkUpdateLastOfferAt ? new Date(screen.forceApkUpdateLastOfferAt) : null,
        targetVersionCode: typeof screen.forceApkUpdateTargetVersionCode === 'number'
          ? screen.forceApkUpdateTargetVersionCode : null,
      },
      callerVersionCode: caller.versionCode,
      callerAuthenticated: caller.authenticated,
      callerIsPerson: caller.person,
      report: {
        state: screen.lastOtaState ?? null,
        message: screen.lastOtaMessage ?? null,
        at: screen.lastOtaAt ? new Date(screen.lastOtaAt) : null,
      },
      readiness,
      now: new Date(),
    });

    if (gate.action === 'hold') {
      if (gate.record) await this.recordPushHold(screen, gate.hold, gate.reason, caller.versionName);
      return {
        offer: false,
        track: false,
        reason: `push-${gate.reason}`,
        answer: {
          uptoDate: true,
          // The Player (from the build after 1.1.41-field.1) reads this to
          // report NEEDS_TAP and keep its verified APK for the person who will
          // tap Install now on the panel; older players ignore it and simply
          // stop installing.
          needsTap: gate.hold === 'NEEDS_TAP',
          pushHold: gate.hold,
        },
      };
    }
    if (gate.action === 'in-flight') {
      return {
        offer: false,
        track: false,
        reason: `push-in-flight-${gate.reason}`,
        answer: { uptoDate: true, installInFlight: true },
      };
    }
    if (gate.action === 'satisfied' || gate.action === 'withhold') {
      return { offer: false, track: false, reason: `push-${gate.reason}` };
    }
    return { offer: true, track: gate.tracked, reason: gate.reason };
  }

  /**
   * Persist a NEW hold on the push (rare: one write per hold transition).
   * Guarded by the push's identity (`forceApkUpdatePendingAt`): an operator
   * who re-sends while this check is in flight gets a fresh record, never the
   * old push's hold.
   */
  private async recordPushHold(screen: any, hold: PushHold, reason: string, callerVersion: string): Promise<void> {
    const now = new Date();
    const pushAt = screen.forceApkUpdatePendingAt ? new Date(screen.forceApkUpdatePendingAt) : null;
    if (!pushAt) return;
    const sentence = holdSentence(hold, reason, {
      targetVersion: screen.forceApkUpdateTargetVersion ?? null,
      callerVersion: callerVersion && callerVersion !== '?' ? callerVersion : null,
      offeredAt: screen.forceApkUpdateLastOfferAt ? new Date(screen.forceApkUpdateLastOfferAt) : null,
      offerCount: Number(screen.forceApkUpdateOfferCount) || 0,
    });
    // A NEEDS_TAP the SERVER inferred also becomes the screen's OTA status
    // line — every surface (the panel card, the dashboard row) already words
    // NEEDS_TAP, and otherwise they would keep showing the "Installing…" the
    // device last sent. The device's own words win when it said why, and
    // STALLED / EXPIRED are not device states: they live on the push record.
    const inferredTap = hold === 'NEEDS_TAP' && !reason.startsWith('device-reported');
    try {
      const written = await this.prisma.client.screen.updateMany({
        where: { id: screen.id, tenantId: screen.tenantId, forceApkUpdatePendingAt: pushAt, forceApkUpdateHold: null } as any,
        data: {
          forceApkUpdateHold: hold,
          forceApkUpdateHoldAt: now,
          forceApkUpdateHoldReason: `${reason}: ${sentence}`.slice(0, 500),
          ...(inferredTap ? { lastOtaState: hold, lastOtaMessage: sentence.slice(0, 500), lastOtaAt: now } : {}),
        } as any,
      });
      if (!written.count) return; // re-sent, cancelled or held meanwhile
      this.logger.warn(`[ota] push-held screen=${screen.id} hold=${hold} reason=${reason}`);
      this.prisma.client.auditLog.create({
        data: {
          action: 'OTA_PUSH_HELD',
          targetType: 'screen',
          targetId: screen.id,
          tenantId: screen.tenantId,
          userId: null,
          details: JSON.stringify({
            hold,
            reason,
            targetVersion: screen.forceApkUpdateTargetVersion ?? null,
            offers: Number(screen.forceApkUpdateOfferCount) || 0,
            pushAt: pushAt.toISOString(),
          }),
        },
      }).catch(() => { /* audit best-effort */ });
    } catch (e: any) {
      // The answer still withholds the offer; the next check re-derives it.
      this.logger.warn(`[ota] push-hold-write-failed screen=${screen.id} hold=${hold} err=${e?.message}`);
    }
  }

  /**
   * Count one offer against the operator's push and remember the build that
   * was offered. Awaited before the answer goes out, so the record cannot lag
   * the device; guarded by the push's identity like recordPushHold. A failed
   * write still offers (today's behaviour) and logs.
   */
  private async recordPushOffer(
    screenId: string,
    tenantId: string,
    pushAt: Date | null,
    target: { versionName: string; versionCode: number },
  ): Promise<void> {
    if (!pushAt) return;
    try {
      await this.prisma.client.screen.updateMany({
        where: { id: screenId, tenantId, forceApkUpdatePendingAt: pushAt } as any,
        data: {
          forceApkUpdateOfferCount: { increment: 1 },
          forceApkUpdateLastOfferAt: new Date(),
          forceApkUpdateTargetVersion: target.versionName,
          forceApkUpdateTargetVersionCode: target.versionCode,
        } as any,
      });
    } catch (e: any) {
      this.logger.warn(`[ota] push-offer-record-failed screen=${screenId} err=${e?.message}`);
    }
  }

  /**
   * The screen asked, and is already on (or past) the build the push would
   * install: nothing will ever be offered, so the push is done — not left to
   * turn EXPIRED a day later on a screen that is current. Device-authenticated
   * callers only (OTA-01: clearing a push is the privileged write), guarded by
   * the push's identity.
   */
  private async clearPushAlreadyCurrent(
    screenId: string,
    tenantId: string,
    pushAt: Date | null,
    detail: string,
  ): Promise<void> {
    if (!pushAt) return;
    try {
      const done = await this.prisma.client.screen.updateMany({
        where: { id: screenId, tenantId, forceApkUpdatePendingAt: pushAt } as any,
        data: { forceApkUpdatePendingAt: null, forceApkUpdateOverrideWindow: false } as any,
      });
      if (done.count) this.logger.log(`[ota] push-cleared-already-current screen=${screenId} ${detail}`);
    } catch (e: any) {
      this.logger.warn(`[ota] push-clear-failed screen=${screenId} err=${e?.message}`);
    }
  }

  @Post('update-check')
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  async updateCheck(@Body() body: UpdateCheckBody, @Req() req?: ExpressReq) {
    // ── OTA-01 (2026-08-03) — establish whether the caller can PROVE it is
    // the screen it claims to be. The route stays anonymous by necessity
    // (the shipped Kotlin worker sends no Authorization header and this
    // change cannot ship an APK), but the destructive side effect —
    // clearing an operator's pending APK push — is gated on this.
    const deviceAuthenticated = await this.isDeviceAuthenticated(req, body?.fingerprint);
    if (!deviceAuthenticated && process.env.OTA_REQUIRE_DEVICE_AUTH === 'true') {
      // Opt-in hard gate, for after a token-sending player build is
      // fleet-wide. Off by default precisely so enabling it is a deliberate
      // act taken with knowledge of the installed base.
      throw new HttpException(
        { code: 'OTA_DEVICE_AUTH_REQUIRED', message: 'Device authentication required for update-check' },
        HttpStatus.UNAUTHORIZED,
      );
    }
    // Fire-and-forget; don't block the response path on the write.
    this.persistReportedVersion(body, { deviceAuthenticated }).catch(() => {});

    // OTA gating (2026-04-27). Operator: "we shouldnt be auto
    // updating screens unless we check a box or something on
    // that... i would hate to break a perfectly good working
    // screen with an update."
    //
    // Default behavior: NO automatic updates. The kiosk polls and
    // gets `uptoDate: true` even if a newer APK is published. The
    // admin must EITHER:
    //   (a) flip Tenant.autoUpdatePlayerEnabled = true (opt-in
    //       to background updates), OR
    //   (b) click "Push update" on the specific screen, which
    //       writes Screen.forceApkUpdatePendingAt = now() — the
    //       next update-check from THAT screen returns the latest
    //       (within a 30-min window).
    //
    // We resolve the screen by deviceFingerprint, then its tenant.
    // If the fingerprint isn't paired (preview, unpaired install)
    // we conservatively return uptoDate — those installs will be
    // updated when they pair to a tenant whose flag is on.
    // Forensic breadcrumb prefix so an operator looking at Railway
    // logs can grep "[ota]" + a screen/fingerprint/tenant identifier
    // and reconstruct exactly what the API did. Operator (2026-04-27):
    // "make sure we have logs for these things so we can always
    // trouble shoot everything in our apps." Lots of these are
    // single-line so they're greppable; one decision per line.
    const fp = (body?.fingerprint || '').trim();
    // As sent, for the comparisons and the log (no real one is over 20
    // characters); `reportedVn` is what may be stored.
    const callerVn = String(body?.versionName || '').trim().slice(0, 64) || '?';
    const reportedVn = reportedVersionName(body?.versionName) ?? '?';
    const callerVc = Number(body?.versionCode) || 0;
    const callerSource = String((body as any)?.source || '').trim();
    const fpShort = fp ? fp.slice(0, 10) : 'no-fp';

    // 2026-04-28 (Architecture audit P0-2) — fresh-install bootstrap
    // bypass. When operator sideloads only Manager v1.0.3 onto a brand-
    // new kiosk, no Player is installed yet → no Screen row exists →
    // gate normally returns uptoDate forever → Player never installs
    // → kiosk requires manual sideload of Player too, defeating the
    // "no more sideloads" promise.
    //
    // Solution: when Manager calls /update-check with versionCode=0
    // (Player not installed) AND source identifies as Manager, return
    // the latest Player APK regardless of force flag / autoUpdate
    // setting / screen row existence. This is the documented bootstrap
    // path the comment header alludes to but never actually implemented.
    const isBootstrapCall = callerVc === 0
      && (callerSource === 'manager' || callerSource === 'manager-self');
    // (The 24-hour force-pending window that used to live here — offer on
    // every check for 24 h, then clear the push silently — is gone. A push
    // is now tracked until the screen runs the offered build or an operator
    // cancels it; a push no check was handed within 24 h is held as EXPIRED,
    // visibly. See push-tracking.ts.)
    let allowUpdate = false;
    let allowReason = 'gated';
    // A complete answer decided at the gate (2026-10-17): the Manager's own
    // check, or a held / still-landing push. Returned before any release
    // lookup — nothing is resolved, hashed or downloaded for it.
    let earlyAnswer: Record<string, unknown> | null = null;
    // Count this offer against the push (an authenticated Player check).
    let trackOffer = false;
    let forcedPendingScreenId: string | null = null;
    // Identity of the operator push that set forcedPendingScreenId.
    let forcedPendingAt: Date | null = null;
    let lookupScreenId: string | null = null;
    let lookupTenantId: string | null = null;
    let lookupScreenName: string | null = null;
    let fieldTarget = false;
    // FLT-04 (2026-11-21) — the facts the emergency hold reads before any
    // install offer (ota-emergency-hold.ts). Null = no screen row.
    let holdScreen: OtaEmergencyHoldScreen | null = null;
    // Phase B canary — captured at screen-lookup time, defaults to
    // full-rollout (100) when no screen row exists.
    let tenantCanaryPct = 100;
    try {
      if (fp) {
        const screen = await this.prisma.client.screen.findFirst({
          where: { deviceFingerprint: fp },
          select: {
            id: true,
            tenantId: true,
            name: true,
            forceApkUpdatePendingAt: true,
            forceApkUpdateOverrideWindow: true,
            // Tracked push (2026-10-18) — see push-tracking.ts.
            forceApkUpdateHold: true,
            forceApkUpdateOfferCount: true,
            forceApkUpdateLastOfferAt: true,
            forceApkUpdateTargetVersion: true,
            forceApkUpdateTargetVersionCode: true,
            autoUpdatePlayerOverride: true,
            screenGroupId: true,
            lastOtaState: true,
            lastOtaMessage: true,
            lastOtaAt: true,
            // FLT-04 — the screen's own render proof: an `em:` signature
            // means an alert was on its glass (ota-emergency-hold.ts).
            lastRenderedHash: true,
            lastRenderedAt: true,
            // FLT-04 — a face of a double-sided unit names its primary; the
            // hold reads every side of the unit (ota-emergency-hold.ts).
            faceOfScreenId: true,
            tenant: {
              select: {
                autoUpdatePlayerEnabled: true,
                otaWindowStart: true,
                otaWindowEnd: true,
                otaWindowTimezone: true,
                canaryFleetPercent: true,
              },
            },
          } as any,
        }) as any;
        if (screen) {
          lookupScreenId = screen.id;
          lookupTenantId = screen.tenantId;
          holdScreen = otaHoldScreenFrom(screen as OtaEmergencyHoldScreenRow);
          // FLT-02 (2026-11-23) — a field window reaches ONLY a bench screen
          // (fleet-push-policy.ts rule 2; unset list = no bench screen). Any
          // other screen inside the window is not a field target at all: it is
          // never offered the field build, and every gate below answers it from
          // the stable ladder exactly as outside a window — an operator's
          // "Send update" gets the stable build its confirm sheet names, and a
          // screen already on a field build is still offered stable when stable
          // is newer.
          if (isFieldCandidateTarget(screen.id, screen.tenantId)) {
            const bench = fieldBenchVerdict(screen.id);
            fieldTarget = bench.bench;
            if (!bench.bench) {
              this.logger.log(
                `[ota] field-window-not-bench screen=${screen.id} tenant=${screen.tenantId} fp=${fpShort} ` +
                `reason=${bench.reason} — inside a field window but not a bench screen: no field build offered, ` +
                `answered from the stable ladder`,
              );
            }
          }
          // Phase B canary — pull the tenant's current rollout %.
          // Missing/null defaults to 100 (full rollout, no change in
          // behavior for tenants that haven't opted into canary).
          const pct = screen.tenant?.canaryFleetPercent;
          if (typeof pct === 'number' && Number.isFinite(pct)) {
            tenantCanaryPct = Math.max(0, Math.min(100, pct));
          }
        }
        // ── 2026-08-25 — the panel's own Update button must WORK ──────
        // Operator (L55VEC): "it needs to work from a button push."
        // A human standing at the glass tapping Update is the SAME
        // authorization as a dashboard push — rollout pacing (auto-off,
        // canary) exists to bound UNATTENDED fan-out of a bad release,
        // and an explicit operator ask is the opposite of unattended.
        // Spoof-proof per the OTA-01 lesson (this endpoint is otherwise
        // unauthenticated): honored ONLY when the request carries a
        // VALID device token for this exact screen (deviceAuthenticated
        // — the same gate that protects persistReportedVersion). Shipped
        // players never send source='user' (no tap wiring until v1.1.5),
        // so this branch is inert for the current fleet and arms the
        // moment the tap-wired player ships.
        // ── 2026-10-17 — the Manager's OWN check never installs the Player ──
        // Manager 1.0.24 polls this every 30 minutes with source=manager. Its
        // install commit is not silent anywhere in the fleet — it is neither
        // the device owner (owner decision 2026-10-17: "we will not be the
        // device owner") nor the Player's installer of record — so it ends at
        // Android's "Install?" dialog raised from a notification nobody sees.
        // Every check was a full APK download and a commit that could never
        // land: the M24's 48 downloads of v1.1.29 on 10-15/16. The Player
        // installs itself — silently on Android 12+ as its own installer of
        // record, otherwise one Install prompt per build (OtaAttemptPolicy).
        // The bootstrap call (no Player on the device yet, vc=0) is not this
        // check and is untouched.
        const managerCheck = !!screen && callerSource === 'manager' && callerVc > 0;
        if (managerCheck) {
          allowReason = 'manager-check-player-installs-itself';
          earlyAnswer = { uptoDate: true, installVia: 'player' };
          // Its next breath is an anonymous UP_TO_DATE about the Manager's
          // lane, not the Player (manager-lane-noise.ts).
          noteManagerCheckRefused(fp);
        }
        // ── 2026-10-11 — AUTOMATIC offers are opt-in, silent-only, off-hours
        // (auto-update-policy.ts). Was: `tenant-auto-on` offered every screen
        // of the org at any hour — a panel that cannot install silently then
        // showed Android's "Install?" prompt over live content. Facts are
        // only read when the switch (screen override, else org) is ON, so
        // the default fleet pays no extra query.
        let autoDecision: AutomaticOfferDecision | null = null;
        if (screen && !fieldTarget && !managerCheck) {
          const sw = autoUpdateEnabledFor(screen.tenant?.autoUpdatePlayerEnabled, screen.autoUpdatePlayerOverride);
          autoDecision = sw.enabled
            ? await this.automaticOfferFor(screen, callerSource, callerVc)
            : { offer: false, reason: `auto-off-${sw.source}` };
        }
        if (managerCheck) {
          // earlyAnswer set above; nothing else to decide for this caller.
        } else if (screen && deviceAuthenticated && callerSource === 'user' && !fieldTarget) {
          lookupScreenName = screen.name ?? null;
          allowUpdate = true;
          allowReason = 'panel-user-tap';
        } else if (autoDecision?.offer) {
          allowUpdate = true;
          allowReason = autoDecision.reason;
        } else if (screen?.forceApkUpdatePendingAt) {
          const ageMs = Date.now() - new Date(screen.forceApkUpdatePendingAt).getTime();

          // ── TRACKED PUSH (2026-10-18, push-tracking.ts) ──────────────────
          // Replaces three rules that could not see a stuck install:
          //   * the 10-minute stalled-install auto-clear read `lastOtaState`,
          //     which the device overwrites with CHECKING at the head of every
          //     check — before this request — so it never fired, and when it
          //     did it made the push disappear (2026-05-12, The Den);
          //   * the 24-hour window offered the install on EVERY check until it
          //     expired, then cleared the push without a word;
          //   * piece 2's "the screen said NEEDS_TAP" answer, now one step of
          //     the same decision.
          // The push remembers its own offers and holds — visibly — once an
          // offer has had its chance to land and did not.
          const push = await this.evaluatePush(screen, {
            versionCode: callerVc,
            versionName: reportedVn,
            authenticated: deviceAuthenticated,
            // Only a field-candidate screen gets here with source=user (the
            // panel-user-tap branch above takes every other one).
            person: callerSource === 'user',
          });
          if (push.answer) {
            allowReason = push.reason;
            earlyAnswer = push.answer;
          } else if (!push.offer) {
            allowReason = push.reason;
          } else {
            // OTA maintenance-window gate (Sprint 11 Phase A).
            // If tenant has configured a window AND the screen-level
            // override is OFF, only allow the install during the window.
            // Outside it, return uptoDate so the kiosk's worker exits
            // cleanly. Flag stays set; next /update-check call inside
            // the window will see allowUpdate=true.
            //
            // Operator (2026-05-12): "we cant have screens flashing all
            // the time" + "find the bigger picture solution for
            // uninterrupted service across all screens, all customer,
            // all playlists".
            const t = screen.tenant;
            const overrideWindow = !!screen.forceApkUpdateOverrideWindow;
            const windowConfigured = !!(t?.otaWindowStart && t?.otaWindowEnd && t?.otaWindowTimezone);
            const insideWindow = windowConfigured
              ? isInsideMaintenanceWindow(
                  t.otaWindowStart!,
                  t.otaWindowEnd!,
                  t.otaWindowTimezone!,
                )
              : true; // No window configured → always "inside"

            if (overrideWindow || insideWindow) {
              allowUpdate = true;
              allowReason = (overrideWindow
                ? `force-pending-${Math.round(ageMs / 1000)}s-ago-override-window`
                : windowConfigured
                  ? `force-pending-${Math.round(ageMs / 1000)}s-ago-inside-window`
                  : `force-pending-${Math.round(ageMs / 1000)}s-ago`) + `-${push.reason}`;
              forcedPendingScreenId = screen.id;
              forcedPendingAt = new Date(screen.forceApkUpdatePendingAt);
              trackOffer = push.track;
            } else {
              allowReason = `force-pending-but-outside-window-${t!.otaWindowStart}-${t!.otaWindowEnd}-${t!.otaWindowTimezone}`;
              this.logger.log(
                `[ota] gated by maintenance window — screen=${screen.id} ` +
                `tenant=${screen.tenantId} window=${t!.otaWindowStart}-${t!.otaWindowEnd} ` +
                `${t!.otaWindowTimezone}; flag stays set, will re-evaluate next poll`,
              );
            }
          }
        } else {
          allowReason = screen ? `no-force-flag-${autoDecision?.reason ?? 'auto-off'}` : 'no-screen-row';
        }
      } else {
        allowReason = 'no-fingerprint';
      }
    } catch (e: any) {
      // On lookup error, fall back to the safer default (no update).
      this.logger.warn(`[ota] gate-lookup-failed fp=${fpShort} err=${e?.message}`);
      allowReason = 'lookup-error';
    }
    if (earlyAnswer && !isBootstrapCall) {
      this.logger.log(
        `[ota] decision=uptoDate-${allowReason} caller=${callerVn} screen=${lookupScreenId || '-'} ` +
        `tenant=${lookupTenantId || '-'} fp=${fpShort} source=${callerSource || '-'} ` +
        `answer=${JSON.stringify(earlyAnswer)}`,
      );
      return earlyAnswer;
    }
    if (!allowUpdate && isBootstrapCall) {
      // Bootstrap bypass — Manager just sideloaded onto a fresh
      // kiosk needs Player. Skip the gate.
      allowUpdate = true;
      allowReason = 'bootstrap-bypass';
      this.logger.log(
        `[ota] bootstrap-bypass caller=${callerVn} fp=${fpShort} ` +
        `source=${callerSource}`,
      );
    }

    // ── Sprint 11 Phase B canary gate ──
    // Even if the screen-level checks above said allowUpdate=true, the
    // tenant's canary rollout policy can still hold this screen back.
    // canary_fleet_percent < 100 means only the deterministic hash
    // cohort of screens is allowed to install the new build. Everyone
    // else gets uptoDate so a bad release can't fan out to >N% of the
    // fleet in any 30-min window.
    //
    // Bootstrap bypass screens skip the gate (Manager's fresh-install
    // path needs to ALWAYS get a Player APK — it's an empty kiosk
    // by definition and there's nothing to break).
    // panel-user-tap bypasses the canary hold by design — see the branch
    // above: a human explicitly asked, which is what the pacing protects
    // against NOT happening silently.
    if (allowUpdate && !isBootstrapCall && allowReason !== 'panel-user-tap' && lookupScreenId && tenantCanaryPct < 100) {
      const inCohort = isInCanaryCohort(lookupScreenId, tenantCanaryPct);
      if (!inCohort) {
        allowUpdate = false;
        allowReason = `${allowReason}-canary-blocked-pct${tenantCanaryPct}`;
        this.logger.log(
          `[ota] canary-gate-blocked screen=${lookupScreenId} ` +
          `tenant=${lookupTenantId} pct=${tenantCanaryPct}`,
        );
      } else {
        allowReason = `${allowReason}-canary-cohort-pct${tenantCanaryPct}`;
      }
    }

    // ── FLT-04 (2026-11-21) — no install while an alert is on the glass ──
    // Every reason this check would hand over an APK (an automatic offer, an
    // operator or field-build push, a panel tap, a canary cohort) passes
    // here, after every other gate and BEFORE anything is resolved, counted,
    // audited or cleared — so a held push stays exactly as it was and is
    // offered on the screen's next check after the alert (ota-emergency-
    // hold.ts). Fail-closed: unreadable state holds. The bootstrap (no Player
    // installed, nothing on that glass) is not held. Kill switch:
    // OTA_EMERGENCY_HOLD_DISABLED=1.
    if (allowUpdate && !isBootstrapCall && !otaEmergencyHoldDisabled()) {
      // Every side of a double-sided unit is read, not only the pane that
      // asked: one Player process drives them all (review round 1). No screen
      // row is unreachable today (only the bootstrap offers without one); if
      // it ever happens, an unknown screen is held, never offered.
      const hold: OtaEmergencyHoldVerdict = holdScreen
        ? await resolveOtaEmergencyHold(this.prisma, holdScreen)
        : { held: true, source: 'unreadable', disabled: false };
      if (hold.held) {
        const unit = hold.unitScreenId
          ? ` unit-screen=${hold.unitScreenId}`
          : '';
        const pending = forcedPendingScreenId
          ? ' — push stays pending, offered after the alert'
          : '';
        this.logger.warn(
          `[ota] decision=uptoDate-held-for-emergency caller=${callerVn} screen=${lookupScreenId || '-'} ` +
            `tenant=${lookupTenantId || '-'} fp=${fpShort} source=${hold.source}${unit} ` +
            `would-have=${allowReason}${pending}`,
        );
        return heldForEmergencyAnswer();
      }
    }

    if (!allowUpdate) {
      this.logger.log(
        `[ota] decision=uptoDate caller=${callerVn} screen=${lookupScreenId || '-'} ` +
        `tenant=${lookupTenantId || '-'} fp=${fpShort} reason=${allowReason}`,
      );
      return { uptoDate: true };
    }
    this.logger.log(
      `[ota] decision=offer-latest caller=${callerVn} screen=${lookupScreenId || '-'} ` +
      `tenant=${lookupTenantId || '-'} fp=${fpShort} reason=${allowReason}`,
    );
    // Forensic parity with dashboard pushes: a panel-tap-authorized offer
    // writes its own audit row, so "who updated this screen" is always
    // answerable. Device-authenticated (see the branch above) → not the
    // unauthenticated audit-spam vector OTA-01 warned about; per-screen
    // 10-min dedup bounds retry noise on a flaky install.
    if (allowReason === 'panel-user-tap' && lookupScreenId && lookupTenantId) {
      const lastAudit = PlayerOtaController.userTapAuditAt.get(lookupScreenId) || 0;
      if (Date.now() - lastAudit > 10 * 60_000) {
        PlayerOtaController.userTapAuditAt.set(lookupScreenId, Date.now());
        this.prisma.client.auditLog
          .create({
            data: {
              action: 'PANEL_USER_UPDATE',
              targetType: 'screen',
              targetId: lookupScreenId,
              tenantId: lookupTenantId,
              userId: null,
              details: JSON.stringify({
                screenName: lookupScreenName,
                source: 'panel-user-tap',
                fromVersion: reportedVn,
              }),
            },
          })
          .catch(() => { /* best-effort — never block an offer on audit */ });
      }
    }
    // 2026-04-28 — DO NOT clear the flag here.
    // Operator: 'i rebooted the player and nothing fucking happened
    // ... we are 16 versions of the player in and i asked for OTA
    // on the first version'.
    //
    // Old behavior (BUG): we cleared the flag the moment we handed
    // back a download URL. If the kiosk's install failed silently
    // (permission, download error, signature mismatch, etc), the
    // flag was already gone and subsequent /update-check polls
    // returned uptoDate forever — the kiosk got stuck on an old
    // version with no way for the dashboard to retry.
    //
    // New behavior: keep the flag until persistReportedVersion sees
    // a versionCode bump (above) — that's the only proof the install
    // actually landed. A permanently-failing kiosk no longer loops: since
    // 2026-10-18 the push counts its offers and is HELD (visibly) once
    // they did not land (push-tracking.ts), instead of a silent 24h expiry.
    if (forcedPendingScreenId) {
      this.logger.log(
        `[ota] flag-kept-until-install-confirms screen=${forcedPendingScreenId}`,
      );
    }

    // 2026-05-15 — Path A (PLAYER_APK_LATEST_VERSION_CODE env-var
    // pinning) REMOVED. It was a footgun: ops had to hand-edit the
    // Railway env vars on every release, the running API process only
    // picked up the change on a redeploy, and a stale env var silently
    // PINNED the whole fleet to an old build — `callerVc >= latestVc`
    // returned `uptoDate` with no error anywhere. This happened twice
    // (fleet stuck at v1.0.55, then again at v1.0.63). Path B below
    // auto-resolves the latest `player-v*` GitHub Release, so a
    // release is now exactly "push the tag" — no Railway touch, no
    // env var to go stale. The PLAYER_APK_* env vars are now inert
    // and should be deleted from Railway.

    // Field artifacts are never stable/latest releases. Only an authenticated,
    // exact-screen operator push, AFTER the existing maintenance/canary gates,
    // can request a pinned private artifact. A malformed/unavailable candidate
    // holds this selected screen on its current build; other screens are unchanged.
    if (fieldTarget) {
      const release = configuredFieldRelease();
      // 1.1.51 (Fix 10) — a refused field offer is LOGGED with its reason. These
      // used to be a bare `{uptoDate:true}`: the Player then reported
      // "UP_TO_DATE … no newer release offered", the push sat at 0 offers, and
      // nothing anywhere said why (the sideloaded Android 9 units, 2026-10-20).
      //
      // A field build goes only to a BENCH screen (fleet-push-policy.ts: field
      // builds 1.1.42 / 1.1.47 / 1.1.50 reached customer screens). Since
      // 2026-11-23 (FLT-02) a screen that is not one never gets here — it is
      // not a field target and the stable ladder answers it (above). This
      // re-check is a backstop only.
      const fieldRefusal =
        !deviceAuthenticated ? 'device-not-authenticated' // no / stale device token on the check (an anonymous check is never offered private bytes)
        : !lookupScreenId || !lookupTenantId ? 'no-screen-row'
        : !isFieldBenchScreen(lookupScreenId) ? 'not-a-bench-screen' // not on PLAYER_FIELD_BENCH_SCREENS (or no list is set)
        : forcedPendingScreenId !== lookupScreenId ? 'no-push-admitted-for-this-screen' // gated above: window / canary / not pushed — see the [ota] line before this one
        : !release ? 'no-configured-field-release'
        : null;
      if (fieldRefusal || !release || !lookupScreenId || !lookupTenantId) {
        this.logger.warn(
          `[ota] decision=uptoDate-field caller=${callerVn} screen=${lookupScreenId || '-'} tenant=${lookupTenantId || '-'} ` +
          `fp=${fpShort} reason=${fieldRefusal ?? 'unavailable'} allow=${allowReason} deviceAuth=${deviceAuthenticated}`,
        );
        return {uptoDate:true};
      }
      if (callerVc >= release.versionCode) {
        // Already on (or past) the candidate: the push has nothing to offer.
        await this.clearPushAlreadyCurrent(lookupScreenId, lookupTenantId, forcedPendingAt,
          `caller=${callerVn} candidate=${release.versionName}`);
        return {uptoDate:true};
      }
      if (blockedBySigningCutover(callerVn,release.versionName)) return {uptoDate:true,needsManualReinstall:true};
      const origin=apiOriginFromRequest(req);
      if (!origin || !origin.startsWith('https://')) {
        this.logger.warn(`[ota] decision=uptoDate-field screen=${lookupScreenId} reason=non-https-origin origin=${origin ?? '-'}`);
        return {uptoDate:true};
      }
      try {
        await verifiedFieldBytes(release);
        const ticket=mintFieldTicket(release,lookupScreenId,lookupTenantId);
        if(!ticket) {
          this.logger.warn(`[ota] decision=uptoDate-field screen=${lookupScreenId} reason=ticket-not-minted`);
          return {uptoDate:true};
        }
        // Mandatory audit before advertising any private test bytes — one row
        // per (screen, digest, push), not one per update check while the push
        // is pending (review P2, 2026-10-10). A failed lookup or write still
        // holds the screen (catch below).
        await this.auditFieldOfferOnce(lookupScreenId, lookupTenantId, release, forcedPendingAt, reportedVn);
        if (trackOffer) {
          await this.recordPushOffer(lookupScreenId, lookupTenantId, forcedPendingAt,
            { versionName: release.versionName, versionCode: release.versionCode });
        }
        this.logger.log(`[ota] decision=install-private-field screen=${lookupScreenId} target=${release.versionName} sha=${release.sha256.slice(0,12)}`);
        return {latest:{versionCode:release.versionCode,versionName:release.versionName,
          apkUrl:`${origin}/api/v1/player/field-apk/${release.sha256}?ticket=${encodeURIComponent(ticket)}`,
          sha256:release.sha256,forced:false}};
      } catch {
        this.logger.error(`[ota] decision=hold-private-field screen=${lookupScreenId} reason=artifact-or-audit-unavailable`);
        return {uptoDate:true};
      }
    }

    // ── Path B: auto-resolve from the latest GitHub Release ──
    // Zero env config required. Mirrors /apk/latest so every tagged
    // player-v* release is live for OTA within ~5 min of publish (the
    // GitHub API lookup cache TTL). Operators just push the tag and
    // every paired kiosk pulls the update on its next 6h poll.

    // Normalise the reported ABI. Trim whitespace; lower-case for
    // case-insensitive asset-name comparisons (P0 audit fix 2026-04-27).
    const callerAbi = String(body?.abi || '').trim().toLowerCase();

    try {
      // Pass the caller's ABI so we select the right per-ABI APK asset
      // (P0 audit fix 2026-04-27 — old code always preferred arm64-v8a
      // regardless of what the device reported, breaking armeabi-v7a
      // Rockchip RK3288 kiosks which would receive an APK that won't
      // install).
      const info = await resolveLatestReleaseInfo(callerAbi);
      if (!info) {
        // resolveLatestReleaseInfo returns null when GitHub gave no list,
        // when the list has no player-v* release at all, or when no APK asset
        // is compatible with the caller's ABI. Distinguish in the log so ops
        // can tell "could not check" from "release missing" and "ABI mismatch."
        const unreadable = releaseListProblem();
        const noReleaseAtAll = !releaseAssetsCache || releaseAssetsCache.assets.length === 0;
        const reason = unreadable
          ? `release-list-${unreadable}`
          : noReleaseAtAll
            ? 'resolveLatestReleaseInfo-no-player-release'
            : `no-compatible-apk-for-abi:${callerAbi || 'unknown'}`;
        this.logger.warn(
          `[ota] decision=uptoDate-no-release caller=${callerVn} screen=${lookupScreenId || '-'} ` +
          `abi=${callerAbi || 'not-reported'} reason=${reason}`,
        );
        const couldNotCheck = unreadable ? COULD_NOT_CHECK : {};
        if (!noReleaseAtAll && callerAbi) {
          // Surface a clear signal to the client: we have a release but
          // not for their ABI. Return uptoDate so they don't loop, but
          // include a diagnostic field.
          return { uptoDate: true, noCompatibleApk: true, reportedAbi: callerAbi, ...couldNotCheck };
        }
        return { uptoDate: true, ...couldNotCheck };
      }

      // Compare versionNames semver-style. If the caller is already at
      // or past the release tag, no update needed — this is the loop
      // breaker (the client's BuildConfig.VERSION_CODE is typically much
      // smaller than the derived versionCode we return below, so we
      // CANNOT rely on versionCode alone for the uptoDate check).
      if (callerVn && callerVn !== '?' && semverGte(callerVn, info.versionName)) {
        this.logger.log(
          `[ota] decision=uptoDate-gh caller=${callerVn} latest=${info.versionName} ` +
          `screen=${lookupScreenId || '-'} abi=${callerAbi || 'not-reported'} ` +
          `reason=caller-at-or-past-latest-published-tag`,
        );
        // An operator pushed a screen that is already current ("On latest —
        // push anyway"): nothing will ever be offered, so the push is done.
        if (deviceAuthenticated && forcedPendingScreenId && lookupScreenId === forcedPendingScreenId && lookupTenantId) {
          await this.clearPushAlreadyCurrent(lookupScreenId, lookupTenantId, forcedPendingAt,
            `caller=${callerVn} latest=${info.versionName}`);
        }
        return { uptoDate: true, latestVersionName: info.versionName };
      }

      // ── Signing-cutover gate (2026-08-03) ──────────────────────────
      // A pre-v1.1.0 `-debug` install can NEVER take this update: the
      // applicationId and the signing key both changed at v1.1.0, and
      // Android refuses either transition. Offering it anyway means a
      // ~6 MB download + failed install + ERROR report every 6h poll,
      // forever. Answer with needsManualReinstall instead — the
      // dashboard turns that into the reinstall-tour checklist.
      // Bootstrap calls are exempt at this line by construction
      // (isBootstrapCall handled the fresh-kiosk case above, and a
      // fresh install crosses no boundary — it is a NEW package).
      if (!isBootstrapCall && blockedBySigningCutover(callerVn, info.versionName)) {
        this.logger.warn(
          `[ota] decision=uptoDate-signing-cutover caller=${callerVn} ` +
          `target=v${info.versionName} screen=${lookupScreenId || '-'} ` +
          `tenant=${lookupTenantId || '-'} fp=${fpShort} — this screen needs a ` +
          `HANDS-ON reinstall (package id + signing key changed at v1.1.0; ` +
          `runbook apps/player/RELEASE_SIGNING.md)`,
        );
        return {
          uptoDate: true,
          needsManualReinstall: true,
          latestVersionName: info.versionName,
        };
      }

      // Return a versionCode strictly greater than the caller's so the
      // APK's own `latestVc <= BuildConfig.VERSION_CODE` gate clears
      // and it proceeds with the download (see OtaUpdateWorker.kt:91).
      // If the derived value is somehow smaller than the caller's —
      // e.g. someone hand-installed a dev build with versionCode 9999 —
      // bump it to caller+1 so they still update to the tag build.
      const derivedVc = Math.max(info.derivedVersionCode, callerVc + 1);
      // SHA-256 of the artifact, computed from the SAME authenticated
      // bytes our /apk/v/:vc proxy serves (private repo since 2026-08-01:
      // anonymous asset fetches 404, and unauthenticated hashing was
      // theatre anyway). Because the kiosk now downloads THROUGH that
      // proxy, this digest is exact transport integrity: the device
      // installs byte-for-byte what the server hashed, even if the
      // upstream asset is later swapped (the cache is immutable per
      // versionCode). Provenance is still the out-of-band pin below.
      //
      // Fail closed when the digest cannot be computed at all (release
      // missing, GH_TOKEN absent/expired, GitHub 5xx): the kiosk's Kotlin
      // verifier skips checking on an empty SHA, which would leave an
      // install-unverified-APK window.
      const sha256 = await shaViaProxyCache('player', info.derivedVersionCode);
      if (!sha256) {
        this.logger.warn(
          `[ota] decision=uptoDate-no-sha caller=${callerVn} target=v${info.versionName} ` +
          `abi=${callerAbi || 'not-reported'} ` +
          `reason=apk-bytes-unfetchable-for-sha (FAIL-CLOSED — check GH_TOKEN on Railway)`,
        );
        return { uptoDate: true };
      }

      // ── OTA-03/04/05 — the server's own opinion about these bytes ──────
      // URL scheme + host allowlist (evaluated against the UPSTREAM GitHub
      // asset URL — the provenance of the bytes — not the proxy URL we
      // advertise), anti-rollback floor, per-build quarantine, and the
      // out-of-band digest pin. Fail CLOSED and loud: returning uptoDate
      // holds the fleet on its current build, which is always safer than
      // installing bytes we decline to vouch for.
      const verdict = evaluateReleaseForFleet({
        versionName: info.versionName,
        apkUrl: info.apkUrl,
        computedSha: sha256,
      });
      if (!verdict.allowed) {
        this.logger.error(
          `[ota][security] decision=uptoDate-release-refused caller=${callerVn} ` +
          `target=v${info.versionName} screen=${lookupScreenId || '-'} ` +
          `reason=${verdict.reason} (FAIL-CLOSED — nothing advertised)`,
        );
        return { uptoDate: true };
      }

      // Advertise OUR versioned proxy, not GitHub. Three reasons, each
      // sufficient: (1) the repo is private — `browser_download_url` is a
      // 404 for the anonymous kiosk; (2) GitHub's CDN throttles sustained
      // anonymous downloads to a crawl (the 13-minute-APK bug, 2026-05-12);
      // (3) the proxy serves the exact bytes the sha256 above was computed
      // from. Built from the request's own Host — that is by definition the
      // `api_root` the device already validated against its native
      // HostAllowlist, so the download URL passes the same check. NOTE:
      // deliberately info.derivedVersionCode (the real release), not the
      // caller-bumped `derivedVc` — the proxy decodes vc → tag.
      const origin = apiOriginFromRequest(req);
      // P0-5 (2026-09-02): stamp the screen onto the download URL so
      // `/apk/v/:vc` — the one OTA request that carries no identity at all,
      // because every shipped downloader opens a bare HttpURLConnection —
      // can say WHICH screen it served and by which path. TELEMETRY ONLY;
      // read download-tag.ts before giving it any other job. Appended last
      // so a null tag leaves the URL byte-identical to before.
      const downloadTag = signDownloadTag(lookupScreenId, info.derivedVersionCode);
      const advertisedApkUrl = origin
        ? `${origin}/api/v1/player/apk/v/${info.derivedVersionCode}`
          + (downloadTag ? `?${DOWNLOAD_TAG_PARAM}=${encodeURIComponent(downloadTag)}` : '')
        : info.apkUrl;

      if (trackOffer && lookupScreenId && lookupTenantId) {
        await this.recordPushOffer(lookupScreenId, lookupTenantId, forcedPendingAt, {
          versionName: info.versionName,
          versionCode: info.derivedVersionCode,
        });
      }
      this.logger.log(
        `[ota] decision=install-gh caller=${callerVn} target=v${info.versionName} ` +
        `screen=${lookupScreenId || '-'} abi=${callerAbi || 'not-reported'} ` +
        `url=${advertisedApkUrl.slice(0, 80)} sha=${sha256.slice(0, 12)} ` +
        `provenance=${verdict.pinned ? 'sha-pinned' : 'UNPINNED-transport-integrity-only'}`,
      );
      return {
        latest: {
          versionCode: derivedVc,
          versionName: info.versionName,
          apkUrl: advertisedApkUrl,
          sha256,
          forced: false,
        },
      };
    } catch (e: any) {
      this.logger.warn(`GitHub OTA lookup failed, reporting uptoDate: ${e?.message}`);
      return { uptoDate: true, ...COULD_NOT_CHECK };
    }
  }

  /**
   * GET /api/v1/player/latest-version
   *
   * Returns the latest published player APK version so the dashboard
   * can show "Current vX.X.X · Latest vY.Y.Y" + a Push button on each
   * screen card. Resolves from the same source as /update-check
   * (env-pin first, GitHub Releases second). Admin-callable.
   *
   * player-008 fix: previously this endpoint was unauthenticated and
   * unthrottled. Anonymous callers could (a) enumerate the upstream
   * GitHub release URL and SHA, leaking the exact APK build chain, and
   * (b) DoS the GitHub Releases API by churning the cache through the
   * server. Gate behind JwtAuthGuard + RbacGuard (admin roles only —
   * the dashboard's "current vs latest" chip is the only legitimate
   * caller) and add a throttle that matches /update-check's pattern.
   *
   * When the newest version cannot be named, the nulls stay as they were and
   * `couldNotCheck: true` is added, so the dashboard never words it as "up to
   * date". Why and since when go to a super admin only, and from the first
   * failed read (the last good list may still be naming the version): nobody
   * else can act on this server's release list.
   */
  @Get('latest-version')
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
  )
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async getLatestVersion(@Req() req?: ExpressReq & { user?: { role?: string } }) {
    // 2026-05-15 — the PLAYER_APK_* env-var override was removed here
    // too (see /update-check). The latest version is whatever the
    // newest player-v* GitHub Release is — single source of truth.
    // 2026-09-01 (operator: "if the player is on the latest version but the
    // manager is not, there is no way to push the updated manager") — the
    // dashboard's push button graded ONLY the Player version, so a screen on
    // the current Player with a stale Manager showed "On latest" and a
    // disabled button. Carry the latest Manager version alongside so the
    // menu can grade both. Best-effort and independent: a Manager lookup
    // failure never hides the Player answer (null = unknown, never "stale").
    const manager = await this.latestManagerVersionBestEffort('/latest-version');
    const forOwner = () => (req?.user?.role === AppRole.SUPER_ADMIN ? ownerDetail(updateListStatus()) : {});
    try {
      const info = await resolveLatestReleaseInfo();
      if (info) {
        return {
          versionName: info.versionName,
          versionCode: info.derivedVersionCode,
          source: 'github',
          ...manager,
          ...forOwner(),
        };
      }
    } catch (e: any) {
      this.logger.warn(`/latest-version GitHub lookup failed: ${e?.message}`);
    }
    return {
      versionName: null,
      versionCode: null,
      source: 'unknown',
      ...manager,
      ...COULD_NOT_CHECK,
      ...forOwner(),
    };
  }

  /**
   * Latest published Manager APK version, for the dashboard's per-screen
   * "current vs latest" grading of the companion (see /latest-version).
   * Resolves from the same source as /manager-update-check. Never throws;
   * unknown is `null` on both fields so a caller can only ever grade
   * "stale" against a real version.
   */
  private async latestManagerVersionBestEffort(
    route: string,
  ): Promise<{ managerVersionName: string | null; managerVersionCode: number | null }> {
    try {
      const info = await resolveLatestManagerReleaseInfo();
      if (info?.versionName) {
        return {
          managerVersionName: info.versionName,
          managerVersionCode: info.derivedVersionCode ?? null,
        };
      }
    } catch (e: any) {
      this.logger.warn(`${route} Manager GitHub lookup failed: ${e?.message}`);
    }
    return { managerVersionName: null, managerVersionCode: null };
  }

  /**
   * GET /api/v1/player/latest-version-public
   *
   * 2026-05-04 — operator: "why doesnt it know that there is an update
   * pending to go to .44?". Cause: paired kiosks were calling
   * /latest-version (above) which is admin-auth-gated. A device token
   * isn't an admin token, so the fetch failed with 401, `latestApkVersion`
   * stayed null on the splash, and the "Update available" banner never
   * rendered.
   *
   * This route is the public-safe twin: returns ONLY versionName +
   * versionCode (NO apkUrl, NO commit SHA, NO release notes — the
   * security concern from player-008 was leaking the exact build
   * chain. Just the version digits is fine to expose anonymously —
   * any visitor to github.com/gschiemann/EDUCMS/releases sees the
   * same numbers).
   *
   * Throttled aggressively (30/min/IP) to prevent GitHub-API DoS via
   * cache churn. Kiosk's natural call rate is ~1/min so well under.
   */
  @Get('latest-version-public')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async getLatestVersionPublic() {
    // 2026-05-15 — PLAYER_APK_* env-var override removed (see
    // /update-check). Latest = newest player-v* GitHub Release.
    // Version digits only, for both APKs (the Manager digits are as public
    // as the Player's — same Releases page). The kiosk splash uses the
    // Manager pair to say "companion update available" honestly.
    const manager = await this.latestManagerVersionBestEffort('/latest-version-public');
    try {
      const info = await resolveLatestReleaseInfo();
      if (info) {
        return {
          versionName: info.versionName,
          versionCode: info.derivedVersionCode,
          ...manager,
        };
      }
    } catch (e: any) {
      this.logger.warn(`/latest-version-public GitHub lookup failed: ${e?.message}`);
    }
    return { versionName: null, versionCode: null, ...manager };
  }

  /**
   * GET /api/v1/player/manager-apk/latest
   *
   * Returns the URL of the latest published Manager APK as a 302
   * redirect (or pipes it through if no env override).
   *
   * Used by Player's first-launch ManagerBootstrap path so a single
   * "Download Player APK" trip from the dashboard installs both
   * Player AND Manager. Player downloads itself first (the operator's
   * sideload), then on first launch fetches Manager from this URL
   * and installs it (silently if signage hardware grants
   * INSTALL_PACKAGES, with one prompt otherwise).
   *
   * Same caching semantics as /apk/latest — the resolved release URL
   * is cached 5 min in-memory to keep us under GitHub's anonymous
   * 60 req/hr limit.
   */
  @Get('manager-apk/latest')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async redirectToLatestManagerApk(@Res() res: Response) {
    try {
      // 302 to OUR versioned proxy (relative, so it stays on whatever
      // host the caller reached us at). The old redirect went straight to
      // `browser_download_url`, which is a 404 for anonymous callers now
      // that the repo is private — and was CDN-throttled even before.
      const info = await resolveLatestManagerReleaseInfo();
      if (info?.derivedVersionCode) {
        res.redirect(302, `/api/v1/player/manager-apk/v/${info.derivedVersionCode}`);
        return;
      }
    } catch (e: any) {
      this.logger.warn(`GitHub manager release lookup failed: ${e?.message}`);
    }
    res.status(404).json({
      error: 'No Manager APK is published yet. Tag a manager-v* GitHub Release.',
    });
  }

  /**
   * POST /api/v1/player/manager-update-check
   *
   * Manager's self-upgrade endpoint. Mirrors /update-check but for the
   * Manager APK itself (com.educms.manager). The Manager's
   * ManagerSelfUpdateWorker polls this every 30 min so it keeps itself
   * current without sideloading.
   *
   * Operator (2026-04-28): 'i dont want to side load any fucking
   * thing after this next build'. This endpoint + the worker is what
   * makes that promise possible. Once Manager v1.0.2 is sideloaded,
   * every subsequent Manager release auto-installs silently.
   *
   * ── RETIRED BEHIND ONE SWITCH (2026-11-08, one release unit) ───────────
   * "No flag-gating" was the defect: a `manager-v*` tag reached every panel
   * within 30 minutes, outside every gate the Player's ladder applies. The
   * Manager now ships INSIDE the Player APK and is installed by the Player
   * (ManagerBootstrap) only when the bundled versionCode is newer, so it
   * inherits the field window, the tracked push, the canary and the fleet
   * rules per screen and per class. This route answers every Manager
   * `{ uptoDate: true, installVia: 'player' }` — which 1.0.24's worker reads
   * as "no `latest` → up to date" and exits before any fetch — unless
   * `MANAGER_SELF_UPDATE_LEGACY_LANE=on` re-opens the old lane exactly as it
   * was (manager-update-lane.ts). The version persist below stays: it is how
   * a 1.0.24 that has not yet taken a unified Player keeps its chip honest.
   */
  @Post('manager-update-check')
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  async managerUpdateCheck(@Body() body: UpdateCheckBody, @Req() req?: ExpressReq) {
    const callerVn = String(body?.versionName || '').trim().slice(0, 64) || '?'; // as sent: comparisons and the log
    const callerVc = Number(body?.versionCode) || 0;
    const fp = (body?.fingerprint || '').trim();
    const fpShort = fp ? fp.slice(0, 10) : 'no-fp';
    const callerAbi = String(body?.abi || '').trim().toLowerCase();

    // Persist the reported Manager version to the screen row so the
    // dashboard's chip stays in sync. Best-effort.
    const managerVersion = reportedVersionName(body?.versionName);
    if (fp && managerVersion) {
      this.prisma.client.screen
        .updateMany({
          where: { deviceFingerprint: fp },
          data: {
            managerVersion,
            managerVersionAt: new Date(),
          } as any,
        })
        .catch(() => { /* swallow */ });
    }

    if (managerLaneMode() === 'player') {
      this.logger.log(
        `[mgr-ota] decision=uptoDate-install-via-player caller=${callerVn} vc=${callerVc} fp=${fpShort} ` +
        `reason=self-update-lane-retired (the Player carries and installs the Manager)`,
      );
      return installViaPlayerAnswer();
    }
    this.logger.warn(
      `[mgr-ota] LEGACY GitHub lane is ON (MANAGER_SELF_UPDATE_LEGACY_LANE=on) — a manager-v* release ` +
      `reaches every Manager that asks, outside the Player's ladder. caller=${callerVn} fp=${fpShort}`,
    );

    // FLT-04 (2026-11-21) — the re-opened lane is held during an alert too,
    // exactly like the Player's (ota-emergency-hold.ts). Fail-closed.
    const mgrHold = await this.managerLaneEmergencyHold(fp);
    if (mgrHold.held) {
      const unit = mgrHold.unitScreenId
        ? ` unit-screen=${mgrHold.unitScreenId}`
        : '';
      this.logger.warn(
        `[mgr-ota] decision=uptoDate-held-for-emergency caller=${callerVn} fp=${fpShort} ` +
          `source=${mgrHold.source}${unit}`,
      );
      return heldForEmergencyAnswer();
    }

    try {
      const info = await resolveLatestManagerReleaseInfo(callerAbi);
      if (!info) {
        this.logger.warn(
          `[mgr-ota] decision=uptoDate-no-release caller=${callerVn} fp=${fpShort} ` +
          `reason=resolveLatestManagerReleaseInfo-returned-null`,
        );
        return { uptoDate: true };
      }

      // Compare versionNames semver-style. If the caller is already
      // at-or-past, no update needed. Same loop-breaker the Player
      // /update-check uses.
      if (callerVn && callerVn !== '?' && semverGte(callerVn, info.versionName)) {
        this.logger.log(
          `[mgr-ota] decision=uptoDate caller=${callerVn} latest=${info.versionName} fp=${fpShort}`,
        );
        return { uptoDate: true, latestVersionName: info.versionName };
      }

      // Signing-cutover gate — same boundary as the Player path. A
      // `-debug` Manager (com.educms.manager.debug, compromised key) can
      // never install a release-signed manager-v1.1.0+; don't make it
      // download-and-fail every 30 min. No bootstrap exemption here: a
      // fresh kiosk gets its Manager from the bundled asset or
      // /manager-apk/latest, never from this self-update endpoint.
      if (blockedBySigningCutover(callerVn, info.versionName)) {
        this.logger.warn(
          `[mgr-ota] decision=uptoDate-signing-cutover caller=${callerVn} ` +
          `target=v${info.versionName} fp=${fpShort} — hands-on reinstall required`,
        );
        return {
          uptoDate: true,
          needsManualReinstall: true,
          latestVersionName: info.versionName,
        };
      }

      const derivedVc = Math.max(info.derivedVersionCode, callerVc + 1);
      // SHA from the authenticated proxy-cache bytes — same rationale as
      // /update-check (private repo; exact transport integrity). FAIL
      // CLOSED on empty.
      const sha256 = await shaViaProxyCache('manager', info.derivedVersionCode);
      if (!sha256) {
        this.logger.warn(
          `[mgr-ota] decision=uptoDate-no-sha caller=${callerVn} target=v${info.versionName} ` +
          `reason=apk-bytes-unfetchable-for-sha (FAIL-CLOSED — check GH_TOKEN on Railway)`,
        );
        return { uptoDate: true };
      }
      // Full policy gate — parity with the Player path (2026-08-03). The
      // Manager APK is the component that INSTALLS the Player, so it gets
      // the URL allowlist AND the floor / quarantine / pin checks, not
      // just the URL check it had before. Evaluated against the UPSTREAM
      // GitHub asset URL (provenance), not the proxy URL we advertise.
      const verdict = evaluateManagerReleaseForFleet({
        versionName: info.versionName,
        apkUrl: info.apkUrl,
        computedSha: sha256,
      });
      if (!verdict.allowed) {
        this.logger.error(
          `[mgr-ota][security] decision=uptoDate-release-refused caller=${callerVn} ` +
          `target=v${info.versionName} fp=${fpShort} reason=${verdict.reason} (FAIL-CLOSED)`,
        );
        return { uptoDate: true };
      }
      const origin = apiOriginFromRequest(req);
      const advertisedApkUrl = origin
        ? `${origin}/api/v1/player/manager-apk/v/${info.derivedVersionCode}`
        : info.apkUrl;
      this.logger.log(
        `[mgr-ota] decision=install caller=${callerVn} target=v${info.versionName} fp=${fpShort} ` +
        `url=${advertisedApkUrl.slice(0, 80)} sha=${sha256.slice(0, 12)} ` +
        `provenance=${verdict.pinned ? 'sha-pinned' : 'UNPINNED-transport-integrity-only'}`,
      );
      return {
        latest: {
          versionCode: derivedVc,
          versionName: info.versionName,
          apkUrl: advertisedApkUrl,
          sha256,
          forced: false,
        },
      };
    } catch (e: any) {
      this.logger.warn(`[mgr-ota] lookup failed: ${e?.message}`);
      return { uptoDate: true };
    }
  }

  /** Private field download capability minted only by an authenticated exact-screen offer. */
  @Get('field-apk/:sha')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async streamFieldApk(@Param('sha') sha: string,@Req() req: ExpressReq,@Res() res: Response): Promise<void> {
    const release=configuredFieldRelease();
    const ticket=release && sha===release.sha256 ? verifyFieldTicket(req.query?.ticket,release) : null;
    if(!release || !ticket) throw new NotFoundException({code:'PLAYER_FIELD_APK_UNAVAILABLE'});
    const screen=await this.prisma.client.screen.findFirst({where:{id:ticket.screenId,tenantId:ticket.tenantId,status:{not:'REVOKED'}},select:{id:true}});
    if(!screen) throw new NotFoundException({code:'PLAYER_FIELD_APK_UNAVAILABLE'});
    try {
      const bytes=await verifiedFieldBytes(release);
      res.setHeader('Cache-Control','no-store');
      res.setHeader('Content-Type','application/vnd.android.package-archive');
      res.setHeader('Content-Length',String(bytes.length));
      res.setHeader('Content-Disposition',`attachment; filename="venue-os-player-${release.versionName}.apk"`);
      this.logger.log(`[ota] private-field-download screen=${ticket.screenId} sha=${sha.slice(0,12)}`);
      res.end(bytes);
    } catch {throw new NotFoundException({code:'PLAYER_FIELD_APK_UNAVAILABLE'});}
  }

  @Get('apk/latest')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async redirectToLatestApk(@Res() res: Response) {
    // Self-healing: prefer an explicit PLAYER_APK_URL override, else
    // auto-track the latest release. When PLAYER_APK_URL is unset we
    // resolve the newest player-v* release and 302 to the FAST Railway
    // proxy (/apk/v/:vc — uncapped egress), NOT GitHub's CDN which
    // throttles unauthenticated downloads to a crawl. This keeps the
    // 'Download APK' button current with zero env config — nothing to
    // set, nothing to go stale on each release. Cached 5 min.
    const explicit = process.env.PLAYER_APK_URL;
    if (explicit) {
      // OTA-04: this 302'd to the env value VERBATIM — no scheme check, no
      // host check. A mis-set (or maliciously set) variable pointed every
      // operator clicking "Download Player APK" at an arbitrary host over
      // plain http. Allow a same-origin relative path (that is the
      // documented `/api/v1/player/apk/v/:vc` self-proxy form) and
      // otherwise require an allowlisted https host.
      const isRelative = explicit.startsWith('/');
      if (isRelative || isAllowedApkUrl(explicit)) {
        res.redirect(302, explicit);
        return;
      }
      this.logger.error(
        `[ota][security] PLAYER_APK_URL is not an allowlisted https URL — ignoring it ` +
        `and falling back to the resolved GitHub release. Fix the env var or add its ` +
        `host to PLAYER_APK_HOST_ALLOWLIST.`,
      );
    }

    try {
      const info = await resolveLatestReleaseInfo();
      if (info?.derivedVersionCode) {
        res.redirect(302, `/api/v1/player/apk/v/${info.derivedVersionCode}`);
        return;
      }
    } catch (e: any) {
      this.logger.warn(`GitHub release lookup failed: ${e?.message}`);
    }

    // Artifact fallback — if no Releases exist yet, serve the most
    // recent successful workflow artifact directly. Requires GH_TOKEN
    // env on Railway (same token scope the release lookup uses).
    // Unlike Releases (public), artifacts require auth even for public
    // repos, so we proxy the bytes through the server. Cached so we
    // don't re-download on every hit.
    try {
      const proxied = await serveLatestArtifactApk(res);
      if (proxied) return;
    } catch (e: any) {
      this.logger.warn(`Artifact proxy failed: ${e?.message}`);
    }

    res.status(503).json({
      error: true,
      message:
        'No player APK is published yet. Tag a GitHub Release on gschiemann/EDUCMS with the built APK attached, or set PLAYER_APK_URL on Railway, or set GH_TOKEN so we can proxy the latest CI artifact.',
    });
  }

  /**
   * P0-5 (efficiency audit 2026-09-02) — send the caller to object storage
   * instead of piping ~2 MB out of the Railway container, when and only when
   * an immutable object exists whose recorded digest matches the digest THIS
   * server vouches for.
   *
   * Returns true when it has answered the request (302 sent). Returns false
   * to mean "fall through to the byte proxy below" — every uncertainty lands
   * here, so the behaviour with no bucket, an un-uploaded release, an
   * unreachable Supabase, or the kill switch thrown is exactly today's.
   *
   * The log line is the point of the `served=` field: the lead can watch the
   * fleet flip from proxy to redirect in production with
   * `grep 'apk-delivery'`, see the reason for anything that did not, and —
   * via the signed tag `/update-check` stamped onto the advertised URL —
   * which screen it was. `screen=-` means the caller carried no tag: the
   * dashboard's own "Download Player APK", a Manager download (the Manager
   * check does not resolve a screen id and is not worth a DB read to), or
   * any direct hit.
   */
  private async tryStorageRedirect(
    kind: ApkKind,
    vc: number,
    res: Response,
    req?: ExpressReq,
  ): Promise<boolean> {
    const screen = verifyDownloadTag(req?.query?.[DOWNLOAD_TAG_PARAM], vc) || '-';
    let delivery: ApkDelivery;
    try {
      delivery = await resolveApkDelivery({
        kind,
        versionCode: vc,
        expectedSha: () => expectedShaForArtifact(kind, vc),
        redis: this.redisService.publisher,
        logger: this.logger,
      });
    } catch (e: unknown) {
      // A bug in the probe must never take down APK delivery.
      const message = e instanceof Error ? e.message : String(e);
      this.logger.warn(
        `[ota][apk-delivery] served=proxy kind=${kind} vc=${vc} screen=${screen} `
        + `reason=probe-threw (${message})`,
      );
      return false;
    }
    if (delivery.mode !== 'redirect' || !delivery.url) {
      this.logger.log(
        `[ota][apk-delivery] served=proxy kind=${kind} vc=${vc} screen=${screen} `
        + `reason=${delivery.reason}`,
      );
      return false;
    }
    // NEVER log delivery.url — it carries the signed-URL token. Host only.
    this.logger.log(
      `[ota][apk-delivery] served=redirect kind=${kind} vc=${vc} screen=${screen} `
      + `reason=${delivery.reason} host=${safeHost(delivery.url)}`,
    );
    // no-store on the 302 ITSELF (not on the object, which is immutable and
    // year-cacheable): the decision can change inside five minutes — an
    // object is backfilled, the kill switch is thrown, a digest stops
    // matching — and a cached 302 would outlive the decision that produced it.
    res.setHeader('Cache-Control', 'no-store');
    res.redirect(302, delivery.url);
    return true;
  }

  // ─── Versioned APK proxy — fast fiber-egress alternative to GitHub Releases ───
  //
  // Operator (2026-05-12): "the download is crawling, that's a bug somewhere
  // in your workflow, this is a tiny file i download in 2 seconds"
  //
  // Diagnosis: GitHub Releases' object-storage CDN
  // (objects.githubusercontent.com) rate-limits sustained unauthenticated
  // downloads. On The Den's last upgrade we measured a fast burst then a
  // 1.7 KB/s sustained throttle — a 12 MB APK took 13 minutes when the
  // kiosk's fiber could have done it in <1s.
  //
  // Fix: kiosks now download the APK FROM RAILWAY at /api/v1/player/apk/v/:vc.
  // Railway's egress is uncapped on its standard plan. The first fetch
  // for a given versionCode pulls the asset from GitHub (using the
  // GH_TOKEN env so it's an *authenticated* download — those don't
  // throttle) into an in-memory cache, then every subsequent kiosk
  // request streams from cache at full speed.
  //
  // Set PLAYER_APK_URL on Railway to point at this endpoint instead of
  // the GitHub Releases URL: e.g.
  //   PLAYER_APK_URL=https://api-production-39a1.up.railway.app/api/v1/player/apk/v/10054
  // Kiosks will get the bytes through Railway from the moment that env
  // var changes; no APK reissue needed.
  @Get('apk/v/:vc')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  async streamApkByVersionCode(
    @Param('vc') vcParam: string,
    @Res() res: Response,
    @Req() req?: ExpressReq,
  ): Promise<void> {
    const vc = parseInt(vcParam, 10);
    if (!Number.isFinite(vc) || vc <= 0) {
      throw new NotFoundException({ code: 'PLAYER_OTA_INVALID_VERSION_CODE', message: `Invalid versionCode: ${vcParam}` });
    }
    if (await this.tryStorageRedirect('player', vc, res, req)) return;
    try {
      const buf = await ensureApkInCache('player', vc);
      if (!buf) {
        throw new NotFoundException({
          code: 'PLAYER_OTA_APK_NOT_FOUND',
          message: `Player APK v${vc} not found. Either no GitHub release exists with that ` +
          `versionCode-derived tag, or GH_TOKEN is missing on Railway.`,
        });
      }
      res.setHeader('Content-Type', 'application/vnd.android.package-archive');
      res.setHeader('Content-Length', String(buf.length));
      // 2026-05-26 — operator: "the apk downloads as edu cms player
      // from settings, that should say VenueOS Player". The legacy
      // filename was a holdover from the EDU CMS rebrand era. Only
      // the OPERATOR-FACING download filename changes here — the
      // GitHub release asset name (line 859) + artifact name (line
      // 912) + Android UA regex in screens.controller.ts stay
      // untouched because they're coordinated with CI + the Kotlin
      // UA emit and renaming them without that coordination would
      // break OTA for the existing fleet.
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="venue-os-player-vc${vc}.apk"`,
      );
      // 24h cache is fine — content is immutable per versionCode.
      res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
      res.end(buf);
    } catch (e: any) {
      if (e instanceof NotFoundException) throw e;
      this.logger.error(`APK proxy v${vc} failed: ${e?.message}`, e?.stack);
      throw new NotFoundException({ code: 'PLAYER_OTA_APK_PROXY_FAILED', message: `APK proxy failed: ${e?.message}` });
    }
  }

  /**
   * GET /api/v1/player/manager-apk/v/:vc — the Manager twin of
   * /apk/v/:vc. Added 2026-08-03: Manager self-update and the
   * /manager-apk/latest bootstrap redirect both used to hand out
   * `browser_download_url`, which anonymous kiosks cannot fetch from a
   * private repo (and which GitHub's CDN throttles regardless). Same
   * authenticated-fetch + in-memory LRU as the Player proxy.
   */
  @Get('manager-apk/v/:vc')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  async streamManagerApkByVersionCode(
    @Param('vc') vcParam: string,
    @Res() res: Response,
    @Req() req?: ExpressReq,
  ): Promise<void> {
    const vc = parseInt(vcParam, 10);
    if (!Number.isFinite(vc) || vc <= 0) {
      throw new NotFoundException({ code: 'PLAYER_OTA_INVALID_VERSION_CODE', message: `Invalid versionCode: ${vcParam}` });
    }
    if (await this.tryStorageRedirect('manager', vc, res, req)) return;
    try {
      const buf = await ensureApkInCache('manager', vc);
      if (!buf) {
        throw new NotFoundException({
          code: 'PLAYER_OTA_MANAGER_APK_NOT_FOUND',
          message: `Manager APK v${vc} not found. Either no GitHub release exists with that ` +
          `versionCode-derived tag, or GH_TOKEN is missing on Railway.`,
        });
      }
      res.setHeader('Content-Type', 'application/vnd.android.package-archive');
      res.setHeader('Content-Length', String(buf.length));
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="venue-os-manager-vc${vc}.apk"`,
      );
      res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
      res.end(buf);
    } catch (e: any) {
      if (e instanceof NotFoundException) throw e;
      this.logger.error(`Manager APK proxy v${vc} failed: ${e?.message}`, e?.stack);
      throw new NotFoundException({ code: 'PLAYER_OTA_APK_PROXY_FAILED', message: `Manager APK proxy failed: ${e?.message}` });
    }
  }
}

/**
 * The public origin the caller reached this API at — `https://<host>` from
 * the request's own Host header. That host IS the device's `api_root` (the
 * OTA worker POSTs update-check to it), so a download URL built on it is
 * guaranteed to pass the device's native HostAllowlist. Behind Railway,
 * `req.protocol` honors X-Forwarded-Proto via the app's trust-proxy
 * setting; anything non-http is coerced to https (the device refuses plain
 * http anyway, except its compiled-in loopback dev exemption).
 */
/**
 * Host only — an artifact URL can carry a query signature, and a log line is
 * the wrong place for one. Same rule as release-policy's `safeHostForLog`.
 */
function safeHost(rawUrl: string): string {
  try {
    return new URL(rawUrl).host || 'unparseable';
  } catch {
    return 'unparseable';
  }
}

/** Why the release list cannot be read, for the owner: the problem, since when, and the last version known. */
function ownerDetail(status: UpdateListStatus | null) {
  if (status?.state !== 'unknown') return {};
  const iso = (ms: number | null | undefined) => (ms ? new Date(ms).toISOString() : null);
  return {
    updateList: {
      problem: status.problem,
      since: iso(status.since),
      lastKnownVersion: status.lastKnown?.versionName ?? null,
      lastKnownAt: iso(status.lastKnown?.at),
    },
  };
}

function apiOriginFromRequest(req?: ExpressReq): string | null {
  try {
    const host = req?.get?.('host');
    if (!host) return null;
    const proto = req?.protocol === 'http' ? 'http' : 'https';
    return `${proto}://${host}`;
  } catch {
    return null;
  }
}

// ─── APK byte cache (process-local, in-memory) ───
// Keyed by `${kind}:${versionCode}` — the same cache serves the Player
// AND Manager proxies plus the sha computation, so each artifact is
// fetched from GitHub exactly once per process. First fetch
// authenticates against the GitHub API (mandatory since the repo went
// private on 2026-08-01, and rate-limit-free as a bonus); future
// requests serve from cache. APKs are immutable per versionCode so the
// cache never goes stale.
//
// Memory ceiling: 5 entries max (LRU eviction). Each APK is 4–12 MB,
// so worst case ~60 MB resident — well within Railway's container.
type ApkKind = 'player' | 'manager';
interface VersionedApkCache {
  key: string;
  buf: Buffer;
  fetchedAt: number;
}
const versionedApkCache = new Map<string, VersionedApkCache>();
const VERSIONED_APK_CACHE_LIMIT = 5;

/**
 * The tagged-Release asset to serve for one (kind, versionName). Every
 * release cut before the 2026-11-08 rebrand carries `edu-cms-<kind>-v….apk`
 * and keeps that name forever; new releases carry `venueos-<kind>-v….apk`.
 * Prefer the new exact name, then the legacy exact name, then any non-x86
 * `.apk` (current releases attach exactly ONE universal APK) — so a renamed
 * asset degrades to "still serveable" instead of a fleet-wide 404. The name
 * only CHOOSES the asset; the bytes are still digest-checked downstream.
 */
export function pickReleaseApkAssetByName<T extends { name: string }>(
  assets: T[],
  kind: StorageApkKind,
  versionName: string,
): T | undefined {
  const preferred = apkAssetName(kind, versionName);
  const legacy = legacyApkAssetName(kind, versionName);
  return (
    assets.find((a) => a.name === preferred) ||
    assets.find((a) => a.name === legacy) ||
    assets.find((a) => a.name.toLowerCase().endsWith('.apk') && !a.name.toLowerCase().includes('x86') &&
      (kind === 'manager' ? isManagerAssetName(a.name) : !isManagerAssetName(a.name)))
  );
}

/**
 * CI workflow-artifact names, in query order: the new name first, then the
 * pre-rebrand name every run before 2026-11-08 uploaded (field candidates
 * up to and including 1.1.65-field.1, CI 42446385225, carry the old one).
 */
export const PLAYER_APK_ARTIFACT_NAMES = ['venueos-player-apk', 'edu-cms-player-apk'] as const;

/**
 * The release that carries one version's APK: its own tag, or for a Manager
 * above 1.0.24 the player-v* release it ships in (one release unit,
 * 2026-11-08). Drafts are not published.
 */
function releaseCarrying(releases: Release[], kind: ApkKind, versionName: string): Release | undefined {
  const published = releases.filter((r) => !r.draft);
  const own = published.find((r) => r.tag_name === `${kind}-v${versionName}`);
  if (own && pickReleaseApkAssetByName(own.assets ?? [], kind, versionName)) return own;
  if (kind === 'player') return undefined;
  return published.find(
    (r) => (r.tag_name ?? '').startsWith('player-v') &&
      (r.assets ?? []).some((a) => isManagerAssetName(a.name) && managerVersionFromAssetName(a.name) === versionName),
  );
}

/**
 * The tag to download one version from, or null when no published release
 * carries it. Answered from the lists this server holds; a version in none of
 * them costs at most one read of each list, and every read is shared and
 * remembered (release-list.ts), whatever is asked for and however often.
 */
async function publishedTag(kind: ApkKind, versionName: string): Promise<string | null> {
  const lists = [
    async () => heldReleases(), // at any age: a published version keeps its file
    async () => (await readReleaseList())?.releases ?? [],
    readAllReleases, // older than the newest thirty
  ];
  for (const read of lists) {
    const tag = releaseCarrying(await read().catch(() => []), kind, versionName)?.tag_name;
    if (tag) return tag;
  }
  return null;
}

// ─── What a download may cost ───
// The versioned routes answer anyone: the downloaders on the screens send no
// credential. The GitHub allowance behind them also feeds the update check, so
// a download asks GitHub only for a version that is published, one download at
// a time per version, not again for a minute or more after it failed, and for
// versions other than the newest at most OLDER_APK_DOWNLOADS_PER_HOUR times in
// all. No screen is offered an older version: one is asked for by hand, or by
// a screen that took its offer just before a new release.
const apkDownloads = new Map<string, Promise<Buffer | null>>();
const apkRetryAt = new Map<string, number>(); // published versions only
const APK_RETRY_MS = 60 * 1000;
const APK_DOWNLOAD_LIMIT_MS = 10 * 60 * 1000;
const OLDER_APK_DOWNLOADS_PER_HOUR = 10;
let olderApkDownloads: number[] = [];

function olderDownloadAllowed(now: number): boolean {
  olderApkDownloads = olderApkDownloads.filter((at) => now - at < 60 * 60 * 1000);
  if (olderApkDownloads.length >= OLDER_APK_DOWNLOADS_PER_HOUR) return false;
  olderApkDownloads.push(now);
  return true;
}

async function isNewestVersion(kind: ApkKind, vc: number): Promise<boolean> {
  const newest = kind === 'player' ? resolveLatestReleaseInfo() : resolveLatestManagerReleaseInfo();
  return (await newest.catch(() => null))?.derivedVersionCode === vc;
}

async function ensureApkInCache(kind: ApkKind, vc: number): Promise<Buffer | null> {
  const key = `${kind}:${vc}`;
  const hit = versionedApkCache.get(key);
  if (hit) {
    // LRU bump — re-insert so it's most-recently-used.
    versionedApkCache.delete(key);
    versionedApkCache.set(key, hit);
    return hit.buf;
  }
  let download = apkDownloads.get(key);
  if (!download) {
    // The limit ends the wait as well as the request: every check that needs
    // this file's digest waits on this one promise (see boundedBy).
    const signal = AbortSignal.timeout(APK_DOWNLOAD_LIMIT_MS);
    download = boundedBy(downloadReleaseApk(kind, vc, signal), signal).finally(() => apkDownloads.delete(key));
    apkDownloads.set(key, download);
  }
  return download;
}

/** Null when no published release carries the version, or GitHub is not to be asked for it (again) yet. */
async function downloadReleaseApk(kind: ApkKind, vc: number, signal: AbortSignal): Promise<Buffer | null> {
  const key = `${kind}:${vc}`;
  const versionName = deriveVersionNameFromCode(vc);
  const tag = await publishedTag(kind, versionName);
  if (!tag) return null;
  if (Date.now() < (apkRetryAt.get(key) ?? 0)) return null;
  if (!(await isNewestVersion(kind, vc)) && !olderDownloadAllowed(Date.now())) return null;

  apkRetryAt.set(key, Date.now() + APK_RETRY_MS); // until the bytes are here
  const refused = async (resp: globalThis.Response): Promise<null> => {
    apkRetryAt.set(key, Date.now() + (await retryDelayMs(resp)));
    resolveLogger.warn(`[ota] apk download failed: ${tag} HTTP ${resp.status}`);
    return null;
  };

  // 1) Resolve tag → asset id. Asked for again rather than kept from the list:
  // a file attached anew has a new id.
  type ReleaseAsset = { id: number; name: string; size: number; url: string };
  const relResp = await fetch(
    `https://api.github.com/repos/${releaseRepo()}/releases/tags/${tag}`,
    { headers: githubApiHeaders(), signal },
  );
  if (!relResp.ok) return refused(relResp);
  const release = (await relResp.json()) as { assets?: ReleaseAsset[] };
  // New exact name, then the legacy exact name, then any non-x86 .apk of the
  // same kind: a Player lookup never falls back onto the Manager asset that
  // now rides the same release (one release unit, 2026-11-08).
  const asset = pickReleaseApkAssetByName(release.assets || [], kind, versionName);
  if (!asset) return null;

  // 2) Fetch asset bytes. The `url` field on the asset returns metadata
  // by default; setting Accept: application/octet-stream gets the
  // binary. With token, this is the AUTHENTICATED path — no throttle.
  const dlResp = await fetch(asset.url, {
    headers: githubApiHeaders('application/octet-stream'),
    redirect: 'follow',
    signal,
  });
  if (!dlResp.ok) return refused(dlResp);
  const buf = Buffer.from(await dlResp.arrayBuffer());
  apkRetryAt.delete(key);

  // LRU eviction.
  while (versionedApkCache.size >= VERSIONED_APK_CACHE_LIMIT) {
    const oldestKey = versionedApkCache.keys().next().value as string | undefined;
    if (oldestKey == null) break;
    versionedApkCache.delete(oldestKey);
  }
  versionedApkCache.set(key, { key, buf, fetchedAt: Date.now() });
  // Silence the unused Readable warning if streaming isn't used.
  void Readable;
  return buf;
}

// SHA-256 per artifact, computed from the proxy-cache bytes — i.e. the
// exact bytes a kiosk downloading through /apk/v/:vc will receive.
// Immutable per versionCode, so entries never expire. Tiny (64 hex chars
// per release), so no eviction needed.
const apkShaCache = new Map<string, string>();
async function shaViaProxyCache(kind: ApkKind, vc: number): Promise<string> {
  if (!Number.isFinite(vc) || vc <= 0) return '';
  const key = `${kind}:${vc}`;
  const hit = apkShaCache.get(key);
  if (hit) return hit;
  try {
    const buf = await ensureApkInCache(kind, vc);
    if (!buf) return '';
    const sha = require('crypto').createHash('sha256').update(buf).digest('hex');
    apkShaCache.set(key, sha);
    return sha;
  } catch {
    return '';
  }
}

/**
 * The digest THIS SERVER is willing to vouch for, for one artifact — the
 * value a storage object must match before `/apk/v/:vc` will redirect a
 * kiosk at it (efficiency audit P0-5).
 *
 * Resolution order, cheapest and strongest first:
 *
 *   1. The committed out-of-band pin (release-policy.ts). This is the
 *      strongest claim we have — recorded independently of the artifact and
 *      reviewed like any other code change (OTA-03) — AND it costs nothing,
 *      so a pinned release never pulls bytes from GitHub just to decide
 *      where to send a download.
 *   2. The digest already computed from the authenticated GitHub Release
 *      bytes. In the real fleet flow this is ALWAYS warm by the time a
 *      kiosk arrives here: `/update-check` computed and advertised it one
 *      request earlier.
 *   3. Otherwise compute it (one authenticated GitHub pull per process per
 *      version — the exact cost the proxy path pays today, so a cold
 *      dashboard download is no worse than before, and it warms both
 *      caches for every subsequent request).
 *
 * Returns '' when no digest can be established. Callers MUST read that as
 * "do not redirect", never as "no verification required".
 */
async function expectedShaForArtifact(kind: ApkKind, vc: number): Promise<string> {
  const versionName = deriveVersionNameFromCode(vc);
  const pins = kind === 'player' ? shaPins() : managerShaPins();
  const pinned = pins[versionName];
  if (pinned && /^[0-9a-fA-F]{64}$/.test(pinned)) return pinned.toLowerCase();
  return (await shaViaProxyCache(kind, vc)).toLowerCase();
}

/**
 * versionCode → versionName, the repo's `major*10000 + minor*100 + patch`
 * encoding. player-ota.spec.ts locks the formula.
 */
function deriveVersionNameFromCode(vc: number): string {
  const major = Math.floor(vc / 10000);
  const minor = Math.floor((vc % 10000) / 100);
  const patch = vc % 100;
  return `${major}.${minor}.${patch}`;
}

interface ArtifactCache { buf: Buffer | null; etag: string; ts: number }
let artifactCache: ArtifactCache | null = null;
const ARTIFACT_TTL_MS = 10 * 60 * 1000;

async function serveLatestArtifactApk(res: Response): Promise<boolean> {
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  if (!token) return false;
  const repo = releaseRepo();
  const now = Date.now();
  if (!artifactCache || now - artifactCache.ts > ARTIFACT_TTL_MS) {
    // Query the new artifact name first, then the pre-rebrand one, so this
    // fallback keeps working across the rename in either direction.
    let usable: { id: number; expired: boolean; archive_download_url: string } | undefined;
    for (const artifactName of PLAYER_APK_ARTIFACT_NAMES) {
      const listResp = await fetch(
        `https://api.github.com/repos/${repo}/actions/artifacts?name=${artifactName}&per_page=5`,
        { headers: { 'Authorization': `Bearer ${token}`, 'User-Agent': OTA_USER_AGENT } },
      );
      if (!listResp.ok) continue;
      const list = await listResp.json() as { artifacts?: Array<{ id: number; expired: boolean; archive_download_url: string }> };
      usable = (list.artifacts || []).find((a) => !a.expired);
      if (usable) break;
    }
    if (!usable) return false;
    const dlResp = await fetch(usable.archive_download_url, {
      headers: { 'Authorization': `Bearer ${token}`, 'User-Agent': OTA_USER_AGENT },
    });
    if (!dlResp.ok) return false;
    const zipBuf = Buffer.from(await dlResp.arrayBuffer());
    // Extract the .apk from the artifact ZIP (GitHub wraps everything).
    const JSZip = (await import('jszip')).default;
    const zip = await JSZip.loadAsync(zipBuf);
    const apkFile = Object.keys(zip.files).find((n) => n.endsWith('.apk'));
    if (!apkFile) return false;
    const apkBuf = Buffer.from(await zip.file(apkFile)!.async('arraybuffer'));
    artifactCache = { buf: apkBuf, etag: String(usable.id), ts: now };
  }
  if (!artifactCache?.buf) return false;
  // Versioned filename so operators can see which build they got.
  // Embeds the GitHub artifact id as the build number. (This is the
  // CI-artifact fallback path — the normal path is a tagged Release
  // whose filename already carries the version.)
  const filename = `venueos-player-build${artifactCache.etag}.apk`;
  res.setHeader('Content-Type', 'application/vnd.android.package-archive');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Cache-Control', 'public, max-age=600');
  res.setHeader('ETag', artifactCache.etag);
  res.end(artifactCache.buf);
  return true;
}

// ─── GitHub Release asset resolution (cached) ──────────────────────
// Module-scope logger for the resolution helpers (they live outside the
// controller class). One WARN per cache window when GitHub says no —
// with the status code and whether we sent a token, so "missing
// GH_TOKEN on a private repo" is diagnosable from a single log line.
const resolveLogger = new Logger('PlayerOTA');

// Richer release lookup used by /update-check — returns the APK URL,
// the tag-derived versionName, AND a derived versionCode in the
// A*10000 + B*100 + C scheme (1.0.5 → 10005) so we can give kiosk
// clients a number strictly greater than the versionCode they shipped
// with (BuildConfig.VERSION_CODE in build.gradle.kts). Same 5-min
// cache as the simple URL lookup to keep anonymous GitHub API usage
// well under the 60 req/hr limit.
//
// `callerAbi` — the ABI string reported by the device in the
// /update-check request body (e.g. "armeabi-v7a", "arm64-v8a",
// "x86_64"). When provided, asset selection prefers an exact-match
// APK before falling back to universal. If no compatible asset exists
// the function returns null so /update-check can return a meaningful
// error rather than silently handing a 32-bit Rockchip an arm64 APK
// that won't install (P0 audit fix 2026-04-27).
interface ReleaseInfo {
  apkUrl: string;
  versionName: string;      // "1.0.5"
  derivedVersionCode: number; // 10005 for "1.0.5"
}
// The raw release payload (assets list) is cached separately from the
// resolved ReleaseInfo so we can re-run ABI selection against the same
// asset list without an extra GitHub round-trip when different devices
// with different ABIs check in during the same 5-min window.
interface ReleaseAssetsCache {
  assets: Array<{ name: string; browser_download_url: string }>;
  tag: string;
  fetchedAt: number;
}
interface ReleaseInfoCache { info: ReleaseInfo | null; fetchedAt: number }
let releaseInfoCache: ReleaseInfoCache | null = null;
let releaseAssetsCache: ReleaseAssetsCache | null = null;

/** Pick the best APK asset for the given ABI.
 *
 *  Priority:
 *   1. Exact ABI match  (e.g. "armeabi-v7a" in the filename)
 *   2. Universal APK    ("universal" in the filename)
 *   3. null             — caller gets a "no compatible APK" response
 *
 *  The old arm64-first hard-code is gone.  arm64-v8a devices still get
 *  arm64-v8a because that's their exact match; armeabi-v7a devices get
 *  armeabi-v7a.  Devices that don't report an ABI (callerAbi is empty)
 *  fall back to universal → arm64-v8a for backwards compat.
 */
function pickApkAsset(
  assets: Array<{ name: string; browser_download_url: string }>,
  callerAbi: string,
): { name: string; browser_download_url: string } | undefined {
  const norm = (s: string) => s.toLowerCase();
  const abi = norm(callerAbi || '');
  const pick = (pred: (n: string) => boolean) =>
    assets.find((a) => pred(norm(a.name)));

  if (abi) {
    // 1. Exact ABI match
    const exact = pick((n) => n.includes(abi) && n.endsWith('.apk'));
    if (exact) return exact;
    // 2. Universal APK
    const universal = pick((n) => n.includes('universal') && n.endsWith('.apk'));
    if (universal) return universal;
    // 3. Generic non-x86 .apk fallback.
    //
    // 2026-04-28 hotfix: previously returned `undefined` here, which
    // bricked the live pilot kiosk in a "stuck on CHECKING" loop. The
    // CI workflow (`find ... -name '*.apk' | head -1`) attaches a
    // SINGLE generically-named APK to each Release (e.g.
    // `edu-cms-manager-v1.0.9.apk`, `venueos-manager-v…` after the
    // 2026-11-08 rebrand) that has no ABI marker, so the
    // ABI-exact and universal probes both miss. Without this fallback
    // every ABI-aware caller got `needsUpdate=false` even though a
    // real release existed.
    //
    // The fallback excludes `x86` to avoid handing an emulator-only
    // build to an arm device. AGP debug splits with no x86 → only the
    // universal-style single APK is left, which is the right answer.
    const generic = pick((n) => n.endsWith('.apk') && !n.includes('x86'));
    if (generic) return generic;
    return undefined;
  }

  // No ABI reported (legacy callers) — use the old preference chain so
  // existing devices that don't send `abi` continue to work.
  return (
    pick((n) => n.includes('arm64-v8a') && n.endsWith('.apk')) ||
    pick((n) => n.includes('universal') && n.endsWith('.apk')) ||
    pick((n) => n.includes('armeabi-v7a') && n.endsWith('.apk')) ||
    pick((n) => n.endsWith('.apk') && !n.includes('x86'))
  );
}

export async function resolveLatestReleaseInfo(callerAbi?: string): Promise<ReleaseInfo | null> {
  const now = Date.now();

  // Fetch + cache the raw release assets if the cache is stale.
  if (!releaseAssetsCache || now - releaseAssetsCache.fetchedAt >= RELEASE_TTL_MS) {
    // BUG FIX 2026-04-27: previously hit /releases/latest which returns
    // the single most-recently-published release across ALL tags. After
    // we started shipping Manager releases (manager-v1.0.0, v1.0.1) to
    // the same repo, "latest" became the Manager tag and the player-v
    // strip failed → info=null → both /latest-version and /update-check
    // returned null/uptoDate even though a real Player release existed.
    //
    // Fix: fetch the recent releases list and pick the most recent one
    // tagged player-v*. GitHub returns the list in published-desc order
    // so the first match is the latest Player release.
    //
    // release-list.ts reads it (one call for every caller, failures
    // remembered) and says WHY when it cannot: releaseListProblem().
    const list = await readReleaseList();
    if (!list) {
      releaseInfoCache = { info: null, fetchedAt: now };
      return null;
    }
    const allReleases = list.releases;
    // BUG FIX 2026-04-27 part 2: GitHub's /releases endpoint doesn't
    // sort by tag semver — it returns by internal release-id order
    // which does NOT correlate with version number (today's call
    // returned v1.0.9 ahead of v1.0.12 even though v1.0.12 is the
    // most recently published Player release). Sort explicitly.
    const playerReleases = allReleases
      .filter((r) => {
        if (r.draft || r.prerelease) return false;
        const tag = (r.tag_name || r.name || '').trim();
        return tag.startsWith('player-v');
      })
      .map((r) => {
        const tag = (r.tag_name || r.name || '').trim();
        const versionStr = tag.replace(/^player-v/, '');
        const m = versionStr.match(/^(\d+)\.(\d+)\.(\d+)/);
        const sortKey = m
          ? parseInt(m[1], 10) * 1_000_000 + parseInt(m[2], 10) * 1_000 + parseInt(m[3], 10)
          : 0;
        return { release: r, sortKey };
      })
      .filter((x) => x.sortKey > 0)
      .sort((a, b) => b.sortKey - a.sortKey);

    // A player-v* release with no Player APK attached is not "the latest
    // Player": its upload failed or is still running (the release exists a
    // few seconds before its files). Taking it anyway turned /apk/latest into
    // a 503 and every update check into "up to date" until someone attached
    // the files — player-v1.1.68, 2026-12-03, shipped with none. Serve the
    // newest release that carries one; a screen already past it is still
    // "up to date" (semverGte), so this never offers a downgrade.
    const withPlayerApk = playerReleases.find((x) =>
      releaseHasPlayerApk(x.release.assets),
    );
    const firstLook = releaseAssetsCache?.fetchedAt !== list.readAt; // say it once per read
    if (firstLook && playerReleases.length > 0 && withPlayerApk !== playerReleases[0]) {
      const tagOf = (r: { tag_name?: string; name?: string }) =>
        (r.tag_name || r.name || '').trim();
      const skipped = tagOf(playerReleases[0].release);
      const served = withPlayerApk ? tagOf(withPlayerApk.release) : 'none';
      resolveLogger.warn(
        `[ota] newest player release ${skipped} has no Player APK attached; serving ${served} until it does`,
      );
    }
    // Everything below ages from the read itself, never from this moment.
    if (!withPlayerApk) {
      noteUpdateListUnknown('no-release', list.readAt);
      releaseAssetsCache = { assets: [], tag: '', fetchedAt: list.readAt };
      releaseInfoCache = { info: null, fetchedAt: now };
      return null;
    }
    const playerRelease = withPlayerApk.release;
    const tag = (playerRelease.tag_name || playerRelease.name || '').trim();
    releaseAssetsCache = { assets: playerRelease.assets || [], tag, fetchedAt: list.readAt };
    noteNewestPlayer(tag.replace(/^player-v/, ''), list.readAt);
  }

  // Re-run ABI-aware asset selection against the (possibly cached) asset list.
  // ONE RELEASE UNIT (2026-11-08): the player-v* release now also carries the
  // Manager APK. The Player resolver never sees it — a generic ".apk" fallback
  // in pickApkAsset would otherwise hand a kiosk the companion as its Player.
  const { assets: allAssets, tag } = releaseAssetsCache;
  const assets = allAssets.filter((a) => !isManagerAssetName(a.name));
  const chosen = pickApkAsset(assets, callerAbi || '');
  const apkUrl = chosen?.browser_download_url ?? null;

  // Strip `player-v` / leading `v`, leaving bare semver like "1.0.5".
  const versionName = tag.replace(/^player-v/, '').replace(/^v/, '');
  const match = versionName.match(/^(\d+)\.(\d+)\.(\d+)/);
  const derivedVersionCode = match
    ? parseInt(match[1], 10) * 10000 + parseInt(match[2], 10) * 100 + parseInt(match[3], 10)
    : 0;

  const info: ReleaseInfo | null = apkUrl && versionName && derivedVersionCode
    ? { apkUrl, versionName, derivedVersionCode }
    : null;
  // Cache the arm64 (no-ABI) result for /latest-version + /apk/latest which
  // don't have a caller ABI. Per-ABI lookups are NOT cached separately —
  // they re-run pickApkAsset against the already-cached asset list, which
  // is O(n) on the small assets array and adds no network cost.
  if (!callerAbi) {
    releaseInfoCache = { info, fetchedAt: now };
  }
  return info;
}

/** True when a release's assets include a Player APK (any `.apk` that is not the Manager). */
export function releaseHasPlayerApk(
  assets: Array<{ name?: string }> | undefined | null,
): boolean {
  return (assets || []).some((a) => {
    const name = String(a?.name || '');
    return /\.apk$/i.test(name) && !isManagerAssetName(name);
  });
}

/** A release asset that is the Manager APK (`…manager-v<x.y.z>.apk`, any file-name prefix). */
export function isManagerAssetName(name: string): boolean {
  return /manager-v\d+\.\d+\.\d+.*\.apk$/i.test(String(name || ''));
}

/** The Manager version a Manager asset name carries, or null. */
export function managerVersionFromAssetName(name: string): string | null {
  const m = /manager-v(\d+\.\d+\.\d+)/i.exec(String(name || ''));
  return m ? m[1] : null;
}

// The newest published Manager. ONE RELEASE UNIT (2026-11-08): a Manager is
// published INSIDE a `player-v*` release (the Manager APK is attached beside
// the Player APK — same bytes the Player bundles), so the newest Manager is
// the highest `…manager-v<x.y.z>.apk` asset across player-v* releases, and the
// legacy `manager-v*` tags (≤ 1.0.24) are still read for the deployed fleet.
// Read by /latest-version (the dashboard's "companion stale" grading),
// /manager-apk/latest (the bootstrap's network fallback) and, only while
// MANAGER_SELF_UPDATE_LEGACY_LANE=on, /manager-update-check.
interface ManagerAssetsCache extends ReleaseAssetsCache {
  /** The Manager version those assets carry (from the asset name, else the manager-v tag). */
  versionName: string;
}
let managerReleaseInfoCache: { info: ReleaseInfo | null; fetchedAt: number } | null = null;
let managerReleaseAssetsCache: ManagerAssetsCache | null = null;
async function resolveLatestManagerReleaseInfo(callerAbi = ''): Promise<ReleaseInfo | null> {
  const now = Date.now();
  const abi = String(callerAbi || '').trim().toLowerCase();
  if (!abi && managerReleaseInfoCache && now - managerReleaseInfoCache.fetchedAt < RELEASE_TTL_MS) {
    return managerReleaseInfoCache.info;
  }

  let readAt = managerReleaseAssetsCache?.fetchedAt ?? now;
  if (!managerReleaseAssetsCache || now - managerReleaseAssetsCache.fetchedAt >= RELEASE_TTL_MS) {
    // The same read the Player resolver uses; a failure is remembered there.
    const list = await readReleaseList();
    if (!list) return null;
    const allReleases = list.releases;
    readAt = list.readAt;
    const sortKeyOf = (versionStr: string) => {
      const m = versionStr.match(/^(\d+)\.(\d+)\.(\d+)/);
      return m ? parseInt(m[1], 10) * 1_000_000 + parseInt(m[2], 10) * 1_000 + parseInt(m[3], 10) : 0;
    };
    const managerReleases = allReleases
      .filter((r) => !(r.draft || r.prerelease))
      .map((r) => {
        const tag = (r.tag_name || r.name || '').trim();
        if (tag.startsWith('manager-v')) {
          // Legacy standalone Manager release (≤ 1.0.24).
          const versionName = tag.replace(/^manager-v/, '');
          return { tag, versionName, assets: r.assets || [], sortKey: sortKeyOf(versionName) };
        }
        if (tag.startsWith('player-v')) {
          // A unit release: the Manager rides as its own asset, versioned by name.
          const managerAssets = (r.assets || []).filter((a) => isManagerAssetName(a.name));
          const versionName = managerAssets.map((a) => managerVersionFromAssetName(a.name) || '').find(Boolean) || '';
          return { tag, versionName, assets: managerAssets, sortKey: sortKeyOf(versionName) };
        }
        return { tag, versionName: '', assets: [], sortKey: 0 };
      })
      .filter((x) => x.sortKey > 0 && x.assets.length > 0)
      .sort((a, b) => b.sortKey - a.sortKey);

    if (managerReleases.length === 0) {
      managerReleaseInfoCache = { info: null, fetchedAt: readAt };
      managerReleaseAssetsCache = { assets: [], tag: '', versionName: '', fetchedAt: readAt };
      return null;
    }
    const newest = managerReleases[0];
    managerReleaseAssetsCache = { assets: newest.assets, tag: newest.tag, versionName: newest.versionName, fetchedAt: readAt };
  }

  const { assets, versionName } = managerReleaseAssetsCache;
  const chosen = pickApkAsset(assets, abi);
  const apkUrl = chosen?.browser_download_url ?? null;
  const match = versionName.match(/^(\d+)\.(\d+)\.(\d+)/);
  const derivedVersionCode = match
    ? parseInt(match[1], 10) * 10000 + parseInt(match[2], 10) * 100 + parseInt(match[3], 10)
    : 0;

  const info: ReleaseInfo | null = apkUrl && versionName && derivedVersionCode
    ? { apkUrl, versionName, derivedVersionCode }
    : null;
  if (!abi) {
    managerReleaseInfoCache = { info, fetchedAt: readAt };
  }
  return info;
}

// (The old resolveLatest{Player,Manager}ReleaseSha helpers — which
// anonymously re-fetched `browser_download_url` and hashed whatever came
// back — were removed 2026-08-03. Anonymous asset fetches 404 on the
// now-private repo, and the digest belongs with the exact bytes the
// fleet actually downloads: see shaViaProxyCache above.)

/**
 * Sprint 11 Phase A — OTA maintenance-window check.
 *
 * Returns true if the current time (in `timezone`) is inside the
 * [start, end] window. Wraparound supported: start=22:00, end=04:00
 * means "10 PM to 4 AM next day."
 *
 * Inputs:
 *   start, end — "HH:MM" zero-padded 24-hour strings.
 *   timezone   — IANA name (America/Chicago, America/Los_Angeles, ...).
 *
 * Safety: if any input is malformed we default to TRUE (inside window)
 * so a bad config doesn't accidentally lock the operator out of pushing
 * updates. The schema migration default for these fields is NULL anyway,
 * which the caller treats as "no window configured" — this safety net
 * is for corrupted config rather than first-time setup.
 */
export function isInsideMaintenanceWindow(
  start: string,
  end: string,
  timezone: string,
  now: Date = new Date(),
): boolean {
  try {
    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const parts = fmt.formatToParts(now);
    const hh = parseInt(parts.find((p) => p.type === 'hour')?.value || '0', 10);
    const mm = parseInt(parts.find((p) => p.type === 'minute')?.value || '0', 10);
    const nowMinutes = hh * 60 + mm;
    const [sh, sm] = start.split(':').map((n) => parseInt(n, 10));
    const [eh, em] = end.split(':').map((n) => parseInt(n, 10));
    if (![sh, sm, eh, em].every(Number.isFinite)) return true; // malformed → safe default
    const startMin = sh * 60 + sm;
    const endMin = eh * 60 + em;
    if (startMin === endMin) return false; // zero-length window = never
    if (startMin < endMin) {
      // Same-day window (e.g. 02:00 → 04:00).
      return nowMinutes >= startMin && nowMinutes < endMin;
    }
    // Wraparound window (e.g. 22:00 → 04:00). Inside = after start OR before end.
    return nowMinutes >= startMin || nowMinutes < endMin;
  } catch {
    return true; // bad timezone → safe default
  }
}
