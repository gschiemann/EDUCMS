"use client";

// Moved verbatim out of PropertiesPanel.tsx so the lazily loaded builder editors can share these fields without importing that file.

import { useState } from 'react';
import { TimeField } from '@/components/ui/time-field';

/* ── Date / time entry in this panel ──────────────────────────────────
 *
 * 2026-09-22 (operator, desktop Safari): the native pickers are "kinda
 * tiny", and Safari's native `<input type=time>` has no menu at all. The
 * panel's twelve date/time controls now draw `DateField` / `TimeField` —
 * typed OR picked, same `''` / `YYYY-MM-DD` / `HH:MM` values as before.
 *
 * COARSE POINTER (phone / tablet) keeps the NATIVE input: iOS and Android
 * already draw a big, well-tuned wheel, and a text field would pop the
 * on-screen keyboard over the panel being edited.
 *
 * These two wrappers exist because most of the call sites below are
 * `fields.push(<…/>)` inside a plain function, where a hook cannot be
 * called. A component can.
 */

export function useCoarsePointer(): boolean {
  // Read once, lazily. The builder mounts client-side only (its route sits
  // under /[schoolId], whose layout paints a neutral placeholder until
  // `mounted`), so there is no SSR pass for this read to mismatch.
  const [coarse] = useState(
    () => typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches,
  );
  return coarse;
}

export interface PanelFieldProps {
  id: string;
  value: string;
  onChange: (next: string) => void;
  ariaLabel: string;
  disabled?: boolean;
  /** The classes the native input had — kept verbatim on the coarse path. */
  nativeClassName: string;
  /** Outer-box classes for the typed field (sizing the host owns). */
  className?: string;
}

export function PanelTimeField({ id, value, onChange, ariaLabel, disabled, nativeClassName, className }: PanelFieldProps) {
  return useCoarsePointer() ? (
    <input
      id={id}
      type="time"
      aria-label={ariaLabel}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      className={`min-h-[44px] ${nativeClassName}`}
    />
  ) : (
    <TimeField
      id={id}
      value={value}
      onChange={onChange}
      ariaLabel={ariaLabel}
      disabled={disabled}
      className={className}
    />
  );
}
