/**
 * /super/player-updates as the owner opens it (2026-12-25): the real page, the
 * real panel and the real hooks over a fake API. The panel hands its Save and
 * its version list to a settings frame; this page has to draw both itself.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const writes: Array<{ path: string; body: unknown }> = [];
let otaWindow: Record<string, unknown>;
let canary: Record<string, unknown>;
let refuse = false;
let answerAfterMs = 0;
let down = false;
let listAnswers = true;
const push = jest.fn();
const now = new Date().toISOString();
const onVersion = (id: string, playerVersion: string) => ({ id, name: id, status: 'ONLINE', lastPingAt: now, playerVersion, playerVersionAt: now });
const apiFetch = jest.fn(async (path: string, opts?: any) => {
  if (opts?.method === 'PUT') {
    const body = JSON.parse(opts.body);
    writes.push({ path, body });
    if (answerAfterMs) await new Promise((resolve) => setTimeout(resolve, answerAfterMs));
    if (refuse) throw new Error('The server said no');
    if (path.endsWith('ota-window')) otaWindow = body;
    if (path.endsWith('canary-rollout')) canary = { ...canary, ...body };
    return {};
  }
  if (path === '/player/latest-version' && !listAnswers) return new Promise(() => {});
  if (down) throw new Error('500');
  if (path === '/tenants') return { id: 't1', name: 'Springfield' };
  if (path === '/screens') return [onVersion('a', '1.1.12'), onVersion('b', '1.1.12'), onVersion('c', '1.1.9')];
  if (path === '/player/latest-version') return { versionName: '1.1.12', versionCode: 112, source: 'github' };
  if (path === '/tenants/me/auto-update-player') return { enabled: false };
  if (path === '/tenants/me/ota-window') return otaWindow;
  if (path === '/tenants/me/canary-rollout') return canary;
  return {};
});
jest.mock('@/lib/api-client', () => ({ apiFetch: (p: string, o?: unknown) => apiFetch(p, o), getApiUrl: () => 'http://api.test/api/v1' }));
const user = { id: 'owner', role: 'SUPER_ADMIN', tenantSlug: 'springfield' };
jest.mock('@/store/ui-store', () => ({ useUIStore: (sel: any) => sel({ user, token: 'tok' }) }));
jest.mock('@/lib/store', () => ({ useAppStore: (sel: any) => sel({ user, activeTenant: 'springfield' }) }));
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: (href: string) => push(href) }), useParams: () => ({}), usePathname: () => '/super/player-updates' }));
jest.mock('@/components/ui/app-dialog', () => ({ appConfirm: jest.fn(async () => true) }));

import PlayerUpdatesPage from '../page';

function open() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  // The console's menu is drawn outside the page.
  render(<QueryClientProvider client={qc}><a href="/super/bugs">Menu link</a><PlayerUpdatesPage /></QueryClientProvider>);
}
const type = (label: string, value: string) => {
  const field = screen.getByLabelText(label);
  fireEvent.change(field, { target: { value } });
  fireEvent.blur(field);
};
beforeEach(() => {
  writes.length = 0;
  refuse = false;
  answerAfterMs = 0;
  down = false;
  listAnswers = true;
  push.mockClear();
  otaWindow = { start: null, end: null, timezone: null };
  canary = { percent: 100, setAt: null, autoPromote: true, soakHours: 24 };
});

it('lists how many screens run each version', async () => {
  open();
  const details = await screen.findByTestId('player-updates-details');
  await waitFor(() => expect(within(details).getByText('v1.1.12').closest('li')).toHaveTextContent('2'));
  expect(within(details).getByText('v1.1.9').closest('li')).toHaveTextContent('1');
});

it('saves the update window and the rollout, and the bar goes away', async () => {
  open();
  await screen.findByTestId('player-updates-details');
  expect(screen.queryByTestId('settings-save-bar')).toBeNull();
  type('Start', '22:00');
  type('End', '04:00');
  fireEvent.change(document.getElementById('ota-window-tz')!, { target: { value: 'America/Chicago' } });
  fireEvent.change(document.getElementById('canary-percent')!, { target: { value: '10' } });
  fireEvent.click(await screen.findByTestId('settings-save'));
  await waitFor(() => expect(writes).toEqual([
    { path: '/tenants/me/ota-window', body: { start: '22:00', end: '04:00', timezone: 'America/Chicago' } },
    { path: '/tenants/me/canary-rollout', body: { percent: 10, soakHours: 24, autoPromote: true } },
  ]));
  await waitFor(() => expect(screen.queryByTestId('settings-save-bar')).toBeNull());
  expect(await screen.findByText(/^Saved at/)).toBeInTheDocument();
});

it('keeps what was typed when the server refuses, and Discard puts it back', async () => {
  refuse = true;
  open();
  await screen.findByTestId('player-updates-details');
  fireEvent.change(document.getElementById('canary-percent')!, { target: { value: '10' } });
  fireEvent.click(await screen.findByTestId('settings-save'));
  expect(await screen.findByText('The server said no')).toBeInTheDocument();
  expect(document.getElementById('canary-percent')).toHaveValue(10);
  fireEvent.click(screen.getByTestId('settings-discard'));
  await waitFor(() => expect(document.getElementById('canary-percent')).toHaveValue(100));
  expect(screen.queryByTestId('settings-save-bar')).toBeNull();
});

it('keeps what was typed when the server takes a moment before it refuses', async () => {
  refuse = true;
  answerAfterMs = 80;
  open();
  await screen.findByTestId('player-updates-details');
  type('Start', '22:00');
  type('End', '04:00');
  fireEvent.change(document.getElementById('ota-window-tz')!, { target: { value: 'America/Denver' } });
  fireEvent.click(await screen.findByTestId('settings-save'));
  expect(await screen.findByText('The server said no')).toBeInTheDocument();
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(screen.getByLabelText('Start')).toHaveValue('10:00 PM');
  expect(screen.getByLabelText('End')).toHaveValue('4:00 AM');
  expect(document.getElementById('ota-window-tz')).toHaveValue('America/Denver');
});

it('asks before a menu link drops what was typed; Save that fails stays on the page', async () => {
  open();
  await screen.findByTestId('player-updates-details');
  const link = screen.getByText('Menu link');
  link.addEventListener('click', (e) => e.preventDefault()); // jsdom cannot navigate
  fireEvent.click(link);
  expect(screen.queryByRole('alertdialog')).toBeNull();
  fireEvent.change(document.getElementById('canary-percent')!, { target: { value: '10' } });
  fireEvent.click(link);
  fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Stay here' }));
  expect(document.getElementById('canary-percent')).toHaveValue(10);
  expect(push).not.toHaveBeenCalled();

  refuse = true;
  fireEvent.click(link);
  fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: /^Save/ }));
  expect(await screen.findByText('The server said no')).toBeInTheDocument();
  expect(push).not.toHaveBeenCalled();

  refuse = false;
  fireEvent.click(link);
  fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: /^Save/ }));
  await waitFor(() => expect(push).toHaveBeenCalledWith('/super/bugs'));
  expect(canary.percent).toBe(10);
});

it('says it could not load, never "Off", and Retry brings the page back', async () => {
  down = true;
  open();
  expect(await screen.findByText(/Could not load the update settings/)).toBeInTheDocument();
  expect(screen.queryByText(/Off \(recommended\)/)).toBeNull();
  expect(document.getElementById('canary-percent')).toBeNull();
  down = false;
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await waitFor(() => expect(document.getElementById('canary-percent')).toHaveValue(100));
});

it('works while the list of releases does not answer', async () => {
  listAnswers = false;
  open();
  fireEvent.change(await waitFor(() => { const f = document.getElementById('canary-percent'); expect(f).not.toBeNull(); return f!; }), { target: { value: '10' } });
  expect(within(screen.getByTestId('player-updates-details')).getByText('v1.1.12')).toBeInTheDocument();
  fireEvent.click(screen.getByTestId('settings-save'));
  await waitFor(() => expect(writes).toHaveLength(1));
});
