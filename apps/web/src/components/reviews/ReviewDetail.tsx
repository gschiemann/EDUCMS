'use client';

/**
 * One submission in full, and the decision about it (rebuilt 2026-12-26).
 *
 * What is approved is what was looked at. The version that was opened stays on
 * the page until the reviewer asks for a newer one, and the approval sends back
 * its `revision`: the server refuses when anything in the submission changed
 * since. While a newer version waits, "Show the new version" stands where the
 * approve button was. The note stays in its field through all of it. An approval
 * that would leave a screen black is not offered at all; the playlist concerned
 * says why.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ArrowLeft, Check, Loader2, RefreshCw, X } from 'lucide-react';
import { toast } from 'sonner';
import { useDecideSubmission, useSubmission, type DecidedSubmission, type SubmissionDetail, type SubmissionRow } from '@/hooks/use-api';
import { usePlaylistWords } from '@/components/playlists/v1/playlistWords';
import { Button, Field, SettingsKitScope, TextArea } from '@/components/settings/shell/kit';
import { StatusPill } from '@/components/ui/status-pill';
import { LoadFailed } from './LoadFailed';
import { SubmissionContents } from './SubmissionContents';
import { isSecondPress } from './secondPress';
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

/** What a refusal by its code says; any other one says what the server said. */
const REFUSED_WORDS = {
  SUBMISSION_CHANGED: 'changed',
  SUBMISSION_ALREADY_DECIDED: 'alreadyDecided',
  SUBMISSION_NOT_FOUND: 'submissionGone',
  SUBMISSION_NOTHING_TO_SHOW: 'nothingToShowNow',
  SCHEDULE_TARGET_BUSY: 'screensBusy',
} as const;

interface DetailProps {
  schoolId: string;
  canDecide: boolean;
  /** The submission was decided. The reviewer may be on another one by now. */
  onDecided: (id: string) => void;
  /** The status of the version on the page, null once it is closed. */
  onStatus: (status: SubmissionRow['status'] | null) => void;
}

export function ReviewDetail({ id, onBack, ...rest }: DetailProps & { id: string; onBack: () => void }) {
  const t = useTranslations('reviewsPage');
  const { data: latest, error, refetch, isFetching } = useSubmission(id);

  /** False when it could not be loaded. Another reader may take the request over: then that one counts. */
  const readAgain = async (): Promise<boolean> => {
    const now = await refetch({ cancelRefetch: false });
    return now.isFetching ? readAgain() : !now.isError;
  };

  return (
    <div className="mx-auto w-full max-w-3xl">
      <button
        type="button"
        onClick={onBack}
        className="-ml-2 mb-2 inline-flex min-h-11 items-center gap-1 rounded-lg px-2 text-[13px] font-medium text-slate-600 hover:text-slate-900 md:hidden"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden /> {t('backToList')}
      </button>
      {latest ? (
        <Submission latest={latest} missing={error?.status === 404} readAgain={readAgain} {...rest} />
      ) : error ? (
        <LoadFailed
          className="rounded-xl border border-slate-200 bg-white"
          text={t(error.status === 404 ? 'submissionGone' : 'loadFailed')}
          onRetry={error.status === 404 ? undefined : () => void refetch()}
          busy={isFetching}
        />
      ) : (
        <div className="p-12 text-center text-slate-500"><Loader2 className="inline-block h-6 w-6 animate-spin" aria-hidden /></div>
      )}
    </div>
  );
}

interface ServerSide {
  /** What the server had when it was last asked. */
  latest: SubmissionDetail;
  /** It has been taken away since. */
  missing: boolean;
  readAgain: () => Promise<boolean>;
}

function Submission({ latest, missing, readAgain, schoolId, canDecide, onDecided, onStatus }: ServerSide & DetailProps) {
  const t = useTranslations('reviewsPage');
  const words = usePlaylistWords();
  const [opened, setOpened] = useState(latest);
  // Without a decision to make (an Editor's own) the page follows by itself.
  const submission = canDecide ? opened : latest;
  const pending = submission.status === 'PENDING';
  const person = submission.submittedBy?.email || t('unknown');
  const decider = submission.decidedBy?.email || t('unknown');

  useLayoutEffect(() => {
    onStatus(submission.status);
    return () => onStatus(null);
  }, [submission.status, onStatus]);

  const title = useRef<HTMLHeadingElement>(null);
  const showLatest = () => {
    setOpened(latest);
    title.current?.focus(); // scrolls to it as well: the new version is read from its top
  };

  return (
    <>
      <header className="mb-4 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 ref={title} tabIndex={-1} className="text-xl font-bold text-slate-800 break-words focus:outline-none">{submissionTitle(t, submission)}</h2>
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

      {pending && canDecide && (
        <Decision submission={submission} latest={latest} missing={missing} readAgain={readAgain} onShowLatest={showLatest} onDecided={onDecided} />
      )}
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

/** False for half a second after the button in this place became another one: a finger on its way did not mean it. */
function useSettled(place: string): boolean {
  const [settled, setSettled] = useState(place);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(place), 500);
    return () => clearTimeout(timer);
  }, [place]);
  return settled === place;
}

/** `submission` is the version on the page: the decision is about that one. */
function Decision({ submission, latest, missing, readAgain, onShowLatest, onDecided }: ServerSide & {
  submission: SubmissionDetail; onShowLatest: () => void; onDecided: (id: string) => void;
}) {
  const t = useTranslations('reviewsPage');
  const decide = useDecideSubmission();
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  /** The server refused because it holds a newer version: how far that one is. */
  const [newer, setNewer] = useState<'loading' | 'failed' | 'here' | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  // A decision that went through counts as on its way until the page has closed.
  const busy = decide.isPending || decide.isSuccess ? decide.variables?.decision : null;
  // What arrives while it is on its way is looked at afterwards: it may be this very decision.
  const [server, setServer] = useState(latest);
  if (!busy && server !== latest) setServer(latest);
  const decided = server.status !== 'PENDING';
  const changed = decided || server.revision !== submission.revision;
  const place = missing || !(changed || newer) ? 'approve' : !changed && newer === 'failed' ? 'again' : 'show';
  const settled = useSettled(place);
  const off = !!busy || !settled;

  const gone = submission.playlists.length === 0 && submission.assets.length === 0;
  const blocked = gone || !!submission.nothingToShowPlaylistIds?.length || !submission.revision;
  const line = missing ? t('submissionGone')
    : changed ? t(decided ? 'alreadyDecided' : 'changed')
      : newer === 'failed' ? t('newVersionFailed')
        : problem ?? (submission.revision ? null : t('noRevision'));

  const fetchNewer = async () => {
    setNewer('loading');
    setNewer(await readAgain() ? 'here' : 'failed');
  };

  const send = async (decision: 'approve' | 'reject') => {
    const name = submissionTitle(t, submission);
    setProblem(null);
    try {
      const { outcome } = await decide.mutateAsync({
        id: submission.id, decision, reviewerNote: note.trim() || undefined, revision: submission.revision,
      });
      if (decision === 'approve') toast.success(t(outcome ? APPROVED_WORDS[outcome] : 'approvedPlain'), { description: name });
      else toast(t('rejectedDone'), { description: name });
      onDecided(submission.id);
    } catch (e) {
      const { code, message } = e as Error & { code?: string };
      const known = code && code in REFUSED_WORDS ? REFUSED_WORDS[code as keyof typeof REFUSED_WORDS] : null;
      const why = known ? t(known) : message || t('decideErrorMessage');
      if (!mounted.current) {
        toast.error(t(decision === 'approve' ? 'notApproved' : 'notRejected', { name }), { description: why });
        return;
      }
      setProblem(why);
      if (known === 'changed' || known === 'alreadyDecided') await fetchNewer();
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
      {line && (
        <p role="alert" className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] leading-[18px] text-amber-900">{line}</p>
      )}
      <div className="md:flex md:items-end md:gap-3">
        <Field className="md:flex-1" label={t('noteToSubmitter')}>
          {(control) => (
            <TextArea {...control} value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('notePlaceholder')} rows={2} className="min-h-0" />
          )}
        </Field>
        <div className="mt-3 flex gap-2 md:mt-0">
          <Button
            variant="danger" icon={X} className="flex-1" loading={busy === 'reject'}
            disabled={off || missing || decided || newer === 'loading'}
            onClick={(e) => { if (!isSecondPress(e)) void send('reject'); }}
          >
            {t('reject')}
          </Button>
          {/* A key each: a press that began on one of them never ends on another. */}
          {place === 'approve' && (
            <Button
              key="approve" variant="primary" icon={Check} className="flex-1" loading={busy === 'approve'}
              disabled={off || missing || blocked}
              onClick={(e) => { if (!isSecondPress(e)) void send('approve'); }}
            >
              {t(submission.schedules.length > 0 ? 'approveAndPublish' : 'approve')}
            </Button>
          )}
          {place === 'show' && (
            <Button
              key="show" variant="primary" icon={RefreshCw} className="flex-1" loading={!changed && newer === 'loading'} disabled={off}
              onClick={() => { setProblem(null); setNewer(null); onShowLatest(); }}
            >
              {t('showNewVersion')}
            </Button>
          )}
          {place === 'again' && (
            <Button key="again" icon={RefreshCw} className="flex-1" disabled={off} onClick={() => void fetchNewer()}>
              {t('tryAgain')}
            </Button>
          )}
        </div>
      </div>
    </SettingsKitScope>
  );
}
