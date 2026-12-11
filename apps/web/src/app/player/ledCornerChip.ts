/**
 * Where a fixed corner chip lands on an LED poster (2026-12-11).
 *
 * The repair chip ("Re-pair required" + the restore code) and the unsigned-WS
 * banner were anchored `right: 24px` of the WINDOW. On a NovaStar poster the
 * window is the controller's 1920×1080 frame buffer and the glass is the
 * `--led-w` column at its top-left (posterCanvas.ts), so a right-anchored chip
 * painted at x≈1500 — off the glass: the operator pressed "Show code on
 * screen" and the code never appeared. The reconnect toast was fixed the same
 * way on 2026-09-01.
 *
 * So the chip is LEFT-anchored from `--led-w`: its width is the smaller of its
 * design width and the lit width minus both gutters, and its left edge sits one
 * gutter in from the right edge of the LIT area. On an LCD (`--led-w` = the
 * window) it lands where it always did.
 *
 * Never more than one vertical side plus `left` and `width`: an object with all
 * four sides would re-serialize to the `inset` shorthand that Chromium 83 drops
 * (apps/web/CLAUDE.md rule 10, the CSSOM variant). Pure; no DOM.
 */

export interface LedCornerChipInput {
  /** Which edge of the lit area the chip hangs from. */
  edge: 'top' | 'bottom';
  /** The chip's design width in px at `--splash-k` = 1 (it scales with k). */
  maxWidthPx: number;
  /** The gap to the lit area's edges in px at `--splash-k` = 1. */
  gutterPx: number;
}

export type LedCornerChipStyle =
  | { top: string; left: string; width: string }
  | { top: string; left: string; width: string; transform: string };

const K = 'var(--splash-k, 1)';
const LED_W = 'var(--led-w, 100vw)';
const LED_H = 'var(--led-h, 100vh)';

export function ledCornerChipStyle(input: LedCornerChipInput): LedCornerChipStyle {
  const g = Math.max(0, Math.round(input.gutterPx));
  const w = Math.max(1, Math.round(input.maxWidthPx));
  const gutter = `calc(${g}px * ${K})`;
  const width = `min(calc(${w}px * ${K}), calc(${LED_W} - ${2 * g}px * ${K}))`;
  // Right edge of the lit area, one gutter in, minus the chip's own width —
  // never past the left gutter on a column narrower than the chip.
  const left = `max(${gutter}, calc(${LED_W} - ${g}px * ${K} - ${width}))`;
  // The bottom edge is measured from the LIT area's bottom (`--led-h`), not
  // the window's: a folded poster's lit face is half the window, and a `bottom`
  // offset would hang the chip off the face. Top-anchored at that edge and
  // lifted by its own height — still one vertical side.
  return input.edge === 'top'
    ? { top: gutter, left, width }
    : { top: `calc(${LED_H} - ${g}px * ${K})`, left, width, transform: 'translateY(-100%)' };
}

/**
 * Evaluate a style from `ledCornerChipStyle` for a lit width and k (tests and
 * the on-glass check): the chip's [left, right] in px.
 */
export function ledCornerChipBox(input: LedCornerChipInput, ledW: number, k = 1): { left: number; right: number; width: number } {
  const g = Math.max(0, Math.round(input.gutterPx)) * k;
  const width = Math.min(Math.max(1, Math.round(input.maxWidthPx)) * k, ledW - 2 * g);
  const left = Math.max(g, ledW - g - width);
  return { left, right: left + width, width };
}
