'use client';

/**
 * Everything a submission would put on the screens, as pictures (2026-12-26).
 *
 * The review page used to list file NAMES, stop after six, and call a schedule
 * "Target: Bar right · Active: no". So a reviewer approved "leo-red.jpg"
 * without seeing it, and did not learn that the file itself still waited in
 * another queue. Here:
 *   - every item of every playlist is a picture that opens full size, none cut
 *     off by "…and 4 more";
 *   - a file nobody has approved yet is marked, because approving the
 *     submission approves it as well; one that was rejected is marked too,
 *     because a screen skips it;
 *   - a playlist with a design of its own shows the design and its files: the
 *     screens play only the design, but the approval publishes the files too;
 *   - where and when is said in words, once per time and not once per screen.
 */
import { useState } from 'react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { MonitorPlay } from 'lucide-react';
import type { SubmissionDetail, SubmissionFile, SubmissionPlaylist } from '@/hooks/use-api';
import { transformedImageUrl } from '@/lib/asset-image';
import { AssetPreviewOverlay } from '@/components/playlists/AssetPreviewOverlay';
import { PlaylistPreviewThumb } from '@/components/playlists/PlaylistPreviewThumb';
import { TemplateSlidePreview, isTemplateSlide, type SlideTemplate } from '@/components/playlists/TemplateSlideParts';
import { usePlaylistWords } from '@/components/playlists/v1/playlistWords';
import { StatusPill } from '@/components/ui/status-pill';

interface Picture {
  key: string;
  name: string;
  asset: SubmissionFile | null;
  template: SlideTemplate | null;
  seconds: number | null;
  /** Days and hours of its own inside the playlist, in words. */
  when: string | null;
}

const isWaiting = (p: Picture) => p.asset?.status === 'PENDING_APPROVAL';
/** A screen shows published files only. */
const isSkipped = (p: Picture) => !!p.asset?.status && p.asset.status !== 'PUBLISHED' && !isWaiting(p);

function fullSizeUrl(asset: SubmissionFile | null): string | null {
  if (!asset) return null;
  // The preview is for recognising a file; the original can be many megabytes.
  return asset.mimeType?.startsWith('image/') ? transformedImageUrl(asset.fileUrl, { width: 1600, quality: 75 }) : asset.fileUrl;
}

const distinct = (pictures: Picture[]) => new Set(pictures.map((p) => p.asset?.id)).size;

export function SubmissionContents({ submission, schoolId }: { submission: SubmissionDetail; schoolId: string }) {
  const t = useTranslations('reviewsPage');
  const locale = useLocale();
  const words = usePlaylistWords();
  const undecided = submission.status === 'PENDING';

  const fileName = (asset: SubmissionFile) => asset.originalName || t('fileFallback');
  const pictureOf = (item: SubmissionPlaylist['items'][number]): Picture => {
    const template: SlideTemplate | null = isTemplateSlide(item) ? item.template : null;
    return {
      key: item.id,
      name: template?.name || (item.asset ? fileName(item.asset) : t('templateFallback')),
      asset: item.asset,
      template,
      seconds: item.durationMs ? Math.round(item.durationMs / 1000) : null,
      when: item.daysOfWeek || item.timeStart || item.timeEnd
        ? words.rule({ daysOfWeek: item.daysOfWeek, timeStart: item.timeStart, timeEnd: item.timeEnd })
        : null,
    };
  };

  const inPlaylists = new Set(submission.playlists.flatMap((p) => p.items.map((i) => i.asset?.id)));
  const loose: Picture[] = submission.assets
    .filter((a) => !inPlaylists.has(a.id))
    .map((a) => ({ key: a.id, name: fileName(a), asset: a, template: null, seconds: null, when: null }));

  /** Screens that get the same rule are one line. */
  const placesOf = (playlistId: string): Array<{ when: string; where: string }> => {
    const byTime = new Map<string, string[]>();
    for (const s of submission.schedules) {
      if (s.playlistId !== playlistId) continue;
      const when = s.mode === 'append' ? `${words.rule(s)} · ${t('addedToPlaying')}` : words.rule(s);
      byTime.set(when, [...(byTime.get(when) ?? []), s.screen?.name || s.screenGroup?.name || t('unknownScreen')]);
    }
    const list = new Intl.ListFormat(locale, { type: 'conjunction' });
    return [...byTime].map(([when, names]) => ({ when, where: list.format(names) }));
  };

  if (submission.playlists.length === 0 && loose.length === 0) {
    return <p className="rounded-xl border border-slate-200 bg-white p-4 text-[13px] leading-[18px] text-slate-600">{t('nothingLeft')}</p>;
  }

  return (
    <div className="space-y-4">
      {submission.playlists.map((p) => {
        const design: Picture | null = p.template
          && { key: p.template.id, name: p.template.name || p.name, asset: null, template: p.template, seconds: null, when: null };
        // Behind a design they get no turn, so no seconds and no hours.
        const pictures = p.items.map(pictureOf).map((one) => (design ? { ...one, seconds: null, when: null } : one));
        const places = placesOf(p.id);
        const nothingToShow = undecided && submission.nothingToShowPlaylistIds?.includes(p.id);
        return (
          <section key={p.id} className="rounded-xl border border-slate-200 bg-white p-4" data-testid="review-playlist">
            <h3 className="text-sm font-bold text-slate-800 break-words">
              <Link href={`/${schoolId}/playlists/${p.id}`} className="hover:underline">{p.name}</Link>
            </h3>
            {places.length > 0 ? (
              <ul className="mt-1.5 space-y-1" aria-label={t('whereAndWhen')} data-testid="review-places">
                {places.map((line) => (
                  <li key={line.when} className="flex items-start gap-2 text-[13px] leading-[18px] text-slate-600">
                    <MonitorPlay className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
                    <span className="min-w-0 break-words">
                      <span className="font-semibold text-slate-800">{line.where}</span> · {line.when}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1.5 text-[13px] leading-[18px] text-slate-500">{t('noScreens')}</p>
            )}
            {nothingToShow && (
              <p role="alert" className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[13px] leading-[18px] text-rose-800" data-testid="review-nothing-to-show">
                {t('nothingToShow', { name: p.name })}
              </p>
            )}
            {design && <Pictures pictures={[design]} undecided={undecided} />}
            {design && pictures.length > 0 && <p className="mt-4 text-[13px] leading-[18px] text-slate-600">{t('designPlays')}</p>}
            {(!design || pictures.length > 0) && <Pictures pictures={pictures} undecided={undecided} />}
          </section>
        );
      })}

      {loose.length > 0 && (
        <section className="rounded-xl border border-slate-200 bg-white p-4" data-testid="review-files">
          <h3 className="text-sm font-bold text-slate-800">{t('filesCount', { count: loose.length })}</h3>
          <Pictures pictures={loose} undecided={undecided} />
        </section>
      )}
    </div>
  );
}

function Pictures({ pictures, undecided }: { pictures: Picture[]; undecided: boolean }) {
  const t = useTranslations('reviewsPage');
  const [openKey, setOpenKey] = useState<string | null>(null);
  const waiting = distinct(pictures.filter(isWaiting));
  const skipped = distinct(pictures.filter(isSkipped));
  const files = pictures.filter((p) => !p.template);
  const open = pictures.find((p) => p.key === openKey) ?? null;
  const at = open ? files.indexOf(open) : -1;

  if (pictures.length === 0) return <p className="mt-3 text-[13px] text-slate-500">{t('emptyPlaylist')}</p>;

  return (
    <>
      {undecided && waiting > 0 && (
        <p className="mt-3 text-[13px] leading-[18px] text-slate-600" data-testid="review-new-files">{t('newFiles', { count: waiting })}</p>
      )}
      {skipped > 0 && (
        <p className="mt-3 text-[13px] leading-[18px] text-rose-700" data-testid="review-skipped-files">{t('skippedFiles', { count: skipped })}</p>
      )}
      <ul className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
        {pictures.map((p) => (
          <li key={p.key} className="min-w-0" data-testid="review-picture">
            <button
              type="button"
              onClick={() => setOpenKey(p.key)}
              aria-label={t('openPicture', { name: p.name })}
              className="block w-full rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 focus-visible:ring-offset-1"
            >
              <PlaylistPreviewThumb
                playlist={p.template ? { name: p.name, template: p.template, items: [] } : { name: p.name, template: null, items: [{ asset: p.asset }] }}
                size="tile"
                className={isSkipped(p) ? 'opacity-50' : undefined}
              />
            </button>
            <div className="mt-1.5 flex items-center gap-1.5">
              <span className="min-w-0 truncate text-[12px] leading-[17px] text-slate-700" title={p.name}>{p.name}</span>
              {p.seconds !== null && <span className="shrink-0 text-[12px] leading-[17px] text-slate-500">{t('seconds', { seconds: p.seconds })}</span>}
            </div>
            {p.when && <p className="text-[12px] leading-[17px] text-slate-500 break-words">{p.when}</p>}
            {undecided && isWaiting(p) && <StatusPill tone="info" className="mt-1">{t('fileNew')}</StatusPill>}
            {isSkipped(p) && <StatusPill tone="danger" className="mt-1">{t('fileSkipped')}</StatusPill>}
          </li>
        ))}
      </ul>
      {open?.template && <TemplateSlidePreview template={open.template} name={open.name} onClose={() => setOpenKey(null)} />}
      {open && !open.template && (
        <AssetPreviewOverlay
          url={fullSizeUrl(open.asset)}
          mimeType={open.asset?.mimeType}
          name={open.name}
          position={files.length > 1 ? t('position', { n: at + 1, total: files.length }) : undefined}
          onClose={() => setOpenKey(null)}
          onPrev={at > 0 ? () => setOpenKey(files[at - 1].key) : undefined}
          onNext={at < files.length - 1 ? () => setOpenKey(files[at + 1].key) : undefined}
        />
      )}
    </>
  );
}
