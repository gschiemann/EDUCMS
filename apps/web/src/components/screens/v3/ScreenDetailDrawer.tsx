"use client";

/**
 * ScreenDetailDrawer — the v3 detail surface (handoff §10).
 *
 * The list finds the problem; THIS explains the evidence and offers the
 * safest next action. Three tabs only — Overview / Settings (key `actions`) /
 * History.
 *
 * ── 2026-12-11 redesign (the owner's approved mock-up) ──────────────────
 *   Overview answers "is it OK, what is it playing, what do I do":
 *     • ONE status sentence in the header (the green "Online" and the amber
 *       banner used to sit one above the other);
 *     • a "Needs you" card with ONE button for the most urgent thing
 *       (`nextAction.ts`: verify > storage full > update waiting for a tap >
 *       setup); the rest are one quiet line linking to their Settings row;
 *     • "Playing" — today's content card;
 *     • four health facts (Connection, Verified, Content, Picture), each the
 *       screen's own report.
 *   Settings holds what an operator changes, in four groups: Basics, Screen,
 *   App and setup, and Support tools (closed by default), then Remove.
 *
 * ── What it will and will not claim (§15) ────────────────────────────
 *   • "Playing" is what the PLAYER said, matched against the schedule
 *     (`deriveReportedContent`), never dressed up as a capture; the
 *     thumbnail is always what you scheduled.
 *   • Delivery and resync status live in that same card. A command
 *     acknowledgement is distinct from proof of the scheduled content.
 *
 * Dashboard surface (not player/widget), so CSS gap is fine. No backdrop
 * blur anywhere — a solid scrim reads the same and costs nothing on every
 * repaint of the slide-in (mobile-perf standard).
 */

import dynamic from 'next/dynamic';
import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronDown, Loader2, Moon, RefreshCw, Trash2, X } from 'lucide-react';
import { useOverlayLock } from '@/hooks/use-overlay-lock';
import {
  useDeleteScreen, useRefreshWeb, useScreenEvents, useScreenDeviceInventory, useUpdateScreen,
} from '@/hooks/use-api';
import { useScreenDiagnostics } from '@/hooks/use-screen-diagnostics';
import { eventCopy } from '@/components/dashboard/district/screenEventCopy';
import { appConfirm } from '@/components/ui/app-dialog';
import { useLocale, useTranslations } from 'next-intl';
import {
  compactAge, contentStatusLine, contentStatusMessage, type OpsPart, deriveDeviceFacts, type DeviceFact, deriveRecovery, msOf, videoPlainLine, videoSampleIsCurrent, videoSampleIsNews, 
  type OpsRow, type VideoPlayback, type ReportedState, type SyncStatus, type VideoPlaybackGrade,
} from './screenOps';
import type { OpsMessage } from '../contentDownload';
import { ageParts } from './statusCopy';
import { LOCALE_HTML_LANG, isAppLocale } from '@/i18n/config';
import { companionHealthLine } from './companionHealth';
import { ScreenDisplayFactsSection } from '../ScreenDisplayFactsSection';
// The screen's time zone: the effective zone, where it came from, and the
// override picker — inside the "Address and time zone" row since 2026-12-11.
import { describeTimeZone, localTimeIn, timeZoneOptions } from '@/lib/time-zone-label';
import { ExpectedThumb } from './ExpectedThumb';
import { ScreenPlaybackCard } from './ScreenPlaybackCard';
import { ScreenInterruptionsSection } from '../ScreenInterruptionsSection';
import { ScreenUsbSection } from '../ScreenUsbSection';
import { ScreenDiagnosticsSection } from '../ScreenDiagnosticsSection';
import { UpdateQuarantineSection } from './UpdateQuarantineSection';
import { SettingsGroup, SettingsRow } from '../SettingsRows';
import { parseSetupTelemetry, summarizeSetup } from '../screen-setup';
import { NEED_ROW_ID, healthFacts, nextAction, updateWaitsForTap, type FactTone, type NeedKind, type UpdateTapInput } from './nextAction';
import { VerifyScreenFlow, useVerifyScreen } from './VerifyScreenFlow';

/** How long "Request sent ✓" stands before the button offers itself again. */
const SENT_CONFIRM_MS = 3000;
/** How long "Saved ✓" stands on a quick-setting control. */
const SAVED_CONFIRM_MS = 2500;

export type DrawerTab = 'overview' | 'actions' | 'history';

// 'Settings' since 2026-09-01. The KEY stays 'actions' — the row menu, the
// ?screen= deep link and every stored tab reference speak it, and renaming a
// wire format to match a label is how a deep link quietly stops landing.
const TABS: Array<{ key: DrawerTab; labelKey: string }> = [
  { key: 'overview', labelKey: 'tabOverview' },
  { key: 'actions', labelKey: 'tabSettings' },
  { key: 'history', labelKey: 'tabHistory' },
];

/** Tint for the "Last video" block — semantic, never brand. */
const VIDEO_TONE: Record<VideoPlaybackGrade, { wrap: string; ink: string }> = {
  native: { wrap: 'border-slate-200 bg-slate-50', ink: 'text-slate-800' },
  smooth: { wrap: 'border-emerald-200 bg-emerald-50/60', ink: 'text-emerald-800' },
  hitching: { wrap: 'border-amber-200 bg-amber-50/70', ink: 'text-amber-800' },
  stuttering: { wrap: 'border-rose-200 bg-rose-50/70', ink: 'text-rose-800' },
  short: { wrap: 'border-slate-200 bg-slate-50', ink: 'text-slate-600' },
};

/** Tint for the "Playing" card — semantic, never brand. */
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

const FACT_INK: Record<FactTone, string> = {
  ok: 'text-emerald-700',
  warn: 'text-amber-700',
  bad: 'text-rose-700',
  neutral: 'text-slate-600',
};

/** The header sentence's dot and ink, by the status tone. */
const SENTENCE_TONE: Record<string, { dot: string; ink: string }> = {
  ok: { dot: 'bg-emerald-500', ink: 'text-emerald-700' },
  bad: { dot: 'bg-rose-500', ink: 'text-rose-700' },
  warn: { dot: 'bg-amber-500', ink: 'text-amber-800' },
  neutral: { dot: 'bg-sky-500', ink: 'text-sky-800' },
  muted: { dot: 'bg-slate-400', ink: 'text-slate-500' },
};

/** A line made of several facts, in the reader's language; the English when it carries no pieces. */
function useOpsParts() {
  const t = useTranslations();
  const locale = useLocale();
  return (en: string | undefined, list?: OpsPart[]): string =>
    list?.length
      ? list
          .map((p) =>
            typeof p === 'string' ? p
              : 'dateMs' in p
                ? new Date(p.dateMs).toLocaleDateString(isAppLocale(locale) && locale !== 'en' ? LOCALE_HTML_LANG[locale] : 'en-US', { month: 'short', day: 'numeric', year: 'numeric' })
                : t(p.key, p.values))
          .join(' · ')
      : en ?? '';
}

/** The file's own name; the built-in video engine may report none. */
const videoName = (video: VideoPlayback, t: (key: string) => string): string =>
  video.grade === 'native' && !video.url ? t('screens.drawer.nativeVideoName') : video.name;

/**
 * The player's last web video sample. On the Overview only while it is news
 * (`videoSampleIsNews`), in its grade's colour; under Device details and
 * measurements otherwise, untinted — an old or invisible blip is history.
 */
function VideoSampleBlock({ video, tinted }: { video: VideoPlayback; tinted: boolean }) {
  const t = useTranslations();
  const parts = useOpsParts();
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
      <p className="mt-0.5 text-[10.5px] font-semibold text-slate-600 leading-snug break-words">{videoName(video, t)}</p>
      {/* Raw counters (frame callbacks, loops, drops) live under "For support". */}
      {tinted && (
        <p className="mt-0.5 text-[10.5px] font-semibold text-slate-500 leading-snug break-words">{parts(video.detail, video.detailParts)}</p>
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

/**
 * The heaviest panels in the drawer, and only ever on the Settings tab: they
 * carry the ~1.8k-line display-capability world. Loading them on demand keeps
 * them out of every operator's first paint of the Screens page (the bundle
 * ratchet reads total bytes).
 */
const ScreenSettingsSections = dynamic(
  () => import('@/components/screens/ScreenSettingsMenu').then((m) => m.ScreenSettingsSections),
  { ssr: false, loading: () => null },
);
const ScreenDeviceDetailsPanel = dynamic(
  () => import('@/components/screens/ScreenSettingsMenu').then((m) => m.ScreenDeviceDetailsPanel),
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
   * write route this drawer can reach. The ONLY write gate here, deliberately
   * (a CONTRIBUTOR used to see every button enabled and collect a 403).
   */
  canControl: boolean;
  /** Groups this screen can be moved between. */
  groups: Array<{ id: string; name: string; address?: string | null }>;
  now: number;
  initialTab?: DrawerTab;
  /**
   * Open the Overview's "Verify this screen" steps at once — the row's own
   * Verify action (2026-12-11; it used to land on a Settings "Credential"
   * section).
   */
  openVerify?: boolean;
  onClose: () => void;
  /** Re-pull the fleet payload after a write lands. */
  onChanged?: () => void;
  /** Opens the on/off schedule editor (the page owns the modal). */
  onOpenDisplaySchedule: () => void;
  /** The page owns the APK push record and the toasts; same values as before. */
  pushState: { at: number; priorVersion: string | null } | undefined;
  onPushApk: () => void;
  /** The operator cancelled this screen's push (2026-10-18, tracked pushes). */
  onPushCancelled?: () => void;
  apkPending: boolean;
  onRefreshWeb: () => void;
  refreshWebPending: boolean;
  /** This screen is frame-locked right now (server-derived). */
  syncActive?: boolean;
  /** Frame-lock status for this screen (null when it is not synced). */
  syncStatus?: SyncStatus | null;
  /** Opens the page-owned address picker for THIS screen. */
  onSetLocation?: () => void;
}

export function ScreenDetailDrawer({
  row, placeName, previewHref, canControl, groups, now,
  initialTab = 'overview', openVerify = false, onClose, onChanged, onOpenDisplaySchedule,
  pushState, onPushApk, onPushCancelled, apkPending, onRefreshWeb, refreshWebPending, syncActive, syncStatus, onSetLocation,
}: ScreenDetailDrawerProps) {
  useOverlayLock(); // mounts only while open — hides the mobile tab bar
  const { screen, status, expected, reported, video } = row;
  const groupAddress = groups.find(group => group.id === screen.screenGroupId)?.address ?? screen.screenGroup?.address;
  const locationAddress = screen.effectiveAddress ?? screen.address ?? groupAddress;
  const inheritedLocation = !screen.address && !!locationAddress;
  const t = useTranslations();
  const td = useTranslations('screens.drawer');
  const text = (en: string | undefined, m?: OpsMessage): string => (m ? t(m.key, m.values) : en ?? '');
  const parts = useOpsParts();
  const [tab, setTab] = useState<DrawerTab>(initialTab);
  const panelRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const restoreRef = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const [announcement, setAnnouncement] = useState('');

  const refreshWeb = useRefreshWeb();
  const updateScreen = useUpdateScreen();
  const deleteScreen = useDeleteScreen();
  const events = useScreenEvents(screen.id);
  // The panel's setup report: read once per drawer (5-min stale, never
  // polled) — the Overview counts the steps left, the Settings row lists them.
  const inventory = useScreenDeviceInventory(screen.id, true);
  // The screen's storage grade for the Overview's "Needs you". Admin-only
  // route (the same set as canControl); one read, polled only while a
  // diagnostics request is running (use-screen-diagnostics.ts).
  const diagnostics = useScreenDiagnostics(screen.id, canControl);

  const verify = useVerifyScreen(screen.id, { canControl, onChanged, announce: setAnnouncement });
  const [verifyOpen, setVerifyOpen] = useState(openVerify);

  const [sent, setSent] = useState(false);
  const sentTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [nameDraft, setNameDraft] = useState(screen.name ?? '');
  const [nameSaved, setNameSaved] = useState(false);
  const nameTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /**
   * Support tools and the measurements inside them start closed and fetch
   * nothing until opened: the interruption ledger and the per-file video
   * record are support material, and a closed disclosure must not cost a
   * request.
   */
  const [supportOpen, setSupportOpen] = useState(false);
  const [techOpen, setTechOpen] = useState(false);
  /** A Settings row the Overview's quiet link asked to show. */
  const [focusRow, setFocusRow] = useState<string | null>(null);

  useEffect(() => {
    setTab(initialTab);
    setTechOpen(false);
    setSupportOpen(false);
    setVerifyOpen(openVerify);
  }, [initialTab, openVerify, screen.id]);
  useEffect(() => {
    setNameDraft(screen.name ?? '');
  }, [screen.id, screen.name]);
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

  // A quiet link took the operator to a Settings row. The settings groups
  // load on demand, so look for the row for up to ~2 s, then give up — a
  // bounded wait, not a poller.
  useEffect(() => {
    if (tab !== 'actions' || !focusRow) return;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const seek = () => {
      const el = bodyRef.current?.querySelector<HTMLElement>(`#${focusRow}`);
      if (el) {
        el.scrollIntoView({ block: 'start' });
        setFocusRow(null);
        return;
      }
      if (++tries < 20) timer = setTimeout(seek, 100);
      else setFocusRow(null);
    };
    seek();
    return () => { if (timer) clearTimeout(timer); };
  }, [tab, focusRow]);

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
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])',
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
    const i = TABS.findIndex((x) => x.key === tab);
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const next = e.key === 'ArrowRight' ? (i + 1) % TABS.length : (i - 1 + TABS.length) % TABS.length;
      setTab(TABS[next].key);
      panelRef.current?.querySelector<HTMLElement>(`#screen-tab-${TABS[next].key}`)?.focus();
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
  // The companion line (companionHealth.ts), right under the version row.
  const companion = useMemo(() => companionHealthLine(screen, now), [screen, now]);
  const deviceFacts = useMemo<DeviceFact[]>(() => {
    if (!companion) return baseDeviceFacts;
    const fact: DeviceFact = {
      key: 'companion',
      label: t('screens.drawer.companion.label'),
      value: t(`screens.drawer.companion.${companion.key}`, companion.values ?? {}),
      hint: companion.hint ? t(`screens.drawer.companion.${companion.hint.key}`, companion.hint.values ?? {}) : undefined,
      tone: companion.tone,
    };
    const at = baseDeviceFacts.findIndex((f) => f.key === 'player');
    const out = [...baseDeviceFacts];
    out.splice(at >= 0 ? at + 1 : out.length, 0, fact);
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
  // confirms. After UPDATE_STUCK_MS the reported state turns 'behind'.
  const updatingNow = reported.state === 'updating'
    || (reported.state !== 'behind' && !!recovery && (recovery.state === 'sending' || recovery.state === 'accepted'));

  // ── What needs a person (nextAction.ts) ─────────────────────────────
  /**
   * Read from the RAW authState rather than the derived status: the status
   * taxonomy only surfaces 'repair-required' when nothing worse is wrong —
   * an offline or not-painting screen can need verifying too.
   */
  const needsVerify = screen.authState === 'REPAIR_REQUIRED';
  const setup = useMemo(() => parseSetupTelemetry(inventory.data?.report ?? null), [inventory.data]);
  const setupStepsLeft = setup ? summarizeSetup(setup).needed : null;
  const needs = nextAction({
    authState: screen.authState,
    storageWarning: diagnostics.data?.storage?.warning ?? null,
    updateWaitingForTap: updateWaitsForTap(screen as UpdateTapInput, now),
    setupStepsLeft,
  });
  const facts = healthFacts(row, now);
  const quarantined = screen.managerHealth?.quarantined ?? null;

  const goToRow = (kind: NeedKind) => {
    if (kind === 'verify') { setTab('overview'); setVerifyOpen(true); return; }
    if (kind === 'storage') setSupportOpen(true);
    setTab('actions');
    setFocusRow(NEED_ROW_ID[kind]);
  };

  const fireResync = () => {
    // POST /screens/:id/refresh-web — admin-only.
    if (!canControl || refreshWeb.isPending || sent) return;
    refreshWeb.mutate(
      { screenId: screen.id },
      {
        onSuccess: () => {
          setAnnouncement(td('announceResyncSent'));
          onChanged?.();
        },
        onError: (e: any) => setAnnouncement(td('announceResyncFailed', { error: e?.message || td('unknownError') })),
      },
    );
    setSent(true);
    if (sentTimer.current) clearTimeout(sentTimer.current);
    sentTimer.current = setTimeout(() => setSent(false), SENT_CONFIRM_MS);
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
          setAnnouncement(td('announceRenamed'));
          if (nameTimer.current) clearTimeout(nameTimer.current);
          nameTimer.current = setTimeout(() => setNameSaved(false), SAVED_CONFIRM_MS);
          onChanged?.();
        },
      },
    );
  };

  const moveToGroup = (groupId: string) => {
    // PUT /screens/:id (screenGroupId) — admin-only.
    if (!canControl) return;
    updateScreen.mutate(
      { id: screen.id, screenGroupId: groupId || null } as any,
      { onSuccess: () => { setAnnouncement(td('announceGroupUpdated')); onChanged?.(); } },
    );
  };

  // The per-screen time-zone override. '' = back to automatic (the server
  // stores null); PUT /screens/:id, admin-only. The manifest carries the new
  // zone to the screen on its next poll.
  const saveTimeZone = (zone: string) => {
    if (!canControl) return;
    const next = zone || null;
    if ((screen.timezone ?? null) === next) return;
    updateScreen.mutate(
      { id: screen.id, timezone: next },
      { onSuccess: () => { setAnnouncement(td('timeZoneSaved')); onChanged?.(); } },
    );
  };
  const effectiveTimeZone = screen.timeZone ?? null;
  const timeZoneSourceLine = (() => {
    switch (screen.timeZoneSource) {
      case 'screen': return td('timeZoneSourceScreen');
      case 'location': return td('timeZoneSourceLocation');
      case 'auto': return td('timeZoneSourceAuto');
      case 'device': return td('timeZoneSourceDevice');
      default: return null;
    }
  })();
  // The Basics row's one line: the address (or none), and the clock the
  // screen keeps — "using the screen's own clock" when no zone is known.
  const addressZoneLine = [
    locationAddress || td('noAddressShort'),
    effectiveTimeZone ? describeTimeZone(effectiveTimeZone, now) : td('ownClock'),
  ].join(' · ');

  const removeScreen = async () => {
    const ok = await appConfirm({
      title: td('removeTitle', { name: screen.name ?? td('thisScreen') }),
      message: td('removeMessage'),
      confirmLabel: td('removeConfirm'),
      tone: 'danger',
    });
    if (!ok) return;
    deleteScreen.mutate(screen.id, {
      onSuccess: () => { setAnnouncement(td('announceRemoved')); onChanged?.(); onClose(); },
    });
  };

  // ── The header's one status sentence ───────────────────────────────
  const issueAge = ageParts(
    status.key === 'offline' ? msOf(screen.lastPingAt)
      : status.key === 'content-behind' ? msOf(screen.pendingRefreshAt)
        : msOf(screen.lastRenderedAt),
    now,
  );
  const issueText = `${text(status.label, status.messages?.label)}${status.age
    ? ` · ${issueAge.unit === 'none' ? status.age : t('screens.age', issueAge)}` : ''}`;
  const sentence: { tone: keyof typeof SENTENCE_TONE; text: string; sleeping?: boolean } = (() => {
    if (!online) {
      if (status.needsAttention && status.key !== 'repair-required') return { tone: status.tone === 'bad' ? 'bad' : 'muted', text: issueText };
      const ago = screen.lastPingAt ? compactAge(msOf(screen.lastPingAt), now) : undefined;
      if (screen.status === 'PENDING') return { tone: 'muted', text: td('statusChecking') };
      return { tone: 'muted', text: ago ? td('statusOfflineSince', { ago }) : td('statusOffline') };
    }
    if (status.key === 'sleeping') return { tone: 'muted', text: text(status.label, status.messages?.label), sleeping: true };
    // The verify warning lives in the card that fixes it, not up here.
    if (status.needsAttention && status.key !== 'repair-required') {
      const tone = status.tone === 'bad' || status.tone === 'warn' || status.tone === 'neutral' ? status.tone : 'warn';
      return { tone, text: td('statusOnlineWith', { issue: issueText }) };
    }
    const playing = reported.state === 'confirmed' || reported.state === 'playing';
    return { tone: 'ok', text: playing ? td('statusOnlinePlaying') : td('statusOnline') };
  })();

  const needLabel = (k: NeedKind) => td(`needs.${k}Short`);
  const showNeedsCard = !!needs.primary || verify.active;
  const needsKind: NeedKind = needs.primary ?? 'verify';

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
                {screen.name || td('unnamed')}
                <span className="text-slate-400 font-bold"> · {placeName}</span>
              </h2>
              <p className="mt-1 flex items-start gap-1.5 text-[12.5px] font-bold" data-testid="screen-status-sentence" data-tone={sentence.tone}>
                {sentence.sleeping ? (
                  <Moon className="w-3.5 h-3.5 mt-0.5 text-slate-500 shrink-0" aria-hidden />
                ) : (
                  <span className={`w-2 h-2 mt-1.5 rounded-full shrink-0 ${SENTENCE_TONE[sentence.tone].dot}`} aria-hidden />
                )}
                <span className={`min-w-0 ${SENTENCE_TONE[sentence.tone].ink}`}>{sentence.text}</span>
              </p>
            </div>
            <button
              ref={closeRef}
              type="button"
              onClick={onClose}
              aria-label={td('close')}
              className="w-11 h-11 -mt-2 -mr-2 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 focus:ring-2 focus:ring-indigo-300 outline-none shrink-0"
            >
              <X className="w-4 h-4" aria-hidden />
            </button>
          </div>

          {/* Frame-lock (synced playback) — how well THIS screen holds the beat. */}
          {syncStatus && (
            <p className="mt-2">
              <span
                className={`inline-flex items-center text-[10px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-lg ${
                  syncStatus.kind === 'locked' ? (syncStatus.jittery ? 'bg-amber-50 text-amber-700' : 'bg-indigo-50 text-indigo-700')
                    : syncStatus.kind === 'diverged' ? 'bg-slate-100 text-slate-500' : 'bg-amber-50 text-amber-600'
                }`}
                title={
                  syncStatus.kind === 'locked'
                    ? (syncStatus.jittery ? td('syncJittery') : td('syncLocked', { ms: syncStatus.ms }))
                    : syncStatus.kind === 'diverged' ? td('syncDiverged') : td('syncLocking')
                }
              >
                {syncStatus.kind === 'locked' ? `${td('syncLockedChip', { ms: syncStatus.ms })}${syncStatus.jittery ? ' ⚠' : ''}` : td(syncStatus.kind === 'diverged' ? 'syncDivergedChip' : 'syncLockingChip')}
              </span>
            </p>
          )}
        </div>

        {/* ─── Tabs ────────────────────────────────────────────── */}
        <div role="tablist" aria-label={td('tabsLabel')}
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
                {td(tb.labelKey)}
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
        <div ref={bodyRef} className="flex-1 overflow-y-auto">
          {/* ── OVERVIEW ───────────────────────────────────────── */}
          {tab === 'overview' && (
            <div id="screen-panel-overview" role="tabpanel" aria-labelledby="screen-tab-overview" className="p-5 space-y-5">
              {/* Needs you — ONE button for the most urgent thing, the rest
                  one quiet line each linking to their Settings row. */}
              {showNeedsCard && (
                <section
                  className="rounded-xl border border-amber-200 bg-amber-50/60 p-3.5"
                  data-testid="needs-you-card"
                  data-need={needsKind}
                  aria-labelledby={`${titleId}-needs`}
                >
                  <p id={`${titleId}-needs`} className="text-[14px] font-black text-amber-950 leading-snug">
                    {td(`needs.${needsKind}Title`)}
                  </p>
                  <p className="mt-0.5 text-[12.5px] font-semibold text-amber-900 leading-snug">
                    {td(`needs.${needsKind}Body`, { count: setupStepsLeft ?? 0 })}
                  </p>
                  {needsKind === 'verify' && verifyOpen ? (
                    <div className="mt-3">
                      <VerifyScreenFlow state={verify} needsVerify={needsVerify} now={now} />
                    </div>
                  ) : (
                    <button
                      type="button"
                      data-testid="needs-you-button"
                      onClick={() => (needsKind === 'verify' ? setVerifyOpen(true) : goToRow(needsKind))}
                      className="mt-3 w-full flex items-center px-3.5 py-2.5 rounded-xl text-left text-[13px] font-bold text-white"
                      style={{ background: 'var(--brand-primary, #4f46e5)' }}
                    >
                      <span className="flex-1 min-w-0">
                        {td(`needs.${needsKind}Button`)}
                        <span className="block text-[11px] font-semibold text-white/80 mt-0.5">
                          {td(`needs.${needsKind}ButtonSub`)}
                        </span>
                      </span>
                    </button>
                  )}
                  {needs.others.length > 0 && (
                    <p className="mt-2.5 text-[11.5px] font-semibold text-amber-900/90 leading-snug" data-testid="needs-you-others">
                      {td('needs.othersLead')}{' '}
                      {needs.others.map((k, i) => (
                        <Fragment key={k}>
                          {i > 0 && ' · '}
                          <button
                            type="button"
                            onClick={() => goToRow(k)}
                            className="underline underline-offset-2 decoration-amber-400 hover:text-amber-950"
                          >
                            {needLabel(k)}
                          </button>
                        </Fragment>
                      ))}
                    </p>
                  )}
                </section>
              )}

              {/* Playing — ONE card (2026-09-24): what is scheduled, its
                  preview, and in one line what the player reports about it.
                  Never "on screen": the dashboard cannot see the panel. */}
              <div
                className={`rounded-xl border p-3.5 ${REPORTED_TONE[reported.state].wrap}`}
                data-reported-state={reported.state}
                data-testid="screen-content-card"
              >
                <p className="text-[10px] font-black uppercase tracking-wider text-slate-400">{td('playing')}</p>
                <div className="mt-2 flex items-start gap-3">
                  {expected.thumbnailKind !== 'none' ? (
                    <ExpectedThumb expected={expected} className="w-36 shrink-0 aspect-video" rounded="rounded-lg" />
                  ) : (
                    <div className="w-36 shrink-0 aspect-video rounded-lg bg-slate-100 flex items-center justify-center">
                      <span className="text-[10px] font-bold text-slate-400">{td('noPreview')}</span>
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px] font-bold text-slate-800 leading-snug break-words">
                      {expected.name ?? td('nothingScheduled')}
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
                        {text(contentStatusLine(reported), contentStatusMessage(reported))}
                      </p>
                    )}
                    {/* The download itself: only a FRESH one ever reaches here. */}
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
                            aria-label={text(contentStatusLine(reported), contentStatusMessage(reported))}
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
                        {reported.messages?.confirmed && ` ${text('', reported.messages.confirmed)}`}
                      </p>
                    )}
                    {(expected.viaGroup || expected.windowClosed) && (
                      <p className="mt-1 text-[10.5px] font-semibold text-slate-400 leading-snug">
                        {[
                          expected.viaGroup ? td('scheduledForGroup') : null,
                          expected.windowClosed ? td('outsideWindow') : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    )}
                    {expected.thumbnailKind === 'board' && (
                      <p className="mt-1 text-[10px] font-semibold text-slate-400 leading-snug">
                        {expected.templatePreview ? td('savedTemplatePreview') : td('boardOwnLook')}
                      </p>
                    )}
                  </div>
                </div>
                {/* Last video: on the Overview only while it is news. */}
                {videoNews && video && videoCurrent && (
                  <div className="mt-2">
                    <VideoSampleBlock video={video} tinted />
                  </div>
                )}
              </div>

              {/* Video playback verdict (video guarantee step 4); the per-file
                  measurements live under Support tools. */}
              <ScreenPlaybackCard screenId={screen.id} enabled={tab === 'overview'} part="summary" resolution={screen.resolution} />

              {/* Health — the same four facts the player is built to prove,
                  each from the screen's own report. */}
              <section aria-labelledby={`${titleId}-health`} data-testid="screen-health">
                <h3 id={`${titleId}-health`} className="text-[10px] font-black uppercase tracking-wider text-slate-400">{td('health.title')}</h3>
                <dl className="mt-2 grid grid-cols-2 gap-2">
                  {facts.map((f) => (
                    <div key={f.key} className="rounded-lg border border-slate-200 px-2.5 py-2 min-w-0" data-health-fact={f.key} data-tone={f.tone}>
                      <dt className="text-[10.5px] font-bold text-slate-400">{td(`health.${f.key}`)}</dt>
                      <dd className={`text-[12.5px] font-bold leading-snug break-words ${FACT_INK[f.tone]}`}>
                        {td(`health.value.${f.value.key}`, f.value.values ?? {})}
                      </dd>
                    </div>
                  ))}
                </dl>
                <p className="mt-1.5 text-[11px] font-semibold text-slate-400 leading-snug">{td('health.note')}</p>
              </section>
            </div>
          )}

          {/* ── SETTINGS (key `actions`) ───────────────────────── */}
          {tab === 'actions' && (
            <div id="screen-panel-actions" role="tabpanel" aria-labelledby="screen-tab-actions" className="p-5 space-y-6">
              {/* ── Basics ───────────────────────────────────────── */}
              <SettingsGroup title={td('groups.basics')} testId="settings-group-basics">
                <SettingsRow testId="basics-name" title={td('basics.name')} value={screen.name || td('unnamed')}>
                  <div className="px-3.5 pt-1">
                    <label htmlFor="v3-drawer-name" className="block text-[11px] font-bold text-slate-500 mb-1">
                      {td('screenName')}
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        id="v3-drawer-name"
                        value={nameDraft}
                        disabled={!canControl}
                        onChange={(e) => setNameDraft(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter') saveName(); }}
                        className="flex-1 min-w-0 px-3 py-2 rounded-lg border border-slate-200 text-[13px] font-semibold text-slate-800 bg-white outline-none focus:ring-2 focus:ring-indigo-300 disabled:opacity-60"
                      />
                      <button
                        type="button"
                        onClick={saveName}
                        disabled={!nameDirty || updateScreen.isPending || !canControl}
                        className="px-3.5 py-2 rounded-lg text-[12px] font-bold text-white disabled:opacity-50 min-w-[68px]"
                        style={{ background: nameSaved ? '#059669' : 'var(--brand-primary, #4f46e5)' }}
                      >
                        {updateScreen.isPending
                          ? <Loader2 className="w-3.5 h-3.5 animate-spin mx-auto" aria-label={td('saving')} />
                          : nameSaved ? td('saved') : td('save')}
                      </button>
                    </div>
                  </div>
                </SettingsRow>

                <SettingsRow
                  testId="basics-group"
                  title={td('basics.group')}
                  value={groups.find((g) => g.id === screen.screenGroupId)?.name ?? screen.screenGroup?.name ?? td('notInGroup')}
                >
                  <div className="px-3.5 pt-1">
                    <label htmlFor="v3-drawer-group" className="block mb-1 text-[11px] font-bold text-slate-500">
                      {td('basics.group')}
                    </label>
                    <select
                      id="v3-drawer-group"
                      value={screen.screenGroupId ?? ''}
                      disabled={!canControl}
                      onChange={(e) => moveToGroup(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 text-[13px] font-semibold text-slate-800 outline-none focus:ring-2 focus:ring-indigo-300 disabled:opacity-60 bg-white"
                    >
                      <option value="">{td('notInGroup')}</option>
                      {groups.map((g) => (
                        <option key={g.id} value={g.id}>{g.name}</option>
                      ))}
                    </select>
                  </div>
                </SettingsRow>

                {/* Address and time zone, merged (2026-12-11): when the zone is
                    automatic there is nothing to choose, so no picker shows
                    until someone taps the row. */}
                <SettingsRow testId="basics-address" title={td('basics.addressZone')} value={addressZoneLine}>
                  <div className="px-3.5 pt-1 space-y-3">
                    {/* Per-screen address — feeds the fleet map (screen > group > location). */}
                    {onSetLocation && (
                      <div className="flex items-center gap-2">
                        <div className="flex-1 min-w-0">
                          <p className="text-[11px] font-bold text-slate-500">{td('location')}</p>
                          <p className="text-[12.5px] font-semibold text-slate-700 truncate">
                            {locationAddress || td('noAddress')}
                          </p>
                          {inheritedLocation && <p className="text-[11px] text-slate-500">{screen.geoSource === 'tenant' ? td('fromAccountLocation') : td('fromGroupAddress')}</p>}
                        </div>
                        <button
                          type="button"
                          onClick={onSetLocation}
                          disabled={!canControl}
                          className="px-3 py-2 rounded-lg border border-slate-200 bg-white text-[12px] font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                        >
                          {screen.address ? td('changeLocation') : inheritedLocation ? td('overrideLocation') : td('setLocation')}
                        </button>
                      </div>
                    )}
                    {/* Time zone — rendered only when the API answered the
                        field; an older payload shows nothing rather than a guess. */}
                    {screen.timeZoneSource !== undefined && (
                      <div data-testid="screen-time-zone">
                        <label htmlFor="v3-drawer-timezone" className="block text-[11px] font-bold text-slate-500">
                          {td('timeZone')}
                        </label>
                        <p className="text-[12.5px] font-semibold text-slate-700 truncate" data-testid="screen-time-zone-effective">
                          {(() => {
                            if (!effectiveTimeZone) return screen.deviceTimeZone ? describeTimeZone(screen.deviceTimeZone, now) : '—';
                            const local = localTimeIn(effectiveTimeZone, now);
                            const label = describeTimeZone(effectiveTimeZone, now);
                            return local ? `${label} · ${td('timeZoneLocalTime', { time: local })}` : label;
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
                              ? td('timeZoneOptionAuto', { zone: screen.timeZoneAuto })
                              : td('timeZoneOptionAutoNone')}
                          </option>
                          {timeZoneOptions().map((zone) => (
                            <option key={zone} value={zone}>{zone}</option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                </SettingsRow>
              </SettingsGroup>

              {/* ── Screen, then App and setup ─────────────────────
                  The SAME component every per-screen setting lives in, so
                  there is one list and no second copy to drift. Quick actions
                  are off — the sticky footer offers preview and resync. */}
              <ScreenSettingsSections
                part="screen"
                screen={screen}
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
              <ScreenSettingsSections
                part="app"
                screen={screen}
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

              {/* ── Support tools — closed by default ───────────────
                  Everything for support in one group with plain names. Its
                  rows mount only once it is opened, so a closed group costs
                  no request. */}
              <details
                className="group/support"
                data-testid="screen-support-tools"
                open={supportOpen}
                onToggle={(e) => setSupportOpen((e.currentTarget as HTMLDetailsElement).open)}
              >
                <summary className="flex items-center gap-2 cursor-pointer select-none list-none [&::-webkit-details-marker]:hidden rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-indigo-300">
                  <span className="flex-1 min-w-0">
                    <span className="block text-[10px] font-black uppercase tracking-wider text-slate-400">{td('groups.support')}</span>
                    <span className="block text-[11px] font-semibold text-slate-400 leading-snug">{td('supportHint')}</span>
                  </span>
                  <ChevronDown className="w-4 h-4 text-slate-400 shrink-0 transition-transform group-open/support:rotate-180" aria-hidden />
                </summary>
                {supportOpen && (
                  <div className="mt-2 rounded-xl border border-slate-200 bg-white overflow-hidden divide-y divide-slate-100">
                    {canControl && (
                      <SettingsRow
                        id={NEED_ROW_ID.storage}
                        testId="support-check"
                        title={td('support.check')}
                        value={td('support.checkSub')}
                        defaultOpen={needs.primary === 'storage' || needs.others.includes('storage')}
                      >
                        <ScreenDiagnosticsSection screenId={screen.id} enabled canControl={canControl} part="check" />
                      </SettingsRow>
                    )}
                    {canControl && (
                      <SettingsRow testId="support-logs" title={td('support.logs')} value={td('support.logsSub')}>
                        <ScreenDiagnosticsSection screenId={screen.id} enabled canControl={canControl} part="logs" />
                      </SettingsRow>
                    )}
                    <ScreenSettingsSections
                      part="support"
                      screen={screen}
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
                    {/* Device details and measurements — the Overview's old
                        Technical details and the old Advanced → Device details,
                        in one place. */}
                    <details
                      className="group/tech"
                      data-testid="screen-technical-details"
                      open={techOpen}
                      onToggle={(e) => setTechOpen((e.currentTarget as HTMLDetailsElement).open)}
                    >
                      <summary className="flex items-center gap-3 px-3.5 py-3 min-h-[52px] cursor-pointer select-none list-none [&::-webkit-details-marker]:hidden hover:bg-slate-50 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-400">
                        <span className="flex-1 min-w-0">
                          <span className="block text-[13px] font-bold text-slate-800">{td('technicalDetails')}</span>
                          <span className="block mt-0.5 text-[11.5px] font-semibold text-slate-500 leading-snug">{td('technicalDetailsHint')}</span>
                        </span>
                        <ChevronDown className="w-4 h-4 text-slate-400 shrink-0 transition-transform group-open/tech:rotate-180" aria-hidden />
                      </summary>
                      {techOpen && (
                        <div className="px-3.5 pb-3.5 space-y-4 bg-slate-50/40">
                          {screen.pushChannel === 'stale' && (
                            <p className="text-[11.5px] font-semibold text-slate-600 leading-snug" data-testid="screen-live-link">
                              {(() => {
                                const ago = compactAge(msOf(screen.lastPushConnectedAt), now);
                                return ago ? td('liveLinkDown', { ago }) : td('liveLinkDownNoAge');
                              })()}
                            </p>
                          )}
                          {video && videoCurrent && !videoNews && <VideoSampleBlock video={video} tinted={false} />}
                          <ScreenPlaybackCard screenId={screen.id} enabled={techOpen} part="files" current={currentVideoFiles} resolution={screen.resolution} />
                          <ScreenInterruptionsSection screenId={screen.id} enabled={techOpen} part="main" />
                          {/* What this screen last did with a USB drive (its own reports). */}
                          <ScreenUsbSection screenId={screen.id} enabled={techOpen} />
                          <ScreenDisplayFactsSection screen={screen} now={now} />
                          {/* For support (collapsed): raw counters, planned events
                              and the one "we can't see the panel" note. */}
                          <details className="rounded-xl border border-slate-200 bg-white p-3.5" data-testid="screen-support-details">
                            <summary className="cursor-pointer select-none text-[12px] font-bold text-slate-600">{td('forSupport')}</summary>
                            <div className="mt-3 space-y-3">
                              {video && videoCurrent && (
                                <p className="text-[10.5px] font-semibold text-slate-600 leading-snug break-words" data-testid="screen-support-video">
                                  {videoName(video, t)} — {parts(video.detail, video.detailParts)}
                                </p>
                              )}
                              <ScreenInterruptionsSection screenId={screen.id} enabled={techOpen} part="support" />
                              <p className="text-[10.5px] font-semibold text-slate-400 leading-snug" data-testid="screen-support-disclaimer">
                                {td('supportDisclaimer')}
                              </p>
                            </div>
                          </details>
                          {/* Device — only the facts the screen reported about itself. */}
                          {deviceFacts.length > 0 && (
                            <div className="rounded-xl border border-slate-200 bg-white p-3.5" data-testid="screen-device-card">
                              <p className="text-[10px] font-black uppercase tracking-wider text-slate-400">{td('device')}</p>
                              <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5">
                                {deviceFacts.map((f) => (
                                  <Fragment key={f.key}>
                                    <dt className="text-[11px] font-semibold text-slate-400 whitespace-nowrap pt-px">{text(f.label, f.labelMsg)}</dt>
                                    <dd className="min-w-0" data-device-fact={f.key}>
                                      <p className={`text-[12px] font-semibold leading-snug break-words ${f.tone === 'warn' ? 'text-amber-800' : 'text-slate-700'}`}>
                                        {f.valueParts ? parts(f.value, f.valueParts) : text(f.value, f.valueMsg)}
                                      </p>
                                      {f.hint && (
                                        <p className={`text-[10.5px] font-semibold leading-snug ${f.tone === 'warn' ? 'text-amber-700' : 'text-slate-400'}`}>
                                          {text(f.hint, f.hintMsg)}
                                        </p>
                                      )}
                                    </dd>
                                  </Fragment>
                                ))}
                              </dl>
                            </div>
                          )}
                          {/* The rest of what the player reported: versions,
                              cache, last update, hardware, serial, fingerprint. */}
                          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                            <ScreenDeviceDetailsPanel screen={screen} />
                          </div>
                        </div>
                      )}
                    </details>
                    {/* Only when the screen reports a held-back build. */}
                    <UpdateQuarantineSection
                      screenId={screen.id}
                      managerVersion={screen.managerVersion}
                      quarantined={quarantined}
                      canControl={canControl}
                      onSent={onChanged}
                    />
                  </div>
                )}
              </details>

              <button
                type="button"
                onClick={removeScreen}
                disabled={!canControl || deleteScreen.isPending}
                className="w-full flex items-center gap-3 px-3.5 py-3 rounded-xl border border-rose-200 text-left text-[13px] font-bold text-rose-600 hover:bg-rose-50 disabled:opacity-60"
              >
                <Trash2 className="w-4 h-4 shrink-0" aria-hidden />
                <span className="flex-1 min-w-0">
                  {td('removeButton')}
                  <span className="block text-[11px] font-semibold text-rose-400 mt-0.5">{td('removeSub')}</span>
                </span>
              </button>
            </div>
          )}

          {/* ── HISTORY ────────────────────────────────────────── */}
          {tab === 'history' && (
            <div id="screen-panel-history" role="tabpanel" aria-labelledby="screen-tab-history" className="p-5">
              <SectionLabel hint={td('historyHint')}>{td('historyTitle')}</SectionLabel>
              {events.isLoading ? (
                <Loader2 className="w-4 h-4 text-slate-300 animate-spin" aria-label={td('historyLoading')} />
              ) : events.isError ? (
                // A read that failed is NOT evidence that nothing happened.
                <p className="text-[12.5px] font-semibold text-amber-700">{td('historyFailed')}</p>
              ) : events.data?.events?.length ? (
                <ul className="space-y-2.5">
                  {events.data.events.map((ev) => (
                    <li key={ev.id} className="flex items-baseline gap-2 text-[12.5px]">
                      <span
                        className="w-1.5 h-1.5 rounded-full shrink-0 translate-y-[-2px]"
                        style={{ background: 'var(--brand-primary, #4f46e5)' }}
                        aria-hidden
                      />
                      <span className="font-semibold text-slate-700 flex-1 min-w-0">{eventCopy(ev.kind, (key) => t(`fleetCommand.${key}`))}</span>
                      <span className="text-slate-400 shrink-0 text-[11.5px] font-semibold">
                        {td('agoShort', { ago: compactAge(msOf(ev.createdAt), now) ?? '' })}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-[12.5px] font-semibold text-slate-400">{td('historyEmpty')}</p>
              )}
            </div>
          )}
        </div>

        {/* ─── Sticky bottom actions ───────────────────────────── */}
        {/* §13: an offline screen must NOT be offered Resync as though it can
            land. The command still queues — that is true and useful — so the
            button says so and steps down to secondary. */}
        <div className="px-5 py-3.5 border-t border-slate-200 shrink-0 flex items-center gap-2">
          <button
            type="button"
            onClick={fireResync}
            disabled={!canControl || refreshWeb.isPending}
            className={`inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-[13px] font-bold disabled:opacity-60 ${
              online ? 'text-white' : 'border border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
            style={online ? { background: sent ? '#059669' : 'var(--brand-primary, #4f46e5)' } : undefined}
          >
            {refreshWeb.isPending
              ? <Loader2 className="w-4 h-4 animate-spin" aria-label={td('sending')} />
              : <RefreshCw className="w-4 h-4" aria-hidden />}
            {sent ? td('requestSent') : online ? td('resync') : td('queueResync')}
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
            {td('openPreview')}
          </a>}
        </div>

        {!online && (
          <p className="px-5 pb-3 -mt-1 text-[11px] font-semibold text-slate-400 leading-snug">
            {td('offlineResyncNote')}
          </p>
        )}

        <p aria-live="polite" className="sr-only">{announcement}</p>
      </div>
    </div>
  );
}

