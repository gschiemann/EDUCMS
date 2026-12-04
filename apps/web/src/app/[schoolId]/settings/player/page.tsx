"use client";

/**
 * /[schoolId]/settings/player — PRESERVED URL, now a plain note (2026-10-26).
 *
 * Owner decision 3 of the Settings simplification: "Remove the update window
 * and staged rollout from customers. Updates are managed by VenueOS." The
 * controls that lived here (organization auto-update, update window with an
 * IANA time zone, a "% cohort" canary with "soak hours") moved to the owner
 * console (`/super/player-updates`, `PlayerUpdatesPanel`); the data model is
 * unchanged. Old links and bookmarks still land here and are told — in one
 * sentence — that there is nothing to set, plus the one thing an operator CAN
 * still do: update a single screen now from its own settings in Screens.
 * (`/settings/usb` does NOT land here: it re-exports `player/offline`, which
 * sends the visitor to Playlists.)
 *
 * 2026-12-04 — the installer download was an 18 px inline text link on a page
 * no menu points at, and Settings search had no entry for it. It is now a
 * full-width button (>= 44 px) and the search job "Get the player app" opens
 * this page at `#player-app`. Still no menu entry and no update controls.
 */
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { MonitorUp, ArrowRight, Download } from 'lucide-react';
import { useUIStore } from '@/store/ui-store';
import { SettingsPageFrame } from '@/components/settings/shell/SettingsPageFrame';
import { EditorHead } from '@/components/settings/shell/primitives';

export default function ScreenUpdatesNotePage() {
  const t = useTranslations();
  const params = useParams<{ schoolId: string }>();
  const schoolId = params?.schoolId ?? '';
  const role = useUIStore((s) => s.user?.role as string | undefined);

  return (
    <SettingsPageFrame
      section="player"
      title={t('settings.shell.sections.player.label')}
      description={t('settings.shell.sections.player.description')}
    >
      <EditorHead
        icon={MonitorUp}
        title={t('settings.cc.player.managedTitle')}
        description={t('settings.cc.player.managedBody')}
      />
      <div className="rounded-[11px] border border-slate-200 bg-slate-50 px-4 py-3.5" data-testid="screen-updates-note">
        <p className="text-[13px] leading-[18px] text-slate-700">{t('settings.cc.player.oneScreenNow')}</p>
        <Link
          href={`/${schoolId}/screens`}
          className="mt-3 inline-flex items-center gap-1.5 min-h-[44px] px-3.5 rounded-[10px] text-[13px] font-medium text-[var(--brand-primary-ink)]"
          style={{ background: 'var(--brand-primary)' }}
        >
          {t('settings.cc.player.openScreens')}
          <ArrowRight className="w-4 h-4" aria-hidden />
        </Link>
      </div>
      {/* The installer download that lived on the old Player & offline page
          stays for customers: it installs, it does not update. Same branded
          address as the Connect-a-screen card's QR code (/download/player). */}
      <div id="player-app" className="mt-4 scroll-mt-20 rounded-[11px] border border-slate-200 bg-white px-4 py-3.5" data-testid="screen-updates-apk">
        <h3 className="text-[14px] font-medium text-slate-900">{t('settings.cc.player.apkTitle')}</h3>
        <p className="mt-1 text-[13px] leading-[18px] text-slate-600">{t('settings.cc.player.apkBody')}</p>
        <a
          href="/download/player"
          data-testid="player-app-download"
          className="mt-3 flex w-full items-center justify-center gap-2 min-h-[48px] px-4 rounded-[10px] text-[14px] font-medium text-[var(--brand-primary-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2"
          style={{ background: 'var(--brand-primary)' }}
        >
          <Download className="w-4 h-4" aria-hidden />
          {t('settings.cc.player.apkLink')}
        </a>
        <p className="mt-2 text-[12px] leading-[17px] text-slate-500">{t('settings.cc.player.apkAfter')}</p>
      </div>
      {role === 'SUPER_ADMIN' && (
        <p className="mt-4 text-[12px] text-slate-500">
          <Link href="/super/player-updates" className="font-medium underline underline-offset-2" data-testid="screen-updates-owner-link">
            {t('settings.cc.player.ownerConsoleLink')}
          </Link>
        </p>
      )}
    </SettingsPageFrame>
  );
}
