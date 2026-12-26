/** @jest-environment jsdom */
/**
 * One click on these pages changes something for every customer, or writes over
 * a game: they ask first, and name it. And they say where they write.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ownerConsoleAnswers } from '../../../../tests/e2e/fixtures/owner-console';

const mockFetch = jest.fn();
const mockConfirm = jest.fn();
const mockMutate = jest.fn();
jest.mock('@/lib/api-client', () => ({ apiFetch: (path: string, options?: unknown) => mockFetch(path, options) }));
jest.mock('@/components/ui/app-dialog', () => ({ appConfirm: (o: unknown) => mockConfirm(o) }));
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn(), back: jest.fn(), replace: jest.fn() }) }));
jest.mock('@/hooks/use-api', () => ({
  useGames: () => ({ data: [{ id: 'g1', sport: 'water_polo', homeTeam: 'Rivera High', awayTeam: 'Lakeside', homeScore: 7, awayScore: 6, status: 'LIVE' }] }),
  useGame: () => ({ data: { id: 'g1', sport: 'water_polo', homeTeam: 'Rivera High', awayTeam: 'Lakeside', homeScore: 7, awayScore: 6, clockMs: 1000, segment: 2, status: 'LIVE', stats: {} } }),
  useCtsSimulator: () => ({ mutate: mockMutate }),
  useTenant: () => ({ data: { name: 'VenueOS Lab' } }),
}));
jest.mock('@/components/super/TestIntegrationsPanel', () => ({ TestIntegrationsPanel: () => null }));
jest.mock('@/components/settings/shell/SettingsShellContext', () => ({ SettingsShellProvider: ({ children }: { children: unknown }) => children }));
jest.mock('@/lib/store', () => ({
  useAppStore: Object.assign((pick: (s: unknown) => unknown) => pick({ user: { role: 'SUPER_ADMIN' }, activeTenant: 'internal' }), { getState: () => ({}) }),
}));

import SuperAiPage from '@/app/super/ai/page';
import CtsSimulatorPage from '@/app/super/cts-simulator/page';
import TestIntegrationsPage from '@/app/super/test-integrations/page';

const show = (page: React.ReactElement) => render(<QueryClientProvider client={new QueryClient()}>{page}</QueryClientProvider>);
const writes = () => mockFetch.mock.calls.filter(([, o]) => (o as { method?: string } | undefined)?.method);

beforeEach(() => {
  mockFetch.mockReset(); mockConfirm.mockReset(); mockMutate.mockReset();
  mockFetch.mockImplementation(async (p: string) => ownerConsoleAnswers(p));
});

it('picking a design model saves nothing until the owner says yes, and names the model', async () => {
  show(<SuperAiPage />);
  const menu = await screen.findByLabelText(/Design runs on/);
  const other = [...(menu as HTMLSelectElement).options].find((o) => o.value !== (menu as HTMLSelectElement).value && !o.disabled)!;
  mockConfirm.mockResolvedValueOnce(false);
  fireEvent.change(menu, { target: { value: other.value } });
  await waitFor(() => expect(mockConfirm).toHaveBeenCalledTimes(1));
  expect(mockConfirm.mock.calls[0][0].message).toMatch(/for every customer/);
  expect(writes()).toHaveLength(0);
  mockConfirm.mockResolvedValueOnce(true);
  fireEvent.change(menu, { target: { value: other.value } });
  await waitFor(() => expect(writes()).toHaveLength(1));
});

it('checking for new models asks first too: it can move every customer to another model', async () => {
  mockConfirm.mockResolvedValue(false);
  show(<SuperAiPage />);
  fireEvent.click(await screen.findByRole('button', { name: /Check for new models now/ }));
  await waitFor(() => expect(mockConfirm).toHaveBeenCalledTimes(1));
  expect(writes()).toHaveLength(0);
});

it('the design menu offers no Claude model', async () => {
  show(<SuperAiPage />);
  const menu = await screen.findByLabelText(/Design runs on/);
  expect(within(menu).queryAllByRole('option', { name: /Anthropic|Claude/ })).toEqual([]);
  expect(within(menu).getAllByRole('option')).toHaveLength(6);
});

it('the rehearsal names the game and its score before it writes over them', async () => {
  mockConfirm.mockResolvedValue(false);
  show(<CtsSimulatorPage />);
  fireEvent.click(await screen.findByRole('button', { name: /Rivera High vs Lakeside/ }));
  fireEvent.click(await screen.findByRole('button', { name: /rehearsal/i }));
  await waitFor(() => expect(mockConfirm).toHaveBeenCalledTimes(1));
  expect(mockConfirm.mock.calls[0][0].message).toContain('Rivera High – Lakeside. It is 7–6 now and ends at 5–4');
  expect(mockMutate).not.toHaveBeenCalled();
});

it('the integration tests name the organization they write to', () => {
  show(<TestIntegrationsPage />);
  expect(screen.getByText('Sample data goes into: VenueOS Lab')).toBeTruthy();
});
