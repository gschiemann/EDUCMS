'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslations } from 'next-intl';
import { AssetLibraryModal } from './PropertiesPanel';
import { useBuilderStore } from './useBuilderStore';
import { mediaFrameGeometry, OPEN_MEDIA_PICKER_EVENT, readMediaDimensions, type MediaDimensions, type MediaKind, type MediaPickerRequest } from './media-sizing';
import { mediaSourcePatch } from './media-source';
import { replaceBoardMedia } from './board-media';
import { carouselPhotos, replaceCarouselPhoto } from './carousel-photos';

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
    const templateId = useBuilderStore.getState().templateId;
    // Known size first (the library's server-measured metadata, or the local
    // file before upload); only otherwise read the file itself.
    const dimensions = known ?? await readMediaDimensions(url, request.kind);
    const st = useBuilderStore.getState();
    if (version !== revision.current || st.templateId !== templateId) return;
    if (request.zoneId) {
      const zone = st.zones.find(z => z.id === request.zoneId);
      if (zone && !zone.locked) {
        if (typeof request.carouselPhoto === 'number' && zone.widgetType === 'IMAGE_CAROUSEL') {
          // The intended photo of the list the carousel plays — never assetUrl.
          const cfg = zone.defaultConfig || {};
          st.updateZone(zone.id, { defaultConfig: { ...cfg, ...replaceCarouselPhoto(cfg, request.carouselPhoto, url) } }, true);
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

/** "Which photo do you want to replace?" — one numbered thumbnail per photo,
 *  in playing order. Escape or Cancel closes it without a change. */
function CarouselPhotoChooser({ photos, onChoose, onClose }: { photos: string[]; onChoose: (index: number) => void; onClose: () => void }) {
  const t = useTranslations('builderPanel.carouselReplace');
  const dialog = useRef<HTMLDivElement | null>(null);
  useEffect(() => { dialog.current?.querySelector<HTMLButtonElement>('button[data-carousel-photo]')?.focus(); }, []);
  return (
    // The backdrop is not a control: Cancel and Escape are the keyboard way out.
    <div role="presentation" className="fixed top-0 right-0 bottom-0 left-0 z-[10001] flex items-center justify-center bg-black/50 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      {/* Dialog-level Escape, like AssetLibraryModal; also keeps canvas shortcuts out. */}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
      <div ref={dialog} role="dialog" aria-modal="true" aria-labelledby="carousel-replace-title"
        onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); onClose(); } }}
        className="flex max-h-full w-full max-w-xl flex-col rounded-2xl bg-white shadow-2xl">
        <div className="border-b border-slate-200 px-5 py-4">
          <h2 id="carousel-replace-title" className="text-base font-semibold text-slate-900">{t('title')}</h2>
          <p className="mt-1 text-xs text-slate-500">{t('hint')}</p>
        </div>
        <div className="grid min-h-0 grid-cols-3 gap-3 overflow-auto p-5">
          {photos.map((src, i) => {
            const label = t('photo', { n: i + 1, total: photos.length });
            return (
              <button key={`${i}:${src}`} type="button" data-carousel-photo aria-label={label} onClick={() => onChoose(i)}
                className="group relative aspect-video overflow-hidden rounded-lg border border-slate-200 bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 hover:border-indigo-400">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={src} alt="" className="h-full w-full object-contain" />
                <span aria-hidden className="absolute left-1 top-1 rounded bg-slate-900/80 px-1.5 text-[11px] font-semibold text-white">{i + 1}</span>
              </button>
            );
          })}
        </div>
        <div className="flex justify-end border-t border-slate-200 px-5 py-3">
          <button type="button" onClick={onClose} className="h-9 rounded-md px-4 text-sm font-medium text-slate-600 hover:bg-slate-100">{t('cancel')}</button>
        </div>
      </div>
    </div>
  );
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
  const dimensions = await readMediaDimensions(url, kind, timeoutMs);
  if (!dimensions) return false;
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
