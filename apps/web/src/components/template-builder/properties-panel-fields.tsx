"use client";

// Moved verbatim out of PropertiesPanel.tsx so the lazily loaded builder editors can share these fields without importing that file.

import dynamic from 'next/dynamic';
import { useBuilderStore } from './useBuilderStore';
import { useHeldTextField } from './held-text-field';
import { SelectField, TextField } from './field-controls';
import { useEffect, useState } from 'react';
import { transformedImageUrl } from '@/lib/asset-image';
import { useTranslations } from 'next-intl';
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, type DragEndEvent, useSensor, useSensors } from '@dnd-kit/core';
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS as DndCSS } from '@dnd-kit/utilities';
import { GripVertical } from 'lucide-react';


// The asset library modal loads on demand; it renders only while open.
export const AssetLibraryModal = dynamic(() => import('./AssetLibraryModal').then((m) => ({ default: m.AssetLibraryModal })), { ssr: false, loading: () => null });

// Field-key → human-readable label. The MS-pack widgets use developer-
// style dotted keys like `agenda.0.t` and `clock.time` because the
// templates are auto-generated from HTML mockups; without a friendly
// label the form reads like an API spec ("Agenda 0 T" / "Clock Time")
// which is nonsense to a teacher. The map below covers every term that
// shows up in the MS-pack DEFAULTS — "Period 1 · Subject" instead of
// "Agenda 0 T", "Day of Week" instead of "Day Dow", "Bell Schedule"
// instead of "Bell V". Add to this map when new templates land.
const LEAF_LABELS: Record<string, string> = {
  // Time / date
  t: 'Subject', r: 'Room', xp: 'Reward / XP', p: 'Period', c: 'Class',
  v: 'Value', k: 'Label', av: 'Avatar', x: 'Extra',
  time: 'Time', date: 'Date', day: 'Day', dow: 'Day of Week',
  letter: 'Cycle Day Letter', label: 'Label', sub: 'Subtitle',
  // Common content fields
  name: 'Name', title: 'Title', headline: 'Headline', subtitle: 'Subtitle',
  message: 'Message', body: 'Message', tag: 'Tag', tagline: 'Tagline',
  num: 'Number', emoji: 'Emoji', icon: 'Icon', image: 'Image',
  // Weather
  temp: 'Temperature', cond: 'Condition', sky: 'Sky', high: 'High',
  low: 'Low', desc: 'Description',
  // Logos / branding
  logo: 'Logo', team: 'Team', house: 'House', year: 'Year',
  // Counts / stats
  pct: 'Percent', value: 'Value', volume: 'Volume',
  // Misc widget-specific
  hi: 'High', who: 'Who', note: 'Note', meta: 'Meta',
  art: 'Cover Art', album: 'Album', artist: 'Artist',
  next: 'Up Next', prev: 'Previous', stop: 'Stop', station: 'Station',
  m: 'Time', st: 'Status', rt: 'Route',
  big: 'Headline', top: 'Top', flag: 'Flag',
  greeting: 'Greeting', school: 'School',
};

const SECTION_LABELS: Record<string, string> = {
  brand: 'Brand & Identity',
  school: 'School Identity',
  greeting: 'Greeting',
  hero: 'Hero',
  agenda: 'Today\'s Schedule',
  bell: 'Bell Schedule',
  cycle: 'Cycle Day',
  clock: 'Time & Date',
  weather: 'Weather',
  weather2: 'Weather (secondary)',
  countdown: 'Countdown',
  birthday: 'Birthdays',
  birthdays: 'Birthdays',
  shoutouts: 'Shout-outs',
  shoutout: 'Shout-out',
  leaderboard: 'Leaderboard',
  loot: 'Side Quests',
  newsbar: 'News Bar',
  ticker: 'Ticker',
  announcement: 'Announcement',
  meta: 'Header Meta',
  banner: 'Banner',
  routes: 'Transit Routes',
  lines: 'Transit Lines',
  device: 'Display Device',
  cover: 'Cover',
  queue: 'Up-Next Queue',
  charts: 'Top Charts',
  stats: 'Stats',
  alert: 'Alert',
  lunch: 'Lunch',
  buses: 'Buses',
  clubs: 'Clubs',
  edition: 'Edition',
  day: 'Day',
  date: 'Date',
  profile: 'Profile',
  segment: 'Segment',
  segments: 'Segments',
  studio: 'Studio',
  fieldnotes: 'Field Notes',
  greenhouse: 'Greenhouse',
  homeroom: 'Homeroom',
  paper: 'Paper',
  playlist: 'Playlist',
  arcade: 'Arcade',
  atlas: 'Atlas',
  general: 'General',
  _root: 'General',
  // CYCLE-5 editor-section-labels fix — fitness scenes (15 widgets) were
  // exposing dot-prefixes like `lf`, `mq`, `header`, `tutorial`, etc. as
  // raw uppercase tokens (LF / Mq) in the auto-form's section headers.
  // Added the most-common prefixes from FitnessIron / FitnessReformer /
  // FitnessLockerWidget / FitnessMarquee / FitnessChannelGuide /
  // FitnessTelemetry / FitnessLobby / etc. Easy to extend when new
  // fitness scenes ship. (Duplicates of existing entries above — hero,
  // next, routes, stats, ticker, banner — intentionally omitted.)
  head: 'Header',
  header: 'Header',
  body: 'Body',
  foot: 'Footer',
  lf: 'Live feed',
  mq: 'Marquee',
  marquee: 'Marquee',
  tutorial: 'Tutorial',
  timer: 'Timer',
  deadlift: 'Deadlift',
  reformers: 'Reformers',
  scorebug: 'Scorebug',
  roster: 'Roster',
  zones: 'Zones',
  lanes: 'Lanes',
  flow: 'Flow',
  promo: 'Promo',
  log: 'Activity log',
  rec: 'Recommendations',
  feature: 'Feature',
  greet: 'Greeting',
  service: 'Service',
  tv: 'TV channel',
  live: 'Live',
  nowplaying: 'Now playing',
  play: 'Playback',
  ch: 'Channel',
  leader: 'Leaderboard',
  lb: 'Leaderboard',
  ksched: 'Class schedule',
  sched: 'Schedule',
  round: 'Round',
  weigh: 'Weigh-in',
  vs: 'Versus',
  meet: 'Meet',
  event: 'Event',
  setter: 'Setter',
  sign: 'Sign',
  slot: 'Slot',
  strap: 'Strap',
  strip: 'Strip',
  rules: 'Rules',
  runs: 'Runs',
  reset: 'Reset',
  exit: 'Exit',
  valet: 'Valet',
  cond: 'Conditions',
  cta: 'Call to action',
  found: 'Lost & Found',
  instr: 'Instructions',
  news: 'News',
  ath: 'Athlete',
  left: 'Left',
  right: 'Right',
  top: 'Top',
  in: 'Indoors',
  screen: 'Screen',
  mod: 'Module',
};

export function prettyFieldLabel(key: string): string {
  // Detect numbered list patterns like `agenda.0.t` → "Period 1 · Subject"
  // so teachers see human language instead of array indexes.
  const parts = key.split('.');
  if (parts.length >= 2) {
    // Find the first numeric segment — that's the list index
    const numIdx = parts.findIndex((p) => /^\d+$/.test(p));
    if (numIdx >= 0) {
      const groupKey = parts.slice(0, numIdx).join('.');
      const groupLabel = SECTION_LABELS[parts[0]] || prettyTitle(parts[0]);
      const itemNumber = parseInt(parts[numIdx], 10) + 1;
      const leafKey = parts.slice(numIdx + 1).join('.');
      const leafLabel = LEAF_LABELS[leafKey] || (leafKey ? prettyTitle(leafKey) : '');
      const itemNoun = guessItemNoun(parts[0]);
      return leafLabel
        ? `${itemNoun} ${itemNumber} · ${leafLabel}`
        : `${itemNoun} ${itemNumber}`;
    }
  }
  // Fall through to leaf-or-segment lookup. e.g. "weather.temp" → "Weather · Temperature"
  const leaf = parts[parts.length - 1];
  const sectionLabel = parts.length > 1 ? (SECTION_LABELS[parts[0]] || prettyTitle(parts[0])) : '';
  const leafLabel = LEAF_LABELS[leaf] || prettyTitle(leaf);
  return sectionLabel ? `${sectionLabel} · ${leafLabel}` : leafLabel;
}

export function prettySectionLabel(prefix: string): string {
  if (!prefix) return 'General';
  return SECTION_LABELS[prefix] || prettyTitle(prefix);
}

export function prettyTitle(s: string): string {
  if (!s) return '';
  if (s.length <= 2) return s.toUpperCase();
  // camelCase / snake_case → Title Case
  return s
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function guessItemNoun(prefix: string): string {
  const map: Record<string, string> = {
    agenda: 'Period',
    bell: 'Period',
    cycle: 'Block',
    leaderboard: 'Rank',
    loot: 'Side Quest',
    routes: 'Route',
    lines: 'Line',
    queue: 'Track',
    charts: 'Chart',
    shoutouts: 'Shout-out',
    birthdays: 'Birthday',
    buses: 'Bus',
    clubs: 'Club',
    segments: 'Segment',
    stats: 'Stat',
    alerts: 'Alert',
    schedule: 'Period',
  };
  return map[prefix] || `${prettyTitle(prefix)}`;
}

export type FieldStyle = {
  fontSize?: number;
  color?: string;
  fontWeight?: number;
  fontStyle?: 'italic' | 'normal';
  textDecoration?: 'underline' | 'line-through' | 'underline line-through' | 'none';
  fontFamily?: string;
  lineHeight?: number;
  textAlign?: 'left' | 'center' | 'right' | 'justify';
  backgroundColor?: string;
  visibility?: 'visible' | 'hidden';
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strikethrough?: boolean;
  /** `true` hides the targeted field (`display:none`); false/absent shows it. */
  hidden?: boolean;
  offsetX?: number;
  offsetY?: number;
};

export type FieldStyleMap = Record<string, FieldStyle>;

// NOTE (2026-06-26): the former in-panel `StyleDisclosure` rich editor was
// removed. It had ZERO JSX call sites and duplicated the per-field styling
// that BuilderShell's persistent BuilderBottomBar already provides on field
// focus (writing cfg._styles, applied by BuilderZone). Two competing editors
// targeting two different style maps (__styles vs _styles) was the bug. The
// bottom bar now carries every dimension — font / size / B-I-U-S / color /
// brand-color presets / alignment / line-height — see BuilderBottomBar.

/** Single-line TextField that lights up the BuilderBottomBar's per-field
 *  format toolbar on focus. The actual font / size / B-I-U-S / color
 *  controls live in the bottom bar (BuilderShell.tsx#BuilderBottomBar)
 *  so the property panel stays clean and the formatting UX is the same
 *  pattern operators already know from the TEXT widget.
 *
 *  `styles` / `onStylesChange` are still threaded through (the bottom
 *  bar reads them via the selected zone's defaultConfig), and the
 *  per-field active marker is the indigo ring you see when this field
 *  is the live target. */
export function StyleableField({
  label,
  value,
  placeholder,
  onChange,
  fieldName,
  styles,
}: {
  label: string;
  value: string;
  placeholder?: string;
  onChange: (v: string) => void;
  fieldName: string;
  // styles + onStylesChange stay on the call-site signature so we don't
  // have to touch all 200+ call sites — but the actual rendering of
  // formatting controls happens in BuilderBottomBar (not here). The
  // panel input is just an input + focus tracker.
  styles?: FieldStyleMap | undefined;
  onStylesChange?: (next: FieldStyleMap) => void;
}) {
  const setActiveFieldName = useBuilderStore((s) => s.setActiveFieldName);
  const selectedIds = useBuilderStore((s) => s.selectedIds);
  const activeFieldName = useBuilderStore((s) => s.activeFieldName);
  const isActive = activeFieldName === fieldName;
  // Read overrides from BOTH legacy `__styles` (for backwards-compat
  // with templates saved during the brief two-system overlap) and the
  // canonical `_styles` map that BuilderZone's CSS injection actually
  // applies. Either path being set surfaces the indigo dot.
  const hasOverride = !!(styles && styles[fieldName] && Object.keys(styles[fieldName]).length > 0);
  // Notify both sources of truth on focus:
  //  1. Builder store — drives BuilderBottomBar's per-field controls.
  //  2. `template-edit-field` CustomEvent — drives TopContextToolbar's
  //     "Editing: X" badge AND any other listeners (e.g. PropertiesPanel
  //     scroll-to-section). This is the same event BuilderZone fires
  //     when operator clicks `[data-field]` on the canvas, so panel
  //     focus and canvas click are interchangeable activation gestures.
  const handleFocus = () => {
    setActiveFieldName(fieldName);
    const zoneId = selectedIds[0];
    if (zoneId && typeof window !== 'undefined') {
      try {
        window.dispatchEvent(new CustomEvent('template-edit-field', {
          detail: { zoneId, fieldKey: fieldName },
        }));
      } catch { /* CustomEvent unsupported in older runtimes */ }
    }
  };
  return (
    // 2026-06-01 — single highlight only: the inner input already shows a
    // focus ring, so the wrapper must NOT add a second ring-2 (operator:
    // "double purple outline … just highlight the field i am editing"). The
    // active state is still tracked (drives the bottom-bar styling controls +
    // the override dot) — it just no longer paints a redundant outer ring.
    <div className="relative rounded-lg transition-all">
      {hasOverride && !isActive && (
        <span
          className="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-indigo-500 z-10"
          title="This field has custom text styling"
        />
      )}
      <TextField
        label={label}
        value={value}
        placeholder={placeholder}
        onChange={onChange}
        onFocus={handleFocus}
      />
    </div>
  );
}

/** Multi-line TextAreaField — same focus-driven model as StyleableField. */
export function StyleableAreaField({
  label,
  value,
  placeholder,
  onChange,
  rows,
  fieldName,
  styles,
}: {
  label: string;
  value: string;
  placeholder?: string;
  onChange: (v: string) => void;
  rows?: number;
  fieldName: string;
  styles?: FieldStyleMap | undefined;
  onStylesChange?: (next: FieldStyleMap) => void;
}) {
  const setActiveFieldName = useBuilderStore((s) => s.setActiveFieldName);
  const selectedIds = useBuilderStore((s) => s.selectedIds);
  const activeFieldName = useBuilderStore((s) => s.activeFieldName);
  const isActive = activeFieldName === fieldName;
  const hasOverride = !!(styles && styles[fieldName] && Object.keys(styles[fieldName]).length > 0);
  const handleFocus = () => {
    setActiveFieldName(fieldName);
    const zoneId = selectedIds[0];
    if (zoneId && typeof window !== 'undefined') {
      try {
        window.dispatchEvent(new CustomEvent('template-edit-field', {
          detail: { zoneId, fieldKey: fieldName },
        }));
      } catch { /* swallow */ }
    }
  };
  return (
    // 2026-06-01 — single highlight only (see StyleableField): no wrapper ring;
    // the inner textarea's own focus ring is the one highlight.
    <div className="relative rounded-lg transition-all">
      {hasOverride && !isActive && (
        <span
          className="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-indigo-500 z-10"
          title="This field has custom text styling"
        />
      )}
      <TextAreaField
        label={label}
        value={value}
        placeholder={placeholder}
        onChange={onChange}
        rows={rows}
        onFocus={handleFocus}
      />
    </div>
  );
}

/** Curated zones — "pick the time zone and done". '' = the screen's own local
 *  time (the default every board ships with). An already-saved zone outside
 *  this list still shows (appended as "Custom: …") so nothing is clobbered. */
export const BOARD_TIMEZONES: Array<[string, string]> = [
  ['', "Screen's local time"],
  ['America/New_York', 'Eastern — New York'],
  ['America/Chicago', 'Central — Chicago'],
  ['America/Denver', 'Mountain — Denver'],
  ['America/Phoenix', 'Arizona — no DST'],
  ['America/Los_Angeles', 'Pacific — Los Angeles'],
  ['America/Anchorage', 'Alaska'],
  ['Pacific/Honolulu', 'Hawaii'],
  ['America/Toronto', 'Toronto'],
  ['America/Mexico_City', 'Mexico City'],
  ['Europe/London', 'London'],
  ['Europe/Paris', 'Paris'],
  ['Europe/Berlin', 'Berlin'],
  ['Asia/Tokyo', 'Tokyo'],
  ['Australia/Sydney', 'Sydney'],
];

export function SettingSelect({ label, value, options, onChange }: {
  label: string; value: string; options: Array<[string, string]>; onChange: (v: string) => void;
}) {
  const known = options.some(([v]) => v === value);
  return (
    <div>
      <label className="block text-[10px] font-semibold text-slate-500 mb-1.5">{label}</label>
      <select
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-700 cursor-pointer"
      >
        {options.map(([v, text]) => (
          <option key={v || '(default)'} value={v}>{text}</option>
        ))}
        {!known && value !== '' && <option value={value}>{`Custom: ${value}`}</option>}
      </select>
    </div>
  );
}

export function SettingNumber({ label, value, min, max, onChange }: {
  label: string; value: string; min: number; max: number; onChange: (v: string) => void;
}) {
  return (
    <div>
      <label className="block text-[10px] font-semibold text-slate-500 mb-1.5">{label}</label>
      <input
        type="number"
        aria-label={label}
        value={value}
        min={min}
        max={max}
        onChange={(e) => {
          const n = parseFloat(e.target.value);
          if (!Number.isFinite(n)) { onChange(''); return; }
          onChange(String(Math.min(max, Math.max(min, n))));
        }}
        className="w-24 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-700"
      />
    </div>
  );
}

export function TextAreaField({ label, value, placeholder, onChange, rows = 3, onFocus }: { label: string; value: string; placeholder?: string; onChange: (v: string) => void; rows?: number; onFocus?: () => void }) {
  // Controlled textarea — local state mirrors the incoming value so we
  // can honor external updates (undo/redo, zone switch, preset load)
  // while saving on every keystroke. Previous `defaultValue` +
  // `onBlur`-only was eating keystrokes when users clicked away via
  // keyboard shortcuts or window lost focus before blur fired, which
  // is exactly why "add a 4th line" appeared to do nothing.
  const [local, setLocal] = useState(value);
  // Sync when the prop changes (e.g. user selected a different zone).
  useEffect(() => { setLocal(value); }, [value]);
  // A2 — same coalescing as TextField above.
  const beginTransaction = useBuilderStore((s) => s.beginTransaction);
  const endTransaction = useBuilderStore((s) => s.endTransaction);
  return (
    <div>
      <label className="block text-[10px] font-semibold text-slate-500 mb-1.5">{label}</label>
      <textarea
        value={local}
        placeholder={placeholder}
        rows={rows}
        onFocus={() => { beginTransaction(); onFocus?.(); }}
        onBlur={endTransaction}
        onChange={(e) => { setLocal(e.target.value); onChange(e.target.value); }}
        className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200/60 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:border-indigo-400 transition-all shadow-sm resize-y"
      />
    </div>
  );
}

// ─────────────────────────────────────────────────────────
// Toggle / Color / Asset / Playlist / BellSchedule field types
// ─────────────────────────────────────────────────────────
export function ToggleField({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center justify-between gap-2 cursor-pointer">
      <span className="text-[10px] font-semibold text-slate-500">{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={value}
        onClick={() => onChange(!value)}
        className={`relative w-9 h-5 rounded-full transition-colors ${value ? 'bg-indigo-600' : 'bg-slate-200'}`}
      >
        <span className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow-sm transition-transform ${value ? 'translate-x-4' : ''}`} />
      </button>
    </label>
  );
}

// CYCLE-5 asset-picker-uncontrolled fix — small controlled-but-deferred
// wrapper. Mirrors `value` from props into local state so external picker
// updates flow back into the input (the bug), but defers parent onChange
// to onBlur / Enter so per-keystroke typing doesn't thrash the widget
// config. Empty deps + value-sync effect handles the picker case.
function ControlledUrlInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => {
    setDraft(value);
  }, [value]);
  // Text still being typed here is unsaved work, and a save writes it first.
  useHeldTextField(draft !== value, () => { if (draft !== value) onChange(draft); });
  return (
    <input
      spellCheck={false}
      type="text"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={(e) => {
        if (e.target.value !== value) onChange(e.target.value);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.currentTarget.blur();
        }
      }}
      placeholder="https://… or pick from library"
      className="w-full px-2 py-1 text-xs rounded border border-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-400"
    />
  );
}

/**
 * A video thumbnail that shows a real frame instead of a grey box.
 *
 * 2026-09-11 — operator, opening the video picker: "added a video widget and
 * every sample content is blank". Nothing was broken; `preload="none"` (a
 * deliberate 2026-05-30 Supabase-egress fix) means the browser fetches ZERO
 * bytes of the file, so a `<video>` tile paints its poster attribute and, with
 * no poster, nothing at all. Every video in the library was an identical grey
 * square — unpickable by sight.
 *
 * `Asset.posterUrl` is a ≤640px JPEG extracted server-side at upload (see
 * apps/api/src/storage/video-poster.ts), so this costs a few KB per tile and
 * keeps the egress win that `preload="none"` bought. NULL is a permanent,
 * first-class value here — external-URL assets and undecodable containers
 * never get a poster — so the `<video>` path stays exactly as it was rather
 * than becoming a dead branch.
 */
export function VideoThumb({ posterUrl, url, className }: { posterUrl?: string | null; url: string; className: string }) {
  if (typeof posterUrl === 'string' && posterUrl.trim()) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={resolveAssetUrl(posterUrl)} alt="" className={className} loading="lazy" decoding="async" />;
  }
  return <video src={resolveAssetUrl(url)} className={className} muted preload="none" />;
}

// Single-asset picker — opens an inline modal of uploaded assets
export function AssetPickerField({ label, value, onChange, kind, emptyLabel = 'None', clearLabel }: { label: string; value: string; onChange: (v: string) => void; kind: 'image' | 'video'; emptyLabel?: string; clearLabel?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <label className="block text-[10px] font-semibold text-slate-500 mb-1.5">{label}</label>
      <div className="flex items-center gap-2">
        {value ? (
          <div className="relative w-14 h-14 rounded border border-slate-200 overflow-hidden bg-slate-100 shrink-0">
            {kind === 'image' ? (
              // eslint-disable-next-line @next/next/no-img-element
              // 2026-05-30 — EGRESS FIX: 56px preview → 112px transform
              <img src={transformedImageUrl(resolveAssetUrl(value), { width: 112, quality: 60 })} alt="" className="w-full h-full object-cover" />
            ) : (
              // 2026-05-30 EGRESS FIX: preload="none" for 56px video preview.
              // No poster here on purpose: this field is handed a bare URL, and
              // resolving it to an Asset row would mean calling useAssets() in a
              // component the panel deliberately keeps provider-free (see the
              // "own leaf" note above). This preview is also POST-choice — the
              // operator already knows which clip it is. The grey tile that
              // actually blocked picking is the library grid, which is fixed.
              <VideoThumb posterUrl={null} url={value} className="w-full h-full object-cover" />
            )}
            <button
              type="button"
              onClick={() => onChange('')}
              className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-rose-500 text-white text-[9px] font-bold flex items-center justify-center hover:bg-rose-600"
              aria-label="Clear"
            >×</button>
          </div>
        ) : (
          <div className="w-14 h-14 rounded border-2 border-dashed border-slate-200 bg-slate-50 flex items-center justify-center text-[10px] text-slate-600 shrink-0">
            {emptyLabel}
          </div>
        )}
        <div className="flex-1 flex flex-col gap-1.5">
          {/* CYCLE-5 asset-picker-uncontrolled fix — was uncontrolled
              (defaultValue), so when "Browse library" picked a new URL
              the input didn't refresh, only the thumbnail did. Now
              controlled (value + onChange), with a local commit-on-blur
              shadow so per-keystroke onChange doesn't thrash the parent
              widget config. */}
          <ControlledUrlInput value={value} onChange={onChange} />
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={() => setOpen(true)}
              className="px-2 py-1 text-[10px] font-bold text-indigo-600 bg-indigo-50 hover:bg-indigo-100 rounded border border-indigo-100"
            >
              Browse library
            </button>
            {/* Clear — reverts the widget to its default illustrated
                placeholder. Teachers kept getting stuck with a photo
                they couldn't remove; the tiny × corner badge wasn't
                discoverable enough, so this is the explicit escape. */}
            {value && (
              <button
                type="button"
                onClick={() => onChange('')}
                className="px-2 py-1 text-[10px] font-bold text-rose-600 bg-rose-50 hover:bg-rose-100 rounded border border-rose-100"
              >
                {clearLabel || `Remove ${kind === 'image' ? 'photo' : 'video'}`}
              </button>
            )}
          </div>
        </div>
      </div>
      {open && (
        <AssetLibraryModal kind={kind} onPick={(url) => { onChange(url); setOpen(false); }} onClose={() => setOpen(false)} />
      )}
    </div>
  );
}

/** [value, builderPanel message key] — labels resolve at render. */
const PHOTO_TRANSITION_OPTIONS: [string, string][] = [['fade', 'transition.fade'], ['slide-left', 'transition.slideLeft'], ['slide-right', 'transition.slideRight'], ['slide-up', 'transition.slideUp'], ['zoom', 'transition.zoom'], ['cut', 'transition.cut']];

export const PHOTO_FIT_OPTIONS: [string, string][] = [['cover', 'fit.cover'], ['contain', 'fit.contain']];
/**
 * Fits a screen can be drawing that the two choices above do not offer (an
 * older board, or one made elsewhere). The control lists the stored one as a
 * third, selected option — a select whose value matches no option shows its
 * first option, which would say "Fill (crop)" over a picture drawn stretched.
 */
const PHOTO_FIT_STORED_ONLY: Record<string, string> = { fill: 'fit.fill', none: 'fit.none', 'scale-down': 'fit.scaleDown' };
export function photoFitOptions(fit: string | undefined): [string, string][] {
  const key = fit !== undefined && !PHOTO_FIT_OPTIONS.some(([value]) => value === fit) ? PHOTO_FIT_STORED_ONLY[fit] : undefined;
  return key && fit !== undefined ? [...PHOTO_FIT_OPTIONS, [fit, key]] : PHOTO_FIT_OPTIONS;
}

export const photoOptions = (tB: (key: string) => string, options: [string, string][]): [string, string][] =>
  options.map(([value, key]) => [value, tB(key)]);

/** The same playback controls for native widgets and packaged template galleries. */
export function PhotoPlaybackFields({ seconds, transition, fit, onSeconds, onTransition, onFit }: {
  seconds: string; transition: string; fit?: string;
  onSeconds: (value: string) => void; onTransition: (value: string) => void; onFit?: (value: string) => void;
}) {
  const tB = useTranslations('builderPanel');
  return <div className="space-y-2">
    <TextField label={tB('photoSeconds')} value={seconds} placeholder="5" onChange={onSeconds} />
    <SelectField label={tB('photoTransition')} value={transition} options={photoOptions(tB, PHOTO_TRANSITION_OPTIONS)} onChange={onTransition} />
    {fit !== undefined && onFit && <SelectField label={tB('imageFit')} value={fit} options={photoOptions(tB, photoFitOptions(fit))} onChange={onFit} />}
  </div>;
}

// Multi-asset list — used by IMAGE_CAROUSEL and VIDEO_CAROUSEL.
// 2026-05-09 — operator: "for the carousel, i should be able to select
// multiple videos or images at once". Modal now opens in multi-pick
// mode; selecting N tiles + "Add N selected" appends them all in one
// call instead of one-at-a-time picks.
// 2026-05-09 (later) — operator: "the tiny little up arrows are too
// hard to see and use, let me drag and drop the content in different
// orders". Replaced ↑ buttons with full dnd-kit sortable rows. Each
// row has a visible grip handle on the left; the row body and the
// remove button stay clickable. Dnd uses PointerSensor with a 4px
// activation distance so a normal click doesn't accidentally start a
// drag.
export function AssetListPickerField({ label, value, onChange, kind }: { label: string; value: string[]; onChange: (v: string[]) => void; kind: 'image' | 'video' }) {
  const [open, setOpen] = useState(false);
  const remove = (idx: number) => onChange(value.filter((_, i) => i !== idx));
  const noun = kind === 'image' ? 'photo' : 'video';
  const nounPlural = kind === 'image' ? 'photos' : 'videos';

  // Use idx-based ids — duplicate URLs in the playlist would otherwise
  // collide with each other (dnd-kit requires unique ids). We append
  // the url so the same idx position with a different file remounts.
  const items = value.map((url, idx) => ({ id: `${idx}:${url}`, url, idx }));

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const handleDragEnd = (e: DragEndEvent) => {
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    const oldIdx = items.findIndex(it => it.id === active.id);
    const newIdx = items.findIndex(it => it.id === over.id);
    if (oldIdx < 0 || newIdx < 0) return;
    onChange(arrayMove(value, oldIdx, newIdx));
  };

  return (
    <div>
      <label className="block text-[10px] font-semibold text-slate-500 mb-1.5">
        {label}
        {value.length > 1 && (
          <span className="ml-1.5 font-normal text-slate-400">— drag to reorder</span>
        )}
      </label>
      <div className="space-y-1.5">
        {value.length === 0 && <p className="text-[11px] text-slate-400 italic">No {nounPlural} yet — add some below.</p>}
        {value.length > 0 && (
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
            <SortableContext items={items.map(it => it.id)} strategy={verticalListSortingStrategy}>
              <div className="space-y-1.5">
                {items.map((it) => (
                  <SortableAssetRow
                    key={it.id}
                    id={it.id}
                    url={it.url}
                    kind={kind}
                    onRemove={() => remove(it.idx)}
                  />
                ))}
              </div>
            </SortableContext>
          </DndContext>
        )}
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="w-full py-1.5 text-[10px] font-bold text-indigo-600 bg-indigo-50 hover:bg-indigo-100 rounded border border-dashed border-indigo-200"
        >
          + Add {nounPlural} from library
        </button>
      </div>
      {open && (
        <AssetLibraryModal
          kind={kind}
          multi
          onPick={(url) => { onChange([...value, url]); setOpen(false); }}
          onPickMulti={(urls) => { onChange([...value, ...urls]); setOpen(false); }}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}

function SortableAssetRow({
  id,
  url,
  kind,
  onRemove,
}: {
  id: string;
  url: string;
  kind: 'image' | 'video';
  onRemove: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  const style: React.CSSProperties = {
    transform: DndCSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.6 : 1,
    zIndex: isDragging ? 10 : 'auto',
  };
  return (
    <div ref={setNodeRef} style={style} className="flex items-center gap-2 p-1.5 bg-white border border-slate-200 rounded shadow-sm">
      {/* Drag handle — only this element starts the drag, so clicking the
          remove button or the row body doesn't accidentally pick it up. */}
      <button
        type="button"
        {...attributes}
        {...listeners}
        aria-label="Drag to reorder"
        className="cursor-grab active:cursor-grabbing text-slate-400 hover:text-slate-700 p-1 -ml-1 touch-none"
      >
        <GripVertical className="w-4 h-4" aria-hidden />
      </button>
      {kind === 'image' ? (
        // eslint-disable-next-line @next/next/no-img-element
        // 2026-05-30 — EGRESS FIX: 40px thumbnail → 80px transform
        <img src={transformedImageUrl(resolveAssetUrl(url), { width: 80, quality: 60 })} alt="" className="w-10 h-10 object-cover rounded shrink-0 bg-slate-100" />
      ) : (
        // 2026-05-30 EGRESS FIX: preload="none" for 40px video thumbnail.
        // URL-only row — same reasoning as AssetPickerField above.
        <VideoThumb posterUrl={null} url={url} className="w-10 h-10 object-cover rounded shrink-0 bg-slate-100" />
      )}
      <span className="flex-1 text-[10px] text-slate-500 truncate font-mono">{url.split('/').pop()}</span>
      <button type="button" onClick={onRemove} className="text-[12px] text-rose-500 hover:text-rose-700 px-1.5" aria-label="Remove">×</button>
    </div>
  );
}

export function resolveAssetUrl(url: string): string {
  if (!url) return '';
  if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('data:') || url.startsWith('/templates/')) return url;
  const base = (typeof window !== 'undefined' && process.env.NEXT_PUBLIC_API_URL)
    ? process.env.NEXT_PUBLIC_API_URL.replace('/api/v1', '')
    : 'http://localhost:8080';
  return `${base}${url}`;
}
