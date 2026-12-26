"use client";

/**
 * Client-side i18n provider (see the architecture note in ./config.ts —
 * locale is resolved on the CLIENT so static prerendering stays intact).
 *
 * Hydration safety: SSR/SSG and the first client paint always render the
 * DEFAULT locale (English) — identical markup — then the persisted choice
 * is applied right after mount. Switching loads the catalog on demand
 * (per-locale async chunk; English is inlined as the fallback) and
 * re-renders in place: no reload, no navigation.
 */

import { NextIntlClientProvider, type AbstractIntlMessages } from 'next-intl';
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import en from './messages/en.json';
import { setRequestErrorCatalog } from './request-errors';
import { onTouchBoardReset } from '@/lib/touch-board-reset';
import {
  type AppLocale,
  DEFAULT_LOCALE,
  LOCALE_HTML_LANG,
  detectDeviceLocale,
  readLocaleCookie,
  writeLocaleCookie,
} from './config';

/**
 * Non-default catalogs are FETCHED as static JSON (public/locales/*.json,
 * emitted at build/dev start by scripts/emit-locale-catalogs.cjs), not
 * `import()`-ed. An imported JSON catalog becomes a ~130 KB JavaScript chunk
 * that counts against the ratcheted bundle ceiling and is parsed as JS on
 * every switch; a fetched one is cached by the CDN and costs the JS budget
 * nothing. The build SHA is the cache-buster so a new deploy never serves a
 * stale catalog against a new bundle. English stays inlined: it is the
 * SSR/first-paint fallback and must never wait on the network.
 *
 * A failed fetch keeps the messages already on screen. A person who asked for
 * the language is told so, in the language they are reading; a language picked
 * on its own (page load, a touch-board visitor) only logs.
 */
const CATALOG_VERSION = process.env.NEXT_PUBLIC_BUILD_SHA || 'dev';
async function fetchCatalog(locale: AppLocale): Promise<{ default: AbstractIntlMessages }> {
  const res = await fetch(`/locales/${locale}.json?v=${encodeURIComponent(CATALOG_VERSION)}`, {
    cache: 'force-cache',
  });
  if (!res.ok) throw new Error(`locale catalog ${locale}: HTTP ${res.status}`);
  return { default: (await res.json()) as AbstractIntlMessages };
}
const CATALOGS: Record<AppLocale, () => Promise<{ default: AbstractIntlMessages }>> = {
  en: () => Promise.resolve({ default: en as AbstractIntlMessages }),
  es: () => fetchCatalog('es'),
  zh: () => fetchCatalog('zh'),
};

const LocaleSwitchContext = createContext<{
  locale: AppLocale;
  setLocale: (l: AppLocale) => void;
  /**
   * A touch-board visitor's choice (the Language picker widget, 2026-12-11):
   * switches in place WITHOUT writing the cookie, and goes back to the
   * screen's own language when the player announces the visitor is gone
   * (lib/touch-board-reset.ts — the idle return, or the board changing).
   */
  setVisitorLocale: (l: AppLocale) => void;
}>({ locale: DEFAULT_LOCALE, setLocale: () => {}, setVisitorLocale: () => {} });

/** Current locale + setter for the language switcher UI. */
export function useLocaleSwitch() {
  return useContext(LocaleSwitchContext);
}

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [locale, setLocaleState] = useState<AppLocale>(DEFAULT_LOCALE);
  const [messages, setMessages] = useState<AbstractIntlMessages>(en as AbstractIntlMessages);
  // Stable timeZone for SSR/prerender + first client paint (silences
  // next-intl's ENVIRONMENT_FALLBACK build noise); the real browser zone is
  // adopted after mount. We do no date formatting through next-intl yet, so
  // the swap is invisible today — but correct whenever formatting arrives.
  const [timeZone, setTimeZone] = useState('UTC');

  // Only the latest language asked for may land: a slow catalog that arrives
  // after a later switch (or after a touch-board reset put the screen's own
  // language back) is dropped, so it can never leave the screen in a language
  // nobody asked for last.
  const applySeqRef = useRef(0);
  /** Resolves false only when the catalog could not be loaded and nobody asked for another since. */
  const apply = useCallback(async (l: AppLocale, onApplied?: () => void): Promise<boolean> => {
    const seq = ++applySeqRef.current;
    let mod: { default: AbstractIntlMessages };
    try {
      mod = await CATALOGS[l]();
    } catch (e) {
      console.warn(`[i18n] could not load the ${l} catalog — keeping the current language:`, (e as Error)?.message);
      return seq !== applySeqRef.current;
    }
    if (seq !== applySeqRef.current) return true;
    onApplied?.();
    setMessages(mod.default);
    setLocaleState(l);
    // Keep the document language honest for screen readers + font stacks
    // (globals.css keys CJK font fallbacks off html[lang]).
    document.documentElement.lang = LOCALE_HTML_LANG[l];
    return true;
  }, []);

  // AFTER mount (never during SSR/first paint — that's what keeps hydration
  // clean against the English static shell): an EXPLICIT saved choice always
  // wins; otherwise auto-pick from the device's preferred languages. The
  // auto-pick deliberately does NOT write the cookie — only an explicit
  // switch persists — so a device-language user keeps getting the best match
  // as we ship more languages, while a chosen language sticks forever.
  useEffect(() => {
    setTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone);
    const target = readLocaleCookie() ?? detectDeviceLocale();
    if (target !== DEFAULT_LOCALE) void apply(target);
  }, [apply]);

  // The language the screen had before a visitor picked one; null = no
  // visitor choice in effect.
  const visitorBaseRef = useRef<AppLocale | null>(null);
  // The catalog that went with it, so the reset can put the screen's own
  // language back in the same commit (no load, no await): the player fires
  // the reset from a layout effect the moment an alert takes the screen, and
  // the alert's strings must not paint in the visitor's language even once.
  const visitorBaseMessagesRef = useRef<AbstractIntlMessages | null>(null);
  const localeRef = useRef<AppLocale>(locale);
  useEffect(() => { localeRef.current = locale; }, [locale]);
  const messagesRef = useRef<AbstractIntlMessages>(messages);
  useEffect(() => { messagesRef.current = messages; setRequestErrorCatalog(messages); }, [messages]);

  const setLocale = useCallback(
    (l: AppLocale) => {
      visitorBaseRef.current = null;
      visitorBaseMessagesRef.current = null;
      // Remembered only once it is on screen: a choice that could not load must
      // not come back on the next page as if it had been accepted.
      void apply(l, () => writeLocaleCookie(l)).then((ok) => {
        if (ok) return;
        const { loadFailed } = messagesRef.current.language as unknown as typeof en.language;
        toast.error(loadFailed[l], { id: 'locale-load-failed' });
      });
    },
    [apply],
  );

  const setVisitorLocale = useCallback(
    (l: AppLocale) => {
      if (visitorBaseRef.current === null) {
        visitorBaseRef.current = localeRef.current;
        visitorBaseMessagesRef.current = messagesRef.current;
      }
      void apply(l);
    },
    [apply],
  );
  useEffect(() => onTouchBoardReset(() => {
    const base = visitorBaseRef.current;
    if (base === null) return;
    const baseMessages = visitorBaseMessagesRef.current;
    visitorBaseRef.current = null;
    visitorBaseMessagesRef.current = null;
    if (!baseMessages) { void apply(base); return; }
    // Synchronous: cancel any visitor load still in flight, then restore.
    applySeqRef.current += 1;
    setMessages(baseMessages);
    setLocaleState(base);
    document.documentElement.lang = LOCALE_HTML_LANG[base];
  }), [apply]);

  return (
    <LocaleSwitchContext.Provider value={{ locale, setLocale, setVisitorLocale }}>
      <NextIntlClientProvider locale={locale} messages={messages} timeZone={timeZone}>
        {children}
      </NextIntlClientProvider>
    </LocaleSwitchContext.Provider>
  );
}
