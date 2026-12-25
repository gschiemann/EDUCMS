"use client";

// Moved verbatim out of PropertiesPanel.tsx so it loads on demand (next/dynamic) instead of in the builder's main chunk.

import { useEffect, useId, useRef, useState } from 'react';
import { transformedImageUrl } from '@/lib/asset-image';

// ─────────────────────────────────────────────────────────
// Weekly cafeteria menu editor — 5 day tabs, unlimited items per day.
// Data shape: { monday: [{emoji,name,meta,price}], tuesday: [...], ... }
// The rendered cafeteria widget picks today's day via new Date().getDay()
// and shows that day's menu automatically.
// ─────────────────────────────────────────────────────────
type CafeItem = { emoji?: string; name?: string; meta?: string; price?: string };

type CafeWeek = Record<'monday'|'tuesday'|'wednesday'|'thursday'|'friday', CafeItem[]>;

const CAFE_DAYS: Array<{ key: keyof CafeWeek; label: string }> = [
  { key: 'monday',    label: 'MON' },
  { key: 'tuesday',   label: 'TUE' },
  { key: 'wednesday', label: 'WED' },
  { key: 'thursday',  label: 'THU' },
  { key: 'friday',    label: 'FRI' },
];

// Standard lunch-item emoji picker — one-click replacement for typing
// in an emoji by hand. Grouped by rough category so admins scan fast.
// Keep this list flat + readable; we can grow it by user request.
const LUNCH_EMOJI_GROUPS: Array<{ label: string; items: string[] }> = [
  { label: 'Mains',    items: ['🍕','🍔','🌮','🌯','🥪','🥙','🌭','🍝','🍜','🍣','🍱','🍗','🍖','🥘','🍲','🍛','🍳','🥚','🍞','🥖','🥐'] },
  { label: 'Sides',    items: ['🍟','🥗','🥙','🥣','🍚','🍜','🌽','🥔','🥦','🥕','🥒','🍅','🌶️','🌰','🧅','🫘','🥜','🫑'] },
  { label: 'Fruit',    items: ['🍎','🍏','🍌','🍓','🍇','🍉','🍊','🍋','🍑','🍒','🥝','🍍','🥭','🫐','🍈','🫒'] },
  { label: 'Drinks',   items: ['🥛','🧃','🧋','☕','🍵','🥤','💧'] },
  { label: 'Desserts', items: ['🍪','🧁','🎂','🍰','🍩','🍦','🍨','🍫','🍬','🍭','🥧','🍮','🍯'] },
];

// Small popover emoji+upload picker for a single item's emoji slot.
// Renders a button showing the current emoji (or a plate icon if unset)
// that toggles a 2-tab pop: pick from common lunch emojis, or upload an
// image. The cafeteria widget renders an <img> when the "emoji" field is
// a URL (starts with http or /), otherwise renders it as text — so both
// paths just write to the same `emoji` string on the item.
function LunchEmojiPicker({ value, onChange, place }: {
  value: string | undefined;
  onChange: (v: string) => void;
  /** Which item this picker is for, as the editor sees it now (day, list shape, row). */
  place: string;
}) {
  // a11y wave (2026-08-24) — jsx-a11y/label-has-associated-control.
  const emojiInputId = useId();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<'emoji' | 'upload'>('emoji');
  const pickerRef = useRef<HTMLDivElement | null>(null);
  // The newest choice wins (upload-intent.ts, for a value that lives in this
  // picker). An uploaded picture is READ before it is applied, so it lands
  // later than it was chosen:
  //  - only the latest choice may write (`choice`): an emoji picked, or a
  //    second file chosen, while a file is being read supersedes it;
  //  - it is written through the callback of the CURRENT render (`live`),
  //    never the one captured when the file was chosen — that one rebuilt the
  //    week from a stale copy and undid whatever was typed meanwhile;
  //  - and only if this picker is still for the same item showing the same
  //    icon (`place`, `value`): rows are keyed by position, so after a row is
  //    removed or another day is opened this picker stands for another item;
  //  - a picker that is gone writes nothing. -1 while unmounted, set back on
  //    mount (React Strict Mode mounts a component twice as it appears).
  const live = useRef({ onChange, place, value: value || '' });
  useEffect(() => { live.current = { onChange, place, value: value || '' }; });
  const choice = useRef(0);
  useEffect(() => {
    if (choice.current < 0) choice.current = 0;
    return () => { choice.current = -1; };
  }, []);
  /** A choice made now: it supersedes any file still being read. */
  const choose = (v: string) => { if (choice.current >= 0) choice.current += 1; onChange(v); };
  // Close on outside click so admins can click into the name field
  // without the picker sitting there eating focus.
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  const current = value || '';
  const isUrl = /^(https?:|\/)/i.test(current);

  return (
    <div className="relative" ref={pickerRef}>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="w-14 h-10 px-2 rounded border border-slate-200 bg-white text-center text-lg hover:border-indigo-300 hover:bg-indigo-50 transition flex items-center justify-center overflow-hidden"
        aria-label={isUrl ? 'Change uploaded image' : 'Pick food emoji or upload image'}
        title="Pick emoji / upload"
      >
        {isUrl
          // 2026-05-30 — EGRESS FIX: 56px food icon preview → 112px transform
          ? <img src={transformedImageUrl(current, { width: 112, quality: 60 })} alt="" className="w-full h-full object-contain" />
          : <span>{current || '🍽️'}</span>}
      </button>
      {open && (
        <div
          className="absolute z-50 mt-1 left-0 w-[320px] bg-white border border-slate-200 rounded-xl shadow-xl p-2"
          role="dialog"
          aria-label="Food emoji / image picker"
        >
          <div className="flex gap-1 mb-2 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setTab('emoji')}
              className={`flex-1 py-1.5 text-[11px] font-bold rounded-md transition ${
                tab === 'emoji' ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-600 hover:text-slate-800'
              }`}
            >
              😀 Emoji
            </button>
            <button
              type="button"
              onClick={() => setTab('upload')}
              className={`flex-1 py-1.5 text-[11px] font-bold rounded-md transition ${
                tab === 'upload' ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-600 hover:text-slate-800'
              }`}
            >
              🖼️ Upload image
            </button>
          </div>

          {tab === 'emoji' && (
            <div className="max-h-[320px] overflow-y-auto pr-1">
              {LUNCH_EMOJI_GROUPS.map((group) => (
                <div key={group.label} className="mb-3">
                  <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400 px-1 mb-1.5">
                    {group.label}
                  </div>
                  <div className="grid grid-cols-7 gap-1">
                    {group.items.map((e) => (
                      <button
                        key={e}
                        type="button"
                        onClick={() => { choose(e); setOpen(false); }}
                        className={`text-2xl p-1 rounded-md transition ${
                          current === e ? 'bg-indigo-100 ring-2 ring-indigo-400' : 'hover:bg-slate-100'
                        }`}
                        aria-label={`Pick ${e}`}
                        title={e}
                      >
                        {e}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
              <div className="border-t border-slate-100 pt-2 mt-1">
                <label htmlFor={emojiInputId} className="block text-[10px] font-bold uppercase tracking-widest text-slate-400 mb-1">Or type any emoji / text</label>
                <input
                  id={emojiInputId}
                  type="text"
                  defaultValue={isUrl ? '' : current}
                  placeholder="🍱 or any emoji"
                  // Looking is not editing: leaving the box writes only what
                  // was typed. Unguarded, it wrote the box's text on every
                  // blur — empty for an item showing an uploaded picture, so
                  // focusing the box and leaving it removed the picture.
                  onBlur={(e) => { if (e.target.value !== (isUrl ? '' : current)) choose(e.target.value); }}
                  className="w-full px-2 py-1.5 rounded border border-slate-200 text-sm text-center"
                />
              </div>
            </div>
          )}

          {tab === 'upload' && (
            <div className="space-y-2 p-1">
              <p className="text-[11px] text-slate-500 leading-relaxed">
                Upload a PNG, JPG, or SVG. Keep it square — it'll render at ~80px in the widget. Emojis still work; uploading replaces the emoji for this item only.
              </p>
              <input
                type="file"
                accept="image/*"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  // Read as data URL so the preview updates instantly. In
                  // the production editor flow this would hand off to the
                  // existing AssetPickerField / presigned-upload endpoint;
                  // kept inline here so it works without an extra round-trip.
                  const reader = new FileReader();
                  const mine = choice.current < 0 ? -1 : (choice.current += 1);
                  const from = { place, value: current };
                  reader.onload = () => {
                    const result = reader.result;
                    if (typeof result !== 'string') return;
                    const now = live.current;
                    // See `choice` / `live` above: superseded, gone, or no
                    // longer the same item → the read is not applied.
                    if (mine < 0 || choice.current !== mine || now.place !== from.place || now.value !== from.value) return;
                    now.onChange(result);
                    setOpen(false);
                  };
                  reader.readAsDataURL(file);
                }}
                className="w-full text-xs"
              />
              {isUrl && (
                <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
                  {/* 2026-05-30 — EGRESS FIX: 40px food icon current → 80px transform */}
                  <img src={transformedImageUrl(current, { width: 80, quality: 60 })} alt="" className="w-10 h-10 object-contain rounded border border-slate-200" />
                  <button
                    type="button"
                    onClick={() => { choose('🍽️'); setOpen(false); }}
                    className="text-[11px] text-rose-600 hover:text-rose-700 font-semibold"
                  >
                    Remove image · back to emoji
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function WeekMenuEditor({ value, onChange }: { value: Partial<CafeWeek> | undefined; onChange: (next: CafeWeek) => void }) {
  const [activeDay, setActiveDay] = useState<keyof CafeWeek>('monday');
  // Advances whenever rows are added, removed or copied here: rows are keyed
  // by position, so a row's icon picker uses this (with the day and the row)
  // to know it still stands for the item it started a file read for.
  const [shape, setShape] = useState(0);
  // Normalize to a full 5-day structure so we never fight undefineds.
  const week: CafeWeek = {
    monday:    value?.monday    || [],
    tuesday:   value?.tuesday   || [],
    wednesday: value?.wednesday || [],
    thursday:  value?.thursday  || [],
    friday:    value?.friday    || [],
  };
  const items = week[activeDay];

  const update = (idx: number, patch: Partial<CafeItem>) => {
    const next = { ...week, [activeDay]: week[activeDay].map((it, i) => i === idx ? { ...it, ...patch } : it) };
    onChange(next);
  };
  const add = () => {
    const next = { ...week, [activeDay]: [...week[activeDay], { emoji: '🍽️', name: '', meta: '', price: '' }] };
    setShape((n) => n + 1);
    onChange(next);
  };
  const remove = (idx: number) => {
    const next = { ...week, [activeDay]: week[activeDay].filter((_, i) => i !== idx) };
    setShape((n) => n + 1);
    onChange(next);
  };
  const copyMondayToWeek = () => {
    setShape((n) => n + 1);
    onChange({
      monday:    week.monday,
      tuesday:   week.monday.map(it => ({ ...it })),
      wednesday: week.monday.map(it => ({ ...it })),
      thursday:  week.monday.map(it => ({ ...it })),
      friday:    week.monday.map(it => ({ ...it })),
    });
  };

  return (
    <div className="space-y-2">
      {/* Day tabs */}
      <div className="flex gap-1">
        {CAFE_DAYS.map((d) => (
          <button
            key={d.key}
            type="button"
            onClick={() => setActiveDay(d.key)}
            className={`flex-1 px-2 py-1.5 rounded-md text-[11px] font-bold tracking-wider transition ${
              activeDay === d.key
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            {d.label}
            <span className={`ml-1 text-[9px] opacity-70`}>({week[d.key].length})</span>
          </button>
        ))}
      </div>

      {items.length === 0 && (
        <div className="text-[11px] text-slate-400 italic px-1 py-3 text-center border border-dashed border-slate-200 rounded-md">
          No items yet. Click + Add below to start the {activeDay} menu.
        </div>
      )}

      {items.map((it, idx) => (
        <div key={idx} className="bg-white border border-slate-200 rounded-lg p-2 space-y-1.5 shadow-sm">
          <div className="flex items-start gap-1.5">
            {/* Emoji picker: click to open a 2-tab popover (common lunch
                emojis grouped by category, or upload an image) — no more
                typing emoji by hand. The `emoji` field accepts a string
                OR a URL / data URL; the widget renders img if URL. */}
            <LunchEmojiPicker
              value={it.emoji}
              onChange={(emoji) => update(idx, { emoji })}
              place={`${activeDay}:${shape}:${idx}`}
            />
            <input
              type="text"
              value={it.name || ''}
              placeholder="Dish name"
              onChange={(e) => update(idx, { name: e.target.value })}
              className="flex-1 px-2 py-1.5 rounded border border-slate-200 text-xs font-semibold"
              aria-label="Dish name"
            />
            <button
              type="button"
              onClick={() => remove(idx)}
              className="px-2 py-1.5 rounded text-rose-500 hover:bg-rose-50 text-sm"
              aria-label={`Remove ${it.name || 'item'}`}
              title="Remove"
            >
              ×
            </button>
          </div>
          <div className="flex gap-1.5">
            <input
              type="text"
              value={it.meta || ''}
              placeholder="🌾 🧀 or veg · gf"
              onChange={(e) => update(idx, { meta: e.target.value })}
              className="flex-1 px-2 py-1.5 rounded border border-slate-200 text-[11px]"
              aria-label="Allergens or dietary tag"
            />
            <input
              type="text"
              value={it.price || ''}
              placeholder="$3.25"
              onChange={(e) => update(idx, { price: e.target.value })}
              className="w-20 px-2 py-1.5 rounded border border-slate-200 text-[11px] text-right font-semibold"
              aria-label="Price"
            />
          </div>
        </div>
      ))}

      <div className="flex gap-1.5">
        <button
          type="button"
          onClick={add}
          className="flex-1 px-2 py-1.5 rounded-md bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-[11px] font-bold transition"
        >
          + Add item
        </button>
        {activeDay === 'monday' && week.monday.length > 0 && (
          <button
            type="button"
            onClick={copyMondayToWeek}
            className="px-2 py-1.5 rounded-md bg-amber-50 hover:bg-amber-100 text-amber-700 text-[11px] font-semibold transition"
            title="Copy Monday's items to Tuesday through Friday"
          >
            Copy Mon → all week
          </button>
        )}
      </div>
    </div>
  );
}
