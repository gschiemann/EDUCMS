'use client';

import { useTranslations } from 'next-intl';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { apiFetch } from '@/lib/api-client';
import { clog } from '@/lib/client-logger';
import { importUploadBatch, isZipFile, type FolderRow, type ZipImportSummary } from '@/lib/zip-import';

const NAMES_SHOWN = 6;

/**
 * Wrap `useLibraryUploads().start` so a .zip in the batch is unpacked in the
 * browser (lib/zip-import.ts) and its files — never the zip — go through the
 * same `start`. A batch with no zip passes straight through, synchronously.
 * One-shot requests only (list + create folders); nothing polls.
 */
export function useZipAwareUploads(start: (files: File[], folderId: string | null) => unknown) {
  const t = useTranslations('assetsLib.zipImport');
  const qc = useQueryClient();

  const describe = (summary: ZipImportSummary): string | undefined => {
    if (!summary.skipped.length) return undefined;
    const shown = summary.skipped.slice(0, NAMES_SHOWN).map(s => `${s.name} — ${t(`reasons.${s.reason}`)}`);
    const rest = summary.skipped.length - shown.length;
    return [...shown, ...(rest > 0 ? [t('more', { count: rest })] : [])].join('\n');
  };

  return (files: File[], folderId: string | null): void => {
    if (!files.some(f => isZipFile(f))) { start(files, folderId); return; }
    const names = files.filter(f => isZipFile(f)).map(f => f.name).join(', ');
    const id = toast.loading(t('unpacking', { name: names }));
    void importUploadBatch(files, folderId, {
      start,
      listFolders: () => apiFetch<FolderRow[]>('/assets/folders'),
      createFolder: (name, parentId) => apiFetch<FolderRow>('/assets/folders', {
        method: 'POST', body: JSON.stringify({ name, ...(parentId ? { parentId } : {}) }), _noRetry: true,
      }),
    }).then(summary => {
      if (!summary) { toast.dismiss(id); return; }
      void qc.invalidateQueries({ queryKey: ['asset-folders'] });
      const message = t('summary', { added: summary.added, skipped: summary.skipped.length });
      const opts = { id, description: describe(summary), duration: summary.skipped.length ? 12_000 : 5_000 };
      if (summary.added === 0) toast.error(message, opts);
      else if (summary.skipped.length) toast.warning(message, opts);
      else toast.success(message, opts);
    }).catch(error => {
      clog.error('upload', 'Zip import failed', { msg: (error as Error)?.message });
      toast.error(t('failed'), { id });
    });
  };
}
