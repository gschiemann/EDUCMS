/**
 * brandPalette - the organisation's brand colours on the player.
 *
 * The manifest carries them as `brandPalette` when its content holds a
 * template and the organisation has colours (the API's manifest-brand.ts).
 * This is the player's pure half: which palette the templates are drawn in
 * after a manifest is applied.
 *
 *   an ALERT manifest       keeps the last one. It never carries the key, and
 *                           an alert must not repaint what returns after it.
 *   the key is there        it is the palette.
 *   no key, a template      the organisation has no colours (or the API is
 *                           older): none, the default colours, as before.
 *   no key, no template     keeps the last one: the template this content
 *                           replaces may still be on the glass while the
 *                           first file downloads.
 *
 * The same colours give back the previous object, so nothing re-renders.
 * Pure: no React, DOM or storage (a boot replays the cached manifest).
 */
import { templateBrandPalette, type TemplateBrandPalette } from '@cms/api-types';

interface ManifestLike {
  brandPalette?: unknown;
  playlists?: unknown;
}

function holdsTemplate(manifest: ManifestLike): boolean {
  if (!Array.isArray(manifest.playlists)) return false;
  return manifest.playlists.some((pl) => !!pl?.template
    || (Array.isArray(pl?.items) && pl.items.some((it: { kind?: unknown } | null) => it?.kind === 'template')));
}

export function applyManifestBrandPalette(
  previous: TemplateBrandPalette | null,
  manifest: unknown,
  isAlert: boolean,
): TemplateBrandPalette | null {
  if (isAlert || !manifest || typeof manifest !== 'object') return previous;
  const m = manifest as ManifestLike;
  const next = templateBrandPalette(m.brandPalette);
  if (!next) return holdsTemplate(m) ? null : previous;
  return JSON.stringify(next) === JSON.stringify(previous) ? previous : next;
}
