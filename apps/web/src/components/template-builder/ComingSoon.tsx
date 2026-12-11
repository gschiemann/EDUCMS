'use client';
/**
 * "Coming soon — display only" marks for the Touch & Engage tiles that are
 * pictures only (touchEngageStatus.ts). Kept apart from TouchEngageEditors so
 * the widget picker does not pull the editors into its bundle.
 */
import React from 'react';
import { useTranslations } from 'next-intl';

/** Small badge on a palette tile for a widget that is only a picture for now. */
export function ComingSoonBadge() {
  const t = useTranslations('touchEngage');
  return (
    <span
      data-testid="coming-soon-badge"
      className="absolute top-1.5 left-1.5 z-10 rounded-full bg-amber-100 border border-amber-300 px-2 py-0.5 text-[9px] font-bold text-amber-800 shadow-sm pointer-events-none"
    >
      {t('comingSoonBadge')}
    </span>
  );
}

/** Properties notice for Photo Booth / Visitor Sign-In. */
export function ComingSoonNotice() {
  const t = useTranslations('touchEngage');
  return (
    <div data-testid="coming-soon-notice" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 space-y-1">
      <div className="text-[11px] font-bold text-amber-800">{t('comingSoonBadge')}</div>
      <p className="text-[11px] text-amber-900 leading-snug">{t('comingSoonNotice')}</p>
    </div>
  );
}
