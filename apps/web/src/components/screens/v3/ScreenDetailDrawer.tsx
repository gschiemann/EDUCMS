"use client";

/**
 * ScreenDetailDrawer — the v3 detail surface (handoff §10).
 *
 * The list finds the problem; THIS explains the evidence and offers the
 * safest next action. Three tabs only — Overview / Actions / History — and
 * every deeper diagnostic lives inside one of them rather than becoming a
 * fourth, fifth and sixth top-level tab.
 *
 * ── What it will and will not claim (§15) ────────────────────────────
 *   • "Playing now" is what the PLAYER said, matched against the schedule
 *     (`deriveReportedContent`): "Playing <name>" only when the player's own
 *     render proof names the scheduled content, "a playlist" when it cannot
 *     be matched, and a plain "as reported by the player" line under both
 *     cards. It is never dressed up as a capture, and the Scheduled
 *     thumbnail is always labelled as what you scheduled.
 *   • Delivery and resync status live in that same Content card. A command
 *     acknowledgement is distinct from proof of the scheduled content, but
 *     never gets its own indefinite spinner. The reported content detail
 *     continues to explain missing or stale confirmation.
 *
 * Dashboard surface (not player/widget), so CSS gap is fine. No backdrop
 * blur anywhere — a solid scrim reads the same and costs nothing on every
 * repaint of the slide-in (mobile-perf standard).
 */

import dynamic from 'next/dynamic';
import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import {
  AlertTriangle, ArrowRight, ChevronDown, ChevronRight,
  ExternalLink, Loader2, Monitor, Moon, RefreshCw, Settings2, ShieldCheck, Trash2, Wifi, WifiOff, X,
} from 'lucide-react';
import { useOverlayLock } from '@/hooks/use-overlay-lock';
import { apiFetch } from '@/lib/api-client';
import {
  useDeleteScreen, useForceApkUpdate, useRefreshWeb, useScreenEvents,
  useScreenDeviceInventory, useSetScreenOrientation, useUpdateScreen,
} from '@/hooks/use-api';
import { eventCopy } from '@/components/dashboard/district/screenEventCopy';
import { appConfirm } from '@/components/ui/app-dialog';
import { useTranslations } from 'next-intl';
import {
  compactAge, contentStatusLine, deriveDeviceFacts, type DeviceFact, deriveRecovery, msOf, videoPlainLine, videoSampleIsCurrent, videoSampleIsNews, wordyAge,
  type OpsRow, type VideoPlayback, type ReportedState, type SyncStatus, type VideoPlaybackGrade,
} from './screenOps';
import type { OpsMessage } from '../contentDownload';
import { companionHealthLine } from './companionHealth';
import { ScreenDisplayFactsSection } from '../ScreenDisplayFactsSection';
// 2026-10-24 — the screen's time zone row: the effective zone, where it came
// from, the device's own setting when it disagrees, and the override picker.
import { describeTimeZone, localTimeIn, timeZoneOptions } from '@/lib/time-zone-label';
import { ExpectedThumb } from './ExpectedThumb';
import { ScreenPlaybackCard } from './ScreenPlaybackCard';
import { ScreenInterruptionsSection } from '../ScreenInterruptionsSection';
import { ScreenUsbSection } from '../ScreenUsbSection';
import { ScreenDiagnosticsSection } from '../ScreenDiagnosticsSection';
import { UpdateQuarantineSection } from './UpdateQuarantineSection';

/**
 * The two heaviest panels in the drawer, and the ONLY two an operator has to
 * ask for: they live on the Actions tab, behind a click, and between them they
 * carry the ~1.8k-line display-capability world. Loading them on demand keeps
 * them out of every operator's first paint of the Screens page — and, because
 * the classic page imports the same modules, keeps ONE copy of them in the
 * build instead of one per route chunk (the bundle ratchet reads total bytes).
 */

/** How long "Request sent ✓" stands before the button offers itself again. */
const SENT_CONFIRM_MS = 3000;
/** How long "Saved ✓" stands on a quick-setting control. */
const SAVED_CONFIRM_MS = 2500;

export type DrawerTab = 'overview' | 'actions' | 'history';

const TABS: Array<{ key: DrawerTab; label: string }> = [
  { key: 'overview', label: 'Overview' },
  // 'Settings' since 2026-09-01, when the separate full-settings popover was
  // folded in here. The KEY stays 'actions' — the row menu, the ?screen= deep
  // link and every stored tab reference speak it, and renaming a wire format
  // to match a label is how a deep link quietly stops landing.
  { key: 'actions', label: 'Settings' },
  { key: 'history', label: 'History' },
];

function toneClasses(tone: string) {
  switch (tone) {
    case 'bad':
      return 'bg-rose-50 text-rose-700 border-rose-200';
    case 'warn':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'ok':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'neutral':
      return 'bg-sky-50 text-sky-700 border-sky-200';
    default:
      return 'bg-slate-100 text-slate-600 border-slate-200';
  }
}

/** Tint for the "Last video" block — semantic, never brand. */
const VIDEO_TONE: Record<VideoPlaybackGrade, { wrap: string; ink: string }> = {
  native: { wrap: 'border-slate-200 bg-slate-50', ink: 'text-slate-800' },
  smooth: { wrap: 'border-emerald-200 bg-emerald-50/60', ink: 'text-emerald-800' },
  hitching: { wrap: 'border-amber-200 bg-amber-50/70', ink: 'text-amber-800' },
  stuttering: { wrap: 'border-rose-200 bg-rose-50/70', ink: 'text-rose-800' },
  short: { wrap: 'border-slate-200 bg-slate-50', ink: 'text-slate-600' },
};

/** Tint for the "Playing now" card — semantic, never brand. */
const REPORTED_TONE: Record<ReportedState, { wrap: string; ink: string }> = {
  confirmed: { wrap: 'border-emerald-200 bg-emerald-50/40', ink: 'text-emerald-800' },
  playing: { wrap: 'border-slate-200', ink: 'text-slate-800' },
  updating: { wrap: 'border-slate-200', ink: 'text-slate-700' },
  behind: { wrap: 'border-amber-200 bg-amber-50/40', ink: 'text-amber-800' },
  idle: { wrap: 'border-slate-200', ink: 'text-slate-700' },
  paused: { wrap: 'border-slate-200', ink: 'text-slate-700' },
  stalled: { wrap: 'border-amber-200 bg-amber-50/40', ink: 'text-amber-800' },
  emergency: { wrap: 'border-rose-200 bg-rose-50/40', ink: 'text-rose-800' },
  // 2026-09-27 — never green: none of these is the operator's content confirmed.
  downloading: { wrap: 'border-sky-200 bg-sky-50/40', ink: 'text-sky-800' },
  held: { wrap: 'border-sky-200 bg-sky-50/40', ink: 'text-sky-800' },
  unavailable: { wrap: 'border-rose-200 bg-rose-50/40', ink: 'text-rose-800' },
  loading: { wrap: 'border-slate-200', ink: 'text-slate-700' },
  unknown: { wrap: 'border-slate-200', ink: 'text-slate-500' },
};

/**
 * The player's last web video sample. On the Overview only while it is news
 * (`videoSampleIsNews`), in its grade's colour; under Technical details
 * otherwise, untinted — an old or invisible blip is history, never an alarm.
 */
function VideoSampleBlock({ video, tinted }: { video: VideoPlayback; tinted: boolean }) {
  const t = useTranslations();
  const plain = videoPlainLine(video);
  const tone = tinted ? VIDEO_TONE[video.grade] : { wrap: 'border-slate-200 bg-slate-50', ink: 'text-slate-700' };
  return (
    <div
      className={`rounded-lg border px-2.5 py-2 ${tone.wrap}`}
      data-testid="screen-video-playback"
      data-video-grade={video.grade}
      data-video-news={tinted ? 'true' : 'false'}
    >
      <p className="text-[10px] font-black uppercase tracking-wider text-slate-400">
        {t(video.grade === 'native' ? 'screens.drawer.nativePlayback' : 'screens.drawer.lastVideoSample')}
      </p>
      <p className={`mt-0.5 text-[11.5px] font-bold leading-snug break-words ${tone.ink}`} data-testid="screen-video-plain">
        {t(`screens.drawer.${plain.key}`, plain.values)}
      </p>
      <p className="mt-0.5 text-[10.5px] font-semibold text-slate-600 leading-snug break-words">{video.name}</p>
      {/* Raw counters (frame callbacks, loops, drops) live under "For support". */}
      {tinted && (
        <p className="mt-0.5 text-[10.5px] font-semibold text-slate-500 leading-snug break-words">{video.detail}</p>
      )}
      {tinted && video.grade === 'stuttering' && (
        <p className="mt-1 text-[10.5px] font-semibold text-slate-500 leading-snug">{t('screens.drawer.videoSampleOpenMedia')}</p>
      )}
    </div>
  );
}

function SectionLabel({ children, hint }: { children: React.ReactNode; hint?: string }) {
  return (
    <div className="mb-2">
      <h3 className="text-[10px] font-black uppercase tracking-wider text-slate-400">{children}</h3>
      {hint && <p className="text-[11px] font-semibold text-slate-400 mt-0.5">{hint}</p>}
    </div>
  );
}

const ScreenSettingsSections = dynamic(
  () => import('@/components/screens/ScreenSettingsMenu').then((m) => m.ScreenSettingsSections),
  { ssr: false, loading: () => null },
);

export interface ScreenDetailDrawerProps {
  row: OpsRow;
  /** Name of the group / place this screen sits in — the header's second half. */
  placeName: string;
  /** Player preview URL for this screen (built by the page — it holds the token). */
  previewHref: string | null;
  /**
   * SUPER / DISTRICT / SCHOOL admin — mirrors the `@RequireRoles` set on every
   * write route this drawer can reach (refresh-web, screen PUT for rename and
   * group move, orientation, force-update, delete).
   *
   * This is the ONLY write gate here, deliberately. There used to be a second
   * `readOnly` prop wired to `userRole === 'RESTRICTED_VIEWER'`, and most
   * controls gated on THAT — so a CONTRIBUTOR (neither admin nor viewer) saw
   * every button enabled and collected a 403 on click. No action in this
   * drawer is open to CONTRIBUTOR, so there is nothing left for a viewer-only
   * gate to say.
   */
  canControl: boolean;
  /** Groups this screen can be moved between. */
  groups: Array<{ id: string; name: string; address?: string | null }>;
  now: number;
  initialTab?: DrawerTab;
  onClose: () => void;
  /** Re-pull the fleet payload after a write lands. */
  onChanged?: () => void;
  /** Opens the on/off schedule editor (the page owns the modal). */
  onOpenDisplaySchedule: () => void;
  /**
   * Everything the shared settings sections need. The page owns the APK push
   * record (it is per-screen useState, not a store) and the toasts, so it
   * hands the same values down here that it used to hand the popover.
   */
  pushState: { at: number; priorVersion: string | null } | undefined;
  onPushApk: () => void;
  /** The operator cancelled this screen's push (2026-10-18, tracked pushes). */
  onPushCancelled?: () => void;
  apkPending: boolean;
  onRefreshWeb: () => void;
  refreshWebPending: boolean;
  /**
   * 2026-09-16 — this screen is frame-locked right now (server-derived from
   * the playlist's "keep screens in sync"). Was `groupSyncLocked`, read off
   * the group's retired syncMode.
   */
  syncActive?: boolean;
  /** Frame-lock status for this screen (null when it is not synced). */
  syncStatus?: SyncStatus | null;
  /** Opens the page-owned address picker for THIS screen (ported from classic, 2026-09-14). */
  onSetLocation?: () => void;
}

export function ScreenDetailDrawer({
  row, placeName, previewHref, canControl, groups, now,
  initialTab = 'overview', onClose, onChanged, onOpenDisplaySchedule,
  pushState, onPushApk, onPushCancelled, apkPending, onRefreshWeb, refreshWebPending, syncActive, syncStatus, onSetLocation,
}: ScreenDetailDrawerProps) {
  useOverlayLock(); // mounts only while open — hides the mobile tab bar
  const { screen, status, expected, reported, video } = row;
  const groupAddress = groups.find(group => group.id === screen.screenGroupId)?.address ?? screen.screenGroup?.address;
  const locationAddress = screen.effectiveAddress ?? screen.address ?? groupAddress;
  const inheritedLocation = !screen.address && !!locationAddress;
  // Catalogue lines for the states added 2026-09-27; the module's English otherwise.
  const t = useTranslations();
  const text = (en: string | undefined, m?: OpsMessage): string => (m ? t(m.key, m.values) : en ?? '');
  const [tab, setTab] = useState<DrawerTab>(initialTab);
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const restoreRef = useRef<HTMLElement | null>(null);
  const titleId = useId();

  const refreshWeb = useRefreshWeb();
  /**
   * POST /screens/:id/restore-trust (2026-09-01) — the operator half of the
   * B-P1-7 credential heal. Composed here from the same two primitives
   * `@/hooks/use-api` composes (`useMutation` + `apiFetch`) rather than a
   * shared hook, because this drawer is its only caller.
   */
  const restoreTrust = useMutation({
    // The button renders its own failure line, so don't double-report in the
    // global mutation-error toast (same reason useRefreshWeb opts out).
    meta: { suppressGlobalError: true },
    // 2026-12-02 — the restore code the operator read off the screen. The
    // server renews only the credential that carries it.
    mutationFn: ({ screenId, restoreCode }: { screenId: string; restoreCode: string }) =>
      apiFetch<{ success: boolean; alreadyProven?: boolean; message?: string }>(
        `/screens/${screenId}/restore-trust`,
        { method: 'POST', body: JSON.stringify({ restoreCode }) },
      ),
  });
  const [restoreCodeDraft, setRestoreCodeDraft] = useState('');
  /**
   * POST /screens/:id/restore-trust/show-code (2026-12-04) — asks the screen
   * to show its restore code over its content for 10 minutes, for a screen
   * with no remote or a second side. Grants nothing by itself.
   */
  const showRestoreCode = useMutation({
    meta: { suppressGlobalError: true },
    mutationFn: (screenId: string) =>
      apiFetch<{ success: boolean; alreadyProven?: boolean }>(
        `/screens/${screenId}/restore-trust/show-code`,
        { method: 'POST' },
      ),
  });
  const [showCodeState, setShowCodeState] = useState<{ screenId: string; ok: boolean; message?: string } | null>(null);
  /** Same shape the server accepts: 6-8 letters and digits, spaces ignored. */
  const restoreCodeValue = restoreCodeDraft.replace(/[\s-]/g, '').toUpperCase();
  const restoreCodeReady = /^[A-Z0-9]{6,8}$/.test(restoreCodeValue);
  const restoreCodeInputId = useId();
  /** The code the last accepted request carried, for this screen. */
  const [restoreSent, setRestoreSent] = useState<{ screenId: string; code: string } | null>(null);
  const updateScreen = useUpdateScreen();
  const setOrientation = useSetScreenOrientation();
  const forceApk = useForceApkUpdate();
  const deleteScreen = useDeleteScreen();
  const events = useScreenEvents(screen.id);
  // Only while the Actions tab is showing — the setup section is the sole
  // reader, and a dormant query costs nothing (mobile-perf: no new poller).
  const inventory = useScreenDeviceInventory(screen.id, tab === 'actions');

  const [sent, setSent] = useState(false);
  const sentTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [nameDraft, setNameDraft] = useState(screen.name ?? '');
  const [nameSaved, setNameSaved] = useState(false);
  const nameTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [orient, setOrient] = useState((screen.orientation ?? 'LANDSCAPE').toUpperCase());
  const [announcement, setAnnouncement] = useState('');
  /**
   * Technical details (2026-10-22) start closed and fetch nothing until
   * opened: the interruption ledger and the per-file video record are support
   * material, and a closed disclosure must not cost two requests.
   */
  const [techOpen, setTechOpen] = useState(false);
  /**
   * Restore-trust outcome. Deliberately NOT auto-cleared on a timer the way
   * "Request sent ✓" is: the operator has to keep reading the "still waiting
   * on the device" line, because the badge outside will not clear for up to
   * ten minutes.
   *
   * It carries the screen id it belongs to and is read back through the
   * `restored` / `restoreError` derivations below, so re-pointing the drawer
   * at another row drops it WITHOUT an effect that resets state on every id
   * change (which is a cascading render, and lints as one).
   */
  const [restoreOutcome, setRestoreOutcome] =
    useState<{ screenId: string; kind: 'done' | 'already' } | null>(null);
  const [restoreFailure, setRestoreFailure] =
    useState<{ screenId: string; message: string } | null>(null);
  const restored = restoreOutcome?.screenId === screen.id ? restoreOutcome.kind : null;
  const restoreError = restoreFailure?.screenId === screen.id ? restoreFailure.message : null;

  useEffect(() => {
    setTab(initialTab);
    setTechOpen(false);
  }, [initialTab, screen.id]);
  useEffect(() => {
    setNameDraft(screen.name ?? '');
    setOrient((screen.orientation ?? 'LANDSCAPE').toUpperCase());
  }, [screen.id, screen.name, screen.orientation]);
  useEffect(
    () => () => {
      if (sentTimer.current) clearTimeout(sentTimer.current);
      if (nameTimer.current) clearTimeout(nameTimer.current);
    },
    [],
  );

  // ── Focus: trap inside, restore on close (§14) ────────────────────
  useEffect(() => {
    restoreRef.current = (document.activeElement as HTMLElement) ?? null;
    closeRef.current?.focus();
    return () => {
      // Restoring focus to a node React has since unmounted throws; guard it.
      const el = restoreRef.current;
      if (el && document.body.contains(el)) el.focus();
    };
  }, []);

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key !== 'Tab') return;
      const root = panelRef.current;
      if (!root) return;
      const focusables = [...root.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      )].filter((el) => el.offsetParent !== null || el === document.activeElement);
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    },
    [onClose],
  );

  /** ARIA tabs pattern: arrow keys move between tabs (§14). */
  const onTabKeyDown = (e: React.KeyboardEvent) => {
    const i = TABS.findIndex((t) => t.key === tab);
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const next = e.key === 'ArrowRight' ? (i + 1) % TABS.length : (i - 1 + TABS.length) % TABS.length;
      setTab(TABS[next].key);
      // Move real focus with the selection — the pattern is manual-activation
      // free here because selection and focus stay together.
      const root = panelRef.current;
      root?.querySelector<HTMLElement>(`#screen-tab-${TABS[next].key}`)?.focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      setTab(TABS[0].key);
    } else if (e.key === 'End') {
      e.preventDefault();
      setTab(TABS[TABS.length - 1].key);
    }
  };

  const online = screen.status === 'ONLINE';
  const videoNews = videoSampleIsNews(video, now);
  // Only the file playing NOW is measured on this screen; older samples are history.
  const currentVideoFiles = expected.videoFiles;
  const videoCurrent = videoSampleIsCurrent(video, currentVideoFiles);
  const baseDeviceFacts = useMemo(() => deriveDeviceFacts(screen, reported.app, now), [screen, reported.app, now]);
  // 2026-11-08 — the companion line (companionHealth.ts), right under the
  // version row. No report (every build before this one) = no row: the
  // version-only "Player app" row stands alone, exactly as before.
  const companion = useMemo(() => companionHealthLine(screen, now), [screen, now]);
  const deviceFacts = useMemo<DeviceFact[]>(() => {
    if (!companion) return baseDeviceFacts;
    const row: DeviceFact = {
      key: 'companion',
      label: t('screens.drawer.companion.label'),
      value: t(`screens.drawer.companion.${companion.key}`, companion.values ?? {}),
      hint: companion.hint ? t(`screens.drawer.companion.${companion.hint.key}`, companion.hint.values ?? {}) : undefined,
      tone: companion.tone,
    };
    const at = baseDeviceFacts.findIndex((f) => f.key === 'player');
    const out = [...baseDeviceFacts];
    out.splice(at >= 0 ? at + 1 : out.length, 0, row);
    return out;
  }, [baseDeviceFacts, companion, t]);
  const ackedAtMs = useMemo(() => {
    const ev = events.data?.events?.find((e) => e.kind === 'refresh-acked');
    return ev ? msOf(ev.createdAt) : null;
  }, [events.data]);
  const recovery = deriveRecovery({
    screen, status, sending: refreshWeb.isPending, justSent: sent, ackedAtMs, now,
  });

  // One short line while a resync is pending: from the click until the screen
  // confirms. After UPDATE_STUCK_MS the reported state turns 'behind' (a real
  // warning) and `reported.line` takes over.
  const updatingNow = reported.state === 'updating'
    || (reported.state !== 'behind' && !!recovery && (recovery.state === 'sending' || recovery.state === 'accepted'));

  const fireResync = () => {
    // POST /screens/:id/refresh-web — admin-only.
    if (!canControl || refreshWeb.isPending || sent) return;
    refreshWeb.mutate(
      { screenId: screen.id },
      {
        onSuccess: () => {
          setAnnouncement('Resync request sent. Waiting for this screen to confirm it.');
          onChanged?.();
        },
        onError: (e: any) => setAnnouncement(`Couldn’t send the resync: ${e?.message || 'unknown error'}`),
      },
    );
    setSent(true);
    if (sentTimer.current) clearTimeout(sentTimer.current);
    sentTimer.current = setTimeout(() => setSent(false), SENT_CONFIRM_MS);
  };

  /**
   * The screen is on downgraded 1-hour keys and the server wants an operator
   * action before it will renew a proven credential (`Screen.authState`).
   * Read from the RAW authState rather than the derived status, because the
   * status taxonomy only surfaces 'repair-required' when nothing worse is
   * wrong — an offline or not-painting screen can need this too.
   */
  const needsTrustRestore = screen.authState === 'REPAIR_REQUIRED';
  const restoreLatched =
    !!restored && restoreSent?.screenId === screen.id && restoreSent.code === restoreCodeValue;

  const fireRestoreTrust = () => {
    // POST /screens/:id/restore-trust — admin-only.
    // Latched once a code was accepted, so a second click cannot repeat the
    // request — until the operator types a DIFFERENT code: a mistyped one is
    // corrected by sending the right one, and the server takes it without a
    // second rotation.
    if (!canControl || restoreTrust.isPending || !restoreCodeReady || restoreLatched) return;
    setRestoreFailure(null);
    const sentCode = restoreCodeValue;
    restoreTrust.mutate({ screenId: screen.id, restoreCode: sentCode }, {
      onSuccess: (res) => {
        setRestoreSent({ screenId: screen.id, code: sentCode });
        const already = !!res?.alreadyProven;
        setRestoreOutcome({ screenId: screen.id, kind: already ? 'already' : 'done' });
        setAnnouncement(
          already
            ? 'This screen’s credential is already trusted. Nothing changed.'
            : t('screens.drawer.trustRequestedAnnounce'),
        );
        // Re-pull the fleet payload. The badge OUTSIDE this drawer does not
        // clear here: the server has only armed the heal, and `authState`
        // stays as the device last proved it until the device re-registers.
        onChanged?.();
      },
      onError: (e) => {
        const msg = e?.message || 'unknown error';
        setRestoreFailure({ screenId: screen.id, message: msg });
        setAnnouncement(`Couldn’t restore trust: ${msg}`);
      },
    });
  };

  const nameDirty = nameDraft.trim() !== (screen.name ?? '') && nameDraft.trim().length > 0;
  const saveName = () => {
    // PUT /screens/:id — admin-only.
    if (!nameDirty || updateScreen.isPending || !canControl) return;
    updateScreen.mutate(
      { id: screen.id, name: nameDraft.trim() },
      {
        onSuccess: () => {
          setNameSaved(true);
          setAnnouncement('Screen renamed.');
          if (nameTimer.current) clearTimeout(nameTimer.current);
          nameTimer.current = setTimeout(() => setNameSaved(false), SAVED_CONFIRM_MS);
          onChanged?.();
        },
      },
    );
  };

  const applyOrientation = (target: 'LANDSCAPE' | 'PORTRAIT' | 'AUTO') => {
    // PUT /screens/:id/orientation — admin-only.
    if (target === orient || setOrientation.isPending || !canControl) return;
    const prev = orient;
    setOrient(target);
    setOrientation.mutate(
      { id: screen.id, orientation: target },
      { onSuccess: () => { setAnnouncement(`Orientation set to ${target.toLowerCase()}.`); onChanged?.(); },
        onError: () => setOrient(prev) },
    );
  };

  const moveToGroup = (groupId: string) => {
    // PUT /screens/:id (screenGroupId) — admin-only.
    if (!canControl) return;
    updateScreen.mutate(
      { id: screen.id, screenGroupId: groupId || null } as any,
      { onSuccess: () => { setAnnouncement('Group updated.'); onChanged?.(); } },
    );
  };

  // 2026-10-24 — the per-screen time-zone override. '' = back to automatic
  // (the server stores null); PUT /screens/:id, admin-only. The manifest
  // carries the new zone to the screen on its next poll.
  const saveTimeZone = (zone: string) => {
    if (!canControl) return;
    const next = zone || null;
    if ((screen.timezone ?? null) === next) return;
    updateScreen.mutate(
      { id: screen.id, timezone: next },
      { onSuccess: () => { setAnnouncement(t('screens.drawer.timeZoneSaved')); onChanged?.(); } },
    );
  };
  const effectiveTimeZone = screen.timeZone ?? null;
  const timeZoneSourceLine = (() => {
    switch (screen.timeZoneSource) {
      case 'screen': return t('screens.drawer.timeZoneSourceScreen');
      case 'location': return t('screens.drawer.timeZoneSourceLocation');
      case 'auto': return t('screens.drawer.timeZoneSourceAuto');
      case 'device': return t('screens.drawer.timeZoneSourceDevice');
      default: return null;
    }
  })();
  // Two names for the same rules (America/Los_Angeles vs US/Pacific) never
  // read as a disagreement; a GUQ left on Asia/Shanghai in Los Angeles does.

  const removeScreen = async () => {
    const ok = await appConfirm({
      title: t('screens.drawer.removeTitle', { name: screen.name ?? t('screens.drawer.thisScreen') }),
      message: t('screens.drawer.removeMessage'),
      confirmLabel: t('screens.drawer.removeConfirm'),
      tone: 'danger',
    });
    if (!ok) return;
    deleteScreen.mutate(screen.id, {
      onSuccess: () => { setAnnouncement('Screen removed.'); onChanged?.(); onClose(); },
    });
  };

  return (
    <div className="fixed top-0 right-0 bottom-0 left-0 z-[9999]" onKeyDown={onKeyDown}>
      {/* Decorative scrim. It closes on pointerdown rather than click so it
          stays a genuinely non-interactive node for assistive tech — Escape
          and the real Close button are the accessible ways out. */}
      <div
        className="absolute top-0 right-0 bottom-0 left-0 bg-slate-900/40"
        onPointerDown={onClose}
        aria-hidden
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="absolute top-0 right-0 bottom-0 w-full sm:w-[420px] lg:w-[436px] bg-white shadow-[0_0_40px_rgba(15,23,42,0.18)] flex flex-col animate-in slide-in-from-right duration-200 motion-reduce:animate-none will-change-transform"
      >
        {/* ─── Header ──────────────────────────────────────────── */}
        <div className="px-5 pt-4 pb-3 border-b border-slate-200 shrink-0">
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <h2 id={titleId} className="text-[17px] leading-tight font-black text-slate-900 truncate">
                {screen.name || 'Unnamed screen'}
                <span className="text-slate-400 font-bold"> · {placeName}</span>
              </h2>
              <p className="mt-1 inline-flex items-center gap-1.5 text-[12px] font-bold">
                {online ? (
                  <>
                    {status.key === 'sleeping' ? (
                      <>
                        <Moon className="w-3.5 h-3.5 text-slate-500" aria-hidden />
                        <span className="text-slate-600">{text(status.label, status.messages?.label)}</span>
                      </>
                    ) : (
                      <>
                        <span className="w-2 h-2 rounded-full bg-emerald-500" aria-hidden />
                        <span className="text-emerald-700">Online</span>
                      </>
                    )}
                  </>
                ) : (
                  <>
                    <span className="w-2 h-2 rounded-full bg-slate-400" aria-hidden />
                    <span className="text-slate-500">
                      {screen.status === 'PENDING' ? 'Checking' : 'Offline'}
                      {screen.lastPingAt ? ` · last answered ${compactAge(msOf(screen.lastPingAt), now) ?? '—'} ago` : ''}
                    </span>
                  </>
                )}
              </p>
            </div>
            <button
              ref={closeRef}
              type="button"
              onClick={onClose}
              aria-label="Close details"
              className="w-11 h-11 -mt-2 -mr-2 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 focus:ring-2 focus:ring-indigo-300 outline-none shrink-0"
            >
              <X className="w-4 h-4" aria-hidden />
            </button>
          </div>

          {/* Frame-lock (synced playback) — the group is locked, so say how well
              THIS screen is holding the beat. Ported from classic (2026-09-14). */}
          {syncStatus && (
            <p className="mt-2">
              <span
                className={`inline-flex items-center text-[10px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-lg ${
                  syncStatus.kind === 'locked' ? (syncStatus.jittery ? 'bg-amber-50 text-amber-700' : 'bg-indigo-50 text-indigo-700')
                    : syncStatus.kind === 'diverged' ? 'bg-slate-100 text-slate-500' : 'bg-amber-50 text-amber-600'
                }`}
                title={
                  syncStatus.kind === 'locked'
                    ? (syncStatus.jittery
                      ? t('screens.drawer.syncJittery')
                      : t('screens.drawer.syncLocked', { ms: syncStatus.ms }))
                    : syncStatus.kind === 'diverged'
                      ? t('screens.drawer.syncDiverged')
                      : t('screens.drawer.syncLocking')
                }
              >
                {syncStatus.kind === 'locked' ? `sync ±${syncStatus.ms}ms${syncStatus.jittery ? ' ⚠' : ''}` : syncStatus.kind === 'diverged' ? '≠ content' : 'sync…'}
              </span>
            </p>
          )}

          {/* Dominant issue banner — connectivity stays separate above it so
              "online but wrong content" is legible at a glance (§10). */}
          {status.needsAttention && (
            <div className={`mt-3 rounded-xl border px-3 py-2 flex items-start gap-2 ${toneClasses(status.tone)}`}>
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden />
              <p className="text-[12.5px] font-bold min-w-0">
                {text(status.label, status.messages?.label)}
                {status.age ? ` · ${wordyAge(
                  status.key === 'offline' ? msOf(screen.lastPingAt)
                    : status.key === 'content-behind' ? msOf(screen.pendingRefreshAt)
                      : msOf(screen.lastRenderedAt),
                  now,
                ) ?? status.age}` : ''}
              </p>
            </div>
          )}
        </div>

        {/* ─── Tabs ────────────────────────────────────────────── */}
        {/* The ARIA tabs pattern keeps focus on the TABS, so the arrow-key
            handler lives on each tab rather than on the (unfocusable) list. */}
        <div role="tablist" aria-label="Screen details"
          className="px-5 flex gap-6 border-b border-slate-200 shrink-0">
          {TABS.map((tb) => {
            const active = tab === tb.key;
            return (
              <button
                key={tb.key}
                id={`screen-tab-${tb.key}`}
                role="tab"
                type="button"
                aria-selected={active}
                aria-controls={`screen-panel-${tb.key}`}
                tabIndex={active ? 0 : -1}
                onClick={() => setTab(tb.key)}
                onKeyDown={onTabKeyDown}
                className={`relative py-2.5 text-[13px] font-bold outline-none focus-visible:ring-2 focus-visible:ring-indigo-300 rounded-sm ${
                  active ? '' : 'text-slate-400 hover:text-slate-600'
                }`}
                style={active ? { color: 'var(--brand-primary, #4f46e5)' } : undefined}
              >
                {tb.label}
                {active && (
                  <span
                    className="absolute left-0 right-0 -bottom-px h-0.5 rounded-full"
                    style={{ background: 'var(--brand-primary, #4f46e5)' }}
                    aria-hidden
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* ─── Scrolling body ──────────────────────────────────── */}
        <div className="flex-1 overflow-y-auto">
          {/* ── OVERVIEW ───────────────────────────────────────── */}
          {tab === 'overview' && (
            <div id="screen-panel-overview" role="tabpanel" aria-labelledby="screen-tab-overview" className="p-5 space-y-5">
              {/* Content — ONE card (2026-09-24): what is scheduled, its preview,
                  and in one line what the player reports about it. Greg, on
                  the two-card version: "scheduled and playing now dont seem
                  like it makes sense to me". Still never "on screen" (§10):
                  the dashboard cannot see the panel — the status line is the
                  player's own report, matched against the schedule. */}
              <div
                className={`rounded-xl border p-3.5 ${REPORTED_TONE[reported.state].wrap}`}
                data-reported-state={reported.state}
                data-testid="screen-content-card"
              >
                <p className="text-[10px] font-black uppercase tracking-wider text-slate-400">Content</p>
                <div className="mt-2 flex items-start gap-3">
                  {expected.thumbnailKind !== 'none' ? (
                    <ExpectedThumb expected={expected} className="w-36 shrink-0 aspect-video" rounded="rounded-lg" />
                  ) : (
                    <div className="w-36 shrink-0 aspect-video rounded-lg bg-slate-100 flex items-center justify-center">
                      <span className="text-[10px] font-bold text-slate-400">No preview image</span>
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px] font-bold text-slate-800 leading-snug break-words">
                      {expected.name ?? 'Nothing scheduled'}
                    </p>
                    {updatingNow ? (
                      <p
                        className="mt-0.5 flex items-center gap-1.5 text-[12px] font-bold leading-snug text-slate-700"
                        role="status"
                        data-testid="screen-content-update"
                      >
                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden />
                        {t('screens.contentState.updating')}
                      </p>
                    ) : (
                      <p className={`mt-0.5 text-[12px] font-bold leading-snug break-words ${REPORTED_TONE[reported.state].ink}`}>
                        {text(contentStatusLine(reported), reported.messages?.line)}
                      </p>
                    )}
                    {/* The download itself (2026-09-27): only a FRESH one ever
                        reaches here (`liveDownload`), so a bar never shows a
                        number the screen stopped reporting. The file name is
                        the player's own; no ETA — nothing here measures a rate. */}
                    {reported.download && (reported.state === 'downloading' || reported.state === 'held' || reported.downloadLine) && (
                      <div className="mt-1.5" data-testid="screen-content-download" data-download-state={reported.download.state}>
                        {reported.downloadLine && (
                          <p className="text-[11px] font-bold leading-snug text-sky-800 break-words">
                            {text(reported.downloadLine.en, reported.downloadLine.message)}
                          </p>
                        )}
                        {reported.download.percent !== null && (
                          <div
                            role="progressbar"
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-valuenow={reported.download.percent}
                            aria-label={text(contentStatusLine(reported), reported.messages?.line)}
                            className="mt-1 h-1.5 rounded-full bg-sky-100 overflow-hidden"
                          >
                            <div
                              className="h-full rounded-full bg-sky-500"
                              style={{ width: `${reported.download.percent}%` }}
                            />
                          </div>
                        )}
                        {reported.download.fileName && (
                          <p className="mt-1 text-[10.5px] font-semibold text-slate-500 leading-snug break-all">
                            {reported.download.fileName}
                          </p>
                        )}
                      </div>
                    )}
                    {reported.detail && (
                      <p className="mt-1 text-[10.5px] font-semibold text-slate-500 leading-snug">
                        {text(reported.detail, reported.messages?.detail)}
                      </p>
                    )}
                    {(expected.viaGroup || expected.windowClosed) && (
                      <p className="mt-1 text-[10.5px] font-semibold text-slate-400 leading-snug">
                        {[
                          expected.viaGroup ? 'Scheduled for this group' : null,
                          expected.windowClosed ? 'Outside its time window right now' : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    )}
                    {expected.thumbnailKind === 'board' && (
                      <p className="mt-1 text-[10px] font-semibold text-slate-400 leading-snug">
                        {expected.templatePreview ? t('screens.drawer.savedTemplatePreview') : t('screens.drawer.boardOwnLook')}
                      </p>
                    )}
                  </div>
                </div>
                {/* Last video (2026-09-24): the player's own dropped-frame
                    count for the clip it last played. On the Overview only
                    while it is news — recent and visible (2026-10-22) —
                    otherwise under Technical details. */}
                {videoNews && video && videoCurrent && (
                  <div className="mt-2">
                    <VideoSampleBlock video={video} tinted />
                  </div>
                )}
              </div>

              {/* Video playback (2026-10-11, video guarantee step 4): the
                  verdict and any demotion here; the per-file measurements
                  under Technical details (2026-10-22). */}
              <ScreenPlaybackCard screenId={screen.id} enabled={tab === 'overview'} part="summary" resolution={screen.resolution} />

              {/* ── Technical details (2026-10-22) ─────────────────────
                  Greg, on this tab: "the overview screen has so much shit in
                  it again, make sure we only show useful items here to an
                  end user". Everything below is true and useful to support,
                  and none of it is something an operator acts on — so it is
                  one tap away, closed by default, instead of gone. */}
              <details
                className="group rounded-xl border border-slate-200"
                data-testid="screen-technical-details"
                open={techOpen}
                onToggle={(e) => setTechOpen((e.currentTarget as HTMLDetailsElement).open)}
              >
                <summary className="flex items-center gap-2 px-3.5 py-3 cursor-pointer select-none list-none [&::-webkit-details-marker]:hidden rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-indigo-300">
                  <span className="flex-1 min-w-0">
                    <span className="block text-[12.5px] font-bold text-slate-700">{t('screens.drawer.technicalDetails')}</span>
                    <span className="block text-[11px] font-semibold text-slate-400 leading-snug">{t('screens.drawer.technicalDetailsHint')}</span>
                  </span>
                  <ChevronDown className="w-4 h-4 text-slate-400 shrink-0 transition-transform group-open:rotate-180" aria-hidden />
                </summary>
                {techOpen && (
                  <div className="px-3.5 pb-3.5 space-y-4">
                    {screen.pushChannel === 'stale' && (
                      <p className="text-[11.5px] font-semibold text-slate-600 leading-snug" data-testid="screen-live-link">
                        {(() => {
                          const ago = compactAge(msOf(screen.lastPushConnectedAt), now);
                          return ago ? t('screens.drawer.liveLinkDown', { ago }) : t('screens.drawer.liveLinkDownNoAge');
                        })()}
                      </p>
                    )}
                    {video && videoCurrent && !videoNews && <VideoSampleBlock video={video} tinted={false} />}
                    <ScreenPlaybackCard screenId={screen.id} enabled={tab === 'overview' && techOpen} part="files" current={currentVideoFiles} resolution={screen.resolution} />
                    <ScreenInterruptionsSection screenId={screen.id} enabled={tab === 'overview' && techOpen} part="main" />
                    {/* 2026-10-26 — what this screen last did with a USB drive (its own reports). */}
                    <ScreenUsbSection screenId={screen.id} enabled={tab === 'overview' && techOpen} />
                    <ScreenDisplayFactsSection screen={screen} now={now} />
                    {/* For support (collapsed): raw counters, planned events
                        and the one "we can't see the panel" note. */}
                    <details className="rounded-xl border border-slate-200 p-3.5" data-testid="screen-support-details">
                      <summary className="cursor-pointer select-none text-[12px] font-bold text-slate-600">{t('screens.drawer.forSupport')}</summary>
                      <div className="mt-3 space-y-3">
                        {video && videoCurrent && (
                          <p className="text-[10.5px] font-semibold text-slate-600 leading-snug break-words" data-testid="screen-support-video">
                            {video.name} — {video.detail}
                          </p>
                        )}
                        <ScreenInterruptionsSection screenId={screen.id} enabled={tab === 'overview' && techOpen} part="support" />
                        <p className="text-[10.5px] font-semibold text-slate-400 leading-snug" data-testid="screen-support-disclaimer">
                          {t('screens.drawer.supportDisclaimer')}
                        </p>
                      </div>
                    </details>
                    {/* Device — the facts the screen reported about itself
                        (2026-09-24, Greg: "give info about the screen itself right?
                        resolution, os version, etc"). Only rows with a value: a fact
                        the player never sent has no row, and nothing is inferred. */}
                    {deviceFacts.length > 0 && (
                      <div className="rounded-xl border border-slate-200 p-3.5" data-testid="screen-device-card">
                        <p className="text-[10px] font-black uppercase tracking-wider text-slate-400">Device</p>
                        <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5">
                          {deviceFacts.map((f) => (
                            <Fragment key={f.key}>
                              <dt className="text-[11px] font-semibold text-slate-400 whitespace-nowrap pt-px">{text(f.label, f.labelMsg)}</dt>
                              <dd className="min-w-0" data-device-fact={f.key}>
                                <p
                                  className={`text-[12px] font-semibold leading-snug break-words ${
                                    f.tone === 'warn' ? 'text-amber-800' : 'text-slate-700'
                                  }`}
                                >
                                  {text(f.value, f.valueMsg)}
                                </p>
                                {f.hint && (
                                  <p
                                    className={`text-[10.5px] font-semibold leading-snug ${
                                      f.tone === 'warn' ? 'text-amber-700' : 'text-slate-400'
                                    }`}
                                  >
                                    {text(f.hint, f.hintMsg)}
                                  </p>
                                )}
                              </dd>
                            </Fragment>
                          ))}
                        </dl>
                      </div>
                    )}
                  </div>
                )}
              </details>

            </div>
          )}

          {/* ── ACTIONS ────────────────────────────────────────── */}
          {tab === 'actions' && (
            <div id="screen-panel-actions" role="tabpanel" aria-labelledby="screen-tab-actions" className="p-5 space-y-6">
              {/* ─── Credential trust ────────────────────────────────
                  First on the tab because the fleet row's "Re-pair" action
                  lands here (ScreenOperationsV3 maps that verb to 'actions'),
                  and this is the one thing it was asking for. Renders only
                  while the server is actually asking for it. */}
              {needsTrustRestore && (
                <section>
                  <SectionLabel hint={t('screens.drawer.trustHint')}>
                    Credential
                  </SectionLabel>
                  <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3.5">
                    <p className="text-[12.5px] font-semibold text-amber-900 leading-snug">
                      {t('screens.drawer.trustBody')}
                    </p>
                    <button
                      type="button"
                      data-testid="restore-trust-show-code"
                      onClick={() => {
                        if (!canControl || showRestoreCode.isPending) return;
                        const id = screen.id;
                        showRestoreCode.mutate(id, {
                          onSuccess: () => {
                            setShowCodeState({ screenId: id, ok: true });
                            setAnnouncement(t('screens.drawer.trustShowCodeSent'));
                          },
                          onError: (e) => setShowCodeState({ screenId: id, ok: false, message: e?.message || '' }),
                        });
                      }}
                      disabled={!canControl || showRestoreCode.isPending}
                      className="mt-3 w-full flex items-center px-3.5 py-2.5 rounded-xl text-left text-[12.5px] font-bold text-amber-950 border border-amber-300 bg-white disabled:opacity-70"
                    >
                      {showRestoreCode.isPending ? (
                        <Loader2 className="w-4 h-4 animate-spin shrink-0 mr-3" aria-hidden />
                      ) : (
                        <Monitor className="w-4 h-4 shrink-0 mr-3" aria-hidden />
                      )}
                      <span className="flex-1 min-w-0">
                        {t('screens.drawer.trustShowCode')}
                        <span className="block text-[11px] font-semibold text-amber-900/80 mt-0.5">
                          {t('screens.drawer.trustShowCodeSub')}
                        </span>
                      </span>
                    </button>
                    {showCodeState?.screenId === screen.id && (
                      <p
                        data-testid="restore-trust-show-code-result"
                        className={`mt-2 text-[11.5px] font-semibold leading-snug ${showCodeState.ok ? 'text-amber-900' : 'text-rose-700'}`}
                      >
                        {showCodeState.ok
                          ? t('screens.drawer.trustShowCodeSent')
                          : `${t('screens.drawer.trustShowCodeFailed')} ${showCodeState.message ?? ''}`}
                      </p>
                    )}
                    <label
                      htmlFor={restoreCodeInputId}
                      className="mt-3 block text-[11.5px] font-bold text-amber-900"
                    >
                      {t('screens.drawer.trustCodeLabel')}
                    </label>
                    <input
                      id={restoreCodeInputId}
                      data-testid="restore-trust-code"
                      type="text"
                      inputMode="text"
                      autoComplete="off"
                      autoCapitalize="characters"
                      spellCheck={false}
                      maxLength={12}
                      value={restoreCodeDraft}
                      onChange={(e) => setRestoreCodeDraft(e.target.value)}
                      disabled={!canControl}
                      aria-describedby={`${restoreCodeInputId}-help`}
                      className="mt-1 w-full rounded-lg border border-amber-300 bg-white px-3 py-2 text-[14px] font-bold tracking-widest text-slate-900 uppercase"
                    />
                    <p id={`${restoreCodeInputId}-help`} className="mt-1 text-[11.5px] font-semibold text-amber-900 leading-snug">
                      {t('screens.drawer.trustCodeHelp')}
                    </p>
                    <button
                      type="button"
                      data-testid="restore-trust-submit"
                      onClick={fireRestoreTrust}
                      disabled={!canControl || restoreTrust.isPending || !restoreCodeReady || restoreLatched}
                      className="mt-3 w-full flex items-center gap-3 px-3.5 py-3 rounded-xl text-left text-[13px] font-bold text-white disabled:opacity-70"
                      style={{ background: restoreLatched ? '#059669' : 'var(--brand-primary, #4f46e5)' }}
                    >
                      {restoreTrust.isPending ? (
                        <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-label="Restoring" />
                      ) : (
                        <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden />
                      )}
                      <span className="flex-1 min-w-0">
                        {restoreLatched ? 'Restore requested ✓' : 'Restore trust'}
                        <span className="block text-[11px] font-semibold text-white/80 mt-0.5">
                          {/* Truth-first: this arms the heal. The DEVICE completes
                              it, and nothing here can prove that it has. */}
                          {t('screens.drawer.trustButtonSub')}
                        </span>
                      </span>
                    </button>
                    {restored === 'done' && (
                      <p className="mt-2 text-[11.5px] font-semibold text-amber-900 leading-snug">
                        {t('screens.drawer.trustRequested')}
                      </p>
                    )}
                    {restored === 'already' && (
                      <p className="mt-2 text-[11.5px] font-semibold text-amber-900 leading-snug">
                        {t('screens.drawer.trustAlready')}
                      </p>
                    )}
                    {restoreError && (
                      <p className="mt-2 text-[11.5px] font-semibold text-rose-700 leading-snug">
                        Couldn’t restore trust: {restoreError}
                      </p>
                    )}
                  </div>
                </section>
              )}

              <UpdateQuarantineSection
                screenId={screen.id}
                managerVersion={screen.managerVersion}
                canControl={canControl}
                onSent={onChanged}
              />

              <section>
                <SectionLabel hint="Changes what this screen does, reversibly.">Configuration</SectionLabel>
                <label htmlFor="v3-drawer-name" className="block text-[11px] font-bold text-slate-500 mb-1">
                  Screen name
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="v3-drawer-name"
                    value={nameDraft}
                    disabled={!canControl}
                    onChange={(e) => setNameDraft(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') saveName(); }}
                    className="flex-1 min-w-0 px-3 py-2 rounded-lg border border-slate-200 text-[13px] font-semibold text-slate-800 outline-none focus:ring-2 focus:ring-indigo-300 disabled:opacity-60"
                  />
                  <button
                    type="button"
                    onClick={saveName}
                    disabled={!nameDirty || updateScreen.isPending || !canControl}
                    className="px-3.5 py-2 rounded-lg text-[12px] font-bold text-white disabled:opacity-50 min-w-[68px]"
                    style={{ background: nameSaved ? '#059669' : 'var(--brand-primary, #4f46e5)' }}
                  >
                    {updateScreen.isPending
                      ? <Loader2 className="w-3.5 h-3.5 animate-spin mx-auto" aria-label="Saving" />
                      : nameSaved ? 'Saved ✓' : 'Save'}
                  </button>
                </div>

                <label htmlFor="v3-drawer-group" className="block mt-3 mb-1 text-[11px] font-bold text-slate-500">
                  Group
                </label>
                <select
                  id="v3-drawer-group"
                  value={screen.screenGroupId ?? ''}
                  disabled={!canControl}
                  onChange={(e) => moveToGroup(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 text-[13px] font-semibold text-slate-800 outline-none focus:ring-2 focus:ring-indigo-300 disabled:opacity-60 bg-white"
                >
                  <option value="">Not in a group</option>
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>{g.name}</option>
                  ))}
                </select>

                {/* Per-screen address — feeds the fleet map (screen > group > location).
                    Ported from classic (2026-09-14). */}
                {onSetLocation && (
                  <div className="mt-3 flex items-center gap-2">
                    <div className="flex-1 min-w-0">
                      <p className="text-[11px] font-bold text-slate-500">{t('screens.drawer.location')}</p>
                      <p className="text-[12.5px] font-semibold text-slate-700 truncate">
                        {locationAddress || t('screens.drawer.noAddress')}
                      </p>
                      {inheritedLocation && <p className="text-[11px] text-slate-500">{screen.geoSource === 'tenant' ? t('screens.drawer.fromAccountLocation') : t('screens.drawer.fromGroupAddress')}</p>}
                    </div>
                    <button
                      type="button"
                      onClick={onSetLocation}
                      disabled={!canControl}
                      className="px-3 py-2 rounded-lg border border-slate-200 text-[12px] font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      {screen.address ? t('screens.drawer.changeLocation') : inheritedLocation ? t('screens.drawer.overrideLocation') : t('screens.drawer.setLocation')}
                    </button>
                  </div>
                )}

                {/* ── Time zone (2026-10-24) ──────────────────────────
                    The zone this screen's clocks, dates and overnight updates
                    follow: automatic from the address by default (nothing to
                    set), the location's setting when there is one, or an
                    override picked here. Rendered only when the API answered
                    the field — an older payload shows nothing rather than a
                    guess. The device's own clock setting is not shown here: the
                    screen follows this zone regardless. */}
                {screen.timeZoneSource !== undefined && (
                  <div className="mt-3" data-testid="screen-time-zone">
                    <label htmlFor="v3-drawer-timezone" className="block text-[11px] font-bold text-slate-500">
                      {t('screens.drawer.timeZone')}
                    </label>
                    <p className="text-[12.5px] font-semibold text-slate-700 truncate" data-testid="screen-time-zone-effective">
                      {(() => {
                        if (!effectiveTimeZone) return screen.deviceTimeZone ? describeTimeZone(screen.deviceTimeZone, now) : '—';
                        const local = localTimeIn(effectiveTimeZone, now);
                        const label = describeTimeZone(effectiveTimeZone, now);
                        return local ? `${label} · ${t('screens.drawer.timeZoneLocalTime', { time: local })}` : label;
                      })()}
                    </p>
                    {timeZoneSourceLine && (
                      <p className="text-[11px] text-slate-500">{timeZoneSourceLine}</p>
                    )}
                    <select
                      id="v3-drawer-timezone"
                      value={screen.timezone ?? ''}
                      disabled={!canControl || updateScreen.isPending}
                      onChange={(e) => saveTimeZone(e.target.value)}
                      className="mt-2 w-full px-3 py-2 rounded-lg border border-slate-200 text-[13px] font-semibold text-slate-800 outline-none focus:ring-2 focus:ring-indigo-300 disabled:opacity-60 bg-white"
                    >
                      <option value="">
                        {screen.timeZoneAuto
                          ? t('screens.drawer.timeZoneOptionAuto', { zone: screen.timeZoneAuto })
                          : t('screens.drawer.timeZoneOptionAutoNone')}
                      </option>
                      {timeZoneOptions().map((zone) => (
                        <option key={zone} value={zone}>{zone}</option>
                      ))}
                    </select>
                  </div>
                )}

              </section>

              {/* ── Every per-screen setting ─────────────────────────
                  Operator, 2026-09-01: "just integrate the all settings page
                  into the actions tab and call it settings instead ... just
                  dont miss any settings." This is the SAME component the
                  classic page's gear popover renders, so the two surfaces
                  cannot drift and there is no second list to keep in step:
                  app update, orientation, LED canvas, console profile, sync
                  trim, display + power, first-boot setup, device details.
                  Quick actions are off — the sticky footer already
                  offers preview and resync. */}
              <ScreenSettingsSections
                screen={screen as any}
                capabilitySource={null}
                pushState={pushState}
                pending={apkPending}
                onPushApk={onPushApk}
                onPushCancelled={() => { onPushCancelled?.(); onChanged?.(); }}
                onRefreshWeb={onRefreshWeb}
                refreshWebPending={refreshWebPending}
                previewHref={previewHref}
                syncActive={syncActive}
                displayReadOnly={!canControl}
                onOpenDisplaySchedule={onOpenDisplaySchedule}
                showQuickActions={false}
              />

              {/* Diagnostics (2026-11-08): storage health, self-test, recent logs. */}
              <ScreenDiagnosticsSection screenId={screen.id} enabled={tab === 'actions'} canControl={canControl} />

              <section>
                <SectionLabel hint="These interrupt the screen or remove it. Each asks first.">
                  Disruptive
                </SectionLabel>
                <button
                  type="button"
                  onClick={removeScreen}
                  disabled={!canControl || deleteScreen.isPending}
                  className="w-full flex items-center gap-3 px-3.5 py-3 rounded-xl border border-rose-200 text-left text-[13px] font-bold text-rose-600 hover:bg-rose-50 disabled:opacity-60"
                >
                  <Trash2 className="w-4 h-4 shrink-0" aria-hidden />
                  <span className="flex-1 min-w-0">
                    Remove screen
                    <span className="block text-[11px] font-semibold text-rose-400 mt-0.5">
                      Stops content and unpairs it from this location.
                    </span>
                  </span>
                </button>
              </section>
            </div>
          )}

          {/* ── HISTORY ────────────────────────────────────────── */}
          {tab === 'history' && (
            <div id="screen-panel-history" role="tabpanel" aria-labelledby="screen-tab-history" className="p-5">
              <SectionLabel hint="Plain-language record of what happened to this screen.">
                What happened
              </SectionLabel>
              {events.isLoading ? (
                <Loader2 className="w-4 h-4 text-slate-300 animate-spin" aria-label="Loading recent activity" />
              ) : events.isError ? (
                // A read that failed is NOT evidence that nothing happened.
                <p className="text-[12.5px] font-semibold text-amber-700">
                  Couldn’t load this screen’s history just now.
                </p>
              ) : events.data?.events?.length ? (
                <ul className="space-y-2.5">
                  {events.data.events.map((ev) => (
                    <li key={ev.id} className="flex items-baseline gap-2 text-[12.5px]">
                      <span
                        className="w-1.5 h-1.5 rounded-full shrink-0 translate-y-[-2px]"
                        style={{ background: 'var(--brand-primary, #4f46e5)' }}
                        aria-hidden
                      />
                      <span className="font-semibold text-slate-700 flex-1 min-w-0">{eventCopy(ev.kind)}</span>
                      <span className="text-slate-400 shrink-0 text-[11.5px] font-semibold">
                        {compactAge(msOf(ev.createdAt), now) ?? ''} ago
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-[12.5px] font-semibold text-slate-400">
                  Nothing recorded for this screen yet.
                </p>
              )}
            </div>
          )}
        </div>

        {/* ─── Sticky bottom actions ───────────────────────────── */}
        {/* §13: an offline screen must NOT be offered Resync as though it can
            land. The command still queues — that is true and useful — so the
            button says so and steps down to secondary, and the guidance line
            below carries the power/network check the operator actually needs. */}
        <div className="px-5 py-3.5 border-t border-slate-200 shrink-0 flex items-center gap-2">
          <button
            type="button"
            onClick={fireResync}
            disabled={!canControl || refreshWeb.isPending || sent}
            className={`flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-[13px] font-bold disabled:opacity-70 ${
              online ? 'text-white' : 'border border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
            style={online ? { background: sent ? '#059669' : 'var(--brand-primary, #4f46e5)' } : undefined}
          >
            {refreshWeb.isPending
              ? <Loader2 className="w-4 h-4 animate-spin" aria-label="Sending" />
              : <RefreshCw className="w-4 h-4" aria-hidden />}
            {sent ? 'Request sent ✓' : online ? 'Resync content' : 'Queue a resync'}
          </button>
          {previewHref && <a
            href={previewHref}
            target="_blank"
            rel="noopener noreferrer"
            className={`inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-[13px] font-bold ${
              online
                ? 'border border-slate-200 text-slate-600 hover:bg-slate-50'
                : 'text-white'
            }`}
            style={online ? undefined : { background: 'var(--brand-primary, #4f46e5)' }}
          >
            Open live preview
          </a>}
        </div>

        {!online && (
          <p className="px-5 pb-3 -mt-1 text-[11px] font-semibold text-slate-400 leading-snug">
            {t('screens.drawer.offlineResyncNote')}
          </p>
        )}

        <p aria-live="polite" className="sr-only">{announcement}</p>
      </div>
    </div>
  );
}
