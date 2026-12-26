"use client";

/**
 * AssetUsageSection — "where is this asset actually playing?"
 *
 * Media Library v1 handoff §15 calls this the highest-value missing piece of
 * product information, and §22 makes the truth rules non-negotiable:
 *
 *   - counts come from real references (GET /assets/:id/usage), never from
 *     whatever happened to be loaded in the client;
 *   - UNKNOWN usage says "can't check", NEVER "0" and never "unused" — a
 *     missing/erroring endpoint must not read as permission to delete;
 *   - "currently reaching N screens" requires real active-schedule evidence,
 *     so it only renders when the server reports screensReached > 0 and every
 *     scheduled playlist is on now. One with its own hours, or booked for
 *     later, is "scheduled" (2026-12-26);
 *   - protected emergency content is visually AND semantically distinct.
 *
 * Purely presentational: the caller owns the query so the same component
 * serves the detail modal and the in-use deletion block.
 */

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, HelpCircle, Loader2, MonitorPlay, RefreshCw, ShieldAlert } from 'lucide-react';
import { useRemovalWords } from '@/components/playlists/v1/removalPreview';
import type { AssetUsage } from '@/hooks/use-api';

export function AssetUsageSection({
  usage,
  isLoading,
  isError,
  onRetry,
  compact,
}: {
  usage: AssetUsage | null | undefined;
  isLoading: boolean;
  isError: boolean;
  onRetry?: () => void;
  /** Deletion-block rendering: drop the section heading and the expander. */
  compact?: boolean;
}) {
  const tx = useTranslations('assetsLib.usage');
  const [expanded, setExpanded] = useState(false);

  const heading = compact ? null : (
    <div className="flex items-center gap-1.5">
      <MonitorPlay className="w-3.5 h-3.5 text-slate-400" />
      <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500">{tx('usageAndImpact')}</h3>
    </div>
  );

  // ── Loading ───────────────────────────────────────────────────────
  if (isLoading) {
    return (
      <section className="space-y-2" aria-busy="true" data-testid="asset-usage">
        {heading}
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 flex items-center gap-2">
          <Loader2 className="w-3.5 h-3.5 text-slate-400 animate-spin motion-reduce:animate-none" />
          <p className="text-xs text-slate-600">{tx('checkingWhereThisAssetIsUsed')}</p>
        </div>
      </section>
    );
  }

  // ── Unknown (endpoint missing / errored) — never "0", never "unused" ──
  if (isError || !usage) {
    return (
      <section className="space-y-2" data-testid="asset-usage">
        {heading}
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-3">
          <div className="flex items-start gap-2">
            <HelpCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <p className="text-xs font-bold text-amber-900">{tx('cantCheckUsageRightNow')}</p>
              <p className="text-[11px] text-amber-800 leading-relaxed mt-0.5">
                {tx('weCouldntCheckWhereThisFile')}
              </p>
              {onRetry && (
                <button
                  type="button"
                  onClick={onRetry}
                  className="mt-2 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 min-h-11 sm:min-h-0 rounded-md bg-white border border-amber-300 text-amber-900 text-[11px] font-bold hover:bg-amber-100"
                >
                  <RefreshCw className="w-3 h-3" />{' '}{tx('tryAgain')}
                </button>
              )}
            </div>
          </div>
        </div>
      </section>
    );
  }

  // ── Protected emergency content ───────────────────────────────────
  if (usage.protectedEmergency) {
    return (
      <section className="space-y-2" data-testid="asset-usage">
        {heading}
        <div className="rounded-lg border border-rose-300 bg-rose-50 p-3">
          <div className="flex items-start gap-2">
            <ShieldAlert className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <p className="text-xs font-bold text-rose-900">{tx('protectedEmergencyContent')}</p>
              <p className="text-[11px] text-rose-800 leading-relaxed mt-0.5">
                {tx('itsUsedForEmergencyAlertsSo')}
              </p>
            </div>
          </div>
        </div>
      </section>
    );
  }

  const { playlists, totals } = usage;
  const playlistCount = totals?.playlists ?? playlists.length;

  // ── Known, and used by nothing ────────────────────────────────────
  if (playlistCount === 0) {
    return (
      <section className="space-y-2" data-testid="asset-usage">
        {heading}
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 flex items-start gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
          <div>
            <p className="text-xs font-bold text-slate-700">{tx('notUsedByAnyPlaylist')}</p>
            <p className="text-[11px] text-slate-600 leading-relaxed mt-0.5">
              {tx('itIsntOnAnyScreenRight')}
            </p>
          </div>
        </div>
      </section>
    );
  }

  // ── Known, and in use ─────────────────────────────────────────────
  const reach = totals?.screensReached ?? 0;
  const locations = totals?.locations ?? 0;
  const allOnNow = playlists.every((p) => p.activeNow || !p.scheduled);
  const reachKey = allOnNow
    ? (locations > 0 ? 'reachingAcross' : 'reaching')
    : (locations > 0 ? 'scheduledOnAcross' : 'scheduledOn');

  return (
    <section className="space-y-2" data-testid="asset-usage">
      {heading}
      <div className="rounded-lg border border-indigo-200 bg-indigo-50 p-3">
        <div className="flex items-start gap-2">
          <MonitorPlay className="w-4 h-4 text-indigo-700 shrink-0 mt-0.5" />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-indigo-900">
              {tx('usedIn', { count: playlistCount })}
            </p>
            <p className="text-[11px] text-indigo-800 leading-relaxed mt-0.5">
              {reach > 0
                ? tx(reachKey, { screens: reach, ...(locations > 0 ? { locations } : {}) })
                : tx(playlists.some((p) => p.bookedFrom) ? 'scheduledForLater' : 'notOnAnyScreenRightNow')}
            </p>
          </div>
        </div>

        {!compact && playlists.length > 0 && (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
            className="mt-1 inline-flex items-center gap-1 min-h-11 sm:min-h-0 text-[11px] font-bold text-indigo-700 hover:text-indigo-900"
          >
            {expanded ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
            {expanded ? tx('hideThePlaylists') : tx('showThePlaylists')}
          </button>
        )}

        {(compact || expanded) && playlists.length > 0 && (
          <ul className="mt-2 space-y-1.5 list-none p-0 m-0">
            {playlists.map((p) => (
              <li key={p.id} className="rounded-md bg-white border border-indigo-100 px-2.5 py-2">
                <p className="text-[11px] font-bold text-slate-800 truncate">{p.name}</p>
                <p className="text-[10px] text-slate-600 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span>{tx('items', { count: p.itemCount ?? 0 })}</span>
                  <span aria-hidden="true">·</span>
                  <span>{tx(p.scheduled ? 'scheduled' : p.bookedFrom ? 'scheduledForLater' : 'notScheduled')}</span>
                  {p.activeNow && (
                    <>
                      <span aria-hidden="true">·</span>
                      {/* "Active now", not "On screen now" (2026-09-01,
                          Codex truth audit) — this traversal proves a
                          schedule is eligible right now and targets real
                          screens; it checks no render-proof at all, so it
                          must stop short of claiming anything about the
                          physical screen. Matches the word Templates/
                          Playlists use for the identical underlying claim. */}
                      <span className="font-bold text-emerald-700">{tx('activeNow')}</span>
                    </>
                  )}
                  {p.screensReached > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{tx('screens', { count: p.screensReached })}</span>
                    </>
                  )}
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

/**
 * The §16 "this asset is currently in use" block — shown INSTEAD of a plain
 * delete confirmation when the pre-flight usage check (or the server's 409
 * ASSET_IN_USE, which carries the same usage) says the asset is referenced.
 * Its Delete button is the in-use confirmation: the caller sends
 * `?confirm=in-use`, which the server requires before it strips an asset out
 * of playlists (2026-09-26).
 */
export function AssetInUseBlock({
  assetName,
  usage,
  onReviewUsage,
  onDelete,
  onCancel,
}: {
  assetName: string;
  usage: AssetUsage;
  onReviewUsage: () => void;
  onDelete: () => void;
  onCancel: () => void;
}) {
  const tx = useTranslations('assetsLib.usage');
  const playlistCount = usage.totals?.playlists ?? usage.playlists.length;
  const reach = usage.totals?.screensReached ?? 0;
  const removal = useRemovalWords().files(usage.removal);
  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="asset-in-use-title"
      data-testid="asset-in-use-block"
      className="w-full max-w-md max-h-[90vh] flex flex-col bg-white rounded-2xl shadow-2xl border border-slate-200 p-5 space-y-4"
    >
      <div className="flex items-start gap-3">
        <span className="w-9 h-9 rounded-full bg-amber-100 flex items-center justify-center shrink-0">
          <AlertTriangle className="w-4.5 h-4.5 text-amber-700" />
        </span>
        <div className="min-w-0">
          <h2 id="asset-in-use-title" className="text-sm font-bold text-slate-900">
            {tx('thisFileIsInUse')}
          </h2>
          <p className="text-xs text-slate-600 leading-relaxed mt-1">
            {tx(reach > 0 ? 'inUseReaching' : 'inUse', { count: playlistCount, ...(reach > 0 ? { screens: reach } : {}) })}
          </p>
          <p className="text-[11px] text-slate-500 mt-1 break-all">{assetName}</p>
        </div>
      </div>

      {/* Scrolls when it is long, so that the title and the buttons stay in view. */}
      <div className="min-h-0 overflow-y-auto space-y-4">
        {removal.length > 0 && (
          <ul data-testid="asset-removal-preview" className="rounded-lg border border-amber-300 bg-amber-50 p-3 space-y-1.5 text-xs text-amber-900 leading-relaxed">
            {removal.map((line, i) => <li key={i}>{line}</li>)}
          </ul>
        )}
        <AssetUsageSection usage={usage} isLoading={false} isError={false} compact />
      </div>

      <div className="flex gap-2 justify-end pt-1">
        <button
          type="button"
          onClick={onCancel}
          className="px-4 py-2 min-h-11 sm:min-h-0 rounded-lg bg-white border border-slate-300 text-slate-700 text-xs font-bold hover:bg-slate-50"
        >
          {tx('cancel')}
        </button>
        <button
          type="button"
          onClick={onReviewUsage}
          className="px-4 py-2 min-h-11 sm:min-h-0 rounded-lg bg-white border border-slate-300 text-slate-700 text-xs font-bold hover:bg-slate-50"
        >
          {tx('reviewUsage')}
        </button>
        <button
          type="button"
          onClick={onDelete}
          className="px-4 py-2 min-h-11 sm:min-h-0 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold"
        >
          {tx('deleteAnyway')}
        </button>
      </div>
    </div>
  );
}
