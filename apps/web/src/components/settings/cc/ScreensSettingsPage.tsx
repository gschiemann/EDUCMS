"use client";

/**
 * Settings → Organization → Screens (redesign R6, 2026-12-04; owner decisions
 * 1c and 3b).
 *
 * One place for what an admin needs when a screen is being set up:
 *   1. the player app — a full-width download button and a QR code, both to
 *      the stable VenueOS address `/download/player`;
 *   2. how to pair;
 *   3. the Screen PIN — every admin sees whether one is set; only an
 *      organization admin can change it. That split is the API's
 *      (`ScreenPinCard` mirrors its roles); this page shows, it grants nothing;
 *   4. LED poster defaults — only when the account has an LED wall;
 *   5. one note: updates are managed by VenueOS.
 *
 * There is NO update control here, and the per-screen "Automatic app updates"
 * switch is untouched (owner decision 2 is still open).
 *
 * `/settings/player` (the old "Screen updates" note) renders this same page,
 * so old links, e-mails and the search jobs keep working (decision 11a). That
 * address has always opened for Editors and Viewers too: they get the app, the
 * pairing help and the note, and none of the admin sections.
 *
 * Cost: the "has an LED wall" answer reads the screens list ONCE (no interval,
 * no refetch on focus) — it shares the cache key the Screens page fills.
 */
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Download } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { useUIStore } from '@/store/ui-store';
import { useTenantPosterStandard } from '@/hooks/use-api';
import { SettingsPageFrame } from '@/components/settings/shell/SettingsPageFrame';
import { EditorHead, EditorSection } from '@/components/settings/shell/primitives';
import { Button } from '@/components/settings/shell/kit';
import { canSeeSettings } from '@/components/settings/shell/registry';
import { ScreenPinCard } from '../ScreenPinCard';
import { LedPosterStandardCard } from '../LedPosterStandardCard';

/** Same ids as the per-screen LED canvas section (packages/api-types hardware-models). */
const LED_CANVAS_HARDWARE = ['novastar-taurus', 'goodview-ecbox3576'];

/** Does this account have an LED wall? A stored poster size or an LED controller says yes. */
export function hasLedWall(screens: unknown, customPosterStandard: boolean): boolean {
  if (customPosterStandard) return true;
  if (!Array.isArray(screens)) return false;
  return screens.some((s) => {
    const screen = s as { hardwareModel?: unknown; canvasW?: unknown; canvasH?: unknown };
    return (
      (typeof screen?.hardwareModel === 'string' && LED_CANVAS_HARDWARE.includes(screen.hardwareModel)) ||
      typeof screen?.canvasW === 'number' ||
      typeof screen?.canvasH === 'number'
    );
  });
}

const DOWNLOAD_PATH = '/download/player';

function DownloadQr({ label }: { label: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    // The QR encoder is loaded only when this page is opened.
    void import('qrcode')
      .then((QRCode) => QRCode.toDataURL(`${window.location.origin}${DOWNLOAD_PATH}`, { width: 176, margin: 1 }))
      .then((url) => { if (live) setSrc(url); })
      .catch(() => { /* no QR — the button above still works */ });
    return () => { live = false; };
  }, []);
  if (!src) return null;
  // eslint-disable-next-line @next/next/no-img-element -- a data: URL; next/image adds nothing
  return <img src={src} width={132} height={132} alt={label} className="rounded-[8px] border border-slate-200 bg-white p-1" data-testid="player-app-qr" />;
}

export function ScreensSettingsPage() {
  const t = useTranslations();
  const params = useParams<{ schoolId: string }>();
  const schoolId = params?.schoolId ?? '';
  const role = useUIStore((s) => s.user?.role as string | undefined);
  const admin = canSeeSettings(role);

  const poster = useTenantPosterStandard();
  const screens = useQuery({
    queryKey: ['screens'],
    queryFn: () => apiFetch('/screens'),
    enabled: admin,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });
  const ledWall = admin && hasLedWall(screens.data, !poster.isDefault);

  return (
    <SettingsPageFrame
      section="player"
      title={t('settings.shell.tabs.screens')}
      description={t('settings.cc.screensTab.lead')}
    >
      <EditorHead title={t('settings.shell.tabs.screens')} description={t('settings.cc.screensTab.lead')} />

      <EditorSection id="player-app" title={t('settings.cc.player.apkTitle')} description={t('settings.cc.player.apkBody')}>
        <div data-testid="screen-updates-apk">
          <Button
            variant="primary"
            href={DOWNLOAD_PATH}
            download
            icon={Download}
            className="w-full min-h-[48px] pointer-fine:md:min-h-[48px]"
            data-testid="player-app-download"
          >
            {t('settings.cc.player.apkLink')}
          </Button>
          <div className="mt-3 flex flex-wrap items-start gap-x-4 gap-y-2">
            <DownloadQr label={t('settings.cc.screensTab.qrAlt')} />
            <div className="min-w-[200px] flex-1 text-[12px] leading-[17px] text-slate-600">
              <p>{t('settings.cc.screensTab.qrCaption')}</p>
              <p className="mt-1.5">{t('settings.cc.player.apkAfter')}</p>
            </div>
          </div>
        </div>
      </EditorSection>

      <EditorSection id="pair-a-screen" title={t('settings.cc.screensTab.pairTitle')}>
        <ol className="m-0 list-decimal pl-5 text-[13px] leading-[19px] text-slate-700 space-y-1">
          <li>{t('settings.cc.screensTab.pairStep1')}</li>
          <li>{t('settings.cc.screensTab.pairStep2')}</li>
          <li>{t('settings.cc.screensTab.pairStep3')}</li>
        </ol>
        <Button href={`/${schoolId}/screens`} className="mt-3" data-testid="screens-tab-open-screens">
          {t('settings.cc.player.openScreens')}
          <ArrowRight className="w-4 h-4" aria-hidden />
        </Button>
      </EditorSection>

      {admin && <ScreenPinCard />}
      {ledWall && <LedPosterStandardCard />}

      <EditorSection id="screen-updates" title={t('settings.cc.player.managedTitle')}>
        <div data-testid="screen-updates-note">
          <p className="text-[13px] leading-[19px] text-slate-700">{t('settings.cc.screensTab.updatesBody')}</p>
          <p className="mt-1.5 text-[13px] leading-[19px] text-slate-700">{t('settings.cc.player.oneScreenNow')}</p>
        </div>
        {role === 'SUPER_ADMIN' && (
          <p className="mt-3 text-[12px] leading-[17px] text-slate-500">
            <Link href="/super/player-updates" className="font-medium underline underline-offset-2" data-testid="screen-updates-owner-link">
              {t('settings.cc.player.ownerConsoleLink')}
            </Link>
          </p>
        )}
      </EditorSection>
    </SettingsPageFrame>
  );
}
