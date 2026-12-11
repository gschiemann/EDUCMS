"use client";
/**
 * Trivia — one question, up to four answers, one of them right. A tap shows
 * "Correct!" or the right answer, optionally counts right / wrong on this
 * screen (the Quick Poll tally path, see touchTally.ts), and the question
 * comes back for the next person.
 *
 * Ships to screens, including Chromium-83 LED controllers: no `inset`
 * shorthand, no flex `gap`, no container units.
 */
import React, { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { resolveStyle, frameStyle } from './_shared/styleSystem';
import type { BaseCfg, WidgetProps } from './_shared/types';
import { readTally, recordTally, type Tally } from './touchTally';

function px(z: number, f: number): number { return Math.max(8, Math.round(z * f)); }

export interface TriviaGameCfg extends BaseCfg {
  question?: string;
  options?: string[];
  /** 0-based index into `options` of the right answer. */
  correctIndex?: number;
  /** Count right / wrong answers on this screen and show the running score. Default on. */
  countAnswers?: boolean;
  /** Seconds the result stays up (2–30, default 6). */
  revealSec?: number;
  _thumb?: boolean;
  // Older boards carry these; nothing reads them.
  deck?: string;
  timeSec?: number;
  rounds?: number;
  mode?: string;
}

export const TRIVIA_MAX_ANSWERS = 4;
/** The registry's sample question; its right answer is the 2nd (Mercury). */
export const TRIVIA_SAMPLE_QUESTION = 'Which planet is closest to the Sun?';

export interface ResolvedTrivia {
  question: string;
  options: string[];
  /** -1 when the answer marked right is blank: the glass then gives no verdict. */
  correctIndex: number;
  /** Each kept answer's letter as the editor shows it (blank answers keep their letter). */
  letters: string[];
  countAnswers: boolean;
  revealMs: number;
}

/**
 * What the widget plays, from its saved config. Blank answers are dropped
 * (the right answer's index follows its answer), at most four are kept, and
 * an index that points nowhere falls back to the first answer. A board saved
 * before the right answer could be chosen, still on the sample question,
 * plays the sample's real answer.
 */
export function resolveTrivia(cfg: TriviaGameCfg, fallback: { question: string; options: string[] }): ResolvedTrivia {
  const question = (cfg.question || '').trim() || fallback.question;
  const raw = Array.isArray(cfg.options) && cfg.options.length ? cfg.options : fallback.options;
  const wanted = Number.isInteger(cfg.correctIndex)
    ? (cfg.correctIndex as number)
    : (question === TRIVIA_SAMPLE_QUESTION || !cfg.question ? 1 : 0);
  const options: string[] = [];
  const letters: string[] = [];
  let correctIndex = -1;
  raw.slice(0, TRIVIA_MAX_ANSWERS).forEach((o, i) => {
    const label = String(o ?? '').trim();
    if (!label) return;
    if (i === wanted) correctIndex = options.length;
    options.push(label);
    letters.push(String.fromCharCode(65 + i));
  });
  // A right answer that was chosen on purpose but is blank (or gone) gives no
  // verdict rather than calling another answer right. Only a board saved before
  // the right answer could be chosen falls back to the first answer.
  if (correctIndex < 0 && !Number.isInteger(cfg.correctIndex)) correctIndex = 0;
  const n = Number(cfg.revealSec);
  const sec = Number.isFinite(n) && n > 0 ? Math.min(30, Math.max(2, n)) : 6;
  return { question, options, correctIndex, letters, countAnswers: cfg.countAnswers !== false, revealMs: Math.round(sec * 1000) };
}

export function triviaTallyKey(question: string): string {
  return `trivia:${question.trim()}`;
}

export function TriviaGameWidget({ config, live = true, height = 480 }: WidgetProps<TriviaGameCfg>) {
  const t = useTranslations('touchEngage');
  const c = config ?? {};
  const r = resolveStyle({ bgColor: '#1a1042', textColor: '#ffd54a', accentColor: '#7c4dff', ...c.style });
  const interactive = live && !c._thumb;
  const game = resolveTrivia(c, {
    question: t('triviaSampleQuestion'),
    options: [t('triviaSampleA'), t('triviaSampleB'), t('triviaSampleC'), t('triviaSampleD')],
  });
  const [picked, setPicked] = useState<number | null>(null);
  const [score, setScore] = useState<Tally>(() => readTally(triviaTallyKey(game.question)));
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const answer = (i: number) => {
    if (!interactive || picked !== null) return;
    setPicked(i);
    if (game.countAnswers && game.correctIndex >= 0) setScore(recordTally(triviaTallyKey(game.question), i === game.correctIndex ? 'right' : 'wrong'));
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { timer.current = null; setPicked(null); }, game.revealMs);
  };

  const right = picked !== null && picked === game.correctIndex;
  const noVerdict = game.correctIndex < 0;
  const answered = (score.right ?? 0) + (score.wrong ?? 0);

  return (
    <div style={frameStyle(r)}>
      <div style={{
        position: 'absolute', top: 0, right: 0, bottom: 0, left: 0,
        padding: '7.4%', color: '#fff', display: 'flex', flexDirection: 'column',
      }}>
        <div>
          <div style={{ color: '#ffd54a', fontWeight: 700, fontSize: px(height, 0.028), letterSpacing: '0.08em', textTransform: 'uppercase' }}>{t('triviaEyebrow')}</div>
          <div style={{ fontWeight: 800, fontSize: px(height, 0.074), letterSpacing: '-0.02em', marginTop: px(height, 0.0056) }}>{game.question}</div>
        </div>
        <div style={{ flex: 1, marginTop: px(height, 0.037), display: 'grid', gridTemplateColumns: '1fr 1fr' }}>
          {game.options.map((o, i) => {
            const isRight = picked !== null && i === game.correctIndex;
            const isWrongPick = picked === i && !isRight && !noVerdict;
            return (
              <button
                key={i}
                type="button"
                data-testid={`trivia-answer-${i}`}
                aria-label={o}
                tabIndex={interactive ? 0 : -1}
                onClick={() => answer(i)}
                style={{
                  background: isRight ? '#14532d' : isWrongPick ? '#7f1d1d' : '#2a1f5e',
                  border: `2px solid ${isRight ? '#22c55e' : isWrongPick ? '#ef4444' : '#5d4cc1'}`,
                  borderRadius: px(height, 0.022), color: '#fff', textAlign: 'left',
                  padding: px(height, 0.037), display: 'flex', alignItems: 'center',
                  cursor: interactive ? 'pointer' : 'default', minHeight: 44,
                  marginRight: i % 2 === 0 ? px(height, 0.022) : 0, marginBottom: px(height, 0.022),
                }}
              >
                <div style={{
                  width: px(height, 0.081), height: px(height, 0.081), borderRadius: px(height, 0.0185),
                  background: '#ffd54a', color: '#1a1042', display: 'flex', alignItems: 'center',
                  justifyContent: 'center', fontWeight: 800, fontSize: px(height, 0.046), marginRight: px(height, 0.0278),
                  flexShrink: 0,
                }}>{game.letters[i] ?? String.fromCharCode(65 + i)}</div>
                <div style={{ flex: 1, fontWeight: 700, fontSize: px(height, 0.048) }}>{o}</div>
              </button>
            );
          })}
        </div>
        <div role="status" data-testid="trivia-result" style={{ minHeight: px(height, 0.05), fontWeight: 800, fontSize: px(height, 0.045), color: picked === null || noVerdict ? '#cfd8e3' : right ? '#4ade80' : '#fca5a5' }}>
          {picked === null
            ? (game.countAnswers && answered > 0
              ? t('triviaScore', { right: score.right ?? 0, total: answered })
              : t('triviaTapToAnswer'))
            : noVerdict
              ? t('triviaThanks')
              : right
              ? t('triviaCorrect')
              : t('triviaWrong', { answer: game.options[game.correctIndex] ?? '' })}
        </div>
      </div>
    </div>
  );
}
