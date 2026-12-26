/**
 * Publishing is an intent until every targeted decoder has a playable file.
 * A pending rule leaves the previous schedule active, then activates itself
 * from a durable database row after rendition jobs finish. The sweep also
 * resumes work after an API restart.
 */
import { HttpException, HttpStatus, Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { AppRole, type Asset, type Prisma } from '@cms/database';
import { createHash, randomUUID } from 'crypto';
import { extname } from 'path';
import { openPicture } from '../common/draw-svg';
import type sharp from '../common/sharp';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../realtime/redis.service';
import { LEASE, LeaderLeaseService, leadThisTick } from '../realtime/leader-lease.service';
import { WebsocketSignerService } from '../security/websocket-signer.service';
import { VideoTranscodeService } from '../storage/video-transcode/video-transcode.service';
import { SupabaseStorageService } from '../storage/supabase-storage.service';
import { MediaOptimizationService } from '../storage/media-optimization.service';
import {
  displaceCompetingActiveSchedules,
  keepAlwaysOnAsFallback,
  lockScheduleTargets,
  rulesDecidedSince,
  startWhenLive,
} from './schedule-displacement';
import { PlaybackGateService, type PlaybackGateWarning } from './playback-gate.service';
import { ScreenEventsService } from '../screens/events/screen-events.service';

/**
 * Where an activation door collects the video gate's warnings (step 5,
 * 2026-10-12) to return them with its response as `playbackWarnings`.
 */
export interface PrepareOptions {
  warnings?: PlaybackGateWarning[];
  /** The review approval: the playlist's waiting files are published with it. */
  approvesFiles?: boolean;
}

/**
 * A playlist whose files are all still waiting for approval (or rejected) has
 * nothing a screen may show: switching it on switches the running content off
 * and leaves the screen black (2026-12-26). An EMPTY playlist is not judged
 * here; the pages refuse it before they ask.
 */
function refuseUnapprovedPlaylist(playlist: { templateId: string | null; items: Array<{ templateId?: string | null; asset: Asset | null }> }): void {
  const files = [...new Map(fileAssetsOf(playlist.items).map((a) => [a.id, a] as const)).values()];
  const blocked = files.filter((a) => a.status && a.status !== 'PUBLISHED');
  if (!files.length || blocked.length < files.length || playlist.templateId || playlist.items.some((i) => i.templateId)) return;
  throw new HttpException(
    {
      code: 'PLAYLIST_FILES_NOT_APPROVED',
      message: 'No file in this playlist is approved yet, so the screen would stay black. Approve the files under Reviews, then publish.',
      files: blocked.slice(0, FILES_IN_BODY).map((a) => ({ assetId: a.id, name: assetDisplayName(a) })),
    },
    HttpStatus.CONFLICT,
  );
}

/**
 * The FILES of a playlist's items. A template slide (templates mixed into
 * playlists, 2026-12-11) has no asset and needs no screen-sized copy, so it is
 * skipped here — it never holds a publish back.
 */
function fileAssetsOf<T>(items: ReadonlyArray<{ asset: T | null }>): T[] {
  return items.flatMap((i) => (i.asset ? [i.asset] : []));
}

const RESOLUTION = /^\s*(\d+)\s*[x×X*]\s*(\d+)\s*$/;

function isSmallScreen(resolution: string | null | undefined): boolean {
  const match = RESOLUTION.exec(resolution ?? '');
  return !!match && Math.max(Number(match[1]), Number(match[2])) <= 1920 &&
    Math.min(Number(match[1]), Number(match[2])) <= 1080;
}

function primarySize(asset: Pick<Asset, 'processingMeta'>): { width: number; height: number } | null {
  const meta = asset.processingMeta as Record<string, any> | null;
  const dims = meta?.processedDimensions ?? meta?.originalDimensions;
  const width = Number(dims?.w ?? meta?.probe?.codedWidth);
  const height = Number(dims?.h ?? meta?.probe?.codedHeight);
  return Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0
    ? { width, height } : null;
}

/** An unknown video size is prepared first; it must never silently claim fit. */
export function needs1080VideoCopy(asset: Pick<Asset, 'mimeType' | 'processingMeta'>, resolution: string | null | undefined): boolean {
  if (!isSmallScreen(resolution) || !asset.mimeType?.startsWith('video/')) return false;
  const size = primarySize(asset);
  if (size && Math.max(size.width, size.height) <= 1920 && Math.min(size.width, size.height) <= 1080) return false;
  const meta = asset.processingMeta as Record<string, any> | null;
  const rendition = meta?.renditions?.['1080p'];
  return !(typeof rendition?.url === 'string' && /^https:\/\//.test(rendition.url) &&
    typeof rendition?.sha256 === 'string' && /^[0-9a-f]{64}$/.test(rendition.sha256) &&
    Number.isSafeInteger(rendition.size) && rendition.size > 0);
}

export function needs1080ImageCopy(asset: Pick<Asset, 'mimeType' | 'processingMeta'>, resolution: string | null | undefined): boolean {
  if (!isSmallScreen(resolution) || !['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(asset.mimeType?.toLowerCase() ?? '')) return false;
  const size = primarySize(asset);
  if (size && Math.max(size.width, size.height) <= 1920 && Math.min(size.width, size.height) <= 1080) return false;
  const rendition = (asset.processingMeta as Record<string, any> | null)?.renditions?.['1080p'];
  return !(typeof rendition?.url === 'string' && /^https:\/\//.test(rendition.url) &&
    typeof rendition?.sha256 === 'string' && /^[0-9a-f]{64}$/.test(rendition.sha256) &&
    Number.isSafeInteger(rendition.size) && rendition.size > 0);
}

/**
 * The facts about a FILE that decide what a screen may play: its size and its
 * 1080p copy. A fleet copy (PlaylistDistributionService.ensureChildAsset) is a
 * row in the child location that serves the source location's file — same
 * `fileUrl`, no re-upload — so these facts belong to the file, not the row,
 * and the copy may adopt them from the row that owns the file. Nothing else
 * crosses: no poster, no remux history, no grading the child did not run.
 */
export function playbackFacts(meta: unknown): Record<string, unknown> | null {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return null;
  const m = meta as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of ['originalDimensions', 'processedDimensions', 'probe'] as const) {
    if (m[key] && typeof m[key] === 'object') out[key] = m[key];
  }
  const rendition = (m.renditions as Record<string, unknown> | undefined)?.['1080p'];
  if (rendition && typeof rendition === 'object') out.renditions = { '1080p': rendition };
  return Object.keys(out).length ? out : null;
}

/** A rule an activation door is about to switch on. */
export interface RuleTarget {
  id: string;
  screenId: string | null;
  screenGroupId: string | null;
}

// ── naming the files a publish cannot prepare (2026-10-05) ──────────────────
//
// One file a 1080p screen could not get a copy of used to refuse the WHOLE
// publish with "The 1080p image copy could not be prepared … please retry
// publishing" — naming nothing, and retrying could never help (media beta test
// 2026-10-04, img-findings ANSWER 1: two non-pictures blocked 86 good ones). Now
// every file is examined, the refusal names each one by the name the operator
// sees, says what to do, and carries the asset ids (`files`).

/** One file a publish could not prepare for its 1080p screens. */
export interface PlaybackCopyFailure {
  assetId: string;
  /** The name the operator sees in the Media Library. */
  name: string;
}

/** The audit action that records which files a held publish failed on (GET /schedules reads it back). */
export const SCHEDULE_MEDIA_COPY_FAILED = 'SCHEDULE_MEDIA_COPY_FAILED';

/** What the operator calls a file: its upload name, else the last part of its URL, else its id. */
export function assetDisplayName(asset: { id: string; originalName?: string | null; fileUrl?: string | null }): string {
  const own = (asset.originalName || '').replace(/\s+/g, ' ').trim();
  if (own) return own;
  try {
    const last = decodeURIComponent(new URL(asset.fileUrl || '').pathname.split('/').pop() || '')
      .replace(/\s+/g, ' ')
      .trim();
    if (last) return last;
  } catch {
    /* not a URL */
  }
  return asset.id;
}

const NAMES_SHOWN = 5;
const NAME_CHARS = 80;

/** `“a.jpg”, “b.png” and 3 more` — at most five names, each cut at 80 characters. */
export function quoteFileNames(names: string[]): string {
  const quoted = names.slice(0, NAMES_SHOWN).map((n) => {
    const one = n.replace(/\s+/g, ' ').trim();
    return `“${one.length > NAME_CHARS ? `${one.slice(0, NAME_CHARS - 1)}…` : one}”`;
  });
  const rest = names.length - quoted.length;
  return rest > 0 ? `${quoted.join(', ')} and ${rest} more` : quoted.join(', ');
}

/**
 * The words a refused publish says. `unusable`: the file itself cannot be
 * prepared — it must be removed or replaced. `retry`: the copy could not be made
 * just now (storage, the job queue) — publishing again can work. English here;
 * the dashboard translates from the `files` it is sent.
 */
export function playbackCopyFailureMessage(names: string[], kind: 'unusable' | 'retry'): string {
  const files = quoteFileNames(names);
  const many = names.length > 1;
  if (kind === 'retry') {
    return `The 1080p ${many ? 'copies' : 'copy'} of ${files} couldn't be made just now. ` +
      'The previous content stays on screen — publish again in a minute.';
  }
  return many
    ? `These files can't be prepared for 1080p screens: ${files}. Remove or replace them, then publish again. The previous content stays on screen.`
    : `${files} can't be prepared for 1080p screens. Remove or replace it, then publish again. The previous content stays on screen.`;
}

/** At most this many files ride in one refusal body (a message names five; the ids are all here up to this). */
const FILES_IN_BODY = 100;

/** The files a SCHEDULE_MEDIA_COPY_FAILED audit row recorded; null when it holds none. Never throws. */
export function failedPublicationFiles(details: string | null | undefined): PlaybackCopyFailure[] | null {
  try {
    const parsed: unknown = JSON.parse(details || '');
    const files = parsed && typeof parsed === 'object' ? (parsed as { files?: unknown }).files : null;
    if (!Array.isArray(files)) return null;
    const out: PlaybackCopyFailure[] = [];
    for (const f of files) {
      const rec = f && typeof f === 'object' ? (f as Record<string, unknown>) : {};
      if (typeof rec.assetId === 'string' && typeof rec.name === 'string') out.push({ assetId: rec.assetId, name: rec.name });
    }
    return out.length ? out : null;
  } catch {
    return null;
  }
}

/**
 * The refusal for a publish with files that cannot get their 1080p copy. Files
 * that are unusable are what the operator must act on, so they are named when
 * any exist (422); a refusal made only of "not just now" failures is a 503.
 */
export function playbackCopyRefusal(
  code: 'IMAGE_PLAYBACK_COPY_FAILED' | 'VIDEO_PLAYBACK_COPY_QUEUE_FAILED',
  failures: Array<PlaybackCopyFailure & { retryable: boolean }>,
): HttpException {
  const unusable = failures.filter((f) => !f.retryable);
  const named = unusable.length ? unusable : failures;
  const retryable = unusable.length === 0;
  return new HttpException(
    {
      code,
      message: playbackCopyFailureMessage(named.map((f) => f.name), retryable ? 'retry' : 'unusable'),
      files: named.slice(0, FILES_IN_BODY).map(({ assetId, name }) => ({ assetId, name })),
      retryable,
    },
    retryable ? HttpStatus.SERVICE_UNAVAILABLE : HttpStatus.UNPROCESSABLE_ENTITY,
  );
}

/** Why one picture's 1080p copy could not be made, and whether publishing again can help. */
class ImageCopyError extends Error {
  constructor(message: string, readonly retryable: boolean) {
    super(message);
    this.name = 'ImageCopyError';
  }
}

@Injectable()
export class MediaPublicationService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MediaPublicationService.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private sweeping = false;
  private lastLegacyBackfillAt = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jobs: VideoTranscodeService,
    private readonly redis: RedisService,
    private readonly signer: WebsocketSignerService,
    private readonly storage: SupabaseStorageService,
    private readonly mediaOpt: MediaOptimizationService,
    @Optional() private readonly lease?: LeaderLeaseService,
    // Video guarantee step 5 (2026-10-12): the publish-time video gate.
    // Optional so every existing construction keeps today's behaviour.
    @Optional() private readonly gate?: PlaybackGateService,
    // Interruption ledger (2026-10-18): the rendition REFRESH_WEB below.
    @Optional() private readonly ledger?: ScreenEventsService,
  ) {}

  /**
   * The video gate for one activation (VIDEO_PLAYBACK_GATE, default `off`).
   * Runs BEFORE any copy is queued so an `enforce` refusal writes nothing.
   * Warnings land in `opts.warnings`; a file that may stutter on a big screen
   * and has no 1080p copy yet gets one queued (the publish never waits for it —
   * it is what the closed loop switches to if the screen proves it stutters).
   */
  private async runPlaybackGate(tenantId: string, playlistId: string, screenId: string | null | undefined, groupId: string | null | undefined, opts?: PrepareOptions): Promise<void> {
    if (!this.gate) return;
    const result = await this.gate.evaluate(tenantId, playlistId, screenId ?? null, groupId ?? null);
    if (opts?.warnings) {
      for (const w of result.warnings) {
        if (!opts.warnings.some((x) => x.assetId === w.assetId && x.code === w.code && x.reason === w.reason)) opts.warnings.push(w);
        else {
          const existing = opts.warnings.find((x) => x.assetId === w.assetId && x.code === w.code && x.reason === w.reason)!;
          for (const sc of w.screens) if (!existing.screens.some((e) => e.id === sc.id)) existing.screens.push(sc);
        }
      }
    }
    for (const c of result.copyWanted) {
      try {
        await this.jobs.enqueueForRendition({ tenantId, assetId: c.id, sourceUrl: c.fileUrl, sourceBytes: c.fileSize });
      } catch (err) {
        this.logger.warn(`[video-gate] could not queue a 1080p copy of ${c.id}: ${(err as Error).message}`);
      }
    }
  }

  /**
   * The tenant whose folder holds this file: every server-generated upload
   * path starts with the uploading tenant's id, and a fleet copy points at the
   * SOURCE tenant's path verbatim. Null for anything that is not our storage.
   */
  private fileOwner(fileUrl: string): { path: string; owner: string } | null {
    const path = this.storage.extractPath(fileUrl);
    const owner = path?.split('/')[0];
    return path && owner ? { path, owner } : null;
  }

  /**
   * A fleet copy adopts the file owner's playback facts (`playbackFacts`) before
   * anything is queued for it. Without this a copy of a 1080p video reads as
   * "unknown size", is sent to an encoder that rightly answers `already-optimal`
   * with no copy to make, and the rule is stamped failed; and a copy of a 4K
   * video whose owner already carries a 1080p rendition would be encoded a
   * second time per location. Owner → copy only, guarded by the copy's own
   * fileUrl; a copy's metadata is never written back to the owner.
   */
  private async adoptOwnerPlaybackFacts(tenantId: string, asset: Asset): Promise<Asset> {
    const file = this.fileOwner(asset.fileUrl);
    if (!file || file.owner === tenantId) return asset;
    const source = await this.prisma.client.asset.findFirst({
      where: { tenantId: file.owner, fileUrl: asset.fileUrl },
      select: { processingMeta: true },
    });
    const facts = playbackFacts(source?.processingMeta);
    if (!facts) return asset;
    const own = asset.processingMeta && typeof asset.processingMeta === 'object' && !Array.isArray(asset.processingMeta)
      ? asset.processingMeta as Record<string, unknown> : {};
    const merged = { ...own, ...facts };
    const updated = await this.prisma.client.asset.updateMany({
      where: { id: asset.id, tenantId, fileUrl: asset.fileUrl },
      data: { processingMeta: merged as Prisma.InputJsonObject },
    });
    return updated.count ? { ...asset, processingMeta: merged as Prisma.JsonValue } : asset;
  }

  private async ensureImageCopy(tenantId: string, asset: Asset): Promise<void> {
    const file = this.fileOwner(asset.fileUrl);
    if (!file || this.storage.publicUrlForPath(file.path) !== asset.fileUrl) {
      throw new ImageCopyError('This image cannot be optimized for the selected screen. Publishing was not started.', false);
    }
    if (file.owner !== tenantId) {
      // A file outside this tenant's folder is readable here ONLY when it is a
      // fleet copy: the owner's own row must still serve exactly this URL
      // (that is how ensureChildAsset built the copy). The 1080p copy is then
      // written under THIS tenant's folder, never the owner's.
      const shared = await this.prisma.client.asset.findFirst({
        where: { tenantId: file.owner, fileUrl: asset.fileUrl },
        select: { id: true },
      });
      if (!shared) throw new ImageCopyError('This image cannot be optimized for the selected screen. Publishing was not started.', false);
    }
    const path = file.path;
    const source = await this.storage.download(path);
    if (!source) throw new ImageCopyError('The image could not be downloaded for optimization. Publishing was not started.', true);
    let actual: sharp.Metadata;
    try {
      actual = (await openPicture(source)).meta;
    } catch (err) {
      // The bytes are not a picture sharp can read (text, HTML, a video under a
      // picture's name): the same bytes fail the same way on every retry.
      throw new ImageCopyError(`Not a readable image: ${(err as Error).message}`, false);
    }
    if (actual.width && actual.height && Math.max(actual.width, actual.height) <= 1920 &&
        Math.min(actual.width, actual.height) <= 1080) return;
    const result = await this.mediaOpt.optimizeImageForUpload(source, asset.mimeType, extname(path), 1920, 1080);
    if (!result.optimized || !result.processedDimensions ||
        Math.max(result.processedDimensions.w, result.processedDimensions.h) > 1920 ||
        Math.min(result.processedDimensions.w, result.processedDimensions.h) > 1080) {
      throw new ImageCopyError(
        `The 1080p image copy could not be prepared${result.decodeFailure ? ` (${result.decodeFailure})` : ''}. Publishing was not started.`,
        false,
      );
    }
    const outputPath = `${tenantId}/optimized/renditions/${randomUUID()}${result.ext}`;
    const sha256 = createHash('sha256').update(result.buffer).digest('hex');
    try {
      await this.storage.upload(outputPath, result.buffer, result.mimeType);
      const rendition = {
        url: this.storage.publicUrlForPath(outputPath), sha256, size: result.buffer.length,
        width: result.processedDimensions.w, height: result.processedDimensions.h,
      };
      await this.prisma.client.$transaction(async (tx) => {
        const updated = await tx.asset.updateMany({
          where: { id: asset.id, tenantId, fileUrl: asset.fileUrl,
            playlistItems: { none: { playlist: { isProtected: true } } } },
          data: { processingMeta: {
            ...(asset.processingMeta && typeof asset.processingMeta === 'object' && !Array.isArray(asset.processingMeta)
              ? asset.processingMeta as Record<string, any> : {}),
            renditions: { ...((asset.processingMeta as Record<string, any> | null)?.renditions ?? {}), '1080p': rendition },
          } as Prisma.InputJsonObject },
        });
        // Count 0: the row changed meanwhile, or the picture is also in a
        // protected (emergency) playlist, which never gets a copy — removing
        // or replacing it is the way forward either way.
        if (!updated.count) throw new ImageCopyError('The image changed during optimization. Publishing was not started.', false);
        await tx.auditLog.create({ data: {
          tenantId, userId: null, action: 'IMAGE_PLAYBACK_RENDITION_CREATED',
          targetType: 'Asset', targetId: asset.id,
          details: JSON.stringify({ size: rendition.size, width: rendition.width, height: rendition.height }),
        } });
      });
    } catch (error) {
      await this.storage.delete(outputPath).catch(() => undefined);
      throw error;
    }
  }

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.sweep(), 15_000);
    this.timer.unref?.();
    void this.sweep();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** A finished rendition should reach an already-playing legacy schedule now, not at the next 15-minute scan. */
  renditionReady(): void {
    this.lastLegacyBackfillAt = 0;
    void this.sweep();
  }

  /** Queue only the assets that selected screens cannot decode at native size. */
  async prepare(tenantId: string, playlistId: string, screenId?: string | null, groupId?: string | null, opts?: PrepareOptions): Promise<boolean> {
    await this.runPlaybackGate(tenantId, playlistId, screenId, groupId, opts);
    const [playlist, screens] = await Promise.all([
      this.prisma.client.playlist.findFirst({
        where: { id: playlistId, tenantId },
        include: { items: { include: { asset: true } } },
      }),
      this.prisma.client.screen.findMany({
        where: { tenantId, OR: [
          ...(screenId ? [{ id: screenId }] : []),
          ...(groupId ? [{ screenGroupId: groupId }] : []),
        ] },
        select: { resolution: true },
      }),
    ]);
    if (playlist && !opts?.approvesFiles) refuseUnapprovedPlaylist(playlist);
    if (!playlist || screens.length === 0) return false;
    const needsImage = (asset: Asset) => screens.some((screen) => needs1080ImageCopy(asset, screen.resolution));
    const needsVideo = (asset: Asset) => screens.some((screen) => needs1080VideoCopy(asset, screen.resolution));
    // Each asset once, however many times the playlist repeats it.
    const assets = new Map(fileAssetsOf(playlist.items).map((a) => [a.id, a] as const));
    const waiting: Asset[] = [];
    // EVERY picture is examined (2026-10-05): the first failure used to end the
    // publish, unnamed, and the files after it were never looked at.
    const imageFailures: Array<PlaybackCopyFailure & { retryable: boolean }> = [];
    for (let asset of assets.values()) {
      if (!needsImage(asset) && !needsVideo(asset)) continue;
      asset = await this.adoptOwnerPlaybackFacts(tenantId, asset);
      if (needsImage(asset)) {
        try {
          await this.ensureImageCopy(tenantId, asset);
        } catch (error) {
          const retryable = error instanceof ImageCopyError ? error.retryable : true;
          this.logger.warn(
            `Image playback preparation failed for ${asset.id} (${retryable ? 'may work on a retry' : 'the file itself'}): ${(error as Error).message}`,
          );
          imageFailures.push({ assetId: asset.id, name: assetDisplayName(asset), retryable });
          continue;
        }
      }
      if (needsVideo(asset)) waiting.push(asset);
    }
    // Refused before anything is queued: the caller creates no schedule row and
    // the previous content stays on screen.
    if (imageFailures.length) throw playbackCopyRefusal('IMAGE_PLAYBACK_COPY_FAILED', imageFailures);
    const queueFailures: Array<PlaybackCopyFailure & { retryable: boolean }> = [];
    for (const asset of waiting) {
      const queued = await this.jobs.enqueueForRendition({
        tenantId, assetId: asset.id, sourceUrl: asset.fileUrl, sourceBytes: asset.fileSize,
      });
      if (!queued) queueFailures.push({ assetId: asset.id, name: assetDisplayName(asset), retryable: true });
    }
    if (queueFailures.length) throw playbackCopyRefusal('VIDEO_PLAYBACK_COPY_QUEUE_FAILED', queueFailures);
    return waiting.length > 0;
  }

  /**
   * The rules an activation door is about to switch on, answered one by one:
   * the ids that must wait for a playback copy. Every path that makes a
   * Schedule row active goes through this (or `prepare`) first — the
   * "Play everywhere" button, the per-screen switch and the fleet publish
   * used to switch rules straight on, which is how a paused 1080p screen was
   * handed the 4K original again (2026-09-26).
   */
  async prepareRules(tenantId: string, playlistId: string, rules: RuleTarget[], opts?: PrepareOptions): Promise<Set<string>> {
    const waiting = new Set<string>();
    for (const rule of rules) {
      if (await this.prepare(tenantId, playlistId, rule.screenId, rule.screenGroupId, opts)) waiting.add(rule.id);
    }
    return waiting;
  }

  /**
   * When was this held publish decided, and was the answer "Replace
   * everything"? The rule itself does not say; the audit trail does. What was
   * published while its copy was being made is the newer decision, and without
   * that answer an always-on playlist is kept as the fallback, as it would be
   * for a publish that goes live at once.
   *
   * An Editor's draft is decided by its approval, and the reviewer is not shown
   * the Editor's answer: it does not count, here as in the approval itself
   * (submissions.controller.ts). Without a trail the publish counts as decided
   * now.
   */
  private async decisionOf(
    tx: any,
    rule: { id: string; tenantId: string; playlistId: string },
    nowMs: number,
  ): Promise<{ decidedMs: number; replaceEverything: boolean }> {
    const { tenantId } = rule;
    const made = await tx.auditLog.findFirst({
      where: { tenantId, action: 'SCHEDULE_CREATED', targetId: rule.id },
      select: { details: true, createdAt: true, user: { select: { role: true } } },
    });
    const byEditor = made?.user?.role === AppRole.CONTRIBUTOR;
    const approval = byEditor
      ? await tx.submission.findFirst({
          where: { tenantId, status: 'APPROVED', scheduleIds: { contains: rule.id } },
          orderBy: { decidedAt: 'desc' },
          select: { decidedAt: true },
        })
      : { decidedAt: made?.createdAt };
    // Stopped and switched on again since: by its id, or with its playlist.
    const again = await tx.auditLog.findFirst({
      where: { tenantId, OR: [
        { action: 'SCHEDULE_TOGGLED', targetId: rule.id },
        { action: { in: ['PLAYLIST_SCHEDULES_TOGGLED', 'PLAYLIST_SCREEN_TOGGLED'] }, targetId: rule.playlistId },
      ] },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });
    const moments = [approval?.decidedAt, again?.createdAt].flatMap((at) => (at ? [new Date(at).getTime()] : []));
    let replaceEverything = false;
    try {
      replaceEverything = !byEditor && JSON.parse(made?.details || '{}')?.replaceAlwaysOn === true;
    } catch {
      /* an unreadable row is no such answer */
    }
    return { decidedMs: moments.length ? Math.min(nowMs, Math.max(...moments)) : nowMs, replaceEverything };
  }

  /**
   * A held publish whose copies are ready goes live, as if it had done so the
   * moment it was decided: it replaces what the screen showed then, and what
   * was published since stays and goes first (2026-12-26). True when it is on.
   */
  private async goLive(
    seen: { id: string; tenantId: string; playlistId: string; screenId: string | null; screenGroupId: string | null },
  ): Promise<boolean> {
    const { id, tenantId, playlistId, screenId, screenGroupId } = seen;
    return this.prisma.client.$transaction(async (tx) => {
      // Same per-screen lock as POST /schedules (2026-12-14): a publish
      // racing this activation must not leave two active replacing rules.
      await lockScheduleTargets(tx, { tenantId, screenId, screenGroupId, lockTimeoutMs: 5_000 });
      // The lock and the check of the copies were for this playlist on this
      // target. Moved or cancelled while we waited: the next round decides.
      const claim = await tx.schedule.updateMany({
        where: { id, tenantId, playlistId, screenId, screenGroupId, pendingMedia: true, isActive: false },
        data: { pendingMedia: false, pendingMediaError: null },
      });
      if (!claim.count) return false;
      // Its hours and dates as they are now, not as the round first saw them.
      const rule = await tx.schedule.findFirst({ where: { id, tenantId } });
      if (!rule) return false;
      const nowMs = Date.now();
      const { decidedMs, replaceEverything } = await this.decisionOf(tx, rule, nowMs);
      const newerRuleIds = await rulesDecidedSince(tx, { tenantId, screenId, screenGroupId, sinceMs: decidedMs, nowMs });
      if (rule.mode !== 'append') {
        // What the publish itself would do if it went live now, the
        // operator's "Replace everything" included.
        const target = { tenantId, screenId, screenGroupId, incomingPlaylistId: playlistId, incoming: rule, newerRuleIds, nowMs };
        if (!replaceEverything) await keepAlwaysOnAsFallback(tx, target);
        await displaceCompetingActiveSchedules(tx, { ...target, replaceEverything });
      }
      await tx.schedule.update({
        where: { id, tenantId },
        data: { isActive: true, ...(await startWhenLive(tx, rule, decidedMs, newerRuleIds)) },
      });
      await tx.auditLog.create({
        data: {
          tenantId,
          userId: null,
          action: 'SCHEDULE_MEDIA_READY_PUBLISHED',
          targetType: 'Schedule',
          targetId: id,
          details: JSON.stringify({ playlistId, screenId, screenGroupId }),
        },
      });
      return true;
    }, { timeout: 15_000, maxWait: 5_000 });
  }

  /**
   * A held publish whose copy cannot be made: stamp the rule with words that
   * NAME the files and say what to do (the dashboard shows them on the rule),
   * and record the files — ids and names — in the audit log, which GET
   * /schedules reads back as `pendingMediaFiles` so the page can say it in the
   * operator's language. The stamp is guarded (only a held, unstamped rule);
   * the audit row follows only a stamp that landed.
   */
  private async stampCopyFailure(
    rule: { id: string; tenantId: string; playlistId: string; screenId: string | null; screenGroupId: string | null },
    files: Array<PlaybackCopyFailure & { job: { status: string | null; reason: string | null } }>,
  ): Promise<void> {
    const stamped = await this.prisma.client.schedule.updateMany({
      where: { id: rule.id, tenantId: rule.tenantId, pendingMedia: true, pendingMediaError: null },
      data: { pendingMediaError: playbackCopyFailureMessage(files.map((f) => f.name), 'unusable') },
    });
    if (!stamped.count) return;
    try {
      await this.prisma.client.auditLog.create({
        data: {
          tenantId: rule.tenantId,
          userId: null,
          action: SCHEDULE_MEDIA_COPY_FAILED,
          targetType: 'Schedule',
          targetId: rule.id,
          details: JSON.stringify({
            playlistId: rule.playlistId,
            screenId: rule.screenId,
            screenGroupId: rule.screenGroupId,
            files: files.slice(0, FILES_IN_BODY),
          }),
        },
      });
    } catch (err) {
      // The named words are already on the rule; the page then shows them as sent.
      this.logger.warn(`Could not record the files of failed publication ${rule.id}: ${(err as Error).message}`);
    }
  }

  /** Recheck every item and target; never activate on a failed/incomplete copy. */
  async sweep(): Promise<void> {
    if (this.sweeping) return;
    this.sweeping = true;
    try {
      // Multi-replica (2026-09-26): one sweeper. Every write below is
      // claim-guarded (updateMany on pendingMedia / pendingRefreshAt), so a
      // second replica would be safe but wasteful — it would scan the same
      // rows every 15 s and re-queue the same rendition jobs. A replica that
      // cannot reach Redis leads, degraded, per the standing rule.
      const lease = await leadThisTick(this.lease, LEASE.MEDIA_PUBLICATION_SWEEP);
      if (!lease.leader) return;
      // A row already stamped with an error is inert: only a fresh publish (a
      // new row) may go live for that playlist. Re-selecting stamped rows every
      // tick let 50 platform-wide failures crowd every newer rule out of this
      // `take` forever (review finding P1-6), and a stale row that activated
      // months later would displace whatever the operator published since.
      const pending = await this.prisma.client.schedule.findMany({
        where: { pendingMedia: true, isActive: false, pendingMediaError: null },
        take: 50,
        orderBy: { startTime: 'asc' },
        include: {
          playlist: { include: { items: { include: { asset: true } } } },
          screen: { select: { resolution: true } },
          screenGroup: { include: { screens: { select: { resolution: true } } } },
        },
      });
      for (const rule of pending) {
        const targetResolutions = rule.screen
          ? [rule.screen.resolution] : rule.screenGroup?.screens.map((s) => s.resolution) ?? [];
        const waiting = [...new Map(fileAssetsOf(rule.playlist.items).map((a) => [a.id, a] as const)).values()]
          .filter((asset) => targetResolutions.some((r) => needs1080VideoCopy(asset, r)));
        if (waiting.length) {
          const jobs = await this.prisma.client.videoTranscodeJob.findMany({
            where: { tenantId: rule.tenantId, assetId: { in: waiting.map((asset) => asset.id) } },
            select: { assetId: true, status: true, reason: true },
          });
          const jobOf = new Map(jobs.map((job) => [job.assetId, job] as const));
          // EVERY file whose copy job ended without a copy is named (2026-10-05)
          // — the stamp used to say "A playback copy could not be prepared",
          // naming nothing, on the first one it found.
          const failed = waiting.filter((asset) => ['failed', 'skipped', 'done'].includes(jobOf.get(asset.id)?.status ?? ''));
          if (failed.length && !rule.pendingMediaError) {
            await this.stampCopyFailure(rule, failed.map((asset) => ({
              assetId: asset.id,
              name: assetDisplayName(asset),
              job: { status: jobOf.get(asset.id)?.status ?? null, reason: jobOf.get(asset.id)?.reason ?? null },
            })));
          }
          continue;
        }
        try {
          if (!(await this.goLive(rule))) continue;
          const signed = this.signer.signMessage('SYNC', { source: 'media_ready' });
          await this.redis.publish(`tenant:${rule.tenantId}`, signed);
        } catch (error) {
          // One screen that is busy must not keep every other publish waiting.
          this.logger.warn(`Held publish ${rule.id} did not go live this round: ${(error as Error).message}`);
        }
      }
      if (Date.now() - this.lastLegacyBackfillAt < 15 * 60_000) return;
      this.lastLegacyBackfillAt = Date.now();
      // An older live schedule may predate renditions. Queue its playback
      // copy without interrupting the current content; the manifest switches
      // URL as soon as the rendition is ready.
      const active = await this.prisma.client.schedule.findMany({
        where: { isActive: true, pendingMedia: false },
        take: 100,
        orderBy: { startTime: 'desc' },
        include: {
          playlist: { include: { items: { include: { asset: true } } } },
          screen: { select: { id: true, resolution: true, lastVideoReport: true, lastVideoReportAt: true, pendingRefreshAt: true } },
          screenGroup: { include: { screens: { select: { id: true, resolution: true, lastVideoReport: true, lastVideoReportAt: true, pendingRefreshAt: true } } } },
        },
      });
      for (const rule of active) {
        const targets = rule.screen ? [rule.screen] : rule.screenGroup?.screens ?? [];
        const targetResolutions = targets.map((s) => s.resolution);
        for (const asset of fileAssetsOf(rule.playlist.items)) {
          if (targetResolutions.some((r) => needs1080VideoCopy(asset, r))) {
            const existing = await this.prisma.client.videoTranscodeJob.findFirst({
              where: { tenantId: rule.tenantId, assetId: asset.id },
              select: { status: true, reason: true },
            });
            // A completed legacy transcode is the only terminal job to upgrade.
            // A failed/unsupported attempt must not loop forever every sweep.
            if (!existing || (existing.status === 'done' && existing.reason !== 'rendition-created')) {
              await this.jobs.enqueueForRendition({
                tenantId: rule.tenantId, assetId: asset.id,
                sourceUrl: asset.fileUrl, sourceBytes: asset.fileSize,
              });
            }
            continue;
          }
          if (!asset.mimeType?.startsWith('video/') ||
              !(asset.processingMeta as Record<string, any> | null)?.renditions?.['1080p']) continue;
          for (const screen of targets) {
            const report = screen.lastVideoReport as Record<string, any> | null;
            // Only the screen that is demonstrably still decoding this 4K source
            // needs a reload. A new player applies the manifest URL itself.
            if (!isSmallScreen(screen.resolution) || screen.pendingRefreshAt ||
                report?.url !== asset.fileUrl ||
                !screen.lastVideoReportAt ||
                Date.now() - new Date(screen.lastVideoReportAt).getTime() > 2 * 60_000) continue;
            const value = new Date();
            const refreshed = await this.prisma.client.$transaction(async (tx) => {
              const claimed = await tx.screen.updateMany({
                where: { id: screen.id, tenantId: rule.tenantId, pendingRefreshAt: null },
                // SYSTEM-initiated: a current bundle re-applies a rendition
                // swap by apply signature and may decline this; an old bundle
                // still reloads (`screens/refresh-request-origin.ts`).
                data: { pendingRefreshAt: value, pendingRefreshSource: 'system' },
              });
              if (!claimed.count) return false;
              await tx.auditLog.create({ data: {
                tenantId: rule.tenantId, userId: null, action: 'AUTO_MEDIA_RENDITION_REFRESH',
                targetType: 'Screen', targetId: screen.id,
                details: JSON.stringify({ assetId: asset.id, playlistId: rule.playlistId, refreshRequestedAt: value.toISOString() }),
              } });
              return true;
            });
            if (refreshed) {
              // Interruption ledger: the server displaces the 4K file this
              // screen still decodes. A SYSTEM request — a current bundle may
              // apply the new URL as a swap and decline the reload. Never throws.
              await this.ledger?.record({
                screenId: screen.id,
                tenantId: rule.tenantId,
                kind: 'page-reload',
                cause: 'server-displacement',
                source: 'system',
                at: value,
                detail: { reason: 'media-rendition-ready', assetId: asset.id, playlistId: rule.playlistId, requested: true },
                dedupKey: `page-reload:server-displacement:${asset.id}`,
              });
              const signed = this.signer.signMessage('REFRESH_WEB', {
                scope: 'screen', scopeId: screen.id, tenantId: rule.tenantId,
                jitterMs: 0, source: 'media_rendition_ready',
              });
              await this.redis.publish(`tenant:${rule.tenantId}`, signed);
            }
          }
        }
      }
    } catch (error) {
      this.logger.warn(`Pending media publication sweep failed: ${(error as Error).message}`);
    } finally {
      this.sweeping = false;
    }
  }
}
