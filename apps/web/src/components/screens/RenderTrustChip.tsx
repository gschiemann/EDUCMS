"use client";

/**
 * RenderTrustChip — operator-facing render-proof trust line (2026-08-24).
 *
 * Surfaces the render-proof signal (Screen.lastRenderedAt / renderHealth,
 * apps/api/src/screens/render-proof.ts) directly on the Screens list, so
 * the industry's #1 signage complaint — "is my screen actually showing the
 * right thing?" — has a real, positive-proof answer instead of just a
 * ping-derived ONLINE badge (which a frozen kiosk still passes for free).
 * Classification is delegated to the pure `deriveRenderTrustGrade` in
 * `./renderTrust` (unit-tested there); this file is presentation only.
 *
 * Six variants (see renderTrust.ts grading — 2026-08-25 calm-down):
 *   painting     — green, quiet: "Rendering ✓ · verified {time} ago"
 *   not-painting — THE money state: reachable but no proof of a paint
 *                  within the render-proof window. Styled to break from
 *                  every other soft pastel chip on the row on purpose —
 *                  this is the one verdict an operator must not miss.
 *   unknown      — quiet neutral: no player build has reported yet. Never
 *                  styled as an alarm — an older player build or a screen
 *                  that JUST paired hasn't had a chance to prove anything.
 *   offline      — renders NOTHING. The screen's existing OFFLINE/PENDING/
 *                  REVOKED badge already owns that message; a second
 *                  neutral-or-alarming line next to it would double-alarm.
 *
 * 2026-09-27 — the idle proofs say what they are (renderTrust.ts
 * `idleProofKind`) instead of all reading "nothing scheduled yet":
 *   downloading          — calm sky: the new file is downloading, with its
 *                          progress when a fresh snapshot is passed in
 *   content-unavailable  — rose: every scheduled file failed to load
 *   content-loading / connecting — calm sky, nothing claimed beyond that
 * and a painting screen whose NEW content is held behind the old while it
 * downloads says so instead of the unqualified green.
 *
 * No live ticker: `verifiedAgo` is a pre-formatted string the caller
 * computes once at render (page.tsx's own `timeAgo(screen.lastRenderedAt)`
 * — the same helper already used for the row's `lastPingAt` chip), so the
 * wording matches the rest of the row exactly and this component stays
 * free of date math. The Screens page already refetches on its normal
 * cadence, which is what advances the displayed age.
 */

import { AlertTriangle, Download } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { deriveRenderTrustGrade, type RenderHealth } from './renderTrust';
import { copy, downloadLine, liveDownload, type BackupPlaylist, type ContentDownload, type OpsMessage } from './contentDownload';

export function RenderTrustChip({
  status,
  renderHealth,
  renderStale,
  verifiedAgo,
  verifiedFull,
  lastRenderedAtMs,
  lastRenderedHash,
  authState,
  download,
  backupPlaylist,
}: {
  /** Live-computed Screen.status (ONLINE / OFFLINE / PENDING / REVOKED). */
  status?: string | null;
  renderHealth?: RenderHealth | null;
  renderStale?: boolean | null;
  /** Pre-formatted relative time since the last render-proof POST, e.g.
   *  "18s ago" (page.tsx's `timeAgo(screen.lastRenderedAt)`). Null/undefined
   *  when there's no render-proof timestamp to show yet. */
  verifiedAgo?: string | null;
  /** Full datetime for the tooltip (page.tsx's `fullDateTime`), same
   *  chip-plus-tooltip pairing convention as the row's lastPingAt chip. */
  verifiedFull?: string | null;
  /** Server clock (ms) of the last render-proof POST — grades a stale
   *  signal into checking / alarm / chronic (2026-08-25 calm-down). */
  lastRenderedAtMs?: number | null;
  /** `Screen.lastRenderedHash` — separates a liveness-only (idle) proof
   *  from proof that operator content is on the glass (2026-08-25 v1.1.6). */
  lastRenderedHash?: string | null;
  /** `Screen.authState` — server-stamped credential verdict (2026-08-30);
   *  'REPAIR_REQUIRED' outranks the green states. */
  authState?: string | null;
  /**
   * What the screen says it is downloading (`deriveContentDownload`,
   * 2026-09-27). Only a FRESH one adds progress; a stale one is ignored.
   */
  download?: ContentDownload | null;
  /**
   * The screen is on its BACKUP playlist (`readBackupPlaylist`, 2026-11-13):
   * content is on the glass, and it is not the playlist that was scheduled.
   * Turns the green state amber; every louder state is unchanged.
   */
  backupPlaylist?: BackupPlaylist | null;
}) {
  const t = useTranslations();
  const say = (m: { en: string; message: OpsMessage }) => t(m.message.key, m.message.values);
  const variant = deriveRenderTrustGrade({
    status,
    renderHealth,
    renderStale,
    lastRenderedAtMs,
    lastRenderedHash,
    authState,
  });
  const live = liveDownload(download);

  if (variant === 'offline') return null;

  if (variant === 'alert-not-painted') {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-lg bg-red-600 text-white shadow-sm" title={t('screens.trust.alertNotPaintedTitle')}>
        <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
        {t('screens.trust.alertNotPainted')}
      </span>
    );
  }


  // ── CREDENTIAL TRUST GONE (2026-08-30 reliability program) ──────────
  // The server downgraded this device to temporary 1-hour tokens
  // (`requiresRePair` at register). It may well be painting — which is
  // exactly why an unqualified green would be a lie. Amber, actionable,
  // and specific: the fix is verifying the screen, nothing else.
  if (variant === 'repair-required') {
    return (
      <span
        className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-lg bg-amber-500 text-amber-950 shadow-sm"
        title={t('screens.trust.repairTitle')}
      >
        <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
        {t('screens.status.repairRequired')}{verifiedAgo ? ` · showing content ${verifiedAgo}` : ''}
      </span>
    );
  }

  // ── ALERT ON GLASS, SERVER UNREACHABLE (2026-08-30 deep audit A-F10) ──
  // The screen is correctly HOLDING an emergency it cannot re-confirm
  // (network/credential failure mid-alert). That posture is right — never
  // drop an alert on a failure — but an ALL-CLEAR cannot reach this screen
  // until it reconnects, and pretending otherwise is the lie this chip
  // ends. Red: this is the one to walk to.
  if (variant === 'alert-unconfirmed') {
    return (
      <span
        className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-lg bg-red-600 text-white shadow-sm"
        title="This screen is showing an emergency alert it has NOT been able to re-confirm with the server for 2+ minutes (network or credential failure mid-alert). Holding the alert is correct — but an all-clear cannot reach it until it reconnects. If the emergency is over, clear this screen in person or restore its connection."
      >
        <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
        Showing alert — lost server contact{verifiedAgo ? ` · ${verifiedAgo}` : ''}
      </span>
    );
  }

  // ── VIDEO FROZEN ON GLASS (2026-08-30 deep audit D-2) ───────────────
  // The compositor paints (heartbeats green everywhere else) but the
  // active video hasn't advanced a frame — the player's stall watchdog is
  // mid-recovery. If recovery fails it fails the item and the rotation
  // moves on, so this chip is usually transient; chronic appearances mean
  // a broken file or a decoder problem on that hardware.
  if (variant === 'media-stalled') {
    return (
      <span
        className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-lg bg-orange-500 text-orange-950 shadow-sm"
        title={t('screens.trust.stalledTitle')}
      >
        <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
        Video stuck — fixing itself{verifiedAgo ? ` · ${verifiedAgo}` : ''}
      </span>
    );
  }

  // ── THE PREVIOUS CONTENT, HELD WHILE THE NEW DOWNLOADS (2026-09-27) ──
  // The picture is real — it is the OLD content. The new playlist waits for
  // its file to be whole on the screen. Green would say "your content is on
  // the glass", and the content the operator just published is not.
  if (variant === 'painting' && live?.state === 'held') {
    return (
      <span
        className="inline-flex items-center gap-1 text-[10px] font-semibold px-2.5 py-1 rounded-lg bg-sky-50 text-sky-700"
        title={say(copy('screens.contentState.showingPreviousDetail'))}
      >
        <Download className="w-3 h-3 shrink-0" aria-hidden="true" />
        {say(downloadLine('showing-previous', live))}{verifiedAgo ? ` · ${verifiedAgo}` : ''}
      </span>
    );
  }

  // On its backup playlist (2026-11-13, player rule 20): something IS on the
  // glass, and it is not what the operator scheduled. Never the green tick.
  if (variant === 'painting' && backupPlaylist) {
    return (
      <span
        className="inline-flex items-center gap-1 text-[10px] font-semibold px-2.5 py-1 rounded-lg bg-amber-50 text-amber-800"
        title={say(copy('screens.contentState.backupPlaylistDetail', { from: backupPlaylist.from, to: backupPlaylist.to }))}
      >
        <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
        {say(copy('screens.contentState.backupPlaylist'))} · {say(copy('screens.contentState.backupPlaylistEvidence', { from: backupPlaylist.from }))}
      </span>
    );
  }

  if (variant === 'painting') {
    return (
      <span
        className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-600"
        title={
          verifiedFull
            ? t('screens.trust.paintingTitleAt', { time: verifiedFull })
            : t('screens.trust.paintingTitle')
        }
      >
        Showing content ✓{verifiedAgo ? ` · checked ${verifiedAgo}` : ''}
      </span>
    );
  }

  // ── THE PLAYER'S OWN STATES, SAID FOR WHAT THEY ARE (2026-09-27) ───
  // Each used to fall into "nothing scheduled yet" below. None is green: none
  // proves the operator's content is on the glass.
  if (variant === 'content-unavailable') {
    return (
      <span
        className="inline-flex items-center gap-1 text-[10px] font-bold px-2.5 py-1 rounded-lg bg-rose-50 text-rose-700"
        title={say(copy('screens.contentState.unavailableDetail'))}
      >
        <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
        {say(copy('screens.contentState.unavailable'))}{verifiedAgo ? ` · ${verifiedAgo}` : ''}
      </span>
    );
  }
  if (variant === 'downloading' || ((variant === 'idle' || variant === 'connecting' || variant === 'content-loading') && live)) {
    // The splash's own download, or a fresher snapshot over an older idle proof.
    const held = live?.state === 'held';
    return (
      <span
        className="inline-flex items-center gap-1 text-[10px] font-semibold px-2.5 py-1 rounded-lg bg-sky-50 text-sky-700"
        title={say(copy(held ? 'screens.contentState.showingPreviousDetail' : 'screens.contentState.downloadingDetail'))}
      >
        <Download className="w-3 h-3 shrink-0" aria-hidden="true" />
        {say(downloadLine(held ? 'showing-previous' : 'downloading', live))}{verifiedAgo ? ` · ${verifiedAgo}` : ''}
      </span>
    );
  }
  if (variant === 'content-loading' || variant === 'connecting') {
    const loading = variant === 'content-loading';
    return (
      <span
        className="text-[10px] font-semibold px-2.5 py-1 rounded-lg bg-sky-50 text-sky-700"
        title={say(copy(loading ? 'screens.contentState.loadingDetail' : 'screens.contentState.connectingDetail'))}
      >
        {say(copy(loading ? 'screens.contentState.loading' : 'screens.contentState.connecting'))}
        {verifiedAgo ? ` · ${verifiedAgo}` : ''}
      </span>
    );
  }

  // ── ALIVE, NOTHING SCHEDULED (2026-08-25, v1.1.6) ──────────────────
  // A brand-new panel used to show NOTHING here, and on the night of the
  // field install "nothing" read as "broken". It is now a positive, calm
  // statement of the actual situation — the panel is painting, there is
  // just no content on it yet. Deliberately not green: green is reserved
  // for proof that the operator's OWN content is on the glass.
  if (variant === 'idle') {
    return (
      <span
        className="text-[10px] font-semibold px-2.5 py-1 rounded-lg bg-sky-50 text-sky-700"
        title={t('screens.trust.idleTitle')}
      >
        Screen on · nothing scheduled yet{verifiedAgo ? ` · ${verifiedAgo}` : ''}
      </span>
    );
  }

  // ── PAUSED ON THE SCREEN (2026-09-01, TC22 field find) ─────────────
  // An operator stopped playback from the remote with content still
  // scheduled. This used to read "nothing scheduled" — false. Say what the
  // player proves: alive, content assigned, waiting for Resume on the glass.
  if (variant === 'paused') {
    return (
      <span
        className="text-[10px] font-semibold px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700"
        title={t('screens.trust.pausedTitle')}
      >
        Paused on the screen{verifiedAgo ? ` · ${verifiedAgo}` : ''}
      </span>
    );
  }

  // Stale under 5 minutes — the reload/OTA self-healing window. A soft
  // "checking" instead of the siren: red chips that fire during every
  // refresh push train the operator to ignore the one red that matters
  // (operator, launch night: "why do i get these bright ass red alerts all
  // the time now").
  if (variant === 'checking') {
    return (
      <span
        className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-lg bg-amber-50 text-amber-700"
        title={t('screens.trust.checkingTitle')}
      >
        Confirming picture{verifiedAgo ? `… · last seen ${verifiedAgo}` : '…'}
      </span>
    );
  }

  // Stale beyond 48 hours — chronic condition, documented calmly. The red
  // alarm is reserved for "WAS painting recently and stopped".
  if (variant === 'stale-chronic') {
    return (
      <span
        className="text-[10px] font-semibold px-2.5 py-1 rounded-lg bg-slate-100 text-slate-500"
        title={t('screens.trust.chronicTitle')}
      >
        No picture confirmed{verifiedAgo ? ` since ${verifiedFull ?? verifiedAgo}` : ' in 48h+'}
      </span>
    );
  }

  if (variant === 'not-painting') {
    return (
      <span
        className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-lg bg-red-600 text-white shadow-sm"
        title={t('screens.trust.notPaintingTitle')}
      >
        <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
        No picture confirmed{verifiedAgo ? ` · last picture ${verifiedAgo}` : ''} — still responds
      </span>
    );
  }

  // 'unknown' — quiet neutral, never an alarm.
  return (
    <span
      className="text-[10px] font-semibold px-2.5 py-1 rounded-lg bg-slate-100 text-slate-400"
      title={t('screens.trust.unknownTitle')}
    >
      Can&rsquo;t confirm picture yet · older player
    </span>
  );
}
