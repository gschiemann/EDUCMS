/**
 * The Image Carousel's fit — ONE reader and ONE fallback for every surface
 * that shows or edits it: the builder's bottom bar, the builder store (which
 * the Properties "Image fit" control reads), Preview and the player (both draw
 * through WidgetRenderer → NativeImageCarousel).
 *
 * Owner-reported bug: the bar wrote `objectFit` + `fit`, Properties wrote
 * `fitMode`, the renderer read only `fitMode` and fell back to 'contain' while
 * both controls fell back to 'cover' — three answers for one photo.
 *
 * Read order (normalise on read; nothing is migrated and no API changes):
 *  1. `fitMode` — the canonical key (Properties writes it, the renderer has
 *     always drawn it), so every board that has one looks exactly as before;
 *  2. `fit`, then `objectFit` — written by the old bottom bar and ignored by
 *     the renderer until now; a board saved by it shows the choice the bar
 *     showed;
 *  3. 'contain' — what the renderer has always drawn with no explicit fit, so
 *     such a board does not change on any screen.
 * 'stretch' is read as 'fill' (the renderer's long-standing alias). Anything
 * else is not a fit and falls through to the next key.
 *
 * Pure, no CSS: this file also ships to the Chromium 83 LED players.
 */
export type CarouselFit = 'contain' | 'cover' | 'fill';

export const CAROUSEL_DEFAULT_FIT: CarouselFit = 'contain';

function asFit(value: unknown): CarouselFit | null {
  if (value === 'contain' || value === 'cover' || value === 'fill') return value;
  if (value === 'stretch') return 'fill';
  return null;
}

export function resolveCarouselFit(config: { fitMode?: unknown; fit?: unknown; objectFit?: unknown } | null | undefined): CarouselFit {
  if (!config) return CAROUSEL_DEFAULT_FIT;
  return asFit(config.fitMode) ?? asFit(config.fit) ?? asFit(config.objectFit) ?? CAROUSEL_DEFAULT_FIT;
}

/** What an editor writes: the canonical key, and the old keys cleared so a
 *  saved board carries one answer. */
export function carouselFitPatch(fit: CarouselFit): { fitMode: CarouselFit; fit: undefined; objectFit: undefined } {
  return { fitMode: fit, fit: undefined, objectFit: undefined };
}
