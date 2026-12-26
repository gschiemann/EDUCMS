/**
 * The Uptime card links into the Screens page. The district's address already
 * carries a query (`?scope=company&location=…`), so a filter is added to it
 * with `&` — two question marks meant the filter was never applied.
 */
import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { UptimeCard } from '../UptimeCard';
import type { UptimeSummary } from '../uptime';
import en from '@/i18n/messages/en.json';

const summary = {
  cells: [{ ts: Date.now(), total: 3, online: 1, offline: 1, notPainting: 1, unknown: 1, asleep: 0, expected: 3, state: 'offline' }],
  samples: 1, ontimePct: 33, denominator: 'clock', sleepScreens: 0,
  offlineNow: 2, notPaintingNow: 1, unknownNow: 1, asleepNow: 0, coveragePct: 1,
} as unknown as UptimeSummary;

function filtersFor(screensHref: string) {
  render(
    <NextIntlClientProvider locale="en" messages={en}>
      <UptimeCard summary={summary} screensHref={screensHref} chart />
    </NextIntlClientProvider>,
  );
  return screen.getAllByRole('link').map((a) => a.getAttribute('href') as string);
}

it('adds the filter to an address that already has a query', () => {
  const hrefs = filtersFor('/hq/screens?scope=company&location=west');
  expect(hrefs).toEqual(expect.arrayContaining([
    '/hq/screens?scope=company&location=west&filter=offline',
    '/hq/screens?scope=company&location=west&filter=attention',
    '/hq/screens?scope=company&location=west',
  ]));
  expect(hrefs.filter((h) => h.split('?').length > 2)).toEqual([]);
});

it('starts the query on a bare address', () => {
  expect(filtersFor('/hq/screens')).toEqual(expect.arrayContaining(['/hq/screens?filter=offline', '/hq/screens?filter=attention']));
});
