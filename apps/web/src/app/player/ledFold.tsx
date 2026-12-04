/**
 * Folded LED poster — the player side (2026-12-05).
 *
 * A foldable LED poster is one controller and one canvas; folded top-to-bottom
 * into an A-frame, the top half faces side A and the bottom half faces side B
 * UPSIDE DOWN. The screen cannot sense the fold: the operator sets it on the
 * dashboard, and the manifest carries `ledFold: 'FOLDED'` (absent = unfolded;
 * apps/api/src/screens/screen-fold.ts).
 *
 * Everyday content is the operator's own two-half template. What the player
 * owns is every ALERT surface it draws itself (the protective fallback, the
 * pending/hold takeover, the pushed full-screen message, the crash card): on a
 * folded poster each is drawn twice by <FoldedHalves> — top half upright,
 * bottom half rotated 180° — so a lockdown reads on BOTH sides.
 *
 * The flag is persisted (`edu_ledFold`) the moment a manifest says so, because
 * an alert is raised from the signed push before any manifest arrives, and the
 * crash card draws with no React state at all.
 *
 * Taurus-safe: Chromium 83 — no `inset`, no flex `gap`; `transform: rotate()`
 * is supported. The rule for the copy: the outer alert root (the one the
 * paint proof finds, `data-edu-emergency-root`) is NOT duplicated — only its
 * content is, and the side-B copy is `aria-hidden`.
 */
import { useEffect, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';

export const LS_LED_FOLD = 'edu_ledFold';
export const LED_FOLD_EVENT = 'edu-led-fold-change';

/** The manifest's word for folded; anything else (incl. absent) is unfolded. */
export function manifestSaysFolded(manifest: unknown): boolean {
  return !!manifest && typeof manifest === 'object' && (manifest as { ledFold?: unknown }).ledFold === 'FOLDED';
}

/** Read the persisted flag. Never throws; unknown = unfolded. */
export function readLedFold(storage?: Pick<Storage, 'getItem'> | null): boolean {
  try {
    const st = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
    return st?.getItem(LS_LED_FOLD) === '1';
  } catch {
    return false;
  }
}

/**
 * Persist what a manifest said. Returns true when the stored value changed
 * (the caller then re-renders). Never throws.
 */
export function writeLedFold(folded: boolean, storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null): boolean {
  try {
    const st = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
    if (!st) return false;
    const before = st.getItem(LS_LED_FOLD) === '1';
    if (before === folded) return false;
    if (folded) st.setItem(LS_LED_FOLD, '1');
    else st.removeItem(LS_LED_FOLD);
    try {
      if (typeof window !== 'undefined') window.dispatchEvent(new Event(LED_FOLD_EVENT));
    } catch { /* ignore */ }
    return true;
  } catch {
    return false;
  }
}

const HALF_A: CSSProperties = { position: 'absolute', top: 0, left: 0, width: '100%', height: '50%', overflow: 'hidden' };
const HALF_B: CSSProperties = { ...HALF_A, top: '50%', transform: 'rotate(180deg)' };

/** The persisted flag as React state: false on the first render, then the stored value, then every change. */
export function useLedFolded(): boolean {
  const [folded, setFolded] = useState(false);
  useEffect(() => {
    const sync = () => setFolded(readLedFold());
    sync();
    window.addEventListener(LED_FOLD_EVENT, sync);
    return () => window.removeEventListener(LED_FOLD_EVENT, sync);
  }, []);
  return folded;
}

type FoldSide = 'a' | 'b';

/**
 * Draw `children` once (unfolded) or twice (folded): top half upright, bottom
 * half rotated 180°. The halves are absolutely positioned, so the PARENT must
 * be a positioned box covering the canvas (every alert root already is).
 * `children` may be a function of the side, so a copy can leave out what must
 * happen once (an audio element must never play twice).
 */
export function FoldedHalves({ folded, children }: { folded: boolean; children: ReactNode | ((side: FoldSide) => ReactNode) }) {
  const render = (side: FoldSide) => (typeof children === 'function' ? (children as (s: FoldSide) => ReactNode)(side) : children);
  if (!folded) return <>{render('a')}</>;
  return (
    <>
      <div data-edu-fold-half="a" style={HALF_A}>{render('a')}</div>
      <div data-edu-fold-half="b" aria-hidden="true" style={HALF_B}>{render('b')}</div>
    </>
  );
}
