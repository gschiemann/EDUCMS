'use client';
/**
 * withScaleToFit — a widget that sizes itself off a pixel `height` and lays
 * out for a landscape box, fitted whole into ANY zone box.
 *
 * `withMeasuredHeight` feeds the zone's real height in, so a wide zone draws
 * exactly as designed — but a zone narrower than the layout needs (a portrait
 * or square kiosk tile) cut the widget off at the sides: the fonts and rows
 * still followed the full height while the columns had a fraction of the
 * width. This keeps `withMeasuredHeight`'s behaviour for every box at least
 * `minAspect` wide (identical pixels), and for a narrower box lays the widget
 * out at `minAspect` and scales it down to the box's width, centred — the
 * `useScaleToFit` pattern the scoreboard widgets use.
 *
 * Screen-shipped: top/left/width/height only (never four sides, never the
 * inset shorthand), no flex gap — Chromium 83 (apps/web/CLAUDE.md rule 10).
 */
import { useLayoutEffect, useRef, useState, type ComponentType, type RefObject } from 'react';

/** The narrowest box the touch layouts were drawn for (16:10). */
export const TOUCH_WIDGET_MIN_ASPECT = 1.6;

export interface FitBox {
  /** The size the widget lays out at. */
  innerW: number;
  innerH: number;
  /** Scale from the layout size to the box (1 = drawn at the box's size). */
  scale: number;
  /** Offset of the scaled layout inside the box, to centre it. */
  left: number;
  top: number;
}

/** Pure: how a `minAspect` layout fits a `w`×`h` box. Null for an unmeasured box. */
export function fitBox(w: number, h: number, minAspect: number = TOUCH_WIDGET_MIN_ASPECT): FitBox | null {
  if (!(w > 0) || !(h > 0)) return null;
  if (!(minAspect > 0) || w / h >= minAspect) return { innerW: w, innerH: h, scale: 1, left: 0, top: 0 };
  // Too narrow: lay out at the full height and the width the layout needs,
  // then scale that down to the box's width.
  const innerH = h;
  const innerW = h * minAspect;
  const scale = w / innerW;
  return { innerW, innerH, scale, left: 0, top: Math.round((h - innerH * scale) / 2) };
}

/** Measures `ref`'s box and keeps its fit current (ResizeObserver, no timers). */
export function useScaleToFit(minAspect: number = TOUCH_WIDGET_MIN_ASPECT): { ref: RefObject<HTMLDivElement | null>; fit: FitBox | null } {
  const ref = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<FitBox | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const next = fitBox(el.offsetWidth, el.offsetHeight, minAspect);
      setFit((prev) => (
        prev && next && prev.innerW === next.innerW && prev.innerH === next.innerH && prev.scale === next.scale && prev.top === next.top
          ? prev
          : next
      ));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [minAspect]);
  return { ref, fit };
}

export function withScaleToFit<P extends { height?: number }>(
  Inner: ComponentType<P>,
  minAspect: number = TOUCH_WIDGET_MIN_ASPECT,
): ComponentType<P> {
  function ScaledToFit(props: P) {
    const { ref, fit } = useScaleToFit(minAspect);
    return (
      <div ref={ref} style={{ position: 'relative', width: '100%', height: '100%', overflow: 'hidden' }} data-scale-to-fit={fit ? String(fit.scale) : undefined}>
        {fit ? (
          fit.scale === 1 ? (
            <Inner {...props} height={fit.innerH} />
          ) : (
            <div
              style={{
                position: 'absolute', top: fit.top, left: fit.left,
                width: fit.innerW, height: fit.innerH,
                transform: `scale(${fit.scale})`, transformOrigin: '0 0',
              }}
            >
              <Inner {...props} height={fit.innerH} />
            </div>
          )
        ) : null}
      </div>
    );
  }
  ScaledToFit.displayName = `ScaledToFit(${Inner.displayName || Inner.name || 'Widget'})`;
  return ScaledToFit;
}
