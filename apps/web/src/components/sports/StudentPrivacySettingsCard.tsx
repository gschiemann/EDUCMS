'use client';

/**
 * Settings → Sports → "Student information on public screens" (K-12 sports
 * launch, lane B3, 2026-09-27). Greg: "follow the laws, dont show any kids
 * without some legal approval from someone".
 *
 * Where a school records its decision. Two statements, each confirmed
 * separately by a school or district administrator (the API refuses anyone
 * else, an API key, and a stale wording):
 *   names  — the annual FERPA notice designates athletes' names and sports
 *            participation as directory information, opt-outs are recorded;
 *   photos — a signed release is on file for every student marked so.
 * Each shows where the current answer comes from (this location, or the
 * district, who and when), and offers exactly the actions that make sense:
 * confirm, withdraw, hide here (stricter than the district), stop hiding.
 * A non-K-12 tenant instead gets one switch: "Our athletes include minors".
 *
 * Plain language, not legal advice, and it says so. The server is the
 * authority: this card only ever reflects what the API answered.
 */
import { useState } from 'react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import type {
  StudentPrivacyAction,
  StudentPrivacyCategory,
  StudentPrivacyCategoryView,
  StudentPrivacySettings,
} from '@cms/api-types';
import { EditorSection, EditorSkeleton, StatusPill } from '@/components/settings/shell/primitives';
import { Button } from '@/components/settings/shell/kit';
import { useSetServesMinors, useSetStudentPrivacy, useStudentPrivacy } from '@/hooks/use-student-privacy';

/** A refusal in the operator's language: the API's codes, never its English text. */
function errorText(e: unknown, t: (key: string) => string): string {
  const code = (e as { code?: unknown } | null)?.code;
  if (code === 'STUDENT_PRIVACY_ADMIN_ONLY') return t('readOnly');
  if (code === 'STUDENT_PRIVACY_WORDING_CHANGED') return t('needsReconfirm');
  return t('error');
}

/**
 * Who is reading (owner decision 9b, 2026-12-04). A school reads "students"
 * and is pointed at its FERPA notice; every other customer type reads
 * "athletes", is pointed at its own privacy policy, and gets no FERPA link.
 *
 * NOT reworded: the two statements an administrator confirms. The API stores
 * which wording was confirmed (`attestation.version`), so they change only
 * together with the API, by whoever owns the compliance text. A venue is told
 * so next to the statement instead.
 */
export type PrivacyAudience = 'school' | 'venue';

const VENUE_KEYS = new Set([
  'howItWorks', 'notLegalAdvice', 'names.heading', 'photos.heading', 'photos.shown', 'perStudent.heading', 'perStudent.help',
]);

function useAudienceCopy(audience: PrivacyAudience) {
  const t = useTranslations('studentPrivacy');
  return (key: string) => (audience === 'venue' && VENUE_KEYS.has(key) ? t(`venue.${key}`) : t(key));
}

export function StudentPrivacySettingsCard({ orgName, audience = 'school' }: { orgName: string; audience?: PrivacyAudience }) {
  const t = useTranslations('studentPrivacy');
  const ta = useAudienceCopy(audience);
  const { data, isLoading, isError } = useStudentPrivacy();
  const setMinors = useSetServesMinors();

  if (isLoading) return <EditorSkeleton groups={2} />;
  if (isError || !data) {
    return (
      <p role="alert" className="text-[13px] text-red-700">
        {t('error')}
      </p>
    );
  }

  return (
    <div data-testid="student-privacy-settings">
      <p className="mb-2 text-[13px] leading-[19px] text-slate-700">{ta('howItWorks')}</p>
      <p className="mb-5 text-[12px] leading-[17px] text-slate-500">
        {ta('notLegalAdvice')}
        {audience === 'school' && (
          <>
            {' '}
            <Link href="/ferpa" className="underline text-indigo-600">
              {t('ferpaLink')}
            </Link>
          </>
        )}
      </p>

      {data.appliesBecause !== 'k12' && (
        <EditorSection id="sp-minors" title={t('servesMinors.label')} description={t('servesMinors.help')}>
          <label className="inline-flex min-h-[44px] items-center gap-2 text-[13px] text-slate-700">
            <input
              type="checkbox"
              className="h-4 w-4"
              checked={data.servesMinors === true}
              disabled={!data.canChange || setMinors.isPending}
              onChange={(e) => setMinors.mutate(e.target.checked)}
            />
            {t('servesMinors.label')}
          </label>
          {setMinors.isError && (
            <p role="alert" className="mt-2 text-[12px] text-red-700">
              {errorText(setMinors.error, t)}
            </p>
          )}
        </EditorSection>
      )}

      {data.applies && (
        <>
          <CategorySection category="names" data={data} orgName={orgName} audience={audience} />
          <CategorySection category="photos" data={data} orgName={orgName} audience={audience} />
          <EditorSection id="sp-students" title={ta('perStudent.heading')}>
            <p className="text-[12px] leading-[17px] text-slate-600">{ta('perStudent.help')}</p>
          </EditorSection>
        </>
      )}

      {!data.canChange && (
        <p className="mt-3 text-[12px] leading-[17px] text-slate-500">{t('readOnly')}</p>
      )}
    </div>
  );
}

function CategorySection({
  category,
  data,
  orgName,
  audience,
}: {
  category: StudentPrivacyCategory;
  data: StudentPrivacySettings;
  orgName: string;
  audience: PrivacyAudience;
}) {
  const t = useTranslations('studentPrivacy');
  const ta = useAudienceCopy(audience);
  const locale = useLocale();
  const set = useSetStudentPrivacy();
  const [checked, setChecked] = useState(false);
  const view: StudentPrivacyCategoryView = data[category];
  const src = view.source;

  const when = (iso: string | null) =>
    iso ? new Date(iso).toLocaleDateString(locale, { year: 'numeric', month: 'short', day: 'numeric' }) : '';
  const who = src?.setBy?.name || src?.setBy?.email || t('someone');
  let sourceLine: string;
  if (!src) sourceLine = t('source.none');
  else if (src.state === 'ALLOW')
    sourceLine =
      src.level === 'self'
        ? t('source.self', { who, date: when(src.setAt) })
        : t('source.parent', { org: src.tenantName ?? '', who, date: when(src.setAt) });
  else
    sourceLine =
      src.level === 'self'
        ? t('source.selfHidden', { who, date: when(src.setAt) })
        : t('source.parentHidden', { org: src.tenantName ?? '' });

  const hiddenByParent = src?.state === 'HIDE' && src.level === 'parent';
  const canConfirm = data.canChange && !view.allowed && view.own !== 'HIDE' && !hiddenByParent;
  const act = (action: StudentPrivacyAction) =>
    set.mutate(
      { category, action, version: action === 'confirm' ? data.attestation.version : undefined },
      { onSuccess: () => setChecked(false) },
    );

  return (
    <EditorSection
      id={`sp-${category}`}
      title={ta(`${category}.heading`)}
      // One word in the pill; the sentence that says what it means is the
      // section's description.
      description={view.allowed ? ta(`${category}.shown`) : ta(`${category}.hidden`)}
      action={
        <StatusPill
          kind={view.allowed ? 'ready' : 'attention'}
          label={view.allowed ? t('pill.shown') : t('pill.hidden')}
        />
      }
    >
      <p className="text-[12px] leading-[17px] text-slate-600" data-testid={`sp-${category}-source`}>
        {sourceLine}
      </p>
      {view.needsReconfirm && (
        <p className="mt-2 text-[12px] leading-[17px] text-amber-800">{t('needsReconfirm')}</p>
      )}

      {canConfirm && (
        <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
          <p className="text-[12px] font-medium text-slate-600">
            {t('statementLabel')}
          </p>
          <p className="mt-1.5 text-[13px] leading-[19px] text-slate-800">{t(`statement.${category}`)}</p>
          {audience === 'venue' && category === 'names' && (
            <p className="mt-1.5 text-[12px] leading-[17px] text-slate-600" data-testid="sp-statement-note">{t('venue.statementNote')}</p>
          )}
          <label className="mt-3 flex min-h-[44px] items-center gap-2 text-[13px] text-slate-700">
            <input
              type="checkbox"
              className="h-4 w-4 shrink-0"
              checked={checked}
              onChange={(e) => setChecked(e.target.checked)}
            />
            <span>{t('confirmCheck', { org: orgName })}</span>
          </label>
          <Button
            variant="primary"
            className="mt-3"
            disabled={!checked || set.isPending}
            loading={set.isPending}
            onClick={() => act('confirm')}
          >
            {t('confirm')}
          </Button>
        </div>
      )}

      {data.canChange && (
        <div className="mt-3 flex flex-wrap gap-2">
          {view.own === 'ALLOW' && (
            <SmallButton onClick={() => act('revoke')} disabled={set.isPending}>
              {t('revoke')}
            </SmallButton>
          )}
          {view.allowed && view.own !== 'ALLOW' && (
            <SmallButton onClick={() => act('hide')} disabled={set.isPending}>
              {t('hide')}
            </SmallButton>
          )}
          {view.own === 'HIDE' && (
            <SmallButton onClick={() => act('unhide')} disabled={set.isPending}>
              {t('unhide')}
            </SmallButton>
          )}
        </div>
      )}
      {set.isError && (
        <p role="alert" className="mt-2 text-[12px] text-red-700">
          {errorText(set.error, t)}
        </p>
      )}
    </EditorSection>
  );
}

function SmallButton({
  children,
  onClick,
  disabled,
}: {
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <Button onClick={onClick} disabled={disabled}>
      {children}
    </Button>
  );
}
