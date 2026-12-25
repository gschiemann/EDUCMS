'use client';

/**
 * The 404 page's words in the operator's language. `app/not-found.tsx` is a
 * server component (it exports metadata), and the locale is resolved on the
 * client only (`i18n/config.ts`), so the text lives in this small client leaf.
 * English renders first and switches once the saved language has loaded —
 * the same as every other page.
 */
import { useTranslations } from 'next-intl';

export function NotFoundCopy({ part }: { part: 'title' | 'body' | 'back' }) {
  const t = useTranslations('notFound');
  return <>{t(part)}</>;
}
