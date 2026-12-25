'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import dynamic from 'next/dynamic';
import { AssetLibraryModal } from './PropertiesPanel';
import { useBuilderStore } from './useBuilderStore';
import { mediaFrameGeometry, OPEN_MEDIA_PICKER_EVENT, readMediaDimensions, type MediaDimensions, type MediaKind, type MediaPickerRequest } from './media-sizing';
import { mediaSourcePatch } from './media-source';
import { mediaRecord, replaceBoardMedia } from './board-media';
import { carouselPhotos, replaceCarouselPhoto } from './carousel-photos';
import { beginDesignWork, beginZoneUpload, designStillOpen, zoneUploadTarget } from './upload-intent';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

// Its own chunk: this module sits in the builder's largest chunk, and the
// "which photo" step is only needed for a carousel with two or more photos.
const CarouselPhotoChooser = dynamic(() => import('./CarouselPhotoChooser').then((m) => ({ default: m.CarouselPhotoChooser })), { ssr: false, loading: () => null });

/**
 * Mounted by the shell so changing the selected panel cannot close a pick.
 *
 * Everything it draws is portalled to <body>. Owner-reported bug: the Image
 * Carousel's chooser was drawn inside the bottom bar, whose
 * `-translate-x-1/2` makes it the containing block of `position: fixed` — a
 * 48 px sliver below the visible screen. At body level a fixed overlay is
 * positioned against the viewport whatever its opener's ancestors do. When it
 * closes, focus goes back to the control that opened it.
 */
export function MediaInsertPicker() {
  const tPanel = useTranslations('builderPanel');
  const [request, setRequest] = useState<MediaPickerRequest | null>(null);
  const [busy, setBusy] = useState(false);
  const revision = useRef(0);
  const picking = useRef(false);
  const opener = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const lifetime = revision;
    const open = (event: Event) => {
      const detail = (event as CustomEvent<MediaPickerRequest>).detail;
      if (detail?.kind !== 'image' && detail?.kind !== 'video') return;
      revision.current++;
      picking.current = false;
      opener.current = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
      setBusy(false);
      setRequest(resolveCarouselRequest(detail));
    };
    window.addEventListener(OPEN_MEDIA_PICKER_EVENT, open);
    return () => { lifetime.current++; window.removeEventListener(OPEN_MEDIA_PICKER_EVENT, open); };
  }, []);
  const close = () => {
    revision.current++; picking.current = false; setRequest(null); setBusy(false);
    const back = opener.current;
    opener.current = null;
    // After the dialog has unmounted (its own cleanup restores focus too, but
    // not after the "which photo" step, whose button is gone by then).
    if (back) setTimeout(() => { if (back.isConnected) back.focus(); }, 0);
  };
  if (!request) return null;
  if (request.carouselPhoto === 'ask') {
    const zone = useBuilderStore.getState().zones.find(z => z.id === request.zoneId);
    return createPortal(<CarouselPhotoChooser photos={carouselPhotos(zone?.defaultConfig)}
      onChoose={(index) => setRequest({ ...request, carouselPhoto: index })} onClose={close} />, document.body);
  }
  const pick = async (url: string, known?: MediaDimensions | null) => {
    if (picking.current) return;
    picking.current = true;
    setBusy(true);
    const version = revision.current;
    // The newest choice wins (upload-intent.ts). Choosing a picture for a zone
    // is a choice of that zone's picture: it supersedes an older drop still
    // uploading, and loses to a newer one that lands while this pick's size is
    // read. A carousel photo or a board's own picture slot is not the zone's
    // picture (the zone's counter does not move for it), so it is checked
    // against that slot itself below: another picture put there meanwhile
    // wins, a change to any other slot is kept. A new picture needs only its
    // design to be open.
    const slot = typeof request.carouselPhoto === 'number' ? request.carouselPhoto : null;
    const intent = request.zoneId ? beginZoneUpload(request.zoneId, slot !== null || request.fieldKey ? 'add' : 'replace') : null;
    const design = beginDesignWork();
    const inSlot = (cfg: Record<string, unknown> | null | undefined): string => {
      if (slot !== null) return JSON.stringify(carouselPhotos(cfg)[slot] ?? null);
      if (request.fieldKey) return JSON.stringify(mediaRecord(cfg?.[request.kind === 'video' ? 'videoOverrides' : 'imageOverrides'])[request.fieldKey] ?? null);
      return '';
    };
    const slotBefore = request.zoneId ? inSlot(useBuilderStore.getState().zones.find(z => z.id === request.zoneId)?.defaultConfig) : '';
    // Known size first (the library's server-measured metadata, or the local
    // file before upload); only otherwise read the file itself.
    const dimensions = known ?? await readMediaDimensions(url, request.kind);
    if (version !== revision.current) return;
    if (!designStillOpen(design)) { close(); return; }
    const st = useBuilderStore.getState();
    if (intent) {
      const target = zoneUploadTarget(intent);
      const zone = target ? st.zones.find(z => z.id === target) : undefined;
      const slotMoved = !!zone && inSlot(zone.defaultConfig) !== slotBefore;
      if (!zone || slotMoved) {
        toast(tPanel('mediaPickNotApplied'));
        close();
        return;
      }
      if (!zone.locked) {
        if (slot !== null && zone.widgetType === 'IMAGE_CAROUSEL') {
          // The intended photo of the list the carousel plays — never assetUrl.
          const cfg = zone.defaultConfig || {};
          st.updateZone(zone.id, { defaultConfig: { ...cfg, ...replaceCarouselPhoto(cfg, slot, url) } }, true);
          close();
          return;
        }
        if (request.fieldKey) {
          replaceBoardMedia(zone.id, request.fieldKey, request.kind, url);
          close();
          return;
        }
        if (!request.replaceWidget) {
          st.updateZone(zone.id, mediaSourcePatch(zone, url, request.kind, dimensions, { width: st.meta.screenWidth, height: st.meta.screenHeight }), true);
          close();
          return;
        }
        // An explicit replacement preserves the existing layout. A first
        // file in an empty media frame gets a tight frame around its pixels.
        const cfg = zone.defaultConfig || {};
        const geometry = !cfg.assetUrl && !cfg.imageUrl && !cfg.url && dimensions
          ? mediaFrameGeometry(zone, dimensions, { width: st.meta.screenWidth, height: st.meta.screenHeight }) : {};
        st.updateZone(zone.id, { ...geometry, widgetType: request.kind === 'image' ? (zone.widgetType === 'LOGO' ? 'LOGO' : 'IMAGE') : 'VIDEO', defaultConfig: {
          ...cfg, variant: undefined, theme: undefined, assetUrl: url, imageUrl: undefined, url: undefined,
          ...(zone.widgetType === 'LOGO' ? { logoUrl: url } : {}),
          ...(dimensions ? { _mediaWidth: dimensions.width, _mediaHeight: dimensions.height } : { _mediaWidth: undefined, _mediaHeight: undefined }),
        } }, true);
      }
    } else {
      const id = st.addMediaZone(request.kind, url, dimensions, request.dropAt);
      if (!dimensions) void tightenWhenKnown(id, url, request.kind);
    }
    close();
  };
  return createPortal(<>
    <AssetLibraryModal kind={request.kind} onPick={(url, dims) => void pick(url, dims)} onClose={close} />
    {busy && <div role="status" className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[10002] rounded-lg bg-slate-900 px-4 py-2 text-sm text-white">Adding {request.kind}…</div>}
  </>, document.body);
}

/** No photo chosen: a carousel with one photo (or none) has an unambiguous
 *  target — that photo, or the first slot; with two or more, ask. */
function resolveCarouselRequest(request: MediaPickerRequest): MediaPickerRequest {
  if (request.carouselPhoto !== 'ask') return request;
  const zone = useBuilderStore.getState().zones.find(z => z.id === request.zoneId);
  return carouselPhotos(zone?.defaultConfig).length > 1 ? request : { ...request, carouselPhoto: 0 };
}

/**
 * The file's size could not be read in time (a slow 4K download, a video
 * whose index sits at the end), so the new zone landed in the generic
 * fallback box — a big empty frame around a portrait picture. Keep reading
 * for longer and, if the operator has not touched the zone meanwhile, shrink
 * the frame around the picture. Not an undo step of its own: it completes
 * the add the operator already made.
 */
export async function tightenWhenKnown(zoneId: string, url: string, kind: MediaKind, timeoutMs = 20000): Promise<boolean> {
  const start = useBuilderStore.getState().zones.find(z => z.id === zoneId);
  if (!start) return false;
  const design = beginDesignWork();
  const dimensions = await readMediaDimensions(url, kind, timeoutMs);
  if (!dimensions || !designStillOpen(design)) return false;
  const st = useBuilderStore.getState();
  const zone = st.zones.find(z => z.id === zoneId);
  if (!zone || zone.locked || (zone.defaultConfig || {}).assetUrl !== url) return false;
  if (zone.x !== start.x || zone.y !== start.y || zone.width !== start.width || zone.height !== start.height) return false;
  st.updateZone(zoneId, {
    ...mediaFrameGeometry(zone, dimensions, { width: st.meta.screenWidth, height: st.meta.screenHeight }),
    defaultConfig: { ...(zone.defaultConfig || {}), _mediaWidth: dimensions.width, _mediaHeight: dimensions.height },
  }, false);
  return true;
}
