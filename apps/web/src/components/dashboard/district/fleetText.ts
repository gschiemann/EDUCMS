/**
 * The Fleet dashboard's words: the `fleetCommand` catalog namespace, the
 * noun for a location and the locale dates are written in. One hook, so the
 * desktop page, its cards and the phone can never pick different languages.
 */
import { useLocale, useTranslations } from 'next-intl';
import { VERTICAL_LABELS, normalizeVertical } from '@cms/api-types';
import { LOCALE_HTML_LANG, isAppLocale } from '@/i18n/config';
import type { FleetT } from './fleetCommand';

export function useFleetText() {
  const t = useTranslations('fleetCommand') as unknown as FleetT;
  const locale = useLocale();
  return {
    t,
    /** Dates follow the interface language, not the browser's. */
    dateLocale: isAppLocale(locale) ? LOCALE_HTML_LANG[locale] : undefined,
    /**
     * "office" / "offices" in English. Spanish and Chinese say "ubicación" /
     * "地点" for every industry: the sentences around the noun agree with one
     * gender, and it is the word the rest of the product already uses.
     */
    placeNouns(rawVertical: string | null | undefined): { one: string; many: string } {
      if (locale !== 'en') return { one: t('place.one'), many: t('place.many') };
      const labels = VERTICAL_LABELS[normalizeVertical(rawVertical)];
      return { one: labels.singular.toLowerCase(), many: labels.plural.toLowerCase() };
    },
  };
}

/** Compact "18m ago", or a short date after a week. */
export function timeAgo(ts: string | number | Date, t: FleetT, dateLocale?: string): string {
  const then = typeof ts === 'string' || typeof ts === 'number' ? new Date(ts) : ts;
  const ms = then.getTime();
  if (!Number.isFinite(ms)) return '';
  const sec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (sec < 45) return t('ago.s', { n: sec });
  const min = Math.floor(sec / 60);
  if (min < 60) return t('ago.m', { n: min });
  const hr = Math.floor(min / 60);
  if (hr < 24) return t('ago.h', { n: hr });
  const day = Math.floor(hr / 24);
  if (day < 7) return t('ago.d', { n: day });
  return then.toLocaleDateString(dateLocale, { month: 'short', day: 'numeric' });
}
