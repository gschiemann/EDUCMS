/**
 * The Playlists card's "On <screen>" panel offers "Stop playing on <screen>"
 * — the playlist Screens tab's remove, without three clicks to reach it — and
 * only for a role the server lets change a playlist's screens. A group row
 * hands off to the Screens tab, where its members are stopped one by one.
 */

import * as React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { PlaylistGalleryV2, type PlaylistGalleryV2Props } from '../PlaylistGalleryV2';
import { planStopOnScreen } from '../stopOnScreen';
import { summarizeDelivery, type PlaylistSummaryRow } from '../../v1/playlistOps';

const NOW = Date.now();

const ROW: PlaylistSummaryRow = {
  id: 'p1', name: 'Lobby Promotions', kind: 'media', itemCount: 2, durationMs: 20_000,
  thumbnailUrl: null, templateSummary: null, creatorSummary: null,
  scheduleState: 'ACTIVE', statusLabel: 'ACTIVE', reviewState: null,
  reach: { screens: 3, groups: 1, locations: 0 }, scheduleSummary: 'Always',
  updatedAt: new Date(NOW - 60_000).toISOString(), sourceOwnership: 'own',
  delivery: summarizeDelivery([]), targetScreenIds: ['s1', 's2', 's3'], searchText: 'lobby promotions',
  syncPlayback: false,
};

const SCREENS = [
  { id: 's1', name: 'Front Desk', status: 'ONLINE', screenGroupId: null },
  { id: 's2', name: 'Hall East', status: 'ONLINE', screenGroupId: 'g1' },
  { id: 's3', name: 'Hall West', status: 'ONLINE', screenGroupId: 'g1' },
];
const GROUPS = [{ id: 'g1', name: 'Hallways' }];
const SCHEDULES = [
  { id: 'r1', playlistId: 'p1', screenId: 's1', isActive: true },
  { id: 'r2', playlistId: 'p1', screenGroupId: 'g1', isActive: true },
];

function mount(over: Partial<PlaylistGalleryV2Props> = {}) {
  const props: PlaylistGalleryV2Props = {
    rows: [ROW],
    rawById: new Map([['p1', { id: 'p1', name: ROW.name, items: [] }]]),
    templateLookup: {},
    schedules: SCHEDULES as any,
    screens: SCREENS as any,
    groups: GROUPS as any,
    loading: false,
    error: false,
    onRetry: jest.fn(),
    onOpen: jest.fn(),
    onReviewDelivery: jest.fn(),
    onNew: jest.fn(),
    onDuplicate: jest.fn(),
    onExport: jest.fn(),
    onRemove: jest.fn(),
    isViewer: false,
    ...over,
  };
  render(<PlaylistGalleryV2 {...props} />);
  return props;
}

function openWhere() {
  const card = screen.getByTestId('playlist-card-v2');
  fireEvent.click(within(card).getByTestId('where-button'));
  return screen.getByTestId('where-panel');
}

describe('Playlists card — stop playing on a screen', () => {
  it('the "On <screen>" panel stops this playlist on that screen without opening the card', () => {
    const onStopOnScreen = jest.fn();
    const props = mount({ onStopOnScreen });
    const panel = openWhere();
    const stop = within(panel).getByRole('button', { name: 'Stop playing on Front Desk' });
    fireEvent.click(stop);
    expect(onStopOnScreen).toHaveBeenCalledTimes(1);
    expect(onStopOnScreen).toHaveBeenCalledWith(ROW, { id: 's1', name: 'Front Desk' });
    expect(props.onOpen).not.toHaveBeenCalled();
  });

  it('a group row hands off to the Screens tab instead of stopping every member at once', () => {
    const onStopOnScreen = jest.fn();
    const props = mount({ onStopOnScreen });
    const panel = openWhere();
    expect(within(panel).queryByRole('button', { name: /Stop playing on Hallways/ })).toBeNull();
    fireEvent.click(within(panel).getByRole('button', { name: 'Manage screens in Hallways' }));
    expect(props.onReviewDelivery).toHaveBeenCalledWith('p1');
    expect(onStopOnScreen).not.toHaveBeenCalled();
  });

  it('offers nothing to a role that cannot change screens (no handler passed)', () => {
    mount();
    const panel = openWhere();
    expect(within(panel).queryByTestId('where-stop')).toBeNull();
    expect(within(panel).queryByTestId('where-manage')).toBeNull();
  });

  it('offers nothing to a viewer even if a handler is passed', () => {
    mount({ onStopOnScreen: jest.fn(), isViewer: true });
    const panel = openWhere();
    expect(within(panel).queryByTestId('where-stop')).toBeNull();
  });
});

describe('planStopOnScreen', () => {
  const base = { playlistId: 'p1', groups: GROUPS as any, screens: SCREENS as any, now: NOW };
  const playlists = [{ id: 'p1', name: 'Lobby Promotions' }, { id: 'p2', name: 'Lunch Menu' }];

  it('nothing to explain when this playlist is what the screen shows', () => {
    const plan = planStopOnScreen({ ...base, screenId: 's1', schedules: SCHEDULES as any, playlists });
    expect(plan).toEqual({ preparing: false, groupLocked: false, groupName: null, outrankedBy: null });
  });

  it('names a group schedule that outranks this playlist on the screen', () => {
    const schedules = [
      { id: 'r2', playlistId: 'p1', screenGroupId: 'g1', isActive: true, priority: 0 },
      { id: 'r9', playlistId: 'p2', screenGroupId: 'g1', isActive: true, priority: 5 },
    ];
    const plan = planStopOnScreen({ ...base, screenId: 's2', schedules: schedules as any, playlists });
    expect(plan.outrankedBy).toEqual({ playlistId: 'p2', playlistName: 'Lunch Menu', viaGroup: true });
  });

  it('a screen pin of this playlist outranks a group schedule, so nothing to explain', () => {
    const schedules = [
      { id: 'r1', playlistId: 'p1', screenId: 's2', isActive: true, priority: 0 },
      { id: 'r9', playlistId: 'p2', screenGroupId: 'g1', isActive: true, priority: 5 },
    ];
    const plan = planStopOnScreen({ ...base, screenId: 's2', schedules: schedules as any, playlists });
    expect(plan.outrankedBy).toBeNull();
  });

  it('a preparing copy is cancelled with it; a preparing group rule holds the screen', () => {
    const own = planStopOnScreen({
      ...base, screenId: 's1', playlists,
      schedules: [{ id: 'r1', playlistId: 'p1', screenId: 's1', isActive: true, pendingMedia: true }] as any,
    });
    expect(own.preparing).toBe(true);
    const viaGroup = planStopOnScreen({
      ...base, screenId: 's2', playlists,
      schedules: [{ id: 'r2', playlistId: 'p1', screenGroupId: 'g1', isActive: true, pendingMedia: true }] as any,
    });
    expect(viaGroup).toMatchObject({ groupLocked: true, groupName: 'Hallways' });
  });
});
