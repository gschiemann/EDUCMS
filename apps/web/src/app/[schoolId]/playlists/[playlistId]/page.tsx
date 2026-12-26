"use client";

/**
 * /[schoolId]/playlists/[playlistId] — the durable playlist workspace.
 *
 * The handoff's §6.8: the old detail view was `selectedId` inside the list
 * page, so refresh, Back and copy-link all lost it. This route fixes exactly
 * that. `?tab=content|screens|schedule` addresses the section, and
 * a tab change is a history REPLACE — flipping between tabs should not fill
 * the operator's Back button with four steps before they reach the library.
 *
 * Data layer only: presentation lives in components/playlists/v1/, and Content
 * + Publishing mount the preserved classic editor (see PlaylistWorkspace's
 * header for why).
 */

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { Loader2 } from 'lucide-react';
import { useParams, useRouter } from 'next/navigation';
import {
  usePlaylistDelivery, usePlaylists, useRefreshWeb, useSchedules,
  useScreenGroups, useScreens, useSetPlaylistActive, useSetPlaylistSync,
  useSetPlaylistScreenActive, useRemovePlaylistScreen, useToggleSchedule, useUpdateSchedule,
} from '@/hooks/use-api';
import { useUIStore } from '@/store/ui-store';
import { appAlert, appConfirm } from '@/components/ui/app-dialog';
import { apiFetch } from '@/lib/api-client';
import type { VideoOptimization } from '@/hooks/use-video-optimization';
import {
  PlaylistWorkspace, resolveWorkspaceTab, type WorkspaceTab,
} from '@/components/playlists/v1/PlaylistWorkspace';
import { AddScreensDialog } from '@/components/playlists/v1/PlaylistDialogs';
import { askScreenConflicts } from '@/components/playlists/v1/conflictPrompt';
import { usePlaylistWords } from '@/components/playlists/v1/playlistWords';
import { startPlaylist } from '@/components/playlists/v1/startPlaylist';
import {
  buildPlaylistRow, deriveDeliveryFromScreens, derivePlaybackCopyStates, describeScreenConflicts, findScreenConflicts,
  isTimeLimited, pauseEverywhereCopy, resolveTargetScreenIds, FALLBACK_TIER_PRIORITY,
  summarizeDelivery, summarizeDeliveryPayload, overlayCurrentScreenHealth, DELIVERY_UNAVAILABLE, PUSH_GRACE_MS,
  type OpsGroupRef, type OpsPlaylistRef, type OpsScheduleRef, type OpsScreenRef,
} from '@/components/playlists/v1/playlistOps';
import { allKnown, knownFromQuery } from '@/components/playlists/v1/replacingRules';

/** The editor is the classic page; lazy so the library never pays for it. */
const ClassicPlaylistsPage = dynamic(() => import('../ClassicPlaylistsPage'), {
  ssr: false,
  loading: () => (
    <div className="flex items-center justify-center py-16">
      <Loader2 className="w-6 h-6 animate-spin" style={{ color: 'var(--brand-primary, #6366f1)' }} />
    </div>
  ),
});
const InlineDownloadButton = dynamic(
  () => import('../ClassicPlaylistsPage').then((m) => m.InlineDownloadButton),
  { ssr: false, loading: () => null },
);

export default function PlaylistWorkspacePage() {
  const tx = useTranslations('playlistsPage.alerts');
  const params = useParams<{ schoolId: string; playlistId: string }>();
  const router = useRouter();
  const schoolId = params?.schoolId || '';
  const playlistId = params?.playlistId || '';
  const currentUser = useUIStore((s) => s.user);
  const isViewer = currentUser?.role === 'RESTRICTED_VIEWER';
  const t = useTranslations();
  const { say } = usePlaylistWords();
  // "Keep screens in sync" (2026-09-16) — moved off the screen group's ⋮ menu.
  const setPlaylistSync = useSetPlaylistSync();

  // ── ?tab= is the section (§3). Read once, then kept in sync by replace. ──
  const [tab, setTabState] = useState<WorkspaceTab>('content');
  const [tabReady, setTabReady] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const v = new URLSearchParams(window.location.search).get('tab');
      // `resolve`, not `is`: ?tab=publishing and ?tab=delivery are the names
      // these sections had before 2026-09-16, and a saved link must still land
      // on the section it meant rather than quietly on Content.
      const resolved = resolveWorkspaceTab(v);
      if (resolved) setTabState(resolved);
    } catch { /* malformed URL — content is the default */ }
    setTabReady(true);
  }, []);
  const setTab = useCallback((next: WorkspaceTab) => {
    setTabState(next);
    if (typeof window === 'undefined') return;
    try {
      const sp = new URLSearchParams(window.location.search);
      if (next === 'content') sp.delete('tab'); else sp.set('tab', next);
      const qs = sp.toString();
      // REPLACE, not push: three tabs should not become three Back presses
      // between the operator and the library.
      window.history.replaceState(null, '', window.location.pathname + (qs ? `?${qs}` : ''));
    } catch { /* the tab still switched */ }
  }, []);

  // ── data ──
  const playlistsQuery = usePlaylists();
  const queryClient = useQueryClient();
  const schedulesQuery = useSchedules();
  const screensQuery = useScreens();
  const groupsQuery = useScreenGroups();
  const deliveryQuery = usePlaylistDelivery(playlistId, { enabled: tab === 'screens' });
  const setPlaylistActive = useSetPlaylistActive();
  const refreshWeb = useRefreshWeb();
  const setScreenActive = useSetPlaylistScreenActive();
  // Launch QA U15 — "Keep both" demotes an always-on pin to the fallback tier.
  const updateSchedule = useUpdateSchedule();
  const toggleSchedule = useToggleSchedule();
  const removeScreen = useRemovePlaylistScreen();

  /**
   * Take one screen off this playlist. Greg, 2026-09-16: "how do i delete
   * screens out of the playlist?" — you could not. The power switch only
   * PAUSED, and the only removal was deleting a whole schedule from the
   * Schedule tab, which drops every screen in that window.
   *
   * Confirmed first: this deletes a rule and takes content off a physical
   * screen. The kebab only offers it for a screen with its own rule — one
   * reached through a group would take the whole group with it.
   */
  const handleRemoveScreen = useCallback(async (screenId: string, screenName: string) => {
    // Removing a screen whose 1080p copy is preparing also cancels that
    // publish — said out loud, never silently (rule 16).
    const preparing = playbackByScreenRef.current.get(screenId)?.state === 'preparing';
    const ok = await appConfirm({
      title: t('playlistsPage.removeScreenTitle', { name: screenName }),
      message: t('playlistsPage.removeScreenMessage', { name: screenName })
        + (preparing ? ` ${t('playlistsPage.removeScreenCancelsCopy')}` : ''),
      confirmLabel: t('playlistsPage.removeScreenConfirm'),
      cancelLabel: tx('cancel'),
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await removeScreen.mutateAsync({ playlistId, screenId });
    } catch (err: any) {
      await appAlert({
        title: tx('couldntRemoveThatScreen'),
        message: err?.message || t('playlistsPage.refreshTryAgain'),
        tone: 'danger',
      });
    }
  }, [removeScreen, playlistId, t, tx]);
  const [refreshingScreenId, setRefreshingScreenId] = useState<string | null>(null);

  /**
   * "Add screens" (Greg, 2026-09-16, pointing at the create wizard's Step 3:
   * "when i hit add screens it should pull up this menu for me to add more
   * screens to my playlist").
   *
   * It opens THAT picker — the wizard's own component — not the Publish to
   * Screens sheet this button used to reach. The sheet is a screen picker with
   * a schedule window attached, which is right for a first publish and wrong
   * for "add one more screen"; routing here through it also meant a tab switch
   * to un-hide the editor it renders inside. The dialog is portaled, so no tab
   * has to move.
   */
  const [addScreensOpen, setAddScreensOpen] = useState(false);
  const handleAddScreens = useCallback(() => setAddScreensOpen(true), []);

  const playlists = useMemo(() => ((playlistsQuery.data as any[] | undefined) ?? []), [playlistsQuery.data]);
  const schedules = useMemo(() => ((schedulesQuery.data as OpsScheduleRef[] | undefined) ?? []), [schedulesQuery.data]);
  const screens = useMemo(() => ((screensQuery.data as OpsScreenRef[] | undefined) ?? []), [screensQuery.data]);
  const groups = useMemo(() => ((groupsQuery.data as OpsGroupRef[] | undefined) ?? []), [groupsQuery.data]);

  const playlist = useMemo(() => playlists.find((p) => p.id === playlistId), [playlists, playlistId]);
  // The Add-screens dialog's inputs, as values that can say "not known yet".
  const screensKnown = useMemo(() => knownFromQuery(screensQuery, (d) => d as OpsScreenRef[]), [screensQuery]);
  const groupsKnown = useMemo(() => knownFromQuery(groupsQuery, (d) => d as OpsGroupRef[]), [groupsQuery]);
  const schedulesKnown = useMemo(() => knownFromQuery(schedulesQuery, (d) => d as OpsScheduleRef[]), [schedulesQuery]);
  const playlistsKnown = useMemo(() => knownFromQuery(playlistsQuery, (d) => d as OpsPlaylistRef[]), [playlistsQuery]);
  // Template “Put on a screen” opens Content with the existing screen picker.
  // Consume once after the actual playlist and signed-in user have loaded.
  useEffect(() => {
    if (!playlist || !currentUser || typeof window === 'undefined') return;
    const sp = new URLSearchParams(window.location.search);
    if (sp.get('addScreens') !== '1') return;
    sp.delete('addScreens');
    const qs = sp.toString();
    window.history.replaceState(null, '', window.location.pathname + (qs ? `?${qs}` : ''));
    if (!isViewer && !playlist.isProtected && !playlist.isEmergency) setAddScreensOpen(true);
  }, [playlist, currentUser, isViewer]);
  const mySchedules = useMemo(
    () => schedules.filter((s) => s.playlistId === playlistId),
    [schedules, playlistId],
  );
  const preparingMedia = mySchedules.some((s) => s.pendingMedia && !s.pendingMediaError);
  /**
   * Which screens' switches are NOT a plain on/off right now: a 1080p copy
   * preparing (the switch cancels), failed (the switch retries), or a GROUP
   * rule preparing (the switch waits). Rule 16, 2026-09-26.
   */
  const playbackByScreen = useMemo(
    () => derivePlaybackCopyStates(mySchedules, groups, screens),
    [mySchedules, groups, screens],
  );
  // The remove handler is declared above the data it needs (hooks order), so
  // it reads the current map through a ref.
  const playbackByScreenRef = useRef(playbackByScreen);
  playbackByScreenRef.current = playbackByScreen;
  const playbackAssetIds = useMemo(() => [...new Set(((playlist?.items as any[]) ?? [])
    .map((item) => item?.asset?.id)
    .filter((id): id is string => typeof id === 'string'))].slice(0, 200), [playlist]);
  const playbackJobs = useQuery({
    queryKey: ['playlist-playback-preparation', playlistId, playbackAssetIds.join(',')],
    queryFn: () => apiFetch<{ items: Array<VideoOptimization & { assetId: string }> }>(
      `/assets/optimization?ids=${encodeURIComponent(playbackAssetIds.join(','))}`,
    ),
    enabled: preparingMedia && playbackAssetIds.length > 0,
    refetchInterval: preparingMedia ? 5_000 : false,
    retry: false,
  });
  const wasPreparing = useRef(false);
  useEffect(() => {
    if (wasPreparing.current && !preparingMedia) {
      void queryClient.invalidateQueries({ queryKey: ['playlists'] });
      void queryClient.invalidateQueries({ queryKey: ['assets'] });
    }
    wasPreparing.current = preparingMedia;
  }, [preparingMedia, queryClient]);
  const playbackProgress = useMemo(() => {
    const jobs = playbackJobs.data?.items ?? [];
    const active = jobs.filter((job) => job.status === 'queued' || job.status === 'running');
    // A single encoder reports a real percentage. Averaging unrelated jobs
    // would imply a precise playlist-wide percentage that we do not have.
    return active.length === 1 && typeof active[0].progress === 'number' ? active[0].progress : null;
  }, [playbackJobs.data]);

  const row = useMemo(() => {
    if (!playlist) return null;
    const assetNames = ((playlist.items as any[]) ?? [])
      .map((it) => it?.asset?.originalName)
      .filter((n: unknown): n is string => typeof n === 'string');
    return buildPlaylistRow({
      playlist, schedules: mySchedules, screens, groups, now: new Date(), assetNames,
    });
  }, [playlist, mySchedules, screens, groups]);

  const targetScreens = useMemo(() => {
    const ids = new Set(resolveTargetScreenIds(mySchedules, groups, screens));
    return screens.filter((s) => ids.has(s.id));
  }, [mySchedules, groups, screens]);

  /**
   * The Screens tab's rows. Resolved here because this is the only place that
   * holds the rules AND the groups.
   *
   * A screen's own per-screen rule is what its power switch may touch. A screen
   * reached only through a GROUP rule has no rule of its own, so the switch is
   * disabled and says which group owns it — switching that rule would take
   * every screen in the group dark, which is not what "turn this screen off"
   * means to anyone.
   */
  const screenRows = useMemo(() => {
    const groupById = new Map(groups.map((g) => [g.id, g]));
    const own = new Map<string, { id: string; active: boolean }>();
    const via = new Map<string, { name: string; active: boolean }>();
    for (const s of mySchedules) {
      const active = s.isActive !== false;
      if (s.screenId) own.set(s.screenId, { id: s.id, active });
      if (s.screenGroupId) {
        const g = groupById.get(s.screenGroupId);
        const members = g?.screens ?? screens.filter((sc) => sc.screenGroupId === s.screenGroupId);
        for (const m of members) {
          if (m?.id) via.set(m.id, { name: g?.name || tx('itsGroup'), active });
        }
      }
    }
    return targetScreens.map((s) => {
      const mine = own.get(s.id);
      const grouped = via.get(s.id);
      return {
        id: s.id,
        name: s.name || s.id,
        online: s.status === 'ONLINE',
        scheduleId: mine?.id ?? null,
        viaGroupName: mine ? null : (grouped?.name ?? null),
        active: mine?.active ?? grouped?.active ?? true,
        playback: playbackByScreen.get(s.id) ?? null,
      };
    });
  }, [targetScreens, mySchedules, groups, screens, playbackByScreen, tx]);

  /**
   * The power button on a screen row (2026-09-19).
   *
   * Greg: "we add the group when creating the playlist so that its easy to add
   * them all at once but after its created its up to the user if the want to
   * disable a screen from a playlist". So it works on EVERY row now, including
   * the ones that are only here through a group — the server splits that group
   * rule so one screen changes and the rest keep playing.
   *
   * Switching a screen ON is a FIFTH door onto "one screen, two playlists" —
   * the four that already ask (add screens, publish, new playlist, turn a
   * playlist on) would be pointless if this one did not. Same rule, same
   * prompt, same time-awareness. What differs is how the other playlist is
   * stood down: on THIS SCREEN ONLY, through the same playlist-scoped door.
   * The older doors toggle the competitor's whole rule, which for a group rule
   * blanks it on every screen in the group — more than "Replace on 1 screen"
   * ever promised.
   *
   * Declared down here, below the data it closes over and above the early
   * return, because a hook that lands under a return is a crash, not a lint.
   */
  const handleToggleScreen = useCallback(async (screenId: string, screenName: string, next: boolean) => {
    try {
      // Switching OFF a screen whose 1080p copy is preparing CANCELS that
      // publish (the server clears the held rule). Confirmed, and named for
      // what it is — the same words as the header's button (rule 16).
      if (!next && playbackByScreen.get(screenId)?.state === 'preparing') {
        const ok = await appConfirm({
          title: t('playlistsPage.stopCancelPublishScreenTitle', { name: screenName }),
          message: t('playlistsPage.stopCancelPublishScreenMessage', { name: screenName }),
          confirmLabel: t('playlistsPage.stopCancelPublish'),
          cancelLabel: tx('cancel'),
          tone: 'danger',
        });
        if (!ok) return;
      }
      if (next) {
        // The question below is only true when every list it reads really
        // arrived. Unknown (loading, failed, or failed again) is not "nothing
        // plays there": say so, refetch, and switch nothing on.
        const known = allKnown({ screens: screensKnown, groups: groupsKnown, schedules: schedulesKnown, playlists: playlistsKnown });
        if (known.state !== 'ready') {
          if (known.state === 'failed') known.retry();
          await appAlert({
            title: t('playlistsPage.switchOnUncheckedTitle', { name: screenName }),
            message: t('playlistsPage.switchOnUncheckedMessage'),
            tone: 'warn',
          });
          return;
        }
        const screen = screens.find((sc) => sc.id === screenId);
        const reaches = mySchedules.filter(
          (sc) => sc.screenId === screenId
            || (!!sc.screenGroupId && sc.screenGroupId === (screen as any)?.screenGroupId),
        );
        const conflicts = findScreenConflicts({
          targetScreenIds: [screenId],
          windows: reaches.map((sc) => ({ daysOfWeek: sc.daysOfWeek, timeStart: sc.timeStart, timeEnd: sc.timeEnd })),
          // Launch QA U15 — when every rule of this playlist on that screen
          // covers only part of the time, an always-on playlist there is kept
          // as the fallback for the other hours rather than switched off.
          limited: reaches.length > 0 && reaches.every((sc) => isTimeLimited(sc)),
          excludePlaylistId: playlistId,
          playlists: playlists as any,
          schedules,
          screens,
          groups,
        });
        const prompt = describeScreenConflicts(conflicts, playlist?.name || 'this playlist', 'switch-on', {
          t: (key: string, values?: Record<string, string | number>) => t(`playlistConflict.${key}`, values as never),
        });
        const answer = await askScreenConflicts(prompt, { cancelLabel: t('playlistConflict.cancel') });
        if (!answer.proceed) return;
        for (const c of conflicts) {
          const kept = answer.replaceAlwaysOn ? [] : (c.fallbackScheduleIds ?? []);
          if (kept.length === 0) {
            await setScreenActive.mutateAsync({ playlistId: c.playlistId, screenId, active: false });
            continue;
          }
          // "Keep both": the always-on playlist stays on this screen for the
          // other hours. This playlist's rule here is a per-screen pin after
          // the switch below, which already outranks any GROUP rule — so a
          // group rule is left exactly as it is and its other screens keep
          // what they show. A pin of the always-on one is demoted to the
          // fallback tier (it rides after this one, effective-schedule.ts key
          // 0, and only fills the gaps); a pin of an overlapping WINDOWED rule
          // of the same playlist is switched off here, as it always was.
          for (const id of c.scheduleIds) {
            const rule = schedules.find((sc) => sc.id === id);
            if (!rule || rule.screenId !== screenId) continue;
            if (kept.includes(id)) await updateSchedule.mutateAsync({ id, priority: FALLBACK_TIER_PRIORITY });
            else await toggleSchedule.mutateAsync(id);
          }
        }
      }
      await setScreenActive.mutateAsync({ playlistId, screenId, active: next });
    } catch (err: any) {
      await appAlert({
        title: next ? tx('couldntStartItOn', { screenName }) : tx('couldntStopItOn', { screenName }),
        message: err?.message || t('playlistsPage.refreshTryAgain'),
        tone: 'danger',
      });
    }
  }, [setScreenActive, updateSchedule, toggleSchedule, playlistId, playlist, playlists, schedules, screens, groups, mySchedules, playbackByScreen, t, screensKnown, groupsKnown, schedulesKnown, playlistsKnown, tx]);

  /**
   * Which delivery source is answering?
   *   • The query has not run yet (tab !== screens) → derive, so the header's
   *     exception summary is still truthful on Content/Publishing.
   *   • The query ran and returned a payload → that is the authority.
   *   • The query ran and returned null → the READ FAILED. Say so (§22.5);
   *     never silently swap in the derivation and present it as deployment
   *     truth, and never fall back to a calm gray.
   */
  // `data.latest != null`, not just `data != null`. The endpoint answers
  // `{latest: null, history: []}` for a playlist that has never been PUSHED —
  // which is not the same as "not on any screen". Treating that as an answer
  // is what let the Screens tab print "Not published" above a screen that was
  // listed, reachable and picture-confirmed (Greg, 2026-09-16). The table has
  // always keyed off `payload?.latest`; now the summary agrees with it.
  const deliveryAnswered =
    deliveryQuery.isFetched && deliveryQuery.data != null && (deliveryQuery.data as any)?.latest != null;
  const deliveryFailed = deliveryQuery.isFetched && deliveryQuery.data == null;
  const deliverySummary = useMemo(() => {
    if (deliveryAnswered && deliveryQuery.data?.latest) {
      const latest = deliveryQuery.data.latest;
      return summarizeDelivery(overlayCurrentScreenHealth(latest.targets, targetScreens), { pushing: latest.acknowledged < latest.targetCount && Date.now() - new Date(latest.createdAt).getTime() < PUSH_GRACE_MS });
    }
    if (deliveryFailed) return DELIVERY_UNAVAILABLE;
    return targetScreens.length > 0
      ? deriveDeliveryFromScreens(targetScreens)
      : summarizeDeliveryPayload({ latest: null, history: [] });
  }, [deliveryAnswered, deliveryFailed, deliveryQuery.data, targetScreens]);

  /** §19.2 — exact reach in the confirmation, before anything is disabled. */
  const handlePauseEverywhere = useCallback(async () => {
    if (!row) return;
    // While a 1080p copy is preparing this button reads "Stop and cancel
    // publish", so its confirmation says what is cancelled, not just paused.
    const copy = preparingMedia
      ? {
          title: t('playlistsPage.stopCancelPublishTitle', { name: row.name }),
          message: t('playlistsPage.stopCancelPublishMessage', { rules: mySchedules.length, screens: row.reach.screens }),
          confirmLabel: t('playlistsPage.stopCancelPublish'),
        }
      : pauseEverywhereCopy(row.name, row.reach, mySchedules.length, say);
    const ok = await appConfirm({
      title: copy.title,
      message: copy.message,
      confirmLabel: copy.confirmLabel,
      cancelLabel: tx('cancel'),
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await setPlaylistActive.mutateAsync({ id: row.id, active: false });
    } catch (err: any) {
      await appAlert({
        title: tx('couldntPauseThisPlaylist'),
        message: err?.message || t('playlistsPage.refreshTryAgain'),
        tone: 'danger',
      });
    }
  }, [row, mySchedules.length, setPlaylistActive, preparingMedia, t, say, tx]);

  /**
   * The other direction. One press, unless another playlist is on one of these
   * screens: then it asks first (startPlaylist). Pausing keeps its
   * confirmation because that TAKES content off screens.
   */
  const handleResumeEverywhere = useCallback(async () => {
    if (!row) return;
    try {
      const known = allKnown({ screens: screensKnown, groups: groupsKnown, schedules: schedulesKnown, playlists: playlistsKnown });
      if (known.state !== 'ready') {
        if (known.state === 'failed') known.retry();
        await appAlert({
          title: t('playlistsPage.startUncheckedTitle', { name: row.name }),
          message: t('playlistsPage.startUncheckedMessage'),
          tone: 'warn',
        });
        return;
      }
      await startPlaylist({
        lists: known.data,
        playlistId: row.id,
        playlistName: row.name,
        t: (key, values) => t(`playlistConflict.${key}`, values as never),
        cancelLabel: t('playlistConflict.cancel'),
        start: () => setPlaylistActive.mutateAsync({ id: row.id, active: true }),
        ops: {
          setScreenActive: setScreenActive.mutateAsync,
          updateSchedule: updateSchedule.mutateAsync,
          toggleSchedule: toggleSchedule.mutateAsync,
        },
        onStandDownError: (other, err) => appAlert({
          title: t('playlistsPage.startOtherStillOnTitle', { other }),
          message: (err as { message?: string } | null)?.message || t('playlistsPage.refreshTryAgain'),
          tone: 'warn',
        }),
      });
    } catch (err: any) {
      await appAlert({
        title: tx('couldntStartThisPlaylist'),
        message: err?.message || t('playlistsPage.refreshTryAgain'),
        tone: 'danger',
      });
    }
  }, [row, setPlaylistActive, setScreenActive, updateSchedule, toggleSchedule, screensKnown, groupsKnown, schedulesKnown, playlistsKnown, t, tx]);

  const handleRefreshScreen = useCallback(async (screenId: string) => {
    setRefreshingScreenId(screenId);
    try {
      await refreshWeb.mutateAsync({ screenId });
    } catch (err: any) {
      await appAlert({
        title: tx('couldntReachThatScreen'),
        message: err?.message || tx('theRequestWasNotAcceptedTry'),
        tone: 'danger',
      });
    } finally {
      setRefreshingScreenId(null);
    }
  }, [refreshWeb, tx]);

  // Hold the decision until ?tab= has been read — landing on Content and
  // swapping to Screens a frame later is the same first-guess flash the
  // dashboard rollback taught us to refuse.
  if (!tabReady) {
    return (
      <div className="space-y-4" aria-busy="true">
        <div className="h-8 w-64 rounded-lg bg-slate-100 animate-pulse" />
        <div className="h-11 w-full max-w-md rounded-xl bg-slate-100 animate-pulse" />
        <div className="h-[420px] w-full rounded-2xl bg-slate-100 animate-pulse" />
      </div>
    );
  }

  return (
    <>
    <PlaylistWorkspace
      row={row}
      playbackProgress={preparingMedia ? playbackProgress : null}
      loading={playlistsQuery.isLoading}
      notFound={!playlistsQuery.isLoading && !playlistsQuery.isError && !playlist}
      tab={tab}
      onTab={setTab}
      onBack={() => router.push(`/${schoolId}/playlists`)}
      onToggleSync={(next) => setPlaylistSync.mutate({ id: playlistId, sync: next })}
      syncPending={setPlaylistSync.isPending}
      onAddScreens={handleAddScreens}
      screenRows={screenRows}
      onToggleScreen={(screenId, screenName, next) => { void handleToggleScreen(screenId, screenName, next); }}
      onRemoveScreen={(screenId, screenName) => { void handleRemoveScreen(screenId, screenName); }}
      screenActionPending={setScreenActive.isPending || removeScreen.isPending}
      editor={
        <ClassicPlaylistsPage
          embedPlaylistId={playlistId}
          embedSection={tab === 'schedule' ? 'publishing' : 'content'}
        />
      }
      exportControl={row ? <InlineDownloadButton playlistId={row.id} playlistName={row.name} /> : null}
      ruleCount={mySchedules.length}
      targetScreens={targetScreens}
      delivery={{
        payload: deliveryQuery.data,
        loading: deliveryQuery.isLoading && tab === 'screens',
        // "Derived" ONLY when the endpoint has not answered AND has not failed.
        // A failure is its own state (§22.5) and must not masquerade as a
        // successful derivation.
        derived: !deliveryAnswered && !deliveryFailed,
        onRetry: () => { deliveryQuery.refetch(); screensQuery.refetch(); },
      }}
      deliverySummary={deliverySummary}
      onPauseEverywhere={handlePauseEverywhere}
      onResumeEverywhere={handleResumeEverywhere}
      pausePending={setPlaylistActive.isPending}
      pauseDirection={setPlaylistActive.isPending ? (setPlaylistActive.variables?.active ? 'resume' : 'pause') : null}
      onRefreshScreen={handleRefreshScreen}
      refreshingScreenId={refreshingScreenId}
      onOpenScreen={(screenId) => router.push(`/${schoolId}/screens?screen=${screenId}`)}
      isViewer={isViewer}
    />
    <AddScreensDialog
      open={addScreensOpen}
      onClose={() => setAddScreensOpen(false)}
      playlistId={playlistId}
      playlistName={playlist?.name ?? null}
      playlistItems={playlist?.items ?? []}
      // KNOWN lists, never `data ?? []`: a list that has not loaded, or failed
      // to load, must not read as "nothing plays there" — the dialog sends no
      // replacing rule until every one of these has really arrived.
      screens={screensKnown}
      groups={groupsKnown}
      // EVERY playlist's rules: the dialog reads this playlist's own window and
      // screens from them, and checks the rest for "one screen, two playlists".
      schedules={schedulesKnown}
      playlists={playlistsKnown}
      onDone={() => { schedulesQuery.refetch(); screensQuery.refetch(); }}
    />
    </>
  );
}
