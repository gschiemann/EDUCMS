/**
 * The text an IMAGE zone's <img> announces to a screen reader.
 *
 * Owner-reported bug (2026-12-12, B23): the builder's "Alt text (for screen
 * readers)" field wrote `config.assetName`, and ImageWidget always rendered
 * `alt=""`, so the author's words never reached the image — not on the canvas,
 * not in Preview, not on a screen. `assetName` was the wrong home for them in
 * any case: the classic template editor stores the uploaded FILE NAME there
 * (`assetName: asset.originalName`), so the same key held two meanings.
 *
 * The canonical shape now:
 *   - `config.alt`            the author's description (a string, may be empty)
 *   - `config.altDecorative`  true = deliberately decorative: `alt=""`, kept
 *                             separate from the description and the file name
 *
 * Older templates are read too, without starting to announce file names:
 *   - `alt` present as a string → it wins, even when empty (the author cleared it)
 *   - otherwise `assetName` counts as alt text ONLY when it does not look like
 *     a file name (an image extension, or the asset URL's own last segment) —
 *     that is the builder field's text from before this fix
 *   - nothing authored → `alt=""`, exactly today's behaviour
 *
 * Pure and dependency-free: it runs on players too (Chromium 83 included).
 */

const IMAGE_FILE_EXT = /\.(jpe?g|jfif|png|gif|webp|avif|svg|bmp|ico|tiff?|heic|heif)$/i;

function lastSegment(url: unknown): string {
  if (typeof url !== 'string' || !url) return '';
  const path = url.split(/[?#]/)[0];
  const seg = path.slice(path.lastIndexOf('/') + 1);
  try { return decodeURIComponent(seg); } catch { return seg; }
}

/** True when a legacy `assetName` is a file name rather than authored text. */
export function looksLikeFileName(name: string, assetUrl?: unknown): boolean {
  const n = name.trim();
  if (!n) return true;
  if (IMAGE_FILE_EXT.test(n)) return true;
  const seg = lastSegment(assetUrl);
  return !!seg && seg.toLowerCase() === n.toLowerCase();
}

/** The authored description to show in the editor field (never a file name). */
export function authoredImageAlt(config: Record<string, unknown> | null | undefined): string {
  const c = config || {};
  if (typeof c.alt === 'string') return c.alt;
  const legacy = typeof c.assetName === 'string' ? c.assetName : '';
  if (legacy && !looksLikeFileName(legacy, c.assetUrl ?? c.imageUrl)) return legacy;
  return '';
}

/** The `alt` attribute value for the rendered <img>. "" = not announced. */
export function resolveImageAlt(config: Record<string, unknown> | null | undefined): string {
  const c = config || {};
  if (c.altDecorative === true) return '';
  return authoredImageAlt(c).trim();
}
