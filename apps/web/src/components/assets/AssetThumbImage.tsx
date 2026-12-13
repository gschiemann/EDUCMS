'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';

/**
 * A library tile's image preview (2026-12-11, "1 of 10 has no preview").
 *
 * WHY THIS EXISTS. The tiles used to render a bare `<img onError={hide}>`
 * that set `style.display = 'none'` on the DOM node. React never manages that
 * inline style, so once ONE load failed the node stayed hidden for the life of
 * the tile — even after the list refetched and handed it a different, working
 * `src`. Only a remount (navigate away and back, reload) brought it back.
 *
 * And a first load does fail during a multi-file upload: `POST
 * /assets/complete-upload` creates the Asset row at the ORIGINAL storage path,
 * then (for an image it re-encodes) uploads the optimized copy to a new path,
 * deletes the original and only then repoints `fileUrl`. Uploads run three at
 * a time and each completion invalidates `['assets']`, so a list fetched while
 * a sibling was between those two steps carries the sibling's original URL —
 * which is deleted a moment later. That tile 404s, hides itself, and the
 * refetch that follows the sibling's own completion cannot unhide it.
 *
 * So this component:
 *   - keys its failure state on `src`: a new URL is a fresh attempt;
 *   - retries a failed load a few times with backoff (a just-written object
 *     can briefly be unreadable through the image-transform edge) — bounded,
 *     timer-only, never a poll;
 *   - after the last attempt shows the type icon (`fallback`), never a
 *     broken-image glyph and never an empty box.
 */
export const THUMB_RETRY_DELAYS_MS = [1_000, 3_000, 8_000] as const;

export function AssetThumbImage({
  src,
  fallback,
  className,
  loading,
}: {
  src: string;
  fallback: ReactNode;
  className?: string;
  loading?: 'lazy' | 'eager';
}) {
  // `attempt` remounts the <img> (via key) so the browser asks again.
  const [state, setState] = useState<{ src: string; attempt: number; failed: boolean }>({ src, attempt: 0, failed: false });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // A different URL is a different image: forget every earlier failure.
  const current = state.src === src ? state : { src, attempt: 0, failed: false };
  if (current !== state) setState(current);

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  useEffect(() => { if (timer.current) { clearTimeout(timer.current); timer.current = null; } }, [src]);

  if (current.failed) return <>{fallback}</>;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      key={`${src}#${current.attempt}`}
      src={src}
      alt=""
      loading={loading}
      decoding="async"
      className={className}
      data-testid="asset-thumb-img"
      onError={() => {
        const failedSrc = src;
        const attempt = current.attempt;
        if (attempt >= THUMB_RETRY_DELAYS_MS.length) {
          setState({ src: failedSrc, attempt, failed: true });
          return;
        }
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => {
          timer.current = null;
          setState(prev => (prev.src === failedSrc ? { src: failedSrc, attempt: attempt + 1, failed: false } : prev));
        }, THUMB_RETRY_DELAYS_MS[attempt]);
      }}
    />
  );
}
