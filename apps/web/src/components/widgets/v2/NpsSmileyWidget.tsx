"use client";
/**
 * Feedback smileys — one tap on a face shows a thank-you, then the question
 * comes back for the next person. The tap is added to a tally held in this
 * page's memory (touchTally.ts), but nothing reads that tally yet: answers are
 * not stored or reported, and the glass and the editor help say so.
 *
 * Ships to screens, including Chromium-83 LED controllers: no `inset`
 * shorthand, no flex `gap` (spacing is per-child margins), no container units.
 */
import React, { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { resolveStyle, frameStyle } from './_shared/styleSystem';
import type { BaseCfg, WidgetProps } from './_shared/types';
import { recordTally } from './touchTally';

function px(z: number, f: number): number { return Math.max(8, Math.round(z * f)); }

export interface NpsSmileyCfg extends BaseCfg {
  question?: string;
  /** Shown after a tap. Empty = "Thank you!" in the screen's language. */
  thanks?: string;
  /** Seconds the thank-you stays up (1–30, default 4). */
  thanksSec?: number;
  /** Builder tile thumbnails pass this; a thumbnail never counts a tap. */
  _thumb?: boolean;
  // Older boards carry these; nothing reads them.
  scale?: number;
  webhookUrl?: string;
  followUp?: boolean;
  idleResetSec?: number;
}

export const SMILEY_SCORES = [1, 2, 3, 4, 5] as const;
const FACES: Record<number, { e: string; key: 'faceBad' | 'faceOkay' | 'faceNeutral' | 'faceGood' | 'faceGreat' }> = {
  1: { e: '😡', key: 'faceBad' },
  2: { e: '🙁', key: 'faceOkay' },
  3: { e: '😐', key: 'faceNeutral' },
  4: { e: '🙂', key: 'faceGood' },
  5: { e: '😍', key: 'faceGreat' },
};

/** The tally key for a smiley widget: its own question, so two boards asking
 *  different things never share a count. */
export function smileyTallyKey(question: string): string {
  return `smiley:${question.trim()}`;
}

/** Seconds the thank-you shows, clamped to 1–30. */
export function smileyThanksMs(cfg: Pick<NpsSmileyCfg, 'thanksSec'>): number {
  const n = Number(cfg.thanksSec);
  const sec = Number.isFinite(n) && n > 0 ? Math.min(30, Math.max(1, n)) : 4;
  return Math.round(sec * 1000);
}

export function NpsSmileyWidget({ config, live = true, height = 480 }: WidgetProps<NpsSmileyCfg>) {
  const t = useTranslations('touchEngage');
  const c = config ?? {};
  const r = resolveStyle({ bgColor: '#0b0c0e', textColor: '#fff', accentColor: '#7b5cff', ...c.style });
  const interactive = live && !c._thumb;
  const question = (c.question || '').trim() || t('smileyDefaultQuestion');
  const [thanked, setThanked] = useState<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const thanksMs = smileyThanksMs(c);

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const vote = (score: number) => {
    if (!interactive || thanked !== null) return;
    recordTally(smileyTallyKey(question), String(score));
    setThanked(score);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { timer.current = null; setThanked(null); }, thanksMs);
  };

  const shell: React.CSSProperties = {
    position: 'absolute', top: 0, right: 0, bottom: 0, left: 0,
    padding: '7.4%', display: 'flex', flexDirection: 'column',
    justifyContent: 'center', alignItems: 'center', color: '#fff', textAlign: 'center',
  };

  if (thanked !== null) {
    return (
      <div style={frameStyle(r)}>
        <div style={shell} data-testid="smiley-thanks" role="status">
          <div style={{ fontSize: px(height, 0.16) }}>{FACES[thanked]?.e}</div>
          <div style={{ fontWeight: 800, fontSize: px(height, 0.1), letterSpacing: '-0.02em', lineHeight: 1.05, marginTop: px(height, 0.02) }}>
            {(c.thanks || '').trim() || t('smileyThanks')}
          </div>
          <div style={{ marginTop: px(height, 0.03), color: '#cfd8e3', fontWeight: 600, fontSize: px(height, 0.03) }}>{t('smileyNotStored')}</div>
        </div>
      </div>
    );
  }

  return (
    <div style={frameStyle(r)}>
      <div style={shell}>
        <div style={{ color: '#7b5cff', fontWeight: 700, fontSize: px(height, 0.028), letterSpacing: '0.08em', textTransform: 'uppercase' }}>{t('smileyEyebrow')}</div>
        <div style={{ fontWeight: 800, fontSize: px(height, 0.111), letterSpacing: '-0.02em', lineHeight: 1.0, marginTop: px(height, 0.013) }}>{question}</div>
        <div style={{ display: 'flex', marginTop: px(height, 0.055) }}>
          {SMILEY_SCORES.map((score, i) => {
            const f = FACES[score];
            const label = t(f.key);
            return (
              <button
                key={score}
                type="button"
                data-testid={`smiley-${score}`}
                aria-label={label}
                tabIndex={interactive ? 0 : -1}
                onClick={() => vote(score)}
                style={{
                  background: '#11161e', border: '2px solid #1c2230', borderRadius: px(height, 0.022),
                  padding: `${px(height, 0.0278)}px ${px(height, 0.035)}px`, display: 'flex', flexDirection: 'column',
                  alignItems: 'center', cursor: interactive ? 'pointer' : 'default', color: 'inherit',
                  minWidth: 44, minHeight: 44,
                  marginRight: i === SMILEY_SCORES.length - 1 ? 0 : px(height, 0.0278),
                }}
              >
                <div style={{ fontSize: px(height, 0.111), marginBottom: px(height, 0.013) }}>{f.e}</div>
                <div style={{ color: '#cfd8e3', fontWeight: 700, fontSize: px(height, 0.022) }}>{label}</div>
              </button>
            );
          })}
        </div>
        <div style={{ marginTop: px(height, 0.046), color: '#74767d', fontWeight: 600, fontSize: px(height, 0.022) }}>{t('smileyFooter')}</div>
      </div>
    </div>
  );
}
