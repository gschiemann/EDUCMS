"use client";

// Moved verbatim out of PropertiesPanel.tsx so the lazily loaded builder editors can share these fields without importing that file.

import { useGames } from '@/hooks/use-api';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { ColorPickerField } from '@/components/ui/color-picker';
import { useBuilderStore } from './useBuilderStore';
import { AssetPickerField } from './properties-panel-fields';
import { SelectField } from './field-controls';

/**
 * GameBindField — "Bind to game" picker (Sports Wave S2-2, 2026-07-02).
 * ONE dropdown (Greg's law — no new settings sprawl): LIVE games first
 * (🔴 dot in the label — native <option> elements can't carry real
 * color, so a text glyph is the only cross-browser way to flag it),
 * then upcoming/other games, with an explicit "Unbound (sample in
 * builder)" first option that clears config.gameId. Setting a value
 * makes WidgetRenderer's WidgetPreview wrap this zone in its own
 * <GameStateProvider gameId> (see GameStateContext.tsx / WidgetRenderer.tsx)
 * — independent of whatever ambient provider (or lack of one) the
 * screen this template ends up scheduled to would otherwise supply.
 *
 * Self-fetches via useGames() (mounted here, NOT in ContentFields) —
 * matching the file's existing convention for every other React-Query-
 * backed field (useTemplates()/useAssets() live in their OWN leaf
 * components, e.g. line ~1601/~9017 below, never at ContentFields' top
 * level). Several editability-wave test suites mount ContentFields
 * directly with no QueryClientProvider for widget types that never
 * reach a sports case — an unconditional hook at the top of
 * ContentFields would break every one of them.
 */
export function GameBindField({
  value,
  onChange,
}: {
  value: string;
  onChange: (gameId: string) => void;
}) {
  const { data: gamesRaw } = useGames();
  const list: any[] = Array.isArray(gamesRaw) ? gamesRaw : [];
  const STATUS_RANK: Record<string, number> = { LIVE: 0, HALFTIME: 0, PRE_GAME: 1, SCHEDULED: 2, FINAL: 3 };
  const sorted = [...list].sort((a, b) => {
    const ra = STATUS_RANK[a.status] ?? 2;
    const rb = STATUS_RANK[b.status] ?? 2;
    if (ra !== rb) return ra - rb;
    // Newest-first within the same status bucket.
    return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
  });
  const optionLabel = (g: any): string => {
    const isLive = g.status === 'LIVE' || g.status === 'HALFTIME';
    const prefix = isLive ? '🔴 LIVE — ' : g.status === 'FINAL' ? 'Final — ' : '';
    return `${prefix}${g.homeTeam || 'Home'} vs ${g.awayTeam || 'Away'}`;
  };
  return (
    <div>
      <label htmlFor="sports-gameId" className="block text-[10px] font-semibold text-slate-500 mb-1.5">Bind to game</label>
      <select
        id="sports-gameId"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200/60 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:border-indigo-400 transition-all shadow-sm cursor-pointer"
      >
        <option value="">Unbound (sample in builder)</option>
        {sorted.map((g) => (
          <option key={g.id} value={g.id}>{optionLabel(g)}</option>
        ))}
      </select>
      <p className="mt-1 text-[10px] text-slate-400">
        {value
          ? 'On a real screen, this zone reads THIS game — never the sample, never whatever game the screen might otherwise show.'
          : 'Unbound zones show a sample in the builder and a "bind a game" prompt on a real screen (never invented scores).'}
      </p>
    </div>
  );
}

/**
 * One field whose value can come from the bound game (K-12 launch audit F29).
 *
 *   sourced && unset  → "● From the game" + an Override button — nothing is
 *                       written until the operator types, so a stray click
 *                       can never mask the live value;
 *   sourced && set    → the input, badged "Overrides the live value", with
 *                       "Use live value" to clear it;
 *   !sourced          → the plain input (a manual board, or a presentation
 *                       field that has no live source).
 */
export function SourcedField({
  label,
  sourced,
  isSet,
  onClear,
  children,
}: {
  label: string;
  sourced: boolean;
  isSet: boolean;
  onClear: () => void;
  children: React.ReactNode;
}) {
  const t = useTranslations('sportsTemplates');
  const [editing, setEditing] = useState(false);
  if (!sourced) return <>{children}</>;
  if (!isSet && !editing) {
    return (
      <div data-sourced-field="live" className="flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50/60 px-3 py-2">
        <div className="min-w-0">
          <div className="text-[10px] font-semibold text-slate-500">{label}</div>
          <div className="text-[11px] font-medium text-emerald-700">● {t('override.fromGame')}</div>
        </div>
        <button
          type="button"
          onClick={() => setEditing(true)}
          aria-label={t('override.overrideField', { field: label })}
          className="shrink-0 px-2.5 py-1 rounded-md border border-slate-200 bg-white text-[11px] font-semibold text-slate-600 hover:border-amber-300 hover:text-amber-700"
        >
          {t('override.override')}
        </button>
      </div>
    );
  }
  return (
    <div data-sourced-field={isSet ? 'override' : 'editing'} className="rounded-lg border border-amber-300 bg-amber-50/70 p-2 space-y-1.5">
      {children}
      <div className="flex items-center justify-between">
        <span className="text-[10px] font-bold text-amber-800">
          {isSet ? t('override.active') : t('override.typeToOverride')}
        </span>
        <button
          type="button"
          onClick={() => { onClear(); setEditing(false); }}
          aria-label={t('override.useLiveField', { field: label })}
          className="px-2.5 py-1 rounded-md border border-amber-300 bg-white text-[11px] font-semibold text-amber-800 hover:bg-amber-100"
        >
          {t('override.useLive')}
        </button>
      </div>
    </div>
  );
}

/** Parse a typed number: '' clears (undefined), anything else must be finite. */
export function parseTypedNumber(v: string): number | undefined {
  const s = v.trim();
  if (!s) return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
}

/**
 * ColorField — thin wrapper around the app-themed ColorPickerField so
 * we don't fall back to the OS-native <input type="color"> picker
 * (Windows shows an unsynced bar+gradient that confuses operators).
 * Same call signature as before — every existing import keeps working.
 */
export function ColorField({ label, value, onChange, allowTransparent }: { label: string; value: string; onChange: (v: string) => void; allowTransparent?: boolean }) {
  return (
    <ColorPickerField
      label={label}
      value={value}
      onChange={onChange}
      allowTransparent={allowTransparent}
    />
  );
}

// ─── ListItemsEditor (2026-05-28, audit "make templates editable") ──────────
// THE fix for the operator complaint: "I have menus for restaurants, but how
// the fuck do I even update the pricing?" Every list-based widget (menu items,
// taps, cocktails, products, combos, class schedules, team lists, …) used to be
// edited via a raw JSON textarea — `JSON array of { name, price, ... }`. No
// operator hand-edits JSON to change a price. This schema-driven component
// replaces all of those: each item is a card with real inputs (text / price /
// description / image picker / color / number / toggle / select), plus add,
// remove, and reorder. One component, driven by a per-widget field schema.
//
// `value` may arrive as a parsed array OR a JSON string (legacy configs store
// some lists stringified) — we normalize defensively so the editor never blanks
// out on a string. onChange always emits a real array.
export type ListItemFieldType =
  | 'text'
  | 'textarea'
  | 'number'
  | 'price'
  | 'image'
  | 'color'
  | 'toggle'
  | 'select'
  // A sub-array of plain strings inside one item (e.g. a combo's
  // `includes` bullets). Edited as a newline-delimited textarea and
  // stored back as `string[]` so the widget's `.map()` keeps working.
  | 'stringList';

export interface ListItemFieldSpec {
  key: string;
  label: string;
  type?: ListItemFieldType; // default 'text'
  placeholder?: string;
  options?: [string, string][]; // for 'select'
  maxLength?: number;
}

export function ListItemsEditor({
  label,
  help,
  value,
  onChange,
  fields,
  newItem,
  makeNewItem,
  itemNoun = 'item',
  compact = false,
  onItemFocus,
}: {
  label: string;
  help?: string;
  value: unknown;
  onChange: (v: Record<string, unknown>[]) => void;
  fields: ListItemFieldSpec[];
  newItem?: Record<string, unknown>;
  /**
   * Factory for a fresh blank item. Use this (instead of `newItem`) when
   * each row needs a UNIQUE value — e.g. a stable `id` used as the
   * widget's React `key`. Static `newItem` would clone the same id into
   * every added row, producing duplicate-key warnings + render glitches.
   */
  makeNewItem?: () => Record<string, unknown>;
  itemNoun?: string;
  compact?: boolean;
  onItemFocus?: (id: string) => void;
}) {
  const beginEdit = useBuilderStore(s => s.beginTransaction);
  const endEdit = useBuilderStore(s => s.endTransaction);
  // Normalize: accept a parsed array OR a JSON string OR null/undefined.
  let items: Record<string, unknown>[] = [];
  if (Array.isArray(value)) {
    items = value as Record<string, unknown>[];
  } else if (typeof value === 'string' && value.trim()) {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) items = parsed as Record<string, unknown>[];
    } catch {
      /* leave empty — malformed legacy string */
    }
  }

  const update = (idx: number, patch: Record<string, unknown>) => {
    const next = items.slice();
    next[idx] = { ...next[idx], ...patch };
    onChange(next);
  };
  const add = () => {
    const blank: Record<string, unknown> = makeNewItem
      ? { ...makeNewItem() }
      : newItem
        ? { ...newItem }
        : {};
    for (const f of fields) {
      if (!(f.key in blank)) blank[f.key] = f.type === 'toggle' ? false : f.type === 'stringList' ? [] : '';
    }
    onChange([...items, blank]);
  };
  const remove = (idx: number) => onChange(items.filter((_, i) => i !== idx));
  const move = (idx: number, dir: -1 | 1) => {
    const j = idx + dir;
    if (j < 0 || j >= items.length) return;
    const next = items.slice();
    [next[idx], next[j]] = [next[j], next[idx]];
    onChange(next);
  };

  if (compact) return (
    <div className="space-y-2">
      <label className="block text-[10px] font-semibold text-slate-500">{label}</label>
      <div className="max-h-[360px] space-y-1.5 overflow-y-auto pr-1">
        {items.map((item, idx) => <div key={typeof item.id === 'string' ? item.id : idx} data-list-id={String(item.id || '')} className="flex items-center gap-1.5">
          {fields.map(f => <input key={f.key} data-list-field={f.key} onFocus={() => { beginEdit(); onItemFocus?.(String(item.id || '')); }} onBlur={endEdit} aria-label={`${itemNoun} ${idx + 1} ${f.label}`} value={String(item[f.key] ?? '')} maxLength={f.maxLength} placeholder={f.label} onChange={e => update(idx, { [f.key]: e.target.value })} className={`min-w-0 rounded-lg border border-slate-200 bg-white px-2 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-400 ${f.key === 'suite' ? 'w-24' : 'flex-1'}`} />)}
          <button type="button" onClick={() => remove(idx)} aria-label={`Remove ${itemNoun} ${idx + 1}`} className="h-8 w-7 shrink-0 rounded text-slate-400 hover:bg-rose-50 hover:text-rose-600">×</button>
        </div>)}
      </div>
      <button type="button" onClick={add} className="w-full rounded-lg border border-dashed border-indigo-200 bg-indigo-50 py-2 text-xs font-bold text-indigo-600 hover:bg-indigo-100">+ Add {itemNoun}</button>
    </div>
  );

  const primaryKey = fields[0]?.key;

  return (
    <div>
      <label className="block text-[10px] font-semibold text-slate-500 mb-1.5">{label}</label>
      {help && <p className="text-[10px] text-slate-400 mb-2 px-0.5">{help}</p>}
      <div className="space-y-2">
        {items.length === 0 && (
          <p className="text-[11px] text-slate-400 italic px-1">No {itemNoun}s yet — add your first below.</p>
        )}
        {items.map((item, idx) => (
          <div key={idx} className="bg-white border border-slate-200 rounded-lg p-2 space-y-1.5 shadow-sm">
            <div className="flex items-center gap-1.5">
              <span className="text-[10px] font-bold text-slate-400 shrink-0 w-4 text-center">{idx + 1}</span>
              <span className="flex-1 min-w-0 truncate text-[11px] font-semibold text-slate-600">
                {String(item[primaryKey] || '') || `Untitled ${itemNoun}`}
              </span>
              <button type="button" onClick={() => move(idx, -1)} disabled={idx === 0} aria-label={`Move ${itemNoun} ${idx + 1} up`} className="w-6 h-6 shrink-0 rounded border border-slate-200 text-slate-400 hover:text-indigo-600 disabled:opacity-30 flex items-center justify-center text-[11px]">↑</button>
              <button type="button" onClick={() => move(idx, 1)} disabled={idx === items.length - 1} aria-label={`Move ${itemNoun} ${idx + 1} down`} className="w-6 h-6 shrink-0 rounded border border-slate-200 text-slate-400 hover:text-indigo-600 disabled:opacity-30 flex items-center justify-center text-[11px]">↓</button>
              <button type="button" onClick={() => remove(idx)} aria-label={`Remove ${itemNoun} ${idx + 1}`} className="w-6 h-6 shrink-0 rounded border border-slate-200 text-slate-400 hover:text-rose-600 hover:border-rose-200 hover:bg-rose-50 flex items-center justify-center text-xs">×</button>
            </div>
            <div className="space-y-1.5 pl-5">
              {fields.map((f) => {
                const t = f.type || 'text';
                const raw = item[f.key];
                if (t === 'toggle') {
                  return (
                    <label key={f.key} className="flex items-center gap-2 text-[11px] text-slate-600">
                      <input type="checkbox" checked={!!raw} onChange={(e) => update(idx, { [f.key]: e.target.checked })} aria-label={`${itemNoun} ${idx + 1} ${f.label}`} />
                      {f.label}
                    </label>
                  );
                }
                if (t === 'image') {
                  return (
                    <AssetPickerField key={f.key} label={f.label} kind="image" value={typeof raw === 'string' ? raw : ''} onChange={(v) => update(idx, { [f.key]: v })} />
                  );
                }
                if (t === 'color') {
                  return (
                    <ColorPickerField key={f.key} label={f.label} value={typeof raw === 'string' ? raw : '#000000'} onChange={(v: string) => update(idx, { [f.key]: v })} />
                  );
                }
                if (t === 'select' && f.options) {
                  return (
                    <SelectField key={f.key} label={f.label} value={typeof raw === 'string' ? raw : (f.options[0]?.[0] ?? '')} options={f.options} onChange={(v) => update(idx, { [f.key]: v })} />
                  );
                }
                if (t === 'textarea') {
                  return (
                    <textarea
                      key={f.key}
                      value={typeof raw === 'string' ? raw : ''}
                      onChange={(e) => update(idx, { [f.key]: e.target.value })}
                      placeholder={f.placeholder || f.label}
                      aria-label={`${itemNoun} ${idx + 1} ${f.label}`}
                      rows={2}
                      className="w-full px-2 py-1 text-xs rounded border border-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-400"
                    />
                  );
                }
                if (t === 'stringList') {
                  // Sub-array of plain strings: one per line in the
                  // textarea, stored back as string[]. Blank lines are
                  // dropped so the widget never renders an empty bullet.
                  const arr = Array.isArray(raw) ? (raw as unknown[]).map((s) => String(s)) : [];
                  return (
                    <label key={f.key} className="block">
                      <span className="block text-[10px] text-slate-400 mb-0.5">{f.label} (one per line)</span>
                      <textarea
                        value={arr.join('\n')}
                        onChange={(e) =>
                          update(idx, {
                            [f.key]: e.target.value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean),
                          })
                        }
                        placeholder={f.placeholder || f.label}
                        aria-label={`${itemNoun} ${idx + 1} ${f.label}`}
                        rows={3}
                        className="w-full px-2 py-1 text-xs rounded border border-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-400"
                      />
                    </label>
                  );
                }
                // text | number | price
                return (
                  <input
                    key={f.key}
                    type={t === 'number' ? 'number' : 'text'}
                    inputMode={t === 'price' ? 'decimal' : undefined}
                    value={raw === undefined || raw === null ? '' : String(raw)}
                    onChange={(e) =>
                      update(idx, {
                        [f.key]: t === 'number' ? (e.target.value === '' ? '' : Number(e.target.value)) : e.target.value,
                      })
                    }
                    placeholder={f.placeholder || f.label}
                    aria-label={`${itemNoun} ${idx + 1} ${f.label}`}
                    className="w-full px-2 py-1 text-xs rounded border border-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-400"
                  />
                );
              })}
            </div>
          </div>
        ))}
        <button
          type="button"
          onClick={add}
          className="w-full py-2 text-xs font-bold text-indigo-600 bg-indigo-50 hover:bg-indigo-100 rounded-lg border border-dashed border-indigo-200"
        >
          + Add {itemNoun}
        </button>
      </div>
    </div>
  );
}

// ─── StringListEditor ───────────────────────────────────────────────────────
// Sibling of ListItemsEditor for the handful of widget configs whose list is
// a plain `string[]` (not an array of objects) — e.g. RETAIL_LOYALTY_QR.perks
// and RETAIL_PRICE_CALLOUT.sellingPoints. Each string gets its own input with
// add / remove / reorder, so the operator never hand-edits a JSON array of
// quoted strings. onChange always emits a real `string[]`; `value` is
// normalized from an array OR a legacy JSON string.
export function StringListEditor({
  label,
  help,
  value,
  onChange,
  placeholder,
  itemNoun = 'line',
  maxItems,
}: {
  label: string;
  help?: string;
  value: unknown;
  onChange: (v: string[]) => void;
  placeholder?: string;
  itemNoun?: string;
  maxItems?: number;
}) {
  let items: string[] = [];
  if (Array.isArray(value)) {
    items = (value as unknown[]).map((s) => String(s));
  } else if (typeof value === 'string' && value.trim()) {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) items = parsed.map((s) => String(s));
    } catch {
      /* leave empty — malformed legacy string */
    }
  }

  const update = (idx: number, v: string) => {
    const next = items.slice();
    next[idx] = v;
    onChange(next);
  };
  const add = () => onChange([...items, '']);
  const remove = (idx: number) => onChange(items.filter((_, i) => i !== idx));
  const move = (idx: number, dir: -1 | 1) => {
    const j = idx + dir;
    if (j < 0 || j >= items.length) return;
    const next = items.slice();
    [next[idx], next[j]] = [next[j], next[idx]];
    onChange(next);
  };

  const atCap = typeof maxItems === 'number' && items.length >= maxItems;

  return (
    <div>
      <label className="block text-[10px] font-semibold text-slate-500 mb-1.5">{label}</label>
      {help && <p className="text-[10px] text-slate-400 mb-2 px-0.5">{help}</p>}
      <div className="space-y-2">
        {items.length === 0 && (
          <p className="text-[11px] text-slate-400 italic px-1">No {itemNoun}s yet — add your first below.</p>
        )}
        {items.map((item, idx) => (
          <div key={idx} className="flex items-center gap-1.5">
            <span className="text-[10px] font-bold text-slate-400 shrink-0 w-4 text-center">{idx + 1}</span>
            <input
              type="text"
              value={item}
              onChange={(e) => update(idx, e.target.value)}
              placeholder={placeholder || `${itemNoun} ${idx + 1}`}
              aria-label={`${itemNoun} ${idx + 1}`}
              className="flex-1 min-w-0 px-2 py-1 text-xs rounded border border-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-400"
            />
            <button type="button" onClick={() => move(idx, -1)} disabled={idx === 0} aria-label={`Move ${itemNoun} ${idx + 1} up`} className="w-6 h-6 shrink-0 rounded border border-slate-200 text-slate-400 hover:text-indigo-600 disabled:opacity-30 flex items-center justify-center text-[11px]">↑</button>
            <button type="button" onClick={() => move(idx, 1)} disabled={idx === items.length - 1} aria-label={`Move ${itemNoun} ${idx + 1} down`} className="w-6 h-6 shrink-0 rounded border border-slate-200 text-slate-400 hover:text-indigo-600 disabled:opacity-30 flex items-center justify-center text-[11px]">↓</button>
            <button type="button" onClick={() => remove(idx)} aria-label={`Remove ${itemNoun} ${idx + 1}`} className="w-6 h-6 shrink-0 rounded border border-slate-200 text-slate-400 hover:text-rose-600 hover:border-rose-200 hover:bg-rose-50 flex items-center justify-center text-xs">×</button>
          </div>
        ))}
        <button
          type="button"
          onClick={add}
          disabled={atCap}
          className="w-full py-2 text-xs font-bold text-indigo-600 bg-indigo-50 hover:bg-indigo-100 rounded-lg border border-dashed border-indigo-200 disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {atCap ? `Max ${maxItems} ${itemNoun}s` : `+ Add ${itemNoun}`}
        </button>
      </div>
    </div>
  );
}
