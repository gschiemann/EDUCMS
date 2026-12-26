"use client";

/**
 * The two dialogs the playlist workspace opens — both of them the wizard's own
 * steps, mounted here rather than rebuilt.
 *
 * Greg, 2026-09-16, pointing at the wizard twice:
 *   Screens  — "when i hit add screens it should pull up this menu for me to
 *              add more screens to my playlist"        → Step3Screens
 *   Schedule — "the schedule should not show any screen, it should show the
 *              current active schulde and if i hit edit or add schcule it
 *              pulls up this screen"                    → Step4Publish
 *
 * Before this, both buttons opened the "Publish to Screens" bottom sheet: a
 * screen picker with a window attached. That is the right shape for the FIRST
 * publish and the wrong shape for both of these questions — which is why the
 * Schedule tab kept reading as a screen list no matter how much copy moved.
 *
 * Nothing here re-implements a picker. The wizard's steps are pure
 * presentational components (parent owns all state), so they are imported and
 * driven from here — the same move that made ScheduleWindowFields shared
 * between the wizard and the publish sheet, for the same reason: two
 * hand-rolled copies of one concept is how one of them silently goes wrong.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { RuleFields } from '@cms/api-types';
import { useLocale, useTranslations } from 'next-intl';
import { useParams } from 'next/navigation';
import { createPortal } from 'react-dom';
import { Check, Loader2, X } from 'lucide-react';
import { Step3Screens, Step4Publish } from '@/components/playlists/PlaylistCreateWizard';
import { publicationOptimizationNotice } from '@/components/playlists/publish-media-notice';
import { useCreateSchedule, useUpdateSchedule, useSetScreenFaceMode, type ScheduleCreateBody } from '@/hooks/use-api';
import { askScreenConflicts } from './conflictPrompt';
import { askAgain as askAgainFromServer, confirmReplacement, type ReplacementLists } from './confirmReplacement';
import { noDayBetweenWarning } from '@/lib/blast-radius';
import { scheduleDates, toLocalIsoDate } from '@/lib/date-time-entry';
import { addScreensReturnPath, pairThenReturnHref } from '@/lib/pair-return';
import {
  describeScreenConflicts,
  findScreenConflicts,
  isAlwaysOnWindow,
  resolveTargetScreenIds,
  windowsCollide,
  type OpsGroupRef,
  type OpsPlaylistRef,
  type OpsScheduleRef,
  type OpsScreenRef,
} from './playlistOps';
import { usePlaylistWords } from './playlistWords';
import {
  allKnown,
  campaignWindowChoice,
  conflictsFromRefusal,
  predictDisplaced,
  sendReplacingRules,
  windowKey,
  windowRequestFields,
  type CampaignWindow,
  type Known,
  type RuleTarget,
} from './replacingRules';

/* ── shared shell ─────────────────────────────────────────────────────
   Portaled to document.body for the reason the wizard documents: an
   ancestor with transform/filter makes `position: fixed` relative to THAT
   ancestor instead of the viewport, and the dialog lands half off-screen
   inside the dashboard shell.

   Mounted only while open (the dialogs return null before rendering it), so:
   focus moves into the panel when it appears and back to whatever opened it
   when it goes; Escape closes it like the X and the backdrop do. While
   `busy`, every way out is refused — the X and the backdrop are disabled and
   Escape does nothing — so work in flight is never dismissed into silence. */
function Shell({
  title,
  subtitle,
  onClose,
  busy = false,
  children,
  footer,
}: {
  title: string;
  subtitle: string;
  onClose: () => void;
  busy?: boolean;
  children: React.ReactNode;
  footer: React.ReactNode;
}) {
  const t = useTranslations('playlistDialogs');
  const panelRef = useRef<HTMLDivElement | null>(null);
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const opener = typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
    panelRef.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      // A dialog stacked above this one (the conflict question) owns Escape;
      // this one is busy while that question is open, so it would refuse anyway.
      if (busyRef.current) return;
      e.preventDefault();
      closeRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      // Back to the control that opened it, if it is still on the page.
      if (opener && opener.isConnected && typeof opener.focus === 'function') opener.focus({ preventScroll: true });
    };
  }, []);

  if (typeof window === 'undefined') return null;

  const scrim: CSSProperties = {
    position: 'fixed',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(15, 23, 42, 0.4)',
    zIndex: 100,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
    overflow: 'hidden',
  };
  const panel: CSSProperties = {
    position: 'relative',
    zIndex: 1,
    width: '100%',
    maxWidth: 800,
    maxHeight: '90vh',
    display: 'flex',
    flexDirection: 'column',
    backgroundColor: 'white',
    borderRadius: 20,
    boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
    outline: 'none',
  };

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={title} aria-busy={busy || undefined} style={scrim}>
      {/* A REAL button for the backdrop, not a div with onClick.
          click-events-have-key-events fires on the latter, and the a11y
          baseline (43) is a ratchet that only goes down — the same fix the
          playlist preview overlay took earlier today rather than raising it.
          Out of the tab order: the X and Escape are the keyboard's ways out. */}
      <button
        type="button"
        tabIndex={-1}
        aria-label={t('closeNamed', { title })}
        onClick={() => { if (!busyRef.current) onClose(); }}
        disabled={busy}
        style={{
          position: 'fixed', top: 0, right: 0, bottom: 0, left: 0,
          background: 'transparent', border: 0, padding: 0, cursor: 'default',
        }}
      />
      <div ref={panelRef} tabIndex={-1} style={panel}>
        <div className="px-6 pt-5 pb-4 flex items-start justify-between border-b border-slate-100">
          <div className="min-w-0">
            <h2 className="text-xl font-bold text-slate-900">{title}</h2>
            <p className="text-sm text-slate-500 mt-0.5">{subtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label={t('close')}
            className="text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg p-1.5 transition-colors shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <X className="w-5 h-5" aria-hidden />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-6 py-5 min-h-0">{children}</div>
        <div className="border-t border-slate-100 bg-slate-50/40 px-6 py-3 flex flex-wrap items-center justify-end gap-2">
          {footer}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/* ── window wording ──────────────────────────────────────────────────── */

const WEEKDAY_INDEX: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** Words for a campaign window, in the operator's language. */
function useWindowWords() {
  const t = useTranslations('playlistDialogs');
  const locale = useLocale();
  return useCallback((w: CampaignWindow) => {
    const date = (v: string) => new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(v));
    const day = (d: string) => {
      const idx = WEEKDAY_INDEX[d];
      if (idx === undefined) return d;
      // 2023-01-01 was a Sunday: any week works, only the weekday is read.
      return new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(2023, 0, 1 + idx)));
    };
    const clock = (hhmm: string) => {
      const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
      if (!m) return hhmm;
      return new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' })
        .format(new Date(Date.UTC(2023, 0, 1, Number(m[1]), Number(m[2]))));
    };
    const days = w.daysOfWeek
      ? w.daysOfWeek.split(',').map((d) => d.trim()).filter(Boolean).map(day).join(', ')
      : t('windowEveryDay');
    const hours = w.timeStart && w.timeEnd ? t('windowHours', { start: clock(w.timeStart), end: clock(w.timeEnd) }) : t('windowAllDay');
    const from = w.startTime ? t('windowFrom', { date: date(w.startTime) }) : t('windowFromNow');
    const until = w.endTime ? t('windowUntil', { date: date(w.endTime) }) : t('windowNoEnd');
    return { days, hours, dates: `${from} · ${until}`, line: `${days} · ${hours} · ${from}, ${until}` };
  }, [locale, t]);
}

/* ── Add screens ──────────────────────────────────────────────────────

   What the operator is told before anything is sent, and why each part is
   here:

   - THE INPUTS ARE `Known`, not arrays. A list that has not loaded, or
     failed, is a different value from an empty one; the conflict check reads
     only lists that arrived, and while any is unknown the dialog says it is
     checking (or offers Retry) and the submit cannot fire. Passing
     `query.data ?? []` once made "not loaded" look like "nothing plays
     there", and the replace went out in silence.
   - THE SELECTION IS LISTED BY NAME under the picker, including rows the
     search is hiding, and every state lives in a body that is mounted only
     while the dialog is open — so every way out (Cancel, X, Escape, the
     backdrop, a successful add) leaves nothing behind for next time.
   - THE WINDOW IS SHOWN, WHOLE, before submit: start date, end date, days,
     hours, time zone. When this playlist's rules disagree, the operator
     chooses; nothing is picked for them.
   - EACH TARGET HAS ITS OWN RESULT. A retry sends only what failed; a target
     that was added is never sent twice; the counts are counted, not assumed.
   - WHILE SENDING IT STAYS: Cancel, the X, Escape and the backdrop are
     refused, the pending count is announced (`aria-live`), and the final
     result is announced from outside the dialog so it is heard after it
     closes.
   - THE SERVER HAS THE LAST WORD. Every replacing rule carries
     `confirmedDisplacedScheduleIds`; a 409 SCHEDULE_DISPLACEMENT_UNCONFIRMED
     is put to the operator with the server's own list, and nothing more is
     sent until they answer. */

export interface AddScreensDialogProps {
  open: boolean;
  onClose: () => void;
  playlistId: string;
  /** Named in the conflict prompt, so it says which playlist is taking over. */
  playlistName?: string | null;
  playlistItems?: Array<{ asset?: { mimeType?: string | null; processingMeta?: unknown } | null }>;
  screens: Known<OpsScreenRef[]>;
  groups: Known<OpsGroupRef[]>;
  /**
   * EVERY playlist's rules. This playlist's own rules (the window to inherit,
   * the screens it already plays on) are read from these; the conflict check
   * reads the rest.
   */
  schedules: Known<OpsScheduleRef[]>;
  /** Every playlist, so a conflict can be named. */
  playlists: Known<OpsPlaylistRef[]>;
  onDone: () => void;
}

type TargetResult =
  | { state: 'sending' }
  | { state: 'added' }
  | { state: 'failed'; message: string }
  | { state: 'declined' };

interface PlannedTarget extends RuleTarget {
  key: string;
  name: string;
  /** The screens this target lands on (a group: its members). */
  screenIds: string[];
}

export function AddScreensDialog(props: AddScreensDialogProps) {
  // The announcement outlives the dialog: the final result is read out after
  // it closes, from a region that is always mounted.
  const [announcement, setAnnouncement] = useState('');
  const { open } = props;
  useEffect(() => { if (open) setAnnouncement(''); }, [open]);
  return (
    <>
      <div aria-live="polite" role="status" className="sr-only" data-testid="add-screens-announcer">
        {announcement}
      </div>
      {open && <AddScreensBody {...props} announce={setAnnouncement} />}
    </>
  );
}

function AddScreensBody({
  onClose,
  playlistId,
  playlistName,
  playlistItems,
  screens: screensKnown,
  groups: groupsKnown,
  schedules: schedulesKnown,
  playlists: playlistsKnown,
  onDone,
  announce,
}: AddScreensDialogProps & { announce: (text: string) => void }) {
  const t = useTranslations('playlistDialogs');
  // The "one screen, two playlists" question, in the operator's language.
  const tConflict = useTranslations('playlistConflict');
  const tTouch = useTranslations('touchBuild');
  const words = useWindowWords();
  const tReach = useTranslations('playlistsPage.reach');
  const [search, setSearch] = useState('');
  const [pickedScreens, setPickedScreens] = useState<Set<string>>(new Set());
  const [pickedGroups, setPickedGroups] = useState<Set<string>>(new Set());
  /** The window chosen when this playlist's rules disagree (a `windowKey`). */
  const [chosenWindow, setChosenWindow] = useState<string | null>(null);
  const [results, setResults] = useState<Map<string, TargetResult>>(new Map());
  /** 'asking' = the conflict question is open; 'sending' = requests in flight. */
  const [phase, setPhase] = useState<'idle' | 'asking' | 'sending'>('idle');
  const busy = phase !== 'idle';
  const createSchedule = useCreateSchedule();
  // The tenant segment of the dashboard URL, for the "Pair a screen" link.
  const routeParams = useParams<{ schoolId?: string }>();
  /**
   * The picker renders the double-sided card, so this dialog has to be able to
   * answer "same on both sides / different per side" for real.
   *
   * WIRED, not stubbed: face mode is a property of the DISPLAY, and a no-op
   * here would render a control that silently does nothing — the operator
   * would flip it, see it move, and find the back panel unchanged. `reason`
   * records where the change came from, since the same write is reachable from
   * the wizard and the Screens page.
   */
  const setFaceMode = useSetScreenFaceMode();

  const screens = screensKnown.state === 'ready' ? screensKnown.data : null;
  const groups = groupsKnown.state === 'ready' ? groupsKnown.data : null;
  const check = allKnown({ screens: screensKnown, groups: groupsKnown, schedules: schedulesKnown, playlists: playlistsKnown });
  const ready = check.state === 'ready' ? check.data : null;

  const ownRules = useMemo(
    () => (ready ? ready.schedules.filter((s) => s.playlistId === playlistId) : null),
    [ready, playlistId],
  );
  // Screens it already plays on are removed rather than shown ticked: a
  // pre-ticked row the operator can untick implies unticking REMOVES it, and
  // nothing here removes anything. Unknown until the rules arrive.
  const alreadyScreenIds = useMemo(
    () => (ready && ownRules ? new Set(resolveTargetScreenIds(ownRules, ready.groups, ready.screens)) : new Set<string>()),
    [ready, ownRules],
  );
  const addable = useMemo(
    () => (screens ?? []).filter((s) => !alreadyScreenIds.has(s.id)),
    [screens, alreadyScreenIds],
  );
  const visible = useMemo(() => {
    if (!search) return addable;
    const needle = search.toLowerCase();
    return addable.filter((s) => `${s.name || ''} ${s.id}`.toLowerCase().includes(needle));
  }, [addable, search]);

  const windowChoice = useMemo(() => (ownRules ? campaignWindowChoice(ownRules) : null), [ownRules]);
  const window_: CampaignWindow | null = !windowChoice
    ? null
    : windowChoice.kind === 'choose'
      ? windowChoice.options.find((w) => windowKey(w) === chosenWindow) ?? null
      : windowChoice.window;

  /* The targets, in the order the operator sees them. A picked group becomes
     ONE group-scoped rule that keeps fanning out to screens added to that
     group later; its members must not ALSO get a per-screen rule, or the two
     drift apart. Same rule the wizard uses. */
  const targets: PlannedTarget[] = useMemo(() => {
    const out: PlannedTarget[] = [];
    const covered = new Set<string>();
    for (const g of groups ?? []) {
      if (!pickedGroups.has(g.id)) continue;
      const members = (g.screens ?? []).map((s) => s?.id).filter((id): id is string => !!id);
      members.forEach((id) => covered.add(id));
      out.push({ key: `group:${g.id}`, screenGroupId: g.id, name: g.name || g.id, screenIds: members });
    }
    const byId = new Map((screens ?? []).map((s) => [s.id, s]));
    for (const id of pickedScreens) {
      if (covered.has(id) || alreadyScreenIds.has(id)) continue;
      out.push({ key: `screen:${id}`, screenId: id, name: byId.get(id)?.name || id, screenIds: [id] });
    }
    return out;
  }, [groups, screens, pickedGroups, pickedScreens, alreadyScreenIds]);

  const toSend = targets.filter((tg) => results.get(tg.key)?.state !== 'added');
  const screenCount = (list: PlannedTarget[]) => new Set(list.flatMap((tg) => tg.screenIds)).size;
  const sendCount = screenCount(toSend);
  const isRetry = toSend.length > 0 && toSend.every((tg) => {
    const r = results.get(tg.key)?.state;
    return r === 'failed' || r === 'declined';
  });
  const hiddenBySearch = !!search && targets.some((tg) => tg.screenId && !visible.some((s) => s.id === tg.screenId));
  const pickedTargets = (screens ?? []).filter((s) => toSend.some((tg) => tg.screenIds.includes(s.id)));
  const mediaNotice = publicationOptimizationNotice(
    (playlistItems ?? []).flatMap((item) => item.asset ? [item.asset] : []), pickedTargets, tReach,
  );
  const canSubmit = !busy && !!ready && !!window_ && toSend.length > 0;

  const requestClose = () => { if (!busy) onClose(); };

  const removeTarget = (tg: PlannedTarget) => {
    if (busy || results.get(tg.key)?.state === 'added') return;
    if (tg.screenGroupId) {
      setPickedGroups((prev) => { const next = new Set(prev); next.delete(tg.screenGroupId!); return next; });
      setPickedScreens((prev) => { const next = new Set(prev); tg.screenIds.forEach((id) => next.delete(id)); return next; });
    } else if (tg.screenId) {
      setPickedScreens((prev) => { const next = new Set(prev); next.delete(tg.screenId!); return next; });
    }
    setResults((prev) => { const next = new Map(prev); next.delete(tg.key); return next; });
  };

  const submit = async () => {
    if (!canSubmit || !ready || !window_) return;
    const batch = toSend;
    const name = playlistName || t('thisPlaylist');
    const ask = async (conflicts: ReturnType<typeof findScreenConflicts>) => {
      setPhase('asking');
      return askScreenConflicts(
        describeScreenConflicts(conflicts, name, 'add-screens', { t: tConflict }),
        { cancelLabel: tConflict('cancel') },
      );
    };

    // Greg, 2026-09-16: "the playlist allowed me to add screens that already
    // had an active playlist...it needs to warn that those screens have an
    // active playlist and if i agree it disables those screens in the other
    // playlist." The disabling is the SERVER's (mode:'replace' runs
    // displaceCompetingActiveSchedules); the client's job is to tell the
    // truth first, from lists that really arrived, and to send the ids the
    // operator agreed to — the server refuses anything beyond them.
    const conflicts = findScreenConflicts({
      windows: [window_],
      targetScreenIds: batch.flatMap((tg) => tg.screenIds),
      excludePlaylistId: playlistId,
      playlists: ready.playlists,
      schedules: ready.schedules,
      screens: ready.screens,
      groups: ready.groups,
    });
    const answer = await ask(conflicts);
    // Refusing leaves the picks intact so the operator can deselect the
    // screens they did not mean to take, rather than starting over.
    if (!answer.proceed) { setPhase('idle'); return; }
    const confirmed = predictDisplaced({
      targets: batch, window: window_, playlistId, replaceEverything: answer.replaceAlwaysOn,
      schedules: ready.schedules, screens: ready.screens, groups: ready.groups,
    });

    const next = new Map(results);
    const fields = windowRequestFields(window_);
    setPhase('sending');
    announce('');
    const outcome = await sendReplacingRules<PlannedTarget, ScheduleCreateBody>({
      targets: batch,
      confirmed,
      create: (body) => createSchedule.mutateAsync(body),
      bodyFor: (tg, ids) => ({
        playlistId,
        ...fields,
        ...(tg.screenGroupId ? { screenGroupId: tg.screenGroupId } : { screenId: tg.screenId }),
        priority: 0,
        mode: 'replace',
        isActive: true,
        // "Replace everything" — switch an always-on playlist there off
        // instead of keeping it for the other hours (launch QA U15).
        ...(answer.replaceAlwaysOn ? { replaceAlwaysOn: true } : {}),
        confirmedDisplacedScheduleIds: ids,
      }),
      // The server found rules the page did not show: ask with ITS list.
      askAgain: async (displaced) => {
        const again = await ask(conflictsFromRefusal(displaced, ready.screens, ready.groups));
        setPhase('sending');
        return again.proceed;
      },
      onSending: (queue) => {
        for (const tg of queue) next.set(tg.key, { state: 'sending' });
        setResults(new Map(next));
      },
      onRound: (o) => {
        for (const a of o.added) next.set(a.target.key, { state: 'added' });
        for (const f of o.failed) {
          next.set(f.target.key, { state: 'failed', message: (f.error as { message?: string } | null)?.message || t('genericError') });
        }
        for (const d of o.declined) next.set(d.key, { state: 'declined' });
        setResults(new Map(next));
      },
    });
    void outcome;

    const addedNow = batch.filter((tg) => next.get(tg.key)?.state === 'added');
    const allTargets = targets;
    const allAdded = allTargets.every((tg) => next.get(tg.key)?.state === 'added');
    if (addedNow.length > 0) onDone();
    if (allAdded) {
      announce(t('doneAll', { count: screenCount(allTargets) }));
      setPhase('idle');
      onClose();
      return;
    }
    const addedAll = allTargets.filter((tg) => next.get(tg.key)?.state === 'added');
    announce(t('donePartial', {
      added: screenCount(addedAll),
      total: screenCount(allTargets),
      failed: screenCount(allTargets.filter((tg) => next.get(tg.key)?.state !== 'added')),
    }));
    setPhase('idle');
  };

  const status = (() => {
    if (phase === 'sending') return { tone: 'info' as const, text: t('pending', { count: screenCount(toSend.filter((tg) => results.get(tg.key)?.state === 'sending')) || sendCount }) };
    if (check.state === 'failed') return { tone: 'error' as const, text: t('checkFailed'), retry: check.retry };
    if (check.state === 'loading') return { tone: 'info' as const, text: t('checking') };
    if (windowChoice?.kind === 'choose' && !window_ && toSend.length > 0) return { tone: 'warn' as const, text: t('chooseRequired') };
    return null;
  })();

  const submitLabel = sendCount === 0
    ? t('submitNone')
    : isRetry ? t('retrySubmit', { count: sendCount }) : t('submit', { count: sendCount });

  return (
    <Shell
      title={t('addTitle')}
      subtitle={t('addSubtitle')}
      onClose={requestClose}
      busy={busy}
      footer={
        <>
          <p
            aria-live="polite"
            role="status"
            className={`text-xs mr-auto min-w-0 ${status?.tone === 'error' ? 'text-rose-700' : status?.tone === 'warn' ? 'text-amber-800' : 'text-slate-600'}`}
          >
            {status?.text}
            {phase === 'sending' && <span className="block text-slate-500">{t('pendingWait')}</span>}
          </p>
          {status && 'retry' in status && status.retry && (
            <button
              type="button"
              onClick={status.retry}
              className="px-3 py-2 text-sm font-semibold rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50"
            >
              {t('retry')}
            </button>
          )}
          <button
            type="button"
            onClick={requestClose}
            disabled={busy}
            className="px-4 py-2 text-sm font-semibold rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {t('cancel')}
          </button>
          <button
            type="button"
            onClick={() => void submit()}
            disabled={!canSubmit}
            className="px-4 py-2 text-sm font-bold rounded-lg text-white inline-flex items-center gap-2 disabled:opacity-50"
            style={{ background: 'var(--brand-primary, #3515E8)' }}
          >
            {phase === 'sending' && <Loader2 className="w-4 h-4 animate-spin" aria-hidden />}
            {submitLabel}
          </button>
        </>
      }
    >
      {mediaNotice && (
        <p role="status" className="mb-3 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-sm text-indigo-950">
          {mediaNotice}
        </p>
      )}
      {screensKnown.state !== 'ready' ? (
        <div className="py-10 text-center space-y-3">
          <p className="text-sm text-slate-500">
            {screensKnown.state === 'failed' ? t('screensFailed') : t('screensLoading')}
          </p>
          {screensKnown.state === 'failed' && (
            <button
              type="button"
              onClick={screensKnown.retry}
              className="px-3 py-2 text-sm font-semibold rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50"
            >
              {t('retry')}
            </button>
          )}
        </div>
      ) : screensKnown.data.length === 0 ? (
        // 2026-12-02 — with no screen paired at all this said "already plays on
        // every screen you have", which is true and useless: "Put on a screen"
        // dead-ended. Say what is missing and where to fix it.
        <div className="py-8 text-center space-y-3" data-no-screens="true">
          <p className="text-sm font-bold text-slate-800">{tTouch('noScreensTitle')}</p>
          <p className="text-sm text-slate-500 max-w-sm mx-auto">{tTouch('noScreensBody')}</p>
          <a
            // 2026-12-11 — comes back here (screen picker open) once a screen
            // is paired, to finish what "Put on a screen" started.
            href={(() => {
              const school = routeParams?.schoolId || (typeof window !== 'undefined' ? window.location.pathname.split('/')[1] || '' : '');
              return typeof window !== 'undefined'
                ? pairThenReturnHref(school, addScreensReturnPath(window.location.pathname))
                : `/${school}/screens`;
            })()}
            className="inline-flex items-center px-4 py-2 text-sm font-bold rounded-lg text-white"
            style={{ background: 'var(--brand-primary, #3515E8)' }}
          >
            {tTouch('noScreensAction')}
          </a>
        </div>
      ) : ready && addable.length === 0 && targets.length === 0 ? (
        <p className="text-sm text-slate-500 py-10 text-center">{t('alreadyEverywhere')}</p>
      ) : (
        <>
          <Step3Screens
            screens={visible}
            total={addable.length}
            groups={groups ?? []}
            search={search}
            setSearch={setSearch}
            selectedIds={pickedScreens}
            selectedCount={sendCount}
            onToggle={(id: string) => {
              if (busy) return;
              setPickedScreens((prev) => {
                const next = new Set(prev);
                if (next.has(id)) next.delete(id); else next.add(id);
                return next;
              });
              // Hand-editing a member downgrades the group to per-screen, so a
              // whole-group rule never ignores the operator's edit.
              setPickedGroups((prev) => {
                const next = new Set(prev);
                for (const g of groups ?? []) {
                  if ((g.screens ?? []).some((s) => s?.id === id)) next.delete(g.id);
                }
                return next;
              });
            }}
            onPickGroup={(group: any) => {
              if (busy) return;
              const ids: string[] = (group.screens || []).map((s: any) => s.id).filter(Boolean);
              if (!ids.length) return;
              const turningOff = ids.every((id) => pickedScreens.has(id));
              setPickedScreens((prev) => {
                const next = new Set(prev);
                ids.forEach((id) => (turningOff ? next.delete(id) : next.add(id)));
                return next;
              });
              setPickedGroups((prev) => {
                const next = new Set(prev);
                if (turningOff) next.delete(group.id); else next.add(group.id);
                return next;
              });
            }}
            onSetFaceMode={(faceScreenId: string, mode: 'MIRROR' | 'OWN') =>
              setFaceMode.mutate({ id: faceScreenId, mode, reason: 'add-screens-dialog' })
            }
            faceModePending={setFaceMode.isPending}
            onSkip={requestClose}
          />

          {targets.length > 0 && (
            <section className="mt-4 rounded-xl border border-slate-200 p-3" aria-labelledby="add-screens-selected-heading">
              <p id="add-screens-selected-heading" className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                {t('selectedHeading', { count: screenCount(targets) })}
              </p>
              {hiddenBySearch && <p className="text-xs text-slate-500 mt-0.5">{t('selectedHidden')}</p>}
              <ul aria-label={t('selectedLabel')} className="mt-2 space-y-1">
                {targets.map((tg) => {
                  const r = results.get(tg.key);
                  const label = tg.screenGroupId ? t('groupItem', { name: tg.name, count: tg.screenIds.length }) : tg.name;
                  return (
                    <li key={tg.key} className="flex items-center justify-between gap-2 text-sm min-h-[36px]">
                      <span className="min-w-0">
                        <span className="font-semibold text-slate-800">{label}</span>
                        {r && (
                          <span
                            className={`block text-xs ${r.state === 'added' ? 'text-emerald-700' : r.state === 'sending' ? 'text-slate-500' : 'text-rose-700'}`}
                          >
                            {r.state === 'added' && (<><Check className="inline w-3 h-3 mr-1" aria-hidden />{t('rowAdded')}</>)}
                            {r.state === 'sending' && t('rowSending')}
                            {r.state === 'failed' && t('rowFailed', { reason: r.message })}
                            {r.state === 'declined' && t('rowDeclined')}
                          </span>
                        )}
                      </span>
                      {r?.state !== 'added' && (
                        <button
                          type="button"
                          onClick={() => removeTarget(tg)}
                          disabled={busy}
                          aria-label={t('remove', { name: tg.name })}
                          className="shrink-0 rounded-lg p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                        >
                          <X className="w-4 h-4" aria-hidden />
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {windowChoice && (
            <section className="mt-4 rounded-xl border border-slate-200 p-3">
              <p className="text-xs font-bold text-slate-700 uppercase tracking-wider">{t('windowHeading')}</p>
              {windowChoice.kind === 'choose' && (
                <fieldset className="mt-2" disabled={busy}>
                  <legend className="text-sm text-slate-700 mb-2">{t('chooseHeading')}</legend>
                  <div role="radiogroup" aria-label={t('windowHeading')} className="space-y-1">
                    {windowChoice.options.map((w) => {
                      const k = windowKey(w);
                      const text = w.startTime === null && w.endTime === null && !w.daysOfWeek && !w.timeStart && !w.timeEnd
                        ? t('windowAlways')
                        : words(w).line;
                      return (
                        <label key={k} className="flex items-start gap-2 text-sm text-slate-800 min-h-[36px] cursor-pointer">
                          <input
                            type="radio"
                            name="add-screens-window"
                            className="mt-1"
                            checked={chosenWindow === k}
                            onChange={() => setChosenWindow(k)}
                          />
                          <span>{text}</span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
              )}
              {window_ && (
                <div data-testid="add-screens-window" className="mt-2 text-sm text-slate-800 space-y-0.5">
                  <p className="font-semibold">{words(window_).days} · {words(window_).hours}</p>
                  <p>{words(window_).dates}</p>
                  <p className="text-xs text-slate-500">
                    {windowChoice.kind === 'none' ? t('windowNone') : windowChoice.kind === 'agreed' ? t('windowSame') : null}
                  </p>
                  <p className="text-xs text-slate-500">{t('windowTimeZone')}</p>
                </div>
              )}
            </section>
          )}
        </>
      )}
    </Shell>
  );
}

/* ── Overlap ──────────────────────────────────────────────────────── */

const ALL_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const daysOf = (d: string | null | undefined) =>
  !d ? ALL_DAYS : d.split(',').map((x) => x.trim()).filter(Boolean);

/**
 * Do two windows land on the same day at the same time?
 *
 * Greg, 2026-09-16: "when i add a second schedule it should only allow me to
 * pick days and times that i dont already have scheduled...i should be able to
 * have multiple schedules but not overlapping each other on the same playlist".
 *
 * MOVED to playlistOps on 2026-09-16 and re-exported here. The cross-playlist
 * rule ("you cant have a screen active in two playlist at the same time unless
 * its scheduled") asks the identical question, and two copies of a day/time
 * intersection is how one of them silently goes wrong. Existing importers and
 * `firstCollision` below are unaffected.
 */
export { windowsCollide };

/** The part of a rule's dates still ahead; empty when it is over. */
const ahead = (r: RuleFields, nowMs: number) => ({
  from: Math.max(nowMs, r.startTime ? new Date(r.startTime).getTime() : 0),
  to: r.endTime ? new Date(r.endTime).getTime() : Infinity,
});

/**
 * The first rule of this playlist a new or changed one shares a moment with, or
 * null. One playlist may be booked for two dates: the hours have to collide AND
 * the dates to overlap. A missing start is now, a missing end never.
 */
export function firstCollision(
  candidate: RuleFields,
  existing: OpsScheduleRef[],
  ignoreIds: string[] = [],
  nowMs: number = Date.now(),
): OpsScheduleRef | null {
  const skip = new Set(ignoreIds);
  const mine = ahead(candidate, nowMs);
  for (const s of existing) {
    if (skip.has(s.id) || !windowsCollide(candidate, s)) continue;
    const theirs = ahead(s, nowMs);
    if (mine.from < theirs.to && theirs.from < mine.to) return s;
  }
  return null;
}

/** The form's day and time fields for a saved window, or the defaults of a new one. */
function savedWindowFields(saved: OpsScheduleRef | null): { days: string[]; timeStart: string; timeEnd: string } {
  if (!saved) return { days: ALL_DAYS, timeStart: '08:00', timeEnd: '15:00' };
  // An empty field is "no limit": every day, from midnight, to the end of the day.
  return { days: daysOf(saved.daysOfWeek), timeStart: saved.timeStart || '00:00', timeEnd: saved.timeEnd || '23:59' };
}

const sameDays = (a: string[], b: string[]) => a.length === b.length && a.every((d) => b.includes(d));

/* ── Edit / add a schedule ────────────────────────────────────────── */

type ScheduleDialogProps = {
  open: boolean;
  onClose: () => void;
  playlistId: string;
  /** The rule being changed; null adds a new one. */
  schedule: OpsScheduleRef | null;
  /**
   * Every rule this edit applies to (2026-09-16). Greg: "it should not show
   * multiple schedules per screen, one schedule covers all screens".
   *
   * The data model is one Schedule ROW per target, so a playlist on ten screens
   * has ten rows that all say "Every day · All day". The tab now groups them
   * into one card per WINDOW, and editing that card has to write the new window
   * to every row behind it — otherwise nine screens keep the old times and the
   * one card starts lying about what it covers.
   */
  applyToIds?: string[];
  /** How many screens these rules apply to — stated, never listed. */
  targetCount: number;
  /** Targets a NEW rule applies to, taken from what the playlist already has. */
  addTargets: { screenIds: string[]; groupIds: string[] };
  /** Every rule already on this playlist — a new window may not collide. */
  existingSchedules?: OpsScheduleRef[];
  /**
   * What every playlist plays where, for the "one screen, two playlists"
   * question a NEW window asks before it is sent (it can stand down another
   * playlist on these screens). Unknown = nothing is sent.
   */
  replacementLists: Known<ReplacementLists>;
  /** Named in that question. */
  playlistName?: string | null;
  onDone: () => void;
};

/**
 * The hosts keep this mounted all the time and only switch `open`, so the form
 * itself mounts when the dialog opens: its fields start from the schedule that
 * was clicked, and nothing typed last time is left over.
 */
export function ScheduleDialog({ open, ...props }: ScheduleDialogProps) {
  if (!open) return null;
  return <ScheduleDialogForm key={props.schedule?.id ?? 'new'} {...props} />;
}

function ScheduleDialogForm({
  onClose,
  playlistId,
  schedule,
  applyToIds,
  targetCount,
  addTargets,
  existingSchedules = [],
  replacementLists,
  playlistName,
  onDone,
}: Omit<ScheduleDialogProps, 'open'>) {
  const tDialogs = useTranslations('playlistDialogs');
  const tConflict = useTranslations('playlistConflict');
  const tReach = useTranslations('playlistsPage.reach');
  const locale = useLocale();
  const { rule: ruleWords } = usePlaylistWords();
  const saved = schedule && !isAlwaysOnWindow(schedule) ? schedule : null;
  const [opened] = useState(() => savedWindowFields(saved));
  const [activate, setActivate] = useState(!saved);
  const [days, setDays] = useState<string[]>(opened.days);
  const [timeStart, setTimeStart] = useState(opened.timeStart);
  const [timeEnd, setTimeEnd] = useState(opened.timeEnd);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const createSchedule = useCreateSchedule();
  const updateSchedule = useUpdateSchedule();

  const hasTargets = addTargets.screenIds.length > 0 || addTargets.groupIds.length > 0;

  /**
   * Two schedules on one playlist must not want the same screen at the same
   * moment (Greg: "i should be able to have multiple schedules but not
   * overlapping each other on the same playlist"). Checked against what the
   * picker currently shows, so the block appears as the operator chooses —
   * not after they press Save.
   *
   * Editing ignores the rows it is editing, or a window would always be found
   * colliding with itself.
   */
  // Always-on clears the window (null, not undefined, so it really clears); a
  // windowed rule is what was picked. A field nobody changed keeps the stored
  // value, so Save on an untouched form stores the schedule it opened with —
  // also one with no day limit or no start or end time.
  const win = activate
    ? { daysOfWeek: null, timeStart: null, timeEnd: null }
    : {
      daysOfWeek: saved && sameDays(days, opened.days) ? saved.daysOfWeek || null : days.join(','),
      timeStart: saved && timeStart === opened.timeStart ? saved.timeStart || null : timeStart,
      timeEnd: saved && timeEnd === opened.timeEnd ? saved.timeEnd || null : timeEnd,
    };
  // A new rule runs between the dates picked here. One that is changed keeps
  // its own: a save changes days and hours, not dates.
  const picked = () => (activate ? scheduleDates('', '') : scheduleDates(startDate, endDate));
  const collision = firstCollision(
    { ...win, ...(schedule ? { startTime: schedule.startTime, endTime: schedule.endTime } : picked()) },
    existingSchedules,
    schedule ? (applyToIds && applyToIds.length > 0 ? applyToIds : [schedule.id]) : [],
  );
  const collisionText = collision
    ? tDialogs('overlaps', { window: ruleWords(collision) })
    : null;
  // None of the days picked lies between the dates: it could never play. For a
  // new rule the fields below say so; the dates of a saved one are not in them.
  const isoOf = (at: OpsScheduleRef['endTime']) => (at ? toLocalIsoDate(new Date(at)) : '');
  const isOver = !!schedule?.endTime && new Date(schedule.endTime).getTime() <= Date.now();
  const never = activate || isOver ? null : noDayBetweenWarning(
    days,
    schedule ? isoOf(schedule.startTime) : startDate,
    schedule ? isoOf(schedule.endTime) : endDate,
    locale,
  );

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      if (schedule) {
        // Every row behind this card, not just the sample it was built from.
        const ids = applyToIds && applyToIds.length > 0 ? applyToIds : [schedule.id];
        await Promise.all(ids.map((id) => updateSchedule.mutateAsync({ id, ...win } as any)));
      } else {
        const base = {
          playlistId,
          ...picked(),
          priority: 0,
          mode: 'replace' as const,
          isActive: true,
          ...(activate ? {} : { daysOfWeek: days.join(','), timeStart, timeEnd }),
        };
        const targets: RuleTarget[] = [
          ...addTargets.groupIds.map((screenGroupId) => ({ screenGroupId })),
          ...addTargets.screenIds.map((screenId) => ({ screenId })),
        ];
        const name = playlistName || tDialogs('thisPlaylist');
        // A new window can stand down another playlist on these screens: ask
        // first, from lists that really arrived, and send what was agreed.
        const answer = await confirmReplacement({
          lists: replacementLists,
          targets,
          window: base,
          excludePlaylistId: playlistId,
          playlistName: name,
          t: tConflict,
          cancelLabel: tConflict('cancel'),
        });
        if (answer.state === 'unknown') {
          answer.retry?.();
          setError(answer.retry ? tDialogs('checkFailed') : tDialogs('checking'));
          return;
        }
        if (answer.state === 'cancelled') return;
        const outcome = await sendReplacingRules<(typeof targets)[number], ScheduleCreateBody>({
          targets,
          confirmed: answer.confirmed,
          create: (body) => createSchedule.mutateAsync(body),
          bodyFor: (target, ids) => ({
            ...base,
            ...target,
            ...(answer.replaceAlwaysOn ? { replaceAlwaysOn: true } : {}),
            confirmedDisplacedScheduleIds: ids,
          }),
          askAgain: (displaced) => askAgainFromServer(displaced, {
            screens: replacementLists.state === 'ready' ? replacementLists.data.screens : [],
            groups: replacementLists.state === 'ready' ? replacementLists.data.groups : [],
            playlistName: name,
            t: tConflict,
            cancelLabel: tConflict('cancel'),
          }),
        });
        if (outcome.added.length > 0) onDone();
        if (outcome.failed.length > 0 || outcome.declined.length > 0) {
          // Honest, and nothing resent behind the operator's back: what was
          // added stays added; Save again sends the window to every target,
          // and the server folds a repeat into the rule it already has.
          const first = outcome.failed[0]?.error as { message?: string } | undefined;
          setError(tDialogs('donePartial', {
            added: outcome.added.length,
            total: targets.length,
            failed: outcome.failed.length + outcome.declined.length,
          }) + (first?.message ? ` ${first.message}` : ''));
          return;
        }
      }
      onDone();
      onClose();
    } catch (e: any) {
      setError(e?.message || tDialogs('scheduleNotSaved'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Shell
      title={schedule ? tDialogs('editSchedule') : tDialogs('addSchedule')}
      subtitle={tDialogs('scheduleSubtitle')}
      onClose={() => { if (!busy) onClose(); }}
      busy={busy}
      footer={
        <>
          {error && <p className="text-xs text-rose-600 mr-auto">{error}</p>}
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="px-4 py-2 text-sm font-semibold rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {tDialogs('cancel')}
          </button>
          <button
            type="button"
            onClick={() => void submit()}
            disabled={busy || (!schedule && !hasTargets) || (!activate && days.length === 0) || !!never || !!collision}
            className="px-4 py-2 text-sm font-bold rounded-lg text-white inline-flex items-center gap-2 disabled:opacity-50"
            style={{ background: 'var(--brand-primary, #3515E8)' }}
          >
            {busy && <Loader2 className="w-4 h-4 animate-spin" aria-hidden />}
            {tDialogs('saveSchedule')}
          </button>
        </>
      }
    >
      {!schedule && !hasTargets ? (
        <p className="text-sm text-slate-500 py-10 text-center">
          {tDialogs('scheduleNoScreens')}
        </p>
      ) : (
        <>
          {!activate && days.length === 0 && (
            <p role="alert" className="mb-3 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
              {tDialogs('schedulePickDay')}
            </p>
          )}
          {schedule && never && (
            <p role="alert" className="mb-3 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
              {tReach(never.words.key, never.words.values)}
            </p>
          )}
          {collisionText && (
            <p role="alert" className="mb-3 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
              {collisionText}
            </p>
          )}
          <Step4Publish
            finishLabel={tDialogs('saveSchedule')}
            activate={activate}
            setActivate={setActivate}
            startDate={startDate}
            setStartDate={setStartDate}
            endDate={endDate}
            setEndDate={setEndDate}
            timeStart={timeStart}
            setTimeStart={setTimeStart}
            timeEnd={timeEnd}
            setTimeEnd={setTimeEnd}
            days={days}
            toggleDay={(d: string) =>
              setDays((prev) => (prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d]))
            }
            screensPicked={targetCount}
          />
        </>
      )}
    </Shell>
  );
}
