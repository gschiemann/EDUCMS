'use client';

import { useTranslations } from 'next-intl';
import { Button } from '@/components/settings/shell/kit';
import { cn } from '@/lib/utils';

/** What could not be loaded says so and can be asked for again; it is never shown as empty. */
export function LoadFailed({ text, onRetry, busy, className }: {
  text: string; onRetry?: () => void; busy?: boolean; className?: string;
}) {
  const t = useTranslations('reviewsPage');
  return (
    <div role="alert" className={cn('p-6 text-center text-[13px] leading-[18px] text-slate-600', className)}>
      <p>{text}</p>
      {onRetry && <Button className="mt-3" loading={busy} onClick={onRetry}>{t('tryAgain')}</Button>}
    </div>
  );
}
