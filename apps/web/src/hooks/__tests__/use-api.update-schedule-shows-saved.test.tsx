/** A saved schedule window shows at once, before the list has been read again. */
import * as React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const apiFetch = jest.fn();
jest.mock('@/lib/api-client', () => ({ apiFetch: (...a: unknown[]) => apiFetch(...a) }));

import { useSchedules, useUpdateSchedule } from '../use-api';

it('the list carries the new window while the refetch is still running', async () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const row = (id: string) => ({ id, playlistId: 'p1', daysOfWeek: 'Mon', timeStart: '06:00', timeEnd: '16:40', isActive: true });
  qc.setQueryData(['schedules'], [row('a'), row('b')]);
  // The PUT answers; reading the list again never does.
  apiFetch.mockImplementation((_path: string, init?: { method?: string }) =>
    init?.method === 'PUT' ? Promise.resolve({ id: 'a' }) : new Promise(() => {}));
  const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  const { result, unmount } = renderHook(() => ({ list: useSchedules(), update: useUpdateSchedule() }), { wrapper });

  await act(async () => { await result.current.update.mutateAsync({ id: 'a', daysOfWeek: null, timeStart: '16:50', timeEnd: '23:30' }); });

  await waitFor(() => expect(result.current.list.data).toEqual([
    { ...row('a'), daysOfWeek: null, timeStart: '16:50', timeEnd: '23:30' },
    row('b'),
  ]));
  expect(apiFetch).toHaveBeenCalledWith('/schedules');
  unmount();
  qc.clear();
});
