/**
 * A page delete whose answer is lost is read back and judged, never resent
 * blind (2026-12-19; the sibling named in
 * docs/handoffs/2026-12-15-copy-confirmation-lost.md, a defect found in review).
 *
 * The delete names the template revision the editor holds, and the API checks
 * that revision before it looks for the page. apiFetch used to resend the
 * delete by itself after a network failure; when the first had landed, the
 * resend was refused as stale and the editor said "someone else saved this
 * template" — while the page was gone and nobody else had touched anything.
 * Now the hook sets `_noRetry` (use-api.guarded-write-no-blind-resend.test.tsx)
 * and usePages reads the template back and judges (lib/guarded-write.ts).
 *
 * usePages and the store run for real; the network hooks, apiFetch and the
 * dialog are stubbed.
 */
import { renderHook, act } from '@testing-library/react';

const deleteScene = jest.fn();
jest.mock('@/hooks/use-api', () => ({
  useTemplateScenes: () => ({ data: undefined, isFetching: false }),
  useCreateScene: () => ({ mutateAsync: jest.fn(), isPending: false }),
  useUpdateScene: () => ({ mutateAsync: jest.fn(), isPending: false }),
  useDeleteScene: () => ({ mutateAsync: deleteScene, isPending: false }),
}));
const apiFetch = jest.fn();
jest.mock('@/lib/api-client', () => ({ apiFetch: (...a: unknown[]) => apiFetch(...a) }));
const appConfirm = jest.fn();
jest.mock('@/components/ui/app-dialog', () => ({ appConfirm: (...a: unknown[]) => appConfirm(...a) }));

import { usePages } from '../usePages';
import { useBuilderStore } from '../useBuilderStore';
import type { Zone } from '../types';

const META = { name: 'Kiosk', description: '', screenWidth: 1920, screenHeight: 1080, bgColor: '#ffffff', bgGradient: '', bgImage: '' };
const HOME = { id: 'home', templateId: 'tpl', name: 'Home', sortOrder: 0, isDefault: true };
const EVENTS = { id: 'events', templateId: 'tpl', name: 'Events', sortOrder: 1, isDefault: false };
const zone = (id: string, name: string, sceneId: string | null, sortOrder: number, extra: Partial<Zone> = {}) =>
  ({ id, name, widgetType: 'TEXT', x: 40, y: 40, width: 20, height: 10, zIndex: 1, sortOrder, sceneId, locked: false, defaultConfig: { text: name }, ...extra }) as Zone;
const st = () => useBuilderStore.getState();

const LOADED = '2026-12-19T10:00:00.000Z';
const AFTER = '2026-12-19T10:00:05.000Z';
const unanswered = () => Object.assign(new Error('You appear to be offline.'), { unanswered: true });
const stale = (at: string) => Object.assign(new Error('stale'), { status: 409, code: 'TEMPLATE_STALE', body: { code: 'TEMPLATE_STALE', serverUpdatedAt: at } });

function open() {
  st().init({
    id: 'tpl',
    updatedAt: LOADED,
    isSystem: false,
    zones: [zone('welcome', 'Welcome', 'home', 0), zone('concert', 'Concert', 'events', 1)],
    meta: META as never,
    isTouchEnabled: true,
    idleResetMs: 60000,
    scenes: [HOME, EVENTS] as never,
  } as never);
  return renderHook(() => usePages());
}

/** The template as the server holds it after the delete landed (and nobody else wrote). */
function afterDelete(over: Record<string, unknown> = {}) {
  return {
    id: 'tpl', updatedAt: AFTER, ...META, orientation: 'LANDSCAPE', isTouchEnabled: true, idleResetMs: 60000,
    scenes: [HOME],
    zones: [{ ...zone('welcome', 'Welcome', 'home', 0), touchAction: null }],
    ...over,
  };
}
function beforeDelete(over: Record<string, unknown> = {}) {
  return { ...afterDelete(), updatedAt: LOADED, scenes: [HOME, EVENTS], ...over };
}
function reads(...answers: Array<unknown>) {
  const queue = [...answers];
  apiFetch.mockImplementation(async () => {
    const next = queue.length > 1 ? queue.shift() : queue[0];
    if (next instanceof Error) throw next;
    return next;
  });
}

beforeEach(() => {
  deleteScene.mockReset();
  apiFetch.mockReset();
  appConfirm.mockReset().mockResolvedValue(true);
});

it('landed: the page is removed, the revision adopted, and nothing is sent again', async () => {
  const { result } = open();
  deleteScene.mockRejectedValue(unanswered());
  reads(afterDelete());

  await act(async () => { await result.current.deletePage('events'); });

  expect(deleteScene).toHaveBeenCalledTimes(1);
  expect(apiFetch).toHaveBeenCalledWith('/templates/tpl');
  expect(st().scenes.map((s) => s.id)).toEqual(['home']);
  expect(st().zones.map((z) => z.id)).toEqual(['welcome']);
  expect(st().serverUpdatedAt).toBe(AFTER);
  expect(result.current.error).toBeNull();
});

it('landed, but the template also holds something else: the page is removed, the old revision is kept so the next Save asks', async () => {
  const { result } = open();
  deleteScene.mockRejectedValue(unanswered());
  reads(afterDelete({ zones: [{ ...zone('welcome', 'Welcome, edited elsewhere', 'home', 0), touchAction: null }] }));

  await act(async () => { await result.current.deletePage('events'); });

  expect(deleteScene).toHaveBeenCalledTimes(1);
  expect(st().scenes.map((s) => s.id)).toEqual(['home']);
  expect(st().serverUpdatedAt).toBe(LOADED);
  expect(result.current.error).toBeNull();
});

it('did not land (still at the revision it named): sent once more, on that same revision', async () => {
  const { result } = open();
  deleteScene.mockRejectedValueOnce(unanswered()).mockResolvedValueOnce({ ok: true, updatedAt: AFTER });
  reads(beforeDelete());

  await act(async () => { await result.current.deletePage('events'); });

  expect(deleteScene).toHaveBeenCalledTimes(2);
  expect(deleteScene.mock.calls.map((c) => c[0].expectedUpdatedAt)).toEqual([LOADED, LOADED]);
  expect(st().scenes.map((s) => s.id)).toEqual(['home']);
  expect(st().serverUpdatedAt).toBe(AFTER);
});

it('a resend refused as stale is judged: the first delete landed late, so it is not "someone else saved"', async () => {
  const { result } = open();
  deleteScene.mockRejectedValueOnce(unanswered()).mockRejectedValueOnce(stale(AFTER));
  reads(beforeDelete(), afterDelete());

  await act(async () => { await result.current.deletePage('events'); });

  expect(deleteScene).toHaveBeenCalledTimes(2);
  expect(st().scenes.map((s) => s.id)).toEqual(['home']);
  expect(st().serverUpdatedAt).toBe(AFTER);
  expect(result.current.error).toBeNull();
});

it('the template moved and still has the page: somebody else saved; nothing is removed here', async () => {
  const { result } = open();
  deleteScene.mockRejectedValue(unanswered());
  reads(beforeDelete({ updatedAt: AFTER }));

  await act(async () => { await result.current.deletePage('events'); });

  expect(deleteScene).toHaveBeenCalledTimes(1);
  expect(st().scenes.map((s) => s.id)).toEqual(['home', 'events']);
  expect(st().serverUpdatedAt).toBe(LOADED);
  expect(result.current.error).toMatch(/someone else saved this template/);
});

it('cannot be read back: "could not confirm", nothing removed, nothing sent again', async () => {
  const { result } = open();
  deleteScene.mockRejectedValue(unanswered());
  reads(new Error('still offline'));

  await act(async () => { await result.current.deletePage('events'); });

  expect(deleteScene).toHaveBeenCalledTimes(1);
  expect(st().scenes.map((s) => s.id)).toEqual(['home', 'events']);
  expect(st().serverUpdatedAt).toBe(LOADED);
  expect(result.current.error).toMatch(/could not confirm that the page was deleted/i);
  expect(result.current.error).not.toMatch(/someone else/);
});

it('deleting the same page again after that: a stale refusal is judged, and a delete that landed is recognised', async () => {
  const { result } = open();
  deleteScene.mockRejectedValueOnce(unanswered()).mockRejectedValueOnce(stale(AFTER));
  reads(new Error('still offline'));
  await act(async () => { await result.current.deletePage('events'); });
  expect(result.current.error).toMatch(/could not confirm/i);

  reads(afterDelete());
  await act(async () => { await result.current.deletePage('events'); });

  expect(deleteScene).toHaveBeenCalledTimes(2);
  expect(st().scenes.map((s) => s.id)).toEqual(['home']);
  expect(st().serverUpdatedAt).toBe(AFTER);
  expect(result.current.error).toBeNull();
});
