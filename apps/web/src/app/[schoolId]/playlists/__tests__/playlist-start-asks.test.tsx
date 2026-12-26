/**
 * "Start" on a library card switches on every rule the playlist owns. When
 * another playlist already plays on one of those screens it asks first, and
 * only then stands the other one down.
 */

import * as React from 'react';
import { render, screen, fireEvent, act, waitFor, within } from '@testing-library/react';

const PLAYLISTS = [
  { id: 'p1', name: 'Fall Assembly', items: [] },
  { id: 'p2', name: 'Lobby Loop', items: [] },
];
const SCREENS = [
  { id: 's1', name: 'Cafeteria', status: 'ONLINE', screenGroupId: null },
  { id: 's2', name: 'Gym', status: 'ONLINE', screenGroupId: null },
];
const since = new Date(Date.now() - 86400000).toISOString();
const rule = (over: Record<string, unknown>) => ({ screenGroupId: null, screenId: 's1', startTime: since, ...over });
let SCHEDULES: unknown[] = [];
const setActive = jest.fn();
const setScreenActive = jest.fn();
const updateSchedule = jest.fn();
const toggleSchedule = jest.fn();
const appChoose = jest.fn();
const createPlaylist = jest.fn();
const saveItems = jest.fn();
const deletePlaylist = jest.fn();
const push = jest.fn();

const query = (data: unknown) => () => ({ data, isLoading: false, isError: false, isFetched: true, refetch: jest.fn() });
const mutation = () => ({ mutateAsync: jest.fn().mockResolvedValue({}), mutate: jest.fn(), isPending: false });

jest.mock('@/hooks/use-api', () => ({
  usePlaylists: query(PLAYLISTS),
  useSchedules: () => query(SCHEDULES)(),
  useSetPlaylistActive: () => ({ mutateAsync: setActive, isPending: false }),
  useSetPlaylistScreenActive: () => ({ mutateAsync: setScreenActive, isPending: false }),
  useUpdateSchedule: () => ({ mutateAsync: updateSchedule, isPending: false }),
  useToggleSchedule: () => ({ mutateAsync: toggleSchedule, isPending: false }),
  useScreens: query(SCREENS),
  useScreenGroups: query([]),
  useTemplates: query([]),
  useTenant: query(undefined),
  usePlaylistSummary: query(null),
  useFleet: query({ root: null, locations: [], stats: {}, screens: [] }),
  useDeletePlaylist: () => ({ mutateAsync: deletePlaylist, isPending: false }),
  useFleetOperations: query(undefined),
  useCreatePlaylist: () => ({ mutateAsync: createPlaylist, isPending: false }),
  useDeletePlaylistsBatch: mutation,
  useReorderPlaylistItems: () => ({ mutateAsync: saveItems, isPending: false }),
  // The card's "Stop playing on <screen>" action calls this unconditionally.
  useRemovePlaylistScreen: mutation,
}));

jest.mock('next/navigation', () => ({
  useParams: () => ({ schoolId: 'demo' }),
  useRouter: () => ({ push, replace: jest.fn(), back: jest.fn() }),
}));
jest.mock('@/store/ui-store', () => ({
  useUIStore: (sel: (s: unknown) => unknown) => sel({ user: { role: 'SCHOOL_ADMIN', id: 'u1' }, token: 't' }),
}));
const appConfirm = jest.fn();
const appAlert = jest.fn();
jest.mock('@/components/ui/app-dialog', () => ({
  appConfirm: (...a: unknown[]) => appConfirm(...a),
  appAlert: (...a: unknown[]) => appAlert(...a),
  appChoose: (...a: unknown[]) => appChoose(...a),
}));
jest.mock('@/components/playlists/PlaylistCreateWizard', () => ({ PlaylistCreateWizard: () => null }));
jest.mock('@/components/playlists/PublishToLocationsModal', () => ({ PublishToLocationsModal: () => null }));
jest.mock('@/components/playlists/PlaylistPreviewThumb', () => ({ PlaylistPreviewThumb: () => <div data-testid="thumb" /> }));

const toast = jest.fn();
jest.mock('sonner', () => ({ toast: (...a: unknown[]) => toast(...a) }));

import PlaylistsPage from '../page';

async function start() {
  render(<PlaylistsPage />);
  const card = screen.getAllByTestId('playlist-card-v2').find((r) => r.textContent?.includes('Fall Assembly'))!;
  fireEvent.click(within(card).getByRole('button', { name: 'More actions for Fall Assembly' }));
  await act(async () => {
    fireEvent.click(within(screen.getByRole('menu', { name: 'More actions for Fall Assembly' })).getByRole('menuitem', { name: /^start/i }));
  });
}

beforeEach(() => {
  SCHEDULES = [
    rule({ id: 'mine', playlistId: 'p1', isActive: false }),
    rule({ id: 'theirs', playlistId: 'p2', isActive: true }),
  ];
  for (const f of [setActive, setScreenActive, updateSchedule, toggleSchedule]) f.mockReset().mockResolvedValue({});
  appConfirm.mockReset().mockResolvedValue(true);
  appChoose.mockReset();
  appAlert.mockReset().mockResolvedValue(undefined);
  toast.mockReset();
});

describe('starting a playlist from its card', () => {
  it('asks before taking a screen, and Cancel writes nothing', async () => {
    appConfirm.mockResolvedValue(false);
    await start();
    expect(appConfirm).toHaveBeenCalledTimes(1);
    expect(appConfirm.mock.calls[0][0].message).toContain('Lobby Loop');
    expect(setActive).not.toHaveBeenCalled();
    expect(setScreenActive).not.toHaveBeenCalled();
  });

  it('Replace starts it and switches the other one off on that screen only', async () => {
    await start();
    await waitFor(() => expect(setScreenActive).toHaveBeenCalledWith({ playlistId: 'p2', screenId: 's1', active: false }));
    expect(setActive).toHaveBeenCalledWith({ id: 'p1', active: true });
  });

  it('a start the server refuses leaves the other playlist playing', async () => {
    setActive.mockRejectedValue(new Error('not ready'));
    await start();
    await waitFor(() => expect(appAlert).toHaveBeenCalled());
    expect(setScreenActive).not.toHaveBeenCalled();
  });

  // Seen in the review of 2026-12-26: Start leaves an Editor's schedule off
  // until it is approved. The screen it reaches keeps what it shows.
  it('a schedule left off for review stands nothing down there, and is said', async () => {
    SCHEDULES = [
      rule({ id: 'draft', playlistId: 'p1', isActive: false }),
      rule({ id: 'mine', playlistId: 'p1', isActive: false, screenId: 's2' }),
      rule({ id: 'theirs', playlistId: 'p2', isActive: true }),
      rule({ id: 'theirs2', playlistId: 'p2', isActive: true, screenId: 's2' }),
    ];
    setActive.mockResolvedValue({ count: 1, waitingForReview: ['draft'] });
    await start();
    await waitFor(() => expect(setScreenActive).toHaveBeenCalledTimes(1));
    expect(setScreenActive).toHaveBeenCalledWith({ playlistId: 'p2', screenId: 's2', active: false });
    expect(toast).toHaveBeenCalledWith('1 schedule stays off: it is not approved. See Reviews.');
  });

  // The second outside look (2026-12-26): the server names what plays now.
  const twoScreens = () => [
    rule({ id: 'held', playlistId: 'p1', isActive: false }),
    rule({ id: 'mine', playlistId: 'p1', isActive: false, screenId: 's2' }),
    rule({ id: 'theirs', playlistId: 'p2', isActive: true }),
    rule({ id: 'theirs2', playlistId: 'p2', isActive: true, screenId: 's2' }),
  ];
  it('one rule waits for its copy: the other screen is still handled, the waiting one keeps what it shows', async () => {
    SCHEDULES = twoScreens();
    setActive.mockResolvedValue({ count: 1, heldForPlaybackCopy: 1, started: ['mine'] });
    await start();
    await waitFor(() => expect(setScreenActive).toHaveBeenCalledTimes(1));
    expect(setScreenActive).toHaveBeenCalledWith({ playlistId: 'p2', screenId: 's2', active: false });
  });

  it('a rule somebody deleted since the page was read started nothing: nothing is stood down there', async () => {
    SCHEDULES = twoScreens();
    setActive.mockResolvedValue({ count: 1, started: ['mine'] });
    await start();
    await waitFor(() => expect(setScreenActive).toHaveBeenCalledTimes(1));
    expect(setScreenActive).not.toHaveBeenCalledWith(expect.objectContaining({ screenId: 's1' }));
  });

  it('an older server names nothing: a held rule stands nothing down, as before', async () => {
    SCHEDULES = twoScreens();
    setActive.mockResolvedValue({ count: 1, heldForPlaybackCopy: 1 });
    await start();
    await waitFor(() => expect(setActive).toHaveBeenCalled());
    expect(setScreenActive).not.toHaveBeenCalled();
  });

  it("the other playlist's group rule is told OFF, never flipped: one somebody already switched off stays off", async () => {
    SCHEDULES = [
      rule({ id: 'mine', playlistId: 'p1', isActive: false, screenId: null, screenGroupId: 'g1' }),
      rule({ id: 'theirs', playlistId: 'p2', isActive: true, screenId: null, screenGroupId: 'g1' }),
    ];
    SCREENS[0].screenGroupId = 'g1' as never;
    try {
      setActive.mockResolvedValue({ count: 1, started: ['mine'] });
      await start();
      await waitFor(() => expect(updateSchedule).toHaveBeenCalledWith({ id: 'theirs', isActive: false }));
      expect(toggleSchedule).not.toHaveBeenCalled();
    } finally {
      SCREENS[0].screenGroupId = null;
    }
  });

  it('a timed playlist over an always-on one: Keep both moves the always-on one to the fallback tier', async () => {
    SCHEDULES = [
      rule({ id: 'mine', playlistId: 'p1', isActive: false, timeStart: '08:00', timeEnd: '09:00' }),
      rule({ id: 'theirs', playlistId: 'p2', isActive: true }),
    ];
    appChoose.mockResolvedValue('confirm');
    await start();
    await waitFor(() => expect(updateSchedule).toHaveBeenCalledWith({ id: 'theirs', priority: -1 }));
    expect(setScreenActive).not.toHaveBeenCalled();
  });

  // First customer rehearsal (2026-12-25).
  it.each([
    ['until tomorrow: "Keep both"', { endTime: 1 }, true],
    ['booked for next week: no question', { startTime: 7, endTime: 8 }, false],
  ])('a special over the daily menus leaves their schedules as they are, %s', async (_name, days, asked) => {
    const dates = Object.fromEntries(Object.entries(days).map(([k, d]) => [k, new Date(Date.now() + d * 86400000).toISOString()]));
    SCHEDULES = [
      rule({ id: 'mine', playlistId: 'p1', isActive: false, timeStart: '10:00', timeEnd: '22:00', ...dates }),
      rule({ id: 'lunch', playlistId: 'p2', isActive: true, timeStart: '11:00', timeEnd: '14:00' }),
      rule({ id: 'dinner', playlistId: 'p2', isActive: true, timeStart: '17:00', timeEnd: '21:00' }),
    ];
    appChoose.mockResolvedValue('confirm');
    await start();
    await waitFor(() => expect(setActive).toHaveBeenCalledWith({ id: 'p1', active: true }));
    if (asked) expect(appChoose.mock.calls[0][0].message).toContain('“Lobby Loop” keeps playing on Cafeteria as before.');
    else expect(appChoose).not.toHaveBeenCalled();
    for (const untouched of [setScreenActive, updateSchedule, toggleSchedule]) expect(untouched).not.toHaveBeenCalled();
  });

  it('...and "Replace everything" switches it off on that screen', async () => {
    SCHEDULES = [
      rule({ id: 'mine', playlistId: 'p1', isActive: false, timeStart: '10:00', timeEnd: '12:00' }),
      rule({ id: 'lunch', playlistId: 'p2', isActive: true, timeStart: '11:00', timeEnd: '14:00' }),
    ];
    appChoose.mockResolvedValue('alternate');
    await start();
    await waitFor(() => expect(setScreenActive).toHaveBeenCalledWith({ playlistId: 'p2', screenId: 's1', active: false }));
  });

  it('a screen nothing else plays on starts without a question', async () => {
    SCHEDULES = [rule({ id: 'mine', playlistId: 'p1', isActive: false })];
    await start();
    await waitFor(() => expect(setActive).toHaveBeenCalled());
    expect(appConfirm).not.toHaveBeenCalled();
  });
});
