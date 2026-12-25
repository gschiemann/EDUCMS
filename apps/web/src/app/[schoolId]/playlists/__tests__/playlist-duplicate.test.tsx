/**
 * Duplicating a playlist from the library. The copy must carry every item,
 * template slides included, and a copy whose items cannot be saved must not be
 * left behind empty.
 */

import * as React from 'react';
import { render, screen, fireEvent, act, waitFor, within } from '@testing-library/react';
import { PlaylistReorderItemsSchema } from '@cms/api-types';

const PLAYLISTS = [
  {
    id: 'p1', name: 'Member Promotions',
    items: [
      { id: 'i1', assetId: 'a1', templateId: null, durationMs: 8000, sequenceOrder: 0, daysOfWeek: 'Mon,Tue', timeStart: '08:00', timeEnd: '12:00', transitionType: 'SLIDE', muted: false, asset: { originalName: 'clip.mp4', mimeType: 'video/mp4' } },
      { id: 'i2', assetId: null, templateId: 't1', durationMs: 15000, sequenceOrder: 1, daysOfWeek: null, timeStart: null, timeEnd: null, transitionType: 'FADE', muted: true, template: { id: 't1', name: 'Welcome' } },
    ],
    updatedAt: new Date().toISOString(),
  },
];
const createPlaylist = jest.fn();
const saveItems = jest.fn();
const deletePlaylist = jest.fn();
const push = jest.fn();

const query = (data: unknown) => () => ({ data, isLoading: false, isError: false, isFetched: true, refetch: jest.fn() });
const mutation = () => ({ mutateAsync: jest.fn().mockResolvedValue({ id: 'new' }), mutate: jest.fn(), isPending: false });

jest.mock('@/hooks/use-api', () => ({
  usePlaylists: query(PLAYLISTS),
  useSchedules: query([]),
  useSetPlaylistActive: mutation,
  useScreens: query([]),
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
  useSetPlaylistScreenActive: mutation,
  useUpdateSchedule: mutation,
  useToggleSchedule: mutation,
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
}));
jest.mock('@/components/playlists/PlaylistCreateWizard', () => ({ PlaylistCreateWizard: () => null }));
jest.mock('@/components/playlists/PublishToLocationsModal', () => ({ PublishToLocationsModal: () => null }));
jest.mock('@/components/playlists/PlaylistPreviewThumb', () => ({ PlaylistPreviewThumb: () => <div data-testid="thumb" /> }));

import PlaylistsPage from '../page';

async function duplicate() {
  render(<PlaylistsPage />);
  const row = screen.getAllByTestId('playlist-card-v2')[0];
  fireEvent.click(within(row).getByRole('button', { name: 'More actions for Member Promotions' }));
  await act(async () => {
    fireEvent.click(within(screen.getByRole('menu', { name: 'More actions for Member Promotions' })).getByRole('menuitem', { name: /duplicate/i }));
  });
}

beforeEach(() => {
  createPlaylist.mockReset().mockResolvedValue({ id: 'copy' });
  saveItems.mockReset().mockResolvedValue({});
  deletePlaylist.mockReset().mockResolvedValue({ deleted: true });
  push.mockReset();
  appAlert.mockReset().mockResolvedValue(undefined);
});

describe('duplicating a playlist', () => {
  it('sends template slides by templateId and keeps every per-item setting, in a body the API accepts', async () => {
    await duplicate();
    await waitFor(() => expect(saveItems).toHaveBeenCalled());
    const sent = saveItems.mock.calls[0][0];
    expect(PlaylistReorderItemsSchema.safeParse({ items: sent.items }).success).toBe(true);
    expect(sent.items).toEqual([
      { assetId: 'a1', durationMs: 8000, sequenceOrder: 0, daysOfWeek: 'Mon,Tue', timeStart: '08:00', timeEnd: '12:00', transitionType: 'SLIDE', muted: false },
      { templateId: 't1', durationMs: 15000, sequenceOrder: 1, daysOfWeek: null, timeStart: null, timeEnd: null, transitionType: 'FADE', muted: true },
    ]);
    expect(deletePlaylist).not.toHaveBeenCalled();
    expect(push).toHaveBeenCalledWith('/demo/playlists/copy');
  });

  it('removes the empty copy when its items cannot be saved, and says so', async () => {
    saveItems.mockRejectedValue(new Error('Nope'));
    await duplicate();
    await waitFor(() => expect(appAlert).toHaveBeenCalled());
    expect(deletePlaylist).toHaveBeenCalledWith({ id: 'copy', confirmInUse: false });
    expect(push).not.toHaveBeenCalled();
  });
});
