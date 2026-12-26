'use client';

/**
 * The owner console's own sentences (namespace `ownerShell`). They live in
 * messages/console/*.json, outside the main catalog, and load only under
 * /super: English travels in this route's own code, Spanish and Chinese are
 * fetched as static files when that language is on (written at build time by
 * scripts/emit-locale-catalogs.cjs, like the main ones). Everything the main
 * catalog holds stays readable here. A file that cannot be loaded leaves the
 * console's sentences in English and the rest of the page as it is.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { NextIntlClientProvider, useLocale, useMessages, type AbstractIntlMessages } from 'next-intl';
import en from '@/i18n/messages/console/en.json';

const VERSION = process.env.NEXT_PUBLIC_BUILD_SHA || 'dev';
const loaded = new Map<string, AbstractIntlMessages>([['en', en as AbstractIntlMessages]]);

export function OwnerConsoleMessages({ children }: { children: ReactNode }) {
  const locale = useLocale();
  const app = useMessages();
  const [, setArrived] = useState(0);

  useEffect(() => {
    if (loaded.has(locale)) return;
    let gone = false;
    fetch(`/locales/console-${locale}.json?v=${encodeURIComponent(VERSION)}`, { cache: 'force-cache' })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((messages: AbstractIntlMessages) => {
        loaded.set(locale, messages);
        if (!gone) setArrived((n) => n + 1);
      })
      .catch((e: unknown) => console.warn(`[i18n] could not load the ${locale} console sentences:`, (e as Error)?.message));
    return () => { gone = true; };
  }, [locale]);

  const own = loaded.get(locale) ?? (en as AbstractIntlMessages);
  const messages = useMemo(() => ({ ...app, ...own }), [app, own]);
  return <NextIntlClientProvider locale={locale} messages={messages}>{children}</NextIntlClientProvider>;
}
