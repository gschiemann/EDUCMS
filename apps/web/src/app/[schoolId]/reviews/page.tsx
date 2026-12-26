"use client";

/**
 * Reviews — what contributors sent for review (Sprint 1.5).
 *
 * A list on the left, the chosen submission on the right; on a phone one at a
 * time. Reviewers see one status at a time and decide; an Editor sees their own
 * submissions, all of them, read-only (2026-12-26: "My submissions" in the
 * phone menu and every notification about a decision led to a page that turned
 * them away).
 *
 * The chosen submission is in the address (`?id=`), so a notification opens
 * exactly the one it is about, whatever its status, and Back on a phone returns
 * to the list.
 *
 * a11y wave (2026-08-24): muted text here is `text-slate-500` or darker;
 * `text-slate-400` on white is 2.63:1.
 */

import { use, useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ArrowRight, Inbox, Loader2 } from 'lucide-react';
import { Segmented } from '@/components/ui/segmented';
import { LoadFailed } from '@/components/reviews/LoadFailed';
import { ReviewDetail, ReviewStatusPill } from '@/components/reviews/ReviewDetail';
import { submissionTitle } from '@/components/reviews/submissionTitle';
import { usePlaylistWords } from '@/components/playlists/v1/playlistWords';
import { usePendingAssets, useSubmissions, type SubmissionRow } from '@/hooks/use-api';
import { useUIStore } from '@/store/ui-store';

const REVIEWERS = ['SUPER_ADMIN', 'DISTRICT_ADMIN', 'SCHOOL_ADMIN'];

/** Put the chosen submission in the address without asking the server for the page again. */
function choose(id: string | null) {
  const params = new URLSearchParams(window.location.search);
  if (id) params.set('id', id);
  else params.delete('id');
  const qs = params.toString();
  const url = window.location.pathname + (qs ? `?${qs}` : '');
  if (id) window.history.pushState(null, '', url);
  else window.history.replaceState(null, '', url);
}

/** Close this submission. A decision may end when another one is open already; that one stays. */
function close(id: string) {
  if (new URLSearchParams(window.location.search).get('id') === id) choose(null);
}

export default function ReviewsPage({ params }: { params: Promise<{ schoolId: string }> }) {
  const t = useTranslations('reviewsPage');
  const { schoolId } = use(params);
  const role = useUIStore((s) => s.user?.role);

  if (!role) return <div className="p-12 text-center text-slate-500"><Loader2 className="inline-block h-5 w-5 animate-spin" aria-hidden /></div>;
  if (!REVIEWERS.includes(role) && role !== 'CONTRIBUTOR') {
    return (
      <div className="p-12 text-center">
        <p className="text-slate-500 text-sm">{t('reviewerAccessOnly')}</p>
        <Link href={`/${schoolId}/dashboard`} className="text-indigo-600 text-sm hover:underline mt-2 inline-block">{t('backToDashboard')}</Link>
      </div>
    );
  }
  return <Reviews schoolId={schoolId} reviewer={role !== 'CONTRIBUTOR'} />;
}

function Reviews({ schoolId, reviewer }: { schoolId: string; reviewer: boolean }) {
  const t = useTranslations('reviewsPage');
  const tNav = useTranslations('nav');
  const selectedId = useSearchParams().get('id');
  const [chosenTab, setChosenTab] = useState<SubmissionRow['status']>('PENDING');
  // A notification may lead to a decided submission: the list shows the tab it is in.
  const [openStatus, setOpenStatus] = useState<SubmissionRow['status'] | null>(null);
  const tab = openStatus ?? chosenTab;
  const list = useSubmissions(reviewer ? { status: tab } : { mine: true });
  const submissions = Array.isArray(list.data) ? list.data : [];
  // Only counted here; the shell keeps them fresh for its badge.
  const { data: waitingFiles } = usePendingAssets(reviewer, { poll: false });
  const waiting = Array.isArray(waitingFiles) ? waitingFiles.length : 0;

  // The frame's own scroll area is the page's: a submission opens at its top,
  // and the list is afterwards where it was left (on a phone one replaces the other).
  const listAt = useRef(0);
  useLayoutEffect(() => {
    const frame = document.getElementById('main-content');
    if (frame) frame.scrollTop = selectedId ? 0 : listAt.current;
  }, [selectedId]);
  const pick = (id: string) => {
    if (!selectedId) listAt.current = document.getElementById('main-content')?.scrollTop ?? 0;
    choose(id);
  };

  return (
    <div className="md:flex md:items-start md:gap-6">
      {/* The list. Full width on a phone until one is chosen; beside the submission from md up. */}
      <div className={`${selectedId ? 'hidden md:block' : ''} overflow-hidden rounded-xl border border-slate-200 bg-white md:sticky md:top-0 md:max-h-[calc(100dvh-10rem)] md:w-[300px] md:shrink-0 md:overflow-y-auto lg:w-[320px]`}>
        <div className="p-4 border-b border-slate-200">
          <h1 className="text-lg font-bold text-slate-800 flex items-center gap-2">
            <Inbox className="w-5 h-5 text-indigo-500" aria-hidden />
            {reviewer ? t('reviewsHeading') : tNav('mySubmissions')}
          </h1>
          <p className="text-xs text-slate-500 mt-1">{t(reviewer ? 'reviewsSubtitle' : 'mineSubtitle')}</p>
          {reviewer && (
            <div className="mt-3">
              <Segmented
                value={tab}
                onChange={(s) => { setChosenTab(s); choose(null); }}
                ariaLabel={t('reviewsHeading')}
                options={[
                  { value: 'PENDING', label: t('tabLabel', { status: 'PENDING' }) },
                  { value: 'APPROVED', label: t('tabLabel', { status: 'APPROVED' }) },
                  { value: 'REJECTED', label: t('tabLabel', { status: 'REJECTED' }) },
                ] as const}
              />
            </div>
          )}
        </div>
        {/* Files sent up without a playlist are decided one by one on their own
            page. The badge counts them too, and nothing here led to them. */}
        {reviewer && waiting > 0 && (
          <Link
            href={`/${schoolId}/assets/review`}
            data-testid="reviews-waiting-files"
            className="flex min-h-11 items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2 text-[13px] leading-[18px] font-medium text-slate-700 hover:bg-slate-100"
          >
            {t('filesWaiting', { count: waiting })}
            <ArrowRight className="h-4 w-4 shrink-0 text-slate-500" aria-hidden />
          </Link>
        )}
        {submissions.length > 0 ? submissions.map((s) => (
          <Row key={s.id} submission={s} reviewer={reviewer} selected={selectedId === s.id} onPick={pick} />
        )) : list.isLoading ? (
          <div className="p-6 text-center text-xs text-slate-500"><Loader2 className="w-4 h-4 animate-spin inline-block" aria-hidden /></div>
        ) : list.isError || !list.data ? (
          <LoadFailed text={t('listFailed')} onRetry={() => void list.refetch()} busy={list.isFetching} />
        ) : (
          <div className="p-6 text-center text-[13px] leading-[18px] text-slate-500">
            {reviewer ? t('emptyStateList', { status: tab }) : t('mineEmpty')}
          </div>
        )}
      </div>

      {/* The chosen one. */}
      <div className={`${selectedId ? '' : 'hidden md:block'} min-w-0 flex-1`}>
        {selectedId ? (
          <ReviewDetail
            key={selectedId} id={selectedId} schoolId={schoolId} canDecide={reviewer}
            onBack={() => choose(null)} onDecided={close} onStatus={setOpenStatus}
          />
        ) : submissions.length > 0 && (
          <p className="rounded-xl border border-dashed border-slate-300 px-6 py-16 text-center text-sm text-slate-500">
            {t(reviewer ? 'selectSubmission' : 'mineSelect')}
          </p>
        )}
      </div>
    </div>
  );
}

function Row({ submission, reviewer, selected, onPick }: { submission: SubmissionRow; reviewer: boolean; selected: boolean; onPick: (id: string) => void }) {
  const t = useTranslations('reviewsPage');
  const words = usePlaylistWords();
  const when = words.ago(submission.createdAt);
  // Once it is decided, the reviewer's words are what the submitter looks for.
  const note = (!reviewer && submission.reviewerNote) || submission.note;
  return (
    <button
      type="button"
      onClick={() => onPick(submission.id)}
      aria-current={selected || undefined}
      data-testid="review-row"
      className={`w-full border-b border-slate-100 border-l-2 p-3 text-left transition-colors last:border-b-0 ${
        selected ? 'border-l-indigo-500 bg-indigo-50' : 'border-l-transparent hover:bg-slate-50'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[13px] font-semibold leading-[18px] text-slate-800 line-clamp-2 break-words">{submissionTitle(t, submission)}</div>
          <div className="mt-0.5 flex text-xs text-slate-500">
            {reviewer && <span className="truncate">{submission.submittedBy?.email || t('unknown')}</span>}
            <span className="shrink-0 whitespace-pre" title={words.exact(submission.createdAt)}>{reviewer ? ` · ${when}` : when}</span>
          </div>
          {note && <div className="mt-1 text-xs text-slate-600 line-clamp-2 break-words">{note}</div>}
        </div>
        <ReviewStatusPill status={submission.status} />
      </div>
    </button>
  );
}
