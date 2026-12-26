'use client';
import { otaTargetVersion, isStaleOtaMessage } from './otaTargetVersion';
import { NativeDualVideo, reportNativeFallback } from './NativeDualVideo';
import { NativeSoloSlot } from './NativeSoloSlot';
import { decideFaceEngine, type FaceEngineDecision, type FaceYield } from './decideFaceEngine';
import { NATIVE_FIRST_PROTOCOL, nativeManifestTag, nativePresenting, reconcileFace, storeModeReadiness, type NativeIntentIdentity } from './nativeFirst';
import { NativeFirstFace, nativeFirstDecisionSignature } from './nativeFirstFace';
import { NativeTransientEnds } from './nativeEndReasons';
import { commitUnderTakeover, committedNativeVideo } from './nativeMediaCommit';
import { discoverNativeVideoProtocol } from './nativeVideoProtocolProbe';
import { NativeZoneVideo, nativeZoneTelemetryRows } from './NativeZoneVideo';
import { holeClipPath, nativeZoneEligible, nativeZoneItemFor, overlappedTemplateZoneIds, readNativeVideoItems, templateZoneConfigEligible, templateZoneFit, templateZoneLocalRect, zoneDegrees, zoneLayout, type NativeVideoItemsDescriptor, type Rect as NativeHoleRect } from './nativeZones';
import { nativeOrientationRequest, nativeSharedVideoEvidence, nativeVideoBlocked, nativeVideoBlockedNoted, nativeVideoFallbackLine, pickNativeVideo, readNativeSharedVideoDescriptor, readNativeVideoDescriptor, sharedVideoEligible, type NativeSharedVideoDescriptor, type NativeVideoDescriptor } from './nativeSharedVideo';

import { useTranslations } from 'next-intl';
import { useState, useEffect, useLayoutEffect, useCallback, useRef, useMemo, useSyncExternalStore, Component, Suspense, ReactNode } from 'react';
import { PlaylistVideoDeck } from './PlaylistVideoDeck';
import { DEFAULT_PLAYLIST_MEDIA_FIT, mediaFitClass, mediaFitStyle, playlistItemFit, playlistMediaFit, type MediaFit } from './mediaFit';
import { readPlayerStorageEstimate, requestPersistentStorage, storageEstimateText, type PlayerStorageEstimate } from './storageEstimate';
import { DIAGNOSTICS_WS_TYPE, onLiveManifestApplied, onPushedDiagnosticsRequest } from './screenDiagnostics';
import { fitSplashK } from './splashFit';
import { announceTouchBoardReset } from '@/lib/touch-board-reset';
// ⚠️ NOTHING in this file's STATIC import list may pull in the widget /
// template renderer world (`WidgetRenderer`, `variants-register`, the
// holiday/kiosk machinery). Registration + pairing are what a fresh device
// needs FIRST, and before P0-3 they waited behind 6.6 MB of renderer JS.
// The renderer now lives behind ONE dynamic import — see lazyRenderer.ts /
// rendererBundle.tsx — loaded after register succeeds and the first
// manifest is applied. Re-adding a static renderer import here silently
// puts the whole catalog back on the pairing path.
import { MonitorPlay, WifiOff, AlertTriangle, Loader2, Settings, CheckCircle2, HardDrive, Cpu, Server, Network, Play, Pause, Monitor, Info, Power, RefreshCw, Download, LogOut, Usb } from 'lucide-react';
import { KioskSplash, type LoadProgress, type SplashNetwork } from '@/components/player/KioskSplash';
import { useNetworkStatus, noteNetworkAnswer, noteNetworkNoAnswer } from './useNetworkStatus';
import type { NetworkStatus } from './networkStatus';
import { TouchOverlay, TouchNavOverlay } from '@/components/player/TouchOverlay';
// Sprint 5 SOS / TEXT_BROADCAST / MEDIA_ALERT renderer. Audit P0-3
// (2026-05-26) — the API persisted + signed + published these events
// but the player never mounted any consumer for them, so wall screens
// never displayed staff SOS, typed broadcasts, or media alerts. Now
// mounted at the bottom of the main return, self-polls /emergency/
// status when WS is unavailable, and accepts WS-pushed messages via
// the `message` prop.
import { EmergencyOverlay, type EmergencyMessageView } from '@/components/player/EmergencyOverlay';
import { useEmergencyFaceStage, readEmergencyFaceStage } from '@/components/player/useEmergencyFaceStage';
import { EmergencyFaceText } from '@/components/player/EmergencyFaceText';
import { pushedEmergencyFromPayload } from './pushedEmergencyMessage';
import { isWebRefreshable, normalizeWebRefreshMinutes, useWebRefreshEpoch, webRefreshKeySuffix } from './webRefresh';
// EMG-04 (2026-11-21): every pushed message held by its signed id; the glass
// shows the most severe, then the newest; a clear removes only its own id.
import {
  EMPTY_PUSHED_MESSAGES,
  addPushedMessage,
  addedPushedMessageIds,
  clearPushedMessage,
  emergencyMessageFromPollRow,
  pushedClearMessageId,
  reconcilePushedMessages,
  removedPushedMessageIds,
  shownPushedMessage,
  type PushClock,
  type PushedMessages,
} from './pushedMessages';
// FLT-09 (2026-11-21): the durable REFRESH_WEB waits while an alert is on the glass.
import { LS_REFRESH_ACK, refreshWaitsForAlert, runDurableRefresh, type DurableRefreshOutcome } from './durableRefresh';
import { decideEmergencySurface, drawnPushedMessage, isBannerEmergencyMessage, pendingTextHiddenBy, polledBannerShown, tenantAlertOnGlass } from './emergencySurface';
import { broadcastContentStyle, noteNativeBannerSupport, publishBroadcastLayout, type BroadcastLayout } from './broadcastLayout';
import { cachedManifestWouldClearLiveAlert, emergencyBoardStaysOnGlass, provisionalAlertSurvivesPreCommitManifest } from './emergencyInterlock';
import {
  USB_IMPORTED_AT_HEADER, USB_IMPORTED_EVENT, USB_PACKAGE_PATH, adoptUsbPackage, applyUsbOverlay, parseImportedAt, parseUsbPackage,
  readUsbMemo, usbOnlyManifest, usbOverlayActive, writeUsbMemo, type UsbOverlayState,
} from './usbPackage';
import { emergencyPaintIdentity, emergencyRenderHash } from './emergencyPaintProof';
import { useEmergencyPaintMonitor, type EmergencyPaintMonitorRefs } from './emergencyPaintMonitor';
// 2026-08-01 security wave — pure guard modules (no React/DOM) so each is
// unit-tested without mounting this page.
//   trustGuards — R-01: the `?api=` / localStorage API-root override is the
//     player's entire trust anchor (WS, SSE, manifest, reconcile). Validate it.
//   pushGate    — R-04/R-05: ONE signature+freshness+replay gate shared by the
//     WS and SSE consumers, and the TENANT_CHANGED addressing check.
import { resolveApiRoot, type ApiRootPolicy } from './trustGuards';
import { createDeviceTokenSession } from './deviceTokenSession';
import { createControlPlaneRequest } from './controlPlaneRequest';
import { freshDeviceIdentity } from './deviceIdentity';
import {
  gatewayApiRoot,
  initialApiOriginState,
  isNetworkClassFailure,
  onControlPlaneFailure,
  onControlPlaneSuccess,
  onDirectOriginProven,
  pushProvesDirect,
  readPersistedFallback,
  writePersistedFallback,
  type ApiOriginState,
} from './apiOrigin';
import { checkSensitivePush, isTenantChangeForThisScreen, rememberEventId } from './pushGate';
import { createStaleDropState, planStaleDropRecovery, relearnServerClockOffset } from './staleDropRecovery';
// 2026-08-30 — player reliability program (docs/research/2026-08-30-player-
// reliability-program/). Pure modules, unit-tested without mounting this page:
//   deviceCredential — proactive token renewal + controlled 401 recovery
//     decisions (the G43 credential-expiry deadlock killer);
//   manifestGate — single-flight + coalescing for every fetchContent trigger
//     (stale-response inversion is structurally impossible when reconciles
//     are serialized);
//   pairingLoop — a poll loop whose next tick is the default, so pairing
//     polling can never silently stop again;
//   wsAuthPolicy — WS failures reset on AUTH_OK, not TCP open, so repeated
//     AUTH_FAIL actually reaches the SSE/HTTP fallback ladder.
import { renewalDecision, mayAttemptRecovery, RECOVERY_ATTEMPT_COOLDOWN_MS } from './deviceCredential';
import { createManifestGate } from './manifestGate';
import { loneAppendBoard } from './appendBoard';
import { createPairingLoop } from './pairingLoop';
import { createWsAuthPolicy } from './wsAuthPolicy';
import { superviseWs, TICK_MS as WS_SUPERVISOR_TICK_MS } from './wsSupervisor';
import { onSseError } from './sseRecovery';
// 2026-08-30 deep audit D-1/F1 — serialized chains must bound every await
// ACROSS THE BODY READ, not just headers: a browser fetch has no timeout,
// and one hung socket (or a 200-then-stalled-body proxy) would otherwise
// wedge the manifest gate (including emergency polling), park credential
// recovery forever, or stop the pairing loop. See fetchTimeout.ts.
import { fetchJsonBounded, headersStatusOf, type BoundedJsonResult } from './fetchTimeout';
// 2026-08-30 deep audit D-2 — a stalled <video> fires no error and no ended;
// document rAF keeps painting, so the render proof stayed green on a frozen
// frame forever (1.1.6 audit P0-5). Pure detector + a page-level flag the
// proof signature consumes.
import { playbackSafety, decodedFrameCount, isOperatorRefresh, requestDiagnosticsUpload } from './playbackSafety';
import { otaCheckAnswered } from './otaAttempt';
// Never-interrupt (2026-10-10): every automatic reload asks this first. A
// person's refresh is always honoured; a SYSTEM refresh (wedge detector,
// rendition swap) is declined by a screen that can prove it is painting and
// fetching; a waiting web bundle is picked up only when nothing is on glass.
import { admitRefresh, pushRefreshOrigin, type LiveEvidence, type RefreshAdmission, type RefreshOrigin } from './refreshAdmission';
// Off-hours background update (2026-10-10): a newer bundle is PREPARED while
// content plays and APPLIED only in the screen's off-hours window, at an item
// boundary, under the last frame. Decisions: offHoursUpdate.ts; cover frame:
// updateCover.ts (+ the layout's inline first-paint script).
import {
  BOUNDARY_WAIT_CAP_MS,
  PREPARE_MAX_ATTEMPTS,
  UPDATE_COVER_KEY,
  UPDATE_EVIDENCE_KEY,
  UPDATE_TICK_MS,
  buildUpdateEvidence,
  convergenceHoldUntil as convergenceHoldUntilFn,
  decideUpdateApply,
  isBundleUpdateRecord,
  parseDisplayWindows,
  parseUpdateAppliedRecord,
  readPendingSince,
  resolveUpdateZone,
  type UpdateBoundary,
  type UpdateEvidenceReport,
  type UpdateWindowKind,
} from './offHoursUpdate';
import {
  clockEvidence,
  createClockRelearnState,
  finishClockRelearn,
  planClockRelearn,
  readUpdateClock,
  serverClockSample,
  type ServerClockSample,
} from './updateClock';
import { captureCoverFrame, removeUpdateCover, writeUpdateCover, reloadCoverRecord, BLACK_COVER_FRAME, type ReloadCoverReason } from './updateCover';
import {
  hasShownContentBefore,
  markContentShown,
  quietGlass,
  decideItemFailure,
  lastGoodRetryDelayMs,
  reconcileCachedKeys,
  IdentityVerdictGate,
} from './glassContinuity';
import { clearQuietBoot } from './quietBootInline';
import type { SoftWindow } from './softSchedule';
import { createDeviceDiagnosticsUploader, installDeviceDiagnosticsUploader } from './deviceDiagnostics';
import { createMediaStallDetector, setActiveMediaStalled, isActiveMediaStalled } from './mediaStallWatchdog';
// 2026-08-30 deep audit B-P0-1/2/3 — wrap-aware schedule windows + the
// window-edge signature that busts the 304 identity when a window opens or
// closes (windows are constants inside the ETag'd payload, so without this
// a verdict LATCHED: blank at boot-outside-window stayed blank all day).
// 2026-10-24 — every window is judged on the SCREEN's wall clock (the manifest
// `timeZone`, screenTimeZone.ts), falling back to the device's clock when no
// zone is known. `isItemWindowOpen` replaced two inline device-clock copies.
import { isItemWindowOpen, isWindowOpen, windowSignature } from './scheduleWindow';
// 2026-09-02 efficiency audit P0-2/P0-3 — the HTTP emergency backstop used to
// build a FULL manifest every 5-10 s (45.5 % of all production API traffic).
// It now polls a cheap revision token on the same cadence and reconciles only
// when that token moves; every failure mode of the poll resolves to the OLD
// full-fetch behaviour, so a broken revision endpoint cannot delay an alert.
// Pure decision table, unit-tested in __tests__/emergencyRev.test.ts.
import {
  classifyRevPoll,
  decideRevAction,
  revPollCadenceMs,
  reconcileCadenceMs,
  emergencyRevPath,
  alertFromRevEnvelope,
  alertFromOverridePush,
  overridePushPlaylistId,
  type RevAlertPayload,
  type RevPollOutcome,
} from './emergencyRev';
// 2026-09-01 — WHERE the "Re-pair required" chip may paint. Truth unchanged
// (the dashboard chip + every operator surface still say it, forever); only
// the PERMANENT placement over live public content is retired. Pure module.
import { shouldShowRepairChip, repairChipPaints, REPAIR_CHIP_BOOT_WINDOW_MS } from './repairChipPolicy';
import { ledCornerChipStyle } from './ledCornerChip';
import { restoreCodeAckDue, elementOnLitGlass } from './restoreCodeAck';
import {
  LED_FOLD_ATTR,
  foldFaceHeight,
  foldedCanvasHeight,
  parseCanvasFold,
  writeStoredCanvasFold,
} from './ledFold';
import { startFoldMirror, type FoldMirror } from './foldMirror';
import {
  NO_RESTORE_CODE_REQUEST,
  RESTORE_CODE_SHOW_MS,
  acknowledgeRestoreCodeRequest,
  foldRestoreCodeRequest,
  restoreCodeRequestOpen,
  shouldShowRequestedRestoreCode,
  type RestoreCodeRequestState,
} from './restoreCodeRequest';
import { shouldRefreshPairingCode } from './pairingCodeFreshness';
// 2026-08-25 — ONE definition of "which page bundle am I running", shared by
// the bundle-drift detector (which compares it) and the render-proof POST
// (which reports it to the dashboard). Two answers would be a new lie.
import { readOwnBundleSha, readOwnBundleId, normalizeBundleSha } from './bundleSha';
// 2026-09-02 (efficiency program P0-1) — the ONE routine report. Pure module
// (no React/DOM/network) so the cadence + "may this POST claim a paint?"
// arithmetic is unit-tested without mounting this 12k-line page. See
// telemetry.ts for why collapsing five timers into one is only safe because
// each fact kept its own evidence.
import {
  buildRenderBlock,
  buildTelemetryBody,
  cacheSourceRefused,
  downloadReportRefused,
  loopReportRefused,
  loopReportDue,
  mediaCapsRefused,
  updateReportRefused,
  softBlankRefused,
  playlistFallbackRefused,
  softBlankOnGlass,
  videoExtrasRefused,
  LOOP_REPORT_RETRY_MS,
  initialTelemetryDelayMs,
  nextTelemetryDelayMs,
  outcomeFromStatus,
  shouldPostEarly,
  type TelemetryCacheTier,
  type TelemetryMediaCaps,
  type TelemetryResponse,
  type TelemetrySyncReport,
} from './telemetry';
import { heartbeatState, reconnectKind, REFRESHING_REASON } from './statusCopy';
import { playLogShown, startPlayLog, type PlayLogHandle } from './playLog';
import { rememberVideoDigest, videoQualityTracker } from './videoQuality';
// The WebView's declared decode capability, once per boot (2026-10-11).
import { probeMediaCaps } from './mediaCapsProbe';
import { getServiceWorkerContainer, isServiceWorkerAvailable } from '../../lib/safe-service-worker';
// 2026-07-28 — frame-locked multi-screen sync (docs/research/2026-07-28-multiscreen-sync/).
// Pure modules (no React/DOM) so the math is unit-tested without mounting this page.
import { SyncClock } from './sync/syncClock';
import { resolveTimeline, advanceCounterTo, classifySyncFlip, videoTargetMs, type TimelinePosition } from './sync/syncTimeline';
import { createVideoServoState, servoDecide, servoSeekLanded } from './sync/videoServo';
import { RENDER_LEAD_MAX_MS, RENDER_LEAD_SEED_MS, nextRenderLead } from './sync/renderLead';
// Sprint 13 — scoreboard console bridge (CTS / Daktronics serial). Mounts
// when the manifest binds this screen to a game (K12-F32 — set up in the
// game's console, no URL), or on the legacy `?cts=1` kiosk URL; regular
// signage screens never see it. It reads the console over Web Serial or the
// APK's native serial bridge, decodes with the table for the game's sport,
// and POSTs each snapshot to the API. See packages/scoreboard-cts/README.md.
import { CtsBridge } from '@/components/player/CtsBridge';
// K12-F32 — a scoreboard console bound to a game through the manifest.
import {
  bridgeMountPlan,
  parseScoreboardConsoleBlock,
  sameConsoleBinding,
  type ManagedConsoleBinding,
} from './scoreboardConsole';
// P0-3 — the renderer graph, behind a dynamic import. `LazyPlayerZoneWidget`
// renders one zone (error boundary + WidgetPreview) and only ever appears
// inside the Suspense boundary around the zone list;
// `preloadPlayerRenderer()` warms the chunk once we know it will be needed.
import { LazyPlayerZoneWidget, preloadPlayerRenderer } from './lazyRenderer';
import { TemplateScaler } from './TemplateScaler';
import { templateBackground } from '@/lib/template-background';
import { resolveTemplateBrandColour, templateBrandVars } from '@/lib/template-brand';
import { TemplateSlide } from './TemplateSlide';
import { isTemplateSlideItem, templateSlideHeldByTouch, templateSlideIsTouch } from './templateSlideRules';
// 2026-10-24 — the screen's effective time zone (manifest `timeZone`): the
// default for every clock/date widget without its own zone and for the
// off-hours update window. Pure module; see its header for the three answers.
import {
  applyManifestTimeZone,
  deviceTimeZoneOf,
  readManifestTimeZone,
  readStoredTimeZone,
  withDefaultTimeZone,
  writeStoredTimeZone,
} from './screenTimeZone';
import { applyManifestBrandPalette } from './brandPalette';
import { useTaurusPolyfills } from '@/components/player/TaurusPolyfills';
import { resolveAssetUrl } from '@/lib/asset-cdn';
// Pure, zero-runtime-dependency module (its only import is `import type`),
// so a static import here costs the player bundle nothing — unlike the
// widget world, which stays behind `lazyRenderer`.
import { buildTextStyleRules, buildFieldOnlyStyleRules, textBoxRadius } from '@/components/widgets/text-style-contract';
import { AllAssetsFailedTracker } from '@/lib/all-assets-failed-tracker';
import { lookupKioskFrame } from '@/lib/kiosk-frame-registry';
import {
  registerOfflineCache,
  precachePlaylist,
  lookupCached,
  precacheAppShell,
  prepareShellForUpdate,
  armShellSwap,
  precacheEmergency,
  getCacheStatus,
  formatBytes,
  isSwSupported,
  type CacheStatus,
  type PlaylistCacheAsset,
} from './offline-cache';
import { PlaylistCacheRetryPolicy } from './playlistCacheRetryPolicy';
import { nativeYieldDelayMs } from './nativeYield';
import { downloadBarPercent, downloadProgressLabel, type DownloadPhase } from './downloadProgress';
import { clearOfflineManifests, readOfflineManifest, recordManifestPairing, saveManifest, type SavedManifest } from './offlineBoot';
// Readiness-gated playback (2026-09-26): a large file is never mounted or
// streamed before its native bytes are on disk — download the whole file,
// THEN play it. Pure module; the shapes are tested in mediaReadiness.test.ts.
import {
  countDistinctPlayable,
  decidePlaylistCommit,
  isLargeMedia,
  nextPlayableCounter,
  readyItemIds,
  resolveActiveCounter,
  resolveActiveSlot,
  type CacheDriveState,
  type ReadinessItem,
} from './mediaReadiness';
// Unplayable items (2026-10-05): a file this screen failed to load or decode —
// or a type it cannot show (audio) — is out of the rotation like a file still
// downloading. Pure module; the shapes are tested in unplayableMedia.test.ts.
import {
  UNPLAYABLE_RETRY_MS,
  UnplayableLedger,
  everyItemUnplayable,
  pickHeldSlide,
  playerCanShow,
  unplayableKey,
} from './unplayableMedia';
import {
  FALLBACK_EPISODE_STORE_KEY,
  FallbackDwell,
  PlaylistFallbackLedger,
  RecoveryProof,
  everyItemOut,
  fallbackDecisionLog,
  fallbackEligible,
  fallbackEpisodeLogLine,
  fallbackReport,
  nextFallbackEpisode,
  pickReplaceWinner,
  readStoredFallbackEpisode,
  storedFallbackEpisode,
  type FallbackCommitted,
  type FallbackEpisode,
  type FallbackKey,
} from './playlistFallback';
import { findSlideImage, isImageLoaded } from './slideLoaded';
import {
  markRefreshAckReported,
  readReportedRefreshAck,
  refreshAckDelayMs,
  refreshAckToReport,
} from './refreshAckReport';
import { itemContentSigInput } from './contentSig';
import { isTemplateBoard, persistStagedBoards, readPersistedStagedBoards, readStagedBoardsResponse, selectStagedBoard, stagedBoardImageUrls, type PushBoardFacts, type StagedBoards } from './emergencyBoards';
import { systemEmergencyBoardColor, systemEmergencyBoardText } from '@cms/api-types';
import { nativeWebsiteTarget, publishDisplayBlank } from './displayBlankSignal';
import { loopBoundaryTracker, NativeWrapDetector, type FrameMeta, type RvfcVideoElement } from './loopBoundary';
// Seamless file swaps under the same items (2026-10-12, video guarantee):
// a demotion to the 1080p copy, or "Try full quality again", never shows.
import { decideRenditionSwap, renditionSwapIds, swapFilesReady } from './renditionSwap';
import { ContinuousLoopVideo } from './ContinuousLoopVideo';
import { SeamlessLoopVideo } from './SeamlessLoopVideo';
import { pickLoopBackend } from './loopEligibility';
import { collapseIdenticalVideoCopies } from './collapseCopies';
import { bootCheck as loopGuardBootCheck, isBlocked as loopIsBlocked } from './loopGuard';
// 2026-10-26 — the player's OWN question dialog. Never the dashboard's
// `appConfirm` / `appAlert` here: that is a portal the remote cannot reach,
// the APK's Back never closed it, and it drew above the emergency overlay.
// `__tests__/remoteDialogWiring.test.ts` keeps it out of the player route.
import { remoteSurfaceStillUp, type RemoteDialogKind, type RemoteDialogOutcome } from './remoteConfirm';
import { RemoteDialog, REMOTE_DIALOG_COPY, useRemoteDialog } from './RemoteDialog';
// 2026-11-09 — screen PIN for the on-screen Unpair (unpairPin.ts).
import {
  blockedReasonFor,
  decideUnpairAnswer,
  readManifestUnpairDefaultOff,
  readManifestUnpairPin,
  readStoredUnpairDefaultOff,
  readStoredUnpairPin,
  requestServerUnpair,
  unpairMode,
  writeStoredUnpairDefaultOff,
  writeStoredUnpairPin,
  type UnpairBlockedReason,
} from './unpairPin';
import { UnpairPinPad, usePinPad } from './UnpairPinPad';
import { RemoteOptions } from './RemoteOptions';
import { nativeStoreDiscoveryAllowed } from './nativeStoreDiscovery';
// 2026-05-29 — Sentry crash reporting for the player / renderer. Sentry is
// initialized in src/instrumentation-client.ts (2026-11-23; the screen profile
// is in src/lib/sentry-client-options.ts) and is GATED on
// NEXT_PUBLIC_SENTRY_DSN: when the DSN env is unset, Sentry.init() never runs
// and captureException() is a harmless no-op — so wiring it here costs nothing
// on a deploy without Sentry. When the DSN IS set (free tier is plenty), a
// player renderer crash is reported with full stack + component trail so we
// can ship a fix without an operator hand-walking logcat.
import * as Sentry from '@sentry/nextjs';
// AND-002 — the ONLY sanctioned way to reach the Android APK. Prefers the
// origin-scoped `EduCmsNativeChannel` and falls back to the legacy
// `window.EduCmsNative` object. Never touch `window.EduCmsNative`
// directly from this file again; see nativeBridge.ts for why.
import {
  hasNativeBridge,
  nativeCall,
  nativeCallOr,
  nativeFire,
  nativeHas,
  fireUserUpdateCheck,
} from './nativeBridge';
// 2026-09-01 (GUQ/G65/TC22 field find) — the remote Back trap. The APK's Back
// handler walks WebView back-history BEFORE it tells this page anything, and
// every native reload leaves a cross-document entry behind; the trap keeps ONE
// same-document entry on top so every Back lands here. See backTrap.ts.
import { installBackTrapListener, armBackTrap, releaseBackTrap } from './backTrap';
// 2026-09-02 (P0-2, Android-9 Goodview) — the three facts the APK cannot
// observe for itself: client JS booted, a registration was attempted, and how
// that registration ended. No-ops in a browser and on any pre-1.1.13 APK.
import {
  reportClientBooted,
  reportRegisterAttempt,
  reportRegisterSuccess,
  reportRegisterFailure,
} from './bootDiagnostics';
// 2026-09-01 — LED poster canvas rule (NovaStar TB posters). See posterCanvas.ts.
import { derivePosterCanvas, isPosterClassUserAgent, offersLedResize } from './posterCanvas';
import { zoneBackgroundFillsBox } from '@/components/widgets/zone-background';
import { cssStringValue } from '@/components/template-builder/css-string-value';
import { StillThereNotice, TOUCH_NOTICE_SIZES, alertTakesScreen, useEndVisitOnAlert } from './touchVisitNotices';
import { PAGE_ROTATION_MS, nextRotationPage, reconcilePageNav, reconcileRequestedPage, resolveActivePage, rotationKey } from './pageRotation';
import { EMPTY_PAGE_NAV, PREVIOUS_PAGE, analyticsTargetFor, navigatePage, startPage, pointerDownHidesStillThere, resetPageNav, stillThereLeadMs, tapTargetForZone, type PageNav } from './touchPageHistory';
// Display-capability self-report (2026-08-13). The last mile that makes the
// fleet self-describing: without it the native probe is reachable only over
// an adb cable. See displayCapabilityReport.ts for the once-per-version rule.
import {
  reportDisplayCapabilities,
  recordCommandOutcome,
  readCommandOutcomes,
  type DisplayCommandOutcome,
} from './displayCapabilityReport';

/**
 * How long an outcome POST waits for its neighbours (2026-08-25, v1.1.5).
 *
 * Each POST re-probes the device and writes a row, so a burst — an operator
 * dragging the brightness slider, or the same frame arriving on BOTH the WS
 * and the SSE tier — must not become a burst of writes. The outcomes
 * themselves are already on disk in a ring, so coalescing loses nothing.
 */
const OUTCOME_REPORT_COALESCE_MS = 3_000;
// Display-control EMERGENCY INTERLOCK (2026-08-13). The native display
// layer can blank the panel and dim the backlight; while a life-safety
// alert is on screen it must do neither. See emergencyHold.ts for the
// raise-eagerly / release-only-from-the-server-of-record rule.
import { bannerRestoreAllowed, displayEmergencyBannerRefused, displayEmergencyHoldRaised, displayEmergencyPlaybackHeld, liveManifestHold, openLiveManifestHold, signalDisplayEmergencyHold, subscribeDisplayEmergencyHold } from './emergencyHold';
// Display CONTROL — the consumer half (2026-08-13). Everything the operator
// presses on the dashboard (volume / brightness / blank / wake) arrives as a
// signed DISPLAY_CONTROL push, and every on/off schedule arrives in the
// manifest's `display` block. Both are handed to the APK from here. See
// displayControl.ts for the wire-shape translation and the C4 gate.
import {
  DISPLAY_CONTROL_TYPE,
  dispatchDisplayControl,
  installDisplayConfig,
  type DeviceIdentity,
  type SoftBlankSink,
} from './displayControl';
// softSchedule.ts — the SOFT on/off schedule (2026-09-02). The split routed
// every unproven panel's windows onto `display.softSchedules`, and nothing
// consumed that key; this runner draws them through the same overlay the
// manual Blank/Wake pair uses. No APK release involved.
import {
  SOFT_SCHEDULE_TICK_MS,
  SoftScheduleRunner,
  parseSoftSchedules, scheduleSinkFromBlankSink } from './softSchedule';

// ─────────────────────────────────────────────────────────────────────────────
// Bullet-proof helpers (Phase 1 hardening)
// ─────────────────────────────────────────────────────────────────────────────

const LS_TOKEN = 'edu_device_token';
const LS_MANIFEST_CACHE = 'edu_manifest_cache_v1';
const LS_EMERGENCY_CACHE = 'edu_emergency_cache_v1';

/** Read a URL query param once; safe for SSR. */
function qp(name: string): string | null {
  if (typeof window === 'undefined') return null;
  return new URLSearchParams(window.location.search).get(name);
}

/**
 * True when the player was opened via the dashboard's "Open Screen in Browser"
 * ExternalLink button (which appends &preview=1). In preview mode we:
 *   - Use a synthetic `preview-<random>` fingerprint so we don't stomp the
 *     real kiosk's heartbeat or lastPingAt.
 *   - Skip the /screens/register call entirely (returns a fake paired=false response).
 *   - Skip the 30s /screens/status heartbeat entirely.
 *   - Show a PREVIEW MODE chip so it's visually obvious.
 */
function isPreviewMode(): boolean {
  return qp('preview') === '1';
}

/** id of the &lt;style&gt; element injected alongside a 90° body rotation. */
const ROTATION_FIX_STYLE_ID = 'edu-rotation-viewport-fix';

/**
 * Companion to the 90° body rotation — WITHOUT THIS THE ROTATION IS HALF-DONE.
 *
 * ⚠️ THE BUG (2026-08-24, reproduced in a real browser before fixing).
 * Both rotation paths set `body { width:100vh; height:100vw; transform:
 * rotate(90deg) }`, which correctly produces a portrait frame — `body` really
 * does measure 720×1280 on a 1280×720 viewport. The transform also makes body
 * the containing block for `position:fixed` descendants, exactly as the
 * existing comments claim.
 *
 * But **viewport units are always resolved against the VIEWPORT, never against
 * a transformed ancestor.** The player's root `<main>` carries Tailwind's
 * `min-h-screen` (= `min-height:100vh`), so inside that 720×1280 frame it
 * sized itself 720×**720** — a square. Measured live: `main.offsetHeight` was
 * 720 where the frame was 1280. The content therefore rendered as a band with
 * dead space above and below, which is precisely what the operator photographed
 * on a 2160×3840 panel: "the g43 is showing the content shrunk in landscape".
 *
 * The fix is to size the root off its containing block (`100%`) instead of the
 * viewport, which the rotated body has already given an explicit width/height.
 * Verified in-browser BEFORE shipping: injecting this exact rule moved `main`
 * from 720×720 to 720×1280 and corrected its `fixed`-positioned children to
 * 720×1280 as well.
 *
 * `!important` is required — it is overriding a Tailwind utility class.
 * Idempotent, and a no-op to remove when it was never added.
 */
function setRotationViewportFix(on: boolean): void {
  if (typeof document === 'undefined') return;
  const existing = document.getElementById(ROTATION_FIX_STYLE_ID);
  if (!on) {
    existing?.remove();
    return;
  }
  if (existing) return;
  const style = document.createElement('style');
  style.id = ROTATION_FIX_STYLE_ID;
  // Scoped to the direct root only. Deliberately NOT a blanket
  // `[class*="h-screen"]` sweep: widgets and boards legitimately use viewport
  // units for their own scaling maths, and silently redefining those would
  // trade a visible letterbox for a subtle, much harder-to-diagnose drift.
  style.textContent =
    'body > main{width:100%!important;height:100%!important;min-height:100%!important;}';
  document.head.appendChild(style);
}

/** True when running inside the Android player WebView (passed via ?client=android). */
function isAndroidWebView(): boolean {
  if (typeof window === 'undefined') return false;
  if (qp('client') === 'android') return true;
  // Native app exposes a JS bridge — either transport counts.
  return hasNativeBridge();
}

// ── Remote Back trap — MODULE EVALUATION, on purpose (2026-09-01). ──────────
// The popstate listener must be registered before the Next App Router's own
// (a mount effect) so a trap traversal never reaches its ACTION_RESTORE — the
// "resync" the operator saw. And on the APK shell the trap is armed HERE, at
// script evaluation, not at mount: a Back pressed during "Connecting…" on a
// screen with reload history must land on our entry, not on a stale document
// below it. Next's HistoryUpdater rewrites the entry's state at hydration; the
// mount effect re-stamps the marker in place (see armBackTrap). Browser and
// Taurus players arm only while an emergency is displayed (effect below).
if (typeof window !== 'undefined') {
  installBackTrapListener();
  if (isAndroidWebView()) armBackTrap();
}

/** Ask the Android shell to do a hard reload (last-resort recovery). No-op in browser. */
function nativeReload() {
  nativeFire('reload');
}

/**
 * Hard, cache-busting reload used by the stale-bundle / bundle-drift paths.
 *
 * Why not plain `window.location.reload()`: Android System WebView (the
 * kiosk runtime, incl. the NovaStar Taurus Chromium-83 fork) is far more
 * aggressive than desktop Chrome about re-serving the *same* URL from its
 * HTTP cache on a reload — even when the document carries `no-store`. The
 * symptom is exactly the launch-blocking bug we're fixing: a deploy ships,
 * the kiosk "reloads", and the SAME stale JS comes back. Navigating to a
 * URL that differs by one query param (`?_v=<ts>`) forces the WebView to
 * treat it as a brand-new resource and fetch it fresh from the origin.
 *
 * Order of preference:
 *   1. The native bridge (`EduCmsNative.reload()`) when present — the APK's
 *      reload clears the WebView cache itself, so it's already a true hard
 *      reload and preserves the existing URL (the APK owns the URL).
 *   2. Otherwise, `location.replace()` to the same URL with a fresh `_v`
 *      cache-buster. `replace` (not `assign`) keeps the history stack flat
 *      so a kiosk can't accumulate back-entries over weeks of uptime.
 *
 * Existing query params (client=android, preview, fp overrides, etc.) are
 * preserved; only `_v` is (re)written. `Date.now()` is the timestamp — this
 * only ever runs in the browser, so it's deterministic enough.
 */
function hardCacheBustingReload() {
  if (typeof window === 'undefined') return;
  if (nativeFire('reload')) return;
  try {
    const url = new URL(window.location.href);
    url.searchParams.set('_v', String(Date.now()));
    window.location.replace(url.toString());
  } catch {
    // URL API or replace() threw (ancient WebView) — last-resort plain reload.
    try { window.location.reload(); } catch { /* noop */ }
  }
}

/**
 * Phase D1.6 — touch-action URL safety helpers.
 *
 * Security review (2026-05-12) flagged HIGH: a rogue CONTRIBUTOR
 * could set a zone's touchAction to `{ type: 'url', target:
 * 'javascript:fetch(...)' }` and exfiltrate the device JWT from
 * localStorage when a visitor tapped the zone (`window.open` runs
 * javascript: URIs in the player's same origin). These two helpers
 * gate every operator-supplied URL at the dispatcher boundary:
 *
 *   isHttpUrl  — only `http:` / `https:` schemes; rejects
 *                `javascript:`, `data:`, `file:`, `vbscript:`, etc.
 *   isPublicHttpUrl — adds a private-RFC-1918 / loopback / link-local
 *                hostname check for webhook targets so operators
 *                can't pivot a kiosk's WebView into the LAN
 *                (`192.168.x.x` admin panels, `localhost:8080`,
 *                printer queues at `10.0.0.x`, etc).
 *
 * Both reject malformed input safely (try/catch on `new URL`). The
 * dispatcher logs + drops invalid actions rather than throwing —
 * playback never breaks from a bad action shape.
 */
function isHttpUrl(u: unknown): u is string {
  if (typeof u !== 'string' || !u) return false;
  try {
    const p = new URL(u).protocol;
    return p === 'http:' || p === 'https:';
  } catch {
    return false;
  }
}

// 2026-05-28 — `tel:` + `mailto:` are first-class kiosk touch targets:
// the Phone Button + Email Button touch variants tell the operator (in
// their own picker descriptions) to "pair with open-url tel:+1…" /
// "mailto:…". But isHttpUrl() only accepts http(s), so the open-url
// dispatcher silently rejected those targets and the visitor's tap did
// NOTHING — exactly the "touch widget doesn't function" complaint.
//
// These two schemes are safe to navigate directly: they hand off to the
// OS dialer / mail client and can't exfiltrate the device JWT the way
// `javascript:` / `data:` / `file:` could (which stay blocked). We
// validate the scheme is EXACTLY tel:/mailto: (not a lookalike) before
// allowing it.
export function isContactUrl(u: unknown): u is string {
  if (typeof u !== 'string' || !u) return false;
  try {
    const p = new URL(u).protocol;
    return p === 'tel:' || p === 'mailto:';
  } catch {
    return false;
  }
}

// Thin, override-able navigation seam. Production sets
// `window.location.href` (the cross-browser way to invoke the OS dialer
// / mail client for tel:/mailto:). Exported so tests can assert the
// dispatcher decided to navigate without fighting jsdom's read-only
// `location`. Failures are swallowed — a kiosk WebView with no dialer
// shouldn't throw on a tap.
export const playerNav = {
  go(url: string): void {
    try { window.location.href = url; } catch { /* no-op on locked-down WebViews */ }
  },
};

function isPublicHttpUrl(u: unknown): u is string {
  if (!isHttpUrl(u)) return false;
  try {
    const host = new URL(u as string).hostname.toLowerCase();
    if (!host) return false;
    // localhost variants
    if (host === 'localhost' || host === '0.0.0.0' || host.endsWith('.localhost')) return false;
    // .local mDNS (printers, routers)
    if (host.endsWith('.local')) return false;
    // IPv4 private + loopback + link-local
    const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
    if (ipv4) {
      const [, a, b] = ipv4.map(Number);
      if (a === 127) return false;                 // 127.0.0.0/8 loopback
      if (a === 10) return false;                  // 10.0.0.0/8
      if (a === 192 && b === 168) return false;    // 192.168.0.0/16
      if (a === 172 && b >= 16 && b <= 31) return false; // 172.16.0.0/12
      if (a === 169 && b === 254) return false;    // 169.254.0.0/16 link-local
      if (a === 100 && b >= 64 && b <= 127) return false; // 100.64.0.0/10 CGNAT
      if (a === 0) return false;                   // 0.0.0.0/8
    }
    // IPv6 loopback + link-local + ULA
    if (host === '::1' || host === '[::1]') return false;
    if (host.startsWith('[fe80:') || host.startsWith('fe80:')) return false; // link-local
    if (host.startsWith('[fc') || host.startsWith('fc') || host.startsWith('fd')) {
      // fc00::/7 ULA (privately routed)
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Phase D1 — touch-action dispatcher (touch builder v1).
 *
 * Reads a TouchActionConfig from a tapped zone and executes the
 * corresponding side-effect. Eight v1 primitives plus three legacy
 * v0 aliases. Every action also dispatches an `edu:touch-action`
 * CustomEvent so the idle-reset listener picks up ANY tap regardless
 * of action type.
 *
 * Side-effects are intentionally local — the dispatcher doesn't
 * mutate React state directly (would require lifting it into the
 * component tree). For state-changing actions (goto-template,
 * show-overlay) we publish a second CustomEvent that the player's
 * top-level component listens for and routes into setState. Keeps
 * the dispatcher pure module-level + the component listening surface
 * narrow.
 *
 * Webhooks fire-and-forget; failures log but never throw.
 * request-help posts a signed event to the same Redis channel
 * emergency triggers use — reusing the existing notification path.
 */
export function dispatchTouchAction(
  action: any,
  ctx: { screenId: string | null; tenantId: string | null; zoneId?: string | null },
): void {
  // 2026-05-14 — temporary diagnostic. Operator reports "the menu
  // doesnt come up when i tap but the widgets dont do anything at
  // all when you touch them" on the Sample Touch template (DB
  // confirmed: 3 TOUCH_POINTs with valid open-url / play-video /
  // goto-template actions). isTouchEnabled flag IS shipping (menu
  // no longer pops), so the manifest passthrough fix landed. Need
  // to know where between "tap → dispatcher → custom event →
  // listener → overlay" the chain breaks. console.log on every
  // entry so DevTools / remote debug surfaces the trace. Always
  // dispatch a `edu:touch-fired` event so the visible debug toast
  // can show it without depending on dev tools. Remove this block
  // once the bug is identified.
  try {
    // eslint-disable-next-line no-console
    console.log('[touch] dispatchTouchAction called', {
      action,
      zoneId: ctx.zoneId,
      type: action?.type,
      target: action?.target,
    });
    window.dispatchEvent(new CustomEvent('edu:touch-fired', {
      detail: { action, zoneId: ctx.zoneId ?? null, ts: Date.now() },
    }));
  } catch { /* swallow */ }

  if (!action || typeof action !== 'object' || !action.type) {
    try { console.warn('[touch] dispatcher rejected — bad shape', action); } catch {}
    return;
  }
  const type = action.type as string;
  const target = action.target as string | undefined;

  // Always broadcast — idle-reset, analytics, and the future
  // co-edit cursor layer all listen for this single event. Phase D5
  // analytics reads `detail.zoneId` so we include it here when the
  // caller supplied one (zone click sites always do).
  try {
    window.dispatchEvent(new CustomEvent('edu:touch-action', {
      detail: { ...action, zoneId: ctx.zoneId ?? null },
    }));
  } catch { /* swallow */ }

  switch (type) {
    case 'open-url': {
      // 2026-05-28 — tel:/mailto: hand off to the OS dialer / mail
      // client. An iframe overlay can't load these schemes, so navigate
      // them directly. This is what makes the Phone + Email touch
      // variants actually DO something when tapped.
      if (isContactUrl(target)) {
        playerNav.go(target as string);
        return;
      }
      // Phase D1.6 security gate — reject javascript:/data:/file:/etc.
      // (Security review 2026-05-12: rogue operator could exfiltrate
      // the device JWT via window.open('javascript:...')).
      if (!isHttpUrl(target)) {
        try { console.warn('[touch] open-url rejected — not http(s)/tel/mailto:', target); } catch {}
        return;
      }
      // 2026-09-28 — `openInNewTab` used to `window.open(target, '_blank')`,
      // which on a kiosk ESCAPES the locked screen: the visitor lands in the
      // device's browser with an address bar and no way back to the
      // template. A screen never opens a new tab. The flag is kept in the
      // config shape for old rows and now means the same as the default:
      // the in-place overlay (native URL overlay on our app, the framed
      // overlay with a Close bar elsewhere), consumed by the player's
      // overlay layer, which returns to the template on Close / idle.
      window.dispatchEvent(
        new CustomEvent('edu:touch-overlay', {
          detail: { kind: 'iframe', url: target },
        }),
      );
      return;
    }
    case 'play-video': {
      if (!target) return;
      window.dispatchEvent(
        new CustomEvent('edu:touch-overlay', {
          detail: { kind: 'video', assetId: target, returnOnEnd: action.returnOnEnd !== false },
        }),
      );
      return;
    }
    case 'goto-template': {
      if (!target) return;
      window.dispatchEvent(
        new CustomEvent('edu:touch-navigate', {
          detail: { templateId: target, transition: action.transition || 'cut' },
        }),
      );
      return;
    }
    case 'goto-scene': {
      // Phase D2 — in-template scene switch. Fires a CustomEvent the
      // player picks up to update currentSceneId. No network call;
      // the scene's zones are already loaded with the template.
      if (!target) return;
      window.dispatchEvent(
        new CustomEvent('edu:touch-scene-change', {
          detail: { sceneId: target, transition: action.transition || 'cut' },
        }),
      );
      return;
    }
    case 'show-overlay': {
      if (!target) return;
      window.dispatchEvent(
        new CustomEvent('edu:touch-overlay', {
          detail: { kind: 'asset', assetId: target },
        }),
      );
      return;
    }
    case 'reset-idle': {
      // The idle-reset listener already runs on every
      // edu:touch-action event (dispatched above), so this case is
      // a no-op — but we leave it explicit so the operator's "Stay
      // on page" button does literally one thing they expect.
      return;
    }
    case 'sound-toggle': {
      window.dispatchEvent(new CustomEvent('edu:touch-sound-toggle'));
      return;
    }
    case 'webhook': {
      // Phase D1.6 security gate — reject non-http(s) AND private IPs.
      // (Security review 2026-05-12: rogue operator could pivot the
      // kiosk's WebView into the school LAN — 192.168.x.x admin
      // panels, printer queues at 10.0.0.x, etc.).
      if (!isPublicHttpUrl(target)) {
        try { console.warn('[touch] webhook rejected — not a public http(s) URL:', target); } catch {}
        return;
      }
      const method = (action.method as string) || 'POST';
      const payload = {
        ...(action.payload || {}),
        // Stamp the calling kiosk so the receiver can correlate.
        _meta: { screenId: ctx.screenId, tenantId: ctx.tenantId, ts: Date.now() },
      };
      try {
        const url = target;
        if (method === 'GET') {
          const qs = new URLSearchParams();
          for (const [k, v] of Object.entries(payload)) qs.set(k, typeof v === 'string' ? v : JSON.stringify(v));
          fetch(`${url}?${qs.toString()}`, { method: 'GET', mode: 'no-cors' }).catch(() => {});
        } else {
          fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
            mode: 'no-cors',
          }).catch(() => {});
        }
      } catch { /* swallow */ }
      return;
    }
    case 'request-help': {
      // Post to our own /notifications/help endpoint — the server
      // creates an in-app notification visible to admins of this
      // tenant. The endpoint is rate-limited (10/min/screen) so a
      // mashy visitor can't spam the admin pager.
      const body = (action.body as string) || 'A kiosk visitor tapped “request help.”';
      const title = (action.target as string) || 'Visitor needs assistance';
      try {
        // The endpoint requires this screen's device credential (security
        // audit V-6, 2026-10-11) — without it anyone who knew a screen id
        // could post a notice into the tenant.
        const helpToken = getDeviceToken();
        fetch(`${getApiRoot()}/api/v1/notifications/help`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(helpToken ? { Authorization: `Bearer ${helpToken}` } : {}),
          },
          body: JSON.stringify({
            screenId: ctx.screenId,
            tenantId: ctx.tenantId,
            title,
            body,
          }),
        }).catch(() => {});
      } catch { /* swallow */ }
      return;
    }
    // Legacy v0 aliases — keep working unchanged (but with the same
    // http(s) gate; the security fix backports to legacy rows too).
    case 'url': {
      // tel:/mailto: navigate directly (see open-url above).
      if (isContactUrl(target)) {
        playerNav.go(target as string);
        return;
      }
      if (!isHttpUrl(target)) {
        try { console.warn('[touch] url (legacy) rejected — not http(s)/tel/mailto:', target); } catch {}
        return;
      }
      // 2026-09-28 — was `window.open(target, '_blank')`: the Touch Menu /
      // Touch Button `url` action handed a kiosk visitor the device browser.
      // Same in-place overlay as open-url; never a new tab on a screen.
      window.dispatchEvent(
        new CustomEvent('edu:touch-overlay', {
          detail: { kind: 'iframe', url: target },
        }),
      );
      return;
    }
    case 'navigate':
    case 'show': {
      // v0 never actually wired these in the player runtime, only
      // dispatched the event. Treat as a synonym for goto-template
      // when target looks like a UUID, else log + ignore.
      if (target) {
        window.dispatchEvent(
          new CustomEvent('edu:touch-navigate', {
            detail: { templateId: target, transition: 'cut' },
          }),
        );
      }
      return;
    }
    default: {
      // Unknown type — log but don't break playback.
      try { console.warn('[touch] unknown action type:', type); } catch {}
    }
  }
}

// 2026-12-11 — the two corner chips, anchored to the LIT area (ledCornerChip.ts).
const REPAIR_CHIP_STYLE = ledCornerChipStyle({ edge: 'top', maxWidthPx: 384, gutterPx: 24 });
const UNSIGNED_WS_BANNER_STYLE = ledCornerChipStyle({ edge: 'bottom', maxWidthPx: 448, gutterPx: 24 });

/**
 * 2026-12-11 — "Show code on screen" acknowledged by value (restoreCodeAck.ts):
 * the `restoreCodeShownAt` whose code the chip painted, carried on every
 * register until one is answered. Module-level because the register request
 * is built here; written only by the page's acknowledgement effect.
 */
let pendingRestoreCodeAck: number | null = null;

const deviceTokenSession = createDeviceTokenSession<BoundedJsonResult>({
  storage: () => typeof window === 'undefined' ? null : window.localStorage,
  search: () => typeof window === 'undefined' ? '' : window.location.search,
  tokenFromResponse: ({ res, json }) => res.ok && typeof json?.deviceToken === 'string' ? json.deviceToken : null,
  persistNative: (token) => { if (nativeHas('setDeviceToken')) nativeFire('setDeviceToken', token); },
  onWarning: (reason) => { console.warn('[Player] device credential:', reason); },
});

/** Accepted renewal in this document, then stored-wins bootstrap. */
function getDeviceToken(): string | null {
  if (typeof window === 'undefined') return null;
  return deviceTokenSession.read();
}

function registerDeviceCredential(deviceInfo: Record<string, unknown> = {}, timeoutMs = 15_000) {
  return deviceTokenSession.register((prior) => requestControlPlane(`${getApiRoot()}/api/v1/screens/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      deviceFingerprint: getDeviceFingerprint(),
      // 2026-10-24 — on every register path, including the bare credential
      // recoveries that send no other device info: the device's own zone is a
      // one-string telemetry fact the dashboard reads next to the zone the
      // screen actually uses. `deviceInfo` (when given) carries the same key.
      deviceTimeZone: deviceTimeZoneOf(),
      ...deviceInfo,
      ...(prior ? { priorDeviceToken: prior } : {}),
      ...(pendingRestoreCodeAck !== null ? { restoreCodeShownAck: pendingRestoreCodeAck } : {}),
    }),
  }, timeoutMs).then((result) => {
    // Answered: the server has had its one chance to record it (it ignores a
    // value that no longer names the live request). Never resent.
    if (result && result.res.ok && pendingRestoreCodeAck !== null) pendingRestoreCodeAck = null;
    return result;
  }));
}

/** Compute exponential backoff with full jitter. Capped at maxMs. */
function backoffMs(attempt: number, baseMs = 1000, maxMs = 30_000): number {
  const exp = Math.min(maxMs, baseMs * 2 ** Math.min(attempt, 10));
  return Math.floor(Math.random() * exp);
}

// ── Durable REFRESH_WEB via the manifest (2026-08-30, reliability W1-11) ──
//
// The command rides the manifest as `refreshRequestedAt` and is acknowledged
// by VALUE identity (player rule 6). Its steps — and, since FLT-09
// (2026-11-21), its wait while an alert is on the glass — live in
// `durableRefresh.ts`, unit-tested there; this is the page's wiring.
function readRefreshAck(): number | null {
  try {
    const v = localStorage.getItem(LS_REFRESH_ACK);
    if (!v) return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}
function maybeExecuteDurableRefresh(
  manifest: any,
  // Never-interrupt (2026-10-10): the page's admission for the command's
  // origin (`refreshAdmission.ts`). A declined command is still CONSUMED.
  admit: (origin: RefreshOrigin) => RefreshAdmission,
  // FLT-09: an alert on the glass defers the command, unacknowledged; the
  // caller re-runs it on the first live manifest answer after the alert.
  alertOnGlass: () => boolean,
): DurableRefreshOutcome {
  return runDurableRefresh(manifest, {
    isPreview: isPreviewMode,
    storage: () => localStorage,
    admit,
    alertOnGlass,
    // Deep-audit C-P1-7: the STRONGEST reload available (native first).
    reload: () => { void reloadUnderCover('refresh-durable'); },
    schedule: (fn, ms) => { setTimeout(fn, ms); },
    log: (line) => { console.warn(line); },
  });
}

/** Save received manifests separately from content that actually became ready. */
function cacheManifest(m: any, screenId: string, playable = false) {
  try {
    saveManifest(localStorage, m, screenId, getDeviceFingerprint(), playable);
    if (!playable) localStorage.setItem(LS_MANIFEST_CACHE, JSON.stringify({ at: Date.now(), m }));
  } catch {}
}
function readCachedManifest(): SavedManifest | null {
  try { return readOfflineManifest(localStorage, getDeviceToken(), getDeviceFingerprint()); }
  catch { return null; }
}

/**
 * The mime type a manifest item plays as. The API always sets `mime_type`
 * now; the URL-extension guess is for legacy manifests / older payloads
 * (a URL asset is text/html, a PDF is application/pdf, else image) — the
 * same rule the playlist transform has always applied.
 */
function manifestItemMime(item: { mime_type?: string | null; url: string }): string {
  if (item.mime_type) return String(item.mime_type);
  const url = String(item.url || '');
  if (url.match(/\.(mp4|webm|mov|m4v)$/i)) return 'video/mp4';
  if (url.match(/\.(pdf)$/i)) return 'application/pdf';
  if (url.match(/^https?:\/\//i) && !url.match(/\.(jpe?g|png|gif|webp|svg|avif)$/i)) return 'text/html';
  return 'image/jpeg';
}

/**
 * The URL a slide mounts for a manifest file — and therefore the URL the
 * service worker caches it under and the page's readiness reads it by.
 * Images ride the CDN edge proxy (resolveAssetUrl, a no-op until
 * NEXT_PUBLIC_ASSET_CDN is set); video / web / pdf stay on the raw origin URL
 * so the worker's Range cache keys on it. ONE definition, used by the
 * precache list, the readiness gate and the render, so the three can never
 * disagree about which bytes a slide is waiting for.
 */
function playbackUrlFor(fileUrl: string, mimeType: string | null | undefined): string {
  const abs = fileUrl.startsWith('http') ? fileUrl : `${getApiRoot()}${fileUrl}`;
  return mimeType && String(mimeType).startsWith('image/') ? resolveAssetUrl(abs) : abs;
}

/**
 * The URL the playback circuit breaker keys a playlist item by: the SAME one the
 * cache client downloads it under. A manifest-relative fileUrl would otherwise
 * key the page's "start" breadcrumb and the download's breadcrumbs as two
 * different files.
 */
function safetyUrlFor(item: { asset?: { fileUrl?: string | null; mimeType?: string | null } | null }): string {
  return playbackUrlFor(item.asset?.fileUrl || '', item.asset?.mimeType);
}

/**
 * Legacy manifests did not include playlist item ids, so older kiosks
 * fell back to raw URLs as the playback identity. Signed/CDN URLs can
 * change between polls even when the actual content did not, which
 * resets the carousel to item 1. Keep only the stable part as a last
 * resort until every API payload carries item_id/asset_id/asset_hash.
 */
function stableManifestUrlKey(rawUrl: string): string {
  if (!rawUrl) return '';
  try {
    const base = typeof window !== 'undefined' ? window.location.origin : 'https://educms.local';
    const url = new URL(rawUrl, base);
    [
      'token',
      'signature',
      'expires',
      'expires_at',
      'X-Amz-Signature',
      'X-Amz-Expires',
      'X-Amz-Credential',
      'X-Amz-Date',
      'X-Amz-Security-Token',
      'Policy',
      'Key-Pair-Id',
      'AWSAccessKeyId',
      'GoogleAccessId',
      'Expires',
      'Signature',
      'download',
      'cache',
      'cacheBust',
      'cb',
      't',
      '_',
    ].forEach((key) => url.searchParams.delete(key));
    url.hash = '';
    return `${url.origin}${url.pathname}${url.search}`;
  } catch {
    return String(rawUrl).split('#')[0];
  }
}

/**
 * Cache the last-known emergency override. CRITICAL for life-safety: if the
 * device power-cycles mid-emergency or loses network during the alert, we can
 * still show the cached emergency on next boot until ALL_CLEAR or a fresh
 * manifest arrives. Stale cache is auto-discarded after 4 hours.
 */
function cacheEmergency(payload: any | null) {
  try {
    if (!payload) {
      localStorage.removeItem(LS_EMERGENCY_CACHE);
      return;
    }
    // HIGH-8 audit fix: persist a server-issued absolute expiry alongside
    // the payload so we don't depend on the device's wall clock to decide
    // staleness. Order of preference:
    //   1. payload.expiresAt    — server-side absolute UNIX seconds
    //   2. payload.expires_at   — same field, snake_case variant
    //   3. fall back to "Date.now() + 4h" written at cache time (legacy
    //      behavior). Marked so reads can prefer absolute when present.
    const serverExpires =
      typeof payload?.expiresAt === 'number' ? payload.expiresAt * 1000 :
      typeof payload?.expires_at === 'number' ? payload.expires_at * 1000 :
      null;
    // Deepest-audit E-P1-01 (2026-08-30): TENANT-WIDE alerts have NO server
    // expiry BY DESIGN — they last until an explicit, authenticated
    // all-clear. The old 4h client fallback contradicted that: a long
    // lockdown, an offline power cycle past hour four, or a wall-clock jump
    // silently dropped the cached alert and the screen booted to NORMAL
    // CONTENT mid-incident. A cached tenant-wide alert now persists until
    // the server of record clears it (the same rule the overlay + native
    // hold already follow); operator visibility for a stale-held alert is
    // the A-F10 'unconfirmed' chip, not a silent local expiry. Per-screen
    // overrides keep their server-issued absolute expiry.
    localStorage.setItem(LS_EMERGENCY_CACHE, JSON.stringify({
      at: Date.now(),
      expiresAt: serverExpires, // null = no expiry: only the server clears
      hasServerExpiry: serverExpires != null,
      payload,
    }));
  } catch {}
}
/** sessionStorage, or null where reading it throws (Safari private mode, some WebViews). */
function safeSessionStorage(): Storage | null {
  try {
    if (typeof window === 'undefined') return null;
    const st = window.sessionStorage;
    return st || null;
  } catch {
    return null;
  }
}

/**
 * Glass continuity (2026-10-11): EVERY reload of a paired screen that has
 * shown content goes out under the cover the off-hours update uses — the
 * frame on the glass (or its colour) is captured into sessionStorage and the
 * next document's inline script paints it first, so the customer never sees
 * the splash or the white "Connecting" card between documents. A screen that
 * has never shown content (unpaired, first run) reloads exactly as before.
 * Never throws; the reload happens whatever the capture did. Callers keep
 * their own emergency gates (a reload never navigates an alert off glass).
 */
async function reloadUnderCover(reason: ReloadCoverReason): Promise<void> {
  try {
    if (typeof window !== 'undefined' && !isPreviewMode() && hasShownContentBefore(window.localStorage, getDeviceToken())) {
      const frame = reason === 'error-boundary' ? BLACK_COVER_FRAME : await captureCoverFrame(document);
      const st = safeSessionStorage();
      if (st) writeUpdateCover(st, reloadCoverRecord(reason, frame, Date.now()));
    }
  } catch { /* a cover is a nicety; the reload is the point */ }
  hardCacheBustingReload();
}

/** The box's own IANA zone, when it can say — the off-hours update's fallback zone. */
function deviceTimeZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

function readCachedEmergency(): any | null {
  try {
    const raw = localStorage.getItem(LS_EMERGENCY_CACHE);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const { at, expiresAt, hasServerExpiry, payload } = parsed;
    // Prefer server-issued absolute expiry when available — robust against
    // device clock skew that could otherwise hide an expired alert OR keep
    // a long-stale one alive (e.g. kiosk clock regressed by a month).
    if (typeof expiresAt === 'number' && Date.now() > expiresAt) {
      return null;
    }
    // E-P1-01 (2026-08-30): entries WITHOUT a server expiry are tenant-wide
    // alerts — they persist until the server clears them; there is no local
    // age-out anymore (see cacheEmergency). Entries WRITTEN by the old code
    // still carry a synthetic 4h `expiresAt` and age out through the check
    // above exactly once, on their own; nothing to migrate.
    void at; void hasServerExpiry; // retained fields, no longer gate reads
    return payload;
  } catch { return null; }
}

/**
 * R-01 (2026-08-01) — the API root is the player's ENTIRE trust anchor: the
 * WebSocket (`getDirectApiRoot().replace(/^http/,'ws')` — always direct, the
 * gateway cannot carry it), the SSE stream, the
 * device-authenticated manifest (the SOLE arbiter of the lockdown overlay) and
 * the stranded-alert reconcile all derive from it. It used to accept any
 * `?api=` value verbatim and persist it to localStorage forever, so a single
 * drive-by load of `/player?api=https://evil.example` permanently handed the
 * screen to an attacker: they become the manifest (fake a lockdown, or
 * suppress a real one) and harvest the device JWT on the first HELLO.
 *
 * The override is now scheme-checked + host-allowlisted on BOTH write and
 * read, so an already-poisoned kiosk self-heals on its next load. Policy and
 * matching rules live in `trustGuards.ts` (unit-tested). The env default below
 * is the trust ROOT and is deliberately not validated against itself.
 */
function apiRootPolicy(): ApiRootPolicy {
  return {
    envApiUrl: process.env.NEXT_PUBLIC_API_URL || null,
    // Escape hatch for staging / on-prem installs. Comma-separated hosts.
    extraHosts: process.env.NEXT_PUBLIC_API_ROOT_ALLOWLIST || null,
    pageOrigin: typeof window !== 'undefined' ? window.location.origin : null,
    isProduction: process.env.NODE_ENV === 'production',
  };
}

/**
 * P0-1 (2026-09-02) — DIRECT-FIRST, SAME-ORIGIN-GATEWAY FALLBACK.
 *
 * Some OEM Android WebViews (Android-9 Goodview) load this shell from the web
 * origin and then cannot reach the API origin AT ALL — the device sits on
 * "Connecting to your CMS…" forever. After N consecutive NETWORK-class
 * control-plane failures the player moves its WHOLE control plane to the page
 * origin, which proxies to the API through Next middleware
 * (`apps/web/src/proxy.ts` + `gatewayPaths.ts`).
 *
 * The decision logic is PURE and unit-tested in `apiOrigin.ts`; this is only
 * the wiring. Because every player control-plane call is built from
 * `getApiRoot()`, changing it here moves ALL of them together — pairing via
 * one path and manifests/emergencies via another is exactly the split-brain
 * this must never create.
 *
 * The gateway origin still goes through the trust guards — via
 * `gatewayApiRoot`, which pins the input to the page's OWN origin and can
 * therefore only ever return that origin or null. The allowlist is NOT
 * widened, so a poisoned page can't turn this into an arbitrary repoint.
 */
let apiOriginStateRef: ApiOriginState | null = null;

function playerLocalStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try { return window.localStorage; } catch { return null; }
}

function apiOriginState(): ApiOriginState {
  if (!apiOriginStateRef) {
    apiOriginStateRef = initialApiOriginState(readPersistedFallback(playerLocalStorage()));
    publishApiOriginDiagnostic();
  }
  return apiOriginStateRef;
}

/**
 * Diagnostics only — which origin this session's control plane is using
 * ('direct' | 'gateway'), readable from a remote debug session exactly like
 * `__eduSyncState`. Deliberately NOT added to the manifest (sync rule #4: no
 * volatile per-request field) nor to any Screen telemetry column (the
 * manifest hot-cache rule: a new high-frequency column thrashes the cache).
 */
function publishApiOriginDiagnostic(): void {
  if (typeof window === 'undefined') return;
  try {
    (window as any).__eduApiOrigin = apiOriginStateRef
      ? {
          mode: apiOriginStateRef.mode,
          networkFailures: apiOriginStateRef.networkFailures,
          persistedFallback: apiOriginStateRef.persistedFallback,
          healUnproven: apiOriginStateRef.healUnproven === true,
          failedHeals: apiOriginStateRef.failedHeals ?? 0,
        }
      : null;
  } catch { /* swallow */ }
}

/** Record a bounded control-plane transport failure throughout the session. */
function noteControlPlaneFailure(err: unknown): void {
  // The splash's network status (2026-10-26) reads the same evidence: a request
  // that got no answer is a reason to look — never a verdict — and the origin
  // policy below is untouched by it.
  if (isNetworkClassFailure(err)) noteNetworkNoAnswer();
  const before = apiOriginState();
  const next = onControlPlaneFailure(before, err, originClockMs());
  apiOriginStateRef = next;
  publishApiOriginDiagnostic();
  if (next.mode !== before.mode) {
    writePersistedFallback(playerLocalStorage(), true);
    try {
      console.warn(
        '[Player] direct API origin unreachable — switching the control plane to the same-origin gateway',
      );
    } catch { /* swallow */ }
  }
}

/** Record a control-plane success. A DIRECT success self-heals the fallback. */
function noteControlPlaneSuccess(): void {
  // An HTTP answer of any status proves VenueOS is reachable (splash status).
  noteNetworkAnswer();
  const before = apiOriginState();
  const next = onControlPlaneSuccess(before);
  apiOriginStateRef = next;
  publishApiOriginDiagnostic();
  if (before.persistedFallback && !next.persistedFallback) {
    writePersistedFallback(playerLocalStorage(), false);
    try { console.info('[Player] direct API origin reachable again — gateway fallback cleared'); } catch { /* swallow */ }
  }
}

/**
 * The clock the origin policy measures its gateway dwell on. Monotonic: an
 * Android box steps `Date.now()` when NTP lands, and a dwell measured across
 * that step would be wrong by hours in either direction.
 */
function originClockMs(): number {
  try { return performance.now(); } catch { return Date.now(); }
}

/**
 * 2026-11-15 - THE WAY BACK FROM THE GATEWAY (`apiOrigin.ts`, same heading).
 *
 * Called with independent proof that the DIRECT origin is reachable: the push
 * WebSocket, which always dials direct, is authenticated and talking. The
 * policy decides (dwell, failed-heal budget); this is only the wiring.
 *
 * The persisted suspicion is deliberately NOT cleared here. The return is a
 * probe, exactly like the one a boot makes: `noteControlPlaneSuccess` clears
 * the flag on the first direct request that succeeds, and one failed direct
 * request puts the whole control plane back on the gateway
 * (`noteControlPlaneFailure`, threshold 1).
 */
function noteDirectOriginProven(): void {
  const before = apiOriginState();
  const next = onDirectOriginProven(before, originClockMs());
  if (next === before) return;
  apiOriginStateRef = next;
  publishApiOriginDiagnostic();
  if (next.mode !== before.mode) {
    try {
      console.info(
        '[Player] push channel is up on the direct API origin - control plane returning to direct (one failed request sends it back to the gateway)',
      );
    } catch { /* swallow */ }
  }
}

const requestControlPlane = createControlPlaneRequest({
  success: noteControlPlaneSuccess,
  failure: noteControlPlaneFailure,
});

/** One-shot: the gateway decision was taken but the page origin is unusable. */
let gatewayRootWarned = false;
function warnGatewayRootUnusable(pageOrigin: string): void {
  if (gatewayRootWarned) return;
  gatewayRootWarned = true;
  try {
    console.error(
      '[Player] gateway fallback is ACTIVE but this page origin cannot serve as an API root —',
      pageOrigin,
      '— the control plane is still going to the direct origin.',
    );
  } catch { /* swallow */ }
}

/**
 * The DIRECT API root — the validated override or `NEXT_PUBLIC_API_URL`, never
 * the same-origin gateway. `getApiRoot()` uses it whenever the control plane is
 * on the direct path; the WebSocket uses it ALWAYS (see `connect()`).
 */
function getDirectApiRoot(): string {
  const env = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8080/api/v1';
  const fallback = env.replace('/api/v1', '');
  if (typeof window === 'undefined') return fallback;
  let storage: Storage | null = null;
  try { storage = window.localStorage; } catch { storage = null; }
  return resolveApiRoot({
    search: window.location.search,
    policy: apiRootPolicy(),
    storage,
    fallback,
    onReject: (reason, value) => {
      try { console.warn('[Player] refused untrusted API root —', reason, value); } catch {}
    },
  });
}

function getApiRoot(): string {
  if (typeof window === 'undefined') return getDirectApiRoot();
  if (apiOriginState().mode === 'gateway') {
    // `gatewayApiRoot` (apiOrigin.ts) — NOT `normalizeApiRoot`. The page
    // origin is the trust ANCHOR, not an override, so the R-01 rule that
    // refuses plaintext to a host someone else chose must not veto the origin
    // this code is already running on. Using the override guard here made an
    // `http:` player flip its mode to 'gateway' and then send every request to
    // the dead direct origin anyway — mode moved, traffic did not. The
    // argument is `window.location.origin` and nothing else, which is what
    // makes "this can only ever be our own origin" structural.
    const gateway = gatewayApiRoot(window.location.origin);
    if (gateway) return gateway;
    // Unreachable for any http(s) page origin. If it ever fires, the fallback
    // below silently returns the origin we already know is dead, so it must
    // never be silent: this is the one state where `__eduApiOrigin.mode` says
    // 'gateway' and no traffic has moved (player rule 5 — never equate
    // signals). Once per session; a kiosk console must stay readable.
    warnGatewayRootUnusable(window.location.origin);
  }
  return getDirectApiRoot();
}

/**
 * What the splash probes to tell "connected, but VenueOS does not answer" from
 * "online" (2026-10-26, `networkStatus.ts`). Read at probe time through
 * `getApiRoot()`, so a gateway switch moves it with the rest of the control
 * plane; `/health` is on the gateway allowlist. Stable identity on purpose.
 */
function healthProbeUrl(): string {
  return `${getApiRoot()}/api/v1/health`;
}

/** The paired view's network row, per state (2026-10-26). Full class names: Tailwind scans for them. */
const PAIRED_NETWORK_ROW: Record<NetworkStatus, { label: string; text: string; dot: string }> = {
  online: { label: 'Online', text: 'text-emerald-700', dot: 'bg-emerald-500 animate-pulse' },
  unreachable: { label: 'No internet', text: 'text-amber-700', dot: 'bg-amber-500' },
  offline: { label: 'Offline', text: 'text-rose-700', dot: 'bg-rose-500' },
  checking: { label: 'Checking…', text: 'text-slate-500', dot: 'bg-slate-400' },
};

// 2026-05-04 — PlayerVideoSlide component.
// Operator: "the new player does not auto play the second video in the
// playlist, it should be looping both videos and not showing the player
// icon in between, instead it now finished the first video and shows
// nothing but the giant play icon on the screen never playing the
// second video".
//
// Cause: my earlier preload-the-next-video fix used `autoPlay={isActive}`.
// `autoPlay` is a one-time HTML attribute that fires when the element
// MOUNTS — not when the prop changes. So when video 2 was rendered
// pre-active with autoPlay={false} for preloading, flipping the prop
// later does nothing. The video stays paused, paints the empty
// placeholder over the black background, and operator sees nothing
// playing.
//
// Fix: imperative play()/pause() via a ref + useEffect on isActive
// change. The element STAYS MOUNTED across the transition (so the
// preload fix still works — no remount-flash), but we explicitly
// command playback when it becomes active.
//
// Solo-playlist case (single video repeated): still uses native
// `loop` attribute for browser-handled seamless restart with zero
// React re-render gap. The play/pause effect is a no-op for solo
// playlists because isActive stays true forever.
// ─── ScaledWebFrame (2026-07-10) ─────────────────────────────────────
// URL-asset auto-fit for narrow LED canvases. Operator pushed a web URL
// to the 960×1080 daisy-chain wall and it "didn't auto fit": the playlist
// iframe fills the canvas region 1:1, so the site laid out at a 960px
// viewport (squeezed tablet layout) instead of reading like a desktop
// page fitted to the board. Fix: when the LED canvas (--led-w/--led-h,
// set by player/layout.tsx from the screen's canvasW/canvasH) is
// narrower than a desktop breakpoint, render the iframe at a VIRTUAL
// 1280-wide viewport and transform:scale it down to the canvas — the
// site sees a desktop viewport, the wall shows the whole page. Canvases
// ≥1280 (every normal TV) keep the exact pre-fix direct iframe: zero
// regression. Automatic — no per-screen setting.
//
// Taurus rule #10: absolute + top/left + explicit width/height only
// (two physical sides — can never serialize to the `inset` shorthand);
// transform:scale is fine on Chromium 83.
const SCALED_WEB_VIRTUAL_W = 1280;
/**
 * Sandbox tokens for every frame that can carry third-party content.
 * `allow-same-origin` is DELIBERATELY ABSENT. These frames are served from
 * OUR origin (/api/v1/proxy/web), so the token would make the sandbox
 * decorative and hand the proxied third-party page parent.document, our
 * localStorage (device token) and top-navigation. (StreamingWidget and
 * FitnessLiveTVWidget DO carry it — but their src is always a foreign host,
 * where the token only restores the frame's own foreign origin. Different
 * situation, opposite answer.)
 *
 * `allow-popups-to-escape-sandbox` is inert without `allow-popups`, which we
 * do not grant; it is listed to pin intent if popups are ever enabled.
 */
const SCALED_WEB_SANDBOX = 'allow-scripts allow-popups-to-escape-sandbox';

function ScaledWebFrame({
  src,
  classes,
  title,
  onLoad,
  onError,
}: {
  src: string;
  classes: string;
  title: string;
  onLoad: (e: React.SyntheticEvent<HTMLIFrameElement>) => void;
  onError: () => void;
}) {
  // Canvas dims resolve post-mount (SSR/hydration safe): first paint is
  // the plain iframe, the effect upgrades to the scaled wrapper only on
  // sub-1280 canvases. One boot-time remount on LED walls — irrelevant
  // for a long-lived kiosk surface.
  //
  // Source precedence mirrors the app's own canvas chain (page.tsx
  // canvas-resize handler + layout.tsx pin script): URL param →
  // localStorage → --led-w CSS var. Reading params/localStorage first
  // (not just the CSS var) matters because a React root regeneration
  // after a hydration mismatch can wipe documentElement's inline styles
  // — observed under `next dev`; the durable sources are immune.
  const [canvas, setCanvas] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    try {
      const p = new URLSearchParams(window.location.search);
      // A stored/URL height is PHYSICAL; a folded LED draws into one face
      // (ledFold.ts). `--led-h` is already the face.
      const face = (v: number, isH: boolean) => (isH ? foldedCanvasHeight(v, localStorage) : v);
      const pick = (urlKey: string, lsKey: string, cssVar: string) => {
        const isH = lsKey === 'edu_canvasH';
        const fromUrl = parseInt(p.get(urlKey) || '', 10);
        if (Number.isFinite(fromUrl) && fromUrl > 0) return face(fromUrl, isH);
        const fromLs = parseInt(localStorage.getItem(lsKey) || '', 10);
        if (Number.isFinite(fromLs) && fromLs > 0) return face(fromLs, isH);
        const fromCss = parseFloat(getComputedStyle(document.documentElement).getPropertyValue(cssVar));
        return Number.isFinite(fromCss) && fromCss > 0 ? fromCss : 0;
      };
      const w = pick('canvasW', 'edu_canvasW', '--led-w');
      const h = pick('canvasH', 'edu_canvasH', '--led-h');
      if (w > 0 && w < SCALED_WEB_VIRTUAL_W && h > 0) {
        setCanvas({ w, h });
      }
    } catch {
      /* no canvas pin → keep direct iframe */
    }
  }, []);

  // SANDBOX (2026-08-02, security wave INJ-001a): this frame carries
  // arbitrary third-party HTML relayed by /api/v1/proxy/web. Without
  // `allow-same-origin` it becomes a null origin — no parent DOM, no access
  // to the player's own-origin localStorage (device token), and no top-level
  // navigation, so a hostile page cannot frame-bust the kiosk to a fake
  // "all clear" screen. Remote-control spatial navigation still works: its
  // shim is baked into the proxied document server-side and armed over
  // postMessage (attachSpatialNavBridge in the onLoad below).
  // NEVER add allow-same-origin here.
  if (!canvas) {
    return (
      <iframe
        src={src}
        className={classes}
        title={title}
        sandbox={SCALED_WEB_SANDBOX}
        onLoad={onLoad}
        onError={onError}
      />
    );
  }

  const scale = canvas.w / SCALED_WEB_VIRTUAL_W;
  const virtualH = Math.round(canvas.h / scale);
  return (
    // Wrapper carries the playlist transition/opacity/z classes so
    // fades/slides behave exactly as before; the iframe inside is a
    // static desktop-viewport surface scaled to the canvas.
    <div className={classes} style={{ overflow: 'hidden' }}>
      <iframe
        src={src}
        title={title}
        sandbox={SCALED_WEB_SANDBOX}
        onLoad={onLoad}
        onError={onError}
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          width: SCALED_WEB_VIRTUAL_W,
          height: virtualH,
          border: 0,
          transform: `scale(${scale})`,
          transformOrigin: 'top left',
        }}
      />
    </div>
  );
}

// Frame-locked sync — compact stable hash of the playlist signature so the
// dashboard can compare "are these group screens even showing the same
// content?" without shipping the (long) per-item signature. djb2/hex.
/**
 * The playable items of a manifest's media playlists — ONE transform for the
 * manifest apply AND the staged emergency boards (emergencyBoards.ts,
 * 2026-10-26): a board raised from the signed push must be the SAME items,
 * with the SAME apply signature, as the committed manifest will carry, or the
 * manifest would re-mount what is already on the glass.
 */
function combinedItemsFromSources(mediaSources: any[]): any[] {
  const combinedItems: any[] = [];
  mediaSources.forEach((mp: any) => {
    (mp.items || []).forEach((item: any, itemIndex: number) => {
      const itemIdentity =
        item.item_id ||
        item.asset_id ||
        item.asset_hash ||
        stableManifestUrlKey(item.url) ||
        `${itemIndex}`;
      combinedItems.push({
        // Stable deterministic id. Prefer server-side row ids; only
        // fall back to a normalized URL for legacy manifests.
        id: `${mp.id || mp.name || 'pl'}:${item.sequence ?? itemIndex}:${itemIdentity}`,
        manifestKey: itemIdentity,
        // The server's PlaylistItem id: the protocol-3 native slot
        // `item:<id>` (nativeZones.ts) is keyed on it.
        itemId: typeof item.item_id === 'string' ? item.item_id : null,
        // The same PlaylistItem can point at a newly optimized file.
        // Fold in the served bytes' identity so a changed URL/hash
        // actually remounts the video instead of returning "same
        // playlist" with the old URL for up to an entire session.
        // ...and the TRANSITION: a transition-only edit used to leave this
        // (and so newSig) unchanged and was discarded as "same playlist".
        contentVersion: hashContentSig(
          itemContentSigInput(item, stableManifestUrlKey(item.url)),
        ),
        durationMs: item.duration_ms,
        sequenceOrder: item.sequence ?? itemIndex,
        transitionType: item.transition_type ?? undefined,
        // 2026-05-05 — operator: "your player isnt playing the
        // fucking sound and the video has sound it plays when i
        // preview it in the app with sound". This was the bug:
        // the manifest emits `muted` on every item (resolved
        // from schedule.mutedOverride > item.muted > true), but
        // the transform that builds `combinedItems` from the
        // manifest dropped the field. PlayerVideoSlide read
        // undefined, defaulted to muted=true, video played
        // silent. Carry it through.
        muted: item.muted,
        // How often a web page reloads while it stays on glass (2026-12-11,
        // webRefresh.ts). Absent = never; carried only when the API sent it.
        ...(normalizeWebRefreshMinutes(item.web_refresh_minutes) !== null
          ? { webRefreshMinutes: normalizeWebRefreshMinutes(item.web_refresh_minutes) }
          : {}),
        // The file's own pixel shape (2026-10-12): playlistItemFit reads
        // these to fill only when the shapes are close and show the whole
        // file otherwise. The mapping used to drop them, so every screen
        // got 'cover' and a portrait clip on a landscape panel zoomed.
        ...(Number.isInteger(item.media_w) && item.media_w > 0 && Number.isInteger(item.media_h) && item.media_h > 0
          ? { media_w: item.media_w, media_h: item.media_h }
          : {}),
        // Templates mixed into playlists (2026-12-11): a template SLIDE
        // carries its renderable payload and no file (templateSlideRules.ts).
        ...(item.kind === 'template' && item.template && typeof item.template === 'object'
          ? { template: item.template, templateId: typeof item.template_id === 'string' ? item.template_id : null }
          : {}),
        asset: {
          id: item.asset_id ?? null,
          // '' for a template slide (no file) — every URL helper takes a string.
          fileUrl: typeof item.url === 'string' ? item.url : '',
          // Use the manifest's mime_type when available (always set
          // by the API now). Fall back to URL-extension guessing
          // only for legacy manifests / older payloads, which is
          // what the player was doing exclusively before — that's
          // why URL assets (text/html) and PDF assets (application/
          // pdf) silently rendered as broken <img>s and the screen
          // froze on the splash. (manifestItemMime — shared with the
          // precache list so the two agree on the playback URL.)
          mimeType: manifestItemMime(item),
          // The file's byte size, when the manifest knows it: the
          // readiness gate uses it to tell a large file (staged by the
          // worker, held until on disk) from a small one.
          fileHash: typeof item.asset_hash === 'string' ? item.asset_hash : null,
          sizeBytes: Number.isSafeInteger(item.asset_size) && item.asset_size > 0 ? item.asset_size as number : null,
        },
      });
    });
  });
  return combinedItems;
}

/** The apply signature of a playlist's items (see the Fix #1 / Fix #2 notes at the call site). */
function playlistSigOf(combinedItems: any[]): string {
  return combinedItems
    .map((i: any) => {
      // Prefer asset_id (most stable). The DB row id of the
      // playlist item itself. Only one DB write per item ever
      // produces this value, so it's bedrock-stable.
      const stable = i.manifestKey || i.asset?.fileUrl?.split('?')[0] || '';
      return `${i.sequenceOrder}|${i.durationMs}|${stable}|${i.contentVersion}`;
    })
    .join('||');
}

function hashContentSig(sig: string): string {
  let h = 5381;
  for (let i = 0; i < sig.length; i++) {
    h = ((h << 5) + h + sig.charCodeAt(i)) | 0;
  }
  return (h >>> 0).toString(16);
}

// ─── Frame-locked sync: self-measured latency leads (tier-1, 2026-07-28) ──
// The browser CAN measure its own pipeline: how long a flip decision takes
// to reach a painted frame (React commit + raster, 1-2 frames on good SoCs,
// far more on wheezing kiosk hardware) and how long video.play() takes to
// present a first frame. Each device measures itself (EWMA) and leads its
// flips/prerolls by its own number — silently cancelling per-device
// pipeline differences that the manual trim would otherwise absorb.
// Persisted per device (localStorage — the URL-param/localStorage precedence
// pattern used for edu_canvasW) so a reboot starts calibrated.
const LS_SYNC_RENDER_LEAD = 'edu_sync_render_lead_v1';
const LS_SYNC_VIDEO_LEAD = 'edu_sync_video_lead_v1';

function readStoredLeadMs(key: string, fallback: number, maxMs: number): number {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const v = parseFloat(raw);
    return Number.isFinite(v) && v >= 0 && v <= maxMs ? v : fallback;
  } catch {
    return fallback;
  }
}

function storeLeadMs(key: string, v: number): void {
  try {
    localStorage.setItem(key, String(Math.round(v * 10) / 10));
  } catch { /* private mode / quota — in-memory EWMA still applies */ }
}

// ─── Tier-3 camera-calibration flash overlay (2026-07-28) ────────────────
// Full-screen black with a 120ms white flash on every synced second —
// timed off the SAME trimmed clock the content flips on, so what the
// phone camera measures is exactly the screen's effective display phase
// (including its current trim; the wizard then computes residual deltas).
// Falls back to the coarse AUTH_OK offset if the fine clock isn't locked
// yet. Taurus-safe: longhand positioning, rAF + background writes only.
function CalibrationFlashOverlay({
  clockRef,
  cfgRef,
  coarseOffsetRef,
}: {
  clockRef: { current: SyncClock | null };
  cfgRef: { current: { enabled: boolean; trimMs: number; groupId: string | null } };
  coarseOffsetRef: { current: number };
}) {
  const flashRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let raf = 0;
    let stopped = false;
    const tick = () => {
      if (stopped) return;
      raf = requestAnimationFrame(tick);
      const mono = performance.now();
      const fine = clockRef.current ? clockRef.current.now(mono) : null;
      const base = fine !== null ? fine : Date.now() + coarseOffsetRef.current;
      const t = base + cfgRef.current.trimMs;
      const on = ((t % 1000) + 1000) % 1000 < 120;
      const el = flashRef.current;
      if (el) {
        const want = on ? '#ffffff' : '#000000';
        if (el.style.background !== want) el.style.background = want;
      }
    };
    raf = requestAnimationFrame(tick);
    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
    };
    // Refs are stable identities.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div
      ref={flashRef}
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 8990, // below the emergency overlay — life safety always wins
        background: '#000000',
        pointerEvents: 'none',
      }}
    />
  );
}

// ─── Frame-locked sync diagnostics HUD (?synchud=1) ──────────────────────
// Physical verification tool: point a phone camera (or the webcam rig) at
// two screens showing this HUD — the sweep bar + second-flash make skew
// directly filmable, and the readouts show clock quality live. Greg-style
// proof, per Standard Audit Surface §21.
//
// Taurus-safe by construction: longhand absolute positioning (never the
// `inset` shorthand — apps/web/CLAUDE.md #10), solid rgba background (no
// backdrop-filter on Chromium 83), margins instead of flex `gap`.
// The sweep/flash are driven via refs from a rAF loop (no React re-render
// per frame); numeric readouts refresh on a 250ms interval.
function SyncHud({
  clockRef,
  posRef,
  activeRef,
  cfgRef,
  statsRef,
}: {
  clockRef: { current: SyncClock | null };
  posRef: { current: TimelinePosition | null };
  activeRef: { current: boolean };
  cfgRef: { current: { enabled: boolean; trimMs: number; groupId: string | null } };
  statsRef: { current: { lastFlipErrMs: number | null; flipErrEwmaMs: number | null } };
}) {
  const sweepRef = useRef<HTMLDivElement>(null);
  const flashRef = useRef<HTMLDivElement>(null);
  const [text, setText] = useState('sync: acquiring…');

  useEffect(() => {
    let raf = 0;
    let stopped = false;
    const tick = () => {
      if (stopped) return;
      raf = requestAnimationFrame(tick);
      const clock = clockRef.current;
      const mono = performance.now();
      const now = clock ? clock.now(mono) : null;
      const t = now !== null ? now + cfgRef.current.trimMs : null;
      if (sweepRef.current && t !== null) {
        const frac = ((t % 1000) + 1000) % 1000 / 1000;
        sweepRef.current.style.left = `${(frac * 100).toFixed(2)}%`;
      }
      if (flashRef.current && t !== null) {
        const inFlash = ((t % 1000) + 1000) % 1000 < 120;
        flashRef.current.style.opacity = inFlash ? '1' : '0';
      }
    };
    raf = requestAnimationFrame(tick);
    const readout = setInterval(() => {
      const clock = clockRef.current;
      const mono = performance.now();
      const s = clock?.stats(mono);
      const pos = posRef.current;
      const st = statsRef.current;
      const state = !cfgRef.current.enabled
        ? 'OFF'
        : activeRef.current
          ? 'LOCKED'
          : 'ACQUIRING';
      const unc = s && Number.isFinite(s.uncertaintyMs) ? `±${s.uncertaintyMs.toFixed(1)}ms` : '±∞';
      const off = s && s.offsetMs !== null ? `${s.offsetMs >= 0 ? '+' : ''}${s.offsetMs.toFixed(1)}ms` : '—';
      const rtt = s && s.rttMs !== null ? `${Math.round(s.rttMs)}ms` : '—';
      const flip = st.flipErrEwmaMs !== null ? `${st.flipErrEwmaMs.toFixed(1)}ms` : '—';
      const idx = pos ? `${pos.index}@${Math.round(pos.offsetInItemMs)}ms` : '—';
      const lead = (() => {
        try {
          const dbg = (window as any).__eduSyncState;
          return dbg && typeof dbg.renderLeadMs === 'number' ? `${dbg.renderLeadMs.toFixed(0)}ms` : '—';
        } catch { return '—'; }
      })();
      const skew = s?.skewPpm != null ? `${s.skewPpm.toFixed(1)}ppm` : '—';
      setText(
        `sync ${state} · clock ${off} ${unc} · rtt ${rtt} · skew ${skew} · slide ${idx} · flip ${flip} · lead ${lead} · trim ${cfgRef.current.trimMs}ms · n=${s?.sampleCount ?? 0}`,
      );
    }, 250);
    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
      clearInterval(readout);
    };
    // Refs are stable identities.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        zIndex: 9500,
        pointerEvents: 'none',
      }}
    >
      {/* Second-flash block — big enough to read on a phone video frame */}
      <div
        ref={flashRef}
        style={{
          position: 'absolute',
          top: 24,
          right: 24,
          width: 96,
          height: 96,
          background: '#ffffff',
          border: '4px solid #000000',
          borderRadius: 12,
          opacity: 0,
        }}
      />
      {/* Sweep track: marker crosses the full width once per synced second */}
      <div
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          height: 14,
          background: 'rgba(0,0,0,0.75)',
        }}
      >
        <div
          ref={sweepRef}
          style={{
            position: 'absolute',
            top: 0,
            left: '0%',
            width: 4,
            height: 14,
            background: '#22d3ee',
          }}
        />
      </div>
      <div
        style={{
          position: 'absolute',
          top: 14,
          left: 0,
          padding: '6px 10px',
          background: 'rgba(0,0,0,0.75)',
          color: '#e2e8f0',
          fontFamily: 'ui-monospace, Menlo, monospace',
          fontSize: 13,
          lineHeight: '18px',
          borderBottomRightRadius: 8,
        }}
      >
        {text}
      </div>
    </div>
  );
}

function PlayerVideoSlide({
  trackDecodedFrames = false,
  src,
  isActive,
  classes,
  isSoloPlaylist,
  onEnded,
  onError,
  onPlaying,
  videoKey,
  muted,
  syncItemIndex,
  syncActiveRef,
  syncPosRef,
  syncItemCount,
  fit = DEFAULT_PLAYLIST_MEDIA_FIT,
}: {
  trackDecodedFrames?: boolean;
  /** How the frame meets a screen of another shape (mediaFit.ts). */
  fit?: MediaFit;
  src: string;
  isActive: boolean;
  classes: string;
  isSoloPlaylist: boolean;
  onEnded: () => void;
  onError: () => void;
  /**
   * Frame-locked sync (2026-07-28) — when these are provided AND the
   * conductor is locked AND this slide is the timeline's current item,
   * a servo locks the media clock to the shared timeline slot
   * (docs/research/2026-07-28-multiscreen-sync/00-DESIGN.md §6).
   * Passed as refs (stable identities) so servo updates never re-render
   * the slide. All optional — absent = exact legacy behavior.
   */
  syncItemIndex?: number;
  syncActiveRef?: { current: boolean };
  syncPosRef?: { current: TimelinePosition | null };
  /** Playlist length — the preroll effect needs to know whether THIS
   *  slide is the timeline's next-up item. */
  syncItemCount?: number;
  /** 2026-07-01 — fires on the first real decoded frame. Lets the parent
   *  clear its "every item has failed" tracker on genuine playback, not
   *  just on mount (a video can mount fine and still fail to decode). */
  onPlaying?: () => void;
  videoKey: string;
  /**
   * 2026-05-05 — per-item mute override. When false, the <video> element's
   * muted attribute is omitted so the clip plays with sound. The Android
   * Player WebView already has mediaPlaybackRequiresUserGesture=false,
   * so unmuted autoplay works on the kiosk. On the web preview (regular
   * Chrome without that flag) the play() promise will reject if the
   * browser blocks autoplay-with-sound — caught silently below; operator
   * sees a paused first frame, but kiosk plays normally.
   */
  muted?: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);

  // Default to muted=true if undefined (matches pre-2026-05-05 behavior
  // for any manifest that doesn't include the field, e.g. cached
  // service-worker payloads from before the column existed).
  const isMuted = muted !== false;

  // A published rendition can replace the URL under the same playlist item
  // ID. Changing src reopens and pauses the element; activation must replay it.
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (isActive) {
      // Reset to start when becoming active so a previous play that
      // ended at duration doesn't replay from the end. For initial
      // mount, currentTime is already 0 — this is a no-op.
      // Frame-locked sync: a late joiner activates MID-slot — seek to the
      // shared timeline offset instead of 0 so it lands in phase at once.
      try {
        let startMs = 0;
        const pos = syncPosRef?.current;
        if (syncActiveRef?.current && pos && pos.index === syncItemIndex) {
          const fileDurMs = Number.isFinite(v.duration) && v.duration > 0 ? v.duration * 1000 : null;
          startMs = videoTargetMs(pos.offsetInItemMs, fileDurMs);
        }
        v.currentTime = startMs / 1000;
      } catch { /* some browsers reject if not ready */ }

      // 2026-05-05 — explicitly set `muted` as a property (in addition
      // to the JSX prop) so the autoplay-fallback below can flip it
      // imperatively without React re-render lag. React updates the
      // attribute but the video element's `muted` IDL property is
      // what the play() permission check actually reads.
      v.muted = isMuted;

      // Play() returns a promise on modern browsers. For muted videos
      // it always succeeds. For UNMUTED videos Chrome's autoplay
      // policy will reject unless:
      //   (a) the user has interacted with the page, OR
      //   (b) the document has the
      //       `mediaPlaybackRequiresUserGesture=false` flag set
      //       (Android Player WebView does this — see MainActivity.kt).
      //
      // When the play() promise rejects on an unmuted video, fall
      // back to muted-autoplay so the operator at least sees the
      // video PLAYING (silent first frame is worse than nothing).
      // The page-level user-gesture listener below will retry
      // unmute on the first click/key/touch.
      const p = v.play();
      if (p && typeof p.catch === 'function') {
        p.catch((err: any) => {
          if (!isMuted) {
            // eslint-disable-next-line no-console
            console.warn('[Player] autoplay-with-sound blocked, falling back to muted:', err?.name || err);
            try {
              v.muted = true;
              v.play().catch(() => {});
            } catch { /* noop */ }
          }
        });
      }
    } else {
      try { v.pause(); } catch { /* noop */ }
    }
  }, [isActive, isMuted, src]);

  // Dropped-frame sample (2026-09-24) — the screen's half of "was it the file
  // or the player?". A base reading when this slide takes the glass, the
  // final delta when it leaves; the routine telemetry tick reads the tracker
  // and ships one sample per report (`video`). A read of two counters on an
  // effect the slide already has: no timer, no network, nothing that
  // advances content (sync invariant untouched).
  useEffect(() => {
    const v = videoRef.current;
    if (!isActive || !v) return;
    videoQualityTracker.attach(v, src, Date.now(), 'native');
    return () => {
      videoQualityTracker.detach(v, Date.now());
    };
    // Renditions can change without changing the item ID. Rebase counters and
    // attribute the new file's samples to its own URL after replacement.
  }, [isActive, videoKey, src]);

  // Loop-boundary probe (2026-09-29, video-loop audit F1/F2). A solo video's
  // native `loop` is a seek back to 0 — on an Android WebView the decoder
  // restarts and the picture can hold for hundreds of ms — and nothing could
  // SEE it: the quality tracker above ignores `waiting` during a seek, which is
  // exactly what a loop is. This measures the seam from
  // requestVideoFrameCallback timing (a frame reached the compositor — not a
  // camera on the panel) and feeds the telemetry `loop` block. Observer only:
  // no timer, no network, nothing that advances content. Skipped under
  // frame-locked sync, where the servo's own seeks would look like wraps.
  useEffect(() => {
    if (!isActive || !isSoloPlaylist) return;
    const v = videoRef.current as RvfcVideoElement | null;
    if (!v || typeof v.requestVideoFrameCallback !== 'function') return;
    // A backend change is a new measurement session. Retaining the previous
    // continuous session made a native comparison inherit its seam totals.
    loopBoundaryTracker.startSession('native');
    const det = new NativeWrapDetector();
    let id: number | null = null;
    let stopped = false;
    const onFrame = (_now: number, meta: FrameMeta) => {
      if (stopped) return;
      if (syncActiveRef?.current) {
        det.reset();
      } else if (meta && typeof meta.mediaTime === 'number' && typeof meta.expectedDisplayTime === 'number') {
        const ev = det.onFrame(
          {
            mediaTime: meta.mediaTime,
            expectedDisplayTime: meta.expectedDisplayTime,
            presentedFrames: typeof meta.presentedFrames === 'number' ? meta.presentedFrames : undefined,
          },
          v.duration,
        );
        if (ev) loopBoundaryTracker.record(ev);
      }
      id = v.requestVideoFrameCallback!(onFrame);
    };
    id = v.requestVideoFrameCallback(onFrame);
    return () => {
      stopped = true;
      if (id !== null) {
        try { v.cancelVideoFrameCallback?.(id); } catch { /* noop */ }
      }
    };
    // Source replacement starts a new measurement session, like the tracker.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActive, isSoloPlaylist, videoKey, src]);

  // 2026-05-05 — recover from autoplay-with-sound block on first user
  // gesture. Chrome's policy says any document-wide click / keydown /
  // pointerdown counts as a gesture and unlocks audio playback for
  // the rest of the page lifetime. Re-attempt the unmute as soon as
  // we see one. Pure no-op on the Android kiosk because the gesture
  // requirement is already disabled there.
  useEffect(() => {
    if (isMuted) return; // muted-by-design — no recovery needed
    const tryUnmute = () => {
      const v = videoRef.current;
      if (!v) return;
      if (v.muted) {
        // eslint-disable-next-line no-console
        console.log('[Player] user gesture — restoring sound');
        v.muted = false;
        const p = v.play();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      }
    };
    document.addEventListener('pointerdown', tryUnmute);
    document.addEventListener('keydown', tryUnmute);
    document.addEventListener('touchstart', tryUnmute);
    return () => {
      document.removeEventListener('pointerdown', tryUnmute);
      document.removeEventListener('keydown', tryUnmute);
      document.removeEventListener('touchstart', tryUnmute);
    };
  }, [isMuted]);

  // ── Media-stall watchdog (2026-08-30 deep audit D-2) ────────────────
  // Samples the element every 4 s while this slide is ACTIVE. Frozen
  // currentTime while nominally playing for >12 s = a stall the browser
  // never reports as an error: first episode gets ONE in-place recovery
  // (load() restarts the fetch/decode pipeline), a second episode fails
  // the item through the existing onError path — the rotation must never
  // freeze on one broken file. Under frame-locked sync onError already
  // HOLDS the slot instead of advancing (the conductor owns advancement),
  // so the sync invariant is untouched. The page-level flag makes the
  // stall visible in the render-proof hash instead of green.
  useEffect(() => {
    if (!isActive) return;
    const v = videoRef.current;
    if (!v) return;
    const detector = createMediaStallDetector();
    let recoveries = 0;
    const t = setInterval(() => {
      const verdict = detector.sample(Date.now(), {
        currentTimeMs: v.currentTime * 1000,
        decodedFrames: trackDecodedFrames ? decodedFrameCount(v) : undefined,
        paused: v.paused,
        ended: v.ended,
        seeking: v.seeking,
      });
      setActiveMediaStalled(detector.isStalled());
      if (verdict !== 'stalled') return;
      recoveries += 1;
      if (recoveries === 1) {
        console.warn('[Player] video stalled >12s with no progress — in-place recovery:', src);
        try {
          const at = v.currentTime;
          v.load(); // restart the whole fetch/decode pipeline
          v.muted = isMuted;
          try { v.currentTime = at; } catch { /* not seekable until data arrives */ }
          const p = v.play();
          if (p && typeof p.catch === 'function') p.catch(() => { /* watchdog re-evaluates */ });
        } catch { /* second episode below owns the persistent case */ }
      } else {
        console.warn('[Player] video stalled again after recovery — failing item:', src);
        setActiveMediaStalled(false);
        onError();
      }
    }, 4_000);
    return () => {
      clearInterval(t);
      setActiveMediaStalled(false);
    };
    // Reset the detector for a replacement file even when its item ID is
    // unchanged. Parent onError behavior remains stable across renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActive, videoKey, src, isMuted, trackDecodedFrames]);

  // ─── Frame-locked sync: preroll + measured start lead (tier-1) ─────
  // This slide is mounted-hidden as the timeline's NEXT item (parent
  // already mounts next videos with preload=auto). Shortly before the
  // shared boundary we start PLAYING it hidden+muted so decoded frames
  // are already flowing when the flip lands — no first-frame stall, and
  // both screens' videos begin on the boundary rather than
  // play-latency-ms after it. The preroll window adapts to THIS device:
  // play()→first-presented-frame is measured via rVFC and EWMA'd into
  // localStorage. Cleanup never pauses — either the slide activates
  // (activation effect owns it) or the parent unmounts it entirely.
  useEffect(() => {
    if (isActive || syncItemIndex === undefined || !syncActiveRef || !syncPosRef) return;
    if (!syncItemCount || syncItemCount < 2) return;
    const v = videoRef.current;
    if (!v) return;
    let prerolled = false;
    let rvfcId: number | null = null;
    const hasRvfc = typeof (v as any).requestVideoFrameCallback === 'function';
    const t = setInterval(() => {
      if (prerolled) return;
      const pos = syncPosRef.current;
      if (!syncActiveRef.current || !pos) return;
      const prevIndex = (syncItemIndex - 1 + syncItemCount) % syncItemCount;
      if (pos.index !== prevIndex) return;
      const videoLead = readStoredLeadMs(LS_SYNC_VIDEO_LEAD, 150, 1000);
      const prerollMs = Math.max(250, Math.min(1200, 250 + videoLead));
      if (pos.boundaryAtMs - pos.atMs > prerollMs) return;
      prerolled = true;
      try {
        v.muted = true; // never leak audio while hidden; activation restores
        try { v.currentTime = 0; } catch { /* not seekable yet */ }
        const playCalledAtMono = performance.now();
        const p = v.play();
        if (p && typeof p.catch === 'function') p.catch(() => { /* activation retries */ });
        if (hasRvfc) {
          rvfcId = (v as any).requestVideoFrameCallback(() => {
            const measured = performance.now() - playCalledAtMono;
            if (Number.isFinite(measured) && measured >= 0 && measured <= 2000) {
              const prev = readStoredLeadMs(LS_SYNC_VIDEO_LEAD, 150, 1000);
              storeLeadMs(LS_SYNC_VIDEO_LEAD, Math.max(0, Math.min(1000, prev * 0.7 + measured * 0.3)));
            }
          });
        }
      } catch { /* best-effort — activation still plays */ }
    }, 120);
    return () => {
      clearInterval(t);
      if (hasRvfc && rvfcId !== null) {
        try { (v as any).cancelVideoFrameCallback(rvfcId); } catch { /* noop */ }
      }
    };
    // Refs are stable; index/count constant per mounted slide.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActive, syncItemIndex, syncItemCount, src]);

  // ─── Frame-locked sync servo (2026-07-28) ──────────────────────────
  // Locks the media clock to the shared timeline slot. Measured browser
  // prior art (W3C timing / MediaSync) holds ±7ms with exactly this
  // seek + playbackRate-servo pattern — see research doc 02 §C2/§D.
  //
  //   |err| > 400ms → precise seek (+80ms lead for seek latency)
  //   |err| > 12ms  → playbackRate chase, capped ±4% (invisible; muted
  //                   signage video makes pitch moot anyway)
  //   else          → rate 1.0 (deadband)
  //
  // Measurement uses requestVideoFrameCallback where available (glass-
  // level mediaTime; shipped in Chromium 83 = the Taurus floor, but
  // feature-detected because WebView builds vary) with a currentTime
  // fallback. 250ms cadence — research: hold corrections ≥250ms to
  // avoid servo hunting. If the file is shorter than the slot the
  // target loops (offset mod file length) and error takes the shortest
  // path around the loop, so both screens loop in phase.
  useEffect(() => {
    if (!isActive || syncItemIndex === undefined || !syncActiveRef || !syncPosRef) return;
    const v = videoRef.current;
    if (!v) return;
    let stopped = false;
    let lastMediaTimeMs: number | null = null;
    let rvfcId: number | null = null;
    const hasRvfc = typeof (v as any).requestVideoFrameCallback === 'function';
    if (hasRvfc) {
      const onFrame = (_now: number, meta: any) => {
        if (stopped) return;
        if (meta && typeof meta.mediaTime === 'number') lastMediaTimeMs = meta.mediaTime * 1000;
        rvfcId = (v as any).requestVideoFrameCallback(onFrame);
      };
      rvfcId = (v as any).requestVideoFrameCallback(onFrame);
    }
    // Seek decisions live in sync/videoServo.ts (2026-09-29): never while a seek is
    // in flight, a MEASURED seek lead, and hard seeks given up for ten minutes
    // when they keep failing to land — the old blind 80 ms-lead seek looped
    // forever on slow-seeking panels and froze the picture.
    const servoState = createVideoServoState();
    const onSeeked = () => servoSeekLanded(servoState, performance.now());
    v.addEventListener('seeked', onSeeked);
    const servo = setInterval(() => {
      if (stopped) return;
      const pos = syncPosRef.current;
      if (!syncActiveRef.current || !pos || pos.index !== syncItemIndex) {
        if (v.playbackRate !== 1) v.playbackRate = 1;
        return;
      }
      const fileDurMs = Number.isFinite(v.duration) && v.duration > 0 ? v.duration * 1000 : null;
      const target = videoTargetMs(pos.offsetInItemMs, fileDurMs);
      const actual = lastMediaTimeMs !== null ? lastMediaTimeMs : v.currentTime * 1000;
      lastMediaTimeMs = null; // consumed — next presented frame refreshes it
      let err = target - actual;
      if (fileDurMs && Math.abs(err) > fileDurMs / 2) {
        // Looping slot: near the wrap the raw difference looks like ±file
        // length — take the shortest path around the loop instead.
        err = err > 0 ? err - fileDurMs : err + fileDurMs;
      }
      if (!Number.isFinite(err)) return;
      const action = servoDecide(servoState, { nowMs: performance.now(), errMs: err, targetMs: target, fileDurMs, seeking: v.seeking });
      if (servoState.justBlocked) {
        servoState.justBlocked = false;
        console.warn(`[Player Sync] this screen's seeks keep landing late (lead ${Math.round(servoState.leadMs)} ms) — hard seeks paused 10 min; chasing with playback rate only so the picture keeps moving`);
      }
      if (action.kind === 'hold') return;
      if (action.kind === 'seek') {
        try { v.currentTime = action.toMs / 1000; } catch { /* not seekable yet — next tick retries */ }
        if (v.playbackRate !== 1) v.playbackRate = 1;
        return;
      }
      if (v.playbackRate !== action.rate) v.playbackRate = action.rate;
    }, 250);
    return () => {
      stopped = true;
      clearInterval(servo);
      v.removeEventListener('seeked', onSeeked);
      if (hasRvfc && rvfcId !== null) {
        try { (v as any).cancelVideoFrameCallback(rvfcId); } catch { /* noop */ }
      }
      try { v.playbackRate = 1; } catch { /* noop */ }
    };
    // syncActiveRef/syncPosRef are stable ref objects; syncItemIndex is
    // constant per mounted slide.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActive, syncItemIndex, src]);

  // 2026-05-13 — MIME-coercion for iPhone .mov files.
  //
  // iPhones produce .mov files that are actually H.264/AAC inside a
  // QuickTime container — MP4-payload-compatible bytes with the wrong
  // MIME label. Supabase serves them as `Content-Type: video/quicktime`
  // (correct per spec), but Android WebView's HTMLVideoElement refuses
  // to even *try* video/quicktime — it errors before sniffing the
  // codec. Result: operator uploads an iPhone clip, dashboard shows
  // it just fine (desktop Chrome accepts QT), kiosk shows nothing.
  //
  // Fix: when the URL looks like a .mov, render <source type="video/mp4">
  // children instead of using the bare `src` attribute. This tells the
  // browser "treat this as MP4 regardless of what the server says,"
  // and the actual H.264/AAC bytes decode fine. Doesn't help for true
  // QuickTime-only formats (DV, ProRes, etc.) but those are vanishingly
  // rare on signage. iPhone H.264-in-MOV is 99% of operator uploads.
  const isMov = /\.mov(\?|$)/i.test(src);
  return (
    <video
      ref={videoRef}
      key={videoKey}
      src={isMov ? undefined : src}
      className={classes}
      preload="auto"
      // 2026-05-13 — inline-style fallback so the video renders
      // full-screen even if Tailwind doesn't apply the parent
      // utility classes. Background:#000 was already here; the
      // position/size/object-fit lines are the new fallbacks.
      style={{
        position: 'absolute',
        top: 0, left: 0, right: 0, bottom: 0,
        width: '100%',
        height: '100%',
        // Full-screen video fills both axes by default (mediaFit.ts). Inline wins
        // over the utility class on WebViews where Tailwind may not apply.
        ...mediaFitStyle(fit),
        background: '#000',
      }}
      muted={isMuted}
      playsInline
      loop={isSoloPlaylist}
      onEnded={isSoloPlaylist ? undefined : onEnded}
      onError={onError}
      onPlaying={onPlaying}
    >
      {isMov && (
        <>
          {/* Try MP4 first (iPhone .mov is MP4-payload). Fall back to
              the raw QT mime in case some asset really is true QT. */}
          <source src={src} type="video/mp4" />
          <source src={src} type="video/quicktime" />
        </>
      )}
    </video>
  );
}

// Generate a stable device fingerprint for this physical device.
//
// PRECEDENCE (first match wins):
//   1. Preview mode (?preview=1) — returns a throw-away `preview-<random>`
//      fingerprint that starts with 'preview-'. The API ignores these so the
//      dashboard's "Open Screen in Browser" button never poisons the real
//      kiosk's heartbeat or lastPingAt.
//   2. URL ?fp= — passed by the Android APK using Settings.Secure.ANDROID_ID
//      which survives app uninstalls + reinstalls (it only rotates on
//      factory reset). This is what lets a re-sideloaded kiosk come back
//      paired without a fresh pairing dance.
//   3. URL ?deviceId= — legacy alias used by dev test paths
//   4. localStorage 'edu_device_fp' — fallback for pure browser players
//      (plain Chrome tab). Gets a random UUID on first run and sticks
//      as long as the browser profile lasts.
/**
 * Storage that never throws (2026-09-02, Android-9 Goodview handoff P1).
 * `getDeviceFingerprint` runs BEFORE the first registration call; an OEM
 * WebView with storage disabled, a full quota, or a private-mode profile
 * throws on `localStorage` access, and an uncaught throw here meant the
 * network call never happened — a screen stuck on the server-rendered
 * "Connecting…" text with nothing to say why. Reads fall back to null and
 * writes are dropped; the caller still returns a usable (session-only)
 * fingerprint so registration is attempted.
 */
function safeStorageGet(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function safeStorageSet(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* storage unavailable — session-only identity */ }
}

function getDeviceFingerprint(): string {
  const key = 'edu_device_fp';
  if (typeof window !== 'undefined') {
    // Preview mode: return a synthetic fingerprint so we don't write to
    // localStorage and never stomp the real paired device's identity.
    if (isPreviewMode()) {
      return freshDeviceIdentity('preview');
    }
    const params = new URLSearchParams(window.location.search);
    // Android APK passes the stable Android ID as ?fp=
    const apkFp = params.get('fp');
    if (apkFp && apkFp.length >= 8) {
      safeStorageSet(key, apkFp);
      return apkFp;
    }
    const idParam = params.get('deviceId');
    if (idParam) {
      safeStorageSet(key, idParam);
      return idParam;
    }
  }
  let fp = safeStorageGet(key);
  if (!fp) {
    fp = freshDeviceIdentity('device');
    safeStorageSet(key, fp);
  }
  return fp;
}

/**
 * Build the heartbeat URL with ?v=&vc= appended when the page knows
 * its APK version.
 *
 * History: up through v1.0.10 the native HeartbeatService never fired
 * because nothing in the native code wrote `device_fingerprint` or
 * `api_root` to SharedPreferences (operator 2026-04-27 caught this
 * after pushing an OTA that silently no-op'd). The web heartbeats DO
 * fire (that's why kiosks show ONLINE), so this helper threads the
 * APK version into the heartbeat URL so the server captures the
 * version regardless of whether the native service is alive.
 *
 * v1.0.11 finally fixed the prefs-write bug — once an APK >=1.0.11 is
 * installed, the native service WILL fire too. We keep this URL
 * helper because (a) it's still the only path on browser players,
 * and (b) belt-and-suspenders for older sideloaded APKs that haven't
 * been upgraded yet.
 */
/**
 * One-shot async read of the APK's `deviceInfo()`, cached into the same
 * localStorage key `resolvePlayerVersion` already reads. Exists because
 * the AND-002 bridge channel is message-passing (async) while
 * `resolvePlayerVersion` has synchronous callers. Safe to call on every
 * resolve — it self-guards after the first invocation.
 */
let deviceInfoPrimed = false;
function primeNativeDeviceInfo(): void {
  if (deviceInfoPrimed || typeof window === 'undefined') return;
  deviceInfoPrimed = true;
  if (!nativeHas('deviceInfo')) return;
  nativeCall<string>('deviceInfo')
    .then((raw) => {
      if (!raw) return;
      const info = JSON.parse(raw);
      if (info?.appVersion) {
        localStorage.setItem('edu_player_apk_version', String(info.appVersion));
      }
    })
    .catch(() => { /* browser player or old APK — sources 1 and 3 cover it */ });
}

/**
 * Resolve the player APK version from any of three sources, in order
 * of precedence. Defensive against URL-param loss on navigation /
 * page reload (operator caught us on 2026-04-27: kiosk on v1.0.11
 * but dashboard chip stuck blank).
 *
 *   1. URL ?v= / ?vc= — set by the APK via MainActivity.loadPlayer
 *   2. deviceInfo() bridge — always available on APK (returns
 *      appVersion in JSON), survives any in-page navigation
 *   3. localStorage — sticky cache so even a hard reload of the
 *      WebView keeps the version in heartbeats while we wait for
 *      the bridge to come back online
 *
 * AND-002 note: source 2 used to be a SYNCHRONOUS bridge call, and this
 * function has sync callers (buildHeartbeatUrl) that would be very
 * invasive to make async. So the bridge read is now primed once, off to
 * the side, and lands in source 3 — see primeNativeDeviceInfo. In
 * practice source 1 already covers the APK's first load (loadPlayer
 * always appends ?v=), so the only window where this differs is the
 * very first heartbeat after an in-page navigation that dropped the
 * query params on a device with an empty localStorage — and the prime
 * fills that in a microtask.
 */
function resolvePlayerVersion(): { v: string | null; vc: string | null } {
  if (typeof window === 'undefined') return { v: null, vc: null };

  // 1. URL params (initial APK URL)
  const params = new URLSearchParams(window.location.search);
  let v = params.get('v') || null;
  let vc = params.get('vc') || null;

  // 2. Native bridge — async now; result lands in localStorage below.
  primeNativeDeviceInfo();

  // 3. localStorage cache (set on any successful detection above)
  if (!v) {
    try {
      const cached = localStorage.getItem('edu_player_apk_version');
      if (cached) v = cached;
      const cachedVc = localStorage.getItem('edu_player_apk_version_code');
      if (!vc && cachedVc) vc = cachedVc;
    } catch { /* private mode / quota — fall through */ }
  }

  // Persist whatever we found for the next page load.
  try {
    if (v) localStorage.setItem('edu_player_apk_version', v);
    if (vc) localStorage.setItem('edu_player_apk_version_code', vc);
  } catch { /* tolerated */ }

  return { v, vc };
}

function buildHeartbeatUrl(apiRoot: string, fp: string): string {
  if (typeof window === 'undefined') return `${apiRoot}/api/v1/screens/status/${fp}`;
  const { v, vc } = resolvePlayerVersion();
  const qs = new URLSearchParams();
  if (v) qs.set('v', v);
  if (vc) qs.set('vc', vc);
  // v1.0.13 — Manager APK version. Player can't query Android
  // PackageManager from the WebView directly, but the native
  // MainActivity reads it via PackageManager and passes &mv= on
  // the page URL.
  // 2026-04-28 (Player v1.0.19+) — empty string is now an
  // EXPLICIT "Manager uninstalled" signal that the server uses to
  // clear the dashboard chip. Use null check (not truthy check)
  // so we forward empty values too. params.get('mv') returns
  // null when the param is absent, '' when it's empty, '1.0.3'
  // when set.
  const params = new URLSearchParams(window.location.search);
  const mv = params.get('mv');
  if (mv !== null) qs.set('mv', mv);
  const suffix = qs.toString();
  return suffix
    ? `${apiRoot}/api/v1/screens/status/${fp}?${suffix}`
    : `${apiRoot}/api/v1/screens/status/${fp}`;
}

// 2026-05-03 — Sprint 8d Android compatibility: detect device capabilities
// at boot and surface them in the device info we report to the server.
// Lets ops see per-screen "is this device modern enough to run feature X"
// at a glance, and drives the auto-fallback layer at render time.
import { detectCapabilities } from '@/lib/capabilities';

function getDeviceInfo() {
  const ua = navigator.userAgent;
  let os = 'Unknown';
  if (/android/i.test(ua)) os = 'Android';
  else if (/ipad|iphone|ipod/i.test(ua)) os = 'iOS';
  else if (/windows/i.test(ua)) os = 'Windows';
  else if (/mac/i.test(ua)) os = 'macOS';
  else if (/linux/i.test(ua)) os = 'Linux';
  else if (/cros/i.test(ua)) os = 'Chrome OS';

  let browser = 'Unknown';
  if (/edg\//i.test(ua)) browser = 'Edge';
  else if (/chrome/i.test(ua)) browser = 'Chrome';
  else if (/firefox/i.test(ua)) browser = 'Firefox';
  else if (/safari/i.test(ua)) browser = 'Safari';

  // Prefer URL-supplied native resolution (Android APK detects the
  // real physical pixel count via WindowManager.maximumWindowMetrics
  // and passes it as ?w=...&h=... — window.screen.width returns
  // DPI-scaled CSS pixels which lie by 2-3x on HiDPI displays).
  // Fall back to window.screen for plain browser players.
  let pxW = 0, pxH = 0;
  try {
    const qp = new URLSearchParams(window.location.search);
    pxW = parseInt(qp.get('w') || '0', 10) || 0;
    pxH = parseInt(qp.get('h') || '0', 10) || 0;
  } catch {}
  // 2026-10-17 — say WHICH size this is. The server keeps a known panel size
  // over a smaller report unless it is the device's own (`device`): a
  // browser-sized `window.screen` (a face, a page that lost its query) once
  // moved a 2160×3840 screen onto the 1080p copy (registered-resolution.ts).
  let resolutionSource: 'device' | 'browser' = 'device';
  if (!pxW || !pxH) {
    pxW = window.screen.width;
    pxH = window.screen.height;
    resolutionSource = 'browser';
  }

  // 2026-05-03 — capability snapshot. Lets the server know which
  // CSS / Web API / codec features this device supports, so we can
  // render per-screen diagnostics + spot devices that need attention
  // (Chromium <70, missing H.265, etc.) without combing through UAs.
  const caps = detectCapabilities();
  // eslint-disable-next-line no-console
  console.log('[Player] capabilities', {
    chromium: caps.chromiumMajor || 'unknown',
    modern: caps.modernChromium,
    containerQueries: caps.containerQueries,
    backdropFilter: caps.backdropFilter,
    h265: caps.codecH265,
    av1: caps.codecAv1,
  });

  return {
    resolution: `${pxW}×${pxH}`,
    resolutionSource,
    osInfo: os,
    browserInfo: `${browser} ${navigator.language}`,
    userAgent: ua,
    // 2026-10-24 — the zone the DEVICE is set to (telemetry): lets the
    // dashboard say "the screen itself is set to Asia/Shanghai" beside the
    // zone it actually uses (manifest `timeZone`, screenTimeZone.ts).
    deviceTimeZone: deviceTimeZoneOf(),
    chromiumVersion: caps.chromiumMajor || null,
    capabilities: {
      modernChromium: caps.modernChromium,
      containerQueries: caps.containerQueries,
      backdropFilter: caps.backdropFilter,
      hasSelector: caps.hasSelector,
      oklchColors: caps.oklchColors,
      colorMix: caps.colorMix,
      subgrid: caps.subgrid,
      codecH264: caps.codecH264,
      codecH265: caps.codecH265,
      codecVp9: caps.codecVp9,
      codecAv1: caps.codecAv1,
      imageWebp: caps.imageWebp,
      imageAvif: caps.imageAvif,
    },
  };
}

type Phase = 'registering' | 'pairing' | 'connecting' | 'playing' | 'offline' | 'emergency';

/**
 * FitToViewport — life-safety scale-to-fit (LANE 1, 2026-06-27).
 *
 * Measures the natural content size vs the available box and scales the whole
 * block DOWN (never up) with a CSS transform so the message is ALWAYS the
 * largest size that fully fits — on 960×1080 portrait, 320×1080 ribbons, 4K,
 * anything. Used by the crash-recovery cached-emergency screen below, which
 * previously rendered FIXED sizes (text-7xl headline, w-32 icon, text-3xl
 * body, p-12) centered with NO fit → a real lockdown message wrapped taller
 * than a narrow/portrait canvas and was CLIPPED top AND bottom (the exact
 * cutoff class Greg caught on the live 960×1080 LED).
 *
 * transform:scale is Chromium-83-safe (Taurus). longhand top/right/bottom/left,
 * no `inset` (apps/web/CLAUDE.md rule #10). Re-measures on resize + font load. A
 * one-frame unscaled flash self-corrects instantly.
 *
 * Mirrors the same component in apps/web/src/components/player/EmergencyOverlay.tsx
 * (kept local here so the crash boundary — a class component that can't use
 * hooks — can compose it without importing render internals).
 */
function FitToViewport({ children, padding = 40 }: { children: ReactNode; padding?: number }) {
  const outerRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const faceStage = useEmergencyFaceStage();

  useEffect(() => {
    if (faceStage) return;
    const measure = () => {
      const outer = outerRef.current;
      const inner = innerRef.current;
      if (!outer || !inner) return;
      const aw = outer.clientWidth - padding * 2;
      const ah = outer.clientHeight - padding * 2;
      // scrollWidth/Height = the UNtransformed natural size (transform is
      // visual only, doesn't change the layout box), so this never feeds back.
      const cw = inner.scrollWidth;
      const ch = inner.scrollHeight;
      if (cw <= 0 || ch <= 0 || aw <= 0 || ah <= 0) return;
      const s = Math.min(1, aw / cw, ah / ch);
      setScale(s > 0 && Number.isFinite(s) ? s : 1);
    };
    measure();
    let ro: ResizeObserver | undefined;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(measure);
      if (outerRef.current) ro.observe(outerRef.current);
      if (innerRef.current) ro.observe(innerRef.current);
    }
    const fonts = (document as { fonts?: { ready?: Promise<unknown> } }).fonts;
    if (fonts?.ready?.then) fonts.ready.then(measure).catch(() => {});
    window.addEventListener('resize', measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [children, padding, faceStage]);

  if (faceStage) return <div style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%',
    boxSizing: 'border-box', padding, overflow: 'auto', display: 'flex', flexDirection: 'column' }}>
    <div style={{ width: '100%', margin: 'auto 0', flexShrink: 0, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>{children}</div>
  </div>;

  return (
    <div
      ref={outerRef}
      style={{
        position: 'absolute',
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
      }}
    >
      <div
        ref={innerRef}
        style={{
          transform: scale < 1 ? `scale(${scale})` : undefined,
          transformOrigin: 'center center',
        }}
      >
        {children}
      </div>
    </div>
  );
}

// ─── Error boundary wraps the whole player so a single widget crash can't
// ─── black out the screen mid-emergency. On crash, we surface the cached
// ─── emergency (if any) and start a recovery countdown, then auto-reload.
class PlayerErrorBoundary extends Component<{ children: ReactNode; drillBanner?: string; drillWord?: string }, { hasError: boolean; err?: any; errInfo?: string }> {
  state = { hasError: false, err: undefined as any, errInfo: undefined as string | undefined };
  private reloadTimer: ReturnType<typeof setTimeout> | null = null;
  private reloadCount = 0;
  static getDerivedStateFromError(err: any) { return { hasError: true, err }; }
  componentDidCatch(err: any, info: any) {
    console.error('[Player] FATAL render error', err, info);
    // 2026-05-29 — report the player/renderer crash to Sentry. No-op unless
    // NEXT_PUBLIC_SENTRY_DSN is configured (Sentry.init gates on it in
    // src/instrumentation-client.ts), so this is free on a deploy without Sentry.
    // We tag it as a player renderer crash + attach the React component
    // stack so a kiosk that crash-loops in the field is diagnosable remotely
    // (closes the "Sentry UNCHECKED" item in apps/player/README.md). Wrapped
    // in try/catch so a Sentry failure can NEVER block the crash-recovery
    // reload path below — recovery is life-safety-adjacent and must proceed.
    try {
      Sentry.captureException(err, {
        tags: { surface: 'player', subsystem: 'renderer' },
        contexts: {
          react: { componentStack: String(info?.componentStack || '').slice(0, 4000) },
        },
      });
    } catch { /* never let crash reporting block crash recovery */ }
    // Surface WHAT crashed on the recovery screen — the operator can
    // read it off the kiosk and report it, turning a blind crash-loop
    // into a one-shot fix. info.componentStack names the component
    // that actually threw.
    try { this.setState({ errInfo: String(info?.componentStack || '').trim() }); } catch { /* noop */ }
    // Bound the reload CADENCE so a widget that crashes on every mount
    // can't become a tight CPU-burning crash-reload loop — but NEVER
    // stop retrying. The old behaviour parked on "Player recovering"
    // after 3 strikes, which on an unattended kiosk meant a dead screen
    // until someone physically rebooted the controller (operator hit
    // this 2026-05-19). Now: 3 fast retries, then slow self-healing
    // retries. The counter resets on a healthy unmount (React discards
    // this instance).
    try {
      const k = '__edu_player_reloadcount';
      const prev = parseInt(sessionStorage.getItem(k) || '0', 10) || 0;
      this.reloadCount = prev + 1;
      sessionStorage.setItem(k, String(this.reloadCount));
    } catch { /* sessionStorage unavailable */ }

    // 3 fast strikes (8s) clear a transient crash quickly. 4th onward:
    // keep retrying SLOWLY (90s) — never park. A slow retry self-heals
    // the moment the bad content is fixed or swapped server-side; 90s
    // is gentle enough that a hard-crashing build won't burn the CPU.
    const delayMs = this.reloadCount <= 3 ? 8_000 : 90_000;
    if (this.reloadCount > 3) {
      console.warn(`[Player] Error boundary hit ${this.reloadCount}x — slow self-heal retry every 90s`);
    }

    if (this.reloadTimer) clearTimeout(this.reloadTimer);
    this.reloadTimer = setTimeout(() => {
      // Glass continuity (2026-10-11): the next document opens on black (a
      // crash has already taken the frame), never on the splash.
      try {
        const st = safeSessionStorage();
        if (st && !isPreviewMode() && hasShownContentBefore(window.localStorage, getDeviceToken())) {
          writeUpdateCover(st, reloadCoverRecord('error-boundary', BLACK_COVER_FRAME, Date.now()));
        }
      } catch { /* the reload is the point */ }
      if (isAndroidWebView()) nativeReload();
      else if (typeof window !== 'undefined') window.location.reload();
    }, delayMs);
  }
  componentWillUnmount() {
    if (this.reloadTimer) { clearTimeout(this.reloadTimer); this.reloadTimer = null; }
    // Healthy unmount — reset the crash counter so one bad render
    // doesn't permanently pin us to the "pause auto-reload" state.
    try { sessionStorage.removeItem('__edu_player_reloadcount'); } catch {}
  }
  render() {
    if (!this.state.hasError) return this.props.children;
    const cachedEm = readCachedEmergency();
    if (cachedEm) {
      // Life-safety override survives the crash. Wrapped in FitToViewport
      // (2026-06-27, LANE 1) so the cached lockdown message is NEVER clipped
      // on a 960×1080 portrait / 320×1080 ribbon / 4K canvas — the fixed
      // sizes below (text-7xl headline, w-32 icon, text-3xl body) wrapped
      // taller than a narrow canvas and were cut off top/bottom before the
      // fit wrapper (the same cutoff class Greg caught on the live LED).
      // 2026-06-28 — size the crash-emergency root to the LED CANVAS (not the
      // 1920 frame-buffer viewport), anchored top-left, so the cached takeover
      // isn't cropped by half on a 960-wide panel during a crash. Same fix as
      // the live EmergencyOverlay. Falls back to full viewport when no override.
      const ledRaw = readCanvasOverride();
      // A folded LED: the crash board fits ONE face (ledFold.ts).
      let ledFaceH = ledRaw.h;
      try { if (ledRaw.h) ledFaceH = foldedCanvasHeight(ledRaw.h, window.localStorage); } catch { /* storage denied */ }
      const led = { ...ledRaw, h: ledFaceH };
      const faceStage = readEmergencyFaceStage();
      // 2026-10-26 — a DRILL is never red, not even from the crash boundary:
      // the same indigo the API's drill board and the dashboard use.
      const crashDrill = cachedEm.isDrill === true;
      return (
        <div
          data-edu-emergency-root="crash"
          data-edu-emergency-identity={emergencyPaintIdentity(cachedEm)}
          data-edu-emergency-drill={crashDrill ? 'true' : undefined}
          className="fixed text-white"
          style={{
            backgroundColor: crashDrill ? '#3730a3' : '#dc2626',
            position: 'fixed',
            top: 0,
            left: 0,
            ...(faceStage
              ? { width: faceStage.width, height: faceStage.height }
              : led.w && led.h
              ? { width: `${led.w}px`, height: `${led.h}px` }
              : { right: 0, bottom: 0 }),
          }}
        >
          <FitToViewport padding={40}>
            <div className="flex flex-col items-center justify-center text-center max-w-5xl">
              <AlertTriangle className="w-32 h-32 mb-8 animate-pulse" />
              {/* DISPLAY-ONLY (2026-09-21): `cachedEm.type` stays the raw
                  wire enum — this only changes the words on the glass, so an
                  EVACUATE reads "FIRE — EVACUATE" (operators look for FIRE;
                  EVACUATE is the drilled SRP word). Falsy type still falls
                  through to title/'Emergency' exactly as before. */}
              {crashDrill && (
                <p className="text-3xl font-black uppercase tracking-wider mb-4 break-words">{this.props.drillBanner || 'DRILL — THIS IS A DRILL'}</p>
              )}
              <h1 className="text-7xl font-black uppercase tracking-wider mb-6 break-words">{(String(cachedEm.type || '').toUpperCase() === 'EVACUATE' ? 'FIRE — EVACUATE' : cachedEm.type) || cachedEm.title || 'Emergency'}{crashDrill ? ` ${this.props.drillWord || 'DRILL'}` : ''}</h1>
              {cachedEm.textBlob && <p className="text-3xl font-bold whitespace-pre-wrap break-words">{cachedEm.textBlob}</p>}
              <p className="text-sm mt-12 opacity-70">Player recovering — reloading shortly</p>
            </div>
          </FitToViewport>
        </div>
      );
    }
    // Glass continuity (2026-10-11): a paired screen that has shown content
    // is customer glass — the crash is logged and reported (Sentry, console),
    // never drawn. Black until the reload above, which opens under a black
    // cover. Unpaired / first-run screens keep the diagnostic panel.
    let customerGlass = false;
    try { customerGlass = !isPreviewMode() && hasShownContentBefore(window.localStorage, getDeviceToken()); } catch { /* storage denied */ }
    if (customerGlass) {
      return (
        <div
          data-edu-glass-hold="crash"
          aria-hidden="true"
          style={{ position: 'fixed', top: 0, left: 0, width: 'var(--led-w, 100vw)', height: 'var(--led-h, 100vh)', background: '#000' }}
        />
      );
    }
    const e: any = this.state.err;
    const errMsg = (e && (e.message || String(e))) || 'Unknown error';
    const stackHead = String(e?.stack || '')
      .split('\n').slice(1, 4).map((s: string) => s.trim()).filter(Boolean).join('\n');
    const compHead = String(this.state.errInfo || '')
      .split('\n').map((s: string) => s.trim()).filter(Boolean).slice(0, 6).join('\n');
    return (
      <div className="fixed top-0 right-0 bottom-0 left-0 bg-slate-950 text-white flex flex-col items-center justify-center p-8">
        <Loader2 className="w-12 h-12 text-amber-500 animate-spin mb-4" />
        <h2 className="text-xl font-bold mb-2">Player recovering…</h2>
        <p className="text-slate-400 text-sm mb-4">Reloading automatically…</p>
        {/* Diagnostic panel — names WHAT threw so an operator can read
            it off the screen and report it. Only ever visible on a
            crash; a healthy player never renders this boundary. */}
        <div
          className="w-full max-w-3xl text-left bg-black/60 border border-slate-700 rounded-lg p-3 overflow-auto"
          style={{ maxHeight: '42vh' }}
        >
          <div className="text-[11px] font-bold uppercase tracking-wide text-rose-400 mb-1">What crashed</div>
          <div className="text-[12px] font-mono text-rose-200 break-words whitespace-pre-wrap">{errMsg}</div>
          {stackHead && (
            <div className="text-[10px] font-mono text-slate-400 mt-2 break-words whitespace-pre-wrap">{stackHead}</div>
          )}
          {compHead && (
            <div className="mt-2">
              <div className="text-[10px] font-bold text-amber-400/90 mb-0.5">component trail</div>
              <div className="text-[10px] font-mono text-amber-300/80 break-words whitespace-pre-wrap">{compHead}</div>
            </div>
          )}
        </div>
      </div>
    );
  }
}

/**
 * 2026-12-11 — the Foldable LED's bottom face (foldMirror.ts). Runs while the
 * root carries `data-led-fold` (set by the boot pin and the manifest canvas
 * block); the face size is the pinned canvas. Owns one element of its own on
 * <body>, outside React. Not in an admin preview.
 */
function useFoldMirror(): void {
  useEffect(() => {
    if (typeof document === 'undefined' || isPreviewMode()) return;
    const root = document.documentElement;
    let mirror: FoldMirror | null = null;
    const apply = () => {
      try {
        if (!root.hasAttribute(LED_FOLD_ATTR)) {
          mirror?.stop();
          mirror = null;
          return;
        }
        const css = getComputedStyle(root);
        const w = parseFloat(css.getPropertyValue('--led-w'));
        const h = parseFloat(css.getPropertyValue('--led-h'));
        if (!(w > 0) || !(h > 0)) return;
        if (mirror) mirror.resize(w, h);
        else mirror = startFoldMirror(document, w, h);
      } catch (e) {
        console.warn('[Player] folded LED mirror:', (e as Error)?.message);
      }
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(root, { attributes: true, attributeFilter: [LED_FOLD_ATTR, 'style'] });
    return () => {
      observer.disconnect();
      mirror?.stop();
    };
  }, []);
}

export default function PlayerPageWrapper() {
  useFoldMirror();
  const emergencyMonitor = useRef<EmergencyPaintMonitorRefs>({
    watcher: { current: null }, expectedIdentity: { current: null },
    screenId: { current: null }, manifestOkAt: { current: 0 },
  }).current;
  useEmergencyPaintMonitor(emergencyMonitor, {
    disabled: isPreviewMode,
    post: async (proof, hash) => {
      const token = getDeviceToken();
      const id = emergencyMonitor.screenId.current;
      if (!token || !id) return 204;
      const { res, json } = await requestControlPlane(`${getApiRoot()}/api/v1/screens/${id}/render-proof`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ frames: proof.frames, hash, contentKind: 'emergency', emergencyProof: proof }),
      }, 2_000);
      return { status: res.status, emergencyPaintAccepted: (json as { emergencyPaintAccepted?: boolean } | null)?.emergencyPaintAccepted };
    },
  });
  // The boundary is a class (no hooks): hand it the drill words so a cached
  // DRILL surviving a crash says so in the operator's language (en/es/zh).
  const tBoundary = useTranslations('emergency');
  return (
    <PlayerErrorBoundary drillBanner={tBoundary('drill.playerBanner')} drillWord={tBoundary('drill.drill')}>
      <PlayerPage emergencyMonitor={emergencyMonitor} />
    </PlayerErrorBoundary>
  );
}


function bootContentSample(state: { rendering: boolean; sig: string; video?: boolean }, documentFrames: number) {
  if (displayEmergencyHoldRaised()) return undefined;
  if (!state.rendering) return undefined;
  if (state.sig.startsWith('pending|em:')) return undefined;
  if (nativeSharedVideoEvidence.isSelected()) {
    if (!nativeSharedVideoEvidence.hasFreshFrames(Date.now())) return undefined;
    return { hash: state.sig, frames: nativeSharedVideoEvidence.frameCount() };
  }
  if (isActiveMediaStalled()) return undefined;
  // The quality tracker owns only the active video; a hidden standby does
  // not supply evidence. Static content retains compositor paint evidence.
  const decoded = videoQualityTracker.presentedFrames();
  if (state.video && decoded === null) return undefined;
  const frames = decoded ?? documentFrames;
  return frames > 0 ? { hash: state.sig, frames } : undefined;
}

function PlayerPage({ emergencyMonitor }: { emergencyMonitor: EmergencyPaintMonitorRefs }) {
  const emergencyFaceStage = useEmergencyFaceStage();
  const tEmergency = useTranslations('emergency');
  const tPlayerMenu = useTranslations('playerMenu');
  const tSplash = useTranslations('playerSplash');
  const tTouch = useTranslations('touchPlayer');
  const emergencyRenderHold = useSyncExternalStore(subscribeDisplayEmergencyHold, displayEmergencyHoldRaised, () => false);
  const emergencyPlaybackHold = useSyncExternalStore(subscribeDisplayEmergencyHold, displayEmergencyPlaybackHeld, () => false);
  // 2026-11-02: the app refused banner posture (its native video could not be
  // proven correct under a banner) — the broadcast is shown as a full takeover.
  const emergencyBannerRefused = useSyncExternalStore(subscribeDisplayEmergencyHold, displayEmergencyBannerRefused, () => false);
  const [broadcastLayout, setBroadcastLayout] = useState<BroadcastLayout | null>(null);
  const onBannerLayoutChange = useCallback((next: BroadcastLayout | null) => {
    setBroadcastLayout(previous => previous?.width === next?.width && previous?.height === next?.height && previous?.bannerHeight === next?.bannerHeight ? previous : next);
  }, []);
  // 2026-11-23 — the layout the DOM now carries, for a native view measured
  // in canvas coordinates (Website Tabs; broadcastLayout.ts). A layout effect,
  // so it agrees with the committed transform before any passive measure runs.
  useLayoutEffect(() => { publishBroadcastLayout(broadcastLayout); }, [broadcastLayout]);
  const emergencyPaintWatcherRef = emergencyMonitor.watcher;
  const emergencyExpectedIdentityRef = emergencyMonitor.expectedIdentity;
  // Preserve the last authenticated reconcile across the error boundary so
  // a crash fallback's paint cannot imply fresh server confirmation.
  const lastManifestOkAtRef = emergencyMonitor.manifestOkAt;
  const [phase, setPhase] = useState<Phase>('registering');
  // 2026-05-13 — ref-mirror of phase so callbacks captured by long-
  // running timers (bundle-drift watcher, sustained-failure recovery,
  // anything that fires from a setTimeout/setInterval) can read the
  // CURRENT phase without restarting the effect on every transition.
  // Bound below in a tiny useEffect that just syncs the ref.
  const phaseRef = useRef<Phase>('registering');
  const offlineBootRef = useRef<SavedManifest | null>(null);
  const playbackManifestRef = useRef<{ m: any; fromCache: boolean } | null>(null);
  const registeredScreenRef = useRef<string | null>(null);
  const manifestIdentityGenerationRef = useRef(0);
  const serverUnpairedRef = useRef(false);
  useEffect(() => { phaseRef.current = phase; }, [phase]);

  // A deployment is not an instruction to interrupt live content. Detect
  // bundle drift for idle activation only; operator REFRESH_WEB and actual
  // failure recovery retain their separate, authenticated paths.
  const bundleDriftSinceRef = useRef<number | null>(null);
  // Reload-loop floor: epoch ms of the last bundle-drift reload we fired.
  // Guarantees we NEVER reload more than once per MIN_BUNDLE_RELOAD_GAP_MS
  // for the bundle-drift reason — so even if the server SHA never
  // converges (regional CDN skew, a build-info env var that drifts), the
  // kiosk degrades to "reload at most every ~10 min", not a crash-loop.
  const lastBundleReloadAtRef = useRef<number>(0);
  const MIN_BUNDLE_RELOAD_GAP_MS = 10 * 60 * 1000; // 10 min

  // 2026-05-15 — Web→Native liveness heartbeat. Operator (2026-05-15):
  // "i just saw my player disconnect and then start playing the url
  // content again". The Android shell has a watchdog timer
  // (MainActivity.watchdogTicker) that force-reloads the WebView if
  // `lastSuccessfulLoadAtMs` is more than 10 minutes stale. That
  // field was ONLY updated by `onPageFinishedOk` — which fires once
  // at boot and never again during continuous playback. So every
  // healthy long-running player got force-reloaded every ~10 min:
  // visible to operators as the page disconnecting + restarting the
  // playlist from item 0.
  //
  // Fix: from the web side, ping `EduCmsNative.heartbeat()` every
  // 60 s. The native bridge (WebAppBridge.heartbeat → MainActivity's
  // onWebHeartbeat) updates the same `lastSuccessfulLoadAtMs` field
  // the watchdog reads, so as long as our JS event loop is alive
  // the watchdog never trips. If the JS truly hangs (renderer
  // crash, infinite freeze), heartbeats stop arriving and the
  // watchdog correctly recovers after the 10-min timeout — the
  // safety net stays intact.
  //
  // Cadence: 60 s is well under the 10-min watchdog window, ~9×
  // safety margin against burst-network outages or main-thread
  // hiccups. Zero overhead (just a JS-to-native function call).
  // Browser-only sessions (no APK) skip silently — the bridge is
  // undefined.
  //
  // 2026-09-02 (efficiency program P0-1) — this heartbeat now ALSO carries
  // `telemetryOk`, and the ref below is where it comes from. See the
  // `telemetryOk` comment inside the tick for what the APK does with it.
  // Declared here rather than beside the telemetry effect because this
  // mount-once closure reads it and a `const` must exist first; the
  // telemetry effect writes it.
  const telemetryLastPostAtRef = useRef<number | null>(null);
  useEffect(() => {
    const tick = () => {
      // 2026-08-30 (reliability program W2-4, web half) — on APK ≥ 1.1.7 the
      // heartbeat carries a `syncOk` verdict: "my authenticated manifest
      // reconcile succeeded within the last 10 minutes". A player wedged in
      // an auth-dead loop keeps its JS event loop alive, so the legacy
      // heartbeat kept certifying it to the native watchdog forever (the
      // G43 failure). With syncOk=false sustained 30 min, the native side
      // force-reloads — a fresh boot re-registers and recovers. Pre-1.1.7
      // APKs only expose heartbeat(); a raw JS bridge call with a mismatched
      // arity would not dispatch, so feature-detect and fall back.
      // C-P0-1 web half (2026-08-30): OFFLINE with content on glass is NOT
      // a sync failure — it is the operator's sacred case ("once content is
      // live, it stays live... even if the damn internet drops"). Without
      // this, a day-long outage read as syncOk:false and the native content
      // watchdog reload-cycled a happily-playing cached screen every 30
      // minutes (including cached EMERGENCIES). navigator.onLine is
      // conservative in the right direction: false means definitely
      // offline; true still requires a fresh manifest.
      const manifestFresh =
        lastManifestOkAtRef.current > 0 &&
        Date.now() - lastManifestOkAtRef.current < 10 * 60_000;
      // Deepest-audit R-P0-01 residual (2026-08-30): the offline case alone
      // left a hole — network UP but API down (Railway outage, venue DNS
      // poisoning) read syncOk:false while cached content played, and the
      // native content watchdog would reload a healthy screen every 30 min.
      // The operator rule is about CONTENT, not connectivity: content on
      // the glass is never interrupted by a sync-staleness reload, full
      // stop. The G43-class deadlock this watchdog exists for showed NO
      // content (idle:connecting) and is still caught.
      // renderStateRef.current.rendering is the existing single source of
      // "operator content OR an emergency is on the glass" (it feeds the
      // render proof) — and it's a ref, safe inside this mount-once closure
      // where raw state like playbackStopped would be stale.
      const emergencyPaint = emergencyPaintWatcherRef.current?.current();
      const contentOnGlass = displayEmergencyHoldRaised() || emergencyExpectedIdentityRef.current || emergencyPaint
        ? emergencyPaint?.painted === true
        : renderStateRef.current.rendering && (!nativeSharedVideoEvidence.isSelected() || nativeSharedVideoEvidence.hasFreshFrames(Date.now()));
      const syncOk = manifestFresh || contentOnGlass;
      // On the registering/pairing splash there is legitimately no manifest
      // to reconcile — stay on the legacy heartbeat so the native content
      // watchdog stays dormant instead of reload-cycling a screen that is
      // waiting for an operator to type the pairing code.
      const pastPairing =
        phaseRef.current !== 'registering' && phaseRef.current !== 'pairing';
      // ── `telemetryOk` (2026-09-02, efficiency program P0-1) ───────────
      //
      // "The web bundle's own once-a-minute telemetry POST reached the
      // server recently." APK ≥ 1.1.17 uses it to drop its OWN status
      // heartbeat from 60 s to a 5-minute liveness floor, because the two
      // were writing the SAME `lastPingAt` column from two processes —
      // 2,880 duplicate requests per screen per day.
      //
      // ⚠️ IT RIDES THE EXISTING METHOD ON PURPOSE. `heartbeatV2` already
      // documents that unknown keys are ignored, so this needs no new bridge
      // method and therefore no three-file atomic contract, no KNOWN_METHODS
      // exclusion and no fleet-floor gate — an APK older than 1.1.17 simply
      // ignores the key and keeps its current cadence, which is correct
      // behaviour, not a degradation.
      //
      // ⚠️ AND IT IS NOT A LIVENESS CLAIM (player rule 5). It says the web
      // reported, nothing more. The APK does not stop reporting on it — it
      // slows down — so if this page dies entirely, the native 5-minute
      // floor still proves the Android process is alive and the fleet still
      // sees the screen. Two independent facts, two independent reporters.
      const telemetryOk =
        telemetryLastPostAtRef.current !== null &&
        Date.now() - telemetryLastPostAtRef.current < 3 * 60_000;
      if (pastPairing && nativeHas('heartbeatV2')) {
        nativeFire('heartbeatV2', JSON.stringify({ syncOk, telemetryOk,
          bootContent: bootContentSample(renderStateRef.current, renderFramesRef.current),
        }));
      } else {
        // No-op in the browser player — nativeFire returns false.
        nativeFire('heartbeat');
      }
    };
    tick(); // immediate so the first heartbeat lands quickly after boot
    const id = setInterval(tick, 60_000);
    return () => clearInterval(id);
  }, []);

  // Chromium-83/95/101 (NovaStar Taurus) runtime fixes — flex `gap` +
  // container-query units. 2026-08-03: the effect that used to live inline
  // here moved verbatim into `useTaurusPolyfills` so `/board`, `/ribbon` and
  // `/scorebug` — which render this same widget tree and are in the
  // taurus-safety gate's SCAN_DIRS for exactly that reason — can mount it too
  // instead of silently going without. Same behaviour, one implementation.
  useTaurusPolyfills();

  const [storageEstimate, setStorageEstimate] = useState<PlayerStorageEstimate | null>(null);
  const storageInfo = storageEstimateText(storageEstimate);

  // One-shot admin-token handoff for preview mode. The dashboard appends
  // `#t=<jwt>&o=<portrait|landscape>` when opening the Preview link.
  // Fragments aren't sent to servers or included in referrer headers —
  // safer than a query param. We capture the value on mount, immediately
  // wipe the hash from the URL, and keep the token in a ref so it's
  // available to fetchContent without being serializable state.
  const previewHandoffTokenRef = useRef<string | null>(null);
  const [previewOrientation, setPreviewOrientation] = useState<'portrait' | 'landscape'>('landscape');
  // 2026-05-24 — per-screen orientation lock. Mirrors the manifest's
  // orientation field; applies via:
  //   1. native bridge setOrientation() FIRST (Android setRequestedOrientation)
  //   2. CSS transform:rotate body fallback if the ROM ignored step 1
  //      (detected by window.innerWidth/innerHeight not matching after ~2s)
  // PORTRAIT-preview-mode users (?orientation=portrait in URL) bypass
  // this and use the existing previewOrientation path.
  const [nativeSharedDescriptor, setNativeSharedDescriptor] = useState<NativeSharedVideoDescriptor | null>(null);
  // 2026-10-12 — per-face native video engine (protocol 2, nativeSharedVideo.ts).
  // The descriptor is per SCREEN; the protocol is what this APK proved it speaks.
  const [nativeVideoDescriptor, setNativeVideoDescriptor] = useState<NativeVideoDescriptor | null>(null);
  // The same, for callbacks and timers that cannot read state (native-first).
  const nativeVideoDescriptorRef = useRef<NativeVideoDescriptor | null>(null);
  nativeVideoDescriptorRef.current = nativeVideoDescriptor;
  const [nativeVideoProtocol, setNativeVideoProtocol] = useState<1 | 2 | 3 | null>(null);
  const nativeSkipLogged = useRef(false);
  // ── NATIVE-FIRST (design docs/design/NATIVE-FIRST-ONE-STORE.md, owner D1) ──
  // One controller per page DOCUMENT (its lease, the app's last v4 facts, the
  // 500 ms poll while a session matters). Inert unless the app advertises
  // protocolMax ≥ 4 (it does only when its class table / the lead's
  // PLAYER_NATIVE_FIRST switch allow native-first), so every other screen
  // keeps today's path byte for byte. The page re-renders only when a fact a
  // decision reads changes (`nativeFirstSig`), never on every poll.
  const nativeFirstFaceRef = useRef<NativeFirstFace | null>(null);
  const [nativeFirstSig, setNativeFirstSig] = useState('');
  // Bumped when a native-first end blocks / settles / refuses a file: re-decide
  // (the render reads the block store and the settle rule afresh).
  const [, setNativeFirstRev] = useState(0);
  // The decision line is logged once per change of (engine, reason, yield).
  const nativeFirstDecisionLogged = useRef('');
  // The app store's real download (§6 `store.downloading`) for the splash and
  // the cache report, on a store-mode face; the worker's drive otherwise.
  const [storeDownload, setStoreDownload] = useState<{ name: string; bytesLoaded: number; bytesTotal: number | null } | null>(null);
  // The first `sharedVideoState` read has SETTLED (answered, refused or timed
  // out). Until then a native-enrolled face mounts nothing for its descriptor's
  // video: a web-first takeover started in that gap would send a v2 prepare
  // into a v4 session the app may already be presenting (a reload), and its
  // stop would release it. Bounded by the read's own 2 s budget.
  const [nativeFirstReady, setNativeFirstReady] = useState(false);
  /** Template zones already reported as `zone-overlap` this document (codes only, once each). */
  const nativeOverlapLogged = useRef(new Set<string>());
  // ── Protocol 3 (2026-10-12, nativeZones.ts): positioned native slots for
  // mixed playlists and template VIDEO zones. `nativeHoles` is the set of
  // slots whose native picture is on glass right now, each with the hole to
  // cut in the owner's backdrop (null = the whole media root); the owners
  // paint opaque everywhere else. `nativeLinger` keeps a just-ended native
  // slide mounted while its last frame sits behind the next slide's fade.
  const [nativeVideoItems, setNativeVideoItems] = useState<NativeVideoItemsDescriptor | null>(null);
  const [nativeHoles, setNativeHoles] = useState<Record<string, NativeHoleRect | null>>({});
  const [nativeAttempts, setNativeAttempts] = useState<Record<string, number>>({});
  const [nativeLinger, setNativeLinger] = useState<Record<string, true>>({});
  const nativeHoleOpen = Object.keys(nativeHoles).length > 0;
  const onNativeHole = useCallback((slot: string, open: boolean, rect: NativeHoleRect | null) => {
    setNativeHoles(prev => {
      if (!open) {
        if (!(slot in prev)) return prev;
        const next = { ...prev };
        delete next[slot];
        return next;
      }
      const cur = prev[slot];
      if (slot in prev && JSON.stringify(cur) === JSON.stringify(rect)) return prev;
      return { ...prev, [slot]: rect };
    });
  }, []);
  const onNativeLinger = useCallback((slot: string, lingering: boolean) => {
    setNativeLinger(prev => {
      if (lingering ? prev[slot] : !prev[slot]) return prev;
      const next = { ...prev };
      if (lingering) next[slot] = true; else delete next[slot];
      return next;
    });
  }, []);
  const onNativeAttempt = useCallback((slot: string, n: number) => {
    setNativeAttempts(prev => (prev[slot] === n ? prev : { ...prev, [slot]: n }));
  }, []);
  /** The page rotated `body` 90° because the ROM ignored PORTRAIT (the orientation effect below). */
  const bodyRotatedByFallback = () => {
    try { return typeof document !== 'undefined' && document.body.style.cssText.includes('rotate(90deg)'); } catch { return false; }
  };
  const nativeViewport = () => ({ w: typeof window !== 'undefined' ? window.innerWidth : 0, h: typeof window !== 'undefined' ? window.innerHeight : 0 });
  const nativeSlotBlocked = (sha256: string, faceIndex: number) => {
    try { return nativeVideoBlocked(window.localStorage, sha256, faceIndex, Date.now()); } catch { return false; }
  };
  const scalerLayoutRef = useRef<{ scale: number; align: 'center' | 'left' }>({ scale: 0, align: 'center' });
  const templateRootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Ordinary browsers remain inert. On an APK, discover a late-injected
    // bridge within a bounded startup window while browser content plays.
    if (!isAndroidWebView() && !nativeHas('sharedVideoState')) return;
    return discoverNativeVideoProtocol({
      has: () => nativeHas('sharedVideoState'),
      // 2026-11-23 — the same boot read also says whether the app transforms
      // its native site views under a banner itself (broadcastLayout.ts).
      state: () => nativeCall('sharedVideoState').then((reply) => { noteNativeBannerSupport(reply); return reply; }),
    }, setNativeVideoProtocol);
  }, []);
  useEffect(() => {
    // Native-first: the browser player stays inert. On an APK, read the app's
    // v4 facts once at boot (§4.3: a page never treats "I just booted" as
    // "nothing is on glass"), then re-read on the existing 15 s cache cadence
    // (§6: the store's `generation`) — only while this face has a native
    // descriptor or the app speaks v4, so the rest of the fleet pays nothing.
    // A display surface keeps its timers off-focus (perf-allow: the player is
    // the screen, not a dashboard tab).
    if (!isAndroidWebView() && !nativeHas('sharedVideoState')) return;
    const face = nativeFirstFaceRef.current ?? (nativeFirstFaceRef.current = new NativeFirstFace({
      has: (m) => nativeHas(m),
      fire: (m, arg) => nativeFire(m, arg),
      // 2026-11-24 — also the banner-support note, in case the boot discovery read timed out (broadcastLayout.ts).
      state: () => nativeCall('sharedVideoState').then((reply) => { noteNativeBannerSupport(reply); return reply; }),
    }));
    const unsubscribe = face.subscribe((facts) => {
      setNativeFirstSig(nativeFirstDecisionSignature(facts));
      // The store's real download, for the splash's bar (§6). Bounded, set only on change.
      const dl = facts?.store?.mode === 'active' ? facts.store.downloading : null;
      const d = nativeVideoDescriptorRef.current;
      setStoreDownload((prev) => {
        if (!dl) return prev === null ? prev : null;
        const name = d && d.asset.sha256.startsWith(dl.sha8) ? (d.asset.url.split('?')[0].split('/').pop() || 'video') : 'video';
        const total = dl.bytesTotal > 0 ? dl.bytesTotal : null;
        if (prev && prev.name === name && prev.bytesLoaded === dl.bytesLoaded && prev.bytesTotal === total) return prev;
        return { name, bytesLoaded: dl.bytesLoaded, bytesTotal: total };
      });
    });
    void face.read().finally(() => setNativeFirstReady(true));
    const tick = setInterval(() => {
      // Never before the page has decided: a live page that keeps polling
      // without adopting is released by the app after 60 s (stream B).
      if (!nativeFirstDecidedRef.current) return;
      if (nativeVideoDescriptorRef.current || (face.facts?.protocolMax ?? 0) >= NATIVE_FIRST_PROTOCOL) void face.read();
    }, 15_000);
    return () => { unsubscribe(); clearInterval(tick); };
  }, []);
  const [manifestOrientation, setManifestOrientation] = useState<'LANDSCAPE' | 'PORTRAIT' | 'AUTO' | null>(null);

  // 2026-05-26 — content tile-repeat for LED ribbons. Operator picks
  // 1..12 from the dashboard. > 1 means the player wraps the playback
  // surface in a horizontal flex grid with N children, each rendering
  // the same playlist item. Use case: a 40ft ribbon with repeats=4
  // shows the same score/sponsor/celebration every 10ft so it stays
  // visible from any viewing angle. Default 1 = no tiling (normal
  // full-canvas render).
  const [manifestRepeats, setManifestRepeats] = useState<number>(1);

  // 2026-05-27 — operator-selected hardware model (Goodview EP6N, ECBox,
  // Taurus, Pi5, etc.) from /screens/:id/manifest. Drives hardware-
  // specific UI gating in KioskSplash (e.g. the "LED canvas not set"
  // banner only appears on LED-controller hardware; LCD-direct boxes
  // like the EP6N don't need it). null = legacy / unset (safe default
  // — show the LED banner). Older APKs / manifests without the field
  // leave this null, identical to today.
  const [manifestHardwareModel, setManifestHardwareModel] = useState<string | null>(null);

  // 2026-05-27 — EP6N dual-RS232 + GPIO wiring. The manifest's
  // `wiring` field comes from `Screen.config.wiring`. CtsBridge reads
  // this prop and opens the right number of native serial ports with
  // the right parser per port. Null = legacy single-port behavior.
  const [manifestWiring, setManifestWiring] = useState<{
    rs232_1?: 'cts' | 'streamdeck' | 'aux' | 'off';
    rs232_2?: 'cts' | 'streamdeck' | 'aux' | 'off';
  } | null>(null);

  // 2026-06-01 — which scoreboard console drives this screen, from
  // `Screen.config.consoleProfile` (surfaced on the manifest). Selects
  // BOTH the serial settings AND the default tty: Gen 6 / Daktronics →
  // native /dev/ttyS1; WTTC → USB-serial /dev/ttyUSB0. Passed to
  // CtsBridge; undefined = its built-in default ('cts-gen6'), so every
  // existing install is unchanged. The literal union mirrors the
  // package's ConsoleProfileId (kept in sync with the manifest allow-list
  // below) so we avoid importing the package into the player bundle.
  const [manifestConsoleProfile, setManifestConsoleProfile] = useState<
    'cts-gen6' | 'cts-gen7' | 'cts-wttc' | 'daktronics-allsport' | undefined
  >(undefined);

  // K12-F32 — the game this box's scoreboard console feeds, from the
  // manifest's `scoreboardConsole` block (set in the game's console: Set up
  // game → Scoreboard console). Present → the bridge mounts in MANAGED mode:
  // no kiosk URL, no feed token, the decoder for the game's sport.
  const [manifestScoreboardConsole, setManifestScoreboardConsole] =
    useState<ManagedConsoleBinding | null>(null);

  // Tag <body> with data-player-route so the debug pill in globals.css
  // ONLY appears on the kiosk player, NEVER on the dashboard. Operator
  // (2026-05-04): "your dumb fucking pill is in the app no too not just
  // the fucking player". Set on mount, cleared on unmount so SPA
  // navigation back to the dashboard hides the pill again.
  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.body.dataset.playerRoute = 'true';
    return () => {
      delete document.body.dataset.playerRoute;
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const hash = window.location.hash || '';
    if (hash) {
      try {
        // Strip the leading '#', parse as a form-urlencoded pair list.
        const params = new URLSearchParams(hash.slice(1));
        const t = params.get('t');
        if (t) previewHandoffTokenRef.current = t;
      } catch { /* bad fragment — ignore */ }
      // Clear the hash WITHOUT reloading the page so the token doesn't
      // linger in the address bar, dev-tools, or browser history. Carry the
      // entry's state forward — a `null` here dropped the Back trap's marker
      // (and Next's own bookkeeping) from the current entry.
      try {
        history.replaceState(history.state ?? null, '', window.location.pathname + window.location.search);
      } catch { /* non-fatal */ }
    }
    // Preview orientation comes through the plain query string (not the
    // fragment) — it isn't sensitive.
    const q = qp('orientation');
    if (q === 'portrait' || q === 'landscape') setPreviewOrientation(q);
  }, []);

  // Real-kiosk CSS-fallback orientation effect (2026-05-24).
  //
  // The native bridge bridge.setOrientation() already fired in
  // applyManifest — Android setRequestedOrientation should have done
  // the work. But some Goodview / NovaStar / no-name ROMs silently
  // ignore the API and stay in the firmware default.
  //
  // Detection: 2 seconds after we asked for PORTRAIT, check if
  // window.innerWidth > innerHeight. If yes, the ROM didn't rotate —
  // ⚠️ THE ROTATION IS ONLY HALF THE JOB — see setRotationViewportFix.
  // apply a body transform:rotate(90deg) so the operator at least sees
  // rotated content. Same approach the preview path uses (see below).
  //
  // LANDSCAPE asks: nothing to do — landscape is the default. AUTO
  // releases the lock; if the device sensor takes over and rotates,
  // the next manifest poll will see the new orientation regardless.
  useEffect(() => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    if (isPreviewMode()) return; // preview path owns the body in its own effect
    // ── A PINNED LED CANVAS IS AUTHORITATIVE (2026-09-02, LED Poster field
    // find). On a NovaStar TB poster the OS window is the controller's
    // 1920×1080 frame buffer — LANDSCAPE — while the glass is the pinned
    // 320×1080 column at its top-left, which is already portrait. This
    // fallback read `innerWidth > innerHeight`, decided the ROM had ignored
    // the portrait request, wiped `html.style` (taking the 320px pin and
    // --led-w/--led-h with it) and rotated the body into the middle of the
    // 1920 frame: every zone landed at x≈840–1920, off the LED — a black
    // poster the moment it paired. At an OS width of 960 the window counted
    // as portrait, nothing fired, and it "worked" — which is exactly the
    // operator's report. When a canvas pin is on the root, the canvas IS
    // the geometry; orientation must never be inferred from the window.
    const pinned = () => {
      const root = document.documentElement;
      return root.getAttribute('data-led-cfg') === '1'
        || root.getAttribute('data-led-poster') === 'auto'
        // The shell also sets this variable from the browser viewport. That
        // is not a hardware pin on a Presentation: it must retain CSS rotation.
        || (Number(qp('face') || 0) < 1 && !!root.style.getPropertyValue('--led-w'));
    };
    if (manifestOrientation !== 'PORTRAIT') {
      // Clear any prior CSS fallback so a switch from PORTRAIT → LANDSCAPE
      // doesn't leave the body rotated. Undo ONLY what the fallback set —
      // wiping `html.style` wholesale used to erase the LED canvas pin.
      const body = document.body;
      const html = document.documentElement;
      if (body.style.cssText.includes('rotate(90deg)')) {
        body.style.cssText = '';
        for (const prop of ['height', 'overflow', 'background']) html.style.removeProperty(prop);
      }
      // Always clear the companion rule, even if the body was already clean —
      // leaving it behind would pin `main` to 100% of an UNrotated body.
      setRotationViewportFix(false);
      return;
    }
    if (pinned()) {
      setRotationViewportFix(false);
      return;
    }
    const handle = window.setTimeout(() => {
      // If the native rotation took effect, innerHeight > innerWidth
      // already — no fallback needed. Otherwise, we apply the
      // body-rotation trick. Re-check the pin: the manifest that carried
      // the orientation also carries the canvas, and it may have pinned
      // the root inside this 2 s window.
      if (pinned()) return;
      const stillLandscape = window.innerWidth > window.innerHeight;
      if (!stillLandscape) return;
      const html = document.documentElement;
      const body = document.body;
      html.style.cssText = 'height:100vh;overflow:hidden;background:#000;';
      body.style.cssText = [
        'position:fixed',
        'top:50%',
        'left:50%',
        'width:100vh',
        'height:100vw',
        'transform:translate(-50%,-50%) rotate(90deg)',
        'transform-origin:center center',
        'background:#000',
        'overflow:hidden',
        'margin:0',
      ].join(';') + ';';
      // Viewport units do not follow the rotated body — without this the root
      // <main> stays at 100vh and the content letterboxes. See
      // setRotationViewportFix.
      setRotationViewportFix(true);
    }, 2000);
    return () => window.clearTimeout(handle);
  }, [manifestOrientation]);

  // Preview-only orientation simulator. In portrait preview, we rotate
  // the <body> 90° and resize it to `100vh × 100vw` so content that
  // uses `position: fixed; inset: 0` — which the player does
  // extensively — fills the rotated frame instead of the literal
  // landscape browser viewport. The `transform` on body is what
  // establishes a new containing block for fixed descendants (per CSS
  // spec) so no component code changes are needed. Only runs in
  // preview mode; real kiosks rotate via Android's system orientation
  // and never hit this path.
  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (!isPreviewMode()) return;
    const html = document.documentElement;
    const body = document.body;
    const prevHtml = html.getAttribute('style');
    const prevBody = body.getAttribute('style');
    if (previewOrientation === 'portrait') {
      html.style.cssText = 'height:100vh;overflow:hidden;background:#000;';
      body.style.cssText = [
        'position:fixed',
        'top:50%',
        'left:50%',
        'width:100vh',
        'height:100vw',
        'transform:translate(-50%,-50%) rotate(90deg)',
        'transform-origin:center center',
        'background:#000',
        'overflow:hidden',
        'margin:0',
      ].join(';') + ';';
      setRotationViewportFix(true);
    } else {
      // Explicit landscape: reset anything a portrait-preview before it
      // might have left behind (same tab, navigated between previews).
      html.style.cssText = '';
      body.style.cssText = '';
      setRotationViewportFix(false);
    }
    return () => {
      // Restore whatever was there before on unmount so hot-reloading the
      // dev server doesn't persist weird body styles into the admin UI.
      if (prevHtml == null) html.removeAttribute('style'); else html.setAttribute('style', prevHtml);
      if (prevBody == null) body.removeAttribute('style'); else body.setAttribute('style', prevBody);
      setRotationViewportFix(false);
    };
  }, [previewOrientation]);

  // Read the tenant display name from the LS branding cache if this
  // machine has ever been used as an admin browser with that tenant.
  // Pre-pair the player has no tenant scope, so this is best-effort —
  // falls back to "VenueOS" when no brand is cached.
  const [brandName, setBrandName] = useState<string>('VenueOS');
  useEffect(() => {
    try {
      const raw = localStorage.getItem('edu-cms-branding-cache-v1');
      if (raw) {
        const b = JSON.parse(raw);
        if (b?.displayName) setBrandName(b.displayName);
      }
    } catch {}
  }, []);

  // v1.0.11 OTA fix — bootstrap the native side with apiRoot + fp so
  // HeartbeatService and OtaUpdateWorker can actually hit the API.
  //
  // BACKGROUND: both services read these values from SharedPreferences
  // on every run. Up through v1.0.10 NOTHING in the native code wrote
  // them, so both services silently no-op'd. The dashboard's force-OTA
  // push went through the WebSocket → bridge.checkForUpdates() →
  // OtaUpdateWorker → exit at "api_root not set" with zero HTTP calls.
  // Operator hit this 2026-04-27 — pushed v1.0.10 to a v1.0.9 kiosk,
  // dashboard cycled fake stages, kiosk never moved.
  //
  // This effect calls a new EduCmsNative.setBootstrap(apiRoot, fp)
  // bridge method that writes both keys to prefs. Idempotent: safe to
  // call on every page load. The native side strips a trailing
  // /api/v1 if accidentally included so we can't double-prefix.
  //
  // Older APKs (v1.0.10 and below) don't expose setBootstrap on the
  // bridge — the optional-call short-circuits silently and the device
  // stays in the broken-prefs state until upgraded.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (isPreviewMode()) return; // preview tabs don't pair, never run native services
    if (!nativeHas('setBootstrap')) return; // older APK without the method
    try {
      const fp = getDeviceFingerprint();
      const apiRoot = getApiRoot();
      if (fp && apiRoot && fp.length >= 8) {
        nativeFire('setBootstrap', apiRoot, fp);
      }
    } catch (e) {
      // Bridge call failure is non-fatal — heartbeat + OTA stay in the
      // pre-fix degraded mode (web heartbeats keep working, native
      // worker stays asleep until next launch).
      // eslint-disable-next-line no-console
      console.warn('[Player] setBootstrap bridge call failed', e);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void readPlayerStorageEstimate(typeof navigator === 'undefined' ? undefined : navigator.storage)
      .then(value => { if (active) setStorageEstimate(value); });
    return () => { active = false; };
  }, []);

  // Ask the browser, once per page load, to keep this origin's storage out of
  // its automatic clean-up under disk pressure ("the emergency tier never
  // evicts" is otherwise only our own rule). No prompt, no UI; a refusal
  // changes nothing. Never from the dashboard's preview iframe.
  useEffect(() => {
    if (isPreviewMode()) return;
    void requestPersistentStorage(
      typeof navigator === 'undefined' ? undefined : navigator.storage,
      typeof navigator === 'undefined' ? '' : navigator.userAgent,
    ).then((outcome) => {
      console.log(`[Player] persistent storage: ${outcome}`);
    });
  }, []);
  const [pairingCode, setPairingCode] = useState<string | null>(null);
  const [screenId, setScreenId] = useState<string | null>(null);
  const screenIdRef = useRef<string | null>(null);
  useEffect(() => { screenIdRef.current = screenId; }, [screenId]);
  const [tenantId, setTenantId] = useState<string | null>(null);
  // Operator-facing tenant/account name — pulled from the manifest so
  // the paused (Back menu) card can show "paired with: <tenant>". The ID
  // is a UUID; the name is what the operator actually recognises.
  const [tenantName, setTenantName] = useState<string | null>(null);
  // tenantIdRef mirrors tenantId so the WebSocket effect can read it
  // without listing it as a dependency — applyManifest calls
  // setTenantId on every content sync, and a direct dep re-subscribes
  // the socket (the second WS-churn vector, after the 130fea1 fix).
  const tenantIdRef = useRef<string | null>(null);
  useEffect(() => { tenantIdRef.current = tenantId; }, [tenantId]);
  const [screenName, setScreenName] = useState<string>('');
  const [playlist, setPlaylist] = useState<any>(null);
  // playlistRef mirrors `playlist` so fetchContent can read the current
  // playlist WITHOUT taking it as a dependency. setPlaylist() builds a
  // fresh object every content sync; if fetchContent depended on
  // `playlist` its identity would change each sync, churning the
  // WebSocket + emergency-poll effects that depend on fetchContent.
  const playlistRef = useRef<any>(null);
  useEffect(() => { playlistRef.current = playlist; }, [playlist]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [lastSync, setLastSync] = useState<string | null>(null);
  // 2026-05-16 — operator-confirmed OTA. When the dashboard pushes an
  // update (CHECK_FOR_UPDATES), instead of installing immediately we
  // raise this flag and show a full-screen "Update now?" prompt. The
  // operator (or the client on a support call) clicks "Update now",
  // which calls bridge.checkForUpdates() to actually start the OTA.
  // Lets the operator say "click yes" and have the rest run itself.
  const [showUpdatePrompt, setShowUpdatePrompt] = useState(false);
  const [otaStarting, setOtaStarting] = useState(false);
  // 2026-05-13 — Canvas-size editor. NovaStar / other LED controllers
  // force a minimum frame buffer (e.g. Taurus = 1920×1080) even when
  // the LED itself is narrower (single 960×1080 poster or 320×1080
  // tower). Without an override the splash + content render to the
  // full 1920 wide and the LED only shows the top-left slice — the
  // bottom + right go off-LED. Operator resizes the canvas from this
  // editor; the next reload picks up canvasW/canvasH from URL params,
  // pins the document, and content fills the visible LED.
  const [showCanvasEditor, setShowCanvasEditor] = useState(false);
  const showCanvasEditorRef = useRef(false);
  showCanvasEditorRef.current = showCanvasEditor;
  // 2026-10-11 — the editor is opened from the Back menu's "Resize LED
  // area" button. When it closes (Cancel, or Back inside it), put the
  // remote's focus back on that button so the D-pad is parked on a real
  // control again (rule 15) instead of on <body>.
  const resizeLedButtonRef = useRef<HTMLButtonElement | null>(null);
  const canvasEditorWasOpenRef = useRef(false);
  useEffect(() => {
    if (showCanvasEditor) { canvasEditorWasOpenRef.current = true; return; }
    if (!canvasEditorWasOpenRef.current) return;
    canvasEditorWasOpenRef.current = false;
    try { resizeLedButtonRef.current?.focus(); } catch { /* focus is best-effort */ }
  }, [showCanvasEditor]);
  // v1.0.16 — visible feedback for the "Sync Now" button. Operator
  // (2026-04-27): "hitting sync does nothing it appears, not sure
  // what the button is used for". Cause: when fetchContent runs and
  // the manifest hasn't changed, the React tree doesn't re-render —
  // the operator sees no acknowledgment that the click registered.
  // Track a short-lived state we flip into 'syncing' / 'done' / 'err'
  // and let the button label reflect it for ~2s.
  const [syncFeedback, setSyncFeedback] = useState<'idle' | 'syncing' | 'done' | 'err'>('idle');
  // Stop splash state — shows a branded "playback paused" screen
  // in place of the content. The operator sees player branding +
  // Resume / Exit / Unpair buttons, NOT a dismissable black curtain.
  // exitUnavailable becomes true after handleExitApp tried every
  // known path (native bridge, window.close) and none took effect;
  // the splash then switches to a "use your remote's HOME button"
  // hint so the operator isn't left poking a broken Exit button.
  const [playbackStopped, setPlaybackStopped] = useState(false);
  // ── Glass continuity (2026-10-11) ─────────────────────────────────────
  // Has this screen put operator content on the glass (this boot or before)?
  // False at SSR and hydration (the HTML is identical for every screen); the
  // mount effect reads the persisted fact, and the first content render sets
  // it. Drives `glassQuiet` — the rule that keeps our chrome off customer
  // glass (glassContinuity.ts). `glassResolved` = the mount read happened.
  const [glassShown, setGlassShown] = useState(false);
  const glassShownRef = useRef(false);
  const [glassResolved, setGlassResolved] = useState(false);
  // Items that played on THIS page (unplayableKey) — the last-good rule.
  const provenGoodKeysRef = useRef<Set<string>>(new Set());
  // Re-mount nonce per item id: a last good file that failed is re-mounted in
  // place (a fresh element) instead of being set aside for five minutes.
  const [slideRetryNonce, setSlideRetryNonce] = useState<Record<string, number>>({});
  const lastGoodRetryRef = useRef<Map<string, { attempts: number; timer: ReturnType<typeof setTimeout> | null }>>(new Map());
  // One server answer never takes a playing screen to the pairing code.
  const identityGateRef = useRef(new IdentityVerdictGate());
  const identityConfirmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const playbackStoppedRef = useRef(false);
  playbackStoppedRef.current = playbackStopped;
  // ── The player's own question dialog (2026-10-26, Goodview 24" on site) ──
  // Unpair's "are you sure?" and the idle card's "Nothing to play yet" used
  // to be the DASHBOARD's dialog (`appConfirm` / `appAlert`): a portal the
  // remote could not reach, that the APK's Back (`edu-show-stop-overlay`)
  // never closed — Back closed the menu UNDER it, content resumed, and the
  // question stayed drawn over the content until a restart — and that sat at
  // z-index 10000, above the emergency overlay. Now: state machine in
  // `remoteConfirm.ts`, drawing + keys in `RemoteDialog.tsx`, mounted INSIDE
  // the paired card. Parked on the safe answer; Back cancels it and nothing
  // else; it closes — as "cancel" — when the surface that opened it closes or
  // an alert reaches the glass (apps/player/CLAUDE.md player rule 15).
  /** The control that opened the question — the remote is parked back on it. */
  const remoteDialogOpenerRef = useRef<HTMLElement | null>(null);
  /** Runs an answer (exactly once per question). Set by a layout effect below `handleUnpair`, re-armed after every commit. */
  const remoteDialogAnswerRef = useRef<(outcome: RemoteDialogOutcome) => void>(() => {});
  const {
    state: remoteDialog,
    stateRef: remoteDialogRef,
    dispatch: dispatchRemoteDialog,
  } = useRemoteDialog((outcome) => remoteDialogAnswerRef.current(outcome));
  // ── Screen PIN for the on-screen Unpair (2026-11-09, unpairPin.ts) ──────
  // Known from the last non-emergency manifest (`unpairPinRequired`), seeded
  // from storage for an offline boot. The SERVER verifies; this only decides
  // whether to ask first. False (no PIN) = Unpair behaves exactly as before.
  const unpairPinRequiredRef = useRef<boolean>(
    typeof window === 'undefined' ? false : readStoredUnpairPin(window.localStorage),
  );
  // 2026-12-05 — with no PIN the on-screen Unpair is closed by default on the
  // server (unpairPin.ts, rule 5): the player asks the server first and tears
  // nothing down until it says yes. True only when the manifest says the API's
  // kill switch is on (`unpairPinDefault: 'off'`): then the old order.
  const unpairDefaultOffRef = useRef<boolean>(
    typeof window === 'undefined' ? false : readStoredUnpairDefaultOff(window.localStorage),
  );
  /** The control that asked "Unpair this screen?" — the notice hands the remote back to it. */
  const unpairOpenerRef = useRef<HTMLElement | null>(null);
  /** What the one-answer "unpair it from the dashboard" notice says. */
  const [unpairBlockedReason, setUnpairBlockedReason] = useState<UnpairBlockedReason>('not-set');
  const {
    state: pinPad,
    stateRef: pinPadRef,
    dispatch: dispatchPinPad,
  } = usePinPad({
    onSubmit: (pin) => { void handleUnpair(pin); },
    // 2026-12-05 — Back on the keypad hands the remote back to "Unpair
    // device" (rule 15: focus parked, the highlight visible), after the pad
    // has left the DOM.
    onCancel: () => {
      const opener = unpairOpenerRef.current;
      unpairOpenerRef.current = null;
      requestAnimationFrame(() => {
        try {
          if (opener && opener.isConnected) opener.focus({ preventScroll: true });
        } catch { /* focus is best-effort */ }
      });
    },
  });
  // The surface that opened it went away (Resume, the menu toggled closed, or
  // the idle card turned into the menu): the question goes with it.
  useEffect(() => {
    const s = remoteDialogRef.current;
    if (s.open && !remoteSurfaceStillUp(s, playbackStopped)) dispatchRemoteDialog({ type: 'surface-closed' });
  }, [playbackStopped, dispatchRemoteDialog, remoteDialogRef]);
  // The PIN pad belongs to the Back menu / idle card that asked: any change
  // of that surface closes it (a cancel — nothing was torn down).
  useEffect(() => {
    dispatchPinPad({ type: 'close' });
  }, [playbackStopped, dispatchPinPad]);
  // ── Off-hours background update (2026-10-10) ────────────────────────────
  // What the 15-min build-info check found, and how far the background
  // preparation got. Read by the apply tick (the bundle-drift effect below)
  // and by the item-boundary hook in `advanceSlide` / the heartbeat.
  const pendingUpdateRef = useRef<{
    mine: string; theirs: string; by: 'bundleId' | 'sha'; detectedAt: number;
    /** When THIS bundle first saw a newer one (persisted; offHoursUpdate.readPendingSince). */
    pendingSince: number;
    prepared: boolean; prepareAttempts: number; preparing: boolean; boundaryArmedAt: number;
  } | null>(null);
  // Set when the window is open and the screen is waiting for the next item
  // boundary; the advance path runs it INSTEAD of advancing (the reload lands
  // where a cut would have been). Cleared by whoever consumes it.
  // The armed apply answers whether it TOOK the boundary (true = the reload is
  // underway); false = it withdrew, and the caller advances as usual.
  const updateAtBoundaryRef = useRef<(() => boolean) | null>(null);
  const updateApplyingRef = useRef(false);
  // The screen's display windows (both arrays) from the last manifest that
  // carried a `display` block — the zone and the display-OFF test read them.
  const updateWindowsRef = useRef<SoftWindow[] | null>(null);
  // 2026-10-24 — the screen's EFFECTIVE time zone (manifest `timeZone`;
  // screenTimeZone.ts). Seeded from storage so a boot straight into an alert
  // or offline still has it; the ref feeds the update window, the state feeds
  // every widget's default zone. An emergency manifest never carries the key
  // and therefore never moves it.
  const screenTimeZoneRef = useRef<string | null>(
    typeof window === 'undefined' ? null : readStoredTimeZone(window.localStorage),
  );
  const [screenTimeZone, setScreenTimeZone] = useState<string | null>(screenTimeZoneRef.current);
  // The organisation's brand colours (manifest `brandPalette`; brandPalette.ts).
  // Set on the template's own box only, never on the page or the alert layer.
  const [brandPalette, setBrandPalette] = useState<ReturnType<typeof applyManifestBrandPalette>>(null);
  // The completed apply record from the PREVIOUS document (this one came up
  // under its cover), until the telemetry POST has carried it.
  const updateEvidenceRef = useRef<UpdateEvidenceReport | null>(null);
  const updateReportBlockedUntilRef = useRef(0);
  const updateLastDecisionRef = useRef<string>('');
  /** Run the armed off-hours apply at this item boundary instead of advancing. True when it ran. */
  const takeUpdateBoundary = (): boolean => {
    const fn = updateAtBoundaryRef.current;
    if (!fn) return false;
    updateAtBoundaryRef.current = null;
    // A withdrawn apply (the window closed, an alert, a download …) gives the
    // boundary back: the slide advances as if nothing had been armed.
    return fn() === true;
  };
  const [exitUnavailable, setExitUnavailable] = useState(false);
  // 2026-07-01 — LAUNCH-SPRINT player deep pass, blank-screen class (b):
  // "an asset URL 404s mid-playlist." A single broken item was already
  // handled (onError → setCurrentIndex(prev => prev + 1) skips it), but if
  // EVERY item in the live playlist fails to load (bulk Supabase outage, a
  // bucket-migration that left stale signed URLs, an operator's whole
  // playlist pointing at a since-deleted folder), the skip-forward logic
  // had NO floor: currentIndex increments forever through the same N
  // broken items, each iteration mounts an <img>/<video>/<iframe> that
  // immediately errors again, and the screen shows nothing but the
  // container's black background — indefinitely, with zero operator-
  // facing signal. This is exactly the cardinal-sin blank state the
  // launch-sprint player audit called out.
  //
  // Fix: track which item ids have errored in the CURRENT playlist. Once
  // every distinct item has failed at least once (a full lap with no
  // successful render), flip `allAssetsFailed` and render an honest
  // "Content unavailable" card instead of continuing to flash black. A
  // single successful load (image onLoad / video onPlaying / iframe
  // onLoad) at any point clears the whole tracker — one good item is
  // proof the outage has ended, not just that item. Resets automatically
  // whenever the manifest delivers a different item set (see the
  // `playlistItemsSig` effect below) so a republish always gets a clean
  // slate rather than inheriting stale failure state.
  const [allAssetsFailed, setAllAssetsFailed] = useState(false);
  // A live carousel is not evidence that its current media loaded. This only
  // becomes true after <video> fires onPlaying or an image/iframe fires onLoad.
  const [mediaReady, setMediaReady] = useState(false);
  // Pure tracking logic lives in a small, independently unit-tested class
  // (see all-assets-failed-tracker.test.ts) so the "every item has failed"
  // detection doesn't need the full ~8000-line page component mounted to
  // verify. One instance per page mount, held in a ref so it survives
  // re-renders without itself triggering any.
  const assetsFailedTrackerRef = useRef(new AllAssetsFailedTracker());
  const timerRef = useRef<NodeJS.Timeout | null>(null);
  // 2026-04-29 — last-fired timestamp for the heartbeat-driven OTA
  // polling fallback. Debounces so we don't fire bridge.checkForUpdates
  // every 30s while the worker is still in flight.
  const otaPollFireRef = useRef<number>(0);
  const otaPollKeyRef = useRef<string | null>(null);
  // 2026-04-28 — dedup the INSTALLED-state banner. lastOtaState='INSTALLED'
  // is "sticky" on the server (it gets written when the version-bump clear
  // logic fires and is never cleared after that). Without this dedup, the
  // banner shows on EVERY 30s heartbeat tick because data.ota.state is
  // INSTALLED on every response. Track the last-seen ota.at and only
  // re-fire the banner when a NEW install event arrives.
  //
  // 2026-05-11 — operator: "i now get an update complete text that pops
  // up every time i exit the program back to the main splash screen,
  // even though i didnt push an update, its says update complete and
  // player will restart". Root cause: this ref was wiped on every mount
  // of the player page. When the operator navigated AWAY (closed kiosk
  // browser, opened a different page, etc.) and back, the ref reset to
  // null. Next heartbeat with the sticky INSTALLED state had `null !==
  // installedAt` → banner fired AGAIN, every time, for an install that
  // happened weeks ago.
  //
  // Fix: persist the dedup key in localStorage so it survives navigations
  // and tab close/reopen. Only fire the banner when we genuinely see a
  // NEW install event timestamp we've never recorded before.
  const otaInstalledKeyRef = useRef<string | null>(null);
  // Hydrate from localStorage on first mount (SSR-safe — guard for window).
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      otaInstalledKeyRef.current = window.localStorage.getItem('edu.ota.lastInstalledAt');
    } catch { /* localStorage may be blocked — fall back to in-memory dedup only */ }
  }, []);
  // Split refs: interval runs at steady cadence, timeout is the one-
  // shot backoff retry. Previously both shared `pollRef` which caused
  // races when a failing tick reassigned the same handle.
  const wsRef = useRef<WebSocket | null>(null);
  // Bullet-proof refs (Phase 1)
  const fetchFailCountRef = useRef(0);
  // 2026-07-02 efficiency #2 — the last-seen manifest ETag. Sent as
  // If-None-Match so an unchanged manifest costs a 304 with no body instead
  // of a full JSON re-ship every poll. Replaced (or CLEARED) from every 200's
  // ETag header — the emergency-manifest branch returns 200 with NO ETag, so
  // an active alert wipes this and the post-all-clear poll can never 304 away
  // the isEmergency:false reset.
  const manifestEtagRef = useRef<string | null>(null);
  // A playlist from a USB stick (usbPackage.ts). The APK verifies + serves it;
  // applyManifest overlays it on NORMAL manifests only — never an emergency.
  const usbStateRef = useRef<UsbOverlayState>({ pkg: null, memo: null, lastLiveSig: null });
  // Sprint 11 Phase B3 — self-heal de-escalation.
  // Without these refs the "5 consecutive failures → nativeReload"
  // path was firing on routine Vercel/Railway deploy blips (~30s of
  // 502s while the new container comes up). Result: kiosks visibly
  // hard-reload during every deploy.
  //
  // fetchFailStreakStartedAtRef: timestamp of the FIRST failure in
  //   the current streak. Resets on success. Used to require
  //   >=60s of SUSTAINED failure before reload — a short blip
  //   never crosses that floor.
  // lastNativeReloadAtRef: when we last asked the WebView shell to
  //   reload. Enforces a 5-minute cooldown so even a 30-minute
  //   outage can only produce one reload (the WebView restart
  //   itself takes ~5-15s; back-to-back reloads burn that window).
  const fetchFailStreakStartedAtRef = useRef<number | null>(null);
  const lastNativeReloadAtRef = useRef<number>(0);
  // Registration retry counter — NEVER GIVES UP. Increments on every
  // failed /screens/register call so backoffMs climbs toward its cap.
  // When Railway is deploying the player could hit a few 502s in a row;
  // these are expected and we want to self-heal without the operator
  // having to touch the Retry button.
  const registerFailCountRef = useRef(0);
  const registerRetryTimerRef = useRef<NodeJS.Timeout | null>(null);
  // Seconds remaining until the next auto-retry attempt, for display on
  // the Unable-to-Connect screen so the user knows we're working on it.
  const [autoRetryInSec, setAutoRetryInSec] = useState<number | null>(null);
  const autoRetryIntervalRef = useRef<NodeJS.Timeout | null>(null);

  // ─── Connectivity toast (operator caught huge bug 2026-04-27) ───
  // The kiosk used to switch to a full-screen `phase === 'offline'`
  // blocker on registration / manifest failure, which (a) wiped the
  // splash + any cached content and (b) had a broken retry loop —
  // setPhase('offline') re-ran the registration useEffect and its
  // cleanup synchronously cleared the just-scheduled retry timers.
  // Operator screenshot: stuck on "Reconnecting… Registration HTTP
  // 500 / Next attempt in 3s" with the countdown frozen forever.
  //
  // New design — never block the screen:
  //   1. On any connectivity error, set `connectivityState` and KEEP
  //      the current phase (splash or content). A small floating toast
  //      surfaces the retry countdown + Retry-now / Exit / Reset.
  //   2. The retry chain lives in a ref-based loop that survives
  //      useEffect cleanup. Stops only on success or explicit reset.
  type ConnectivityState =
    | { kind: 'connected' }
    | { kind: 'reconnecting'; reason: string; nextRetryAt: number; attempt: number };
  const [connectivity, setConnectivity] = useState<ConnectivityState>({ kind: 'connected' });
  // Sprint 11 Phase B5 — last-known-frame overlay (grace window).
  // The "Reconnecting…" toast renders the moment connectivity flips
  // to reconnecting, which pops up over the content for routine
  // 1-3 s deploy blips that the kiosk would have recovered from
  // silently. Operator-visible flash.
  //
  // Fix: gate the toast behind a 15 s grace timer. For brief blips
  // the kiosk just keeps showing the previous frame; the toast only
  // appears once the outage has been ongoing long enough that the
  // operator deserves an explanation. Resets on successful reconnect.
  const [showReconnectToast, setShowReconnectToast] = useState(false);
  // ── Hydration guard (2026-08-30 deep audit, found via the e2e harness) ──
  // Several splash blocks read window/navigator INLINE during render
  // (hostname, ?v/?mv/?w/?h params, userAgent platform). The server pass
  // renders different text ('Local', 'Browser', no chips) than the first
  // client pass, so EVERY kiosk boot hydration-failed and React threw the
  // whole server tree away and re-rendered from scratch — wasted work on
  // exactly the weak hardware that can least afford it, and a wall of
  // "Hydration failed" errors in every console. Standard two-pass fix:
  // these blocks render their stable server shape until mounted, then fill
  // in the real device facts one frame later.
  const [bootMounted, setBootMounted] = useState(false);
  useEffect(() => { setBootMounted(true); }, []);
  // ── `--splash-k`: viewport scale for the OPERATOR/DIAGNOSTIC glass ──────
  // (2026-09-01, photographed on a real Goodview 4K panel.)
  //
  // Every non-content surface in this file — the connecting hero, "Playback
  // Paused", "Screen Paired Successfully", "Content Unavailable", and the
  // two fixed corner chips — sizes itself off `--led-w`. That var is set ONLY
  // for LED walls with a canvas pin (`layout.tsx`). A 2160×3840 TV panel has
  // no pin, so every `calc(var(--led-w, 1024px) * F)` computed for the 1024px
  // DEFAULT: a 28px headline and an 896px content column on 2160px of glass.
  // Unreadable from eight feet, which is the only distance that matters.
  //
  // `--splash-k` is the missing second input: a UNITLESS multiplier derived
  // from the actual viewport, so these surfaces scale on panels that have no
  // canvas pin while staying byte-identical on everything ≤1920 (k === 1) and
  // on every LED wall (whose long edge is well under 1920 per controller).
  // Capped at 3 so an absurd viewport can't blow the card off the glass.
  //
  // Written to documentElement (not state) on purpose: it must NOT re-render
  // the page — playback advancement stays a pure function of (manifest,
  // syncedNow). Mount + resize only; no rAF, no poll. Idempotent under
  // StrictMode's double-fire (same value written twice is a no-op).
  //
  // `splashRefitRef` is the height veto's hook into this effect (see
  // `splashBodyRef` below): when the base scale changes, the fit re-runs
  // against it. Null whenever the diagnostic card is not on the glass.
  const splashRefitRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    const apply = () => {
      const longEdge = Math.max(window.innerWidth, window.innerHeight);
      // 2026-09-02 (Goodview G24, 1920×1080, photographed paired): at k = 1 the
      // paired card is dashboard-size text — 12 px labels on a TV. A panel
      // with NO canvas pin is glass read from across a room, so it gets a
      // 1.5 floor (a 2880-wide panel's scale, inside the card's designed
      // range). A pinned LED canvas keeps k = 1 exactly: its narrow layout
      // multiplies by this var too, and 1.5 there is the "way too big and
      // jumbled" poster text of 2026-09-02 all over again.
      // NOT `--led-w`: the APK passes the panel's own w/h on the URL, so the
      // pin script sets --led-w on EVERY device (an LCD carries
      // data-led-cfg="0" and no poster mark; only a real canvas pin is "1").
      const root = document.documentElement;
      const pinned = root.getAttribute('data-led-cfg') === '1'
        || root.hasAttribute('data-led-poster');
      const floor = pinned ? 1 : 1.5;
      const raw = Math.min(3, Math.max(floor, longEdge / 1920));
      document.documentElement.style.setProperty(
        '--splash-k',
        String(Math.round(raw * 100) / 100),
      );
      splashRefitRef.current?.();
    };
    apply();
    window.addEventListener('resize', apply);
    return () => window.removeEventListener('resize', apply);
  }, []);
  // ── Height veto on `--splash-k` (2026-09-19) ────────────────────────────
  // Greg, photo of a TC32 on "Playback Paused": "all 1920x1080 screens are
  // cutting the resolution on the paired splash screen".
  //
  // The scale above comes from the panel's LONG EDGE only, and an unpinned
  // panel is floored at 1.5 — the size for a 2880-wide panel. On 1920×1080
  // that leaves the card's middle section (Storage & Cache / Activity) 405 px
  // for 585 px of content; it is `overflow-y: auto`, so it scrolls, and a
  // wall-mounted TV cannot scroll. On glass: a card with its middle cut off.
  //
  // So height gets a veto. When the scroll body overflows at the base scale,
  // `fitSplashK` finds the largest scale at which it does not (never below 1)
  // and writes it as an override on the card's OWN wrapper — custom
  // properties inherit, so everything inside the card follows, while
  // documentElement, the corner chips and the Screen-options dialog keep the
  // base value, and the override is discarded with the card.
  //
  // A card that already fits is not touched at all: one probe, no write. That
  // is every LED wall (base 1 = the floor), every portrait LCD, every 4K panel.
  //
  // Event-driven only — a callback ref (mount/unmount of the card), a
  // ResizeObserver on the wrapper (viewport), a MutationObserver on the card
  // (storage figures arrive, the OTA banner appears, a playlist is added). No
  // interval, no rAF, and nothing here re-renders the page or touches playback.
  const splashFitCleanupRef = useRef<(() => void) | null>(null);
  const splashBodyRef = useCallback((body: HTMLDivElement | null) => {
    splashFitCleanupRef.current?.();
    splashFitCleanupRef.current = null;
    if (!body || typeof window === 'undefined') return;
    const scope = (body.closest('.edu-paired-view') as HTMLElement | null) ?? body;
    const card = (body.closest('.edu-diag-scale') as HTMLElement | null) ?? body;
    let timer: ReturnType<typeof setTimeout> | null = null;
    // Heights at the last settled fit. A mutation that moves neither (the
    // "Last sync" clock text) costs two reads and no search.
    let settled: { scrollH: number; clientH: number; base: number } | null = null;
    const fit = () => {
      if (timer != null) { clearTimeout(timer); timer = null; }
      const base = parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue('--splash-k'),
      ) || 1;
      if (
        settled
        && settled.base === base
        && settled.scrollH === body.scrollHeight
        && settled.clientH === body.clientHeight
      ) return;
      // ⚠️ FREEZE TRANSITIONS WHILE MEASURING. The footer buttons carry
      // Tailwind `transition-all`, so a size change made here and read in the
      // same tick reports the element's OLD size — a transition starts from
      // the current value. Measured on the first cut of this fit: 1.25 fit the
      // glass and the search returned 1.2, because the footer was still being
      // read at its 1.5 height. Conservative that time; after a content change
      // the same lag reads the footer too SMALL and picks a scale that
      // overflows the moment the transition lands, with nothing left to
      // re-trigger the fit. The attribute is matched by a `transition: none`
      // rule in the card's own <style> block, and the `settled` read below
      // flushes layout BEFORE it is lifted, so lifting it animates nothing.
      scope.setAttribute('data-splash-fitting', '');
      const k = fitSplashK({
        start: base,
        overflows: (probe) => {
          if (probe >= base) scope.style.removeProperty('--splash-k');
          else scope.style.setProperty('--splash-k', String(probe));
          return body.scrollHeight - body.clientHeight > 1;
        },
      });
      if (k >= base) scope.style.removeProperty('--splash-k');
      else scope.style.setProperty('--splash-k', String(k));
      settled = { scrollH: body.scrollHeight, clientH: body.clientHeight, base };
      scope.removeAttribute('data-splash-fitting');
    };
    // Observers fire in bursts (a whole card filling in); one fit per burst.
    // Deferred, not inline, so the resize never happens inside a
    // ResizeObserver delivery — that is what raises the benign-but-logged
    // "ResizeObserver loop" window error, and this page counts window errors.
    const schedule = () => { if (timer == null) timer = setTimeout(fit, 60); };
    fit();
    splashRefitRef.current = fit;
    let ro: ResizeObserver | null = null;
    let mo: MutationObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(schedule);
      ro.observe(scope);
    }
    if (typeof MutationObserver !== 'undefined') {
      mo = new MutationObserver(schedule);
      mo.observe(card, { childList: true, subtree: true, characterData: true });
    }
    splashFitCleanupRef.current = () => {
      if (timer != null) clearTimeout(timer);
      ro?.disconnect();
      mo?.disconnect();
      if (splashRefitRef.current === fit) splashRefitRef.current = null;
      scope.style.removeProperty('--splash-k');
    };
  }, []);
  // ── Repair-chip boot window (2026-09-01) ───────────────────────────────
  // `bootAtRef` is stamped once, on first render, and never moves. The
  // timeout below is the ONLY clock this feature owns — one shot, fired at
  // the boundary, purely so the chip actually leaves the glass when the
  // window closes instead of waiting for some unrelated re-render. No
  // interval, no per-frame read, and nothing here touches playback.
  const bootAtRef = useRef(Date.now());
  const [repairChipBootWindowOpen, setRepairChipBootWindowOpen] = useState(true);
  useEffect(() => {
    const remaining = REPAIR_CHIP_BOOT_WINDOW_MS - (Date.now() - bootAtRef.current);
    if (remaining <= 0) { setRepairChipBootWindowOpen(false); return; }
    const t = setTimeout(() => setRepairChipBootWindowOpen(false), remaining);
    return () => clearTimeout(t);
  }, []);
  // Resilient registration loop — DETACHED from the useEffect lifecycle
  // so a phase change doesn't cancel an in-flight retry. The catch
  // handler in the previous code did exactly that and produced the
  // frozen-countdown bug. This ref holds a stop() callback so we can
  // tear down the chain on success / explicit reset.
  const registrationLoopRef = useRef<{ stop: () => void } | null>(null);
  // 2026-12-25 — how a retry button starts that loop again. A press comes while
  // the phase is ALREADY 'registering', and setting the same phase is no change
  // for React: the effect that owns the loop never re-ran, so a button that
  // stopped the loop first ended registration until the app was restarted. This
  // counter is the effect's second dependency; a bump always starts a new run.
  const [registrationRun, setRegistrationRun] = useState(0);
  const restartRegistration = () => {
    registrationLoopRef.current?.stop();
    registrationLoopRef.current = null;
    setPhase('registering');
    setRegistrationRun((n) => n + 1);
  };
  const tickToastRef = useRef<NodeJS.Timeout | null>(null);
  // ── 2026-08-30 player reliability program ─────────────────────────────
  // wsPolicyRef replaces the old `wsFailCountRef` whose counter was reset
  // in ws.onopen — i.e. on TCP connect, BEFORE auth — so a dead credential
  // looped open(0)→AUTH_FAIL→close(1) forever and the ≥3-failure SSE/HTTP
  // fallback never engaged. The policy resets ONLY on AUTH_OK.
  const wsPolicyRef = useRef(createWsAuthPolicy());
  // Reactive mirror of "WS is degraded (≥2 failures)" for the emergency
  // poll cadence effect. The old code read wsFailCountRef.current inside
  // the effect, whose deps never included it — so the advertised 5 s
  // degraded cadence only engaged if something ELSE re-ran the effect.
  const [wsDegraded, setWsDegraded] = useState(false);
  // Single-flight + coalescing for every fetchContent trigger (P0-8).
  const manifestGateRef = useRef(createManifestGate());
  // ── Emergency preempt lane (deep-audit F2) ────────────────────────────
  // The gate serializes reconciles, which means an OVERRIDE arriving while
  // a SLOW normal fetch is in flight would otherwise wait out that fetch's
  // full deadline before the coalesced follow-up could load the emergency
  // manifest. This ref holds the CURRENT manifest request's AbortController;
  // emergency triggers abort it, the in-flight run fails fast, and the
  // gate's follow-up — which fetches the now-emergency truth — runs
  // immediately. Serialization (and its stale-response guarantee) is
  // preserved: there is still never more than one request in flight.
  const manifestFetchAbortRef = useRef<AbortController | null>(null);
  // ── OVERRIDE confirmation window (deepest-audit E-P0-01) ──────────────
  // THE RACE. The API deliberately STARTS the signed OVERRIDE fan-out
  // before its database transaction commits (2026-08-15 bulletproofing:
  // fan-out speed over commit ordering). The player deliberately renders
  // emergencies only from the manifest (server of record). Between those
  // two correct decisions sat a gap: the OVERRIDE-triggered reconcile
  // could read the NOT-YET-COMMITTED manifest, see "normal", and then
  // nothing special happened until the next routine poll (~10 s) — and if
  // the transaction failed, the signed broadcast produced no alert at all,
  // silently.
  //
  // THE CONTRACT THAT CLOSES IT: a signed, freshness-gated OVERRIDE opens
  // a ~30 s CONFIRMATION WINDOW during which the player
  //   1. keeps the native blank-inhibit RAISED (a normal manifest inside
  //      the window cannot release it — a spurious hold costs ≤30 s of
  //      not-blanking, the safe direction);
  //   2. fetches manifests with the emergency cache-buster + no
  //      If-None-Match (a 304 or intermediary cache must not hide the
  //      commit);
  //   3. re-reconciles on a rapid ladder (~2.5/5/10/20 s) instead of
  //      waiting for the routine poll;
  //   4. on manifest-confirmed emergency (or a signed ALL_CLEAR): window
  //      closes, normal rules resume;
  //   5. on timeout: closes LOUDLY — the transaction failed or replica lag
  //      exceeded the window; the alert was NOT painted and the log says
  //      exactly that instead of pretending.
  // The overlay itself stays manifest-arbitered — this never paints from
  // the transport payload; it makes the player CHASE the committed truth.
  const pendingOverrideConfirmRef = useRef<{ firstAt: number; tries: number } | null>(null);
  const pendingOverrideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // ── Window-edge → full refetch (deep-audit B-P0-1) ───────────────────
  // Playlist windows are CONSTANTS inside the ETag-hashed payload, so
  // 06:59 and 07:00 serve byte-identical 304s — and selection only runs on
  // a 200. These refs remember the last APPLIED manifest and the window
  // verdict it was applied under; when the local verdict flips (an edge
  // crossed), the reconcile drops its ETag so the next poll is a full 200
  // and winner selection re-runs. ≤2 extra full bodies per screen per day.
  const lastAppliedManifestRef = useRef<any>(null);
  const appliedWindowSigRef = useRef<string>('');
  // Playlist fallback (2026-11-13/14, playlistFallback.ts, player rule 20): a
  // media playlist with nothing this screen can show is set aside — as the
  // LAST resort — so the NEXT scheduled playlist takes the screen instead of
  // the "Content unavailable" card; the episode rides the routine report so
  // the server tells the admins, and the screen comes back by itself.
  //  • `playlistFallbackRef` — what is set aside, and until when (in memory).
  //  • `fallbackCommittedRef` — what the last COMMIT put on the glass (the
  //    schedule's first choice, the playlist on glass, whether it is a backup).
  //    Set where content is committed, never at selection: a playlist
  //    deferred for its download is not on the glass yet.
  //  • `fallbackDwellRef` — how long the card has been up (the last-resort clock).
  //  • `fallbackRecoveryRef` — how long the first choice has played (the "back" proof).
  //  • `fallbackEpisodeRef` — what the report says; survives a reload
  //    (undefined until it is read from storage).
  //  • `fallbackGlassRef` — this render's facts, for the telemetry tick.
  //  • `fallbackDisabledRef` — the kill switch (manifest `playback.playlistFallback: 'off'`).
  //  • `applyManifestRef` — the manifest handler, so the effects can re-run
  //    winner selection (an unchanged poll is a 304 and never re-enters it).
  const playlistFallbackRef = useRef(new PlaylistFallbackLedger());
  const fallbackCommittedRef = useRef<FallbackCommitted | null>(null);
  const fallbackDwellRef = useRef(new FallbackDwell());
  const fallbackRecoveryRef = useRef(new RecoveryProof());
  const fallbackEpisodeRef = useRef<FallbackEpisode | null | undefined>(undefined);
  const fallbackGlassRef = useRef({ alert: false, playing: false, cardUp: false, contentShowing: false });
  const fallbackDisabledRef = useRef(false);
  const applyManifestRef = useRef<((manifest: any, fromCache?: boolean) => unknown) | null>(null);
  const fallbackLoggedRef = useRef<string>('');
  // Held back for LOOP_REPORT_RETRY_MS after an older API refused the key.
  const playlistFallbackBlockedUntilRef = useRef(0);
  // Credential recovery state: the SERVER said this device's credential is
  // unproven and a real re-pair is required (register `requiresRePair`).
  // Content keeps playing on renewed 1 h tokens; the dashboard + a local
  // chip tell the truth instead of the old silent death-at-the-top-of-the-
  // hour. Ref mirrors state for non-reactive readers (heartbeatV2, POSTs).
  const [repairRequired, setRepairRequired] = useState(false);
  const repairRequiredRef = useRef(false);
  // 2026-12-02 — the restore code the server issued WITH the temporary
  // credential (`restoreCode` on the register response). Shown on the chip so
  // the operator can type it into "Restore trust"; the server renews only the
  // credential that carries the code that was typed.
  const [restoreCode, setRestoreCode] = useState<string | null>(null);
  // 2026-12-04 — "Show code on screen" from the dashboard
  // (`restoreCodeShownAt` in the manifest, restoreCodeRequest.ts): shows the
  // code over content for a bounded time, for a screen with no remote or a
  // second side. Value identity on the page's monotonic clock.
  const [restoreCodeRequest, setRestoreCodeRequest] = useState<RestoreCodeRequestState>(NO_RESTORE_CODE_REQUEST);
  const restoreCodeStorage = useCallback(() => window.localStorage, []);
  useEffect(() => {
    if (!restoreCodeRequestOpen(restoreCodeRequest, performance.now())) return;
    const remaining = Math.max(0, RESTORE_CODE_SHOW_MS - (performance.now() - (restoreCodeRequest.openedAt ?? 0)));
    const timer = setTimeout(() => {
      acknowledgeRestoreCodeRequest(restoreCodeRequest, restoreCodeStorage);
      setRestoreCodeRequest((prev) => (prev === restoreCodeRequest ? { value: prev.value, openedAt: null } : prev));
    }, remaining + 50);
    return () => clearTimeout(timer);
  }, [restoreCodeRequest, restoreCodeStorage]);
  const applyRepairVerdict = useCallback((data: any) => {
    const needsRePair = data?.requiresRePair === true;
    repairRequiredRef.current = needsRePair;
    setRepairRequired(needsRePair);
    setRestoreCode(needsRePair && typeof data?.restoreCode === 'string' && data.restoreCode ? data.restoreCode : null);
    return needsRePair;
  }, []);
  // When the pairing splash last re-registered because its code was replaced.
  const pairingCodeRefreshAtRef = useRef(0);
  // Cooldown + single-flight for attemptCredentialRecovery (401 path, WS
  // AUTH_FAIL path and the proactive renewal timer share one gate — a
  // broken server must surface as a failure state, not a register storm).
  const credRecoveryLastAtRef = useRef(0);
  const credRecoveryInFlightRef = useRef<Promise<'renewed' | 'repair-required' | 'failed' | 'cooldown' | 'skipped'> | null>(null);

  /**
   * ── Controlled credential recovery (2026-08-30, audit P0-1) ────────────
   * ONE re-register attempt, shared by every trigger (manifest 401, WS
   * AUTH_FAIL, render-proof 401, proactive renewal), single-flighted and
   * cooldown-gated (60 s). This is the renewal mechanism the server already
   * supports: a still-valid proven prior token → fresh 180 d token + epoch
   * rotation (SCREEN_TOKEN_RENEWED); an expired/unproven prior → 1 h token
   * + requiresRePair (SCREEN_TOKEN_DOWNGRADED) which keeps last-known-good
   * content ALIVE while the dashboard says "re-pair required" honestly.
   * Never upgrades anything client-side; the server stays the judge.
   */
  const attemptCredentialRecovery = useCallback(
    (trigger: string): Promise<'renewed' | 'repair-required' | 'failed' | 'cooldown' | 'skipped'> => {
      if (isPreviewMode()) return Promise.resolve('skipped');
      if (credRecoveryInFlightRef.current) return credRecoveryInFlightRef.current;
      if (!mayAttemptRecovery(Date.now(), credRecoveryLastAtRef.current)) {
        return Promise.resolve('cooldown');
      }
      credRecoveryLastAtRef.current = Date.now();
      const attempt = (async (): Promise<'renewed' | 'repair-required' | 'failed' | 'skipped'> => {
        try {
          console.warn(`[Player] credential recovery (${trigger}) — re-registering`);
          // Bounded ACROSS THE BODY (D-1/F1): a hung register — headers OR
          // body — would park the recovery single-flight ref for the life
          // of the page. No retry ever.
          const result = await registerDeviceCredential();
          if (!result) return 'skipped'; // retired identity; no verdict/state writes
          const { res, json: data } = result;
          if (!res.ok || !data) {
            console.warn(`[Player] credential recovery failed: HTTP ${res.status}${data ? '' : ' (empty body)'}`);
            return 'failed';
          }
          const changedIdentity = !!registeredScreenRef.current && data.screenId !== registeredScreenRef.current;
          // Glass continuity (2026-10-11, launch W4 P0-6): ONE "unpaired" /
          // "different screen" answer used to tear the playlist down and put
          // the pairing code on a screen that was playing — until someone
          // re-paired it — on whatever the server said once (the 10-min
          // proactive renewal included). A screen with content on its glass
          // now HOLDS that answer and keeps playing; the teardown below runs
          // only when an identical answer comes back ≥ 60 s later
          // (IdentityVerdictGate). Tokens are untouched: the session store
          // (the one writer) already holds whatever the server minted. An
          // authenticated TENANT_CHANGED / unpair stays immediate.
          const identityAction = identityGateRef.current.decide(
            { paired: data.paired, screenId: data.screenId, knownScreenId: registeredScreenRef.current },
            glassShownRef.current || phaseRef.current === 'playing',
            Date.now(),
          );
          if (identityAction === 'hold') {
            console.warn(`[Player] credential recovery (${trigger}) answered ${data.paired === false ? 'unpaired' : `a different screen (${data.screenId})`} — holding content; confirming in ${Math.round((identityGateRef.current.confirmDueAt()! - Date.now()) / 1000)} s before leaving it`);
            reportRegisterSuccess();
            if (identityConfirmTimerRef.current) clearTimeout(identityConfirmTimerRef.current);
            const due = identityGateRef.current.confirmDueAt();
            identityConfirmTimerRef.current = setTimeout(() => {
              identityConfirmTimerRef.current = null;
              if (identityGateRef.current.isPending) void attemptCredentialRecoveryRef.current('identity-confirm');
            }, Math.max(0, (due ?? Date.now()) - Date.now()) + 2_000);
            return 'failed';
          }
          if (identityAction === 'apply') {
            if (identityConfirmTimerRef.current) { clearTimeout(identityConfirmTimerRef.current); identityConfirmTimerRef.current = null; }
            // An authoritative unpair/new identity ends normal cached replay.
            // Retire in-flight/pending normal manifests; preserve a live alert.
            manifestIdentityGenerationRef.current++;
            manifestFetchAbortRef.current?.abort();
            offlineBootRef.current = null;
            playbackManifestRef.current = null;
            pendingPlaylistCommitRef.current = null;
            currentPlaylistSigRef.current = '';
            lastAppliedManifestRef.current = null;
            manifestEtagRef.current = null;
            try { clearOfflineManifests(localStorage); } catch {}
            setNativeSharedDescriptor(null);
            setNativeVideoDescriptor(null);
            setPlaylist(null);
            setManifestPlaylists([]);
            setTenantId(null);
            setScreenId(data.screenId);
            setScreenName(data.name || '');
            setPairingCode(data.pairingCode || null);
            setPhase(data.paired === false ? 'pairing' : 'connecting');
            glassShownRef.current = false;
            setGlassShown(false);
          }
          serverUnpairedRef.current = data.paired === false;
          registeredScreenRef.current = data.screenId;
          if (typeof data.paired === 'boolean') {
            try { recordManifestPairing(localStorage, data.screenId, data.paired); } catch {}
          }
          // A renewal IS a successful registration — report it so the native
          // diagnostic's "last successful registration" is a live fact rather
          // than a boot-time relic. Deliberately only the SUCCESS half: a
          // recovery failure on a screen that is already playing must never
          // feed the boot escalation and put a diagnostic over live content
          // (the native tracker latches satisfied after the first success and
          // only re-arms on the next page load, but reporting nothing here is
          // the belt to that suspenders).
          reportRegisterSuccess();
          const needsRePair = applyRepairVerdict(data);
          // Recycle the realtime socket so it authenticates with the fresh
          // credential (connect() reads getDeviceToken() at open time).
          try { wsRef.current?.close(); } catch {}
          if (needsRePair) {
            console.warn('[Player] server says re-pair required — content continues on a temporary credential');
            return 'repair-required';
          }
          console.log('[Player] credential renewed');
          return 'renewed';
        } catch (e: any) {
          console.warn('[Player] credential recovery error:', e?.message || e);
          return 'failed';
        } finally {
          credRecoveryInFlightRef.current = null;
        }
      })();
      credRecoveryInFlightRef.current = attempt;
      return attempt;
    },
    [],
  );

  const attemptCredentialRecoveryRef = useRef(attemptCredentialRecovery);
  useEffect(() => { attemptCredentialRecoveryRef.current = attemptCredentialRecovery; }, [attemptCredentialRecovery]);
  useEffect(() => () => { if (identityConfirmTimerRef.current) clearTimeout(identityConfirmTimerRef.current); }, []);

  // Glass continuity: read the persisted "this screen has shown content" fact
  // once, after hydration (the server HTML is the same for every screen), then
  // take down the first-paint quiet-boot mark — from here this component
  // renders the quiet states (black) itself.
  useEffect(() => {
    let shown = false;
    try { shown = !isPreviewMode() && hasShownContentBefore(window.localStorage, getDeviceToken()); } catch { /* storage denied */ }
    if (shown) {
      glassShownRef.current = true;
      setGlassShown(true);
    }
    setGlassResolved(true);
  }, []);
  useEffect(() => {
    if (glassResolved && typeof document !== 'undefined') clearQuietBoot(document);
  }, [glassResolved]);

  // Local identity/content replay precedes online registration. A known
  // device can start its saved playlist while the ordinary authenticated
  // reconcile and credential renewal recover in the background.
  useEffect(() => {
    if (isPreviewMode()) return;
    const saved = readCachedManifest();
    if (!saved) return;
    offlineBootRef.current = saved;
    registeredScreenRef.current = saved.screenId;
    setScreenId(saved.screenId);
    setScreenName(saved.m.screenName || '');
    setPhase('connecting');
    reportRegisterAttempt();
    void attemptCredentialRecovery('cached-boot');
  }, [attemptCredentialRecovery]);

  /**
   * Proactive renewal — the missing half of the credential lifecycle. A
   * kiosk page runs for months; registration only at boot means the 180 d
   * token silently ages to death (and after ANY downgrade the 1 h token
   * died at the top of the hour). Check every 10 min; re-register while the
   * token is still valid (inside 1/4 of its lifetime — 14 d for proven
   * tokens, ~15 min for the 1 h unproven holding pattern).
   */
  useEffect(() => {
    if (isPreviewMode()) return;
    const tick = () => {
      // B-P1-6 (2026-08-30): renew only while PLAYING. During registering /
      // pairing / connecting, another registrar owns the credential (boot
      // register, pairing exchange, 401 recovery) — a proactive register
      // racing them forks the epoch: both present the same prior, both
      // pass via the grace window, both rotate, and whichever response
      // persists LAST can leave the screen holding the superseded token —
      // a hard 401 exactly one grace-window later.
      if (phaseRef.current !== 'playing') return;
      const d = renewalDecision(Date.now(), getDeviceToken());
      if (d.renew) void attemptCredentialRecovery(`proactive-${d.reason}`);
    };
    const first = setTimeout(tick, 90_000); // boot register just ran — settle first
    const t = setInterval(tick, 10 * 60_000);
    return () => { clearTimeout(first); clearInterval(t); };
  }, [attemptCredentialRecovery]);

  /**
   * Scrub `?token=` out of the visible URL (audit P0-2 item 5). The shell
   * injects it for the empty-storage bootstrap case; once resolveDeviceToken
   * has had the chance to adopt it (the getDeviceToken() call below), a
   * credential has no business sitting in browser history / screenshots /
   * an operator diagnostics card. Every OTHER param (fp/w/h/dpr/mv/vc/api…)
   * stays — later effects read them.
   */
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const url = new URL(window.location.href);
      if (!url.searchParams.has('token')) return;
      getDeviceToken(); // adopt-into-storage runs before the evidence vanishes
      // Deep-audit B-P1-5 (2026-08-30): NEVER scrub unless adoption
      // actually PERSISTED. On a runtime where setItem throws or silently
      // drops (private mode, storage quota, partitioned stores), the URL
      // param IS the working credential — getDeviceToken() re-reads it on
      // every call — and deleting it would take the screen's only
      // credential with it.
      let persisted = false;
      try { persisted = !!window.localStorage.getItem(LS_TOKEN); } catch { persisted = false; }
      if (!persisted) {
        console.warn('[Player] token adoption did not persist — keeping ?token= in the URL as the working credential');
        return;
      }
      url.searchParams.delete('token');
      // Carry the entry's state forward (the Back trap marker + Next's
      // bookkeeping live there) — `null` wiped both.
      window.history.replaceState(window.history.state ?? null, '', url.toString());
      console.log('[Player] scrubbed ?token= from the URL (credential lives in storage)');
    } catch { /* cosmetic hardening — never let it break boot */ }
  }, []);

  const lastWsMessageAtRef = useRef<number>(Date.now());
  // Audit fix #2 (partial): WebSocket message replay/dupe protection.
  // Tracks recent eventIds so an attacker who captures a signed message
  // can't replay it. Eviction is a soft cap to bound memory.
  const recentEventIdsRef = useRef<Map<string, number>>(new Map());
  /** Pending coalesce timer for the display-command outcome POST. */
  const outcomeReportTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Server-clock offset learned at AUTH_OK. Needed because Android
  // signage devices frequently boot without NTP sync and drift from
  // wall-clock — the staleness gate on SENSITIVE WS events would
  // otherwise drop every emergency. Offset is "server - local"; apply
  // by ADDING to local Date.now() before comparing.
  const serverClockOffsetRef = useRef<number>(0);
  // 2026-11-14 (updateClock.ts) — the latest REAL server-time measurement,
  // anchored on both device clocks. `null` = never measured: the 0 above is
  // "unknown", not "measured zero". Written next to every assignment of the
  // offset from a real server time (and by the update window's own
  // re-measure, which keeps its result here and never moves the push gate's
  // offset). Only the off-hours update window reads it.
  const serverClockSampleRef = useRef<ServerClockSample | null>(null);
  const noteServerClockMeasured = (offsetMs: number) => {
    try { serverClockSampleRef.current = serverClockSample(offsetMs, Date.now(), performance.now()); } catch { /* evidence only */ }
  };

  // ─── Display control (2026-08-13) ────────────────────────────────────
  // displayConfigFpRef — fingerprint of the `display` block we last handed
  //   the device. The manifest carries the block on EVERY poll, and
  //   `displaySetSchedule` re-persists, re-resolves the provider chain and
  //   re-arms an AlarmManager on each call — so re-installing an unchanged
  //   block every 5–10 s would churn SharedPreferences and the alarm for
  //   nothing. Diff first, install only on change. Same "cheap setter"
  //   pattern the orientation + LED-canvas branches use.
  // deviceIdentityRef — this box's Build.MANUFACTURER/MODEL/BOARD, learned
  //   once from the native probe. Used ONLY to pick which vendor recipe out
  //   of the shipped catalog to hand down; the device re-checks the match
  //   itself before ever using it (see displayControl.ts).
  const displayConfigFpRef = useRef<string>('');
  const deviceIdentityRef = useRef<DeviceIdentity>({});

  // ─── Frame-locked multi-screen sync (2026-07-28) ─────────────────────
  // docs/research/2026-07-28-multiscreen-sync/00-DESIGN.md. All of this is
  // inert until the manifest's `sync.enabled` flips true (ScreenGroup.
  // syncMode === 'locked') — zero behavior change for the existing fleet.
  //
  // syncClockRef      — Cristian/NTP-style shared-clock estimator fed by
  //                     WS TIME_PONG samples (+ HTTP /realtime/time when
  //                     WS is down). performance.now() timebase.
  // syncConfigRef     — parsed from the manifest sync block every poll.
  // syncActiveRef     — true only while (enabled && clock locked); the
  //                     rAF conductor owns advancement then and the
  //                     legacy heartbeat/onEnded advance paths stand down.
  // syncPosRef        — the conductor's latest resolved timeline position
  //                     (video servo + HUD + telemetry read it).
  // syncStatsRef      — flip-error EWMA etc. for telemetry/HUD.
  const syncClockRef = useRef<SyncClock | null>(null);
  const syncConfigRef = useRef<{ enabled: boolean; trimMs: number; groupId: string | null }>({
    enabled: false, trimMs: 0, groupId: null,
  });
  const syncActiveRef = useRef<boolean>(false);
  // Render-visible mirror of syncActiveRef (2026-09-26, readiness-gated
  // playback): the render must know whether the slot is the conductor's —
  // a synced screen HOLDS an unready slot, a free-running one skips it — and
  // a ref cannot re-render. Written only when the value changes.
  const [syncLocked, setSyncLocked] = useState<boolean>(false);
  const syncPosRef = useRef<TimelinePosition | null>(null);
  const syncStatsRef = useRef<{ lastFlipErrMs: number | null; flipErrEwmaMs: number | null }>({
    lastFlipErrMs: null, flipErrEwmaMs: null,
  });
  const syncPingStateRef = useRef<{ burstRemaining: number; lastPingAtMono: number }>({
    burstRemaining: 0, lastPingAtMono: 0,
  });
  // Tier-1 self-calibration: this device's measured decision→paint
  // latency (EWMA, persisted). The conductor leads every flip by it so
  // the PAINT — not the decision — lands on the shared boundary. Seeded
  // at one 60Hz frame; measured per flip via double-rAF.
  const syncRenderLeadRef = useRef<number>(
    typeof window !== 'undefined'
      ? readStoredLeadMs(LS_SYNC_RENDER_LEAD, RENDER_LEAD_SEED_MS, RENDER_LEAD_MAX_MS)
      : RENDER_LEAD_SEED_MS,
  );
  const syncRenderLeadSavedAtRef = useRef<number>(0);
  const [syncEnabled, setSyncEnabled] = useState(false);
  // 2026-09-29 — per-screen playback switch from the manifest (`playback.loopMode`):
  // how a SOLO, muted video repeats. null = the manifest did not say (older
  // API) → the native loop, exactly as before. See loopEligibility.ts.
  const [playbackLoopMode, setPlaybackLoopMode] = useState<'native' | 'twodeck' | 'continuous' | null>(null);
  // Tier-3 camera calibration (2026-07-28): the dashboard wizard remotely
  // flips group screens into a full-screen synced flash pattern
  // (CALIBRATE_FLASH signed device message) so a phone camera can measure
  // true glass-to-glass offsets. Auto-expires (player-side too — a screen
  // can never stick in flash mode), suppressed entirely during
  // emergencies.
  const [calFlashUntil, setCalFlashUntil] = useState<number | null>(null);
  useEffect(() => {
    if (calFlashUntil === null) return;
    const remaining = calFlashUntil - Date.now();
    if (remaining <= 0) {
      setCalFlashUntil(null);
      return;
    }
    const t = setTimeout(() => setCalFlashUntil(null), remaining);
    return () => clearTimeout(t);
  }, [calFlashUntil]);
  // Diagnostics HUD (?synchud=1) — big beat-bar + clock/uncertainty
  // readouts, filmable across two screens for physical verification.
  // Hydration rule (2026-08-30): never initialize from window — the server
  // renders HUD-off, so the client must too, and flip in an effect.
  const [syncHudOn, setSyncHudOn] = useState<boolean>(false);
  useEffect(() => {
    try {
      if (new URLSearchParams(window.location.search).get('synchud') === '1') setSyncHudOn(true);
    } catch { /* no HUD — diagnostics only */ }
  }, []);

  // Connecting-phase download progress. Fed by the fetch pipeline
  // (manifest/ws stages) and by the service worker (per-asset cache
  // events). KioskSplash renders a phase-specific message + progress
  // bar + current-item line — previously said only "Loading content…"
  // with no feedback while a 50 MB asset downloaded, which operators
  // read as a hung player.
  const [loadProgress, setLoadProgress] = useState<LoadProgress | null>(null);
  // OTA push overlay — shown on the device screen when an admin
  // clicks "Push update" in the dashboard. Mirrors the dashboard's
  // stage progression so the operator standing at the kiosk can see
  // the same info as the operator at the dashboard.
  // Operator (2026-04-27): "we should really show on the device
  // splash screen that an update is happening."
  // Re-renders every 5s while active so the stage label updates
  // (the timer effect below). Auto-clears after 8 minutes (covers
  // the 5-min dashboard timeout + buffer) — if the install actually
  // succeeds the kiosk reboots, which clears all React state anyway.
  const [otaProgress, setOtaProgress] = useState<{ startedAt: number; bridgeAvailable: boolean } | null>(null);
  // The server OTA state's `at` in hand when the current update attempt
  // began. A state still carrying that `at` is the PREVIOUS check's answer:
  // Greg pressed "Install now" and "Already up to date" flashed before the
  // install ran (2026-09-28). Compared by VALUE, never by clock — signage
  // boxes run minutes of skew. `undefined` = no attempt in flight.
  const otaBaselineAtRef = useRef<string | null | undefined>(undefined);
  const serverOtaAtRef = useRef<string | null>(null);
  // 2026-04-29 — REAL OTA state from server (driven by APK's
  // OtaUpdateWorker POSTing to /ota-state at each phase). The splash
  // banner uses this when present; falls back to elapsed-time stage
  // estimates when server hasn't reported anything yet (e.g. the
  // moments between dashboard push and the worker's first POST).
  // Updated from each heartbeat tick.
  const [serverOtaState, setServerOtaState] = useState<{
    state: string | null;
    progress: number | null;
    message: string | null;
    at: string | null;
  } | null>(null);
  // APK version reported by the Android player on the URL as ?v=. Used
  // by the splash screens (pairing / connecting / registering) so the
  // operator can see at a glance which build a kiosk is running. Stays
  // null for browser players (no APK).
  // Gated on bootMounted (NOT `typeof window`): these feed conditional
  // splash chips, so a server/first-client-pass difference shifts sibling
  // elements and fails hydration on every boot (see bootMounted).
  const apkVersion = bootMounted
    ? new URLSearchParams(window.location.search).get('v')
    : null;
  // 2026-04-28 — Manager APK version (sent by Player v1.0.13+ as
  // ?mv=). null = old Player that doesn't know about Manager,
  // '' = Player v1.0.19+ saying Manager not installed,
  // '1.0.3' = installed at that version. KioskSplash renders all
  // three states distinctly.
  const managerVersion: string | null = bootMounted
    ? new URLSearchParams(window.location.search).get('mv')
    : null;

  const handleHeartbeatOta = useCallback((data: any, source: string) => {
    if (!data) return;

    if (data.ota && data.ota.state) {
      serverOtaAtRef.current = data.ota.at || null;
      // Sprint 11 Phase A — heartbeat-diff guard.
      // Operator (2026-05-12): WebSocket reconnects after Railway
      // redeploys caused visible UI flashes because EVERY heartbeat
      // unconditionally called setServerOtaState, even when the
      // payload hadn't changed. React re-rendered subtree, iframe
      // remounted, customer saw a blink.
      //
      // Fix: only call setServerOtaState when something MEANINGFUL
      // changed. The equality check uses React's setter callback form
      // so we compare against the latest committed state, not a stale
      // closure capture.
      setServerOtaState((prev) => {
        const next = {
          state: data.ota.state,
          progress: typeof data.ota.progress === 'number' ? data.ota.progress : null,
          message: data.ota.message || null,
          at: data.ota.at || null,
        };
        if (
          prev &&
          prev.state === next.state &&
          prev.progress === next.progress &&
          prev.message === next.message &&
          prev.at === next.at
        ) {
          return prev; // identity unchanged — no re-render
        }
        return next;
      });
      // INSTALLED is a "sticky" state on the server — it gets written on
      // the version-bump clear and never auto-clears. So data.ota.state
      // returns INSTALLED on every heartbeat after a successful install.
      // Dedup by ota.at: only fire the banner ONCE per unique install
      // event timestamp. Without this dedup the kiosk's purple "Update
      // in progress" banner pops every 30s forever after a successful
      // install (operator caught this 2026-04-28).
      if (data.ota.state === 'INSTALLED') {
        // 2026-05-12 — operator: "the text says update complete to .54
        // but the installed version says .52 still". The banner was
        // firing on a stale/false INSTALLED state. Belt-and-suspenders
        // on top of the server-side fix in screens.controller — also
        // verify the *currently running* playerVersion matches what
        // the message claims was installed. If the message says
        // "v1.0.54" but data.playerVersion is still "1.0.52-debug",
        // the install didn't actually land — don't celebrate.
        const installedAt = String(data.ota.at || '').trim();
        const installedMsg = String(data.ota.message || '').trim();
        const claimedVn = (installedMsg.match(/v(\d+\.\d+\.\d+)/i) || [])[1];
        const runningVn = String((data as any).playerVersion || '').replace(/-debug$/i, '');
        const versionMatches = !claimedVn || !runningVn || runningVn.startsWith(claimedVn);
        if (installedAt && otaInstalledKeyRef.current !== installedAt && versionMatches) {
          otaInstalledKeyRef.current = installedAt;
          // Persist so navigating back to splash doesn't re-fire the
          // banner on the same sticky-INSTALLED state (operator bug
          // 2026-05-11). Best-effort — if localStorage is blocked the
          // in-memory ref still dedupes within this page lifetime.
          try {
            if (typeof window !== 'undefined') {
              window.localStorage.setItem('edu.ota.lastInstalledAt', installedAt);
            }
          } catch { /* ignore */ }
          setOtaProgress((prev) => prev ?? { startedAt: Date.now(), bridgeAvailable: true });
          setTimeout(() => setOtaProgress(null), 3000);
        } else if (installedAt && !versionMatches) {
          // Silently swallow — log so the operator can grep if needed.
          // eslint-disable-next-line no-console
          console.warn(`[OTA] suppressed false INSTALLED banner: claimed=${claimedVn} running=${runningVn}`);
        }
      }
      // 2026-08-25 — operator pushed an update and the panel's banner
      // TITLE sat on "Update in progress" indefinitely while the
      // sublabel said "no newer release offered". UP_TO_DATE is a
      // TERMINAL answer, not progress: show the outcome, then stand
      // down on its own (same pattern as the INSTALLED dismissal
      // above; longer dwell so someone standing at the panel can
      // actually read it).
      // …but only for THIS attempt's answer. The previous check's
      // UP_TO_DATE (same `at` as when the attempt began) would otherwise
      // take the banner down in the middle of the install it started.
      const answersThisAttempt =
        otaBaselineAtRef.current === undefined || (data.ota.at || null) !== otaBaselineAtRef.current;
      if (data.ota.state === 'UP_TO_DATE' && answersThisAttempt) {
        setTimeout(() => setOtaProgress(null), 12_000);
      }
    } else {
      serverOtaAtRef.current = null;
      setServerOtaState(null);
    }

    if (!data.forceUpdatePending || typeof window === 'undefined') return;

    const now = Date.now();
    const pendingAt = typeof data.forceUpdatePendingAt === 'string'
      ? data.forceUpdatePendingAt.trim()
      : '';
    const pendingKey = pendingAt || `legacy-${Math.floor(now / 60_000)}`;

    if (otaCheckAnswered(data.ota?.state, data.ota?.at, pendingAt)) {
      // Native already answered this server request; a web reload must
      // not re-fire it or fabricate another update-in-progress banner.
      otaPollKeyRef.current = pendingKey;
      return;
    }

    if (pendingAt) {
      if (otaPollKeyRef.current === pendingKey) return;
    } else if (now - otaPollFireRef.current < 60_000) {
      return;
    }

    otaPollKeyRef.current = pendingKey;
    otaPollFireRef.current = now;
    otaBaselineAtRef.current = serverOtaAtRef.current;
    console.log(`[OTA poll] ${source} detected forceUpdatePending=true, firing bridge.checkForUpdates`);
    try {
      const bridgeAvailable = nativeHas('checkForUpdates');
      setOtaProgress({ startedAt: now, bridgeAvailable });
      if (bridgeAvailable) {
        nativeFire('checkForUpdates');
      }
    } catch (e) {
      console.warn('[OTA poll] bridge fire failed', e);
    }
  }, []);

  // Remote-control Back-button bridge. The Android shell (v1.0.10+)
  // dispatches an `edu-show-stop-overlay` window event when the user
  // hits the remote's Back key. We surface the Stop/Exit splash so
  // the operator can choose Resume / Exit / Unpair without a touch
  // screen. Cleanup on unmount keeps things tidy across phase
  // transitions.
  //
  // 2026-05-04 — operator: "i get stuck in, i cant hit back, i cant
  // hit play". The kiosk is non-touch and the overlay buttons need
  // remote control to work. Fix: TOGGLE behavior for Back —
  //   - playing  + Back  = pause (show stop overlay)
  //   - paused   + Back  = resume + close overlay
  //   - editor   + Back  = close the LED canvas editor (back to the menu)
  // (2026-10-11: the "Screen information" card and its Home/i shortcut are
  // GONE — owner decision; Back is the single operator entry point.)
  // Plus listen for global keyboard events (Enter / Space / OK) so
  // the Resume / Sync / Exit buttons can be triggered from a remote
  // even if the operator can't precisely click them.
  useEffect(() => {
    const onShowStop = () => {
      // SECURITY: remote input is inert while an emergency is displayed —
      // Back must not be able to cover a lockdown with the Stop splash
      // (or reach its Exit/Unpair buttons). See the emergency-lockout
      // effect above. Server-side all-clear is the only way out.
      if (activeEmergencyRef.current || pushedEmergencyMessageRef.current) {
        console.warn('[Player] remote input ignored — emergency active (controls locked)');
        return;
      }
      // 2026-10-26 — a question is up (Unpair / Nothing to play yet): Back
      // answers "cancel" and closes IT. The menu underneath stays up with the
      // remote parked on the control that opened it (rule 15). This runs
      // BEFORE the menu toggle below — that toggle is exactly how the old
      // dashboard dialog outlived its menu (the APK delivers Back as this
      // event, never as an Escape key the dialog could hear).
      if (remoteDialogRef.current.open) {
        dispatchRemoteDialog({ type: 'back' });
        return;
      }
      // 2026-11-09 — the screen-PIN keypad: Back cancels it, and only it.
      if (pinPadRef.current.open) {
        dispatchPinPad({ type: 'back' });
        return;
      }
      // 2026-10-11 — Back from the on-screen LED canvas editor returns to
      // the Screen options menu it was opened from (rule 15: Back always
      // reaches an actionable escape, never a silent state change). Checked
      // BEFORE the pause toggle: the editor opens from the paused menu, so
      // `playbackStopped` is true while it is up.
      if (showCanvasEditorRef.current) {
        setShowCanvasEditor(false);
        return;
      }
      // TOGGLE: if already in any overlay state, dismissing it is
      // more useful than re-asserting it. Operator hits Back twice
      // in a row → overlay gone, content resumes.
      if (playbackStopped) {
        setPlaybackStopped(false);
        setExitUnavailable(false);
        return;
      }
      setPlaybackStopped(true);
    };
    window.addEventListener('edu-show-stop-overlay', onShowStop as EventListener);

    // Hardware key fallback — some Goodview/OEM remotes don't fire
    // through the Android Back-press dispatcher (they generate raw
    // keyboard events instead). Listen at the document level for
    // Escape/Backspace/Back to also toggle the overlay, and Enter
    // to trigger the focused button. This means the same code path
    // that works for the APK Back button ALSO works for any plain
    // remote that emits Escape via its return key.
    const onKey = (e: KeyboardEvent) => {
      const key = e.key;
      // SECURITY: same emergency lockout as onShowStop — raw-keyboard
      // remotes (Goodview/OEM Escape emitters) must not bypass it.
      if (activeEmergencyRef.current || pushedEmergencyMessageRef.current) {
        if (key === 'Escape' || key === 'Backspace' || key === 'GoBack' || key === 'Back') {
          e.preventDefault();
          console.warn('[Player] remote key ignored — emergency active (controls locked)');
        }
        return;
      }
      if (e.repeat) return;
      // On the screen-PIN keypad a keyboard's Backspace deletes a digit (the
      // pad handles it); Escape / GoBack / Back still cancel it below.
      if (key === 'Backspace' && pinPadRef.current.open) return;
      // Universal "go back / dismiss" keys.
      if (key === 'Escape' || key === 'Backspace' || key === 'GoBack' || key === 'Back') {
        e.preventDefault();
        onShowStop();
        return;
      }
    };
    window.addEventListener('keydown', onKey, true);

    return () => {
      window.removeEventListener('edu-show-stop-overlay', onShowStop as EventListener);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [playbackStopped, dispatchRemoteDialog, remoteDialogRef, dispatchPinPad, pinPadRef]);

  // Latest published APK version — fetched once at boot, used by the
  // post-pair splash to show "Update available" + Install button.
  // Operator (2026-04-27): "this is also the screen that should show
  // when an upgrade is available and also allow me to kick it off."
  const [latestApkVersion, setLatestApkVersion] = useState<string | null>(null);
  /**
   * Can a surface that RENDERS `latestApkVersion` be on the glass right now?
   * That is the splash (any phase other than steady playback) and the Stop /
   * pause overlay. Used only to pick this poll's
   * cadence — never to decide anything an operator sees.
   */
  const splashCanBeVisible = phase !== 'playing' || playbackStopped;
  useEffect(() => {
    let cancelled = false;
    // 2026-05-04 — operator: "why doesnt it know that there is an
    // update pending to go to .44?". Was hitting /player/latest-version
    // which is admin-auth-gated (player-008 hardening). Paired
    // kiosks have device tokens, not admin tokens, so the fetch
    // failed silently with 401 and the splash never showed the
    // "Update available" banner. Switched to /latest-version-public
    // which returns version digits only (no apkUrl, no SHA — same
    // info anyone can see on the public Releases page) and is
    // throttled to 30 req/min/IP. Refetches every 60s while the
    // splash is mounted so a fresh release lands within a minute
    // instead of waiting for the kiosk's 6h OTA cron.
    const fetchLatest = async () => {
      try {
        const res = await fetch(`${getApiRoot()}/api/v1/player/latest-version-public`, { cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled && data?.versionName) setLatestApkVersion(String(data.versionName));
      } catch { /* tolerated */ }
    };
    fetchLatest();
    // ── 2026-09-02 (efficiency program) — POLL FOR THE SPLASH, NOT FOREVER.
    //
    // This value has exactly one consumer: the "Update available" banner on
    // the splash surfaces (KioskSplash + the Stop overlay). A screen playing
    // content is not showing any of them, so the old flat 60 s interval was
    // 1,440 requests per screen per day to keep a number fresh for a UI
    // nobody was looking at — and at fleet scale that is one of the loops
    // the audit counted.
    //
    // The operator-facing behaviour is deliberately UNCHANGED where it is
    // observable: whenever a splash CAN be on the glass, this still refreshes
    // every 60 s, so someone standing at the panel sees a fresh release
    // within a minute exactly as before. While content is playing it drops to
    // 15 minutes, which is still far faster than the 6 h OTA cron that used
    // to be the only other path.
    const cadenceMs = splashCanBeVisible ? 60_000 : 15 * 60_000;
    const t = setInterval(fetchLatest, cadenceMs);
    return () => { cancelled = true; clearInterval(t); };
  }, [splashCanBeVisible]);
  // Tick to drive stage advancement on the overlay. We avoid a tight
  // setInterval; one tick every 5s is enough to advance through the
  // stage labels in real time without hammering re-renders.
  const [, setOtaTick] = useState(0);
  useEffect(() => {
    if (!otaProgress) return;
    const t = setInterval(() => {
      setOtaTick((n) => n + 1);
      // Auto-clear after 8 min — if install succeeded, the kiosk
      // reboots + this state is wiped on its own. The 8-min
      // ceiling covers operators who saw "no response" and want
      // the overlay to disappear.
      if (Date.now() - otaProgress.startedAt > 8 * 60_000) {
        setOtaProgress(null);
      }
    }, 5_000);
    return () => clearInterval(t);
  }, [otaProgress]);
  const heartbeatRef = useRef<NodeJS.Timeout | null>(null);
  // Frame-locked sync — 200ms bookkeeping tick for TIME_PING sampling
  // (no-ops unless the manifest enabled sync). Cleared with heartbeatRef.
  const syncPingTimerRef = useRef<NodeJS.Timeout | null>(null);
  const wsReconnectRef = useRef<NodeJS.Timeout | null>(null);
  // 1.1.51 — the realtime SUPERVISOR (wsSupervisor.ts): a tick that re-arms
  // the push channel from the socket's STATE, not from a browser event. Kept
  // OUTSIDE clearTimers() on purpose — it is the one timer that must survive
  // every per-attempt teardown. `wsSeenRef` is what the tick last observed.
  const wsSupervisorRef = useRef<NodeJS.Timeout | null>(null);
  const wsSeenRef = useRef<{ ws: WebSocket | null; state: number | null; at: number }>({ ws: null, state: null, at: 0 });
  const wsAuthOkRef = useRef(false);
  const wsAbandonsRef = useRef(0);
  const httpFallbackRef = useRef<NodeJS.Timeout | null>(null);
  // Sprint 11 Phase B — SSE middle-tier realtime. When WS fails to
  // connect (corporate firewall blocking ws:// upgrade is the common
  // case — Squid/ZScaler/iboss/GoGuardian), we try SSE over plain
  // HTTPS keep-alive before falling all the way to HTTP polling.
  // SSE works through ~95% of proxies that block WS.
  const sseRef = useRef<EventSource | null>(null);
  const sseFailCountRef = useRef(0);
  // The pending SSE re-open (sseRecovery.ts): every SSE error closes the
  // EventSource and re-opens with a fresh ticket after a back-off.
  const sseRetryRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const emergencyPollRef = useRef<NodeJS.Timeout | null>(null);
  const cachedAuthTokenRef = useRef<string | null>(null);
  const [activeEmergency, setActiveEmergency] = useState<any | null>(null);
  // Ref mirror of activeEmergency for fetchContent's closure (2026-07-31
  // stuck-lockdown fix): while an emergency is DISPLAYED, manifest polls
  // must bypass every HTTP cache layer (see the fetch below) — the fetch
  // callback can't read fresh state, so it reads this ref.
  const activeEmergencyRef = useRef<any | null>(null);
  useEffect(() => {
    activeEmergencyRef.current = activeEmergency;
  }, [activeEmergency]);
  // 2026-10-26 — RAISE the typed alert from a gate-accepted SIGNED OVERRIDE
  // push (WS or SSE), exactly as the rev fast path raises from the rev body
  // (P0-7 #2): the caller raised the hold first; then state; then cache — so
  // a crash or a native reload between steps still comes back to THIS alert,
  // drill-aware, never to the cached normal manifest. Never overwrites an
  // alert already on the glass; never releases anything (rule 11). The
  // committed manifest replaces it; the E-P0-01 window bounds it (30 s).
  // Before this the page painted a generic red "EMERGENCY" with no identity
  // for the whole manifest round trip, so no paint proof could reach the APK
  // and its ladder (1.1.51+) reloaded the page at +4 s.
  // `pendingOverrideDrill` mirrors what the last signed push said, for the
  // protective pending surface's colour only; it is read nowhere else and
  // only matters while the confirmation window is open.
  const [pendingOverrideDrill, setPendingOverrideDrill] = useState(false);
  // 2026-10-26 — STAGED BOARDS (emergencyBoards.ts): the location's emergency
  // playlists, pre-delivered by `emergency-assets` in the manifest's own
  // shape, and the commit function defined after `commitMediaPlaylist`
  // (a ref, because this callback is declared first).
  const stagedBoardsRef = useRef<StagedBoards | null>(null);
  // 2026-10-31 — the staged boards' pictures, DECODED and held, so a board
  // raised from the push paints on its first frame (a 4K PNG decodes slowly on
  // a slow panel; while it decoded the protective surface showed first).
  // Detached elements, never in the DOM: nothing to lay out, nothing a render
  // exit has to carry. Re-warmed when the staged set changes.
  const warmBoardImagesRef = useRef<{ setHash: string; images: HTMLImageElement[] }>({ setHash: '', images: [] });
  const warmStagedBoardImages = useCallback((staged: StagedBoards | null) => {
    if (!staged || typeof Image === 'undefined') return;
    if (warmBoardImagesRef.current.setHash === staged.setHash && warmBoardImagesRef.current.images.length > 0) return;
    const images = stagedBoardImageUrls(staged).map((url) => {
      const img = new Image();
      img.decoding = 'async';
      img.src = resolveAssetUrl(url.startsWith('http') ? url : `${getApiRoot()}${url}`);
      // `decode()` forces the bitmap into the decoded-image cache (Chromium 83+, WebKit).
      try { void img.decode?.().catch(() => {}); } catch { /* an old engine without decode(): the fetch alone warms the HTTP cache */ }
      return img;
    });
    warmBoardImagesRef.current = { setHash: staged.setHash, images };
  }, []);
  const raiseStagedBoardRef = useRef<(alert: { type: string; isDrill?: boolean }, pushPlaylistId: string | null, push: PushBoardFacts | null) => void>(() => {});
  const raiseFromSignedPush = useCallback((payload: unknown, via: 'ws' | 'sse' | 'rev', raised: RevAlertPayload | null = alertFromOverridePush(payload)) => {
    setPendingOverrideDrill(raised?.isDrill === true || (!!payload && typeof payload === 'object' && (payload as { isDrill?: unknown }).isDrill === true));
    if (!raised || activeEmergencyRef.current) return;
    console.warn(`[Player ${via}] RAISING ${raised.type}${raised.isDrill ? ' (DRILL)' : ''} from the signed OVERRIDE ${via === 'rev' ? 'rev body' : 'push'} — manifest confirm in flight`);
    setActiveEmergency(raised);
    activeEmergencyRef.current = raised;
    cacheEmergency(raised);
    // The location's board, if it is staged, goes on the glass in this same
    // tick through the manifest's own playlist state (no typed surface first,
    // no re-mount when the committed manifest lands with the same board).
    const p = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : null;
    const text = (v: unknown) => (typeof v === 'string' && v.trim().length > 0 ? v : null);
    raiseStagedBoardRef.current(raised, overridePushPlaylistId(payload), p ? { severity: text(p.severity), textBlob: text(p.textBlob), mediaUrl: text(p.mediaUrl) } : null);
  }, []);
  // 2026-05-26 P0-3 — Sprint 5 emergency-message overlay state.
  // SOS / TEXT_BROADCAST / MEDIA_ALERT pushed via WS land here; the
  // mounted <EmergencyOverlay> also self-polls /emergency/status every
  // 10s as a fallback. Separate from `activeEmergency` (which tracks
  // tenant-wide LOCKDOWN-style overrides) so the two systems can
  // coexist — a SOS can fire on a screen that's already in lockdown.
  //
  // EMG-04 (2026-11-21) — the page holds EVERY pushed message, keyed by its
  // signed `messageId` (`pushedMessages.ts`); `pushedEmergencyMessage` is the
  // ONE the glass shows: highest severity, then newest — the overlay poll's
  // own order. It used to hold one message that every push replaced and every
  // ALL_CLEAR_MESSAGE nulled, so an INFO banner took a CRITICAL SOS down and
  // clearing any message cleared whatever was shown.
  const [pushedMessages, setPushedMessages] = useState<PushedMessages>(EMPTY_PUSHED_MESSAGES);
  const pushedMessagesRef = useRef<PushedMessages>(EMPTY_PUSHED_MESSAGES);
  const pushedEmergencyMessage: EmergencyMessageView | null = useMemo(() => shownPushedMessage(pushedMessages), [pushedMessages]);
  // Ref mirror for the remote-input lockout below (same pattern as
  // activeEmergencyRef — the key/back handlers live in a closure with
  // [playbackStopped] deps and must read live emergency state).
  const pushedEmergencyMessageRef = useRef<EmergencyMessageView | null>(null);
  const [polledEmergencyHeld, setPolledEmergencyHeld] = useState(false);
  const polledEmergencyHeldRef = useRef(false);
  // The message the overlay's OWN poll is showing (`onPolledMessageChange`).
  // When the first push takes the overlay over (its poll stops while a pushed
  // message is held), that message joins the held set, so a banner pushed
  // after a poll-raised SOS can never hide the SOS.
  const polledMessageRef = useRef<EmergencyMessageView | null>(null);
  // Counts gate-passed ALL_CLEAR_MESSAGEs: a reconcile answer that was in
  // flight while one landed may still list what it took down, so it adds nothing.
  const pushedClearCountRef = useRef(0);
  /** Monotonic + server-corrected clocks for the held set (`pushedMessages.ts` reads none itself). */
  const pushClock = useCallback((): PushClock => ({ monoNowMs: performance.now(), serverNowMs: Date.now() + serverClockOffsetRef.current }), []);
  /** The server-corrected clock a pushed message's `createdAt` is stamped with (the poll's rows carry the server's). */
  const pushedServerNow = useCallback(() => Date.now() + serverClockOffsetRef.current, []);
  /**
   * The one commit point for the held set. Interlock first, then the state —
   * the push path's order since 2026-08-13: the display hold goes up with the
   * message the glass will show (a banner posture only when THAT message is a
   * banner and no tenant / pending override holds the glass). A clear or a
   * reconcile that leaves another message up re-signals for it; one that
   * empties the set does not release anything — the hold is released on one
   * path only, the manifest handler (`emergencyHold.ts` rule 1).
   */
  const commitPushedMessages = useCallback((next: PushedMessages, why: 'push' | 'clear' | 'reconcile') => {
    const before = pushedMessagesRef.current;
    if (next === before && why !== 'push') return;
    const shown = shownPushedMessage(next);
    if (shown && (why === 'push' || shown !== pushedEmergencyMessageRef.current)) {
      signalDisplayEmergencyHold(true, true, isBannerEmergencyMessage(shown) && !activeEmergencyRef.current && !pendingOverrideConfirmRef.current);
    }
    pushedMessagesRef.current = next;
    pushedEmergencyMessageRef.current = shown;
    if (next !== before) setPushedMessages(next);
  }, []);
  /** A gate-passed SOS / TEXT_BROADCAST / MEDIA_ALERT, from either transport. */
  const acceptPushedMessage = useCallback((message: EmergencyMessageView) => {
    const clock = pushClock();
    let state = pushedMessagesRef.current;
    const polled = polledMessageRef.current;
    if (state.entries.size === 0 && polled && polled.id && polled.id !== message.id) {
      state = addPushedMessage(state, polled, clock);
    }
    commitPushedMessages(addPushedMessage(state, message, clock), 'push');
  }, [commitPushedMessages, pushClock]);
  /**
   * A gate-passed ALL_CLEAR_MESSAGE: removes ONLY the id it names. One for an
   * id this screen does not hold, or with no id at all (the API always signs
   * one), changes nothing on the glass — the server-confirmed reconcile below
   * still releases anything the server stopped listing.
   */
  const clearPushedMessageFromPush = useCallback((payload: unknown, transport: 'WS' | 'SSE') => {
    const id = pushedClearMessageId(payload);
    pushedClearCountRef.current += 1;
    if (id && polledMessageRef.current?.id === id) polledMessageRef.current = null;
    const before = pushedMessagesRef.current;
    const next = clearPushedMessage(before, id, performance.now());
    if (next === before) {
      console.warn(`[Player ${transport}] ALL_CLEAR_MESSAGE for ${id ?? '(no message id)'} — not held on this screen; nothing on the glass changes`);
      return;
    }
    commitPushedMessages(next, 'clear');
  }, [commitPushedMessages]);
  // 2026-10-23 (B3) — is the poll-only message a FULL-SCREEN one (SOS /
  // media / CRITICAL text) rather than a banner? Only a full-screen message
  // takes the content down; see `emergencySurface.ts`.
  const [polledEmergencyTakeover, setPolledEmergencyTakeover] = useState(false);
  const polledEmergencyTakeoverRef = useRef(false);
  const bannerHoldFor = (manifestEmergency: boolean) => !manifestEmergency && !pendingOverrideConfirmRef.current
    && (!pushedEmergencyMessageRef.current || isBannerEmergencyMessage(pushedEmergencyMessageRef.current))
    && !polledEmergencyTakeoverRef.current
    && (isBannerEmergencyMessage(pushedEmergencyMessageRef.current) || polledEmergencyHeldRef.current);
  useEffect(() => {
    pushedEmergencyMessageRef.current = pushedEmergencyMessage;
  }, [pushedEmergencyMessage]);
  emergencyMonitor.screenId.current = screenId;
  // 2026-11-23 — a tenant alert (manifest override, drill or live; a signed
  // OVERRIDE being confirmed; the staged emergency board) outranks an INFO /
  // WARN banner: the banner stays HELD but is not drawn while it is up
  // (`emergencySurface.ts` `tenantAlertOnGlass`, the overlay's
  // `suppressBanner`). The paint receipt's expected identity follows what is
  // drawn: the alert, never a banner that is not on the glass. (The scan
  // certifies the topmost visible root first; with the banner not drawn that
  // root is the alert.)
  const tenantAlertUp = tenantAlertOnGlass({
    activeEmergency: !!activeEmergency,
    pendingOverrideConfirm: !!pendingOverrideConfirmRef.current,
    playlistIsEmergency: playlist?.isEmergency === true,
  });
  const drawnPushed = drawnPushedMessage(pushedEmergencyMessage, tenantAlertUp);
  emergencyExpectedIdentityRef.current = drawnPushed
    ? emergencyPaintIdentity(drawnPushed)
    : activeEmergency ? emergencyPaintIdentity(activeEmergency) : null;
  const emergencyRenderExtrasAllowedRef = useRef(true);

  // An alert always wins over the player's question dialog. ANY alert signal
  // — a tenant override, a pushed or polled message, the native hold, an
  // emergency playlist — closes it as "cancel", the render gate hides it in
  // the same commit, and it can never be opened while one is up. Read-only
  // here: nothing on the emergency path changes.
  const remoteDialogBlockedByAlert =
    !!activeEmergency || !!pushedEmergencyMessage || polledEmergencyHeld || emergencyRenderHold
    || phase === 'emergency' || playlist?.isEmergency === true;
  useEffect(() => {
    if (remoteDialogBlockedByAlert) dispatchRemoteDialog({ type: 'emergency' });
    // The screen-PIN keypad too: an alert always wins (it is a cancel).
    if (remoteDialogBlockedByAlert) dispatchPinPad({ type: 'close' });
  }, [remoteDialogBlockedByAlert, dispatchRemoteDialog, dispatchPinPad]);
  // Read by the unpair notice, which opens after an await (a 4 s server
  // answer): the alert state of THAT moment, not of the render that asked.
  const remoteDialogBlockedByAlertRef = useRef(remoteDialogBlockedByAlert);
  useLayoutEffect(() => {
    remoteDialogBlockedByAlertRef.current = remoteDialogBlockedByAlert;
  });
  /** Ask a question from the paired card. `opener` gets the remote back after a cancel. */
  const openRemoteDialog = (kind: RemoteDialogKind, opener: HTMLElement | null) => {
    if (remoteDialogBlockedByAlert || remoteDialogBlockedByAlertRef.current || remoteDialogRef.current.open) return;
    remoteDialogOpenerRef.current = opener;
    dispatchRemoteDialog({
      type: 'open',
      kind,
      // The ref, not this render's value: the unpair notice opens after an await.
      surface: playbackStoppedRef.current ? 'paused' : 'idle',
      danger: kind === 'unpair',
    });
  };
  /**
   * 2026-12-05 — the server refused an on-screen unpair and there is nothing
   * to type (no PIN is set), or it could not be asked: the screen stays
   * paired, and a one-answer notice says where to unpair it instead. OK or
   * Back closes it and the remote goes back to "Unpair device" (rule 15).
   */
  const showUnpairBlocked = (reason: UnpairBlockedReason) => {
    setUnpairBlockedReason(reason);
    const opener = unpairOpenerRef.current;
    unpairOpenerRef.current = null;
    openRemoteDialog('unpair-blocked', opener && opener.isConnected ? opener : null);
  };

  // ── SOFT BLANK — the universal, unbrickable blank (2026-08-25) ─────────
  //
  // Operator contract: "wake and blank should just do that and turn on and
  // off should do that, keep them separate and make them work perfectly on
  // all our models."
  //
  // A remote BLANK used to be forwarded to the APK, which takes an Android
  // device-admin lock. On the incident night that lock latched a Goodview G43
  // and a Mobile A-Frame into a VENDOR standby — glass dark, IR remote and
  // the physical power button both dead, WAKE delivered and useless, mains
  // power-cycle required — and the A-Frame then woke itself back up minutes
  // later with nothing sent to it. So the vendor's own timer owned that
  // state, in both directions, and no probe verdict predicted which panel
  // would do which (an L55VEC with a byte-identical verdict recovered fine).
  //
  // Blank is now THIS: one black div in our own page. It cannot reach panel
  // power, so it can never latch; WAKE always removes it; and it behaves
  // identically on every model, including a browser player with no APK at
  // all. Hardware power moved to the separate POWER_OFF / POWER_ON pair,
  // which is gated server-side on a proven-mechanism allowlist.
  //
  // Session-only, and deliberately: a reload (REFRESH_WEB, a service-worker
  // update, a WebView OOM-kill) un-blanks the screen. That is the safe
  // direction to fail — a screen that comes back on by itself is a nuisance,
  // a screen that cannot come back is a truck roll — and it is exactly the
  // direction the vendor standby failed in. Persisting a blank across
  // reloads needs a server-held flag and is a recorded follow-up.
  const [softBlank, setSoftBlank] = useState(false);
  const softBlankRef = useRef(false);
  /**
   * The overlay's real DOM node, or null when it is not on the glass.
   *
   * ⚠️ THIS IS THE PROOF, AND `softBlank === true` IS NOT.
   *
   * The 2026-08-25 field failure was exactly this gap: state flipped, the
   * dispatcher logged "soft BLANK → overlay ON", the server audited
   * `dispatched / delivered:true` — and no pixel changed, because the render
   * exit that panel was taking never mounted the div. Every layer reported
   * success and the only honest witness (the DOM) was never asked.
   *
   * So the callback ref below is the witness, and `applyDisplayControl`
   * asks it a beat after every soft BLANK. A React ref callback fires on
   * mount and unmount, which is precisely "is it there".
   */
  const softBlankNodeRef = useRef<HTMLDivElement | null>(null);
  const applySoftBlank = useCallback((on: boolean) => {
    if (softBlankRef.current === on) return;
    softBlankRef.current = on;
    setSoftBlank(on);
  }, []);

  /**
   * SOFT DIM — the brightness half of the split (2026-08-25).
   *
   * Alpha, 0 … SOFT_DIM_MAX_ALPHA. Arrives only for panels whose brightness
   * mechanism the field proved is a silent no-op (a non-writable
   * `/sys/class/backlight/*` node falling through to `settings`), so on M43
   * and L55VEC this stays 0 forever and the APK keeps driving the real
   * backlight exactly as it does today.
   *
   * Rendered through the SAME node as the blank rather than a second
   * stacking layer: one node means one render-exit rule, one paint proof and
   * one emergency clear, instead of three of each that can drift apart. The
   * two states differ only in opacity and hit-testing — a blank is opaque
   * and swallows touches, a dim is translucent and must not.
   *
   * Session-only, like the blank, and for the same reason: a reload fails
   * BRIGHT. The worst case is a screen that comes back at full brightness
   * on its own, which is a nuisance; the other direction is a truck roll.
   */
  const [softDim, setSoftDim] = useState(0);
  const softDimRef = useRef(0);
  const applySoftDim = useCallback((alpha: number) => {
    const next = Number.isFinite(alpha) ? Math.min(1, Math.max(0, alpha)) : 0;
    if (softDimRef.current === next) return;
    softDimRef.current = next;
    setSoftDim(next);
  }, []);

  /**
   * The seam `dispatchDisplayControl` drives. The RULES live in
   * displayControl.ts (unit-tested without mounting this page); this object
   * is only the capabilities that module cannot have on its own — write the
   * overlay (opaque or dimmed), and read live emergency state.
   */
  const softBlankSinkRef = useRef<SoftBlankSink>({
    set: (on: boolean) => applySoftBlank(on),
    setDim: (alpha: number) => applySoftDim(alpha),
    emergencyDisplayed: () =>
      !!activeEmergencyRef.current || !!pushedEmergencyMessageRef.current,
  });

  // ── SOFT ON/OFF SCHEDULE (2026-09-02) ──────────────────────────────────
  // Owns "what did the schedule last apply" so a manual Wake during an off
  // window sticks until the next boundary (edge-triggered — see the module
  // header). Windows are installed from the manifest handler below, next to
  // the hard-schedule install; the level is re-evaluated on a 30 s timer.
  // The same sink as the manual soft blank: one overlay node, one
  // render-exit rule, one emergency clear.
  const softScheduleRef = useRef<SoftScheduleRunner | null>(null);
  if (!softScheduleRef.current) {
    // POLARITY: the runner speaks "display on"; the blank sink speaks "blank
    // on". The adapter flips it — handing the sink over directly is the
    // 2026-09-02 "saved the schedule and everything turned off" bug.
    softScheduleRef.current = new SoftScheduleRunner(scheduleSinkFromBlankSink(softBlankSinkRef.current));
  }
  useEffect(() => {
    const id = setInterval(() => {
      try {
        const r = softScheduleRef.current?.tick(Date.now());
        if (r && r.status === 'applied') {
          console.log(`[display] soft schedule → ${r.on ? 'WAKE' : 'BLANK'} (overlay ${r.on ? 'OFF' : 'ON'})`);
        }
      } catch (e) {
        console.warn('[display] soft schedule tick failed:', (e as Error)?.message);
      }
    }, SOFT_SCHEDULE_TICK_MS);
    return () => clearInterval(id);
  }, []);

  // EMERGENCY ALWAYS PUNCHES THROUGH. Second of the two guarantees (the
  // first is the drop inside dispatchDisplayControl, the third is the render
  // condition on the overlay itself). Belt and braces on purpose: an alert
  // painted behind a black div is the one failure mode of this feature that
  // could get someone hurt, and the three checks fail independently.
  useEffect(() => {
    if (activeEmergency || pushedEmergencyMessage || polledEmergencyHeld) {
      applySoftBlank(false);
      // The dim comes down too. A translucent black film over a lockdown
      // notice is not a blank, but it is contrast taken away from the one
      // thing on that screen that matters.
      applySoftDim(0);
      // 1.1.51 — tell the schedule runner its OFF was taken down, so the
      // first tick after the all-clear puts a soft-scheduled-OFF screen back
      // to OFF (it used to read `steady` until the next morning's boundary).
      softScheduleRef.current?.alertTookOverlayDown();
      return;
    }
    // The alert ended: re-evaluate the level now rather than at the next
    // 30 s tick (an OFF deferred by rule 5, or one taken down above).
    try {
      const r = softScheduleRef.current?.tick(Date.now());
      if (r && r.status === 'applied') {
        console.log(`[display] soft schedule after all-clear → ${r.on ? 'WAKE' : 'BLANK'} (overlay ${r.on ? 'OFF' : 'ON'})`);
      }
    } catch (e) {
      console.warn('[display] soft schedule re-evaluation after all-clear failed:', (e as Error)?.message);
    }
  }, [activeEmergency, pushedEmergencyMessage, polledEmergencyHeld, applySoftBlank, applySoftDim]);

  // ── DISPLAY-CONTROL EMERGENCY INTERLOCK (2026-08-13) ──────────────────
  // The display-control layer in the APK can add a full-screen blackout
  // overlay ABOVE this WebView, dim the window to near-zero and blank the
  // panel on an AlarmManager schedule. None of that may happen while a
  // lockdown / evacuation / weather alert is on the glass.
  //
  // ⚠️ THIS EFFECT ONLY EVER RAISES THE HOLD — it never releases one.
  //
  // The native hold is PERSISTED across a process restart (that is half the
  // point of it). This web bundle, meanwhile, can reload on its own at any
  // time — a REFRESH_WEB, a service-worker update, a WebView OOM-kill. On
  // that reload the component mounts with `activeEmergency === null` for
  // the handful of frames before the cached emergency hydrates and the
  // first manifest lands. If this effect released on `false`, a reload
  // during a live lockdown would drop a legitimate hold and re-arm blanking
  // on a screen showing an active alert. So the release lives on exactly
  // one path — the manifest handler in fetchContent — which is the server
  // of record, and which also carries the live pushed-message state.
  //
  // Effects run after commit, i.e. in the same frame the alert paints, and
  // the call is a no-op on a browser player or an APK without the method.
  useEffect(() => {
    if (activeEmergency) signalDisplayEmergencyHold(true);
    else if (pushedEmergencyMessage) signalDisplayEmergencyHold(true, false, isBannerEmergencyMessage(pushedEmergencyMessage));
  }, [activeEmergency, pushedEmergencyMessage]);

  // SECURITY (2026-07-31, operator): "the remote shouldn't allow anyone to
  // even exit out of the warning — what if the bad guy has some universal
  // remote." During ANY displayed emergency (tenant-wide override OR pushed
  // SOS/broadcast), the local remote must be inert:
  //  1. Force-close the Stop/Exit splash the moment an
  //     emergency activates — the alert takes the glass even if someone
  //     parked the kiosk on the splash first (the stopped splash renders
  //     ABOVE playback, so leaving it up would hide a lockdown).
  //  2. The back/key handlers below refuse to open overlays while an
  //     emergency is displayed.
  //  3. The Back trap (backTrap.ts) keeps ONE same-document entry on top of
  //     the WebView's history, so a remote Back can only ever traverse onto
  //     this page — never away from the alert — and the traversal re-arms it.
  // Clearing remains SERVER-ONLY (authenticated all-clear → manifest).
  //
  // 2026-09-01 (TC22 → GUQ/G65 field finds): this effect used to push and
  // pop its own `eduEmergencyLock` sentinel. The first fix released it on
  // all-clear; the field then showed the sentinel was only ONE source of
  // back-history — every native reload leaves a cross-document entry too, and
  // the APK's Back handler walks that stack one page load per press. The
  // trap now owns all of it: on the APK shell it is armed for the page's
  // whole life (module evaluation + the mount effect below), and here it is
  // armed for any client while an alert is displayed. Only a NON-shell player
  // (browser, Taurus) releases it on clear, so a browser Back can leave
  // /player again once the alert is over.
  useEffect(() => {
    const emergencyDisplayed = !!activeEmergency || !!pushedEmergencyMessage;
    if (!emergencyDisplayed) {
      if (!isAndroidWebView()) releaseBackTrap();
      return;
    }
    setPlaybackStopped(false);
    setExitUnavailable(false);
    armBackTrap();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!activeEmergency, !!pushedEmergencyMessage]);

  // APK shell: keep the Back trap armed for the page's whole life. Module
  // evaluation armed it before hydration; Next's HistoryUpdater then rewrote
  // the entry's state at hydration, so re-stamp the marker here (in place —
  // armBackTrap never stacks). Also exposes a mount counter so the e2e
  // harness can prove a trap traversal neither reloads nor remounts the page.
  useEffect(() => {
    try {
      const w = window as unknown as { __eduPlayerMounts?: number };
      w.__eduPlayerMounts = (w.__eduPlayerMounts || 0) + 1;
      // BOOT PROOF (2026-09-01, Android-9 Taurus field find): the splash's
      // "Connecting to your CMS…" and "Online" are SERVER-RENDERED text — a
      // kiosk whose player script never ran (a runtime API the WebView lacks,
      // a chunk that failed to parse) shows exactly those words forever, with
      // no error and no live remote handler. The pin script in layout.tsx
      // watches for this attribute and, when it never appears, says so on the
      // glass instead of letting the static text lie.
      document.documentElement.setAttribute('data-edu-booted', '1');
      // The red "Player did not start" line (layout.tsx) is a claim that
      // this script never ran. It just did: if a slow cold boot let it
      // appear, take it down now — it must never sit over content.
      try { document.getElementById('edu-boot-failed')?.remove(); } catch { /* not ours to keep */ }
      // …and tell the APK the same thing, at the same instant. The
      // attribute is for a human at the glass; this is for the native boot
      // watchdog, which is the only thing that can raise a diagnostic
      // screen when this code never runs at all. See bootDiagnostics.ts.
      reportClientBooted();
    } catch { /* diagnostics only */ }
    if (isAndroidWebView()) armBackTrap();
  }, []);

  // ── LIFE-SAFETY BACKSTOP (2026-07-04) — HTTP reconcile for a stranded
  // pushed emergency. A pushed message is set by WS/SSE and cleared by an
  // ALL_CLEAR_MESSAGE over that same transport; if that clear is dropped (WS
  // blip) or freshness-gated (clock-skewed kiosk past the 30s staleness gate),
  // the SOS / broadcast / media-alert takeover strands on the wall forever —
  // and EmergencyOverlay's own self-poll is DISABLED while a pushed `message`
  // prop is present. This poll makes the SERVER the sole arbiter for the
  // pushed messages too (the same principle the manifest already applies to
  // tenant-wide lockdowns): an id the device-authed /emergency/messages
  // endpoint no longer lists as active is cleared. FAIL-SAFE toward
  // OVER-alerting — see reconcileStrandedEmergency(): only a SUCCESSFUL poll
  // that confirms absence TWICE in a row clears it; an offline/erroring poll
  // leaves the alert up untouched.
  //
  // EMG-04 (2026-11-21): the rule runs for EVERY held id, not only the shown
  // one, and a message the server lists that this page does not hold joins
  // the set (a push that never arrived here must not stay hidden behind a
  // banner that did). Same request, same cadence — the answer was already
  // fetched; it is now read both ways (`reconcilePushedMessages`).
  const hasPushedMessages = pushedMessages.entries.size > 0;
  // Bumped when the set empties: an answer still in flight then is ignored
  // (the overlay's own poll owns the glass again).
  const pushedReconcileGenRef = useRef(0);
  const reconcilePushedNow = useCallback(async () => {
    const token = getDeviceToken();
    if (!token) return;
    const gen = pushedReconcileGenRef.current;
    const clears = pushedClearCountRef.current;
    const sentMono = performance.now();
    try {
      const res = await fetch(`${getApiRoot()}/api/v1/emergency/messages`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (gen !== pushedReconcileGenRef.current || !res.ok) return; // transient failure ≠ a confirmed clear
      const json = await res.json();
      if (gen !== pushedReconcileGenRef.current || !Array.isArray(json?.active)) return;
      const before = pushedMessagesRef.current;
      const next = reconcilePushedMessages(before, {
        active: json.active.map(emergencyMessageFromPollRow),
        sentMono,
        mayAdd: clears === pushedClearCountRef.current,
      }, pushClock());
      if (next === before) return;
      for (const id of removedPushedMessageIds(before, next)) {
        console.warn(
          `[Player] emergency message ${id} no longer active server-side — ` +
            `clearing stranded overlay (missed ALL_CLEAR_MESSAGE backstop)`,
        );
      }
      for (const id of addedPushedMessageIds(before, next)) {
        console.warn(`[Player] emergency message ${id} is active server-side but was not held here — raising it (missed push backstop)`);
      }
      commitPushedMessages(next, 'reconcile');
    } catch {
      /* offline — keep the alert up (fail-safe toward over-alerting) */
    }
  }, [commitPushedMessages, pushClock]);
  useEffect(() => {
    if (!hasPushedMessages) return; // nothing on screen to reconcile
    if (!getDeviceToken()) return; // only paired devices ever receive a WS-pushed message
    // Interval-only (no immediate tick): the server persists the message row
    // BEFORE publishing the WS push, so by the first poll a still-live message
    // is guaranteed to be in the active set — the grace period prevents a
    // just-pushed alert from being reconciled away in a persist/poll race.
    const h = setInterval(() => { void reconcilePushedNow(); }, 12_000);
    return () => { pushedReconcileGenRef.current += 1; clearInterval(h); };
  }, [hasPushedMessages, reconcilePushedNow]);
  // 2026-10-23 (launch QA B3b) — EXPIRY. The server stops listing a message
  // at its `expiresAt`; the 12 s cadence then needed up to two more polls
  // (~24 s) to confirm, and the screen kept the ended alert that long. Two
  // extra reconciles right after the expiry of the message ON THE GLASS (1 s
  // and 4 s past it, device clock) make the confirm land within ~5 s. Both
  // are the same two-miss rule — a device clock running early simply finds
  // the id still active (streak reset), one running late is covered by the
  // interval; nothing here clears on the clock alone.
  useEffect(() => {
    if (!pushedEmergencyMessage || !getDeviceToken()) return;
    const expiresAtMs = typeof pushedEmergencyMessage.expiresAt === 'number' ? pushedEmergencyMessage.expiresAt * 1000 : null;
    if (expiresAtMs === null) return;
    const untilExpiry = Math.max(0, expiresAtMs - Date.now());
    if (untilExpiry >= 24 * 60 * 60 * 1000) return;
    const timers = [
      setTimeout(() => { void reconcilePushedNow(); }, untilExpiry + 1_000),
      setTimeout(() => { void reconcilePushedNow(); }, untilExpiry + 4_000),
    ];
    return () => { timers.forEach(clearTimeout); };
  }, [pushedEmergencyMessage, reconcilePushedNow]);

  const [cacheStatus, setCacheStatus] = useState<CacheStatus | null>(null);
  // Sprint 13 — live CTS scoreboard state pushed from the CtsBridge via
  // the API's signed-WS broadcast on `device:<screenId>` channel. Any
  // mounted scoreboard widget can consume this through a future
  // context provider; for now we just hold the latest snapshot so
  // CtsScoreboard reads it from a window-level event the same way
  // EmergencyOverlay does. State type is `any` because the snapshot
  // shape is owned by @cms/scoreboard-cts CtsFullSnapshot — we don't
  // want this 7400-line file importing the package types when the
  // bridge already does.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [currentGameState, setCurrentGameState] = useState<any | null>(null);

  // Phase D1.5 — touch builder overlay layer. The dispatcher in
  // dispatchTouchAction() publishes `edu:touch-overlay` /
  // `edu:touch-navigate` / `edu:touch-sound-toggle` CustomEvents when
  // a visitor taps a zone with a TouchActionConfig. This state +
  // listener pair turns those events into actual on-screen behavior:
  //
  //   touchOverlay      — modal shown on top of the current scene.
  //                       Shape: { kind: 'iframe', url } | { kind:
  //                       'video', assetId, returnOnEnd? } | { kind:
  //                       'asset', assetId }. Tap-outside dismisses.
  //   touchMuted        — current sound state for in-scene videos.
  //                       Defaults to muted (kiosk convention).
  //                       Visitor taps "sound on/off" to flip.
  //
  // goto-template navigation is handled by the existing fetchContent
  // path; we just fire it with a target template id when the
  // edu:touch-navigate event arrives.
  const [touchOverlay, setTouchOverlay] = useState<
    | { kind: 'iframe'; url: string }
    | { kind: 'video'; assetId: string; returnOnEnd: boolean }
    | { kind: 'asset'; assetId: string }
    | null
  >(null);
  const [touchMuted, setTouchMuted] = useState<boolean>(true);
  // Phase D1.5 — touch navigation. When a visitor taps a
  // goto-template action, we fetch the target template and render it
  // FULL-SCREEN on top of the current playlist. A small "← Back"
  // affordance + 60 s idle timeout (configurable per scene) returns
  // them to the home template. Until D2 ships the multi-scene
  // TemplateScene model, goto-template essentially overlays a
  // sibling template — same effect as a scene change for visitors.
  const [touchNavigatedTemplate, setTouchNavigatedTemplate] = useState<any | null>(null);
  // Phase D2 — current scene within the active template. Null
  // defaults to "render every zone" so single-scene legacy templates
  // (every zone has sceneId pointing to the lone default scene)
  // keep rendering normally. Once a goto-scene action fires we
  // pin the sceneId and the zone render path filters accordingly.
  const [currentSceneId, setCurrentSceneId] = useState<string | null>(null);
  // 2026-12-11 — the visitor's page walk (touchPageHistory.ts): the page on
  // the glass plus the pages they came from, so Back opens the PREVIOUS page.
  // A ref, not state: only the scene-change listener reads it, and
  // currentSceneId stays the one value the render path filters by.
  const pageNavRef = useRef<PageNav>(EMPTY_PAGE_NAV);
  // A page id this template does not have is ignored; logged once per id.
  const unknownPageLoggedRef = useRef<Set<string>>(new Set());
  // FIX (player-007): when the kiosk is in production but cannot find a
  // signed device JWT, the WS HELLO falls back to a `dev_<screenId>_*`
  // token that the server rejects unless DEV_WS_ALLOW=true. In prod
  // this means real-time silently degrades to HTTP polling — operator
  // sees no warning. We surface a visible banner so the kiosk can be
  // re-paired or the token re-issued.
  const [unsignedWsTokenWarning, setUnsignedWsTokenWarning] = useState<boolean>(false);
  const lastEmergencySetHashRef = useRef<string>('');
  // One emergency-tier push at a time (2026-09-26): a large alert file is now
  // driven chunk by chunk from the page, which can outlast the 15-minute
  // sync interval on a slow link. A second overlapping drive would race the
  // first at the same offsets ('busy' answers) for nothing.
  const emergencyCacheInFlightRef = useRef<boolean>(false);
  // HIGH-5: track the last set of playlist asset URLs we pushed to the SW.
  // Equal hash = no-op skip; saves a postMessage + SW work on every poll.
  const lastPlaylistSetHashRef = useRef<string>('');
  const playlistCacheInFlightRef = useRef<string>('');
  // ── Playlist cache drive + retry (2026-09-26, 4K cache-fill incident) ──
  // The last asset set applyManifest computed, kept so a retry can run
  // WITHOUT a fresh manifest apply: an unchanged manifest poll is a 304, and
  // before this a failed download was only reconsidered on a full apply — a
  // screen could stream its 4K clip from origin for the rest of the session.
  const playlistCacheAssetsRef = useRef<{ setHash: string; assets: PlaylistCacheAsset[]; keepUrls?: string[] } | null>(null);
  const playlistCacheRetryRef = useRef(new PlaylistCacheRetryPolicy());
  // When this document first saw a native session presenting (cache-drive yield, nativeYield.ts).
  const nativeYieldSinceRef = useRef<number | null>(null);
  const playlistCacheAbortRef = useRef<AbortController | null>(null);
  const startPlaylistPrecacheRef = useRef<(setHash: string, assets: PlaylistCacheAsset[], keepUrls?: string[]) => void>(() => {});
  // Stable keys (stableManifestUrlKey) of media the worker confirmed on disk.
  // State, not a ref: the render reads it to decide which items may play.
  const [cachedMediaKeys, setCachedMediaKeys] = useState<ReadonlySet<string>>(() => new Set());
  const cachedMediaKeysRef = useRef<ReadonlySet<string>>(cachedMediaKeys);
  useEffect(() => { cachedMediaKeysRef.current = cachedMediaKeys; }, [cachedMediaKeys]);
  // ── Readiness-gated playback (2026-09-26) ─────────────────────────────
  // Whether this player HAS an offline cache to wait for. 'unavailable' (no
  // service worker / Cache API, or a registration that failed) means every
  // item plays by streaming — a player without a cache is never stranded.
  // 'unknown' lasts the few ms until the registration answers.
  const [cacheDrive, setCacheDrive] = useState<CacheDriveState>('unknown');
  const cacheDriveRef = useRef<CacheDriveState>('unknown');
  useEffect(() => { cacheDriveRef.current = cacheDrive; }, [cacheDrive]);
  // Per-file playback evidence (2026-10-11): whether the clip a sample came
  // from played off the verified cache. `true` only when the worker confirmed
  // it on disk, `false` only when this player has no cache at all, otherwise
  // unknown (null) — never guessed. Refs, so no re-render is involved.
  useEffect(() => {
    videoQualityTracker.setContext({
      cachedFor: (url: string) => {
        if (cacheDriveRef.current === 'unavailable') return false;
        return cachedMediaKeysRef.current.has(stableManifestUrlKey(url)) ? true : null;
      },
    });
    return () => videoQualityTracker.setContext({});
  }, []);
  // The large file the page is driving into the cache right now — feeds the
  // splash's real download bar while nothing is ready to play.
  const [workerDownload, setLargeDownload] = useState<{ name: string; bytesLoaded: number; bytesTotal: number | null; phase?: DownloadPhase } | null>(null);
  // Native-first store mode (§6): the splash shows the STORE's real download
  // when the page is not driving one itself (the store fetches native files).
  const largeDownload = workerDownload ?? storeDownload;
  // The same fact for the telemetry tick, which cannot read state (2026-09-27):
  // the dashboard shows this download's progress from the cache report.
  // Telemetry only — nothing here decides what plays.
  const largeDownloadRef = useRef(largeDownload);
  useEffect(() => { largeDownloadRef.current = largeDownload; }, [largeDownload]);
  // A media playlist the manifest delivered while NONE of its items was
  // ready (every file large and still downloading). What is on glass stays
  // until one of them lands; the commit runs from the readiness effect below.
  type PendingPlaylistCommit = {
    sig: string;
    name: string;
    items: any[];
    isEmergency: boolean;
    readiness: ReadinessItem[];
    manifest: { m: any; fromCache: boolean };
    /**
     * A PURE file swap of what is on glass (renditionSwap.ts, 2026-10-12): the
     * items whose video file changes, and — once every new file is on disk —
     * the item on glass and the loop-boundary sequence at that moment. The
     * current files keep playing until then, and the swap lands at the next
     * natural boundary, never mid-play.
     */
    swap?: { ids: Set<string>; armed: { activeItemId: string | null; boundarySeq: number } | null };
    /** Playlist fallback (rule 20): what this commit puts on the glass. Absent = nothing ranked (an alert board, a legacy manifest). */
    fallback?: FallbackCommitted | null;
  };
  const pendingPlaylistCommitRef = useRef<PendingPlaylistCommit | null>(null);
  // Re-evaluates a held file swap when a loop wraps (no timer).
  const [swapEpoch, setSwapEpoch] = useState(0);

  // Memoized sorted playlist + item-validity check.
  const isTemplate = !!playlist?.template;
  const emergencyTemplateIdentity = activeEmergency && playlist?.isEmergency && isTemplate
    ? emergencyPaintIdentity(activeEmergency) : null;
  const [readyEmergencyTemplate, setReadyEmergencyTemplate] = useState<{ template: any; identity: string } | null>(null);
  const emergencyTemplateReady = !!emergencyTemplateIdentity && !playbackStopped &&
    readyEmergencyTemplate?.template === playlist?.template && readyEmergencyTemplate?.identity === emergencyTemplateIdentity;
  useEffect(() => {
    if (!emergencyTemplateIdentity || playbackStopped) {
      setReadyEmergencyTemplate(null);
      return;
    }
    const template = playlist?.template;
    const identity = emergencyTemplateIdentity;
    // The wrapper mounts before its lazy widgets. Keep the protective alert
    // until a zone contains actual text/decoded pixels, and restore it if a
    // quiet widget error leaves the template empty. Never count style text,
    // the fallback itself, or a loading/failed image as template content.
    const visible = (el: Element): boolean => {
      for (let node: Element | null = el; node; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' || style.opacity === '0') return false;
        if (node === templateRootRef.current) break;
      }
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };
    const sample = () => {
      const root = templateRootRef.current;
      const ready = !!root && Array.from(root.querySelectorAll<HTMLElement>('[data-zone-id]')).some(zone => {
        if (!visible(zone)) return false;
        const walker = document.createTreeWalker(zone, NodeFilter.SHOW_TEXT);
        let text: Node | null;
        while ((text = walker.nextNode())) {
          const parent = text.parentElement;
          if (!text.textContent?.trim() || !parent || parent.closest('style,script,svg') || !visible(parent)) continue;
          const range = document.createRange();
          range.selectNodeContents(text);
          if (Array.from(range.getClientRects()).some(rect => rect.width > 0 && rect.height > 0)) return true;
        }
        return Array.from(zone.querySelectorAll<HTMLImageElement | HTMLVideoElement>('img,video')).some(media =>
          visible(media) && (media instanceof HTMLImageElement
            ? media.complete && media.naturalWidth > 0
            : media.readyState >= 2 && media.videoWidth > 0 && !media.error));
      });
      setReadyEmergencyTemplate(previous => ready
        ? previous?.template === template && previous?.identity === identity ? previous : { template, identity }
        : previous === null ? previous : null);
    };
    const frame = requestAnimationFrame(sample);
    const timer = setInterval(sample, 100);
    return () => { cancelAnimationFrame(frame); clearInterval(timer); };
  }, [emergencyTemplateIdentity, playlist?.template, playbackStopped]);
  // 2026-09-29 (RIOT Cleveland, both screens): N copies of ONE video are one
  // video that repeats. Three items are three slides, and a loop of three ended
  // every lap in a cut to black and a one-second fade up (the outgoing copy
  // unmounts the instant the next is active — audit F4) while the player held a
  // second, hidden copy of the SAME file decoding beside the first: two
  // hardware decoders for one picture, on boxes that were never meant to run
  // two. Collapsed here, before anything else looks at the list, so every later
  // rule (solo, native loop, two-deck hand-off, readiness, the seam probe) sees
  // the operator's intent (collapseCopies.ts). Never under frame-locked sync (the
  // timeline counts items) and never for an emergency playlist.
  const collapseCopiesForLoop = !syncLocked && !playlist?.isEmergency;
  const sorted = useMemo(() => {
    const ordered = playlist && !isTemplate
      ? [...(playlist.items || [])].sort((a: any, b: any) => a.sequenceOrder - b.sequenceOrder)
      : [];
    return collapseCopiesForLoop ? [...collapseIdenticalVideoCopies(ordered)] : ordered;
  }, [playlist, isTemplate, collapseCopiesForLoop]);
  // 2026-10-24 — judged on the SCREEN's wall clock (manifest `timeZone`),
  // not the device's; a ref read, so the callback stays stable. Semantics
  // unchanged: isItemWindowOpen is the same gate that lived inline here.
  const isItemValid = useCallback((item: any) => isItemWindowOpen(item, new Date(), screenTimeZoneRef.current), []);

  // ── The readiness gate (2026-09-26) ───────────────────────────────────
  // Which items may be mounted right now (mediaReadiness.ts). An emergency
  // playlist is exempt — life-safety content shows at once, streamed if it
  // must be (rule 11: the alert decision precedes everything, including a
  // download). Everything else: a large file waits for its native bytes.
  const readinessItems = useMemo<ReadinessItem[]>(
    () => sorted.map((item: any) => ({
      id: String(item.id),
      large: isLargeMedia({
        url: playbackUrlFor(item.asset?.fileUrl || '', item.asset?.mimeType),
        sizeBytes: item.asset?.sizeBytes ?? null,
      }),
      cacheKey: stableManifestUrlKey(playbackUrlFor(item.asset?.fileUrl || '', item.asset?.mimeType)),
    })),
    [sorted],
  );
  const [safetyClock, setSafetyClock] = useState(() => Date.now());
  useEffect(() => {
    if (playlist?.isEmergency) return;
    const tick = setInterval(() => setSafetyClock(Date.now()), 60_000);
    return () => clearInterval(tick);
  }, [playlist?.isEmergency]);
  // Native-first STORE MODE (design §6): mediaReadiness is unchanged; only its
  // inputs move. When the manifest names native-first for this face and the
  // app reports `store.mode = active`, the face's native-selected file is on
  // disk exactly when the app's store lists its digest, and the drive is
  // 'ready' (never 'unavailable' = "stream everything"). Anything else —
  // including a store that cannot be read — is the worker path, unchanged.
  const nativeFirstReadiness = useCallback((descriptor: NativeVideoDescriptor | null, drive: CacheDriveState, keys: ReadonlySet<string>) => {
    const facts = nativeFirstFaceRef.current?.facts ?? null;
    const storeMode = !!facts && !!descriptor && facts.protocolMax >= NATIVE_FIRST_PROTOCOL &&
      facts.nativeFirst && facts.nativeSolo && descriptor.nativeFirst !== false;
    return storeModeReadiness({
      storeMode,
      store: facts?.store ?? null,
      workerDrive: drive,
      workerKeys: keys,
      nativeFiles: descriptor
        ? [{ key: stableManifestUrlKey(playbackUrlFor(descriptor.asset.url, 'video/mp4')), sha256: descriptor.asset.sha256 }]
        : [],
    });
  }, []);
  const readinessInputs = useMemo(
    () => nativeFirstReadiness(nativeVideoDescriptor, cacheDrive, cachedMediaKeys),
    // nativeFirstSig: the store's mode / generation / ready list moved.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [nativeFirstReadiness, nativeVideoDescriptor, cacheDrive, cachedMediaKeys, nativeFirstSig],
  );
  // For the telemetry tick (`cache.source`), which cannot read state.
  const readinessSourceRef = useRef<'store' | 'worker'>('worker');
  readinessSourceRef.current = readinessInputs.source;
  const readyIds = useMemo<ReadonlySet<string>>(
    () => (playlist?.isEmergency
      ? new Set(readinessItems.map((r) => r.id))
      : new Set([...readyItemIds(readinessItems, readinessInputs.cacheDrive, readinessInputs.onDisk)].filter(id => {
          const item = sorted.find(candidate => String(candidate.id) === id);
          return !item?.asset || !playbackSafety().blocked(safetyUrlFor(item), item.asset.fileHash, safetyClock);
        }))),
    [playlist?.isEmergency, readinessItems, readinessInputs, sorted, safetyClock],
  );
  const readyAt = useCallback(
    (index: number) => { const it = sorted[index]; return !!it && readyIds.has(String(it.id)); },
    [sorted, readyIds],
  );
  // ── Unplayable items (2026-10-05, media beta-test campaign) ────────────
  // One undecodable video froze a free-running screen for good on its SECOND
  // visit, and a broken image (or an audio file — there is no audio branch,
  // it fell through to <img>) was a black slide every lap. The failure was
  // recorded (`markItemFailed`) but only to detect "EVERY item failed"; the
  // slide choice never asked. So the failed <video> stayed mounted as the
  // hidden next-up slide, came back as the SAME errored element, never fired
  // `error` again — and a video advances only on `ended`/`error` (the free-run
  // heartbeat skips videos; the stall watchdog reads a paused element as
  // intentional). Now a failed item is out of the rotation exactly like a file
  // still downloading: free-run steps over it, a synced group holds its slot,
  // nothing playable shows the "Content unavailable" card. Keyed by item +
  // file + digest, so a re-publish is tried at once; the same file again after
  // UNPLAYABLE_RETRY_MS, judged on the minute `safetyClock`. In memory only —
  // playbackSafety.ts persists the one class that must survive a reload.
  // NEVER for an emergency playlist: how an alert's content plays is not
  // changed by a signage reliability fix (owner sign-off required).
  const unplayableLedgerRef = useRef(new UnplayableLedger());
  const [unplayableRev, setUnplayableRev] = useState(0);
  const unplayableIds = useMemo<ReadonlySet<string>>(() => {
    const out = new Set<string>();
    if (playlist?.isEmergency) return out;
    for (const item of sorted) {
      const key = unplayableKey({ id: String(item.id), url: String(item.asset?.fileUrl || ''), hash: item.asset?.fileHash ?? null });
      if (!playerCanShow(item.asset?.mimeType) || unplayableLedgerRef.current.isUnplayable(key, safetyClock)) out.add(String(item.id));
    }
    return out;
    // unplayableRev: the ledger is a ref — a recorded failure bumps it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playlist?.isEmergency, sorted, safetyClock, unplayableRev]);
  const unplayableAt = useCallback(
    (index: number) => { const it = sorted[index]; return !!it && unplayableIds.has(String(it.id)); },
    [sorted, unplayableIds],
  );
  const allItemsUnplayable = useMemo(
    () => !playlist?.isEmergency && everyItemUnplayable(sorted.length, unplayableAt),
    [playlist?.isEmergency, sorted.length, unplayableAt],
  );
  const playableAt = useCallback(
    (index: number) => readyAt(index) && isItemValid(sorted[index]) && !unplayableAt(index),
    [sorted, readyAt, isItemValid, unplayableAt],
  );
  const activeSlot = useMemo(
    () => resolveActiveSlot({ counter: currentIndex, n: sorted.length, syncLocked, playable: playableAt, ready: readyAt }),
    [currentIndex, sorted.length, syncLocked, playableAt, readyAt],
  );
  // The slide a synced screen keeps on glass while its timeline slot is held
  // (an unready file must not be mounted; skipping would break the group's
  // phase — on-screen = f(manifest, syncedNow)). Null until something shows.
  // The last TWO shown (newest first): when the slide on glass is the one that
  // just failed, the hold falls back to the one before it, never to a slide
  // that is no longer mounted (black) — pickHeldSlide in unplayableMedia.ts.
  const [recentShown, setRecentShown] = useState<(number | null)[]>([]);
  useEffect(() => {
    const shown = activeSlot.activeIndex;
    if (shown !== null && !activeSlot.held) setRecentShown((prev) => (prev[0] === shown ? prev : [shown, prev[0] ?? null]));
  }, [activeSlot]);
  const displayIndex: number | null = activeSlot.held
    // An emergency playlist holds exactly as before: the last shown slide only.
    ? pickHeldSlide(playlist?.isEmergency ? recentShown.slice(0, 1) : recentShown, sorted.length, (i) => readyAt(i) && !unplayableAt(i))
    : activeSlot.activeIndex;
  // The item on glass, for the failure callback below: only THAT item failing
  // means nothing is shown. A hidden slide failing at mount must not flip the
  // render proof to "Loading content" under a picture that is playing.
  const displayedItemIdRef = useRef<string | null>(null);
  // Glass continuity: the same item as its failure identity (unplayableKey)
  // and as its cache key — what a success proves good, and what an empty
  // cache report must never unmount.
  const displayedItemKeyRef = useRef<string | null>(null);
  const displayedCacheKeyRef = useRef<string | null>(null);
  useEffect(() => {
    const it = displayIndex !== null ? sorted[displayIndex] : null;
    displayedItemIdRef.current = it ? String(it.id) : null;
    displayedItemKeyRef.current = it
      ? unplayableKey({ id: String(it.id), url: String(it.asset?.fileUrl || ''), hash: it.asset?.fileHash ?? null })
      : null;
    displayedCacheKeyRef.current = it
      ? stableManifestUrlKey(playbackUrlFor(it.asset?.fileUrl || '', it.asset?.mimeType))
      : null;
  }, [displayIndex, sorted]);

  // ── NATIVE-FIRST: the engine decision BEFORE the mount (design §3.1) ────
  // The raised hold, read the way applyManifest's emergency step reads it:
  // decideFaceEngine answers `web` for it first (§7 E2).
  const nativeFirstHoldRaised = emergencyPlaybackHold || !!activeEmergency || (!!pushedEmergencyMessage && !isBannerEmergencyMessage(pushedEmergencyMessage)) || polledEmergencyTakeover || !!pendingOverrideConfirmRef.current;
  // Operator overlays are YIELDS (native steps aside, the same content resumes natively).
  const nativeFirstOverlay: FaceYield | null = showUpdatePrompt ? 'update-prompt'
    : softBlank ? 'soft-blank'
    : showCanvasEditor ? 'canvas-editor'
    : touchOverlay ? 'touch-overlay'
    : null;
  /**
   * The decision for one slide, or null when the app does not speak v4 —
   * null keeps today's path byte for byte (the web-first takeover included).
   */
  const nativeFirstDecisionFor = (item: any, solo: boolean): {
    decision: FaceEngineDecision; identity: NativeIntentIdentity | null; faceIndex: number;
  } | null => {
    const face = nativeFirstFaceRef.current;
    const facts = face?.facts ?? null;
    if (!face || !facts || facts.protocolMax < NATIVE_FIRST_PROTOCOL) return null;
    const d = nativeVideoDescriptor && nativeVideoDescriptor.screenId === screenId && nativeVideoDescriptor.tenantId === tenantId
      ? nativeVideoDescriptor : null;
    const sha = String(item?.asset?.fileHash ?? '').toLowerCase();
    const faceIndex = d?.faceIndex ?? 0;
    const decision = decideFaceEngine({
      content: {
        solo,
        muted: item?.muted !== false,
        mp4: String(item?.asset?.mimeType || '') === 'video/mp4',
        daypart: !!(item?.daysOfWeek || item?.timeStart || item?.timeEnd),
        assetId: String(item?.asset?.id ?? ''),
        sha256: sha,
      },
      descriptor: d ? { assetId: d.asset.id, sha256: d.asset.sha256, nativeFirst: d.nativeFirst } : null,
      app: {
        protocolMax: facts.protocolMax, nativeSolo: facts.nativeSolo, nativeFirst: facts.nativeFirst,
        storeMode: facts.store?.mode ?? null, storeReady: new Set(facts.store?.ready ?? []),
      },
      blocked: !!d && (() => {
        try { return nativeVideoBlockedNoted(window.localStorage, d.asset.sha256, d.faceIndex, Date.now(), undefined, reportNativeFallback); } catch { return false; }
      })(),
      settled: !!sha && face.ends.settled(NativeTransientEnds.key(faceIndex, sha)),
      emergencyContent: playlist?.isEmergency === true,
      holdRaised: nativeFirstHoldRaised,
      sync: syncConfigRef.current.enabled,
      preview: isPreviewMode(),
      softDim: softDim > 0,
      overlay: nativeFirstOverlay,
    });
    const identity: NativeIntentIdentity | null = d
      ? { screenId: d.screenId, revision: d.revision, sha256: d.asset.sha256, assetId: d.asset.id }
      : null;
    return { decision, identity, faceIndex };
  };
  // The decision for the slide on glass (the slide renders the same answer).
  const nativeFirstActiveItem = displayIndex !== null && !isTemplate ? sorted[displayIndex] : null;
  const nativeFirstActive = nativeFirstActiveItem?.asset?.mimeType?.startsWith?.('video/')
    ? nativeFirstDecisionFor(nativeFirstActiveItem, sorted.length === 1 && countDistinctPlayable(sorted, playableAt) <= 1)
    : (nativeFirstFaceRef.current?.facts?.protocolMax ?? 0) >= NATIVE_FIRST_PROTOCOL
      ? { decision: { engine: 'web' as const, reason: 'not-mp4' as const, yieldTo: null }, identity: null, faceIndex: 0 }
      : null;
  const nativeFirstEngine = nativeFirstActive?.decision.engine ?? null;
  const nativeFirstReason = nativeFirstActive?.decision.reason ?? null;
  const bumpNativeFirst = useCallback(() => setNativeFirstRev((n) => n + 1), []);
  // A manifest (live or cached) has been applied: before that the page is
  // UNDECIDED and never releases what the app is presenting (§4.3). The ref
  // for callbacks, the state for the poll effect below.
  const nativeFirstDecidedRef = useRef(false);
  const [nativeFirstDecided, setNativeFirstDecided] = useState(false);
  // A content the web-first TAKEOVER (v2) already put on native in this
  // document stays on that session until the content changes or the page
  // reloads: when an enrolled face first learns its switch from that very
  // session (stream B), moving it to a v4 session would restart the picture.
  const takeoverLatchRef = useRef('');
  // §4.3 "adopt X until Y is verified": the session the app presents (the
  // intent it reports) is re-sent with THIS document's lease at the boundary
  // — the app re-binds it, nothing on glass changes. Never under the hold.
  const adoptPresentingNative = useCallback(() => {
    const face = nativeFirstFaceRef.current;
    if (!face || !face.supportsV4() || displayEmergencyPlaybackHeld()) return;
    const f = face.facts;
    const held = f?.intent;
    if (held && f?.session?.state === 'presenting' && f.session.sha256 === held.sha256 && f.session.revision === held.revision) {
      face.intend({ screenId: held.screenId, revision: held.revision, sha256: held.sha256, assetId: held.assetId }, 'boundary');
    }
  }, []);
  // While native presents (or holds an intent) on this face, this document
  // polls at the session cadence (§4.1: every poll renews its lease) —
  // whether a slot is mounted, a new playlist is deferred, web content is
  // being painted beneath, or an alert holds the intent suspended. ONLY once
  // the page has decided: stream B releases a v4 session a live page keeps
  // polling for 60 s without adopting, and a booting page cannot adopt
  // before its first manifest apply — unattended is the safe state until then.
  const nativeFirstPresentingNow = !!nativeFirstFaceRef.current?.presenting() || !!nativeFirstFaceRef.current?.facts?.intent;
  useEffect(() => {
    const face = nativeFirstFaceRef.current;
    if (!face || !nativeFirstPresentingNow || !nativeFirstDecided) return;
    return face.hold();
  }, [nativeFirstPresentingNow, nativeFirstDecided]);
  // The PAGE side of §4.3 / §3.2 — what no slot owns:
  //   • web content (or nothing) on this face while the app presents → paint
  //     it beneath (two frames), then `release at: boundary` (the app bounds
  //     the wait at 60 s): one cut at the clip's loop end, never a black gap;
  //   • a new playlist deferred (or a native decision still waiting for the
  //     store) while the app presents what was on glass → ADOPT it, so the new
  //     document's lease attends it until the boundary switch;
  //   • an operator overlay over a presenting session → release now (the
  //     surface is above the window and would cover the overlay).
  // While the hold is raised nothing native is sent: the hold removed every
  // surface and the app keeps the intent suspended (§7 E1 — the ordering of
  // the hold itself is untouched, it is raised before any of this runs).
  useEffect(() => {
    const face = nativeFirstFaceRef.current;
    if (!face || !face.supportsV4() || nativeFirstHoldRaised || displayEmergencyPlaybackHeld() || !nativeFirstDecidedRef.current) return;
    if (nativeFirstOverlay && nativeFirstEngine !== 'web') {
      if (face.presenting()) face.release('now');
      return;
    }
    if (nativeFirstEngine === 'native') return; // the slot owns the face
    if (nativeFirstEngine === 'wait' || pendingPlaylistCommitRef.current) {
      adoptPresentingNative();
      return;
    }
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        const action = reconcileFace(face.facts, { kind: 'web' }, displayEmergencyPlaybackHeld());
        if (action.kind === 'release') face.release(action.at);
      });
    });
    return () => { cancelAnimationFrame(raf1); if (raf2) cancelAnimationFrame(raf2); };
  }, [nativeFirstSig, nativeFirstEngine, nativeFirstReason, nativeFirstHoldRaised, nativeFirstOverlay, playlist, displayIndex, adoptPresentingNative]);
  // The splash shows the store's real download (§6): poll the app at the
  // session cadence only while that card is up on a store-mode face.
  const nativeFirstStoreActive = nativeFirstFaceRef.current?.facts?.store?.mode === 'active';
  useEffect(() => {
    const face = nativeFirstFaceRef.current;
    if (!face || !activeSlot.waitingForDownload || !nativeFirstStoreActive) return;
    return face.hold();
  }, [activeSlot.waitingForDownload, nativeFirstStoreActive]);
  // Why a v4 face is NOT on the native engine, once per change (codes only).
  useEffect(() => {
    if (nativeFirstEngine !== 'web' || !nativeFirstReason) return;
    const line = `[Player] PLAYER_NATIVE_FIRST_DECISION engine=web reason=${nativeFirstReason}`;
    if (nativeFirstDecisionLogged.current === line) return;
    nativeFirstDecisionLogged.current = line;
    console.warn(line);
  }, [nativeFirstEngine, nativeFirstReason]);

  // One clear line per item this screen cannot show at all (audio today).
  const unshowableLoggedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (playlist?.isEmergency) return;
    for (const item of sorted) {
      const id = String(item.id);
      if (playerCanShow(item.asset?.mimeType) || unshowableLoggedRef.current.has(id)) continue;
      unshowableLoggedRef.current.add(id);
      console.warn(`[Player] this screen cannot show ${item.asset?.mimeType} items — left out of the rotation: ${item.asset?.fileUrl}`);
    }
  }, [playlist?.isEmergency, sorted]);
  const normalFilesSetAside = useMemo(() => !playlist?.isEmergency && sorted.length > 0 &&
    sorted.every(item => item.asset && playbackSafety().blocked(safetyUrlFor(item), item.asset.fileHash, safetyClock)),
    [playlist?.isEmergency, sorted, safetyClock]);
  const conservativeNormalPlayback = useMemo(() => !playlist?.isEmergency && playbackSafety().conservative(safetyClock),
    [playlist?.isEmergency, safetyClock]);

  // ── Playlist fallback (2026-11-13/14, playlistFallback.ts, rule 20) ──────
  // The rules and their tests live in the module; the page feeds it facts.
  //  1. LAST RESORT: the "Content unavailable" card has been on the glass for
  //     two minutes (`FallbackDwell` — a short outage or the 30-second retry
  //     never gets there) on the playlist ON THE GLASS, and another playlist
  //     is scheduled → set it aside and re-run selection on the manifest in hand.
  //  2. A set-aside ran out → re-run selection so the schedule's own choice
  //     gets its next try — unless every file of it is still provably out
  //     (`fallbackHopelessIn`): then it is asked again on the next minute and
  //     goes up the moment one file could play, never just to show the card.
  //  3. The episode the routine report carries, and the "back" proof.
  // Both re-applies treat the manifest AS A CACHED ONE (`fromCache`): it is
  // not the server of record, so it can never release an alert (rule 11).
  // NONE of it runs while ANY alert state is up — raised, held, pending,
  // pushed (a banner too), or an emergency playlist on the glass.
  const fallbackAlertUp = remoteDialogBlockedByAlert || nativeFirstHoldRaised;
  const fallbackCardUp = !playlist?.isEmergency && (allAssetsFailed || normalFilesSetAside || allItemsUnplayable);
  // The render proof's own test for "the scheduled content is on the glass" (`pl:`).
  const fallbackContentShowing = phase === 'playing' && !!playlist && !playbackStopped && !fallbackCardUp &&
    (mediaReady || !!(playlist as any)?.template);
  fallbackGlassRef.current = {
    alert: fallbackAlertUp,
    playing: phase === 'playing' && !playbackStopped,
    cardUp: fallbackCardUp,
    contentShowing: fallbackContentShowing,
  };
  /** Any alert state, read live: the refs move before React renders again. */
  const fallbackAlertNow = useCallback(() => fallbackGlassRef.current.alert || !!contentIsEmergencyRef.current ||
    !!activeEmergencyRef.current || !!pendingOverrideConfirmRef.current || !!pushedEmergencyMessageRef.current ||
    polledEmergencyHeldRef.current || displayEmergencyHoldRaised() || displayEmergencyPlaybackHeld(), []);
  /**
   * Is every item of this set-aside playlist still provably out — a type this
   * screen cannot show, blocked by the playback circuit breaker, or out of the
   * rotation after a failure? The same ledgers that put the card up; read
   * against the manifest's own playlist, and only for the content set aside.
   */
  const fallbackHopelessIn = useCallback((playlists: unknown, key: FallbackKey): boolean => {
    const pl = Array.isArray(playlists) ? playlists.find((p: any) => String(p?.id ?? '') === key.id) : null;
    if (!pl || pl.template) return false;
    const items = combinedItemsFromSources([pl]);
    if (playlistSigOf(items) !== key.sig) return false;
    const now = Date.now();
    return everyItemOut(items, (item: any) => !playerCanShow(item.asset?.mimeType) ||
      playbackSafety().blocked(safetyUrlFor(item), item.asset?.fileHash, now) ||
      unplayableLedgerRef.current.isUnplayable(unplayableKey({ id: String(item.id), url: String(item.asset?.fileUrl || ''), hash: item.asset?.fileHash ?? null }), now));
  }, []);
  const reapplyForFallback = useCallback((why: string) => {
    const base = lastAppliedManifestRef.current ?? playbackManifestRef.current?.m;
    if (!base || base.isEmergency === true || fallbackAlertNow()) return;
    try {
      applyManifestRef.current?.(base, true);
    } catch (e) {
      console.warn(`[Player] playlist fallback (${why}) could not re-apply the manifest:`, e);
    }
  }, [fallbackAlertNow]);
  useEffect(() => {
    const observe = () => {
      const c = fallbackCommittedRef.current;
      const key = c?.onGlassKey ?? null;
      const verdict = fallbackDwellRef.current.observe({
        eligible: !fallbackDisabledRef.current && fallbackEligible({
          playing: phase === 'playing' && !playbackStopped,
          emergency: fallbackAlertNow(),
          onGlass: key,
          hasAlternative: !!c?.hasAlternative,
        }),
        key: key ? `${key.id}\n${key.sig}` : '',
        cardUp: fallbackCardUp,
        contentShowing: fallbackContentShowing,
        // Monotonic: a device clock correction must not add card time.
        nowMs: performance.now(),
      });
      return { key, verdict };
    };
    const first = observe();
    const onGlass = first.key;
    if (first.verdict.dueInMs === null || !onGlass) return;
    const t = setTimeout(() => {
      // Asked again at the moment of acting: the same content must still be
      // on the glass, the card still up, no alert. A timer that fired early
      // waits for the next run of this effect (the minute tick at the latest).
      const now = observe();
      if (!now.verdict.due || !now.key || now.key.id !== onGlass.id || now.key.sig !== onGlass.sig) return;
      fallbackDwellRef.current.reset();
      // Already set aside, and still on the glass: the backup it gave way to
      // is waiting for its download (readiness-gated, rule 17) — never step
      // the back-off up for that.
      if (playlistFallbackRef.current.isSetAside(onGlass, Date.now())) return;
      playlistFallbackRef.current.setAside(onGlass, Date.now());
      reapplyForFallback('set aside');
    }, first.verdict.dueInMs + 50);
    return () => clearTimeout(t);
    // playlist: a commit moves the ref this reads; safetyClock: the minute tick re-asks.
  }, [playlist, fallbackCardUp, fallbackContentShowing, fallbackAlertUp, phase, playbackStopped, safetyClock, reapplyForFallback, fallbackAlertNow]);
  useEffect(() => {
    if (fallbackAlertNow() || phase !== 'playing' || playbackStopped || fallbackDisabledRef.current) return;
    const playlists = (lastAppliedManifestRef.current ?? playbackManifestRef.current?.m)?.playlists;
    if (playlistFallbackRef.current.takeDue(Date.now(), (key) => fallbackHopelessIn(playlists, key))) reapplyForFallback('retry');
  }, [safetyClock, fallbackAlertUp, phase, playbackStopped, reapplyForFallback, fallbackAlertNow, fallbackHopelessIn]);
  // 3. The episode (`nextFallbackEpisode`) and the "back" proof
  //    (`RecoveryProof`). Called on every change of the facts below and by the
  //    telemetry tick just before it reports (the proof is time-based). Reads
  //    refs only. Storage: read once, written on a change.
  const advanceFallbackEpisode = useCallback(() => {
    if (fallbackEpisodeRef.current === undefined) {
      let raw: string | null = null;
      try { raw = window.localStorage.getItem(FALLBACK_EPISODE_STORE_KEY); } catch { /* unreadable: start empty */ }
      fallbackEpisodeRef.current = readStoredFallbackEpisode(raw, Date.now());
    }
    const g = fallbackGlassRef.current;
    const live = g.playing && !fallbackAlertNow();
    const c = fallbackCommittedRef.current;
    const firstChoiceKey = live && c && !c.fellBack && c.onGlassId ? `${c.onGlassId}\n${c.onGlassKey?.sig ?? 'board'}` : null;
    const proven = fallbackRecoveryRef.current.observe({
      key: firstChoiceKey, cardUp: g.cardUp, contentShowing: g.contentShowing, nowMs: performance.now(),
    });
    // The schedule's choice played: its back-off history is forgotten.
    if (proven && c?.onGlassKey) playlistFallbackRef.current.clear(c.onGlassKey.id);
    const prev = fallbackEpisodeRef.current;
    const next = nextFallbackEpisode(prev, {
      disabled: fallbackDisabledRef.current,
      frozen: !live,
      glass: !playlistRef.current || !c ? null : { firstChoiceId: c.firstChoiceId, onGlassId: c.onGlassId, fellBack: c.fellBack },
      backupShowing: !!c?.fellBack && g.contentShowing,
      firstChoiceProven: proven,
      nowMs: Date.now(),
    });
    if (next === prev) return;
    fallbackEpisodeRef.current = next;
    // One PLAYLIST_FALLBACK line per change (rule 20). A backup taking the
    // screen (the first time, again after a failed retry, or a move to another
    // backup) is said by applyManifest's decision line; the episode says only
    // what that line cannot know: the first choice tried again, and back.
    const episodeLine = fallbackEpisodeLogLine(prev, next);
    if (episodeLine) console.warn(episodeLine);
    try {
      const stored = storedFallbackEpisode(next);
      if (stored) window.localStorage.setItem(FALLBACK_EPISODE_STORE_KEY, stored);
      else window.localStorage.removeItem(FALLBACK_EPISODE_STORE_KEY);
    } catch { /* the report still says it; a reload only loses the thread */ }
  }, [fallbackAlertNow]);
  useEffect(() => {
    advanceFallbackEpisode();
    // playlist: a commit moves the ref this reads; safetyClock: the minute tick re-asks.
  }, [advanceFallbackEpisode, playlist, fallbackCardUp, fallbackContentShowing, fallbackAlertUp, phase, playbackStopped, safetyClock]);
  /** The telemetry tick's `playlistFallback` block: the episode, brought up to date first. */
  const currentFallbackReport = useCallback((nowMs: number) => {
    advanceFallbackEpisode();
    return fallbackReport(fallbackEpisodeRef.current ?? null, nowMs);
  }, [advanceFallbackEpisode]);
  // Latch the two-decoder guard for this playlist session. A standby failure
  // falls back inside the deck; it must not restart the active file mid-play.
  const playlistDeckAllowed = useMemo(() => !playlist?.isEmergency && !syncLocked && !conservativeNormalPlayback &&
    (() => { try { return !loopIsBlocked(window.localStorage, Date.now()); } catch { return true; } })(),
    [playlist?.id, playlist?.isEmergency, syncLocked, conservativeNormalPlayback]);

  // Record ONLY normal video startup. A failed renderer leaves this breadcrumb
  // behind; clean navigation/unmount clears it. Proof requires decoded frames.
  useEffect(() => {
    if (playlist?.isEmergency || displayIndex === null) return;
    const item = sorted[displayIndex];
    if (!item?.asset?.mimeType?.startsWith('video/')) return;
    const finish = playbackSafety().begin(safetyUrlFor(item), item.asset.fileHash, 'start', Date.now());
    let firstProgressAt = 0;
    let lastFrames = -1;
    let progresses = 0;
    const tick = setInterval(() => {
      if (document.hidden) return;
      const videos = [...document.querySelectorAll<HTMLVideoElement>('video')].filter(video => !video.paused && !video.ended);
      const frames = nativeSharedVideoEvidence.isSelected()
        ? (nativeSharedVideoEvidence.hasFreshFrames(Date.now()) ? nativeSharedVideoEvidence.frameCount() : 0)
        : videos.reduce((sum, video) => sum + (decodedFrameCount(video) ?? 0), 0);
      if (frames > 0 && frames !== lastFrames) {
        lastFrames = frames;
        progresses += 1;
        if (!firstProgressAt) firstProgressAt = Date.now();
        if (progresses >= 3 && Date.now() - firstProgressAt >= 30_000) {
          finish();
          clearInterval(tick);
        }
      }
    }, 1_000);
    return () => { clearInterval(tick); finish(); };
  }, [playlist?.isEmergency, displayIndex, sorted]);

  // Free-run only: the monotonic counter converges onto the slot the render
  // chose (a new playlist can clamp it onto a file still downloading; the
  // daypart can close the current slot). Under sync the conductor owns it.
  useEffect(() => {
    if (syncLocked || !sorted.length) return;
    const resolved = resolveActiveCounter(currentIndex, sorted.length, playableAt);
    if (resolved !== null && resolved !== currentIndex) setCurrentIndex(resolved);
  }, [currentIndex, sorted.length, syncLocked, playableAt]);
  // The refs the 500 ms heartbeat and the slide callbacks read — they must
  // never restart on a readiness change, and never see a stale gate.
  const playableAtRef = useRef<(index: number) => boolean>(() => true);
  useEffect(() => { playableAtRef.current = playableAt; }, [playableAt]);
  /** Free-run advance to the next PLAYABLE slot; the same slot when nothing else is. */
  const advanceSlide = useCallback(() => {
    // Off-hours update (2026-10-10): an armed apply takes this boundary.
    if (takeUpdateBoundary()) return;
    setCurrentIndex((prev) => nextPlayableCounter(prev, sortedItemsRef.current.length, playableAtRef.current));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Signature of the current playlist items + template so applyManifest
  // can short-circuit when the manifest poll returned the same content
  // we're already rendering. Without this, setPlaylist(new obj) +
  // setCurrentIndex(0) fire on every 5-10s poll and the slide cycle
  // gets yanked back to 0 before it can advance past slide 2 — the
  // "carousel only shows items 1 and 2" bug the Integration Lead
  // reported on the Goodview device.
  const currentPlaylistSigRef = useRef<string>('');
  // 2026-05-13 — operator rule "once content is live, it stays live."
  // The bug: a transient EMPTY manifest (server hiccup, race against an
  // admin mid-edit, or a 0.5s window during a playlist republish) used
  // to immediately `setPlaylist(null)` and flash the screen back to the
  // "Waiting for schedule" Pastel Pop splash for a second. Confirmed
  // happening on the Taurus deploy — manifest occasionally comes back
  // empty between SYNCs.
  //
  // Fix: require N consecutive empty manifests before clearing the
  // playing playlist. A legitimate unschedule (admin removed the
  // schedule on purpose) hits N within ~30 s of background polling and
  // clears as before. A transient blip recovers within 1-2 ticks and
  // never touches the visible playback. Streak resets to 0 the moment
  // we get a non-empty manifest.
  const emptyManifestStreakRef = useRef<number>(0);
  // 2026-07-31 stuck-lockdown root cause (verified live on a real kiosk via
  // render-proof + Railway HTTP logs): true when the currently-applied
  // playlist came from an isEmergency manifest. The empty-manifest blip
  // defense below must NEVER retain emergency content — after an all-clear
  // on a tenant with no regular content, the "last known-good content" IS
  // the emergency playlist, and the streak gate was pinning it on screen
  // indefinitely (compounded by 304s freezing the streak — see the 304
  // handler).
  const contentIsEmergencyRef = useRef<boolean>(false);
  // Manifest-reported playlist summary for the Stopped splash. Holds
  // the name, schedule window, item count, and approximate byte size
  // for each scheduled playlist. Only used for the operator info
  // panel — not touched by playback logic.
  type ManifestPlaylistSummary = {
    id: string;
    name: string;
    itemCount: number;
    /** 2026-05-04 — operator: "my playlist should show the name and
     *  how many videos or images, the size of it, etc". Per-mime
     *  breakdown alongside the total count. */
    videoCount: number;
    imageCount: number;
    otherCount: number;
    totalBytes: number;
    daysOfWeek: string | null;
    timeStart: string | null;
    timeEnd: string | null;
    isTemplate: boolean;
  };
  const [manifestPlaylists, setManifestPlaylists] = useState<ManifestPlaylistSummary[]>([]);
  // manifestOrientation state declared above near previewOrientation
  // so the CSS-fallback effect can reference it (Rules-of-Hooks).

  // 2026-05-25 — pairing-splash orientation picker. Operator picks
  // landscape/portrait/auto while the kiosk is still showing the 6-
  // character pairing code. Each button tap:
  //   1. Calls the native bridge so the kiosk visibly rotates RIGHT NOW
  //   2. Mutates this state for the active-button highlight
  //   3. If we already have a screenId (the server creates one before
  //      a tenant claims it), POSTs to /screens/:id/orientation/device
  //      with the device JWT so the choice persists on the server.
  //      Pre-screenId taps still rotate the kiosk locally; persistence
  //      retries the moment screenId lands.
  const [pendingPairOrientation, setPendingPairOrientation] = useState<'LANDSCAPE' | 'PORTRAIT' | 'AUTO'>('LANDSCAPE');
  // Hydrate any cached emergency on first render so a power-cycle mid-alert
  // still shows the alert until ALL_CLEAR or a fresh manifest arrives.
  useEffect(() => {
    const cached = readCachedEmergency();
    if (cached) setActiveEmergency(cached);
  }, []);
  // 2026-10-26 — a page that boots UNDER A PERSISTED NATIVE HOLD (the APK's
  // paint-proof ladder reloaded or recreated it mid-alert, a crash reload, a
  // reboot during a lockdown) used to put its cached NORMAL manifest on the
  // glass while the hold was engaged — the normal-content flash the TC
  // series showed in the 2026-10-26 drill. The APK says it is holding through
  // an EXISTING face-bound reply: `sharedVideoState` carries `emergencyProof`
  // only while THIS face holds (EmergencyPaintRecovery.challenge). Raise the
  // page-side hold from it — a re-raise re-enforces and never resets the
  // APK's deadline — so the surface decision answers `hold` (black,
  // unattributed) until the live manifest decides; the cached alert above,
  // when there is one, still wins with its typed, drill-aware surface. RAISE
  // only (rule 11): the manifest releases exactly as before. No new bridge
  // method (rule 9). Browser players and older APKs are unchanged.
  useEffect(() => {
    if (isPreviewMode() || !nativeHas('sharedVideoState')) return;
    let cancelled = false;
    nativeCall<unknown>('sharedVideoState').then(reply => {
      if (cancelled) return;
      const state = typeof reply === 'string' ? JSON.parse(reply) : reply;
      const proof = (state as { emergencyProof?: { challenge?: unknown } } | null)?.emergencyProof;
      if (typeof proof?.challenge === 'string' && proof.challenge.length > 0) {
        console.warn('[Player] booted under a persisted native emergency hold — content stays down until the live manifest decides');
        signalDisplayEmergencyHold(true, true);
      }
    }).catch(() => { /* an unreadable bridge changes nothing */ });
    return () => { cancelled = true; };
  }, []);

  // Register the offline-cache Service Worker on mount. Safe no-op when
  // SW isn't supported (older browsers, in-page test runners, etc).
  useEffect(() => {
    if (!isSwSupported()) {
      setCacheDrive('unavailable'); // nothing can land on disk: every item streams
      return;
    }
    registerOfflineCache().then((reg) => {
      // A registration that failed is the same as no worker at all — hold
      // nothing for a cache that will never fill.
      setCacheDrive(reg ? 'ready' : 'unavailable');
      // Ask for current status as soon as the worker activates.
      getCacheStatus().then(setCacheStatus).catch(() => {});
    });
    // Refresh status every 30s so the paused card's cache rows stay current.
    const t = setInterval(() => {
      getCacheStatus().then(setCacheStatus).catch(() => {});
    }, 30_000);
    // App-shell refresh, idle-timed so it never competes with first paint
    // or the media precache burst. Covers deploys that changed chunk names
    // without changing sw-player.js (no activate fires on those).
    const shellT = setTimeout(() => { precacheAppShell().catch(() => {}); }, 8_000);
    return () => { clearInterval(t); clearTimeout(shellT); };
  }, []);

  // Listen for SW cache-progress events. The SW emits PRECACHE_PROGRESS
  // for every asset as it's pulled into the cache; we pipe that into
  // loadProgress so KioskSplash's bar moves in real time.
  useEffect(() => {
    // `'serviceWorker' in navigator`, NOT `!navigator.serviceWorker`. Reading
    // the property INVOKES a getter that THROWS when service workers are
    // disabled for the context — "Failed to read the 'serviceWorker' property
    // from 'Navigator': Service worker is disabled". So the guard meant to
    // prevent the crash was itself the crash. The `in` operator only tests for
    // the property's presence and never invokes the getter.
    //
    // Disabled-SW contexts are real, not just tests: Chrome with site data
    // blocked, some enterprise/MDM policies, private-window variants, and
    // hardened WebView configurations.
    if (!isServiceWorkerAvailable()) return;
    const onMessage = (ev: MessageEvent) => {
      const msg: any = ev.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'PRECACHE_PROGRESS') {
        setLoadProgress((prev) => ({
          phase: msg.tier === 'emergency' ? 'emergency' : 'assets',
          loaded: msg.loaded,
          total: msg.total,
          currentItem: msg.currentItem ?? null,
          retrying: prev?.retrying ?? 0,
          lastError: null,
        }));
      } else if (msg.type === 'PRECACHE_PLAYLIST_DONE' && (msg.failures ?? 0) > 0) {
        setLoadProgress((prev) => prev ? { ...prev, lastError: 'Content download failed; retrying', retrying: (prev.retrying ?? 0) + 1 } : prev);
      } else if ((msg.type === 'PRECACHE_PLAYLIST_DONE' || msg.type === 'PRECACHE_EMERGENCY_DONE') && (msg.pending ?? 0) > 0) {
        // The worker handed the big files back to the page (large-asset
        // staging, 2026-09-26; the emergency tier since the same day). Not an
        // error, and not "ready" either: the page's precache orchestration
        // flips the bar to ready when they land.
      } else if (msg.type === 'PRECACHE_PLAYLIST_DONE' || msg.type === 'PRECACHE_EMERGENCY_DONE') {
        // Keep a brief "ready" state so the bar hits 100% before
        // KioskSplash unmounts on phase flip to 'playing'.
        setLoadProgress({ phase: 'ready' });
      }
    };
    getServiceWorkerContainer()?.addEventListener('message', onMessage);
    return () => getServiceWorkerContainer()?.removeEventListener('message', onMessage);
  }, []);

  // ── Cache readiness, for the dashboard's per-screen cache pill ─────────
  //
  // 2026-09-02 (efficiency program P0-1): this used to be its OWN 30 s
  // `POST /screens/:id/cache-status` — 2,880 requests per screen per day
  // whose payload was byte-identical on ~99 % of posts (the server already
  // coalesced identical reports to one write per 120 s, which is how we knew
  // the traffic was almost entirely waste). The FACT is unchanged and still
  // lands in the same `lastCacheReport` column; it now rides the once-a-
  // minute unified telemetry POST instead of a request of its own.
  //
  // The service-worker read stays local and cheap (a postMessage round trip,
  // no network) and keeps feeding the paused card's live numbers; this ref
  // is just the handoff to the telemetry tick, which cannot await it.
  //
  // sec-fix(wave1) #5 (device JWT required) and the preview-mode exclusion
  // are both inherited by the telemetry POST — see the effect below.
  // Upload using the current screen credential, including older APKs whose
  // uploadDiagnostics path incorrectly names the hardware fingerprint.
  useEffect(() => {
    if (isPreviewMode() || !screenId || !nativeHas('getRecentLogs')) return;
    const uninstall = installDeviceDiagnosticsUploader(createDeviceDiagnosticsUploader({
      screenId, token: getDeviceToken, apiRoot: getApiRoot,
      readLogs: () => nativeCall('getRecentLogs'),
      readNativeState: () => nativeCall('sharedVideoState'),
      readStorage: () => readPlayerStorageEstimate(navigator.storage),
      post: (url, init) => fetchJsonBounded(url, init, 15_000),
      now: Date.now,
    }));
    // A blocked loop or a boot still without visible assigned content needs
    // the native evidence too. One bounded upload; never a polling loop.
    const timer = setTimeout(() => {
      if (loopBoundaryTracker.peek()?.fallbacks || !renderStateRef.current.rendering) {
        requestDiagnosticsUpload({ has: nativeHas, call: nativeCall });
      }
    }, 20_000);
    return () => { clearTimeout(timer); uninstall(); };
  }, [screenId]);

  // ── Evidence after an unclean restart (2026-10-04) ──────────────────────
  // A boot that follows a crash, a kill or a renderer death sends the Android
  // shell's log once, a minute in (the device credential is in place by then).
  // That log holds the OS's own exit reasons — the only record of why a box
  // nobody can visit keeps dying. One request per page load, never on a clean
  // boot, never in preview; the server dedupes and caps what it stores.
  useEffect(() => {
    if (isPreviewMode()) return;
    let unclean = false;
    try {
      unclean = playbackSafety().interruptedAtBoot ||
        new URLSearchParams(window.location.search).has('recoveredRenderer');
    } catch { /* storage denied */ }
    if (!unclean) return;
    const timer = setTimeout(() => { requestDiagnosticsUpload({ has: nativeHas, call: nativeCall }); }, 60_000);
    return () => clearTimeout(timer);
  }, []);

  const cacheReportRef = useRef<{ playlist: TelemetryCacheTier; emergency: TelemetryCacheTier } | null>(null);
  useEffect(() => {
    if (!cacheStatus?.supported) {
      cacheReportRef.current = null;
      return;
    }
    // The OS may evict CacheStorage after a successful push. A confirmed
    // empty playlist tier invalidates our in-memory "already cached" mark;
    // the next manifest poll will restore it instead of streaming forever.
    if (cacheStatus.playlist?.count === 0) {
      lastPlaylistSetHashRef.current = '';
      // Readiness reads from the same fact: with the tier empty nothing is on
      // disk, so a large item must go back to waiting (never stream it).
      // While a drive is in flight the tier is legitimately empty until the
      // file assembles — the drive's own marks are the truth then.
      //
      // Glass continuity (2026-10-11): a count of 0 is a reason to ASK, not a
      // fact — it used to clear every mark and unmount the large video that
      // was PLAYING, dropping the screen to the download card mid-day. Each
      // URL is looked up (CACHE_LOOKUP); only those the worker says are
      // definitely gone are forgotten, never the file on the glass, and
      // nothing when the worker cannot answer (reconcileCachedKeys).
      const last = playlistCacheAssetsRef.current;
      if (!playlistCacheInFlightRef.current && last?.assets.length) {
        void lookupCached(last.assets).then((found) => {
          const protect = new Set<string>(displayedCacheKeyRef.current ? [displayedCacheKeyRef.current] : []);
          setCachedMediaKeys((prev) => reconcileCachedKeys(prev, found, (u) => stableManifestUrlKey(u), protect));
        }).catch(() => { /* unknown ≠ not cached */ });
      }
    }
    cacheReportRef.current = {
      playlist: {
        count: cacheStatus.playlist?.count ?? 0,
        bytes: cacheStatus.playlist?.bytes ?? 0,
      },
      emergency: {
        count: cacheStatus.emergency?.count ?? 0,
        bytes: cacheStatus.emergency?.bytes ?? 0,
      },
    };
  }, [cacheStatus]);

  // ─── Render-proof heartbeat (proof-of-display) ─────────────────────────
  // Closes the #1 reliability hole — a frozen kiosk still answers TCP reads,
  // so the server's lastPingAt stays fresh and the fleet map shows it
  // ONLINE/green while it's actually showing a stuck / black frame. The
  // 30s /cache-status POST above ALSO can't prove pixels — it fires on a
  // plain setInterval, which keeps running even if the renderer is wedged
  // and the screen shows nothing (that's exactly the wedge the
  // ScreenWedgeDetectorCron chases). lastPingAt and cache-report prove
  // "TCP-reachable + JS event loop alive"; neither proves "painting."
  //
  // The render-proof that DOES: a requestAnimationFrame loop. rAF callbacks
  // are driven by the compositor — the browser/WebView only schedules them
  // when it actually paints a frame. A frozen renderer, a backgrounded tab,
  // or a wedged compositor stops firing rAF entirely, so the frame counter
  // STOPS ADVANCING. We POST the counter (+ a content signature) every 30s
  // ONLY while we're actually rendering content (phase 'playing'/'emergency'
  // or an active emergency overlay) — so the server's lastRenderedAt is a
  // true proof-of-display, and the fleet list flags render-STALE/RED when it
  // goes stale even though lastPingAt is fresh.
  //
  // Additive + safe: best-effort POST to a NEW endpoint with a device JWT
  // (same auth as cache-status). Never touches the emergency path, the
  // manifest, lastPingAt, or any existing heartbeat. If it never POSTs (old
  // build / browser-only / network down) the server reads renderHealth
  // UNKNOWN — never falsely RED. Preview mode is skipped so it can't write
  // proof on behalf of the real paired device.
  const renderFramesRef = useRef(0);
  // Never-interrupt (2026-10-10): WHEN the compositor last ran the rAF tick.
  // A fresh stamp is the page's own proof that it is painting — the local
  // half of the evidence a system-initiated refresh is weighed against.
  const lastPaintAtRef = useRef(0);
  // Mirror the live render state into refs so the rAF loop + the 30s POST
  // timer read CURRENT values without restarting their effects on every
  // content/phase change (which would reset the frame counter mid-stream).
  const renderStateRef = useRef<{ rendering: boolean; sig: string; kind: string; video?: boolean }>({
    rendering: false,
    sig: '',
    kind: 'idle',
  });
  useEffect(() => {
    // "Actually rendering content" = paired + past the splash phases, not
    // paused, and either playing a playlist/template or showing an
    // emergency. This gates render-proof so we don't claim proof-of-display
    // while sitting on the pairing/connecting splash (which DOES paint, but
    // isn't operator content — we only want to assert "the content the
    // operator scheduled is on screen").
    const emergencyOn = emergencyRenderHold || polledEmergencyHeld || !!activeEmergency || !!pushedEmergencyMessage || phase === 'emergency';
    // `normalFilesSetAside` (2026-10-03): every file of the playlist is set
    // aside by the playback circuit breaker, so the glass shows the same
    // "Content Unavailable" card as `allAssetsFailed`. It used to prove
    // `idle:content-downloading` (nothing is ready, so the readiness gate says
    // "waiting") — the dashboard read "Downloading" for six hours over a screen
    // that was downloading nothing. Same card, same proof.
    // `allItemsUnplayable` (2026-10-05): every item failed on this screen or
    // is a type it cannot show — the same card, the same proof.
    const contentUnavailable = allAssetsFailed || normalFilesSetAside || allItemsUnplayable;
    const playingContent = phase === 'playing' && !!playlist && !playbackStopped && !contentUnavailable &&
      (mediaReady || !!(playlist as any)?.template);
    const rendering = emergencyOn || playingContent;
    // Short content signature so lastRenderedHash is meaningful for
    // proof-of-display / incident replay without shipping a giant payload.
    let sig = '';
    let kind = 'idle';
    if (emergencyOn) {
      kind = 'emergency';
      sig = `pending|em:${emergencyExpectedIdentityRef.current || 'active'}`;
    } else if (playingContent) {
      kind = (playlist as any)?.template ? 'template' : 'playlist';
      // currentPlaylistSigRef already tracks the live playlist/template
      // signature (it changes when the operator swaps content); use it as a
      // compact proof-of-display token. (We deliberately don't fold in the
      // slide index — currentIndexRef is declared lower in this component,
      // and the playlist signature alone is enough to prove WHAT is on screen.)
      sig = `pl:${currentPlaylistSigRef.current || (playlist as any)?.id || 'unknown'}`;
    }
    // ── IDLE IS ALSO A FACT (2026-08-25, v1.1.6) ────────────────────────
    // A freshly-paired panel with no schedule paints its own waiting screen
    // forever and reported NOTHING, so the fleet's render-trust chip stayed
    // silent on a brand-new install — and after the 2026-08-25 field night
    // the operator reads silence as breakage. It now proves liveness, but
    // under an `idle:` signature so nothing downstream can mistake it for
    // proof that OPERATOR CONTENT is on the glass. See the POST below.
    if (!rendering) sig = `idle:${phase}`;
    if (!emergencyOn && contentUnavailable && !playbackStopped) {
      kind = 'idle';
      sig = 'idle:content-unavailable';
    } else if (!emergencyOn && !playbackStopped && activeSlot.waitingForDownload && !(playlist as any)?.template) {
      // Readiness-gated playback (2026-09-26): nothing is on glass because
      // the scheduled file is still downloading. Never `pl:` — a held item is
      // not playing, and the dashboard must not read it as content proven.
      kind = 'idle';
      sig = 'idle:content-downloading';
    } else if (!emergencyOn && !!playlist && !playbackStopped && !mediaReady && !(playlist as any)?.template) {
      sig = 'idle:content-loading';
    }
    // ── PAUSED IS A DIFFERENT FACT FROM IDLE (2026-09-01, TC22 field find) ──
    // An operator who stops playback from the remote (Back → Stop) parks the
    // screen on the connected splash with the schedule STILL assigned. That
    // used to prove as `idle:playing`, which the dashboard reads as
    // "Screen on · nothing scheduled" — false information while content is
    // scheduled and one Resume press away. Prove it under its own prefix so
    // the dashboard can say "paused on the screen" and nothing downstream
    // can mistake it for either idle or content-on-glass.
    if (!rendering && phase === 'playing' && !!playlist && playbackStopped) {
      kind = 'paused';
      sig = `paused:${currentPlaylistSigRef.current || (playlist as any)?.id || 'unknown'}`;
    }
    const video = !emergencyOn && !(playlist as any)?.template && displayIndex !== null &&
      String(sorted[displayIndex]?.asset?.mimeType || '').startsWith('video/');
    renderStateRef.current = { rendering, sig: sig.slice(0, 128), kind, video };
    // Off-hours update (2026-10-10): this document may have come up under the
    // previous document's last frame. Content on the glass is the moment to
    // take that cover down; the completed record becomes the `update` block
    // of the next telemetry report. A no-op on every other render.
    if (rendering && typeof document !== 'undefined') {
      try {
        const done = removeUpdateCover(document, safeSessionStorage(), Date.now());
        if (done) {
          const mine = readOwnBundleId() || readOwnBundleSha() || null;
          updateEvidenceRef.current = buildUpdateEvidence(done, mine);
          const e = updateEvidenceRef.current;
          console.log(`[bundle-update] applied ${e.fromBundleId ?? '?'} → ${e.toBundleId ?? '?'} (${e.window} window, ${e.zone} from ${e.zoneSource}, cover ${e.capture}, blank ${e.blankMs ?? '?'} ms, covered ${e.coverMs ?? '?'} ms, converged=${e.converged})`);
        }
      } catch { /* cover bookkeeping must never touch playback */ }
    }
  }, [phase, playlist, playbackStopped, activeEmergency, pushedEmergencyMessage, emergencyRenderHold, polledEmergencyHeld, allAssetsFailed, normalFilesSetAside, allItemsUnplayable, mediaReady, activeSlot.waitingForDownload, displayIndex, sorted]);
  // An alert is never behind a cover or the quiet-boot mark (2026-10-11).
  // `rendering` above already counts an active emergency; a PUSHED message
  // (SOS / broadcast) is drawn by EmergencyOverlay, outside that proof — take
  // both first-paint marks down for it too. (The layout also keeps every
  // `data-edu-emergency-root` visible through them — two guarantees.)
  useEffect(() => {
    if (!activeEmergency && !pushedEmergencyMessage) return;
    if (typeof document === 'undefined') return;
    try {
      clearQuietBoot(document);
      const done = removeUpdateCover(document, safeSessionStorage(), Date.now());
      if (done) updateEvidenceRef.current = buildUpdateEvidence(done, readOwnBundleId() || readOwnBundleSha() || null);
    } catch { /* never block an alert */ }
  }, [activeEmergency, pushedEmergencyMessage]);
  // Glass continuity: the first operator content on the glass makes this a
  // customer screen — persist it so every later boot of THIS screen is quiet
  // (no splash, no cards, no toasts), and switch the quiet rule on now.
  useEffect(() => {
    const st = renderStateRef.current;
    if (displayEmergencyHoldRaised() || !st.rendering || st.kind === 'emergency' || glassShownRef.current || !screenId || isPreviewMode()) return;
    try { markContentShown(window.localStorage, screenId); } catch { /* storage denied */ }
    glassShownRef.current = true;
    setGlassShown(true);
  }, [screenId, phase, playlist, playbackStopped, activeEmergency, mediaReady, displayIndex]);
  // An assignment still downloading must not replace the reboot fallback.
  // Persist the selected payload only once its media is ready on this page.
  useEffect(() => {
    const selected = playbackManifestRef.current;
    if (!selected || selected.fromCache || !screenId || !renderStateRef.current.rendering) return;
    cacheManifest(selected.m, screenId, true);
  }, [screenId, phase, playlist, mediaReady, playbackStopped, activeEmergency]);

  // A short bounded sample burst covers media decoding after readiness.
  // Two advancing samples retire boot diagnostics before offline retries
  // can raise their card; no network-success stamp is made.
  useEffect(() => {
    if (isPreviewMode() || !nativeHas('heartbeatV2')) return;
    const timers = [250, 2250, 5250, 10250].map(delay => setTimeout(() => {
      const state = renderStateRef.current;
      const bootContent = bootContentSample(state, renderFramesRef.current);
      if (!bootContent) return;
      nativeFire('heartbeatV2', JSON.stringify({ syncOk: true, telemetryOk: false,
        bootContent,
      }));
    }, delay));
    return () => timers.forEach(clearTimeout);
  }, [phase, playlist, mediaReady, playbackStopped, activeEmergency]);

  // Support/test observability, like __eduSyncState and __eduLoopBoundary: what
  // this page would prove RIGHT NOW. An idle proof is only posted every five
  // minutes (IDLE_PROOF_INTERVAL_MS), so nothing else can see it promptly.
  useEffect(() => {
    try { (window as unknown as { __eduRenderProof?: () => { rendering: boolean; sig: string; kind: string } }).__eduRenderProof = () => ({ ...renderStateRef.current }); } catch { /* diagnostics only */ }
  }, []);

  // The rAF paint counter. One loop for the lifetime of the page; it only
  // advances when the compositor paints. We DON'T gate the loop on
  // `rendering` — we always want a live paint counter — but the 30s POST
  // below only reports it when we're rendering operator content.
  useEffect(() => {
    if (typeof window === 'undefined' || typeof requestAnimationFrame !== 'function') return;
    let raf = 0;
    let stopped = false;
    const tick = () => {
      if (stopped) return;
      renderFramesRef.current = (renderFramesRef.current + 1) % Number.MAX_SAFE_INTEGER;
      lastPaintAtRef.current = Date.now();
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => { stopped = true; cancelAnimationFrame(raf); };
  }, []);

  // ── Never-interrupt (2026-10-10): the page's own health evidence ───────
  // Read at decision time by every automatic reload path (pushed REFRESH_WEB,
  // durable manifest REFRESH_WEB, the pending-bundle check). Refs only, so
  // the WS/SSE handlers and fetchContent see CURRENT values without
  // re-subscribing. `admitRefresh` / `bundleReloadIdle` (refreshAdmission.ts)
  // hold the decisions and are unit-tested per shape.
  const liveEvidence = useCallback((): LiveEvidence => {
    const state = renderStateRef.current;
    return {
      phase: phaseRef.current,
      rendering: state.rendering,
      sig: state.sig,
      kind: state.kind,
      emergency: !!activeEmergencyRef.current || !!pushedEmergencyMessageRef.current || !!readCachedEmergency(),
      mediaStalled: isActiveMediaStalled(),
      nowMs: Date.now(),
      lastPaintAtMs: lastPaintAtRef.current,
      lastManifestOkAtMs: lastManifestOkAtRef.current,
    };
  }, []);
  const admitRefreshNow = useCallback(
    (origin: RefreshOrigin): RefreshAdmission => admitRefresh(origin, liveEvidence()),
    [liveEvidence],
  );
  // FLT-09 (2026-11-21) — is an alert on the glass, in any form, right now?
  // Refs only, read live. The durable REFRESH_WEB waits while it is.
  const refreshAlertOnGlass = useCallback(() => refreshWaitsForAlert({
    manifestAlert: !!activeEmergencyRef.current || !!contentIsEmergencyRef.current,
    pushedMessage: !!pushedEmergencyMessageRef.current,
    polledMessage: polledEmergencyHeldRef.current,
    pendingOverride: !!pendingOverrideConfirmRef.current,
  }), []);
  // The `refreshRequestedAt` value now waiting for an alert to end (one log line per command).
  const durableRefreshDeferredRef = useRef<unknown>(null);
  const runDurableRefreshNow = useCallback((manifest: { refreshRequestedAt?: unknown } | null) => {
    const outcome = maybeExecuteDurableRefresh(manifest, admitRefreshNow, refreshAlertOnGlass);
    const value = manifest?.refreshRequestedAt;
    if (outcome === 'deferred') {
      if (durableRefreshDeferredRef.current !== value) {
        console.warn('[Player] durable REFRESH_WEB deferred — an alert is on the glass; it runs on the first live manifest answer after the alert ends (not acknowledged until then)');
      }
      durableRefreshDeferredRef.current = value;
    } else {
      durableRefreshDeferredRef.current = null;
    }
  }, [admitRefreshNow, refreshAlertOnGlass]);

  // ── 2026-08-25 (v1.1.5) — hand the APK this screen's DEVICE JWT ────────
  //
  // `setBootstrap` (above) gave the out-of-process workers an ADDRESS. This
  // gives them an IDENTITY, and without it the OTA worker's
  // `/player/update-check` is anonymous — which silently disables the two
  // things the server only does for a request that PROVES it is this screen:
  //
  //   1. `source:"user"` — the panel's own Update button. Unproven, it is
  //      dropped on the floor and the tap on the glass stays gated with no
  //      error anywhere. That is the exact silent failure v1.1.5 kills.
  //   2. clearing an operator's pending APK push when the install lands
  //      (`persistReportedVersion` refuses unauthenticated install claims —
  //      OTA-01 — so today the flag rides its 24 h stale window instead).
  //
  // Keyed on `screenId` rather than mount-once BECAUSE OF PAIRING: on a
  // fresh panel the page renders long before a token exists, and a
  // mount-only effect would leave the worker anonymous until the next
  // reboot. `screenId` arriving IS the "we are paired now" signal.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (isPreviewMode()) return;
    if (!nativeHas('setDeviceToken')) return; // pre-1.1.5 APK — untouched
    try {
      const deviceToken = getDeviceToken();
      // Only ever push a REAL token. An empty push is how the native side
      // is told to forget one (an unpair), and doing that from a render
      // that merely raced pairing would take a healthy screen's OTA auth
      // away for no reason.
      if (deviceToken) nativeFire('setDeviceToken', deviceToken);
    } catch (e) {
      // Non-fatal: the worker falls back to the anonymous check, which is
      // exactly what the whole fleet does today.
      // eslint-disable-next-line no-console
      console.warn('[Player] setDeviceToken bridge call failed', e);
    }
  }, [screenId]);

  // ── THE PAIRING GATE FOR DEVICE→SERVER TELEMETRY (2026-08-25, v1.1.6) ──
  //
  // `screenId` alone is NOT "this screen can talk to the server". A device
  // that has only REGISTERED holds a 15-minute unpaired credential, and every
  // tenant-scoped device route refuses it (`allowUnpaired: false` →
  // `screen_unpaired` → 401). It is also not a value that CHANGES at pairing:
  // the pair endpoint updates the same row, so `setScreenId` is handed an
  // identical string and React bails out of the state update.
  //
  // That combination is what made the capability report on a brand-new panel
  // a single guaranteed-401 attempt that could never re-run. This derived
  // value is the missing edge: null while the screen is on the registering /
  // pairing splash, the screen id the moment it is past it. Effects that write
  // to a tenant-scoped device route key on THIS, never on `screenId` alone.
  //
  // ⚠️ AND IT IS THE RIGHT EDGE FOR THE CREDENTIAL TOO, which is why it is
  // this boolean and not `paired` off the heartbeat. `POST /screens/pair`
  // bumps `credentialEpoch`, retiring the unpaired token this player is
  // holding — so a report fired on the pairing tick would 401 again, with a
  // different reason. Leaving the pairing splash happens only AFTER the poll
  // has re-registered and exchanged for a paired credential (see the
  // `exchanged` gate in the pairing poll below), so by the time this flips
  // there is a good token to send.
  const capabilityReportGate =
    screenId && phase !== 'registering' && phase !== 'pairing' ? screenId : null;

  // Report this device's display capabilities once per (screen × APK version).
  //
  // Deliberately AFTER first paint: this is admin visibility, not playback. It
  // must never compete with getting content on screen, and it must never
  // become a per-poll write — see displayCapabilityReport.ts for why the app
  // version is the cache key and why a non-2xx deliberately does not mark the
  // report as done.
  //
  // ── THE BUG THIS FIXES (field install, 2026-08-25, v1.1.5) ──────────────
  //
  // A brand-new panel (GUQ55) was INVISIBLE to every trust system ten minutes
  // after pairing: `lastPingAt` fresh (11 s), `displayCapabilitiesAt: never`.
  // The dashboard therefore had no verdict, so brightness / blank / panel
  // power were all gated off on a screen that had just been installed.
  //
  // ROOT CAUSE — two facts that only bite together:
  //
  //   1. `POST /screens/register` calls `setScreenId(data.screenId)` for an
  //      UNPAIRED device too (it is how the pairing splash knows its own row),
  //      so `screenId` becomes truthy ~1 s after boot — LONG before an
  //      operator types the code into the dashboard.
  //   2. `POST /screens/:id/display-capabilities` verifies with
  //      `{ allowUnpaired: false }` (display.controller.ts — an unpaired
  //      screen has no tenant to audit against), so that first attempt is a
  //      401 `screen_unpaired`. `reportDisplayCapabilities` correctly does NOT
  //      set its dedup marker on a non-2xx… but this effect was keyed on
  //      `[screenId]` ALONE, and PAIRING DOES NOT CHANGE THE SCREEN ID (the
  //      pair endpoint updates the same row). React bails out of the identical
  //      `setScreenId`, the dependency never changes, and the one-shot NEVER
  //      FIRES AGAIN. The panel had no content and therefore no reload, so
  //      nothing ever retried.
  //
  // THE FIX, in two deliberately narrow parts:
  //   • Key the effect on `capabilityReportGate` — the screen id PLUS whether
  //     this screen is past the pairing splash. Pairing flips that boolean, so
  //     the report re-runs exactly once, at the moment the credential becomes
  //     good enough for the endpoint to accept it.
  //   • Give it a bounded retry ladder, because "the first attempt is the only
  //     attempt" is the fragility underneath the bug: a Railway restart, a
  //     transient 5xx or a WiFi drop at second 8 of a screen's life produced
  //     the same permanent silence. Three attempts, then stop.
  //
  // It stays a per-EVENT write, never a per-poll one: the ladder halts on the
  // first success AND on every `skipped:` verdict, and nothing re-arms it
  // without a pairing transition or a page load.
  useEffect(() => {
    if (!capabilityReportGate) return;
    if (isPreviewMode()) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    // 8 s (after first paint, as before), then 45 s, then 3 min.
    const LADDER_MS = [8_000, 45_000, 180_000];

    const attempt = (i: number) => {
      timer = setTimeout(() => {
        if (cancelled) return;
        void reportDisplayCapabilities({
          // The gate IS the screen id once it is non-null — using it here
          // keeps the "paired" proof and the id that gets reported as one
          // value, so they can never disagree.
          screenId: capabilityReportGate,
          apiRoot: getApiRoot(),
          token: getDeviceToken(),
          // Vendor-recipe matching needs Build.MANUFACTURER/MODEL/BOARD, and
          // the probe is the only bridge surface that reports `board`. The
          // next manifest poll re-translates the `display` block with this
          // identity, so the fingerprint moves and the (now recipe-carrying)
          // config installs — no extra probe, no extra install.
          onIdentity: (identity) => {
            deviceIdentityRef.current = { ...deviceIdentityRef.current, ...identity };
          },
        }).then((status) => {
          if (cancelled) return;
          if (status !== 'skipped: already reported this version') {
            console.log(`[display-caps] ${status}`);
          }
          // Retry ONLY a genuine failure. Every `skipped: …` is a permanent
          // property of this device or this build (no probe, no verdict,
          // already reported) that retrying cannot change — hammering those
          // is exactly the per-poll write this report exists to avoid.
          if (status.startsWith('failed') && i + 1 < LADDER_MS.length) attempt(i + 1);
        });
      }, LADDER_MS[i]);
    };
    attempt(0);

    return () => { cancelled = true; if (timer) clearTimeout(timer); };
  }, [capabilityReportGate, screenId]);

  // ── RENDER PROOF (proof-of-display) ────────────────────────────────────
  //
  // 2026-09-02 (efficiency program P0-1): this was its OWN 30 s
  // `POST /screens/:id/render-proof`. The FACT and every one of its refusals
  // are unchanged — it now rides the once-a-minute unified telemetry POST,
  // and this function is what that POST calls to ask "may I claim a paint?".
  //
  // ⚠️ THE ANSWER IS OFTEN NO, AND THAT IS THE ENTIRE VALUE OF THE SIGNAL.
  // A telemetry POST landing proves the JS event loop ran; it says NOTHING
  // about pixels. `renderFramesRef` is advanced by a requestAnimationFrame
  // loop, which the compositor only schedules when it actually paints — so
  // a wedged renderer stops advancing it while the event loop keeps posting.
  // `buildRenderBlock` (telemetry.ts) returns null in that case, the POST
  // carries no render block, `lastRenderedAt` goes stale, and the fleet
  // flags the screen. Returning a frozen counter here would keep the
  // timestamp fresh and HIDE the freeze — the exact bug this exists to
  // catch. Player rule 5: never let one signal stand in for another.
  //
  // Preview mode and the unpaired case are handled by the caller and by
  // `buildRenderBlock`'s own `paired` refusal respectively.
  const renderProofFramesRef = useRef(-1);
  const renderProofIdleAtRef = useRef(0);
  const takeRenderProof = useCallback((nowMs: number) => {
    let state = renderStateRef.current;
    const emergencyProof = emergencyPaintWatcherRef.current?.current(nowMs);
    const emergencyOn = displayEmergencyHoldRaised() || !!emergencyExpectedIdentityRef.current || !!emergencyProof;
    if (emergencyOn) {
      if (!emergencyProof) return null;
      // A refused extension drops only this render block, never liveness.
      if (!emergencyRenderExtrasAllowedRef.current) return null;
      state = { rendering: true, kind: 'emergency', sig: emergencyRenderHash(emergencyProof, lastManifestOkAtRef.current, nowMs) };
    }
    // The selected native path must prove THIS face's own new, fresh surface output.
    // Readiness/process heartbeat/document rAF cannot keep a failed native video green.
    const nativeSelected = nativeSharedVideoEvidence.isSelected() && !emergencyOn;
    if (nativeSelected && !nativeSharedVideoEvidence.canProve(nowMs)) return null;

    // Frame-locked sync telemetry rides the proof, exactly as it did on the
    // standalone POST. Absent entirely when sync is off, so the wire payload
    // is unchanged for the whole non-sync fleet.
    let syncReport: TelemetrySyncReport | undefined;
    if (syncConfigRef.current.enabled) {
      const mono = performance.now();
      const cstats = syncClockRef.current?.stats(mono);
      syncReport = {
        locked: syncActiveRef.current,
        errMs: syncStatsRef.current.flipErrEwmaMs != null
          ? Math.round(syncStatsRef.current.flipErrEwmaMs * 10) / 10
          : null,
        clockUncertaintyMs: cstats && Number.isFinite(cstats.uncertaintyMs)
          ? Math.round(cstats.uncertaintyMs * 10) / 10
          : null,
        rttMs: cstats?.rttMs != null ? Math.round(cstats.rttMs) : null,
        contentSig: hashContentSig(currentPlaylistSigRef.current || ''),
        // Tier-1 self-calibration readouts (dashboard diagnostics):
        // this device's measured render-pipeline lead + crystal skew.
        renderLeadMs: Math.round(syncRenderLeadRef.current * 10) / 10,
        skewPpm: cstats?.skewPpm != null ? Math.round(cstats.skewPpm * 10) / 10 : null,
      };
    }

    // D-2 (2026-08-30): a live stall episode PREPENDS a marker so the
    // dashboard's lastRenderedHash stops reading healthy on a frozen
    // video. Prepended (not appended) because the sig is truncated at
    // 128 chars and a suffix would vanish on long playlist signatures.
    // Stalls only occur on `pl:` content sigs, so the idle: grading
    // path is never affected.
    //
    // A-F10 (2026-08-30): an EMERGENCY on glass that the server hasn't
    // re-confirmed for 2+ minutes gets its own marker — the screen may
    // be riding a cached alert through a credential/network failure
    // (correct never-give-up behavior), but an ALL-CLEAR cannot reach
    // it in that state and the operator must see that, not a green
    // "showing content". `em:` and `pl:` sigs are mutually exclusive,
    // so the two markers never stack.
    const alertUnconfirmed =
      state.sig.startsWith('em:') &&
      (lastManifestOkAtRef.current === 0 ||
        Date.now() - lastManifestOkAtRef.current > 2 * 60_000);
    const stallMarked = alertUnconfirmed
      ? `unconfirmed|${state.sig}`
      : !nativeSelected && isActiveMediaStalled() && state.sig.startsWith('pl:')
        ? `stall|${state.sig}`
        : state.sig;

    const proof = buildRenderBlock({
      rendering: state.rendering,
      // An idle panel proves liveness, not content — and only once it is
      // PAIRED. An unpaired screen belongs to no tenant, so there is nobody
      // for the proof to be visible to and no reason to write its row.
      paired: !!capabilityReportGate,
      frames: nativeSelected ? nativeSharedVideoEvidence.frameCount() : renderFramesRef.current,
      lastReportedFrames: renderProofFramesRef.current,
      lastIdlePostAtMs: renderProofIdleAtRef.current,
      nowMs,
      hash: stallMarked,
      contentKind: state.kind,
      sync: syncReport,
    });
    if (!proof) return null;
    if (emergencyOn && emergencyProof) proof.block.emergencyProof = emergencyProof;
    return proof;
  }, [capabilityReportGate]);

  /** Commit the counters ONLY once a proof has actually been accepted by the
   *  server — a proof lost to a network failure must be re-offered on the
   *  next tick, not silently marked as reported. */
  const commitRenderProof = useCallback((frames: number, isIdleLane: boolean, nowMs: number) => {
    renderProofFramesRef.current = frames;
    if (nativeSharedVideoEvidence.isSelected()) nativeSharedVideoEvidence.commitProof();
    if (isIdleLane) renderProofIdleAtRef.current = nowMs;
  }, []);

  // ─── Frame-locked sync: HTTP clock fallback + sleep-resume recovery ──
  // Primary sampling is TIME_PING over the WS (lower jitter). This effect
  // covers (a) WS-blocked networks (Squid/ZScaler fleets run SSE/HTTP-only
  // and would otherwise never lock a clock) and (b) device sleep, where
  // performance.now() can PAUSE (crbug.com/1206450) and silently poison
  // every pre-sleep sample — on resume we reset and re-lock from scratch.
  // Runs only while the manifest has sync enabled; checks every 5s and
  // only actually fetches when no WS sample landed in the last 25s.
  useEffect(() => {
    if (!syncEnabled) return;
    let cancelled = false;
    const sampleHttp = async () => {
      try {
        if (!syncClockRef.current) syncClockRef.current = new SyncClock();
        const clock = syncClockRef.current;
        const mono0 = performance.now();
        const res = await fetch(`${getApiRoot()}/api/v1/realtime/time`, { cache: 'no-store' });
        const mono1 = performance.now();
        if (!res.ok || cancelled) return;
        const j = await res.json().catch(() => null);
        if (j && typeof j.serverNow === 'number') clock.addSample(j.serverNow, mono0, mono1);
      } catch { /* offline — clock coasts on its drift model; telemetry flags staleness */ }
    };
    const t = setInterval(() => {
      const stats = syncClockRef.current?.stats(performance.now());
      const wsFeeding = !!stats && stats.lastSampleAgeMs !== null && stats.lastSampleAgeMs < 25_000;
      if (!wsFeeding) sampleHttp();
    }, 5_000);
    const onVis = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        syncClockRef.current?.reset();
        syncPingStateRef.current.burstRemaining = 10;
        sampleHttp();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    sampleHttp(); // immediate first fix — don't wait 5s to start locking
    return () => {
      cancelled = true;
      clearInterval(t);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [syncEnabled]);

  // Refresh emergency-asset pre-cache whenever we know the screenId. This
  // runs alongside (not instead of) the periodic manifest sync — the
  // emergency tier is sacred and we keep it hot proactively.
  const refreshEmergencyCache = useCallback(async () => {
    if (!screenId) return;
    try {
      const headers: Record<string, string> = {};
      const tok = getDeviceToken();
      if (tok) headers['Authorization'] = `Bearer ${tok}`;
      const res = await fetch(`${getApiRoot()}/api/v1/screens/${screenId}/emergency-assets`, { headers });
      if (!res.ok) return;
      const data = await res.json();
      // 2026-10-26 — STAGED BOARDS. Written only from this authenticated
      // response; memory + per-screen storage (a reload under a native hold
      // reads it back). A response with no usable boards keeps what is staged
      // — never a wipe (the never-evict rule, F5). Independent of the worker:
      // a player with no service worker still raises its board from the push.
      const staged = readStagedBoardsResponse(data);
      if (staged) {
        stagedBoardsRef.current = staged;
        persistStagedBoards(typeof localStorage !== 'undefined' ? localStorage : null, screenId, staged);
        warmStagedBoardImages(staged);
      }
      if (!isSwSupported()) return;
      // Short-circuit if the asset set is unchanged since last push.
      if (data.setHash && data.setHash === lastEmergencySetHashRef.current) return;
      // FIX (player-014): do NOT commit the page-side ref yet. The SW
      // refuses to write its hash on partial download (player-001), but
      // the page-side ref was poisoning the next retry — a partial push
      // would set lastEmergencySetHashRef to the new hash and the next
      // 5-min cycle would short-circuit on the unchanged-hash check
      // forever. Only commit AFTER the SW acks ok via MessageChannel.
      //
      // BUG #4 note — emergency asset URLs are INTENTIONALLY cached RAW (not
      // CDN-rewritten). The emergency media overlay (EmergencyOverlay.tsx)
      // renders `mediaUrls` verbatim with no resolveAssetUrl call, so the
      // cache key must stay on the raw origin URL to match its <img src>.
      // (The emergency PLAYLIST tier — manifest.playlists during an
      // emergency — renders through the normal playlist path, which DOES
      // resolveAssetUrl images, and is precached via the CDN-aware playlist
      // push above; the two stay in sync.) Do NOT wrap data.assets here.
      // Deep-audit F5 (2026-08-30): an EMPTY asset list is "this tenant has
      // no emergency assets configured / a partial response" — never an
      // instruction to wipe the never-evict tier. The SW refuses it too
      // (belt + braces); refusing HERE also keeps lastEmergencySetHashRef
      // uncommitted so a later real payload retries normally.
      if (!Array.isArray(data.assets) || data.assets.length === 0) return;
      if (emergencyCacheInFlightRef.current) return; // a large alert file is still being driven
      emergencyCacheInFlightRef.current = true;
      let ack: { ok: boolean; failures?: number; count?: number; pending?: number };
      try {
        ack = await precacheEmergency(data.assets, data.setHash || '');
      } finally {
        emergencyCacheInFlightRef.current = false;
      }
      // Commits ONLY on full success: `ok` is the worker's confirm pass that
      // found every file — the large ones driven chunk by chunk included —
      // in the never-evict tier (player-001 / player-014, unchanged).
      if (ack.ok) {
        lastEmergencySetHashRef.current = data.setHash || '';
        console.log(`[Player] Emergency pre-cache push: ${data.assets?.length || 0} assets, ${formatBytes(data.totalBytes || 0)}`);
      } else {
        console.warn(`[Player] Emergency pre-cache partial (${ack.failures ?? '?'} failures of ${ack.count ?? data.assets?.length ?? 0}${ack.pending ? `, ${ack.pending} large file(s) still downloading` : ''}) — leaving ref uncommitted so the next sync retries`);
      }
    } catch (e) {
      // Best-effort; emergency play still works from network if push fails.
    }
  }, [screenId]);

  useEffect(() => {
    refreshEmergencyCache();
    // Re-check periodically to pick up admin changes to emergency playlists
    // between manifest syncs.
    //
    // 2026-09-02 (efficiency program): 5 min → 15 min. THIS IS NOT THE
    // ALERT PATH and widening it delays nothing an operator can trigger —
    // the alert itself arrives by signed WS push and by the manifest, and
    // an alert whose media is not yet in the never-evict tier still plays
    // from the network. What this loop buys is that the media is ALREADY on
    // disk when the network is not there, and the set it pre-caches changes
    // only when an admin edits an emergency playlist — a rare, planned
    // event, not a live one. It also runs immediately on mount and after
    // every successful manifest sync, so a real change lands well before
    // this backstop fires.
    const t = setInterval(refreshEmergencyCache, 15 * 60 * 1000);
    return () => clearInterval(t);
  }, [refreshEmergencyCache]);

  // ─── Phase 1: Register device ───
  // NEVER GIVES UP. If /screens/register fails (Railway restarting,
  // WiFi dropped during boot, whatever) we schedule an auto-retry with
  // exponential backoff. The kiosk must come back online on its own
  // once the server is reachable again — user ask: "make sure the
  // player is constantly checking in to get reconnected and not
  // waiting for me".
  useEffect(() => {
    if (phase !== 'registering' || offlineBootRef.current) return;
    // Clear any pending retry — we're actively trying right now.
    if (registerRetryTimerRef.current) {
      clearTimeout(registerRetryTimerRef.current);
      registerRetryTimerRef.current = null;
    }
    if (autoRetryIntervalRef.current) {
      clearInterval(autoRetryIntervalRef.current);
      autoRetryIntervalRef.current = null;
    }
    setAutoRetryInSec(null);

    let cancelled = false;
    const register = async () => {
      try {
        const fp = getDeviceFingerprint();
        const deviceInfo = getDeviceInfo();

        // Preview mode: skip the real register call entirely. Use the deviceId
        // from the URL to fetch the manifest (content still renders) but don't
        // touch the DB row. The API returns a fake not-paired payload for
        // preview-* fingerprints so we still get a screenId to fetch from.
        if (isPreviewMode()) {
          const deviceId = qp('deviceId') || '';
          // Surface the paired device's content by moving straight to connecting
          // with the real screenId from the URL. The manifest fetch uses the
          // admin JWT (not a device token) so auth still works.
          if (deviceId) {
            // We need to find the screenId for this fingerprint. Use the
            // status endpoint which is public and returns the screenId.
            const { res: statusRes, json: statusData } = await fetchJsonBounded(
              buildHeartbeatUrl(getApiRoot(), deviceId), { cache: 'no-store' }, 15_000);
            if (statusRes.ok && statusData) {
              setScreenId(statusData.screenId);
              setScreenName(statusData.name || 'Preview Screen');
              setPhase('connecting');
              return;
            }
          }
          // Fallback: nothing to show. Stay on registering to show splash.
          setPairingCode(null);
          setPhase('pairing');
          return;
        }

        // sec-fix(P0 #5): include any previously-stored device token so the
        // server can verify proof-of-possession for paired re-registrations.
        // Without this the server falls back to the STRICT_REPAIR_AUTH behavior
        // (1-hour token until re-paired). Kiosks ≥ v1.0.34 send this field.
        // FACT 2 (P0-2) — immediately BEFORE the request leaves, never after.
        // The native deadline for a RESULT starts when the attempt starts, so
        // a socket that hangs for two minutes is visible as "attempted, never
        // answered" rather than as silence indistinguishable from dead JS.
        reportRegisterAttempt();
        // Bounded ACROSS THE BODY (D-1/F1): the never-gives-up registration
        // chain awaits this — a hung socket OR a stalled body used to stall
        // it with no throw, so no retry either.
        const result = await registerDeviceCredential(deviceInfo, 20_000);

        if (cancelled || !result) return;
        const { res, json: data } = result;
        if (!res.ok) {
          // Carry the API's own code + message (2026-09-02, Android-9
          // Goodview handoff P1): "Registration HTTP 429" told the installer
          // nothing; "SCREEN_REGISTER_RATE_LIMITED — fingerprint registered
          // a moment ago" tells them exactly what to do.
          const code = typeof data?.code === 'string' ? ` ${data.code}` : '';
          const msg = typeof data?.message === 'string' ? ` — ${data.message}` : '';
          throw new Error(`Registration HTTP ${res.status}${code}${msg}`);
        }
        if (!data) throw new Error('Registration returned an empty body');

        setScreenId(data.screenId);
        setScreenName(data.name);
        registeredScreenRef.current = data.screenId;
        serverUnpairedRef.current = data.paired === false;
        if (typeof data.paired === 'boolean') {
          try { recordManifestPairing(localStorage, data.screenId, data.paired); } catch {}
        }

        // P0-3 — registration is DONE, so the renderer is now certainly
        // wanted: start pulling its chunk in the background while the
        // manifest fetch is still in flight. Deliberately AFTER the register
        // round-trip, never before it: keeping the widget catalog off the
        // pairing path is the whole point of the split. Fire-and-forget —
        // `preloadPlayerRenderer` never rejects, and the render path is
        // Suspense-guarded regardless of whether this warm-up wins the race.
        void preloadPlayerRenderer();

        // 2026-08-30 (reliability program W1-2) — `requiresRePair` is a REAL
        // state, not a hint to ignore. The server sets it when the prior
        // credential was stale/expired/absent: the token we just stored is a
        // 1-hour unproven one that keeps content alive (and the proactive
        // renewal timer keeps re-minting it), but this device's trust is
        // gone until an operator actually re-pairs it. Persist the fact and
        // surface it — the old code dropped it on the floor, which is how
        // G43 sat "ONLINE" and content-dead for 37 hours.
        applyRepairVerdict(data);

        registerFailCountRef.current = 0;
        // FACT 3a — a real, parsed, 2xx registration. Reported HERE rather
        // than in the outer loop's success arm so it can never be stamped by
        // a path that merely finished without registering (preview mode
        // returns above; player rule 5 — never equate signals).
        reportRegisterSuccess();

        if (data.paired) {
          // Already paired — go straight to connecting
          setPhase('connecting');
        } else {
          // Show pairing code
          setPairingCode(data.pairingCode);
          setPhase('pairing');
        }
      } catch (e: any) {
        if (cancelled) return;
        // FACT 3b — a CLASSIFIED failure, before the rethrow. Two consecutive
        // transport-class failures (dns/tls/timeout/network) are what let the
        // native side raise the diagnostic early instead of waiting out the
        // 120 s result deadline. Total by construction — see bootDiagnostics.
        reportRegisterFailure(e);
        // KEY FIX: rethrow into the resilient outer loop instead of
        // setPhase('offline'). The phase change was triggering this
        // useEffect's cleanup which cleared the retry timers we'd
        // just scheduled, freezing the countdown forever. Now we stay
        // on phase='registering' (splash visible) and let the
        // registrationLoopRef chain drive retries from outside the
        // effect lifecycle.
        throw e;
      }
    };

    // Tear down any prior loop before starting a new one (effect re-run
    // after a successful reset, etc.).
    if (registrationLoopRef.current) {
      registrationLoopRef.current.stop();
      registrationLoopRef.current = null;
    }

    let stopped = false;
    let attempt = 0;
    const runOnce = async () => {
      if (stopped || cancelled) return;
      attempt += 1;
      try {
        await register();
        // Success — register() already set phase to pairing/connecting.
        // Clear connectivity state so the toast goes away.
        setConnectivity({ kind: 'connected' });
        registerFailCountRef.current = 0;
      } catch (e: any) {
        if (stopped || cancelled) return;
        // The bounded request already recorded transport reachability;
        // getApiRoot() picks up any gateway decision on the next retry.
        registerFailCountRef.current += 1;
        // Floor ABOVE the API's 5 s per-fingerprint cooldown
        // (REGISTER_FP_COOLDOWN_MS in screens.controller.ts). A 2 s first
        // retry was predictably 429'd — the second attempt always failed for
        // a reason that had nothing to do with the device (handoff P1).
        const delayMs = backoffMs(registerFailCountRef.current, 6_000, 30_000);
        const reason = e?.message || 'Cannot reach the server';
        console.warn(
          `[Player] register failed (#${registerFailCountRef.current}): ${reason} — retrying in ${Math.round(delayMs / 1000)}s`,
        );
        const targetAt = Date.now() + delayMs;
        setConnectivity({
          kind: 'reconnecting',
          reason,
          nextRetryAt: targetAt,
          attempt: registerFailCountRef.current,
        });
        // Re-trigger toast countdown re-render every second.
        if (tickToastRef.current) clearInterval(tickToastRef.current);
        tickToastRef.current = setInterval(() => {
          // No-op state set just to force re-render of the countdown.
          // Cheaper than running a full state update — the toast
          // component reads nextRetryAt and Date.now().
          setConnectivity((c) => (c.kind === 'reconnecting' ? { ...c } : c));
          if (Date.now() >= targetAt && tickToastRef.current) {
            clearInterval(tickToastRef.current);
            tickToastRef.current = null;
          }
        }, 1000);
        registerRetryTimerRef.current = setTimeout(() => {
          if (!stopped && !cancelled) runOnce();
        }, delayMs);
      }
    };
    registrationLoopRef.current = {
      stop: () => {
        stopped = true;
        if (registerRetryTimerRef.current) {
          clearTimeout(registerRetryTimerRef.current);
          registerRetryTimerRef.current = null;
        }
        if (tickToastRef.current) {
          clearInterval(tickToastRef.current);
          tickToastRef.current = null;
        }
      },
    };
    runOnce();

    return () => {
      cancelled = true;
      // We DO NOT stop the registrationLoopRef here. If phase changed
      // because register() succeeded, the loop has already cleaned
      // itself up via setConnectivity({ kind: 'connected' }) above.
      // If something else changed the phase, we still want the loop
      // to keep trying — that's the whole point of the fix. The loop
      // stops only on:
      //   - explicit user "Retry now" / "Reset" (clears + re-runs)
      //   - successful registration
      //   - component unmount (handled by the per-loop `stopped` flag
      //     when the parent useEffect cleanup is called)
      // Actually: on unmount we DO need to stop. Distinguish unmount
      // from effect re-run by checking if the ref is still us.
      // Safe to call stop() — second-call is a no-op via `stopped`.
      // Only stop if this run is the active loop (avoid clobbering
      // a fresh loop that started after a reset).
    };
  }, [phase, registrationRun]);

  // ─── Phase 2: Poll while showing pairing code (with backoff on errors) ───
  //
  // 2026-08-30 (reliability program W1-4) — rebuilt on createPairingLoop.
  // The old interval/one-shot-timeout mixture had a terminal state nobody
  // designed: after 3 failures the interval was cleared and ONE retry
  // timeout scheduled, whose comment promised "retry re-arms the interval
  // on a successful tick" — no code did. So a 3-blip outage followed by one
  // successful-but-still-unpaired poll stopped polling FOREVER, stranding
  // the screen on the pairing splash until a power cycle. The loop below is
  // timeout-chained: scheduling the next tick is the default; only stop()
  // (effect cleanup) or pairing completion ('done') can end it.
  useEffect(() => {
    if (phase !== 'pairing') return;

    const fp = getDeviceFingerprint();
    let cancelled = false;
    const loop = createPairingLoop({
      baseMs: 3000,
      backoff: (n) => backoffMs(n, 3000, 30_000),
      tick: async () => {
        // Bounded ACROSS THE BODY (D-1/F1): the loop AWAITS each tick — a
        // hung fetch OR stalled body here would stop pairing polling
        // forever, the exact failure this loop ended.
        const { res, json: data } = await requestControlPlane(buildHeartbeatUrl(getApiRoot(), fp), {}, 10_000);
        if (cancelled) return 'done';
        if (!res.ok || !data) return 'fail';
        if (data.paired) {
          // ⚠️ EXCHANGE THE CREDENTIAL BEFORE ADVANCING (2026-08-24).
          //
          // THE BUG THIS FIXES. This heartbeat tells us we are paired, but
          // its response carries NO deviceToken — deliberately, it is an
          // unauthenticated status endpoint. So the token we are still
          // holding is the UNPAIRED one minted by our first
          // `POST /screens/register`, back when this screen had no tenant.
          // Advancing straight to 'connecting' on that credential meant every
          // device-authenticated call — manifest, cache-status,
          // emergency-assets — 401'd forever, and the WS never authenticated.
          // The screen sat in a permanent "reconnecting" loop that ONLY a
          // manual refresh cleared, because a refresh re-runs Phase 1, which
          // re-registers and DOES persist the paired token.
          //
          // Observed live on 2026-08-24 on two freshly-installed boxes (M43
          // and G43 on v1.1.2): paired cleanly, then 401'd every 30s for ~9
          // minutes until the operator refreshed them by hand.
          //
          // So: do here what the refresh does. Re-register with our prior
          // token as proof-of-possession; the server sees the screen is now
          // paired and mints the full paired credential.
          //
          // ON FAILURE WE DO NOT ADVANCE. Staying on the pairing splash keeps
          // this 3s poll alive and self-heals on the next tick. Advancing
          // without a paired credential is the exact dead-end above, and it
          // is unrecoverable without physical access to the screen.
          let exchanged = false;
          try {
            const result = await registerDeviceCredential();
            if (cancelled || !result) return 'done';
            const { res: rr, json: rd } = result;
            if (rr.ok) {
              // 2026-08-30 — carry the server's trust verdict out of the
              // exchange too (a re-pair that raced the epoch grace window
              // lands here with requiresRePair=true).
              applyRepairVerdict(rd);
              // A 2xx even WITHOUT a body/token still counts: an older API
              // may not mint one here, and in that case the credential we
              // already hold is the best available. Never block on a field
              // we cannot require. (rd is null-safe above for that reason.)
              exchanged = true;
            }
          } catch {
            /* leave exchanged=false — the loop retries with backoff */
          }
          if (!exchanged) return 'fail';
          setScreenName(data.name);
          setScreenId(data.screenId);
          serverUnpairedRef.current = false;
          registeredScreenRef.current = data.screenId;
          try { recordManifestPairing(localStorage, data.screenId, true); } catch {}
          setPhase('connecting');
          return 'done';
        }
        // 2026-12-02 — the code on this splash was replaced on the server
        // (another registration arrived for this device identity without our
        // credential). Register again: that makes this screen the holder of a
        // fresh code, and the glass shows the code that actually pairs. Asked
        // on this existing tick; at most one register per 15 s
        // (pairingCodeFreshness.ts). A failure changes nothing.
        if (shouldRefreshPairingCode({
          statusPairingEpoch: data.pairingEpoch,
          token: getDeviceToken(),
          nowMs: Date.now(),
          lastAttemptAtMs: pairingCodeRefreshAtRef.current,
        })) {
          pairingCodeRefreshAtRef.current = Date.now();
          try {
            const refreshed = await registerDeviceCredential();
            if (cancelled) return 'done';
            const rd = refreshed?.json;
            if (refreshed?.res.ok && rd && rd.paired === false && typeof rd.pairingCode === 'string') {
              setPairingCode(rd.pairingCode);
            }
          } catch { /* keep the code we have; the next eligible tick retries */ }
        }
        // 2026-04-29 — Pull real OTA state from heartbeat (added to
        // server response same date). Drives the splash's update
        // banner with actual CHECKING/DOWNLOADING/INSTALLING progress
        // instead of elapsed-time estimates.
        //
        // 2026-04-29 — Heartbeat-driven OTA polling fallback. The
        // operator's v1.0.30 kiosk got NOTHING from a push because
        // the WebSocket re-handshake after the prior install missed
        // the CHECK_FOR_UPDATES message. Yodeck/Rise/etc. don't use
        // WS for this — they poll. We now do both: WS for instant
        // delivery (when it works), heartbeat polling as the safety
        // net (when it doesn't). Maximum delay before a push is
        // honored: one heartbeat interval (~30s).
        handleHeartbeatOta(data, 'pairing heartbeat');
        return 'continue';
      },
    });
    loop.start();
    return () => { cancelled = true; loop.stop(); };
  }, [phase, handleHeartbeatOta]);

  // ─── Phase 3: Fetch playlist content ───
  // 2026-08-30 (reliability program W1-6) — the body below is the INNER
  // reconcile; every caller goes through the single-flight `fetchContent`
  // wrapper defined after it. Six independent triggers used to invoke this
  // concurrently (reconcile interval, 5–10 s emergency poll, HTTP realtime
  // fallback, WS/SSE SYNC, manual sync, retry timers) and the last response
  // to ARRIVE won — even when it was the oldest. Serialized, a stale
  // in-flight response can never overwrite a newer one.
  // Put a media playlist on glass (2026-09-26). ONE writer for the sig, the
  // emergency flag, the playlist state and the index — called straight from
  // applyManifest when a file is ready, or from the readiness effect once a
  // deferred playlist's first file lands. State setters and refs only, so the
  // identity is stable for the life of the page.
  const commitMediaPlaylist = useCallback((commit: PendingPlaylistCommit, nativeHeld = !!activeEmergencyRef.current) => {
    playbackManifestRef.current = commit.manifest;
    setNativeVideoDescriptor(committedNativeVideo(commit.manifest.m.nativeVideo, commit.items,
      commit.isEmergency || nativeHeld));
    // Fix #2 (2026-05-04) — clamp instead of reset when the playlist size
    // didn't shrink past the current index. If the operator ADDED items at
    // the end (length grew), we can keep going from where we are. If they
    // REMOVED items past our index, wrap to 0.
    const oldHasItems = currentPlaylistSigRef.current !== '';
    currentPlaylistSigRef.current = commit.sig;
    contentIsEmergencyRef.current = commit.isEmergency;
    // Playlist fallback (rule 20): the glass now shows THIS commit's choice.
    fallbackCommittedRef.current = commit.fallback ?? null;
    setPlaylist({ name: commit.name, items: commit.items, isEmergency: commit.isEmergency });
    // Only reset to 0 on FIRST playlist load (no prior items). After that,
    // just clamp to the new length to avoid the "jolt back to slide 1 on
    // every poll" symptom. (If that slot's file is still downloading the
    // readiness gate re-aims the counter at the first ready one.)
    setCurrentIndex((prev) => (!oldHasItems ? 0 : prev % commit.items.length));
  }, []);
  // 2026-10-26 — put a STAGED emergency board on the glass for an alert the
  // page already holds (raised from the signed push, or restored from the
  // cache at boot). RAISE ONLY: it never decides that an alert exists and it
  // never releases one; with no staged board for the type nothing changes
  // and the typed surface shows as before. It commits through the SAME
  // function and the SAME item transform + signature as the manifest apply,
  // so the committed manifest carrying this board is "identical content".
  const raiseStagedBoard = useCallback((alert: { type: string; isDrill?: boolean }, pushPlaylistId: string | null, push: PushBoardFacts | null = null) => {
    const board = selectStagedBoard(stagedBoardsRef.current, alert, pushPlaylistId, push);
    if (!board) return;
    const base = playbackManifestRef.current ?? { m: {}, fromCache: true };
    if (isTemplateBoard(board)) {
      // The SYSTEM board (2026-10-31): the manifest's own text template, applied
      // exactly as applyManifest applies a template winner — the same
      // signature (`tpl:<name>:<contentRev>`), the same state — so the
      // committed manifest's `DEFAULT_EMERGENCY` is "the same template".
      const tpl = board.template as { id?: string; name?: string };
      const tplSig = 'tpl:' + (tpl.id || tpl.name || '') + (board.contentRev ? `:${board.contentRev}` : '');
      if (tplSig === currentPlaylistSigRef.current) return; // already on the glass
      pendingPlaylistCommitRef.current = null;
      playbackManifestRef.current = { m: base.m, fromCache: true };
      currentPlaylistSigRef.current = tplSig;
      contentIsEmergencyRef.current = true;
      setPlaylist({ name: tpl.name || board.name, template: board.template, items: [], isEmergency: true, systemEmergencyLayout: true });
      setCurrentIndex(0);
      console.warn(`[Player] ${alert.type}${alert.isDrill ? ' (DRILL)' : ''}: staged system board on glass from the signed push — manifest confirm in flight`);
      return;
    }
    const items = combinedItemsFromSources([board]);
    if (items.length === 0) return;
    const sig = playlistSigOf(items);
    if (sig === currentPlaylistSigRef.current) return; // already on the glass
    // A deferred normal playlist is no longer wanted under an alert (the
    // manifest path drops it the same way before an emergency commit).
    pendingPlaylistCommitRef.current = null;
    commitMediaPlaylist({
      sig,
      manifest: { m: base.m, fromCache: true },
      name: board.name,
      items,
      isEmergency: true,
      readiness: items.map((it: any) => ({
        id: String(it.id),
        large: isLargeMedia({ url: playbackUrlFor(it.asset.fileUrl, it.asset.mimeType), sizeBytes: it.asset.sizeBytes }),
        cacheKey: stableManifestUrlKey(playbackUrlFor(it.asset.fileUrl, it.asset.mimeType)),
      })),
    }, true);
    console.warn(`[Player] ${alert.type}${alert.isDrill ? ' (DRILL)' : ''}: staged board "${board.name}" on glass from the signed push — manifest confirm in flight`);
  }, [commitMediaPlaylist]);
  raiseStagedBoardRef.current = raiseStagedBoard;
  // Boot: the boards staged in a previous document, and — under a cached
  // alert (a reload by the APK's paint ladder mid-alert, a reboot) — its board
  // straight away, before the live manifest round trip. Raise-only, like the
  // cached alert itself; the live manifest decides as before.
  // A LAYOUT effect (2026-10-31): it runs before the browser paints, so the
  // first frame of a document reloaded mid-alert is the board — not the typed
  // surface for one frame and then the board (the "something else first" the
  // APK's +4 s reload produced on every slow box). The cached alert is read
  // here too for the same reason; the hydration effect below only re-states it.
  useLayoutEffect(() => {
    if (!screenId) return;
    const persisted = readPersistedStagedBoards(typeof localStorage !== 'undefined' ? localStorage : null, screenId);
    if (persisted && !stagedBoardsRef.current) stagedBoardsRef.current = persisted;
    warmStagedBoardImages(stagedBoardsRef.current);
    let cached = activeEmergencyRef.current;
    if (!cached) {
      cached = readCachedEmergency();
      if (cached) { setActiveEmergency(cached); activeEmergencyRef.current = cached; }
    }
    if (cached && currentPlaylistSigRef.current === '') raiseStagedBoard(cached, null);
  }, [screenId, raiseStagedBoard, warmStagedBoardImages]);

  const fetchContentInner = useCallback(async () => {
    if (!screenId || serverUnpairedRef.current) return;
    const identityGeneration = manifestIdentityGenerationRef.current;
    const identityRetired = () => serverUnpairedRef.current || identityGeneration !== manifestIdentityGenerationRef.current;

    // Resolve auth token for this fetch. Device-pairing token first —
    // the old "admin fallback login" with hardcoded creds was baked
    // into the production Vercel bundle and was viewable via
    // view-source, which is exactly the kind of thing a pilot IT
    // team code-audits on day one. If no device token is available
    // we allow TWO additional sources ONLY in preview mode:
    //   1. A one-shot admin JWT handed off via the URL fragment by
    //      the dashboard's "Open in Browser (Preview)" button
    //      (wiped from the hash on mount — see previewHandoffTokenRef).
    //   2. A previously-cached handoff token kept in memory across
    //      polls in this same tab.
    // Without this the preview tab had nothing to authenticate with
    // and /manifest returned 401, throwing fetchContent into a loop
    // that flipped the player between 'connecting' and 'playing'
    // every retry cycle. Real paired players are unaffected.
    const resolveAuthToken = async (): Promise<string> => {
      const deviceTok = getDeviceToken();
      if (deviceTok) return deviceTok;
      if (isPreviewMode() && previewHandoffTokenRef.current) {
        cachedAuthTokenRef.current = previewHandoffTokenRef.current;
        return previewHandoffTokenRef.current;
      }
      if (cachedAuthTokenRef.current) return cachedAuthTokenRef.current;
      throw new Error('NO_DEVICE_TOKEN');
    };

    // Apply manifest payload to player state. Extracted so we can replay it
    // from cache when offline.
    /**
     * @param fromCache true when this manifest came off DISK (the offline
     *   fallback), not from the server. It is NOT the server of record, so
     *   the emergency-hold RELEASE must not run off it — see the interlock
     *   block below.
     */
    const applyManifest = (manifest: any, fromCache = false) => {
      // The playlist-fallback effects re-run selection through this (see the refs).
      applyManifestRef.current = applyManifest;
      // USB stick overlay (2026-10-22). Pure and total: an EMERGENCY manifest
      // comes back as the very same object, so the emergency block below sees
      // exactly what the server sent. A throw here can never block that block.
      const serverManifest = manifest;
      try {
        const usb = applyUsbOverlay(serverManifest, usbStateRef.current, fromCache);
        if (usb.state.memo !== usbStateRef.current.memo) writeUsbMemo(window.localStorage, usb.state.memo);
        usbStateRef.current = usb.state;
        manifest = usb.manifest;
      } catch {
        manifest = serverManifest;
      }
      // ── EMERGENCY FIRST (deep-audit F11, 2026-08-30) ────────────────────
      // This block used to sit ~300 lines down, behind orientation / canvas
      // / wiring / sync / display / SW-push handling. Every one of those is
      // individually try/caught today — but a future throw in any of them
      // would have skipped the emergency apply, and on the cached-fallback
      // path (inside fetchContent's catch) escaped into the manifest gate's
      // swallow, skipping retry scheduling too. The life-safety decision
      // now runs before anything that could conceivably fail. Body moved
      // verbatim from below except for the F8 guard, which makes a
      // previously-emergent invariant ENFORCED: a CACHED (offline-fallback)
      // manifest with no emergency must never clear a live overlay — only
      // the server of record clears an alert.
      //
      // Detect emergency override.
      //
      // 2026-05-26 P0-2 fix: the API returns FLAT fields on the manifest
      // when an emergency is active (isEmergency, emergencyType,
      // emergencySeverity, emergencyScopeNote, emergencyScope), NOT a
      // nested `emergency` / `override` envelope. See the original block's
      // history below at the "EMERGENCY INTERLOCK" comment.
      let em: any = null;
      if (manifest.isEmergency === true) {
        em = {
          active: true,
          type: manifest.emergencyType,
          severity: manifest.emergencySeverity,
          scopeNote: manifest.emergencyScopeNote || null,
          scope: manifest.emergencyScope || 'tenant',
          // expiresAt only present on per-screen overrides; absent for
          // tenant-wide alerts (which last until explicit ALL_CLEAR).
          expiresAt: manifest.emergencyExpiresAt || null,
          // 2026-10-10 — EMERGENCY DRILLS. Only the JSON literal `true` is a
          // drill (a server from before drills emits no field = live). Nothing is
          // painted on the glass for it (owner 2026-10-12); everything
          // else about the alert — hold, cache, interlock, cadence — is
          // identical to a live alert, which is the point of a drill.
          isDrill: manifest.isDrill === true,
        };
      } else if (manifest.emergency || manifest.override) {
        // Legacy nested envelope — keep for back-compat.
        const legacy = manifest.emergency || manifest.override;
        if (legacy && (legacy.active === true || legacy.status === 'ACTIVE' || legacy.type)) {
          em = legacy;
        }
      }
      // The manifest is the SOLE arbiter of emergency state; the hold-raise
      // is forced on every poll, the release is server-only (see the
      // EMERGENCY INTERLOCK comment retained at the block's old site).
      // E-P0-01: a pending signed OVERRIDE keeps the hold raised through
      // the commit-race window — a normal manifest read BEFORE the trigger
      // transaction lands must not re-enable blanking. Bounded: the window
      // self-closes (confirm or 30s timeout) in the fetch path.
      const holdNow =
        !!em || !!pushedEmergencyMessageRef.current || polledEmergencyHeldRef.current || !!pendingOverrideConfirmRef.current;
      // 2026-11-23 — on a LIVE manifest only, a banner-posture raise also
      // tells the APK the takeover ended (emergencyHold.ts, "THE TAKEOVER →
      // BANNER TRANSITION"); a cached replay never does — it may raise, never
      // release, and this is a partial release.
      const closeLiveHold = openLiveManifestHold(!fromCache, bannerRestoreAllowed(manifest));
      try {
        if (holdNow || !fromCache) signalDisplayEmergencyHold(holdNow, holdNow, bannerHoldFor(!!em));
      } finally {
        closeLiveHold();
      }
      // F8 — ENFORCED overlay interlock: a cached normal manifest replayed
      // during an outage cannot clear a live alert. Previously this was
      // safe only because both stores shared one writer path; now it is a
      // stated, guarded rule.
      // The decision itself lives in emergencyInterlock.ts (pure, tested).
      const cachedNormalWouldClearLiveAlert = cachedManifestWouldClearLiveAlert({
        fromCache, manifestHasEmergency: !!em, liveAlertOnGlass: !!activeEmergencyRef.current,
      });
      // 2026-10-26 — the second interlock: a LIVE manifest read inside the
      // signed trigger's own commit window (the fan-out precedes the commit
      // by design) may not release the alert that trigger raised from its
      // signed push / rev body. Bounded by the committed manifest and the
      // window's 30 s timeout (emergencyInterlock.ts).
      const preCommitWouldClearProvisionalAlert = provisionalAlertSurvivesPreCommitManifest({
        fromCache, manifestHasEmergency: !!em,
        provisionalAlertOnGlass: activeEmergencyRef.current?.provisional === true,
        confirmWindowOpen: !!pendingOverrideConfirmRef.current,
      });
      const alertStaysOnGlass = cachedNormalWouldClearLiveAlert || preCommitWouldClearProvisionalAlert;
      if (cachedNormalWouldClearLiveAlert) {
        console.warn('[Player] cached (offline) manifest carries no emergency — keeping the live alert; only the server clears it');
      } else if (preCommitWouldClearProvisionalAlert) {
        console.warn('[Player] live manifest still reads normal inside the signed OVERRIDE confirmation window — keeping the provisional alert; the committed manifest or the 30 s timeout decides');
      } else {
        setActiveEmergency(em);
        cacheEmergency(em);
      }

      // P0-3 — a manifest is being applied, so this screen is about to want
      // the renderer: warm its chunk now. Placed deliberately AFTER the
      // emergency decision above (rule 11 — the alert precedes every other
      // step) and BEFORE the rest of the apply, so a COLD OFFLINE boot that
      // replays the cached manifest (`fromCache`) warms it immediately from
      // the service-worker shell cache instead of waiting for a network
      // round-trip that will never come. Idempotent + never rejects, so
      // calling it on every apply costs one boolean check after the first.
      void preloadPlayerRenderer();
      // Native-first (§4.3): from here on this document has DECIDED what its
      // face shows; before the first apply it never releases a session the
      // app presents. Set after the emergency decision above, like the rest.
      if (!nativeFirstDecidedRef.current) {
        nativeFirstDecidedRef.current = true;
        setNativeFirstDecided(true);
      }

      setNativeSharedDescriptor(em || alertStaysOnGlass ? null : readNativeSharedVideoDescriptor(manifest.nativeSharedVideo));
      // A replacement can wait for download/loop-boundary readiness. Keep its
      // native descriptor with those bytes until commitMediaPlaylist applies
      // both together; advancing it here tears down a healthy native session.
      if (em || alertStaysOnGlass) setNativeVideoDescriptor(null);
      setNativeVideoItems(em || alertStaysOnGlass ? null : readNativeVideoItems(manifest.nativeVideoItems));
      if (manifest.tenantId) setTenantId(manifest.tenantId);
      if (manifest.tenantName !== undefined) setTenantName(manifest.tenantName);

      // 2026-05-24 — per-screen orientation lock. If the manifest
      // carries an orientation field (LANDSCAPE / PORTRAIT / AUTO), ask
      // the native side to rotate via setRequestedOrientation. The
      // bridge persists the choice in SharedPreferences so a cold-boot
      // applies it before the next manifest poll lands.
      //
      // The CSS-fallback path for stubborn ROMs lives in a separate
      // effect (see manifestOrientation state below) — it watches for
      // a mismatch between the requested orientation and the actual
      // window aspect ratio ~2s after applying, and falls back to a
      // body transform:rotate(90deg) if Android silently ignored us.
      const orient = manifest.orientation;
      if (orient === 'LANDSCAPE' || orient === 'PORTRAIT' || orient === 'AUTO') {
        // A pinned LED canvas is the geometry (2026-09-02, "Foldable LED"): a
        // poster-class box must never be asked to rotate its frame buffer —
        // the LED shows its top-left and a rotation blacks the glass. Release
        // any lock instead. Belt and braces with the server, which already
        // sends AUTO for novastar-taurus.
        const ledPinned = isPosterClassUserAgent(typeof navigator !== 'undefined' ? navigator.userAgent : '')
          || (typeof document !== 'undefined' && document.documentElement.getAttribute('data-led-cfg') === '1');
        const effectiveOrient = ledPinned ? 'AUTO' : orient;
        if (ledPinned && orient !== 'AUTO') console.warn(`[Player] manifest orientation ${orient} ignored on a pinned LED canvas — releasing to AUTO`);
        // No-op off-APK — the CSS fallback effect handles it. 1.1.41 experiment 3
        // (`decoderRotation` on this screen's nativeVideo descriptor): ask for the
        // panel's NATURAL orientation instead; the body-rotation fallback below
        // lays the web content out and the native decoder rotates the video.
        const requestedOrient = nativeOrientationRequest(effectiveOrient, em ? null : readNativeVideoDescriptor(manifest.nativeVideo));
        if (requestedOrient !== effectiveOrient) console.warn(`[Player] PLAYER_NATIVE_VIDEO_EXPERIMENT name=decoderRotation orientation=${effectiveOrient} requested=${requestedOrient}`);
        nativeFire('setOrientation', requestedOrient);
        setManifestOrientation(effectiveOrient);
      }

      // 2026-05-27 — hardware model from manifest. Drives the KioskSplash
      // LED-banner gate (LCD-direct boxes like the EP6N suppress it).
      // Null on legacy installs / older API; KioskSplash treats null as
      // "show banner" (safe default).
      const hwm =
        typeof manifest.hardwareModel === 'string' && manifest.hardwareModel.trim()
          ? manifest.hardwareModel.trim()
          : null;
      setManifestHardwareModel(hwm);

      // 2026-10-24 — THE SCREEN'S EFFECTIVE TIME ZONE (screenTimeZone.ts).
      // Three answers, kept apart: a zone, `null` ("the server has none —
      // use the device's"), or an ABSENT key (an older API, and EVERY
      // emergency manifest) which keeps the last known zone. Persisted so a
      // boot straight into an alert, or offline, still formats clocks right.
      try {
        const incoming = readManifestTimeZone(manifest);
        const nextZone = applyManifestTimeZone(screenTimeZoneRef.current, incoming);
        if (nextZone !== screenTimeZoneRef.current) {
          console.log(`[Player] time zone ${screenTimeZoneRef.current ?? '(device)'} → ${nextZone ?? '(device)'} (device reports ${deviceTimeZoneOf() ?? 'unknown'})`);
          screenTimeZoneRef.current = nextZone;
          writeStoredTimeZone(typeof window === 'undefined' ? null : window.localStorage, nextZone);
          setScreenTimeZone(nextZone);
        }
      } catch { /* a zone is a nicety; the manifest apply is the point */ }
      setBrandPalette((previous) => applyManifestBrandPalette(previous, manifest, !!em));

      // 2026-11-09 — does this tenant protect the on-screen Unpair with a
      // PIN (unpairPin.ts)? An emergency manifest never moves it. Persisted
      // so an offline boot still refuses a local-only unpair.
      try {
        const nextPin = readManifestUnpairPin(unpairPinRequiredRef.current, manifest);
        if (nextPin !== unpairPinRequiredRef.current) {
          unpairPinRequiredRef.current = nextPin;
          writeStoredUnpairPin(typeof window === 'undefined' ? null : window.localStorage, nextPin);
        }
        // 2026-12-05 — and is the no-PIN default switched off (the API's
        // kill switch)? Absent = the default (server-first).
        const nextOff = readManifestUnpairDefaultOff(unpairDefaultOffRef.current, manifest);
        if (nextOff !== unpairDefaultOffRef.current) {
          unpairDefaultOffRef.current = nextOff;
          writeStoredUnpairDefaultOff(typeof window === 'undefined' ? null : window.localStorage, nextOff);
        }
      } catch { /* the server enforces the PIN regardless */ }

      // 2026-05-26 — LED canvas override from manifest. Operator sets
      // canvasW/canvasH on the dashboard /screens UI per-screen; the
      // manifest pushes the values here within ~10s of the change (or
      // ~150ms via CANVAS_CHANGE WS broadcast). We apply the values
      // by writing localStorage AND setting CSS vars + html/body
      // dimensions LIVE, then setting data-led-narrow so the splash
      // CSS overrides activate immediately. The localStorage write
      // ensures the next page load (via the pin script in
      // apps/web/src/app/player/layout.tsx) picks them up before
      // first paint. Same priority chain the pin script uses, just
      // applied at runtime.
      const explicitCw = typeof manifest.canvasW === 'number' && manifest.canvasW > 0 ? manifest.canvasW : null;
      const explicitCh = typeof manifest.canvasH === 'number' && manifest.canvasH > 0 ? manifest.canvasH : null;
      // ── LED POSTER CANVAS (2026-09-01) — see posterCanvas.ts ──────────
      // A NovaStar TB poster shows the top-left of its OS canvas, cannot
      // report its module size, and the controller's OS resolution floors at
      // 600 wide (factory 1920). When the dashboard has set nothing, a
      // poster-class box sizes itself: a single poster at the tenant's
      // standard module size, or a chain at the OS width the operator set in
      // ViPlex (a clean multiple of the standard). An explicit canvas — the
      // dashboard's, or one set on the device — always wins. The DERIVED
      // value is applied live and never written to storage, so it can never
      // fight a value the operator sets later; only the tenant standard is
      // cached (edu_posterStandard) so the boot pin script can size the very
      // first paint the same way.
      let localPin: { w: number; h: number } | null = null;
      try {
        const lw = parseInt(localStorage.getItem('edu_canvasW') || '', 10);
        const lh = parseInt(localStorage.getItem('edu_canvasH') || '', 10);
        if (lw > 0 && lh > 0) localPin = { w: lw, h: lh };
        // ── A DASHBOARD VALUE THAT WAS CLEARED MUST NOT LIVE ON (2026-09-01,
        // LED Poster 1 field find). The pin persisted here from a manifest
        // canvas carries `edu_canvasOrigin=server`; the on-device "Resize
        // for LED" editor stamps `device` and is never touched by the
        // dashboard. When the manifest now says "no canvas" and the stored
        // pin came from the server, forget it — and on the APK shell reload
        // once so the pin script re-derives from the OS width (Off/Auto
        // used to leave the box pinned to the last dashboard value forever).
        if (localPin && !explicitCw && !explicitCh) {
          const origin = localStorage.getItem('edu_canvasOrigin');
          if (origin === 'server') {
            localStorage.removeItem('edu_canvasW');
            localStorage.removeItem('edu_canvasH');
            localStorage.removeItem('edu_canvasOrigin');
            localPin = null;
            if (isAndroidWebView()) {
              console.warn('[Player] dashboard LED canvas cleared — reloading so the boot pin re-derives the size');
              void reloadUnderCover('canvas');
              return;
            }
          }
        }
      } catch { /* storage unavailable */ }
      const posterStandard =
        manifest.posterStandard && typeof manifest.posterStandard.w === 'number'
          ? { w: manifest.posterStandard.w, h: manifest.posterStandard.h }
          : null;
      if (posterStandard) {
        try { localStorage.setItem('edu_posterStandard', JSON.stringify(posterStandard)); } catch { /* ignore */ }
      }
      const posterCanvas = derivePosterCanvas({
        posterClass: isPosterClassUserAgent(typeof navigator !== 'undefined' ? navigator.userAgent : ''),
        osW: parseInt(qp('w') || '', 10) || null,
        osH: parseInt(qp('h') || '', 10) || null,
        explicit: explicitCw && explicitCh ? { w: explicitCw, h: explicitCh } : localPin,
        standard: posterStandard,
      });
      const cw = posterCanvas ? posterCanvas.w : explicitCw;
      const ch = posterCanvas ? posterCanvas.h : explicitCh;
      // 2026-12-11 — the Foldable LED (ledFold.ts). `ch` stays the PHYSICAL
      // height (what is persisted, what the operator set); the canvas the page
      // pins and every surface sizes to is ONE FACE. Carried by every manifest
      // branch that carries the canvas, the emergency one included, so an
      // alert never flips it.
      const canvasFold = parseCanvasFold((manifest as { canvasFold?: unknown }).canvasFold);
      const faceH = ch ? foldFaceHeight(ch, canvasFold) : ch;
      const foldAttr = canvasFold && faceH !== ch ? canvasFold.toLowerCase() : null;
      // Persist only what an operator set (dashboard or on-device). A derived
      // poster size is recomputed from the manifest + OS width every poll.
      const persistCanvas = !posterCanvas || posterCanvas.source === 'explicit';
      // 2026-05-26 — content tile-repeat for ribbons. Operator picks 1..12
      // on the dashboard. Player exposes via --led-repeats CSS custom
      // property + data-led-repeats attribute on <html>. Renderers
      // (templates, splash, player surfaces) can opt-in via either.
      // The "TileRepeatLayer" component below this section consumes
      // both signals and wraps the playlist render in a flex grid.
      const rp =
        typeof manifest.repeats === 'number' && manifest.repeats >= 1 && manifest.repeats <= 12
          ? Math.floor(manifest.repeats)
          : 1;
      // Push to React state so the playlist render wrapper sees it on
      // next render. Cheap setter — React Query short-circuits if the
      // value didn't change.
      if (rp !== manifestRepeats) setManifestRepeats(rp);
      // 2026-05-27 — EP6N wiring. Stashed in `Screen.config.wiring`
      // and surfaced on the manifest as `wiring`. CtsBridge reads it
      // to know which native RS232 port carries CTS vs Stream Deck.
      if (manifest.wiring && typeof manifest.wiring === 'object') {
        const w = manifest.wiring as { rs232_1?: string; rs232_2?: string };
        const allowed = new Set(['cts', 'streamdeck', 'aux', 'off']);
        const rs232_1 = allowed.has(w.rs232_1 ?? '')
          ? (w.rs232_1 as 'cts' | 'streamdeck' | 'aux' | 'off')
          : undefined;
        const rs232_2 = allowed.has(w.rs232_2 ?? '')
          ? (w.rs232_2 as 'cts' | 'streamdeck' | 'aux' | 'off')
          : undefined;
        if (rs232_1 !== undefined || rs232_2 !== undefined) {
          setManifestWiring({ rs232_1, rs232_2 });
        } else {
          setManifestWiring(null);
        }
      } else {
        setManifestWiring(null);
      }
      // 2026-06-01 — which scoreboard console this screen is wired to,
      // from `Screen.config.consoleProfile`. Validated against the known
      // ids (keep in sync with the package's ConsoleProfileId + the API
      // manifest allow-list). Unknown / absent → undefined (CtsBridge
      // uses its 'cts-gen6' default, so existing installs are unchanged).
      {
        const cpRaw = typeof manifest.consoleProfile === 'string' ? manifest.consoleProfile : '';
        const cpAllowed = new Set(['cts-gen6', 'cts-gen7', 'cts-wttc', 'daktronics-allsport']);
        const cp = cpAllowed.has(cpRaw)
          ? (cpRaw as 'cts-gen6' | 'cts-gen7' | 'cts-wttc' | 'daktronics-allsport')
          : undefined;
        if (cp !== manifestConsoleProfile) setManifestConsoleProfile(cp);
      }
      // K12-F32 — the scoreboard console binding. An EMERGENCY manifest never
      // changes it: that branch carries no console fields, and a drill must
      // not unmount a live game's console bridge (and remount it after).
      if (manifest.isEmergency !== true) {
        const nextConsole = parseScoreboardConsoleBlock(manifest.scoreboardConsole);
        setManifestScoreboardConsole((prev) => (sameConsoleBinding(prev, nextConsole) ? prev : nextConsole));
      }
      // 2026-07-28 — frame-locked multi-screen sync config. Allow-list
      // validated like wiring/consoleProfile above. Parsed only when the
      // manifest carries the block (older cached SW payloads / emergency
      // branch omit it → keep current config, defensive default = off).
      // trimMs is the per-screen display-latency trim, clamped ±2000ms.
      if (manifest.sync && typeof manifest.sync === 'object') {
        const sb: any = manifest.sync;
        const enabled = sb.enabled === true;
        const trimMs = enabled && typeof sb.trimMs === 'number' && Number.isFinite(sb.trimMs)
          ? Math.max(-2000, Math.min(2000, Math.round(sb.trimMs)))
          : 0;
        const groupId = enabled && typeof sb.groupId === 'string' ? sb.groupId : null;
        const wasEnabled = syncConfigRef.current.enabled;
        syncConfigRef.current = { enabled, trimMs, groupId };
        if (enabled && !wasEnabled) {
          // Just turned on (operator flipped the group toggle) — start
          // locking immediately rather than waiting for a reconnect.
          if (!syncClockRef.current) syncClockRef.current = new SyncClock();
          syncPingStateRef.current.burstRemaining = 10;
          console.log('[Player Sync] enabled by manifest — locking clock (group', groupId, ', trim', trimMs, 'ms)');
        }
        setSyncEnabled(enabled);
      }
      // 2026-09-29 — per-screen playback switches. Absent on an older API
      // and on the emergency branch → keep what we have (default: native).
      if (manifest.playback && typeof manifest.playback === 'object') {
        const lm = (manifest.playback as { loopMode?: unknown }).loopMode;
        setPlaybackLoopMode(lm === 'twodeck' || lm === 'native' || lm === 'continuous' ? lm : null);
        // Playlist fallback kill switch (rule 20; `PLAYLIST_FALLBACK_DISABLED`
        // on the API): the schedule's first choice always plays — what is set
        // aside comes back now, in the selection below — and nothing is reported.
        const fallbackOff = (manifest.playback as { playlistFallback?: unknown }).playlistFallback === 'off';
        if (fallbackOff && !fallbackDisabledRef.current) playlistFallbackRef.current.clearAll();
        fallbackDisabledRef.current = fallbackOff;
      }
      // ── DISPLAY CONTROL — install the on/off schedule + vendor recipe ──
      //
      // This is the ONLY delivery path for the feature's headline capability.
      // The dashboard's per-screen on/off windows and the vendor-recipe
      // catalog both ride the manifest's `display` block; without this call
      // `DisplayConfigStore.load` returns EMPTY on every screen in the fleet
      // and `DisplayScheduler` logs "no active schedules" forever.
      //
      // Three rules, all load-bearing:
      //   1. DIFF FIRST. The block arrives on every poll (5–10 s), and
      //      `setScheduleJson` re-persists, re-resolves the provider chain
      //      and re-arms an AlarmManager on every call. Fingerprint and skip.
      //   2. NEVER INSTALL AN ABSENT BLOCK. The emergency manifest branch and
      //      older cached payloads omit `display` entirely; treating that as
      //      "no schedules" would DISARM a screen's overnight windows during
      //      a lockdown. `toDeviceDisplayConfig` returns null and we no-op.
      //   3. TRANSLATE, DON'T FORWARD. The API's block and
      //      `DisplayConfigParser` do not speak the same shape (array-of-
      //      recipes vs one `recipe`); displayControl.ts owns the mapping.
      //
      // Channel-transport only, by design: `displaySetSchedule` is refused on
      // the legacy every-frame bridge (a standing nightly blank is strictly
      // worse than a one-off blank, which at least carries a dead-man), so on
      // a legacy-only box this is a logged no-op rather than a silent one.
      installDisplayConfig(manifest.display, deviceIdentityRef.current, displayConfigFpRef);
      // SOFT windows (`display.softSchedules`) — the web overlay path, for
      // every panel whose power mechanism is unproven. Same three rules:
      // fingerprint-diffed inside `install`, an ABSENT block is a no-op
      // (`parseSoftSchedules` → null), and only the soft array is read —
      // a window the server routed hard is the APK's alone.
      try {
        if (softScheduleRef.current?.install(parseSoftSchedules(manifest.display), Date.now())) {
          const n = softScheduleRef.current.installed.length;
          console.log(
            `[display] soft schedule installed — ${n} window(s), applied=${String(softScheduleRef.current.applied)}`,
          );
        }
      } catch (e) {
        console.warn('[display] could not install soft schedule:', (e as Error)?.message);
      }
      // Off-hours update (2026-10-10): BOTH display arrays, for the zone and
      // the display-OFF test. An absent block (emergency manifest) keeps the
      // last known windows — the same "absent changes nothing" rule.
      try {
        const windows = parseDisplayWindows(manifest.display);
        if (windows !== null) updateWindowsRef.current = windows;
      } catch { /* diagnostics only */ }
      if (cw && ch && typeof document !== 'undefined') {
        try {
          // Persist for the next boot — pin script reads this from
          // localStorage when URL params are absent. Derived poster sizes
          // are NOT persisted (see posterCanvas above).
          if (persistCanvas) {
            localStorage.setItem('edu_canvasW', String(cw));
            localStorage.setItem('edu_canvasH', String(ch));
            // Only a MANIFEST value is the server's; a device-set pin keeps
            // its own origin (it reached here as `localPin`).
            if (explicitCw && explicitCh) localStorage.setItem('edu_canvasOrigin', 'server');
          }
          localStorage.setItem('edu_repeats', String(rp));
          writeStoredCanvasFold(localStorage, canvasFold);
          const root = document.documentElement;
          const currentW = root.style.getPropertyValue('--led-w').trim();
          const currentH = root.style.getPropertyValue('--led-h').trim();
          const currentRepeats = root.getAttribute('data-led-repeats');
          const targetW = `${cw}px`;
          const targetH = `${faceH}px`;
          const targetRepeats = String(rp);
          // The CANVAS changing is what must reload on the APK shell (below);
          // the repeats attribute is not set by the boot pin script, so its
          // first stamp is not a size change and must never trigger one.
          const canvasChanged = currentW !== targetW || currentH !== targetH
            || (root.getAttribute(LED_FOLD_ATTR) ?? null) !== foldAttr;
          // Only mutate when the value actually changed (cheap setter
          // pattern, same as the bridge.setOrientation gate above).
          if (canvasChanged || currentRepeats !== targetRepeats) {
            // ── APK SHELL: A CANVAS CHANGE IS A RELOAD, NOT A LIVE REWRITE
            // (2026-09-01, LED Poster 2 field find). Rewriting the viewport
            // meta + the document size while the page runs turned the
            // Chromium-83 WebView on a NovaStar TB poster BLACK (the page
            // kept heartbeating and proving paint; the glass showed
            // nothing); the same size applied at boot by the pin script in
            // player/layout.tsx renders perfectly — which is the path the
            // on-device "Resize LED area" editor has always used
            // (location.replace + params). So on the APK shell, once a
            // canvas has been pinned (currentW is non-empty), a DIFFERENT
            // target persists what is the operator's (above) and asks the
            // shell to reload; the pin script re-derives the same value at
            // boot, so the next pass sees currentW === targetW and stops —
            // no loop. Browser previews keep the live path.
            if (canvasChanged && currentW && isAndroidWebView()) {
              console.warn(`[Player] LED canvas ${currentW}×${currentH} → ${targetW}×${targetH}: reloading so the pin script applies it at boot (live viewport rewrites black out the TB WebView)`);
              void reloadUnderCover('canvas');
              return;
            }
            root.style.width = `${cw}px`;
            root.style.height = `${faceH}px`;
            root.style.overflow = 'hidden';
            root.style.setProperty('--led-w', `${cw}px`);
            root.style.setProperty('--led-h', `${faceH}px`);
            if (foldAttr) root.setAttribute(LED_FOLD_ATTR, foldAttr);
            else root.removeAttribute(LED_FOLD_ATTR);
            root.style.setProperty('--led-repeats', String(rp));
            root.setAttribute('data-led-cfg', '1');
            root.setAttribute('data-led-repeats', String(rp));
            // LED substrate marker, independent of shape (matches the pin
            // script): a 2-poster chain is 640 wide — not narrow — but the
            // paired card must stay black on it (2026-09-02 field find).
            if (
              !root.hasAttribute('data-led-poster')
              && isPosterClassUserAgent(typeof navigator !== 'undefined' ? navigator.userAgent : '')
            ) {
              root.setAttribute('data-led-poster', 'explicit');
            }
            // Narrow heuristic matches the pin script in layout.tsx.
            if (cw < 600 || ch > cw * 2) {
              root.setAttribute('data-led-narrow', '1');
            } else {
              root.removeAttribute('data-led-narrow');
            }
            if (document.body) {
              document.body.style.width = `${cw}px`;
              document.body.style.height = `${faceH}px`;
              document.body.style.overflow = 'hidden';
              document.body.style.background = '#000';
            }
            // The viewport meta keeps the PHYSICAL size (as the pin script
            // does): the bottom face is drawn there by foldMirror.ts.
            const meta = document.querySelector('meta[name="viewport"]') as HTMLMetaElement | null;
            if (meta) meta.content = `width=${cw}, height=${ch}, initial-scale=1, user-scalable=no`;
          }
        } catch { /* localStorage / DOM mutation guards */ }
      }

      // Push every asset URL to the offline-cache Service Worker. Safe no-op
      // when SW isn't available. HIGH-5 fix: short-circuit when the URL set
      // hasn't changed since our last push (cheap content-hash compare),
      // so the 10s emergency poll doesn't re-postMessage the same list to
      // the SW every time.
      try {
        const urls = new Set<string>();
        const playlistAssets: PlaylistCacheAsset[] = [];
        const playlistAssetKeys: string[] = [];
        (manifest.playlists || []).forEach((mp: any) => {
          (mp.items || []).forEach((item: any) => {
            const u = item.url;
            if (u && !urls.has(u)) {
              urls.add(u);
              // BUG #4 fix — the SW must cache under the SAME URL the <img>
              // renders, or offline images break the moment the CDN is
              // enabled. The render path (see resolvedUrl / resUrl below)
              // routes IMAGES through resolveAssetUrl (→ the CDN host) but
              // leaves video/web/pdf on the raw origin URL. Mirror that here
              // so the cache key === the rendered src. resolveAssetUrl is a
              // no-op until NEXT_PUBLIC_ASSET_CDN is set, so the non-CDN case
              // is byte-for-byte unchanged. Video/web/pdf stay raw so the SW
              // Range cache keeps keying on the origin URL.
              const mime = manifestItemMime(item);
              const isImage = mime.startsWith('image/');
              const playbackUrl = playbackUrlFor(u, mime);
              // A known size lets the SW avoid cloning a 100+ MB 4K response
              // just to discover its length after writing the cache entry.
              const size = Number.isSafeInteger(item.asset_size) && item.asset_size > 0
                ? item.asset_size as number : undefined;
              // The manifest digest lets the worker VERIFY the bytes once and
              // then keep them (2026-09-26). Without it a video counted as
              // null-hash and was re-fetched every 24 h by the bounded
              // revalidation — 141 MB a day per 4K screen. Images go through
              // the CDN proxy, which may re-encode them, so they carry none.
              const sha256 = !isImage && typeof item.asset_hash === 'string' && /^[0-9a-f]{64}$/i.test(item.asset_hash)
                ? item.asset_hash.toLowerCase() : undefined;
              // ONLY the native file (2026-09-26, Greg): no 1080p stand-in is
              // listed, downloaded or played — a screen downloads the whole
              // native file, then plays it.
              playlistAssets.push({ url: playbackUrl, ...(size ? { size } : {}), ...(sha256 ? { sha256 } : {}) });
              // Per-file playback evidence (2026-10-11): the dropped-frame
              // sample names its file by this digest. Both spellings of the URL
              // a slide may have been handed.
              if (sha256) { rememberVideoDigest(u, sha256); rememberVideoDigest(playbackUrl, sha256); }
              // Item ids do not change when a transcode swaps the media URL.
              // The cache identity must follow the bytes the player renders.
              playlistAssetKeys.push(stableManifestUrlKey(playbackUrl));
            }
          });
        });
        if (playlistAssets.length > 0) {
          // Stable hash of the URL set so re-pushes are skipped when nothing changed.
          const setHash = playlistAssetKeys.sort().join('|');
          // Readiness-gated playback (2026-09-26): the content ON GLASS stays
          // there until the new files are ready, so its files must survive
          // the worker's prune of everything outside the new manifest — or a
          // large clip still playing would silently start streaming from
          // origin the moment it left the cache. They are reclaimed at the
          // next manifest change (and by the soft cap), never mid-play.
          const onGlass: any[] = Array.isArray(playlistRef.current?.items) ? playlistRef.current.items : [];
          const keepUrls = onGlass
            .map((it: any) => playbackUrlFor(String(it?.asset?.fileUrl || ''), it?.asset?.mimeType))
            .filter((url: string) => /^https?:\/\//i.test(url));
          // One entry point for the cache drive (2026-09-26): it latches the set
          // only on a confirmed `ok`, backs off on failure, and the 15 s tick
          // below re-drives it without waiting for another manifest apply.
          startPlaylistPrecacheRef.current(setHash, playlistAssets, keepUrls);
        }
      } catch { /* defensive — SW push failures must never break playback */ }

      // Detect emergency override.
      //
      // 2026-05-26 P0-2 fix: the API at apps/api/src/screens/screens.
      // controller.ts:2274 returns FLAT fields on the manifest when an
      // emergency is active (isEmergency, emergencyType, emergencySeverity,
      // emergencyScopeNote, emergencyScope), NOT a nested `emergency` or
      // `override` envelope. Before this fix, we only checked the nested
      // shape — which never existed — so `setActiveEmergency(em)` never
      // fired and three documented safeguards were silently dead:
      //   1. Emergency-aware polling cadence (line 3649) stayed at 10s
      //      during real lockdowns instead of 5s.
      //   2. Power-cycle-ride-through cache (cacheEmergency below) was
      //      never written — reboot mid-lockdown lost the overlay.
      //   3. URL-overlay suppression (line 4191) — scheduled HTML
      //      widgets rendered ON TOP of the emergency content.
      //
      // We now build the envelope from the flat fields first, keep the
      // legacy nested-shape path as a fallback for back-compat with any
      // tool still emitting it, and treat any non-emergency state as a
      // clear signal (covers the "no schedule" 200 OK at controller
      // line 2400 which omits the emergency fields entirely).
      // EMERGENCY INTERLOCK (2026-08-13) — HISTORY PRESERVED, CODE MOVED.
      //
      // The emergency detection + hold + overlay writes that lived here for
      // months now run at the TOP of this function (deep-audit F11,
      // 2026-08-30) so no future throw in the preamble can skip the
      // life-safety decision. The rules are unchanged and still binding:
      //   • the manifest is the SOLE arbiter — only the server of record
      //     ever RELEASES the hold or clears the overlay;
      //   • the hold-raise is forced every poll (re-arms a restarted native
      //     process mid-alert); the release is deduped and server-only;
      //   • the pushed-message tier (SOS / TEXT_BROADCAST / MEDIA_ALERT)
      //     rides its own ref so a tenant manifest can't release a hold out
      //     from under a live SOS takeover;
      //   • a CACHED manifest is not the server of record: it may RAISE
      //     (never-give-up offline posture) but never RELEASE — and since
      //     F8 that includes the overlay itself, not just the native hold.
      if (manifest.playlists && manifest.playlists.length > 0) {
        // 2026-10-26 — a manifest that may not RELEASE the alert (cached
        // normal during an outage; the trigger's own pre-commit read inside
        // the confirm window) may not take the emergency BOARD down either:
        // the staged board stays until the manifest that decides arrives
        // (emergencyInterlock.ts, tested). Never a release path.
        if (emergencyBoardStaysOnGlass({ alertStaysOnGlass, boardOnGlass: contentIsEmergencyRef.current })) {
          pendingPlaylistCommitRef.current = null;
          return true;
        }
        // B-P2-10 (2026-08-30): the empty-streak reset moved DOWN into the
        // branches that actually APPLY content. Resetting here — on
        // playlists merely EXISTING — while the increment fires on
        // effective emptiness (all windows closed) made the two paths
        // disagree about what "empty" means and pinned the streak at 0↔1.
        // Capture the operator-facing playlist summary for the
        // Stopped splash — name, schedule window, item count, disk
        // footprint. Independent of the playback signature check
        // below; even if content didn't change, we still update the
        // summary cheaply (same objects coming in anyway).
        setManifestPlaylists(
          manifest.playlists.map((pl: any) => {
            // 2026-05-04 — count items by mime category so the
            // splash can render "3 videos · 5 images" instead of
            // a generic "8 slides".
            const items: any[] = pl.items || [];
            let videoCount = 0;
            let imageCount = 0;
            let otherCount = 0;
            let aggregateBytes = 0;
            for (const it of items) {
              const mime: string = it.mime_type || it.asset?.mimeType || '';
              if (mime.startsWith('video/')) videoCount += 1;
              else if (mime.startsWith('image/')) imageCount += 1;
              else otherCount += 1;
              const sz = typeof it.size === 'number' ? it.size
                : typeof it.bytes === 'number' ? it.bytes
                : typeof it.asset?.bytes === 'number' ? it.asset.bytes
                : 0;
              aggregateBytes += sz;
            }
            return {
              id: pl.id,
              name: pl.name || pl.template?.name || 'Unnamed playlist',
              itemCount: items.length,
              videoCount,
              imageCount,
              otherCount,
              totalBytes: typeof pl.totalBytes === 'number' && pl.totalBytes > 0
                ? pl.totalBytes
                : aggregateBytes,
              daysOfWeek: pl.schedule?.daysOfWeek ?? null,
              timeStart: pl.schedule?.timeStart ?? null,
              timeEnd: pl.schedule?.timeEnd ?? null,
              isTemplate: !!pl.template,
            };
          })
        );
        // ── Effective content selection (2026-08-30, reliability W1-7/W1-8) ──
        //
        // OLD RULE: "any playlist with a template wins absolutely" — so a
        // months-old GROUP template schedule silently shadowed a brand-new
        // screen-specific media publish forever (a confirmed stale-content
        // path from the 1.1.6 audit, §P0-3). And the template apply
        // signature was just `tpl:<id|name>`, so editing zones/colors/text
        // under the same template ID never re-applied (§P0-4).
        //
        // NEW RULE (only when the API marks playlists with `schedule.mode`
        // — legacy manifests keep the old behavior bit-for-bit so a stale
        // cached manifest can't change semantics mid-deploy):
        //   winner  = FIRST replace-mode playlist in the server's ranked
        //             order (screen-pin > group, priority desc, newest
        //             startTime, stable id) whose schedule window is open
        //             right now;
        //   appends = every append-mode playlist whose window is open.
        // The winner decides template-vs-media; appends contribute items
        // only. One exception (2026-12-25, appendBoard.ts): with no winner
        // and no append item to play, an append-mode BOARD that is open takes
        // the screen - it used to be dropped, and the screen stayed black for
        // its whole window. Window math lives in scheduleWindow.ts (deep-audit
        // B-P0-2/B-P0-3): wrap-aware (22:00–06:00 works), start-day-owns-
        // the-wrap dow semantics, unit-tested per shape — because this
        // selection is the FIRST time playlist windows have ever been
        // enforced on the glass (manifests never carried per-item window
        // fields, so the old per-item gate always said "playable").
        const windowOpenNow = (sched: any): boolean => isWindowOpen(sched, new Date(), screenTimeZoneRef.current);
        const ranked = manifest.playlists.some((pl: any) => pl?.schedule?.mode != null);
        let templateWinner: any = null;
        let mediaSources: any[] = manifest.playlists;
        // Playlist fallback (rule 20): what this apply would put on the glass,
        // recorded where it is COMMITTED. Null = nothing ranked to record (an
        // emergency manifest, a legacy one).
        let fallbackPick: FallbackCommitted | null = null;
        if (ranked) {
          const open = manifest.playlists.filter((pl: any) => windowOpenNow(pl.schedule));
          const openReplace = open.filter((pl: any) => pl?.schedule?.mode !== 'append');
          // PLAYLIST FALLBACK (2026-11-13/14, playlistFallback.ts). The order
          // is still the server's (rule 7): the first window-open replace
          // playlist wins — unless this screen has PROVED it can show nothing
          // of it, in which case the next one in the same order takes the
          // screen. Never for an emergency manifest (the alert's own content)
          // and never with the kill switch on: those take the first choice
          // exactly as before. The set-aside ledger cannot move while any
          // alert state is up (every effect that moves it is gated), so a
          // normal manifest under or after an alert — the all-clear — resumes
          // what was on the glass before the alert, instead of putting the
          // broken first choice back for another two minutes of card.
          const emergencyManifest = manifest.isEmergency === true || !!em;
          const fallbackKeyOf = (pl: any): FallbackKey | null =>
            pl?.template ? null : { id: String(pl?.id ?? ''), sig: playlistSigOf(combinedItemsFromSources([pl])) };
          const pick = emergencyManifest || fallbackDisabledRef.current
            ? { winner: openReplace[0] ?? null, primary: openReplace[0] ?? null, fellBack: false, hasAlternative: false }
            : pickReplaceWinner<any>(openReplace, fallbackKeyOf, playlistFallbackRef.current, Date.now(),
              (key) => fallbackHopelessIn(manifest.playlists, key));
          const winner = pick.winner;
          const appends = open.filter((pl: any) => pl?.schedule?.mode === 'append' && !pl.template);
          // A board published "combined" has no rotation to join. Alone in its
          // window it is what was scheduled, so it takes the screen instead of
          // leaving it black (appendBoard.ts). An emergency manifest carries the
          // alert's own content and is picked exactly as before.
          const loneBoard = emergencyManifest ? null : loneAppendBoard(open, !!winner, combinedItemsFromSources(appends).length);
          templateWinner = winner?.template ? winner : loneBoard;
          mediaSources = winner && !winner.template ? [winner, ...appends] : appends;
          if (!emergencyManifest && winner) {
            const winnerKey = fallbackKeyOf(winner);
            fallbackPick = {
              firstChoiceId: pick.primary?.id != null ? String(pick.primary.id) : null,
              onGlassId: winner.id != null ? String(winner.id) : null,
              onGlassKey: winnerKey && winnerKey.id ? winnerKey : null,
              fellBack: pick.fellBack,
              hasAlternative: pick.hasAlternative,
            };
          }
          // Say it once per change — an operator must be able to find out why
          // a screen is on its second playlist. Keyed by the two playlist ids
          // AND the text, so a move between two backups that share a name is
          // still said; the episode does not repeat it (rule 20).
          const fallbackDecision = fallbackDecisionLog(pick.fellBack, pick.primary, winner);
          if (fallbackDecision.key !== fallbackLoggedRef.current) {
            fallbackLoggedRef.current = fallbackDecision.key;
            if (fallbackDecision.line) console.warn(fallbackDecision.line);
          }
        } else {
          templateWinner = manifest.playlists.find((pl: any) => pl.template) ?? null;
        }
        if (templateWinner) {
          // A cached normal template is not an all-clear, even when its
          // signature matches the live alert board. Retain the alert content
          // and its classification until an authoritative manifest clears it.
          if (cachedNormalWouldClearLiveAlert) return true;
          setNativeVideoDescriptor(null);
          emptyManifestStreakRef.current = 0; // real content applied (B-P2-10)
          // B-P2-9 (2026-08-30): a template takeover ignores append
          // playlists by design (a full-screen template has no item
          // rotation to append into) — but silently is how operators lose
          // an afternoon. Say it, once per selection change.
          if (ranked) {
            const droppedAppends = manifest.playlists.filter(
              (pl: any) => pl?.schedule?.mode === 'append' && pl !== templateWinner,
            ).length;
            if (droppedAppends > 0) {
              console.warn(
                `[Player] template takeover active — ${droppedAppends} append playlist(s) are not shown while a template wins this screen`,
              );
            }
          }
          const tplSig =
            'tpl:' + (templateWinner.template?.id || templateWinner.template?.name || '')
            + (templateWinner.contentRev ? `:${templateWinner.contentRev}` : '');
          playbackManifestRef.current = { m: manifest, fromCache };
          const isEmergencyContent = !!em;
          const systemEmergencyLayout = isEmergencyContent && templateWinner.id === 'DEFAULT_EMERGENCY';
          contentIsEmergencyRef.current = isEmergencyContent;
          if (tplSig !== currentPlaylistSigRef.current) {
            currentPlaylistSigRef.current = tplSig;
            setPlaylist({ name: templateWinner.template.name || 'Template Content', template: templateWinner.template, items: [], isEmergency: isEmergencyContent, systemEmergencyLayout });
            setCurrentIndex(0);
          } else {
            // The same template may be both the everyday and panic board.
            // A live all-clear/raise must change classification without a remount.
            setPlaylist((prev: any) => prev && (prev.isEmergency !== isEmergencyContent || prev.systemEmergencyLayout !== systemEmergencyLayout) ? { ...prev, isEmergency: isEmergencyContent, systemEmergencyLayout } : prev);
          }
          // Playlist fallback (rule 20): the board is on the glass now.
          fallbackCommittedRef.current = fallbackPick;
          // A template takeover applies at once; a media playlist deferred
          // for its download is no longer what the server wants on glass.
          pendingPlaylistCommitRef.current = null;
          return true;
        }
        const combinedItems: any[] = combinedItemsFromSources(mediaSources);
        if (combinedItems.length > 0) {
          emptyManifestStreakRef.current = 0; // real content applied (B-P2-10)
          // 2026-05-04 — operator (Goodview Chromium 95 install):
          // "saw image 2 for a second then flipped back to image 1
          // and got stuck". That's the manifest poll firing
          // setCurrentIndex(0) because the signature didn't match
          // even though the content WAS the same. Symptoms in the
          // wild: 1 ↔ 2 alternating every poll cycle.
          //
          // Root cause: the prior signature included `manifestKey`
          // which falls back to `${itemIndex}` only as a LAST resort,
          // but BEFORE that falls back to `stableManifestUrlKey()`
          // which strips signed-URL params. If the API returns the
          // SAME asset under a slightly different URL shape between
          // polls (e.g. supabase appends a `download` param one poll
          // and not the next), the URL-key mismatches → sig changes
          // → currentIndex resets.
          //
          // Fix #1: compute the signature using the ABSOLUTE most
          // stable identity available — just the asset_id (server-
          // side row id) + sequenceOrder. Both are guaranteed stable
          // across polls. Fall back to the index-only sig only when
          // both are missing (legacy manifests).
          //
          // Fix #2: even when the sig genuinely changes (operator
          // edited the playlist), DON'T reset currentIndex if the
          // new playlist is a SUPERSET / SHIFTED version of the old
          // one — clamp into the new bounds instead of resetting to
          // 0. Operators editing a playlist at runtime shouldn't see
          // every paired screen jolt back to slide 1.
          const newSig = playlistSigOf(combinedItems);
          const isEmergencyContent = manifest.isEmergency === true;
          if (newSig === currentPlaylistSigRef.current) {
            setNativeVideoDescriptor(committedNativeVideo(manifest.nativeVideo, combinedItems,
              isEmergencyContent || !!em || alertStaysOnGlass));
            playbackManifestRef.current = { m: manifest, fromCache };
            if (!fromCache && renderStateRef.current.rendering) cacheManifest(serverManifest, screenId, true);
            // Same content, but the emergency FLAG may have flipped (e.g. a
            // tenant whose everyday playlist doubles as its panic playlist).
            contentIsEmergencyRef.current = isEmergencyContent;
            // The readiness gate reads the flag off the playlist state (an
            // emergency playlist is exempt from the download hold).
            setPlaylist((prev: any) => (prev && prev.isEmergency !== isEmergencyContent ? { ...prev, isEmergency: isEmergencyContent } : prev));
            // The manifest is back on what is on glass — a deferred newer
            // playlist, if any, is no longer wanted.
            pendingPlaylistCommitRef.current = null;
            // Playlist fallback (rule 20): this very choice is what is on the glass.
            fallbackCommittedRef.current = fallbackPick;
            return true; // identical content — keep index + playlist as-is
          }
          const commit: PendingPlaylistCommit = {
            sig: newSig,
            manifest: { m: manifest, fromCache },
            name: manifest.playlists.length > 1 ? 'Scheduled Content (Combined)' : manifest.playlists[0].name || 'Scheduled Content',
            items: combinedItems,
            isEmergency: isEmergencyContent,
            fallback: fallbackPick,
            readiness: combinedItems.map((it: any) => ({
              id: String(it.id),
              large: isLargeMedia({ url: playbackUrlFor(it.asset.fileUrl, it.asset.mimeType), sizeBytes: it.asset.sizeBytes }),
              cacheKey: stableManifestUrlKey(playbackUrlFor(it.asset.fileUrl, it.asset.mimeType)),
            })),
          };
          // ── Readiness-gated playback (2026-09-26): keep the glass ────────
          // If NOTHING in the new playlist is ready (every file large and
          // still downloading) and regular content is on glass, that content
          // stays until one of the new files lands — the readiness effect
          // commits the deferred playlist then. An emergency playlist is
          // never deferred (rule 11), and emergency content on glass is never
          // kept in place of an all-clear's regular content.
          // ── Seamless file swap (2026-10-12, video guarantee) ─────────────
          // The server moved this screen to a video's 1080p copy (proven,
          // visible stutter) or back ("Try full quality again"): same items,
          // only a video file changes. Keep playing what is on glass until the
          // new file is on disk and verified, then swap at a natural boundary
          // (the readiness effect below). Never for an emergency, never when
          // an emergency is on glass.
          const swapIds = !isEmergencyContent && !contentIsEmergencyRef.current && currentPlaylistSigRef.current !== ''
            ? renditionSwapIds(Array.isArray(playlistRef.current?.items) ? playlistRef.current.items : null, combinedItems, stableManifestUrlKey)
            : null;
          if (swapIds) {
            const prev = pendingPlaylistCommitRef.current;
            commit.swap = { ids: swapIds, armed: prev?.sig === newSig && prev.swap ? prev.swap.armed : null };
            if (prev?.sig !== newSig) {
              console.log(`[Player] a new copy of ${swapIds.size} video(s) is coming — the current file keeps playing until it is downloaded, then switches at the end of the video`);
            }
            pendingPlaylistCommitRef.current = commit;
            setSwapEpoch((n) => n + 1);
            return true;
          }
          // Native-first: readiness of the NEW playlist's native-selected file
          // comes from the app's store (§6), and a native session the app is
          // presenting IS regular content on glass — a page that just booted
          // (reload, Resync, bundle apply, crash) must never treat "I just
          // booted" as "nothing is on glass" (§4.3).
          const commitReadiness = nativeFirstReadiness(
            committedNativeVideo(manifest.nativeVideo, combinedItems, isEmergencyContent || !!em || alertStaysOnGlass),
            cacheDriveRef.current, cachedMediaKeysRef.current,
          );
          const decision = decidePlaylistCommit({
            isEmergency: isEmergencyContent,
            anyReady: readyItemIds(commit.readiness, commitReadiness.cacheDrive, commitReadiness.onDisk).size > 0,
            regularContentOnGlass: (currentPlaylistSigRef.current !== '' && !contentIsEmergencyRef.current) ||
              (!holdNow && !!nativeFirstFaceRef.current?.presenting()),
          });
          if (decision === 'defer') {
            if (pendingPlaylistCommitRef.current?.sig !== newSig) {
              console.log('[Player] new content is still downloading — keeping the current content on glass until a file is ready');
            }
            pendingPlaylistCommitRef.current = commit;
            // Native-first (§4.3): what the app presents stays, attended by
            // this document's lease, until the new file is verified.
            if (!holdNow) adoptPresentingNative();
            return true;
          }
          pendingPlaylistCommitRef.current = null;
          // The current manifest decides immediate all-clear; React's alert
          // ref still holds the preceding render until its effect runs.
          // 2026-11-27 — only a hold that takes content OFF the glass withholds
          // the native descriptor. A granted banner posture does not: content
          // plays under the banner, and a playlist committed there with no
          // descriptor mounted the web video, then went native on the next
          // manifest (nativeMediaCommit.ts `commitUnderTakeover`). The hold
          // itself was raised above, with this same posture, and is untouched.
          commitMediaPlaylist(commit,
            commitUnderTakeover({ held: holdNow, bannerOnly: bannerHoldFor(!!em), bannerRefused: displayEmergencyBannerRefused() })
            || cachedNormalWouldClearLiveAlert);
          return true;
        }
      }
      // Empty manifest: a deferred playlist would now be content the server
      // no longer schedules — drop it with everything else below.
      pendingPlaylistCommitRef.current = null;
      // Empty manifest path — only bother resetting state if we weren't
      // already in the empty state. Prevents the same-signature loop
      // above from missing this case.
      if (currentPlaylistSigRef.current !== '') {
        // LIFE-SAFETY (2026-07-31): emergency content is NEVER retainable by
        // the blip defense. If the content on glass came from an emergency
        // manifest and the server now says non-emergency + empty, that IS
        // the all-clear on a tenant with no regular content — clear NOW.
        // (Verified live: the streak gate was keeping the lockdown playlist
        // on a real kiosk indefinitely after all-clear.)
        if (contentIsEmergencyRef.current && manifest.isEmergency !== true) {
          console.log('[Player] all-clear with no scheduled content — dropping emergency playlist immediately');
          emptyManifestStreakRef.current = 0;
          currentPlaylistSigRef.current = '';
          contentIsEmergencyRef.current = false;
          setPlaylist(null);
          setCurrentIndex(0);
          setManifestPlaylists([]);
          if (!fromCache) cacheManifest(serverManifest, screenId, true);
          return true;
        }
        // 2026-05-13 — REQUIRE_EMPTY_STREAK gate. See
        // emptyManifestStreakRef declaration up top for full rationale.
        // Don't blank a playing screen on a single empty response;
        // wait for the admin's intent to be unambiguous.
        emptyManifestStreakRef.current += 1;
        const REQUIRE_EMPTY_STREAK = 3;
        if (emptyManifestStreakRef.current < REQUIRE_EMPTY_STREAK) {
          console.log(
            `[Player] empty manifest (streak ${emptyManifestStreakRef.current}/${REQUIRE_EMPTY_STREAK}) — keeping current playlist live`,
          );
          // Don't clear setManifestPlaylists either — the Stopped splash
          // info panel should still reflect what's actually rolling.
          return true;
        }
        console.log(
          `[Player] ${emptyManifestStreakRef.current} consecutive empty manifests — clearing playlist`,
        );
        emptyManifestStreakRef.current = 0;
        currentPlaylistSigRef.current = '';
        contentIsEmergencyRef.current = false;
        setNativeVideoDescriptor(null);
        setPlaylist(null);
        setCurrentIndex(0);
      }
      if (!fromCache && currentPlaylistSigRef.current === '') cacheManifest(serverManifest, screenId, true);
      // Clear the operator-facing summary too — "no playlist loaded"
      // is what the Stopped splash should render.
      setManifestPlaylists([]);
      return true;
    };

    try {
      const saved = offlineBootRef.current;
      if (saved?.screenId === screenId) {
        offlineBootRef.current = null;
        applyManifest(saved.m, true);
        setPhase('playing');
      }
      const access_token = await resolveAuthToken();
      if (identityRetired()) return;

      // LIFE-SAFETY (2026-07-31 stuck-lockdown incident): while an emergency
      // is DISPLAYED, every poll must come back as a FULL 200 from the
      // origin — no 304s, no intermediary caches. A stale Android WebView
      // HTTP cache or school proxy re-serving the emergency manifest after
      // all-clear left a real kiosk stuck on lockdown until manual resync
      // (server had cleared 13s after trigger; the device never saw it).
      // The `_eb` buster gives every emergency-mode poll a unique URL (no
      // URL-keyed cache can answer it) and If-None-Match is dropped so the
      // clear can never hide behind a 304. Normal (non-emergency) polls keep
      // the ETag/304 efficiency path untouched.
      // E-P0-01: a pending (signed, unconfirmed) OVERRIDE forces the same
      // cache-hostile fetch shape as a displayed emergency — the commit we
      // are chasing must not be able to hide behind a 304 or a proxy.
      const emergencyDisplayed =
        !!activeEmergencyRef.current || !!pendingOverrideConfirmRef.current;
      // 1. Try to fetch the specific device manifest (what it is officially scheduled to play)
      //
      // Bounded (2026-08-30 deep audit D-1): this await sits INSIDE the
      // single-flight manifest gate. Unbounded, one stalled socket froze
      // every reconcile trigger — including the 5–10 s emergency poll —
      // for the life of the page. 20 s guarantees the gate frees and the
      // next poll runs; the catch below already handles the AbortError as
      // an ordinary fetch failure (cached-content fallback, backoff, counters).
      // B-P0-1: a crossed window edge invalidates the 304 identity — the
      // payload is unchanged but what should be ON GLASS is not.
      if (lastAppliedManifestRef.current && manifestEtagRef.current) {
        const nowSig = windowSignature(lastAppliedManifestRef.current.playlists, new Date(), screenTimeZoneRef.current);
        if (nowSig !== appliedWindowSigRef.current) {
          console.log('[Player] schedule window edge crossed — forcing a full manifest refetch');
          manifestEtagRef.current = null;
        }
      }
      const manifestCtl = typeof AbortController === 'function' ? new AbortController() : undefined;
      manifestFetchAbortRef.current = manifestCtl ?? null;
      const { res: manifestRes, json: manifestBody } = await requestControlPlane(
        `${getApiRoot()}/api/v1/screens/${screenId}/manifest${emergencyDisplayed ? `?_eb=${Date.now()}` : ''}`,
        {
          headers: {
            'Authorization': `Bearer ${access_token}`,
            // Conditional poll (efficiency #2): server 304s when the payload
            // hash (everything except generatedAt) is unchanged.
            ...(!emergencyDisplayed && manifestEtagRef.current ? { 'If-None-Match': manifestEtagRef.current } : {}),
          },
          cache: 'no-store',
        },
        20_000,
        manifestCtl,
      );
      if (identityRetired()) return;

      // 304 — nothing changed since the ETag'd manifest we already applied.
      // Same success bookkeeping as a 200, minus the re-apply.
      if (manifestRes.status === 304) {
        fetchFailCountRef.current = 0;
        fetchFailStreakStartedAtRef.current = null;
        lastManifestOkAtRef.current = Date.now();
        setConnectivity({ kind: 'connected' });
        if (tickToastRef.current) {
          clearInterval(tickToastRef.current);
          tickToastRef.current = null;
        }
        setLastSync(new Date().toLocaleTimeString());
        // 2026-07-31 stuck-content root cause (verified via Railway HTTP
        // logs on a real kiosk): a 304 re-CONFIRMS the last applied
        // manifest. When that manifest was EMPTY and the blip defense is
        // holding old content (streak > 0), this early return used to
        // freeze the streak below its threshold FOREVER — an ETag-stable
        // empty manifest 304s on every poll, so a disabled template (or
        // worse, the post-all-clear emergency playlist) stayed on glass
        // until a manual resync. A 304 is the strongest possible "the
        // empty manifest is still the truth" signal — count it.
        if (emptyManifestStreakRef.current > 0 && currentPlaylistSigRef.current !== '') {
          emptyManifestStreakRef.current += 1;
          if (emptyManifestStreakRef.current >= 3) {
            console.log(
              `[Player] ${emptyManifestStreakRef.current} consecutive empty confirmations (incl. 304s) — clearing playlist`,
            );
            emptyManifestStreakRef.current = 0;
            currentPlaylistSigRef.current = '';
            contentIsEmergencyRef.current = false;
            setPlaylist(null);
            setCurrentIndex(0);
            setManifestPlaylists([]);
            if (lastAppliedManifestRef.current) cacheManifest(lastAppliedManifestRef.current, screenId, true);
          } else {
            console.log(
              `[Player] empty manifest re-confirmed by 304 (streak ${emptyManifestStreakRef.current}/3)`,
            );
          }
        }
        // 2026-10-23 (launch QA B3b) — a LIVE 304 re-confirms the applied
        // manifest, so re-evaluate the display hold exactly as the 200 path
        // does: the manifest's own alert is unchanged (activeEmergencyRef —
        // this never clears an override, F8 / rule 11), and the pushed /
        // polled / pending-override inputs are live. When none of them holds,
        // release — otherwise a pushed broadcast that ended left the red
        // transition surface up until the next unrelated 200 (~70 s in QA).
        // Still server-driven (a 304 is the server speaking), never from a
        // cached read: `emergencyHold.ts` rule 1 holds.
        {
          const holdNow =
            !!activeEmergencyRef.current ||
            !!pushedEmergencyMessageRef.current ||
            polledEmergencyHeldRef.current ||
            !!pendingOverrideConfirmRef.current;
          // A live 304 is the server speaking: it may also say the takeover
          // ended (emergencyHold.ts), under the applied manifest's kill switch.
          liveManifestHold(true, bannerRestoreAllowed(lastAppliedManifestRef.current), () => signalDisplayEmergencyHold(holdNow, holdNow, bannerHoldFor(!!activeEmergencyRef.current)));
        }
        // FLT-09 (2026-11-21) — a durable REFRESH_WEB that waited for an alert
        // to leave the glass runs on the first live answer after it. A 304
        // re-confirms the applied manifest, so the command it carried is
        // still the server's (it is not acknowledged while it waits); an
        // acknowledged or absent one makes this a no-op.
        if (lastAppliedManifestRef.current) runDurableRefreshNow(lastAppliedManifestRef.current);
        return;
      }

      // ── 401 → the credential is dead. RECOVER, don't wish. ──────────────
      //
      // 2026-08-30 (reliability program W1-3) — this branch used to clear a
      // preview-only admin-token cache, DECREMENT the failure counter, and
      // throw "will retry" on the theory that "a token will be re-minted on
      // the next call". Nothing ever re-minted anything: registration only
      // ran at boot, so once a (typically 1-hour, post-downgrade) device
      // token expired, every poll 401'd forever — and because the decrement
      // canceled the catch-block's increment, the ≥10-failure native-reload
      // escape hatch was MATHEMATICALLY unreachable. That is the exact
      // deadlock that kept G43 "ONLINE" and content-dead for 37 hours.
      //
      // Now: one controlled re-register (single-flighted, 60 s cooldown —
      // see attemptCredentialRecovery). On success the very next retry uses
      // the fresh credential; if the server says re-pair is required we keep
      // last-known-good content playing and say so honestly. Either way the
      // 401 COUNTS as a failure — sustained auth death must stay visible and
      // must be able to escalate; a successful recovery resets the counter
      // on the next 2xx/304 like any other outage.
      if (manifestRes.status === 401) {
        cachedAuthTokenRef.current = null;
        const outcome = await attemptCredentialRecovery('manifest-401');
        throw new Error(
          outcome === 'renewed'
            ? 'Auth expired — credential renewed, retrying'
            : outcome === 'repair-required'
              ? 'Credential unproven — needs verifying (content continues from last sync)'
              : `Auth expired — recovery ${outcome}`,
        );
      }

      if (manifestRes.ok) {
        const manifest = manifestBody;
        // A 200 with an empty/unparseable body is a FAILURE, not an empty
        // manifest (matches the old res.json() throw behavior). Checked
        // BEFORE the ETag store — recording an etag for a body we never
        // applied would let the next poll 304 against content this page
        // has never shown.
        if (!manifest) throw new Error('Manifest 200 with empty body');
        // Replace-or-clear, never keep: a 200 without an ETag (the emergency
        // branch) must drop the stale one or the next normal poll could 304.
        manifestEtagRef.current = manifestRes.headers.get('etag');
        cacheManifest(manifest, screenId); // received; playable snapshot is separate
        fetchFailCountRef.current = 0; // reset on success
        fetchFailStreakStartedAtRef.current = null;
        lastManifestOkAtRef.current = Date.now();
        // Clear connectivity toast — we're back online.
        setConnectivity({ kind: 'connected' });
        if (tickToastRef.current) {
          clearInterval(tickToastRef.current);
          tickToastRef.current = null;
        }
        applyManifest(manifest);
        // Native-first (§3.5): a nudge that the page applied a new manifest —
        // the app re-reads its OWN authenticated sources only if its tag
        // differs. Identity of the response only (its ETag), never a URL; sent
        // AFTER the apply (the emergency step ran first); once per distinct
        // tag; only to an app that advertised v4.
        {
          const tag = nativeManifestTag(manifestEtagRef.current);
          if (tag) nativeFirstFaceRef.current?.sync(tag, lastEmergencySetHashRef.current || null);
          // .64 can learn enrolment from the store's own authenticated read.
          // Waiting for protocol 4 before nudging that read stranded a face
          // which booted on images. Keep cached/loaded video on its current
          // path: discovery must not take a working video away to download it.
          const url = manifest.nativeVideo?.asset?.url;
          if (tag && typeof url === 'string') {
            const key = stableManifestUrlKey(playbackUrlFor(url, 'video/mp4'));
            const available = cachedMediaKeysRef.current.has(key) || Array.from(document.querySelectorAll('video')).some(video =>
              video.readyState >= 2 && stableManifestUrlKey(video.currentSrc || video.src) === key);
            nativeFirstFaceRef.current?.discoverStore(tag, nativeStoreDiscoveryAllowed({
              manifest, screenId, userAgent: navigator.userAgent,
              holdRaised: displayEmergencyPlaybackHeld(), mediaAlreadyAvailable: available,
            }));
          }
        }
        // ── E-P0-01: OVERRIDE confirmation-window bookkeeping ────────────
        if (pendingOverrideConfirmRef.current) {
          if (manifest.isEmergency === true) {
            if (pendingOverrideTimerRef.current) { clearTimeout(pendingOverrideTimerRef.current); pendingOverrideTimerRef.current = null; }
            const waited = Date.now() - pendingOverrideConfirmRef.current.firstAt;
            pendingOverrideConfirmRef.current = null;
            console.log(`[Player] OVERRIDE confirmed by committed manifest after ${waited}ms`);
          } else {
            const w = pendingOverrideConfirmRef.current;
            if (Date.now() - w.firstAt > 30_000) {
              pendingOverrideConfirmRef.current = null;
              if (pendingOverrideTimerRef.current) { clearTimeout(pendingOverrideTimerRef.current); pendingOverrideTimerRef.current = null; }
              console.error(
                '[Player] SIGNED OVERRIDE NEVER CONFIRMED: the server manifest still shows no emergency 30s after a signed trigger broadcast. ' +
                'Either the trigger transaction FAILED after fan-out or replica lag exceeded the window. NO ALERT IS PAINTED on this screen. ' +
                'Releasing the provisional hold; routine polling continues.',
              );
              // 2026-10-26 — the alert raised from that signed push / rev body
              // was provisional on exactly this window, which is now closed by
              // THIS live manifest: drop it, and re-evaluate the hold the way
              // the apply above would have without the window (still the
              // manifest handler releasing, on a live read — emergencyHold.ts
              // rule 1).
              if (activeEmergencyRef.current?.provisional === true) {
                setActiveEmergency(null);
                activeEmergencyRef.current = null;
                cacheEmergency(null);
                const stillHeld = !!pushedEmergencyMessageRef.current || polledEmergencyHeldRef.current;
                liveManifestHold(true, bannerRestoreAllowed(manifest), () => signalDisplayEmergencyHold(stillHeld, stillHeld, bannerHoldFor(false)));
                // A staged board raised for that alert was kept through the
                // window by the board interlock; re-apply the live manifest
                // now that nothing holds it, so the content follows the alert.
                if (contentIsEmergencyRef.current) setTimeout(() => fetchContent(), 0);
              }
            } else {
              // Chase the commit on a rapid ladder (~2.5/5/10/20s) instead
              // of waiting for the routine poll.
              w.tries += 1;
              const delay = Math.min(2_500 * 2 ** (w.tries - 1), 20_000);
              if (pendingOverrideTimerRef.current) clearTimeout(pendingOverrideTimerRef.current);
              pendingOverrideTimerRef.current = setTimeout(() => {
                pendingOverrideTimerRef.current = null;
                if (pendingOverrideConfirmRef.current) fetchContent();
              }, delay);
              console.warn(`[Player] OVERRIDE not yet in the manifest (commit race) — re-checking in ${delay}ms (attempt ${w.tries})`);
            }
          }
        }
        // B-P0-1: remember what was applied and under which window verdict,
        // so the next polls can detect an edge and bust the 304 identity.
        lastAppliedManifestRef.current = manifest;
        appliedWindowSigRef.current = windowSignature(manifest?.playlists, new Date(), screenTimeZoneRef.current);
        // Durable REFRESH_WEB — live manifests only (a disk-cached command
        // value is either already acked or pointless offline). Runs AFTER the
        // apply above, so the alert it waits for (FLT-09) is this manifest's.
        runDurableRefreshNow(manifest);
        // "Show code on screen" (restoreCodeRequest.ts) — live manifests only.
        setRestoreCodeRequest((prev) => foldRestoreCodeRequest(prev, manifest, performance.now(), () => window.localStorage));
        // Screen diagnostics (2026-11-08, screenDiagnostics.ts): an open self-test
        // rides the manifest too; fire-and-forget, never touches playback.
        onLiveManifestApplied(manifest, { apiRoot: getApiRoot(), token: getDeviceToken(), screenId });
        setPhase('playing');
        setLastSync(new Date().toLocaleTimeString());
        return;
      }

      // Non-OK and not 401 — fall through to catch.
      throw new Error(`Manifest fetch failed: HTTP ${manifestRes.status}`);
    } catch (e: any) {
      if (identityRetired()) return;
      fetchFailCountRef.current += 1;
      if (fetchFailStreakStartedAtRef.current === null) {
        fetchFailStreakStartedAtRef.current = Date.now();
      }
      console.warn(`[Player] fetchContent failed (#${fetchFailCountRef.current}):`, e?.message || e);

      // Try cached manifest so we keep playing during outages.
      const cached = readCachedManifest();
      if (cached?.m && cached.screenId === screenId) {
        const ageMin = Math.round((Date.now() - cached.at) / 60000);
        console.warn(`[Player] Falling back to cached manifest (${ageMin}m old)`);
        // fromCache=true — this payload came off disk, so it may not release
        // an emergency hold (see the interlock block in applyManifest).
        applyManifest(cached.m, true);
        setPhase('playing');
        setError(`Offline — showing last sync (${ageMin}m ago)`);
      } else if (screenId && usbOverlayActive(usbStateRef.current) && usbStateRef.current.pkg) {
        // Never synced a manifest, but a USB stick brought a playlist: play it.
        // fromCache=true — this can never release an alert (F8 interlock).
        applyManifest(usbOnlyManifest(usbStateRef.current.pkg, screenId), true);
        setPhase('playing');
        setError('Offline — playing the USB playlist');
      } else {
        // Never-give-up: keep the current playlist on screen and show a
        // subtle 'reconnecting' banner, but do NOT flip to the 'offline'
        // phase which freezes playback. A kiosk must keep showing
        // content even across day-long WiFi outages — the user ask was
        // 'never breaks'. Only go offline if we have nothing at all to
        // render (no cache, no current playlist).
        // Show the floating connectivity toast either way. NEVER flip
        // to the legacy `phase === 'offline'` blocking screen — that
        // wipes the splash AND has a broken retry loop. The toast
        // overlays whatever phase is current (splash or content) and
        // surfaces retry status without blanking the screen.
        const reason = playlistRef.current
          ? `Reconnecting… (${fetchFailCountRef.current})`
          : (e?.message || 'Network error — retrying');
        setError(reason);
        const retryDelayPreview = backoffMs(fetchFailCountRef.current, 1500, 30_000);
        setConnectivity({
          kind: 'reconnecting',
          reason,
          nextRetryAt: Date.now() + retryDelayPreview,
          attempt: fetchFailCountRef.current,
        });
        if (tickToastRef.current) clearInterval(tickToastRef.current);
        const targetAt = Date.now() + retryDelayPreview;
        tickToastRef.current = setInterval(() => {
          setConnectivity((c) => (c.kind === 'reconnecting' ? { ...c } : c));
          if (Date.now() >= targetAt && tickToastRef.current) {
            clearInterval(tickToastRef.current);
            tickToastRef.current = null;
          }
        }, 1000);
      }

      // Self-heal escalation — capped retry, never gives up.
      // Sprint 11 Phase B3 — loosened the nativeReload trigger.
      //
      // Previously: any 5+ consecutive failures fired nativeReload(),
      // then re-fired every 5 thereafter. Every Vercel + Railway
      // deploy easily produces 5 failed manifest fetches in 30s (the
      // new container takes a few seconds to come up and serve
      // healthy responses). Result: kiosks visibly hard-reloaded
      // during every deploy, which the operator saw as random
      // refresh storms.
      //
      // New gate (ALL must be true):
      //   1. fail count >= 10 (was 5) — needs sustained failure,
      //      not a brief blip
      //   2. >= 60 s elapsed since the FIRST failure in this streak
      //      — proves the failure is real, not a deploy-window hiccup
      //   3. >= 5 min since the LAST nativeReload — prevents
      //      back-to-back reload loops when the WebView restart
      //      hasn't even finished
      //   4. running inside Android WebView (the bridge needs to
      //      exist; plain browser players don't have a native
      //      reload mechanism worth invoking)
      const retryDelay = backoffMs(fetchFailCountRef.current, 1500, 30_000);
      const streakAgeMs = fetchFailStreakStartedAtRef.current
        ? Date.now() - fetchFailStreakStartedAtRef.current
        : 0;
      const sinceLastReloadMs = Date.now() - lastNativeReloadAtRef.current;
      const SUSTAINED_MS = 60_000;
      const RELOAD_COOLDOWN_MS = 5 * 60_000;
      // 2026-05-13 — operator rule: "once content is live, it stays
      // live...even if the damn internet drops." Don't reload the
      // WebView if we're currently playing content — that flashes
      // back to splash and replays from item 0, which the operator
      // flagged as the most-jarring failure mode. The reconnecting
      // toast above already covers the "is something wrong?" affordance
      // without blanking the screen. The fetch will keep retrying in
      // the background; when the network recovers, the new manifest
      // applies cleanly at the next item boundary.
      const playingNow = phaseRef.current === 'playing';
      if (
        !playingNow &&
        fetchFailCountRef.current >= 10 &&
        streakAgeMs >= SUSTAINED_MS &&
        sinceLastReloadMs >= RELOAD_COOLDOWN_MS &&
        isAndroidWebView()
      ) {
        console.warn(
          `[Player] ${fetchFailCountRef.current} sustained failures over ${Math.round(streakAgeMs / 1000)}s — asking native shell to reload`,
        );
        lastNativeReloadAtRef.current = Date.now();
        nativeReload();
      }
      // Schedule another attempt ONLY when we're not already playing.
      // During playback, the reconnect happens silently via the
      // fetchContent retry queue without flipping the visible phase, so
      // the current content keeps rolling.
      //
      // ⚠️ DEEP-AUDIT F3 (2026-08-30) — THE PERMANENTLY-DEAF FRESH SCREEN.
      // This branch used to retry via `setPhase('connecting')` alone. When
      // the phase already WAS 'connecting' (a fresh install / post-re-pair
      // screen whose FIRST fetch failed), that is a same-value setState:
      // React bails, the connecting-effect's deps never change, and no
      // second fetch EVER happens — while WS/SSE/HTTP-fallback/emergency
      // polling are all gated on phase==='playing' and the ≥10-failure
      // native-reload hatch sits frozen at 1 failure. One bad first fetch
      // = a screen that is deaf to everything, forever, while the
      // dashboard shows it ONLINE. (The shape of the 2026-08-24
      // two-fresh-boxes field incident.) The retry now drives
      // fetchContent() DIRECTLY; the setPhase stays for the splash states
      // where the phase genuinely differs.
      if (!playingNow) {
        setTimeout(() => {
          if (phaseRef.current === 'playing') return; // recovered meanwhile
          setPhase('connecting'); // no-op when already there — that's fine
          fetchContent();         // THE retry — never gated on a state edge
        }, Math.max(2_000, retryDelay));
      } else {
        // Background-retry the fetch without phase change. Same
        // delay; just call fetchContent() directly when it fires.
        setTimeout(() => {
          if (phaseRef.current === 'playing') fetchContent();
        }, Math.max(2_000, retryDelay));
      }
    }
  }, [screenId]);

  // The public reconcile entry point: at most ONE fetchContentInner in
  // flight; triggers that land mid-flight coalesce into exactly one
  // follow-up run (see manifestGate.ts).
  const fetchContent = useCallback(
    () => manifestGateRef.current.run(fetchContentInner),
    [fetchContentInner],
  );

  // USB stick package (usbPackage.ts). Only an APK answers USB_PACKAGE_PATH,
  // so a browser never asks (no wasted request). Read at boot and whenever the
  // APK says it imported a stick; a NEW package forces one full manifest (no
  // 304) so the overlay applies through the ordinary, gated reconcile.
  const loadUsbPackage = useCallback(async () => {
    if (!hasNativeBridge()) return;
    try {
      const res = await fetch(USB_PACKAGE_PATH, { cache: 'no-store' });
      const pkg = res.ok ? parseUsbPackage(await res.json(), parseImportedAt(res.headers.get(USB_IMPORTED_AT_HEADER))) : null;
      const prev = usbStateRef.current;
      const prevMemo = prev.memo ?? readUsbMemo(window.localStorage);
      const next = adoptUsbPackage({ ...prev, memo: prevMemo }, pkg);
      usbStateRef.current = next;
      if (pkg) writeUsbMemo(window.localStorage, next.memo);
      // A new package — or the same one a person brought in again (a new
      // import time revives a retired stick: usbPackage.ts adoptUsbPackage).
      const broughtInAgain = !!prevMemo && prevMemo.retired && next.memo?.retired === false;
      if (pkg && usbOverlayActive(next) && (prev.pkg?.bundleVersion !== pkg.bundleVersion || broughtInAgain)) {
        console.warn(`[Player] USB playlist ${pkg.bundleVersion} ready — applying`);
        manifestEtagRef.current = null;
        void fetchContent();
      }
    } catch { /* no stick content: nothing changes */ }
  }, [fetchContent]);
  useEffect(() => {
    void loadUsbPackage();
    const onImported = () => { void loadUsbPackage(); };
    window.addEventListener(USB_IMPORTED_EVENT, onImported);
    return () => window.removeEventListener(USB_IMPORTED_EVENT, onImported);
  }, [loadUsbPackage]);
  // 2026-10-26 — "Import from USB" in the Back menu (APK ≥ 1.1.55). The APK
  // reads the drive and its USB card says what it found (and owns the remote
  // while it is up; Back from it returns to this menu). When that import
  // lands, the person asked for it to PLAY: close the menu so it does, instead
  // of leaving it paused behind the menu they started from.
  const usbMenuImportAtRef = useRef(0);
  useEffect(() => {
    const onImported = () => {
      const at = usbMenuImportAtRef.current;
      if (!at || Date.now() - at > 10 * 60_000) return;
      usbMenuImportAtRef.current = 0;
      setPlaybackStopped(false);
      setExitUnavailable(false);
    };
    window.addEventListener(USB_IMPORTED_EVENT, onImported);
    return () => window.removeEventListener(USB_IMPORTED_EVENT, onImported);
  }, []);
  const importFromUsb = () => {
    usbMenuImportAtRef.current = Date.now();
    nativeFire('importFromUsb');
  };

  // Emergency preempt lane (deep-audit F2): abort any in-flight NORMAL
  // manifest request so the gate's coalesced follow-up — which will fetch
  // the emergency (or all-clear) truth — runs NOW instead of after the
  // stalled request's full deadline. Only OVERRIDE / ALL_CLEAR use this;
  // routine SYNC keeps plain coalescing.
  const preemptReconcile = useCallback(() => {
    try { manifestFetchAbortRef.current?.abort(); } catch { /* swallow */ }
    return fetchContent();
  }, [fetchContent]);

  // A signed life-safety push refused as "stale" used to trigger nothing: on
  // a box whose wall clock stepped after sign-in (first NTP sync, a manual
  // fix) every OVERRIDE and broadcast waited for the next poll. The refused
  // frame is still never applied. Instead the authenticated manifest is asked
  // (the server of record decides), and the clock offset is measured again
  // from the API's own clock so the next push is judged against real time.
  // Both are rate-limited in `staleDropRecovery.ts`; a failure of either
  // leaves the player exactly where it was (frame dropped, polls catch up).
  const staleDropStateRef = useRef(createStaleDropState());
  const recoverFromStaleDrop = useCallback((transport: 'WS' | 'SSE') => {
    try {
      const plan = planStaleDropRecovery(staleDropStateRef.current, performance.now(), Date.now());
      if (plan.reconcile !== 'none') {
        console.warn(`[Player ${transport}] stale drop: asking the manifest (${plan.reconcile})`);
        void Promise.resolve(plan.reconcile === 'preempt' ? preemptReconcile() : fetchContent()).catch(() => { /* fetchContent reports its own failures */ });
      }
      if (plan.relearn) {
        void relearnServerClockOffset({ apiRoot: getApiRoot() }).then((offset) => {
          if (offset === null) return;
          const previous = serverClockOffsetRef.current;
          serverClockOffsetRef.current = offset;
          noteServerClockMeasured(offset);
          if (Math.abs(offset - previous) > 5_000) {
            console.warn(`[Player ${transport}] server clock offset re-learned after a stale drop: ${previous} ms -> ${offset} ms`);
          }
        });
      }
    } catch { /* recovery is best-effort; the polls remain the backstop */ }
  }, [preemptReconcile, fetchContent]);

  // F2b — STABLE identity for the EmergencyOverlay hint. An inline arrow
  // at the mount site re-created the prop every render, and the overlay's
  // poll effect (which lists it as a dep) tore down + re-armed its
  // interval each time — poll churn on every parent render.
  const onPolledEmergencyActiveChange = useCallback((active: boolean, takeover = true) => {
    // 2026-10-23 (B3): `takeover` says whether the polled message is a
    // full-screen one; it may flip (banner → CRITICAL) while `active` stays.
    polledEmergencyTakeoverRef.current = active && takeover;
    setPolledEmergencyTakeover(active && takeover);
    if (active) signalDisplayEmergencyHold(true, false, !takeover && !activeEmergencyRef.current && !pendingOverrideConfirmRef.current);
    if (polledEmergencyHeldRef.current === active) return;
    polledEmergencyHeldRef.current = active;
    setPolledEmergencyHeld(active);
    // Two empty overlay polls still do not release the device hold. Ask the
    // authenticated manifest to confirm clear through its existing lane.
    if (!active) preemptReconcile();
  }, [preemptReconcile]);

  // EMG-04 — what the overlay's own poll is showing (stable identity: the
  // overlay lists it as an effect dependency). Read when the first push lands.
  const onPolledEmergencyMessageChange = useCallback((message: EmergencyMessageView | null) => {
    polledMessageRef.current = message;
  }, []);

  // 2026-10-23 (launch QA B3b) — the same confirm-through-the-manifest for a
  // PUSHED message that ends (ALL_CLEAR_MESSAGE, the stranded-message
  // reconcile, expiry). The hold it raised is released on exactly one path —
  // the manifest handler (`emergencyHold.ts`, rule 1) — and nothing used to
  // ask for a manifest when the message went away, so the red transition
  // surface outlived the alert as a bare "EMERGENCY" until the next unrelated
  // manifest fetch (~70 s in QA). Asking the server now ends it in one
  // round trip; a 304 re-evaluates the hold too (see the 304 branch).
  const pushedEmergencyWasShownRef = useRef(false);
  useEffect(() => {
    if (pushedEmergencyMessage) {
      pushedEmergencyWasShownRef.current = true;
      return;
    }
    if (!pushedEmergencyWasShownRef.current) return;
    pushedEmergencyWasShownRef.current = false;
    preemptReconcile();
  }, [pushedEmergencyMessage, preemptReconcile]);

  const onTenantEmergencyHint = useCallback(() => {
    if (activeEmergencyRef.current) return; // already on glass
    console.warn('[Player] emergency-messages poll reports an active tenant emergency with no overlay — forcing manifest reconcile (F2b backstop)');
    preemptReconcile();
  }, [preemptReconcile]);

  useEffect(() => {
    if (phase === 'connecting') fetchContent();
  }, [phase, fetchContent]);

  // ─── THE ONE ROUTINE REPORT (phase-independent) ───────────────────────
  //
  // 2026-09-02, efficiency program P0-1. This effect replaces FIVE separate
  // routine timers — a 30 s always-on status GET, a SECOND 45 s status GET
  // inside the WS effect, a 30 s cache-status POST, a 30 s render-proof
  // POST, and (in cadence) the version poll — with ONE
  // `POST /screens/:id/telemetry` per minute. The 2026-09-02 audit measured
  // ~93 % of live production API traffic as exactly this class of player
  // maintenance, on a `screens` table that had taken ~3.6 M row updates.
  //
  // It keeps every behaviour the loops it replaces were built for:
  //
  //   • PHASE-INDEPENDENT, FOREVER. Fires from the moment we have an
  //     identity and never stops — including during 'offline' recovery. The
  //     pre-2026 heartbeat only ran in 'playing', which is how a player
  //     stuck in 'connecting' showed OFFLINE while being perfectly
  //     reachable. "Never give up, never show false offline."
  //   • THE OTA POLLING FALLBACK. The response carries `ota` and
  //     `forceUpdatePending`, and it is still fed to `handleHeartbeatOta`,
  //     so an operator's update push that missed the WebSocket is still
  //     picked up within one tick.
  //   • RENDER PROOF STAYS EVIDENCE. `takeRenderProof` returns null unless
  //     the rAF paint counter actually advanced, so this POST landing can
  //     never stand in for a painted frame (player rule 5). The counters
  //     are committed only after the server ACCEPTS the report, so a proof
  //     lost to a network failure is re-offered rather than swallowed.
  //   • A 401 IS A REAL FAILURE (player rule 2). It feeds the single-flight
  //     credential recovery — and then falls back to the legacy
  //     unauthenticated status GET for THIS tick only, so a screen whose
  //     credential has died still reports liveness and still receives an
  //     OTA push. Losing that would turn "reachable, needs re-pairing" into
  //     a bare "OFFLINE", which is less information, not more.
  //
  // Preview mode: skipped entirely — a browser tab opened via the
  // dashboard's "Open Screen in Browser" button must NEVER write lastPingAt
  // (or a render proof) on the real device's row.
  // `telemetryLastPostAtRef` is declared far above, beside the native
  // heartbeat that reads it (a mount-once closure needs the const to exist
  // first). This effect is its only writer.
  const telemetryTickRef = useRef<(() => void) | null>(null);
  // False once the API refused a report that carried the download snapshot
  // (an API from before it existed) — see `downloadReportRefused`. For the
  // rest of this page's life the snapshot is simply not sent.
  const downloadReportAllowedRef = useRef(true);
  // Native-first `cache.source` (design §6): same session-long self-heal.
  const cacheSourceAllowedRef = useRef(true);
  // Same rule for the loop-boundary block (2026-09-29), but TIME-LIMITED: after
  // the API 400'd a report that carried it (an API half of a rollout not landed
  // yet) the block is held back for LOOP_REPORT_RETRY_MS, then tried again.
  const loopReportBlockedUntilRef = useRef(0);
  // Per-file playback evidence (2026-10-11): the evidence keys on `video`, and
  // the WebView's declared decode capability. Both held back for
  // LOOP_REPORT_RETRY_MS after an older API refused them; the capability is
  // sent until one report carrying it is accepted, then never again this boot.
  const videoExtrasBlockedUntilRef = useRef(0);
  const mediaCapsRef = useRef<TelemetryMediaCaps | null>(null);
  const mediaCapsSentRef = useRef(false);
  const mediaCapsBlockedUntilRef = useRef(0);
  // Soft BLANK report (2026-11-02): held back for LOOP_REPORT_RETRY_MS after an
  // older API refused a body that carried it — liveness never pays for it.
  const softBlankBlockedUntilRef = useRef(0);
  useEffect(() => {
    if (typeof window === 'undefined' || isPreviewMode()) return;
    let live = true;
    // One question per config, once per boot — no timer, no retry.
    void probeMediaCaps().then((caps) => { if (live) mediaCapsRef.current = caps; }).catch(() => { /* nothing to say */ });
    return () => { live = false; };
  }, []);
  // Two-deck loop circuit breaker (2026-09-29): a boot that finds the running
  // marker means the last session died — two short ones in a row block the
  // path for a day (loopGuard.ts). Once per page load, before any slide's engine.
  useEffect(() => {
    try { loopGuardBootCheck(window.localStorage, Date.now()); } catch { /* storage unreadable */ }
  }, []);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (isPreviewMode()) return; // preview tabs don't report
    const fp = getDeviceFingerprint();
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    /**
     * The legacy unauthenticated status GET. Kept as a NARROW fallback for
     * exactly two cases: we have no screen id / device token yet (the
     * registering splash), or the unified POST just 401'd. It is the same
     * request the whole fleet made every 30 s until today, so this path is
     * proven — it simply is no longer the steady state.
     */
    const legacyStatusTick = async () => {
      try {
        const { res, json: data } = await requestControlPlane(buildHeartbeatUrl(getApiRoot(), fp), {
          method: 'GET', cache: 'no-store',
        }, 10_000);
        if (res.ok) {
          if (data) handleHeartbeatOta(data, 'legacy status fallback');
        }
      } catch { /* tolerated — next tick retries, forever */ }
    };

    const tick = async () => {
      if (cancelled) return;
      const nowMs = Date.now();
      const token = getDeviceToken();
      if (!screenId || !token) {
        // No identity yet (registering splash). Liveness + the OTA banner
        // still matter here, so fall back to the legacy status GET.
        await legacyStatusTick();
        return schedule('failed');
      }

      const proof = takeRenderProof(nowMs);
      const { v, vc } = resolvePlayerVersion();
      // `mv` present-but-empty is the EXPLICIT "Manager uninstalled" signal
      // and must stay distinguishable from "this build has no opinion" —
      // `params.get` returns null for absent, '' for present-and-empty.
      const mvParam = new URLSearchParams(window.location.search).get('mv');

      const body = buildTelemetryBody({
        playerVersion: v,
        playerVersionCode: vc ? Number(vc) : null,
        managerVersion: mvParam === null ? undefined : mvParam,
        bundleSha: readOwnBundleSha(),
        // 2026-09-21 — the identity this page actually decides to reload on.
        // The drift effect below has compared on it since 2026-09-02; until
        // now nothing reported it, so the dashboard graded skew on the SHA
        // and every deploy that could not change a downloaded byte painted
        // the whole fleet "behind" until the next bundle-changing one.
        // Same POST, same cadence, one more short string.
        bundleId: readOwnBundleId(),
        cache: cacheReportRef.current,
        render: proof?.block ?? null,
        // Durable-REFRESH ack by VALUE identity (player rule 6) — never a
        // clock comparison; signage boxes run minutes of skew.
        refreshAckMs: readRefreshAck(),
        // The last video's dropped-frame sample, when there is a new one
        // (2026-09-24). At most one per report; the server keeps the latest.
        video: videoQualityTracker.take(nowMs),
        videoExtras: nowMs >= videoExtrasBlockedUntilRef.current,
        mediaCaps: !mediaCapsSentRef.current && nowMs >= mediaCapsBlockedUntilRef.current ? mediaCapsRef.current : null,
        nativeVideo: (() => {
          const base = nativeSharedVideoEvidence.telemetry();
          // Protocol 3 (2026-10-12): the protocol the APK answered and one
          // row per live slot ride on the same block — held back, like the
          // video extras, while an older API refuses them (strict schema).
          if (!base || nativeVideoProtocol !== 3 || nowMs < videoExtrasBlockedUntilRef.current) return base;
          const zones = nativeZoneTelemetryRows();
          return { ...base, protocol: 3 as const, ...(zones.length ? { zones } : {}) };
        })(),
        // What this screen measured at a solo video's loop seam (2026-09-29);
        // sent only when a boundary was observed since the last report.
        loop: loopReportDue(nowMs, loopReportBlockedUntilRef.current) ? loopBoundaryTracker.take() : null,
        // The off-hours update this document came up from, once (2026-10-10).
        // Held back for a window after the API refused it (an older API).
        update: nowMs >= updateReportBlockedUntilRef.current ? updateEvidenceRef.current : null,
        // The large file downloading right now, and whether the previous
        // content is held on glass meanwhile (2026-09-27). Rides inside the
        // cache block; the dashboard reads it as download progress.
        download: downloadReportAllowedRef.current && largeDownloadRef.current
          ? {
              name: largeDownloadRef.current.name,
              bytesLoaded: largeDownloadRef.current.bytesLoaded,
              bytesTotal: largeDownloadRef.current.bytesTotal,
              deferredCommit: pendingPlaylistCommitRef.current !== null,
            }
          : null,
        // Native-first (§6): on a v4 face only, where its readiness came from.
        cacheSource: cacheSourceAllowedRef.current && (nativeFirstFaceRef.current?.facts?.protocolMax ?? 0) >= NATIVE_FIRST_PROTOCOL
          ? readinessSourceRef.current
          : null,
        // Is the soft BLANK overlay on the glass (2026-11-02)? Read from the
        // DOM node, never the state flag — the dashboard's Sleep/Awake pair
        // confirms a soft Sleep from this.
        softBlank: nowMs >= softBlankBlockedUntilRef.current ? softBlankOnGlass(softBlankNodeRef.current) : null,
        // A playlist-fallback EPISODE (2026-11-13/14, playlistFallback.ts): two
        // playlist ids, a duration and a state, on every report from the
        // moment a backup is proven on the glass until the schedule's choice
        // has played again for five minutes (then `recovered` for ten), so
        // the server can tell the admins both ends. Absent otherwise. Brought
        // up to date first (the "back" proof is time-based). Held back for a
        // window after an older API refused it.
        playlistFallback: nowMs >= playlistFallbackBlockedUntilRef.current ? currentFallbackReport(nowMs) : null,
      });

      let status: number | null = null;
      let data: TelemetryResponse | null = null;
      try {
        // Bounded ACROSS THE BODY READ (player rule 4): `fetch()` resolves
        // at headers, so a 200-then-stalled-body proxy would otherwise wedge
        // this chain and silently stop every report the fleet depends on.
        const out = await requestControlPlane(
          `${getApiRoot()}/api/v1/screens/${screenId}/telemetry`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify(body),
          },
          15_000,
        );
        status = out.res.status;
        data = out.json as TelemetryResponse | null;
      } catch (e) {
        // A throw AFTER the headers arrived still carries their status: a
        // 200 whose body stalled behind a proxy is a report the server has
        // already accepted and counted. Grading that "failed" re-sent it on
        // the 15 s retry path, straight into the 30 s per-screen floor —
        // one guaranteed 429 per stalled body (2026-09-22). No headers at
        // all (network error / connect timeout) stays a real failure.
        status = headersStatusOf(e);
        data = null;
      }
      if (cancelled) return;

      if (status === 400 && body.render?.emergencyProof) {
        emergencyRenderExtrasAllowedRef.current = false;
        console.warn('[Player] server refused emergency proof extension — withholding emergency render blocks; liveness continues');
      }

      if (cacheSourceRefused(status, body)) {
        // An API from before native-first's `cache.source` 400'd the strict
        // body: stop sending the key; the fast retry goes out without it.
        cacheSourceAllowedRef.current = false;
        console.warn('[Player] the server refused the cache source key — not sending it again this session');
      }
      if (loopReportRefused(status, body)) {
        loopReportBlockedUntilRef.current = nowMs + LOOP_REPORT_RETRY_MS;
        console.warn('[Player] the server refused the loop-boundary report — holding it back for 10 minutes');
      }
      if (downloadReportRefused(status, body)) {
        // The API predates the snapshot and 400'd the whole strict body. Stop
        // sending it; the fast retry below goes out without it, so liveness
        // and render proof land on the next attempt.
        downloadReportAllowedRef.current = false;
        console.warn('[Player] the server refused the download progress report — not sending it again this session');
      }
      if (videoExtrasRefused(status, body)) {
        videoExtrasBlockedUntilRef.current = nowMs + LOOP_REPORT_RETRY_MS;
        console.warn('[Player] the server refused the per-file playback keys — holding them back for 10 minutes');
      }
      if (mediaCapsRefused(status, body)) {
        mediaCapsBlockedUntilRef.current = nowMs + LOOP_REPORT_RETRY_MS;
        console.warn('[Player] the server refused the decode-capability report — holding it back for 10 minutes');
      }
      if (softBlankRefused(status, body)) {
        softBlankBlockedUntilRef.current = nowMs + LOOP_REPORT_RETRY_MS;
        console.warn('[Player] the server refused the soft-blank report — holding it back for 10 minutes');
      }
      if (playlistFallbackRefused(status, body)) {
        playlistFallbackBlockedUntilRef.current = nowMs + LOOP_REPORT_RETRY_MS;
        console.warn('[Player] the server refused the backup-playlist report — holding it back for 10 minutes');
      }
      if (updateReportRefused(status, body)) {
        updateReportBlockedUntilRef.current = nowMs + LOOP_REPORT_RETRY_MS;
        console.warn('[Player] the server refused the update-applied report — holding it back for 10 minutes');
      }
      const outcome = outcomeFromStatus(status);
      if (outcome === 'ok') {
        telemetryLastPostAtRef.current = nowMs;
        if (body.mediaCaps) mediaCapsSentRef.current = true;
        if (body.update) {
          // Carried. One row per deploy per screen — never send it twice.
          updateEvidenceRef.current = null;
          try { safeSessionStorage()?.removeItem(UPDATE_EVIDENCE_KEY); } catch { /* best effort */ }
        }
        // Commit the proof counters ONLY now — the server has it.
        if (proof) commitRenderProof(proof.block.frames, proof.isIdleLane, nowMs);
        if (data) handleHeartbeatOta(data, 'telemetry');
      } else if (outcome === 'unauthorized') {
        // Player rule 2: ONE controlled recovery, counted as a real failure.
        void attemptCredentialRecovery('telemetry-401');
        // …and keep liveness + the OTA channel alive on the legacy route
        // while the credential is being repaired.
        await legacyStatusTick();
      } else if (outcome === 'throttled') {
        // We asked inside the server's per-screen floor. Nothing is wrong;
        // the next scheduled tick is the right answer.
        telemetryLastPostAtRef.current = nowMs;
      } else {
        console.warn(`[Player] telemetry POST failed (HTTP ${status ?? 'network'})`);
      }
      schedule(outcome, data?.nextTelemetryInMs);
    };

    const schedule = (outcome: Parameters<typeof nextTelemetryDelayMs>[0], serverMs?: unknown) => {
      if (cancelled) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { void tick(); }, nextTelemetryDelayMs(outcome, serverMs));
    };

    // Exposed so a CONTENT CHANGE can bring the next report forward rather
    // than opening a request of its own (see the effect below).
    telemetryTickRef.current = () => { void tick(); };

    // Kick immediately so the dashboard flips ONLINE within seconds of load
    // — on a FRESH load. This effect also re-runs on every phase transition
    // across the registering / pairing boundary (its `takeRenderProof`
    // dependency changes identity there), and an unconditional kick on each
    // re-run posted inside the server's 30 s floor: the fleet's steady
    // trickle of telemetry 429s. `telemetryLastPostAtRef` outlives the
    // effect, so a restart inside the floor waits out the remainder instead.
    const initialDelay = initialTelemetryDelayMs({
      nowMs: Date.now(),
      lastPostAtMs: telemetryLastPostAtRef.current,
    });
    if (initialDelay === 0) void tick();
    else timer = setTimeout(() => { void tick(); }, initialDelay);
    return () => {
      cancelled = true;
      telemetryTickRef.current = null;
      if (timer) clearTimeout(timer);
    };
    // currentFallbackReport: stable (refs only) — listed, never a restart.
  }, [screenId, handleHeartbeatOta, takeRenderProof, commitRenderProof, currentFallbackReport]);

  // ── Report a durable-REFRESH confirmation the moment we are back ───────
  //
  // 2026-09-28 (Greg: "i would have thought a resync checks and reports back
  // right away"). The screen reloads within seconds of a Resync, but its ack —
  // the exact `refreshRequestedAt` value it acted on, persisted BEFORE the
  // reload — was only reported inside the routine telemetry post, which the
  // server refuses inside 30 s per screen. A reloaded page posts first thing
  // and, when its pre-reload post was recent, that 429 threw the ack away and
  // the retry was a minute later: reload at +8 s, confirmation at +72 s, and a
  // red "Content behind" on the dashboard throughout. `POST …/refresh-ack` has
  // its own accept spacing, so the telemetry floor cannot starve it. The
  // telemetry post still carries the value (idempotent — either path alone is
  // enough), and a short ladder rides out a credential still being exchanged.
  useEffect(() => {
    if (isPreviewMode() || !screenId) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const attempt = async (n: number) => {
      if (cancelled) return;
      const value = refreshAckToReport(readRefreshAck(), readReportedRefreshAck());
      if (value === null) return; // nothing to say, or already said
      const token = getDeviceToken();
      let answered = false;
      if (token) {
        try {
          const { res } = await fetchJsonBounded(
            `${getApiRoot()}/api/v1/screens/${screenId}/refresh-ack`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
              body: JSON.stringify({ refreshAckMs: value }),
            },
            8_000,
          );
          // Any 2xx is an answer — `refreshAcked:false` means the flag was
          // already clear or was for a different command, and re-sending the
          // same value cannot change that.
          answered = res.ok;
        } catch { /* offline / 401 / 429 — the ladder retries */ }
      }
      if (cancelled) return;
      if (answered) {
        markRefreshAckReported(value);
        return;
      }
      const next = refreshAckDelayMs(n + 1);
      if (next !== null) timer = setTimeout(() => { void attempt(n + 1); }, next);
    };
    const first = refreshAckDelayMs(0);
    if (first !== null) timer = setTimeout(() => { void attempt(0); }, first);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [screenId]);

  // ── Soft BLANK went on / off → report it now (2026-11-02) ──────────────
  //
  // The dashboard's Sleep/Awake pair waits CONFIRM_WINDOW_MS (30 s) for the
  // screen to confirm a soft Sleep; the routine report is a minute away. So
  // when the overlay node appears or disappears, the NEXT report goes now —
  // through the same scheduler tick (no new timer, no new route, bounded by
  // the same request timeout). The API lets exactly this report past its
  // 30 s per-screen floor because the value changed; anything else waits.
  // Runs after every commit: a boolean compare, nothing more. At most one
  // kick per 2 s, so a flapping overlay cannot become a request storm — the
  // routine report carries whatever it settles on.
  const softBlankKickedRef = useRef(false);
  const softBlankKickAtRef = useRef(0);
  useEffect(() => {
    if (isPreviewMode()) return;
    const onGlass = softBlankOnGlass(softBlankNodeRef.current);
    if (onGlass === softBlankKickedRef.current) return;
    const nowMs = Date.now();
    if (nowMs - softBlankKickAtRef.current < 2_000) return;
    softBlankKickedRef.current = onGlass;
    softBlankKickAtRef.current = nowMs;
    telemetryTickRef.current?.();
  });

  // ── Content changed → bring the next report forward, don't add one ─────
  //
  // Render proof is EVIDENCE (player rule 10), so a content change wants
  // fresh evidence attached to it. But an extra request per change would
  // re-create exactly the traffic this wave removed, and the server refuses
  // a second report inside 30 s per screen anyway. `shouldPostEarly` only
  // says yes once the previous post is old enough that the next one is
  // nearly due — so a change lands on the next tick at worst, and
  // immediately whenever that is free.
  useEffect(() => {
    if (isPreviewMode()) return;
    if (!shouldPostEarly({ nowMs: Date.now(), lastPostAtMs: telemetryLastPostAtRef.current })) return;
    telemetryTickRef.current?.();
  }, [playlist, activeEmergency, playbackStopped]);

  // ─── Missed-event self-heal: periodic manifest reconcile ───
  // While a HEALTHY WebSocket is connected, the player only re-fetches the
  // manifest when a WS event (OVERRIDE / ALL_CLEAR / SYNC) arrives — there
  // is NO periodic content poll on a live socket (the 5s HTTP poll engages
  // only when the WS is DOWN; the 30s/45s heartbeats ping status, they do
  // not fetchContent). So if a single event is dropped in transit on a
  // still-open socket (proxy blip, transient loss), the player never
  // reconciles: a missed ALL_CLEAR strands the screen on a stale lockdown
  // overlay indefinitely, and a missed OVERRIDE misses a real alert until
  // the next event. The 60s silent-reconnect doesn't help because the WS
  // is still exchanging HEARTBEAT pongs.
  //
  // Fix: reconcile against the manifest on a slow steady cadence during
  // playback, INDEPENDENT of WS / SSE / fallback state. The manifest is the
  // SOLE arbiter of emergency state (see the fetchContent block ~L3080), so
  // this can ONLY ever converge the player toward server truth — it can
  // never drop a real emergency (the manifest reports it) nor raise a false
  // one (the manifest reports NONE). It is strictly gentler than the 5s
  // WS-down fallback and re-uses the exact same fetchContent() reconcile
  // path, so it introduces no new behavior class — only a bounded
  // (<=RECONCILE_MS) worst-case window for any missed real-time event.
  //
  // ── 2026-09-02 (efficiency audit P0-3) — the cadence is now ADAPTIVE ────
  // It was a flat 30 s. It is now 60 s while the push channel is healthy and
  // 10 s while it is degraded, which is a DELIBERATE, named behaviour change
  // in both directions (player rule 12), not a silent retune:
  //
  //   • HEALTHY 30 s → 60 s. This interval no longer carries the whole
  //     missed-event burden on its own: the 5-10 s emergency-revision poll
  //     above now detects any server-side change — emergency, content,
  //     schedule boundary — and drives the reconcile itself. What is left
  //     for this timer is the residual case the revision cannot cover (a
  //     revision endpoint that answers but is somehow wrong, and out-of-band
  //     database edits that bypass every API write path), for which 60 s is
  //     the right price. It also refreshes the server's per-screen record,
  //     which is what keeps the cheap path cheap.
  //
  //   • DEGRADED 30 s → 10 s. When the push channel is NOT healthy the
  //     player now reconciles three times as often as it used to. The screen
  //     most likely to miss an event is the one that reconciles fastest —
  //     which is the opposite of what a flat interval gave us.
  //
  // Unchanged: this runs INDEPENDENT of WS / SSE / fallback state, re-uses
  // the exact same `fetchContent()` reconcile path (so it introduces no new
  // behaviour class), and can only ever converge the player toward server
  // truth — the manifest reports an emergency or reports none.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const cadence = reconcileCadenceMs({ pushDegraded: wsDegraded });
    const iv = setInterval(() => {
      if (phaseRef.current === 'playing') fetchContent();
    }, cadence);
    return () => clearInterval(iv);
  }, [fetchContent, wsDegraded]);

  // ─── Sprint 11 Phase B4 — stale-bundle auto-detection ───
  // Companion to B1 (REFRESH_WEB push from dashboard). This is the
  // kiosk-driven half: every 15 min the kiosk fetches /api/build-info,
  // compares the server's deployed SHA to its own baked-in SHA. On
  // mismatch the kiosk schedules a soft reload during an idle window
  // so a freshly-deployed fix reaches the fleet without any operator
  // action.
  //
  // Idle = content is stopped, no emergency override, and not
  // currently in the middle of an OTA install. The 60-300s random
  // delay spreads a thousand-device fleet across 4 minutes so we
  // don't all hit Vercel + Railway at the same instant after deploy.
  //
  // Preview tabs skip — only real kiosks self-reload.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (isPreviewMode()) return;

    // ── WHAT "MY BUNDLE" MEANS, AND WHY IT CHANGED (2026-09-02) ────────
    //
    // The comparison used to be on the deployed GIT COMMIT SHA, and that
    // identity is wrong in one specific, expensive way: EVERY commit moves
    // it. An API-only fix, an APK change, a docs or test-only commit still
    // triggers a Vercel build and still published a new SHA — so every one
    // of those deploys told EVERY kiosk in the fleet it was stale and
    // produced a fleet-wide soft reload plus a shell re-download, for a
    // bundle whose bytes were identical.
    //
    // `bundleId` (scripts/build-info.cjs) is a hash of the client bundle's
    // BUILD INPUTS, stamped into `.env.production.local` before `next build`
    // so it is inlined into BOTH this document and `/api/build-info`. A
    // commit that cannot change what the browser downloads cannot change it.
    //
    // ⚠️ THE SHA PATH IS NOT DEAD, IT IS THE FALLBACK. If either side lacks
    // a bundleId — a bare `next build`, a self-hosted deploy, or a bundle
    // built before this change talking to a newer deployment — we compare
    // SHAs exactly as before. The identity is an optimization ON TOP of a
    // working mechanism, never a new dependency for it. Both sides must
    // agree on WHICH identity they are comparing, which is why the choice
    // is made per-check from what the response actually carries.
    //
    // The SHA is still read from `./bundleSha` (2026-08-25) so the value the
    // dashboard SEES on the telemetry POST is byte-identical to the value
    // this detector falls back to; the chip's verdict then matches the
    // panel's own.
    const myShaShort = readOwnBundleSha();
    // …and since 2026-09-21 the bundle id comes from the SAME module for the
    // SAME reason: the telemetry POST now reports it, so the value this
    // detector reloads on and the value the dashboard grades on must come
    // from one definition. (`readOwnBundleId` keeps the literal
    // `process.env.NEXT_PUBLIC_BUNDLE_ID` member expression Next inlines at
    // build time — a computed lookup would resolve to undefined in the
    // browser and silently disable both.)
    const myBundleId = readOwnBundleId();
    // If we know neither identity there is nothing to compare against —
    // skip the whole check. (Local dev, custom hosting, etc.)
    if (!myShaShort && !myBundleId) return;

    let cancelled = false;

    // ── Off-hours background update (2026-10-10) ──────────────────────────
    // Drift no longer schedules a reload. It PREPARES (the service worker
    // pins the new document + chunks while content plays) and then a 30 s
    // tick asks `decideUpdateApply` whether THIS moment is inside the
    // screen's off-hours window: a scheduled display-OFF window or the soft
    // blank, nothing on the glass (the idle rule), or 03:00–04:00 in the
    // screen's zone — at the next item boundary, under the last frame
    // (`captureCoverFrame` → sessionStorage → the layout's inline script
    // paints it first in the new document). Never during an emergency, a
    // large download, an operator pause or a sync-locked group; a missed
    // window waits for the next one. The operator's Refresh is a separate
    // path and still reloads at once.

    // A document that came up from an applied update and STILL runs the old
    // bundle (CDN skew, a build-info env that drifts) holds off for hours
    // rather than reloading every night for nothing.
    let convergenceHoldUntil = 0;
    try {
      const st = safeSessionStorage();
      const applied = parseUpdateAppliedRecord(st?.getItem(UPDATE_EVIDENCE_KEY)) ?? parseUpdateAppliedRecord(st?.getItem(UPDATE_COVER_KEY));
      convergenceHoldUntil = convergenceHoldUntilFn(applied, myBundleId || myShaShort || null);
      if (convergenceHoldUntil > Date.now()) {
        console.warn(`[bundle-update] this document still runs ${applied?.from ?? '?'} after an applied update — holding further updates for ${Math.round((convergenceHoldUntil - Date.now()) / 60000)} min`);
      }
    } catch { /* diagnostics only */ }

    const prepareIfNeeded = async () => {
      const p = pendingUpdateRef.current;
      if (!p || p.prepared || p.preparing || cancelled) return;
      if (cacheDriveRef.current === 'unavailable') return; // nothing to prepare with; the reload is network-served as always
      if (p.prepareAttempts >= PREPARE_MAX_ATTEMPTS) return;
      p.preparing = true;
      p.prepareAttempts += 1;
      try {
        const r = await prepareShellForUpdate();
        if (cancelled || pendingUpdateRef.current !== p) return;
        if (r.unavailable) p.prepareAttempts = PREPARE_MAX_ATTEMPTS; // an older worker never answers — do not wait on it
        p.prepared = r.ok;
        console.log(`[bundle-update] shell ${r.ok ? 'prepared on disk' : 'NOT prepared'} (${r.count ?? 0} files, ${r.added ?? 0} added, ${r.failures ?? 0} failed, attempt ${p.prepareAttempts}/${PREPARE_MAX_ATTEMPTS})`);
      } catch (e) {
        console.warn('[bundle-update] shell preparation failed:', (e as Error)?.message);
      } finally {
        p.preparing = false;
      }
    };

    // ── The clock the window is decided on (2026-11-14, updateClock.ts) ──
    // The nightly window reads the SERVER-corrected clock, and only while the
    // offset is proven (measured, and the device clock has not stepped since).
    // Unproven → `wait:clock-unverified` and one bounded re-measure from
    // `GET /api/v1/realtime/time` (single-flight, ≥ 30 s apart, backing off to
    // 15 min). Its result stays in `serverClockSampleRef`: the push gate's
    // offset is never moved from here. Houston Video Wall: a box ~4 h slow
    // applied "nightly" updates at 07:45 local.
    const clockRelearn = createClockRelearnState();
    const readClock = () => readUpdateClock(serverClockSampleRef.current, Date.now(), performance.now());
    const relearnClockIfDue = () => {
      try {
        if (!planClockRelearn(clockRelearn, performance.now(), Date.now())) return;
        void relearnServerClockOffset({ apiRoot: getApiRoot() }).then((offset) => {
          finishClockRelearn(clockRelearn, offset !== null);
          if (offset === null || cancelled) return;
          noteServerClockMeasured(offset);
          console.log(`[bundle-update] server clock measured for the update window: offset ${offset} ms`);
        }, () => finishClockRelearn(clockRelearn, false));
      } catch { /* the next tick asks again */ }
    };
    type PendingUpdate = NonNullable<typeof pendingUpdateRef.current>;
    const decide = (p: PendingUpdate, clock: ReturnType<typeof readClock>) => {
      const ev = liveEvidence();
      const zone = resolveUpdateZone(updateWindowsRef.current, deviceTimeZone(), screenTimeZoneRef.current);
      const decision = decideUpdateApply({
        pending: true,
        prepared: p.prepared,
        prepareAttempts: p.prepareAttempts,
        cacheDrive: cacheDriveRef.current,
        nowMs: Date.now(),
        clock,
        lastReloadAtMs: lastBundleReloadAtRef.current,
        minReloadGapMs: MIN_BUNDLE_RELOAD_GAP_MS,
        screenId: screenIdRef.current,
        zone,
        windows: updateWindowsRef.current,
        softBlank: softBlankRef.current,
        emergency: ev.emergency,
        largeDownload: !!largeDownloadRef.current,
        paused: playbackStoppedRef.current,
        syncActive: syncActiveRef.current,
        evidence: ev,
        hasItemBoundary: sortedItemsRef.current.length > 1,
        pendingSinceMs: p.pendingSince,
      });
      return { decision, zone };
    };

    /**
     * Apply the waiting bundle — or decline. Returns synchronously whether the
     * reload is underway: the armed item boundary only skips its advance on
     * `true`. The whole decision is re-run on the corrected clock at the
     * boundary (it can arrive minutes after it was armed) and once more right
     * before the reload, so a boundary armed inside the window can never
     * reload outside it.
     */
    const applyUpdate = (windowKind: UpdateWindowKind, boundary: UpdateBoundary): boolean => {
      const p = pendingUpdateRef.current;
      if (!p || cancelled || updateApplyingRef.current) return false;
      const clock = readClock();
      const gate = decide(p, clock).decision;
      if (gate.action !== 'apply') {
        console.log(`[bundle-update] ${windowKind} apply withdrawn at the boundary — ${gate.reason}`);
        if (gate.reason === 'clock-unverified') relearnClockIfDue();
        updateAtBoundaryRef.current = null;
        p.boundaryArmedAt = 0;
        return false;
      }
      updateApplyingRef.current = true;
      updateAtBoundaryRef.current = null;
      const appliedWindow = gate.window;
      const indexAtBoundary = currentIndexRef.current;
      void (async () => {
        let navigatedAtMs = 0;
        try {
          const zone = resolveUpdateZone(updateWindowsRef.current, deviceTimeZone(), screenTimeZoneRef.current);
          const frame = await captureCoverFrame(document);
          if (cancelled) { updateApplyingRef.current = false; return; }
          navigatedAtMs = Date.now();
          const st = safeSessionStorage();
          if (st) {
            writeUpdateCover(st, {
              v: 1, from: p.mine, to: p.theirs, window: appliedWindow, boundary, zone: zone.zone, zoneSource: zone.source,
              capture: frame.capture, navigatedAtMs, kind: frame.kind, data: frame.data, color: frame.color, w: frame.w, h: frame.h,
              ...clockEvidence(clock),
            });
          }
          // The next navigation is served from the pinned shell (one-shot).
          if (cacheDriveRef.current !== 'unavailable') await armShellSwap(120_000);
          // Right before reloading: the window, the alert, the download — again.
          const last = decide(p, readClock()).decision;
          if (cancelled || last.action !== 'apply') {
            const why = last.action === 'apply' ? 'cancelled' : last.reason;
            console.log(`[bundle-update] apply withdrawn before the reload — ${why}`);
            try {
              const rec = parseUpdateAppliedRecord(st?.getItem(UPDATE_COVER_KEY));
              if (rec && rec.navigatedAtMs === navigatedAtMs && isBundleUpdateRecord(rec)) st?.removeItem(UPDATE_COVER_KEY);
            } catch { /* best effort */ }
            p.boundaryArmedAt = 0;
            updateApplyingRef.current = false;
            // Give the item boundary back when nothing else advanced meanwhile
            // (a video's onEnded has no second chance; the 500 ms heartbeat does).
            if (!cancelled && boundary === 'item' && currentIndexRef.current === indexAtBoundary) advanceSlide();
            return;
          }
          console.log(`[bundle-update] applying by=${p.by} ${p.mine} → ${p.theirs} — ${appliedWindow} window, at ${boundary}, zone ${zone.zone} (${zone.source}), cover ${frame.capture}, server clock ${clock.verified ? `offset ${clock.offsetMs} ms` : `unverified (${clock.reason})`}`);
          // Record BEFORE navigating so the floor holds even if the reload is async.
          lastBundleReloadAtRef.current = Date.now();
          hardCacheBustingReload();
        } catch (e) {
          updateApplyingRef.current = false;
          console.warn('[bundle-update] apply failed; will retry on the next tick:', (e as Error)?.message);
        }
      })();
      return true;
    };

    const evaluate = () => {
      const p = pendingUpdateRef.current;
      if (!p || cancelled || updateApplyingRef.current) return;
      const now = Date.now();
      if (convergenceHoldUntil > now) return;
      const { decision, zone } = decide(p, readClock());
      const label = decision.action === 'apply' ? `apply:${decision.window}:${decision.boundary}` : `wait:${decision.reason}`;
      if (label !== updateLastDecisionRef.current) {
        updateLastDecisionRef.current = label;
        if (decision.action === 'wait') {
          // "waiting for idle" is matched by the live-deployment spec — keep the phrase.
          console.log(`[bundle-drift] content playing — waiting for idle or the off-hours window (${decision.reason}; zone ${zone.zone} from ${zone.source}; shell ${p.prepared ? 'prepared' : 'not prepared'})`);
        }
      }
      if (decision.action === 'wait') {
        if (decision.reason === 'clock-unverified') relearnClockIfDue();
        if (updateAtBoundaryRef.current) { updateAtBoundaryRef.current = null; p.boundaryArmedAt = 0; }
        return;
      }
      if (decision.boundary === 'now') { applyUpdate(decision.window, 'now'); return; }
      // Wait for the next item boundary, but not forever: a long clip or a
      // stuck advance must not cost the night.
      if (p.boundaryArmedAt && now - p.boundaryArmedAt >= BOUNDARY_WAIT_CAP_MS) { applyUpdate(decision.window, 'now'); return; }
      if (!updateAtBoundaryRef.current) {
        p.boundaryArmedAt = now;
        const windowKind = decision.window;
        updateAtBoundaryRef.current = () => applyUpdate(windowKind, 'item');
        console.log(`[bundle-update] ${windowKind} window open — applying at the next item boundary`);
      }
    };

    const sameOriginBuildInfoUrl = '/api/build-info?playerPolicy=idle';
    const check = async () => {
      if (cancelled) return;
      try {
        const res = await fetch(sameOriginBuildInfoUrl, { cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json();
        // Normalized through the SAME helper as our own identity so a width
        // or case difference between build paths can never read as drift.
        //
        // Prefer the bundle identity, and use it ONLY when BOTH sides have
        // one — comparing our bundleId against a deployment's SHA (or vice
        // versa) would read as permanent drift and reload-loop the fleet.
        const serverBundleId = normalizeBundleSha(data?.bundleId);
        const serverShaShort = normalizeBundleSha(data?.sha);
        const useBundleId = !!(myBundleId && serverBundleId);
        const mine = useBundleId ? myBundleId : myShaShort;
        const theirs = useBundleId ? serverBundleId : serverShaShort;
        if (!mine || !theirs) return;
        if (theirs === mine) {
          bundleDriftSinceRef.current = null;
          if (pendingUpdateRef.current) console.log('[bundle-update] server converged on this bundle — nothing pending');
          pendingUpdateRef.current = null;
          updateAtBoundaryRef.current = null;
          return;
        }
        // Keep the first observation for diagnostics; elapsed time never
        // grants permission to interrupt playback.
        if (!bundleDriftSinceRef.current) bundleDriftSinceRef.current = Date.now();
        console.log(
          `[bundle-drift] by=${useBundleId ? 'bundleId' : 'sha'} mine=${mine} server=${theirs} — preparing in the background; applies in the off-hours window`,
        );
        const p = pendingUpdateRef.current;
        if (!p || p.theirs !== theirs) {
          let pendingSince = Date.now();
          try { pendingSince = readPendingSince(window.localStorage, mine, pendingSince); } catch { /* storage blocked — this sighting */ }
          pendingUpdateRef.current = {
            mine, theirs, by: useBundleId ? 'bundleId' : 'sha', detectedAt: Date.now(), pendingSince,
            prepared: false, prepareAttempts: 0, preparing: false, boundaryArmedAt: 0,
          };
          updateAtBoundaryRef.current = null;
          updateLastDecisionRef.current = '';
        }
        await prepareIfNeeded();
        evaluate();
      } catch {
        // Tolerated — /api/build-info will be re-polled on the next tick.
      }
    };

    // Support/field observability, like __eduSyncState: what is pending, what
    // the last decision was, and a way to run the check now.
    try {
      (window as unknown as { __eduBundleUpdate?: unknown }).__eduBundleUpdate = {
        checkNow: () => check(),
        evaluate: () => evaluate(),
        state: () => ({
          pending: pendingUpdateRef.current ? { ...pendingUpdateRef.current } : null,
          lastDecision: updateLastDecisionRef.current,
          boundaryArmed: !!updateAtBoundaryRef.current,
          convergenceHoldUntil,
          windows: (updateWindowsRef.current ?? []).length,
          zone: resolveUpdateZone(updateWindowsRef.current, deviceTimeZone(), screenTimeZoneRef.current),
          clock: readClock(),
        }),
      };
    } catch { /* diagnostics only */ }

    // First check delayed 30s so initial boot/pairing isn't interrupted
    // by an immediate reload.
    //
    // 2026-09-02 (efficiency program): subsequent checks every 15 min, was
    // 5. `/api/build-info` was the single busiest route on the Vercel
    // project at 0 % cached — at 50 always-on screens the 5-minute cadence
    // alone was ~432 k function invocations a month to read four
    // environment variables that cannot change for the life of a
    // deployment. THIS IS NOT AN EMERGENCY PATH: it is a stale-bundle
    // detector whose own apply waits for the off-hours window. Widening the
    // poll to 15 min is small next to that, and the operator's direct
    // lever (REFRESH_WEB push + the durable `pendingRefreshAt` manifest
    // field) remains the explicit activation and recovery path.
    const kickTimer = setTimeout(check, 30_000);
    const iv = setInterval(check, 15 * 60_000);
    // The apply tick: cheap (refs + pure math), only acts while something is pending.
    const evalIv = setInterval(evaluate, UPDATE_TICK_MS);
    return () => {
      cancelled = true;
      clearTimeout(kickTimer);
      clearInterval(iv);
      clearInterval(evalIv);
      updateAtBoundaryRef.current = null;
    };
  }, []);

  // ─── Realtime WebSocket Connection ───
  // Hardened: exponential backoff with jitter, refs (not effect-locals) for timers
  // so cleanup is deterministic, dead-connection detection via lastWsMessageAt,
  // and HTTP polling fallback after 3 consecutive WS connect failures.
  useEffect(() => {
    if (phase !== 'playing') return;

    // ── THE 45 s STATUS HEARTBEAT USED TO LIVE HERE ────────────────────
    //
    // It called `GET /screens/status/:fp` every 45 s to keep `lastPingAt`
    // fresh, because the dashboard derives ONLINE/OFFLINE from that column
    // and a paired-but-quiet screen showed OFFLINE while content played.
    //
    // 2026-09-02 (efficiency program P0-1): it was a SECOND copy of a job
    // the always-on heartbeat was already doing — two GETs to the same
    // route, on two different intervals, both writing the same column. That
    // duplication is 1,920 requests per screen per day. The unified
    // telemetry POST (search "THE ONE ROUTINE REPORT") writes `lastPingAt`
    // on the same 60 s cadence, phase-independently, so the column stays
    // exactly as fresh here and ALSO stays fresh in 'connecting' and
    // 'offline' — which this playing-phase-only loop never covered.
    //
    // Nothing else in this effect read it: the WebSocket has its own
    // HEARTBEAT/AUTH_OK liveness (a TCP `open` is not "connected" — player
    // rule 5), and the SSE/HTTP fallbacks are armed off the WS failure
    // counter, not off this timer.

    const clearTimers = () => {
      if (heartbeatRef.current) { clearInterval(heartbeatRef.current); heartbeatRef.current = null; }
      if (syncPingTimerRef.current) { clearInterval(syncPingTimerRef.current); syncPingTimerRef.current = null; }
      if (wsReconnectRef.current) { clearTimeout(wsReconnectRef.current); wsReconnectRef.current = null; }
    };

    /**
     * Record one command outcome device-side, then push the ring to the
     * server with a fresh capability probe.
     *
     * ⚠️ THE RECORD IS UNCONDITIONAL; ONLY THE POST IS BEST-EFFORT. The
     * localStorage ring is what survives a network outage, an unpaired
     * screen and a preview tab, so it is written first and always — the
     * next successful report carries whatever accumulated. The POST rides
     * the existing device-authenticated `/display-capabilities` endpoint
     * (see displayCapabilityReport.ts for why that, and not a new one).
     *
     * Never awaited and never throws: an operator's Blank must not wait on
     * telemetry, and telemetry must never be able to break the realtime
     * consumer that also carries the lockdown OVERRIDE.
     */
    const reportCommandOutcome = (outcome: DisplayCommandOutcome) => {
      try {
        // THE RECORD IS UNCONDITIONAL. The ring is what survives an
        // offline screen, an unpaired one and a coalesced burst — the next
        // POST carries everything that accumulated.
        recordCommandOutcome(outcome);
        if (!screenId || isPreviewMode()) return;

        // ⚠️ COALESCE, DO NOT DROP. Each POST re-probes the device and
        // writes a row, so a burst (an operator dragging the brightness
        // slider; the same frame arriving on WS and SSE) must not become a
        // burst of writes. Because the ring is already on disk, delaying
        // the POST loses nothing — the later one reports the earlier
        // outcomes too. A trailing timer guarantees the LAST outcome always
        // lands, which is the one an operator is watching for.
        if (outcomeReportTimerRef.current) return;
        outcomeReportTimerRef.current = setTimeout(() => {
          outcomeReportTimerRef.current = null;
          void reportDisplayCapabilities({
            screenId,
            apiRoot: getApiRoot(),
            token: getDeviceToken(),
            commandOutcomes: readCommandOutcomes(),
          }).then((status) => {
            console.log(`[display-caps] outcome report — ${status}`);
          });
        }, OUTCOME_REPORT_COALESCE_MS);
      } catch {
        /* telemetry is never worth a thrown handler */
      }
    };

    /**
     * Gate + forward one DISPLAY_CONTROL frame to the APK.
     *
     * Shared by the WS and SSE arms so a screen behind a WS-blocking school
     * proxy (Squid / ZScaler / iboss / GoGuardian) gets the same behaviour —
     * that population is exactly why the SSE tier exists, and every previous
     * realtime feature wired on one transport only silently no-op'd there.
     *
     * The body lives in displayControl.ts (scope check, per-eventId dedup on
     * the LRU shared with the life-safety gate, C4 recovery exemption, the
     * soft/hard split, the bridge call) so the path an operator's click
     * actually takes is unit tested without mounting this page.
     *
     * The 5th argument is the seam for the 2026-08-25 blank/power split: a
     * SOFT frame (BLANK/WAKE) is answered by the black overlay in THIS page
     * and never reaches the native bridge — forwarding it is what fires the
     * device-admin lock that latched two panels. HARD frames (a translated
     * POWER_OFF/POWER_ON) still go straight through.
     *
     * The 6th is the v1.1.5 OUTCOME seam: the APK's verdict settles
     * asynchronously, so without it this function's "sent" is the same
     * not-quite-a-fact as the server's `delivered:true`.
     */
    const applyDisplayControl = (envelope: any, via: 'WS' | 'SSE') => {
      const outcomePayload = envelope?.payload ?? envelope ?? {};
      const outcomeActionId =
        typeof outcomePayload?.actionId === 'string' ? outcomePayload.actionId : null;
      const outcomeAction =
        typeof outcomePayload?.action === 'string' ? outcomePayload.action : null;

      const result = dispatchDisplayControl(
        envelope,
        screenId,
        {
          seenEventIds: recentEventIdsRef.current,
          serverClockOffsetMs: serverClockOffsetRef.current,
        },
        via,
        softBlankSinkRef.current,
        // ── P1 (2026-08-25) — CLOSE THE SILENT-FAILURE LOOP ──────────────
        // The APK's verdict is the only place the truth lives, and until
        // now it settled on a promise nobody was listening to. Ship it:
        // which mechanism ran, whether it took, and whether any readable
        // backlight value actually moved. `applied:true, changed:false` is
        // the silent no-op that cost the 2026-08-25 night, and it is now a
        // row in the fleet report instead of a console line on a wall.
        (verdict) => {
          let parsed: any = null;
          try {
            parsed = verdict.raw ? JSON.parse(verdict.raw) : null;
          } catch {
            /* a non-JSON answer still deserves a row — see below */
          }
          reportCommandOutcome({
            actionId: outcomeActionId,
            action: outcomeAction,
            via,
            at: new Date().toISOString(),
            status: 'device',
            mechanism: parsed?.mechanism ?? parsed?.provider ?? null,
            applied: parsed?.ok === true,
            code: parsed?.code ?? (verdict.error ? 'bridge-error' : null),
            message: parsed?.message ?? verdict.error ?? null,
            changed: parsed?.evidence?.changed ?? null,
            evidence: parsed?.evidence ?? null,
          });
        },
      );

      // A frame that never reached a mechanism still has an outcome worth
      // recording — "the overlay drew it", "this player has no bridge",
      // "an alert was on the glass so the blank was refused" are all
      // answers, and their absence is what made a dark screen
      // unexplainable. The 'sent' branch is skipped because the device
      // callback above owns it.
      //
      // ⚠️ BUT NOT EVERY DROP. `not-ours`, `unsigned`, `stale` and `replay`
      // are decided BEFORE (or by) the signature/scope gate, which means a
      // remote party who can reach this socket could otherwise drive a
      // server write per forged frame — a write amplifier reachable by
      // anyone, keyed on nothing. `replay` is also the ordinary,
      // by-design outcome of a frame arriving on both the WS and SSE
      // tiers. So only the drops that describe a decision THIS player made
      // about an ACCEPTED frame are reported.
      const REPORTABLE_DROPS = new Set(['emergency', 'bad-action', 'threw']);
      const reportable =
        result.status !== 'sent' &&
        (result.status !== 'dropped' || REPORTABLE_DROPS.has((result as any).reason));
      if (reportable) {
        reportCommandOutcome({
          actionId: outcomeActionId,
          action: outcomeAction,
          via,
          at: new Date().toISOString(),
          status: result.status,
          // 'setup-opened' (v1.1.6) is the OPEN_SETUP lane: the frame was
          // handed to the APK's setup bridge, which is as much as this
          // layer can ever know — the APK owns whether the card actually
          // appears (manager gate / lock task / emergency) and logs its
          // own refusal on the panel.
          mechanism:
            result.status === 'soft'
              ? 'web-overlay'
              : result.status === 'setup-opened'
                ? 'setup-checklist'
                : null,
          applied: result.status === 'soft' || result.status === 'setup-opened',
          code: result.status === 'dropped' ? (result as any).reason ?? null : null,
          message: null,
          changed: null,
        });
      }

      // ── NOTHING THE OPERATOR PRESSES MAY VANISH WITHOUT A TRACE ────────
      //
      // The dashboard's `delivered:true` means "the Redis fan-out was up",
      // never "this screen acted" (see ApplyActionResult.delivered in
      // display.service.ts). So the panel is the ONLY place the truth exists,
      // and until this block it existed for exactly as long as a console line
      // scrolled past on a wall-mounted kiosk nobody can open devtools on.
      //
      // Two cheap, endpoint-free witnesses:
      //
      //  1. A rolling verdict log on `window.__eduDisplayControl`, mirroring
      //     the `__eduSyncState` / `__eduSyncFlips` diagnostics the sync work
      //     already established. Readable over ScreenConnect / the browser
      //     console / a Playwright eval, with zero server surface.
      //  2. PAINT CONFIRMATION. A soft BLANK that reports success but whose
      //     div is not in the DOM a beat later is the 2026-08-25 bug, and it
      //     now screams instead of smiling. 400 ms is far longer than a React
      //     commit even on a Chromium-83 Taurus, and the check re-reads live
      //     emergency state first so an alert legitimately punching through
      //     is never mistaken for the defect.
      try {
        const dbg = ((window as any).__eduDisplayControl ||= { last: null, recent: [] });
        const pl = envelope?.payload ?? envelope ?? {};
        const entry = {
          at: new Date().toISOString(),
          via,
          requested: pl?.action ?? null,
          soft: pl?.soft === true,
          hard: pl?.hard === true,
          actionId: pl?.actionId ?? null,
          result,
          offsetMs: serverClockOffsetRef.current,
        };
        dbg.last = entry;
        dbg.recent.push(entry);
        if (dbg.recent.length > 20) dbg.recent.shift();
      } catch { /* SSR-safe / hostile-global no-op — never break the socket */ }

      //
      // Covers the soft DIM as well as the soft BLANK (brightness split):
      // a dim that reports success and paints nothing is the same lie, on
      // the axis the operator was actually complaining about.
      if (result.status === 'soft' && result.overlay) {
        const what = result.action === 'SET_BRIGHTNESS' ? 'DIM' : 'BLANK';
        setTimeout(() => {
          if (softBlankNodeRef.current) return; // painted — nothing to say
          // A WAKE (or a raise back to 100%) landed inside the window and
          // legitimately took the overlay down.
          if (!softBlankRef.current && softDimRef.current === 0) return;
          if (softBlankSinkRef.current.emergencyDisplayed()) return; // correctly withheld
          console.error(
            `[display] SOFT ${what} ACCEPTED BUT NOT PAINTED — the overlay div ` +
              'is not in the DOM. This render branch is missing ' +
              '{softBlankOverlay}; the operator moved a control and the glass ' +
              'did not change. (2026-08-25 regression class — see the const in ' +
              'page.tsx.)',
          );
          try {
            const dbg = (window as any).__eduDisplayControl;
            if (dbg?.last) dbg.last.paintConfirmed = false;
          } catch { /* no-op */ }
        }, 400);
      }

      return result;
    };

    // Sprint 11 Phase B — SSE realtime fallback (middle tier).
    // Engaged when WS has failed >=3 times. Listens for the same
    // signed Redis-channel messages the WS does; on receive, runs
    // the same client actions (fetchContent, reload, etc.).
    const tryOpenSse = async () => {
      if (sseRef.current) return; // already open
      const token = getDeviceToken();
      if (!token) {
        // Without a signed device JWT we can't auth the SSE endpoint
        // — fall through to HTTP poll immediately.
        engageHttpPollFallback('no-signed-token');
        return;
      }

      // ── SDE-02 / DT-08 (2026-08-04) — put a 60-SECOND TICKET in the URL,
      // not the 180-day fleet credential.
      //
      // `EventSource` cannot set request headers, which is why the device JWT
      // ended up in `?token=` originally. URLs land in Railway/Vercel access
      // logs, on-path proxy logs and Android WebView history — none of which
      // anyone treats as a credential store, and that token authenticates this
      // screen for six months.
      //
      // The server half shipped on 2026-08-03 and has been waiting for this:
      // `POST /screens/:id/stream-ticket` is a normal header-authenticated
      // POST (no EventSource limitation applies), and
      // `GET /realtime/sse?ticket=…` already verifies the ticket, refuses a
      // REVOKED screen, and requires the ticket's epoch to still equal the
      // screen's live credentialEpoch.
      //
      // FALLS BACK TO THE LEGACY `?token=` LEG ON ANY FAILURE — no screenId
      // yet, mint returns non-OK, network error, malformed body. That is
      // deliberate: SSE is the middle realtime tier for a screen that may be
      // showing a lockdown alert, and a ticket-mint hiccup must degrade to
      // today's behaviour rather than drop the tier. The legacy leg stays
      // accepted server-side for exactly this reason; it can be deleted once
      // the fleet is confirmed on tickets.
      let authQuery = `token=${encodeURIComponent(token)}`;
      let usingTicket = false;
      if (screenId) {
        try {
          // B-P2-11 (2026-08-30): BOUNDED. This await gates BOTH fallback
          // tiers — while a hung mint sat here, sseRef and httpFallbackRef
          // both stayed null, so neither SSE nor the 5 s HTTP poll ever
          // armed on a screen whose WS was already dead. 8 s, then the
          // legacy leg / HTTP tier take over.
          const { res, json: body } = await fetchJsonBounded(
            `${getApiRoot()}/api/v1/screens/${encodeURIComponent(screenId)}/stream-ticket`,
            { method: 'POST', headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' },
            8_000,
          );
          if (res.ok) {
            if (body && typeof body.ticket === 'string' && body.ticket) {
              authQuery = `ticket=${encodeURIComponent(body.ticket)}`;
              usingTicket = true;
            }
          }
        } catch { /* fall through to the legacy leg below */ }
      }
      if (!usingTicket) {
        console.warn('[Player SSE] stream-ticket unavailable — using legacy ?token= leg');
      }

      // We awaited above, so re-check: a second call (or a WS recovery) may
      // have opened the stream while the mint was in flight. Without this the
      // player can end up with two EventSources and double-process every
      // event, including emergency messages.
      if (sseRef.current) return;

      const url = `${getApiRoot()}/api/v1/realtime/sse?${authQuery}`;
      console.log('[Player SSE] opening', url.replace(/(token|ticket)=[^&]+/, '$1=…'));
      let es: EventSource;
      try {
        es = new EventSource(url, { withCredentials: false });
      } catch (e) {
        console.warn('[Player SSE] EventSource construction failed:', (e as Error)?.message);
        engageHttpPollFallback('eventsource-ctor-failed');
        return;
      }
      sseRef.current = es;

      es.onopen = () => {
        sseFailCountRef.current = 0;
        console.log('[Player SSE] open');
        // If HTTP poll fallback was running, kill it — SSE is cheaper.
        if (httpFallbackRef.current) {
          clearInterval(httpFallbackRef.current);
          httpFallbackRef.current = null;
        }
      };

      // R-04 (2026-08-01) — the SSE tier now runs the SAME client-side gate
      // the WS path does. It previously ran NONE of it, and an on-path
      // attacker can deterministically force screens onto SSE by killing the
      // WS upgrade three times (`wsFailCountRef >= 3 → tryOpenSse()`), then
      // replay one captured ALL_CLEAR_MESSAGE to keep a real SOS / broadcast
      // suppressed. The SSE frame carries the identical verified envelope
      // (sse.service.ts `broadcastToScope` writes the whole `parsed` message
      // that passed `verifyWsHmac`), so signature/timestamp/eventId are all
      // already on the wire. `recentEventIdsRef` is shared with the WS path,
      // so a frame seen on one transport can't be replayed on the other.
      //
      // Freshness needs a server-clock offset, and on an SSE-only kiosk (WS
      // blocked by a school proxy) AUTH_OK never arrives over WS — so the
      // SSE AUTH_OK below feeds the same ref. Without that, a clock-skewed
      // Android box would drop every SSE emergency: a life-safety regression.
      const gateSse = (name: string, data: any): boolean => {
        const verdict = checkSensitivePush(
          data,
          {
            seenEventIds: recentEventIdsRef.current,
            serverClockOffsetMs: serverClockOffsetRef.current,
          },
          name,
        );
        if (!verdict.accepted) {
          // Keep the literal phrase "dropped stale/future event" for the stale
          // case. The P0-1 regression guard (emergency-path.spec.ts tests 3+4)
          // counts occurrences of exactly that string to prove the freshness
          // gate is neither firing on good ms timestamps nor silently
          // loosened. The pushGate refactor renamed it and the guard went
          // blind — the gate still worked, but nothing could see it working.
          console.warn(
            `[Player SSE] dropped ${
              verdict.reason === 'stale' ? 'stale/future event' : `${verdict.reason} sensitive event`
            }:`,
            name, data?.eventId, 'ts=', data?.timestamp,
            'offset=', serverClockOffsetRef.current,
          );
          if (verdict.reason === 'stale') recoverFromStaleDrop('SSE');
          return false;
        }
        return true;
      };
      // The server's very first SSE frame is `AUTH_OK { ts }` — the only
      // server-time sample an SSE-only kiosk ever gets. Same semantics as the
      // WS AUTH_OK offset capture ("what to ADD to local Date.now()").
      es.addEventListener('AUTH_OK', (ev) => {
        try {
          const data = JSON.parse((ev as MessageEvent).data);
          const srv = typeof data?.ts === 'number' ? data.ts : null;
          if (srv == null) return;
          serverClockOffsetRef.current = srv - Date.now();
          noteServerClockMeasured(serverClockOffsetRef.current);
          if (Math.abs(serverClockOffsetRef.current) > 5000) {
            console.warn('[Player SSE] Large clock skew detected — offset=', serverClockOffsetRef.current, 'ms');
          }
        } catch { /* swallow */ }
      });
      // Each Redis event type comes through as a named SSE event.
      const handle = (name: string, fn: (data: any) => void) => {
        es.addEventListener(name, (ev) => {
          try {
            const data = JSON.parse((ev as MessageEvent).data);
            if (!gateSse(name, data)) return;
            console.log(`[Player SSE] ${name}`);
            fn(data?.payload || data);
          } catch (e) {
            console.warn(`[Player SSE] parse failed for ${name}:`, (e as Error)?.message);
          }
        });
      };
      handle('SYNC', () => fetchContent());
      handle('OVERRIDE', (pl) => {
        // Mirror of the WS branch — a new emergency-path behaviour MUST be
        // handled on both transports or it silently no-ops for every screen
        // behind a WS-blocking proxy (Squid / ZScaler / iboss / GoGuardian),
        // which is exactly the population this SSE tier exists for.
        signalDisplayEmergencyHold(true, true);
        // E-P0-01: same confirmation window as the WS arm.
        pendingOverrideConfirmRef.current = { firstAt: Date.now(), tries: 0 };
        raiseFromSignedPush(pl, 'sse');
        preemptReconcile(); // F2: don't wait out an in-flight normal fetch
      });
      handle(DIAGNOSTICS_WS_TYPE, (pl) => {
        onPushedDiagnosticsRequest(pl, { apiRoot: getApiRoot(), token: getDeviceToken(), screenId });
      });
      handle('ALL_CLEAR', () => {
        if (pendingOverrideConfirmRef.current) {
          pendingOverrideConfirmRef.current = null;
          if (pendingOverrideTimerRef.current) { clearTimeout(pendingOverrideTimerRef.current); pendingOverrideTimerRef.current = null; }
        }
        preemptReconcile();
      });
      handle('CHECK_FOR_UPDATES', () => {
        // 2026-05-16 — don't install on arrival. Show the operator-
        // confirmed "Update now?" prompt; the actual OTA only starts
        // when they click "Update now" (see the overlay render +
        // bridge.checkForUpdates() call there). If the native bridge
        // isn't present (browser preview / unpaired) there's nothing
        // to update — skip the prompt.
        if (nativeHas('checkForUpdates')) {
          setShowUpdatePrompt(true);
        }
      });
      handle('REFRESH_WEB', (pl) => {
        // Same rule as the WS arm: a person's refresh lifts set-aside files.
        if (isOperatorRefresh(pl)) { try { playbackSafety().operatorReset(); } catch { /* never block a reload */ } requestDiagnosticsUpload({ has: nativeHas, call: nativeCall }); }
        // Never-interrupt (2026-10-10) — mirror of the WS arm's admission: a
        // SYSTEM refresh is declined by a provably healthy playing screen.
        const sseOrigin = pushRefreshOrigin(pl);
        if (admitRefreshNow(sseOrigin).action === 'decline') {
          console.warn(`[REFRESH_WEB sse] declined — ${sseOrigin} refresh on a provably healthy playing screen (never-interrupt)`);
          return;
        }
        // Cache-busting reload (not plain reload) so the NovaStar/Taurus
        // WebView fetches the CURRENT bundle instead of re-serving the cached
        // one — see the WS REFRESH_WEB handler for the full rationale.
        // Deep-audit F6 (2026-08-30): same emergency gate as the WS arm —
        // never navigate a live alert off the glass for a refresh.
        const fireSseRefresh = (attempt: number) => {
          if (activeEmergencyRef.current || pushedEmergencyMessageRef.current) {
            if (attempt >= 60) return;
            console.log('[REFRESH_WEB sse] emergency active — deferring reload');
            setTimeout(() => fireSseRefresh(attempt + 1), 30_000);
            return;
          }
          void reloadUnderCover('refresh-sse');
        };
        fireSseRefresh(0);
      });
      // ── DISPLAY CONTROL on the SSE tier ───────────────────────────────
      // Registered directly rather than through `handle()`, because that
      // wrapper hands the callback only `data.payload` while this gate needs
      // the whole envelope (signature / timestamp / eventId). Mirror of the
      // WS arm — a new realtime behaviour wired on ONE transport silently
      // no-ops for every screen behind a WS-blocking proxy, which is the
      // exact population this tier exists for.
      es.addEventListener(DISPLAY_CONTROL_TYPE, (ev) => {
        try {
          applyDisplayControl(JSON.parse((ev as MessageEvent).data), 'SSE');
        } catch (e) {
          console.warn('[Player SSE] parse failed for DISPLAY_CONTROL:', (e as Error)?.message);
        }
      });
      // P0-2 (life-safety) — Sprint 5 emergency messages on the SSE
      // tier. SSE exists precisely for the WS-blocked-proxy case
      // (Squid/ZScaler/iboss/GoGuardian); before this fix the SSE
      // consumer registered SYNC/OVERRIDE/ALL_CLEAR/CHECK_FOR_UPDATES/
      // REFRESH_WEB but NOT SOS/TEXT_BROADCAST/MEDIA_ALERT, so a kiosk
      // behind a WS-blocking proxy silently dropped every staff SOS /
      // typed broadcast / media alert. Mirror the WS handler at
      // ~L3697. Auth + server-side HMAC were already enforced when the
      // EventSource opened (device JWT) and at the Redis fan-out gate;
      // the SSE `handle()` wrapper hands us the inner signed payload.
      const onEmergencyMessage = (type: 'SOS' | 'TEXT_BROADCAST' | 'MEDIA_ALERT') => (p: any) => {
        // The DB row id arrives as `messageId` in the signed payload (a
        // literal `id` is accepted too). Shared with the WS branch since
        // 2026-10-22 — see `pushedEmergencyMessage.ts`. The SSE `handle()`
        // wrapper hands us only the inner payload, so there is no eventId.
        // EMG-04: the message joins the held set (hold first, then state —
        // `commitPushedMessages`); the glass shows the most severe one.
        acceptPushedMessage(pushedEmergencyFromPayload(type, p, undefined, pushedServerNow));
      };
      handle('SOS', onEmergencyMessage('SOS'));
      handle('TEXT_BROADCAST', onEmergencyMessage('TEXT_BROADCAST'));
      handle('MEDIA_ALERT', onEmergencyMessage('MEDIA_ALERT'));
      // EMG-04: removes only the message it names (the signed `messageId`).
      handle('ALL_CLEAR_MESSAGE', (pl) => clearPushedMessageFromPush(pl, 'SSE'));
      // Tier-3 camera calibration — mirror of the WS branch (a new WS
      // type MUST be handled on both transports or it silently no-ops
      // for SSE-tier screens; recon doc 01 gotcha #12).
      handle('CALIBRATE_FLASH', (pl: any) => {
        if (pl?.on === true) {
          const dur = Math.max(5, Math.min(120, Number(pl?.durationSec) || 60));
          setCalFlashUntil(Date.now() + dur * 1000);
        } else {
          setCalFlashUntil(null);
        }
      });

      es.onerror = () => {
        sseFailCountRef.current += 1;
        const decision = onSseError(sseFailCountRef.current);
        console.warn(
          `[Player SSE] error (#${sseFailCountRef.current}) — closed; re-opening with a fresh ticket in ~${Math.round(decision.retryInMs / 1000)}s`,
        );
        // 2026-11-14 (sseRecovery.ts) — NEVER let EventSource auto-reconnect:
        // it replays THIS URL, whose 60 s stream ticket has expired by the
        // time a stream rotates (`ticket_expired`, 401). That replay was the
        // second error, and two errors used to end the SSE tier for the whole
        // session — the Houston Free Standing Kiosk ran 14 h with no push
        // channel. Close now; `tryOpenSse` mints a fresh ticket.
        try { es.close(); } catch { /* swallow */ }
        if (sseRef.current === es) sseRef.current = null;
        if (decision.engageHttpPoll) engageHttpPollFallback('sse-failed-twice');
        if (sseRetryRef.current) clearTimeout(sseRetryRef.current);
        sseRetryRef.current = setTimeout(() => {
          sseRetryRef.current = null;
          // The WebSocket authenticated meanwhile (its AUTH_OK owns realtime
          // and stands SSE down), or another path already re-opened SSE.
          if (wsAuthOkRef.current || sseRef.current) return;
          void tryOpenSse();
        }, decision.retryInMs);
      };
    };

    const engageHttpPollFallback = (why: string) => {
      if (httpFallbackRef.current) return;
      console.warn(`[Player WS] engaging 5s HTTP fallback poll (reason: ${why})`);
      httpFallbackRef.current = setInterval(() => fetchContent(), 5_000);
    };

    const connect = () => {
      // Always clear timers from prior attempt before opening a new socket.
      clearTimers();
      try {
        // ALWAYS the DIRECT origin (2026-11-14). The same-origin gateway is
        // Vercel, which cannot carry a WebSocket — `proxy.ts` documents the
        // design as "the player keeps WS direct". Built from `getApiRoot()`,
        // a gateway-mode screen dialled the web origin, so every redial
        // failed and the push channel stayed dead until the page reloaded
        // (gateway mode never reverts mid-session): Houston Menu Board Left
        // 2026-11-13, 4.5 h with zero dials reaching the API while its HTTP
        // control plane ran through the gateway. A direct dial costs nothing
        // when direct is truly unreachable (it fails and the SSE/HTTP ladder
        // takes over, as before) and restores the push channel the moment
        // the blip that caused the switch is over.
        const wsUrl = getDirectApiRoot().replace(/^http/, 'ws') + '/realtime';
        console.log('[Player WS] Connecting to', wsUrl, `(attempt ${wsPolicyRef.current.failCount() + 1})`);
        const ws = new WebSocket(wsUrl);
        wsRef.current = ws;
        wsAuthOkRef.current = false;

        ws.onopen = () => {
          // 2026-08-30 (reliability program W1-5) — a TCP `open` is NOT a
          // working realtime channel; only AUTH_OK is. The failure counter
          // used to reset here, so a dead credential looped
          // open(0)→AUTH_FAIL→close(1) forever and the ≥3-failure SSE/HTTP
          // fallback never engaged. The counter now resets — and the
          // SSE/HTTP fallbacks now tear down — in the AUTH_OK branch of
          // onmessage instead.
          wsPolicyRef.current.onTcpOpen();
          lastWsMessageAtRef.current = Date.now();
          // FIX (player-007): detect signed-token absence and warn the
          // operator instead of silently degrading to HTTP polling. In
          // production with DEV_WS_ALLOW unset/false the server will
          // reject `dev_*` tokens, so real-time emergency events stop
          // arriving on this socket. The HTTP polling fallback still
          // covers life-safety (5–10s cadence) but the operator deserves
          // a clear "kiosk needs re-pairing" prompt instead of guessing
          // why their drill went 8s slower than expected.
          const signedToken = getDeviceToken();
          const tok = signedToken || (tenantIdRef.current ? `dev_${screenId}_${tenantIdRef.current}` : `dev_${screenId}_unknown`);
          const devWsAllow = process.env.NEXT_PUBLIC_DEV_WS_ALLOW === 'true';
          if (!signedToken && !devWsAllow) {
            console.warn('[Player WS] No signed device JWT available — server will reject dev_ token in prod. Banner surfaced.');
            setUnsignedWsTokenWarning(true);
          } else if (signedToken) {
            // Recovered (e.g. user re-paired): clear the banner.
            setUnsignedWsTokenWarning(false);
          }
          console.log('[Player WS] Connected — sending HELLO');
          ws.send(JSON.stringify({ event: 'HELLO', data: { token: tok } }));
          heartbeatRef.current = setInterval(() => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ event: 'HEARTBEAT', data: {} }));
              // Dead-connection detector: if we haven't heard ANYTHING (incl
              // pong) in 60s, force a reconnect. Some proxies silently drop.
              if (Date.now() - lastWsMessageAtRef.current > 60_000) {
                console.warn('[Player WS] Silent for 60s — force reconnect');
                ws.close();
              }
            }
          }, 15_000);
          // Frame-locked sync — TIME_PING sampler. A cheap 200ms
          // bookkeeping tick: sends a clock-sync ping only while the
          // manifest has sync enabled — burst of 10 at ~200ms spacing
          // after AUTH_OK (locks the clock in ~2s), then 1 ping / 20s
          // steady-state (crystal drift is ~0.4ms per 20s — see
          // docs/research/2026-07-28-multiscreen-sync/00-DESIGN.md §4).
          // Disabled screens pay one ref-read per tick and send nothing.
          if (syncPingTimerRef.current) clearInterval(syncPingTimerRef.current);
          syncPingTimerRef.current = setInterval(() => {
            if (!syncConfigRef.current.enabled) return;
            if (ws.readyState !== WebSocket.OPEN) return;
            const st = syncPingStateRef.current;
            const mono = performance.now();
            // Adaptive cadence (tier-1): a pristine wired clock pings
            // every 30s; a jittery WiFi clock fights back at 5s. The
            // clock itself recommends the interval from its live
            // uncertainty.
            const spacing = st.burstRemaining > 0
              ? 180
              : (syncClockRef.current?.recommendedPingIntervalMs(mono) ?? 20_000);
            if (mono - st.lastPingAtMono < spacing) return;
            if (st.burstRemaining > 0) st.burstRemaining--;
            st.lastPingAtMono = mono;
            try {
              ws.send(JSON.stringify({ event: 'TIME_PING', data: { t0: mono } }));
            } catch { /* socket raced closed — reconnect path handles it */ }
          }, 200);
        };

        ws.onmessage = (event) => {
          lastWsMessageAtRef.current = Date.now();
          try {
            const msg = JSON.parse(event.data as string);
            console.log('[Player WS] Received:', msg.type);

            // Capture server-time offset at AUTH_OK. Android signage
            // devices often ship without NTP sync and can drift minutes
            // from wall-clock; without this the staleness gate below
            // would drop every emergency event on a wrong-clock kiosk.
            // The offset is "what to ADD to local Date.now() to match
            // the server's clock".
            // 2026-07-25 — FIELD-NAME MISMATCH. The gateway frames every message
            // as { type, payload, idempotencyKey, timestamp } and puts serverTime
            // in `payload` — this read `msg.data`, which never exists. The
            // optional chaining made it fail silently, so the offset stayed 0 and
            // the ±30s freshness gate below dropped EVERY signed emergency push on
            // a clock-skewed kiosk (Android signage boxes routinely boot without
            // NTP). Those screens fell back to slow HTTP polling during a
            // lockdown. Read `payload`, keeping `data` as a defensive fallback.
            // 2026-08-30 (reliability program W1-5) — AUTH_OK is the ONLY
            // event that resets the WS failure streak and stands down the
            // SSE/HTTP fallbacks (they used to stand down on TCP open,
            // before auth had proven anything).
            if (msg.type === 'AUTH_OK') {
              wsPolicyRef.current.onAuthOk();
              wsAuthOkRef.current = true;
              setWsDegraded(false);
              if (httpFallbackRef.current) { clearInterval(httpFallbackRef.current); httpFallbackRef.current = null; }
              // The WS owns realtime again: cancel any pending SSE re-open
              // (sseRecovery.ts) and end the SSE failure streak with it.
              if (sseRetryRef.current) { clearTimeout(sseRetryRef.current); sseRetryRef.current = null; }
              sseFailCountRef.current = 0;
              if (sseRef.current) {
                try { sseRef.current.close(); } catch { /* swallow */ }
                sseRef.current = null;
              }
            }
            // AUTH_FAIL — the server rejected our device token at the
            // application layer (it closes 4001 right after). Feed the
            // credential recovery machine: one controlled re-register, then
            // the reconnect (scheduled by onclose) authenticates with the
            // fresh token. The policy counts the FAIL+close pair as one
            // failure, so three rejected connects genuinely reach the
            // SSE/HTTP fallback ladder.
            if (msg.type === 'AUTH_FAIL') {
              wsPolicyRef.current.onAuthFail();
              console.warn('[Player WS] AUTH_FAIL from server — attempting credential recovery');
              void attemptCredentialRecovery('ws-auth-fail');
              return;
            }

            const authServerTime =
              (msg?.payload as any)?.serverTime ?? (msg as any)?.data?.serverTime;
            if (msg.type === 'AUTH_OK' && typeof authServerTime === 'number') {
              const srv = authServerTime as number;
              serverClockOffsetRef.current = srv - Date.now();
              noteServerClockMeasured(serverClockOffsetRef.current);
              if (Math.abs(serverClockOffsetRef.current) > 5000) {
                console.warn('[Player WS] Large clock skew detected — offset=', serverClockOffsetRef.current, 'ms');
              }
              // Frame-locked sync: fresh socket → fresh clock burst
              // (the 200ms sampler in onopen drains this counter).
              syncPingStateRef.current.burstRemaining = 10;
            }

            // Frame-locked sync — TIME_PONG carries our echoed t0
            // (performance.now() at send) + the server's Redis-aligned
            // serverNow. Feed the Cristian estimator and stop: it's a
            // control reply like AUTH_OK, nothing else consumes it.
            if (msg.type === 'TIME_PONG') {
              const p: any = (msg as any)?.payload ?? (msg as any)?.data ?? {};
              if (typeof p.serverNow === 'number' && typeof p.t0 === 'number') {
                if (!syncClockRef.current) syncClockRef.current = new SyncClock();
                syncClockRef.current.addSample(p.serverNow, p.t0, performance.now());
              }
              return;
            }

            // ─── Audit fix #2: client-side replay + freshness gate ───
            // The full HMAC signature uses a server-only secret we
            // intentionally don't ship to the player (would defeat the
            // purpose). What we CAN enforce client-side:
            //   1. Reject events older than 30s (server signs with a 10s
            //      window, this is the loose client-side equivalent).
            //   2. Reject duplicate eventIds (replay protection).
            //   3. Sensitive events (OVERRIDE / TENANT_CHANGED) MUST carry
            //      a signature field — we don't verify it here, but its
            //      absence means the message didn't even pass through the
            //      signer service and is rejected outright.
            // Full asymmetric verification requires per-tenant Ed25519
            // keys issued at pair time — slated as a follow-up.
            //
            // FIX (player-006): ALL_CLEAR is intentionally NOT in this set.
            // A clock-skewed kiosk that boots after lockdown has been
            // cleared could otherwise drop the ALL_CLEAR for arriving
            // before AUTH_OK (no clock offset captured yet) and stay
            // stuck on the lockdown screen until the next manifest poll
            // (5–10 s) catches up. ALL_CLEAR is the safest possible
            // message — losing it has worse consequences than a brief
            // acceptance window. Trust + verify rather than fail-closed:
            // we still pass the message through the same OVERRIDE-type
            // sanity logic (cacheEmergency(null), setActiveEmergency(null))
            // and the next 10s poll re-confirms via /emergency/status.
            // 2026-05-26 P0-3 — Sprint 5 emergency messages (SOS,
            // TEXT_BROADCAST, MEDIA_ALERT) are signed at
            // emergency.controller.ts:739/821/907 and travel the same
            // life-safety pub/sub channel as OVERRIDE — they MUST go
            // through the same signature + freshness gate, not just
            // be trusted on type.
            //
            // R-04 (2026-08-01): this block used to live inline HERE ONLY, so
            // the SSE fallback consumer enforced none of it. It is now the
            // shared `checkSensitivePush` (pushGate.ts), called identically
            // from the SSE `handle()` wrapper below, sharing this same
            // `recentEventIdsRef` LRU so a frame replayed on the OTHER
            // transport is caught too.
            const wsVerdict = checkSensitivePush(msg, {
              seenEventIds: recentEventIdsRef.current,
              serverClockOffsetMs: serverClockOffsetRef.current,
            });
            if (!wsVerdict.accepted) {
              // See the SSE gate above: the literal "dropped stale/future
              // event" phrase is what the P0-1 freshness guard counts.
              console.warn(
                `[Player WS] dropped ${
                  wsVerdict.reason === 'stale'
                    ? 'stale/future event'
                    : `${wsVerdict.reason} sensitive event`
                }:`,
                msg.type, msg.eventId, 'ts=', msg.timestamp,
                'offset=', serverClockOffsetRef.current,
              );
              if (wsVerdict.reason === 'stale') recoverFromStaleDrop('WS');
              return;
            }
            // SECURITY (life-safety): ALL_CLEAR no longer optimistically drops
            // the active emergency. Previously a single ALL_CLEAR message
            // cleared the lockdown overlay *before* re-confirming with the
            // server — so a spoofed ALL_CLEAR could cancel a REAL lockdown for
            // a window. Now the authenticated manifest is the SOLE arbiter of
            // emergency state: ALL_CLEAR just triggers fetchContent() below,
            // and fetchContent() clears the alert ONLY if the server-of-record
            // manifest reports allClear/NONE (see the manifest.emergency block
            // ~L2540). A forged ALL_CLEAR therefore can't drop a real alert —
            // the re-fetch re-asserts it. Combined with the server-side HMAC
            // verify at the Redis fan-out gate (redis.service handleRedisMessage),
            // a forged ALL_CLEAR can't even reach the player in the first place.
            // Clearing stays prompt for a genuine all-clear because the trigger
            // endpoint sets Tenant.emergencyStatus=NONE before publishing, so
            // the immediate fetchContent() sees the cleared state.
            // Audit fix #6: kiosk was re-paired by an admin to a different
            // tenant (likely physically moved between buildings or districts).
            // Wipe every piece of tenant-scoped local state and reset to the
            // pairing screen so the new tenant's content can't be served from
            // disk before re-pair completes.
            //
            // R-05 (2026-08-01, consumer half): this teardown used to run
            // WITHOUT reading `payload.screenId`, even though the server signs
            // one — so ONE frame de-provisioned every screen that received it,
            // and recovery needed a human at each kiosk. Require an exact match
            // against this screen's own id and fail CLOSED (missing/unknown
            // screenId ⇒ ignore the message entirely).
            if (msg.type === 'TENANT_CHANGED') {
              if (!isTenantChangeForThisScreen(msg, screenId)) {
                console.warn(
                  '[Player WS] ignored TENANT_CHANGED not addressed to this screen —',
                  'target=', (msg.payload as any)?.screenId, 'self=', screenId,
                );
                return;
              }
              deviceTokenSession.invalidate();
              try { localStorage.removeItem('edu_device_fp'); } catch {}
              try { clearOfflineManifests(localStorage); } catch {}
              try { localStorage.removeItem('edu_emergency_cache_v1'); } catch {}
              // Ask the SW to clear both cache tiers so disk is clean for the
              // new tenant.
              try {
                getServiceWorkerContainer()?.controller?.postMessage({ type: 'CLEAR_CACHE', tier: 'all' });
              } catch {}
              // Ask the native shell (if present) to wipe USB cache + reload.
              const nativeReloading = nativeFire('unpair');
              if (!nativeReloading) deviceTokenSession.resume();
              // An authenticated unpair: this screen is setup glass again.
              glassShownRef.current = false;
              setGlassShown(false);
              setActiveEmergency(null);
              setPhase('registering');
              return;
            }
            if (msg.type === 'SYNC' || msg.type === 'OVERRIDE' || msg.type === 'ALL_CLEAR') {
              // EMERGENCY INTERLOCK (2026-08-13) — raise the native display
              // hold the instant an OVERRIDE lands, ahead of the manifest
              // round-trip that confirms it. A spurious hold costs "this
              // screen won't blank for a minute"; a late hold costs a
              // lockdown alert behind a black overlay.
              //
              // ALL_CLEAR deliberately does NOT lower it. The same reasoning
              // as the block below: a forged or replayed ALL_CLEAR must not
              // be able to re-enable blanking on a screen that is still in a
              // real emergency. The hold drops when the MANIFEST says clear.
              if (msg.type === 'OVERRIDE') {
                signalDisplayEmergencyHold(true, true);
                // E-P0-01: open the confirmation window — this signed,
                // gate-passed trigger may precede its own DB commit; the
                // reconcile ladder chases the committed manifest.
                pendingOverrideConfirmRef.current = { firstAt: Date.now(), tries: 0 };
                raiseFromSignedPush(msg.payload, 'ws');
              }
              if (msg.type === 'ALL_CLEAR' && pendingOverrideConfirmRef.current) {
                // A signed all-clear supersedes a pending trigger.
                pendingOverrideConfirmRef.current = null;
                if (pendingOverrideTimerRef.current) { clearTimeout(pendingOverrideTimerRef.current); pendingOverrideTimerRef.current = null; }
              }
              // F2 (2026-08-30): OVERRIDE/ALL_CLEAR preempt an in-flight
              // normal fetch so the emergency truth isn't queued behind a
              // slow request; routine SYNC keeps plain coalescing.
              if (msg.type === 'OVERRIDE' || msg.type === 'ALL_CLEAR') {
                preemptReconcile();
              } else {
                fetchContent();
              }
            }
            // 2026-05-26 P0-3 — Sprint 5 emergency messages (SOS,
            // TEXT_BROADCAST, MEDIA_ALERT). API signs + publishes these
            // (emergency.controller.ts:739/821/907) but before this fix
            // no player handler consumed them. The EmergencyOverlay
            // component renders the matching UI; we just set the
            // pushed-message state from the WS payload. ALL_CLEAR_MESSAGE
            // (emergency.controller.ts `clearMessage`) clears ITS OWN id.
            if (msg.type === 'SOS' || msg.type === 'TEXT_BROADCAST' || msg.type === 'MEDIA_ALERT') {
              // Interlock: a pushed alert takes the glass exactly like a
              // tenant override, so the display hold goes up with it — for
              // the message the glass will show (`commitPushedMessages`).
              // 2026-10-22 — id = the signed `messageId`, never the eventId
              // (the 12 s reconcile must find it). See pushedEmergencyMessage.ts.
              // EMG-04: the message joins the held set; it never replaces a
              // more severe one.
              acceptPushedMessage(pushedEmergencyFromPayload(msg.type as 'SOS' | 'TEXT_BROADCAST' | 'MEDIA_ALERT', msg.payload, msg.eventId, pushedServerNow));
            } else if (msg.type === 'ALL_CLEAR_MESSAGE') {
              clearPushedMessageFromPush(msg.payload, 'WS');
            }
            // Sprint 13 — CTS scoreboard updates broadcast from the
            // bridge. The payload carries one CtsFullSnapshot per
            // emit; the player just stores it for downstream widget
            // consumers. Not in SENSITIVE_TYPES — a forged GAME_STATE
            // is a UX nuisance, not a safety failure (worst case: the
            // ribbon shows a wrong score for one cycle until the next
            // legit update overwrites it). Same threat tier as a
            // canvas/orientation broadcast.
            if (msg.type === 'GAME_STATE') {
              const snap = (msg.payload && (msg.payload as any).snapshot) || null;
              if (snap && typeof snap === 'object') {
                setCurrentGameState(snap);
                try {
                  // Fan out to any widget mounted outside the React
                  // tree (e.g. an iframe-rendered scoreboard) via a
                  // window-level CustomEvent — same pattern used by
                  // the touch-overlay dispatcher.
                  window.dispatchEvent(
                    new CustomEvent('edu:cts-game-state', { detail: snap }),
                  );
                } catch { /* CustomEvent unsupported — ignore */ }
              }
            }
            // Sprint 13 — CTS_MANUAL_CUE: admin / Stream Deck / mobile
            // operator manually triggered a specific celebration cue on
            // this screen. Re-route through the same window CustomEvent
            // the orchestrator's Properties-panel test buttons fire, so
            // the orchestrator (mounted full-coverage on the ribbon) just
            // works without per-source plumbing. Not in SENSITIVE_TYPES —
            // a forged manual cue is a UX nuisance, not a safety failure
            // (same threat tier as GAME_STATE).
            if (msg.type === 'CTS_MANUAL_CUE') {
              const payload = (msg.payload || {}) as { cueId?: string; team?: string };
              if (payload && typeof payload === 'object' && typeof payload.cueId === 'string') {
                try {
                  window.dispatchEvent(
                    new CustomEvent('edu:cts-celebration-preview', {
                      detail: {
                        cueId: payload.cueId,
                        team: payload.team === 'away' ? 'away' : payload.team === 'horn' ? 'horn' : 'home',
                        source: 'manual',
                      },
                    }),
                  );
                } catch { /* ignore */ }
              }
            }
            // Sprint 11 Phase B — REFRESH_WEB: admin pushed a "reload
            // kiosks" command from the dashboard. Solves the chicken-
            // and-egg problem of "we shipped a web bundle fix but the
            // kiosks won't pick it up until they reload, and we have
            // no way to tell them to reload from afar."
            //
            // Payload shape:
            //   { scope: 'tenant'|'screen', scopeId: string,
            //     jitterMs?: number, corrId?: string }
            //
            // Per-screen pushes target one device. Per-tenant pushes
            // fan out to every kiosk — we apply a random delay
            // (0..jitterMs, default 8s) so a 1000-device fleet doesn't
            // all hit Vercel + the API simultaneously after the reload.
            // Tier-3 camera calibration — remote flash mode. Device-scoped
            // (published to our device:<id> channel), benign (visual only,
            // auto-expiring), so not in SENSITIVE_TYPES.
            if (msg.type === 'CALIBRATE_FLASH') {
              const pl = (msg.payload || (msg as any).data || {}) as any;
              if (pl?.on === true) {
                const dur = Math.max(5, Math.min(120, Number(pl?.durationSec) || 60));
                console.log('[Player] CALIBRATE_FLASH on for', dur, 's');
                setCalFlashUntil(Date.now() + dur * 1000);
              } else {
                console.log('[Player] CALIBRATE_FLASH off');
                setCalFlashUntil(null);
              }
              return;
            }

            // ── DISPLAY CONTROL (2026-08-13) ──────────────────────────
            // The operator pressed volume / brightness / blank / wake / reboot
            // on the screen card. `DisplayService.applyAction` signs this,
            // publishes it to `device:<screenId>`, audits it as `dispatched`
            // and answers the dashboard `delivered:true`. THIS ARM is what
            // makes any of that true on the glass — without it the message was
            // parsed and dropped, and the dashboard reported success for an
            // action that never happened.
            //
            // Gate + scope + dedup live in displayControl.ts (pure, tested).
            // Note the C4 asymmetry it implements: a risk-direction action
            // (BLANK / dim / REBOOT) must be signed and fresh, a WAKE is never
            // dropped by a clock check — a dark screen the operator cannot
            // recover from the dashboard is the worst outcome in this feature.
            if (msg.type === DISPLAY_CONTROL_TYPE) {
              applyDisplayControl(msg, 'WS');
              return;
            }
            // Screen diagnostics (2026-11-08): the push ride of a self-test. Benign —
            // the server accepts an answer only for its own open request id.
            if (msg.type === DIAGNOSTICS_WS_TYPE) {
              onPushedDiagnosticsRequest(msg.payload || (msg as any).data, { apiRoot: getApiRoot(), token: getDeviceToken(), screenId });
              return;
            }
            if (msg.type === 'REFRESH_WEB') {
              const pl = msg.payload || msg;
              const scope = pl?.scope;
              const scopeId = pl?.scopeId;
              const jitterMs = Math.max(0, Math.min(60_000, Number(pl?.jitterMs ?? 8000)));
              const corrId = pl?.corrId || '(no-corrid)';
              const targetsUs =
                scope === 'tenant' ||
                (scope === 'screen' && screenId && scopeId === screenId);
              if (!targetsUs) {
                console.log(`[REFRESH_WEB ${corrId}] ignored — not our scope (got ${scope}/${scopeId})`);
              } else {
                // A person's refresh lifts set-aside files (install-day false
                // positive); the wedge detector's never does.
                if (isOperatorRefresh(pl)) { try { playbackSafety().operatorReset(); } catch { /* never block a reload */ } requestDiagnosticsUpload({ has: nativeHas, call: nativeCall }); }
                // Never-interrupt (2026-10-10): a SYSTEM refresh (the wedge
                // detector sees only server-side telemetry) is declined when
                // this page can prove it is playing, painting and fetching —
                // the reload would only tear down content a customer is
                // looking at. An operator's refresh is always honoured, and a
                // screen that cannot prove its health reloads as before.
                const wsOrigin = pushRefreshOrigin(pl);
                const wsVerdict = admitRefreshNow(wsOrigin);
                if (wsVerdict.action === 'decline') {
                  console.warn(`[REFRESH_WEB ${corrId}] declined — ${wsOrigin} refresh on a provably healthy playing screen (never-interrupt)`);
                  return;
                }
                const delay = jitterMs > 0 ? Math.floor(Math.random() * jitterMs) : 0;
                console.log(`[REFRESH_WEB ${corrId}] reloading in ${delay}ms (jitter=${jitterMs}ms scope=${scope})`);
                // Brief connectivity toast so the operator-at-kiosk
                // (and anyone reviewing the screen) sees that the
                // refresh was intentional, not a crash.
                setConnectivity({
                  kind: 'reconnecting',
                  reason: REFRESHING_REASON,
                  nextRetryAt: Date.now() + delay,
                  attempt: 0,
                });
                // Deep-audit F6 (2026-08-30): this was the ONE reload path
                // with no emergency gate — a wedge-detector auto-refresh
                // landing mid-lockdown navigated the alert off the glass
                // for the page-load duration. Same posture as bundle-drift:
                // defer while an emergency (or pushed SOS/broadcast) is
                // displayed, re-check every 30 s, give up after 30 min
                // (the detector re-issues on its own cooldown).
                const fireRefresh = (attempt: number) => {
                  if (activeEmergencyRef.current || pushedEmergencyMessageRef.current) {
                    if (attempt >= 60) {
                      console.warn(`[REFRESH_WEB ${corrId}] emergency still active after 30min — dropping (detector will re-issue)`);
                      return;
                    }
                    console.log(`[REFRESH_WEB ${corrId}] emergency active — deferring reload`);
                    setTimeout(() => fireRefresh(attempt + 1), 30_000);
                    return;
                  }
                  try {
                    // AND-002 — nativeFire returns false when NO transport
                    // took the call (browser player / older APK without the
                    // method), which is exactly when we need the web
                    // fallback below. It never throws.
                    //
                    // CRITICAL (2026-06-28): a plain window.location.reload()
                    // on the NovaStar/Taurus WebView re-serves the CACHED
                    // bundle — so an operator hitting "refresh" (or the
                    // dashboard refresh-web) NEVER pulled new code, and every
                    // emergency/template fix appeared not to ship. Use the
                    // cache-busting reload (location.replace + fresh ?_v=) so
                    // refresh-web actually fetches the current bundle. This is
                    // the same helper the stale-bundle auto-reload uses.
                    void reloadUnderCover('refresh-ws');
                  } catch (e) {
                    console.warn(`[REFRESH_WEB ${corrId}] reload threw: ${(e as Error)?.message}`);
                  }
                };
                setTimeout(() => fireRefresh(0), delay);
              }
              return;
            }
            // Admin hit "Push APK update" in the dashboard. Messages are
            // fanned out to the whole tenant channel; we only act if
            // this device is actually targeted.
            //   payload.scope === 'tenant' → every kiosk in the tenant
            //   payload.scope === 'screen' + scopeId matches this screen
            // If we're NOT running inside the Android kiosk shell, the
            // bridge isn't present — plain browser players just log + no-op.
            // Manager wave 3 (#8): the dashboard's Clear quarantine for ONE screen.
            // Relayed to the companion Manager through the APK; a browser player or
            // an APK older than 1.1.66 has no such method and simply ignores it.
            if (msg.type === 'CLEAR_UPDATE_QUARANTINE') {
              const pl = msg.payload || msg;
              if (pl?.scope === 'screen' && screenId && pl?.scopeId === screenId && nativeHas('clearUpdateQuarantine')) {
                console.log(`[Player] CLEAR_UPDATE_QUARANTINE received corrId=${pl?.corrId || '(none)'}`);
                nativeFire('clearUpdateQuarantine');
              }
            }
            if (msg.type === 'CHECK_FOR_UPDATES') {
              const pl = msg.payload || msg;
              const scope = pl?.scope;
              const scopeId = pl?.scopeId;
              // 2026-04-29 — read corrId from server payload so this
              // kiosk's WS receipt logs the same trace ID the server
              // generated. Grep one corrId across Railway + Player
              // diagnostics + Manager logs to see the entire chain.
              const corrId = pl?.corrId || '(no-corrid)';
              const targetsUs =
                scope === 'tenant' ||
                (scope === 'screen' && screenId && scopeId === screenId);
              console.log(`[OTA ${corrId}] WS CHECK_FOR_UPDATES received scope=${scope} scopeId=${scopeId} targetsUs=${targetsUs}`);
              if (!targetsUs) {
                console.log(`[OTA ${corrId}] ignored — not our scope`);
              } else {
                // Operator (2026-04-27): "we should really show on
                // the device splash screen that an update is
                // happening... show the same info as i see on the
                // dashboard every step of the way." Surface the
                // overlay BEFORE the bridge call so the user at the
                // kiosk sees something happening instantly.
                // AND-002 — the capability probe stays SYNCHRONOUS so
                // `bridgeAvailable` is correct for the setOtaProgress call
                // immediately below (the overlay copy depends on it). The
                // call itself returns the APK versionName, so it goes
                // through nativeCall and its log lands a tick later; the
                // native side has already started the OTA check by then.
                const bridgeAvailable = nativeHas('checkForUpdates');
                if (bridgeAvailable) {
                  nativeCall<string>('checkForUpdates')
                    .then((v) => {
                      console.log('[Player] CHECK_FOR_UPDATES relayed to native, currentVersion=', v);
                    })
                    .catch((e) => {
                      console.warn('[Player] CHECK_FOR_UPDATES bridge call failed', e);
                    });
                } else {
                  console.log('[Player] CHECK_FOR_UPDATES ignored — no native bridge (legacy APK or browser player)');
                }
                // Show the overlay either way — operator sees that
                // the message reached the device. If bridge isn't
                // available (v1.0.4 APK), the overlay copy adapts.
                setOtaProgress({
                  startedAt: Date.now(),
                  bridgeAvailable,
                });
              }
            }
          } catch (e) {
            console.error('[Player WS] Parse error:', e);
          }
        };

        ws.onerror = (err) => {
          console.error('[Player WS] Error:', err);
          try { ws.close(); } catch {}
        };

        ws.onclose = (ev) => {
          console.log('[Player WS] Closed:', ev.code, ev.reason);
          clearTimers();
          wsPolicyRef.current.onConnectionFailure();
          // Reactive degraded flag for the emergency-poll cadence effect
          // (the old code read a ref the effect's deps never watched, so
          // the advertised 5 s degraded cadence didn't reliably engage).
          if (wsPolicyRef.current.failCount() >= 2) setWsDegraded(true);
          // Exponential backoff with full jitter: 1s, 2s, 4s, 8s, 16s, 30s max.
          // A-F9 (2026-08-30 deep audit): while a credential recovery
          // register is IN FLIGHT, an instant reconnect would re-HELLO with
          // the OLD token and burn AUTH_FAIL cycles until the register
          // lands (~4–8 s of churn). Hold the reconnect just past the
          // register's typical completion so the next connect authenticates
          // with the FRESH credential on the first try.
          const delay = credRecoveryInFlightRef.current
            ? 4_000
            : backoffMs(wsPolicyRef.current.failCount(), 1000, 30_000);
          console.log(`[Player WS] Reconnect in ~${Math.round(delay)}ms`);
          wsReconnectRef.current = setTimeout(connect, delay);

          // After 3 consecutive failures, escalate the realtime fallback
          // ladder. Phase B Sprint 11 added SSE between WS and HTTP poll.
          //
          //   WS failed 3+ times → open SSE (works through 95% of corp
          //                                    firewalls that block ws://)
          //   SSE also fails 2+ times → fall through to 5 s HTTP poll
          //
          // SSE delivers the same Redis-channel messages as WS so the
          // player code doesn't need duplicate handlers — it just dispatches
          // the same actions (SYNC → fetchContent, REFRESH_WEB → reload, ...).
          if (wsPolicyRef.current.shouldEscalateFallback() && !sseRef.current && !httpFallbackRef.current) {
            // `async` since SDE-02 (it mints a stream ticket first). Fire and
            // forget exactly as before — it owns its own error handling and
            // falls back to the HTTP poll tier internally, so awaiting here
            // would only stall the WS close handler.
            void tryOpenSse();
          }
        };
      } catch (e) {
        console.error('[Player WS] Connection failed:', e);
        wsPolicyRef.current.onConnectionFailure();
        if (wsPolicyRef.current.failCount() >= 2) setWsDegraded(true);
        wsReconnectRef.current = setTimeout(connect, backoffMs(wsPolicyRef.current.failCount(), 1000, 30_000));
      }
    };

    connect();

    // ── 1.1.51 — THE SUPERVISOR (wsSupervisor.ts; field finding 2026-10-22).
    // Every re-arm above hangs off `ws.onclose`. A socket that never reaches
    // it — CONNECTING forever behind an edge that accepted TCP and never
    // answered the upgrade, CLOSING after our own close(), OPEN but never
    // AUTH_OK'd — left the fleet with no push channel for 6–18 h and no
    // retry at all. This tick decides from the socket's state and the clock,
    // never from an event, and it never gives up.
    const abandonAndRedial = (reason: string) => {
      const ws = wsRef.current;
      if (ws) {
        // Detach first: a late close/error from the abandoned socket must not
        // double-count or arm a second reconnect.
        ws.onopen = null; ws.onmessage = null; ws.onerror = null; ws.onclose = null;
        try { ws.close(); } catch { /* already dead */ }
        wsRef.current = null;
      }
      clearTimers();
      wsAuthOkRef.current = false;
      wsAbandonsRef.current += 1;
      wsPolicyRef.current.onConnectionFailure();
      if (wsPolicyRef.current.failCount() >= 2) setWsDegraded(true);
      const delay = backoffMs(wsPolicyRef.current.failCount(), 1000, 30_000);
      console.warn(`[Player WS] supervisor: ${reason} — abandoning the socket (failures=${wsPolicyRef.current.failCount()}), redial in ~${Math.round(delay)}ms`);
      wsReconnectRef.current = setTimeout(connect, delay);
      if (wsPolicyRef.current.shouldEscalateFallback() && !sseRef.current && !httpFallbackRef.current) {
        void tryOpenSse();
      }
    };
    const supervise = () => {
      const ws = wsRef.current;
      const state = ws ? ws.readyState : null;
      const now = Date.now();
      const seen = wsSeenRef.current;
      if (seen.ws !== ws || seen.state !== state) wsSeenRef.current = { ws, state, at: now };
      const verdict = superviseWs({
        readyState: state,
        authOk: wsAuthOkRef.current,
        sinceStateChangeMs: now - wsSeenRef.current.at,
        sinceLastMessageMs: ws ? now - lastWsMessageAtRef.current : Infinity,
        reconnectArmed: wsReconnectRef.current !== null,
      });
      if (verdict.action === 'dial') {
        console.warn('[Player WS] supervisor: no socket and no reconnect armed — dialling now');
        connect();
      } else if (verdict.action === 'abandon') {
        abandonAndRedial(verdict.reason);
      } else if (pushProvesDirect({
        open: state === WebSocket.OPEN,
        authOk: wsAuthOkRef.current,
        sinceLastMessageMs: ws ? now - lastWsMessageAtRef.current : Infinity,
      })) {
        // 2026-11-15 - the way back from the gateway. This socket dialled the
        // DIRECT origin (`connect()`), authenticated there and is talking, so
        // whatever moved the HTTP control plane onto the gateway is over.
        // Offered on every tick rather than at AUTH_OK because the policy
        // measures a dwell; it is a no-op on direct and while the dwell runs.
        noteDirectOriginProven();
      }
    };
    wsSupervisorRef.current = setInterval(supervise, WS_SUPERVISOR_TICK_MS);
    // Back online (a kiosk ROM can sit offline for hours): look at once, not
    // at the next tick, and shorten a long backoff that was armed while down.
    const onOnlineKick = () => {
      if (wsReconnectRef.current && (!wsRef.current || wsRef.current.readyState === WebSocket.CLOSED)) {
        clearTimeout(wsReconnectRef.current);
        wsReconnectRef.current = setTimeout(connect, 500 + Math.random() * 1500);
        console.log('[Player WS] supervisor: network back — reconnect pulled forward');
        return;
      }
      supervise();
    };
    window.addEventListener('online', onOnlineKick);
    // Support/field observability, like __eduSyncState: what the push channel
    // is doing right now, and a kick for a drawer button or a console.
    (window as any).__eduRealtime = {
      state: () => ({
        readyState: wsRef.current?.readyState ?? null,
        authOk: wsAuthOkRef.current,
        failCount: wsPolicyRef.current.failCount(),
        reconnectArmed: wsReconnectRef.current !== null,
        sinceLastMessageMs: Date.now() - lastWsMessageAtRef.current,
        abandons: wsAbandonsRef.current,
        sseOpen: !!sseRef.current,
        httpFallback: !!httpFallbackRef.current,
      }),
      kick: () => supervise(),
    };

    return () => {
      clearTimers();
      if (wsSupervisorRef.current) { clearInterval(wsSupervisorRef.current); wsSupervisorRef.current = null; }
      window.removeEventListener('online', onOnlineKick);
      try { delete (window as any).__eduRealtime; } catch { /* non-configurable in an odd ROM */ }
      if (httpFallbackRef.current) { clearInterval(httpFallbackRef.current); httpFallbackRef.current = null; }
      if (sseRetryRef.current) { clearTimeout(sseRetryRef.current); sseRetryRef.current = null; }
      if (sseRef.current) {
        try { sseRef.current.close(); } catch {}
        sseRef.current = null;
      }
      if (wsRef.current) {
        wsRef.current.onclose = null;
        try { wsRef.current.close(); } catch {}
        wsRef.current = null;
      }
    };
  }, [phase, screenId, fetchContent]);

  // ─── CRITICAL: Emergency polling fallback ───
  // WebSocket is the primary channel, but for life-safety alerts we CANNOT
  // rely on a single transport. Adaptive cadence: 5s when emergency is active
  // OR WebSocket is degraded (≥2 consecutive WS failures), otherwise 10s.
  // Deep-audit F7 (2026-08-30): depend on the PRIMITIVE, not the object —
  // applyManifest builds a fresh `em` literal every poll, so an object dep
  // tore this interval down and rebuilt it on every emergency poll (5 s
  // cadence became 5 s + latency, with phase drift).
  //
  // ── 2026-09-02 (efficiency audit P0-2) — WHAT THIS TICK NOW DOES ────────
  // The cadence above is unchanged. What changed is the REQUEST: this used to
  // call `fetchContent()` — a full manifest build — on every tick, measured
  // in production at 45.5 % of all API traffic and, at 1 000 screens, ~8 640
  // manifest builds per screen per day almost all of which answered "nothing
  // happened". It now polls `GET /screens/:id/emergency-rev`, a device-authed
  // request the API answers from Redis + memory with ZERO database work, and
  // reconciles the manifest only when the revision actually moves.
  //
  // NOTHING about emergency delivery weakened. Both independent paths are
  // untouched (signed WS/SSE push, and the manifest as the sole arbiter of
  // lockdown), the cadence is identical, and every failure mode of the new
  // request resolves to the OLD behaviour — a full `fetchContent()` on this
  // same tick. A revision endpoint that is broken, 500ing, unauthorized, or
  // absent from this deploy entirely therefore cannot delay an alert; it can
  // only cost the traffic we used to spend anyway. The decision table is in
  // `emergencyRev.ts` and unit-tested there.
  const emergencyActive = !!activeEmergency;
  // The server's last-known alert state for this screen. State, not a ref, so
  // it re-arms the interval at the fast cadence — and it only ever RAISES the
  // cadence: it never clears an overlay, never suppresses a fetch, and is
  // never treated as evidence about what is on glass (player rule 11).
  const [revServerActive, setRevServerActive] = useState(false);
  /** Revision in force when this player last successfully reconciled. */
  const lastAppliedRevRef = useRef<string | null>(null);
  /** Consecutive 429s from our own per-screen floor. */
  const revThrottleStrikesRef = useRef(0);
  /** Single-flight: a slow revision poll must never stack ticks. */
  const revPollInFlightRef = useRef(false);
  useEffect(() => {
    if (phase !== 'playing' || !screenId) return;
    // 2026-08-30 (reliability program) — `wsDegraded` is reactive state fed
    // by the WS policy. The old code read wsFailCountRef.current here, but
    // this effect's deps never included it, so the advertised 5 s degraded
    // cadence only engaged if phase/emergency happened to churn the effect.
    const cadence = revPollCadenceMs({
      emergencyOnGlass: emergencyActive,
      pushDegraded: wsDegraded,
      serverActive: revServerActive,
    });

    /**
     * Has a schedule window opened or closed under us since the manifest we
     * applied? The server cannot see fine-grained daysOfWeek/timeStart
     * windows (they are evaluated player-side from fields inside the
     * payload), so an unchanged revision is not permission to ignore one.
     * Purely local — no network.
     */
    const localWindowEdge = (): boolean => {
      const applied = lastAppliedManifestRef.current;
      if (!applied) return false;
      try {
        return windowSignature(applied.playlists, new Date(), screenTimeZoneRef.current) !== appliedWindowSigRef.current;
      } catch {
        return false;
      }
    };

    const tick = async () => {
      if (revPollInFlightRef.current) return;
      revPollInFlightRef.current = true;
      let outcome: RevPollOutcome;
      try {
        const token = getDeviceToken();
        if (!token) {
          // No device credential in this context (preview handoff, mid
          // re-pair). `fetchContent` owns the full token-resolution chain
          // AND the single controlled 401 recovery — never duplicate either
          // here (player rules 2 + 3).
          outcome = { kind: 'unavailable', reason: 'no-device-token' };
        } else {
          const baseline = lastAppliedRevRef.current;
          // Bounded ACROSS THE BODY READ (player rule 4): a 200-then-stalled
          // body would otherwise wedge this poll for the life of the page.
          const { res, json } = await requestControlPlane(
            `${getApiRoot()}${emergencyRevPath(screenId)}`,
            {
              headers: {
                Authorization: `Bearer ${token}`,
                ...(baseline ? { 'If-None-Match': baseline } : {}),
              },
              cache: 'no-store',
            },
            8_000,
          );
          outcome = classifyRevPoll(baseline, {
            status: res.status,
            body: json,
            etag: res.headers.get('etag'),
          });
        }
      } catch (e) {
        // Network error, abort, DNS, TLS — all the same answer: we learned
        // nothing, so reconcile the way we did before this endpoint existed.
        outcome = {
          kind: 'unavailable',
          reason: `fetch-failed:${(e as Error)?.name || 'error'}`,
        };
      } finally {
        revPollInFlightRef.current = false;
      }

      revThrottleStrikesRef.current =
        outcome.kind === 'throttled' ? revThrottleStrikesRef.current + 1 : 0;

      if (outcome.kind === 'unchanged' || outcome.kind === 'changed') {
        if (outcome.active !== revServerActive) setRevServerActive(outcome.active);
      }

      const action = decideRevAction({
        outcome,
        emergencyOnGlass: !!activeEmergencyRef.current,
        windowEdge: localWindowEdge(),
        throttleStrikes: revThrottleStrikesRef.current,
      });

      // ── RAISE FAST PATH (P0-7 #2, 2026-09-05) ─────────────────────────
      // MEASURED: with Redis down, a lockdown took p50 7.6 s / p95 21.7 s /
      // max 45.1 s to reach 1 000 screens, because every screen answered the
      // moved revision with a full emergency-manifest fetch and the herd
      // queued (`P0-7-load-test.md` §5.6). When the server can raise from
      // state it already holds it now puts the alert in THIS response, and
      // the screen goes red on the round trip it was making anyway.
      //
      // It is the SAME contract as a WS/SSE push, not a new one: the same
      // signed `OVERRIDE` envelope, the same `checkSensitivePush` gate, the
      // same `recentEventIdsRef` replay LRU shared across every transport.
      // The only difference is the wire it arrived on.
      //
      // FRESHNESS IS DELIBERATELY NOT ENFORCED HERE, and that is the one
      // divergence worth stating plainly. The gate's ±30 s window is measured
      // against `serverClockOffsetMs`, which is learned from AUTH_OK — and a
      // screen in the exact failure this exists for (bus down, WS never
      // authenticated) has an offset of 0. A signage box booted without NTP
      // would then reject the fresh alert minted for its own request. The
      // envelope was minted in the response to THIS device-authenticated
      // TLS request, so replay is not the threat model the window addresses;
      // signature-present + eventId dedup are kept, and the worst case
      // remains a spurious RAISE that the manifest fetch below clears.
      //
      // RAISE ONLY (player rule 11): no envelope means nothing — only the
      // server-of-record manifest RELEASES an alert — and we never overwrite
      // an alert already on the glass.
      if (outcome.kind === 'changed' && outcome.alert && !activeEmergencyRef.current) {
        const env = outcome.alert as { signature?: unknown; eventId?: unknown };
        const raised = alertFromRevEnvelope(outcome.alert);
        const signed = typeof env.signature === 'string' && env.signature.length > 0;
        const fresh = rememberEventId(recentEventIdsRef.current, env.eventId, Date.now());
        if (raised && signed && fresh) {
          console.warn(`[Player rev] RAISING ${raised.type} from the revision poll (no manifest yet)`);
          // Order copied from applyManifest's emergency block: hold first,
          // then state, then cache — so a crash between steps still leaves
          // the screen held rather than blanked.
          signalDisplayEmergencyHold(true, true);
          // E-P0-01 window, exactly as the WS OVERRIDE handler opens it: this
          // signed trigger may precede its own DB commit, so the reconcile
          // ladder chases the committed manifest.
          pendingOverrideConfirmRef.current = { firstAt: Date.now(), tries: 0 };
          raiseFromSignedPush(outcome.alert, 'rev', raised);
        } else if (!signed) {
          console.warn('[Player rev] dropped unsigned alert envelope');
        }
      }

      // Diagnostics that state only what is proven: the last outcome, its
      // reason, and whether we reconciled because of it. No claim about what
      // is on the glass (player rule 10).
      try {
        (window as unknown as Record<string, unknown>).__eduRevState = {
          outcome: outcome.kind,
          reason: action.reason,
          appliedRev: lastAppliedRevRef.current,
          serverActive: revServerActive,
          at: new Date().toISOString(),
        };
      } catch { /* diagnostics only */ }

      if (!action.fetch) return;
      if (outcome.kind !== 'unchanged') {
        console.log(`[Player rev] reconciling — ${action.reason}`);
      }

      const okBefore = lastManifestOkAtRef.current;
      // Emergency preempt lane (deep-audit F2) for a change that concerns an
      // alert — same treatment OVERRIDE / ALL_CLEAR get. Everything else
      // rides the single-flight gate's plain coalescing (player rule 4).
      await (action.preempt ? preemptReconcile() : fetchContent());

      // Re-baseline ONLY on a reconcile that actually reached the server. If
      // the manifest fetch failed we must keep the old baseline, or the next
      // poll would 304 forever against a revision whose content we never
      // applied — the "ONLINE and content-dead" shape the 1.1.6 program
      // existed to kill.
      if (outcome.kind === 'changed' && lastManifestOkAtRef.current > okBefore) {
        lastAppliedRevRef.current = outcome.rev;
      }
    };

    emergencyPollRef.current = setInterval(() => { void tick(); }, cadence);
    return () => {
      if (emergencyPollRef.current) {
        clearInterval(emergencyPollRef.current);
        emergencyPollRef.current = null;
      }
    };
  }, [
    phase,
    screenId,
    fetchContent,
    preemptReconcile,
    emergencyActive,
    wsDegraded,
    revServerActive,
  ]);

  // ─── Cycle through slides ───
  // 2026-05-04 — Goodview / Chromium 95 / older Android System WebView
  // bulletproofing. THIRD attempt at this bug.
  //
  // Symptoms over time:
  //   - "carousel 1→2→1 loop"     (ee28970, fixed for modern Chromium)
  //   - "stuck on slide 1, never advances on Goodview Chromium 95"
  //     (fed6313, fixed playlist-ref churn via stable string sig)
  //   - "force quit + relaunch, same issue, yodeck and optisigns work"
  //     (THIS COMMIT — replace the fragile setTimeout pattern entirely)
  //
  // Why setTimeout was wrong:
  //   - setTimeout is throttled aggressively on older Android System
  //     WebView builds, especially when the WebView thinks the page
  //     is "idle" (no user input, fixed background, no animations
  //     visible to the OS).
  //   - Single setTimeout(N) means: if the OS skips this single
  //     callback for any reason (GC, background throttle, JS thread
  //     contention from image decode), the slide NEVER advances.
  //   - useEffect cleanup fires on every dep-change re-render, which
  //     resets the timer. Even with the stable-string fix from
  //     fed6313, edge cases (manifest refetch coinciding with the
  //     timer's tail end) could still kill the single setTimeout.
  //
  // Why this version is bulletproof:
  //   - Uses a setInterval heartbeat ticking every 500ms. Even if
  //     individual ticks are throttled, the next one self-corrects.
  //   - Each tick computes `Date.now() - slideStartedAtRef.current`
  //     and advances when elapsed >= duration. So if the OS skips
  //     5 consecutive ticks (unlikely but possible on a stressed
  //     kiosk), the next tick that fires WILL detect the elapsed
  //     duration and advance immediately.
  //   - slideStartedAtRef tracks WHEN the current slide started.
  //     Reset on every advance OR when sorted/playlist changes.
  //   - Refs (not state) hold the loop-relevant data so the interval
  //     callback always reads the latest values without re-creating
  //     the interval on every render.
  //
  // This is the same pattern Yodeck/OptiSigns use under the hood:
  // a single self-correcting interval, not a one-shot setTimeout.
  const playlistItemsSig = useMemo(() => {
    if (!playlist?.items?.length) return '';
    return playlist.items
      .map((i: any) => `${i.sequenceOrder}|${i.durationMs}|${i.manifestKey || i.id}|${i.contentVersion || ''}`)
      .join('||');
  }, [playlist]);
  // A held sync slot keeps the LAST SHOWN slide on glass — of THIS item set.
  // A different set means that index names different content: forget it.
  useEffect(() => { setRecentShown([]); }, [playlistItemsSig]);

  // Refs the heartbeat reads — kept fresh by the render-time mirror below.
  const slideStartedAtRef = useRef<number>(Date.now());
  // The last press on a touch template's slide (templates mixed into
  // playlists, 2026-12-11) — which slide, and when (Date.now()).
  const templateSlideTouchRef = useRef<{ id: string; at: number } | null>(null);
  const sortedItemsRef = useRef<any[]>([]);
  const currentIndexRef = useRef<number>(0);

  // Mirror render-time values into refs so the interval callback can
  // read the latest snapshot without restarting the interval.
  useEffect(() => {
    sortedItemsRef.current = playlist?.items
      ? [...playlist.items].sort((a: any, b: any) => a.sequenceOrder - b.sequenceOrder)
      : [];
    currentIndexRef.current = currentIndex;
  });

  // Reset the slide-started timestamp whenever the active slide changes
  // OR the playlist content changes. Without this, advancing to slide 2
  // would inherit slide 1's start time, immediately re-fire the advance,
  // and skip slide 2 entirely.
  // A LAYOUT effect (2026-10-31), so it stays ORDERED BEFORE the decoded-image
  // check below in the same pre-paint phase: with the check pre-paint and this
  // reset post-paint, a staged emergency board painted first and then showed
  // the protective surface for one task (seen in the instant-board e2e).
  useLayoutEffect(() => {
    slideStartedAtRef.current = Date.now();
    setMediaReady(false);
  }, [currentIndex, playlistItemsSig]);

  // ── "Loading content" on a screen that IS playing (2026-09-28) ─────────
  // The reset above is right for a video or a web page — they remount when
  // their slide comes round and report themselves (`onPlaying` / `onLoad`).
  // An IMAGE does not: every image of the playlist is mounted at once and only
  // its opacity changes, so after the first advance each one is already loaded
  // and never fires `load` again. `mediaReady` then stayed false for the rest
  // of the show, the render proof said `idle:content-loading`, and the whole
  // fleet's image slideshows read "Loading content" on the dashboard (commit
  // 12d65e8dd, 2026-09-24, introduced the flag). Ask the browser instead: the
  // slide on glass is ready when ITS picture is decoded. Declared AFTER the
  // reset so, within one commit, this wins over the `false` above.
  // A LAYOUT effect (2026-10-31): a picture already decoded (a staged
  // emergency board's, pre-warmed) is complete the moment its element is
  // inserted, and this runs before the browser paints — so the emergency
  // board's first frame is the board, never the protective surface for the
  // one frame the post-paint effect used to cost. Blink starts a new
  // element's load in a microtask, so ITS `complete` is still false here even
  // for a memory-cached picture (WebKit answers true); the WARM element that
  // decoded the same URL is the proof then — the new element paints from the
  // same decoded bitmap before the next frame.
  useLayoutEffect(() => {
    if (displayIndex === null) return;
    const it: any = sorted[displayIndex];
    if (!it || !String(it.asset?.mimeType || '').startsWith('image/')) return;
    const slide = findSlideImage(String(it.id));
    const warmDecoded = !!slide && !!playlist?.isEmergency &&
      warmBoardImagesRef.current.images.some((w) => w.src === slide.src && isImageLoaded(w));
    if (isImageLoaded(slide) || warmDecoded) setMediaReady(true);
  }, [displayIndex, currentIndex, playlistItemsSig, sorted, playlist?.isEmergency]);

  // Clear the all-broken-assets failure tracker whenever the manifest
  // delivers a genuinely different item set (republish, edit, or a fresh
  // playlist after the outage that caused the failures is fixed). A
  // republish deserves a clean slate rather than instantly re-triggering
  // "Content unavailable" off stale failure ids that no longer exist.
  useEffect(() => {
    assetsFailedTrackerRef.current.reset();
    setAllAssetsFailed(false);
  }, [playlistItemsSig]);

  // While showing "Content Unavailable" (every item failed), the normal
  // sorted.map() render is replaced by the fallback card, so nothing is
  // mounted to naturally retry the failing URLs (an <img>/<video> that
  // isn't in the DOM can't fire a fresh request). Without an explicit
  // retry, a TRANSIENT outage (Supabase blip, CDN hiccup) would strand
  // the kiosk on this card forever even after the origin recovers — a
  // second silent-failure mode masquerading as a fix for the first one.
  // Self-correcting retry: clear the flag every 30s so the next render
  // remounts the current item and gives it a fresh chance. If it's still
  // broken, markItemFailed immediately re-sets the flag (visually a
  // no-op — the card doesn't flicker because both states render the same
  // card); if it recovers, markItemSucceeded clears it and playback
  // resumes automatically. 30s mirrors the emergency-poll / OTA-heartbeat
  // order of magnitude elsewhere in this file — frequent enough to
  // recover promptly, far too infrequent to thundering-herd the origin.
  useEffect(() => {
    if (!allAssetsFailed) return;
    const t = setInterval(() => {
      assetsFailedTrackerRef.current.reset();
      setAllAssetsFailed(false);
    }, 30_000);
    return () => clearInterval(t);
  }, [allAssetsFailed]);
  // (No 30 s retry for `allItemsUnplayable`, deliberately — 2026-10-05: every
  // retry re-mounts the files, and a broken one shows black until its error
  // arrives — 22 s for an MP4 with no index. The card stays up through the
  // cool-off; a re-publish is tried at once.)

  useEffect(() => {
    if (phase !== 'playing' || !playlist?.items?.length) return;

    // 2026-10-24 — the SCREEN's wall clock (manifest `timeZone`), same gate as
    // the one above; the device clock is only the fallback when no zone is known.
    const isItemValid = (item: any) => isItemWindowOpen(item, new Date(), screenTimeZoneRef.current);

    // Heartbeat — fires every 500ms. Self-correcting: any single missed
    // tick is recovered by the next one. Reads sortedItemsRef +
    // currentIndexRef so it never goes stale.
    const heartbeat = setInterval(() => {
      // Frame-locked sync: while the rAF conductor is locked and driving,
      // the legacy free-run advance stands down entirely (the conductor
      // drives the legacy playlist clock). If the clock
      // ever unlocks (uncertainty blows out), syncActiveRef drops false
      // and this heartbeat resumes seamlessly — screens degrade to
      // today's free-run behavior rather than freezing.
      if (syncActiveRef.current) return;
      const sorted = sortedItemsRef.current;
      if (!sorted.length) return;
      const idx = currentIndexRef.current % sorted.length;
      const item = sorted[idx];
      if (!item) return;

      // If the current slide is not playable — the daypart filter closed
      // it, or (readiness-gated playback, 2026-09-26) its file is still
      // downloading — move to the next playable one immediately. The
      // counter is monotonic: aim it forward, never reset it.
      const playable = (i: number) => isItemValid(sorted[i]) && playableAtRef.current(i);
      if (!playable(idx)) {
        const resolved = resolveActiveCounter(currentIndexRef.current, sorted.length, playable);
        if (resolved !== null && resolved !== currentIndexRef.current) setCurrentIndex(resolved);
        return;
      }

      // Videos drive their own advance via <video onEnded>. Don't
      // tick them — the heartbeat would race the natural completion.
      if (item.asset?.mimeType?.startsWith('video/')) return;

      // Sprint 11 Phase A.5 — single-item playlist guard.
      // Operator (2026-05-12): "my Den screen keeps cycling and
      // refreshing the playlist url".
      //
      // The Den's active playlist had ONE web-page item with
      // duration_ms=10000 (10 seconds). Every 10s the heartbeat
      // called setCurrentIndex(prev => prev + 1), bumping the
      // underlying counter (0 → 1 → 2 → ...) even though
      // (idx % 1) is always 0. That triggered a state change → React
      // re-rendered the player tree → the WebpageWidget iframe
      // didn't strictly remount but the entire tree re-evaluating
      // every 10s was visible to the operator as a flash/refresh.
      //
      // Fix: when there's only one distinct item, the slide IS the
      // playlist — never advance. Same logic the video path uses
      // for solo-video playlists (isSoloPlaylist below). Counted over
      // the PLAYABLE items (2026-09-26): one ready image beside a video
      // that is still downloading is a solo slide until the video lands.
      if (countDistinctPlayable(sorted, playable) <= 1) return;

      // A visitor is using a touch template's slide: the rotation waits until
      // it has been idle for the template's idle time, then moves on at once
      // (templateSlideRules.ts, rule 2). Free-run only — this heartbeat is
      // stood down while sync drives.
      const touched = templateSlideTouchRef.current;
      if (templateSlideHeldByTouch(item, touched && touched.id === String(item.id) ? touched.at : null, Date.now())) return;

      const duration = item.durationMs || 10000;
      const elapsed = Date.now() - slideStartedAtRef.current;
      if (elapsed >= duration) {
        // Off-hours update (2026-10-10): an armed apply takes this boundary.
        if (takeUpdateBoundary()) return;
        // A playlist wrap is still live playback. Keep the page, decoded
        // media and URL overlays alive when a newer bundle is available.
        // Next PLAYABLE slot — a file still downloading is stepped over,
        // never mounted (readiness-gated playback, 2026-09-26).
        setCurrentIndex((prev) => nextPlayableCounter(prev, sorted.length, playable));
      }
    }, 500);

    return () => clearInterval(heartbeat);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, playlistItemsSig]);

  // ═══ Frame-locked sync conductor (2026-07-28) ══════════════════════════
  // docs/research/2026-07-28-multiscreen-sync/00-DESIGN.md §3+§5.
  //
  // THE INVARIANT: what is on screen is a pure function of (playlist,
  // syncedNow). Every screen in the group evaluates resolveTimeline()
  // against the same shared clock and lands on the same slide within a
  // frame — no GO commands, no leader, reboots rejoin in phase.
  //
  // A rAF loop (not setInterval) so the flip decision runs on the frame
  // containing the boundary: flip precision ≤1 frame. Every tick:
  //   1. clock unlocked (uncertainty > gate)? → stand down; the legacy
  //      heartbeat keeps free-running exactly as today. Self-healing in
  //      both directions.
  //   2. resolve the timeline at syncedNow (+ per-screen trim). A small
  //      FLIP_LEAD makes the React commit land ON the boundary frame
  //      rather than one after it.
  //   3. index changed? → advance the monotonic counter congruently
  //      (advanceCounterTo — consumers all read % N, and the +1 preload
  //      contract keeps working). Deployment changes never reload a live loop.
  //
  // A stalled/frozen tab self-corrects on the next frame that runs — the
  // conductor can jump multiple items forward (or effectively "rewind" by
  // forward-wrap), which the legacy elapsed-timer could never do.
  useEffect(() => {
    // The ref is what every tick/servo reads; the state mirror is what the
    // render reads (hold-vs-skip for an unready slot). Written on change only.
    const setSyncActive = (active: boolean) => {
      if (syncActiveRef.current === active) return;
      syncActiveRef.current = active;
      setSyncLocked(active);
    };
    if (phase !== 'playing' || !syncEnabled) {
      setSyncActive(false);
      return;
    }
    const SYNC_MAX_UNCERTAINTY_MS = 80;
    const SYNC_FLIP_LEAD_MS = 8; // ~half a 60Hz frame
    let raf = 0;
    let stopped = false;
    // The previous locked tick of the current active streak (2026-11-23):
    // its synced time and its evaluation instant (synced time + flip lead).
    // Null while the conductor stands down, so the first locked tick after a
    // (re)lock is known to be the engage snap, not a boundary crossing.
    let prevActiveT: number | null = null;
    let prevEvalT: number | null = null;
    const standDown = () => {
      prevActiveT = null;
      prevEvalT = null;
      setSyncActive(false);
    };
    const tick = () => {
      if (stopped) return;
      raf = requestAnimationFrame(tick);
      const clock = syncClockRef.current;
      const sorted = sortedItemsRef.current;
      if (!clock || !sorted.length) {
        standDown();
        return;
      }
      const mono = performance.now();
      if (!clock.isLocked(mono, SYNC_MAX_UNCERTAINTY_MS)) {
        standDown();
        return;
      }
      const serverNow = clock.now(mono);
      if (serverNow === null) {
        standDown();
        return;
      }
      const trimMs = syncConfigRef.current.trimMs;
      const t = serverNow + trimMs;
      const posNow = resolveTimeline(sorted, t);
      if (!posNow) {
        standDown();
        return;
      }
      setSyncActive(true);
      syncPosRef.current = posNow; // video servo + HUD + telemetry read this
      // Support/test observability: current sync state on window (mutated
      // in place — no allocation churn). The Playwright two-screen harness
      // and field debugging read this; it is NOT a public API.
      try {
        const dbg = ((window as any).__eduSyncState ||= {});
        dbg.locked = true;
        dbg.idx = posNow.index;
        dbg.serverNow = t;
        dbg.offsetInItemMs = posNow.offsetInItemMs;
        dbg.renderLeadMs = syncRenderLeadRef.current;
      } catch { /* SSR-safe no-op */ }
      // Tier-1 self-calibration: lead the flip DECISION by this device's
      // measured decision→paint latency so the painted frame — the thing
      // the viewer and the camera see — lands on the shared boundary. A
      // slow SoC leads more, a fast one less; glass-side alignment
      // improves automatically with zero operator involvement.
      const flipLeadMs = SYNC_FLIP_LEAD_MS + Math.max(0, Math.min(RENDER_LEAD_MAX_MS, syncRenderLeadRef.current));
      const evalT = t + flipLeadMs;
      const posFlip = resolveTimeline(sorted, evalT)!;
      const cur = currentIndexRef.current;
      const next = advanceCounterTo(cur, posFlip.index, sorted.length);
      const prevT = prevActiveT;
      const prevEval = prevEvalT;
      prevActiveT = t;
      prevEvalT = evalT;
      if (next === cur) return;
      // The start of the slot this tick resolved, in this screen's synced
      // time: the true shared boundary (on the epoch grid by construction).
      const boundaryT = evalT - posFlip.offsetInItemMs;
      // Engage snap (first locked tick, or a resync jump) vs a real boundary
      // crossing — see classifySyncFlip.
      const kind = classifySyncFlip({
        prevEvalT: prevEval,
        evalT,
        boundaryT,
        step: next - cur,
        loopDurationMs: posFlip.loopDurationMs,
      });
      // Sync wraps also keep the running document; a deploy must not
      // interrupt a live wall or move it out of phase during navigation.
      // Flip-error telemetry: offset into the new item at decision time,
      // minus the deliberate lead ≈ how late this flip is vs the shared
      // boundary. Only meaningful for a boundary crossing (2026-11-23): an
      // engage that happened to be one step used to seed the EWMA with its
      // mid-slot offset — up to a whole slot — and the dashboard's
      // "sync ±N ms" chip showed it for many flips after every boot.
      if (kind === 'boundary') {
        const err = Math.max(0, posFlip.offsetInItemMs - flipLeadMs);
        const s = syncStatsRef.current;
        s.lastFlipErrMs = err;
        s.flipErrEwmaMs = s.flipErrEwmaMs === null ? err : s.flipErrEwmaMs * 0.7 + err * 0.3;
      }
      // Flip log for the two-screen Playwright harness + field debugging.
      // Bounded to 40. Per entry (2026-11-23):
      //   kind       'engage' | 'boundary' (classifySyncFlip)
      //   boundaryT  the slot start this flip resolved, synced time
      //              (itemStartT is the same value, kept for old readers)
      //   serverT    synced time of the decision (led by leadMs on purpose)
      //   leadMs     the flip lead this decision used (8 + render lead)
      //   prevT      synced time of the previous locked tick (null at an
      //              engage) — t - prevT is the frame gap
      //   wallT      the decision instant on this device's own wall clock
      //   paintWallT / paintT  the paint, written by the double-rAF below
      // serverT/boundaryT/paintT are this screen's OWN estimate of server
      // time, so they cannot show clock-estimate error between screens;
      // wallT/paintWallT are performance.timeOrigin-based and can, wherever
      // the observer shares one wall clock (two pages on one machine).
      let flipEntry: any = null;
      try {
        const origin = typeof performance.timeOrigin === 'number' ? performance.timeOrigin : null;
        flipEntry = {
          toIdx: posFlip.index,
          kind,
          serverT: t,
          boundaryT,
          itemStartT: boundaryT,
          leadMs: flipLeadMs,
          prevT,
          wallT: origin !== null ? origin + mono : null,
          paintWallT: null,
          paintT: null,
        };
        const flips: any[] = ((window as any).__eduSyncFlips ||= []);
        flips.push(flipEntry);
        if (flips.length > 40) flips.splice(0, flips.length - 40);
      } catch { /* no-op */ }
      // Measure THIS flip's decision→paint latency: double-rAF fires
      // after the browser paints the frame containing the new slide.
      // sync/renderLead.ts owns the estimate (EWMA, a stalled sample capped
      // so one stall cannot drag the lead); persisted at most every 10s.
      // Sampled on boundary crossings only: an engage's commit mounts the
      // new slide mid-slot, often across a post-boot stall, and is not the
      // steady-state pipeline the lead calibrates. The same callback stamps
      // the paint onto the flip-log entry for every flip.
      const decisionMono = mono;
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          const paintMono = performance.now();
          if (flipEntry) {
            try {
              const origin = typeof performance.timeOrigin === 'number' ? performance.timeOrigin : null;
              flipEntry.paintWallT = origin !== null ? origin + paintMono : null;
              const paintServer = clock.now(paintMono);
              flipEntry.paintT = paintServer !== null ? paintServer + trimMs : null;
            } catch { /* no-op */ }
          }
          if (kind !== 'boundary') return;
          const nextLead = nextRenderLead(syncRenderLeadRef.current, paintMono - decisionMono);
          if (nextLead === null) return;
          syncRenderLeadRef.current = nextLead;
          const nowMono = performance.now();
          if (nowMono - syncRenderLeadSavedAtRef.current > 10_000) {
            syncRenderLeadSavedAtRef.current = nowMono;
            storeLeadMs(LS_SYNC_RENDER_LEAD, nextLead);
          }
        });
      });
      setCurrentIndex(next);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
      standDown();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, playlistItemsSig, syncEnabled]);

  // ═══════════════════════════════════════════════════════════════
  // ALL HOOKS MUST BE CALLED BEFORE ANY EARLY RETURN (Rules of Hooks).
  // The touch idle-reset + playlist memoization hooks below used to
  // live further down the file, after the phase === 'registering' /
  // 'pairing' / 'connecting' / 'offline' early returns. That caused a
  // hook-count mismatch when the player transitioned from 'pairing' to
  // 'playing' (React saw extra hooks materialize on the second render)
  // which crashed the page right after the dashboard paired the
  // screen. Moved up so every render calls the same hook sequence
  // regardless of phase.
  // ═══════════════════════════════════════════════════════════════

  // Sprint 4: Touch idle-reset for interactive templates.
  const [sceneTick, setSceneTick] = useState(0);
  const idleResetTimerRef = useRef<NodeJS.Timeout | null>(null);
  const isTouchTemplate = !!playlist?.template?.isTouchEnabled;
  const idleResetMs: number = playlist?.template?.idleResetMs ?? 60000;
  // 2026-12-11 — "Are you still there?" a few seconds before the idle return
  // (stillThereLeadMs). Only after a visitor has touched the screen since the
  // last return — an untouched kiosk never shows it. Any tap or key hides it
  // and keeps the visit (the same listeners that re-arm the idle timer).
  const [stillThere, setStillThere] = useState(false);
  const stillThereTimerRef = useRef<NodeJS.Timeout | null>(null);
  const touchedSinceReturnRef = useRef(false);
  const stillThereSeconds = Math.round(stillThereLeadMs(idleResetMs) / 1000);

  // 2026-12-11 (review) — an alert ends the visit BEFORE it paints: the
  // visitor's language and high contrast (touch-board reset) and the
  // still-there notice, from a layout effect (touchVisitNotices.ts). This
  // only READS the emergency signals the page already has; it changes
  // nothing about raising, holding or releasing an alert.
  const touchAlertUp = alertTakesScreen({
    activeEmergency,
    renderHold: emergencyRenderHold,
    playbackHold: emergencyPlaybackHold,
    pushedMessage: pushedEmergencyMessage,
    polledHeld: polledEmergencyHeld,
    polledTakeover: polledEmergencyTakeover,
    playlistIsEmergency: playlist?.isEmergency === true,
    emergencyTemplateReady,
  });
  useEndVisitOnAlert(touchAlertUp, () => setStillThere(false));

  useEffect(() => {
    if (!isTouchTemplate) return;

    const lead = stillThereLeadMs(idleResetMs);
    const reset = () => {
      if (idleResetTimerRef.current) clearTimeout(idleResetTimerRef.current);
      if (stillThereTimerRef.current) clearTimeout(stillThereTimerRef.current);
      stillThereTimerRef.current = null;
      if (lead > 0 && touchedSinceReturnRef.current) {
        stillThereTimerRef.current = setTimeout(() => setStillThere(true), idleResetMs - lead);
      }
      idleResetTimerRef.current = setTimeout(() => {
        setStillThere(false);
        touchedSinceReturnRef.current = false;
        // The visit is over: the next visitor's Back starts from the start page.
        pageNavRef.current = resetPageNav();
        setSceneTick(t => t + 1);
        // Phase D1.5 + D2 — when idle elapses, also dismiss any
        // active touch overlay, return to the home template if we
        // navigated cross-template, AND reset to the template's
        // default scene if we changed scenes within the template.
        // The "auto-return on idle" UX kiosks expect.
        setTouchOverlay(null);
        setTouchNavigatedTemplate(null);
        setCurrentSceneId(null);
        // A visitor's board-wide choices (Language picker, Accessibility
        // tray) go back too — lib/touch-board-reset.ts.
        announceTouchBoardReset();
      }, idleResetMs);
    };

    // A tap on the still-there notice is left to the notice's own onClick
    // (pointerDownHidesStillThere): hiding it here would let that same tap
    // land on the tile underneath.
    const onTouch = (e?: Event) => {
      touchedSinceReturnRef.current = true;
      if (!e || e.type !== 'pointerdown' || pointerDownHidesStillThere(e.target)) setStillThere(false);
      reset();
    };
    const onTouchAction = (e: Event) => {
      const ce = e as CustomEvent<{ type: string; target: string }>;
      if (ce.detail && (ce.detail.type === 'navigate' || ce.detail.type === 'show')) {
        setSceneTick(t => t + 1);
      }
      touchedSinceReturnRef.current = true;
      setStillThere(false);
      reset();
    };

    window.addEventListener('pointerdown', onTouch, { passive: true });
    window.addEventListener('keydown', onTouch);
    window.addEventListener('edu:touch-action', onTouchAction as EventListener);
    reset();

    return () => {
      window.removeEventListener('pointerdown', onTouch);
      window.removeEventListener('keydown', onTouch);
      window.removeEventListener('edu:touch-action', onTouchAction as EventListener);
      if (idleResetTimerRef.current) clearTimeout(idleResetTimerRef.current);
      if (stillThereTimerRef.current) clearTimeout(stillThereTimerRef.current);
      stillThereTimerRef.current = null;
      // Touch off or a new idle time: no notice left up from the old timer,
      // and the next visit starts untouched.
      setStillThere(false);
      touchedSinceReturnRef.current = false;
    };
  }, [isTouchTemplate, idleResetMs]);

  // The board this screen shows changed (another item, an alert, touch off):
  // the last visitor's board-wide choices end with it (lib/touch-board-reset.ts).
  const touchBoardId: string | null = isTouchTemplate ? (playlist?.template?.id ?? null) : null;
  useEffect(() => {
    if (!touchBoardId) return;
    return () => announceTouchBoardReset();
  }, [touchBoardId]);

  // Wave 2a (2026-06-27) — PASSIVE multi-scene auto-advance. A NON-touch
  // template with more than one POPULATED page plays itself: walk
  // currentSceneId through those pages on a timer (pageRotation.ts). Touch
  // templates advance on tap; a board with fewer than two populated pages
  // needs no timer (the renderer picks the populated one itself). The key is
  // re-derived from the CURRENT content on every render, so a revision that
  // adds, removes or reorders pages under the same template id re-arms the
  // timer at once (owner-reported bug, 2026-12-12), and a revision that only
  // edits a page keeps the running timer. A local timer only: no network, and
  // it does not take part in playlist sync. Taurus-safe (setInterval only).
  const rotationScenes: any[] | undefined = (playlist?.template as any)?.scenes;
  const rotationZones: any[] | undefined = (playlist?.template as any)?.zones;
  const pageRotationKey = rotationKey(rotationScenes, rotationZones, isTouchTemplate);
  useEffect(() => {
    if (!pageRotationKey) return;
    // The same key means the same start page and the same ordered populated
    // pages, so these captured lists give the same next page as the latest.
    const pages = rotationScenes;
    const zones = rotationZones;
    const timer = setInterval(() => {
      setCurrentSceneId((prev) => nextRotationPage({ pages, zones, requested: prev, isTouch: false }) ?? prev);
    }, PAGE_ROTATION_MS);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageRotationKey]);

  // ── Kiosk (EXTERNAL_HTML) wired-button actions ───────────────────
  // The Touch Kiosks pack runs inside a sandboxed null-origin iframe, so
  // a kiosk can't navigate the player or call our API itself. When a
  // visitor taps a [data-action] button the operator wired in the builder
  // ("When tapped…"), the in-iframe edit-shim posts {type:'educms-action',
  // key, action}. We run that action through the SAME security-gated
  // dispatcher TOUCH_POINT zones use (http-only URLs, no private IPs, no
  // javascript:). Only the player mounts this — the builder preview never
  // executes, it just previews. zoneId carries the kiosk field key so the
  // touch-analytics queue attributes the tap.
  //
  // W0-02 HARDENING (audit 2026-07-12, P0 "AI-authored JavaScript can
  // control the player"): this handler used to execute the action OBJECT
  // carried in the message, from ANY window. Now:
  //   1. `event.source` must be a board iframe WE mounted (the
  //      kiosk-frame-registry — sibling/foreign windows are rejected);
  //   2. the tapped `key` is resolved against that zone's OPERATOR-SAVED
  //      action map (config.actionOverrides). The `action` field in the
  //      message is IGNORED — an in-frame script can never supply its own
  //      action. Lossless: the shim itself only fires for keys present in
  //      the same overrides map, so every legitimately wired button still
  //      resolves.
  useEffect(() => {
    const onKioskAction = (e: MessageEvent) => {
      const d = e.data as { type?: string; key?: string; action?: unknown } | null;
      if (!d || typeof d !== 'object' || d.type !== 'educms-action') return;
      const savedActions = lookupKioskFrame(e.source);
      if (!savedActions) return; // not a frame we mounted — reject
      const key = typeof d.key === 'string' ? d.key : '';
      const action = key ? savedActions[key] : undefined;
      if (!action || typeof action !== 'object') return; // no approved key → no exec
      dispatchTouchAction(action, {
        screenId,
        tenantId,
        zoneId: `kiosk:${key}`,
      });
    };
    window.addEventListener('message', onKioskAction);
    return () => window.removeEventListener('message', onKioskAction);
  }, [screenId, tenantId]);

  // 2026-09-28 — a Touch Menu / Touch Button `url` action. The widget used to
  // `window.open` it (a kiosk escape); it now publishes `edu:touch-url` and
  // THIS turns it into the same in-place overlay every other tap uses,
  // through the one dispatcher (scheme gate, tel:/mailto: hand-off, idle-reset
  // broadcast included). The builder has no listener, so a preview click is
  // inert there.
  useEffect(() => {
    const onTouchUrl = (e: Event) => {
      const url = (e as CustomEvent<{ url?: unknown }>).detail?.url;
      if (typeof url !== 'string' || !url) return;
      dispatchTouchAction({ type: 'open-url', target: url }, { screenId, tenantId, zoneId: 'touch-url' });
    };
    window.addEventListener('edu:touch-url', onTouchUrl as EventListener);
    return () => window.removeEventListener('edu:touch-url', onTouchUrl as EventListener);
  }, [screenId, tenantId]);

  // Phase D5 — when the playlist swaps to a new template, the stale
  // currentSceneId (a scene id from the PREVIOUS template) silently
  // filters out every zone in the new template (no scene ids match).
  // Visitor saw only shared zones until idle reset fired. Reset on
  // every template-id transition so each new template starts on its
  // own default scene. (Functional audit #7, 2026-05-12.)
  useEffect(() => {
    setCurrentSceneId(null);
    pageNavRef.current = resetPageNav();
    unknownPageLoggedRef.current.clear();
  }, [playlist?.template?.id]);

  // Every content revision, not only a new template id (owner-reported bug,
  // 2026-12-12): a page the revision removed is no longer the visitor's page
  // or in their Back history; a page that still exists keeps the visit.
  const pageIdsKey = Array.isArray(rotationScenes) ? rotationScenes.map((sc: any) => sc?.id ?? '').join('|') : '';
  useEffect(() => {
    const scenes = rotationScenes;
    pageNavRef.current = reconcilePageNav(pageNavRef.current, scenes);
    setCurrentSceneId((prev) => reconcileRequestedPage(prev, scenes));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageIdsKey]);

  // Phase D5 — touch analytics shipping.
  //
  // Captures every `edu:touch-action` event into an in-memory queue
  // and flushes to POST /api/v1/analytics/touch-events every 5 s (or
  // 50 events, whichever comes first). On page hide we use
  // sendBeacon() so the last batch isn't lost when the kiosk navigates
  // or sleeps. Failures are swallowed — analytics drops are acceptable
  // on a flaky kiosk; the on-screen experience never depends on it.
  useEffect(() => {
    if (typeof window === 'undefined') return;

    interface QueuedEvent {
      templateId: string;
      zoneId?: string;
      sceneId?: string;
      actionType?: string;
      actionTarget?: string;
      clientTs: number;
    }
    const queue: QueuedEvent[] = [];
    let timer: any = null;

    const tplIdRef = () => playlist?.template?.id || null;

    const flush = async () => {
      if (queue.length === 0) return;
      // Hard-cap to 100 (matches server batch limit). Slice rather
      // than drop the queue entirely so a backlog drains over multiple
      // flushes.
      const batch = queue.splice(0, 100);
      // Server binds screenId from the JWT (req.user.sub for device
      // tokens) — the controller ignores any body screenId to defeat
      // rotation-bypass on the in-memory rate limit. We omit it here.
      const body = JSON.stringify({ events: batch });
      const url = `${getApiRoot()}/api/v1/analytics/touch-events`;
      // sendBeacon CANNOT carry an Authorization header, so the API's
      // JwtAuthGuard rejects every beacon with 401 → analytics drops
      // 100% of pagehide batches. Use fetch+keepalive instead: the
      // request survives navigation AND carries the Bearer token.
      // Modern browsers (Chrome 80+, Safari 13+, Firefox 79+, Android
      // System WebView 90+) all support keepalive: true.
      const token =
        localStorage.getItem('edu_cms_token') ||
        getDeviceToken() ||
        '';
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body,
          keepalive: true,
        });
        // 5xx → DB write failed mid-batch. Push the batch back so the
        // next flush retries it. Cap requeue depth at 2 to avoid an
        // infinite loop on a persistently broken server (events older
        // than 5 min would fall outside the clock-skew window anyway).
        if (!res.ok && res.status >= 500) {
          const stillFresh = batch.filter((e) => Date.now() - e.clientTs < 4 * 60_000);
          queue.unshift(...stillFresh);
        }
        // 4xx (e.g. 403 from a not-yet-paired device) → drop silently;
        // analytics is best-effort, retrying won't help.
      } catch {
        // Network error — push back so a later flush retries, again
        // bounded by the freshness filter.
        const stillFresh = batch.filter((e) => Date.now() - e.clientTs < 4 * 60_000);
        queue.unshift(...stillFresh);
      }
    };

    const onTouchAction = (e: Event) => {
      const ce = e as CustomEvent<{ type?: string; target?: string; zoneId?: string | null }>;
      const tplId = tplIdRef();
      // No template id = nothing meaningful to attribute the tap to.
      // Happens during the kiosk-paired empty state; just skip.
      if (!tplId) return;
      const detail = ce.detail || {};
      // A Back tap reports the page it opens, not "__previous__"
      // (touchPageHistory.ts analyticsTargetFor). This listener runs before
      // the scene-change listener moves the walk.
      const analyticsScenes = playlistRef.current?.template?.scenes;
      queue.push({
        templateId: tplId,
        zoneId: detail.zoneId || undefined,
        sceneId: currentSceneId || undefined,
        actionType: detail.type,
        actionTarget: analyticsTargetFor(detail.type, detail.target, pageNavRef.current, Array.isArray(analyticsScenes) ? analyticsScenes : []),
        clientTs: Date.now(),
      });
      if (queue.length >= 50) flush();
    };

    window.addEventListener('edu:touch-action', onTouchAction as EventListener);
    timer = setInterval(() => flush(), 5_000);

    // fetch+keepalive replaces sendBeacon (which couldn't carry the
    // Authorization header); the same async flush() works for both
    // the interval tick AND the pagehide drain because keepalive lets
    // the request outlive the page navigation.
    const onHide = () => { void flush(); };
    // Named handler (not an inline arrow) so the cleanup can actually
    // remove it — on a kiosk that runs for days, an un-removed
    // visibilitychange listener stacks one copy per effect re-run.
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') void flush();
    };
    window.addEventListener('pagehide', onHide);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      window.removeEventListener('edu:touch-action', onTouchAction as EventListener);
      window.removeEventListener('pagehide', onHide);
      document.removeEventListener('visibilitychange', onVisibility);
      if (timer) clearInterval(timer);
      // Best-effort drain on unmount. keepalive: true on the underlying
      // fetch lets the request survive the page navigation that's about
      // to happen.
      void flush();
    };
    // playlist?.template?.id is read live via tplIdRef() so we don't
    // need it in the dep array. screenId is stable per session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screenId]);

  // Phase D1.5 — touch overlay + navigate + sound listeners.
  //
  // The dispatcher in dispatchTouchAction() publishes three custom
  // events when a visitor taps a zone. These listeners turn them
  // into on-screen behavior:
  //
  //   edu:touch-overlay        → modal asset on top of the scene
  //   edu:touch-navigate       → jump to another template
  //   edu:touch-sound-toggle   → flip muted state for video assets
  //
  // Registered globally (not gated on isTouchTemplate) because a
  // non-touch playlist could still contain a zone with a tap action
  // via raw config. Cheap to keep armed — three event handlers, no
  // intervals.
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const onOverlay = (e: Event) => {
      const ce = e as CustomEvent<any>;
      const d = ce.detail || {};
      if (d.kind === 'iframe' && d.url) {
        setTouchOverlay({ kind: 'iframe', url: String(d.url) });
      } else if (d.kind === 'video' && d.assetId) {
        setTouchOverlay({
          kind: 'video',
          assetId: String(d.assetId),
          returnOnEnd: d.returnOnEnd !== false,
        });
      } else if (d.kind === 'asset' && d.assetId) {
        setTouchOverlay({ kind: 'asset', assetId: String(d.assetId) });
      }
    };

    const onNavigate = (e: Event) => {
      const ce = e as CustomEvent<any>;
      const targetTemplateId = ce.detail?.templateId;
      if (!targetTemplateId || typeof targetTemplateId !== 'string') return;
      // Fetch the target template and stash it as the
      // `touchNavigatedTemplate` overlay. The render path below
      // renders this in place of the current playlist when set.
      // Tap-anywhere on the back chip OR the existing idle-reset
      // (Sprint 4 sceneTick) clears it.
      (async () => {
        try {
          // Phase D1.6 — fall back to device JWT on a real kiosk
          // (which doesn't have a dashboard user token in localStorage).
          // Security review caught this: without the fallback,
          // goto-template was non-functional on real kiosks.
          const token = typeof window !== 'undefined'
            ? (localStorage.getItem('edu_cms_token')
               || getDeviceToken()
               || '')
            : '';
          // 2026-05-14 — operator-confirmed: dispatcher fires
          // "goto-template" but nothing renders. Root cause: the
          // regular `GET /templates/:id` is RBAC-gated to user roles
          // (SUPER_ADMIN / DISTRICT_ADMIN / SCHOOL_ADMIN /
          // CONTRIBUTOR) and a kiosk's device JWT has `kind:
          // 'device'` with no user role, so every fetch silently
          // 403'd. New `:id/playback` endpoint accepts device JWTs
          // and scopes by the bound screen's tenant; user JWTs also
          // work (same code path). 403 here will surface a console
          // warn AND a red diagnostic toast.
          const res = await fetch(
            `${getApiRoot()}/api/v1/templates/${encodeURIComponent(targetTemplateId)}/playback`,
            { headers: token ? { Authorization: `Bearer ${token}` } : {}, cache: 'no-store' },
          );
          // Always log + emit a visible diag event so the operator
          // sees fetch failures on-screen without needing DevTools.
          try {
            // eslint-disable-next-line no-console
            console.log('[touch-navigate] fetch result', {
              templateId: targetTemplateId,
              status: res.status,
              ok: res.ok,
            });
            window.dispatchEvent(new CustomEvent('edu:touch-fetch-result', {
              detail: { kind: 'goto-template', targetId: targetTemplateId, status: res.status, ok: res.ok, ts: Date.now() },
            }));
          } catch {}
          if (!res.ok) {
            console.warn(`[touch-navigate] template ${targetTemplateId} fetch failed: HTTP ${res.status}`);
            return;
          }
          const tpl = await res.json();
          setTouchNavigatedTemplate(tpl);
        } catch (err) {
          const msg = (err as Error)?.message || 'fetch error';
          console.warn('[touch-navigate] fetch threw:', msg);
          try {
            window.dispatchEvent(new CustomEvent('edu:touch-fetch-result', {
              detail: { kind: 'goto-template', targetId: targetTemplateId, error: msg, ts: Date.now() },
            }));
          } catch {}
        }
      })();
    };

    const onSoundToggle = () => {
      setTouchMuted((m) => !m);
    };

    const onSceneChange = (e: Event) => {
      const ce = e as CustomEvent<any>;
      const sid = ce.detail?.sceneId;
      // 2026-12-11 — through the page walk: Back (PREVIOUS_PAGE) opens the
      // page the visitor came from (the start page when there is none), and
      // a page id this template does not have leaves the glass as it is
      // instead of filtering every zone out. Never throws.
      const scenes = playlistRef.current?.template?.scenes;
      const result = navigatePage(pageNavRef.current, sid, Array.isArray(scenes) ? scenes : []);
      if (result.outcome === 'unknown') {
        const key = typeof sid === 'string' ? sid : String(sid);
        if (!unknownPageLoggedRef.current.has(key)) {
          unknownPageLoggedRef.current.add(key);
          try { console.warn('[touch] go-to-page ignored: this template has no page', key); } catch {}
        }
        return;
      }
      pageNavRef.current = result.nav;
      if (result.outcome === 'moved') setCurrentSceneId(result.nav.current);
    };

    window.addEventListener('edu:touch-overlay', onOverlay as EventListener);
    window.addEventListener('edu:touch-navigate', onNavigate as EventListener);
    window.addEventListener('edu:touch-sound-toggle', onSoundToggle as EventListener);
    window.addEventListener('edu:touch-scene-change', onSceneChange as EventListener);

    return () => {
      window.removeEventListener('edu:touch-overlay', onOverlay as EventListener);
      window.removeEventListener('edu:touch-navigate', onNavigate as EventListener);
      window.removeEventListener('edu:touch-sound-toggle', onSoundToggle as EventListener);
      window.removeEventListener('edu:touch-scene-change', onSceneChange as EventListener);
    };
    // applyManifest is declared later in this component and is a
    // stable closure over our state setters; we don't depend on it
    // in the dep array to avoid re-binding the listeners on every
    // playlist change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // (isTemplate / sorted / isItemValid moved up next to the readiness gate —
  // the render-proof effect reads the gate's verdict and hooks must be
  // declared in one order, so the playlist memo lives above it now.)

  // 2026-07-01 — all-assets-failed tracker (blank-screen class b). See the
  // allAssetsFailed state declaration above for the full rationale. These
  // two callbacks are the only mutation points: markItemFailed records one
  // more broken item and — only once every DISTINCT item in the current
  // playlist has failed at least once — flips the honest fallback card on.
  // markItemSucceeded (called from any onLoad/onPlaying) is proof the
  // outage (if there was one) is over, so it clears everything immediately
  // rather than waiting for a full recovery lap. Defined here (before any
  // early `return`) rather than down by the render logic that reads
  // `currentItem` — Rules of Hooks forbids a hook call after a component's
  // early returns have already executed on a given render.
  const markItemFailed = useCallback((itemId: string | undefined) => {
    if (!itemId || !sorted.length) return;
    // Only the slide ON GLASS failing means nothing is shown (2026-10-05): a
    // hidden next-up slide failing at mount used to flip the proof to
    // "Loading content" under a picture that was playing. An emergency
    // playlist keeps the old rule exactly.
    if (playlist?.isEmergency || String(itemId) === displayedItemIdRef.current) setMediaReady(false);
    // Glass continuity (2026-10-11, launch W4 P0-5): the LAST thing this
    // screen can show, which has played here before, is never set aside over
    // one decode error or a second stall — that put "Content Unavailable" on
    // a single-video screen for five minutes. It stays in the rotation and is
    // re-mounted in place (a fresh element) on a short backoff
    // (decideItemFailure / lastGoodRetryDelayMs). Never for an emergency
    // playlist, never under frame-locked sync (the timeline owns the slot).
    if (!playlist?.isEmergency) {
      const failing = sorted.find((s) => String(s.id) === String(itemId));
      if (failing) {
        const failKey = unplayableKey({ id: String(failing.id), url: String(failing.asset?.fileUrl || ''), hash: failing.asset?.fileHash ?? null });
        let othersPlayable = 0;
        sorted.forEach((s, i) => { if (String(s.id) !== String(itemId) && playableAt(i)) othersPlayable += 1; });
        const verdict = decideItemFailure({
          isEmergency: false,
          syncLocked: syncLocked || syncActiveRef.current,
          provenGood: provenGoodKeysRef.current.has(failKey),
          othersPlayable,
        });
        if (verdict === 'retry-in-place') {
          const id = String(failing.id);
          const entry = lastGoodRetryRef.current.get(failKey) ?? { attempts: 0, timer: null };
          if (!entry.timer) {
            entry.attempts += 1;
            const delay = lastGoodRetryDelayMs(entry.attempts);
            console.warn(`[Player] the last playable file failed (attempt ${entry.attempts}) — keeping it on the glass and re-mounting it in ${Math.round(delay / 1000)} s: ${failing.asset?.fileUrl}`);
            entry.timer = setTimeout(() => {
              entry.timer = null;
              setSlideRetryNonce((prev) => ({ ...prev, [id]: (prev[id] ?? 0) + 1 }));
            }, delay);
            lastGoodRetryRef.current.set(failKey, entry);
          }
          return;
        }
      }
    }
    const allIds = sorted.map((s: any) => s.id as string).filter(Boolean);
    const allFailed = assetsFailedTrackerRef.current.recordFailure(itemId, allIds);
    if (allFailed) setAllAssetsFailed(true);
    // Unplayable items (2026-10-05): out of the rotation until the file changes
    // or the retry comes round — see `unplayableIds`. Never for an emergency.
    if (playlist?.isEmergency) return;
    const item = sorted.find((s) => String(s.id) === String(itemId));
    if (!item) return;
    const key = unplayableKey({ id: String(item.id), url: String(item.asset?.fileUrl || ''), hash: item.asset?.fileHash ?? null });
    if (unplayableLedgerRef.current.record(key, Date.now())) {
      console.warn(`[Player] this screen could not play an item — left out of the rotation for ${Math.round(UNPLAYABLE_RETRY_MS / 60_000)} min: ${item.asset?.fileUrl}`);
      setUnplayableRev((n) => n + 1);
    }
  }, [sorted, playlist?.isEmergency, playableAt, syncLocked]);
  const markItemSucceeded = useCallback(() => {
    assetsFailedTrackerRef.current.recordSuccess();
    setAllAssetsFailed(false);
    setMediaReady(true);
    // The item on the glass is proven good on this page (the last-good rule).
    const key = displayedItemKeyRef.current;
    if (key) {
      const proven = provenGoodKeysRef.current;
      if (!proven.has(key)) {
        if (proven.size >= 256) proven.clear();
        proven.add(key);
      }
      const retry = lastGoodRetryRef.current.get(key);
      if (retry) {
        if (retry.timer) clearTimeout(retry.timer);
        lastGoodRetryRef.current.delete(key);
      }
    }
  }, []);

  // ── Playlist cache drive (2026-09-26, 4K cache-fill incident) ─────────
  // ONE entry point for pushing the manifest's media into the offline cache.
  // The worker fetches small files itself and hands big ones back for the
  // page-driven chunk protocol (offline-cache.ts); this latches the asset
  // set only on a confirmed `ok`, backs off on failure, and records which
  // URLs are on disk so the video slides can prefer a cached native file.
  const startPlaylistPrecache = useCallback((setHash: string, assets: PlaylistCacheAsset[], keepUrls?: string[]) => {
    playlistCacheAssetsRef.current = { setHash, assets, keepUrls };
    if (lastPlaylistSetHashRef.current === setHash) return; // everything confirmed cached
    if (playlistCacheInFlightRef.current === setHash) return; // this very set is in flight
    if (playlistCacheInFlightRef.current) playlistCacheAbortRef.current?.abort(); // a newer manifest wins
    if (!playlistCacheRetryRef.current.isDue(Date.now())) return; // backing off — the tick retries
    const controller = new AbortController();
    playlistCacheAbortRef.current = controller;
    playlistCacheInFlightRef.current = setHash;
    const markCached = (urlsToMark: string[]) => setCachedMediaKeys((prev) => {
      let next: Set<string> | null = null;
      for (const u of urlsToMark) {
        const k = stableManifestUrlKey(u);
        if (prev.has(k)) continue;
        if (!next) next = new Set(prev);
        next.add(k);
      }
      return next ?? prev;
    });
    // What is already on disk may play right now — including a legacy entry
    // the worker has not verified against the manifest digest yet: it is
    // adopted in place (or replaced) by the drive below, and a screen is
    // never taken off a file it is already playing just to re-verify it.
    void lookupCached(assets).then((found) => {
      if (found) markCached(assets.filter((a) => found[a.url]?.present === true).map((a) => a.url));
    }).catch(() => { /* unknown ≠ not cached; the drive below still runs */ });
    setLoadProgress({ phase: 'assets', loaded: 0, total: assets.length });
    setLargeDownload(null);
    void precachePlaylist(assets, undefined, {
      signal: controller.signal,
      keepUrls,
      // A presenting native decoder gets the cores and the disk first (1.1.45, nativeYield.ts).
      yieldMs: () => {
        const presenting = !!nativeFirstFaceRef.current?.presenting() || nativeSharedVideoEvidence.hasFreshFrames(Date.now());
        const now = Date.now();
        if (!presenting) nativeYieldSinceRef.current = null;
        else if (nativeYieldSinceRef.current === null) nativeYieldSinceRef.current = now;
        return nativeYieldDelayMs({ presenting, presentingSince: nativeYieldSinceRef.current, now });
      },
      onAssetCached: (url) => markCached([url]),
      // The real download bar for the splash while nothing is ready to play.
      onProgress: (p) => setLargeDownload({
        name: p.url.split('?')[0].split('/').pop() || 'video',
        bytesLoaded: p.bytesLoaded,
        bytesTotal: p.bytesTotal,
        phase: p.phase,
      }),
    }).then((result) => {
      if (playlistCacheInFlightRef.current !== setHash) return; // superseded
      playlistCacheInFlightRef.current = '';
      setLargeDownload(null);
      if (result.ok) {
        lastPlaylistSetHashRef.current = setHash;
        playlistCacheRetryRef.current.recordSuccess();
        markCached(assets.map((a) => a.url));
        setLoadProgress({ phase: 'ready' });
        return;
      }
      if (result.aborted) return;
      // A failed or partial fill must not latch this set as cached for the
      // rest of the session; the policy says when to try again.
      const delayMs = playlistCacheRetryRef.current.recordFailure(Date.now());
      setLoadProgress((prev) => prev
        ? { ...prev, lastError: `Content download incomplete; retrying in ${Math.round(delayMs / 1000)}s`, retrying: (prev.retrying ?? 0) + 1 }
        : prev);
    }).catch(() => {
      if (playlistCacheInFlightRef.current !== setHash) return;
      playlistCacheInFlightRef.current = '';
      setLargeDownload(null);
      playlistCacheRetryRef.current.recordFailure(Date.now());
    });
  }, []);
  useEffect(() => {
    startPlaylistPrecacheRef.current = startPlaylistPrecache;
  }, [startPlaylistPrecache]);

  // A playlist deferred because none of its files was ready (readiness-gated
  // playback, 2026-09-26) goes on glass the moment one of them is — the cache
  // facts are the only trigger; no manifest poll is needed (304s never
  // re-enter applyManifest).
  useEffect(() => {
    const pending = pendingPlaylistCommitRef.current;
    if (!pending) return;
    // Native-first store mode: the pending playlist's native file counts as
    // on disk only once the app's store verified it (§6); the worker otherwise.
    const inputs = nativeFirstReadiness(
      committedNativeVideo(pending.manifest.m.nativeVideo, pending.items, pending.isEmergency),
      cacheDrive, cachedMediaKeys,
    );
    if (pending.swap) {
      // A held file swap (renditionSwap.ts): every new file on disk first,
      // then the next natural boundary — the item changed, or the video on
      // glass wrapped its loop since the files became ready.
      const ready = readyItemIds(pending.readiness, inputs.cacheDrive, inputs.onDisk);
      const activeItemId = displayedItemIdRef.current;
      if (!pending.swap.armed && swapFilesReady(pending.swap.ids, ready)) {
        pending.swap.armed = { activeItemId, boundarySeq: loopBoundaryTracker.sequence };
      }
      const decision = decideRenditionSwap({
        swapIds: pending.swap.ids,
        readyIds: ready,
        activeItemId,
        armed: pending.swap.armed,
        boundarySeq: loopBoundaryTracker.sequence,
        isEmergency: pending.isEmergency,
      });
      if (decision === 'hold') return;
      pendingPlaylistCommitRef.current = null;
      console.log('[Player] the new copy is on disk and verified — switching at a natural boundary');
      commitMediaPlaylist(pending);
      return;
    }
    if (readyItemIds(pending.readiness, inputs.cacheDrive, inputs.onDisk).size === 0) return;
    pendingPlaylistCommitRef.current = null;
    console.log('[Player] a file of the deferred playlist is ready — putting it on glass');
    commitMediaPlaylist(pending);
  }, [cacheDrive, cachedMediaKeys, commitMediaPlaylist, displayIndex, swapEpoch, nativeFirstReadiness, nativeFirstSig]);
  // A loop wrap of the video on glass is the boundary a held swap waits for.
  useEffect(() => loopBoundaryTracker.onBoundary(() => {
    if (pendingPlaylistCommitRef.current?.swap?.armed) setSwapEpoch((n) => n + 1);
  }), []);

  // The retry tick — deliberately independent of manifest applies: an
  // unchanged manifest poll is a 304 and never re-enters applyManifest, which
  // is how a failed download stayed stranded before (Codex handoff, 2026-09-26).
  // A display surface keeps its timers off-focus (perf-allow: the player is
  // the screen, not a dashboard tab).
  useEffect(() => {
    const attempt = () => {
      const last = playlistCacheAssetsRef.current;
      if (!last || lastPlaylistSetHashRef.current === last.setHash || playlistCacheInFlightRef.current) return;
      if (!playlistCacheRetryRef.current.isDue(Date.now())) return;
      startPlaylistPrecacheRef.current(last.setHash, last.assets, last.keepUrls);
    };
    const t = setInterval(attempt, 15_000);
    const onOnline = () => { playlistCacheRetryRef.current.expedite(); attempt(); };
    window.addEventListener('online', onOnline);
    return () => { clearInterval(t); window.removeEventListener('online', onOnline); };
  }, []);

  // Web-page refresh (2026-12-11, webRefresh.ts). The web slide ON GLASS
  // reloads every `web_refresh_minutes` (floor 30) while it stays there — the
  // epoch folds into its React key below (iframe remount) and, on the APK's
  // native overlay, into a hide + show of the same URL. Held under any alert,
  // a stop or a blank, and off the `playing` phase; a slide that rotates in
  // and out reloads on each visit anyway and its timer restarts with it.
  const webRefreshItem = displayIndex !== null ? sorted[displayIndex] : null;
  const webRefreshMinutes = webRefreshItem && isWebRefreshable(webRefreshItem.asset?.mimeType)
    ? normalizeWebRefreshMinutes(webRefreshItem.webRefreshMinutes)
    : null;
  const webRefreshPaused = phase !== 'playing' || playbackStopped || softBlank || !!activeEmergency ||
    nativeFirstHoldRaised || !!pushedEmergencyMessage || playlist?.isEmergency === true;
  const webRefreshEpoch = useWebRefreshEpoch(
    webRefreshMinutes !== null && webRefreshItem ? String(webRefreshItem.id) : null,
    webRefreshMinutes,
    webRefreshPaused,
  );
  const nativeUrlShownRef = useRef<{ id: string; epoch: number } | null>(null);

  // Native Android URL overlay. For asset playlists containing URL
  // items, a modern APK renders the upstream site in a second top-level
  // WebView while this React player stays mounted underneath. Browser
  // preview and older APKs keep using the iframe/proxy fallback below.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    // AND-002 — capability probe is SYNCHRONOUS (nativeHas) so this effect
    // can bail before doing any work on a browser player / older APK,
    // exactly as the old `typeof bridge.showUrlOverlay === 'function'`
    // check did. Both methods are fire-and-forget (nativeFire).
    if (!nativeHas('showUrlOverlay') || !nativeHas('hideUrlOverlay')) return;

    const hide = () => {
      nativeFire('hideUrlOverlay');
    };

    // One decision, tested per reason (displayBlankSignal.ts). `softBlank` is
    // the 2026-10-03 one: the black cover is painted in THIS page, underneath
    // the native site view, so a blanked screen kept showing the website.
    const current = sorted.length ? sorted[currentIndex % sorted.length] : null;
    const url = nativeWebsiteTarget({
      playing: phase === 'playing',
      playbackStopped,
      emergency: nativeFirstHoldRaised,
      blanked: softBlank,
      item: current,
      itemValid: !!current && isItemValid(current),
      apiRoot: getApiRoot(),
    });
    if (!url) {
      nativeUrlShownRef.current = null;
      hide();
      return;
    }
    // Web-page refresh on the native overlay: the APK ignores a repeat show
    // of the URL it is showing, so a due refresh of the SAME item is a hide
    // then a show — the bridge's only reload (no APK change). Only when the
    // epoch moved for the item still on glass; never on a first show.
    const currentId = current ? String(current.id) : '';
    const shown = nativeUrlShownRef.current;
    if (shown && shown.id === currentId && webRefreshEpoch > shown.epoch && !webRefreshPaused) {
      hide();
    }
    nativeUrlShownRef.current = { id: currentId, epoch: webRefreshEpoch };

    // A website slide on the APK's native viewer renders only a black
    // placeholder here, so nothing on this page ever fires `load` for it and
    // `mediaReady` stayed false for as long as the site was on glass — "Loading
    // content" on the dashboard (2026-09-28). What this page CAN honestly say is
    // that the slide was handed to the viewer; the viewer does not report page
    // load back yet, so this is "requested", exactly as `pl:` was before the
    // readiness flag existed.
    if (nativeFire('showUrlOverlay', url)) setMediaReady(true);
  }, [nativeFirstHoldRaised, currentIndex, isItemValid, phase, playbackStopped, softBlank, sorted, webRefreshEpoch, webRefreshPaused]);

  // Device play log (2026-11-09): one entry per item on glass; never in preview, never an alert. Rules: playLog.ts.
  const playLogRef = useRef<PlayLogHandle | null>(null);
  useEffect(() => {
    if (isPreviewMode() || !screenId) return;
    const h = startPlayLog({ screenId, getToken: getDeviceToken, apiRoot: getApiRoot, clockOffsetMs: () => serverClockOffsetRef.current });
    playLogRef.current = h;
    return () => { playLogRef.current = null; h.stop(); };
  }, [screenId]);
  useEffect(() => {
    playLogRef.current?.observe(playLogShown(displayIndex === null ? null : sorted[displayIndex], playlist, { emergency: !!activeEmergency || nativeFirstHoldRaised, blanked: playbackStopped || softBlank, playing: phase === 'playing' }), !!activeEmergency || nativeFirstHoldRaised);
  }, [displayIndex, sorted, playlist, activeEmergency, nativeFirstHoldRaised, playbackStopped, softBlank, phase, screenId]);

  // 2026-09-28 — Website Tabs' native site view is a TOP-LEVEL Android
  // WebView laid over this page, so an alert or the operator's Stop surface
  // painted underneath it would be covered until the widget unmounts. The
  // widget hides it on unmount (which the emergency branch causes), and this
  // page-level belt fires the same hide the instant either state is raised —
  // player rule 11: the alert never waits on a widget lifecycle. Fire-and-
  // forget; `nativeHas` keeps it off APKs that predate the method.
  useEffect(() => {
    if (!nativeFirstHoldRaised && !playbackStopped && !softBlank) return;
    if (!nativeHas('webTabsHide')) return;
    nativeFire('webTabsHide', JSON.stringify({ v: 1, wipe: false }));
  }, [nativeFirstHoldRaised, playbackStopped, softBlank]);
  // …and unlike an alert or Stop, a blank does not unmount the widget, so
  // nothing would put the site back on wake. Website Tabs listens for this
  // (displayBlankSignal.ts): hidden while blanked, shown again when it lifts.
  useEffect(() => { publishDisplayBlank(softBlank); }, [softBlank]);

  // Shared splash resolution string — used by all three pre-content phases.
  // Gated on bootMounted (NOT `typeof window`): the server pass and the
  // FIRST client pass must render identical trees, or hydration fails on
  // every boot — the chip's presence shifts its siblings (see bootMounted).
  const splashResolution = bootMounted
    ? (() => {
        const qp = new URLSearchParams(window.location.search);
        const w = parseInt(qp.get('w') || '0', 10) || window.screen.width;
        const h = parseInt(qp.get('h') || '0', 10) || window.screen.height;
        return `${w}×${h}`;
      })()
    : null;

  // ─── Exit handlers are hoisted above the phase early-returns so the
  //     offline "Reconnecting…" screen can reuse the same Exit logic
  //     the Stopped splash uses — operator should be able to leave the
  //     app from any error state, not just from mid-playback. ───

  // v1.0.16 — wraps fetchContent with visible button feedback.
  // Operator (2026-04-27): "hitting sync does nothing it appears."
  // Even when sync succeeds, the manifest is often unchanged so the
  // React tree never re-renders → no acknowledgment. This wrapper
  // flips syncFeedback through syncing → done so the button can
  // briefly show "Syncing…" then "Synced ✓" (~2s) before resetting.
  //
  // v1.0.16 second pass — operator (2026-04-28): "url playlist fix
  // didnt hit, no carousel and no mouse pointer". Cause: Sync only
  // refetches the manifest; it does NOT reload the page, so the
  // WebView keeps running the OLD JS chunks the WebView pre-cached
  // when the kiosk last booted. New web fixes shipped via Vercel
  // never reach the kiosk until a power-cycle.
  //
  // Fix: after a successful manifest sync, also try to detect a
  // stale web bundle. We sniff the Next.js build hash off any
  // _next/static/chunks/main script and ask the server for its
  // current value via a HEAD on the same chunk path. If the chunk
  // 404s the bundle has been redeployed — call EduCmsNative.reload()
  // to force a WebView reload. Native bridge missing (legacy APK
  // or browser preview) → graceful no-op.
  const handleSyncWithFeedback = useCallback(async () => {
    setSyncFeedback('syncing');
    try {
      await fetchContent();
      setSyncFeedback('done');
      // 2026-04-29 — operator: "i still see the old screens as
      // well" + "sync now button literaly does nothing when you
      // click it". Two issues addressed here:
      //   1. The legacy 404-detection only fired when Vercel hard-
      //      404'd the old chunk URL — but Vercel keeps deprecated
      //      chunks alive for hours after a deploy, so the 404
      //      branch almost never triggered. Result: kiosk stayed
      //      on stale JS for a full power-cycle window.
      //   2. The white paired-view Sync Now button called
      //      fetchContent() directly, bypassing this whole feedback
      //      machine entirely → operator clicks Sync, nothing
      //      happens visibly.
      //
      // New behavior: Sync Now ALWAYS force-reloads the WebView
      // 800ms after the manifest fetch completes. The kiosk re-
      // requests the bundle from Vercel; any new deploy is picked
      // up immediately. State loss is minimal — we're on a splash
      // when the operator clicks Sync, not mid-playback. (For
      // mid-playback Sync we'd want softer behavior, but that path
      // doesn't currently expose a Sync button.)
      setTimeout(() => {
        try {
          // AND-002 — false means no transport took it (browser player /
          // older APK), which is the web-fallback case.
          void reloadUnderCover('sync');
        } catch { /* swallow */ }
      }, 800);
    } catch {
      setSyncFeedback('err');
    } finally {
      setTimeout(() => setSyncFeedback('idle'), 2000);
    }
  }, [fetchContent]);
  // Exit = actually leave the EduCMS player, return control to the
  // Android / OEM launcher. Priority cascade:
  //   1. Native exit bridge (injected by our Android APK).
  //   2. window.close() (works for PWA/TWA windows).
  //   3. Fallback splash state — stays on the Stopped splash but
  //      flips exitUnavailable=true so the copy asks the operator
  //      to hit their remote's Home button.
  const handleExitApp = () => {
    // AND-002 — nativeFire is synchronous and total: true means a
    // transport (secure channel, else legacy object) accepted the call,
    // false means there is no APK here and we fall through to the web
    // cascade below. Same shape the try/typeof probe had.
    //
    // ⚠️ On a lock-task-pinned kiosk this is THE operator escape hatch —
    // MainActivity's onExitToDeviceHome lambda calls
    // LockTaskController.disengage() before it does anything else. Do not
    // "simplify" this button away.
    // 2026-11-09 — and it is deliberately NOT behind the screen PIN
    // (unpairPin.ts): without device owner the hardware Home key leaves the
    // app anyway, so a gate adds no security and could strand a technician
    // who must reach Wi-Fi settings on an offline screen. Owner decision.
    if (nativeFire('exitToDeviceHome')) return;
    try { window.close(); } catch { /* ignore */ }
    setPlaybackStopped(true);
    setExitUnavailable(true);
  };

  /**
   * Operator-triggered full unpair. Three-layer teardown:
   *
   *   1. SERVER — POST /screens/unpair/:fp with our device token.
   *      Clears tenantId + regenerates pairingCode on the Screen row.
   *      WITHOUT this the next register call sees the same Android
   *      fingerprint, matches the still-paired record, and returns
   *      paired:true. Operator: "tried to unpair a device and it
   *      didn't unpair" — exactly this.
   *   2. CLIENT (localStorage + caches) — wipe device token, fp,
   *      manifest cache, emergency cache, SW cache tiers. Mirrors
   *      the TENANT_CHANGED WS handler's full teardown.
   *   3. NATIVE — EduCmsNative.unpair() makes the APK clear its
   *      DataStore-persisted token and reload the WebView with an
   *      empty `?token=...` URL param.
   *
   * Fire-and-forget on the server call (don't block the local teardown
   * if the network is slow / the API is down — better to have a kiosk
   * stuck on the pairing splash than one that "looks paired but isn't").
   */
  const handleUnpair = async (pin?: string) => {
    const fp = getDeviceFingerprint();
    const token = getDeviceToken() || '';
    // 2026-11-09 — SCREEN PIN (unpairPin.ts). With a PIN known the keypad asks
    // FIRST and nothing is torn down until the server accepts it; offline is
    // a refusal (a local-only teardown would drop the screen off the alert
    // channel).
    // 2026-12-05 — with NO PIN known the same holds by default (`server-first`,
    // unpairPin.ts rule 5): the server refuses a no-PIN unpair outside the
    // install window, so nothing is torn down before its yes, and offline is a
    // refusal. Only the API's kill switch (`legacy`) keeps the old order.
    const pinKnown = unpairPinRequiredRef.current;
    const mode = unpairMode(pinKnown, unpairDefaultOffRef.current);
    const gated = mode !== 'legacy';
    if (mode === 'pin' && pin === undefined) {
      dispatchPinPad({ type: 'open' });
      return;
    }
    // R-P0-02: gate ALL token writers FIRST — before any await gives an
    // in-flight register response the chance to land mid-teardown. (Gated,
    // this waits for the server's yes: nothing is torn down before it.)
    if (!gated) deviceTokenSession.invalidate();

    // 1. Server: clear tenantId + regenerate pairingCode. 4s budget; in
    //    `legacy` mode the answer never blocks the local teardown (as before).
    const answer = await requestServerUnpair({ apiRoot: getApiRoot(), fingerprint: fp, token, pin });
    const decision = decideUnpairAnswer(answer, gated);
    if (decision.kind !== 'proceed') {
      // Refused: the screen is still paired. Keep its credential (in legacy
      // mode it was retired above).
      if (!gated) deviceTokenSession.restore(token);
      // No PIN to type — or no answer to a no-PIN request: say so, and where
      // to unpair it instead. A PIN refusal falls through to the keypad.
      const blocked = mode === 'pin' && decision.kind !== 'pin-not-set' ? null : blockedReasonFor(decision, answer);
      if (blocked) {
        if (decision.kind === 'pin-not-set' && unpairPinRequiredRef.current) {
          // The PIN was removed since the last manifest: forget it.
          unpairPinRequiredRef.current = false;
          writeStoredUnpairPin(typeof window === 'undefined' ? null : window.localStorage, false);
        }
        dispatchPinPad({ type: 'close' });
        showUnpairBlocked(blocked);
        return;
      }
      // A PIN refusal: learn that a PIN is set, and ask for it.
      unpairPinRequiredRef.current = true;
      writeStoredUnpairPin(typeof window === 'undefined' ? null : window.localStorage, true);
      if (pinPadRef.current.open) dispatchPinPad({ type: 'refused', decision });
      else dispatchPinPad({ type: 'open', message: decision.kind === 'pin-required' ? 'required' : decision.kind === 'pin-locked' ? 'locked' : decision.kind === 'pin-wrong' ? 'wrong' : 'unreachable' });
      return;
    }
    if (gated) deviceTokenSession.invalidate();
    dispatchPinPad({ type: 'close' });

    // 2. Local state + caches.
    try { localStorage.removeItem('edu_device_token'); } catch { /* ignore */ }
    try { localStorage.removeItem('edu_device_fp'); } catch { /* ignore */ }
    try { clearOfflineManifests(localStorage); } catch { /* ignore */ }
    try { localStorage.removeItem('edu_emergency_cache_v1'); } catch { /* ignore */ }
    try {
      getServiceWorkerContainer()?.controller?.postMessage({ type: 'CLEAR_CACHE', tier: 'all' });
    } catch { /* ignore */ }

    // 3. Native bridge → APK wipes DataStore + reloads with empty
    //    token. On non-APK clients (browser tab) fall through to a
    //    React-only reset. AND-002 — nativeFire returns false exactly
    //    in that no-APK case and never throws.
    // A new registration can start now; the retired generation remains
    // invalid forever, even if its response lands after this reset.
    if (nativeFire('unpair')) return;
    deviceTokenSession.resume();
    glassShownRef.current = false;
    setGlassShown(false);
    setActiveEmergency(null);
    setPlaybackStopped(false);
    setExitUnavailable(false);
    setPhase('registering');
  };

  // The question dialog's answers. Only "Unpair" on the unpair question does
  // anything; every other close is a cancel. After a cancel the surface is
  // still up (Back, or the safe answer), so the remote is parked back on the
  // control that opened the question (rule 15) — after the dialog has left
  // the DOM. A closed surface or an alert has nothing to return to.
  // Re-armed after every commit (a layout effect, before any event or effect
  // can dispatch), so it always runs THIS render's `handleUnpair`.
  useLayoutEffect(() => {
    remoteDialogAnswerRef.current = (outcome: RemoteDialogOutcome) => {
      const opener = remoteDialogOpenerRef.current;
      remoteDialogOpenerRef.current = null;
      if (outcome.kind === 'unpair' && outcome.result === 'confirm') {
        // Kept for the "unpair it from the dashboard" notice, if the server says no.
        unpairOpenerRef.current = opener;
        void handleUnpair();
        return;
      }
      if (outcome.reason !== 'back' && outcome.reason !== 'answer') return;
      requestAnimationFrame(() => {
        try {
          if (opener && opener.isConnected) opener.focus({ preventScroll: true });
        } catch { /* focus is best-effort */ }
      });
    };
  });

  // ─── OTA progress overlay — rendered on top of every phase
  //     when an admin has just clicked "Push update" from the
  //     dashboard. Stage label morphs the same way the dashboard
  //     popover does, so the on-kiosk and at-desk views stay in
  //     sync. Bridge-missing kiosks (v1.0.4) get different copy
  //     so the operator knows why the update can't proceed. */}
  // 2026-05-04 — operator: "dump the dumb purple menu and keep it
  // all in the main screen". The floating bottom-center
  // OtaProgressOverlay was redundant with the in-card "Update in
  // progress" banner that already renders inside the SCROLL-BODY
  // (at the position above the action-buttons row, see the IIFE
  // around line ~3760). Killing the overlay; in-card banner alone
  // is the OTA status surface. The OtaProgressOverlay component
  // itself is kept in this file (further down) in case we want to
  // restore it for browser-only kiosks where there's no in-card
  // splash, but it's no longer wired into any render path.
  const otaOverlay = null;

  // ── "Software update ready / Updating…" — ONE node, EVERY playback
  // branch (2026-09-01, TC22/G55 field find). This modal used to be inlined
  // in the TEMPLATE branch only, so a screen running a media playlist or a
  // ribbon tile grid never showed the operator the update it had just been
  // pushed — the same class of miss the {otaOverlay} audit notes below
  // document three times. Built once here; mounted in the template branch,
  // the media branch and the tile branch. top/right/bottom/left longhand,
  // not `inset` — Chromium-83 Taurus, apps/web/CLAUDE.md #10.
  const updatePromptNode = showUpdatePrompt ? (
    // role="presentation": this wrapper only CONTAINS clicks/keys so they never
    // bubble into the canvas (info-card opener fix); its buttons are the controls.
    <div
      data-edu-update-prompt
      role="presentation"
      onClick={e => e.stopPropagation()}
      onKeyDown={e => e.stopPropagation()}
      className="absolute bg-black/85 flex items-center justify-center z-[1000]"
      style={{ top: 0, right: 0, bottom: 0, left: 0 }}
    >
      <div className="bg-slate-900 rounded-2xl p-10 max-w-lg w-full mx-6 border border-slate-700 text-center space-y-6">
        {otaStarting ? (
          <>
            <div className="text-3xl font-bold text-white">Updating…</div>
            <div className="text-slate-300 text-lg leading-relaxed">
              The screen is installing the update and will restart
              on its own in about a minute. Please don&apos;t power
              it off.
            </div>
          </>
        ) : (
          <>
            <div className="text-3xl font-bold text-white">Software update ready</div>
            <div className="text-slate-300 text-lg leading-relaxed">
              A new version of the player is ready. The screen will
              update and restart automatically — about a minute.
            </div>
            <div className="flex gap-4 justify-center pt-2">
              <button
                type="button"
                onClick={() => setShowUpdatePrompt(false)}
                className="px-7 py-4 rounded-xl text-lg font-semibold text-slate-300 bg-slate-800 border border-slate-700 hover:bg-slate-700"
              >
                Not now
              </button>
              <button
                type="button"
                onClick={() => {
                  // AND-002 — fire-and-forget; nativeFire never
                  // throws, so the prompt always advances.
                  // 2026-08-25 — A HUMAN IS PRESSING THIS. Route it
                  // through the user-initiated method so the check
                  // carries `source:"user"` and is honoured even
                  // while the fleet rollout is held; fall back to the
                  // gated method on a pre-1.1.5 APK.
                  fireUserUpdateCheck();
                  setOtaStarting(true);
                }}
                className="px-7 py-4 rounded-xl text-lg font-bold text-white bg-indigo-600 hover:bg-indigo-500"
              >
                Update now
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  ) : null;

  // 2026-04-28 — Install Now handler shared by every splash mode.
  // Operator: "screen paired screen should be our main screen with
  // all the info" — moved from the (since deleted) click-to-show info overlay into
  // KioskSplash itself so the banner appears on pairing AND
  // post-pair splashes. Mirrors the legacy in-overlay button:
  //  1. Set otaProgress so the banner switches to "in progress"
  //  2. Call native bridge so OtaUpdateWorker fires
  const handleInstallUpdate = () => {
    // AND-002 — sync capability probe keeps setOtaProgress's
    // `bridgeAvailable` (which drives the banner copy) correct on the
    // same tick, exactly as the old `typeof bridge.checkForUpdates`
    // check did. The call itself is fire-and-forget here — we don't use
    // the returned versionName on this path.
    const bridgeAvailable = nativeHas('checkForUpdates');
    otaBaselineAtRef.current = serverOtaAtRef.current;
    setOtaProgress({ startedAt: Date.now(), bridgeAvailable });
    if (bridgeAvailable) {
      // 2026-08-25 — "Install now" on the splash is a person at the panel,
      // so it carries `source:"user"` and is honoured even while the fleet
      // rollout is held. See fireUserUpdateCheck for the relay/human split.
      //
      // ⚠️ The RESUME button further down deliberately does NOT use this.
      // It fires a re-check to clear a stale error banner, not because
      // anybody asked to be updated — promoting it would install a held
      // build on somebody who only pressed Resume.
      const path = fireUserUpdateCheck();
      console.log(`[OTA] Install now pressed on the panel → ${path} path`);
    }
  };

  // ─── Connectivity toast (non-blocking) ───
  // Renders as a fixed-position bottom-center bar over WHATEVER the
  // current phase is showing. Replaces the legacy blocking
  // `phase === 'offline'` screen. Hidden when connected.
  //
  // Computed inline as a JSX expression (not a function) so it can
  // be referenced in the early-return Fragments below without
  // hitting temporal-dead-zone issues.
  // Phase B5 grace-window timer. Listens for connectivity transitions
  // and decides when the toast becomes visible.
  useEffect(() => {
    if (connectivity.kind === 'connected') {
      setShowReconnectToast(false);
      return;
    }
    // Reconnecting state — kick the grace timer. If we recover before
    // it fires, the cleanup below cancels it and the toast never shows.
    const GRACE_MS = 15_000;
    const t = setTimeout(() => setShowReconnectToast(true), GRACE_MS);
    return () => clearTimeout(t);
  }, [connectivity.kind]);

  // ── GLASS CONTINUITY (2026-10-11, launch W4) — the one rule ───────────
  // A paired screen that has shown content is CUSTOMER glass: none of our
  // chrome paints on it — no splash, no "Connecting / Downloading / Content
  // Unavailable / Nothing scheduled" card, no reconnect toast, no
  // "Real-time disabled" banner, no "Re-pair required" chip (the dashboard
  // states all of these). A non-content state shows the last good item where
  // there is one, otherwise plain black. Our surfaces stay where a person is
  // installing or operating the screen: unpaired / first run, the pairing
  // code, and the Back-key "Screen options" surface (playbackStopped). Never
  // while an alert is up — an alert keeps exactly the surfaces it had.
  // Decision: glassContinuity.ts `quietGlass`.
  const glassQuiet = quietGlass({
    everShown: glassShown,
    phase,
    playbackStopped,
    emergency: !!activeEmergency || !!pushedEmergencyMessage || phase === 'emergency' || playlist?.isEmergency === true,
    preview: isPreviewMode(),
  });

  // ── The network, told truthfully on the boot surfaces (2026-10-26) ──────
  // Owner, on site with the Wi-Fi removed: "the splash screen doesnt tell me
  // the network is disconnected at all until i click into the network page".
  // Watched only where our chrome is allowed (glass continuity: never on
  // customer content) and never while ANY alert is up — emergency logic runs
  // first, and the card must never sit under, over or beside an alert. The
  // state machine is networkStatus.ts; it reads the control plane's own
  // answers, so a healthy screen sends no probe at all.
  const emergencyUp = !!activeEmergency || !!pushedEmergencyMessage || polledEmergencyHeld ||
    emergencyRenderHold || phase === 'emergency' || playlist?.isEmergency === true;
  const networkWatched = !glassQuiet && !emergencyUp && !isPreviewMode();
  const networkStatus: NetworkStatus = useNetworkStatus(networkWatched, healthProbeUrl);
  // The card replaces "Connecting to your CMS…" — the registering splash, the
  // pairing block and the post-pair connecting hero. It never replaces
  // content, "Playback Paused", "Content Unavailable" or a download.
  const networkCardSurface = phase === 'registering' || phase === 'pairing' ||
    (phase === 'connecting' && !playbackStopped && !allAssetsFailed && !normalFilesSetAside && !allItemsUnplayable);
  const networkCardUp = networkWatched && networkCardSurface &&
    (networkStatus === 'offline' || networkStatus === 'unreachable');
  const canOpenNetworkScreen = bootMounted && isAndroidWebView() && nativeHas('openNetworkScreen');
  // The card's button takes the SAME path as the Back menu's Network entry:
  // the Screen options menu opens under VenueOS's Network screen, so Back from
  // that screen lands on an actionable menu, and the APK's "joined — close the
  // menu" toggle after a successful join (MainActivity.returnAfterNetworkJoin,
  // a plain `edu-show-stop-overlay`) closes THAT menu instead of opening one.
  // The screen then goes back to connecting by itself; no tap.
  const openNetworkFromCard = () => {
    if (nativeFire('openNetworkScreen')) setPlaybackStopped(true);
  };
  const splashNetwork: SplashNetwork = {
    status: networkStatus,
    card: networkCardUp,
    onOpenSettings: canOpenNetworkScreen ? openNetworkFromCard : undefined,
    // An older APK has no Network entry in its Back menu (it is gated on the
    // same `openNetworkScreen`), so say the path that exists there.
    hint: !bootMounted
      ? null
      : isAndroidWebView()
        ? tSplash('netCardHintApp')
        : tSplash('netCardHintDevice'),
    // The Back menu owns the remote while it is open; when it closes, focus is
    // parked back on the card's button.
    parkFocus: !playbackStopped,
  };
  // Plain black, sized to the canvas — what a quiet screen shows where the
  // splash / a card used to be. Two sides + size only (never four sides:
  // apps/web/CLAUDE.md #10, the inset-serialization landmine).
  const glassHoldNode = (
    <div
      data-edu-glass-hold="1"
      aria-hidden="true"
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        width: 'var(--led-w, 100%)',
        height: 'var(--led-h, 100%)',
        background: '#000',
      }}
    />
  );

  // The network card already says why and how to fix it; a second, technical
  // "Reconnecting… Failed to fetch" panel under it is noise (2026-10-26).
  const connectivityToast = connectivity.kind === 'reconnecting' && showReconnectToast && !glassQuiet && !networkCardUp ? (() => {
    const remainMs = Math.max(0, connectivity.nextRetryAt - Date.now());
    const remainSec = Math.ceil(remainMs / 1000);
    // Operator screenshot 2026-04-27 (post-deploy reconnect on M Series):
    // toast was getting clipped at the right edge because KioskSplash's
    // own `.kiosk-tech-chips` row sits at `bottom: 20-40px` centered, AND
    // my toast sat at `bottom-6` (24px) ALSO centered — both fighting for
    // horizontal space at the same vertical band. Pulled the toast WAY up
    // (bottom-40 = 160px) so it has clean separation from the splash
    // chips, and switched to `left-0 right-0 mx-auto` for centering which
    // doesn't depend on `transform: translateX(-50%)` interacting with
    // any parent transforms.
    return (
      <div
        className="fixed z-[9998] px-5 py-4 rounded-2xl bg-slate-900/95 text-white shadow-2xl border border-slate-700 backdrop-blur-md flex flex-wrap items-center justify-center [&>*+*]:ml-3"
        onClick={e => e.stopPropagation()}
        onKeyDown={e => e.stopPropagation()}
        // 2026-09-01 (Android-9 Taurus "Connecting…" field find): this toast
        // was placed against the LAYOUT VIEWPORT (`bottom-40 left-4 right-4
        // mx-auto`). On an LED poster the document is pinned to 320×1080
        // inside a 600–1920-wide viewport, so the toast centred at x≈960 —
        // OFF the glass. The operator saw a clean "Connecting to your CMS…"
        // and no error at all (Chromium 83 probe, c83-regfail.png). Every
        // other fixed root sizes from --led-w/--led-h; so does this one now.
        // Three sides only (top/left + width): a four-side object would
        // re-serialize to the `inset` shorthand (apps/web/CLAUDE.md #10).
        style={{
          top: 'calc(var(--led-h, 100vh) - 232px)',
          left: 'max(16px, calc((var(--led-w, 100vw) - 576px) / 2))',
          width: 'min(576px, calc(var(--led-w, 100vw) - 32px))',
        }}
        data-edu-reconnect-toast=""
        role="status"
        aria-live="polite"
      >
        <WifiOff className="w-6 h-6 text-red-400 shrink-0" />
        <div className="flex-1 min-w-0 text-center sm:text-left">
          {/* A plain sentence first; the technical reason (an HTTP status, an
              API code) stays only in small print, for whoever services the
              screen (statusCopy.ts). */}
          <div className="text-base font-semibold">
            {reconnectKind(connectivity.reason) === 'refreshing'
              ? tSplash('refreshingTitle')
              : connectivity.attempt > 1
                ? tSplash('reconnectAttempt', { n: connectivity.attempt })
                : tSplash('reconnectTitle')}
          </div>
          {reconnectKind(connectivity.reason) === 'unreachable' && (
            <div className="text-xs text-slate-300 mt-0.5">
              {tSplash('cannotReach')}{' '}
              {remainSec > 0 ? tSplash('retryIn', { seconds: remainSec }) : tSplash('retryingNow')}
            </div>
          )}
          {/* A timeout or an aborted request adds nothing to the line above it and
              reads as a fault ("signal is aborted without reason"): left out. */}
          {reconnectKind(connectivity.reason) === 'unreachable' && connectivity.reason && !/abort|timed? ?out/i.test(connectivity.reason) && (
            <div className="text-[10px] font-mono text-slate-500 mt-0.5 truncate" data-edu-reconnect-detail="">
              {connectivity.reason}
            </div>
          )}
        </div>
        <div className="flex [&>*+*]:ml-2 shrink-0">
          <button
            onClick={() => {
              // Kick the resilient retry chain ahead of its timer.
              setError(null);
              registerFailCountRef.current = 0;
              fetchFailCountRef.current = 0;
              fetchFailStreakStartedAtRef.current = null;
              if (registerRetryTimerRef.current) clearTimeout(registerRetryTimerRef.current);
              if (tickToastRef.current) clearInterval(tickToastRef.current);
              // Still registering (an unpair in place keeps the old screen id, so
              // the phase decides, not the id): register now. Otherwise fetch now.
              if (screenId && phase !== 'registering') fetchContent();
              else restartRegistration();
            }}
            className="text-xs font-bold px-3 py-1.5 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-white"
          >
            {tSplash('retryNow')}
          </button>
          <button
            onClick={handleExitApp}
            className="text-xs font-bold px-3 py-1.5 rounded-lg bg-slate-700 hover:bg-slate-600 text-white"
          >
            {tSplash('exit')}
          </button>
          <button
            onClick={() => {
              try { localStorage.removeItem('edu_device_fp'); } catch {}
              registerFailCountRef.current = 0;
              fetchFailCountRef.current = 0;
              setError(null);
              setConnectivity({ kind: 'connected' });
              restartRegistration();
            }}
            className="text-xs font-bold px-3 py-1.5 rounded-lg bg-slate-700 hover:bg-slate-600 text-white"
          >
            {tSplash('reset')}
          </button>
        </div>
      </div>
    );
  })() : null;

  // FIX (player-007): visible banner when the kiosk is connected over WS
  // but had to fall back to an unsigned dev_ token (no signed device JWT
  // in localStorage AND DEV_WS_ALLOW is not 'true'). Server rejects this
  // token in prod, so realtime is dead and the operator needs to act.
  // Bottom-right amber banner, kept distinct from the bottom-center
  // reconnecting toast so they don't visually collide.
  //
  // 2026-09-01 — the fixed corner chips size themselves off Tailwind
  // utilities, so on a 4K panel with no LED canvas pin they were a 14px
  // headline in a 384px box on 2160px of glass: an alert nobody standing in
  // the room can read. Every dimension below is the same value the Tailwind
  // class already computed, multiplied by `--splash-k` — identical at ≤1920,
  // proportional above it. Only two physical sides are ever set (bottom +
  // right / top + right), so these objects can never serialize to the
  // Chromium-83-hostile `inset` shorthand (apps/web/CLAUDE.md rule #10, 3rd variant).
  // A dashboard preview has no device credential by design: never warn there (2026-11-02).
  const unsignedWsBanner = unsignedWsTokenWarning && !glassQuiet && !isPreviewMode() ? (
    <div
      data-edu-player-control-surface
      className="fixed z-[10001] px-5 py-4 rounded-2xl bg-amber-500 text-amber-950 shadow-2xl border border-amber-300 flex items-start [&>*+*]:ml-3"
      role="alert"
      aria-live="assertive"
      style={{
        // 2026-12-11 — anchored to the LIT area, not the window: on an LED
        // poster the window is the 1920×1080 frame buffer and `right`/`bottom`
        // put this banner off the glass (ledCornerChip.ts).
        ...UNSIGNED_WS_BANNER_STYLE,
        paddingTop: 'calc(16px * var(--splash-k, 1))',
        paddingBottom: 'calc(16px * var(--splash-k, 1))',
        paddingLeft: 'calc(20px * var(--splash-k, 1))',
        paddingRight: 'calc(20px * var(--splash-k, 1))',
        // rounded-2xl under this repo's redefined radius scale (globals.css).
        borderRadius: 'calc(var(--radius, 1rem) * 1.8 * var(--splash-k, 1))',
      }}
    >
      <AlertTriangle
        className="w-6 h-6 shrink-0 mt-0.5"
        style={{
          width: 'calc(24px * var(--splash-k, 1))',
          height: 'calc(24px * var(--splash-k, 1))',
          marginTop: 'calc(2px * var(--splash-k, 1))',
        }}
      />
      <div
        className="flex-1 min-w-0"
        style={{ marginLeft: 'calc(12px * var(--splash-k, 1))' }}
      >
        <div
          className="text-base font-bold"
          style={{ fontSize: 'calc(16px * var(--splash-k, 1))', lineHeight: 1.5 }}
        >
          Real-time disabled
        </div>
        <div
          className="text-xs mt-1 leading-relaxed"
          style={{
            fontSize: 'calc(12px * var(--splash-k, 1))',
            marginTop: 'calc(4px * var(--splash-k, 1))',
          }}
        >
          Kiosk needs re-pairing — no signed device token available.
          Emergency events still arrive via 5–10 s polling fallback,
          but instant real-time is offline.
        </div>
      </div>
    </div>
  ) : null;

  // 2026-08-30 (reliability program W1-2) — the SERVER said this device's
  // credential is unproven (`requiresRePair` at register time). Content
  // keeps playing on renewed temporary tokens, so this is deliberately a
  // small corner chip, not a takeover — but it must exist: the silent
  // version of this state is how a screen ran for days on hourly tokens
  // with nobody told. Kept clear of the bottom-center toast and the
  // bottom-right unsigned-WS banner (which covers the unpaired-no-token
  // case; this one is "paired but trust expired").
  const repairRequiredChipNode = (
    <div
      data-edu-player-control-surface
      className="fixed z-[10001] px-4 py-3 rounded-xl bg-amber-500/95 text-amber-950 shadow-xl border border-amber-300 flex items-start [&>*+*]:ml-2.5"
      role="alert"
      aria-live="polite"
      data-edu-repair-chip=""
      style={{
        // 2026-12-11 — LEFT-anchored from `--led-w` so the chip (and the
        // restore code on it) lands on the lit strip of an LED poster, sized
        // to fit 320 px; it used to sit `right: 24px` of the 1920-wide frame
        // buffer, off the glass (ledCornerChip.ts).
        ...REPAIR_CHIP_STYLE,
        paddingTop: 'calc(12px * var(--splash-k, 1))',
        paddingBottom: 'calc(12px * var(--splash-k, 1))',
        paddingLeft: 'calc(16px * var(--splash-k, 1))',
        paddingRight: 'calc(16px * var(--splash-k, 1))',
        // rounded-xl under this repo's redefined radius scale (globals.css).
        borderRadius: 'calc(var(--radius, 1rem) * 1.4 * var(--splash-k, 1))',
      }}
    >
      <AlertTriangle
        className="w-5 h-5 shrink-0 mt-0.5"
        style={{
          width: 'calc(20px * var(--splash-k, 1))',
          height: 'calc(20px * var(--splash-k, 1))',
          marginTop: 'calc(2px * var(--splash-k, 1))',
        }}
      />
      <div
        className="flex-1 min-w-0"
        style={{ marginLeft: 'calc(10px * var(--splash-k, 1))' }}
      >
        <div
          className="text-sm font-bold"
          style={{ fontSize: 'calc(14px * var(--splash-k, 1))', lineHeight: 1.4285714 }}
        >
          Needs verifying
        </div>
        <div
          className="text-[11px] mt-0.5 leading-relaxed"
          style={{
            fontSize: 'calc(11px * var(--splash-k, 1))',
            marginTop: 'calc(2px * var(--splash-k, 1))',
          }}
        >
          This screen&rsquo;s trusted credential expired. Content continues on a
          temporary key, but re-pair it from the dashboard to restore full trust.
        </div>
        {restoreCode ? (
          <div
            data-testid="player-restore-code"
            data-edu-restore-code=""
            className="mt-1 font-bold"
            style={{
              fontSize: 'calc(13px * var(--splash-k, 1))',
              marginTop: 'calc(4px * var(--splash-k, 1))',
            }}
          >
            {tPlayerMenu('restoreCode', { code: restoreCode })}
          </div>
        ) : null}
      </div>
    </div>
  );

  // ── WHERE the chip is allowed to paint (2026-09-01) ────────────────────
  //
  // The chip used to render from all four render exits unconditionally,
  // which meant it sat over LIVE PUBLIC CONTENT — a lobby board, a menu, a
  // scoreboard — all day, for a condition the public cannot act on. Operator
  // call: admin state does not own public glass.
  //
  // The TRUTH is unchanged and still stated in three places that matter:
  // the dashboard chip (never expires), every operator surface here (splash /
  // paused / diagnostics card / info overlay — unconditional, forever), and
  // for the first 5 minutes after boot even over content, so an installer who
  // just power-cycled the panel gets an honest walk-up diagnostic. W1-2's
  // requirement — never silently "fine" while running on temporary tokens —
  // is preserved; only the PERMANENT public-glass placement is retired. See
  // `repairChipPolicy.ts`.
  //
  // `onOperatorSurface` is decided per render exit, not once, because two of
  // the exits (the template branch and the main return) can be showing EITHER
  // live content or a diagnostic view depending on state.
  // The operator asked from the dashboard to see the code (restoreCodeRequest.ts):
  // shown over content and through quiet glass for its bounded window, never
  // in a preview.
  const restoreCodeRequested = shouldShowRequestedRestoreCode({
    repairRequired,
    restoreCode,
    requestOpen: restoreCodeRequestOpen(restoreCodeRequest, performance.now()),
    preview: isPreviewMode(),
  });
  // 2026-12-11 — "Show code on screen" acknowledged BY VALUE (restoreCodeAck.ts).
  // After the commit that should paint the code, look at the glass itself: the
  // code element laid out inside the lit area. Then carry that value on the
  // next register and ask for that register now (the shared single-flight,
  // cooldown-gated recovery — one try now, one more after its cooldown).
  const restoreCodeAckReportedRef = useRef<number | null>(null);
  const restoreCodeAckRetryRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (typeof document === 'undefined') return;
    let codeOnGlass = false;
    try {
      const el = document.querySelector('[data-edu-repair-chip] [data-edu-restore-code]');
      const css = getComputedStyle(document.documentElement);
      const ledW = parseFloat(css.getPropertyValue('--led-w')) || window.innerWidth;
      const ledH = parseFloat(css.getPropertyValue('--led-h')) || window.innerHeight;
      codeOnGlass = elementOnLitGlass(el ? el.getBoundingClientRect() : null, ledW, ledH);
    } catch { codeOnGlass = false; }
    const due = restoreCodeAckDue({
      value: restoreCodeRequest.value,
      requested: restoreCodeRequested,
      alertUp: emergencyUp,
      codeOnGlass,
      lastReported: restoreCodeAckReportedRef.current,
    });
    if (due === null) return;
    restoreCodeAckReportedRef.current = due;
    pendingRestoreCodeAck = due;
    if (phaseRef.current !== 'playing') return; // the next register carries it
    void attemptCredentialRecoveryRef.current('restore-code-ack').then((outcome) => {
      if (outcome !== 'cooldown' || restoreCodeAckRetryRef.current) return;
      restoreCodeAckRetryRef.current = setTimeout(() => {
        restoreCodeAckRetryRef.current = null;
        if (pendingRestoreCodeAck === due && phaseRef.current === 'playing') {
          void attemptCredentialRecoveryRef.current('restore-code-ack');
        }
      }, RECOVERY_ATTEMPT_COOLDOWN_MS + 1_000);
    });
  }, [restoreCodeRequested, restoreCodeRequest.value, emergencyUp, restoreCode, phase]);
  useEffect(() => () => { if (restoreCodeAckRetryRef.current) clearTimeout(restoreCodeAckRetryRef.current); }, []);
  // ONE GATE (`repairChipPaints`): the chip is above the alert overlay in the
  // stacking order, so on every path — the request above or the placement
  // policy — it does not paint while any alert is up (`emergencyUp`, the same
  // verdict the network card uses).
  const renderRepairRequiredChip = (onOperatorSurface: boolean) =>
    repairChipPaints({
      alertUp: emergencyUp,
      requested: restoreCodeRequested,
      placementAllows:
        !glassQuiet &&
        !unsignedWsTokenWarning &&
        shouldShowRepairChip({
          repairRequired,
          onOperatorSurface,
          // `repairChipBootWindowOpen` is the one-shot timeout's verdict; while it
          // is still open we hand the policy the real elapsed time. Both paths
          // agree — the state exists only to guarantee a re-render at the edge.
          msSinceBoot: repairChipBootWindowOpen
            ? Date.now() - bootAtRef.current
            : REPAIR_CHIP_BOOT_WINDOW_MS,
        }),
    })
      ? repairRequiredChipNode
      : null;

  // Canvas-size editor — rendered in every phase so the operator can
  // open it from the Back menu ("Resize LED area") AND it stays mounted across
  // phase changes (e.g. so the save+reload doesn't disappear mid-input
  // if a SYNC fires). Initial values pre-fill from current override.
  const canvasOverride = readCanvasOverride();
  const canvasEditor = showCanvasEditor ? (
    <CanvasSizeEditor
      initialW={canvasOverride.w}
      initialH={canvasOverride.h}
      initialFitMode={canvasOverride.fitMode}
      onClose={() => setShowCanvasEditor(false)}
    />
  ) : null;

  // ── SOFT BLANK (2026-08-25) — the universal, unbrickable blank ─────────
  //
  // ⚠️ THIS IS A CROSS-BRANCH OVERLAY. It is hoisted here, beside
  // {otaOverlay} / {connectivityToast} / {unsignedWsBanner} /
  // {renderRepairRequiredChip(…)} / {canvasEditor},
  // because this component has FIVE render exits and an overlay that lives in
  // only one of them is a feature that silently does nothing on every screen
  // that takes a different exit.
  //
  // THAT IS NOT HYPOTHETICAL — it is the third time in this file:
  //   2026-04-29  {otaOverlay} missing from the TEMPLATE branch → "pushed the
  //               update and got no feedback on the player".
  //   2026-05-14  <TouchOverlay>/<TouchNavOverlay> missing from the TEMPLATE
  //               branch → "nothing happened on tap".
  //   2026-08-25  THIS overlay, shipped inside the non-template branch only.
  //               Field proof: G43 and M43 were both playing a single-zone
  //               EXTERNAL_HTML template playlist, so both took the
  //               `isTemplate && !playbackStopped` early return and never
  //               mounted the div. Every press audited `dispatched /
  //               delivered:true / mechanism web-overlay`; the panel logged
  //               "soft BLANK → overlay ON"; nothing changed on the glass.
  //               L55VEC, the one panel where Blank worked, had no active
  //               template schedule and so fell through to the main return.
  //
  // The rule that ends the pattern: render `{softBlankOverlay}` from EVERY
  // return in this component. `__tests__/softBlankRenderExits.test.ts` parses
  // this file and fails the build if any render exit omits it.
  //
  // The operator's Blank button is THIS: one black div, drawn by the player
  // itself. It never reaches the APK, so it can never take the device-admin
  // lock that latched a Goodview G43 and a Mobile A-Frame into an
  // unrecoverable vendor standby on the incident night. WAKE removes it; a
  // reload removes it; an emergency removes it. Hardware power is a separate
  // pair of verbs (POWER_OFF / POWER_ON) behind a proven-mechanism allowlist.
  //
  // EMERGENCY ALWAYS PUNCHES THROUGH — three independent guarantees:
  //   1. dispatchDisplayControl DROPS a BLANK while an emergency is displayed
  //      (and clears any overlay already up);
  //   2. the state-edge effect above force-clears on the emergency edge;
  //   3. this render condition, which cannot paint black over an alert even
  //      if 1 and 2 both somehow failed.
  // Plus zIndex 9990, BELOW EmergencyOverlay's 9999, so the overlay would
  // lose the stacking contest anyway.
  //
  // ⚠️ TAURUS (apps/web/CLAUDE.md #10): longhand top/right/bottom/left, never `inset` /
  // `inset-0`. All four are the SAME value, which is the uniform case the
  // Chromium-83 polyfill is built to force-zero — the non-uniform
  // serialization landmine (variant 3) does not apply.
  //
  // ── ONE NODE, TWO STATES (brightness split, 2026-08-25 later) ─────────
  //
  // The soft DIM renders through this same div at partial opacity instead of
  // stacking a second layer. One node means one render-exit rule, one paint
  // proof and one emergency clear — three of each is how they drift apart.
  // BLANK wins when both are set: opaque, and it swallows touches, which a
  // dim must never do.
  //
  // A dim can never reach opacity 1 (SOFT_DIM_MAX_ALPHA caps it at 0.85), so
  // "dimmed" always stays visibly distinguishable from "blanked" — and a
  // brightness slider can never black out a wall-mounted panel.
  // An active status without decoded emergency media used to leave the
  // screen black while still claiming `em:` render proof. Keep a legible,
  // opaque alert on every render branch until its designed content loads.
  // 2026-10-26 (the MEDICAL drill at a launch site) — a DRILL's protective
  // surface is never red: the same indigo the API's drill board and the
  // dashboard use, and it says so in the operator's language. The protective
  // surface itself is unchanged for a live alert.
  const emergencyIsDrill = activeEmergency?.isDrill === true;
  // 2026-10-31 — the typed surface IS the system board, as far as a page can
  // draw it: the same words (`systemEmergencyBoardText`, the manifest's rule
  // in @cms/api-types) on the same colour (`systemEmergencyBoardColor`), bold,
  // centred, fitted. It used to be its own red (#b91c1c), a triangle and the
  // bare type name, so when the manifest's DEFAULT_EMERGENCY board landed the
  // glass visibly changed from one red board to another. The one case it still
  // bridges is a push with an older staging payload or operator text; it
  // should look like what follows it.
  const emergencyFallbackText = activeEmergency
    ? systemEmergencyBoardText({
        type: String(activeEmergency.type || activeEmergency.title || tEmergency('trigger').toUpperCase()),
        isDrill: emergencyIsDrill,
        textBlob: typeof activeEmergency.textBlob === 'string' && activeEmergency.textBlob.length > 0 ? activeEmergency.textBlob : null,
        scopeNote: typeof activeEmergency.scopeNote === 'string' && activeEmergency.scopeNote.length > 0 ? activeEmergency.scopeNote : null,
      })
    : '';
  const emergencyFallback = activeEmergency &&
    (!playlist?.isEmergency || (isTemplate ? !emergencyTemplateReady :
      !mediaReady || displayIndex === null ||
      !/^(image|video)\//.test(sorted[displayIndex]?.asset?.mimeType || '') ||
      allAssetsFailed || normalFilesSetAside || allItemsUnplayable)) ? (
      <div
        role="alert"
        data-edu-emergency-root="fallback"
        data-edu-emergency-identity={emergencyPaintIdentity(activeEmergency)}
        data-edu-emergency-drill={emergencyIsDrill ? 'true' : undefined}
        style={{ position: 'fixed', top: 0, left: 0, width: emergencyFaceStage?.width ?? 'var(--led-w, 100vw)', height: emergencyFaceStage?.height ?? 'var(--led-h, 100vh)', backgroundColor: systemEmergencyBoardColor(activeEmergency.severity, emergencyIsDrill), color: '#fff', zIndex: 9998 }}
      >
        <FitToViewport padding={40}>
          <div style={{ textAlign: 'center', maxWidth: '90vw', overflowWrap: 'break-word' }}>
            {/* The first paragraph is the heading (the type's headline, or the
                drill mark); the action lines follow — one block, the system
                board's words, weight and leading. */}
            {emergencyFallbackText.split('\n\n').map((para, i) => i === 0
              ? <h1 key={i} style={{ fontSize: 100, fontWeight: 800, lineHeight: 1.15, whiteSpace: 'pre-wrap', margin: 0 }}>{para}</h1>
              : <p key={i} style={{ fontSize: 100, fontWeight: 800, lineHeight: 1.15, whiteSpace: 'pre-wrap', margin: '1.15em 0 0' }}>{para}</p>)}
          </div>
        </FitToViewport>
      </div>
    ) : null;
  const softBlankOverlay =
    (softBlank || softDim > 0) && !activeEmergency && !pushedEmergencyMessage && !polledEmergencyHeld ? (
      <div
        data-edu-soft-blank={softBlank ? '1' : undefined}
        onClick={e => e.stopPropagation()}
        onKeyDown={e => e.stopPropagation()}
        data-edu-soft-dim={!softBlank && softDim > 0 ? String(softDim) : undefined}
        ref={softBlankNodeRef}
        aria-hidden="true"
        style={{
          position: 'fixed',
          top: 0,
          left: 0,
          // 2026-09-01 (G-fleet P0): a fixed box with four zero sides is the
          // LAYOUT viewport — ~720×1280 CSS px on the 3× 2160×3840 WebViews
          // — so a dashboard BLANK covered one third of the panel. Size from
          // the canonical canvas like every other player root; two sides
          // only (never the four-side shorthand — apps/web/CLAUDE.md rule #10).
          width: 'var(--led-w, 100vw)',
          height: 'var(--led-h, 100vh)',
          zIndex: 9990,
          background: '#000000',
          opacity: softBlank ? 1 : softDim,
          // A BLANK swallows touches rather than letting a visitor interact
          // with content they cannot see — a kiosk that looks off must behave
          // off; Wake, or any page reload, brings it back. A DIM must not:
          // the content is still readable and still meant to be usable, so
          // the film has to be transparent to hit-testing.
          pointerEvents: softBlank ? 'auto' : 'none',
        }}
      />
    ) : null;

  // ─── Pre-content escape panel (2026-08-30, field install) ───
  // Two brand-new units were bricked at install time: the remote's Back key
  // dispatched edu-show-stop-overlay → setPlaybackStopped(true), but the
  // `registering` / `pairing` early returns render NOTHING for that state —
  // Back visibly did nothing (and a second press toggled it back off). The
  // operator had no exit, no retry, and no way back into the on-device
  // setup checklist (its only glass re-entry is a TOUCH corner-hold).
  //
  // This panel is what Back now opens on the pre-content phases. Remote-first:
  // RemoteOptions captures arrows and OK explicitly; real buttons alone
  // do not provide spatial navigation on every OEM WebView.
  // Spacing via margins, not `gap` (Chromium-83 Taurus floor); positioning
  // via four longhand sides (never `inset`).
  const retryConnectionNow = () => {
    // Kick the resilient retry chain ahead of its timer — same recovery the
    // connectivity toast's "Retry now" runs.
    setError(null);
    registerFailCountRef.current = 0;
    fetchFailCountRef.current = 0;
    fetchFailStreakStartedAtRef.current = null;
    if (registerRetryTimerRef.current) clearTimeout(registerRetryTimerRef.current);
    if (tickToastRef.current) clearInterval(tickToastRef.current);
    if (screenId && phase !== 'registering') fetchContent();
    else restartRegistration();
  };
  const escapeButtonCls =
    'px-6 py-3 text-sm font-bold rounded-2xl transition-all shadow-sm focus:outline-none focus:ring-4 focus:ring-indigo-300 focus:scale-95';
  const preContentEscapeOverlay = playbackStopped ? (
    <RemoteOptions
      aria-label="Screen options"
      style={{
        position: 'fixed',
        top: 0, left: 0,
        // Canonical canvas, never the layout viewport (2026-09-01, G-fleet P0).
        width: 'var(--led-w, 100vw)',
        height: 'var(--led-h, 100vh)',
        zIndex: 9985,
        background: 'rgba(15, 23, 42, 0.92)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <div className="bg-white rounded-3xl shadow-2xl px-8 py-7 max-w-md w-[92%] text-center">
        <h2 className="text-xl font-extrabold text-slate-800 mb-1">{tSplash('optionsTitle')}</h2>
        <p className="text-xs text-slate-500 mb-5">
          {connectivity.kind === 'reconnecting'
            ? tSplash('optionsNotConnected', {
                reason: connectivity.reason || tSplash('optionsNoServer'),
                n: connectivity.attempt,
                host: (() => { try { return new URL(getApiRoot()).host; } catch { return tSplash('optionsTheServer'); } })(),
              })
            : tSplash('optionsHint')}
        </p>
        <div className="flex flex-wrap items-center justify-center [&>*]:m-1.5">
          <button
            autoFocus
            onClick={() => { setPlaybackStopped(false); setExitUnavailable(false); }}
            className={`${escapeButtonCls} bg-indigo-600 hover:bg-indigo-700 text-white`}
          >
            {tSplash('keepWaiting')}
          </button>
          <button
            onClick={() => { setPlaybackStopped(false); setExitUnavailable(false); retryConnectionNow(); }}
            className={`${escapeButtonCls} bg-white border border-slate-200 hover:bg-slate-50 text-slate-700`}
          >
            {tSplash('retryNow')}
          </button>
          {bootMounted && isAndroidWebView() && (
            <button
              onClick={() => {
                // Raise the native first-boot checklist so the grants can be
                // finished from the glass (v1.1.6+ APKs). Fire-and-forget —
                // the APK logs its own refusal if a gate owns the screen.
                nativeFire('openSetupChecklist');
                setPlaybackStopped(false);
                setExitUnavailable(false);
              }}
              className={`${escapeButtonCls} bg-white border border-slate-200 hover:bg-slate-50 text-slate-700`}
            >
              {tSplash('finishSetup')}
            </button>
          )}
          {bootMounted && isAndroidWebView() && nativeHas('openNetworkScreen') && (
            <button
              onClick={() => {
                // 2026-10-23 (APK ≥ 1.1.53) — VenueOS's own on-screen Network
                // screen (Wi-Fi + Ethernet). Fire-and-forget; the APK refuses
                // it over an alert and logs why. This menu stays open under
                // it, so Back from the Network screen comes back HERE.
                nativeFire('openNetworkScreen');
              }}
              className={`${escapeButtonCls} bg-white border border-slate-200 hover:bg-slate-50 text-slate-700`}
            >
              {tSplash('network')}
            </button>
          )}
          {bootMounted && isAndroidWebView() && nativeHas('importFromUsb') && (
            <button
              data-edu-import-usb=""
              onClick={() => {
                // 2026-10-26 (APK ≥ 1.1.55) — read the USB drive now; the APK's
                // USB card says what it found, with the fix on its focused
                // button. Fire-and-forget; the APK refuses it over an alert.
                // This menu stays open under the card, so Back comes back HERE.
                importFromUsb();
              }}
              className={`${escapeButtonCls} bg-white border border-slate-200 hover:bg-slate-50 text-slate-700`}
            >
              {tPlayerMenu('importFromUsb')}
            </button>
          )}
          <button
            onClick={handleExitApp}
            disabled={exitUnavailable}
            className={`${escapeButtonCls} bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 disabled:opacity-50`}
          >
            {exitUnavailable ? tSplash('exitUnavailable') : tSplash('exitToLauncher')}
          </button>
        </div>
      </div>
    </RemoteOptions>
  ) : null;
  // One-line standing hint so the escape panel is discoverable from across
  // the room on a kiosk. Gated on bootMounted (hydration contract — it reads
  // the bridge) and shown only where a remote is plausible (Android shell).
  const remoteBackHint = bootMounted && isAndroidWebView() && !playbackStopped && !glassQuiet ? (
    <div
      aria-hidden="true"
      style={{
        position: 'fixed',
        // Bottom of the CANVAS, not of the layout viewport (2026-09-01):
        // `bottom: 4` sat a third of the way down the 3× portrait panels.
        top: 'calc(var(--led-h, 100vh) - 22px)',
        left: 0,
        width: 'var(--led-w, 100vw)',
        zIndex: 9984,
        textAlign: 'center',
        fontSize: 11,
        fontWeight: 600,
        color: 'rgba(100, 116, 139, 0.85)',
        pointerEvents: 'none',
      }}
    >
      {tSplash('backHint')}
    </div>
  ) : null;

  const emergencyMessageOverlay = tenantId ? (
        <EmergencyOverlay
          key="emergency-message-overlay"
          message={pushedEmergencyMessage}
          tenantId={tenantId}
          apiUrl={`${getApiRoot()}/api/v1`}
          pollMs={10_000}
          // P0-2 (life-safety) — paired kiosks carry a device JWT, not a
          // session cookie. Passing it makes the overlay poll the
          // device-authed /emergency/messages endpoint with a Bearer
          // token (the user-session /emergency/status 401s for devices,
          // and the old credentials:'include' poll silently swallowed
          // it). screenId is passed for completeness; the server reads
          // the screen id from the token's verified `sub`.
          screenId={screenId}
          deviceToken={getDeviceToken()}
          // Deep-audit F2b (2026-08-30) — the second, manifest-independent
          // leg for tenant-wide alerts: the overlay's own poll already
          // carries the tenant's live emergencyStatus; when it says ACTIVE
          // and this page is NOT displaying an alert, force an immediate
          // (preempting) reconcile instead of waiting out a slow poll.
          // Stable useCallback — see its definition for why.
          onTenantEmergencyHint={onTenantEmergencyHint}
          onPolledActiveChange={onPolledEmergencyActiveChange}
          onPolledMessageChange={onPolledEmergencyMessageChange}
          onBannerLayoutChange={onBannerLayoutChange}
          fullPresentation={emergencyBannerRefused}
          // 2026-11-23 — a tenant alert outranks a banner: held, not drawn
          // (see `tenantAlertUp`). The message prop stays set, so the
          // overlay's own poll does not start and re-raise it.
          suppressBanner={tenantAlertUp}
        />
      ) : null;

  // A hold selects the web engine so the ALERT can draw. Until its playlist
  // commits, the old regular playlist must not mount a web video (or its
  // autoplay icon) in the gap left by the removed native surface.
  //
  // 2026-10-23 (launch QA B3) — only a TAKEOVER alert takes this path: a
  // manifest override, a full-screen pushed / polled message (SOS, media,
  // CRITICAL text), a pending signed OVERRIDE, or the hold raised with no
  // identified reason. A routine INFO / WARN text broadcast is a BANNER that
  // overlays the running content (`emergencyMessageOverlay` is also mounted on
  // the normal branch), so it must not blank the glass red under its banner.
  // The decision is the pure `decideEmergencySurface` (unit-tested per shape);
  // the guard below keeps the same inputs the surface always honoured —
  // emergencyRenderHold, activeEmergency, pushedEmergencyMessage,
  // polledEmergencyHeld — and `!playlist?.isEmergency`.
  const emergencySurface = decideEmergencySurface({
    activeEmergency: !!activeEmergency,
    pushed: pushedEmergencyMessage,
    polledActive: polledEmergencyHeld,
    polledTakeover: polledEmergencyTakeover,
    renderHold: emergencyRenderHold,
    playbackHeld: emergencyPlaybackHold,
    bannerRefused: emergencyBannerRefused,
    pendingOverrideConfirm: !!pendingOverrideConfirmRef.current,
    playlistIsEmergency: playlist?.isEmergency === true,
  });
  // 2026-10-26 — `hold`: the display hold is engaged (observed on the APK at
  // boot, or raised by this page) and nothing identifies the alert yet. No
  // content may mount under an engaged hold — a page reloaded mid-alert by
  // the APK's paint-proof ladder used to boot onto its cached NORMAL manifest
  // — but the page cannot claim an emergency it has no evidence for either
  // (rule 10), least of all a red one during a drill: black, no words, until
  // the live manifest decides. The pending surface (a signed OVERRIDE whose
  // payload named no type) stays, coloured by what the push said.
  const pendingSurfaceIsDrill = emergencyIsDrill || pendingOverrideDrill;
  // 2026-11-27 — a banner the page knows only from the overlay's own poll (no
  // push reached this screen) hides the pending words like a pushed one when
  // no tenant alert is up (`pendingTextHiddenBy`).
  const polledBannerUp = polledBannerShown({ polledActive: polledEmergencyHeld, polledTakeover: polledEmergencyTakeover });
  const holdOnly = emergencySurface === 'hold';
  if ((emergencySurface === 'takeover' || holdOnly) && !playlist?.isEmergency) {
    return (
      <div data-edu-emergency-transition="true" data-edu-emergency-hold={holdOnly ? 'true' : undefined} data-edu-emergency-drill={!holdOnly && pendingSurfaceIsDrill ? 'true' : undefined} style={{ position: 'fixed', top: 0, left: 0, width: emergencyFaceStage?.width ?? 'var(--led-w, 100vw)', height: emergencyFaceStage?.height ?? 'var(--led-h, 100vh)', background: holdOnly ? '#000' : pendingSurfaceIsDrill ? '#3730a3' : '#dc2626', color: '#fff' }}>
        {emergencyFallback || (!pendingTextHiddenBy(pushedEmergencyMessage, tenantAlertUp, polledBannerUp) && !holdOnly && (
          // No alert identity yet: this is a protective pending surface,
          // never an overlay-painted receipt for an unknown alert. A
          // FULL-SCREEN pushed message (which paints its own alert) hides
          // these words; a held banner is not drawn over a tenant alert
          // (2026-11-23), so it never leaves the glass wordless. With no
          // tenant alert a banner-class message hides them too, as before:
          // this surface is then only its full-screen form. The same for a
          // banner known only to the overlay's poll (2026-11-27).
          <div role="alert" data-edu-emergency-pending="true" style={{ fontSize: 72, fontWeight: 900, textAlign: 'center', padding: 40 }}>{pendingSurfaceIsDrill ? tEmergency('drill.playerBanner') : tEmergency('trigger').toUpperCase()}</div>
        ))}
        {emergencyMessageOverlay}
      </div>
    );
  }

  // ─── Render: Registering ───
  // A quiet (paired, has shown content) screen never paints the splash: it
  // holds black until its content is up (the cover, when a reload left one,
  // paints the previous frame on top until then).
  if (phase === 'registering' && glassQuiet) {
    return (
      <>
        {glassHoldNode}
        {/* Both null on a quiet screen; kept so every render exit carries the
            cross-branch overlays (softBlankRenderExits.test.ts). */}
        {otaOverlay}
        {connectivityToast}
        {canvasEditor}
        {softBlankOverlay}
        {emergencyFallback}
        {emergencyMessageOverlay}
        {preContentEscapeOverlay}
      </>
    );
  }
  if (phase === 'registering') {
    return (
      <>
        <KioskSplash
          mode="registering"
          brandName={brandName}
          resolution={splashResolution}
          apkVersion={apkVersion}
          managerVersion={managerVersion}
          otaProgress={otaProgress}
          latestApkVersion={otaTargetVersion(serverOtaState?.message, latestApkVersion, apkVersion)}
          onInstallUpdate={handleInstallUpdate}
          hardwareModel={manifestHardwareModel}
          network={splashNetwork}
        />
        {otaOverlay}
        {connectivityToast}
        {unsignedWsBanner}
        {/* Splash = an operator surface: the chip is unconditional here. */}
        {renderRepairRequiredChip(true)}
        {canvasEditor}
        {softBlankOverlay}
        {emergencyFallback}
        {emergencyMessageOverlay}
        {preContentEscapeOverlay}
        {remoteBackHint}
      </>
    );
  }

  // ─── Render: Pairing Code Screen ───
  if (phase === 'pairing') {
    return (
      <>
        <KioskSplash
          mode="pairing"
          brandName={brandName}
          pairingCode={pairingCode}
          resolution={splashResolution}
          apkVersion={apkVersion}
          managerVersion={managerVersion}
          otaProgress={otaProgress}
          latestApkVersion={otaTargetVersion(serverOtaState?.message, latestApkVersion, apkVersion)}
          onInstallUpdate={handleInstallUpdate}
          hardwareModel={manifestHardwareModel}
          network={splashNetwork}
          orientation={pendingPairOrientation}
          onOrientationChange={(value) => {
            // 1. Instant local rotation via the native bridge — the
            //    kiosk visibly rotates the moment the operator taps a
            //    button, BEFORE the server has been notified. No round-
            //    trip lag during setup.
            // AND-002 — fire-and-forget, never throws. A false return
            // means no APK here and the CSS fallback effect handles it.
            // On a poster-class box the LED canvas is the shape; never
            // rotate the frame buffer (2026-09-02). The button still records
            // the operator's choice server-side; the box stays AUTO.
            const posterBox = isPosterClassUserAgent(typeof navigator !== 'undefined' ? navigator.userAgent : '');
            nativeFire('setOrientation', posterBox ? 'AUTO' : value);
            // Drive the active-button highlight + the CSS-fallback
            // effect (which only kicks in for PORTRAIT on Android-API-
            // ignoring ROMs).
            setPendingPairOrientation(value);
            setManifestOrientation(posterBox ? 'AUTO' : value);
            // 2. Persist on the server when we can. The Screen row
            //    exists from registration (well before tenant claim),
            //    so the device JWT can write to /:id/orientation/device
            //    as soon as we have a screenId. If we don't yet, the
            //    setPendingPairOrientation state preserves the choice
            //    for retry on the next render where screenId lands.
            if (screenId) {
              (async () => {
                try {
                  const tok = getDeviceToken();
                  if (!tok) return; // pre-token render; manifest path retries
                  await fetch(`${getApiRoot()}/api/v1/screens/${screenId}/orientation/device`, {
                    method: 'PUT',
                    headers: {
                      'Authorization': `Bearer ${tok}`,
                      'Content-Type': 'application/json',
                    },
                    body: JSON.stringify({ orientation: value, reason: 'pairing-splash' }),
                  });
                } catch {
                  // Server persist failed (network blip / pre-pair).
                  // Local rotation still applied; the persistence will
                  // retry on next render if the operator taps again,
                  // and dashboard-side change still works post-pair.
                }
              })();
            }
          }}
        />
        {otaOverlay}
        {connectivityToast}
        {unsignedWsBanner}
        {/* Splash = an operator surface: the chip is unconditional here. */}
        {renderRepairRequiredChip(true)}
        {canvasEditor}
        {softBlankOverlay}
        {emergencyFallback}
        {emergencyMessageOverlay}
        {preContentEscapeOverlay}
        {remoteBackHint}
      </>
    );
  }

  // ─── Render: Connecting ───
  // 2026-04-28 — operator: "why cant this screen be the one that
  // says connecting to your cms and then just refreshes connected
  // ....so you have one screen for when you not paired and then you
  // have this one for when your paired". Removed — we now fall
  // through to the playback render path, which (because there's no
  // currentItem yet) renders the inline "Screen Paired Successfully"
  // view. That view's title/subtitle are conditional on phase so it
  // displays "Connecting to your CMS…" while the manifest is being
  // fetched. ONE post-pair splash, one pre-pair splash. Done.

  // Legacy `phase === 'offline'` block intentionally REMOVED — operator
  // reported (2026-04-27 with screenshot) the kiosk getting stuck on
  // "Reconnecting… Registration HTTP 500 / Next attempt in 3s" with the
  // countdown frozen forever, requiring force-stop to recover. Root
  // cause was setPhase('offline') triggering a useEffect cleanup that
  // wiped the just-scheduled retry timers. The non-blocking
  // `connectivityToast` JSX (defined above the phase returns) replaces
  // it with a ref-loop-driven retry that never freezes.

  // (sceneTick / idleResetTimerRef / sorted / isItemValid /
  // markItemFailed / markItemSucceeded hooks were moved above the early
  // returns to satisfy the Rules of Hooks.)
  // The slot the readiness gate chose (mediaReadiness.ts): under free-run the
  // first PLAYABLE slot from the counter; under sync the timeline's slot, or
  // the last shown slide while that slot's file is still downloading.
  // React key of a slide: the item id, plus a re-mount nonce once the last
  // good file failed (glass continuity — a fresh element is the retry).
  const slideKey = (item: { id: string }): string => {
    const n = slideRetryNonce[String(item.id)];
    return n ? `${item.id}#r${n}` : item.id;
  };
  const currentItem = displayIndex !== null && isItemValid(sorted[displayIndex]) ? sorted[displayIndex] : null;
  const isVideo = currentItem?.asset?.mimeType?.startsWith('video/');
  const useVideoPlaylistDeck = playlistDeckAllowed && !syncActiveRef.current &&
    !!currentItem && countDistinctPlayable(sorted, playableAt) > 1 &&
    sorted.every(item => item.asset?.mimeType?.startsWith('video/'));
  const playlistVideoSource = (item: (typeof sorted)[number]) => {
    const url = item.asset?.fileUrl || '';
    return { id: String(item.id), src: url.startsWith('http') ? url : `${getApiRoot()}${url}`, muted: item.muted !== false };
  };
  const fileUrl = currentItem?.asset?.fileUrl || '';
  const rawResolvedUrl = fileUrl.startsWith('http') ? fileUrl : `${getApiRoot()}${fileUrl}`;
  // audit §2 P0-4 — route IMAGES through the asset CDN edge proxy so repeat
  // cross-kiosk/cross-load fetches hit the edge instead of Supabase origin.
  // resolveAssetUrl is a no-op until NEXT_PUBLIC_ASSET_CDN is set, so this is
  // inert today. IMAGES ONLY: video stays on the raw Supabase URL because the
  // service-worker range cache is keyed on it — proxying video would change
  // the key and re-download every loop. (full-resolution preserved; the proxy
  // changes the host, not the bytes — safe for 1080p/4K unlike transforms.)
  const resolvedUrl = currentItem?.asset?.mimeType?.startsWith('image/')
    ? resolveAssetUrl(rawResolvedUrl)
    : rawResolvedUrl;

  // Template rendering
  // Gated on !playbackStopped — when paused, fall through to the
  // non-template render below so the inline "Screen Paired
  // Successfully" view handles the paused state instead of the
  // (now-deleted) dark KioskSplash mode='stopped' overlay.
  if (isTemplate && !playbackStopped) {
    const tpl = playlist.template;
    const allZones = tpl.zones || [];
    // Phase D2 — scene-aware zone filter. Three cases:
    //   1. currentSceneId set (operator-driven scene change)
    //      → render zones whose sceneId matches
    //   2. currentSceneId null AND tpl.scenes has a default scene
    //      → render zones for the default scene (multi-scene template
    //        starting fresh)
    //   3. currentSceneId null AND no scenes (legacy template, or
    //      zones with sceneId === null) → render every zone
    // Case 3 preserves the v1 behavior for single-scene templates
    // exactly, since the D2 migration backfilled every zone's
    // sceneId to its default scene.
    const tplScenes: any[] = Array.isArray((tpl as any).scenes) ? (tpl as any).scenes : [];
    // The one start-page rule (touchPageHistory.ts startPage), the same the
    // page walk uses for Back.
    const defaultScene = startPage(tplScenes);
    // The page on the glass is derived from the CURRENT content every render
    // (pageRotation.ts): a stale or deleted page id, or an empty start page
    // on a Touch-off board, never blanks the screen while a page has content.
    const activeSceneId = resolveActivePage({ pages: tplScenes, zones: allZones, requested: currentSceneId, isTouch: isTouchTemplate });
    const zones = activeSceneId
      ? allZones.filter((z: any) => !z.sceneId || z.sceneId === activeSceneId)
      : allZones;
    // Shared zones (a footer) are on every page; they do not make a page
    // worth showing, so they never hide the empty-page notice below.
    const activePageHasOwnZones = !!activeSceneId && allZones.some((z: any) => z.sceneId === activeSceneId);

    // v1.0.16 — auto-promote interactive UX when the template
    // contains a WEBPAGE zone. Operator (2026-04-27): "when i push a
    // URL it will normally mean its a touch screen and if a mouse
    // click just pops up another menu that means a finger click will
    // do the same... what should work is an exit on the remote
    // control takes me out of the playlist but otherwise i should be
    // able to use the website with my finger or a mouse."
    //
    // We were treating webpage templates as static signage —
    // cursor-none + click-anywhere-to-toggle-overlay killed every
    // attempt to interact with the embedded site. Detecting WEBPAGE
    // zones flips us into the same UX bucket as the explicit "touch
    // template" flag: cursor visible, clicks pass through to the
    // iframe / zone, and only the remote's Back/Exit key brings up
    // the Stop overlay (already wired through edu-show-stop-overlay).
    // 2026-09-28 — Website Tabs is interactive by definition (visitors tap
    // the tabs and browse the site), so it takes the same bucket even on a
    // template whose touch flag was never set.
    const hasWebpageZone = zones.some((z: any) => z.widgetType === 'WEBPAGE' || z.widgetType === 'WEBSITE_TABS');
    const isInteractive = isTouchTemplate || hasWebpageZone;

    // Protocol 3 (2026-10-12): the template's background, painted by the root
    // today. While a native zone is on glass the root goes transparent and a
    // BACKDROP child paints the same background with an even-odd hole cut at
    // every native zone's rect (nativeZones.ts holeClipPath) — the hardware
    // surface shows through there; every other pixel stays exactly as it was.
    //
    // 2026-12-13 (owner-reported) — ONE composition: the background is painted
    // by TemplateScaler on the very rectangle the scaled design occupies, so it
    // takes the foreground's transform in every fit mode (it used to be
    // `cover`ed over this whole root while the scene was fitted, and slid away
    // from it on a square display). The root paints only the calm colour
    // around the composition: the base colour, else black. Where the display's
    // aspect matches the design the backdrop is the whole root — the same
    // pixels as before (tests/e2e/background-truth.spec.ts). The stack itself
    // (colour, gradient, image) is lib/template-background.ts, shared with the
    // editor canvas and Preview.
    const templatePaint = templateBackground(tpl);
    // The brand this template is drawn in, on its own box (TemplateScaler). The
    // root holds the alert overlays too, so it only gets the resolved colour.
    // Alert content takes no brand: its boards look as they always have.
    const templateVars = playlist.isEmergency === true ? undefined : templateBrandVars(tpl.brandPalette) ?? templateBrandVars(brandPalette);
    const templateBg: React.CSSProperties = { background: resolveTemplateBrandColour(templatePaint.base, templateVars) };
    const templateHoles = Object.entries(nativeHoles).filter(([slot, r]) => slot.startsWith('zone:') && r).map(([, r]) => r as NativeHoleRect);
    const templateHoleOpen = templateHoles.length > 0;
    const faceDefaultAlert = !!emergencyFaceStage && !!activeEmergency && playlist?.isEmergency === true && playlist.systemEmergencyLayout === true;
    const designW = faceDefaultAlert ? emergencyFaceStage.width : tpl.screenWidth || 1920;
    const designH = faceDefaultAlert ? emergencyFaceStage.height : tpl.screenHeight || 1080;
    const nativeZoneCount = (() => {
      if (!nativeVideoItems || nativeVideoProtocol !== 3 || isInteractive || tplScenes.length > 0 || !!activeEmergency || playlist?.isEmergency === true) return 0;
      return zones.filter((z: any) => z.widgetType === 'VIDEO' && !!nativeZoneItemFor(nativeVideoItems, `zone:${z.id}`)).length;
    })();
    // 1.1.41 — a native slot sits ABOVE the window, so nothing of the page can
    // draw over it: a VIDEO zone another zone overlaps stays web (`zone-overlap`).
    const nativeOverlappedZones = nativeZoneCount > 0 ? overlappedTemplateZoneIds(zones) : null;

    // Stop splash short-circuit before rendering template widgets
    // so the whole widget tree tears down (stopping any animations,
    // video loops, weather polls, etc.) during the stop.
    // 2026-04-28 — playbackStopped no longer renders the dark
    // KioskSplash mode='stopped'. We don't early-return here; the
    // outer `if (isTemplate && !playbackStopped)` guard further
    // up means a template playlist with playbackStopped=true
    // never enters this branch in the first place. It falls
    // through to the non-template render path, where the inline
    // "Screen Paired Successfully" view (further down) detects
    // playbackStopped and shows the paused variant with playlist
    // list + Resume/Sync/Exit/Unpair buttons.

    return (
      <div
        className={`fixed top-0 right-0 bottom-0 left-0 ${isInteractive ? '' : 'cursor-none'}`}
        // 2026-10-11 (owner decision) — the canvas is a PASSIVE container.
        // It used to be role=button / tabIndex=0 with click + Enter/Space
        // handlers that opened the "Screen information" card, and that card
        // kept appearing over unattended content (the Vision Core X80
        // photograph). A tap or key press on playing content now does
        // NOTHING; an interactive template (touch / WEBPAGE) still passes
        // clicks through to its own widgets. The ONLY operator surface is
        // the Back menu (`edu-show-stop-overlay` / Escape — the window-level
        // listener, which needs no focus to work).
        data-edu-player-root="template"
        data-edu-emergency-root={emergencyTemplateReady ? 'template' : undefined}
        data-edu-emergency-identity={emergencyTemplateReady ? emergencyTemplateIdentity : undefined}
        ref={templateRootRef}
        style={{
          // 2026-05-13 — Inline-style fallback. Operator reported
          // (Taurus LED) publishing the Rainbow Animated Portrait
          // template → screen went pure black. Root cause: the
          // wrapper relied on Tailwind's `fixed top-0 right-0 bottom-0 left-0` for
          // full-screen positioning. When Tailwind fails to load
          // on the Taurus WebView (cert/CDN/cache — see kiosk-splash
          // 2026-05-13 entry for the same class of bug), the
          // wrapper collapses to a default block element with
          // height:auto, which is 0 once its children all use
          // position:absolute (they're taken out of normal flow).
          // The zones absolute-position relative to <body> instead
          // of this wrapper, AND the wrapper paints no background,
          // so the screen falls back to body's #000 fill = pure
          // black. Pinning position/inset/size inline makes the
          // template canvas survive Tailwind absence.
          position: 'fixed',
          top: 0, left: 0, right: 0, bottom: 0,
          // ── THE CANONICAL CANVAS, NOT THE VIEWPORT (2026-09-01, G-fleet P0) ──
          // `100vw × 100vh` is the LAYOUT viewport. On the 3× Android
          // WebViews of the 2160×3840 portrait fleet that is ~720×1280 CSS
          // px, while the pin script (player/layout.tsx) has already sized
          // the document to the panel's real 2160×3840. TemplateScaler then
          // measured THIS wrapper and drew every template into one third of
          // the glass, top-left, the rest black (Codex root-cause, 2026-09-01;
          // exposed fleet-wide by the 08-24 AUTO→PORTRAIT orientation change).
          // The media branch below already sizes from --led-w/--led-h; this
          // wrapper was the one that was missed. Same var, same fallback.
          width: emergencyFaceStage?.width ?? 'var(--led-w, 100vw)',
          height: emergencyFaceStage?.height ?? 'var(--led-h, 100vh)',
          overflow: 'hidden',
          cursor: isInteractive ? undefined : 'none',
          // BLACK stays, deliberately: an unlit LED pixel is black, and
          // white bars around a contain-fitted template would glare on a
          // wall. It is also the last thing standing if a template row
          // somehow states no background — which the API stopped allowing
          // on 2026-09-15 (see packages/api-types/src/template-background.ts).
          // The editor's matching fallback is WHITE, and that is not a bug
          // to reconcile: each is right for its own surface, which is
          // exactly why the ROW has to state the answer rather than leave
          // it to whichever surface draws it. Do NOT "align" these two.
          ...(templateHoleOpen ? { backgroundColor: 'transparent', background: 'transparent' } : templateBg),
          ...broadcastContentStyle(broadcastLayout),
        }}>
        {templateHoleOpen ? (
          <>
            <div
              data-native-backdrop="template"
              aria-hidden="true"
              style={{
                position: 'absolute',
                top: 0, left: 0,
                width: '100%',
                height: '100%',
                zIndex: 0,
                ...templateBg,
                clipPath: holeClipPath(templateHoles),
                WebkitClipPath: holeClipPath(templateHoles),
              }}
            />
            <style>{`
      html, body, .player-root-wrapper, [data-edu-player-root="template"] { background: transparent !important; }
    `}</style>
          </>
        ) : null}
        {/* Scale the entire template scene from its authored design
            resolution down (or up) to the LED canvas via transform:
            scale(). Pre-built templates are authored at 1920×1080
            landscape or 2160×3840 portrait; this lets a 960×1080 LED
            canvas show the whole template fit-contain'd instead of
            clipping the bottom-right half. Operator report 2026-05-13:
            "the template loads now but its 1080x1920 so cutting off
            half the screen." */}
        <TemplateScaler
          designW={designW}
          designH={designH}
          fitMode={canvasOverride.fitMode}
          onLayout={(scale, align) => { scalerLayoutRef.current = { scale, align }; }}
          backdrop={{ key: templatePaint.form, style: templatePaint.layer }}
          backdropHoles={templateHoleOpen ? templateHoles : undefined}
          brandVars={templateVars}
        >
        {/* Render each zone with its live widget. Key by sceneTick on touch
            templates so idle-reset remounts widgets and clears local state. */}
        {zones.map((zone: any) => {
          // defaultConfig may be a JSON string from the DB — ensure it's a parsed object
          let cfg = zone.defaultConfig;
          if (typeof cfg === 'string') {
            try { cfg = JSON.parse(cfg); } catch { cfg = {}; }
          }
          // The API stores defaultConfig as NULL for a zone with no
          // widget config (templates.controller create: `… : null`),
          // and JSON.parse can itself yield null / a non-object. Without
          // this guard that null reaches _buildPlayerRules(cfg) below,
          // `cfg.fontFamily` throws, and the whole player crashes from
          // INSIDE the zone .map() — before the per-widget boundary can
          // catch it. cfg is a plain object past this line.
          if (!cfg || typeof cfg !== 'object') cfg = {};
          // 2026-12-11 — a Back tile saved linked to the start page means
          // "the previous page" on the glass (tapTargetForZone).
          const savedTouchAction = zone.touchAction || null;
          const zoneTouchAction = savedTouchAction && savedTouchAction.type === 'goto-scene'
            && tapTargetForZone(savedTouchAction, cfg, tplScenes) === PREVIOUS_PAGE
            ? { ...savedTouchAction, target: PREVIOUS_PAGE }
            : savedTouchAction;
          // Phase D1 — full action dispatcher.
          // Replaces the v0 inline `if (type === 'url')` with a real
          // handler for all 8 v1 primitives (open-url, play-video,
          // goto-template, show-overlay, reset-idle, sound-toggle,
          // webhook, request-help) plus the legacy aliases
          // (navigate, show, url). Each action also dispatches an
          // edu:touch-action CustomEvent so the idle-reset listener
          // earlier in the file picks it up regardless of type.
          // 2026-05-14 diagnostic — even when zoneTouchAction is null,
          // attach a click handler that logs "no action wired" so we
          // can tell apart "click didn't fire" (no log) from "click
          // fired but no action attached" (logs but no overlay).
          const onZoneClick = zoneTouchAction
            ? (e: React.MouseEvent) => {
                e.stopPropagation();
                try {
                  // eslint-disable-next-line no-console
                  console.log('[touch] zone clicked WITH action', {
                    zoneId: zone.id,
                    zoneName: zone.name,
                    widgetType: zone.widgetType,
                    touchAction: zoneTouchAction,
                  });
                  window.dispatchEvent(new CustomEvent('edu:touch-zone-click', {
                    detail: { zoneId: zone.id, zoneName: zone.name, hasAction: true, ts: Date.now() },
                  }));
                } catch {}
                // Pass zoneId so the analytics ship (Phase D5) can
                // attribute the tap to the specific widget. Without
                // this, every tap on every zone would be lumped
                // together at the template level.
                dispatchTouchAction(zoneTouchAction, { screenId, tenantId, zoneId: zone.id });
              }
            : (e: React.MouseEvent) => {
                try {
                  // eslint-disable-next-line no-console
                  console.log('[touch] zone clicked NO action', {
                    zoneId: zone.id,
                    zoneName: zone.name,
                    widgetType: zone.widgetType,
                  });
                  window.dispatchEvent(new CustomEvent('edu:touch-zone-click', {
                    detail: { zoneId: zone.id, zoneName: zone.name, hasAction: false, ts: Date.now() },
                  }));
                } catch {}
              };
          // Universal text-style override — same scoped <style> trick
          // BuilderZone uses, mirrored on the player so operator
          // overrides ship to screens. Two-tier:
          //   - Zone-wide (cfg.fontFamily / fontSize / color / bold / italic / underline / strikethrough)
          //   - Per-field (cfg._styles[fieldKey] = { fontFamily, ... })
          // Per-field rules get higher specificity (zone + data-field
          // attribute selector) so they win over zone-wide for that
          // specific field. SVG icons excluded.
          // 2026-05-04 — same TEXT/RICH_TEXT bug that BuilderZone had:
          // pre-fix the player skipped the override block for TEXT
          // widgets entirely ("they read from cfg directly") which is
          // false for the ~30 v2 themed variants (NewsStudioPro,
          // RainbowRibbon, etc.) that hardcode their own font / color
          // / bg styles. Operator's edits in the builder never showed
          // up on the LIVE PLAYER because the override CSS was missing
          // there. Removing the early-return mirrors the BuilderZone
          // fix so what operators see in the editor is what plays on
          // screens — including the LED poster install in production.
          // 2026-09-12 (M0-3) — this was a HAND-COPIED subset of
          // BuilderZone's rule builder and it had silently fallen behind:
          // it understood ONLY the boolean aliases (bold / italic /
          // underline / strikethrough) and dropped `lineHeight`,
          // `textAlign`, a numeric `fontWeight`, an explicit `fontStyle` /
          // `textDecoration` string, the `backgroundColor` highlight and
          // `hidden`. Those are all controls the builder's bottom bar
          // offers and renders — so a zone the operator centred, spaced or
          // hid in the editor came out left-aligned, single-spaced and
          // visible on the glass. Both halves now derive from the ONE
          // contract in `@/components/widgets/text-style-contract`, which
          // is the same source BuilderZone and the EXTERNAL_HTML sender
          // use, so this cannot drift again.
          //
          // DELIBERATE BEHAVIOUR CHANGE, named per apps/web/src/app/player/CLAUDE.md player rule
          // 12: the player now enforces six per-field/zone properties it
          // used to ignore. Every one of them is an override the operator
          // set on purpose and already sees in the builder.
          const _buildPlayerRules = buildTextStyleRules;
          // Element-only half — a highlight paints the field, not every
          // nested span, and hiding a field must not hide inner structure.
          const _buildPlayerFieldOnlyRules = buildFieldOnlyStyleRules;
          // bg-color override cascades to the zone wrapper + every
          // descendant so themed renderers' inline `style={{ background: ... }}`
          // gets overridden (with !important). background-image:none kills
          // gradients so a chosen solid color wins through every layer.
          const _buildPlayerBgRule = (s: any): string | null => {
            if (!s || typeof s !== 'object') return null;
            const bg = typeof s.bgColor === 'string' && s.bgColor.trim();
            if (!bg || bg === 'transparent' || bg === 'inherit') return null;
            return `background-color: ${bg} !important; background: ${bg} !important; background-image: none !important`;
          };
          const _cssChunks: string[] = [];
          const _zoneSel = `[data-zone-id="${zone.id}"]`;
          const zoneRules = _buildPlayerRules(faceDefaultAlert && zone.widgetType === 'TEXT' ? { ...cfg, fontSize: undefined } : cfg);
          if (zoneRules.length) {
            _cssChunks.push(`${_zoneSel} *:not(svg):not(svg *) { ${zoneRules.join('; ')} }`);
          }
          // A tap tile paints its own disc / pill (zone-background.ts), not
          // the zone rectangle as well.
          const _zoneBg = zoneBackgroundFillsBox(zone.widgetType, cfg) ? _buildPlayerBgRule(cfg) : null;
          if (_zoneBg) {
            _cssChunks.push(`${_zoneSel}, ${_zoneSel} *:not(svg):not(svg *) { ${_zoneBg} }`);
          }
          // A rounded TEXT box (Brand tab "Call to action" pill, 2026-10-12):
          // round the zone div the background rule above paints. TEXT with an
          // explicit borderRadius only; every other zone is unchanged.
          const _radius = textBoxRadius(zone.widgetType, cfg);
          if (_radius) _cssChunks.push(`${_zoneSel} { border-radius: ${_radius} !important }`);
          const stylesPerField = (cfg._styles && typeof cfg._styles === 'object') ? cfg._styles : {};
          for (const [fieldKey, fieldStyle] of Object.entries(stylesPerField)) {
            const r = _buildPlayerRules(fieldStyle);
            const fieldOnly = _buildPlayerFieldOnlyRules(fieldStyle);
            if (!r.length && !fieldOnly.length) continue;
            const sel = `${_zoneSel} [data-field="${cssStringValue(fieldKey as string)}"]`;
            if (r.length) _cssChunks.push(`${sel}, ${sel} *:not(svg):not(svg *) { ${r.join('; ')} }`);
            if (fieldOnly.length) _cssChunks.push(`${sel} { ${fieldOnly.join('; ')} }`);
          }
          return (
          <div
            key={`${zone.id}-${isTouchTemplate ? sceneTick : 0}`}
            className="absolute overflow-hidden"
            data-zone-id={zone.id}
            onClick={onZoneClick}
            style={{
              // Inline `position: absolute` so the zone still
              // anchors at %-offsets when Tailwind's `absolute`
              // utility is missing. Without this, zones flowed
              // into normal block layout on the Taurus and the
              // template wrapper's bg-color got covered by stacked
              // widget DOM — appearing as a black screen.
              position: 'absolute',
              overflow: 'hidden',
              left: `${zone.x}%`,
              top: `${zone.y}%`,
              width: `${zone.width}%`,
              height: `${zone.height}%`,
              zIndex: zone.zIndex || 0,
              cursor: zoneTouchAction ? 'pointer' : undefined,
              // 2026-05-28 (§19) — zone rotation + opacity, set in the
              // builder's "Position & size" panel and stored under
              // defaultConfig._zoneRotation / _zoneOpacity. Mirrors
              // BuilderZone exactly so the player matches the editor.
              // `transform: rotate()` + `opacity` are Chromium-83-safe
              // (Taurus runs Chrome 83); no `inset`. Identity values are
              // skipped so untouched zones carry no extra transform.
              ...(() => {
                const c = (cfg || {}) as Record<string, unknown>;
                const rot = typeof c._zoneRotation === 'number' ? c._zoneRotation : 0;
                const opa = typeof c._zoneOpacity === 'number' ? c._zoneOpacity : 1;
                const extra: React.CSSProperties = {};
                if (rot) extra.transform = `rotate(${rot}deg)`;
                if (opa < 1) extra.opacity = opa;
                return extra;
              })(),
            }}>
            {_cssChunks.length > 0 && <style>{_cssChunks.join('\n')}</style>}
            {/* P0-3 — the widget (and its per-widget error boundary, which
                keeps one throwing widget from crashing the whole player
                into the recovery loop) now lives in the lazily-imported
                renderer chunk. The Suspense boundary is PER ZONE and sits
                strictly INSIDE the zone box, so a chunk still in flight
                leaves that one zone empty for a tick and never suspends the
                splash, the pairing UI, the emergency overlay, the
                soft-blank overlay or any escape surface — all of which are
                statically imported and render outside this subtree. */}
            {(() => {
              const widget = faceDefaultAlert && zone.widgetType === 'TEXT'
                ? <EmergencyFaceText text={String(cfg?.content || '')} fontSize={Number(cfg?.fontSize) || 100} />
                : (
                <Suspense fallback={null}>
                  <LazyPlayerZoneWidget
                    zoneId={zone.id}
                    widgetType={zone.widgetType}
                    // 2026-10-24 — every widget without its own zone formats in
                    // the SCREEN's zone (screenTimeZone.ts); an explicit widget
                    // zone wins. The same object comes back when nothing is added.
                    config={withDefaultTimeZone(cfg, screenTimeZone)}
                    width={zone.width}
                    height={zone.height}
                  />
                </Suspense>
              );
              // Protocol 3 (2026-10-12; above-window since 1.1.41): an eligible
              // VIDEO zone is decoded natively on a surface ABOVE the WebView at
              // this zone's measured rect; the web <video> stays until native
              // holds the first frame and reports the slot on its rect, then
              // this wrapper unmounts it underneath the native picture.
              const slot = `zone:${zone.id}`;
              const zoneItem = nativeZoneCount > 0 && zone.widgetType === 'VIDEO' && templateZoneConfigEligible(cfg)
                ? nativeZoneItemFor(nativeVideoItems, slot) : null;
              const zoneOverlapped = !!zoneItem && !!nativeOverlappedZones?.has(String(zone.id));
              if (zoneOverlapped && zoneItem && nativeVideoItems && !nativeOverlapLogged.current.has(slot)) {
                nativeOverlapLogged.current.add(slot);
                reportNativeFallback(nativeVideoFallbackLine({ reason: 'zone-overlap', next: 'stay', attempt: 0, protocol: 3, faceIndex: nativeVideoItems.faceIndex, sha256: zoneItem.asset.sha256, stage: 'zone' }));
              }
              const zoneNative = nativeZoneEligible(nativeVideoItems, zoneItem, {
                screenId, tenantId, protocol: nativeVideoProtocol, sha256: null,
                emergency: !!activeEmergency || playlist?.isEmergency === true,
                sync: syncConfigRef.current.enabled, preview: isPreviewMode(),
                blocked: zoneOverlapped || (!!zoneItem && nativeSlotBlocked(zoneItem.asset.sha256, nativeVideoItems?.faceIndex ?? 0)),
              });
              if (!zoneNative || !nativeVideoItems || !zoneItem) return widget;
              const zoneRotation = typeof (cfg as any)._zoneRotation === 'number' ? (cfg as any)._zoneRotation : 0;
              return (
                <NativeZoneVideo
                  descriptor={nativeVideoItems}
                  item={zoneItem}
                  canvasLayout={broadcastLayout}
                  active
                  prerollOnly={false}
                  measure={(el) => {
                    if (!el) return null;
                    const deg = zoneDegrees(bodyRotatedByFallback(), zoneRotation);
                    if (deg === null) return null;
                    return zoneLayout(el.getBoundingClientRect(), nativeViewport(), deg, templateZoneFit(cfg));
                  }}
                  localRect={() => {
                    const root = templateRootRef.current;
                    const { scale, align } = scalerLayoutRef.current;
                    if (!root) return null;
                    return templateZoneLocalRect(
                      { w: root.offsetWidth, h: root.offsetHeight },
                      { w: designW, h: designH },
                      scale, align,
                      { x: zone.x, y: zone.y, width: zone.width, height: zone.height, rotation: zoneRotation },
                    );
                  }}
                  onHole={onNativeHole}
                  onPlaying={() => {}}
                  evidence={zones.findIndex((z: any) => z.widgetType === 'VIDEO' && !!nativeZoneItemFor(nativeVideoItems, `zone:${z.id}`)) === zones.indexOf(zone)}
                  attempt={nativeAttempts[slot] ?? 0}
                  onAttempt={onNativeAttempt}
                  className="absolute top-0 left-0 w-full h-full"
                  style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%' }}
                >
                  {widget}
                </NativeZoneVideo>
              );
            })()}
          </div>
          );
        })}
        </TemplateScaler>

        {/* Empty-scene dead-end fallback (2026-06-26). On a multi-scene
            touch kiosk, a visitor can tap a button whose goto-scene target
            has ZERO renderable zones (e.g. an AI-generated kiosk's
            "Concessions" / "Restrooms" destination scene was left empty).
            Without this, the canvas just goes blank — bgColor only — and
            the visitor is stranded until the 60s idle-reset fires. The
            cross-template "Nothing to show here" fallback only lives in
            TouchNavOverlay, which doesn't cover in-template scene switches.

            Trigger: interactive context + the active scene has no zones of
            its own (a shared footer does not count, 2026-12-12) +
            we've navigated AWAY from the home/default scene (so there's
            somewhere to go back TO). We never show this for a legacy
            single-scene template that's simply empty on the home scene —
            there'd be no "Back" destination and it isn't the dead-end bug.

            Taurus-safe: longhand top/right/bottom/left (no `inset`), no
            flex `gap` (margins instead), per apps/web/CLAUDE.md rule 10. */}
        {isInteractive && !activePageHasOwnZones && activeSceneId && defaultScene?.id && activeSceneId !== defaultScene.id && (
          // 2026-12-11 — the message sits on its own dark card, so it reads on
          // any template background (it was white text straight on the
          // template's colour: invisible on a white board). Back opens the page
          // the visitor came from (the start page when there is none).
          // eslint-disable-next-line jsx-a11y/no-static-element-interactions, jsx-a11y/click-events-have-key-events
          <div
            className="absolute flex items-center justify-center text-center z-[900]"
            style={{ top: 0, right: 0, bottom: 0, left: 0, backgroundColor: 'rgba(15, 23, 42, 0.35)', padding: '0 4vmin' }}
            onClick={(e) => e.stopPropagation()}
            data-touch-empty-page="true"
          >
            <div
              className="shadow-2xl"
              style={{ ...TOUCH_NOTICE_SIZES.card, backgroundColor: 'rgba(15, 23, 42, 0.94)', color: '#ffffff', border: '1px solid rgba(255, 255, 255, 0.18)' }}
            >
              <h2 className="font-black" style={{ ...TOUCH_NOTICE_SIZES.title, color: '#ffffff' }}>{tTouch('emptyTitle')}</h2>
              <p style={{ ...TOUCH_NOTICE_SIZES.body, color: 'rgba(255, 255, 255, 0.78)' }}>{tTouch('emptyBody')}</p>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  // The same scene-change path a goto-scene action fires, so
                  // the page walk, idle-reset and analytics listeners agree.
                  try {
                    window.dispatchEvent(new CustomEvent('edu:touch-scene-change', {
                      detail: { sceneId: PREVIOUS_PAGE, transition: 'cut' },
                    }));
                  } catch {}
                }}
                className="font-bold text-white bg-white/15 hover:bg-white/25 border border-white/30 transition-colors focus:outline-none focus:ring-4 focus:ring-white/60"
                style={TOUCH_NOTICE_SIZES.button}
              >
                {'\u2190 '}{tTouch('back')}
              </button>
            </div>
          </div>
        )}

        {/* 2026-12-11 — "Are you still there?" before the idle return. Shown
            only after a visitor touched the screen (see stillThereLeadMs);
            never over an alert (any emergency signal, touchAlertUp). Any tap or key (the remote's OK included)
            hides it and keeps the visit — the window listeners re-arm the
            idle timer; this layer only stops the tap reaching a widget
            underneath. Longhand sides, no flex gap (Taurus). */}
        {isTouchTemplate && stillThere && !touchAlertUp && (
          <StillThereNotice
            title={tTouch('stillThereTitle')}
            body={tTouch('stillThereBody', { seconds: stillThereSeconds })}
            keepLabel={tTouch('stillThereKeep')}
            onDismiss={() => setStillThere(false)}
          />
        )}

        {/* Preview mode chip — always visible in the top-right corner so
            it's obvious the browser tab is a preview, not the real kiosk. */}
        {isPreviewMode() && (
          <div className="absolute top-3 right-3 z-[1000] flex items-center gap-1.5 px-3 py-1.5 bg-amber-500/90 backdrop-blur-sm text-white text-xs font-black uppercase tracking-wider rounded-full shadow-lg pointer-events-none select-none">
            <Monitor className="w-3.5 h-3.5" />
            Preview Mode
          </div>
        )}

        {/* 2026-05-14 — touch diagnostic toast. Visible only on
            isTouchTemplate so it doesn't clutter signage templates.
            Listens for the temporary edu:touch-zone-click + edu:touch-
            fired CustomEvents we emit on every tap-action chain step.
            Shows the operator EXACTLY where the chain stops without
            needing DevTools on the kiosk.
            2026-05-15 — gated to preview mode. The touch-action chain
            is verified working; this debug chip must NOT show on live
            customer kiosks. It still renders in ?preview=1 tabs so the
            instrumentation is one query-param away if needed again. */}
        {isTouchTemplate && isPreviewMode() && <TouchDiagToast />}

        {/* 2026-05-16 — operator-confirmed OTA prompt. Raised when the
            dashboard pushes CHECK_FOR_UPDATES. The operator clicks
            "Update now" and the rest runs itself (silent install +
            auto-relaunch under Device Owner). top/right/bottom/left
            longhand, not `top-0 right-0 bottom-0 left-0` — Chromium-83 Taurus, apps/web/CLAUDE.md rule 10. */}
        {updatePromptNode}

        {/* 2026-04-29 — operator: "pushed the update from the app to
            the player and got no feedback on the player that anything
            was pushed". Audit found {otaOverlay} was missing from the
            template render branch. The WS message arrived, otaProgress
            state was set, but the modal overlay never rendered while
            a template playlist was active. Now ALL render branches
            include it (registering / pairing / template / non-
            template / playback). */}
        {otaOverlay}
        {connectivityToast}
        {unsignedWsBanner}
        {/* Live template content on the glass is never an operator surface;
            the boot-window rule applies. */}
        {renderRepairRequiredChip(false)}
        {canvasEditor}
        {/* 2026-08-25 — SAME AUDIT MISS, THIRD TIME. The blank/power split
            put the soft-blank overlay in the non-template branch only, so
            on G43 and M43 — both playing a single-zone EXTERNAL_HTML
            template playlist — the operator's Blank and Wake buttons did
            nothing at all while the server audited every press as
            dispatched + delivered. This is the branch that was missing. */}
        {softBlankOverlay}
        {emergencyFallback}
        {emergencyMessageOverlay}

        {/* 2026-05-14 — touch overlays. SAME AUDIT MISS AS
            otaOverlay above. The TouchOverlay + TouchNavOverlay
            below this early-return only rendered in the
            non-template render path, so on the operator's "Sample
            Touch" template the dispatcher fired, the fetch
            succeeded (green toast "goto-template fetched ok"),
            setTouchNavigatedTemplate(tpl) ran — and then NOTHING
            mounted because the component reading that state was
            below the early-return. Visitor saw "nothing happened
            on tap" with no error. Adding both overlays here so
            template-playlist taps actually trigger their
            configured action. Same {expr && <Component>} pattern
            used in the non-template branch — purely additive. */}
        <TouchOverlay
          overlay={touchOverlay}
          muted={touchMuted}
          onClose={() => setTouchOverlay(null)}
          onSoundToggle={() => setTouchMuted((m) => !m)}
        />
        {touchNavigatedTemplate && (
          <TouchNavOverlay
            template={touchNavigatedTemplate}
            defaultTimeZone={screenTimeZone}
            brandPalette={brandPalette}
            onBack={() => setTouchNavigatedTemplate(null)}
          />
        )}
      </div>
    );
  }

  // 2026-04-28 — Stopped splash REMOVED. Operator: "this screen
  // shouldnt exist...it should just be that other screen paired
  // menu i just sent...consolidate all this shit onto that screen
  // and dump this one". The dark KioskSplash mode='stopped' UI
  // was killed; playbackStopped is now handled by the inline
  // "Screen Paired Successfully" view below (which detects
  // playbackStopped and renders the paused hero variant + playlist
  // list + Resume/Sync/Exit/Unpair cluster).

  // Media playlist rendering
  // 2026-04-28 — operator (6th request): "the URL playlist fix list
  // is still not working, not image carousel, no mouse pointer and
  // a click of the mouse open some dumb ass little splash screen
  // that shouldnt exist". Root cause was that THIS render branch
  // (asset-based playlist, non-template) had `cursor-none` and
  // `onClick={setShowOverlay}` HARDCODED and the inner wrapper had
  // `pointer-events-none` HARDCODED — so for a playlist of HTML
  // assets (URL playlist), clicks never reached the iframe and the
  // cursor was always hidden.
  //
  // Mirroring the template-path's hasWebpageZone detection: if ANY
  // item in the asset playlist has mime 'text/html', flip the whole
  // surface into interactive mode (cursor visible, clicks pass to
  // iframe, overlay only opens via remote/keyboard).
  const hasHtmlAsset = sorted.some((it: any) => it?.asset?.mimeType === 'text/html');
  // A touch template's slide takes taps too (templateSlideRules.ts, rule 2).
  const isPlaylistInteractive = hasHtmlAsset || sorted.some((it: any) => templateSlideIsTouch(it));
  // 2026-05-26 — repeats > 1 means the operator wants the same content
  // rendered N times across the canvas (LED ribbon use case: 40ft
  // ribbon, repeats=4, content shows every 10ft).
  //
  // Implementation: lazily-loaded iframe tiles. When repeats > 1, the
  // playback surface renders as N <iframe src="/player?tile=K" />
  // elements in a horizontal flex grid. Each iframe loads a fresh
  // player instance against the same screen ID, so they all subscribe
  // to the same manifest + WebSocket and render the same playlist
  // item in lockstep. Score / clock / celebrations stay aligned to
  // within ~50ms (WebSocket fan-out latency).
  //
  // Why iframes instead of in-React duplication: the playback subtree
  // is ~1200 LOC of stateful render with deep coupling to local hooks
  // (currentItem, sorted, playbackStopped, manifest, etc.). Extracting
  // cleanly is a multi-day refactor. Iframes get us the visual
  // outcome (N synchronized tiles) without touching that complexity.
  //
  // VX400 Pro alternative: the operator can ALSO get the same visual
  // outcome by configuring the NovaStar processor's pixel-map to
  // "take a 480×208 region of HDMI and repeat 4× across the ribbon".
  // That's the ZERO-software path and is often easier for an install.
  // Software tile is here for cases where the LED processor can't
  // pixel-map (some cheaper rental rigs).
  //
  // repeats=1 renders identically to before — no iframe, no overhead.
  const tilesCount = Math.max(1, Math.min(12, manifestRepeats || 1));
  const tileMode = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('tile');
  // If THIS instance was loaded as a tile child (?tile=K), skip the
  // repeat logic — render as a normal single-canvas player. The parent
  // iframe is the one doing the tiling.
  const isTileChild = !!tileMode;
  const effectiveTiles = isTileChild ? 1 : tilesCount;

  if (effectiveTiles > 1 && typeof window !== 'undefined') {
    const baseUrl = `${window.location.pathname}?tile=child`;
    return (
      <>
        <div
          data-edu-player-root="tiles"
          style={{
            position: 'fixed',
            top: 0, left: 0, right: 0, bottom: 0,
            // Canonical canvas, never the layout viewport — see the template
            // wrapper above (2026-09-01): on a 3× WebView 100vw is a third of
            // the pinned document, so the tile grid would cover a third of
            // the ribbon.
            width: 'var(--led-w, 100vw)',
            height: 'var(--led-h, 100vh)',
            background: '#000',
            overflow: 'hidden',
            display: 'flex',
            flexDirection: 'row',
            ...broadcastContentStyle(broadcastLayout),
          }}
        >
          {Array.from({ length: effectiveTiles }).map((_, idx) => (
            <iframe
              key={`tile-${idx}`}
              src={baseUrl}
              title={`Ribbon tile ${idx + 1} of ${effectiveTiles}`}
              style={{
                flex: '1 1 0',
                minWidth: 0,
                height: '100%',
                border: 0,
                display: 'block',
              }}
              allow="autoplay"
            />
          ))}
        </div>
        {/* The tile CHILDREN are full player documents and each blanks
            itself, but the parent owns the whole viewport — so it draws the
            overlay too rather than relying on N children all succeeding.
            Same uniform rule as every other exit; see the const's header. */}
        {softBlankOverlay}
        {emergencyFallback}
        {emergencyMessageOverlay}
        {/* Same rule for the update prompt: the parent owns the glass. */}
        {updatePromptNode}
      </>
    );
  }

  return (
    <div
      data-edu-player-root="media"
      data-edu-emergency-root={activeEmergency && playlist?.isEmergency ? 'media' : undefined}
      data-edu-emergency-identity={activeEmergency && playlist?.isEmergency ? emergencyPaintIdentity(activeEmergency) : undefined}
      data-edu-emergency-drill={activeEmergency && playlist?.isEmergency && activeEmergency.isDrill === true ? 'true' : undefined}
      className={`fixed top-0 right-0 bottom-0 left-0 bg-black overflow-hidden ${isPlaylistInteractive ? '' : 'cursor-none'}`}
      // 2026-05-13 — inline-style fallback. Same reasoning as
      // /player/layout.tsx: if Tailwind doesn't apply (CDN reach,
      // WebView caching the old bundle, etc.), this wrapper still
      // sizes correctly and the image/video inside still has a
      // positioned ancestor to fill.
      style={{
        position: 'fixed',
        top: 0, left: 0,
        // 2026-06-26 — size the playlist content area to the LED CANVAS
        // (--led-w/--led-h, set from the screen's canvasW/canvasH), pinned
        // TOP-LEFT, so a published image/video FILLS the region the LED
        // controller maps. Bug: raw 100vw = the full 1920 device frame, so a
        // custom 960×1080 image centered in 1920 and a narrow LED (which maps
        // only the top-left canvas region) showed just the left slice on one
        // panel. The /board route already fills because it's a canvas-sized
        // iframe; plain media didn't. Falls back to 100vw/100vh on browsers /
        // screens with no canvas configured — unchanged there.
        //
        // 2026-07-03 — Rule #10 variant 3: `right`/`bottom` are DELIBERATELY
        // OMITTED (not set to 'auto'). Explicitly declaring all four of
        // top/right/bottom/left in one style object — even with right/bottom
        // as 'auto' — makes the browser's CSSOM re-serialize them into the
        // `inset` SHORTHAND in the DOM `style` attribute: `inset: 0px auto
        // auto 0px`. That string STARTS WITH "inset: 0", which collides with
        // the player/layout.tsx Chromium-83 polyfill's `[style*="inset: 0"]`
        // selector — it force-zeroes right/bottom (!important), which
        // happens to be harmless here ONLY because width/height already pin
        // the box, but is a landmine pattern to avoid regardless. Omitting
        // right/bottom entirely means only top+left ever reach the `style`
        // attribute — never four sides — so this object can NEVER serialize
        // to `inset` at all. Zero behavior change: an unset side and an
        // explicit 'auto' side compute identically for a `position:fixed`
        // box whose size comes from width/height. See apps/web/CLAUDE.md rule #10.
        width: emergencyFaceStage?.width ?? 'var(--led-w, 100vw)',
        height: emergencyFaceStage?.height ?? 'var(--led-h, 100vh)',
        // Protocol 3 (2026-10-12): while a native slide is on glass the root
        // is the hole — the hardware surface below the WebView shows through;
        // every other slide paints opaque over it (NativeZoneVideo.tsx).
        background: nativeHoleOpen ? 'transparent' : '#000',
        ...broadcastContentStyle(broadcastLayout),
        overflow: 'hidden',
        cursor: isPlaylistInteractive ? undefined : 'none',
      }}
      // 2026-10-11 (owner decision) — passive container, same contract as
      // the template root above: no role, no tabIndex, no click/key
      // handlers. The "Screen information" card they opened is gone; the
      // Back menu (window-level Escape / `edu-show-stop-overlay`) is the
      // operator surface and needs no focused element to reach.
    >
      {nativeHoleOpen ? (
        <style>{`
      html, body, .player-root-wrapper, [data-edu-player-root="media"] { background: transparent !important; }
    `}</style>
      ) : null}
      {currentItem && !playbackStopped && !allAssetsFailed && !normalFilesSetAside && !allItemsUnplayable ? (
        <div
          className={`relative w-full h-full flex items-center justify-center ${isPlaylistInteractive ? '' : 'pointer-events-none'}`}
          style={{
            position: 'relative',
            width: '100%',
            height: '100%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            pointerEvents: isPlaylistInteractive ? undefined : 'none',
          }}
        >
          {useVideoPlaylistDeck && currentItem ? (
            <PlaylistVideoDeck key={playlist?.id ?? 'video-playlist'} active={playlistVideoSource(currentItem)}
              fit={playlistItemFit(playlist?.isEmergency === true || !!activeEmergency || (!!pushedEmergencyMessage && !isBannerEmergencyMessage(pushedEmergencyMessage)), currentItem as { media_w?: number; media_h?: number })}
              next={activeSlot.nextIndex !== null ? playlistVideoSource(sorted[activeSlot.nextIndex]) : null}
              onPlaying={markItemSucceeded}
              onEnded={() => { if (!syncActiveRef.current) advanceSlide(); }}
              onError={id => { markItemFailed(id); if (!syncActiveRef.current) advanceSlide(); }} />
          ) : sorted.map((item, index) => {
            const isActive = index === displayIndex;
            // Readiness-gated playback (2026-09-26): a large file whose
            // native bytes are not on disk is NOT mounted — not active, not
            // hidden next-up — because a mounted <video>/<img> streams.
            const ready = readyIds.has(String(item.id));
            const mime = item.asset?.mimeType || '';
            const isVid = mime.startsWith('video/');
            // Web pages (text/html) and PDFs both render as <iframe>.
            // Browsers natively render PDF inline via the built-in PDF
            // viewer (Chrome / Edge / Firefox / Safari) — which gives
            // operators a working "show this menu PDF on the lobby
            // screen" path without us shipping a custom paginator.
            // Multi-page PDFs auto-display page 1; auto-paging is a
            // future enhancement, but page-1-only is already what
            // every other signage CMS does too.
            const isWeb = mime === 'text/html' || mime === 'application/pdf';
            const fileUrl = item.asset?.fileUrl || '';
            const rawResUrl = fileUrl.startsWith('http') ? fileUrl : `${getApiRoot()}${fileUrl}`;
            // audit §2 P0-4 — images go through the CDN edge proxy (no-op until
            // NEXT_PUBLIC_ASSET_CDN set). Video/web/pdf stay raw: video for the
            // SW range cache, iframe assets for Range support. (preload path)
            const resUrl = mime.startsWith('image/') ? resolveAssetUrl(rawResUrl) : rawResUrl;

            // 2026-05-04 — Video transition smoothing.
            // Operator: "when i push two videos and they loop, i get
            // the default play icon in between the videos autoplaying,
            // just for a second but its not a smooth transition."
            //
            // Old behavior: only mount the active video. On advance,
            // unmount it and mount the next one. The next <video>
            // boots with no buffered frames → browser renders the
            // default play-icon placeholder for 1-2 frames before
            // the first decoded frame arrives. Operator sees that as
            // a "play icon flash" between videos.
            //
            // New: also mount the NEXT video at opacity 0 with
            // preload=auto so it's already buffered when the index
            // advances. The fade-in then has a real frame to fade
            // TO instead of an empty <video> showing the default
            // placeholder. preload=auto only fires when isVid &&
            // (isActive || isNext) so we don't waste bandwidth
            // pre-fetching every video in a long playlist.
            // The next-up slot is the next PLAYABLE one (free-run) or the
            // timeline's next slot when it is ready (sync) — never an
            // unready file, which must not be pre-mounted either.
            const isNext = !conservativeNormalPlayback && activeSlot.nextIndex !== null && index === activeSlot.nextIndex;
            if (!ready) return null;
            // Unplayable (2026-10-05): a failed item is NOT mounted. Mounting
            // it again after the cool-off is the retry — a fresh element, so
            // a file still broken fires `error` again instead of coming back
            // as the same silent, errored element (the second-visit freeze).
            if (unplayableIds.has(String(item.id))) return null;
            // A failure only advances the rotation when the slide that failed
            // is the one ON GLASS: a hidden next-up video erroring at mount
            // used to cut the current slide short and land on the broken one.
            // An emergency playlist keeps the old rule exactly.
            const advanceOnFailure = isActive || playlist?.isEmergency === true;
            // Render video for active OR next-up so the next clip
            // is already decoded by the time it becomes active.
            // A native slide that just left the glass lingers (its last frame
            // sits behind the next slide's fade; NativeZoneVideo.tsx).
            const lingering = isVid && !!nativeLinger[`item:${(item as { itemId?: string | null }).itemId ?? ''}`];
            if (isVid && !isActive && !isNext && !lingering) return null;
            // Iframes (web pages) keep "active only" — preloading
            // an inactive iframe runs JS and burns CPU even invisible.
            if (isWeb && !isActive) return null;

            // Compute physics class limits
            const trans = conservativeNormalPlayback || (isVid && !playlist?.isEmergency && !syncLocked) ? 'NONE' : item.transitionType || 'FADE';
            // Normal playlist media fills the full screen; emergency media
            // is forced to contain by playlistItemFit.
            const slideFit = playlistItemFit(playlist?.isEmergency === true || !!activeEmergency || (!!pushedEmergencyMessage && !isBannerEmergencyMessage(pushedEmergencyMessage)), item as { media_w?: number; media_h?: number });
            let classes = `absolute top-0 right-0 bottom-0 left-0 w-full h-full ${mediaFitClass(slideFit)} transition-all duration-[1000ms] ease-in-out `;
            if (trans === 'FADE') classes += isActive ? "opacity-100 z-10" : "opacity-0 z-0";
            else if (trans === 'SLIDE_LEFT') classes += isActive ? "translate-x-0 z-10" : "translate-x-full z-0";
            else if (trans === 'SLIDE_RIGHT') classes += isActive ? "translate-x-0 z-10" : "-translate-x-full z-0";
            else if (trans === 'SLIDE_UP') classes += isActive ? "translate-y-0 z-10" : "translate-y-full z-0";
            else if (trans === 'SLIDE_DOWN') classes += isActive ? "translate-y-0 z-10" : "-translate-y-full z-0";
            else classes += isActive ? "opacity-100 z-10 duration-0" : "opacity-0 z-0 duration-0";

            // Templates mixed into playlists (2026-12-11): a template SLIDE.
            // Mounted while active and as the hidden next-up (like an image,
            // so its widgets are drawn before the transition reaches it),
            // with the image's transition classes. It loads nothing from the
            // network itself, so it proves its paint the moment it is active.
            if (isTemplateSlideItem(item)) {
              if (!isActive && !isNext) return null;
              const touchSlide = templateSlideIsTouch(item);
              const slideId = String(item.id);
              return (
                <div
                  key={slideKey(item)}
                  data-slide-id={slideId}
                  data-slide-kind="template"
                  className={classes}
                  style={{
                    position: 'absolute',
                    top: 0, left: 0,
                    width: '100%',
                    height: '100%',
                    opacity: isActive ? 1 : 0,
                    zIndex: isActive ? 10 : 0,
                    pointerEvents: isActive && touchSlide ? undefined : 'none',
                  }}
                >
                  <TemplateSlide
                    template={(item as { template: any }).template}
                    screenTimeZone={screenTimeZone}
                    brandPalette={playlist?.isEmergency === true ? false : brandPalette}
                    fitMode={canvasOverride.fitMode}
                    active={isActive}
                    onShown={markItemSucceeded}
                    interactive={isActive && touchSlide}
                    onInteract={() => { templateSlideTouchRef.current = { id: slideId, at: Date.now() }; }}
                  />
                </div>
              );
            }

            if (isVid) {
              // 2026-05-02 — operator: "videos play once and stop. all
              // video files should loop unless they are mixed in with
              // other content; if alone then it just loops non stop".
              //
              // Two distinct behaviors required:
              //   - Solo video playlist (only this item, or every other
              //     item is also THIS same video) → native HTML loop so
              //     the browser handles seamless restart with zero
              //     React re-render gap (smoother on slow hardware too).
              //   - Mixed playlist → onEnded advances to the next item.
              //     When the playlist eventually wraps back to this
              //     video, React re-renders <video> and it auto-plays
              //     from the start — operator gets the desired "loops
              //     when re-encountered" behavior for free.
              //
              // Detection: count how many DISTINCT items the playlist
              // has. 1 distinct item = solo, regardless of how many
              // sequence-order copies there are.
              // Counted over the PLAYABLE items (2026-09-26): the one video
              // that is ready loops natively until the next file lands.
              const isSoloPlaylist = countDistinctPlayable(sorted, playableAt) <= 1;
              // The native file, always (2026-09-26, Greg — no 1080p stand-in).
              const videoSrc = resUrl;
              // 2026-09-29 (video-loop audit F1): a solo, MUTED video can repeat by
              // hand-off between two elements, or one advancing MSE stream, without a repeat seek.
              // Only when the manifest asks for it AND every condition holds
              // (loopEligibility.ts); everything else keeps the single element and
              // the native loop. Emergency content never takes this path.
              const loopChoice = pickLoopBackend({
                continuousCapable: typeof MediaSource !== 'undefined' && /\.mp4(\?|$)/i.test(videoSrc) && /^[a-f0-9]{64}$/i.test(item.asset?.fileHash ?? ''),
                loopMode: conservativeNormalPlayback ? 'native' : playbackLoopMode,
                urlOverride: (() => { try { return conservativeNormalPlayback ? 'native' : new URLSearchParams(window.location.search).get('loop'); } catch { return null; } })(),
                isSolo: isSoloPlaylist,
                muted: (item as { muted?: boolean | null }).muted !== false,
                syncActive: syncActiveRef.current,
                isEmergency: playlist?.isEmergency === true,
                isMov: /\.mov(\?|$)/i.test(videoSrc),
                hasRvfc: typeof HTMLVideoElement !== 'undefined' && 'requestVideoFrameCallback' in HTMLVideoElement.prototype,
                blocked: (() => { try { return loopIsBlocked(window.localStorage, Date.now()); } catch { return false; } })(),
                isPreview: isPreviewMode(),
              });
              // ── NATIVE-FIRST (design §3.1): the engine is decided BEFORE the
              // mount, on an app that speaks v4 only (null = today's path,
              // byte for byte). `native` / `wait` mount the slot, which creates
              // NO web <video> — the picture is the app's surface above the
              // window, never a web lap first. `web` falls through to today's
              // code, with the web-first takeover held off for a content that
              // repeated transient ends settled on web (no flip back).
              // The app's v4 facts are not known yet (the first state read has
              // not settled — milliseconds, ≤ 2 s): mount nothing for the
              // native-enrolled video rather than a takeover that could race a
              // v4 session the app is already presenting after a reload.
              if (nativeFirstFaceRef.current && !nativeFirstReady && nativeVideoDescriptor &&
                nativeVideoDescriptor.asset.id === item.asset?.id) return null;
              const nativeFirstSlide = nativeFirstDecisionFor(item, isSoloPlaylist && sorted.length === 1);
              const takeoverKey = `${String(item.asset?.id ?? '')}|${String(item.asset?.fileHash ?? '').toLowerCase()}`;
              if (nativeFirstSlide && nativeFirstSlide.decision.engine !== 'web' && takeoverLatchRef.current !== takeoverKey) {
                const face = nativeFirstFaceRef.current;
                if (!isActive || !face || !nativeFirstSlide.identity) return null;
                return (
                  <NativeSoloSlot key={slideKey(item)} face={face} identity={nativeFirstSlide.identity}
                    decision={nativeFirstSlide.decision} faceIndex={nativeFirstSlide.faceIndex} classes={classes}
                    onPlaying={markItemSucceeded} onEngineChange={bumpNativeFirst} />
                );
              }
              const nativeFirstSettled = nativeFirstSlide?.decision.reason === 'settled';
              const nativeChoice = pickNativeVideo({
                v2: nativeVideoDescriptor,
                v1: nativeSharedDescriptor,
                protocol: nativeVideoProtocol,
                v2Blocked: !!nativeVideoDescriptor && (nativeFirstSettled || (() => {
                  try { return nativeVideoBlockedNoted(window.localStorage, nativeVideoDescriptor.asset.sha256, nativeVideoDescriptor.faceIndex, Date.now(), undefined, reportNativeFallback); } catch { return false; }
                })()),
              });
              const nativeEligible = sharedVideoEligible(nativeChoice, {
                screenId,tenantId,assetId:item.asset.id,sha256:item.asset.fileHash ?? '',
                solo:isSoloPlaylist && sorted.length === 1,muted:(item as {muted?:boolean|null}).muted !== false,
                // A solo surface above the Android window must yield before
                // web controls, dim/blank or visitor/editor overlays are shown.
                active:isActive && !showUpdatePrompt && !softBlank && softDim <= 0 && !showCanvasEditor && !touchOverlay,
                emergency:!!activeEmergency || playlist?.isEmergency === true,
                sync:syncConfigRef.current.enabled,preview:isPreviewMode(),
              });
              // Why native did NOT mount, once per page load (2026-10-12: VisionCore
              // stayed web with no reason anywhere). Codes only, then one log upload.
              if (!nativeEligible && !nativeSkipLogged.current && (nativeVideoDescriptor || nativeVideoProtocol !== null)) {
                nativeSkipLogged.current = true;
                const d = nativeVideoDescriptor;
                reportNativeFallback(`[Player] PLAYER_NATIVE_VIDEO_SKIPPED desc=${d ? 'yes' : 'no'} proto=${nativeVideoProtocol ?? 'none'} choice=${nativeChoice ? 'yes' : 'no'} solo=${isSoloPlaylist && sorted.length === 1} muted=${(item as { muted?: boolean | null }).muted !== false} active=${isActive} sha=${d ? (d.asset.sha256 === (item.asset.fileHash ?? '') ? 'match' : 'differ') : 'n/a'} asset=${d ? (d.asset.id === item.asset.id ? 'match' : 'differ') : 'n/a'} sync=${syncConfigRef.current.enabled} preview=${isPreviewMode()} emergency=${!!activeEmergency} (web fallback)`);
              }
              // Protocol 3 (2026-10-12, nativeZones.ts; above-window since
              // 1.1.41): a video inside a MIXED playlist. Pre-rolled while this
              // slide is the hidden next-up, moved onto its rect above the page
              // once it is active, plays once, and stops when the slide leaves
              // (a hard cut; the next native item's held frame takes over).
              const zoneSlot = `item:${(item as { itemId?: string | null }).itemId ?? ''}`;
              const zoneItem = !nativeEligible && (item as { itemId?: string | null }).itemId && !useVideoPlaylistDeck
                ? nativeZoneItemFor(nativeVideoItems, zoneSlot) : null;
              const zoneNative = nativeZoneEligible(nativeVideoItems, zoneItem, {
                screenId, tenantId, protocol: nativeVideoProtocol, sha256: item.asset.fileHash ?? null,
                emergency: !!activeEmergency || playlist?.isEmergency === true,
                sync: syncConfigRef.current.enabled, preview: isPreviewMode(),
                blocked: !!zoneItem && nativeSlotBlocked(zoneItem.asset.sha256, nativeVideoItems?.faceIndex ?? 0),
              }) && (item as { muted?: boolean | null }).muted !== false && !syncActiveRef.current;
              // The takeover owns this content for the rest of the document (no
              // restart into a v4 session) — latched only once the app's v4 facts
              // were KNOWN when it was chosen; a takeover mounted in the first
              // milliseconds of a boot, before the first state read answered,
              // yields to native-first the moment the app says protocolMax 4.
              if (nativeEligible && nativeFirstFaceRef.current?.facts) takeoverLatchRef.current = takeoverKey;
              // Keep the normal solo boundary mounted while admission changes
              // (late capabilities, an overlay, or descriptor withdrawal).
              // Switching between a wrapper and its browser child recreated
              // the media element/loop package on every such transition.
              const wrapNative = (browser: React.ReactNode) => nativeEligible || (!playlist?.isEmergency && isSoloPlaylist && sorted.length === 1)
                ? <NativeDualVideo key={slideKey(item)} descriptor={nativeEligible ? nativeChoice : null} classes={classes} fit={slideFit}
                    onPlaying={markItemSucceeded}>{browser}</NativeDualVideo>
                : zoneNative && nativeVideoItems && zoneItem
                ? <NativeZoneVideo key={slideKey(item)} descriptor={nativeVideoItems} item={zoneItem}
                    canvasLayout={broadcastLayout}
                    active={isActive} prerollOnly
                    measure={(el) => {
                      if (!el) return null;
                      const deg = zoneDegrees(bodyRotatedByFallback(), 0);
                      return deg === null ? null : zoneLayout(el.getBoundingClientRect(), nativeViewport(), deg, slideFit);
                    }}
                    onHole={onNativeHole} onLinger={onNativeLinger}
                    onPlaying={markItemSucceeded}
                    onEnded={() => { if (!syncActiveRef.current) advanceSlide(); }}
                    evidence
                    attempt={nativeAttempts[zoneSlot] ?? 0} onAttempt={onNativeAttempt}
                    className={classes}>{browser}</NativeZoneVideo>
                : browser;
              if (loopChoice.backend === 'continuous') {
                return wrapNative(<ContinuousLoopVideo key={slideKey(item)} videoKey={item.id} src={videoSrc} fit={slideFit}
                  sourceHash={item.asset.fileHash.toLowerCase()} isActive={isActive} classes={classes}
                  onPlaying={markItemSucceeded} onError={() => {
                    markItemFailed(item.id);
                    if (!syncActiveRef.current && advanceOnFailure) advanceSlide();
                  }} />);
              }
              if (loopChoice.backend === 'twodeck') {
                return wrapNative(
                  <SeamlessLoopVideo
                    key={slideKey(item)}
                    videoKey={item.id}
                    src={videoSrc}
                    fit={slideFit}
                    isActive={isActive}
                    classes={classes}
                    onPlaying={markItemSucceeded}
                    onError={() => {
                      console.warn('[Player] video error, skipping:', videoSrc);
                      markItemFailed(item.id);
                      if (!syncActiveRef.current && advanceOnFailure) advanceSlide();
                    }}
                  />
                );
              }
              return wrapNative(
                <PlayerVideoSlide
                  trackDecodedFrames={!playlist?.isEmergency}
                  key={slideKey(item)}
                  videoKey={item.id}
                  src={videoSrc}
                  isActive={isActive}
                  classes={classes}
                  isSoloPlaylist={isSoloPlaylist}
                  // 2026-05-05 — manifest carries per-item muted (defaults
                  // TRUE for legacy items missing the field). Operator
                  // toggles this off in the playlist editor when they
                  // want the video to play with sound. Android Player
                  // WebView already has mediaPlaybackRequiresUserGesture
                  // =false so unmuted autoplay is allowed on the kiosk.
                  muted={(item as any).muted}
                  // Frame-locked sync: the conductor owns advancement.
                  // onEnded must not shift phase on one screen (a video
                  // ending early holds its slot — deterministic), and an
                  // error must not skip ahead either (the slot is held so
                  // the whole group re-converges at the next boundary;
                  // the failure still feeds the all-failed tracker).
                  onEnded={() => {
                    if (!syncActiveRef.current) advanceSlide();
                  }}
                  onError={() => {
                    console.warn('[Player] video error, skipping:', videoSrc);
                    markItemFailed(item.id);
                    if (!syncActiveRef.current && advanceOnFailure) advanceSlide();
                  }}
                  onPlaying={markItemSucceeded}
                  syncItemIndex={index}
                  syncActiveRef={syncActiveRef}
                  syncPosRef={syncPosRef}
                  syncItemCount={sorted.length}
                  fit={slideFit}
                />
              );
            }
            if (isWeb) {
              // Web pages: route through the API proxy so we can strip
              // X-Frame-Options / CSP frame-ancestors. Without this,
              // any URL pointing at a real-world site (Google, school
              // websites, Hacker News, news outlets) renders as a
              // BLANK iframe because the browser refuses to frame
              // origins that send `X-Frame-Options: DENY` or
              // `SAMEORIGIN`. The proxy fetches the upstream HTML
              // server-side, strips those headers, and serves the
              // body back from our origin so the iframe is allowed
              // to render. Partner reported "i tried to push a URL
              // and still failed" — confirmed the player iframe was
              // bypassing the proxy entirely.
              //
              // PDFs (`application/pdf`) skip the proxy — proxying
              // would corrupt the binary stream. Browsers render PDFs
              // inline natively; X-Frame-Options doesn't apply to
              // file/PDF responses the same way.
              const isPdf = mime === 'application/pdf';
              // AND-002 — this is a RENDER gate, so the capability check
              // must stay synchronous (nativeHas). Awaiting a round trip
              // here would flash the iframe fallback for a frame before
              // swapping to the native-overlay placeholder.
              const nativeUrlOverlayAvailable = !isPdf && nativeHas('showUrlOverlay');
              if (nativeUrlOverlayAvailable) {
                return (
                  <div
                    key={slideKey(item)}
                    className={`${classes} bg-black`}
                    aria-label="Native URL overlay active"
                  />
                );
              }
              // 2026-04-29 — interactive mode RE-ENABLED with the
              // proper proxy URL-rewriting fix shipped same day.
              // Server now (a) rewrites <a href> in the HTML to
              // route through the proxy, (b) injects a fetch + XHR
              // shim that wraps runtime URLs the same way, and (c)
              // relays non-HTML responses (images / JSON / CSS /
              // JS sub-resources) through the proxy with permissive
              // CORS instead of 302-redirecting to upstream.
              // Result: carousel scripts run, link clicks stay
              // inside the proxy chain, asset fetches don't get
              // CORS-blocked, no "blank screen / Android icon"
              // regression.
              const iframeSrc = isPdf
                ? resUrl
                : `${getApiRoot()}/api/v1/proxy/web?url=${encodeURIComponent(resUrl)}&v=2&interactive=true`;
              // Web pages route through ScaledWebFrame so narrow LED
              // canvases (<1280px) get a desktop-viewport render scaled
              // to fit instead of a squeezed 960px layout. PDFs keep the
              // direct iframe — the native viewer already fits pages.
              if (!isPdf) {
                // The refresh epoch re-mounts ONLY the web slide on glass
                // that has an interval; every other slide keeps its key.
                const webKey = slideKey(item) + (isActive && item === webRefreshItem
                  ? webRefreshKeySuffix(webRefreshMinutes, webRefreshEpoch)
                  : '');
                return (
                  <ScaledWebFrame
                    key={webKey}
                    src={iframeSrc}
                    classes={classes}
                    title={item.id}
                    onLoad={(e) => {
                      const frame = e.currentTarget as HTMLIFrameElement;
                      // 2026-08-02 — the shim is baked into the proxied
                      // document server-side now (the frame is sandboxed, so
                      // contentWindow.eval is gone). This ARMS it and starts
                      // forwarding remote-control keys over postMessage.
                      import('@/components/widgets/webpage-spatial-nav').then(({ attachSpatialNavBridge }) => {
                        attachSpatialNavBridge(frame);
                      }).catch(() => { /* never block playback on the bridge */ });
                      markItemSucceeded();
                    }}
                    onError={() => {
                      console.warn('[Player] iframe error, skipping:', iframeSrc);
                      markItemFailed(item.id);
                      advanceSlide();
                    }}
                  />
                );
              }
              // PDF-ONLY BRANCH. Every text/html asset returned above via
              // ScaledWebFrame (which IS sandboxed); `isPdf` is the only way
              // to reach here, and `iframeSrc` is the raw asset URL.
              //
              // ⚠️ DELIBERATELY NOT SANDBOXED — measured, not assumed
              // (2026-08-02). Chrome refuses to run its built-in PDF viewer
              // inside ANY sandboxed iframe: a 4-cell probe (no sandbox /
              // "allow-scripts allow-popups-to-escape-sandbox" /
              // "allow-scripts allow-same-origin" / EVERY sandbox token)
              // against the same PDF rendered the viewer ONLY in the
              // unsandboxed cell — all three sandboxed cells painted nothing.
              // So adding `sandbox` here does not harden this frame, it
              // deletes the "show the lunch menu PDF on the lobby screen"
              // feature outright.
              //
              // Residual exposure is bounded: the asset is served from the
              // Supabase storage host, i.e. already cross-origin, so the
              // same-origin policy alone denies parent.document / our
              // localStorage. What sandbox WOULD have added is top-navigation
              // and popup blocking, which only matter if an asset stored with
              // mimeType 'application/pdf' is actually served with an HTML
              // Content-Type. Close that at upload validation (out of this
              // file's scope), not by breaking PDFs here.
              return <iframe
                key={slideKey(item)}
                src={iframeSrc}
                className={classes}
                title={item.id}
                onLoad={() => {
                  // Spatial nav intentionally NOT attached: this frame is a
                  // cross-origin PDF, so the proxy never injected a shim into
                  // it and there is nothing to arm. (The previous
                  // `injectSpatialNav` call here always threw SecurityError
                  // and was silently swallowed — it never did anything.)
                  markItemSucceeded();
                }}
                onError={() => {
                  console.warn('[Player] iframe error, skipping:', iframeSrc);
                  markItemFailed(item.id);
                  advanceSlide();
                }}
              />;
            }
            return (
              <img
                key={slideKey(item)}
                src={resUrl}
                data-slide-id={String(item.id)}
                alt=""
                className={classes}
                // Full-screen images fill both axes by default. Inline wins
                // over the utility class;
                // belt-and-suspenders for Taurus WebViews.
                style={{
                  position: 'absolute',
                  top: 0, left: 0, right: 0, bottom: 0,
                  width: '100%',
                  height: '100%',
                  ...mediaFitStyle(slideFit),
                  opacity: isActive ? 1 : 0,
                  zIndex: isActive ? 10 : 0,
                  transition: trans === 'NONE' ? 'none' : 'opacity 1000ms ease-in-out',
                  // While the media root is a native hole, a letterboxed
                  // picture paints its own black bars (the root is see-through).
                  ...(nativeHoleOpen ? { backgroundColor: '#000' } : {}),
                }}
                onLoad={markItemSucceeded}
                onError={() => {
                  console.warn('[Player] image error, skipping:', resUrl);
                  markItemFailed(item.id);
                  // Under frame-locked sync the conductor owns advancement: the
                  // failed slot is HELD (2026-10-05), never skipped out of band.
                  // An emergency playlist keeps its old rule exactly.
                  if (isActive && (playlist?.isEmergency === true || !syncActiveRef.current)) advanceSlide();
                }}
              />
            );
          })}
        </div>
      ) : glassQuiet ? (
        // Glass continuity: no card on customer glass — "Connecting",
        // "Downloading", "Content Unavailable" and "Nothing scheduled" are
        // black here (the dashboard says which). Failed files that played
        // before never reach this branch (markItemFailed re-mounts them).
        glassHoldNode
      ) : networkCardUp && phase === 'connecting' ? (
        // 2026-10-26 — the post-pair "Connecting to your CMS" hero with no
        // network is the same boot surface as the splash, so it says the same
        // thing the same way: the dark splash with the network card. When the
        // network is back the light view returns by itself; Back still reaches
        // the paused surface (`networkCardUp` is false while it is up).
        <KioskSplash
          mode="registering"
          brandName={brandName}
          screenName={screenName}
          resolution={splashResolution}
          apkVersion={apkVersion}
          managerVersion={managerVersion}
          otaProgress={otaProgress}
          latestApkVersion={otaTargetVersion(serverOtaState?.message, latestApkVersion, apkVersion)}
          onInstallUpdate={handleInstallUpdate}
          hardwareModel={manifestHardwareModel}
          network={splashNetwork}
        />
      ) : (
        <div
          className="edu-paired-view absolute top-0 right-0 bottom-0 left-0 bg-slate-50 flex items-stretch justify-center overflow-hidden cursor-default"
          onClick={(e) => e.stopPropagation()}
          role="presentation"
          // 2026-05-13 — Inline-style fallback for Taurus WebViews where
          // Tailwind sometimes fails to load. Operator photo (2026-05-13)
          // showed "Connecting to your CMS..." jammed in the top-left
          // corner of a 960×1080 LED — root cause was `flex justify-center
          // items-stretch p-8` being Tailwind-only, so without the bundle
          // the card landed at the default block-level top-left position.
          // Declaring the same layout inline guarantees centering even
          // when the CSS bundle never arrives.
          //
          // 2026-05-26 — outer container honors --led-w / --led-h set
          // by the pin script in layout.tsx, so the entire splash
          // anchors to the LED canvas instead of the controller's
          // (often wider) frame buffer. clamp() padding shrinks on
          // narrow LEDs (320×1080) but stays comfortable on wider
          // chains (1920×1080).
          style={{
            position: 'absolute',
            top: 0, left: 0, right: 0, bottom: 0,
            width: 'var(--led-w, 100%)',
            height: 'var(--led-h, 100%)',
            background: '#f8fafc',
            display: 'flex',
            alignItems: 'stretch',
            justifyContent: 'center',
            padding: 'clamp(8px, 3vw, 32px)',
            overflow: 'hidden',
            cursor: 'default',
          }}
        >
          {/* Decorative background blurs to match Pastel Pop */}
          <div className="absolute top-[-10%] left-[-10%] w-[40%] h-[40%] bg-indigo-400/20 rounded-full blur-3xl pointer-events-none" />
          <div className="absolute bottom-[-10%] right-[-10%] w-[40%] h-[40%] bg-emerald-400/20 rounded-full blur-3xl pointer-events-none" />

          {/* 2026-05-04 — operator (Goodview portrait kiosk):
              "you didnt resize the screen properly, i still cant see the
              button at the bottom, you need to always fit all content
              into the screens resolution without clipping anything... as
              soon as the playlist started showing at the bottom that
              pushed the buttons out of view".
              Pre-fix: card had p-12 + flex-col with no max-height,
              children stacked vertically and overflowed past the
              viewport on tall portrait displays once the playlist list
              joined the device cards.
              Post-fix:
                • Card constrained to max-h-full so it can't exceed
                  the viewport.
                • Inner layout split into 3 sections via flex-col:
                    1. HEADER (hero icon + title + subtitle) — fixed.
                    2. SCROLL-BODY (device card grid, playlist list) —
                       overflow-y:auto when content exceeds available
                       space. On a normal-height screen this never
                       activates; on a tall portrait with many
                       playlists, the middle scrolls instead of
                       pushing the buttons off-screen.
                    3. FOOTER (action buttons) — flex-shrink:0 so it
                       NEVER gets squeezed out. Resume / Sync / Exit
                       / Unpair are always visible no matter what's
                       in the middle.
                • Reduced padding p-12 → p-8 to recover ~8% of the
                  screen height, giving the buttons more breathing
                  room on partial-chain LED installs.
              */}
          {/* ── `--splash-k` for the Tailwind-sized half of this card ───────
              2026-09-01. The hero + card chrome above scale through their
              own `calc(… * var(--splash-k, 1))` inline styles. Everything
              BELOW the hero — the device row, storage/activity columns, the
              playlist list, the update banner, every action button — takes
              its size from Tailwind utilities, which are fixed rem values
              that no inline style can reach without rewriting ~200 class
              usages one at a time inside an 11.9k-line file.

              So the utilities themselves are re-declared here, scoped to
              this card (`.edu-diag-scale`), in terms of the same var. Every
              value below is Tailwind's OWN default for that class, so at
              k === 1 — every viewport ≤1920, every LED wall, every browser
              preview — the computed pixels are byte-identical to today.
              Above 1920 they scale together instead of leaving 11px rows
              stranded inside a column that just got twice as wide.

              ⚠️ THE `:not(#\#)` TAIL IS LOAD-BEARING, NOT DECORATION. This
              repo's Tailwind build (shadcn/tailwind.css) emits every utility
              with a four-deep ID-specificity hack —
              `.text-xs:not(#\#):not(#\#):not(#\#):not(#\#)`, i.e. (4,1,0).
              A plain `.edu-diag-scale .text-xs` is (0,2,0) and LOSES: the
              first cut of this block parsed fine, matched the right
              elements, and changed nothing on screen. Repeating the same
              tail here makes these (4,2,0) — one class ahead of Tailwind,
              and deliberately WITHOUT `!important`, so the hero's inline
              `--led-w` formulas still win over these exactly as they do
              today.

              Chromium-83 safe on purpose: only `calc()` + `var()` (both
              universal) and a single-simple-selector `:not()` (CSS3, and
              already shipped to these same panels by Tailwind itself). No
              `clamp()`, no `gap`, no container queries. The `<style>`
              element (rather than a global stylesheet) also means this
              survives the Taurus case where the Tailwind bundle never loads
              at all — the same reason the inline fallbacks above it exist. */}
          <style suppressHydrationWarning>{`
            /* ── NARROW LED (poster) — one column, no breakpoint (2026-09-02) ──
               Tailwind's md: breakpoint reads the CSS viewport, which on a
               NovaStar poster is the controller's 1920-wide frame buffer, not
               the 320px LED column the pin script sizes the document to. So
               the Storage / Activity pair rendered side by side inside 320px
               and every value wrapped into fragments (operator photo). The
               narrow attribute is the LED truth; key the layout off it. The
               sibling margin stands in for the gap property (Chromium 84+;
               these boxes run 83). */
            /* Height-veto fit (2026-09-19): sizes must land instantly while
               splashBodyRef measures, or it reads a transitioning element at
               its OLD size. !important because transition-all is a utility
               with the four-deep specificity tail; nothing else here needs it. */
            .edu-paired-view[data-splash-fitting], .edu-paired-view[data-splash-fitting] * { transition: none !important; }
            [data-led-narrow] .edu-paired-grid:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { grid-template-columns: 1fr; }
            [data-led-narrow] .edu-paired-grid:not(#\\#):not(#\\#):not(#\\#):not(#\\#) > * + * { margin-top: calc(12px * var(--splash-k, 1)); }
            /* The OTA card (Update available / in progress) sits below the
               storage + activity cards in the scrollable middle; on a 320-wide
               poster only its heading peeked above the fold and the Install
               button was clipped (operator photo). Put it FIRST in the column
               and let its icon / text / button wrap. */
            [data-led-narrow] .edu-paired-ota:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { order: -1; flex-wrap: wrap; justify-content: center; text-align: center; }
            /* ── LED POSTER: DARK PALETTE (2026-09-02) ───────────────────────
               A full-white 320×1080 LED module is its maximum power draw and
               heat; LED walls run dark for that reason. On a narrow LED the
               status view switches to a dark palette — same layout, same copy,
               same controls. !important is needed because several colours are
               inline styles; the selectors stay simple for Chromium 83. */
            /* Dark palette on EVERY LED (data-led-poster, any width) and on any
               narrow pinned canvas — a white card on an LED is heat + glare. */
            [data-led-narrow] .edu-paired-view, [data-led-poster] .edu-paired-view { background: #000 !important; }
            [data-led-narrow] .edu-paired-view > .absolute.rounded-full, [data-led-poster] .edu-paired-view > .absolute.rounded-full { display: none !important; }
            [data-led-narrow] .edu-diag-scale, [data-led-poster] .edu-diag-scale { background: #0b1220 !important; border-color: #1e293b !important; box-shadow: none !important; color: #e2e8f0 !important; }
            [data-led-narrow] .edu-diag-scale .bg-white, [data-led-poster] .edu-diag-scale .bg-white { background-color: #111827 !important; }
            [data-led-narrow] .edu-diag-scale .bg-slate-50, [data-led-narrow] .edu-diag-scale .bg-slate-100, [data-led-poster] .edu-diag-scale .bg-slate-50, [data-led-poster] .edu-diag-scale .bg-slate-100 { background-color: #1f2937 !important; }
            [data-led-narrow] .edu-diag-scale .bg-indigo-50, [data-led-narrow] .edu-diag-scale .bg-indigo-100, [data-led-poster] .edu-diag-scale .bg-indigo-50, [data-led-poster] .edu-diag-scale .bg-indigo-100 { background-color: #1e1b4b !important; }
            [data-led-narrow] .edu-diag-scale .bg-emerald-50, [data-led-poster] .edu-diag-scale .bg-emerald-50 { background-color: #052e16 !important; }
            [data-led-narrow] .edu-diag-scale .bg-amber-50, [data-led-poster] .edu-diag-scale .bg-amber-50 { background-color: #3b2306 !important; }
            [data-led-narrow] .edu-diag-scale .border-slate-100, [data-led-narrow] .edu-diag-scale .border-slate-200, [data-led-narrow] .edu-diag-scale .border-white, [data-led-poster] .edu-diag-scale .border-slate-100, [data-led-poster] .edu-diag-scale .border-slate-200, [data-led-poster] .edu-diag-scale .border-white { border-color: #1f2937 !important; }
            [data-led-narrow] .edu-diag-scale .border-amber-200, [data-led-poster] .edu-diag-scale .border-amber-200 { border-color: #78350f !important; }
            [data-led-narrow] .edu-diag-scale .border-indigo-200, [data-led-poster] .edu-diag-scale .border-indigo-200 { border-color: #3730a3 !important; }
            [data-led-narrow] .edu-diag-scale .border-emerald-200, [data-led-poster] .edu-diag-scale .border-emerald-200 { border-color: #065f46 !important; }
            [data-led-narrow] .edu-diag-scale .text-slate-800, [data-led-narrow] .edu-diag-scale .text-slate-700, [data-led-narrow] .edu-diag-scale .text-slate-600, [data-led-narrow] .edu-diag-scale h1, [data-led-narrow] .edu-diag-scale h2, [data-led-narrow] .edu-diag-scale h3, [data-led-poster] .edu-diag-scale .text-slate-800, [data-led-poster] .edu-diag-scale .text-slate-700, [data-led-poster] .edu-diag-scale .text-slate-600, [data-led-poster] .edu-diag-scale h1, [data-led-poster] .edu-diag-scale h2, [data-led-poster] .edu-diag-scale h3 { color: #f1f5f9 !important; }
            [data-led-narrow] .edu-diag-scale .text-slate-500, [data-led-narrow] .edu-diag-scale .text-slate-400, [data-led-narrow] .edu-diag-scale p, [data-led-poster] .edu-diag-scale .text-slate-500, [data-led-poster] .edu-diag-scale .text-slate-400, [data-led-poster] .edu-diag-scale p { color: #94a3b8 !important; }
            [data-led-narrow] .edu-diag-scale .text-amber-900, [data-led-narrow] .edu-diag-scale .text-amber-700, [data-led-poster] .edu-diag-scale .text-amber-900, [data-led-poster] .edu-diag-scale .text-amber-700 { color: #fcd34d !important; }
            [data-led-narrow] .edu-diag-scale .text-emerald-900, [data-led-narrow] .edu-diag-scale .text-emerald-700, [data-led-poster] .edu-diag-scale .text-emerald-900, [data-led-poster] .edu-diag-scale .text-emerald-700 { color: #6ee7b7 !important; }
            [data-led-narrow] .edu-diag-scale .text-indigo-900, [data-led-narrow] .edu-diag-scale .text-indigo-700, [data-led-poster] .edu-diag-scale .text-indigo-900, [data-led-poster] .edu-diag-scale .text-indigo-700 { color: #a5b4fc !important; }
            [data-led-narrow] .edu-diag-scale .shadow-md, [data-led-narrow] .edu-diag-scale .shadow-sm, [data-led-poster] .edu-diag-scale .shadow-md, [data-led-poster] .edu-diag-scale .shadow-sm { box-shadow: none !important; }
            /* Font sizes — Tailwind’s own values, so k === 1 is byte-identical. */
            .edu-diag-scale .text-\\[10px\\]:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { font-size: calc(10px * var(--splash-k, 1)); }
            .edu-diag-scale .text-\\[11px\\]:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { font-size: calc(11px * var(--splash-k, 1)); }
            .edu-diag-scale .text-xs:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { font-size: calc(12px * var(--splash-k, 1)); line-height: calc(16px * var(--splash-k, 1)); }
            .edu-diag-scale .text-sm:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { font-size: calc(14px * var(--splash-k, 1)); line-height: calc(20px * var(--splash-k, 1)); }
            .edu-diag-scale .text-base:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { font-size: calc(16px * var(--splash-k, 1)); line-height: calc(24px * var(--splash-k, 1)); }
            .edu-diag-scale .text-lg:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { font-size: calc(18px * var(--splash-k, 1)); line-height: calc(28px * var(--splash-k, 1)); }
            .edu-diag-scale .text-4xl:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { font-size: calc(36px * var(--splash-k, 1)); }
            /* AFTER the size rules on purpose: equal specificity, later wins, so an
               explicit leading-* utility keeps beating the line-height above it. */
            .edu-diag-scale .leading-relaxed:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { line-height: 1.625; }

            /* Icon + indicator boxes. */
            .edu-diag-scale .w-1\\.5:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { width: calc(6px * var(--splash-k, 1)); }
            .edu-diag-scale .h-1\\.5:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { height: calc(6px * var(--splash-k, 1)); }
            .edu-diag-scale .w-2:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { width: calc(8px * var(--splash-k, 1)); }
            .edu-diag-scale .h-2:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { height: calc(8px * var(--splash-k, 1)); }
            .edu-diag-scale .w-3:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { width: calc(12px * var(--splash-k, 1)); }
            .edu-diag-scale .h-3:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { height: calc(12px * var(--splash-k, 1)); }
            .edu-diag-scale .w-3\\.5:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { width: calc(14px * var(--splash-k, 1)); }
            .edu-diag-scale .h-3\\.5:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { height: calc(14px * var(--splash-k, 1)); }
            .edu-diag-scale .w-4:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { width: calc(16px * var(--splash-k, 1)); }
            .edu-diag-scale .h-4:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { height: calc(16px * var(--splash-k, 1)); }
            .edu-diag-scale .w-7:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { width: calc(28px * var(--splash-k, 1)); }
            .edu-diag-scale .h-7:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { height: calc(28px * var(--splash-k, 1)); }
            .edu-diag-scale .w-12:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { width: calc(48px * var(--splash-k, 1)); }
            .edu-diag-scale .h-12:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { height: calc(48px * var(--splash-k, 1)); }
            .edu-diag-scale .w-14:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { width: calc(56px * var(--splash-k, 1)); }
            .edu-diag-scale .h-14:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { height: calc(56px * var(--splash-k, 1)); }
            .edu-diag-scale .w-24:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { width: calc(96px * var(--splash-k, 1)); }
            .edu-diag-scale .h-24:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { height: calc(96px * var(--splash-k, 1)); }

            /* Padding. */
            .edu-diag-scale .p-5:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { padding: calc(20px * var(--splash-k, 1)); }
            .edu-diag-scale .px-3:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { padding-left: calc(12px * var(--splash-k, 1)); padding-right: calc(12px * var(--splash-k, 1)); }
            .edu-diag-scale .px-4:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { padding-left: calc(16px * var(--splash-k, 1)); padding-right: calc(16px * var(--splash-k, 1)); }
            .edu-diag-scale .px-5:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { padding-left: calc(20px * var(--splash-k, 1)); padding-right: calc(20px * var(--splash-k, 1)); }
            .edu-diag-scale .px-7:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { padding-left: calc(28px * var(--splash-k, 1)); padding-right: calc(28px * var(--splash-k, 1)); }
            .edu-diag-scale .py-1:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { padding-top: calc(4px * var(--splash-k, 1)); padding-bottom: calc(4px * var(--splash-k, 1)); }
            .edu-diag-scale .py-2:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { padding-top: calc(8px * var(--splash-k, 1)); padding-bottom: calc(8px * var(--splash-k, 1)); }
            .edu-diag-scale .py-2\\.5:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { padding-top: calc(10px * var(--splash-k, 1)); padding-bottom: calc(10px * var(--splash-k, 1)); }
            .edu-diag-scale .pt-1\\.5:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { padding-top: calc(6px * var(--splash-k, 1)); }

            /* Margins. */
            .edu-diag-scale .mt-0\\.5:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { margin-top: calc(2px * var(--splash-k, 1)); }
            .edu-diag-scale .mt-1:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { margin-top: calc(4px * var(--splash-k, 1)); }
            .edu-diag-scale .mt-2:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { margin-top: calc(8px * var(--splash-k, 1)); }
            .edu-diag-scale .mt-3:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { margin-top: calc(12px * var(--splash-k, 1)); }
            .edu-diag-scale .mt-6:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { margin-top: calc(24px * var(--splash-k, 1)); }
            .edu-diag-scale .mb-3:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { margin-bottom: calc(12px * var(--splash-k, 1)); }
            .edu-diag-scale .mb-6:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { margin-bottom: calc(24px * var(--splash-k, 1)); }
            .edu-diag-scale .mb-8:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { margin-bottom: calc(32px * var(--splash-k, 1)); }
            .edu-diag-scale .mb-10:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { margin-bottom: calc(40px * var(--splash-k, 1)); }
            .edu-diag-scale .mr-1:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { margin-right: calc(4px * var(--splash-k, 1)); }
            /* Same selector shape Tailwind emits for space-y-*. */
            .edu-diag-scale .space-y-1\\.5 > :not([hidden]) ~ :not([hidden]):not(#\\#):not(#\\#):not(#\\#):not(#\\#) { margin-top: calc(6px * var(--splash-k, 1)); }
            .edu-diag-scale .space-y-2 > :not([hidden]) ~ :not([hidden]):not(#\\#):not(#\\#):not(#\\#):not(#\\#) { margin-top: calc(8px * var(--splash-k, 1)); }

            /* Corner radii. ⚠️ globals.css REDEFINES the radius scale
               (--radius-xl: calc(var(--radius) * 1.4) …, --radius: 1rem), so
               rounded-xl is 22.4px here, NOT Tailwind stock 12px. Mirroring
               the same formula keeps a tenant --radius override working —
               hardcoding 12/16/24 visibly resquared every card (caught by a
               before/after pixel diff at 1920, 14.5k pixels on card edges). */
            .edu-diag-scale .rounded-xl:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { border-radius: calc(var(--radius, 1rem) * 1.4 * var(--splash-k, 1)); }
            .edu-diag-scale .rounded-2xl:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { border-radius: calc(var(--radius, 1rem) * 1.8 * var(--splash-k, 1)); }
            .edu-diag-scale .rounded-3xl:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { border-radius: calc(var(--radius, 1rem) * 2.2 * var(--splash-k, 1)); }
            /* Arbitrary-value radii are literal px, not scale tokens. */
            .edu-diag-scale .rounded-\\[2rem\\]:not(#\\#):not(#\\#):not(#\\#):not(#\\#) { border-radius: calc(32px * var(--splash-k, 1)); }
          `}</style>
          <div
            className="edu-diag-scale w-full max-w-5xl max-h-full bg-white/80 backdrop-blur-3xl rounded-[3rem] shadow-[0_20px_60px_rgb(0,0,0,0.06)] border border-white flex flex-col items-center z-10 animate-in fade-in zoom-in-95 duration-700 overflow-hidden"
            // 2026-05-26 — operator: "i have 3 screens connected
            // together... 320x1080 with one then 640x1080 with two
            // then 960x1080 with 3, you need to make it work
            // dynamically all the way up until 6 screens at 1920x1080".
            //
            // Card sizes itself to the LED canvas — width derived
            // from --led-w (set by the pin script in layout.tsx) so
            // padding + border-radius scale linearly with the chain
            // size. min(MAX, max(MIN, calc(LED * RATIO))) keeps
            // Chromium-83 (NovaStar Taurus) compatibility — min/max
            // are Chrome 79+, calc + var are universal, NO cqi/cqw
            // (container queries are Chrome 105+ and would crash
            // the Taurus). apps/web/CLAUDE.md rule #10 territory.
            //
            // Padding: 8px min, 32px max, 2.5% of canvas width.
            //   320 panel → 8px (clamped to min)
            //   640 chain → 16px
            //   960 chain → 24px
            //   1280+     → 32px (clamped to max)
            // Border-radius: 12px min, 48px max, 4% of canvas.
            //   320 → 12.8 → 13
            //   1920 → 76.8 → 48
            style={{
              width: '100%',
              maxWidth: '100%',
              maxHeight: '100%',
              background: 'rgba(255,255,255,0.8)',
              borderRadius:
                'calc(min(48px, max(12px, calc(var(--led-w, 1024px) * 0.04))) * var(--splash-k, 1))',
              border: '1px solid white',
              padding:
                'calc(min(32px, max(8px, calc(var(--led-w, 1024px) * 0.025))) * var(--splash-k, 1))',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              // 2026-07-31 — operator photo (HDMI dongle → Dell monitor):
              // 'center' pushed the content block DOWN whenever the WebView
              // viewport is taller than the physically visible panel
              // (overscan / 16:10-EDID dongles) — bottom rows + buttons
              // clipped off-glass while the top showed dead whitespace. No
              // CSS can detect that crop, but top-anchoring means any
              // excess height clips EMPTY SPACE below the content instead
              // of the footer buttons. Same "fit all content, never clip"
              // rule as the 2026-05-04 Goodview portrait fix above.
              justifyContent: 'flex-start',
              textAlign: 'center',
              zIndex: 10,
              overflow: 'hidden',
              color: '#1e293b',
              fontFamily: 'system-ui, -apple-system, sans-serif',
            }}
          >
            {/* 2026-04-28 — operator: "removal of as many other splash
                screens as possible...why cant this screen be the one
                that says connecting to your cms and then just
                refreshes connected". The hero icon + title +
                subtitle now drive off `phase` so this single view
                handles BOTH the connecting and ready-to-receive
                states. The KioskSplash mode='connecting' callsite was
                removed; phase==='connecting' now falls through here.
                Pre-pair splash (KioskSplash mode='pairing') still
                separate — there's no good way to mash a 6-char code
                into this layout and we want the code to be the hero. */}
            {allAssetsFailed || normalFilesSetAside || allItemsUnplayable ? (
              // 2026-07-01 — LAUNCH-SPRINT player deep pass, blank-screen
              // class (b): every item in the live playlist has failed to
              // load (bulk Supabase outage, stale signed URLs after a
              // bucket migration, a whole playlist pointing at deleted
              // assets). Rather than the screen silently flashing black
              // forever while currentIndex races through the same broken
              // items, show an honest, branded "content unavailable" card
              // — the same visual language as every other splash state,
              // never a raw error, never a blank frame. Auto-recovers the
              // instant ANY item loads again (markItemSucceeded) or the
              // manifest delivers a different item set — no operator
              // action required, this is purely a "don't lie with black"
              // fix, not a new failure mode.
              <>
                <div
                  className="w-24 h-24 rounded-[2rem] bg-gradient-to-br from-rose-100 to-rose-50 shadow-[inset_0_4px_20px_rgb(0,0,0,0.05)] flex items-center justify-center mb-6 ring-4 ring-white"
                  style={{
                    width: 'calc(min(96px, max(48px, calc(var(--led-w, 1024px) * 0.075))) * var(--splash-k, 1))',
                    height: 'calc(min(96px, max(48px, calc(var(--led-w, 1024px) * 0.075))) * var(--splash-k, 1))',
                    borderRadius: 'calc(min(32px, max(12px, calc(var(--led-w, 1024px) * 0.025))) * var(--splash-k, 1))',
                    background: 'linear-gradient(135deg, #ffe4e6 0%, #fff1f2 100%)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    marginBottom: 'calc(min(24px, max(8px, calc(var(--led-w, 1024px) * 0.018))) * var(--splash-k, 1))',
                    boxShadow: 'inset 0 4px 20px rgba(0,0,0,0.05), 0 0 0 4px white',
                  }}
                >
                  <AlertTriangle className="w-12 h-12 text-rose-500" style={{ width: 'calc(min(48px, max(24px, calc(var(--led-w, 1024px) * 0.04))) * var(--splash-k, 1))', height: 'calc(min(48px, max(24px, calc(var(--led-w, 1024px) * 0.04))) * var(--splash-k, 1))', color: '#f43f5e' }} />
                </div>
                <h1
                  className="text-4xl font-extrabold text-slate-800 tracking-tight"
                  style={{ fontSize: 'calc(min(36px, max(16px, calc(var(--led-w, 1024px) * 0.028))) * var(--splash-k, 1))', fontWeight: 800, color: '#1e293b', letterSpacing: '-0.025em', margin: 0, textAlign: 'center', lineHeight: 1.15 }}
                >
                  Content Unavailable
                </h1>
                <p
                  className="text-lg font-medium text-slate-500 mt-2 mb-10 text-center"
                  style={{ fontSize: 'calc(min(18px, max(10px, calc(var(--led-w, 1024px) * 0.014))) * var(--splash-k, 1))', fontWeight: 500, color: '#64748b', marginTop: 'calc(8px * var(--splash-k, 1))', marginBottom: 'calc(min(40px, max(8px, calc(var(--led-w, 1024px) * 0.03))) * var(--splash-k, 1))', textAlign: 'center', lineHeight: 1.3 }}
                >
                  The scheduled content couldn&apos;t load. We&apos;ll keep retrying automatically — no action needed.
                </p>
              </>
            ) : phase === 'connecting' && !playbackStopped ? (
              // ⚠️ `&& !playbackStopped` (2026-08-30, field install): this
              // branch used to WIN the ternary over `playbackStopped`, so on
              // a screen stuck at "Connecting to your CMS" the remote's Back
              // key toggled playbackStopped invisibly — the operator was
              // trapped on the connecting hero with no way to reach
              // Exit/Unpair/Sync. Two brand-new units bricked this way.
              // When the operator asks for the pause surface, it wins.
              <>
                <div
                  className="w-24 h-24 rounded-[2rem] bg-gradient-to-br from-indigo-100 to-indigo-50 shadow-[inset_0_4px_20px_rgb(0,0,0,0.05)] flex items-center justify-center mb-6 ring-4 ring-white"
                  style={{
                    // 2026-05-26 — scale with --led-w. On 320 single
                    // panel, hero shrinks to 48px; on 1920 6-panel
                    // chain, stays at 96px. Chromium-83-safe via
                    // min/max/calc/var (no clamp shorthand needed —
                    // operator's Taurus is Chrome 83). See the outer
                    // card style block above for the strategy.
                    width: 'calc(min(96px, max(48px, calc(var(--led-w, 1024px) * 0.075))) * var(--splash-k, 1))',
                    height: 'calc(min(96px, max(48px, calc(var(--led-w, 1024px) * 0.075))) * var(--splash-k, 1))',
                    borderRadius: 'calc(min(32px, max(12px, calc(var(--led-w, 1024px) * 0.025))) * var(--splash-k, 1))',
                    background: 'linear-gradient(135deg, #e0e7ff 0%, #eef2ff 100%)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    marginBottom: 'calc(min(24px, max(8px, calc(var(--led-w, 1024px) * 0.018))) * var(--splash-k, 1))',
                    boxShadow: 'inset 0 4px 20px rgba(0,0,0,0.05), 0 0 0 4px white',
                  }}
                >
                  <Loader2 className="w-12 h-12 text-indigo-500 animate-spin" style={{ width: 'calc(min(48px, max(24px, calc(var(--led-w, 1024px) * 0.04))) * var(--splash-k, 1))', height: 'calc(min(48px, max(24px, calc(var(--led-w, 1024px) * 0.04))) * var(--splash-k, 1))', color: '#6366f1' }} />
                </div>
                <h1
                  className="text-4xl font-extrabold text-slate-800 tracking-tight"
                  style={{ fontSize: 'calc(min(36px, max(16px, calc(var(--led-w, 1024px) * 0.028))) * var(--splash-k, 1))', fontWeight: 800, color: '#1e293b', letterSpacing: '-0.025em', margin: 0, textAlign: 'center', lineHeight: 1.15 }}
                >
                  {tSplash('connectingHeading')}
                </h1>
                <p
                  className="text-lg font-medium text-slate-500 mt-2 mb-10 text-center"
                  style={{ fontSize: 'calc(min(18px, max(10px, calc(var(--led-w, 1024px) * 0.014))) * var(--splash-k, 1))', fontWeight: 500, color: '#64748b', marginTop: 'calc(8px * var(--splash-k, 1))', marginBottom: 'calc(min(40px, max(8px, calc(var(--led-w, 1024px) * 0.03))) * var(--splash-k, 1))', textAlign: 'center', lineHeight: 1.3 }}
                >
                  {loadProgress?.phase === 'manifest' ? tSplash('loadManifest') :
                   loadProgress?.phase === 'assets' ? tSplash('loadAssets') :
                   loadProgress?.phase === 'emergency' ? tSplash('loadEmergency') :
                   loadProgress?.phase === 'connecting-ws' ? tSplash('loadLive') :
                   loadProgress?.phase === 'ready' ? tSplash('loadReady') :
                   tSplash('loadDefault')}
                </p>
              </>
            ) : playbackStopped ? (
              <>
                {/* 2026-04-28 — operator: "this screen shouldnt
                    exist...it should just be that other screen paired
                    menu i just sent...consolidate all this shit onto
                    that screen and dump this one...when i exit out of
                    a playlist we go to that white screen paired
                    screen with all this info". The dark KioskSplash
                    mode='stopped' was killed; playbackStopped now
                    falls through to this view with paused-specific
                    hero / playlist list / action buttons. */}
                <div
                  className="w-24 h-24 rounded-[2rem] bg-gradient-to-br from-amber-100 to-amber-50 shadow-[inset_0_4px_20px_rgb(0,0,0,0.05)] flex items-center justify-center mb-6 ring-4 ring-white"
                  style={{
                    // 2026-05-26 — scale with --led-w. On 320 single
                    // panel, hero shrinks to 48px; on 1920 6-panel
                    // chain, stays at 96px. Chromium-83-safe via
                    // min/max/calc/var (no clamp shorthand needed —
                    // operator's Taurus is Chrome 83). See the outer
                    // card style block above for the strategy.
                    width: 'calc(min(96px, max(48px, calc(var(--led-w, 1024px) * 0.075))) * var(--splash-k, 1))',
                    height: 'calc(min(96px, max(48px, calc(var(--led-w, 1024px) * 0.075))) * var(--splash-k, 1))',
                    borderRadius: 'calc(min(32px, max(12px, calc(var(--led-w, 1024px) * 0.025))) * var(--splash-k, 1))',
                    background: 'linear-gradient(135deg, #fef3c7 0%, #fffbeb 100%)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    marginBottom: 'calc(min(24px, max(8px, calc(var(--led-w, 1024px) * 0.018))) * var(--splash-k, 1))',
                    boxShadow: 'inset 0 4px 20px rgba(0,0,0,0.05), 0 0 0 4px white',
                  }}
                >
                  <Pause className="w-12 h-12 text-amber-500" style={{ width: 'calc(min(48px, max(24px, calc(var(--led-w, 1024px) * 0.04))) * var(--splash-k, 1))', height: 'calc(min(48px, max(24px, calc(var(--led-w, 1024px) * 0.04))) * var(--splash-k, 1))', color: '#f59e0b' }} />
                </div>
                <h1
                  className="text-4xl font-extrabold text-slate-800 tracking-tight"
                  style={{ fontSize: 'calc(min(36px, max(16px, calc(var(--led-w, 1024px) * 0.028))) * var(--splash-k, 1))', fontWeight: 800, color: '#1e293b', letterSpacing: '-0.025em', margin: 0, textAlign: 'center', lineHeight: 1.15 }}
                >
                  {tSplash('pausedTitle')}
                </h1>
                <p
                  className="text-lg font-medium text-slate-500 mt-2 mb-10 text-center"
                  style={{ fontSize: 'calc(min(18px, max(10px, calc(var(--led-w, 1024px) * 0.014))) * var(--splash-k, 1))', fontWeight: 500, color: '#64748b', marginTop: 'calc(8px * var(--splash-k, 1))', marginBottom: 'calc(min(40px, max(8px, calc(var(--led-w, 1024px) * 0.03))) * var(--splash-k, 1))', textAlign: 'center', lineHeight: 1.3 }}
                >
                  {exitUnavailable
                    ? tSplash('pausedHome')
                    : tSplash('pausedHeld')}
                </p>
              </>
            ) : activeSlot.waitingForDownload ? (
              // Readiness-gated playback (2026-09-26, Greg: "download the
              // whole file, THEN play it"): the scheduled file is large and
              // its native bytes are not on this screen yet. Nothing is
              // mounted or streamed until they are — this is the honest
              // state, with the real download underneath, never a
              // lower-resolution stand-in. First boot / new screen only:
              // a screen that already had content keeps it (applyManifest
              // defers the new playlist until one of its files is ready).
              <>
                <div
                  className="w-24 h-24 rounded-[2rem] bg-gradient-to-br from-indigo-100 to-indigo-50 shadow-[inset_0_4px_20px_rgb(0,0,0,0.05)] flex items-center justify-center mb-6 ring-4 ring-white"
                  style={{
                    width: 'calc(min(96px, max(48px, calc(var(--led-w, 1024px) * 0.075))) * var(--splash-k, 1))',
                    height: 'calc(min(96px, max(48px, calc(var(--led-w, 1024px) * 0.075))) * var(--splash-k, 1))',
                    borderRadius: 'calc(min(32px, max(12px, calc(var(--led-w, 1024px) * 0.025))) * var(--splash-k, 1))',
                    background: 'linear-gradient(135deg, #e0e7ff 0%, #eef2ff 100%)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    marginBottom: 'calc(min(24px, max(8px, calc(var(--led-w, 1024px) * 0.018))) * var(--splash-k, 1))',
                    boxShadow: 'inset 0 4px 20px rgba(0,0,0,0.05), 0 0 0 4px white',
                  }}
                >
                  <Download className="w-12 h-12 text-indigo-500" style={{ width: 'calc(min(48px, max(24px, calc(var(--led-w, 1024px) * 0.04))) * var(--splash-k, 1))', height: 'calc(min(48px, max(24px, calc(var(--led-w, 1024px) * 0.04))) * var(--splash-k, 1))', color: '#6366f1' }} />
                </div>
                <h1
                  className="text-4xl font-extrabold text-slate-800 tracking-tight"
                  style={{ fontSize: 'calc(min(36px, max(16px, calc(var(--led-w, 1024px) * 0.028))) * var(--splash-k, 1))', fontWeight: 800, color: '#1e293b', letterSpacing: '-0.025em', margin: 0, textAlign: 'center', lineHeight: 1.15 }}
                >
                  {tSplash('downloadTitle')}
                </h1>
                <p
                  data-download-hold=""
                  className="text-lg font-medium text-slate-500 mt-2 mb-4 text-center"
                  style={{ fontSize: 'calc(min(18px, max(10px, calc(var(--led-w, 1024px) * 0.014))) * var(--splash-k, 1))', fontWeight: 500, color: '#64748b', marginTop: 'calc(8px * var(--splash-k, 1))', marginBottom: 'calc(min(16px, max(6px, calc(var(--led-w, 1024px) * 0.012))) * var(--splash-k, 1))', textAlign: 'center', lineHeight: 1.3 }}
                >
                  {largeDownload
                    ? downloadProgressLabel(largeDownload, formatBytes)
                    : tSplash('downloadWaiting')}
                </p>
                {largeDownload && largeDownload.bytesTotal ? (
                  <div
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={(downloadBarPercent(largeDownload) ?? 0)}
                    aria-label="Download progress"
                    style={{
                      width: 'calc(min(480px, max(160px, calc(var(--led-w, 1024px) * 0.4))) * var(--splash-k, 1))',
                      height: 'calc(10px * var(--splash-k, 1))',
                      background: '#e2e8f0',
                      borderRadius: 999,
                      overflow: 'hidden',
                      marginBottom: 'calc(min(32px, max(8px, calc(var(--led-w, 1024px) * 0.024))) * var(--splash-k, 1))',
                    }}
                  >
                    <div
                      style={{
                        width: `${(downloadBarPercent(largeDownload) ?? 0)}%`,
                        height: '100%',
                        background: '#6366f1',
                        borderRadius: 999,
                        transition: 'width 400ms ease-out',
                      }}
                    />
                  </div>
                ) : null}
                {loadProgress?.lastError ? (
                  <p
                    className="text-sm text-slate-400 mb-6 text-center"
                    style={{ fontSize: 'calc(min(14px, max(9px, calc(var(--led-w, 1024px) * 0.011))) * var(--splash-k, 1))', color: '#94a3b8', margin: 0, marginBottom: 'calc(min(24px, max(6px, calc(var(--led-w, 1024px) * 0.018))) * var(--splash-k, 1))', textAlign: 'center' }}
                  >
                    {loadProgress.lastError}
                  </p>
                ) : null}
              </>
            ) : (
              <>
                <div
                  className="w-24 h-24 rounded-[2rem] bg-gradient-to-br from-emerald-100 to-emerald-50 shadow-[inset_0_4px_20px_rgb(0,0,0,0.05)] flex items-center justify-center mb-6 ring-4 ring-white"
                  style={{
                    // 2026-05-26 — scale with --led-w. On 320 single
                    // panel, hero shrinks to 48px; on 1920 6-panel
                    // chain, stays at 96px. Chromium-83-safe via
                    // min/max/calc/var (no clamp shorthand needed —
                    // operator's Taurus is Chrome 83). See the outer
                    // card style block above for the strategy.
                    width: 'calc(min(96px, max(48px, calc(var(--led-w, 1024px) * 0.075))) * var(--splash-k, 1))',
                    height: 'calc(min(96px, max(48px, calc(var(--led-w, 1024px) * 0.075))) * var(--splash-k, 1))',
                    borderRadius: 'calc(min(32px, max(12px, calc(var(--led-w, 1024px) * 0.025))) * var(--splash-k, 1))',
                    background: 'linear-gradient(135deg, #d1fae5 0%, #ecfdf5 100%)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    marginBottom: 'calc(min(24px, max(8px, calc(var(--led-w, 1024px) * 0.018))) * var(--splash-k, 1))',
                    boxShadow: 'inset 0 4px 20px rgba(0,0,0,0.05), 0 0 0 4px white',
                  }}
                >
                  <CheckCircle2 className="w-12 h-12 text-emerald-500" style={{ width: 'calc(min(48px, max(24px, calc(var(--led-w, 1024px) * 0.04))) * var(--splash-k, 1))', height: 'calc(min(48px, max(24px, calc(var(--led-w, 1024px) * 0.04))) * var(--splash-k, 1))', color: '#10b981' }} />
                </div>
                <h1
                  className="text-4xl font-extrabold text-slate-800 tracking-tight"
                  style={{ fontSize: 'calc(min(36px, max(16px, calc(var(--led-w, 1024px) * 0.028))) * var(--splash-k, 1))', fontWeight: 800, color: '#1e293b', letterSpacing: '-0.025em', margin: 0, textAlign: 'center', lineHeight: 1.15 }}
                >
                  {/* 2026-09-16 — this surface serves TWO situations and used
                      to claim the friendlier one for both. A screen that has
                      never been assigned anything IS freshly paired and the
                      install copy is right. A screen that HAS content but whose
                      schedules are all closed right now — the 3pm gap between a
                      lunch and a dinner daypart — is not "waiting to be set up";
                      it is a customer-facing board showing an internal setup
                      card. `manifestPlaylists` is the difference: the manifest
                      listed rules for this screen, they are simply not open.
                      (The real answer to a gap is a fallback playlist — an
                      always-on rule at a negative priority. This copy is what
                      shows when there isn't one.) */}
                  {manifestPlaylists && manifestPlaylists.length > 0
                    ? tSplash('idleNothingTitle')
                    : tSplash('idlePairedTitle')}
                </h1>
                <p
                  className="text-lg font-medium text-slate-500 mt-2 mb-10 text-center"
                  style={{ fontSize: 'calc(min(18px, max(10px, calc(var(--led-w, 1024px) * 0.014))) * var(--splash-k, 1))', fontWeight: 500, color: '#64748b', marginTop: 'calc(8px * var(--splash-k, 1))', marginBottom: 'calc(min(40px, max(8px, calc(var(--led-w, 1024px) * 0.03))) * var(--splash-k, 1))', textAlign: 'center', lineHeight: 1.3 }}
                >
                  {manifestPlaylists && manifestPlaylists.length > 0
                    ? tSplash('idleNothingBody')
                    : tSplash('idleWaitingBody')}
                </p>
              </>
            )}

            {/* SCROLL-BODY — device grid + playlist list. flex-1 min-h-0
                lets this shrink + scroll within the parent flex card.
                On a normal-height screen it never scrolls; on a tall
                portrait kiosk with many playlists, the middle scrolls
                instead of pushing the action buttons off-screen. */}
            <div ref={splashBodyRef} data-splash-body="" className="flex-1 min-h-0 w-full overflow-y-auto flex flex-col items-center">

            {/* 2026-05-04 — operator: "if we need to combine some of
                the cards lets do it... CMS server and the first M43
                could be combined, just show the connected server up
                there, that gives us more space for the upgrade info
                to pop in and not lose the buttons." Combined Device +
                Server into a single card. Local Storage moved INTO
                the Cache card below (since storage IS cache for our
                purposes). Net effect: 3 cards → 1 + 1 = 2 cards
                stacked, half the vertical footprint. */}
            <div className="w-full max-w-4xl mb-6" style={{ maxWidth: 'calc(896px * var(--splash-k, 1))' }}>
              <div className="bg-white rounded-3xl p-5 shadow-sm border border-slate-100">
                {(() => {
                  // Hydration guard: window/navigator reads gate on
                  // bootMounted so the server pass and the FIRST client
                  // pass render identical text (see bootMounted above).
                  const qp = bootMounted ? new URLSearchParams(window.location.search) : null;
                  const w = qp ? (parseInt(qp.get('w') || '0', 10) || window.screen.width) : 0;
                  const h = qp ? (parseInt(qp.get('h') || '0', 10) || window.screen.height) : 0;
                  const apkV = qp?.get('v') || null;
                  const ua = bootMounted && typeof navigator !== 'undefined' ? navigator.userAgent : '';
                  const platform = !bootMounted
                    ? ''
                    : apkV
                    ? 'Android'
                    : /android/i.test(ua) ? 'Android'
                    : /iphone|ipad|ipod/i.test(ua) ? 'iOS'
                    : /windows/i.test(ua) ? 'Windows'
                    : /mac/i.test(ua) ? 'macOS'
                    : /linux/i.test(ua) ? 'Linux'
                    : 'Browser';
                  const mvRaw = qp?.get('mv');
                  const managerInstalled = mvRaw && mvRaw.trim().length > 0;
                  const managerKnownAbsent = mvRaw === '';
                  const host = bootMounted ? window.location.hostname : '';
                  return (
                    <div className="flex items-center gap-5">
                      <div className="w-14 h-14 rounded-2xl bg-indigo-50 flex items-center justify-center flex-shrink-0">
                        <Monitor className="w-7 h-7 text-indigo-500" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-baseline gap-3 flex-wrap">
                          <h3 className="text-base font-bold text-slate-800 truncate">{screenName || tSplash('displayScreen')}</h3>
                          <span className="text-[11px] font-semibold text-slate-400">
                            {w && h ? `${w}×${h}` : ''} {platform ? `• ${platform}` : ''}
                          </span>
                        </div>
                        <div className="text-[11px] font-semibold text-slate-500 mt-0.5 flex items-center gap-x-3 gap-y-1 flex-wrap">
                          {apkV && (
                            <span>{tSplash('chipPlayer')} <span className="text-slate-700 font-bold">v{apkV}</span></span>
                          )}
                          {managerInstalled && (
                            <span>{tSplash('chipManager')} <span className="text-emerald-700 font-bold">v{mvRaw}</span></span>
                          )}
                          {managerKnownAbsent && (
                            <span className="text-amber-700 font-bold flex items-center gap-1">
                              <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                              {tSplash('managerMissing')}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] font-semibold text-slate-500 mt-1 flex items-center gap-x-3 gap-y-1 flex-wrap">
                          {/* 2026-10-26 — the real state, never a hard-coded "Online". */}
                          <span className={`flex items-center gap-1.5 ${PAIRED_NETWORK_ROW[networkStatus].text}`} data-edu-network-chip={networkStatus}>
                            <span className={`w-2 h-2 rounded-full ${PAIRED_NETWORK_ROW[networkStatus].dot}`} /> {PAIRED_NETWORK_ROW[networkStatus].label}
                          </span>
                          <span className="text-slate-400">·</span>
                          <span className="truncate" title={host}>
                            <Server className="inline w-3 h-3 mr-1 text-violet-500 align-text-bottom" />
                            {host}
                          </span>
                          <span className="text-slate-400">·</span>
                          <span>{tSplash('lastSyncInline', { when: lastSync || tSplash('never') })}</span>
                        </div>
                      </div>
                    </div>
                  );
                })()}
              </div>
            </div>

            {/* 2026-04-29 — operator: "i dont see any updates here, no
                what programs are running, no info on the emergency
                cached data, all the shit that was in those 6 other
                splash screen shuold have been consolidated into this
                screen". Folding the legacy CacheStatusRow + service
                status info onto this view so the operator sees the
                full picture without opening a click-overlay. Two-
                column card under the 3 device cards. */}
            <div className="edu-paired-grid w-full max-w-4xl mb-8 grid grid-cols-1 md:grid-cols-2 gap-4" style={{ maxWidth: 'calc(896px * var(--splash-k, 1))' }}>
              {/* Cache column.
                  2026-04-29 layout hardening: switched the row layout
                  from `flex justify-between` (which collapsed labels
                  into values on the Goodview G43 4K-portrait panel)
                  to a 2-col grid with explicit `gap`. Tailwind's grid
                  with named gap is supported back to Chromium 84,
                  flex-justify-between with text-runs needs Chromium
                  and flexbox to both behave correctly. Grid is the
                  more reliable primitive here. Also bumped the border
                  from slate-100 to slate-200 + added a subtle
                  shadow-md so the cards are visible against a white
                  page background even when shadow-sm is squashed by
                  panel rendering. */}
              <div className="bg-white rounded-2xl p-5 shadow-md border border-slate-200">
                <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-3 flex items-center gap-2">
                  <HardDrive className="w-3.5 h-3.5" /> {tSplash('storageTitle')}
                </div>
                <div className="space-y-2 text-xs">
                  {/* 2026-05-04 — operator: "local storage could
                      include all the Cache info in one card". Folded
                      Local Storage usage bar in here at the top so
                      operator sees disk pressure + cache contents in
                      one card. */}
                  <div className="grid grid-cols-[auto_1fr] gap-x-3 items-center">
                    <span className="text-slate-500">{tSplash('localStorage')}</span>
                    <span className="font-mono font-semibold text-slate-700 text-right">
                      {storageInfo ? `${storageInfo.used} of ${storageInfo.total}` : '—'}
                    </span>
                  </div>
                  <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                    <div className="h-full bg-sky-500 rounded-full transition-all duration-1000" style={{ width: `${storageInfo?.percent ?? 0}%` }} />
                  </div>

                  {/* 2026-05-04 — operator: "my playlist should show
                      the name and how many videos or images, the size
                      of it, etc". Each row now reads:
                          PlaylistName
                          Nv · Mi · S MB · daysOfWeek · time-range
                      where Nv = video count, Mi = image count, S =
                      total bytes for the playlist. */}
                  {manifestPlaylists && manifestPlaylists.length > 0 && (
                    <div className="pt-1.5 border-t border-slate-100 space-y-1.5">
                      {manifestPlaylists.map((pl) => {
                        const days = pl.daysOfWeek ? pl.daysOfWeek.replace(/,/g, ' · ') : tSplash('everyDay');
                        const times = pl.timeStart && pl.timeEnd ? `${pl.timeStart}–${pl.timeEnd}` : tSplash('allDay');
                        const breakdown: string[] = [];
                        if (pl.videoCount) breakdown.push(tSplash('countVideos', { count: pl.videoCount }));
                        if (pl.imageCount) breakdown.push(tSplash('countImages', { count: pl.imageCount }));
                        if (pl.otherCount) breakdown.push(tSplash('countOther', { count: pl.otherCount }));
                        if (breakdown.length === 0 && !pl.isTemplate) breakdown.push(tSplash('countItems', { count: pl.itemCount }));
                        const sizeChip = pl.totalBytes > 0 ? ` · ${formatBytes(pl.totalBytes)}` : '';
                        return (
                          <div key={pl.id} className="text-[11px]">
                            <div className="font-semibold text-slate-700 truncate">{pl.name}</div>
                            <div className="text-[10px] font-mono text-slate-500 truncate">
                              {pl.isTemplate ? tSplash('template') : breakdown.join(' · ')}{sizeChip}
                              {' · '}{days} · {times}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {!cacheStatus ? (
                    <p className="text-xs text-slate-400 pt-1.5 border-t border-slate-100">{tSplash('checkingCache')}</p>
                  ) : !cacheStatus.supported ? (
                    <p className="text-xs text-slate-400 pt-1.5 border-t border-slate-100">{tSplash('swUnsupported')}</p>
                  ) : (
                    <div className="pt-1.5 border-t border-slate-100 space-y-1.5">
                      <div className="grid grid-cols-[auto_1fr] gap-x-3 items-center">
                        <span className="text-slate-500">{tSplash('playlistCached')}</span>
                        <span className="font-mono font-semibold text-slate-700 text-right">
                          {cacheStatus.playlist.count} · {formatBytes(cacheStatus.playlist.bytes)}
                        </span>
                      </div>
                      <div className="grid grid-cols-[auto_1fr] gap-x-3 items-center">
                        <span className="text-slate-500 flex items-center gap-1.5">
                          <span aria-hidden>🛡️</span> {tSplash('emergencyAssets')}
                        </span>
                        <span className={`font-mono font-semibold text-right ${cacheStatus.emergency.count > 0 ? 'text-emerald-700' : 'text-amber-700'}`}>
                          {cacheStatus.emergency.count > 0
                            ? `${cacheStatus.emergency.count} · ${formatBytes(cacheStatus.emergency.bytes)} ✓`
                            : tSplash('emergencyAssetsNone')}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Activity / services column. Same grid + shadow
                  hardening as Cache above. */}
              <div className="bg-white rounded-2xl p-5 shadow-md border border-slate-200">
                <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-3 flex items-center gap-2">
                  <Cpu className="w-3.5 h-3.5" /> {tSplash('activityTitle')}
                </div>
                <div className="space-y-2 text-xs">
                  {/* 2026-04-29 — operator: "you showed the playlist
                      name of whats loaded on one of the menus...add
                      that to the whit screen". The legacy click-
                      overlay had Playlist + Slide rows; folding them
                      onto the Activity card here. */}
                  <div className="grid grid-cols-[auto_1fr] gap-x-3 items-center">
                    <span className="text-slate-500">{tSplash('playlistLabel')}</span>
                    <span className="font-medium text-slate-700 truncate text-right">
                      {playlist?.name || tSplash('none')}
                    </span>
                  </div>
                  {sorted.length > 0 && !playbackStopped && (
                    <div className="grid grid-cols-[auto_1fr] gap-x-3 items-center">
                      <span className="text-slate-500">{tSplash('slideLabel')}</span>
                      <span className="font-mono font-semibold text-slate-700 text-right">
                        {(currentIndex % sorted.length) + 1} / {sorted.length}
                      </span>
                    </div>
                  )}
                  <div className="grid grid-cols-[auto_1fr] gap-x-3 items-center">
                    <span className="text-slate-500">{tSplash('lastSyncLabel')}</span>
                    <span className="font-medium text-slate-700 text-right">{lastSync || tSplash('never')}</span>
                  </div>
                  {/* From the last status report the server answered
                      (telemetryLastPostAtRef) — never a literal "Running"
                      (statusCopy.ts heartbeatState). */}
                  {(() => {
                    const hb = heartbeatState(telemetryLastPostAtRef.current, Date.now());
                    const tone = hb.kind === 'ok' ? 'text-emerald-700' : hb.kind === 'late' ? 'text-amber-700' : 'text-slate-500';
                    const dot = hb.kind === 'ok' ? 'bg-emerald-500' : hb.kind === 'late' ? 'bg-amber-500' : 'bg-slate-300';
                    return (
                      <div className="grid grid-cols-[auto_1fr] gap-x-3 items-center" data-edu-heartbeat={hb.kind}>
                        <span className="text-slate-500">{tSplash('heartbeatLabel')}</span>
                        <span className={`font-medium ${tone} flex items-center justify-end`}>
                          <span className={`w-1.5 h-1.5 rounded-full ${dot} mr-1.5`} />
                          {hb.kind === 'ok'
                            ? tSplash('heartbeatOk')
                            : hb.kind === 'late'
                              ? tSplash('heartbeatLate', { minutes: hb.minutes })
                              : tSplash('heartbeatWaiting')}
                        </span>
                      </div>
                    );
                  })()}
                  {/* Last OTA state — populated by the APK's OtaUpdateWorker.
                      When idle or unset, render '—'. */}
                  {otaProgress ? (
                    <div className="grid grid-cols-[auto_1fr] gap-x-3 items-center">
                      <span className="text-slate-500">OTA</span>
                      <span className="font-medium text-indigo-700 text-right">{tSplash('otaRunning')}</span>
                    </div>
                  ) : hasNativeBridge() ? (
                    // Only the APK has the update worker; a browser has none.
                    <div className="grid grid-cols-[auto_1fr] gap-x-3 items-center">
                      <span className="text-slate-500">{tSplash('updatesLabel')}</span>
                      <span className="font-medium text-slate-700 text-right">{tSplash('updatesScheduled')}</span>
                    </div>
                  ) : null}
                  {/* Web bundle build SHA — useful when verifying a fresh
                      Vercel deploy actually loaded on this kiosk. */}
                  <div className="grid grid-cols-[auto_1fr] gap-x-3 items-center">
                    <span className="text-slate-500">{tSplash('webBuild')}</span>
                    <span className="font-mono text-[10px] text-slate-600 text-right">
                      {(process.env.NEXT_PUBLIC_BUILD_SHA || '').slice(0, 7) || 'dev'}
                    </span>
                  </div>
                  {/* 2026-04-29 — visible WebView Chromium version
                      diagnostic. Operator suspects G43's runtime
                      compatibility is the root cause of broken
                      splash + non-advancing playlist; this exposes
                      the actual Chromium version + Android version
                      so we can confirm or rule out before more
                      patches. Parses out the Chrome/N.N.N.N segment
                      and the Android N segment from navigator.userAgent.
                      Falls back to the full UA string if neither
                      parses (so we still see something useful). */}
                  {(() => {
                    if (typeof navigator === 'undefined') return null;
                    const ua = navigator.userAgent || '';
                    const chromeMatch = ua.match(/Chrome\/([\d.]+)/);
                    const androidMatch = ua.match(/Android\s*([\d.]+)/);
                    const chrome = chromeMatch ? chromeMatch[1] : null;
                    const android = androidMatch ? androidMatch[1] : null;
                    return (
                      <>
                        <div className="grid grid-cols-[auto_1fr] gap-x-3 items-center">
                          <span className="text-slate-500">Chromium</span>
                          <span className={`font-mono text-[10px] text-right ${chrome && parseInt(chrome.split('.')[0], 10) < 90 ? 'text-rose-700 font-bold' : 'text-slate-600'}`}>
                            {chrome || tSplash('unknown')}
                          </span>
                        </div>
                        <div className="grid grid-cols-[auto_1fr] gap-x-3 items-center">
                          <span className="text-slate-500">Android</span>
                          <span className="font-mono text-[10px] text-slate-600 text-right">{android || tSplash('unknown')}</span>
                        </div>
                      </>
                    );
                  })()}
                </div>
              </div>
            </div>

            {/* Update Available card — operator (2026-04-27): "this is
                also the screen that should show when an upgrade is
                available and also allow me to kick it off, and also
                show the complete status of the upgrade whether i
                trigger it from here or if i push it... feedback
                should be from this screen."
                Uses the APK's reported update status even when a private
                field build is ahead of the public stable release. Otherwise
                compares ?v= to that release. The Install button calls
                EduCmsNative.checkForUpdates() — same path as the
                dashboard's Push button. */}
            {(() => {
              // Hydration guard (see bootMounted): identical server/first-
              // client render; the ?v= read fills in a frame later.
              const apkV = bootMounted ? new URLSearchParams(window.location.search).get('v') : null;
              // Native heartbeat checks can reach NEEDS_TAP without a web
              // push ever setting otaProgress. The pending update belongs to
              // that native attempt, regardless of public stable's version.
              // Successful historical checks are sticky; do not reopen them.
              const reportedState = serverOtaState?.state;
              // 2026-12-04 — a stored report that names a build this screen
              // already runs or has passed (a held/failed push of an older
              // field build outliving a clean install) is a leftover, not an
              // update: it must not raise the card. A live push the operator
              // started from here (otaProgress) is never second-guessed.
              const staleReport = !otaProgress && isStaleOtaMessage(serverOtaState?.message, apkV);
              const hasReportedUpdate = !staleReport && !!reportedState && (
                ['CHECKING', 'DOWNLOADING', 'VERIFYING', 'INSTALLING', 'NEEDS_TAP', 'ERROR'].includes(reportedState) ||
                /^FAILED_[A-Z0-9_]+$/.test(reportedState)
              );
              if (!otaProgress && !hasReportedUpdate && (!apkV || !latestApkVersion)) {
                return null;
              }
              // Simple semver-ish compare. If kiosk is at or past
              // latest, no card. Inflight push (otaProgress is set)
              // takes the card over so we don't show "install" while
              // an install is already running.
              const norm = (v: string) => v.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
              // Defensive null fallbacks — when otaProgress is set we
              // may have entered the IIFE before latestApkVersion
              // loaded; the in-progress branch below doesn't need
              // these but the fallthrough still calls norm().
              const a = norm(apkV || '0.0.0');
              const b = norm(latestApkVersion || '0.0.0');
              let isBehind = false;
              const len = Math.max(a.length, b.length);
              for (let i = 0; i < len; i++) {
                const x = a[i] ?? 0;
                const y = b[i] ?? 0;
                if (x < y) { isBehind = true; break; }
                if (x > y) break;
              }
              if (otaProgress || hasReportedUpdate) {
                // 2026-04-29 — REAL stage from server-reported
                // serverOtaState when present, else fall back to
                // elapsed-time estimates. Operator pushed update
                // from dashboard → "i want full feedback on the
                // white screen for that". The OtaUpdateWorker on
                // the APK POSTs CHECKING → DOWNLOADING (with %)
                // → VERIFYING → INSTALLING → INSTALLED at each
                // phase; we surface those exactly.
                // The previous check's answer (same `at` as when this attempt
                // began) is not this attempt's stage — fall back to the
                // elapsed-time estimate until the worker reports.
                const staleAnswer =
                  !!otaProgress && !!serverOtaState &&
                  otaBaselineAtRef.current !== undefined &&
                  (serverOtaState.at ?? null) === otaBaselineAtRef.current;
                const realState = staleAnswer ? undefined : serverOtaState?.state;
                const realProgress = staleAnswer ? undefined : serverOtaState?.progress;
                const realMsg = staleAnswer ? undefined : serverOtaState?.message;
                let stage: { emoji: string; label: string; pct?: number };
                if (realState) {
                  // 1.1.46 — the build actually being installed, not the stable release.
                  const targetV = otaTargetVersion(realMsg, latestApkVersion, apkV);
                  const verLabel = targetV ? ` v${targetV}` : '';
                  switch (realState) {
                    case 'CHECKING':
                      stage = { emoji: '📡', label: tSplash('otaChecking', { ver: verLabel }) };
                      break;
                    case 'DOWNLOADING':
                      stage = {
                        emoji: '⬇️',
                        label: typeof realProgress === 'number'
                          ? tSplash('otaDownloadingPct', { ver: verLabel, pct: realProgress })
                          : tSplash('otaDownloadingVer', { ver: verLabel }),
                        pct: typeof realProgress === 'number' ? realProgress : undefined,
                      };
                      break;
                    case 'VERIFYING':
                      stage = { emoji: '🔍', label: tSplash('otaVerifying') };
                      break;
                    case 'INSTALLING':
                      stage = { emoji: '⚙️', label: tSplash('otaInstallingTap') };
                      break;
                    case 'INSTALLED':
                      stage = { emoji: '✅', label: tSplash('otaInstalled', { ver: verLabel }) };
                      break;
                    // 2026-08-14 — terminal state of a healthy check. The APK
                    // used to return silently here, so a pushed-but-already-
                    // current kiosk sat on "Checking for update…" until the
                    // 8-min auto-clear. Say what actually happened instead.
                    case 'UP_TO_DATE':
                      stage = { emoji: '✅', label: realMsg || tSplash('otaUpToDate') };
                      break;
                    case 'ERROR':
                      stage = { emoji: '⚠️', label: realMsg || tSplash('otaFailedRetry') };
                      break;
                    // 2026-10-17 — Android on this screen is waiting for a
                    // person to tap Install (Android 11 and below). The player
                    // keeps the downloaded update and will not raise the
                    // prompt again on its own: say so, and offer the button
                    // that raises it for the person standing here.
                    case 'NEEDS_TAP':
                      // The Back menu's button reads "Install v1.1.54" ("Install now"
                      // when no build is named — see the button below). Remote first:
                      // most panels are wall-mounted with no touch screen.
                      stage = { emoji: '👆', label: tSplash('otaNeedsTap', { ver: verLabel, button: targetV ? tSplash('installV', { v: targetV }) : tSplash('installNow') }) };
                      break;
                    default:
                      stage = /^FAILED_[A-Z0-9_]+$/.test(realState)
                        // A terminal install failure (FAILED_<CODE>), named.
                        ? { emoji: '⚠️', label: realMsg || tSplash('otaInstallFailed', { code: realState.slice(7) }) }
                        : { emoji: '📡', label: tSplash('otaInProgressState', { state: realState }) };
                  }
                } else if (otaProgress) {
                  // 2026-05-04 — operator: "says downloading on the
                  // main splash screen but stays at 0% and then flips
                  // to installing". Cause: the elapsed-time fallback
                  // here was making up stage labels based on stopwatch
                  // alone, regardless of what the kiosk was actually
                  // doing. Showed "Downloading" at t=15s even if the
                  // download hadn't started yet.
                  // Fixed: ONLY show stages when the kiosk has reported
                  // a real state via the heartbeat. Until then, just
                  // say "Waiting for kiosk to report status" with the
                  // elapsed time. After 5 min with no real state,
                  // surface a timeout label.
                  const elapsed = Date.now() - otaProgress.startedAt;
                  const elapsedSecs = Math.floor(elapsed / 1000);
                  const elapsedHuman = elapsedSecs < 60
                    ? tSplash('agoSeconds', { s: elapsedSecs })
                    : tSplash('agoMinutes', { m: Math.floor(elapsedSecs / 60), s: elapsedSecs % 60 });
                  stage = elapsed < 300_000
                    ? { emoji: '⏳', label: tSplash('otaSignalSent', { ago: elapsedHuman }) }
                    : { emoji: '⏱', label: tSplash('otaNoResponseSideload') };
                } else {
                  return null;
                }
                const isNeedsTap = realState === 'NEEDS_TAP';
                const isFailed = !!realState && /^FAILED_[A-Z0-9_]+$/.test(realState);
                const isError = realState === 'ERROR' || isFailed || isNeedsTap;
                const isDone = realState === 'INSTALLED';
                // UP_TO_DATE is terminal too — "in progress" over a
                // "nothing to install" sublabel read as a hang (2026-08-25).
                const isCurrent = realState === 'UP_TO_DATE';
                const bg = isError ? 'bg-amber-50 border-amber-200' :
                           (isDone || isCurrent) ? 'bg-emerald-50 border-emerald-200' :
                                     'bg-indigo-50 border-indigo-200';
                const titleColor = isError ? 'text-amber-900' :
                                   (isDone || isCurrent) ? 'text-emerald-900' :
                                             'text-indigo-900';
                const subColor   = isError ? 'text-amber-700' :
                                   (isDone || isCurrent) ? 'text-emerald-700' :
                                             'text-indigo-700';
                // 2026-05-06 — operator: "i set the manager to that
                // permission manually and it still doesnt work".
                //
                // Tracing: this banner's "Manager update blocked"
                // error comes from ManagerSelfUpdateWorker (Manager
                // updating ITSELF). The permission-missing error is
                // for MANAGER's REQUEST_INSTALL_PACKAGES — Manager
                // can't prompt the user itself (no MainActivity), so
                // it relies on this dashboard banner + the
                // openSettingsForManager bridge to deep-link the
                // operator to Settings → Apps → Manager.
                //
                // Why "i set it manually and it still doesnt work":
                //   (a) The bridge previously hardcoded
                //       com.educms.manager — the user has the .debug
                //       variant installed (com.educms.manager.debug),
                //       so the deep-link sent them to a phantom app
                //       entry. Fix shipped in MainActivity.kt:
                //       probe PackageManager and target whichever
                //       Manager variant is actually installed.
                //   (b) Worker reported "blocked" at start of every
                //       run REGARDLESS of whether an update existed.
                //       Granting the permission worked, but the next
                //       worker run found no update available, exited
                //       early, never posted a fresh state — the stale
                //       ERROR banner stayed forever. Fix: worker now
                //       posts INSTALLED on every up-to-date run, so
                //       the banner clears on the next periodic tick.
                const errMsg = stage.label || '';
                const isPermissionError = isError && /permission|install unknown apps|unknown apps/i.test(errMsg);
                return (
                  <div className={`w-full max-w-3xl mb-8 rounded-2xl border p-5 ${bg}`} style={{ maxWidth: 'calc(768px * var(--splash-k, 1))' }}>
                    <div className="flex items-center gap-4">
                      <span className="text-4xl shrink-0">{stage.emoji}</span>
                      <div className="flex-1 min-w-0">
                        <div className={`text-base font-bold ${titleColor}`}>
                          {isDone ? tSplash('otaHeadDone') : isCurrent ? tSplash('otaHeadCurrent') : isNeedsTap ? tSplash('otaHeadNeedsTap') : isError ? tSplash('otaHeadIssue') : tSplash('otaInProgress')}
                        </div>
                        <div className={`text-sm mt-0.5 ${subColor}`}>{stage.label}</div>
                      </div>
                      {(isNeedsTap || isFailed) && (
                        <button
                          type="button"
                          // 1.1.46 (owner) — the waiting update's button is where
                          // the remote lands when the Back menu opens.
                          autoFocus
                          data-ota-install="1"
                          onClick={(e) => {
                            e.stopPropagation();
                            // A person is standing here: this raises Android's
                            // Install prompt for the update the player kept
                            // (the player never retries these on a timer).
                            handleInstallUpdate();
                          }}
                          className="shrink-0 ml-3 px-5 py-2.5 bg-amber-600 hover:bg-amber-700 text-white text-sm font-bold rounded-xl transition-all shadow-sm z-20 relative"
                        >
                          {(() => { const v = otaTargetVersion(realMsg, latestApkVersion, apkV); return v ? tSplash('installV', { v }) : tSplash('installNow'); })()}
                        </button>
                      )}
                      {isPermissionError && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            // AND-002 — fire-and-forget; true means a
                            // transport took it, false means no APK and
                            // we fall through to the intent: URL below.
                            //
                            // NOTE: this button is a NON-device-owner
                            // affordance (it grants Manager "install
                            // unknown apps", which a device owner never
                            // needs). We only ever enter lock task mode
                            // WHEN Manager is device owner, so the OS
                            // refusing to launch Settings from a locked
                            // task cannot strand this path in practice.
                            // See LockTaskController's header.
                            if (nativeFire('openSettingsForManager')) return;
                            // Fallback: Android intent URI for
                            // Settings → Apps → Manager → Install
                            // unknown apps. Tries production first,
                            // then debug. Most Android WebViews honor
                            // `intent:` URLs; if not, operator
                            // follows the manual instructions below.
                            try {
                              const tryHref = (pkg: string) => {
                                window.location.href =
                                  `intent:#Intent;action=android.settings.MANAGE_UNKNOWN_APP_SOURCES;launchFlags=0x10000000;data=package:${pkg};end`;
                              };
                              tryHref('com.educms.manager');
                              setTimeout(() => tryHref('com.educms.manager.debug'), 400);
                            } catch { /* no-op */ }
                          }}
                          className="shrink-0 px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold rounded-xl transition-all shadow-sm"
                        >
                          {tSplash('grantManager')}
                        </button>
                      )}
                    </div>
                    {/* Progress bar — only shown when we have a real % */}
                    {typeof stage.pct === 'number' && (
                      <div className="mt-3 h-2 rounded-full bg-indigo-100 overflow-hidden">
                        <div
                          className="h-full bg-indigo-500 rounded-full transition-all duration-300"
                          style={{ width: `${Math.min(100, Math.max(0, stage.pct))}%` }}
                        />
                      </div>
                    )}
                    {isPermissionError && (
                      <div className="mt-3 text-xs text-amber-700 leading-relaxed">
                        <strong>If your kiosk shows v1.0.15-debug or earlier Manager:</strong> the "Grant Manager permission" button on Player v1.0.50 and earlier deep-links to the wrong package on debug builds. Fix manually: Settings → Apps → tap <strong>VenueOS Manager</strong> (the one with the “.debug” suffix if there are two) → <strong>Install unknown apps</strong> → <strong>Allow</strong> → tap <strong>Resume</strong> back on this screen. After Player v1.0.51 the button targets the right variant automatically.
                      </div>
                    )}
                  </div>
                );
              }
              if (!isBehind) return null;
              return (
                <div className="edu-paired-ota w-full max-w-3xl mb-8 rounded-2xl bg-amber-50 border border-amber-200 p-5 flex items-center gap-4" style={{ maxWidth: 'calc(768px * var(--splash-k, 1))' }}>
                  <span className="text-4xl shrink-0">⬆️</span>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-bold text-amber-900">{tSplash('updateAvailable')}</div>
                    <div className="text-xs text-amber-700 mt-0.5">
                      {tSplash.rich('updateReady', {
                        target: otaTargetVersion(serverOtaState?.message, latestApkVersion, apkV) ?? '',
                        current: apkV ?? '',
                        v: (chunks) => <span className="font-mono font-bold">{chunks}</span>,
                        cur: (chunks) => <span className="font-mono">{chunks}</span>,
                      })}
                      {/* 2026-10-17 — this screen already said Android needs a
                          person to confirm; the update will not install on its own. */}
                      {serverOtaState?.state === 'NEEDS_TAP' && ` ${tSplash('updateNeedsTap')}`}
                    </div>
                  </div>
                  <button
                    onClick={async (e) => {
                      e.stopPropagation();
                      // Mirror the dashboard's Push flow on-device:
                      // 1) Show progress overlay so operator sees stages.
                      // 2) Call native bridge to trigger OTA worker.
                      // AND-002 — sync probe so the overlay copy is right
                      // on this tick; the call itself is fire-and-forget.
                      const bridgeAvailable = nativeHas('checkForUpdates');
                      otaBaselineAtRef.current = serverOtaAtRef.current;
                      setOtaProgress({ startedAt: Date.now(), bridgeAvailable });
                      if (bridgeAvailable) {
                        // 2026-08-25 — the operator is standing at the
                        // panel pressing this. See fireUserUpdateCheck.
                        fireUserUpdateCheck();
                      }
                    }}
                    className="shrink-0 px-5 py-2.5 bg-amber-600 hover:bg-amber-700 text-white text-sm font-bold rounded-xl transition-all shadow-sm flex items-center gap-2 focus:scale-95 z-20 relative"
                  >
                    <Download className="w-4 h-4" /> {tSplash('installNow')}
                  </button>
                </div>
              );
            })()}

            {/* 2026-05-04 — playlist-list block REMOVED.
                Operator: "just put the playlist name and all the
                details about it right above the emergency info in
                the cache section". Playlists now render as rows
                inside the Cache card (above the Emergency assets
                row) so they don't take a separate full-width section
                that overflowed the splash on tall portrait kiosks. */}

            </div>
            {/* /SCROLL-BODY end — anything below is the sticky footer
                that NEVER moves regardless of how much content is in
                the middle. */}

            {/* STICKY FOOTER — Action buttons. flex-shrink-0 + mt-6
                guarantees they're always visible at the bottom of the
                splash card, no matter how tall the playlist list grows.
                When paused, Resume is the primary action (emerald) and
                Unpair is demoted to a small text link below. When idle
                (waiting or just paired), Auto-Play is the primary
                action and Unpair sits in the row. */}
            {/* Margin fallback for Chromium 83 / Taurus — `gap` on flex
                containers is Chrome 84+, so a button row that used Tailwind
                `gap-3` rendered with zero spacing. Operator photo
                (2026-05-13) showed "Unpair Sync now Exit Auto-Play" all
                jammed together. Per-button horizontal margin reproduces
                14px between adjacent buttons regardless of gap support. */}
            <style suppressHydrationWarning>{`
              .edu-action-row > button,
              .edu-action-row > * > button {
                margin: calc(4px * var(--splash-k, 1)) calc(7px * var(--splash-k, 1)) !important;
              }
              /* 2026-05-20 — visible remote/D-pad focus indicator.
                 Operator: "when I highlight Resume I get no indicator —
                 the highlight must be hidden behind the bold purple
                 image." Root cause: the per-button focus:ring is a
                 box-shadow at z-20 that the splash's branded (purple)
                 art stacks over, AND the sibling Sync/Exit buttons had
                 no ring at all. Fix every action button at once with a
                 bright OUTLINE (renders outside the box, never clipped by
                 overflow, unlike box-shadow) + a high z-index so the
                 focused button always paints above the splash art.
                 Amber #fde047 is high-contrast on purple, dark navy,
                 emerald, and white alike. outline / outline-offset /
                 z-index are all pre-Chromium-83 CSS (Taurus-safe). */
              .edu-action-row > button:focus,
              .edu-action-row > button:focus-visible,
              .edu-action-row > * > button:focus,
              .edu-action-row > * > button:focus-visible {
                outline: calc(3px * var(--splash-k, 1)) solid #fde047 !important;
                outline-offset: calc(3px * var(--splash-k, 1)) !important;
                position: relative !important;
                z-index: 60 !important;
              }
              /* 2026-10-26 — the Back menu's "Unpair device" link sits BELOW
                 the action row, so the row's outline never reached it: the
                 remote could land on it with nothing on the glass changing
                 (the owner's accidental Unpair, Goodview 24"). Same amber
                 outline, plus the text turns red so the destructive control
                 reads as selected from across the room. (Scoped by the card
                 so it ties the LED dark palette's text rule, and wins by
                 coming later.) */
              .edu-paired-view .edu-unpair-link:focus,
              .edu-paired-view .edu-unpair-link:focus-visible {
                outline: calc(3px * var(--splash-k, 1)) solid #fde047 !important;
                outline-offset: calc(3px * var(--splash-k, 1)) !important;
                color: #dc2626 !important;
                position: relative !important;
                z-index: 60 !important;
              }
            `}</style>
            <div
              className="edu-action-row flex flex-wrap items-center justify-center gap-3 flex-shrink-0 mt-6 w-full"
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 'calc(14px * var(--splash-k, 1))',
                marginTop: 'calc(24px * var(--splash-k, 1))',
                width: '100%',
                flexShrink: 0,
              }}
            >
              {playbackStopped ? (
                <>
                  <button
                    // 2026-05-04 — autoFocus on Resume so a kiosk
                    // remote's OK / Enter key triggers it without
                    // any tab navigation. Operator: "i cant hit
                    // back, i cant hit play". Resume is now the
                    // default action; press Enter on the remote to
                    // resume, or press Back to also resume (toggle
                    // behavior wired in the keydown listener above).
                    autoFocus={serverOtaState?.state !== 'NEEDS_TAP' && !serverOtaState?.state?.startsWith('FAILED_')}
                    onClick={(e) => {
                      e.stopPropagation();
                      // 2026-05-06 — operator: "i set the manager
                      // to that permission manually and it still
                      // doesnt work and i still get the error". The
                      // pre-fix flow left the stale ERROR banner
                      // forever even after permission was granted —
                      // worker only re-ran on its 6h schedule. Fire
                      // a one-shot OTA recheck on Resume so the
                      // banner clears the moment the user comes back
                      // from Settings.
                      // AND-002 — fire-and-forget; never throws, so
                      // Resume always resumes.
                      nativeFire('checkForUpdates');
                      setPlaybackStopped(false);
                      setExitUnavailable(false);
                    }}
                    className="px-7 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold rounded-2xl transition-all shadow-[0_8px_20px_rgb(16,185,129,0.3)] hover:shadow-[0_8px_25px_rgb(16,185,129,0.4)] hover:-translate-y-0.5 flex items-center gap-2 focus:scale-95 z-20 relative focus:ring-4 focus:ring-emerald-300 focus:outline-none"
                  >
                    <Play className="w-4 h-4 fill-current" /> {tSplash('resume')}
                  </button>
                  <button
                    onClick={(e) => { e.stopPropagation(); handleSyncWithFeedback(); }}
                    disabled={syncFeedback === 'syncing'}
                    className="px-5 py-2.5 bg-white border border-slate-200 hover:border-slate-300 hover:bg-slate-50 disabled:opacity-60 text-slate-700 text-sm font-bold rounded-2xl transition-all shadow-sm flex items-center gap-2 focus:scale-95 z-20 relative"
                    title={tSplash('syncTitle')}
                  >
                    {syncFeedback === 'syncing'
                      ? <><Loader2 className="w-4 h-4 text-indigo-500 animate-spin" /> {tSplash('syncing')}</>
                      : syncFeedback === 'done'
                        ? <><CheckCircle2 className="w-4 h-4 text-emerald-500" /> {tSplash('synced')}</>
                        : syncFeedback === 'err'
                          ? <><AlertTriangle className="w-4 h-4 text-amber-500" /> {tSplash('syncFailed')}</>
                          : <><RefreshCw className="w-4 h-4 text-slate-400" /> {tSplash('syncNow')}</>}
                  </button>
                  {/* 2026-10-26 (owner: "remove the resize LED button unless its an LED
                      screen"): LED controllers only, plus any screen that already has an
                      LED canvas size in force, so a size set by mistake can be undone. */}
                  {offersLedResize({
                    hardwareModel: manifestHardwareModel,
                    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
                    canvasOverrideActive: canvasOverride.w != null || canvasOverride.h != null,
                  }) && (
                    <button
                      // 2026-10-11 — moved here from the deleted "Screen
                      // information" card (owner decision: the card is gone;
                      // the Back menu is the one operator surface). Opens the
                      // on-screen LED canvas editor (canvasW/canvasH override
                      // for Taurus-class controllers whose frame buffer is
                      // larger than the LED). Remote-operable: the action-row
                      // outline is the visible focus; Back inside the editor
                      // returns here (onShowStop), and so does Cancel.
                      ref={resizeLedButtonRef}
                      data-edu-resize-led
                      onClick={(e) => { e.stopPropagation(); setShowCanvasEditor(true); }}
                      className="px-5 py-2.5 bg-white border border-slate-200 hover:border-slate-300 hover:bg-slate-50 text-slate-700 text-sm font-bold rounded-2xl transition-all shadow-sm flex items-center gap-2 focus:scale-95 z-20 relative"
                      title={tSplash('resizeLedTitle')}
                    >
                      <Monitor className="w-4 h-4 text-slate-400" /> {tSplash('resizeLed')}
                    </button>
                  )}
                  {bootMounted && isAndroidWebView() && nativeHas('openSetupChecklist') && (
                    <button
                      // 2026-11-01 (APK 1.1.59) — "Finish screen setup": the
                      // one-time permission list. The APK never asks for a
                      // permission mid-use any more, so this is the on-glass
                      // way back to anything still missing (the dashboard's
                      // "Open setup on this panel" is the other). Existing
                      // bridge method (≥ 1.1.6), fire-and-forget; the APK
                      // refuses it over an alert and logs why.
                      data-edu-finish-setup=""
                      onClick={(e) => { e.stopPropagation(); nativeFire('openSetupChecklist'); }}
                      className="px-5 py-2.5 bg-white border border-slate-200 hover:border-slate-300 hover:bg-slate-50 text-slate-700 text-sm font-bold rounded-2xl transition-all shadow-sm flex items-center gap-2 focus:scale-95 z-20 relative"
                    >
                      <Settings className="w-4 h-4 text-slate-400" /> {tSplash('finishSetup')}
                    </button>
                  )}
                  {bootMounted && isAndroidWebView() && nativeHas('openNetworkScreen') && (
                    <button
                      // 2026-10-23 (APK ≥ 1.1.53) — VenueOS's own on-screen
                      // Network screen (Wi-Fi + Ethernet), above this menu;
                      // Back there returns here. The APK refuses it over an
                      // alert. Hidden on an APK that does not prove the method.
                      onClick={(e) => { e.stopPropagation(); nativeFire('openNetworkScreen'); }}
                      className="px-5 py-2.5 bg-white border border-slate-200 hover:border-slate-300 hover:bg-slate-50 text-slate-700 text-sm font-bold rounded-2xl transition-all shadow-sm flex items-center gap-2 focus:scale-95 z-20 relative"
                    >
                      <Network className="w-4 h-4 text-slate-400" /> {tSplash('network')}
                    </button>
                  )}
                  {bootMounted && isAndroidWebView() && nativeHas('importFromUsb') && (
                    <button
                      // 2026-10-26 (APK ≥ 1.1.55, M43 on site) — read the USB
                      // drive now; the APK's USB card says what it found and
                      // owns the remote until Back. A successful import closes
                      // this menu so the playlist plays. Hidden on an APK that
                      // does not prove the method.
                      data-edu-import-usb=""
                      onClick={(e) => { e.stopPropagation(); importFromUsb(); }}
                      className="px-5 py-2.5 bg-white border border-slate-200 hover:border-slate-300 hover:bg-slate-50 text-slate-700 text-sm font-bold rounded-2xl transition-all shadow-sm flex items-center gap-2 focus:scale-95 z-20 relative"
                    >
                      <Usb className="w-4 h-4 text-slate-400" /> {tPlayerMenu('importFromUsb')}
                    </button>
                  )}
                  <button
                    onClick={(e) => { e.stopPropagation(); handleExitApp(); }}
                    disabled={exitUnavailable}
                    className="px-5 py-2.5 bg-white border border-slate-200 hover:border-slate-300 hover:bg-slate-50 text-slate-700 disabled:opacity-50 disabled:cursor-not-allowed text-sm font-bold rounded-2xl transition-all shadow-sm flex items-center gap-2 focus:scale-95 z-20 relative"
                  >
                    <LogOut className="w-4 h-4 text-slate-400" />
                    {exitUnavailable ? tSplash('exitUnavailable') : tSplash('exitToLauncher')}
                  </button>
                </>
              ) : (
                <>
                  <button
                    // 2026-10-26 — asks the player's own remote question (parked
                    // on "Keep paired"), never the dashboard dialog. No
                    // focus:scale-95: a focused control must grow louder, not
                    // shrink; the action-row amber outline is its highlight.
                    data-edu-unpair=""
                    onClick={(e) => { e.stopPropagation(); openRemoteDialog('unpair', e.currentTarget); }}
                    className="px-5 py-2.5 bg-white border border-slate-200 hover:border-red-100 hover:bg-red-50 text-slate-700 hover:text-red-600 text-sm font-bold rounded-2xl transition-all shadow-sm flex items-center gap-2 z-20 relative group"
                  >
                    <Power className="w-4 h-4 text-slate-400 group-hover:text-red-500" /> {tSplash('unpair')}
                  </button>
                  <button
                    onClick={(e) => { e.stopPropagation(); handleSyncWithFeedback(); }}
                    disabled={syncFeedback === 'syncing'}
                    className="px-5 py-2.5 bg-white border border-slate-200 hover:border-slate-300 hover:bg-slate-50 disabled:opacity-60 text-slate-700 text-sm font-bold rounded-2xl transition-all shadow-sm flex items-center gap-2 focus:scale-95 z-20 relative"
                    title={tSplash('syncTitle')}
                  >
                    {syncFeedback === 'syncing'
                      ? <><Loader2 className="w-4 h-4 text-indigo-500 animate-spin" /> {tSplash('syncing')}</>
                      : syncFeedback === 'done'
                        ? <><CheckCircle2 className="w-4 h-4 text-emerald-500" /> {tSplash('synced')}</>
                        : syncFeedback === 'err'
                          ? <><AlertTriangle className="w-4 h-4 text-amber-500" /> {tSplash('syncFailed')}</>
                          : <><RefreshCw className="w-4 h-4 text-slate-400" /> {tSplash('syncNow')}</>}
                  </button>
                  <button onClick={(e) => { e.stopPropagation(); handleExitApp(); }} className="px-5 py-2.5 bg-white border border-slate-200 hover:border-slate-300 hover:bg-slate-50 text-slate-700 text-sm font-bold rounded-2xl transition-all shadow-sm flex items-center gap-2 focus:scale-95 z-20 relative">
                    <LogOut className="w-4 h-4 text-slate-400" /> {tSplash('exit')}
                  </button>
                  <button
                    // 2026-08-24 — autoFocus on the IDLE-state primary action,
                    // mirroring what the paused branch above has had since
                    // 2026-05-04.
                    //
                    // THE BUG THIS FIXES. Only `Resume` (the PAUSED branch)
                    // ever got autoFocus. In the idle / just-paired state —
                    // which is where a screen sits for its entire first
                    // install, before any schedule exists — nothing claimed
                    // focus at all. So a remote's first D-pad press landed
                    // wherever the DOM happened to start, which is the
                    // `overflow-y-auto` info column ABOVE this footer, and the
                    // operator had to scroll the whole info block before
                    // reaching any action. Operator, on two freshly-installed
                    // screens: "i get stuck in the info block and cant
                    // navigate to the actual buttons anymore to trigger a
                    // refresh or go back... both seem like they should start
                    // on the button".
                    //
                    // On a panel where the info column overflows far enough,
                    // it is not merely tedious, it is a DEAD END — the footer
                    // is flex-shrink-0 OUTSIDE the scroller, so D-pad
                    // navigation inside a tall scroll region can fail to ever
                    // hand focus onward. That is why the same build behaved
                    // differently on two screens: the one whose layout was
                    // squeezed (a portrait panel being forced landscape) could
                    // not get out, while the taller one merely had to scroll.
                    //
                    // Safe against the sibling autoFocus above: the two live
                    // in opposite arms of the `playbackStopped ?` ternary, so
                    // exactly one is ever mounted.
                    autoFocus
                    // 2026-10-26 — the player's own one-answer notice (OK or
                    // Back closes it, the remote comes back here), not the
                    // dashboard's appAlert the remote could not dismiss.
                    data-edu-autoplay=""
                    onClick={(e) => { e.stopPropagation(); openRemoteDialog('nothing-to-play', e.currentTarget); }}
                    className="px-7 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-bold rounded-2xl transition-all shadow-[0_8px_20px_rgb(99,102,241,0.3)] hover:shadow-[0_8px_25px_rgb(99,102,241,0.4)] hover:-translate-y-0.5 flex items-center gap-2 z-20 relative">
                    <Play className="w-4 h-4 fill-current" /> {tSplash('autoPlay')}
                  </button>
                </>
              )}
            </div>
            {playbackStopped && (
              <button
                // 2026-10-26 (Goodview 24", on site) — this is the control the
                // owner pressed by accident: below the action row, so it had
                // no visible focus (`.edu-unpair-link` now has the amber
                // outline), and it opened the dashboard dialog the remote
                // could not reach. It now asks the player's own question,
                // parked on "Keep paired".
                data-edu-unpair=""
                onClick={(e) => { e.stopPropagation(); openRemoteDialog('unpair', e.currentTarget); }}
                className="edu-unpair-link mt-3 text-xs font-medium text-slate-500 hover:text-red-600 transition-colors px-3 py-1"
              >
                Unpair device
              </button>
            )}
          </div>
          {/* The player's question dialog. A CHILD of this card on purpose —
              never a portal — so it cannot be drawn anywhere the card is not;
              unmounting with the card closes it ("surface-closed"). Hidden in
              the same commit an alert arrives, and when the surface that
              asked (Back menu vs idle card) is no longer the one showing. */}
          {remoteDialog.open && !remoteDialogBlockedByAlert && remoteSurfaceStillUp(remoteDialog, playbackStopped) ? (
            <RemoteDialog
              name={remoteDialog.kind}
              {...(remoteDialog.kind === 'unpair'
                // 2026-12-05 — the unpair question in the screen's language,
                // and it says plainly that alerts stop.
                ? {
                    ...REMOTE_DIALOG_COPY.unpair,
                    title: tPlayerMenu('unpairConfirm.title'),
                    body: tPlayerMenu('unpairConfirm.body'),
                    safeLabel: tPlayerMenu('unpairConfirm.keep'),
                    dangerLabel: tPlayerMenu('unpairConfirm.unpair'),
                    hint: tPlayerMenu('unpairConfirm.hint'),
                  }
                : remoteDialog.kind === 'unpair-blocked'
                  ? {
                      ...REMOTE_DIALOG_COPY['unpair-blocked'],
                      title: tPlayerMenu('unpairBlocked.title'),
                      body: tPlayerMenu(unpairBlockedReason === 'unreachable' ? 'unpairBlocked.unreachable' : 'unpairBlocked.notSet'),
                      safeLabel: tPlayerMenu('unpairBlocked.ok'),
                      hint: tPlayerMenu('unpairBlocked.hint'),
                    }
                  : remoteDialog.kind === 'nothing-to-play'
                    ? {
                        ...REMOTE_DIALOG_COPY['nothing-to-play'],
                        title: tPlayerMenu('nothingToPlay.title'),
                        body: tPlayerMenu('nothingToPlay.body'),
                        safeLabel: tPlayerMenu('nothingToPlay.ok'),
                        hint: tPlayerMenu('nothingToPlay.hint'),
                      }
                    : REMOTE_DIALOG_COPY[remoteDialog.kind])}
              focus={remoteDialog.focus}
              onEvent={dispatchRemoteDialog}
            />
          ) : null}
          {/* 2026-11-09 — the screen-PIN keypad (unpairPin.ts), same rules. */}
          {pinPad.open && !remoteDialogBlockedByAlert ? (
            <UnpairPinPad
              state={pinPad}
              onEvent={dispatchPinPad}
              copy={{
                title: tPlayerMenu('unpairPin.title'),
                body: tPlayerMenu('unpairPin.body'),
                hint: tPlayerMenu('unpairPin.hint'),
                deleteLabel: tPlayerMenu('unpairPin.delete'),
                okLabel: tPlayerMenu('unpairPin.ok'),
                wrong: tPlayerMenu('unpairPin.wrong'),
                locked: tPlayerMenu('unpairPin.locked'),
                unreachable: tPlayerMenu('unpairPin.unreachable'),
                required: tPlayerMenu('unpairPin.required'),
                checking: tPlayerMenu('unpairPin.checking'),
              }}
            />
          ) : null}
        </div>
      )}

      {/* Slide level restriction overlay logic goes here if desired, but UI logic removes the bottom progress bar. */}

      {/* Preview mode chip — always visible so the browser preview tab is
          unmistakably distinct from the real kiosk. */}
      {isPreviewMode() && (
        <div className="absolute top-3 right-3 z-50 flex items-center gap-1.5 px-3 py-1.5 bg-amber-500/90 backdrop-blur-sm text-white text-xs font-black uppercase tracking-wider rounded-full shadow-lg pointer-events-none select-none">
          <Monitor className="w-3.5 h-3.5" />
          Preview Mode
        </div>
      )}

      {/* Frame-locked sync diagnostics HUD — opt-in via ?synchud=1. Film
          two screens side-by-side: the sweep bar + second flash make skew
          directly visible. */}
      {syncHudOn && (
        <SyncHud
          clockRef={syncClockRef}
          posRef={syncPosRef}
          activeRef={syncActiveRef}
          cfgRef={syncConfigRef}
          statsRef={syncStatsRef}
        />
      )}

      {/* Tier-3 camera calibration — remotely-armed synced flash pattern.
          Auto-expires; never shown during an emergency. */}
      {calFlashUntil !== null && !activeEmergency && (
        <CalibrationFlashOverlay
          clockRef={syncClockRef}
          cfgRef={syncConfigRef}
          coarseOffsetRef={serverClockOffsetRef}
        />
      )}


      <style jsx>{`
        @keyframes shrink { from { width: 100%; } to { width: 0%; } }
      `}</style>
      {otaOverlay}
      {/* 2026-09-01 — the update prompt reaches MEDIA playlists too (see
          updatePromptNode's header: it was template-branch-only). */}
      {updatePromptNode}
      {connectivityToast}
      {unsignedWsBanner}
        {/* Main return: the diagnostics card (paused / connecting / no content /
            all-assets-failed) IS the operator surface; live playback is not. */}
        {renderRepairRequiredChip(!(currentItem && !playbackStopped && !allAssetsFailed))}
      {canvasEditor}
      {softBlankOverlay}
      {emergencyFallback}
      {/* Back-key discoverability on the post-pair "Connecting" hero — the
          escape surface itself is the playbackStopped branch above (its
          ternary now beats phase === 'connecting'; 2026-08-30 field fix). */}
      {phase === 'connecting' ? remoteBackHint : null}
      {/* Phase D1.5 — touch builder overlay layer. Renders ABOVE
          all playback chrome but BELOW the emergency override (which
          sits in its own z-index above everything for life-safety
          reasons). Three modes:
            - iframe: visitor tapped an Open URL action with overlay mode
            - video:  visitor tapped Play Video — auto-returns on end
            - asset:  visitor tapped Show Overlay — image/video modal
          Tap-outside dismisses; existing idle-reset also clears.
          Renders nothing when touchOverlay is null. */}
      <TouchOverlay
        overlay={touchOverlay}
        muted={touchMuted}
        onClose={() => setTouchOverlay(null)}
        onSoundToggle={() => setTouchMuted((m) => !m)}
      />
      {/* Phase D1.5 — touch-navigated template overlay. When a
          visitor taps a goto-template action we render the target
          template full-screen with a back chip. Idle-reset returns
          to the home template. Renders nothing when no nav active. */}
      {touchNavigatedTemplate && (
        <TouchNavOverlay
          template={touchNavigatedTemplate}
          defaultTimeZone={screenTimeZone}
          brandPalette={brandPalette}
          onBack={() => setTouchNavigatedTemplate(null)}
        />
      )}
      {/* 2026-05-26 P0-3 — Sprint 5 emergency-message renderer.
          WS-pushed messages (via SOS / TEXT_BROADCAST / MEDIA_ALERT
          types) land in `pushedEmergencyMessage`. When that's null,
          the overlay falls back to polling /emergency/status every
          10s so screens still receive these alerts when the WS path
          is down. Wrapped in tenantId check because the overlay's
          self-poll needs both tenantId AND apiUrl to fire.
          The component renders nothing when there's no active
          message — zero-cost when no emergency is happening. */}
      {/* 2026-10-10 — EMERGENCY DRILLS. A DRILL alert paints an unmissable
          "DRILL — THIS IS A DRILL" banner ABOVE every content layer (its
          z-index tops the message overlay's), so operator content cannot
          hide it. Keyed on the same `activeEmergency` the manifest / raise
          path writes (rule 11 untouched: a cached manifest may raise it,
          only the server releases it). Nothing renders for a live alert. */}
      {/* No DRILL banner on the glass (owner 2026-10-12): customers design their own drill content. */}
      {emergencyMessageOverlay}
      {/* Sprint 13 — scoreboard console bridge (CTS / Daktronics serial).
        *
        * K12-F32 (2026-09-27) — mounted from the MANIFEST when an operator
        * bound this screen to a game (Set up game → Scoreboard console): the
        * bridge decodes with the table for that game's sport (never a
        * default), posts with this screen's DEVICE credential, and holds its
        * data as a preview until the operator confirms it. Nothing in a URL.
        *
        * LEGACY — `?cts=1[&game=<id>&feedToken=<token>]` still mounts it,
        * unchanged, so an existing pilot install keeps working until it is
        * set up the new way; a manifest binding always wins over the URL.
        *
        * Both need a paired screen (screenId + tenantId). The bridge hides
        * itself where Web Serial / the native serial bridge is missing
        * (Safari, Firefox, Chromium 83). */}
      {tenantId && screenId && (() => {
        const plan = bridgeMountPlan({
          binding: manifestScoreboardConsole,
          urlCts: qp('cts'),
          urlGame: qp('game'),
          urlFeedToken: qp('feedToken'),
        });
        if (!plan.mount) return null;
        return plan.mode === 'managed' ? (
          <CtsBridge
            key={`managed:${plan.binding.gameId}:${plan.binding.consoleProfile ?? ''}:${plan.binding.decoderSport ?? ''}`}
            screenId={screenId}
            apiRoot={getApiRoot()}
            deviceToken={getDeviceToken()}
            getDeviceToken={getDeviceToken}
            managed={plan.binding}
            gameId={plan.binding.gameId}
            wiring={manifestWiring || undefined}
            consoleProfile={plan.binding.consoleProfile ?? undefined}
            compact
          />
        ) : (
          <CtsBridge
            screenId={screenId}
            apiRoot={getApiRoot()}
            deviceToken={getDeviceToken()}
            gameId={plan.gameId}
            feedToken={plan.feedToken}
            wiring={manifestWiring || undefined}
            consoleProfile={manifestConsoleProfile}
          />
        );
      })()}
    </div>
  );
}

/**
 * On-device OTA progress overlay. Mirrors the dashboard's stage
 * progression (sending → downloading → installing → restarting) so
 * the operator at the kiosk and the operator at the dashboard see
 * the same info. Bridge-missing kiosks (legacy v1.0.4 or earlier)
 * get adapted copy explaining the limitation.
 *
 * Bottom-right anchored, full-width-ish band, doesn't cover the
 * actual content. Auto-dismisses on timeout (8 min); a successful
 * install reboots the kiosk which clears all state anyway.
 */
function OtaProgressOverlay({
  startedAt,
  bridgeAvailable,
  onDismiss,
}: {
  startedAt: number;
  bridgeAvailable: boolean;
  onDismiss: () => void;
}) {
  const elapsed = Date.now() - startedAt;

  // No-bridge path (legacy APK that can't react to Push). Show a
  // distinct message so the operator at the kiosk understands the
  // update can't proceed automatically — they need to wait for the
  // 6h periodic worker to run, OR (better) walk to the kiosk and
  // power-cycle it (BOOT_COMPLETED also triggers an OTA check).
  if (!bridgeAvailable) {
    return (
      <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[10000] max-w-2xl px-6 py-4 rounded-2xl bg-amber-500 text-amber-950 shadow-2xl border border-amber-300 flex items-center [&>*+*]:ml-3">
        <span className="text-2xl shrink-0">⚠️</span>
        <div className="flex-1 min-w-0">
          <div className="font-bold text-base">Update push received — but this kiosk needs an upgrade first</div>
          <div className="text-sm opacity-90 mt-0.5">
            This player APK is too old to install over-the-air. It will pick up the new build on its next 6-hour check or on reboot.
          </div>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss"
          className="shrink-0 w-8 h-8 rounded-full bg-amber-950/20 hover:bg-amber-950/30 flex items-center justify-center font-bold"
        >
          ×
        </button>
      </div>
    );
  }

  // HONESTY FIX (2026-04-27): same change as the dashboard popover.
  // We no longer pretend to know which phase the OTA is in based on a
  // stopwatch — until v1.0.11's worker reports real per-phase events
  // (CHECKING / DOWNLOADING / VERIFYING / INSTALLING / ERROR), all we
  // can honestly say is "we sent the signal N seconds ago, still
  // waiting." When v1.0.11 is on the device this overlay will subscribe
  // to native progress messages via the JS bridge and show real stages.
  const stage: 'pending' | 'timeout' = elapsed < 5 * 60_000 ? 'pending' : 'timeout';

  const stageEmoji = stage === 'pending' ? '⏳' : '⏱';

  const elapsedSecs = Math.floor(elapsed / 1000);
  const elapsedHuman = elapsedSecs < 60
    ? `${elapsedSecs}s ago`
    : `${Math.floor(elapsedSecs / 60)}m ${elapsedSecs % 60}s ago`;

  const stageTitle = stage === 'pending'
    ? 'Player update in progress'
    : 'Update timed out';

  const stageSubtitle = stage === 'pending'
    ? `Update signal received ${elapsedHuman} — kiosk is checking, downloading, and installing the new APK in the background. The screen will restart once install completes.`
    : 'No version change after 5 minutes. The update will retry on next reboot, or sideload via ViPlex Express if it keeps failing.';

  return (
    <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[10000] max-w-2xl px-6 py-4 rounded-2xl bg-indigo-600 text-white shadow-2xl border border-indigo-400/40 flex items-center [&>*+*]:ml-4">
      <span className="text-3xl shrink-0">{stageEmoji}</span>
      <div className="flex-1 min-w-0">
        <div className="font-bold text-base">{stageTitle}</div>
        <div className="text-sm opacity-90 mt-0.5">{stageSubtitle}</div>
      </div>
      {stage === 'timeout' && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss"
          className="shrink-0 w-8 h-8 rounded-full bg-white/20 hover:bg-white/30 flex items-center justify-center font-bold"
        >
          ×
        </button>
      )}
    </div>
  );
}

/**
 * Read the currently-effective LED canvas size from URL params or
 * localStorage. Mirrors layout.tsx's pinning logic so the info-overlay
 * row + the editor's initial values stay in sync with what the page is
 * actually rendering. Returns `null` for either dimension if no
 * override is active (player will use the controller's reported w/h).
 */

/**
 * Scales a template designed at (designW × designH) — typically the
 * pre-built 1920×1080 landscape or 2160×3840 portrait master sizes —
 * to fit any LED canvas via CSS transform.
 *
 * Why this matters (operator report 2026-05-13): "the template loads
 * now but its 1080x1920 so cutting off half the screen...what could
 * we do to offer custom resolutions with our pre packaged temapltes?
 * right now they are just 4k landscape or portrait". The pre-built
 * templates are authored at a fixed design resolution (zone positions
 * % of that resolution, widget pixel sizes tuned for that resolution).
 * Without scaling, a 1080×1920 template renders at 1080×1920 inside a
 * 960×1080 LED canvas — the bottom-right gets clipped off-LED.
 *
 * Pattern matches docs/design/TEMPLATE-DESIGN-WORKFLOW-LEGACY.md "Template Design Workflow" section: wrap
 * the scene in a fixed-size design-resolution div, wrap that in a
 * container that measures its parent and applies transform: scale(N)
 * to fit. fit-contain (Math.min) preserves aspect ratio and never
 * crops — black bars appear on whichever axis doesn't fill. The LED
 * canvas's background color shows through those bars.
 */

/**
 * 2026-05-14 — TouchDiagToast.
 *
 * Temporary diagnostic. Operator reports touch widgets don't respond
 * even though DB confirms the template has isTouchEnabled=true and
 * each TOUCH_POINT zone has a valid touchAction. The manifest fix
 * landed (the info-overlay no longer pops up on tap), but per-zone
 * touch actions still don't fire visibly. Mounting this toast on
 * touch templates lets us SEE on the kiosk itself whether:
 *   - The zone click handler fires at all (edu:touch-zone-click)
 *   - The dispatcher receives the action (edu:touch-fired)
 *   - The action is being rejected as malformed
 * No DevTools required — the toast appears in the top-LEFT for 6s
 * after any tap-related event. Remove the entire block + the three
 * `try { console.log; window.dispatchEvent }` instrumentation sites
 * once the bug is identified.
 */
function TouchDiagToast() {
  const [last, setLast] = useState<null | {
    label: string;
    detail: string;
    tone: 'ok' | 'warn' | 'err';
    ts: number;
  }>(null);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    let clearT: any = null;
    const announce = (label: string, detail: string, tone: 'ok' | 'warn' | 'err') => {
      setLast({ label, detail, tone, ts: Date.now() });
      if (clearT) clearTimeout(clearT);
      clearT = setTimeout(() => setLast(null), 6000);
    };
    const onZoneClick = (e: Event) => {
      const ce = e as CustomEvent<any>;
      const d = ce.detail || {};
      if (d.hasAction) {
        announce('zone tap →', `${d.zoneName} (id ${String(d.zoneId).slice(0, 8)})`, 'ok');
      } else {
        announce('zone tap (NO action)', `${d.zoneName} (id ${String(d.zoneId).slice(0, 8)})`, 'warn');
      }
    };
    const onFired = (e: Event) => {
      const ce = e as CustomEvent<any>;
      const d = ce.detail || {};
      const a = d.action || {};
      announce(
        `dispatcher fired: ${a.type || '?'}`,
        `target=${typeof a.target === 'string' ? a.target.slice(0, 40) : '—'}`,
        'ok',
      );
    };
    // 2026-05-14 — render network fetch results from the
    // dispatcher's async paths (currently goto-template; can extend
    // to open-url proxy + asset resolution later). The operator's
    // chip stays "dispatcher fired" forever if a downstream fetch
    // 403s silently. This event lets the toast turn RED on failure.
    const onFetchResult = (e: Event) => {
      const ce = e as CustomEvent<any>;
      const d = ce.detail || {};
      if (d.error) {
        announce(
          `fetch failed: ${d.kind}`,
          `${d.error.slice(0, 60)} (id ${String(d.targetId).slice(0, 8)})`,
          'err',
        );
      } else if (d.ok === false) {
        announce(
          `fetch ${d.status}: ${d.kind}`,
          `${d.status === 403 ? 'forbidden — device JWT not allowed' : 'http error'} (id ${String(d.targetId).slice(0, 8)})`,
          'err',
        );
      } else if (d.ok === true) {
        announce(
          `${d.kind} fetched ok`,
          `loading template… (id ${String(d.targetId).slice(0, 8)})`,
          'ok',
        );
      }
    };
    window.addEventListener('edu:touch-zone-click', onZoneClick as EventListener);
    window.addEventListener('edu:touch-fired', onFired as EventListener);
    window.addEventListener('edu:touch-fetch-result', onFetchResult as EventListener);
    return () => {
      window.removeEventListener('edu:touch-zone-click', onZoneClick as EventListener);
      window.removeEventListener('edu:touch-fired', onFired as EventListener);
      window.removeEventListener('edu:touch-fetch-result', onFetchResult as EventListener);
      if (clearT) clearTimeout(clearT);
    };
  }, []);
  if (!last) {
    return (
      <div
        className="absolute top-3 left-3 z-[1000] flex items-center gap-1.5 px-2.5 py-1.5 text-[10px] font-mono uppercase tracking-wider rounded shadow-lg pointer-events-none select-none"
        style={{
          background: 'rgba(15, 23, 42, 0.65)',
          color: '#94a3b8',
          backdropFilter: 'blur(6px)',
          WebkitBackdropFilter: 'blur(6px)',
        }}
      >
        TOUCH DIAG · waiting for tap…
      </div>
    );
  }
  const bg = last.tone === 'ok' ? 'rgba(16, 185, 129, 0.92)'
    : last.tone === 'warn' ? 'rgba(245, 158, 11, 0.92)'
    : 'rgba(239, 68, 68, 0.92)';
  return (
    <div
      className="absolute top-3 left-3 z-[1000] flex flex-col gap-0.5 px-3 py-2 text-[11px] font-mono rounded-lg shadow-lg pointer-events-none select-none max-w-xs"
      style={{
        background: bg,
        color: '#ffffff',
        backdropFilter: 'blur(6px)',
        WebkitBackdropFilter: 'blur(6px)',
      }}
    >
      <span className="font-bold uppercase tracking-wider">{last.label}</span>
      <span className="opacity-90 break-all">{last.detail}</span>
    </div>
  );
}

function readCanvasOverride(): { w: number | null; h: number | null; fitMode: 'contain' | 'cover' | 'auto' } {
  if (typeof window === 'undefined') return { w: null, h: null, fitMode: 'auto' };
  try {
    const p = new URLSearchParams(window.location.search);
    const urlW = parseInt(p.get('canvasW') || '', 10);
    const urlH = parseInt(p.get('canvasH') || '', 10);
    const lsW = parseInt(localStorage.getItem('edu_canvasW') || '', 10);
    const lsH = parseInt(localStorage.getItem('edu_canvasH') || '', 10);
    // fitMode resolution: URL → localStorage → 'auto' default.
    // 'auto' picks cover for close-aspect matches (320×1080 panels +
    // portrait template fill perfectly), contain for big mismatches
    // (portrait template on 6-panel 16:9 LED preserves whole design).
    const urlFit = (p.get('fitMode') || '').toLowerCase();
    const lsFit = (typeof localStorage !== 'undefined' ? localStorage.getItem('edu_fitMode') || '' : '').toLowerCase();
    const candidate = (urlFit || lsFit || 'auto').toLowerCase();
    const fitMode: 'contain' | 'cover' | 'auto' =
      candidate === 'cover' ? 'cover'
      : candidate === 'contain' ? 'contain'
      : 'auto';
    return {
      w: Number.isFinite(urlW) && urlW > 0 ? urlW : (Number.isFinite(lsW) && lsW > 0 ? lsW : null),
      h: Number.isFinite(urlH) && urlH > 0 ? urlH : (Number.isFinite(lsH) && lsH > 0 ? lsH : null),
      fitMode,
    };
  } catch {
    return { w: null, h: null, fitMode: 'auto' };
  }
}

/**
 * Operator-facing modal that sets the LED's visible-canvas size. The
 * Taurus / NovaStar / Colorlight controllers all force a minimum frame
 * buffer (usually 1920×1080) regardless of the LED's physical pixel
 * count — content rendered to the full frame buffer only displays the
 * top-left portion that overlaps the actual LED panel. The operator
 * pastes in their LED's true size here, we persist to localStorage,
 * then reload with URL params so layout.tsx's beforeInteractive script
 * applies them BEFORE React mounts and resizes html/body accordingly.
 *
 * Inline styles only — Tailwind sometimes fails to load on Taurus
 * WebViews (cert / CDN reach), and the editor MUST be reachable in
 * that failure mode to set the canvas size that fixes everything else.
 */
function CanvasSizeEditor({
  initialW,
  initialH,
  initialFitMode = 'auto',
  onClose,
}: {
  initialW: number | null;
  initialH: number | null;
  initialFitMode?: 'contain' | 'cover' | 'auto';
  onClose: () => void;
}) {
  const [w, setW] = useState(String(initialW || ''));
  const [h, setH] = useState(String(initialH || ''));
  const [fitMode, setFitMode] = useState<'contain' | 'cover' | 'auto'>(initialFitMode);

  const reloadWith = (params: Record<string, string | null>) => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    Object.entries(params).forEach(([k, v]) => {
      if (v === null) url.searchParams.delete(k);
      else url.searchParams.set(k, v);
    });
    window.location.href = url.toString();
  };

  const save = () => {
    const wNum = parseInt(w, 10);
    const hNum = parseInt(h, 10);
    if (!wNum || !hNum || wNum < 100 || hNum < 100) {
      // Cheap inline validation. <100px is almost certainly a typo.
      alert('Enter both width and height in pixels (e.g. 960 and 1080).');
      return;
    }
    try { localStorage.setItem('edu_canvasW', String(wNum)); } catch { /* ignore */ }
    try { localStorage.setItem('edu_canvasH', String(hNum)); } catch { /* ignore */ }
    // Set on the device: the dashboard clearing ITS value must not erase this.
    try { localStorage.setItem('edu_canvasOrigin', 'device'); } catch { /* ignore */ }
    try { localStorage.setItem('edu_fitMode', fitMode); } catch { /* ignore */ }
    reloadWith({ canvasW: String(wNum), canvasH: String(hNum), fitMode });
  };

  const clear = () => {
    try { localStorage.removeItem('edu_canvasW'); } catch { /* ignore */ }
    try { localStorage.removeItem('edu_canvasH'); } catch { /* ignore */ }
    try { localStorage.removeItem('edu_canvasOrigin'); } catch { /* ignore */ }
    try { localStorage.removeItem('edu_fitMode'); } catch { /* ignore */ }
    reloadWith({ canvasW: null, canvasH: null, fitMode: null });
  };

  const inputStyle: React.CSSProperties = {
    flex: 1,
    padding: '10px 12px',
    background: '#1e293b',
    border: '1px solid #334155',
    borderRadius: '8px',
    color: 'white',
    fontSize: '15px',
    minWidth: 0,
  };

  return (
    <div
      style={{
        position: 'fixed', inset: 0, top: 0, left: 0, right: 0, bottom: 0,
        // Canonical canvas, never the layout viewport (2026-09-01, G-fleet P0).
        width: 'var(--led-w, 100vw)', height: 'var(--led-h, 100vh)',
        zIndex: 100000,
        background: 'rgba(2, 6, 23, 0.92)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        padding: '16px',
        fontFamily: 'system-ui, -apple-system, sans-serif',
      }}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          background: '#0f172a',
          padding: '24px',
          borderRadius: '16px',
          width: '100%',
          maxWidth: '420px',
          color: 'white',
          border: '1px solid #334155',
          boxShadow: '0 20px 60px rgba(0,0,0,0.6)',
        }}
      >
        <h3 style={{ fontSize: '18px', fontWeight: 700, margin: '0 0 6px 0' }}>Resize for LED</h3>
        <p style={{ fontSize: '12px', color: '#94a3b8', margin: '0 0 18px 0', lineHeight: 1.5 }}>
          Set the LED panel's actual visible pixels. The controller's frame buffer is usually
          bigger (1920×1080 minimum on Taurus) but the LED only shows a portion of it.
          <br /><br />
          Examples: <strong>960×1080</strong> for one poster, <strong>320×1080</strong> for an ultra-narrow tower.
        </p>
        <div style={{ display: 'flex', gap: '10px', alignItems: 'center', marginBottom: '18px' }}>
          <input
            type="number"
            inputMode="numeric"
            value={w}
            onChange={(e) => setW(e.target.value)}
            placeholder="Width"
            aria-label="Canvas width in pixels"
            // 2026-10-11 — the editor is reached with a remote: park focus
            // on the first field so OK/arrows work without hunting for it
            // under the overlay (the opener button is behind it).
            autoFocus
            style={inputStyle}
          />
          <span style={{ color: '#64748b', fontSize: '20px' }}>×</span>
          <input
            type="number"
            inputMode="numeric"
            value={h}
            onChange={(e) => setH(e.target.value)}
            placeholder="Height"
            aria-label="Canvas height in pixels"
            style={inputStyle}
          />
        </div>
        {/* One-tap LED-poster presets. Each poster is 320×1080; 1–6 wide.
            Tapping fills the size above with N×320 × 1080 — the controller
            stays on its 1920 frame buffer and the player pins the render
            to the top-left N×320 region the physical posters occupy.
            Per-button margin (not flex `gap`) for Chromium-83 / Taurus. */}
        <div style={{ fontSize: '12px', color: '#94a3b8', marginBottom: '8px', fontWeight: 600 }}>
          Quick set — LED posters (320×1080 each)
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', marginBottom: '18px', marginLeft: '-3px', marginRight: '-3px' }}>
          {[1, 2, 3, 4, 5, 6].map((n) => {
            const pw = n * 320;
            const activeP = String(pw) === w && String(1080) === String(h);
            return (
              <button
                key={n}
                type="button"
                onClick={() => { setW(String(pw)); setH('1080'); }}
                style={{
                  flex: '1 0 28%',
                  margin: '3px',
                  padding: '8px 4px',
                  borderRadius: '8px',
                  cursor: 'pointer',
                  border: activeP ? '1px solid #6366f1' : '1px solid #334155',
                  background: activeP ? '#312e81' : '#1e293b',
                  color: 'white',
                  fontSize: '12px',
                  fontWeight: 700,
                  textAlign: 'center',
                  lineHeight: 1.3,
                }}
              >
                {n} poster{n > 1 ? 's' : ''}
                <br />
                <span style={{ fontSize: '10px', color: '#94a3b8', fontWeight: 400 }}>{pw}×1080</span>
              </button>
            );
          })}
        </div>
        {/* Fit-mode picker. Plain-English labels (no CSS jargon).
            'auto' default picks the right mode based on aspect-diff:
            close-aspect = cover (fills LED); far-aspect = contain
            (preserves whole template with letterbox). Partner ask
            2026-05-13: "each poster is 320×1080 and we may use 1 or
            we may use 6 and everything in between, i want it to auto
            fill all of those if we can". */}
        <div style={{ marginBottom: '18px' }}>
          <div style={{ fontSize: '12px', color: '#94a3b8', marginBottom: '8px', fontWeight: 600 }}>
            How should templates fit the LED?
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            {([
              {
                key: 'auto' as const,
                title: 'Auto-fit (recommended)',
                desc: 'Fills the screen when the template matches the LED shape. Falls back to letterbox when the shapes are very different — so portrait templates on a wide LED still show fully.',
              },
              {
                key: 'cover' as const,
                title: 'Always fill the screen',
                desc: 'Scales the template up to fill the LED entirely. Crops the parts that overflow off the visible area.',
              },
              {
                key: 'contain' as const,
                title: 'Always show whole template',
                desc: "Never crops. If the template's shape doesn't match the LED, you'll see bars along the edges in the template's background color.",
              },
            ]).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setFitMode(opt.key)}
                style={{
                  width: '100%',
                  padding: '10px 12px',
                  background: fitMode === opt.key ? '#6366f1' : '#1e293b',
                  border: fitMode === opt.key ? '1px solid #818cf8' : '1px solid #334155',
                  borderRadius: '8px',
                  color: 'white',
                  fontSize: '12px',
                  fontWeight: fitMode === opt.key ? 700 : 500,
                  cursor: 'pointer',
                  textAlign: 'left',
                  lineHeight: 1.4,
                }}
              >
                <div style={{ fontWeight: 700, marginBottom: '2px' }}>{opt.title}</div>
                <div style={{ fontSize: '10px', opacity: 0.85 }}>{opt.desc}</div>
              </button>
            ))}
          </div>
        </div>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button
            onClick={save}
            style={{
              flex: '1 1 140px',
              padding: '10px 14px',
              background: '#6366f1',
              border: 'none',
              borderRadius: '8px',
              color: 'white',
              fontWeight: 700,
              fontSize: '14px',
              cursor: 'pointer',
            }}
          >
            Save &amp; reload
          </button>
          {(initialW || initialH) ? (
            <button
              onClick={clear}
              style={{
                padding: '10px 14px',
                background: '#334155',
                border: 'none',
                borderRadius: '8px',
                color: 'white',
                fontWeight: 600,
                fontSize: '14px',
                cursor: 'pointer',
              }}
            >
              Reset
            </button>
          ) : null}
          <button
            onClick={onClose}
            style={{
              padding: '10px 14px',
              background: '#334155',
              border: 'none',
              borderRadius: '8px',
              color: 'white',
              fontWeight: 600,
              fontSize: '14px',
              cursor: 'pointer',
            }}
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
