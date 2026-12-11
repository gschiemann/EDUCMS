/**
 * A template playlist's Content tab (2026-12-11). Greg: a template "shows just
 * template". It now reads like a media item — the template's saved artwork
 * (the library card's PlaylistPreviewThumb), its name, shape, size and kind,
 * and Edit — and deliberately carries NO grip, duration or trash: the player
 * plays a template playlist's template alone, so those would promise nothing.
 */

import * as React from 'react';
import { render, screen as rtl } from '@testing-library/react';

// jsdom has no layout observers; the thumbnail measures its frame with them.
class NoopObserver { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } }
const g = globalThis as unknown as Record<string, unknown>;
g.ResizeObserver ??= NoopObserver;
g.IntersectionObserver ??= NoopObserver;

const TEMPLATE = {
  id: 'tpl1', name: 'Game Day Portrait', screenWidth: 1080, screenHeight: 1920, category: 'SPORTS',
  zones: [{ id: 'z1', widgetType: 'TEXT', x: 0, y: 0, width: 1080, height: 1920, defaultConfig: '{}' }],
};
const TEMPLATES = [TEMPLATE];
const PLAYLISTS = [
  { id: 'pt', name: 'Game Day', isActive: true, templateId: 'tpl1', template: TEMPLATE, items: [] },
  { id: 'pm', name: 'Lobby', isActive: true, items: [{ id: 'i1', assetId: 'a1', durationMs: 10_000, sequenceOrder: 0, muted: true,
    asset: { id: 'a1', originalName: 'Welcome.png', fileUrl: 'https://cdn.example.com/a1.png', mimeType: 'image/png' } }] },
];
const SCREENS: unknown[] = [];
const GROUPS: unknown[] = [];
const SCHEDULES: unknown[] = [];

const query = (data: unknown) => () => ({ data, isLoading: false, isError: false, refetch: jest.fn() });
const mutation = () => ({ mutateAsync: jest.fn().mockResolvedValue({ id: 'x' }), isPending: false });

jest.mock('@/hooks/use-api', () => ({
  usePlaylists: query(PLAYLISTS),
  useAssets: query([]),
  useAssetFolders: query([]),
  useScreenGroups: query(GROUPS),
  useSchedules: query(SCHEDULES),
  useScreens: query(SCREENS),
  useTemplates: query(TEMPLATES),
  useTenant: query(undefined),
  useUsers: query([]),
  useFleet: query({ root: null, locations: [], stats: { total: 0, online: 0, offline: 0, locationCount: 0 }, screens: [] }),
  useFleetOperations: query(undefined),
  useCreatePlaylist: mutation,
  useDeletePlaylist: mutation,
  useReorderPlaylistItems: mutation,
  useCreateSchedule: mutation,
  useDeleteSchedule: mutation,
  useToggleSchedule: mutation,
  useUpdateSchedule: mutation,
  useSetPlaylistActive: mutation,
  useCreateSubmission: mutation,
  usePublishToFleet: () => ({ mutateAsync: jest.fn(), isPending: false, isError: false, reset: jest.fn() }),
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

// Points at the CLASSIC page deliberately. These two suites guard behaviour
// that lives in ./ClassicPlaylistsPage.tsx (the pre-v1 library rows + the
// publish sheet's blast radius), which the Operations v1 rebuild preserved
// rather than rewrote — ../page is now the v1/classic switcher.
import PlaylistsPage from '../ClassicPlaylistsPage';

describe('a template playlist\'s content reads like an item', () => {
  it('shows the artwork, name, shape, size, kind and Edit', () => {
    render(<PlaylistsPage embedPlaylistId="pt" embedSection="content" />);
    const row = rtl.getByTestId('template-content-item');
    expect(row).toHaveTextContent('Game Day Portrait');
    expect(row).toHaveTextContent('Portrait');
    expect(row).toHaveTextContent('1080×1920');
    expect(row).toHaveTextContent('SPORTS');
    expect(row).toHaveTextContent('Template');
    expect(rtl.getByRole('button', { name: /Edit template/ })).toBeInTheDocument();
    // The saved artwork, not the bare "Template" fallback tile.
    expect(row.querySelector('.bg-gradient-to-br')).toBeNull();
  });

  it('offers no grip, duration or remove — a template is the whole playlist', () => {
    render(<PlaylistsPage embedPlaylistId="pt" embedSection="content" />);
    expect(rtl.queryByRole('button', { name: /drag to reorder/i })).toBeNull();
    expect(rtl.queryByRole('spinbutton')).toBeNull();
  });

  // Control: a media playlist keeps its item rows and never shows this card.
  it('a media playlist is untouched', () => {
    render(<PlaylistsPage embedPlaylistId="pm" embedSection="content" />);
    expect(rtl.queryByTestId('template-content-item')).toBeNull();
    expect(rtl.getAllByText('Welcome.png').length).toBeGreaterThan(0);
    expect(rtl.getAllByRole('button', { name: /drag to reorder/i }).length).toBeGreaterThan(0);
  });
});
