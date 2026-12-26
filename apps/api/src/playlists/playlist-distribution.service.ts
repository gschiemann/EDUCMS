import {
  Injectable,
  Logger,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { displaceCompetingActiveSchedules, lockScheduleTargets } from '../schedules/schedule-displacement';
import { MediaPublicationService } from '../schedules/media-publication.service';

/**
 * PlaylistDistributionService — Phase 2c "publish to locations".
 *
 * A parent ("Corporate") builds a playlist once and publishes it to screens
 * across its child locations. For each target child we COPY the playlist (and
 * the assets it references) down into that child's own library, then schedule
 * it on the selected screens there. Because the copy lives in the child, the
 * schedule is the child scheduling its OWN playlist — it works WITH the
 * cross-tenant guard (schedules.controller:64-88), not around it.
 *
 * Idempotent: re-publishing finds the existing copy via Playlist.sourcePlaylistId
 * and updates it in place (no duplicate playlists piling up per store).
 *
 * v1 scope: media playlists + null/system-template playlists. A custom
 * (tenant-scoped) template would dangle cross-tenant, so those are rejected with
 * a clear message (custom-template distribution is a fast-follow).
 *
 * Assets are copied as a METADATA row pointing at the same stored file (same
 * fileUrl) — no re-upload, no storage/egress duplication. Tradeoff documented:
 * the child copy references the parent's storage object.
 */
@Injectable()
export class PlaylistDistributionService {
  private readonly logger = new Logger(PlaylistDistributionService.name);
  constructor(
    private readonly prisma: PrismaService,
    /**
     * THE INVARIANT (2026-09-26): every path that makes a Schedule row active
     * goes through MediaPublicationService.prepare first. scheduleLive used
     * to create the child's rule active outright, so a 1080p screen in a
     * location was handed HQ's 4K original.
     */
    @Optional() private readonly mediaPublication?: MediaPublicationService,
  ) {}

  /** The gate, when wired (specs construct this service with stand-ins). */
  private get gate(): MediaPublicationService | null {
    return this.mediaPublication && typeof this.mediaPublication.prepare === 'function'
      ? this.mediaPublication : null;
  }

  async publishToFleet(params: {
    parentTenantId: string;
    actorUserId: string;
    sourcePlaylistId: string;
    screenIds: string[];
  }): Promise<{
    sourcePlaylistId: string;
    totalScreens: number;
    totalLocations: number;
    // NEW (2026-07-03, P1 fix): the publish is per-location transactional and
    // NEVER goes dark. These roll-ups let the UI report an HONEST partial
    // result ("published to N of M, these failed: …") instead of the old
    // blanket throw that read as total failure even when some locations went
    // live. `ok` is true only when every targeted location succeeded.
    ok: boolean;
    locationsSucceeded: number;
    locationsFailed: number;
    /** Screens playing the new content NOW (a held screen is not counted here). */
    screensScheduled: number;
    /**
     * Screens whose rule is HELD for a 1080p playback copy (2026-09-26): the
     * previous content stays on that screen and the sweep publishes the rule
     * when the copy lands. Never called "delivered".
     */
    screensPending: number;
    failures: Array<{ tenantId: string; tenantName: string; error: string }>;
    perLocation: Array<{
      tenantId: string;
      tenantName: string;
      playlistId: string;
      screensScheduled: number;
      screensPending: number;
      pendingScreenIds: string[];
      isParent: boolean;
    }>;
  }> {
    const { parentTenantId, actorUserId, sourcePlaylistId, screenIds } = params;
    const ids = Array.from(new Set((screenIds || []).filter((s) => typeof s === 'string')));
    if (ids.length === 0) {
      throw new BadRequestException('Select at least one screen to publish to.');
    }

    // 1. Source playlist must belong to the caller (parent), with its items.
    const source = await this.prisma.client.playlist.findFirst({
      where: { id: sourcePlaylistId, tenantId: parentTenantId },
      include: {
        items: { orderBy: { sequenceOrder: 'asc' } },
        template: { select: { id: true, isSystem: true } },
      },
    });
    if (!source) throw new NotFoundException('Playlist not found');
    if ((source as any).isProtected) {
      throw new BadRequestException('Emergency/protected playlists cannot be fleet-published.');
    }
    // 2. Template safety — v1 supports null/system templates only.
    if (source.templateId && source.template && !source.template.isSystem) {
      throw new BadRequestException(
        'This playlist uses a custom template. Fleet publishing currently supports media playlists and ' +
          'system-template playlists; custom-template distribution is coming next.',
      );
    }

    // 3. Targets must be the parent itself or one of its DIRECT children
    //    (parent→child authority). Anything else is rejected.
    const children = await this.prisma.client.tenant.findMany({
      where: { parentId: parentTenantId, archivedAt: null }, // never cascade fleet content into an archived location
      select: { id: true, name: true },
    });
    const parentRow = await this.prisma.client.tenant.findUnique({
      where: { id: parentTenantId },
      select: { name: true },
    });
    const allowed = new Set<string>([parentTenantId, ...children.map((c) => c.id)]);
    const nameByTenant = new Map<string, string>([
      [parentTenantId, parentRow?.name ?? 'Corporate'],
      ...children.map((c) => [c.id, c.name] as [string, string]),
    ]);

    const screens = await this.prisma.client.screen.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true, tenantId: true },
    });
    if (screens.length !== ids.length) throw new NotFoundException('One or more screens not found.');
    if (screens.some((s) => !s.tenantId || !allowed.has(s.tenantId))) {
      throw new ForbiddenException('One or more screens are not in your locations.');
    }

    const byTenant = new Map<string, typeof screens>();
    for (const s of screens) {
      const arr = byTenant.get(s.tenantId as string) ?? [];
      arr.push(s);
      byTenant.set(s.tenantId as string, arr);
    }

    // A COPY IS A PUBLISHED FILE (2026-12-26). `ensureChildAsset` makes every
    // copied file PUBLISHED at the location, so a file an Editor uploaded here
    // that still waits for review, or was rejected, went on another location's
    // screens with nobody having looked. Refused before anything is written,
    // with the same code POST /schedules answers (`refuseUnapprovedPlaylist`).
    if ([...byTenant.keys()].some((t) => t !== parentTenantId)) {
      const fileIds = [...new Set(source.items.map((i) => i.assetId).filter((v): v is string => !!v))];
      const blocked = fileIds.length
        ? await this.prisma.client.asset.findMany({
            where: { id: { in: fileIds }, tenantId: parentTenantId, status: { not: 'PUBLISHED' } },
            select: { id: true, originalName: true },
          })
        : [];
      if (blocked.length) {
        const first = blocked[0].originalName || 'A file';
        throw new ConflictException({
          code: 'PLAYLIST_FILES_NOT_APPROVED',
          message: blocked.length === 1
            ? `“${first}” in this playlist is not approved yet, so it was not sent to other locations. Approve it under Reviews, then publish.`
            : `“${first}” and ${blocked.length - 1} more in this playlist are not approved yet, so it was not sent to other locations. Approve them under Reviews, then publish.`,
          files: blocked.slice(0, 20).map((a) => ({ assetId: a.id, name: a.originalName })),
        });
      }
    }

    const perLocation: Array<{
      tenantId: string;
      tenantName: string;
      playlistId: string;
      screensScheduled: number;
      screensPending: number;
      pendingScreenIds: string[];
      isParent: boolean;
      /** Per-screen failures inside an otherwise-live location (2026-08-30). */
      screenFailures?: Array<{ screenId: string; screenName: string; error: string }>;
    }> = [];
    const failures: Array<{ tenantId: string; tenantName: string; error: string }> = [];

    // Each location is published INDEPENDENTLY. A single location failing
    // (copy error, DB hiccup) MUST NOT abort the whole publish — the
    // locations that already went live stay live, and we report an HONEST
    // partial result. The old code threw on the first error, which (a) read
    // as "Publish failed" in the UI even though earlier locations had
    // already committed live, and (b) could leave a screen dark.
    //
    // 2026-08-30 (reliability W1-10 / audit P0-7) — HONEST ATOMICITY. The
    // unit of atomicity is the SCREEN, not the location: scheduleLive wraps
    // each screen's swap in its own transaction (activate-then-deactivate,
    // never a dark window), but a location's screens are swapped in a loop.
    // The old code labeled the location "all-or-nothing" and, when screen N
    // of M failed, reported the whole location as failed while screens
    // 1..N-1 were ALREADY live on the new content — a silent partial. Now
    // each screen's outcome is tracked individually: the location reports
    // exactly which screens went live and which failed, and only a location
    // where NOTHING went live (copy failed, or every screen failed) lands
    // in the location-level failures list.
    for (const [tenantId, tScreens] of byTenant.entries()) {
      const isParent = tenantId === parentTenantId;
      const tenantName = nameByTenant.get(tenantId) ?? tenantId;
      try {
        const targetPlaylistId = isParent
          ? source.id // same tenant → schedule the source directly, no copy
          : await this.copyPlaylistIntoChild(source, tenantId, actorUserId);

        // Per-screen swap is atomic (activate the new schedule BEFORE standing
        // down the old one), so a mid-swap failure rolls THAT SCREEN back to
        // its previous working schedule — never a dark window.
        const okScreenIds: string[] = [];
        const pendingScreenIds: string[] = [];
        const screenFailures: Array<{ screenId: string; screenName: string; error: string }> = [];
        for (const sc of tScreens) {
          try {
            // Asked in the CHILD tenant, about the CHILD's copy and screen. A
            // refused copy (503) is this screen's failure, reported honestly
            // below; the location's other screens are unaffected.
            const held = this.gate ? await this.gate.prepare(tenantId, targetPlaylistId, sc.id) : false;
            await this.scheduleLive(tenantId, targetPlaylistId, sc.id, held);
            (held ? pendingScreenIds : okScreenIds).push(sc.id);
          } catch (se: any) {
            this.logger.error(
              `publishToFleet: screen ${sc.name ?? sc.id} in ${tenantName} failed: ${se?.message ?? se}`,
            );
            screenFailures.push({
              screenId: sc.id,
              screenName: (sc as any).name ?? sc.id,
              error: se?.message ?? String(se),
            });
          }
        }
        if (okScreenIds.length === 0 && pendingScreenIds.length === 0 && screenFailures.length > 0) {
          throw new Error(
            `all ${screenFailures.length} screen(s) failed (first: ${screenFailures[0].error})`,
          );
        }

        await this.audit(tenantId, actorUserId, targetPlaylistId, {
          sourcePlaylistId: source.id,
          sourceTenantId: parentTenantId,
          screenIds: okScreenIds,
          ...(pendingScreenIds.length ? { heldForPlaybackCopy: pendingScreenIds } : {}),
          ...(screenFailures.length ? { screenFailures } : {}),
          isParent,
        });

        perLocation.push({
          tenantId,
          tenantName,
          playlistId: targetPlaylistId,
          screensScheduled: okScreenIds.length,
          screensPending: pendingScreenIds.length,
          pendingScreenIds,
          isParent,
          ...(screenFailures.length ? { screenFailures } : {}),
        });
      } catch (e: any) {
        this.logger.error(
          `publishToFleet: location ${tenantName} (${tenantId}) failed: ${e?.message ?? e}`,
        );
        failures.push({ tenantId, tenantName, error: e?.message ?? String(e) });
      }
    }

    const screensScheduled = perLocation.reduce((n, l) => n + l.screensScheduled, 0);
    const screensPending = perLocation.reduce((n, l) => n + l.screensPending, 0);

    // Every targeted location failed → this genuinely IS a total failure, so
    // throw the way the caller/UI expects (nothing went live, nothing to keep).
    // A PARTIAL success returns 200 with the honest breakdown below.
    if (perLocation.length === 0 && failures.length > 0) {
      throw new BadRequestException(
        `Publish failed for all ${failures.length} location(s): ${failures
          .map((f) => `${f.tenantName} (${f.error})`)
          .join('; ')}`,
      );
    }

    return {
      sourcePlaylistId: source.id,
      totalScreens: screens.length,
      totalLocations: byTenant.size,
      ok: failures.length === 0,
      locationsSucceeded: perLocation.length,
      locationsFailed: failures.length,
      screensScheduled,
      screensPending,
      failures,
      perLocation,
    };
  }

  /** Find-or-create a child Asset mirroring a parent asset (same stored file). */
  private async ensureChildAsset(parentAsset: any, childTenantId: string, actorUserId: string): Promise<string> {
    // INTEG-02 (2026-08-04) — match on fileUrl ONLY. Never on fileHash.
    //
    // This used to prefer `{ tenantId: childTenantId, fileHash }` and fall back
    // to fileUrl. That made a corporate push resolve to whatever child-tenant
    // row happened to carry a matching hash — and `Asset.fileHash` is not
    // trustworthy enough to key on: POST /assets/complete-upload accepted the
    // hash from the request body and only checked it was 64 hex characters
    // (see INTEG-01, fixed alongside this). So anyone who could upload in a
    // CHILD tenant — CONTRIBUTOR is enough — could pre-create a row claiming
    // the hash of content the district was about to push, pointing fileUrl at
    // anything they liked. The district publishes, this lookup finds their row
    // first, and their file plays on that school's screens under the
    // district's playlist. Content substitution, no district access required.
    //
    // fileUrl is the right key and needs no trust: it is server-generated from
    // the storage path (`publicUrlForPath`), and every child row this method
    // creates copies the parent's fileUrl verbatim (below), so the find-or-
    // create round-trip still works exactly as before. What is lost is only
    // the incidental dedupe against a *separately uploaded* child asset that
    // happened to share bytes — which was never required for correctness, and
    // was precisely the substitution vector.
    // 2026-10-05 — a PDF's pages (`processingMeta.pdfPages`) are facts of the
    // FILE, so a copy carries the parent's record: ready → the copy's screens
    // get the same pages; pending → the parent's rendering completes the copy
    // too (PdfPagesService.propagateToCopies). No record → none (as before).
    const parentPdfPages =
      parentAsset?.processingMeta && typeof parentAsset.processingMeta === 'object' && !Array.isArray(parentAsset.processingMeta)
        ? (parentAsset.processingMeta as Record<string, unknown>).pdfPages
        : undefined;
    const pdfPages = parentPdfPages && typeof parentPdfPages === 'object' ? parentPdfPages : null;
    const existing = await this.prisma.client.asset.findFirst({
      where: { tenantId: childTenantId, fileUrl: parentAsset.fileUrl },
      select: { id: true, processingMeta: true },
    });
    if (existing) {
      const own = existing.processingMeta && typeof existing.processingMeta === 'object' && !Array.isArray(existing.processingMeta)
        ? (existing.processingMeta as Record<string, unknown>) : {};
      // A copy made before pages existed takes the parent's record once.
      if (pdfPages && !own.pdfPages) {
        await this.prisma.client.asset.updateMany({
          where: { id: existing.id, tenantId: childTenantId, fileUrl: parentAsset.fileUrl },
          data: { processingMeta: { ...own, pdfPages } as any },
        });
      }
      return existing.id;
    }
    const created = await this.prisma.client.asset.create({
      data: {
        tenantId: childTenantId,
        uploadedByUserId: actorUserId,
        fileUrl: parentAsset.fileUrl,
        mimeType: parentAsset.mimeType,
        status: 'PUBLISHED', // corporate-pushed content is pre-approved (PUBLISHED is the ONLY status the manifest/playback serve; 'APPROVED' was an orphan value that silently never played)
        fileSize: parentAsset.fileSize ?? null,
        originalName: parentAsset.originalName ?? null,
        fileHash: parentAsset.fileHash ?? null,
        altText: parentAsset.altText ?? null,
        ...(pdfPages ? { processingMeta: { pdfPages } as any } : {}),
      },
      select: { id: true },
    });
    return created.id;
  }

  /** Copy (or update the existing copy of) the source playlist into a child. */
  private async copyPlaylistIntoChild(source: any, childTenantId: string, actorUserId: string): Promise<string> {
    const assetIds = Array.from(new Set(source.items.map((i: any) => i.assetId).filter(Boolean)));
    // Template slides (2026-12-11): a SYSTEM template is global, so its slide
    // copies as-is (the same rule as the playlist-level `templateId` below).
    // A slide of the source tenant's own custom template is left out of the
    // copy — a location's manifest must never render another tenant's layout.
    const slideTemplateIds = Array.from(new Set(source.items.map((i: any) => i.templateId).filter(Boolean))) as string[];
    const systemSlideTemplates = new Set(
      slideTemplateIds.length
        ? (await this.prisma.client.template.findMany({
            where: { id: { in: slideTemplateIds }, isSystem: true },
            select: { id: true },
          })).map((t) => t.id)
        : [],
    );
    // Read again for THIS location, as the source's own approved files: a
    // file archived or rejected since the check at the start (the locations
    // are copied one after the other) is not copied as published, and a file
    // of another organisation never is. The location is refused, whole.
    const parentAssets = assetIds.length
      ? await this.prisma.client.asset.findMany({
          where: { id: { in: assetIds as string[] }, tenantId: source.tenantId, status: 'PUBLISHED' },
        })
      : [];
    if (parentAssets.length !== assetIds.length) {
      throw new ConflictException({
        code: 'PLAYLIST_FILES_NOT_APPROVED',
        message: 'A file in this playlist is no longer approved, so the playlist was not sent to this location. Approve it under Reviews, then publish again.',
      });
    }
    const childAssetBySource = new Map<string, string>();
    for (const a of parentAssets) {
      childAssetBySource.set(a.id, await this.ensureChildAsset(a, childTenantId, actorUserId));
    }

    const itemsData = source.items
      .filter((i: any) => (i.templateId ? systemSlideTemplates.has(i.templateId) : childAssetBySource.has(i.assetId)))
      .map((i: any) => ({
        ...(i.templateId
          ? { templateId: i.templateId as string }
          : { assetId: childAssetBySource.get(i.assetId) as string }),
        durationMs: i.durationMs,
        sequenceOrder: i.sequenceOrder,
        daysOfWeek: i.daysOfWeek ?? null,
        timeStart: i.timeStart ?? null,
        timeEnd: i.timeEnd ?? null,
        transitionType: i.transitionType ?? 'FADE',
        muted: i.muted ?? true,
      }));

    const existing = await this.prisma.client.playlist.findFirst({
      where: { tenantId: childTenantId, sourcePlaylistId: source.id },
      select: { id: true },
    });

    if (existing) {
      await this.prisma.client.$transaction([
        this.prisma.client.playlistItem.deleteMany({ where: { playlistId: existing.id } }),
        this.prisma.client.playlist.update({
          where: { id: existing.id, tenantId: childTenantId },
          data: { name: source.name, templateId: source.templateId ?? null, items: { create: itemsData } },
        }),
      ]);
      return existing.id;
    }

    const created = await this.prisma.client.playlist.create({
      data: {
        tenantId: childTenantId,
        name: source.name,
        templateId: source.templateId ?? null, // null or SYSTEM template (global) — safe cross-tenant
        sourcePlaylistId: source.id,
        createdByUserId: actorUserId,
        items: { create: itemsData },
      },
      select: { id: true },
    });
    return created.id;
  }

  /**
   * Replace-mode schedule — make this playlist live on the screen now.
   *
   * NO DARK WINDOW (2026-07-03, P1 fix): the swap is ordered activate-THEN-
   * deactivate and wrapped in a single interactive transaction, so the screen
   * always has ≥1 active schedule at every committed point:
   *   1. Remove any stale (this playlist, this screen) rows so re-publish stays
   *      idempotent — this playlist is what we're about to (re)activate, so
   *      removing its own prior rows can't leave the screen uncovered.
   *   2. CREATE the new schedule active FIRST. The screen is now covered by the
   *      new content.
   *   3. Deactivate what the screen played until now — only after the
   *      replacement is live. The same rule as a publish on that screen: its
   *      fallback playlist and anything booked for a later date stay.
   * The old code did (deactivate-all) → (delete) → (create): a failure between
   * the deactivate and the create left the screen with NO active schedule —
   * dark. The transaction also makes the whole swap all-or-nothing, so a
   * mid-swap error rolls the screen back to its PREVIOUS working schedule.
   *
   * HELD (2026-09-26, rule 16): when the screen needs a 1080p copy first, the
   * rule is created `pendingMedia` and NOT active, nothing else is stood down,
   * and the sweep runs the displacement and the SYNC when the copy lands —
   * exactly what POST /schedules does for a pending publish, stale duplicate
   * included: only this playlist's PARKED rows on the screen are collapsed, a
   * live one keeps playing until the sweep displaces it.
   */
  private async scheduleLive(tenantId: string, playlistId: string, screenId: string, held = false) {
    if (held) {
      await this.prisma.client.$transaction(async (tx) => {
        await tx.schedule.deleteMany({ where: { tenantId, playlistId, screenId, isActive: false } });
        await tx.schedule.create({
          data: {
            tenantId,
            playlistId,
            screenId,
            startTime: new Date(),
            endTime: null,
            priority: 0,
            mode: 'replace',
            isActive: false,
            pendingMedia: true,
            pendingMediaError: null,
          },
          select: { id: true },
        });
      });
      return;
    }
    await this.prisma.client.$transaction(async (tx) => {
      // 0. Same per-screen lock as POST /schedules (2026-12-14): two go-lives
      //    for one screen run one after the other, so neither misses the
      //    other's new rule in step 3 and leaves two active replacing rules.
      await lockScheduleTargets(tx, { tenantId, screenId, screenGroupId: null });
      // 1. Clear this playlist's own prior rows for this screen (idempotent
      //    re-publish). Safe because we immediately re-create it active below.
      await tx.schedule.deleteMany({ where: { tenantId, playlistId, screenId } });
      // 2. Activate the new content BEFORE standing down the old — the screen is
      //    covered at every intermediate, committed state.
      const nowMs = Date.now();
      const incoming = { startTime: new Date(nowMs), endTime: null, priority: 0, mode: 'replace' };
      const created = await tx.schedule.create({
        data: { tenantId, playlistId, screenId, ...incoming, isActive: true },
        select: { id: true },
      });
      // 3. Now stand down the previous content. Excludes the row we just created.
      await displaceCompetingActiveSchedules(tx, {
        tenantId,
        screenId,
        screenGroupId: null,
        excludeScheduleId: created.id,
        incomingPlaylistId: playlistId,
        incoming,
        nowMs,
      });
    });
  }

  private async audit(tenantId: string, userId: string, targetId: string, details: any) {
    try {
      await this.prisma.client.auditLog.create({
        data: {
          tenantId,
          userId,
          action: 'PLAYLIST_FLEET_PUBLISHED',
          targetType: 'Playlist',
          targetId,
          details: JSON.stringify(details),
        },
      });
    } catch (e: any) {
      this.logger.warn(`audit PLAYLIST_FLEET_PUBLISHED failed: ${e?.message ?? e}`);
    }
  }
}
