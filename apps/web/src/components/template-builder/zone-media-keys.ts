/**
 * The config keys that hold a zone's picture or video — the keys an
 * upload-then-apply handler writes (`media-source.ts`, the staff photo drop).
 *
 * The builder store watches exactly these to decide whether a later PICTURE
 * choice was made for a zone while a file was uploading (see `zoneIntent` in
 * useBuilderStore.ts and upload-intent.ts). Anything else about the zone —
 * fit, corner radius, rotation, position — is not a competing choice.
 *
 * A carousel's `urls` list is deliberately not here: a drop on a carousel
 * adds to the list, it does not compete with it.
 *
 * `upload-newest-choice-wins.test.tsx` fails if a drop writes a picture key
 * that is missing from this list.
 */
export const ZONE_MEDIA_KEYS = ['assetUrl', 'imageUrl', 'logoUrl', 'url', 'photoUrl'] as const;

type Config = Record<string, unknown> | null | undefined;
const held = (v: unknown) => (v == null ? '' : v);

/** True when the two configs hold a different picture/video (missing, null and '' are the same: none). */
export function zoneMediaChanged(a: Config, b: Config): boolean {
  if (a === b) return false;
  return ZONE_MEDIA_KEYS.some((k) => held(a?.[k]) !== held(b?.[k]));
}
