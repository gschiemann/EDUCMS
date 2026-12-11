"use client";
/**
 * Spin-to-Win — a prize wheel with the operator's own segments. A tap spins
 * it (a CSS transition, so it runs on Chromium 83), it stops on a segment
 * picked up front, the prize is shown, and after a short cool-down the wheel
 * is ready for the next person. The prize is added to a tally held in this
 * page's memory (touchTally.ts), but nothing reads it yet: spins are not
 * stored or reported, and the editor help says so.
 *
 * The stopping segment is chosen BEFORE the animation by `planSpin`, and the
 * rotation is computed to land that segment's middle under the pointer, so
 * what the wheel shows and what the screen announces can never disagree.
 * Tests replace the random source with `__setSpinRandom`.
 *
 * Ships to screens: no `inset` shorthand, no flex `gap`, no container units.
 */
import React, { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { resolveStyle, frameStyle } from './_shared/styleSystem';
import type { BaseCfg, WidgetProps } from './_shared/types';
import { recordTally } from './touchTally';
import { onTouchBoardReset } from '@/lib/touch-board-reset';

function px(z: number, f: number): number { return Math.max(8, Math.round(z * f)); }

export interface SpinPrize { label: string; color: string; }
export interface SpinToWinCfg extends BaseCfg {
  prizes?: SpinPrize[];
  intro?: string;
  title?: string;
  /** Seconds after a result before the wheel can spin again (0–30,
   *  default SPIN_DEFAULT_COOLDOWN_SEC). Stops a crowd re-spinning
   *  before the winner has read the prize. */
  cooldownSec?: number;
  _thumb?: boolean;
  // Older boards carry these; nothing reads them (cooldownHrs is not
  // cooldownSec: it was a per-person lockout that never shipped).
  lockoutMethod?: string;
  cooldownHrs?: number;
  qrFollowUp?: boolean;
}

export const SPIN_MIN_SEGMENTS = 2;
export const SPIN_MAX_SEGMENTS = 8;
/** How long the wheel turns, in ms. */
export const SPIN_MS = 4000;
/** How long the prize stays up before the wheel is ready again, in ms. */
export const SPIN_RESULT_MS = 8000;
/** Default seconds after a result before the next spin. */
export const SPIN_DEFAULT_COOLDOWN_SEC = 3;

/** The cool-down in ms: 0–30 s; anything unusable is the default. */
export function spinCooldownMs(cfg: Pick<SpinToWinCfg, 'cooldownSec'>): number {
  const n = typeof cfg.cooldownSec === 'number' ? cfg.cooldownSec : Number.NaN;
  const sec = Number.isFinite(n) && n >= 0 ? Math.min(30, n) : SPIN_DEFAULT_COOLDOWN_SEC;
  return Math.round(sec * 1000);
}

export const SPIN_SAMPLE_COLORS = ['#dc2626', '#f59e0b', '#a3a3a3', '#22c55e', '#3955d1', '#7c3aed', '#0ea5e9', '#ca8a04'];

let spinRandom: () => number = Math.random;
/** Test seam: make the next spins deterministic. Pass nothing to restore. */
export function __setSpinRandom(fn?: () => number): void {
  spinRandom = fn ?? Math.random;
}

/** The segments the wheel draws: labelled ones only, at most eight. */
export function spinSegments(cfg: SpinToWinCfg, samples: SpinPrize[]): SpinPrize[] {
  const own = (Array.isArray(cfg.prizes) ? cfg.prizes : [])
    .map((p, i) => ({ label: String(p?.label ?? '').trim(), color: p?.color || SPIN_SAMPLE_COLORS[i % SPIN_SAMPLE_COLORS.length] }))
    .filter((p) => p.label)
    .slice(0, SPIN_MAX_SEGMENTS);
  return own.length >= SPIN_MIN_SEGMENTS ? own : samples.slice(0, SPIN_MAX_SEGMENTS);
}

/**
 * Which segment wins and the rotation (degrees, clockwise) that puts that
 * segment's middle under the pointer at the top. Always turns forward from
 * `fromDeg` by at least five full turns.
 */
export function planSpin(count: number, rand: number, fromDeg: number): { index: number; rotation: number } {
  const n = Math.max(1, Math.floor(count));
  const index = Math.min(n - 1, Math.max(0, Math.floor((Number.isFinite(rand) ? rand : 0) * n)));
  const seg = 360 / n;
  const target = 360 - (index + 0.5) * seg;
  const base = Math.ceil(fromDeg / 360) * 360 + 5 * 360;
  return { index, rotation: base + target };
}

/** The segment under the top pointer for a wheel turned `rotationDeg` clockwise. */
export function segmentAtPointer(rotationDeg: number, count: number): number {
  const n = Math.max(1, Math.floor(count));
  const seg = 360 / n;
  const atTop = ((360 - (rotationDeg % 360)) % 360 + 360) % 360;
  return Math.min(n - 1, Math.floor(atTop / seg));
}

export function spinTallyKey(prizes: SpinPrize[]): string {
  return `spin:${prizes.map((p) => p.label).join('|')}`;
}

type Phase = 'idle' | 'spinning' | 'result';

export function SpinToWinWidget({ config, live = true, height = 480 }: WidgetProps<SpinToWinCfg>) {
  const t = useTranslations('touchEngage');
  const c = config ?? {};
  const r = resolveStyle({ bgColor: '#fff7ee', textColor: '#dc2626', accentColor: '#a87432', ...c.style });
  const interactive = live && !c._thumb;
  const samples: SpinPrize[] = SPIN_SAMPLE_COLORS.map((color, i) => ({ label: t(`spinSample${i + 1}` as 'spinSample1'), color }));
  const prizes = spinSegments(c, samples);
  const wheelSize = px(height, 0.74);

  const [phase, setPhase] = useState<Phase>('idle');
  const [rotation, setRotation] = useState(0);
  const [won, setWon] = useState<number | null>(null);
  const [coolingDown, setCoolingDown] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const coolTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearTimers = () => {
    if (timer.current) clearTimeout(timer.current);
    if (coolTimer.current) clearTimeout(coolTimer.current);
    timer.current = null;
    coolTimer.current = null;
  };
  useEffect(() => clearTimers, []);
  // The visitor is gone (idle return, the board changing): drop any spin in
  // flight so the next visitor finds a wheel that spins. The player also
  // remounts every zone on the idle return; this covers any surface that
  // does not.
  useEffect(() => onTouchBoardReset(() => {
    clearTimers();
    setPhase('idle');
    setWon(null);
    setCoolingDown(false);
  }), []);
  const cooldown = spinCooldownMs(c);

  const spin = () => {
    if (!interactive || phase === 'spinning' || coolingDown) return;
    const plan = planSpin(prizes.length, spinRandom(), rotation);
    setRotation(plan.rotation);
    setPhase('spinning');
    setWon(null);
    clearTimers();
    timer.current = setTimeout(() => {
      recordTally(spinTallyKey(prizes), prizes[plan.index].label);
      setWon(plan.index);
      setPhase('result');
      if (cooldown > 0) {
        setCoolingDown(true);
        coolTimer.current = setTimeout(() => { coolTimer.current = null; setCoolingDown(false); }, cooldown);
      }
      timer.current = setTimeout(() => { timer.current = null; setPhase('idle'); setWon(null); }, SPIN_RESULT_MS);
    }, SPIN_MS);
  };
  const locked = phase === 'spinning' || coolingDown;

  return (
    <div style={frameStyle(r)}>
      <div style={{
        position: 'absolute', top: 0, right: 0, bottom: 0, left: 0,
        padding: '7.4%', display: 'grid', gridTemplateColumns: '1.1fr 1fr', alignItems: 'center',
      }}>
        <div style={{ position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center', marginRight: px(height, 0.046) }}>
          <svg
            viewBox="-100 -100 200 200"
            width={wheelSize}
            height={wheelSize}
            data-testid="spin-wheel"
            data-rotation={rotation}
            onClick={spin}
            style={{
              transform: `rotate(${rotation}deg)`,
              transition: phase === 'spinning' ? `transform ${SPIN_MS}ms cubic-bezier(0.17, 0.67, 0.12, 0.99)` : 'none',
              cursor: interactive ? 'pointer' : 'default',
            }}
          >
            {prizes.map((p, i) => {
              const a1 = (i / prizes.length) * 2 * Math.PI - Math.PI / 2;
              const a2 = ((i + 1) / prizes.length) * 2 * Math.PI - Math.PI / 2;
              const x1 = Math.cos(a1) * 100, y1 = Math.sin(a1) * 100;
              const x2 = Math.cos(a2) * 100, y2 = Math.sin(a2) * 100;
              const mid = (a1 + a2) / 2;
              const large = prizes.length <= 2 ? 1 : 0;
              return (
                <g key={i}>
                  <path d={`M0,0 L${x1},${y1} A100,100 0 ${large},1 ${x2},${y2} Z`} fill={p.color} />
                  <text
                    x={Math.cos(mid) * 60}
                    y={Math.sin(mid) * 60}
                    fontSize="9"
                    fontWeight="700"
                    fill="#fff"
                    textAnchor="middle"
                    dominantBaseline="middle"
                    transform={`rotate(${(mid * 180 / Math.PI) + 90} ${Math.cos(mid) * 60} ${Math.sin(mid) * 60})`}
                  >{p.label}</text>
                </g>
              );
            })}
            <circle r="10" fill="#0b0c0e" />
          </svg>
          {/* The pointer: points down onto the segment at the top. */}
          <div aria-hidden style={{ position: 'absolute', top: px(height, -0.028), fontSize: px(height, 0.055), color: '#0b0c0e' }}>▼</div>
        </div>
        <div>
          <div style={{ color: '#a87432', fontWeight: 700, fontSize: px(height, 0.028), letterSpacing: '0.08em', textTransform: 'uppercase' }}>{(c.intro || '').trim() || t('spinIntro')}</div>
          <div style={{ fontWeight: 800, fontSize: px(height, 0.111), letterSpacing: '-0.02em', color: '#1a1410', lineHeight: 1 }}>{(c.title || '').trim() || t('spinTitle')}</div>
          <div role="status" data-testid="spin-result" style={{ color: '#594631', fontWeight: 700, fontSize: px(height, phase === 'result' ? 0.05 : 0.03), marginTop: px(height, 0.0167) }}>
            {phase === 'result' && won !== null
              ? t('spinResult', { prize: prizes[won]?.label ?? '' })
              : phase === 'spinning' ? t('spinSpinning') : t('spinHint')}
          </div>
          <button
            type="button"
            data-testid="spin-button"
            tabIndex={interactive ? 0 : -1}
            disabled={locked}
            onClick={spin}
            style={{
              marginTop: px(height, 0.0278), background: '#dc2626', color: '#fff', border: 0, borderRadius: px(height, 0.0167),
              padding: `${px(height, 0.0278)}px ${px(height, 0.055)}px`, fontWeight: 800, fontSize: px(height, 0.044),
              minHeight: 44, cursor: interactive && !locked ? 'pointer' : 'default', opacity: locked ? 0.6 : 1,
            }}
          >{phase === 'result' ? t('spinAgain') : t('spinButton')}</button>
        </div>
      </div>
    </div>
  );
}
