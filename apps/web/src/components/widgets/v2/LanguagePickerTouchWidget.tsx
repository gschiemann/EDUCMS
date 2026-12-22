"use client";
/**
 * Language picker — a touch widget that works on the glass (2026-12-11).
 *
 * A visitor's tap switches the language of this screen: every widget that
 * draws its words from the app catalogs (the touch widgets on the board, the
 * player's own words) re-renders in that language, through the app's one
 * locale mechanism (i18n/I18nProvider `setVisitorLocale`). The choice is NOT
 * saved: the provider puts the screen's own language back when the player
 * announces the visitor is gone (the idle return, or the board changing —
 * lib/touch-board-reset.ts).
 *
 * Text an operator typed into a Text widget has one language and does not
 * change. Only the languages the app ships catalogs for are offered (en, es,
 * zh), because the picker must never offer a language it cannot switch to.
 *
 * In the builder and its preview a tap marks the language in the picker only,
 * so the dashboard around it keeps the operator's language.
 */
import React, { useState } from 'react';
import { useTranslations } from 'next-intl';
import { resolveStyle, frameStyle } from './_shared/styleSystem';
import type { BaseCfg, WidgetProps } from './_shared/types';
import { useRenderSurface } from '../render-surface';
import { useLocaleSwitch } from '@/i18n/I18nProvider';
import { LOCALES, LOCALE_LABELS, isAppLocale, type AppLocale } from '@/i18n/config';

export interface LanguagePickerTouchCfg extends BaseCfg {
  /** Codes to offer, in order. Unset = every language the app ships. */
  offer?: string[];
  /** Older saved shape (the picture-only widget): `{ code, ... }` rows. */
  languages?: Array<{ code?: string }>;
}

/** Pure: the languages this picker offers, in the operator's order, only ones the app can switch to. */
export function offeredLocales(cfg: LanguagePickerTouchCfg | null | undefined): AppLocale[] {
  const c = cfg ?? {};
  const raw: unknown[] = Array.isArray(c.offer)
    ? c.offer
    : Array.isArray(c.languages) ? c.languages.map((l) => (l && typeof l === 'object' ? l.code : undefined)) : [...LOCALES];
  const out: AppLocale[] = [];
  for (const code of raw) {
    const v = typeof code === 'string' ? code.trim().toLowerCase() : '';
    if (isAppLocale(v) && !out.includes(v)) out.push(v);
  }
  return out;
}

/** Pure: the next `offer` list after the editor ticks or unticks one language (kept in the app's order). */
export function toggleOffered(current: AppLocale[], code: AppLocale): AppLocale[] {
  const set = new Set(current);
  if (set.has(code)) set.delete(code); else set.add(code);
  return LOCALES.filter((l) => set.has(l));
}

const FLAG: Record<AppLocale, string> = { en: 'EN', es: 'ES', zh: '中' };

function px(z: number, f: number): number { return Math.max(8, Math.round(z * f)); }

export function LanguagePickerTouchWidget({ config, height = 480 }: WidgetProps<LanguagePickerTouchCfg>) {
  const t = useTranslations('touchWidgets.language');
  const surface = useRenderSurface();
  const { locale, setVisitorLocale } = useLocaleSwitch();
  const [builderPick, setBuilderPick] = useState<AppLocale | null>(null);
  const c = config ?? {};
  const r = resolveStyle({ bgColor: '#fff', textColor: '#0b0c0e', accentColor: '#3955d1', ...c.style });
  const accent = r.accent?.primary || '#3955d1';
  const langs = offeredLocales(c);
  const onPlayer = surface === 'player';
  const current: AppLocale = onPlayer ? locale : (builderPick ?? locale);

  const pick = (l: AppLocale) => {
    if (onPlayer) setVisitorLocale(l);
    else setBuilderPick(l);
  };

  return (
    <div style={frameStyle(r)} data-testid="language-picker">
      <div style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, padding: '6%', display: 'flex', flexDirection: 'column' }}>
        <div style={{ textAlign: 'center' }}>
          <div style={{ color: accent, fontWeight: 700, fontSize: px(height, 0.03), letterSpacing: '0.04em' }}>{t('heading')}</div>
          <div style={{ color: '#0b0c0e', fontWeight: 800, fontSize: px(height, 0.075), marginTop: px(height, 0.0074), letterSpacing: '-0.02em' }}>{t('sub')}</div>
        </div>
        <div style={{ flex: 1, marginTop: px(height, 0.037), display: 'flex', flexWrap: 'wrap', alignContent: 'flex-start', justifyContent: 'center' }}>
          {langs.map((l, i) => {
            const on = l === current;
            return (
              <button
                key={l}
                type="button"
                lang={l}
                data-testid={`language-${l}`}
                aria-pressed={on}
                onClick={() => pick(l)}
                style={{
                  width: '30%', minHeight: 44, cursor: 'pointer',
                  background: on ? accent : '#fafaf7', color: on ? '#fff' : '#0b0c0e',
                  border: `2px solid ${on ? accent : '#e7e6e1'}`, borderRadius: px(height, 0.0167),
                  padding: px(height, 0.0278), display: 'flex', alignItems: 'center', justifyContent: 'center',
                  marginRight: i % 3 !== 2 ? '3%' : 0, marginBottom: px(height, 0.022),
                }}
              >
                <span aria-hidden style={{ fontWeight: 800, fontSize: px(height, 0.04), marginRight: px(height, 0.018), opacity: 0.7 }}>{FLAG[l]}</span>
                <span style={{ fontWeight: 700, fontSize: px(height, 0.045) }}>{LOCALE_LABELS[l]}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
