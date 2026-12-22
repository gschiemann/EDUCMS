/**
 * Opening a blank touch board (2026-12-11). The builder makes its Home page
 * and puts the placeholder on it. That is not the user's edit:
 *   · the board must not be marked unsaved ("Leave without saving?" before
 *     the user has done anything);
 *   · the first Ctrl+Z must not take the placeholder off Home.
 * usePages runs for real; only the network hooks are stubbed.
 */
import { renderHook, waitFor, act } from '@testing-library/react';

const NO_PAGES: unknown[] = [];
const createScene = jest.fn().mockResolvedValue({ id: 'home', templateId: 'tpl', name: 'Home', sortOrder: 0, isDefault: false });
const updateScene = jest.fn().mockResolvedValue({});
jest.mock('@/hooks/use-api', () => ({
  useTemplateScenes: () => ({ data: NO_PAGES, isFetching: false }),
  useCreateScene: () => ({ mutateAsync: createScene, isPending: false }),
  useUpdateScene: () => ({ mutateAsync: updateScene, isPending: false }),
  useDeleteScene: () => ({ mutateAsync: jest.fn(), isPending: false }),
}));
jest.mock('@/components/ui/app-dialog', () => ({ appConfirm: jest.fn() }));

import { usePages } from '../usePages';
import { useBuilderStore } from '../useBuilderStore';
import type { Zone } from '../types';

const META = { name: 'T', description: '', screenWidth: 1080, screenHeight: 1920, bgColor: '', bgGradient: '', bgImage: '' };
const placeholder = { id: 'ph', name: 'Full Screen', widgetType: 'EMPTY', x: 0, y: 0, width: 100, height: 100, zIndex: 1, sortOrder: 0, sceneId: null } as Zone;
const st = () => useBuilderStore.getState();

it('a blank touch board gets its Home page without becoming unsaved, and Ctrl+Z keeps the placeholder on Home', async () => {
  st().init({ id: 'tpl', isSystem: false, zones: [placeholder], meta: META as never, isTouchEnabled: true, scenes: [] });
  renderHook(() => usePages());
  await waitFor(() => expect(st().activeSceneId).toBe('home'));

  expect(createScene).toHaveBeenCalledTimes(1);
  expect(st().zones[0].sceneId).toBe('home');
  expect(st().isDirty).toBe(false);
  expect(st().past).toHaveLength(0);

  // The user's first real edit, then Ctrl+Z: back to the placeholder, still on Home.
  act(() => { st().setZoneWidget('ph', 'TEXT', 'text-basic', undefined); });
  expect(st().isDirty).toBe(true);
  act(() => { st().undo(); });
  expect(st().zones[0]).toMatchObject({ widgetType: 'EMPTY', sceneId: 'home' });
});

it('adopting zones keeps an existing unsaved state unsaved, and re-homes them in history too', () => {
  st().init({ id: 'tpl2', isSystem: false, zones: [placeholder], meta: META as never, isTouchEnabled: true, scenes: [] });
  // A real edit. (This was `{ x: 1 }` on the full-width placeholder, which the
  // canvas clamps straight back to x=0 — since 2026-12-12 a move that changes
  // nothing is correctly not an edit, so it no longer stands in for one.)
  st().updateZone('ph', { x: 1, width: 50 }, true);
  expect(st().isDirty).toBe(true);
  st().adoptZonesIntoPage(['ph'], 'home');
  expect(st().isDirty).toBe(true);
  expect(st().past[0].zones[0].sceneId).toBe('home');
  st().undo();
  expect(st().zones[0].sceneId).toBe('home');
});

it('a real widget put on Home after the design was saved is unsaved work, and a save already on its way cannot call it saved', () => {
  // Touch switched on, Save pressed while Home was still being made: the save
  // carried the clock on every page; then the clock moved onto Home.
  const clock = { ...placeholder, id: 'clock', name: 'Clock', widgetType: 'CLOCK' } as Zone;
  st().init({ id: 'tpl3', isSystem: false, zones: [clock], meta: META as never, isTouchEnabled: true, scenes: [] });
  expect(st().isDirty).toBe(false);
  const sentAt = st().editRev; // the revision that save read
  st().adoptZonesIntoPage(['clock'], 'home');
  expect(st().zones[0].sceneId).toBe('home');
  expect(st().isDirty).toBe(true);
  st().markClean(sentAt); // that save lands
  expect(st().isDirty).toBe(true);
  expect(st().past).toHaveLength(0); // still not an undo step
});

it('adopting a widget that is already on that page changes nothing', () => {
  const clock = { ...placeholder, id: 'clock', name: 'Clock', widgetType: 'CLOCK', sceneId: 'home' } as Zone;
  st().init({ id: 'tpl4', isSystem: false, zones: [clock], meta: META as never, isTouchEnabled: true, scenes: [] });
  const rev = st().editRev;
  st().adoptZonesIntoPage(['clock'], 'home');
  expect(st().isDirty).toBe(false);
  expect(st().editRev).toBe(rev);
});
