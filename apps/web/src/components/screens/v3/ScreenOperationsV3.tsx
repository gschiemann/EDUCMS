"use client";

/**
 * ScreenOperationsV3 — the Calm Operations v3 Screens surface.
 *
 * Design contract: scratch/design/screens-menu/SCREEN-OPERATIONS-V3-DESIGN-HANDOFF.md
 * + screen-operations-v3-calm.png. Where the handoff corrects the mock, the
 * handoff wins — emergency readiness carries a LOCATION denominator, the
 * drawer says "Reported content" not "On screen", there is an "All" filter
 * chip, and every colour is a brand token rather than the mock's purple.
 *
 * "Calm at rest, unmistakable when action is required": healthy groups start
 * collapsed, one dominant status per row, and every advanced diagnostic waits
 * behind the drawer. This component draws; it never counts, grades or words —
 * all of that is `screenOps.ts`, so the strip, the chips, the table and the
 * drawer are four drawings of ONE derivation.
 *
 * Presentational + interaction only: the page owns the queries and hands the
 * payloads down, which is also what lets the verification harness render the
 * real component against staged data on a production build.
 */

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle, AlertTriangle, Building2, CheckCircle2, ChevronDown, ChevronRight, Clock, Download, Loader2, MapPin, Monitor, MoreVertical, Plus, RefreshCw, Search, Wifi, X, List as ListIcon, Map as MapIcon, Info,
  Moon,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { LOCALE_HTML_LANG, isAppLocale } from '@/i18n/config';
import type { OpsMessage } from '../contentDownload';
import { ACTION_KEYS, FILTER_KEYS } from './statusCopy';
import {
  useCreateScreenGroup, useDeleteScreenGroup, useForceApkUpdate, useRefreshWeb,
  useUpdateScreenGroup, useUploadFloorPlan,
  useAllDisplaySchedules,
} from '@/hooks/use-api';
import { AddressAutocomplete } from '@/components/ui/AddressAutocomplete';
import { useParams } from 'next/navigation';
import { appConfirm } from '@/components/ui/app-dialog';
import { useApkPushState } from '@/components/screens/ScreenSettingsMenu';
import { AnchoredMenu } from '@/components/ui/anchored-menu';
import {
  buildScreenOps, matchesFilter, matchesQuery, msOf, syncStatusFor, getOpsGroupId, UNGROUPED_ID,
  type FilterKey, type OpsGroup, type OpsPlaylist,
  type OpsRow, type OpsSchedule, type OpsScreen,
} from './screenOps';
import { ExpectedThumb } from './ExpectedThumb';
import { ScreenDetailDrawer, type DrawerTab } from './ScreenDetailDrawer';
import { AddScreensToGroupDialog } from './AddScreensToGroupDialog';
import { SelectionCheckbox, selectAllTitle } from '@/components/common/SelectionCheckbox';
import { BulkActionSheet } from './BulkScreenActions';
import { pruneTo, stateFor, toggleMany, toggleOne, type BulkKind } from './bulkSelection';
import { usePhoneWidth } from '@/lib/use-phone-width';
import { statusFilterView } from './statusFilterView';
import { Segmented } from '@/components/ui/segmented';
import { TabRow } from '@/components/ui/tab-row';
import { FilterMenu } from '@/components/ui/filter-menu';
import { PageToolbar } from '@/components/ui/page-toolbar';
import { ActionDock, SelectionToolbar, type SelectionBarProps } from '@/components/ui/selection-toolbar';
import { Power, PowerOff } from 'lucide-react';
import { registerBugReportSlot } from '@/components/bug-reporter/report-slot';
import type { BundleHistory } from '../bundleSkew';

/**
 * "Full settings" — the SAME popover the classic Screens page has always shown
 * off its gear button (LED canvas, console profile, sync trim, orientation,
 * display + power, first-boot setup, device details, APK push).
 *
 * It used to be unreachable from here: the page swapped itself for the whole
 * 3.2k-line classic surface and deep-linked into it, which is what the operator
 * hit on 2026-09-01 — *"it reverts the entire screen back to the classic
 * layout … just a fucking mess"*. Now it mounts in place, anchored to the row.
 *
 * Lazy because it drags the display-capability world with it and most sessions
 * never open it — the same reason the drawer lazy-loads its two heavy panels.
 * The classic page imports the same module, so the build keeps ONE copy.
 */

/** Fresher than this and an online row shows a wall clock, not an age (§8). */
const FRESH_CONTACT_MS = 2 * 60_000;

export type ScreensViewMode = 'list' | 'map' | 'floor';

function statusToneClasses(tone: string) {
  switch (tone) {
    case 'bad':
      return 'text-rose-700';
    case 'warn':
      return 'text-amber-700';
    case 'ok':
      return 'text-emerald-700';
    case 'neutral':
      return 'text-sky-600';
    default:
      return 'text-slate-500';
  }
}

function StatusIcon({ tone, statusKey }: { tone: string; statusKey?: string }) {
  const cls = `w-4 h-4 shrink-0 ${statusToneClasses(tone)}`;
  // A download in flight reads as one at a glance (2026-09-27).
  if (statusKey === 'downloading' || statusKey === 'showing-previous') return <Download className={cls} aria-hidden />;
  if (statusKey === 'sleeping') return <Moon className={cls} aria-hidden />;
  if (tone === 'bad') return <AlertCircle className={cls} aria-hidden />;
  if (tone === 'warn') return <AlertTriangle className={cls} aria-hidden />;
  if (tone === 'ok') return <CheckCircle2 className={cls} aria-hidden />;
  if (tone === 'neutral') return <Monitor className={cls} aria-hidden />;
  return <Clock className={cls} aria-hidden />;
}


/** Full human datetime for a tooltip. */
function fullDateTime(ms: number, dateLocale?: string) {
  return new Date(ms).toLocaleString(dateLocale, {
    month: 'short', day: 'numeric', year: 'numeric',
    hour: 'numeric', minute: '2-digit', second: '2-digit',
  });
}

/** §8 last-contact cell: wall clock while fresh, relative age once stale. */
function lastContact(
  row: OpsRow,
  now: number,
  t: (key: string, values?: Record<string, string | number>) => string,
  dateLocale?: string,
): { primary: string; secondary: string; title: string } {
  const ms = msOf(row.screen.lastPingAt);
  const online = row.screen.status === 'ONLINE';
  const secondary = online
    ? t(row.status.key === 'sleeping' ? 'screens.contentState.sleeping' : 'screensOps.contactOnline')
    : t(row.screen.status === 'PENDING' ? 'screensOps.contactChecking' : 'screensOps.contactOffline');
  if (ms == null) return { primary: t('screensOps.lastContactNever'), secondary, title: t('screensOps.lastContactNeverTitle') };
  const age = now - ms;
  if (online && age >= 0 && age < FRESH_CONTACT_MS) {
    return {
      primary: new Date(ms).toLocaleTimeString(dateLocale, { hour: 'numeric', minute: '2-digit', second: '2-digit' }),
      secondary,
      title: fullDateTime(ms, dateLocale),
    };
  }
  const sec = Math.max(0, Math.floor(age / 1000));
  const primary =
    sec < 60 ? t('screensOps.agoSeconds', { count: sec })
      : sec < 3600 ? t('screensOps.agoMinutes', { count: Math.floor(sec / 60) })
        : sec < 86400 ? t('screensOps.agoHours', { count: Math.floor(sec / 3600) })
          : t('screensOps.agoDays', { count: Math.floor(sec / 86400) });
  return { primary, secondary, title: fullDateTime(ms, dateLocale) };
}

function GroupAddress({ address }: { address?: string | null }) {
  const t = useTranslations();
  return <span className="text-[11.5px] text-slate-500 min-w-0 truncate" title={address || undefined}>{address?.trim() || t('screens.ops.noGroupAddress')}</span>;
}

export interface ScreenOperationsV3Props {
  screens: OpsScreen[];
  groups: Array<{
    id: string; name: string; address?: string | null; syncMode?: string | null;
    /**
     * 2026-09-16 — server-derived: ANY screen in this group is frame-locked by
     * the playlist it is playing. A group no longer HOLDS the setting (it can
     * hold several playlists), so this is a summary used only to offer the
     * calibration wizard, never a control.
     */
    syncActive?: boolean | null;
  }>;
  schedules: OpsSchedule[];
  playlists: OpsPlaylist[];
  deployedSha: string | null;
  /** Deployed client-bundle identity (2026-09-21) — the identity the player
   *  actually reloads on. Graded against in preference to the SHA, which
   *  moves on every commit and made a healthy fleet read "behind" forever. */
  deployedBundleId?: string | null;
  /** When each recent build was replaced (2026-12-11) — tells an update still
   *  waiting for its window (shown as nothing) from a MISSED one. */
  deployedHistory?: BundleHistory | null;
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
  /**
   * SUPER / DISTRICT / SCHOOL admin — mirrors the `@RequireRoles` set on every
   * write route this surface can reach (pair, refresh-web, screen PUT,
   * orientation, force-update, delete, and all of screen-groups CRUD).
   *
   * This is the ONLY write gate here, deliberately. There used to be a second
   * `readOnly` prop wired to `userRole === 'RESTRICTED_VIEWER'`, and most
   * controls gated on THAT — so a CONTRIBUTOR (neither admin nor viewer) saw
   * every button enabled and collected a 403 on click. No action on this
   * surface is open to CONTRIBUTOR, so there is nothing left for a
   * viewer-only gate to say.
   */
  canControl: boolean;
  controlDisabledReason?: string;
  viewMode: ScreensViewMode;
  onViewMode: (v: ScreensViewMode) => void;
  /**
   * Map view. Receives the SAME rows the list would show, so search and the
   * filter chip mean the same thing on both surfaces (§5).
   */
  renderMap?: (screens: OpsScreen[], navigation: { rows: OpsRow[]; isFiltered: boolean; onOpenScreen: (id: string) => void; onList: () => void }) => React.ReactNode;
  floorSlot?: React.ReactNode;
  scopeSlot?: React.ReactNode;
  /**
   * The device-first "Connect a screen" how-to. Opened from the (i) beside
   * Pair screen, in a dialog (2026-09-14) — Pair screen is the one prominent
   * control on the page; the instructions are a reference, not chrome.
   */
  connectSlot?: React.ReactNode;
  /** Opens the pair modal; a group id pre-selects that group (ported from classic, 2026-09-14). */
  onPairScreen: (groupId?: string) => void;
  /** Per-screen address picker (the page owns the modal). */
  onSetScreenLocation?: (screen: { id: string; name: string; address?: string | null }) => void;
  onSetGroupLocation: (group: { id: string; name: string; address?: string | null }) => void;
  onOpenDisplaySchedule: (target: { kind: 'screen' | 'group'; id: string; name: string }) => void;
  /** 2026-11-08 — opens the group's opt-in scheduled restart sheet (ScheduledRestartModal). */
  onOpenScheduledRestart?: (group: { id: string; name: string }) => void;
  onChanged: () => void;
  /** Preview URL builder — the page holds the auth token. */
  buildPreviewHref: (screen: OpsScreen) => string | null;
  /** One-shot deep link: open THIS screen's drawer (`?screen=<id>`). */
  deepLinkScreenId?: string | null;
  /** Dashboard site row: expand and scroll to this group after data arrives. */
  deepLinkGroupId?: string | null;
  /** One-shot deep link: preselect a filter chip (`?filter=attention`). */
  deepLinkFilter?: FilterKey | null;
  /** Pinned clock — tests and the design harness inject a fixed instant. */
  now?: number;
}


/**
 * Group header rows wear a soft wash of the brand colour (2026-09-14, Greg:
 * "there is no separation between one group and the other — use the branded
 * color to highlight the groups but keep it soft"). 7% over white stays quiet
 * on any brand; the hairline above is the same colour at 22%.
 */
/**
 * The group's header bar. Greg, 2026-09-16: "the top bar of each screen group
 * needs to be a slightly darker gradient than the entire background so that you
 * can see the separation easier".
 *
 * It was a FLAT 7% wash, which at a glance read as the same surface as the page
 * behind it, so the eye had only the card border to find a group boundary with.
 * Now a gradient that starts a little darker than the page and settles toward
 * the card's own white, so the bar reads as a lid on the card rather than more
 * background. Kept in brand terms (color-mix on --brand-primary) so it follows
 * whatever brand is adopted instead of pinning a grey that only suits one.
 */
const GROUP_ROW_STYLE = {
  background:
    'linear-gradient(180deg,'
    + ' color-mix(in srgb, var(--brand-primary, #4f46e5) 16%, white) 0%,'
    + ' color-mix(in srgb, var(--brand-primary, #4f46e5) 9%, white) 100%)',
  boxShadow: 'inset 0 -1px 0 color-mix(in srgb, var(--brand-primary, #4f46e5) 18%, white)',
} as const;
/**
 * Each group is its own card (2026-09-14, Greg, after the wash: "still more
 * separation between groups — I think we separate them completely"). The wash
 * above is the card's header bar; the group's screens are the card's own
 * table. `overflow-hidden` is safe here: every menu is an AnchoredMenu portal.
 */
const GROUP_CARD_CLASS = 'rounded-2xl border border-slate-200 bg-white overflow-hidden';
export function ScreenOperationsV3(props: ScreenOperationsV3Props) {
  const {
    screens, groups, schedules, playlists, deployedSha, deployedBundleId, deployedHistory,
    isLoading, isError, onRetry, canControl, controlDisabledReason, viewMode, onViewMode,
    renderMap, floorSlot, scopeSlot, connectSlot, onPairScreen, onSetScreenLocation, onSetGroupLocation, onOpenDisplaySchedule, onOpenScheduledRestart,
    onChanged, buildPreviewHref,
    deepLinkScreenId, deepLinkFilter, deepLinkGroupId,
  } = props;
  // One clock read per render. No timer is added: the page's existing 10s
  // fleet poll is what advances these ages (mobile-perf standard).
  const now = props.now ?? Date.now();
  // The states added 2026-09-27 carry catalogue references; everything else
  // is still the module's English.
  const t = useTranslations();
  // Times in the reader's language; English keeps the browser's own form.
  const locale = useLocale();
  const dateLocale = locale !== 'en' && isAppLocale(locale) ? LOCALE_HTML_LANG[locale] : undefined;
  // The ungrouped bucket's name is built in screenOps.ts (a pure module) in
  // English; translate it at display time (QA 2026-10-23).
  const groupLabel = (g: { id: string; name: string }) =>
    g.id.startsWith(UNGROUPED_ID) ? g.name.replace(/Not in a group$/, t('screensOps.notInGroup')) : g.name;
  const text = (en: string | undefined, m?: OpsMessage): string => (m ? t(m.key, m.values) : en ?? '');

  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<FilterKey>(deepLinkFilter ?? 'all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('overview');
  const [drawerVerify, setDrawerVerify] = useState(false);
  const [manualExpand, setManualExpand] = useState<Record<string, boolean>>({});
  const [rowMenu, setRowMenu] = useState<string | null>(null);
  const [groupMenu, setGroupMenu] = useState<string | null>(null);
  const [editingGroup, setEditingGroup] = useState<string | null>(null);
  const [groupDraft, setGroupDraft] = useState('');
  const [newGroupOpen, setNewGroupOpen] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [toast, setToast] = useState<string | null>(null);
  const rowRefs = useRef<Record<string, HTMLElement | null>>({});
  /** The mobile card for each row — the desktop table is `display:none` there. */
  const mobileRowRefs = useRef<Record<string, HTMLElement | null>>({});
  /** Each row's ⋮ button: the natural anchor for that row's settings popover. */
  const rowKebabRefs = useRef<Record<string, HTMLElement | null>>({});
  // Anchors for the portal menus (AnchoredMenu): the page "⋮" and each
  // group's "⋮". Rows reuse rowKebabRefs above.
  const groupKebabRefs = useRef<Record<string, HTMLElement | null>>({});
  const searchRef = useRef<HTMLInputElement>(null);
  const refreshWeb = useRefreshWeb();
  const forceApk = useForceApkUpdate();
  const { pushState, markPushed, clearPushed } = useApkPushState();
  const createGroup = useCreateScreenGroup();
  const uploadFloorPlan = useUploadFloorPlan();
  // New group form (2026-09-14, Greg: "an obvious button to add another screen
  // group and to offer adding the address and floor map as an optional input").
  const [newGroupAddress, setNewGroupAddress] = useState('');
  const [newGroupGeo, setNewGroupGeo] = useState<{ lat: number; lng: number } | null>(null);
  const [newGroupFloor, setNewGroupFloor] = useState<File | null>(null);
  const [newGroupError, setNewGroupError] = useState<string | null>(null);
  const [newGroupBusy, setNewGroupBusy] = useState(false);
  // The connect how-to (2026-09-14, Greg: "add this somewhere up top, maybe
  // just a little info circle by the Pair screen button").
  const [howToOpen, setHowToOpen] = useState(false);
  // "Add screens…" picker for a group (2026-09-14, Greg).
  const [addTo, setAddTo] = useState<{ id: string; name: string } | null>(null);
  // Bulk actions (2026-10-11, Greg: "allow me to do a select-all and push — by
  // group at least"). The selection is ids; the sheet owns the request.
  const [bulkSelected, setBulkSelected] = useState<Set<string>>(() => new Set());
  const [bulkRun, setBulkRun] = useState<{ key: number; kind: BulkKind; screenIds: string[] } | null>(null);
  const startBulk = useCallback((kind: BulkKind, screenIds: string[]) => {
    if (screenIds.length === 0) return;
    setBulkRun((prev) => ({ key: (prev?.key ?? 0) + 1, kind, screenIds }));
  }, []);
  useEffect(() => {
    if (!howToOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setHowToOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [howToOpen]);
  const resetNewGroup = () => {
    setNewGroupOpen(false); setNewGroupName(''); setNewGroupAddress(''); setNewGroupGeo(null); setNewGroupFloor(null); setNewGroupError(null);
  };
  const submitNewGroup = async () => {
    const name = newGroupName.trim();
    if (!name || newGroupBusy) return;
    // Two groups with one name read as one in every picker (drawer, playlist
    // wizard, filters) — QA 2026-10-23 ended with three "Front Lobby" groups.
    if (groups.some((g) => (g.name || '').trim().toLowerCase() === name.toLowerCase())) {
      setNewGroupError(t('screensOps.groupNameTaken', { name }));
      return;
    }
    setNewGroupBusy(true); setNewGroupError(null);
    try {
      const address = newGroupAddress.trim();
      await createGroup.mutateAsync({
        name,
        ...(address ? { address, latitude: newGroupGeo?.lat ?? null, longitude: newGroupGeo?.lng ?? null } : {}),
      });
      if (newGroupFloor) {
        try {
          await uploadFloorPlan.mutateAsync({ file: newGroupFloor, name: `${name} — floor plan`, buildingLabel: name });
        } catch (err) {
          // The group exists; only the drawing failed. Say exactly that.
          setNewGroupError(t('screensOps.groupMadeNoFloor', { name, reason: err instanceof Error ? err.message : t('screensOps.uploadFailed') }));
          setNewGroupName(''); setNewGroupAddress(''); setNewGroupGeo(null); setNewGroupFloor(null);
          onChanged();
          return;
        }
      }
      resetNewGroup();
      onChanged();
    } catch (err) {
      setNewGroupError(err instanceof Error ? err.message : t('screensOps.createGroupFailed'));
    } finally {
      setNewGroupBusy(false);
    }
  };
  const updateGroup = useUpdateScreenGroup();
  const deleteGroup = useDeleteScreenGroup();

  const { data: displaySchedules } = useAllDisplaySchedules();
  const ops = useMemo(
    () => buildScreenOps({
      screens, schedules, playlists, deployedSha, deployedBundleId, deployedHistory, displaySchedules,
      selectedScreenId: selectedId, now,
    }),
    // `now` is deliberately in the deps: a new render instant is a new
    // derivation, and every age on one paint must come from one instant.
    [screens, schedules, playlists, deployedSha, deployedBundleId, deployedHistory, displaySchedules, selectedId, now],
  );

  // ── one-shot deep links ────────────────────────────────────────
  //
  // `?screen=<id>` is the dashboard device drawer's "Full settings" link
  // (the dashboard's former DeviceDrawer, retired 2026-09-14 — the dashboard deep-links here instead). Since 2026-09-01 every
  // per-screen setting lives on this drawer's Settings tab, so that is where
  // the link lands — there is no longer a second settings surface for it to
  // mean instead.
  //
  // The group holding the row is still force-expanded: the drawer is opened by
  // row id, and leaving the row collapsed behind it would strand the operator
  // on a list that does not show the screen they just closed.
  const deepLinkApplied = useRef(false);
  useEffect(() => {
    if (deepLinkApplied.current || !deepLinkScreenId) return;
    const target = screens.find((s) => s.id === deepLinkScreenId);
    if (!target) return; // wait for data
    deepLinkApplied.current = true;
    setManualExpand((m) => ({ ...m, [getOpsGroupId(target)]: true }));
    setSelectedId(deepLinkScreenId);
    setDrawerTab('actions');
  }, [deepLinkScreenId, screens]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(t);
  }, [toast]);

  /**
   * Close any open popover on an outside pointerdown / Escape.
   *
   * ⚠️ The containment check below is LOAD-BEARING — do not "simplify" it back
   * to a bare `close` that relies on the panels' `onPointerDown` +
   * `stopPropagation` (2026-09-01: every item under the row ⋮ menu was dead).
   *
   * Why stopPropagation cannot work here: under the App Router, React 19
   * hydrates the whole document, so React's own listener sits on `document` —
   * the SAME node as this one. `stopPropagation()` only stops an event from
   * reaching FURTHER nodes; it does not stop other listeners already attached
   * to the same node (that needs `stopImmediatePropagation`). React's listener
   * is registered first at boot, so the order was: React dispatches the
   * synthetic onPointerDown → the panel calls stopPropagation → this listener
   * runs anyway → the menu unmounts → the following `click` lands on nothing.
   * Every menu item silently did nothing, and clicking the trigger to close
   * re-opened it (pointerdown closed, click re-toggled).
   *
   * Asking "did this land inside a popover?" is immune to listener ordering
   * and to which node the framework attaches to.
   */
  useEffect(() => {
    if (!rowMenu && !groupMenu) return;
    const close = (e: PointerEvent) => {
      const el = e.target as Element | null;
      // Inside an open panel: the item's own onClick owns this interaction.
      if (el?.closest?.('[data-popover-panel]')) return;
      // On a trigger: its onClick toggles, so closing here would fight it.
      if (el?.closest?.('[data-popover-trigger]')) return;
      setRowMenu(null); setGroupMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setRowMenu(null); setGroupMenu(null); }
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', onKey);
    };
  }, [rowMenu, groupMenu]);

  const normalized = query.trim().toLowerCase();
  const filtering = filter !== 'all' || normalized.length > 0;

  /** Filter + search applied to the derived groups, preserving their order. */
  const visibleGroups = useMemo(() => {
    if (!filtering) return ops.groups;
    return ops.groups
      .map((g) => ({ ...g, rows: g.rows.filter((r) => matchesFilter(r, filter) && matchesQuery(r, normalized)) }))
      .filter((g) => g.rows.length > 0);
  }, [ops.groups, filtering, filter, normalized]);

  const groupLinkApplied = useRef<string | null>(null);
  const groupLinkScroll = useRef<string | null>(null);
  useEffect(() => {
    if (!deepLinkGroupId || groupLinkApplied.current === deepLinkGroupId || isLoading || isError) return;
    if (!ops.groups.some(g => g.id === deepLinkGroupId) && !groups.some(g => g.id === deepLinkGroupId)) return;
    groupLinkApplied.current = deepLinkGroupId;
    groupLinkScroll.current = deepLinkGroupId;
    setQuery(''); setFilter('all');
    setManualExpand(m => ({ ...m, [deepLinkGroupId]: true }));
    if (viewMode !== 'list') onViewMode('list');
  }, [deepLinkGroupId, isLoading, isError, ops.groups, groups, viewMode, onViewMode]);
  useEffect(() => {
    if (!groupLinkScroll.current || viewMode !== 'list') return;
    const frame = requestAnimationFrame(() => {
      const el = Array.from(document.querySelectorAll<HTMLElement>('[data-screen-group]'))
        .find(node => node.dataset.screenGroup === groupLinkScroll.current && node.getClientRects().length > 0);
      if (!el) return;
      el.scrollIntoView({ block: 'center', behavior: 'auto' });
      el.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
      groupLinkScroll.current = null;
    });
    return () => cancelAnimationFrame(frame);
  }, [viewMode, visibleGroups, manualExpand]);

  const visibleCount = visibleGroups.reduce((n, g) => n + g.rows.length, 0);

  // ── Bulk selection ──────────────────────────────────────────────
  // Only where every action is allowed (the same admin gate as every write
  // here) and only on the list. What is checked is exactly what is sent: when
  // a filter or search hides a screen, it leaves the selection.
  const selectable = canControl && viewMode === 'list';
  const visibleIds = useMemo(() => visibleGroups.flatMap((g) => g.rows.map((r) => r.screen.id)), [visibleGroups]);
  useEffect(() => {
    setBulkSelected((prev) => (prev.size === 0 ? prev : pruneTo(prev, selectable ? visibleIds : [])));
  }, [visibleIds, selectable]);
  const selectedIds = useMemo(() => visibleIds.filter((id) => bulkSelected.has(id)), [visibleIds, bulkSelected]);
  const pageSelState = stateFor(bulkSelected, visibleIds);
  /** Every screen in a group — unfiltered — for the group menu's shortcuts. */
  const groupScreenIds = (groupId: string) => ops.groups.find((og) => og.id === groupId)?.rows.map((r) => r.screen.id) ?? [];
  const groupBox = (g: OpsGroup, compact = true, suffix = '') => {
    const ids = g.rows.map((r) => r.screen.id);
    const st = stateFor(bulkSelected, ids);
    return (
      <SelectionCheckbox
        compact={compact}
        checked={st === 'all'}
        indeterminate={st === 'some'}
        label={t('screens.bulk.selectGroup', { name: g.name })}
        title={selectAllTitle(st, t('screens.bulk.selectGroup', { name: g.name }), t('selection.clearSelection'))}
        onChange={() => setBulkSelected((prev) => toggleMany(prev, ids))}
        testId={`screens-select-group-${g.id}${suffix}`}
      />
    );
  };
  const rowBox = (s: OpsScreen, compact = true, suffix = '') => (
    <SelectionCheckbox
      compact={compact}
      checked={bulkSelected.has(s.id)}
      label={t('selection.selectItem', { name: s.name || t('screens.bulk.unnamed') })}
      onChange={() => setBulkSelected((prev) => toggleOne(prev, s.id))}
      testId={`screens-select-${s.id}${suffix}`}
    />
  );
  const selectedRow = selectedId ? ops.rows.find((r) => r.screen.id === selectedId) ?? null : null;

  const isExpanded = (g: OpsGroup) => {
    const manual = manualExpand[g.id];
    if (manual !== undefined) return manual;
    // While filtering, everything the filter kept is worth seeing.
    if (filtering) return true;
    return ops.autoExpanded.has(g.id);
  };

  const runRowAction = (row: OpsRow) => {
    const verb = row.status.action;
    if (verb === 'Resync' || verb === 'Retry') {
      // POST /screens/:id/refresh-web — admin-only.
      if (!canControl) return;
      refreshWeb.mutate(
        { screenId: row.screen.id },
        {
          onSuccess: () => {
            setToast(t('screensOps.toastUpdateSent', { name: row.screen.name ?? t('screensOps.thisScreen') }));
            onChanged();
          },
          onError: (e: any) => setToast(t('screensOps.toastUpdateFailed', { error: e?.message || t('screensOps.unknownError') })),
        },
      );
      return;
    }
    // Troubleshoot / Verify (verb id 'Re-pair') / Set up / View all open the
    // drawer — where the fix is. Verify opens the Overview's three steps
    // (2026-12-11); Set up lands on Settings.
    setSelectedId(row.screen.id);
    setDrawerTab(verb === 'Set up' ? 'actions' : 'overview');
    setDrawerVerify(verb === 'Re-pair');
  };

  const saveGroupName = (id: string) => {
    const name = groupDraft.trim();
    if (!name) { setEditingGroup(null); return; }
    updateGroup.mutate({ id, name }, { onSuccess: () => { setEditingGroup(null); onChanged(); } });
  };

  const removeGroup = async (g: { id: string; name: string; rows?: unknown[] }) => {
    const n = g.rows?.length ?? 0;
    const ok = await appConfirm({
      title: t('screensOps.deleteGroupTitle', { name: g.name }),
      message: n === 0
        ? t('screensOps.deleteGroupEmpty')
        : t('screensOps.deleteGroupBody', { count: n }),
      confirmLabel: t('screensOps.deleteGroup'),
      tone: 'danger',
    });
    if (!ok) return;
    deleteGroup.mutate(g.id, { onSuccess: () => { setToast(t('screensOps.groupDeleted')); onChanged(); } });
  };

  const brand = { background: 'var(--brand-primary, #4f46e5)' };
  const statusView = statusFilterView(ops.chips, filter);
  const isMobile = usePhoneWidth();
  /** The bulk actions as ONE list for the desktop selection bar and the phone dock. */
  const bulkBarProps: SelectionBarProps = {
    count: selectedIds.length,
    countLabel: t('screens.bulk.selectedCount', { count: selectedIds.length }),
    onClear: () => setBulkSelected(new Set()),
    ariaLabel: t('screens.bulk.barLabel'),
    testId: 'screens-bulk-bar',
    moreTestId: 'screens-bulk-more',
    moreMenuTestId: 'screens-bulk-more-menu',
    countTestId: 'screens-bulk-count',
    selectAll: visibleCount > selectedIds.length
      ? { label: t('screens.bulk.selectAllCount', { count: visibleCount }), onSelect: () => setBulkSelected(new Set(visibleIds)) }
      : null,
    actions: [
      { id: 'update', label: t('screens.bulk.update'), icon: <Download className="w-3.5 h-3.5" aria-hidden />, onSelect: () => startBulk('update', selectedIds), testId: 'screens-bulk-update' },
      { id: 'power-on', label: t('screens.bulk.powerOn'), icon: <Power className="w-3.5 h-3.5" aria-hidden />, onSelect: () => startBulk('power-on', selectedIds), testId: 'screens-bulk-power-on' },
      { id: 'power-off', label: t('screens.bulk.powerOff'), icon: <PowerOff className="w-3.5 h-3.5" aria-hidden />, onSelect: () => startBulk('power-off', selectedIds), testId: 'screens-bulk-power-off' },
      { id: 'auto-on', label: t('screens.bulk.autoOn'), overflow: true, onSelect: () => startBulk('auto-on', selectedIds) },
      { id: 'auto-off', label: t('screens.bulk.autoOff'), overflow: true, onSelect: () => startBulk('auto-off', selectedIds) },
      { id: 'auto-inherit', label: t('screens.bulk.autoInherit'), overflow: true, onSelect: () => startBulk('auto-inherit', selectedIds) },
      { id: 'resync', variant: 'primary', label: t('screens.bulk.resync'), icon: <RefreshCw className="w-3.5 h-3.5" aria-hidden />, onSelect: () => startBulk('resync', selectedIds), testId: 'screens-bulk-resync' },
    ],
  };
  const params = useParams<{ schoolId: string }>();
  const schoolSlug = params?.schoolId ?? '';

  /**
   * The group ⋮ menu, shared by groups with screens and EMPTY groups (a group
   * made with the New group button is visible from the moment it exists).
   *
   * 2026-09-16 — "Sync playback across the group" is GONE from here. Greg:
   * "if i have different playlists assigned to screens in the same group it
   * doesnt make sense saying to keep them in sync...we just need to move the
   * setting into playlist and not screen groups". The switch now lives on the
   * playlist's Screens tab. What stays is Calibrate, because calibration is a
   * measurement of PHYSICAL displays standing next to each other — a group is
   * the right scope for that — and it is offered whenever this group actually
   * has frame-locked screens, however they got that way.
   */
  const groupMenuItems = (g: { id: string; name: string; rows?: unknown[] }) => {
    const src = groups.find((x) => x.id === g.id);
    const synced = src?.syncActive === true;
    const item = 'w-full px-3.5 py-2.5 text-[12.5px] font-bold text-slate-700 hover:bg-slate-50 text-left disabled:opacity-50 disabled:cursor-not-allowed';
    return (
      <>
        <button type="button" disabled={!canControl}
          onClick={() => { setGroupMenu(null); setEditingGroup(g.id); setGroupDraft(g.name); }}
          className={item}>
          {t('screensOps.renameGroup')}
        </button>
        <button type="button" disabled={!canControl}
          onClick={() => { setGroupMenu(null); onSetGroupLocation({ id: g.id, name: g.name, address: src?.address ?? null }); }}
          className={`${item} border-t border-slate-100`}>
          {src?.address?.trim() ? t('screens.ops.editGroupAddress') : t('screens.ops.setGroupAddress')}
        </button>
        <button type="button" disabled={!canControl}
          onClick={() => { setGroupMenu(null); onPairScreen(g.id); }}
          className={`${item} border-t border-slate-100`}>
          {t('screensOps.pairHere')}
        </button>
        {groupScreenIds(g.id).length > 0 && (
          <>
            <button type="button" disabled={!canControl}
              onClick={() => { setGroupMenu(null); startBulk('resync', groupScreenIds(g.id)); }}
              className={`${item} border-t border-slate-100`} data-testid={`group-resync-${g.id}`}>
              {t('screens.bulk.resyncGroup')}
            </button>
            <button type="button" disabled={!canControl}
              onClick={() => { setGroupMenu(null); startBulk('update', groupScreenIds(g.id)); }}
              className={item} data-testid={`group-update-${g.id}`}>
              {t('screens.bulk.updateGroup')}
            </button>
          </>
        )}
        <button type="button" disabled={!canControl}
          onClick={() => { setGroupMenu(null); setAddTo({ id: g.id, name: g.name }); }}
          className={item}>
          {t('screensOps.addScreens')}
        </button>
        <button type="button"
          onClick={() => { setGroupMenu(null); onOpenDisplaySchedule({ kind: 'group', id: g.id, name: g.name }); }}
          className={`${item} border-t border-slate-100`}>
          {t('screensOps.onOffSchedule')}
        </button>
        {onOpenScheduledRestart && (
          <button type="button"
            onClick={() => { setGroupMenu(null); onOpenScheduledRestart({ id: g.id, name: g.name }); }}
            className={item} data-testid={`group-scheduled-restart-${g.id}`}>
            {t('scheduledRestart.menuItem')}
          </button>
        )}
        {synced && schoolSlug && (
          <a href={`/${schoolSlug}/screens/sync-calibrate?groupId=${g.id}`}
            title={t('screens.ops.calibrateTitle')}
            className={`block ${item} border-t border-slate-100`}>
            {t('screensOps.calibrateSync')}
          </a>
        )}
        <button type="button" disabled={!canControl}
          onClick={() => { setGroupMenu(null); void removeGroup(g); }}
          className="w-full px-3.5 py-2.5 text-[12.5px] font-bold text-rose-600 hover:bg-rose-50 text-left border-t border-slate-100 disabled:opacity-50 disabled:cursor-not-allowed">
          {t('screensOps.deleteGroup')}
        </button>
      </>
    );
  };

  // Groups with no screens yet — never in `ops.groups` (those come from rows).
  // Shown only on the unfiltered list; a search or chip narrows to screens.
  const emptyGroups = filtering ? [] : groups.filter((gr) => !ops.groups.some((og) => og.id === gr.id));

  // ═════════════════════════════════════════════════════════════
  return (
    <div className="space-y-5">
      {/* ─── Header (§5) ─────────────────────────────────────── */}
      {/* The buttons take their own line where the words leave the title no room. */}
      <div className="flex flex-col lg:flex-row lg:flex-wrap lg:items-center gap-3 lg:gap-4">
        <div className="min-w-0 lg:min-w-44 flex-1">
          <h1 className="text-2xl leading-8 font-bold tracking-tight text-slate-900">{t('screensOps.title')}</h1>
          <p className="text-sm text-slate-500 mt-0.5">{t('screensOps.subtitle')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* The view is a Segmented, not tabs (pill cleanup 2026-11-02). */}
            <Segmented
              value={viewMode}
              onChange={onViewMode}
              ariaLabel={t('screensOps.viewsAria')}
              fullWidthOnMobile
              testId="screens-view-switch"
              options={floorSlot ? [
                { value: 'list', label: t('screensOps.viewList'), icon: ListIcon },
                { value: 'map', label: t('screensOps.viewMap'), icon: MapIcon },
                { value: 'floor', label: t('screensOps.viewFloor'), icon: MapPin },
              ] as const : [
                { value: 'list', label: t('screensOps.viewList'), icon: ListIcon },
                { value: 'map', label: t('screensOps.viewMap'), icon: MapIcon },
              ] as const}
            />

          {/* 2026-09-14 (Greg): "adding a new group should not be hidden behind
              the 3 dots — an obvious button". A quiet secondary next to the one
              primary, Pair screen. */}
          <button
            type="button"
            onClick={() => { setNewGroupOpen(true); setNewGroupError(null); }}
            disabled={!canControl}
            title={!canControl ? controlDisabledReason ?? t('screensOps.roleNoGroups') : undefined}
            className="px-4 py-2.5 sm:py-2 bg-white text-slate-700 text-sm font-bold rounded-xl border border-slate-200 shadow-sm flex items-center gap-2 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Plus className="w-4 h-4" aria-hidden /> {t('screensOps.newGroup')}
          </button>

          <button
            type="button"
            onClick={() => onPairScreen()}
            disabled={!canControl}
            title={!canControl ? controlDisabledReason ?? t('screensOps.roleNoPair') : undefined}
            className="px-4 py-2.5 sm:py-2 text-white text-sm font-bold rounded-xl shadow-sm flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
            style={brand}
          >
            <Wifi className="w-4 h-4" aria-hidden /> {t('screensOps.pairScreen')}
          </button>

          {connectSlot && (
            <button
              type="button"
              onClick={() => setHowToOpen(true)}
              title={t('screensOps.howToConnect')}
              data-testid="screens-how-to-connect"
              className="min-h-[44px] px-3.5 rounded-xl border border-slate-200 bg-white inline-flex items-center justify-center gap-2 text-sm font-bold text-slate-700 shadow-sm hover:bg-slate-50"
            >
              <Info className="w-4 h-4 text-slate-500" aria-hidden />
              {/* A visible label (2026-12-04): this button is the way to the
                  player app download, and as a bare (i) nobody found it. */}
              {t('screensOps.howToConnect')}
            </button>
          )}

        </div>
      </div>

      {/* New group — inline form under the header (§5). Name is required; the
          address (with the same geocoding picker the location modal uses) and
          a floor-map image are optional, so a group can land on the map and in
          Floor plans in the same breath it is created. */}
      {newGroupOpen && (
        <form
          className="bg-white rounded-2xl border border-slate-200 p-4 grid gap-3"
          aria-label={t('screensOps.newGroup')}
          onSubmit={(e) => { e.preventDefault(); void submitNewGroup(); }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">{t('screensOps.groupName')}</span>
              <input
                autoFocus
                value={newGroupName}
                onChange={(e) => setNewGroupName(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Escape') resetNewGroup(); }}
                placeholder={t('screensOps.groupNamePlaceholder')}
                aria-label={t('screensOps.groupNameAria')}
                className="h-11 px-3.5 rounded-xl border border-slate-200 text-sm font-medium outline-none focus:ring-2 focus:ring-indigo-300"
              />
            </label>
            <label htmlFor="new-group-address" className="grid gap-1">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">{t('screensOps.address')} <span className="normal-case tracking-normal font-semibold text-slate-500">{t('screensOps.addressHint')}</span></span>
              <AddressAutocomplete
                id="new-group-address"
                value={newGroupAddress}
                onChange={(v) => { setNewGroupAddress(v); setNewGroupGeo(null); }}
                onPick={(pick) => { setNewGroupAddress(pick.displayName); setNewGroupGeo({ lat: pick.latitude, lng: pick.longitude }); }}
                placeholder={t('screensOps.addressPlaceholder')}
                ariaLabel={t('screensOps.addressAria')}
                className="h-11 pl-10 pr-3.5 rounded-xl border border-slate-200 text-sm font-medium outline-none focus:ring-2 focus:ring-indigo-300 w-full"
              />
            </label>
          </div>
          <label className="grid gap-1">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">{t('screensOps.floorMap')} <span className="normal-case tracking-normal font-semibold text-slate-500">{t('screensOps.floorMapHint')}</span></span>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              aria-label={t('screensOps.floorMapAria')}
              onChange={(e) => setNewGroupFloor(e.target.files?.[0] ?? null)}
              className="block text-sm text-slate-600 file:mr-3 file:h-9 file:px-3 file:rounded-lg file:border file:border-slate-200 file:bg-white file:text-sm file:font-bold file:text-slate-700 hover:file:bg-slate-50"
            />
          </label>
          {newGroupError && (
            <p role="alert" className="text-sm font-semibold text-rose-600">{newGroupError}</p>
          )}
          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={!newGroupName.trim() || newGroupBusy}
              className="h-11 px-4 rounded-xl text-white text-sm font-bold disabled:opacity-50 flex items-center gap-2"
              style={brand}
            >
              {newGroupBusy ? <Loader2 className="w-4 h-4 animate-spin" aria-label={t('screensOps.creating')} /> : t('screensOps.createGroup')}
            </button>
            <button type="button" onClick={resetNewGroup} className="h-11 px-3 text-sm font-bold text-slate-500 hover:text-slate-700">
              {t('screensOps.cancel')}
            </button>
          </div>
        </form>
      )}

      {/* §6 assurance strip REMOVED (2026-09-14, Greg: "the top items are all
          unactionable … don't add shit just for fun"). Every count it carried is
          either a filter chip below (which actually narrows the list) or lives
          on the Overview pills with a drill-in. */}

      {/* Floor plans owns its whole body; search has nothing to filter there. */}
      {scopeSlot}

      {viewMode === 'floor' && floorSlot}

      {viewMode !== 'floor' && (
        <>
              {/* ─── Pill cleanup (2026-11-02, owner-approved) ─────────
                  ONE toolbar: the main filter as underlined tabs (All /
                  Needs attention / Offline), search, and the secondary
                  problems behind Filter. Same single FilterKey as the chips
                  — same semantics, zero-count problems still hidden or
                  disabled unless active. While screens are selected, the
                  desktop row becomes the selection bar in place; on a
                  phone the selection lives in the bottom dock. */}
              <PageToolbar
                testId="screens-toolbar"
                compact={isMobile}
                selection={!isMobile && selectable && selectedIds.length > 0 ? <SelectionToolbar {...bulkBarProps} /> : undefined}
                tabs={
                  <TabRow
                    // A status with no tab (Content behind, Push delayed)
                    // underlines NO tab — the Filter button counts it instead.
                    value={(statusView.activeTab ?? '') as FilterKey}
                    onChange={setFilter}
                    ariaLabel={t('screensOps.filterAria')}
                    testId="screens-filter-tabs"
                    tabs={statusView.tabs.map((c) => ({ key: c.key, label: t(FILTER_KEYS[c.key]), count: c.count }))}
                  />
                }
                search={
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" aria-hidden />
                    <input
                      ref={searchRef}
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Escape' && query) { e.stopPropagation(); setQuery(''); } }}
                      placeholder={t('screensOps.searchPlaceholder')}
                      aria-label={t('screensOps.searchAria')}
                      className="w-full md:w-60 min-h-11 md:min-h-9 pl-9 pr-9 bg-white border border-slate-200 rounded-lg text-sm text-slate-800 outline-none focus:ring-2 focus:ring-indigo-300"
                    />
                    {query && (
                      <button
                        type="button"
                        onClick={() => { setQuery(''); searchRef.current?.focus(); }}
                        aria-label={t('screensOps.clearSearch')}
                        className="absolute right-0 top-1/2 -translate-y-1/2 w-11 h-11 md:w-9 md:h-9 flex items-center justify-center text-slate-400 hover:text-slate-600"
                      >
                        <X className="w-4 h-4" aria-hidden />
                      </button>
                    )}
                  </div>
                }
                filters={
                  <FilterMenu
                    testId="screens-filter-menu"
                    // Every status is here. One with a tab (Needs attention,
                    // Offline) underlines that tab when picked and is not
                    // counted on this button; one without a tab is the count.
                    activeCount={statusView.menuCount}
                    groups={[{
                      id: 'status',
                      label: t('screensOps.filterStatus'),
                      type: 'single',
                      options: statusView.menu.map((c) => ({ value: c.key, label: t(FILTER_KEYS[c.key]), count: c.count, disabled: c.disabled })),
                    }]}
                    value={{ status: filter === 'all' ? '' : filter }}
                    onChange={(_g, next) => setFilter(((next as string) || 'all') as FilterKey)}
                    onClear={() => setFilter('all')}
                  />
                }
              />
              {selectable && !isLoading && !isError && visibleCount > 0 && selectedIds.length === 0 && (
                <div className="flex items-center gap-1 -my-2 pl-1" data-testid="screens-select-heading">
                  <SelectionCheckbox
                    checked={pageSelState === 'all'}
                    indeterminate={pageSelState === 'some'}
                    label={t('screens.bulk.selectAllShown')}
                    title={selectAllTitle(pageSelState, t('screens.bulk.selectAllShown'), t('selection.clearSelection'))}
                    onChange={() => setBulkSelected((prev) => toggleMany(prev, visibleIds))}
                    testId="screens-select-all"
                  />
                  <span className="text-[12px] font-semibold text-slate-500">{t('screens.bulk.shownCount', { count: visibleCount })}</span>
                </div>
              )}
              {isMobile && selectable && <ActionDock {...bulkBarProps} />}

          {/* Map view — the same rows the list would show, as pins (§5). */}
          {viewMode === 'map' && renderMap?.(visibleGroups.flatMap((g) => g.rows.map((r) => r.screen)), { rows: visibleGroups.flatMap(g => g.rows), isFiltered: filtering, onOpenScreen: id => { setSelectedId(id); setDrawerTab('overview'); setDrawerVerify(false); }, onList: () => onViewMode('list') })}

          {/* ─── The fleet (§8) ──────────────────────────────── */}
          {viewMode === 'list' && (
          <div className={!isLoading && !isError && ops.rows.length > 0 && visibleCount > 0 ? undefined : 'bg-white rounded-2xl border border-slate-200 overflow-hidden'}>
            {isLoading ? (
              // §13 — skeleton rows preserve the table geometry; never a
              // centred spinner that throws the layout away.
              <div className="divide-y divide-slate-100" aria-busy="true" aria-label={t('screensOps.loading')}>
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="h-[76px] px-5 flex items-center gap-4">
                    <div className="w-9 h-9 rounded-lg bg-slate-100 animate-pulse" />
                    <div className="flex-1 h-4 rounded bg-slate-100 animate-pulse" />
                    <div className="w-28 h-4 rounded bg-slate-100 animate-pulse" />
                    <div className="w-20 h-8 rounded-lg bg-slate-100 animate-pulse" />
                  </div>
                ))}
              </div>
            ) : isError ? (
              <div className="py-16 text-center px-6">
                <AlertCircle className="w-8 h-8 text-rose-500 mx-auto mb-3" aria-hidden />
                <p className="text-sm font-semibold text-slate-600">
                  {t('screensOps.loadError')}
                </p>
                <button
                  type="button"
                  onClick={onRetry}
                  className="mt-4 px-4 py-2 rounded-lg text-white text-sm font-bold inline-flex items-center gap-1.5"
                  style={brand}
                >
                  <RefreshCw className="w-4 h-4" aria-hidden /> {t('screensOps.retry')}
                </button>
              </div>
            ) : ops.rows.length === 0 ? (
              <div className="py-16 text-center px-6">
                <Monitor className="w-9 h-9 text-slate-300 mx-auto mb-3" aria-hidden />
                <h2 className="text-base font-bold text-slate-800">{t('screensOps.emptyTitle')}</h2>
                <p className="mt-1 text-sm text-slate-500">
                  {t('screensOps.emptyBody')}
                </p>
                <button
                  type="button"
                  onClick={() => onPairScreen()}
                  disabled={!canControl}
                  className="mt-4 px-4 py-2.5 rounded-xl text-white text-sm font-bold inline-flex items-center gap-2 disabled:opacity-50"
                  style={brand}
                >
                  {/* Its own name, never a second "Pair screen" beside the
                      header's (QA 2026-10-23, same rule as Playlists). */}
                  <Wifi className="w-4 h-4" aria-hidden /> {t('screensOps.emptyAction')}
                </button>
              </div>
            ) : visibleCount === 0 ? (
              <div className="py-16 text-center px-6">
                <Search className="w-8 h-8 text-slate-300 mx-auto mb-3" aria-hidden />
                <h2 className="text-base font-bold text-slate-800">{t('screensOps.noMatchTitle')}</h2>
                <p className="mt-1 text-sm text-slate-500">{t('screensOps.noMatchBody')}</p>
                <button
                  type="button"
                  onClick={() => { setQuery(''); setFilter('all'); }}
                  className="mt-4 px-4 py-2 rounded-lg border border-slate-200 text-sm font-bold text-slate-600 hover:bg-slate-50"
                >
                  {t('screensOps.clearFilters')}
                </button>
              </div>
            ) : (
              <>
                {/* Desktop / tablet: one card per group, each with its own
                    semantic table (§14). 2026-09-14 (Greg), after the soft
                    brand wash: "still more separation between groups — I
                    think we separate them completely." */}
                <div className="hidden lg:block space-y-3" data-testid="screens-desktop">
                  {visibleGroups.map((g) => {
                    const expanded = isExpanded(g);
                    const contact = g.lastContactMs
                      ? new Date(g.lastContactMs).toLocaleTimeString(dateLocale, { hour: 'numeric', minute: '2-digit', second: '2-digit' })
                      : '—';
                    return (
                      <section key={g.id} data-screen-group={g.id} id={`screen-group-${g.id}`} aria-labelledby={`screen-group-${g.id}-name`} className={GROUP_CARD_CLASS}>
                        {/* ── Group bar ── */}
                        <div style={GROUP_ROW_STYLE} className="flex items-center gap-3 px-5 py-2.5">
                          <div className="flex items-center gap-2 min-w-0 flex-1">
                              {selectable && groupBox(g)}
                              <button
                                type="button"
                                aria-expanded={expanded}
                                aria-controls={`screen-group-${g.id}`}
                                onClick={() => setManualExpand((m) => ({ ...m, [g.id]: !expanded }))}
                                className="w-6 h-6 rounded flex items-center justify-center text-slate-400 hover:bg-slate-200/60 shrink-0"
                              >
                                {expanded
                                  ? <ChevronDown className="w-4 h-4" aria-hidden />
                                  : <ChevronRight className="w-4 h-4" aria-hidden />}
                                <span className="sr-only">{t(expanded ? 'screensOps.collapseGroup' : 'screensOps.expandGroup', { name: groupLabel(g) })}</span>
                              </button>
                              {editingGroup === g.id ? (
                                <input
                                  autoFocus
                                  value={groupDraft}
                                  onChange={(e) => setGroupDraft(e.target.value)}
                                  onBlur={() => saveGroupName(g.id)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') saveGroupName(g.id);
                                    if (e.key === 'Escape') setEditingGroup(null);
                                  }}
                                  aria-label={t('screensOps.renameNamed', { name: g.name })}
                                  className="px-2 py-1 rounded-lg border border-slate-300 text-[13px] font-bold text-slate-800 outline-none focus:ring-2 focus:ring-indigo-300"
                                />
                              ) : (
                                <>
                                  <Building2 className="w-4 h-4 text-slate-400 shrink-0" aria-hidden />
                                  <h3 id={`screen-group-${g.id}-name`} className="text-[13.5px] font-bold text-slate-800 truncate">{groupLabel(g)}</h3>
                                  <GroupAddress address={groups.find(group => group.id === g.id)?.address} />
                                </>
                              )}
                            </div>
                            <span className={`inline-flex items-center gap-1.5 text-[12.5px] font-semibold shrink-0 ${
                              g.attention > 0 ? 'text-rose-700' : 'text-emerald-700'
                            }`}>
                              {g.attention > 0
                                ? <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden />
                                : <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden />}
                              {g.attention > 0
                                ? t('screensOps.groupNeedsAttention', { count: g.attention })
                                : g.rows.every((r) => r.status.key === 'current')
                                  ? t('screensOps.groupAllCurrent')
                                  : t('screensOps.groupNoAction')}
                            </span>
                            <span className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-slate-500 shrink-0 tabular-nums">
                              <span className={`w-2 h-2 rounded-full ${g.online === g.rows.length ? 'bg-emerald-500' : g.online === 0 ? 'bg-slate-400' : 'bg-amber-500'}`} aria-hidden />
                              {contact}
                            </span>
                            {!g.id.startsWith(UNGROUPED_ID) ? (
                              <div className="relative inline-block shrink-0">
                                <button
                                  type="button"
                                  ref={(el) => { groupKebabRefs.current[g.id] = el; }}
                                  aria-label={t('screensOps.moreActionsFor', { name: g.name })}
                                  aria-expanded={groupMenu === g.id}
                                  data-popover-trigger
                                  onClick={(e) => { e.stopPropagation(); setGroupMenu(groupMenu === g.id ? null : g.id); }}
                                  className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:bg-slate-200/60"
                                >
                                  <MoreVertical className="w-4 h-4" aria-hidden />
                                </button>
                                <AnchoredMenu
                                  anchorRef={{ current: groupKebabRefs.current[g.id] ?? null }}
                                  open={groupMenu === g.id}
                                  width={224}
                                  ariaLabel={t('screensOps.actionsFor', { name: g.name })}
                                >
                                    {groupMenuItems({ id: g.id, name: g.name, rows: g.rows })}
                                </AnchoredMenu>
                              </div>
                            ) : (
                              <span className="w-8 shrink-0" aria-hidden />
                            )}
                        </div>

                        {/* ── Screen rows — the group's own table ── */}
                        {expanded && g.rows.length > 0 && (
                          <table className="w-full border-collapse">
                            <caption className="sr-only">
                              {t('screensOps.groupCaption', { name: groupLabel(g), count: g.rows.length })}
                            </caption>
                            <thead>
                              <tr className="border-t border-slate-100">
                                {selectable && <th scope="col" className="w-10 pl-5 pt-2.5 pb-1.5"><span className="sr-only">{t('screens.bulk.barLabel')}</span></th>}
                                <th scope="col" className={`text-left text-[10.5px] font-bold uppercase tracking-wider text-slate-500 ${selectable ? 'px-3' : 'px-5'} pt-2.5 pb-1.5 w-[26%]`}>{t('screensOps.colScreen')}</th>
                                <th scope="col" className="text-left text-[10.5px] font-bold uppercase tracking-wider text-slate-500 px-3 pt-2.5 pb-1.5 w-[24%] hidden xl:table-cell">{t('screensOps.colContent')}</th>
                                <th scope="col" className="text-left text-[10.5px] font-bold uppercase tracking-wider text-slate-500 px-3 pt-2.5 pb-1.5 w-[22%]">{t('screensOps.colStatus')}</th>
                                <th scope="col" className="text-left text-[10.5px] font-bold uppercase tracking-wider text-slate-500 px-3 pt-2.5 pb-1.5 w-[15%]">{t('screensOps.colLastContact')}</th>
                                <th scope="col" className="text-right text-[10.5px] font-bold uppercase tracking-wider text-slate-500 px-5 pt-2.5 pb-1.5 w-[13%]">{t('screensOps.colAction')}</th>
                              </tr>
                            </thead>
                            <tbody>
                        {g.rows.map((row) => {
                          const s = row.screen;
                          const selected = selectedId === s.id;
                          const lc = lastContact(row, now, t, dateLocale);
                          const actionable = row.status.action === 'Resync' || row.status.action === 'Retry';
                          return (
                            <tr
                              key={s.id}
                              ref={(el) => { rowRefs.current[s.id] = el; }}
                              onClick={() => { setSelectedId(s.id); setDrawerTab('overview'); setDrawerVerify(false); }}
                              className={`border-t border-slate-100 cursor-pointer hover:bg-slate-50/70 ${selected ? 'bg-slate-50' : ''}`}
                              style={selected ? { boxShadow: 'inset 3px 0 0 0 var(--brand-primary, #4f46e5)' } : undefined}
                            >
                              {selectable && (
                                // The box must not open the drawer: the row's own click does that.
                                <td className="pl-5 py-3.5 w-10" onClick={(e) => e.stopPropagation()}>
                                  {rowBox(s)}
                                </td>
                              )}
                              <td className={`${selectable ? 'px-3' : 'px-5'} py-3.5`}>
                                <div className="flex items-center gap-3 min-w-0">
                                  <Monitor className={`w-4 h-4 shrink-0 ${s.status === 'ONLINE' ? 'text-emerald-500' : 'text-slate-400'}`} aria-hidden />
                                  <span className="min-w-0">
                                    <button
                                      type="button"
                                      onClick={(e) => { e.stopPropagation(); setSelectedId(s.id); setDrawerTab('overview'); setDrawerVerify(false); }}
                                      className="block text-[13.5px] leading-5 font-bold text-slate-900 truncate text-left hover:underline"
                                    >
                                      {s.name || t('screensOps.unnamedScreen')}
                                    </button>
                                    <span className="block text-[11.5px] font-semibold text-slate-500 truncate">
                                      {s.hardwareModel || (s.osInfo ? s.osInfo : t('screensOps.screenFallback'))}
                                    </span>
                                  </span>
                                </div>
                              </td>
                              <td className="px-3 py-3.5 hidden xl:table-cell">
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <ExpectedThumb expected={row.expected} className="w-[72px] h-[42px] shrink-0" />
                                  <span className="min-w-0">
                                    <span className="block text-[12.5px] font-bold text-slate-700 truncate">
                                      {row.expected.name ?? t('screensOps.nothingScheduled')}
                                    </span>
                                    {row.expected.name && (
                                      <span className="block text-[11.5px] font-semibold text-slate-500 truncate">
                                        {row.expected.game
                                          ? t('screens.contentState.liveGameAssigned')
                                          : t(row.expected.viaGroup ? 'screensOps.scheduledForGroup' : 'screensOps.scheduled')}
                                      </span>
                                    )}
                                  </span>
                                </div>
                              </td>
                              <td className="px-3 py-3.5">
                                <div className="flex items-start gap-2 min-w-0">
                                  <StatusIcon tone={row.status.tone} statusKey={row.status.key} />
                                  <span className="min-w-0">
                                    <span className={`block text-[12.5px] font-bold leading-5 ${statusToneClasses(row.status.tone)}`}>
                                      {text(row.status.label, row.status.messages?.label)}{row.status.age ? ` · ${row.status.age}` : ''}
                                    </span>
                                    {row.status.evidence && (
                                      <span className="block text-[11.5px] font-semibold text-slate-500 truncate">
                                        {text(row.status.evidence, row.status.messages?.evidence)}
                                      </span>
                                    )}
                                  </span>
                                </div>
                              </td>
                              <td className="px-3 py-3.5" title={lc.title}>
                                <span className="block text-[12.5px] font-semibold text-slate-600">{lc.primary}</span>
                                <span className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-slate-500">
                                  <span className={`w-1.5 h-1.5 rounded-full ${s.status === 'ONLINE' ? 'bg-emerald-500' : 'bg-slate-400'}`} aria-hidden />
                                  {lc.secondary}
                                </span>
                              </td>
                              <td className="px-5 py-3.5 text-right">
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={(e) => { e.stopPropagation(); runRowAction(row); }}
                                    disabled={actionable && (!canControl || refreshWeb.isPending)}
                                    className={`px-3 py-1.5 rounded-lg text-[12px] font-bold whitespace-nowrap border disabled:opacity-50 ${
                                      actionable
                                        ? 'border-transparent text-white'
                                        : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                                    }`}
                                    style={actionable ? brand : undefined}
                                  >
                                    {t(ACTION_KEYS[row.status.action])}
                                  </button>
                                  <div className="relative">
                                    <button
                                      type="button"
                                      ref={(el) => { rowKebabRefs.current[s.id] = el; }}
                                      aria-label={t('screensOps.moreActionsFor', { name: s.name ?? t('screensOps.thisScreen') })}
                                      aria-expanded={rowMenu === s.id}
                                      data-popover-trigger
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setRowMenu(rowMenu === s.id ? null : s.id);
                                      }}
                                      className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:bg-slate-100"
                                    >
                                      <MoreVertical className="w-4 h-4" aria-hidden />
                                    </button>
                                    <AnchoredMenu
                                      anchorRef={{ current: rowKebabRefs.current[s.id] ?? null }}
                                      open={rowMenu === s.id}
                                      ariaLabel={t('screensOps.actionsFor', { name: s.name ?? t('screensOps.thisScreen') })}
                                    >
                                        <button type="button"
                                          onClick={(e) => { e.stopPropagation(); setRowMenu(null); setSelectedId(s.id); setDrawerTab('overview'); setDrawerVerify(false); }}
                                          className="w-full px-3.5 py-2.5 text-[12.5px] font-bold text-slate-700 hover:bg-slate-50 text-left">
                                          {t('screensOps.openDetails')}
                                        </button>
                                        <button type="button"
                                          onClick={(e) => { e.stopPropagation(); setRowMenu(null); setSelectedId(s.id); setDrawerTab('actions'); setDrawerVerify(false); }}
                                          className="w-full px-3.5 py-2.5 text-[12.5px] font-bold text-slate-700 hover:bg-slate-50 text-left border-t border-slate-100">
                                          {t('screensOps.settings')}
                                        </button>
                                        {buildPreviewHref(s) && <a
                                          href={buildPreviewHref(s) ?? undefined}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          onClick={(e) => { e.stopPropagation(); setRowMenu(null); }}
                                          className="block w-full px-3.5 py-2.5 text-[12.5px] font-bold text-slate-700 hover:bg-slate-50 text-left border-t border-slate-100"
                                        >
                                          {t('screensOps.openLivePreview')}
                                        </a>}
                                    </AnchoredMenu>
                                  </div>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                            </tbody>
                          </table>
                        )}
                      </section>
                    );
                  })}
                  {emptyGroups.map((g) => (
                    <section key={g.id} data-screen-group={g.id} id={`screen-group-${g.id}`} aria-labelledby={`screen-group-${g.id}-name`} className={GROUP_CARD_CLASS} data-testid="empty-group">
                      <div style={GROUP_ROW_STYLE} className="flex items-center gap-3 px-5 py-2.5">
                        <div className="flex items-center gap-2 min-w-0 flex-1 pl-8">
                          <Building2 className="w-4 h-4 text-slate-400 shrink-0" aria-hidden />
                          <h3 id={`screen-group-${g.id}-name`} className="text-[13.5px] font-bold text-slate-800 truncate">{groupLabel(g)}</h3>
                          <GroupAddress address={groups.find(group => group.id === g.id)?.address} />
                        </div>
                        <span className="text-[12.5px] font-semibold text-slate-500 shrink-0">{t('screensOps.noScreensYet')}</span>
                          {/* 2026-09-14 (Greg): "just hide pair and add screen under the dots". */}
                          <div className="inline-flex items-center gap-1">
                            <div className="relative inline-block">
                              <button
                                type="button"
                                ref={(el) => { groupKebabRefs.current[g.id] = el; }}
                                aria-label={t('screensOps.moreActionsFor', { name: g.name })}
                                aria-expanded={groupMenu === g.id}
                                data-popover-trigger
                                onClick={(e) => { e.stopPropagation(); setGroupMenu(groupMenu === g.id ? null : g.id); }}
                                className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:bg-slate-200/60"
                              >
                                <MoreVertical className="w-4 h-4" aria-hidden />
                              </button>
                              <AnchoredMenu anchorRef={{ current: groupKebabRefs.current[g.id] ?? null }} open={groupMenu === g.id} width={224} ariaLabel={t('screensOps.actionsFor', { name: g.name })}>
                                {groupMenuItems({ id: g.id, name: g.name, rows: [] })}
                              </AnchoredMenu>
                            </div>
                          </div>
                      </div>
                    </section>
                  ))}
                </div>

                {/* Mobile: cards, never a horizontally scrolling table (§12). */}
                <ul className="lg:hidden space-y-3">
                  {visibleGroups.map((g) => {
                    const expanded = isExpanded(g);
                    return (
                      <li key={g.id} data-screen-group={g.id} className={GROUP_CARD_CLASS}>
                        {/* The group box sits BESIDE the expand button, never inside it
                            (a checkbox inside a button is two controls in one). */}
                        <div style={GROUP_ROW_STYLE} className={`flex items-center ${selectable ? 'pl-1.5' : ''}`}>
                        {selectable && groupBox(g, false, '-m')}
                        <button
                          type="button"
                          aria-expanded={expanded}
                          onClick={() => setManualExpand((m) => ({ ...m, [g.id]: !expanded }))}
                          className={`flex-1 min-w-0 min-h-11 ${selectable ? 'pl-1 pr-4' : 'px-4'} py-3 flex items-center gap-2 text-left`}
                        >
                          {expanded ? <ChevronDown className="w-4 h-4 text-slate-400" aria-hidden /> : <ChevronRight className="w-4 h-4 text-slate-400" aria-hidden />}
                          <span className="flex-1 min-w-0"><span className="block text-[13.5px] font-bold text-slate-800 truncate">{groupLabel(g)}</span><GroupAddress address={groups.find(group => group.id === g.id)?.address} /></span>
                          <span className={`text-[11.5px] font-bold ${g.attention > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
                            {g.attention > 0 ? t('screensOps.groupNeedAction', { count: g.attention }) : t('screensOps.allGood')}
                          </span>
                        </button>
                        {/* 2026-11-08 — the group ⋮ on a phone for a group WITH screens too
                            (before, only empty groups had one, so On/off schedule and
                            Scheduled restart could not be reached on an iPhone). */}
                        <div className="relative inline-block pr-1.5">
                          <button
                            type="button"
                            ref={(el) => { groupKebabRefs.current[`m-${g.id}`] = el; }}
                            aria-label={t('screensOps.moreActionsFor', { name: g.name })}
                            aria-expanded={groupMenu === `m-${g.id}`}
                            data-popover-trigger
                            data-testid="mobile-group-kebab"
                            onClick={(e) => { e.stopPropagation(); setGroupMenu(groupMenu === `m-${g.id}` ? null : `m-${g.id}`); }}
                            className="w-11 h-11 rounded-lg flex items-center justify-center text-slate-400 hover:bg-slate-200/60"
                          >
                            <MoreVertical className="w-4 h-4" aria-hidden />
                          </button>
                          <AnchoredMenu anchorRef={{ current: groupKebabRefs.current[`m-${g.id}`] ?? null }} open={groupMenu === `m-${g.id}`} width={224} ariaLabel={t('screensOps.actionsFor', { name: g.name })}>
                            {groupMenuItems(g)}
                          </AnchoredMenu>
                        </div>
                        </div>
                        {expanded && (
                          <ul>
                            {g.rows.map((row) => {
                              const s = row.screen;
                              const lc = lastContact(row, now, t, dateLocale);
                              const actionable = row.status.action === 'Resync' || row.status.action === 'Retry';
                              return (
                                <li
                                  key={s.id}
                                  ref={(el) => { mobileRowRefs.current[s.id] = el; }}
                                  className={`border-t border-slate-100 ${selectable ? 'flex items-start' : ''}`}
                                >
                                  {selectable && <div className="pl-1.5 pt-1">{rowBox(s, false, '-m')}</div>}
                                  {/* The row is a plain container: the screen's own button opens the
                                      drawer and the action button sits BESIDE it, never inside it (a
                                      role="button" row holding a button is two controls in one, and the
                                      inner one is unreachable to a screen reader). Same split as the
                                      desktop table, where the screen name is the open action. */}
                                  <div className={`${selectable ? 'flex-1 min-w-0 pl-1 pr-4' : 'px-4'} py-3 flex items-start gap-3`}>
                                    <button
                                      type="button"
                                      data-testid="mobile-screen-open"
                                      onClick={() => { setSelectedId(s.id); setDrawerTab('overview'); setDrawerVerify(false); }}
                                      className="min-w-0 flex-1 flex items-start gap-3 text-left"
                                    >
                                      <Monitor className={`w-4 h-4 mt-0.5 shrink-0 ${s.status === 'ONLINE' ? 'text-emerald-500' : 'text-slate-400'}`} aria-hidden />
                                      <span className="block min-w-0 flex-1">
                                        <span className="block text-[14px] font-bold text-slate-900 truncate">{s.name || t('screensOps.unnamedScreen')}</span>
                                        <span className={`block mt-0.5 text-[12.5px] font-bold ${statusToneClasses(row.status.tone)}`}>
                                          {text(row.status.label, row.status.messages?.label)}{row.status.age ? ` · ${row.status.age}` : ''}
                                        </span>
                                        <span className="block mt-0.5 text-[11.5px] font-semibold text-slate-500 truncate">
                                          {row.expected.name ?? t('screensOps.nothingScheduled')} · {lc.primary}
                                        </span>
                                      </span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => runRowAction(row)}
                                      disabled={actionable && (!canControl || refreshWeb.isPending)}
                                      className={`min-h-11 px-3 rounded-lg text-[12px] font-bold border shrink-0 disabled:opacity-50 ${
                                        actionable ? 'border-transparent text-white' : 'border-slate-200 text-slate-600'
                                      }`}
                                      style={actionable ? brand : undefined}
                                    >
                                      {t(ACTION_KEYS[row.status.action])}
                                    </button>
                                  </div>
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </li>
                    );
                  })}
                  {/* Empty groups sit at the list level, one card each. (Until
                      2026-09-14 they were nested inside every EXPANDED group's
                      list — invisible while groups start collapsed.) */}
                  {emptyGroups.map((g) => (
                    <li key={g.id} style={GROUP_ROW_STYLE} className={`${GROUP_CARD_CLASS} px-4 py-3 flex items-center gap-2`} data-testid="empty-group">
                      <Building2 className="w-4 h-4 text-slate-400 shrink-0" aria-hidden />
                      <span className="flex-1 min-w-0"><span className="block text-[13.5px] font-bold text-slate-800 truncate">{groupLabel(g)}</span><GroupAddress address={groups.find(group => group.id === g.id)?.address} /></span>
                      <span className="text-[11.5px] font-semibold text-slate-500">{t('screensOps.noScreensYet')}</span>
                      <div className="relative inline-block">
                        <button
                          type="button"
                          ref={(el) => { groupKebabRefs.current[`m-${g.id}`] = el; }}
                          aria-label={t('screensOps.moreActionsFor', { name: g.name })}
                          aria-expanded={groupMenu === `m-${g.id}`}
                          data-popover-trigger
                          onClick={(e) => { e.stopPropagation(); setGroupMenu(groupMenu === `m-${g.id}` ? null : `m-${g.id}`); }}
                          className="w-11 h-11 rounded-lg flex items-center justify-center text-slate-400 hover:bg-slate-200/60"
                        >
                          <MoreVertical className="w-4 h-4" aria-hidden />
                        </button>
                        <AnchoredMenu anchorRef={{ current: groupKebabRefs.current[`m-${g.id}`] ?? null }} open={groupMenu === `m-${g.id}`} width={224} ariaLabel={t('screensOps.actionsFor', { name: g.name })}>
                          {groupMenuItems({ id: g.id, name: g.name, rows: [] })}
                        </AnchoredMenu>
                      </div>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
          )}

          {viewMode === 'list' && !isLoading && !isError && ops.rows.length > 0 && (
            <p className="text-[12px] font-semibold text-slate-500 px-1">
              {filtering
                ? t('screensOps.showingOf', { shown: visibleCount, count: ops.totals.screens })
                : t('screensOps.totalAcross', { count: ops.totals.screens, groups: ops.groups.length })}
            </p>
          )}
          {/* On a phone the floating "Report a problem" button sat on top of
              the right-aligned row actions. While this slot is mounted the
              button is drawn here, under the list, and nothing floats. Phone
              only: the desktop button sits clear of the table. */}
          {isMobile && (
            <div ref={registerBugReportSlot} data-testid="screens-report-slot" className="flex justify-center pt-2 empty:hidden" />
          )}
        </>
      )}

      {bulkRun && (
        <BulkActionSheet
          key={bulkRun.key}
          kind={bulkRun.kind}
          screenIds={bulkRun.screenIds}
          onClose={() => setBulkRun(null)}
          onRetry={(ids) => startBulk(bulkRun.kind, ids)}
          onSent={() => { setBulkSelected(new Set()); onChanged(); }}
        />
      )}

      {addTo && (
        <AddScreensToGroupDialog
          group={addTo}
          screens={screens}
          onClose={() => setAddTo(null)}
          onAdded={(n) => { setToast(t('screensOps.toastMoved', { count: n, name: addTo.name })); onChanged(); }}
        />
      )}

      {/* ─── How to connect a screen — the (i) beside Pair screen ─── */}
      {howToOpen && connectSlot && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t('screensOps.howToConnect')}
          className="fixed top-0 right-0 bottom-0 left-0 z-50 bg-black/50 flex items-start justify-center p-4 overflow-y-auto"
        >
          <button type="button" aria-label={t('screensOps.closeDialog')} onClick={() => setHowToOpen(false)} className="absolute top-0 right-0 bottom-0 left-0 cursor-default" />
          <div className="relative w-full max-w-3xl mt-6 mb-10">
            <button
              type="button"
              onClick={() => setHowToOpen(false)}
              aria-label={t('screensOps.closeDialog')}
              className="absolute -top-3 -right-3 z-10 w-9 h-9 rounded-full bg-white border border-slate-200 shadow flex items-center justify-center text-slate-500 hover:text-slate-800"
            >
              <X className="w-4 h-4" aria-hidden />
            </button>
            {connectSlot}
          </div>
        </div>
      )}

      {/* ─── Detail drawer (§10) ─────────────────────────────── */}
      {selectedRow && (
        <ScreenDetailDrawer
          row={selectedRow}
          placeName={selectedRow.screen.screenGroup?.name ?? t('screensOps.notInGroup')}
          previewHref={buildPreviewHref(selectedRow.screen)}
          canControl={canControl}
          groups={groups}
          now={now}
          initialTab={drawerTab}
          openVerify={drawerVerify}
          onClose={() => { setSelectedId(null); setDrawerVerify(false); }}
          onChanged={onChanged}
          onOpenDisplaySchedule={() =>
            onOpenDisplaySchedule({ kind: 'screen', id: selectedRow.screen.id, name: selectedRow.screen.name ?? t('screensOps.thisScreen') })}
          pushState={pushState[selectedRow.screen.id]}
          onPushCancelled={() => clearPushed(selectedRow.screen.id)}
          apkPending={forceApk.isPending}
          onPushApk={() => {
            const id = selectedRow.screen.id;
            const prior = (selectedRow.screen as any).playerVersion ?? null;
            forceApk.mutate({ screenId: id }, {
              onSuccess: () => {
                markPushed(id, prior);
                setToast(t('screensOps.toastApkSent', { name: selectedRow.screen.name ?? t('screensOps.thisScreen') }));
                onChanged();
              },
              onError: (e: any) => setToast(t('screensOps.toastPushFailed', { error: e?.message || t('screensOps.unknownError') })),
            });
          }}
          onRefreshWeb={() => {
            refreshWeb.mutate({ screenId: selectedRow.screen.id }, {
              onSuccess: () => {
                setToast(t('screensOps.toastRefreshSent', { name: selectedRow.screen.name ?? t('screensOps.thisScreen') }));
                onChanged();
              },
              onError: (e: any) => setToast(t('screensOps.toastRefreshFailed', { error: e?.message || t('screensOps.unknownError') })),
            });
          }}
          refreshWebPending={refreshWeb.isPending}
          syncActive={selectedRow.screen.syncActive === true}
          syncStatus={syncStatusFor(selectedRow.screen, screens, now)}
          onSetLocation={onSetScreenLocation
            ? () => onSetScreenLocation({ id: selectedRow.screen.id, name: selectedRow.screen.name ?? t('screensOps.thisScreen'), address: (selectedRow.screen as any).address ?? null })
            : undefined}
        />
      )}

      {/* Command outcomes are announced, not only shown (§14). */}
      <p aria-live="polite" className="sr-only">{toast ?? ''}</p>
      {toast && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[60] bg-slate-900 text-white px-5 py-3 rounded-xl shadow-2xl flex items-center gap-3 max-w-md">
          <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" aria-hidden />
          <span className="text-sm font-medium">{toast}</span>
        </div>
      )}
    </div>
  );
}
