'use client';

/**
 * FitWebFrame — a Google display form (Sheets / Docs / Drive preview, a
 * Slides embed) shown DIRECT, sandboxed and fitted to its zone (2026-12-15).
 *
 * Direct, not through /api/v1/proxy/web: Google sends no X-Frame-Options or
 * frame-ancestors on these forms, and the proxy would turn a live document
 * into our-origin HTML for no gain. The sandbox is EXACTLY
 * `allow-scripts allow-popups-to-escape-sandbox` — never `allow-same-origin`:
 * the frame is a null origin, so Google's own storage access throws (the
 * sheet still renders — measured) and the page inside can never reach the
 * player, its storage or top-level navigation.
 *
 * Fit: the frame is laid out at max(1280, zone width) CSS px and scaled down
 * to the zone with a transform — never up; its height is the zone's height in
 * virtual pixels, so nothing is letterboxed (`fitFrameLayout`). The zone is
 * measured by layout size (`clientWidth`/`clientHeight`), which a parent's
 * CSS transform (TemplateScaler) does not change, so a template zone fits in
 * its own coordinates. Restyling never reloads the frame: the same <iframe>
 * element stays mounted from the first paint.
 *
 * ⚠️ Ships to Chromium 83 (NovaStar Taurus): physical longhand sides only
 * (no `inset`, and never all four on one element), no flex `gap`.
 * ResizeObserver exists from Chromium 64; without it, window resize.
 */

import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState, type SyntheticEvent } from 'react';
import { fitFrameLayout, type FitLayout } from '@/lib/web-content/display-url';

export const FIT_WEB_SANDBOX = 'allow-scripts allow-popups-to-escape-sandbox';

export interface FitWebFrameProps {
  src: string;
  title: string;
  /** Classes for the wrapper (the player's slide transition/opacity/z classes). */
  className?: string;
  onLoad?: (e: SyntheticEvent<HTMLIFrameElement>) => void;
  onError?: () => void;
}

export const FitWebFrame = forwardRef<HTMLIFrameElement | null, FitWebFrameProps>(function FitWebFrame(
  { src, title, className, onLoad, onError },
  ref,
) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  useImperativeHandle(ref, () => frameRef.current as HTMLIFrameElement, []);
  const [fit, setFit] = useState<FitLayout | null>(null);

  const measure = useCallback(() => {
    const el = wrapRef.current;
    if (!el) return;
    const next = fitFrameLayout(el.clientWidth, el.clientHeight);
    setFit((prev) =>
      prev && next && prev.layoutW === next.layoutW && prev.layoutH === next.layoutH && prev.scale === next.scale
        ? prev
        : next,
    );
  }, []);

  useEffect(() => {
    measure();
    if (typeof window === 'undefined') return;
    const RO = (window as unknown as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
    if (RO && wrapRef.current) {
      const ro = new RO(() => measure());
      ro.observe(wrapRef.current);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [measure]);

  // Before the zone is measured the frame simply fills it; once measured it
  // takes its layout size and scale. Two physical sides only (top/left) plus
  // explicit width/height — can never serialise to the `inset` shorthand.
  const frameStyle = fit
    ? {
        position: 'absolute' as const,
        top: 0,
        left: 0,
        width: fit.layoutW,
        height: fit.layoutH,
        border: 0,
        background: '#fff',
        transform: fit.scale === 1 ? 'none' : `scale(${fit.scale})`,
        transformOrigin: 'top left',
      }
    : { position: 'absolute' as const, top: 0, left: 0, width: '100%', height: '100%', border: 0, background: '#fff' };

  return (
    <div
      ref={wrapRef}
      className={className ?? 'absolute top-0 left-0 w-full h-full'}
      style={{ overflow: 'hidden' }}
      data-web-fit="direct"
      data-fit-scale={fit ? String(fit.scale) : ''}
    >
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- load/error are the player's success and skip signals */}
      <iframe
        ref={frameRef}
        src={src}
        title={title}
        sandbox={FIT_WEB_SANDBOX}
        referrerPolicy="no-referrer"
        loading="eager"
        scrolling="no"
        onLoad={onLoad}
        onError={onError}
        style={frameStyle}
      />
    </div>
  );
});
