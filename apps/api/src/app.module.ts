import { Module, NestModule, MiddlewareConsumer } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { ScreensController } from './screens/screens.controller';
import { DevicesController } from './devices/devices.controller';
import { PanicContentController } from './panic-content/panic-content.controller';
import { EmergencyController } from './emergency/emergency.controller';
import { ScreenEmergencyController } from './emergency/screen-emergency.controller';
import { EmergencyReadinessController } from './emergency/emergency-readiness.controller';
import { EmergencyReadinessService } from './emergency/emergency-readiness.service';
// 2026-11-01 — the synthetic emergency drill (emergency/drill/): an in-process,
// leader-leased timer that drills listed bench screens of INTERNAL organisations
// through the controller's own trigger / all-clear. Off unless
// EMERGENCY_DRILL_SCREENS is set; EMERGENCY_DRILL_CRON_DISABLED=1 beats everything.
import { SyntheticDrillRunner } from './emergency/drill/synthetic-drill.runner';
import { SyntheticDrillApprovalController } from './emergency/drill/synthetic-drill-approval.controller';
// 2026-11-14 — panic phones: a revocable credential that can only send an
// emergency and read the panic page. Kill switch PANIC_DEVICE_DISABLED.
import { PanicDeviceController } from './emergency/panic-device/panic-device.controller';
import { PanicDeviceAdminController } from './emergency/panic-device/panic-device-admin.controller';
import { PanicDeviceService } from './emergency/panic-device/panic-device.service';
import { PanicRateLimiter } from './emergency/panic-device/panic-rate-limit';
import { StatsController } from './stats/stats.controller';
import { AuditController } from './audit/audit.controller';
import { UsersController } from './users/users.controller';
import { AccountAdminController } from './users/account-admin.controller';
import { PlaylistsController } from './playlists/playlists.controller';
import { PlaylistDistributionService } from './playlists/playlist-distribution.service';
import { ScreenGroupsController } from './screen-groups/screen-groups.controller';
import { SchedulesController } from './schedules/schedules.controller';
import { AssetsController } from './assets/assets.controller';
import { AssetFilesController } from './assets/asset-files.controller';
import { AssetArchivesController } from './assets/asset-archives.controller';
import { AssetArchivesService } from './assets/asset-archives.service';
import { TemplatesController } from './templates/templates.controller';
import { TenantsController } from './tenants/tenants.controller';
import { ScreenPinController } from './tenants/screen-pin.controller';
import { ProxyController } from './proxy/proxy.controller';
import { RendererService } from './proxy/renderer.service';
import { HealthController } from './health/health.controller';
import { IntegrationsHealthController } from './health/integrations-health.controller';
import { BootReadinessService } from './health/boot-readiness.service';
import { GeocodingController } from './geocoding/geocoding.controller';
import { GeocodingService } from './geocoding/geocoding.service';
import { FloorPlansController } from './floor-plans/floor-plans.controller';
// 2026-05-27 — read-only player-hardware catalog endpoint
// (GET /api/v1/hardware/catalog). Backs the dashboard's per-screen
// Hardware panel; source of truth is packages/api-types/src/hardware-models.ts.
import { HardwareController } from './hardware/hardware.controller';
import { PrismaModule } from './prisma/prisma.module';
import { AuthModule } from './auth/auth.module';
import { RealtimeModule } from './realtime/realtime.module';
import { FeatureFlagsModule } from './feature-flags/feature-flags.module';
import { SsoModule } from './sso/sso.module';
import { OnboardingModule } from './onboarding/onboarding.module';
import { EmailModule } from './email/email.module';
import { NotificationsModule } from './notifications/notifications.module';
import { SubmissionsController } from './submissions/submissions.controller';
import { LicenseModule } from './license/license.module';
// Task #60 — SUPER_ADMIN-only, manually-triggered lat/lng back-fill for
// legacy Tenant rows (address set, coords null). Not a cron; not auto-run.
import { GeocodeBackfillModule } from './geocode-backfill/geocode-backfill.module';
// 2026-09-02 (efficiency program P0-1) — the ONE routine player report.
// Collapses the native + web status heartbeats, /cache-status and
// /render-proof into a single device-authenticated POST per screen per
// minute. The routes it replaces stay mounted for older APKs/bundles.
import { TelemetryModule } from './telemetry/telemetry.module';
// 2026-05-25 Developer area: tenant REST API tokens + outbound webhooks.
import { ApiKeysModule } from './api-keys/api-keys.module';
import { WebhooksModule } from './webhooks/webhooks.module';
import { BrandingModule } from './branding/branding.module';
import { DataSourceModule } from './data-source/data-source.module';
// 2026-07-01 — Launch Sprint FEEDS domain: real RSS/Atom + ICS backend for
// the RSS_FEED / CALENDAR widgets (see feeds.module.ts doc for auth model).
import { FeedsModule } from './feeds/feeds.module';
import { UsbExportModule } from './usb-export/usb-export.module';
import { PlayerOtaModule } from './player-ota/player-ota.module';
// 2026-10-18 — private field-build windows armed from /super/field-builds
// (replaces editing the PLAYER_APK_FIELD_* variables; they stay the fallback).
import { FieldBuildsModule } from './field-builds/field-builds.module';
import { PlayerLogsModule } from './player-logs/player-logs.module';
import { FitnessModule } from './fitness/fitness.module';
// 2026-05-16 — Sprint 13 VenueOS Sports: the Sport Engine.
import { SportsModule } from './sports/sports.module';
// 2026-05-03 — Sprint 8c streaming integrations.
import { StreamingModule } from './streaming/streaming.module';
// 2026-05-03 — Sprint 8c billing (Stripe Checkout scaffolding).
import { BillingModule } from './billing/billing.module';
import { CustomersModule } from './customers/customers.module';
import { SupportAccessModule } from './support-access/support-access.module';
import { UserScopeModule } from './user-scope/user-scope.module';
// 2026-05-03 — Sprint 8d POS catalog sync framework.
import { PosModule } from './pos/pos.module';
// 2026-05-03 — Sprint 8d ad-network monetization framework.
import { AdsModule } from './ads/ads.module';
// 2026-05-03 — Sample-data test harness for integration smoke tests.
import { SampleDataModule } from './sample-data/sample-data.module';
// 2026-05-03 — Canva / Slides / PowerPoint design-import pipeline.
import { ImportsModule } from './imports/imports.module';
import { RasterModule } from './imports/raster/raster.module';
import { PdfPagesService } from './storage/pdf-pages/pdf-pages.service';
// 2026-05-03 — Claude-backed AI content generation.
import { AiModule } from './ai/ai.module';
// 2026-09-23 — AI Designer background generation jobs: the service behind TemplatesController's
// generate-designer/jobs endpoints + the in-process worker that runs them on every replica.
import { DesignerJobsModule } from './templates/designer-jobs/designer-jobs.module';
// 2026-05-26 — venue background music: SomaFM / NPR-by-geo / NTS /
// custom Icecast/HLS stream + Apple-for-Business + Spotify-for-Business
// placeholders. Backs the MusicPlayerWidget.
import { MusicModule } from './music/music.module';
// 2026-05-26 — AI Integration Concierge: scrape an operator's URL or
// take a free-text description, classify, return ranked provider
// candidates (POS, music, streaming, calendar, etc.). See docs/product/CONCIERGE.md
// "AI Integration Concierge — vision" section.
import { IntegrationsModule } from './integrations/integrations.module';
// Clever roster sync — defined since Sprint 2, never registered here until
// 2026-09-02: every /api/v1/integrations/clever/* route answered 'Cannot GET'
// while the dashboard offered the integration. Env-gated inside (CLEVER_*),
// cron self-disables when unconfigured.
import { CleverModule } from './integrations/clever/clever.module';
// Google Reviews (2026-09-12) — Places API (New) reader behind the
// GOOGLE_REVIEWS widget. Env-gated inside (GOOGLE_MAPS_API_KEY, the same
// server-only key the geocode proxy uses): with no key every route answers
// `{ enabled: false }` with a 200, so an unconfigured deploy is unaffected.
import { GoogleReviewsModule } from './integrations/google-reviews/google-reviews.module';
// 2026-09-12 — Instagram + Facebook Page. Same dormant-until-configured
// posture as Clever and Stripe: with no INSTAGRAM_APP_ID / META_APP_ID the
// module loads, /status says so, and the cron self-disables.
import { SocialModule } from './integrations/social/social.module';
import { AnalyticsModule } from './analytics/analytics.module';
// 2026-11-09 — device play log (ingest, read + CSV, retention).
import { PlayLogModule } from './play-log/play-log.module';
// 2026-05-27 — Goodview EP6N GPIO IN/OUT controller + service.
// Exports GpioService so EmergencyController can auto-drive a wired
// status lamp on emergency trigger / all-clear.
import { GpioModule } from './screens/gpio.module';
// 2026-08-13 — display control: per-screen volume / brightness / blank /
// wake / reboot gated on the player's reported capability verdict, plus
// scheduled on-off windows that run ON DEVICE from the manifest, plus the
// platform vendor-recipe catalog. See display/display.module.ts.
import { DisplayModule } from './display/display.module';
import { ScheduledRebootModule } from './scheduled-reboot/scheduled-reboot.module';
import { DeviceSettingsModule } from './device-settings/device-settings.module';
import { ScreensBulkModule } from './screens/bulk/screens-bulk.module';
// 2026-10-18 — the interruption ledger (@Global ScreenEventsService + its
// leader-leased retention cron). See screens/events/screen-events.ts.
import { ScreenEventsModule } from './screens/events/screen-events.module';
// 2026-05-27 — One-click Bug Reporter. BugsController is registered
// in the `controllers` array below; BugsModule provides the
// enrichment + AI analyzer services that back it. See bugs/*.ts and
// packages/api-types/src/bugs.ts.
import { BugsModule } from './bugs/bugs.module';
import { BugsController } from './bugs/bugs.controller';
// 2026-05-30 — Real-time efficiency observability: per-route bytes/latency,
// slow-query logging, egress budget alerting, /super/efficiency endpoint.
import { EfficiencyModule } from './efficiency/efficiency.module';
import { KeyRotationModule } from './security/key-rotation.module';
// 2026-08-24 — Activation-funnel observability: derives signup -> board ->
// screen -> publish -> render-proof per tenant from existing rows, zero new
// instrumentation. /super/activation-funnel endpoint (SUPER_ADMIN only).
import { ActivationFunnelModule } from './activation-funnel/activation-funnel.module';
import { EfficiencyInterceptor } from './efficiency/efficiency.interceptor';
import { ScreenWedgeDetectorCron } from './screens/screen-wedge-detector.cron';
import { FleetPulseSamplerCron } from './screens/fleet-pulse.cron';
import { ScreenDiagnosticsController } from './screen-diagnostics/screen-diagnostics.controller';
import { ScreenDiagnosticsService } from './screen-diagnostics/screen-diagnostics.service';
import { ScreenDiagnosticsRetentionCron } from './screen-diagnostics/screen-diagnostics-retention.cron';
import { FleetPulseController } from './screens/fleet-pulse.controller';
import { ScreenAttentionController } from './notifications/screen-attention/screen-attention.controller';
import { ThrottlerModule } from '@nestjs/throttler';
import { RedisThrottlerStorage } from './realtime/redis-throttler-storage';
import { ClientIpThrottlerGuard } from './security/client-ip-throttler.guard';
import { RedisService } from './realtime/redis.service';
import { APP_FILTER, APP_GUARD, APP_PIPE, APP_INTERCEPTOR } from '@nestjs/core';
import { SanitizationPipe } from './security/sanitization.pipe';
import { RequestLogInterceptor } from './security/request-log.interceptor';
import { DeviceIdentityInterceptor } from './security/device-identity.interceptor';
import { AnomalyMiddleware } from './security/anomaly.middleware';
import { CsrfMiddleware } from './security/csrf.middleware';
import { CsrfController } from './security/csrf.controller';
import { WebsocketSignerService } from './security/websocket-signer.service';
import { AssetSanitizerService } from './security/asset-sanitizer.service';
import { SupabaseStorageService } from './storage/supabase-storage.service';
import { StorageWatchdogService } from './storage/storage-watchdog.service';
import { PlatformHealthMonitorService } from './health/platform-health-monitor.service';
import { MediaOptimizationService } from './storage/media-optimization.service';
import { VideoPosterService } from './storage/video-poster.service';
import { VideoProbeAutoHealCron } from './storage/video-probe-autoheal.cron';
import { VideoTranscodeService } from './storage/video-transcode/video-transcode.service';
import { MediaPublicationService } from './schedules/media-publication.service';
import { PlaybackGateService } from './schedules/playback-gate.service';
import { VideoTranscodePipeline } from './storage/video-transcode/video-transcode.pipeline';
import { VideoTranscodeWorker } from './storage/video-transcode/video-transcode.worker';
import { StorageQuotaService } from './assets/storage-quota.service';
import { UploadContentCheckService } from './assets/upload-content-check.service';
import { JwtAuthGuard } from './auth/jwt-auth.guard';
import { RbacGuard } from './auth/rbac.guard';
import { SentryModule } from '@sentry/nestjs/setup';
import { SentryGlobalFilter } from '@sentry/nestjs/setup';

@Module({
  imports: [
    SentryModule.forRoot(),
    PrismaModule,
    AuthModule,
    RealtimeModule,
    FeatureFlagsModule,
    SsoModule,
    EmailModule,
    OnboardingModule,
    NotificationsModule,
    LicenseModule,
    GeocodeBackfillModule,
    TelemetryModule,
    ApiKeysModule,
    WebhooksModule,
    BrandingModule,
    DataSourceModule,
    FeedsModule,
    UsbExportModule,
    PlayerOtaModule,
    FieldBuildsModule,
    PlayerLogsModule,
    FitnessModule,
    SportsModule,
    StreamingModule,
    BillingModule,
    // 2026-10-10 — customer management console (/super/customers), invoice
    // billing ledger, single-use owner links, and the suspended-org gate.
    CustomersModule,
    // 2026-10-11 — customer-approved, time-boxed support access; replaces
    // VenueOS's standing reach into customer organisations (@Global gate).
    SupportAccessModule,
    // 2026-10-11 — a person in more than one location, and limits to specific
    // screens / screen groups (@Global gate, user-scope.interceptor.ts).
    UserScopeModule,
    PosModule,
    AdsModule,
    SampleDataModule,
    ImportsModule,
    // 2026-10-05 — the SAME RasterModule instance ImportsModule uses (Nest shares a
    // static module), so PdfPagesService and the design import hold ONE
    // PdfRasterService and its one-browser-at-a-time slot.
    RasterModule,
    AiModule,
    DesignerJobsModule,
    MusicModule,
    IntegrationsModule,
    CleverModule,
    GoogleReviewsModule,
    SocialModule,
    AnalyticsModule,
    PlayLogModule,
    GpioModule,
    DisplayModule,
    // 2026-11-08 — opt-in scheduled restarts (kill switch SCHEDULED_REBOOTS_DISABLED).
    ScheduledRebootModule,
    DeviceSettingsModule,
    // 2026-10-11 — select-all / select-group Resync, Send update, power,
    // automatic updates (screens/bulk/screens-bulk.controller.ts).
    ScreensBulkModule,
    ScreenEventsModule,
    BugsModule,
    EfficiencyModule,
    // 2026-10-22 — secret-rotation windows (security/key-ring.ts): the leased
    // boot re-wrap of stored credential envelopes + the SUPER_ADMIN trigger.
    KeyRotationModule,
    ActivationFunnelModule,
    // 2026-05-06 — operator: kiosk wedged on "429 trying to
    // reconnect" right after fresh APK install. Cause: a fresh kiosk
    // boot fires a flurry of API hits in the first 60 s — manifest
    // poll (every 5 s × 12 = 12), screens/status heartbeat, ota-state
    // phase reports (5+), branding fetch, register handshake, plus
    // the WebView's /player page rehydrating playlists/templates.
    // Easily 80-150 requests/min during cold-boot. The old 100/min
    // global default 429'd the kiosk, the recovery probe ALSO 429'd,
    // and the screen was wedged.
    //
    // Bumping default to 600/min covers a worst-case cold-boot burst
    // by ~4× headroom. Per-endpoint @Throttle decorators (login,
    // register, ota-state, etc.) still impose tighter limits where
    // brute-force or abuse is the actual risk. Health endpoints are
    // explicitly @SkipThrottle()'d so the recovery probe is never
    // gated by ANY of these.
    // STORAGE IS REDIS-BACKED (RedisThrottlerStorage) — every @Throttle
    // limit (login brute-force 10/min, register 5/min, password-reset 3/hr,
    // invite 20/min, branding scrape, geocode, …) is now counted in ONE
    // SHARED Redis counter across every Railway replica (security P1,
    // 2026-06-26). Before this, storage was the default IN-MEMORY
    // ThrottlerStorageService, which is per-replica — so with multiple
    // replicas each kept its own bucket and no single bucket ever reached
    // the limit: the brute-force caps NEVER fired 429. RedisThrottlerStorage
    // reuses the EXISTING ioredis client (RedisService.publisher — no new
    // npm dep) and FAILS OPEN to an in-memory bucket when Redis is
    // unavailable, so the API still boots/serves with Redis down (CLAUDE.md
    // "Redis missing → API boots anyway") and a Redis blip never locks out
    // logins. The AI hourly cap remains separately Redis-backed
    // (ai/ai-hourly-cap.ts) — unaffected by this storage.
    //
    // forRootAsync so the storage can inject RedisService (provided +
    // exported @Global by RealtimeModule). Limits/TTLs are unchanged from
    // the previous forRoot config.
    ThrottlerModule.forRootAsync({
      inject: [RedisService],
      useFactory: (redis: RedisService) => ({
        throttlers: [{ ttl: 60000, limit: 600 }],
        storage: new RedisThrottlerStorage(redis),
      }),
    }),
  ],
  controllers: [
    FleetPulseController,
    // 2026-10-24 — `GET /screens/attention` (the dashboard's Screens down card).
    // A literal path under /screens: registered ahead of ScreensController.
    ScreenAttentionController,
    // 2026-11-08 — screen diagnostics (self-test, logs on demand, storage
    // health). Literal segments after `:id`; registered here so it shares
    // this module's single SupabaseStorageService and WebsocketSignerService.
    ScreenDiagnosticsController,
    AppController,
    ScreensController,
    DevicesController,
    PanicContentController,
    EmergencyController,
    ScreenEmergencyController,
    EmergencyReadinessController,
    SyntheticDrillApprovalController,
    PanicDeviceController,
    PanicDeviceAdminController,
    StatsController,
    AuditController,
    UsersController,
    // Change someone's email + one-time setup links (2026-10-10).
    AccountAdminController,
    PlaylistsController,
    ScreenGroupsController,
    SchedulesController,
    // Approving publishes, so it needs this module's MediaPublicationService
    // (submissions-wiring.spec.ts).
    SubmissionsController,
    AssetsController,
    AssetFilesController,
    AssetArchivesController,
    TemplatesController,
    TenantsController,
    ScreenPinController,
    ProxyController,
    HealthController,
    IntegrationsHealthController,
    FloorPlansController,
    HardwareController,
    CsrfController,
    BugsController,
    GeocodingController,
  ],
  providers: [
    AppService,
    // P0-7 #3 (2026-09-05) — the one-way boot latch behind
    // GET /api/v1/health/started, which railway.json now uses as its
    // healthcheckPath so a deploy does not switch traffic onto a cold pool.
    // See health/boot-readiness.service.ts for why it can never pod-thrash.
    BootReadinessService,
    EmergencyReadinessService,
    SyntheticDrillRunner,
    PanicDeviceService,
    PanicRateLimiter,
    GeocodingService,
    PlaylistDistributionService,
    WebsocketSignerService,
    // 2026-05-27 — Auto-recovery for the "alive but content-frozen"
    // failure mode (operator: "is that a bug? it should keep itself
    // alive right? i wont be infront of customer screens to do this
    // when somehting doesnt load"). Every 60s, finds screens whose
    // ping is fresh but lastCacheReportAt is >5min stale and fires
    // REFRESH_WEB. See the file header for the G43 incident root
    // cause + signal design.
    ScreenWedgeDetectorCron,
    FleetPulseSamplerCron,
    ScreenDiagnosticsService,
    ScreenDiagnosticsRetentionCron,
    AssetSanitizerService,
    SupabaseStorageService,
    AssetArchivesService,
    StorageWatchdogService,
    // 2026-08-05 — in-app infra self-monitoring (DB/Redis/WS-signer every
    // 5 min → PLATFORM_ALERT_EMAILS on transition). Replaces the external
    // scheduled-agent health sweep. See the file header for what it
    // deliberately does NOT cover (full-process-down = keep-warm workflow).
    PlatformHealthMonitorService,
    MediaOptimizationService,
    // 2026-09-11 — extracts a poster frame from an uploaded video so the asset
    // picker stops drawing blank grey tiles. Fire-and-forget by contract; see
    // video-poster.service.ts.
    VideoPosterService,
    // 2026-09-24 — grades every video that predates the upload probe: shortly
    // after boot and then hourly, the leader probes (and posters) a bounded
    // batch of rows with no current encode facts, so the "Playback on screens"
    // grade appears on the whole library without anyone running the CLI
    // backfill. See video-probe-autoheal.cron.ts.
    VideoProbeAutoHealCron,
    // 2026-09-23 — signage-profile video transcode (4K uploads). The service owns
    // the video_transcode_jobs table (AssetsController enqueues after every video
    // upload); the worker claims one job at a time per replica (SKIP LOCKED — see
    // the NO LEADER LEASE note in video-transcode.worker.ts) and the pipeline swaps
    // an asset to its optimized copy only when it is smaller and complete — and
    // then re-runs VideoPosterService on the copy, so the probe facts and the
    // poster describe the file screens actually download (2026-09-24). Registered
    // HERE, not in a module of its own, so they share this module's single
    // SupabaseStorageService (a second instance would re-run the bucket setup at boot).
    VideoTranscodeService,
    MediaPublicationService,
    // Video guarantee step 5 (2026-10-12): the publish-time video gate.
    PlaybackGateService,
    VideoTranscodePipeline,
    VideoTranscodeWorker,
    // 2026-09-24 — per-organisation storage allowance on the media-library upload
    // paths (assets/storage-quota.service.ts).
    StorageQuotaService,
    // 2026-10-05 — complete-upload reads the stored bytes before an Asset row
    // exists: a file that is not what its name says, or that a screen cannot
    // play (a truncated video, text named .jpg), is refused in plain words and
    // deleted; a check that cannot run accepts as before
    // (assets/upload-content-check.service.ts).
    UploadContentCheckService,
    // 2026-10-05 — a PDF's pages are rendered once, after its upload answers, into
    // screen-shaped pictures (storage/pdf-pages); the normal manifest hands
    // screens the pictures instead of the PDF, which Android players cannot draw.
    PdfPagesService,
    // Server-side URL renderer (Puppeteer + Alpine Chromium). Used by
    // ProxyController to handle JS-heavy / AJAX-loaded sites that the
    // legacy strip-scripts proxy can't render. See renderer.service.ts.
    RendererService,
    JwtAuthGuard,
    RbacGuard,
    {
      provide: APP_FILTER,
      useClass: SentryGlobalFilter,
    },
    {
      // ClientIpThrottlerGuard (not the stock ThrottlerGuard): derives a
      // STABLE per-client tracker from the leftmost X-Forwarded-For entry so
      // the per-IP brute-force caps actually accumulate behind Railway's
      // multi-hop proxy. See the guard file for the live root-cause (2026-07-07).
      provide: APP_GUARD,
      useClass: ClientIpThrottlerGuard,
    },
    {
      provide: APP_PIPE,
      useClass: SanitizationPipe,
    },
    {
      // SECURITY (DT-01/DT-03, 2026-08-03). Must run BEFORE any other
      // interceptor that reads `req.user`: it replaces a device
      // principal's tenant identity — which JwtAuthGuard copies verbatim
      // out of a 180-day token claim — with the LIVE Screen row, and
      // rejects a screen whose credential has been revoked. Without it,
      // an unpaired / re-homed / dumpstered screen keeps reading its
      // former tenant's live emergency traffic. No-op for every
      // non-device principal. See device-identity.interceptor.ts.
      provide: APP_INTERCEPTOR,
      useClass: DeviceIdentityInterceptor,
    },
    {
      // Operational stdout breadcrumb for mutating requests. NOT the
      // audit safeguard — the durable audit trail is the AuditLog table
      // written by each route's domain code (P0-4, 2026-05-28).
      provide: APP_INTERCEPTOR,
      useClass: RequestLogInterceptor,
    },
    {
      // Efficiency observability — records per-route bytes/latency and
      // asset egress for the /super/efficiency dashboard. Zero overhead
      // on the hot path (fire-and-forget Redis, in-memory ring only).
      provide: APP_INTERCEPTOR,
      useClass: EfficiencyInterceptor,
    },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    // CSRF must run before anomaly so blocked requests don't skew anomaly stats.
    consumer
      .apply(CsrfMiddleware, AnomalyMiddleware)
      .forRoutes('*');
  }
}
