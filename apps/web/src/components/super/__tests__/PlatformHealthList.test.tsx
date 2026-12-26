/** @jest-environment jsdom */
/** The owner's home page answers "does anything need me?" from what the API already serves. */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const mockFetch = jest.fn();
jest.mock('@/lib/api-client', () => ({ apiFetch: (path: string) => mockFetch(path) }));

import { PlatformHealthList } from '../PlatformHealthList';

const org = (over: Record<string, unknown>) => ({ id: 'a', name: 'North School', slug: 'n', seatsUsed: 4, screensOnline: 4, emergencyActive: false, openIncidents24h: 0, ...over });
/** The stage counts rate every location by itself: the page must not add them up. */
const started = (...customersNotStarted: { id: string; name: string }[]) => ({ customersNotStarted, aggregate: { stageCounts: { SIGNED_UP: 40, BOARD_CREATED: 1, SCREEN_PAIRED: 1, PUBLISHED: 2, RENDER_PROVEN: 3 } } });
let answers: Record<string, unknown>;
beforeEach(() => {
  answers = { '/super/tenants': [org({})], '/bugs?status=NEW': [], '/super/activation-funnel': started() };
  mockFetch.mockReset();
  mockFetch.mockImplementation(async (p: string) => { if (answers[p] instanceof Error) throw answers[p]; return answers[p]; });
});
const show = (count: number | undefined = 0) => render(
  <QueryClientProvider client={new QueryClient()}><PlatformHealthList followUps={{ count, failed: false, retry: jest.fn() }} /></QueryClientProvider>,
);
const line = (key: string) => within(screen.getByTestId(`health-${key}`));

it('says that nothing needs the owner, only when every answer is in', async () => {
  show();
  expect(screen.queryByText('Nothing needs you right now.')).toBeNull();
  expect(await screen.findByText('Nothing needs you right now.')).toBeTruthy();
  expect(line('screens').getByText('All 4 screens are online')).toBeTruthy();
});

it('names what is wrong and where, and links only to pages that answer it', async () => {
  answers['/super/tenants'] = [org({ screensOnline: 1, openIncidents24h: 2 }), org({ id: 'b', name: 'Cafe', emergencyActive: true, screensOnline: 3 })];
  answers['/bugs?status=NEW'] = [{ id: 'b1' }];
  answers['/super/activation-funnel'] = started({ id: 'c', name: 'Pine Ridge' }, { id: 'd', name: 'Card Cafe' });
  show(3);
  expect(await screen.findByText('6 things to look at.')).toBeTruthy();
  expect(line('screens').getByText('4 screens are offline, of 8')).toBeTruthy();
  expect(line('screens').getByText('North School (3) and Cafe (1)')).toBeTruthy();
  expect(line('screens').queryByRole('link')).toBeNull();
  expect(line('alerts').getByText('An alert is on at 1 organization')).toBeTruthy();
  expect(line('bugs').getByRole('link', { name: /1 new bug report/ }).getAttribute('href')).toBe('/super/bugs');
  expect(line('setup').getByText('2 customers have not put anything on a screen yet')).toBeTruthy();
  expect(line('setup').getByText('Pine Ridge and Card Cafe')).toBeTruthy();
  expect(line('setup').queryByRole('link')).toBeNull();
});

it('an answer that did not arrive is never "nothing": it says so and can be asked again', async () => {
  answers['/super/tenants'] = Object.assign(new Error('API 500'), { status: 500 });
  show();
  expect(await screen.findByText('Some answers could not be loaded.')).toBeTruthy();
  expect(screen.queryByText('Nothing needs you right now.')).toBeNull();
  answers['/super/tenants'] = [org({})];
  fireEvent.click(line('screens').getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('Nothing needs you right now.')).toBeTruthy();
});

it('counts customers, not locations, and one alone opens its page', async () => {
  answers['/super/activation-funnel'] = started({ id: 'c', name: 'Pine Ridge' });
  show();
  const link = await screen.findByRole('link', { name: /1 customer has not put anything on a screen yet/ });
  expect(link.getAttribute('href')).toBe('/super/customers/c');
  expect(line('setup').getByText('Pine Ridge')).toBeTruthy();
});

it('a server that does not say who has started is "not checked", never "everybody has"', async () => {
  answers['/super/activation-funnel'] = { aggregate: { stageCounts: { SIGNED_UP: 0 } } };
  show();
  expect(await screen.findByText('Customer set-ups could not be checked')).toBeTruthy();
});

it('a screen that is off on purpose or inactive is not an outage', async () => {
  answers['/super/tenants'] = [org({ seatsUsed: 9, screensOnline: 4, screensDown: 0, screensQuiet: 5 })];
  show();
  expect(await screen.findByText('Nothing needs you right now.')).toBeTruthy();
  expect(line('screens').getByText('Every screen that should be on is online')).toBeTruthy();
  expect(line('screens').getByText('5 others are inactive or off on purpose')).toBeTruthy();
});

it('an outage is named, with the quiet ones beside it, and the numbers add up', async () => {
  answers['/super/tenants'] = [org({ seatsUsed: 9, screensOnline: 4, screensDown: 2, screensQuiet: 3 }), org({ id: 'b', name: 'Cafe', seatsUsed: 1, screensOnline: 1, screensDown: 0, screensQuiet: 0 })];
  show();
  expect(await screen.findByText('2 screens are offline, of 10')).toBeTruthy();
  expect(line('screens').getByText('North School (2) · 3 others are inactive or off on purpose')).toBeTruthy();
});
