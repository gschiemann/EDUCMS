"use client";

/**
 * /[schoolId]/screens — Calm Operations v3.
 * away (2026-08-31).
 *
 * Design contract: scratch/design/screens-menu/SCREEN-OPERATIONS-V3-DESIGN-HANDOFF.md.
 * This file is the data layer for the Screens page; every pixel of the
 * surface lives in `components/screens/v3/`. The classic page and its
 * switcher were retired on 2026-09-14 (Greg: "dump classic view … make sure
 * we aren't missing anything, then kill it") after a capability audit —
 * `docs/research/2026-09-14-greg-test-updates/15-classic-vs-v3-screens-audit.md`
 * — and the ports it named (empty groups, synced playback, pair-into-group,
 * per-screen location, frame-lock status, IP address).
 */

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, Loader2, QrCode, Wifi, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  usePlaylists, useSchedules, useScreenGroups, useScreens, useFleet, useFleetOperations,
  useUpdateScreenGroup, useUpdateScreenLocation, useDistrictReadiness,
} from '@/hooks/use-api';
import { emergencyGapOf } from '@/components/fleet-map/mapAlerts';
import { apiFetch } from '@/lib/api-client';
import { useBranding } from '@/lib/branding-context';
import { useUIStore } from '@/store/ui-store';
import { useOverlayLock } from '@/hooks/use-overlay-lock';
import { useDeployedBundle } from '@/hooks/use-deployed-bundle';
import { CompanyScreenAtlas } from '@/components/screens/CompanyScreenAtlas';
import { LocationFilter } from '@/components/screens/LocationFilter';
import { ScreenLocationAtlas } from '@/components/screens/ScreenLocationAtlas';
import { ReturnToFleetBanner } from '@/components/screens/ReturnToFleetBanner';
import { PairReturnBanner } from '@/components/screens/PairReturnBanner';
import { PAIR_PARAM, RETURN_PARAM, goBackAfterPair, safeReturnTo } from '@/lib/pair-return';
import { useParams } from 'next/navigation';
import { ScreenPinPrompt } from '@/components/screens/ScreenPinPrompt';
import { ScreenLocationModal } from '@/components/screens/ScreenLocationModal';
import type { DisplayScheduleTargetRef } from '@/components/screens/DisplayScheduleModal';
import { ScreenOperationsV3, type ScreensViewMode } from '@/components/screens/v3/ScreenOperationsV3';
import type { FilterKey, OpsScreen } from '@/components/screens/v3/screenOps';
import { SeatLimitNotice, isPairBillingError, type PairBillingError } from '@/components/billing/SeatLimitNotice';

/**
 */
const FloorPlansView = dynamic(
  () => import('@/components/screens/FloorPlansView').then((m) => m.FloorPlansView),
  {
    ssr: false,
    loading: () => (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="w-6 h-6 animate-spin text-slate-400" />
      </div>
    ),
  },
);
const DisplayScheduleModal = dynamic(
  () => import('@/components/screens/DisplayScheduleModal').then((m) => m.DisplayScheduleModal),
  { ssr: false, loading: () => null },
);
const ScheduledRestartModal = dynamic(
  () => import('@/components/screens/ScheduledRestartModal').then((m) => m.ScheduledRestartModal),
  { ssr: false, loading: () => null },
);
const ConnectScreenCard = dynamic(
  () => import('@/components/screens/ConnectScreenCard').then((m) => m.ConnectScreenCard),
  { ssr: false, loading: () => null },
);

/** Portrait/landscape from a free-text resolution. */
function orientationFromResolution(res?: string | null): 'portrait' | 'landscape' {
  if (!res) return 'landscape';
  const m = res.match(/(\d{2,5})\s*[x×]\s*(\d{2,5})/i);
  if (!m) return 'landscape';
  const w = parseInt(m[1], 10);
  const h = parseInt(m[2], 10);
  if (!w || !h) return 'landscape';
  return h > w ? 'portrait' : 'landscape';
}

export default function ScreensPage() {
  const t = useTranslations();
  const branding = useBranding();
  const userRole = useUIStore((s) => s.user?.role);
  const authToken = useUIStore((s) => s.token);
  const currentTenantId = useUIStore((s) => s.user?.tenantId);
  const [scope, setScope] = useState<'local' | 'company'>('local');
  const [locationIds, setLocationIds] = useState<string[]>([]);
  const canReadCompany = userRole === 'SUPER_ADMIN' || userRole === 'DISTRICT_ADMIN';
  const fleetQuery = useFleet({ enabled: canReadCompany, refetchInterval: false });
  const isCorporate = canReadCompany && (fleetQuery.data?.locations?.length ?? 0) > 1;
  const companyMode = canReadCompany && scope === 'company';
  const companyQuery = useFleetOperations({ enabled: companyMode });
  const companyFleet = companyQuery.data;
  const companyLocations = useMemo(() => (companyFleet?.locations ?? []).filter((l) => locationIds.length === 0 || locationIds.includes(l.id)), [companyFleet, locationIds]);
  // Mirrors the API's own @RequireRoles set for display control — a control a
  // role can never use must not render enabled for that role. Every write this
  // page can reach (pair, refresh-web, screen PUT, orientation, force-update,
  // delete, screen-group CRUD) carries exactly this decorator set, so this is
  // the ONLY write gate the v3 surface needs. It replaced a second
  // `isViewer` (RESTRICTED_VIEWER-only) gate that left CONTRIBUTORs looking at
  // enabled buttons the API answers with 403.
  const canControlDisplay =
    userRole === 'SUPER_ADMIN' || userRole === 'DISTRICT_ADMIN' || userRole === 'SCHOOL_ADMIN';
  // This location's emergency readiness, for the map's "Emergency gaps" chip and
  // alert (2026-10-12) — the same report the organisation map grades, which
  // for a single location is its own one row. Admin-only server-side; any
  // other role reads no gap (unknown is never a gap).
  const readinessQuery = useDistrictReadiness({ enabled: canControlDisplay && !companyMode });
  const ownReadiness = readinessQuery.data?.schools.find((s) => s.isSelf) ?? null;


  // ── deep links, read once and stripped (§7 + the dashboard's link) ──
  const [deepLinkGroupId, setDeepLinkGroupId] = useState<string | null>(null);
  const [deepLinkScreenId, setDeepLinkScreenId] = useState<string | null>(null);
  const [deepLinkFilter, setDeepLinkFilter] = useState<FilterKey | null>(null);
  const [viewMode, setViewMode] = useState<ScreensViewMode>('list');
  const changeScope = (value: 'local' | 'company') => {
    setScope(value); setDeepLinkScreenId(null); setDeepLinkGroupId(null);
    if (viewMode === 'floor') setViewMode('list');
    const params = new URLSearchParams(window.location.search);
    if (value === 'company') params.set('scope', value);
    else { params.delete('scope'); params.delete('location'); }
    window.history.replaceState(null, '', window.location.pathname + (params.size ? `?${params}` : ''));
  };
  const changeLocation = (ids: string[]) => {
    setLocationIds(ids); setDeepLinkScreenId(null); setDeepLinkGroupId(null);
    const params = new URLSearchParams(window.location.search);
    params.set('scope', 'company');
    params.delete('location');
    ids.forEach((id) => params.append('location', id));
    window.history.replaceState(null, '', window.location.pathname + `?${params}`);
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const sp = new URLSearchParams(window.location.search);
      if (sp.get('scope') === 'company') setScope('company');
      setLocationIds([...new Set(sp.getAll('location').filter((id) => id && id !== 'all'))]);
      const id = sp.get('screen');
      const groupId = sp.get('group');
      if (groupId) { setDeepLinkGroupId(groupId); setViewMode('list'); }
      // `?filter=attention` — how a dashboard exception link asks this page to
      // land on the problem set (handoff §7). Tell the lead before dashboard
      // links adopt it; nothing links here with it yet.
      const f = sp.get('filter');
      const v = sp.get('view');
      if (v === 'map' || v === 'floor' || v === 'list') setViewMode(v);
      if (f === 'attention' || f === 'content-behind' || f === 'push-delayed' || f === 'offline') {
        setDeepLinkFilter(f);
      }
      if (id) setDeepLinkScreenId(id);
      if (!id && !f && !v && !groupId) return;
      // The screen id is consumed by whichever surface renders; strip only
      // what we've taken so back/refresh never re-opens a drawer.
      sp.delete('filter');
      sp.delete('view');
      sp.delete('screen');
      sp.delete('group');
      const qs = sp.toString();
      window.history.replaceState(null, '', window.location.pathname + (qs ? `?${qs}` : ''));
    } catch { /* malformed URL — the list still renders */ }
    // Runs once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── local data and optional company inspection ──────
  const screensQuery = useScreens({ enabled: !companyMode });
  const groupsQuery = useScreenGroups({ enabled: !companyMode });
  const schedulesQuery = useSchedules({ enabled: !companyMode });
  const playlistsQuery = usePlaylists({ enabled: !companyMode });
  const updateLocation = useUpdateScreenLocation();
  const updateGroup = useUpdateScreenGroup();

  const screens = useMemo<OpsScreen[]>(() => companyMode
    ? (companyFleet?.screens ?? []).filter((screen) => locationIds.length === 0 || locationIds.includes(screen.sourceTenant?.id ?? '')).map((screen) => ({
      ...screen, screenGroup: screen.screenGroup ? { ...screen.screenGroup, name: `${screen.sourceTenant?.name ?? 'Location'} · ${screen.screenGroup.name}` } : null,
    }))
    : ((screensQuery.data as OpsScreen[] | undefined) ?? []), [companyMode, companyFleet, locationIds, screensQuery.data]);
  const groups = useMemo(
    () => ((companyMode ? (companyFleet?.operations.groups ?? []).filter((g) => locationIds.length === 0 || locationIds.includes(g.tenantId)) : ((groupsQuery.data as any[] | undefined) ?? [])).map((g) => ({
      id: g.id, name: companyMode ? `${g.sourceTenant?.name ?? 'Location'} · ${g.name}` : g.name, address: g.address ?? null, syncMode: g.syncMode ?? null,
      // 2026-09-16 — server-derived "any screen here is frame-locked". Only
      // the calibration entry reads it; the sync SETTING lives on the playlist.
      syncActive: g.syncActive ?? null,
      latitude: g.latitude ?? null, longitude: g.longitude ?? null,
    }))),
    [groupsQuery.data, companyMode, companyFleet, locationIds],
  );

  // ── deployed page bundle — the reference every row is graded on.
  // Fetched ONCE on mount, no interval (the app-wide StaleBundleWatcher owns
  // mid-session deploys). A null identity grades every row 'unknown', which is
  // silence — never a fleet-wide "out of date" accusation.
  //
  // 2026-09-21: `bundleId` rides alongside the SHA and is what rows are graded
  // on when both sides report one — it is the identity the player actually
  // reloads on, so "on the published version" stops being false on every
  // commit that could not change a downloaded byte.
  const deployed = useDeployedBundle();

  // 2026-09-14: the location-readiness read fed only the Screens page's
  // assurance strip; the strip is gone (Greg: unactionable), so the page no
  // longer fetches readiness — the Overview pill owns that verdict.

  // ── modals the v3 surface raises but does not own ────────────────
  const [locationModal, setLocationModal] = useState<{ id: string; name: string; address?: string | null } | null>(null);
  const [groupLocationModal, setGroupLocationModal] = useState<{ id: string; name: string; address?: string | null } | null>(null);
  const [displayScheduleTarget, setDisplayScheduleTarget] = useState<DisplayScheduleTargetRef | null>(null);
  const [scheduledRestartTarget, setScheduledRestartTarget] = useState<{ id: string; name: string } | null>(null);

  // ── pair modal ──────────────────────────────────────────────────
  const [showPairModal, setShowPairModal] = useState(false);
  useOverlayLock(showPairModal);
  const [pairCode, setPairCode] = useState('');
  const [pairName, setPairName] = useState('');
  const [pairGroupId, setPairGroupId] = useState('');
  const [pairing, setPairing] = useState(false);
  const [pairError, setPairError] = useState('');
  // 2026-10-11 — a billing limit on pairing (full plan / trial) gets a one-tap fix inline.
  const [pairBillingError, setPairBillingError] = useState<PairBillingError | null>(null);
  // 2026-12-11 — arrived from "Put on a screen" with no screen paired
  // (lib/pair-return.ts): open the pair dialog, and go back to finish once a
  // screen is paired. Read once from the URL on mount; only a same-location
  // path is honoured.
  const pageParams = useParams<{ schoolId?: string }>();
  const [pairReturnTo, setPairReturnTo] = useState<string | null>(null);
  const [pairRequested, setPairRequested] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const q = new URLSearchParams(window.location.search);
    const back = safeReturnTo(q.get(RETURN_PARAM), pageParams?.schoolId || '');
    if (back) setPairReturnTo(back);
    if (q.get(PAIR_PARAM) === '1') setPairRequested(true);
    // Once, on arrival — a later param change is not a new arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // The pair dialog opens only for a role that can pair here (the same gate
  // as the page's own Pair buttons): a CONTRIBUTOR who followed the link
  // gets the banner's way back, never a dialog the API answers with 403.
  // Waits for the role to load; opens once.
  useEffect(() => {
    if (!pairRequested || !canControlDisplay || companyMode) return;
    setPairRequested(false);
    setShowPairModal(true);
  }, [pairRequested, canControlDisplay, companyMode]);
  const [showQrForScan, setShowQrForScan] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState('');
  useEffect(() => {
    if (!showQrForScan || !pairCode.trim()) { setQrDataUrl(''); return; }
    const payload = typeof window !== 'undefined'
      ? `${window.location.origin}/pair?code=${encodeURIComponent(pairCode.trim().toUpperCase())}`
      : pairCode.trim().toUpperCase();
    let cancelled = false;
    // The QR encoder is ~50 KB and only ever runs when the operator taps
    // "Scan with phone" — import it then, not on every Screens page load.
    import('qrcode')
      .then((m) => m.default.toDataURL(payload, { width: 220, margin: 1 }))
      .then((url) => { if (!cancelled) setQrDataUrl(url); })
      .catch(() => { if (!cancelled) setQrDataUrl(''); });
    return () => { cancelled = true; };
  }, [showQrForScan, pairCode]);

  const refetchAll = useCallback(() => {
    if (companyMode) { companyQuery.refetch(); return; }
    screensQuery.refetch();
    groupsQuery.refetch();
  }, [screensQuery, groupsQuery, companyQuery, companyMode]);

  const handlePairScreen = async () => {
    if (!pairCode.trim()) return;
    setPairing(true);
    setPairError('');
    setPairBillingError(null);
    try {
      await apiFetch('/screens/pair', {
        method: 'POST',
        body: JSON.stringify({
          pairingCode: pairCode.trim().toUpperCase(),
          name: pairName.trim() || undefined,
          screenGroupId: pairGroupId || undefined,
        }),
      });
      setShowPairModal(false);
      setPairCode('');
      setPairName('');
      setPairGroupId('');
      if (pairReturnTo) { goBackAfterPair(pairReturnTo); return; }
      refetchAll();
    } catch (e: any) {
      if (isPairBillingError(e)) setPairBillingError({ code: e.code, body: e.body });
      else setPairError(e.message || t('pairPhone.invalidCode'));
    } finally {
      setPairing(false);
    }
  };

  /** Preview URL — the admin JWT rides the FRAGMENT so it never reaches a log. */
  const buildPreviewHref = useCallback(
    (screen: OpsScreen) => {
      if (screen.sourceTenant && screen.sourceTenant.id !== currentTenantId) return null;
      const base = typeof window !== 'undefined' ? `${window.location.origin}/player` : '/player';
      const q = new URLSearchParams({
        deviceId: screen.deviceFingerprint ?? '',
        preview: '1',
        orientation: orientationFromResolution(screen.resolution),
      });
      return `${base}?${q.toString()}${authToken ? `#t=${encodeURIComponent(authToken)}` : ''}`;
    },
    [authToken, currentTenantId],
  );

  return (
    <>
      {/* Child location → one click back up to the parent's fleet view. */}
      <ReturnToFleetBanner />
      {pairReturnTo && <PairReturnBanner returnTo={pairReturnTo} canPair={canControlDisplay && !companyMode} />}
      {/* 2026-12-05 — no screen PIN set: ask an org admin to set one. */}
      <ScreenPinPrompt />

      <ScreenOperationsV3
        key={companyMode ? 'company' : 'local'}
        scopeSlot={isCorporate || companyMode ? (
          <div className="flex flex-wrap items-center gap-3">
            <div className="inline-flex bg-slate-100 rounded-xl p-1 border border-slate-200" role="group" aria-label={t('screensOps.scopeAria')}>
              {(['local', 'company'] as const).map((value) => <button key={value} type="button" aria-pressed={scope === value}
                onClick={() => changeScope(value)}
                className={`px-3 py-2 text-xs font-bold rounded-lg ${scope === value ? 'bg-white shadow-sm text-slate-800' : 'text-slate-500'}`}>
                {value === 'local' ? t('screensOps.scopeLocal') : t('screensOps.scopeCompany')}
              </button>)}
            </div>
            {companyMode && <p className="text-xs text-slate-500">{t('screensOps.companyReadOnly')}</p>}
            {companyMode && <LocationFilter locations={companyFleet?.locations ?? fleetQuery.data?.locations ?? []} value={locationIds} onChange={changeLocation} />}
          </div>
        ) : null}
        screens={screens}
        groups={groups}
        schedules={companyMode ? companyFleet?.operations.schedules ?? [] : (schedulesQuery.data as any[]) ?? []}
        playlists={companyMode ? companyFleet?.operations.playlists ?? [] : (playlistsQuery.data as any[]) ?? []}
        deployedSha={deployed.sha}
        deployedBundleId={deployed.bundleId}
        deployedHistory={deployed.history}
        isLoading={companyMode ? companyQuery.isLoading : screensQuery.isLoading || groupsQuery.isLoading}
        isError={companyMode ? companyQuery.isError : screensQuery.isError || groupsQuery.isError}
        onRetry={refetchAll}
        canControl={canControlDisplay && !companyMode}
        controlDisabledReason={companyMode ? t('screensOps.companyReadOnlyReason') : undefined}
        viewMode={viewMode}
        onViewMode={setViewMode}
        deepLinkGroupId={deepLinkGroupId}
        deepLinkScreenId={deepLinkScreenId}
        deepLinkFilter={deepLinkFilter}
        onPairScreen={(groupId) => {
          setShowPairModal(true);
          setPairCode(''); setPairName(''); setPairGroupId(groupId ?? ''); setPairError('');
        }}
        onSetScreenLocation={(s) => setLocationModal(s)}
        onSetGroupLocation={(g) => setGroupLocationModal(g)}
        onOpenDisplaySchedule={(target) => setDisplayScheduleTarget(target)}
        onOpenScheduledRestart={(g) => setScheduledRestartTarget(g)}
        onChanged={refetchAll}
        buildPreviewHref={buildPreviewHref}
        renderMap={(visible, navigation) => companyMode && !companyFleet ? (
          <div role="status" className="rounded-2xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">
            {companyQuery.isError ? <>{t('screensOps.companyLoadError')} <button type="button" onClick={refetchAll} className="font-bold underline">{t('screensOps.tryAgain')}</button></> : t('screensOps.companyLoading')}
          </div>
        ) : companyMode && companyFleet ? (
          <CompanyScreenAtlas fleet={companyFleet} locations={companyLocations} screens={visible} rows={navigation.rows} isFiltered={navigation.isFiltered}
            logoUrl={branding?.logoUrl ?? null} deployedSha={deployed.sha} deployedBundleId={deployed.bundleId} deployedHistory={deployed.history}
            onOpenScreen={navigation.onOpenScreen} onLocationList={(id) => { changeLocation([id]); navigation.onList(); }} />
        ) : (
          <ScreenLocationAtlas screens={visible} rows={navigation.rows} groups={groups}
            logoUrl={branding?.logoUrl ?? null} onOpenScreen={navigation.onOpenScreen} onList={navigation.onList}
            deployedSha={deployed.sha} deployedBundleId={deployed.bundleId} deployedHistory={deployed.history}
            locationName={ownReadiness?.name ?? branding?.displayName ?? ''}
            emergencyGap={emergencyGapOf(ownReadiness?.verdict, screens.length > 0)} />
        )}
        floorSlot={companyMode ? null : <FloorPlansView embedded />}
        connectSlot={
          <ConnectScreenCard
            pairedCount={screens.length}
            playerUrl={typeof window !== 'undefined' ? `${window.location.origin}/player` : '/player'}
            pairDisabled={!canControlDisplay || companyMode}
            onPairScreen={() => {
              setShowPairModal(true);
              setPairCode(''); setPairName(''); setPairGroupId(''); setPairError('');
            }}
          />
        }
      />

      {/* ─── Pair screen ─────────────────────────────────────── */}
      {showPairModal && (
        <div className="fixed top-0 right-0 bottom-0 left-0 bg-black/50 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={t('screens.pairScreen')}>
          <button className="absolute top-0 right-0 bottom-0 left-0 cursor-default" aria-label={t('screens.closeDialog')} onClick={() => setShowPairModal(false)} />
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-6 relative z-10 max-h-[92vh] overflow-y-auto">
            <div className="flex justify-between items-center mb-4">
              <h2 className="text-lg font-bold text-slate-800 flex items-center gap-2">
                <Wifi className="w-5 h-5 text-emerald-600" aria-hidden /> {t('screens.pairModalTitle')}
              </h2>
              <button onClick={() => setShowPairModal(false)} aria-label={t('screens.closeDialog')} className="text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" aria-hidden />
              </button>
            </div>
            <p className="text-sm text-slate-500 mb-3">{t('screens.pairModalSubtitle')}</p>
            {/* No code on the display yet = the player app is not installed.
                The same installer the Connect-a-screen card offers. */}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- a file download behind a redirect route, not a page */}
            <a
              href="/download/player"
              data-testid="pair-player-app-link"
              className="mb-5 flex items-center gap-2 min-h-[44px] px-3 rounded-xl border border-slate-200 bg-slate-50 text-sm font-semibold text-slate-700 hover:bg-white"
            >
              <Download className="w-4 h-4 shrink-0 text-slate-500" aria-hidden />
              <span className="min-w-0">{t('screens.pairModalGetApp')}</span>
            </a>
            <div className="space-y-4">
              <div>
                <label htmlFor="pair-code-input" className="block text-xs font-semibold text-slate-600 mb-1.5">{t('screens.pairingCode')}</label>
                <input
                  spellCheck={false}
                  id="pair-code-input"
                  autoFocus
                  value={pairCode}
                  onChange={(e) => setPairCode(e.target.value.toUpperCase())}
                  placeholder={t('screens.pairingCodePlaceholder')}
                  maxLength={6}
                  className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-center text-2xl font-mono font-bold tracking-[0.3em] outline-none focus:ring-2 focus:ring-emerald-500 uppercase"
                  onKeyDown={(e) => e.key === 'Enter' && handlePairScreen()}
                />
              </div>
              <div>
                <label htmlFor="pair-name-input" className="block text-xs font-semibold text-slate-600 mb-1.5">{t('screens.screenNameOptional')}</label>
                <input
                  id="pair-name-input"
                  value={pairName}
                  onChange={(e) => setPairName(e.target.value)}
                  placeholder={t('screens.screenNamePlaceholder')}
                  className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
              <div>
                <label htmlFor="pair-group-select" className="block text-xs font-semibold text-slate-600 mb-1.5">{t('screens.assignToGroup')}</label>
                <select
                  id="pair-group-select"
                  value={pairGroupId}
                  onChange={(e) => setPairGroupId(e.target.value)}
                  className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm outline-none focus:ring-2 focus:ring-emerald-500"
                >
                  <option value="">{t('screens.noGroupAssignLater')}</option>
                  {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                </select>
              </div>
              {pairBillingError && <SeatLimitNotice error={pairBillingError} onRetry={handlePairScreen} />}
              {pairError && (
                <div className="bg-red-50 border border-red-200 rounded-lg px-4 py-2">
                  <p className="text-sm text-red-600 font-medium">{pairError}</p>
                </div>
              )}
              <button
                onClick={handlePairScreen}
                disabled={pairing || pairCode.length < 6}
                className="w-full py-3 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold rounded-xl flex items-center justify-center gap-2"
              >
                {pairing ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> : <Wifi className="w-4 h-4" aria-hidden />}
                {pairing ? t('screens.pairing') : t('screens.pairScreenBtn')}
              </button>
              <button
                type="button"
                onClick={() => setShowQrForScan((v) => !v)}
                disabled={pairCode.length < 4}
                className="w-full py-2 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-700 text-sm font-semibold rounded-xl flex items-center justify-center gap-2"
                aria-expanded={showQrForScan}
                data-testid="scan-instead-button"
              >
                <QrCode className="w-4 h-4" aria-hidden />
                {showQrForScan ? t('screens.hideQr') : t('screens.scanWithPhone')}
              </button>
              {showQrForScan && qrDataUrl && (
                <div className="flex flex-col items-center gap-2 border border-slate-200 rounded-xl p-4" data-testid="pair-qr-container">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={qrDataUrl} alt={t('screensOps.pairQrAlt')} width={220} height={220} />
                  <p className="text-xs text-slate-500 text-center">
                    {t.rich('screensOps.pairQrHint', { code: (chunks) => <code className="font-mono">{chunks}</code> })}
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {locationModal && (
        <ScreenLocationModal
          screenName={locationModal.name}
          currentAddress={locationModal.address}
          onClose={() => setLocationModal(null)}
          onSave={async (body) => {
            await updateLocation.mutateAsync({ id: locationModal.id, ...body });
            refetchAll();
          }}
        />
      )}
      {groupLocationModal && (
        <ScreenLocationModal
          screenName={groupLocationModal.name}
          currentAddress={groupLocationModal.address}
          onClose={() => setGroupLocationModal(null)}
          onSave={async (body) => {
            await updateGroup.mutateAsync({ id: groupLocationModal.id, ...body });
            refetchAll();
          }}
        />
      )}
      {displayScheduleTarget && (
        <DisplayScheduleModal
          target={displayScheduleTarget}
          readOnly={!canControlDisplay}
          onClose={() => setDisplayScheduleTarget(null)}
        />
      )}
      {scheduledRestartTarget && (
        <ScheduledRestartModal
          target={scheduledRestartTarget}
          readOnly={!canControlDisplay}
          onClose={() => setScheduledRestartTarget(null)}
        />
      )}
    </>
  );
}
