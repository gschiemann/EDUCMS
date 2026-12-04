'use client';

/**
 * /[schoolId]/settings/sports — Settings → Sports (K-12 sports launch, lane
 * B3, 2026-09-27). Its first (and today only) editor is "Student information
 * on public screens": the school's FERPA directory-information and photo-
 * release attestations, and — for a non-K-12 tenant — "our athletes include
 * minors". See StudentPrivacySettingsCard for the rules; the API
 * (apps/api/src/sports/student-privacy.*) enforces them on every public output.
 *
 * No frame `save` prop: each action saves on its own, audited, and the card
 * only ever shows what the API answered (a legal attestation is never
 * optimistically confirmed).
 */
import { useMemo } from 'react';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useLocaleSwitch } from '@/i18n/I18nProvider';
import { ShieldCheck } from 'lucide-react';
import { SettingsPageFrame } from '@/components/settings/shell/SettingsPageFrame';
import { ContextAction, ContextModule, EditorHead } from '@/components/settings/shell/primitives';
import { StudentPrivacySettingsCard } from '@/components/sports/StudentPrivacySettingsCard';
import { useTenant } from '@/hooks/use-api';
import { useTenantCopy } from '@/hooks/use-tenant-copy';

export default function SportsSettingsPage() {
  const params = useParams();
  const schoolId = String(params?.schoolId || '');
  const t = useTranslations();
  // The catalog for the chosen language loads after the first (English) render;
  // `locale` is the dependency that changes when it does.
  const { locale } = useLocaleSwitch();
  const { data: tenant } = useTenant();
  const orgName = (tenant as { name?: string } | undefined)?.name ?? '';
  // Owner decision 9b: a school reads "students"; everyone else "athletes".
  const { vertical } = useTenantCopy();
  const audience = vertical === 'K12' ? 'school' : 'venue';
  const titleKey = audience === 'school' ? 'studentPrivacy.title' : 'studentPrivacy.venue.title';
  const subtitleKey = audience === 'school' ? 'studentPrivacy.subtitle' : 'studentPrivacy.venue.subtitle';

  // Memoized: SettingsPageFrame re-registers when `context` / `searchItems`
  // change identity (an inline node would loop the shell's registration).
  const searchItems = useMemo(
    () => [
      {
        label: t(titleKey),
        anchor: 'sp-names',
        keywords: ['ferpa', 'directory information', 'names', 'photo release', 'opt-out', 'minors'],
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [locale, titleKey],
  );
  const context = useMemo(
    () => (
      <ContextModule label={t('settings.cc.integrations.railAuditLabel')}>
        <ContextAction href={`/${schoolId}/audit`}>{t('settings.cc.integrations.railAuditAction')}</ContextAction>
      </ContextModule>
    ),
    // `t` changes identity every render; the copy is static per locale.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [locale, schoolId],
  );

  return (
    <SettingsPageFrame
      section="sports"
      title={t('settings.shell.sections.sports.label')}
      description={t('settings.shell.sections.sports.description')}
      context={context}
      searchItems={searchItems}
    >
      <EditorHead icon={ShieldCheck} title={t(titleKey)} description={t(subtitleKey)} />
      <StudentPrivacySettingsCard orgName={orgName} audience={audience} />
    </SettingsPageFrame>
  );
}
