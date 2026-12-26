"use client";

// Moved verbatim out of PropertiesPanel.tsx so it loads on demand (next/dynamic) instead of in the builder's main chunk.

import { assetMetaDimensions, readMediaDimensions, type MediaDimensions } from './media-sizing';
import { useOverlayLock } from '@/hooks/use-overlay-lock';
import { useAssets } from '@/hooks/use-api';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useUploadErrorText, useUploadTooLargeText } from '@/lib/use-upload-error-text';
import { isConvertedAfterUpload, libraryAccept, uploadProblemFor, useUploadProblemText } from '@/lib/upload-accept';
import { uploadFormatForType } from '@cms/api-types';
import { toast } from 'sonner';
import { uploadAssetDirect } from '@/lib/direct-upload';
import { ScreenVersionError, waitForScreenVersion } from '@/lib/screen-version';
import { X as XIcon } from 'lucide-react';
import { StockPhotoSearch } from '@/components/assets/StockPhotoSearch';
import { AiImageGenerateButton } from '@/components/ai/AiImageGenerateButton';
import { transformedImageUrl } from '@/lib/asset-image';
import { VideoThumb, resolveAssetUrl } from './properties-panel-fields';

export function AssetLibraryModal({
  kind,
  onPick,
  onClose,
  multi = false,
  onPickMulti,
}: {
  kind: 'image' | 'video';
  /** `dimensions`: the picked file's own size when it is already known (the
   *  library's server-measured `processingMeta`, or the local file read
   *  before an upload) — lets the caller frame it tightly without a fetch. */
  onPick: (url: string, dimensions?: MediaDimensions | null) => void;
  onClose: () => void;
  /** When true, library tiles become checkboxes instead of single-pick.
   *  Operator selects N, hits "Add N selected", and the parent receives
   *  the array via onPickMulti. Falls back to onPick(first) if onPickMulti
   *  is not supplied so existing single-pick callers don't break. */
  multi?: boolean;
  onPickMulti?: (urls: string[]) => void;
}) {
  const tx = useTranslations('builderMedia');
  // MOBILE BUG #215 (2026-07-01) — this modal never called useOverlayLock(),
  // so the fixed MobileTabBar (z-[60]) and TopToolbar (sticky z-20) could
  // paint over its own Upload/Cancel toolbar on a phone even though the
  // modal itself is z-[10001]. Sibling picker AssetPicker.tsx already had
  // this fix (2026-06-27); this modal — the one PropertiesPanel + AddSidebar
  // actually mount — was missed. See use-overlay-lock.ts for why a body-level
  // z-index alone isn't sufficient (transformed/blurred DashboardLayout
  // ancestors create their own stacking contexts).
  useOverlayLock();
  const { data: assets, isLoading } = useAssets();
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const [mediaSearch, setMediaSearch] = useState('');
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialogRef.current?.querySelector<HTMLButtonElement>('button[aria-label="Close"]')?.focus();
    return () => { if (previous?.isConnected) previous.focus(); };
  }, []);
  // Wave B / editor-crush B1 (2026-07-02) — "Your library" vs "Stock photos"
  // tab. Image-only; video kind never shows the tab bar so stays 'library'.
  const [libraryTab, setLibraryTab] = useState<'library' | 'stock'>('library');
  // 2026-05-09 — operator: "for the carousel, i should be able to select
  // multiple videos or images at once". In multi mode tiles toggle into
  // a Set of picked URLs; the footer button confirms the batch.
  const [picked, setPicked] = useState<Set<string>>(new Set());
  // 2026-05-04 — operator: "none of the photo or images tabs upload
  // anything" + "dont make me only pick from assets i should be able
  // to browse and upload a photo from my PC without adding it as an
  // asset". The library modal previously was list-only ("Upload
  // from Assets first"), forcing operators to leave the editor.
  // Now: an Upload button at the top fires the same presign →
  // signed-PUT → complete-upload flow the /assets page uses, then
  // invalidates the assets query AND auto-picks the new file in
  // one motion. Asset still ends up in the library (operator's ask:
  // they don't want to MANAGE it as an asset, but the system needs
  // SOME storage backing — the library being shared is the cheap
  // way to deliver "upload anywhere, available everywhere").
  const [uploading, setUploading] = useState(false);
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const tu = useTranslations('directUpload');
  const tf = useTranslations('uploadFormats');
  const tl = useTranslations('assetsLib');
  const tPanel = useTranslations('builderPanel');
  const uploadErrorText = useUploadErrorText();
  const tooLargeText = useUploadTooLargeText();
  const problemText = useUploadProblemText();
  // 2026-10-05 — a MOV / AVI / … just uploaded, waiting for its MP4 (undefined = not waiting).
  const [convertPct, setConvertPct] = useState<number | null | undefined>(undefined);
  const waitAbort = useRef<AbortController | null>(null);
  // Owner-reported bug (2026-12-13): closing this picker while a file uploads
  // is a choice not to use it — the result used to be applied to the image /
  // logo / poster / carousel after the picker was gone. It still lands in the
  // library; it is no longer applied.
  const closedRef = useRef(false);
  useEffect(() => {
    closedRef.current = false;
    return () => { closedRef.current = true; waitAbort.current?.abort(); };
  }, []);
  const filtered = (assets || []).filter((a: any) => {
    const mt = (a.mimeType || '').toLowerCase();
    const matchesKind = kind === 'image' ? mt.startsWith('image/') : mt.startsWith('video/');
    return matchesKind && (!mediaSearch.trim() || String(a.originalName || '').toLowerCase().includes(mediaSearch.trim().toLowerCase()));
  });
  // What this picker takes, from the shared upload-formats table
  // (lib/upload-accept.ts) — the same answer as the Media Library. 2026-05-13
  // dropped video/quicktime here (a .mov broke Android players); 2026-10-05 put
  // MOV, AVI, MKV, WMV, MPG, 3GP and TS back because the server converts them to
  // MP4 — and this picker WAITS for that MP4 before it hands the widget a URL
  // (below). SVG and AVIF, which this list offered and the server always
  // refused, are gone.
  const acceptAttr = libraryAccept([kind]);

  /**
   * An asset still stored as a MOV / AVI / … has not been converted yet (or
   * could not be): a widget keeps the URL it is handed BY VALUE, so picking it
   * now would put the original on every screen. Pickable once its MP4 is in.
   */
  const awaitingConversion = (a: { mimeType?: unknown } | null | undefined) =>
    uploadFormatForType(String(a?.mimeType || ''))?.handling === 'convert-after-upload';

  const handleUpload = async (file: File) => {
    setUploadError(null);
    // Fail fast on what this picker cannot take (an SVG, a file of another
    // kind, an unknown type) — the shared rule, the same words as everywhere.
    const problem = uploadProblemFor(file, { kinds: [kind] });
    if (problem) {
      setUploadError(problemText(problem, file));
      return;
    }
    const tooBig = tooLargeText(file);
    if (tooBig) {
      setUploadError(tooBig);
      return;
    }
    setUploading(true);
    setUploadPct(0);
    try {
      // 2026-09-23 — straight to storage (src/lib/direct-upload.ts): resumable
      // for large files (a 4K video survives a dropped connection), up to the
      // storage limit (500 MB today — direct-upload.ts videoUploadLimitBytes),
      // with real progress; the API never holds the bytes.
      // The picture's own size, read from the LOCAL file while it uploads
      // (no network) — so the new zone hugs it the moment it lands.
      const localUrl = typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : null;
      const localDims = localUrl
        ? readMediaDimensions(localUrl, kind).finally(() => URL.revokeObjectURL(localUrl))
        : Promise.resolve(null);
      const completed = await uploadAssetDirect(file, {
        folderId: null,
        onProgress: (p) => setUploadPct(Math.round(p.fraction * 100)),
      });

      // Refresh the list so the new asset appears. In single-pick mode
      // we auto-confirm (operator's flow: "click Upload → file dialog
      // → done, widget shows their photo"). In multi mode we just add
      // the new URL to the selected set so the operator can keep
      // picking more before hitting "Add N selected".
      await queryClient.invalidateQueries({ queryKey: ['assets'] });
      let finalUrl = completed.fileUrl;
      if (!finalUrl) throw new Error('Upload completed but server did not return a file URL.');
      if (isConvertedAfterUpload(file)) {
        // A MOV / AVI / …: the widget must keep the MP4's URL, not the
        // original's (lib/screen-version.ts) — wait for the conversion.
        setUploadPct(null);
        setConvertPct(null);
        waitAbort.current?.abort();
        const ctl = new AbortController();
        waitAbort.current = ctl;
        try {
          const ready = await waitForScreenVersion(completed.id, {
            signal: ctl.signal,
            onProgress: (pct) => setConvertPct(pct),
          });
          finalUrl = ready.fileUrl;
          await queryClient.invalidateQueries({ queryKey: ['assets'] });
        } catch (e) {
          if (e instanceof ScreenVersionError) {
            if (e.code === 'failed') setUploadError(tf('conversionFailed', { name: file.name }));
            else if (e.code === 'timeout') setUploadError(tf('conversionSlow', { name: file.name }));
            return;
          }
          throw e;
        }
      }
      if (closedRef.current) {
        toast(tPanel('mediaUploadKeptInLibrary'));
        return;
      }
      if (multi) {
        setPicked((prev) => new Set(prev).add(finalUrl));
      } else {
        const dims = assetMetaDimensions(completed) ?? await localDims;
        if (closedRef.current) {
          toast(tPanel('mediaUploadKeptInLibrary'));
          return;
        }
        onPick(finalUrl, dims);
      }
    } catch (e: any) {
      // Console too — Vercel/Sentry won't capture these errors otherwise.
      // eslint-disable-next-line no-console
      console.error('[asset-upload] failed', e);
      setUploadError(uploadErrorText(e, file));
    } finally {
      setUploading(false);
      setUploadPct(null);
      setConvertPct(undefined);
    }
  };

  const onFilePicked = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void handleUpload(file);
    }
    // Reset so picking the same file twice still fires onChange.
    e.target.value = '';
  };

  return (
    // Dialog-level handling traps descendant Tab/Escape and blocks canvas shortcuts.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <div
      // top/right/bottom/left longhand (NOT inset-0) — matches AssetPicker.tsx
      // and the apps/web/CLAUDE.md #10 convention. z-[10001] paints over the mobile
      // TopToolbar (z-20) and MobileTabBar (z-[60] — hidden via useOverlayLock
      // above anyway). Safe-area padding keeps the modal clear of the notch /
      // home indicator on short viewports.
      className="fixed top-0 right-0 bottom-0 left-0 z-[10001] flex items-center justify-center p-4"
      style={{
        paddingTop: 'max(16px, env(safe-area-inset-top, 0px))',
        paddingBottom: 'max(16px, env(safe-area-inset-bottom, 0px))',
      }}
      role="dialog"
      aria-modal="true"
      aria-label={kind === 'image' ? tx('chooseImages') : tx('chooseVideos')}
      ref={dialogRef}
      onKeyDown={e => {
        e.stopPropagation();
        if (e.key === 'Escape') { e.preventDefault(); onClose(); }
        if (e.key === 'Tab') {
          const controls = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), input:not([type="file"]), [role="tab"]')).filter(el => el.getClientRects().length > 0);
          const first = controls[0], last = controls[controls.length - 1];
          if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
          else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
        }
      }}
    >
      {/* a11y wave (2026-08-24) — jsx-a11y/click-events-have-key-events +
          no-static-element-interactions. This is a modal backdrop: a
          mouse-only "click outside to close" convenience layered on top of
          the real, fully keyboard/AT-accessible dismissal path — the
          labeled <button aria-label="Close"> a few lines below. Giving the
          backdrop role="button"+tabIndex+onKeyDown would insert an
          invisible full-viewport tab stop ahead of the actual dialog
          content, which is worse for keyboard users than leaving it
          non-interactive to assistive tech. Same pattern as
          AppDialogHost's backdrop in app-dialog.tsx. */}
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
      <div
        className="absolute top-0 right-0 bottom-0 left-0 bg-slate-900/40 backdrop-blur-sm"
        onClick={onClose}
      />
      <div className="relative bg-white rounded-2xl shadow-2xl ring-1 ring-slate-200 max-w-2xl w-full max-h-[80vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100">
          <h2 className="text-sm font-bold text-slate-800">
            {multi
              ? (kind === 'image' ? tx('pickPhotos') : tx('pickVideos'))
              : (kind === 'image' ? tx('pickAnImage') : tx('pickAVideo'))}
            {multi && picked.size > 0 && (
              <span className="ml-2 text-[11px] font-bold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded">
                {tx('selected', { size: picked.size })}
              </span>
            )}
          </h2>
          <button onClick={onClose} aria-label={tx('close')} className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100">
            <XIcon className="w-4 h-4" aria-hidden />
          </button>
        </div>

        {/* Wave B / editor-crush B1 (2026-07-02) — "Stock photos" tab next to
            "Your library". Image-only (Pexels has no video search); video
            pickers never render the tab bar so nothing changes for them.
            AiImageGenerateButton (B6b) rides the same tab bar — mounted only
            when the tenant has an image-capable AI provider configured. */}
        {kind === 'image' && (
          <div className="flex gap-1 px-4 pt-3 border-b border-slate-100" role="tablist" aria-label={tx('imageSource')}>
            <TabButton label={tx('yourLibrary')} active={libraryTab === 'library'} onClick={() => setLibraryTab('library')} />
            <TabButton label={tx('stockPhotos')} active={libraryTab === 'stock'} onClick={() => setLibraryTab('stock')} />
          </div>
        )}

        {libraryTab === 'stock' && kind === 'image' ? (
          <div className="flex-1 overflow-y-auto p-3">
            <StockPhotoSearch onPick={(url) => { onPick(url); }} />
            <div className="mt-3 pt-3 border-t border-slate-100">
              <AiImageGenerateButton onGenerated={(asset) => onPick(asset.fileUrl)} />
            </div>
          </div>
        ) : (
        <>
        {/* Upload section — operator's primary path now. Hidden file
            input + a big visible button + drag-drop helper text. */}
        <div className="px-4 py-3 border-b border-slate-100 bg-slate-50/50">
          <input
            ref={fileInputRef}
            type="file"
            accept={acceptAttr}
            onChange={onFilePicked}
            className="hidden"
            aria-label={tx(kind === 'image' ? 'uploadImageHere' : 'uploadVideoHere')}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            className="w-full py-3 rounded-lg bg-gradient-to-r from-indigo-600 to-violet-600 text-white text-sm font-bold inline-flex items-center justify-center gap-2 hover:from-indigo-700 hover:to-violet-700 disabled:opacity-60 disabled:cursor-not-allowed shadow-sm"
          >
            {uploading ? (
              <>
                <svg className="w-4 h-4 animate-spin" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="8" cy="8" r="6" strokeOpacity="0.25" /><path d="M14 8a6 6 0 0 0-6-6" /></svg>
                {convertPct !== undefined
                  ? convertPct === null
                    ? tf('converting')
                    : tf('convertingPct', { pct: convertPct })
                  : uploadPct !== null
                    ? tu('uploadingPct', { pct: uploadPct })
                    : tx('uploading')}
              </>
            ) : (
              <>📤 {tx(kind === 'image' ? 'uploadImageHere' : 'uploadVideoHere')}</>
            )}
          </button>
          {uploadError && (
            <div className="mt-2 text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded px-2 py-1.5">
              {uploadError}
            </div>
          )}
          <div className="mt-2 text-[10px] text-slate-500">
            {tx(kind === 'image' ? 'orPickImages' : 'orPickVideos')}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-3">
          <input type="search" aria-label={tx('searchAssets')} placeholder={tx('searchYourFiles')} value={mediaSearch} onChange={e => setMediaSearch(e.target.value)} className="mb-3 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus-visible:outline-indigo-500" />
          {isLoading ? (
            <div className="text-center text-xs text-slate-400 py-12">{tx('loadingAssets')}</div>
          ) : filtered.length === 0 ? (
            <div className="text-center text-xs text-slate-400 py-12">
              {mediaSearch.trim() ? tx('noFilesMatchYourSearch') : tx(kind === 'image' ? 'emptyPhotos' : 'emptyVideos')}
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-2">
              {filtered.map((a: any) => {
                const url = a.fileUrl || a.url;
                const isPicked = picked.has(url);
                const notYet = awaitingConversion(a);
                const handleClick = () => {
                  if (notYet) return;
                  if (multi) {
                    setPicked((prev) => {
                      const next = new Set(prev);
                      if (next.has(url)) next.delete(url);
                      else next.add(url);
                      return next;
                    });
                  } else {
                    onPick(url, assetMetaDimensions(a));
                  }
                };
                return (
                  <button
                    key={a.id}
                    type="button"
                    onClick={handleClick}
                    aria-label={a.originalName || url}
                    disabled={notYet || uploading}
                    title={notYet ? tl('optimizing') : undefined}
                    aria-pressed={multi ? isPicked : undefined}
                    className={`group relative aspect-square rounded-lg overflow-hidden bg-slate-100 border transition-all disabled:cursor-not-allowed disabled:opacity-60 ${isPicked ? 'border-indigo-500 ring-2 ring-indigo-400' : 'border-slate-200 hover:border-indigo-400 hover:ring-2 hover:ring-indigo-200'}`}
                  >
                    {notYet && (
                      <span className="absolute top-1 left-1 right-1 z-10 rounded bg-white/90 px-1 py-0.5 text-[9px] font-semibold text-slate-600 text-left">
                        {tl('optimizing')}
                      </span>
                    )}
                    {kind === 'image' ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      // 2026-05-30 — EGRESS FIX: asset picker grid tiles → 320px transform
                      <img src={transformedImageUrl(resolveAssetUrl(url), { width: 320, quality: 60 })} alt={a.originalName || ''} className="w-full h-full object-cover" />
                    ) : (
                      // 2026-05-30 EGRESS FIX (preload="none") + 2026-09-11 poster
                      // frame. This grid is the surface the operator called
                      // blank: with preload="none" every video tile painted an
                      // identical grey square.
                      <VideoThumb posterUrl={a.posterUrl} url={url} className="w-full h-full object-cover" />
                    )}
                    {multi && (
                      <div className={`absolute top-1.5 left-1.5 w-5 h-5 rounded-md border-2 flex items-center justify-center text-[12px] font-bold ${isPicked ? 'bg-indigo-600 border-indigo-600 text-white' : 'bg-white/80 border-white text-transparent'}`}>
                        ✓
                      </div>
                    )}
                    <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent text-white text-[9px] font-bold px-1.5 py-1 truncate">
                      {a.originalName || url}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {multi && (
          <div className="px-4 py-3 border-t border-slate-100 bg-slate-50/50 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={onClose}
              className="text-[11px] text-slate-500 hover:text-slate-700 px-3 py-1.5"
            >
              {tx('cancel')}
            </button>
            <button
              type="button"
              onClick={() => {
                if (picked.size === 0) return;
                const arr = Array.from(picked);
                if (onPickMulti) onPickMulti(arr);
                else onPick(arr[0]);
              }}
              disabled={picked.size === 0}
              className="px-4 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {tx(kind === 'image' ? 'addPhotos' : 'addVideos', { count: picked.size })}
            </button>
          </div>
        )}
        </>
        )}
      </div>
    </div>
  );
}

function TabButton({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={`px-3 py-1.5 text-[11px] font-bold rounded-t-lg border-b-2 transition-colors ${
        active
          ? 'text-indigo-600 border-indigo-600 bg-indigo-50/50'
          : 'text-slate-500 border-transparent hover:text-slate-700 hover:bg-slate-50'
      }`}
    >
      {label}
    </button>
  );
}
