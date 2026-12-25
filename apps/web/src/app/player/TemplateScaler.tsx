/**
 * Scales a template scene from its authored design resolution to the canvas
 * via transform: scale(). Moved verbatim out of player/page.tsx (2026-12-11)
 * so a template SLIDE inside a mixed playlist (TemplateSlide.tsx) renders
 * through the very same scaler as a full-screen template playlist.
 *
 * Since 2026-12-13 it also paints the template's BACKGROUND (`backdrop`), on
 * the same rectangle the scaled scene occupies — one composition, whatever the
 * fit mode or the display's shape.
 *
 * Taurus (Chromium 83): no `inset` shorthand, no flex `gap`.
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { holeClipPath, type Rect } from './nativeZones';

/**
 * Where the scaled design sits inside a `w`×`h` box — the one composition
 * rectangle that the background and the foreground share (owner-reported,
 * 2026-12-13: the background used to be `cover`ed over the whole screen while
 * the foreground was fitted, so on a square display the two slid apart).
 * Mirrors the flex centring + transform-origin below exactly.
 */
export function compositionRect(w: number, h: number, designW: number, designH: number, scale: number, align: 'center' | 'left'): Rect {
  const cw = designW * scale;
  const ch = designH * scale;
  return { x: align === 'left' ? 0 : (w - cw) / 2, y: (h - ch) / 2, w: cw, h: ch };
}

/**
 * The backdrop's box: the composition rectangle, or the WHOLE box (100 %)
 * before the first measurement and whenever the two coincide (a display whose
 * aspect matches the design). The whole-box case is, to the pixel, the paint
 * the screen element made before this existed.
 */
export function backdropBox(box: { w: number; h: number } | null, rect: Rect | null): CSSProperties {
  const whole: CSSProperties = { position: 'absolute', top: 0, left: 0, width: '100%', height: '100%' };
  if (!box || !rect) return whole;
  if (Math.abs(rect.x) < 0.5 && Math.abs(rect.y) < 0.5 && Math.abs(rect.w - box.w) < 0.5 && Math.abs(rect.h - box.h) < 0.5) return whole;
  // Two sides + size: can never collapse to the `inset` shorthand (apps/web/CLAUDE.md rule 10).
  return { position: 'absolute', top: rect.y, left: rect.x, width: rect.w, height: rect.h };
}

export function TemplateScaler({
  designW,
  designH,
  fitMode = 'auto',
  onLayout,
  backdrop,
  backdropHoles,
  brandVars,
  children,
}: {
  designW: number;
  designH: number;
  /**
   * The template's background (lib/template-background.ts `templateBackground`):
   * painted on the composition rectangle, so it takes the SAME transform as
   * the scene in every fit mode. `key` is the paint's form (the element is
   * remounted when the CSS keys change). Omit to paint nothing.
   */
  backdrop?: { key: string; style: CSSProperties };
  /**
   * Protocol 3 native-zone holes, in this box's coordinates (the root's): the
   * backdrop's clip-path cuts them out, translated to the backdrop's origin.
   */
  backdropHoles?: Rect[];
  /**
   * The brand colours this template is drawn in (lib/template-brand.ts), set
   * on this box so the background and every zone inherit them and nothing
   * around it does. Omit for the page's own defaults.
   */
  brandVars?: Record<string, string>;
  /** Protocol 3 (nativeZones.ts): the scale + anchor the native-zone hole math mirrors. */
  onLayout?: (scale: number, align: 'center' | 'left') => void;
  /**
   * - contain: fit the WHOLE design inside the LED (letterbox bars
   *   on the axis that doesn't match).
   * - cover: scale to FILL the LED (crop the design's overflow).
   * - auto (default 2026-05-13 — partner's "320×1080 to 1920×1080,
   *   auto-fill all of those" ask): cover when aspect difference is
   *   small (< 25%), contain when it's large. Sensible default that
   *   makes the common 2-panel/portrait-template case fill perfectly
   *   without cropping anything important, while a portrait template
   *   on a 6-panel 16:9 LED still preserves the whole design.
   */
  fitMode?: 'contain' | 'cover' | 'auto';
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  // 'left' for LED-poster shapes (narrow content at native size on a
  // wider frame buffer — full height, so left-aligned not top-left);
  // 'center' for everything else. See compute().
  const [align, setAlign] = useState<'center' | 'left'>('center');
  // The measured box; null until the first measurement.
  const [box, setBox] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const compute = () => {
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      if (w <= 0 || h <= 0) return;
      // Effective mode resolution. `auto` looks at aspect mismatch:
      //   designAspect / canvasAspect within ±25% → cover (fills LED,
      //   minor crop on one axis the operator likely won't notice).
      //   beyond 25% → contain (preserves the design, takes black bars
      //   rather than cropping ~half the template off-LED).
      // 25% threshold is empirical: 320×1080 (0.30) vs portrait template
      // (0.56) = 46% diff → contain. 640×1080 (0.59) vs portrait (0.56)
      // = 5% → cover. 1920×1080 (1.78) vs landscape (1.78) = 0% → cover.
      // 960×1080 (0.89) vs portrait (0.56) = 37% → contain.
      let effective: 'contain' | 'cover' = fitMode === 'cover' ? 'cover' : 'contain';
      if (fitMode === 'auto') {
        const canvasAspect = w / h;
        const designAspect = designW / designH;
        const aspectDiff = Math.abs(canvasAspect - designAspect)
          / Math.max(canvasAspect, designAspect);
        effective = aspectDiff < 0.25 ? 'cover' : 'contain';
      }
      const fn = effective === 'cover' ? Math.max : Math.min;
      const s = fn(w / designW, h / designH);
      setScale(s);
      // Poster auto-anchor (2026-05-20): when content renders at native
      // size or LARGER (i.e. NOT downscaled) AND is narrower than the LED,
      // it's an LED-poster shape — e.g. a 320×1080 layout on a 1920 frame
      // buffer. Anchor it TOP-LEFT — the region a NovaStar/TB controller
      // shows by default with NO pixel-mapping — so the poster lights up
      // out of the box with zero controller config and zero on-poster
      // menu fiddling. Anything that fills the LED, or is downscaled to
      // fit, stays centered exactly as before.
      const a: 'center' | 'left' = s >= 0.999 && designW * s < w - 1 ? 'left' : 'center';
      setAlign(a);
      setBox((prev) => (prev && prev.w === w && prev.h === h ? prev : { w, h }));
      onLayout?.(s, a);
    };
    compute();
    // Two RAFs — first paint may report 0 offsetWidth on the Taurus
    // WebView; the second tick has real dimensions. Same pattern the
    // rainbow-animated theme's useScaleToFit uses, copied for
    // consistency.
    const r1 = requestAnimationFrame(compute);
    const r2 = requestAnimationFrame(() => requestAnimationFrame(compute));
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(compute) : null;
    if (ro) ro.observe(el);
    window.addEventListener('resize', compute);
    return () => {
      cancelAnimationFrame(r1);
      cancelAnimationFrame(r2);
      if (ro) ro.disconnect();
      window.removeEventListener('resize', compute);
    };
  }, [designW, designH, fitMode]);
  const rect = box && scale > 0 ? compositionRect(box.w, box.h, designW, designH, scale, align) : null;
  const backdropStyle = backdrop ? backdropBox(box, rect) : null;
  let backdropClip: string | undefined;
  if (backdrop && backdropHoles && backdropHoles.length > 0) {
    const ox = typeof backdropStyle?.left === 'number' ? backdropStyle.left : 0;
    const oy = typeof backdropStyle?.top === 'number' ? backdropStyle.top : 0;
    backdropClip = holeClipPath(backdropHoles.map((r) => ({ x: r.x - ox, y: r.y - oy, w: r.w, h: r.h })));
  }
  return (
    <div
      ref={ref}
      style={{
        position: 'absolute',
        top: 0, right: 0, bottom: 0, left: 0,
        width: '100%',
        height: '100%',
        display: 'flex',
        // Poster shapes anchor LEFT (full height — the LED is full
        // 1080px tall, so it's left-aligned, not top-left). Everything
        // else stays centered.
        alignItems: 'center',
        justifyContent: align === 'left' ? 'flex-start' : 'center',
        overflow: 'hidden',
        ...brandVars,
      }}
    >
      {backdrop && backdropStyle ? (
        // The template's background, on the composition rectangle. First in
        // paint order, z-index auto: everything in the scene draws over it.
        <div
          key={backdrop.key}
          data-template-backdrop={backdrop.key}
          aria-hidden="true"
          style={{
            ...backdropStyle,
            ...backdrop.style,
            ...(backdropClip ? { clipPath: backdropClip, WebkitClipPath: backdropClip } : {}),
          }}
        />
      ) : null}
      <div
        // Inner scene at the template's authored design resolution.
        // Zones inside use %-offsets, which now resolve against the
        // design res — matching what the operator saw in the builder.
        style={{
          width: `${designW}px`,
          height: `${designH}px`,
          flexShrink: 0,
          position: 'relative',
          transform: scale > 0 ? `scale(${scale})` : 'scale(0)',
          // Scale from the left edge (vertically centered) for posters so
          // the scaled box stays pinned to x=0; center otherwise.
          transformOrigin: align === 'left' ? 'left center' : 'center center',
        }}
      >
        {children}
      </div>
    </div>
  );
}
