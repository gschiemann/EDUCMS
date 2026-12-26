/**
 * Submissions controller — Sprint 1.5 submit-for-review workflow.
 *
 * CONTRIBUTOR creates draft assets/playlists/schedules, bundles them
 * into a Submission with selected admin reviewers, and submits.
 * Reviewers see PENDING submissions, drill in to preview the bundled
 * content, then Approve or Reject (with feedback).
 *
 * Approve effects, one transaction (2026-12-26, see submission-bundle.ts):
 *   - only what the reviewer was shown: another `revision` is a 409 and
 *     nothing is written
 *   - Asset.status PENDING_APPROVAL → PUBLISHED on every bundled file, the
 *     ones inside the bundled playlists included
 *   - Schedule.isActive false → true on every bundled schedule; refused when
 *     its playlist would have nothing to show (a black screen)
 *   - Submission decided + AuditLog row
 *   After COMMIT the submitter is notified of the decision.
 *
 * Reject effects:
 *   - Submission.status → REJECTED with reviewerNote
 *   - Bundled assets stay PENDING (reviewer's note tells the
 *     contributor what to fix; they can edit + resubmit)
 *   - AuditLog row + submitter notified
 *
 * Tenant-scoped on every endpoint. RBAC:
 *   - CONTRIBUTOR can create + view own submissions
 *   - SCHOOL_ADMIN / DISTRICT_ADMIN / SUPER_ADMIN can list, view, approve, reject
 */

import { Body, Controller, Get, HttpException, HttpStatus, Optional, Param, Post, Query, Request, UseGuards } from '@nestjs/common';
import { AppRole } from '@cms/database';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RbacGuard } from '../auth/rbac.guard';
import { RequireRoles } from '../auth/roles.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ZodValidationPipe } from '../security/zod-validation.pipe';
import {
  SubmissionCreateSchema, type SubmissionCreateInput,
  SubmissionDecisionSchema, type SubmissionDecisionInput,
} from '@cms/api-types';
// Go-live displacement — shared with schedules.controller.create(). Approving a
// staged draft flips it isActive=true; it must displace the competing LIVE
// schedule for the same target exactly as a direct publish does, or the player
// interleaves the old + new playlists. (P1, 2026-07-03.)
import { displaceCompetingActiveSchedules, isLockTimeout, keepAlwaysOnAsFallback, lockScheduleTargets, startWhenLive } from '../schedules/schedule-displacement';
import { MediaPublicationService } from '../schedules/media-publication.service';
import { lockPlaylists } from './live-content-gate';
import {
  bundleRevision,
  fileSubmission,
  filesWaiting,
  fromCsv,
  playlistsWithNothingToShow,
  readSubmissionBundle,
  type BundledSchedule,
  type SubmissionBundle,
} from './submission-bundle';

/** What an approval did. The reviewer's page words it by this name. */
type ApprovalOutcome = 'LIVE' | 'AT_ITS_TIMES' | 'WAITS_FOR_VIDEO' | 'FILES_ONLY';

function approvalOutcome(started: BundledSchedule[], heldForCopy: BundledSchedule[]): ApprovalOutcome {
  const always = (s: BundledSchedule) =>
    !s.daysOfWeek && !s.timeStart && !s.timeEnd && s.startTime.getTime() <= Date.now();
  if (started.some(always)) return 'LIVE';
  if (started.length) return 'AT_ITS_TIMES';
  return heldForCopy.length ? 'WAITS_FOR_VIDEO' : 'FILES_ONLY';
}

/**
 * What the person who asked is told. "Content is now live." used to be said
 * whatever had happened, also when no screen had been given anything.
 */
const APPROVED_MESSAGE: Record<ApprovalOutcome, string> = {
  LIVE: 'Content is now live.',
  AT_ITS_TIMES: 'It plays on the screens and at the times you chose.',
  WAITS_FOR_VIDEO: 'It goes live by itself as soon as its video is ready for these screens.',
  FILES_ONLY: 'The files can be used now. Nothing was put on a screen.',
};

@Controller('api/v1/submissions')
@UseGuards(JwtAuthGuard, RbacGuard)
export class SubmissionsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notify: NotificationsService,
    @Optional() private readonly mediaPublication?: MediaPublicationService,
  ) {}

  /**
   * Create a new submission. Bundles asset/playlist/schedule ids into
   * one record, validates each id belongs to the tenant, then notifies
   * the picked reviewers.
   */
  @Post()
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN, AppRole.CONTRIBUTOR)
  async create(
    @Request() req: any,
    @Body(new ZodValidationPipe(SubmissionCreateSchema)) body: SubmissionCreateInput,
  ) {
    const tenantId = req.user.tenantId as string;
    const userId = req.user.id as string;
    const assetIds = body.assetIds || [];
    const playlistIds = body.playlistIds || [];
    const scheduleIds = body.scheduleIds || [];

    if (!assetIds.length && !playlistIds.length && !scheduleIds.length) {
      throw new HttpException({ code: 'SUBMISSION_CONTENT_REQUIRED', message: 'Submission must include at least one asset, playlist, or schedule.' }, HttpStatus.BAD_REQUEST);
    }

    // Tenant-isolation check on every referenced id. Without this, a
    // CONTRIBUTOR could pass another tenant's playlist id and the
    // reviewer panel would render it.
    if (assetIds.length) {
      const owned = await this.prisma.client.asset.count({ where: { id: { in: assetIds }, tenantId } });
      if (owned !== assetIds.length) throw new HttpException({ code: 'SUBMISSION_ASSETS_NOT_IN_TENANT', message: 'One or more assets are not in this tenant.' }, HttpStatus.FORBIDDEN);
    }
    if (playlistIds.length) {
      const owned = await this.prisma.client.playlist.count({ where: { id: { in: playlistIds }, tenantId } });
      if (owned !== playlistIds.length) throw new HttpException({ code: 'SUBMISSION_PLAYLISTS_NOT_IN_TENANT', message: 'One or more playlists are not in this tenant.' }, HttpStatus.FORBIDDEN);
    }
    if (scheduleIds.length) {
      const owned = await this.prisma.client.schedule.count({ where: { id: { in: scheduleIds }, tenantId } });
      if (owned !== scheduleIds.length) throw new HttpException({ code: 'SUBMISSION_SCHEDULES_NOT_IN_TENANT', message: 'One or more schedules are not in this tenant.' }, HttpStatus.FORBIDDEN);
    }

    // Notify-user list — must all be admins in the same tenant. Drop
    // any that don't qualify (silently — submitter doesn't need to
    // know which entries we filtered, only that the survivors got the
    // notification).
    const wantedReviewers = body.notifyUserIds || [];
    let validReviewers: string[] = [];
    if (wantedReviewers.length) {
      const admins = await this.prisma.client.user.findMany({
        where: {
          id: { in: wantedReviewers },
          tenantId,
          role: { in: [AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN] },
        },
        select: { id: true },
      });
      validReviewers = admins.map((a) => a.id);
    } else {
      // No explicit reviewer picked (e.g. the playlist wizard's Editor
      // "Send for Review" flow has no reviewer step) → notify EVERY admin in
      // the tenant so the submission can't sit unseen in the queue.
      const admins = await this.prisma.client.user.findMany({
        where: {
          tenantId,
          role: { in: [AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN] },
        },
        select: { id: true },
      });
      validReviewers = admins.map((a) => a.id);
    }

    // Joins the request the approval gate already filed for this playlist, so
    // one "Send for review" is one row in the queue (submission-bundle.ts).
    const { submission } = await this.prisma.client.$transaction(async (tx) => {
      const filed = await fileSubmission(tx, {
        tenantId,
        userId,
        note: body.note?.trim() || null,
        reviewerIds: validReviewers,
        assetIds,
        playlistIds,
        scheduleIds,
      });
      await tx.auditLog.create({
        data: {
          tenantId,
          userId,
          // The customer's activity shows one "sent for approval" per request;
          // what joined it later is in the trail only.
          action: filed.joined ? 'SUBMISSION_UPDATED' : 'SUBMISSION_CREATED',
          targetType: 'Submission',
          targetId: filed.submission.id,
          details: JSON.stringify({ assetCount: assetIds.length, playlistCount: playlistIds.length, scheduleCount: scheduleIds.length }),
        },
      });
      return filed;
    });

    // After COMMIT, not awaited: a slow notification service can't stall the
    // submit response. A reviewer already told about this request is not told
    // again (dedupeKey).
    for (const reviewerId of validReviewers) {
      this.notify.notify({
        tenantId,
        userId: reviewerId,
        kind: 'INFO',
        title: 'New submission awaiting your review',
        body: body.note?.trim() || `${assetIds.length + playlistIds.length + scheduleIds.length} item(s) submitted for approval.`,
        link: `/reviews?id=${submission.id}`,
        dedupeKey: `sub-create-${submission.id}-${reviewerId}`,
      }).catch(() => {});
    }

    return this.shape(submission);
  }

  /**
   * List submissions. Admins see PENDING by default (their queue);
   * CONTRIBUTOR sees only their own submissions regardless of status
   * (so they can track approvals/rejections from their dashboard).
   */
  @Get()
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN, AppRole.CONTRIBUTOR)
  async list(
    @Request() req: any,
    @Query('status') status?: string,
    @Query('mine') mine?: string,
  ) {
    const tenantId = req.user.tenantId as string;
    const userId = req.user.id as string;
    const role = req.user.role as string;
    const isAdmin = role === AppRole.SUPER_ADMIN || role === AppRole.DISTRICT_ADMIN || role === AppRole.SCHOOL_ADMIN;

    const onlyMine = mine === '1' || !isAdmin;
    const where: any = { tenantId };
    if (onlyMine) where.submittedById = userId;
    if (status) where.status = status.toUpperCase();
    else if (isAdmin && !onlyMine) where.status = 'PENDING';

    const rows = await this.prisma.client.submission.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      include: {
        submittedBy: { select: { id: true, email: true } },
        decidedBy:   { select: { id: true, email: true } },
      },
      take: 100,
    });
    // The queue says what is asked for, not only by whom: one more read for
    // all rows together.
    const playlistIds = [...new Set(rows.flatMap((r) => fromCsv(r.playlistIds)))];
    const playlists = playlistIds.length
      ? await this.prisma.client.playlist.findMany({
          where: { id: { in: playlistIds }, tenantId },
          select: { id: true, name: true },
        })
      : [];
    const nameOf = new Map(playlists.map((p) => [p.id, p.name] as const));
    return rows.map((r) => ({
      ...this.shape(r),
      playlistNames: fromCsv(r.playlistIds).flatMap((id) => nameOf.get(id) ?? []),
    }));
  }

  /**
   * How many submissions are waiting on a reviewer, PER SCHOOL — the number
   * a district admin's dashboard leads with (2026-08-24).
   *
   * ⚠️ MUST stay declared ABOVE `@Get(':id')`. Nest matches routes in
   * declaration order, so moving this below the param route would make
   * `:id` swallow `pending-counts` and 404 every call.
   *
   * SCOPE: the caller's own tenant plus its DIRECT, non-archived children —
   * the same asymmetric, read-only parent→child window `GET /screens/fleet`
   * opens. Children stay sealed from each other; a leaf school calling this
   * gets exactly one row, its own. Counts only — never a submission's
   * content, so the district office learns "Lincoln has 3 waiting", not
   * what is in them.
   *
   * QUERY COST: exactly TWO queries regardless of district size — one
   * findMany for the child ids, one groupBy for the counts (served by the
   * existing `@@index([tenantId, status, createdAt])`). A per-school count()
   * fan-out would be 40 queries on a connection_limit=10 pool.
   */
  @Get('pending-counts')
  // SCHOOL_ADMIN added 2026-08-31 (child-location Fleet Command): the query
  // below is already self-plus-children scoped, which for a leaf admin is
  // just their own tenant's pending counts.
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async pendingCounts(@Request() req: any) {
    const rootId = req.user.tenantId as string;
    const tenants = await this.prisma.client.tenant.findMany({
      where: { OR: [{ id: rootId }, { parentId: rootId, archivedAt: null }] },
      select: { id: true },
    });
    const tenantIds = tenants.map((t) => t.id);
    const rows = await this.prisma.client.submission.groupBy({
      by: ['tenantId'],
      where: { tenantId: { in: tenantIds }, status: 'PENDING' },
      _count: { _all: true },
    });
    const byTenant = rows.map((r: any) => ({
      tenantId: r.tenantId as string,
      pending: r._count._all as number,
    }));
    return {
      total: byTenant.reduce((n, r) => n + r.pending, 0),
      byTenant,
    };
  }

  /**
   * Drill-in — full payload with every linked asset/playlist/schedule
   * embedded, so the reviewer doesn't have to chase 6 separate API
   * calls to render the review screen.
   */
  @Get(':id')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN, AppRole.CONTRIBUTOR)
  async get(@Request() req: any, @Param('id') id: string) {
    const tenantId = req.user.tenantId as string;
    const userId = req.user.id as string;
    const role = req.user.role as string;
    const isAdmin = role === AppRole.SUPER_ADMIN || role === AppRole.DISTRICT_ADMIN || role === AppRole.SCHOOL_ADMIN;

    const sub = await this.prisma.client.submission.findFirst({
      where: { id, tenantId },
      include: {
        submittedBy: { select: { id: true, email: true } },
        decidedBy:   { select: { id: true, email: true } },
      },
    });
    if (!sub) throw new HttpException({ code: 'SUBMISSION_NOT_FOUND', message: 'Not found' }, HttpStatus.NOT_FOUND);
    if (!isAdmin && sub.submittedById !== userId) {
      throw new HttpException({ code: 'SUBMISSION_NOT_FOUND', message: 'Not found' }, HttpStatus.NOT_FOUND);
    }

    const bundle = await readSubmissionBundle(this.prisma.client, tenantId, sub);
    return {
      ...this.shape(sub),
      ...bundle,
      revision: bundleRevision(bundle),
      nothingToShowPlaylistIds: playlistsWithNothingToShow(bundle).map((p) => p.id),
    };
  }

  /** Approve a pending submission. Publishes bundled content + audits. */
  @Post(':id/approve')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async approve(@Request() req: any, @Param('id') id: string, @Body(new ZodValidationPipe(SubmissionDecisionSchema)) body: SubmissionDecisionInput) {
    return this.approveShown(req, id, body?.revision, body?.reviewerNote?.trim() || null);
  }

  /** Reject a pending submission. Records reviewer feedback + audits. */
  @Post(':id/reject')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async reject(@Request() req: any, @Param('id') id: string, @Body(new ZodValidationPipe(SubmissionDecisionSchema)) body: SubmissionDecisionInput) {
    return this.sendBack(req, id, body?.reviewerNote?.trim() || null);
  }

  // ─── private ──────────────────────────────────────────────────────

  /** The submission, still waiting for a decision — or the refusal. */
  private async waiting(client: any, tenantId: string, id: string) {
    const sub = await client.submission.findFirst({ where: { id, tenantId } });
    if (!sub) throw new HttpException({ code: 'SUBMISSION_NOT_FOUND', message: 'Not found' }, HttpStatus.NOT_FOUND);
    if (sub.status !== 'PENDING') throw new HttpException({ code: 'SUBMISSION_ALREADY_DECIDED', message: `Already ${sub.status}` }, HttpStatus.CONFLICT);
    return sub;
  }

  /**
   * Refuse an approval of anything the reviewer was not shown, and one that
   * would leave a screen black. A page opened before the update sends no
   * revision: nobody can say what it showed, so it has to be opened again.
   */
  private assertShown(bundle: SubmissionBundle, revision: string | undefined) {
    if (revision !== bundleRevision(bundle)) {
      throw new HttpException(
        { code: 'SUBMISSION_CHANGED', message: 'This request has changed since you opened it. Look at it again, then decide.' },
        HttpStatus.CONFLICT,
      );
    }
    const empty = playlistsWithNothingToShow(bundle);
    if (empty.length) {
      throw new HttpException(
        {
          code: 'SUBMISSION_NOTHING_TO_SHOW',
          message: `“${empty[0].name}” has nothing a screen can show, so approving it would leave the screen black. Reject it and say what is missing.`,
          playlists: empty.map((p) => ({ id: p.id, name: p.name })),
        },
        HttpStatus.CONFLICT,
      );
    }
  }

  /**
   * Write the decision. The WHERE is the claim: of two reviewers deciding at
   * once the second finds the row decided and writes nothing.
   */
  private async recordDecision(
    tx: any,
    req: any,
    id: string,
    decision: 'APPROVED' | 'REJECTED',
    reviewerNote: string | null,
    details: Record<string, unknown>,
  ) {
    const tenantId = req.user.tenantId as string;
    const userId = req.user.id as string;
    const claimed = await tx.submission.updateMany({
      where: { id, tenantId, status: 'PENDING' },
      data: { status: decision, reviewerNote, decidedAt: new Date(), decidedById: userId },
    });
    if (!claimed.count) {
      throw new HttpException({ code: 'SUBMISSION_ALREADY_DECIDED', message: 'Already decided' }, HttpStatus.CONFLICT);
    }
    await tx.auditLog.create({
      data: {
        tenantId,
        userId,
        action: decision === 'APPROVED' ? 'SUBMISSION_APPROVED' : 'SUBMISSION_REJECTED',
        targetType: 'Submission',
        targetId: id,
        details: JSON.stringify({ reviewerNote, ...details }),
      },
    });
    return tx.submission.findFirst({
      where: { id, tenantId },
      include: {
        submittedBy: { select: { id: true, email: true } },
        decidedBy:   { select: { id: true, email: true } },
      },
    });
  }

  /** The person who asked wants to know whether it plays, or what to fix. */
  private tellSubmitter(tenantId: string, sub: { id: string; submittedById: string }, approved: boolean, message: string) {
    this.notify
      .notify({
        tenantId,
        userId: sub.submittedById,
        kind: 'INFO',
        title: approved ? 'Your submission was approved' : 'Your submission was rejected',
        body: message,
        link: `/reviews?id=${sub.id}`,
        dedupeKey: `sub-decide-${sub.id}`,
      })
      .catch(() => {});
  }

  /** Reject: the content stays as it is, the submitter edits and sends it again. */
  private async sendBack(req: any, id: string, reviewerNote: string | null) {
    const tenantId = req.user.tenantId as string;
    const sub = await this.waiting(this.prisma.client, tenantId, id);
    const decided = await this.prisma.client.$transaction((tx) =>
      this.recordDecision(tx, req, id, 'REJECTED', reviewerNote, {
        assetCount: fromCsv(sub.assetIds).length,
        playlistCount: fromCsv(sub.playlistIds).length,
        scheduleCount: fromCsv(sub.scheduleIds).length,
      }),
    );
    this.tellSubmitter(tenantId, sub, false, reviewerNote || 'Reviewer left no feedback. Edit and resubmit when ready.');
    return this.shape(decided);
  }

  /** Approve exactly what the reviewer was shown, all of it or none of it. */
  private async approveShown(req: any, id: string, revision: string | undefined, reviewerNote: string | null) {
    const tenantId = req.user.tenantId as string;
    const sub = await this.waiting(this.prisma.client, tenantId, id);
    const shown = await readSubmissionBundle(this.prisma.client, tenantId, sub);
    this.assertShown(shown, revision);
    const shownRevision = bundleRevision(shown);

    // Outside the transaction: it may make a picture's 1080p copy.
    const heldIds = new Set<string>();
    for (const row of shown.schedules) {
      if (this.mediaPublication && await this.mediaPublication.prepare(
        tenantId, row.playlistId, row.screenId, row.screenGroupId, { approvesFiles: true },
      )) heldIds.add(row.id);
    }

    let decided: any;
    try {
      decided = await this.prisma.client.$transaction(async (tx) => {
        // Same per-screen lock as POST /schedules (2026-12-14), every target
        // of this approval in one sorted statement: a publish racing the
        // approval must not leave two active replacing rules.
        await lockScheduleTargets(tx, {
          tenantId,
          targets: shown.schedules.map((r) => ({ screenId: r.screenId, screenGroupId: r.screenGroupId })),
          lockTimeoutMs: 5_000,
        });
        // Then the playlists: an Editor's save of one of them waits here or
        // was first (then the revision below is another one). See lockPlaylists.
        await lockPlaylists(tx, tenantId, shown.playlists.map((p) => p.id));
        // Read again behind the lock: preparing took a while, and what goes
        // live is what was looked at. The request itself is locked as well: the
        // Editor's next "Send for review" joins an open request, and one that
        // joined after this read would be approved unseen. It waits here and
        // then finds the request decided (`fileSubmission` files a new one).
        await tx.$queryRaw`SELECT id FROM submissions WHERE id = ${id} AND tenant_id = ${tenantId} FOR UPDATE`;
        const current = await this.waiting(tx, tenantId, id);
        const bundle = await readSubmissionBundle(tx, tenantId, current);
        this.assertShown(bundle, shownRevision);
        const waitingFiles = filesWaiting(bundle);
        const record = await this.recordDecision(tx, req, id, 'APPROVED', reviewerNote, {
          assetCount: fromCsv(current.assetIds).length,
          playlistCount: fromCsv(current.playlistIds).length,
          scheduleCount: fromCsv(current.scheduleIds).length,
          approvedAssetIds: waitingFiles.map((a) => a.id),
        });
        if (waitingFiles.length) {
          await tx.asset.updateMany({
            where: { id: { in: waitingFiles.map((a) => a.id) }, tenantId, status: 'PENDING_APPROVAL' },
            data: { status: 'PUBLISHED' },
          });
        }
        await this.startSchedules(tx, tenantId, bundle.schedules, heldIds);
        return record;
      }, { timeout: 15_000, maxWait: 5_000 });
    } catch (e: any) {
      if (isLockTimeout(e)) {
        throw new HttpException(
          { code: 'SCHEDULE_TARGET_BUSY', message: 'Another change to these screens is being saved. Try again in a moment.' },
          HttpStatus.SERVICE_UNAVAILABLE,
        );
      }
      throw e;
    }

    const held = shown.schedules.filter((s) => heldIds.has(s.id));
    const started = shown.schedules.filter((s) => !heldIds.has(s.id));
    const outcome = approvalOutcome(started, held);
    this.tellSubmitter(tenantId, sub, true, reviewerNote || APPROVED_MESSAGE[outcome]);
    return { ...this.shape(decided), outcome };
  }

  /**
   * Approved drafts go live as a direct publish does. A bare
   * updateMany({isActive:true}) left the playlist they replace active as well,
   * and the player interleaved both (P1, 2026-07-03).
   */
  private async startSchedules(tx: any, tenantId: string, schedules: BundledSchedule[], heldIds: Set<string>) {
    // Append-mode schedules intentionally coexist, so they skip displacement
    // (mirrors create()'s `mode !== 'append'` gate). excludeScheduleId guards
    // the row itself (it's still a draft here, but be defensive about ordering).
    const nowMs = Date.now();
    for (const s of schedules) {
      if (s.mode === 'append') continue;
      const incoming = {
        daysOfWeek: s.daysOfWeek ?? null,
        timeStart: s.timeStart ?? null,
        timeEnd: s.timeEnd ?? null,
        priority: s.priority ?? 0,
        mode: s.mode,
        startTime: s.startTime ?? null,
        endTime: s.endTime ?? null,
      };
      // KEEP THE ALWAYS-ON PLAYLIST AS THE FALLBACK (2026-10-24, launch
      // QA U15) — the same default a direct publish applies: approving a
      // time-limited draft never switches off an always-on playlist on
      // those screens; it fills the hours outside the draft's window.
      // Decided now for a draft held for a playback copy too, so the
      // sweep that activates it later finds the fallback tier exempt.
      await keepAlwaysOnAsFallback(tx, {
        tenantId,
        screenId: s.screenId,
        screenGroupId: s.screenGroupId,
        incomingPlaylistId: s.playlistId,
        incoming,
        nowMs,
      });
      if (heldIds.has(s.id)) continue;
      await displaceCompetingActiveSchedules(tx, {
        tenantId,
        screenId: s.screenId,
        screenGroupId: s.screenGroupId,
        excludeScheduleId: s.id,
        incoming,
        incomingPlaylistId: s.playlistId,
        nowMs,
      });
    }
    // Only ready drafts go live. Other approved drafts become durable
    // pending publishes and the sweep activates them after encoding. What goes
    // on the air now begins now (the draft may be days old); a date still
    // ahead stays.
    const idsByStart = new Map<number, string[]>();
    for (const s of schedules) {
      if (heldIds.has(s.id)) continue;
      const begins = (await startWhenLive(tx, { ...s, tenantId }, nowMs)).startTime?.getTime() ?? 0; // 0: its own date
      idsByStart.set(begins, [...(idsByStart.get(begins) ?? []), s.id]);
    }
    for (const [begins, ids] of idsByStart) {
      await tx.schedule.updateMany({
        where: { id: { in: ids }, tenantId },
        data: { isActive: true, pendingMedia: false, pendingMediaError: null, ...(begins ? { startTime: new Date(begins) } : {}) },
      });
    }
    if (heldIds.size) await tx.schedule.updateMany({
      where: { id: { in: [...heldIds] }, tenantId },
      data: { isActive: false, pendingMedia: true, pendingMediaError: null },
    });
  }

  /** Common response shape — exposes CSV columns as arrays. */
  private shape(sub: any) {
    return {
      id: sub.id,
      tenantId: sub.tenantId,
      submittedById: sub.submittedById,
      submittedBy: sub.submittedBy,
      status: sub.status,
      note: sub.note,
      reviewerNote: sub.reviewerNote,
      notifyUserIds: fromCsv(sub.notifyUserIds),
      assetIds: fromCsv(sub.assetIds),
      playlistIds: fromCsv(sub.playlistIds),
      scheduleIds: fromCsv(sub.scheduleIds),
      decidedAt: sub.decidedAt,
      decidedById: sub.decidedById,
      decidedBy: sub.decidedBy,
      createdAt: sub.createdAt,
    };
  }
}
