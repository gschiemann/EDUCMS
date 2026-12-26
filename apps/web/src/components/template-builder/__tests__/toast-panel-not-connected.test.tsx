/** The board's item panel says its items come from Toast only when a Toast connection exists. */
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const apiFetch = jest.fn();
jest.mock('@/lib/api-client', () => ({ apiFetch: (...a: unknown[]) => apiFetch(...a) }));
jest.mock('next/navigation', () => ({ useParams: () => ({ schoolId: 'demo' }) }));

import { ToastItemBindingsPanel } from '../ToastItemBindingsPanel';

const mount = (connections: unknown[]) => {
  apiFetch.mockImplementation((path: string) => Promise.resolve(path === '/pos/connections' ? connections : []));
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastItemBindingsPanel cfg={{}} setField={jest.fn()} url="/templates/signage/qsr/25-super-taco-tacos.html" />
    </QueryClientProvider>,
  );
};

it('without a Toast connection it says the items are typed by hand', async () => {
  mount([{ id: 'c1', providerId: 'custom-webhook', status: 'ACTIVE' }]);
  expect(await screen.findByText('Menu items on this screen')).toBeInTheDocument();
  expect(screen.queryByText(/come from Toast/)).toBeNull();
  expect(screen.getByRole('link', { name: /Connect Toast/ })).toBeInTheDocument();
});

it('with a Toast connection the sentence stays', async () => {
  mount([{ id: 'c1', providerId: 'toast', status: 'ACTIVE' }]);
  expect(await screen.findByText(/No published Toast products/)).toBeInTheDocument();
  expect(screen.getByText(/come from Toast/)).toBeInTheDocument();
});
