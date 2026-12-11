"use client";
/**
 * The on-screen keyboard and the pressable touch button every touch widget
 * uses. Moved out of WidgetRenderer.tsx (2026-12-11) so a touch widget in the
 * v2 pack (the Directory search) can open the SAME keyboard the On-screen
 * Keyboard and Room Finder widgets show, without a static import of the whole
 * renderer from the variant catalog.
 *
 * Ships to Chromium-83 LED controllers: spacing is margins, not flex `gap`;
 * no `inset` shorthand.
 */
import React, { useState } from 'react';

// Shared touch-button style — WCAG 44×44, pressed-state, bold focus ring
export const TOUCH_MIN_PX = 44;

export function TouchPressable({
  onActivate, children, className, style, ariaLabel, testId,
}: {
  onActivate: () => void;
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
  ariaLabel?: string;
  testId?: string;
}) {
  const [pressed, setPressed] = useState(false);
  return (
    <button
      type="button"
      aria-label={ariaLabel}
      data-testid={testId}
      onPointerDown={() => setPressed(true)}
      onPointerUp={() => setPressed(false)}
      onPointerCancel={() => setPressed(false)}
      onPointerLeave={() => setPressed(false)}
      onClick={onActivate}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onActivate();
        }
      }}
      className={`touch-pressable select-none transition-transform duration-75 focus:outline-none focus-visible:ring-4 focus-visible:ring-indigo-400 ${className ?? ''}`}
      style={{
        minWidth: TOUCH_MIN_PX,
        minHeight: TOUCH_MIN_PX,
        transform: pressed ? 'scale(0.96)' : 'scale(1)',
        ...style,
      }}
    >
      {children}
    </button>
  );
}

/** The space between keys and between rows (a margin: Chromium 83 has no flex gap). */
const KEY_SPACE = 8;

export function OnScreenKeyboard({
  value, onChange, mode, onSubmit, submitLabel, keyHeight, keySpace, fontSize,
}: {
  value: string;
  onChange: (v: string) => void;
  mode?: 'qwerty' | 'numeric';
  onSubmit?: () => void;
  /** Accessible name of the ⏎ key (defaults to "Key ⏎"). */
  submitLabel?: string;
  /** Key height in px, for a widget that sizes from its own height. Never
   *  below TOUCH_MIN_PX. Omitted: the original 44 px keys. */
  keyHeight?: number;
  /** Space between keys and rows in px (default 8). */
  keySpace?: number;
  /** Key label size in px (default 1.15rem). */
  fontSize?: number;
}) {
  const keyH = typeof keyHeight === 'number' && keyHeight > TOUCH_MIN_PX ? Math.round(keyHeight) : TOUCH_MIN_PX;
  const space = typeof keySpace === 'number' && keySpace >= 0 ? Math.round(keySpace) : KEY_SPACE;
  const layout = mode === 'numeric'
    ? [['1', '2', '3'], ['4', '5', '6'], ['7', '8', '9'], ['.', '0', '⌫']]
    : [
        ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'],
        ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L'],
        ['Z', 'X', 'C', 'V', 'B', 'N', 'M', '⌫'],
        ['␣', '⏎'],
      ];

  const handleKey = (k: string) => {
    if (k === '⌫') onChange(value.slice(0, -1));
    else if (k === '␣') onChange(value + ' ');
    else if (k === '⏎') onSubmit?.();
    else onChange(value + k);
  };

  return (
    <div className="flex flex-col w-full" data-testid="on-screen-keyboard" data-mode={mode ?? 'qwerty'}>
      {layout.map((row, ri) => (
        <div key={ri} className="flex justify-center" style={ri > 0 ? { marginTop: space } : undefined}>
          {row.map((k, ki) => (
            <TouchPressable
              key={k}
              ariaLabel={k === '⏎' && submitLabel ? submitLabel : `Key ${k}`}
              onActivate={() => handleKey(k)}
              className="flex-1 font-semibold bg-white text-slate-800 shadow-sm border border-slate-200 active:bg-slate-100"
              style={{
                minWidth: k === '␣' ? 200 : TOUCH_MIN_PX,
                minHeight: keyH,
                borderRadius: 10,
                fontSize: typeof fontSize === 'number' && fontSize > 0 ? Math.round(fontSize) : '1.15rem',
                ...(ki > 0 ? { marginLeft: space } : {}),
              }}
            >
              {k}
            </TouchPressable>
          ))}
        </div>
      ))}
    </div>
  );
}
