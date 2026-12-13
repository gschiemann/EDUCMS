"use client";

// Moved verbatim out of PropertiesPanel.tsx so it loads on demand (next/dynamic) instead of in the builder's main chunk.

import { useId } from 'react';
import { to24Hour } from '@/lib/format-time';
import { PanelTimeField } from './panel-time-field';

// ─────────────────────────────────────────────────────────
// Recurring periods editor (for COUNTDOWN "lunch" mode)
// ─────────────────────────────────────────────────────────
type Period = { label: string; daysOfWeek: number[]; startTime: string };

const DOW = [
  { n: 1, l: 'M' }, { n: 2, l: 'T' }, { n: 3, l: 'W' },
  { n: 4, l: 'Th' }, { n: 5, l: 'F' }, { n: 6, l: 'Sa' }, { n: 0, l: 'Su' },
];

export function PeriodsEditor({ value, onChange }: { value: Period[]; onChange: (next: Period[]) => void }) {
  const periods = value.length ? value : [];

  const update = (idx: number, patch: Partial<Period>) => {
    const next = periods.slice();
    next[idx] = { ...next[idx], ...patch };
    onChange(next);
  };
  const add = () => {
    onChange([...periods, { label: `Lunch ${periods.length + 1}`, daysOfWeek: [1, 2, 3, 4, 5], startTime: '11:30' }]);
  };
  const remove = (idx: number) => {
    onChange(periods.filter((_, i) => i !== idx));
  };
  const toggleDay = (idx: number, dow: number) => {
    const cur = periods[idx].daysOfWeek;
    const next = cur.includes(dow) ? cur.filter(d => d !== dow) : [...cur, dow].sort((a, b) => a - b);
    update(idx, { daysOfWeek: next });
  };

  return (
    <div>
      {/* a11y wave (2026-08-24) — jsx-a11y/label-has-associated-control:
          heads a dynamic list of period rows, not one control. */}
      <div className="block text-[10px] font-semibold text-slate-500 mb-1.5">Lunch periods</div>
      <div className="space-y-2">
        {periods.length === 0 && (
          <p className="text-[11px] text-slate-400 italic px-1">No periods yet — add your first below.</p>
        )}
        {periods.map((p, idx) => (
          <div key={idx} className="bg-white border border-slate-200 rounded-lg p-2.5 space-y-1.5 shadow-sm">
            {/* The time column was 5.75rem (92px). The typed field writes
                "10:30 AM" plus a clock affordance, which is the same
                ~110-130px BellScheduleEditor measured below — so the column
                grows to 8.5rem rather than truncating the meridiem again. */}
            <div className="grid grid-cols-[minmax(0,1fr)_8.5rem_1.75rem] items-center gap-1.5">
              <input
                type="text"
                value={p.label}
                onChange={(e) => update(idx, { label: e.target.value })}
                placeholder="6th Grade Lunch"
                className="min-w-0 w-full px-2 py-1 text-xs font-semibold rounded border border-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-400"
              />
              <PanelTimeField
                id={`pp-lunch-period-${idx}-start`}
                ariaLabel={`${p.label || `Lunch period ${idx + 1}`} start time`}
                value={p.startTime}
                onChange={(v) => update(idx, { startTime: v })}
                className="min-w-0"
                nativeClassName="min-w-0 w-full px-2 py-1 text-xs rounded border border-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-400"
              />
              <button
                type="button"
                onClick={() => remove(idx)}
                aria-label="Remove period"
                className="w-7 h-7 rounded border border-slate-200 text-slate-400 hover:text-rose-600 hover:border-rose-200 hover:bg-rose-50 flex items-center justify-center text-xs"
              >
                ×
              </button>
            </div>
            <div className="flex gap-1">
              {DOW.map(({ n, l }) => {
                const active = p.daysOfWeek.includes(n);
                return (
                  <button
                    key={n}
                    type="button"
                    onClick={() => toggleDay(idx, n)}
                    className={`flex-1 py-1 text-[10px] font-bold rounded transition-colors ${
                      active ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
                    }`}
                  >
                    {l}
                  </button>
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
          + Add period
        </button>
      </div>
      <p className="mt-2 text-[10px] text-slate-400 leading-relaxed">
        The widget shows the time until the <strong>next upcoming period</strong>. Skips weekends if no day selected.
      </p>
    </div>
  );
}

// ─────────────────────────────────────────────────────────
// Business-hours editor (MUSIC_PLAYER) — structured start/end +
// day-of-week toggles. Replaces the old raw-JSON textarea (§19 P3).
// Blank/undefined = plays 24/7. Empty daysOfWeek = every day (matches
// MusicPlayerWidget.isWithinBusinessHours). daysOfWeek uses 0=Sun..6=Sat,
// the same numbering as the shared DOW constant above.
// ─────────────────────────────────────────────────────────
type BusinessHours = { start: string; end: string; daysOfWeek?: number[] };

export function BusinessHoursField({
  value,
  onChange,
}: {
  value: BusinessHours | null | undefined;
  onChange: (v: BusinessHours | undefined) => void;
}) {
  const bh = value || null;
  // a11y wave (2026-08-24) — jsx-a11y/label-has-associated-control.
  const openId = useId();
  const closeId = useId();

  const toggleDay = (dow: number) => {
    const cur = bh?.daysOfWeek || [];
    const next = cur.includes(dow) ? cur.filter((d) => d !== dow) : [...cur, dow].sort((a, b) => a - b);
    onChange({ start: bh?.start || '08:00', end: bh?.end || '22:00', daysOfWeek: next });
  };

  return (
    <div>
      {/* Group heading — toggles between an "add" button and the open/close
          fields below, so it isn't associated with one single control. */}
      <div className="block text-[10px] font-semibold text-slate-500 mb-1.5">Business hours</div>
      {!bh ? (
        <div className="bg-white border border-slate-200 rounded-lg p-2.5 shadow-sm">
          <p className="text-[11px] text-slate-500 mb-2">
            Plays <strong>24/7</strong>. Set a window to silence the player outside open hours.
          </p>
          <button
            type="button"
            onClick={() => onChange({ start: '08:00', end: '22:00' })}
            className="w-full py-2 text-xs font-bold text-indigo-600 bg-indigo-50 hover:bg-indigo-100 rounded-lg border border-dashed border-indigo-200"
          >
            + Set business hours
          </button>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg p-2.5 space-y-2 shadow-sm">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor={openId} className="block text-[10px] text-slate-400 mb-0.5">Open</label>
              <PanelTimeField
                id={openId}
                ariaLabel="Open"
                value={bh.start || '08:00'}
                onChange={(v) => onChange({ ...bh, start: v })}
                nativeClassName="w-full px-2 py-1 text-xs rounded border border-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-400"
              />
            </div>
            <div>
              <label htmlFor={closeId} className="block text-[10px] text-slate-400 mb-0.5">Close</label>
              <PanelTimeField
                id={closeId}
                ariaLabel="Close"
                value={bh.end || '22:00'}
                onChange={(v) => onChange({ ...bh, end: v })}
                nativeClassName="w-full px-2 py-1 text-xs rounded border border-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-400"
              />
            </div>
          </div>
          <div className="flex gap-1">
            {DOW.map(({ n, l }) => {
              const active = (bh.daysOfWeek || []).includes(n);
              return (
                <button
                  key={n}
                  type="button"
                  onClick={() => toggleDay(n)}
                  aria-pressed={active}
                  className={`flex-1 py-1 text-[10px] font-bold rounded transition-colors ${
                    active ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
                  }`}
                >
                  {l}
                </button>
              );
            })}
          </div>
          <div className="flex items-center justify-between gap-2">
            <p className="text-[10px] text-slate-400 leading-tight">
              {(bh.daysOfWeek || []).length === 0
                ? 'Plays every day in this window.'
                : 'Plays only on the selected days.'}
              {(() => {
                const [sh, sm] = (bh.start || '00:00').split(':').map(Number);
                const [eh, em] = (bh.end || '23:59').split(':').map(Number);
                return sh * 60 + sm > eh * 60 + em ? ' Overnight window (wraps midnight).' : '';
              })()}
            </p>
            <button
              type="button"
              onClick={() => onChange(undefined)}
              className="shrink-0 px-2 py-1 text-[10px] font-bold text-slate-500 bg-slate-100 hover:bg-slate-200 rounded"
            >
              Clear (24/7)
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function BellScheduleEditor({ value, onChange }: { value: Array<{ label: string; start: string; end?: string }>; onChange: (next: Array<{ label: string; start: string; end?: string }>) => void }) {
  // 2026-05-03 — operator complaint: "you dumped the AM/PM selection
  // and the picker is gone now." Reverted from the loose-text input
  // back to the native `<input type="time">` so the browser provides
  // the picker UI + AM/PM toggle for free. Existing values stored as
  // "8:30 AM" still load into the picker via `to24Hour()`, which
  // converts to the HH:MM 24-hour format the input requires. We store
  // the picker's raw HH:MM output (e.g. "08:30" / "13:30") — every
  // bell-schedule widget renderer pipes display through formatTime12
  // so the canvas always shows "8:30am" / "1:30pm" regardless of the
  // stored format.
  const periods = value.length ? value : [];
  const update = (idx: number, patch: Partial<{ label: string; start: string; end?: string }>) => {
    const next = periods.slice();
    next[idx] = { ...next[idx], ...patch };
    onChange(next);
  };
  const add = () => onChange([...periods, { label: `Period ${periods.length + 1}`, start: '08:00', end: '08:50' }]);
  const remove = (idx: number) => onChange(periods.filter((_, i) => i !== idx));

  return (
    <div>
      {/* a11y wave (2026-08-24) — jsx-a11y/label-has-associated-control:
          heads a dynamic period list, not one control. */}
      <div className="block text-[10px] font-semibold text-slate-500 mb-1.5">Bell schedule</div>
      <p className="text-[10px] text-slate-400 mb-2 px-0.5">Click a time field to open the picker. Times always display as 12-hour on the canvas.</p>
      <div className="space-y-2">
        {periods.length === 0 && <p className="text-[11px] text-slate-400 italic px-1">No periods yet — add your first below.</p>}
        {periods.map((p, idx) => (
          // 2026-05-03 — operator: bell schedule editor was truncating
          // the picker's AM/PM ("08:50 A", "12:10 PI"). Native
          // `<input type="time">` needs ~110-130px to fit HH:MM + clock
          // glyph + AM/PM in Chromium; the prior 92px column ate the
          // suffix. Switched from a single 5-column grid to a 2-row
          // layout per period: label + remove on row 1 (full width),
          // time pickers + arrow on row 2 (each picker gets 1fr =
          // ~150px on the 420px panel, plenty for AM/PM).
          <div key={idx} className="bg-white border border-slate-200 rounded-lg p-2 space-y-1.5 shadow-sm">
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={p.label}
                onChange={(e) => update(idx, { label: e.target.value })}
                placeholder={`Period ${idx + 1}`}
                aria-label={`Period ${idx + 1} label`}
                className="flex-1 min-w-0 px-2 py-1 text-xs font-semibold rounded border border-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-400"
              />
              <button
                type="button"
                onClick={() => remove(idx)}
                aria-label="Remove period"
                className="w-7 h-7 shrink-0 rounded border border-slate-200 text-slate-400 hover:text-rose-600 hover:border-rose-200 hover:bg-rose-50 flex items-center justify-center text-xs"
              >×</button>
            </div>
            <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-1.5">
              <PanelTimeField
                id={`pp-bell-period-${idx}-start`}
                value={to24Hour(p.start)}
                onChange={(v) => update(idx, { start: v })}
                ariaLabel={`Period ${idx + 1} start time`}
                className="min-w-0"
                nativeClassName="min-w-0 w-full px-2 py-1 text-xs rounded border border-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-400"
              />
              <span className="text-[10px] text-slate-400 px-1">→</span>
              <PanelTimeField
                id={`pp-bell-period-${idx}-end`}
                value={to24Hour(p.end)}
                onChange={(v) => update(idx, { end: v || undefined })}
                ariaLabel={`Period ${idx + 1} end time`}
                className="min-w-0"
                nativeClassName="min-w-0 w-full px-2 py-1 text-xs rounded border border-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-400"
              />
            </div>
          </div>
        ))}
        <button
          type="button"
          onClick={add}
          className="w-full py-2 text-xs font-bold text-indigo-600 bg-indigo-50 hover:bg-indigo-100 rounded-lg border border-dashed border-indigo-200"
        >
          + Add period
        </button>
      </div>
    </div>
  );
}
