import { Controller, Get, Post, Put, Delete, Body, Param, Query, UseGuards, UseFilters, Request, HttpException, HttpStatus, Logger, Optional } from '@nestjs/common';
import { isScreenOnline } from '../telemetry/online-grace';
import { PrismaService } from '../prisma/prisma.service';
import { MediaPublicationService, type RuleTarget } from '../schedules/media-publication.service';
import type { PlaybackGateWarning } from '../schedules/playback-gate.service';
import { recordPushDeployment } from '../screens/deployment-record';
import { RedisService } from '../realtime/redis.service';
import { WebsocketSignerService } from '../security/websocket-signer.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RbacGuard } from '../auth/rbac.guard';
import { RequireRoles } from '../auth/roles.decorator';
import { AppRole } from '@cms/database';
import { ZodValidationPipe } from '../security/zod-validation.pipe';
import { PlaylistDistributionService } from './playlist-distribution.service';
// CC-2 go-dark fallback (P0-1 fix, launch-sprint Day 1) — deleting a playlist
// hard-deletes its schedules, which previously BYPASSED the fallback that
// protects screens from going dark. Shared helper with schedules.controller.
import { reactivateFallbackIfDark } from '../schedules/go-dark-fallback';
import { previewPlaylistRemoval, type PlaylistRemovalPreview } from '../schedules/removal-preview';
import { isOnByDate, liveFrom } from '../schedules/schedule-window-overlap';
import { isLockTimeout, lockScheduleTargetKeys, scheduleTargetLockKeys } from '../schedules/schedule-displacement';
import { planScreenRuleChange, type RuleRow, type ScreenRuleAction } from '../schedules/playlist-screen-rules';
import { evaluateScheduleEligibility } from '../common/schedule-eligibility';
// INJ-003 — the live-bound content gate (an Editor may not rewrite content
// that is already on a screen). Shared with templates.controller.
import {
  actorNeedsApprovalToEditLiveContent,
  findLivePlaylistBinding,
  requiresApprovalException,
  auditBlockedLiveEdit,
  lockPlaylists,
} from '../submissions/live-content-gate';
import {
  PlaylistCreateSchema, type PlaylistCreateInput,
  PlaylistUpdateSchema, type PlaylistUpdateInput,
  PlaylistReorderItemsSchema, type PlaylistReorderItemsInput,
  PlaylistSetActiveSchema, type PlaylistSetActiveInput,
  PlaylistSetSyncSchema, type PlaylistSetSyncInput,
} from '@cms/api-types';
import { playlistEmergencyUse, type EmergencyUseDb } from '../emergency/emergency-content-use';
import {
  InUseDeleteConflict,
  InUseDeleteConflictFilter,
  InUseDeleteUnconfirmed,
  countOf,
  isInUseDeleteConfirmed,
} from '../common/in-use-delete';
import { PLAYLIST_ITEM_TEMPLATE_SELECT } from './playlist-template-select';
import { unapprovedDrafts } from '../submissions/submission-bundle';

@Controller('api/v1/playlists')
@UseGuards(JwtAuthGuard, RbacGuard)
export class PlaylistsController {
  private readonly auditLogger = new Logger('PlaylistsController');

  constructor(
    private readonly prisma: PrismaService,
    private readonly redisService: RedisService,
    private readonly signer: WebsocketSignerService,
    private readonly distribution: PlaylistDistributionService,
    /**
     * THE INVARIANT (2026-09-26): every path that makes a Schedule row active
     * goes through MediaPublicationService.prepare first. The Play-everywhere
     * and per-screen doors below used to switch rules straight on, which is
     * how a paused 1080p screen was handed the 4K original again.
     */
    @Optional() private readonly mediaPublication?: MediaPublicationService,
  ) {}

  /**
   * Hold the given parked rules that need a screen-sized playback copy: the
   * sweep activates them when the copy lands (rule 16). Claim-guarded, so a
   * rule that a concurrent door already moved is left alone. Returns the ids
   * held; the caller activates the rest with `pendingMedia: false` in its
   * predicate, which excludes exactly these.
   */
  private async holdRulesNeedingPlaybackCopy(
    tx: any,
    tenantId: string,
    playlistId: string,
    parked: RuleTarget[],
    waiting: Set<string>,
  ): Promise<string[]> {
    const held = parked.map((r) => r.id).filter((id) => waiting.has(id));
    if (held.length) {
      await tx.schedule.updateMany({
        where: { id: { in: held }, tenantId, playlistId, isActive: false, pendingMedia: false },
        data: { pendingMedia: true, pendingMediaError: null },
      });
    }
    return held;
  }

  /**
   * NOTHING UNAPPROVED GOES ON A SCREEN THROUGH "PLAY" (2026-12-26). An Editor's
   * draft is a switched-off rule like any other, so Play woke it, with files
   * nobody had looked at. Of the parked rules, the ones this door may switch
   * on; `drafts` are left exactly as they are. Asked inside the transaction.
   */
  private async approvedOnly(tx: any, tenantId: string, parked: RuleTarget[]) {
    const drafts = new Set(await unapprovedDrafts(tx, tenantId, parked.map((r) => r.id)));
    return { wake: parked.filter((r) => !drafts.has(r.id)), drafts: parked.map((r) => r.id).filter((id) => drafts.has(id)) };
  }

  /**
   * ONE DOOR AT A TIME PER SCREEN (2026-12-26). Play, Stop, the per-screen
   * switch and the delete read rules and then wrote, without the lock that
   * publishing and approving take. Two deletes at the same moment each saw the
   * other's rule still on, both skipped the recovery, and the screen was dark.
   *
   * Takes `lockScheduleTargets` for every target these playlists have a rule
   * on (plus `extra`), all locations in one statement. The caller reads
   * its rules AFTER this and decides on that read. A rule that appeared on a
   * target not locked here means somebody published in between: busy, try again.
   */
  private async lockRuleTargets(
    tx: any,
    playlists: Array<{ id: string; tenantId: string }>,
    extra: Array<{ tenantId: string; screenId: string | null; screenGroupId: string | null }> = [],
  ): Promise<void> {
    if (typeof tx?.$executeRawUnsafe !== 'function') return; // a unit-test fake has nothing to lock
    // FOUR ROUND TRIPS, however many locations (a delete with 50 copies took
    // about 200): one read for all playlists, one for the members of their
    // groups, one lock statement in the order every door uses, one read again.
    const tenantIds = [...new Set([...playlists, ...extra].map((p) => p.tenantId))];
    const read = async (): Promise<Array<{ screenId: string | null; screenGroupId: string | null }>> => [
      ...extra,
      ...(playlists.length
        ? await tx.schedule.findMany({
            where: { tenantId: { in: tenantIds }, playlistId: { in: playlists.map((p) => p.id) } },
            select: { screenId: true, screenGroupId: true },
          })
        : []),
    ];
    const first = await read();
    const groupIds = [...new Set(first.map((r) => r.screenGroupId).filter((g): g is string => !!g))];
    const members: Array<{ id: string }> = groupIds.length
      ? await tx.screen.findMany({ where: { tenantId: { in: tenantIds }, screenGroupId: { in: groupIds } }, select: { id: true } })
      : [];
    await lockScheduleTargetKeys(tx, scheduleTargetLockKeys(first, members.map((m) => m.id)), 5_000);
    const locked = new Set(scheduleTargetLockKeys(first));
    if (scheduleTargetLockKeys(await read()).some((k) => !locked.has(k))) throw this.targetBusy();
  }

  private targetBusy() {
    return new HttpException(
      { code: 'SCHEDULE_TARGET_BUSY', message: 'Another change to these screens is being saved. Try again in a moment.' },
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }

  /** A lock that was not free in time reads like the other doors' refusal. */
  private orBusy = (e: unknown): never => {
    throw isLockTimeout(e) ? this.targetBusy() : e;
  };

  /**
   * Of the rules read (and asked about a playback copy) before the lock, the
   * ones that are still parked behind it, on the same target. A rule another door moved since is
   * left to that door; one that appeared since was not asked about its copy.
   */
  private async stillParked(tx: any, tenantId: string, playlistId: string, parked: RuleTarget[]): Promise<RuleTarget[]> {
    if (!parked.length) return parked;
    const now: RuleTarget[] = await tx.schedule.findMany({
      where: { id: { in: parked.map((r) => r.id) }, tenantId, playlistId, isActive: false, pendingMedia: false },
      select: { id: true, screenId: true, screenGroupId: true },
    });
    // Still on the target its copy was asked for: a rule moved to another
    // screen since was prepared for the wrong one and is left alone.
    const target = (r: RuleTarget) => `${r.id}:${r.screenId ?? ''}:${r.screenGroupId ?? ''}`;
    const same = new Set(now.map(target));
    return parked.filter((r) => same.has(target(r)));
  }

  /**
   * Rules switched on again begin now: the newest decision goes first on a
   * screen. A date still ahead stays, and so does a rule that is over. Held
   * rules get theirs when their copy lands (`pendingMedia` leaves them out).
   */
  private async beginNow(tx: any, tenantId: string, playlistId: string, switchedOn: RuleTarget[]) {
    if (!switchedOn.length) return;
    const now = new Date();
    await tx.schedule.updateMany({
      where: {
        id: { in: switchedOn.map((r) => r.id) }, tenantId, playlistId, pendingMedia: false,
        startTime: { lt: now }, OR: [{ endTime: null }, { endTime: { gte: now } }],
      },
      data: { startTime: now },
    });
  }

  private async notifySync(tenantId: string) {
    try {
      const message = this.signer.signMessage('SYNC', { source: 'playlist_update' });
      await this.redisService.publish(`tenant:${tenantId}`, message);
    } catch (e) {
      // 2026-08-30 (reliability W1-10 / audit P0-7) — this catch used to be
      // EMPTY: a publish failure after a successful assignment meant the
      // dashboard said "sent" while no screen was told, with zero trace.
      // Delivery still converges via manifest polling (≤60 s), so we don't
      // fail the request — but the miss is now logged with enough context
      // to correlate a "publish didn't land" report to the exact moment.
      this.auditLogger.warn(
        `SYNC publish failed for tenant=${tenantId} — screens converge via manifest polling: ${(e as Error)?.message ?? e}`,
      );
    }
  }

  /**
   * Forensic trail for playlist mutations (2026-08-03).
   *
   * Only `remove()` wrote an AuditLog row — every OTHER mutating endpoint
   * (create, rename, the replace-all items write, the schedules on/off
   * toggle, publish-to-fleet) left nothing behind. So "who changed what is
   * on that screen" was unanswerable for the write that literally decides
   * it: `PUT /playlists/:id/items` swaps every asset a playlist plays, and
   * it is CONTRIBUTOR-reachable.
   *
   * Same row shape as `TemplatesController.audit` and the existing
   * PLAYLIST_DELETED row: tenantId + userId + action + targetType/targetId
   * + JSON details. AuditLog carries DB-level immutability triggers, so
   * this goes through the normal Prisma create path — never a raw UPDATE.
   *
   * Best-effort by design (cheap, and a DB hiccup must never fail an
   * operator's save), but NOT silent — a failure logs at warn so a broken
   * audit path is visible instead of masquerading as covered. The
   * delete/toggle paths that MUST be atomic keep their in-transaction
   * writes; this helper is for the create/update paths only.
   */
  private async audit(
    req: any,
    action:
      | 'PLAYLIST_CREATED'
      | 'PLAYLIST_UPDATED'
      | 'PLAYLIST_ITEMS_REPLACED'
      | 'PLAYLIST_SCHEDULES_TOGGLED'
      // 2026-09-16 — "keep screens in sync". Behaviour-changing for every
      // screen this playlist reaches (it takes over content advancement), so
      // it gets a trail exactly like the group toggle it replaces did
      // (SCREEN_GROUP_SYNC_MODE_CHANGED).
      | 'PLAYLIST_SYNC_PLAYBACK_CHANGED'
      | 'PLAYLIST_PUBLISHED_TO_FLEET',
    playlistId: string | null,
    details: Record<string, unknown> = {},
  ): Promise<void> {
    const tenantId = req?.user?.tenantId;
    if (!tenantId) return; // defensive — JwtAuthGuard guarantees this
    try {
      await this.prisma.client.auditLog.create({
        data: {
          tenantId,
          userId: req?.user?.id ?? null,
          action,
          targetType: 'Playlist',
          targetId: playlistId,
          details: JSON.stringify(details),
        },
      });
    } catch (e: any) {
      this.auditLogger.warn(`audit(${action}, ${playlistId}) failed: ${e?.message ?? e}`);
    }
  }

  /**
   * INJ-003 (2026-08-02) — the CONTRIBUTOR (Editor) publish gate, extended
   * from "new schedules" to "edits of already-live content".
   *
   * `schedules.controller.create()` stages every CONTRIBUTOR-created
   * schedule as a draft: *"they cannot push content live directly."* But
   * that only covered creating a NEW schedule. `PUT /playlists/:id/items`
   * allows CONTRIBUTOR and checked only tenant ownership — so an Editor
   * could swap the items of a playlist that was ALREADY live and the new
   * content shipped to every screen at the next manifest poll, un-reviewed.
   * Same "push content live directly", just through the back door.
   *
   * The live-bound definition, the fail-closed role test, the full
   * why-not-the-submission-queue analysis and the accepted residual risk all
   * live in ONE place — `submissions/live-content-gate.ts` — shared with the
   * identical gate on the template write paths. Read that file before
   * changing anything here.
   */
  private async assertContributorMayEditLivePlaylist(
    req: any,
    playlistId: string,
    isProtected: boolean,
  ): Promise<void> {
    if (!actorNeedsApprovalToEditLiveContent(req?.user)) return;
    const binding = await findLivePlaylistBinding(this.prisma, req.user.tenantId, playlistId, { isProtected });
    if (!binding) return;
    await auditBlockedLiveEdit(this.prisma, req, 'playlist', playlistId, binding);
    throw requiresApprovalException('playlist', binding);
  }

  // ─── Phase 2c — publish (distribute) this playlist to screens across child
  //     locations. Copies the playlist + its assets down into each child and
  //     schedules it live there (idempotent re-publish via sourcePlaylistId).
  //     Parent/corporate admins only; targets must be the caller's tenant or
  //     its direct children (enforced in the service).
  @Post(':id/publish-to-fleet')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN)
  async publishToFleet(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: { screenIds?: string[] },
  ) {
    const result = await this.distribution.publishToFleet({
      parentTenantId: req.user.tenantId,
      actorUserId: req.user.id,
      sourcePlaylistId: id,
      screenIds: Array.isArray(body?.screenIds) ? body.screenIds : [],
    });
    await this.audit(req, 'PLAYLIST_PUBLISHED_TO_FLEET', id, {
      requestedScreenIds: Array.isArray(body?.screenIds) ? body.screenIds.length : 0,
      locations: result.perLocation.map((l: any) => l.tenantId),
      // Screens whose rule waits for a 1080p copy (2026-09-26); the sweep
      // publishes them, and each location's own audit row names them.
      screensPending: result.screensPending ?? 0,
    });
    // A content publish IS a push (2026-08-31): mint the same tracked
    // Deployment the refresh endpoints mint, labeled with the playlist, so
    // the dashboard's Live-deployment card follows THIS — the thing the
    // operator actually shipped — and the durable pendingRefreshAt ride
    // reaches even push-dead screens. Best-effort by construction.
    try {
      const source = await this.prisma.client.playlist.findFirst({
        where: { id, tenantId: req.user.tenantId },
        select: { name: true },
      });
      const targetTenantIds = result.perLocation.map((l: any) => l.tenantId as string);
      if (targetTenantIds.length > 0) {
        await recordPushDeployment(this.prisma, {
          tenantId: req.user.tenantId,
          targetTenantIds,
          createdById: req.user.id ?? null,
          value: new Date(),
          corrId: `pub-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
          scope: 'tenant',
          playlistId: id,
          ...(Array.isArray(body?.screenIds) && body.screenIds.length > 0
            ? { screenIds: body.screenIds }
            : {}),
          label: `Publish · ${source?.name ?? 'playlist'}`,
        });
      }
    } catch { /* record is bookkeeping — the publish already succeeded */ }
    // Nudge each affected location's players to re-sync now (they'd otherwise
    // pick it up on the next 5-10s manifest poll).
    for (const loc of result.perLocation) this.notifySync(loc.tenantId);
    return result;
  }

  /**
   * Library summaries (Playlists Operations v1, 2026-08-31) — the list
   * surface rides THIS, not the full item graphs (the bare list ships every
   * item + asset row; at hundreds of playlists that's megabytes per nav).
   *
   * scheduleState is CALENDAR-honest, same convention as the assets/
   * templates usage builders: ACTIVE means "an enabled schedule's date
   * range covers now, its day list (when set) includes today in UTC, and
   * its time window (when set) contains the current UTC clock" — a
   * scheduling-intent claim, never a proof a player painted it. Declared
   * ABOVE @Get(':id') — a literal path after a param route is swallowed
   * as an id (controller-prefix/fleet-pulse lesson family).
   */
  @Get('summary')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN, AppRole.CONTRIBUTOR)
  async summary(@Request() req: any) {
    const tenantId = req.user.tenantId;
    const playlists = await this.prisma.client.playlist.findMany({
      where: { tenantId, isProtected: false },
      select: {
        id: true, name: true, templateId: true, sourcePlaylistId: true, updatedAt: true,
        // 2026-09-16 — "keep screens in sync" lives here now, and the library
        // row model carries it. Same bug class the group-list `select` has
        // been bitten by twice: omit it and the toggle reads undefined for
        // every row while Postgres holds the answer.
        syncPlayback: true,
        template: { select: { name: true, screenWidth: true, screenHeight: true } },
        createdBy: { select: { email: true } },
        _count: { select: { items: true, schedules: true } },
        // First few items only — enough to find a thumbnail, never the graph.
        // posterUrl (2026-09-24): a video's still frame. Without it the
        // library tile for a video playlist is a blank mat on every touch
        // device (a <video preload="none"> paints nothing, and there is no
        // hover to trigger its load).
        items: {
          orderBy: { sequenceOrder: 'asc' },
          take: 4,
          select: {
            asset: { select: { fileUrl: true, mimeType: true, posterUrl: true } },
          },
        },
      },
      orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
    });
    const ids = playlists.map((p) => p.id);

    // Total duration per playlist in ONE grouped query.
    const durations = ids.length
      ? await this.prisma.client.playlistItem.groupBy({
          by: ['playlistId'],
          where: { playlistId: { in: ids } },
          _sum: { durationMs: true },
        })
      : [];
    const durationBy = new Map((durations as any[]).map((d) => [d.playlistId, d._sum?.durationMs ?? 0]));

    const now = new Date();
    const schedules = ids.length
      ? await this.prisma.client.schedule.findMany({
          where: { playlistId: { in: ids } },
          select: {
            playlistId: true, isActive: true, screenId: true, screenGroupId: true,
            startTime: true, endTime: true, daysOfWeek: true, timeStart: true, timeEnd: true,
          },
        })
      : [];
    const groupIds = [...new Set(schedules.map((s) => s.screenGroupId).filter(Boolean))] as string[];
    const groupScreens = groupIds.length
      ? await this.prisma.client.screen.findMany({
          where: { screenGroupId: { in: groupIds } },
          select: { id: true, tenantId: true, screenGroupId: true },
        })
      : [];
    const screensByGroup = new Map<string, Array<{ id: string; tenantId: string | null }>>();
    for (const s of groupScreens) {
      const list = screensByGroup.get(s.screenGroupId as string) ?? [];
      list.push({ id: s.id, tenantId: s.tenantId });
      screensByGroup.set(s.screenGroupId as string, list);
    }
    const pinnedIds = [...new Set(schedules.map((s) => s.screenId).filter(Boolean))] as string[];
    const pinned = pinnedIds.length
      ? await this.prisma.client.screen.findMany({
          where: { id: { in: pinnedIds } },
          select: { id: true, tenantId: true },
        })
      : [];
    const pinnedById = new Map(pinned.map((s) => [s.id, s]));

    const dayLabel = (days: string | null) => {
      const d = (days ?? '').toLowerCase();
      if (!d) return 'Every day';
      if (d.includes('mon') && d.includes('fri') && !d.includes('sat') && !d.includes('sun')) return 'Weekdays';
      return d.split(',').map((x) => x.trim().slice(0, 3)).filter(Boolean)
        .map((x) => x.charAt(0).toUpperCase() + x.slice(1)).join(' · ');
    };

    const bySummary = new Map<string, {
      screens: Set<string>; tenants: Set<string>; groups: Set<string>;
      hasTargets: boolean; anyEnabled: boolean; eligibleNow: boolean; futureOnly: boolean;
      firstLine: string | null;
    }>();
    for (const sc of schedules) {
      const slot = bySummary.get(sc.playlistId) ?? {
        screens: new Set(), tenants: new Set(), groups: new Set(),
        hasTargets: false, anyEnabled: false, eligibleNow: false, futureOnly: false,
        firstLine: null,
      };
      const reached: Array<{ id: string; tenantId: string | null }> = [];
      if (sc.screenId && pinnedById.has(sc.screenId)) reached.push(pinnedById.get(sc.screenId)!);
      if (sc.screenGroupId) {
        slot.groups.add(sc.screenGroupId);
        reached.push(...(screensByGroup.get(sc.screenGroupId) ?? []));
      }
      if (sc.screenId || sc.screenGroupId) slot.hasTargets = true;
      for (const r of reached) {
        slot.screens.add(r.id);
        if (r.tenantId) slot.tenants.add(r.tenantId);
      }
      if (sc.isActive) {
        slot.anyEnabled = true;
        // 2026-09-01 (Codex truth audit) — this used to compare an hour-
        // level timeStart/timeEnd window against the SERVER's UTC clock,
        // which is wrong by construction (those strings are the SCREEN's
        // local wall-clock window; the server has no tenant/screen
        // timezone to reproduce that — see schedule-eligibility.ts). Fails
        // CLOSED now: a time-windowed schedule reads SCHEDULED, never a
        // guessed ACTIVE/not-ACTIVE.
        const elig = evaluateScheduleEligibility(sc, now);
        const started = elig !== 'future';
        const days = (sc.daysOfWeek ?? '').toLowerCase();
        if (elig === 'active') slot.eligibleNow = true;
        else if (elig !== 'expired') slot.futureOnly = true;
        if (!slot.firstLine) {
          if (!started) {
            slot.firstLine = `Starts ${sc.startTime.toISOString().slice(0, 10)}`;
          } else if (!sc.timeStart && !sc.timeEnd && !days) {
            slot.firstLine = 'Always';
          } else {
            const win = sc.timeStart && sc.timeEnd ? ` · ${sc.timeStart}–${sc.timeEnd}` : '';
            slot.firstLine = `${dayLabel(sc.daysOfWeek)}${win}`;
          }
        }
      }
      bySummary.set(sc.playlistId, slot);
    }

    return {
      playlists: playlists.map((p) => {
        const slot = bySummary.get(p.id);
        const thumb = p.items.find((it) => it.asset?.mimeType?.startsWith('image/'))?.asset?.fileUrl ?? null;
        const scheduleState = !slot || !slot.hasTargets
          ? 'UNASSIGNED'
          : !slot.anyEnabled
            ? 'PAUSED'
            : slot.eligibleNow
              ? 'ACTIVE'
              : 'SCHEDULED';
        return {
          id: p.id,
          name: p.name,
          kind: p.templateId ? 'template' : 'media',
          itemCount: p._count.items,
          durationMs: durationBy.get(p.id) ?? 0,
          thumbnailUrl: thumb,
          templateSummary: p.template
            ? `${p.template.name} · ${p.template.screenWidth}×${p.template.screenHeight}`
            : null,
          creatorSummary: p.createdBy?.email ?? null,
          scheduleState,
          // No persisted review state exists on the Playlist model today —
          // null is honest, never a guessed value.
          reviewState: null,
          reach: {
            screens: slot?.screens.size ?? 0,
            groups: slot?.groups.size ?? 0,
            locations: slot?.tenants.size ?? 0,
          },
          scheduleSummary: slot?.firstLine ?? (slot?.hasTargets ? 'Not scheduled' : 'No screens'),
          updatedAt: p.updatedAt,
          sourceOwnership: p.sourcePlaylistId ? 'hq' : 'own',
        };
      }),
      total: playlists.length,
    };
  }

  /**
   * One playlist's push history + live per-target acknowledgement
   * (Playlists Operations v1). Truth ceiling per the design correction:
   * acknowledged = the screen's refreshAckMs echoes THIS deployment's exact
   * value (VALUE identity, apps/web/src/app/player/CLAUDE.md player rule 6) — never "confirmed":
   * no expected-content-signature comparison exists yet, and this endpoint
   * refuses to imply one.
   */
  @Get(':id/delivery')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN, AppRole.CONTRIBUTOR)
  async delivery(@Request() req: any, @Param('id') id: string) {
    const tenantId = req.user.tenantId;
    const playlist = await this.prisma.client.playlist.findFirst({
      where: { id, tenantId },
      select: { id: true },
    });
    if (!playlist) throw new HttpException({ code: 'PLAYLIST_NOT_FOUND', message: 'Not found' }, HttpStatus.NOT_FOUND);

    const rows = await this.prisma.client.deployment.findMany({
      where: { tenantId, playlistId: id },
      orderBy: { createdAt: 'desc' },
      take: 10,
    });
    if (rows.length === 0) return { latest: null, history: [] };

    // Whose screens may be named here: the person's own location and, for an
    // organisation, its live locations (the set GET /screens/deployments reads).
    // `targetIds` is what the publish went to THEN; a screen keeps its id when
    // it is paired somewhere else, so every read below asks who has it NOW. One
    // that is no longer theirs is left out like a deleted one, and `targetCount`
    // still says how many the publish went to.
    const locations = await this.prisma.client.tenant.findMany({
      where: { OR: [{ id: tenantId }, { parentId: tenantId, archivedAt: null }] },
      select: { id: true, name: true },
    });
    const tenantNames = new Map(locations.map((t) => [t.id, t.name]));
    const readable = locations.map((t) => t.id);

    // THE ack truth is the durable 'refresh-acked' ScreenEvent written on
    // the value-match clear ("the clear IS the ack" — there is no persisted
    // ack column on Screen; render-proof nulls pendingRefreshAt and records
    // the event with the exact echoed value). One event fetch covers every
    // history row.
    const allTargetIds = [
      ...new Set(rows.flatMap((r) => (Array.isArray(r.targetIds) ? (r.targetIds as string[]) : []))),
    ];
    const ackEvents = allTargetIds.length
      ? await this.prisma.client.screenEvent.findMany({
          where: { kind: 'refresh-acked', screenId: { in: allTargetIds }, tenantId: { in: readable } },
          select: { screenId: true, detail: true, createdAt: true },
        })
      : [];
    const ackKey = (screenId: string, valueMs: number) => `${screenId}:${valueMs}`;
    const ackAtByKey = new Map<string, Date>();
    for (const ev of ackEvents) {
      const v = (ev.detail as any)?.valueMs;
      if (typeof v === 'number') {
        const k = ackKey(ev.screenId, v);
        // Keep the earliest ack — the moment the update actually landed.
        if (!ackAtByKey.has(k) || ackAtByKey.get(k)! > ev.createdAt) ackAtByKey.set(k, ev.createdAt);
      }
    }
    const ackCountFor = (row: (typeof rows)[number]) => {
      const idsFor = (Array.isArray(row.targetIds) ? row.targetIds : []) as string[];
      const v = row.value.getTime();
      return idsFor.filter((sid) => ackAtByKey.has(ackKey(sid, v))).length;
    };

    const latestRow = rows[0];
    const targetIds = (Array.isArray(latestRow.targetIds) ? latestRow.targetIds : []) as string[];
    const screens = targetIds.length
      ? await this.prisma.client.screen.findMany({
          where: { id: { in: targetIds }, tenantId: { in: readable } },
          select: {
            id: true, name: true, tenantId: true, lastPingAt: true,
            lastRenderedAt: true, lastPushConnectedAt: true, pendingRefreshAt: true,
          } as any,
        })
      : [];

    const nowMs = Date.now();
    const valueMs = latestRow.value.getTime();

    const targets = screens.map((s: any) => {
      // DEV-007: the shared online rule (telemetry/online-grace.ts).
      const online = isScreenOnline(s, nowMs);
      const ackedAt = ackAtByKey.get(ackKey(s.id, valueMs)) ?? null;
      const state = ackedAt
        ? 'acknowledged'
        : !online
          ? 'offline'
          : s.lastRenderedAt == null
            ? 'unknown'
            : 'not-updated';
      return {
        screenId: s.id,
        name: s.name,
        locationName: tenantNames.get(s.tenantId) ?? '',
        online,
        ackAt: ackedAt ? ackedAt.getTime() : null,
        lastProofAt: s.lastRenderedAt ? new Date(s.lastRenderedAt).toISOString() : null,
        pushChannel: s.lastPushConnectedAt
          ? (nowMs - new Date(s.lastPushConnectedAt).getTime() < 10 * 60_000 ? 'live' : 'stale')
          : 'unknown',
        state,
      };
    });

    return {
      latest: {
        id: latestRow.id,
        label: latestRow.label,
        createdAt: latestRow.createdAt,
        targetCount: latestRow.targetCount,
        acknowledged: targets.filter((t) => t.state === 'acknowledged').length,
        targets,
      },
      history: rows.map((row) => ({
        id: row.id,
        label: row.label,
        createdAt: row.createdAt,
        targetCount: row.targetCount,
        acknowledged: ackCountFor(row),
      })),
    };
  }

  @Get()
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN, AppRole.CONTRIBUTOR)
  async list(@Request() req: any) {
    await this.prisma.ensurePlaylistMetadataColumns();
    const tenantId = req.user.tenantId;
    const playlists = await this.prisma.client.playlist.findMany({
      // Hide protected (emergency) playlists from the regular /playlists
      // list so they can't be accidentally deleted. They surface only
      // through the panic-content settings card.
      where: { tenantId, isProtected: false },
      include: {
        items: {
          orderBy: { sequenceOrder: 'asc' },
          // posterUrl (2026-09-24): the editor's content rows and the Add
          // Media picker draw a video as its poster frame and only fetch
          // video bytes on hover. Same `select` bug class as the group list
          // (omit a column here and every row reads undefined while
          // Postgres holds the answer) — GET /playlists/:id includes the
          // whole asset row, so it needs nothing.
          include: {
            asset: {
              select: {
                id: true,
                fileUrl: true,
                mimeType: true,
                originalName: true,
                posterUrl: true,
                // processingMeta (2026-09-24): the ffprobe facts behind the
                // "may stutter on screens" warning in the editor rows.
                processingMeta: true,
              },
            },
            // A template slide (2026-12-11) — null for a file item.
            template: { select: PLAYLIST_ITEM_TEMPLATE_SELECT },
          },
        },
        // zones + bg travel with the template so the dashboard can PREVIEW a
        // template-backed playlist. Before this the Screens page could only show
        // a thumbnail when a playlist contained an image asset, so a playlist
        // that IS a board with no items rendered as a blank grey box (operator,
        // 2026-09-01: "only images preview and not templates ... everything
        // should preview"). A board is a single EXTERNAL_HTML zone whose config
        // holds the html path, which resolves to its pre-rendered poster PNG.
        // Measured cost on the fleet's busiest tenant: 16 playlists -> 2 KB.
        template: {
          select: {
            id: true, name: true, screenWidth: true, screenHeight: true, category: true,
            bgColor: true, bgGradient: true, bgImage: true,
            zones: { select: { id: true, widgetType: true, defaultConfig: true, x: true, y: true, width: true, height: true, zIndex: true, sceneId: true }, orderBy: { sortOrder: 'asc' } },
            // Every page's id, start flag and order (a few bytes each): the
            // thumbnail draws the START page — the one marked default, not
            // merely the first by order (2026-12-11).
            scenes: { select: { id: true, isDefault: true, sortOrder: true }, orderBy: { sortOrder: 'asc' } },
          },
        },
        createdBy: { select: { id: true, email: true } },
        _count: { select: { schedules: true } },
      },
      orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
    });

    // Phase 2c — fleet-publish decoration. For each playlist that was published
    // to locations, how many child locations got a copy + how many of those
    // copies' schedules are active. Lets the card show "published to N
    // locations" and keep its on/off toggle working even when the SOURCE has
    // zero own schedules (the copies hold them). Best-effort; never blocks list.
    try {
      const ids = playlists.map((p) => p.id);
      const copies = ids.length
        ? await this.prisma.client.playlist.findMany({
            where: { sourcePlaylistId: { in: ids }, tenant: { parentId: tenantId } },
            select: { id: true, sourcePlaylistId: true, tenantId: true },
          })
        : [];
      if (copies.length) {
        const activeRows = await this.prisma.client.schedule.groupBy({
          by: ['playlistId'],
          where: { playlistId: { in: copies.map((c) => c.id) }, isActive: true },
          _count: { _all: true },
        });
        const activeByCopy = new Map<string, number>();
        for (const r of activeRows as any[]) activeByCopy.set(r.playlistId, r._count?._all ?? 0);
        const locsBySource = new Map<string, Set<string>>();
        const activeBySource = new Map<string, number>();
        for (const c of copies) {
          const src = c.sourcePlaylistId as string;
          (locsBySource.get(src) ?? locsBySource.set(src, new Set()).get(src)!).add(c.tenantId);
          activeBySource.set(src, (activeBySource.get(src) ?? 0) + (activeByCopy.get(c.id) ?? 0));
        }
        for (const p of playlists as any[]) {
          p.fleetLocations = locsBySource.get(p.id)?.size ?? 0;
          p.fleetActiveSchedules = activeBySource.get(p.id) ?? 0;
        }
      }
    } catch { /* fleet decoration is best-effort */ }

    return playlists;
  }

  @Get(':id')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN, AppRole.CONTRIBUTOR)
  async get(@Request() req: any, @Param('id') id: string) {
    await this.prisma.ensurePlaylistMetadataColumns();
    return this.prisma.client.playlist.findFirst({
      where: { id, tenantId: req.user.tenantId },
      include: {
        items: {
          orderBy: { sequenceOrder: 'asc' },
          include: { asset: true, template: { select: PLAYLIST_ITEM_TEMPLATE_SELECT } },
        },
        // zones + bg travel with the template so the dashboard can PREVIEW a
        // template-backed playlist. Before this the Screens page could only show
        // a thumbnail when a playlist contained an image asset, so a playlist
        // that IS a board with no items rendered as a blank grey box (operator,
        // 2026-09-01: "only images preview and not templates ... everything
        // should preview"). A board is a single EXTERNAL_HTML zone whose config
        // holds the html path, which resolves to its pre-rendered poster PNG.
        // Measured cost on the fleet's busiest tenant: 16 playlists -> 2 KB.
        template: {
          select: {
            id: true, name: true, screenWidth: true, screenHeight: true, category: true,
            bgColor: true, bgGradient: true, bgImage: true,
            zones: { select: { id: true, widgetType: true, defaultConfig: true, x: true, y: true, width: true, height: true, zIndex: true, sceneId: true }, orderBy: { sortOrder: 'asc' } },
            // Every page's id, start flag and order (a few bytes each): the
            // thumbnail draws the START page — the one marked default, not
            // merely the first by order (2026-12-11).
            scenes: { select: { id: true, isDefault: true, sortOrder: true }, orderBy: { sortOrder: 'asc' } },
          },
        },
        createdBy: { select: { id: true, email: true } },
      },
    });
  }

  @Post()
  // CONTRIBUTOR (the "Editor" tier) can CREATE a playlist to build content —
  // creating one does NOT publish it to any screen (publishing/scheduling is a
  // separate admin-only action the Editor reaches via Submit-for-Review).
  // Without this the editor role was half-crippled: it could edit existing
  // playlists but not start a new one. 2026-06-09 RBAC/reviewer rework.
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN, AppRole.CONTRIBUTOR)
  async create(@Request() req: any, @Body(new ZodValidationPipe(PlaylistCreateSchema)) body: PlaylistCreateInput) {
    await this.prisma.ensurePlaylistMetadataColumns();

    // auth-BUG-004: when the body provides a templateId, verify it's
    // either a system preset (isSystem: true, shared globally) or a
    // template belonging to the caller's tenant. Without this gate a
    // user could attach another tenant's custom template to their own
    // playlist and the player would render that tenant's layout.
    let templateUpdatedAt: Date | null = null;
    if (body.templateId) {
      // ten-ok: tenant scope IS applied — `OR: [{ tenantId: caller }, { isSystem: true }]`
      // below. This IS the auth-BUG-004 gate that stops a tenant-B template being
      // attached to a tenant-A playlist; the gate cannot read a nested OR arm.
      const templateOwned = await this.prisma.client.template.findFirst({
        where: {
          id: body.templateId,
          OR: [
            { tenantId: req.user.tenantId },
            { isSystem: true },
          ],
        },
        select: { id: true, updatedAt: true },
      });
      if (!templateOwned) {
        throw new HttpException({ code: 'PLAYLIST_TEMPLATE_NOT_FOUND', message: 'Template not found' }, HttpStatus.NOT_FOUND);
      }
      templateUpdatedAt = templateOwned.updatedAt ?? null;
      // Publishing names the revision that was reviewed ("Put on a screen"
      // sends the revision on the editor's canvas or in the gallery row). If
      // the template was saved since, the operator has not seen what would
      // play: create nothing and say which revision is current. Any value that
      // is not that exact instant — older, newer or not a date — is a change.
      // Omitted: today's behaviour, so an older bundle keeps working. (A save
      // landing after this read is after publishing: a template-backed
      // playlist follows its template from then on, by design.)
      const expected = body.expectedTemplateUpdatedAt;
      if (expected !== undefined && expected !== null) {
        const expectedMs = Date.parse(String(expected));
        if (!templateUpdatedAt || Number.isNaN(expectedMs) || expectedMs !== templateUpdatedAt.getTime()) {
          throw new HttpException({
            code: 'PLAYLIST_TEMPLATE_CHANGED',
            message: 'This design was changed after you opened it. Look at the current version before you publish it.',
            updatedAt: templateUpdatedAt ? templateUpdatedAt.toISOString() : null,
          }, HttpStatus.CONFLICT);
        }
      }
    }

    const res = await this.prisma.client.playlist.create({
      data: {
        tenantId: req.user.tenantId,
        name: body.name,
        createdByUserId: req.user.id,
        ...(body.templateId ? { templateId: body.templateId } : {}),
      },
      include: {
        template: { select: { id: true, name: true, screenWidth: true, screenHeight: true, category: true } },
        createdBy: { select: { id: true, email: true } },
        items: {
          orderBy: { sequenceOrder: 'asc' },
          // Same shape as GET /playlists — a freshly created row is cached
          // straight into the list the editor reads.
          include: {
            asset: {
              select: {
                id: true,
                fileUrl: true,
                mimeType: true,
                originalName: true,
                posterUrl: true,
                // processingMeta (2026-09-24): the ffprobe facts behind the
                // "may stutter on screens" warning in the editor rows.
                processingMeta: true,
              },
            },
            // A template slide (2026-12-11) — null for a file item.
            template: { select: PLAYLIST_ITEM_TEMPLATE_SELECT },
          },
        },
        _count: { select: { schedules: true } },
      },
    });
    await this.audit(req, 'PLAYLIST_CREATED', res.id, {
      name: res.name,
      templateId: body.templateId ?? null,
      // The template revision this playlist was published from.
      ...(templateUpdatedAt ? { templateUpdatedAt: templateUpdatedAt.toISOString() } : {}),
    });
    this.notifySync(req.user.tenantId);
    return res;
  }

  @Put(':id')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async update(@Request() req: any, @Param('id') id: string, @Body(new ZodValidationPipe(PlaylistUpdateSchema)) body: PlaylistUpdateInput) {
    await this.prisma.ensurePlaylistMetadataColumns();
    const playlist = await this.prisma.client.playlist.findFirst({
      where: { id, tenantId: req.user.tenantId },
    });
    if (!playlist) throw new HttpException({ code: 'PLAYLIST_NOT_FOUND', message: 'Not found' }, HttpStatus.NOT_FOUND);

    const res = await this.prisma.client.playlist.update({
      where: { id, tenantId: req.user.tenantId },
      data: { name: body.name },
    });
    await this.audit(req, 'PLAYLIST_UPDATED', id, {
      previousName: playlist.name,
      name: res.name,
    });
    this.notifySync(req.user.tenantId);
    return res;
  }

  /**
   * PUT /playlists/:id/sync — "keep screens in sync" (2026-09-16).
   *
   * This setting used to live on the screen GROUP. Operator: "if i have
   * different playlists assigned to screens in the same group it doesnt make
   * sense saying to keep them in sync...the feature works amazing so we just
   * need to move the setting into playlist and not screen groups".
   *
   * Its own door rather than a field on `PUT /playlists/:id`: that route
   * requires `name`, so a sync toggle would have had to resend the name, and
   * one door per action is the rule this surface already follows (`/active`).
   *
   * The write needs no cache plumbing — Playlist is a manifest-fed model, so
   * the Prisma `$use` hook busts every affected screen's cached manifest, the
   * sync block is inside the ETag-hashed payload, and `notifySync` nudges the
   * fleet to re-poll instead of waiting out the 5-10 s cadence.
   */
  @Put(':id/sync')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async setSyncPlayback(
    @Request() req: any,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(PlaylistSetSyncSchema)) body: PlaylistSetSyncInput,
  ) {
    await this.prisma.ensurePlaylistMetadataColumns();
    const playlist = await this.prisma.client.playlist.findFirst({
      where: { id, tenantId: req.user.tenantId },
    });
    if (!playlist) throw new HttpException({ code: 'PLAYLIST_NOT_FOUND', message: 'Not found' }, HttpStatus.NOT_FOUND);
    // Protected (emergency / panic) content is managed from Settings → Panic
    // Button Integrations, never from a generic operator endpoint — the same
    // guard `setActive` and `remove` carry. Frame-lock has no meaning for an
    // alert board anyway (the emergency manifest branch returns before the
    // sync block is ever built), so this refuses rather than quietly storing
    // a flag that would only confuse the next reader.
    if (playlist.isProtected) {
      throw new HttpException(
        {
          code: 'PLAYLIST_PROTECTED',
          message: `This playlist holds ${playlist.protectedKind || 'emergency'} content — synced playback can't be changed from here.`,
        },
        HttpStatus.FORBIDDEN,
      );
    }

    const next = !!body.sync;
    const previous = !!(playlist as any).syncPlayback;
    const updated = await this.prisma.client.playlist.update({
      where: { id, tenantId: req.user.tenantId },
      data: { syncPlayback: next } as any,
      select: { id: true, name: true, syncPlayback: true } as any,
    });
    await this.audit(req, 'PLAYLIST_SYNC_PLAYBACK_CHANGED', id, {
      name: playlist.name,
      from: previous,
      to: next,
    });
    this.notifySync(req.user.tenantId);
    return updated;
  }

  @Put(':id/items')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN, AppRole.CONTRIBUTOR)
  async reorderItems(
    @Request() req: any,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(PlaylistReorderItemsSchema)) body: PlaylistReorderItemsInput,
  ) {
    await this.prisma.ensurePlaylistMetadataColumns();
    const playlist = await this.prisma.client.playlist.findFirst({
      where: { id, tenantId: req.user.tenantId },
    });
    if (!playlist) throw new HttpException({ code: 'PLAYLIST_NOT_FOUND', message: 'Not found' }, HttpStatus.NOT_FOUND);

    // INJ-003 (2026-08-02) — an Editor may not rewrite the contents of a
    // playlist that is already live on screens, NOR of a protected
    // (emergency / panic) playlist. `update`, `setActive` and `remove`
    // already refuse protected playlists; this replace-all path — the one
    // that rewrites what a lockdown board actually SHOWS — did not, and it
    // is CONTRIBUTOR-reachable. See assertContributorMayEditLivePlaylist.
    await this.assertContributorMayEditLivePlaylist(req, id, !!(playlist as any).isProtected);

    // HIGH-1 audit fix: validate every assetId in the body actually
    // belongs to the caller's tenant. Without this, a user could insert
    // another tenant's assetId into their own playlist (existence-leak +
    // potential cross-tenant rendering). Single COUNT query is cheap.
    const assetIds = Array.from(new Set(body.items.map(i => i.assetId).filter((v): v is string => !!v)));
    if (assetIds.length > 0) {
      const ownedCount = await this.prisma.client.asset.count({
        where: { id: { in: assetIds }, tenantId: req.user.tenantId },
      });
      if (ownedCount !== assetIds.length) {
        throw new HttpException(
          { code: 'ASSET_TENANT_MISMATCH', message: 'One or more assets do not belong to this tenant.' },
          HttpStatus.FORBIDDEN,
        );
      }
    }

    // Templates mixed into playlists (2026-12-11). A template slide names a
    // template the caller may use: a system preset or one of the caller's
    // own tenant — the same auth-BUG-004 gate `create` applies to a
    // playlist-level template. Anything else is refused before any write, so
    // another tenant's layout can never be shown (or its existence probed)
    // through a slide.
    const templateIds = Array.from(new Set(body.items.map(i => i.templateId).filter((v): v is string => !!v)));
    if (templateIds.length > 0) {
      // A protected (emergency / panic) playlist is managed from the panic
      // settings and its boards are built from FILES only (emergency-boards.ts
      // reads item.asset). It never takes a template slide.
      if ((playlist as any).isProtected) {
        throw new HttpException(
          { code: 'PLAYLIST_TEMPLATE_ITEM_PROTECTED', message: 'Emergency content holds files only — a template cannot be added as a slide here.' },
          HttpStatus.BAD_REQUEST,
        );
      }
      // ten-ok: tenant scope IS applied — `OR: [{ tenantId: caller }, { isSystem: true }]`
      // below, the same gate as `create`; the checker cannot read a nested OR arm.
      const usableCount = await this.prisma.client.template.count({
        where: {
          id: { in: templateIds },
          OR: [{ tenantId: req.user.tenantId }, { isSystem: true }],
        },
      });
      if (usableCount !== templateIds.length) {
        throw new HttpException(
          { code: 'PLAYLIST_TEMPLATE_NOT_FOUND', message: 'One or more templates were not found.' },
          HttpStatus.NOT_FOUND,
        );
      }
    }

    // Replace all items in ONE transaction, behind the playlist's lock, and ask
    // the live-content question again there: an approval that committed since
    // the check above made this playlist live, and this save would land on the
    // wall unseen (2026-12-26). The approval takes the same lock.
    const blockedBy = await this.prisma.client.$transaction(async (tx) => {
      await lockPlaylists(tx, req.user.tenantId, [id]);
      if (actorNeedsApprovalToEditLiveContent(req?.user)) {
        const binding = await findLivePlaylistBinding({ client: tx }, req.user.tenantId, id, { isProtected: !!(playlist as any).isProtected });
        if (binding) return binding;
      }
      await tx.playlistItem.deleteMany({ where: { playlistId: id } });
      if (body.items.length) {
        await tx.playlistItem.createMany({
          data: body.items.map((item) => ({
            playlistId: id,
            // Exactly one of the two (PlaylistItemInputSchema refines it).
            assetId: item.assetId || null,
            templateId: item.templateId || null,
            durationMs: item.durationMs,
            sequenceOrder: item.sequenceOrder,
            daysOfWeek: item.daysOfWeek || null,
            timeStart: item.timeStart || null,
            timeEnd: item.timeEnd || null,
            transitionType: item.transitionType || 'FADE',
            // 2026-05-05 — default TRUE matches the previous always-
            // muted behavior. Operator flips per-item via the editor.
            muted: typeof item.muted === 'boolean' ? item.muted : true,
          })),
        });
      }
      await tx.playlist.update({
        where: { id, tenantId: req.user.tenantId },
        data: { updatedAt: new Date() },
      });
      return null;
    }, { timeout: 15_000, maxWait: 5_000 });
    if (blockedBy) {
      await auditBlockedLiveEdit(this.prisma, req, 'playlist', id, blockedBy);
      throw requiresApprovalException('playlist', blockedBy);
    }

    const updated = await this.prisma.client.playlist.findUnique({
      where: { id, tenantId: req.user.tenantId },
      include: {
        items: { orderBy: { sequenceOrder: 'asc' }, include: { asset: true, template: { select: PLAYLIST_ITEM_TEMPLATE_SELECT } } },
        template: { select: { id: true, name: true, screenWidth: true, screenHeight: true, category: true } },
        createdBy: { select: { id: true, email: true } },
        _count: { select: { schedules: true } },
      },
    });
    // THE write that decides what a screen actually plays — this replaces
    // every item in the playlist and is CONTRIBUTOR-reachable. Record the
    // asset set (ids only, ordered) so a later "who changed what is on that
    // screen" can be answered without a DB time machine.
    await this.audit(req, 'PLAYLIST_ITEMS_REPLACED', id, {
      name: playlist.name,
      isProtected: !!(playlist as any).isProtected,
      itemCount: body.items.length,
      assetIds: body.items
        .slice()
        .sort((a, b) => a.sequenceOrder - b.sequenceOrder)
        .map((i) => i.assetId ?? null),
      // Template slides (2026-12-11), in the same order; null for a file.
      templateIds: body.items
        .slice()
        .sort((a, b) => a.sequenceOrder - b.sequenceOrder)
        .map((i) => i.templateId ?? null),
    });
    this.notifySync(req.user.tenantId);
    return updated;
  }

  /**
   * Flip every schedule attached to this playlist on or off in one
   * call. Powers the on/off toggle on the playlist card so an
   * operator doesn't have to drill into the playlist, hit Schedule,
   * then Publish just to turn content on or off for the day. Returns
   * the updated count so the UI can surface "N schedules activated".
   *
   * `active: true` with zero existing schedules is a soft no-op — the
   * frontend is expected to send the user through the publish flow in
   * that case. We don't silently create a schedule here because we
   * can't guess the correct screen target or time window.
   */
  @Put(':id/active')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async setActive(
    @Request() req: any,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(PlaylistSetActiveSchema)) body: PlaylistSetActiveInput,
  ) {
    await this.prisma.ensurePlaylistMetadataColumns();
    const playlist = await this.prisma.client.playlist.findFirst({
      where: { id, tenantId: req.user.tenantId },
    });
    if (!playlist) throw new HttpException({ code: 'PLAYLIST_NOT_FOUND', message: 'Not found' }, HttpStatus.NOT_FOUND);
    // Protected (emergency / panic) playlists must not have their
    // schedules toggled from this generic operator endpoint — that
    // would silently disable a panic trigger. Same guard as `remove`
    // and `update`; managed from Settings → Panic Button Integrations.
    if (playlist.isProtected) {
      throw new HttpException(
        {
          code: 'PLAYLIST_PROTECTED',
          message: `This playlist holds ${playlist.protectedKind || 'emergency'} content — its schedules can't be toggled from here. Manage it from Settings → Emergency.`,
        },
        HttpStatus.FORBIDDEN,
      );
    }
    if (body.active) {
      const waiting = await this.prisma.client.schedule.findFirst({
        where: { playlistId: id, tenantId: req.user.tenantId, pendingMedia: true },
        select: { pendingMediaError: true },
      });
      if (waiting) {
        throw new HttpException({
          code: waiting.pendingMediaError ? 'PLAYBACK_COPY_FAILED' : 'PLAYBACK_COPY_PENDING',
          // The rule's own words name the files it failed on (2026-10-05,
          // MediaPublicationService.stampCopyFailure); older rules carry the
          // generic sentence, which reads fine here too.
          message: waiting.pendingMediaError
            ? waiting.pendingMediaError
            : 'A playback copy is still being prepared. This playlist will publish automatically when preparation finishes.',
        }, HttpStatus.CONFLICT);
      }
    }
    // The rules this call would switch ON, each asked whether its screens can
    // decode the playlist at native size. A rule whose target needs a 1080p
    // copy is HELD as pendingMedia and the sweep publishes it when the copy
    // lands — exactly what a fresh publish through POST /schedules does.
    // Answered before the write so a refused copy (503) changes nothing.
    const parked: RuleTarget[] = body.active
      ? await this.prisma.client.schedule.findMany({
          where: { playlistId: id, tenantId: req.user.tenantId, isActive: false, pendingMedia: false },
          select: { id: true, screenId: true, screenGroupId: true },
        })
      : [];
    // Drafts are asked for BEFORE any copy is prepared: a draft's file must
    // never queue a copy or refuse the Play of the other rules. Asked again in
    // the transaction, which decides.
    const mayStart = body.active ? (await this.approvedOnly(this.prisma.client, req.user.tenantId, parked)).wake : parked;
    // Video gate (2026-10-12): warnings for THIS location's screens ride the response.
    const playbackWarnings: PlaybackGateWarning[] = [];
    const waiting = body.active && this.mediaPublication && mayStart.length
      ? await this.mediaPublication.prepareRules(req.user.tenantId, id, mayStart, { warnings: playbackWarnings })
      : new Set<string>();
    const { result, held, waitingForReview, started } = await this.prisma.client.$transaction(async (tx) => {
      await this.lockRuleTargets(tx, [{ id, tenantId: req.user.tenantId }]);
      const behindLock = body.active
        ? await this.approvedOnly(tx, req.user.tenantId, await this.stillParked(tx, req.user.tenantId, id, parked))
        : { wake: parked, drafts: [] as string[] };
      const drafts = behindLock.drafts;
      // Only what was asked about its copy above is switched on.
      const wake = behindLock.wake.filter((r) => mayStart.includes(r));
      // Refused only when nothing of this playlist plays here afterwards.
      if (drafts.length && !wake.length
        && !(await tx.schedule.count({ where: { playlistId: id, tenantId: req.user.tenantId, isActive: true } }))) {
        throw new HttpException({
          code: 'SCHEDULE_PENDING_REVIEW',
          message: 'This playlist was sent for review and is not approved yet. Approve it under Reviews to put it on the screens.',
        }, HttpStatus.CONFLICT);
      }
      const held = body.active
        ? await this.holdRulesNeedingPlaybackCopy(tx, req.user.tenantId, id, wake, waiting)
        : [];
      const result = await tx.schedule.updateMany({
        // The predicate is the concurrency guard: a worker could queue a copy
        // after the read above. A generic "Play" must never activate it early.
        // Only the rules read above are woken: a draft filed since stays off.
        where: body.active
          ? { playlistId: id, tenantId: req.user.tenantId, pendingMedia: false, OR: [{ isActive: true }, { id: { in: wake.map((r) => r.id) } }] }
          : { playlistId: id, tenantId: req.user.tenantId },
        // Pausing also cancels an in-flight publish. Otherwise the background
        // sweep would reactivate the rule after the operator stopped it.
        data: body.active
          ? { isActive: true }
          : { isActive: false, pendingMedia: false, pendingMediaError: null },
      });
      await this.beginNow(tx, req.user.tenantId, id, wake);
      return { result, held, waitingForReview: drafts, started: wake.map((r) => r.id).filter((rid) => !held.includes(rid)) };
    }, { timeout: 15_000, maxWait: 5_000 }).catch(this.orBusy);
    // Turning a playlist's schedules off takes its content OFF the wall —
    // the same class of change SCHEDULE_TOGGLED already audits one schedule
    // at a time. This bulk door had no trail at all.
    await this.audit(req, 'PLAYLIST_SCHEDULES_TOGGLED', id, {
      name: playlist.name,
      active: !!body.active,
      scheduleCount: result.count,
      heldForPlaybackCopy: held.length,
    });
    // Nudge the players so they re-fetch the manifest immediately
    // instead of waiting for the next 5-10s poll — same pattern as
    // schedule create.
    this.notifySync(req.user.tenantId);

    // Phase 2c — cascade to fleet copies. If this playlist was published to
    // locations, each child copy (Playlist.sourcePlaylistId === id) has its OWN
    // schedules in the child tenant, so turning the source off/on here must flip
    // those too — otherwise the copies keep playing. Scoped to DIRECT children
    // of this tenant (parent→child authority). Non-fatal: a cascade failure
    // never blocks the primary toggle.
    let cascadedLocations = 0;
    let cascadedSchedules = 0;
    let cascadedHeld = 0;
    try {
      const copies = await this.prisma.client.playlist.findMany({
        where: { sourcePlaylistId: id, tenant: { parentId: req.user.tenantId } },
        select: { id: true, tenantId: true },
      });
      const tenantIds = new Set<string>();
      // Location by location — a copy's rules target the CHILD's screens, so
      // each copy is asked the same question as the source above, in its own
      // tenant. One failing location never blocks the others.
      for (const copy of copies) {
        try {
          const copyParked: RuleTarget[] = body.active
            ? await this.prisma.client.schedule.findMany({
                where: { playlistId: copy.id, tenantId: copy.tenantId, isActive: false, pendingMedia: false },
                select: { id: true, screenId: true, screenGroupId: true },
              })
            : [];
          const copyMayStart = body.active ? (await this.approvedOnly(this.prisma.client, copy.tenantId, copyParked)).wake : copyParked;
          const copyWaiting = body.active && this.mediaPublication && copyMayStart.length
            ? await this.mediaPublication.prepareRules(copy.tenantId, copy.id, copyMayStart)
            : new Set<string>();
          const casc = await this.prisma.client.$transaction(async (tx) => {
            await this.lockRuleTargets(tx, [copy]);
            // A location's own Editor drafts of the copy stay off, uncounted.
            const wake = body.active
              ? (await this.approvedOnly(tx, copy.tenantId, await this.stillParked(tx, copy.tenantId, copy.id, copyParked))).wake
                  .filter((r) => copyMayStart.includes(r))
              : copyParked;
            const held = body.active
              ? await this.holdRulesNeedingPlaybackCopy(tx, copy.tenantId, copy.id, wake, copyWaiting)
              : [];
            const flipped = await tx.schedule.updateMany({
              where: body.active
                ? { playlistId: copy.id, tenantId: copy.tenantId, pendingMedia: false, OR: [{ isActive: true }, { id: { in: wake.map((r) => r.id) } }] }
                : { playlistId: copy.id, tenantId: copy.tenantId },
              data: body.active
                ? { isActive: true }
                : { isActive: false, pendingMedia: false, pendingMediaError: null },
            });
            await this.beginNow(tx, copy.tenantId, copy.id, wake);
            return { count: flipped.count, held: held.length };
          }, { timeout: 15_000, maxWait: 5_000 });
          cascadedSchedules += casc.count;
          cascadedHeld += casc.held;
          tenantIds.add(copy.tenantId);
        } catch (e: any) {
          this.auditLogger.warn(
            `setActive cascade to copy ${copy.id} (tenant ${copy.tenantId}) failed: ${e?.message ?? e}`,
          );
        }
      }
      cascadedLocations = tenantIds.size;
      for (const tid of tenantIds) this.notifySync(tid);
    } catch { /* cascade is best-effort; primary toggle already succeeded */ }

    return {
      count: result.count,
      active: !!body.active,
      cascadedLocations,
      cascadedSchedules,
      // Rules held for a 1080p playback copy; the sweep publishes them when it
      // lands. The dashboard reads the rules themselves (PREPARING 1080P).
      heldForPlaybackCopy: held.length,
      cascadedHeldForPlaybackCopy: cascadedHeld,
      // Editor drafts nobody approved, left off at this location.
      ...(waitingForReview.length ? { waitingForReview } : {}),
      // The rules of this location switched on by this call and playing now
      // (a held one is not among them). The page stands other playlists down
      // only where one of these plays.
      ...(body.active ? { started } : {}),
      ...(playbackWarnings.length ? { playbackWarnings } : {}),
    };
  }

  /**
   * One screen in this playlist: on, off, or out (2026-09-19).
   *
   * Greg: "we add the group when creating the playlist so that its easy to add
   * them all at once but after its created its up to the user if the want to
   * disable a screen from a playlist".
   *
   * Playlist-scoped on purpose — see schedules/playlist-screen-rules.ts, which
   * holds every rule this applies (and why a group rule is SPLIT rather than
   * toggled). This method only reads, guards, and commits the plan atomically.
   */
  @Put(':id/screens/:screenId/active')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async setScreenActive(
    @Request() req: any,
    @Param('id') id: string,
    @Param('screenId') screenId: string,
    @Body(new ZodValidationPipe(PlaylistSetActiveSchema)) body: PlaylistSetActiveInput,
  ) {
    return this.changeScreenRules(req, id, screenId, { kind: 'set-active', active: !!body.active });
  }

  @Delete(':id/screens/:screenId')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async removeScreen(@Request() req: any, @Param('id') id: string, @Param('screenId') screenId: string) {
    return this.changeScreenRules(req, id, screenId, { kind: 'remove' });
  }

  private async changeScreenRules(req: any, id: string, screenId: string, action: ScreenRuleAction) {
    const tenantId = req.user.tenantId as string;
    await this.prisma.ensurePlaylistMetadataColumns();
    const playlist = await this.prisma.client.playlist.findFirst({ where: { id, tenantId } });
    if (!playlist) throw new HttpException({ code: 'PLAYLIST_NOT_FOUND', message: 'Not found' }, HttpStatus.NOT_FOUND);
    // Same guard as setActive / remove: a panic playlist's rules are not
    // switched from a generic operator door.
    if (playlist.isProtected) {
      throw new HttpException(
        {
          code: 'PLAYLIST_PROTECTED',
          message: `This playlist holds ${playlist.protectedKind || 'emergency'} content — its screens can't be changed from here. Manage it from Settings → Emergency.`,
        },
        HttpStatus.FORBIDDEN,
      );
    }
    const screen = await this.prisma.client.screen.findFirst({
      where: { id: screenId, tenantId },
      select: { id: true, name: true, screenGroupId: true },
    });
    if (!screen) throw new HttpException({ code: 'SCREEN_NOT_FOUND', message: 'Screen not found' }, HttpStatus.NOT_FOUND);

    const RULE = {
      id: true, playlistId: true, screenId: true, screenGroupId: true, startTime: true, endTime: true,
      daysOfWeek: true, timeStart: true, timeEnd: true, priority: true, mode: true, mutedOverride: true, isActive: true,
      pendingMedia: true, pendingMediaError: true,
    } as const;
    type GatedRule = RuleRow & { pendingMedia: boolean; pendingMediaError: string | null };
    const rules = (await this.prisma.client.schedule.findMany({
      where: { tenantId, playlistId: id },
      select: RULE,
    })) as unknown as GatedRule[];
    const ruleById = new Map(rules.map((r) => [r.id, r]));
    // A rule whose 1080p copy is still being prepared, vs one whose copy FAILED
    // (inert since bdb3f59a: only a fresh attempt may go live for it).
    const isPreparing = (r?: GatedRule) => !!r && r.pendingMedia && !r.pendingMediaError;
    const isFailed = (r?: GatedRule) => !!r && r.pendingMedia && !!r.pendingMediaError;

    // An Editor's drafts nobody approved: waiting, sent back, or never sent.
    // They are not switched on from here and a group one is not split (the new
    // rows would have no request and no author). Asked again in the write.
    const parkedIds = rules.filter((r) => !r.isActive).map((r) => r.id);
    const unapproved = new Set(await unapprovedDrafts(this.prisma.client, tenantId, parkedIds));
    const pendingReview = () => new HttpException(
      {
        code: 'SCHEDULE_PENDING_REVIEW',
        message: 'Part of this playlist was sent for review and is not approved. Decide it under Reviews, or delete that schedule, then change individual screens.',
      },
      HttpStatus.CONFLICT,
    );

    const groupId = screen.screenGroupId ?? null;
    const reaching = (r: GatedRule) => r.screenId === screenId || (!r.screenId && !!groupId && r.screenGroupId === groupId);
    const draftsHere = rules.filter((r) => unapproved.has(r.id) && reaching(r));
    const splitting = groupId ? rules.filter((r) => !r.screenId && r.screenGroupId === groupId && !unapproved.has(r.id)) : [];
    let memberIds: string[] = [];
    let competitors: RuleRow[] = [];
    if (splitting.length && groupId) {
      const members = await this.prisma.client.screen.findMany({
        where: { tenantId, screenGroupId: groupId },
        select: { id: true },
      });
      memberIds = members.map((m) => m.id);
      competitors = (await this.prisma.client.schedule.findMany({
        where: {
          tenantId,
          isActive: true,
          playlistId: { not: id },
          OR: [{ screenId: { in: memberIds } }, { screenGroupId: groupId }],
        },
        select: RULE,
      })) as unknown as RuleRow[];
    }

    const plan = planScreenRuleChange({
      rules, screenId, screenGroupId: groupId, groupMemberIds: memberIds, competitors, action, unapproved,
    });
    // Only a group draft reaches this screen: nothing here may be changed
    // without taking the draft apart.
    if (plan.notInPlaylist && draftsHere.length) throw pendingReview();
    if (plan.notInPlaylist) {
      throw new HttpException(
        { code: 'SCREEN_NOT_IN_PLAYLIST', message: `${screen.name || 'That screen'} is not on this playlist.` },
        HttpStatus.NOT_FOUND,
      );
    }

    // ── The 1080p playback gate, per screen (2026-09-26) ─────────────────
    // What this press would do to a rule that is still PREPARING its copy:
    //   • switch it on early — refused; it starts by itself when the copy lands;
    //   • split the group rule it is — refused; the split deletes that rule and
    //     re-creates it per screen, and the copies would go live ungated;
    //   • switch it off / remove it — that IS the per-screen cancel, allowed.
    // A rule whose copy FAILED is inert: switching it on is a fresh attempt
    // and goes through the gate like any other activation.
    const pressedOwnIds = new Set(rules.filter((r) => r.screenId === screenId).map((r) => r.id));
    const earlyStart = plan.setActive.find((u) => u.isActive && isPreparing(ruleById.get(u.id)));
    if (earlyStart) {
      throw new HttpException({
        code: 'PLAYBACK_COPY_PENDING',
        message: pressedOwnIds.has(earlyStart.id)
          ? `${screen.name || 'This screen'} is still preparing its 1080p playback copy. It starts automatically when the copy is ready.`
          : 'This playlist is preparing a playback copy. Stop and cancel publishing before changing individual screens.',
      }, HttpStatus.CONFLICT);
    }
    if (plan.splits.some((s) => isPreparing(ruleById.get(s.groupRuleId)))) {
      throw new HttpException({
        code: 'PLAYBACK_COPY_PENDING',
        message: 'This playlist is preparing a playback copy for a screen group. Stop and cancel publishing before changing individual screens.',
      }, HttpStatus.CONFLICT);
    }
    // The pressed screen's own activations: its own rules switched on, and the
    // per-screen rule a split gives it. Every OTHER row the plan writes exists
    // to keep some other screen showing exactly what it shows now, so none of
    // them is a new activation and none goes through the gate.
    const activatesPressed = action.kind === 'set-active' && action.active && (
      plan.setActive.some((u) => u.isActive && pressedOwnIds.has(u.id))
      || plan.splits.some((s) => s.create.some((r) => r.screenId === screenId && r.isActive))
    );
    // "On", and nothing of this playlist plays on the screen afterwards because
    // only a draft is left: say so. Otherwise the draft stays off and is named.
    if (action.kind === 'set-active' && action.active && draftsHere.length && !activatesPressed
      && !rules.some((r) => r.isActive && reaching(r))) throw pendingReview();
    const playbackWarnings: PlaybackGateWarning[] = [];
    const holdPressed = activatesPressed && !!this.mediaPublication
      && await this.mediaPublication.prepare(tenantId, id, screenId, null, { warnings: playbackWarnings });
    // Switching a screen off or taking it out also cancels a publish that is
    // still preparing (or failed) for it — the rows the planner does not list
    // because they are not active.
    const cancelOwn = action.kind === 'set-active' && action.active
      ? []
      : rules.filter((r) => r.screenId === screenId && r.pendingMedia && !r.isActive
          && !plan.deleteOwn.includes(r.id) && !plan.setActive.some((u) => u.id === r.id));

    const takesOffAir = action.kind === 'remove' || !action.active;
    await this.prisma.client.$transaction(async (tx) => {
      // The plan was made on rules read before the lock. Behind it they are
      // read again: the same rules and rivals, or somebody else was first.
      await this.lockRuleTargets(tx, [{ id, tenantId }], [{ tenantId, screenId, screenGroupId: groupId }]);
      // Every column the plan was made on (RULE), and who is in the group.
      const seen = (rows: unknown[]) =>
        JSON.stringify((rows as Array<Record<string, unknown>>)
          .map((r) => Object.keys(RULE).map((k) => (r[k] instanceof Date ? (r[k] as Date).getTime() : r[k] ?? null)))
          .sort((a, b) => String(a[0]).localeCompare(String(b[0]))));
      const rulesNow = await tx.schedule.findMany({ where: { tenantId, playlistId: id }, select: RULE });
      const screenNow = await tx.screen.findFirst({ where: { id: screenId, tenantId }, select: { screenGroupId: true } });
      const membersNow: Array<{ id: string }> = splitting.length && groupId
        ? await tx.screen.findMany({ where: { tenantId, screenGroupId: groupId }, select: { id: true } })
        : [];
      if ((screenNow?.screenGroupId ?? null) !== groupId
        || membersNow.map((m) => m.id).sort().join() !== [...memberIds].sort().join()) throw this.targetBusy();
      const rivalsNow = memberIds.length && groupId
        ? await tx.schedule.findMany({
            where: { tenantId, isActive: true, playlistId: { not: id }, OR: [{ screenId: { in: memberIds } }, { screenGroupId: groupId }] },
            select: RULE,
          })
        : [];
      if (seen(rulesNow) !== seen(rules) || seen(rivalsNow) !== seen(competitors)) throw this.targetBusy();
      // A request filed between the read and this write: its rule is a draft now.
      const touched = [...plan.setActive.filter((u) => u.isActive).map((u) => u.id), ...plan.splits.map((s) => s.groupRuleId)]
        .filter((rid) => !ruleById.get(rid)?.isActive);
      if ((await unapprovedDrafts(tx, tenantId, touched)).length) throw pendingReview();
      // Rows that get the same values go in ONE statement: a split that wakes
      // 199 parked pins was 199 round trips. Behind the lock the rows are as
      // read, so a count that differs means another door was first.
      const sameForAll = async (ids: string[], where: Record<string, unknown>, data: Record<string, unknown>) => {
        if (!ids.length) return;
        const done = await tx.schedule.updateMany({ where: { id: { in: ids }, tenantId, ...where }, data });
        if (done.count !== ids.length) throw this.targetBusy();
      };
      // Off: also cancels a pending or failed publish for the rule. The same
      // for the pressed screen's rows the planner does not list (cancelOwn).
      await sameForAll(
        [...plan.setActive.filter((u) => !u.isActive).map((u) => u.id), ...cancelOwn.map((r) => r.id)],
        {},
        { isActive: false, pendingMedia: false, pendingMediaError: null },
      );
      // Woken for ANOTHER screen: it keeps its start, because that screen must
      // go on showing what it shows.
      const wokenForOthers = plan.setActive.filter((u) => u.isActive && !pressedOwnIds.has(u.id) && !isFailed(ruleById.get(u.id)));
      await sameForAll(wokenForOthers.map((u) => u.id), { pendingMedia: false }, { isActive: true, pendingMedia: false, pendingMediaError: null });
      for (const u of plan.setActive.filter((x) => x.isActive && !wokenForOthers.includes(x))) {
        const before = ruleById.get(u.id);
        const hold = holdPressed && pressedOwnIds.has(u.id);
        await tx.schedule.update({
          // The guard is the row's state as READ: a parked rule must still be
          // parked, a failed one still failed — never a row another door has
          // since moved into preparation.
          where: { id: u.id, tenantId, ...(isFailed(before)
            ? { pendingMedia: true, pendingMediaError: { not: null } }
            : { pendingMedia: false }) },
          data: hold
            ? { isActive: false, pendingMedia: true, pendingMediaError: null }
            : {
                isActive: true, pendingMedia: false, pendingMediaError: null,
                // The pressed screen: the newest decision, so it begins now.
                ...(before && pressedOwnIds.has(u.id) ? liveFrom(before) : {}),
              },
        });
      }
      if (plan.deleteOwn.length) {
        await tx.schedule.deleteMany({ where: { tenantId, id: { in: plan.deleteOwn } } });
      }
      for (const split of plan.splits) {
        if (split.create.length) {
          await tx.schedule.createMany({
            data: split.create.map((r) => ({
              ...r,
              tenantId,
              startTime: new Date(r.startTime),
              ...(r.screenId === screenId && r.isActive ? liveFrom(r) : {}),
              endTime: r.endTime ? new Date(r.endTime) : null,
              // The pressed screen's new rule waits for its copy like an own
              // rule would; everyone else's row is created exactly as planned.
              ...(holdPressed && r.screenId === screenId && r.isActive
                ? { isActive: false, pendingMedia: true, pendingMediaError: null }
                : {}),
            })),
          });
        }
        // A FAILED group rule is inert and may be replaced; a PREPARING one was
        // refused above, and the guard keeps a concurrent transition out.
        await tx.schedule.delete({
          where: { id: split.groupRuleId, tenantId, ...(isFailed(ruleById.get(split.groupRuleId))
            ? { pendingMedia: true, pendingMediaError: { not: null } }
            : { pendingMedia: false }) },
        });
      }
      await tx.auditLog.create({
        data: {
          tenantId,
          userId: req.user.id,
          action: action.kind === 'remove' ? 'PLAYLIST_SCREEN_REMOVED' : 'PLAYLIST_SCREEN_TOGGLED',
          targetType: 'Playlist',
          targetId: id,
          details: JSON.stringify({
            name: playlist.name,
            screenId,
            screenName: screen.name ?? null,
            active: action.kind === 'set-active' ? action.active : null,
            heldForPlaybackCopy: holdPressed,
            pendingPublishesCancelled: cancelOwn.length,
            ownRulesChanged: plan.setActive.length,
            ownRulesDeleted: plan.deleteOwn.length,
            groupRulesSplit: plan.splits.map((s) => ({
              groupRuleId: s.groupRuleId,
              screenGroupId: s.screenGroupId,
              rulesCreated: s.create.length,
              shadowedScreenIds: s.shadowedScreenIds,
              keptPlayingScreenIds: s.keptPlayingScreenIds,
            })),
          }),
        },
      });
      if (takesOffAir) {
        // Same "never go dark" protection the single-rule toggle has. It must
        // never re-promote this playlist.
        await reactivateFallbackIfDark(tx, {
          tenantId,
          userId: req.user.userId ?? req.user.id ?? null,
          screenId,
          screenGroupId: null,
          removedScheduleId: plan.setActive[0]?.id ?? plan.deleteOwn[0] ?? plan.splits[0]?.groupRuleId ?? '',
          excludePlaylistId: id,
        });
      }
    }, { timeout: 15_000, maxWait: 5_000 }).catch(this.orBusy);
    this.notifySync(tenantId);
    return {
      screenId,
      active: action.kind === 'set-active' ? action.active : null,
      removed: action.kind === 'remove',
      groupRulesSplit: plan.splits.length,
      // True when this screen's rule was held for its 1080p copy: it is not
      // on yet, and starts by itself when the copy lands.
      heldForPlaybackCopy: holdPressed,
      ...(playbackWarnings.length ? { playbackWarnings } : {}),
      // Editor drafts nobody approved that reach this screen and stayed off.
      ...(action.kind === 'set-active' && action.active && draftsHere.length
        ? { waitingForReview: draftsHere.map((r) => r.id) }
        : {}),
    };
  }

  /**
   * The 409 an unconfirmed delete of a published playlist answers with. The
   * v1 library from before the warned delete (ba1a8ed) already handles it:
   * it opens its "is currently published" dialog and prints `reach` as
   * "6 rules · 18 screens · 3 locations". `copies` counts the other locations
   * holding a copy the delete would remove. Read after the delete transaction
   * rolled back; a count that cannot be read is null and the refusal stands.
   */
  private async playlistPublishedConflict(
    playlist: { id: string; tenantId: string; name: string | null },
    copies: Array<{ id: string; tenantId: string }>,
  ): Promise<InUseDeleteConflict> {
    const copyLocations = new Set(copies.map((c) => c.tenantId)).size;
    const reach: { rules: number | null; screens: number | null; locations: number | null; copies: number } = {
      rules: null, screens: null, locations: null, copies: copyLocations,
    };
    try {
      const rules: Array<{ screenId: string | null; screenGroupId: string | null }> = [];
      for (const target of [...copies, playlist]) {
        rules.push(...await this.prisma.client.schedule.findMany({
          where: { tenantId: target.tenantId, playlistId: target.id },
          select: { screenId: true, screenGroupId: true },
        }));
      }
      reach.rules = rules.length;
      const pinnedIds = [...new Set(rules.map((r) => r.screenId).filter((v): v is string => !!v))];
      const groupIds = [...new Set(rules.map((r) => r.screenGroupId).filter((v): v is string => !!v))];
      const reached = pinnedIds.length || groupIds.length
        ? await this.prisma.client.screen.findMany({
            where: {
              OR: [
                ...(pinnedIds.length ? [{ id: { in: pinnedIds } }] : []),
                ...(groupIds.length ? [{ screenGroupId: { in: groupIds } }] : []),
              ],
            },
            select: { id: true, tenantId: true },
          })
        : [];
      reach.screens = new Set(reached.map((s) => s.id)).size;
      // Every location the delete touches: this one, each copy's, and each
      // reached screen's (a group can hold another location's screens).
      reach.locations = new Set([
        playlist.tenantId,
        ...copies.map((c) => c.tenantId),
        ...reached.map((s) => s.tenantId).filter((t): t is string => !!t),
      ]).size;
    } catch (e) {
      this.auditLogger.warn(`[playlists] delete ${playlist.id}: reach for the published refusal failed: ${(e as Error)?.message ?? e}`);
    }
    const bits = [
      reach.rules !== null ? countOf(reach.rules, 'publishing rule', 'publishing rules') : null,
      reach.screens !== null ? countOf(reach.screens, 'screen', 'screens') : null,
      copyLocations > 0 ? `copies at ${countOf(copyLocations, 'other location', 'other locations')}` : null,
    ].filter((b): b is string => !!b);
    // Playlist names can be junk (a pasted description with newlines) —
    // same clean-up as the template in-use refusal.
    const name = (playlist.name || '').replace(/\s+/g, ' ').trim();
    const shown = `“${name.length > 60 ? `${name.slice(0, 60)}…` : name || 'Untitled'}”`;
    return new InUseDeleteConflict({
      code: 'PLAYLIST_PUBLISHED',
      message:
        `${shown} is still published${bits.length ? ` (${bits.join(' · ')})` : ''}, so it was not deleted. ` +
        'Refresh the page and remove it again to confirm.',
      reach,
    });
  }

  /**
   * What `DELETE :id` does to the screens, for the dialog that asks first: where
   * an older playlist comes back, where nothing is left, which bookings go. For
   * the people who may delete it, under the same tenant rule. Changes nothing.
   */
  @Get(':id/removal')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async removalPreview(@Request() req: any, @Param('id') id: string): Promise<PlaylistRemovalPreview> {
    const tenantId = req.user.tenantId;
    const playlist = await this.prisma.client.playlist.findFirst({ where: { id, tenantId }, select: { id: true } });
    if (!playlist) throw new HttpException({ code: 'PLAYLIST_NOT_FOUND', message: 'Not found' }, HttpStatus.NOT_FOUND);
    return previewPlaylistRemoval(this.prisma.client, id, { tenantId });
  }

  /**
   * `?confirm=in-use` (2026-09-26): a playlist with publishing rules or
   * location copies is deleted only when the request says the operator
   * confirmed it — the dashboard sends it from its published-playlist
   * warning. Without it: 409 PLAYLIST_PUBLISHED and nothing changes, which is
   * what an open tab from before the warned delete (ba1a8ed) or an API-key
   * client gets. The protected and emergency refusals come first and the
   * confirmation never overrides them. See common/in-use-delete.ts.
   */
  @Delete(':id')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  @UseFilters(InUseDeleteConflictFilter)
  async remove(@Request() req: any, @Param('id') id: string, @Query('confirm') confirm?: string) {
    const inUseConfirmed = isInUseDeleteConfirmed(confirm);
    await this.prisma.ensurePlaylistMetadataColumns();
    const playlist = await this.prisma.client.playlist.findFirst({
      where: { id, tenantId: req.user.tenantId },
    });
    if (!playlist) throw new HttpException({ code: 'PLAYLIST_NOT_FOUND', message: 'Not found' }, HttpStatus.NOT_FOUND);

    // Refuse to delete a protected (emergency) playlist. The settings
    // page manages these; deleting one would silently break a future
    // panic trigger. The "BULLETPROOF FALLBACK" in screens/manifest
    // would still render a default red screen, but the operator's
    // configured content would be gone.
    if (playlist.isProtected) {
      throw new HttpException(
        {
          code: 'PLAYLIST_PROTECTED',
          message: `This playlist holds ${playlist.protectedKind || 'emergency'} content and cannot be deleted from here. Manage it from Settings → Emergency.`,
        },
        HttpStatus.FORBIDDEN,
      );
    }

    // 2026-05-13 — Old behavior soft-disabled schedules (set
    // isActive=false) then tried to delete the playlist. That FAILED
    // with a Postgres foreign-key constraint because `Schedule.playlist`
    // has no `onDelete: Cascade` — every Schedule row still pointed at
    // the playlist, so the delete bounced and the client's optimistic
    // update rolled back ("deletes for 1s then pops right back in,"
    // reported verbatim by the operator).
    //
    // New behavior: write an AuditLog entry that captures the schedule
    // metadata first (audit trail preserved), THEN hard-delete the
    // schedules, THEN delete the playlist. PlaylistItems are removed by
    // their own onDelete: Cascade. Single transaction so a partial
    // failure rolls everything back.
    const affectedTenantIds = await this.prisma.client.$transaction(async (tx) => {
      // Fleet publishing creates child-owned copies with their own schedules.
      // A parent delete must remove those copies too or the screens advertised
      // in the confirmation will keep playing the supposedly deleted content.
      const copies = await tx.playlist.findMany({
        where: { sourcePlaylistId: id, tenant: { parentId: req.user.tenantId } },
        select: { id: true, tenantId: true, name: true, isProtected: true },
      });
      if (copies.some((copy) => copy.isProtected)) {
        throw new HttpException({ code: 'PLAYLIST_PROTECTED', message: 'A distributed copy contains protected emergency content.' }, HttpStatus.FORBIDDEN);
      }
      const targets = [...copies, playlist];
      // Before any rule is read for the decision: see lockRuleTargets.
      await this.lockRuleTargets(tx, targets);
      // `isProtected` is not the only way a playlist becomes alert media
      // (2026-09-26 review of ba1a8ed): a tenant's panic default, a screen's
      // per-type emergency playlist and a live override all accept an
      // ORDINARY playlist, and those columns are plain ids with no foreign
      // key — deleting the playlist would leave a dangling id and the next
      // lockdown would find nothing. Checked for the parent AND every copy,
      // inside the transaction. Fails closed.
      const emergencyUse = await playlistEmergencyUse(tx as unknown as EmergencyUseDb, targets.map((t) => t.id));
      if (emergencyUse) {
        throw new HttpException({
          code: 'PLAYLIST_IN_EMERGENCY_USE',
          message: `This playlist (or one of its location copies) is emergency content: ${emergencyUse}. Change the emergency settings first.`,
        }, HttpStatus.CONFLICT);
      }
      // Published — a copy at another location, or a publishing rule (paused
      // ones too) on the playlist or a copy — and nobody confirmed it: keep
      // everything (2026-09-26). Decided after the emergency refusals, inside
      // the transaction, on the very rows the delete would remove; nothing
      // has been written when either refusal fires.
      if (copies.length > 0 && !inUseConfirmed) {
        throw new InUseDeleteUnconfirmed({ copies });
      }
      for (const target of targets) {
        const attachedSchedules = await tx.schedule.findMany({
          where: { tenantId: target.tenantId, playlistId: target.id },
          select: {
            id: true, screenId: true, screenGroupId: true,
            startTime: true, endTime: true, isActive: true,
          },
        });
        if (attachedSchedules.length > 0 && !inUseConfirmed) {
          throw new InUseDeleteUnconfirmed({ copies });
        }
        const published = copies.length > 0 || attachedSchedules.length > 0;
        // Every deleted copy gets a forensic row in its own tenant. A failed
        // audit rolls the entire cross-location delete back.
        await tx.auditLog.create({
          data: {
            tenantId: target.tenantId,
            userId: req.user.id,
            action: 'PLAYLIST_DELETED',
            targetType: 'Playlist',
            targetId: target.id,
            details: JSON.stringify({
              name: target.name,
              sourcePlaylistId: target.id === id ? null : id,
              scheduleCount: attachedSchedules.length,
              schedules: attachedSchedules,
              // The operator knowingly deleted a published playlist (the
              // request carried ?confirm=in-use and it had rules or copies).
              confirmedInUse: published && inUseConfirmed,
            }),
          },
        });
        if (attachedSchedules.length) {
          await tx.schedule.deleteMany({ where: { tenantId: target.tenantId, playlistId: target.id } });
          for (const schedule of attachedSchedules) {
            // Something booked for later took nothing off the screen.
            if (!schedule.isActive || !isOnByDate(schedule)) continue;
            await reactivateFallbackIfDark(tx, {
              tenantId: target.tenantId,
              userId: req.user.id ?? null,
              screenId: schedule.screenId,
              screenGroupId: schedule.screenGroupId,
              removedScheduleId: schedule.id,
              excludePlaylistId: target.id,
            });
          }
        }
        await tx.playlist.delete({ where: { id: target.id, tenantId: target.tenantId } });
      }
      return [...new Set(targets.map((target) => target.tenantId))];
    }, { timeout: 20000, maxWait: 10000 }).catch(async (e: unknown) => {
      if (e instanceof InUseDeleteUnconfirmed) {
        const { copies } = (e as InUseDeleteUnconfirmed<{ copies: Array<{ id: string; tenantId: string }> }>).facts;
        throw await this.playlistPublishedConflict(playlist, copies);
      }
      if (isLockTimeout(e)) throw this.targetBusy();
      throw e;
    });
    await Promise.all(affectedTenantIds.map((tenantId) => this.notifySync(tenantId)));
    return { deleted: true };
  }
}
