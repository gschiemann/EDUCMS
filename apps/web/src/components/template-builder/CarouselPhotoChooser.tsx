'use client';

import { useEffect, useRef } from 'react';
import { useTranslations } from 'next-intl';

/** "Which photo do you want to replace?" — one numbered thumbnail per photo,
 *  in playing order. Escape or Cancel closes it without a change. */
export function CarouselPhotoChooser({ photos, onChoose, onClose }: { photos: string[]; onChoose: (index: number) => void; onClose: () => void }) {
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
