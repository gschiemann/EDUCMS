'use client';

/**
 * One submission in full, and the decision about it (rebuilt 2026-12-26).
 *
 * What is approved is what is on this page: the approval sends back the
 * `revision` the page was given, and the server refuses when anything in the
 * submission changed since. The note stays in its field then, the new version
 * is loaded, and the box says so. An approval that would leave a screen black
 * is not offered at all; the playlist concerned says why.
 */
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { ArrowLeft, Check, Loader2, X } from 'lucide-react';
import { toast } from 'sonner';
import { useDecideSubmission, useSubmission, type DecidedSubmission, type SubmissionDetail, type SubmissionRow } from '@/hooks/use-api';
import { usePlaylistWords } from '@/components/playlists/v1/playlistWords';
import { Button, Field, SettingsKitScope, TextArea } from '@/components/settings/shell/kit';
import { StatusPill } from '@/components/ui/status-pill';
import { SubmissionContents } from './SubmissionContents';
import { submissionTitle } from './submissionTitle';

export function ReviewStatusPill({ status }: { status: SubmissionRow['status'] }) {
  const t = useTranslations('reviewsPage');
  const tone = status === 'PENDING' ? 'warning' : status === 'APPROVED' ? 'success' : 'danger';
  return <StatusPill tone={tone}>{t('statusBadge', { status })}</StatusPill>;
}

const APPROVED_WORDS = {
  LIVE: 'approvedLive',
  AT_ITS_TIMES: 'approvedAtItsTimes',
  WAITS_FOR_VIDEO: 'approvedWaits',
  FILES_ONLY: 'approvedFilesOnly',
} as const satisfies Record<NonNullable<DecidedSubmission['outcome']>, string>;

export function ReviewDetail({ id, schoolId, canDecide, onBack }: { id: string; schoolId: string; canDecide: boolean; onBack: () => void }) {
  const t = useTranslations('reviewsPage');
  const { data: submission, error, refetch, isFetching } = useSubmission(id);

  return (
    <div className="mx-auto w-full max-w-3xl">
      <button
        type="button"
        onClick={onBack}
        className="-ml-2 mb-2 inline-flex min-h-11 items-center gap-1 rounded-lg px-2 text-[13px] font-medium text-slate-600 hover:text-slate-900 md:hidden"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden /> {t('backToList')}
      </button>
      {submission ? (
        <Submission submission={submission} schoolId={schoolId} canDecide={canDecide} onDecided={onBack} />
      ) : error ? (
        <div role="alert" className="rounded-xl border border-slate-200 bg-white p-6 text-center text-[13px] leading-[18px] text-slate-600">
          <p>{t(error.status === 404 ? 'submissionGone' : 'loadFailed')}</p>
          {error.status !== 404 && (
            <Button className="mt-3" loading={isFetching} onClick={() => void refetch()}>{t('tryAgain')}</Button>
          )}
        </div>
      ) : (
        <div className="p-12 text-center text-slate-500"><Loader2 className="inline-block h-6 w-6 animate-spin" aria-hidden /></div>
      )}
    </div>
  );
}

function Submission({ submission, schoolId, canDecide, onDecided }: {
  submission: SubmissionDetail; schoolId: string; canDecide: boolean; onDecided: () => void;
}) {
  const t = useTranslations('reviewsPage');
  const words = usePlaylistWords();
  const pending = submission.status === 'PENDING';
  const person = submission.submittedBy?.email || t('unknown');
  const decider = submission.decidedBy?.email || t('unknown');

  return (
    <>
      <header className="mb-4 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-xl font-bold text-slate-800 break-words">{submissionTitle(t, submission)}</h2>
          <p className="mt-1 text-[13px] leading-[18px] text-slate-600 break-words">
            {canDecide
              ? t('sentBy', { person, date: words.exact(submission.createdAt) })
              : t('sentOn', { date: words.exact(submission.createdAt) })}
          </p>
          {!pending && (
            <p className="text-[13px] leading-[18px] text-slate-600 break-words">
              {t('decidedBy', { status: submission.status, person: decider, date: words.exact(submission.decidedAt) })}
            </p>
          )}
        </div>
        <ReviewStatusPill status={submission.status} />
      </header>

      {submission.note && <Note title={t('submitterNote')} text={submission.note} />}
      {!pending && submission.reviewerNote && <Note title={t('reviewerNote')} text={submission.reviewerNote} highlighted />}

      <SubmissionContents submission={submission} schoolId={schoolId} />

      {pending && canDecide && <Decision submission={submission} onDecided={onDecided} />}
    </>
  );
}

function Note({ title, text, highlighted = false }: { title: string; text: string; highlighted?: boolean }) {
  return (
    <div className={`mb-4 rounded-xl border p-4 ${highlighted ? 'border-amber-200 bg-amber-50' : 'border-slate-200 bg-white'}`}>
      <p className={`text-[12px] font-semibold leading-[17px] ${highlighted ? 'text-amber-800' : 'text-slate-500'}`}>{title}</p>
      <p className={`mt-0.5 whitespace-pre-line break-words text-[13px] leading-[18px] ${highlighted ? 'text-amber-900' : 'text-slate-700'}`}>{text}</p>
    </div>
  );
}

function Decision({ submission, onDecided }: { submission: SubmissionDetail; onDecided: () => void }) {
  const t = useTranslations('reviewsPage');
  const decide = useDecideSubmission();
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const busy = decide.isPending ? decide.variables?.decision : null;
  const gone = submission.playlists.length === 0 && submission.assets.length === 0;
  const blocked = gone || !!submission.nothingToShowPlaylistIds?.length;

  const send = async (decision: 'approve' | 'reject') => {
    setProblem(null);
    try {
      const decided = await decide.mutateAsync({
        id: submission.id, decision, reviewerNote: note.trim() || undefined, revision: submission.revision,
      });
      if (decision === 'approve') toast.success(t(decided.outcome ? APPROVED_WORDS[decided.outcome] : 'approvedPlain'));
      else toast(t('rejectedDone'));
      onDecided();
    } catch (e) {
      const { code, message } = e as Error & { code?: string };
      // The box is gone once the page shows the other reviewer's decision.
      if (code === 'SUBMISSION_ALREADY_DECIDED') toast(t('alreadyDecided'));
      else if (code === 'SUBMISSION_CHANGED') setProblem(t('changed'));
      else if (code === 'SUBMISSION_NOTHING_TO_SHOW') setProblem(t('nothingToShowNow'));
      else if (code === 'SCHEDULE_TARGET_BUSY') setProblem(t('screensBusy'));
      else setProblem(message || t('decideErrorMessage'));
    }
  };

  return (
    // Always clear of the bug button that floats over the window's corner: on a
    // phone the box stands after the pictures with room below it; from md up it
    // stays in view (sticky counts from inside the frame's 80px of padding).
    <SettingsKitScope
      className="mb-14 mt-4 rounded-xl border border-slate-200 bg-white p-4 md:sticky md:-bottom-4 md:mb-0 md:shadow-lg"
      data-testid="review-decision"
    >
      {problem && (
        <p role="alert" className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] leading-[18px] text-amber-900">{problem}</p>
      )}
      <div className="md:flex md:items-end md:gap-3">
        <Field className="md:flex-1" label={t('noteToSubmitter')}>
          {(control) => (
            <TextArea {...control} value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('notePlaceholder')} rows={2} className="min-h-0" />
          )}
        </Field>
        <div className="mt-3 flex gap-2 md:mt-0">
          <Button variant="danger" icon={X} className="flex-1" loading={busy === 'reject'} disabled={!!busy} onClick={() => void send('reject')}>
            {t('reject')}
          </Button>
          <Button variant="primary" icon={Check} className="flex-1" loading={busy === 'approve'} disabled={!!busy || blocked} onClick={() => void send('approve')}>
            {t(submission.schedules.length > 0 ? 'approveAndPublish' : 'approve')}
          </Button>
        </div>
      </div>
    </SettingsKitScope>
  );
}
