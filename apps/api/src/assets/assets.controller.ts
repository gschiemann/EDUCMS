import { AssetDeleteBatch, assetSelection, folderSubtreeIds } from './asset-delete-batch';
import { parseWebRefreshMinutes } from './web-refresh';
import {
  Controller, Get, Post, Put, Delete, Body, Param, Query, UseGuards, Request,
  UseInterceptors, UploadedFile, HttpException, HttpStatus, Optional, UseFilters,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { PrismaService } from '../prisma/prisma.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RbacGuard } from '../auth/rbac.guard';
import { RequireRoles } from '../auth/roles.decorator';
import { AppRole } from '@cms/database';
import { extname } from 'path';
import { randomUUID, createHash } from 'crypto';
import { SupabaseStorageService, RESUMABLE_CHUNK_BYTES, UploadAlreadyStoredError } from '../storage/supabase-storage.service';
import {
  MediaOptimizationService,
  VIDEO_WARN_SIZE_BYTES,
  adoptsReencode,
  type OptimizedMedia,
} from '../storage/media-optimization.service';
import { UploadContentCheckService } from './upload-content-check.service';
import { PdfPagesService, pdfPageObjectPaths } from '../storage/pdf-pages/pdf-pages.service';
import {
  refusalFor,
  storedTypeScreenVerdict,
  uploadScreenStamp,
  type UploadScreenVerdict,
} from './upload-content-verdict';
import { needsHeifConversion } from './heif-convert';
import {
  formatAllowedOn,
  resolveUploadFormat,
  storedExtensionFor,
  uploadFormatCopyParams,
  uploadFormatForType,
  uploadMimeTypesFor,
  type UploadFormat,
  type UploadPath as UploadFormatPath,
} from '@cms/api-types';
import { mintUploadRenewTicket, verifyUploadRenewTicket } from './upload-renew-ticket';
import { VideoTranscodeService } from '../storage/video-transcode/video-transcode.service';
import { StorageQuotaService } from './storage-quota.service';
import { VideoPosterService } from '../storage/video-poster.service';
import { retainedOriginalPath } from '../storage/video-remux';
import { EmailService } from '../email/email.service';
import { Logger } from '@nestjs/common';
import { AiAltTextService, AiAltTextQuotaError, isAutoAltTextDisabled } from '../ai/ai-alt-text.service';
import { isEligibleNow } from '../common/schedule-eligibility';
import { isMintedUploadPath } from './upload-path';
import { UploadSlotInterceptor, uploadLaneOf } from './upload-slots';
import { reactivateFallbackIfDark } from '../schedules/go-dark-fallback';
import { previewFilesRemoval, type FilesRemovalPreview } from '../schedules/removal-preview';
import { isLockTimeout, lockScheduleTargets, refuseOutdatedRules, scheduleTargetBusy } from '../schedules/schedule-displacement';
import { screenScopeOf } from '../user-scope/user-scope.context';
import { isOnByDate } from '../schedules/schedule-window-overlap';
import { RedisService } from '../realtime/redis.service';
import { WebsocketSignerService } from '../security/websocket-signer.service';
import { withDbRetry } from '../prisma/with-db-retry';
import { emergencyContentUse, type EmergencyUseDb } from '../emergency/emergency-content-use';
import {
  InUseDeleteConflict,
  InUseDeleteConflictFilter,
  InUseDeleteUnconfirmed,
  countOf,
  isInUseDeleteConfirmed,
} from '../common/in-use-delete';

// ── WHAT AN UPLOAD MAY BE (2026-10-05) ──────────────────────────────────────
//
// ONE table, shared with the storage bucket's MIME list and every dashboard
// upload entry point: `@cms/api-types` upload-formats.ts. Every asset still has
// to play on Mac Safari + Windows Edge + Android WebView with the same file
// (apps/web/CLAUDE.md "Cross-browser support") — what changed is HOW a format gets there.
// Until 2026-10-05 this file refused QuickTime `.mov` and AVI outright ("export
// as MP4") and knew nothing of MKV, WMV, MPG, 3GP, MPEG-TS or HEIC. The reason
// was real (2026-05-13: an iPhone IMG_*.mov shipped to a Taurus controller, the
// Android WebView refused it, splash screen forever), but the cure is to CONVERT,
// as competitors do: the signage transcode turns any video that is not
// screen-safe into an H.264 MP4 that replaces it — a non-MP4 container is always
// a REQUIRED conversion (storage/video-transcode/transcode-profile.ts) — and
// complete-upload turns a HEIC photo into a JPEG before the asset exists
// (heif-convert.ts). Per endpoint:
//   • DIRECT (presign → complete-upload, every dashboard picker): every format.
//   • MULTIPART (/assets/upload): never a format converted AFTER upload. Alert
//     content (the lockdown / evacuate editor) is uploaded here and bound into
//     its protected playlist at once, and the transcode never converts emergency
//     content — a .mov here would stay a .mov forever. HEIC is converted before
//     it is stored, so it is fine here.
//   • EMERGENCY (/assets/emergency-upload): screen-ready formats only, exactly as
//     before — it creates no asset and converts nothing.
//
// image/svg+xml is intentionally NOT in the table. Two
// reasons, in order of importance:
//   1) The main upload path is presign → direct browser→Supabase, so the
//      server never sees the bytes and CANNOT sanitize an SVG before it
//      lands in storage. Asset SVGs are rendered raw elsewhere, so an
//      unsanitized one is a stored-XSS vector (<script>, on* handlers,
//      <foreignObject>, javascript: xlink:href).
//   2) Logos — the one place SVG fidelity matters — already have a safe,
//      server-sanitized path: the Brand Kit flow (BrandingController.adopt
//      + sanitizeLogoSvg / DOMPurify). Operators who want an SVG logo go
//      there. assertUploadIntent() below returns a friendly message that
//      points them at it instead of a generic "unsupported format."

/** /assets/emergency-upload — the screen-ready list, byte for byte what it took before 2026-10-05. */
const EMERGENCY_UPLOAD_TYPES = uploadMimeTypesFor('emergency');

/** "photos (JPG, PNG, …), video (MP4, MOV, …), audio (MP3, …) or PDF" — what a path takes, read from the table. */
export function acceptedFormatsText(path: UploadFormatPath): string {
  const p = uploadFormatCopyParams(path);
  return `photos (${p.images}), video (${p.videos}), audio (${p.audio}) or PDF`;
}

/** The extension an object of this stored type is named with ('' when the type is not in the table). */
function extensionForType(mimeType: string | null | undefined): string {
  return uploadFormatForType(mimeType)?.extensions[0] ?? '';
}

/**
 * The multipart (/assets/upload) file filter: a format the table allows on that
 * path, by the same rule as every other path (a named type wins, an empty or
 * generic one leaves it to the extension). The accepted file's `mimetype` is set
 * to the type it is stored under, so `video/avi`-style names never reach storage.
 */
export function acceptMultipartFile(file: { originalname?: string; mimetype: string }): boolean {
  const resolved = resolveUploadFormat(file.originalname, file.mimetype);
  if (!resolved.format || !formatAllowedOn(resolved.format, 'multipart')) return false;
  file.mimetype = resolved.mimeType;
  return true;
}

// ── Upload size ceilings (2026-09-23 — 4K video) ───────────────────────────
//
// TWO upload paths, TWO ceilings, and the difference is where the bytes live:
//
//   • MULTIPART (`POST /assets/upload`, `/assets/emergency-upload`): multer's
//     memoryStorage() holds the WHOLE file in the API container's RAM — the
//     same process that delivers lockdown alerts — so 500 MB is the ceiling
//     and upload-slots.ts limits how many are held at once.
//   • DIRECT (`/assets/presign` → browser PUT/TUS straight to Supabase →
//     `/assets/complete-upload`): the API never touches the bytes. The ceiling
//     is storage's: 2 GiB minus one byte — the largest size `Asset.fileSize`
//     (a Postgres int4) can record. A 4K camera file runs 150–300 MB a minute,
//     so this is a five-to-ten-minute clip; the signage transcode
//     (storage/video-transcode) then shrinks what screens actually download.
export const MAX_MULTIPART_FILE_SIZE = 500 * 1024 * 1024;
export const MAX_DIRECT_FILE_SIZE = 2 * 1024 * 1024 * 1024 - 1;
/**
 * The text fields beside the file (`folderId` is the only one read). They are held
 * in memory too and have no limit unless one is given, so the file ceiling above is
 * only the whole ceiling with this next to it.
 */
const MULTIPART_TEXT_LIMITS = { fields: 20, fieldSize: 64 * 1024 };
/** Kept for callers of the old name: the multipart (RAM-bound) ceiling. */
/** What an operator reads when storage refuses a save. The raw storage error goes to the log only. */
export const UPLOAD_SAVE_FAILED_MESSAGE =
  "We couldn't save that file. Please try again, and contact support if it keeps happening.";
export const UPLOAD_CONTINUE_FAILED_MESSAGE =
  "We couldn't continue this upload just now. Please try again, and contact support if it keeps happening.";
export const UPLOAD_INCOMPLETE_MESSAGE =
  "This file didn't finish uploading. Please upload it again.";
export const ALT_TEXT_FAILED_MESSAGE =
  "We couldn't create or save the alt text. Please try again in a moment.";
const MAX_ASSET_FILE_SIZE = MAX_MULTIPART_FILE_SIZE;
// Per-type caps (Supabase egress hardening 2026-05-23). Signage content
// has a sweet spot — 1080p H.264 at 5 Mbps is broadcast-tier on a wall
// and 30-50 MB for a typical 60-second loop. A raw 200 MB phone export
// is 4× more than the screen can resolve and serves as a CDN-miss
// egress bomb. Cap matched to "best content on the display + zero
// egress overage" tradeoff. Audio is rare here and small; PDFs are
// usually logos/branding.
// 2026-09-23 — raised 50 MB → 500 MB (Greg: a tester's 300 MB video failed; "4K videos will
// normally be pretty large"), then to 2 GB on the DIRECT path the same day: videos that come
// in through presign are transcoded to a signage profile after upload (the served copy is what
// screens download), so the original's size no longer bounds fleet egress. The multipart path
// keeps 500 MB because there the size bounds the API's RAM, not egress.
export const MAX_VIDEO_SIZE = MAX_DIRECT_FILE_SIZE;               // direct path — 2 GB
export const MAX_MULTIPART_VIDEO_SIZE = MAX_MULTIPART_FILE_SIZE;  // multipart path — 500 MB
const MAX_IMAGE_SIZE_RAW = 25 * 1024 * 1024;    // 25 MB raw — optimizer brings to ~0.5 MB WebP
const MAX_AUDIO_SIZE = 25 * 1024 * 1024;        // 25 MB
const MAX_PDF_SIZE = 25 * 1024 * 1024;          // 25 MB

/** Which upload path a size is being judged for. See the block above. */
export type UploadPath = 'direct' | 'multipart';

/**
 * How long after creating an asset its OWN uploader may re-send the same
 * `complete-upload` and get that asset back instead of a 409 (a retry after a
 * lost response). See the replay branch in `completeUpload`.
 */
export const COMPLETE_UPLOAD_REPLAY_WINDOW_MS = 30 * 60 * 1000;

/** "2 GB" / "500 MB" — for messages. */
export function formatCapBytes(bytes: number): string {
  const GiB = 1024 * 1024 * 1024;
  if (bytes >= GiB - 1024 * 1024) return `${Math.round((bytes / GiB) * 10) / 10} GB`;
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

/**
 * The video ceiling for a path. `directCeiling` lets the caller clamp the
 * direct cap to what storage will ACTUALLY accept (the bucket keeps a lower
 * limit until the Supabase project's global upload limit is raised).
 */
export function videoCapFor(path: UploadPath, directCeiling?: number | null): number {
  if (path === 'multipart') return MAX_MULTIPART_VIDEO_SIZE;
  const c = Number(directCeiling);
  return Number.isFinite(c) && c > 0 ? Math.min(MAX_VIDEO_SIZE, c) : MAX_VIDEO_SIZE;
}

/** The per-type ceiling for `mimeType` on `path` (the outer cap for types without one). */
export function perTypeCap(mimeType: string, path: UploadPath, directCeiling?: number | null): number {
  const mt = (mimeType || '').toLowerCase();
  if (mt.startsWith('video/')) return videoCapFor(path, directCeiling);
  if (mt.startsWith('image/')) return MAX_IMAGE_SIZE_RAW;
  if (mt.startsWith('audio/')) return MAX_AUDIO_SIZE;
  if (mt === 'application/pdf') return MAX_PDF_SIZE;
  return path === 'direct' ? MAX_DIRECT_FILE_SIZE : MAX_MULTIPART_FILE_SIZE;
}

/**
 * Single source of truth for the per-type size caps. Returns an
 * `HttpException` (PAYLOAD_TOO_LARGE) carrying the friendly, actionable
 * per-type message when `size` (in bytes) exceeds the cap for `mimeType`,
 * or `null` when the size is within the cap (or unknown/non-positive).
 *
 * Deliberately factored out of `assertUploadIntent` so the EXACT same
 * caps + messages can be enforced against REAL bytes, not just the
 * client-CLAIMED size:
 *   - #7 (legacy multipart POST /assets/upload): the real buffer length
 *     is in-process, so we enforce here BEFORE storing.
 *   - #6 (presigned finalize POST /assets/complete-upload): the presign
 *     step can only see the client-CLAIMED size (inherent to presigning);
 *     the real stored size only becomes known at finalize via
 *     `storage.getObjectInfo()`. We re-run this check against that real
 *     size and delete the orphaned object if it's over cap.
 *
 * `path` defaults to 'multipart' — the STRICTER ceiling — so a caller that
 * forgets to say which path it is on can never be handed the 2 GB one.
 *
 * Pure function (no `this`) so it is trivially unit-testable and can't
 * drift from the claimed-size check inside `assertUploadIntent`.
 */
export function perTypeSizeCapError(
  mimeType: string,
  size: number,
  path: UploadPath = 'multipart',
  directCeiling?: number | null,
): HttpException | null {
  const numSize = Number(size);
  if (!Number.isFinite(numSize) || numSize <= 0) return null;
  const mt = (mimeType || '').toLowerCase();
  const videoCap = videoCapFor(path, directCeiling);
  if (mt.startsWith('video/') && numSize > videoCap) {
    return new HttpException({ code: 'ASSET_VIDEO_TOO_LARGE', message: `Video is too large for signage (${formatCapBytes(numSize)}). ` +
        `Max is ${formatCapBytes(videoCap)} — plenty for a clean 4K loop ` +
        `at signage-tier quality. Compress with HandBrake (free, handbrake.fr), iMovie's ` +
        `"Share → File → 1080p", or your phone's built-in "Save as smaller file" option, then try again.` }, HttpStatus.PAYLOAD_TOO_LARGE);
  }
  if (mt.startsWith('image/') && numSize > MAX_IMAGE_SIZE_RAW) {
    return new HttpException({ code: 'ASSET_IMAGE_TOO_LARGE', message: `Image is too large (${Math.round(numSize / (1024 * 1024))} MB). ` +
        `Max is ${Math.round(MAX_IMAGE_SIZE_RAW / (1024 * 1024))} MB. ` +
        `Our optimizer can shrink most raw photos to under 0.5 MB without visible loss — ` +
        `but at this size your phone may be uploading an uncompressed RAW or HEIC original. ` +
        `Export as JPG/PNG/WebP first.` }, HttpStatus.PAYLOAD_TOO_LARGE);
  }
  if (mt.startsWith('audio/') && numSize > MAX_AUDIO_SIZE) {
    return new HttpException({ code: 'ASSET_AUDIO_TOO_LARGE', message: `Audio is too large (${Math.round(numSize / (1024 * 1024))} MB). ` +
        `Max is ${Math.round(MAX_AUDIO_SIZE / (1024 * 1024))} MB.` }, HttpStatus.PAYLOAD_TOO_LARGE);
  }
  if (mt === 'application/pdf' && numSize > MAX_PDF_SIZE) {
    return new HttpException({ code: 'ASSET_PDF_TOO_LARGE', message: `PDF is too large (${Math.round(numSize / (1024 * 1024))} MB). ` +
        `Max is ${Math.round(MAX_PDF_SIZE / (1024 * 1024))} MB.` }, HttpStatus.PAYLOAD_TOO_LARGE);
  }
  return null;
}
const SCREEN_EMERGENCY_ASSET_FIELDS = [
  'emergencyLockdownAssetUrl',
  'emergencyEvacuateAssetUrl',
  'emergencyWeatherAssetUrl',
  'emergencyHoldAssetUrl',
  'emergencySecureAssetUrl',
  'emergencyMedicalAssetUrl',
  'emergencyLockdownPortraitAssetUrl',
  'emergencyEvacuatePortraitAssetUrl',
  'emergencyWeatherPortraitAssetUrl',
  'emergencyHoldPortraitAssetUrl',
  'emergencySecurePortraitAssetUrl',
  'emergencyMedicalPortraitAssetUrl',
] as const;

const SCREEN_EMERGENCY_ASSET_SELECT = SCREEN_EMERGENCY_ASSET_FIELDS.reduce<Record<string, true>>((acc, field) => {
  acc[field] = true;
  return acc;
}, {});

@Controller('api/v1/assets')
@UseGuards(JwtAuthGuard, RbacGuard)
export class AssetsController {
  private readonly logger = new Logger(AssetsController.name);

  private readonly deletionBatch = new AssetDeleteBatch();

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: SupabaseStorageService,
    private readonly email: EmailService,
    private readonly mediaOpt: MediaOptimizationService,
    private readonly aiAltText: AiAltTextService,
    private readonly videoPoster: VideoPosterService,
    // 2026-09-23 — signage-profile transcode queue. Optional so the many specs
    // that build this controller by hand keep working; production always has it.
    @Optional() private readonly transcodes?: VideoTranscodeService,
    // 2026-09-24 — per-organisation storage allowance (storage-quota.service.ts).
    // Optional for the same reason; production always has it.
    @Optional() private readonly storageQuota?: StorageQuotaService,
    @Optional() private readonly redisService?: RedisService,
    @Optional() private readonly signer?: WebsocketSignerService,
    // 2026-10-05 — is the uploaded file what its name says, and can a screen
    // play it (upload-content-check.service.ts)? Optional for the specs that
    // build this controller by hand; production always has it.
    @Optional() private readonly uploadCheck?: UploadContentCheckService,
    // 2026-10-05 — a PDF's pages are rendered after its upload answers, into the
    // pictures screens are handed instead of the PDF (storage/pdf-pages).
    // Optional for the specs that build this controller by hand.
    @Optional() private readonly pdfPages?: PdfPagesService,
  ) {}

  /**
   * The `processingMeta.pdfPages` record a new PDF is CREATED with (pending), so
   * the row never exists without it; null for anything else, or when pages are
   * switched off / cannot be made here — the PDF is then delivered as before.
   */
  private pdfPagesRecordFor(mimeType: string): Record<string, unknown> | null {
    const m = (mimeType || '').toLowerCase();
    if (m !== 'application/pdf' && m !== 'application/x-pdf') return null;
    return (this.pdfPages?.pendingRecord() as Record<string, unknown> | null | undefined) ?? null;
  }

  /** Render a just-created PDF's pages in the background. Never throws. */
  private kickOffPdfPages(assetId: string, tenantId: string): void {
    try {
      this.pdfPages?.kickOff(assetId, tenantId);
    } catch (e: any) {
      this.logger.warn(`[assets] pdf pages kickOff failed for ${assetId}: ${e?.message ?? e}`);
    }
  }

  /**
   * Queue the signage transcode for a just-created video asset (2026-09-23).
   * Fire-and-forget like the poster: the operator's "uploaded" toast never
   * waits on it, and a failure to queue leaves the original serving — the
   * `VIDEO_WARN_SIZE_BYTES` line below is then the ops signal that a big
   * original is going to screens as-is.
   */
  private kickOffVideoTranscode(args: {
    assetId: string;
    tenantId: string;
    mimeType: string;
    fileUrl: string;
    fileSize: number | null;
    originalName: string | null;
  }): void {
    if (!(args.mimeType || '').toLowerCase().startsWith('video/')) return;
    const warnIfLarge = () => {
      if (typeof args.fileSize === 'number' && args.fileSize > VIDEO_WARN_SIZE_BYTES) {
        this.logger.warn(
          `[assets] large video upload (${Math.round(args.fileSize / (1024 * 1024))} MB, ${args.mimeType}, ` +
            `${args.originalName || args.assetId}) — NOT queued for the signage transcode; every screen downloads the original.`,
        );
      }
    };
    if (!this.transcodes) {
      warnIfLarge();
      return;
    }
    void this.transcodes
      .enqueue({ tenantId: args.tenantId, assetId: args.assetId, sourceUrl: args.fileUrl, sourceBytes: args.fileSize })
      .then((queued) => {
        if (!queued) warnIfLarge();
      })
      .catch(() => warnIfLarge());
  }

  /**
   * Audit P1-2 (2026-05-28) — fire-and-forget alt-text generation.
   * Latency budget for an upload is 0ms added; we kick off the AI
   * call in the background and persist the result on success.
   *
   * Internal helper rather than an inline `void this.ai...` so the
   * shape can be unit-tested and the failure-mode logging is in one
   * place (instead of every call site). Buffer is the OPTIMIZED buffer
   * — smaller payload = faster + cheaper provider call.
   *
   * `imageBuffer` and the surrounding lookups happen lazily: the
   * upload caller passes the post-optimization bytes in directly so
   * we don't make a second round trip to storage.
   */
  private kickOffAltTextGeneration(args: {
    assetId: string;
    tenantId: string;
    userId: string;
    imageBuffer: Buffer;
    mimeType: string;
    originalName: string | null;
  }): void {
    // Skip non-images at the boundary so the AiAltTextService isn't
    // queried for video / audio / pdf uploads. Saves a Prisma read
    // (provider key lookup) on every non-image upload.
    if (!(args.mimeType || '').toLowerCase().startsWith('image/')) return;

    // Kill switch (AI_AUTO_ALT_TEXT_DISABLED, docs/ENVIRONMENT.md): when set, no
    // uploaded image is sent to an AI vendor automatically. Unset = today's
    // behaviour (on). The operator's own "Generate alt text" button still works.
    if (isAutoAltTextDisabled()) return;

    // Animated GIFs are uploaded as-is (the optimizer skips them);
    // alt-text still makes sense for the first frame, so don't gate.

    void this.aiAltText
      .generateImageAltText({
        tenantId: args.tenantId,
        assetId: args.assetId,
        userId: args.userId,
        imageBuffer: args.imageBuffer,
        mimeType: args.mimeType,
        contextHint: args.originalName || undefined,
      })
      .then(async (res) => {
        if (!res) return; // service handled audit logging + skip reason
        try {
          await this.prisma.client.asset.update({
            where: { id: args.assetId, tenantId: args.tenantId },
            data: { altText: res.altText } as any,
          });
        } catch (e: any) {
          this.logger.warn(
            `[assets] alt-text persist failed for ${args.assetId}: ${e?.message ?? e}`,
          );
        }
      })
      .catch((err) => {
        // Quota errors are normal background outcome (operator
        // ran out of credit) — don't crash; service already logged
        // an audit row.
        if (err instanceof AiAltTextQuotaError) return;
        this.logger.warn(
          `[assets] alt-text generation threw for ${args.assetId}: ${err?.message ?? err}`,
        );
      });
  }

  /**
   * 2026-09-11 — VIDEO POSTER FRAME (`Asset.posterUrl`), the call-site half.
   *
   * `VideoPosterService.kickOff` is already never-throws by contract; this
   * wrapper is the belt to those braces, and it is not decoration. The whole
   * point of the feature is that a video tile stops being a blank grey
   * rectangle in the picker — a COSMETIC win. If a future edit inside the
   * poster pipeline ever throws synchronously (a missing binary, a bad env
   * read, a DI mistake), it must not be able to take an asset upload with it.
   * A video that uploads with no poster is a gap the backfill closes; an
   * upload that 500s because ffmpeg choked is a broken product.
   *
   * Also gates on mime here rather than relying on the service's own check, so
   * an image upload never even hands its (potentially very large) buffer to a
   * background job that would immediately discard it.
   */
  private kickOffVideoPoster(args: {
    assetId: string;
    tenantId: string;
    mimeType: string;
    buffer?: Buffer | null;
    storagePath?: string | null;
    ext?: string | null;
  }): void {
    if (!(args.mimeType || '').toLowerCase().startsWith('video/')) return;
    try {
      this.videoPoster.kickOff(args);
    } catch (e: any) {
      this.logger.warn(`[assets] poster kickOff failed for ${args.assetId}: ${e?.message ?? e}`);
    }
  }

  private appPublicUrl(): string {
    return process.env.APP_PUBLIC_URL || 'http://localhost:3000';
  }

  /**
   * 2026-10-24 — an upload is a person's action and now leaves an audit row
   * (`ASSET_UPLOADED`), so the dashboard's Recent activity can say "Greg
   * uploaded “lobby.mp4”" (it had no record of uploads at all; deletes,
   * approvals and rejections were already audited). Written AFTER the asset
   * row exists and best-effort: a failed audit write never fails an upload.
   * File name, type and size only — no URL, no storage path.
   */
  private async auditUpload(
    req: any,
    asset: { id: string; originalName?: string | null; mimeType?: string | null; fileSize?: number | null; status?: string | null },
  ): Promise<void> {
    try {
      await this.prisma.client.auditLog.create({
        data: {
          tenantId: req.user.tenantId,
          userId: req.user?.id ?? null,
          action: 'ASSET_UPLOADED',
          targetType: 'Asset',
          targetId: asset.id,
          details: JSON.stringify({
            originalName: asset.originalName ?? null,
            mimeType: asset.mimeType ?? null,
            fileSize: asset.fileSize ?? null,
            status: asset.status ?? null,
          }),
        },
      });
    } catch (e: any) {
      this.logger.warn(`[assets] upload audit row failed for ${asset.id}: ${e?.message ?? e}`);
    }
  }

  /**
   * 2026-12-11 — the Media Library lists folders most recently touched first,
   * and "touched" includes content arriving: an upload into a folder, or a
   * file moved in, bumps that folder's `updatedAt` (a rename already does).
   * No schema change — the column exists. Tenant-scoped, and best-effort: a
   * failed bump never fails the upload or the move. `AssetFolder` is not a
   * manifest-fed model, so this does not touch the screens' manifest cache.
   */
  private async touchFolder(
    tenantId: string,
    folderId: string | null | undefined,
  ): Promise<void> {
    if (!folderId) return;
    try {
      await this.prisma.client.assetFolder.updateMany({
        where: { id: folderId, tenantId },
        data: { updatedAt: new Date() },
      });
    } catch (e: unknown) {
      this.logger.warn(
        `[assets] folder touch failed for ${folderId}: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /**
   * Role-gated initial asset status. CONTRIBUTOR uploads must pass
   * through the review queue before content can be scheduled; admins
   * are trusted and auto-publish.
   */
  private initialAssetStatus(role: string | undefined): 'PUBLISHED' | 'PENDING_APPROVAL' {
    if (
      role === AppRole.SUPER_ADMIN ||
      role === AppRole.DISTRICT_ADMIN ||
      role === AppRole.SCHOOL_ADMIN
    ) return 'PUBLISHED';
    return 'PENDING_APPROVAL';
  }

  /**
   * The type an upload is stored under (2026-10-05: the shared table). A type the
   * browser named for a known format wins; an EMPTY or generic one
   * (`application/octet-stream`, `model/vnd.mts` for an AVCHD clip …) leaves it
   * to the extension; another name for a known type (`video/avi`) is normalised.
   */
  private normalizeMimeType(filename: string | undefined, contentType: string | undefined): string {
    return resolveUploadFormat(filename, contentType).mimeType;
  }

  /**
   * Plain words when this server cannot convert a format that NEEDS converting,
   * else null. A MOV / AVI / MKV … is only taken while the signage transcode can
   * run (`VIDEO_TRANSCODE_DISABLED=1` turns it off), a HEIC only while the
   * converter is wired: stored without its conversion, neither plays everywhere.
   */
  private conversionUnavailable(format: UploadFormat): string | null {
    if (format.handling === 'convert-after-upload' && (!this.transcodes || VideoTranscodeService.disabled())) {
      return `This is a ${format.label} video, which screens can play only once it is converted to MP4 — and converting is switched off on this server. Export it as MP4 (H.264) and upload that.`;
    }
    if (format.handling === 'convert-at-upload' && !this.uploadCheck) {
      return "This HEIC photo can't be converted on this server. Export it as JPEG and upload it again.";
    }
    return null;
  }

  /**
   * The direct path's ceiling as storage will actually enforce it: the 2 GB
   * code cap, clamped to the `assets` bucket's effective limit when Supabase
   * refused to raise it (project global upload limit still lower).
   */
  private directCeiling(): number {
    const bucketCap = typeof this.storage.assetsBucketCap === 'function' ? this.storage.assetsBucketCap() : null;
    return typeof bucketCap === 'number' && bucketCap > 0 ? Math.min(MAX_DIRECT_FILE_SIZE, bucketCap) : MAX_DIRECT_FILE_SIZE;
  }

  private assertUploadIntent(
    filename: string | undefined,
    contentType: string | undefined,
    size: number | undefined,
    path: UploadPath = 'direct',
  ): string {
    // 2026-10-05 — MOV / AVI used to be refused right here ("export as MP4").
    // They are accepted now, with MKV, WMV, MPG, 3GP, MPEG-TS and HEIC: the
    // server converts them ("WHAT AN UPLOAD MAY BE" at the top of this file).
    const ext = extname(filename || '').toLowerCase();
    const explicit = (contentType || '').split(';')[0].trim().toLowerCase();

    // SVG gets its own friendly, actionable message — see the SVG note at the
    // top of this file for why it isn't a media-library format. Point the operator at
    // the place SVG DOES work (Brand Kit logos) instead of a generic
    // "unsupported." Mirrors the web's shared pre-check (lib/upload-accept.ts).
    if (ext === '.svg' || explicit === 'image/svg+xml') {
      throw new HttpException({ code: 'ASSET_SVG_NOT_SUPPORTED', message: "SVG isn't supported in the media library (an SVG can carry hidden scripts, so we don't store raw SVGs as content). For a logo, use Settings → Branding — that path accepts SVG safely. Otherwise export this as a PNG and upload that." }, HttpStatus.UNSUPPORTED_MEDIA_TYPE);
    }

    const resolved = resolveUploadFormat(filename, contentType);
    if (!resolved.format) {
      throw new HttpException({ code: 'ASSET_FILE_TYPE_UNSUPPORTED', message: `This kind of file can't be uploaded. Upload ${acceptedFormatsText('direct')}.` }, HttpStatus.UNSUPPORTED_MEDIA_TYPE);
    }
    const unconvertible = this.conversionUnavailable(resolved.format);
    if (unconvertible) {
      throw new HttpException({ code: 'ASSET_CONVERSION_UNAVAILABLE', message: unconvertible }, HttpStatus.UNSUPPORTED_MEDIA_TYPE);
    }
    const mimeType = resolved.mimeType;

    // A 0-byte file HAS a size, and "File size is required." told the operator
    // nothing (media beta test 2026-10-04, L14). Same code and words as the
    // complete-upload content check gives a 0-byte object.
    if (Number(size) === 0) {
      const empty = refusalFor('empty');
      throw new HttpException({ code: empty.code, message: empty.message, reason: empty.reason }, HttpStatus.UNPROCESSABLE_ENTITY);
    }
    if (!Number.isFinite(size) || Number(size) <= 0) {
      throw new HttpException({ code: 'ASSET_FILE_SIZE_REQUIRED', message: 'File size is required.' }, HttpStatus.BAD_REQUEST);
    }

    const outerCap = path === 'direct' ? this.directCeiling() : MAX_ASSET_FILE_SIZE;
    if (Number(size) > outerCap) {
      // `maxFileSize` (2026-10-05): the page learns the real ceiling from this
      // answer as well as from a successful presign, so its "video up to …" line
      // states what storage takes (500 MB today), not the 2 GB code ceiling.
      throw new HttpException({ code: 'ASSET_FILE_TOO_LARGE', message: `File is too large. Max size is ${formatCapBytes(outerCap)}.`, maxFileSize: outerCap }, HttpStatus.PAYLOAD_TOO_LARGE);
    }

    // Per-type caps (Supabase egress hardening 2026-05-23). The outer cap
    // is the absolute ceiling; these tighter per-type caps are what
    // actually keep egress bounded. NOTE: at this point `size`
    // is the client-CLAIMED size (this runs pre-upload on the presign
    // path and on the completeUpload re-validation). The claimed-size
    // check is a fast-fail UX nicety — the AUTHORITATIVE per-type
    // enforcement against REAL bytes happens in `upload()` (legacy
    // multipart, buffer in-process) and `completeUpload()` (presigned,
    // real size from storage.getObjectInfo) via `perTypeSizeCapError`.
    const capError = perTypeSizeCapError(mimeType, Number(size), path, this.directCeiling());
    if (capError) throw capError;

    return mimeType;
  }

  /**
   * The extension the stored object is named with: the file's own (lower-cased)
   * when it is one of its type's, else the type's own — the manifest and the
   * player read a URL's extension, so it must agree with the stored type.
   */
  private storageExtension(filename: string | undefined, mimeType: string): string {
    const format = uploadFormatForType(mimeType);
    return format ? storedExtensionFor(format, filename) : extname(filename || '');
  }

  /**
   * HEIC → JPEG (or WebP when the photo is really transparent), or the refusal
   * (2026-10-05, heif-convert.ts). `definite` — the file itself (damaged, cut
   * short, undecodable) — is a 422; "could not run just now" is a 503 with words
   * that say to try again. Either way nothing is stored as HEIC.
   */
  private async convertHeifBytes(bytes: Buffer | null, label: string): Promise<OptimizedMedia> {
    const conv = this.uploadCheck
      ? await this.uploadCheck.convertHeif(bytes)
      : { ok: false as const, definite: false, why: 'no converter in this process', ms: 0 };
    if (!conv.ok) {
      const refusal = refusalFor(conv.definite ? 'heic' : 'heic-unavailable');
      this.logger.warn(`[heic] refused ${label}: ${refusal.code} — ${conv.why} [${conv.ms} ms]`);
      throw new HttpException(
        { code: refusal.code, message: refusal.message, reason: refusal.reason },
        conv.definite ? HttpStatus.UNPROCESSABLE_ENTITY : HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    this.logger.log(
      `[heic] converted ${label}: ${conv.sourceWidth}×${conv.sourceHeight} → ${conv.width}×${conv.height} ` +
        `${conv.mimeType} (${conv.decoder}) in ${conv.ms} ms`,
    );
    return {
      buffer: conv.buffer,
      mimeType: conv.mimeType,
      ext: conv.ext,
      // Nothing left to adopt: these bytes ARE the upload.
      optimized: false,
      originalBytes: bytes?.length ?? 0,
      finalBytes: conv.buffer.length,
      originalDimensions: { w: conv.sourceWidth, h: conv.sourceHeight },
      processedDimensions: { w: conv.width, h: conv.height },
      sourceFormat: conv.mimeType === 'image/webp' ? 'webp' : 'jpeg',
      sourceCompression: null,
      decodeFailure: null,
      convertedFrom: 'heic',
    };
  }

  /**
   * The direct path's half: convert the HEIC that landed at `storagePath`, store
   * the result as a FRESH presign-shaped object (`<tenant>/<uuid>.jpg`) and delete
   * the HEIC. On any failure the HEIC is deleted too (no debris) and the upload is
   * refused — the asset row is created only from the converted object.
   */
  private async convertHeifUpload(args: {
    tenantId: string;
    storagePath: string;
    bytes: Buffer | null;
    label: string;
  }): Promise<{ storagePath: string; optimization: OptimizedMedia }> {
    let optimization: OptimizedMedia;
    try {
      optimization = await this.convertHeifBytes(args.bytes, args.label);
    } catch (err) {
      await this.storage.delete(args.storagePath).catch(() => undefined);
      throw err;
    }
    const newPath = `${args.tenantId}/${randomUUID()}${optimization.ext}`;
    try {
      await this.storage.upload(newPath, optimization.buffer, optimization.mimeType);
    } catch (err: any) {
      await this.storage.delete(newPath).catch(() => undefined);
      await this.storage.delete(args.storagePath).catch(() => undefined);
      const refusal = refusalFor('heic-unavailable');
      this.logger.warn(`[heic] refused ${args.label}: storing the converted copy failed — ${err?.message ?? err}`);
      throw new HttpException(
        { code: refusal.code, message: refusal.message, reason: refusal.reason },
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    // The HEIC original is never kept: nothing may ever serve it.
    await this.storage.delete(args.storagePath).catch(() => undefined);
    return { storagePath: newPath, optimization };
  }

  private async resolveFolderId(tenantId: string, folderId?: string | null): Promise<string | null> {
    const bodyFolderId = (folderId || '').trim();
    if (!bodyFolderId) return null;

    const folder = await this.prisma.client.assetFolder.findFirst({
      where: { id: bodyFolderId, tenantId },
    });
    if (!folder) throw new HttpException({ code: 'ASSET_FOLDER_NOT_FOUND', message: 'Folder not found' }, HttpStatus.NOT_FOUND);
    return folder.id;
  }

  private async listScreenEmergencyAssetUrls(tenantId: string): Promise<string[]> {
    const screens = await (this.prisma.client.screen as any).findMany({
      where: { tenantId },
      select: SCREEN_EMERGENCY_ASSET_SELECT,
    }) as Array<Record<string, string | null>>;
    const urls = new Set<string>();
    for (const screen of screens) {
      for (const field of SCREEN_EMERGENCY_ASSET_FIELDS) {
        const url = screen[field];
        if (typeof url === 'string' && url.trim()) urls.add(url);
      }
    }
    return [...urls];
  }

  private screenEmergencyAssetOr(fileUrl: string) {
    return SCREEN_EMERGENCY_ASSET_FIELDS.map((field) => ({ [field]: fileUrl }));
  }

  /**
   * Notify every tenant admin that a new asset is awaiting review.
   * Uses the Notification table so the bell icon lights up immediately;
   * a follow-up sprint can bridge the same rows to email/Slack when a
   * transactional provider is wired.
   */
  private async notifyAdminsOfPendingReview(
    tenantId: string,
    asset: { id: string; originalName: string | null; uploadedByUserId: string },
  ): Promise<void> {
    try {
      const admins = await this.prisma.client.user.findMany({
        where: {
          tenantId,
          role: { in: [AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN] },
          status: 'ACTIVE',
        },
        select: { id: true, email: true },
      });
      const uploader = await this.prisma.client.user.findUnique({
        where: { id: asset.uploadedByUserId, tenantId },
        select: { email: true },
      });
      const title = 'New asset pending review';
      const assetName = asset.originalName || 'an asset';
      const uploaderEmail = uploader?.email || 'A contributor';
      const body = `${uploaderEmail} uploaded "${assetName}" — review needed before it can be scheduled.`;
      if (admins.length > 0) {
        await this.prisma.client.notification.createMany({
          data: admins.map((a) => ({
            tenantId,
            userId: a.id,
            kind: 'ASSET_PENDING_REVIEW',
            title,
            body,
            link: `/assets/review`,
          })),
        }).catch(() => { /* notification table may be missing in dev */ });

        // Fan out the same event over email too. Looks up the tenant
        // slug so the review link points at the right schoolId segment.
        // Failures are swallowed per admin — one bad inbox can't block
        // the others, and the durable email_logs row is what ops relies
        // on for replay.
        const tenant = await this.prisma.client.tenant.findUnique({
          where: { id: tenantId },
          select: { slug: true },
        });
        const reviewLink = `${this.appPublicUrl()}/${tenant?.slug || tenantId}/assets/review`;
        await Promise.all(admins.map(async (a) => {
          if (!a.email) return;
          try {
            await this.email.sendAssetPendingReview({
              to: a.email,
              uploaderEmail,
              assetName,
              reviewLink,
            });
          } catch { /* per-admin failures are fine — others still get mail */ }
        }));
      }
    } catch {
      /* non-fatal — upload still succeeds */
    }
  }

  private async notifyUploaderOfDecision(
    tenantId: string,
    uploaderId: string,
    assetName: string,
    decision: 'APPROVED' | 'REJECTED',
    reviewerEmail: string,
    reason?: string,
  ): Promise<void> {
    try {
      const title = decision === 'APPROVED' ? 'Your asset was approved' : 'Your asset was rejected';
      const body = decision === 'APPROVED'
        ? `"${assetName}" is now published and can be added to playlists.`
        : `"${assetName}" was rejected by ${reviewerEmail}${reason ? ` — "${reason}"` : ''}.`;
      await this.prisma.client.notification.create({
        data: {
          tenantId,
          userId: uploaderId,
          kind: decision === 'APPROVED' ? 'ASSET_APPROVED' : 'ASSET_REJECTED',
          title,
          body,
          link: `/assets`,
        },
      }).catch(() => {});

      // Also email the uploader. Grab their address + the tenant slug
      // for the asset-page link. Missing email (edge case — user
      // deleted, service account, etc.) silently skips the send — the
      // in-app notification is still posted.
      const uploader = await this.prisma.client.user.findUnique({
        where: { id: uploaderId, tenantId },
        select: { email: true },
      });
      if (uploader?.email) {
        const tenant = await this.prisma.client.tenant.findUnique({
          where: { id: tenantId },
          select: { slug: true },
        });
        const assetsLink = `${this.appPublicUrl()}/${tenant?.slug || tenantId}/assets`;
        try {
          await this.email.sendAssetDecision({
            to: uploader.email,
            decision,
            assetName,
            reviewerEmail,
            reason,
            assetsLink,
          });
        } catch { /* non-fatal */ }
      }
    } catch { /* non-fatal */ }
  }

  /**
   * Storage used by this tenant's library (2026-09-24). Greg: "where do i
   * see my total storage and amount used?" — nothing operator-facing showed
   * it (only the Super Admin licence view sums fileSize platform-wide). One
   * aggregate per media kind; linked URLs carry no bytes and are not counted.
   * There is no per-tenant quota on the per-screen plan, so this is the
   * number, not a bar. Literal path: it sits ABOVE the `:id` routes.
   */
  @Get('storage-summary')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  async storageSummary(@Request() req: { user: { tenantId: string } }) {
    const rows = await this.prisma.client.asset.findMany({
      where: { tenantId: req.user.tenantId },
      select: { mimeType: true, fileSize: true },
    });
    const bucket = (mime: string | null): 'videos' | 'images' | 'other' => {
      const m = (mime || '').toLowerCase();
      if (m.startsWith('video/')) return 'videos';
      if (m.startsWith('image/')) return 'images';
      return 'other';
    };
    const out = {
      totalBytes: 0,
      totalFiles: 0,
      videos: { bytes: 0, files: 0 },
      images: { bytes: 0, files: 0 },
      other: { bytes: 0, files: 0 },
    };
    for (const r of rows) {
      const bytes =
        typeof r.fileSize === 'number' &&
        Number.isFinite(r.fileSize) &&
        r.fileSize > 0
          ? r.fileSize
          : 0;
      const k = bucket(r.mimeType);
      out[k].bytes += bytes;
      out[k].files += 1;
      out.totalBytes += bytes;
      out.totalFiles += 1;
    }
    return out;
  }

  @Get()
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN, AppRole.CONTRIBUTOR)
  async list(
    @Request() req: any,
    // Lane-4 P1 — opt-in pagination. Existing callers (no query params) still
    // get the full list to preserve the asset-library contract; new callers
    // can pass `?take=N&skip=M` to page. Default cap at 500 prevents a stray
    // huge-list request from streaming 5K rows × 500 B each = 2.5 MB on a
    // single nav. The dashboard already does client-side virtualization;
    // server-side paging is the next leg.
    @Query('take') takeRaw?: string,
    @Query('skip') skipRaw?: string,
    @Query('q') qRaw?: string,
  ) {
    const tenantId = req.user.tenantId;
    const emergencyAssetUrls = await this.listScreenEmergencyAssetUrls(tenantId);
    const where: any = {
      tenantId,
      NOT: {
        playlistItems: {
          some: { playlist: { isProtected: true } },
        },
      },
    };
    if (emergencyAssetUrls.length > 0) {
      where.fileUrl = { notIn: emergencyAssetUrls };
    }
    // Hide emergency content from the main asset library. Any asset
    // that participates in a PROTECTED playlist (lockdown, evacuate,
    // weather, all-clear) is filtered out here — teachers and
    // contributors shouldn't see the alert imagery at all while they
    // manage day-to-day content, and admins manage those assets from
    // the dedicated Settings → Emergency Content surface. The server
    // still enforces the DELETE guard below as defense-in-depth
    // against stale caches.
    const take = (() => {
      const n = takeRaw ? parseInt(takeRaw, 10) : NaN;
      if (!Number.isFinite(n) || n <= 0) return 500;  // default cap
      return Math.min(n, 1000);                       // hard ceiling
    })();
    const skip = (() => {
      const n = skipRaw ? parseInt(skipRaw, 10) : NaN;
      return Number.isFinite(n) && n > 0 ? n : 0;
    })();
    // Media Library v1 (2026-08-31): server-side search across the fields the
    // operator actually thinks in — filename, alt text, uploader, folder.
    // Case-insensitive contains; composed with the emergency-content filter
    // above so protected assets stay invisible to search too.
    const q = (qRaw ?? '').trim();
    if (q) {
      where.OR = [
        { originalName: { contains: q, mode: 'insensitive' } },
        // The stored filename lives in the URL tail (no separate column).
        { fileUrl: { contains: q, mode: 'insensitive' } },
        { altText: { contains: q, mode: 'insensitive' } },
        { uploadedBy: { email: { contains: q, mode: 'insensitive' } } },
        { folder: { name: { contains: q, mode: 'insensitive' } } },
      ];
    }

    const rows = await this.prisma.client.asset.findMany({
      where,
      include: {
        uploadedBy: { select: { id: true, email: true } },
        folder: { select: { id: true, name: true } },
        // 2026-09-23 — the signage transcode's state, so the library can say
        // "Optimizing for screens…" and then the size it saved. One-to-one
        // (unique asset_id); a video uploaded before this shipped has none.
        transcodeJob: {
          select: { status: true, reason: true, progress: true, sourceBytes: true, outputBytes: true, finishedAt: true },
        },
      },
      orderBy: { createdAt: 'desc' },
      take,
      skip,
    });

    // PAGINATED-OBJECT MODE only when the caller opted in (take/skip/q
    // present): the response becomes { assets, total, take, skip }. A bare
    // GET keeps returning the plain array — the pre-v1 Media Library (and
    // any other consumer) parses that shape today, and both must keep
    // working while the new UI rolls out.
    if (takeRaw !== undefined || skipRaw !== undefined || q) {
      const total = await this.prisma.client.asset.count({ where });
      return { assets: rows, total, take, skip };
    }
    return rows;
  }

  /**
   * Transcode state for a handful of THIS tenant's assets (2026-09-23). The
   * media library polls it — only while a tile says "Optimizing…" and the tab
   * is visible — instead of re-downloading the whole list; the moment a job
   * finishes it refetches the list once for the new URL and size.
   *
   * 2026-10-05 — each item also carries the URL and type the asset serves NOW.
   * A MOV / AVI / MKV … upload is converted AFTER it is stored and its URL
   * changes when the MP4 is swapped in; a picker that keeps a URL BY VALUE (a
   * template widget, a sports cue) waits for that URL instead of keeping the
   * original's (apps/web/src/lib/screen-version.ts).
   */
  @Get('optimization')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN, AppRole.CONTRIBUTOR)
  async optimizationStatus(@Request() req: any, @Query('ids') idsRaw?: string) {
    const ids = String(idsRaw || '')
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean)
      .slice(0, 100);
    if (!this.transcodes || ids.length === 0) return { items: [] };
    const tenantId = String(req.user.tenantId);
    const items = await this.transcodes.statusForAssets(tenantId, ids);
    if (items.length === 0) return { items };
    const rows = await this.prisma.client.asset.findMany({
      where: { tenantId, id: { in: items.map((i) => i.assetId) } },
      select: { id: true, fileUrl: true, mimeType: true },
    });
    const byId = new Map(rows.map((r) => [r.id, r]));
    return {
      items: items.map((i) => ({
        ...i,
        fileUrl: byId.get(i.assetId)?.fileUrl ?? null,
        mimeType: byId.get(i.assetId)?.mimeType ?? null,
      })),
    };
  }

  /**
   * The organisation's storage allowance and what it stores (2026-09-24). The
   * tenant resolves to its organisation (the root of the tenant tree), so a
   * school sees its district's pool. Admin roles only.
   */
  @Get('storage')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async storageUsage(@Request() req: any) {
    if (!this.storageQuota) {
      throw new HttpException({ code: 'STORAGE_USAGE_UNAVAILABLE', message: 'Storage usage is not available.' }, HttpStatus.SERVICE_UNAVAILABLE);
    }
    const u = await this.storageQuota.usage(String(req.user.tenantId));
    return { usedBytes: u.usedBytes, includedBytes: u.includedBytes, screens: u.screens, percent: u.percent, warn: u.warn };
  }

  @Post('emergency-upload')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  // The slot first: it decides before the file parser reads a byte (upload-slots.ts).
  @UseInterceptors(new UploadSlotInterceptor(() => 'alert'), FileInterceptor('file', {
    storage: memoryStorage(),
    limits: { fileSize: MAX_MULTIPART_FILE_SIZE, ...MULTIPART_TEXT_LIMITS },
    // Exactly the list it took before 2026-10-05 (now read from the table): this
    // endpoint stores what it is sent and converts nothing.
    fileFilter: (_req, file, cb) => {
      if (EMERGENCY_UPLOAD_TYPES.includes(file.mimetype)) {
        cb(null, true);
      } else {
        cb(null, false);
      }
    },
  }))
  async uploadEmergencyAsset(
    @Request() req: any,
    @UploadedFile() file: Express.Multer.File,
  ) {
    if (!file) {
      throw new HttpException({ code: 'ASSET_FILE_TYPE_UNSUPPORTED', message: `No file uploaded, or this kind of file can't be alert media. Alert media must be ready to play the moment it's triggered: ${acceptedFormatsText('emergency')}. Other video (MOV, AVI, MKV …) and HEIC photos have to be converted first — upload them to the Media Library, which converts them, or export them as MP4 / JPEG. For an SVG logo, use Settings → Branding.` }, HttpStatus.BAD_REQUEST);
    }

    const safeBuffer = this.storage.toSafeBuffer(file.buffer);

    // UPLD-01 (2026-08-04) — enforce the SAME per-type size caps the media
    // library enforces. This handler had none: its only bounds were multer's
    // blunt 500 MB ceiling and the ALLOWED_TYPES mimetype filter, so a 400 MB
    // "lockdown video" that `/assets/upload` rejects with ASSET_VIDEO_TOO_LARGE
    // sailed through here.
    //
    // Why it matters on THIS path specifically: emergency media is precached
    // onto every screen in the fleet, so one oversized asset is 400 MB × N
    // screens of Supabase egress and WAN time off a single config change —
    // precisely the egress class the 50 MB cap was introduced for. And the
    // failure is silent and late: the upload succeeds at config time and the
    // shortfall only shows up at incident time.
    //
    // Checked against the REAL in-process bytes (not a claimed size), exactly
    // as the legacy /assets/upload path does. Caps are deliberately shared, so
    // there is no second policy to drift out of sync.
    const capError = perTypeSizeCapError(file.mimetype, safeBuffer.length);
    if (capError) throw capError;

    // Derive the stored extension from the VALIDATED mimetype rather than the
    // client's filename, falling back to the filename only if the map somehow
    // misses (it cannot today — every type the fileFilter takes is a stored type
    // in the upload-formats table, and each of those has an extension).
    //
    // The extension is load-bearing: `screens.controller.ts` derives the
    // manifest's mime from the URL's extension, and an extension-less URL
    // yields a null mime, at which point the player's own fallback classifies
    // an `https://` URL with no image extension as `text/html` — handing a
    // lockdown video to the web/iframe render path instead of the video one.
    //
    // Note this makes the asserted MIME win over a DISAGREEING filename (a
    // `flyer.pdf` sent as `image/png` now stores `.png`). Both fields are
    // client-controlled and neither is sniffed today, so this changes which
    // client claim wins, not whether we trust the client. Through a browser
    // the two always agree, since File.type is derived from the extension.
    const ext = extensionForType(file.mimetype) || extname(file.originalname) || '';
    const storagePath = `${req.user.tenantId}/emergency/${randomUUID()}${ext}`;
    let fileUrl: string;
    try {
      fileUrl = await this.storage.upload(storagePath, safeBuffer, file.mimetype);
    } catch (err: any) {
      this.logger.error(`emergency upload storage failure (ASSET_EMERGENCY_UPLOAD_FAILED): ${err?.message ?? err}`);
      throw new HttpException({ code: 'ASSET_EMERGENCY_UPLOAD_FAILED', message: UPLOAD_SAVE_FAILED_MESSAGE }, HttpStatus.INTERNAL_SERVER_ERROR);
    }

    const fileHash = createHash('sha256').update(safeBuffer).digest('hex');
    await this.prisma.client.auditLog.create({
      data: {
        tenantId: req.user.tenantId,
        userId: req.user.id,
        action: 'UPLOAD_SCREEN_EMERGENCY_ASSET',
        targetType: 'screen_emergency_asset',
        details: JSON.stringify({
          fileUrl,
          mimeType: file.mimetype,
          fileSize: file.size,
          originalName: file.originalname,
          fileHash,
        }),
      },
    }).catch(() => {});

    return {
      fileUrl,
      url: fileUrl,
      mimeType: file.mimetype,
      fileSize: file.size,
      fileHash,
      originalName: file.originalname,
      protected: true,
      protectedKind: 'screen-emergency',
    };
  }

  @Post('presign')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN, AppRole.CONTRIBUTOR)
  async presignUpload(
    @Request() req: any,
    @Body() body: { filename?: string; contentType?: string; size?: number; folderId?: string | null } = {},
  ) {
    const mimeType = this.assertUploadIntent(body.filename, body.contentType, Number(body.size));
    await this.resolveFolderId(req.user.tenantId, body.folderId);
    // 2026-09-24 — the organisation's storage allowance, against the DECLARED
    // size: refused before a single byte moves (the real stored size is
    // re-checked at complete-upload).
    await this.storageQuota?.assertRoomFor(String(req.user.tenantId), Number(body.size));

    const ext = this.storageExtension(body.filename, mimeType);
    const storagePath = `${req.user.tenantId}/${randomUUID()}${ext}`;
    let signed: Awaited<ReturnType<SupabaseStorageService['createSignedUploadUrl']>>;
    try {
      signed = await this.storage.createSignedUploadUrl(storagePath);
    } catch (err: any) {
      this.logger.error(`prepare upload storage failure (ASSET_PRESIGN_FAILED): ${err?.message ?? err}`);
      throw new HttpException({ code: 'ASSET_PRESIGN_FAILED', message: UPLOAD_SAVE_FAILED_MESSAGE }, HttpStatus.INTERNAL_SERVER_ERROR);
    }

    // 2026-09-23 — RESUMABLE (TUS) upload for large files. The browser sends
    // 6 MB chunks straight to Supabase, each carrying the SAME signed upload
    // token as `x-signature` — the token only authorises this one object
    // path, so nothing broader (never the service-role key) reaches the
    // browser. A dropped connection resumes from the last acknowledged chunk
    // instead of restarting a 1.5 GB upload. `renewTicket` lets that upload
    // fetch a fresh token for THIS path if it outlives the first one
    // (upload-renew-ticket.ts explains why a bare path is not enough).
    let resumable: {
      endpoint: string;
      bucketName: string;
      objectName: string;
      chunkSize: number;
      cacheControl: string;
    } | null = null;
    try {
      resumable = {
        endpoint: this.storage.resumableUploadEndpoint(),
        bucketName: this.storage.bucketName(),
        objectName: signed.path,
        chunkSize: RESUMABLE_CHUNK_BYTES,
        // Seconds, as digits: Supabase's TUS server turns it into
        // `max-age=31536000` and stores `no-cache` for anything else — the
        // egress bug the 2026-05-23 fix exists for.
        cacheControl: '31536000',
      };
    } catch {
      resumable = null; // storage not configured for it — the client uses the single signed PUT
    }
    const renew = mintUploadRenewTicket({
      tenantId: String(req.user.tenantId),
      userId: String(req.user.id),
      storagePath: signed.path,
    });

    return {
      uploadUrl: signed.signedUrl,
      signedUrl: signed.signedUrl,
      token: signed.token,
      storagePath: signed.path,
      fileUrl: signed.publicUrl,
      mimeType,
      // The ceiling for THIS file's type on the direct path (2 GB for video).
      maxFileSize: perTypeCap(mimeType, 'direct', this.directCeiling()),
      resumable,
      renewTicket: renew.ticket,
      renewTicketExpiresAt: renew.expiresAt,
    };
  }

  /**
   * Fresh storage token for an upload that is STILL IN FLIGHT (2026-09-23).
   *
   * Supabase re-checks the signed upload token's expiry on every TUS chunk, so
   * a slow multi-gigabyte upload can outlive it. This hands the browser a new
   * token for the SAME path — and only that: the body must carry the
   * `renewTicket` presign minted for this caller, this tenant and this exact
   * path (upload-renew-ticket.ts), the path must still be the presign shape,
   * and no Asset may already own it (a finalized upload is never re-opened).
   */
  @Post('presign/renew')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN, AppRole.CONTRIBUTOR)
  async renewPresign(
    @Request() req: any,
    @Body() body: { storagePath?: string; renewTicket?: string } = {},
  ) {
    const tenantId = String(req.user.tenantId);
    const storagePath = String(body?.storagePath || '').trim();
    const verdict = verifyUploadRenewTicket(body?.renewTicket, {
      tenantId,
      userId: String(req.user.id),
      storagePath,
    });
    if (!verdict.ok) {
      this.logger.warn(`[assets] upload renew refused (${verdict.reason}) for ${tenantId}/${req.user.id}`);
      throw new HttpException(
        { code: 'ASSET_UPLOAD_RENEW_REFUSED', message: 'This upload can no longer be continued. Start the upload again.' },
        HttpStatus.FORBIDDEN,
      );
    }
    if (!isMintedUploadPath(storagePath, tenantId) || storagePath.includes('/emergency/')) {
      throw new HttpException({ code: 'ASSET_UPLOAD_PATH_INVALID', message: 'Invalid upload path.' }, HttpStatus.BAD_REQUEST);
    }
    const claimed = await this.prisma.client.asset.findFirst({
      where: {
        OR: [
          { fileUrl: this.storage.publicUrlForPath(storagePath) },
          { AND: [{ tenantId }, { fileUrl: { endsWith: `/${storagePath}` } }] },
        ],
      },
      select: { id: true },
    });
    if (claimed) {
      throw new HttpException(
        { code: 'ASSET_UPLOAD_PATH_ALREADY_CLAIMED', message: 'That upload has already been finalized. Start a new upload.' },
        HttpStatus.CONFLICT,
      );
    }
    let signed: Awaited<ReturnType<SupabaseStorageService['createSignedUploadUrl']>>;
    try {
      signed = await this.storage.createSignedUploadUrl(storagePath);
    } catch (err: any) {
      if (err instanceof UploadAlreadyStoredError) {
        // The whole file arrived and only storage's answer was lost: on to complete-upload.
        throw new HttpException(
          { code: 'ASSET_UPLOAD_ALREADY_STORED', message: 'The file is already in storage.' },
          HttpStatus.CONFLICT,
        );
      }
      this.logger.error(`continue upload storage failure (ASSET_PRESIGN_FAILED): ${err?.message ?? err}`);
      throw new HttpException(
        { code: 'ASSET_PRESIGN_FAILED', message: UPLOAD_CONTINUE_FAILED_MESSAGE },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
    return {
      token: signed.token,
      signedUrl: signed.signedUrl,
      uploadUrl: signed.signedUrl,
      storagePath: signed.path,
    };
  }

  @Post('complete-upload')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN, AppRole.CONTRIBUTOR)
  async completeUpload(
    @Request() req: any,
    @Body() body: {
      storagePath?: string;
      filename?: string;
      contentType?: string;
      size?: number;
      folderId?: string | null;
      fileHash?: string | null;
      /** The browser never got storage's answer: what is stored must be exactly `size` bytes. */
      unconfirmed?: boolean;
    } = {},
  ) {
    const mimeType = this.assertUploadIntent(body.filename, body.contentType, Number(body.size));
    // `let`: a HEIC photo is converted below and the JPEG becomes the upload (image branch).
    let storagePath = (body.storagePath || '').trim();
    if (
      !storagePath ||
      storagePath.includes('..') ||
      storagePath.includes('\\') ||
      !storagePath.startsWith(`${req.user.tenantId}/`) ||
      storagePath.includes('/emergency/') ||
      // UPLD-02 (2026-09-02, security re-audit) — SHAPE. `/presign` mints
      // exactly `<tenantId>/<uuid><ext>` and nothing else. Requiring that
      // shape refuses every OTHER object living under the tenant prefix
      // (branding logos, exports, any future subsystem) before the
      // destructive paths below can ever name one.
      !isMintedUploadPath(storagePath, String(req.user.tenantId))
    ) {
      throw new HttpException({ code: 'ASSET_UPLOAD_PATH_INVALID', message: 'Invalid upload path.' }, HttpStatus.BAD_REQUEST);
    }

    // ── UPLD-02 — DO NOT FINALIZE A PATH SOMEONE ELSE ALREADY OWNS ──────
    //
    // THE BUG THIS CLOSES. `storagePath` arrives in the request body and was
    // only ever SHAPE-checked. Nothing tied it to a `/presign` this caller
    // actually performed, and nothing checked whether an existing `Asset`
    // already pointed at that object. Two paths below then DELETE it:
    //   • the real-size cap check (`storage.delete` then throw), reachable by
    //     claiming a small `size` while the victim's real object is over cap;
    //   • the image-optimization re-upload, which deletes the source path
    //     after writing the re-encoded copy — and a second-generation
    //     mozjpeg/WebP/PNG re-encode of an already-optimized image is
    //     reliably smaller, so this fires on ordinary library images.
    // Either one destroys the stored bytes of ANY asset in the caller's
    // tenant while the victim's `Asset` row keeps pointing at a now-missing
    // object — every screen showing it goes blank. That is the admin-only
    // delete (and its protected-emergency guards) reachable at CONTRIBUTOR,
    // from a `storagePath` any operator can read off `GET /assets`.
    //
    // The check is exact and has NO false positives: a legitimate finalize
    // always names a FRESH uuid path that no Asset row references yet.
    // Queried WITHOUT a tenant filter on the canonical URL so the guard
    // survives any future change to the path shape above.
    const canonicalUrl = this.storage.publicUrlForPath(storagePath);
    const alreadyClaimed = await this.prisma.client.asset.findFirst({
      where: {
        OR: [
          { fileUrl: canonicalUrl },
          // Bounded to the caller's own tenant: a suffix match is the
          // belt-and-braces for a differently-formatted stored URL.
          { AND: [{ tenantId: req.user.tenantId }, { fileUrl: { endsWith: `/${storagePath}` } }] },
        ],
      },
      select: {
        id: true,
        tenantId: true,
        uploadedByUserId: true,
        createdAt: true,
        fileUrl: true,
        mimeType: true,
        fileSize: true,
        fileHash: true,
        originalName: true,
        status: true,
        altText: true,
        posterUrl: true,
      },
    });
    if (alreadyClaimed) {
      // 2026-09-23 — IDEMPOTENT REPLAY for the uploader's own retry. After a
      // multi-minute direct upload, a finalize whose RESPONSE is lost (mobile
      // network, app switch) is retried by the client — and used to earn a
      // 409 for an asset that had in fact been created, so the operator
      // re-sent a 1.5 GB file. The SAME user finalizing the SAME path moments
      // later gets the asset it already made. Nothing re-runs (no delete, no
      // re-encode) — this is a read of the caller's own row, so the UPLD-02
      // refusal below still holds for everyone else.
      const created = alreadyClaimed.createdAt instanceof Date ? alreadyClaimed.createdAt.getTime() : NaN;
      const sameUploaderReplay =
        alreadyClaimed.tenantId === req.user.tenantId &&
        !!alreadyClaimed.uploadedByUserId &&
        alreadyClaimed.uploadedByUserId === req.user.id &&
        Number.isFinite(created) &&
        Date.now() - created < COMPLETE_UPLOAD_REPLAY_WINDOW_MS;
      if (sameUploaderReplay) {
        return {
          id: alreadyClaimed.id,
          fileUrl: alreadyClaimed.fileUrl,
          mimeType: alreadyClaimed.mimeType,
          fileSize: alreadyClaimed.fileSize,
          fileHash: alreadyClaimed.fileHash,
          originalName: alreadyClaimed.originalName,
          status: alreadyClaimed.status,
          altText: (alreadyClaimed as any).altText ?? null,
          posterUrl: (alreadyClaimed as any).posterUrl ?? null,
        };
      }
      throw new HttpException(
        {
          code: 'ASSET_UPLOAD_PATH_ALREADY_CLAIMED',
          message: 'That upload has already been finalized. Start a new upload.',
        },
        HttpStatus.CONFLICT,
      );
    }

    const folderId = await this.resolveFolderId(req.user.tenantId, body.folderId);
    try {
      await this.storage.assertObjectExists(storagePath);
    } catch (err: any) {
      this.logger.warn(`[assets] upload not found in storage (ASSET_UPLOAD_INCOMPLETE) ${storagePath}: ${err?.message ?? err}`);
      throw new HttpException({ code: 'ASSET_UPLOAD_INCOMPLETE', message: UPLOAD_INCOMPLETE_MESSAGE }, HttpStatus.BAD_REQUEST);
    }

    // INTEG-01 (2026-08-04) — do NOT persist the client's claimed hash.
    //
    // This previously stored `body.fileHash` after checking only that it was 64
    // hex characters. Nothing ever compared it to the bytes that landed in
    // storage, so it was an integrity value supplied by the party it is meant
    // to hold accountable — which is not an integrity value at all. Two things
    // consume it and both were undermined:
    //   - the player integrity-verifies emergency / offline media against it,
    //     so a wrong hash either rejects legitimate lockdown media or blesses
    //     tampered media, depending on which side the attacker controls;
    //   - playlist distribution used to find child-tenant assets BY this hash,
    //     which let a CONTRIBUTOR substitute content on a district push
    //     (INTEG-02, fixed in playlist-distribution.service.ts).
    //
    // Recording nothing is strictly better than recording a lie. `null` is a
    // first-class supported state on this column: `backfillManagedAssetHashes`
    // (main.ts) computes the REAL sha256 from storage in the background, and
    // the USB export path already self-heals a null hash rather than dropping
    // the asset (usb-export.controller.ts:378-430, covered by S12). So the
    // hash still arrives — it just arrives computed by us instead of asserted
    // by the uploader.
    //
    // Deliberately NOT hashing inline here: this is the direct-to-storage
    // presign path, and the object can be up to 500 MB. Downloading every
    // upload back through the API to hash it would add egress and latency to
    // the one flow that exists specifically to avoid both. The same reasoning
    // as the size/mime handling directly below — trust storage, not the client.
    const fileHash = null;

    // Don't trust the client's claimed size/mime — read the REAL values that
    // landed in storage (cheap metadata call, no download). A client could
    // otherwise record a false size/mime that then drives the player's
    // rendering + the dashboard's cache-status math. Falls back to the
    // claimed values only if the info endpoint is unavailable.
    const info = await this.storage.getObjectInfo(storagePath);
    const storedMime = (info?.contentType || '').split(';')[0].trim().toLowerCase();

    // An upload that lost storage's answer cannot know what arrived, and storage keeps
    // the first file of an address: only the whole file counts. A part of it is removed and
    // the browser, told so by this code, starts once more at a new address.
    if (body.unconfirmed === true && typeof info?.size === 'number' && info.size !== Number(body.size)) {
      await this.storage.delete(storagePath).catch(() => undefined);
      throw new HttpException(
        { code: 'ASSET_UPLOAD_PARTIAL', message: 'Only part of the file is in storage.' },
        HttpStatus.BAD_REQUEST,
      );
    }

    // 2026-09-23 — the STORED content type must be one we accept. The single
    // signed PUT could never land anything else (the bucket's allowedMimeTypes
    // rejects the Content-Type at write time), but a TUS resumable upload only
    // validates the type when the client DECLARES one: omit `contentType` from
    // the Upload-Metadata and the object is stored as whatever storage
    // defaults to, with no allowlist check at all (Supabase tus/lifecycle.ts
    // `onCreate`). The claimed type at presign proves nothing about the bytes'
    // label in storage — this does. Anything that is not a stored type of the
    // upload-formats table is removed before an Asset row can point at it.
    if (storedMime && !uploadFormatForType(storedMime)) {
      await this.storage.delete(storagePath).catch(() => undefined);
      throw new HttpException(
        {
          code: 'ASSET_STORED_TYPE_REJECTED',
          message:
            `Storage recorded this file as "${storedMime.slice(0, 80)}", which isn't a supported media type. ` +
            `Upload ${acceptedFormatsText('direct')}.`,
        },
        HttpStatus.UNSUPPORTED_MEDIA_TYPE,
      );
    }
    // H-8 (2026-10-11 launch security re-audit): the stored type must also be
    // the format /presign MINTED. The minted format is carried by the path's
    // extension (`<tenant>/<uuid><ext>`, ext chosen from the presign type), and
    // the dashboard PUTs exactly presign's `mimeType`. Relying on the bucket's
    // MIME list alone let a client mint a JPEG path and land a PDF (or any
    // other allowed type) under it — the URL's extension, which the manifest
    // and player read, would then lie about the bytes.
    {
      const mintedFormat = resolveUploadFormat(storagePath, '').format;
      const storedFormat = storedMime ? uploadFormatForType(storedMime) : null;
      if (storedFormat && mintedFormat && storedFormat !== mintedFormat) {
        await this.storage.delete(storagePath).catch(() => undefined);
        throw new HttpException(
          {
            code: 'ASSET_STORED_TYPE_MISMATCH',
            message: `This upload was started as ${mintedFormat.label} but stored as ${storedFormat.label}. Upload the file again.`,
          },
          HttpStatus.UNSUPPORTED_MEDIA_TYPE,
        );
      }
    }
    // `let`: a HEIC photo's JPEG replaces both (image branch below).
    let realMime = storedMime || mimeType;
    let realSize = info?.size ?? Number(body.size);

    // BUG #6 FIX — per-type size cap enforcement against the REAL stored
    // bytes. The presign step (`assertUploadIntent`) can only validate the
    // client-CLAIMED size, which is trivially spoofable — a client can claim
    // "5 MB" at presign, get a signed URL, then PUT a 400 MB video straight
    // to Supabase. The egress/quality caps are meaningless if only the claim
    // is checked. `getObjectInfo` gives us the object's ACTUAL size after the
    // direct-to-storage PUT; enforce the per-type cap here (using the real
    // mime when storage reports it). Over-cap → delete the orphaned object so
    // it can't be served / eat egress, then reject with the same error
    // envelope the claimed-size path uses.
    //
    // HONEST LIMITATION: if `getObjectInfo` returns null (info endpoint
    // unavailable), `realSize` falls back to the claimed size — which was
    // already validated at presign. We do NOT reject on a claimed-only size
    // here (it was already accepted), so a storage-info outage degrades to
    // the pre-fix behavior rather than blocking legitimate uploads. This is
    // the tightest enforcement available without downloading every object.
    if (info && typeof info.size === 'number') {
      // DIRECT path: videos up to 2 GB (clamped to the bucket's effective cap).
      const realCapError = perTypeSizeCapError(realMime, info.size, 'direct', this.directCeiling());
      if (realCapError) {
        // Remove the over-cap object we just confirmed exists — otherwise it
        // stays in the bucket, world-readable + egress-billable, with no
        // Asset row pointing at it (an orphan).
        await this.storage.delete(storagePath).catch(() => undefined);
        throw realCapError;
      }
      // 2026-09-24 — the organisation's storage allowance against the REAL
      // stored bytes (fresh read). Over → the object is removed before any
      // Asset row can point at it, same as the per-type cap above.
      try {
        await this.storageQuota?.assertRoomFor(String(req.user.tenantId), info.size, { fresh: true });
      } catch (quotaErr) {
        await this.storage.delete(storagePath).catch(() => undefined);
        throw quotaErr;
      }
    }

    // ── 2026-10-05 — IS THIS FILE WHAT ITS NAME SAYS, AND CAN A SCREEN PLAY IT? ──
    //
    // Until now the type came from the NAME alone and nothing read the bytes:
    // a text file, an executable or a ZIP named .mp4, HTML named .jpg, MP4
    // bytes named .png, an MP4 cut off at 10/50/90 % — every one was stored and
    // shown "Ready", then froze a screen, sat black for its slot, or refused a
    // whole playlist on every 1080p screen (media beta test 2026-10-04, PART A).
    // The check reads the stored object (upload-content-check.service.ts; the
    // policy is upload-content-verdict.ts) BEFORE any Asset row exists:
    //   • a definite verdict ("not a video", "ends early", "not a picture") →
    //     the object is deleted (no debris) and the operator is told in plain
    //     words what to do — a 422 with a stable `code` the page translates;
    //   • a check that could not run (storage, ffprobe, a time-out) → accepted
    //     exactly as before, with a warning in the log.
    //
    // Pictures: the bytes are read back ONCE here — the optimizer always did
    // that after the row existed — so the check, the optimizer and alt text
    // share one download, and the optimizer's own sharp failure is the verdict.
    const isImage = (realMime || '').toLowerCase().startsWith('image/');
    let imageBytes: Buffer | null = null;
    let imageOpt: OptimizedMedia | null = null;
    if (isImage) {
      imageBytes = await this.storage.download(storagePath).catch(() => null);
      // ── 2026-10-05 — A HEIC PHOTO IS CONVERTED HERE, BEFORE THE ASSET EXISTS ──
      // Called .heic / .heif, or HEIC bytes under any picture's name (the name is
      // not the truth): the JPEG is stored as a fresh object, the HEIC is deleted,
      // and everything below — the check, the row, alt text — sees only the JPEG.
      // A HEIC that cannot be converted is refused; it is never stored as HEIC.
      if (needsHeifConversion(realMime, imageBytes)) {
        const converted = await this.convertHeifUpload({
          tenantId: String(req.user.tenantId),
          storagePath,
          bytes: imageBytes,
          label: `${JSON.stringify(String(body.filename ?? '').slice(0, 120))} (tenant ${req.user.tenantId})`,
        });
        storagePath = converted.storagePath;
        realMime = converted.optimization.mimeType;
        realSize = converted.optimization.finalBytes;
        imageBytes = converted.optimization.buffer;
        imageOpt = converted.optimization;
      }
      if (imageBytes && !imageOpt && this.mediaOpt.isUploadOptimizableImage(realMime)) {
        try {
          // An SVG / TIFF / AVIF under a JPEG / PNG / WebP name is converted
          // (`convertNonScreenFormats`): stored as uploaded it is black on a screen.
          imageOpt = await this.mediaOpt.optimizeImageForUpload(
            imageBytes,
            realMime,
            extname(storagePath) || '',
            undefined,
            undefined,
            { convertNonScreenFormats: true },
          );
        } catch (err: any) {
          // Never throws by contract; if it ever does, the check reads the bytes itself.
          imageOpt = null;
          this.logger.warn(`[assets] upload optimize threw for ${storagePath}: ${err?.message ?? err}`);
        }
      }
    }
    // UPLOAD_CONTENT_CHECK_DISABLED=1 restores the pre-2026-10-05 behaviour
    // exactly (no check, no per-upload log line).
    let screenVerdict: UploadScreenVerdict | null = null;
    if (this.uploadCheck && !UploadContentCheckService.disabled()) {
      const verdict = await this.uploadCheck.check({
        storagePath,
        mimeType: realMime,
        storedBytes: info && typeof info.size === 'number' ? info.size : null,
        ...(isImage ? { image: { bytes: imageBytes, optimization: imageOpt } } : {}),
      });
      const label = `${JSON.stringify(String(body.filename ?? '').slice(0, 120))} (${realMime}, ${realSize} B, tenant ${req.user.tenantId})`;
      if (!verdict.accept) {
        await this.storage.delete(storagePath).catch(() => undefined);
        this.logger.warn(
          `[upload-check] refused ${label}: ${verdict.refusal.code}/${verdict.refusal.reason} — ` +
            `${verdict.finding.status === 'bad' ? verdict.finding.detail : ''} [${verdict.ms} ms]`,
        );
        throw new HttpException(
          { code: verdict.refusal.code, message: verdict.refusal.message, reason: verdict.refusal.reason },
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }
      if (verdict.unchecked) {
        this.logger.warn(`[upload-check] could not check ${label} — accepted as before: ${verdict.unchecked} [${verdict.ms} ms]`);
      }
      screenVerdict = verdict.screen ?? null;
    }

    // ── 2026-10-05 — THE SCREEN-READY VERDICT EXISTS FROM THE MOMENT OF UPLOAD ──
    //
    // Until now a video that is not screen-safe (HEVC, HDR, 60 fps, WebM, a
    // QuickTime .mov …) had NO verdict between upload and the end of its
    // conversion — minutes for a 4K HDR phone clip — and was delivered to
    // screens as uploaded meanwhile. The check above already read the file's
    // ffprobe document; `processingMeta.screen` is written from it IN THIS
    // CREATE, so the row never exists without it:
    //   • screen-safe              → { ready: true }
    //   • must be converted first  → { ready: false, pending: true, issues } —
    //     the manifest leaves it out until the transcode stamps the copy;
    //   • the probe did not run cleanly, or no conversion would run
    //     (VIDEO_TRANSCODE_DISABLED=1) → nothing: delivered exactly as before.
    // (upload-content-verdict.ts `uploadScreenStamp`; the transcode replaces
    // the stamp whole when it finishes — video-transcode.pipeline.ts.)
    // A MOV / AVI / MKV / WMV / MPG / 3GP / TS is the exception to "no clean
    // probe, no stamp": its stored type alone says it is converted before any
    // screen gets it (`storedTypeScreenVerdict`) — there is no "as before" for
    // a container that was refused at presign until 2026-10-05.
    const uploadScreen = (realMime || '').toLowerCase().startsWith('video/')
      ? uploadScreenStamp(
          screenVerdict ?? storedTypeScreenVerdict(storagePath, realMime),
          !!this.transcodes && !VideoTranscodeService.disabled(),
          Date.now(),
        )
      : null;

    // 2026-10-05 — a PDF is created PENDING its pages (pdfPagesRecordFor): the
    // normal manifest leaves it out until they exist, then hands screens one
    // picture per page. Rendered after this request answers (kickOffPdfPages).
    const pdfPagesRecord = this.pdfPagesRecordFor(realMime);
    const createMeta: Record<string, unknown> = {
      ...(uploadScreen ? { screen: uploadScreen } : {}),
      ...(pdfPagesRecord ? { pdfPages: pdfPagesRecord } : {}),
    };
    const asset = await this.prisma.client.asset.create({
      data: {
        tenantId: req.user.tenantId,
        uploadedByUserId: req.user.id,
        fileUrl: this.storage.publicUrlForPath(storagePath),
        mimeType: realMime,
        fileSize: realSize,
        fileHash,
        originalName: body.filename || null,
        status: this.initialAssetStatus(req.user.role),
        folderId,
        ...(Object.keys(createMeta).length ? { processingMeta: createMeta as any } : {}),
      },
    });
    await this.auditUpload(req, asset);
    await this.touchFolder(req.user.tenantId, asset.folderId);
    if (pdfPagesRecord) this.kickOffPdfPages(asset.id, req.user.tenantId);

    // SUPABASE EGRESS / QUALITY FIX (2026-05-23, tightened 2026-05-27 P0-5).
    // The legacy /assets/upload chain optimizes images inline via sharp;
    // the presign chain shipped without that step, so iPhone JPGs landed
    // at 8 MB and served raw forever. We close the gap by downloading the
    // just-PUT object, running it through MediaOptimizationService's
    // 3840px / q=85 upload profile, and re-uploading to a new content-
    // addressed path with the correct mime + Cache-Control header
    // (immutable, set inside supabase-storage.service.ts).
    //
    // Sync (not background) so the response carries the FINAL size/url
    // and the operator's "uploaded" toast tells the truth.
    //
    // Defensive: on ANY failure we keep the original. Never break the
    // upload over a best-effort compression step.
    //
    // Audit P1-2 (2026-05-28) — `altTextBuffer` captures the bytes we
    // want to send to the AI vision model. The optimized buffer is
    // preferred (smaller payload = cheaper + faster call); falls back
    // to the original raw buffer if optimization didn't happen / had
    // no gain.
    //
    // 2026-10-05 — the download and the optimizer run ABOVE, before the row
    // exists (they are the content check's evidence); this applies their result.
    let altTextBuffer: Buffer | null = imageBytes;
    let altTextMime: string = realMime;
    if (this.mediaOpt.isUploadOptimizableImage(realMime)) {
      try {
        const original = imageBytes;
        const opt = imageOpt;
        if (original && opt) {
          const baseMeta: Record<string, unknown> = {
            originalSize: opt.originalBytes,
            processedSize: opt.finalBytes,
            originalDimensions: opt.originalDimensions ?? null,
            processedDimensions: opt.processedDimensions ?? null,
            transcodedAt: new Date().toISOString(),
          };
          if (adoptsReencode(opt, original.length)) {
            // sharp output → re-upload to a NEW path so the URL extension
            // matches the new mime (e.g. .webp). Old path is deleted to
            // avoid orphaned blobs eating storage quota. (Adopted when it is
            // smaller, or when it replaces a format screens cannot draw.)
            const newPath = `${req.user.tenantId}/${randomUUID()}${opt.ext}`;
            try {
              await this.storage.upload(newPath, opt.buffer, opt.mimeType);
              const newUrl = this.storage.publicUrlForPath(newPath);
              const updated = await this.prisma.client.asset.update({
                where: { id: asset.id, tenantId: req.user.tenantId },
                data: {
                  fileUrl: newUrl,
                  mimeType: opt.mimeType,
                  fileSize: opt.finalBytes,
                  processingMeta: baseMeta as any,
                },
              });
              asset.fileUrl = updated.fileUrl;
              asset.mimeType = updated.mimeType;
              asset.fileSize = updated.fileSize;
              // Only now that the row names the copy: it never points at an address without its file.
              await this.storage.delete(storagePath).catch(() => undefined);
              // Prefer the optimized buffer for alt-text — smaller +
              // mime now matches what the model will receive.
              altTextBuffer = opt.buffer;
              altTextMime = opt.mimeType;
            } catch (innerErr: any) {
              // If the re-upload failed, the original is still in place
              // and the Asset row points at it. We're back to "raw served
              // forever" but at least the upload succeeded.
              // Roll back the new-path object if it partially landed.
              await this.storage.delete(newPath).catch(() => undefined);
              console.warn(
                `[assets] optimize re-upload failed for ${asset.id}: ${innerErr?.message ?? innerErr}. ` +
                  `Keeping original at ${storagePath}.`,
              );
              await this.prisma.client.asset.update({
                where: { id: asset.id, tenantId: req.user.tenantId },
                data: {
                  processingMeta: { ...baseMeta, skippedReason: `re-upload-failed: ${innerErr?.message ?? innerErr}` } as any,
                },
              }).catch(() => undefined);
            }
          } else {
            // No optimization gain — record the metadata anyway so the
            // forensic trail is complete (we tried; nothing to save). A HEIC
            // converted above IS the stored file already: say what it came from.
            await this.prisma.client.asset.update({
              where: { id: asset.id, tenantId: req.user.tenantId },
              data: {
                processingMeta: (opt.convertedFrom
                  ? { ...baseMeta, convertedFrom: opt.convertedFrom }
                  : { ...baseMeta, skippedReason: 'no-gain-or-passthrough' }) as any,
              },
            }).catch(() => undefined);
          }
        }
      } catch (err: any) {
        // Optimization is best-effort. Log and continue with the original.
        console.warn(
          `[assets] post-upload optimize failed for ${asset.id}: ${err?.message ?? err}`,
        );
      }
    } else if ((realMime || '').startsWith('video/')) {
      // 2026-09-23 — queue the signage-profile transcode (storage/video-transcode).
      // The asset serves the original until the worker swaps in a smaller,
      // verified-complete copy; a large original that cannot be queued is
      // logged against VIDEO_WARN_SIZE_BYTES inside the helper. After a swap
      // the worker re-runs the probe + poster below on the NEW file, so the
      // facts on the row always describe what screens download.
      this.kickOffVideoTranscode({
        assetId: asset.id,
        tenantId: req.user.tenantId,
        mimeType: realMime,
        fileUrl: asset.fileUrl,
        fileSize: typeof realSize === 'number' ? realSize : null,
        originalName: body.filename || null,
      });
      // 2026-09-11 — VIDEO POSTER FRAME (`Asset.posterUrl`), and since
      // 2026-09-24 the video's DIMENSIONS + DURATION (`Asset.processingMeta`,
      // via ffprobe) on the same kick-off. The bytes went browser→Supabase on
      // this path, so we never held them: the service points ffprobe/ffmpeg at
      // the object URL — ffprobe reads the container index, ffmpeg INPUT-seeks
      // to the first keyframe — which range-reads a few hundred KB instead of
      // pulling the whole file back (a 257 MB clip costs KB of egress, not
      // 257 MB). It falls back to ONE full download, shared by both jobs, only
      // if that fails.
      //
      // Fire-and-forget, deliberately: the operator's "uploaded" toast must
      // not wait on ffmpeg, and a poster or a resolution that can't be read is
      // a cosmetic gap — NEVER a failed upload.
      this.kickOffVideoPoster({
        assetId: asset.id,
        tenantId: req.user.tenantId,
        mimeType: realMime,
        storagePath,
        ext: extname(storagePath) || null,
      });
    }

    // Audit P1-2 (2026-05-28) — fire-and-forget alt-text generation.
    // Every picture's bytes were read once above (the content check); the
    // optimizer's output replaces them when it was adopted. Only a read that
    // failed there is retried here — gated below by `altTextBuffer != null`.
    // Animated GIFs get here too; feeding the model their first frame is
    // cheap and worth the visibility.
    if (isImage) {
      if (!altTextBuffer) {
        // The read above failed. Best-effort retry — we don't care if it
        // fails, alt-text is never blocking.
        try {
          altTextBuffer = await this.storage.download(storagePath);
        } catch { /* swallow — skip alt-text */ }
      }
      if (altTextBuffer) {
        this.kickOffAltTextGeneration({
          assetId: asset.id,
          tenantId: req.user.tenantId,
          userId: req.user.id,
          imageBuffer: altTextBuffer,
          mimeType: altTextMime,
          originalName: asset.originalName,
        });
      }
    }

    if (asset.status === 'PENDING_APPROVAL') {
      this.notifyAdminsOfPendingReview(req.user.tenantId, asset);
    }
    void this.storageQuota?.invalidate(String(req.user.tenantId));

    return {
      id: asset.id,
      fileUrl: asset.fileUrl,
      mimeType: asset.mimeType,
      fileSize: asset.fileSize,
      fileHash: asset.fileHash,
      originalName: asset.originalName,
      status: asset.status,
      altText: (asset as any).altText ?? null,
      // See the /upload response: NULL here by design, filled in the
      // background, read by the client on its next list/refetch.
      posterUrl: (asset as any).posterUrl ?? null,
    };
  }

  /**
   * File upload endpoint.
   * Receives file via multer (memory storage), uploads to Supabase Storage.
   */
  @Post('upload')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN, AppRole.CONTRIBUTOR)
  // The slot first: it decides before the file parser reads a byte (upload-slots.ts).
  @UseInterceptors(new UploadSlotInterceptor(uploadLaneOf), FileInterceptor('file', {
    storage: memoryStorage(),
    // 500MB. Bumped from 50MB after partner reported "tried to upload
    // an 86mb video and it said file too large." Multer reads the
    // file into memory (we use memoryStorage), so very large videos
    // can pressure the Railway pod's RAM during simultaneous uploads;
    // upload-slots.ts limits how many are held at once, and most
    // signage video clips are under 200MB.
    // 2026-09-23: the 1 GB+ case now goes browser →
    // Supabase directly (presign → TUS/PUT → complete-upload, up to
    // 2 GB); every dashboard picker uses that path, so this one only
    // serves callers that still post multipart. It stays RAM-bound.
    limits: { fileSize: MAX_MULTIPART_FILE_SIZE, ...MULTIPART_TEXT_LIMITS }, // 500MB
    // The upload-formats table's MULTIPART list (2026-10-05): the old list plus
    // HEIC (converted below, before it is stored) — never a video that is only
    // converted after upload (see acceptMultipartFile).
    fileFilter: (_req, file, cb) => cb(null, acceptMultipartFile(file)),
  }))
  async upload(
    @Request() req: any,
    @UploadedFile() file: Express.Multer.File,
    @Body() body: { folderId?: string } = {},
  ) {
    if (!file) {
      throw new HttpException({ code: 'ASSET_FILE_TYPE_UNSUPPORTED', message: `No file uploaded, or this kind of file can't be uploaded here. Here: ${acceptedFormatsText('multipart')}. Other video (MOV, AVI, MKV …) is converted for screens in the Media Library — upload it there, or export it as MP4. For an SVG logo, use Settings → Branding.` }, HttpStatus.BAD_REQUEST);
    }

    // Validate the optional folderId — must belong to the caller's tenant.
    // Prevents multipart-form field tampering from dropping a file into
    // another tenant's folder. Ignored if absent; asset lands at root.
    let folderId: string | null = null;
    const bodyFolderId = (body?.folderId || '').trim();
    if (bodyFolderId) {
      const folder = await this.prisma.client.assetFolder.findFirst({
        where: { id: bodyFolderId, tenantId: req.user.tenantId },
      });
      if (!folder) throw new HttpException({ code: 'ASSET_FOLDER_NOT_FOUND', message: 'Folder not found' }, HttpStatus.NOT_FOUND);
      folderId = folder.id;
    }

    // Normalize the multer payload to a real Buffer ONCE. Multer sometimes
    // delivers a serialized `{type:'Buffer',data:[...]}` instead of a
    // native Buffer (depends on the IPC/proxy boundary). Reuse the same
    // normalized bytes for both the upload AND the SHA-256 hash so we
    // never crash with ERR_INVALID_ARG_TYPE on createHash.
    const safeBuffer = this.storage.toSafeBuffer(file.buffer);

    // BUG #7 FIX — per-type size cap enforcement on the legacy multipart
    // path. Multer's `limits.fileSize` (500 MB) is the ONLY size gate this
    // handler had; the tighter per-type egress caps (video 50 MB, image/
    // audio/pdf 25 MB) were never applied here, so a 300 MB video sailed
    // straight into storage. Unlike the presigned path, the REAL bytes are
    // in-process (`safeBuffer.length` — the actual uploaded size, before any
    // optimization), so we can enforce the exact cap authoritatively against
    // the real mime here and reject with the shared error envelope.
    // MULTIPART ceiling (500 MB video) — the bytes are in this process's RAM.
    const legacyCapError = perTypeSizeCapError(file.mimetype, safeBuffer.length, 'multipart');
    if (legacyCapError) throw legacyCapError;

    // Audit P0-5 (2026-05-27) — sharp-based resize inline before storing.
    //   * Images (JPEG / PNG / WebP): re-encode at 3840px longest side,
    //     q=85 for JPEG/WebP, PNG lossless. Strips EXIF.
    //   * Animated GIFs: passthrough (sharp would flatten them to one frame).
    //   * Video: NOT transcoded tonight — heavy ffmpeg deferred to a
    //     separate sprint. Just warn if the upload size exceeds the
    //     50 MB warn threshold (the controller already hard-rejects above
    //     this, but we log defensively so the warn line is unambiguous
    //     when the cap is raised).
    //
    // On ANY failure the service returns the original buffer, so an upload
    // never breaks. Format may change (jpeg/jpg stays jpeg), so the path
    // extension + stored mimeType + fileSize all come from the optimizer
    // result. `processingMeta` records the before/after for forensics.
    let uploadBuf = safeBuffer;
    let uploadMime = file.mimetype;
    let uploadExt = extname(file.originalname) || '';
    let processingMeta: Record<string, unknown> | null = null;
    if (file.mimetype.startsWith('image/') && needsHeifConversion(file.mimetype, safeBuffer)) {
      // 2026-10-05 — a HEIC photo (by name or by its bytes) is converted to JPEG
      // before anything is stored, or refused; never stored as HEIC.
      const conv = await this.convertHeifBytes(
        safeBuffer,
        `${JSON.stringify(String(file.originalname ?? '').slice(0, 120))} (multipart, tenant ${req.user.tenantId})`,
      );
      uploadBuf = conv.buffer;
      uploadMime = conv.mimeType;
      uploadExt = conv.ext;
      processingMeta = {
        originalSize: conv.originalBytes,
        processedSize: conv.finalBytes,
        originalDimensions: conv.originalDimensions ?? null,
        processedDimensions: conv.processedDimensions ?? null,
        transcodedAt: new Date().toISOString(),
        convertedFrom: conv.convertedFrom,
      };
    } else if (this.mediaOpt.isUploadOptimizableImage(file.mimetype)) {
      const opt = await this.mediaOpt.optimizeImageForUpload(safeBuffer, file.mimetype, uploadExt);
      if (opt.optimized) {
        uploadBuf = opt.buffer;
        uploadMime = opt.mimeType;
        uploadExt = opt.ext;
      }
      processingMeta = {
        originalSize: opt.originalBytes,
        processedSize: opt.finalBytes,
        originalDimensions: opt.originalDimensions ?? null,
        processedDimensions: opt.processedDimensions ?? null,
        transcodedAt: new Date().toISOString(),
        ...(opt.optimized ? {} : { skippedReason: 'no-gain-or-passthrough' }),
      };
    }
    // Video: stored as-is here; the signage transcode is queued right after
    // the Asset row exists (kickOffVideoTranscode below).

    // 2026-09-24 — the organisation's storage allowance against the REAL bytes
    // about to be stored (post-optimization), before anything is written.
    await this.storageQuota?.assertRoomFor(String(req.user.tenantId), uploadBuf.length);

    // Upload to Supabase Storage: tenant/<tenantId>/<uuid>.<ext>
    const storagePath = `${req.user.tenantId}/${randomUUID()}${uploadExt}`;

    let fileUrl: string;
    try {
      fileUrl = await this.storage.upload(storagePath, uploadBuf, uploadMime);
    } catch (err: any) {
      this.logger.error(`upload storage failure (ASSET_UPLOAD_FAILED): ${err?.message ?? err}`);
      throw new HttpException({ code: 'ASSET_UPLOAD_FAILED', message: UPLOAD_SAVE_FAILED_MESSAGE }, HttpStatus.INTERNAL_SERVER_ERROR);
    }

    // SHA-256 hash so the offline-cache Service Worker can detect when an
    // asset has been replaced server-side without the URL changing, and
    // re-download exactly the diff. Computed in-memory from the SAME bytes
    // we stored (post-optimization) — no extra read.
    const fileHash = createHash('sha256').update(uploadBuf).digest('hex');
    const multipartPdfPages = this.pdfPagesRecordFor(uploadMime);

    const asset = await this.prisma.client.asset.create({
      data: {
        tenantId: req.user.tenantId,
        uploadedByUserId: req.user.id,
        fileUrl,
        mimeType: uploadMime,
        fileSize: uploadBuf.length,
        fileHash,
        originalName: file.originalname,
        // Role-gated publish: CONTRIBUTOR uploads land in the review
        // queue (PENDING_APPROVAL); admins auto-publish. Player's
        // manifest filters out non-PUBLISHED assets so unapproved
        // content never reaches a screen.
        status: this.initialAssetStatus(req.user.role),
        folderId,
        // Audit P0-5 (2026-05-27): forensic + ops trail for the upload-
        // time optimizer. NULL for video / GIF / URL-asset paths that
        // don't go through sharp. Cast to any because Prisma's
        // NullableJsonNullValueInput type forbids a plain object literal
        // (it wants either Prisma.JsonNull or the value-typed shape) —
        // the actual JSONB value is a plain Record<string,unknown>.
        ...(processingMeta || multipartPdfPages
          ? { processingMeta: { ...(processingMeta ?? {}), ...(multipartPdfPages ? { pdfPages: multipartPdfPages } : {}) } as any }
          : {}),
      },
    });
    await this.auditUpload(req, asset);
    await this.touchFolder(req.user.tenantId, asset.folderId);
    // 2026-10-05 — a PDF's pages, rendered after this request answers.
    if (multipartPdfPages) this.kickOffPdfPages(asset.id, req.user.tenantId);

    if (asset.status === 'PENDING_APPROVAL') {
      // Fire-and-forget — don't block the upload response on
      // notification fan-out.
      this.notifyAdminsOfPendingReview(req.user.tenantId, asset);
    }
    void this.storageQuota?.invalidate(String(req.user.tenantId));

    // Audit P1-2 (2026-05-28) — fire-and-forget alt-text generation.
    // We're feeding the OPTIMIZED bytes (`uploadBuf`) so the vision
    // call is cheap + fast. Non-image uploads no-op inside the helper.
    this.kickOffAltTextGeneration({
      assetId: asset.id,
      tenantId: req.user.tenantId,
      userId: req.user.id,
      imageBuffer: uploadBuf,
      mimeType: uploadMime,
      originalName: file.originalname || null,
    });

    // 2026-09-11 — VIDEO POSTER FRAME (`Asset.posterUrl`), and since 2026-09-24
    // the video's DIMENSIONS + DURATION (`Asset.processingMeta`, via ffprobe).
    // The sharp branch above never runs for a video, so this kick-off is the
    // ONLY thing that gives a video row the `originalDimensions` the media
    // library's RESOLUTION tile reads — without it a 1920×1080 clip showed "—".
    // A video tile in the asset picker is likewise a blank grey rectangle until
    // something extracts a frame. Fire-and-forget, same shape as alt-text
    // above: we already hold the bytes, so no download; 0 ms added to this
    // response; ANY failure leaves `posterUrl` / the dimensions NULL and the
    // upload completely intact (the service swallows everything — see
    // video-poster.service.ts). A LARGE video is read back from storage
    // instead, as every direct upload is: this job can outlive the answer by
    // half a minute, and would keep the whole file in memory after the
    // request's upload slot has been handed to somebody else.
    this.kickOffVideoPoster({
      assetId: asset.id,
      tenantId: req.user.tenantId,
      mimeType: uploadMime,
      ...(uploadBuf.length > VIDEO_WARN_SIZE_BYTES ? { storagePath } : { buffer: uploadBuf }),
      ext: uploadExt || null,
    });
    this.kickOffVideoTranscode({
      assetId: asset.id,
      tenantId: req.user.tenantId,
      mimeType: uploadMime,
      fileUrl: asset.fileUrl,
      fileSize: uploadBuf.length,
      originalName: file.originalname || null,
    });

    return {
      id: asset.id,
      fileUrl: asset.fileUrl,
      mimeType: asset.mimeType,
      fileSize: asset.fileSize,
      fileHash: asset.fileHash,
      originalName: asset.originalName,
      status: asset.status,
      altText: (asset as any).altText ?? null,
      // Always present, always NULL here: generation runs in the background,
      // so the field is in the shape from the first response and the client
      // picks up the real value on its next list/refetch.
      posterUrl: (asset as any).posterUrl ?? null,
    };
  }

  /**
   * Audit P1-2 (2026-05-28) — operator-triggered alt-text (re)generation.
   * Re-fetches the asset's bytes from storage, runs the AI vision call,
   * and persists the result on success. Surfaces structured errors so
   * the FE can show "out of credit" vs "no AI configured" distinctly.
   *
   * Used by the asset detail panel's "Generate alt text" button. Also
   * by the upload flow whenever the background job failed and the
   * operator wants to retry without re-uploading.
   *
   * RBAC: CONTRIBUTOR+ — same as upload; below that role can't run AI
   * to begin with.
   */
  @Post(':id/generate-alt-text')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN, AppRole.CONTRIBUTOR)
  async generateAltText(@Request() req: any, @Param('id') id: string) {
    const asset = await this.prisma.client.asset.findFirst({
      where: { id, tenantId: req.user.tenantId },
    });
    if (!asset) throw new HttpException({ code: 'ASSET_NOT_FOUND', message: 'Asset not found' }, HttpStatus.NOT_FOUND);
    if (!(asset.mimeType || '').toLowerCase().startsWith('image/')) {
      throw new HttpException({ code: 'ASSET_ALT_TEXT_NOT_IMAGE', message: 'Alt-text generation is only available for image assets.' }, HttpStatus.BAD_REQUEST);
    }
    const storagePath = this.storage.extractPath(asset.fileUrl);
    if (!storagePath) {
      throw new HttpException({ code: 'ASSET_ALT_TEXT_EXTERNAL_URL', message: 'Cannot regenerate alt-text for external URL assets.' }, HttpStatus.BAD_REQUEST);
    }
    const buffer = await this.storage.download(storagePath);
    if (!buffer) {
      throw new HttpException({ code: 'ASSET_FILE_RETRIEVAL_FAILED', message: 'Asset file could not be retrieved from storage.' }, HttpStatus.NOT_FOUND);
    }
    try {
      const result = await this.aiAltText.generateImageAltText({
        tenantId: req.user.tenantId,
        assetId: asset.id,
        userId: req.user.id,
        imageBuffer: buffer,
        mimeType: asset.mimeType,
        contextHint: asset.originalName || undefined,
      });
      if (!result) {
        throw new HttpException(
          {
            code: 'AI_ALT_TEXT_UNAVAILABLE',
            message:
              'Alt-text generation could not run. Make sure your AI provider key is configured in Settings → Connections → AI.',
          },
          HttpStatus.SERVICE_UNAVAILABLE,
        );
      }
      const updated = await this.prisma.client.asset.update({
        where: { id: asset.id, tenantId: req.user.tenantId },
        data: { altText: result.altText } as any,
      });
      return {
        id: asset.id,
        altText: result.altText,
        provider: result.provider,
        model: result.model,
        estCostUsd: result.estCostUsd,
        asset: updated,
      };
    } catch (e: any) {
      if (e instanceof AiAltTextQuotaError) {
        throw new HttpException(
          {
            code: 'AI_QUOTA_EXHAUSTED',
            provider: e.provider,
            message: e.message,
          },
          HttpStatus.PAYMENT_REQUIRED,
        );
      }
      if (e instanceof HttpException) throw e;
      this.logger.error(`alt-text failure (ASSET_ALT_TEXT_GENERATION_FAILED) ${asset.id}: ${e?.message ?? e}`);
      throw new HttpException({ code: 'ASSET_ALT_TEXT_GENERATION_FAILED', message: ALT_TEXT_FAILED_MESSAGE }, HttpStatus.SERVICE_UNAVAILABLE);
    }
  }

  /**
   * Audit P1-2 (2026-05-28) — operator can manually edit / clear
   * alt-text. Keeps the column under operator control even when the
   * AI generated value is wrong or culturally insensitive.
   *
   * Empty string or null clears the field. Anything longer than 160
   * chars is rejected (matches the Prisma column cap); the FE should
   * surface a character count so the operator doesn't lose work.
   */
  /**
   * Playback check on demand (2026-09-24).
   *
   * Every NEW video is probed at upload (ffprobe → `processingMeta.probe`,
   * the facts the "Playback on screens" grade reads). A video from before
   * the probe existed has no facts, and the operator looking at it should
   * not have to wait for a backfill: one click runs the same probe + poster
   * pass right now and hands back the fresh row. Greg, after a Canva export
   * stuttered on a kiosk: "why can't we check the file for fps, the codec,
   * and anything else that the signage might not display properly".
   *
   * Synchronous on purpose — the caller wants the answer, and ffprobe reads
   * headers only (milliseconds); the poster grab that follows decodes one
   * keyframe. Both are never-throw inside the service, so this endpoint can
   * only fail on the asset lookup. Idempotent: the service's persist guards
   * make a second click a no-op write.
   *
   * An MP4 whose index sits at the END (the grade's "no fast start") is then
   * re-muxed losslessly in the BACKGROUND (`remux: 'async'`, video-remux.ts):
   * the response says `remux: 'scheduled'` and the row moves onto the
   * fast-start copy seconds later. Never for emergency content.
   */
  @Post(':id/check-playback')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  async checkPlayback(
    @Request() req: { user: { id: string; tenantId: string } },
    @Param('id') id: string,
  ) {
    const asset = await this.prisma.client.asset.findFirst({
      where: { id, tenantId: req.user.tenantId },
    });
    if (!asset)
      throw new HttpException(
        { code: 'ASSET_NOT_FOUND', message: 'Asset not found' },
        HttpStatus.NOT_FOUND,
      );
    if (!(asset.mimeType || '').toLowerCase().startsWith('video/')) {
      throw new HttpException(
        {
          code: 'ASSET_NOT_VIDEO',
          message: 'Only videos have a playback check.',
        },
        HttpStatus.BAD_REQUEST,
      );
    }
    const storagePath = this.storage.extractPath(asset.fileUrl);
    if (!storagePath) {
      throw new HttpException(
        {
          code: 'ASSET_EXTERNAL_URL',
          message:
            'We can only check files stored in your library, not a linked URL.',
        },
        HttpStatus.BAD_REQUEST,
      );
    }
    const result = await this.videoPoster.processVideo(
      {
        assetId: asset.id,
        tenantId: req.user.tenantId,
        mimeType: asset.mimeType,
        storagePath,
        ext: extname(asset.originalName || '') || null,
      },
      // The probe answer comes back now; a file whose index sits at the end
      // is re-muxed right after, in the background.
      { remux: 'async' },
    );
    const fresh = await this.prisma.client.asset.findFirst({
      where: { id, tenantId: req.user.tenantId },
      include: {
        uploadedBy: { select: { id: true, email: true } },
        folder: { select: { id: true, name: true } },
      },
    });
    return {
      probed: result.probed,
      posterUrl: result.posterUrl,
      remux: result.remux,
      asset: fresh ?? asset,
    };
  }

  @Put(':id/alt-text')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN, AppRole.CONTRIBUTOR)
  async updateAltText(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: { altText?: string | null } = {},
  ) {
    const asset = await this.prisma.client.asset.findFirst({
      where: { id, tenantId: req.user.tenantId },
    });
    if (!asset) throw new HttpException({ code: 'ASSET_NOT_FOUND', message: 'Asset not found' }, HttpStatus.NOT_FOUND);
    const raw = body.altText;
    let next: string | null;
    if (raw === null || raw === undefined || String(raw).trim() === '') {
      next = null;
    } else {
      const trimmed = String(raw).trim();
      if (trimmed.length > 160) {
        throw new HttpException({ code: 'ASSET_ALT_TEXT_TOO_LONG', message: 'Alt-text is too long. Keep it under 160 characters (screen-reader best practice is ≤125).' }, HttpStatus.BAD_REQUEST);
      }
      next = trimmed;
    }
    const updated = await this.prisma.client.asset.update({
      where: { id: asset.id, tenantId: req.user.tenantId },
      data: { altText: next } as any,
    });
    await this.prisma.client.auditLog.create({
      data: {
        tenantId: req.user.tenantId,
        userId: req.user.id,
        action: 'ASSET_ALT_TEXT_EDITED',
        targetType: 'asset',
        targetId: asset.id,
        details: JSON.stringify({ length: next?.length ?? 0, cleared: next === null }),
      },
    }).catch(() => {});
    return updated;
  }

  /**
   * Delete an asset (and its file from Supabase Storage).
   */
  /**
   * Where does this asset actually reach? (Media Library v1, 2026-08-31.)
   *
   * The library's deletion-safety design ("This asset is currently in use —
   * it appears in 3 playlists reaching 8 screens") needs REAL references,
   * never inference: playlists from PlaylistItem rows, reach from the
   * schedules that target those playlists (screen-pinned plus group
   * members), locations from the reached screens' own tenants.
   *
   * Honesty limits, stated rather than papered over:
   *   - `scheduled`  = the playlist has ≥1 active schedule row whose date
   *     range covers now. This answers "is it on the calendar", not "is it
   *     on glass this minute".
   *   - `activeNow` additionally requires day-of-week (UTC) AND, when the
   *     schedule sets an hour-level window, defers to
   *     `evaluateScheduleEligibility` — which fails CLOSED on that window
   *     rather than comparing it to the server's UTC clock (2026-09-01,
   *     Codex truth audit: that comparison used to be able to read an
   *     8–10am template as LIVE at 10pm — see schedule-eligibility.ts).
   *   - `bookedFrom` = when the first schedule of a playlist begins that has
   *     none on yet (2026-12-26). It read "Not scheduled" before.
   * The UI copy is written against exactly these semantics.
   */
  private async buildAssetUsage(tenantId: string, assetId: string, fileUrl: string) {
    const items = await this.prisma.client.playlistItem.findMany({
      where: { assetId },
      select: { playlistId: true },
    });
    const counts = new Map<string, number>();
    for (const it of items) counts.set(it.playlistId, (counts.get(it.playlistId) ?? 0) + 1);
    const playlistIds = [...counts.keys()];

    const playlists = playlistIds.length
      ? await this.prisma.client.playlist.findMany({
          where: { id: { in: playlistIds } },
          select: { id: true, name: true, isProtected: true },
        })
      : [];

    const now = new Date();
    const rules = playlistIds.length
      ? await this.prisma.client.schedule.findMany({
          where: {
            playlistId: { in: playlistIds },
            isActive: true,
            OR: [{ endTime: null }, { endTime: { gte: now } }],
          },
          select: {
            playlistId: true, screenId: true, screenGroupId: true, daysOfWeek: true,
            timeStart: true, timeEnd: true, startTime: true, endTime: true,
          },
          orderBy: { startTime: 'asc' },
        })
      : [];
    const schedules = rules.filter((r) => isOnByDate(r));
    const booked = rules.filter((r) => !isOnByDate(r));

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
    const pinnedScreens = pinnedIds.length
      ? await this.prisma.client.screen.findMany({
          where: { id: { in: pinnedIds } },
          select: { id: true, tenantId: true },
        })
      : [];
    const pinnedById = new Map(pinnedScreens.map((s) => [s.id, s]));

    const perPlaylist = new Map<string, { screens: Set<string>; tenants: Set<string>; activeNow: boolean }>();
    for (const sc of schedules) {
      const slot = perPlaylist.get(sc.playlistId) ?? { screens: new Set(), tenants: new Set(), activeNow: false };
      const reached: Array<{ id: string; tenantId: string | null }> = [];
      if (sc.screenId && pinnedById.has(sc.screenId)) reached.push(pinnedById.get(sc.screenId)!);
      if (sc.screenGroupId) reached.push(...(screensByGroup.get(sc.screenGroupId) ?? []));
      for (const r of reached) {
        slot.screens.add(r.id);
        if (r.tenantId) slot.tenants.add(r.tenantId);
      }
      // 2026-09-01 (Codex truth audit) — an hour-level window fails CLOSED:
      // see schedule-eligibility.ts for why the server can't evaluate it.
      if (isEligibleNow(sc, now)) slot.activeNow = true;
      perPlaylist.set(sc.playlistId, slot);
    }

    const allScreens = new Set<string>();
    const allTenants = new Set<string>();
    for (const slot of perPlaylist.values()) {
      for (const s of slot.screens) allScreens.add(s);
      for (const t of slot.tenants) allTenants.add(t);
    }

    const emergencyScreen = await this.prisma.client.screen.findFirst({
      where: { tenantId, OR: this.screenEmergencyAssetOr(fileUrl) } as any,
      select: { id: true },
    });

    return {
      playlists: playlists.map((p) => {
        const slot = perPlaylist.get(p.id);
        return {
          id: p.id,
          name: p.name,
          itemCount: counts.get(p.id) ?? 0,
          scheduled: !!slot,
          activeNow: slot?.activeNow ?? false,
          screensReached: slot?.screens.size ?? 0,
          bookedFrom: (slot ? undefined : booked.find((r) => r.playlistId === p.id)?.startTime) ?? null,
        };
      }),
      totals: {
        playlists: playlists.length,
        screensReached: allScreens.size,
        locations: allTenants.size,
      },
      // The same test the delete transaction applies (emergency-content-use.ts),
      // so the warning dialog never offers a delete the server will refuse.
      protectedEmergency: !!emergencyScreen || playlists.some((p) => p.isProtected) ||
        !!(await emergencyContentUse(this.prisma.client as unknown as EmergencyUseDb, assetId, fileUrl)),
    };
  }

  @Get(':id/usage')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN, AppRole.CONTRIBUTOR)
  async usage(@Request() req: any, @Param('id') id: string) {
    const asset = await this.prisma.client.asset.findFirst({
      where: { id, tenantId: req.user.tenantId },
      select: { id: true, fileUrl: true },
    });
    if (!asset) throw new HttpException({ code: 'ASSET_NOT_FOUND', message: 'Not found' }, HttpStatus.NOT_FOUND);
    // Side by side: what the delete would take along costs the dialog no extra wait.
    const [usage, removal] = await Promise.all([
      this.buildAssetUsage(req.user.tenantId, id, asset.fileUrl),
      this.removalOf(req, [id]),
    ]);
    return { ...usage, removal };
  }

  /**
   * The playlists left without a file when these go, the schedules that go with
   * them, and what plays there next. Null when it cannot be read: a dialog that
   * says less must not stop anybody.
   */
  private removalOf(req: any, ids: string[]): Promise<FilesRemovalPreview | null> {
    return previewFilesRemoval(this.prisma.client, ids, { tenantId: req.user.tenantId, scope: screenScopeOf(req) }).catch((e) => {
      this.logger.warn(`[assets] removal preview for ${countOf(ids.length, 'file', 'files')} failed: ${(e as Error)?.message ?? e}`);
      return null;
    });
  }

  /** The same for a selection, asked once when its dialog opens. Changes nothing. */
  @Post('bulk-delete/preview')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async previewBatch(@Request() req: any, @Body() body: { ids?: unknown }) {
    return { removal: await this.removalOf(req, assetSelection(body?.ids, 500)) };
  }

  /**
   * The 409 an unconfirmed delete of an in-use asset answers with — the
   * pre-`ba1a8ed` ASSET_IN_USE contract, so a dashboard from before the
   * warned delete opens its own in-use block from `usage`. The usage is read
   * after the delete transaction rolled back; if that read fails the refusal
   * still stands, with the count the transaction saw.
   */
  private async assetInUseConflict(
    tenantId: string,
    assetId: string,
    fileUrl: string,
    playlistCount: number,
  ): Promise<InUseDeleteConflict> {
    const usage = await this.buildAssetUsage(tenantId, assetId, fileUrl).catch((e) => {
      this.logger.warn(`[assets] delete ${assetId}: usage summary for the in-use refusal failed: ${(e as Error)?.message ?? e}`);
      return null;
    });
    const playlists = Math.max(playlistCount, usage?.totals.playlists ?? 0);
    const screens = usage?.totals.screensReached ?? 0;
    const reach = screens > 0 ? ` reaching ${countOf(screens, 'screen', 'screens')}` : '';
    return new InUseDeleteConflict({
      code: 'ASSET_IN_USE',
      message:
        `This asset is in ${countOf(playlists, 'playlist', 'playlists')}${reach}, so it was not deleted. ` +
        'Refresh the page and delete it again to confirm, or remove it from those playlists first.',
      ...(usage ? { usage } : {}),
    });
  }

  /**
   * `?confirm=in-use` (2026-09-26): an asset that is in any playlist is
   * deleted only when the request says the operator confirmed it — the
   * dashboard sends it from its in-use warning. Without it: 409 ASSET_IN_USE
   * and nothing changes, which is what an open tab from before the warned
   * delete (ba1a8ed) or an API-key client gets. Emergency refusals come first
   * and the confirmation never overrides them. See common/in-use-delete.ts.
   */
  @Post('bulk-delete')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async removeBatch(
    @Request() req: { user: { id: string; tenantId: string; role: string } },
    @Body() body: { ids?: unknown },
    @Query('confirm') confirm?: string,
  ) {
    // Every file still passes the existing tenant, emergency, usage,
    // serializable-transaction, fallback, audit and shared-storage checks —
    // it is the same deleteAsset() the single DELETE runs.
    //
    // ONE tenant-wide SYNC per request, after the batch (2026-10-03). Each
    // in-use delete used to publish its own, so a 200-file folder delete sent
    // up to 200 SYNCs to every screen in the tenant. The screens need one:
    // the manifest they refetch already reflects every committed delete.
    let removedPlaylistItems = 0;
    const results = await this.deletionBatch.run(body?.ids, id =>
      this.deleteAsset(req, id, confirm, (removed) => {
        removedPlaylistItems += removed;
        return Promise.resolve();
      }));
    const deleted = results.filter((r) => r.deleted).length;
    await this.syncAfterAssetDelete(req.user.tenantId, removedPlaylistItems, `batch (${deleted} deleted)`);
    return { results };
  }

  @Delete(':id')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  @UseFilters(InUseDeleteConflictFilter)
  async remove(
    @Request() req: { user: { id: string; tenantId: string; role: string } },
    @Param('id') id: string,
    @Query('confirm') confirm?: string,
  ) {
    // Single delete: its SYNC goes out right after the commit, before the
    // stored file is cleaned up — exactly as before the batch shared this.
    return this.deleteAsset(req, id, confirm, (removed) =>
      this.syncAfterAssetDelete(req.user.tenantId, removed, id));
  }

  /** Tell the tenant's screens to refetch, when a delete changed a playlist. */
  private async syncAfterAssetDelete(tenantId: string, removedPlaylistItems: number, what: string) {
    if (removedPlaylistItems && this.redisService && this.signer) {
      try {
        await this.redisService.publish(
          `tenant:${tenantId}`,
          this.signer.signMessage('SYNC', { source: 'asset_delete' }),
        );
      } catch (e) {
        this.logger.warn(`SYNC publish failed after asset delete ${what}; screens will converge via manifest polling: ${(e as Error)?.message ?? e}`);
      }
    }
  }

  /**
   * The guarded deletion behind both DELETE /assets/:id and the batch.
   * `afterCommit` runs once the transaction has committed and before the
   * stored file is cleaned up, with the number of playlist items removed.
   */
  private async deleteAsset(
    req: { user: { id: string; tenantId: string; role: string } },
    id: string,
    confirm: string | undefined,
    afterCommit: (removedPlaylistItems: number) => Promise<void>,
  ) {
    const inUseConfirmed = isInUseDeleteConfirmed(confirm);
    const asset = await this.prisma.client.asset.findFirst({
      where: { id, tenantId: req.user.tenantId },
    });
    if (!asset) throw new HttpException({ code: 'ASSET_NOT_FOUND', message: 'Not found' }, HttpStatus.NOT_FOUND);

    const emergencyScreen = await this.prisma.client.screen.findFirst({
      where: {
        tenantId: req.user.tenantId,
        OR: this.screenEmergencyAssetOr(asset.fileUrl),
      } as any,
      select: { id: true, name: true },
    });
    if (emergencyScreen) {
      throw new HttpException(
        {
          code: 'ASSET_IN_SCREEN_EMERGENCY_CONTENT',
          message: 'This file is a screen\'s emergency media. Clear it from emergency settings first.',
          error: 'Asset is assigned as protected screen emergency content. Clear it from emergency settings first.',
          screen: emergencyScreen,
        },
        HttpStatus.CONFLICT,
      );
    }

    // Remove references, empty-playlist schedules and the asset together. An
    // audit failure must roll all of them back. A playlist with other items
    // (or a template) remains published; an empty media playlist cannot be
    // left active on a screen. Protected emergency playlists stay immutable.
    const changed = await withDbRetry(() => this.prisma.client.$transaction(async (tx) => {
      const items = await tx.playlistItem.findMany({
        where: { assetId: id, playlist: { tenantId: req.user.tenantId } },
        select: { playlistId: true },
      });
      const playlistIds = [...new Set(items.map((item) => item.playlistId))];
      const playlists = playlistIds.length
        ? await tx.playlist.findMany({
            where: { tenantId: req.user.tenantId, id: { in: playlistIds } },
            select: { id: true, name: true, templateId: true, isProtected: true, protectedKind: true },
          })
        : [];
      const protectedPlaylists = playlists.filter((p) => p.isProtected);
      if (protectedPlaylists.length) {
        throw new HttpException({
          code: 'ASSET_IN_PROTECTED_PLAYLIST',
          message: 'This file is in a protected emergency playlist. Remove it from emergency settings first.',
          error: 'Asset is in a protected emergency playlist. Remove it from emergency settings first.',
          playlists: protectedPlaylists.map((p) => ({ id: p.id, name: p.name, kind: p.protectedKind })),
        }, HttpStatus.CONFLICT);
      }
      // Emergency content by ANY path the alert pipeline reads (2026-09-26
      // review of ba1a8ed): `isProtected` is not the only way a playlist
      // becomes alert media — a screen's lockdown playlist, a tenant's panic
      // default, a live override or a live message can name an ORDINARY
      // playlist or this very file. Before the warned-deletion change the
      // blanket in-use 409 covered those; this check restores it, inside the
      // transaction so nothing can be wired in between the look and the
      // delete. Fails closed: a check that cannot run keeps the file.
      const emergencyUse = await emergencyContentUse(tx as unknown as EmergencyUseDb, id, asset.fileUrl);
      if (emergencyUse) {
        throw new HttpException({
          code: 'ASSET_IN_EMERGENCY_CONTENT',
          message: `This file is emergency content (${emergencyUse}). Change the emergency settings first.`,
          error: `Asset is emergency content: ${emergencyUse}.`,
        }, HttpStatus.CONFLICT);
      }
      // In use, and nobody confirmed it: keep everything (2026-09-26). Decided
      // here, after the emergency refusals and inside the transaction, so a
      // playlist reference added after the dashboard's own usage check is
      // still refused rather than silently stripped.
      if (playlistIds.length > 0 && !inUseConfirmed) {
        throw new InUseDeleteUnconfirmed({ playlistCount: playlistIds.length });
      }
      // The rules of a playlist this was the last thing in go with it. Their
      // screens are locked before anything is written, as for every removal
      // (2026-12-26: two at the same moment left the screen dark).
      const emptied: string[] = [];
      for (const playlist of playlists) {
        if (playlist.templateId) continue;
        const remaining = await tx.playlistItem.count({
          where: { playlistId: playlist.id, OR: [{ assetId: null }, { assetId: { not: id } }] },
        });
        if (!remaining) emptied.push(playlist.id);
      }
      const removedSchedules = emptied.length
        ? await tx.schedule.findMany({
            where: { tenantId: req.user.tenantId, playlistId: { in: emptied } },
            select: { id: true, playlistId: true, screenId: true, screenGroupId: true, startTime: true, endTime: true, isActive: true },
          })
        : [];
      if (removedSchedules.length) {
        await lockScheduleTargets(tx, { tenantId: req.user.tenantId, targets: removedSchedules, lockTimeoutMs: 5_000 });
        await refuseOutdatedRules(tx, req.user.tenantId, removedSchedules);
      }
      const removedItems = await tx.playlistItem.deleteMany({
        where: { assetId: id, playlist: { tenantId: req.user.tenantId } },
      });
      if (removedSchedules.length) {
        await tx.schedule.deleteMany({ where: { tenantId: req.user.tenantId, playlistId: { in: emptied } } });
      }
      for (const schedule of removedSchedules) {
        // Something booked for later took nothing off the screen.
        if (!schedule.isActive || !isOnByDate(schedule)) continue;
        await reactivateFallbackIfDark(tx, {
          tenantId: req.user.tenantId,
          userId: req.user.id,
          screenId: schedule.screenId,
          screenGroupId: schedule.screenGroupId,
          removedScheduleId: schedule.id,
          excludePlaylistId: schedule.playlistId,
        });
      }
      await tx.asset.delete({ where: { id, tenantId: req.user.tenantId } });
      await tx.auditLog.create({
        data: {
          tenantId: req.user.tenantId,
          userId: req.user.id,
          action: 'ASSET_DELETED',
          targetType: 'Asset',
          targetId: id,
          details: JSON.stringify({
            mimeType: asset.mimeType,
            fileSize: (asset as any).fileSize ?? null,
            fileHash: (asset as any).fileHash ?? null,
            originalName: (asset as any).originalName ?? null,
            removedPlaylistItems: removedItems.count,
            affectedPlaylistIds: playlistIds,
            removedSchedules,
            // The operator knowingly deleted an asset that was in use (the
            // request carried ?confirm=in-use and there were references).
            confirmedInUse: playlistIds.length > 0 && inUseConfirmed,
          }),
        },
      });
      return { removedPlaylistItems: removedItems.count };
    }, { isolationLevel: 'Serializable', timeout: 20000, maxWait: 10000 }), {
      label: 'assets.remove',
      logger: this.logger,
    }).catch(async (e: unknown) => {
      if (e instanceof InUseDeleteUnconfirmed) {
        const { playlistCount } = (e as InUseDeleteUnconfirmed<{ playlistCount: number }>).facts;
        throw await this.assetInUseConflict(req.user.tenantId, id, asset.fileUrl, playlistCount);
      }
      throw isLockTimeout(e) ? scheduleTargetBusy() : e;
    });

    await afterCommit(changed.removedPlaylistItems);

    // Delete the stored file — only when this row is the LAST holder of it,
    // and only inside this tenant's own folder (2026-09-24, found during the
    // fast-start re-mux work). Fleet distribution gives every child location
    // its own row pointing at the PARENT's object, so a school deleting its
    // copy used to blank the district's and every sibling's video; and a URL
    // asset whose fileUrl points into another tenant's folder let an admin
    // delete that tenant's file. The row still goes; only the bytes stay. A
    // count that cannot be read counts as "still used".
    const storagePath = this.storage.extractPath(asset.fileUrl);
    if (storagePath) {
      const ownFolder = storagePath.startsWith(`${req.user.tenantId}/`);
      const stillUsed = ownFolder
        ? await this.prisma.client.asset
            .count({ where: { fileUrl: asset.fileUrl, id: { not: id } } })
            .catch(() => 1)
        : 1;
      if (ownFolder && stillUsed === 0) {
        await this.storage.delete(storagePath).catch((e) => {
          this.logger.warn(`Could not remove stored file for deleted asset ${id}: ${(e as Error)?.message ?? e}`);
        });
      } else {
        this.logger.log(
          `[assets] delete ${id}: kept ${storagePath} (${
            ownFolder
              ? `${stillUsed} other row(s) still use it`
              : "outside this tenant's folder"
          })`,
        );
      }
    }

    // 2026-09-11 — and its poster frame, if a video ever got one. Best-effort:
    // a poster that outlives its asset is an orphaned 30 KB JPEG, which must
    // never be the reason an operator can't delete an asset.
    const posterUrl = (asset as any).posterUrl as string | null | undefined;
    if (posterUrl) {
      const posterPath = this.storage.extractPath(posterUrl);
      if (posterPath) await this.storage.delete(posterPath).catch(() => undefined);
    }

    // 2026-10-05 — and a PDF's pages (storage/pdf-pages): every frame and
    // thumbnail, only under THIS tenant's own pages folder, and only when no
    // other row still serves this file — a fleet copy is shown the owner's
    // pages. Best-effort, like the poster: leftovers are orphaned pictures,
    // never a reason an asset cannot be deleted.
    const pagePaths = pdfPageObjectPaths(asset.processingMeta, req.user.tenantId, (u) => this.storage.extractPath(u));
    if (pagePaths.length) {
      const sharing = await this.prisma.client.asset
        .count({ where: { fileUrl: asset.fileUrl, id: { not: id } } })
        .catch(() => 1);
      if (sharing === 0) await this.storage.deleteMany(pagePaths).catch(() => 0);
    }

    // 2026-09-24 — and the original a fast-start re-mux kept beside its copy
    // (VideoPosterService keeps it on purpose: widget configs and other rows
    // hold copies of its URL). The asset owned it, so it goes with the asset —
    // only in the shape the swap records, and never while another row still
    // points at it (a count that cannot be read counts as "still used").
    const keptOriginal = retainedOriginalPath(
      asset.processingMeta,
      asset.tenantId,
    );
    if (keptOriginal) {
      const stillUsed = await this.prisma.client.asset
        .count({
          where: {
            fileUrl: this.storage.publicUrlForPath(keptOriginal),
            id: { not: id },
          },
        })
        .catch(() => 1);
      if (stillUsed === 0)
        await this.storage.delete(keptOriginal).catch(() => undefined);
    }

    return { deleted: true };
  }

  /**
   * Add a web URL as an asset.
   */
  @Post('url')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN, AppRole.CONTRIBUTOR)
  async addUrl(
    @Request() req: any,
    @Body() body: { url: string; name?: string; folderId?: string | null; webRefreshMinutes?: number | null },
  ) {
    if (!body.url?.trim()) {
      throw new HttpException({ code: 'ASSET_URL_REQUIRED', message: 'URL is required' }, HttpStatus.BAD_REQUEST);
    }
    // 2026-12-11 — how often the page reloads on screen. Validated BEFORE
    // anything is written: only never / 30 / 120 / 1440 minutes.
    const webRefreshMinutes = parseWebRefreshMinutes(body.webRefreshMinutes) ?? null;

    // Auto-prefix https:// if no protocol is provided
    let url = body.url.trim();
    if (!/^https?:\/\//i.test(url)) {
      url = `https://${url}`;
    }

    let hostname = url;
    try { hostname = new URL(url).hostname; } catch { /* use raw url as fallback name */ }

    // Validate folderId if provided — same tenant-isolation check the
    // upload endpoint runs. Without this the URL always landed at
    // root, so an operator inside a folder would "add a URL" and the
    // asset would vanish (it was at root, not where they were
    // standing). Reported verbatim by the Integration Lead.
    let folderId: string | null = null;
    const bodyFolderId = (body.folderId || '').toString().trim();
    if (bodyFolderId) {
      const folder = await this.prisma.client.assetFolder.findFirst({
        where: { id: bodyFolderId, tenantId: req.user.tenantId },
      });
      if (!folder) throw new HttpException({ code: 'ASSET_FOLDER_NOT_FOUND', message: 'Folder not found' }, HttpStatus.NOT_FOUND);
      folderId = folder.id;
    }

    const asset = await this.prisma.client.asset.create({
      data: {
        tenantId: req.user.tenantId,
        uploadedByUserId: req.user.id,
        fileUrl: url,
        mimeType: 'text/html',
        originalName: body.name || hostname,
        status: this.initialAssetStatus(req.user.role),
        folderId,
        webRefreshMinutes,
      },
    });
    await this.auditUpload(req, asset);
    await this.touchFolder(req.user.tenantId, asset.folderId);

    if (asset.status === 'PENDING_APPROVAL') {
      this.notifyAdminsOfPendingReview(req.user.tenantId, asset);
    }

    return { id: asset.id, fileUrl: url, folderId: asset.folderId, status: asset.status };
  }

  /**
   * 2026-12-11 — how often a web-URL asset reloads while it stays on screen.
   * Body `{ webRefreshMinutes: null | 30 | 120 | 1440 }` (null = never). Only
   * a web page (text/html) takes it. Written through `prisma.client`, so the
   * manifest hot cache invalidates and the next poll carries the new value.
   */
  @Put(':id/web-refresh')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN, AppRole.CONTRIBUTOR)
  async updateWebRefresh(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: { webRefreshMinutes?: number | null } = {},
  ) {
    const parsed = parseWebRefreshMinutes(body?.webRefreshMinutes);
    if (parsed === undefined) {
      throw new HttpException({ code: 'ASSET_WEB_REFRESH_REQUIRED', message: 'webRefreshMinutes is required (null for never).' }, HttpStatus.BAD_REQUEST);
    }
    const asset = await this.prisma.client.asset.findFirst({
      where: { id, tenantId: req.user.tenantId },
      select: { id: true, mimeType: true, webRefreshMinutes: true },
    });
    if (!asset) throw new HttpException({ code: 'ASSET_NOT_FOUND', message: 'Asset not found' }, HttpStatus.NOT_FOUND);
    if (asset.mimeType !== 'text/html') {
      throw new HttpException({ code: 'ASSET_WEB_REFRESH_NOT_WEB', message: 'Only a web page can refresh on a schedule.' }, HttpStatus.BAD_REQUEST);
    }
    const updated = await this.prisma.client.asset.update({
      where: { id: asset.id, tenantId: req.user.tenantId },
      data: { webRefreshMinutes: parsed },
    });
    await this.prisma.client.auditLog.create({
      data: {
        tenantId: req.user.tenantId,
        userId: req.user.id,
        action: 'ASSET_WEB_REFRESH_EDITED',
        targetType: 'asset',
        targetId: asset.id,
        details: JSON.stringify({ from: asset.webRefreshMinutes ?? null, to: parsed }),
      },
    }).catch(() => {});
    return updated;
  }

  /**
   * 2026-05-14 — Player-facing single-asset fetch for `play-video`
   * and `show-overlay` touch actions. The controller has no
   * GET /:id endpoint at all (just /list, /pending, /folders) — the
   * builder + dashboard never needed one because they always work
   * off cached list data. The PLAYER does need one: the TouchOverlay
   * resolves play-video / show-overlay targets that are stored as
   * asset UUIDs in the manifest's touchAction blob, and without an
   * endpoint to hit, those resolutions 404'd → operator saw
   * "webpage unavailable" with an Android WebView error page.
   *
   * Auth: every caller needs a tenant scope, and the lookup is always
   * constrained to it (SDW-01, 2026-11-23):
   *   - kind:'device' → the bound screen's live tenant
   *   - SUPER_ADMIN → the active workspace (support access, 2026-10-11),
   *     never cross-tenant
   *   - user JWT → their own tenant
   * A caller with no tenant scope gets 404. No @RequireRoles because device
   * JWTs have no role; the where clause always carries `tenantId`.
   *
   * Returns only the playback-needed fields (id, fileUrl, mimeType,
   * fileSize) — never the full Asset row. Status must be PUBLISHED;
   * draft + pending-approval assets never reach a player.
   */
  @Get(':id/playback')
  async getForPlayback(@Request() req: any, @Param('id') id: string) {
    const u = req.user || {};
    let scopeTenantId: string | null = null;
    if (u.kind === 'device') {
      // ten-ok: identity-derived self-lookup — `u.sub` IS the authenticated device's own
      // screen id from its verified device JWT, so the screen row IS the tenant scope
      // resolver for the asset read below. There is no narrower predicate available.
      const screen = await this.prisma.client.screen.findUnique({
        where: { id: u.sub },
        select: { tenantId: true, status: true },
      });
      if (!screen || screen.status === 'REVOKED') {
        throw new HttpException({ code: 'ASSET_DEVICE_INVALID', message: 'Device invalid' }, HttpStatus.FORBIDDEN);
      }
      scopeTenantId = screen.tenantId ?? null;
    } else if (u.role === AppRole.SUPER_ADMIN) {
      // SUPPORT ACCESS (2026-10-11): scoped to the active workspace, which the
      // global gate has already proved reachable — never cross-tenant.
      scopeTenantId = u.tenantId || u.schoolId || u.districtId || null;
    } else {
      scopeTenantId = u.schoolId || u.tenantId || u.districtId || null;
    }
    // SDW-01: every caller needs a tenant scope, a device included — a screen
    // with no tenant (unpaired) has no assets to play. A missing scope is a
    // 404, and the lookup below always carries `tenantId`.
    if (!scopeTenantId) {
      throw new HttpException({ code: 'ASSET_NOT_FOUND', message: 'Asset not found' }, HttpStatus.NOT_FOUND);
    }
    const asset = await this.prisma.client.asset.findFirst({
      where: {
        id,
        status: 'PUBLISHED',
        tenantId: scopeTenantId,
      },
      select: {
        id: true,
        fileUrl: true,
        mimeType: true,
        fileSize: true,
      },
    });
    if (!asset) {
      throw new HttpException({ code: 'ASSET_NOT_FOUND', message: 'Asset not found' }, HttpStatus.NOT_FOUND);
    }
    return asset;
  }

  // ─── Review queue listing ──────────────────────────────────────
  @Get('pending')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async listPending(@Request() req: any) {
    return this.prisma.client.asset.findMany({
      where: { tenantId: req.user.tenantId, status: 'PENDING_APPROVAL' },
      include: {
        uploadedBy: { select: { id: true, email: true, role: true } },
        folder: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  @Put(':id/approve')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async approve(@Request() req: any, @Param('id') id: string) {
    const asset = await this.prisma.client.asset.findFirst({
      where: { id, tenantId: req.user.tenantId },
    });
    if (!asset) throw new HttpException({ code: 'ASSET_NOT_FOUND', message: 'Not found' }, HttpStatus.NOT_FOUND);
    // Idempotent approve: target the transition only, so a concurrent
    // second call is a 0-row no-op instead of re-writing a duplicate
    // status transition (and any downstream audit/webhook side effects).
    const result = await this.prisma.client.asset.updateMany({
      where: { id, tenantId: req.user.tenantId, status: 'PENDING_APPROVAL' },
      data: { status: 'PUBLISHED' },
    });
    if (result.count === 0) {
      throw new HttpException(
        { code: 'ASSET_NOT_PENDING', message: 'Already approved or not pending.' },
        HttpStatus.CONFLICT,
      );
    }
    // Audit + notify the uploader so they know their content is live
    await this.prisma.client.auditLog.create({
      data: {
        tenantId: req.user.tenantId, userId: req.user.id,
        action: 'ASSET_APPROVED', targetType: 'Asset', targetId: id,
        details: JSON.stringify({ name: asset.originalName }),
      },
    }).catch(() => {});
    this.notifyUploaderOfDecision(
      req.user.tenantId, asset.uploadedByUserId,
      asset.originalName || 'your asset',
      'APPROVED', req.user.email || 'a reviewer',
    );
    return this.prisma.client.asset.findUnique({ where: { id, tenantId: req.user.tenantId } });
  }

  @Put(':id/reject')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async reject(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: { reason?: string } = {},
  ) {
    const asset = await this.prisma.client.asset.findFirst({
      where: { id, tenantId: req.user.tenantId },
    });
    if (!asset) throw new HttpException({ code: 'ASSET_NOT_FOUND', message: 'Not found' }, HttpStatus.NOT_FOUND);
    // Only one that still waits, like the approval: a file somebody else has
    // approved since this list was read may be on a screen by now (2026-12-26).
    const { count } = await this.prisma.client.asset.updateMany({
      where: { id, tenantId: req.user.tenantId, status: 'PENDING_APPROVAL' },
      data: { status: 'ARCHIVED' },
    });
    if (count === 0) {
      throw new HttpException(
        { code: 'ASSET_NOT_PENDING', message: 'Already decided or not pending.' },
        HttpStatus.CONFLICT,
      );
    }
    await this.prisma.client.auditLog.create({
      data: {
        tenantId: req.user.tenantId, userId: req.user.id,
        action: 'ASSET_REJECTED', targetType: 'Asset', targetId: id,
        details: JSON.stringify({ name: asset.originalName, reason: body.reason || '' }),
      },
    }).catch(() => {});
    this.notifyUploaderOfDecision(
      req.user.tenantId, asset.uploadedByUserId,
      asset.originalName || 'your asset',
      'REJECTED', req.user.email || 'a reviewer',
      body.reason,
    );
    return this.prisma.client.asset.findUnique({ where: { id, tenantId: req.user.tenantId } });
  }

  /**
   * Move an asset to a folder (or root if folderId is null).
   */
  @Put(':id/move')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN, AppRole.CONTRIBUTOR)
  async moveAsset(@Request() req: any, @Param('id') id: string, @Body() body: { folderId: string | null }) {
    const asset = await this.prisma.client.asset.findFirst({
      where: { id, tenantId: req.user.tenantId },
    });
    if (!asset) throw new HttpException({ code: 'ASSET_NOT_FOUND', message: 'Not found' }, HttpStatus.NOT_FOUND);

    if (body.folderId) {
      const folder = await this.prisma.client.assetFolder.findFirst({
        where: { id: body.folderId, tenantId: req.user.tenantId },
      });
      if (!folder) throw new HttpException({ code: 'ASSET_FOLDER_NOT_FOUND', message: 'Folder not found' }, HttpStatus.NOT_FOUND);
    }

    const moved = await this.prisma.client.asset.update({
      where: { id, tenantId: req.user.tenantId },
      data: { folderId: body.folderId },
    });
    if (body.folderId && body.folderId !== asset.folderId) await this.touchFolder(req.user.tenantId, body.folderId);
    return moved;
  }

  // ─── Folder CRUD ───────────────────────────────────────

  @Get('folders')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN, AppRole.CONTRIBUTOR)
  async listFolders(@Request() req: any) {
    return this.prisma.client.assetFolder.findMany({
      where: { tenantId: req.user.tenantId },
      include: {
        _count: { select: { assets: true, children: true } },
      },
      orderBy: { name: 'asc' },
    });
  }

  @Post('folders')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN, AppRole.CONTRIBUTOR)
  async createFolder(@Request() req: any, @Body() body: { name: string; parentId?: string }) {
    if (!body.name?.trim()) {
      throw new HttpException({ code: 'ASSET_FOLDER_NAME_REQUIRED', message: 'Folder name is required' }, HttpStatus.BAD_REQUEST);
    }
    // Validate parentId belongs to THIS tenant — without this a caller
    // could nest a folder under another tenant's folder id (the rename
    // / move / resolveFolderId paths all do this check; create did not).
    if (body.parentId) {
      const parent = await this.prisma.client.assetFolder.findFirst({
        where: { id: body.parentId, tenantId: req.user.tenantId },
        select: { id: true },
      });
      if (!parent) {
        throw new HttpException({ code: 'ASSET_FOLDER_PARENT_NOT_FOUND', message: 'Parent folder not found' }, HttpStatus.BAD_REQUEST);
      }
    }
    return this.prisma.client.assetFolder.create({
      data: {
        tenantId: req.user.tenantId,
        name: body.name.trim(),
        parentId: body.parentId || null,
      },
    });
  }

  @Put('folders/:folderId')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN, AppRole.CONTRIBUTOR)
  async renameFolder(@Request() req: any, @Param('folderId') folderId: string, @Body() body: { name: string }) {
    const folder = await this.prisma.client.assetFolder.findFirst({
      where: { id: folderId, tenantId: req.user.tenantId },
    });
    if (!folder) throw new HttpException({ code: 'ASSET_FOLDER_NOT_FOUND', message: 'Folder not found' }, HttpStatus.NOT_FOUND);
    return this.prisma.client.assetFolder.update({
      where: { id: folderId, tenantId: req.user.tenantId },
      data: { name: body.name.trim() },
    });
  }

  @Get('folders/:folderId/deletion-summary')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async folderDeletionSummary(@Request() req: { user: { tenantId: string } }, @Param('folderId') folderId: string) {
    const folders = await this.prisma.client.assetFolder.findMany({
      where: { tenantId: req.user.tenantId }, select: { id: true, name: true, parentId: true },
    });
    const folder = folders.find(f => f.id === folderId);
    if (!folder) throw new HttpException({ code: 'ASSET_FOLDER_NOT_FOUND', message: 'Folder not found' }, HttpStatus.NOT_FOUND);
    const ids = folderSubtreeIds(folders, folderId);
    const assets = await this.prisma.client.asset.findMany({
      where: { tenantId: req.user.tenantId, folderId: { in: ids } }, select: { id: true },
    });
    return { name: folder.name, assetIds: assets.map(a => a.id), folders: ids.length };
  }

  @Delete('folders/:folderId')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async deleteFolder(
    @Request() req: { user: { id: string; tenantId: string } },
    @Param('folderId') folderId: string,
    @Query('mode') mode?: string,
  ) {
    if (mode !== undefined && mode !== 'empty-tree') throw new HttpException({ message: 'Invalid folder deletion mode.' }, HttpStatus.BAD_REQUEST);
    return withDbRetry(() => this.prisma.client.$transaction(async tx => {
      const folder = await tx.assetFolder.findFirst({ where: { id: folderId, tenantId: req.user.tenantId } });
      if (!folder) throw new HttpException({ code: 'ASSET_FOLDER_NOT_FOUND', message: 'Folder not found' }, HttpStatus.NOT_FOUND);
      let removedFolderIds = [folderId];
      if (mode === 'empty-tree') {
        const folders = await tx.assetFolder.findMany({ where: { tenantId: req.user.tenantId }, select: { id: true, parentId: true } });
        removedFolderIds = folderSubtreeIds(folders, folderId);
        const remaining = await tx.asset.count({ where: { tenantId: req.user.tenantId, folderId: { in: removedFolderIds } } });
        if (remaining) throw new HttpException({ code: 'FOLDER_CONTENTS_KEPT', message: 'The folder was kept because some files remain. Protected files or new uploads are never removed without their own checks.' }, HttpStatus.CONFLICT);
        await tx.assetFolder.deleteMany({ where: { tenantId: req.user.tenantId, id: { in: removedFolderIds } } });
      } else {
        await tx.asset.updateMany({ where: { folderId, tenantId: req.user.tenantId }, data: { folderId: null } });
        await tx.assetFolder.updateMany({ where: { parentId: folderId, tenantId: req.user.tenantId }, data: { parentId: folder.parentId } });
        await tx.assetFolder.delete({ where: { id: folderId, tenantId: req.user.tenantId } });
      }
      await tx.auditLog.create({ data: {
        tenantId: req.user.tenantId, userId: req.user.id, action: 'ASSET_FOLDER_DELETED',
        targetType: 'AssetFolder', targetId: folderId,
        details: JSON.stringify({ mode: mode || 'keep-files', removedFolderIds }),
      } });
      return { deleted: true };
    }, { isolationLevel: 'Serializable', timeout: 20000, maxWait: 10000 }), { label: 'assets.deleteFolder', logger: this.logger });
  }
}
