/**
 * "Put on a screen" from the editor publishes what is on the canvas.
 * Browser coverage (both engines): tests/e2e/builder-put-on-screen-reviewed.spec.ts.
 */
jest.mock('@/components/ui/app-dialog', () => ({ appConfirm: jest.fn() }));

import { appConfirm } from '@/components/ui/app-dialog';
import { putOnScreenFromEditor } from '../put-on-screen-from-editor';
import { registerPendingFieldCommit } from '../pending-field-commit';
import { useBuilderStore } from '../useBuilderStore';
import type { PutOnScreenOutcome, PutOnScreenTarget } from '@/lib/put-on-screen';

const R1 = '2026-12-14T08:00:00.000Z';
const R2 = '2026-12-14T08:01:00.000Z';
const R3 = '2026-12-14T08:02:00.000Z';
const confirm = appConfirm as jest.Mock;
const t = (k: string) => k;
const template = { id: 'tpl1', name: 'Lobby', updatedAt: R1 };

function setStore(patch: { isDirty: boolean; serverUpdatedAt: string | null }) {
  useBuilderStore.setState({ ...patch, meta: { ...useBuilderStore.getState().meta, name: 'Lobby board' } });
}

beforeEach(() => {
  confirm.mockReset();
  setStore({ isDirty: false, serverUpdatedAt: R1 });
});

it('a value still being typed is committed and saved before the publish, which names the revision that save produced', async () => {
  const order: string[] = [];
  const off = registerPendingFieldCommit(() => { order.push('commit'); useBuilderStore.setState({ isDirty: true }); });
  const save = jest.fn(async () => { order.push('save'); setStore({ isDirty: false, serverUpdatedAt: R2 }); });
  const putOnScreen = jest.fn(async (_target: PutOnScreenTarget): Promise<PutOnScreenOutcome> => { order.push('publish'); return { kind: 'leaving', playlistId: 'p1' }; });
  await putOnScreenFromEditor({ template, save, reloadTheirs: jest.fn(), putOnScreen, t });
  off();
  expect(order.slice(0, 3)).toEqual(['commit', 'save', 'publish']);
  expect(putOnScreen.mock.calls[0][0]).toEqual({ id: 'tpl1', name: 'Lobby board', updatedAt: R2 });
});

it('a save that does not land publishes nothing', async () => {
  setStore({ isDirty: true, serverUpdatedAt: R1 });
  const putOnScreen = jest.fn();
  await putOnScreenFromEditor({ template, save: jest.fn(async () => {}), reloadTheirs: jest.fn(), putOnScreen, t });
  expect(putOnScreen).not.toHaveBeenCalled();
});

it('a design changed elsewhere: "Not now" publishes nothing and loads nothing', async () => {
  const putOnScreen = jest.fn(async (): Promise<PutOnScreenOutcome> => ({ kind: 'changed', updatedAt: R2 }));
  const reloadTheirs = jest.fn();
  confirm.mockResolvedValueOnce(false);
  await putOnScreenFromEditor({ template, save: jest.fn(), reloadTheirs, putOnScreen, t });
  expect(putOnScreen).toHaveBeenCalledTimes(1);
  expect(reloadTheirs).not.toHaveBeenCalled();
});

it('after loading the newer version the offer rests on "Look first"; taking it publishes the loaded revision', async () => {
  const putOnScreen = jest.fn()
    .mockResolvedValueOnce({ kind: 'changed', updatedAt: R2 })
    .mockResolvedValueOnce({ kind: 'leaving', playlistId: 'p1' });
  const reloadTheirs = jest.fn(async () => { setStore({ isDirty: false, serverUpdatedAt: R2 }); });
  confirm.mockResolvedValueOnce(true).mockResolvedValueOnce(true);
  await putOnScreenFromEditor({ template, save: jest.fn(), reloadTheirs, putOnScreen, t });
  expect(reloadTheirs).toHaveBeenCalledTimes(1);
  expect(confirm.mock.calls[1][0]).toEqual(expect.objectContaining({ initialFocus: 'cancel', confirmLabel: 'publishThis', cancelLabel: 'lookFirst' }));
  expect(putOnScreen.mock.calls.map((c) => c[0].updatedAt)).toEqual([R1, R2]);
});

it('no offer when the reload did not bring a newer version (failed, or work kept)', async () => {
  const putOnScreen = jest.fn(async (): Promise<PutOnScreenOutcome> => ({ kind: 'changed', updatedAt: R3 }));
  confirm.mockResolvedValueOnce(true);
  await putOnScreenFromEditor({ template, save: jest.fn(), reloadTheirs: jest.fn(async () => {}), putOnScreen, t });
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(putOnScreen).toHaveBeenCalledTimes(1);
});

it('a press while the last one is still asking does nothing', async () => {
  let answer!: (v: boolean) => void;
  confirm.mockImplementationOnce(() => new Promise<boolean>((r) => { answer = r; }));
  const putOnScreen = jest.fn(async (): Promise<PutOnScreenOutcome> => ({ kind: 'changed', updatedAt: R2 }));
  const deps = { template, save: jest.fn(), reloadTheirs: jest.fn(), putOnScreen, t };
  const first = putOnScreenFromEditor(deps);
  await new Promise((r) => setTimeout(r, 0));
  await putOnScreenFromEditor(deps);
  expect(putOnScreen).toHaveBeenCalledTimes(1);
  answer(false);
  await first;
});

it('work done while the playlist was being made is asked about; keep editing stays', async () => {
  let leave: boolean | undefined;
  const putOnScreen = jest.fn(async (_t: unknown, opts?: { beforeLeave?: () => Promise<boolean> }): Promise<PutOnScreenOutcome> => {
    useBuilderStore.setState({ isDirty: true }); // an edit while the request was out
    leave = await opts!.beforeLeave!();
    return leave ? { kind: 'leaving', playlistId: 'p1' } : { kind: 'stayed', playlistId: 'p1' };
  });
  const save = jest.fn();
  confirm.mockResolvedValueOnce(false);
  await putOnScreenFromEditor({ template, save, reloadTheirs: jest.fn(), putOnScreen, t });
  expect(leave).toBe(false);
  expect(save).not.toHaveBeenCalled();
  expect(confirm.mock.calls[0][0]).toEqual(expect.objectContaining({ confirmLabel: 'saveAndContinue', cancelLabel: 'keepEditing' }));
});
