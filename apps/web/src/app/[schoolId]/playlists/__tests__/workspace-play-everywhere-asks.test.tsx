/**
 * "Play everywhere" in the workspace asks before it takes a screen another
 * playlist is on, the same as every other way of switching one on.
 */

import * as React from 'react';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const since = new Date(Date.now() - 86400000).toISOString();
const PLAYLISTS = [
  { id: 'p1', name: 'Fall Assembly', items: [], updatedAt: since },
  { id: 'p2', name: 'Lobby Loop', items: [], updatedAt: since },
];
const SCREENS = [{ id: 's1', name: 'Cafeteria', status: 'ONLINE', screenGroupId: null }];
const SCHEDULES = [
  { id: 'mine', playlistId: 'p1', screenId: 's1', screenGroupId: null, isActive: false, startTime: since },
  { id: 'theirs', playlistId: 'p2', screenId: 's1', screenGroupId: null, isActive: true, startTime: since },
];
const appConfirm = jest.fn();
const setActive = jest.fn();
const setScreenActive = jest.fn();

const query = (data: unknown, extra: Record<string, unknown> = {}) => () =>
  ({ data, isLoading: false, isError: false, isFetched: true, refetch: jest.fn(), ...extra });

// The delivery hook's value varies per test, so it lives in a mutable binding
// the jest.mock factory closes over (the factory is hoisted and module-level —
// it cannot be re-declared per case).
const ABSENT_DELIVERY = () => ({ data: null, isLoading: false, isError: false, isFetched: false, refetch: jest.fn() });
let deliveryResult: () => unknown = ABSENT_DELIVERY;
const mutation = () => ({ mutateAsync: jest.fn().mockResolvedValue({}), mutate: jest.fn(), isPending: false });

// The delivery endpoint is ABSENT in this suite (resolves null after fetching),
// which is the degradation path the branch must handle.
jest.mock('@/hooks/use-api', () => ({
  usePlaylists: query(PLAYLISTS),
  useSchedules: query(SCHEDULES),
  useScreens: query(SCREENS),
  useScreenGroups: query([]),
  usePlaylistDelivery: () => deliveryResult(),
  useAuditLog: query({ items: [], total: 0, limit: 200, offset: 0 }),
  useSetPlaylistActive: () => ({ mutateAsync: setActive, isPending: false }),
  // Added by the 2026-09-16 sync move: the route calls this hook, so the
  // mock must provide it or every mount throws "not a function".
  useSetPlaylistSync: mutation,
  useRefreshWeb: mutation,
  // The route mounts AddScreensDialog, which calls these even while closed —
  // hooks run before its `if (!open) return null`. A wholesale mock of this
  // module must therefore carry every hook the tree reaches, not just the
  // ones the route calls directly. Same trap as useSetPlaylistSync.
  useCreateSchedule: mutation,
  useUpdateSchedule: mutation,
  // The Screens tab's per-screen power switch and trash write through these.
  useToggleSchedule: mutation,
  useDeleteSchedule: mutation,
  // 2026-09-19 — the per-screen power/trash door. This mock replaces use-api
  // WHOLESALE, so a hook the page calls and this list lacks renders as
  // undefined and every test here dies on a TypeError instead of its subject.
  useSetPlaylistScreenActive: () => ({ mutateAsync: setScreenActive, isPending: false }),
  useRemovePlaylistScreen: mutation,
  // 2026-09-16 — AddScreensDialog renders the wizard's picker, which now
  // carries the double-sided "same on both sides / different per side" card and
  // writes the answer to the SCREEN. The dialog calls this hook unconditionally
  // (hooks run before its `if (!open) return null`), so this wholesale mock has
  // to carry it. Seventh time today that a hook added to the mounted tree broke
  // a suite that mocks this module wholesale.
  useSetScreenFaceMode: () => ({ mutate: jest.fn(), isPending: false }),
}));

const push = jest.fn();
jest.mock('next/navigation', () => ({
  useParams: () => ({ schoolId: 'demo', playlistId: 'p1' }),
  useRouter: () => ({ push, replace: jest.fn(), back: jest.fn() }),
}));
jest.mock('@/store/ui-store', () => ({
  useUIStore: (sel: (s: unknown) => unknown) => sel({ user: { role: 'SCHOOL_ADMIN', id: 'u1' }, token: 't' }),
}));
jest.mock('@/components/ui/app-dialog', () => ({
  appConfirm: (...a: unknown[]) => appConfirm(...a),
  appAlert: jest.fn().mockResolvedValue(undefined),
}));
// The embedded classic editor is 3.3k lines; stub it — its own suites cover
// it. The route pulls TWO things through next/dynamic (the editor and the
// classic page's offline-export control), so this stub stands in for both.
jest.mock('next/dynamic', () => () => {
  const Stub = () => <div data-testid="classic-editor">editor</div>;
  Stub.displayName = 'ClassicEditorStub';
  return Stub;
});

import WorkspacePage from '../[playlistId]/page';

async function playEverywhere() {
  render(<QueryClientProvider client={new QueryClient()}><WorkspacePage /></QueryClientProvider>);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Play everywhere' })); });
}

beforeEach(() => {
  window.history.replaceState(null, '', '/demo/playlists/p1');
  appConfirm.mockReset().mockResolvedValue(true);
  setActive.mockReset().mockResolvedValue({});
  setScreenActive.mockReset().mockResolvedValue({});
});

describe('Play everywhere', () => {
  it('asks first, and Cancel writes nothing', async () => {
    appConfirm.mockResolvedValue(false);
    await playEverywhere();
    expect(appConfirm).toHaveBeenCalledTimes(1);
    expect(appConfirm.mock.calls[0][0].message).toContain('Lobby Loop');
    expect(setActive).not.toHaveBeenCalled();
    expect(setScreenActive).not.toHaveBeenCalled();
  });

  it('Replace starts it and switches the other one off on that screen', async () => {
    await playEverywhere();
    await waitFor(() => expect(setScreenActive).toHaveBeenCalledWith({ playlistId: 'p2', screenId: 's1', active: false }));
    expect(setActive).toHaveBeenCalledWith({ id: 'p1', active: true });
  });
});
