"use client";

/**
 * Shown on the Screens page when the operator came from "Put on a screen"
 * with no screen paired (lib/pair-return.ts). Says why they are here and
 * offers the way back; the page itself goes back on its own once a screen
 * is paired.
 */
import { ArrowLeft } from 'lucide-react';
import { useTranslations } from 'next-intl';

export function PairReturnBanner({ returnTo, canPair = true }: { returnTo: string; canPair?: boolean }) {
  const t = useTranslations('touchBuild');
  return (
    <div
      role="status"
      data-pair-return="true"
      className="w-full flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5 rounded-2xl border text-sm"
      style={{
        borderColor: 'color-mix(in srgb, var(--brand-primary, #4f46e5) 25%, transparent)',
        background: 'color-mix(in srgb, var(--brand-primary, #4f46e5) 6%, white)',
      }}
    >
      <span className="min-w-0 flex-1 text-slate-700">{canPair ? t('pairReturnBody') : t('pairReturnNoRole')}</span>
      <a href={returnTo} className="inline-flex items-center gap-1 font-bold" style={{ color: 'var(--brand-primary, #4f46e5)' }}>
        <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden />
        {canPair ? t('pairReturnBack') : t('pairReturnBackOnly')}
      </a>
    </div>
  );
}
