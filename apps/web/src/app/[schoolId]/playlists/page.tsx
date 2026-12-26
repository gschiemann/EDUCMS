"use client";

/**
 * /[schoolId]/playlists — Playlists Operations v1 (2026-08-31).
 *
 * Design contract: scratch/design/playlists-page/PLAYLISTS-V1-DESIGN-HANDOFF.md
 * + playlists-operations-v1.png. This file is the data layer; every pixel of
 * the surface lives in `components/playlists/v1/`.
 *
 * THE CLASSIC LIBRARY IS GONE (2026-09-24). This route used to be a switcher:
 * a per-user "Classic view" preference (localStorage `venueos_playlists_view`)
 * and a one-visit `?classic=<id>` deep link could swap the whole page for the
 * pre-v1 library in ./ClassicPlaylistsPage.tsx. Greg, on seeing the footer
 * link three weeks after v1 shipped: "why is a classic view option still
 * showing...dump that shit, no more classic view". Both entry points are
 * removed and the stored preference is never read again — an operator who had
 * chosen classic simply lands on v1. ClassicPlaylistsPage.tsx itself stays,
 * because the v1 workspace still MOUNTS its editor for the Content and
 * Schedule tabs (see [playlistId]/page.tsx); the page-level library it also
 * carries is unreachable now.
 *
 * ── The rule this file exists to keep ────────────────────────────────
 *
 * GRACEFUL DEGRADATION IS NOT OPTIONAL. `GET /playlists/summary` and
 *    `GET /playlists/:id/delivery` are landing separately. When the summary
 *    endpoint is absent the identical row model is derived here from the full
 *    playlists payload — same UI, heavier read. When the delivery endpoint is
 *    absent the Delivery column is derived from each screen's OWN reported
 *    state (one screens read for the whole page — never one request per row,
 *    §26), and the workspace's Delivery tab says so out loud.
 */

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import { Usb } from 'lucide-react';
import { normalizeVertical } from '@cms/api-types';
import {
  useCreatePlaylist, useDeletePlaylist, useDeletePlaylistsBatch, useFleet, usePlaylists, usePlaylistSummary,
  SLOW_POLL_MS, useRemovePlaylistScreen, useReorderPlaylistItems, useSchedules, useScreenGroups, useScreens,
  useSetPlaylistActive,
  useSetPlaylistScreenActive, useToggleSchedule, useUpdateSchedule,
  useTemplates,
} from '@/hooks/use-api';
import { useUIStore } from '@/store/ui-store';
import { appAlert, appChoose, appConfirm } from '@/components/ui/app-dialog';
import { PlaylistCreateWizard } from '@/components/playlists/PlaylistCreateWizard';
import { PublishToLocationsModal } from '@/components/playlists/PublishToLocationsModal';
import { useUsbExport, UsbExportToast } from '@/components/playlists/UsbExport';
import { PlaylistGalleryV2 } from '@/components/playlists/v2/PlaylistGalleryV2';
import { usePlaylistWords } from '@/components/playlists/v1/playlistWords';
import { askPlaylistRemoval, useRemovalWords, withLines } from '@/components/playlists/v1/removalPreview';
import { startPlaylist } from '@/components/playlists/v1/startPlaylist';
import { planStopOnScreen } from '@/components/playlists/v2/stopOnScreen';
import type { TemplateLookupEntry } from '@/components/playlists/PlaylistPreviewThumb';
import {
  buildPlaylistRow, describeRemoveManyOutcome, pauseEverywhereCopy, removePlaylistCopy, removePlaylistCopyFromServer,
  removePlaylistsCopy,
  type OpsGroupRef, type OpsScheduleRef, type OpsScreenRef, type PlaylistSummaryRow,
} from '@/components/playlists/v1/playlistOps';
import { allKnown, knownFromQuery } from '@/components/playlists/v1/replacingRules';

/**
 * "USB moved here" note. An old /settings/usb or /settings/player/offline
 * address leaves this marker and sends the person here (see
 * settings/player/offline/page.tsx); the note stays until dismissed. Kept in
 * sessionStorage, the way the Assets → new-playlist handoff below is, so the
 * address stays clean and there is no state to keep in step with it.
 */
const USB_MOVED_KEY = 'venueos_usb_moved';
const usbMovedListeners = new Set<() => void>();
function subscribeUsbMoved(onChange: () => void): () => void {
  usbMovedListeners.add(onChange);
  return () => {
    usbMovedListeners.delete(onChange);
  };
}
function readUsbMoved(): boolean {
  try {
    return sessionStorage.getItem(USB_MOVED_KEY) === '1';
  } catch {
    return false; // storage blocked: the settings page already said it
  }
}
function dismissUsbMoved(): void {
  try {
    sessionStorage.removeItem(USB_MOVED_KEY);
  } catch { /* nothing stored */ }
  usbMovedListeners.forEach((l) => l());
}

export default function PlaylistsPage() {
  const tx = useTranslations('playlistsPage.alerts');
  const params = useParams<{ schoolId: string }>();
  const router = useRouter();
  const schoolId = params?.schoolId || '';
  const currentUser = useUIStore((s) => s.user);
  const isViewer = currentUser?.role === 'RESTRICTED_VIEWER';
  const canFleetPublish = currentUser?.role === 'SUPER_ADMIN' || currentUser?.role === 'DISTRICT_ADMIN';
  // The roles DELETE /playlists/:id/screens/:screenId accepts — the card's
  // "Stop playing on <screen>" is not offered to anyone the server refuses.
  const canChangeScreens = currentUser?.role === 'SUPER_ADMIN' || currentUser?.role === 'DISTRICT_ADMIN'
    || currentUser?.role === 'SCHOOL_ADMIN';
  const t = useTranslations();
  // USB has no on/off setting any more (2026-10-22): "Download to USB" always
  // works for anyone who can open the menu; the API signs the package itself.

  // ── §5: the ?newPlaylist=1 contract ──────────────────────────────
  // The dashboard and the Assets page both link here with it (Assets also
  // stashes the picked asset ids in sessionStorage). Read once on mount and
  // stripped, so a refresh does not re-open the wizard.
  const [wizardOpen, setWizardOpen] = useState(false);
  const [pendingAssetIds, setPendingAssetIds] = useState<string[] | undefined>(undefined);
  // Download to USB reports itself through the shared status line.
  const usb = useUsbExport();
  const tUsb = useTranslations('usbDelivery');
  const { say } = usePlaylistWords();
  const removalWords = useRemovalWords();
  // False on the server, so hydration agrees; no effect and no local state.
  const usbMovedHint = useSyncExternalStore(subscribeUsbMoved, readUsbMoved, () => false);
  const [publishToLocationsOpen, setPublishToLocationsOpen] = useState(false);
  // Which row opened the sheet — it used to open with no playlist chosen.
  const [publishToLocationsId, setPublishToLocationsId] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const sp = new URLSearchParams(window.location.search);
      const wants = sp.get('newPlaylist') === '1';
      const raw = sessionStorage.getItem('edu_new_playlist_assets');
      if (!wants && !raw) return;
      let ids: string[] = [];
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) ids = parsed.filter((x) => typeof x === 'string');
        } catch { /* malformed stash — open a blank wizard */ }
      }
      sessionStorage.removeItem('edu_new_playlist_assets');
      if (wants) {
        sp.delete('newPlaylist');
        const qs = sp.toString();
        window.history.replaceState(null, '', window.location.pathname + (qs ? `?${qs}` : ''));
      }
      if (ids.length > 0) setPendingAssetIds(ids);
      setWizardOpen(true);
    } catch { /* the library still renders */ }
    // Once, on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // §5 — Templates' "Put on a screen" express lane (?publishPlaylist=<id>).
  // Keep older handoff links working: load its Content workspace and picker.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sp = new URLSearchParams(window.location.search);
    const wantId = sp.get('publishPlaylist');
    if (!wantId) return;
    sp.delete('publishPlaylist');
    const qs = sp.toString();
    window.history.replaceState(null, '', window.location.pathname + (qs ? `?${qs}` : ''));
    router.push(`/${schoolId}/playlists/${encodeURIComponent(wantId)}?addScreens=1`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── data (all existing endpoints; the two new ones degrade to null) ──
  const playlistsQuery = usePlaylists();
  const schedulesQuery = useSchedules();
  // Rows only summarise reach and delivery, so the fleet reads poll at the
  // slower shell cadence (30s, paused while the tab is hidden; refetch on
  // return) instead of the Screens page's live 10s (2026-12-09).
  const screensQuery = useScreens({ refetchInterval: SLOW_POLL_MS });
  const groupsQuery = useScreenGroups({ refetchInterval: SLOW_POLL_MS });
  const templatesQuery = useTemplates();
  const summaryQuery = usePlaylistSummary();
  const fleetQuery = useFleet({ enabled: canFleetPublish });
  const deletePlaylist = useDeletePlaylist();
  const deletePlaylistsBatch = useDeletePlaylistsBatch();
  const createPlaylist = useCreatePlaylist();
  const saveItems = useReorderPlaylistItems();

  const isHQ = (fleetQuery.data?.locations?.length ?? 0) > 1;
  const vertical = normalizeVertical((fleetQuery.data?.root as { vertical?: string | null } | null)?.vertical);

  const playlists = useMemo(() => ((playlistsQuery.data as any[] | undefined) ?? []), [playlistsQuery.data]);
  const schedules = useMemo(() => ((schedulesQuery.data as OpsScheduleRef[] | undefined) ?? []), [schedulesQuery.data]);
  const screens = useMemo(() => ((screensQuery.data as OpsScreenRef[] | undefined) ?? []), [screensQuery.data]);
  const groups = useMemo(() => ((groupsQuery.data as OpsGroupRef[] | undefined) ?? []), [groupsQuery.data]);

  const templateLookup = useMemo(() => {
    const out: Record<string, TemplateLookupEntry | undefined> = {};
    for (const t of ((templatesQuery.data as any[] | undefined) ?? [])) {
      out[t.id] = {
        zones: t.zones ?? [],
        screenWidth: t.screenWidth ?? 1920,
        screenHeight: t.screenHeight ?? 1080,
        bgImage: t.bgImage ?? null,
        bgGradient: t.bgGradient ?? null,
        bgColor: t.bgColor ?? null,
      };
    }
    return out;
  }, [templatesQuery.data]);

  /**
   * The row model. When `GET /playlists/summary` answers, its fields win for
   * everything it owns; the client still resolves reach, targets and delivery
   * because the summary contract carries no per-target evidence. When it does
   * NOT answer, every field is derived — identical UI, heavier read.
   */
  const rows: PlaylistSummaryRow[] = useMemo(() => {
    const now = new Date();
    const apiById = new Map(
      (summaryQuery.data?.playlists ?? []).map((r) => [r.id, r] as const),
    );
    return playlists.map((pl) => {
      const assetNames = ((pl.items as any[]) ?? [])
        .map((it) => it?.asset?.originalName)
        .filter((n: unknown): n is string => typeof n === 'string');
      const row = buildPlaylistRow({ playlist: pl, schedules, screens, groups, now, assetNames });
      const api = apiById.get(pl.id);
      if (!api) return row;
      const preparing = row.statusLabel === 'PREPARING 1080P' || row.statusLabel === 'MEDIA FAILED';
      // Server-owned fields override the derivation. Delivery, reach and the
      // target list stay client-resolved — the summary contract has no
      // per-target evidence, and a delivery claim must never be inferred from
      // a field that was not measured.
      return {
        ...row,
        name: api.name ?? row.name,
        kind: api.kind ?? row.kind,
        itemCount: api.itemCount ?? row.itemCount,
        durationMs: api.durationMs ?? row.durationMs,
        thumbnailUrl: api.thumbnailUrl ?? row.thumbnailUrl,
        templateSummary: api.templateSummary ?? row.templateSummary,
        creatorSummary: api.creatorSummary ?? row.creatorSummary,
        scheduleState: preparing ? row.scheduleState : api.scheduleState ?? row.scheduleState,
        statusLabel: preparing ? row.statusLabel : api.scheduleState ?? row.statusLabel,
        reviewState: api.reviewState ?? row.reviewState,
        scheduleSummary: preparing ? row.scheduleSummary : api.scheduleSummary ?? row.scheduleSummary,
        updatedAt: api.updatedAt ?? row.updatedAt,
        sourceOwnership: api.sourceOwnership ?? row.sourceOwnership,
      };
    });
  }, [playlists, schedules, screens, groups, summaryQuery.data]);

  /** Download to USB — the shared implementation (folder on Chrome/Edge, else .zip). */
  const runUsbExport = useCallback(async (id: string) => {
    const name = rows.find((r) => r.id === id)?.name ?? tx('playlist');
    await usb.run({ playlistId: id, playlistName: name });
  }, [rows, usb, tx]);

  const rawById = useMemo(
    () => new Map<string, unknown>(playlists.map((p) => [p.id, p])),
    [playlists],
  );
  const openWorkspace = useCallback(
    (id: string, tab?: string) => router.push(`/${schoolId}/playlists/${id}${tab ? `?tab=${tab}` : ''}`),
    [router, schoolId],
  );

  /**
   * Warn about affected publishing rules before the atomic server delete.
   *
   * The server deletes a published playlist only with `?confirm=in-use`
   * (2026-09-26), so the request carries it ONLY when the dialog the operator
   * just confirmed said the playlist is published. When this page thought it
   * was not (rules not loaded yet, copies at locations this tenant cannot
   * see), the server keeps it and answers 409 PLAYLIST_PUBLISHED with its
   * reach, and the operator gets the published warning with the server's
   * numbers before anything is deleted.
   *
   * The published warning also says what plays on those screens next
   * (2026-12-26): an older playlist may come back.
   */
  const askingRemoval = useRef(false);
  const handleRemove = useCallback(async (row: PlaylistSummaryRow) => {
    if (askingRemoval.current) return;
    const saysWhatIsNext = async (sentence: string) => {
      askingRemoval.current = true;
      const removal = await askPlaylistRemoval(row.id);
      askingRemoval.current = false;
      return withLines(sentence, removalWords.playlist(removal));
    };
    const ruleCount = schedules.filter((s) => s.playlistId === row.id).length;
    const failed = (err: unknown) => appAlert({
      title: tx('couldntDeleteThePlaylist'),
      message: (err as { message?: string } | null)?.message || tx('refreshAndTryAgain'),
      tone: 'danger',
    });
    const decision = removePlaylistCopy(row, ruleCount, { say });
    const ok = await appConfirm({
      title: decision.title,
      message: decision.inUse ? await saysWhatIsNext(decision.message) : decision.message,
      confirmLabel: decision.confirmLabel,
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await deletePlaylist.mutateAsync({ id: row.id, confirmInUse: decision.inUse });
      return;
    } catch (err: any) {
      const serverDecision = !decision.inUse && err?.code === 'PLAYLIST_PUBLISHED'
        ? removePlaylistCopyFromServer(row, ruleCount, err?.body?.reach, say)
        : null;
      if (!serverDecision) {
        await failed(err);
        return;
      }
      const confirmed = await appConfirm({
        title: serverDecision.title,
        message: await saysWhatIsNext(serverDecision.message),
        confirmLabel: serverDecision.confirmLabel,
        tone: 'danger',
      });
      if (!confirmed) return;
      try {
        await deletePlaylist.mutateAsync({ id: row.id, confirmInUse: true });
      } catch (again) {
        await failed(again);
      }
    }
  }, [schedules, deletePlaylist, say, removalWords, tx]);

  /**
   * Remove several playlists at once (Greg, 2026-09-28).
   *
   * One confirmation that says what is about to go — which of them are
   * published, and how many rules and screens that touches — then the deletes
   * run one at a time and keep going past a failure. The server's rule is
   * unchanged: a published playlist is deleted only with `?confirm=in-use`,
   * which is sent ONLY for the playlists the dialog just called published; one
   * this page thought was not, that the server says is, comes back 409 and is
   * reported by name rather than deleted behind the operator's back.
   *
   * The lists refresh ONCE at the end (the single-delete hook refreshes three
   * lists per playlist — ten deletes would have been thirty refetches).
   */
  const handleRemoveMany = useCallback(async (targets: PlaylistSummaryRow[]) => {
    if (targets.length === 0) return;
    // One playlist reads exactly as it always did.
    if (targets.length === 1) { await handleRemove(targets[0]); return; }
    const ruleCountOf = (id: string) => schedules.filter((s) => s.playlistId === id).length;
    const decision = removePlaylistsCopy(targets, ruleCountOf, say);
    const ok = await appConfirm({
      title: decision.title,
      // One sentence for all of them: no question per playlist.
      message: decision.publishedCount > 0 ? `${decision.message} ${say('after.many')}` : decision.message,
      confirmLabel: decision.confirmLabel,
      tone: 'danger',
    });
    if (!ok) return;
    // NOT awaited (Greg, 2026-09-28): the hook takes the rows off the list the
    // moment this fires and the deletes finish in the background, so a dozen
    // playlists no longer hold the screen for ~15 s. A toast says it is under
    // way and when it is done; anything that did not go is named in a dialog.
    const n = targets.length;
    const toastId = toast.loading(tx('deletingPlaylists', { n }));
    void deletePlaylistsBatch
      .mutateAsync({ rows: targets, inUseIds: decision.inUseIds })
      .then(async (result) => {
        const outcome = describeRemoveManyOutcome(n, result, say);
        if (!outcome) {
          toast.success(tx('deletedPlaylists', { n }), { id: toastId });
          return;
        }
        toast.dismiss(toastId);
        await appAlert({ ...outcome, tone: 'warn' });
      })
      .catch(async (err: unknown) => {
        toast.dismiss(toastId);
        await appAlert({
          title: tx('couldntDeleteThePlaylists'),
          message: (err as { message?: string } | null)?.message || tx('refreshToSeeWhichOnesWere'),
          tone: 'warn',
        });
      });
  }, [schedules, handleRemove, deletePlaylistsBatch, say, tx]);

  /** §8.4 — Duplicate. Creates a real copy (name, template, ordered items). */
  const handleDuplicate = useCallback(async (id: string) => {
    const source = playlists.find((p) => p.id === id);
    if (!source) return;
    let copyId: string | undefined;
    try {
      const created: any = await createPlaylist.mutateAsync({
        name: `${source.name} (copy)`,
        templateId: source.templateId ?? undefined,
      } as any);
      copyId = created?.id;
      const items = (source.items as any[]) ?? [];
      if (created?.id && items.length > 0) {
        await saveItems.mutateAsync({
          playlistId: created.id,
          items: items.map((it, i) => ({
            // Exactly one of the two: a file, or a template slide.
            ...(it.templateId ? { templateId: it.templateId } : { assetId: it.assetId || it.asset?.id }),
            durationMs: it.durationMs || 10_000,
            sequenceOrder: i,
            daysOfWeek: it.daysOfWeek || null,
            timeStart: it.timeStart || null,
            timeEnd: it.timeEnd || null,
            transitionType: it.transitionType || null,
            muted: it.asset?.mimeType?.startsWith('video/') ? (it.muted === false ? false : true) : true,
          })),
        } as any);
      }
      if (created?.id) openWorkspace(created.id);
    } catch (err: any) {
      // The playlist exists but its items did not save: take the empty copy
      // back out (it is on no screen). If that fails too, it stays listed.
      if (copyId) await deletePlaylist.mutateAsync({ id: copyId, confirmInUse: false }).catch(() => {});
      await appAlert({
        title: tx('couldntDuplicatePlaylist'),
        message: err?.message || tx('theCopyWasNotCreatedTry'),
        tone: 'danger',
      });
    }
  }, [playlists, createPlaylist, saveItems, deletePlaylist, openWorkspace, tx]);

  // Hooks stay ABOVE the render below and never behind an early return.
  // (This page used to carry a skeleton + classic-view return gate, and a hook
  // placed under it threw "Rendered more hooks than during the previous
  // render" the moment the preference resolved. The gate is gone; the rule
  // remains.)
  /**
   * Stop / start a playlist from the library row (2026-09-16). Greg: "let me
   * stop the playlist right from the main menu here".
   *
   * STOPPING CONFIRMS: disabling every rule takes content off physical screens
   * and the operator deserves the blast radius first (§19.2). Starting asks
   * only when another playlist is on one of its screens (startPlaylist).
   * The copy comes from the shared helper so both surfaces say the same thing.
   */
  const setPlaylistActive = useSetPlaylistActive();
  const setScreenActive = useSetPlaylistScreenActive();
  const updateSchedule = useUpdateSchedule();
  const toggleSchedule = useToggleSchedule();
  const handleSetActive = useCallback(async (row: PlaylistSummaryRow, next: boolean) => {
    if (!next) {
      // The rule COUNT, the same way the workspace derives it — the row model
      // carries reach, not the number of publishing rules behind it.
      const ruleCount = schedules.filter((sc) => sc.playlistId === row.id).length;
      const copy = pauseEverywhereCopy(row.name, row.reach, ruleCount, say);
      const ok = await appConfirm({
        title: copy.title,
        message: copy.message,
        confirmLabel: copy.confirmLabel,
        cancelLabel: tx('cancel'),
        tone: 'danger',
      });
      if (!ok) return;
    }
    try {
      if (!next) {
        await setPlaylistActive.mutateAsync({ id: row.id, active: false });
        return;
      }
      // "Not loaded" is not "nothing plays there": say so and start nothing.
      const known = allKnown({
        playlists: knownFromQuery(playlistsQuery, (d) => d as never),
        schedules: knownFromQuery(schedulesQuery, (d) => d as OpsScheduleRef[]),
        screens: knownFromQuery(screensQuery, (d) => d as OpsScreenRef[]),
        groups: knownFromQuery(groupsQuery, (d) => d as OpsGroupRef[]),
      });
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
        title: next ? tx('couldntStartThisPlaylist') : tx('couldntStopThisPlaylist'),
        message: err?.message || tx('refreshAndTryAgain'),
        tone: 'danger',
      });
    }
  }, [setPlaylistActive, schedules, setScreenActive, updateSchedule, toggleSchedule, playlistsQuery, schedulesQuery, screensQuery, groupsQuery, t, tx]);

  /**
   * "Stop playing on <screen>" from the card's "On <screen>" panel — the same
   * confirmation and the same request as the playlist's Screens tab trash
   * button, without the three clicks to get there. Two things the Screens tab
   * says are said here too: a 1080p copy being prepared is cancelled with it,
   * and a group rule that is still preparing holds every member until it
   * finishes. One thing more, because a card cannot show it: when another
   * schedule already wins on that screen, stopping this playlist changes
   * nothing on the glass — the dialog says so and offers that schedule.
   */
  const removeScreen = useRemovePlaylistScreen();
  const handleStopOnScreen = useCallback(async (row: PlaylistSummaryRow, screen: { id: string; name: string }) => {
    const plan = planStopOnScreen({
      playlistId: row.id, screenId: screen.id, schedules, screens, groups, playlists, now: Date.now(),
    });
    if (plan.groupLocked) {
      await appAlert({
        title: t('playlistsPage.removeScreenTitle', { name: screen.name }),
        message: t('playlistsPage.groupPreparingLocked', { group: plan.groupName || screen.name }),
        tone: 'warn',
      });
      return;
    }
    const message = [
      t('playlistsPage.removeScreenMessage', { name: screen.name })
        + (plan.preparing ? ` ${t('playlistsPage.removeScreenCancelsCopy')}` : ''),
      plan.outrankedBy
        ? t(plan.outrankedBy.viaGroup ? 'playlistsPage.removeScreenOutrankedGroup' : 'playlistsPage.removeScreenOutranked',
          { name: screen.name, other: plan.outrankedBy.playlistName })
        : null,
    ].filter(Boolean).join('\n\n');
    const base = {
      title: t('playlistsPage.removeScreenTitle', { name: screen.name }),
      message,
      confirmLabel: t('playlistsPage.removeScreenConfirm'),
      cancelLabel: t('screens.cancel'),
      tone: 'danger' as const,
    };
    let go: boolean;
    if (plan.outrankedBy) {
      const choice = await appChoose({
        ...base,
        alternateLabel: t('playlistsPage.openOutrankingSchedule', { other: plan.outrankedBy.playlistName }),
      });
      if (choice === 'alternate') {
        openWorkspace(plan.outrankedBy.playlistId, 'schedule');
        return;
      }
      go = choice === 'confirm';
    } else {
      go = await appConfirm(base);
    }
    if (!go) return;
    try {
      await removeScreen.mutateAsync({ playlistId: row.id, screenId: screen.id });
    } catch (err: unknown) {
      await appAlert({
        title: t('playlistsPage.removeScreenFailedTitle'),
        message: (err as { message?: string } | null)?.message || t('playlistsPage.refreshTryAgain'),
        tone: 'danger',
      });
    }
  }, [schedules, screens, groups, playlists, removeScreen, openWorkspace, t]);

  return (
    <>
      {usbMovedHint && (
        <div role="status" data-testid="usb-moved-hint" className="mb-4 flex items-start gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-700">
          <Usb className="w-4 h-4 mt-0.5 shrink-0 text-slate-500" aria-hidden />
          <p className="min-w-0 flex-1">{tUsb('settingsMoved')}</p>
          <button type="button" onClick={dismissUsbMoved} className="shrink-0 -my-2 min-h-[44px] px-2 text-sm font-semibold text-slate-600 hover:text-slate-900">
            {tUsb('dismiss')}
          </button>
        </div>
      )}
      <PlaylistGalleryV2
        rows={rows}
        rawById={rawById}
        templateLookup={templateLookup}
        schedules={schedules}
        screens={screens}
        groups={groups}
        loading={playlistsQuery.isLoading}
        error={playlistsQuery.isError}
        onRetry={() => {
          playlistsQuery.refetch();
          screensQuery.refetch();
          schedulesQuery.refetch();
        }}
        onOpen={(id) => openWorkspace(id)}
        onReviewDelivery={(id) => openWorkspace(id, 'screens')}
        onNew={() => setWizardOpen(true)}
        onDuplicate={handleDuplicate}
        onExport={(id) => { void runUsbExport(id); }}
        onRemove={handleRemove}
        onRemoveMany={handleRemoveMany}
        onPublishToLocations={isHQ ? (id: string) => { setPublishToLocationsId(id); setPublishToLocationsOpen(true); } : undefined}
        onSetActive={(row, next) => { void handleSetActive(row, next); }}
        onStopOnScreen={canChangeScreens ? (row, screen) => { void handleStopOnScreen(row, screen); } : undefined}
        isViewer={isViewer}
      />

      {/* §5 — the five-step wizard, unchanged, mounted on the v1 surface so
          the ?newPlaylist=1 contract keeps landing somewhere real. */}
      <PlaylistCreateWizard
        open={wizardOpen}
        onClose={() => { setWizardOpen(false); setPendingAssetIds(undefined); }}
        onCreated={(pl) => {
          setWizardOpen(false);
          setPendingAssetIds(undefined);
          openWorkspace(pl.id);
        }}
        initialAssetIds={pendingAssetIds}
        // So Step 3 can warn before a new playlist takes a screen another one
        // is already on at the same time.
        // KNOWN values: not loaded is not "nothing plays there".
        playlists={knownFromQuery(playlistsQuery, (d) => d as never)}
        allSchedules={knownFromQuery(schedulesQuery, (d) => d as never)}
      />

      {/* Keyed by playlist: the modal returns null AFTER its hooks, so it stays
          mounted between opens and its `useState(initialPlaylistId ?? '')`
          would only ever take the FIRST row's id. Remounting per playlist is
          what makes the preselection hold on the second open. */}
      <UsbExportToast status={usb.status} onDismiss={usb.clear} />

      <PublishToLocationsModal
        key={publishToLocationsId ?? 'none'}
        open={publishToLocationsOpen}
        onClose={() => setPublishToLocationsOpen(false)}
        initialPlaylistId={publishToLocationsId}
      />
    </>
  );
}
