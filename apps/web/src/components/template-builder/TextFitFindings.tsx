'use client';

/**
 * Review's "Text is cut off" findings (owner-reported bug, 2026-12-12).
 *
 * Loaded by SuggestionsPanel only when the Review tab opens, with the
 * measuring code (text-fit-measure.tsx) loaded on top of that, so neither is
 * part of the editor's first load. Measures when the tab opens, when the
 * template changes while it is open (debounced) and when a font finishes
 * loading — never on every keystroke or render. Saving is never blocked: the
 * findings only add to Review's count.
 *
 * It reads nothing from the editor's store, translations or icon set itself:
 * SuggestionsPanel hands them in. A lazily loaded chunk that imported those
 * shared modules made the bundler re-split them and grew the total bundle by
 * about 32 KB.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal, flushSync } from 'react-dom';
import type { Zone } from './types';
import { textFitSuggestions, type TextFitMeasurement } from './text-fit';

const DEBOUNCE_MS = 400;

export interface TextFitFindingsProps {
  zones: readonly Zone[];
  screenWidth: number;
  screenHeight: number;
  /** One Undo step: the store's updateZone(id, patch, true). */
  onApply: (zoneId: string, patch: Partial<Zone>) => void;
  /** Open the widget's page and select it. */
  onReveal: (zoneId: string) => void;
  /** The `touchBuild` translator. */
  t: (key: string, values?: Record<string, string | number>) => string;
  warnIcon: ReactNode;
  fixIcon: ReactNode;
  /** The number of findings; null while the first check is still running. */
  onCount: (n: number | null) => void;
}

export default function TextFitFindings({ zones, screenWidth, screenHeight, onApply, onReveal, t, warnIcon, fixIcon, onCount }: TextFitFindingsProps) {
  const meta = { screenWidth, screenHeight };
  const [measured, setMeasured] = useState<{ results: TextFitMeasurement[]; zonesAt: readonly Zone[] | null; fontTick: number }>({ results: [], zonesAt: null, fontTick: 0 });
  const [fontTick, setFontTick] = useState(0);
  // The hidden probe the measuring draws into (text-fit-measure ProbeMount):
  // a design-size box off screen, rendered through a portal in this tree.
  const [probe, setProbe] = useState<ReactNode>(null);
  const probeHost = useRef<HTMLDivElement | null>(null);
  const mount = useCallback((node: ReactNode) => {
    flushSync(() => setProbe(node));
    return probeHost.current;
  }, []);

  // A font that arrives late changes how text wraps: measure again.
  useEffect(() => {
    const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
    if (!fonts || typeof fonts.addEventListener !== 'function') return;
    const onDone = () => setFontTick((n) => n + 1);
    fonts.addEventListener('loadingdone', onDone);
    return () => fonts.removeEventListener('loadingdone', onDone);
  }, []);

  useEffect(() => {
    let stale = false;
    const timer = setTimeout(async () => {
      try {
        const { measureTextFit } = await import('./text-fit-measure');
        const results = await measureTextFit({ zones, screenWidth: meta.screenWidth, screenHeight: meta.screenHeight }, mount, () => stale);
        if (!stale) setMeasured({ results, zonesAt: zones, fontTick });
      } catch {
        if (!stale) setMeasured({ results: [], zonesAt: zones, fontTick });
      }
    }, DEBOUNCE_MS);
    return () => { stale = true; clearTimeout(timer); };
  }, [zones, meta.screenWidth, meta.screenHeight, fontTick, mount]);

  // Only widgets unchanged since they were measured: a fixed widget's card
  // goes the moment it is fixed, not when the next measurement lands.
  // Done when the last measurement is of the template as it is now.
  const state: 'checking' | 'done' = measured.zonesAt === zones && measured.fontTick === fontTick ? 'done' : 'checking';
  const findings = useMemo(
    () => textFitSuggestions(zones.filter((z) => measured.zonesAt?.includes(z)), measured.results),
    [zones, measured],
  );
  const firstPass = measured.zonesAt === null;
  useEffect(() => { onCount(firstPass ? null : findings.length); }, [firstPass, findings.length, onCount]);

  const apply = (zoneId: string, patch: Partial<Zone>) => {
    onApply(zoneId, patch); // one Undo step
    onReveal(zoneId);
  };

  const W = meta.screenWidth > 0 ? meta.screenWidth : 1920;
  const H = meta.screenHeight > 0 ? meta.screenHeight : 1080;
  return (
    <div data-text-fit-state={state}>
      {probe != null && typeof document !== 'undefined' && createPortal(
        <div
          ref={probeHost}
          aria-hidden="true"
          data-text-fit-probe=""
          style={{ position: 'fixed', top: 0, left: -100000, width: W, height: H, visibility: 'hidden', pointerEvents: 'none', overflow: 'hidden', zIndex: -1 }}
        >
          {probe}
        </div>,
        document.body,
      )}
      {firstPass && <p className="text-[11px] text-slate-400 px-1">{t('reviewTextChecking')}</p>}
      {findings.length > 0 && (
        <ul className="space-y-2 mb-2">
          {findings.map((s) => (
            <li key={s.id} data-text-fit-finding={s.zoneId} className="rounded-xl border p-2.5 border-amber-200 bg-amber-50/60">
              <button
                type="button"
                onClick={() => onReveal(s.zoneId)}
                className="w-full text-left flex items-start gap-2 focus:outline-none"
              >
                <span className="mt-0.5 shrink-0" aria-hidden>{warnIcon}</span>
                <span className="min-w-0">
                  <span className="block text-[12px] font-bold text-slate-800 truncate">{t(s.i18n.title, s.i18n.values)}</span>
                  <span className="block text-[11px] text-slate-500 leading-snug mt-0.5">{t(s.i18n.detail, s.i18n.values)}</span>
                  {s.locked && <span className="block text-[11px] text-slate-500 leading-snug mt-0.5">{t('reviewTextLocked')}</span>}
                  {s.growImpossible && <span className="block text-[11px] text-slate-500 leading-snug mt-0.5">{t('reviewTextNoRoom')}</span>}
                </span>
              </button>
              {!s.locked && (
                <div className="flex flex-wrap items-center gap-1.5 mt-2 pl-6">
                  {s.shrink && (
                    <button type="button" onClick={() => apply(s.zoneId, s.shrink!)} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-600 text-white text-[11px] font-bold hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-400">
                       {fixIcon} {t('reviewTextShrink')}
                    </button>
                  )}
                  {s.grow && (
                    <button type="button" onClick={() => apply(s.zoneId, s.grow!)} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-600 text-white text-[11px] font-bold hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-400">
                       {fixIcon} {t('reviewTextGrow')}
                    </button>
                  )}
                  {s.keep && (
                    <button type="button" onClick={() => apply(s.zoneId, s.keep!)} className="inline-flex items-center px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-slate-700 text-[11px] font-bold hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-400">
                      {t('reviewTextKeep')}
                    </button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
