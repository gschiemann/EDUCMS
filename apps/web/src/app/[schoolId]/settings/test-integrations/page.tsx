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

  useEffect(() => {
    if (!role) return;
    if (role === 'SUPER_ADMIN') router.replace('/super/test-integrations');
    else if (schoolId) router.replace(`/${schoolId}/settings`);
  }, [role, router, schoolId]);

  return (
    <div className="min-h-[40vh] flex flex-col items-center justify-center gap-3 text-slate-400 text-sm" role="status">
      <Loader2 className="w-6 h-6 animate-spin" aria-hidden />
      <p>{t('loadingEllipsis')}</p>
    </div>
  );
}
