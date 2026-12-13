"use client";

// Moved verbatim out of PropertiesPanel.tsx so it loads on demand (next/dynamic) instead of in the builder's main chunk.

import { boardHasMenuRuntime, boardMenuRows, matchMenuToBoard, planRowFills } from '@/lib/menu/menu-matching';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api-client';
import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { stripBindingTokens } from '@/lib/menu/resolve-menu-bindings';

/**
 * MenuMatchReport — what the live menu will and will not fill on THIS board.
 *
 * The join is a string: the board looks each row up in the catalog by the
 * name it is displaying (see lib/menu/menu-matching.ts, which mirrors the
 * board's own normalization and is tested against it). That is invisible
 * from both ends — the operator adds "burger" to the price book and no
 * surface anywhere says whether a board will ever show it.
 *
 * Both failure directions are worth naming, because they fail differently:
 * a row with no catalog item keeps its TYPED price, which is wrong on
 * screen and silent; a catalog item no row displays is an edit that
 * reaches nothing.
 */
export function MenuMatchReport({ cfg, setField, url }: {
  cfg: Record<string, unknown>;
  setField: (patch: Record<string, unknown>) => void;
  url: string;
}) {
  const posOn = cfg?.posSync === true || cfg?.dataSource === 'POS';
  // 2026-09-23 (POS-A) — the name join only happens on a board that carries its
  // own menu runtime. The sixteen redesign-* boards do not: this report used to
  // tell the operator "N of M rows pull a live price" over a board that pulls
  // none. For those, the picker above says how to make a price live instead.
  const readsByName = boardHasMenuRuntime(url);
  const overrides = (cfg?.textOverrides && typeof cfg.textOverrides === 'object'
    ? cfg.textOverrides : {}) as Record<string, string>;

  const catalogQ = useQuery<Array<{ name: string }>>({
    queryKey: ['menu-catalog'],
    queryFn: () => apiFetch<Array<{ name: string }>>('/menu/catalog'),
    enabled: posOn && !!url && readsByName, staleTime: 60_000, retry: false,
  });

  const [boardFields, setBoardFields] = useState<Array<{ key: string; defaultText: string }> | null>(null);
  useEffect(() => {
    if (!posOn || !url || !readsByName) { setBoardFields(null); return; }
    let cancelled = false;
    fetch(url, { credentials: 'omit' })
      .then((r) => (r.ok ? r.text() : ''))
      .then((html) => {
        if (cancelled || !html) { if (!cancelled) setBoardFields([]); return; }
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const out: Array<{ key: string; defaultText: string }> = [];
        doc.querySelectorAll('[data-field]').forEach((el) => {
          const key = (el as HTMLElement).getAttribute('data-field');
          if (!key) return;
          let text = '';
          for (const c of Array.from(el.childNodes)) {
            if (c.nodeType === 3) { text = (c.textContent || '').trim(); if (text) break; }
          }
          out.push({ key, defaultText: text || (el.textContent || '').trim() });
        });
        setBoardFields(out);
      })
      .catch(() => { if (!cancelled) setBoardFields([]); });
    return () => { cancelled = true; };
  }, [posOn, url, readsByName]);

  if (!posOn) return null;
  // An AI-made board is inline HTML with no board URL: there is nothing to fetch
  // and read, so this report would wait forever (the "Checking which items…"
  // spinner on every kept POS-bound AI board, 2026-09-23). Its rows are bound by
  // POS item id (posItemBindings), not by the name join this report explains.
  if (!url) return null;
  // No menu runtime on this board → no name join to report (see readsByName).
  if (!readsByName) return null;
  if (catalogQ.isLoading || boardFields === null) {
    return (
      <div className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-[10px] text-slate-500">
        <Loader2 className="inline w-3 h-3 animate-spin mr-1" /> Checking which items this board will pull&hellip;
      </div>
    );
  }

  const catalogNames = (catalogQ.data || []).map((c) => c.name).filter(Boolean);
  // A binding token is not what the row displays — the board shows its own
  // copy (the token is never sent to it), so the join runs on that.
  const report = matchMenuToBoard(boardMenuRows(boardFields, stripBindingTokens(overrides)), catalogNames);
  const rowCount = report.matched.length + report.boardOnly.length;
  const fills = planRowFills(report.boardOnly, report.catalogOnly);

  if (!catalogNames.length) {
    return (
      <div className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-2 text-[10px] leading-relaxed text-amber-800">
        Your price book is empty, so nothing on this board will change. Add items in <strong>Menu</strong> first —
        this board has {rowCount} row{rowCount === 1 ? '' : 's'} waiting to be filled.
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 space-y-1.5">
      <div className="text-[11px] font-semibold text-slate-700">
        {report.matched.length} of {rowCount} rows pull a live price
      </div>
      {report.boardOnly.length > 0 && (
        <div className="text-[10px] leading-relaxed text-amber-700">
          <strong>Keeping the price you typed</strong> — not in your price book:{' '}
          {report.boardOnly.slice(0, 6).map((b) => b.displayName).join(', ')}
          {report.boardOnly.length > 6 ? ` +${report.boardOnly.length - 6} more` : ''}
        </div>
      )}
      {report.catalogOnly.length > 0 && (
        <div className="text-[10px] leading-relaxed text-slate-500">
          <strong>Not shown on this board</strong> — in your price book but no row displays it:{' '}
          {report.catalogOnly.slice(0, 6).join(', ')}
          {report.catalogOnly.length > 6 ? ` +${report.catalogOnly.length - 6} more` : ''}
        </div>
      )}

      {/* The fix, not the diagnosis. Nobody should have to learn that the
          join is a string: press this and the rows showing a typed price
          start showing the real one. It only writes text overrides, so
          each row's Reset undoes it. */}
      {fills.length > 0 && (
        <div className="rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1.5 space-y-1">
          <button
            type="button"
            onClick={() => {
              const next = { ...overrides };
              for (const f of fills) next[f.fieldKey] = f.to;
              setField({ textOverrides: next });
            }}
            className="w-full rounded bg-emerald-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
          >
            Use my price book for {fills.length} row{fills.length === 1 ? '' : 's'}
          </button>
          <ul className="text-[10px] leading-relaxed text-emerald-900">
            {fills.slice(0, 4).map((f) => (
              <li key={f.fieldKey}>{f.from} <span className="text-emerald-600">→</span> {f.to}</li>
            ))}
            {fills.length > 4 && <li>+{fills.length - 4} more</li>}
          </ul>
        </div>
      )}

      <p className="text-[10px] leading-relaxed text-slate-400">
        Items match by name. Rename a row below to point it at a different item.
      </p>
    </div>
  );
}
