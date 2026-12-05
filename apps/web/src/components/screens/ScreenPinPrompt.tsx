"use client";

/**
 * ScreenPinPrompt — asks an organization admin to set a screen PIN
 * (2026-12-05). Mounted on the Screens page.
 *
 * Why here: with no PIN, a screen can be unpaired from its on-screen menu only
 * in its first 24 hours after pairing (`apps/api/src/screens/screen-pin.ts`);
 * after that only the dashboard can. A PIN lets staff unpair a screen on site
 * and keeps everyone else from taking it off the emergency alert channel. The
 * setting itself lives in Settings → Screens (`ScreenPinCard`).
 *
 * Shown only to the roles that can set the PIN, only when the API says none
 * is set; "Not now" hides it in this browser (a per-viewer convenience — the
 * Settings card still says no PIN is set). One read when the page mounts; no
 * polling.
 */

import { useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { KeyRound } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useScreenPin } from '@/hooks/use-api';
import { useUIStore } from '@/store/ui-store';

/** Mirrors the server's RequireRoles on PUT /tenants/me/screen-pin. */
const WRITE_ROLES = ['SUPER_ADMIN', 'DISTRICT_ADMIN'];
export const SCREEN_PIN_PROMPT_DISMISS_KEY = 'edu_screen_pin_prompt_dismissed';

function readDismissed(): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(SCREEN_PIN_PROMPT_DISMISS_KEY) === '1';
  } catch {
    return false;
  }
}

export function ScreenPinPrompt() {
  const t = useTranslations('screenPin');
  const params = useParams<{ schoolId: string }>();
  const slug = params?.schoolId ?? '';
  const role = useUIStore((s) => s.user?.role as string | undefined);
  const canWrite = !!role && WRITE_ROLES.includes(role);
  const status = useScreenPin(canWrite);
  const [dismissed, setDismissed] = useState(readDismissed);

  if (!canWrite || dismissed || status.data?.set !== false) return null;

  const dismiss = () => {
    setDismissed(true);
    try { window.localStorage.setItem(SCREEN_PIN_PROMPT_DISMISS_KEY, '1'); } catch { /* this visit only */ }
  };

  return (
    <div
      role="region"
      aria-label={t('promptTitle')}
      data-testid="screen-pin-prompt"
      className="w-full flex flex-col sm:flex-row sm:items-center gap-3 px-4 py-3 rounded-2xl border border-amber-200 bg-amber-50 text-amber-900"
    >
      <KeyRound className="w-5 h-5 shrink-0 text-amber-600" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-bold">{t('promptTitle')}</p>
        <p className="text-[13px] leading-[18px] text-amber-800">{t('promptBody')}</p>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <Link
          href={`/${slug}/settings/screens#screen-pin`}
          className="inline-flex items-center min-h-[40px] px-3 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-sm font-bold"
          data-testid="screen-pin-prompt-action"
        >
          {t('promptAction')}
        </Link>
        <button
          type="button"
          onClick={dismiss}
          className="inline-flex items-center min-h-[40px] px-3 rounded-xl text-sm font-medium text-amber-800 hover:bg-amber-100"
        >
          {t('promptDismiss')}
        </button>
      </div>
    </div>
  );
}
