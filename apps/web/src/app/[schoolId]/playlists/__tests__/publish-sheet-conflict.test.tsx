/**
 * The Publish to Screens sheet — THE OTHER DOOR onto "one screen, two
 * playlists".
 *
 * Greg, minutes after the Add-screens dialog got this warning: "i was just able
 * to add a screen to a playlist that was already in another playlist...did that
 * fix hit yet?" It had not shipped — and it would not have caught him anyway,
 * because this sheet creates schedules by a different path and I had guarded
 * only the dialog and the on/off toggle.
 *
 * FOUR surfaces create schedules. Closing one and calling the job done is how a
 * fix gets reported as shipped while the operator keeps hitting the bug, so
 * each door gets its own mounted test with its own negative control.
 *
 * Fixture shape:
 *   p1 "Fall Assembly"  — the playlist being published (has an item so the
 *                         sheet's Publish button is reachable).
 *   p2 "Kings Portrait" — ACTIVE on Cafeteria (s3) and on Gym Ribbon (s9).
 * Publishing p1 to Cafeteria must warn about p2 on Cafeteria ONLY; its Gym
 * Ribbon rule is not ours to touch.
 *   p2's daily LUNCH on Lobby South (s2) is there for the dated specials.
 */

import * as React from 'react';
import { render, screen as rtl, fireEvent, act, waitFor, within } from '@testing-library/react';

const SCREENS = [
  { id: 's1', name: 'Lobby North', status: 'ONLINE', screenGroupId: 'g1' },
  { id: 's2', name: 'Lobby South', status: 'OFFLINE', screenGroupId: 'g1' },
  { id: 's3', name: 'Cafeteria', status: 'ONLINE', screenGroupId: null },
  { id: 's9', name: 'Gym Ribbon', status: 'ONLINE', screenGroupId: null },
];
const GROUPS = [{ id: 'g1', name: 'Lobby Wall', screens: SCREENS.slice(0, 2) }];

const PLAYLISTS = [
  { id: 'p1', name: 'Fall Assembly', items: [], isActive: false },
  { id: 'p2', name: 'Kings Portrait', items: [], isActive: true },
  { id: 'p3', name: 'Lunch Board', items: [], isActive: false, template: { id: 't1', name: 'Lunch Board', screenWidth: 1920, screenHeight: 1080 } },
];

const SCHEDULES = [
  { id: 'sc-p2-hit', playlistId: 'p2', screenId: 's3', screenGroupId: null, isActive: true },
  { id: 'sc-p2-keep', playlistId: 'p2', screenId: 's9', screenGroupId: null, isActive: true },
  { id: 'sc-p2-lunch', playlistId: 'p2', screenId: 's2', screenGroupId: null, isActive: true, timeStart: '11:00', timeEnd: '14:00' },
];

const query = (data: unknown) => () => ({ data, isLoading: false, isError: false, refetch: jest.fn() });
const mutation = () => ({ mutateAsync: jest.fn().mockResolvedValue({ id: 'x' }), isPending: false });

const createScheduleSpy = jest.fn().mockResolvedValue({ id: 'new-sched' });

jest.mock('@/hooks/use-api', () => ({
  usePlaylists: query(PLAYLISTS),
  useAssets: query([]),
  useAssetFolders: query([]),
  useScreenGroups: query(GROUPS),
  useSchedules: query(SCHEDULES),
  useScreens: query(SCREENS),
  useTemplates: query([]),
  useTenant: query(undefined),
  useUsers: query([]),
  useFleet: query({ root: null, locations: [], stats: { total: 0, online: 0, offline: 0, locationCount: 0 }, screens: [] }),
  useFleetOperations: query(undefined),
  useCreatePlaylist: mutation,
  useDeletePlaylist: mutation,
  useReorderPlaylistItems: mutation,
  useCreateSchedule: () => ({ mutateAsync: createScheduleSpy, isPending: false }),
  useSetPlaylistSync: mutation,
  useDeleteSchedule: mutation,
  useToggleSchedule: mutation,
  useUpdateSchedule: mutation,
  useSetPlaylistActive: mutation,
  useCreateSubmission: mutation,
  // Double-sided faces. This mock replaces use-api WHOLESALE, so a hook
  // missing here renders as undefined and throws a TypeError rather than
  // failing on the thing under test. Add new hooks here too.
  useSetScreenFaceMode: mutation,
  usePublishToFleet: () => ({ mutateAsync: jest.fn(), isPending: false, isError: false, reset: jest.fn() }),
}));
jest.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: jest.fn(), refetchQueries: jest.fn() }),
}));

const appConfirmMock = jest.fn().mockResolvedValue(true);
const appChooseMock = jest.fn().mockResolvedValue('confirm');
jest.mock('@/components/ui/app-dialog', () => ({
  appConfirm: (...a: unknown[]) => appConfirmMock(...a),
  appChoose: (...a: unknown[]) => appChooseMock(...a),
  appAlert: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@/hooks/use-overlay-lock', () => ({ useOverlayLock: () => {} }));
jest.mock('@/store/ui-store', () => ({
  useUIStore: (sel: (s: unknown) => unknown) =>
    sel({ user: { role: 'SCHOOL_ADMIN', id: 'u1' }, tenant: { id: 't1' } }),
}));

import PlaylistsPage from '../ClassicPlaylistsPage';

/** Open Fall Assembly → Schedules → Add Schedule → the sheet. */
async function openPublishSheet(playlist = 'Fall Assembly') {
  render(<PlaylistsPage />);
  await act(async () => {
    fireEvent.click(rtl.getByRole('button', { name: `Open playlist ${playlist}` }));
  });
  await act(async () => {
    fireEvent.click(rtl.getByRole('button', { name: 'Schedules' }));
  });
  await act(async () => {
    fireEvent.click(rtl.getByRole('button', { name: /Add Schedule/ }));
  });
  return within(rtl.getByRole('dialog', { name: 'Publish to Screens' }));
}

/** Tick a screen in the sheet and press Publish. */
async function publishTo(sheet: ReturnType<typeof within>, screenName: string) {
  fireEvent.click(sheet.getByText(screenName));
  await act(async () => {
    fireEvent.click(sheet.getByRole('button', { name: /^Publish$/ }));
  });
}

beforeEach(() => {
  createScheduleSpy.mockClear();
  appConfirmMock.mockClear();
  appConfirmMock.mockResolvedValue(true);
  appChooseMock.mockClear();
  appChooseMock.mockResolvedValue('confirm');
});

describe('Publish to Screens — taking a screen another playlist is on', () => {
  it('warns, naming the other playlist and only the shared screen', async () => {
    const sheet = await openPublishSheet();
    await publishTo(sheet, 'Cafeteria');

    await waitFor(() => expect(appConfirmMock).toHaveBeenCalled());
    const arg = appConfirmMock.mock.calls[0][0] as { title: string; message: string; confirmLabel: string; tone: string };
    expect(arg.title).toBe('Replace on 1 screen?');
    expect(arg.message).toContain('“Kings Portrait” is currently playing on Cafeteria');
    expect(arg.message).toContain('its other screens stay untouched');
    // p2's OTHER screen is not ours to take, so it must not be named.
    expect(arg.message).not.toContain('Gym Ribbon');
    expect(arg.confirmLabel).toBe('Replace');
    expect(arg.tone).toBe('warn');
  });

  it('REFUSING publishes nothing', async () => {
    appConfirmMock.mockResolvedValue(false);
    const sheet = await openPublishSheet();
    await publishTo(sheet, 'Cafeteria');

    await waitFor(() => expect(appConfirmMock).toHaveBeenCalled());
    expect(createScheduleSpy).not.toHaveBeenCalled();
  });

  it('agreeing publishes — the server then displaces the other rule', async () => {
    const sheet = await openPublishSheet();
    await publishTo(sheet, 'Cafeteria');

    await waitFor(() => expect(createScheduleSpy).toHaveBeenCalled());
    // replace mode + going live is what makes the API displace. If either
    // changes, the warning starts promising something that will not happen.
    expect(createScheduleSpy.mock.calls[0][0]).toMatchObject({
      screenId: 's3', mode: 'replace', isActive: true,
    });
  });

  it('a free screen publishes with no prompt at all', async () => {
    const sheet = await openPublishSheet();
    await publishTo(sheet, 'Lobby North');   // nobody is on s1

    await waitFor(() => expect(createScheduleSpy).toHaveBeenCalled());
    expect(appConfirmMock).not.toHaveBeenCalled();
  });
});

// Launch QA U15 (2026-10-24): a SCHEDULED publish (a day/time window) onto a
// screen whose other playlist plays ALL the time keeps that one for the other
// hours unless the operator says "Replace everything".
describe('Publish to Screens — a scheduled publish onto an always-on playlist', () => {
  async function publishScheduledTo(screenName: string) {
    const sheet = await openPublishSheet();
    await act(async () => {
      fireEvent.click(sheet.getByRole('button', { name: 'Scheduled' }));
    });
    await publishTo(sheet, screenName);
  }

  it('asks Keep both / Replace everything; KEEP publishes without replaceAlwaysOn', async () => {
    await publishScheduledTo('Cafeteria');
    await waitFor(() => expect(createScheduleSpy).toHaveBeenCalled());
    expect(appConfirmMock).not.toHaveBeenCalled();
    const arg = appChooseMock.mock.calls[0][0] as { title: string; confirmLabel: string; alternateLabel: string };
    expect(arg.title).toBe('Keep “Kings Portrait” playing the rest of the time?');
    expect(arg.confirmLabel).toBe('Keep both');
    expect(arg.alternateLabel).toBe('Replace everything');
    expect(createScheduleSpy.mock.calls[0][0]).toMatchObject({ screenId: 's3', mode: 'replace' });
    expect(createScheduleSpy.mock.calls[0][0]).not.toHaveProperty('replaceAlwaysOn');
  });

  it('REPLACE EVERYTHING publishes with replaceAlwaysOn: true', async () => {
    appChooseMock.mockResolvedValue('alternate');
    await publishScheduledTo('Cafeteria');
    await waitFor(() => expect(createScheduleSpy).toHaveBeenCalled());
    expect(createScheduleSpy.mock.calls[0][0]).toMatchObject({ screenId: 's3', replaceAlwaysOn: true });
  });

  it('Cancel publishes nothing', async () => {
    appChooseMock.mockResolvedValue('cancel');
    await publishScheduledTo('Cafeteria');
    await waitFor(() => expect(appChooseMock).toHaveBeenCalled());
    expect(createScheduleSpy).not.toHaveBeenCalled();
  });
});

// First customer rehearsal (2026-12-25): a special for one future day switched
// the daily menus off at once and for good.
describe('Publish to Screens — a special for one day over a daily menu', () => {
  const day = new Date(new Date().getFullYear() + 1, 0, 9);
  const fill = (id: string, value: string) => {
    const input = document.getElementById(id) as HTMLInputElement;
    fireEvent.change(input, { target: { value } });
    fireEvent.blur(input);
  };
  async function publishSpecial(on: Date = day) {
    const sheet = await openPublishSheet();
    fireEvent.click(sheet.getByRole('button', { name: 'Scheduled' }));
    for (const id of ['swf-date-start', 'swf-date-end']) fill(id, `${on.getMonth() + 1}/${on.getDate()}/${on.getFullYear()}`);
    return sheet;
  }

  it('for a later day: no question, whole-day dates, and it is not listed as switched off', async () => {
    const sheet = await publishSpecial();
    // The sheet promised "Removes existing content"; it stays.
    sheet.getByText('Plays first on these screens while it is on. We ask before another playlist is switched off.');
    await publishTo(sheet, 'Lobby South');
    await waitFor(() => expect(createScheduleSpy).toHaveBeenCalled());
    expect(appChooseMock).not.toHaveBeenCalled();
    expect(appConfirmMock).not.toHaveBeenCalled();
    expect(createScheduleSpy.mock.calls[0][0]).toMatchObject({
      screenId: 's2', confirmedDisplacedScheduleIds: [], daysOfWeek: 'Mon,Tue,Wed,Thu,Fri,Sat,Sun',
      startTime: day.toISOString(), endTime: new Date(day.getFullYear(), 0, 9, 23, 59, 59).toISOString(),
    });
  });

  it('for today: asks to keep it, and "Replace everything" lists it', async () => {
    appChooseMock.mockResolvedValue('alternate');
    await publishTo(await publishSpecial(new Date()), 'Lobby South');
    await waitFor(() => expect(createScheduleSpy).toHaveBeenCalled());
    const arg = appChooseMock.mock.calls[0][0] as { title: string; message: string };
    expect(arg.title).toBe('Keep “Kings Portrait” playing the rest of the time?');
    expect(arg.message).toContain('“Kings Portrait” keeps playing on Lobby South as before.');
    expect(createScheduleSpy.mock.calls[0][0]).toMatchObject({ replaceAlwaysOn: true, confirmedDisplacedScheduleIds: ['sc-p2-lunch'] });
  });

  it('back on "Always" the dates left in the fields do not count: it plays from now', async () => {
    const sheet = await publishSpecial();
    fireEvent.click(sheet.getByRole('button', { name: /^Always/ }));
    await publishTo(sheet, 'Lobby North');
    await waitFor(() => expect(createScheduleSpy).toHaveBeenCalled());
    const body = createScheduleSpy.mock.calls[0][0] as { startTime: string; endTime?: string; daysOfWeek?: string };
    expect(Math.abs(new Date(body.startTime).getTime() - Date.now())).toBeLessThan(60_000);
    expect(body.endTime).toBeUndefined();
    expect(body.daysOfWeek).toBeUndefined();
  });
});

describe('Publish to Screens — a board cannot be combined', () => {
  it('a board offers no choice and is published as a replacement', async () => {
    const sheet = await openPublishSheet('Lunch Board');
    expect(sheet.queryByRole('button', { name: 'Append (Combine)' })).toBeNull();
    expect(sheet.queryByRole('button', { name: 'Replace All' })).toBeNull();
    await publishTo(sheet, 'Cafeteria');
    await waitFor(() => expect(createScheduleSpy).toHaveBeenCalled());
    expect(createScheduleSpy.mock.calls[0][0]).toMatchObject({ playlistId: 'p3', mode: 'replace' });
  });

  it('a media playlist keeps both choices', async () => {
    const sheet = await openPublishSheet();
    expect(sheet.getByRole('button', { name: 'Replace All' })).toBeInTheDocument();
    fireEvent.click(sheet.getByRole('button', { name: 'Append (Combine)' }));
    await publishTo(sheet, 'Cafeteria');
    await waitFor(() => expect(createScheduleSpy).toHaveBeenCalled());
    expect(createScheduleSpy.mock.calls[0][0]).toMatchObject({ playlistId: 'p1', mode: 'append' });
  });
});
