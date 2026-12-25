import { clearSceneLinksInStoredConfig, remapSceneLinksInConfig, sceneLinkTargetsInConfig } from './scene-links';
import { randomUUID } from 'node:crypto';
import {
  Controller, Get, Post, Put, Delete, Body, Param, Query,
  UseGuards, Request, HttpException, HttpStatus, Header, Logger,
  BadRequestException, ServiceUnavailableException, UseInterceptors, UploadedFile,
  Optional,
} from '@nestjs/common';
// POS-bound AI boards (2026-09-22) — the Concierge's POS card + keeping a bound
// board. Logic lives in pos/concierge-pos-context.ts + ai/designer-pos-binding.ts.
import { PosService } from '../pos/pos.service';
import { MenuService } from '../pos/menu.service';
import { IntegrationDiscoveryService } from '../integrations/discovery.service';
import { detectedPosFromDiscovery } from '../pos/concierge-pos-context';
import { bindingsForSave, stripBoardBindings } from '../ai/designer-pos-binding';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { PrismaService } from '../prisma/prisma.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RbacGuard } from '../auth/rbac.guard';
import { RequireRoles } from '../auth/roles.decorator';
import { AppRole, Prisma } from '@cms/database';
import { SYSTEM_TEMPLATE_PRESETS } from './system-presets';
import { FITNESS_TEMPLATE_PRESETS } from './fitness-presets';
import { verticalMatchOr, QUARANTINED_PRESET_IDS } from './ensure-system-presets';
import { AiService, sanitizeTouchTemplate } from '../ai/ai.service';
import { AiPersonLimitGuard } from '../ai/ai-call-limits';
import { parseGuidedIntake } from '../ai/guided-intake';
import { sanitizeDesignerHtml, designerKillSwitchOn, designerPaletteFromBrand } from '../ai/designer-prompt';
import { injectDesignerEditShim, injectDesignerLayoutEngine } from '../ai/designer-edit-shim';
import { z } from 'zod';
import { isEligibleNow } from '../common/schedule-eligibility';
import { SupabaseStorageService } from '../storage/supabase-storage.service';
import {
  PEXELS_IMAGE_HOST,
  StockImageService,
} from '../ai/stock-image.service';
// Signage Concierge (2026-06-28) — a pasted URL is scraped into a brand
// summary by the branding scraper, then summarized into a ConciergeReference.
import { BrandingScraperService, normalizeWebUrl } from '../branding/branding-scraper.service';
import { summarizeUrlReference, referenceFromImageAnalysis } from '../ai/signage-concierge';
// 2026-09-22 — the reference's logo + photo are CHECKED (real pixels) and
// copied to our storage before any board can use them.
import {
  resolveDesignerAssets,
  rehostRemoteImage,
  rehostUploadedReferenceImage,
  rasterizeUploadForVision,
  stockQueryFromPreview,
  unresolvedDesignerAssets,
  type ResolvedDesignerAssets,
  type UploadedReferenceResult,
} from '../ai/designer-assets';
// 2026-09-23 — the vision read of an uploaded reference, called directly so its
// `role` (logo | photo | design) reaches the endpoint that re-hosts the upload.
import { AiAltTextService } from '../ai/ai-alt-text.service';
import { describeExtractedMenu, SITE_MENU_NOT_FOUND_NOTE } from '../ai/menu-extractor';
import { ZodValidationPipe } from '../security/zod-validation.pipe';
// INJ-003 — write-time scheme/SSRF gate for URL-bearing zone config
// (WEBPAGE / EXTERNAL_HTML / STREAMING). See zone-url-guard.ts.
import { assertZoneUrlsSafe } from './zone-url-guard';
// K-12 launch, lane B3 — a Fan Cam may not ask for a kiss where students are
// on screen. See fan-cam-guard.ts.
import { assertFanCamTextSchoolSafe } from './fan-cam-guard';
// M0-6 — version-restore fidelity: a snapshot zone carries every persisted
// column (sceneId included, defaultConfig as the stored JSON string). See
// version-snapshot.ts for why restoring used to lose both.
import { liveHoldsVersion, planVersionRestore, readSnapshotPages, serializeSnapshotConfig, snapshotMatchesLiveState, stateHeldByHistory, versionIdsToEvict, VERSION_HISTORY_LIMIT, type VersionState } from './version-snapshot';
// INJ-003 — the live-bound content gate (an Editor may not rewrite content
// that is already on a screen). Shared with playlists.controller.
import {
  actorNeedsApprovalToEditLiveContent,
  findLiveTemplateBinding,
  requiresApprovalException,
  auditBlockedLiveEdit,
} from '../submissions/live-content-gate';
import {
  TemplateNameOnlySchema, type TemplateNameOnlyInput,
  TemplateSceneUpdateSchema, type TemplateSceneUpdateInput,
  TemplateCreateSchema, type TemplateCreateInput,
  TemplateGenerateTouchSchema, type TemplateGenerateTouchInput,
  TemplateGenerateTouchCandidatesSchema, type TemplateGenerateTouchCandidatesInput,
  TemplateRefineSignageSchema, type TemplateRefineSignageInput,
  TemplateCreateFromCandidateSchema, type TemplateCreateFromCandidateInput,
  TemplateDuplicateSchema, type TemplateDuplicateInput,
  TemplateUpdateSchema, type TemplateUpdateInput,
  TemplateReplaceZonesSchema, type TemplateReplaceZonesInput,
  TemplateDocumentSchema, type TemplateDocumentInput,
  ConciergeChatSchema, type ConciergeChatInput,
  ConciergeReferenceUrlSchema, type ConciergeReferenceUrlInput,
  ConciergePosSelectionSchema,
  conciergeConnectablePos,
  type ConciergeDetectedPos,
  type ConciergePosBoundMenu,
  BoundedText,
  backgroundToPersist,
} from '@cms/api-types';
// AI DESIGNER BACKGROUND JOBS (2026-09-23) — generation as a persisted, replayable job.
import { HttpCode, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { playlistEmergencyUse, type EmergencyUseDb } from '../emergency/emergency-content-use';
import { DesignerJobsService, type DesignerJobStatus, type DesignerJobView } from './designer-jobs/designer-jobs.service';
import { buildDesignerJobRequest, replayableRequest } from './designer-jobs/designer-job-request';
import { planTemplateCopy, assertCopyComplete, remapTouchAction, type TemplateCopyPlan, type SourceZone } from './template-copy';
import { idempotentTemplateId, isUniqueViolation } from './copy-idempotency';
import { brandKitSnapshot, duplicateBrandKit, patchZoneIdentity, previousBrands, type ZoneIdentityOptions } from '../branding/brand-identity';
// AI board HISTORY (2026-09-23) — the list of finished batches (GET generate-designer/jobs).
import { DesignerJobHistoryQuerySchema, type DesignerJobHistoryQuery, type DesignerHistoryPage } from './designer-jobs/designer-job-history';

// AI DESIGNER (2026-06-28) — request schemas for the designer-grade full-HTML
// generation path. Kept inline (not in api-types) while the feature stabilizes.
//
// BRIEF-ECHO CONFIRM (2026-07-01, #268 item 3) — the shape the operator's
// confirmed (possibly hand-edited-via-chips) structured brief travels in.
// Shape-validated here; AiService.sanitizeClientDesignerBrief re-validates +
// truncates server-side too (defense in depth — never trust client shape
// alone for something that rides straight into the designer prompt).
const DesignerBriefSchema = z.object({
  occasion: z.string().max(400).optional().default(''),
  headline: z.string().max(400).optional().default(''),
  items: z.array(z.string().max(200)).max(30).optional().default([]),
  dateTime: z.string().max(400).optional().default(''),
  tone: z.string().max(400).optional().default(''),
  callToAction: z.string().max(400).optional().default(''),
}).passthrough();

// The palette arrives in three shapes (2026-09-22). The Concierge intake is
// spread straight into this request, and it says `palette: 'brand'` whenever
// the tenant has brand colors on file, or `{ colors: [...] }` when the chat
// named some — both used to 400 here, on exactly the no-website "standard
// items" run. 'brand' resolves to the tenant's saved palette server-side.
export const DesignerPaletteInputSchema = z.union([
  z.array(z.string().max(32)).max(12),
  z.literal('brand'),
  z.object({ colors: z.array(z.string().max(32)).max(12) }).passthrough(),
]);
export type DesignerPaletteInput = z.infer<typeof DesignerPaletteInputSchema>;

export const DesignerGenerateSchema = z.object({
  prompt: z.string().min(1).max(4000),
  screenWidth: z.number().int().positive().max(8192).optional(),
  screenHeight: z.number().int().positive().max(8192).optional(),
  vertical: z.string().max(40).optional(),
  palette: DesignerPaletteInputSchema.optional(),
  // What the board is FOR — the Concierge intake's purpose (welcome | menu |
  // promo | event | announcement | feature | photo-hero). Inferred when absent.
  purpose: z.string().max(40).optional(),
  // The operator explicitly asked for typical / sample items and has no menu:
  // generic names, empty price slots, no saved menu pulled in.
  sampleMenu: z.boolean().optional(),
  venueName: z.string().max(120).optional(),
  tagline: z.string().max(200).optional(),
  logoUrl: z.string().url().max(2000).optional(),
  heroImageUrl: z.string().url().max(2000).optional(),
  // 2026-09-23 — where the logo / photo came from (the Concierge reference that
  // won: an upload beats a POS photo beats the site's beats stock). The
  // Designer's Logo: / Photo: lines say it plainly, so a stock photo is never
  // captioned as the venue's own.
  heroImageSource: z.enum(['site', 'upload', 'pos', 'stock']).optional(),
  logoSource: z.enum(['site', 'upload']).optional(),
  content: z.string().max(8000).optional(),
  reference: z.string().max(4000).optional(),
  // 2026-09-22 — the operator pointed at their website and no menu could be
  // read there: a hand-entered price book must not stand in for it.
  siteMenuMissing: z.boolean().optional(),
  /** Which saved menu may ground the board: 'pos' (default — a POS-synced menu only), 'saved' (the operator picked their saved menu), 'none'. */
  menuSource: z.enum(['pos', 'saved', 'none']).optional(),
  // 2026-09-22 — the POS menu the operator picked in the Concierge's card. The
  // server builds the item list itself from THIS tenant's catalog for that
  // connection + sections (client `content` is ignored), and binds every row of
  // the board to its POS item.
  posSelection: ConciergePosSelectionSchema.optional(),
  count: z.number().int().min(1).max(3).optional(),
  // TAP TARGETS (2026-08-25) — the operator asked for touch / links / buttons in
  // their own words, so the board must carry [data-action] hot zones. The
  // DESTINATIONS are never taken from here: the player resolves each key against
  // the operator's own saved actionOverrides (W0-02), so this flag can only make
  // a board tappable, never point it anywhere.
  interactive: z.boolean().optional(),
  // #268 item 3 — the operator-confirmed brief from generate-designer/brief,
  // ridden straight into generation so it's not extracted a second time.
  brief: DesignerBriefSchema.optional(),
}).passthrough();
type DesignerGenerateInput = z.infer<typeof DesignerGenerateSchema>;

// #268 item 3 — the brief-extraction pre-flight request. Same fields the
// generate call would take that inform extraction (prompt/vertical/content);
// deliberately does NOT take palette/logo/etc — those don't change the READING
// of the brief, only its art direction.
const DesignerBriefRequestSchema = z.object({
  prompt: z.string().min(1).max(4000),
  vertical: z.string().max(40).optional(),
  content: z.string().max(8000).optional(),
}).passthrough();
type DesignerBriefRequestInput = z.infer<typeof DesignerBriefRequestSchema>;

const DesignerCreateSchema = z.object({
  name: z.string().max(120).optional(),
  // The AI-authored board HTML, re-sanitized server-side before persist.
  // PREFER htmlBase64: the global SanitizationPipe (APP_PIPE) runs
  // sanitize-html on EVERY request-body string and would strip the
  // <!doctype>/<head>/<style>/<script> out of a raw `html` field — gutting
  // the board to an unstyled fragment. A base64 payload has no HTML tags so
  // the pipe passes it through untouched; we decode + re-sanitize here.
  htmlBase64: z.string().min(260).max(560000).optional(),
  html: z.string().min(200).max(400000).optional(),
  screenWidth: z.number().int().positive().max(8192).optional(),
  screenHeight: z.number().int().positive().max(8192).optional(),
  // #268-1 keep-telemetry — the FE echoes these from the generate batch so
  // the TEMPLATE_CREATED audit row ties a KEEP to its generation batch /
  // candidate index / art direction. First-try keep rate = a DB query
  // joining AI_DESIGNER_CANDIDATES.details.batchId to these fields.
  batchId: z.string().max(64).optional(),
  candidateIndex: z.number().int().min(0).max(11).optional(),
  artDirection: z.string().max(80).optional(),
}).passthrough().refine((v) => !!(v.htmlBase64 || v.html), {
  message: 'html or htmlBase64 is required',
  path: ['htmlBase64'],
});
type DesignerCreateInput = z.infer<typeof DesignerCreateSchema>;

// "Edit with words" / dial-it-in for an existing AI-designer board. Same
// base64 transport rationale as create (the global pipe would gut a raw html).
const DesignerRefineSchema = z.object({
  instruction: z.string().min(1).max(500),
  htmlBase64: z.string().min(260).max(560000).optional(),
  html: z.string().min(200).max(400000).optional(),
  screenWidth: z.number().int().positive().max(8192).optional(),
  screenHeight: z.number().int().positive().max(8192).optional(),
  vertical: z.string().max(40).optional(),
}).passthrough().refine((v) => !!(v.htmlBase64 || v.html), {
  message: 'html or htmlBase64 is required',
  path: ['htmlBase64'],
});
type DesignerRefineInput = z.infer<typeof DesignerRefineSchema>;

// AI DESIGNER BACKGROUND JOBS (2026-09-23) — the job's create body IS the generate body, plus a
// client-generated idempotency key: `apiFetch` re-sends a POST after a network error, and an app
// switch mid-request used to start a SECOND paid batch. The same key returns the same job.
const DesignerJobIdempotencyKeySchema = z.string().min(8).max(100).regex(/^[A-Za-z0-9._:-]+$/);
export const DesignerJobStartSchema = DesignerGenerateSchema.extend({
  idempotencyKey: DesignerJobIdempotencyKeySchema.optional(),
});
type DesignerJobStartInput = z.infer<typeof DesignerJobStartSchema>;
// The server-side Regenerate takes nothing but its own idempotency key — the REQUEST is the one
// the job persisted, re-validated below.
export const DesignerJobAgainSchema = z
  .object({ idempotencyKey: DesignerJobIdempotencyKeySchema.optional() })
  .passthrough()
  .optional();
type DesignerJobAgainInput = z.infer<typeof DesignerJobAgainSchema>;
/** What `POST generate-designer/jobs` and `…/:id/again` answer (202). */
export interface DesignerJobStarted {
  jobId: string;
  status: DesignerJobStatus;
}

@Controller('api/v1/templates')
@UseGuards(JwtAuthGuard, RbacGuard)
export class TemplatesController {
  private readonly auditLogger = new Logger('TemplatesController');

  constructor(
    private readonly prisma: PrismaService,
    private readonly ai: AiService,
    // 2026-06-28 — Signage Concierge URL references. BrandingModule (imported
    // by app.module.ts) now exports the scraper so it's injectable here.
    private readonly brandingScraper: BrandingScraperService,
    // 2026-06-28 — IMAGERY wave. Re-host an external stock photo into our own
    // Supabase bucket on persist (durable + offline-cacheable on Taurus). The
    // storage service is a global app.module provider (stateless, env-driven).
    private readonly storage: SupabaseStorageService,
    // 2026-09-22 — POS-bound AI boards: the Concierge's POS context, the website
    // POS detector, and verifying a kept board's bindings against THIS tenant's
    // catalog. Exported by PosModule / IntegrationsModule (both imported by
    // AppModule). @Optional so the specs that construct this controller by hand
    // keep compiling.
    @Optional() private readonly pos?: PosService,
    @Optional() private readonly menu?: MenuService,
    @Optional() private readonly discovery?: IntegrationDiscoveryService,
    // 2026-09-22 — the Concierge reference's last-resort photo (Pexels at the
    // board's width). Optional so every existing test module still compiles;
    // absent ⇒ a fresh instance, which is inert without PEXELS_API_KEY.
    @Optional() private readonly stockImages?: StockImageService,
    // 2026-09-23 — AI Designer background jobs (generate-designer/jobs*). Exported by
    // DesignerJobsModule; @Optional so the specs that construct this controller by hand compile.
    @Optional() private readonly designerJobs?: DesignerJobsService,
    // 2026-09-23 — an uploaded reference's vision read, with its `role`.
    // Exported by AiModule; optional so hand-built controllers still compile
    // (absent ⇒ the upload is analysed through AiService, text-only as before).
    @Optional() private readonly altText?: AiAltTextService,
  ) {}

  /**
   * P0-4 (2026-05-28) — write a template mutation to the immutable
   * AuditLog. Before this, the entire templates module wrote ZERO audit
   * rows across 14+ mutating endpoints, so a bad admin could delete or
   * rewrite every layout in the tenant with no forensic trail.
   *
   * Best-effort (a DB hiccup must never fail the operator's save), but
   * NOT silent — a write failure logs at warn so a broken audit path is
   * visible rather than masquerading as covered. `AuditLog.tenantId` is
   * NOT NULL; every mutating template endpoint is gated by JwtAuthGuard
   * which loads `req.user.tenantId`, so it is always known here.
   */
  private async audit(
    req: any,
    action: 'TEMPLATE_CREATED' | 'TEMPLATE_UPDATED' | 'TEMPLATE_DELETED' | 'TEMPLATE_IMPORTED' | 'TEMPLATE_FORCE_UNLINKED',
    templateId: string | null,
    details: Record<string, unknown> = {},
  ): Promise<void> {
    const tenantId = req?.user?.tenantId;
    if (!tenantId) return; // defensive — guard guarantees this, but never throw
    try {
      await this.prisma.client.auditLog.create({
        data: {
          tenantId,
          userId: req?.user?.id ?? null,
          action,
          targetType: 'Template',
          targetId: templateId,
          details: JSON.stringify(details),
        },
      });
    } catch (e: any) {
      this.auditLogger.warn(`audit(${action}, ${templateId}) failed: ${e?.message ?? e}`);
    }
  }

  /**
   * C2 (Wave C — "Crush Canva" safety net, 2026-07-02) — optimistic-
   * concurrency staleness guard.
   *
   * Today, Save is a blind write: the metadata PUT and the zones
   * replace-all PUT both just overwrite whatever is in the row, with
   * no check that the row hasn't moved since the client loaded it. Two
   * tabs (or two operators) editing the same template silently
   * clobber each other — a stale tab's Ctrl-S erases the fresh tab's
   * saved work with zero warning
   * (docs/research/.../D6_MULTIPLAYER_DEFERRED.md itself names
   * "stale-write detection... as a stopgap" that was never built).
   *
   * This is exactly that stopgap, not multiplayer: the client sends
   * back the `updatedAt` it loaded (or last successfully saved);
   * if the row's CURRENT updatedAt is newer, someone else saved in
   * between and we reject with 409 + the real server value so the
   * builder can offer "Reload theirs / Overwrite."
   *
   * Backward compatible by construction: `expectedUpdatedAt` is
   * optional in the Zod schema, and this guard is a no-op whenever
   * it's null/undefined/unparseable — an older client that has never
   * heard of this field (or the explicit "Overwrite" retry, which
   * omits it on purpose) gets EXACTLY today's blind-write behavior.
   * Comparison is by timestamp equality after `Date.parse` (not
   * strict string equality) so a client that round-trips the ISO
   * string through JSON without reformatting it still matches.
   */
  private assertNotStale(
    current: { updatedAt: Date },
    expectedUpdatedAt: string | null | undefined,
  ): void {
    if (!expectedUpdatedAt) return; // field omitted — guard opts out, old behavior
    const expectedMs = Date.parse(expectedUpdatedAt);
    if (Number.isNaN(expectedMs)) return; // malformed value — fail OPEN, never block a save on a client bug
    const currentMs = current.updatedAt.getTime();
    if (currentMs > expectedMs) throw staleTemplateException(current.updatedAt);
  }

  /**
   * INJ-003 (2026-08-02) — the CONTRIBUTOR (Editor) publish gate, extended
   * from "new schedules" to "edits of already-live content".
   *
   * `schedules.controller.create()` states the intent plainly: *"CONTRIBUTOR
   * (Editor) schedules are ALWAYS staged as drafts — they cannot push content
   * live directly."* That gate only ever intercepted the creation of a NEW
   * schedule. It said nothing about EDITING a template that is already bound
   * to a live one — and every template write below (`update`,
   * `replaceZones`, `restoreVersion`) allows CONTRIBUTOR and checked only
   * tenant ownership + `isSystem`. So an Editor could take a board that was
   * already on a wall, rewrite its zones, and have the change ship to every
   * screen at the next manifest poll with zero review. That is the same
   * "push content live directly" the draft gate exists to prevent, just
   * through the back door.
   *
   * It stands in front of every write of an existing design that role can
   * reach: settings, layout and the whole document through
   * `loadTemplateForSave`, and `restoreVersion`. The other routes it can reach
   * make a new template.
   *
   * The live-bound definition, the fail-closed role test, the full
   * why-not-the-submission-queue analysis and the accepted residual risk
   * all live in ONE place — `submissions/live-content-gate.ts` — shared with
   * the identical gate on `PUT /playlists/:id/items`. Read that file before
   * changing anything here.
   */
  private async assertContributorMayEditLiveTemplate(req: any, templateId: string): Promise<void> {
    if (!actorNeedsApprovalToEditLiveContent(req?.user)) return;
    const binding = await findLiveTemplateBinding(this.prisma, req.user.tenantId, templateId);
    if (!binding) return;
    await auditBlockedLiveEdit(this.prisma, req, 'template', templateId, binding);
    throw requiresApprovalException('template', binding);
  }

  /**
   * C3 (Wave C — "Crush Canva" safety net, 2026-07-02) — write a
   * compact version snapshot and cap retention at the 5 most recent
   * rows per template, in the SAME transaction so the cap can never
   * observably slip (e.g. a crash between insert and cleanup leaving
   * 6+ rows around forever).
   *
   * Called once per logical builder Save — from `replaceZones`, the
   * LATER of the two PUTs the builder fires (metadata PUT, then zones
   * PUT), so the snapshot's `meta` already reflects both. A snapshot
   * failing must never fail the save itself (best-effort, like
   * `audit()` above) — losing a history row is far less bad than
   * losing the operator's actual edit.
   *
   * `meta` is intentionally the narrow subset of Template scalars the
   * builder edits (see TemplateVersion's schema doc comment) rather
   * than the whole row, so a version never drifts if unrelated
   * columns change shape later.
   */
  private async snapshotVersion(
    req: any,
    templateId: string,
    tenantId: string,
    zones: unknown,
    meta: Record<string, unknown>,
    opts: { keepVersionId?: string | null; liveBefore?: VersionState | null } = {},
  ): Promise<void> {
    try {
      // Doc/impl mismatch fix (2026-07-03, overnight adversarial review) —
      // this used to be three sequential non-atomic awaits, so a crash (or
      // just two concurrent saves interleaving) between the insert and the
      // cleanup could leave 6+ rows around forever, contradicting the "cap
      // can never observably slip" claim above. Wrapping create+findMany+
      // deleteMany in one interactive $transaction makes the doc true:
      // either the whole snapshot-and-evict operation lands, or none of it
      // does. Interactive (callback) form because deleteMany's `where`
      // depends on findMany's result — the array form of $transaction can't
      // express that dependency. The outer try/catch is unchanged: a
      // failure anywhere inside the transaction still only logs (same
      // best-effort discipline as audit()) and never fails the caller's save.
      await (this.prisma.client as any).$transaction((tx: any) =>
        this.writeVersionRow(tx, req, templateId, tenantId, zones, meta, opts.keepVersionId, opts.liveBefore),
      );
    } catch (e: any) {
      this.auditLogger.warn(`snapshotVersion(${templateId}) failed: ${e?.message ?? e}`);
    }
  }

  /**
   * The body of a version write, run inside the caller's transaction:
   * `snapshotVersion` (best-effort, its own transaction) and restoreVersion's
   * safety copy (inside the restore's transaction, so a restore that fails
   * leaves the history exactly as it was). Returns whether a row was written.
   *
   * 2026-12-14 (owner-reported defects):
   *  - The template row is locked first (SELECT … FOR UPDATE), so two version
   *    writes for one template run one after the other. Without it two saves
   *    at the limit each saw six rows, each deleted the same oldest one, and
   *    the history ended with six.
   *  - Nothing is written when the state equals the newest version (zones,
   *    the recorded settings and the pages read here, compared exactly as the
   *    restore's drift check compares them — `snapshotMatchesLiveState`; zone
   *    ids are not compared, so a save that re-made the same rows under new
   *    ids is still "the same"). Saving an unchanged design five times used
   *    to push all five real versions out. A skipped write deletes nothing.
   *  - `keepVersionId` (only a version of THIS template and tenant) is never
   *    the one that leaves when the history is over its limit — the oldest
   *    other version goes instead (`versionIdsToEvict`). "Save, then restore"
   *    on the oldest of five used to delete the very version it then restored.
   *
   * 2026-12-15 (defect found in review) — nor when the state equals the
   * version the live design was restored from (`liveBefore`: the design as it
   * was before this write; `stateHeldByHistory`). History → restore version 3
   * · edit · Undo · Save used to write a second copy of version 3 and push the
   * oldest out.
   */
  private async writeVersionRow(
    tx: any,
    req: any,
    templateId: string,
    tenantId: string,
    zones: unknown,
    meta: Record<string, unknown>,
    keepVersionId?: string | null,
    liveBefore?: VersionState | null,
  ): Promise<{ written: boolean }> {
    await tx.$queryRaw`SELECT id FROM templates WHERE id = ${templateId} AND tenant_id = ${tenantId} FOR UPDATE`;
    // 2026-12-12 (owner-reported bug) — the version records the template's
    // pages too (`meta.pages`, JSON — no migration): its zones and links
    // name pages by id, and restoring after a page was deleted needs the
    // page itself back (version-snapshot.ts `planVersionRestore`).
    const pages = await tx.templateScene.findMany({
      where: { templateId },
      orderBy: { sortOrder: 'asc' },
      select: { id: true, name: true, sortOrder: true, isDefault: true },
    });
    const newest = await tx.templateVersion.findFirst({
      where: { templateId, tenantId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { zones: true, meta: true },
    });
    const state: VersionState = { zones: zones as any, meta: { ...meta, pages } };
    if (Array.isArray(zones) && snapshotMatchesLiveState(newest, zones as any, state.meta)) {
      return { written: false };
    }
    if (liveBefore && Array.isArray(zones)) {
      // Read after the lock, in this transaction: every version of this
      // template, newest first, the same order retention uses.
      const listed: Array<{ zones: unknown; meta: unknown }> = await tx.templateVersion.findMany({
        where: { templateId, tenantId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { zones: true, meta: true },
      });
      if (stateHeldByHistory(listed, state, liveBefore)) return { written: false };
    }
    await tx.templateVersion.create({
      data: {
        templateId,
        tenantId,
        byUserId: req?.user?.id ?? null,
        zones: zones as any,
        meta: { ...meta, pages } as any,
      },
      select: { id: true },
    });
    // Keep only the newest five (including the one just created), sparing the
    // version the caller named. Read in the same transaction, after the lock.
    const rows: Array<{ id: string }> = await tx.templateVersion.findMany({
      where: { templateId, tenantId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true },
    });
    const evict = versionIdsToEvict(rows.map((r) => r.id), keepVersionId);
    if (evict.length > 0) {
      await tx.templateVersion.deleteMany({
        where: { templateId, tenantId, id: { in: evict } },
      });
    }
    return { written: true };
  }

  // ───────────────────────────────────────────────────────
  // BRAND INHERITANCE HELPER (2026-05-04)
  // ───────────────────────────────────────────────────────
  // Operator: "i have added the branding to the templates multiple
  // times now but it doesnt seem to save that...should it or do you
  // need to add that every new template you make?"
  //
  // Before this fix new templates ignored TenantBranding entirely —
  // the operator had to open BrandKitPanel inside every template and
  // re-detect the brand for each one. That's correct per-template
  // override behavior, but the DEFAULT for a new template should be
  // "inherits the tenant brand" not "blank slate."
  //
  // This helper reads TenantBranding once and returns the values to
  // seed into Template.bgColor / Template.brandKit / per-zone
  // defaultConfig.color + fontFamily. ONLY fills blanks — if the
  // request body or source preset already supplied a color/font, we
  // keep it. That preserves intent on duplicate-from-preset (which
  // has its own carefully-chosen palette) while still branding bare
  // new templates that have no opinion.
  /**
   * The Designer's palette from any of its three request shapes (2026-09-22):
   * a hex list as-is; `{ colors }` unwrapped; `'brand'` → this tenant's saved
   * palette (primary, accent, ink, surface). A tenant with no palette on file
   * gets `undefined`, and the model chooses — never a 400.
   */
  async resolveDesignerPalette(tenantId: string, input: DesignerPaletteInput | undefined): Promise<string[] | undefined> {
    if (!input) return undefined;
    if (Array.isArray(input)) return input.length ? input : undefined;
    if (input === 'brand') {
      const brand = await this.getBrandDefaults(tenantId);
      const colors = designerPaletteFromBrand(brand.palette);
      return colors.length ? colors : undefined;
    }
    const colors = Array.isArray(input.colors) ? input.colors.filter((c) => typeof c === 'string' && c.trim()) : [];
    return colors.length ? colors : undefined;
  }

  private async getBrandDefaults(tenantId: string): Promise<{
    surface: string | null;
    ink: string | null;
    fontHeading: string | null;
    fontBody: string | null;
    brandKit: any | null;
    // 2026-05-07 — surface displayName for HS preset auto-fill so a
    // freshly-cloned varsity / broadcast / yearbook template reads as
    // the tenant's actual school instead of the placeholder
    // "WESTRIDGE WILDCATS" defaults.
    displayName: string | null;
    tagline: string | null;
    logoUrl: string | null;
    palette: any | null;
  }> {
    const b = await this.prisma.client.tenantBranding.findUnique({
      where: { tenantId },
      select: {
        palette: true,
        fontHeading: true,
        fontBody: true,
        logoUrl: true,
        logoSvgInline: true,
        faviconUrl: true,
        displayName: true,
        tagline: true,
        sourceUrl: true,
        scrapedAt: true,
        fontHeadingUrl: true,
        fontBodyUrl: true,
      },
    }).catch(() => null);
    if (!b) return { surface: null, ink: null, fontHeading: null, fontBody: null, brandKit: null, displayName: null, tagline: null, logoUrl: null, palette: null };
    const palette = (b.palette as any) || {};
    const surface = palette.surface || palette.surfaceAlt || null;
    const ink = palette.ink || null;
    // Compose a Template.brandKit JSON identical in shape to what
    // BrandKitPanel writes via /branding/templates/:id/adopt, so the
    // editor's "this template's brand" preview lights up immediately.
    // The same snapshot apply-to-templates writes (brand-identity.ts),
    // tagline included, so a later rebrand recognises what this one stamped.
    const brandKit = brandKitSnapshot({ ...b, palette });
    return {
      surface,
      ink,
      fontHeading: b.fontHeading,
      fontBody: b.fontBody,
      brandKit,
      displayName: b.displayName,
      tagline: b.tagline ?? null,
      logoUrl: b.logoUrl ?? null,
      palette,
    };
  }

  /**
   * Merge brand defaults into a zone's defaultConfig only where blank.
   *
   * 2026-05-07 — operator: "our HS templates are not great looking
   * and they are all broken, no hotspots editable data".
   *
   * For HS_* widget types specifically, also fill in the school
   * identity placeholders (schoolName, schoolInitials, mascot
   * greeting) from the tenant's branding so a fresh template clone
   * reads as the tenant's actual school instead of the placeholder
   * "WESTRIDGE WILDCATS" defaults baked into the widget.
   *
   * Strict fill-blanks rule preserved — only writes a field when the
   * preset's defaultConfig didn't already specify one, or (identity keys
   * only) when it still holds the widget's own registered placeholder.
   * Operator can still override anything via the PropertiesPanel.
   */
  private applyBrandToZoneConfig(
    raw: any,
    brand: {
      ink: string | null;
      fontHeading: string | null;
      displayName?: string | null;
      tagline?: string | null;
      logoUrl?: string | null;
      palette?: any | null;
    },
    widgetType?: string,
    // Generic placeholders ('WILDCATS', 'WHS', 'CENTRAL ADMINISTRATION'):
    // the duplicate passes the SOURCE template's brand history (a copy keeps
    // what the source's own rebrand would keep; those values are not made
    // replaceable); POST /templates and the AI generator pass
    // genericPlaceholders: false (their zones may be the tenant's own: Save
    // as copy, import, text the AI took from the tenant's prompt).
    identityOpts: ZoneIdentityOptions = {},
  ): any {
    const cfg = (() => {
      if (!raw) return {};
      if (typeof raw === 'string') {
        try { return JSON.parse(raw); } catch { return {}; }
      }
      return { ...raw };
    })();
    if (brand.ink && cfg.color === undefined) cfg.color = brand.ink;
    if (brand.fontHeading && cfg.fontFamily === undefined) cfg.fontFamily = brand.fontHeading;

    // 2026-05-26 audit fix — paint the tenant palette onto widgets
    // that read accentColor (restaurant menu boards, retail grids,
    // sports composite elements, fitness widgets, themed clocks /
    // tickers). Strict fill-blanks: only writes when the preset's
    // own designed accent was undefined, so existing-customized zones
    // stay untouched. accentColor is a near-universal widget key
    // across all of those packs — grep
    //   apps/web/src/components/widgets -rn 'c.accentColor\|config.accentColor'
    // returns 60+ consumers spanning restaurant, retail, sports,
    // fitness, themed clock, weather, ticker, motivational, music.
    const palette = brand.palette || {};
    if (palette.accent && cfg.accentColor === undefined) {
      cfg.accentColor = palette.accent;
    }

    // HS-specific identity fill: every HS widget shares the same
    // school-identity field names (schoolName, schoolInitials,
    // schoolEst, department, greetingEyebrow). Pre-populate with the
    // tenant's brand so the demo doesn't open with placeholder text.
    if (widgetType?.startsWith('HS_') && brand.displayName) {
      // schoolName (uppercased) + schoolInitials are filled by the shared
      // identity pass below (brand-identity.ts), same fill-blanks rule.
      // Mascot/team-name greeting eyebrow — best-guess from the
      // displayName. "Buena Park High School Bulldogs" → "BULLDOGS".
      // "Lincoln HS" → falls through (no extractable mascot).
      const mascotMatch = brand.displayName.match(/\b(eagles?|tigers?|lions?|bulldogs?|wildcats?|panthers?|knights?|spartans?|trojans?|warriors?|raiders?|cougars?|huskies|hawks?|falcons?|bears?|wolves|patriots?|chargers?|broncos?|mustangs?|cavaliers?|cardinals?|jaguars?|rams?|titans?|vikings?|pirates?|crusaders?|saints?|angels?|owls?|sharks?|dragons?|phoenix|colts?|hornets?|stallions?|rebels?|generals?|royals?|comets?|jets?|stars?|sun\s*devils?|gators?|terriers?|gophers?|gauchos?|aggies)\b/i);
      const mascot = mascotMatch?.[1]?.toUpperCase();
      if (cfg.greetingEyebrow === undefined && mascot) {
        cfg.greetingEyebrow = `GOOD MORNING, ${mascot}`;
      }
      // Department label — leave blank unless the widget has a way to
      // derive it (most don't).

      // Optional brand-color tints for HS widgets that read primary/
      // accent from config. Strict fill-blanks; preset's own theme
      // wins. (palette is the same hoisted var declared above for
      // the cross-widget accentColor pass.)
      if (palette.primary && cfg.brandPrimary === undefined) cfg.brandPrimary = palette.primary;
      if (palette.accent && cfg.brandAccent === undefined) cfg.brandAccent = palette.accent;
    }

    // Identity (2026-11-23): the organisation name, tagline, initials and
    // logo into board text fields / logo slots and the keys each themed
    // widget's renderer reads (the WIDGET_IDENTITY_KEYS registry in
    // @cms/api-types: LOGO, HS_*, MS_*, FITNESS_*, ANIMATED_*, and schoolName
    // widgets). A new template has no previous brand, so this fills blanks
    // only — a preset's or the request's own text wins unless it is a
    // registered renderer placeholder (sample text nobody typed, such as
    // HS_VARSITY's "WESTRIDGE WILDCATS"), which the organisation's identity
    // replaces. A GENERIC placeholder (a word a tenant could type as their
    // own: 'WILDCATS', 'WHS', 'CENTRAL ADMINISTRATION') is replaced only when
    // the zones cannot hold the tenant's typed text (see identityOpts).
    if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return cfg;
    return patchZoneIdentity({ widgetType: widgetType || '', cfg }, brand, null, 'fill-blanks', identityOpts).cfg;
  }

  // ───────────────────────────────────────────────────────
  // LIST — tenant templates + system presets
  // ───────────────────────────────────────────────────────

  @Get()
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN, AppRole.CONTRIBUTOR)
  // Gallery cache — `private` because the list is tenant-scoped (each
  // tenant sees their own templates + system presets matching their
  // vertical). 30s fresh window covers the common "click into a
  // template, hit back, see the gallery again" flow without an extra
  // round trip; SWR window keeps the gallery instant for ~2 minutes
  // after that while a background refresh fires. Verified: this
  // endpoint was 17-22s end-to-end on a 97-template tenant before the
  // payload trim that landed alongside this header (2026-05-09 perf
  // fix), the cache turns the second visit into a 0-RTT load.
  @Header('Cache-Control', 'private, max-age=30, stale-while-revalidate=120')
  async list(
    @Request() req: any,
    @Query('category') category?: string,
    @Query('status') status?: string,
    @Query('includeSystem') includeSystem?: string,
  ) {
    const tenantId = req.user.tenantId;

    // Resolve caller's vertical so we only surface templates that
    // belong in their product surface. A gym tenant must never see
    // EDU templates in the gallery and vice-versa — that was the
    // user feedback after the first fitness commit mixed the two.
    // Super-admins see everything when they switch into a tenant;
    // the tenant-switch endpoint stamps their session with the
    // target tenant's vertical, so this check works for them too.
    let callerVertical = 'K12';
    try {
      const tenant = await this.prisma.client.tenant.findUnique({
        where: { id: tenantId },
        select: { vertical: true } as any,
      });
      callerVertical = (tenant as any)?.vertical || 'K12';
    } catch {
      callerVertical = 'K12';
    }

    const where: any = {
      AND: [
        {
          OR: [
            { tenantId },
            // Always include system templates so teachers see presets
            ...(includeSystem !== 'false' ? [{ isSystem: true }] : []),
          ],
        },
        // Vertical gate: tenant templates are always shown (they
        // belong to this tenant); system templates must match the
        // caller's vertical. The `OR` expands both sides so a gym
        // still sees its own custom templates even if one slipped
        // through with a non-fitness vertical tag.
        {
          OR: [
            { tenantId }, // tenant's own — always theirs
            // System presets matching the caller's vertical. A preset can
            // be dual-tagged (pipe-delimited `Template.vertical`, e.g.
            // "QSR|RESTAURANT") so verticalMatchOr expands to match the
            // caller's single vertical anywhere in that list.
            { AND: [{ isSystem: true }, { OR: verticalMatchOr(callerVertical) }] },
          ],
        },
      ],
    };

    if (category) where.category = category;
    if (status) {
      where.status = status;
    } else {
      // Gallery must never show ARCHIVED templates. The boot seed
      // archives stale / deduplicated system presets via
      // ensure-system-presets.ts so the IDs stay referenceable by
      // older playlists, but they MUST disappear from the gallery
      // list so teachers don't see the 2025 draft next to the 2026
      // final. Explicit ?status=archived still works for admin UIs.
      where.AND.push({ status: { not: 'ARCHIVED' as any } });
    }

    // Payload trim (2026-05-09 — perf fix). Production smoke test had
    // /api/v1/templates returning 1-3 MB across 97 templates and the
    // gallery time-to-tiles was 17-22s. The thumbnails NEED zones +
    // defaultConfig (ScaledTemplateThumbnail renders the actual widget
    // tree at scale), but the gallery does NOT need:
    //   • Template.brandKit (JSON, sometimes 5-20 KB per row — only the
    //     builder reads this)
    //   • Template.thumbnail (legacy data URL, never used in v1 — the
    //     scaled live preview replaced it)
    //   • Template.isTouchEnabled / idleResetMs (builder-only)
    //   • TemplateZone.touchAction (builder-only Json blob)
    //   • TemplateZone.name (gallery shows widget names from registry,
    //     not zone display names)
    //   • Tenant / createdBy joins (never accessed in the gallery)
    // Switch from `include` to explicit `select` to enforce the trim
    // at the SQL layer — Prisma generates a SELECT with just these
    // columns, the JSON serializer never touches the rest. The
    // single-template `:id` endpoint below stays untouched (the
    // builder still needs everything).
    const templates = await this.prisma.client.template.findMany({
      where,
      select: {
        id: true,
        tenantId: true,
        name: true,
        description: true,
        category: true,
        orientation: true,
        schoolLevel: true,
        vertical: true,
        screenWidth: true,
        screenHeight: true,
        isSystem: true,
        status: true,
        bgColor: true,
        bgImage: true,
        bgGradient: true,
        createdAt: true,
        updatedAt: true,
        zones: {
          orderBy: { sortOrder: 'asc' },
          select: {
            id: true,
            widgetType: true,
            x: true,
            y: true,
            width: true,
            height: true,
            zIndex: true,
            sortOrder: true,
            defaultConfig: true,
            // 2026-12-02 — which page the zone is on, so a card thumbnail can
            // draw the START page of a touch template instead of every page
            // on top of the others. One short id per zone.
            sceneId: true,
          },
        },
        // …and which page is the start page (three small fields per page;
        // most templates have none).
        scenes: { orderBy: { sortOrder: 'asc' }, select: { id: true, isDefault: true, sortOrder: true } },
        // playlists: how many playlists use this as their layout. The gallery
        // reads it so the delete confirm can say "in use" up front (one popup)
        // instead of a generic confirm followed by a second "delete anyway".
        _count: { select: { zones: true, playlists: true } },
      },
      orderBy: [{ isSystem: 'desc' }, { updatedAt: 'desc' }],
    });
    return templates.map(mapTemplate);
  }

  // ───────────────────────────────────────────────────────
  // GET — single template with all zones
  // ───────────────────────────────────────────────────────

  @Get('backdrops')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN, AppRole.CONTRIBUTOR)
  // Lightweight endpoint for backdrop swatch picker — only 5 fields per
  // template, no zones, no parsing. Caches for 5 min; the picker rarely
  // changes backdrops on existing templates.
  @Header('Cache-Control', 'private, max-age=300, stale-while-revalidate=1800')
  async getBackdrops(@Request() req: any) {
    const tenantId = req.user.tenantId;

    // Resolve caller's vertical — same as GET /templates list()
    let callerVertical = 'K12';
    try {
      const tenant = await this.prisma.client.tenant.findUnique({
        where: { id: tenantId },
        select: { vertical: true } as any,
      });
      callerVertical = (tenant as any)?.vertical || 'K12';
    } catch {
      callerVertical = 'K12';
    }

    const templates = await this.prisma.client.template.findMany({
      where: {
        AND: [
          {
            OR: [
              { tenantId },
              { isSystem: true },
            ],
          },
          {
            OR: [
              { tenantId },
              // Dual-tag aware (see list() above) — matches the caller's
              // vertical anywhere in a pipe-delimited `Template.vertical`.
              { AND: [{ isSystem: true }, { OR: verticalMatchOr(callerVertical) }] },
            ],
          },
          { status: { not: 'ARCHIVED' as any } },
        ],
      },
      select: {
        id: true,
        name: true,
        bgColor: true,
        bgGradient: true,
        bgImage: true,
      },
      orderBy: [{ isSystem: 'desc' }, { updatedAt: 'desc' }],
    });

    return templates;
  }

  @Get('system/presets')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN, AppRole.CONTRIBUTOR)
  // Immutable in-memory catalog — filtered by caller's vertical so a
  // gym tenant gets the fitness preset list and an EDU tenant gets
  // the K-12 list. Cache is `private` (per-user) to respect that
  // scoping at the edge.
  @Header('Cache-Control', 'private, max-age=600, stale-while-revalidate=3600')
  async getSystemPresets(@Request() req: any) {
    let vertical = 'K12';
    try {
      const tenant = await this.prisma.client.tenant.findUnique({
        where: { id: req.user.tenantId },
        select: { vertical: true } as any,
      });
      vertical = (tenant as any)?.vertical || 'K12';
    } catch { /* default to K12 */ }
    // 2026-05-03 — operator: "I logged in as the gym user and it's all
    // school still." Tenant verticals are tagged 'GYM' (per the VenueOS
    // rebrand in 2026-05-02), but this endpoint was still checking the
    // old sprint-plan name 'FITNESS'. Result: gym tenants got the K-12
    // preset list. Accept BOTH spellings so existing 'FITNESS' tenants
    // (if any) keep working AND new 'GYM' tenants see the right catalog.
    if (vertical === 'GYM' || vertical === 'FITNESS') return FITNESS_TEMPLATE_PRESETS;
    return SYSTEM_TEMPLATE_PRESETS;
  }

  @Get('widget-types')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN, AppRole.CONTRIBUTOR)
  // Pure static JSON catalog — same for every tenant. `public` lets
  // the Vercel edge + any upstream CDN cache-share this payload
  // across users instead of fetching it per-user as `private` did.
  @Header('Cache-Control', 'public, max-age=600, stale-while-revalidate=3600')
  async getWidgetTypes() {
    return WIDGET_TYPE_CATALOG;
  }

  /**
   * Traverse playlists → active schedules → screens for a set of playlist
   * ids (Templates Gallery v1, 2026-08-31). `activeNow` means "an active
   * schedule row whose date range covers now, whose day list (when set)
   * includes today in UTC, AND — when the schedule sets an hour-level
   * window — that window is evaluated by `evaluateScheduleEligibility`,
   * which fails CLOSED rather than compare it to the server's UTC clock
   * (2026-09-01, Codex truth audit: an 8–10am template used to be able to
   * read LIVE at 10pm; see schedule-eligibility.ts for why the server has
   * no reliable basis to check an hour window at all). A calendar claim
   * even at its strongest, never an on-glass claim; the gallery's LIVE pill
   * copy is written against exactly that.
   */
  private async playlistReach(playlistIds: string[]) {
    if (playlistIds.length === 0) {
      return { byPlaylist: new Map<string, { screens: Set<string>; tenants: Set<string>; activeNow: boolean }>() };
    }
    const now = new Date();
    const schedules = await this.prisma.client.schedule.findMany({
      where: {
        playlistId: { in: playlistIds },
        isActive: true,
        startTime: { lte: now },
        OR: [{ endTime: null }, { endTime: { gte: now } }],
      },
      select: {
        playlistId: true, screenId: true, screenGroupId: true, daysOfWeek: true,
        timeStart: true, timeEnd: true, startTime: true, endTime: true,
      },
    });
    const groupIds = [...new Set(schedules.map((s) => s.screenGroupId).filter(Boolean))] as string[];
    const groupScreens = groupIds.length
      ? await this.prisma.client.screen.findMany({
          where: { screenGroupId: { in: groupIds } },
          select: { id: true, tenantId: true, screenGroupId: true },
        })
      : [];
    const byGroup = new Map<string, Array<{ id: string; tenantId: string | null }>>();
    for (const s of groupScreens) {
      const list = byGroup.get(s.screenGroupId as string) ?? [];
      list.push({ id: s.id, tenantId: s.tenantId });
      byGroup.set(s.screenGroupId as string, list);
    }
    const pinnedIds = [...new Set(schedules.map((s) => s.screenId).filter(Boolean))] as string[];
    const pinned = pinnedIds.length
      ? await this.prisma.client.screen.findMany({
          where: { id: { in: pinnedIds } },
          select: { id: true, tenantId: true },
        })
      : [];
    const pinnedById = new Map(pinned.map((s) => [s.id, s]));

    const byPlaylist = new Map<string, { screens: Set<string>; tenants: Set<string>; activeNow: boolean }>();
    for (const sc of schedules) {
      const slot = byPlaylist.get(sc.playlistId) ?? { screens: new Set(), tenants: new Set(), activeNow: false };
      const reached: Array<{ id: string; tenantId: string | null }> = [];
      if (sc.screenId && pinnedById.has(sc.screenId)) reached.push(pinnedById.get(sc.screenId)!);
      if (sc.screenGroupId) reached.push(...(byGroup.get(sc.screenGroupId) ?? []));
      for (const r of reached) {
        slot.screens.add(r.id);
        if (r.tenantId) slot.tenants.add(r.tenantId);
      }
      if (isEligibleNow(sc, now)) slot.activeNow = true;
      byPlaylist.set(sc.playlistId, slot);
    }
    return { byPlaylist };
  }

  /**
   * Per-template usage for the gallery's cards, in ONE request (a per-card
   * endpoint would be an N+1 for a 100-template tenant). Only the tenant's
   * OWN templates — presets carry no usage by definition.
   */
  @Get('usage-summary')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN, AppRole.CONTRIBUTOR)
  async usageSummary(@Request() req: any) {
    const tenantId = req.user.tenantId as string;
    const playlists = await this.prisma.client.playlist.findMany({
      where: { tenantId, templateId: { not: null } },
      select: { id: true, templateId: true },
    });
    const { byPlaylist } = await this.playlistReach(playlists.map((p) => p.id));

    const byTemplate: Record<string, { playlists: number; screensReached: number; activeNow: boolean }> = {};
    for (const p of playlists) {
      const t = p.templateId as string;
      const slot = (byTemplate[t] ??= { playlists: 0, screensReached: 0, activeNow: false });
      slot.playlists += 1;
    }
    // Screen sets fold per template as a UNION across its playlists — two
    // playlists reaching the same screen must count it once.
    const screenSets = new Map<string, Set<string>>();
    for (const p of playlists) {
      const t = p.templateId as string;
      const reach = byPlaylist.get(p.id);
      if (!reach) continue;
      const set = screenSets.get(t) ?? new Set<string>();
      for (const s of reach.screens) set.add(s);
      screenSets.set(t, set);
      if (reach.activeNow) byTemplate[t].activeNow = true;
    }
    for (const [t, set] of screenSets) byTemplate[t].screensReached = set.size;

    return { byTemplate };
  }

  /** Fresh deletion impact; this route reads only and never attempts a delete. */
  @Get(':id/usage')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
  )
  async deletionUsage(
    @Request() req: { user: { tenantId: string } },
    @Param('id') id: string,
  ) {
    const tenantId = req.user.tenantId as string;
    const template = await this.prisma.client.template.findFirst({
      where: { id, tenantId },
      select: { id: true },
    });
    if (!template)
      throw new HttpException(
        { code: 'TEMPLATE_NOT_FOUND', message: 'Not found' },
        HttpStatus.NOT_FOUND,
      );
    const refs = await this.prisma.client.playlist.findMany({
      where: { templateId: id, tenantId },
      select: { id: true, name: true },
    });
    const ids = refs.map((p) => p.id);
    const { byPlaylist } = await this.playlistReach(ids);
    const screens = new Set<string>();
    const locations = new Set<string>();
    for (const reach of byPlaylist.values()) {
      for (const screen of reach.screens) screens.add(screen);
      for (const location of reach.tenants) locations.add(location);
    }
    return {
      playlists: refs.slice(0, 6),
      total: refs.length,
      screensReached: screens.size,
      locations: locations.size,
      protectedEmergency:
        ids.length > 0 &&
        !!(await playlistEmergencyUse(
          this.prisma.client as unknown as EmergencyUseDb,
          ids,
        )),
    };
  }

  @Get(':id')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN, AppRole.CONTRIBUTOR)
  async get(@Request() req: any, @Param('id') id: string) {
    // ten-ok: tenant scope IS applied — the `OR` below is `[{ tenantId: caller },
    // { isSystem: true }]`. System presets carry no tenant and are readable by every
    // tenant by design; everything else is the caller's own row. The static gate
    // only inspects top-level `where` keys, so it cannot see the OR arm.
    const template = await this.prisma.client.template.findFirst({
      where: {
        id,
        OR: [{ tenantId: req.user.tenantId }, { isSystem: true }],
      },
      include: {
        zones: { orderBy: { sortOrder: 'asc' } },
        // 2026-05-12 — Phase D2 multi-scene model. Single-template
        // detail now includes the scenes list so the builder can
        // render the scene panel without a second round trip. Player
        // also uses this on goto-template navigation.
        scenes: { orderBy: { sortOrder: 'asc' } } as any,
        createdBy: { select: { id: true, email: true, role: true } },
      } as any,
    });
    if (!template) throw new HttpException({ code: 'TEMPLATE_NOT_FOUND', message: 'Not found' }, HttpStatus.NOT_FOUND);
    return mapTemplate(template);
  }

  /**
   * 2026-05-14 — Player-facing template fetch for `goto-template`
   * touch navigation. Separate from `GET :id` because the regular
   * endpoint is RBAC-gated to user roles (SUPER_ADMIN /
   * DISTRICT_ADMIN / SCHOOL_ADMIN / CONTRIBUTOR) — the device JWT a
   * kiosk player carries has `kind: 'device'` with no user role, so
   * every `goto-template` action on a real kiosk silently 403'd. The
   * touch-diag toast showed "dispatcher fired: goto-template" with
   * a target ID, then nothing rendered.
   *
   * This `:id/playback` variant accepts device JWTs and scopes the
   * lookup by the device's bound screen → tenant. System templates
   * are visible to every device. Tenant-owned templates only fetch
   * if the device's screen.tenantId matches the template's tenantId
   * (or template.isSystem). 404 on mismatch — no existence-leak.
   *
   * User JWTs also work (same auth class is decoded by JwtAuthGuard);
   * for those we fall back to the same tenantId scoping as `GET :id`.
   * No new `@RequireRoles` here on purpose — RBAC is enforced by the
   * scope check in the where clause rather than the decorator, since
   * device JWTs have no role to compare against.
   */
  @Get(':id/playback')
  async getForPlayback(@Request() req: any, @Param('id') id: string) {
    const u = req.user || {};
    let scopeTenantId: string | null = null;
    if (u.kind === 'device') {
      // Look up the bound screen and resolve its tenant.
      // ten-ok: identity-derived self-lookup — `u.sub` IS the authenticated device's own
      // screen id from its verified device JWT. This read resolves the tenant scope that
      // the template query below is then constrained by; there is no narrower predicate.
      const screen = await this.prisma.client.screen.findUnique({
        where: { id: u.sub },
        select: { tenantId: true, status: true },
      });
      if (!screen || screen.status === 'REVOKED') {
        throw new HttpException({ code: 'TEMPLATE_DEVICE_INVALID', message: 'Device invalid' }, HttpStatus.FORBIDDEN);
      }
      scopeTenantId = screen.tenantId ?? null;
    } else if (u.role === AppRole.SUPER_ADMIN) {
      // SUPPORT ACCESS (2026-10-11): a super admin is scoped to the workspace
      // their session is stamped with (which the global gate has already
      // proved reachable) — never "every tenant's templates".
      scopeTenantId = u.tenantId || u.schoolId || u.districtId || '__no_tenant__';
    } else {
      scopeTenantId = u.schoolId || u.tenantId || u.districtId || null;
      if (!scopeTenantId) {
        // No tenant context at all → only system templates are
        // visible. This matches the existing GET :id behavior for
        // tenant-less users (none today, but defensive).
        scopeTenantId = '__no_tenant__';
      }
    }
    // A SYSTEM preset has tenantId=NULL, so it can never match an equality filter;
    // scoping happens in the OR below (tenant's own rows OR isSystem), and a caller
    // with no tenant scope is restricted to system presets only.
    // ten-ok: scoped via the OR clause below rather than a top-level tenantId filter
    const template = await this.prisma.client.template.findFirst({
      where: {
        id,
        // 2026-07-25 — the tenant-less branch used to be
        // `[{ isSystem: true }, { tenantId: { not: null } }]`, which matches
        // ANY tenant's template — a cross-tenant read for anyone holding a
        // token without a tenantId (e.g. a device JWT). A caller with no tenant
        // scope may only see SYSTEM presets.
        OR: scopeTenantId
          ? [{ tenantId: scopeTenantId }, { isSystem: true }]
          : [{ isSystem: true }],
      },
      include: {
        zones: { orderBy: { sortOrder: 'asc' } },
        scenes: { orderBy: { sortOrder: 'asc' } } as any,
      } as any,
    });
    if (!template) {
      // 404 not 403 — same existence-leak avoidance pattern the
      // manifest endpoint uses for cross-tenant requests.
      throw new HttpException({ code: 'TEMPLATE_NOT_FOUND', message: 'Template not found' }, HttpStatus.NOT_FOUND);
    }
    return mapTemplate(template);
  }

  // ───────────────────────────────────────────────────────
  // Phase D2 multi-scene CRUD — operators add/rename/reorder/delete
  // scenes inside a template. Every template has at minimum one
  // is_default=true scene (auto-created by the migration); the
  // controller blocks deletion of that scene to keep the invariant.
  //
  // All endpoints scope by `tenantId` so an operator from Tenant A
  // can't enumerate or mutate scenes on a Tenant B template (system
  // templates accept reads via the same OR pattern as the existing
  // get, but writes require ownership).
  // ───────────────────────────────────────────────────────

  @Get(':id/scenes')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN, AppRole.CONTRIBUTOR)
  async listScenes(@Request() req: any, @Param('id') id: string) {
    // ten-ok: tenant scope IS applied — `OR: [{ tenantId: caller }, { isSystem: true }]`
    // on the same where. System presets are tenant-less and readable by all; anything
    // else must be the caller's own. Invisible to the gate because it sits in the OR.
    const tpl = await this.prisma.client.template.findFirst({
      where: { id, OR: [{ tenantId: req.user.tenantId }, { isSystem: true }] },
      select: { id: true } as any,
    });
    if (!tpl) throw new HttpException({ code: 'TEMPLATE_NOT_FOUND', message: 'Template not found' }, HttpStatus.NOT_FOUND);
    return (this.prisma.client as any).templateScene.findMany({
      where: { templateId: id },
      orderBy: { sortOrder: 'asc' },
    });
  }

  @Post(':id/scenes')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async createScene(
    @Request() req: any,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(TemplateNameOnlySchema)) body: TemplateNameOnlyInput,
  ) {
    const tpl = await this.assertOwnedTemplate(id, req.user.tenantId);
    const name = (body?.name || 'Untitled scene').trim().slice(0, 80);
    if (!name) throw new HttpException({ code: 'TEMPLATE_SCENE_NAME_REQUIRED', message: 'name required' }, HttpStatus.BAD_REQUEST);
    const lastSort = await (this.prisma.client as any).templateScene.findFirst({
      where: { templateId: tpl.id },
      orderBy: { sortOrder: 'desc' },
      select: { sortOrder: true },
    });
    const sortOrder = (lastSort?.sortOrder ?? -1) + 1;
    try {
      const scene = await (this.prisma.client as any).templateScene.create({
        data: { templateId: tpl.id, name, sortOrder, isDefault: false },
      });
      await this.audit(req, 'TEMPLATE_UPDATED', tpl.id, { via: 'scene-create', sceneName: name });
      return scene;
    } catch (e: any) {
      // Unique (templateId, name) collision → return a friendly error.
      if (e?.code === 'P2002') {
        throw new HttpException({ code: 'TEMPLATE_SCENE_NAME_CONFLICT', message: `A scene named "${name}" already exists in this template` }, HttpStatus.CONFLICT);
      }
      throw e;
    }
  }

  @Put(':id/scenes/:sceneId')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async updateScene(
    @Request() req: any,
    @Param('id') id: string,
    @Param('sceneId') sceneId: string,
    @Body(new ZodValidationPipe(TemplateSceneUpdateSchema)) body: TemplateSceneUpdateInput,
  ) {
    const tpl = await this.assertOwnedTemplate(id, req.user.tenantId);
    const scene = await (this.prisma.client as any).templateScene.findFirst({
      where: { id: sceneId, templateId: tpl.id },
    });
    if (!scene) throw new HttpException({ code: 'TEMPLATE_SCENE_NOT_FOUND', message: 'Scene not found' }, HttpStatus.NOT_FOUND);

    const data: any = {};
    if (body.name !== undefined) {
      const trimmed = String(body.name).trim().slice(0, 80);
      if (!trimmed) throw new HttpException({ code: 'TEMPLATE_SCENE_NAME_REQUIRED', message: 'name must be non-empty' }, HttpStatus.BAD_REQUEST);
      data.name = trimmed;
    }
    if (body.sortOrder !== undefined) {
      data.sortOrder = Math.max(0, Math.floor(Number(body.sortOrder) || 0));
    }

    // Setting isDefault=true is a special transaction: flip the
    // previous default off, flip this one on, all-or-nothing so we
    // never end up with zero (or two) default scenes.
    if (body.isDefault === true && !scene.isDefault) {
      const result = await this.prisma.client.$transaction(async (tx: any) => {
        await tx.templateScene.updateMany({
          where: { templateId: tpl.id, isDefault: true },
          data: { isDefault: false },
        });
        return tx.templateScene.update({
          where: { id: sceneId },
          data: { ...data, isDefault: true },
        });
      });
      await this.audit(req, 'TEMPLATE_UPDATED', tpl.id, { via: 'scene-update', sceneId, setDefault: true });
      return result;
    }

    if (Object.keys(data).length === 0 && body.isDefault === undefined) {
      throw new HttpException({ code: 'TEMPLATE_SCENE_NOTHING_TO_UPDATE', message: 'Nothing to update' }, HttpStatus.BAD_REQUEST);
    }
    try {
      const result = await (this.prisma.client as any).templateScene.update({
        where: { id: sceneId },
        data,
      });
      await this.audit(req, 'TEMPLATE_UPDATED', tpl.id, { via: 'scene-update', sceneId, changedFields: Object.keys(data) });
      return result;
    } catch (e: any) {
      if (e?.code === 'P2002') {
        throw new HttpException({ code: 'TEMPLATE_SCENE_NAME_CONFLICT', message: `A scene with that name already exists` }, HttpStatus.CONFLICT);
      }
      throw e;
    }
  }

  @Delete(':id/scenes/:sceneId')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async deleteScene(
    @Request() req: any,
    @Param('id') id: string,
    @Param('sceneId') sceneId: string,
    // 2026-12-02 — `?zones=delete`: the page's own widgets go with it. Without
    // the flag the behaviour is unchanged (they move to the default page), so
    // an older client keeps working. The builder sends it: "delete this page"
    // piling its five widgets onto Home was never what the operator asked for.
    @Query('zones') zonesMode?: string,
    // 2026-12-12 (owner-reported bug) — how many widgets the operator was told
    // this page holds. With `zones=delete` the page's STORED widgets are
    // deleted, but the builder's dialog counts its own copy, which can hold an
    // unsaved "move to Shared": the operator confirmed "this page is empty"
    // and a saved widget was destroyed. The delete now goes ahead only when the
    // stored count is the confirmed count, and a client that states none
    // cannot delete a page that still holds widgets.
    @Query('expectZones') expectZones?: string,
    // 2026-12-12 (owner-reported bug) — deleting a page rewrites the
    // template's widgets (the page's own go, links to it are cleared), so it
    // is a design revision like a Save: it advances the revision, which makes
    // an editor still holding the old one get TEMPLATE_STALE on their next
    // Save instead of re-creating widgets on a page that is gone. The builder
    // states the revision it holds; the delete is then guarded at commit like
    // a Save, and the new revision comes back for the builder to adopt.
    @Query('expectedUpdatedAt') expectedUpdatedAt?: string,
  ) {
    const tpl = await this.assertOwnedTemplate(id, req.user.tenantId);
    const read = await this.prisma.client.template.findFirst({
      where: { id: tpl.id, tenantId: req.user.tenantId },
      select: { id: true, updatedAt: true },
    });
    if (!read) throw new HttpException({ code: 'TEMPLATE_NOT_FOUND', message: 'Template not found' }, HttpStatus.NOT_FOUND);
    this.assertNotStale(read, expectedUpdatedAt);
    const scene = await (this.prisma.client as any).templateScene.findFirst({
      where: { id: sceneId, templateId: tpl.id },
    });
    if (!scene) throw new HttpException({ code: 'TEMPLATE_SCENE_NOT_FOUND', message: 'Scene not found' }, HttpStatus.NOT_FOUND);
    if (scene.isDefault) {
      throw new HttpException({ code: 'TEMPLATE_SCENE_CANNOT_DELETE_DEFAULT', message: 'Cannot delete the default scene. Set a different scene as default first.' }, HttpStatus.BAD_REQUEST);
    }
    // Zones belonging to THIS scene get re-pointed to the default
    // scene so they keep rendering for the visitor. Critical: we
    // capture their ids BEFORE the cascade fires so we don't
    // accidentally re-point intentionally-shared zones (those have
    // sceneId=null from the start and must stay null).
    //
    // Functional audit 2026-05-12 caught the original bug: matching
    // `WHERE sceneId IS NULL` after the cascade hit every shared zone
    // in the template, silently dragging logos/persistent UI into the
    // default scene and losing their shared status.
    const def = await (this.prisma.client as any).templateScene.findFirst({
      where: { templateId: tpl.id, isDefault: true },
    });
    const zonesOnDeletedScene = await this.prisma.client.templateZone.findMany({
      where: { templateId: tpl.id, sceneId } as any,
      select: { id: true },
    });
    const deleteZones = zonesMode === 'delete';
    const doomedIds = zonesOnDeletedScene.map((z: { id: string }) => z.id);
    const expectedZoneCount = /^\d+$/.test(String(expectZones ?? '').trim()) ? Number(String(expectZones).trim()) : null;
    const countMismatch = (storedZoneCount: number) =>
      new HttpException(
        {
          code: 'TEMPLATE_SCENE_DELETE_COUNT_MISMATCH',
          message:
            expectedZoneCount === null
              ? `This page holds ${storedZoneCount} saved widget${storedZoneCount === 1 ? '' : 's'}. Nothing was deleted.`
              : `This page holds ${storedZoneCount} saved widget${storedZoneCount === 1 ? '' : 's'}, not ${expectedZoneCount}. Save or discard your changes, then try again. Nothing was deleted.`,
          storedZoneCount,
          expectedZoneCount,
        },
        HttpStatus.CONFLICT,
      );
    if (deleteZones && (expectedZoneCount === null ? doomedIds.length > 0 : expectedZoneCount !== doomedIds.length)) {
      throw countMismatch(doomedIds.length);
    }
    // A button that opened this page must not keep pointing at it: on a
    // screen a "Go to page" whose page is gone shows only the shared widgets,
    // i.e. a blank screen. Cleared in both modes — the dangling link was
    // never a behaviour anyone chose.
    const tapZones = await this.prisma.client.templateZone.findMany({
      where: { templateId: tpl.id, NOT: { touchAction: { equals: Prisma.DbNull } } } as any,
      select: { id: true, touchAction: true } as any,
    });
    const danglingIds = (tapZones as unknown as Array<{ id: string; touchAction?: unknown }>)
      .filter((z) => {
        const a = z.touchAction as { type?: unknown; target?: unknown } | null;
        return !!a && typeof a === 'object' && a.type === 'goto-scene' && a.target === sceneId;
      })
      .map((z) => z.id)
      .filter((zoneId) => !(deleteZones && doomedIds.includes(zoneId)));
    // The same link kept INSIDE a widget: a Button list row's "Opens page" (or
    // an older row's action), an older Button's own action, and a Directory
    // search entry's or Floor map pin's "Opens page" (TOUCH_POINT variants).
    // The screen follows those too (scene-links.ts), so they are cleared the
    // same way.
    const linkWidgets = await this.prisma.client.templateZone.findMany({
      where: { templateId: tpl.id, widgetType: { in: ['TOUCH_MENU', 'TOUCH_BUTTON', 'TOUCH_POINT'] } } as any,
      select: { id: true, defaultConfig: true } as any,
    });
    // `defaultConfig` is stored as a JSON string; a row that does not parse is
    // left exactly as it is.
    const configFixes = (linkWidgets as unknown as Array<{ id: string; defaultConfig?: string | null }>)
      .filter((z) => !(deleteZones && doomedIds.includes(z.id)))
      .map((z) => ({ id: z.id, ...clearSceneLinksInStoredConfig(z.defaultConfig, sceneId) }))
      .filter((z) => z.cleared > 0);
    let revision: Date = read.updatedAt;
    try {
      await this.prisma.client.$transaction(async (tx: any) => {
        // The revision first (see the SAVE section): filtered on the one this
        // request read when the builder sent it, so a Save that lands in
        // between wins and this delete rolls back with a 409.
        const bumped = await tx.template.update({
          where: this.revisionWhere(req, read, expectedUpdatedAt),
          data: { updatedAt: this.nextRevision(read.updatedAt) },
          select: { updatedAt: true },
        });
        revision = bumped.updatedAt;
        // Zones first when they are going: the scene FK is ON DELETE SET NULL,
        // which would turn them into shared zones for an instant otherwise.
        if (deleteZones && doomedIds.length > 0) {
          const gone = await tx.templateZone.deleteMany({ where: { id: { in: doomedIds }, templateId: tpl.id, sceneId } });
          // A save that landed between the read above and this write changed
          // what is on the page: roll back rather than delete a different set.
          if (gone?.count !== doomedIds.length) throw countMismatch(gone?.count ?? 0);
        }
        await tx.templateScene.delete({ where: { id: sceneId } });
        if (!deleteZones && def && doomedIds.length > 0) {
          await tx.templateZone.updateMany({
            where: { id: { in: doomedIds } },
            data: { sceneId: def.id },
          });
        }
        if (danglingIds.length > 0) {
          await tx.templateZone.updateMany({
            where: { id: { in: danglingIds }, templateId: tpl.id },
            data: { touchAction: Prisma.DbNull },
          });
        }
        for (const fix of configFixes) {
          await tx.templateZone.updateMany({
            where: { id: fix.id, templateId: tpl.id },
            data: { defaultConfig: fix.stored },
          });
        }
      });
    } catch (e: any) {
      await this.rethrowLostRevision(e, req, tpl.id);
    }
    await this.audit(req, 'TEMPLATE_UPDATED', tpl.id, {
      via: 'scene-delete',
      sceneId,
      sceneName: scene.name,
      zonesReassigned: deleteZones ? 0 : doomedIds.length,
      zonesDeleted: deleteZones ? doomedIds.length : 0,
      linksCleared: danglingIds.length,
      rowLinksCleared: configFixes.reduce((n, z) => n + z.cleared, 0),
    });
    return { ok: true, updatedAt: revision.toISOString() };
  }

  // Shared owner-check helper. SUPER_ADMIN sees everything; everyone
  // else is gated to their own tenant. System templates (isSystem)
  // are read-only — writes 403.
  private async assertOwnedTemplate(templateId: string, tenantId: string): Promise<{ id: string; tenantId: string | null }> {
    // ten-ok: ownership RESOLVER — this reads tenantId precisely so the two guards
    // immediately below can reject (403 TEMPLATE_SYSTEM_READ_ONLY / TEMPLATE_NOT_OWNER)
    // before any caller acts on the row. Every write path this helper guards ALSO
    // carries `tenantId` in its own where clause, so the check is not load-bearing
    // against a race — it only produces the friendlier error.
    const tpl = await this.prisma.client.template.findFirst({
      where: { id: templateId },
      select: { id: true, tenantId: true, isSystem: true } as any,
    });
    if (!tpl) throw new HttpException({ code: 'TEMPLATE_NOT_FOUND', message: 'Template not found' }, HttpStatus.NOT_FOUND);
    if ((tpl as any).isSystem) {
      throw new HttpException({ code: 'TEMPLATE_SYSTEM_READ_ONLY', message: 'System templates are read-only' }, HttpStatus.FORBIDDEN);
    }
    if ((tpl as any).tenantId !== tenantId) {
      throw new HttpException({ code: 'TEMPLATE_NOT_OWNER', message: 'Not your template' }, HttpStatus.FORBIDDEN);
    }
    return tpl as any;
  }

  // ───────────────────────────────────────────────────────
  // CREATE — new template with optional initial zones
  // ───────────────────────────────────────────────────────

  @Post()
  // CONTRIBUTOR (Editor) creates templates in their OWN tenant — the body
  // tenantId is ignored; `create` stamps `tenantId: req.user.tenantId`. This
  // is content-building, NOT publishing (a template reaches a screen only via
  // a playlist + schedule, which stays gated). Without this, the builder's
  // "Save as copy" 403'd for Editors. (2026-06-09 — operator: "editor role
  // tries to save a template and it fails to save".)
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN, AppRole.CONTRIBUTOR)
  async create(
    @Request() req: any,
    @Body(new ZodValidationPipe(TemplateCreateSchema)) body: TemplateCreateInput,
    // P0-4 internal flag: importTemplate() reuses this create path but
    // wants to audit as TEMPLATE_IMPORTED, not TEMPLATE_CREATED. The
    // flag is not a route param — Nest only injects the decorated
    // params; internal callers pass it positionally.
    skipAudit = false,
  ) {
    if (!body.name?.trim()) {
      throw new HttpException({ code: 'TEMPLATE_NAME_REQUIRED', message: 'Template name is required' }, HttpStatus.BAD_REQUEST);
    }

    // One copy per user action (copy-idempotency.ts): a retry of the same
    // "Save as copy" gets the template the first attempt made, not a second.
    const copyId = idempotentTemplateId({
      tenantId: req.user.tenantId,
      userId: req.user.id,
      operation: 'create',
      key: (body as { idempotencyKey?: unknown }).idempotencyKey,
    });
    if (copyId) {
      const already = await this.findIdempotentCopy(req, copyId, false);
      if (already) return mapTemplate(already);
    }

    // Validate zones don't overflow the canvas
    if (body.zones) {
      for (const zone of body.zones) {
        validateZoneBounds(zone);
      }
      // INJ-003 — same scheme/SSRF gate as replaceZones. A brand-new
      // template is not live yet, but it is one publish away, and the
      // config written here is never re-validated on the way to a screen.
      assertZoneUrlsSafe(body.zones);
      await assertFanCamTextSchoolSafe(
        this.prisma.client,
        req.user.tenantId,
        body.zones,
      );
    }

    // Derive orientation from dimensions if not explicitly set
    const screenWidth = body.screenWidth || 3840;
    const screenHeight = body.screenHeight || 2160;
    const orientation = body.orientation || (screenHeight > screenWidth ? 'PORTRAIT' : 'LANDSCAPE');

    // Auto-inherit tenant brand. Only fills blanks — caller's body
    // values win. See getBrandDefaults() comment.
    const brand = await this.getBrandDefaults(req.user.tenantId);

    let result: any;
    try {
      result = await this.prisma.client.template.create({
      data: {
        ...(copyId ? { id: copyId } : {}),
        tenantId: req.user.tenantId,
        name: body.name.trim(),
        description: body.description || null,
        category: body.category || 'CUSTOM',
        orientation,
        screenWidth,
        screenHeight,
        // A template STATES its background — see `template-background.ts`.
        // The editor draws an unset one white and the player draws it
        // black, so a row that answers neither is a board that reads
        // correctly while you build it and can go dark on the glass.
        // `backgroundToPersist` is LAST on purpose: it answers only for a
        // body that states no background at all, so a photo or gradient
        // board still persists a null bgColor exactly as before.
        bgColor: body.bgColor || brand.surface || backgroundToPersist(body) || null,
        bgImage: body.bgImage || null,
        bgGradient: body.bgGradient || null,
        brandKit: brand.brandKit ?? undefined,
        createdById: req.user.id,
        zones: body.zones
          ? {
              create: body.zones.map((z, i) => {
                // These zones may be the tenant's own (the editor's "Save as
                // copy", an import): a generic word in them was typed.
                const cfg = this.applyBrandToZoneConfig(z.defaultConfig, brand, z.widgetType, { genericPlaceholders: false });
                return {
                  name: z.name,
                  widgetType: z.widgetType,
                  x: z.x,
                  y: z.y,
                  width: z.width,
                  height: z.height,
                  zIndex: z.zIndex ?? 0,
                  sortOrder: z.sortOrder ?? i,
                  defaultConfig: Object.keys(cfg).length ? JSON.stringify(cfg) : null,
                  // M0-7 (2026-09-12) — carry the builder's per-zone lock on
                  // the create path too, so POST /templates { zones } is not
                  // a second place a lock silently evaporates. Same `=== true`
                  // coercion as the zones replace above.
                  locked: z.locked === true,
                };
              }),
            }
          : undefined,
      },
      include: {
        zones: { orderBy: { sortOrder: 'asc' } },
      },
      });
    } catch (err) {
      // The same key, at the same moment (a retry while the first request was
      // still running): that request's row is the answer.
      const winner = copyId && isUniqueViolation(err) ? await this.findIdempotentCopy(req, copyId, false) : null;
      if (!winner) throw err;
      return mapTemplate(winner);
    }
    if (!skipAudit) {
      await this.audit(req, 'TEMPLATE_CREATED', result.id, {
        name: result.name,
        category: result.category,
        zoneCount: result.zones?.length ?? 0,
        via: 'blank',
      });
    }
    return mapTemplate(result);
  }

  // ───────────────────────────────────────────────────────
  // CREATE FROM AI PROMPT (Phase D3 — 2026-05-12)
  // ───────────────────────────────────────────────────────
  // Operator types "lobby check-in kiosk with three tap-buttons" →
  // AI returns structured template JSON → we sanitize it server-side →
  // persist as a brand-new draft template the operator can iterate
  // on. Identical save-then-edit loop as create-from-preset, just
  // sourced from an LLM instead of a hand-curated preset.
  //
  // All validation lives in AiService.sanitizeTouchTemplate — by the
  // time we're inserting rows, the payload has already been clamped
  // to safe widget types, percent ranges, and TouchActionConfig
  // variants. No raw model output reaches Prisma.

  @Post('generate-touch')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async generateTouchTemplate(
    @Request() req: any,
    @Body(new ZodValidationPipe(TemplateGenerateTouchSchema)) body: TemplateGenerateTouchInput,
  ) {
    const result = await this.ai.generateTouchTemplate({
      tenantId: req.user.tenantId,
      userId: req.user.id, // 2026-05-26 audit AI-P0-4 — required for AuditLog
      prompt: body.prompt,
      screenWidth: body.screenWidth,
      screenHeight: body.screenHeight,
      vertical: body.vertical,
    });

    const screenWidth = body.screenWidth || 1920;
    const screenHeight = body.screenHeight || 1080;

    // Single-shot generate-touch is always interactive (touch). The
    // shared persist helper (Slice 1c) also backs create-from-candidate.
    const created = await this.persistGeneratedTemplate(
      req,
      result.parsed,
      screenWidth,
      screenHeight,
      true,
    );

    await this.audit(req, 'TEMPLATE_CREATED', created?.id ?? null, {
      name: created?.name,
      zoneCount: created?.zones?.length ?? 0,
      via: 'ai-touch',
      aiSource: result.source,
    });

    return {
      template: mapTemplate(created),
      ai: {
        source: result.source,
        usage: result.usage,
      },
    };
  }

  // ───────────────────────────────────────────────────────
  // CREATE FROM AI — 3-candidate fan-out + pick-a-winner (Slice 1c, 2026-06-16)
  // ───────────────────────────────────────────────────────
  // generate-touch/candidates returns up to 3 sanitized DRAFTS (NOT
  // persisted) so the operator picks the winner; create-from-candidate
  // persists the chosen one (re-sanitized — client JSON is never trusted).
  // Serves BOTH touch templates and passive (non-touch) signage via the
  // `interactive` flag (operator demand 2026-06-16: touch AND non-touch).

  @Post('generate-touch/candidates')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async generateTouchCandidates(
    @Request() req: any,
    @Body(new ZodValidationPipe(TemplateGenerateTouchCandidatesSchema)) body: TemplateGenerateTouchCandidatesInput,
  ) {
    // Wave 2 (2026-06-26) — opt-in ENGINE path. `engine:true` routes through
    // the signage-design art-director pipeline so each board is grid-locked +
    // theme'd + signage-scale typed instead of grey-text-on-white. Wave 2a
    // (2026-06-27): returns UP TO `count` (default 3) DISTINCT candidates —
    // Balanced / Bold / Detailed — each carrying its own `background` +
    // archetype/theme. (Previously returned only ONE, which the "Three takes"
    // picker rendered as a single left-hugging card.) The old non-engine
    // fan-out below is untouched when the flag is absent/false.
    // Wave 2a (2026-06-27) — "build a whole set": ONE (or many newline-separated)
    // prompts → ONE cohesive multi-scene template (4-6 boards, one theme) that
    // plays itself. Returns a SINGLE candidate whose scenes[] is the set; the
    // existing create-from-candidate path persists the scenes unchanged.
    // GUIDED-INTAKE (2026-06-28): parse the OPTIONAL purpose / theme / palette /
    // background / widgets directives off the body. Returns undefined when none
    // present → the engine derives as before (zero regression). Only meaningful
    // on the ENGINE / SET paths.
    const intake = parseGuidedIntake(body);
    if (body.set === true) {
      const out = await this.ai.generateSignageBoardSet({
        tenantId: req.user.tenantId,
        userId: req.user.id,
        prompt: body.prompt,
        screenWidth: body.screenWidth,
        screenHeight: body.screenHeight,
        vertical: body.vertical,
        count: body.count,
        intake,
      });
      return {
        candidates: [out.candidate],
        engine: true,
        set: true,
        // GUIDED-INTAKE: surface the photo-pending signal so the FE can note the
        // gradient is a stand-in until the accepted board generates its photo.
        photoPending: out.photoPending,
        ai: { source: out.source, usage: out.usage },
      };
    }
    if (body.engine === true) {
      const out = await this.ai.generateSignageBoardCandidates({
        tenantId: req.user.tenantId,
        userId: req.user.id,
        prompt: body.prompt,
        screenWidth: body.screenWidth,
        screenHeight: body.screenHeight,
        vertical: body.vertical,
        count: body.count,
        intake,
      });
      // Each candidate round-trips through create-from-candidate, which
      // re-sanitizes the zones and persists `background`. We carry the bg +
      // archetype/theme so the FE can show them + send them back.
      return {
        candidates: out.candidates,
        engine: true,
        photoPending: out.photoPending,
        ai: { source: out.source, usage: out.usage },
      };
    }

    const result = await this.ai.generateTouchTemplateCandidates({
      tenantId: req.user.tenantId,
      userId: req.user.id,
      prompt: body.prompt,
      screenWidth: body.screenWidth,
      screenHeight: body.screenHeight,
      vertical: body.vertical,
      interactive: body.interactive !== false,
      count: body.count,
    });
    // Candidates are returned UNPERSISTED — the FE renders pick-cards and
    // the operator's choice round-trips through create-from-candidate.
    return {
      candidates: result.candidates,
      ai: { source: result.source, usage: result.usage },
    };
  }

  // ───────────────────────────────────────────────────────────────────────
  // AI DESIGNER (2026-06-28) — designer-grade FULL-HTML boards. A top model
  // AUTHORS each board as a complete HTML document (apps/api/src/ai/designer-
  // prompt.ts); it renders through the EXTERNAL_HTML srcdoc path. `candidates`
  // returns UP TO 3 DISTINCT designs (unpersisted). The kept board persists via
  // create-designer below (re-sanitized + ONE EXTERNAL_HTML zone) — NOT the touch
  // sanitizer, which would strip EXTERNAL_HTML and truncate the html.
  // ───────────────────────────────────────────────────────────────────────
  // BRIEF-ECHO CONFIRM (2026-07-01, #268 item 3) — the FE calls this FIRST,
  // before the expensive 3× fan-out, to show the operator a 2-second-glance
  // confirm strip (headline / items / date / tone chips, editable) built from
  // a cheap structured read of their prompt. The confirmed (or edited) brief
  // then rides into generate-designer/candidates as `body.brief`. Never
  // throws on extraction failure — returns `{ brief: null }` so the FE can
  // skip straight to generation exactly as if this endpoint didn't exist.
  @Post('generate-designer/brief')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async generateDesignerBrief(
    @Request() req: any,
    @Body(new ZodValidationPipe(DesignerBriefRequestSchema)) body: DesignerBriefRequestInput,
  ) {
    const out = await this.ai.extractDesignerBriefForConfirm({
      tenantId: req.user.tenantId,
      prompt: body.prompt,
      vertical: body.vertical,
      content: body.content,
    });
    return { brief: out.brief, ai: { source: out.source } };
  }

  @Post('generate-designer/candidates')
  @UseGuards(AiPersonLimitGuard)
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async generateDesignerCandidates(
    @Request() req: any,
    @Body(new ZodValidationPipe(DesignerGenerateSchema)) body: DesignerGenerateInput,
  ) {
    const out = await this.ai.generateDesignerBoardCandidates({
      tenantId: req.user.tenantId,
      userId: req.user.id,
      prompt: body.prompt,
      screenWidth: body.screenWidth,
      screenHeight: body.screenHeight,
      vertical: body.vertical,
      palette: await this.resolveDesignerPalette(req.user.tenantId, body.palette),
      venueName: body.venueName,
      tagline: body.tagline,
      logoUrl: body.logoUrl,
      heroImageUrl: body.heroImageUrl,
      // 2026-09-23 — whose logo / photo they are (the Concierge reference that won),
      // so the Designer's Logo: / Photo: lines never call a stock photo the venue's own.
      logoSource: body.logoSource,
      heroImageSource: body.heroImageSource,
      content: body.content,
      reference: body.reference,
      siteMenuMissing: body.siteMenuMissing === true,
      menuSource: body.menuSource,
      purpose: body.purpose,
      sampleMenu: body.sampleMenu === true,
      count: body.count,
      interactive: body.interactive,
      // #268 item 3 — the operator-confirmed brief (brief-echo confirm chips),
      // if the FE called generate-designer/brief first. AiService re-validates
      // the shape server-side (sanitizeClientDesignerBrief) — never trusted as-is.
      brief: body.brief,
      // 2026-09-22 — the POS menu picked in the Concierge's card: the boards come
      // back with every row bound to its POS item (or a 422 saying why not).
      posSelection: body.posSelection,
    }, {
      // A browser fetch cannot wait the minutes the look-and-fix loop takes: the
      // synchronous endpoint draws (with the cheap safeguards) and returns; the
      // review runs in the background job path (designer-jobs.worker.ts).
      allowReview: false,
    });
    // Bake the VOS-FIT-ENGINE into each candidate NOW (not just at save) so the
    // 3-up preview the operator sees is already collision-free + auto-fit on the
    // FIRST shot — no overlap that only gets fixed after they pick + save. The
    // engine is idempotent (marker-guarded), so create-designer's re-inject is a
    // no-op. The edit shim is still added only at create (preview needs no edit).
    const candidates = (out.candidates || []).map((cnd: any) =>
      cnd && typeof cnd.html === 'string'
        ? { ...cnd, html: injectDesignerLayoutEngine(cnd.html, cnd.screenWidth, cnd.screenHeight) }
        : cnd,
    );
    return {
      candidates,
      designer: true,
      // #268-1 keep-telemetry — the web stores this on every candidate and sends it back on keep
      // (`_batchId` → `batchId`), which joins AI_DESIGNER_CANDIDATES to the eventual TEMPLATE_CREATED.
      // It was generated and audited but never RETURNED, so the join key was always undefined.
      batchId: out.batchId,
      ai: { source: out.source, usage: out.usage },
      ...(out.boundTo ? { boundTo: out.boundTo } : {}),
    };
  }

  /**
   * A kept / revised AI board's POS bindings, verified (2026-09-22): read back
   * off the board, every id checked against THIS tenant's catalog for the
   * board's connection, the rest stripped with a warning. null = the board
   * carries no bindings (saved exactly as before). A verification failure never
   * blocks the save — the board is kept, unbound.
   */
  private async posBindingsForSave(tenantId: string, html: string) {
    if (!this.menu) return null;
    try {
      const out = await bindingsForSave({ prisma: this.prisma, menu: this.menu }, tenantId, html);
      if (out?.dropped.length) {
        this.auditLogger.warn(`AI board: dropped ${out.dropped.length} POS binding(s) not in this tenant's catalog`);
      }
      return out;
    } catch (e: any) {
      this.auditLogger.warn(`AI board: POS bindings could not be verified (${e?.message}); saving it unbound`);
      return { html: stripBoardBindings(html), config: null, dropped: [] as string[] };
    }
  }

  @Post('create-designer')
  // CONTRIBUTOR can save (content-building, not publishing) — same rationale as
  // the @Post() create route.
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN, AppRole.CONTRIBUTOR)
  async createDesigner(
    @Request() req: any,
    @Body(new ZodValidationPipe(DesignerCreateSchema)) body: DesignerCreateInput,
  ) {
    // W0-02 kill switch — when AI_DESIGNER_DISABLED is set, no NEW raw
    // Designer board can be published (generation/refine are gated in
    // AiService with the same flag).
    if (designerKillSwitchOn()) {
      throw new ServiceUnavailableException({
        code: 'AI_DESIGNER_DISABLED',
        message: 'The AI Designer is temporarily disabled by the administrator.',
      });
    }
    // Decode the base64 transport (preferred — survives the global
    // SanitizationPipe intact), falling back to a raw `html` field for
    // older callers. Re-sanitize the round-tripped HTML (client JSON is
    // never trusted) and persist as ONE full-bleed EXTERNAL_HTML zone —
    // rendered via the sandboxed srcdoc path.
    let rawHtml = body.html || '';
    if (body.htmlBase64) {
      try {
        rawHtml = Buffer.from(body.htmlBase64, 'base64').toString('utf8');
      } catch {
        throw new BadRequestException({ code: 'BAD_HTML', message: 'htmlBase64 is not valid base64' });
      }
    }
    const sanitized = sanitizeDesignerHtml(rawHtml);
    // 2026-09-22 — a POS-bound board: its bindings are verified against THIS
    // tenant's catalog and saved in Codex's zone-config convention beside the
    // html ({ html, posSync, dataSource, posProvider, posConnectionId,
    // posItemBindings: { 'item.N': externalId } }) — the screen's live menu feed
    // starts for it. A board with no bindings saves `{ html }` exactly as before.
    const pos = await this.posBindingsForSave(req.user.tenantId, sanitized.html);
    // Phase 4: bake the EDUCMS-SHIM-V7 editability runtime into the board so it
    // becomes click-to-edit + accepts live overrides via postMessage (same
    // protocol the static boards + PropertiesPanel already speak). Trusted code
    // injected server-side AFTER sanitize (never re-sanitized).
    // Also bake the VOS-FIT-ENGINE: deterministic text auto-fit so display
    // text (wordmark/headline/price) never overflows, wraps, or collides
    // regardless of the px size the model guessed (the "jumbled hunk" fix).
    const screenWidth = body.screenWidth || 1920;
    const screenHeight = body.screenHeight || 1080;
    const html = injectDesignerLayoutEngine(
      injectDesignerEditShim(pos ? pos.html : sanitized.html),
      screenWidth,
      screenHeight,
    );
    const parsed = {
      name: (body.name || 'AI Designer board').trim().slice(0, 120) || 'AI Designer board',
      zones: [
        {
          name: 'board',
          widgetType: 'EXTERNAL_HTML',
          x: 0,
          y: 0,
          width: 100,
          height: 100,
          defaultConfig: pos?.config ? { html, ...pos.config } : { html },
        },
      ],
    };
    const created = await this.persistGeneratedTemplate(req, parsed, screenWidth, screenHeight, false);
    await this.prisma.client.auditLog.create({
      data: {
        action: 'TEMPLATE_CREATED',
        targetType: 'template',
        targetId: created.id,
        tenantId: req.user.tenantId,
        userId: req.user.id,
        details: JSON.stringify({
          name: parsed.name,
          via: 'ai-designer',
          engine: true,
          // #268-1 keep-telemetry — joins this KEEP back to its generation
          // batch (AI_DESIGNER_CANDIDATES.details.batchId) + which of the 3
          // candidates / art directions the operator actually chose.
          batchId: body.batchId ?? null,
          candidateIndex: body.candidateIndex ?? null,
          artDirection: body.artDirection ?? null,
          // 2026-09-22 — how many rows were saved bound to the POS, and how many
          // ids on the board could not be verified for this tenant.
          ...(pos
            ? {
                posProvider: pos.config?.posProvider ?? null,
                posBindings: pos.config ? Object.keys(pos.config.posItemBindings).length : 0,
                posBindingsDropped: pos.dropped.length,
              }
            : {}),
        }),
      },
    }).catch(() => { /* audit best-effort */ });
    // 2026-09-23 — AI board history: stamp this template on THIS tenant's job for the batch, so
    // the batch is never auto-deleted. Best-effort (markKept never throws); no job = no stamp.
    if (body.batchId) await this.designerJobs?.markKept(req.user.tenantId, body.batchId, created.id);
    return mapTemplate(created);
  }

  @Post('refine-designer')
  @UseGuards(AiPersonLimitGuard)
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN, AppRole.CONTRIBUTOR)
  async refineDesigner(
    @Request() req: any,
    @Body(new ZodValidationPipe(DesignerRefineSchema)) body: DesignerRefineInput,
  ) {
    // "Edit with words" on an AI-designer board: revise the CURRENT html per the
    // operator's instruction and return the new html (the FE applies it to the
    // EXTERNAL_HTML zone + re-renders). base64 transport in AND a re-injected
    // board out — same trust model as create-designer.
    let rawHtml = body.html || '';
    if (body.htmlBase64) {
      try {
        rawHtml = Buffer.from(body.htmlBase64, 'base64').toString('utf8');
      } catch {
        throw new BadRequestException({ code: 'BAD_HTML', message: 'htmlBase64 is not valid base64' });
      }
    }
    // Recover the design canvas the board was built for (baked by the engine
    // injector) so the revision keeps the right size + legibility floor.
    const cwMatch = rawHtml.match(/__VOS_CW=(\d+)/);
    const chMatch = rawHtml.match(/__VOS_CH=(\d+)/);
    const screenWidth = body.screenWidth || (cwMatch ? parseInt(cwMatch[1], 10) : 0) || 1920;
    const screenHeight = body.screenHeight || (chMatch ? parseInt(chMatch[1], 10) : 0) || 1080;

    const out = await this.ai.refineDesignerBoard({
      tenantId: req.user.tenantId,
      userId: req.user.id,
      html: rawHtml,
      instruction: body.instruction,
      screenWidth,
      screenHeight,
      vertical: body.vertical,
    });
    // Re-sanitize + re-inject the runtime (fit engine + edit shim + canvas dims)
    // exactly like create-designer, so the revised board is collision-free,
    // legibility-floored, editable, and base64-safe to persist.
    const sanitized = sanitizeDesignerHtml(out.html);
    // 2026-09-22 — "Edit with words" re-derives a POS-bound board's bindings the
    // same way keep does; `pos` tells the caller what the zone config becomes
    // (null = nothing on the board is bound any more). Absent = never bound.
    const pos = await this.posBindingsForSave(req.user.tenantId, sanitized.html);
    const html = injectDesignerLayoutEngine(
      injectDesignerEditShim(pos ? pos.html : sanitized.html),
      screenWidth,
      screenHeight,
    );
    return {
      html,
      designer: true,
      ai: { source: out.source, usage: out.usage },
      ...(pos ? { pos: pos.config } : {}),
    };
  }

  // ───────────────────────────────────────────────────────────────────────
  // Signage Concierge (2026-06-28) — conversational, reference-driven AI
  // template intake. Three endpoints consume the concierge spine:
  //   • POST concierge/chat            — one chat turn (reply + intake + brief)
  //   • POST concierge/reference/url   — scrape a pasted URL → ConciergeReference
  //   • POST concierge/reference/image — analyze an uploaded image → reference
  // Same RBAC stack as the AI generate endpoints; tenantId/userId from req.user.
  // ───────────────────────────────────────────────────────────────────────

  @Post('concierge/chat')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async conciergeChat(
    @Request() req: any,
    @Body(new ZodValidationPipe(ConciergeChatSchema)) body: ConciergeChatInput,
  ) {
    return this.ai.conciergeChat({
      tenantId: req.user.tenantId,
      userId: req.user.id,
      messages: body.messages,
      references: body.references,
      vertical: body.vertical,
      canvas:
        body.screenWidth && body.screenHeight
          ? { w: body.screenWidth, h: body.screenHeight }
          : null,
      // 2026-09-22 — the card's pick; re-verified server-side every turn.
      posSelection: body.posSelection,
    });
  }

  /**
   * What the Concierge's POS card shows (2026-09-22): this location's own and its
   * chain parent's POS connections, each menu's sections with bindable item
   * counts, what each POS keeps live, and which POS the operator could connect.
   * Tenant from the session only — see pos/concierge-pos-context.ts.
   */
  @Get('concierge/pos-context')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async conciergePosContext(@Request() req: any) {
    if (!this.pos) return { connections: [], connectable: conciergeConnectablePos() };
    return this.pos.conciergePosContext(req.user.tenantId);
  }

  /**
   * What the builder checks a POS-bound board's rows against (2026-09-23): the
   * board's connection — honoured only if it is this location's own or its
   * chain parent's — and its menu for this location, sold-out items included.
   * Tenant from the session only; see pos/concierge-pos-context.ts
   * loadPosBoundMenu. Same roles as pos-context (POS catalogs are admin-scoped
   * everywhere else too); the builder panel degrades to what the board's own
   * config says for anyone else.
   */
  @Get('concierge/pos-bound-menu')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
  )
  async conciergePosBoundMenu(
    @Request() req: { user: { tenantId: string } },
    @Query('connectionId') connectionId?: string,
  ): Promise<ConciergePosBoundMenu> {
    if (!this.pos) return { connection: null, items: [], readable: false };
    return this.pos.posBoundMenu(req.user.tenantId, connectionId);
  }

  @Post('concierge/reference/url')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async conciergeReferenceUrl(
    @Request() req: any,
    @Body(new ZodValidationPipe(ConciergeReferenceUrlSchema)) body: ConciergeReferenceUrlInput,
  ) {
    // Scrape the operator's site (the scraper itself enforces the SSRF
    // safe-fetch host guard + a time budget). Any failure (bot-protection,
    // fetch error, timeout) degrades to a friendly "tell me your colors
    // instead" — never a 500.
    // Operators shouldn't have to type the scheme — accept a bare domain
    // ("riotcolor.com") and add https:// for them (a scheme-less URL used to
    // fail the scrape with a misleading "couldn't read that site" error).
    const url = normalizeWebUrl(body.url);
    // 2026-09-22 — which POS the site links to (a Toast / Square / Clover
    // ordering link), so the Concierge offers to CONNECT that one instead of
    // asking. A small separate read beside the scrape; it never throws.
    const detectedPos = this.detectPosOnSite(url);
    try {
      const preview = await this.brandingScraper.scrape(url);

      // THE MENU (2026-09-22). The scrape above reads BRANDING; this reads the
      // venue's REAL menu — schema.org JSON-LD / microdata first, a
      // price-verified model read second. It is a best-effort ADD-ON: it never
      // throws, and a site with no menu returns a reference byte-identical to
      // the one this endpoint returned before it existed.
      //
      // Greg pasted his restaurant's site, asked for a menu board, and got his
      // tenant's TEST price book on three near-empty layouts — because nothing
      // in this endpoint had ever read a menu while the Concierge cheerfully
      // promised it would.
      //
      // THE LOGO, PHOTO AND PALETTE (2026-09-22), resolved alongside it: the
      // Super Taco boards carried the site's touch icon (a crop of a food
      // photo) as "the logo", a 151-px Wix blur placeholder as "the photo" and
      // the food photo's browns as "the brand colors", all hotlinked. Now each
      // image is fetched through safeFetch, its real pixels checked, and a
      // copy stored in OUR bucket — the reference only ever carries our URLs.
      const [assets, menu] = await Promise.all([
        this.resolveReferenceAssets(req.user.tenantId, preview, body),
        this.ai.extractSiteMenu({
          tenantId: req.user.tenantId,
          userId: req.user.id,
          url,
        }),
      ]);
      const ref = summarizeUrlReference(preview, url, assets);
      if (menu && menu.itemCount > 0) {
        ref.menu = menu;
        // LEAD with it. The summary is what the concierge model actually reads,
        // and the very next thing it must know is that the items are already in
        // hand — so it stops asking the operator to type out their own menu.
        ref.summary = `${describeExtractedMenu(menu)} ${ref.summary}`.slice(0, 4000);
      } else {
        // 2026-09-22 — say so, up front, where the Concierge reads it. Without
        // it the model only saw brand facts and promised "I'll pull the menu
        // items from your website"; the board then fell back to the account's
        // price book (Greg's: three hand-typed test rows).
        ref.summary = `${SITE_MENU_NOT_FOUND_NOTE} ${ref.summary}`.slice(0, 4000);
      }
      const pos = await detectedPos;
      if (pos.length) ref.detectedPos = pos;
      return ref;
    } catch (e: any) {
      this.auditLogger.warn(`concierge URL scrape failed (${url}): ${e?.message}`);
      throw new HttpException(
        {
          message:
            "I couldn't read that site — it may block bots. Tell me your colors/style instead and I'll match it.",
          code: 'CONCIERGE_SCRAPE_FAILED',
        },
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
  }

  /** POS providers a site links to — best-effort, [] on any failure (see detectedPosFromDiscovery). */
  private async detectPosOnSite(url: string): Promise<ConciergeDetectedPos[]> {
    if (!this.discovery) return [];
    try {
      const found = await this.discovery.discoverFromUrl(url);
      return detectedPosFromDiscovery(found?.candidates);
    } catch {
      return [];
    }
  }

  @Post('concierge/reference/image')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  @UseInterceptors(FileInterceptor('file', {
    storage: memoryStorage(),
    // 10MB ceiling matches the spec; the vision providers don't need more.
    limits: { fileSize: 10 * 1024 * 1024 },
  }))
  async conciergeReferenceImage(
    @Request() req: any,
    @UploadedFile() file: Express.Multer.File,
  ) {
    if (!file || !file.buffer) {
      throw new BadRequestException({ code: 'TEMPLATE_REFERENCE_IMAGE_MISSING', message: 'No image uploaded.' });
    }
    if (!(file.mimetype || '').toLowerCase().startsWith('image/')) {
      throw new BadRequestException({ code: 'TEMPLATE_REFERENCE_IMAGE_TYPE_INVALID', message: 'Upload an image file (JPG, PNG, WebP, or GIF).' });
    }
    if (file.size > 10 * 1024 * 1024) {
      throw new BadRequestException({ code: 'TEMPLATE_REFERENCE_IMAGE_TOO_LARGE', message: 'Image is too large — keep it under 10MB.' });
    }
    // 2026-09-23 — an upload is no longer only a text summary. The vision read
    // says what it IS (logo | photo | design, from the same call); a logo or a
    // photo is checked and copied to OUR bucket like a site image
    // (ai-designer/<tenant>/uploads/…) and comes back as `logoUrl` /
    // `imageUrl` with source 'upload', which outranks a site asset; a design
    // stays text-only inspiration, and the summary says which.
    let ref: ReturnType<typeof referenceFromImageAnalysis> | null = null;
    if (this.altText) {
      // Providers read raster only: an SVG is analysed as a PNG render of it.
      const vision = await rasterizeUploadForVision(file.buffer, file.mimetype, file.originalname);
      const analysis = await this.altText.analyzeDesignReference({
        tenantId: req.user.tenantId,
        userId: req.user.id,
        imageBuffer: vision.buffer,
        mimeType: vision.mimeType,
      });
      if (analysis) {
        const upload =
          analysis.role === 'logo' || analysis.role === 'photo'
            ? await this.rehostReferenceUpload(req.user.tenantId, file, analysis.role)
            : null;
        ref = referenceFromImageAnalysis(analysis, { filename: file.originalname, upload });
      }
    } else {
      ref = await this.ai.analyzeDesignReferenceImage({
        tenantId: req.user.tenantId,
        userId: req.user.id,
        imageBuffer: file.buffer,
        mimeType: file.mimetype,
        filename: file.originalname,
      });
    }
    if (!ref) {
      throw new HttpException(
        {
          message:
            "I couldn't analyze that image. Make sure an AI provider is set in Settings → Connections → AI, or describe the look instead.",
          code: 'CONCIERGE_VISION_UNAVAILABLE',
        },
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    return ref;
  }

  /**
   * An uploaded logo / photo, checked and copied to our bucket
   * (designer-assets.rehostUploadedReferenceImage). Never throws: with no
   * storage, or an image that fails its gates, the result carries no URL and a
   * reason the reference summary repeats — nothing is ever hotlinked.
   */
  private async rehostReferenceUpload(
    tenantId: string,
    file: Express.Multer.File,
    role: 'logo' | 'photo',
  ): Promise<UploadedReferenceResult> {
    const out = await rehostUploadedReferenceImage(
      {
        tenantId,
        buffer: file.buffer,
        mimeType: file.mimetype,
        role,
        filename: file.originalname,
      },
      { storage: this.storage ?? null, log: (m) => this.auditLogger.warn(m) },
    );
    if (!out.asset) {
      this.auditLogger.log(`concierge reference upload: ${role} not used (${out.reason ?? 'unknown'})`);
    }
    return out;
  }

  @Post('create-from-candidate')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async createFromCandidate(
    @Request() req: any,
    @Body(new ZodValidationPipe(TemplateCreateFromCandidateSchema)) body: TemplateCreateFromCandidateInput,
  ) {
    // SECURITY — the candidate round-tripped through the browser, so never
    // trust it. Re-run the SAME server-side sanitizer the generator used
    // (clamps coords, allowlists widget types + touch actions, scrubs
    // configs + SSRF targets). Anything tampered with client-side is dropped.
    const parsed = sanitizeTouchTemplate(body.candidate);
    if (!parsed.zones.length) {
      throw new BadRequestException({ code: 'TEMPLATE_CANDIDATE_EMPTY', message: 'That option had no usable content. Generate again.' });
    }
    const screenWidth = body.screenWidth || 1920;
    const screenHeight = body.screenHeight || 1080;
    const interactive = body.interactive !== false;

    // Wave 2 (2026-06-26) — an engine candidate carries a background descriptor
    // (bgColor/bgGradient/bgImage). Persist it onto the Template's bg fields.
    // The candidate round-tripped through the browser, so only the bounded
    // (BoundedText) fields from the Zod schema reach here — never trust shape.
    let background: { bgColor?: string; bgGradient?: string; bgImage?: string } | undefined =
      body.background
        ? {
            bgColor: body.background.bgColor,
            bgGradient: body.background.bgGradient,
            bgImage: body.background.bgImage,
          }
        : undefined;

    // IMAGERY wave (2026-06-28) — AUTO-PHOTO ON THE KEPT BOARD (THE key change).
    // The candidate fan-out is image-FREE (fast/cheap), so a picked candidate is
    // usually a GRADIENT. Before persisting, make the KEPT board photo-rich:
    // STOCK first (free, when PEXELS_API_KEY is set), else an AI photo (the
    // tenant's BYOK image provider — never the platform Tier-1 key), at most ONE
    // image. Best-effort + cost-bounded: ANY miss/cap/timeout/error leaves the
    // board on its rich gradient (attachKeptBoardPhoto never throws). The
    // candidate carries its art-director `spec` + `archetype` (Zod passthrough),
    // re-parsed defensively inside the service. Mutates parsed.zones in place and,
    // on success, sets the background's bgImage so the SAVED board persists it.
    const candidate = body.candidate as any;
    const keptPhotoUrl = await this.ai.attachKeptBoardPhoto({
      tenantId: req.user.tenantId,
      userId: req.user.id,
      role: req.user.role,
      zones: parsed.zones,
      background,
      spec: candidate?.spec,
      archetype: candidate?.archetype,
      screenWidth,
      screenHeight,
      vertical: candidate?.vertical,
    });
    if (keptPhotoUrl) {
      // Mirror the photo onto the top-level bg descriptor so a renderer that reads
      // Template.bgImage (not the bg zone) also shows it, and so the rehost step
      // below mirrors an external stock URL into our bucket. Create the descriptor
      // if the candidate didn't carry one (so Template.bgImage still persists).
      background = { ...(background || {}), bgImage: keptPhotoUrl };
    }

    // IMAGERY wave (2026-06-28) — RE-HOST external stock photos into our own
    // Supabase bucket so the SAVED board is durable + service-worker-cacheable on
    // Taurus/offline players (the provider URL could rotate/expire/CDN-miss).
    // Best-effort + host-allowlisted (only the trusted Pexels CDN) — a rehost
    // miss keeps the provider URL (the board still renders). Runs AFTER auto-photo
    // so a stock photo it just attached gets mirrored too. (An AI photo is already
    // a Supabase asset — skipped by the host allowlist.)
    await this.rehostStockImages(req.user.tenantId, parsed.zones, background);

    const created = await this.persistGeneratedTemplate(
      req,
      parsed,
      screenWidth,
      screenHeight,
      interactive,
      background,
    );

    await this.audit(req, 'TEMPLATE_CREATED', created?.id ?? null, {
      name: created?.name,
      zoneCount: created?.zones?.length ?? 0,
      via: 'ai-candidate',
      interactive,
      engine: !!background,
    });

    return { template: mapTemplate(created) };
  }

  // Wave 3 (2026-06-27) — one-shot "build me ONE great board, with a real
  // background photo." Runs the signage-design art-director engine AND (for
  // image archetypes) generates a background image via the tenant's BYOK
  // provider (withImage), then persists. Distinct from generate-touch/candidates
  // (the fast 3-up picker, which stays image-free): this is the
  // describe-it-and-get-a-finished-board flow. Passive signage (non-touch).
  // Any image failure leaves the board on its theme gradient — never blocks.
  @Post('generate-signage')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async generateSignage(
    @Request() req: any,
    @Body(new ZodValidationPipe(TemplateGenerateTouchCandidatesSchema)) body: TemplateGenerateTouchCandidatesInput,
  ) {
    const screenWidth = body.screenWidth || 1920;
    const screenHeight = body.screenHeight || 1080;
    // GUIDED-INTAKE: honor the operator's purpose/theme/palette/background/widgets
    // picks as HARD directives. (This finished-board flow already opts into a
    // photo via withImage; a guided 'photo' background reinforces it, 'solid'/
    // 'gradient'/'textured' force a non-photo surface instead.)
    const intake = parseGuidedIntake(body);
    const board = await this.ai.generateSignageBoard({
      tenantId: req.user.tenantId,
      userId: req.user.id,
      role: req.user.role,
      prompt: body.prompt,
      screenWidth,
      screenHeight,
      vertical: body.vertical,
      // A non-photo background directive means the operator wants a designed
      // surface (no photo); otherwise default to the finished-board photo opt-in.
      withImage: intake?.background ? intake.background === 'photo' : true,
      intake,
    });
    // Re-run the SAME server-side sanitizer the candidate path uses (the board
    // is engine-built, but defense-in-depth + it preserves our https assetUrl).
    const parsed = sanitizeTouchTemplate(board);
    if (!parsed.zones.length) {
      throw new BadRequestException({ code: 'TEMPLATE_AI_GENERATION_FAILED', message: 'The AI could not build a board. Try a more concrete prompt.' });
    }
    // IMAGERY wave — re-host any external stock photo (engine fallback when no AI
    // image provider) into our bucket. The AI-generated photo is already a
    // Supabase asset (skipped by the host allowlist), so this only touches stock.
    const signageBg = board.background as { bgColor?: string; bgGradient?: string; bgImage?: string } | undefined;
    await this.rehostStockImages(req.user.tenantId, parsed.zones, signageBg);
    const created = await this.persistGeneratedTemplate(
      req,
      parsed,
      screenWidth,
      screenHeight,
      false,
      signageBg,
    );
    await this.audit(req, 'TEMPLATE_CREATED', created?.id ?? null, {
      name: created?.name,
      zoneCount: created?.zones?.length ?? 0,
      via: 'ai-signage',
      engine: true,
      withImage: true,
      archetype: board.archetype,
    });
    return {
      template: mapTemplate(created),
      archetype: board.archetype,
      theme: board.theme,
      // GUIDED-INTAKE: honest signal — operator asked for a photo but none was
      // produced (image-gen unavailable / failed); the board shipped on its
      // themed gradient. We spent ZERO platform budget on the miss.
      photoFallback: board.photoFallback,
    };
  }

  // Wave 3 (2026-06-27) — CHAT-TO-EDIT. Refine an already-generated (unpersisted)
  // engine candidate by a natural-language instruction. Returns a NEW candidate
  // (same shape, carrying the updated spec) — NOT persisted; the operator still
  // picks "Use this" to commit via create-from-candidate. A delta-prompt over
  // the candidate's ArtDirectorSpec; the incoming spec is re-sanitized server-side.
  @Post('refine-signage')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async refineSignage(
    @Request() req: any,
    @Body(new ZodValidationPipe(TemplateRefineSignageSchema)) body: TemplateRefineSignageInput,
  ) {
    const out = await this.ai.refineSignageBoard({
      tenantId: req.user.tenantId,
      userId: req.user.id,
      spec: body.spec,
      instruction: body.instruction,
      screenWidth: body.screenWidth,
      screenHeight: body.screenHeight,
      vertical: body.vertical,
    });
    return {
      candidates: [out.candidate],
      engine: true,
      refined: true,
      ai: { source: out.source, usage: out.usage },
    };
  }

  /**
   * Shared persist for AI-generated templates (Slice 1c). Creates the
   * Template + scenes + zones in one transaction with tenant-brand
   * inheritance and goto-scene target resolution. Used by BOTH the
   * single-shot generate-touch AND create-from-candidate. `interactive`
   * sets isTouchEnabled (true = touch kiosk, false = passive signage).
   */
  private async persistGeneratedTemplate(
    req: any,
    parsed: { name: string; description?: string; zones: any[]; scenes?: Array<{ name: string }> },
    screenWidth: number,
    screenHeight: number,
    interactive: boolean,
    // Wave 2 (2026-06-26) — optional engine-derived background descriptor. The
    // signage-design engine paints the bg ZONE with the gradient; this sets the
    // Template's solid bg base (and any future bgGradient/bgImage). Falls back to
    // the tenant brand surface only when background.bgColor is absent.
    background?: { bgColor?: string; bgGradient?: string; bgImage?: string },
  ): Promise<any> {
    const orientation = screenHeight > screenWidth ? 'PORTRAIT' : 'LANDSCAPE';

    // Auto-inherit tenant brand like the regular POST / route. The AI
    // already proposes a description + initial palette via widget
    // configs; the brand defaults paint chrome (font, surface, ink).
    const brand = await this.getBrandDefaults(req.user.tenantId);

    // Create the template + initial scenes in a transaction so a
    // half-built draft can't survive a failure mid-write.
    return this.prisma.client.$transaction(async (tx) => {
      const tpl = await tx.template.create({
        data: {
          tenantId: req.user.tenantId,
          name: parsed.name,
          description: parsed.description || null,
          category: 'CUSTOM',
          orientation,
          screenWidth,
          screenHeight,
          isTouchEnabled: interactive,
          // Engine background wins; else fall back to the tenant brand surface.
          bgColor: background?.bgColor || brand.surface || null,
          bgGradient: background?.bgGradient || null,
          bgImage: background?.bgImage || null,
          brandKit: brand.brandKit ?? undefined,
          createdById: req.user.id,
        } as any,
      });

      // Scenes (optional). If the AI returned scene names, create them
      // and resolve scene-name targets in zone touchActions to the real
      // scene ids below. Default scene = first one returned. Passive
      // signage emits no scenes → a single default "Main" scene.
      const sceneNameToId = new Map<string, string>();
      const scenesToCreate = parsed.scenes && parsed.scenes.length
        ? parsed.scenes
        : [{ name: 'Main' }];
      for (let i = 0; i < scenesToCreate.length; i++) {
        const s = scenesToCreate[i];
        const scene = await (tx as any).templateScene.create({
          data: {
            templateId: tpl.id,
            name: s.name,
            sortOrder: i,
            isDefault: i === 0,
          },
        });
        sceneNameToId.set(s.name.toLowerCase(), scene.id);
      }
      const defaultSceneId = Array.from(sceneNameToId.values())[0];

      // Resolve scene-name targets in goto-scene touch actions to actual
      // scene ids. If the AI emitted a name we never created, fall back to
      // the default scene. sanitizeAction already DROPS actions with a
      // missing required target — this is a defensive guard.
      const resolveActionTarget = (a: any): any => {
        if (!a || typeof a !== 'object') return null;
        if (a.type === 'goto-scene') {
          const wanted = typeof a.target === 'string' ? a.target.toLowerCase() : '';
          const resolved = (wanted && sceneNameToId.get(wanted)) || defaultSceneId;
          if (!resolved) return null;
          return { ...a, target: resolved };
        }
        return a;
      };

      for (let i = 0; i < parsed.zones.length; i++) {
        const z = parsed.zones[i];
        // The AI writes these zones from the tenant's own prompt, so a
        // generic word in them ('Central Administration' on a LOGO) is the
        // tenant's text, as in POST /templates; a sample organisation and
        // blanks still take the brand.
        const cfg = this.applyBrandToZoneConfig(z.defaultConfig, brand, z.widgetType, { genericPlaceholders: false });
        await tx.templateZone.create({
          data: {
            templateId: tpl.id,
            name: z.name || `${z.widgetType.toLowerCase()} ${i + 1}`,
            widgetType: z.widgetType,
            x: z.x,
            y: z.y,
            width: z.width,
            height: z.height,
            zIndex: i + 1,
            sortOrder: i,
            defaultConfig: cfg && Object.keys(cfg).length ? JSON.stringify(cfg) : null,
            touchAction: resolveActionTarget(z.touchAction),
            // F-AI1 (2026-06-26) — place each zone on ITS scene. The
            // sanitizer carries the AI's per-zone scene NAME as `sceneRef`;
            // resolve it to the created scene's id (fall back to the default
            // scene when absent/unmatched). Previously hardcoded
            // `defaultSceneId`, so an AI multi-scene template dumped ALL
            // content on scene 1 and destination scenes rendered blank.
            sceneId:
              ((z as any).sceneRef && sceneNameToId.get(String((z as any).sceneRef).toLowerCase())) ||
              defaultSceneId,
          } as any,
        });
      }

      const fresh = await tx.template.findUnique({
        where: { id: tpl.id, tenantId: req.user.tenantId },
        include: {
          zones: { orderBy: { sortOrder: 'asc' } },
          scenes: { orderBy: { sortOrder: 'asc' } } as any,
        } as any,
      });
      return fresh;
    });
  }

  // ───────────────────────────────────────────────────────
  // IMAGERY wave (2026-06-28) — stock-photo re-host + AI-photo upgrade
  // ───────────────────────────────────────────────────────

  /**
   * Re-host every EXTERNAL stock photo on a candidate (the background bgImage +
   * any IMAGE zone assetUrl) into our own Supabase bucket, swapping the URL in
   * place. Durable + service-worker-cacheable on Taurus/offline players, vs a
   * provider URL that can rotate/expire/CDN-miss. Best-effort: a rehost failure
   * keeps the provider URL (the board still renders). SSRF-safe: ONLY the trusted
   * Pexels image host is ever fetched (isRehostableStockUrl), and safeFetch adds
   * the full SSRF guard on top. Mutates `zones` + `background` in place.
   */
  private async rehostStockImages(
    tenantId: string,
    zones: Array<{ widgetType?: string; defaultConfig?: any }>,
    background?: { bgColor?: string; bgGradient?: string; bgImage?: string },
  ): Promise<void> {
    // De-dupe identical URLs so a shared photo is fetched + stored once.
    const cache = new Map<string, string>();
    const rehost = async (url: string): Promise<string | undefined> => {
      if (cache.has(url)) return cache.get(url);
      const hosted = await this.rehostStockUrl(tenantId, url);
      if (hosted) cache.set(url, hosted);
      return hosted;
    };

    if (background?.bgImage && isRehostableStockUrl(background.bgImage)) {
      const hosted = await rehost(background.bgImage);
      if (hosted) background.bgImage = hosted;
    }
    for (const z of zones || []) {
      if (z?.widgetType !== 'IMAGE') continue;
      const cfg = z.defaultConfig;
      if (!cfg || typeof cfg !== 'object') continue;
      const asset = cfg.assetUrl;
      if (typeof asset === 'string' && isRehostableStockUrl(asset)) {
        const hosted = await rehost(asset);
        if (hosted) cfg.assetUrl = hosted;
      }
    }
  }

  /**
   * Fetch ONE external stock photo (SSRF-guarded) and store it in our Supabase
   * bucket with the bucket's immutable Cache-Control. Returns the public Supabase
   * URL, or undefined on ANY failure (caller keeps the provider URL). The caller
   * has already host-allowlisted the URL (Pexels), and safeFetch re-validates the
   * scheme/port + DNS + connect-time pin — defense in depth.
   */
  private async rehostStockUrl(tenantId: string, sourceUrl: string): Promise<string | undefined> {
    // One re-host path for every remote image we copy (2026-09-22): the same
    // safeFetch caps, image-only check and `ai-stock/<tenant>/<hash16>.<ext>`
    // path this method always used, now shared with the AI Designer's assets.
    return rehostRemoteImage(
      sourceUrl,
      { tenantId, prefix: 'ai-stock' },
      { storage: this.storage },
    );
  }

  /**
   * The Concierge reference's logo, photo and palette, CHECKED and copied to
   * our storage (designer-assets.ts). Never throws: any failure returns a
   * result with no images — the reference then carries no image URL at all
   * rather than a third-party one.
   */
  private async resolveReferenceAssets(
    tenantId: string,
    preview: any,
    body: unknown,
  ): Promise<ResolvedDesignerAssets> {
    try {
      // The canvas the operator is designing for (the Concierge sends it with
      // the URL since 2026-09-23 — ConciergeReferenceUrlSchema passes it
      // through), so the photo is sized for that board rather than for 4K.
      // Absent (an older client): the Designer's 3840×2160.
      const dims = (body && typeof body === 'object' ? body : {}) as {
        screenWidth?: unknown;
        screenHeight?: unknown;
      };
      const screenWidth =
        typeof dims.screenWidth === 'number' ? dims.screenWidth : undefined;
      const screenHeight =
        typeof dims.screenHeight === 'number' ? dims.screenHeight : undefined;
      const assets = await resolveDesignerAssets(
        {
          tenantId,
          preview,
          screenWidth,
          screenHeight,
          // No `priorityPhotos` here, on purpose (2026-09-23). An operator's
          // uploaded photo is its OWN reference (concierge/reference/image →
          // imageSource 'upload'), and the web ranks it above this site photo
          // when it builds the Designer request (upload > POS > site > stock).
          // A POS photo belongs to ONE menu item, so it rides in the POS-bound
          // plan as that row's photo (designer-pos-binding.ts), never as the
          // hero of a site reference.
          stockQuery: stockQueryFromPreview(preview),
        },
        {
          storage: this.storage ?? null,
          stock: this.stockImages ?? new StockImageService(),
          log: (m) => this.auditLogger.warn(m),
        },
      );
      if (assets.rejected.length) {
        this.auditLogger.log(
          `concierge reference assets: logo=${assets.logo ? 'ok' : 'none'} photo=${assets.photo ? assets.photo.source : 'none'} ` +
            `palette=${assets.paletteSource} rejected=${assets.rejected
              .slice(0, 6)
              .map((r) => `${r.role}:${r.reason}`)
              .join('; ')}`,
        );
      }
      return assets;
    } catch {
      return unresolvedDesignerAssets(preview);
    }
  }

  // Wave (2026-06-28) — the AI-photo UPGRADE. Swap a board's background for a
  // freshly AI-generated, on-brand photo (the one-tap "+AI photo" affordance).
  // Reuses AiService.generateImage (BYOK image-gen + Supabase persist + caps +
  // audit + tier discipline — NEVER the platform key for an image). Anthropic /
  // no-image-provider tenants get a friendly AI_IMAGE_UNAVAILABLE (the FE then
  // tells them to add an OpenAI/Google key) — the board keeps its current bg.
  @Post(':id/regenerate-image')
  @UseGuards(AiPersonLimitGuard)
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async regenerateImage(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: { prompt?: string },
  ) {
    // Tenant-scope the template (never let one tenant repaint another's board).
    const tpl = await this.prisma.client.template.findFirst({
      where: { id, tenantId: req.user.tenantId },
      select: { id: true, name: true, description: true, screenWidth: true, screenHeight: true },
    });
    if (!tpl) throw new HttpException({ code: 'TEMPLATE_NOT_FOUND', message: 'Template not found' }, HttpStatus.NOT_FOUND);

    // A real prompt is required (the operator/AffordanceFE may pass a derived one
    // from the board copy). Bounded; AiService re-clamps + brand-weaves it.
    const prompt = (body?.prompt || '').trim();
    if (!prompt) {
      throw new BadRequestException({ code: 'TEMPLATE_IMAGE_PROMPT_REQUIRED', message: 'Describe the photo you want (or generate the board first).' });
    }

    // Generate via the existing BYOK image path (throws AI_IMAGE_UNAVAILABLE /
    // cap / quota errors the FE already knows how to surface). The returned asset
    // is ALREADY in our Supabase bucket — no rehost needed.
    const img = await this.ai.generateImage({
      tenantId: req.user.tenantId,
      userId: req.user.id,
      role: req.user.role,
      prompt: prompt.slice(0, 1000),
      size: tpl.screenHeight > tpl.screenWidth ? '1024x1792' : '1792x1024',
    });

    // Swap the board's bgImage to the AI photo (the background zone's gradient
    // stays as the load/error fallback). The IMAGE background zone, if present,
    // also points at the top-level bgImage via the renderer's precedence.
    await this.prisma.client.template.update({
      where: { id: tpl.id, tenantId: req.user.tenantId },
      data: { bgImage: img.fileUrl } as any,
    });

    await this.audit(req, 'TEMPLATE_UPDATED', tpl.id, {
      name: tpl.name,
      via: 'ai-regenerate-image',
      provider: img.provider,
    });

    return { bgImage: img.fileUrl, assetId: img.id };
  }

  // ───────────────────────────────────────────────────────
  // CREATE FROM PRESET — one-click template from system preset
  // ───────────────────────────────────────────────────────

  @Post('from-preset/:presetId')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN, AppRole.CONTRIBUTOR)
  async createFromPreset(
    @Request() req: any,
    @Param('presetId') presetId: string,
    @Body(new ZodValidationPipe(TemplateNameOnlySchema)) body: TemplateNameOnlyInput,
  ) {
    // Quarantine gate (audit W0-08 / S16). A quarantined preset is seeded/kept
    // ARCHIVED so it never shows in the gallery — but the ARCHIVED row still
    // exists with `isSystem: true`, and the in-memory preset packs still carry
    // the definition, so a known/guessable preset id would otherwise clone it
    // into a live ACTIVE tenant template. Reject BEFORE either the DB or the
    // in-memory clone path runs (both resolve the same `presetId`).
    if (QUARANTINED_PRESET_IDS.has(presetId)) {
      throw new HttpException(
        { code: 'TEMPLATE_NOT_AVAILABLE', message: 'This template is not available' },
        HttpStatus.BAD_REQUEST,
      );
    }

    // Try database first (seeded system templates)
    // ten-ok: `isSystem: true` IS the scope. System presets are the shared, tenant-less
    // catalogue every tenant may clone from (Template.tenantId is null on those rows),
    // so no tenant predicate exists to add; the quarantine gate above already rejects
    // ids that must not be cloneable. A tenant-owned row can never match this where.
    let source = await this.prisma.client.template.findFirst({
      where: { id: presetId, isSystem: true },
      include: {
        zones: { orderBy: { sortOrder: 'asc' } },
        scenes: { orderBy: { sortOrder: 'asc' } },
      },
    });

    // Fall back to in-memory presets
    if (!source) {
      // Search both vertical packs — the preset id is globally
      // unique across files, and "clone this preset" still works even
      // if an admin bookmarks a preset id outside their own vertical.
      const preset =
        SYSTEM_TEMPLATE_PRESETS.find((p) => p.id === presetId) ||
        FITNESS_TEMPLATE_PRESETS.find((p) => p.id === presetId);
      if (!preset) {
        throw new HttpException({ code: 'TEMPLATE_PRESET_NOT_FOUND', message: 'Preset not found' }, HttpStatus.NOT_FOUND);
      }
      // Auto-inherit tenant brand. Preset's own bgColor/zone configs
      // win — most presets are themed by design (Sunny Meadow,
      // Animated Rainbow) and we never want to wipe their look. We
      // ONLY paint blanks: a preset that left bgColor null falls
      // through to the tenant surface; a zone that didn't set
      // color/fontFamily picks up the brand ink/heading. brandKit is
      // attached on the new copy regardless so the editor's "this
      // template's brand" panel shows it.
      const brand = await this.getBrandDefaults(req.user.tenantId);
      const presetResult = await this.prisma.client.template.create({
        data: {
          tenantId: req.user.tenantId,
          name: body.name || preset.name,
          description: preset.description,
          category: preset.category,
          orientation: preset.orientation,
          schoolLevel: preset.schoolLevel ?? 'UNIVERSAL',
          screenWidth: preset.screenWidth || (preset.orientation === 'PORTRAIT' ? 2160 : 3840),
          screenHeight: preset.screenHeight || (preset.orientation === 'PORTRAIT' ? 3840 : 2160),
          // Carry themed background from preset (optional — most presets leave it null)
          bgColor: preset.bgColor ?? brand.surface ?? null,
          bgGradient: preset.bgGradient ?? null,
          bgImage: preset.bgImage ?? null,
          brandKit: brand.brandKit ?? undefined,
          createdById: req.user.id,
          zones: {
            create: preset.zones.map((z, i) => {
              const cfg = this.applyBrandToZoneConfig(z.defaultConfig, brand, z.widgetType);
              return {
                name: z.name,
                widgetType: z.widgetType,
                x: z.x,
                y: z.y,
                width: z.width,
                height: z.height,
                zIndex: z.zIndex ?? 0,
                sortOrder: z.sortOrder ?? i,
                defaultConfig: Object.keys(cfg).length ? JSON.stringify(cfg) : null,
              };
            }),
          },
        },
        include: { zones: { orderBy: { sortOrder: 'asc' } } },
      });
      await this.audit(req, 'TEMPLATE_CREATED', presetResult.id, {
        name: presetResult.name,
        via: 'preset',
        presetId,
      });
      return mapTemplate(presetResult);
    }

    // Clone from database system template — same fill-blanks rule. A system
    // touch kiosk keeps its pages, its taps and its touch settings exactly as
    // Duplicate does (template-copy.ts): this is "Use this template".
    const dbBrand = await this.getBrandDefaults(req.user.tenantId);
    const presetPlan = planTemplateCopy(source as any, (parsed, z) =>
      this.applyBrandToZoneConfig(parsed, dbBrand, z.widgetType));
    const dbPresetResult = await this.writeTemplateCopy(req, presetPlan, {
      tenantId: req.user.tenantId,
      name: body.name || `${source.name} (Copy)`,
      description: source.description,
      category: source.category,
      orientation: source.orientation,
      screenWidth: source.screenWidth,
      screenHeight: source.screenHeight,
      bgColor: source.bgColor || dbBrand.surface || null,
      bgImage: source.bgImage,
      bgGradient: source.bgGradient,
      brandKit: dbBrand.brandKit ?? undefined,
      isTouchEnabled: source.isTouchEnabled === true,
      ...(typeof source.idleResetMs === 'number' ? { idleResetMs: source.idleResetMs } : {}),
      createdById: req.user.id,
    });
    await this.audit(req, 'TEMPLATE_CREATED', dbPresetResult.id, {
      name: dbPresetResult.name,
      via: 'preset-db',
      presetId,
      pagesCopied: presetPlan.counts.pages,
      zonesCopied: presetPlan.counts.zones,
      pageLinksRemapped: presetPlan.counts.pageLinksRemapped,
      pageLinksCleared: presetPlan.counts.pageLinksCleared,
    });
    // Return shape preserved verbatim from before the audit change: this
    // branch historically returned the raw Prisma row (defaultConfig as
    // JSON strings), unlike the in-memory branch above which maps. Not
    // touching that to keep this a pure audit addition.
    return dbPresetResult;
  }

  /**
   * Writes a planned copy (template-copy.ts): the template, its pages and the
   * zones on each page in ONE nested create, so a copy is all there or not
   * there at all. A copy that comes back short is deleted (tenant-scoped) and
   * the request fails — a half copy is never handed back as the real one.
   * Returns the raw row with its zones and pages.
   */
  /**
   * The copy an earlier request with the same idempotency key made, if it is
   * still there (copy-idempotency.ts). Tenant-scoped: the id is derived from
   * the caller's tenant, and the read constrains it again.
   */
  private async findIdempotentCopy(req: any, copyId: string, withPages: boolean): Promise<any | null> {
    return this.prisma.client.template.findFirst({
      where: { id: copyId, tenantId: req.user.tenantId },
      include: {
        zones: { orderBy: { sortOrder: 'asc' } },
        ...(withPages ? { scenes: { orderBy: { sortOrder: 'asc' } } } : {}),
      },
    });
  }

  private async writeTemplateCopy(req: any, plan: TemplateCopyPlan, data: Record<string, unknown>): Promise<any> {
    const created: any = await this.prisma.client.template.create({
      data: {
        ...data,
        id: plan.templateId,
        tenantId: req.user.tenantId,
        zones: { create: plan.sharedZones },
        ...(plan.scenes.length > 0 ? { scenes: { create: plan.scenes } } : {}),
      } as any,
      include: {
        zones: { orderBy: { sortOrder: 'asc' } },
        scenes: { orderBy: { sortOrder: 'asc' } },
      },
    });
    try {
      assertCopyComplete(plan, created);
    } catch (err) {
      await this.prisma.client.template.deleteMany({ where: { id: created.id, tenantId: req.user.tenantId } });
      throw err;
    }
    return created;
  }

  // ───────────────────────────────────────────────────────
  // DUPLICATE — clone any template the user has access to
  // ───────────────────────────────────────────────────────

  @Post(':id/duplicate')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN, AppRole.CONTRIBUTOR)
  async duplicate(
    @Request() req: any,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(TemplateDuplicateSchema)) body: TemplateDuplicateInput,
  ) {
    // ten-ok: tenant scope IS applied — `OR: [{ tenantId: caller }, { isSystem: true }]`
    // below. Duplicating reads only the caller's own templates plus the tenant-less
    // system catalogue; the clone is written with the caller's tenantId.
    const source = await this.prisma.client.template.findFirst({
      where: {
        id,
        OR: [{ tenantId: req.user.tenantId }, { isSystem: true }],
      },
      include: {
        zones: { orderBy: { sortOrder: 'asc' } },
        // A touch kiosk's pages: without them the copy is one flat page.
        scenes: { orderBy: { sortOrder: 'asc' } },
      },
    });
    if (!source) throw new HttpException({ code: 'TEMPLATE_NOT_FOUND', message: 'Not found' }, HttpStatus.NOT_FOUND);

    // One copy per user action (copy-idempotency.ts): a second click, or a
    // retry after a response that never arrived, gets the copy already made.
    const copyId = idempotentTemplateId({
      tenantId: req.user.tenantId,
      userId: req.user.id,
      operation: `duplicate:${id}`,
      key: (body as { idempotencyKey?: unknown }).idempotencyKey,
    });
    if (copyId) {
      const already = await this.findIdempotentCopy(req, copyId, true);
      if (already) return already;
    }

    // Resolve canvas size: explicit body overrides win, otherwise inherit
    // the source's dimensions. Cap inputs at sane bounds — anything
    // outside this range is almost certainly a typo and would break the
    // builder's viewport calculations.
    const requestedW = Number.isFinite(body.screenWidth) ? Number(body.screenWidth) : 0;
    const requestedH = Number.isFinite(body.screenHeight) ? Number(body.screenHeight) : 0;
    const screenWidth = requestedW >= 100 && requestedW <= 15360 ? requestedW : source.screenWidth;
    const screenHeight = requestedH >= 100 && requestedH <= 15360 ? requestedH : source.screenHeight;
    const orientation =
      body.orientation === 'PORTRAIT' || body.orientation === 'LANDSCAPE'
        ? body.orientation
        : (screenHeight > screenWidth ? 'PORTRAIT' : 'LANDSCAPE');

    // Auto-inherit tenant brand on duplicate (fill blanks only —
    // don't repaint a deliberately-themed source). System presets
    // duplicated this way pick up the operator's brand exactly like
    // a from-preset clone does. User-template duplicates: if the
    // source already had a brand-filled config, the helper sees
    // existing keys and skips them; if blank, gets the tenant brand.
    const brand = await this.getBrandDefaults(req.user.tenantId);
    // The brands the source's zones have carried: a generic placeholder the
    // source holds under a named brand was typed, so the copy keeps it.
    const sourceHistory = previousBrands((source as any).brandKit);

    // Default name. If canvas was overridden, encode the new dimensions
    // so the operator can tell siblings apart at a glance.
    const canvasChanged = screenWidth !== source.screenWidth || screenHeight !== source.screenHeight;
    const defaultName = canvasChanged
      ? `${source.name} (${screenWidth}×${screenHeight})`
      : `${source.name} (Copy)`;

    // Every page, every zone on its own page, every link pointed at the
    // copy's pages (template-copy.ts). The plan refuses — before anything is
    // written — a zone it cannot copy faithfully.
    const plan = planTemplateCopy(source as any, (parsed, z) =>
      this.applyBrandToZoneConfig(parsed, brand, z.widgetType, { history: sourceHistory }), copyId);

    let duplicated: any;
    try {
      duplicated = await this.writeTemplateCopy(req, plan, {
      tenantId: req.user.tenantId,
      name: body.name || defaultName,
      description: source.description,
      category: source.category,
      orientation,
      screenWidth,
      screenHeight,
      bgColor: source.bgColor || brand.surface || null,
      bgImage: source.bgImage,
      bgGradient: source.bgGradient,
      // The source's per-template kit stays; a copy of the organisation
      // brand becomes the CURRENT one (the blanks just filled are brand B,
      // not the source's A), with A kept as history for the next rebrand.
      brandKit: (duplicateBrandKit((source as any).brandKit, brand.brandKit) as any) ?? undefined,
      // Website Tabs (2026-09-28): a touch kiosk stays a touch kiosk when it
      // is duplicated ("Use this template" on the Touch Kiosks tab IS a
      // duplicate). These two were dropped before, so every kiosk preset
      // opened in the builder as passive signage with its tap actions
      // hidden behind "enable touch on the template first".
      isTouchEnabled: source.isTouchEnabled === true,
      ...(typeof source.idleResetMs === 'number' ? { idleResetMs: source.idleResetMs } : {}),
      createdById: req.user.id,
      });
    } catch (err) {
      // The same key at the same moment: the other request's copy is the answer.
      const winner = copyId && isUniqueViolation(err) ? await this.findIdempotentCopy(req, copyId, true) : null;
      if (!winner) throw err;
      return winner;
    }
    await this.audit(req, 'TEMPLATE_CREATED', duplicated.id, {
      name: duplicated.name,
      via: 'duplicate',
      sourceId: id,
      pagesCopied: plan.counts.pages,
      zonesCopied: plan.counts.zones,
      pageLinksRemapped: plan.counts.pageLinksRemapped,
      pageLinksCleared: plan.counts.pageLinksCleared,
    });
    // Return shape preserved verbatim (raw Prisma row, as before).
    return duplicated;
  }

  // ───────────────────────────────────────────────────────
  // EXPORT — download a template as a portable JSON file
  // ───────────────────────────────────────────────────────
  // Cross-account move: an operator can export a template from one
  // tenant and import it into another (e.g. their own second account).
  // The envelope deliberately carries ONLY portable design data — no
  // id / tenantId / isSystem / createdBy / timestamps — so an import
  // always lands as a fresh, tenant-owned template.

  @Get(':id/export')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN, AppRole.CONTRIBUTOR)
  async exportTemplate(@Request() req: any, @Param('id') id: string) {
    // Same read gate as duplicate: the caller's own tenant templates,
    // plus system presets (which every tenant may read).
    // ten-ok: tenant scope IS applied — `OR: [{ tenantId: caller }, { isSystem: true }]`
    // on the same where clause. This is the EXPORT read gate: a tenant-B template id
    // cannot match, so the export envelope can only ever contain the caller's own
    // design data or a system preset.
    const tpl = await this.prisma.client.template.findFirst({
      where: { id, OR: [{ tenantId: req.user.tenantId }, { isSystem: true }] },
      include: {
        zones: { orderBy: { sortOrder: 'asc' } },
        scenes: { orderBy: { sortOrder: 'asc' } },
      },
    });
    if (!tpl) throw new HttpException({ code: 'TEMPLATE_NOT_FOUND', message: 'Template not found' }, HttpStatus.NOT_FOUND);

    const sceneNameById = new Map(tpl.scenes.map((sc) => [sc.id, sc.name]));

    const parseCfg = (s: string | null): any => {
      if (!s) return undefined;
      try { return JSON.parse(s); } catch { return undefined; }
    };

    const template: any = {
      name: tpl.name,
      category: tpl.category,
      orientation: tpl.orientation,
      screenWidth: tpl.screenWidth,
      screenHeight: tpl.screenHeight,
      zones: tpl.zones.map((z) => {
        // A page link kept inside a widget (Button list row, Directory search
        // entry, Floor map pin) travels by page NAME, like the zone's page
        // below; import points it at the new board's page. A link to a page
        // this board does not have is not carried.
        const cfg = remapSceneLinksInConfig(parseCfg(z.defaultConfig), sceneNameById).config as any;
        return {
          name: z.name,
          widgetType: z.widgetType,
          x: z.x, y: z.y, width: z.width, height: z.height,
          zIndex: z.zIndex,
          sortOrder: z.sortOrder,
          ...(cfg !== undefined ? { defaultConfig: cfg } : {}),
          // 2026-09-15 — the export used to stop at geometry and config, so a
          // touch kiosk came back as a flat board: its scenes gone, every tap
          // action gone, every locked zone unlocked. An export that silently
          // drops what the builder holds is worse than no export, because the
          // loss only shows up when someone reopens the file somewhere else.
          //
          // A zone's scene is exported by NAME, not id: ids are regenerated on
          // import, and a name is the only thing that survives the trip.
          ...(z.sceneId
            ? { sceneName: sceneNameById.get(z.sceneId) ?? undefined }
            : {}),
          ...(z.locked ? { locked: true } : {}),
          // 2026-12-12 (owner-reported bug) — a zone's own "Go to page" travels
          // by page NAME too: the page id it held means nothing on the board
          // the file is imported into. A link to a page this board does not
          // have is not carried (Back and other actions are kept as they are).
          ...(() => {
            const tap = remapTouchAction(z.touchAction, sceneNameById).action;
            return tap ? { touchAction: tap } : {};
          })(),
        };
      }),
    };

    // Scenes in their own order, so a multi-scene kiosk rebuilds as one.
    if (tpl.scenes.length > 0) {
      template.scenes = tpl.scenes.map((sc) => ({
        name: sc.name,
        sortOrder: sc.sortOrder,
        isDefault: sc.isDefault,
      }));
    }
    if (tpl.isTouchEnabled) template.isTouchEnabled = true;
    if (typeof tpl.idleResetMs === 'number') template.idleResetMs = tpl.idleResetMs;
    // Optional fields — only include when set so the import schema's
    // .optional() checks pass cleanly (no explicit nulls in the file).
    if (tpl.description) template.description = tpl.description;
    if (tpl.bgColor) template.bgColor = tpl.bgColor;
    if (tpl.bgImage) template.bgImage = tpl.bgImage;
    if (tpl.bgGradient) template.bgGradient = tpl.bgGradient;

    return {
      _format: 'educms.template',
      _version: 1,
      exportedAt: new Date().toISOString(),
      template,
    };
  }

  // ───────────────────────────────────────────────────────
  // IMPORT — create a template from an exported JSON file
  // ───────────────────────────────────────────────────────
  // Accepts the envelope produced by GET :id/export. The template
  // always lands in the CALLER's tenant as a fresh, non-system
  // template — this is a create, so it carries the same admin RBAC as
  // POST /. The file is fully untrusted input: the envelope is
  // shape-checked, then the inner template runs through the exact same
  // Zod schema + create path as a hand-built template.

  @Post('import')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async importTemplate(@Request() req: any, @Body() body: any) {
    if (!body || typeof body !== 'object' || body._format !== 'educms.template') {
      throw new HttpException({ code: 'TEMPLATE_IMPORT_INVALID_FILE', message: 'That file is not an EduCMS template export.' }, HttpStatus.BAD_REQUEST);
    }
    if (body._version !== 1) {
      throw new HttpException({ code: 'TEMPLATE_IMPORT_VERSION_UNSUPPORTED', message: `Unsupported template file version (${body._version}). This server expects version 1.` }, HttpStatus.BAD_REQUEST);
    }
    const parsed = TemplateCreateSchema.safeParse(body.template);
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      const where = first?.path?.length ? ` (${first.path.join('.')})` : '';
      throw new HttpException({ code: 'TEMPLATE_IMPORT_MALFORMED', message: `Template file is malformed${where}: ${first?.message || 'invalid'}` }, HttpStatus.BAD_REQUEST);
    }
    // Scenes, and the zones that belong to them (2026-09-15). Zones reference
    // a page by NAME because ids are regenerated on import and a name is the
    // only thing that survives the trip; page links inside widgets travel by
    // name too (see export).
    //
    // 2026-12-12 (owner-reported bug) — the import went through the flat
    // create path and then patched pages on afterwards, and that path dropped
    // `isTouchEnabled`, `idleResetMs` and every zone's own tap (`touchAction`):
    // an imported kiosk came back with Touch off, the 60-second default and
    // buttons that went nowhere. It is now ONE nested create (template, pages,
    // zones — all of it or none of it), planned in memory by the same planner
    // the duplicate uses (template-copy.ts): new page ids, every link
    // (a zone's tap, Button list rows, Directory entries, Floor map pins)
    // pointed at them, shared zones kept shared, locks kept.
    //
    // A link the file names by something that is not one of its pages (an
    // older export carried a zone's tap as the OLD page id) cannot be resolved:
    // it is cleared AND reported back (`importReport.unresolvedLinks`) so the
    // operator is told which buttons to re-link, never silently.
    const data = parsed.data as any;
    const zonesIn: any[] = Array.isArray(data.zones) ? data.zones : [];
    for (const zone of zonesIn) validateZoneBounds(zone);
    assertZoneUrlsSafe(zonesIn);
    await assertFanCamTextSchoolSafe(this.prisma.client, req.user.tenantId, zonesIn);

    // Pages, keyed by their (trimmed) name. A link names the page as the file
    // wrote it, which may be the untrimmed, uncut name.
    const sceneSpecs: Array<{ name?: unknown; sortOrder?: unknown; isDefault?: unknown }> =
      Array.isArray(data.scenes) ? data.scenes : [];
    const pageKey = new Map<string, string>();
    const sourcePages: Array<{ id: string; name: string; sortOrder: number; isDefault: boolean }> = [];
    for (const [i, spec] of sceneSpecs.entries()) {
      const full = String(spec?.name ?? '').trim();
      const name = String(spec?.name ?? '').slice(0, 120).trim();
      if (!name || pageKey.has(name)) continue;
      pageKey.set(name, name);
      if (full && !pageKey.has(full)) pageKey.set(full, name);
      sourcePages.push({
        id: name,
        name,
        sortOrder: Number.isFinite(spec?.sortOrder) ? Number(spec.sortOrder) : i,
        isDefault: spec?.isDefault === true,
      });
    }
    const startKey = (sourcePages.find((p) => p.isDefault) ?? [...sourcePages].sort((a, b) => a.sortOrder - b.sortOrder)[0])?.id ?? null;

    const unresolvedLinks: Array<{ widget: string; count: number }> = [];
    const widgetsOnUnknownPage: string[] = [];
    const malformed: string[] = [];
    const sourceZones: SourceZone[] = zonesIn.map((z: any, i: number) => {
      const name = String(z.name);
      const cfgIn = z.defaultConfig;
      let cfg: unknown = cfgIn;
      if (cfgIn != null && (typeof cfgIn !== 'object' || Array.isArray(cfgIn))) {
        malformed.push(name);
        cfg = undefined;
      }
      const links = remapSceneLinksInConfig(cfg, pageKey);
      const tap = remapTouchAction(z.touchAction, pageKey);
      const lost = links.cleared + (tap.cleared ? 1 : 0);
      if (lost > 0) unresolvedLinks.push({ widget: name, count: lost });
      const wanted = typeof z.sceneName === 'string' ? z.sceneName.trim() : '';
      let sceneId: string | null = wanted ? (pageKey.get(wanted) ?? null) : null;
      if (wanted && !sceneId) {
        // A page the file does not define: on the start page, not on every
        // page, and reported.
        widgetsOnUnknownPage.push(name);
        sceneId = startKey;
      }
      return {
        name,
        widgetType: z.widgetType,
        x: z.x, y: z.y, width: z.width, height: z.height,
        zIndex: z.zIndex ?? 0,
        sortOrder: z.sortOrder ?? i,
        defaultConfig: links.config && typeof links.config === 'object' ? JSON.stringify(links.config) : null,
        sceneId,
        touchAction: tap.action,
        locked: z.locked === true,
      };
    });
    if (malformed.length > 0) {
      throw new HttpException(
        { code: 'TEMPLATE_IMPORT_MALFORMED', message: `Template file is malformed: the settings of ${malformed.map((n) => `"${n}"`).join(', ')} are not an object.` },
        HttpStatus.BAD_REQUEST,
      );
    }

    const brand = await this.getBrandDefaults(req.user.tenantId);
    // These zones may be the tenant's own (an export of their board): a
    // generic word in them was typed — same rule as create().
    const plan = planTemplateCopy({ scenes: sourcePages, zones: sourceZones }, (parsedCfg, z) =>
      this.applyBrandToZoneConfig(parsedCfg, brand, z.widgetType, { genericPlaceholders: false }));
    const screenWidth = data.screenWidth || 3840;
    const screenHeight = data.screenHeight || 2160;
    const idle = typeof data.idleResetMs === 'number' && Number.isFinite(data.idleResetMs)
      ? Math.max(5_000, Math.min(600_000, data.idleResetMs)) // same window as update()
      : undefined;
    const created = await this.writeTemplateCopy(req, plan, {
      name: String(data.name).trim(),
      description: data.description || null,
      category: data.category || 'CUSTOM',
      orientation: data.orientation || (screenHeight > screenWidth ? 'PORTRAIT' : 'LANDSCAPE'),
      screenWidth,
      screenHeight,
      bgColor: data.bgColor || brand.surface || backgroundToPersist(data) || null,
      bgImage: data.bgImage || null,
      bgGradient: data.bgGradient || null,
      brandKit: brand.brandKit ?? undefined,
      isTouchEnabled: data.isTouchEnabled === true,
      ...(idle !== undefined ? { idleResetMs: idle } : {}),
      createdById: req.user.id,
    });

    const importReport = {
      pages: plan.counts.pages,
      zones: plan.counts.zones,
      pageLinksRestored: plan.counts.pageLinksRemapped,
      unresolvedLinks,
      widgetsOnUnknownPage,
    };
    await this.audit(req, 'TEMPLATE_IMPORTED', created.id, {
      name: created.name,
      zoneCount: plan.counts.zones,
      scenesRestored: plan.counts.pages,
      zonesPlacedInScenes: plan.scenes.reduce((n, sc) => n + sc.zones.create.length, 0),
      pageLinksRestored: plan.counts.pageLinksRemapped,
      pageLinksUnresolved: unresolvedLinks.reduce((n, l) => n + l.count, 0),
      pageLinksCleared: unresolvedLinks.reduce((n, l) => n + l.count, 0),
      widgetsOnUnknownPage: widgetsOnUnknownPage.length,
      isTouchEnabled: data.isTouchEnabled === true,
    });
    return { ...mapTemplate(created), importReport };
  }

  // ───────────────────────────────────────────────────────
  // SAVE — one design revision per write (2026-12-12)
  //
  // Three endpoints write a template's design: PUT /:id (settings), PUT
  // /:id/zones (layout, the legacy second half of the editor's Save) and PUT
  // /:id/document (both, the editor's Save since 2026-12-12). They share the
  // checks and the writes below so they cannot drift.
  //
  // The revision is `Template.updatedAt`. Every write of the design:
  //   - advances it, INCLUDING a layout-only write (owner-reported: the zone
  //     replace used to leave it alone, so an editor who opened the template
  //     between the two halves of another editor's Save kept a baseline that
  //     still matched, and its next Save silently undid the other layout);
  //   - when the caller sent `expectedUpdatedAt`, checks it twice: early
  //     (`assertNotStale`, so a stale save fails before any validation) and at
  //     COMMIT — the template row is the transaction's first write, filtered
  //     on the revision this request READ (`updatedAt = <read value>`), so of
  //     two saves on one baseline Postgres lets exactly one through and the
  //     other's filter matches nothing (P2025 → the same 409 TEMPLATE_STALE,
  //     carrying the real current revision).
  // Writing the template row first also takes its row lock before the zone
  // rows are touched, so two saves of one template never interleave.
  // ───────────────────────────────────────────────────────

  /** The tenant-scoped read every save starts from, and the refusals before any write. */
  private async loadTemplateForSave(req: any, id: string) {
    const template = await this.prisma.client.template.findFirst({
      where: { id, tenantId: req.user.tenantId },
    });
    if (!template) throw new HttpException({ code: 'TEMPLATE_NOT_FOUND', message: 'Not found' }, HttpStatus.NOT_FOUND);
    if (template.isSystem) {
      throw new HttpException({ code: 'TEMPLATE_SYSTEM_READ_ONLY', message: 'Cannot modify system templates. Duplicate it first.' }, HttpStatus.FORBIDDEN);
    }
    // INJ-003 — an Editor may not edit a template that is already live on
    // screens: settings (bgColor / bgImage / bgGradient render on the wall
    // exactly like a zone does) and layout alike.
    await this.assertContributorMayEditLiveTemplate(req, id);
    return template;
  }

  /** Same rule as `assertNotStale`: a missing or unparseable value opts out. */
  private isGuarded(expectedUpdatedAt: string | null | undefined): boolean {
    return !!expectedUpdatedAt && !Number.isNaN(Date.parse(expectedUpdatedAt));
  }

  /** The next revision: now, and always strictly after the one this request read. */
  private nextRevision(read: Date): Date {
    return new Date(Math.max(Date.now(), read.getTime() + 1));
  }

  /**
   * The `where` of the revision write. Guarded: only the row as this request
   * read it (compare-and-swap at commit). Unguarded (the explicit Overwrite,
   * or a caller that never sends the field): the row, whatever its revision.
   */
  private revisionWhere(req: any, template: { id: string; updatedAt: Date }, expectedUpdatedAt: string | null | undefined) {
    return {
      id: template.id,
      tenantId: req.user.tenantId,
      ...(this.isGuarded(expectedUpdatedAt) ? { updatedAt: template.updatedAt } : {}),
    };
  }

  /** A revision write whose filter matched nothing: someone saved in between (or the row is gone). */
  private async rethrowLostRevision(e: any, req: any, id: string): Promise<never> {
    if (e?.code !== 'P2025') throw e;
    const now = await this.prisma.client.template.findFirst({
      where: { id, tenantId: req.user.tenantId },
      select: { updatedAt: true },
    });
    if (!now) throw new HttpException({ code: 'TEMPLATE_NOT_FOUND', message: 'Not found' }, HttpStatus.NOT_FOUND);
    throw staleTemplateException(now.updatedAt);
  }

  /**
   * The settings columns a save writes. A property the body leaves out keeps
   * its stored value (`description: ''` clears; an omitted description stays).
   */
  private settingsData(template: { bgColor: string | null; bgImage: string | null; bgGradient: string | null }, body: TemplateUpdateInput): Record<string, unknown> {
    // Clamp idleResetMs into a sane window so a buggy client can't
    // brick a kiosk by saving idleResetMs=0 (visitor flow returns
    // home before the first frame paints). 5s floor, 10min ceiling.
    const clampedIdle = typeof body.idleResetMs === 'number' && Number.isFinite(body.idleResetMs)
      ? Math.max(5_000, Math.min(600_000, body.idleResetMs))
      : undefined;

    // The same rule as create, applied to what the row will END UP with:
    // the builder's metadata save sends `bgColor: meta.bgColor || null`, so
    // a template created with a brand surface and then saved once without
    // anyone opening the Background panel is exactly how a row stopped
    // stating its background. See `template-background.ts`.
    const statedBgColor = backgroundToPersist({
      bgColor: body.bgColor !== undefined ? body.bgColor : template.bgColor,
      bgImage: body.bgImage !== undefined ? body.bgImage : template.bgImage,
      bgGradient: body.bgGradient !== undefined ? body.bgGradient : template.bgGradient,
    });

    return {
      ...(body.name && { name: body.name.trim() }),
      ...(body.description !== undefined && { description: body.description }),
      ...(body.category && { category: body.category }),
      ...(body.orientation && { orientation: body.orientation }),
      ...(body.screenWidth && { screenWidth: body.screenWidth }),
      ...(body.screenHeight && { screenHeight: body.screenHeight }),
      ...(body.status && { status: body.status }),
      ...(body.bgColor !== undefined && { bgColor: body.bgColor }),
      ...(body.bgImage !== undefined && { bgImage: body.bgImage }),
      ...(body.bgGradient !== undefined && { bgGradient: body.bgGradient }),
      // Written LAST so it wins over a `bgColor: null` in the same body.
      ...(statedBgColor !== undefined && { bgColor: statedBgColor }),
      ...(typeof body.isTouchEnabled === 'boolean' && { isTouchEnabled: body.isTouchEnabled }),
      ...(clampedIdle !== undefined && { idleResetMs: clampedIdle }),
    };
  }

  /** Every check a layout must pass before anything is written. */
  private async assertLayoutWritable(req: any, id: string, zones: TemplateReplaceZonesInput['zones']): Promise<void> {
    for (const zone of zones) {
      validateZoneBounds(zone);
    }
    // INJ-003 — scheme/SSRF gate on every URL-bearing zone config
    // (WEBPAGE / EXTERNAL_HTML / STREAMING). `defaultConfig` is z.any() and
    // is persisted verbatim, so this is the only place a `javascript:` /
    // `data:` iframe src can be stopped server-side.
    assertZoneUrlsSafe(zones);
    await assertFanCamTextSchoolSafe(this.prisma.client, req.user.tenantId, zones);

    // Phase D2.5 — guard sceneId references. The atomic replace would
    // happily insert sceneIds that don't belong to this template (or don't
    // exist at all); validating up-front gives the operator a friendly error
    // instead of a foreign-key violation later.
    const referencedSceneIds = Array.from(
      new Set(
        zones
          .map((z) => z.sceneId)
          .filter((s): s is string => typeof s === 'string' && !!s),
      ),
    );
    if (referencedSceneIds.length > 0) {
      const validScenes = await (this.prisma.client as any).templateScene.findMany({
        where: { templateId: id, id: { in: referencedSceneIds } },
        select: { id: true },
      });
      const validIds = new Set((validScenes as Array<{ id: string }>).map((s) => s.id));
      const bad = referencedSceneIds.filter((sid) => !validIds.has(sid));
      if (bad.length > 0) {
        throw new HttpException({ code: 'TEMPLATE_ZONE_SCENE_MISMATCH', message: `Zones reference scene ids that don't belong to this template: ${bad.join(', ')}` }, HttpStatus.BAD_REQUEST);
      }
    }
  }

  /**
   * ONE transaction: the revision write (with the settings, if any), the
   * delete-all-and-recreate of the zones, and the read-back of the committed
   * state. Batch form: Prisma runs the operations in order inside one
   * BEGIN/COMMIT and rolls all of them back when one fails — including the
   * revision write's P2025 — and the manifest-cache wrapper bumps after it.
   */
  private async commitDesign(
    req: any,
    template: { id: string; updatedAt: Date },
    expectedUpdatedAt: string | null | undefined,
    settings: Record<string, unknown>,
    zones: TemplateReplaceZonesInput['zones'],
  ): Promise<any> {
    const id = template.id;
    const client = this.prisma.client;
    const ops: any[] = [
      client.template.update({
        where: this.revisionWhere(req, template, expectedUpdatedAt),
        data: { ...settings, updatedAt: this.nextRevision(template.updatedAt) } as any,
        select: { id: true },
      }),
      client.templateZone.deleteMany({ where: { templateId: id } }),
      ...zones.map((z, i) =>
        client.templateZone.create({
          data: {
            templateId: id,
            name: z.name,
            widgetType: z.widgetType,
            x: z.x,
            y: z.y,
            width: z.width,
            height: z.height,
            zIndex: z.zIndex ?? 0,
            sortOrder: z.sortOrder ?? i,
            defaultConfig: z.defaultConfig ? JSON.stringify(z.defaultConfig) : null,
            // Phase D1 — persist TouchActionConfig. The player runtime
            // reads zone.touchAction; the column accepts arbitrary
            // JSON so future TouchActionConfig variants don't need
            // schema migrations.
            touchAction: z.touchAction == null ? null : (z.touchAction as any),
            // Phase D2.5 — scene assignment. Null = shared across
            // every scene. Validated by assertLayoutWritable.
            sceneId: z.sceneId ?? null,
            // M0-7 (2026-09-12) — the builder's per-zone lock. This replace
            // is the ONLY writer of the flag, so omitting it here is what
            // made "Lock" a session-only suggestion: every Save rewrote the
            // row without it. `=== true` (not `?? false`) so a pre-M0-7
            // client that omits the field — or sends a non-boolean — writes
            // an explicitly UNLOCKED zone rather than a Prisma type error.
            locked: z.locked === true,
          } as any,
        }),
      ),
      client.template.findUnique({
        where: { id, tenantId: req.user.tenantId },
        include: {
          zones: { orderBy: { sortOrder: 'asc' } },
          scenes: { orderBy: { sortOrder: 'asc' } } as any,
        } as any,
      }),
    ];
    try {
      const results = await client.$transaction(ops);
      return results[results.length - 1];
    } catch (e: any) {
      // 2026-12-13 — a page this layout names was deleted after
      // assertLayoutWritable checked it (an unguarded save racing a page
      // delete): the zone → page foreign key refuses the insert and the whole
      // batch rolls back. The same answer the up-front check gives, never a 500.
      if (e?.code === 'P2003' && /scene/i.test(String(e?.meta?.field_name ?? ''))) {
        throw new HttpException(
          { code: 'TEMPLATE_ZONE_SCENE_MISMATCH', message: "Zones reference scene ids that don't belong to this template." },
          HttpStatus.BAD_REQUEST,
        );
      }
      return this.rethrowLostRevision(e, req, id);
    }
  }

  /**
   * The design as it is before a save writes it (raw zone rows and the
   * recorded settings, pages included) — what `writeVersionRow` reads the
   * restored-from version by. Best-effort: a failed read is `null`, which
   * only means a version may be written as before.
   */
  private async liveDesignBefore(template: any): Promise<VersionState | null> {
    try {
      // The settings are the row the save already read; only its zones and
      // pages are read here (the save's own guard proves nobody wrote between).
      const [zones, scenes] = await Promise.all([
        (this.prisma.client as any).templateZone.findMany({ where: { templateId: template.id }, orderBy: { sortOrder: 'asc' } }),
        (this.prisma.client as any).templateScene.findMany({ where: { templateId: template.id }, orderBy: { sortOrder: 'asc' } }),
      ]);
      if (!Array.isArray(zones) || !Array.isArray(scenes)) return null;
      return { zones, meta: this.versionMeta({ ...template, scenes }) };
    } catch {
      return null;
    }
  }

  /** The builder-edited scalars a version row keeps (see TemplateVersion's schema comment). */
  private versionMeta(t: any): Record<string, unknown> {
    return {
      name: t.name,
      description: t.description,
      screenWidth: t.screenWidth,
      screenHeight: t.screenHeight,
      bgColor: t.bgColor,
      bgGradient: t.bgGradient,
      bgImage: t.bgImage,
      isTouchEnabled: t.isTouchEnabled,
      idleResetMs: t.idleResetMs,
      // The pages, when the row was read with them. Compared only (restore's
      // safety-snapshot check): snapshotVersion reads the pages itself, in
      // its own transaction, and records those — one writer for meta.pages.
      ...(Array.isArray(t.scenes) && {
        pages: (t.scenes as any[]).map((sc) => ({ id: sc.id, name: sc.name, sortOrder: sc.sortOrder, isDefault: sc.isDefault })),
      }),
    };
  }

  // ───────────────────────────────────────────────────────
  // UPDATE — template metadata (name, description, status)
  // ───────────────────────────────────────────────────────

  @Put(':id')
  // CONTRIBUTOR (Editor) may update their OWN, non-system templates: the
  // method below is tenant-scoped (findFirst {id, tenantId: req.user.tenantId})
  // AND throws on isSystem, so an Editor still can't touch system presets or
  // another tenant's templates. This was the metadata write the builder's
  // handleSave() hit FIRST — it was admin-only, so every Editor save 403'd
  // before the zones ever wrote. (2026-06-09 — "editor … fails to save".)
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN, AppRole.CONTRIBUTOR)
  async update(
    @Request() req: any,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(TemplateUpdateSchema)) body: TemplateUpdateInput,
  ) {
    const template = await this.loadTemplateForSave(req, id);
    // C2 — staleness guard (early). No-op when the client omits
    // expectedUpdatedAt. Enforced again at commit by revisionWhere.
    this.assertNotStale(template, body.expectedUpdatedAt);

    let updated: any;
    try {
      // One statement (UPDATE … WHERE id AND tenant AND updated_at = read
      // RETURNING), so the commit-time check needs no transaction here.
      updated = await this.prisma.client.template.update({
        where: this.revisionWhere(req, template, body.expectedUpdatedAt),
        data: { ...this.settingsData(template, body), updatedAt: this.nextRevision(template.updatedAt) } as any,
        include: { zones: { orderBy: { sortOrder: 'asc' } } },
      });
    } catch (e: any) {
      await this.rethrowLostRevision(e, req, id);
    }
    await this.audit(req, 'TEMPLATE_UPDATED', updated.id, {
      // Record which fields the operator changed (keys only, not values
      // — values can be large bgImage data URLs). Status changes
      // (DRAFT→PUBLISHED→ARCHIVED) are the forensically interesting ones.
      changedFields: Object.keys(body || {}),
      ...(body.status ? { status: body.status } : {}),
    });
    return mapTemplate(updated);
  }

  // ───────────────────────────────────────────────────────
  // REPLACE ZONES — atomic zone layout update (like playlist items)
  // The legacy second half of the editor's Save (an editor tab loaded before
  // PUT /:id/document existed still sends it). It now advances the revision
  // and checks the guard at commit like every other design write, so such a
  // tab can no longer produce the owner-reported "second editor undoes the
  // first" sequence. The legacy client guards it with the revision the
  // settings write returned and adopts this write's revision afterwards, so
  // it never trips over its own save.
  // ───────────────────────────────────────────────────────

  @Put(':id/zones')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN, AppRole.CONTRIBUTOR)
  async replaceZones(
    @Request() req: any,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(TemplateReplaceZonesSchema)) body: TemplateReplaceZonesInput,
  ) {
    const template = await this.loadTemplateForSave(req, id);
    // C2 — staleness guard on the MOST destructive of the two legacy save
    // calls (the delete-all-and-recreate), before any validation. No-op
    // when the client omits expectedUpdatedAt.
    this.assertNotStale(template, body.expectedUpdatedAt);
    await this.assertLayoutWritable(req, id, body.zones);

    const liveBefore = await this.liveDesignBefore(template);
    const freshTemplate = await this.commitDesign(req, template, body.expectedUpdatedAt, {}, body.zones);
    await this.audit(req, 'TEMPLATE_UPDATED', id, {
      via: 'replace-zones',
      zoneCount: body.zones.length,
    });
    // C3 — this is the LATER of the legacy client's two save calls, so
    // freshTemplate's scalars are the complete post-save state. One version
    // row per logical builder Save. Best-effort — see snapshotVersion.
    if (freshTemplate) {
      await this.snapshotVersion(req, id, req.user.tenantId, freshTemplate.zones, this.versionMeta(freshTemplate), { liveBefore });
    }
    return mapTemplate(freshTemplate);
  }

  // ───────────────────────────────────────────────────────
  // DOCUMENT — the editor's whole Save in one request (2026-12-12)
  // Settings + layout under ONE new revision, in one transaction, guarded at
  // commit. A refused save (stale, invalid layout, foreign page, URL gate,
  // Fan Cam gate) writes nothing at all — the owner-reported half-saved
  // template (new name, old layout) cannot happen through this route. One
  // TEMPLATE_UPDATED audit row and one version row per save. "Overwrite"
  // (no expectedUpdatedAt) stays possible and stays atomic.
  // ───────────────────────────────────────────────────────

  @Put(':id/document')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN, AppRole.CONTRIBUTOR)
  async saveDocument(
    @Request() req: any,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(TemplateDocumentSchema)) body: TemplateDocumentInput,
  ) {
    // `keepVersionId` (2026-12-14) is about the history, not the design: it is
    // taken out here so it never reaches the settings write or the audit row.
    const { zones, expectedUpdatedAt, keepVersionId, ...settings } = body;
    const template = await this.loadTemplateForSave(req, id);
    this.assertNotStale(template, expectedUpdatedAt);
    await this.assertLayoutWritable(req, id, zones);

    // The design before this save: a save that puts back exactly the version
    // the live design was restored from writes no second copy of it.
    const liveBefore = await this.liveDesignBefore(template);
    const fresh = await this.commitDesign(req, template, expectedUpdatedAt, this.settingsData(template, settings), zones);
    await this.audit(req, 'TEMPLATE_UPDATED', id, {
      via: 'document',
      changedFields: Object.keys(settings),
      zoneCount: zones.length,
      ...(settings.status ? { status: settings.status } : {}),
    });
    if (fresh) {
      // "Save, then restore" names the version about to be restored, so this
      // save's version never pushes it out of the five kept (see writeVersionRow).
      await this.snapshotVersion(req, id, req.user.tenantId, fresh.zones, this.versionMeta(fresh), { keepVersionId, liveBefore });
    }
    return mapTemplate(fresh);
  }

  // ───────────────────────────────────────────────────────
  // C3 — VERSION HISTORY (Wave C — "Crush Canva" safety net, 2026-07-02)
  // ───────────────────────────────────────────────────────

  /**
   * Light list — id/createdAt/byUser only, NEVER the zones/meta JSON.
   * The History panel just needs enough to render "3 minutes ago —
   * Greg" per row; shipping the full snapshot payload for all 5 rows
   * on every panel open is unnecessary weight (a snapshot's zones JSON
   * can be sizeable — full parity with the actual template).
   */
  @Get(':id/versions')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN, AppRole.CONTRIBUTOR)
  async listVersions(@Request() req: any, @Param('id') id: string) {
    const tpl = await this.prisma.client.template.findFirst({
      where: { id, tenantId: req.user.tenantId },
      select: { id: true },
    });
    if (!tpl) throw new HttpException({ code: 'TEMPLATE_NOT_FOUND', message: 'Not found' }, HttpStatus.NOT_FOUND);
    const versions = await (this.prisma.client as any).templateVersion.findMany({
      where: { templateId: id, tenantId: req.user.tenantId },
      // The same order retention uses (writeVersionRow), ties broken by id.
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: VERSION_HISTORY_LIMIT,
      select: {
        id: true,
        createdAt: true,
        byUser: { select: { id: true, email: true } },
      },
    });
    return versions.map((v: any) => ({
      id: v.id,
      createdAt: v.createdAt,
      byUser: v.byUser ? { id: v.byUser.id, email: v.byUser.email } : null,
    }));
  }

  /**
   * 2026-12-19 (the sibling of the 2026-12-15 defect found in review) — the
   * template as `GET :id` answers it, plus whether it holds exactly what
   * restoring this version writes (`liveHoldsVersion`). Read-only.
   *
   * The builder calls it after a restore whose answer was lost, instead of
   * sending the restore again blind: a resend named the old revision and was
   * refused as stale when the first had landed, and the editor then said
   * somebody else had changed the template. With this answer it judges:
   * still at the revision it named → not landed; moved and holding the
   * version → landed (this read is the restore's answer); moved and holding
   * something else → changed elsewhere (apps/web/src/lib/guarded-write.ts).
   */
  @Get(':id/versions/:versionId/held')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN, AppRole.CONTRIBUTOR)
  async versionHeld(@Request() req: any, @Param('id') id: string, @Param('versionId') versionId: string) {
    const template: any = await this.prisma.client.template.findFirst({
      where: { id, tenantId: req.user.tenantId },
      include: {
        zones: { orderBy: { sortOrder: 'asc' } },
        scenes: { orderBy: { sortOrder: 'asc' } } as any,
      } as any,
    });
    if (!template) throw new HttpException({ code: 'TEMPLATE_NOT_FOUND', message: 'Not found' }, HttpStatus.NOT_FOUND);
    const version = await (this.prisma.client as any).templateVersion.findFirst({
      where: { id: versionId, templateId: id, tenantId: req.user.tenantId },
    });
    if (!version) throw new HttpException({ code: 'TEMPLATE_VERSION_NOT_FOUND', message: 'Version not found' }, HttpStatus.NOT_FOUND);
    const holdsVersion = liveHoldsVersion(version, {
      zones: Array.isArray(template.zones) ? template.zones : [],
      scenes: Array.isArray(template.scenes) ? template.scenes : [],
      meta: template,
    });
    return { ...mapTemplate(template), holdsVersion };
  }

  /**
   * Restore is NEVER destructive of the version history itself: it
   * snapshots the template's CURRENT state first (via the exact same
   * snapshotVersion helper every normal Save uses), THEN applies the
   * old version's zones/meta as an ordinary save (delete-all-and-
   * recreate zones + update scalars, same operation replaceZones/
   * update already perform). So "Restore" from 3 versions back always
   * leaves a trail back to what was on-screen the instant before you
   * restored — a bad restore is itself one more Restore away from
   * undone.
   *
   * M0-6 (2026-09-12) — that safety snapshot is now CONDITIONAL, and the
   * condition is the whole decision, so it is stated in full:
   *
   *   Restoring used to spend one of the five history slots every time.
   *   `snapshotVersion` keeps the 5 newest rows, so an unconditional
   *   pre-restore capture evicts the operator's oldest REAL save on every
   *   restore — and if the version they restored WAS the oldest, the act of
   *   restoring it deleted it from the list they were looking at. Five
   *   restores and the entire history is nothing but restore artefacts.
   *
   *   In the normal flow the capture is also a duplicate: `snapshotVersion`
   *   runs at the END of `replaceZones` against the POST-save row, so the
   *   newest version row already IS the current state. So: capture only when
   *   the live row has genuinely DRIFTED from the newest snapshot (a
   *   brand-apply writes `TemplateZone.defaultConfig` directly; `deleteScene`
   *   re-points `sceneId`; neither writes a version). A plain
   *   save-then-restore is now slot-neutral, the undo target still exists
   *   (it is that identical newest row), and nothing that the ring did not
   *   already contain is ever dropped.
   *
   *   It is explicit, not silent: the audit row carries
   *   `safetySnapshot: true|false` so the decision is visible after the fact.
   *
   * Tenant-scoped + role-guarded identically to the sibling save
   * endpoints; system templates can't have versions in practice (they
   * never go through update/replaceZones, which is the only writer),
   * but the ownership check still rejects on principle.
   */
  @Post(':id/versions/:versionId/restore')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN, AppRole.CONTRIBUTOR)
  async restoreVersion(
    @Request() req: any,
    @Param('id') id: string,
    @Param('versionId') versionId: string,
    // C2 sweep follow-up (2026-07-03, overnight adversarial review) — Restore
    // performs the SAME destructive delete-all-zones-and-recreate + metadata
    // overwrite as update()/replaceZones(), which already carry the guard;
    // this endpoint was left out of the original sweep. Body schema is
    // inline (not in @cms/api-types) since restore's only field is this one
    // optional guard — same BoundedText(64).nullish() shape as the sibling
    // schemas, so parseability/semantics are identical.
    @Body(new ZodValidationPipe(z.object({ expectedUpdatedAt: BoundedText(64).nullish() }).passthrough()))
    body: { expectedUpdatedAt?: string | null },
  ) {
    const template = await this.prisma.client.template.findFirst({
      where: { id, tenantId: req.user.tenantId },
      include: {
        zones: { orderBy: { sortOrder: 'asc' } },
        // M0-6 — the snapshot's per-zone sceneIds are resolved against the
        // template's scenes AS THEY ARE NOW, so a scene deleted since the
        // snapshot degrades to the default scene instead of failing the
        // whole restore on a foreign-key violation.
        scenes: { orderBy: { sortOrder: 'asc' } } as any,
      } as any,
    });
    if (!template) throw new HttpException({ code: 'TEMPLATE_NOT_FOUND', message: 'Not found' }, HttpStatus.NOT_FOUND);
    if (template.isSystem) {
      throw new HttpException({ code: 'TEMPLATE_SYSTEM_READ_ONLY', message: 'Cannot modify system templates. Duplicate it first.' }, HttpStatus.FORBIDDEN);
    }
    // INJ-003 — same live-bound Editor gate as update()/replaceZones().
    // Restore performs the identical delete-all-zones-and-recreate, so
    // leaving it open would make the gate on those two bypassable in a
    // single call ("restore the version I saved 30 seconds ago").
    await this.assertContributorMayEditLiveTemplate(req, id);
    // C2 — staleness guard, same position/semantics as update()/replaceZones():
    // after the tenant/ownership fetch, before any destructive write. No-op
    // (today's blind-restore behavior) when the client omits expectedUpdatedAt.
    this.assertNotStale(template, body?.expectedUpdatedAt);
    const version = await (this.prisma.client as any).templateVersion.findFirst({
      where: { id: versionId, templateId: id, tenantId: req.user.tenantId },
    });
    if (!version) throw new HttpException({ code: 'TEMPLATE_VERSION_NOT_FOUND', message: 'Version not found' }, HttpStatus.NOT_FOUND);

    // Snapshot the CURRENT (pre-restore) state before touching anything
    // — see doc comment above. Uses the row we already loaded, not a
    // fresh query.
    //
    // M0-6 — but only when it would actually record something new. The
    // newest version row is normally the current state verbatim
    // (snapshotVersion runs against the POST-save row at the end of
    // replaceZones), and writing a duplicate costs the operator one of
    // their five slots and evicts their oldest real save. See the doc
    // comment above for the full decision. (2026-12-14: the copy itself is
    // written inside the restore's transaction, below.)
    const currentMeta = this.versionMeta(template);
    const newestVersion = await (this.prisma.client as any).templateVersion.findFirst({
      where: { templateId: id, tenantId: req.user.tenantId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { zones: true, meta: true },
    });
    const safetySnapshotNeeded = !snapshotMatchesLiveState(
      newestVersion,
      template.zones as any,
      currentMeta as any,
    );
    const snapshotMeta = (version.meta || {}) as Record<string, any>;
    const snapshotZones = Array.isArray(version.zones) ? version.zones : [];
    const livePages = (((template as any).scenes ?? []) as Array<{ id: string; name: string; isDefault?: boolean }>);

    // 2026-12-12 (owner-reported bug) — pages, start page, order, memberships
    // and links come back TOGETHER (version-snapshot.ts `planVersionRestore`).
    // A version written before pages were recorded, whose widgets or links
    // need a page this template no longer has, is refused BEFORE anything is
    // written (no safety snapshot either), with the impact, so the builder can
    // offer a separate recovery copy instead of piling that page onto Home.
    const plan = planVersionRestore(snapshotZones as any, snapshotMeta, livePages);
    if (plan.kind === 'refuse') {
      throw new HttpException(
        {
          code: 'TEMPLATE_VERSION_PAGES_MISSING',
          message:
            `This version needs ${plan.impact.missingPages} page${plan.impact.missingPages === 1 ? '' : 's'} that ${plan.impact.missingPages === 1 ? 'was' : 'were'} deleted since, and it was saved before versions kept their pages. ` +
            `Restoring it here would put ${plan.impact.widgetsOnMissingPages} widget${plan.impact.widgetsOnMissingPages === 1 ? '' : 's'} on the wrong page and leave ${plan.impact.linksToMissingPages} button link${plan.impact.linksToMissingPages === 1 ? '' : 's'} going nowhere. ` +
            'Nothing was changed. Restore it as a separate copy instead.',
          impact: plan.impact,
        },
        HttpStatus.CONFLICT,
      );
    }

    // Validate the snapshot's zone bounds exactly like a normal save —
    // a version written before a future bounds-tightening change
    // shouldn't be able to restore an invalid layout silently.
    for (const zone of snapshotZones) {
      validateZoneBounds(zone);
    }
    // INJ-003 — and the same URL gate, for the same reason: a snapshot
    // written BEFORE this guard existed can still be carrying a hostile
    // scheme. Restoring it must not be the way that value gets back onto a
    // screen. (Snapshot rows carry defaultConfig as a JSON string; the
    // guard handles both shapes.)
    assertZoneUrlsSafe(snapshotZones);
    await assertFanCamTextSchoolSafe(
      this.prisma.client,
      req.user.tenantId,
      snapshotZones as Array<{ defaultConfig?: unknown }>,
    );

    // M0-6 — the read-back is the LAST operation, and it has to be indexed
    // as such. This was `const [, , restored] = …`, i.e. position 2, which
    // is the re-read ONLY when the snapshot has zero zones; with N zones
    // position 2 is the first recreated TemplateZone. So every real restore
    // returned a ZONE row dressed up as the template: `mapTemplate` passes
    // it through untouched (no `.zones` key to map), the builder re-inits
    // from it with `zones: []` and `templateId` set to a zone's id, and the
    // operator is looking at a blank canvas bound to a nonexistent template.
    // Owner-reported bug (2026-12-13) — the restored size brought its old
    // orientation with it only in restore-copy; in place, a 1920×1080 version
    // restored over a 1080×1920 row stayed PORTRAIT. The orientation follows
    // the size the row ENDS UP with, by the rule every other writer uses
    // (height > width is PORTRAIT, so a square is LANDSCAPE). A version with
    // no numeric size leaves size and orientation as they are. Deliberately
    // not recorded in versionMeta: snapshotMatchesLiveState compares meta, and
    // a new key would make every existing newest version look drifted.
    const restoredWidth = typeof snapshotMeta.screenWidth === 'number' ? snapshotMeta.screenWidth : undefined;
    const restoredHeight = typeof snapshotMeta.screenHeight === 'number' ? snapshotMeta.screenHeight : undefined;
    const restoredOrientation =
      restoredWidth !== undefined || restoredHeight !== undefined
        ? ((restoredHeight ?? template.screenHeight) > (restoredWidth ?? template.screenWidth) ? 'PORTRAIT' : 'LANDSCAPE')
        : undefined;

    // 2026-12-14 (owner-reported defect) — ONE interactive transaction for the
    // revision write, the safety copy of the current design and the restore
    // itself. The safety copy used to be its own transaction written before
    // the restore: a restore that then failed still left that copy in the
    // history, and could have pushed the oldest version out for nothing. Now
    // the copy and the restore land together or not at all (a copy that
    // cannot be written refuses the restore: the design it would overwrite
    // is not replaced without a way back). Each step is a function of the
    // transaction client and runs in order.
    type Step = (db: any) => Promise<any>;
    const revisionStep: Step = (db) =>
      // 2026-12-12 — first write of the transaction, filtered on the revision
      // this request read when the caller sent a guard (see the SAVE section:
      // a restore racing a save on the same baseline now loses with a 409
      // instead of interleaving), and it advances the revision explicitly.
      db.template.update({
        where: this.revisionWhere(req, template, body?.expectedUpdatedAt),
        data: {
          updatedAt: this.nextRevision(template.updatedAt),
          ...(typeof snapshotMeta.name === 'string' && { name: snapshotMeta.name }),
          ...(snapshotMeta.description !== undefined && { description: snapshotMeta.description }),
          ...(restoredWidth !== undefined && { screenWidth: restoredWidth }),
          ...(restoredHeight !== undefined && { screenHeight: restoredHeight }),
          ...(restoredOrientation !== undefined && { orientation: restoredOrientation }),
          ...(snapshotMeta.bgColor !== undefined && { bgColor: snapshotMeta.bgColor }),
          ...(snapshotMeta.bgGradient !== undefined && { bgGradient: snapshotMeta.bgGradient }),
          ...(snapshotMeta.bgImage !== undefined && { bgImage: snapshotMeta.bgImage }),
          ...(typeof snapshotMeta.isTouchEnabled === 'boolean' && { isTouchEnabled: snapshotMeta.isTouchEnabled }),
          ...(typeof snapshotMeta.idleResetMs === 'number' && { idleResetMs: snapshotMeta.idleResetMs }),
        } as any,
      });
    const restoreSteps: Step[] = [
      (db) => db.templateZone.deleteMany({ where: { templateId: id } }),
      // The pages, in an order that never trips the (templateId, name) unique
      // index: pages the version does not have go first; kept pages take a
      // temporary name, then their own; deleted pages are made again last.
      ...(plan.removePageIds.length > 0
        ? [(db: any) => db.templateScene.deleteMany({ where: { templateId: id, id: { in: plan.removePageIds } } })]
        : []),
      ...plan.keepPages.map((pg): Step => (db) =>
        db.templateScene.updateMany({ where: { id: pg.id, templateId: id }, data: { name: `__restoring__ ${pg.id}` } }),
      ),
      ...plan.keepPages.map((pg): Step => (db) =>
        db.templateScene.updateMany({
          where: { id: pg.id, templateId: id },
          data: { name: pg.name, sortOrder: pg.sortOrder, isDefault: pg.isDefault },
        }),
      ),
      ...plan.createPages.map((pg): Step => (db) =>
        db.templateScene.create({
          data: { id: pg.id, templateId: id, name: pg.name, sortOrder: pg.sortOrder, isDefault: pg.isDefault },
        }),
      ),
      // M0-6 — one shared materialiser (version-snapshot.ts). Each zone goes
      // on its own page (the restored id) and every link points at the
      // restored pages; `defaultConfig` stays the JSON string the snapshot
      // stores unless a link in it had to be re-pointed.
      ...plan.zones.map((zone, i: number): Step => (db) =>
        db.templateZone.create({
          data: {
            templateId: id,
            ...zone,
            locked: (snapshotZones[i] as any)?.locked === true,
          } as any,
        }),
      ),
      (db) => db.template.findUnique({
        where: { id, tenantId: req.user.tenantId },
        include: {
          zones: { orderBy: { sortOrder: 'asc' } },
          scenes: { orderBy: { sortOrder: 'asc' } } as any,
        } as any,
      }),
    ];
    let restored: any;
    let safetySnapshot = false;
    try {
      restored = await (this.prisma.client as any).$transaction(
        async (tx: any) => {
          await revisionStep(tx);
          if (safetySnapshotNeeded) {
            // Before any page or zone changes (it reads the pages as they are),
            // and sparing the version being restored: restoring the oldest of
            // five never deletes it from the list the operator is looking at.
            // The live design is also `liveBefore`: equal to the version it was
            // restored from, that version is already its way back.
            safetySnapshot = (await this.writeVersionRow(tx, req, id, req.user.tenantId, template.zones, currentMeta, versionId, { zones: template.zones as any, meta: currentMeta })).written;
          }
          let last: any;
          for (const step of restoreSteps) last = await step(tx);
          return last;
        },
        { timeout: 30_000, maxWait: 10_000 },
      );
    } catch (e: any) {
      await this.rethrowLostRevision(e, req, id);
    }

    await this.audit(req, 'TEMPLATE_UPDATED', id, {
      via: 'version-restore',
      restoredVersionId: versionId,
      // M0-6 — whether this restore spent a history slot on a pre-restore
      // safety capture. `false` means the newest existing version already
      // held the exact state we were about to overwrite.
      safetySnapshot,
      pagesRestored: plan.pagesRestored,
      pagesRecreated: plan.createPages.length,
      pagesRemoved: plan.removePageIds.length,
    });

    return mapTemplate(restored);
  }

  /**
   * 2026-12-12 (owner-reported bug) — restore a version as a NEW template,
   * leaving the original exactly as it is. The builder offers it when a plain
   * restore is refused (`TEMPLATE_VERSION_PAGES_MISSING`: a version saved
   * before versions kept their pages, whose widgets or links need a page that
   * was deleted since).
   *
   * The copy's pages: the version's own when it recorded them; otherwise the
   * template's current pages plus one "Recovered page N" for each page id the
   * version names that no longer exists, so each widget stays on its own page
   * and every link opens the page it opened before. Planned and written like
   * a duplicate (template-copy.ts): one nested create, all of it or none.
   */
  @Post(':id/versions/:versionId/restore-copy')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN, AppRole.CONTRIBUTOR)
  async restoreVersionAsCopy(
    @Request() req: any,
    @Param('id') id: string,
    @Param('versionId') versionId: string,
    // 2026-12-19 (the sibling of the 2026-12-15 defect found in review) — one
    // copy per user action, as "Duplicate" (copy-idempotency.ts). Without a
    // key a lost answer plus a resend made two copies. Optional: a client
    // that sends none gets a new copy every time, exactly as before.
    @Body(new ZodValidationPipe(z.object({ idempotencyKey: z.unknown().optional() }).passthrough()))
    body: { idempotencyKey?: unknown } = {},
  ) {
    const template: any = await this.prisma.client.template.findFirst({
      where: { id, tenantId: req.user.tenantId },
      include: { scenes: { orderBy: { sortOrder: 'asc' } } } as any,
    });
    if (!template) throw new HttpException({ code: 'TEMPLATE_NOT_FOUND', message: 'Not found' }, HttpStatus.NOT_FOUND);
    if (template.isSystem) {
      throw new HttpException({ code: 'TEMPLATE_SYSTEM_READ_ONLY', message: 'Cannot modify system templates. Duplicate it first.' }, HttpStatus.FORBIDDEN);
    }
    const version = await (this.prisma.client as any).templateVersion.findFirst({
      where: { id: versionId, templateId: id, tenantId: req.user.tenantId },
    });
    if (!version) throw new HttpException({ code: 'TEMPLATE_VERSION_NOT_FOUND', message: 'Version not found' }, HttpStatus.NOT_FOUND);
    // A resend of the same action finds the copy already made and returns it.
    const copyId = idempotentTemplateId({
      tenantId: req.user.tenantId,
      userId: req.user.id,
      operation: `restore-copy:${id}:${versionId}`,
      key: body?.idempotencyKey,
    });
    if (copyId) {
      const already = await this.findIdempotentCopy(req, copyId, true);
      if (already) return mapTemplate(already);
    }
    const meta = (version.meta || {}) as Record<string, any>;
    const zones: any[] = Array.isArray(version.zones) ? version.zones : [];
    // The same gates as a restore: bounds, URL schemes, school-safe text.
    for (const zone of zones) validateZoneBounds(zone);
    assertZoneUrlsSafe(zones);
    await assertFanCamTextSchoolSafe(this.prisma.client, req.user.tenantId, zones as Array<{ defaultConfig?: unknown }>);

    let pages = readSnapshotPages(meta);
    let recoveredPages = 0;
    if (pages === null) {
      const live = (template.scenes ?? []) as Array<{ id: string; name: string; sortOrder: number; isDefault: boolean }>;
      pages = live.map((p) => ({ id: p.id, name: p.name, sortOrder: p.sortOrder, isDefault: p.isDefault }));
      const known = new Set(pages.map((p) => p.id));
      const names = new Set(pages.map((p) => p.name));
      let order = pages.reduce((n, p) => Math.max(n, p.sortOrder), -1);
      const missing: string[] = [];
      const want = (pid: unknown) => {
        if (typeof pid === 'string' && pid && pid !== '__previous__' && !known.has(pid) && !missing.includes(pid)) missing.push(pid);
      };
      for (const z of zones) {
        want(z?.sceneId);
        const tap = z?.touchAction;
        if (tap && typeof tap === 'object' && tap.type === 'goto-scene' && typeof tap.target === 'string') want(tap.target.trim());
        let cfg: unknown = z?.defaultConfig;
        if (typeof cfg === 'string') { try { cfg = JSON.parse(cfg); } catch { cfg = null; } }
        for (const t of sceneLinkTargetsInConfig(cfg)) want(t);
      }
      let n = 0;
      for (const pid of missing) {
        let name = '';
        do { n += 1; name = `Recovered page ${n}`; } while (names.has(name));
        names.add(name);
        pages.push({ id: pid, name, sortOrder: ++order, isDefault: false });
        recoveredPages += 1;
      }
    }
    const source: SourceZone[] = zones.map((z: any, i: number) => ({
      name: z.name,
      widgetType: z.widgetType,
      x: z.x, y: z.y, width: z.width, height: z.height,
      zIndex: z.zIndex ?? 0,
      sortOrder: z.sortOrder ?? i,
      defaultConfig: serializeSnapshotConfig(z.defaultConfig),
      sceneId: typeof z.sceneId === 'string' && z.sceneId ? z.sceneId : null,
      touchAction: z.touchAction ?? null,
      locked: z.locked === true,
    }));
    const plan = planTemplateCopy({ scenes: pages, zones: source }, undefined, copyId);
    const screenWidth = typeof meta.screenWidth === 'number' ? meta.screenWidth : template.screenWidth;
    const screenHeight = typeof meta.screenHeight === 'number' ? meta.screenHeight : template.screenHeight;
    const baseName = typeof meta.name === 'string' && meta.name.trim() ? meta.name.trim() : template.name;
    let created: any;
    try {
      created = await this.writeTemplateCopy(req, plan, {
        name: `${baseName} (recovered)`.slice(0, 200),
        description: meta.description !== undefined ? meta.description : template.description,
        category: template.category,
        orientation: screenHeight > screenWidth ? 'PORTRAIT' : 'LANDSCAPE',
        screenWidth,
        screenHeight,
        bgColor: meta.bgColor !== undefined ? meta.bgColor : template.bgColor,
        bgImage: meta.bgImage !== undefined ? meta.bgImage : template.bgImage,
        bgGradient: meta.bgGradient !== undefined ? meta.bgGradient : template.bgGradient,
        brandKit: template.brandKit ?? undefined,
        isTouchEnabled: typeof meta.isTouchEnabled === 'boolean' ? meta.isTouchEnabled : template.isTouchEnabled === true,
        ...(typeof meta.idleResetMs === 'number' ? { idleResetMs: meta.idleResetMs } : typeof template.idleResetMs === 'number' ? { idleResetMs: template.idleResetMs } : {}),
        createdById: req.user.id,
      });
    } catch (err) {
      // The same key at the same moment: the other request's copy is the answer.
      const winner = copyId && isUniqueViolation(err) ? await this.findIdempotentCopy(req, copyId, true) : null;
      if (!winner) throw err;
      return mapTemplate(winner);
    }
    await this.audit(req, 'TEMPLATE_CREATED', created.id, {
      name: created.name,
      via: 'version-restore-copy',
      sourceId: id,
      restoredVersionId: versionId,
      pagesCopied: plan.counts.pages,
      recoveredPages,
      zonesCopied: plan.counts.zones,
      pageLinksRemapped: plan.counts.pageLinksRemapped,
      pageLinksCleared: plan.counts.pageLinksCleared,
    });
    return mapTemplate(created);
  }

  // ───────────────────────────────────────────────────────
  // DELETE — remove a custom template
  // ───────────────────────────────────────────────────────

  @Delete(':id')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async remove(@Request() req: any, @Param('id') id: string, @Query('force') force?: string) {
    const template = await this.prisma.client.template.findFirst({
      where: { id, tenantId: req.user.tenantId },
    });
    if (!template) throw new HttpException({ code: 'TEMPLATE_NOT_FOUND', message: 'Not found' }, HttpStatus.NOT_FOUND);
    if (template.isSystem) {
      throw new HttpException({ code: 'TEMPLATE_SYSTEM_DELETE_FORBIDDEN', message: 'Cannot delete system templates' }, HttpStatus.FORBIDDEN);
    }

    // P0-2 (launch-sprint Day 1, 2026-07-01): Playlist.templateId is
    // optional with onDelete: SetNull — so deleting an in-use template
    // silently stripped the LAYOUT off every playlist referencing it, with
    // zero audit trail of which boards broke. World-class = honest block
    // with the exact playlists to fix, not a silent visual downgrade on
    // live screens.
    const inUse = await this.prisma.client.playlist.findMany({
      where: { templateId: id, tenantId: req.user.tenantId },
      select: { id: true, name: true },
      take: 6,
    });
    if (inUse.length > 0) {
      // 2026-07-24 — `?force=true` is the operator EXPLICITLY choosing to
      // delete anyway after being told which playlists use it (the web
      // client shows a "Delete anyway" confirm carrying the playlist names).
      // That's informed, not the silent strip P0-2 guarded against — so
      // unlink the template from those playlists (they fall back to their
      // next layout) + audit, then delete. Without force we still block.
      if (force !== 'true') {
        const total = await this.prisma.client.playlist.count({
          where: { templateId: id, tenantId: req.user.tenantId },
        });
        // Playlist names can be junk (a pasted description with newlines from an
        // AI-describe flow) — collapse whitespace + truncate so the operator
        // message stays clean instead of dumping a multi-line blob.
        const cleanName = (n: string | null | undefined) => {
          const s = (n || '').replace(/\s+/g, ' ').trim();
          return `“${s.length > 36 ? s.slice(0, 36) + '…' : s || 'Untitled'}”`;
        };
        const names = inUse.map((p) => cleanName(p.name)).join(', ');
        // Templates Gallery v1 (2026-08-31): the block also carries the
        // REACH so the impact dialog can say "2 playlists · 3 screens ·
        // 1 location" instead of naming playlists alone.
        const allRefs = await this.prisma.client.playlist.findMany({
          where: { templateId: id, tenantId: req.user.tenantId },
          select: { id: true },
        });
        const { byPlaylist } = await this.playlistReach(allRefs.map((p) => p.id));
        const screens = new Set<string>();
        const locations = new Set<string>();
        for (const reach of byPlaylist.values()) {
          for (const s of reach.screens) screens.add(s);
          for (const t of reach.tenants) locations.add(t);
        }
        throw new HttpException(
          {
            code: 'TEMPLATE_IN_USE',
            message:
              `This layout is assigned to ${total} playlist${total === 1 ? '' : 's'} ` +
              `(${names}${total > inUse.length ? ', …' : ''}). ` +
              `Deleting removes it from ${total === 1 ? 'that playlist' : 'them'} — ` +
              `${total === 1 ? 'it falls' : 'they fall'} back to the next layout.`,
            playlists: inUse,
            total,
            usage: {
              playlists: inUse,
              screensReached: screens.size,
              locations: locations.size,
            },
          },
          HttpStatus.CONFLICT,
        );
      }
      // An informed "delete anyway" is fine for signage. It is NEVER fine for the
      // alert pipeline: a layout an emergency playlist renders through must not be
      // unlinked from it (2026-09-28 — the gallery now offers Delete anyway on the
      // warning, so this closes the one way that button could reach a lockdown
      // screen). Same shared check that guards asset and playlist deletion, and it
      // fails CLOSED: a check that cannot run refuses.
      const refs = await this.prisma.client.playlist.findMany({
        where: { templateId: id, tenantId: req.user.tenantId },
        select: { id: true },
      });
      const emergencyUse = await playlistEmergencyUse(
        this.prisma.client as unknown as EmergencyUseDb,
        refs.map((p) => p.id),
      );
      if (emergencyUse) {
        throw new HttpException(
          {
            code: 'TEMPLATE_EMERGENCY_IN_USE',
            message:
              'This layout is used by an emergency playlist, so it can’t be deleted. ' +
              'Take it off that playlist first — emergency content is never changed from here.',
          },
          HttpStatus.CONFLICT,
        );
      }
      const unlinked = await this.prisma.client.playlist.updateMany({
        where: { templateId: id, tenantId: req.user.tenantId },
        data: { templateId: null },
      });
      await this.audit(req, 'TEMPLATE_FORCE_UNLINKED', id, {
        name: template.name,
        playlistsUnlinked: unlinked.count,
      });
    }

    // Cascade deletes zones automatically via Prisma relation
    await this.prisma.client.template.delete({ where: { id, tenantId: req.user.tenantId } });
    await this.audit(req, 'TEMPLATE_DELETED', id, {
      // Capture the name from the pre-delete lookup so the audit row is
      // meaningful after the row is gone ("Operator X deleted 'Lobby
      // Welcome'"). The id alone is useless post-delete.
      name: template.name,
      category: template.category,
    });
    return { deleted: true };
  }

  // ───────────────────────────────────────────────────────────────────────
  // AI DESIGNER BACKGROUND JOBS (2026-09-23, Codex finding 5 + the async gap)
  //
  // generate-designer/candidates is ONE synchronous request that already runs 1–2 min and grows
  // to 3–4 min with render → review → revise. iOS Safari drops a backgrounded fetch, a deploy kills
  // it, and there was no progress, no cancel, no resume. These four endpoints make a generation a
  // row (ai_designer_jobs): created here, run by DesignerJobsWorker on any replica with the SAME
  // AiService call and options the sync endpoint uses, polled by the page, and replayed
  // server-side for Regenerate. The sync endpoint above is unchanged (API compatibility). Same
  // roles as the sync endpoint on all four; every read and write is scoped to the session tenant
  // (another tenant's job id is a plain 404).
  // ───────────────────────────────────────────────────────────────────────

  private designerJobsOrThrow(): DesignerJobsService {
    if (!this.designerJobs) {
      throw new ServiceUnavailableException({
        code: 'AI_DESIGN_JOBS_UNAVAILABLE',
        message: 'Background board generation is not available on this server.',
      });
    }
    return this.designerJobs;
  }

  private assertDesignerEnabled(): void {
    // W0-02 kill switch — refuse BEFORE a job is queued (the service would refuse it at run time
    // anyway, but a queued job the switch can only fail is a worse answer than an immediate 503).
    if (designerKillSwitchOn()) {
      throw new ServiceUnavailableException({
        code: 'AI_DESIGNER_DISABLED',
        message: 'The AI Designer is temporarily disabled by the administrator.',
      });
    }
  }

  private designerJobNotFound(): NotFoundException {
    return new NotFoundException({ code: 'AI_DESIGN_JOB_NOT_FOUND', message: 'That board generation was not found.' });
  }

  /** Queue a generation. 202 { jobId, status }. Same body as generate-designer/candidates. */
  @Post('generate-designer/jobs')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async startDesignerJob(
    @Request() req: any,
    @Body(new ZodValidationPipe(DesignerJobStartSchema)) body: DesignerJobStartInput,
  ): Promise<DesignerJobStarted> {
    this.assertDesignerEnabled();
    const jobs = this.designerJobsOrThrow();
    const { idempotencyKey, ...generate } = body;
    // The palette resolves HERE, exactly as the sync endpoint resolves it ('brand' → the tenant's
    // saved colors), and the resolved list is what the job stores and replays.
    const request = buildDesignerJobRequest(generate, await this.resolveDesignerPalette(req.user.tenantId, generate.palette));
    const { job } = await jobs.create({
      tenantId: req.user.tenantId,
      userId: req.user.id ?? null,
      request,
      idempotencyKey: idempotencyKey ?? null,
    });
    return { jobId: job.id, status: job.status };
  }

  /** One of this tenant's jobs: { id, status, progress, result?, error?, createdAt, finishedAt }. */
  @Get('generate-designer/jobs/:id')
  // Polled every 2 s while visible: the browser may keep it, but must revalidate (ETag → 304).
  @Header('Cache-Control', 'private, no-cache')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async getDesignerJob(@Request() req: any, @Param('id') id: string): Promise<DesignerJobView> {
    const job = await this.designerJobsOrThrow().get(req.user.tenantId, id);
    if (!job) throw this.designerJobNotFound();
    return job;
  }

  /** Cancel a queued/running job; a finished one is returned unchanged. */
  @Post('generate-designer/jobs/:id/cancel')
  @HttpCode(HttpStatus.OK)
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async cancelDesignerJob(@Request() req: any, @Param('id') id: string): Promise<DesignerJobView> {
    const job = await this.designerJobsOrThrow().cancel(req.user.tenantId, id);
    if (!job) throw this.designerJobNotFound();
    return job;
  }

  /**
   * The server-side Regenerate: a NEW job from the stored request of one of this tenant's jobs.
   * The stored request is re-validated through DesignerGenerateSchema first — a request this build
   * no longer accepts is refused (422) before anything is queued or spent.
   */
  @Post('generate-designer/jobs/:id/again')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async againDesignerJob(
    @Request() req: any,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(DesignerJobAgainSchema)) body: DesignerJobAgainInput,
  ): Promise<DesignerJobStarted> {
    this.assertDesignerEnabled();
    const jobs = this.designerJobsOrThrow();
    const stored = await jobs.requestFor(req.user.tenantId, id);
    if (stored == null) throw this.designerJobNotFound();
    const replay = replayableRequest(stored);
    const parsed = replay.ok ? DesignerGenerateSchema.safeParse(replay.body) : null;
    if (!replay.ok || !parsed || !parsed.success) {
      throw new UnprocessableEntityException({
        code: 'AI_DESIGN_JOB_REQUEST_INVALID',
        message: 'That generation can no longer be repeated. Start a new one.',
      });
    }
    const request = buildDesignerJobRequest(
      parsed.data,
      await this.resolveDesignerPalette(req.user.tenantId, parsed.data.palette),
    );
    const { job } = await jobs.create({
      tenantId: req.user.tenantId,
      userId: req.user.id ?? null,
      request,
      idempotencyKey: body?.idempotencyKey ?? null,
    });
    return { jobId: job.id, status: job.status };
  }

  /**
   * AI board HISTORY (2026-09-23): this tenant's finished generations, newest first — every batch,
   * kept or not, so a board the operator passed over is one tap away instead of thrown away with
   * the tokens that paid for it. No HTML: reopen one with GET …/jobs/:id, regenerate it with
   * POST …/jobs/:id/again. `?limit=` 1–50 (default 20; out of range is clamped), `?before=` the
   * previous page's `nextBefore` (an ISO timestamp — anything else is a 400). Failed and cancelled
   * jobs are not history. Same roles as the other jobs endpoints; scoped to the session tenant.
   */
  @Get('generate-designer/jobs')
  // Revalidated, never served stale: a batch that just finished must show up.
  @Header('Cache-Control', 'private, no-cache')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async listDesignerJobs(
    @Request() req: any,
    @Query(new ZodValidationPipe(DesignerJobHistoryQuerySchema)) query: DesignerJobHistoryQuery,
  ): Promise<DesignerHistoryPage> {
    return this.designerJobsOrThrow().history(req.user.tenantId, {
      limit: query?.limit,
      before: query?.before ? new Date(query.before) : null,
    });
  }
}

// ───────────────────────────────────────────────────────
// Helpers
// ───────────────────────────────────────────────────────

const mapTemplateLogger = new Logger('mapTemplate');

// 2026-05-26 — exported so sports.service.ts can resolve + bundle
// templates inside the public /sports/board/:id payload. Public
// surfaces (board/ribbon/scorebug) need the template structure to
// render but can't hit the auth-gated /templates/:id; bundling is
// the fix. Tenant scope still enforced at the call site.
export function mapTemplate(template: any) {
  if (!template) return template;
  if (template.zones) {
    template.zones = template.zones.map((z: any) => ({
      ...z,
      // One malformed defaultConfig row used to 500 GET /templates for
      // the entire tenant. Swallow the parse error, log it with the
      // zone id, and fall through with an empty config so the rest of
      // the template still renders.
      defaultConfig: (() => {
        if (!z.defaultConfig) return null;
        try {
          return JSON.parse(z.defaultConfig);
        } catch (e) {
          mapTemplateLogger.warn(
            `malformed defaultConfig on zone ${z.id}: ${(e as Error).message}`,
          );
          return {};
        }
      })(),
    }));
  }
  return template;
}

/**
 * IMAGERY wave (2026-06-28) — TRUE only for an external https URL on the trusted
 * Pexels image CDN host. This is the SSRF allowlist gate for re-hosting: we only
 * ever fetch + mirror a stock URL we ourselves resolved from Pexels. An already-
 * rehosted Supabase URL, an AI-generated asset, a data URL, or any other host is
 * left untouched (returns false → keep the URL as-is). Exact host match (no
 * suffix trickery like `images.pexels.com.evil.com`).
 */
export function isRehostableStockUrl(url: string): boolean {
  if (typeof url !== 'string') return false;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:') return false;
  return u.hostname.toLowerCase() === PEXELS_IMAGE_HOST;
}

/** The 409 every save answers when the template moved since the caller's baseline. */
function staleTemplateException(serverUpdatedAt: Date): HttpException {
  return new HttpException(
    {
      message: 'This template was changed since you opened it.',
      code: 'TEMPLATE_STALE',
      serverUpdatedAt: serverUpdatedAt.toISOString(),
    },
    HttpStatus.CONFLICT,
  );
}

function validateZoneBounds(zone: { x: number; y: number; width: number; height: number }) {
  if (zone.x < 0 || zone.y < 0 || zone.width <= 0 || zone.height <= 0) {
    throw new HttpException({ code: 'TEMPLATE_ZONE_DIMENSIONS_INVALID', message: `Zone dimensions must be positive. Got x=${zone.x} y=${zone.y} w=${zone.width} h=${zone.height}` }, HttpStatus.BAD_REQUEST);
  }
  if (zone.x + zone.width > 100.01 || zone.y + zone.height > 100.01) {
    throw new HttpException({ code: 'TEMPLATE_ZONE_OVERFLOWS_CANVAS', message: `Zone overflows the canvas (100×100). x+w=${zone.x + zone.width}, y+h=${zone.y + zone.height}` }, HttpStatus.BAD_REQUEST);
  }
}

/**
 * Widget type catalog — used by the frontend template builder to render
 * the palette of available widgets with friendly names, icons, and
 * descriptions that make sense to teachers.
 */
const WIDGET_TYPE_CATALOG = [
  {
    type: 'VIDEO',
    label: 'Video Player',
    icon: 'play-circle',
    description: 'Play a video file or stream',
    category: 'media',
  },
  {
    type: 'IMAGE',
    label: 'Single Image',
    icon: 'image',
    description: 'Display a photo or graphic',
    category: 'media',
  },
  {
    type: 'IMAGE_CAROUSEL',
    label: 'Photo Slideshow',
    icon: 'images',
    description: 'Rotate through multiple photos automatically',
    category: 'media',
  },
  {
    type: 'PLAYLIST',
    label: 'Content Playlist',
    icon: 'list-video',
    description: 'Play a sequence of mixed content from a playlist',
    category: 'media',
  },
  {
    type: 'WEBPAGE',
    label: 'Website / Web App',
    icon: 'globe',
    description: 'Embed any website, Google Slide, or web tool',
    category: 'web',
  },
  {
    type: 'TEXT',
    label: 'Text Block',
    icon: 'type',
    description: 'Simple text with custom font, size, and color',
    category: 'web',
  },
  {
    type: 'RICH_TEXT',
    label: 'Rich Text',
    icon: 'file-text',
    description: 'Formatted text with headings, bold, lists, and links',
    category: 'web',
  },
  {
    type: 'RSS_FEED',
    label: 'News Feed',
    icon: 'rss',
    description: 'Show headlines from any RSS news source',
    category: 'web',
  },
  {
    type: 'SOCIAL_FEED',
    label: 'Social Media',
    icon: 'share-2',
    description: 'Display posts from a social media account',
    category: 'web',
  },
  {
    type: 'ANNOUNCEMENT',
    label: 'Announcement',
    icon: 'megaphone',
    description: 'Highlight an important message with eye-catching styling',
    category: 'education',
  },
  {
    type: 'BELL_SCHEDULE',
    label: 'Bell Schedule',
    icon: 'bell',
    description: 'Show class periods with the current one highlighted',
    category: 'education',
  },
  {
    type: 'LUNCH_MENU',
    label: 'Lunch Menu',
    icon: 'utensils',
    description: "Display today's cafeteria menu",
    category: 'education',
  },
  {
    type: 'CALENDAR',
    label: 'School Calendar',
    icon: 'calendar',
    description: 'Show upcoming events from a calendar feed',
    category: 'education',
  },
  {
    type: 'COUNTDOWN',
    label: 'Countdown Timer',
    icon: 'timer',
    description: 'Count down to a special event (prom, graduation, break)',
    category: 'education',
  },
  {
    type: 'STAFF_SPOTLIGHT',
    label: 'Staff Spotlight',
    icon: 'user-check',
    description: 'Feature a teacher or staff member with photo and quote',
    category: 'education',
  },
  {
    type: 'CLOCK',
    label: 'Clock',
    icon: 'clock',
    description: 'Current time display',
    category: 'utility',
  },
  {
    type: 'WEATHER',
    label: 'Weather',
    icon: 'cloud-sun',
    description: 'Local weather conditions and forecast',
    category: 'utility',
  },
  {
    type: 'LOGO',
    label: 'School Logo',
    icon: 'shield',
    description: 'Display your school or district logo',
    category: 'utility',
  },
  {
    type: 'TICKER',
    label: 'Scrolling Ticker',
    icon: 'arrow-right',
    description: 'Scrolling text banner for quick updates',
    category: 'utility',
  },
  {
    type: 'EMPTY',
    label: 'Empty Placeholder',
    icon: 'square',
    description: 'Reserve a zone to fill in later',
    category: 'utility',
  },
];
