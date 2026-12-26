'use client';

/**
 * MenuReachPanel — where these prices actually go.
 *
 * The price book was a dead end. An operator added burger / fries / shake
 * and nothing on the page said what happens next: not what the prices are
 * for, not which boards use them, not whether "burger" would ever appear
 * anywhere. The only onward link went to Settings → POS, which is a
 * different question entirely.
 *
 * The connection it was hiding: a menu board with "Driven by your POS" on
 * looks each of its rows up in this catalog BY NAME. So an item reaches a
 * screen only if some board displays a row with that name. This panel
 * makes that visible in the two ways that matter — which boards are
 * listening at all, and which items land on none of them.
 *
 * Two other kinds of board read the catalog without a name: a menu widget
 * with live items on lists its whole section, and a board with rows tied to
 * items (posItemBindings) shows exactly those. All three count here. The
 * panel speaks of the account's own BOARDS only; it does not know what is
 * playing on a screen, and does not say so.
 *
 * It reads the board HTML the same way the board does (see
 * lib/menu/menu-matching.ts, which mirrors the board's own normalization
 * and is tested against a shipped board), so what it claims here and what
 * happens on glass cannot drift.
 */

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api-client';
import { Tv2, AlertCircle, CheckCircle2, Loader2, ArrowRight } from 'lucide-react';
import { boardMenuRows, matchMenuToBoard, isMenuDrivenBoard } from '@/lib/menu/menu-matching';
import { parseMenuBindings } from '@/lib/menu/resolve-menu-bindings';
import { packagedBoardReadsMenu, POS_LIVE_TYPES, zoneReadsPos } from '@/lib/live-data/template-live-data';
import type { MenuCatalogItem } from '@/lib/menu/menu-console-api';

interface TemplateLite {
  id: string;
  name: string;
  /** A starter from the gallery, not a board this account made. */
  isSystem?: boolean;
  zones?: Array<{ widgetType?: string; defaultConfig?: Record<string, unknown> | null }>;
}

/** A board that is listening to the price book, and what it takes from it. */
interface BoardReach {
  id: string;
  name: string;
  matched: string[];   // catalog names this board shows
  boardOnly: string[]; // rows keeping a typed price
  byName: boolean;     // has rows that are matched by name
}

/** A board that reads the menu: what it lists outright, and the file to match by name. */
interface MenuBoard {
  id: string;
  name: string;
  listed: string[];
  files: Array<{ url: string; overrides: Record<string, string> }>;
}

/** The items a native menu widget lists: its section's, up to what it draws. */
function widgetItems(widgetType: string, cfg: Record<string, unknown>, items: ReachItem[]): string[] {
  const section = typeof cfg.posCategory === 'string' ? cfg.posCategory.trim() : '';
  const shown = items.filter((i) => i.available !== false && (!section || i.category === section));
  const limit = widgetType === 'RESTAURANT_SPECIALS_CALLOUT' ? 1
    : widgetType === 'RESTAURANT_MENU_BOARD' ? Number(cfg.maxItems) || 12
      : shown.length;
  return shown.slice(0, limit).map((i) => i.name);
}

/** The items a board's rows or fields are tied to. */
function boundItems(cfg: Record<string, unknown>, items: ReachItem[]): string[] {
  const b = parseMenuBindings(cfg.posItemBindings, cfg.textOverrides);
  const ids = new Set(Object.values(b.fields).map((f) => f.externalId));
  // Whole-row ties are resolved for AI boards only, as in the renderer.
  if (typeof cfg.html === 'string' && cfg.html) Object.values(b.slots).forEach((id) => ids.add(id));
  return items.filter((i) => ids.has(i.externalId)).map((i) => i.name);
}

export type ReachItem = Pick<MenuCatalogItem, 'name' | 'externalId' | 'category' | 'available'>;

async function readBoardRows(url: string, overrides: Record<string, string>) {
  const res = await fetch(url, { credentials: 'omit' });
  if (!res.ok) return null;
  const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
  const fields: Array<{ key: string; defaultText: string }> = [];
  doc.querySelectorAll('[data-field]').forEach((el) => {
    const key = (el as HTMLElement).getAttribute('data-field');
    if (!key) return;
    let text = '';
    for (const c of Array.from(el.childNodes)) {
      if (c.nodeType === 3) { text = (c.textContent || '').trim(); if (text) break; }
    }
    fields.push({ key, defaultText: text || (el.textContent || '').trim() });
  });
  return boardMenuRows(fields, overrides);
}

export function MenuReachPanel({ schoolId, items }: {
  schoolId: string;
  items: ReachItem[];
}) {
  const t = useTranslations('menuReach');
  const tPage = useTranslations('menuPage');
  const catalogNames = useMemo(() => items.map((i) => i.name).filter(Boolean), [items]);
  const templatesQ = useQuery<TemplateLite[]>({
    queryKey: ['templates', undefined],
    queryFn: () => apiFetch<TemplateLite[]>('/templates', { cache: 'no-store' }),
    staleTime: 60_000, retry: false,
  });

  // Every board of this account with a zone the live menu feeds.
  const menuBoards = useMemo(() => {
    const out: MenuBoard[] = [];
    for (const tpl of templatesQ.data || []) {
      if (tpl.isSystem) continue;
      const board: MenuBoard = { id: tpl.id, name: tpl.name, listed: [], files: [] };
      let reads = false;
      for (const z of tpl.zones || []) {
        const widgetType = z.widgetType || '';
        const cfg = (z.defaultConfig || {}) as Record<string, unknown>;
        if (!zoneReadsPos({ widgetType, defaultConfig: cfg })) continue;
        reads = true;
        if (POS_LIVE_TYPES.has(widgetType)) {
          board.listed.push(...widgetItems(widgetType, cfg, items));
          continue;
        }
        if (packagedBoardReadsMenu(cfg)) board.listed.push(...boundItems(cfg, items));
        const url = typeof cfg.url === 'string' ? cfg.url.split('?')[0] : '';
        if (url && !cfg.html && isMenuDrivenBoard(cfg)) {
          board.files.push({
            url,
            overrides: (cfg.textOverrides && typeof cfg.textOverrides === 'object'
              ? cfg.textOverrides : {}) as Record<string, string>,
          });
        }
      }
      if (reads) out.push(board);
    }
    return out;
  }, [templatesQ.data, items]);

  const [reach, setReach] = useState<BoardReach[] | null>(null);
  // A board file that could not be read: "none of your boards" is not known.
  const [unread, setUnread] = useState(false);
  useEffect(() => {
    if (!templatesQ.data) return;
    let cancelled = false;
    let missed = false;
    Promise.all(menuBoards.map(async (b): Promise<BoardReach> => {
      const matched = new Set(b.listed);
      const boardOnly: string[] = [];
      for (const f of b.files) {
        const rows = await readBoardRows(f.url, f.overrides).catch(() => null);
        if (!rows) { missed = true; continue; }
        const r = matchMenuToBoard(rows, catalogNames);
        r.matched.forEach((m) => matched.add(m.catalogName));
        boardOnly.push(...r.boardOnly.map((x) => x.displayName));
      }
      return { id: b.id, name: b.name, matched: Array.from(matched), boardOnly, byName: b.files.length > 0 };
    })).then((rs) => { if (!cancelled) { setUnread(missed); setReach(rs); } });
    return () => { cancelled = true; };
  }, [menuBoards, catalogNames, templatesQ.data]);

  if (templatesQ.isLoading || reach === null) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-500">
        <Loader2 className="inline w-3.5 h-3.5 animate-spin mr-1.5" /> {t('checking')}
      </div>
    );
  }

  const reached = new Set(reach.flatMap((b) => b.matched.map((n) => n.toLowerCase())));
  const orphans = catalogNames.filter((n) => !reached.has(n.toLowerCase()));
  const showing = reach.filter((b) => b.matched.length > 0)
    .sort((a, b) => b.matched.length - a.matched.length);
  const silent = reach.length - showing.length;
  const byName = reach.filter((b) => b.byName).length;

  // Nothing found, but not every board could be read: say nothing.
  if (showing.length === 0 && unread) return null;

  // LEAD WITH THE ANSWER, NOT THE INVENTORY.
  //
  // The first version listed every menu-capable template in the tenant —
  // fifteen rows, each saying "none of your items match its rows". All
  // true, all identical, and it buried the one line that mattered. A
  // board that shows nothing of yours is not news fifteen times over; it
  // is one number.
  if (showing.length === 0) {
    return (
      <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3">
        <div className="flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 text-amber-600 mt-0.5 shrink-0" />
          <div className="min-w-0">
            <p className="text-sm font-semibold text-amber-900">
              {catalogNames.length === 0 ? t('noItems') : tPage('reachNoBoard', { count: catalogNames.length })}
            </p>
            <p className="mt-0.5 text-xs leading-relaxed text-amber-800">
              {reach.length === 0
                ? t.rich('needBoard', { b: (c) => <strong>{c}</strong> })
                : byName === 0
                  ? tPage('reachOtherSection', { count: reach.length })
                  : t.rich('noRows', {
                    b: (c) => <strong>{c}</strong>,
                    boards: byName,
                    names: orphans.slice(0, 3).map((o) => `“${o}”`).join(', ') || t('anyOfThese'),
                  })}
            </p>
            <Link
              href={`/${schoolId}/templates`}
              className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-amber-900 hover:underline"
            >
              {t('openBoard')} <ArrowRight className="w-3 h-3" />
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const VISIBLE = 4;
  return (
    <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3 space-y-2">
      <div className="flex items-center gap-2">
        <Tv2 className="w-4 h-4 text-slate-500" />
        <p className="text-sm font-semibold text-slate-800">
          {t('onBoards', { count: showing.length })}
        </p>
      </div>

      <ul className="space-y-1">
        {showing.slice(0, VISIBLE).map((b) => (
          <li key={b.id} className="flex items-start gap-2 text-xs">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 mt-0.5 shrink-0" />
            <div className="min-w-0">
              {/* /templates/builder/<id> — the route the whole app uses.
                  /templates/<id> is not a route at all and 404s. */}
              <Link href={`/${schoolId}/templates/builder/${b.id}`} className="font-medium text-slate-800 hover:underline">
                {b.name}
              </Link>
              <span className="text-slate-500">
                {t('itemsOnBoard', { count: b.matched.length })}
                {b.boardOnly.length > 0 && t('typedRows', { count: b.boardOnly.length })}
              </span>
            </div>
          </li>
        ))}
      </ul>

      {(showing.length > VISIBLE || silent > 0) && (
        <p className="text-[11px] text-slate-400">
          {showing.length > VISIBLE && `${t('moreBoards', { n: showing.length - VISIBLE })} `}
          {silent > 0 && t('silentBoards', { count: silent })}
        </p>
      )}

      {orphans.length > 0 && (
        <p className="text-[11px] leading-relaxed text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-2">
          <strong>{t('notOnAny')}</strong> {orphans.slice(0, 6).join(', ')}
          {orphans.length > 6 ? ` ${t('more', { n: orphans.length - 6 })}` : ''}
        </p>
      )}
    </div>
  );
}
