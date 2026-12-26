"use client";

/**
 * FleetCommandCenter — the Fleet Command HQ dashboard.
 *
 * Design source: scratch/design/multi-location-dashboard/fleet-command-v1.png
 * (operator-approved, 2026-08-31). The mock is the spec — this surface is a
 * COMPOSITION OF SEPARATE CARDS on the page's slate-50 ground, not one white
 * panel with sections inside it:
 *
 *   • a header band (title · location filter · Push content)
 *   • an assurance rail of five independent truths, one card each
 *   • Needs attention · Live deployment · Fleet pulse
 *   • Locations (list or map) · Recent activity
 *
 * "Online" is one card of five, never a health synonym. All derivation lives
 * in fleetCommand.ts (pure, unit-tested); this file is presentation +
 * navigation only.
 *
 * ── ROLLBACK CONTRACT (operator condition for shipping this) ─────────
 * The classic dashboard (DistrictCommandCenter + KPI/status sections) is
 * fully preserved behind the per-user toggle in dashboard/page.tsx
 * (localStorage `venueos_hq_dashboard`). "Classic view" up top switches
 * back instantly — no deploy. Flipping the fleet-wide default back is the
 * one-line `HQ_DASHBOARD_DEFAULT` constant in dashboard/page.tsx.
 *
 * Brand-aware by construction: every tinted surface derives from
 * --brand-primary via color-mix (the BrandStyleInjector tokens), so a
 * crimson gym and a navy district each see their own dashboard. Health
 * colors stay semantic (emerald/amber/rose) — "screens down" must never
 * inherit a red brand's decoration.
 *
 * Dashboard surface (not player/widget) → CSS gap/inset are fine here. No
 * backdrop-blur anywhere (mobile standard), and no chart library: every
 * graphic on this page is hand-rolled inline SVG.
 */

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { LocationFilter } from '@/components/screens/LocationFilter';
import { ExpectedThumb } from '@/components/screens/v3/ExpectedThumb';
import { WebsitePreviewThumb } from '@/components/assets/WebsitePreviewThumb';
import type { ExpectedContent } from '@/components/screens/v3/screenOps';
import {
  AlertCircle, AlertTriangle, ArrowRight, Building2, Calendar, CheckCircle2, ChevronDown,
  ChevronUp, CloudOff, CreditCard, FileCheck2, Inbox, Info, KeyRound, ListVideo, Loader2, MapPin,
  MonitorCheck, MonitorPlay, MonitorX, MoreHorizontal, RefreshCw, Send,
  ShieldAlert, ShieldCheck, Upload, Wifi, X, Zap,
} from 'lucide-react';
import { useTenantSwitch } from '@/hooks/use-tenant-switch';
import { useDeployedBundle } from '@/hooks/use-deployed-bundle';
import { useRefreshWeb } from '@/hooks/use-api';
import type {
  FleetResponse, DistrictReadinessResponse, DistrictPendingApprovals, DeploymentRow,
  FleetPulseResponse, FleetPulsePoint,
} from '@/hooks/use-api';
import {
  buildFleetCommand, buildLocationPanel, groupInbox,
  atlasRowLines, parseCityState,
  // Shared with the phone's Fleet Command (2026-09-01) — see fleetCommand.ts.
  assuranceLabel, worstLine, locationTone, worstPath,
  type AssuranceState, type ExceptionRow, type FleetCommandScreen, type FleetT, type LocationRow,
} from './fleetCommand';
import { AnchoredMenu } from '@/components/ui/anchored-menu';
import { ProofDrawer, type ProofDrawerScreen } from './ProofDrawer';
import { timeAgo, useFleetText } from './fleetText';
import { computeUptime, type DisplayScheduleRow } from './uptime';
import { UptimeCard } from './UptimeCard';
import { addQuery } from '@/lib/add-query';
import { FleetLiveSummary } from './FleetLiveSummary';
import { LocationMapSurface, LocationMapFilters } from '@/components/screens/LocationMapSurface';
// Type-only — erased at compile time, so the dashboard bundle still reaches
// Leaflet exclusively through the ssr:false dynamic import above.
import type { LocationPin, MapPanTarget } from '@/components/screens/ScreenMap';
import { useTranslations } from 'next-intl';
import { clockTime as scheduleClock } from '@/lib/clock-time';
import { countPlaces } from './districtRollup';
import {
  ALERT_FILTER, MAP_FILTER_CHIPS, emergencyGapOf, matchesMapFilter, placeTone, summarizeMapAlerts,
  toMapAlertScreen, type MapAlertKind, type MapAlertScreen, type MapFilterKey, type MapPlace,
} from '@/components/fleet-map/mapAlerts';
import { MapPlaceFix } from '@/components/fleet-map/MapPlaceFix';
import { MAP_STATE_STYLE, useMapStateLabel } from '@/components/fleet-map/MapScreenBadge';
import { FOCUS_ZOOM, useFocusOnNonce } from '@/components/fleet-map/focus';

/** The mock's card: white on the page's slate ground, hairline, barely a shadow. */
const CARD = 'min-w-0 max-w-full bg-white rounded-2xl border border-slate-200/90 shadow-[0_1px_3px_rgba(15,23,42,0.05)]';

/** Icon-chip tint per assurance state — semantic health, never brand. */
const PILL_ICON_TONE: Record<AssuranceState, string> = {
  ok: 'bg-emerald-50 text-emerald-600',
  warn: 'bg-amber-50 text-amber-600',
  bad: 'bg-rose-50 text-rose-600',
  unknown: 'bg-slate-100 text-slate-400',
  off: 'bg-slate-100 text-slate-400',
};

const INBOX_ICON: Record<ExceptionRow['kind'], typeof CloudOff> = {
  emergency: ShieldAlert,
  'not-painting': MonitorX,
  offline: CloudOff,
  'content-behind': FileCheck2,
  'push-stale': Wifi,
  'repair-required': KeyRound,
  approvals: Inbox,
  setup: MonitorPlay,
};

const INBOX_TONE: Record<ExceptionRow['kind'], string> = {
  emergency: 'text-rose-600 bg-rose-50',
  'not-painting': 'text-rose-600 bg-rose-50',
  offline: 'text-amber-600 bg-amber-50',
  'content-behind': 'text-rose-600 bg-rose-50',
  'push-stale': 'text-amber-600 bg-amber-50',
  'repair-required': 'text-amber-600 bg-amber-50',
  approvals: 'text-slate-500 bg-slate-100',
  setup: 'text-sky-600 bg-sky-50',
};

/** The age accent in a headline carries the row's own severity. */
const INBOX_AGE_TONE: Record<ExceptionRow['kind'], string> = {
  emergency: 'text-rose-600',
  'not-painting': 'text-rose-600',
  offline: 'text-amber-600',
  'content-behind': 'text-rose-600',
  'push-stale': 'text-amber-600',
  'repair-required': 'text-amber-600',
  approvals: 'text-slate-400',
  setup: 'text-slate-400',
};

/**
 * The verb each exception offers, per the mock's action column.
 *
 * 'resync' / 'reconnect' both send THAT ONE SCREEN the reload command — the
 * push rides the screen's own content feed as well as the live channel, so it
 * reaches a screen whose push channel is dead (which is exactly why a dead
 * channel is a "Reconnect", not just an "Open").
 *
 * 'open' is for everything a reload cannot fix: an offline screen isn't
 * listening, a missing emergency playlist is a settings gap, and a wedged
 * renderer needs eyes on the screen page.
 */
type InboxVerb = 'resync' | 'reconnect' | 'open';
const INBOX_VERB: Record<ExceptionRow['kind'], InboxVerb> = {
  'content-behind': 'resync',
  'push-stale': 'reconnect',
  'not-painting': 'open',
  'repair-required': 'open',
  offline: 'open',
  emergency: 'open',
  approvals: 'open',
  setup: 'open',
};

/** A deployment older than this is history, not something to watch. */
const RECENT_DEPLOYMENT_MS = 24 * 60 * 60 * 1000;

/**
 * How long a LANDED push keeps its "acknowledged everywhere" banner before the
 * strip disappears entirely. Measured from `createdAt` because that is the
 * only timestamp the deployments payload carries — no completion stamp
 * exists, so the window closes EARLY rather than late. No standing card, and
 * never a stale "43m ago" line (2026-08-31 operator feedback).
 */
const SETTLED_BANNER_MS = 10 * 60 * 1000;

/** Schedule rows the card renders before it collapses into "+N more". */
const SCHEDULE_ROWS = 5;

/** Fewer samples than this and a 24h chart would be a drawing, not a record. */
// Two points draw an honest line; the header labels short spans as
// building-history so nobody mistakes an hour for a day (2026-08-31 —
// operator: "give me some data we have so far so I can see the UI").
const MIN_PULSE_SAMPLES = 2;
const PULSE_FULL_SPAN_MS = 20 * 60 * 60 * 1000;


/**
 * The map's ring colors, as literals. Deliberately the SAME three values
 * LOCATION_TONE_COLOR uses inside ScreenMap — the selected-location panel
 * draws its own logo ring in CSS, and a panel whose ring is a different green
 * from the pin it describes reads as a different status.
 */
const TONE_HEX: Record<'ok' | 'warn' | 'bad', string> = {
  ok: '#10b981',
  warn: '#f59e0b',
  bad: '#f43f5e',
};

/** Screen tiles the selected-location panel draws before "View all". */
const ATLAS_SCREEN_TILES = 3;

/** 1–2 letters for a location with no org logo. Never blank. */
function initialsOf(name: string): string {
  const words = name.split(/\s+/).filter(Boolean);
  const letters = words.slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('');
  return letters || '•';
}


/**
 * Atlas pin filters — the mock's floating chip row, "All" first so the map
 * never opens pre-narrowed. Each one is a real slice of the SAME LocationRow
 * the table and the ring read, so a chip can never select a set the rest of
 * the page would grade differently.
 */
// 2026-10-12 — the chips, their matcher and the summary are the SHARED map
// path (`@/components/fleet-map/mapAlerts`), the same one the Screens map a
// standard account sees uses. A location is a `MapPlace` built from its
// screens graded by `gradeMapScreen`; the LocationRow's counts come from the
// same grader, so chips, ring, table and card agree.

/** Dot colors for the grouped inbox headings — semantic, never brand. */
const GROUP_DOT: Record<'bad' | 'warn' | 'muted', string> = {
  bad: '#f43f5e',
  warn: '#f59e0b',
  muted: '#94a3b8',
};

/**
 * A stable identity for one inbox row. The index is part of it on purpose:
 * two "+N more at X" aggregates of DIFFERENT kinds at the same location share
 * every other field, and a key that collided would move the selection to the
 * wrong row. Derived the same way wherever a row is rendered or looked up.
 */
function inboxRowKey(row: ExceptionRow, i: number): string {
  return `${row.kind}:${row.screenId ?? row.tenantId}:${i}`;
}

/**
 * Is this push still "the current one"? Reads the wall clock at render on
 * purpose — the boundary has to age with the page, and the branch it gates is
 * client-only (this app never prefetches react-query on the server, so the
 * deployments payload is always absent during SSR), so there is no
 * server/client render to disagree. A push with an unparseable timestamp is
 * treated as NOT recent: fail closed rather than pin a bad record to the card.
 */
function isRecentPush(createdAt: string): boolean {
  const t = Date.parse(createdAt);
  return Number.isFinite(t) && Date.now() - t < RECENT_DEPLOYMENT_MS;
}

/** Wall-clock time of day, e.g. "9:47 AM". Client-only, same reasoning above. */
function clockTime(ts: string | number, dateLocale?: string): string {
  const t = typeof ts === 'number' ? ts : Date.parse(ts);
  if (!Number.isFinite(t)) return '';
  return new Date(t).toLocaleTimeString(dateLocale, { hour: 'numeric', minute: '2-digit' });
}

/**
 * Day-aware activity stamp (2026-08-31 operator: "this shit need dates") —
 * a bare "1:49 PM" above a "7:46 AM" silently spans days. Today keeps the
 * bare clock; yesterday and older name the day.
 */
export function activityStamp(ts: string | number, t: FleetT, now: Date = new Date(), dateLocale?: string): string {
  const at = typeof ts === 'number' ? ts : Date.parse(ts);
  if (!Number.isFinite(at)) return '';
  const d = new Date(at);
  const sameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (sameDay(d, now)) return clockTime(at, dateLocale);
  const yesterday = new Date(now.getTime() - 86_400_000);
  if (sameDay(d, yesterday)) return t('yesterdayAt', { time: clockTime(at, dateLocale) });
  return `${d.toLocaleDateString(dateLocale, { month: 'short', day: 'numeric' })} · ${clockTime(at, dateLocale)}`;
}

// ─── Small presentational atoms ──────────────────────────────────────

/** Circled-icon + text, the mock's cell language for a graded fact. */
function StatusCell({
  tone, children, title, wrap,
}: { tone: 'ok' | 'warn' | 'bad' | 'muted'; children: React.ReactNode; title?: string; /** A sentence, not a word: it may take several lines. */ wrap?: boolean }) {
  if (tone === 'muted') return <span className="text-slate-300">—</span>;
  const Icon = tone === 'ok' ? CheckCircle2 : AlertCircle;
  const cls = tone === 'ok' ? 'text-emerald-500' : tone === 'warn' ? 'text-amber-500' : 'text-rose-500';
  return (
    <span className={`inline-flex items-center gap-1.5 lg:gap-1 min-[105rem]:gap-1.5 ${wrap ? 'lg:max-w-[116px] leading-snug' : 'whitespace-nowrap'}`} title={title}>
      <Icon className={`w-4 h-4 lg:w-3.5 lg:h-3.5 min-[105rem]:w-4 min-[105rem]:h-4 shrink-0 ${cls}`} aria-hidden />
      <span className="text-slate-700 break-keep">{children}</span>
    </span>
  );
}

/**
 * Per-location online trend — the mock's tiny in-row chart. Green while every
 * screen is currently answering, red the moment one isn't; an absent series
 * renders nothing at all rather than a flat line implying "all fine".
 */
function Sparkline({ series }: { series?: Array<{ ts: number; online: number; total: number }> }) {
  const { t } = useFleetText();
  if (!series || series.length < 2) return null;
  const W = 54;
  const H = 18;
  const max = Math.max(1, ...series.map((p) => p.total));
  const pt = (p: { online: number }, i: number) => [
    (i / (series.length - 1)) * W,
    H - 1 - (p.online / max) * (H - 3),
  ];
  const line = series.map((p, i) => { const [x, y] = pt(p, i); return `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`; }).join('');
  const last = series[series.length - 1];
  const ok = last.total === 0 || last.online >= last.total;
  const stroke = ok ? '#10b981' : '#f43f5e';
  const fill = ok ? 'rgba(16,185,129,0.14)' : 'rgba(244,63,94,0.14)';
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="overflow-visible lg:w-7 min-[105rem]:w-[54px]" role="img" aria-label={ok ? t('trendOk') : t('trendBad')}>
      <path d={`${line}L${W},${H}L0,${H}Z`} fill={fill} />
      <path d={line} fill="none" stroke={stroke} strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

/** Chart aspect bounds — 3:1 at its flattest, never taller than square. */
const PULSE_MIN_RATIO = 104 / 320;
const PULSE_MAX_RATIO = 1;



/** How long "Sent ✓" stands before the button offers itself again. */
const SENT_CONFIRM_MS = 3000;

/**
 * The mock's per-row recovery verb. Sends THAT ONE SCREEN the reload command
 * (dual-path, so it reaches a screen with a dead push channel too), then holds
 * "Sent ✓" — including through the disabled window, because a control reading
 * "Sent ✓" that fires again on click is a trap.
 */
function RowPushButton({ screenId, verb }: { screenId: string; verb: 'resync' | 'reconnect' }) {
  const { t } = useFleetText();
  const refreshWeb = useRefreshWeb();
  const [sent, setSent] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const fire = () => {
    refreshWeb.mutate({ screenId });
    setSent(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setSent(false), SENT_CONFIRM_MS);
  };

  const tone = verb === 'resync'
    ? 'border-rose-200 text-rose-600 hover:bg-rose-50'
    : 'border-amber-200 text-amber-600 hover:bg-amber-50';

  return (
    <button
      type="button"
      onClick={fire}
      disabled={refreshWeb.isPending || sent}
      title={
        verb === 'resync'
          ? t('resyncHint')
          : t('reconnectHint')
      }
      className={`shrink-0 text-[12px] font-bold px-3.5 py-1.5 rounded-lg border disabled:opacity-70 ${
        sent ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : tone
      }`}
    >
      {refreshWeb.isPending
        ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-label={t('sending')} />
        : sent ? t('sent') : verb === 'resync' ? t('resync') : t('reconnect')}
    </button>
  );
}

/**
 * The Atlas inbox's primary verb — same one-screen reload command the table
 * rows send, styled as the mock's solid purple button.
 */
function InboxResyncButton({ screenId }: { screenId: string }) {
  const { t } = useFleetText();
  const refreshWeb = useRefreshWeb();
  const [sent, setSent] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const fire = () => {
    refreshWeb.mutate({ screenId });
    setSent(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setSent(false), SENT_CONFIRM_MS);
  };

  return (
    <button
      type="button"
      onClick={fire}
      // Held through the confirmation window: a control reading "Sent ✓" that
      // fires again on click is a trap.
      disabled={refreshWeb.isPending || sent}
      title={t('resyncHint')}
      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11.5px] font-bold text-white disabled:opacity-70"
      style={{ background: sent ? '#059669' : 'var(--brand-primary, #4f46e5)' }}
    >
      {refreshWeb.isPending
        ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-label={t('sending')} />
        : <RefreshCw className="w-3.5 h-3.5" aria-hidden />}
      {sent ? t('sent') : t('resync')}
    </button>
  );
}

/** One "icon · label ……… value" row in the selected-location panel. */
function PanelStat({
  Icon, label, sub, children,
}: { Icon: typeof Wifi; label: string; sub?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2.5">
      <Icon className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" aria-hidden />
      <dt className="min-w-0 flex-1">
        <span className="block text-[12.5px] font-semibold text-slate-600 truncate">{label}</span>
        {sub && <span className="block text-[11px] font-semibold text-slate-400 truncate">{sub}</span>}
      </dt>
      <dd className="text-[12.5px] font-black text-slate-900 text-right shrink-0 whitespace-nowrap">{children}</dd>
    </div>
  );
}

/** One grouped schedule row, already shaped by the page. */
export interface FleetScheduleRow {
  key: string;
  /** Playlist (or schedule) name. */
  name: string;
  /** "Lobby · Front desk · +2 more" — already collapsed by the page. */
  deviceLine: string;
  deviceCount: number;
  timeStart: string;
  timeEnd: string;
  isActive: boolean;
  /** First image in the playlist (or a board's poster), or null. An IMAGE
   *  address only: a website's address or a video file is not something an
   *  <img> can draw, and arrives in `preview` instead. */
  previewUrl: string | null;
  preview?: Pick<ExpectedContent, 'name' | 'thumbnailUrl' | 'thumbnailKind' | 'thumbnailTint' | 'posterUrl' | 'templatePreview' | 'thumbnailFrames'>;
  /** Majority orientation of the target screens — shapes the preview tile. */
  portrait: boolean;
  /** The playlist behind the row — the row opens its editor (2026-09-14). */
  playlistId?: string | null;
}

export function FleetCommandCenter({
  fleet,
  readiness,
  approvals,
  deployments,
  pulse,
    displaySchedules,
  activity,
  schedule,
  scheduleTotals,
  orgName,
  logoUrl,
}: {
  fleet: FleetResponse;
  readiness?: DistrictReadinessResponse | null;
  approvals?: DistrictPendingApprovals | null;
  /** Recent "Push content" actions. Absent → no deployment banner. */
  deployments?: { deployments: DeploymentRow[] } | null;
  /** Recorded fleet history for the pulse chart + row sparklines. */
  pulse?: FleetPulseResponse | null;
  /** The tenant's display (on/off) schedules — scheduled sleep is excluded from on-time. */
  displaySchedules?: DisplayScheduleRow[] | null;
  /** Recent audit lines, already shaped by the page. */
  activity?: Array<{ title: string; detail?: string; at: string }> | null;
  /** Today's grouped schedule rows (the page owns the grouping). */
  schedule?: FleetScheduleRow[] | null;
  /** Counts for the schedule card's header line. */
  scheduleTotals?: { playing: number; total: number } | null;
  orgName?: string | null;
  /** Org logo for the atlas pins. Absent → initials on a brand-tinted disc. */
  logoUrl?: string | null;
}) {
  const { switchToTenant, switchingId } = useTenantSwitch();
  const { t, dateLocale, placeNouns } = useFleetText();
  const router = useRouter();
  // ── Network Atlas — the locations section's second view. ────────────
  // The map is a VIEW of this section, not a second module: FleetRollup no
  // longer renders under Fleet Command (classic keeps it), so locations
  // exist exactly once on the page in either mode.
  const [view, setView] = useState<'list' | 'map'>('list');
  const locationsRef = useRef<HTMLDivElement>(null);

  // ── Location scope (the mock's "All locations" control) ─────────────
  // Scoping happens by PRE-FILTERING the derivation's inputs, never by
  // filtering its output: the derivation stays pure and every number on the
  // page — pills, inbox, table, map — is then computed over the same subset.
  const [scopeIds, setScopeIds] = useState<string[]>([]);
  const scoped = useMemo(() => {
    if (scopeIds.length === 0) return { fleet, readiness: readiness ?? null, approvals: approvals ?? null };
    return {
      fleet: {
        ...fleet,
        locations: fleet.locations.filter((l) => scopeIds.includes(l.id)),
        screens: fleet.screens.filter((s) => scopeIds.includes(s.sourceTenant?.id ?? '')),
      },
      readiness: readiness
        ? { ...readiness, schools: readiness.schools.filter((s) => scopeIds.includes(s.tenantId)) }
        : null,
      approvals: approvals
        ? { ...approvals, byTenant: (approvals.byTenant ?? []).filter((a) => scopeIds.includes(a.tenantId)) }
        : null,
    };
  }, [fleet, readiness, approvals, scopeIds]);

  // ── Header actions (design-mock parity) ─────────────────────────────
  // "Push content" goes to the PUBLISH FLOW (2026-08-31 operator: "push
  // content should take u to a playlist wizard"). It used to arm a
  // fleet-wide reload — a blast-radius action wearing the primary button's
  // costume. The publish flow mints a tracked deployment, which is what the
  // banner above the cards then follows. A fleet-wide reload is still one
  // click away per screen (inbox Resync) and on the Screens page.
  // 2026-09-22 — the "Check all screens" button that used to sit beside
  // Push content is GONE (Greg: "i clicked check all screens and it did
  // nothing no feedback nada... do we really need that on the main
  // dashboard?"). It re-fetched the five reads this surface is built from —
  // reads that already re-check themselves (useFleet polls every 30 s while
  // the page is open; the rest refresh on return) — so its only visible
  // effect was a 300 ms spinner and the same numbers. A manual "refresh"
  // control on a self-healing surface is a Resync-class ask; the page keeps
  // itself current, and there is nothing for the operator to press.

  // Deployed page bundle — same fail-closed read the Screens page uses: a null
  // identity grades content 'unknown' (gray card), never a false accusation.
  //
  // 2026-09-21: `bundleId` rides alongside the SHA and is what screens are
  // graded on when both sides report one. Grading on the SHA is what made
  // "App current 5/18" appear on a completely healthy fleet after any commit
  // that could not change a downloaded byte.
  const deployed = useDeployedBundle();
  const deployedSha = deployed.sha;
  const deployedBundleId = deployed.bundleId;

  // ONE clock read per payload: the location counts, the map's per-screen
  // grades and the summary are all measured against this instant, so a
  // "syncing" screen cannot be syncing in one and behind in another.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- re-read when the data changes, never on a timer
  const gradedAt = useMemo(() => Date.now(), [scoped, deployedSha, deployedBundleId]);

  const fc = useMemo(
    () =>
      buildFleetCommand({
        screens: scoped.fleet.screens as any,
        deployedSha,
        deployedBundleId,
        history: deployed.history,
        now: gradedAt,
        t,
        rollupInput: {
          locations: scoped.fleet.locations,
          rootId: fleet.root?.id ?? null,
          screens: scoped.fleet.screens as any,
          readiness: scoped.readiness,
          approvals: scoped.approvals,
        },
      }),
    [scoped, fleet.root?.id, deployedSha, deployedBundleId, deployed.history, gradedAt, t],
  );

  const { one: nounOne, many: nounMany } = placeNouns((fleet.root as { vertical?: string | null } | null)?.vertical);
  const n = (count: number) => (count === 1 ? nounOne : nounMany);

  const enter = (row: { tenantId: string; slug: string }, path: string) => {
    if (fleet.locations.length > 1 && path.split('?')[0] === 'screens') {
      const params = new URLSearchParams(path.split('?')[1] ?? '');
      params.set('scope', 'company');
      params.set('location', row.tenantId);
      router.push(`/${fleet.root?.slug ?? ''}/screens?${params}`);
      return;
    }
    return switchToTenant({ id: row.tenantId, slug: row.slug }, `/${row.slug}/${path}`);
  };

  /**
   * SINGLE-LOCATION MODE (2026-08-31 — operator: "the dashboard for a child
   * location should look the same new look as the top level just be only
   * that locations info"). One location in the payload → the surface keeps
   * its pills, deployment banner, inbox, schedule, pulse and activity, and
   * drops the multi-location chrome: the location filter, and the whole
   * Locations table / Atlas section (a one-row table and a one-pin map say
   * nothing the cards above don't). Everything else derives identically.
   */
  const singleLocation = fleet.locations.length <= 1;

  /** The playlists index — where "Manage" and "+N more" land. */
  const playlistsHref = `/${fleet.root?.slug ?? ''}/playlists`;
  /** This location's screens page — single-location "view all" target. */
  const screensHref = `/${fleet.root?.slug ?? ''}/screens${singleLocation ? '' : `?scope=company${scopeIds.length === 0 ? '' : scopeIds.map((id) => `&location=${encodeURIComponent(id)}`).join('')}`}`;
  const screenFilterHref = (filter: string) => addQuery(screensHref, `filter=${filter}`);
  /**
   * "Push content" opens the CREATE WIZARD, not the index (2026-08-31
   * operator: "clicking push content should take you to play list and launch
   * the wizard"). `?newPlaylist=1` is the param the playlists page already
   * parses on mount to open <PlaylistCreateWizard> — the same handoff the
   * Assets page uses — and it strips itself from the URL once consumed, so a
   * back-navigation doesn't reopen the wizard.
   */
  const newPlaylistHref = `${playlistsHref}?newPlaylist=1`;

  const visible = fc.locations as LocationRow[];
  /** Every "N schools" on this page. 0 when only the organization's own row is in scope. */
  const placeCount = countPlaces(fc.locations);

  // ── Atlas pin filter (Network Atlas mock parity) ──────────────────
  // The chips float over the map. Each is a slice of the SAME MapPlace the
  // ring, the card and the summary read (`matchesMapFilter`, shared with the
  // Screens map), so a chip can never select a set the page grades otherwise.
  const tMap = useTranslations('fleetMap');
  const mapStateLabel = useMapStateLabel();
  const [atlasFilter, setAtlasFilter] = useState<MapFilterKey>('all');
  const atlasFilters = useMemo(
    () => MAP_FILTER_CHIPS.map((f) => ({
      key: f.key,
      label: tMap(`filters.${f.key}`),
      dot: f.dot,
      Icon: f.shield ? ShieldAlert : undefined,
    })),
    [tMap],
  );
  /** Every screen in scope, graded ONCE by `gradeMapScreen`. */
  const mapScreenById = useMemo(() => {
    const m = new Map<string, MapAlertScreen>();
    for (const s of scoped.fleet.screens) {
      m.set(s.id, toMapAlertScreen(s as unknown as FleetCommandScreen, deployedSha, deployedBundleId, gradedAt, deployed.history));
    }
    return m;
  }, [scoped.fleet.screens, deployedSha, deployedBundleId, deployed.history, gradedAt]);
  /** Screens that need someone — offline, no picture, update not confirmed. */
  const attentionCount = useMemo(() => {
    let n = 0;
    for (const s of mapScreenById.values()) {
      if (s.grade.state === 'offline' || s.grade.state === 'no-picture' || s.grade.state === 'behind') n += 1;
    }
    return n;
  }, [mapScreenById]);

  // ── Selected location (Network Atlas mock parity) ─────────────────
  // A pin click NEVER teleports: it SELECTS. The card names the location,
  // its online count and its worst line, and leaves the trip behind an
  // explicit "Open" button.
  const [selectedTenantId, setSelectedTenantId] = useState<string | null>(null);

  /** This location's screens, in payload order — the panel's screen strip. */
  const screensByTenant = useMemo(() => {
    const m = new Map<string, FleetResponse['screens']>();
    for (const s of scoped.fleet.screens) {
      const tid = s.sourceTenant?.id;
      if (!tid) continue;
      const bucket = m.get(tid);
      if (bucket) bucket.push(s);
      else m.set(tid, [s]);
    }
    return m;
  }, [scoped.fleet.screens]);

  /**
   * The map's places — one per location, worst first (the rollup's order).
   * Built from the graded screens, exactly as the Screens map builds its own.
   */
  const places = useMemo<MapPlace[]>(
    () =>
      fc.locations.map((row) => ({
        id: row.tenantId,
        name: row.name,
        screens: (screensByTenant.get(row.tenantId) ?? [])
          .map((s) => mapScreenById.get(s.id))
          .filter((s): s is MapAlertScreen => !!s),
        pushStale: row.pushStale,
        emergencyGap: emergencyGapOf(row.readiness, row.hasScreens),
      })),
    [fc.locations, screensByTenant, mapScreenById],
  );
  const placeById = useMemo(() => new Map(places.map((p) => [p.id, p])), [places]);

  // ── Where each location sits ──────────────────────────────────────
  // Coordinates come from a SCREEN's effective geo first (screen pin > group
  // > tenant address, the chain the fleet map has always used), and fall back
  // to the LOCATION ROW's own latitude/longitude. That fallback is what ended
  // "why do the others not even exist" (2026-08-31): a location with an
  // address but no screens paired yet could never be positioned at all.
  // A location with neither is NOT invented onto the map — it is listed
  // separately with the reason.
  const locationGeo = useMemo(() => {
    const m = new Map<string, { lat: number; lng: number }>();
    for (const s of scoped.fleet.screens) {
      const tid = s.sourceTenant?.id;
      if (!tid || m.has(tid)) continue;
      if (s.effectiveLatitude == null || s.effectiveLongitude == null) continue;
      m.set(tid, { lat: s.effectiveLatitude, lng: s.effectiveLongitude });
    }
    for (const l of scoped.fleet.locations) {
      if (m.has(l.id)) continue;
      if (l.latitude == null || l.longitude == null) continue;
      m.set(l.id, { lat: l.latitude, lng: l.longitude });
    }
    return m;
  }, [scoped.fleet.screens, scoped.fleet.locations]);

  /** The location payload row (address / own geo), keyed for quick reads. */
  const locationMeta = useMemo(() => {
    const m = new Map<string, FleetResponse['locations'][number]>();
    for (const l of fleet.locations) m.set(l.id, l);
    return m;
  }, [fleet.locations]);

  // ── Atlas pins — ONE PER LOCATION (2026-08-31 operator: "show the logo
  // and the store name as the icons"). A wall of per-screen wifi dots told
  // the operator nothing about WHERE a problem was; the store pin does.
  //
  // Ring color = locationTone(), the table's own precedence; the ring's
  // SEGMENTS are that location's screen mix, so the pin says how MANY screens
  // are in trouble, not just that some are.
  //
  // The logo is the LOCATION'S OWN (2026-08-31 operator: "every school has its
  // own icon but your using the district icon for everything") — every school
  // brands itself, and a map of eight identical district crests names nothing.
  // The org logo is the FALLBACK for a location with no branding of its own,
  // and initials are the fallback below that.
  const allLocationPins = useMemo<LocationPin[]>(() => {
    const pins: LocationPin[] = [];
    for (const row of fc.locations) {
      const at = locationGeo.get(row.tenantId);
      if (!at) continue;
      pins.push({
        id: row.tenantId,
        name: row.name,
        lat: at.lat,
        lng: at.lng,
        // Solid ring in the worst active tone (2026-09-14) — see LocationPin.tone.
        // `placeTone` is the shared map ring (Screens map too); a test pins it
        // to `locationTone`, which the table and the card print.
        tone: placeById.has(row.tenantId) ? placeTone(placeById.get(row.tenantId)!) : locationTone(row),
        logoUrl: locationMeta.get(row.tenantId)?.logoUrl ?? logoUrl ?? null,
        initials: initialsOf(row.name),
        selected: selectedTenantId === row.tenantId,
      });
    }
    return pins;
  }, [locationGeo, locationMeta, fc.locations, logoUrl, selectedTenantId, placeById]);

  /** Pins after the chips — filtered on the shared MapPlace, never re-graded. */
  const locationPins = useMemo(() => {
    if (atlasFilter === 'all') return allLocationPins;
    return allLocationPins.filter((p) => {
      const place = placeById.get(p.id);
      return !!place && matchesMapFilter(place, atlasFilter);
    });
  }, [allLocationPins, placeById, atlasFilter]);
  const mappableCount = locationPins.length;
  /**
   * Live summary for EVERY location in scope (2026-10-12). It used to cover
   * only the chip-filtered rows, so with "Content drift" on it could never
   * name a second location; and "playing" meant "needs nothing", so a screen
   * playing on the previous web player counted as not playing.
   */
  const liveSummary = useMemo(() => summarizeMapAlerts(places), [places]);
  /** Pins BEFORE the filter — separates "no addresses" from "no match". */
  const mappableTotal = allLocationPins.length;
  /** The same, without the organization's own pin: the header counts places. */
  const mappedPlaces = countPlaces(fc.locations.filter((row) => locationGeo.has(row.tenantId)));

  /**
   * Locations the map cannot honestly place, each with the reason and — when
   * the fix is the operator's — where the fix lives. An address without
   * coordinates is unresolved; its presence does not prove a lookup is running.
   */
  const unmappedLocations = useMemo(
    () =>
      fc.locations
        .filter((row) => !locationGeo.has(row.tenantId))
        .map((row) => ({
          row,
          hasAddress: !!locationMeta.get(row.tenantId)?.address,
        })),
    [fc.locations, locationGeo, locationMeta],
  );

  const selectedLocation = selectedTenantId
    ? fc.locations.find((l) => l.tenantId === selectedTenantId) ?? null
    : null;
  /** The location's own address, else the first one its screens resolved to. */
  const selectedAddress = useMemo(() => {
    if (!selectedTenantId) return null;
    return (
      locationMeta.get(selectedTenantId)?.address
      ?? fleet.screens.find((s) => s.sourceTenant?.id === selectedTenantId && s.effectiveAddress)
        ?.effectiveAddress
      ?? null
    );
  }, [fleet.screens, locationMeta, selectedTenantId]);

  // ── The grouped exception inbox (the mock's map-side to-do list) ───
  // Grouped from inboxAll, NOT the capped six: a category header that reports
  // "2" has to mean two.
  const inboxGroups = useMemo(() => groupInbox(fc.inboxAll, t), [fc.inboxAll, t]);
  /**
   * Row → key, computed ONCE over the flat worst-first list. Grouping
   * preserves object identity, so the grouped render and this lookup agree —
   * and the key can safely use the flat index, which is what makes two
   * otherwise-identical aggregate rows distinguishable.
   */
  const inboxKeyOf = useMemo(() => {
    const m = new Map<ExceptionRow, string>();
    fc.inboxAll.forEach((r, i) => m.set(r, inboxRowKey(r, i)));
    return m;
  }, [fc.inboxAll]);
  const [expandedGroups, setExpandedGroups] = useState<Set<ExceptionRow['kind']>>(new Set());
  const [unmappedOpen, setUnmappedOpen] = useState(false);
  const unmappedListId = useId();
  /** Which inbox row is under the operator's cursor of attention. */
  const [selectedRowKey, setSelectedRowKey] = useState<string | null>(null);
  const selectedRow = useMemo(
    () => fc.inboxAll.find((r) => inboxKeyOf.get(r) === selectedRowKey) ?? null,
    [fc.inboxAll, inboxKeyOf, selectedRowKey],
  );

  /** The screen a device drawer is open on (never a stale id — resolved live). */
  // 2026-09-14 (Greg: "just pull up our standard side bar screen menu and don't
  // create multiple paths") — the dashboard's own device drawer is gone. "Open"
  // on a screen goes to THE screen surface: the Screens page's drawer, deep-linked
  // (`?screen=<id>`), through the same tenant-aware `enter()` every other row uses.
  const openScreen = (row: { tenantId: string; slug: string }, screenId: string) => enter(row, `screens?screen=${screenId}`);

  /**
   * The one line of REAL timing we can put under a selected exception.
   *
   * The mock prints "Expected: 10:02 AM · Now: 9:44 AM" — an SLA this product
   * does not measure. What we genuinely know is when the update went out and
   * that the screen has not echoed it back, or when an unreachable screen was
   * last heard from. Anything else is silence.
   */
  const selectedTiming = useMemo(() => {
    if (!selectedRow?.screenId) return null;
    const s = fleet.screens.find((x) => x.id === selectedRow.screenId);
    if (!s) return null;
    if (s.status !== 'ONLINE') {
      return s.lastPingAt ? t('lastAnswered', { ago: timeAgo(s.lastPingAt, t, dateLocale) }) : t('notAnswering');
    }
    if (s.pendingRefreshAtMs != null && s.refreshAckMs !== s.pendingRefreshAtMs) {
      return t('updateSentAgo', { ago: timeAgo(s.pendingRefreshAtMs, t, dateLocale) });
    }
    return null;
  }, [selectedRow, fleet.screens, t, dateLocale]);

  // Scoped to the open panel — no listener sitting on window while the map
  // is closed.
  useEffect(() => {
    if (!selectedLocation) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setSelectedTenantId(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedLocation]);

  // ── Selecting on the Atlas ────────────────────────────────────────
  // A pin click and an inbox-row click do the SAME thing: select. The map
  // pans to keep the selection in view — at the CURRENT zoom, so an operator
  // who framed their region keeps that frame.
  const [panTarget, setPanTarget] = useState<MapPanTarget | null>(null);
  const panNonce = useRef(0);
  const panToLocation = (tenantId: string, zoom?: number) => {
    const at = locationGeo.get(tenantId);
    if (!at) return;
    panNonce.current += 1;
    setPanTarget({ lat: at.lat, lng: at.lng, nonce: panNonce.current, ...(zoom ? { zoom } : {}) });
  };
  /**
   * The ONE way into a location's fix (2026-10-12 — owner: "the button clicks
   * took me zoomed in to the location and i think it should have auto popped
   * the card as well"). A pin and a summary alert both: select the location
   * (its card opens), zoom the map to it, and move focus onto the card's fix
   * block — which sits at the top of the card, so the problem is in view.
   */
  const [fixFocusNonce, setFixFocusNonce] = useState(0);
  const fixRef = useFocusOnNonce<HTMLDivElement>(fixFocusNonce);
  const focusLocation = (tenantId: string) => {
    setSelectedTenantId(tenantId);
    setSelectedRowKey(null);
    panToLocation(tenantId, FOCUS_ZOOM);
    setFixFocusNonce((n) => n + 1);
  };
  /** Pin click. */
  const selectLocation = (tenantId: string) => focusLocation(tenantId);
  /** Summary alert: keep the chosen location drawn, then focus it. */
  const onSummaryAlert = (kind: MapAlertKind, tenantId: string) => {
    const place = placeById.get(tenantId);
    if (place && atlasFilter !== 'all' && !matchesMapFilter(place, atlasFilter)) {
      setAtlasFilter(ALERT_FILTER[kind]);
    }
    focusLocation(tenantId);
  };
  const selectInboxRow = (row: ExceptionRow, key: string) => {
    setSelectedRowKey(key);
    setSelectedTenantId(row.tenantId);
    panToLocation(row.tenantId);
  };

  /**
   * A tile's thumbnail, or null — NEVER a fake screenshot.
   *
   * The only content preview this page actually holds is the schedule payload
   * the dashboard already computed, and that payload belongs to the ROOT
   * tenant, listing its target screens BY NAME. So a preview is offered only
   * when a live schedule row genuinely names this screen (or covers all of
   * them). Every other tile gets a brand plate: honest about being a label,
   * not a picture of the glass.
   */
  const previewForScreen = (s: FleetResponse['screens'][number]): { url: string; website: boolean; name: string } | null => {
    if (!fleet.root?.id || s.sourceTenant?.id !== fleet.root.id) return null;
    const websiteOf = (r: FleetScheduleRow) => (r.preview?.thumbnailKind === 'website' ? r.preview.thumbnailUrl : null);
    const hit = scheduleRows.find(
      (r) =>
        r.isActive
        && (!!r.previewUrl || !!websiteOf(r))
        && r.deviceLine.split(' · ').some((part) => part === s.name || part === t('allScreens')),
    );
    if (!hit) return null;
    // A website's tile is its screenshot; everything else is the image address.
    return hit.previewUrl
      ? { url: hit.previewUrl, website: false, name: hit.name }
      : { url: websiteOf(hit)!, website: true, name: hit.name };
  };

  // ── Deployment record ─────────────────────────────────────────────
  // Server order is unspecified, so date the records here — a card that
  // shows an older push as the current one is worse than no card.
  const rows = deployments?.deployments;
  const latestDeployment = useMemo(() => {
    if (!rows?.length) return null;
    return rows.reduce((a, b) => (Date.parse(b.createdAt) > Date.parse(a.createdAt) ? b : a));
  }, [rows]);
  const recentDeployment =
    latestDeployment && isRecentPush(latestDeployment.createdAt) ? latestDeployment : null;
  /** In flight — the banner above the cards names it. */
  const activeDeployment = recentDeployment && !recentDeployment.convergence.done ? recentDeployment : null;
  /**
   * Landed everywhere, and recently enough to still be news. Beyond the
   * window it is history: the strip disappears completely rather than
   * standing there saying "43m ago".
   */
  const settledDeployment =
    recentDeployment
    && recentDeployment.convergence.done
    && Date.now() - Date.parse(recentDeployment.createdAt) < SETTLED_BANNER_MS
      ? recentDeployment
      : null;

  // Newest push PER LOCATION. A push is scoped to exactly one tenant
  // server-side, so this attribution is real, not an org-wide number wearing a
  // per-row costume — a location with no push record shows "—" rather than
  // borrowing another location's timestamp.
  const lastPushByTenant = useMemo(() => {
    const m = new Map<string, string>();
    for (const d of rows ?? []) {
      const at = Date.parse(d.createdAt);
      if (!Number.isFinite(at)) continue; // unparseable → no claim
      const prev = m.get(d.tenantId);
      if (!prev || at > Date.parse(prev)) m.set(d.tenantId, d.createdAt);
    }
    return m;
  }, [rows]);

  // Proof drawer: which deployment the operator is inspecting (never a stale
  // id — it is resolved against the current payload every render).
  const [proofId, setProofId] = useState<string | null>(null);
  const proofDeployment = rows?.find((d) => d.id === proofId) ?? null;
  const proofTriggerRef = useRef<HTMLButtonElement>(null);
  const closeProof = () => {
    setProofId(null);
    proofTriggerRef.current?.focus(); // the trigger never unmounts
  };

  // The deployments payload carries a target COUNT, not target ids, so the
  // only screens we can NAME are the ones still holding this push's value.
  // (A future API rev may add targetIds — then map those instead.)
  const proofScreens: ProofDrawerScreen[] = useMemo(() => {
    if (!proofDeployment) return [];
    return fleet.screens
      .filter((s) => s.pendingRefreshAtMs != null && s.pendingRefreshAtMs === proofDeployment.valueMs)
      .map((s) => ({
        id: s.id,
        name: s.name,
        status: s.status,
        renderHealth: s.renderHealth ?? null,
        renderStale: s.renderStale ?? null,
        // Lane B4 (2026-09-27) — everything the render-trust chip needs to say
        // what the screen is actually doing: the proof (its idle kind, its
        // age), the credential verdict, and the download in flight.
        lastRenderedAt: s.lastRenderedAt ?? null,
        lastRenderedHash: s.lastRenderedHash ?? null,
        authState: s.authState ?? null,
        lastCacheReport: s.lastCacheReport ?? null,
        lastCacheReportAt: s.lastCacheReportAt ?? null,
        playlistFallback: s.playlistFallback ?? null,
        pendingRefreshAtMs: s.pendingRefreshAtMs ?? null,
        locationName: s.sourceTenant?.name ?? '',
      }));
  }, [fleet.screens, proofDeployment]);

  const viewDeploymentButton = (deployment: DeploymentRow, label: string) => (
    <button
      ref={proofTriggerRef}
      type="button"
      onClick={() => setProofId(deployment.id)}
      className="inline-flex items-center gap-1.5 text-[12.5px] font-black hover:underline underline-offset-2"
      style={{ color: 'var(--brand-primary, #4f46e5)' }}
    >
      {label} <ArrowRight className="w-3.5 h-3.5" aria-hidden />
    </button>
  );

  // 2026-08-31: refresh-web is fleet-scoped server-side (self + direct
  // children), so a child location's screen is pushable straight from HQ.
  const canPushScreen = (row: ExceptionRow) => !!row.screenId;

  const pills: Array<{ key: string; label: string; Icon: typeof Wifi; pill: typeof fc.assurance.online; hint: string }> = [
    // "App current" (2026-09-01, Codex truth audit): this pill is really
    // measuring player-app version + any pending push landing — NOT that
    // the exact intended playlist/template revision is proven on screen (no
    // expected-content-signature exists yet to compare against). The old
    // "Content current" label claimed the stronger thing. "Showing content"
    // (last pill) is the picture-level truth; this one stays app-level.
    { key: 'content', label: assuranceLabel('contentCurrent', t), Icon: CheckCircle2, pill: fc.assurance.contentCurrent, hint: t('assuranceHint.contentCurrent') },
    { key: 'online', label: assuranceLabel('online', t), Icon: Wifi, pill: fc.assurance.online, hint: t('assuranceHint.online') },
    { key: 'push', label: assuranceLabel('pushLive', t), Icon: Send, pill: fc.assurance.pushLive, hint: t('assuranceHint.pushLive') },
    // "Emergency setup ready" (2026-09-01): the district check verifies alert
    // content is wired and screens are online — it does NOT verify the alert
    // media is freshly cached on each device (that lives in the location
    // table's own Cache column). The old "ready" wording claimed the fuller
    // guarantee.
    { key: 'emergency', label: assuranceLabel('emergencyReady', t), Icon: ShieldCheck, pill: fc.assurance.emergencyReady, hint: t('assuranceHint.emergencyReady', { places: nounMany.charAt(0).toUpperCase() + nounMany.slice(1) }) },
    { key: 'painting', label: assuranceLabel('showingContent', t), Icon: MonitorCheck, pill: fc.assurance.showingContent, hint: t('assuranceHint.showingContent') },
  ];

  /** Today's schedule, as the page grouped it. Absent payload → no rows. */
  const scheduleRows = schedule ?? [];

  /**
   * "View all incidents" — reveal the rows the six-row cap hid, in place.
   *
   * 2026-09-03: it used to switch the view, clear the filters and scroll to
   * the LOCATIONS table, which the operator reported as "does nothing but
   * take me to the bottom of the page" — a fair reading, because the
   * locations table is not the incident list and the three hidden incidents
   * were still nowhere on screen. `fc.inboxAll` is the same list uncapped
   * (the Atlas already consumes it), so the honest behaviour is to show it.
   */
  const [allIncidents, setAllIncidents] = useState(false);

  const pulsePoints = pulse?.fleet ?? [];
  // "Now" on the card is the LIVE screen list the pills read — never the last
  // 15-minute sample, which can disagree with the pill beside it.
  const uptime = useMemo(
    () => computeUptime(pulsePoints, fleet.screens, displaySchedules ?? [], Date.now(), {
      offline: fc.assurance.online.state === 'unknown' ? undefined : fc.assurance.online.total - fc.assurance.online.n,
      notPainting: fc.inboxAll.filter((r) => r.kind === 'not-painting').length,
      unknown: scoped.fleet.screens.filter((sc) => sc.status !== 'ONLINE' && sc.status !== 'OFFLINE').length,
    }),
    [pulsePoints, fleet.screens, displaySchedules, fc, scoped.fleet.screens],
  );
  const hasPulse = pulsePoints.length >= MIN_PULSE_SAMPLES;
  const pulseSpanMs = hasPulse ? pulsePoints[pulsePoints.length - 1].ts - pulsePoints[0].ts : 0;
  const pulseBuilding = hasPulse && pulseSpanMs < PULSE_FULL_SPAN_MS;
  const pulseSpanLabel = pulseSpanMs >= 60 * 60 * 1000
    ? t('age.h', { n: Math.round(pulseSpanMs / (60 * 60 * 1000)) })
    : t('age.m', { n: Math.max(1, Math.round(pulseSpanMs / 60_000)) });

  // ── The locations table's row menu ("⋯") ──────────────────────────
  const [expandedLocations, setExpandedLocations] = useState<Set<string>>(() => new Set());
  const [menuFor, setMenuFor] = useState<string | null>(null);
  // Anchors for the row "⋯" portal menus (AnchoredMenu) — the table scrolls
  // horizontally (`overflow-x-auto`), which clips a positioned child
  // vertically too; a portal is the only placement that cannot be clipped.
  const rowMenuRefs = useRef<Record<string, HTMLElement | null>>({});
  useEffect(() => {
    if (!menuFor) return;
    const close = () => setMenuFor(null);
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuFor(null); };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('click', close); window.removeEventListener('keydown', onKey); };
  }, [menuFor]);

  const inboxCount = fc.inbox.length + fc.inboxOverflow;
  /** A location with no screens yet is a setup step in the list, not an incident. */
  const incidentCount = fc.inboxAll.filter((row) => row.kind !== 'setup').length;

  return (
    <section aria-label={t('overview')} className="min-w-0 max-w-full space-y-4">
      {/* ─── Header band ─────────────────────────────────────────── */}
      <div className="flex items-center gap-3 flex-wrap">
        <div className="min-w-0">
          <h2 className="text-[26px] leading-tight font-black text-slate-900 tracking-tight">{t('overview')}</h2>
          <p className="text-[13px] font-semibold text-slate-500 truncate">
            {orgName || fleet.root?.name || t('fleetFallback')}
            <span className="text-slate-300"> · </span>
            {singleLocation || placeCount === 0
              ? t('screensCount', { count: scoped.fleet.screens.length })
              : t('placesCount', { count: placeCount, places: n(placeCount) })}
          </p>
        </div>

        {!singleLocation && (
        <LocationFilter locations={fleet.locations} value={scopeIds}
          onChange={(ids) => { setScopeIds(ids); setSelectedTenantId(null); }}
          label={t('filterPlaces', { places: nounMany })} allLabel={t('allPlaces', { places: nounMany })} />
        )}

        <div className="ml-auto flex items-center gap-2">
          <Link
            href={newPlaylistHref}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-[13px] font-bold text-white"
            style={{ background: 'var(--brand-primary, #4f46e5)' }}
            title={t('pushContentHint')}
          >
            <Upload className="w-4 h-4" aria-hidden />
            {t('pushContent')}
          </Link>
        </div>
      </div>

      {/* ─── 1 · Assurance rail — five independent truths ─────────── */}
      <div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          {pills.map(({ key, label, Icon, pill, hint }) => {
            // 2026-09-14 (Greg: "what good are these buttons if they aren't
            // actionable") — every pill drills into the list behind its number:
            // the Screens page pre-filtered to the screens that are NOT counted
            // (offline / push delayed / content behind / needing attention), and
            // the emergency pill into the readiness settings. A pill that has
            // not answered yet ("—") has nothing to drill into and stays inert.
            const drill: string | null =
              pill.state === 'unknown' ? null
              : key === 'online' ? screenFilterHref('offline')
              : key === 'push' ? screenFilterHref('push-delayed')
              : key === 'content' ? screenFilterHref('content-behind')
              : key === 'painting' ? screenFilterHref('attention')
              : key === 'emergency' ? `/${fleet.root?.slug ?? ''}/settings/emergency`
              : null;
            const body = (
              <>
                <span className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${PILL_ICON_TONE[pill.state]}`}>
                  <Icon className="w-5 h-5" aria-hidden />
                </span>
                <span className="min-w-0 flex flex-col gap-0.5">
                  <span className="text-[16px] font-black text-slate-900 shrink-0">
                    {pill.state === 'unknown' ? '—' : pill.state === 'off' ? t('pill.off') : `${pill.n}/${pill.total}`}
                  </span>
                  <span className="text-[13px] font-semibold text-slate-500 leading-tight break-words">{label}</span>
                </span>
              </>
            );
            return drill ? (
              <Link
                key={key}
                href={drill}
                title={pill.state === 'off' ? t('pill.titleOff', { hint }) : t('pill.titleList', { hint })}
                aria-label={
                  pill.state === 'off'
                    ? t('pill.ariaOff', { label })
                    : t('pill.ariaList', { label, n: pill.n, total: pill.total })
                }
                className={`${CARD} px-4 py-3 flex items-center gap-3 hover:border-slate-300 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 transition-shadow`}
              >
                {body}
              </Link>
            ) : (
              <div key={key} className={`${CARD} px-4 py-3 flex items-center gap-3`} title={hint}>
                {body}
              </div>
            );
          })}
        </div>
        <p
          className="mt-2 flex items-center gap-1.5 text-[12px] font-semibold text-slate-400"
          title={t('pill.noAnswer')}
        >
          <Info className="w-3.5 h-3.5 shrink-0" aria-hidden />
          {t('pill.legend')}
        </p>
      </div>

      {/* ─── 2 · Deployment strip — ONLY while something is happening ───
          The old standing "Content convergence" card sat there permanently
          restating a number the assurance rail already owns (operator
          2026-08-31: "what is this dashboard card even for"). It is now a
          slim banner that exists only while a push is in flight, plus a
          short emerald beat when one lands — then the row's whole height
          goes back to content. */}
      {(activeDeployment || settledDeployment) && (() => {
        const d = (activeDeployment ?? settledDeployment)!;
        const live = !!activeDeployment;
        const pct = Math.round((d.convergence.converged / Math.max(1, d.targetCount)) * 100);
        return (
          <div
            className="rounded-2xl border px-4 py-3 flex items-center gap-3 flex-wrap"
            style={
              live
                ? {
                    background: 'color-mix(in srgb, var(--brand-primary, #4f46e5) 7%, white)',
                    borderColor: 'color-mix(in srgb, var(--brand-primary, #4f46e5) 24%, white)',
                  }
                : { background: '#ecfdf5', borderColor: '#a7f3d0' }
            }
            role="status"
            aria-label={t('push.aria')}
          >
            <span
              className="w-9 h-9 rounded-full flex items-center justify-center shrink-0 text-white"
              style={{ background: live ? 'var(--brand-primary, #4f46e5)' : '#10b981' }}
            >
              {live ? <Upload className="w-4 h-4" aria-hidden /> : <CheckCircle2 className="w-4 h-4" aria-hidden />}
            </span>
            <p className="text-[13.5px] font-bold text-slate-800 min-w-0 truncate" title={d.label}>
              {d.label}
              <span className="text-slate-300"> — </span>
              {live ? (
                <span className="text-slate-600 font-semibold">
                  {t('push.progress', { done: d.convergence.converged, count: d.targetCount })}
                </span>
              ) : (
                <span className="text-emerald-700 font-semibold">
                  {t('push.settled', { count: d.targetCount })}
                </span>
              )}
            </p>
            {live && (
              <span className="h-1.5 w-32 rounded-full bg-white/80 overflow-hidden shrink-0" aria-hidden>
                {/* Push progress in the tenant accent (2026-12-11) — a brand cue,
                    not a status: completion flips the whole card to fixed green. */}
                <span
                  className="block h-full rounded-full"
                  style={{ width: `${pct}%`, background: 'var(--tenant-accent-line, #ec4899)' }}
                />
              </span>
            )}
            <span className="ml-auto shrink-0">{viewDeploymentButton(d, t('viewScreens'))}</span>
          </div>
        );
      })()}

      {/* ─── 3 · Needs attention · Today's Schedule · Fleet pulse ───
          Pulse takes the NARROWEST column so Today's Schedule gains the room
          its device lines need (2026-08-31 operator ask). */}
      <div className="grid grid-cols-1 min-w-0 gap-4 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1.05fr)_minmax(0,0.85fr)]">
        {/* Needs attention */}
        <div className={`${CARD} flex flex-col`}>
          <div className="px-5 pt-4 pb-3 flex items-center gap-2.5">
            <h3 className="text-[17px] font-black text-slate-900">{t('needsAttention')}</h3>
            {incidentCount > 0 && (
              <span className="min-w-[24px] h-6 px-2 rounded-full bg-slate-100 text-slate-500 text-[12px] font-black flex items-center justify-center">
                {incidentCount}
              </span>
            )}
          </div>

          {fc.inbox.length === 0 ? (
            <div className="px-5 pb-5 border-t border-slate-100 pt-4 flex items-center gap-2.5">
              {fc.allClear ? (
                <>
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden />
                  <p className="text-[13.5px] font-bold text-emerald-800">
                    {singleLocation || placeCount === 0
                      ? t('allHealthyOne')
                      : t('allHealthy', { count: placeCount, places: n(placeCount) })}
                  </p>
                </>
              ) : (
                <>
                  <Loader2 className="w-4 h-4 text-slate-400 animate-spin shrink-0" aria-hidden />
                  <p className="text-[13.5px] font-semibold text-slate-500">
                    {t(!fc.coverage.readiness && !fc.coverage.approvals ? 'waiting.both'
                      : !fc.coverage.readiness ? 'waiting.readiness'
                      : !fc.coverage.approvals ? 'waiting.approvals' : 'waiting.none')}
                  </p>
                </>
              )}
            </div>
          ) : (
            <ul className="border-t border-slate-100">
              {(allIncidents ? fc.inboxAll : fc.inbox).map((row, i) => {
                const Icon = INBOX_ICON[row.kind];
                const verb = INBOX_VERB[row.kind];
                return (
                  <li key={`${row.kind}:${row.screenId ?? row.tenantId}:${i}`} className="border-b border-slate-100 last:border-b-0">
                    {/* The action button is a SIBLING of the navigate button,
                        never nested — a button inside a button is invalid and
                        swallows the inner click in some engines. */}
                    <div className="flex items-center gap-2 pr-4 hover:bg-slate-50/70">
                      <button
                        type="button"
                        onClick={() => enter(row, row.path)}
                        disabled={!!switchingId}
                        className="flex-1 min-w-0 pl-5 pr-1 py-3 flex items-center gap-3 text-left disabled:opacity-60 disabled:cursor-wait"
                      >
                        <span className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${INBOX_TONE[row.kind]}`}>
                          <Icon className="w-4 h-4" aria-hidden />
                        </span>
                        <span className="flex-1 min-w-0">
                          <span className="block text-[13.5px] font-bold text-slate-900 truncate">
                            {row.headline}
                            {row.age && (
                              <span className={`ml-2 ${INBOX_AGE_TONE[row.kind]}`}>{row.age}</span>
                            )}
                          </span>
                          <span className="block text-[12px] font-medium text-slate-500 truncate">
                            {row.tenantName}
                            <span className="text-slate-300"> · </span>
                            {row.detail}
                          </span>
                        </span>
                        {switchingId === row.tenantId && (
                          <Loader2 className="w-4 h-4 text-slate-400 animate-spin shrink-0" aria-hidden />
                        )}
                      </button>
                      {verb !== 'open' && canPushScreen(row) ? (
                        <RowPushButton screenId={row.screenId!} verb={verb} />
                      ) : row.screenId ? (
                        // "Open" on a SCREEN row goes to that screen's drawer on
                        // the Screens page (one surface for a screen, 2026-09-14).
                        <button
                          type="button"
                          onClick={() => openScreen(row, row.screenId!)}
                          disabled={!!switchingId}
                          className="shrink-0 text-[12px] font-bold px-3.5 py-1.5 rounded-lg border border-amber-200 text-amber-600 hover:bg-amber-50 disabled:opacity-60"
                          title={t('openScreenHint', { name: row.screenName ?? t('thisScreen') })}
                        >
                          {t('open')}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => enter(row, row.path)}
                          disabled={!!switchingId}
                          className="shrink-0 text-[12px] font-bold px-3.5 py-1.5 rounded-lg border border-amber-200 text-amber-600 hover:bg-amber-50 disabled:opacity-70"
                          title={t('goToHint', { name: row.tenantName })}
                        >
                          {t('open')}
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {(singleLocation || incidentCount > 0 || fc.inboxOverflow > 0) && (
          <div className="px-5 py-3 border-t border-slate-100 mt-auto">
            {singleLocation ? (
              // Single-location mode has no locations table to scroll to —
              // "all incidents" for one location IS its screens page.
              <Link
                href={screensHref}
                className="inline-flex items-center gap-1.5 text-[12.5px] font-black hover:underline underline-offset-2"
                style={{ color: 'var(--brand-primary, #4f46e5)' }}
              >
                {t('viewAllScreens')} <ArrowRight className="w-3.5 h-3.5" aria-hidden />
              </Link>
            ) : (
              <button
                type="button"
                onClick={() => setAllIncidents((v) => !v)}
                aria-expanded={allIncidents}
                className="inline-flex items-center gap-1.5 text-[12.5px] font-black hover:underline underline-offset-2"
                style={{ color: 'var(--brand-primary, #4f46e5)' }}
              >
                {allIncidents ? t('showFewer')
                  : incidentCount === inboxCount ? t('viewAllIncidents', { count: inboxCount })
                  : t('viewAllItems', { count: inboxCount })}{' '}
                <ArrowRight className="w-3.5 h-3.5" aria-hidden />
              </button>
            )}
          </div>
          )}
        </div>

        {/* Today's Schedule — moved up into the slot the standing
            convergence card used to occupy (2026-08-31 operator ask), which
            is what frees the whole bottom of the page. Same compact grouped
            rows the lower section used to render. */}
        <div className={`${CARD} flex flex-col`} role="group" aria-label={t('schedule.title')}>
          <div className="px-5 pt-4 pb-3 flex items-center gap-2 flex-wrap">
            <Calendar className="w-4 h-4 shrink-0" style={{ color: 'var(--brand-primary, #4f46e5)' }} aria-hidden />
            <h3 className="text-[17px] font-black text-slate-900">{t('schedule.title')}</h3>
            {scheduleTotals && scheduleTotals.total > 0 && (
              <span className="text-[12px] font-semibold text-slate-400">
                {t('schedule.totals', { playing: scheduleTotals.playing, total: scheduleTotals.total })}
              </span>
            )}
            <Link
              href={playlistsHref}
              className="ml-auto inline-flex items-center gap-1 text-[12.5px] font-black hover:underline underline-offset-2"
              style={{ color: 'var(--brand-primary, #4f46e5)' }}
            >
              {t('schedule.manage')} <ArrowRight className="w-3.5 h-3.5" aria-hidden />
            </Link>
          </div>
          {scheduleRows.length === 0 ? (
            <div className="px-5 pb-5 border-t border-slate-100 pt-4">
              <p className="text-[13px] font-semibold text-slate-400">{t('schedule.none')}</p>
              <Link
                href={newPlaylistHref}
                className="mt-1.5 inline-flex items-center gap-1.5 text-[12.5px] font-black hover:underline underline-offset-2"
                style={{ color: 'var(--brand-primary, #4f46e5)' }}
              >
                {t('schedule.create')} <ArrowRight className="w-3.5 h-3.5" aria-hidden />
              </Link>
            </div>
          ) : (
            <ul className="border-t border-slate-100">
              {scheduleRows.slice(0, SCHEDULE_ROWS).map((row) => {
                const rowClass = 'px-5 py-2 flex items-center gap-2.5';
                const inner = (
                <>
                  <span className={`w-1 h-9 rounded-full shrink-0 ${row.isActive ? 'bg-emerald-500' : 'bg-slate-200'}`} aria-hidden />
                  <ExpectedThumb expected={row.preview ?? { name: row.name, thumbnailUrl: row.previewUrl, thumbnailKind: row.previewUrl ? 'still' : 'none', thumbnailTint: null, posterUrl: null }} className={`${row.portrait ? 'w-7 h-11' : 'w-[54px] h-8'} border border-slate-300 shrink-0`} rounded="rounded-none" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[12.5px] font-bold text-slate-900 truncate">{row.name}</span>
                    <span className="block text-[11px] font-semibold text-slate-400 truncate" title={row.deviceLine}>
                      {row.timeStart ? scheduleClock(row.timeStart, dateLocale) : t('schedule.allDay')}{row.timeEnd ? ` – ${scheduleClock(row.timeEnd, dateLocale)}` : ''}
                      <span className="text-slate-300"> &middot; </span>
                      {row.deviceCount > 1 ? `${t('screensCount', { count: row.deviceCount })} · ` : ''}{row.deviceLine}
                    </span>
                  </span>
                  {row.isActive && (
                    <span className="shrink-0 text-[9.5px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-100">
                      {t('schedule.live')}
                    </span>
                  )}
                </>
                );
                return (
                  <li key={row.key} className="border-b border-slate-100 last:border-b-0">
                    {/* 2026-09-14 (Greg): "I should be able to click into each
                        template here right from the dashboard and it takes me
                        into the playlist editor." The whole row is the link. */}
                    {row.playlistId ? (
                      <Link
                        href={`${playlistsHref}/${encodeURIComponent(row.playlistId)}`}
                        className={`${rowClass} hover:bg-slate-50 focus-visible:outline-none focus-visible:bg-slate-50`}
                        title={t('schedule.openEditor', { name: row.name })}
                      >
                        {inner}
                      </Link>
                    ) : (
                      <div className={rowClass}>{inner}</div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {scheduleRows.length > SCHEDULE_ROWS && (
            <div className="px-5 py-2.5 border-t border-slate-100 mt-auto">
              <Link
                href={playlistsHref}
                className="inline-flex items-center gap-1.5 text-[12.5px] font-black hover:underline underline-offset-2"
                style={{ color: 'var(--brand-primary, #4f46e5)' }}
              >
                {t('more', { count: scheduleRows.length - SCHEDULE_ROWS })} <ArrowRight className="w-3.5 h-3.5" aria-hidden />
              </Link>
            </div>
          )}
        </div>

        {/* Uptime — NARROWER, not shorter (2026-08-31 operator: "u could
            make it narrower but shorter, keep it the same height as the other
            cards"). Its grid column is the smallest of the three, and the card
            fills the row height like its siblings. 2026-09-14 (Greg: "basically
            a useless graph that shows me nothing") — the stacked area chart is
            gone; the card now answers on-time %, what is wrong RIGHT NOW with
            a way in, scheduled sleep as sleep, and the outage tally. */}
        <div className={`${CARD} flex flex-col`}>
          <div className="px-4 pt-3 pb-1 flex items-center gap-2 flex-wrap">
            <h3 className="text-[14px] font-black text-slate-900">{t('uptime.title')}</h3>
            <span className="text-[11.5px] font-semibold text-slate-400">
              {pulseBuilding ? t('uptime.building', { span: pulseSpanLabel }) : t('uptime.last24')}
            </span>
          </div>
          {/* min-h-0 + overflow-hidden: the box takes its height FROM the row
              and can never be pushed taller by what it holds. */}
          <div className="px-3 pb-3 flex-1 min-h-0 overflow-hidden flex items-center">
            <UptimeCard summary={uptime} screensHref={screensHref} chart={hasPulse} />
          </div>
        </div>
      </div>

      {/* ─── 4 · Locations · Recent activity ────────────────────────
          In MAP mode the Atlas is the hero: it takes the full content width
          and Recent activity steps out of the row entirely (the mock gives
          the map the whole page, and a 380px column beside it is what made
          the last build read as "a small map in a card"). The white card
          chrome drops away too — the map IS the surface, and the panels float
          on it. */}
      <div className={`grid grid-cols-1 min-w-0 gap-4 ${view === 'map' || singleLocation ? '' : 'lg:grid-cols-[minmax(0,3fr)_minmax(0,1fr)]'}`}>
        {/* Single-location mode: no locations module at all — a one-row
            table (or a one-pin map) restates what the pills already say. */}
        {!singleLocation && (
        <div ref={locationsRef} className={view === 'map' ? 'min-w-0 flex flex-col' : `${CARD} flex flex-col`}>
          <div className={`flex items-center gap-3 flex-wrap ${view === 'map' ? 'pb-3' : 'px-5 pt-4 pb-3'}`}>
            {view === 'map' ? (
              <div className="min-w-0">
                {/* 2026-09-14 (Greg): "Network Atlas makes no sense" — it is the
                    locations section in its map view, so it says so. */}
                <h3 className="text-[19px] font-black text-slate-900 leading-tight capitalize">{nounMany}</h3>
                <p className="text-[12.5px] font-semibold text-slate-500 truncate">
                  {orgName || fleet.root?.name || t('fleetFallback')}
                  <span className="text-slate-300"> · </span>
                  {placeCount === 0
                    ? t('screensCount', { count: scoped.fleet.screens.length })
                    : t('onMap', { shown: mappedPlaces, count: placeCount, places: n(placeCount) })}
                </p>
              </div>
            ) : (
              <h3 className="text-[17px] font-black text-slate-900 capitalize">{nounMany}</h3>
            )}
            <div className="ml-auto flex items-center gap-2">
              <LocationFilter locations={fleet.locations} value={scopeIds}
                onChange={(ids) => { setScopeIds(ids); setSelectedTenantId(null); }}
                label={t('filterPlacesByName', { places: nounMany })} allLabel={t('allPlaces', { places: nounMany })} />
              <div className="flex bg-slate-100 rounded-lg p-0.5" role="tablist" aria-label={t('view.aria')}>
                {(['list', 'map'] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    role="tab"
                    aria-selected={view === v}
                    onClick={() => setView(v)}
                    className={`px-3 py-1 rounded-md text-[11.5px] font-bold capitalize ${
                      view === v ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-400 hover:text-slate-600'
                    }`}
                  >
                    {t(`view.${v}`)}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {view === 'map' ? (
            <div className="space-y-3">
              {/* The four counts above the map, each a way IN (2026-09-14, Greg:
                  "make sure this helps you find the issues, drill down and
                  resolve them, not just pretty pictures"): locations → the
                  list view, the screen counts → the Screens page pre-filtered. */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3" role="group" aria-label={t('totals.aria')}>
                {([
                  // Sentence case, always — `capitalize` would title-case the
                  // two-word labels ("App Current") and stop matching the mock.
                  { key: 'loc', label: nounMany.charAt(0).toUpperCase() + nounMany.slice(1), value: placeCount, Icon: MapPin, bg: 'var(--brand-primary, #4f46e5)', go: { list: true }, hint: t('totals.placesHint', { places: nounMany }) },
                  { key: 'scr', label: t('screens'), value: scoped.fleet.screens.length, Icon: MonitorPlay, bg: '#2563eb', go: { href: screensHref }, hint: t('totals.screensHint') },
                  { key: 'cur', label: assuranceLabel('contentCurrent', t), value: fc.assurance.contentCurrent.state === 'unknown' ? '—' : fc.assurance.contentCurrent.n, Icon: CheckCircle2, bg: '#10b981', go: fc.assurance.contentCurrent.state === 'unknown' ? null : { href: screenFilterHref('content-behind') }, hint: t('totals.behindHint') },
                  { key: 'att', label: t('totals.attention'), value: attentionCount, Icon: AlertTriangle, bg: '#f97316', go: { href: screenFilterHref('attention') }, hint: t('totals.attentionHint') },
                ] as Array<{ key: string; label: string; value: number | string; Icon: typeof MapPin; bg: string; go: { href: string } | { list: true } | null; hint: string }>).map(({ key, label, value, Icon, bg, go, hint }) => {
                  const body = (
                    <>
                      <span className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 text-white" style={{ background: bg }}>
                        <Icon className="w-5 h-5" aria-hidden />
                      </span>
                      <span className="min-w-0">
                        <span className="block text-[22px] font-black text-slate-900 leading-tight">{value}</span>
                        <span className="block text-[12px] font-semibold text-slate-500 truncate">{label}</span>
                      </span>
                    </>
                  );
                  const cls = `${CARD} px-4 py-3 flex items-center gap-3 text-left`;
                  if (go && 'href' in go) {
                    return (
                      <Link key={key} href={go.href} title={hint} className={`${cls} hover:border-slate-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400`}>
                        {body}
                      </Link>
                    );
                  }
                  if (go && 'list' in go) {
                    return (
                      <button key={key} type="button" title={hint} onClick={() => setView('list')} className={`${cls} hover:border-slate-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400`}>
                        {body}
                      </button>
                    );
                  }
                  return <div key={key} className={cls}>{body}</div>;
                })}
              </div>

              {/* ── THE MAP IS THE PAGE ─────────────────────────────────
                  Every panel the mock shows FLOATS on the map — nothing
                  stacks underneath it, and nothing sits beside it. That is
                  the whole difference between "a map feature" and an atlas.
                  Panels sit above Leaflet's panes (z-[1000] > .leaflet-pane's
                  400) and the map keeps panning behind them. */}
              <LocationMapSurface
                compact
                locationPins={locationPins} total={mappableTotal} onLocationClick={selectLocation} panTo={panTarget}
                empty={(
                  <div className="h-[60vh] min-h-[380px] flex flex-col items-center justify-center text-center px-6">
                    <MapPin className="w-8 h-8 text-slate-300" aria-hidden />
                    <p className="mt-3 text-sm font-bold text-slate-600">{t('noAddresses')}</p>
                    <p className="text-[12.5px] text-slate-400 mt-1 max-w-md">
                      {t('noAddressesHint', { place: nounOne })}
                    </p>
                  </div>
                )}
              >

                {/* ── Filter chips, floating top-right (mock parity) ──── */}
                {mappableTotal > 0 && (
                  <LocationMapFilters filters={atlasFilters} selected={atlasFilter} onChange={setAtlasFilter} />
                )}

                {/* No pins matched the chip. The map stays put and stays
                    pannable — replacing it with a paragraph would take the
                    chips away with it. */}
                {mappableTotal > 0 && mappableCount === 0 && (
                  <div className="absolute top-16 left-1/2 -translate-x-1/2 z-[1000] bg-white rounded-full px-4 py-2 shadow-[0_4px_16px_rgba(15,23,42,0.16)] border border-slate-200">
                    <p className="text-[12px] font-bold text-slate-600">
                      {t('noPlacesMatch', { places: nounMany })}
                    </p>
                  </div>
                )}

                {/* ── Exception inbox, floating top-left (mock parity) ──
                    Grouped by category with real counts, each section
                    collapsible. A row SELECTS — it never teleports the
                    operator out of the map they are reading. */}
                {mappableTotal > 0 && inboxGroups.length > 0 && (
                  <div
                    // The height cap RESERVES the bottom-left corner when the
                    // "Not on the map yet" card is there. Without it a tall
                    // inbox grows straight down over that card and its own
                    // action footer ends up underneath it — verification
                    // caught exactly that: "Open screen" was on screen and
                    // un-clickable.
                    className={`absolute top-[60px] lg:top-3 left-3 z-[1000] w-[304px] max-w-[calc(100%-1.5rem)] ${
                      unmappedLocations.length > 0 ? 'max-h-[calc(100%-14rem)]' : 'max-h-[calc(100%-1.5rem)]'
                    } bg-white rounded-2xl border border-slate-200 shadow-[0_8px_30px_rgb(0,0,0,0.14)] overflow-hidden flex flex-col`}
                    role="group"
                    aria-label={t('exceptionInbox')}
                  >
                    <div className="px-4 py-2.5 border-b border-slate-100 flex items-center gap-2 shrink-0">
                      <Inbox className="w-4 h-4 shrink-0" style={{ color: 'var(--brand-primary, #4f46e5)' }} aria-hidden />
                      <h4 className="text-[12.5px] font-black text-slate-800">{t('exceptionInbox')}</h4>
                      <span className="ml-auto text-[11px] font-black text-slate-400">{fc.inboxAll.length}</span>
                    </div>

                    <div className="flex-1 min-h-0 overflow-y-auto">
                      {inboxGroups.map((g) => {
                        const open = expandedGroups.has(g.kind);
                        const Chevron = open ? ChevronUp : ChevronDown;
                        return (
                          <div key={g.kind}>
                            <button
                              type="button"
                              onClick={() => setExpandedGroups((prev) => {
                                const next = new Set(prev);
                                if (next.has(g.kind)) next.delete(g.kind);
                                else next.add(g.kind);
                                return next;
                              })}
                              aria-expanded={open}
                              className="w-full px-4 py-2 flex items-center gap-2 text-left border-b border-slate-100 hover:bg-slate-50"
                            >
                              <span className="w-2 h-2 rounded-full shrink-0" style={{ background: GROUP_DOT[g.tone] }} aria-hidden />
                              <span className="text-[12px] font-black text-slate-800 flex-1 min-w-0 truncate">{g.label}</span>
                              <span className="text-[11px] font-black text-slate-400 shrink-0">{g.count}</span>
                              <Chevron className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden />
                            </button>
                            {open && g.rows.map((row) => {
                              const key = inboxKeyOf.get(row)!;
                              const on = selectedRowKey === key;
                              const lines = atlasRowLines(row, t);
                              return (
                                <button
                                  key={key}
                                  type="button"
                                  onClick={() => selectInboxRow(row, key)}
                                  aria-pressed={on}
                                  className={`relative w-full pl-4 pr-3 py-2 flex items-center gap-2 text-left border-b border-slate-100 ${on ? '' : 'hover:bg-slate-50'}`}
                                  style={on ? { background: 'color-mix(in srgb, var(--brand-primary, #4f46e5) 9%, white)' } : undefined}
                                >
                                  {/* Three sides + a width — never all four (a
                                      four-side inline object serializes to the
                                      `inset` shorthand). */}
                                  {on && (
                                    <span
                                      className="absolute top-0 bottom-0 left-0 w-[3px]"
                                      style={{ background: 'var(--brand-primary, #4f46e5)' }}
                                      aria-hidden
                                    />
                                  )}
                                  <span className="flex-1 min-w-0">
                                    <span className="block text-[12.5px] font-bold text-slate-900 truncate">{lines.title}</span>
                                    <span className="block text-[11px] font-semibold text-slate-500 truncate">{lines.sub}</span>
                                  </span>
                                  {lines.age && (
                                    <span className={`shrink-0 text-[11px] font-black ${INBOX_AGE_TONE[row.kind]}`}>{lines.age}</span>
                                  )}
                                </button>
                              );
                            })}
                            {open && g.hidden > 0 && (
                              <p className="px-4 py-1.5 text-[10.5px] font-bold text-slate-400 border-b border-slate-100">
                                {t('more', { count: g.hidden })}
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {/* Detail footer — what is selected, what we actually
                        know about its timing, and the two things to do. */}
                    {selectedRow && (() => {
                      const lines = atlasRowLines(selectedRow, t);
                      const pushable = !!selectedRow.screenId
                        && (selectedRow.kind === 'content-behind' || selectedRow.kind === 'push-stale' || selectedRow.kind === 'not-painting');
                      return (
                        <div className="px-4 py-3 border-t border-slate-200 bg-slate-50/80 shrink-0">
                          <p className="text-[12.5px] font-black text-slate-900 truncate">
                            {selectedRow.screenName ?? lines.title}
                            {lines.age && (
                              <span className={`ml-2 ${INBOX_AGE_TONE[selectedRow.kind]}`}>{lines.age}</span>
                            )}
                          </p>
                          <p className="text-[11px] font-semibold text-slate-500 mt-0.5 line-clamp-2">
                            {selectedTiming ?? selectedRow.detail}
                          </p>
                          <div className="mt-2.5 flex items-center gap-2">
                            {pushable && (
                              <InboxResyncButton screenId={selectedRow.screenId!} />
                            )}
                            {selectedRow.screenId ? (
                              <button
                                type="button"
                                onClick={() => openScreen(selectedRow, selectedRow.screenId!)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-[11.5px] font-bold text-slate-600 hover:bg-slate-50"
                              >
                                <MonitorPlay className="w-3.5 h-3.5" aria-hidden />
                                {t('openScreen')}
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => enter(selectedRow, selectedRow.path)}
                                disabled={!!switchingId}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-[11.5px] font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-60"
                              >
                                {t('openPlace', { place: nounOne })}
                                <ArrowRight className="w-3.5 h-3.5" aria-hidden />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                )}

                {/* ── Selected location, floating top-right (mock parity) ── */}
                {selectedLocation && (() => {
                  const tone = locationTone(selectedLocation);
                  const panel = buildLocationPanel(selectedLocation, tone, t);
                  const ringColor = TONE_HEX[tone];
                  const city = parseCityState(selectedAddress);
                  const lastPush = lastPushByTenant.get(selectedLocation.tenantId);
                  const mine = screensByTenant.get(selectedLocation.tenantId) ?? [];
                  const place = placeById.get(selectedLocation.tenantId);
                  return (
                    <div
                      className="absolute top-[60px] lg:top-[60px] right-3 z-[1000] w-[372px] max-w-[calc(100%-1.5rem)] max-h-[calc(100%-4.75rem)] bg-white rounded-2xl border border-slate-200 shadow-[0_8px_30px_rgb(0,0,0,0.16)] overflow-hidden flex flex-col"
                      role="group"
                      aria-label={t('details', { name: selectedLocation.name })}
                    >
                      <div className="px-4 py-2.5 border-b border-slate-100 flex items-center gap-2 shrink-0">
                        <Building2 className="w-4 h-4 shrink-0" style={{ color: 'var(--brand-primary, #4f46e5)' }} aria-hidden />
                        <h4 className="text-[12.5px] font-black text-slate-800">{t('selectedLocation')}</h4>
                        <button
                          type="button"
                          onClick={() => setSelectedTenantId(null)}
                          aria-label={t('close')}
                          className="ml-auto w-7 h-7 -mr-1 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 focus:ring-2 focus:ring-indigo-300 outline-none shrink-0"
                        >
                          <X className="w-3.5 h-3.5" aria-hidden />
                        </button>
                      </div>

                      <div className="flex-1 min-h-0 overflow-y-auto">
                        {/* Identity — the same logo disc + status ring the pin
                            draws, so the panel and the pin are the same object. */}
                        <div className="px-4 pt-3.5 pb-3 flex items-center gap-3">
                          <span
                            className="w-14 h-14 rounded-full bg-white flex items-center justify-center shrink-0 overflow-hidden"
                            style={{ border: `3px solid ${ringColor}` }}
                            aria-hidden
                          >
                            {logoUrl ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img src={logoUrl} alt="" className="w-10 h-10 object-contain rounded-full" />
                            ) : (
                              <span className="text-[15px] font-black" style={{ color: 'var(--brand-primary, #4f46e5)' }}>
                                {initialsOf(selectedLocation.name)}
                              </span>
                            )}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-[19px] leading-tight font-black text-slate-900 truncate" title={selectedLocation.name}>
                              {selectedLocation.name}
                            </span>
                            {city && <span className="block text-[12.5px] font-semibold text-slate-400 truncate">{city}</span>}
                            <span className="mt-0.5 inline-flex items-center gap-1.5">
                              <span className="w-2 h-2 rounded-full" style={{ background: ringColor }} aria-hidden />
                              <span className="text-[12.5px] font-bold" style={{ color: ringColor }}>{panel.statusLabel}</span>
                            </span>
                          </span>
                        </div>

                        {/* The fix — first thing under the name, so an alert
                            that opens this card lands ON the problem. Shared
                            with the Screens map. */}
                        {place && (
                          <MapPlaceFix
                            ref={fixRef}
                            screens={place.screens}
                            emergencyGap={place.emergencyGap != null}
                            onOpenScreen={(id) => openScreen(selectedLocation, id)}
                            onFixEmergency={() => enter(selectedLocation, 'settings/emergency')}
                            now={gradedAt}
                          />
                        )}

                        <dl className="px-4 pb-3 border-t border-slate-100 pt-2.5 space-y-2">
                          <PanelStat Icon={MonitorPlay} label={t('screens')}>
                            {panel.screensTotal === 0 ? '—' : (
                              // Every count is `gradeMapScreen` (via the row) —
                              // the same verdicts the tiles below print.
                              <>
                                {([
                                  ['playing', panel.screensCurrent, 'text-emerald-600'],
                                  ['syncing', panel.screensSyncing, 'text-slate-500'],
                                  ['behind', panel.screensBehind, 'text-amber-600'],
                                  ['noPicture', panel.screensNoPicture, 'text-rose-600'],
                                  ['offline', panel.screensOffline, 'text-rose-600'],
                                  ['unconfirmed', panel.screensUnconfirmed, 'text-slate-500'],
                                ] as const)
                                  .filter(([key, n]) => n > 0 || key === 'playing')
                                  .map(([key, n, cls], i) => (
                                    <span key={key}>
                                      {i > 0 && <span className="text-slate-300"> · </span>}
                                      <span className={cls}>{tMap(`panel.${key}`, { count: n })}</span>
                                    </span>
                                  ))}
                              </>
                            )}
                          </PanelStat>
                          <PanelStat Icon={CreditCard} label={t('lastContentChange')}>
                            {lastPush ? (
                              <>
                                {clockTime(lastPush, dateLocale)}
                                <span className="text-slate-300"> · </span>
                                <span className="font-semibold text-slate-400">{timeAgo(lastPush, t, dateLocale)}</span>
                              </>
                            ) : <span className="text-slate-300">—</span>}
                          </PanelStat>
                          {/* The mock's row here is "Push latency (p95)". We do
                              not measure latency, so this row reports the truth
                              we DO hold: which delivery path the screens are on. */}
                          <PanelStat Icon={Send} label={t('col.push')}>
                            {panel.push === 'live' ? <span className="text-emerald-600">{t('live')}</span>
                              : panel.push === 'slow' ? <span className="text-amber-600">{t('slowUpdates')}</span>
                                : <span className="text-slate-300">—</span>}
                          </PanelStat>
                          <PanelStat
                            Icon={ShieldCheck}
                            label={t('emergencyCache')}
                            sub={panel.screensTotal > 0 ? t('cachedOf', { n: panel.emergencyCached, total: panel.screensTotal }) : undefined}
                          >
                            {panel.readiness === 'READY' ? <span className="text-emerald-600">{t('ready')}</span>
                              : panel.readiness === 'NEEDS_ATTENTION' ? <span className="text-amber-600">{t('gaps')}</span>
                                : panel.readiness === 'NOT_CONFIGURED' ? <span className="text-rose-600">{t(`alertBlock.${panel.alertBlock ?? 'offline'}`)}</span>
                                : panel.readiness === 'DISABLED' ? <span className="text-slate-500">{t('pill.off')}</span>
                                  : <span className="text-slate-300">—</span>}
                          </PanelStat>
                        </dl>

                        {/* Screens strip — the mock's tile row. */}
                        {mine.length > 0 && (
                          <div className="border-t border-slate-100">
                            <div className="px-4 pt-2.5 pb-1.5 flex items-center gap-2">
                              <h5 className="text-[12px] font-black text-slate-800">{t('screens')}</h5>
                              <button
                                type="button"
                                onClick={() => enter(selectedLocation, 'screens')}
                                disabled={!!switchingId}
                                className="ml-auto text-[11.5px] font-black hover:underline underline-offset-2 disabled:opacity-60"
                                style={{ color: 'var(--brand-primary, #4f46e5)' }}
                              >
                                {t('viewAllCount', { count: mine.length })}
                              </button>
                            </div>
                            <div className="px-4 pb-3 grid grid-cols-3 gap-2">
                              {mine.slice(0, ATLAS_SCREEN_TILES).map((s) => {
                                const graded = mapScreenById.get(s.id);
                                const st = graded
                                  ? mapStateLabel(graded.grade)
                                  : { label: tMap('tile.unconfirmed'), note: null, ...MAP_STATE_STYLE.unconfirmed };
                                const preview = previewForScreen(s);
                                return (
                                  <button
                                    key={s.id}
                                    type="button"
                                    onClick={() => openScreen(selectedLocation, s.id)}
                                    title={st.note ? `${s.name} — ${st.note}` : t('tileOpen', { name: s.name })}
                                    data-map-state={graded?.grade.state}
                                    className="text-left min-w-0"
                                  >
                                    <span className="block aspect-video rounded-lg overflow-hidden border border-slate-200 relative bg-slate-100">
                                      {preview?.website ? (
                                        <WebsitePreviewThumb url={preview.url} name={preview.name} className="w-full h-full" />
                                      ) : preview ? (
                                        // eslint-disable-next-line @next/next/no-img-element
                                        <img src={preview.url} alt="" loading="lazy" className="w-full h-full object-contain" />
                                      ) : (
                                        // NEVER a fake screenshot: a brand-tinted
                                        // plate says "this is the screen", not
                                        // "this is what is on it".
                                        <span
                                          className="w-full h-full flex items-center justify-center px-1.5 text-center"
                                          style={{ background: 'color-mix(in srgb, var(--brand-primary, #4f46e5) 10%, white)' }}
                                        >
                                          <span className="text-[9.5px] font-black leading-tight line-clamp-2" style={{ color: 'var(--brand-primary, #4f46e5)' }}>
                                            {s.name}
                                          </span>
                                        </span>
                                      )}
                                    </span>
                                    <span className="mt-1 flex items-center gap-1 min-w-0">
                                      <st.Icon className={`w-3 h-3 shrink-0 ${st.cls}`} aria-hidden />
                                      <span className="text-[10.5px] font-black text-slate-800 truncate">{s.name}</span>
                                    </span>
                                    <span className={`block text-[9px] font-black uppercase tracking-wider ${st.cls}`}>{st.label}</span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>

                      <div className="px-4 py-3 border-t border-slate-100 shrink-0">
                        <button
                          type="button"
                          onClick={() => enter(selectedLocation, worstPath(selectedLocation))}
                          disabled={!!switchingId}
                          className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl text-[12.5px] font-bold text-white disabled:opacity-60 disabled:cursor-wait"
                          style={{ background: 'var(--brand-primary, #4f46e5)' }}
                        >
                          {switchingId === selectedLocation.tenantId && (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden />
                          )}
                          {t('openPlace', { place: nounOne })} →
                        </button>
                      </div>
                    </div>
                  );
                })()}

                {/* ── Not on the map yet, floating bottom-left ────────── */}
                {mappableTotal > 0 && unmappedLocations.length > 0 && (
                  <div
                    className="absolute bottom-3 left-3 z-[1000] w-[288px] max-w-[calc(100%-1.5rem)] bg-white rounded-2xl border border-slate-200 shadow-[0_8px_30px_rgb(0,0,0,0.14)] px-4 py-3"
                    role="group"
                    aria-label={t('unmapped.aria')}
                  >
                    <button
                      type="button"
                      onClick={() => setUnmappedOpen((open) => !open)}
                      aria-expanded={unmappedOpen}
                      aria-controls={unmappedListId}
                      className="w-full flex items-center gap-1.5 text-left text-[12px] font-black text-slate-800"
                    >
                      {t('unmapped.title')}
                      <span className="font-black text-slate-400">{unmappedLocations.length}</span>
                      {unmappedOpen ? <ChevronUp className="w-3.5 h-3.5 ml-auto" aria-hidden /> : <ChevronDown className="w-3.5 h-3.5 ml-auto" aria-hidden />}
                    </button>
                    <ul id={unmappedListId} hidden={!unmappedOpen} className="mt-1.5 space-y-1.5 max-h-32 overflow-y-auto">
                      {unmappedLocations.map(({ row, hasAddress }) => (
                        <li key={row.tenantId} className="min-w-0">
                          <span className="block text-[12px] font-bold text-slate-800 truncate">{row.name}</span>
                          {hasAddress ? (
                            <span className="block text-[11px] font-semibold text-slate-400">
                              {t('unmapped.notLocated')}
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => enter(row, 'settings')}
                              disabled={!!switchingId}
                              className="text-[11px] font-black hover:underline underline-offset-2 disabled:opacity-60"
                              style={{ color: 'var(--brand-primary, #4f46e5)' }}
                            >
                              {t('unmapped.add')}
                            </button>
                          )}
                          {hasAddress && (
                            <button
                              type="button"
                              onClick={() => enter(row, 'settings')}
                              disabled={!!switchingId}
                              className="text-[11px] font-black hover:underline underline-offset-2 disabled:opacity-60"
                              style={{ color: 'var(--brand-primary, #4f46e5)' }}
                            >
                              {t('unmapped.review')}
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Live summary of the whole scope — counts filter the map,
                    each alert row opens its location's fix. It steps aside
                    while a location card is open (both float bottom-right
                    and the card's fix is the next step); closing the card
                    brings it back. The phone copy below the map stays. */}
                {mappableTotal > 0 && !selectedLocation && (
                  <FleetLiveSummary
                    summary={liveSummary}
                    filter={atlasFilter}
                    onFilter={setAtlasFilter}
                    onAlert={onSummaryAlert}
                    className="hidden lg:block absolute bottom-3 right-3 z-[1000] w-[300px] max-w-[calc(100%-1.5rem)] bg-white rounded-2xl border border-slate-200 shadow-[0_8px_30px_rgb(0,0,0,0.14)] px-4 py-3"
                  />
                )}
              </LocationMapSurface>
              {mappableTotal > 0 && (
                <FleetLiveSummary
                  summary={liveSummary}
                  filter={atlasFilter}
                  onFilter={setAtlasFilter}
                  onAlert={onSummaryAlert}
                  className={`${CARD} lg:hidden px-4 py-3`}
                />
              )}
            </div>
          ) : (
            <>
              {/* The owner's window is 1325px wide, which leaves this table about
                  700px. Until the page reaches its full width (105rem) the cells
                  are tighter, the trend is smaller, the pin steps aside and long
                  sentences wrap, so all nine columns stay on screen in en, es
                  and zh; only a narrower window scrolls sideways. */}
              <div className="px-4 sm:px-5 lg:pl-4 lg:pr-1 min-[105rem]:px-5 lg:overflow-x-auto">
                <table className="block lg:table w-full lg:min-w-[600px] text-left" aria-label={t('table.aria')}>
                  <thead className="hidden lg:table-header-group">
                    <tr className="text-[11.5px] font-semibold break-keep text-slate-500 border-y border-slate-100">
                      <th className="px-2 lg:px-1 min-[105rem]:px-2 py-2.5 font-semibold">{t('col.location')}</th>
                      <th className="px-2 lg:px-1 min-[105rem]:px-2 py-2.5 font-semibold">{t('screens')}</th>
                      <th className="px-2 lg:px-1 min-[105rem]:px-2 py-2.5 font-semibold">{t('col.content')}</th>
                      <th className="px-2 lg:px-1 min-[105rem]:px-2 py-2.5 font-semibold"><span className="sr-only">{t('col.trend')}</span></th>
                      <th className="px-2 lg:px-1 min-[105rem]:px-2 py-2.5 font-semibold">{t('col.push')}</th>
                      <th className="px-2 lg:px-1 min-[105rem]:px-2 py-2.5 font-semibold" title={t('cacheHint')}>{t('col.cache')}</th>
                      <th className="px-2 lg:px-1 min-[105rem]:px-2 py-2.5 font-semibold">{t('col.emergency')}</th>
                      <th className="px-2 lg:px-1 min-[105rem]:px-2 py-2.5 font-semibold">{t('col.lastChange')}</th>
                      <th className="px-2 lg:px-1 min-[105rem]:px-2 py-2.5" aria-label={t('col.actions')} />
                    </tr>
                  </thead>
                  <tbody className="block lg:table-row-group relative">
                    {visible.length === 0 && (
                      <tr><td colSpan={9} className="px-2 py-4 text-sm font-semibold text-slate-400">{t('noPlaceMatches', { place: nounOne })}</td></tr>
                    )}
                    {visible.map((row) => {
                      const worst = worstLine(row, t);
                      const cachePct = row.screensTotal > 0
                        ? Math.round((row.emergencyCached / row.screensTotal) * 100)
                        : 0;
                      const cacheGrade = cachePct >= 90 ? 'good' : cachePct >= 60 ? 'fair' : 'low';
                      const lastPush = lastPushByTenant.get(row.tenantId);
                      const expanded = expandedLocations.has(row.tenantId);
                      const detailCell = `${expanded ? 'block' : 'hidden'} lg:table-cell min-w-0 px-2 lg:px-1 min-[105rem]:px-2 py-1.5 lg:py-3`;
                      return (
                        <tr
                          key={row.tenantId}
                          onClick={() => enter(row, worstPath(row))}
                          className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:table-row border-b border-slate-100 lg:border-slate-50 last:border-b-0 hover:bg-slate-50/70 cursor-pointer text-[13px] lg:text-[12px] min-[105rem]:text-[13px] font-bold py-2 lg:py-0"
                        >
                          <td className="block lg:table-cell min-w-0 px-2 lg:px-1 min-[105rem]:px-2 py-1 lg:py-3 col-start-1 row-start-1 col-span-2 lg:col-span-1 pr-12 lg:pr-1 min-[105rem]:pr-2 relative">
                            <div className="flex items-center gap-2">
                              <MapPin className="w-4 h-4 text-slate-400 shrink-0 lg:hidden min-[105rem]:block" aria-hidden />
                              <div className="min-w-0">
                                <div className="text-slate-900 flex items-center gap-2 lg:gap-x-1.5 lg:gap-y-0 lg:flex-wrap min-[105rem]:flex-nowrap min-[105rem]:gap-2">
                                  <button type="button" onClick={(event) => { event.stopPropagation(); enter(row, worstPath(row)); }} className="min-w-0 text-left break-words focus-visible:underline">{row.name}</button>
                                  {row.isSelf && <span className="text-[9px] font-black uppercase tracking-wider text-slate-400 border border-slate-200 rounded px-1 py-0.5 shrink-0">{t('hq')}</span>}
                                  {row.pendingApprovals > 0 && (
                                    <span className="text-[9.5px] font-black rounded-full px-1.5 py-0.5 text-white shrink-0" style={{ background: 'var(--brand-primary, #6366f1)' }}>
                                      {row.pendingApprovals}
                                    </span>
                                  )}
                                </div>
                                {worst && <div className={`hidden lg:block text-[11px] leading-snug font-bold ${worst.cls}`}>{worst.text}</div>}
                                <button type="button" aria-expanded={expanded} aria-label={t('detailsFor', { name: row.name })} onClick={event => {
                                  event.stopPropagation();
                                  setExpandedLocations(current => { const next = new Set(current); if (next.has(row.tenantId)) next.delete(row.tenantId); else next.add(row.tenantId); return next; });
                                }} className="lg:hidden flex items-center gap-1 min-h-9 text-[11px] font-medium text-slate-500">
                                  <span>{row.hasScreens ? t('onlineOf', { n: row.screensOnline, total: row.screensTotal }) : t('noScreensYet')}{worst && row.hasScreens ? ` · ${worst.text}` : ''}</span>
                                  <ChevronDown className={`w-3.5 h-3.5 shrink-0 ${expanded ? 'rotate-180' : ''}`} aria-hidden />
                                </button>
                              </div>
                            </div>
                          </td>
                          <td className={`${detailCell} text-slate-900 whitespace-nowrap`}><span className="block lg:hidden text-[10px] font-semibold text-slate-500 mb-1">{t('screens')}</span>
                            <span className={row.screensOffline > 0 ? 'text-amber-600' : ''}>{row.screensOnline}</span>
                            <span className="text-slate-300">/{row.screensTotal}</span>
                          </td>
                          <td className={detailCell}><span className="block lg:hidden text-[10px] font-semibold text-slate-500 mb-1">{t('col.content')}</span>
                            {!row.hasScreens ? <StatusCell tone="muted">—</StatusCell>
                              : row.contentBehind > 0
                                ? <StatusCell tone="bad">{t('behindCount', { count: row.contentBehind })}</StatusCell>
                                : <StatusCell tone="ok">{t('upToDate')}</StatusCell>}
                          </td>
                          <td className={detailCell}><span className="block lg:hidden text-[10px] font-semibold text-slate-500 mb-1">{t('col.trend')}</span>
                            <Sparkline series={pulse?.locations?.[row.tenantId]} />
                          </td>
                          <td className={detailCell}><span className="block lg:hidden text-[10px] font-semibold text-slate-500 mb-1">{t('col.push')}</span>
                            {!row.hasScreens ? <StatusCell tone="muted">—</StatusCell>
                              : row.pushStale > 0
                                ? <StatusCell tone="warn" title={t('degradedHint', { count: row.pushStale })}>{t('degraded')}</StatusCell>
                                : <StatusCell tone="ok">{t('live')}</StatusCell>}
                          </td>
                          <td className={detailCell}><span className="block lg:hidden text-[10px] font-semibold text-slate-500 mb-1">{t('col.cache')}</span>
                            {!row.hasScreens ? <StatusCell tone="muted">—</StatusCell> : (
                              <StatusCell
                                tone={cacheGrade === 'good' ? 'ok' : 'warn'}
                                title={t('cacheTitle', { n: row.emergencyCached, total: row.screensTotal, hint: t('cacheHint') })}
                              >
                                {t(`cache.${cacheGrade}`, { pct: cachePct })}
                              </StatusCell>
                            )}
                          </td>
                          <td className={detailCell}><span className="block lg:hidden text-[10px] font-semibold text-slate-500 mb-1">{t('col.emergency')}</span>
                            {!row.hasScreens ? <StatusCell tone="muted">—</StatusCell> : (<>
                              {row.readiness === 'READY' && <StatusCell tone="ok">{t('ready')}</StatusCell>}
                              {row.readiness === 'NEEDS_ATTENTION' && <StatusCell tone="warn">{t('gaps')}</StatusCell>}
                              {row.readiness === 'NOT_CONFIGURED' && <StatusCell tone="bad" wrap>{t(`alertBlock.${row.alertBlock ?? 'offline'}`)}</StatusCell>}
                              {row.readiness === 'DISABLED' && <StatusCell tone="muted">{t('pill.off')}</StatusCell>}
                              {row.readiness === 'UNKNOWN' && <StatusCell tone="muted">—</StatusCell>}
                            </>)}
                          </td>
                          <td className={`${detailCell} whitespace-nowrap`}><span className="block lg:hidden text-[10px] font-semibold text-slate-500 mb-1">{t('col.lastChange')}</span>
                            {lastPush ? (
                              <>
                                <div className="text-slate-900">{clockTime(lastPush, dateLocale)}</div>
                                <div className="text-[11px] font-semibold text-slate-400">{timeAgo(lastPush, t, dateLocale)}</div>
                              </>
                            ) : <span className="text-slate-300">—</span>}
                          </td>
                          <td className="block lg:table-cell min-w-0 px-2 lg:px-1 min-[105rem]:px-2 py-1 lg:py-3 text-right col-start-2 row-start-1 justify-self-end lg:static relative -ml-12 lg:ml-0">
                            {switchingId === row.tenantId ? (
                              <Loader2 className="w-4 h-4 text-slate-400 animate-spin inline-block" aria-hidden />
                            ) : (
                              <span className="relative inline-block">
                                <button
                                  type="button"
                                  ref={(el) => { rowMenuRefs.current[row.tenantId] = el; }}
                                  aria-label={t('moreActionsFor', { name: row.name })}
                                  aria-expanded={menuFor === row.tenantId}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setMenuFor((v) => (v === row.tenantId ? null : row.tenantId));
                                  }}
                                  className="min-w-11 min-h-11 lg:min-w-6 min-[105rem]:min-w-8 lg:min-h-7 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                                >
                                  <MoreHorizontal className="w-4 h-4" aria-hidden />
                                </button>
                                <AnchoredMenu
                                  anchorRef={{ current: rowMenuRefs.current[row.tenantId] ?? null }}
                                  open={menuFor === row.tenantId}
                                  width={176}
                                  ariaLabel={t('actionsFor', { name: row.name })}
                                >
                                  {/* This page closes on any window click; a click inside the
                                      panel must not reach it (same containment the old span had). */}
                                  <span className="block" onClick={(e) => e.stopPropagation()}>
                                    <button
                                      type="button"
                                      onClick={() => { setMenuFor(null); enter(row, worstPath(row)); }}
                                      className="w-full px-3.5 py-2 text-[12.5px] font-bold text-slate-700 hover:bg-slate-50 text-left block"
                                    >
                                      {t('openPlace', { place: nounOne })}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => { setMenuFor(null); enter(row, 'screens'); }}
                                      className="w-full px-3.5 py-2 text-[12.5px] font-bold text-slate-700 hover:bg-slate-50 text-left border-t border-slate-100 block"
                                    >
                                      {t('viewScreens')}
                                    </button>
                                  </span>
                                </AnchoredMenu>
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="px-5 py-3 mt-auto flex items-center gap-3 flex-wrap">
                {placeCount > 0 && (
                  <p className="text-[12px] font-semibold text-slate-400">
                    {t('showing', { shown: countPlaces(visible), total: placeCount, places: n(placeCount) })}
                  </p>
                )}
                <button
                  type="button"
                  onClick={() => fleet.root && enter({ tenantId: fleet.root.id, slug: fleet.root.slug }, 'screens')}
                  className="ml-auto inline-flex items-center gap-1.5 text-[12.5px] font-black hover:underline underline-offset-2"
                  style={{ color: 'var(--brand-primary, #4f46e5)' }}
                >
                  {t('viewAllPlaces', { places: nounMany })} <ArrowRight className="w-3.5 h-3.5" aria-hidden />
                </button>
              </div>
            </>
          )}
        </div>
        )}

        {/* Recent activity. In map mode the Atlas takes the full width (see
            the grid above) and this card follows BELOW it, full-width — a
            column beside a hero map is exactly what the mock does not do,
            but hiding activity outright lost real information (operator,
            2026-08-31: "when you go to map mode it hides activities
            completely"). */}
        <div className={`${CARD} flex flex-col`}>
          <div className="px-5 pt-4 pb-3">
            <h3 className="text-[17px] font-black text-slate-900">{t('activity.title')}</h3>
          </div>
          {activity && activity.length > 0 ? (
            <ul className="border-t border-slate-100">
              {activity.map((row, i) => (
                <li key={`${row.at}:${i}`} className="border-b border-slate-100 last:border-b-0 px-5 py-2.5 flex items-start gap-3">
                  <span
                    className="w-8 h-8 rounded-full flex items-center justify-center shrink-0"
                    style={{
                      background: 'color-mix(in srgb, var(--brand-primary, #6366f1) 12%, white)',
                      color: 'var(--brand-primary, #4f46e5)',
                    }}
                    aria-hidden
                  >
                    <Zap className="w-3.5 h-3.5" />
                  </span>
                  <span className="flex-1 min-w-0">
                    <span className="block text-[12.5px] font-bold text-slate-900 truncate">{row.title}</span>
                    {row.detail && (
                      <span className="block text-[11.5px] font-medium text-slate-400 truncate">{row.detail}</span>
                    )}
                  </span>
                  <span className="text-[11.5px] font-semibold text-slate-400 shrink-0">{activityStamp(row.at, t, undefined, dateLocale)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <div className="px-5 pb-5 border-t border-slate-100 pt-4">
              <p className="text-[12.5px] font-semibold text-slate-400">
                {t('activity.empty', { places: nounMany })}
              </p>
            </div>
          )}
          <div className="px-5 py-3 border-t border-slate-100 mt-auto">
            <button
              type="button"
              // The classic activity column below is hidden under Fleet
              // Command (operator: "you have recent activity twice") — the
              // full trail lives on the audit page.
              onClick={() => { window.location.href = `/${fleet.root?.slug ?? ''}/audit`; }}
              className="inline-flex items-center gap-1.5 text-[12.5px] font-black hover:underline underline-offset-2"
              style={{ color: 'var(--brand-primary, #4f46e5)' }}
            >
              {t('activity.viewAll')} <ArrowRight className="w-3.5 h-3.5" aria-hidden />
            </button>
          </div>
        </div>
      </div>

      {proofDeployment && (
        <ProofDrawer
          deployment={proofDeployment}
          screens={proofScreens}
          locationNoun={{ one: nounOne, many: nounMany }}
          onClose={closeProof}
        />
      )}

    </section>
  );
}
