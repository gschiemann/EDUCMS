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
 *     always drawn it);
 *  2. 'contain' — what the renderer has always drawn without a `fitMode`.
 *
 * The reader answers with what a screen ALREADY draws for the stored value,
 * for every value — so adopting it changes no pixel on a running screen. The
 * renderer used to hand `fitMode` to CSS `object-fit` as it was (after
 * 'stretch' → 'fill', and 'contain' for an empty value), so:
 *  - 'contain' / 'cover' / 'fill' / 'none' / 'scale-down' (any letter case —
 *    CSS keywords are case-insensitive) are drawn as themselves;
 *  - 'stretch' is 'fill' (the renderer's long-standing alias);
 *  - an empty or missing value is 'contain';
 *  - anything else is not a value CSS accepts: the browser ignored it and drew
 *    its own default, 'fill'. It reads as 'fill' — the truth — not as a
 *    tidier-looking 'contain' that would change the picture.
 *
 * The old bottom bar's `fit` / `objectFit` keys are NOT read. No renderer ever
 * drew them, so a board that carries only those keys has been showing
 * 'contain' on its screens and in the editor's canvas all along. Reading them
 * now would change the picture on screens already running, with nobody having
 * asked for it. The controls report 'contain' for such a board — the truth —
 * and the next click on Fit writes `fitMode` and clears the old keys.
 *
 * Pure, no CSS: this file also ships to the Chromium 83 LED players.
 */
export type CarouselFit = 'contain' | 'cover' | 'fill' | 'none' | 'scale-down';

export const CAROUSEL_DEFAULT_FIT: CarouselFit = 'contain';

const DRAWN_AS_ITSELF: readonly CarouselFit[] = ['contain', 'cover', 'fill', 'none', 'scale-down'];

function asFit(value: unknown): CarouselFit {
  if (!value) return CAROUSEL_DEFAULT_FIT;
  const word = String(value).trim().toLowerCase();
  if (word === 'stretch') return 'fill';
  const known = DRAWN_AS_ITSELF.find((fit) => fit === word);
  // Not an `object-fit` value: the browser has been drawing its default.
  return known ?? 'fill';
}

export function resolveCarouselFit(config: { fitMode?: unknown } | null | undefined): CarouselFit {
  if (!config) return CAROUSEL_DEFAULT_FIT;
  return asFit(config.fitMode);
}

/** What an editor writes: the canonical key, and the old keys cleared so a
 *  saved board carries one answer. */
export function carouselFitPatch(fit: CarouselFit): { fitMode: CarouselFit; fit: undefined; objectFit: undefined } {
  return { fitMode: fit, fit: undefined, objectFit: undefined };
}
