import { Controller, Get, Post, Put, Delete, Body, Param, UseGuards, Request, HttpException, HttpStatus, Logger, Optional } from '@nestjs/common';
import {
  failedPublicationFiles,
  MediaPublicationService,
  SCHEDULE_MEDIA_COPY_FAILED,
} from './media-publication.service';
import type { PlaybackGateWarning } from './playback-gate.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../realtime/redis.service';
import { WebsocketSignerService } from '../security/websocket-signer.service';
import { NotificationsService } from '../notifications/notifications.service';
import { scopedTargetWhere } from '../user-scope/user-scope.context';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RbacGuard } from '../auth/rbac.guard';
import { RequireRoles } from '../auth/roles.decorator';
import { AppRole, type Prisma, type Schedule } from '@cms/database';
import { ZodValidationPipe } from '../security/zod-validation.pipe';
// CC-2 go-dark fallback — shared with playlists.controller (P0-1 fix,
// launch-sprint Day 1): any path that removes/deactivates schedules must
// run the same protection.
import { reactivateFallbackIfDark as reactivateFallbackIfDarkShared } from './go-dark-fallback';
// Go-live displacement — shared with submissions.controller (approval path,
// 2026-07-03): flipping a staged draft to active must displace competing live
// schedules for the same target exactly as a direct publish does.
import {
  cancelWaitingPublishes,
  displaceCompetingActiveSchedules,
  isLockTimeout,
  keepAlwaysOnAsFallback,
  lockScheduleTargets,
  previewCompetingDisplacement,
  scheduleTargetBusy,
  startWhenLive,
  type DisplacedRule,
} from './schedule-displacement';
import { fileSubmission, unapprovedDrafts } from '../submissions/submission-bundle';
// The one rule for who plays when several schedules reach a screen, shared with
// the dashboard. See the file header.
import { isOnByDate, ruleOutcome, windowsCollide } from './schedule-window-overlap';
// P5 — reject a "windowed" schedule (a time window with zero days
// selected) at the API boundary; see schedule-window-validation.ts for
// the full semantics. Mirrors the P7 client-side gate
// (apps/web/src/lib/blast-radius.ts reachWarnings) so raw API callers
// (HQ fleet, imports, direct clients) can't create what the UI refuses to.
import {
  assertScheduleWindowIsReachable,
  resolveEffectiveScheduleWindow,
} from './schedule-window-validation';
import {
  ScheduleCreateSchema, type ScheduleCreateInput,
  ScheduleUpdateSchema, type ScheduleUpdateInput,
} from '@cms/api-types';

/** Thrown inside create()'s transaction to roll it back and answer 409. */
class DisplacementUnconfirmed extends Error {
  constructor(readonly displaced: Array<DisplacedRule & { playlistName: string | null }>) {
    super('SCHEDULE_DISPLACEMENT_UNCONFIRMED');
  }
}

const scheduleNotFound = () =>
  new HttpException({ code: 'SCHEDULE_NOT_FOUND', message: 'Not found' }, HttpStatus.NOT_FOUND);

/** A stored rule, asked about as the one that takes its screens (schedule-displacement.ts). */
const asIncoming = (rule: Schedule) => ({
  tenantId: rule.tenantId,
  screenId: rule.screenId,
  screenGroupId: rule.screenGroupId,
  excludeScheduleId: rule.id,
  incoming: rule,
  incomingPlaylistId: rule.playlistId,
});

@Controller('api/v1/schedules')
@UseGuards(JwtAuthGuard, RbacGuard)
export class SchedulesController {
  private readonly auditLogger = new Logger('SchedulesController');

  constructor(
    private readonly prisma: PrismaService,
    private readonly redisService: RedisService,
    private readonly signer: WebsocketSignerService,
    private readonly notify: NotificationsService,
    @Optional() private readonly mediaPublication?: MediaPublicationService,
  ) {}

  private async notifySync(tenantId: string) {
    try {
      const message = this.signer.signMessage('SYNC', { source: 'schedule_update' });
      await this.redisService.publish(`tenant:${tenantId}`, message);
    } catch (e) {}
  }

  /**
   * Forensic trail for the two schedule mutations that had none (2026-08-03).
   *
   * `toggle` and `remove` already audit inside their transactions, and
   * `update` audits — but ONLY when `isActive` actually flips. So the two
   * most direct answers to "who put this on that screen" were missing:
   *
   *   - CREATE, the publish action itself, wrote no SCHEDULE_CREATED at all
   *     (the only row was SUBMISSION_CREATED on the CONTRIBUTOR draft path).
   *   - a PUT that RE-TARGETS a schedule at a different screen/group, swaps
   *     its playlist, or moves its time window wrote nothing whatsoever.
   *
   * Same row shape as the existing SCHEDULE_TOGGLED / SCHEDULE_DELETED rows.
   * AuditLog carries DB-level immutability triggers, so this goes through
   * the normal Prisma create path.
   *
   * Best-effort (a DB hiccup must never fail an operator's publish) but not
   * silent — a failure logs at warn. The delete/toggle paths that must be
   * atomic keep their in-transaction writes untouched.
   *
   * `req.user` exposes the actor id as `id` on most routes and `userId` on
   * some (the existing PUT audit row reads `userId`), so accept either.
   */
  private async audit(
    req: any,
    action: 'SCHEDULE_CREATED' | 'SCHEDULE_UPDATED',
    scheduleId: string | null,
    details: Record<string, unknown> = {},
  ): Promise<void> {
    const tenantId = req?.user?.tenantId;
    if (!tenantId) return; // defensive — JwtAuthGuard guarantees this
    try {
      await this.prisma.client.auditLog.create({
        data: {
          tenantId,
          userId: req?.user?.id ?? req?.user?.userId ?? null,
          action,
          targetType: 'Schedule',
          targetId: scheduleId,
          details: JSON.stringify(details),
        },
      });
    } catch (e: any) {
      this.auditLogger.warn(`audit(${action}, ${scheduleId}) failed: ${e?.message ?? e}`);
    }
  }

  @Get()
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN, AppRole.CONTRIBUTOR)
  async list(@Request() req: any) {
    const tenantId = req.user.tenantId;
    const rows = await this.prisma.client.schedule.findMany({
      // USER SCOPING (2026-10-11): a screen-scoped person lists only the
      // schedules on their screens / groups (`{}` for everyone else).
      where: { tenantId, ...scopedTargetWhere(req) },
      include: {
        playlist: { select: { id: true, name: true } },
        screenGroup: { select: { id: true, name: true } },
        screen: { select: { id: true, name: true } },
      },
      orderBy: { startTime: 'desc' },
    });
    return this.withFailedPublicationFiles(tenantId, rows);
  }

  /**
   * A held publish whose 1080p copy could not be made carries its words in
   * `pendingMediaError` (English, naming the files). The files themselves —
   * asset ids and names, machine-readable — were recorded when the rule was
   * stamped (MediaPublicationService.stampCopyFailure); attach them as
   * `pendingMediaFiles` so the dashboard can say it in the operator's language
   * (2026-10-05). One query, and only when such a rule exists. A rule stamped
   * before this, or a lookup that fails, simply has no `pendingMediaFiles`: the
   * page then shows the stamped words as sent.
   */
  private async withFailedPublicationFiles<T extends { id: string; pendingMedia: boolean; pendingMediaError: string | null }>(
    tenantId: string,
    rows: T[],
  ): Promise<Array<T & { pendingMediaFiles?: Array<{ assetId: string; name: string }> }>> {
    const failedIds = rows.filter((r) => r.pendingMedia && r.pendingMediaError).map((r) => r.id);
    if (!failedIds.length) return rows;
    const audits = await this.prisma.client.auditLog
      .findMany({
        where: { tenantId, action: SCHEDULE_MEDIA_COPY_FAILED, targetId: { in: failedIds } },
        orderBy: { createdAt: 'desc' },
        select: { targetId: true, details: true },
      })
      .catch(() => [] as Array<{ targetId: string | null; details: string | null }>);
    const filesBySchedule = new Map<string, Array<{ assetId: string; name: string }>>();
    for (const a of audits) {
      if (!a.targetId || filesBySchedule.has(a.targetId)) continue; // newest first
      const files = failedPublicationFiles(a.details);
      if (files) filesBySchedule.set(a.targetId, files);
    }
    return rows.map((r) => (filesBySchedule.has(r.id) ? { ...r, pendingMediaFiles: filesBySchedule.get(r.id) } : r));
  }

  @Post()
  // CONTRIBUTOR (Editor) may STAGE schedules, but only as drafts — see the
  // willBeActive override below. Publishing a schedule live (isActive=true)
  // stays an admin action, or happens automatically when an admin approves
  // the Editor's submission (submissions.controller flips isActive→true).
  // This is the publish gate: Editor stages → admin reviews → goes live.
  // (2026-06-09 — operator: "editor … won't let them publish … should say
  // send for review".)
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN, AppRole.CONTRIBUTOR)
  async create(
    @Request() req: any,
    @Body(new ZodValidationPipe(ScheduleCreateSchema)) body: ScheduleCreateInput,
  ) {
    if (!body.screenGroupId && !body.screenId) {
      throw new HttpException({ code: 'SCHEDULE_TARGET_REQUIRED', message: 'Either screenGroupId or screenId must be specified' }, HttpStatus.BAD_REQUEST);
    }

    // P5 — a time-windowed schedule with zero days selected can never run
    // (silent "why isn't my content playing"). Cheap, no-DB-query check —
    // fail fast before the ownership lookups below.
    assertScheduleWindowIsReachable({
      daysOfWeek: body.daysOfWeek,
      timeStart: body.timeStart,
      timeEnd: body.timeEnd,
    });

    // auth-BUG-003: validate every foreign id in the body actually
    // belongs to the caller's tenant before writing. Without these
    // checks Prisma would happily insert a Schedule referencing
    // another tenant's playlist/screen/screenGroup, leaking content
    // across tenants. Mirrors submissions.controller.ts:78-89 pattern.
    if (!body.playlistId) {
      throw new HttpException({ code: 'SCHEDULE_PLAYLIST_ID_REQUIRED', message: 'playlistId is required' }, HttpStatus.BAD_REQUEST);
    }
    const playlistOwned = await this.prisma.client.playlist.findFirst({
      where: { id: body.playlistId, tenantId: req.user.tenantId },
      select: { id: true },
    });
    if (!playlistOwned) {
      throw new HttpException({ code: 'SCHEDULE_PLAYLIST_NOT_FOUND', message: 'Playlist not found' }, HttpStatus.NOT_FOUND);
    }
    if (body.screenId) {
      const screenOwned = await this.prisma.client.screen.findFirst({
        where: { id: body.screenId, tenantId: req.user.tenantId },
        select: { id: true },
      });
      if (!screenOwned) {
        throw new HttpException({ code: 'SCHEDULE_SCREEN_NOT_FOUND', message: 'Screen not found' }, HttpStatus.NOT_FOUND);
      }
    }
    if (body.screenGroupId) {
      const groupOwned = await this.prisma.client.screenGroup.findFirst({
        where: { id: body.screenGroupId, tenantId: req.user.tenantId },
        select: { id: true },
      });
      if (!groupOwned) {
        throw new HttpException({ code: 'SCHEDULE_SCREEN_GROUP_NOT_FOUND', message: 'Screen group not found' }, HttpStatus.NOT_FOUND);
      }
    }

    // CONTRIBUTOR (Editor) schedules are ALWAYS staged as drafts — they
    // cannot push content live directly. An admin activates on approval
    // (or directly). Everyone else honors the requested isActive flag.
    const isContributor = req.user?.role === AppRole.CONTRIBUTOR;
    const willBeActive = !isContributor && body.isActive !== false;
    // Video gate (2026-10-12, VIDEO_PLAYBACK_GATE): warnings ride the response.
    const playbackWarnings: PlaybackGateWarning[] = [];
    const pendingMedia = willBeActive && this.mediaPublication
      ? await this.mediaPublication.prepare(req.user.tenantId, body.playlistId,
          body.screenId || null, body.screenGroupId || null, { warnings: playbackWarnings })
      : false;
    const activateNow = willBeActive && !pendingMedia;

    // Org-wide "Require approval before any content goes live" gate
    // (2026-06-26). When the tenant flag is ON and the actor is a
    // CONTRIBUTOR, this publish is FORCED through the submit-for-review
    // queue: the schedule is staged as a draft (already guaranteed above)
    // AND a Submission review record is auto-created below so an admin
    // must approve it before it goes live. Admins bypass — they ARE the
    // approvers, so we never even look up the flag for them.
    let routeThroughReview = false;
    if (isContributor) {
      const t = await this.prisma.client.tenant.findUnique({
        where: { id: req.user.tenantId },
        select: { requireContentApproval: true } as any,
      }) as any;
      routeThroughReview = !!t?.requireContentApproval;
    }

    // Validate and normalize mode — before anything is written.
    const mode = body.mode || 'replace';
    if (!['append', 'replace'].includes(mode)) {
      throw new HttpException({ code: 'SCHEDULE_MODE_INVALID', message: 'Mode must be "append" or "replace"' }, HttpStatus.BAD_REQUEST);
    }
    const tenantId = req.user.tenantId as string;
    const screenId = body.screenId || null;
    const screenGroupId = body.screenGroupId || null;
    // The rule as it will stand: its hours and its dates. A special for one day
    // takes that day only, so the dates decide as much as the hours do
    // (2026-12-26). One clock for the whole request.
    const nowMs = Date.now();
    const incoming = {
      daysOfWeek: body.daysOfWeek ?? null,
      timeStart: body.timeStart ?? null,
      timeEnd: body.timeEnd ?? null,
      priority: body.priority ?? 0,
      mode,
      startTime: body.startTime,
      endTime: body.endTime ?? null,
    };
    // A live publish, or one held for a playback copy that goes live by itself
    // later, replaces what the screens play. A draft replaces nothing.
    const replaces = (activateNow || pendingMedia) && mode !== 'append';

    // ONE TRANSACTION (2026-12-14). The fallback demotion, the displacement,
    // the collapse, the insert and the audit rows (plus, for an Editor routed
    // through review, the Submission and its audit row) commit together or not
    // at all. They used to be separate writes: an insert that failed after the
    // displacement left the screen with its competing rule switched off and
    // its same-playlist rule deleted — nothing scheduled at all. The sync and
    // the reviewers' notifications go out only after COMMIT, never for a
    // rolled-back request. The manifest cache needs nothing extra: the
    // PrismaService wrapper bumps the content revision after a transaction that
    // wrote a manifest-fed model commits, and a rollback leaves the database —
    // which the next read re-fetches — exactly as it was.
    let outcome: { res: any; keptAsFallback: string[]; review: { submission: any; reviewerIds: string[] } | null };
    try {
      outcome = await this.prisma.client.$transaction(async (tx: any) => {
        // Two publishes for one screen run one after the other (see the helper
        // for the measurement): never two active replacing rules, never none.
        // A 5 s lock_timeout makes a wait fail fast instead of queueing.
        await lockScheduleTargets(tx, { tenantId, screenId, screenGroupId, lockTimeoutMs: 5_000 });

        // KEEP THE ALWAYS-ON PLAYLIST AS THE FALLBACK (2026-10-24, launch QA U15).
        // A time-limited publish (a day/time window, an end date, or a start still
        // ahead) going live in replace mode no longer switches off another
        // playlist that plays ALL the time on these screens: that one is demoted
        // to the fallback tier, so it fills the hours outside the new window and
        // the screen is never blank evenings and weekends. Only an explicit
        // "Replace everything" (`replaceAlwaysOn: true`) skips this — the
        // displacement below then stands it down exactly as before.
        //
        // Runs for a publish held for a playback copy too (`pendingMedia`): the
        // operator's choice is made NOW, and the sweep that activates the rule
        // later exempts the fallback tier, so a held publish keeps it as well.
        // A draft (Editor) decides nothing here — its approval does.
        let keptAsFallback: string[] = [];
        if (replaces && body.replaceAlwaysOn !== true) {
          keptAsFallback = await keepAlwaysOnAsFallback(tx, {
            tenantId,
            screenId,
            screenGroupId,
            incomingPlaylistId: body.playlistId,
            incoming,
            nowMs,
          });
        }
        const displacement = {
          tenantId,
          screenId,
          screenGroupId,
          incoming,
          incomingPlaylistId: body.playlistId,
          replaceEverything: body.replaceAlwaysOn === true,
          nowMs,
        };

        // THE SERVER HALF OF "ASKS BEFORE REPLACING" (2026-12-14). The dialog
        // decides from lists that may be stale; another operator's rule made in
        // between was switched off unseen. When the client says which rules it
        // showed, every rule of ANOTHER playlist this publish switches off (now,
        // or when a held publish goes live) must be among them — else nothing
        // is written (the throw rolls back the demotion above) and the answer
        // names them. Read after the demotion, under the lock, so it is exactly
        // what the displacement below touches. Absent field = no check.
        if (body.confirmedDisplacedScheduleIds !== undefined && replaces) {
          const confirmed = new Set(body.confirmedDisplacedScheduleIds);
          const displaced = (
            await previewCompetingDisplacement(tx, displacement)
          ).filter((r) => r.playlistId !== body.playlistId);
          if (displaced.some((r) => !confirmed.has(r.id))) {
            const names = await tx.playlist.findMany({
              where: { tenantId, id: { in: [...new Set(displaced.map((r) => r.playlistId))] } },
              select: { id: true, name: true },
            });
            const nameOf = new Map<string, string>(names.map((p: any) => [p.id, p.name]));
            throw new DisplacementUnconfirmed(
              displaced.map((r) => ({ ...r, playlistName: nameOf.get(r.playlistId) ?? null })),
            );
          }
        }

        // Only displace other active schedules when THIS schedule is going
        // live. A saved-draft schedule should not knock the currently-
        // running one off the screen; it's a plan, not a go-live.
        if (activateNow && mode !== 'append') {
          // Replace mode: disable all existing active schedules that overlap
          // THIS target's screens — for a group, the member screens' own pins
          // too (2026-06-26, "publish reaches only 1 of N posters"). Shared
          // with the approval path and the media sweep (2026-07-03). Only the
          // rules of which nothing is left beside this one are stood down
          // (hours 2026-09-16, dates 2026-12-26); the fallback tier is exempt
          // in both directions.
          await displaceCompetingActiveSchedules(tx, displacement);
        } else if (replaces) {
          // It has to wait for its own copy, but it is the newer decision.
          await cancelWaitingPublishes(tx, displacement);
        }

        // UPSERT, NOT APPEND (2026-05-05): each (playlist, target) resolves to
        // at most one row for the same time (hours since 2026-09-16, dates since
        // 2026-12-26: one playlist may be booked for two dates), so a republish
        // replaces its earlier row instead of piling up inactive duplicates, and
        // a row whose end has passed goes with it. A booking for later leaves the
        // rule that plays it today: without it the screen is dark until then. A
        // DRAFT only ever collapses other drafts — never a live rule, which may
        // belong to an admin (2026-06-26 content-integrity guard), nor one that
        // goes live when its copy is ready. The AuditLog keeps the history the
        // deleted row carried.
        if (body.playlistId && (screenId || screenGroupId)) {
          const priorRows = await tx.schedule.findMany({
            where: {
              tenantId,
              playlistId: body.playlistId,
              screenId: screenId ?? null,
              screenGroupId: screenGroupId ?? null,
              ...(activateNow ? {} : { isActive: false }),
            },
            select: {
              id: true, isActive: true, pendingMedia: true, mode: true, startTime: true, endTime: true,
              daysOfWeek: true, timeStart: true, timeEnd: true, priority: true,
            },
          });
          const isDraft = !activateNow && !pendingMedia;
          const isOver = (r: any) => !!r.endTime && new Date(r.endTime).getTime() < nowMs;
          const givesWay = (r: any): boolean => {
            if (isDraft && r.pendingMedia) return false;
            if (isOver(r)) return windowsCollide(r, incoming);
            const outcome = ruleOutcome(r, incoming, { nowMs, samePlaylist: true });
            // A row that is switched off keeps no screen on.
            return outcome === 'replaced' || (outcome === 'kept' && !r.isActive);
          };
          const collapsing = (priorRows ?? []).filter(givesWay).map((r: any) => r.id);
          if (collapsing.length) {
            await tx.schedule.deleteMany({ where: { tenantId, id: { in: collapsing } } });
          }
        }

        // On the air now: its start is this moment, not a midnight already
        // passed. The newest decision goes first (`orderRules`).
        const begins = activateNow
          ? await startWhenLive(tx, { ...incoming, tenantId, screenId, screenGroupId }, nowMs)
          : {};
        const res = await tx.schedule.create({
          data: {
            tenantId,
            playlistId: body.playlistId,
            screenGroupId: screenGroupId || undefined,
            screenId: screenId || undefined,
            startTime: new Date(body.startTime),
            ...begins,
            endTime: body.endTime ? new Date(body.endTime) : null,
            daysOfWeek: body.daysOfWeek || null,
            timeStart: body.timeStart || null,
            timeEnd: body.timeEnd || null,
            priority: body.priority ?? 0,
            mode: mode,
            // 2026-05-05 — accept null/true/false; null = honor item-level.
            mutedOverride: body.mutedOverride === undefined ? null : body.mutedOverride,
            isActive: activateNow,
            pendingMedia,
          },
          include: {
            playlist: { select: { id: true, name: true } },
            screenGroup: { select: { id: true, name: true } },
            screen: { select: { id: true, name: true } },
          },
        });
        // The publish action itself (2026-08-03), the live publish and the
        // staged draft alike (a draft is what an approval later flips live).
        // Inside the transaction: no rule without its row, no row without its
        // rule.
        await tx.auditLog.create({
          data: {
            tenantId,
            userId: req?.user?.id ?? req?.user?.userId ?? null,
            action: 'SCHEDULE_CREATED',
            targetType: 'Schedule',
            targetId: res.id,
            details: JSON.stringify({
              playlistId: res.playlistId,
              playlistName: (res as any).playlist?.name ?? null,
              screenId: res.screenId,
              screenGroupId: res.screenGroupId,
              isActive: res.isActive,
              staged: !activateNow,
              pendingMedia,
              mode,
              startTime: res.startTime,
              endTime: res.endTime,
              daysOfWeek: res.daysOfWeek,
              timeStart: res.timeStart,
              timeEnd: res.timeEnd,
              priority: res.priority,
              // U15 — the always-on rules kept as the fallback outside this rule's
              // hours (demoted to the fallback tier), and whether the operator chose
              // "Replace everything" instead.
              ...(keptAsFallback.length ? { keptAlwaysOnAsFallback: keptAsFallback } : {}),
              ...(body.replaceAlwaysOn === true ? { replaceAlwaysOn: true } : {}),
            }),
          },
        });

        // Org-wide approval gate: the draft lands in the admin review queue in
        // the same transaction — never a draft without its Submission.
        const review = routeThroughReview ? await this.stageScheduleForReview(tx, req, res) : null;
        return { res, keptAsFallback, review };
      }, { timeout: 15_000, maxWait: 5_000 });
    } catch (e: any) {
      if (e instanceof DisplacementUnconfirmed) {
        throw new HttpException(
          {
            code: 'SCHEDULE_DISPLACEMENT_UNCONFIRMED',
            message: 'This publish would switch off content you were not shown. Review what plays on these screens and try again.',
            displaced: e.displaced,
          },
          HttpStatus.CONFLICT,
        );
      }
      if (isLockTimeout(e)) throw scheduleTargetBusy();
      throw e;
    }
    const { res, review } = outcome;

    // After COMMIT only. Only nudge players when the new schedule is actually
    // live — drafts don't affect the running fleet.
    if (activateNow) {
      this.notifySync(tenantId);
    }

    if (routeThroughReview && review) {
      this.notifyReviewers(tenantId, review);
      // Signal the UI to message "sent for review" instead of "published."
      return { ...res, pendingReview: true, ...(playbackWarnings.length ? { playbackWarnings } : {}) };
    }

    // Absent when there is nothing to say — an unaffected publish answers
    // exactly as before.
    return playbackWarnings.length ? { ...res, playbackWarnings } : res;
  }

  /**
   * Bundle a freshly-staged draft schedule into a Submission so it lands in
   * the admin review queue. Mirrors submissions.controller.ts create(). Runs
   * inside create()'s transaction (2026-12-14): the draft, the Submission and
   * both audit rows commit together. The reviewers' notifications are sent
   * after COMMIT by `notifyReviewers`.
   */
  private async stageScheduleForReview(tx: any, req: any, schedule: any) {
    const tenantId = req.user.tenantId as string;
    const userId = req.user.userId as string;

    const admins = await tx.user.findMany({
      where: {
        tenantId,
        role: { in: [AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN] },
      },
      select: { id: true },
    });
    const reviewerIds: string[] = admins.map((a: { id: string }) => a.id);

    // A playlist sent to three screens is three schedules and ONE request.
    const { submission, joined } = await fileSubmission(tx, {
      tenantId,
      userId,
      note: null,
      reviewerIds,
      assetIds: [],
      playlistIds: schedule.playlistId ? [schedule.playlistId] : [],
      scheduleIds: [schedule.id],
    });

    // P1 (launch-sprint Day 1, 2026-07-01): the audit write is load-bearing,
    // never swallowed.
    await tx.auditLog.create({
      data: {
        tenantId,
        userId,
        // One "sent for approval" per request in the customer's activity.
        action: joined ? 'SUBMISSION_UPDATED' : 'SUBMISSION_CREATED',
        targetType: 'Submission',
        targetId: submission.id,
        details: JSON.stringify({
          via: 'content_approval_gate',
          scheduleId: schedule.id,
          playlistId: schedule.playlistId || null,
        }),
      },
    });

    return { submission, reviewerIds };
  }

  /** Best-effort, after COMMIT: tell every admin a submission awaits review. */
  private notifyReviewers(tenantId: string, review: { submission: { id: string }; reviewerIds: string[] }) {
    const { submission, reviewerIds } = review;
    for (const reviewerId of reviewerIds) {
      this.notify
        .notify({
          tenantId,
          userId: reviewerId,
          kind: 'INFO',
          title: 'New submission awaiting your review',
          body: 'A schedule was submitted for approval before it can go live.',
          link: `/reviews?id=${submission.id}`,
          dedupeKey: `sub-create-${submission.id}-${reviewerId}`,
        })
        .catch(() => {});
    }
  }

  /**
   * CC-2 (2026-06-27 launch beta) — a screen must NEVER silently go dark.
   *
   * Publishing a schedule deactivates the prior active one for the same
   * target; DELETING (or deactivating) that survivor used to leave the
   * target with ZERO active schedules → the manifest resolver
   * (screens.controller `:id/manifest`, the `isActive: true` query) returned
   * an EMPTY playlist set → the physical screen went BLANK.
   *
   * This helper runs AFTER a delete / deactivate. If the just-removed
   * schedule's EXACT target (same screenId, or same screenGroupId) now has
   * no active schedule left BUT other (inactive) schedules still exist for
   * that same target, it re-activates the next-best one — highest priority,
   * most-recent startTime as tiebreak (there is no updatedAt column on
   * Schedule). It writes a SCHEDULE_AUTO_REACTIVATED AuditLog row so the
   * fallback is forensically traceable.
   *
   * SAFETY:
   *  - Same-tenant only (the where clause is always tenant-scoped) — never
   *    auto-activate across tenants.
   *  - Same-target only (exact screenId OR exact screenGroupId match) — we
   *    deliberately do NOT promote a group schedule onto a per-screen pin or
   *    vice-versa; that cross-target precedence is the operator's call, not
   *    an automatic one. The common case the operator hits (publish A then B
   *    to the same screen, then delete B) is exactly a same-target promotion.
   *  - Idempotent: if an active schedule already covers the target, it does
   *    nothing.
   *  - Runs inside the caller's transaction (`tx`) so the delete/deactivate
   *    and the fallback commit atomically — a screen is never momentarily
   *    dark between the two writes.
   *
   * Returns the id of the schedule it re-activated, or null.
   */
  private async reactivateFallbackIfDark(
    tx: any,
    opts: {
      tenantId: string;
      userId: string | null;
      screenId: string | null;
      screenGroupId: string | null;
      removedScheduleId: string;
    },
  ): Promise<string | null> {
    // Logic extracted to the shared helper (launch-sprint Day 1 P0-1) so the
    // playlist-delete door — which hard-deletes attached schedules — runs the
    // EXACT same protection. Any new code path that removes/deactivates
    // schedules must import reactivateFallbackIfDark from ./go-dark-fallback.
    return reactivateFallbackIfDarkShared(tx, opts);
  }

  /**
   * ONE CHANGE TO A STORED RULE, BEHIND THE LOCK ON ITS SCREENS (2026-12-26; why:
   * `lockScheduleTargets`). `change` gets the rule as it is once the screens are
   * ours, and what decides (was it on, where does it play) comes from there.
   * `seen` is the row the checks before were made on: a rule that is gone by now
   * is "not found", one that plays something else or somewhere else is refused.
   * `alsoOn` is where an edit moves the rule to.
   */
  private async changeRule<T>(
    seen: Schedule,
    change: (tx: Prisma.TransactionClient, rule: Schedule) => Promise<T>,
    alsoOn: Array<Pick<Schedule, 'screenId' | 'screenGroupId'>> = [],
  ): Promise<T> {
    const { id, tenantId } = seen;
    try {
      return await this.prisma.client.$transaction(async (tx) => {
        await lockScheduleTargets(tx, { tenantId, targets: [seen, ...alsoOn], lockTimeoutMs: 5_000 });
        const rule = await tx.schedule.findFirst({ where: { id, tenantId } });
        if (!rule) throw scheduleNotFound();
        if (rule.playlistId !== seen.playlistId || rule.screenId !== seen.screenId || rule.screenGroupId !== seen.screenGroupId) {
          throw scheduleTargetBusy();
        }
        return change(tx, rule);
      }, { timeout: 15_000, maxWait: 5_000 });
    } catch (e) {
      throw isLockTimeout(e) ? scheduleTargetBusy() : e;
    }
  }

  /**
   * An Editor's draft goes live by its approval, not by its id (2026-12-26):
   * toggle and PUT put a request that was still open, or had been rejected, on
   * the wall. Editing it, leaving it off and deleting it stay possible.
   */
  private async refuseUnapprovedDraft(tx: Prisma.TransactionClient, rule: Schedule): Promise<void> {
    if (!(await unapprovedDrafts(tx, rule.tenantId, [rule.id])).length) return;
    throw new HttpException(
      {
        code: 'SCHEDULE_PENDING_REVIEW',
        message: 'This schedule was sent for review and is not approved. Decide it under Reviews, or delete it.',
      },
      HttpStatus.CONFLICT,
    );
  }

  @Put(':id')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async update(
    @Request() req: any,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(ScheduleUpdateSchema)) body: ScheduleUpdateInput,
  ) {
    const seen = await this.prisma.client.schedule.findFirst({
      where: { id, tenantId: req.user.tenantId },
    });
    if (!seen) throw scheduleNotFound();

    // P5 — same "can never run" guard as create(), evaluated against the
    // EFFECTIVE post-update state: a PUT can touch just one of
    // daysOfWeek/timeStart/timeEnd and leave the others at whatever is
    // already on the row, so validate the merge — not just this request's
    // fields — or a two-step edit slips a zero-day windowed schedule past
    // both PUTs individually.
    assertScheduleWindowIsReachable(
      resolveEffectiveScheduleWindow(body, seen),
    );

    // auth-BUG-003: same cross-tenant validation as create — when a
    // PUT body re-targets the schedule at a different screen or group
    // we must confirm the new id belongs to this tenant. A bare string
    // (with no truthy id) clears the field and is fine.
    if (body.playlistId) {
      const playlistOwned = await this.prisma.client.playlist.findFirst({
        where: { id: body.playlistId, tenantId: req.user.tenantId },
        select: { id: true },
      });
      if (!playlistOwned) {
        throw new HttpException({ code: 'SCHEDULE_PLAYLIST_NOT_FOUND', message: 'Playlist not found' }, HttpStatus.NOT_FOUND);
      }
    }
    if (body.screenId) {
      const screenOwned = await this.prisma.client.screen.findFirst({
        where: { id: body.screenId, tenantId: req.user.tenantId },
        select: { id: true },
      });
      if (!screenOwned) {
        throw new HttpException({ code: 'SCHEDULE_SCREEN_NOT_FOUND', message: 'Screen not found' }, HttpStatus.NOT_FOUND);
      }
    }
    if (body.screenGroupId) {
      const groupOwned = await this.prisma.client.screenGroup.findFirst({
        where: { id: body.screenGroupId, tenantId: req.user.tenantId },
        select: { id: true },
      });
      if (!groupOwned) {
        throw new HttpException({ code: 'SCHEDULE_SCREEN_GROUP_NOT_FOUND', message: 'Screen group not found' }, HttpStatus.NOT_FOUND);
      }
    }

    const data: any = {};
    if (body.playlistId !== undefined && body.playlistId) data.playlistId = body.playlistId;
    if (body.screenGroupId !== undefined) { data.screenGroupId = body.screenGroupId || null; data.screenId = null; }
    if (body.screenId !== undefined) { data.screenId = body.screenId || null; data.screenGroupId = null; }
    if (body.daysOfWeek !== undefined) data.daysOfWeek = body.daysOfWeek || null;
    if (body.timeStart !== undefined) data.timeStart = body.timeStart || null;
    if (body.timeEnd !== undefined) data.timeEnd = body.timeEnd || null;
    if (body.priority !== undefined) data.priority = body.priority;
    // 2026-05-05 — explicit undefined check so a caller passing null
    // can CLEAR the override (back to per-item behavior). Without the
    // explicit check `body.mutedOverride || null` would coerce false
    // to null and lose the "force unmuted" state.
    if (body.mutedOverride !== undefined) data.mutedOverride = body.mutedOverride;

    // PUT now honors isActive (admin-only endpoint), so the live/draft state
    // is no longer ONLY flippable via /toggle — that silent inconsistency
    // confused operators. We mirror /toggle's discipline exactly: when the
    // active state actually CHANGES, audit it AND (on a deactivation) run the
    // go-dark fallback, all inside one transaction so partial state and a
    // momentarily-blank screen are both impossible.
    if (body.isActive !== undefined) data.isActive = body.isActive;

    // The effective target AFTER this update — a PUT may also re-target the
    // schedule, so the fallback must reason about where it ends up living.
    const effectiveScreenId =
      data.screenId !== undefined ? data.screenId : seen.screenId;
    const effectiveScreenGroupId =
      data.screenGroupId !== undefined ? data.screenGroupId : seen.screenGroupId;

    const playbackWarnings: PlaybackGateWarning[] = [];
    const changesLiveMedia = seen.isActive && body.isActive !== false &&
      (body.playlistId !== undefined || body.screenId !== undefined || body.screenGroupId !== undefined);
    const activatesDraft = !seen.isActive && body.isActive === true;
    if ((changesLiveMedia || activatesDraft) && this.mediaPublication) {
      const needsCopy = await this.mediaPublication.prepare(req.user.tenantId,
        data.playlistId ?? seen.playlistId, effectiveScreenId, effectiveScreenGroupId, { warnings: playbackWarnings });
      if (needsCopy && changesLiveMedia) {
        throw new HttpException({ code: 'SCHEDULE_MEDIA_PREPARING',
          message: 'This edit needs a screen-sized playback copy. Publish it as a new schedule so the current content stays on screen until the copy is ready.' },
        HttpStatus.CONFLICT);
      }
      if (needsCopy) {
        data.isActive = false;
        data.pendingMedia = true;
        data.pendingMediaError = null;
      }
    }
    if (seen.pendingMedia && body.isActive === false) {
      data.pendingMedia = false;
      data.pendingMediaError = null;
    }

    const { res, schedule } = await this.changeRule(seen, async (tx, schedule) => {
      // Switched on or off by somebody else since the checks above. Only taking
      // it off needs none of them.
      if (schedule.isActive !== seen.isActive && body.isActive !== false) throw scheduleTargetBusy();
      if (activatesDraft) await this.refuseUnapprovedDraft(tx, schedule);
      const isActiveChanging = body.isActive !== undefined && body.isActive !== schedule.isActive;
      const wasOn = schedule.isActive && isOnByDate(schedule);
      // Switched on again: the newest decision, so it begins now (or on its own
      // date when that is still ahead).
      if (activatesDraft && data.isActive === true) {
        Object.assign(data, await startWhenLive(tx, {
          ...schedule, screenId: effectiveScreenId, screenGroupId: effectiveScreenGroupId,
        }));
      }
      // On, or on as soon as its copy is ready: the newer decision either way.
      if (activatesDraft && schedule.mode !== 'append') {
        await cancelWaitingPublishes(tx, asIncoming({ ...schedule, ...data }));
      }
      const updated = await tx.schedule.update({
        where: { id, tenantId: req.user.tenantId },
        data,
        include: {
          playlist: { select: { id: true, name: true } },
          screenGroup: { select: { id: true, name: true } },
          screen: { select: { id: true, name: true } },
        },
      });

      if (isActiveChanging) {
        await tx.auditLog.create({
          data: {
            tenantId: req.user.tenantId,
            userId: req.user.userId ?? null,
            action: 'SCHEDULE_TOGGLED',
            targetType: 'Schedule',
            targetId: id,
            details: JSON.stringify({
              isActive: updated.isActive,
              via: 'put',
              playlistId: updated.playlistId,
              screenId: updated.screenId,
              screenGroupId: updated.screenGroupId,
            }),
          },
        });

        // Deactivating via PUT can take a screen off the air exactly like
        // /toggle or delete — apply the same fallback.
        if (wasOn && !updated.isActive) {
          await this.reactivateFallbackIfDark(tx, {
            tenantId: req.user.tenantId,
            userId: req.user.userId ?? null,
            screenId: effectiveScreenId,
            screenGroupId: effectiveScreenGroupId,
            removedScheduleId: id,
          });
        }
      }

      return { res: updated, schedule };
    }, [{ screenId: effectiveScreenId, screenGroupId: effectiveScreenGroupId }]);

    // Everything a PUT can change OTHER than isActive — re-targeting the
    // schedule at a different screen/group, swapping its playlist, moving
    // its time window — previously left NO trail at all: the only audit row
    // this handler wrote was SCHEDULE_TOGGLED, and only when the active
    // state actually flipped. Re-pointing a live schedule at another screen
    // is precisely "who changed what is on that screen", so record the
    // before/after of every field the request actually touched. Skipped
    // when the PUT changed nothing but isActive (already audited above).
    // (`startTime` is only ever written here together with the switch-on.)
    const changedFields = Object.keys(data).filter((k) => k !== 'isActive' && k !== 'startTime');
    if (changedFields.length > 0) {
      await this.audit(req, 'SCHEDULE_UPDATED', id, {
        changedFields,
        before: Object.fromEntries(
          changedFields.map((k) => [k, (schedule as any)[k] ?? null]),
        ),
        after: Object.fromEntries(
          changedFields.map((k) => [k, (res as any)[k] ?? null]),
        ),
        isActive: res.isActive,
      });
    }

    this.notifySync(req.user.tenantId);
    return playbackWarnings.length ? { ...res, playbackWarnings } : res;
  }

  @Put(':id/toggle')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async toggle(@Request() req: any, @Param('id') id: string) {
    const seen = await this.prisma.client.schedule.findFirst({
      where: { id, tenantId: req.user.tenantId },
    });
    if (!seen) throw scheduleNotFound();

    // A pending publish's toggle cancels it; a draft going live must pass the
    // same media gate as a new publish.
    const switchesOn = !seen.isActive && !seen.pendingMedia;
    const playbackWarnings: PlaybackGateWarning[] = [];
    const needsCopy = switchesOn && this.mediaPublication
      ? await this.mediaPublication.prepare(req.user.tenantId, seen.playlistId,
          seen.screenId, seen.screenGroupId, { warnings: playbackWarnings })
      : false;

    // 2026-05-23 launch audit P1: toggling a schedule active/inactive
    // directly controls what every screen plays at a given time —
    // audit-worthy. Transactional with the update so a partial state
    // is impossible.
    const goesLive = switchesOn && !needsCopy;
    const res = await this.changeRule(seen, async (tx, schedule) => {
      const include = {
        playlist: { select: { id: true, name: true } },
        screenGroup: { select: { id: true, name: true } },
      };
      // Pressed twice, or by two people: it already is what this one asks for.
      if (switchesOn === (schedule.isActive || schedule.pendingMedia)) {
        return tx.schedule.findFirstOrThrow({ where: { id, tenantId: req.user.tenantId }, include });
      }
      if (switchesOn) await this.refuseUnapprovedDraft(tx, schedule);
      const wasOn = schedule.isActive && isOnByDate(schedule);
      // Switched on again: the newest decision, so it begins now, and no publish
      // that still waits comes on over it.
      const begins = goesLive ? await startWhenLive(tx, schedule) : {};
      if (switchesOn && schedule.mode !== 'append') {
        await cancelWaitingPublishes(tx, asIncoming(schedule));
      }
      const updated = await tx.schedule.update({
        where: { id, tenantId: req.user.tenantId },
        data: {
          isActive: goesLive,
          ...begins,
          pendingMedia: needsCopy,
          pendingMediaError: null,
        },
        include,
      });
      await tx.auditLog.create({
        data: {
          tenantId: req.user.tenantId,
          userId: req.user.id,
          action: 'SCHEDULE_TOGGLED',
          targetType: 'Schedule',
          targetId: id,
          details: JSON.stringify({
            isActive: updated.isActive,
            playlistId: schedule.playlistId,
            screenId: schedule.screenId,
            screenGroupId: schedule.screenGroupId,
          }),
        },
      });

      // CC-2: toggling a schedule OFF can take the screen off the air the
      // same way a delete can. If this deactivation left the target with no
      // active schedule, promote the next-best inactive one (same target)
      // so the screen never goes dark. A rule that only waited for its copy
      // played nothing.
      if (wasOn) {
        await this.reactivateFallbackIfDark(tx, {
          tenantId: req.user.tenantId,
          userId: req.user.userId ?? null,
          screenId: schedule.screenId,
          screenGroupId: schedule.screenGroupId,
          removedScheduleId: id,
        });
      }
      return updated;
    });
    this.notifySync(req.user.tenantId);
    return playbackWarnings.length ? { ...res, playbackWarnings } : res;
  }

  @Delete(':id')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async remove(@Request() req: any, @Param('id') id: string) {
    const seen = await this.prisma.client.schedule.findFirst({
      where: { id, tenantId: req.user.tenantId },
    });
    if (!seen) throw scheduleNotFound();

    // 2026-05-23 launch audit P1: schedule delete previously had no
    // forensic trail. Audit + delete in one transaction so partial
    // state is impossible.
    await this.changeRule(seen, async (tx, schedule) => {
      await tx.schedule.delete({ where: { id, tenantId: req.user.tenantId } });
      await tx.auditLog.create({
        data: {
          tenantId: req.user.tenantId,
          userId: req.user.id,
          action: 'SCHEDULE_DELETED',
          targetType: 'Schedule',
          targetId: id,
          details: JSON.stringify({
            playlistId: schedule.playlistId,
            screenId: schedule.screenId,
            screenGroupId: schedule.screenGroupId,
            wasActive: schedule.isActive,
          }),
        },
      });

      // CC-2: if this delete just removed the LAST active schedule for the
      // target, promote the next-best inactive one so the screen never goes
      // dark. Only matters when the deleted schedule was on: a draft, or a
      // special booked for next week, takes nothing off the air. Same
      // transaction, so the screen is never momentarily blank.
      if (schedule.isActive && isOnByDate(schedule)) {
        await this.reactivateFallbackIfDark(tx, {
          tenantId: req.user.tenantId,
          userId: req.user.userId ?? null,
          screenId: schedule.screenId,
          screenGroupId: schedule.screenGroupId,
          removedScheduleId: id,
        });
      }
    });
    this.notifySync(req.user.tenantId);
    return { deleted: true };
  }
}
