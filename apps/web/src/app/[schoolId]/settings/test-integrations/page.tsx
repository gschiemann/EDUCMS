"use client";

/**
 * /[schoolId]/settings/test-integrations — PRESERVED OLD URL (2026-10-26).
 * The staff-only integration test tool moved to the owner console
 * (/super/test-integrations, SUPER_ADMIN only).
 *
 * 2026-12-04 — this used to redirect EVERYONE there, so a customer with an old
 * bookmark dead-ended on "Owner-only area". Staff still land on the tool;
 * everyone else goes to the Settings home (which sends Editors and Viewers on
 * to My account). Presentation only: /super keeps its own guard.
 *
 * A session with no role (signed out, or a profile that never loaded) does not
 * wait here for one: once the sign-in restore has finished it goes to My
 * account, where the app's own sign-in guard takes over.
 */
import { useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Loader2 } from 'lucide-react';
import { useUIStore } from '@/store/ui-store';

export default function TestIntegrationsMovedPage() {
  const t = useTranslations('settings.common');
  const router = useRouter();
  const params = useParams<{ schoolId: string }>();
  const schoolId = params?.schoolId ?? '';
  const role = useUIStore((s) => s.user?.role as string | undefined);
  const restoring = useUIStore((s) => s.authRestoring);

  useEffect(() => {
    if (role === 'SUPER_ADMIN') router.replace('/super/test-integrations');
    else if (!schoolId) return;
    else if (role) router.replace(`/${schoolId}/settings`);
    else if (!restoring) router.replace(`/${schoolId}/account`);
  }, [role, restoring, router, schoolId]);

  return (
    <div className="min-h-[40vh] flex flex-col items-center justify-center gap-3 text-slate-400 text-sm" role="status">
      <Loader2 className="w-6 h-6 animate-spin" aria-hidden />
      <p>{t('loadingEllipsis')}</p>
    </div>
  );
}
