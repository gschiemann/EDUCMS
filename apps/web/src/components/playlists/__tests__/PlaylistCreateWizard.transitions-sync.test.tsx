/**
 * The new-playlist wizard, 2026-12-11 — two things Greg asked about.
 *
 * 1. Image transitions are chosen while building the playlist: a playlist
 *    default for every image plus a per-image override, written to the field
 *    the player already reads (PlaylistItem.transitionType). A VIDEO is never
 *    offered one and never gets one written — the player cuts videos.
 * 2. "Keep screens in sync" ticked on the screen step reaches the server
 *    (PUT /playlists/:id/sync with sync:true for the playlist just created),
 *    and when that call fails the operator is TOLD — it used to end at a
 *    console.error, which reads exactly like "I forgot to tick it".
 */

import * as React from 'react';
import { render, screen as rtl, fireEvent, waitFor, within } from '@testing-library/react';

const SCREENS = [{ id: 's1', name: 'Lobby North', status: 'ONLINE' }];
const ASSETS = [
  { id: 'a1', originalName: 'Welcome.png', title: 'Welcome', mimeType: 'image/png', fileUrl: '/u/a1.png', folderId: null },
  { id: 'a2', originalName: 'Menu.png', title: 'Menu', mimeType: 'image/png', fileUrl: '/u/a2.png', folderId: null },
  { id: 'v1', originalName: 'Clip.mp4', title: 'Clip', mimeType: 'video/mp4', fileUrl: '/u/v1.mp4', folderId: null },
  { id: 'm1', originalName: 'Song.mp3', title: 'Song', mimeType: 'audio/mpeg', fileUrl: '/u/m1.mp3', folderId: null },
];

const saveItemsSpy = jest.fn().mockResolvedValue({});
const setSyncSpy = jest.fn().mockResolvedValue({ id: 'p-new', syncPlayback: true });
const createPlaylistSpy = jest.fn().mockResolvedValue({ id: 'p-new', name: 'Lobby Loop' });
const noopMutation = () => ({ mutateAsync: jest.fn().mockResolvedValue({ id: 'new' }), isPending: false });
let role = 'SCHOOL_ADMIN';

jest.mock('@/hooks/use-api', () => ({
  useFleetOperations: () => ({ data: undefined, isLoading: false }),
  usePublishToFleet: () => ({ mutateAsync: jest.fn(), isPending: false }),
  useAssets: () => ({ data: ASSETS }),
  useAssetFolders: () => ({ data: [] }),
  useTemplates: () => ({ data: [] }),
  useScreens: () => ({ data: SCREENS }),
  useScreenGroups: () => ({ data: [] }),
  useCreatePlaylist: () => ({ mutateAsync: createPlaylistSpy, isPending: false }),
  useReorderPlaylistItems: () => ({ mutateAsync: saveItemsSpy, isPending: false }),
  useCreateSchedule: () => ({ mutateAsync: jest.fn().mockResolvedValue({ id: 'sched' }), isPending: false }),
  useCreateSubmission: noopMutation,
  useSetPlaylistSync: () => ({ mutateAsync: setSyncSpy, isPending: false }),
  // This suite mocks use-api wholesale: every hook the wizard calls is listed.
  useSetScreenFaceMode: noopMutation,
}));
jest.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: jest.fn(), refetchQueries: jest.fn() }),
}));
const appAlertMock = jest.fn().mockResolvedValue(undefined);
jest.mock('@/components/ui/app-dialog', () => ({
  appConfirm: jest.fn().mockResolvedValue(true),
  appChoose: jest.fn().mockResolvedValue('confirm'),
  appAlert: (...a: unknown[]) => appAlertMock(...a),
}));
jest.mock('@/hooks/use-overlay-lock', () => ({ useOverlayLock: () => {} }));
jest.mock('@/store/ui-store', () => ({
  useUIStore: (sel: (s: unknown) => unknown) => sel({ user: { role } }),
}));

import { PlaylistCreateWizard, SelectedMediaDrawer } from '../PlaylistCreateWizard';
import { readyKnown } from '@/components/playlists/v1/replacingRules';

// Five wizard steps per case; the first case also pays the module warm-up, which
// on a shared CI runner can pass jest's 5 s default.
jest.setTimeout(30_000);

function openToMedia() {
  render(<PlaylistCreateWizard open onClose={() => {}} onCreated={() => {}} playlists={readyKnown([])} allSchedules={readyKnown([])} />);
  fireEvent.change(rtl.getByPlaceholderText(/e\.g\.|name/i), { target: { value: 'Lobby Loop' } });
  fireEvent.click(rtl.getByText('Media Playlist'));
  fireEvent.click(rtl.getByRole('button', { name: /^Next/ }));
  fireEvent.click(rtl.getByText('Welcome.png'));
  fireEvent.click(rtl.getByText('Menu.png'));
  fireEvent.click(rtl.getByText('Clip.mp4'));
}

function toScreensAndCreate(opts: { sync: boolean }) {
  fireEvent.click(rtl.getByRole('button', { name: /^\d*\s*Next/ }));
  fireEvent.click(rtl.getByText('Lobby North'));
  if (opts.sync) fireEvent.click(rtl.getByRole('switch', { name: 'Keep screens in sync' }));
  fireEvent.click(rtl.getByRole('button', { name: /^Next/ }));
  fireEvent.click(rtl.getByRole('button', { name: /^Next/ }));
  fireEvent.click(rtl.getByRole('button', { name: /Create Playlist/ }));
}

beforeEach(() => {
  role = 'SCHOOL_ADMIN';
  saveItemsSpy.mockClear();
  setSyncSpy.mockReset();
  setSyncSpy.mockResolvedValue({ id: 'p-new', syncPlayback: true });
  createPlaylistSpy.mockClear();
  appAlertMock.mockClear();
});

describe('audio is not offered to a playlist (a screen skips it)', () => {
  it('the media step lists no audio file and has no Audio tab', () => {
    openToMedia();
    expect(rtl.queryByText('Song.mp3')).toBeNull();
    expect(rtl.queryByRole('tab', { name: 'Audio' })).toBeNull();
    expect(rtl.getByRole('tab', { name: 'Videos' })).toBeTruthy();
  });
});

describe('image transitions in the wizard', () => {
  it('the playlist default goes on every image, a row can override it, and the video gets none', async () => {
    openToMedia();
    fireEvent.change(rtl.getByLabelText('Image transition'), { target: { value: 'SLIDE_LEFT' } });
    fireEvent.change(rtl.getByLabelText('Transition for Menu.png'), { target: { value: 'NONE' } });
    // No transition control is offered on the video row.
    expect(rtl.queryByLabelText('Transition for Clip.mp4')).toBeNull();
    toScreensAndCreate({ sync: false });

    await waitFor(() => expect(saveItemsSpy).toHaveBeenCalled());
    const items = saveItemsSpy.mock.calls[0][0].items as Array<{ assetId: string; transitionType: string | null }>;
    expect(Object.fromEntries(items.map((i) => [i.assetId, i.transitionType]))).toEqual({
      a1: 'SLIDE_LEFT',
      a2: 'NONE',
      v1: null,
    });
  });

  it('left alone, images save the player default (Fade)', async () => {
    openToMedia();
    toScreensAndCreate({ sync: false });
    await waitFor(() => expect(saveItemsSpy).toHaveBeenCalled());
    const items = saveItemsSpy.mock.calls[0][0].items as Array<{ assetId: string; transitionType: string | null }>;
    expect(items.find((i) => i.assetId === 'a1')?.transitionType).toBe('FADE');
    expect(items.find((i) => i.assetId === 'v1')?.transitionType).toBeNull();
  });

  it('changing the default re-applies it to every image, clearing row overrides', () => {
    openToMedia();
    fireEvent.change(rtl.getByLabelText('Transition for Menu.png'), { target: { value: 'NONE' } });
    fireEvent.change(rtl.getByLabelText('Image transition'), { target: { value: 'SLIDE_UP' } });
    expect((rtl.getByLabelText('Transition for Menu.png') as HTMLSelectElement).value).toBe('SLIDE_UP');
    expect((rtl.getByLabelText('Transition for Welcome.png') as HTMLSelectElement).value).toBe('SLIDE_UP');
  });

  it('a videos-only selection shows no transition controls at all', () => {
    render(
      <SelectedMediaDrawer
        items={[{ assetId: 'v1', durationMs: 30_000 }]}
        allAssets={ASSETS}
        onReorder={jest.fn()}
        onRemove={jest.fn()}
        onDuration={jest.fn()}
        onSetAll={jest.fn()}
        imageTransition="FADE"
        onImageTransition={jest.fn()}
        onItemTransition={jest.fn()}
      />,
    );
    expect(rtl.queryByTestId('wizard-image-transition')).toBeNull();
    expect(rtl.queryByRole('combobox')).toBeNull();
  });
});

describe('keep screens in sync at creation', () => {
  it('ticked → PUT sync:true for the playlist just created', async () => {
    openToMedia();
    toScreensAndCreate({ sync: true });
    await waitFor(() => expect(setSyncSpy).toHaveBeenCalledWith({ id: 'p-new', sync: true }));
    expect(appAlertMock).not.toHaveBeenCalled();
  });

  it('not ticked → no sync call (negative control)', async () => {
    openToMedia();
    toScreensAndCreate({ sync: false });
    await waitFor(() => expect(saveItemsSpy).toHaveBeenCalled());
    expect(setSyncSpy).not.toHaveBeenCalled();
  });

  it('a failed sync save is said out loud; the playlist is still created', async () => {
    setSyncSpy.mockRejectedValue(new Error('403'));
    const quiet = jest.spyOn(console, 'error').mockImplementation(() => {});
    openToMedia();
    toScreensAndCreate({ sync: true });
    await waitFor(() => expect(appAlertMock).toHaveBeenCalled());
    const alert = appAlertMock.mock.calls[0][0] as { title: string; message: string; tone: string };
    expect(alert.title).toBe('Keep screens in sync didn’t save');
    expect(alert.message).toContain('Lobby Loop');
    expect(alert.tone).toBe('warn');
    expect(saveItemsSpy).toHaveBeenCalled();
    quiet.mockRestore();
  });

  it('an Editor is not offered the switch (the sync route is admin-only)', () => {
    role = 'CONTRIBUTOR';
    openToMedia();
    fireEvent.click(rtl.getByRole('button', { name: /^\d*\s*Next/ }));
    fireEvent.click(rtl.getByText('Lobby North'));
    const dialog = rtl.getByText('Lobby North').closest('[role="dialog"]') ?? document.body;
    expect(within(dialog as HTMLElement).queryByRole('switch', { name: 'Keep screens in sync' })).toBeNull();
  });
});
