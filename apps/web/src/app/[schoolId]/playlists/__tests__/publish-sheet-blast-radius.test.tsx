/**
 * The playlist-detail "Publish to Screens" bottom sheet — reached from the
 * Schedules tab's "Add Schedule" — mounted for real.
 *
 * Its target list mixes "Lobby Wall (Entire Group)" rows with individual
 * screen rows, so "3 selected" could mean 3 screens or 300. These assertions
 * are against the operator's actual DOM:
 *
 *   A. ticking a whole group reports the resolved reach + the real names
 *   B. a windowed schedule with zero days DISABLES both Publish and Save,
 *      and says why (live-test finding P7)
 *   C. so do dates that hold none of the days picked (first customer
 *      rehearsal, 2026-12-25: a Saturday special on Monday to Friday)
 *
 * The unsaved-changes guard (confirmDiscardChanges + beforeunload) is left
 * exactly as-is by this wave; `appConfirm` stays mocked to "yes" here so the
 * navigation into the detail view isn't what's under test.
 */

import * as React from 'react';
import { render, screen as rtl, fireEvent, act, within } from '@testing-library/react';

const SCREENS = [
  { id: 's1', name: 'Lobby North', status: 'ONLINE', screenGroupId: 'g1' },
  { id: 's2', name: 'Lobby South', status: 'OFFLINE', screenGroupId: 'g1' },
  { id: 's3', name: 'Cafeteria', status: 'ONLINE', screenGroupId: 'g1' },
  { id: 's9', name: 'Gym Ribbon', status: 'ONLINE', screenGroupId: null },
];
const GROUPS = [{ id: 'g1', name: 'Lobby Wall', screens: SCREENS.slice(0, 3) }];
const PLAYLISTS = [{ id: 'p1', name: 'Fall Assembly', items: [], isActive: true }];

const query = (data: unknown) => () => ({ data, isLoading: false, isError: false, refetch: jest.fn() });
const mutation = () => ({ mutateAsync: jest.fn().mockResolvedValue({ id: 'x' }), isPending: false });

jest.mock('@/hooks/use-api', () => ({
  usePlaylists: query(PLAYLISTS),
  useAssets: query([]),
  useAssetFolders: query([]),
  useScreenGroups: query(GROUPS),
  useSchedules: query([]),
  useScreens: query(SCREENS),
  useTemplates: query([]),
  useTenant: query(undefined),
  useUsers: query([]),
  useFleet: query({ root: null, locations: [], stats: { total: 0, online: 0, offline: 0, locationCount: 0 }, screens: [] }),
  useFleetOperations: query(undefined),
  useCreatePlaylist: mutation,
  useDeletePlaylist: mutation,
  useReorderPlaylistItems: mutation,
  useCreateSchedule: mutation,
  // Reached through the classic page's mounted PlaylistCreateWizard, which now
  // calls this for the sync option on its screen step.
  useSetPlaylistSync: mutation,
  useDeleteSchedule: mutation,
  useToggleSchedule: mutation,
  useUpdateSchedule: mutation,
  useSetPlaylistActive: mutation,
  useCreateSubmission: mutation,
  // Mounted (but inert) by the page's HQ modal.
  usePublishToFleet: () => ({ mutateAsync: jest.fn(), isPending: false, isError: false, reset: jest.fn() }),
  // 2026-09-16 — the create wizard offers "same on both sides / different per
  // side" for a double-sided display. No screen in this fixture has a second
  // side, so it never fires; the hook only has to exist for the mount.
  useSetScreenFaceMode: () => ({ mutate: jest.fn(), isPending: false }),
}));
jest.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: jest.fn(), refetchQueries: jest.fn() }),
}));
jest.mock('@/components/ui/app-dialog', () => ({
  appConfirm: jest.fn().mockResolvedValue(true),
  appAlert: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@/hooks/use-overlay-lock', () => ({ useOverlayLock: () => {} }));
jest.mock('@/store/ui-store', () => ({
  useUIStore: (sel: (s: unknown) => unknown) =>
    sel({ user: { role: 'SCHOOL_ADMIN', id: 'u1' }, tenant: { id: 't1' } }),
}));

// ts-jest hoists the jest.mock calls above this import, so the page sees the
// stubs. The page itself is the REAL one under test.
// Points at the CLASSIC page deliberately. These two suites guard behaviour
// that lives in ./ClassicPlaylistsPage.tsx (the pre-v1 library rows + the
// publish sheet's blast radius), which the Operations v1 rebuild preserved
// rather than rewrote — ../page is now the v1/classic switcher.
import PlaylistsPage from '../ClassicPlaylistsPage';

async function openPublishSheet() {
  render(<PlaylistsPage />);
  // Dashboard → detail view (handleSelect is async through appConfirm).
  await act(async () => {
    fireEvent.click(rtl.getByRole('button', { name: 'Open playlist Fall Assembly' }));
  });
  // The header "Publish" button is GONE (Greg, 2026-09-16: "we can get rid of
  // the publish button and just keep the Pause/Active button"). Publishing is
  // the Schedules tab's job now, and its "Add Schedule" opens THIS sheet with
  // the same fresh defaults the header button used to set. That is the door
  // the operator has, so it is the door this suite comes through.
  await act(async () => {
    fireEvent.click(rtl.getByRole('button', { name: 'Schedules' }));
  });
  await act(async () => {
    fireEvent.click(rtl.getByRole('button', { name: /Add Schedule/ }));
  });
  return within(rtl.getByRole('dialog', { name: 'Publish to Screens' }));
}

describe('Publish to Screens sheet — blast radius', () => {
  it('A. ticking a whole group reports the resolved reach and names', async () => {
    const sheet = await openPublishSheet();

    // Nothing ticked yet.
    expect(sheet.getByText('Publishes to 0 screens')).toBeInTheDocument();

    fireEvent.click(sheet.getByText('Lobby Wall (Entire Group)'));

    expect(sheet.getByText('Publishes to 3 screens across 1 group')).toBeInTheDocument();
    expect(sheet.getByText('Lobby North · Lobby South · Cafeteria')).toBeInTheDocument();
    expect(sheet.getByRole('button', { name: /^Publish$/ })).not.toBeDisabled();
  });

  it('B. a windowed schedule with zero days blocks Publish AND Save (P7)', async () => {
    const sheet = await openPublishSheet();
    fireEvent.click(sheet.getByText('Lobby Wall (Entire Group)'));

    // Switch to a day/time window: every day is picked. Then clear them all.
    fireEvent.click(sheet.getByRole('button', { name: 'Scheduled' }));
    for (const d of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']) {
      fireEvent.click(sheet.getByRole('button', { name: d, pressed: true }));
    }

    expect(sheet.getByText(/would run on zero days/)).toBeInTheDocument();
    expect(sheet.getByRole('alert')).toHaveTextContent(/Pick at least one day above/);
    expect(sheet.getByRole('button', { name: /^Publish$/ })).toBeDisabled();
    expect(sheet.getByRole('button', { name: /^Save$/ })).toBeDisabled();

    // Pick one day back → both buttons live again.
    fireEvent.click(sheet.getByRole('button', { name: 'Wed' }));
    expect(sheet.queryByRole('alert')).not.toBeInTheDocument();
    expect(sheet.getByRole('button', { name: /^Publish$/ })).not.toBeDisabled();
    expect(sheet.getByRole('button', { name: /^Save$/ })).not.toBeDisabled();
  });

  it('C. a Saturday on weekdays only blocks both, naming the day once where it is picked and once at the buttons', async () => {
    const sheet = await openPublishSheet();
    fireEvent.click(sheet.getByText('Lobby Wall (Entire Group)'));
    fireEvent.click(sheet.getByRole('button', { name: 'Scheduled' }));
    for (const d of ['Sat', 'Sun']) fireEvent.click(sheet.getByRole('button', { name: d, pressed: true }));
    const saturday = new Date(new Date().getFullYear() + 1, 0, 1);
    while (saturday.getDay() !== 6) saturday.setDate(saturday.getDate() + 1);
    for (const id of ['swf-date-start', 'swf-date-end']) {
      const input = document.getElementById(id) as HTMLInputElement;
      fireEvent.change(input, { target: { value: `1/${saturday.getDate()}/${saturday.getFullYear()}` } });
      fireEvent.blur(input);
    }

    const words = /This will not appear on any screen: Sat, Jan \d+, \d{4} is not one of the days picked/;
    for (const alert of sheet.getAllByRole('alert')) expect(alert).toHaveTextContent(words);
    expect(sheet.getAllByText(words)).toHaveLength(2);
    expect(sheet.getByRole('button', { name: /^Publish$/ })).toBeDisabled();
    expect(sheet.getByRole('button', { name: /^Save$/ })).toBeDisabled();

    // "Always" plays at once and has no dates: nothing left to block.
    fireEvent.click(sheet.getByRole('button', { name: /^Always/ }));
    expect(sheet.queryByRole('alert')).not.toBeInTheDocument();
    expect(sheet.getByRole('button', { name: /^Publish$/ })).not.toBeDisabled();
    fireEvent.click(sheet.getByRole('button', { name: 'Scheduled' }));
    expect(sheet.getByRole('button', { name: /^Publish$/ })).toBeDisabled();

    fireEvent.click(sheet.getByRole('button', { name: 'Sat' }));
    expect(sheet.queryByRole('alert')).not.toBeInTheDocument();
    expect(sheet.getByRole('button', { name: /^Publish$/ })).not.toBeDisabled();
  });
});
