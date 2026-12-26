/**
 * Removing a playlist from the library — the in-use confirmation (2026-09-26).
 *
 * The server deletes a PUBLISHED playlist (publishing rules or location
 * copies) only with `?confirm=in-use`, and answers 409 PLAYLIST_PUBLISHED with
 * its reach otherwise — which is what an open tab from before the warned
 * delete gets. So the library sends `confirmInUse: true` ONLY when the dialog
 * the operator just confirmed said the playlist is published. When the page
 * thought it was not (its rules not loaded, copies at other locations) and the
 * server says otherwise, the operator is shown the published warning with the
 * server's numbers, and only confirming THAT sends the confirmation.
 *
 * Driven through the real page and the real row menu.
 */

import * as React from 'react';
import { render, screen, fireEvent, act, waitFor, within } from '@testing-library/react';

const PLAYLISTS = [
  {
    id: 'p1', name: 'Member Promotions',
    items: [{ id: 'i1', durationMs: 90_000, asset: { originalName: 'spring.jpg', mimeType: 'image/jpeg' } }],
    updatedAt: new Date(Date.now() - 18 * 60_000).toISOString(),
    createdBy: { id: 'u1', email: 'garlan@example.com' },
  },
  {
    id: 'p2', name: 'Fall Fundraiser',
    items: [{ id: 'i2', durationMs: 30_000, asset: { originalName: 'fall.jpg', mimeType: 'image/jpeg' } }],
    updatedAt: new Date(Date.now() - 60 * 60_000).toISOString(),
    createdBy: { id: 'u1', email: 'garlan@example.com' },
  },
];
const SCREENS = [{ id: 's1', name: 'G43', status: 'ONLINE', screenGroupId: null, renderHealth: 'OK', lastRenderedAt: new Date().toISOString() }];
// p1 has a publishing rule this page can see; p2 has none here.
const SCHEDULES = [{ id: 'sc1', playlistId: 'p1', screenId: 's1', screenGroupId: null, isActive: true, startTime: new Date(Date.now() - 86400000).toISOString() }];

const query = (data: unknown) => () => ({ data, isLoading: false, isError: false, isFetched: true, refetch: jest.fn() });
const mutation = () => ({ mutateAsync: jest.fn().mockResolvedValue({ id: 'new' }), mutate: jest.fn(), isPending: false });

type DeleteArg = { id: string; confirmInUse: boolean };
let deleteImpl: jest.Mock<Promise<unknown>, [DeleteArg]>;
type BatchArg = { rows: Array<{ id: string; name: string }>; inUseIds: Set<string> };
let batchImpl: jest.Mock<Promise<unknown>, [BatchArg]>;

jest.mock('@/hooks/use-api', () => ({
  usePlaylists: query(PLAYLISTS),
  useSchedules: query(SCHEDULES),
  useSetPlaylistActive: mutation,
  useScreens: query(SCREENS),
  useScreenGroups: query([]),
  useTemplates: query([]),
  useTenant: query(undefined),
  usePlaylistSummary: query(null),
  useFleet: query({ root: null, locations: [], stats: {}, screens: [] }),
  useDeletePlaylist: () => ({ mutateAsync: (arg: DeleteArg) => deleteImpl(arg), mutate: jest.fn(), isPending: false }),
  useFleetOperations: query(undefined),
  useCreatePlaylist: mutation,
  useDeletePlaylistsBatch: () => ({ mutateAsync: (arg: BatchArg) => batchImpl(arg), mutate: jest.fn(), isPending: false }),
  useReorderPlaylistItems: mutation,
  // The card's "Stop playing on <screen>" action calls this unconditionally.
  useRemovePlaylistScreen: mutation,
  useSetPlaylistScreenActive: mutation,
  useUpdateSchedule: mutation,
  useToggleSchedule: mutation,
}));

jest.mock('next/navigation', () => ({
  useParams: () => ({ schoolId: 'demo' }),
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
}));
jest.mock('@/store/ui-store', () => ({
  useUIStore: (sel: (s: unknown) => unknown) => sel({ user: { role: 'SCHOOL_ADMIN', id: 'u1' }, token: 't' }),
}));
const appConfirm = jest.fn();
const appAlert = jest.fn();
jest.mock('@/components/ui/app-dialog', () => ({
  appConfirm: (...a: unknown[]) => appConfirm(...a),
  appAlert: (...a: unknown[]) => appAlert(...a),
}));
// What the server says the delete does to the screens. By default it has no
// answer (an older server): every dialog then reads as it always did.
const apiFetch = jest.fn();
jest.mock('@/lib/api-client', () => ({
  ...jest.requireActual('@/lib/api-client'),
  apiFetch: (...a: unknown[]) => apiFetch(...a),
}));
jest.mock('@/components/playlists/PlaylistCreateWizard', () => ({ PlaylistCreateWizard: () => null }));
jest.mock('@/components/playlists/PublishToLocationsModal', () => ({ PublishToLocationsModal: () => null }));
jest.mock('@/components/playlists/PlaylistPreviewThumb', () => ({ PlaylistPreviewThumb: () => <div data-testid="thumb" /> }));

import PlaylistsPage from '../page';

/** What apiFetch throws for the server's 409 PLAYLIST_PUBLISHED (status + code + parsed body). */
function published409(reach?: Record<string, unknown>) {
  const body: Record<string, unknown> = {
    error: true,
    code: 'PLAYLIST_PUBLISHED',
    message: '“Fall Fundraiser” is still published (0 publishing rules · 0 screens · copies at 3 other locations), so it was not deleted. Refresh the page and remove it again to confirm.',
    confirmQuery: 'confirm=in-use',
  };
  if (reach) body.reach = reach;
  return Object.assign(new Error(body.message as string), { status: 409, code: 'PLAYLIST_PUBLISHED', body });
}

async function remove(name: string) {
  render(<PlaylistsPage />);
  // The row itself (the library also renders a compact layout for phones).
  const row = screen.getAllByTestId('playlist-card-v2').find((r) => r.textContent?.includes(name));
  if (!row) throw new Error(`no row for ${name}`);
  fireEvent.click(within(row).getByRole('button', { name: `More actions for ${name}` }));
  await act(async () => {
    fireEvent.click(within(screen.getByRole('menu', { name: `More actions for ${name}` })).getByRole('menuitem', { name: 'Delete playlist' }));
  });
}

beforeEach(() => {
  window.history.replaceState(null, '', '/demo/playlists');
  deleteImpl = jest.fn().mockResolvedValue({ deleted: true });
  batchImpl = jest.fn().mockResolvedValue({ removed: ['p1', 'p2'], failed: [] });
  appConfirm.mockReset().mockResolvedValue(true);
  appAlert.mockReset().mockResolvedValue(undefined);
  apiFetch.mockReset().mockRejectedValue(Object.assign(new Error('Not found'), { status: 404 }));
});

describe('removing a playlist — the in-use confirmation', () => {
  it('a published playlist: the published warning, and confirming it sends the confirmation', async () => {
    await remove('Member Promotions');
    await waitFor(() => expect(deleteImpl).toHaveBeenCalled());
    expect(appConfirm).toHaveBeenCalledTimes(1);
    expect(appConfirm.mock.calls[0][0]).toMatchObject({
      title: 'Delete “Member Promotions”?',
      confirmLabel: 'Delete playlist',
      tone: 'danger',
    });
    expect(appConfirm.mock.calls[0][0].message).toContain('removed from 1 screen');
    expect(deleteImpl).toHaveBeenCalledTimes(1);
    expect(deleteImpl).toHaveBeenCalledWith({ id: 'p1', confirmInUse: true });
    expect(appAlert).not.toHaveBeenCalled();
  });

  it('an unpublished playlist: "not published anywhere", and the delete goes WITHOUT the confirmation', async () => {
    await remove('Fall Fundraiser');
    await waitFor(() => expect(deleteImpl).toHaveBeenCalled());
    expect(appConfirm.mock.calls[0][0]).toMatchObject({ title: 'Delete “Fall Fundraiser”?', confirmLabel: 'Delete playlist' });
    expect(deleteImpl).toHaveBeenCalledWith({ id: 'p2', confirmInUse: false });
  });

  it('cancelling the warning sends nothing', async () => {
    appConfirm.mockResolvedValue(false);
    await remove('Member Promotions');
    await waitFor(() => expect(appConfirm).toHaveBeenCalled());
    expect(deleteImpl).not.toHaveBeenCalled();
  });

  it('the server finds it published after all: the published warning with the SERVER numbers, then — only if confirmed — the confirmation', async () => {
    deleteImpl = jest.fn()
      .mockRejectedValueOnce(published409({ rules: 4, screens: 12, locations: 4, copies: 3 }))
      .mockResolvedValueOnce({ deleted: true });
    await remove('Fall Fundraiser');
    await waitFor(() => expect(deleteImpl).toHaveBeenCalledTimes(2));
    expect(appConfirm).toHaveBeenCalledTimes(2);
    const second = appConfirm.mock.calls[1][0];
    expect(second).toMatchObject({
      title: 'Delete “Fall Fundraiser”?',
      confirmLabel: 'Delete playlist',
      tone: 'danger',
    });
    expect(second.message).toContain('12 screens and 3 other locations');
    expect(second.message).toMatch(/3 other locations/);
    expect(deleteImpl.mock.calls.map(([arg]) => arg)).toEqual([
      { id: 'p2', confirmInUse: false },
      { id: 'p2', confirmInUse: true },
    ]);
    expect(appAlert).not.toHaveBeenCalled();
  });

  it('declining the server-numbers warning keeps the playlist: no second delete', async () => {
    appConfirm.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    deleteImpl = jest.fn().mockRejectedValueOnce(published409({ rules: 0, screens: 0, locations: 2, copies: 1 }));
    await remove('Fall Fundraiser');
    await waitFor(() => expect(appConfirm).toHaveBeenCalledTimes(2));
    expect(deleteImpl).toHaveBeenCalledTimes(1);
    expect(appAlert).not.toHaveBeenCalled();
  });

  it('a 409 PLAYLIST_PUBLISHED with no reach: the server sentence, and no confirmed retry', async () => {
    deleteImpl = jest.fn().mockRejectedValueOnce(published409());
    await remove('Fall Fundraiser');
    await waitFor(() => expect(appAlert).toHaveBeenCalled());
    expect(appAlert.mock.calls[0][0]).toMatchObject({
      title: "Couldn't delete the playlist",
      message: expect.stringContaining('so it was not deleted'),
    });
    expect(appConfirm).toHaveBeenCalledTimes(1);
    expect(deleteImpl).toHaveBeenCalledTimes(1);
  });

  it('an emergency refusal of the CONFIRMED delete is reported, never answered with another confirmation', async () => {
    deleteImpl = jest.fn().mockRejectedValueOnce(
      Object.assign(new Error('This playlist is emergency content.'), { status: 409, code: 'PLAYLIST_IN_EMERGENCY_USE' }),
    );
    await remove('Member Promotions');
    await waitFor(() => expect(appAlert).toHaveBeenCalled());
    expect(appAlert.mock.calls[0][0]).toMatchObject({ title: "Couldn't delete the playlist", message: 'This playlist is emergency content.' });
    expect(appConfirm).toHaveBeenCalledTimes(1);
    expect(deleteImpl).toHaveBeenCalledTimes(1);
  });

  it('a failure of the second, confirmed delete is reported', async () => {
    deleteImpl = jest.fn()
      .mockRejectedValueOnce(published409({ rules: 1, screens: 1, locations: 2, copies: 1 }))
      .mockRejectedValueOnce(Object.assign(new Error('Network down'), { status: 503 }));
    await remove('Fall Fundraiser');
    await waitFor(() => expect(appAlert).toHaveBeenCalled());
    expect(appAlert.mock.calls[0][0]).toMatchObject({ title: "Couldn't delete the playlist", message: 'Network down' });
    expect(deleteImpl).toHaveBeenCalledTimes(2);
  });
});


// ─────────────────────────────────────────────────────────────────────
// Removing several at once (Greg, 2026-09-28)
// ─────────────────────────────────────────────────────────────────────
describe('removing SEVERAL playlists at once — through the real page', () => {
  function checkRow(name: string) {
    const row = screen.getAllByTestId('playlist-card-v2').find((r) => r.textContent?.includes(name));
    if (!row) throw new Error(`no row for ${name}`);
    fireEvent.click(within(row).getByRole('checkbox', { name: `Select ${name}` }));
  }
  async function clickBulkRemove() {
    await act(async () => {
      fireEvent.click(within(screen.getByTestId('playlists-selection')).getByTestId('bulk-delete'));
    });
  }

  it('one confirmation that says what will go, then ONE batch — published ids flagged for the server\'s confirmation', async () => {
    render(<PlaylistsPage />);
    checkRow('Member Promotions'); // published: it has a rule
    checkRow('Fall Fundraiser'); // not published
    expect(within(screen.getByTestId('playlists-selection')).getByTestId('bulk-count')).toHaveTextContent('2 selected');
    await clickBulkRemove();

    expect(appConfirm).toHaveBeenCalledTimes(1);
    const dialog = appConfirm.mock.calls[0][0];
    expect(dialog).toMatchObject({ title: 'Delete 2 playlists?', confirmLabel: 'Delete 2 playlists', tone: 'danger' });
    expect(dialog.message).toContain('• Member Promotions');
    expect(dialog.message).toContain('• Fall Fundraiser');
    expect(dialog.message).toContain('1 of them is published');

    await waitFor(() => expect(batchImpl).toHaveBeenCalledTimes(1));
    const arg = batchImpl.mock.calls[0][0];
    expect(arg.rows.map((r) => r.id).sort()).toEqual(['p1', 'p2']);
    expect([...arg.inUseIds]).toEqual(['p1']); // ONLY the one the dialog called published
    expect(deleteImpl).not.toHaveBeenCalled(); // never the per-playlist path
    expect(appAlert).not.toHaveBeenCalled(); // everything went: nothing to report
  });

  it('does not hold the screen while the deletes run: the bar is free again with the batch still pending', async () => {
    // Greg, 2026-09-28: "it takes like 15 seconds to delete 12 playlist … finish in the background".
    let finish: (v: unknown) => void = () => {};
    batchImpl.mockImplementation(() => new Promise((res) => { finish = res; }));
    render(<PlaylistsPage />);
    checkRow('Member Promotions');
    checkRow('Fall Fundraiser');
    await clickBulkRemove();
    await waitFor(() => expect(batchImpl).toHaveBeenCalledTimes(1));
    // The batch has NOT finished; the handler already has.
    expect(within(screen.getByTestId('playlists-selection')).getByTestId('bulk-delete')).not.toBeDisabled();
    expect(within(screen.getByTestId('playlists-selection')).getByTestId('bulk-delete')).toHaveTextContent('Delete 2');
    expect(appAlert).not.toHaveBeenCalled();
    // …and when it does finish with a failure, the failure is still reported.
    await act(async () => {
      finish({ removed: ['p1'], failed: [{ id: 'p2', name: 'Fall Fundraiser', reason: 'the server said no', becamePublished: false }] });
    });
    await waitFor(() => expect(appAlert).toHaveBeenCalledTimes(1));
    expect(appAlert.mock.calls[0][0]).toMatchObject({ title: 'Deleted 1 of 2 playlists' });
  });

  it('cancelling the confirmation deletes nothing and keeps the selection', async () => {
    appConfirm.mockResolvedValue(false);
    render(<PlaylistsPage />);
    checkRow('Member Promotions');
    checkRow('Fall Fundraiser');
    await clickBulkRemove();
    expect(batchImpl).not.toHaveBeenCalled();
    expect(within(screen.getByTestId('playlists-selection')).getByTestId('bulk-count')).toHaveTextContent('2 selected');
  });

  it('when some could not be removed, says how many went and names each that did not', async () => {
    batchImpl.mockResolvedValue({
      removed: ['p1'],
      failed: [{ id: 'p2', name: 'Fall Fundraiser', reason: "it's published, so delete it on its own", becamePublished: true }],
    });
    render(<PlaylistsPage />);
    checkRow('Member Promotions');
    checkRow('Fall Fundraiser');
    await clickBulkRemove();
    await waitFor(() => expect(appAlert).toHaveBeenCalledTimes(1));
    expect(appAlert.mock.calls[0][0]).toMatchObject({ title: 'Deleted 1 of 2 playlists', tone: 'warn' });
    expect(appAlert.mock.calls[0][0].message).toContain("• Fall Fundraiser — it's published, so delete it on its own");
  });

  it('ONE checked playlist reads exactly like removing it from its own menu', async () => {
    render(<PlaylistsPage />);
    checkRow('Fall Fundraiser');
    await clickBulkRemove();
    await waitFor(() => expect(deleteImpl).toHaveBeenCalled());
    expect(appConfirm.mock.calls[0][0]).toMatchObject({ title: 'Delete “Fall Fundraiser”?', confirmLabel: 'Delete playlist' });
    expect(deleteImpl).toHaveBeenCalledWith({ id: 'p2', confirmInUse: false });
    expect(batchImpl).not.toHaveBeenCalled();
  });
});

// Deleting a playlist put playlists back on two screens that had been replaced
// weeks before, and the dialog spoke only of the ones it left (2026-12-26).
describe('the dialog says what plays there next', () => {
  const ANSWER = {
    places: [
      { name: 'Lobby', next: 'nothing' },
      { name: 'Hall', next: 'nothing', group: true },
      { name: 'Counter', next: 'limited', playlist: 'Breakfast', others: 0, when: { startTime: '2026-01-01T00:00:00Z', timeStart: '06:00', timeEnd: '10:00' } },
      { name: 'G43', next: 'back', playlist: 'Red poster', when: { startTime: '2026-01-01T00:00:00Z' } },
      { name: 'Dining room', next: 'back', screens: 2, empty: 1 },
    ],
    more: 7,
    copies: 2,
  };
  const TODAY = "It will be removed from 1 screen. This can't be undone.";
  const message = () => appConfirm.mock.calls[0][0].message as string;

  it('per screen, below the sentence it always had', async () => {
    apiFetch.mockResolvedValue(ANSWER);
    await remove('Member Promotions');
    expect(message().split('\n')).toEqual([
      TODAY,
      '',
      '• Lobby: nothing else to play',
      '• Hall: nothing else is scheduled for this group',
      '• Counter: only “Breakfast” is still scheduled (6:00 AM–10:00 AM)',
      '• G43: “Red poster” comes back',
      '• Dining room: 2 screens go back to their own playlists, 1 stays empty',
      '…and 7 more',
      '• At 2 other locations, the playlist that played before comes back where nothing else is scheduled.',
    ]);
    expect(apiFetch).toHaveBeenCalledTimes(1);
    expect(apiFetch.mock.calls[0][0]).toBe('/playlists/p1/removal');
    await waitFor(() => expect(deleteImpl).toHaveBeenCalledWith({ id: 'p1', confirmInUse: true }));
  });

  it('where something else plays on there is nothing to add', async () => {
    apiFetch.mockResolvedValue({ places: [], more: 0, copies: 0 });
    await remove('Member Promotions');
    expect(message()).toBe(TODAY);
  });

  it('a playlist that is on no screen asks nothing', async () => {
    await remove('Fall Fundraiser');
    expect(appConfirm).toHaveBeenCalledTimes(1);
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it.each([
    ['an older server', () => Promise.reject(Object.assign(new Error('Not found'), { status: 404 }))],
    ['an answer that is none', () => Promise.resolve({ error: 'x' })],
  ])('%s: the sentence it always had, and the delete works', async (_what, answer) => {
    apiFetch.mockImplementation(answer);
    await remove('Member Promotions');
    expect(message()).toBe(TODAY);
    await waitFor(() => expect(deleteImpl).toHaveBeenCalled());
  });

  it('waits two seconds for the answer, opens once, and then without it', async () => {
    jest.useFakeTimers();
    try {
      apiFetch.mockReturnValue(new Promise(() => {}));
      await remove('Member Promotions');
      await act(async () => { jest.advanceTimersByTime(1900); });
      expect(appConfirm).not.toHaveBeenCalled();
      // Impatient: asked again while it waits.
      const card = screen.getAllByTestId('playlist-card-v2').find((r) => r.textContent?.includes('Member Promotions'))!;
      fireEvent.click(within(card).getByRole('button', { name: 'More actions for Member Promotions' }));
      await act(async () => { fireEvent.click(screen.getByRole('menuitem', { name: 'Delete playlist' })); });
      await act(async () => { jest.advanceTimersByTime(2100); });
      expect(appConfirm).toHaveBeenCalledTimes(1);
      expect(message()).toBe(TODAY);
    } finally { jest.useRealTimers(); }
  });

  it('also when only the server knew that it is published', async () => {
    deleteImpl = jest.fn()
      .mockRejectedValueOnce(published409({ rules: 1, screens: 1, locations: 1, copies: 0 }))
      .mockResolvedValue({ deleted: true });
    apiFetch.mockResolvedValue({ places: [{ name: 'Lobby', next: 'back', playlist: 'Red poster' }], more: 0, copies: 0 });
    await remove('Fall Fundraiser');
    await waitFor(() => expect(appConfirm).toHaveBeenCalledTimes(2));
    expect(appConfirm.mock.calls[1][0].message).toBe(`${TODAY}\n\n• Lobby: “Red poster” comes back`);
  });

  it('several at once: one sentence, and no question per playlist', async () => {
    render(<PlaylistsPage />);
    for (const name of ['Member Promotions', 'Fall Fundraiser']) {
      fireEvent.click(screen.getAllByRole('checkbox', { name: `Select ${name}` })[0]);
    }
    await act(async () => { fireEvent.click(screen.getByTestId('bulk-delete')); });
    expect(message()).toContain("This can't be undone. Where nothing else is scheduled, the playlist that played before comes back.");
    expect(apiFetch).not.toHaveBeenCalled();
  });
});
