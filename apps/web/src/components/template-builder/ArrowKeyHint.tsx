"use client";

import { useTranslations } from 'next-intl';

/**
 * "Arrow keys move it" (2026-12-11). The builder has always nudged the
 * selected widget with the arrow keys (Shift for bigger steps, Alt for
 * smaller), but the only place that said so was the keyboard-shortcuts
 * dialog. One quiet line under the selected widget's settings; hidden on
 * a phone, where there are no arrow keys.
 */
export function ArrowKeyHint() {
  const t = useTranslations('touchBuild');
  return (
    <p className="hidden md:block px-1 text-[11px] leading-snug text-slate-500" data-arrow-key-hint="true">
      {t('arrowKeyHint')}
    </p>
  );
}
