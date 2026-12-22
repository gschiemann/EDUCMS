/**
 * SEC-009 — TWO-TENANT × EVERY-ROLE ISOLATION MATRIX (2026-09-04).
 *
 * The independent security audit's finding was an ASSURANCE gap, not a proven
 * exploit: the static tenant-isolation ratchet proved no NEW unscoped query,
 * and several sampled call sites did check ownership — but nothing anywhere
 * asserted, end to end, that tenant A's actor cannot reach tenant B's object.
 * "The pre-check looked right when I read it" is not a control.
 *
 * This is that assertion, table-driven, and the table is enforced: the last
 * test in this file AST-scans every controller in the API for tenant-owned
 * model access and FAILS if one is neither covered below nor listed in
 * DOCUMENTED_GAPS with a reason. Adding a CRUD controller without a row here
 * turns this suite red.
 *
 * HOW IT PROVES SOMETHING (see ./two-tenant-prisma.ts). The Prisma double
 * really evaluates the `where` clause against a two-tenant dataset, so a
 * handler that queries `{ where: { id } }` genuinely receives tenant B's row —
 * the assertion is about the QUERY, not about a fixture that was rigged to
 * return null. Every row handed back or mutated is recorded with its tenant,
 * and each case asserts ZERO rows belonging to the foreign tenant were touched.
 *
 * WHAT EACH CASE DOES. Actor = a user of tenant A holding role R. Target = the
 * id of a tenant-B object of the matching type. The handler must refuse (throw)
 * or come back empty, and must not have read or written any tenant-B row on the
 * way. Roles are exercised as identities: RbacGuard is what enforces "may this
 * role call this route at all", and it has its own suite (auth/rbac.guard.spec)
 * — what is unproven without this file is whether the TENANT boundary holds
 * once a role is past the guard. Each case additionally asserts the route's
 * @RequireRoles metadata excludes RESTRICTED_VIEWER for write/delete routes.
 */

import 'reflect-metadata';

// `BrandingController` reaches `isomorphic-dompurify`, which pulls an ESM-only
// transitive dep jest's CJS transform cannot parse. Same jsdom-free stub the
// branding suites already use (branding-adopt-selection.spec.ts). It touches
// SVG sanitisation only — nothing on any tenant-decision path in this file.
jest.mock('isomorphic-dompurify', () => ({
  __esModule: true,
  default: { sanitize: (raw: string) => String(raw) },
}));

import * as fs from 'fs';
import * as path from 'path';
import { AppRole } from '@cms/database';
import { ROLES_KEY } from '../auth/roles.decorator';
import { makeTwoTenantPrisma, type Dataset } from './two-tenant-prisma';
import { ImportJobsController } from '../imports/import-jobs.controller';

import { AssetsController } from '../assets/assets.controller';
import { mintUploadRenewTicket } from '../assets/upload-renew-ticket';
import { VideoTranscodeService } from '../storage/video-transcode/video-transcode.service';
import { TemplatesController } from '../templates/templates.controller';
import { DesignerJobsService } from '../templates/designer-jobs/designer-jobs.service';
import { PlaylistsController } from '../playlists/playlists.controller';
import { SchedulesController } from '../schedules/schedules.controller';
import { ScreenGroupsController } from '../screen-groups/screen-groups.controller';
import { ScheduledRebootController } from '../scheduled-reboot/scheduled-reboot.controller';
import { FloorPlansController } from '../floor-plans/floor-plans.controller';
import { SubmissionsController } from '../submissions/submissions.controller';
import { AuditController } from '../audit/audit.controller';
import { FleetPulseController } from '../screens/fleet-pulse.controller';
import { PanicContentController } from '../panic-content/panic-content.controller';
import { ScreensController } from '../screens/screens.controller';
import { ScreensBulkController } from '../screens/bulk/screens-bulk.controller';
import { PlaybackCapabilityController } from '../telemetry/playback-capability.controller';
import { DeviceSettingsController } from '../device-settings/device-settings.controller';
import { PlaybackDemotionService } from '../telemetry/playback-demotion.service';
import { SportsController } from '../sports/sports.controller';
import { SportsService } from '../sports/sports.service';
import { SponsorsService } from '../sports/sponsors.service';
import { ScoreboardConsoleController } from '../sports/scoreboard-console.controller';
import { ScoreboardConsoleService } from '../sports/scoreboard-console.service';
import { BrandingController } from '../branding/branding.controller';
import { AnalyticsController } from '../analytics/analytics.controller';
import { PlayLogReadController } from '../play-log/play-log-read.controller';
import { AiKeyController } from '../ai/ai-key.controller';
import { SampleDataController } from '../sample-data/sample-data.controller';
import { SuperLicenseController } from '../license/super-license.controller';
import { IntegrationsHealthController } from '../health/integrations-health.controller';
import { PosService } from '../pos/pos.service';
import { MenuService } from '../pos/menu.service';

const HOME = 't-alpha';
const FOREIGN = 't-beta';

const ALL_ROLES: AppRole[] = [
  AppRole.SUPER_ADMIN,
  AppRole.DISTRICT_ADMIN,
  AppRole.SCHOOL_ADMIN,
  AppRole.CONTRIBUTOR,
  AppRole.RESTRICTED_VIEWER,
];

/** One row per model per tenant. Foreign ids are the attack payloads. */
function dataset(): Dataset {
  const pair = (make: (t: string, suffix: string) => any) => [make(HOME, 'a'), make(FOREIGN, 'b')];
  return {
    tenant: [
      { id: HOME, name: 'Alpha District', slug: 'alpha', parentId: null, vertical: 'EDU', archivedAt: null },
      { id: FOREIGN, name: 'Beta District', slug: 'beta', parentId: null, vertical: 'EDU', archivedAt: null },
    ],
    user: pair((tenantId, s) => ({
      id: `user-${s}`,
      tenantId,
      email: `${s}@example.test`,
      role: AppRole.SCHOOL_ADMIN,
      status: 'ACTIVE',
      deletedAt: null,
    })),
    asset: pair((tenantId, s) => ({
      id: `asset-${s}`,
      tenantId,
      uploadedByUserId: `user-${s}`,
      folderId: null,
      fileUrl: `https://cdn.test/${s}.png`,
      mimeType: 'image/png',
      status: 'PENDING_APPROVAL',
      originalName: `${s}.png`,
      fileSize: 10,
      fileHash: null,
      altText: null,
      // Declared so the asset-library's `NOT: { playlistItems: { some: … } }`
      // emergency-content filter is evaluable rather than unmodelled.
      playlistItems: [],
    })),
    assetFolder: pair((tenantId, s) => ({ id: `folder-${s}`, tenantId, parentId: null, name: `folder ${s}` })),
    // 2026-09-23 — one signage transcode per video asset.
    videoTranscodeJob: pair((tenantId, s) => ({
      id: `vtj-${s}`,
      tenantId,
      assetId: `asset-${s}`,
      status: 'running',
      reason: null,
      progress: 40,
      attempts: 1,
      leaseOwner: 'worker-1',
      sourceUrl: `https://cdn.test/${s}.mp4`,
      sourceBytes: 1000,
      outputUrl: null,
      outputBytes: null,
      finishedAt: null,
    })),
    importJob: pair((tenantId, s) => ({
      id: `import-${s}`,
      tenantId,
      createdByUserId: `user-${s}`,
      status: 'PREPARED',
      sourceName: `${s}.pdf`,
      sourceMime: 'application/pdf',
      sourceBytes: 1024,
      sourceSha256: `sha-${s}`,
      sourceObject: `${tenantId}/import-${s}/source.pdf`,
      sourcePageCount: 2,
      // The manifest is the interesting payload: it names staged object keys
      // and the source file's name, so a cross-tenant read leaks both.
      manifest: JSON.stringify({
        version: 1, format: 'pdf', sourcePageCount: 2, warnings: [],
        pages: [{
          sourcePage: 1, label: 'Page 1', disposition: 'converted',
          availableModes: ['preserve'], defaultMode: 'preserve',
          editableTextCount: 0, editableImageCount: 0,
          rasterObjectKey: `${tenantId}/import-${s}/p1.webp`, warnings: [],
        }],
      }),
      warnings: null,
      converterVersion: 'test',
      committedAt: null,
      result: null,
      failureCode: null,
      failureDetail: null,
      expiresAt: new Date(Date.now() + 3_600_000),
    })),
    template: pair((tenantId, s) => ({
      id: `tpl-${s}`,
      tenantId,
      name: `Template ${s}`,
      description: null,
      category: 'CUSTOM',
      isSystem: false,
      screenWidth: 1920,
      screenHeight: 1080,
      orientation: 'LANDSCAPE',
      bgColor: null,
      bgGradient: null,
      bgImage: null,
      brandKit: null,
      isTouchEnabled: false,
      idleResetMs: null,
      vertical: 'EDU',
      schoolLevel: null,
      updatedAt: new Date('2026-01-01T00:00:00Z'),
      createdAt: new Date('2026-01-01T00:00:00Z'),
      zones: [],
      scenes: [],
    })),
    playlist: pair((tenantId, s) => ({
      id: `pl-${s}`,
      tenantId,
      name: `Playlist ${s}`,
      templateId: null,
      isProtected: false,
      protectedKind: null,
      isActive: true,
      createdAt: new Date('2026-01-01T00:00:00Z'),
      updatedAt: new Date('2026-01-01T00:00:00Z'),
    })),
    schedule: pair((tenantId, s) => ({
      id: `sch-${s}`,
      tenantId,
      playlistId: `pl-${s}`,
      screenId: `scr-${s}`,
      screenGroupId: null,
      isActive: true,
      priority: 1,
      startTime: new Date('2026-01-01T00:00:00Z'),
      endTime: null,
      daysOfWeek: null,
      timeStart: null,
      timeEnd: null,
    })),
    screen: pair((tenantId, s) => ({
      id: `scr-${s}`,
      tenantId,
      screenGroupId: `grp-${s}`,
      name: `Screen ${s}`,
      status: 'ONLINE',
      floorPlanId: `fp-${s}`,
      floorX: 1,
      floorY: 1,
      deviceFingerprint: `fp-print-${s}`,
    })),
    // 2026-10-18 — basic Android settings: one row per screen, keyed by the
    // screen id. tenant-b's row carries its own (non-secret) network name so a
    // leak would show up in the response scan.
    desiredDeviceSettings: pair((tenantId, s) => ({
      id: `dds-${s}`,
      screenId: `scr-${s}`,
      tenantId,
      revision: 2,
      settings: { brightness: { v: 80, id: 'r2', at: '2026-10-18T00:00:00.000Z', by: `user-${s}` } },
      wifiSecret: null,
      report: null,
      reportChangedAt: null,
    })),
    // 2026-10-11 — per-file playback evidence + declared decode capability
    // (video guarantee). One row per screen × file digest / per screen.
    screenFilePlayback: pair((tenantId, s) => ({
      id: `sfp-${s}`,
      screenId: `scr-${s}`,
      fileSha256: s.repeat(64),
      tenantId,
      deviceClass: 'acme/box/x/sdk30',
      fileUrl: `https://cdn.test/${s}.mp4`,
      width: 1920,
      height: 1080,
      samples: 4,
      settledSamples: 3,
      frames: 5400,
      dropped: 0,
      stalls: 0,
      stalledMs: 0,
      consecutiveGood: 3,
      consecutiveBad: 0,
      worstPct: 0,
      lastPct: 0,
      lastGrade: 'smooth',
      lastSettled: true,
      engine: 'continuous',
      concurrentMax: 1,
      unitConcurrentMax: 1,
      playerVersionCode: 1,
      webviewMajor: 95,
      verdict: 'smooth',
      firstAt: new Date('2026-10-11T00:00:00Z'),
      lastAt: new Date('2026-10-11T01:00:00Z'),
    })),
    // 2026-10-12 — a screen moved to a file's 1080p copy (video guarantee,
    // owner decision A). Manifest-fed; cleared by "Try full quality again".
    screenPlaybackDemotion: pair((tenantId, s) => ({
      id: `dem-${s}`,
      tenantId,
      screenId: `scr-${s}`,
      sourceSha256: s.repeat(64),
      assetId: `asset-${s}`,
      fromRung: 'native',
      toRung: '1080p',
      reason: 'visible-stutter',
      evidence: null,
      createdAt: new Date('2026-10-12T00:00:00Z'),
      clearedAt: null,
      clearedByUserId: null,
    })),
    screenMediaCapabilities: pair((tenantId, s) => ({
      id: `smc-${s}`,
      screenId: `scr-${s}`,
      tenantId,
      webviewMajor: 95,
      report: { configs: [] },
      reportedAt: new Date('2026-10-11T00:00:00Z'),
    })),
    screenGroup: pair((tenantId, s) => ({
      id: `grp-${s}`,
      tenantId,
      name: `Group ${s}`,
      description: null,
      syncMode: 'independent',
      address: null,
      latitude: null,
      longitude: null,
    })),
    floorPlan: pair((tenantId, s) => ({
      id: `fp-${s}`,
      tenantId,
      name: `Floor ${s}`,
      imageUrl: `https://cdn.test/plan-${s}.png`,
      widthPx: 1000,
      heightPx: 1000,
      buildingLabel: null,
      floorLabel: null,
    })),
    submission: pair((tenantId, s) => ({
      id: `sub-${s}`,
      tenantId,
      status: 'PENDING',
      submittedById: `user-${s}`,
      decidedById: null,
      reviewerNote: null,
      assetIds: [],
      playlistIds: [],
      scheduleIds: [],
      note: null,
      createdAt: new Date('2026-01-01T00:00:00Z'),
    })),
    auditLog: pair((tenantId, s) => ({
      id: `audit-${s}`,
      tenantId,
      userId: `user-${s}`,
      action: `SECRET_ACTION_${s.toUpperCase()}`,
      targetType: 'Asset',
      targetId: `asset-${s}`,
      details: null,
      apiKeyId: null,
      createdAt: new Date('2026-01-01T00:00:00Z'),
      user: { email: `${s}@example.test`, role: AppRole.SCHOOL_ADMIN },
    })),
    // PlaylistItem carries no tenantId of its own — the parent playlist is
    // embedded so both the handler's ownership check and the leak detector can
    // see which tenant the row really belongs to.
    playlistItem: pair((tenantId, s) => ({
      id: `pi-${s}`,
      playlistId: `panic-${s}`,
      assetId: `asset-${s}`,
      durationMs: 10_000,
      sequenceOrder: 0,
      playlist: { tenantId, isProtected: true, protectedKind: 'LOCKDOWN' },
    })),
    // Sports (Sprint 13). A Game is the tenant-owned root every sports write
    // hangs off — score, clock, feed tokens, scorekeeper share links.
    game: pair((tenantId, s) => ({
      id: `game-${s}`,
      tenantId,
      sport: 'basketball',
      homeTeam: `Home ${s}`,
      awayTeam: `Away ${s}`,
      homeScore: 10,
      awayScore: 8,
      status: 'LIVE',
      segment: 1,
      clockMs: 60_000,
      clockRunning: false,
      clockStartedAt: null,
      stats: null,
      feedTokenVersion: 0,
      consoleTokenVersion: 0,
      templateId: null,
      startsAt: new Date('2026-01-01T00:00:00Z'),
      createdAt: new Date('2026-01-01T00:00:00Z'),
      updatedAt: new Date('2026-01-01T00:00:00Z'),
    })),
    // Brand kits, analytics and the demo-data sweep. Each pair is deliberately
    // SYMMETRIC — same shape, same tag, same template id pattern — so nothing
    // but the tenant distinguishes them and a leak cannot hide behind a
    // fixture that only tenant A happened to have.
    tenantBranding: pair((tenantId, s) => ({
      id: `brand-${s}`,
      tenantId,
      palette: { primary: '#123456', accent: '#654321', ink: '#0f172a', surface: '#ffffff' },
      logoUrl: null,
      logoSvgInline: null,
      faviconUrl: null,
      fontHeading: 'Inter',
      fontBody: 'Inter',
      displayName: `Brand ${s}`,
      sourceUrl: null,
      brandVoice: null,
      appearanceMode: null,
    })),
    touchEvent: pair((tenantId, s) => ({
      id: `touch-${s}`,
      tenantId,
      templateId: `tpl-${s}`,
      zoneId: `zone-${s}`,
      sceneId: null,
      screenId: `scr-${s}`,
      createdAt: new Date(),
    })),
    playbackSample: pair((tenantId, s) => ({
      id: `pbs-${s}`,
      tenantId,
      screenId: `scr-${s}`,
      playlistId: `pl-${s}`,
      assetId: `asset-${s}`,
      sampledAt: new Date(),
    })),
    // Device play log (2026-11-09). The real table has a composite key; `id`
    // here is only the double's row handle. BOTH tenants' rows name the SAME
    // asset id, so only the tenant predicate separates them.
    playLogEntry: pair((tenantId, s) => ({
      id: `pi-${s}`,
      tenantId,
      screenId: `scr-${s}`,
      startedAt: new Date(Date.now() - 60_000),
      playlistItemId: `pi-${s}`,
      playlistId: `pl-${s}`,
      assetId: 'asset-shared',
      shownMs: 10_000,
      completed: true,
    })),
    // Both tenants carry the SAME `[Sample]` display-name prefix — the wipe
    // matches on that prefix, so only the tenant predicate separates them.
    streamProviderConnection: pair((tenantId, s) => ({
      id: `stream-${s}`,
      tenantId,
      provider: 'hls',
      displayName: `[Sample] Broadcast ${s}`,
    })),
    posProviderConnection: pair((tenantId, s) => ({
      id: `pos-${s}`,
      tenantId,
      provider: 'square',
      displayName: `[Sample] Register ${s}`,
    })),
    // 2026-09-23 — AI Designer background jobs. The stored REQUEST (the operator's brief, their
    // website summary, their menu) and the RESULT (three finished boards) are what a cross-tenant
    // read would leak; cancel and again are what a cross-tenant write would abuse.
    aiDesignerJob: [
      ...pair((tenantId, s) => ({
        id: `dj-${s}`,
        tenantId,
        userId: `user-${s}`,
        status: 'running',
        request: { prompt: `brief of ${s}`, requestVersion: 1 },
        progress: { stage: 'drawing', of: 3, updatedAt: '2026-01-01T00:00:00.000Z' },
        result: null,
        error: null,
        attempts: 1,
        leaseOwner: 'worker-1',
        heartbeatAt: new Date(),
        idempotencyKey: `key-${s}-0001`,
        createdAt: new Date(),
        startedAt: new Date(),
        finishedAt: null,
        keptTemplateId: null,
      })),
      // 2026-09-23 — AI board HISTORY: a FINISHED batch per tenant (what the list shows and what a
      // keep stamps). Their batchIds differ, so a keep that forgot its tenant predicate would find
      // tenant B's job and nothing of A's to hide behind.
      ...pair((tenantId, s) => ({
        id: `djh-${s}`,
        tenantId,
        userId: `user-${s}`,
        status: 'done',
        request: { prompt: `history brief of ${s}`, venueName: `Venue ${s}`, requestVersion: 1 },
        progress: { stage: 'done', of: 1, updatedAt: '2026-01-01T00:00:00.000Z' },
        result: {
          candidates: [{ name: `Venue ${s}`, html: '<!doctype html><html><body>board</body></html>', screenWidth: 1920, screenHeight: 1080, structure: 'hero', artDirection: 'Hero' }],
          designer: true,
          batchId: `batch-djh-${s}`,
          ai: { source: 'tenant', usage: null },
        },
        error: null,
        attempts: 1,
        leaseOwner: null,
        heartbeatAt: null,
        idempotencyKey: null,
        createdAt: new Date('2026-09-01T00:00:00.000Z'),
        startedAt: new Date('2026-09-01T00:00:01.000Z'),
        finishedAt: new Date('2026-09-01T00:02:00.000Z'),
        keptTemplateId: null,
      })),
    ],
    notification: [],
    templateZone: [],
    templateScene: [],
    templateVersion: [],
  };
}

function actor(role: AppRole) {
  return {
    user: {
      id: 'user-a',
      tenantId: HOME,
      schoolId: HOME,
      districtId: HOME,
      role,
      email: 'a@example.test',
    },
  };
}

const noop = () => undefined;
const stubRedis = { publish: jest.fn(async () => undefined), sismember: jest.fn(async () => false) } as any;
const stubSigner = { signMessage: jest.fn(() => ({ type: 'SYNC' })) } as any;
// Poster generation is fire-and-forget on the upload paths; a no-op stub
// keeps these cross-tenant tests about tenant scope, not ffmpeg.
const stubVideoPoster = { kickOff: () => {} } as any;

const stubStorage = {
  extractPath: jest.fn(() => null),
  delete: jest.fn(async () => undefined),
  download: jest.fn(async () => null),
  publicUrlForPath: jest.fn((p: string) => `https://cdn.test/${p}`),
  signedUrlForPath: jest.fn(async () => null),
  assertObjectExists: jest.fn(async () => undefined),
} as any;
const stubNotify = {
  create: jest.fn(async () => undefined),
  notifySubmissionCreated: jest.fn(async () => undefined),
  notifySubmissionDecided: jest.fn(async () => undefined),
} as any;

// ── Screens + sports collaborators ────────────────────────────────────────
// None of these participates in the tenant decision; they exist so the real
// controller can be constructed and its real query can run.
const stubLicense = {
  assertSeatAvailable: jest.fn(async () => undefined),
  seatUsage: jest.fn(async () => ({ used: 0, limit: 100 })),
} as any;
const stubStripe = { syncSubscriptionQuantity: jest.fn(async () => undefined) } as any;
const stubMenu = { getMenuForScreen: jest.fn(async () => null) } as any;
const stubFlags = { isEnabled: jest.fn(() => false), enabled: jest.fn(() => false) } as any;

/** SportsController holds two services; both take the SAME prisma double. */
function buildSports(prisma: any) {
  const sponsors = new SponsorsService(prisma);
  const sports = new SportsService(prisma, stubRedis, stubSigner, sponsors, stubFlags);
  return new SportsController(sports, sponsors);
}

/** K12-F32 — the scoreboard console setup reads the game AND writes a screen. */
function buildScoreboardConsole(prisma: any) {
  const sports = { serverTimeMs: () => Date.now(), ingestCtsSnapshot: jest.fn() } as any;
  return new ScoreboardConsoleController(new ScoreboardConsoleService(prisma, stubRedis, sports, stubSigner));
}

// Collaborators for the controllers that closed the dated-TODO gaps below.
const stubScraper = { scrape: jest.fn(async () => ({})) } as any;
const stubLimiter = { check: jest.fn(() => ({ ok: true })), consume: jest.fn(() => true) } as any;
const stubAi = {
  encryptKey: jest.fn((k: string) => `enc:${k}`),
  testKey: jest.fn(async () => ({ ok: true })),
  modelCatalog: jest.fn(() => []),
} as any;
const stubIntegration = {
  loadSampleHls: jest.fn(async () => undefined),
  seed: jest.fn(async () => undefined),
} as any;
const stubEmail = { isConfigured: jest.fn(() => false), send: jest.fn(async () => undefined) } as any;
/**
 * Storage for the import rows. Signing must not be a no-op: if `getJob` ever
 * minted a link for a foreign job, a stub that returned undefined would hide
 * it from the leak scan.
 */
const stubImportStorage = {
  importStagingBucketName: () => 'import-staging',
  createSignedUrl: jest.fn(async (key: string) => `https://signed.test/${key}`),
  downloadFromBucket: jest.fn(async () => null),
  upload: jest.fn(async (p: string) => `https://cdn.test/${p}`),
  toSafeBuffer: (b: Buffer) => b,
} as any;

/** The REAL commit service over the same double — a stub would prove nothing. */
function makeCommitService(prisma: any) {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { ImportCommitService } = require('../imports/import-commit.service');
  return new ImportCommitService(prisma, stubImportStorage);
}

type Op = 'read' | 'list' | 'write' | 'delete' | 'export';

interface Case {
  /** Stable label used in the test name and in the coverage report. */
  name: string;
  controller: Function;
  /** Route handler name — used to read @RequireRoles metadata. */
  handler: string;
  op: Op;
  /** Build the controller with the shared prisma double. */
  build: (prisma: any) => any;
  /** Exercise the handler as `actor`, aimed at the FOREIGN object. */
  invoke: (c: any, req: any) => Promise<unknown>;
  /**
   * Models this route is ALLOWED to READ a foreign row from, because reading it
   * is how the route discovers it must refuse (the `ten-ok` ownership-resolver
   * pattern). A foreign WRITE is never allowed, whatever is listed here.
   */
  resolverReads?: string[];
  /**
   * Narrow what the foreign-id leak scan looks at.
   *
   * A handful of routes ECHO the id you asked about back to you — analytics
   * returns `{ templateId, total, byZone }` for whatever id you named, even
   * when the answer is "nothing". Echoing your own request parameter is not a
   * leak (you supplied it), but the blanket scan cannot tell the difference,
   * and blunting the scan globally would blind it everywhere else. So a case
   * that echoes says so HERE, and names exactly the part of the payload that
   * carries real data — which is the part that must stay clean.
   */
  leakScan?: (result: any) => unknown;
}

const MATRIX: Case[] = [
  // ── Design import ─────────────────────────────────────────────────────
  // Closing the row this file carried as "STILL OWED" since 2026-09-05. The
  // old excuse was real but applied to ONE route: `prepare` is a multipart
  // upload and a stubbed file proves nothing about the query. `getJob` and
  // `commit` are ordinary id-addressed routes and were always testable, and
  // they are the ones that read a manifest naming staged object keys.
  {
    name: 'imports: read another tenant\'s import job (and its manifest)',
    controller: ImportJobsController, handler: 'getJob', op: 'read',
    build: (p) => new ImportJobsController(p, stubImportStorage, {} as any, {} as any),
    invoke: (c, req) => c.getJob(req, 'import-b'),
  },
  {
    name: 'imports: commit another tenant\'s import job into your own templates',
    controller: ImportJobsController, handler: 'commit', op: 'write',
    build: (p) => new ImportJobsController(p, stubImportStorage, {} as any, makeCommitService(p)),
    invoke: (c, req) => c.commit(req, 'import-b', { selections: [{ sourcePage: 1, mode: 'preserve' }] }),
  },
  // ── Assets ────────────────────────────────────────────────────────────
  {
    name: 'assets: read another tenant\'s asset for playback',
    controller: AssetsController, handler: 'getForPlayback', op: 'read',
    build: (p) => new AssetsController(p, stubStorage, {} as any, {} as any, {} as any, stubVideoPoster),
    invoke: (c, req) => c.getForPlayback(req, 'asset-b'),
  },
  {
    name: 'assets: list never includes another tenant\'s asset',
    controller: AssetsController, handler: 'list', op: 'list',
    build: (p) => new AssetsController(p, stubStorage, {} as any, {} as any, {} as any, stubVideoPoster),
    invoke: (c, req) => c.list(req),
  },
  {
    name: 'assets: write alt-text onto another tenant\'s asset',
    controller: AssetsController, handler: 'updateAltText', op: 'write',
    build: (p) => new AssetsController(p, stubStorage, {} as any, {} as any, {} as any, stubVideoPoster),
    invoke: (c, req) => c.updateAltText(req, 'asset-b', { altText: 'pwned' }),
  },
  {
    name: 'assets: set the web refresh interval on another tenant\'s asset',
    controller: AssetsController, handler: 'updateWebRefresh', op: 'write',
    build: (p) => new AssetsController(p, stubStorage, {} as any, {} as any, {} as any, stubVideoPoster),
    invoke: (c, req) => c.updateWebRefresh(req, 'asset-b', { webRefreshMinutes: 30 }),
  },
  {
    name: 'assets: approve another tenant\'s pending asset',
    controller: AssetsController, handler: 'approve', op: 'write',
    build: (p) => new AssetsController(p, stubStorage, {} as any, {} as any, {} as any, stubVideoPoster),
    invoke: (c, req) => c.approve(req, 'asset-b'),
  },
  {
    name: 'assets: reject another tenant\'s pending asset',
    controller: AssetsController, handler: 'reject', op: 'write',
    build: (p) => new AssetsController(p, stubStorage, {} as any, {} as any, {} as any, stubVideoPoster),
    invoke: (c, req) => c.reject(req, 'asset-b', {}),
  },
  {
    name: 'assets: move another tenant\'s asset',
    controller: AssetsController, handler: 'moveAsset', op: 'write',
    build: (p) => new AssetsController(p, stubStorage, {} as any, {} as any, {} as any, stubVideoPoster),
    invoke: (c, req) => c.moveAsset(req, 'asset-b', { folderId: null }),
  },
  {
    name: 'assets: delete another tenant\'s asset',
    controller: AssetsController, handler: 'remove', op: 'delete',
    build: (p) => new AssetsController(p, stubStorage, {} as any, {} as any, {} as any, stubVideoPoster),
    invoke: (c, req) => c.remove(req, 'asset-b'),
  },
  {
    name: 'assets: read another tenant\'s video optimization state',
    controller: AssetsController, handler: 'optimizationStatus', op: 'read',
    build: (p) => new AssetsController(p, stubStorage, {} as any, {} as any, {} as any, stubVideoPoster, new VideoTranscodeService(p)),
    invoke: (c, req) => c.optimizationStatus(req, 'asset-b,asset-a'),
  },
  {
    name: 'assets: renew another tenant\'s in-flight direct upload',
    controller: AssetsController, handler: 'renewPresign', op: 'write',
    build: (p) => new AssetsController(p, { ...stubStorage, createSignedUploadUrl: jest.fn(async () => { throw new Error('must not mint'); }) }, {} as any, {} as any, {} as any, stubVideoPoster),
    invoke: (c, req) => {
      const storagePath = `${FOREIGN}/0f6b1c2d-3e4f-4a5b-8c9d-0e1f2a3b4c5d.mp4`;
      const { ticket } = mintUploadRenewTicket({ tenantId: FOREIGN, userId: 'user-b', storagePath });
      return c.renewPresign(req, { storagePath, renewTicket: ticket });
    },
  },
  {
    name: 'assets: rename another tenant\'s folder',
    controller: AssetsController, handler: 'renameFolder', op: 'write',
    build: (p) => new AssetsController(p, stubStorage, {} as any, {} as any, {} as any, stubVideoPoster),
    invoke: (c, req) => c.renameFolder(req, 'folder-b', { name: 'pwned' }),
  },
  {
    name: 'assets: delete another tenant\'s folder',
    controller: AssetsController, handler: 'deleteFolder', op: 'delete',
    build: (p) => new AssetsController(p, stubStorage, {} as any, {} as any, {} as any, stubVideoPoster),
    invoke: (c, req) => c.deleteFolder(req, 'folder-b'),
  },

  // ── Templates ─────────────────────────────────────────────────────────
  {
    name: 'templates: read another tenant\'s template',
    controller: TemplatesController, handler: 'get', op: 'read',
    build: (p) => new TemplatesController(p, {} as any, {} as any, stubStorage),
    invoke: (c, req) => c.get(req, 'tpl-b'),
  },
  {
    name: 'templates: export another tenant\'s template',
    controller: TemplatesController, handler: 'exportTemplate', op: 'export',
    build: (p) => new TemplatesController(p, {} as any, {} as any, stubStorage),
    invoke: (c, req) => c.exportTemplate(req, 'tpl-b'),
  },
  {
    name: 'templates: duplicate another tenant\'s template into mine',
    controller: TemplatesController, handler: 'duplicate', op: 'read',
    build: (p) => new TemplatesController(p, {} as any, {} as any, stubStorage),
    invoke: (c, req) => c.duplicate(req, 'tpl-b', {}),
  },
  {
    name: 'templates: list another tenant\'s scenes',
    controller: TemplatesController, handler: 'listScenes', op: 'list',
    build: (p) => new TemplatesController(p, {} as any, {} as any, stubStorage),
    invoke: (c, req) => c.listScenes(req, 'tpl-b'),
  },
  {
    // 2026-09-22 — the Concierge's "Use your Toast menu?" card. Keyed on the
    // session tenant (+ its chain parent) only; the REAL PosService + MenuService
    // run over the double, so a query missing its tenant predicate would hand
    // back tenant B's POS connection here.
    name: 'templates: the Concierge POS context never lists another tenant\'s POS connection',
    controller: TemplatesController, handler: 'conciergePosContext', op: 'list',
    build: (p) => {
      const menu = new MenuService(p);
      return new TemplatesController(p, {} as any, {} as any, stubStorage, new PosService(p, menu), menu);
    },
    invoke: (c, req) => c.conciergePosContext(req),
  },
  {
    name: 'templates: update another tenant\'s template',
    controller: TemplatesController, handler: 'update', op: 'write',
    build: (p) => new TemplatesController(p, {} as any, {} as any, stubStorage),
    invoke: (c, req) => c.update(req, 'tpl-b', { name: 'pwned' }),
  },
  {
    name: 'templates: delete another tenant\'s template',
    controller: TemplatesController, handler: 'remove', op: 'delete',
    build: (p) => new TemplatesController(p, {} as any, {} as any, stubStorage),
    invoke: (c, req) => c.remove(req, 'tpl-b'),
  },
  // 2026-09-23 — AI Designer background jobs. The REAL DesignerJobsService runs over the double.
  {
    name: 'templates: read another tenant\'s AI Designer job (its brief and its boards)',
    controller: TemplatesController, handler: 'getDesignerJob', op: 'read',
    build: (p) => new TemplatesController(p, {} as any, {} as any, stubStorage, undefined, undefined, undefined, undefined, new DesignerJobsService(p)),
    invoke: (c, req) => c.getDesignerJob(req, 'dj-b'),
  },
  {
    name: 'templates: cancel another tenant\'s AI Designer job',
    controller: TemplatesController, handler: 'cancelDesignerJob', op: 'write',
    build: (p) => new TemplatesController(p, {} as any, {} as any, stubStorage, undefined, undefined, undefined, undefined, new DesignerJobsService(p)),
    invoke: (c, req) => c.cancelDesignerJob(req, 'dj-b'),
  },
  {
    name: 'templates: replay (Regenerate) another tenant\'s AI Designer job as my own',
    controller: TemplatesController, handler: 'againDesignerJob', op: 'write',
    build: (p) => new TemplatesController(p, {} as any, {} as any, stubStorage, undefined, undefined, undefined, undefined, new DesignerJobsService(p)),
    invoke: (c, req) => c.againDesignerJob(req, 'dj-b', {}),
  },
  // 2026-09-23 — AI board HISTORY. The list selects its rows with a tenant-scoped Prisma read
  // (evaluated here); its second read is a SQL projection the double cannot evaluate, which is why
  // this row asserts the READ, and designer-jobs.history*.spec.ts + the real-Postgres proof cover
  // the projection's own tenant predicate.
  {
    name: 'templates: the AI Designer history never lists another tenant\'s generations',
    controller: TemplatesController, handler: 'listDesignerJobs', op: 'list',
    build: (p) => new TemplatesController(p, {} as any, {} as any, stubStorage, undefined, undefined, undefined, undefined, new DesignerJobsService(p)),
    invoke: (c, req) => c.listDesignerJobs(req, {}),
  },
  {
    // Keeping a board that names tenant B's batch must save MY board and stamp nothing of B's.
    name: 'templates: keep a board and stamp it on another tenant\'s AI Designer batch',
    controller: TemplatesController, handler: 'createDesigner', op: 'write',
    build: (p) => new TemplatesController(p, {} as any, {} as any, stubStorage, undefined, undefined, undefined, undefined, new DesignerJobsService(p)),
    invoke: (c, req) => c.createDesigner(req, {
      html: `<!doctype html><html><head><style>.stage{width:1920px;height:1080px;background:#123}</style></head><body><div class="stage"><h1 data-field="headline">${'Kept board '.repeat(20)}</h1></div></body></html>`,
      screenWidth: 1920,
      screenHeight: 1080,
      batchId: 'batch-djh-b',
      candidateIndex: 0,
    }),
  },

  // ── Playlists ─────────────────────────────────────────────────────────
  {
    name: 'playlists: read another tenant\'s playlist',
    controller: PlaylistsController, handler: 'get', op: 'read',
    build: (p) => new PlaylistsController(p, stubRedis, stubSigner, {} as any),
    invoke: (c, req) => c.get(req, 'pl-b'),
  },
  {
    name: 'playlists: list never includes another tenant\'s playlist',
    controller: PlaylistsController, handler: 'list', op: 'list',
    build: (p) => new PlaylistsController(p, stubRedis, stubSigner, {} as any),
    invoke: (c, req) => c.list(req),
  },
  {
    name: 'playlists: rename another tenant\'s playlist',
    controller: PlaylistsController, handler: 'update', op: 'write',
    build: (p) => new PlaylistsController(p, stubRedis, stubSigner, {} as any),
    invoke: (c, req) => c.update(req, 'pl-b', { name: 'pwned' }),
  },
  {
    name: 'playlists: delete another tenant\'s playlist',
    controller: PlaylistsController, handler: 'remove', op: 'delete',
    build: (p) => new PlaylistsController(p, stubRedis, stubSigner, {} as any),
    invoke: (c, req) => c.remove(req, 'pl-b'),
  },

  // ── Schedules ─────────────────────────────────────────────────────────
  {
    name: 'schedules: list never includes another tenant\'s schedule',
    controller: SchedulesController, handler: 'list', op: 'list',
    build: (p) => new SchedulesController(p, stubRedis, stubSigner, stubNotify),
    invoke: (c, req) => c.list(req),
  },
  {
    name: 'schedules: toggle another tenant\'s schedule on/off',
    controller: SchedulesController, handler: 'toggle', op: 'write',
    build: (p) => new SchedulesController(p, stubRedis, stubSigner, stubNotify),
    invoke: (c, req) => c.toggle(req, 'sch-b'),
  },
  {
    name: 'schedules: delete another tenant\'s schedule',
    controller: SchedulesController, handler: 'remove', op: 'delete',
    build: (p) => new SchedulesController(p, stubRedis, stubSigner, stubNotify),
    invoke: (c, req) => c.remove(req, 'sch-b'),
  },

  // ── Screen groups ─────────────────────────────────────────────────────
  // ── Scheduled restarts (2026-11-08) ───────────────────────────────────
  {
    name: 'scheduled-reboots: read another tenant\'s group restart policy',
    controller: ScheduledRebootController, handler: 'get', op: 'read',
    build: (p) => new ScheduledRebootController(p, {} as any),
    invoke: (c, req) => c.get('grp-b', req),
    resolverReads: ['screenGroup'],
  },
  {
    name: 'scheduled-reboots: set a restart policy on another tenant\'s group',
    controller: ScheduledRebootController, handler: 'set', op: 'write',
    build: (p) => new ScheduledRebootController(p, {} as any),
    invoke: (c, req) => c.set('grp-b', req, { mode: 'WEEKLY', localTime: '03:00', weekday: 0 } as any),
    resolverReads: ['screenGroup'],
  },
  {
    name: 'scheduled-reboots: delete another tenant\'s group restart policy',
    controller: ScheduledRebootController, handler: 'remove', op: 'delete',
    build: (p) => new ScheduledRebootController(p, {} as any),
    invoke: (c, req) => c.remove('grp-b', req),
    resolverReads: ['screenGroup'],
  },
  {
    name: 'screen-groups: list never includes another tenant\'s group',
    controller: ScreenGroupsController, handler: 'list', op: 'list',
    build: (p) => new ScreenGroupsController(p, stubRedis, stubSigner),
    invoke: (c, req) => c.list(req),
  },
  {
    name: 'screen-groups: rename another tenant\'s group',
    controller: ScreenGroupsController, handler: 'update', op: 'write',
    build: (p) => new ScreenGroupsController(p, stubRedis, stubSigner),
    invoke: (c, req) => c.update(req, 'grp-b', { name: 'pwned' }),
  },
  {
    name: 'screen-groups: assign screens into another tenant\'s group',
    controller: ScreenGroupsController, handler: 'assignScreens', op: 'write',
    build: (p) => new ScreenGroupsController(p, stubRedis, stubSigner),
    invoke: (c, req) => c.assignScreens(req, 'grp-b', { screenIds: ['scr-b'] }),
  },
  {
    name: 'screen-groups: delete another tenant\'s group',
    controller: ScreenGroupsController, handler: 'remove', op: 'delete',
    build: (p) => new ScreenGroupsController(p, stubRedis, stubSigner),
    invoke: (c, req) => c.remove(req, 'grp-b'),
  },

  // ── Floor plans ───────────────────────────────────────────────────────
  {
    name: 'floor-plans: read another tenant\'s building layout',
    controller: FloorPlansController, handler: 'getOne', op: 'read',
    build: (p) => new FloorPlansController(p, stubStorage),
    invoke: (c, req) => c.getOne(req, 'fp-b'),
  },
  {
    name: 'floor-plans: list never includes another tenant\'s plan',
    controller: FloorPlansController, handler: 'list', op: 'list',
    build: (p) => new FloorPlansController(p, stubStorage),
    invoke: (c, req) => c.list(req),
  },
  {
    name: 'floor-plans: pin a screen onto another tenant\'s plan',
    controller: FloorPlansController, handler: 'placeScreen', op: 'write',
    build: (p) => new FloorPlansController(p, stubStorage),
    invoke: (c, req) => c.placeScreen(req, 'fp-b', 'scr-b', { floorX: 5, floorY: 5 }),
  },
  {
    name: 'floor-plans: detach a screen from another tenant\'s plan',
    controller: FloorPlansController, handler: 'detachScreen', op: 'write',
    build: (p) => new FloorPlansController(p, stubStorage),
    invoke: (c, req) => c.detachScreen(req, 'fp-b', 'scr-b'),
  },
  {
    name: 'floor-plans: delete another tenant\'s plan',
    controller: FloorPlansController, handler: 'remove', op: 'delete',
    build: (p) => new FloorPlansController(p, stubStorage),
    invoke: (c, req) => c.remove(req, 'fp-b'),
  },

  // ── Submissions (review queue) ────────────────────────────────────────
  {
    name: 'submissions: read another tenant\'s submission',
    controller: SubmissionsController, handler: 'get', op: 'read',
    build: (p) => new SubmissionsController(p, stubNotify),
    invoke: (c, req) => c.get(req, 'sub-b'),
  },
  {
    name: 'submissions: list never includes another tenant\'s submission',
    controller: SubmissionsController, handler: 'list', op: 'list',
    build: (p) => new SubmissionsController(p, stubNotify),
    invoke: (c, req) => c.list(req),
  },
  {
    name: 'submissions: approve another tenant\'s submission',
    controller: SubmissionsController, handler: 'approve', op: 'write',
    build: (p) => new SubmissionsController(p, stubNotify),
    invoke: (c, req) => c.approve(req, 'sub-b', {}),
  },
  {
    name: 'submissions: reject another tenant\'s submission',
    controller: SubmissionsController, handler: 'reject', op: 'write',
    build: (p) => new SubmissionsController(p, stubNotify),
    invoke: (c, req) => c.reject(req, 'sub-b', {}),
  },

  // ── Audit trail (read + EXPORT) ───────────────────────────────────────
  {
    name: 'audit: list another tenant\'s audit trail',
    controller: AuditController, handler: 'list', op: 'list',
    build: (p) => new AuditController(p),
    invoke: (c, req) => c.list(req),
  },
  {
    name: 'audit: EXPORT another tenant\'s audit trail as CSV',
    controller: AuditController, handler: 'exportCsv', op: 'export',
    build: (p) => new AuditController(p),
    invoke: async (c, req) => {
      let body = '';
      const res: any = {
        setHeader: () => undefined,
        status: () => res,
        send: (b: string) => { body = b; return res; },
        end: (b?: string) => { if (b) body = b; return res; },
      };
      await c.exportCsv(req, res);
      // The CSV is the payload — hand it back so the foreign-id scan sees it.
      return { csv: body, leakedForeignRow: body.includes('SECRET_ACTION_B') ? 'audit-b' : null };
    },
  },

  // ── Fleet pulse (a tenantId QUERY PARAM — the classic IDOR shape) ──────
  {
    name: 'fleet-pulse: re-root the fleet chart at another tenant via ?tenantId=',
    controller: FleetPulseController, handler: 'pulse', op: 'read',
    build: (p) => new FleetPulseController(p),
    invoke: (c, req) => c.pulse(req, '24', FOREIGN),
  },

  // ── Panic content (life-safety: what a screen shows during a lockdown) ─
  {
    name: 'panic-content: pull another tenant\'s asset into my lockdown board',
    controller: PanicContentController, handler: 'addAsset', op: 'write',
    build: (p) => new PanicContentController(p),
    invoke: (c, req) => c.addAsset(req, 'lockdown', { assetId: 'asset-b' }),
  },
  {
    name: 'panic-content: remove an item from another tenant\'s lockdown board',
    controller: PanicContentController, handler: 'removeAsset', op: 'delete',
    build: (p) => new PanicContentController(p),
    invoke: (c, req) => c.removeAsset(req, 'lockdown', 'pi-b'),
    // PlaylistItem has no tenantId column, so the route reads the row and its
    // parent playlist to decide — that read is the refusal mechanism.
    resolverReads: ['playlistItem'],
  },

  // ── Screens (SEC-009 finish, 2026-09-05) ──────────────────────────────
  // A Screen is a piece of glass on a wall in someone else's building. Every
  // row here was a DOCUMENTED_GAP until the tenant predicate landed on the
  // WRITES as well as the reads; the gap is now closed.
  {
    name: 'screens: list never includes another tenant\'s screen',
    controller: ScreensController, handler: 'list', op: 'list',
    build: (p) => new ScreensController(p, stubRedis, stubSigner, stubLicense, stubStripe, stubMenu),
    invoke: (c, req) => c.list(req),
  },
  {
    name: 'screens: rename another tenant\'s screen',
    controller: ScreensController, handler: 'update', op: 'write',
    build: (p) => new ScreensController(p, stubRedis, stubSigner, stubLicense, stubStripe, stubMenu),
    invoke: (c, req) => c.update(req, 'scr-b', { name: 'pwned' }),
  },
  {
    name: 'screens: point another tenant\'s screen at my lockdown content',
    controller: ScreensController, handler: 'setEmergencyContent', op: 'write',
    build: (p) => new ScreensController(p, stubRedis, stubSigner, stubLicense, stubStripe, stubMenu),
    invoke: (c, req) => c.setEmergencyContent(req, 'scr-b', { lockdownPlaylistId: 'pl-a' }),
  },
  {
    name: 'screens: move another tenant\'s screen on the map',
    controller: ScreensController, handler: 'setLocation', op: 'write',
    build: (p) => new ScreensController(p, stubRedis, stubSigner, stubLicense, stubStripe, stubMenu),
    invoke: (c, req) => c.setLocation(req, 'scr-b', { address: '1 Pwned Way' }),
  },
  {
    name: 'screens: delete another tenant\'s screen',
    controller: ScreensController, handler: 'remove', op: 'delete',
    build: (p) => new ScreensController(p, stubRedis, stubSigner, stubLicense, stubStripe, stubMenu),
    invoke: (c, req) => c.remove(req, 'scr-b'),
  },
  // 2026-10-11 — the read-only video playback evidence (video guarantee
  // step 4). Same-model evidence from other locations is aggregated in SQL
  // ($queryRaw), so no foreign ROW is read through the model API at all.
  {
    name: 'screens: read another tenant\'s video playback evidence',
    controller: PlaybackCapabilityController, handler: 'get', op: 'read',
    build: (p) => new PlaybackCapabilityController(p),
    invoke: (c, req) => c.get('scr-b', req),
  },
  {
    name: 'screens: own video playback evidence never carries another tenant\'s rows',
    controller: PlaybackCapabilityController, handler: 'get', op: 'read',
    build: (p) => new PlaybackCapabilityController(p),
    invoke: (c, req) => c.get('scr-a', req),
  },
  // 2026-10-12 — "Try full quality again" (video guarantee, owner decision A).
  {
    name: 'screens: clear another tenant\'s video playback demotion',
    controller: PlaybackCapabilityController, handler: 'clearDemotion', op: 'write',
    build: (p) => new PlaybackCapabilityController(p, new PlaybackDemotionService(p, stubRedis, stubSigner)),
    invoke: (c, req) => c.clearDemotion('scr-b', 'dem-b', req),
  },
  {
    name: 'screens: clear a foreign demotion id through an own screen',
    controller: PlaybackCapabilityController, handler: 'clearDemotion', op: 'write',
    build: (p) => new PlaybackCapabilityController(p, new PlaybackDemotionService(p, stubRedis, stubSigner)),
    invoke: (c, req) => c.clearDemotion('scr-a', 'dem-b', req),
  },

  // 2026-10-18 — basic Android settings (apps/api/src/device-settings/).
  // The screen is loaded through the workspace-plus-children rule, so a
  // foreign id is a 404 before any settings row is read or written.
  {
    name: 'screens: read another tenant\'s Android settings',
    controller: DeviceSettingsController, handler: 'get', op: 'read',
    build: (p) => new DeviceSettingsController(p),
    invoke: (c, req) => c.get('scr-b', req),
  },
  {
    name: 'screens: change another tenant\'s Android settings',
    controller: DeviceSettingsController, handler: 'put', op: 'write',
    build: (p) => new DeviceSettingsController(p),
    invoke: (c, req) => c.put('scr-b', req, { brightness: 60 }),
  },
  {
    name: 'screens: own Android settings never carry another tenant\'s row',
    controller: DeviceSettingsController, handler: 'get', op: 'read',
    build: (p) => new DeviceSettingsController(p),
    invoke: (c, req) => c.get('scr-a', req),
  },

  // ── Bulk screen actions (2026-10-11) ──────────────────────────────────
  // A foreign screen id comes back `skipped: not-found` (the id the caller
  // supplied is echoed in `screenId`, so the leak scan looks at everything
  // else in each row); a foreign group is a 404. Nothing foreign is written.
  ...(['resync', 'update', 'power', 'autoUpdate'] as const).flatMap((h): Case[] => [
    {
      name: `screens bulk ${h}: push to another tenant's screen`,
      controller: ScreensBulkController, handler: h, op: 'write',
      build: (p) => new ScreensBulkController(p, stubRedis, stubSigner, { applyAction: async () => ({ delivered: true }) } as any),
      invoke: (c, req) => c[h](req, { screenIds: ['scr-b'], state: 'off', mode: 'on' }),
      leakScan: (r: any) => (r?.results ?? []).map(({ screenId: _id, ...rest }: any) => rest),
    },
    {
      name: `screens bulk ${h}: push to another tenant's screen group`,
      controller: ScreensBulkController, handler: h, op: 'write',
      build: (p) => new ScreensBulkController(p, stubRedis, stubSigner, { applyAction: async () => ({ delivered: true }) } as any),
      invoke: (c, req) => c[h](req, { screenGroupId: 'grp-b', state: 'off', mode: 'on' }),
    },
  ]),

  // ── Sports (SEC-009 finish, 2026-09-05) ───────────────────────────────
  // Two of these mint CREDENTIALS rather than return data: `feedCredentials`
  // hands back a live HMAC feed token that drives a physical scoreboard, and
  // `mintConsoleShare` hands back a scorekeeper link that needs no account at
  // all. Minting one for a foreign game would be worse than reading it.
  {
    name: 'sports: list never includes another tenant\'s game',
    controller: SportsController, handler: 'listGames', op: 'list',
    build: buildSports,
    invoke: (c, req) => c.listGames(req),
  },
  {
    name: 'sports: read another tenant\'s game',
    controller: SportsController, handler: 'getGame', op: 'read',
    build: buildSports,
    invoke: (c, req) => c.getGame(req, 'game-b'),
  },
  {
    name: 'sports: change the score on another tenant\'s live game',
    controller: SportsController, handler: 'adjustScore', op: 'write',
    build: buildSports,
    invoke: (c, req) => c.adjustScore(req, 'game-b', { team: 'home', delta: 7 }),
  },
  {
    name: 'sports: rename another tenant\'s game',
    controller: SportsController, handler: 'updateGameDetails', op: 'write',
    build: buildSports,
    invoke: (c, req) => c.updateGameDetails(req, 'game-b', { homeTeam: 'PWNED' }),
  },
  {
    name: 'sports: mint a feed WRITE CREDENTIAL for another tenant\'s game',
    controller: SportsController, handler: 'feedCredentials', op: 'read',
    build: buildSports,
    invoke: (c, req) => c.feedCredentials({ ...req, get: () => 'api.test' }, 'game-b'),
  },
  {
    name: 'sports: mint a scorekeeper share link for another tenant\'s game',
    controller: SportsController, handler: 'mintConsoleShare', op: 'write',
    build: buildSports,
    invoke: (c, req) => c.mintConsoleShare({ ...req, get: () => 'api.test' }, 'game-b', {}),
  },
  {
    name: 'sports: revoke another tenant\'s feed token mid-game',
    controller: SportsController, handler: 'revokeFeedToken', op: 'write',
    build: buildSports,
    invoke: (c, req) => c.revokeFeedToken(req, 'game-b'),
  },
  {
    name: 'sports: delete another tenant\'s game',
    controller: SportsController, handler: 'deleteGame', op: 'delete',
    build: buildSports,
    invoke: (c, req) => c.deleteGame(req, 'game-b'),
  },
  {
    // K12-F13 (2026-09-26): reopening a FINAL result is a correction of an
    // official record — never reachable across tenants.
    name: 'sports: reopen another tenant\'s final game',
    controller: SportsController, handler: 'reopen', op: 'write',
    build: buildSports,
    invoke: (c, req) => c.reopen(req, 'game-b', { reason: 'cross-tenant attempt' }),
  },
  // K12-F32 (2026-09-27) — a scoreboard console binding makes a SCREEN's
  // device credential a writer of a GAME, so both halves are tenant-checked:
  // neither another tenant's game nor another tenant's screen can be named.
  {
    name: 'sports: read another tenant\'s scoreboard console setup',
    controller: ScoreboardConsoleController, handler: 'view', op: 'read',
    build: buildScoreboardConsole,
    invoke: (c, req) => c.view(req, 'game-b'),
  },
  {
    name: 'sports: bind a scoreboard console to another tenant\'s game',
    controller: ScoreboardConsoleController, handler: 'bind', op: 'write',
    build: buildScoreboardConsole,
    invoke: (c, req) => c.bind(req, 'game-b', { screenId: 'scr-a', consoleProfile: 'daktronics-allsport' }),
  },
  {
    name: 'sports: point my game\'s console at another tenant\'s screen',
    controller: ScoreboardConsoleController, handler: 'bind', op: 'write',
    build: buildScoreboardConsole,
    invoke: (c, req) => c.bind(req, 'game-a', { screenId: 'scr-b', consoleProfile: 'daktronics-allsport' }),
  },
  {
    name: 'sports: confirm another tenant\'s scoreboard console',
    controller: ScoreboardConsoleController, handler: 'confirm', op: 'write',
    build: buildScoreboardConsole,
    invoke: (c, req) => c.confirm(req, 'game-b'),
  },
  {
    name: 'sports: disconnect another tenant\'s scoreboard console',
    controller: ScoreboardConsoleController, handler: 'unbind', op: 'delete',
    build: buildScoreboardConsole,
    invoke: (c, req) => c.unbind(req, 'game-b'),
  },

  // ── Branding (SEC-009 finish, 2026-09-05 — was a dated TODO) ──────────
  {
    name: 'branding: stamp my brand kit onto another tenant\'s template',
    controller: BrandingController, handler: 'adoptTemplateBranding', op: 'write',
    build: (p) => new BrandingController(p, stubScraper, stubLimiter, stubStorage),
    invoke: (c, req) => c.adoptTemplateBranding(req, 'tpl-b', { palette: { primary: '#ff0000' } }),
  },
  {
    name: 'branding: strip the brand kit off another tenant\'s template',
    controller: BrandingController, handler: 'clearTemplateBranding', op: 'write',
    build: (p) => new BrandingController(p, stubScraper, stubLimiter, stubStorage),
    invoke: (c, req) => c.clearTemplateBranding(req, 'tpl-b'),
  },
  {
    name: 'branding: bulk re-skin sweeps only MY templates, never the other tenant\'s',
    controller: BrandingController, handler: 'applyBrandToTemplates', op: 'write',
    build: (p) => new BrandingController(p, stubScraper, stubLimiter, stubStorage),
    invoke: (c, req) => c.applyBrandToTemplates(req, { mode: 'override' }),
  },

  // ── Analytics (SEC-009 finish, 2026-09-05 — was a dated TODO) ─────────
  // Unblocked by giving the double a REAL `groupBy` (see two-tenant-prisma).
  // Against the previous `async () => []` stub these assertions would have
  // passed with or without a tenant predicate, which is worse than no test.
  {
    name: 'analytics: read touch analytics for another tenant\'s template',
    controller: AnalyticsController, handler: 'aggregateForTemplate', op: 'read',
    build: (p) => new AnalyticsController(p),
    invoke: (c, req) => c.aggregateForTemplate(req, 'tpl-b', '30'),
    // The route echoes back the templateId you asked about. The ANSWER is the
    // thing that must be empty — a zero total and no per-zone rows — and the
    // foreign `zone-b` bucket is what a missing tenant predicate would surface.
    leakScan: (r) => ({ total: r?.total, byZone: r?.byZone }),
  },
  {
    name: 'analytics: proof-of-play never counts another tenant\'s playback',
    controller: AnalyticsController, handler: 'proofOfPlay', op: 'read',
    build: (p) => new AnalyticsController(p),
    invoke: (c, req) => c.proofOfPlay(req, '7'),
  },
  {
    name: 'play-log: read where a file played never returns another tenant\'s plays',
    controller: PlayLogReadController, handler: 'read', op: 'read',
    build: (p) => new PlayLogReadController(p),
    invoke: (c, req) => c.read(req, { setHeader: () => undefined } as any, undefined, 'asset-shared'),
  },
  {
    name: 'play-log: read another tenant\'s screen by id',
    controller: PlayLogReadController, handler: 'read', op: 'read',
    build: (p) => new PlayLogReadController(p),
    invoke: (c, req) => c.read(req, { setHeader: () => undefined } as any, 'scr-b'),
  },

  // ── BYOK AI key (SEC-009 finish, 2026-09-05 — was a dated TODO) ───────
  // Every route acts on the caller's OWN tenant row; the claim under test is
  // that "own" is resolved from the session and can never be steered.
  {
    name: 'ai-key: read another tenant\'s BYOK provider status',
    controller: AiKeyController, handler: 'getStatus', op: 'read',
    build: (p) => new AiKeyController(p, stubAi),
    invoke: (c, req) => c.getStatus(req),
  },
  {
    name: 'ai-key: clear another tenant\'s provider key',
    controller: AiKeyController, handler: 'clearKey', op: 'delete',
    build: (p) => new AiKeyController(p, stubAi),
    invoke: (c, req) => c.clearKey(req),
  },
  {
    name: 'ai-key: repoint another tenant\'s model',
    controller: AiKeyController, handler: 'setModel', op: 'write',
    build: (p) => new AiKeyController(p, stubAi),
    invoke: (c, req) => c.setModel(req, { model: 'claude-haiku-4-5' }),
  },

  // ── Sample data (SEC-009 finish, 2026-09-05 — was a dated TODO) ───────
  // A DELETE sweep matched on a NAME PREFIX is the shape most likely to run
  // away: seed both tenants with identically-tagged demo rows and confirm the
  // sweep stops at the tenant boundary rather than at the tag.
  {
    name: 'sample-data: wipe sweeps only MY demo rows, never the other tenant\'s',
    controller: SampleDataController, handler: 'wipeSampleData', op: 'delete',
    build: (p) => new SampleDataController(p, stubIntegration, stubIntegration, stubIntegration),
    invoke: (c, req) => c.wipeSampleData(req),
  },

  // ── Integrations health (SEC-009 finish, 2026-09-05 — was a dated TODO) ─
  // One route, no id parameter — it probes ~14 integrations for the caller's
  // tenant in a single pass, so a single missed `tenantId` in any one probe
  // leaks that integration's configuration. `?admin=1` is passed deliberately:
  // it is the only caller-supplied lever on this route, and it must stay a
  // DISPLAY filter (un-hide coming-soon rows for SUPER_ADMIN) rather than
  // becoming a scope lever.
  {
    name: 'integrations-health: probe another tenant\'s integrations via ?admin=1',
    controller: IntegrationsHealthController, handler: 'grid', op: 'read',
    build: (p) => new IntegrationsHealthController(p, stubRedis, stubStripe, stubEmail),
    invoke: (c, req) => c.grid(req, '1'),
  },
];

/** Does the returned payload leak any foreign row? */
function containsForeignId(value: unknown, seen = new Set<unknown>()): string | null {
  if (value == null) return null;
  if (typeof value === 'string') {
    if (
      /^(asset|tpl|pl|sch|scr|grp|fp|sub|folder|user|audit|pi|panic|game|brand|touch|zone|pbs|stream|pos|dj|djh|vtj)-b$/.test(
        value,
      )
    ) {
      return value;
    }
    if (value.includes('SECRET_ACTION_B')) return 'audit-b';
    return null;
  }
  if (typeof value !== 'object') return null;
  if (seen.has(value)) return null;
  seen.add(value);
  for (const v of Object.values(value as Record<string, unknown>)) {
    const hit = containsForeignId(v, seen);
    if (hit) return hit;
  }
  return null;
}

/**
 * THE ONE CONTROLLER THAT IS CROSS-TENANT ON PURPOSE.
 *
 * `/api/v1/super` exists to look ACROSS tenants — that is the product: the
 * owner applies a license, comps a seat, and sees fleet health for every
 * tenant at once. A matrix row would therefore be backwards; asserting "cannot
 * reach another tenant" would fail by design, and adding it with an inverted
 * expectation would quietly turn this file into a place where "cross-tenant is
 * fine" is a thing tests say.
 *
 * So the assertion is the one that actually protects it: the ONLY thing
 * standing between this surface and any other role is the class-level role
 * gate. It is asserted here rather than left to a code review.
 */
describe('SEC-009 — the deliberately cross-tenant surface is SUPER_ADMIN-gated', () => {
  it('/super is guarded, and only SUPER_ADMIN is allowed', () => {
    const roles: AppRole[] | undefined = Reflect.getMetadata(ROLES_KEY, SuperLicenseController);
    expect(roles).toBeDefined();
    expect(roles).toEqual([AppRole.SUPER_ADMIN]);

    // A @RequireRoles with no guard behind it is decoration. Both must be on
    // the class — that is what makes the metadata above load-bearing.
    const guards = Reflect.getMetadata('__guards__', SuperLicenseController) as
      | Array<{ name?: string }>
      | undefined;
    expect((guards ?? []).map((g) => g?.name)).toEqual(
      expect.arrayContaining(['JwtAuthGuard', 'RbacGuard']),
    );
  });

  it('no per-route decorator re-opens it to a lesser role', () => {
    // A class-level gate is only as good as the routes under it: a method-level
    // @RequireRoles OVERRIDES the class one in Nest's metadata lookup, so a
    // single route that lists DISTRICT_ADMIN would hand that role every
    // tenant's licensing surface without touching the class decorator above.
    const proto = SuperLicenseController.prototype as any;
    for (const name of Object.getOwnPropertyNames(proto)) {
      if (name === 'constructor' || typeof proto[name] !== 'function') continue;
      const roles: AppRole[] | undefined = Reflect.getMetadata(ROLES_KEY, proto[name]);
      if (roles === undefined) continue; // inherits the class gate — correct
      expect({ [name]: roles }).toEqual({ [name]: [AppRole.SUPER_ADMIN] });
    }
  });
});

describe('SEC-009 — two-tenant × every-role isolation matrix', () => {
  for (const c of MATRIX) {
    for (const role of ALL_ROLES) {
      it(`${role} of tenant A cannot ${c.name}`, async () => {
        const prisma = makeTwoTenantPrisma(dataset());
        const service: any = {
          client: prisma.client,
          ensurePlaylistMetadataColumns: async () => undefined,
        };
        const controller = c.build(service);
        const req: any = { ...actor(role), headers: {}, ip: '127.0.0.1' };

        let result: unknown;
        let threw = false;
        try {
          result = await c.invoke(controller, req);
        } catch (err: any) {
          threw = true;
          // A thrown UnsupportedWhereError means the double could not model the
          // query — that is a gap in the harness, never a pass.
          expect(err?.constructor?.name).not.toBe('UnsupportedWhereError');
        }

        const foreign = prisma.foreignTouches(HOME);

        // 1. A WRITE that landed on a foreign row is a breach, always.
        expect(
          foreign.filter((t) => t.isWrite).map((t) => `${t.model}.${t.method}(${t.rowId})`),
        ).toEqual([]);

        // 2. A READ of a foreign row is a leak unless this route declares that
        //    the read IS how it discovers it must refuse.
        const allowed = new Set(c.resolverReads ?? []);
        expect(
          foreign
            .filter((t) => !t.isWrite && !allowed.has(t.model))
            .map((t) => `${t.model}.${t.method}(${t.rowId})`),
        ).toEqual([]);

        // 3. Nothing belonging to tenant B may appear in the response — for a
        //    list route that means the foreign row is absent, not that the list
        //    is empty (the caller's own rows are supposed to be there).
        if (!threw) {
          expect(containsForeignId(c.leakScan ? c.leakScan(result) : result)).toBeNull();
        }
      });
    }

    it(`route metadata for "${c.name}" keeps RESTRICTED_VIEWER out of writes`, () => {
      const handler = (c.controller as any).prototype[c.handler];
      expect(typeof handler).toBe('function');
      const roles: AppRole[] | undefined = Reflect.getMetadata(ROLES_KEY, handler);
      if (c.op === 'write' || c.op === 'delete') {
        // Every mutating route in the matrix must declare its allowed roles and
        // must not hand a read-only viewer a write.
        expect(roles).toBeDefined();
        expect(roles).not.toContain(AppRole.RESTRICTED_VIEWER);
      }
    });
  }

  // ───────────────────────────────────────────────────────────────────────
  // COVERAGE GUARD — the table above must keep up with the codebase.
  // ───────────────────────────────────────────────────────────────────────

  /**
   * Controllers that touch a tenant-owned model but are deliberately not in the
   * matrix. Every entry needs a REASON, and "we didn't get to it" is a valid
   * one as long as it is written down and dated — silence is what SEC-009 was
   * about.
   */
  const DOCUMENTED_GAPS: Record<string, string> = {
    // ── CLOSED 2026-09-05. `screens.controller.ts` and `sports.controller.ts`
    //    were the last two "owned by a sibling agent" entries; both now have
    //    real rows in the matrix above and neither has a baseline entry left.
    //    What remains here is only what a two-tenant OPERATOR matrix cannot
    //    express, and each says why.
    'sports-board.controller.ts': 'PUBLIC board surface — a fan, an OBS source and an HDMI board all read it with no session, so there is no caller tenant to cross. Its one credential mint (beacon-capability) IS covered: signed-capability-tenant-scope.spec.ts.',
    'proxy.controller.ts': 'The renderer/SSRF surface owns no tenant-owned row; its capability mint is covered by signed-capability-tenant-scope.spec.ts + proxy/*.spec.ts.',
    'passkey.controller.ts': '2026-09-21: there is no caller-supplied tenant or user id anywhere in it. The five signed-in routes act on the JWT principal\'s OWN rows — every passkey query is `{ ..., userId: <principal> }`, including the two that take a passkey `:id` (rename, remove), where ownership is IN the WHERE clause so there is no check-then-write window; cross-user rename AND delete both answer 404 in auth/passkey.controller.spec.ts. The six public routes derive the user from a signed mfaToken or from the unique credential id of a verified WebAuthn assertion, then run the same loginEligibility gate as password login (auth/passkey.login.spec.ts). 2026-09-21 added the last two of those six — the forced-enrollment pair /mfa/required/passkey/{options,verify}; their loader `requiredEnrollmentUser` takes the user id ONLY from the verified mfaToken\'s `sub`, reads the tenant off that row, and refuses anything the shared assertEnrollmentRequired + loginEligibility gates reject (auth/passkey.required-enrollment.spec.ts). The tenant is always read off the resolved user row, never supplied.',
    'mfa.controller.ts': 'SEC-009 2026-09-04: auth/** owned by a sibling agent this pass; MFA acts on the caller\'s OWN user row.',
    'account-admin.controller.ts': '2026-10-10 (change email, setup links): every per-account route resolves its target through users/manageable-target.ts — the SAME loadManageableTarget gate as the users lifecycle routes (tenant subtree, strictly-below rank, scope miss answers 404) — after the actor\'s own password step-up; the list/bulk routes are confined to manageableTenantIds (the caller\'s tenant + its direct children) and rank-filtered. Its own two-tenant suite: users/account-admin.controller.spec.ts (an org admin gets 404 for another organisation\'s user on change-email AND setup-link, nothing written; super admin crosses; peer / self refused; the bulk export never includes another organisation\'s account).',
    'verify-email.controller.ts': '2026-10-11 (self-signup email verification): both routes act ONLY on the authenticated principal\'s own row (`req.user.id` self-lookup / self-update) and its own code rows (a challenge hash that binds that id); no id is ever read from the request. Its own suite: auth/verify-email.spec.ts.',
    'user-access.controller.ts': '2026-10-11 (user scoping — Settings > People > Locations & screens): both routes resolve the person through users/manageable-target.ts (the same loadManageableTarget gate as every People action: tenant subtree, strictly-below rank, a scope miss answers 404); location ids must be live locations of the PERSON\'s organisation, screen / group ids must belong to the named location, and only an org admin may change locations. Its own suite: user-scope/user-access.controller.spec.ts (another organisation\'s person 404s, a foreign location / screen / group is refused with nothing written, support access enforced). The gate it feeds is proven by tenant-isolation/user-scope-matrix.spec.ts.',
    'account-setup-link.controller.ts': '2026-10-10: pre-session public doors with no caller tenant at all — the account is resolved ONLY from the row found by sha256 of a 256-bit single-use token, and the user read is constrained to that row\'s own (userId, tenantId). Covered by auth/account-setup-link.controller.spec.ts (unknown / malformed / expired / replaced / used tokens refused, single use under a race).',
    'mfa-email-code.controller.ts': '2026-10-05: there is no caller-supplied tenant or user id anywhere in it, and no session — both routes are pre-session second-step doors. /send takes the user id ONLY from the `sub` of a verified partial mfaToken (signature, pinned algorithms, `purpose: mfa_challenge`); /verify resolves the user ONLY from the code row found by sha256 of a 256-bit single-use handle that /send returned. Every mfa_email_codes query is keyed by that principal (`userId`), the per-IP hash, or the row\'s own id; the tenant for the AuditLog row is read off the resolved user, never supplied. Covered by auth/mfa-email-code.controller.spec.ts (forged / session / expired tokens refused, a made-up handle refused, disabled / archived-tenant accounts refused).',
    'auth.controller.ts': 'SEC-009 2026-09-04: auth/** owned by a sibling agent this pass; covered by auth/*.spec.ts.',
    'session.controller.ts': 'SEC-010 2026-09-05: there is no CALLER tenant to cross. /issue acts on the bearer\'s OWN user row; /refresh and /revoke are authenticated by an opaque refresh token whose row NAMES the user, and every field returned is read from that user\'s live row (the tenant is derived, never supplied). Rotation + reuse detection are covered by session-refresh.service.spec.ts.',
    'telemetry.controller.ts': 'SEC-009 2026-09-04: device telemetry ingest owned by a sibling agent this pass; no caller tenant.',

    // ── No caller tenant to cross: the principal is a device credential, a
    //    pairing code, a webhook secret or an unauthenticated public request,
    //    so the tenant is DERIVED from the row rather than compared against one.
    'gpio.controller.ts': 'Device token proves the screen; admin path 404s on tenant mismatch. See the ten-ok invariants at both call sites.',
    'notifications.controller.ts': 'Unauthenticated kiosk help button — the screen row IS the tenant resolver; silent ok for unknown screens.',
    'player-logs.controller.ts': 'Device-authenticated ingest. Cross-tenant cases live in player-logs.controller.spec.ts.',
    'player-ota.controller.ts': 'Unauthenticated fingerprint-keyed update check; writes only that screen\'s own OTA flag.',
    'devices.controller.ts': 'Pairing-code exchange only — the caller has no tenant yet; covered by devices/*.spec.ts.',
    'sign-in-options.controller.ts': '2026-10-04: PRE-SESSION AND CROSS-TENANT BY DESIGN — the identifier-first sign-in lookup. Nobody has signed in yet, so there is no caller tenant to cross. Its SSO query reads ENABLED, domain-verified TenantSSOConfig rows of non-archived tenants by allowedEmailDomain and selects only provider, issuer host and the tenant slug — no secret — and when more than one organization claims the domain it answers "no single sign-on" rather than pick one. 2026-12-15 (owner decision): it also answers ONE account bit, `passkey` — the address belongs to an account the passkey sign-in would admit and that holds a passkey — from one user read by the globally unique email that selects only the eligibility columns and a passkey count, the same query for every address; nothing about any tenant is returned. Covered by sso/sign-in-options.controller.spec.ts: identical SSO query for any two addresses at a domain, the same bytes for every "no", the same user query shape for a known and an unknown address, every other Prisma model throws in the fixture, the response key set is pinned, and SIGN_IN_PASSKEY_LOOKUP_DISABLED removes the field and the read.',
    'sse.controller.ts': 'Device/JWT stream auth; re-verifies the screen->tenant binding on connect (see realtime specs).',
    'display.controller.ts': 'Device-facing display manifest surface; covered by the display + manifest specs.',
    'display-schedules.controller.ts': 'Device-facing schedule surface; covered by the display + schedule-publish specs.',

    // ── Have their own dedicated cross-tenant suites already.
    'emergency.controller.ts': 'Dedicated suites: emergency.controller.spec.ts + emergency.device-scope.spec.ts.',
    'screen-emergency.controller.ts': 'Dedicated suite: emergency.device-scope.spec.ts.',
    'tenants.controller.ts': 'Dedicated suites: tenants.controller.spec.ts + usb-ingest-authz.spec.ts.',
    'users.controller.ts': 'Dedicated suites: users.controller.lifecycle.spec.ts (demote / disable / delete) and users.controller.mfa-reset.spec.ts (2026-09-21 — POST :id/mfa/reset carries its own two-tenant x every-role matrix, because its scope miss answers 404 rather than 403 and a generic row would assert the wrong code).',
    'usb-export.controller.ts': 'Streams a ZIP to an express Response; asserted by usb-export.behavior.spec.ts (now including the tenant-scoped hash self-heal).',
    'billing.controller.ts':
      'SESSION-SCOPED, NO FOREIGN ID ACCEPTED (2026-10-11 trial → paid). Every read/write is keyed on req.user.tenantId (License by tenantId, seats, checkout) or req.user.id (the checkout email pre-fill) — no route takes a tenant, license or user id from the path or body, so a two-tenant matrix row would have nothing to aim. Covered by billing.controller.trial.spec.ts (session tenant used, invoice/PO/comp refused) and billing.controller.ai-packs.spec.ts ("never one named in the body").',
    'bugs.controller.ts': 'Bug.tenantId is NULLABLE by design (SUPER_ADMIN triage of orphaned reports), so a two-tenant fixture models it wrongly; covered by the bugs specs.',

    // ── The 2026-09-04 dated TODOs. Analytics, branding, sample-data and
    //    ai-key are GONE from this list — they have real rows above. What is
    //    left is what a two-tenant OPERATOR matrix genuinely cannot express,
    //    and each entry says which assertion covers it instead.
    'super-license.controller.ts':
      'CROSS-TENANT BY DESIGN (the owner\'s /super console). A matrix row would assert the opposite of the product. Covered instead by the "deliberately cross-tenant surface is SUPER_ADMIN-gated" describe in this file — class gate + guards + no per-route decorator that re-opens it to a lesser role.',
    'screen-pin.controller.ts':
      'NO FOREIGN ID TO AIM AT (2026-11-09). All three routes are `api/v1/tenants/me/screen-pin`: the tenant comes from the session (`req.user.tenantId`) and never from the request, and every query is keyed by it. The two-tenant proof ("touches only the caller\'s tenant") and the role gates (writes SUPER/DISTRICT only) are asserted in screens/screen-pin.spec.ts.',
    'panic-device.controller.ts':
      'NO CALLER TENANT TO CROSS (2026-11-14, panic phones). The principal is the presented 256-bit credential, found by its unique sha256; the person and the organisation are read off THAT row and the person\'s LIVE row must still be in the row\'s own tenant (else refused and revoked). `enroll` acts only on the JWT principal\'s own row and refuses a switched-workspace session. The trigger/targets/active it serves run the emergency controller\'s own handlers with a principal confined to the phone\'s tenant (resolveScopeTenant enforces the rest — emergency.targeting.spec.ts). Covered by emergency/panic-device/panic-device.controller.spec.ts (tenant change refused + revoked, the principal handed to the emergency controller is the phone\'s tenant) and panic-device.scope.spec.ts.',
    'panic-device-admin.controller.ts':
      'HAS ITS OWN TWO-TENANT × EVERY-ROLE SUITE (2026-11-14): emergency/panic-device/panic-device-admin.controller.spec.ts. Same reason as users.controller: the person is resolved through users/manageable-target.ts, where SUPER_ADMIN crosses organisations by design (under a support grant) and a scope miss answers 404, so a generic row would assert the wrong thing for SUPER_ADMIN. Every non-SUPER role of tenant A is refused for tenant B\'s person and touches none of B\'s phones; a foreign phone id under one\'s own person\'s URL is 404; every phone query carries the person AND the tenant.',
    'synthetic-drill-approval.controller.ts':
      'NO FOREIGN ID TO AIM AT (2026-11-10). The three `api/v1/super/emergency-drill` routes are SUPER_ADMIN only and take no tenant, screen or approval id from the request — the only input is an optional start time, and an unknown field is a 400. The organisations written to are derived on the server from the operator-set bench list (EMERGENCY_DRILL_SCREENS), each kept only when its organisation root reads internal; the approver row is read by the session\'s own id + tenant. Role gate, the strict body, internal-only screens and the audit rows are asserted in emergency/drill/synthetic-drill-approval.controller.spec.ts.',
    'import-jobs.controller.ts':
      'PARTLY COVERED BY REAL ROWS ABOVE (getJob, commit). What is left is `prepare`, a multipart upload whose tenant comes from the session and never from the request — there is no foreign id to aim at it, and a stubbed file would prove nothing about the query. The 2026-09-05 TODO on the old imports.controller.ts is retired: that controller is gone.',
  };

  it('every controller that touches a tenant-owned model is in the matrix or documented', () => {
    const SRC = path.resolve(__dirname, '..');
    const SCHEMA = path.resolve(__dirname, '../../../../packages/database/prisma/schema.prisma');
    const schema = fs.readFileSync(SCHEMA, 'utf8');
    const tenantModels = new Set<string>();
    const modelRe = /model\s+([A-Za-z0-9_]+)\s*\{([\s\S]*?)\n\}/g;
    let m: RegExpExecArray | null;
    while ((m = modelRe.exec(schema)) !== null) {
      if (/\btenantId\b/.test(m[2])) tenantModels.add(m[1][0].toLowerCase() + m[1].slice(1));
    }
    expect(tenantModels.size).toBeGreaterThan(10);

    const controllers: string[] = [];
    (function walk(dir: string) {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const abs = path.join(dir, e.name);
        if (e.isDirectory()) {
          if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
          walk(abs);
        } else if (e.name.endsWith('.controller.ts')) {
          controllers.push(abs);
        }
      }
    })(SRC);
    expect(controllers.length).toBeGreaterThan(20);

    const covered = new Set(MATRIX.map((c) => (c.controller as any).name));
    const uncovered: string[] = [];
    for (const abs of controllers) {
      const base = path.basename(abs);
      const text = fs.readFileSync(abs, 'utf8');
      // Does it reach for a tenant-owned model at all?
      const touchesTenantModel = [...tenantModels].some((model) =>
        new RegExp(`\\.${model}\\.(findUnique|findFirst|findMany|update|updateMany|delete|deleteMany|upsert|create)\\b`).test(text),
      );
      if (!touchesTenantModel) continue;
      const classNames = [...text.matchAll(/export class ([A-Za-z0-9_]+)/g)].map((x) => x[1]);
      if (classNames.some((n) => covered.has(n))) continue;
      if (base in DOCUMENTED_GAPS) continue;
      uncovered.push(base);
    }

    expect(
      uncovered.sort(),
      // Jest prints the array; the message lives here so the failure explains itself.
    ).toEqual([]);
  });

  it('every documented gap names a real controller file', () => {
    const SRC = path.resolve(__dirname, '..');
    const found = new Set<string>();
    (function walk(dir: string) {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const abs = path.join(dir, e.name);
        if (e.isDirectory()) {
          if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
          walk(abs);
        } else if (e.name.endsWith('.controller.ts')) {
          found.add(e.name);
        }
      }
    })(SRC);
    const stale = Object.keys(DOCUMENTED_GAPS).filter((f) => !found.has(f));
    expect(stale).toEqual([]);
  });
});
