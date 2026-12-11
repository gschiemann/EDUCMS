'use client';

/**
 * SettingsGroup / SettingsRow — the one look every row on the screen drawer's
 * Settings tab shares (2026-12-11 drawer redesign).
 *
 *   SettingsGroup — a labelled group (Basics, Screen, App and setup, Support
 *                   tools): a small heading over one bordered card of rows.
 *   SettingsRow   — a row: what it is, its current value in plain words, and
 *                   either one action on the right or a chevron that opens the
 *                   row's own controls under it. The controls MOUNT ONLY WHILE
 *                   OPEN, so a closed row fetches nothing (mobile-perf: a
 *                   closed disclosure costs no request).
 *
 * Dashboard surface (not player/widget): CSS gap is fine. No backdrop blur,
 * no `inset` shorthand.
 */

import { useId, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';

export function SettingsGroup({
  title,
  hint,
  testId,
  children,
}: {
  title: ReactNode;
  hint?: ReactNode;
  testId?: string;
  children: ReactNode;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} data-testid={testId}>
      <h3 id={headingId} className="mb-2 text-[10px] font-black uppercase tracking-wider text-slate-400">
        {title}
      </h3>
      {hint && <p className="-mt-1.5 mb-2 text-[11px] font-semibold text-slate-400">{hint}</p>}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden divide-y divide-slate-100">
        {children}
      </div>
    </section>
  );
}

export function SettingsRow({
  id,
  testId,
  title,
  value,
  tone,
  action,
  children,
  defaultOpen = false,
  onOpenChange,
}: {
  /** DOM id — the Overview's quiet links scroll here. */
  id?: string;
  testId?: string;
  title: ReactNode;
  /** The current value or a one-line explanation, in plain words. */
  value?: ReactNode;
  tone?: 'warn';
  /** One action on the right (a button). Ignored when the row has children. */
  action?: ReactNode;
  /** The row's own controls — shown under it while open. */
  children?: ReactNode;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const bodyId = useId();
  const text = (
    <span className="flex-1 min-w-0">
      <span className="block text-[13px] font-bold text-slate-800 leading-snug break-words">{title}</span>
      {value != null && value !== '' && (
        <span
          className={`block mt-0.5 text-[11.5px] font-semibold leading-snug break-words ${
            tone === 'warn' ? 'text-amber-700' : 'text-slate-500'
          }`}
        >
          {value}
        </span>
      )}
    </span>
  );

  if (children == null || children === false) {
    return (
      <div id={id} data-testid={testId} className="flex items-center gap-3 px-3.5 py-3 min-h-[52px] scroll-mt-4">
        {text}
        {action && <span className="shrink-0">{action}</span>}
      </div>
    );
  }

  return (
    <div id={id} data-testid={testId} data-open={open ? 'true' : 'false'} className="scroll-mt-4">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={(e) => {
          e.stopPropagation();
          const next = !open;
          setOpen(next);
          onOpenChange?.(next);
        }}
        className="w-full flex items-center gap-3 px-3.5 py-3 min-h-[52px] text-left hover:bg-slate-50 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-400"
      >
        {text}
        <ChevronDown
          className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}
          aria-hidden
        />
      </button>
      {open && (
        <div id={bodyId} className="pb-2 bg-slate-50/40">
          {children}
        </div>
      )}
    </div>
  );
}
