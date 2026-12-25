import { useBuilderStore } from './useBuilderStore';
import { mediaFrameGeometry, readMediaDimensions, type MediaKind, type MediaDimensions } from './media-sizing';
import type { Zone } from './types';
import { zoneMediaChanged } from './zone-media-keys';

export function mediaSourcePatch(current: Zone, url: string, kind: MediaKind, dimensions: MediaDimensions | null, canvas: MediaDimensions): Partial<Zone> {
  const cfg = current.defaultConfig || {};
  const plainFrame = !cfg.theme && (!cfg.variant || cfg.variant === 'image-basic' || cfg.variant === 'video-basic');
  const geometry = plainFrame && !cfg.assetUrl && !cfg.imageUrl && !cfg.logoUrl && !cfg.url && dimensions
    ? mediaFrameGeometry(current, dimensions, canvas) : {};
  return { ...geometry, defaultConfig: {
    ...cfg, assetUrl: url, imageUrl: undefined,
    ...(current.widgetType === 'LOGO' ? { logoUrl: url } : {}),
    ...(kind === 'video' ? { url: undefined } : {}),
    ...(dimensions ? { _mediaWidth: dimensions.width, _mediaHeight: dimensions.height } : { _mediaWidth: undefined, _mediaHeight: undefined }),
  } };
}

/**
 * Keep replacements in their layout; tighten a new empty frame on first pick.
 *
 * The picture's size is read first, which takes a moment. Answers whether the
 * picture was applied: it is not when, meanwhile, the zone went away or was
 * locked, the design was reloaded or replaced, or a different picture was
 * chosen for the zone. Any other change made to the zone in that moment is
 * kept — the picture is applied on top of the zone as it is now.
 */
export async function assignMediaSource(zoneId: string, url: string, kind: MediaKind): Promise<boolean> {
  const before = useBuilderStore.getState();
  const original = before.zones.find(z => z.id === zoneId);
  if (!original || original.locked) return false;
  const dimensions = url ? await readMediaDimensions(url, kind) : null;
  const st = useBuilderStore.getState();
  const current = st.zones.find(z => z.id === zoneId);
  if (!current || current.locked || st.templateId !== before.templateId || st.loadEpoch !== before.loadEpoch) return false;
  if (current.widgetType !== original.widgetType || zoneMediaChanged(original.defaultConfig, current.defaultConfig)) return false;
  st.updateZone(zoneId, mediaSourcePatch(current, url, kind, dimensions, { width: st.meta.screenWidth, height: st.meta.screenHeight }), true);
  return true;
}
