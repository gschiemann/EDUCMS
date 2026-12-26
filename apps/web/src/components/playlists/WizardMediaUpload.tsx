'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Upload } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { CompletedAsset } from '@/lib/direct-upload';
import { uploadProblemFor, useUploadProblemText } from '@/lib/upload-accept';
import { PLAYLIST_ACCEPT, PLAYLIST_UPLOAD_KINDS } from './playlistMedia';
import { useFilePicker } from '@/hooks/use-file-picker';
import { useLibraryUploads } from '@/hooks/use-library-uploads';
import { clearUploadJobs } from '@/lib/upload-job-store';

/** The same app-owned queue as the library; leaving the wizard does not
 * cancel accepted uploads. Successful files are selected while it is open. */
export function WizardMediaUpload({ folderId, folderName, onUploaded, onBusy }: {
  folderId: string | null; folderName: string;
  onUploaded: (asset: CompletedAsset) => void; onBusy: (busy: boolean) => void;
}) {
  const tx = useTranslations('playlistsPage.upload');
  const t = useTranslations();
  const problemText = useUploadProblemText();
  const [refused, setRefused] = useState<string[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const picker = useFilePicker(input);
  const jobs = useLibraryUploads();
  const [ids, setIds] = useState<string[]>([]);
  const rows = useMemo(() => jobs.uploads.filter(item => ids.includes(item.id)), [jobs.uploads, ids]);
  const [pending, setPending] = useState<{ files: File[]; folderId: string | null; folderName: string } | null>(null);
  const reported = useRef(new Set<string>());
  const callbacks = useRef({ onUploaded, onBusy });
  callbacks.current = { onUploaded, onBusy };
  const busy = !!pending || rows.some(row => ['idle', 'uploading', 'processing'].includes(row.phase));
  useEffect(() => { callbacks.current.onBusy(busy); }, [busy]);
  useEffect(() => () => { callbacks.current.onBusy(false); }, []);
  useEffect(() => {
    for (const row of rows) if (row.asset && !reported.current.has(row.id)) {
      reported.current.add(row.id); callbacks.current.onUploaded(row.asset);
    }
  }, [rows]);

  return <div className="mb-4 rounded-xl border border-slate-200 p-3" aria-label={tx('uploadPlaylistMedia')}>
    <input ref={input} type="file" multiple accept={PLAYLIST_ACCEPT} className="hidden" aria-label={tx('choosePlaylistFiles')} onChange={event => {
      // Audio is refused here: a playlist would skip it on the screen.
      const chosen = Array.from(event.currentTarget.files ?? []);
      event.currentTarget.value = '';
      const files = chosen.filter(file => uploadProblemFor(file, { kinds: PLAYLIST_UPLOAD_KINDS })?.code !== 'wrong-kind');
      setRefused(chosen.filter(file => !files.includes(file)).map(file =>
        problemText({ code: 'wrong-kind', kinds: PLAYLIST_UPLOAD_KINDS }, file)));
      if (files.length) setPending({ files, folderId, folderName });
    }} />
    <button type="button" disabled={!!pending} onClick={() => picker.open()} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-slate-200 px-3 text-sm font-semibold disabled:opacity-50">
      <Upload className="h-4 w-4" aria-hidden /> {t('assetsLib.uploadFiles')}
    </button>
    {picker.ios && <>
      <button type="button" disabled={!!pending} onClick={() => picker.open('photos')} className="ml-2 min-h-11 px-3 text-sm font-semibold disabled:opacity-50">{t('assetsLib.photoLibrary')}</button>
      <p className="mt-2 text-xs text-slate-500">{t('assetsLib.iosVideoHint')}</p>
    </>}
    {refused.map((line, i) => <p key={i} role="alert" className="mt-2 break-words text-xs text-rose-600">{line}</p>)}
    {pending && <div className="mt-3 space-y-2">
      <p className="break-words text-xs text-slate-600">{pending.files.map(file => file.name).join(', ')} · {pending.folderName}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="min-h-11 rounded-lg bg-indigo-600 px-3 text-sm font-semibold text-white" onClick={() => {
          // Start the uploads OUTSIDE the state updater: React may call an
          // updater more than once (StrictMode always does), and every call
          // here queued the whole selection again — five files became ten
          // uploads and ten library rows (QA 2026-10-23).
          const started = jobs.start(pending.files, pending.folderId);
          setIds(current => [...current, ...started]); setPending(null);
        }}>{t('assetsLib.uploadSelected', { count: pending.files.length })}</button>
        <button type="button" className="min-h-11 px-3 text-sm font-semibold" onClick={() => setPending(null)}>{t('assetsLib.cancelUploadSelection')}</button>
      </div>
    </div>}
    {rows.length > 0 && <>
      <ul className="mt-3 space-y-2" aria-live="polite">
        {rows.map(row => <li key={row.id} className="break-words text-xs text-slate-600">
          <span className="font-semibold">{row.file.name}</span> · {row.phase === 'uploading' ? `${row.progress}%` : row.phase === 'success' ? tx('addedToPlaylist') : row.phase === 'pending-review' ? tx('addedPendingReview') : row.phase === 'processing' ? tx('checkingFile') : row.phase === 'error' ? row.error : tx('queued')}
          {row.canRetry && <button type="button" className="ml-2 min-h-11 font-semibold text-indigo-700" onClick={() => jobs.retry(row)}>{t('assetsLib.retryUpload')}</button>}
        </li>)}
      </ul>
      <button type="button" className="min-h-11 text-xs font-semibold" onClick={() => clearUploadJobs(ids)}>{t('assetsLib.clearFiles')}</button>
    </>}
  </div>;
}
