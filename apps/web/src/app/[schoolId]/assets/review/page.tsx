/**
 * /[schoolId]/assets/review — content reviewer inbox.
 *
 * Admin-only page surfacing every asset in PENDING_APPROVAL status.
 * Reviewer can Approve (promotes to PUBLISHED, notifies uploader) or
 * Reject (archives + notifies with optional reason). The list
 * auto-refreshes every 30s so new uploads appear without refresh.
 *
 * A decided file leaves the list at once and the next one stands where it was.
 * So only one decision is on its way at a time, and the second press of a
 * double click or double tap decides nothing (2026-12-26).
 */
'use client';

import { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Check, X, Clock, ShieldCheck, Loader2 } from 'lucide-react';
import { usePendingAssets, useApproveAsset, useRejectAsset } from '@/hooks/use-api';
import { RoleGate } from '@/components/RoleGate';
import { appConfirm } from '@/components/ui/app-dialog';
import { StatusPill } from '@/components/ui/status-pill';
import { Button, SettingsKitScope } from '@/components/settings/shell/kit';
import { AssetPreviewOverlay } from '@/components/playlists/AssetPreviewOverlay';
import { PlaylistPreviewThumb } from '@/components/playlists/PlaylistPreviewThumb';
import { usePlaylistWords } from '@/components/playlists/v1/playlistWords';
import { LoadFailed } from '@/components/reviews/LoadFailed';
import { isSecondPress } from '@/components/reviews/secondPress';
import { transformedImageUrl } from '@/lib/asset-image';

function fmtBytes(n: number | undefined) {
  if (!n) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export default function ReviewQueuePage() {
  const t = useTranslations();
  const words = usePlaylistWords();
  const { data: pending, isLoading, isError, isFetching, refetch } = usePendingAssets();
  const approve = useApproveAsset();
  const reject = useRejectAsset();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  const handleApprove = async (id: string) => {
    setBusyId(id);
    try {
      await approve.mutateAsync(id);
    } catch { /* the app's error toast has said so */ } finally { setBusyId(null); }
  };
  const handleReject = async (id: string, name: string) => {
    const ok = await appConfirm({
      title: t('reviewsPage.rejectConfirmTitle', { name }),
      message: t('reviewsPage.rejectConfirmMessage'),
      tone: 'warn',
      confirmLabel: t('reviewsPage.reject'),
      cancelLabel: t('reviewsPage.cancel'),
    });
    if (!ok) return;
    setBusyId(id);
    try {
      await reject.mutateAsync({ id, reason: '' });
    } catch { /* the app's error toast has said so */ } finally { setBusyId(null); }
  };

  const rows: any[] = Array.isArray(pending) ? pending : [];
  const grouped = useMemo(() => {
    const by: Record<string, any[]> = {};
    for (const a of rows) {
      const who = a.uploadedBy?.email || t('reviewsPage.unknown');
      (by[who] ||= []).push(a);
    }
    return by;
  }, [rows]);
  // The preview steps through the files in the order they are listed.
  const listed = Object.values(grouped).flat();
  const at = listed.findIndex((a) => a.id === openId);
  const open = listed[at];
  const nameOf = (a: any): string => a.originalName || a.fileUrl?.split('/').pop() || t('reviewsPage.untitled');

  return (
    <RoleGate allowedRoles={['SUPER_ADMIN', 'DISTRICT_ADMIN', 'SCHOOL_ADMIN']}>
      <div className="max-w-6xl space-y-6">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-2xl font-bold tracking-tight text-slate-800 flex items-center gap-2">
              <ShieldCheck className="w-7 h-7 text-indigo-500" /> {t('reviewsPage.reviewQueueHeading')}
            </h1>
            <p className="text-sm text-slate-500 mt-0.5">
              {t('reviewsPage.reviewQueueSubtitle')}
            </p>
          </div>
          {rows.length > 0 && (
            <StatusPill tone="warning" icon={<Clock className="w-3.5 h-3.5" aria-hidden />}>
              {t('reviewsPage.pendingCount', { count: rows.length })}
            </StatusPill>
          )}
        </div>

        {isLoading ? (
          <div className="flex items-center justify-center py-16 text-slate-400">
            <Loader2 className="w-5 h-5 animate-spin mr-2" /> {t('reviewsPage.loadingQueue')}
          </div>
        ) : rows.length === 0 && (isError || !pending) ? (
          <LoadFailed
            className="rounded-xl border border-slate-200 bg-white p-12"
            text={t('reviewsPage.listFailed')} onRetry={() => void refetch()} busy={isFetching}
          />
        ) : rows.length === 0 ? (
          <div className="bg-white rounded-xl border border-slate-200 p-12 text-center">
            <ShieldCheck className="w-12 h-12 text-emerald-500 mx-auto mb-3" />
            <h2 className="text-lg font-bold text-slate-800">{t('reviewsPage.allClear')}</h2>
            <p className="text-sm text-slate-500 mt-1">
              {t('reviewsPage.emptyQueueMessage')}
            </p>
          </div>
        ) : (
          Object.entries(grouped).map(([who, items]) => (
            <div key={who} className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-100 flex justify-between items-center gap-3">
                <div className="min-w-0 text-sm font-bold text-slate-700 break-words">{who}</div>
                <div className="shrink-0 whitespace-nowrap text-xs text-slate-500">{t('reviewsPage.assetCount', { count: items.length })}</div>
              </div>
              <ul className="divide-y divide-slate-100">
                {items.map((a: any) => (
                    <li key={a.id} className="p-4 sm:flex sm:items-start sm:gap-4" data-testid="queued-file">
                      <div className="flex min-w-0 flex-1 items-start gap-3 sm:gap-4">
                        <button
                          type="button"
                          onClick={() => setOpenId(a.id)}
                          aria-label={t('reviewsPage.openPicture', { name: nameOf(a) })}
                          className="w-28 shrink-0 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 focus-visible:ring-offset-1"
                        >
                          <PlaylistPreviewThumb playlist={{ name: nameOf(a), template: null, items: [{ asset: a }] }} size="tile" />
                        </button>
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-bold text-slate-800 line-clamp-2 break-words">{nameOf(a)}</div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-3 text-xs text-slate-500">
                            <span>{fmtBytes(a.fileSize)}</span>
                            <span>{t('reviewsPage.uploadedAt', { date: words.exact(a.createdAt) })}</span>
                            {a.folder?.name && <span>{t('reviewsPage.inFolderPrefix')} <strong>{a.folder.name}</strong></span>}
                          </div>
                        </div>
                      </div>
                      <SettingsKitScope className="mt-3 flex gap-2 sm:mt-0">
                        <Button
                          variant="danger" icon={X} className="flex-1" disabled={busyId !== null}
                          onClick={(e) => { if (!isSecondPress(e)) void handleReject(a.id, a.originalName || t('reviewsPage.thisAsset')); }}
                        >
                          {t('reviewsPage.reject')}
                        </Button>
                        <Button
                          variant="primary" icon={Check} className="flex-1" loading={busyId === a.id} disabled={busyId !== null}
                          onClick={(e) => { if (!isSecondPress(e)) void handleApprove(a.id); }}
                        >
                          {t('reviewsPage.approve')}
                        </Button>
                      </SettingsKitScope>
                    </li>
                ))}
              </ul>
            </div>
          ))
        )}
        {open && (
          <AssetPreviewOverlay
            url={open.mimeType?.startsWith('image/') ? transformedImageUrl(open.fileUrl, { width: 1600, quality: 75 }) : open.fileUrl}
            mimeType={open.mimeType}
            name={nameOf(open)}
            position={listed.length > 1 ? t('reviewsPage.position', { n: at + 1, total: listed.length }) : undefined}
            onClose={() => setOpenId(null)}
            onPrev={at > 0 ? () => setOpenId(listed[at - 1].id) : undefined}
            onNext={at < listed.length - 1 ? () => setOpenId(listed[at + 1].id) : undefined}
          />
        )}
      </div>
    </RoleGate>
  );
}
