/**
 * Deleting a page while a widget's move off it is unsaved (owner-reported bug,
 * 2026-12-12).
 *
 * Saved page "Events" holds "Concert". The operator moves Concert to "Shared
 * on every page" and does NOT save, then deletes Events. The dialog counted
 * the editor's own copy ("This page is empty"), but the delete acted on the
 * STORED rows, which still had Concert on Events: Concert was destroyed, and
 * discarding the unsaved change could not bring it back.
 *
 * Now: with unsaved changes the page is not deleted (save first); the count
 * the operator confirmed is sent, and the server refuses a different one.
 * usePages runs for real; only the network hooks and the dialog are stubbed.
 */
import { renderHook, act } from '@testing-library/react';

const deleteScene = jest.fn();
jest.mock('@/hooks/use-api', () => ({
  useTemplateScenes: () => ({ data: undefined, isFetching: false }),
  useCreateScene: () => ({ mutateAsync: jest.fn(), isPending: false }),
  useUpdateScene: () => ({ mutateAsync: jest.fn(), isPending: false }),
  useDeleteScene: () => ({ mutateAsync: deleteScene, isPending: false }),
}));
const appConfirm = jest.fn();
jest.mock('@/components/ui/app-dialog', () => ({ appConfirm: (...a: unknown[]) => appConfirm(...a) }));

import { usePages } from '../usePages';
import { useBuilderStore } from '../useBuilderStore';
import type { Zone } from '../types';

const META = { name: 'Kiosk', description: '', screenWidth: 1920, screenHeight: 1080, bgColor: '', bgGradient: '', bgImage: '' };
const SCENES = [
  { id: 'home', templateId: 'tpl', name: 'Home', sortOrder: 0, isDefault: true },
  { id: 'events', templateId: 'tpl', name: 'Events', sortOrder: 1, isDefault: false },
];
const zone = (id: string, name: string, sceneId: string | null, extra: Partial<Zone> = {}) =>
  ({ id, name, widgetType: 'TEXT', x: 40, y: 40, width: 20, height: 10, zIndex: 1, sortOrder: 0, sceneId, ...extra }) as Zone;
const st = () => useBuilderStore.getState();

const LOADED = '2026-12-12T10:00:00.000Z';
function open() {
  st().init({
    id: 'tpl',
    updatedAt: LOADED,
    isSystem: false,
    zones: [zone('btn', 'Go to events', 'home', { widgetType: 'TOUCH_BUTTON', touchAction: { type: 'goto-scene', target: 'events' } } as never), zone('concert', 'Concert', 'events')],
    meta: META as never,
    isTouchEnabled: true,
    scenes: SCENES as never,
  });
  return renderHook(() => usePages());
}

beforeEach(() => {
  deleteScene.mockReset();
  appConfirm.mockReset().mockResolvedValue(true);
});

it('does not delete a page while a move off it is unsaved, and says to save first', async () => {
  const { result } = open();
  act(() => { st().assignZonesToScene(['concert'], null); }); // "Shared on every page", not saved
  expect(st().isDirty).toBe(true);

  await act(async () => { await result.current.deletePage('events'); });

  expect(deleteScene).not.toHaveBeenCalled();
  expect(appConfirm).not.toHaveBeenCalled();
  expect(result.current.error).toMatch(/Save your changes first/);
  expect(st().scenes.map((s) => s.id)).toEqual(['home', 'events']);
  expect(st().zones.map((z) => z.name)).toContain('Concert');
});

it('sends the count the operator confirmed with the delete', async () => {
  const { result } = open();
  deleteScene.mockResolvedValue({ ok: true });

  await act(async () => { await result.current.deletePage('events'); });

  expect(appConfirm).toHaveBeenCalledTimes(1);
  expect(String(appConfirm.mock.calls[0][0].message)).toMatch(/1 widget/);
  expect(deleteScene).toHaveBeenCalledWith({ sceneId: 'events', expectZones: 1, expectedUpdatedAt: LOADED });
  expect(st().scenes.map((s) => s.id)).toEqual(['home']);
});

// 2026-12-12 (owner-reported bug) — deleting a page is a design revision: the
// server advances the template's revision, so an editor still holding the old
// one is refused on its next Save instead of re-creating widgets on the gone
// page. The editor that deleted it adopts the new revision (it had nothing
// unsaved), so ITS next Save is not refused.
it('adopts the revision the delete returns, so its own next Save is not refused', async () => {
  const { result } = open();
  deleteScene.mockResolvedValue({ ok: true, updatedAt: '2026-12-12T10:00:05.000Z' });

  await act(async () => { await result.current.deletePage('events'); });

  expect(st().serverUpdatedAt).toBe('2026-12-12T10:00:05.000Z');
  expect(st().isDirty).toBe(false);
});

it('when someone else saved since this editor opened, nothing is removed and the operator is told to reload', async () => {
  const { result } = open();
  deleteScene.mockRejectedValue(Object.assign(new Error('stale'), {
    status: 409,
    code: 'TEMPLATE_STALE',
    body: { code: 'TEMPLATE_STALE', serverUpdatedAt: '2026-12-12T10:00:09.000Z' },
  }));

  await act(async () => { await result.current.deletePage('events'); });

  expect(st().scenes.map((s) => s.id)).toEqual(['home', 'events']);
  expect(st().zones.find((z) => z.id === 'concert')?.sceneId).toBe('events');
  expect(st().serverUpdatedAt).toBe(LOADED);
  expect(result.current.error).toMatch(/someone else saved this template/);
});

it('when the server refuses a different count, nothing is removed from the editor and the operator is told', async () => {
  const { result } = open();
  deleteScene.mockRejectedValue(Object.assign(new Error('mismatch'), {
    status: 409,
    code: 'TEMPLATE_SCENE_DELETE_COUNT_MISMATCH',
    body: { code: 'TEMPLATE_SCENE_DELETE_COUNT_MISMATCH', storedZoneCount: 2, expectedZoneCount: 1 },
  }));

  await act(async () => { await result.current.deletePage('events'); });

  expect(st().scenes.map((s) => s.id)).toEqual(['home', 'events']);
  expect(st().zones.find((z) => z.id === 'concert')?.sceneId).toBe('events');
  expect(result.current.error).toMatch(/2 saved widgets/);
});
