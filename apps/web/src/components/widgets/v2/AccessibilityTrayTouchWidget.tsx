"use client";
/**
 * Accessibility tray — a touch widget that works on the glass (2026-12-11).
 *
 * One toggle: high contrast. On a screen it applies to the whole board
 * (touch-board-prefs.ts) and switches off when the player announces the
 * visitor is gone (idle return, an alert, or the board changing). In the
 * builder and its preview a tap shows the setting in the tray only.
 *
 * "Larger text" was removed (see touch-board-prefs.ts for why it could not
 * work); a board saved with `controls: ['largeText', …]` simply no longer
 * shows it.
 *
 * Ships to Chromium-83 LED controllers: margins, not flex `gap`; no `inset`.
 */
import React, { useState, useSyncExternalStore } from 'react';
import { useTranslations } from 'next-intl';
import { resolveStyle, frameStyle } from './_shared/styleSystem';
import type { BaseCfg, WidgetProps } from './_shared/types';
import { useRenderSurface } from '../render-surface';
import {
  DEFAULT_TOUCH_BOARD_PREFS, getTouchBoardPrefs, setTouchBoardPrefs, subscribeTouchBoardPrefs, togglePref,
  type TouchBoardPrefs,
} from './touch-board-prefs';

export type A11yControl = 'highContrast';
export const A11Y_CONTROLS: A11yControl[] = ['highContrast'];

export interface AccessibilityTrayTouchCfg extends BaseCfg {
  /** Which toggles to offer. Unset = all that work. */
  controls?: string[];
}

/** Pure: the toggles this tray offers (only ones that work, app order). */
export function offeredControls(cfg: AccessibilityTrayTouchCfg | null | undefined): A11yControl[] {
  const raw = cfg && Array.isArray(cfg.controls) ? cfg.controls : A11Y_CONTROLS;
  return A11Y_CONTROLS.filter((k) => raw.includes(k));
}

function px(z: number, f: number): number { return Math.max(8, Math.round(z * f)); }

export function AccessibilityTrayTouchWidget({ config, height = 480 }: WidgetProps<AccessibilityTrayTouchCfg>) {
  const t = useTranslations('touchWidgets.a11y');
  const onPlayer = useRenderSurface() === 'player';
  const c = config ?? {};
  const r = resolveStyle({ bgColor: '#fff', textColor: '#0b0c0e', accentColor: '#3955d1', ...c.style });
  const accent = r.accent?.primary || '#3955d1';
  const controls = offeredControls(c);

  // On a screen: the board-wide settings (shared with any other tray on the
  // board, cleared by the reset). In the builder: this tray only.
  const boardPrefs = useSyncExternalStore(subscribeTouchBoardPrefs, getTouchBoardPrefs, () => DEFAULT_TOUCH_BOARD_PREFS);
  const [localPrefs, setLocalPrefs] = useState<TouchBoardPrefs>(DEFAULT_TOUCH_BOARD_PREFS);
  const prefs = onPlayer ? boardPrefs : localPrefs;

  const toggle = (k: A11yControl) => {
    const next = togglePref(prefs, k);
    if (onPlayer) setTouchBoardPrefs(next, true);
    else setLocalPrefs(next);
  };

  return (
    <div style={frameStyle(r)} data-testid="accessibility-tray">
      <div style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, padding: '6%', display: 'flex', flexDirection: 'row' }}>
        <div style={{ flex: 1, minWidth: 0, marginRight: px(height, 0.05) }}>
          <div style={{ color: accent, fontWeight: 700, fontSize: px(height, 0.028), letterSpacing: '0.06em' }}>{t('eyebrow')}</div>
          <div style={{ color: '#0b0c0e', fontWeight: 800, fontSize: px(height, 0.075), letterSpacing: '-0.02em', lineHeight: 1.05 }}>{t('heading')}</div>
          <div style={{ color: '#74767d', fontWeight: 600, fontSize: px(height, 0.03), marginTop: px(height, 0.013) }}>{t('sub')}</div>
        </div>
        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
          {controls.map((k) => {
            const on = prefs[k];
            return (
              <button
                key={k}
                type="button"
                role="switch"
                aria-checked={on}
                data-testid={`a11y-${k}`}
                onClick={() => toggle(k)}
                style={{
                  background: on ? accent : '#fafaf7', color: on ? '#fff' : '#0b0c0e',
                  border: `2px solid ${on ? accent : '#e7e6e1'}`, borderRadius: px(height, 0.0167),
                  padding: `${px(height, 0.03)}px ${px(height, 0.0278)}px`, display: 'flex', alignItems: 'center',
                  marginBottom: px(height, 0.0222), minHeight: 44, cursor: 'pointer', textAlign: 'left', width: '100%',
                }}
              >
                <span style={{ flex: 1, fontWeight: 800, fontSize: px(height, 0.04) }}>{t(k)}</span>
                <span style={{ fontWeight: 700, fontSize: px(height, 0.03), opacity: 0.9 }}>{on ? t('on') : t('off')}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
