/** @jest-environment jsdom */
/** The owner's home page answers "does anything need me?" from what the API already serves. */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const mockFetch = jest.fn();
jest.mock('@/lib/api-client', () => ({ apiFetch: (path: string) => mockFetch(path) }));

import { PlatformHealthList } from '../PlatformHealthList';

const org = (over: Record<string, unknown>) => ({ id: 'a', name: 'North School', slug: 'n', seatsUsed: 4, screensOnline: 4, emergencyActive: false, openIncidents24h: 0, ...over });
const stages = (over = {}) => ({ aggregate: { stageCounts: { SIGNED_UP: 0, BOARD_CREATED: 0, SCREEN_PAIRED: 0, PUBLISHED: 2, RENDER_PROVEN: 3, ...over } } });
let answers: Record<string, unknown>;
beforeEach(() => {
  answers = { '/super/tenants': [org({})], '/bugs?status=NEW': [], '/super/activation-funnel': stages() };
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
  answers['/super/activation-funnel'] = stages({ SIGNED_UP: 1, SCREEN_PAIRED: 1 });
  show(3);
  expect(await screen.findByText('6 things to look at.')).toBeTruthy();
  expect(line('screens').getByText('4 screens are offline, of 8')).toBeTruthy();
  expect(line('screens').getByText('North School (3) and Cafe (1)')).toBeTruthy();
  expect(line('screens').queryByRole('link')).toBeNull();
  expect(line('alerts').getByText('An alert is on at 1 organization')).toBeTruthy();
  expect(line('bugs').getByRole('link', { name: /1 new bug report/ }).getAttribute('href')).toBe('/super/bugs');
  expect(line('setup').getByText('2 customers have not put anything on a screen yet')).toBeTruthy();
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
