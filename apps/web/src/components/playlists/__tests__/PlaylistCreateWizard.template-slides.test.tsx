/**
 * Templates mixed into playlists (2026-12-11). Owner: "templates should be
 * able to be mixed in — a template mixed in with images and videos. Basically
 * anything I want to do, I should be able to do there."
 *
 * In the New playlist wizard a template is added as one slide between the
 * files, and it reorders, takes seconds and is removed exactly like an image;
 * the save sends `templateId` for it (no asset) in the arranged order. The
 * shared `playlistItemPayload` (the Content tab's save) is pinned too.
 */
import * as React from 'react';
import { render, screen as rtl, fireEvent, waitFor, within, act } from '@testing-library/react';

const SCREENS = [{ id: 's1', name: 'Lobby North', status: 'ONLINE' }];
const ASSETS = [
  { id: 'a1', originalName: 'Welcome.png', title: 'Welcome', mimeType: 'image/png', fileUrl: '/u/a1.png', folderId: null },
  { id: 'v1', originalName: 'Clip.mp4', title: 'Clip', mimeType: 'video/mp4', fileUrl: '/u/v1.mp4', folderId: null },
];
const TEMPLATES = [
  { id: 't-menu', name: 'Lunch Menu', screenWidth: 1920, screenHeight: 1080, zones: [], scenes: [] },
  { id: 't-news', name: 'Morning News', screenWidth: 1920, screenHeight: 1080, zones: [], scenes: [] },
];

const saveItemsSpy = jest.fn().mockResolvedValue({});
const noopMutation = () => ({ mutateAsync: jest.fn().mockResolvedValue({ id: 'new' }), isPending: false });

jest.mock('@/hooks/use-api', () => ({
  useFleetOperations: () => ({ data: undefined, isLoading: false }),
  usePublishToFleet: () => ({ mutateAsync: jest.fn(), isPending: false }),
  useAssets: () => ({ data: ASSETS }),
  useAssetFolders: () => ({ data: [] }),
  useTemplates: () => ({ data: TEMPLATES }),
  useScreens: () => ({ data: SCREENS }),
  useScreenGroups: () => ({ data: [] }),
  useCreatePlaylist: () => ({ mutateAsync: jest.fn().mockResolvedValue({ id: 'p-new', name: 'Mixed' }), isPending: false }),
  useReorderPlaylistItems: () => ({ mutateAsync: saveItemsSpy, isPending: false }),
  useCreateSchedule: () => ({ mutateAsync: jest.fn().mockResolvedValue({ id: 'sched' }), isPending: false }),
  useCreateSubmission: noopMutation,
  useSetPlaylistSync: noopMutation,
  useSetScreenFaceMode: noopMutation,
}));
jest.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: jest.fn(), refetchQueries: jest.fn() }),
}));
jest.mock('@/components/ui/app-dialog', () => ({
  appConfirm: jest.fn().mockResolvedValue(true),
  appChoose: jest.fn().mockResolvedValue('confirm'),
  appAlert: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@/hooks/use-overlay-lock', () => ({ useOverlayLock: () => {} }));
jest.mock('@/store/ui-store', () => ({
  useUIStore: (sel: (s: unknown) => unknown) => sel({ user: { role: 'SCHOOL_ADMIN' } }),
}));

// A pointer drag cannot run in jsdom (no layout), so the drawer's DndContext
// hands its onDragEnd out here and the test drops one row on another exactly
// the way dnd-kit reports a finished drag ({ active, over }).
const mockDnd: { onDragEnd: ((e: unknown) => void) | null } = { onDragEnd: null };
jest.mock('@dnd-kit/core', () => {
  const actual = jest.requireActual('@dnd-kit/core');
  const R = jest.requireActual('react');
  return {
    ...actual,
    DndContext: (props: { onDragEnd?: (e: unknown) => void; children?: unknown }) => {
      mockDnd.onDragEnd = props.onDragEnd ?? null;
      return R.createElement(actual.DndContext, props);
    },
  };
});

// The SortableContext's ids are the row keys dnd-kit reports in a drag.
const mockSortable: { ids: string[] } = { ids: [] };
jest.mock('@dnd-kit/sortable', () => {
  const actual = jest.requireActual('@dnd-kit/sortable');
  const R = jest.requireActual('react');
  return {
    ...actual,
    SortableContext: (props: { items: Array<string | { id: string }>; children?: unknown }) => {
      mockSortable.ids = props.items.map((x) => (typeof x === 'string' ? x : x.id));
      return R.createElement(actual.SortableContext, props);
    },
  };
});

import { PlaylistCreateWizard } from '../PlaylistCreateWizard';
import { readyKnown } from '@/components/playlists/v1/replacingRules';
import { playlistItemPayload, isTemplateSlide } from '../TemplateSlideParts';

jest.setTimeout(30_000);

function openToMediaWithImageAndVideo() {
  render(<PlaylistCreateWizard open onClose={() => {}} onCreated={() => {}} playlists={readyKnown([])} allSchedules={readyKnown([])} />);
  fireEvent.change(rtl.getByPlaceholderText(/e\.g\.|name/i), { target: { value: 'Mixed' } });
  fireEvent.click(rtl.getByText('Media Playlist'));
  fireEvent.click(rtl.getByRole('button', { name: /^Next/ }));
  fireEvent.click(rtl.getByText('Welcome.png'));
  fireEvent.click(rtl.getByText('Clip.mp4'));
}

function addTemplate(id: string) {
  fireEvent.click(within(rtl.getByTestId('wizard-add-template-slide')).getByTestId('add-template-slide'));
  const picker = rtl.getByTestId('template-slide-picker');
  fireEvent.click(within(picker).getByTestId(`template-slide-option-${id}`));
  expect(rtl.queryByTestId('template-slide-picker')).toBeNull();
}

function create() {
  fireEvent.click(rtl.getByRole('button', { name: /^\d*\s*Next/ }));
  fireEvent.click(rtl.getByText('Lobby North'));
  fireEvent.click(rtl.getByRole('button', { name: /^Next/ }));
  fireEvent.click(rtl.getByRole('button', { name: /^Next/ }));
  fireEvent.click(rtl.getByRole('button', { name: /Create Playlist/ }));
}

type SavedRow = { assetId?: string; templateId?: string; durationMs: number; sequenceOrder?: number };
async function savedItems(): Promise<SavedRow[]> {
  await waitFor(() => expect(saveItemsSpy).toHaveBeenCalled());
  return saveItemsSpy.mock.calls[0][0].items as SavedRow[];
}

beforeEach(() => {
  saveItemsSpy.mockClear();
  mockDnd.onDragEnd = null;
  mockSortable.ids = [];
});

describe('wizard: a template as a slide among images and videos', () => {
  it('add: the picker adds a slide row, and the save sends templateId with no asset, in order', async () => {
    openToMediaWithImageAndVideo();
    addTemplate('t-menu');
    const rows = rtl.getAllByTestId('wizard-template-slide-row');
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toContain('Lunch Menu');
    create();
    const items = await savedItems();
    expect(items.map((i) => i.assetId ?? `T:${i.templateId}`)).toEqual(['a1', 'v1', 'T:t-menu']);
    const slide = items[2];
    expect(slide.assetId).toBeUndefined();
    expect(slide.durationMs).toBe(10_000);
  });

  it('reorder and duration: drop the slide between the image and the video, give it 25 s', async () => {
    openToMediaWithImageAndVideo();
    addTemplate('t-menu');
    const row = rtl.getByTestId('wizard-template-slide-row');
    fireEvent.change(within(row).getByRole('spinbutton'), { target: { value: '25' } });

    // Drop the slide (last) onto the video (second): image, slide, video.
    expect(mockDnd.onDragEnd).toBeTruthy();
    expect(mockSortable.ids).toHaveLength(3);
    const slideKey = mockSortable.ids.find((k) => k.startsWith('template:t-menu:'));
    expect(slideKey).toBeTruthy();
    act(() => {
      mockDnd.onDragEnd!({ active: { id: slideKey }, over: { id: 'v1' } });
    });
    create();
    const items = await savedItems();
    expect(items.map((i) => i.assetId ?? `T:${i.templateId}`)).toEqual(['a1', 'T:t-menu', 'v1']);
    expect(items[1].durationMs).toBe(25_000);
    expect(items.map((i) => i.sequenceOrder)).toEqual([0, 1, 2]);
  });

  it('delete: the slide row is removed and nothing of it is saved', async () => {
    openToMediaWithImageAndVideo();
    addTemplate('t-menu');
    addTemplate('t-news');
    const rows = rtl.getAllByTestId('wizard-template-slide-row');
    expect(rows).toHaveLength(2);
    fireEvent.click(within(rows[0]).getByRole('button', { name: 'Remove slide' }));
    expect(rtl.getAllByTestId('wizard-template-slide-row')).toHaveLength(1);
    create();
    const items = await savedItems();
    expect(items.map((i) => i.assetId ?? `T:${i.templateId}`)).toEqual(['a1', 'v1', 'T:t-news']);
  });
});

describe('playlistItemPayload (the Content tab save)', () => {
  it('a slide row sends templateId and no assetId; a file row is unchanged', () => {
    const slide = { id: 'new-1', templateId: 't-menu', template: { id: 't-menu' }, durationMs: 15_000, transitionType: 'FADE' };
    const image = { id: 'i1', assetId: 'a1', asset: { id: 'a1', mimeType: 'image/png' }, durationMs: 8_000, transitionType: null };
    const video = { id: 'i2', assetId: 'v1', asset: { id: 'v1', mimeType: 'video/mp4' }, durationMs: 20_000, muted: false };
    expect(isTemplateSlide(slide)).toBe(true);
    expect(isTemplateSlide(image as { templateId?: string })).toBe(false);
    const out = [image, slide, video].map((it, i) => playlistItemPayload(it, i));
    expect(out[1]).toEqual(expect.objectContaining({ templateId: 't-menu', durationMs: 15_000, sequenceOrder: 1, transitionType: 'FADE' }));
    expect(out[1]).not.toHaveProperty('assetId');
    expect(out[0]).toEqual(expect.objectContaining({ assetId: 'a1', sequenceOrder: 0, muted: true }));
    expect(out[2]).toEqual(expect.objectContaining({ assetId: 'v1', muted: false }));
    expect(out[0]).not.toHaveProperty('templateId');
  });

  it('a reordered working copy saves in its new order', () => {
    const rows = [
      { id: 'i1', assetId: 'a1', asset: { id: 'a1', mimeType: 'image/png' } },
      { id: 'n1', templateId: 't-menu', template: { id: 't-menu' } },
    ].reverse();
    expect(rows.map((r, i) => playlistItemPayload(r, i)).map((p) => (p as { templateId?: string }).templateId ?? (p as { assetId?: string }).assetId))
      .toEqual(['t-menu', 'a1']);
  });
});
