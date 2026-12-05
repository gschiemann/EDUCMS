/**
 * The Screens page's "Set a screen PIN" prompt (2026-12-05). Mocked at
 * `apiFetch`, so the REAL hook runs with its REAL URL.
 */
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const apiFetch = jest.fn();
jest.mock('@/lib/api-client', () => ({
  apiFetch: (path: string, opts?: any) => apiFetch(path, opts),
}));

let role = 'DISTRICT_ADMIN';
jest.mock('@/store/ui-store', () => ({
  useUIStore: (sel: any) => sel({ user: { role } }),
}));

jest.mock('next/navigation', () => ({
  useParams: () => ({ schoolId: 'lincoln' }),
}));

import { ScreenPinPrompt, SCREEN_PIN_PROMPT_DISMISS_KEY } from '../ScreenPinPrompt';

function renderPrompt() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ScreenPinPrompt />
    </QueryClientProvider>,
  );
}

let set = false;
beforeEach(() => {
  role = 'DISTRICT_ADMIN';
  set = false;
  window.localStorage.clear();
  apiFetch.mockReset();
  apiFetch.mockImplementation(async (path: string) => (path === '/tenants/me/screen-pin' ? { set, setAt: null } : {}));
});

it('no PIN set: asks an org admin to set one, linking to the setting', async () => {
  renderPrompt();
  expect(await screen.findByText('Set a screen PIN')).toBeInTheDocument();
  expect(screen.getByTestId('screen-pin-prompt-action')).toHaveAttribute('href', '/lincoln/settings/screens#screen-pin');
  expect(apiFetch).toHaveBeenCalledWith('/tenants/me/screen-pin', undefined);
});

it('a PIN set: nothing', async () => {
  set = true;
  renderPrompt();
  await waitFor(() => expect(apiFetch).toHaveBeenCalled());
  await new Promise((r) => setTimeout(r, 0));
  expect(screen.queryByTestId('screen-pin-prompt')).toBeNull();
});

it('a role that cannot set the PIN: nothing, and no request', async () => {
  role = 'SCHOOL_ADMIN';
  renderPrompt();
  await new Promise((r) => setTimeout(r, 0));
  expect(screen.queryByTestId('screen-pin-prompt')).toBeNull();
  expect(apiFetch).not.toHaveBeenCalled();
});

it('"Not now" hides it in this browser', async () => {
  renderPrompt();
  fireEvent.click(await screen.findByRole('button', { name: 'Not now' }));
  expect(screen.queryByTestId('screen-pin-prompt')).toBeNull();
  expect(window.localStorage.getItem(SCREEN_PIN_PROMPT_DISMISS_KEY)).toBe('1');
});
