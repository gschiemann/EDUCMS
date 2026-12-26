"use client";

import { isAutomaticPublicData } from '../widgets/widget-data-capabilities';
import { useEffect, useState, useCallback, useRef, useMemo, useId } from 'react';
import { useRouter, useParams } from 'next/navigation';
import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import { FAN_CAM_TITLE_NOT_SCHOOL_SAFE } from '@cms/api-types';
import {
  Plus, Layers, Settings2, MoreHorizontal, Keyboard, Undo2, Redo2, ZoomIn, ZoomOut, Grid3x3, Magnet, Ruler,
  Palette, Image as ImageIcon, X, Paintbrush,
  Copy, Lock, Unlock, ChevronUp, ChevronDown, Trash2,
  AlignLeft, AlignCenter, AlignRight, AlignJustify,
  Bold, Italic, Underline, Strikethrough, Eye, EyeOff, Type as TypeIcon,
  RefreshCw, Maximize2, Clock, Thermometer, Gauge, Calendar, Globe, MousePointer,
  Layers3, Sparkles, AppWindow,
  // Wave C (2026-07-02) — draft-recovery bar, save-conflict bar. The
  // History panel itself reuses RefreshCw (already imported above) for
  // its restore-in-progress spinner; its trigger icon lives in
  // BuilderToolbar.tsx (owns the Save/SaveStatusChip cluster).
  AlertTriangle,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { measureZoneFontSize } from './PropertiesPanel';
import { DndContext, DragOverlay, DragEndEvent, pointerWithin, PointerSensor, KeyboardSensor, useSensor, useSensors } from '@dnd-kit/core';
import { getZoneColor, MIN_ZONE_SIZE } from './constants';
import { pastedZoneGeometry } from './zone-geometry';
import { useBuilderStore, seedDefaultConfig } from './useBuilderStore';
import { beginDesignWork, designStillOpen, noteCarriedToCopy, noteDesignClosed, type CopyCarry } from './upload-intent';
import { OPEN_WIDGET_LIBRARY_EVENT, type OpenWidgetLibraryDetail } from './make-it-live';
// Wave B / editor-crush B6a (2026-07-02) — smart drop sizes for palette
// drags (shared with VariantPicker.handlePick's click-add path).
import { resolveDropSize } from './drop-sizes';
import { configWithPageLinksRemapped, copyPagesToTemplate, defaultTapActionFor, fitZonesToPages, touchActionRemapped } from './pages';
import { BuilderToolbar } from './BuilderToolbar';
import { BuilderCanvas } from './BuilderCanvas';
import { ExternalBoardFieldBridge, deleteSelectedBoardField, nudgeSelectedBoardField } from './ExternalBoardFieldBridge';
import { BUILDER_SHORTCUTS, designEditingLocked, isSaveShortcut, isTypingTarget, overlayLocksDesignEditing, overlayLocksSave, topmostOverlay } from './builder-shortcuts';
import { textWidgetAlignment, textWidgetAlignmentPatch } from '@/components/widgets/text-alignment';
import { nextToggleValue, supportsTextFormatShortcut, textFormatShortcut } from './text-format-shortcuts';
import { groupNudgeDelta } from './group-nudge';
import { CanvasContextMenu } from './CanvasContextMenu';
// WidgetPalette.tsx deleted 2026-05-12 — was imported but never rendered.
// The widgets-panel tab renders VariantPicker (see line where panel ===
// 'widgets' below). Three rounds of touch-widget edits landed in the
// dead file before the operator's screenshot caught it. Do not
// resurrect WidgetPalette without first verifying it's actually
// mounted somewhere.
import { VariantPicker } from './VariantPicker';
import { MediaInsertPicker } from './MediaInsertPicker';
import { openMediaPicker } from './media-sizing';
import { carouselFitPatch, resolveCarouselFit } from '../widgets/carousel-fit';
import { BoardMediaControls, MediaQuickControls, RotationControls } from './SelectionControls';
// App Library (Phase 1, 2026-06-30) — curated "Apps" tab. Each app is a
// thin config-form wrapper that produces a standard zone config for a
// widgetType WidgetRenderer already renders (STREAMING/WEBPAGE/WEATHER/
// RSS_FEED/CALENDAR/CLOCK/COUNTDOWN/TOUCH_POINT-qr) — see
// docs/research/2026-06-30-app-library/00-SYNTHESIS.md.
import { AppLibraryPanel } from '../apps/AppLibraryPanel';
import { addAppZone } from '../apps/app-zone';
import { getApp } from '../apps/app-registry';
import { LayersPanel } from './LayersPanel';
import { ScenesPanel } from './ScenesPanel';
import { PageStrip, EmptyPageHint } from './PageStrip';
import { isInteractiveTemplate } from './pages';
import { PropertiesPanel } from './PropertiesPanel';
import { SuggestionsPanel } from './SuggestionsPanel';
import { BackgroundPanel } from './BackgroundPanel';
// 2026-12-04 — the Brand tab and the fullscreen Preview are not on the
// builder's first paint: one is a tab the operator has to open, the other a
// dialog. Loaded on demand so the builder's own chunk stays under the
// per-chunk ceiling (tools/check-bundle-budget.cjs). `ssr: false`, nothing
// while loading: the Brand tab's body appears a moment after its tab, and
// Preview opens when its chunk has arrived (it is fetched as the builder mounts).
const BrandKitPanel = dynamic(() => import('./BrandKitPanel').then((m) => ({ default: m.BrandKitPanel })), { ssr: false, loading: () => null });
const TemplatePreviewModal = dynamic(() => import('./TemplatePreviewModal').then((m) => ({ default: m.TemplatePreviewModal })), { ssr: false, loading: () => null });
import { useUpdateTemplate, useUpdateTemplateZones, useSaveTemplateDocument, useCreateTemplate, useDeleteTemplate, useTemplateVersions, useRestoreTemplateVersion, useTemplateUsageSummary } from '@/hooks/use-api';
import { apiFetch } from '@/lib/api-client';
import { appConfirm, appPrompt, appChoose } from '@/components/ui/app-dialog';
import { DateField } from '@/components/ui/date-field';
// Wave C / editor-crush C1+C2 (2026-07-02) — local draft autosave +
// recovery, and the shared timestamp-parsing helper for the staleness
// conflict bar. See autosave-draft.ts for the full contract.
import { createAutosaveScheduler, formatDraftAge } from './autosave-draft';
// 2026-12-12 — drafts belong to one writing session and name the saved copy
// they were based on; see draft-sessions.ts.
import {
  newSessionId, writeSessionDraft, writeKeptCopy, clearSessionDraft, offerableDrafts, readDraftByKey,
  removeDraftByKey, pruneDrafts, markDraftPassedOver, restampSessionDraft, createTabPresence, saveBaselineFor, type SessionDraft, type DraftOffer, type TabPresence,
  draftStanding, type StoredDraft, type DraftStoreProblem,
  draftsIdFor, draftsIdsToRead, draftOwner, sessionDraftKey,
} from './draft-sessions';
import { useAppStore } from '@/lib/store';
// 2026-12-14 — a copy kept on this device is verified before anything is
// replaced, a failed autosave is said, and everything kept is listable.
import { askWhenCopyFails } from './recovery-copy';
import { BackupFailedNotice, KeptOnDeviceDialog, useKeptCount } from './KeptOnDevice';
import { newIdempotencyKey } from '@/lib/copy-idempotency';
import { afterAnswer, afterCreate, answerFromChoice, CopyChangedElsewhere, designMatches, judgeRetry, newCopyOp, pagesUnchanged, revisionOf, sameRevision, sameSentDesign, settingsMatch, staleRefusal, type CopyOp, type PageRef, type SentDesign } from '@/lib/copy-operation';
import { judgeUnanswered, staleError, writeGuarded, WriteUnconfirmed } from '@/lib/guarded-write';
// E3 (CRUSH Wave E, 2026-07-03) — "Put on a screen" express lane, shared
// with the gallery's GalleryCard action (see lib/put-on-screen.ts).
import { usePutOnScreen } from '@/lib/put-on-screen';
import { putOnScreenFromEditor } from './put-on-screen-from-editor';
import { deriveTemplateUsage } from '@/components/templates/template-usage';
import {
  isHolidayStyleToggleActive,
  mergeHolidayTextStyleMaps,
  updateHolidayStyleToggle,
} from '@/components/widgets/holiday-style-contract';
import type { Template, Zone } from './types';
import { isFromDocumentFrame } from '@/lib/board-message-source';
import { dropBoardClick, holdBoardClick, type BoardFieldClick } from './board-click-handoff';
import { registerUnsavedWork } from '@/lib/unsaved-work';
import { commitPendingFieldEdits } from './pending-field-commit';
import { saveHasWork, saveRequestBody, designSaveBody, savedCopyKey, type SaveRequest } from './save-request';
import { BurstInput } from './edit-burst';
import { useHeldTextField } from './held-text-field';

interface Props {
  template: Template;
  onBack: () => void;
  onSaved: (t: Template) => void;
}

type PanelKey = 'widgets' | 'apps' | 'background' | 'layers' | 'scenes' | 'properties' | 'brand' | 'review';
type SaveStatus = 'idle' | 'saving' | 'saved' | 'error';

const AUTO_SAVE_IDLE_MS = 15_000;


/** No pages: page links are cleared (see handleSaveAs). */
const NO_PAGES: ReadonlyMap<string, string> = new Map();

/**
 * 2026-12-13 (owner-reported bug: edits made while a copy was being saved were
 * missing from the copy) — a zone of the source board as it goes onto the
 * copy: on the copy's page, every page link pointed at the copy's pages (one
 * whose page the copy did not get is cleared, and the zone becomes shared,
 * never a bogus id: the API refuses a page id that is not the template's).
 */
function zoneOnCopy<T extends Pick<Zone, 'defaultConfig' | 'sceneId'> & { touchAction?: unknown }>(z: T, pageIds: ReadonlyMap<string, string>): T {
  return {
    ...z,
    defaultConfig: configWithPageLinksRemapped(z.defaultConfig, pageIds),
    touchAction: touchActionRemapped((z.touchAction ?? null) as any, pageIds),
    sceneId: z.sceneId ? pageIds.get(z.sceneId) ?? null : null,
  };
}

/**
 * The hand-over from a finished copy to the builder opening it. The copy's
 * design was written from the editor's state at edit revision `rev`; an edit
 * that lands after that (while the route is switching to the copy) would be
 * wiped when the copy opens from the server. The opening builder carries it
 * over as unsaved work instead. Module scope: the builder can remount on the
 * way. Consumed once, by the copy it names.
 */
let copyHandoff: {
  sourceId: string; copyId: string; rev: number; name: string; pageIds: ReadonlyMap<string, string>;
  /** What the opening builder took from the source, kept so a second run of
   *  its effect (React Strict Mode runs each effect twice as it mounts) takes
   *  the same — by then the store already shows the copy. */
  taken?: { edits: CopyEdits | null; pending: PendingCarry | null };
} | null = null;
type CopyEdits = { zones: Zone[]; meta: ReturnType<typeof useBuilderStore.getState>['meta']; isTouchEnabled: boolean; idleResetMs: number | undefined };
type PendingCarry = { from: CopyCarry['from']; sourceZoneIds: string[] };

/** "Not looked yet" — told apart from "looked, nothing to offer" by identity. */
/** What a draft records about the design's pages (draft-sessions.ts `pages`). */
const draftPages = (scenes: ReadonlyArray<{ id: string; name: string }> | null | undefined) =>
  (scenes || []).map((p) => ({ id: p.id, name: p.name }));

const INITIAL_OFFERS: DraftOffer[] = [];
/** The recovery bar lists this many drafts; the rest stay stored, are counted
 *  on the bar and are listed under "Kept on this device". */
const MAX_OFFERS_SHOWN = 3;

export function BuilderShell({ template, onBack, onSaved }: Props) {
  const tx = useTranslations('builderShell');
  // Atomic selectors (per-key) — destructuring subscribes the whole
  // BuilderShell to the entire store, so every zone tweak in the
  // canvas re-renders this 500+ line shell. Zustand action refs are
  // stable; state slices tracked individually only re-render when
  // the specific slice actually changes.
  const init = useBuilderStore((s) => s.init);
  const selectedIds = useBuilderStore((s) => s.selectedIds);
  const isDirty = useBuilderStore((s) => s.isDirty);
  const previewMode = useBuilderStore((s) => s.previewMode);
  const meta = useBuilderStore((s) => s.meta);
  const zones = useBuilderStore((s) => s.zones);
  const updateZones = useBuilderStore((s) => s.updateZones);
  const removeSelected = useBuilderStore((s) => s.removeSelected);
  const duplicateZone = useBuilderStore((s) => s.duplicateZone);
  const select = useBuilderStore((s) => s.select);
  const undo = useBuilderStore((s) => s.undo);
  const redo = useBuilderStore((s) => s.redo);
  const markClean = useBuilderStore((s) => s.markClean);
  const addZone = useBuilderStore((s) => s.addZone);
  // C2 — setServerUpdatedAt is called (post-save / post-reload-theirs);
  // the value itself is always read fresh via getState() inside
  // handleSave to avoid a stale closure, so it's not subscribed here.
  const setServerUpdatedAt = useBuilderStore((s) => s.setServerUpdatedAt);
  const [panel, setPanel] = useState<PanelKey>('widgets');
  /** Zone the operator asked to swap from Properties → "Browse all widgets". */
  const [replaceZoneId, setReplaceZoneId] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle');
  // Codex T10 (2026-09-13): one save in flight at a time; a save requested
  // meanwhile runs once the current one settles, so the newest edits always
  // reach the server and never race the response.
  const saveInFlightRef = useRef(false);
  const saveRequestedRef = useRef<{ overwrite?: boolean } | null>(null);
  // 2026-12-12 — Save-as (and the starter "Save to my templates") is one
  // request at a time, and the error bar's "Try again" repeats whichever
  // save operation failed last.
  const saveAsInFlightRef = useRef(false);
  // A "Save as copy" is ONE operation however many times it is retried: `key`
  // is the idempotency key the API dedupes on, `copyId` the template the
  // first attempt made (so a retry finishes THAT copy even against an API
  // that predates the key).
  const lastSaveOpRef = useRef<{ kind: 'save' } | CopyOp>({ kind: 'save' });
  // The copy that has not finished yet. It outlives a dismissed error bar and
  // a plain Save in between, so asking for the same copy again continues it.
  const unfinishedCopyRef = useRef<CopyOp | null>(null);
  // The latest handleSaveAs: an answer to "the copy was changed somewhere
  // else" starts the operation again (a separate copy, or the replace).
  const handleSaveAsRef = useRef<((autoName?: string, resume?: CopyOp) => Promise<void>) | null>(null);
  const [saveError, setSaveError] = useState<string>();
  // 2026-12-15 (a defect found in review) — a save whose write got no answer
  // and could not be read back: the editor cannot tell whether it landed, so
  // it says exactly that (never "changed somewhere else") and offers to check
  // again. `unconfirmedSaveRef` is the plain Save in question; the next Save
  // (or "Check again") reads the template back and judges it first.
  // Both name the design they were for: another design opened in this
  // builder never shows or judges them.
  // 2026-12-19 — `restore`: a version restore that got no answer and could
  // not be judged (see handleRestoreVersion). `named` is the revision it named.
  const [saveUnconfirmed, setSaveUnconfirmed] = useState<null | { templateId: string; kind: 'save' } | { templateId: string; kind: 'copy'; copyId: string; name: string } | { templateId: string; kind: 'restore'; versionId: string; named: string }>(null);
  const unconfirmedSaveRef = useRef<{ templateId: string; named: string; sent: SentDesign; sentKey: string; revAtStart: number } | null>(null);
  // K-12 launch, lane B3 — a refused save names what to fix, in the
  // operator's language, when the API says why (the Fan Cam's words where
  // students are on screen; templates/fan-cam-guard.ts). Anything else keeps
  // the server's own message.
  const tSports = useTranslations('sportsTemplates');
  const tSave = useTranslations('builderSave');
  const tRecovery = useTranslations('builderRecovery');
  /** "5 minutes ago", in the operator's language (the recovery bar). */
  const ageText = useCallback((ts: number): string => {
    const sec = Math.floor(Math.max(0, Date.now() - ts) / 1000);
    if (sec < 60) return tRecovery('ageJustNow');
    const min = Math.floor(sec / 60);
    if (min < 60) return tRecovery('ageMinutes', { count: min });
    const hr = Math.floor(min / 60);
    if (hr < 24) return tRecovery('ageHours', { count: hr });
    return tRecovery('ageDays', { count: Math.floor(hr / 24) });
  }, [tRecovery]);
  const savedCopyAt = useBuilderStore((s) => s.serverUpdatedAt);
  const saveErrorText = useCallback(
    (err: unknown): string => {
      const e = err as { code?: string; body?: { titles?: unknown } } | null;
      if (e?.code === FAN_CAM_TITLE_NOT_SCHOOL_SAFE) {
        const titles = Array.isArray(e.body?.titles) ? e.body.titles : [];
        return tSports('venue.camSaveRefused', { text: String(titles[0] ?? '') });
      }
      // 2026-12-12 (owner-reported) — the geometry refusals a paste used to
      // trigger, and the read-only refusal for a starter template, in words.
      if (e?.code === 'TEMPLATE_ZONE_OVERFLOWS_CANVAS') return tSave('zoneOverflows');
      if (e?.code === 'TEMPLATE_ZONE_DIMENSIONS_INVALID') return tSave('zoneInvalid');
      if (e?.code === 'TEMPLATE_SYSTEM_READ_ONLY') return tSave('starterReadOnly');
      return err instanceof Error ? err.message : String(err);
    },
    [tSports, tSave],
  );
  const tTouch = useTranslations('touchBuild');
  const tPagesCopy = useTranslations('builderPages');
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [clipboard, setClipboard] = useState<Zone[] | null>(null);
  const [activeDragType, setActiveDragType] = useState<string | null>(null);
  // C1 — local drafts worth offering back (draft-sessions.ts offerableDrafts):
  // what an earlier session of this template left unsaved, and what a version
  // restore replaced. Empty = nothing to offer / all answered.
  const [draftOffers, setDraftOffers] = useState<DraftOffer[]>([]);
  // 2026-12-14 — why the autosave could not store the unsaved changes on this
  // device (a standing notice while it lasts), and the full "Kept on this
  // device" list (from the bar or from History).
  const [backupProblem, setBackupProblem] = useState<DraftStoreProblem | null>(null);
  const [keptListOpen, setKeptListOpen] = useState(false);
  // "Save as copy" and the restore's own "Save, then restore", offered from the
  // questions asked when no copy could be kept: those callbacks are declared
  // further down, so the questions reach them through `handleSaveAsRef`
  // (declared above, with the copy operation) and this one.
  const restoreVersionRef = useRef<((versionId: string, opts?: { overwrite?: boolean; confirmed?: boolean; answer?: 'confirm'; checkAgain?: string }) => Promise<void>) | null>(null);
  // This mount's writing session: the key its own draft is stored under. A
  // reload is a new session, so it never writes over what the last one left.
  const [writingSessionId] = useState(newSessionId);
  const sessionIdRef = useRef(writingSessionId);
  const presenceRef = useRef<TabPresence | null>(null);
  // The edit revision when the offers appeared: a Restore pressed after more
  // editing says so before it replaces that newer work.
  const offersRevRef = useRef(0);
  // 2026-12-13 — a restore that changed WHICH pages the design has started a
  // fresh undo history (Undo cannot bring a page back). Said in a bar until
  // dismissed; `kept` = unsaved edits were kept in a copy on this device.
  const [restorePagesNotice, setRestorePagesNotice] = useState<{ kept: boolean } | null>(null);
  const draftsTemplateIdRef = useRef<string | null>(null);
  // Where this session's own draft was last written: its id and owner.
  const draftsWrittenUnderRef = useRef<{ templateId?: string; id: string; owner: string | null } | null>(null);
  // Where this design's drafts are kept on this device: its id, and for a
  // starter (one id for every account) also the person signed in.
  // A starter's id is the same for every account, so its drafts are kept
  // under the tenant and the person too; every draft says whose it is, and
  // another person's is never offered, listed or counted here. The tenant is
  // the signed-in account's own id (one spelling); the route's first segment
  // may be a slug, an old slug or an id, so it is used only to find drafts
  // made before the person was known (draftsIdsToRead).
  const routeParams = useParams<{ schoolId: string }>();
  const draftUserId = useAppStore((s) => s.user?.id ?? null);
  const draftTenantId = useAppStore((s) => s.user?.tenantId ?? null);
  const draftTenantSlug = useAppStore((s) => s.user?.tenantSlug ?? null);
  const draftReader = { tenantId: draftTenantId, userId: draftUserId, tenantLabels: [routeParams?.schoolId, draftTenantSlug] };
  const draftsId = draftsIdFor(template.id, { isSystem: !!template.isSystem, ...draftReader });
  const draftsReadKey = draftsIdsToRead(template.id, { isSystem: !!template.isSystem, ...draftReader }).join('\n');
  const draftsReadIds = useMemo(() => draftsReadKey.split('\n'), [draftsReadKey]);
  const draftOwnerId = draftOwner(draftTenantId, draftUserId);
  // The same, for work that runs later than this render (the autosave timer).
  const draftsTargetRef = useRef({ id: draftsId, owner: draftOwnerId });
  draftsTargetRef.current = { id: draftsId, owner: draftOwnerId };
  // The same template open in another tab of this browser (BroadcastChannel).
  const [otherTabs, setOtherTabs] = useState(0);
  // The writing sessions behind that count: the "Kept on this device" list
  // names their entries and gives them no buttons (found in review).
  const [liveElsewhere, setLiveElsewhere] = useState<ReadonlySet<string>>(() => new Set<string>());
  const [savedElsewhere, setSavedElsewhere] = useState(false);
  const [otherTabNoticeDismissed, setOtherTabNoticeDismissed] = useState(false);
  // C2 — set when a Save 409s (someone else saved since we loaded).
  // Carries the server's current updatedAt so "Overwrite" can retry
  // without the guard, and "Reload theirs" can show what changed.
  // C2 sweep follow-up (2026-07-03) — Restore hits the SAME 409 and reuses
  // this exact banner (per CLAUDE.md: don't build a second conflict UI).
  // `restoreVersionId` distinguishes which flow raised the conflict so
  // "Overwrite" retries the RIGHT operation (Save vs. this specific Restore).
  const [saveConflict, setSaveConflict] = useState<{ serverUpdatedAt: string; restoreVersionId?: string } | null>(null);
  // C3 — version-history panel open/closed. The list query itself is
  // gated on this (enabled: historyOpen) so opening the builder never
  // fires a versions request the operator didn't ask for.
  const [historyOpen, setHistoryOpen] = useState(false);
  const [restoringVersionId, setRestoringVersionId] = useState<string | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  // "Reload theirs" / Discard: the saved copy is being fetched (the conflict
  // bar says so and its buttons wait), or the fetch failed (nothing changed).
  const [reloadingSaved, setReloadingSaved] = useState(false);
  const reloadingSavedRef = useRef(false);
  const [reloadFailed, setReloadFailed] = useState(false);

  const router = useRouter();

  // Every save failure is reported by the editor's own bar (or the conflict
  // bar), so these never also raise the global error toast: one message.
  const updateTemplate = useUpdateTemplate({ suppressGlobalError: true });
  const updateZonesApi = useUpdateTemplateZones({ suppressGlobalError: true });
  // 2026-12-12 — Save is ONE request (PUT /templates/:id/document). The web and
  // the API deploy separately: when the API answers that the route does not
  // exist, this session saves with the two requests above instead.
  const saveDocumentApi = useSaveTemplateDocument({ suppressGlobalError: true });
  const documentRouteMissingRef = useRef(false);
  // Work still running on the source, to be carried onto the copy once it has
  // opened (see the carry effect and upload-intent.ts CopyCarry).
  const pendingCarryRef = useRef<PendingCarry | null>(null);
  // Edits carried onto a copy that is being opened (see copyHandoff).
  const copyCarryRef = useRef<CopyEdits | null>(null);
  const createTemplate = useCreateTemplate({ suppressGlobalError: true });
  // Removes a half-made "Save as copy" (a page it could not get); the save
  // reports the failure itself, so no global toast.
  const deleteTemplateApi = useDeleteTemplate({ suppressGlobalError: true });
  // C3 — version history. isSystem templates never save, so they never
  // have versions; skip the request entirely for them.
  const versionsQuery = useTemplateVersions(template.id, { enabled: historyOpen && !template.isSystem });
  // A failed or blocked restore is reported in the history panel / the conflict bar.
  const restoreVersion = useRestoreTemplateVersion({ suppressGlobalError: true });
  // E3 (CRUSH Wave E, 2026-07-03) — the same express-lane hook the gallery
  // uses (see lib/put-on-screen.ts). `disabled` is always false here:
  // system templates already hide the CTA in BuilderToolbar (isSystem
  // gate), and there's no separate viewer-role check in the builder route
  // — a RESTRICTED_VIEWER never reaches BuilderShell at all (openInBuilder
  // / the V2 route both bounce viewers before mount).
  const { putOnScreen, puttingOnScreenId } = usePutOnScreen(routeParams?.schoolId);
  // 2026-12-11 — "Active · N screens" beside Save. The gallery's own usage
  // summary (one request, cached a minute, never polled): only PROVEN
  // schedule reach counts ('live'); unknown or merely in a playlist shows
  // nothing. It counts schedules, not what is on the glass.
  const usageSummary = useTemplateUsageSummary();
  const usage = template.isSystem ? null : deriveTemplateUsage(usageSummary.data, template.id);
  const scheduledScreens = usage?.kind === 'live' ? usage.screens : null;

  useEffect(() => {
    // 2026-12-13 (owner-reported bug) — opening the copy a "Save as copy" just
    // made: an edit made after the copy's last write is still only in the
    // store, and init() below replaces the store with the copy as saved.
    // Take it first; the effect after the autosave puts it back as unsaved work.
    const handoff = copyHandoff && copyHandoff.copyId === template.id ? copyHandoff : null;
    if (handoff) copyHandoff = null;
    const before = useBuilderStore.getState();
    if (handoff && !handoff.taken) {
      const fromSource = before.templateId === handoff.sourceId;
      handoff.taken = {
        edits: fromSource && before.editRev !== handoff.rev
          ? {
              zones: before.zones.map((z) => zoneOnCopy(z, handoff.pageIds)),
              meta: { ...before.meta, name: handoff.name },
              isTouchEnabled: before.isTouchEnabled,
              idleResetMs: before.idleResetMs,
            }
          : null,
        // 2026-12-14 — work still running on the source (an upload) follows
        // the unsaved work onto the copy (upload-intent.ts, CopyCarry): the
        // source's counters as it is left, recorded once the copy has opened.
        pending: fromSource
          ? {
              from: { templateId: before.templateId, loadEpoch: before.loadEpoch, bgIntent: before.bgIntent, zoneIntent: { ...before.zoneIntent } },
              sourceZoneIds: before.zones.map((z) => z.id),
            }
          : null,
      };
    }
    copyCarryRef.current = handoff?.taken?.edits ?? null;
    pendingCarryRef.current = handoff?.taken?.pending ?? null;
    init({
      id: template.id,
      isSystem: !!template.isSystem,
      zones: (template.zones || []).map(z => ({
        id: z.id || crypto.randomUUID(),
        name: z.name,
        widgetType: z.widgetType,
        x: z.x,
        y: z.y,
        width: z.width,
        height: z.height,
        zIndex: z.zIndex ?? 0,
        sortOrder: z.sortOrder ?? 0,
        defaultConfig: z.defaultConfig,
        // M0-7 (2026-09-12) — this line USED to be a hardcoded `false`, and
        // that single literal is what made "Lock" a session-only suggestion:
        // the flag now round-trips through TemplateZone.locked, so a reload
        // has to adopt the server's value instead of clearing it. `!!` keeps
        // a row written before the column existed (undefined) reading as
        // unlocked.
        locked: !!z.locked,
        touchAction: (z as any).touchAction ?? null,
        // Phase D2.5 — thread sceneId into the builder store. Pre-D2
        // zones have null and render in every scene (legacy/shared).
        sceneId: (z as any).sceneId ?? null,
      })),
      meta: {
        name: template.name,
        description: template.description || '',
        screenWidth: template.screenWidth,
        screenHeight: template.screenHeight,
        bgColor: template.bgColor || '',
        bgGradient: template.bgGradient || '',
        bgImage: template.bgImage || '',
        // Live data is not a template setting: it lives on the widgets
        // (lib/live-data/template-live-data.ts derives the picker from them).
      },
      // Phase D — thread the touch toggle + idle timer through init so
      // AI-generated templates (which ship isTouchEnabled=true) open
      // in the builder with the toggle ON. Functional audit caught
      // the omission: previously these were dropped on init, the
      // toolbar toggle was purely local, and saving never persisted
      // the value either (see handleSave below for the matching fix).
      isTouchEnabled: !!(template as any).isTouchEnabled,
      idleResetMs: (template as any).idleResetMs ?? undefined,
      scenes: template.scenes ?? [],
      // Wave C (2026-07-02) — thread the server's updatedAt through so
      // the draft-recovery restore bar (isDraftNewer) and the Save
      // staleness guard (handleSave sends this back as
      // expectedUpdatedAt) both have a baseline the moment the builder
      // opens, not just after the first save in THIS session.
      updatedAt: template.updatedAt ?? null,
    });
    // Bug hunt (2026-07-03) — this effect used to depend on the WHOLE
    // `template` object ([template, init]). Every Save bumps the row's
    // updatedAt, so the invalidation-driven refetch that follows a save
    // resolves to a NEW `template` object reference a few hundred ms
    // later — which re-ran this effect and unconditionally reset
    // zones/meta/isDirty/past/future via init(), silently discarding
    // whatever the operator typed in that window AND wiping undo/redo.
    // No restore bar caught it because the (correct) draft-recovery
    // effect below is already keyed on `template.id`, not `template`;
    // this was the one init effect still keyed on object identity.
    // Keying on `template.id` mirrors that sibling effect: init() only
    // (re)runs on first mount or when the operator actually switches to
    // a different template, never on a same-id refetch. External-change
    // detection is NOT lost by this — it never lived here. The server
    // independently re-validates staleness on every Save via
    // `expectedUpdatedAt: state.serverUpdatedAt` (see handleSave above),
    // which is populated once at init and again after every successful
    // save/reload-theirs (setServerUpdatedAt) — a concurrent edit from
    // another device is still caught at Save time regardless of whether
    // this effect re-fires on a same-id refetch.
    // React Strict Mode runs this effect a second time at once: the hand-off
    // is offered to that run, and dropped on the next tick otherwise (a real
    // unmount — leaving the copy — must not carry anything onto a later open).
    return () => {
      if (!handoff) return;
      copyHandoff = handoff;
      setTimeout(() => { if (copyHandoff === handoff) copyHandoff = null; }, 0);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [template.id, init]);

  // C1 — on open, check for a local draft that's NEWER than the server's
  // last known save. Runs once per template.id (not on every `template`
  // object identity change, which can happen from React Query refetches
  // that don't actually change which template is open) so re-fetching
  // the same template mid-session doesn't re-pop a bar the operator
  // already dismissed. A starter (system template) is included: its edits
  // are unsaved work until "Save to my templates" has made the copy, and a
  // restored draft is saved the same way (as the operator's own copy).
  //
  // 2026-12-12 (owner-reported) — what is offered is decided against the saved
  // copy the draft was BASED on, not only two clocks, and a draft another open
  // tab is still writing is that tab's, never offered here (and re-checked as
  // the other tabs answer).
  useEffect(() => {
    setRestorePagesNotice(null);
    // 2026-12-13 — the route can move to another template without this
    // component remounting ("Restore as a copy" opens the copy). That is a
    // new writing session: otherwise the draft left on the FIRST template
    // would count as this session's own when it is reopened, and never be
    // offered back.
    if (draftsTemplateIdRef.current !== null && draftsTemplateIdRef.current !== template.id) sessionIdRef.current = newSessionId();
    draftsTemplateIdRef.current = template.id;
    const sessionId = sessionIdRef.current;
    // The person became known during this session (a remembered sign-in
    // restores the account after the first render): this session's draft so
    // far was written under no person. It moves to the person's own id and
    // owner — written and read back first, the old copy removed only then —
    // so the work is theirs and is never left where nobody is offered it.
    const writtenUnder = draftsWrittenUnderRef.current;
    draftsWrittenUnderRef.current = { id: draftsId, owner: draftOwnerId };
    if (writtenUnder && writtenUnder.templateId === template.id && draftOwnerId && (writtenUnder.id !== draftsId || !writtenUnder.owner)) {
      const fromKey = sessionDraftKey(writtenUnder.id, sessionId);
      const earlier = readDraftByKey(fromKey);
      if (earlier && !earlier.owner) {
        const moved = writeSessionDraft({ ...earlier, templateId: draftsId, owner: draftOwnerId, sessionId });
        if (moved.ok && fromKey !== sessionDraftKey(draftsId, sessionId)) removeDraftByKey(fromKey);
      }
    }
    if (draftsWrittenUnderRef.current) draftsWrittenUnderRef.current = { ...draftsWrittenUnderRef.current, templateId: template.id };
    pruneDrafts();
    const refresh = (live: string[]) => {
      const serverUpdatedAt = useBuilderStore.getState().serverUpdatedAt ?? template.updatedAt ?? null;
      setDraftOffers((prev) => {
        const next = offerableDrafts(draftsReadIds, serverUpdatedAt, { ownSessionId: sessionId, liveSessionIds: live, owner: draftOwnerId });
        // Once shown, an offer only ever goes away (answered, or its tab turned
        // out to be alive): nothing new appears under the operator's pointer.
        return prev === INITIAL_OFFERS ? next : prev.filter((o) => next.some((n) => n.key === o.key));
      });
    };
    offersRevRef.current = useBuilderStore.getState().editRev;
    setDraftOffers(INITIAL_OFFERS);
    const presence = createTabPresence(draftsId, sessionId, {
      change: (others) => { setOtherTabs(others.length); setLiveElsewhere(new Set(others)); refresh(others); },
      savedElsewhere: () => setSavedElsewhere(true),
    });
    presenceRef.current = presence;
    refresh(presence.others());
    const onVisible = () => { if (document.visibilityState === 'visible') presence.ping(); };
    const onPageHide = () => presence.close();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('pagehide', onPageHide);
      presence.close();
      presenceRef.current = null;
      setOtherTabs(0);
      setLiveElsewhere(new Set<string>());
      setSavedElsewhere(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [template.id, draftsId, draftOwnerId, draftsReadKey]);

  // C1 — the autosave scheduler: a debounced (~3s idle) + max-interval
  // (~30s under continuous activity) local-only mirror of the dirty
  // builder state. Subscribes to the SAME store the canvas/undo stack
  // reads but only ever calls `.getState()` — never a store action —
  // so it structurally cannot push a history entry or touch
  // activeTransaction (see autosave-draft.ts header + the c1 spec's
  // "NEVER touches store history/transactions" suite). Recreated only
  // when the open template changes; disposed on unmount/template swap
  // so no stale timer outlives the builder session.
  useEffect(() => {
    // A starter is mirrored too: until its copy exists on the server with the
    // edits in it, this device is the only place they are kept.
    const scheduler = createAutosaveScheduler((): SessionDraft | null => {
      const s = useBuilderStore.getState();
      // 2026-12-02 — nothing unsaved, nothing to keep. A write armed by an
      // edit used to fire AFTER the Save that covered it (Save clears the
      // draft, the 3 s timer then wrote a fresh one), so the next open showed
      // "unsaved changes … tab closed or crashed" over a fully saved template.
      if (!s.isDirty) return null;
      // 2026-12-13 (owner-reported) — text still being typed on the canvas is
      // part of the draft, so a reload or a crash offers it back.
      const typing = s.textInProgress?.zoneId && s.textInProgress.config ? s.textInProgress : null;
      return {
        templateId: draftsTargetRef.current.id, owner: draftsTargetRef.current.owner ?? undefined,
        savedAt: Date.now(),
        zones: typing ? s.zones.map((z) => (z.id === typing.zoneId ? { ...z, defaultConfig: typing.config as Record<string, unknown> } : z)) : s.zones,
        meta: s.meta,
        isTouchEnabled: s.isTouchEnabled,
        idleResetMs: s.idleResetMs,
        // 2026-12-12 — whose draft this is, and which saved copy it sits on.
        sessionId: sessionIdRef.current,
        baseUpdatedAt: s.serverUpdatedAt,
        pages: draftPages(s.scenes),
      };
    }, (draft: SessionDraft) => {
      // 2026-12-14 (an owner-reported defect) — a write that could not be kept
      // is said while it matters (a standing notice), and a later one that
      // lands takes the notice away.
      const result = writeSessionDraft(draft);
      setBackupProblem(result.ok ? null : result.reason);
      return result; // a write that was not kept is written again on page-leave
    });
    // Fire on every store change, but only actually schedule a write
    // when there are real unsaved edits (isDirty) — a clean template
    // sitting open shouldn't churn localStorage on selection/zoom/pan
    // changes, none of which touch isDirty.
    const unsub = useBuilderStore.subscribe((state, prev) => {
      if (state.isDirty && (state.zones !== prev.zones || state.meta !== prev.meta || state.isTouchEnabled !== prev.isTouchEnabled || state.idleResetMs !== prev.idleResetMs || (state.textInProgress !== prev.textInProgress && !!(state.textInProgress?.config || prev.textInProgress?.config)))) {
        scheduler.notifyChange();
      }
      // Typing that was cancelled (Escape) and was the only unsaved thing:
      // its draft goes too, so a reopen does not offer text that was undone.
      if (prev.textInProgress && !state.textInProgress && prev.isDirty && !state.isDirty) {
        clearSessionDraft(draftsTargetRef.current.id, sessionIdRef.current);
      }
      // 2026-12-15 (defect found in review) — Undo or Redo landed on the saved
      // copy: nothing is unsaved, so this session keeps no draft of it (the
      // work it held is in the redo stack; a reopen must not offer it as
      // unsaved). A pending timer writes nothing for a clean design.
      if (state.cleanByHistory !== prev.cleanByHistory && !state.isDirty) {
        clearSessionDraft(draftsTargetRef.current.id, sessionIdRef.current);
      }
      // Nothing unsaved any more (saved, or the last change undone): nothing
      // is waiting to be backed up.
      if (prev.isDirty && !state.isDirty) setBackupProblem(null);
    });
    // 2026-12-14 — the page going away (a reload, a closed tab) writes the
    // unsaved design at once: work that landed in the last three seconds (a
    // late upload included) is what a reload offers back, never the older
    // draft before it. 2026-12-15 — and when the last timed write failed (a
    // full store), written again even though no timer is pending.
    const onPageHide = () => scheduler.flushPending();
    window.addEventListener('pagehide', onPageHide);
    // 2026-12-14 (found by the seeded lost-work hunt) — and so does the tab
    // going to the background. A phone that switches apps sends no `pagehide`,
    // and the system may close the tab later without any event at all: this
    // is the last moment the page is sure to run. Nothing pending and the last
    // write kept, nothing written — coming back and going away again costs no
    // write.
    const onHidden = () => { if (document.visibilityState === 'hidden') scheduler.flushPending(); };
    document.addEventListener('visibilitychange', onHidden);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      document.removeEventListener('visibilitychange', onHidden);
      unsub();
      scheduler.dispose();
      setBackupProblem(null);
    };
    // Not re-made when the person becomes known: a write already pending
    // would be dropped with the old scheduler. It reads where to write, and
    // whose it is, at the moment it writes (draftsTargetRef).
  }, [template.id]);

  // 2026-12-13 (owner-reported bug) — the edits made while a copy was being
  // opened go onto the copy as UNSAVED work: dirty (the next Save writes them,
  // guarded by the copy's revision), one undo step back to the copy as saved,
  // and kept as this session's draft by the autosave above (declared first, so
  // it is already listening).
  useEffect(() => {
    const carry = copyCarryRef.current;
    copyCarryRef.current = null;
    if (carry) useBuilderStore.getState().replaceDocument(carry);
    const pending = pendingCarryRef.current;
    pendingCarryRef.current = null;
    if (pending) {
      // The copy's widgets: the source's own ids when the edits were carried
      // over (replaceDocument above keeps them), else the copy as saved — the
      // same widgets in the same order (the copy was written in that order).
      const now = useBuilderStore.getState();
      const saved = carry ? null : [...(template.zones || [])].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)).map((z) => z.id);
      const zoneIds = new Map<string, string>();
      if (carry) {
        for (const id of pending.sourceZoneIds) if (now.zones.some((z) => z.id === id)) zoneIds.set(id, id);
      } else if (saved && saved.length === pending.sourceZoneIds.length) {
        pending.sourceZoneIds.forEach((id, i) => { if (saved[i]) zoneIds.set(id, saved[i] as string); });
      }
      noteCarriedToCopy({
        from: pending.from,
        to: { templateId: now.templateId, loadEpoch: now.loadEpoch, bgIntent: now.bgIntent, zoneIntent: { ...now.zoneIntent } },
        zoneIds,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [template.id]);

  // 2026-12-14 — the builder stops showing this design (it left the builder,
  // or opened another design): nothing still running may write into it
  // (upload-intent.ts). A copy opened by "Save as copy" takes its share above.
  useEffect(() => () => noteDesignClosed(template.id), [template.id]);

  // "Browse all widgets instead" on the Properties panel's Make-it-live control
  // (template-import Package D, 2026-09-15). The curated six live widgets must
  // never be the only way to reach the full library, and `panel` is THIS
  // component's own local UI state — so Properties asks for the switch the same
  // way the builder already asks for a field jump, with a CustomEvent.
  //
  // The zone id then rides to the picker as a PROP, not a second event, because
  // VariantPicker is not mounted when the request is made: it only exists while
  // `panel === 'widgets'`, so a listener inside it could never hear the event
  // that is about to mount it.
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<OpenWidgetLibraryDetail>).detail;
      if (!detail?.zoneId) return;
      setReplaceZoneId(detail.zoneId);
      setPanel('widgets');
    };
    window.addEventListener(OPEN_WIDGET_LIBRARY_EVENT, handler);
    return () => window.removeEventListener(OPEN_WIDGET_LIBRARY_EVENT, handler);
  }, []);

  // The pre-arm covers ONE visit to the widgets panel. Leaving it drops the
  // request, so coming back to WIDGETS by hand later is the plain ADD default.
  useEffect(() => {
    if (panel !== 'widgets') setReplaceZoneId(null);
  }, [panel]);

  useEffect(() => {
    return useBuilderStore.subscribe((state, prev) => {
      // 2026-05-03 — operator: "When I select a widget on the canvas it
      // should take me to Properties on the left toolbar automatically."
      // Old condition only fired on 0 → N transitions, so clicking a
      // *different* zone (N → N) didn't reopen the properties panel
      // when the operator was on Widgets / Layers / Brand. Now: any
      // change in the selected-zone identity that lands on a non-empty
      // selection switches to Properties. Compare by joined id-list so
      // toggling between two zones still triggers the switch.
      // Phase 2 (2026-09-11) — THE EMPTY-PANEL CHAIN, link 3 of 4.
      //
      // This used to key off the selected-id list alone, and that is the
      // wrong signal. A new template seeds ONE `EMPTY` placeholder which the
      // bottom bar auto-selects; filling it with the first widget REUSES that
      // zone id, so `nowKey === prevKey` and this returned early. The rail sat
      // on the widget catalogue, the freshly-added widget had no visible
      // editor, and clicking it on the canvas re-selected the same id and was
      // swallowed by the same guard. Operator: "added the first widget and i
      // cant edit anything on it."
      //
      // `selectionEpoch` is bumped by the gestures that MEAN "open this
      // widget's editor" — a canvas/layers click (even a re-click) and a
      // picker tile that fills or replaces a zone. Identity is still honoured
      // so nothing that used to flip stops flipping.
      const nowKey = state.selectedIds.join(',');
      const prevKey = prev.selectedIds.join(',');
      const intentBumped = state.selectionEpoch !== prev.selectionEpoch;
      if (state.selectedIds.length === 0 || (nowKey === prevKey && !intentBumped)) return;
      // Codex T01 (2026-09-13): a selection made FROM a panel (a Layers row, a
      // Review "locate") must not throw the operator out of that panel.
      if (state.selectionSource === 'panel') return;
      // Phase 2 (2026-09-11) — THE EMPTY-PANEL CHAIN, link 2 of 4.
      //
      // Creating a template seeds ONE full-screen zone of widgetType `EMPTY`,
      // and the bottom bar auto-selects a sole zone on load. That selection
      // used to land here and flip a BRAND-NEW template onto Properties — a
      // panel whose entire job is editing a widget that does not exist yet —
      // while the widgets panel behind it locked its filter to `EMPTY`, for
      // which zero variants are registered. Net effect for a first-time
      // operator: the builder opened on a properties form for nothing, and
      // clicking WIDGETS showed an empty grid. That cost a customer demo.
      //
      // An untouched placeholder is not a widget, so it does not get the
      // widget editor. A blank template opens on WIDGETS and STAYS there —
      // empty canvas → content picker, which is what Canva does. Selecting a
      // REAL widget still jumps to Properties exactly as before.
      const sel = state.selectedIds;
      const onlyPlaceholder =
        sel.length === 1 && state.zones.find((z) => z.id === sel[0])?.widgetType === 'EMPTY';
      if (onlyPlaceholder) return;
      setPanel('properties');
    });
  }, []);

  const handleSave = useCallback(async (opts?: SaveRequest) => {
    commitPendingFieldEdits(); // a focused field's typed value is part of this save
    if (saveInFlightRef.current) { saveRequestedRef.current = opts ?? {}; return; }
    // 2026-12-15 (a defect found in review) — a save whose write got no answer
    // and could not be read back is judged before anything else is sent:
    // "Check again", or the next Save, reads the template back first (below).
    // The conflict bar's "Overwrite" is the operator's informed choice: it goes.
    if (opts?.overwrite) { unconfirmedSaveRef.current = null; setSaveUnconfirmed(null); }
    const unconfirmed = unconfirmedSaveRef.current?.templateId === template.id ? unconfirmedSaveRef.current : null;
    // 2026-12-14 (owner-reported defect) — nothing unsaved, nothing sent: a
    // save of an unchanged design used to cost a version every time, and five
    // Ctrl+S replaced the whole history with copies (save-request.ts). The key
    // press still gets its answer: the same "Saved" a save that went shows.
    if (!unconfirmed && !saveHasWork(useBuilderStore.getState(), opts)) {
      setSaveStatus('saved');
      setTimeout(() => setSaveStatus((s) => (s === 'saved' ? 'idle' : s)), 2500);
      return;
    }
    saveInFlightRef.current = true;
    lastSaveOpRef.current = { kind: 'save' };
    setSaveStatus('saving');
    setSaveError(undefined);
    setSaveConflict(null);
    setSaveUnconfirmed(null);
    // The design this save is for. If another design is open by the time it
    // answers (or the builder left it), the answer is not written into that
    // one: neither its clean state nor its save baseline (upload-intent.ts).
    const design = beginDesignWork();
    // The revision this save is a snapshot OF, and exactly what it sent (set
    // below, by the write or by the unconfirmed save it turns out to be).
    let revAtStart = 0;
    let sentKey = '';
    // This save's guarded write, for "could not confirm" if it gets no answer.
    let pending: { templateId: string; named: string; sent: SentDesign; sentKey: string; revAtStart: number } | null = null;
    try {
      let result: any;
      let saved = false;
      if (unconfirmed) {
        // 2026-12-15 — the earlier save got no answer and could not be read
        // back. Read now and judge it before anything is sent (guarded-write.ts):
        // still at the revision it named → it did not land, this save goes as
        // usual; moved and holding exactly what it sent → it landed, the read is
        // its answer; moved and different → the conflict bar; unreadable → still
        // cannot tell.
        let now: unknown;
        try {
          now = await apiFetch(`/templates/${template.id}`);
        } catch {
          throw new WriteUnconfirmed();
        }
        const verdict = judgeUnanswered(unconfirmed.named, now, (n) => designMatches(n, unconfirmed.sent));
        if (verdict.kind === 'unknown') throw new WriteUnconfirmed();
        unconfirmedSaveRef.current = null;
        if (verdict.kind === 'changed') throw staleError(verdict.revision);
        if (verdict.kind === 'landed') {
          result = now;
          saved = true;
          revAtStart = unconfirmed.revAtStart;
          sentKey = unconfirmed.sentKey;
        } else if (!saveHasWork(useBuilderStore.getState(), opts)) {
          // It did not land, and nothing is unsaved now: nothing to send.
          setSaveStatus('idle');
          return;
        }
      }
      if (!saved) {
        const state = useBuilderStore.getState();
        // The revision this save is a snapshot OF. Edits that land while the save
        // is in flight advance it, and then this save must not mark the
        // template clean or throw away the draft (see markClean(rev)).
        revAtStart = state.editRev;
        // C2 — the guard the client sends back. "Overwrite" (the explicit
        // choice on the conflict bar) omits it entirely so the retry
        // behaves exactly like a pre-C2 client: a deliberate, informed
        // blind write, not a silent one.
        const expectedUpdatedAt = opts?.overwrite ? undefined : (state.serverUpdatedAt ?? undefined);
        // Exactly what is sent is what the saved copy records (save-request.ts):
        // Undo or Redo that lands back on it is "nothing unsaved".
        const body = designSaveBody(state);
        sentKey = savedCopyKey(state);
        const settings = { id: template.id, ...body.settings };
        const zones = body.zones;
        const sent: SentDesign = { settings, zones };
        if (expectedUpdatedAt) pending = { templateId: template.id, named: expectedUpdatedAt, sent, sentKey, revAtStart };
        // 2026-12-15 (a defect found in review) — a write that names the
        // revision is never sent again blind: when it gets no answer, the
        // template is read back and judged (guarded-write.ts). It used to be
        // resent with the old revision; when the first had landed the server
        // refused it as stale and the conflict bar said somebody else had saved.
        const readBack = () => apiFetch(`/templates/${template.id}`);
        const write = <T,>(named: string | undefined, send: () => Promise<T>, holds: (now: unknown) => boolean): Promise<T | unknown> => (named
          ? writeGuarded({ named, send, readBack, holds, unansweredBefore: !!unconfirmed }).then((r) => r.answer)
          : send());
        // 2026-12-12 (owner-reported) — settings and layout in ONE request, one
        // transaction, one revision, guarded at commit. A failure writes nothing,
        // so "Try again" re-sends the same baseline safely, and there is no
        // half-saved template for a second editor to open into.
        if (!documentRouteMissingRef.current) {
          try {
            result = await write(expectedUpdatedAt, () => saveDocumentApi.mutateAsync({ ...settings, zones, expectedUpdatedAt, ...saveRequestBody(opts) } as any), (n) => designMatches(n, sent));
            saved = true;
          } catch (err: any) {
            // An API older than the route (deploy skew): a 404/405 that is not
            // the template's own "not found". Anything else is this save's answer.
            const missingRoute = (err?.status === 404 || err?.status === 405) && err?.code !== 'TEMPLATE_NOT_FOUND';
            if (!missingRoute) throw err;
            documentRouteMissingRef.current = true;
          }
        }
        if (!saved) {
          // The two-request save, for an API without the document route.
          const metaResult: any = await write(expectedUpdatedAt, () => updateTemplate.mutateAsync({ ...settings, expectedUpdatedAt } as any), (n) => settingsMatch(n, settings));
          const settingsAt = typeof metaResult?.updatedAt === 'string' ? metaResult.updatedAt : undefined;
          if (settingsAt && designStillOpen(design)) {
            // The server now holds THIS session's settings: that revision is the
            // baseline from here on, so a "Try again" after a failed layout write
            // is not a conflict with ourselves (owner-reported), and this
            // session's draft sits on it (a reopen offers it as unsaved work).
            setServerUpdatedAt(settingsAt);
            restampSessionDraft(draftsId, sessionIdRef.current, settingsAt);
          }
          if (settingsAt) pending = { templateId: template.id, named: settingsAt, sent, sentKey, revAtStart };
          // Guarded with the revision the settings write returned: it cannot
          // self-409, and another tab's write landing in between is a 409
          // instead of a silent interleave (Codex T10, 2026-09-13).
          result = await write(settingsAt, () => updateZonesApi.mutateAsync({ id: template.id, zones, expectedUpdatedAt: settingsAt }), (n) => designMatches(n, sent));
        }
      }
      if (!designStillOpen(design)) {
        // Saved — for a design no longer on screen: nothing is written into
        // the one open now. (Its draft, if any, is left: reopening it offers
        // the same work, never less.)
        setSaveStatus('idle');
        onSaved(result);
        return;
      }
      const editsDuringSave = useBuilderStore.getState().editRev !== revAtStart;
      if (editsDuringSave) {
        // Newer edits exist: the template stays dirty, the draft stays, and a
        // follow-up save runs as soon as this one settles (finally below).
        saveRequestedRef.current = saveRequestedRef.current ?? {};
      } else {
        markClean(revAtStart);
      }
      // 2026-12-12 (owner-reported) — "Saved" means the server holds exactly
      // what is on screen. With newer edits waiting for the follow-up save
      // the chip stays on "Saving…"; it used to flash "Saved" here.
      setSaveStatus(editsDuringSave ? 'saving' : 'saved');
      setLastSavedAt(Date.now());
      // C1 — the server now has this state; the local safety net for
      // it is stale the instant Save succeeds. Clearing here (not just
      // on unmount) means a crash 1ms later has nothing wrong to
      // "recover" back into. (Not while newer edits exist — see editsDuringSave.)
      // 2026-12-12 (owner-reported) — only THIS session's draft: another tab's
      // unsaved work on the same template is not this save's to delete.
      if (!editsDuringSave) clearSessionDraft(draftsId, sessionIdRef.current);
      // A recovery offer still on screen was made against the copy this save
      // just replaced: it is withdrawn (its Restore would put older work over
      // the save). What a version restore kept stays until it is answered.
      // 2026-12-14 (an owner-reported defect) — only the offers the operator
      // actually had in front of them (on the bar with buttons) are passed
      // over. One that was never shown stays offered, now older than this save.
      setDraftOffers((prev) => {
        const shown = new Set(prev.slice(0, MAX_OFFERS_SHOWN).map((o) => o.key));
        for (const o of prev) if (shown.has(o.key) && o.draft.kind !== 'replaced') markDraftPassedOver(o.key);
        return prev
          .filter((o) => o.draft.kind === 'replaced' || !shown.has(o.key))
          .map((o) => (o.draft.kind === 'replaced' ? o : { ...o, standing: 'diverged' as const }));
      });
      presenceRef.current?.announceSaved();
      // C2 — this save's result is the new baseline for the NEXT
      // save's guard (and for isDraftNewer, if a fresh draft starts
      // accumulating right after).
      if (result && typeof (result as any).updatedAt === 'string') {
        setServerUpdatedAt((result as any).updatedAt);
      }
      // The server now holds what this save sent. If the canvas is no longer
      // that (an Undo landed while the save was out), it is unsaved again.
      useBuilderStore.getState().noteSavedCopy(sentKey, useBuilderStore.getState().serverUpdatedAt);
      onSaved(result);
      if (!editsDuringSave) setTimeout(() => setSaveStatus((s) => (s === 'saved' ? 'idle' : s)), 2500);
    } catch (err: any) {
      // 2026-12-15 — no answer, and the template could not be read back: the
      // editor cannot tell whether this save landed. It says so (never that
      // somebody else saved), sends nothing more, and the next Save or "Check
      // again" judges it first.
      if (err instanceof WriteUnconfirmed) {
        unconfirmedSaveRef.current = unconfirmed ?? pending;
        setSaveStatus('idle');
        setSaveUnconfirmed(unconfirmedSaveRef.current ? { templateId: template.id, kind: 'save' } : null);
        return;
      }
      // C2 — a 409 from either PUT means someone else saved since we
      // loaded/last-saved. Surface the conflict bar instead of the
      // generic error chip so the operator gets an actionable choice
      // (Reload theirs / Overwrite) rather than a bare "save failed."
      if (err?.status === 409 && err?.code === 'TEMPLATE_STALE') {
        const serverUpdatedAt = err?.body?.serverUpdatedAt;
        setSaveStatus('idle');
        setSaveConflict({ serverUpdatedAt: typeof serverUpdatedAt === 'string' ? serverUpdatedAt : new Date().toISOString() });
        return;
      }
      setSaveStatus('error');
      setSaveError(saveErrorText(err));
    } finally {
      saveInFlightRef.current = false;
      const again = saveRequestedRef.current;
      if (again) { saveRequestedRef.current = null; void handleSaveRef.current?.(again); }
    }
  }, [template.id, draftsId, updateTemplate, updateZonesApi, saveDocumentApi, markClean, onSaved, setServerUpdatedAt, saveErrorText]);

  // C1 — the operator's response to the draft-recovery bar.
  //
  // 2026-12-12 (owner-reported) — restoring a draft is ONE undoable step
  // (replaceDocument): it used to reset the undo history, so work done since
  // the editor reopened was replaced with no way back. It also re-reads the
  // draft (an offer whose draft is gone restores nothing), and says so first
  // when the design changed after the offer appeared.
  const handleRestoreDraft = useCallback(async (offer: DraftOffer) => {
    const draft = readDraftByKey(offer.key);
    if (!draft) {
      setDraftOffers((prev) => prev.filter((o) => o.key !== offer.key));
      return;
    }
    const before = useBuilderStore.getState();
    if (before.isDirty || before.editRev !== offersRevRef.current) {
      const ok = await appConfirm({
        title: tRecovery('replaceNewerTitle'),
        message: tRecovery('replaceNewerBody'),
        tone: 'warn',
        confirmLabel: tRecovery('restore'),
        cancelLabel: tRecovery('keepEditing'),
      });
      if (!ok) return;
    }
    // 2026-12-12 (owner-reported) — the restored draft carries the revision
    // it was BASED on as the save baseline. It used to keep the copy just
    // loaded, so a `diverged` draft's next ordinary Save passed the stale-write
    // check and replaced the newer saved work unseen; now that Save is refused
    // and the conflict bar asks (Overwrite, or Reload theirs). Undo puts the
    // loaded copy's baseline back with the loaded copy.
    const baseline = saveBaselineFor(draft, before.serverUpdatedAt);
    // 2026-12-13 — the copy may name pages that are gone (deleted, or removed
    // by a version restore) or that were made again under a new id. Nothing is
    // dropped and nothing moves without a word: what goes where is said first.
    const fit = fitZonesToPages(draft.zones as Zone[], draft.pages, before.scenes);
    const said = [
      fit.rejoined > 0 ? tRecovery('draftPagesRejoin', { count: fit.rejoined, names: fit.rejoinedNames.join(', ') }) : '',
      fit.toShared > 0
        ? (fit.goneNames.length > 0
          ? tRecovery('draftPagesShared', { count: fit.toShared, names: fit.goneNames.join(', ') })
          : tRecovery('draftPagesSharedUnnamed', { count: fit.toShared }))
        : '',
      fit.linksCleared > 0 ? tRecovery('draftLinksCleared', { count: fit.linksCleared }) : '',
    ].filter(Boolean);
    if (said.length > 0) {
      const ok = await appConfirm({
        title: tRecovery('draftPagesTitle'),
        message: said.join(' '),
        tone: 'warn',
        confirmLabel: tRecovery('draftPagesConfirm'),
        cancelLabel: tRecovery('keepEditing'),
      });
      if (!ok) return;
    }
    // 2026-12-14 (a sibling of an owner-reported defect) — unsaved work on the
    // canvas is kept on this device, verified, before the restored changes
    // replace it; if it cannot be kept, nothing is replaced unless the
    // operator says, in so many words, to lose it.
    const current = useBuilderStore.getState();
    let keptCurrent: StoredDraft | null = null;
    if (current.isDirty) {
      const copy = writeKeptCopy({
        templateId: draftsId, owner: draftOwnerId ?? undefined, savedAt: Date.now(), zones: current.zones, meta: current.meta,
        isTouchEnabled: current.isTouchEnabled, idleResetMs: current.idleResetMs,
        sessionId: sessionIdRef.current, baseUpdatedAt: current.serverUpdatedAt, replacedBy: 'draft',
        pages: draftPages(current.scenes),
      });
      if (copy.ok) keptCurrent = { key: copy.key, draft: copy.draft };
      else {
        const answer = await askWhenCopyFails(tRecovery, 'draft', copy.reason);
        if (answer === 'confirm') void handleSaveAsRef.current?.();
        if (answer !== 'alternate') return;
      }
    }
    useBuilderStore.getState().replaceDocument({
      zones: fit.zones.map((z) => ({ ...z })),
      meta: draft.meta as Partial<ReturnType<typeof useBuilderStore.getState>['meta']>,
      isTouchEnabled: draft.isTouchEnabled,
      idleResetMs: draft.idleResetMs,
    }, baseline === before.serverUpdatedAt ? undefined : { serverUpdatedAt: baseline, undoBaseline: before.serverUpdatedAt });
    // The restored work is this session's unsaved work now: written under this
    // session's key FIRST, then the old entry goes — never a moment with neither.
    const now = useBuilderStore.getState();
    const adopted = writeSessionDraft({
      templateId: draftsId, owner: draftOwnerId ?? undefined,
      savedAt: Date.now(),
      zones: now.zones,
      meta: now.meta,
      isTouchEnabled: now.isTouchEnabled,
      idleResetMs: now.idleResetMs,
      sessionId: sessionIdRef.current,
      baseUpdatedAt: now.serverUpdatedAt,
      pages: draftPages(now.scenes),
    });
    if (adopted.ok) removeDraftByKey(offer.key);
    offersRevRef.current = now.editRev;
    const keptOffer = keptCurrent ? { ...keptCurrent, standing: draftStanding(keptCurrent.draft, before.serverUpdatedAt) } : null;
    setDraftOffers((prev) => [...(keptOffer ? [keptOffer] : []), ...prev.filter((o) => o.key !== offer.key)]);
  }, [template.id, draftsId, draftOwnerId, tRecovery]);

  const handleDiscardDraft = useCallback((offer: DraftOffer) => {
    removeDraftByKey(offer.key);
    setDraftOffers((prev) => prev.filter((o) => o.key !== offer.key));
  }, []);

  // 2026-12-14 — Discard from the full "Kept on this device" list. It is the
  // only thing that deletes a kept draft, and for one the operator has never
  // been shown it asks first.
  const handleDiscardKept = useCallback(async (offer: DraftOffer, opts: { neverShown: boolean }) => {
    if (opts.neverShown) {
      const ok = await appConfirm({
        title: tRecovery('discardUnseenTitle'),
        message: tRecovery('discardUnseenBody', { age: ageText(offer.draft.savedAt) }),
        tone: 'warn',
        confirmLabel: tRecovery('discardUnseenConfirm'),
        cancelLabel: tRecovery('keepEditing'),
      });
      if (!ok) return false;
    }
    handleDiscardDraft(offer);
    return true;
  }, [tRecovery, ageText, handleDiscardDraft]);
  // How many entries this device keeps for the design (a key count): shown on
  // the bar's "Show everything" and in History. Re-counted when either opens
  // and when the offers change.
  const keptCount = useKeptCount(draftsReadIds, draftOffers, historyOpen, keptListOpen, draftOwnerId);

  // C2 — "Reload theirs": pull the current server row and adopt it,
  // replacing the operator's local edits (they explicitly chose this over
  // Overwrite). Also Discard's second half (`discard: true`).
  //
  // 2026-12-12 (owner-reported: a slow reload replaced words typed after the
  // click, cleared the draft, and Undo did not bring them back) —
  //   - the bar says the saved copy is loading and its buttons wait;
  //   - edits made while the request was out are not replaced without asking;
  //   - the replacement is ONE undo step (replaceDocument, not init), and Undo
  //     also puts back the save baseline those edits were made on, so the next
  //     ordinary Save cannot replace the copy just loaded unseen;
  //   - from the conflict bar, the unsaved work is first kept on this device
  //     and offered back (Discard means "throw it away": Undo only);
  //   - this session's draft goes only once that work is held elsewhere;
  //   - a failed request changes nothing and says so.
  const handleReloadTheirs = useCallback(async (opts?: { discard?: boolean }) => {
    if (reloadingSavedRef.current) return;
    reloadingSavedRef.current = true;
    setReloadingSaved(true);
    setReloadFailed(false);
    const revAtClick = useBuilderStore.getState().editRev;
    // The saved copy replaces THIS design only — never another design opened
    // while it was being fetched, or one the builder left (upload-intent.ts).
    const design = beginDesignWork();
    try {
      const fresh = await apiFetch<Template>(`/templates/${template.id}`);
      if (!designStillOpen(design)) return;
      if (useBuilderStore.getState().editRev !== revAtClick) {
        const ok = await appConfirm({
          title: tRecovery('reloadEditedTitle'),
          message: tRecovery('reloadEditedBody'),
          tone: 'warn',
          confirmLabel: tRecovery('reloadReplace'),
          cancelLabel: tRecovery('keepEditing'),
        });
        if (!ok || !designStillOpen(design)) return;
      }
      // 2026-12-14 (an owner-reported defect) — the unsaved work is replaced
      // only once a copy of it is verified on this device (written and read
      // back), or the operator says, in so many words, to lose it. A copy that
      // cannot be kept changes nothing and asks why-and-what-now.
      let store = useBuilderStore.getState();
      let kept: StoredDraft | null = null;
      let discarded = !!opts?.discard;
      if (!opts?.discard && store.isDirty) {
        const copy = writeKeptCopy({
          templateId: draftsId, owner: draftOwnerId ?? undefined, savedAt: Date.now(), zones: store.zones, meta: store.meta,
          isTouchEnabled: store.isTouchEnabled, idleResetMs: store.idleResetMs,
          sessionId: sessionIdRef.current, baseUpdatedAt: store.serverUpdatedAt, replacedBy: 'saved-copy',
          pages: draftPages(store.scenes),
        });
        if (copy.ok) kept = { key: copy.key, draft: copy.draft };
        else {
          const answer = await askWhenCopyFails(tRecovery, 'reload', copy.reason);
          if (answer === 'confirm') void handleSaveAsRef.current?.();
          if (answer !== 'alternate' || !designStillOpen(design)) return;
          discarded = true;
          store = useBuilderStore.getState();
        }
      }
      // The saved copy's pages come with it, in the same step (replaceDocument
      // starts a fresh history if the set of pages changed: see there).
      store.replaceDocument({
        zones: (fresh.zones || []).map((z) => ({ ...z, locked: !!z.locked })), // M0-7: adopt the server's lock, don't clear it
        meta: {
          name: fresh.name,
          description: fresh.description || '',
          screenWidth: fresh.screenWidth,
          screenHeight: fresh.screenHeight,
          bgColor: fresh.bgColor || '',
          bgGradient: fresh.bgGradient || '',
          bgImage: fresh.bgImage || '',
        },
        isTouchEnabled: !!(fresh as any).isTouchEnabled,
        idleResetMs: (fresh as any).idleResetMs ?? undefined,
      }, { clean: true, serverUpdatedAt: fresh.updatedAt ?? null, undoBaseline: store.serverUpdatedAt, ...(Array.isArray(fresh.scenes) ? { scenes: fresh.scenes } : {}) });
      if (kept || discarded || !store.isDirty) clearSessionDraft(draftsId, sessionIdRef.current);
      offersRevRef.current = useBuilderStore.getState().editRev;
      if (kept) setDraftOffers((prev) => [{ ...kept, standing: 'diverged' as const }, ...prev]);
      setSaveConflict(null);
    } catch {
      // Nothing was replaced: the canvas, the draft and the conflict bar stay.
      setReloadFailed(true);
    } finally {
      reloadingSavedRef.current = false;
      setReloadingSaved(false);
    }
  }, [template.id, draftsId, draftOwnerId, tRecovery]);

  // E3 (CRUSH Wave E, 2026-07-03) — "Put on a screen" from inside the
  // editor. The template ALWAYS has a real server id by the time
  // BuilderShell mounts (both openInBuilder and the V2 builder route only
  // ever hand it an already-created Template — see templates/page.tsx
  // openInBuilder / builder/[id]/page.tsx), so the only gate needed is
  // "does the server copy reflect what's on screen": if there are unsaved
  // edits, run the exact same handleSave the Save button uses FIRST, then
  // publish whatever the server now has. handleSave never throws (it
  // catches internally and drives saveStatus/saveConflict), so success is
  // read back via isDirty — save either cleared it (markClean) or it
  // didn't (409 conflict / network error), in which case publishing a
  // stale server copy would be wrong and we bail with the same conflict
  // bar already on screen.
  // 2026-12-14 — and the publish names the revision on the canvas; a design
  // saved elsewhere is shown before it can be published (put-on-screen-from-editor.ts).
  const tPutOnScreen = useTranslations('putOnScreen');
  const handlePutOnScreen = useCallback(() => putOnScreenFromEditor({
    template, save: () => handleSave(), reloadTheirs: () => handleReloadTheirs(), putOnScreen, t: tPutOnScreen,
  }), [handleSave, handleReloadTheirs, putOnScreen, template, tPutOnScreen]);

  // C3 — restore one of the last 5 saved versions. The server snapshots
  // the CURRENT state first (never destructive — see the controller's
  // restoreVersion doc comment) and returns the fully-updated template
  // in the same shape as GET/PUT, so re-init() is exactly the same
  // "adopt server state" pattern handleReloadTheirs already uses.
  //
  // C2 sweep follow-up (2026-07-03) — restore does the SAME destructive
  // delete-all-zones-and-recreate + metadata overwrite handleSave's two
  // PUTs do, so it gets the SAME staleness guard: send back the
  // `serverUpdatedAt` this session last loaded/saved (identical source
  // handleSave reads at the top of its try block), and on a 409 reuse
  // the exact save-conflict banner (`saveConflict` state + its Reload
  // theirs / Overwrite buttons) rather than inventing a second UI.
  // `saveConflict.restoreVersionId` records which version was in flight so
  // handleOverwrite (below) knows to retry THIS restore, not a plain Save.
  //
  // 2026-12-12 (owner-reported: "version restore silently destroys unsaved
  // edits") — with unsaved edits a restore now asks first (save them, keep a
  // copy of them, or keep editing); the edits are written to this device
  // BEFORE the request, in a copy no save clears; and the restore itself is
  // one undoable step (replaceDocument, not init), so Ctrl+Z brings back
  // exactly what was on the canvas. A failed or blocked restore changes
  // nothing: the canvas, the dirty flag and the draft all stay.
  //
  // 2026-12-19 (the sibling of the 2026-12-15 defect found in review) — a
  // restore that names the revision is never sent again blind (use-api.ts
  // `guardedWrite`). When it gets no answer, the template is read back with
  // whether it holds the version (`GET …/versions/:vid/held`) and judged
  // (guarded-write.ts): still at the revision it named → sent once more;
  // moved and holding the version → it landed, and the read is its answer;
  // moved and holding something else → the conflict bar; unreadable → "We
  // could not confirm…" with Check again (`checkAgain`: the revision the
  // unconfirmed restore named), which reads and judges before it sends.
  const handleRestoreVersion = useCallback(async (versionId: string, opts?: { overwrite?: boolean; confirmed?: boolean; answer?: 'confirm'; checkAgain?: string }): Promise<void> => {
    const design = beginDesignWork();
    if (useBuilderStore.getState().isDirty && !opts?.confirmed) {
      // `answer` — the operator already chose "Save, then restore" in the
      // question asked when no copy could be kept (below): that answer takes
      // this same path, not a second copy of it.
      const choice = opts?.answer ?? await appChoose({
        title: tRecovery('restoreDirtyTitle'),
        message: tRecovery('restoreDirtyBody'),
        tone: 'warn',
        confirmLabel: tRecovery('saveThenRestore'),
        alternateLabel: tRecovery('restoreKeepCopy'),
        cancelLabel: tRecovery('keepEditing'),
      });
      if (choice === 'cancel') return;
      if (choice === 'confirm') {
        // 2026-12-14 (owner-reported defect) — the save names the version about
        // to be restored, so its own new version never pushes that one out of
        // the five kept (it was the oldest: the restore then found nothing).
        await handleSave({ keepVersionId: versionId });
        // The save did not land (refused, offline, a conflict): its own bar
        // says why, and nothing is restored over edits that are still unsaved.
        if (useBuilderStore.getState().isDirty) return;
      }
    }
    // Still dirty here = "restore and keep a copy" (or the conflict bar's
    // Overwrite): the unsaved state goes to this device first.
    //
    // 2026-12-14 (an owner-reported defect) — and the restore goes ahead only
    // once that copy is verified (written and read back). A copy that could
    // not be kept used to be ignored: the restore ran, and after one that
    // changed the pages Undo could not bring the work back. Now nothing
    // changes and nothing is sent; the operator is told why and chooses:
    // save first (the same "Save, then restore" path as above), keep
    // editing, or — said in so many words — restore and lose the changes.
    const before = useBuilderStore.getState();
    let kept: StoredDraft | null = null;
    let discarded = false;
    if (before.isDirty) {
      const copy = writeKeptCopy({
        templateId: draftsId, owner: draftOwnerId ?? undefined,
        savedAt: Date.now(),
        zones: before.zones,
        meta: before.meta,
        isTouchEnabled: before.isTouchEnabled,
        idleResetMs: before.idleResetMs,
        sessionId: sessionIdRef.current,
        baseUpdatedAt: before.serverUpdatedAt,
        pages: draftPages(before.scenes),
      });
      if (copy.ok) kept = { key: copy.key, draft: copy.draft };
      else {
        const answer = await askWhenCopyFails(tRecovery, 'restore', copy.reason);
        if (answer !== 'alternate') {
          if (answer === 'confirm') return restoreVersionRef.current?.(versionId, { overwrite: opts?.overwrite, answer: 'confirm' });
          return;
        }
        discarded = true;
      }
    }
    // Only now does anything on screen change (found in review): a restore
    // that stopped above because no copy could be kept leaves the conflict bar,
    // an earlier restore's error and the pages notice exactly as they were.
    setRestoringVersionId(versionId);
    setSaveConflict(null);
    setSaveUnconfirmed(null);
    setRestoreError(null);
    setRestorePagesNotice(null);
    const expectedUpdatedAt = opts?.overwrite ? undefined : (opts?.checkAgain ?? before.serverUpdatedAt ?? undefined);
    try {
      const send = () => restoreVersion.mutateAsync({ id: template.id, versionId, expectedUpdatedAt });
      const readBack = () => apiFetch(`/templates/${template.id}/versions/${versionId}/held`);
      const holds = (now: unknown) => (now as { holdsVersion?: unknown } | null | undefined)?.holdsVersion === true;
      let restored: unknown;
      if (!expectedUpdatedAt) {
        // The explicit Overwrite names no revision: it goes, as before.
        restored = await send();
      } else if (opts?.checkAgain) {
        // An earlier restore got no answer and could not be judged: read
        // first, and send only when it is proven not to have landed.
        let now: unknown;
        try {
          now = await readBack();
        } catch {
          throw new WriteUnconfirmed();
        }
        const verdict = judgeUnanswered(expectedUpdatedAt, now, holds);
        if (verdict.kind === 'unknown') throw new WriteUnconfirmed();
        if (verdict.kind === 'changed') throw staleError(verdict.revision);
        restored = verdict.kind === 'landed'
          ? now
          : (await writeGuarded({ named: expectedUpdatedAt, send, readBack, holds, unansweredBefore: true })).answer;
      } else {
        restored = (await writeGuarded({ named: expectedUpdatedAt, send, readBack, holds })).answer;
      }
      // Restored on the server; adopted here only if this design is still the
      // one open (upload-intent.ts) — another design is never replaced by it.
      if (!designStillOpen(design)) return;
      const fresh = restored as unknown as Template;
      const store = useBuilderStore.getState();
      // 2026-12-12 (owner-reported) — what is kept is what is on the canvas
      // NOW, including anything typed while the restore was out (the copy
      // above was taken at the click). A guarded restore that landed proves
      // nobody saved since that work's base, so the copy is rebased on the
      // restored revision: restoring it later is plain unsaved work, not a
      // conflict with this restore. After an Overwrite it keeps its old base.
      //
      // 2026-12-14 (an owner-reported defect) — that second copy is verified
      // too. When it cannot be kept and there is work newer than the first
      // copy, the canvas is NOT replaced (it used to fall back to the older
      // copy, and the newer work was gone): the version is restored on the
      // server, the work stays on screen, and the operator chooses.
      let keptNow = kept;
      if (store.isDirty && !discarded) {
        const again = writeKeptCopy({
          templateId: draftsId, owner: draftOwnerId ?? undefined, savedAt: kept?.draft.savedAt ?? Date.now(), zones: store.zones, meta: store.meta,
          isTouchEnabled: store.isTouchEnabled, idleResetMs: store.idleResetMs, sessionId: sessionIdRef.current,
          baseUpdatedAt: opts?.overwrite ? before.serverUpdatedAt : (fresh.updatedAt ?? before.serverUpdatedAt),
          pages: draftPages(store.scenes),
        });
        if (again.ok) keptNow = { key: again.key, draft: again.draft };
        else if (!kept || store.editRev !== before.editRev) {
          const answer = await askWhenCopyFails(tRecovery, 'late', again.reason);
          if (answer !== 'alternate' || !designStillOpen(design)) {
            // Nothing on the canvas changes. Its save baseline stays the copy
            // the work was made on, so the next Save asks before it replaces
            // the restored version (the conflict bar).
            presenceRef.current?.announceSaved();
            setHistoryOpen(false);
            if (answer === 'confirm') void handleSaveAsRef.current?.();
            return;
          }
        }
      }
      // 2026-12-13 — a restore brings the version's PAGES too (it removes the
      // ones the version did not have and makes the ones it did, under new
      // ids). They are adopted in the same step as the widgets, and when the
      // set of pages changed the undo history starts again: a step back would
      // put widgets on a page that no longer exists, or empty one just made.
      const { undoable } = store.replaceDocument({
        zones: (fresh.zones || []).map((z) => ({ ...z, locked: !!z.locked })), // M0-7: adopt the server's lock, don't clear it
        meta: {
          name: fresh.name,
          description: fresh.description || '',
          screenWidth: fresh.screenWidth,
          screenHeight: fresh.screenHeight,
          bgColor: fresh.bgColor || '',
          bgGradient: fresh.bgGradient || '',
          bgImage: fresh.bgImage || '',
        },
        isTouchEnabled: !!(fresh as any).isTouchEnabled,
        idleResetMs: (fresh as any).idleResetMs ?? undefined,
      }, { clean: true, serverUpdatedAt: fresh.updatedAt ?? null, ...(Array.isArray(fresh.scenes) ? { scenes: fresh.scenes } : {}) });
      setRestorePagesNotice(undoable ? null : { kept: !!kept });
      // The restore IS a save server-side, and the canvas now equals it: this
      // session's autosave draft is of a state that is no longer on screen.
      // The copy kept above holds it, and is offered back right here.
      if (keptNow || discarded || !store.isDirty) clearSessionDraft(draftsId, sessionIdRef.current);
      offersRevRef.current = useBuilderStore.getState().editRev;
      // 2026-12-14 (found by the seeded lost-work hunt) — a restore from
      // History is not an answer to the recovery offers on the bar. Every one
      // stays, an ordinary draft now marked as made before the saved copy on
      // screen (restoring it carries its own base, so the next Save asks).
      // This used to drop every ordinary offer, shown or never shown, without
      // marking any: with none left the bar and its "show everything" link
      // were gone until the design was opened again. Only a save passes an
      // offer over (handleSave), and only one that had its buttons.
      const offer = keptNow;
      setDraftOffers((prev) => [
        ...(offer ? [{ ...offer, standing: 'diverged' as const }] : []),
        ...prev
          .filter((o) => o.key !== offer?.key)
          .map((o) => (o.draft.kind === 'replaced' ? o : { ...o, standing: 'diverged' as const })),
      ]);
      presenceRef.current?.announceSaved();
      setHistoryOpen(false);
      onSaved(fresh);
    } catch (err: any) {
      // Nothing was replaced, so there is nothing "kept": the unsaved edits
      // are still on the canvas and in this session's own draft.
      // 2026-12-14 — the kept copy goes only once the session's draft holds
      // the same work (a refused write leaves the copy where it is).
      if (kept) {
        const now = useBuilderStore.getState();
        const back = writeSessionDraft({
          templateId: draftsId, owner: draftOwnerId ?? undefined, savedAt: Date.now(), zones: now.zones, meta: now.meta,
          isTouchEnabled: now.isTouchEnabled, idleResetMs: now.idleResetMs,
          sessionId: sessionIdRef.current, baseUpdatedAt: now.serverUpdatedAt, pages: draftPages(now.scenes),
        });
        if (back.ok) removeDraftByKey(kept.key);
        // 2026-12-15 (found by the seeded lost-work hunt) — the session's draft
        // could not take the work back, so the kept copy stays on this device:
        // it goes on the recovery bar, never stored and unmentioned. (Its work
        // is also still on the canvas; after more edits it is the older state.)
        else {
          const offer = { ...kept, standing: draftStanding(kept.draft, now.serverUpdatedAt) };
          setDraftOffers((prev) => [offer, ...prev.filter((o) => o.key !== offer.key)]);
        }
      }
      // 2026-12-19 — no answer, and the template could not be judged: the
      // editor cannot tell whether the version was restored. It says so (never
      // that somebody else saved), sends nothing more, and Check again reads
      // and judges first. The canvas is left exactly as it was.
      if (err instanceof WriteUnconfirmed && expectedUpdatedAt) {
        setSaveUnconfirmed({ templateId: template.id, kind: 'restore', versionId, named: expectedUpdatedAt });
        setHistoryOpen(false);
        return;
      }
      // Same 409 handling as handleSave: surface the shared conflict bar
      // (Reload theirs / Overwrite) instead of a bare error chip.
      // 2026-12-12 — the history panel closes: it sits ON TOP of that bar's
      // right-hand end (found in WebKit and Chromium alike), so "Overwrite"
      // could not be clicked while it stayed open.
      if (err?.status === 409 && err?.code === 'TEMPLATE_STALE') {
        const serverUpdatedAt = err?.body?.serverUpdatedAt;
        setSaveConflict({
          serverUpdatedAt: typeof serverUpdatedAt === 'string' ? serverUpdatedAt : new Date().toISOString(),
          restoreVersionId: versionId,
        });
        setHistoryOpen(false);
        return;
      }
      // 2026-12-12 (owner-reported bug) — a version saved before versions kept
      // their pages, whose widgets or links need a page deleted since. The
      // server changed nothing; show the impact and offer a separate copy
      // instead of piling that page's widgets onto the start page.
      if (err?.status === 409 && err?.code === 'TEMPLATE_VERSION_PAGES_MISSING') {
        const impact = err?.body?.impact ?? {};
        const ok = await appConfirm({
          title: tPagesCopy('restoreMissingTitle'),
          message: tPagesCopy('restoreMissingBody', {
            pages: Number(impact.missingPages) || 0,
            widgets: Number(impact.widgetsOnMissingPages) || 0,
            links: Number(impact.linksToMissingPages) || 0,
          }),
          confirmLabel: tPagesCopy('restoreAsCopy'),
        });
        if (!ok) return;
        try {
          const copy = (await restoreVersion.mutateAsync({ id: template.id, versionId, asCopy: true })) as { id?: string } | undefined;
          setHistoryOpen(false);
          const schoolId = routeParams?.schoolId;
          if (copy?.id && schoolId) router.push(`/${schoolId}/templates/builder/${copy.id}`);
        } catch (copyErr: any) {
          // The version left the history while the question was open: say
          // that (the lines below), not "the copy could not be made".
          if (copyErr?.status === 404 && copyErr?.code === 'TEMPLATE_VERSION_NOT_FOUND') {
            setRestoreError(tRecovery(useBuilderStore.getState().isDirty ? 'restoreVersionGoneUnsaved' : 'restoreVersionGone'));
            void versionsQuery.refetch();
          } else {
            setRestoreError(tPagesCopy('restoreCopyFailed'));
          }
        }
        return;
      }
      // 2026-12-14 (owner-reported defect) — the version left the history (a
      // save in another tab pushed it out of the five kept, or an API one
      // deploy behind did it during "Save, then restore"). Nothing changed on
      // the server; the canvas is untouched; the list is read again so it
      // shows what History really holds now.
      if (err?.status === 404 && err?.code === 'TEMPLATE_VERSION_NOT_FOUND') {
        setRestoreError(
          useBuilderStore.getState().isDirty ? tRecovery('restoreVersionGoneUnsaved') : tRecovery('restoreVersionGone'),
        );
        void versionsQuery.refetch();
        return;
      }
      setRestoreError(saveErrorText(err));
    } finally {
      setRestoringVersionId(null);
    }
  }, [template.id, draftsId, draftOwnerId, restoreVersion, onSaved, saveErrorText, tRecovery, handleSave, tPagesCopy, routeParams, router, versionsQuery]);

  // C2 — "Overwrite": the operator has seen the conflict and explicitly
  // chooses to blind-write their version anyway. Retries handleSave
  // with the guard skipped (matches an older pre-C2 client exactly).
  //
  // C2 sweep follow-up (2026-07-03) — the SAME banner now also fires from
  // Restore (see handleRestoreVersion above), so Overwrite must retry
  // WHICHEVER operation raised the conflict: `saveConflict.restoreVersionId`
  // is only set when a Restore 409'd, so branch on its presence rather than
  // always assuming Save.
  const handleOverwrite = useCallback(() => {
    const restoreVersionId = saveConflict?.restoreVersionId;
    if (restoreVersionId) {
      // They answered the conflict bar; the unsaved edits are still kept.
      // The bar is taken down by the restore itself, at the moment it goes
      // ahead (found in review): when no copy of the unsaved work can be kept
      // and the operator keeps editing, the conflict is still there to answer.
      void handleRestoreVersion(restoreVersionId, { overwrite: true, confirmed: true });
    } else {
      setSaveConflict(null);
      void handleSave({ overwrite: true });
    }
  }, [handleSave, saveConflict, handleRestoreVersion]);

  const handleSaveAs = useCallback(async (autoName?: string, resume?: CopyOp): Promise<void> => {
    const state = useBuilderStore.getState();
    // The design being copied. Edits made to it while the copy is written go
    // into the copy (below); a DIFFERENT design opened meanwhile never does
    // (upload-intent.ts) — the copy then holds this design as it was asked for.
    const design = beginDesignWork();
    const defaultName = `${state.meta.name || tx('untitledTemplate')} copy`;
    // `autoName` skips the prompt — used by the one-click "Save to my
    // templates" fork on starter/system templates.
    const name = autoName ?? await appPrompt({
      title: tx('saveAsCopy'),
      message: tx('whatShouldWeCallThisCopy'),
      defaultValue: defaultName,
      confirmLabel: tx('createCopy'),
    });
    if (!name || !name.trim()) return;
    // One copy per request: a held Ctrl+S (or a double click) must not fork
    // the template twice.
    if (saveAsInFlightRef.current) return;
    saveAsInFlightRef.current = true;
    // 2026-12-12 (owner-reported: "Try again" after a failed copy made a
    // second template) — one operation per user action. A retry (the error
    // bar's "Try again", or asking for the same copy again after it failed)
    // CONTINUES the operation: same idempotency key, same template.
    //
    // 2026-12-14 (a defect found in review: "Try again" wrote this tab's design
    // over work another tab had saved into the copy) — the operation writes
    // over its copy only on a revision the server gave IT, in answer to its own
    // create or design write (copy-operation.ts). A retry first checks the copy
    // is as this operation left it; if not, nothing is written and the
    // operator is asked (below the try).
    const unfinished = unfinishedCopyRef.current;
    const op: CopyOp = { ...(resume ?? (unfinished && unfinished.name === name.trim()
      ? unfinished
      : newCopyOp(name.trim(), newIdempotencyKey()))) };
    unfinishedCopyRef.current = op;
    lastSaveOpRef.current = op;
    let changedElsewhere: CopyChangedElsewhere | null = null;
    // The copy's pages as the API has them now.
    const pagesOf = async (copyId: string, read?: object): Promise<Array<{ id?: string; name?: string }>> =>
      Array.isArray((read as { scenes?: unknown } | undefined)?.scenes) ? ((read as { scenes: Array<{ id?: string; name?: string }> }).scenes) : ((await apiFetch<Array<{ id?: string; name?: string }>>(`/templates/${copyId}/scenes`)) || []);

    setSaveStatus('saving');
    setSaveError(undefined);
    setSaveUnconfirmed(null);
    try {
      const orientation = state.meta.screenHeight > state.meta.screenWidth ? 'PORTRAIT' : 'LANDSCAPE';
      // Save-as creates a fresh template via POST /templates which
      // does NOT accept sceneId (scenes don't exist yet for the new
      // row). We create the bare template + zones, then if the source
      // had scenes, recreate them on the new template and re-point
      // the zones via PUT /:id/zones. Without this, duplicating a
      // multi-scene template lost ALL scene assignments + touch
      // actions (Functional audit #1).
      // The copy an earlier attempt of THIS operation made, if it is still
      // there: the retry finishes it instead of starting another — but only
      // when it is as this operation left it (same revision and pages, or
      // field for field what it last sent: its own write whose answer was
      // lost). Anything else is someone else's work: nothing is written.
      let resumed: { id?: string; name?: string } | null = null;
      if (op.copyId) {
        try {
          resumed = await apiFetch<{ id?: string; name?: string }>(`/templates/${op.copyId}`);
        } catch (err) {
          if ((err as { status?: number } | null)?.status !== 404) {
            // Not known to be gone: "Try again" checks again later. A write of
            // this operation that got no answer is still unconfirmed, not failed.
            if (op.unanswered) throw new WriteUnconfirmed();
            throw err;
          }
          resumed = null;
        }
        if (!resumed?.id) {
          // Gone (a copy that could not get its pages is removed): made again
          // below under the same key, as a new record nobody has written.
          op.copyId = undefined;
          op.ownedRevision = undefined;
          op.lastSent = undefined;
          op.holds = undefined;
          op.unanswered = false;
          op.knownPages = undefined;
          op.unansweredPages = undefined;
        } else {
          const pages = await pagesOf(resumed.id, resumed);
          const verdict = judgeRetry(op, resumed, pages);
          if (verdict.kind === 'changed') throw new CopyChangedElsewhere(verdict.revision, pages, resumed.name);
          op.ownedRevision = verdict.revision;
          // 2026-12-15 — its last write landed (the answer was lost): the copy
          // holds it, and the same design is not written again (below).
          if (verdict.kind === 'landed') {
            op.holds = op.lastSent;
            op.unanswered = false;
          }
        }
      }
      // A create this operation already sent (its answer lost, or its copy
      // since removed): the API answers with the copy AS IT IS NOW.
      const repeatedCreate = !resumed?.id && !!op.createSent;
      if (!resumed?.id) op.createSent = true;
      const created = resumed?.id ? resumed : await createTemplate.mutateAsync({
        idempotencyKey: op.key,
        name: name.trim(),
        description: state.meta.description || undefined,
        orientation,
        screenWidth: state.meta.screenWidth,
        screenHeight: state.meta.screenHeight,
        zones: state.zones.map((z, i) => ({
          name: z.name,
          widgetType: z.widgetType,
          x: Math.round(z.x * 100) / 100,
          y: Math.round(z.y * 100) / 100,
          width: Math.round(z.width * 100) / 100,
          height: Math.round(z.height * 100) / 100,
          zIndex: z.zIndex,
          sortOrder: i,
          // The copy has no pages yet, so this first write carries no page
          // link (they would be the SOURCE board's ids, and stay there if the
          // zones PUT below fails). The PUT writes them, pointed at the copy.
          defaultConfig: configWithPageLinksRemapped(z.defaultConfig, NO_PAGES),
        })),
      });
      const newId = (created as { id?: string })?.id;
      op.copyId = newId;
      if (!resumed?.id && newId) {
        const verdict = afterCreate(created, repeatedCreate);
        // A repeated create is this operation's copy only while nobody has
        // written it since it was made — its pages included.
        const pages = repeatedCreate ? await pagesOf(newId) : [];
        if (verdict.kind === 'changed' || (repeatedCreate && !pagesUnchanged(pages, op))) {
          throw new CopyChangedElsewhere(verdict.kind === 'changed' ? verdict.revision : revisionOf(created), pages, (created as { name?: string })?.name);
        }
        op.ownedRevision = verdict.revision;
      }
      let writtenRev: number | null = null;
      let pageIdsForHandoff: ReadonlyMap<string, string> = NO_PAGES;
      // Recreate scenes on the new template (if the source had any
      // beyond the auto-created default) and persist zone-level
      // touchAction + sceneId via the zones PUT (which DOES accept
      // both, unlike POST /templates).
      if (newId) {
        // Source page id → the copy's page id. POST /templates writes no page,
        // so normally the copy has none yet: every source page is created
        // here, in strip order, and the copy of the source's start page is
        // marked as the start page. (An earlier version assumed the POST made
        // a default "Main" page; it does not, so the start page was never
        // copied and every link to it was lost.)
        //
        // 2026-12-12 (owner-reported bug) — a page the copy did not get is no
        // longer skipped silently (its widgets used to become shared and every
        // link to it was cleared, and the copy opened as if it were whole).
        // The half-made copy is removed and the save fails, saying which pages.
        //
        // What this operation knows of the copy's pages afterwards (pages do not
        // move the revision, so a retry compares them separately): the pages
        // it found, the ones it made, and the ones it asked for without an answer.
        let pagesFound: PageRef[] | null = null;
        const pagesMade: PageRef[] = [];
        const pagesUnanswered: string[] = [];
        const { pageIds, missing } = await copyPagesToTemplate(state.scenes || [], {
          listPages: async () => {
            const list = await apiFetch<Array<{ id?: string; name?: string; isDefault?: boolean }>>(`/templates/${newId}/scenes`);
            pagesFound = (list || []).filter((p): p is PageRef => !!p?.id).map((p) => ({ id: p.id, name: p.name ?? '' }));
            return list;
          },
          createPage: async (pageName) => {
            let made: { id?: string } | null | undefined;
            try {
              made = await apiFetch<{ id?: string }>(`/templates/${newId}/scenes`, {
                method: 'POST',
                body: JSON.stringify({ name: pageName }),
              });
            } catch (err) {
              pagesUnanswered.push(pageName);
              throw err;
            }
            if (made?.id) pagesMade.push({ id: made.id, name: pageName });
            return made;
          },
          markStart: (pageId) => apiFetch(`/templates/${newId}/scenes/${pageId}`, {
            method: 'PUT',
            body: JSON.stringify({ isDefault: true }),
          }),
        });
        pageIdsForHandoff = pageIds;
        const found: PageRef[] = pagesFound ?? op.knownPages ?? [];
        op.knownPages = [...found, ...pagesMade.filter((m) => !found.some((f) => f.id === m.id))];
        op.unansweredPages = pagesFound ? pagesUnanswered : [...(op.unansweredPages ?? []), ...pagesUnanswered];
        if (missing.length > 0) {
          // The half-made copy is removed only while it is exactly as this
          // operation left it: same revision, pages it knows. A copy someone
          // else has written into since is never deleted.
          let outcome: 'removed' | 'kept' | 'changed' = 'kept';
          try {
            const now = await apiFetch<{ id?: string; updatedAt?: string; scenes?: unknown }>(`/templates/${newId}`);
            const unchanged = sameRevision(revisionOf(now), op.ownedRevision) && pagesUnchanged(await pagesOf(newId, now ?? undefined), op);
            if (!unchanged) outcome = 'changed';
            else {
              await deleteTemplateApi.mutateAsync(newId);
              outcome = 'removed';
              op.copyId = undefined; // gone: a retry makes the copy again (same key, same id)
              op.ownedRevision = undefined;
              op.lastSent = undefined;
              op.holds = undefined;
              op.unanswered = false;
              op.knownPages = undefined;
              op.unansweredPages = undefined;
            }
          } catch {
            // Not checked, or not removed: it stays, and the operator is told.
          }
          const pages = missing.map((n) => `“${n}”`).join(', ');
          throw new Error(outcome === 'removed'
            ? tPagesCopy('copyMissingPages', { count: missing.length, pages })
            : outcome === 'changed'
              ? tSave('copyMissingPagesChanged', { count: missing.length, pages, name: name.trim() })
              : tPagesCopy('copyMissingPagesKept', { count: missing.length, pages, name: name.trim() }));
        }
        // The copy's design: its settings (touch mode and the idle reset
        // included, so a kiosk does not come out as passive signage) and
        // every zone with the resolved page and page links POST /templates
        // could not carry, plus the lock (M0-7). One request, one transaction
        // (PUT /templates/:id/document); an older API gets the two-request
        // write. See zoneOnCopy for the page links.
        //
        // 2026-12-13 (owner-reported bug: edits made while a copy was being
        // saved were missing from the copy) — written from the editor's state
        // AS IT IS NOW, not as it was when the copy started, and written again
        // while edits keep landing during the write (the edit revision at the
        // start of each write, as handleSave does). The copy opens only once
        // it holds what is on screen; an edit that still lands after the last
        // write is carried onto the opened copy as unsaved work (copyHandoff).
        const writeCopyDesign = async (s: ReturnType<typeof useBuilderStore.getState>) => {
          const settings = {
            id: newId,
            name: name.trim(),
            description: s.meta.description ?? '',
            orientation: s.meta.screenHeight > s.meta.screenWidth ? 'PORTRAIT' : 'LANDSCAPE',
            screenWidth: s.meta.screenWidth,
            screenHeight: s.meta.screenHeight,
            bgColor: s.meta.bgColor || null,
            bgGradient: s.meta.bgGradient || null,
            bgImage: s.meta.bgImage || null,
            isTouchEnabled: s.isTouchEnabled,
            idleResetMs: s.idleResetMs,
          };
          const zones = s.zones.map((z, i) => {
            const onCopy = zoneOnCopy(z, pageIds);
            return {
              name: z.name,
              widgetType: z.widgetType,
              x: Math.round(z.x * 100) / 100,
              y: Math.round(z.y * 100) / 100,
              width: Math.round(z.width * 100) / 100,
              height: Math.round(z.height * 100) / 100,
              zIndex: z.zIndex,
              sortOrder: i,
              defaultConfig: onCopy.defaultConfig,
              touchAction: onCopy.touchAction ?? null,
              locked: !!z.locked,
              sceneId: onCopy.sceneId ?? null,
            };
          });
          const sent: SentDesign = { settings, zones };
          // The copy already holds exactly this design (this operation's own
          // write, recognised after its answer was lost): nothing to send.
          if (op.ownedRevision && sameSentDesign(op.holds, sent)) return null;
          // Remembered BEFORE it is sent: if the answer is lost, a retry can
          // still recognise this design as the operation's own (judgeRetry).
          op.lastSent = sent;
          // 2026-12-15 (a defect found in review) — a write that gets no answer
          // is never sent again blind: the copy is read back and judged
          // (guarded-write.ts). It used to be resent with the old revision;
          // the first had landed, the server refused the second as stale, and
          // the operator was told somebody else had changed the copy.
          const readCopy = async () => {
            const now = await apiFetch<{ scenes?: unknown } & Record<string, unknown>>(`/templates/${newId}`);
            return now && !Array.isArray(now.scenes) ? { ...now, scenes: await pagesOf(newId) } : now;
          };
          const holdsAll = (now: unknown) => pagesUnchanged(((now as { scenes?: Array<{ id?: string; name?: string }> })?.scenes) ?? [], op) && designMatches(now, sent);
          const guarded = { readBack: readCopy, unansweredBefore: !!op.unanswered, onUnanswered: () => { op.unanswered = true; } };
          // Every design write is guarded on the revision this operation owns,
          // and owns the revision its answer gives.
          if (!documentRouteMissingRef.current) {
            try {
              const { answer: result } = await writeGuarded({ ...guarded, named: op.ownedRevision, holds: holdsAll, send: () => saveDocumentApi.mutateAsync({ ...settings, zones, expectedUpdatedAt: op.ownedRevision } as any) });
              op.ownedRevision = revisionOf(result);
              op.holds = sent;
              op.unanswered = false;
              return result;
            } catch (err: any) {
              const missingRoute = (err?.status === 404 || err?.status === 405) && err?.code !== 'TEMPLATE_NOT_FOUND';
              if (!missingRoute) throw err;
              documentRouteMissingRef.current = true;
            }
          }
          // The two-request write: the layout on the revision the settings
          // write returned (without one, on the revision before it — which the
          // API then refuses, and the operator is asked).
          const { answer: settingsResult } = await writeGuarded({ ...guarded, named: op.ownedRevision, holds: (now) => settingsMatch(now, settings), send: () => updateTemplate.mutateAsync({ ...settings, expectedUpdatedAt: op.ownedRevision } as any) });
          op.ownedRevision = revisionOf(settingsResult) ?? op.ownedRevision;
          op.unanswered = false;
          const { answer: result } = await writeGuarded({ ...guarded, unansweredBefore: false, named: op.ownedRevision, holds: holdsAll, send: () => updateZonesApi.mutateAsync({ id: newId, zones, expectedUpdatedAt: op.ownedRevision }) });
          op.ownedRevision = revisionOf(result);
          op.holds = sent;
          op.unanswered = false;
          return result;
        };
        let snap = designStillOpen(design) ? useBuilderStore.getState() : state;
        for (let round = 0; ; round += 1) {
          const revAtWrite = snap.editRev;
          try {
            await writeCopyDesign(snap);
          } catch (err) {
            // Refused as stale: someone else wrote the copy since this
            // operation last did. Nothing of ours went over it — ask.
            const stale = staleRefusal(err);
            if (stale) throw new CopyChangedElsewhere(stale.revision, undefined, undefined);
            throw err;
          }
          writtenRev = revAtWrite;
          // An answer that names no revision cannot guard another write: the
          // rest goes onto the opened copy as unsaved work (copyHandoff).
          if (!op.ownedRevision) break;
          if (!designStillOpen(design)) break;
          const now = useBuilderStore.getState();
          // Nothing new, or edits keep coming (the rest go over as unsaved work).
          if (now.editRev === revAtWrite || round >= 4) break;
          snap = now;
        }
      }
      setSaveStatus('saved');
      setLastSavedAt(Date.now());
      // A starter's edits were kept on this device as unsaved work until a
      // copy held them. The copy now holds every edit up to the last write;
      // only then does the starter's draft go. Edits that landed after it
      // still go over as unsaved work (copyHandoff), and the starter's draft
      // stays until the copy has them too.
      if (template.isSystem && writtenRev !== null && designStillOpen(design) && useBuilderStore.getState().editRev === writtenRev) {
        clearSessionDraft(draftsId, sessionIdRef.current);
      }
      // Done: the next "Save as copy" is a new operation and a new template.
      unfinishedCopyRef.current = null;
      lastSaveOpRef.current = { kind: 'save' };
      setTimeout(() => setSaveStatus((s) => (s === 'saved' ? 'idle' : s)), 2500);

      const schoolId = routeParams?.schoolId;
      if (newId && schoolId) {
        if (writtenRev !== null) {
          copyHandoff = { sourceId: template.id, copyId: newId, rev: writtenRev, name: name.trim(), pageIds: pageIdsForHandoff };
        }
        router.push(`/${schoolId}/templates/builder/${newId}`);
      }
    } catch (err) {
      if (err instanceof CopyChangedElsewhere) {
        changedElsewhere = err;
      } else if (err instanceof WriteUnconfirmed && op.copyId) {
        // 2026-12-15 — no answer, and the copy could not be read back: the
        // editor cannot tell whether the copy holds this work. It says so
        // (never "changed somewhere else"), sends nothing more, and offers to
        // check again or to open the copy. The operation stays unfinished.
        setSaveStatus('idle');
        setSaveUnconfirmed({ templateId: template.id, kind: 'copy', copyId: op.copyId, name: op.name });
      } else {
        setSaveStatus('error');
        setSaveError(saveErrorText(err));
      }
    } finally {
      saveAsInFlightRef.current = false;
    }
    if (!changedElsewhere) return;
    // The copy was changed elsewhere: nothing more is written until the
    // operator says what to do. Their design stays open and unsaved work stays
    // unsaved whatever they answer.
    setSaveStatus('idle');
    setSaveError(undefined);
    const answer = answerFromChoice(await appChoose({
      title: tSave('copyChangedTitle'),
      message: tSave('copyChangedMessage', { name: changedElsewhere.copyName || op.name }),
      tone: 'warn',
      confirmLabel: tSave('copyChangedSeparate'),
      alternateLabel: tSave('copyChangedReplace'),
      cancelLabel: tSave('copyChangedKeep'),
    }));
    // "Separate": a new operation and a new record; the changed copy is left
    // as it is. "Replace": the same copy, still guarded — on the revision the
    // question was asked about, so a third change asks again. "Keep editing"
    // (or a design no longer on screen): nothing is written.
    const next = designStillOpen(design) ? afterAnswer(op, answer, changedElsewhere, newIdempotencyKey) : null;
    if (!next) return;
    unfinishedCopyRef.current = next;
    lastSaveOpRef.current = next;
    return handleSaveAsRef.current?.(next.name, next);
  }, [template.id, template.isSystem, draftsId, createTemplate, updateTemplate, updateZonesApi, saveDocumentApi, deleteTemplateApi, router, routeParams, saveErrorText, tPagesCopy, tSave, tx]);
  useEffect(() => { handleSaveAsRef.current = handleSaveAs; }, [handleSaveAs]);

  // Starter/system templates can't be overwritten — editing them forks the
  // operator's OWN editable copy (carrying every in-progress edit from the
  // store), auto-named so it's one click, then the builder reopens on the
  // copy where Save works. This is the fix for "I edited a template and
  // couldn't update anything": system templates have no plain Save, so the
  // path to keep changes must be obvious + frictionless.
  const handleCustomize = useCallback(() => {
    const base = useBuilderStore.getState().meta.name || 'My template';
    void handleSaveAs(base);
  }, [handleSaveAs]);

  // 2026-12-12 — the save-error bar's "Try again": the same operation again.
  const handleRetrySave = useCallback(() => {
    // 2026-12-19 — "Check again" on an unconfirmed version restore judges
    // that restore (it reads first), not a Save.
    if (saveUnconfirmed?.kind === 'restore' && saveUnconfirmed.templateId === template.id) {
      void handleRestoreVersion(saveUnconfirmed.versionId, { confirmed: true, checkAgain: saveUnconfirmed.named });
      return;
    }
    const op = lastSaveOpRef.current;
    if (op.kind === 'saveAs') void handleSaveAs(op.name, op);
    else void handleSave();
  }, [handleSave, handleSaveAs, handleRestoreVersion, saveUnconfirmed, template.id]);

  const handleSaveRef = useRef(handleSave);
  const saveStatusRef = useRef(saveStatus);
  useEffect(() => { handleSaveRef.current = handleSave; }, [handleSave]);
  useEffect(() => { saveStatusRef.current = saveStatus; }, [saveStatus]);
  // 2026-12-14 — kept current for the questions asked when no copy could be
  // kept (`handleSaveAsRef` is kept current right after `handleSaveAs`).
  useEffect(() => { restoreVersionRef.current = handleRestoreVersion; }, [handleRestoreVersion]);

  // Auto-save was making changes "stick" without an explicit Save action — confusing
  // because the user expects nothing to persist until they click Save. Disabled.
  // (Keeping the constant + scaffolding in case we add a per-template opt-in later.)

  const handleBack = useCallback(async () => {
    // A starter's edits are unsaved work like any other until "Save to my
    // templates" has made the copy: Back asks for them too (it used to leave
    // a starter silently, and a failed copy's edits went with it).
    if (isDirty) {
      const ok = await appConfirm({
        title: tSave('leaveTitle'),
        message: tSave('leaveBody'),
        tone: 'warn',
        confirmLabel: tSave('leave'),
        cancelLabel: tSave('copyChangedKeep'),
      });
      if (!ok) return;
      // Operator (2026-04-28): "still getting windows pop ups, ours
      // pops first and then windows pops a second time on the same
      // exit." Cause: the native browser `beforeunload` handler
      // below fires unconditionally on isDirty, so Chrome shows its
      // own ugly "Leave site?" dialog AFTER our appConfirm. Mark the
      // store clean before navigating so beforeunload's guard turns
      // off — the user already explicitly confirmed they want to
      // leave via our themed dialog.
      markClean();
      // They chose to leave without saving: do not offer those same edits
      // back as a "crash recovery" the next time this template opens.
      clearSessionDraft(draftsId, sessionIdRef.current);
    }
    onBack();
  }, [isDirty, onBack, draftsId, markClean, tSave]);

  // 2026-12-02 — "Discard" means "throw away what I have not saved". It used
  // to DELETE THE TEMPLATE (even one playing on a screen) from a red button
  // beside Save. Deleting a template is the gallery card's own action, where
  // it says which playlists and screens use it.
  const handleDiscard = useCallback(async () => {
    // A starter too: "Discard" puts the starter back as it is published.
    if (!useBuilderStore.getState().isDirty) return;
    const ok = await appConfirm({
      title: tTouch('discardTitle'),
      message: tTouch('discardBody'),
      tone: 'warn',
      confirmLabel: tTouch('discardConfirm'),
      cancelLabel: tTouch('keepEditing'),
    });
    if (!ok) return;
    await handleReloadTheirs({ discard: true });
  }, [tTouch, handleReloadTheirs]);

  // Paste the zone clipboard onto the canvas (+3/+3 offset, one undo
  // step). Shared by the ⌘V keyboard shortcut AND the A6 right-click
  // context menu so both surfaces use the exact same clipboard + logic.
  const pasteClipboard = useCallback(() => {
    if (!clipboard || clipboard.length === 0) return;
    const newIds: string[] = [];
    const state = useBuilderStore.getState();
    state.beginTransaction();
    for (const src of clipboard) {
      const nid = crypto.randomUUID();
      newIds.push(nid);
      // 2026-12-12 (owner-reported) — the copy stays inside the canvas. The
      // old `Math.min(95, x + 3)` ignored the width, so a full-width zone
      // pasted at x=3,w=100 and the API refused the whole Save
      // (TEMPLATE_ZONE_OVERFLOWS_CANVAS). See pastedZoneGeometry.
      const minSize = ['IMAGE', 'VIDEO', 'LOGO'].includes(src.widgetType) ? 0.1 : MIN_ZONE_SIZE;
      const geometry = pastedZoneGeometry(src, minSize);
      useBuilderStore.setState((s) => ({
        zones: [...s.zones, {
          ...src,
          id: nid,
          // The API caps a zone name at 200 characters; a copy of a copy of a
          // copy must not grow past it.
          name: `${src.name} copy`.slice(0, 200),
          ...geometry,
          zIndex: s.zones.reduce((m, z) => Math.max(m, z.zIndex), 0) + 1,
          sortOrder: s.zones.length,
          // 2026-12-12 (owner-reported) — the copy belongs to the page being
          // edited (null = the Shared view), exactly like a newly added
          // widget. `...src` used to carry the SOURCE page's sceneId, so a
          // copy from Home pasted on Events landed, invisible, on Home.
          sceneId: s.activeSceneId,
          // Deliberate (unchanged by M0-7): a PASTED copy always lands
          // unlocked, even when its source was locked — the operator is
          // about to position it, and a copy that refuses to move is a
          // worse surprise than one they have to re-lock.
          locked: false,
        }],
        isDirty: true,
      }));
    }
    // A2 — this is a one-shot action (not an ongoing drag), so close
    // the transaction immediately. Leaving activeTransaction open
    // would swallow the NEXT unrelated commit (e.g. typing in a
    // field right after a paste) into this paste's history entry.
    state.endTransaction();
    select(newIds);
  }, [clipboard, select]);

  // Owner-reported bug (2026-12-12): editing shortcuts acted behind an open
  // dialog / menu / popover. Whether an overlay owns the key is read in the
  // CAPTURE phase, before any overlay's own listener runs: an overlay that
  // closes itself on Escape (app confirm, right-click menu) is gone from the
  // DOM by the time this bubble handler runs in a real browser — React flushes
  // the close between listeners — and the Escape would then ALSO deselect.
  // Registered once, at mount, so it precedes every overlay's listener.
  const keyOverlaySnapshot = useRef<{ event: KeyboardEvent | null; locked: boolean; saveLocked: boolean; top: Element | null }>({ event: null, locked: false, saveLocked: false, top: null });
  useEffect(() => {
    const snap = (e: KeyboardEvent) => {
      keyOverlaySnapshot.current = { event: e, locked: overlayLocksDesignEditing(e), saveLocked: overlayLocksSave(), top: topmostOverlay() };
    };
    window.addEventListener('keydown', snap, true);
    return () => window.removeEventListener('keydown', snap, true);
  }, []);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const inInput = isTypingTarget(e.target);
      const mod = e.metaKey || e.ctrlKey;

      // Some browsers go back a page on Backspace: never out of the editor.
      if (e.key === 'Backspace' && !inInput) e.preventDefault();

      // Ctrl/Cmd+S and Ctrl/Cmd+Shift+S: always swallowed — the browser's own
      // "Save page" dialog is never what the operator means inside the editor
      // — but acted on only below the two locks, like every other shortcut.
      const saveKey = isSaveShortcut(e);
      if (saveKey) e.preventDefault();

      // While Preview is showing (the fullscreen modal or the store's
      // previewMode) no shortcut may change the design or send it — delete,
      // nudge, duplicate, copy/paste, undo/redo, save, save as copy — and a
      // selection carried into Preview is never acted on. Read the store
      // fresh so a stale closure cannot miss a just-flipped flag. The modal
      // owns Escape. After Preview closes the design is still unsaved and
      // Save works.
      if (designEditingLocked({ previewMode: useBuilderStore.getState().previewMode, previewOpen })) return;

      // While a dialog, menu or popover owns the key — it was pressed inside
      // one, focus is inside one, or a blocking overlay is open anywhere — no
      // shortcut may edit the design (delete, nudge, duplicate, copy/paste,
      // undo/redo, text format). Escape belongs to the TOPMOST overlay: the
      // shell closes it only when it is one of the shell's own (Keyboard
      // shortcuts, Version history); it never also deselects behind it.
      const snapshot = keyOverlaySnapshot.current.event === e
        ? keyOverlaySnapshot.current
        : { locked: overlayLocksDesignEditing(e), saveLocked: overlayLocksSave(), top: topmostOverlay() };
      // 2026-12-15 (defect found in review) — the save keys are held only by a
      // MODAL overlay. Pressed while typing in an editing tool that floats over
      // the design (a popover, a colour picker, the right-click menu's fields)
      // they save, and what is typed there is committed first.
      const saveHeld = saveKey && snapshot.saveLocked;
      if (saveHeld || (!saveKey && snapshot.locked) || (e.key === 'Escape' && snapshot.top)) {
        const own = snapshot.top?.getAttribute('data-builder-overlay-id') ?? null;
        if (e.key === 'Escape' && !e.defaultPrevented) {
          if (own === 'shortcuts') { e.preventDefault(); setShowShortcuts(false); }
          else if (own === 'history') { e.preventDefault(); setHistoryOpen(false); }
        } else if (own === 'shortcuts' && ((e.key === '?' && !mod) || (mod && e.key === '/'))) {
          e.preventDefault();
          setShowShortcuts(false);
        }
        return;
      }

      if (saveKey) {
        if (e.repeat) return;
        commitPendingFieldEdits(); // also before Save As / Save to my templates
        if (e.shiftKey) handleSaveAs();
        // A starter (system) template has no in-place Save: the API refuses
        // it (403 TEMPLATE_SYSTEM_READ_ONLY). Ctrl+S does what the toolbar's
        // "Save to my templates" button does.
        else if (template.isSystem) handleCustomize();
        else handleSave();
        return;
      }

      if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        if (inInput) return;
        e.preventDefault();
        undo();
        return;
      }

      if (mod && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) {
        if (inInput) return;
        e.preventDefault();
        redo();
        return;
      }

      if (inInput) return;

      // Owner-reported bug (2026-12-12): Ctrl/Cmd+B / I / U and
      // Ctrl/Cmd+Shift+X were advertised (Shortcuts dialog, button tooltips)
      // but did nothing. Each now does what its bottom-bar button does on the
      // selected text widget(s): one undoable step, template marked dirty.
      // Typing in a field or on the canvas returned above (inInput), so the
      // browser keeps its own behaviour there; Preview returned before that.
      const formatToggle = textFormatShortcut(e);
      if (formatToggle) {
        const state = useBuilderStore.getState();
        const targets = state.zones.filter((z) => state.selectedIds.includes(z.id) && supportsTextFormatShortcut(z.widgetType));
        if (targets.length === 0) return;
        e.preventDefault();
        if (e.repeat) return;
        const value = nextToggleValue(targets.map((z) => z.defaultConfig as Record<string, unknown> | undefined), formatToggle);
        updateZones(targets.map((z) => z.id), (z) => ({ defaultConfig: { ...(z.defaultConfig || {}), [formatToggle]: value } }), true);
        return;
      }

      // `?` (existing) AND Cmd/Ctrl+/ (Canva-standard) both toggle
      // the shortcuts modal. Cmd+/ is the discoverable form because
      // operators expect it from every modern design tool.
      if ((e.key === '?' && !mod) || (mod && e.key === '/')) {
        e.preventDefault();
        setShowShortcuts((v) => !v);
        return;
      }

      if (e.key === 'Escape') {
        // A canvas gesture cancelled by this Escape (BuilderCanvas) has
        // claimed it: cancelling a drag must not also drop the selection.
        if (e.defaultPrevented) return;
        if (showShortcuts) { setShowShortcuts(false); return; }
        select(null);
        return;
      }

      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedIds.length > 0) {
        e.preventDefault();
        if (!deleteSelectedBoardField()) removeSelected();
        return;
      }

      if (mod && e.key.toLowerCase() === 'd' && selectedIds.length > 0) {
        e.preventDefault();
        if (useBuilderStore.getState().activeMediaField) return;
        // One edit for the whole selection: one undo, every copy selected.
        useBuilderStore.getState().duplicateZones(selectedIds);
        return;
      }

      if (mod && e.key.toLowerCase() === 'c' && selectedIds.length > 0) {
        e.preventDefault();
        const state = useBuilderStore.getState();
        setClipboard(state.zones.filter(z => selectedIds.includes(z.id)).map(z => ({ ...z })));
        return;
      }

      if (mod && e.key.toLowerCase() === 'v' && clipboard && clipboard.length > 0) {
        e.preventDefault();
        pasteClipboard();
        return;
      }

      if (selectedIds.length > 0 && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : (e.altKey ? 0.1 : 1);
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        if (nudgeSelectedBoardField(dx, dy)) return;
        const state = useBuilderStore.getState();
        // 2026-12-12 (owner-reported) — move the selection as ONE block: a
        // single delta, clamped by the group's collective bounds, so relative
        // offsets survive. Clamping each zone separately at the canvas edge
        // let the far zone stop while the near one kept going (two 15 %-wide
        // widgets at 50 % and 85 % ended at 80 % and 85 %).
        // Rotated members limit the block by their visible corners
        // (2026-12-13), measured on the template's own aspect.
        const delta = groupNudgeDelta(
          state.zones.filter((z) => selectedIds.includes(z.id)), dx, dy,
          { width: state.meta.screenWidth, height: state.meta.screenHeight },
        );
        if (!delta) return;
        state.beginTransaction();
        updateZones(selectedIds, (z) => ({ x: z.x + delta.dx, y: z.y + delta.dy }));
        state.endTransaction();
        return;
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [selectedIds, clipboard, undo, redo, select, removeSelected, duplicateZone, updateZones, handleSave, handleSaveAs, handleCustomize, template.isSystem, showShortcuts, pasteClipboard, previewOpen]);

  useEffect(() => {
    // beforeunload is the LAST line of defence against losing unsaved
    // edits when the operator hits ⌘R / F5 / closes the tab. Browsers
    // intentionally hardcode the dialog message ("Leave site? Changes
    // you made may not be saved") for security — we cannot replace it
    // with our themed AppDialog. Every OTHER confirm/alert in the app
    // uses appConfirm/appAlert; this one's the documented exception.
    //
    // It depends on unsaved work ALONE. It used to be skipped while Preview
    // was showing ("no edits happen there") — but edits made before Preview
    // are still unsaved — and for a starter (system template), whose edits
    // are unsaved until "Save to my templates" has made the copy: a refresh
    // after a failed copy lost them without a word.
    const warn = (e: BeforeUnloadEvent) => {
      // Read at the moment of leaving, not from this render: a save that lands
      // just before a navigation ("Put on a screen") has not re-rendered yet.
      if (useBuilderStore.getState().isDirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', warn);
    // Same answer for the unsaved-work registry (StaleBundleWatcher).
    const unregister = registerUnsavedWork(() => useBuilderStore.getState().isDirty);
    return () => {
      window.removeEventListener('beforeunload', warn);
      unregister();
    };
  }, []);

  // 2026-10-12 (owner) — Scenes are "Pages", and they only exist for an
  // interactive (touch) template: the Pages tab and the page strip under the
  // canvas are hidden otherwise. Existing multi-page templates stay
  // interactive by definition (pages.ts), so no saved page goes unreachable.
  const tPages = useTranslations('builderPages');
  const interactive = useBuilderStore((s) => isInteractiveTemplate(s));
  const scenesForPreview = useBuilderStore((s) => s.scenes);
  // Preview follows the stored Touch setting, not `interactive` (which also
  // keeps the Pages tab open for a multi-page board): a touch-off screen
  // plays its pages in turn, and Preview has to show that (2026-12-12).
  const touchForPreview = useBuilderStore((s) => s.isTouchEnabled);
  useEffect(() => {
    if (!interactive && panel === 'scenes') setPanel('widgets');
  }, [interactive, panel]);

  const allPanels: Array<{ key: PanelKey; label: string; icon: LucideIcon }> = [
    { key: 'widgets', label: tx('widgets'), icon: Plus },
    // Phase 1 App Library (2026-06-30) — curated integrations (YouTube,
    // Slides, Weather, Calendar, QR, etc). Separate tab from Widgets so the
    // two mental models ("build a layout piece" vs "connect a real-world
    // service") don't get muddled in one flat list of 400+ tiles.
    { key: 'apps', label: tx('apps'), icon: AppWindow },
    { key: 'background', label: tx('background'), icon: Paintbrush },
    { key: 'layers', label: tx('layers'), icon: Layers },
    // Phase D2.5 — Scenes panel slots between Layers and Properties so
    // the operator's mental model is "layers within this scene → drill
    // out to scenes → drill into a specific zone."
    { key: 'scenes', label: tPages('tab'), icon: Layers3 },
    { key: 'properties', label: tx('properties'), icon: Settings2 },
    { key: 'brand', label: tx('brand'), icon: Palette },
    // Flagship Slice 1a — deterministic "Review" checks (off-screen, tap
    // targets, hairline elements) with one-tap, undoable fixes.
    { key: 'review', label: tx('review'), icon: Sparkles },
  ];
  const panels = interactive ? allPanels : allPanels.filter((p) => p.key !== 'scenes');

  const handleDragStart = (event: any) => {
    const { active } = event;
    if (active.data.current?.type === 'widget-palette-item' || active.data.current?.type === 'variant-tile' || active.data.current?.type === 'app-tile') {
      setActiveDragType(active.data.current.widgetType);
    }
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { over, active } = event;
    setActiveDragType(null);
    if (over && over.id === 'builder-canvas') {
      const type = active.data.current?.widgetType;
      if (!type) return;

      const isVariantTile = active.data.current?.type === 'variant-tile';
      const variantId = active.data.current?.variantId as string | undefined;
      const variantConfig = (active.data.current?.defaultConfig || {}) as Record<string, any>;

      // 2026-05-03 — operator: "one widget overwrites the next 6 widgets
      // in the same category." The previous code ran a SWAP path here:
      // when a single zone was selected and a variant-tile was dragged,
      // the selected zone's variant got REPLACED — regardless of where
      // the drop landed on the canvas. Result: clicking through six
      // bell-schedule variants in a row overwrote the same zone six
      // times instead of creating six separate zones, because addZone
      // auto-selects the most recent zone (so EVERY follow-up tile
      // qualified as a "swap target").
      //
      // The original "drag X onto Y → Y takes X's style" partner
      // request never actually checked whether the drop fell inside Y.
      // The Properties panel's "Widget Theme" dropdown is the right
      // surface for swapping a zone's look. Both DRAG and CLICK from
      // the picker are now pure ADD gestures so the behavior is
      // predictable: tap a tile, get a new zone. Period.

      // ADD path — resolve the drop point to template-percentage space
      // (0-100) so the new zone CENTERS on the cursor instead of
      // stacking at the default 10,10. dnd-kit gives us the active
      // rect (where the dragged ghost ended) + the over rect (the
      // canvas's bounding box). Center of the active rect, expressed
      // as a percentage of the canvas, is the drop coordinate.
      let dropAt: { x: number; y: number } | undefined;
      const rect: any = (event as any).active?.rect?.current?.translated || (event as any).active?.rect?.current?.initial;
      const overRect: any = (event as any).over?.rect;
      if (rect && overRect && overRect.width > 0 && overRect.height > 0) {
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        dropAt = {
          x: ((cx - overRect.left) / overRect.width) * 100,
          y: ((cy - overRect.top) / overRect.height) * 100,
        };
      }
      // 2026-10-12 (owner) — an Apps tile drags exactly like a widget tile:
      // dropped on the canvas it lands where it was let go, as a "Set up
      // <App>" zone whose setup opens in Properties (app-zone.ts).
      if (active.data.current?.type === 'app-tile') {
        const app = getApp(String(active.data.current?.appId || ''));
        if (app) addAppZone(app, { dropAt });
        return;
      }
      // Wave B / editor-crush B6a (2026-07-02): thread the smart drop size
      // so dragged tiles land at their natural footprint (LOGO small,
      // TICKER full-width strip, divider line wide-short) instead of the
      // generic 40×30 box. resolveDropSize returns undefined for unmapped
      // types — addZone's existing default sizing still applies there.
      // Phase 2 (2026-09-11) — a drop onto a board that is still nothing but
      // the seeded full-screen `EMPTY` placeholder FILLS that placeholder
      // instead of laying a 40×30 box on top of it. Dropping "on top" left
      // the unexplained rectangle behind the new widget forever, which is
      // exactly the first-run confusion this phase exists to remove. Scoped
      // hard to the blank case: with any real content on the canvas, a drag
      // still adds, unchanged.
      const st = useBuilderStore.getState();
      if (variantId === 'image-basic' || variantId === 'video-basic') {
        openMediaPicker({ kind: variantId === 'image-basic' ? 'image' : 'video', dropAt });
        return;
      }
      const blankPlaceholder =
        st.zones.length === 1 && st.zones[0].widgetType === 'EMPTY' ? st.zones[0] : null;
      if (blankPlaceholder) {
        st.setZoneWidget(blankPlaceholder.id, type, variantId, variantConfig);
        return;
      }

      const id = addZone(type, dropAt, resolveDropSize(type, variantId));
      // If dragged from the variant picker (no swap target), also seed
      // the variant + its defaultConfig on the new zone.
      if (isVariantTile && variantId) {
        // A Home / Back / Close button lands already linked to the start page.
        const tap = defaultTapActionFor(variantId, useBuilderStore.getState().scenes);
        useBuilderStore.getState().updateZone(id, {
          defaultConfig: { ...seedDefaultConfig(type), ...variantConfig, variant: variantId },
          ...(tap ? { touchAction: tap } : {}),
        });
      }
    }
  };


  // Clicking an editable element on a packaged board posts
  // `educms-field-click` from inside the (sandboxed) iframe. The handler
  // that acts on it lives in PropertiesPanel — which is only mounted
  // while the PROPERTIES tab is open. So an operator sitting on Widgets,
  // Apps or Brand could click straight at the thing they wanted to change
  // and nothing whatsoever would happen; the affordance existed one tab
  // away from where they were looking. Switch to Properties and HOLD the
  // click for the editor that will answer it (board-click-handoff.ts).
  //
  // No timer guesses when that editor is ready. Until 2026-12-14 the click
  // was replayed once, 60 ms after the switch: the panel, its on-demand
  // editor chunk and that editor's read of the board all had to finish
  // inside those 60 ms, and when they did not the first click did nothing.
  // The click is held whatever tab is open — Properties may be showing
  // another object, or an editor that has not listed its rows yet — and
  // anything else the operator does in the builder ends the wait, so a late
  // answer never takes the caret from where they have gone on to type.
  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      // H-9 (2026-10-11): a board click comes from a board iframe in this
      // document — never from another window.
      if (!isFromDocumentFrame(e)) return;
      const d = e.data as { type?: string; key?: unknown } | null;
      if (!d || typeof d !== 'object') return;
      if (d.type !== 'educms-field-click' || typeof d.key !== 'string') return;
      const frames = document.querySelectorAll<HTMLIFrameElement>('[data-zone-id] iframe');
      let zoneId: string | null = null;
      for (let i = 0; i < frames.length; i++) {
        if (frames[i].contentWindow === e.source) { zoneId = frames[i].closest<HTMLElement>('[data-zone-id]')?.dataset.zoneId ?? null; break; }
      }
      holdBoardClick(d as BoardFieldClick, zoneId);
      // The row lives in the editor of the board that was clicked, so that
      // board has to be the selection. A board with movable texts and a click
      // on a photo already select their zone (ExternalBoardFieldBridge); a
      // menu board's text did not, and with another object or nothing
      // selected the click opened Properties on something else.
      // (Not a locked board: a lock keeps an object out of the selection on
      // the canvas, and two zones showing the same board can both be armed.)
      const store = useBuilderStore.getState();
      const clicked = zoneId ? store.zones.find((z) => z.id === zoneId) : undefined;
      if (clicked && !clicked.locked && !store.previewMode && !store.selectedIds.includes(clicked.id)) store.select(clicked.id);
      if (panel !== 'properties') setPanel('properties');
    };
    // A press or a key in the builder itself (a board's own events stay in
    // its frame) is the operator going on to something else.
    const onOtherGesture = () => dropBoardClick();
    window.addEventListener('message', onMsg);
    window.addEventListener('pointerdown', onOtherGesture, true);
    window.addEventListener('keydown', onOtherGesture, true);
    return () => {
      window.removeEventListener('message', onMsg);
      window.removeEventListener('pointerdown', onOtherGesture, true);
      window.removeEventListener('keydown', onOtherGesture, true);
    };
  }, [panel]);


  /**
   * ── THE CLICK THAT DID NOTHING (2026-09-12) ──────────────────────────
   * Operator, after a failed demo: "the widgets still arent editable … its
   * like the first widgets are just links to the real ones." Reproduced on a
   * fresh blank board: a plain mouse CLICK on a picker card left the zone
   * empty and the "board is still empty" notice up, while keyboard ENTER on
   * the same card filled the board. Same onPick handler both ways.
   *
   * Cause: this DndContext had NO sensors prop, so dnd-kit's default
   * PointerSensor activated a drag on bare pointerdown — before the click
   * could fire — and handleDragEnd correctly ignores a drag that ends with
   * `over: null`. Every tile click became a zero-distance drag dropped on
   * nothing. dnd-kit documents exactly this: without an activation
   * constraint, onClick on a draggable is unreliable.
   *
   * An 8px distance constraint means a click is a click and a drag is a
   * drag. The keyboard sensor keeps the a11y path that was the only thing
   * working. No behaviour change for real drags — they all move further
   * than 8px.
   */
  const dndSensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor),
  );

  return (
    <DndContext sensors={dndSensors} onDragStart={handleDragStart} onDragEnd={handleDragEnd}>
      <div className="fixed inset-0 bg-slate-50 z-[999] flex flex-col font-sans text-slate-800 selection:bg-indigo-500/30">
      <BuilderToolbar
        onBack={handleBack}
        onSave={handleSave}
        onSaveAs={() => handleSaveAs()}
        onCustomize={handleCustomize}
        onDiscard={handleDiscard}
        onPreview={() => setPreviewOpen(true)}
        saveStatus={saveStatus}
        saveError={saveError}
        // The bar below this toolbar already says what failed, with "Try
        // again": the chip must not announce the same failure a second time.
        saveErrorInBar={saveStatus === 'error' && !!saveError && !saveConflict}
        lastSavedAt={lastSavedAt}
        onOpenHistory={() => setHistoryOpen(true)}
        onPutOnScreen={handlePutOnScreen}
        puttingOnScreenBusy={puttingOnScreenId === template.id}
        scheduledScreens={scheduledScreens}
      />

      {/* The same template open in another tab of this browser: said once,
          plainly, before two tabs save over each other. */}
      {otherTabs > 0 && !otherTabNoticeDismissed && (
        <div data-testid="other-tab-notice" role="status" className="shrink-0 flex items-center gap-3 px-4 py-2 bg-amber-50 border-b border-amber-200">
          <AlertTriangle className="w-4 h-4 shrink-0 text-amber-500" aria-hidden />
          <p className="text-xs font-medium text-amber-900 flex-1 min-w-0">
            {savedElsewhere ? tRecovery('savedInOtherTab') : tRecovery('openInOtherTab')}
          </p>
          <button
            type="button"
            onClick={() => setOtherTabNoticeDismissed(true)}
            className="shrink-0 px-3 py-1.5 bg-white border border-amber-200 hover:bg-amber-100 text-amber-800 text-xs font-bold rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-amber-400"
          >
            {tSave('dismiss')}
          </button>
        </div>
      )}

      {/* 2026-12-13 — a restore that changed which pages the design has:
          Undo starts again from here, and this is where the rest still is. */}
      {restorePagesNotice && (
        <div data-testid="restore-pages-notice" role="status" className="shrink-0 flex items-center gap-3 px-4 py-2 bg-amber-50 border-b border-amber-200">
          <AlertTriangle className="w-4 h-4 shrink-0 text-amber-500" aria-hidden />
          <p className="text-xs font-medium text-amber-900 flex-1 min-w-0">
            {tRecovery('restoreFreshUndo')}
            {restorePagesNotice.kept ? <>{' '}{tRecovery('restoreFreshUndoKept')}</> : null}
          </p>
          <button
            type="button"
            onClick={() => setRestorePagesNotice(null)}
            className="shrink-0 px-3 py-1.5 bg-white border border-amber-200 hover:bg-amber-100 text-amber-800 text-xs font-bold rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-amber-400"
          >
            {tSave('dismiss')}
          </button>
        </div>
      )}

      {/* C1 — draft-recovery bar. One row per draft (newest first), each with
          what it is, how old it is and how it stands against the saved copy,
          so the choice is between two named things. 2026-12-12: several
          sessions can each have left one; "Restore" is one undo step. */}
      {/* 2026-12-14 — the autosave could not store the unsaved changes on this
          device: said while it matters, until a later autosave lands or the
          design is saved. */}
      {backupProblem && (
        <BackupFailedNotice
          reason={backupProblem}
          // A starter has no in-place Save: its Save is "Save to my templates".
          onSave={() => void (template.isSystem ? handleCustomize() : handleSave())}
          onSaveAs={() => void handleSaveAs()}
        />
      )}

      {draftOffers.length > 0 && (
        <div data-testid="draft-recovery-bar" className="shrink-0 bg-indigo-50 border-b border-indigo-200">
          {draftOffers.slice(0, MAX_OFFERS_SHOWN).map((offer) => (
            <div key={offer.key} data-testid="draft-offer" data-draft-key={offer.key} data-draft-kind={offer.draft.kind} data-draft-standing={offer.standing} className="flex items-center gap-3 px-4 py-2.5">
              <RefreshCw className="w-4 h-4 shrink-0 text-indigo-500" aria-hidden />
              <p className="text-xs font-medium text-indigo-900 flex-1 min-w-0">
                {offer.draft.kind === 'replaced'
                  ? tRecovery(offer.draft.replacedBy === 'saved-copy' ? 'keptBeforeReload' : offer.draft.replacedBy === 'draft' ? 'keptBeforeDraftRestore' : 'keptBeforeRestore', { age: ageText(offer.draft.savedAt), count: offer.draft.zones.length })
                  : tRecovery('unsavedFromEarlier', { age: ageText(offer.draft.savedAt), count: offer.draft.zones.length })}
                {' '}
                {offer.draft.kind !== 'replaced' && offer.standing === 'diverged' && savedCopyAt
                  ? <span className="font-bold">{tRecovery('savedCopyChanged', { age: ageText(Date.parse(savedCopyAt)) })}</span>
                  : offer.draft.kind !== 'replaced' && savedCopyAt
                    ? tRecovery('savedCopyFrom', { age: ageText(Date.parse(savedCopyAt)) })
                    : null}
              </p>
              <button
                type="button"
                onClick={() => handleDiscardDraft(offer)}
                className="shrink-0 px-3 py-1.5 bg-white border border-indigo-200 hover:bg-indigo-100 text-indigo-700 text-xs font-bold rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-400"
              >
                {tRecovery('discard')}
              </button>
              <button
                type="button"
                onClick={() => void handleRestoreDraft(offer)}
                className="shrink-0 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-400"
              >
                {tRecovery('restore')}
              </button>
            </div>
          ))}
          <div className="flex items-center gap-3 px-4 pb-2">
            <p className="flex-1 min-w-0 text-[11px] text-indigo-700">
              {draftOffers.length > MAX_OFFERS_SHOWN ? tRecovery('moreDrafts', { count: draftOffers.length - MAX_OFFERS_SHOWN }) : null}
            </p>
            {/* 2026-12-14 — everything kept on this device for the design. */}
            <button
              type="button"
              onClick={() => setKeptListOpen(true)}
              className="shrink-0 text-[11px] font-bold text-indigo-700 underline hover:text-indigo-900 rounded focus:outline-none focus:ring-2 focus:ring-indigo-400"
            >
              {tRecovery('showAll', { count: keptCount })}
            </button>
          </div>
        </div>
      )}

      {keptListOpen && (
        <KeptOnDeviceDialog
          templateId={draftsReadIds}
          owner={draftOwnerId}
          serverUpdatedAt={savedCopyAt ?? template.updatedAt ?? null}
          isOwnSession={(id) => id === sessionIdRef.current}
          liveElsewhere={liveElsewhere}
          shownKeys={new Set(draftOffers.slice(0, MAX_OFFERS_SHOWN).map((o) => o.key))}
          ageText={ageText}
          onRestore={(offer) => void handleRestoreDraft(offer)}
          onDiscard={handleDiscardKept}
          onClose={() => setKeptListOpen(false)}
        />
      )}

      {/* C2 — save-conflict bar. Shown when a Save 409s because the row
          moved since we loaded/last-saved it. Same one-bar-two-buttons
          shape as the draft-recovery bar; rose tint marks it as the
          more urgent of the two (an actual write was just blocked).
          C2 sweep follow-up (2026-07-03) — Restore 409s reuse this exact
          bar (see handleRestoreVersion); only the verb in the copy
          changes based on which operation was blocked. */}
      {saveConflict && (
        <div data-testid="save-conflict-bar" className="shrink-0 flex items-center gap-3 px-4 py-2.5 bg-rose-50 border-b border-rose-200">
          <AlertTriangle className="w-4 h-4 shrink-0 text-rose-500" aria-hidden />
          <p className="text-xs font-medium text-rose-900 flex-1 min-w-0">
            {reloadingSaved
              ? tRecovery('reloadingSaved')
              : tRecovery(saveConflict.restoreVersionId ? 'conflictRestore' : 'conflictSave', { age: ageText(Date.parse(saveConflict.serverUpdatedAt)) })}
          </p>
          <button
            type="button"
            onClick={() => void handleReloadTheirs()}
            disabled={reloadingSaved}
            className="disabled:opacity-50 shrink-0 px-3 py-1.5 bg-white border border-rose-200 hover:bg-rose-100 text-rose-700 text-xs font-bold rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-rose-400"
          >
            {tRecovery('conflictReload')}
          </button>
          <button
            type="button"
            onClick={handleOverwrite}
            disabled={reloadingSaved}
            className="disabled:opacity-50 shrink-0 px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-rose-400"
          >
            {tRecovery('conflictOverwrite')}
          </button>
        </div>
      )}

      {reloadFailed && (
        <div data-testid="reload-error" role="alert" className="shrink-0 flex items-center gap-3 px-4 py-2 bg-rose-50 border-b border-rose-200">
          <p className="text-xs font-medium text-rose-900 flex-1 min-w-0">{tRecovery('reloadFailed')}</p>
          <button type="button" onClick={() => setReloadFailed(false)} className="shrink-0 px-3 py-1.5 bg-white border border-rose-200 hover:bg-rose-100 text-rose-700 text-xs font-bold rounded-lg">
            {tSave('dismiss')}
          </button>
        </div>
      )}

      {/* 2026-12-12 (owner-reported) — a refused save, in words. It used to
          show only as a 10px "Save failed" chip with the reason in a hover
          tooltip, so a paste that broke saving looked like nothing at all.
          "Try again" repeats the operation that failed (Save, or the
          starter template's "Save to my templates"). */}
      {saveStatus === 'error' && saveError && !saveConflict && (
        <div data-testid="save-error-bar" role="alert" className="shrink-0 flex items-center gap-3 px-4 py-2.5 bg-rose-50 border-b border-rose-200">
          <AlertTriangle className="w-4 h-4 shrink-0 text-rose-500" aria-hidden />
          <p className="text-xs font-medium text-rose-900 flex-1 min-w-0">
            <span className="font-bold">{tSave('notSaved')}</span> {saveError}
          </p>
          <button
            type="button"
            onClick={handleRetrySave}
            className="shrink-0 px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-rose-400"
          >
            {tSave('retry')}
          </button>
          <button
            type="button"
            onClick={() => setSaveStatus('idle')}
            className="shrink-0 px-3 py-1.5 bg-white border border-rose-200 hover:bg-rose-100 text-rose-700 text-xs font-bold rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-rose-400"
          >
            {tSave('dismiss')}
          </button>
        </div>
      )}

      {/* 2026-12-15 (a defect found in review) — a save whose write got no
          answer and could not be read back. The editor cannot tell whether it
          landed, so it says exactly that — never "changed somewhere else" —
          and nothing is sent until the operator checks again (which reads the
          template back and judges it first) or opens the copy to look. */}
      {saveUnconfirmed && saveUnconfirmed.templateId === template.id && !saveConflict && (
        <div data-testid="save-unconfirmed-bar" role="alert" className="shrink-0 flex items-center gap-3 px-4 py-2.5 bg-amber-50 border-b border-amber-200">
          <AlertTriangle className="w-4 h-4 shrink-0 text-amber-500" aria-hidden />
          <p className="text-xs font-medium text-amber-900 flex-1 min-w-0">
            {saveUnconfirmed.kind === 'copy'
              ? tSave('copyUnconfirmed', { name: saveUnconfirmed.name })
              : saveUnconfirmed.kind === 'restore' ? tSave('restoreUnconfirmed') : tSave('saveUnconfirmed')}
          </p>
          <button
            type="button"
            onClick={handleRetrySave}
            className="shrink-0 px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-amber-400"
          >
            {tSave('checkAgain')}
          </button>
          {saveUnconfirmed.kind === 'copy' && routeParams?.schoolId && (
            <button
              type="button"
              onClick={() => router.push(`/${routeParams.schoolId}/templates/builder/${saveUnconfirmed.copyId}`)}
              className="shrink-0 px-3 py-1.5 bg-white border border-amber-200 hover:bg-amber-100 text-amber-800 text-xs font-bold rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-amber-400"
            >
              {tSave('openCopy')}
            </button>
          )}
          <button
            type="button"
            onClick={() => setSaveUnconfirmed(null)}
            className="shrink-0 px-3 py-1.5 bg-white border border-amber-200 hover:bg-amber-100 text-amber-800 text-xs font-bold rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-amber-400"
          >
            {tSave('dismiss')}
          </button>
        </div>
      )}

      {/* C3 — version history panel. A simple anchored dropdown (not a
          full modal) so it reads as a lightweight peek, matching the
          "History" affordance's weight — not a destructive workflow.
          Lists the 5 most recent saves with relative times + Restore;
          restoring re-inits the store from the server's response
          (same pattern as C2's "Reload theirs"). */}
      {historyOpen && (
        <>
          <div
            className="fixed inset-0 z-[1000]"
            onClick={() => setHistoryOpen(false)}
            aria-hidden
          />
          <div
            role="dialog"
            aria-label={tx('versionHistory')}
            data-builder-overlay-id="history"
            className="absolute right-4 top-16 z-[1001] w-80 max-h-[70vh] overflow-y-auto bg-white border border-slate-200 rounded-xl shadow-xl"
          >
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-800">{tx('versionHistory')}</h3>
              <button
                type="button"
                onClick={() => setHistoryOpen(false)}
                aria-label={tx('closeVersionHistory')}
                className="p-1 hover:bg-slate-100 rounded text-slate-400 hover:text-slate-600 focus:outline-none focus:ring-2 focus:ring-indigo-400"
              >
                <X className="w-3.5 h-3.5" aria-hidden />
              </button>
            </div>
            <div className="p-2">
              {versionsQuery.isLoading && (
                <p className="text-xs text-slate-400 px-2 py-3 text-center">{tx('loading')}</p>
              )}
              {restoreError && (
                <p data-testid="restore-error" role="alert" className="text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2 mb-2">
                  <span className="font-bold">{tRecovery('restoreFailed')}</span> {restoreError}
                </p>
              )}
              {versionsQuery.isError && (
                <p className="text-xs text-rose-500 px-2 py-3 text-center">{tx('couldntLoadVersionHistory')}</p>
              )}
              {!versionsQuery.isLoading && !versionsQuery.isError && (versionsQuery.data?.length ?? 0) === 0 && (
                <p className="text-xs text-slate-400 px-2 py-3 text-center">
                  {tx('noSavedVersionsYetHistoryStarts')}
                </p>
              )}
              {versionsQuery.data?.map((v) => (
                <div
                  key={v.id}
                  className="flex items-center gap-2 px-2 py-2 rounded-lg hover:bg-slate-50"
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-slate-700" title={new Date(v.createdAt).toLocaleString()}>
                      {formatDraftAge(Date.parse(v.createdAt))}
                    </div>
                    {v.byUser?.email && (
                      <div className="text-[10px] text-slate-400 truncate">{v.byUser.email}</div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRestoreVersion(v.id)}
                    disabled={restoringVersionId !== null}
                    className="shrink-0 px-2.5 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-[11px] font-bold rounded-lg transition-colors disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-indigo-400 flex items-center gap-1"
                  >
                    {restoringVersionId === v.id
                      ? <RefreshCw className="w-3 h-3 animate-spin" aria-hidden />
                      : null}
                    {tx('restore')}
                  </button>
                </div>
              ))}
              {/* 2026-12-14 — after the saved versions, what this device keeps:
                  reachable even when the recovery bar is not showing. */}
              {!template.isSystem && (
                <button
                  type="button"
                  onClick={() => { setHistoryOpen(false); setKeptListOpen(true); }}
                  className="w-full mt-1 border-t border-slate-100 px-2 py-2 text-left text-xs font-semibold text-indigo-700 hover:bg-indigo-50 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-400"
                >
                  {tRecovery('historyKept', { count: keptCount })}
                </button>
              )}
            </div>
          </div>
        </>
      )}

      {/* Starter-template explainer. System presets can't be overwritten;
          editing forks the operator's own copy. Without this banner the
          operator edits, sees no Save button, and thinks "I can't update
          anything" (Domino's pilot, 2026-05-31).
          NOTE: this is explanatory ONLY — the actual CTA is the single
          "Save to my templates" button in the toolbar above. The banner used
          to ALSO render its own button, which produced TWO identical save
          buttons for any system preset (both calling handleCustomize). Dropped
          the duplicate; the text now points at the toolbar button. */}
      {template.isSystem && (
        <div className="shrink-0 flex items-center gap-3 px-4 py-2.5 bg-amber-50 border-b border-amber-200">
          <Sparkles className="w-4 h-4 shrink-0 text-amber-500" aria-hidden />
          <p className="text-xs font-medium text-amber-900 flex-1 min-w-0">
            {tSave.rich('starterNote', { b: (c) => <strong>{c}</strong> })}
          </p>
          {/* A starter has no History panel, where "Kept on this device" lives
              for other designs: everything this device keeps for the starter
              (its maker's drafts, passed over or kept before a restore) is
              reachable here whenever there is any (invariant 8). */}
          {keptCount > 0 && (
            <button
              type="button"
              data-testid="starter-kept-on-device"
              onClick={() => setKeptListOpen(true)}
              className="shrink-0 text-[11px] font-bold text-amber-900 underline hover:text-amber-950 rounded focus:outline-none focus:ring-2 focus:ring-amber-400"
            >
              {tRecovery('historyKept', { count: keptCount })}
            </button>
          )}
        </div>
      )}

      <div className="flex flex-1 overflow-hidden relative">
        {/* Abstract background blobs for premium feel — desktop-only.
            2026-07-01 mobile-perf fix: these decorative blur-[…] blobs sat
            un-gated on the always-mounted builder shell, which the phone
            pays for on every repaint (apps/web/CLAUDE.md Mobile performance
            standard rule #3). `hidden md:block` removes the GPU cost on
            phones with zero visual change on desktop. */}
        <div className="hidden md:block absolute top-0 left-0 w-full h-full overflow-hidden pointer-events-none">
          <div className="absolute -top-[20%] -left-[10%] w-[50%] h-[50%] rounded-full bg-indigo-200/20 blur-[120px]" />
          <div className="absolute top-[60%] -right-[10%] w-[40%] h-[60%] rounded-full bg-sky-200/20 blur-[100px]" />
        </div>

        {/* 2026-05-29 — operator: "i was talking about this tool bar as well,
            it doesnt even work and we have our widget picker to get all this
            stuff." Removed the far-left ADD rail (Text/Image/Video/Webpage/QR/
            Shape) — it duplicated the WIDGETS picker, which adds every one of
            those. One add path now: the WIDGETS tab. */}
        {!previewMode && (
          // 2026-07-01 mobile-perf + mobile-width fix (App Library
          // world-class build): the fixed w-[420px] overflowed a ~380px
          // iPhone viewport (Greg runs the whole product from an iPhone —
          // apps/web/CLAUDE.md mobile-perf preamble), and the always-mounted
          // `backdrop-blur-2xl` re-samples everything behind it on every
          // repaint — a real mobile-perf-guard-class violation (rule #3).
          // `w-full max-w-[92vw] md:w-[420px]` keeps the desktop layout
          // pixel-identical while letting the panel fit a phone; the blur
          // is now breakpoint-gated with a solid fallback bg on mobile.
          <aside className="w-full max-w-[92vw] md:w-[420px] bg-white/95 md:bg-white/70 backdrop-blur-none md:backdrop-blur-2xl border-r border-slate-200/50 flex flex-col shrink-0 shadow-[4px_0_24px_rgba(0,0,0,0.02)] z-10" aria-label={tx('builderTools')}>
            <div
              // 2026-09-11 — EIGHT tabs in a fixed md:w-[420px] rail with no wrap and no
              // scroll meant the last one (Review) was clipped off the edge entirely: an
              // operator could not reach it at all.
              //
              // `flex flex-wrap` made it reachable but not presentable: seven tabs filled
              // row one and Review wrapped alone onto row two, stretched by `flex-1`, which
              // reads as a rendering fault rather than a layout. A fixed 4-column grid gives
              // two even rows of four at every width — deterministic, symmetric, and it
              // survives adding a ninth tab (it becomes 3×4) instead of orphaning another.
              className="grid grid-cols-4 p-2 gap-1 border-b border-slate-200/50 bg-white/40"
              role="tablist"
              aria-label={tx('panel')}
            >
              {panels.map(tab => {
                const Icon = tab.icon;
                const active = panel === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setPanel(tab.key)}
                    // a11y wave (2026-08-24) — the inactive-tab
                    // text-slate-400 measured 2.58:1 against this bar's
                    // near-white backdrop via axe-core; text-slate-500
                    // clears WCAG AA's 4.5:1 floor.
                    className={`min-w-0 px-1 py-2.5 rounded-lg text-[10px] font-bold uppercase tracking-wider flex flex-col items-center gap-1.5 transition-all duration-200 focus:outline-none focus:ring-2 focus:ring-indigo-400 ${
                      active ? 'text-indigo-600 bg-white shadow-sm ring-1 ring-slate-200/50' : 'text-slate-500 hover:text-slate-600 hover:bg-slate-50/50'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" aria-hidden />
                    {/* `min-w-0` + `truncate`: BACKGROUND is the longest label and a
                        4-up grid on a ~350px phone leaves it ~85px. Truncating is the
                        only outcome here that cannot push a tab off its own row. */}
                    <span className="w-full truncate text-center">{tab.label}</span>
                  </button>
                );
              })}
            </div>
            <div className="flex-1 overflow-y-auto" role="tabpanel">
              {panel === 'widgets' && <VariantPicker replaceZoneId={replaceZoneId} />}
              {panel === 'apps' && <AppLibraryPanel />}
              {panel === 'background' && <BackgroundPanel />}
              {panel === 'layers' && <LayersPanel />}
              {panel === 'scenes' && <ScenesPanel />}
              {panel === 'properties' && <PropertiesPanel />}
              {panel === 'brand' && <BrandKitPanel />}
              {panel === 'review' && <SuggestionsPanel />}
            </div>
            <div className="border-t border-slate-100 p-2">
              <button
                type="button"
                onClick={() => setShowShortcuts(true)}
                className="w-full flex items-center gap-2 px-2 py-1.5 rounded text-[10px] font-semibold text-slate-500 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-400"
              >
                <Keyboard className="w-3 h-3" aria-hidden />
                <span>{tPages.rich('shortcutsHint', { key: () => <kbd className="px-1 rounded bg-slate-100 font-mono text-[10px]">?</kbd> })}</span>
              </button>
            </div>
          </aside>
        )}

        {/* Canvas column: contextual toolbar on top + canvas underneath.
            Wrapping in a flex column keeps the canvas's existing
            scroll behaviour intact.
            2026-04-29 — `relative` so BuilderBottomBar can position
            itself absolute-centered within THIS column (not the
            entire viewport). Operator: "can you center the tool bar
            on the canvas an not on the entire page?" */}
        <div className="flex flex-col flex-1 min-w-0 relative">
          {/* 2026-05-29 — operator: "i see 4 fucking tool bars ... i want the
              main edit area on the left and the bottom floating tool bar,
              not the extra picker or the small floating one. merge that shit."
              Removed the TopContextToolbar (top "Apply to" scope picker) AND
              the BottomToolbarConnected quick-action pill. Both duplicated
              controls that already live in the left Properties panel + this
              ONE persistent BuilderBottomBar (font / size / color + layer /
              duplicate / delete + zoom / grid / undo). Two surfaces now:
              left panel + this bottom bar. */}
          {/* The canvas + its floating bottom bar share one positioned box so
              the page strip (below) never sits under the bar. */}
          <div className="flex flex-col flex-1 min-h-0 relative">
            <BuilderCanvas />
            <MediaInsertPicker />
            <ExternalBoardFieldBridge />
            {!previewMode && interactive && <EmptyPageHint />}
            {!previewMode && <BuilderBottomBar />}
            {/* A6 — right-click context menu on zones + canvas. Shares the
                shell's ⌘C/⌘V clipboard so both surfaces stay in sync. */}
            {!previewMode && (
              <CanvasContextMenu
                clipboard={clipboard}
                onCopy={(z) => setClipboard(z)}
                onPaste={pasteClipboard}
              />
            )}
          </div>
          {/* 2026-10-12 — Pages, like Canva / PowerPoint: every page as a
              thumbnail under the canvas. Interactive templates only. */}
          {!previewMode && interactive && <PageStrip />}
        </div>
      </div>

      <DragOverlay dropAnimation={{ duration: 250, easing: 'cubic-bezier(0.18, 0.67, 0.6, 1.22)' }}>
        {activeDragType ? (
           <div className="w-48 h-32 rounded-xl border-2 border-indigo-500 bg-indigo-50/90 backdrop-blur-md shadow-2xl flex items-center justify-center rotate-3 scale-105">
             <div className="text-indigo-600 font-bold uppercase tracking-widest text-xs flex items-center gap-2">
                <Plus className="w-4 h-4" />{' '}{tx('dropToAdd')}
             </div>
           </div>
        ) : null}
      </DragOverlay>

      {/* Bottom bar moved INSIDE the canvas column above (line ~542)
          so it centers over the canvas instead of the viewport.
          Operator (2026-04-29): "center the tool bar on the canvas
          an not on the entire page". */}

      {/* Discoverable "?" floating button in bottom-right of viewport.
          Without this the only way to find the shortcut sheet was to
          guess `?` or Cmd+/ — Canva surfaces a similar pill in the
          same corner. Hidden in previewMode so demo screenshots stay
          clean. */}
      {!previewMode && (
        <button
          type="button"
          onClick={() => setShowShortcuts(true)}
          aria-label={tx('keyboardShortcuts')}
          title={tx('keyboardShortcutsOrCtrl')}
          className="fixed bottom-4 right-4 z-40 w-10 h-10 rounded-full bg-white text-slate-600 hover:text-indigo-600 shadow-lg border border-slate-200 hover:border-indigo-300 transition-colors flex items-center justify-center font-bold text-sm"
        >
          ?
        </button>
      )}
      {showShortcuts && <ShortcutsModal onClose={() => setShowShortcuts(false)} />}

      {/* Fullscreen template preview — operator: "we need a preview
          button to see the template before we post it". Renders the
          template at native resolution (e.g. 1920×1080) scaled to fit
          the viewport, with widgets running in live=true mode so
          videos play and carousels rotate. */}
      <TemplatePreviewModal
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
        zones={zones as any}
        screenWidth={meta.screenWidth}
        screenHeight={meta.screenHeight}
        bgColor={meta.bgColor || undefined}
        bgGradient={meta.bgGradient || undefined}
        bgImage={meta.bgImage || undefined}
        templateName={meta.name}
        scenes={scenesForPreview}
        touchEnabled={touchForPreview}
      />
    </div>
    </DndContext>
  );
}

// Curated font list for the bottom bar's compact font <select>.
const BOTTOM_BAR_FONTS = [
  'Inter', 'Roboto', 'Open Sans', 'Lato', 'Montserrat', 'Poppins',
  'Oswald', 'Raleway', 'Nunito', 'Source Sans Pro', 'Playfair Display',
  'Merriweather', 'Bebas Neue', 'Caveat', 'Pacifico',
  'Arial', 'Helvetica', 'Georgia', 'Times New Roman', 'Courier New',
];

/** Unified bottom bar — zone-context controls (left) + zoom / undo /
 *  view toggles (right). Replaces FloatingZoneActions + the old
 *  canvas-controls bar. Operator request 2026-04-27. */
function BuilderBottomBar() {
  const tx = useTranslations('builderShell');
  const tB = useTranslations('builderPanel');
  // ── Canvas controls ──────────────────────────────────────────────
  const zoom         = useBuilderStore((s) => s.zoom);
  const setZoom      = useBuilderStore((s) => s.setZoom);
  const past         = useBuilderStore((s) => s.past);
  const future       = useBuilderStore((s) => s.future);
  const undo         = useBuilderStore((s) => s.undo);
  const redo         = useBuilderStore((s) => s.redo);
  const showGrid     = useBuilderStore((s) => s.showGrid);
  const setShowGrid  = useBuilderStore((s) => s.setShowGrid);
  const snapEnabled  = useBuilderStore((s) => s.snapEnabled);
  const setSnap      = useBuilderStore((s) => s.setSnapEnabled);
  const showGuides   = useBuilderStore((s) => s.showGuides);
  const setGuides    = useBuilderStore((s) => s.setShowGuides);

  // ── Zone-context controls ────────────────────────────────────────
  const zones          = useBuilderStore((s) => s.zones);
  const selectedIds    = useBuilderStore((s) => s.selectedIds);
  const updateZone     = useBuilderStore((s) => s.updateZone);
  const duplicateZone  = useBuilderStore((s) => s.duplicateZone);
  const removeSelected = useBuilderStore((s) => s.removeSelected);
  const toggleLock     = useBuilderStore((s) => s.toggleLock);
  const moveLayer      = useBuilderStore((s) => s.moveLayer);
  const select         = useBuilderStore((s) => s.select);

  const [urlOpen,      setUrlOpen]      = useState(false);
  const [dateOpen,     setDateOpen]     = useState(false);
  // 2026-12-11 — with a widget selected, zoom / grid / snap / guides sit
  // behind one "View" button so the bar stays ONE row at 1440 px
  // (with a Text widget selected it wrapped to two). Nothing selected: inline.
  const [viewOpen,     setViewOpen]     = useState(false);
  // Styling one text field (a Button label, a board field) adds a dozen
  // field controls; rotation and the layer / lock / delete actions then sit
  // behind one "More" button so the bar still fits one row at 1440 px.
  const [arrangeOpen,  setArrangeOpen]  = useState(false);
  // …and the brand colors, line height and reset of that field sit behind
  // one "Brand colors, line height and reset" button for the same reason.
  const [textOpen,     setTextOpen]     = useState(false);
  // Each popover's id, named by its button's aria-controls (a disclosure).
  const popoverIdBase = useId();
  const popoverId = (name: 'text' | 'arrange' | 'view' | 'date' | 'url') => `${popoverIdBase}-${name}`;
  // Which control the COUNTDOWN target-date popover draws. Coarse pointer
  // (phone / tablet) keeps the NATIVE input — the OS wheel is the right
  // control there. Read once, lazily; the builder mounts client-side only.
  const [coarsePointer] = useState(
    () => typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches,
  );

  // Close all popovers on Escape
  useEffect(() => {
    if (!urlOpen && !dateOpen && !viewOpen && !arrangeOpen && !textOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setUrlOpen(false); setViewOpen(false); setArrangeOpen(false); setTextOpen(false);
        setDateOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [urlOpen, dateOpen, viewOpen, arrangeOpen, textOpen]);

  // 2026-06-01 — operator: "none of the fields are editable." Every
  // EXTERNAL_HTML signage / menu board is a single full-bleed "Scene" zone,
  // and the builder opens on the template-level Properties view — so the
  // per-zone editor ("Edit text", photo swaps, Brand, Live POS) was hidden
  // until the operator happened to click the zone. Auto-select the sole zone
  // ONCE on load so that editor is visible immediately. The ref guards it so
  // deselecting (clicking empty canvas) still works without snapping back.
  const didAutoSelectSoleZone = useRef(false);
  useEffect(() => {
    if (didAutoSelectSoleZone.current) return;
    if (zones.length === 1 && selectedIds.length === 0) {
      didAutoSelectSoleZone.current = true;
      select(zones[0].id);
    }
  }, [zones, selectedIds, select]);

  const canUndo = past.length > 0;
  const canRedo = future.length > 0;
  const zoomPct = Math.round(zoom * 100);

  // Single-selected zone — zone-context section only shown for single-select
  const selectedZone = selectedIds.length === 1
    ? zones.find((z) => z.id === selectedIds[0]) ?? null
    : null;

  const cfg = (selectedZone?.defaultConfig || {}) as Record<string, any>;
  const setCfg = (patch: Record<string, any>) => {
    if (!selectedZone) return;
    updateZone(selectedZone.id, { defaultConfig: { ...cfg, ...patch } }, true);
  };

  const wt         = selectedZone?.widgetType ?? '';
  const isText      = wt === 'TEXT' || wt === 'RICH_TEXT';
  const isImage     = wt === 'IMAGE' || wt === 'IMAGE_CAROUSEL' || wt === 'LOGO';
  const isPlainMedia = wt === 'IMAGE' || wt === 'VIDEO' || wt === 'LOGO';
  const isClock     = wt === 'CLOCK';
  const isWeather   = wt === 'WEATHER';
  const isTicker    = wt === 'TICKER';
  const isCountdown = wt === 'COUNTDOWN';
  const isWebpage   = wt === 'WEBPAGE';
  // 2026-05-02 — operator: "Toolbar font/size/color controls for
  // welcome message + ticker missing." TICKER takes the standard text-
  // style block cleanly because BuilderZone injects a `!important`
  // CSS rule scoped by `[data-zone-id]` for cfg.fontFamily / fontSize /
  // color (apps/web/src/components/template-builder/BuilderZone.tsx
  // ~line 430). The injection is a no-op for TEXT/RICH_TEXT (those
  // widgets read cfg directly), so wiring TICKER through the same UI
  // costs nothing extra.
  //
  // ANIMATED_WELCOME deliberately stays out — the widget has carefully
  // tuned per-element typography (title/subtitle/ticker/birthdays each
  // pick their own size). A blanket font-size override would collapse
  // the visual hierarchy. PropertiesPanel already exposes per-field
  // controls for those widgets.
  const isTextStyle = isText || isTicker;
  // Sport scoreboard elements (team name / score / clock / segment / stat)
  // read zone-level cfg.fontSize / color / fontWeight / align, so the bottom
  // bar's font + color controls DO apply to them — operator: "i select the
  // team name, try to edit font size + color from the bottom tool bar but it
  // doesnt do anything." They're whole-zone widgets (not [data-field]
  // hotspots), so they use the zone-wide style block, not the per-field one.
  const isSportEl = wt === 'SCOREBOARD' || wt === 'SCORE_HOME' || wt === 'SCORE_AWAY'
    || wt === 'GAME_CLOCK' || wt === 'GAME_SEGMENT' || wt === 'GAME_STAT';

  // 2026-05-08 — per-field text styling for HS widgets and any other
  // widget that supports the existing `cfg._styles[fieldKey]` schema
  // (the same one TopContextToolbar already writes to). The bottom bar
  // surfaces the same font / size / B-I-U-S / color controls and writes
  // to that single shared map; BuilderZone's CSS injection picks up
  // the changes and emits scoped `!important` rules.
  //
  // The active field is tracked two ways, kept in sync via the
  // `template-edit-field` CustomEvent that BuilderZone dispatches on
  // every canvas click of a `[data-field]`. On the panel side, the
  // `StyleableField` wrapper dispatches the same event on focus so
  // that focusing a panel input is equivalent to clicking the canvas
  // text — both light up the bottom bar.
  const storeActiveFieldName = useBuilderStore((s) => s.activeFieldName);
  const storeActiveMediaField = useBuilderStore((s) => s.activeMediaField);
  const setActiveFieldName = useBuilderStore((s) => s.setActiveFieldName);

  // Listen to BuilderZone's canvas-click event so clicking text on the
  // canvas (the gold-standard Canva pattern) also flips the bottom-bar
  // target — not just panel-input focus.
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail as { zoneId?: string; fieldKey?: string } | undefined;
      if (!detail?.fieldKey) return;
      if (selectedZone && detail.zoneId === selectedZone.id) {
        setActiveFieldName(detail.fieldKey);
      }
    };
    window.addEventListener('template-edit-field', handler);
    return () => window.removeEventListener('template-edit-field', handler);
  }, [selectedZone?.id, setActiveFieldName]);

  // 2026-05-29 — Scoreboard elements (the composed sb-* board) aren't
  // `[data-field]` hotspots, so selecting one on the canvas never lit up
  // its matching Properties field. Operator: "i want the hot spot AND the
  // tool bar on the left where i edit the text to get highlighted." When a
  // scoreboard element is selected, fire the SAME `template-edit-field`
  // event a hotspot click fires → PropertiesPanel scrolls to + ring-
  // highlights (is-active-section) the field for that element's primary copy.
  useEffect(() => {
    if (!selectedZone) return;
    const v = String((selectedZone.defaultConfig as Record<string, any> | undefined)?.variant || '');
    const dc = (selectedZone.defaultConfig || {}) as Record<string, any>;
    const primary =
      v.startsWith('sb-team-name') || v.startsWith('sb-team-abbr') ? 'teamName'
      : v.startsWith('sb-team-logo') ? 'logoUrl'
      : v === 'sb-sponsor' ? 'imageUrl'
      : v === 'scoreboard-main' ? 'homeName'
      : (v.startsWith('sb-') && dc.label !== undefined) ? 'label'
      : null;
    if (!primary) return;
    // Let the panel render the field first (the handler also retries),
    // then point it at the primary field for this element.
    const t = setTimeout(() => {
      window.dispatchEvent(
        new CustomEvent('template-edit-field', {
          detail: { zoneId: selectedZone.id, fieldKey: primary, sectionKey: primary },
        }),
      );
    }, 60);
    return () => clearTimeout(t);
  }, [selectedZone?.id]);

  const [, refreshFieldMetrics] = useState(0);
  useEffect(() => {
    const update = () => refreshFieldMetrics(value => value + 1);
    window.addEventListener('educms-field-metrics', update);
    return () => window.removeEventListener('educms-field-metrics', update);
  }, []);
  const activeFieldName = storeActiveFieldName;
  const activeMediaField = ['EXTERNAL_HTML', 'HOLIDAY'].includes(wt) && storeActiveMediaField?.zoneId === selectedZone?.id ? storeActiveMediaField : null;
  // Per-field UX is offered for any selected widget that already
  // supports the `_styles` schema OR is an HS template (consumes the
  // same schema once we strip the legacy __styles path). Mirrors the
  // TopContextToolbar's "any non-image" behavior.
  // TEXT / RICH_TEXT / TICKER widgets keep their existing widget-level
  // toolbar (operator's mental model: those widgets' fontSize / color
  // are top-level cfg props, not per-field overrides). Every OTHER
  // text-bearing widget (HS templates, MS templates, themed widgets,
  // animated widgets, etc.) gets the per-field path.
  const supportsPerFieldStyles = !!selectedZone && wt !== 'EMPTY' && !isImage && !isPlainMedia && !isTextStyle && !isSportEl && !activeMediaField;
  const isPerFieldText = supportsPerFieldStyles && !!activeFieldName;
  const canonicalFieldStyles = (cfg._styles && typeof cfg._styles === 'object' ? cfg._styles : {}) as Record<string, any>;
  // HOLIDAY briefly shipped a private `__styles` map. Read it into the
  // toolbar so existing saved templates show their real values, then migrate
  // the full merged map atomically on the first edit/reset below.
  const fieldStyles = wt === 'HOLIDAY'
    ? mergeHolidayTextStyleMaps(cfg.__styles, canonicalFieldStyles) as Record<string, any>
    : canonicalFieldStyles;
  const curFieldStyle = (activeFieldName && fieldStyles[activeFieldName]) || {};
  const fieldBoldOn = isHolidayStyleToggleActive(curFieldStyle, 'bold');
  const fieldItalicOn = isHolidayStyleToggleActive(curFieldStyle, 'italic');
  const fieldUnderlineOn = isHolidayStyleToggleActive(curFieldStyle, 'underline');
  const fieldStrikethroughOn = isHolidayStyleToggleActive(curFieldStyle, 'strikethrough');
  const fieldHiddenOn = isHolidayStyleToggleActive(curFieldStyle, 'hidden');
  const setFieldStyleProp = (prop: string, value: number | string | boolean | undefined) => {
    if (!selectedZone || !activeFieldName) return;
    const current = { ...(fieldStyles[activeFieldName] || {}) };
    const toggleProps = ['bold', 'italic', 'underline', 'strikethrough', 'hidden'] as const;
    const isToggle = (toggleProps as readonly string[]).includes(prop);
    const existing = isToggle
      ? updateHolidayStyleToggle(
          current,
          prop as (typeof toggleProps)[number],
          value === true,
        ) as Record<string, any>
      : current;
    if (!isToggle && (value === undefined || value === '' || value === false || (typeof value === 'number' && !Number.isFinite(value)))) {
      delete existing[prop];
    } else if (!isToggle) {
      existing[prop] = value;
    }
    const nextStyles = { ...fieldStyles };
    if (Object.keys(existing).length === 0) {
      delete nextStyles[activeFieldName];
    } else {
      nextStyles[activeFieldName] = existing;
    }
    const automaticWidget = cfg.variant === 'weather-outlook' || (wt === 'WEATHER' && Number(cfg.forecastDays) >= 2) || cfg.variant === 'rss-newsroom' || isAutomaticPublicData(cfg);
    // An old whole-widget !important size must not defeat the selected field.
    const sizeReset = automaticWidget && prop === 'fontSize' ? { fontSize: undefined } : {};
    setCfg(wt === 'HOLIDAY'
      ? { _styles: nextStyles, __styles: {} }
      : { _styles: nextStyles, ...sizeReset });
  };
  // Read the rendered px on the focused field so the size stepper
  // anchors on the design value (280, 180, etc.) instead of falling
  // back to the global 16.
  const measureFieldFontSize = (): number | null => {
    if (!activeFieldName || typeof document === 'undefined') return null;
    const els = document.querySelectorAll<HTMLElement>('[data-field],[data-field-jump]');
    for (const el of Array.from(els)) {
      if ((el.getAttribute('data-field') || el.getAttribute('data-field-jump')) !== activeFieldName) continue;
      if (selectedZone && el.closest<HTMLElement>('[data-zone-id]')?.dataset.zoneId !== selectedZone.id) continue;
      if (el.closest('[data-properties-panel]')) continue;
      const fs = parseFloat(getComputedStyle(el).fontSize);
      // A widget body on the canvas is laid out in screen pixels
      // (canvas-scale.ts), so this IS the size the screen draws.
      if (Number.isFinite(fs)) return Math.round(fs);
    }
    if (selectedZone) for (const frame of Array.from(document.querySelectorAll<HTMLIFrameElement>('[data-canvas-text-sizes]'))) {
      if (frame.closest<HTMLElement>('[data-zone-id]')?.dataset.zoneId !== selectedZone.id) continue;
      try { const size = JSON.parse(frame.dataset.canvasTextSizes || '{}')[activeFieldName]; if (typeof size === 'number' && size > 0 && Number.isFinite(size)) return Math.round(size); } catch { /* frame is still loading */ }
    }
    return null;
  };

  const measured = selectedZone ? measureZoneFontSize(selectedZone.id, null) : null;
  const sizeDisplay = cfg.fontSize ?? measured ?? '';
  // Per-field path: the size override (or the measured rendered size).
  const fieldMeasured = measureFieldFontSize();
  const fieldSizeDisplay =
    typeof curFieldStyle.fontSize === 'number' ? curFieldStyle.fontSize : (fieldMeasured ?? '');

  // ── Small btn (32px) for zone-context controls ───────────────────
  // `disabled` added 2026-09-12 (M0-7) so the Delete button can say "locked"
  // instead of firing a removeSelected() the store correctly refuses.
  // `opens`: the button shows a popover. It is a disclosure — aria-expanded
  // says whether the popover is open and aria-controls names it. Not
  // aria-haspopup: that announces a menu (or a dialog), and these popovers
  // are plain groups of controls with neither one's keyboard behaviour.
  const smallBtn = (label: string, onClick: () => void, icon: React.ReactNode, danger = false, active = false, disabled = false, opens?: { open: boolean; id: string }) => (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      aria-expanded={opens ? opens.open : undefined}
      aria-controls={opens?.open ? opens.id : undefined}
      onClick={(e) => { e.stopPropagation(); onClick(); }}
      className={`w-8 h-8 rounded-md flex items-center justify-center transition-colors ${
        disabled
          ? 'text-slate-300 cursor-not-allowed'
          : danger
            ? 'text-slate-500 hover:bg-rose-50 hover:text-rose-600'
            : active
              ? 'bg-indigo-100 text-indigo-700'
              : 'text-slate-600 hover:bg-slate-100'
      }`}
    >
      {icon}
    </button>
  );

  // ── Larger btn (36px) for canvas controls ────────────────────────
  const groupBtn = (on: boolean, label: string, onClick: () => void, icon: React.ReactNode, disabled = false, opens?: { open: boolean; id: string }) => (
    <button
      type="button"
      aria-label={label}
      aria-pressed={opens ? undefined : (on || undefined)}
      aria-expanded={opens ? opens.open : undefined}
      aria-controls={opens?.open ? opens.id : undefined}
      title={label}
      onClick={onClick}
      disabled={disabled}
      className={`w-9 h-9 rounded-lg flex items-center justify-center transition-colors ${
        disabled
          ? 'text-slate-300 cursor-not-allowed'
          : on
            ? 'bg-indigo-600 text-white shadow-sm'
            : 'text-slate-600 hover:bg-slate-100'
      }`}
    >
      {icon}
    </button>
  );

  // Generic zone-action cluster (Dup / Forward / Back / Lock / Delete)
  const zoneActions = selectedZone && activeMediaField ? (
    <>
      <button type="button" onClick={() => useBuilderStore.getState().setActiveMediaField(null)} className="h-8 rounded-md px-2 text-xs text-slate-600 hover:bg-slate-100">{tx('selectTemplate')}</button>
      {smallBtn(tx('delete', { kind: activeMediaField.kind }), () => deleteSelectedBoardField(), <Trash2 className="w-3.5 h-3.5" />, true, false, !!selectedZone.locked)}
    </>
  ) : selectedZone ? (
    <>
      {smallBtn(tx('duplicateCtrlD'), () => duplicateZone(selectedZone.id), <Copy className="w-3.5 h-3.5" />)}
      {smallBtn(tx('bringForward'), () => moveLayer(selectedZone.id, 'up'), <ChevronUp className="w-3.5 h-3.5" />)}
      {smallBtn(tx('sendBack'), () => moveLayer(selectedZone.id, 'down'), <ChevronDown className="w-3.5 h-3.5" />)}
      {smallBtn(
        selectedZone.locked ? tx('unlock') : tx('lock'),
        () => toggleLock(selectedZone.id),
        selectedZone.locked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />,
      )}
      <div className="w-px h-5 bg-slate-200 mx-0.5" />
      {/* M0-7 — see LayersPanel: a locked zone can't be deleted, so the
          button says so rather than no-op'ing. The Lock toggle is the
          control immediately to its left. */}
      {smallBtn(
        selectedZone.locked ? tB('deleteLocked') : wt === 'EXTERNAL_HTML' && activeFieldName ? tB('deleteTextElement') : tB('deleteZone'),
        () => { if (!deleteSelectedBoardField()) removeSelected(); },
        <Trash2 className="w-3.5 h-3.5" />,
        true,
        false,
        !!selectedZone.locked,
      )}
    </>
  ) : null;

  const viewControls = (
    <>
      {/* Zoom — preset levels */}
      {(() => {
        const PRESETS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3];
        const currIdx = (() => {
          let best = 0;
          let bestDiff = Math.abs(PRESETS[0] - zoom);
          for (let i = 1; i < PRESETS.length; i++) {
            const d = Math.abs(PRESETS[i] - zoom);
            if (d < bestDiff) { best = i; bestDiff = d; }
          }
          return best;
        })();
        const stepDown = () => setZoom(PRESETS[Math.max(0, currIdx - 1)]);
        const stepUp   = () => setZoom(PRESETS[Math.min(PRESETS.length - 1, currIdx + 1)]);
        return (
          <>
            {groupBtn(false, tx('zoomOutPreset'), stepDown, <ZoomOut className="w-4 h-4" />, currIdx === 0)}
            <button
              type="button"
              aria-label={tx('resetZoomTo100')}
              title={tx('clickToResetTo100')}
              onClick={() => setZoom(1)}
              className="px-2 h-9 rounded-lg text-xs font-mono font-semibold text-slate-700 hover:bg-slate-100 min-w-[52px]"
            >
              {zoomPct}%
            </button>
            {groupBtn(false, tx('zoomInPreset'), stepUp, <ZoomIn className="w-4 h-4" />, currIdx === PRESETS.length - 1)}
          </>
        );
      })()}
      <div className="w-px h-5 bg-slate-200 mx-1" />

      {/* View toggles */}
      {groupBtn(showGrid,    tx('showGrid'),             () => setShowGrid(!showGrid),   <Grid3x3 className="w-4 h-4" />)}
      {groupBtn(snapEnabled, tx('snapToElements'),      () => setSnap(!snapEnabled),    <Magnet className="w-4 h-4" />)}
      {groupBtn(showGuides,  tx('showAlignmentGuides'), () => setGuides(!showGuides),   <Ruler className="w-4 h-4" />)}
    </>
  );

  return (
    // data-builder-bottom-bar: BuilderCanvas measures this element to
    // reserve room across selection changes. Keep the attribute if the
    // bar is restyled — without it the canvas falls back to a constant.
    <div data-builder-bottom-bar className={`absolute bottom-3 left-1/2 -translate-x-1/2 z-30 w-max max-w-[calc(100%_-_24px)] bg-white border border-slate-200 rounded-2xl shadow-lg flex flex-wrap justify-center items-center ${selectedZone ? 'gap-0.5' : 'gap-1'} px-2 py-1.5`}>

      {/* ══ LEFT: zone-context section ══════════════════════════════ */}
      {selectedZone ? (
        <>
          {/* Per-field text styling — works on any non-image widget that
              supports the existing `cfg._styles[fieldKey]` schema (HS
              templates + the older themed widgets that wire data-field
              hotspots). Operator clicks the text on the canvas (or
              focuses its panel input); BuilderZone's CSS injection
              applies the resulting rules. */}
          {isPerFieldText && (
            <>
              <span className="px-1 text-[10px] font-semibold uppercase tracking-widest text-indigo-500 max-w-[80px] truncate" title={tx('editingField', { activeFieldName })}>
                {activeFieldName}
              </span>

              <select
                aria-label={tx('fontFamily')}
                title={tx('fontFamily')}
                value={curFieldStyle.fontFamily || ''}
                onChange={(e) => setFieldStyleProp('fontFamily', e.target.value || undefined)}
                style={{ fontFamily: curFieldStyle.fontFamily || 'inherit' }}
                className="h-8 w-[112px] px-2 text-xs rounded-md bg-white border border-slate-200 hover:border-slate-300 focus:outline-none focus:ring-1 focus:ring-indigo-400 cursor-pointer"
              >
                <option value="">{tx('default')}</option>
                {BOTTOM_BAR_FONTS.map((f) => (
                  <option key={f} value={f} style={{ fontFamily: f }}>{f}</option>
                ))}
              </select>

              <div className="flex items-center ml-0.5">
                {smallBtn(tx('decreaseSize'), () => {
                  const cur = (typeof curFieldStyle.fontSize === 'number' ? curFieldStyle.fontSize : fieldMeasured) || 16;
                  setFieldStyleProp('fontSize', Math.max(8, cur - 2));
                }, <span className="text-base leading-none font-semibold">−</span>)}
                {/* One visit = one Undo step (edit-burst.tsx). */}
                <BurstInput
                  type="number"
                  aria-label={tx('fontSize')}
                  title={tx('fontSizeInPixels')}
                  value={fieldSizeDisplay}
                  placeholder={fieldMeasured ? String(fieldMeasured) : ''}
                  onChange={(e) => {
                    const v = parseInt(e.target.value, 10);
                    setFieldStyleProp('fontSize', Number.isFinite(v) && v > 0 ? v : undefined);
                  }}
                  className="h-8 w-12 px-1 text-xs text-center rounded-md bg-white border border-slate-200 focus:outline-none focus:ring-1 focus:ring-indigo-400 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                />
                {smallBtn(tx('increaseSize'), () => {
                  const cur = (typeof curFieldStyle.fontSize === 'number' ? curFieldStyle.fontSize : fieldMeasured) || 16;
                  setFieldStyleProp('fontSize', cur + 2);
                }, <span className="text-base leading-none font-semibold">+</span>)}
              </div>

              <div className="w-px h-5 bg-slate-200 mx-0.5" />

              {smallBtn(
                tx('boldCtrlB'),
                () => setFieldStyleProp('bold', !fieldBoldOn),
                <Bold className="w-3.5 h-3.5" />,
                false,
                fieldBoldOn,
              )}
              {smallBtn(
                tx('italicCtrlI'),
                () => setFieldStyleProp('italic', !fieldItalicOn),
                <Italic className="w-3.5 h-3.5" />,
                false,
                fieldItalicOn,
              )}
              {smallBtn(
                tx('underlineCtrlU'),
                () => setFieldStyleProp('underline', !fieldUnderlineOn),
                <Underline className="w-3.5 h-3.5" />,
                false,
                fieldUnderlineOn,
              )}
              {smallBtn(
                tx('strikethrough'),
                () => setFieldStyleProp('strikethrough', !fieldStrikethroughOn),
                <Strikethrough className="w-3.5 h-3.5" />,
                false,
                fieldStrikethroughOn,
              )}

              <div className="w-px h-5 bg-slate-200 mx-0.5" />

              <label className="relative w-8 h-8 rounded-md flex items-center justify-center cursor-pointer hover:bg-slate-100" title={tx('textColor')} aria-label={tx('textColor')}>
                <Palette className="w-3.5 h-3.5 text-slate-600" />
                <span
                  data-template-brand="true"
                  className="absolute bottom-1 left-1.5 right-1.5 h-1 rounded-sm border border-slate-300"
                  style={{ background: curFieldStyle.color || '#1e293b' }}
                />
                <input
                  type="color"
                  value={curFieldStyle.color || '#1e293b'}
                  onChange={(e) => setFieldStyleProp('color', e.target.value)}
                  className="absolute inset-0 opacity-0 cursor-pointer"
                />
              </label>

              <label className="relative w-8 h-8 rounded-md flex items-center justify-center cursor-pointer hover:bg-slate-100" title={tx('textBackgroundColor')} aria-label={tx('textBackgroundColor')}>
                <Paintbrush className="w-3.5 h-3.5 text-slate-600" />
                <span
                  data-template-brand="true"
                  className="absolute bottom-1 left-1.5 right-1.5 h-1 rounded-sm border border-slate-300"
                  style={{ background: curFieldStyle.backgroundColor || 'transparent' }}
                />
                <input
                  type="color"
                  value={/^#[0-9a-f]{6}$/i.test(curFieldStyle.backgroundColor || '') ? curFieldStyle.backgroundColor : '#ffffff'}
                  onChange={(e) => setFieldStyleProp('backgroundColor', e.target.value)}
                  className="absolute inset-0 opacity-0 cursor-pointer"
                />
              </label>
              {curFieldStyle.backgroundColor && smallBtn(
                tx('clearTextBackground'),
                () => setFieldStyleProp('backgroundColor', undefined),
                <span className="text-[10px] font-bold">BG×</span>,
              )}

              {smallBtn(
                fieldHiddenOn ? tx('showField') : tx('hideField'),
                () => setFieldStyleProp('hidden', !fieldHiddenOn),
                fieldHiddenOn ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />,
                false,
                fieldHiddenOn,
              )}

              <div className="w-px h-5 bg-slate-200 mx-0.5" />

              {/* Text alignment — cycles left → center → right → justify.
                  Writes _styles[field].textAlign, applied by BuilderZone. */}
              {smallBtn(
                tx('alignCuralignSelectLeftCenterRight', { curAlign: curFieldStyle.textAlign || 'left' }),
                () => {
                  const cur = curFieldStyle.textAlign || 'left';
                  const next = cur === 'left' ? 'center' : cur === 'center' ? 'right' : cur === 'right' ? 'justify' : 'left';
                  setFieldStyleProp('textAlign', next === 'left' ? undefined : next);
                },
                curFieldStyle.textAlign === 'center'
                  ? <AlignCenter className="w-3.5 h-3.5" />
                  : curFieldStyle.textAlign === 'right'
                    ? <AlignRight className="w-3.5 h-3.5" />
                    : curFieldStyle.textAlign === 'justify'
                      ? <AlignJustify className="w-3.5 h-3.5" />
                      : <AlignLeft className="w-3.5 h-3.5" />,
                false,
                !!curFieldStyle.textAlign,
              )}

              {/* 2026-12-11 — the brand colors, line height and reset sit
                  behind one "Brand colors, line height and reset" button so the bar stays ONE
                  row at 1440 px with a styled field selected (with them inline
                  it wrapped for every widget whose text is styled field by
                  field — measured in touch-template-from-scratch.spec.ts). */}
              <div className="relative">
                {smallBtn(tB('textOptions'), () => { setTextOpen((v) => !v); setArrangeOpen(false); setViewOpen(false); }, <TypeIcon className="w-3.5 h-3.5" />, false, textOpen, false, { open: textOpen, id: popoverId('text') })}
                {textOpen && (
                  <div
                    role="group"
                    aria-label={tB('textOptions')}
                    data-builder-overlay="popover"
                    data-builder-text-options
                    id={popoverId('text')}
                    className="absolute z-40 bottom-full mb-2 left-1/2 -translate-x-1/2 bg-white border border-slate-200 rounded-xl shadow-xl px-2 py-1.5 flex items-center gap-1 whitespace-nowrap"
                  >
                    {/* Brand-color presets — resolve where the template is drawn
                        (lib/template-brand.ts). Stored as the literal CSS var string
                        so a brand recolor live-updates every field that picked it.
                        Satisfies the Editability Standard's "Brand primary / accent"
                        requirement on every color field. */}
                    {smallBtn(
                      tx('brandPrimaryColor'),
                      () => setFieldStyleProp('color', 'var(--brand-primary)'),
                      <span
                        className="w-3.5 h-3.5 rounded-full border border-slate-300"
                        data-template-brand="true"
                        style={{ background: 'var(--brand-primary, #4f46e5)' }}
                      />,
                      false,
                      curFieldStyle.color === 'var(--brand-primary)',
                    )}
                    {smallBtn(
                      tx('brandAccentColor'),
                      () => setFieldStyleProp('color', 'var(--brand-accent)'),
                      <span
                        className="w-3.5 h-3.5 rounded-full border border-slate-300"
                        data-template-brand="true"
                        style={{ background: 'var(--brand-accent, #ec4899)' }}
                      />,
                      false,
                      curFieldStyle.color === 'var(--brand-accent)',
                    )}
                    {/* Line-height — steps 1.0 → 2.0 in 0.1 increments. */}
                    <div className="flex items-center ml-0.5" title={tx('lineHeight')}>
                      {smallBtn(tx('tighterLineHeight'), () => {
                        const cur = typeof curFieldStyle.lineHeight === 'number' ? curFieldStyle.lineHeight : 1.4;
                        const next = Math.round(Math.max(1, cur - 0.1) * 10) / 10;
                        setFieldStyleProp('lineHeight', next === 1.4 ? undefined : next);
                      }, <span className="text-base leading-none font-semibold">−</span>)}
                      <span className="h-8 w-8 px-1 text-[10px] flex items-center justify-center rounded-md bg-white border border-slate-200 tabular-nums" aria-label={tx('lineHeightValue')}>
                        {typeof curFieldStyle.lineHeight === 'number' ? curFieldStyle.lineHeight.toFixed(1) : '1.4'}
                      </span>
                      {smallBtn(tx('looserLineHeight'), () => {
                        const cur = typeof curFieldStyle.lineHeight === 'number' ? curFieldStyle.lineHeight : 1.4;
                        const next = Math.round(Math.min(2, cur + 0.1) * 10) / 10;
                        setFieldStyleProp('lineHeight', next === 1.4 ? undefined : next);
                      }, <span className="text-base leading-none font-semibold">+</span>)}
                    </div>

                    {Object.keys(curFieldStyle).length > 0 && smallBtn(
                      tx('resetFieldOverrides'),
                      () => {
                        if (!activeFieldName) return;
                        const next = { ...fieldStyles };
                        delete next[activeFieldName];
                        setCfg(wt === 'HOLIDAY'
                          ? { _styles: next, __styles: {} }
                          : { _styles: next });
                      },
                      <span className="text-[10px] font-bold">↺</span>,
                      true,
                    )}
                  </div>
                )}
              </div>

              <div className="w-px h-5 bg-slate-300 mx-0.5" />
            </>
          )}

          {/* Selected widget but no field activated yet — hint */}
          {supportsPerFieldStyles && !activeFieldName && (
            <span className="px-3 text-[11px] italic text-slate-500 select-none whitespace-nowrap">
              {tx('clickAnyTextOnTheCanvas')}
            </span>
          )}

          {/* TEXT / RICH_TEXT / TICKER + sport elements ─── font, size, B/I/U/S, color, align */}
          {(isTextStyle || isSportEl) && (
            <>
              <select
                aria-label={tx('fontFamily')}
                title={tx('fontFamily')}
                value={cfg.fontFamily || ''}
                onChange={(e) => setCfg({ fontFamily: e.target.value })}
                style={{ fontFamily: cfg.fontFamily || 'inherit' }}
                className="h-8 w-[112px] px-2 text-xs rounded-md bg-white border border-slate-200 hover:border-slate-300 focus:outline-none focus:ring-1 focus:ring-indigo-400 cursor-pointer"
              >
                <option value="">{tx('themeFont')}</option>
                {BOTTOM_BAR_FONTS.map((f) => (
                  <option key={f} value={f} style={{ fontFamily: f }}>{f}</option>
                ))}
              </select>

              <div className="flex items-center ml-0.5">
                {smallBtn(tx('decreaseSize'), () => {
                  const cur = (typeof cfg.fontSize === 'number' ? cfg.fontSize : measured) || 16;
                  setCfg({ fontSize: Math.max(8, cur - 2) });
                }, <span className="text-base leading-none font-semibold">−</span>)}
                {/* One visit = one Undo step (edit-burst.tsx). */}
                <BurstInput
                  type="number"
                  aria-label={tx('fontSize')}
                  title={tx('fontSizeInPixels')}
                  value={sizeDisplay}
                  placeholder={measured ? String(measured) : ''}
                  onChange={(e) => {
                    const v = parseInt(e.target.value, 10);
                    setCfg({ fontSize: Number.isFinite(v) && v > 0 ? v : undefined });
                  }}
                  className="h-8 w-12 px-1 text-xs text-center rounded-md bg-white border border-slate-200 focus:outline-none focus:ring-1 focus:ring-indigo-400 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                />
                {smallBtn(tx('increaseSize'), () => {
                  const cur = (typeof cfg.fontSize === 'number' ? cfg.fontSize : measured) || 16;
                  setCfg({ fontSize: cur + 2 });
                }, <span className="text-base leading-none font-semibold">+</span>)}
              </div>

              <div className="w-px h-5 bg-slate-200 mx-0.5" />

              {smallBtn(tx('boldCtrlB'), () => setCfg({ bold: cfg.bold !== true }), <Bold className="w-3.5 h-3.5" />, false, cfg.bold === true)}
              {smallBtn(tx('italicCtrlI'), () => setCfg({ italic: cfg.italic !== true }), <Italic className="w-3.5 h-3.5" />, false, cfg.italic === true)}
              {smallBtn(tx('underlineCtrlU'), () => setCfg({ underline: cfg.underline !== true }), <Underline className="w-3.5 h-3.5" />, false, cfg.underline === true)}
              {smallBtn(tx('strikethrough'), () => setCfg({ strikethrough: cfg.strikethrough !== true }), <Strikethrough className="w-3.5 h-3.5" />, false, cfg.strikethrough === true)}

              <div className="w-px h-5 bg-slate-200 mx-0.5" />

              <label className="relative w-8 h-8 rounded-md flex items-center justify-center cursor-pointer hover:bg-slate-100" title={tx('textColor')} aria-label={tx('textColor')}>
                <Palette className="w-3.5 h-3.5 text-slate-600" />
                <span
                  data-template-brand="true"
                  className="absolute bottom-1 left-1.5 right-1.5 h-1 rounded-sm border border-slate-300"
                  style={{ background: cfg.color || '#1e293b' }}
                />
                <input
                  type="color"
                  value={cfg.color || '#1e293b'}
                  onChange={(e) => setCfg({ color: e.target.value })}
                  className="absolute inset-0 opacity-0 cursor-pointer"
                />
              </label>

              {(() => {
                // Owner-reported bug (2026-12-12): for the plain Text widget this
                // button and the Properties "Alignment" select wrote different
                // keys and disagreed. Both now read textWidgetAlignment() and
                // write every alias (text-alignment.ts). Ticker and sport
                // elements keep their own textAlign / align pair, unchanged.
                const curAlign = isText ? textWidgetAlignment(cfg) : (cfg.textAlign || cfg.align || 'left');
                return smallBtn(
                  tx('alignCuralignSelectLeftCenterRight', { curAlign }),
                  () => {
                    const next = curAlign === 'left' ? 'center' : curAlign === 'center' ? 'right' : 'left';
                    if (isText) setCfg(textWidgetAlignmentPatch(next));
                    // Write both keys: text widgets read textAlign, sport elements read align.
                    else setCfg({ textAlign: next, align: next });
                  },
                  curAlign === 'center'
                    ? <AlignCenter className="w-3.5 h-3.5" />
                    : curAlign === 'right'
                      ? <AlignRight className="w-3.5 h-3.5" />
                      : <AlignLeft className="w-3.5 h-3.5" />,
                );
              })()}

              <div className="w-px h-5 bg-slate-200 mx-0.5" />
            </>
          )}

          {/* IMAGE / IMAGE_CAROUSEL / LOGO */}
          {activeMediaField && <BoardMediaControls zone={selectedZone} field={activeMediaField} />}
          {isPlainMedia && <MediaQuickControls key={selectedZone.id} zone={selectedZone} />}
          {/* IMAGE_CAROUSEL (IMAGE and LOGO are plain media, above).
              Owner-reported bugs: Replace wrote `assetUrl`, which the carousel
              never plays, and opened its chooser inside this transformed bar
              (below the screen); Fit wrote `objectFit`/`fit`, which nothing
              drew. Replace now asks the shell's viewport-level picker to swap
              one photo of the list (carousel-photos.ts); Fit reads and writes
              `fitMode` through the reader every renderer and Properties use
              (widgets/carousel-fit.ts). */}
          {isImage && !isPlainMedia && (
            <>
              <div className="relative">
                <button
                  type="button"
                  aria-label={tx('replaceImage')}
                  title={tx('replaceImage')}
                  onClick={(e) => { e.stopPropagation(); setUrlOpen(false); setDateOpen(false); openMediaPicker({ kind: 'image', zoneId: selectedZone!.id, carouselPhoto: 'ask' }); }}
                  className="w-8 h-8 rounded-md flex items-center justify-center transition-colors text-slate-600 hover:bg-slate-100"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
              </div>
              {(() => {
                const curFit = resolveCarouselFit(cfg);
                // Properties offers cover and contain; the bar toggles the
                // same two (a legacy 'fill' board reports itself and leaves on
                // the next click).
                return smallBtn(
                  tx('fitCurfitSelectCoverContainFill', { curFit }),
                  () => setCfg(carouselFitPatch(curFit === 'cover' ? 'contain' : 'cover')),
                  <Maximize2 className="w-3.5 h-3.5" />,
                );
              })()}
              <div className="w-px h-5 bg-slate-200 mx-0.5" />
            </>
          )}

          {/* CLOCK */}
          {isClock && (
            <>
              {smallBtn(
                tx('formatClickToToggle', { h: cfg.format || '12h' }),
                () => setCfg({ format: cfg.format === '24h' ? '12h' : '24h' }),
                <span className="flex items-center gap-0.5">
                  <Clock className="w-3 h-3" />
                  <span className="text-[9px] font-bold">{cfg.format === '24h' ? '24h' : '12h'}</span>
                </span>,
              )}
              <div className="w-px h-5 bg-slate-200 mx-0.5" />
            </>
          )}

          {/* WEATHER */}
          {isWeather && (
            <>
              {smallBtn(
                tx('unitsClickToToggle', { n: cfg.units || 'F' }),
                () => setCfg({ units: cfg.units === 'C' ? 'F' : 'C' }),
                <span className="flex items-center gap-0.5">
                  <Thermometer className="w-3 h-3" />
                  <span className="text-[9px] font-bold">{cfg.units === 'C' ? 'C' : 'F'}</span>
                </span>,
              )}
              <div className="w-px h-5 bg-slate-200 mx-0.5" />
            </>
          )}

          {/* TICKER */}
          {isTicker && (
            <>
              {smallBtn(
                tx('speedClickToCycle', { speed: typeof cfg.speed === 'string' ? cfg.speed : 'normal' }),
                () => {
                  const cur = (typeof cfg.speed === 'string' ? cfg.speed : 'normal') as string;
                  const next = cur === 'slow' ? 'normal' : cur === 'normal' ? 'fast' : 'slow';
                  setCfg({ speed: next });
                },
                <span className="flex items-center gap-0.5">
                  <Gauge className="w-3 h-3" />
                  <span className="text-[9px] font-bold capitalize">{typeof cfg.speed === 'string' ? cfg.speed : 'N'}</span>
                </span>,
              )}
              <div className="w-px h-5 bg-slate-200 mx-0.5" />
            </>
          )}

          {/* COUNTDOWN */}
          {isCountdown && (
            <>
              <div className="relative">
                <button
                  type="button"
                  aria-label={tx('setTargetDate')}
                  title={tx('setTargetDate')}
                  aria-expanded={dateOpen}
                  aria-controls={dateOpen ? popoverId('date') : undefined}
                  onClick={(e) => { e.stopPropagation(); setDateOpen((v) => !v); setUrlOpen(false); }}
                  className="w-8 h-8 rounded-md flex items-center justify-center transition-colors text-slate-600 hover:bg-slate-100"
                >
                  <Calendar className="w-3.5 h-3.5" />
                </button>
                {dateOpen && (
                  // The typed field spells the date out ("Mon, Oct 12, 2026")
                  // and carries its own calendar button, so it needs more than
                  // the 176px the bare native input sat in. Its CALENDAR is
                  // portaled to <body> at fixed coordinates, so this popover's
                  // own box and z-index never clip it.
                  <div id={popoverId('date')} data-builder-overlay="popover" className={`absolute z-40 bottom-full mb-2 left-1/2 -translate-x-1/2 bg-white border border-slate-200 rounded-lg shadow-xl p-2 ${coarsePointer ? 'w-44' : 'w-60'}`}>
                    {/* a11y wave (2026-08-24) — jsx-a11y/label-has-associated-control */}
                    <label htmlFor="bs-target-date-popover" className="block text-[10px] font-semibold text-slate-500 mb-1">{tx('targetDate')}</label>
                    {coarsePointer ? (
                      <input
                        id="bs-target-date-popover"
                        type="date"
                        value={cfg.targetDate || ''}
                        onChange={(e) => setCfg({ targetDate: e.target.value })}
                        className="w-full min-h-[44px] px-2 text-xs rounded border border-slate-200 focus:outline-none focus:ring-1 focus:ring-indigo-400"
                      />
                    ) : (
                      <DateField
                        id="bs-target-date-popover"
                        value={cfg.targetDate || ''}
                        onChange={(v) => setCfg({ targetDate: v })}
                        ariaLabel={tx('targetDate')}
                        placeholder={tx('targetDate')}
                        useHeldDraft={useHeldTextField}
                      />
                    )}
                  </div>
                )}
              </div>
              <div className="w-px h-5 bg-slate-200 mx-0.5" />
            </>
          )}

          {/* WEBPAGE */}
          {isWebpage && (
            <>
              <div className="relative">
                <button
                  type="button"
                  aria-label={tx('editUrl')}
                  title={tx('editUrl')}
                  aria-expanded={urlOpen}
                  aria-controls={urlOpen ? popoverId('url') : undefined}
                  onClick={(e) => { e.stopPropagation(); setUrlOpen((v) => !v); setDateOpen(false); }}
                  className="w-8 h-8 rounded-md flex items-center justify-center transition-colors text-slate-600 hover:bg-slate-100"
                >
                  <Globe className="w-3.5 h-3.5" />
                </button>
                {urlOpen && (
                  <div id={popoverId('url')} data-builder-overlay="popover" className="absolute z-40 bottom-full mb-2 left-1/2 -translate-x-1/2 bg-white border border-slate-200 rounded-lg shadow-xl p-2 w-56">
                    {/* a11y wave (2026-08-24) — jsx-a11y/label-has-associated-control */}
                    <label htmlFor="bs-page-url-popover" className="block text-[10px] font-semibold text-slate-500 mb-1">{tx('pageUrl')}</label>
                    <PageUrlField
                      id="bs-page-url-popover"
                      value={String(cfg.url || '')}
                      onCommit={(url) => setCfg({ url })}
                    />
                  </div>
                )}
              </div>
              {smallBtn(
                cfg.staticMode ? tx('interactiveOffClickToToggle') : tx('interactiveOnClickToToggle'),
                () => setCfg({ staticMode: !cfg.staticMode }),
                <MousePointer className="w-3.5 h-3.5" />,
                false,
                !cfg.staticMode,
              )}
              <div className="w-px h-5 bg-slate-200 mx-0.5" />
            </>
          )}

          {isPerFieldText ? (
            <div className="relative">
              {smallBtn(tB('arrangeOptions'), () => { setArrangeOpen((v) => !v); setViewOpen(false); setTextOpen(false); }, <MoreHorizontal className="w-3.5 h-3.5" />, false, arrangeOpen, false, { open: arrangeOpen, id: popoverId('arrange') })}
              {arrangeOpen && (
                <div
                  role="group"
                  aria-label={tB('arrangeOptions')}
                  data-builder-overlay="popover"
                  data-builder-arrange-options
                  id={popoverId('arrange')}
                  className="absolute z-40 bottom-full mb-2 right-0 bg-white border border-slate-200 rounded-xl shadow-xl px-2 py-1.5 flex items-center gap-1 whitespace-nowrap"
                >
                  {wt !== 'EMPTY' && wt !== 'EXTERNAL_HTML' && !activeMediaField && <RotationControls zone={selectedZone} />}
                  {zoneActions}
                </div>
              )}
            </div>
          ) : (
            <>
              {wt !== 'EMPTY' && wt !== 'EXTERNAL_HTML' && !activeMediaField && <RotationControls zone={selectedZone} />}
              {/* Generic zone actions — always when a zone is selected */}
              {zoneActions}
            </>
          )}

          {/* Divider between zone-context and canvas-controls sections */}
          <div className="w-px h-5 bg-slate-300 mx-0.5" />
        </>
      ) : (
        /* No zone selected — static placeholder so the bar width is stable */
        <span className="text-xs text-slate-400 italic px-3 select-none whitespace-nowrap">{tx('selectAWidget')}</span>
      )}

      {/* ══ RIGHT: canvas controls ══════════════════════════════════ */}

      {/* Undo / Redo */}
      {groupBtn(false, tx('undoCtrlZ'), undo, <Undo2 className="w-4 h-4" />, !canUndo)}
      {groupBtn(false, tx('redoCtrlY'), redo, <Redo2 className="w-4 h-4" />, !canRedo)}
      {/* With a widget selected the bar is tighter (2 px gaps, no dividers
          around View) so it stays one row at 1440 px — measured in
          touch-template-from-scratch.spec.ts. */}
      {!selectedZone && <div className="w-px h-5 bg-slate-200 mx-1" />}

      {/* Zoom and the view toggles: inline with nothing selected; behind one
          "View" button while a widget is selected (one row at 1440 px). Add
          an image stays on the bar: it is content, not a view setting. */}
      {selectedZone ? (
        <div className="relative">
          {groupBtn(viewOpen, tB('viewOptions'), () => { setViewOpen((v) => !v); setArrangeOpen(false); setTextOpen(false); setUrlOpen(false); setDateOpen(false); }, <Settings2 className="w-4 h-4" />, false, { open: viewOpen, id: popoverId('view') })}
          {viewOpen && (
            <div
              role="group"
              aria-label={tB('viewOptions')}
              data-builder-overlay="popover"
              data-builder-view-options
              id={popoverId('view')}
              className="absolute z-40 bottom-full mb-2 right-0 bg-white border border-slate-200 rounded-xl shadow-xl px-2 py-1.5 flex items-center gap-1 whitespace-nowrap"
            >
              {viewControls}
            </div>
          )}
        </div>
      ) : viewControls}
      {!selectedZone && <div className="w-px h-5 bg-slate-200 mx-1" />}

      {/* Add an image — owner 2026-10-12: this button used to open a "Canvas
          backdrop" modal. Rendered INSIDE this bar, whose `-translate-x-1/2`
          makes it the containing block for `position: fixed`, so the modal
          sat half off-screen. Backdrop editing lives in the Background tab;
          this button now adds a picture through the SAME media picker the
          Image tile uses (library or upload), sized to the picture. */}
      {groupBtn(false, tB('addImage'), () => openMediaPicker({ kind: 'image' }), <ImageIcon className="w-4 h-4" />)}
    </div>
  );
}

/**
 * The web page address in the bottom bar's popover. It writes only what was
 * typed, and only if it differs: leaving it untouched used to write the empty
 * address of a page that had none (unsaved, one Undo step, for a look). While
 * a typed address differs from the stored one the design counts as unsaved,
 * and a save started with the caret still here carries it
 * (held-text-field.ts).
 */
function PageUrlField({ id, value, onCommit }: { id: string; value: string; onCommit: (url: string) => void }) {
  const tx = useTranslations('builderShell');
  const [draft, setDraft] = useState<string | null>(null);
  const draftRef = useRef<string | null>(null);
  const set = (v: string | null) => { draftRef.current = v; setDraft(v); };
  const commit = () => {
    const typed = draftRef.current;
    set(null);
    if (typed !== null && typed !== value) onCommit(typed);
  };
  useHeldTextField(draft !== null && draft !== value, commit);
  return (
    <input
      id={id}
      type="url"
      value={draft ?? value}
      placeholder={tx('https')}
      onChange={(e) => set(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter') commit(); }}
      className="w-full h-7 px-2 text-xs rounded border border-slate-200 focus:outline-none focus:ring-1 focus:ring-indigo-400"
    />
  );
}

function ShortcutsModal({ onClose }: { onClose: () => void }) {
  const tx = useTranslations('builderShell');
  // One list for the dialog and the key handler's tests (builder-shortcuts.ts);
  // the words are `builderShell.shortcut.<position>`, pinned to it by builder.language.test.tsx.
  const rows = BUILDER_SHORTCUTS.map((sc, i): [string, string] => [tx(`shortcut.${i}.keys`), tx(`shortcut.${i}.does`)]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="shortcuts-title"
      data-builder-overlay-id="shortcuts"
      className="fixed inset-0 bg-black/50 backdrop-blur-sm z-[1000] flex items-center justify-center p-4"
    >
      <button
        type="button"
        aria-label={tx('closeShortcutsDialog')}
        className="absolute inset-0 w-full h-full cursor-default"
        onClick={onClose}
      />
      <div
        role="document"
        className="relative bg-white rounded-2xl shadow-2xl w-full max-w-lg p-6 space-y-4"
      >
        <div className="flex items-center justify-between">
          <h2 id="shortcuts-title" className="text-lg font-bold text-slate-800">{tx('keyboardShortcuts')}</h2>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-600 text-sm"
            aria-label={tx('closeShortcuts')}
          >
            {tx('close')}
          </button>
        </div>
        <dl className="space-y-1 text-xs">
          {rows.map(([k, v]) => (
            <div key={k} className="flex items-center justify-between py-1.5 border-b border-slate-100 last:border-0">
              <dt><kbd className="px-2 py-1 rounded bg-slate-100 font-mono text-[11px] text-slate-700">{k}</kbd></dt>
              <dd className="text-slate-600">{v}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}
