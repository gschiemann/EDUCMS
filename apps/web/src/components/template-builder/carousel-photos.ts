/**
 * The Image Carousel's photo list, as the builder edits it.
 *
 * Owner-reported bug: the bottom bar's "Replace image" wrote the new file to
 * `assetUrl`, a key the carousel never reads — it plays `urls` (legacy boards:
 * `assetUrls`) — so the old photo kept playing in the editor, in Preview and on
 * screens. A replacement now edits the intended list item and nothing else:
 * the other photos, their order, their captions and the timing are kept.
 *
 * The write mirrors what the Properties photo list writes (`urls`, with
 * `assetUrls` cleared and `photos` kept in step for the v2 photo variants), so
 * the two editors produce the same saved shape.
 */
import { resolveCarouselFit } from '../widgets/carousel-fit';

type Cfg = Record<string, unknown>;
type Photo = { url?: string; caption?: string } & Record<string, unknown>;

/** The list the carousel plays — the same read as the renderer. */
export function carouselPhotos(cfg: Cfg | null | undefined): string[] {
  const list = (cfg?.urls || cfg?.assetUrls || []) as unknown;
  return Array.isArray(list) ? list.filter((u): u is string => typeof u === 'string') : [];
}

/** Replace photo `index` with `url`. An empty list, or an index past the end,
 *  appends (never a hole). Returns a defaultConfig patch. */
export function replaceCarouselPhoto(cfg: Cfg, index: number, url: string): { urls: string[]; assetUrls: undefined; photos: Photo[] } {
  const urls = carouselPhotos(cfg).slice();
  const at = Number.isInteger(index) && index >= 0 && index < urls.length ? index : urls.length;
  urls[at] = url;
  const before = Array.isArray(cfg.photos) ? (cfg.photos as Photo[]) : [];
  const photos = urls.map((u, i) => ({ ...(before[i] && typeof before[i] === 'object' ? before[i] : { caption: '' }), url: u }));
  return { urls, assetUrls: undefined, photos };
}

/**
 * Normalise a design's carousels as it opens in the builder: write the fit the
 * carousel actually draws into `fitMode`, the key Properties shows. Nothing
 * changes on a screen (the renderer reads the same value through the same
 * reader); nothing is migrated server-side — a board only carries the explicit
 * value once the operator saves it. Other zones are returned untouched.
 */
export function withCanonicalCarouselFit<Z extends { widgetType: string; defaultConfig?: Cfg | null }>(zone: Z): Z {
  if (zone.widgetType !== 'IMAGE_CAROUSEL') return zone;
  const cfg = zone.defaultConfig || {};
  const fit = resolveCarouselFit(cfg);
  if (cfg.fitMode === fit) return zone;
  return { ...zone, defaultConfig: { ...cfg, fitMode: fit } };
}
