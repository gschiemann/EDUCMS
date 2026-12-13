"use client";

// Moved verbatim out of PropertiesPanel.tsx so it loads on demand (next/dynamic) instead of in the builder's main chunk.

import { useCustomData } from '@/lib/data/use-custom-data';
import { holidaySourceFor, type HolidayConfig } from '@/components/widgets/HolidayWidget';
import { useEffect, useId, useState } from 'react';
import { AssetLibraryModal, AssetPickerField, prettyFieldLabel, resolveAssetUrl } from './properties-panel-fields';
import { isValidIconName, searchIconNames } from '@/components/widgets/IconWidget';
import { DynamicIcon } from 'lucide-react/dynamic';
import { transformedImageUrl } from '@/lib/asset-image';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api-client';
import { ExternalLink, Tv } from 'lucide-react';
import { TextField } from './field-controls';

/**
 * Phase 3 — column picker for the per-element Custom-data card. Reads the
 * template's feed URL + format from the builder store and does ONE fetch
 * (via the shared useCustomData hook) to detect the available columns, so
 * the operator picks "which field shows" from a real dropdown instead of
 * typing a column name blind. Falls back to a free-text input until the
 * first fetch resolves (or if the feed can't be read) so the operator is
 * never blocked. The fetch flows through the same SSRF-gated proxy the
 * widget uses — no direct browser call to the operator's URL.
 */
export function CustomColumnPicker({
  zoneId,
  value,
  enabled,
  url,
  format,
  onChange,
}: {
  zoneId: string;
  value: string;
  enabled: boolean;
  url: string;
  format: 'json' | 'csv';
  onChange: (col: string) => void;
}) {
  const selectId = `custom-col-${zoneId}`;
  // Read the URL/format from the zone config (the persisted, player-bound
  // source of truth) so the column dropdown works even on a reloaded
  // template where the session-only template meta has reset to NONE.
  const feedUrl = (url || '').trim();
  // Only fetch when the widget is actually live AND we have a URL.
  const rows = useCustomData(enabled && feedUrl.length > 0, feedUrl, format);
  const columns: string[] = rows && rows.length > 0 ? Object.keys(rows[0]) : [];

  return (
    <div>
      <label htmlFor={selectId} style={{ display: 'block', fontSize: 10, fontWeight: 600, color: '#c7d2fe', marginBottom: 4 }}>
        Show column
      </label>
      {columns.length > 0 ? (
        <select
          id={selectId}
          value={value || ''}
          onChange={(e) => onChange(e.target.value)}
          style={{
            width: '100%', padding: '6px 8px', borderRadius: 6,
            border: '1px solid #4338ca', background: '#312e81', color: '#e0e7ff',
            fontSize: 11, fontWeight: 600, cursor: 'pointer', appearance: 'auto',
          }}
        >
          <option value="">First text column (auto)</option>
          {columns.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
      ) : (
        <input
          id={selectId}
          type="text"
          value={value || ''}
          placeholder="First text column (auto)"
          onChange={(e) => onChange(e.target.value)}
          style={{
            width: '100%', padding: '6px 8px', boxSizing: 'border-box', borderRadius: 6,
            border: '1px solid #4338ca', background: '#312e81', color: '#e0e7ff',
            fontSize: 11, fontWeight: 500,
          }}
        />
      )}
      <span style={{ fontSize: 9, color: '#a5b4fc', display: 'block', marginTop: 3 }}>
        {columns.length > 0
          ? 'Pick which feed column to scroll, or leave on auto.'
          : 'Save the feed URL above, then reopen to pick a column. Auto uses the first text column.'}
      </span>
    </div>
  );
}

/** Discover real slots from the selected holiday board, including alternates. */
export function HolidayMediaFields({ config, onChange }: { config: HolidayConfig; onChange: (patch: Partial<HolidayConfig>) => void }) {
  const src = holidaySourceFor(config);
  const [slots, setSlots] = useState<Array<{ key: string; source: string }> | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setSlots(null); setFailed(false);
    fetch(src, { signal: controller.signal }).then(response => {
      if (!response.ok) throw new Error('Holiday board unavailable');
      return response.text();
    }).then(html => {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const found = new Map<string, { key: string; source: string }>();
      doc.querySelectorAll('[data-imgslot],[data-posterslot],[data-img],[data-widget="image-slot"]').forEach(el => {
        const key = el.getAttribute('data-imgslot') || el.getAttribute('data-posterslot') || el.getAttribute('data-slot') || el.getAttribute('data-img');
        if (!key || found.has(key)) return;
        const image = el.matches('img') ? el : el.querySelector('img');
        const source = image?.getAttribute('src') || /url\(["']?([^"')]+)["']?\)/.exec(el.getAttribute('style') || '')?.[1] || '';
        found.set(key, { key, source });
      });
      if (!controller.signal.aborted) setSlots([...found.values()]);
    }).catch(() => { if (!controller.signal.aborted) { setSlots([]); setFailed(true); } });
    return () => controller.abort();
  }, [src]);
  if (failed) return <p className="text-xs text-slate-500">Images will be available when this holiday template loads.</p>;
  if (!slots) return <p className="text-xs text-slate-500">Loading template images…</p>;
  if (!slots.length) return null;
  return <div className="space-y-3 border-t border-slate-100 pt-3">
    <div className="text-[10px] font-bold uppercase tracking-widest text-slate-500">Images</div>
    {slots.map(slot => {
      const overrides = config.imageOverrides || {};
      const current = slot.key in overrides ? overrides[slot.key] : slot.source;
      const value = Array.isArray(current) ? current[0] || '' : current;
      return <div key={slot.key} data-edit-img={slot.key} data-field-section={slot.key}>
        <AssetPickerField label={prettyFieldLabel(slot.key)} value={value} kind="image"
          onChange={url => onChange({ imageOverrides: { ...overrides, [slot.key]: url } })} />
        {slot.key in overrides && <button type="button" className="mt-1 text-xs font-semibold text-indigo-600" onClick={() => {
          const next = { ...overrides }; delete next[slot.key];
          onChange({ imageOverrides: Object.keys(next).length ? next : undefined });
        }}>Restore template image</button>}
      </div>;
    })}
  </div>;
}

// Wave B / editor-crush B5 (2026-07-02) — searchable lucide icon picker for
// the ICON widget. Type-to-filter across ~1500 icon names; the grid renders
// the real icons (DynamicIcon lazy-loads each glyph's module, so showing 48
// results costs 48 tiny chunks, not the whole set). Results capped so the
// panel stays snappy on a phone.
export function IconPickerField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [query, setQuery] = useState('');
  const results = searchIconNames(query, 48);
  const current = isValidIconName(value) ? value : undefined;
  return (
    <div>
      <label className="block text-[10px] font-semibold text-slate-500 mb-1.5">
        Icon{current ? <span className="ml-1.5 font-mono text-slate-400">— {current}</span> : null}
      </label>
      <input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search icons (star, trophy, pizza…)"
        className="w-full px-2 py-1.5 mb-1.5 text-xs rounded border border-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-400"
        aria-label="Search icons"
      />
      <div className="grid grid-cols-6 gap-1 max-h-44 overflow-y-auto rounded border border-slate-100 bg-slate-50/50 p-1.5">
        {results.length === 0 ? (
          <p className="col-span-6 text-[10px] text-slate-400 italic py-3 text-center">No icons match.</p>
        ) : (
          results.map((name) => (
            <button
              key={name}
              type="button"
              onClick={() => onChange(name)}
              title={name}
              aria-pressed={name === current}
              className={`aspect-square rounded flex items-center justify-center transition-colors ${
                name === current
                  ? 'bg-indigo-600 text-white'
                  : 'bg-white text-slate-600 border border-slate-200 hover:border-indigo-400 hover:text-indigo-600'
              }`}
            >
              <DynamicIcon name={name} className="w-4 h-4" fallback={() => null} />
            </button>
          ))
        )}
      </div>
    </div>
  );
}

/**
 * PhotosArrayField — list editor for `config.photos: { url, caption }[]`.
 *
 * Used by every v2 PHOTO_* widget (NeonGlitch, PolaroidPin,
 * CrayonScrapbook, GlassMosaic, OpsContactSheet). Each entry is a
 * thumbnail + caption text + remove button + reorder controls.
 * Picking an image opens the same shared AssetLibraryModal as the
 * single AssetPickerField.
 *
 * 2026-05-04 — operator: "i picked an iage and nothing loaded, the
 * second one has a spot for two images but can only select one".
 * Pre-fix the editor only had the single-image AssetPickerField for
 * IMAGE/HERO_IMAGE which writes config.assetUrl. v2 PHOTO widgets
 * read config.photos[i].url so the assetUrl write was dead-code.
 */
export function PhotosArrayField({ value, onChange }: { value: Array<{ url?: string; caption?: string }>; onChange: (v: Array<{ url?: string; caption?: string }>) => void }) {
  const [pickerOpen, setPickerOpen] = useState<number | null>(null);
  const remove = (i: number) => onChange(value.filter((_, idx) => idx !== i));
  const moveUp = (i: number) => {
    if (i === 0) return;
    const next = value.slice();
    [next[i - 1], next[i]] = [next[i], next[i - 1]];
    onChange(next);
  };
  const setCaption = (i: number, caption: string) => {
    const next = value.slice();
    next[i] = { ...(next[i] || {}), caption };
    onChange(next);
  };
  const setUrl = (i: number, url: string) => {
    const next = value.slice();
    next[i] = { ...(next[i] || {}), url };
    onChange(next);
  };
  return (
    <div>
      {/* a11y wave (2026-08-24) — jsx-a11y/label-has-associated-control:
          heads a dynamic photo list, not one control. */}
      <div className="block text-[10px] font-semibold text-slate-500 mb-1.5">Photos</div>
      <div className="space-y-2">
        {value.length === 0 && (
          <p className="text-[11px] text-slate-400 italic">No photos yet — click + below to add. Each photo can have an optional caption (e.g. &ldquo;Recess!&rdquo; / &ldquo;Reading Buddies&rdquo;).</p>
        )}
        {value.map((photo, idx) => (
          <div key={idx} className="flex items-center gap-2 p-1.5 bg-white border border-slate-200 rounded">
            <button
              type="button"
              onClick={() => setPickerOpen(idx)}
              className="w-12 h-12 rounded shrink-0 bg-slate-100 border border-slate-200 hover:border-indigo-400 hover:ring-2 hover:ring-indigo-200 overflow-hidden flex items-center justify-center transition-all"
              aria-label={photo.url ? 'Replace image' : 'Pick image'}
            >
              {photo.url ? (
                // eslint-disable-next-line @next/next/no-img-element
                // 2026-05-30 — EGRESS FIX: 48px photo thumb → 96px transform
                <img src={transformedImageUrl(resolveAssetUrl(photo.url), { width: 96, quality: 60 })} alt="" className="w-full h-full object-cover" />
              ) : (
                <span className="text-[18px] text-slate-400">+</span>
              )}
            </button>
            <input
              type="text"
              value={photo.caption || ''}
              onChange={(e) => setCaption(idx, e.target.value)}
              placeholder={`Caption ${idx + 1}`}
              className="flex-1 px-2 py-1 text-xs rounded border border-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-400"
            />
            <button type="button" onClick={() => moveUp(idx)} disabled={idx === 0} className="text-[10px] text-slate-400 hover:text-indigo-600 disabled:opacity-30 px-1" aria-label="Move up">↑</button>
            <button type="button" onClick={() => remove(idx)} className="text-[10px] text-rose-500 hover:text-rose-700 px-1" aria-label="Remove">×</button>
          </div>
        ))}
        <button
          type="button"
          onClick={() => setPickerOpen(value.length)}
          className="w-full py-1.5 text-[10px] font-bold text-indigo-600 bg-indigo-50 hover:bg-indigo-100 rounded border border-dashed border-indigo-200"
        >
          + Add photo from library
        </button>
      </div>
      {pickerOpen !== null && (
        <AssetLibraryModal
          kind="image"
          onPick={(url) => {
            const idx = pickerOpen;
            if (idx >= value.length) {
              onChange([...value, { url, caption: '' }]);
            } else {
              setUrl(idx, url);
            }
            setPickerOpen(null);
          }}
          onClose={() => setPickerOpen(null)}
        />
      )}
    </div>
  );
}

// ─── Streaming channel picker ──────────────────────────────────────────
//
// Sprint 8c follow-up (2026-05-03). When the operator drops a STREAMING
// or FITNESS_LIVE_TV widget on the canvas, they need to pick from
// channels they've connected via Settings → Streaming. Without this
// picker the widget needed JSON-edited config to play anything — the
// integration was wired through the API but invisible in the editor.
//
// Picking a channel populates ALL the playback fields the widget needs:
//   • playbackUrl (HLS m3u8)  OR  embedUrl (iframe)
//   • playbackType (hls / dash / iframe)
//   • channelTitle (display text in the widget bug)
//   • allowAdOverlay (channel-level flag from the catalog)
//   • streamingChannelId (so we can re-resolve later)
//
// "Refresh" re-fetches /streaming/channels/:id so a channel that had its
// signed playback URL rotated server-side updates without the operator
// re-picking. No-op if the channel was deleted (clears the fields and
// surfaces a "channel disconnected" warning).
interface StreamingChannelDto {
  id: string;
  connectionId: string;
  providerId: string;
  externalId: string;
  title: string;
  description?: string;
  thumbnailUrl?: string;
  category?: string;
  playbackUrl?: string;
  playbackType?: string;
  allowAdOverlay: boolean;
  status: string;
}

export function StreamingChannelPickerField({
  value,
  onPick,
  onClear,
}: {
  value: string;
  onPick: (channel: StreamingChannelDto) => void;
  onClear: () => void;
}) {
  // Cycle-2 BUG-005 fix (2026-05-03) — relative href resolved to
  // /[schoolId]/templates/[id]/edit/settings/streaming (404). Resolve
  // the schoolId from the dynamic route segment so the link points at
  // /[schoolId]/settings/streaming regardless of where the picker is
  // rendered.
  const params = useParams<{ schoolId?: string | string[] }>();
  const schoolId = Array.isArray(params?.schoolId) ? params.schoolId[0] : params?.schoolId;
  // CYCLE-5 streaming-picker-no-catch fix — surface query errors instead
  // of leaving the picker spinning forever on 401 / 5xx / transient
  // network drops. `isError` from useQuery toggles the error message
  // below; `isLoading` only fires while the request is in flight.
  const { data: channels, isLoading, isError } = useQuery<StreamingChannelDto[]>({
    queryKey: ['streaming-channels-picker'],
    queryFn: () => apiFetch<StreamingChannelDto[]>('/streaming/channels'),
    staleTime: 30_000,
  });
  const picked = (channels || []).find((c) => c.id === value);
  // a11y wave (2026-08-24) — jsx-a11y/label-has-associated-control.
  const id = useId();

  return (
    <div>
      <label htmlFor={id} className="block text-[10px] font-semibold text-slate-500 mb-1.5 flex items-center gap-1">
        <Tv className="w-3 h-3" /> Streaming channel
      </label>
      <select
        id={id}
        value={value || ''}
        onChange={(e) => {
          const id = e.target.value;
          if (!id) { onClear(); return; }
          const ch = (channels || []).find((c) => c.id === id);
          if (ch) onPick(ch);
        }}
        className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200/60 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-indigo-400 transition-all shadow-sm cursor-pointer"
      >
        <option value="">— Pick a channel —</option>
        {(channels || []).map((c) => (
          <option key={c.id} value={c.id}>
            {c.title}{c.category ? ` · ${c.category}` : ''}
          </option>
        ))}
      </select>
      {isLoading && <p className="text-[10px] text-slate-400 mt-1">Loading channels…</p>}
      {!isLoading && isError && (
        <p className="text-[10px] text-rose-600 mt-1">
          Couldn't load channels — try refresh.
        </p>
      )}
      {!isLoading && !isError && (!channels || channels.length === 0) && (
        <p className="text-[10px] text-slate-400 mt-1">
          No live streams yet — add one in{' '}
          <a href={schoolId ? `/${schoolId}/settings/streaming` : '/settings/streaming'} className="underline text-indigo-600 inline-flex items-center gap-0.5">
            Settings → Connections → Live video <ExternalLink className="w-2.5 h-2.5" />
          </a>
        </p>
      )}
      {picked && (
        <div className="mt-2 px-2 py-1.5 rounded bg-slate-50 border border-slate-200/60 text-[10px] text-slate-600 flex items-center gap-1.5">
          <span className="font-bold">{picked.providerId}</span>
          <span className="text-slate-400">·</span>
          <span>{picked.playbackType || 'hls'}</span>
          {picked.allowAdOverlay && <span className="ml-auto text-emerald-600 font-bold">Ad overlay OK</span>}
        </div>
      )}
    </div>
  );
}

// ─── POS category picker ──────────────────────────────────────────────
//
// Sprint 8d follow-up (2026-05-03). Menu-board widgets (RESTAURANT_MENU_BOARD,
// BAR_TAP_LIST, BAR_COCKTAIL_MENU, RETAIL_PRODUCT_GRID) need to pull
// from the live PosMenuItem catalog the operator synced from Square /
// Toast / Clover / etc. The picker fetches /pos/categories so the
// operator can scope a board to e.g. "Burgers" or "On Tap" instead of
// dumping every item from every category onto one screen.
//
// Falls back gracefully when no POS is connected — admin sees
// "Connect a POS first" with link to settings/pos.
interface PosCategoryDto {
  id: string;
  name: string;
  itemCount: number;
}

export function PosCategoryPickerField({
  label,
  value,
  onChange,
  tone = 'light',
}: {
  label: string;
  value: string;
  onChange: (categoryId: string) => void;
  /** 'amber' = themed for the dark "Driven by POS" mapping card; 'light'
   *  (default) = the standard slate content-field panel. */
  tone?: 'light' | 'amber';
}) {
  const amber = tone === 'amber';
  // Cycle-2 BUG-005 fix (2026-05-03) — see StreamingChannelPickerField
  // above. Resolve schoolId from the dynamic route so the link to
  // settings/pos lands at /[schoolId]/settings/pos.
  const params = useParams<{ schoolId?: string | string[] }>();
  const schoolId = Array.isArray(params?.schoolId) ? params.schoolId[0] : params?.schoolId;
  // CYCLE-5 pos-picker-error-swallow fix — the previous .catch(() => [])
  // hid every transient 5xx behind an empty result, making operators
  // think no POS was connected when really the categories endpoint was
  // briefly down. Surface isError separately so the empty-list path
  // genuinely means "no POS connected" and the fetch-failed path shows
  // a different message.
  const { data: categories, isLoading, isError } = useQuery<PosCategoryDto[]>({
    queryKey: ['pos-categories-picker'],
    queryFn: () => apiFetch<PosCategoryDto[]>('/pos/categories'),
    staleTime: 60_000,
  });

  return (
    <div>
      <label className={amber ? 'block text-[10px] font-semibold text-[#fcd34d] mb-1.5' : 'block text-[10px] font-semibold text-slate-500 mb-1.5'}>{label}</label>
      <select
        value={value || ''}
        onChange={(e) => onChange(e.target.value)}
        className={amber
          ? 'w-full px-3 py-2 rounded-lg bg-[#7c2d12] border border-[#b45309] text-[#fde68a] text-xs font-medium focus:outline-none focus:ring-2 focus:ring-amber-400 transition-all cursor-pointer'
          : 'w-full px-3 py-2 rounded-lg bg-white border border-slate-200/60 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-indigo-400 transition-all shadow-sm cursor-pointer'}
      >
        <option value="">— All categories —</option>
        {(categories || []).map((cat) => (
          <option key={cat.id} value={cat.id}>
            {cat.name} ({cat.itemCount})
          </option>
        ))}
      </select>
      {isLoading && <p className={amber ? 'text-[10px] text-[#fdba74] mt-1' : 'text-[10px] text-slate-400 mt-1'}>Loading POS catalog…</p>}
      {!isLoading && isError && (
        <p className="text-[10px] text-rose-600 mt-1">
          Couldn't load POS categories — try refresh.
        </p>
      )}
      {!isLoading && !isError && (!categories || categories.length === 0) && (
        <p className={amber ? 'text-[10px] text-[#fdba74] mt-1' : 'text-[10px] text-slate-400 mt-1'}>
          No POS connected yet —{' '}
          <a href={schoolId ? `/${schoolId}/settings/pos` : '/settings/pos'} className="underline text-indigo-600 inline-flex items-center gap-0.5">
            connect Square / Toast / Clover <ExternalLink className="w-2.5 h-2.5" />
          </a>
        </p>
      )}
    </div>
  );
}

// WeatherOverrideAdvanced — collapsible section containing the
// manual override fields (tempF / high / low / condition / icon).
// Empty by default — operator never has to touch these. Opens to
// reveal the inputs only if they want to fake a weather state for
// a static demo / signage drill.
export function WeatherOverrideAdvanced({ cfg, weatherUnits, setField }: { cfg: any; weatherUnits: 'imperial' | 'metric'; setField: (patch: Record<string, any>) => void }) {
  const hasOverride = (cfg.tempF != null && cfg.tempF !== '') ||
    (cfg.high != null && cfg.high !== '') ||
    (cfg.low != null && cfg.low !== '') ||
    !!cfg.condition || !!cfg.staticDesc || !!cfg.staticIcon;
  const [open, setOpen] = useState(hasOverride);

  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50/60 overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="w-full flex items-center justify-between px-3 py-2 text-left hover:bg-slate-100/60"
      >
        <span className="text-[11px] font-semibold text-slate-700">
          Advanced — override live data {hasOverride && <span className="text-amber-600 font-bold">(active)</span>}
        </span>
        <span className="text-[10px] text-slate-400">{open ? '▾ Hide' : '▸ Show'}</span>
      </button>
      {open && (
        <div className="px-3 pb-3 space-y-2 border-t border-slate-200">
          <div className="text-[10px] text-slate-500 leading-relaxed pt-2">
            Leave these BLANK to use real-time weather from the location above. Filling any field forces that value to display instead of the live feed — useful for demos or signage drills.
          </div>
          <TextField label={`Override current temp (${weatherUnits === 'metric' ? '°C' : '°F'})`} value={cfg.tempF != null ? String(cfg.tempF) : ''} placeholder="(blank = live)" onChange={(v) => { if (!v) { setField({ tempF: undefined, staticTemp: undefined }); return; } const n = parseInt(v); if (Number.isFinite(n)) setField({ tempF: n, staticTemp: n }); }} />
          <TextField label="Override high" value={cfg.high != null ? String(cfg.high) : ''} placeholder="(blank = live)" onChange={(v) => { if (!v) { setField({ high: undefined }); return; } const n = parseInt(v); if (Number.isFinite(n)) setField({ high: n }); }} />
          <TextField label="Override low" value={cfg.low != null ? String(cfg.low) : ''} placeholder="(blank = live)" onChange={(v) => { if (!v) { setField({ low: undefined }); return; } const n = parseInt(v); if (Number.isFinite(n)) setField({ low: n }); }} />
          <TextField label="Override condition" value={cfg.condition || cfg.staticDesc || ''} placeholder="(blank = live)" onChange={(v) => setField({ condition: v || undefined, staticDesc: v || undefined })} />
          <TextField label="Override icon (emoji)" value={cfg.staticIcon || ''} placeholder="☀️ (blank = live)" onChange={(v) => setField({ staticIcon: v || undefined })} />
        </div>
      )}
    </div>
  );
}

// 2026-05-28 (P0-3 §19) — menu-card editor for ScrapbookCafeteria, whose
// primary content is cfg.cards ({title,desc,badges?,accent?,rot?,tape?}[]).
// We expose just title + desc (the operator-facing essentials); the optional
// styling props (accent / rot / tape / badges) are preserved on edit and a
// rotating accent/tape palette is assigned to NEW cards so they keep the
// scrapbook look without the operator touching CSS.
type MenuCard = { title?: string; desc?: string; badges?: { label?: string; kind?: string }[]; accent?: string; rot?: string; tape?: string };

const SCRAPBOOK_CARD_ACCENTS: Array<{ accent: string; rot: string; tape: string }> = [
  { accent: '#f472b6', rot: '-1.5deg', tape: '#fcd34d' },
  { accent: '#86efac', rot: '1.2deg',  tape: '#86efac' },
  { accent: '#fcd34d', rot: '-1deg',   tape: '#93c5fd' },
  { accent: '#93c5fd', rot: '1.4deg',  tape: '#f472b6' },
];

export function MenuCardsField({ label, value, onChange }: { label: string; value: MenuCard[]; onChange: (v: MenuCard[]) => void }) {
  const cards = Array.isArray(value) ? value : [];
  const update = (idx: number, patch: Partial<MenuCard>) => {
    const next = cards.slice();
    next[idx] = { ...next[idx], ...patch };
    onChange(next);
  };
  const add = () => {
    const style = SCRAPBOOK_CARD_ACCENTS[cards.length % SCRAPBOOK_CARD_ACCENTS.length];
    onChange([...cards, { title: '', desc: '', ...style }]);
  };
  const remove = (idx: number) => onChange(cards.filter((_, i) => i !== idx));
  const moveUp = (idx: number) => {
    if (idx === 0) return;
    const next = cards.slice();
    [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
    onChange(next);
  };
  return (
    <div>
      <label className="block text-[10px] font-semibold text-slate-500 mb-1.5">{label}</label>
      <p className="text-[10px] text-slate-400 mb-2 px-0.5">Each card is one dish — a name and a short description.</p>
      <div className="space-y-2">
        {cards.length === 0 && <p className="text-[11px] text-slate-400 italic px-1">No cards yet — add your first below.</p>}
        {cards.map((card, idx) => (
          <div key={idx} className="bg-white border border-slate-200 rounded-lg p-2 space-y-1.5 shadow-sm">
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={card.title || ''}
                onChange={(e) => update(idx, { title: e.target.value })}
                placeholder="Chef Salad"
                aria-label={`Card ${idx + 1} name`}
                className="flex-1 min-w-0 px-2 py-1 text-xs font-semibold rounded border border-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-400"
              />
              <button type="button" onClick={() => moveUp(idx)} disabled={idx === 0} aria-label="Move up" className="w-6 h-6 shrink-0 rounded border border-slate-200 text-slate-400 hover:text-indigo-600 disabled:opacity-30 flex items-center justify-center text-[11px]">↑</button>
              <button type="button" onClick={() => remove(idx)} aria-label="Remove card" className="w-6 h-6 shrink-0 rounded border border-slate-200 text-slate-400 hover:text-rose-600 hover:border-rose-200 hover:bg-rose-50 flex items-center justify-center text-xs">×</button>
            </div>
            <input
              type="text"
              value={card.desc || ''}
              onChange={(e) => update(idx, { desc: e.target.value })}
              placeholder="Romaine, grilled chicken, tomatoes, cheese, ranch."
              aria-label={`Card ${idx + 1} description`}
              className="w-full px-2 py-1 text-xs rounded border border-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-400"
            />
          </div>
        ))}
        <button
          type="button"
          onClick={add}
          className="w-full py-2 text-xs font-bold text-indigo-600 bg-indigo-50 hover:bg-indigo-100 rounded-lg border border-dashed border-indigo-200"
        >
          + Add card
        </button>
      </div>
    </div>
  );
}
