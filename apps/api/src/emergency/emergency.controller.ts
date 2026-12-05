import {
  Controller,
  Post,
  Get,
  Body,
  Param,
  Query,
  Req,
  Res,
  UseGuards,
  UseFilters,
  ForbiddenException,
  BadRequestException,
  NotFoundException,
  ConflictException,
  Optional,
} from '@nestjs/common';
import type { Response } from 'express';
import { RedisService } from '../realtime/redis.service';
import { PrismaService } from '../prisma/prisma.service';
import { AppRole, Prisma } from '@cms/database';
import { RbacGuard } from '../auth/rbac.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RequireRoles } from '../auth/roles.decorator';
import { AllowPanicBypass } from '../auth/panic-bypass.decorator';
import * as crypto from 'crypto';
import * as Sentry from '@sentry/nestjs';
import { WebsocketSignerService } from '../security/websocket-signer.service';
import { WebhookDispatchService } from '../webhooks/webhook-dispatch.service';
import { ZodValidationPipe } from '../security/zod-validation.pipe';
import { invalidateTenantState, tenantStateEpoch } from '../screens/manifest-hot-cache';
import { emergencyLayoutIsPortrait, type PosterStandard } from '../screens/emergency-layout';
import { pickScreenLiveContent, pickTenantPanicPlaylists } from './emergency-boards';

/** Tenant.posterStandardW/H when both are set; the fleet default otherwise (manifestPosterStandard). */
function tenantPosterStandard(tenant: any): PosterStandard | null {
  const w = Number(tenant?.posterStandardW), h = Number(tenant?.posterStandardH);
  return Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0 ? { w, h } : null;
}
/**
 * `GET /emergency/messages` hot path (2026-11-16). `private, no-cache` states
 * what browsers already did for this response: keep it, and revalidate it on
 * every single use. Never `max-age` - a screen must not reuse an alert answer
 * without asking.
 */
const DEVICE_MESSAGES_CACHE_CONTROL = 'private, no-cache';
/** How long pass 1 will wait for the tenant epoch before reading the database instead. */
const DEVICE_MESSAGES_EPOCH_DEADLINE_MS = 150;

// 2026-09-02 (efficiency P0-2) — the cheap emergency-revision token the
// player polls INSTEAD of re-fetching the whole manifest every 10 s. Every
// bump below sits in the same synchronous block as `invalidateTenantState`,
// i.e. BEFORE the Redis fan-out is even constructed, so the HTTP backstop can
// never learn about an alert later than the push it backs up.
import {
  bumpTenantEmergencyEpoch,
  emergencyRevOriginId,
  readTenantEmergencyEpoch,
  type EmergencyAlertDescriptor,
} from '../screens/emergency-rev';
// 2026-05-27 — Goodview EP6N GPIO. When the emergency trigger fires
// on a tenant, sweep every screen whose GPIO OUT is wired to a
// status_lamp + flip the lamp high. On all-clear, flip it back to
// low. Implemented in GpioService.driveStatusLampForEmergency().
import { GpioService } from '../screens/gpio.service';
import {
  assertAllowedEmergencyMediaUrl,
  assertAllowedEmergencyMediaUrls,
} from './media-url-guard';
// 2026-08-03 — district-wide propagation. `Tenant` is a tree
// (district → school via Tenant.parentId) and every emergency write used to
// touch exactly ONE row + publish to exactly ONE channel, so a district
// lockdown reached the district office and nothing else. See the module
// header for the fan-out-vs-inheritance decision and its tradeoff.
import {
  collectDescendantTenantIds,
  collectSubtreeTenantRows,
  collectOrganisationTenantIds,
  isDescendantTenant,
} from './tenant-hierarchy';
import {
  TENANT_ALERT_STACK_SELECT,
  describeTenantAlertEntry,
  glassAlertSource,
  placeTenantAlert,
  planTenantClear,
  sameTargetFor,
  stackEntries,
  stackHoldsAlert,
  tenantAlertCanBeOutranked,
  tenantAlertStackDisabled,
  tenantStackColumns,
  shownEntryFromRow,
  tenantStackFromRow,
  type TenantAlertEntry,
  type TenantClearStep,
} from './tenant-alert-stack';
import {
  cachedAncestorAlertChain,
  readAncestorAlertChain,
} from '../screens/tenant-emergency-state';
// 2026-10-22 — a district BROADCAST / MEDIA ALERT is fanned out as one row
// per child tenant whose `scopeId` is the DISTRICT; the device poll pinned
// `scopeId` to the screen's own tenant and never returned those copies, so
// the alert fell off every child screen after the player's two-miss
// reconcile (~24 s) and never reached a screen that missed the push. The
// rule now lives in `message-visibility.ts`; the ancestor chain it checks
// against is memoised in `tenant-ancestors.ts`.
import {
  clearTargetMessageIds,
  rootMessageIdOf,
  deviceMessagesWhere,
  isMessageVisibleToTenant,
  type DeviceMessageScope,
} from './message-visibility';
import { ancestorTenantIdsCached } from './tenant-ancestors';
// 2026-11-16 - the device poll's "nothing changed" answer without Postgres.
// Opt-in (`EMERGENCY_MESSAGES_FAST_304`); the whole contract is in the header
// of device-messages-rev.ts. Identity for it comes from the snapshot the
// global DeviceIdentityInterceptor already verified for the request.
import {
  answerDeviceMessagesPoll,
  deviceMessagesFastPathEnabled,
  noteDeviceMessagesWithoutRevision,
  resolveDeviceMessagesRevision,
  takeDeviceMessagesStatsLine,
} from './device-messages-rev';
import {
  DEVICE_IDENTITY_CREDENTIAL_MAX_AGE_MS,
  readDeviceRequestContext,
} from '../screens/device-auth';
// 2026-09-16 — double-sided displays. A device-scoped alert names ONE screen
// id, and with faces that id is one PANE of a physical display. An alert that
// lit the front while the back kept running the lunch menu is exactly the
// failure this product exists to prevent, so the scope expands to the whole
// unit. (Tenant- and group-scoped alerts already reach faces for free: a face
// is an ordinary Screen row in the tenant.)
import { deviceScopeScreenIds } from '../screens/screen-faces';
// 2026-10-05 — alert targeting. One override row per screen, several alerts:
// which alert a row belongs to, and what it is covering, so an all-clear ends
// exactly its own alert. See the module header for the rule.
import {
  clearAlert,
  entriesOfRow,
  isEntryExpired,
  placeAlert,
  placeAlertUnder,
  type AlertScopeType,
  type OverrideEntry,
} from './alert-stack';
import { SCREEN_ONLINE_GRACE_MS } from '../telemetry/online-grace';
// 2026-10-10 — EMERGENCY DRILLS. The pure rules (which content a drill plays,
// whether a live alert blocks it, the "DRILL — " text prefix) live in
// emergency-drill.ts so every one of them is a microsecond unit test and the
// LIVE path below stays byte-for-byte what it was.
import {
  DRILL_BLOCKED_CODE,
  DRILL_BLOCKED_MESSAGE,
  DRILL_CLEAR_ACTION,
  DRILL_ENDED_BY_LIVE_ACTION,
  DRILL_TRIGGER_ACTION,
  drillTextBlob,
  liveAlertsBlockingDrill,
  pickScreenDrillContent,
  pickTenantDrillPlaylists,
  resolveScreenAlertContent,
  type TriggerPlaylists,
} from './emergency-drill';
import {
  TriggerEmergencyInputSchema,
  ClearEmergencyInputSchema,
  SosInputSchema,
  BroadcastInputSchema,
  MediaAlertInputSchema,
  sanitizeBannerOptions,
} from '@cms/api-types';
import type {
  TriggerEmergencyInput,
  ClearEmergencyInput,
  SosInput,
  BroadcastInput,
  MediaAlertInput,
} from '@cms/api-types';
import { assertSupportReach } from '../support-access/support-access.context';
// 2026-10-18 — the interruption ledger: one emergency-start / emergency-clear
// row per screen an alert reached, written AFTER the alert's own writes, audit
// rows and dispatch, never awaited (screens/events/screen-events.ts).
import { LEDGER_BULK_MAX_ROWS, ScreenEventsService } from '../screens/events/screen-events.service';
// 2026-10-23 — customer alert emails: a record copy of every trigger / all-clear
// to the organisation's admins, queued AFTER the action committed and never
// awaited (notifications/customer-alerts/customer-alert-emails.service.ts).
import { CustomerAlertEmailsService } from '../notifications/customer-alerts/customer-alert-emails.service';
// 2026-11-14 — panic phones: a trigger sent with one names it on its audit
// row. Empty for every other caller (the row is unchanged for a session).
import { panicDeviceAuditFields } from './panic-device/panic-device.policy';
// 2026-11-21 (EMG-01) — the tenant-wide alert carries an id, and the tenant
// all-clear is a compare-and-set on it. See the module header for the rule.
import {
  CLEAR_REFUSED_ACTION,
  alertChangedBody,
  alertIdentityDisabled,
  isRecordNotFound,
  isTenantAlertActive,
  namedAlertId,
  onePerKeptAlert,
  tenantAlertChanged,
  type KeptTenantAlert,
  type TenantAlertState,
} from './tenant-alert-identity';
// EMG-01 review round 1 — the 409's facts survive the global filter.
import {
  TenantAlertChangedConflict,
  TenantAlertChangedConflictFilter,
} from './tenant-alert-changed.filter';
import { withTimeout } from '../health/with-timeout';
// SDW-01 (2026-11-23): metadata only. The two device emergency reads keep
// answering a screen with no tenant exactly as before ("nothing active").
import { AllowUnpairedDevice } from '../security/allow-unpaired-device.decorator';

/** A kept location as read, with its parent (review round 3: one entry per alert). */
type KeptTenantRow = KeptTenantAlert & { parentId: string | null };

/** The fields of the caller `keptAlertsListedFor` reads (review round 3). */
interface CallerOfKeptList {
  role?: string;
  tenantId?: string;
  schoolId?: string;
  districtId?: string;
}

/** A tenant row's parent id, or null. */
function parentIdOf(row: unknown): string | null {
  const v = (row as { parentId?: unknown } | null)?.parentId;
  return typeof v === 'string' && v.length > 0 ? v : null;
}


/**
 * 2026-12-02 — how many times a tenant-wide trigger or all-clear builds its
 * writes against fresh reads when a concurrent write moved a row it read
 * (`emergencyStackRev`). A trigger's last attempt is unconditional; an
 * all-clear's last failure is the error (it never ends an alert it did not
 * read).
 */
const TENANT_STACK_WRITE_ATTEMPTS = 3;

/**
 * The rev-poll raise descriptor for the tenant-wide alert a tenant's screens
 * show (`emergency-rev.ts`), built from the alert as the tenant holds it —
 * the same type (upper-case, as stored), severity and drill flag its
 * manifest emits. Null when no alert is shown or it has no type.
 */
function tenantAlertDescriptor(
  shown: TenantAlertEntry | null,
): EmergencyAlertDescriptor | null {
  if (!shown || !shown.type) return null;
  return {
    type: shown.type,
    severity: shown.severity,
    scopeNote: null,
    scope: 'tenant',
    expiresAt: null,
    ...(shown.isDrill ? { isDrill: true as const } : {}),
  };
}

/**
 * What a tenant's manifest will show once a write lands (`glassAlertSource`,
 * the rule the manifest itself uses): from what each tenant of the subtree
 * will hold (`shownOf`), the subtree's own parent links (`parentOf`), and the
 * scope's ancestors outside the subtree as the manifest reads them
 * (`outside`, nearest first; null = that read failed or ran out of time).
 *
 * `known` false: the outside ancestors are not known (the read failed, ran
 * out of time, or has not answered yet), so the caller decides as it would
 * without them (the push goes out). `fromAncestor` true:
 * an ancestor's alert outranks (or, for a calm tenant, replaces) the
 * tenant's own, so the tenant gets no push of a lower alert and no
 * all-clear — its revision describes `entry`, the alert its manifest shows.
 */
function glassAlertFor(
  tid: string,
  subtree: ReadonlySet<string>,
  shownOf: (id: string) => TenantAlertEntry | null,
  parentOf: (id: string) => string | null,
  outside: readonly any[] | null,
  stackDisabled: boolean,
): { known: boolean; entry: TenantAlertEntry | null; fromAncestor: boolean } {
  const own = shownOf(tid);
  const ancestors: Array<TenantAlertEntry | null> = [];
  const seen = new Set<string>([tid]);
  let cursor = parentOf(tid);
  while (cursor && subtree.has(cursor) && !seen.has(cursor)) {
    seen.add(cursor);
    ancestors.push(shownOf(cursor));
    cursor = parentOf(cursor);
  }
  if (cursor && !seen.has(cursor)) {
    if (outside === null) return { known: false, entry: own, fromAncestor: false };
    ancestors.push(...outside.map((row) => shownEntryFromRow(row)));
  }
  const i = glassAlertSource(own, ancestors, { stackDisabled });
  if (i === null) return { known: true, entry: null, fromAncestor: false };
  if (i < 0) return { known: true, entry: own, fromAncestor: false };
  return { known: true, entry: ancestors[i], fromAncestor: true };
}

/**
 * `p`'s answer if it is already in, without waiting for it. A rejection is
 * "not answered". The trigger reads what it needs for a push decision this
 * way, so its signed dispatch never waits on a read.
 */
function answeredSoFar<T>(p: Promise<T>): { readonly answered: boolean; readonly value: T | undefined } {
  const state = { answered: false, value: undefined as T | undefined };
  p.then(
    (v) => {
      state.answered = true;
      state.value = v;
    },
    () => undefined,
  );
  return state;
}

/**
 * The signed OVERRIDE a tenant gets when an all-clear hands its screens back
 * to another alert it still holds: that alert, the way its own trigger sent
 * it (the type as the dashboard names it, this tenant's playlist for it, the
 * drill flag and words). The player answers it by re-reading its manifest,
 * which already shows that alert; it never releases anything.
 */
function restoredOverridePayload(shown: TenantAlertEntry) {
  return {
    overrideId: shown.alertId ?? 'restored_tenant_alert',
    severity: shown.severity,
    type: shown.type ? shown.type.toLowerCase() : undefined,
    playlistId: shown.playlistId ?? undefined,
    textBlob: drillTextBlob(undefined, shown.isDrill) ?? undefined,
    expiresAt: Math.floor(Date.now() / 1000) + 3600,
    ...(shown.isDrill ? { isDrill: true } : {}),
  };
}

@Controller('api/v1/emergency')
@UseGuards(JwtAuthGuard, RbacGuard)
export class EmergencyController {
  /**
   * EMG-01 review round 2 — the time a district all-clear that names its
   * alert may spend, before its dispatch, reading which schools hold their
   * own alert. The repository's measured 74-333 ms per query puts the two
   * reads well inside it; past it the all-clear goes ahead without them (see
   * clearEmergency). A field, not a variable: tests shorten it.
   */
  protected districtPreReadBudgetMs = 1500;

  /**
   * 2026-12-02 — the time one read of the scope's ancestors may take
   * (`readScopeAncestors`). Through the manifest's 2 s cache, so usually no
   * round trip at all. A TRIGGER never waits on it before its dispatch: it
   * uses the answer only if it is already in, and otherwise sends the alert
   * and puts the push right after the commit. An ALL-CLEAR waits this long
   * at most before its dispatch (a later release, never a later alert); past
   * it the all-clear goes out as it would without the read. A field, not a
   * variable: tests shorten it.
   */
  protected ancestorReadBudgetMs = 500;

  /**
   * The scope's ancestors as the manifest reads them (nearest first), so a
   * push names the alert the manifest will show. [] for a root tenant; null
   * when the read fails or runs out of time ("unknown": the push goes out).
   * `fresh` reads the database past the manifest's cache.
   */
  private readScopeAncestors(
    parentId: string | null,
    opts: { fresh?: boolean } = {},
  ): Promise<any[] | null> {
    if (!parentId) return Promise.resolve([]);
    return withTimeout(
      readAncestorAlertChain(this.prisma.client.tenant as any, parentId, opts),
      this.ancestorReadBudgetMs,
    ).catch(() => null);
  }

  constructor(
    private readonly redisService: RedisService,
    private readonly prisma: PrismaService,
    private readonly signer: WebsocketSignerService,
    // 2026-05-25 Developer area: outbound webhook dispatch on
    // emergency-triggered + emergency-cleared events. Fire-and-forget;
    // never blocks the response path. Injected from the global
    // WebhooksModule.
    private readonly webhookDispatch: WebhookDispatchService,
    // 2026-05-27 — auto-drive a wired GPIO status lamp during
    // tenant-wide emergencies. Injected from the global GpioModule.
    // Fire-and-forget — never blocks the response path or the
    // life-safety trigger transaction. See call sites below.
    private readonly gpio: GpioService,
    // 2026-10-18 — interruption ledger. Optional: every spec that builds this
    // controller by hand records nothing, and nothing here depends on it.
    @Optional() private readonly ledger?: ScreenEventsService,
    // 2026-10-23 — customer alert emails. Optional for the same reason.
    @Optional() private readonly alertEmails?: CustomerAlertEmailsService,
  ) {}

  /**
   * Customer alert emails (2026-10-23): queue the record copy of this trigger
   * / all-clear for the organisation's admins. Called AFTER the action's own
   * writes, audit rows and dispatch. `recordEmergency` is synchronous, returns
   * void and starts its work on a later event-loop turn; the try/catch here
   * is the second guarantee that nothing it does can reach this request.
   */
  private queueAlertEmail(input: {
    event: 'TRIGGERED' | 'CLEARED';
    overrideId: string;
    alertType?: string | null;
    isDrill: boolean;
    tenantIds: string[];
    screenCount?: number;
  }): void {
    try {
      this.alertEmails?.recordEmergency(input);
    } catch {
      /* a record copy must never touch the emergency path */
    }
  }

  /**
   * Interruption ledger (2026-10-18): one row per screen this alert reached —
   * every screen of the affected tenants for a tenant-scoped alert, exactly
   * the named screens otherwise. Called WITHOUT await, after the alert's own
   * writes, audit rows and dispatch, so it can never delay, fail or reorder
   * the alert; it swallows every error itself. `drill` is the alert's own
   * flag — the launch gate leaves drills out of its count.
   */
  private recordAlertLedger(args: {
    kind: 'emergency-start' | 'emergency-clear';
    overrideId: string;
    cause: string;
    isDrill: boolean;
    scopeType: string;
    severity?: string | null;
    tenantIds?: string[];
    screens?: Array<{ id: string; tenantId: string | null }>;
  }): void {
    const ledger = this.ledger;
    if (!ledger) return;
    void (async () => {
      try {
        const screens =
          args.screens ??
          (args.tenantIds && args.tenantIds.length > 0
            ? await this.prisma.client.screen.findMany({
                where: { tenantId: { in: args.tenantIds } },
                select: { id: true, tenantId: true },
                take: LEDGER_BULK_MAX_ROWS,
              })
            : []);
        if (screens.length === 0) return;
        await ledger.recordMany(
          screens.map((s) => ({
            screenId: s.id,
            tenantId: s.tenantId,
            kind: args.kind,
            cause: args.cause,
            source: 'operator' as const,
            detail: {
              drill: args.isDrill,
              overrideId: args.overrideId,
              scope: args.scopeType,
              ...(args.severity ? { severity: args.severity } : {}),
            },
          })),
        );
      } catch {
        /* bookkeeping only — the alert has already gone out */
      }
    })();
  }

  /**
   * Redis fan-out for a life-safety dispatch.
   *
   * Split out (2026-08-15) so callers can START it before persistence and
   * await it afterwards — the alert must never be gated on a database write.
   * See the "LIFE-SAFETY FAST PATH" note in `trigger`.
   *
   * Every channel is published INDEPENDENTLY and every failure is swallowed
   * after being reported: one school's Redis hiccup must not abort the
   * remaining schools' fan-out. This method therefore never rejects — a
   * caller awaiting it cannot be made to fail by a downstream Redis problem,
   * and screens that miss the push still get the emergency from their next
   * manifest poll (the HTTP backstop).
   */
  private async dispatchEmergencyFanout(
    channels: string[],
    signedMessage: unknown,
    ctx: { scopeType: string; overrideId: string; userId?: string; action?: string },
  ): Promise<void> {
    for (const ch of channels) {
      try {
        await this.redisService.publish(ch, signedMessage as any);
      } catch (error) {
        Sentry.withScope((s) => {
          s.setTag('emergency.action', ctx.action ?? 'trigger');
          s.setTag('emergency.scopeType', ctx.scopeType);
          s.setUser({ id: ctx.userId });
          s.setExtra('overrideId', ctx.overrideId);
          s.setExtra('channel', ch);
          Sentry.captureException(error);
        });
        console.warn(
          `[Emergency] Redis publish failed for ${ch}. Realtime bypass disabled. Screens will pull via HTTP polling. Error: ${error}`,
        );
      }
    }
  }

  private emergencyTypeKey(type?: string | null): string | null {
    const value = String(type || '').trim().toUpperCase();
    return value || null;
  }

  /**
   * The screen's emergency orientation — the MANIFEST's rule (emergency-layout.ts),
   * not the OS resolution alone (2026-10-26). Reading the resolution wrote the
   * LANDSCAPE board into the override row of a double-sided unit's portrait
   * back face (its panel reports 960×540) and of an LED poster (OS canvas
   * 1920×1080, LED module 320×1080); the manifest then served that row.
   */
  private isPortraitScreen(screen: any, tenant?: any): boolean {
    return emergencyLayoutIsPortrait(screen || {}, tenantPosterStandard(tenant));
  }

  private pickTenantPanicPlaylists(tenantInfo: any, type?: string | null): {
    landscape: string | null;
    portrait: string | null;
  } {
    return pickTenantPanicPlaylists(tenantInfo, type);
  }

  /**
   * The tenant playlists a trigger of `type` plays (2026-10-10).
   *
   * LIVE: exactly `pickTenantPanicPlaylists` — unchanged.
   * DRILL: the type's DRILL playlists, if at least one of them has an item;
   * otherwise the type's LIVE playlists (Greg's rule: no drill content set ⇒
   * the drill plays the live content, and the screen still shows the DRILL
   * banner). "Has an item" matters because Settings → Drill lazily creates
   * an EMPTY protected playlist the moment the tab is opened; an empty drill
   * playlist must fall back, not blank the wall with the system default.
   * One extra `playlistItem.count` on the drill path only.
   */
  private async resolveTriggerPlaylists(
    tenantInfo: any,
    type: string | null | undefined,
    isDrill: boolean,
  ): Promise<TriggerPlaylists> {
    const live = this.pickTenantPanicPlaylists(tenantInfo, type);
    if (!isDrill) return { ...live, source: 'live' };
    const drill = pickTenantDrillPlaylists(tenantInfo, type);
    const ids = [drill.landscape, drill.portrait].filter((x): x is string => !!x);
    if (ids.length === 0) return { ...live, source: 'live' };
    let items = 0;
    try {
      items = await this.prisma.client.playlistItem.count({ where: { playlistId: { in: ids } } });
    } catch {
      // A count that cannot run must not pick an empty playlist over the
      // rehearsed live content: fall back.
      items = 0;
    }
    if (items === 0) return { ...live, source: 'live' };
    return {
      landscape: drill.landscape || drill.portrait,
      portrait: drill.portrait || drill.landscape,
      source: 'drill',
    };
  }

  /**
   * "LIVE ALERTS ALWAYS WIN" (Greg, 2026-10-10) — rule (a). A DRILL is refused
   * with a plain-language 409 while ANY live alert is active ANYWHERE in the
   * same organisation: the top-level customer tenant and every location under
   * it (`collectOrganisationTenantIds`), their tenant-wide alerts and every
   * override row their screens hold, shown or covered. Which screens the
   * drill would have overlapped is irrelevant. Checked BEFORE the fast-path
   * dispatch and before any write, so a refused drill reaches no screen and
   * leaves no row. The live path never calls this.
   */
  private async refuseDrillOverLiveAlert(args: { tenantId: string }): Promise<void> {
    const organisationIds = await collectOrganisationTenantIds(
      this.prisma.client.tenant as any,
      args.tenantId,
    );
    const tenantRows = await this.prisma.client.tenant.findMany({
      where: { id: { in: organisationIds } },
      select: { id: true, emergencyStatus: true, emergencyIsDrill: true } as any,
    });
    const overrideRows = await this.overrideRowsFor({ in: organisationIds });
    const blocking = liveAlertsBlockingDrill({ tenants: tenantRows as any[], overrideRows });
    if (blocking.length > 0) {
      throw new ConflictException({
        code: DRILL_BLOCKED_CODE,
        message: DRILL_BLOCKED_MESSAGE,
        blocking,
      });
    }
  }

  /**
   * "LIVE ALERTS ALWAYS WIN" — rule (b). A LIVE alert anywhere in the
   * organisation ENDS every running drill in it: tenant-wide drills on any
   * tenant of the organisation, group / one-screen drill entries on any of
   * its screens (shown or covered), and so the drills screens were inheriting.
   *
   * ORDER IS THE WHOLE POINT. This runs AFTER the live alert's own fast-path
   * dispatch and AFTER its writes committed — the live path above is
   * byte-for-byte what it was, and nothing here can delay or fail it: every
   * error is reported and swallowed, and the screens that still carried a
   * drill would pick up its end from their next manifest anyway (a drill row
   * under a live tenant alert is already out-ranked on glass by the Tenant
   * row only when no override row exists — which is exactly why the override
   * drill entries must be removed here).
   *
   * Tenant rows written by the live trigger itself already read
   * `emergencyIsDrill: false`, so the compare-and-set below never touches
   * them. Audited `DRILL_ENDED_BY_LIVE_ALERT` once per tenant whose drill
   * state changed; a signed ALL_CLEAR goes to every such tenant's channel and
   * to the device channel of every screen whose row changed — the player
   * answers ALL_CLEAR by re-reading its manifest, so a screen inside the live
   * alert shows the live content and a screen outside it goes back to normal.
   */
  private async endDrillsForLiveAlert(args: {
    tenantId: string;
    liveOverrideId: string;
    liveScopeType: string;
    liveScopeId: string;
    /** Tenants whose epoch the live trigger already moved with its raise descriptor. */
    liveTenantIds: string[];
    userId?: string;
    userTenantId?: string;
  }): Promise<{ tenantIds: string[]; screenIds: string[] } | null> {
    try {
      const organisationIds = await collectOrganisationTenantIds(
        this.prisma.client.tenant as any,
        args.tenantId,
      );
      const drillTenants = (await this.prisma.client.tenant.findMany({
        where: { id: { in: organisationIds }, emergencyIsDrill: true } as any,
        select: {
          id: true,
          emergencyStatus: true,
          emergencyIsDrill: true,
          emergencyAlertId: true,
        } as any,
      })) as any[];
      // Re-checked on the row (not only in the where-clause): only a tenant
      // that is IN a drill right now is ended here, never a live one.
      const drillTenantIds = drillTenants
        .filter((t) => t.emergencyIsDrill === true && !!t.emergencyStatus && t.emergencyStatus !== 'INACTIVE')
        .map((t) => t.id as string);

      const rows = await this.overrideRowsFor({ in: organisationIds });
      const endedDrillIds = new Set<string>();
      for (const row of rows) {
        for (const e of entriesOfRow(row)) if (e.isDrill && e.alertId) endedDrillIds.add(e.alertId);
      }
      const plan = this.planAllClear(rows, (_row, e) => e.isDrill === true);
      const changedScreenIds = new Set<string>();
      for (const row of rows) {
        if (entriesOfRow(row).some((e) => e.isDrill)) changedScreenIds.add(row.screenId as string);
      }
      if (drillTenantIds.length === 0 && changedScreenIds.size === 0) return null;

      // The tenant-wide drill's own id: on the Tenant row since EMG-01
      // (2026-11-21); for a drill raised before that column existed, only in
      // its audit row — read it so the drill log can close it.
      for (const tid of drillTenantIds) {
        const rowId = drillTenants.find((t) => t.id === tid)?.emergencyAlertId;
        if (typeof rowId === 'string' && rowId) {
          endedDrillIds.add(rowId);
          continue;
        }
        try {
          const started: any = await this.prisma.client.auditLog.findFirst({
            where: { tenantId: tid, action: DRILL_TRIGGER_ACTION, targetType: 'tenant' },
            orderBy: { createdAt: 'desc' },
            select: { details: true },
          });
          const id = started?.details ? JSON.parse(started.details)?.overrideId : null;
          if (typeof id === 'string' && id) endedDrillIds.add(id);
        } catch {
          // Forensics only — the drill still ends.
        }
      }

      const affectedTenantIds = [
        ...new Set<string>([
          ...drillTenantIds,
          ...rows.filter((r: any) => changedScreenIds.has(r.screenId)).map((r: any) => r.tenantId as string),
        ]),
      ];
      const clearedState = {
        emergencyStatus: 'INACTIVE',
        emergencyType: null,
        emergencyPlaylistId: null,
        emergencyPortraitPlaylistId: null,
        emergencyIsDrill: false,
        // EMG-01 — a cleared tenant holds no alert, so no alert identity.
        emergencyAlertId: null,
        emergencyTriggeredAt: null,
        // 2026-12-02 — and covers nothing. A row showing a drill covers only
        // drills (a live alert always outranks one), so every alert it holds
        // ends here; the tenants the live alert itself reached already ended
        // theirs in its own write (`liveEndsDrills`).
        emergencyOriginTenantId: null,
        emergencyDisplaced: Prisma.DbNull,
        emergencyStackRev: { increment: 1 },
      } as any;
      await this.prisma.client.$transaction([
        ...(drillTenantIds.length > 0
          ? [
              this.prisma.client.tenant.updateMany({
                // Compare-and-set: a tenant that went LIVE meanwhile is untouched.
                where: { id: { in: drillTenantIds }, emergencyIsDrill: true } as any,
                data: clearedState,
              }),
            ]
          : []),
        ...plan.ops,
        ...affectedTenantIds.map((tid) =>
          this.prisma.client.auditLog.create({
            data: {
              action: DRILL_ENDED_BY_LIVE_ACTION,
              targetType: 'tenant',
              targetId: tid,
              tenantId: tid,
              userId: args.userId,
              details: JSON.stringify({
                liveOverrideId: args.liveOverrideId,
                liveScopeType: args.liveScopeType,
                liveScopeId: args.liveScopeId,
                endedTenantDrill: drillTenantIds.includes(tid),
                endedDrillOverrideIds: [...endedDrillIds],
                clearedScreenIds: rows
                  .filter((r: any) => r.tenantId === tid && changedScreenIds.has(r.screenId))
                  .map((r: any) => r.screenId),
                triggeredByTenant: args.userTenantId,
              }),
            },
          }),
        ),
      ]);

      const liveSet = new Set(args.liveTenantIds);
      for (const tid of affectedTenantIds) {
        invalidateTenantState(tid);
        if (drillTenantIds.includes(tid) && !liveSet.has(tid)) {
          // The tenant-wide alert is over: drop any raise descriptor too.
          bumpTenantEmergencyEpoch({ redis: this.redisService }, tid, { active: false, alert: null });
        } else {
          bumpTenantEmergencyEpoch({ redis: this.redisService }, tid);
        }
      }
      const clearedBy = args.userId || 'admin_system';
      const signed = this.signer.signMessage('ALL_CLEAR', {
        overrideId: [...endedDrillIds][0] ?? `drill_ended_${args.liveOverrideId}`,
        clearedBy,
        endedByLiveAlert: args.liveOverrideId,
      });
      await this.dispatchEmergencyFanout(
        [
          ...drillTenantIds.map((tid) => `tenant:${tid}`),
          ...[...changedScreenIds].map((sid) => `device:${sid}`),
        ],
        signed,
        { scopeType: 'tenant', overrideId: args.liveOverrideId, userId: args.userId, action: 'drill-ended-by-live' },
      );
      return { tenantIds: affectedTenantIds, screenIds: [...changedScreenIds] };
    } catch (error) {
      Sentry.withScope((s) => {
        s.setTag('emergency.action', 'trigger.end_drills');
        s.setUser({ id: args.userId });
        s.setExtra('liveOverrideId', args.liveOverrideId);
        Sentry.captureException(error);
      });
      console.warn(`[Emergency] ending drills after a live alert failed (the live alert is unaffected): ${error}`);
      return null;
    }
  }

  private pickScreenEmergencyContent(screen: any, typeKey: string | null, isPortrait: boolean): {
    playlistId: string | null;
    mediaUrl: string | null;
  } {
    // One picker for the trigger and the staged boards (emergency-boards.ts).
    return pickScreenLiveContent(screen, typeKey, isPortrait);
  }

  private emergencyExpiresAt(value?: string | number | null): Date | null {
    if (!value) return null;
    const parsed = typeof value === 'number'
      ? (value < 10_000_000_000 ? value * 1000 : value)
      : Date.parse(String(value));
    return Number.isFinite(parsed) ? new Date(parsed) : null;
  }

  /**
   * Build per-screen ScreenEmergencyOverride upserts for a group/device-scoped
   * emergency so the HTTP-poll manifest backstop reflects it (not only the
   * realtime WS/SSE fan-out). The manifest's emergency check is
   * `!!activeScreenOverride || tenant.emergencyStatus !== 'INACTIVE'`, and
   * group/device triggers never touch Tenant.emergencyStatus — so without a
   * per-screen row, a poll-only kiosk (WS AND SSE both blocked) sees nothing.
   *
   * Content precedence mirrors the tenant location-based path: the admin's
   * explicit playlist > the screen's configured per-type emergency content >
   * the tenant's panic-playlist fallback (orientation-aware); a media URL is
   * used only when no playlist resolves.
   */
  private buildScreenEmergencyUpserts(
    screens: any[],
    opts: {
      tenantId: string;
      severity: string;
      overridePayload: any;
      panicLandscape: string | null;
      panicPortrait: string | null;
      triggeredByUserId: string;
      // 2026-10-05 — alert targeting. Who this alert is, what it was aimed
      // at, and the rows its screens hold right now, so each write keeps the
      // alerts the screen is covering (alert-stack.ts) instead of erasing
      // them. `sameTarget` says which earlier alerts this one REPLACES.
      alertId: string;
      scopeType: AlertScopeType;
      scopeId: string;
      existingByScreen: Map<string, any>;
      sameTarget: (e: OverrideEntry) => boolean;
      // 2026-10-10 — drills. `panicSource: 'drill'` means the tenant pair is
      // the type's DRILL content. Precedence is `resolveScreenAlertContent`
      // (emergency-drill.ts): the screen's own DRILL content → the tenant's
      // DRILL content → the exact live precedence; 'live' IS that precedence.
      isDrill?: boolean;
      panicSource?: 'live' | 'drill';
      /** The tenant row when the caller has it (its poster standard sizes an LED poster's canvas). */
      tenant?: any;
    },
  ): { ops: any[]; replacedAlertIds: string[] } {
    const typeKey = this.emergencyTypeKey(opts.overridePayload.type);
    const explicitPlaylistId = opts.overridePayload.playlistId || null;
    const isDrill = opts.isDrill === true;
    const triggeredAt = new Date().toISOString();
    const expiresAt = this.emergencyExpiresAt(opts.overridePayload.expiresAt);
    const replacedAlertIds = new Set<string>();
    const ops = screens.map((screen) => {
      const isPortrait = this.isPortraitScreen(screen, opts.tenant);
      const screenContent = this.pickScreenEmergencyContent(screen, typeKey, isPortrait);
      const tenantFallbackPlaylistId = isPortrait
        ? (opts.panicPortrait || opts.panicLandscape || null)
        : (opts.panicLandscape || opts.panicPortrait || null);
      const { playlistId, mediaUrl } = resolveScreenAlertContent({
        isDrill,
        tenantSource: opts.panicSource ?? 'live',
        explicitPlaylistId,
        screenLive: screenContent,
        screenDrill: isDrill ? pickScreenDrillContent(screen, typeKey, isPortrait) : { playlistId: null, mediaUrl: null },
        tenantPlaylistId: tenantFallbackPlaylistId,
        payloadMediaUrl: opts.overridePayload.mediaUrl || null,
      });
      const placed = placeAlert(
        opts.existingByScreen.get(screen.id) ?? null,
        {
          alertId: opts.alertId,
          scopeType: opts.scopeType,
          scopeId: opts.scopeId,
          type: typeKey || 'CUSTOM',
          severity: opts.severity,
          scopeNote: null,
          playlistId,
          mediaUrl,
          textBlob: drillTextBlob(opts.overridePayload.textBlob, isDrill),
          floorPlanId: null,
          floorZoneId: null,
          scenarioId: null,
          triggeredByUserId: opts.triggeredByUserId,
          triggeredAt,
          expiresAt: expiresAt ? expiresAt.toISOString() : null,
          isDrill,
        },
        opts.sameTarget,
      );
      for (const id of placed.replacedAlertIds) replacedAlertIds.add(id);
      const data = { ...placed.columns, tenantId: opts.tenantId } as any;
      return (this.prisma.client as any).screenEmergencyOverride.upsert({
        where: { screenId: screen.id },
        create: { screenId: screen.id, ...data },
        update: data,
      });
    });
    return { ops, replacedAlertIds: [...replacedAlertIds] };
  }

  /**
   * The screens a GROUP / DEVICE alert reaches (whole displays included) —
   * moved verbatim out of `trigger` (2026-10-10) so a drill can resolve them
   * BEFORE its fast-path dispatch; the live trigger calls it where the inline
   * code was, with the same queries in the same order.
   */
  private async scopeScreens(scopeType: string, scopeId: string, ownedTenantId: string): Promise<any[]> {
    if (scopeType === 'device') {
      // ONE query in the common case: the named row, plus any sides
      // hanging off it. When the operator names the display (or an
      // ordinary single-sided screen) that IS the whole unit, and this is
      // the only read — same cost as before faces existed.
      const named = await this.prisma.client.screen.findMany({
        where: {
          tenantId: ownedTenantId,
          OR: [{ id: scopeId }, { faceOfScreenId: scopeId }],
        },
      });
      const rootId =
        ((named.find((s) => s.id === scopeId) as any)?.faceOfScreenId as string | null) || scopeId;
      const unitRows =
        rootId === scopeId
          ? named
          // They named a SIDE, so the display is elsewhere. One extra read,
          // only in that case, to pick up the front and its other sides.
          : await this.prisma.client.screen.findMany({
              where: {
                tenantId: ownedTenantId,
                OR: [{ id: rootId }, { faceOfScreenId: rootId }],
              },
            });
      // `deviceScopeScreenIds` is the single authority on unit membership,
      // shared with the all-clear so the two can never disagree.
      const inScope = new Set(deviceScopeScreenIds(scopeId, unitRows as any));
      return unitRows.filter((r) => inScope.has(r.id));
    }
    // TENANT-SCOPED (2026-10-05, gap G1). `ownedTenantId` was verified by
    // the caller; a screen of ANOTHER organisation still carrying this
    // group's id from before ISO-01 (2026-08-04) refused cross-tenant binds
    // is not this operator's screen and must never receive their alert.
    const members = await this.prisma.client.screen.findMany({
      where: { tenantId: ownedTenantId, screenGroupId: scopeId },
    });
    // WHOLE DISPLAYS (gap G2): a back side left in another group (or in
    // none) when its front moved still belongs to a display in this group.
    return this.wholeDisplays(ownedTenantId, members as any[]);
  }

  /**
   * Every pane of every display that has a pane in `rows` (2026-10-05).
   *
   * A face is created in its front's group, but group membership is per row:
   * move the front to another group and the back stays where it was. A group
   * alert that lit the front of a double-sided display while the back kept
   * showing the lunch menu is the failure the device scope already closed
   * (`deviceScopeScreenIds`); this closes it for the group scope. One indexed
   * read, tenant-scoped like every other read on this path.
   */
  private async wholeDisplays(tenantId: string, rows: any[]): Promise<any[]> {
    if (rows.length === 0) return rows;
    const roots = [...new Set(rows.map((r) => (r.faceOfScreenId as string | null) || r.id))];
    const unitRows = await this.prisma.client.screen.findMany({
      where: {
        tenantId,
        OR: [{ id: { in: roots } }, { faceOfScreenId: { in: roots } }],
      },
    });
    const byId = new Map<string, any>();
    for (const r of [...rows, ...(unitRows as any[])]) byId.set(r.id, r);
    return [...byId.values()];
  }

  /**
   * Every pane of the display `scopeId` names, for a device-scoped all-clear —
   * the same set `deviceScopeScreenIds` gives the trigger. One query in the
   * common case, a second only when the operator named a SIDE. `scopeId` is
   * ALWAYS included, even if its row could not be read: a failed lookup must
   * never SHRINK the set an all-clear reaches.
   */
  private async deviceUnitScreenIds(tenantId: string, scopeId: string): Promise<string[]> {
    const named = await this.prisma.client.screen.findMany({
      where: { tenantId, OR: [{ id: scopeId }, { faceOfScreenId: scopeId }] },
      select: { id: true, faceOfScreenId: true },
    });
    const rootId = ((named.find((s) => s.id === scopeId) as any)?.faceOfScreenId as string | null) || scopeId;
    const unitRows =
      rootId === scopeId
        ? named
        : await this.prisma.client.screen.findMany({
            where: { tenantId, OR: [{ id: rootId }, { faceOfScreenId: rootId }] },
            select: { id: true, faceOfScreenId: true },
          });
    return Array.from(new Set([scopeId, ...deviceScopeScreenIds(scopeId, unitRows as any)]));
  }

  /** The override rows a set of screens hold right now, keyed by screen. */
  private async overrideRowsFor(tenantId: string | { in: string[] }, screenIds?: string[]): Promise<any[]> {
    if (screenIds && screenIds.length === 0) return [];
    return (this.prisma.client as any).screenEmergencyOverride.findMany({
      where: { tenantId, ...(screenIds ? { screenId: { in: screenIds } } : {}) },
    });
  }

  /**
   * Turn one all-clear into the writes that end EXACTLY the alert(s)
   * `isCleared` matches (2026-10-05 — see alert-stack.ts for the rule).
   *
   * A screen whose shown alert is cleared falls back to the newest alert it
   * was covering; with nothing left its row is deleted. Every write is
   * compare-and-set on the row as it was read (`alertId` + `triggeredAt`), so
   * a trigger that lands on the same screen between this read and the
   * transaction is never overwritten by a plan computed from the old row.
   */
  private planAllClear(
    rows: any[],
    isCleared: (row: any, e: OverrideEntry) => boolean,
  ): { ops: any[]; clearedScreenIds: string[]; restoredScreenIds: string[] } {
    const deletes: Array<{ screenId: string; alertId: string | null; triggeredAt: Date }> = [];
    const ops: any[] = [];
    const clearedScreenIds: string[] = [];
    const restoredScreenIds: string[] = [];
    for (const row of rows) {
      const plan = clearAlert(row, (e) => isCleared(row, e));
      if (plan.kind === 'keep') continue;
      const guard = {
        screenId: row.screenId,
        tenantId: row.tenantId,
        alertId: row.alertId ?? null,
        triggeredAt: row.triggeredAt,
      };
      if (plan.kind === 'delete') {
        deletes.push(guard);
        clearedScreenIds.push(row.screenId);
        continue;
      }
      ops.push(
        (this.prisma.client as any).screenEmergencyOverride.updateMany({
          where: guard,
          data: plan.columns,
        }),
      );
      if (plan.restored) {
        clearedScreenIds.push(row.screenId);
        restoredScreenIds.push(row.screenId);
      }
    }
    if (deletes.length > 0) {
      ops.unshift(
        (this.prisma.client as any).screenEmergencyOverride.deleteMany({
          where: { OR: deletes },
        }),
      );
    }
    return { ops, clearedScreenIds, restoredScreenIds };
  }

  /**
   * SECURITY: Resolve the tenantId that OWNS the given scope and verify the
   * requesting user is allowed to act on it.
   *
   * This is the single access-control gate for all emergency write endpoints.
   * It must be called before any state mutation or pub/sub publish.
   *
   * Resolution + authorisation rules:
   *   - scopeType='tenant' : scopeId IS the tenantId.
   *                          SUPER_ADMIN may target any tenant.
   *                          All others must match their own tenantId.
   *   - scopeType='group'  : look up ScreenGroup.tenantId.
   *                          Caller must own that tenant (same rule as above).
   *   - scopeType='device' : look up Screen.tenantId.
   *                          Caller must own that tenant.
   *   - unknown scopeType  : always 400 — we never guess.
   *
   * 2026-08-03 — HIERARCHY EXTENSION (district-wide propagation).
   * `Tenant` is a tree, and a DISTRICT_ADMIN legitimately needs to reach a
   * school INSIDE their own district (lock down one building, not all seven).
   * The rule is EXTENDED, never bypassed, and only in the DOWNWARD direction:
   *
   *     allow  ⇔  isSuper
   *            ∨  owningTenantId === callerTenantId          (unchanged)
   *            ∨  (caller is DISTRICT_ADMIN                   (NEW)
   *                ∧ owningTenantId is a DESCENDANT of callerTenantId)
   *
   * Nothing previously permitted becomes denied. Crucially, the new clause is
   * strictly downward and role-gated, so it can never be used to escalate:
   *   - A SCHOOL_ADMIN targeting their district → the district is neither
   *     their tenant nor a descendant of it → 403, exactly as before.
   *   - A SCHOOL_ADMIN targeting a SIBLING school → not a descendant → 403.
   *   - A DISTRICT_ADMIN of district A targeting district B (or B's schools)
   *     → not a descendant of A → 403.
   * The walk goes UP from the target (bounded by tree depth, ~2 lookups),
   * never down from the caller, so an admin of a 500-school district pays the
   * same two queries as an admin of a two-school one.
   *
   * Throws:
   *   BadRequestException   — unknown scopeType
   *   NotFoundException     — group/screen id not found in DB
   *   ForbiddenException    — caller does not own the resolved tenant
   *
   * Returns the verified owning tenantId (safe to use for audit rows,
   * pub/sub channels, and DB mutations).
   */
  private async resolveScopeTenant(
    scopeType: string,
    scopeId: string,
    reqUser: any,
  ): Promise<string> {
    const callerTenantId: string =
      reqUser?.tenantId || reqUser?.schoolId || reqUser?.districtId;
    const isSuper: boolean = reqUser?.role === AppRole.SUPER_ADMIN;

    let owningTenantId: string;

    if (scopeType === 'tenant') {
      owningTenantId = scopeId;
    } else if (scopeType === 'group') {
      // ten-ok: ownership RESOLVER — reads tenantId to verify the caller owns it (403 below); SUPER_ADMIN cross-tenant by design
      const group = await this.prisma.client.screenGroup.findUnique({
        where: { id: scopeId },
        select: { tenantId: true },
      });
      if (!group) {
        throw new NotFoundException(`Screen group '${scopeId}' not found`);
      }
      owningTenantId = group.tenantId;
    } else if (scopeType === 'device') {
      // ten-ok: ownership RESOLVER — reads tenantId to verify the caller owns it (403 below); SUPER_ADMIN cross-tenant by design
      const screen = await this.prisma.client.screen.findUnique({
        where: { id: scopeId },
        select: { tenantId: true },
      });
      if (!screen) {
        throw new NotFoundException(`Screen '${scopeId}' not found`);
      }
      if (!screen.tenantId) {
        throw new BadRequestException(`Screen '${scopeId}' is not assigned to a tenant`);
      }
      // screen.tenantId is non-null here — guarded by the throw above.
      owningTenantId = screen.tenantId!;
    } else {
      throw new BadRequestException(
        `Unknown scopeType '${scopeType}'. Must be tenant, group, or device.`,
      );
    }

    // SUPER_ADMIN may act on any tenant; everyone else is strictly
    // confined to their own tenant — or, for a DISTRICT_ADMIN, to a tenant
    // BELOW their own in the hierarchy (see the block comment above).
    if (!isSuper && owningTenantId !== callerTenantId) {
      const mayReachDownward =
        reqUser?.role === AppRole.DISTRICT_ADMIN &&
        !!callerTenantId &&
        (await isDescendantTenant(
          this.prisma.client.tenant as any,
          owningTenantId,
          callerTenantId,
        ));
      if (!mayReachDownward) {
        throw new ForbiddenException(
          'You do not have permission to trigger emergency actions for this scope.',
        );
      }
    }
    // SUPPORT ACCESS (2026-10-11): a VenueOS super admin NEVER triggers or
    // clears a customer's alert without an active, customer-approved grant
    // covering the owning tenant. 403 SUPPORT_ACCESS_REQUIRED otherwise.
    await assertSupportReach(reqUser, owningTenantId);

    return owningTenantId;
  }

  /**
   * @deprecated Use resolveScopeTenant for all write endpoints.
   * Kept only for the read-path (resolveAuditTenantId is now a thin
   * wrapper that trusts the already-verified owningTenantId passed by
   * resolveScopeTenant callers).
   */
  private async resolveAuditTenantId(
    scopeType: string,
    scopeId: string,
    reqUser: any,
  ): Promise<string> {
    try {
      if (scopeType === 'tenant') return scopeId;
      if (scopeType === 'group') {
        // ten-ok: read-path audit-tenant RESOLVER — derives the owning tenant for audit rows; never grants access
        const g = await this.prisma.client.screenGroup.findUnique({
          where: { id: scopeId },
          select: { tenantId: true },
        });
        if (g?.tenantId) return g.tenantId;
      }
      if (scopeType === 'device') {
        // ten-ok: read-path audit-tenant RESOLVER — derives the owning tenant for audit rows; never grants access
        const s = await this.prisma.client.screen.findUnique({
          where: { id: scopeId },
          select: { tenantId: true },
        });
        if (s?.tenantId) return s.tenantId;
      }
    } catch {
      /* fall through to caller's tenant */
    }
    return reqUser?.tenantId || reqUser?.schoolId || reqUser?.districtId || scopeId;
  }

  @Post('trigger')
  @AllowPanicBypass()
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async triggerEmergency(
    @Body(new ZodValidationPipe(TriggerEmergencyInputSchema)) body: TriggerEmergencyInput,
    @Req() req: any,
  ) {
    const { scopeType, scopeId, overridePayload } = body;

    // SECURITY: reject any operator-supplied media URL that isn't on the
    // tenant's storage allowlist (Supabase by default). Without this an
    // admin (legitimate or compromised) could paint file:///etc/hosts or
    // arbitrary attacker content onto every screen in the district.
    assertAllowedEmergencyMediaUrl(overridePayload?.mediaUrl, 'overridePayload.mediaUrl');

    // SECURITY: verify the caller owns the target scope before any mutation.
    // Throws 400 (unknown scopeType), 404 (scope not found), or 403 (cross-tenant).
    const ownedTenantId = await this.resolveScopeTenant(scopeType, scopeId, req.user);

    // SECURITY (Lane-1 re-audit P0): verify the override's playlistId belongs
    // to the scope's tenant — same shape as the panic-settings fix in
    // tenants.controller. Without this a SCHOOL_ADMIN can paste another
    // tenant's playlist UUID and that playlist plays on every screen the
    // trigger reaches.
    if (overridePayload?.playlistId) {
      const ok = await this.prisma.client.playlist.findFirst({
        where: { id: overridePayload.playlistId, tenantId: ownedTenantId },
        select: { id: true },
      });
      if (!ok) {
        throw new NotFoundException(
          `Playlist not found in this tenant: ${overridePayload.playlistId}`,
        );
      }
    }

    const overrideId = overridePayload.overrideId || `ovr_${crypto.randomUUID()}`;
    const severity = overridePayload.severity || 'CRITICAL';
    // ── EMERGENCY DRILLS (2026-10-10) ────────────────────────────────────
    // `isDrill` is read ONCE here and never inferred anywhere else. Only the
    // JSON literal `true` is a drill; every request that does not say so is
    // a LIVE alert and takes the exact path it always took. The signed push
    // carries `isDrill: true` only on a drill, so a live OVERRIDE envelope is
    // byte-for-byte what it was; the text is prefixed "DRILL — " so an old
    // cached player bundle says so without knowing the field.
    const isDrill = overridePayload.isDrill === true;
    const auditAction = isDrill ? DRILL_TRIGGER_ACTION : 'TRIGGER_EMERGENCY';
    const message = {
      type: 'OVERRIDE',
      payload: {
        overrideId,
        severity,
        type: overridePayload.type,
        playlistId: overridePayload.playlistId,
        mediaUrl: overridePayload.mediaUrl,
        textBlob: isDrill ? (drillTextBlob(overridePayload.textBlob, true) ?? undefined) : overridePayload.textBlob,
        expiresAt: overridePayload.expiresAt || (Math.floor(Date.now() / 1000) + 3600), // 1 hr default
        ...(isDrill ? { isDrill: true } : {}),
      }
    };

    // ── LIFE-SAFETY FAST PATH (2026-08-15) ──────────────────────────────
    // Sign HERE, not after the writes. `message.payload` is complete and
    // validated at this point and is never mutated again before dispatch,
    // so the envelope can be built before any persistence happens.
    //
    // WHY THIS MOVED. The fan-out used to run only AFTER
    // `$transaction(...)` committed. That coupled the fastest path to a
    // screen (Redis -> WS, single-digit ms) to the slowest thing in the
    // request (a multi-statement write over a link measured at a ~333ms
    // per-query floor). On 2026-08-15 a Supabase pooler stall queued
    // queries for 4.5s with the database otherwise idle; a lockdown fired
    // in that window would have sat unsent for the whole stall, and with
    // `pool_timeout=20` a deeper stall means the publish never happens at
    // all — the operator sees an error and NOT ONE SCREEN was told.
    //
    // Now the dispatch STARTS as soon as the channel list is known and runs
    // concurrently with persistence; we await it after the writes so the
    // response still reflects the true dispatch outcome. Ordering the two
    // this way is the correct life-safety trade: "shown on the wall but not
    // yet recorded" is recoverable, "recorded but never shown" is not.
    // AuditLog is still written unconditionally (CLAUDE.md) — it simply no
    // longer gates delivery.
    const signedMessage = this.signer.signMessage('OVERRIDE', message.payload);
    let fanout: Promise<void> | null = null;

    // Every tenant this trigger actually reached. For a leaf school that's
    // just the school; for a district it's the district PLUS every
    // non-archived descendant. Post-commit side effects (manifest-cache
    // invalidation, pub/sub fan-out, webhooks, GPIO lamps) all iterate this
    // list rather than the single targeted id — that was the whole bug.
    let affectedTenantIds: string[] = [];
    // 2026-12-02 — tenant scope: the tenants that hold this alert UNDER a
    // higher one their screens keep showing (tenant-alert-stack.ts).
    let coveredTenantIds: string[] | undefined;
    // Group / device scope only: how many screens the alert took over
    // (whole displays included), so the operator UI can report it.
    let affectedScreenCount: number | undefined;
    // …and which, for the interruption ledger (written after everything below).
    let ledgerScreens: Array<{ id: string; tenantId: string | null }> | null = null;

    // If targeting a tenant (e.g., a school), update its emergencyStatus persistently
    if (scopeType === 'tenant') {
      // ── DISTRICT FAN-OUT (2026-08-03) ───────────────────────────────────
      // Walk DOWN the hierarchy and treat every descendant as an affected
      // tenant in its own right. See tenant-hierarchy.ts for why fan-out
      // beats inheritance here; the short version is that each school owns
      // its own drilled panic playlists, its own Sprint-8b per-screen config,
      // its own WS channel and its own audit trail — and a per-tenant write
      // is the only thing that gets all four right at once.
      //
      // 2026-12-02 — EVERY TENANT KEEPS EVERY TENANT-WIDE ALERT AIMED AT IT
      // (tenant-alert-stack.ts). A school may already hold its own alert when
      // the district raises one (or the reverse), so whether THIS alert is
      // what a tenant's screens show depends on what that tenant holds. The
      // rows are read BEFORE the dispatch, so the signed push goes only where
      // this alert is what the manifest will show: every row, the root's
      // included, in the walk's own queries (`collectSubtreeTenantRows`). If
      // the walk did not return the root's row it is "unknown": the push then
      // goes to every tenant (in doubt, the alert), and the root is read
      // below, after the dispatch, exactly where it always was.
      //
      // 2026-12-04 — THE DISPATCH WAITS FOR NOTHING BUT THE WALK, as before
      // alerts stacked (the same number of round trips, no separate read).
      //   - An alert nothing can outrank (`tenantAlertCanBeOutranked` false:
      //     live, top severity, top type) is decided from the walk's rows
      //     alone, and no ancestor is read at all.
      //   - Any other alert uses the ancestors' answer only if it is ALREADY
      //     IN when the walk ends (`outsideNow`: the read's answer, or the
      //     manifest's cached rows). If it is not, the alert goes out now and
      //     is put right after the commit: a tenant whose manifest shows a
      //     higher alert then gets that alert's signed OVERRIDE and its
      //     revision (dispatch, then correct).
      const stackOff = tenantAlertStackDisabled();
      const canBeOutranked =
        !stackOff &&
        tenantAlertCanBeOutranked({
          isDrill,
          severity,
          type: overridePayload.type ? String(overridePayload.type).toUpperCase() : null,
        });
      // The scope's ancestors, read as soon as the walk's first level names
      // the root's parent: an ancestor's higher alert is what the manifest
      // shows on these screens, so this alert is not pushed there. Not read
      // for an alert nothing can outrank (or with the stack switched off,
      // where a tenant's own alert is always what its manifest shows).
      let outsideSoFar: ReturnType<typeof answeredSoFar<any[] | null>> | null = null;
      const { root: rootFirstRead, descendants: descendantRows } =
        await collectSubtreeTenantRows(this.prisma.client.tenant as any, scopeId, (row) => {
          if (!canBeOutranked) return;
          outsideSoFar = answeredSoFar(this.readScopeAncestors(parentIdOf(row)));
        });
      const descendantTenantIds = descendantRows.map((r) => r.id);
      affectedTenantIds = [scopeId, ...descendantTenantIds];

      // A drill never goes out while a live alert is active ANYWHERE in the
      // organisation ("live alerts always win"). Checked BEFORE the fast-path
      // dispatch below so a refused drill reaches no screen.
      if (isDrill) await this.refuseDrillOverLiveAlert({ tenantId: scopeId });

      const rootKnown = rootFirstRead !== undefined;
      // Every tenant's row as last read, keyed by id (full rows: each
      // tenant's own panic playlists and location-mode opt-in ride on it).
      let tenantRowsById = new Map<string, any>([
        [scopeId, rootFirstRead ?? null],
        ...descendantRows.map((r) => [r.id, r] as [string, any]),
      ]);

      // EMG-01 — the alert's raise time, the same instant on every tenant.
      const tenantTriggeredAt = new Date();
      // This alert as each tenant will hold it; the playlists are filled in
      // per tenant below (they never change which alert ranks higher).
      const incomingAlert: TenantAlertEntry = {
        alertId: overrideId,
        originTenantId: scopeId,
        severity,
        type: overridePayload.type ? String(overridePayload.type).toUpperCase() : null,
        playlistId: null,
        portraitPlaylistId: null,
        isDrill,
        triggeredAt: tenantTriggeredAt.toISOString(),
      };
      /** Where this alert lands on each tenant, from the rows as read. */
      const placeOnSubtree = (
        rows: Map<string, any>,
        entryFor: (tid: string) => TenantAlertEntry,
      ) => {
        const rootStack = tenantStackFromRow(rows.get(scopeId));
        return new Map(
          affectedTenantIds.map((tid) => [
            tid,
            placeTenantAlert(
              tenantStackFromRow(rows.get(tid)),
              entryFor(tid),
              sameTargetFor(scopeId, rootStack, tid),
              // A LIVE alert ends every drill it lands on, shown or covered,
              // so no drill comes back when it clears.
              { stackDisabled: stackOff, liveEndsDrills: !isDrill },
            ),
          ]),
        );
      };
      /**
       * The ancestors' rows without waiting: the read's answer if it is in,
       * else the manifest's cached rows if every hop is cached; null = not
       * known yet.
       */
      const outsideNow = (): any[] | null => {
        if (!canBeOutranked) return [];
        if (outsideSoFar?.answered && outsideSoFar.value) return outsideSoFar.value;
        const root = tenantRowsById.get(scopeId);
        return root ? cachedAncestorAlertChain(parentIdOf(root)) : null;
      };
      const firstPlacement = placeOnSubtree(tenantRowsById, () => incomingAlert);
      // Never awaited here: what the ancestors' read has answered by now.
      const outsideAtDispatch = outsideNow();
      const subtreeSet = new Set(affectedTenantIds);
      /**
       * Each tenant's push decision from a placement and the ancestors' rows
       * (null = not known): the signed push goes where this alert is what
       * the manifest will show; elsewhere the revision describes the alert
       * the manifest shows (`glassAlertFor`). Not known = the push goes out.
       */
      const glassDecision = (
        placement: typeof firstPlacement,
        tid: string,
        outsideAncestors: readonly any[] | null,
      ) => {
        const placed = placement.get(tid)!;
        const glass = glassAlertFor(
          tid,
          subtreeSet,
          (id) => placement.get(id)?.stack.shown ?? null,
          (id) => parentIdOf(tenantRowsById.get(id)),
          outsideAncestors,
          stackOff,
        );
        const push = placed.wins && !glass.fromAncestor;
        return {
          push,
          shown: placed.stack.shown,
          outrankedBy: glass.fromAncestor ? glass.entry : null,
          descriptor: push
            ? raiseDescriptor
            : tenantAlertDescriptor(glass.known ? glass.entry : placed.stack.shown),
        };
      };

      // Channels are known the instant the subtree is resolved — dispatch
      // now, in parallel with everything below. Cache invalidation rides
      // along because it is synchronous in-memory work that must not be
      // stranded behind the writes either.
      // ── RAISE FAST-PATH DESCRIPTOR (P0-7 #2, 2026-09-05) ────────────────
      // The exact flat shape the manifest's emergency branch emits for a
      // TENANT-scoped alert on a screen with no per-screen override:
      //   effectiveType     = tenant.emergencyType   ← overridePayload.type
      //   effectiveSeverity = tenant.emergencyStatus ← severity
      //   scopeNote         = null   (only a ScreenEmergencyOverride has one)
      //   scope             = 'tenant'
      //   expiresAt         = absent (only a per-screen override emits one)
      // Both writes happen a few lines below (`emergencyStatus: severity`,
      // `emergencyType: overridePayload.type`), so what a screen raises from
      // the rev body is byte-identical to what its next manifest re-asserts —
      // no visible flip when the manifest lands. Tenant scope ONLY: see the
      // header of `emergency-rev.ts` for why a group/device trigger must not
      // mint one.
      const raiseDescriptor: EmergencyAlertDescriptor | null =
        typeof overridePayload.type === 'string' && overridePayload.type.length > 0
          ? {
              type: overridePayload.type,
              severity,
              scopeNote: null,
              scope: 'tenant',
              expiresAt: null,
              ...(isDrill ? { isDrill: true } : {}),
            }
          : null;
      const firstDecision = new Map(
        affectedTenantIds.map((tid) => [
          tid,
          glassDecision(firstPlacement, tid, outsideAtDispatch),
        ]),
      );
      // Every tenant when the root row is not known; otherwise where this
      // alert is what the manifest shows. For an alert nothing can outrank
      // that is every tenant too, from the walk's rows alone (no ancestor
      // counts) — except one that holds an equal alert raised later, which
      // keeps its own.
      const pushedTenantIds = new Set(
        affectedTenantIds.filter((tid) => !rootKnown || firstDecision.get(tid)!.push),
      );
      /** The descriptor each tenant's revision was moved with at the dispatch. */
      const firstDescriptor = new Map(
        affectedTenantIds.map((tid) => [
          tid,
          pushedTenantIds.has(tid) ? raiseDescriptor : firstDecision.get(tid)!.descriptor,
        ]),
      );
      for (const tid of affectedTenantIds) {
        invalidateTenantState(tid);
        // Synchronous, local-first: the revision has moved before the next
        // line builds the fan-out, so a screen polling `emergency-rev` in
        // this same millisecond already sees "changed" and — since P0-7 #2 —
        // gets the alert itself in that same response, with no manifest
        // round-trip needed to raise it. A tenant whose screens keep a
        // higher alert this one only joins (2026-12-02) gets THAT alert's
        // descriptor: an alert is up there, and it is not this one.
        bumpTenantEmergencyEpoch({ redis: this.redisService }, tid, {
          active: true,
          alert: firstDescriptor.get(tid)!,
        });
      }
      fanout = this.dispatchEmergencyFanout(
        affectedTenantIds
          .filter((tid) => pushedTenantIds.has(tid))
          .map((tid) => `tenant:${tid}`),
        signedMessage,
        { scopeType, overrideId, userId: req.user?.id },
      );

      const explicitPlaylistId = !!overridePayload.playlistId;
      const typeKey = this.emergencyTypeKey(overridePayload.type);

      // The root row, if the walk did not return it: read here, after the
      // dispatch, exactly where it always was (a failure fails the request,
      // as it always did — the screens already have the alert).
      if (!rootKnown) {
        tenantRowsById.set(
          scopeId,
          await this.prisma.client.tenant.findUnique({ where: { id: scopeId } }),
        );
      }
      const tenantInfoById = tenantRowsById;
      // Sprint-8b location-based mode is a PER-TENANT opt-in, so only the
      // tenants that enabled it need their screens loaded. Single-tenant
      // shape is preserved verbatim; the subtree shape collapses to one
      // findMany that we then group by tenantId.
      const locationModeTenantIds = affectedTenantIds.filter(
        (tid) => !!tenantInfoById.get(tid)?.locationBasedEmergencyEnabled,
      );
      const screensByTenant = new Map<string, any[]>();
      if (locationModeTenantIds.length === 1 && locationModeTenantIds[0] === scopeId) {
        screensByTenant.set(
          scopeId,
          await this.prisma.client.screen.findMany({ where: { tenantId: scopeId } }),
        );
      } else if (locationModeTenantIds.length > 0) {
        const rows = await this.prisma.client.screen.findMany({
          where: { tenantId: { in: locationModeTenantIds } },
        });
        for (const s of rows as any[]) {
          const list = screensByTenant.get(s.tenantId) ?? [];
          list.push(s);
          screensByTenant.set(s.tenantId, list);
        }
      }
      // 2026-10-05 — location-based rows are written per screen, so they can
      // land on a screen that is carrying a group or one-screen alert. Read
      // what those screens hold so the alert is kept UNDERNEATH this one and
      // comes back when this one clears (alert-stack.ts, gap G5). Only the
      // location-mode tenants pay this read — it is the only path that writes
      // rows on a tenant-scoped trigger.
      const existingLocationRows = new Map<string, any>(
        locationModeTenantIds.length > 0
          ? (await this.overrideRowsFor({ in: locationModeTenantIds })).map((r: any) => [r.screenId, r])
          : [],
      );
      // EMG-01 — the same instant as the tenant-wide alert's raise time.
      const locationTriggeredAt = tenantTriggeredAt.toISOString();
      const locationExpiresAt = this.emergencyExpiresAt(overridePayload.expiresAt);

      // Build the whole subtree's writes, then commit them in ONE
      // transaction. All-or-nothing across the district: a fan-out that
      // locked down four schools and failed on the fifth would be worse
      // than one that failed outright, because the operator would believe
      // the district was covered.
      //
      // 2026-12-02 — every tenant row write is a compare-and-set on what was
      // read (`emergencyStackRev` and the alert on the screens). A concurrent
      // trigger or all-clear makes it match no row (P2025): the batch rolls
      // back, the rows are read again and the writes rebuilt. The LAST
      // attempt is unconditional, as every trigger write was before: a
      // trigger is never failed by contention.
      const buildSubtreeOps = async (rows: Map<string, any>, guarded: boolean) => {
      const subtreeOps: any[] = [];
      const rootStackNow = tenantStackFromRow(rows.get(scopeId));
      const placement = new Map<string, ReturnType<typeof placeTenantAlert>>();

      for (const affectedTenantId of affectedTenantIds) {
        const tenantInfo = rows.get(affectedTenantId) ?? null;
        const isOriginTenant = affectedTenantId === scopeId;

        let activePlaylistId = overridePayload.playlistId || null;
        // Portrait variant resolved alongside the landscape playlist so
        // each screen can auto-pick the right one at manifest time.
        // null-safe: if a tenant hasn't configured a portrait variant,
        // this stays null and the manifest falls back to landscape.
        let activePortraitPlaylistId: string | null = null;

        // If no playlist was explicitly provided, auto-resolve based on
        // the configured Panic Button content for this panic type — READ
        // OFF THIS TENANT'S OWN ROW, so each school in the district plays
        // the lockdown content that school rehearsed. An explicit
        // playlistId from the operator still wins everywhere (it was
        // ownership-checked against the district above).
        // Drill: the type's DRILL playlists when any has content, else the
        // LIVE pair (emergency-drill.ts). Live: the live pair, unchanged.
        let panicSource: 'live' | 'drill' = 'live';
        if (tenantInfo) {
          const tenantPlaylists = await this.resolveTriggerPlaylists(tenantInfo, overridePayload.type, isDrill);
          panicSource = tenantPlaylists.source;
          if (!activePlaylistId) {
            activePlaylistId = tenantPlaylists.landscape;
            activePortraitPlaylistId = tenantPlaylists.portrait;
          } else if (!explicitPlaylistId) {
            activePortraitPlaylistId = tenantPlaylists.portrait;
          }
        }

        // Where this alert lands on THIS tenant: shown, or covered by a
        // higher alert the tenant already holds (tenant-alert-stack.ts).
        const readStack = tenantStackFromRow(tenantInfo);
        const placed = placeTenantAlert(
          readStack,
          {
            ...incomingAlert,
            playlistId: activePlaylistId || null,
            portraitPlaylistId: activePortraitPlaylistId || null,
          },
          sameTargetFor(scopeId, rootStackNow, affectedTenantId),
          { stackDisabled: stackOff, liveEndsDrills: !isDrill },
        );
        placement.set(affectedTenantId, placed);
        const glassOfThis = glassDecision(placement, affectedTenantId, outsideNow());
        const stackCols = tenantStackColumns(placed.stack);
        // The tenant-wide alerts this tenant still holds: their per-screen
        // rows stay; every other tenant-wide entry on its screens is replaced.
        const heldAlertIds = new Set(
          stackEntries(placed.stack)
            .map((e) => e.alertId)
            .filter((id): id is string => !!id),
        );

        const locationBasedOverrides: any[] = [];
        let locationScreenCount = 0;
        let locationSpecificCount = 0;

        if (tenantInfo?.locationBasedEmergencyEnabled) {
          const screens = screensByTenant.get(affectedTenantId) ?? [];
          locationScreenCount = screens.length;

          for (const screen of screens) {
            const isPortrait = this.isPortraitScreen(screen, tenantInfo);
            const screenContent = this.pickScreenEmergencyContent(screen, typeKey, isPortrait);
            const tenantFallbackPlaylistId = isPortrait
              ? (activePortraitPlaylistId || activePlaylistId || null)
              : (activePlaylistId || activePortraitPlaylistId || null);

            if (screenContent.playlistId || screenContent.mediaUrl) {
              locationSpecificCount += 1;
            }

            // One precedence for every path (emergency-drill.ts). Drill: the
            // screen's own DRILL content → the tenant's DRILL content → the
            // live precedence. Live: the screen's live content, then the
            // tenant pair — exactly as before. (No `explicitPlaylistId` here:
            // on this path an explicit playlist already rides inside
            // `tenantFallbackPlaylistId`, as it always has.)
            const { playlistId, mediaUrl } = resolveScreenAlertContent({
              isDrill,
              tenantSource: panicSource,
              screenLive: screenContent,
              screenDrill: isDrill ? pickScreenDrillContent(screen, typeKey, isPortrait) : { playlistId: null, mediaUrl: null },
              tenantPlaylistId: tenantFallbackPlaylistId,
              payloadMediaUrl: overridePayload.mediaUrl || null,
            });

            // Same content as always; what changed (2026-10-05) is that the
            // row now records it belongs to THIS tenant-wide alert, and keeps
            // a group / one-screen alert it lands on underneath it. An older
            // tenant-wide alert is replaced, exactly like the Tenant row is.
            // 2026-12-02 — "older" now means one the tenant no longer holds;
            // and where a higher tenant-wide alert covers this one, the row
            // takes this one UNDER it, so the screen shows what the tenant
            // shows and gets this alert back when that one clears.
            const rowEntry: OverrideEntry = {
              alertId: overrideId,
              scopeType: 'tenant',
              scopeId: affectedTenantId,
              type: typeKey || 'CUSTOM',
              severity,
              scopeNote: null,
              playlistId,
              mediaUrl,
              textBlob: drillTextBlob(overridePayload.textBlob, isDrill),
              floorPlanId: null,
              floorZoneId: null,
              scenarioId: null,
              triggeredByUserId: req.user?.id || 'admin_system',
              triggeredAt: locationTriggeredAt,
              expiresAt: locationExpiresAt ? locationExpiresAt.toISOString() : null,
              isDrill,
            };
            const replacesOnRow = (e: OverrideEntry) =>
              e.scopeType === 'tenant' && (stackOff || !e.alertId || !heldAlertIds.has(e.alertId));
            const onRow = placed.wins
              ? placeAlert(existingLocationRows.get(screen.id) ?? null, rowEntry, replacesOnRow)
              : placeAlertUnder(
                  existingLocationRows.get(screen.id) ?? null,
                  rowEntry,
                  replacesOnRow,
                  placed.stack.shown?.alertId ?? null,
                );
            const rowData = { ...onRow.columns, tenantId: affectedTenantId } as any;
            locationBasedOverrides.push((this.prisma.client as any).screenEmergencyOverride.upsert({
              where: { screenId: screen.id },
              create: { screenId: screen.id, ...rowData },
              update: rowData,
            }));
          }
        }

        // Wrap state mutation + audit in one transaction so a concurrent
        // trigger or all-clear can't leave the Tenant in a half-updated
        // state where emergencyStatus says CRITICAL but emergencyPlaylistId
        // is null (or vice versa). All-or-nothing. Both orientation
        // pointers flip together so portrait + landscape screens see the
        // same emergency transition at the same moment.
        subtreeOps.push(
          this.prisma.client.tenant.update({
            // 2026-12-02 — compare-and-set on the row as read (see above).
            where: (guarded
              ? {
                  id: affectedTenantId,
                  emergencyStackRev: readStack.rev,
                  emergencyAlertId: readStack.shown?.alertId ?? null,
                }
              : { id: affectedTenantId }) as any,
            // The alert the tenant's screens show — this one, or the higher
            // one it already held — and the alerts it covers.
            data: {
              emergencyStatus: stackCols.emergencyStatus,
              // 2026-07-25 — persist the INCIDENT TYPE too. emergencyStatus holds
              // the SEVERITY, and Severity/OverrideIncidentType are disjoint enums,
              // so without this the type was lost on a tenant-scope trigger and the
              // manifest fell back to the severity — screens rendered "CRITICAL
              // PROTOCOL ACTIVE" instead of LOCKDOWN or EVACUATE. (Upper-case:
              // `incomingAlert.type`.)
              emergencyType: stackCols.emergencyType,
              emergencyPlaylistId: stackCols.emergencyPlaylistId,
              emergencyPortraitPlaylistId: stackCols.emergencyPortraitPlaylistId,
              // 2026-10-10 — a live trigger writes `false` here, and a live
              // alert ends every drill the tenant holds (`liveEndsDrills`).
              emergencyIsDrill: stackCols.emergencyIsDrill,
              // 2026-11-21 (EMG-01) — WHICH alert the screens show, in the same
              // write as the status: the tenant all-clear compares against it.
              // A district alert writes its one id on every descendant it is
              // shown on.
              emergencyAlertId: stackCols.emergencyAlertId,
              emergencyTriggeredAt: stackCols.emergencyTriggeredAt,
              // 2026-12-02 — who raised it, what it covers, and the revision.
              emergencyOriginTenantId: stackCols.emergencyOriginTenantId,
              emergencyDisplaced: (stackCols.emergencyDisplaced ?? Prisma.DbNull) as any,
              emergencyStackRev: { increment: 1 },
            } as any,
          }),
          // AUDIT: one immutable row PER AFFECTED TENANT. The forensic
          // question "who locked down this school, and when" has to be
          // answerable from that school's own activity trail — a single
          // district row would make the answer wrong for the other six.
          // `propagatedFromTenantId` links each child row back to the
          // district action that caused it.
          this.prisma.client.auditLog.create({
            data: {
              action: auditAction,
              targetType: scopeType,
              targetId: affectedTenantId,
              tenantId: affectedTenantId,
              userId: req.user?.id,
              details: JSON.stringify({
                overrideId,
                severity,
                type: typeKey,
                isDrill,
                // Which columns the content came from: a drill that fell back
                // to live content says so here.
                contentSource: panicSource,
                playlistId: activePlaylistId,
                portraitPlaylistId: activePortraitPlaylistId,
                locationBasedEnabled: !!tenantInfo?.locationBasedEmergencyEnabled,
                locationScreenCount,
                locationSpecificCount,
                triggeredByTenant: req.user?.tenantId,
                // Hierarchy provenance — present on the origin row too so a
                // reader never has to infer it from absence.
                originTenantId: scopeId,
                propagatedFromTenantId: isOriginTenant ? null : scopeId,
                subtreeTenantCount: affectedTenantIds.length,
                // 2026-12-02 — whether this alert is what the tenant's screens
                // show, or the higher alert that covers it there; and any
                // alert it ended on this tenant (an escalation from the same
                // origin, a drill a live alert ended, the lowest alert past
                // the bound).
                // (An ancestor's higher alert, which the manifest shows over
                // the tenant's own, counts as covering it too.)
                shownOnGlass: glassOfThis.push,
                ...(glassOfThis.push
                  ? {}
                  : {
                      coveredBy: describeTenantAlertEntry(
                        glassOfThis.outrankedBy ?? placed.stack.shown,
                      ),
                    }),
                replacedAlertIds: placed.replaced.map((e) => e.alertId),
                ...(placed.endedDrills.length > 0
                  ? { endedDrillAlertIds: placed.endedDrills.map((e) => e.alertId) }
                  : {}),
                ...(placed.dropped.length > 0
                  ? { droppedAlertIds: placed.dropped.map((e) => e.alertId) }
                  : {}),
                ...(stackOff ? { alertStackDisabled: true } : {}),
                // Sent with a panic phone: which one, and from where.
                ...panicDeviceAuditFields(req.user),
              }),
            },
          }),
          ...locationBasedOverrides,
        );
      }
      return { ops: subtreeOps, placement };
      };

      let committedPlacement = firstPlacement;
      for (let attempt = 1; ; attempt++) {
        const guarded = attempt < TENANT_STACK_WRITE_ATTEMPTS;
        const built = await buildSubtreeOps(tenantRowsById, guarded);
        try {
          await this.prisma.client.$transaction(built.ops);
          committedPlacement = built.placement;
          break;
        } catch (e) {
          if (!guarded || !isRecordNotFound(e)) throw e;
          // Another write moved a row between the read and this commit:
          // read every row again and rebuild.
          const fresh = (await this.prisma.client.tenant.findMany({
            where: { id: { in: affectedTenantIds } },
          })) as any[];
          tenantRowsById = new Map(fresh.map((r) => [r.id as string, r]));
        }
      }
      // 2026-10-26 — invalidate AGAIN now that the rows are committed. The
      // invalidation above ran before the commit, and the fan-out it sits
      // next to makes every screen read its manifest while the transaction
      // is in flight: a read that reached Postgres pre-commit wrote the OLD
      // row back into the 2 s cache. With the epoch guard in
      // manifest-hot-cache.ts this second call makes every such read
      // uncacheable, so no screen is served the pre-trigger state after the
      // trigger has landed. First thing after the commit: nothing below
      // (the ancestors' read least of all) may widen that window.
      for (const tid of affectedTenantIds) invalidateTenantState(tid);
      // ── After the commit: put every push and revision right. ────────────
      /** The descriptor each tenant's revision carries now. */
      const descriptorNow = new Map(firstDescriptor);
      /** Decide from the committed rows, and move each revision that would say something else. */
      const decideCommitted = (outsideAncestors: readonly any[] | null) => {
        const decision = new Map(
          affectedTenantIds.map((tid) => [
            tid,
            glassDecision(committedPlacement, tid, outsideAncestors),
          ]),
        );
        for (const tid of affectedTenantIds) {
          const now = decision.get(tid)!;
          if (JSON.stringify(now.descriptor) === JSON.stringify(descriptorNow.get(tid))) continue;
          descriptorNow.set(tid, now.descriptor);
          bumpTenantEmergencyEpoch({ redis: this.redisService }, tid, {
            active: true,
            alert: now.descriptor,
          });
        }
        return decision;
      };
      // At once, with what is known without waiting: the revisions carry
      // what was written before any read is awaited.
      let outsideCommitted = outsideNow();
      let committedDecision = decideCommitted(outsideCommitted);
      // Then the ancestors, now that nothing waits on them: the answer the
      // dispatch did not have, or — where an ancestor's alert kept this one
      // off a tenant's screens — a fresh read past the cache, so an ancestor
      // alert that ended while this trigger ran does not keep it off them.
      // A fresh read that fails or runs out of time is "not known": the
      // cached rows are not trusted to withhold a push, so the push goes out
      // (in doubt, the alert).
      if (canBeOutranked) {
        const heldBackFromAbove =
          outsideCommitted !== null &&
          affectedTenantIds.some((tid) => committedDecision.get(tid)!.outrankedBy !== null);
        if (outsideCommitted === null || heldBackFromAbove) {
          outsideCommitted = await this.readScopeAncestors(
            parentIdOf(tenantRowsById.get(scopeId)),
            { fresh: heldBackFromAbove },
          );
          committedDecision = decideCommitted(outsideCommitted);
        }
      }
      // A tenant where this alert turned out to be on top only at commit (a
      // higher alert ended meanwhile) gets the signed push now.
      const latePushIds = affectedTenantIds.filter(
        (tid) => committedDecision.get(tid)!.push && !pushedTenantIds.has(tid),
      );
      // A tenant that got the push, and whose manifest shows a higher alert
      // (its own row's, or an ancestor's the dispatch did not wait for), gets
      // THAT alert's signed OVERRIDE: it never releases anything, and the
      // manifest the player re-reads on it already shows that alert.
      const corrections: Promise<void>[] = [];
      for (const tid of affectedTenantIds) {
        const now = committedDecision.get(tid)!;
        if (now.push || !pushedTenantIds.has(tid)) continue;
        const onGlass = now.outrankedBy ?? now.shown;
        if (!onGlass || onGlass.alertId === overrideId) continue;
        corrections.push(
          this.dispatchEmergencyFanout(
            [`tenant:${tid}`],
            this.signer.signMessage('OVERRIDE', restoredOverridePayload(onGlass)),
            {
              scopeType,
              overrideId: onGlass.alertId ?? overrideId,
              userId: req.user?.id,
              action: 'higher-alert-after-trigger',
            },
          ),
        );
      }
      if (latePushIds.length > 0 || corrections.length > 0) {
        const firstFanout = fanout;
        const late =
          latePushIds.length > 0
            ? this.dispatchEmergencyFanout(
                latePushIds.map((tid) => `tenant:${tid}`),
                signedMessage,
                { scopeType, overrideId, userId: req.user?.id },
              )
            : Promise.resolve();
        fanout = Promise.all([firstFanout, late, ...corrections]).then(() => undefined);
      }
      coveredTenantIds = affectedTenantIds.filter((tid) => !committedDecision.get(tid)!.push);
    } else {
      // Non-tenant scope (group / device). Persist per-screen
      // ScreenEmergencyOverride rows so the HTTP-poll manifest backstop ALSO
      // reflects this emergency — not just the realtime WS/SSE fan-out.
      // Previously this branch wrote only an audit row, so the manifest
      // (Tenant.emergencyStatus — untouched here — plus per-screen overrides)
      // showed nothing for a group/device lockdown: a poll-only kiosk (WS AND
      // SSE both blocked) missed it entirely. The most degraded screen must
      // not be the one that misses the lockdown. (2026-06-01.)
      // Group/device scope needs NO lookup to know its channel, so the
      // dispatch goes out before this branch touches the database at all.
      //
      // The revision moves for the WHOLE owning tenant even though only some
      // of its screens are targeted: the epoch is per tenant, the alert is
      // per screen, and over-invalidating costs the untargeted screens one
      // manifest fetch each while under-invalidating would leave a targeted
      // screen on a 304. `active` is deliberately NOT asserted here — a
      // group/device trigger does not put the TENANT into an alert, and the
      // per-screen record picks the real state up on the next manifest build.
      // Drills (2026-10-10): refused BEFORE the fast-path dispatch while a
      // live alert is active anywhere in the organisation, so a refused drill
      // reaches no screen; the live path keeps its dispatch-first order.
      if (isDrill) await this.refuseDrillOverLiveAlert({ tenantId: ownedTenantId });
      bumpTenantEmergencyEpoch({ redis: this.redisService }, ownedTenantId);
      fanout = this.dispatchEmergencyFanout(
        [`${scopeType}:${scopeId}`],
        signedMessage,
        { scopeType, overrideId, userId: req.user?.id },
      );

      // ── Double-sided displays: a device scope means the DISPLAY ────────
      //
      // `scopeId` names one Screen row, which on a double-sided unit is ONE
      // PANE. Both sides are in the room and both must carry the alert, so
      // the scope expands to the primary and every face (and, if the
      // operator named a face, to its primary and siblings too).
      //
      // The query is tenant-scoped: `ownedTenantId` was verified above, and
      // an alert must never be able to reach a row outside it.
      const affectedScreens: any[] = await this.scopeScreens(scopeType, scopeId, ownedTenantId);

      // Push to every pane the scope channel cannot reach. Device scope: the
      // OTHER sides of the named display. Group scope: a side that sits
      // outside the group (the gateway matches `group:` on the device's own
      // group). Each is its own Screen row with its own device channel.
      // Best-effort exactly like the primary fan-out — the per-screen override
      // rows written below are what the HTTP polling backstop reads, so a dead
      // push channel still delivers the alert.
      const extraChannels = affectedScreens
        .filter((s) => (scopeType === 'device' ? s.id !== scopeId : s.screenGroupId !== scopeId))
        .map((s) => `device:${s.id}`);
      if (extraChannels.length) {
        await this.dispatchEmergencyFanout(extraChannels, signedMessage, {
          scopeType,
          overrideId,
          userId: req.user?.id,
        });
      }

      const tenantForFallback = await this.prisma.client.tenant.findUnique({ where: { id: ownedTenantId } });
      const panic = await this.resolveTriggerPlaylists(tenantForFallback as any, overridePayload.type, isDrill);

      // What these screens are showing right now — kept underneath this alert
      // so its all-clear can hand each screen back (alert-stack.ts, gap G5).
      const affectedIds = affectedScreens.map((s) => s.id as string);
      const existingByScreen = new Map<string, any>(
        (await this.overrideRowsFor(ownedTenantId, affectedIds)).map((r: any) => [r.screenId, r]),
      );
      // A new alert on the SAME target replaces the old one (escalating the
      // gym from Hold to Lockdown ends the Hold). For a device that is any
      // pane of the same display, whichever side the operator named.
      const unitIds = new Set(affectedIds);
      const sameTarget = (e: OverrideEntry) =>
        scopeType === 'device'
          ? e.scopeType === 'device' && !!e.scopeId && unitIds.has(e.scopeId)
          : e.scopeType === 'group' && e.scopeId === scopeId;

      const { ops: overrideUpserts, replacedAlertIds } = this.buildScreenEmergencyUpserts(affectedScreens, {
        tenantId: ownedTenantId,
        severity,
        overridePayload,
        panicLandscape: panic.landscape,
        panicPortrait: panic.portrait,
        triggeredByUserId: req.user?.id || 'admin_system',
        alertId: overrideId,
        scopeType: scopeType as AlertScopeType,
        scopeId,
        existingByScreen,
        sameTarget,
        isDrill,
        panicSource: panic.source,
      });
      affectedScreenCount = affectedScreens.length;
      ledgerScreens = affectedScreens.map((s: any) => ({ id: s.id as string, tenantId: (s.tenantId as string | null) ?? ownedTenantId }));

      // ownedTenantId already verified above. Override rows + audit in one
      // transaction so a concurrent all-clear can't leave half the group's
      // screens locked down with no audit trail (or vice versa).
      await this.prisma.client.$transaction([
        this.prisma.client.auditLog.create({
          data: {
            action: auditAction,
            targetType: scopeType,
            targetId: scopeId,
            tenantId: ownedTenantId,
            userId: req.user?.id,
            details: JSON.stringify({
              overrideId,
              severity,
              type: this.emergencyTypeKey(overridePayload.type),
              isDrill,
              contentSource: panic.source,
              scopeType,
              scopeId,
              affectedScreenCount: affectedScreens.length,
              // Forensics: exactly which screens this alert took over, and any
              // earlier alert on the same target it replaced (an escalation).
              affectedScreenIds: affectedIds,
              replacedAlertIds,
              triggeredByTenant: req.user?.tenantId,
              // Sent with a panic phone: which one, and from where.
              ...panicDeviceAuditFields(req.user),
            }),
          },
        }),
        ...overrideUpserts,
      ]);
    }

    // Fan-out was STARTED before persistence (see the life-safety fast path
    // above) so a slow or stalled database can neither delay nor cancel the
    // alert reaching a screen. Await it here so the response below reports
    // the real dispatch outcome rather than a fire-and-forget guess.
    //
    // ONE CHANNEL PER AFFECTED TENANT. The gateway matches a scope publish
    // against the DEVICE'S OWN tenantId (`broadcastToScope`:
    // `type === 'tenant' && ctx.tenantId === id`), so a screen in a child
    // school never sees a `tenant:<districtId>` message. Publishing per
    // descendant is what actually reaches those schools. Each publish is
    // caught INDEPENDENTLY inside the helper: one school's Redis hiccup must
    // not skip the remaining schools' fan-out — they'd each be silently
    // demoted to the 5-10s HTTP-poll tier while the operator believes the
    // push landed.
    const channel = `${scopeType}:${scopeId}`;
    if (fanout) await fanout;

    // ── "LIVE ALERTS ALWAYS WIN" (2026-10-10) ───────────────────────────
    // A LIVE alert ends every running drill in the organisation — AFTER its
    // own dispatch and writes, so the live alert's path and timing above are
    // untouched; see `endDrillsForLiveAlert`. A drill never runs this.
    const drillsEnded = isDrill
      ? null
      : await this.endDrillsForLiveAlert({
          tenantId: ownedTenantId,
          liveOverrideId: overrideId,
          liveScopeType: scopeType,
          liveScopeId: scopeId,
          liveTenantIds: affectedTenantIds,
          userId: req.user?.id,
          userTenantId: req.user?.tenantId,
        });

    // Interruption ledger — after the alert's writes, audit rows and dispatch;
    // not awaited, never throws (see recordAlertLedger).
    this.recordAlertLedger({
      kind: 'emergency-start',
      overrideId,
      cause: this.emergencyTypeKey(overridePayload.type)?.toLowerCase() ?? 'alert',
      isDrill,
      scopeType,
      severity,
      ...(scopeType === 'tenant' ? { tenantIds: affectedTenantIds } : { screens: ledgerScreens ?? [] }),
    });

    // Customer alert emails — record copy; not awaited, never throws.
    this.queueAlertEmail({
      event: 'TRIGGERED',
      overrideId,
      alertType: this.emergencyTypeKey(overridePayload.type),
      isDrill,
      tenantIds: scopeType === 'tenant' ? affectedTenantIds : [ownedTenantId],
      ...(affectedScreenCount !== undefined ? { screenCount: affectedScreenCount } : {}),
    });

    // 2026-05-25 Developer area: outbound webhook on emergency.triggered.
    // Fire-and-forget; the response below is never blocked. Only fires
    // for tenant-scoped triggers (per-screen / per-group emergencies
    // are too granular for typical external integrations — those can
    // listen to the WS channel directly if needed). Fired once per
    // affected tenant so a school's own integrations (its PA bridge, its
    // Slack channel) see the alert that is actually running on its walls.
    if (scopeType === 'tenant') {
      for (const tid of affectedTenantIds) {
        this.webhookDispatch.dispatch(tid, 'emergency.triggered', {
          overrideId,
          scopeType,
          scopeId: tid,
          severity: message.payload?.severity ?? severity,
          type: message.payload?.type,
          isDrill,
          triggeredAt: new Date().toISOString(),
          triggeredByUserId: req.user?.id ?? null,
          // Provenance so a downstream integration can tell a district
          // cascade apart from a school-local trigger.
          originTenantId: scopeId,
        });
      }
    }

    // 2026-05-27 — Goodview EP6N GPIO status lamp auto-drive. Sweep
    // every screen in the tenant whose `config.wiring.gpio_out1` or
    // `gpio_out2` is wired to a `status_lamp` and flip the output
    // high. Fire-and-forget — a lamp that fails to flip is logged
    // by GpioService but NEVER rolls back the emergency. Tenant-
    // scope only; group/device scope triggers don't auto-drive the
    // tenant-wide lamp signal (those have their own per-screen UX).
    // Swept per affected tenant so a district lockdown lights the lobby
    // lamp in every school, not just the district office.
    if (scopeType === 'tenant') {
      for (const tid of affectedTenantIds) {
        this.gpio
          .driveStatusLampForEmergency({
            tenantId: tid,
            state: 'high',
            reason: 'emergency_trigger',
            sourceContext: { overrideId, severity, type: overridePayload.type ?? null },
          })
          .catch((e) => {
            Sentry.withScope((s) => {
              s.setTag('emergency.action', 'trigger.gpio_lamp');
              s.setTag('emergency.scopeType', scopeType);
              s.setUser({ id: req.user?.id });
              s.setExtra('overrideId', overrideId);
              s.setExtra('tenantId', tid);
              Sentry.captureException(e);
            });
            console.warn(`[Emergency] GPIO status-lamp auto-drive failed (trigger): ${e}`);
          });
      }
    }

    return {
      success: true,
      overrideId,
      isDrill,
      // Additive reach reporting so the operator UI can say "7 schools,
      // 38 screens" instead of implying a district trigger hit one row.
      affectedTenantIds,
      affectedTenantCount: affectedTenantIds.length,
      // 2026-12-02 — tenant scope: where this alert is held under a higher
      // alert the screens keep showing (it comes up when that one clears).
      ...(coveredTenantIds !== undefined ? { coveredTenantIds } : {}),
      // Group / device scope: how many screens the alert took over, both
      // sides of a double-sided display counted. Absent for tenant scope.
      ...(affectedScreenCount !== undefined ? { affectedScreenCount } : {}),
      // 2026-10-10 — the drills this LIVE alert ended across the organisation
      // (tenants whose drill state changed, screens whose drill rows ended).
      // Absent on a drill and when there was nothing to end.
      ...(drillsEnded ? { drillsEnded } : {}),
      message:
        affectedTenantIds.length > 1
          ? `Emergency dispatched to ${channel} and ${affectedTenantIds.length - 1} child location(s)`
          : `Emergency dispatched to ${channel}`,
    };
  }

  /**
   * EMG-01 (2026-11-21) — refuse a tenant all-clear that names an alert the
   * tenant no longer holds, and say which alert it holds instead. Nothing has
   * been written when this runs (before the dispatch, or after the batch rolled
   * back), so the newer alert stays on every screen.
   *
   * The refusal is audited like every other emergency action — who, from
   * where, the id they named and the id the tenant holds — on the tenant's own
   * trail. If that audit write itself fails, the all-clear is STILL refused:
   * ending a lockdown nobody asked to end is the worse failure; the miss goes
   * to Sentry.
   */
  private async refuseStaleTenantClear(args: {
    scopeId: string;
    expectedAlertId: string;
    current: TenantAlertState | null;
    drillIntent: boolean;
    stage: 'before-dispatch' | 'at-commit';
    req: any;
  }): Promise<never> {
    const body = alertChangedBody(
      args.scopeId,
      args.current,
      args.expectedAlertId,
    );
    const user = args.req?.user;
    try {
      await this.prisma.client.auditLog.create({
        data: {
          action: CLEAR_REFUSED_ACTION,
          targetType: 'tenant',
          targetId: args.scopeId,
          tenantId: args.scopeId,
          userId: user?.id,
          details: JSON.stringify({
            reason: body.code,
            requestedAlertId: args.expectedAlertId,
            currentAlertId: body.currentAlert.alertId,
            currentType: body.currentAlert.type,
            currentSeverity: body.currentAlert.severity,
            currentIsDrill: body.currentAlert.isDrill,
            currentTriggeredAt: body.currentAlert.triggeredAt,
            drillIntent: args.drillIntent,
            stage: args.stage,
            scopeType: 'tenant',
            scopeId: args.scopeId,
            triggeredByTenant: user?.tenantId,
            // The immediate caller's address (for a dashboard request, the web
            // server that relayed it).
            requestIp: typeof args.req?.ip === 'string' ? args.req.ip : null,
            ...panicDeviceAuditFields(user),
          }),
        },
      });
    } catch (e) {
      Sentry.withScope((s) => {
        s.setTag('emergency.action', 'all-clear.refused.audit');
        s.setUser({ id: user?.id });
        s.setExtra('tenantId', args.scopeId);
        s.setExtra('requestedAlertId', args.expectedAlertId);
        Sentry.captureException(e);
      });
      console.warn(
        `[Emergency] audit row for a refused all-clear could not be written: ${e}`,
      );
    }
    // A dedicated type so the method-scoped filter below puts `currentAlert`
    // on the wire (the global filter keeps only `{ error, code, message }`).
    throw new TenantAlertChangedConflict(body);
  }

  @Post(':overrideId/all-clear')
  @AllowPanicBypass()
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  // EMG-01 review round 1 — only the 409 ALERT_CHANGED is shaped here (the
  // newer alert's id, type, drill flag, raise time); every other error from
  // this handler keeps the global envelope. Pinned over real HTTP by
  // tenant-alert-changed.http.spec.ts.
  @UseFilters(TenantAlertChangedConflictFilter)
  async clearEmergency(
    @Param('overrideId') overrideId: string,
    @Body(new ZodValidationPipe(ClearEmergencyInputSchema)) body: ClearEmergencyInput,
    @Req() req: any,
  ) {
    const { scopeType, scopeId } = body;
    const clearedBy = req.user?.id || 'admin_system';

    // SECURITY: verify the caller owns the target scope before any mutation.
    const ownedTenantId = await this.resolveScopeTenant(scopeType, scopeId, req.user);

    // ALL_CLEAR is classified as SENSITIVE on the player. The player
    // DROPS any SENSITIVE event missing a `signature` field — so if we
    // publish this plain, screens stay stuck on lockdown until the 10s
    // HTTP manifest poll notices emergencyStatus=INACTIVE. That's the
    // "stuck on lockdown after all-clear" life-safety bug. Sign the
    // payload through the same signer every other emergency type uses.
    const signedMessage = this.signer.signMessage('ALL_CLEAR', {
      overrideId,
      clearedBy,
    });

    // Every tenant this all-clear reached — mirror of the trigger path so
    // the two are exactly symmetric. Asymmetry here is the worst possible
    // bug in this file: a district all-clear that leaves one school locked
    // down is worse than no district feature at all, because the operator
    // has been told the incident is over.
    let affectedTenantIds: string[] = [];
    let clearFanout: Promise<void> | null = null;
    // Group / device scope: the screens whose glass this all-clear changes.
    let changedScreenIds: string[] = [];

    // If targeting a tenant, clear its emergencyStatus + audit atomically.
    // Clear BOTH orientation pointers so a portrait screen doesn't keep
    // rendering an emergency after the admin hit all-clear.
    // 2026-10-10 — drills. Whether the alert being ended is a DRILL decides
    // the audit action and, for tenant scope, WHICH rows the all-clear may
    // touch: a drill all-clear ends only drill state, so a school that went
    // LIVE under a district drill keeps its live alert. Read before the
    // dispatch below; a read that fails reads as "live" (the wider clear),
    // which is the direction an all-clear has to fail.
    // An explicit "end the DRILL" intent (`body.isDrill: true`) can only ever
    // end drill state — if a live alert replaced the drill a moment ago, this
    // all-clear ends nothing. Without it the state decides, as before.
    const drillIntent = body.isDrill === true;
    let clearingDrill = drillIntent;
    // 2026-11-21 (EMG-01) — WHICH tenant-wide alert this all-clear is for.
    // Null when the caller does not know (no id, a `clear_<uuid>` an older
    // client minted, the legacy literal): that request takes exactly today's
    // path. Group / device scope already matches by identity further down.
    // The owner's kill switch (EMERGENCY_ALERT_IDENTITY_DISABLED) makes every
    // request one that names no alert: today's path, refused never.
    const identityOff = scopeType === 'tenant' && alertIdentityDisabled();
    const expectedAlertId =
      scopeType === 'tenant' && !identityOff ? namedAlertId(overrideId) : null;
    // EMG-01 review round 2 — the subtree walk does not depend on the root
    // read, so it runs beside it instead of after it: a tenant all-clear
    // reaches its dispatch one round trip sooner than before EMG-01, which
    // pays for the district pre-read below. A walk that fails still fails the
    // request exactly where it always did (awaited below); the no-op catch
    // only keeps a refused request, which never awaits it, from leaving an
    // unhandled rejection behind.
    const descendantsRead: Promise<string[]> | null =
      scopeType === 'tenant'
        ? collectDescendantTenantIds(this.prisma.client.tenant as any, scopeId)
        : null;
    descendantsRead?.catch(() => undefined);
    // 2026-12-02 — THE ALERT STACK (tenant-alert-stack.ts). A tenant holds
    // every tenant-wide alert aimed at it; an all-clear that names its alert
    // takes it out of every tenant that holds it, shown or covered, and each
    // goes back to the next alert it still holds, or to normal content. The
    // owner's kill switch EMERGENCY_ALERT_STACK_DISABLED looks at the alert on
    // the screens only, as before.
    const stackOff = scopeType === 'tenant' && tenantAlertStackDisabled();
    // The same single read as before (now also the alerts the row covers),
    // plus a read for an "End Drill" that names its drill — before the
    // dispatch, so a refused all-clear pushes nothing to any screen.
    let rootState: any = null;
    let rootKnown = false;
    if (scopeType === 'tenant' && (!drillIntent || expectedAlertId)) {
      try {
        rootState = await this.prisma.client.tenant.findUnique({
          where: { id: scopeId },
          select: { parentId: true, ...TENANT_ALERT_STACK_SELECT } as any,
        });
        rootKnown = true;
        if (!drillIntent) {
          // The alert this all-clear names decides it, wherever the root
          // holds it; otherwise the alert on the screens, as before.
          const named = expectedAlertId
            ? stackEntries(tenantStackFromRow(rootState)).find(
                (e) => e.alertId === expectedAlertId,
              )
            : undefined;
          clearingDrill = named
            ? named.isDrill
            : isTenantAlertActive(rootState) && rootState?.emergencyIsDrill === true;
        }
      } catch {
        // A read that fails reads as "live" (the wider clear) and as "the
        // alert is unknown" (no refusal here) — the compare-and-set on the
        // write below still keeps a newer alert from being ended.
        rootState = null;
        if (!drillIntent) clearingDrill = false;
      }
    }
    // A newer alert replaced the one this all-clear names, and the root does
    // not hold it underneath either: refuse with 409 before anything is
    // dispatched or written, and audit the refusal.
    if (
      scopeType === 'tenant' &&
      expectedAlertId &&
      tenantAlertChanged(rootState, expectedAlertId) &&
      !stackHoldsAlert(tenantStackFromRow(rootState), expectedAlertId)
    ) {
      await this.refuseStaleTenantClear({
        scopeId,
        expectedAlertId,
        current: rootState,
        drillIntent,
        stage: 'before-dispatch',
        req,
      });
    }

    // EMG-01 review round 1 — locations below the root that keep an alert of
    // their own on their screens. Every kept location, one per row (the audit
    // trail); the response reports them one per ALERT (round 3).
    let keptTenants: KeptTenantRow[] = [];
    // 2026-12-02 — the tenants whose screens went back to another alert they
    // still hold (each got that alert's signed push).
    let restoredTenantIds: string[] = [];

    /** One immutable CLEAR row on `tid`'s own trail. */
    const clearAuditRow = (
      tid: string,
      subtreeRows: any[],
      restoredScreenIds: string[],
      extra: Record<string, unknown> = {},
    ) =>
      this.prisma.client.auditLog.create({
        data: {
          action: clearingDrill ? DRILL_CLEAR_ACTION : 'CLEAR_EMERGENCY',
          targetType: scopeType,
          targetId: tid,
          tenantId: tid,
          userId: req.user?.id,
          details: JSON.stringify({
            overrideId,
            isDrill: clearingDrill,
            triggeredByTenant: req.user?.tenantId,
            originTenantId: scopeId,
            propagatedFromTenantId: tid === scopeId ? null : scopeId,
            subtreeTenantCount: affectedTenantIds.length,
            // Screens that went back to a group / one-screen alert they
            // had been covering, rather than to normal content.
            restoredScreenIds: restoredScreenIds.filter((sid) =>
              subtreeRows.some((r: any) => r.screenId === sid && r.tenantId === tid),
            ),
            // EMG-01 — the alert this all-clear named (null = the caller
            // did not know it: the whole subtree cleared, as before), and
            // the schools left alone because they keep an alert of their own.
            expectedAlertId,
            ...(identityOff ? { alertIdentityDisabled: true } : {}),
            ...(stackOff ? { alertStackDisabled: true } : {}),
            // Every kept location, one per row, as read.
            ...(keptTenants.length > 0
              ? {
                  keptTenants: keptTenants.map((k) => ({
                    tenantId: k.tenantId,
                    alertId: k.alertId,
                    type: k.type,
                    isDrill: k.isDrill,
                  })),
                }
              : {}),
            ...extra,
          }),
        },
      });

    if (scopeType === 'tenant' && !expectedAlertId) {
      // ── NO ALERT NAMED ─────────────────────────────────────────────────
      // An older client, a `clear_<uuid>`, `global_clear`, or the owner's
      // identity kill switch: the all-clear it always was — the whole
      // subtree, and everything each tenant holds (an "End Drill": every
      // drill). Same writes as before, plus the stack's own columns.
      const descendantTenantIds = (await descendantsRead) ?? [];
      affectedTenantIds = [scopeId, ...descendantTenantIds];

      // Same life-safety fast path as `trigger` — and it matters just as much
      // here. A stalled write on all-clear leaves screens STUCK IN LOCKDOWN
      // until the HTTP backstop catches up; people stay sheltering for no
      // reason. Dispatch now, persist after.
      for (const tid of affectedTenantIds) {
        invalidateTenantState(tid);
        // Exactly symmetric with `trigger` — a revision that moved on the way
        // IN but not on the way OUT would leave screens polling 304s while
        // they are still showing a lockdown that has already been cleared.
        //
        // `alert: null` DROPS the P0-7 #2 raise descriptor in the same
        // synchronous write. This is the one line that stops the fast path
        // from re-raising an alert that has just been cleared: after this,
        // every `emergency-rev` 200 for this tenant carries no `alert`, and
        // absence never means "clear" (the manifest releases) — it means
        // "nothing to raise".
        bumpTenantEmergencyEpoch({ redis: this.redisService }, tid, {
          active: false,
          alert: null,
        });
      }
      clearFanout = this.dispatchEmergencyFanout(
        affectedTenantIds.map((tid) => `tenant:${tid}`),
        signedMessage,
        { scopeType, overrideId, userId: req.user?.id, action: 'all-clear' },
      );

      const clearedState = {
        emergencyStatus: 'INACTIVE',
        // Clear the incident type with the status — a stale type would make
        // a cleared tenant look like it still has an active incident.
        emergencyType: null,
        emergencyPlaylistId: null,
        emergencyPortraitPlaylistId: null,
        // 2026-10-10 — a cleared tenant is never "in a drill".
        emergencyIsDrill: false,
        // 2026-11-21 (EMG-01) — and holds no alert identity.
        emergencyAlertId: null,
        emergencyTriggeredAt: null,
        // 2026-12-02 — and covers nothing (a drill-showing row covers only
        // drills: a live alert always outranks a drill).
        emergencyOriginTenantId: null,
        emergencyDisplaced: Prisma.DbNull,
        emergencyStackRev: { increment: 1 },
      } as any;
      // A DRILL all-clear writes only rows that are still in a drill — the
      // compare-and-set on `emergencyIsDrill` is what keeps a school that went
      // LIVE after the district drill started locked down. A live all-clear
      // writes every row, exactly as before.
      const tenantClearWhere = (ids: string | string[]) =>
        ({
          id: typeof ids === 'string' ? ids : { in: ids },
          ...(clearingDrill ? { emergencyIsDrill: true } : {}),
        }) as any;

      // Per-screen override rows across the WHOLE subtree that belong to the
      // tenant-wide alert. Without them a rebooted screen in a child school
      // re-reads its override row and comes back up locked down — the
      // emergency-003 bug, district-scope variant.
      //
      // 2026-10-05 — "belong to" is now exact. The tenant-wide alert's rows
      // are the location-based rows it wrote (scopeType 'tenant') plus every
      // row from before alert identity existed (alertId NULL — GPIO, floor
      // plans, pre-2026-10-05 rows), i.e. precisely what this path always
      // cleared. A GROUP or ONE-SCREEN alert is a different alert with its own
      // all-clear: clearing the building-wide weather alert must not end the
      // nurse's medical alert (gap G5). A screen that was covering one gets it
      // back instead of going dark.
      const subtreeRows = await this.overrideRowsFor({ in: affectedTenantIds });
      // 2026-10-10 — a drill all-clear ends ONLY the drill's own tenant-wide
      // rows; it never touches a live row, nor a pre-identity row (those are
      // live alerts from before drills existed).
      const tenantRowPlan = this.planAllClear(
        subtreeRows,
        clearingDrill
          ? (_row, e) => e.scopeType === 'tenant' && e.isDrill
          : (_row, e) => e.scopeType === 'tenant' || !e.alertId,
      );

      await this.prisma.client.$transaction([
        clearingDrill
          ? this.prisma.client.tenant.updateMany({
              where: tenantClearWhere(scopeId),
              data: clearedState,
            })
          : this.prisma.client.tenant.update({
              where: { id: scopeId } as any,
              data: clearedState,
            }),
        // Descendants clear in ONE statement — the data is identical for
        // every school, unlike the trigger path where each resolves its own
        // playlists. Empty `in` list is a no-op, so the leaf-school path
        // costs nothing.
        ...(descendantTenantIds.length > 0
          ? [
              this.prisma.client.tenant.updateMany({
                where: tenantClearWhere(descendantTenantIds),
                data: clearedState,
              }),
            ]
          : []),
        // Per-screen overrides that belong to the tenant-wide alert, across
        // the whole subtree (planned above).
        ...tenantRowPlan.ops,
        // One audit row per affected tenant, same reasoning as the trigger:
        // each school's own trail has to record that IT was cleared.
        ...affectedTenantIds.map((tid) =>
          clearAuditRow(tid, subtreeRows, tenantRowPlan.restoredScreenIds),
        ),
      ]);
    } else if (scopeType === 'tenant') {
      const named = expectedAlertId as string;
      const descendantTenantIds = (await descendantsRead) ?? [];
      const subtreeIds = [scopeId, ...descendantTenantIds];
      // ── THE DISTRICT PATH (EMG-01 review round 1; 2026-12-02) ─────────
      // Each tenant is planned from its own row (`planTenantClear`): the
      // alert this all-clear names comes out of every tenant that holds it,
      // shown or covered. A tenant whose screens showed it and that holds
      // nothing else is RELEASED (signed ALL_CLEAR, before the writes); one
      // that still holds another alert is RESTORED to it (that alert's signed
      // OVERRIDE, after the writes, so the manifest it re-reads already shows
      // it); one where it was covered is UNCHANGED (no push). A school that
      // never held it but holds its own alert is KEPT, exactly as EMG-01 kept
      // it: no push, no epoch drop, no row write, no CLEAR row, no "cleared"
      // email, and its own alert stays listed in /emergency/active.
      //
      // Read BEFORE the dispatch, override rows first, and BOUNDED (review
      // round 2): the two reads hold the release back, so together they get
      // `districtPreReadBudgetMs`. Past it (a pooler stall) every tenant of
      // the subtree gets the ALL_CLEAR as before — the player answers it by
      // re-reading its manifest, so it never takes an alert down by itself —
      // the rows are read after the dispatch, and every tenant that still
      // holds an alert gets its revision (and, restored, its push) back below.
      // The scope's ancestors as the manifest reads them, beside the pre-read
      // (bounded on its own): where an ancestor's alert is what the manifest
      // shows, a tenant gets neither an all-clear nor a lower alert's push.
      const outsideRead = rootKnown
        ? this.readScopeAncestors(parentIdOf(rootState))
        : Promise.resolve(null);
      let preReadRows: any[] | null = null;
      let preReadTenants: Map<string, any> | null = descendantTenantIds.length > 0 ? null : new Map();
      if (descendantTenantIds.length > 0) {
        const preRead = await withTimeout(
          (async () => {
            // A read that fails here never fails the all-clear: the rows are
            // then read after the dispatch.
            const rows = await this.overrideRowsFor({ in: subtreeIds }).catch(() => null);
            const tenants = await this.readTenantStackRows(descendantTenantIds).catch(() => null);
            return { rows, tenants };
          })(),
          this.districtPreReadBudgetMs,
        ).catch((e: unknown) => {
          console.warn(
            `[Emergency] district all-clear pre-read skipped; the guarded write still applies: ${String(e)}`,
          );
          return null;
        });
        preReadRows = preRead?.rows ?? null;
        preReadTenants = preRead?.tenants ?? null;
      }
      const knownBeforeDispatch = rootKnown && preReadTenants !== null;
      const planOpts = { drillOnly: clearingDrill, stackDisabled: stackOff };
      let tenantRows = new Map<string, any>([
        [scopeId, rootState],
        ...(preReadTenants ?? new Map<string, any>()),
      ]);
      const firstPlan = knownBeforeDispatch
        ? planTenantClear(subtreeIds, tenantRows, named, planOpts)
        : null;
      let outsideAncestors = await outsideRead;
      const subtreeSet = new Set(subtreeIds);
      /** What `tid`'s manifest will show once `p` is written (`glassAlertFor`). */
      const glassAfter = (p: Map<string, TenantClearStep>, tid: string) =>
        glassAlertFor(
          tid,
          subtreeSet,
          (id) => {
            const step = p.get(id);
            return step ? step.next.shown : tenantStackFromRow(tenantRows.get(id)).shown;
          },
          (id) => parentIdOf(tenantRows.get(id)),
          outsideAncestors,
          stackOff,
        );
      /**
       * A KEPT tenant (it never held the named alert) whose screens showed
       * an ancestor's alert that this all-clear ends there: its manifest now
       * shows what it holds itself, so its screens are handed back to that.
       */
      const keptButHandedBack = (p: Map<string, TenantClearStep>, tid: string) => {
        if (p.get(tid)?.kind !== 'kept') return false;
        const before = glassAfter(new Map(), tid);
        const after = glassAfter(p, tid);
        return (
          before.known &&
          after.known &&
          before.fromAncestor &&
          !after.fromAncestor &&
          (before.entry?.alertId ?? null) !== (after.entry?.alertId ?? null)
        );
      };
      // Unknown = every tenant of the subtree, as before. A tenant whose
      // manifest will still show an ancestor's alert gets no all-clear.
      const releasedFirst = subtreeIds.filter(
        (tid) =>
          !firstPlan ||
          (firstPlan.get(tid)?.kind === 'released' && !glassAfter(firstPlan, tid).fromAncestor),
      );

      // Same life-safety fast path as `trigger`: dispatch now, persist after
      // (see the no-id branch above for why the descriptor drops with it).
      for (const tid of releasedFirst) {
        invalidateTenantState(tid);
        bumpTenantEmergencyEpoch({ redis: this.redisService }, tid, {
          active: false,
          alert: null,
        });
      }
      clearFanout =
        releasedFirst.length > 0
          ? this.dispatchEmergencyFanout(
              releasedFirst.map((tid) => `tenant:${tid}`),
              signedMessage,
              { scopeType, overrideId, userId: req.user?.id, action: 'all-clear' },
            )
          : Promise.resolve();

      /**
       * The 409 after the dispatch: a newer alert replaced the named one on
       * the root between the read and the commit. Nothing was written (the
       * batch rolled back, or never ran). Every tenant's revision moves again
       * and says what its row holds, so a screen stays in the preempt lane
       * with the alert's descriptor.
       */
      const refuseAtCommit = async (rowsNow: Map<string, any>): Promise<never> => {
        for (const tid of subtreeIds) {
          invalidateTenantState(tid);
          const shown = tenantStackFromRow(rowsNow.get(tid)).shown;
          bumpTenantEmergencyEpoch(
            { redis: this.redisService },
            tid,
            shown ? { active: true, alert: tenantAlertDescriptor(shown) } : {},
          );
        }
        if (clearFanout !== null) await clearFanout.catch(() => undefined);
        return this.refuseStaleTenantClear({
          scopeId,
          expectedAlertId: named,
          current: rowsNow.get(scopeId) ?? null,
          drillIntent,
          stage: 'at-commit',
          req,
        });
      };
      const readSubtree = async () =>
        new Map<string, any>([
          [
            scopeId,
            await this.prisma.client.tenant.findUnique({
              where: { id: scopeId },
              select: { parentId: true, ...TENANT_ALERT_STACK_SELECT } as any,
            }),
          ],
          ...(await this.readTenantStackRows(descendantTenantIds)),
        ]);

      // Rows not read before the dispatch are read now (a failure fails the
      // request, as it always did — the ALL_CLEAR never took an alert down).
      if (!knownBeforeDispatch) tenantRows = await readSubtree();
      let overrideRows: any[] = preReadRows ?? (await this.overrideRowsFor({ in: subtreeIds }));
      let plan = firstPlan ?? planTenantClear(subtreeIds, tenantRows, named, planOpts);
      let checkRoot = !knownBeforeDispatch;
      for (let attempt = 1; ; attempt++) {
        if (checkRoot) {
          const root = tenantRows.get(scopeId);
          if (
            tenantAlertChanged(root, named) &&
            !stackHoldsAlert(tenantStackFromRow(root), named)
          ) {
            await refuseAtCommit(tenantRows);
          }
          plan = planTenantClear(subtreeIds, tenantRows, named, planOpts);
        }
        const planNow = plan;
        // The kept schools, as planned (one per row; reported per alert).
        keptTenants = descendantTenantIds.flatMap((tid) => {
          const step = planNow.get(tid);
          if (!step || (step.kind !== 'kept' && step.kind !== 'unchanged')) return [];
          const shown = step.next.shown;
          if (!shown?.alertId) return [];
          return [
            {
              tenantId: tid,
              parentId: parentIdOf(tenantRows.get(tid)),
              alertId: shown.alertId,
              type: shown.type,
              isDrill: shown.isDrill,
            },
          ];
        });
        const writeIds = subtreeIds.filter((tid) => {
          const step = planNow.get(tid);
          return !!step && step.kind !== 'kept';
        });
        affectedTenantIds = subtreeIds.filter((tid) => {
          const kind = planNow.get(tid)?.kind;
          return tid === scopeId || kind === 'released' || kind === 'restored';
        });
        // Per-screen override rows of the tenants written: a tenant-wide entry
        // goes when its tenant no longer holds that alert (and, on a live
        // all-clear, every row from before alert identity, as before).
        const writeSet = new Set(writeIds);
        const heldAfter = new Map(
          writeIds.map((tid) => [
            tid,
            new Set(
              stackEntries(planNow.get(tid)!.next)
                .map((e) => e.alertId)
                .filter((id): id is string => !!id),
            ),
          ]),
        );
        const stillHeld = (row: any, e: OverrideEntry) =>
          !!e.alertId && !!heldAfter.get(row.tenantId)?.has(e.alertId);
        const subtreeRows = overrideRows.filter((r: { tenantId: string }) =>
          writeSet.has(r.tenantId),
        );
        const tenantRowPlan = this.planAllClear(
          subtreeRows,
          clearingDrill
            ? (row, e) => e.scopeType === 'tenant' && e.isDrill && !stillHeld(row, e)
            : (row, e) => (e.scopeType === 'tenant' ? !stillHeld(row, e) : !e.alertId),
        );
        const ops = [
          ...writeIds.map((tid) => {
            const step = planNow.get(tid)!;
            const cols = tenantStackColumns(step.next);
            return this.prisma.client.tenant.update({
              // Compare-and-set on the row as read: its revision and the alert
              // on its screens. Any write since makes this match no row
              // (P2025): the batch rolls back and is planned again below.
              where: {
                id: tid,
                emergencyStackRev: step.read.rev,
                emergencyAlertId: step.read.shown?.alertId ?? null,
              } as any,
              data: {
                emergencyStatus: cols.emergencyStatus,
                emergencyType: cols.emergencyType,
                emergencyPlaylistId: cols.emergencyPlaylistId,
                emergencyPortraitPlaylistId: cols.emergencyPortraitPlaylistId,
                emergencyIsDrill: cols.emergencyIsDrill,
                emergencyAlertId: cols.emergencyAlertId,
                emergencyTriggeredAt: cols.emergencyTriggeredAt,
                emergencyOriginTenantId: cols.emergencyOriginTenantId,
                emergencyDisplaced: (cols.emergencyDisplaced ?? Prisma.DbNull) as any,
                emergencyStackRev: { increment: 1 },
              } as any,
            });
          }),
          ...tenantRowPlan.ops,
          // One CLEAR row on every tenant the alert was taken out of, and on
          // the root whatever happened there.
          ...[
            ...new Set([
              scopeId,
              ...writeIds,
              ...subtreeIds.filter((tid) => keptButHandedBack(planNow, tid)),
            ]),
          ].map((tid) => {
            const step = planNow.get(tid);
            const glass = glassAfter(planNow, tid);
            return clearAuditRow(tid, subtreeRows, tenantRowPlan.restoredScreenIds, {
              change: keptButHandedBack(planNow, tid) ? 'restored' : (step?.kind ?? 'released'),
              ...(step?.next.shown
                ? { stillShowing: describeTenantAlertEntry(step.next.shown) }
                : {}),
              // An ancestor's alert the manifest shows over this tenant's own
              // (or over its calm row): what its screens actually show.
              ...(glass.fromAncestor
                ? { onScreensFromAbove: describeTenantAlertEntry(glass.entry) }
                : {}),
            });
          }),
        ];
        try {
          await this.prisma.client.$transaction(ops);
          break;
        } catch (e) {
          if (!isRecordNotFound(e)) throw e;
          // A row moved between the read and this commit (a trigger, another
          // all-clear). Read everything again: the root check above runs on
          // the fresh rows, then the plan is rebuilt.
          let fresh: Map<string, any> | null = null;
          try {
            fresh = await readSubtree();
            overrideRows = await this.overrideRowsFor({ in: subtreeIds });
          } catch {
            fresh = null;
          }
          if (!fresh) throw e;
          tenantRows = fresh;
          checkRoot = true;
          if (attempt >= TENANT_STACK_WRITE_ATTEMPTS) {
            const root = tenantRows.get(scopeId);
            if (
              tenantAlertChanged(root, named) &&
              !stackHoldsAlert(tenantStackFromRow(root), named)
            ) {
              await refuseAtCommit(tenantRows);
            }
            // Never an all-clear on rows it did not read: the error, with
            // every tenant's revision saying what its row holds.
            for (const tid of subtreeIds) {
              invalidateTenantState(tid);
              const shown = tenantStackFromRow(tenantRows.get(tid)).shown;
              bumpTenantEmergencyEpoch(
                { redis: this.redisService },
                tid,
                shown ? { active: true, alert: tenantAlertDescriptor(shown) } : {},
              );
            }
            throw e;
          }
        }
      }

      // ── After the commit: each tenant's revision says what its screens
      // show, and a tenant RESTORED to another alert gets that alert's signed
      // OVERRIDE — the player answers it by re-reading the manifest that now
      // shows it, so push and manifest agree. (An ALL_CLEAR would also make
      // it re-read; the OVERRIDE also says an alert is up, and never
      // releases.)
      const finalPlan = plan;
      // The ancestors again if the read before the dispatch did not answer.
      if (outsideAncestors === null && rootKnown) {
        outsideAncestors = await this.readScopeAncestors(parentIdOf(tenantRows.get(scopeId)));
      }
      const releasedFirstSet = new Set(releasedFirst);
      const lateClear: string[] = [];
      const restoredPushes: Promise<void>[] = [];
      const restoredOnGlass: string[] = [];
      for (const tid of subtreeIds) {
        const step = finalPlan.get(tid);
        if (!step) continue;
        if (step.kind !== 'kept' || keptButHandedBack(finalPlan, tid)) invalidateTenantState(tid);
        const glass = glassAfter(finalPlan, tid);
        if (glass.fromAncestor) {
          // The manifest shows an ancestor's alert here (it outranks what the
          // tenant holds, or the tenant holds nothing): no all-clear and no
          // lower alert's push; the revision describes that alert.
          if (step.kind === 'kept' && !releasedFirstSet.has(tid)) continue;
          bumpTenantEmergencyEpoch({ redis: this.redisService }, tid, {
            active: true,
            alert: tenantAlertDescriptor(glass.entry),
          });
          continue;
        }
        if (step.kind === 'released') {
          if (!releasedFirstSet.has(tid)) {
            bumpTenantEmergencyEpoch({ redis: this.redisService }, tid, {
              active: false,
              alert: null,
            });
            lateClear.push(tid);
          }
          continue;
        }
        const handedBack = keptButHandedBack(finalPlan, tid);
        if (step.kind === 'kept' && !releasedFirstSet.has(tid) && !handedBack) continue;
        const shown = step.next.shown;
        bumpTenantEmergencyEpoch({ redis: this.redisService }, tid, {
          active: true,
          alert: tenantAlertDescriptor(shown),
        });
        if ((step.kind === 'restored' || handedBack) && shown) {
          restoredOnGlass.push(tid);
          restoredPushes.push(
            this.dispatchEmergencyFanout(
              [`tenant:${tid}`],
              this.signer.signMessage('OVERRIDE', restoredOverridePayload(shown)),
              {
                scopeType,
                overrideId: shown.alertId ?? overrideId,
                userId: req.user?.id,
                action: 'restored-after-all-clear',
              },
            ),
          );
        }
      }
      if (lateClear.length > 0) {
        restoredPushes.push(
          this.dispatchEmergencyFanout(
            lateClear.map((tid) => `tenant:${tid}`),
            signedMessage,
            { scopeType, overrideId, userId: req.user?.id, action: 'all-clear' },
          ),
        );
      }
      restoredTenantIds = restoredOnGlass;
      if (restoredPushes.length > 0) {
        const firstClear = clearFanout;
        clearFanout = Promise.all([firstClear, ...restoredPushes]).then(() => undefined);
      }
    } else {
      // ── GROUP / DEVICE — end EXACTLY this alert (2026-10-05) ──────────────
      //
      // emergency-003 fix (kept): an all-clear deletes the override rows the
      // trigger wrote, atomically with its audit row, or a rebooted screen
      // re-reads its row and comes back up locked down.
      //
      // What changed: these branches used to delete the rows of the scope's
      // CURRENT screens. Proven wrong by emergency.targeting.spec.ts once
      // several alerts can be live: a screen moved out of the group
      // mid-incident stayed on lockdown after the all-clear (G3); a screen
      // moved into it lost its own alert (G4); clearing a one-screen alert
      // inside a group lockdown put that screen back on its normal playlist
      // while the rest of the group stayed locked down (G5).
      //
      // Now matched by ALERT IDENTITY: every row in the owning tenant that
      // carries `overrideId` — shown or covered — wherever those screens are
      // today. A screen whose shown alert ends returns to the newest alert it
      // was covering, or to normal content (alert-stack.ts). No other alert's
      // row is touched.
      //
      // A caller that does not know the id (an old client minting
      // `clear_<uuid>`, or an alert raised before alert identity existed)
      // falls back to the SCOPE: alerts aimed at this same target, plus
      // pre-identity rows on the target's screens — what this branch always
      // cleared, minus any OTHER alert's rows.
      let scopeScreenIds: string[];
      if (scopeType === 'device') {
        // ── Double-sided displays: the device scope means the DISPLAY ─────
        // DELIBERATELY SYMMETRIC with the trigger above: one query in the
        // common case, a second only when the operator named a SIDE.
        scopeScreenIds = await this.deviceUnitScreenIds(ownedTenantId, scopeId);
      } else {
        // Tenant-scoped + whole displays — the same set the trigger reaches.
        const members = await this.prisma.client.screen.findMany({
          where: { tenantId: ownedTenantId, screenGroupId: scopeId },
          select: { id: true, faceOfScreenId: true, screenGroupId: true },
        });
        scopeScreenIds = (await this.wholeDisplays(ownedTenantId, members as any[])).map((s) => s.id as string);
      }
      const inScope = new Set(scopeScreenIds);

      const tenantRows = await this.overrideRowsFor(ownedTenantId);
      const matchedByAlert = tenantRows.some((r: any) =>
        entriesOfRow(r).some((e) => e.alertId === overrideId),
      );
      const isTargeted = matchedByAlert
        ? (_row: any, e: OverrideEntry) => e.alertId === overrideId
        : (row: any, e: OverrideEntry) =>
            (e.scopeType === scopeType &&
              !!e.scopeId &&
              (scopeType === 'device' ? inScope.has(e.scopeId) : e.scopeId === scopeId)) ||
            (!e.alertId && inScope.has(row.screenId));
      // 2026-10-10 — an explicit drill all-clear never matches a live entry.
      const isCleared = drillIntent
        ? (row: any, e: OverrideEntry) => e.isDrill === true && isTargeted(row, e)
        : isTargeted;
      const plan = this.planAllClear(tenantRows, isCleared);
      changedScreenIds = plan.clearedScreenIds;
      // 2026-10-10 — the alert this all-clear ended was a drill iff every
      // entry it matched is one (an alert is one thing on every screen it is
      // on). Nothing matched ⇒ reported as live, the wider reading — unless
      // the caller said "drill", which is then what it was.
      const matchedEntries = tenantRows.flatMap((r: any) =>
        entriesOfRow(r).filter((e) => isCleared(r, e)),
      );
      clearingDrill = drillIntent || (matchedEntries.length > 0 && matchedEntries.every((e) => e.isDrill));

      await this.prisma.client.$transaction([
        ...plan.ops,
        this.prisma.client.auditLog.create({
          data: {
            action: clearingDrill ? DRILL_CLEAR_ACTION : 'CLEAR_EMERGENCY',
            targetType: scopeType,
            targetId: scopeId,
            tenantId: ownedTenantId,
            userId: req.user?.id,
            details: JSON.stringify({
              overrideId,
              isDrill: clearingDrill,
              scopeType,
              scopeId,
              // 'alert' = this exact alert's rows; 'scope' = the caller did
              // not know the id, so the scope fallback above was used.
              matchedBy: matchedByAlert ? 'alert' : 'scope',
              // Screens whose alert ended, and the subset that went back to
              // an older alert they had been covering instead of to normal.
              clearedScreenIds: plan.clearedScreenIds,
              clearedScreenCount: plan.clearedScreenIds.length,
              restoredScreenIds: plan.restoredScreenIds,
              triggeredByTenant: req.user?.tenantId,
            }),
          },
        }),
      ]);
    }

    // Hot-path cache invalidation so the next manifest poll from any
    // screen in the tenant (or any school under it) picks up INACTIVE
    // without waiting for TTL.
    //
    // For tenant scope the fan-out was STARTED before persistence (see
    // above) so a stalled write cannot strand screens in lockdown. Group /
    // device scope dispatches here, AFTER its writes, so a screen that
    // reconciles on the push reads the cleared row rather than the old one.
    // Both awaited so the response reports the real dispatch outcome.
    //
    // 2026-10-26 — THE POST-COMMIT INVALIDATION (the MEDICAL drill at a
    // launch site). The tenant-scope invalidation above ran BEFORE the
    // transaction; the fan-out beside it made every screen re-read its
    // manifest while the clear was in flight, and a read that reached
    // Postgres pre-commit wrote the still-ACTIVE tenant row back into the
    // 2 s cache. A poll a moment later then saw the override rows GONE and
    // the tenant ACTIVE from cache: a tenant-wide alert that no longer
    // existed, in a shape the glass had never shown — every screen announced
    // a NEW alert, the APK's paint-proof ladder restarted, and its reload
    // put the cached alert back on the glass in red on the way out. With
    // the epoch guard in manifest-hot-cache.ts, invalidating here makes
    // every read that began before the commit uncacheable.
    if (scopeType === 'tenant') for (const tid of affectedTenantIds) invalidateTenantState(tid);
    const channel = `${scopeType}:${scopeId}`;
    if (!clearFanout) {
      // Move the OWNING tenant's revision so a screen on the cheap revision
      // poll pulls its manifest — symmetric with the trigger, which bumps the
      // same tenant. (Until 2026-10-05 this looped over `affectedTenantIds`,
      // which only the tenant branch fills, so a group/device all-clear never
      // moved the epoch: a poll-only screen waited for the content revision or
      // its periodic reconcile to notice the all-clear — gap G6.) `active` is
      // left alone: the tenant-wide alert state was never touched here.
      invalidateTenantState(ownedTenantId);
      bumpTenantEmergencyEpoch({ redis: this.redisService }, ownedTenantId);
      // The scope channel, plus the device channel of every screen whose
      // glass changed that the scope channel cannot reach — the other side of
      // a display, a screen moved out of the group mid-incident. The player
      // answers ALL_CLEAR by re-reading its manifest, so a screen that went
      // back to an older alert simply shows that alert.
      const extraChannels = changedScreenIds
        .map((sid) => `device:${sid}`)
        .filter((ch) => ch !== channel);
      clearFanout = this.dispatchEmergencyFanout(
        [channel, ...extraChannels],
        signedMessage,
        { scopeType, overrideId, userId: req.user?.id, action: 'all-clear' },
      );
    }
    await clearFanout;

    // Interruption ledger — after the all-clear's writes, audit rows and
    // dispatch; not awaited, never throws (see recordAlertLedger).
    this.recordAlertLedger({
      kind: 'emergency-clear',
      overrideId,
      cause: 'all-clear',
      isDrill: clearingDrill,
      scopeType,
      ...(scopeType === 'tenant'
        ? { tenantIds: affectedTenantIds }
        : { screens: changedScreenIds.map((sid) => ({ id: sid, tenantId: ownedTenantId })) }),
    });

    // Customer alert emails — record copy; not awaited, never throws.
    this.queueAlertEmail({
      event: 'CLEARED',
      overrideId,
      isDrill: clearingDrill,
      tenantIds: scopeType === 'tenant' ? affectedTenantIds : [ownedTenantId],
    });

    // EMG-01 review round 3 — the kept alerts, ONE PER ALERT (a school's own
    // alert is also on its child locations), the way GET /emergency/active
    // lists them; and whether that list shows them to THIS caller.
    const keptAlerts = onePerKeptAlert(keptTenants);
    const keptListedForCaller =
      keptAlerts.length > 0
        ? await this.keptAlertsListedFor(
            (req as { user?: CallerOfKeptList } | undefined)?.user,
            scopeId,
          )
        : false;

    return {
      success: true,
      isDrill: clearingDrill,
      affectedTenantIds,
      affectedTenantCount: affectedTenantIds.length,
      // EMG-01 review round 1 — locations below the scope that hold their
      // own, different alert and were NOT cleared (empty for an id-less
      // request). Review round 3: one entry per kept alert, at the topmost
      // location holding it — the entry GET /emergency/active lists.
      keptTenantIds: keptAlerts.map((k) => k.tenantId),
      // Review round 3 — true only when the caller's own GET
      // /emergency/active lists those alerts (a district or super admin
      // whose own tenant is the scope or above it). False otherwise: a
      // school admin's list shows only their own tenant.
      keptListedForCaller,
      // 2026-12-02 — tenant scope: the tenants whose screens went back to
      // another alert they still hold (each got that alert's signed push).
      ...(scopeType === 'tenant' ? { restoredTenantIds } : {}),
      message:
        (affectedTenantIds.length > 1
          ? `All clear dispatched to ${channel} and ${affectedTenantIds.length - 1} child location(s) for ${overrideId}`
          : `All clear dispatched to ${channel} for ${overrideId}`) +
        (keptAlerts.length > 0
          ? `; ${keptAlerts.length} child location(s) kept their own active alert`
          : ''),
    };
  }

  /**
   * EMG-01 review round 3 — does this caller's GET /emergency/active list
   * the alerts a tenant all-clear on `scopeId` kept? It lists the caller's
   * own tenant and, for a district or super admin only, every tenant below
   * it (`mayTargetDescendants`). A district admin's scope is their tenant or
   * below it (`resolveScopeTenant` proved that); a super admin may act on any
   * tenant, so theirs is checked. Fails towards "not listed": the words that
   * then reach the operator claim less.
   */
  private async keptAlertsListedFor(
    user: CallerOfKeptList | undefined,
    scopeId: string,
  ): Promise<boolean> {
    if (!this.mayTargetDescendants(user)) return false;
    const callerTenantId = this.callerTenantIdOf(user);
    if (!callerTenantId) return false;
    if (scopeId === callerTenantId) return true;
    if (user?.role === AppRole.DISTRICT_ADMIN) return true;
    try {
      return await isDescendantTenant(
        this.prisma.client.tenant as unknown as Parameters<
          typeof isDescendantTenant
        >[0],
        scopeId,
        callerTenantId,
      );
    } catch {
      return false;
    }
  }

  /**
   * 2026-12-02 — the alert-stack columns of these tenants (plus `parentId`, so
   * a kept school can be reported once per alert), keyed by id. Throws when
   * the read fails; every caller decides what that means.
   */
  private async readTenantStackRows(ids: string[]): Promise<Map<string, any>> {
    if (ids.length === 0) return new Map();
    const rows = (await this.prisma.client.tenant.findMany({
      where: { id: { in: ids } },
      select: { id: true, parentId: true, ...TENANT_ALERT_STACK_SELECT } as any,
    })) as any[];
    return new Map(rows.map((r) => [r.id as string, r]));
  }

  // ───────────────────────────────────────────────────────────
  // Sprint 5: Emergency System Expansion
  // SOS, broadcast text, media-rich alerts, polling fallback.
  // Each new endpoint mirrors the /trigger flow exactly:
  //   1. Persist an EmergencyMessage (polling fallback source)
  //   2. Write an immutable AuditLog entry
  //   3. Sign the payload with WebsocketSignerService
  //   4. Publish to Redis; swallow failures so screens poll
  // ───────────────────────────────────────────────────────────

  /**
   * Staff SOS trigger. Intentionally permissive on role — any authenticated
   * user EXCEPT RESTRICTED_VIEWER can fire (covers teachers + non-admin
   * staff who aren't provisioned for /trigger). RESTRICTED_VIEWER is
   * read-only by definition and shouldn't have any panic capability.
   *
   * Audit fix (#4): explicitly block RESTRICTED_VIEWER instead of relying
   * on it never being deployed. Hold-to-trigger UX on the client + audit
   * log per attempt remain the abuse mitigations.
   */
  @Post('sos')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN, AppRole.CONTRIBUTOR)
  async triggerSos(
    @Body(new ZodValidationPipe(SosInputSchema)) body: SosInput,
    @Req() req: any,
  ) {
    const user = req.user || {};
    const tenantId = user.schoolId || user.tenantId || user.districtId;
    if (!tenantId) {
      return { success: false, message: 'SOS rejected — user has no tenant context' };
    }

    // SECURITY: SSRF allowlist on the SOS voice clip — same reason as
    // overridePayload.mediaUrl on /trigger.
    assertAllowedEmergencyMediaUrl(body.voiceClipUrl, 'voiceClipUrl');

    const messageId = `sos_${crypto.randomUUID()}`;
    const severity = 'CRITICAL';
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000); // 30 min

    // emergency-007 fix: even though SosInputSchema caps location at 500
    // chars, it doesn't strip control characters. The string flows into
    // (a) textBlob rendered onscreen, (b) AuditLog.details, (c) console
    // and Sentry log lines. A `\r\n` injection could forge a fake log
    // entry, splice arbitrary content into the screen overlay, or
    // confuse downstream log-processing pipelines. Strip CR/LF/TAB and
    // re-cap length defensively.
    const safeLocation = body.location
      ? String(body.location).replace(/[\r\n\t]/g, ' ').trim().slice(0, 500)
      : null;

    const textBlob = safeLocation
      ? `SOS from ${user.email || 'staff'} — ${safeLocation}`
      : `SOS from ${user.email || 'staff'}`;

    // Wrap message + audit in one transaction so a failure in either
    // one rolls both back — no orphan EmergencyMessage without audit,
    // no audit row referencing a message that never persisted.
    await this.prisma.client.$transaction([
      this.prisma.client.emergencyMessage.create({
        data: {
          id: messageId,
          tenantId,
          triggeredByUserId: user.id || null,
          type: 'SOS',
          severity,
          textBlob,
          mediaUrls: null,
          audioUrl: body.voiceClipUrl || null,
          scopeType: 'tenant',
          scopeId: tenantId,
          expiresAt,
        },
      }),
      this.prisma.client.auditLog.create({
        data: {
          action: 'SOS_TRIGGER',
          targetType: 'tenant',
          targetId: tenantId,
          tenantId,
          userId: user.id,
          details: JSON.stringify({
            messageId,
            severity,
            // emergency-007: sanitized location goes into the audit log so
            // a malicious \r\n can't split log entries during forensic review.
            location: safeLocation,
            hasVoiceClip: !!body.voiceClipUrl,
            triggerAt: new Date().toISOString(),
          }),
        },
      }),
    ]);

    const signedMessage = this.signer.signMessage('SOS', {
      messageId,
      severity,
      textBlob,
      audioUrl: body.voiceClipUrl,
      // emergency-007: signed payload also carries the sanitized version.
      location: safeLocation,
      triggeredBy: user.email || user.id,
      expiresAt: Math.floor(expiresAt.getTime() / 1000),
    });

    const channel = `tenant:${tenantId}`;
    // Move the revision so a screen on the cheap poll notices SOMETHING
    // emergency-shaped happened. `active` is untouched: an SOS is a pushed
    // message, not a tenant-wide manifest alert (the overlay's own
    // `/emergency/messages` reconcile is what actually delivers it).
    bumpTenantEmergencyEpoch({ redis: this.redisService }, tenantId);
    try {
      await this.redisService.publish(channel, signedMessage);
    } catch (error) {
      Sentry.withScope((s) => {
        s.setTag('emergency.action', 'sos');
        s.setTag('emergency.scopeType', 'tenant');
        s.setUser({ id: user.id });
        s.setExtra('messageId', messageId);
        s.setExtra('channel', channel);
        Sentry.captureException(error);
      });
      console.warn(`[Emergency] SOS redis publish failed for ${channel}. Falling back to HTTP polling. Error: ${error}`);
    }

    return { success: true, messageId, message: `SOS dispatched to ${channel}` };
  }

  /**
   * Text-overlay broadcast. Renders on top of the running playlist.
   * Admins only, same role set as /trigger.
   */
  @Post('broadcast')
  @AllowPanicBypass()
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async broadcastText(
    @Body(new ZodValidationPipe(BroadcastInputSchema)) body: BroadcastInput,
    @Req() req: any,
  ) {
    const user = req.user || {};
    const { scopeType, scopeId, text, severity, durationMs } = body;
    // Banner colour / scrolling (2026-11-01): INFO + WARN banners only. A
    // CRITICAL broadcast is the full-screen alert; it keeps its own look.
    const bannerStyle = severity === 'CRITICAL' ? null : sanitizeBannerOptions(body.banner);
    if (body.screenIds && body.screenIds.length > 0) {
      const expires = body.expiresAt
        ? new Date(typeof body.expiresAt === 'number' ? body.expiresAt * 1000 : body.expiresAt)
        : new Date(Date.now() + (durationMs ?? 5 * 60 * 1000));
      return this.dispatchToScreenSet({
        kind: 'broadcast', screenIds: body.screenIds, user, severity, textBlob: text,
        mediaUrls: [], audioUrl: undefined, expiresAt: expires, bannerStyle,
      });
    }

    // SECURITY: verify the caller owns the target scope before any mutation.
    const ownedTenantId = await this.resolveScopeTenant(scopeType, scopeId, user);

    const messageId = `bcast_${crypto.randomUUID()}`;
    const expiresAtDate = body.expiresAt
      ? new Date(typeof body.expiresAt === 'number' ? body.expiresAt * 1000 : body.expiresAt)
      : durationMs
        ? new Date(Date.now() + durationMs)
        : new Date(Date.now() + 5 * 60 * 1000); // 5 min default

    // ── EM-01 (2026-08-04) — DISTRICT BROADCASTS REACHED ZERO SCREENS ──────
    //
    // This handler published to exactly ONE channel and wrote exactly ONE
    // EmergencyMessage row, both keyed on the scope the operator picked. The
    // trigger path was fixed for this long ago (see the fan-out at the
    // `publishChannels` comment above); broadcast and media-alert were not —
    // `collectDescendantTenantIds` had only two call sites in this file, both
    // on trigger/clear.
    //
    // BOTH delivery tiers therefore missed every child school:
    //   * WS  — realtime.gateway matches a scope publish against the DEVICE'S
    //           OWN tenantId, so a screen in school B never sees
    //           `tenant:<districtId>`.
    //   * poll — deviceMessages filters `where: { tenantId: screen.tenantId }`
    //           with no ancestor walk (unlike the manifest, which has one).
    //
    // Since the documented production shape is that the district tenant owns
    // NO screens directly (41 paired screens sit under child tenants), a
    // district-wide broadcast was delivered to nobody — and still returned
    // `{ success: true }`, so the operator believed seven schools had it.
    // Silent total non-delivery on a life-safety surface.
    //
    // Fan out the same way trigger does: one message row per affected tenant
    // so each school's poll finds it, and one publish per tenant channel.
    // Each descendant gets its OWN messageId (the row id is the PK, and the
    // player dedups on the id it is handed), so the pushed message and the
    // polled row always agree.
    let affectedTenantIds: string[] = [ownedTenantId];
    if (scopeType === 'tenant') {
      const descendantTenantIds = await collectDescendantTenantIds(
        this.prisma.client.tenant as any,
        scopeId,
      );
      affectedTenantIds = [scopeId, ...descendantTenantIds];
    }
    // messageId (the caller-visible one) belongs to the scope the operator
    // targeted; descendants get derived ids.
    const idForTenant = (tid: string) =>
      tid === affectedTenantIds[0] ? messageId : `${messageId}_${tid}`;

    // Atomic message rows + audit so a partial failure can't orphan any of them.
    await this.prisma.client.$transaction([
      ...affectedTenantIds.map((tid) =>
        this.prisma.client.emergencyMessage.create({
          data: {
            id: idForTenant(tid),
            tenantId: tid,
            triggeredByUserId: user.id || null,
            type: 'TEXT_BROADCAST',
            severity,
            textBlob: text,
            mediaUrls: null,
            audioUrl: null,
            scopeType,
            scopeId,
            expiresAt: expiresAtDate,
            ...(bannerStyle ? { bannerStyle: { ...bannerStyle } as Record<string, string> } : {}),
          },
        }),
      ),
      this.prisma.client.auditLog.create({
        data: {
          action: 'BROADCAST_TEXT',
          targetType: scopeType,
          targetId: scopeId,
          tenantId: ownedTenantId,
          userId: user.id,
          details: JSON.stringify({
            messageId,
            severity,
            len: text.length,
            durationMs,
            affectedTenantCount: affectedTenantIds.length,
          }),
        },
      }),
    ]);

    const channel = `${scopeType}:${scopeId}`;
    const publishTargets =
      scopeType === 'tenant'
        ? affectedTenantIds.map((tid) => ({ ch: `tenant:${tid}`, id: idForTenant(tid) }))
        : [{ ch: channel, id: messageId }];

    // Move the revision for every tenant this broadcast reached, before the
    // fan-out below. `active` untouched (a text overlay is not a manifest
    // alert) — see the SOS bump for the full reasoning.
    for (const tid of affectedTenantIds) {
      bumpTenantEmergencyEpoch({ redis: this.redisService }, tid);
    }

    // Each publish is caught INDEPENDENTLY: one school's Redis hiccup must not
    // skip the remaining schools' fan-out — they would each be silently
    // demoted to the HTTP-poll tier while the operator believes it landed.
    for (const target of publishTargets) {
      const signedMessage = this.signer.signMessage('TEXT_BROADCAST', {
        messageId: target.id,
        severity,
        text,
        expiresAt: Math.floor(expiresAtDate.getTime() / 1000),
        ...(bannerStyle ? { banner: bannerStyle } : {}),
      });
      try {
        await this.redisService.publish(target.ch, signedMessage);
      } catch (error) {
        Sentry.withScope((s) => {
          s.setTag('emergency.action', 'broadcast');
          s.setTag('emergency.scopeType', scopeType);
          s.setUser({ id: user.id });
          s.setExtra('messageId', target.id);
          s.setExtra('channel', target.ch);
          Sentry.captureException(error);
        });
        console.warn(`[Emergency] Broadcast redis publish failed for ${target.ch}. Falling back to HTTP polling. Error: ${error}`);
      }
    }

    return {
      success: true,
      messageId,
      affectedTenantIds,
      affectedTenantCount: affectedTenantIds.length,
      message: `Broadcast dispatched to ${affectedTenantIds.length} location(s)`,
    };
  }

  /**
   * Media-rich emergency alert — images/video/audio attached.
   */
  @Post('media-alert')
  @AllowPanicBypass()
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async mediaAlert(
    @Body(new ZodValidationPipe(MediaAlertInputSchema)) body: MediaAlertInput,
    @Req() req: any,
  ) {
    const user = req.user || {};
    const { scopeType, scopeId, mediaUrls, audioUrl, textBlob, severity } = body;

    // SECURITY: SSRF allowlist — every URL field the operator can set must
    // resolve to the tenant's storage allowlist before we hand it to the
    // player to fetch.
    assertAllowedEmergencyMediaUrls(mediaUrls, 'mediaUrls');
    assertAllowedEmergencyMediaUrl(audioUrl, 'audioUrl');

    if (body.screenIds && body.screenIds.length > 0) {
      return this.dispatchToScreenSet({
        kind: 'media', screenIds: body.screenIds, user, severity, textBlob,
        mediaUrls, audioUrl,
        expiresAt: body.expiresAt
          ? new Date(typeof body.expiresAt === 'number' ? body.expiresAt * 1000 : body.expiresAt)
          : new Date(Date.now() + 60 * 60 * 1000),
      });
    }

    // SECURITY: verify the caller owns the target scope before any mutation.
    const ownedTenantId = await this.resolveScopeTenant(scopeType, scopeId, user);

    const messageId = `media_${crypto.randomUUID()}`;
    const expiresAtDate = body.expiresAt
      ? new Date(typeof body.expiresAt === 'number' ? body.expiresAt * 1000 : body.expiresAt)
      : new Date(Date.now() + 60 * 60 * 1000); // 1 hr default

    // EM-01 (2026-08-04) — same district fan-out bug as broadcastText; see the
    // long note there. A district-scope media alert (evacuation map, shelter
    // photo, audio instruction) published to one channel and wrote one row, so
    // it reached zero screens whenever the district tenant owns none directly
    // — while still returning success.
    let affectedTenantIds: string[] = [ownedTenantId];
    if (scopeType === 'tenant') {
      const descendantTenantIds = await collectDescendantTenantIds(
        this.prisma.client.tenant as any,
        scopeId,
      );
      affectedTenantIds = [scopeId, ...descendantTenantIds];
    }
    const idForTenant = (tid: string) =>
      tid === affectedTenantIds[0] ? messageId : `${messageId}_${tid}`;

    // Atomic message rows + audit — matches the other emergency endpoints.
    await this.prisma.client.$transaction([
      ...affectedTenantIds.map((tid) =>
        this.prisma.client.emergencyMessage.create({
          data: {
            id: idForTenant(tid),
            tenantId: tid,
            triggeredByUserId: user.id || null,
            type: 'MEDIA_ALERT',
            severity,
            textBlob,
            mediaUrls: mediaUrls && mediaUrls.length ? JSON.stringify(mediaUrls) : null,
            audioUrl: audioUrl || null,
            scopeType,
            scopeId,
            expiresAt: expiresAtDate,
          },
        }),
      ),
      this.prisma.client.auditLog.create({
        data: {
          action: 'MEDIA_ALERT',
          targetType: scopeType,
          targetId: scopeId,
          tenantId: ownedTenantId,
          userId: user.id,
          details: JSON.stringify({
            messageId,
            severity,
            mediaCount: mediaUrls.length,
            hasAudio: !!audioUrl,
            affectedTenantCount: affectedTenantIds.length,
          }),
        },
      }),
    ]);

    const channel = `${scopeType}:${scopeId}`;
    const publishTargets =
      scopeType === 'tenant'
        ? affectedTenantIds.map((tid) => ({ ch: `tenant:${tid}`, id: idForTenant(tid) }))
        : [{ ch: channel, id: messageId }];

    // Same as the broadcast path: revision moves, `active` untouched.
    for (const tid of affectedTenantIds) {
      bumpTenantEmergencyEpoch({ redis: this.redisService }, tid);
    }

    for (const target of publishTargets) {
      const signedMessage = this.signer.signMessage('MEDIA_ALERT', {
        messageId: target.id,
        severity,
        textBlob,
        mediaUrls,
        audioUrl,
        expiresAt: Math.floor(expiresAtDate.getTime() / 1000),
      });
      try {
        await this.redisService.publish(target.ch, signedMessage);
      } catch (error) {
        Sentry.withScope((s) => {
          s.setTag('emergency.action', 'media-alert');
          s.setTag('emergency.scopeType', scopeType);
          s.setUser({ id: user.id });
          s.setExtra('messageId', target.id);
          s.setExtra('channel', target.ch);
          Sentry.captureException(error);
        });
        console.warn(`[Emergency] Media alert redis publish failed for ${target.ch}. Falling back to HTTP polling. Error: ${error}`);
      }
    }

    return {
      success: true,
      messageId,
      affectedTenantIds,
      affectedTenantCount: affectedTenantIds.length,
      message: `Media alert dispatched to ${affectedTenantIds.length} location(s)`,
    };
  }

  /**
   * A broadcast / media alert aimed at a HAND-PICKED SET of screens
   * (2026-10-31, `screenIds`). The set is stored on the row(s): one row per
   * tenant the screens sit in (the device poll pins `tenantId` to the screen's
   * own tenant), `scopeType: 'devices'`, `scopeId` = the send's root message
   * id (so a clear finds every sibling), `screenIds` = that tenant's share.
   *
   * SECURITY: EVERY id must exist and belong to a tenant the caller may act
   * on (`resolveScopeTenant`, the same gate as every other scope). One bad id
   * refuses the whole request and writes nothing. A double-sided unit named by
   * either pane reaches both panes (`deviceScopeScreenIds`).
   */
  private async dispatchToScreenSet(args: {
    kind: 'broadcast' | 'media';
    screenIds: string[];
    user: any;
    severity: string;
    textBlob: string;
    mediaUrls: string[];
    audioUrl?: string;
    expiresAt: Date;
    bannerStyle?: ReturnType<typeof sanitizeBannerOptions>;
  }) {
    const { kind, user, severity, textBlob, mediaUrls, audioUrl, expiresAt } = args;
    const bannerStyle = kind === 'broadcast' ? args.bannerStyle ?? null : null;
    const named = [...new Set(args.screenIds)];
    // ten-ok: ownership RESOLVER — tenantId is verified against the caller below (403); SUPER_ADMIN cross-tenant by design
    const found: Array<{ id: string; tenantId: string | null; faceOfScreenId?: string | null }> =
      (await this.prisma.client.screen.findMany({
        where: { id: { in: named } },
        select: { id: true, tenantId: true, faceOfScreenId: true },
      })) ?? [];
    if (found.length !== named.length) {
      throw new NotFoundException('One or more of the chosen screens were not found');
    }
    if (found.some((r) => !r.tenantId)) {
      throw new BadRequestException('One or more of the chosen screens are not assigned to a location');
    }
    const roots = [...new Set(found.map((r) => r.faceOfScreenId || r.id))];
    // ten-ok: ownership RESOLVER — every resulting row's tenant is verified below
    const unit: Array<{ id: string; tenantId: string | null; faceOfScreenId?: string | null }> =
      (await this.prisma.client.screen.findMany({
        where: { OR: [{ id: { in: roots } }, { faceOfScreenId: { in: roots } }] },
        select: { id: true, tenantId: true, faceOfScreenId: true },
      })) ?? [];
    const rowsById = new Map([...found, ...unit].map((r) => [r.id, r]));
    const finalIds = new Set<string>(named);
    for (const id of named) for (const x of deviceScopeScreenIds(id, unit)) finalIds.add(x);

    const byTenant = new Map<string, string[]>();
    for (const id of finalIds) {
      const tid = rowsById.get(id)?.tenantId;
      if (!tid) continue; // a pane with no tenant is not a deliverable screen
      byTenant.set(tid, [...(byTenant.get(tid) ?? []), id]);
    }
    // Every tenant must be reachable by the caller — one refusal refuses all.
    for (const tid of byTenant.keys()) await this.resolveScopeTenant('tenant', tid, user);

    const tenantIds = [...byTenant.keys()].sort();
    const rootTenantId = tenantIds[0];
    const messageId = `${kind === 'media' ? 'media' : 'bcast'}_${crypto.randomUUID()}`;
    const idForTenant = (tid: string) => (tid === rootTenantId ? messageId : `${messageId}_${tid}`);

    await this.prisma.client.$transaction([
      ...tenantIds.map((tid) =>
        this.prisma.client.emergencyMessage.create({
          data: {
            id: idForTenant(tid),
            tenantId: tid,
            triggeredByUserId: user.id || null,
            type: kind === 'media' ? 'MEDIA_ALERT' : 'TEXT_BROADCAST',
            severity,
            textBlob,
            mediaUrls: mediaUrls.length ? JSON.stringify(mediaUrls) : null,
            audioUrl: audioUrl || null,
            scopeType: 'devices',
            scopeId: messageId,
            screenIds: byTenant.get(tid)!,
            expiresAt,
            ...(bannerStyle ? { bannerStyle: { ...bannerStyle } as Record<string, string> } : {}),
          },
        }),
      ),
      this.prisma.client.auditLog.create({
        data: {
          action: kind === 'media' ? 'MEDIA_ALERT' : 'BROADCAST_TEXT',
          targetType: 'devices',
          targetId: messageId,
          tenantId: rootTenantId,
          userId: user.id,
          details: JSON.stringify({
            messageId,
            severity,
            screenCount: finalIds.size,
            affectedTenantCount: tenantIds.length,
          }),
        },
      }),
    ]);

    for (const tid of tenantIds) bumpTenantEmergencyEpoch({ redis: this.redisService }, tid);

    const expiresEpoch = Math.floor(expiresAt.getTime() / 1000);
    const pushes: Array<Promise<void>> = [];
    for (const tid of tenantIds) {
      const id = idForTenant(tid);
      const signed =
        kind === 'media'
          ? this.signer.signMessage('MEDIA_ALERT', { messageId: id, severity, textBlob, mediaUrls, audioUrl, expiresAt: expiresEpoch })
          : this.signer.signMessage('TEXT_BROADCAST', { messageId: id, severity, text: textBlob, expiresAt: expiresEpoch, ...(bannerStyle ? { banner: bannerStyle } : {}) });
      for (const sid of byTenant.get(tid)!) {
        pushes.push(
          Promise.resolve(this.redisService.publish(`device:${sid}`, signed)).then(
            () => undefined,
            (error) => {
              Sentry.withScope((s) => {
                s.setTag('emergency.action', kind === 'media' ? 'media-alert' : 'broadcast');
                s.setTag('emergency.scopeType', 'devices');
                s.setExtra('messageId', id);
                s.setExtra('channel', `device:${sid}`);
                Sentry.captureException(error);
              });
              console.warn(`[Emergency] Screen-set publish failed for device:${sid}. Falling back to HTTP polling. Error: ${error}`);
            },
          ),
        );
      }
    }
    await Promise.all(pushes);

    return {
      success: true,
      messageId,
      affectedTenantIds: tenantIds,
      affectedTenantCount: tenantIds.length,
      affectedScreenCount: finalIds.size,
      message: `${kind === 'media' ? 'Media alert' : 'Broadcast'} dispatched to ${finalIds.size} screen(s)`,
    };
  }

  /**
   * All-clear for a specific EmergencyMessage (SOS / broadcast / media-alert).
   * Existing `:overrideId/all-clear` stays untouched for legacy overrides.
   */
  @Post('messages/:messageId/all-clear')
  @AllowPanicBypass()
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async clearMessage(
    @Param('messageId') messageId: string,
    @Req() req: any,
  ) {
    const user = req.user || {};
    // ten-ok: resolve-then-verify — tenant ownership asserted with 403 directly below; SUPER_ADMIN cross-tenant by design
    const existing = await this.prisma.client.emergencyMessage.findUnique({ where: { id: messageId } });
    if (!existing) {
      // Return 404-style response rather than swallowing — caller should know the message doesn't exist.
      throw new NotFoundException(`Emergency message '${messageId}' not found`);
    }

    // SECURITY: verify the caller owns the message's tenant before clearing.
    const callerTenantId: string = user?.tenantId || user?.schoolId || user?.districtId;
    const isSuper: boolean = user?.role === AppRole.SUPER_ADMIN;
    // A district admin reaches DOWN: a broadcast aimed at one group / screen of
    // a school is stored under that school's tenant (2026-10-31, targeted
    // broadcasts), and the district admin who sent it must be able to clear it.
    const mayReachDownward =
      !isSuper &&
      existing.tenantId !== callerTenantId &&
      user?.role === AppRole.DISTRICT_ADMIN &&
      !!callerTenantId &&
      (await isDescendantTenant(this.prisma.client.tenant as any, existing.tenantId, callerTenantId));
    if (!isSuper && existing.tenantId !== callerTenantId && !mayReachDownward) {
      throw new ForbiddenException(
        'You do not have permission to clear emergency messages for this scope.',
      );
    }
    await assertSupportReach(user, existing.tenantId); // SUPPORT ACCESS (2026-10-11)

    // ── 2026-10-22 — a clear reaches every copy the send fanned out ──────
    // A tenant-scoped broadcast / media alert is stored as one row per
    // descendant tenant (`idForTenant` in broadcastText / mediaAlert). This
    // handler cleared exactly the row the operator named, so a district
    // "Clear" took the district's own copy down and left every school's copy
    // live until expiry — the same subtree-blindness the lockdown all-clear
    // was fixed for on 2026-08-03. Reach is the VERIFIED owning tenant plus
    // its descendants (the same subtree a tenant all-clear covers); the id
    // set is derived from the row's own id, and every write below is pinned
    // to that subtree so an id collision could never reach outside it.
    // A group / device-scoped message has no copies; the walk is skipped.
    let descendantTenantIds =
      existing.scopeType === 'tenant'
        ? await collectDescendantTenantIds(this.prisma.client.tenant as any, existing.tenantId)
        : [];
    let affectedTenantIds = [existing.tenantId, ...descendantTenantIds];
    let targetIds = clearTargetMessageIds(messageId, existing.tenantId, descendantTenantIds);
    // 2026-10-31 — a send to a hand-picked SET of screens is one row per
    // tenant, all sharing `scopeId` = the send's root id. Clear every sibling
    // the caller may reach (their own tenant, plus the subtree for a district
    // admin; a super admin reaches all, each behind a support-access check).
    if (existing.scopeType === 'devices') {
      let reach: string[] | null = null;
      if (!isSuper) {
        reach = [callerTenantId];
        if (user?.role === AppRole.DISTRICT_ADMIN) {
          reach.push(...(await collectDescendantTenantIds(this.prisma.client.tenant as any, callerTenantId)));
        }
      }
      // ten-ok: siblings share the verified row's scopeId; narrowed to the caller's reach below
      const siblings: Array<{ id: string; tenantId: string }> =
        (await this.prisma.client.emergencyMessage.findMany({
          where: { scopeType: 'devices', scopeId: existing.scopeId, ...(reach ? { tenantId: { in: reach } } : {}) },
          select: { id: true, tenantId: true },
        })) ?? [];
      for (const sib of siblings) if (isSuper && sib.tenantId !== existing.tenantId) await assertSupportReach(user, sib.tenantId);
      targetIds = [...new Set([messageId, ...siblings.map((x) => x.id)])];
      affectedTenantIds = [...new Set([existing.tenantId, ...siblings.map((x) => x.tenantId)])];
      descendantTenantIds = affectedTenantIds.filter((t) => t !== existing.tenantId);
    }
    // ten-ok: id set derived from the verified row above; tenantId pinned to the verified subtree
    const copies: Array<{ id: string; tenantId: string; scopeType: string; scopeId: string; screenIds?: string[] }> =
      (await this.prisma.client.emergencyMessage.findMany({
        where: { id: { in: targetIds }, tenantId: { in: affectedTenantIds } },
        select: { id: true, tenantId: true, scopeType: true, scopeId: true, screenIds: true },
      })) ?? [];
    if (!copies.some((c) => c.id === existing.id)) {
      copies.unshift({
        id: existing.id,
        tenantId: existing.tenantId,
        scopeType: existing.scopeType,
        scopeId: existing.scopeId,
        screenIds: (existing as any).screenIds ?? [],
      });
    }

    // Atomic clear + audit — if audit fails we must not leave the
    // message marked cleared with no trail of who did it. ONE audit row,
    // exactly as before, now naming every copy and tenant it reached.
    await this.prisma.client.$transaction([
      // Scoped by the VERIFIED owning subtree (defense-in-depth vs the
      // ownership check above racing a re-parent — updateMany because a
      // compound {id, tenantId} isn't a Prisma unique input).
      this.prisma.client.emergencyMessage.updateMany({
        where: { id: { in: targetIds }, tenantId: { in: affectedTenantIds } },
        data: { clearedAt: new Date(), clearedByUserId: user.id || null },
      }),
      this.prisma.client.auditLog.create({
        data: {
          action: 'CLEAR_EMERGENCY_MESSAGE',
          targetType: existing.scopeType,
          targetId: existing.scopeId,
          tenantId: existing.tenantId,
          userId: user.id,
          details: JSON.stringify({
            messageId,
            type: existing.type,
            clearedMessageIds: copies.map((c) => c.id),
            affectedTenantIds: [...new Set(copies.map((c) => c.tenantId))],
            affectedTenantCount: new Set(copies.map((c) => c.tenantId)).size,
          }),
        },
      }),
    ]);

    // Pushed SOS/TEXT_BROADCAST/MEDIA_ALERT overlays are cleared on the player
    // by the ALL_CLEAR_MESSAGE type, which removes ONLY the message id it
    // names from the screen's held set (apps/web/src/app/player/pushedMessages.ts,
    // EMG-04): any other held message stays, and the most severe one left is
    // shown. So `messageId` below must be the id that copy was pushed with; a
    // clear with no id, or an id the screen does not hold, changes nothing on
    // the glass. The bare ALL_CLEAR type only triggers a manifest re-fetch (the
    // secure path for OVERRIDE lockdowns) and never drops a pushed message — so
    // signing ALL_CLEAR here left the overlay stuck on screen with no way to
    // clear it.
    //
    // One publish per COPY, on the channel that copy was pushed on: a
    // tenant-scoped copy rode `tenant:<its own tenantId>` (the gateway matches
    // a tenant publish against the DEVICE's own tenant), a group / device
    // message rode `<scopeType>:<scopeId>`. Each carries ITS OWN id — the one
    // the screen was handed — so the player's reconcile and the push agree.
    const publishTargets = copies.flatMap((c) =>
      c.scopeType === 'devices'
        ? (c.screenIds ?? []).map((sid) => ({ ch: `device:${sid}`, id: c.id, tenantId: c.tenantId }))
        : [{
            ch: c.scopeType === 'tenant' ? `tenant:${c.tenantId}` : `${c.scopeType}:${c.scopeId}`,
            id: c.id,
            tenantId: c.tenantId,
          }],
    );
    // Same reasoning as the broadcast/SOS bumps: move the revision, leave
    // `active` alone (clearing a pushed message is not a tenant all-clear).
    for (const tid of new Set(publishTargets.map((p) => p.tenantId))) {
      bumpTenantEmergencyEpoch({ redis: this.redisService }, tid);
    }
    // Each publish is caught INDEPENDENTLY (same rule as the fan-out): one
    // school's Redis hiccup must not skip the rest — they fall back to the
    // poll tier, which no longer lists the copy, so the player's two-miss
    // reconcile takes the overlay down there too.
    for (const target of publishTargets) {
      const signedMessage = this.signer.signMessage('ALL_CLEAR_MESSAGE', {
        messageId: target.id,
        clearedBy: user.id || 'admin_system',
      });
      try {
        await this.redisService.publish(target.ch, signedMessage);
      } catch (error) {
        Sentry.withScope((s) => {
          s.setTag('emergency.action', 'clear-message');
          s.setTag('emergency.scopeType', existing.scopeType);
          s.setUser({ id: user.id });
          s.setExtra('messageId', target.id);
          s.setExtra('channel', target.ch);
          Sentry.captureException(error);
        });
        console.warn(`[Emergency] Clear publish failed for ${target.ch}. Error: ${error}`);
      }
    }

    const channel = `${existing.scopeType}:${existing.scopeId}`;
    return {
      success: true,
      clearedMessageIds: copies.map((c) => c.id),
      affectedTenantIds: [...new Set(copies.map((c) => c.tenantId))],
      affectedTenantCount: new Set(copies.map((c) => c.tenantId)).size,
      message: `All clear for ${messageId} dispatched to ${channel} (${copies.length} location copies)`,
    };
  }

  /**
   * HTTP polling fallback. Screens poll this every ~10s when Redis
   * is unavailable. Returns active (not cleared, not expired)
   * emergency messages for the given tenant/scope.
   * Intentionally unauthenticated at JWT level is NOT permitted —
   * screens paired to a tenant receive a device JWT separately.
   * For now we inherit controller-wide JwtAuthGuard; device auth
   * is a separate follow-up.
   */
  // ───────────────────────────────────────────────────────────
  // Alert targeting (2026-10-05) — "all screens, a group, or single
  // screens". Two reads for the operator surfaces (/panic, the dashboard
  // trigger modal and the active-alert overlay). Both carry EXACTLY the
  // trigger's authorization — `@AllowPanicBypass` + the same roles — so the
  // people who may send an alert can see where it can go and what is live,
  // and nobody else can. Neither one changes who may trigger.
  // ───────────────────────────────────────────────────────────

  /** The caller's own tenant — the same resolution `resolveScopeTenant` uses. */
  private callerTenantIdOf(user: any): string | null {
    return user?.tenantId || user?.schoolId || user?.districtId || null;
  }

  /**
   * May this caller aim an alert at a tenant BELOW their own? Mirrors the
   * downward clause of `resolveScopeTenant` exactly: a DISTRICT_ADMIN may
   * reach their schools, SUPER_ADMIN may reach anything; every other caller
   * — school admins and delegated staff — only their own tenant.
   */
  private mayTargetDescendants(user: any): boolean {
    return user?.role === AppRole.DISTRICT_ADMIN || user?.role === AppRole.SUPER_ADMIN;
  }

  /**
   * GET /api/v1/emergency/targets — what an alert can be aimed at.
   *
   *   allScreensCount — the screens an "All screens" alert reaches: the
   *                     caller's tenant AND every non-archived tenant below
   *                     it, because the tenant-scope trigger fans out to the
   *                     whole subtree (tenant-hierarchy.ts).
   *   groups / screens — only from tenants the caller may target on their
   *                     own (the rule `resolveScopeTenant` enforces on the
   *                     trigger), each with the number of screens an alert on
   *                     it reaches — whole double-sided displays included.
   *
   * On-demand only: /panic reads it once after sign-in, the dashboard modal
   * once per open. Never polled.
   */
  @Get('targets')
  @AllowPanicBypass()
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async targets(@Req() req: any) {
    const rootId = this.callerTenantIdOf(req.user);
    if (!rootId) {
      return { tenantId: null, tenantName: null, allScreensCount: 0, groups: [], screens: [] };
    }
    const descendantIds = await collectDescendantTenantIds(this.prisma.client.tenant as any, rootId);
    const subtreeIds = [rootId, ...descendantIds];
    const targetableIds = this.mayTargetDescendants(req.user) ? subtreeIds : [rootId];

    const [tenantRows, screenRows, groupRows] = await Promise.all([
      this.prisma.client.tenant.findMany({
        where: { id: { in: subtreeIds } },
        select: { id: true, name: true },
      }),
      this.prisma.client.screen.findMany({
        where: { tenantId: { in: subtreeIds } },
        select: {
          id: true,
          name: true,
          location: true,
          status: true,
          lastPingAt: true,
          tenantId: true,
          screenGroupId: true,
          faceOfScreenId: true,
        },
      }),
      this.prisma.client.screenGroup.findMany({
        where: { tenantId: { in: targetableIds } },
        select: { id: true, name: true, tenantId: true },
      }),
    ]);

    const tenantName = new Map<string, string>((tenantRows as any[]).map((t) => [t.id, t.name]));
    const groupName = new Map<string, string>((groupRows as any[]).map((g) => [g.id, g.name]));
    const targetable = new Set(targetableIds);
    const screens = (screenRows as any[]).filter((s) => s.tenantId && targetable.has(s.tenantId));
    const byTenant = new Map<string, any[]>();
    for (const s of screens) {
      const list = byTenant.get(s.tenantId) ?? [];
      list.push(s);
      byTenant.set(s.tenantId, list);
    }
    /** Every pane of the display `id` belongs to — what a device alert reaches. */
    const displayOf = (s: any): string[] =>
      deviceScopeScreenIds(s.id, (byTenant.get(s.tenantId) ?? []) as any);
    const now = Date.now();
    const online = (s: any): boolean => {
      if (s.status === 'REVOKED') return false;
      const last = s.lastPingAt ? new Date(s.lastPingAt).getTime() : 0;
      return !!last && now - last < SCREEN_ONLINE_GRACE_MS;
    };

    const groups = (groupRows as any[])
      .map((g) => {
        // Same set the trigger reaches: tenant-scoped members, whole displays.
        const reach = new Set<string>();
        for (const s of byTenant.get(g.tenantId) ?? []) {
          if (s.screenGroupId === g.id) for (const id of displayOf(s)) reach.add(id);
        }
        return {
          id: g.id,
          name: g.name,
          tenantId: g.tenantId,
          tenantName: tenantName.get(g.tenantId) ?? null,
          screenCount: reach.size,
        };
      })
      .sort((a, b) => String(a.name).localeCompare(String(b.name)));

    const screenList = screens
      .map((s) => ({
        id: s.id,
        name: s.name,
        location: s.location ?? null,
        online: online(s),
        groupId: s.screenGroupId ?? null,
        groupName: s.screenGroupId ? groupName.get(s.screenGroupId) ?? null : null,
        tenantId: s.tenantId,
        tenantName: tenantName.get(s.tenantId) ?? null,
        // A double-sided display is reached whole whichever side is named.
        displayScreenCount: displayOf(s).length,
      }))
      .sort((a, b) => String(a.name).localeCompare(String(b.name)));

    return {
      tenantId: rootId,
      tenantName: tenantName.get(rootId) ?? null,
      allScreensCount: (screenRows as any[]).length,
      groups,
      screens: screenList,
    };
  }

  /**
   * GET /api/v1/emergency/active — every alert that is live right now, with
   * its target, so each can be listed and ended on its own.
   *
   *   • the tenant-wide ("All screens") alert of the caller's tenant — read
   *     off the Tenant row, the state the manifest itself reads — with its id
   *     (`Tenant.emergencyAlertId`, EMG-01; null for an alert raised before
   *     that column existed);
   *   • one entry per GROUP / ONE-SCREEN alert, grouped from the override
   *     rows by alert identity (shown or covered — a covered alert is still
   *     live and comes back when the one over it clears);
   *   • a row from before alert identity (GPIO input, the floor-plan
   *     endpoint) as its own one-screen entry with `alertId: null`. Its
   *     all-clear falls back to the screen scope, which clears exactly it.
   *
   * Same tenant window as /targets. Read by the dashboard overlay while it is
   * mounted and by /panic while it is open — never by the global chrome.
   */
  @Get('active')
  @AllowPanicBypass()
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async activeAlerts(@Req() req: any) {
    const rootId = this.callerTenantIdOf(req.user);
    if (!rootId) return { alerts: [] };
    const descendantIds = await collectDescendantTenantIds(this.prisma.client.tenant as any, rootId);
    const subtreeIds = [rootId, ...descendantIds];
    const visibleIds = this.mayTargetDescendants(req.user) ? subtreeIds : [rootId];
    const visible = new Set(visibleIds);

    const [tenantRows, screenRows, overrideRows] = await Promise.all([
      this.prisma.client.tenant.findMany({
        where: { id: { in: subtreeIds } },
        select: {
          id: true,
          name: true,
          parentId: true,
          emergencyStatus: true,
          emergencyType: true,
          emergencyIsDrill: true,
          // EMG-01 — the tenant-wide alert's identity, so its all-clear names it.
          emergencyAlertId: true,
          emergencyTriggeredAt: true,
          // 2026-12-02 — the alerts the row covers (tenant-alert-stack.ts).
          emergencyOriginTenantId: true,
          emergencyDisplaced: true,
        } as any,
      }),
      this.prisma.client.screen.findMany({
        where: { tenantId: { in: subtreeIds } },
        select: { id: true, name: true, tenantId: true },
      }),
      this.overrideRowsFor({ in: visibleIds }),
    ]);

    const tenants = new Map<string, any>((tenantRows as any[]).map((t) => [t.id, t]));
    const screenName = new Map<string, string>((screenRows as any[]).map((s) => [s.id, s.name]));
    const isActive = (t: any) => !!t?.emergencyStatus && t.emergencyStatus !== 'INACTIVE';
    /** Screens an alert on tenant `tid` reaches: it and everything below it. */
    const subtreeScreenCount = (tid: string): number => {
      const inSubtree = (id: string | null | undefined): boolean => {
        for (let hop = 0, cur = id; cur && hop < 8; hop++) {
          if (cur === tid) return true;
          cur = tenants.get(cur)?.parentId ?? null;
        }
        return false;
      };
      return (screenRows as any[]).filter((s) => inSubtree(s.tenantId)).length;
    };

    const alerts: any[] = [];
    // ── Tenant-wide alerts ──────────────────────────────────────────────
    // A district alert fans out and writes every school's row, so when the
    // caller's own tenant is in alert the child rows are that same alert —
    // one entry. A child that is in alert while the root is NOT was raised
    // for that school alone, and a district admin may end it, so it lists.
    //
    // EMG-01 review round 1 — and a child whose row holds a DIFFERENT
    // identified alert while the root IS in alert raised its own after the
    // district's (a school's LOCKDOWN under a district WEATHER). The
    // district's all-clear leaves that school alone, so it lists too, or the
    // district admin would never see it. Once per alert: a sub-district's
    // alert is written on its schools as well, so a child listed under a
    // parent that holds the same id is that parent's entry.
    //
    // EMG-01 review round 2 — the same "once per alert" rule holds when the
    // caller's root is calm. A school that raised its own alert writes its id
    // on its child locations too, so listing every active child listed that
    // one alert once per location under ONE alertId: duplicate React keys in
    // the life-safety list, and a click on the location selecting the school.
    // A child whose visible, active parent holds the same identified alert is
    // that parent's entry. A child with no id (an alert raised before alert
    // identity) still lists on its own, exactly as before.
    //
    // 2026-12-02 — the alert stack (tenant-alert-stack.ts). A tenant holds
    // every tenant-wide alert aimed at it, so an alert can be held UNDER a
    // higher one its screens show (a school's HOLD under the district's
    // LOCKDOWN). It is still live, comes back when the higher one clears,
    // and its own operators must be able to end it: it lists, with
    // `onGlass: false`. The rules above become one rule for every alert a
    // tenant holds, shown or covered: an identified alert lists ONCE, at
    // the location that holds it whose listed parent does not (the district
    // for a district alert, the school for its own); an alert with no id
    // (raised before alert identity) lists on its own location as before.
    const root = tenants.get(rootId);
    const rootActive = isActive(root);
    const stackOf = (id: string) => tenantStackFromRow(tenants.get(id));
    const parentHolds = (id: string, alertId: string): boolean => {
      const parentId = (tenants.get(id) as { parentId?: unknown } | undefined)?.parentId;
      if (typeof parentId !== 'string' || !visible.has(parentId)) return false;
      return stackHoldsAlert(stackOf(parentId), alertId);
    };
    const isoOf = (v: unknown): string | null =>
      v instanceof Date ? v.toISOString() : typeof v === 'string' ? v : null;
    for (const tid of visibleIds) {
      const t = tenants.get(tid);
      const stack = stackOf(tid);
      for (const entry of stackEntries(stack)) {
        const onGlass = entry === stack.shown;
        if (entry.alertId) {
          if (parentHolds(tid, entry.alertId)) continue;
        } else if (!onGlass || (tid !== rootId && rootActive)) {
          // As before: a pre-identity alert lists on its own location, and a
          // child's only while the caller's own tenant is calm.
          continue;
        }
        alerts.push({
          // 2026-11-21 (EMG-01) — the trigger's overrideId. The dashboard and
          // /panic send it back on the all-clear, and the server refuses one
          // that names an alert the tenant no longer holds. NULL = an alert
          // raised before alert identity: its all-clear behaves as before.
          alertId: entry.alertId,
          scopeType: 'tenant',
          scopeId: tid,
          targetName: t?.name ?? null,
          tenantId: tid,
          tenantName: t?.name ?? null,
          // The shown alert reads its own columns exactly as before; a
          // covered one reads its stored entry.
          type: onGlass ? (t?.emergencyType ?? null) : entry.type,
          severity: onGlass ? (t?.emergencyStatus ?? null) : entry.severity,
          // 2026-10-10 — a drill, so the dashboard and /panic can say so.
          isDrill: entry.isDrill === true,
          // 2026-12-02 — false: held under a higher alert this location's
          // screens show; it comes up when that one clears.
          onGlass,
          screenCount: subtreeScreenCount(tid),
          showingCount: null,
          triggeredAt: onGlass ? isoOf(t?.emergencyTriggeredAt) : entry.triggeredAt,
        });
      }
    }

    // ── Group / one-screen alerts ───────────────────────────────────────
    const nowMs = Date.now();
    const scoped = new Map<string, any>();
    // A row whose screen was deleted puts nothing on any glass (deleting a
    // screen does not delete its override row). Listing it would show the
    // operator an alert they cannot end — a device all-clear on a deleted
    // screen is a 404 — and would hold the dashboard lock up forever.
    const liveScreens = new Set<string>((screenRows as any[]).map((s) => s.id));
    for (const row of overrideRows as any[]) {
      if (!visible.has(row.tenantId)) continue;
      if (!liveScreens.has(row.screenId)) continue;
      entriesOfRow(row).forEach((e, depth) => {
        if (isEntryExpired(e, nowMs)) return;
        // The tenant-wide alert's own location-based rows belong to the entry
        // above. So do pre-identity rows in a tenant that is in a tenant-wide
        // alert: the whole-organisation all-clear is what clears them.
        if (e.scopeType === 'tenant') return;
        if (!e.alertId && isActive(tenants.get(row.tenantId))) return;
        const key = e.alertId ?? `legacy:${row.screenId}`;
        let agg = scoped.get(key);
        if (!agg) {
          agg = {
            alertId: e.alertId,
            scopeType: e.alertId ? e.scopeType : 'device',
            scopeId: e.alertId ? e.scopeId : row.screenId,
            tenantId: row.tenantId,
            type: e.type,
            severity: e.severity,
            isDrill: e.isDrill,
            triggeredAt: e.triggeredAt,
            screens: new Set<string>(),
            showingCount: 0,
          };
          scoped.set(key, agg);
        }
        agg.screens.add(row.screenId);
        if (depth === 0) agg.showingCount += 1;
      });
    }
    const groupIds = [...scoped.values()].filter((a) => a.scopeType === 'group').map((a) => a.scopeId);
    const groupRows = groupIds.length
      ? await this.prisma.client.screenGroup.findMany({
          where: { id: { in: groupIds }, tenantId: { in: visibleIds } },
          select: { id: true, name: true },
        })
      : [];
    const groupName = new Map<string, string>((groupRows as any[]).map((g) => [g.id, g.name]));
    const scopedAlerts = [...scoped.values()]
      .map((a) => {
        // Where the all-clear must be sent. Normally the alert's own target.
        // If that target no longer exists — the group was deleted, or the
        // named side of a display was removed — send it to one of the screens
        // still carrying the alert: the device all-clear matches by alert id,
        // so it still ends exactly this alert on every screen it is on.
        const targetGone =
          (a.scopeType === 'group' && !groupName.has(a.scopeId)) ||
          (a.scopeType === 'device' && !liveScreens.has(a.scopeId));
        const anyScreen = [...a.screens][0] as string;
        return {
          alertId: a.alertId,
          scopeType: a.scopeType,
          scopeId: a.scopeId,
          targetName:
            (a.scopeType === 'group' ? groupName.get(a.scopeId) : screenName.get(a.scopeId)) ?? null,
          tenantId: a.tenantId,
          tenantName: tenants.get(a.tenantId)?.name ?? null,
          type: a.type,
          severity: a.severity,
          isDrill: a.isDrill === true,
          screenCount: a.screens.size,
          showingCount: a.showingCount,
          triggeredAt: a.triggeredAt,
          clearScopeType: targetGone ? 'device' : a.scopeType,
          clearScopeId: targetGone ? anyScreen : a.scopeId,
        };
      })
      .sort((x, y) => String(y.triggeredAt).localeCompare(String(x.triggeredAt)));

    return {
      alerts: [...alerts, ...scopedAlerts],
      // 2026-12-02 — whether a tenant-wide alert stacks over a location's
      // own (`tenant-alert-stack.ts`) or replaces it (the kill switch). The
      // dashboard's confirm step words its note from it.
      alertStack: tenantAlertStackDisabled() ? 'off' : 'on',
    };
  }

  // SDW-01: an unpaired screen keeps this read; with no tenant it answers
  // `{ active: [], tenantId: null }` below, before any query.
  @AllowUnpairedDevice()
  @Get('status')
  async status(
    @Req() req: any,
    @Query('tenantId') queryTenantId: string,
    @Query('scopeType') scopeType?: string,
    @Query('scopeId') scopeId?: string,
  ) {
    // Hardening (Sprint 7E audit fix #1): the caller can only see their
    // own tenant's emergency state. SUPER_ADMIN may pass an explicit
    // tenantId in the query; everyone else is locked to req.user.tenantId
    // regardless of what they pass. This was previously unscoped — any
    // authenticated user could enumerate tenant IDs and harvest active
    // lockdown messages from other schools.
    // ── DT-03 / DT-10 (2026-08-03) — device principals ──────────────────
    // `req.user.tenantId` for a device used to come straight off a claim
    // inside a multi-month token, so an unpaired / re-homed / dumpstered
    // screen kept reading its FORMER tenant's live lockdown traffic —
    // message text, media URLs, the active panic playlist — for the life
    // of the token. The global DeviceIdentityInterceptor now re-derives
    // that field from the live Screen row before any handler sees it (and
    // rejects a revoked credential outright), so `callerTenantId` below is
    // trustworthy for a device.
    //
    // The second half is scope: this handler applied NO per-scope filter,
    // so a device could read `device:`-scoped messages addressed to OTHER
    // rooms in the same tenant — precisely the isolation the sibling
    // `/messages` handler was built to enforce. A device principal now
    // gets the same membership filter.
    const isDevicePrincipal = req.user?.kind === 'device';
    const callerTenantId = req.user?.schoolId || req.user?.tenantId || req.user?.districtId;
    const isSuper = !isDevicePrincipal && req.user?.role === AppRole.SUPER_ADMIN;
    const tenantId = isSuper ? (queryTenantId || callerTenantId) : callerTenantId;

    if (!tenantId) {
      return { active: [], tenantId: null };
    }
    if (isSuper) await assertSupportReach(req.user, tenantId); // SUPPORT ACCESS (2026-10-11)

    const now = new Date();
    let rows: any[];
    if (isDevicePrincipal) {
      // Same visibility rule as the device poll below (2026-10-22): a copy
      // fanned out to this screen's tenant from a PARENT tenant is this
      // screen's message too. The optional scopeType/scopeId query filters
      // are an operator-console affordance and are not applied to a device.
      rows = await this.visibleDeviceMessages(
        {
          tenantId,
          screenId: typeof req.user?.sub === 'string' ? req.user.sub : '',
          groupId: req.user?.screenGroupId || null,
        },
        now,
      );
    } else {
      const where: any = {
        tenantId,
        clearedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      };
      if (scopeType) where.scopeType = scopeType;
      if (scopeId) where.scopeId = scopeId;
      rows = await this.prisma.client.emergencyMessage.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: 50,
      });
    }

    // 2026-10-31 (targeted broadcasts): a district admin can aim a broadcast at
    // ONE group / screen of a school below them. That row lives under the
    // school's tenant, so the console's active list (own tenant only) would
    // never show it — and it could not be cleared. Add the group / device
    // scoped rows of the caller's subtree. Tenant-scoped copies are NOT added
    // (they are fan-out copies of a row the caller's own tenant already lists).
    // Best-effort: a failed extra read leaves today's list exactly as it was.
    if (!isDevicePrincipal && (isSuper || req.user?.role === AppRole.DISTRICT_ADMIN)) {
      try {
        const below = await collectDescendantTenantIds(this.prisma.client.tenant as any, tenantId);
        if (below.length > 0) {
          const extra: any[] =
            (await this.prisma.client.emergencyMessage.findMany({
              where: {
                tenantId: { in: below },
                scopeType: { in: ['group', 'device', 'devices'] },
                clearedAt: null,
                OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
              },
              orderBy: { createdAt: 'desc' },
              take: 50,
            })) ?? [];
          const have = new Set(rows.map((r) => r.id));
          for (const r of extra) if (!have.has(r.id)) rows.push(r);
        }
      } catch {
        /* degrade to the own-tenant list */
      }
      // One screen-set send is one row per tenant; show it once, with the
      // whole set of screens.
      const seen = new Map<string, any>();
      const collapsed: any[] = [];
      for (const r of rows) {
        if (r.scopeType !== 'devices') { collapsed.push(r); continue; }
        const first = seen.get(r.scopeId);
        if (!first) {
          const copy = { ...r, screenIds: [...(r.screenIds ?? [])] };
          seen.set(r.scopeId, copy);
          collapsed.push(copy);
        } else {
          first.screenIds.push(...(r.screenIds ?? []));
        }
      }
      rows = collapsed;
    }

    const tenant = await this.prisma.client.tenant.findUnique({ where: { id: tenantId } });

    return {
      tenantId,
      tenantStatus: tenant?.emergencyStatus || 'INACTIVE',
      tenantPlaylistId: tenant?.emergencyPlaylistId || null,
      active: rows.map(r => this.toEmergencyMessageView(r)),
    };
  }

  /**
   * Shared row → wire shape mapper for active EmergencyMessage rows.
   * The player's <EmergencyOverlay> parses exactly this shape, so the
   * user-session /status path and the device-JWT /messages path below
   * MUST emit identical objects. Centralizing it keeps them in lockstep.
   */
  private toEmergencyMessageView(r: any) {
    // Banner options ride the poll too (2026-11-01), so a screen that missed
    // the push renders the same banner. Re-sanitised on the way out; only an
    // INFO / WARN text broadcast carries them.
    const banner = r.type === 'TEXT_BROADCAST' && r.severity !== 'CRITICAL' ? sanitizeBannerOptions(r.bannerStyle) : null;
    return {
      id: r.id,
      type: r.type,
      severity: r.severity,
      ...(banner ? { banner } : {}),
      textBlob: r.textBlob,
      mediaUrls: r.mediaUrls ? JSON.parse(r.mediaUrls) : [],
      audioUrl: r.audioUrl,
      scopeType: r.scopeType,
      scopeId: r.scopeId,
      ...(r.scopeType === 'devices' ? { screenIds: r.screenIds ?? [] } : {}),
      expiresAt: r.expiresAt ? Math.floor(r.expiresAt.getTime() / 1000) : null,
      createdAt: r.createdAt.toISOString(),
      triggeredByUserId: r.triggeredByUserId,
    };
  }

  /**
   * P0-2 (life-safety) — DEVICE-authenticated emergency-message poll.
   *
   * The existing GET /status above resolves the tenant from a USER
   * session (req.user.schoolId/tenantId), so a paired kiosk — which
   * carries a DEVICE JWT, not a user session — got a 401 and the
   * <EmergencyOverlay> self-poll silently swallowed it (`if (!res.ok)
   * return`). Net effect: SOS / TEXT_BROADCAST / MEDIA_ALERT reached
   * kiosks ONLY while the live WebSocket was healthy. Behind a
   * WS-blocking proxy (Squid/ZScaler/iboss/GoGuardian — the exact
   * reason the SSE + HTTP-poll fallback tiers exist) OR with Redis
   * down, these life-safety pushes were never delivered to the wall.
   *
   * This endpoint closes the HTTP-poll tier for device clients:
   *   - Auth: the controller-wide JwtAuthGuard already verifies a
   *     device JWT (kind:'device', sub:screenId) and populates
   *     req.user. RbacGuard short-circuits (this route has no
   *     @RequireRoles). We additionally HARD-REQUIRE kind==='device'
   *     so a user/api-key token can't reach this device-only path.
   *   - Tenant scope: resolved from the LIVE Screen row keyed by
   *     req.user.sub (the HMAC-signed screenId), NOT the JWT's
   *     tenantId claim. A screen re-paired to another tenant carries
   *     a stale claim until its 365-day token rotates; reading the
   *     live row prevents a cross-tenant leak through an old token.
   *   - Per-scope filter: a device only sees messages addressed to a
   *     scope it actually belongs to — tenant:<tenantId> (including a
   *     copy fanned out to that tenant by a send aimed at an ancestor,
   *     2026-10-22 — see `visibleDeviceMessages`), group:<screenGroupId>,
   *     or device:<screenId>. This stops a per-screen (Sprint 8b
   *     device-scoped) message for screen B from leaking onto screen A
   *     in the same tenant.
   *
   * No signing/HMAC/freshness/dedup is weakened: this is a READ of
   * the same EmergencyMessage rows the signer/AuditLog already
   * produced. The DB is the source of truth for the poll tier exactly
   * as it is for the user-session /status path.
   */
  // SDW-01: an unpaired screen keeps this read; `deviceMessages` answers
  // INACTIVE from the screen's own row when it has no tenant.
  @AllowUnpairedDevice()
  @Get('messages')
  async deviceMessagesRoute(@Req() req: any, @Res() res: Response): Promise<void> {
    const u = req?.user || {};
    const isDevice = u.kind === 'device' && typeof u.sub === 'string';

    // ── Pass 1 (2026-11-16, opt-in) - "has anything moved?" without Postgres ──
    // Measured 2026-11-16: 14,455 of these polls in one hour from 40 screens,
    // 99.4 % of them answered 304 by Express AFTER the three reads in
    // `deviceMessages` had already run. With `EMERGENCY_MESSAGES_FAST_304` on
    // for this screen (`all`, or a list of screen ids - the bench ring), a
    // screen that presents the exact ETag this process last sent it, under an
    // unmoved revision, gets its 304 before any query. Any doubt at all is
    // pass 2. Switch off (the default) = `revision` is null = the response is
    // the one this route has always sent. Contract: device-messages-rev.ts.
    const enabled = isDevice && deviceMessagesFastPathEnabled(u.sub);
    const revision = enabled ? await this.deviceMessagesRevision(req, u.sub) : null;
    if (enabled) {
      // Counts only, one line every ten minutes: the only outside view of
      // whether the hot path is being taken, and why not when it is not.
      if (!revision) noteDeviceMessagesWithoutRevision();
      const line = takeDeviceMessagesStatsLine(Date.now());
      if (line) console.log(line);
    }

    // ── Pass 2 - the answer itself, read live, exactly as before ──────────
    const answer = await answerDeviceMessagesPoll({
      screenId: isDevice ? u.sub : '',
      ifNoneMatch: req?.headers?.['if-none-match'],
      revision,
      readLive: () => this.deviceMessages(req),
    });

    if (answer.kind === 'not-modified') {
      // THE HOT PATH. No Prisma call has been made and none will be.
      res.setHeader('ETag', answer.etag);
      res.setHeader('Cache-Control', DEVICE_MESSAGES_CACHE_CONTROL);
      res.status(304).end();
      return;
    }
    if (answer.kind === 'fresh') {
      res.setHeader('ETag', answer.etag);
      res.setHeader('Cache-Control', DEVICE_MESSAGES_CACHE_CONTROL);
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      // Express still answers 304 by itself when the screen already holds
      // these exact bytes; the read happened, only the transfer is saved.
      res.status(200).send(answer.json);
      return;
    }
    res.status(200).json(answer.body);
  }

  /**
   * Pass 1's inputs, or null whenever the cheap question cannot be asked
   * safely - and null always means "read the database".
   *
   * Identity is the credential snapshot the global DeviceIdentityInterceptor
   * loaded and verified for THIS request (live row, not revoked, epoch
   * accepted). A request that did not come through it - every hand-built
   * spec, any future caller - has no such entry and never takes the hot path.
   * A 304 discloses nothing, and pass 2 re-reads the live row before a single
   * byte of content is sent: the same two-pass rule
   * `GET /screens/:id/emergency-rev` follows.
   *
   * The epoch read is capped far below its own 2 s ceiling: Redis being slow
   * is exactly when this backstop matters, so it must never wait on Redis.
   */
  private async deviceMessagesRevision(req: any, screenId: string) {
    const ctx = readDeviceRequestContext(req, screenId, DEVICE_IDENTITY_CREDENTIAL_MAX_AGE_MS);
    const state = ctx.hit ? ctx.state : null;
    return resolveDeviceMessagesRevision({
      screenId,
      identity: state
        ? { tenantId: state.tenantId, groupId: state.screenGroupId, status: state.status }
        : null,
      readEpochStamp: async (tenantId, now) => {
        let timer: ReturnType<typeof setTimeout> | null = null;
        try {
          const epoch = await Promise.race([
            readTenantEmergencyEpoch({ redis: this.redisService }, tenantId, now),
            new Promise<null>((resolve) => {
              timer = setTimeout(() => resolve(null), DEVICE_MESSAGES_EPOCH_DEADLINE_MS);
            }),
          ]);
          return epoch ? epoch.stamp : null;
        } finally {
          if (timer) clearTimeout(timer);
        }
      },
      tenantStateEpochOf: tenantStateEpoch,
      originId: emergencyRevOriginId(),
      now: Date.now(),
    });
  }

  /**
   * The device poll's answer. Every 200 the route above sends is this, read
   * live; the specs call it directly.
   */
  async deviceMessages(req: any) {
    const u = req.user || {};
    if (u.kind !== 'device' || !u.sub) {
      // This route is device-only. User sessions use GET /status.
      throw new ForbiddenException('Device authentication required');
    }

    // ten-ok: device SELF-lookup — id IS the HMAC-signed device principal (u.sub); the live row is the authoritative tenant source (stale-claim defense)
    const screen = await this.prisma.client.screen.findUnique({
      where: { id: u.sub },
      select: { id: true, tenantId: true, screenGroupId: true, status: true },
    });

    // Unpaired, revoked, or unknown screen → nothing to show. Empty
    // (not an error) so the player keeps polling cleanly once paired.
    if (!screen || !screen.tenantId || screen.status === 'REVOKED') {
      return { tenantId: null, tenantStatus: 'INACTIVE', tenantPlaylistId: null, active: [] };
    }

    const tenantId = screen.tenantId;
    const now = new Date();

    // 2026-08-16 (efficiency audit) — these two reads are independent once
    // tenantId is known, and this endpoint runs every ~10s on EVERY device,
    // uncached by design (it is the emergency HTTP backstop). Sequential,
    // they serialized two ~212ms round trips; parallel they cost one. The
    // tenant read also used to pull the FULL 49-column row — including
    // cleverAccessToken — per poll, to use exactly two fields. Select only
    // those two: less wire, and an OAuth token has no business riding a
    // device-poll buffer every ten seconds.
    const [rows, tenant] = await Promise.all([
      this.visibleDeviceMessages(
        { tenantId, screenId: screen.id, groupId: screen.screenGroupId },
        now,
      ),
      this.prisma.client.tenant.findUnique({
        where: { id: tenantId },
        select: { emergencyStatus: true, emergencyPlaylistId: true },
      }),
    ]);

    return {
      tenantId,
      tenantStatus: tenant?.emergencyStatus || 'INACTIVE',
      tenantPlaylistId: tenant?.emergencyPlaylistId || null,
      active: rows.map(r => this.toEmergencyMessageView(r)),
    };
  }

  /**
   * The active EmergencyMessage rows ONE screen may see (2026-10-22).
   *
   * Scopes this exact device is a member of: its own tenant — INCLUDING a
   * copy fanned out to that tenant by a send aimed at an ANCESTOR (a
   * district broadcast is every school's broadcast) — its group, and
   * itself. `deviceMessagesWhere` matches tenant-scoped rows by the row's
   * `tenantId` (that is what "fanned out to me" means); the row's `scopeId`
   * is then checked against the screen's ancestor chain so a copy is shown
   * only when the send was aimed at this tenant or above it. The chain is
   * read only when such a copy is present, and memoised for 30 s, so the
   * idle poll costs exactly what it did before. See `message-visibility.ts`.
   *
   * A row that fails the check is dropped and logged: no writer produces
   * one today, so its presence would be a bug worth seeing.
   */
  private async visibleDeviceMessages(scope: DeviceMessageScope, now: Date): Promise<any[]> {
    const rows: any[] = await this.prisma.client.emergencyMessage.findMany({
      where: deviceMessagesWhere(scope, now),
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    const needsChain = rows.some((r) => r.scopeType === 'tenant' && r.scopeId !== scope.tenantId);
    const ancestors: ReadonlySet<string> = needsChain
      ? await ancestorTenantIdsCached(this.prisma.client.tenant as any, scope.tenantId)
      : new Set<string>();
    const visible: any[] = [];
    for (const r of rows) {
      if (isMessageVisibleToTenant(r, scope.tenantId, ancestors)) {
        visible.push(r);
      } else {
        console.warn(
          `[Emergency] message ${r.id} is stored under tenant ${scope.tenantId} but scoped to ` +
            `tenant ${r.scopeId}, which is not that tenant or an ancestor — withheld from screen ${scope.screenId}`,
        );
      }
    }
    return visible;
  }
}
