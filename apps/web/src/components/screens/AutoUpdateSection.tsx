"use client";

/**
 * AutoUpdateSection — automatic Player app updates for ONE screen
 * (2026-10-11, owner decision).
 *
 * Automatic updates are OPT-IN: off unless the organisation turns them on
 * (Settings → Player) or an admin turns them on for this screen. The screen
 * switch overrides the organisation in both directions; "Organization"
 * follows it. Even when on, the SERVER only offers an update when this screen
 * can install without Android's "Install?" prompt, and only in the off-hours
 * window — this panel shows those facts as the server sees them
 * (GET /screens/:id/auto-update), never a guess. "Push update" above is
 * unaffected: a person chose to show the prompt.
 *
 * Read on demand while the settings are open (never polled — mobile-perf
 * standard). Admin roles only can change it (`readOnly` mirrors the API's
 * @RequireRoles); every change is audited server-side.
 */
import { useTranslations } from 'next-intl';
import {
  useScreenAutoUpdate,
  useSetScreenAutoUpdate,
  type AutoUpdateMode,
  type ScreenAutoUpdateInfo,
} from '@/hooks/use-api';
import { SettingsRow } from './SettingsRows';

const REASON_KEY: Record<ScreenAutoUpdateInfo['readinessReason'], string | null> = {
  armed: null,
  'no-report': null,
  'report-predates-install': 'reasonReportPredatesInstall',
  'android-too-old': 'reasonAndroidTooOld',
  'installed-by-another-app': 'reasonInstalledByAnotherApp',
  'not-armed': 'reasonNotArmed',
};

export function AutoUpdateSection({ screenId, readOnly }: { screenId: string; readOnly?: boolean }) {
  const t = useTranslations('screens.autoUpdate');
  const q = useScreenAutoUpdate(screenId);
  const set = useSetScreenAutoUpdate();
  const info = q.data;
  const current: AutoUpdateMode = info?.override ?? 'inherit';
  const options: Array<{ v: AutoUpdateMode; label: string }> = [
    { v: 'inherit', label: t('modeInherit') },
    { v: 'on', label: t('modeOn') },
    { v: 'off', label: t('modeOff') },
  ];

  // One short line, only when it matters: someone must be at the screen.
  const needsTap = info?.readiness === 'needs-tap';

  // "Update automatically overnight" (2026-12-11): one row that says what
  // this screen does now; the Organization / On / Off choice opens under it.
  const value = !info
    ? (q.isLoading ? t('loading') : '')
    : info.enabledSource === 'org'
      ? t(info.enabled ? 'valueOrgOn' : 'valueOrgOff')
      : t(info.enabled ? 'valueOn' : 'valueOff');

  return (
    <SettingsRow
      testId="auto-update-section"
      title={t('rowTitle')}
      value={needsTap ? `${value} · ${t('needsTap')}` : value}
      tone={needsTap ? 'warn' : undefined}
    >
      <div className="px-3.5 pt-1">
      <div className="flex items-center gap-1" role="group" aria-label={t('title')}>
        {options.map((o) => (
          <button
            key={o.v}
            type="button"
            disabled={readOnly || !info || set.isPending}
            aria-pressed={o.v === current}
            aria-label={`${t('title')}: ${o.label}`}
            onClick={(e) => {
              e.stopPropagation();
              if (o.v === current) return;
              set.mutate({ screenId, mode: o.v });
            }}
            className={`flex-1 min-h-[40px] px-2 py-1.5 rounded-lg text-[11.5px] font-bold border transition-colors disabled:opacity-60 disabled:cursor-not-allowed ${
              o.v === current
                ? 'bg-indigo-600 text-white border-indigo-600'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-indigo-50 hover:border-indigo-200'
            }`}
          >
            {o.label}
          </button>
        ))}
      </div>
      <div className="mt-1.5 space-y-0.5 text-[11px] leading-snug" aria-live="polite">
        {needsTap && <p className="text-amber-700">{t('needsTap')}</p>}
        {!needsTap && info && info.enabled && !info.window && <p className="text-amber-700">{t('noTimezone')}</p>}
        {set.isPending && <p className="text-slate-400">{t('saving')}</p>}
        {set.isError && <p className="text-rose-700">{t('saveFailed')}</p>}
      </div>
      </div>
    </SettingsRow>
  );
}
