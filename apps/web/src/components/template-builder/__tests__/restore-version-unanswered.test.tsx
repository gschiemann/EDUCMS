/**
 * A version restore whose answer is lost is read back and judged, never
 * resent blind (2026-12-19; the sibling named in
 * docs/handoffs/2026-12-15-copy-confirmation-lost.md, a defect found in review).
 *
 * The restore names the revision the editor holds. apiFetch used to send it
 * again by itself after a network failure; when the first send had landed the
 * server refused the resend as stale, and the conflict bar told the only
 * operator that somebody else had changed the template. Now the hook sets
 * `_noRetry` and BuilderShell asks the API whether the template holds the
 * version (`GET …/versions/:vid/held`) and judges (lib/guarded-write.ts).
 *
 * The mounted BuilderShell, the real store and draft storage; the API hooks
 * and apiFetch are mocked (the server's answer is proven by
 * apps/api/src/templates/restore-confirmation.spec.ts).
 */
import type React from 'react';
import { render, act, fireEvent, screen, within } from '@testing-library/react';
import { BuilderShell } from '../BuilderShell';
import { useBuilderStore } from '../useBuilderStore';
import type { Template } from '../types';

const metaMutate = jest.fn();
const zonesMutate = jest.fn();
const createMutate = jest.fn();
const deleteMutate = jest.fn();
const restoreMutate = jest.fn();
const routerPush = jest.fn();
const apiFetchMock = jest.fn();
const appConfirmMock = jest.fn();
const appChooseMock = jest.fn();
const appPromptMock = jest.fn();
const hookOptions: Record<string, unknown> = {};
const versionsRefetch = jest.fn();
let versions: Array<{ id: string; createdAt: string }> = [];
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the toolbar's props, read loosely
const toolbarProps: Array<Record<string, any>> = [];
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: routerPush, replace: jest.fn() }), useParams: () => ({ schoolId: 's1' }), usePathname: () => '/s1/templates/builder/tpl-1', useSearchParams: () => new URLSearchParams() }));
jest.mock('@/hooks/use-api', () => ({
  useTemplateUsageSummary: () => ({ data: undefined }),
  useUpdateTemplate: (o: unknown) => { hookOptions.update = o; return { mutateAsync: (...a: unknown[]) => metaMutate(...a) }; },
  useUpdateTemplateZones: (o: unknown) => { hookOptions.zones = o; return { mutateAsync: (...a: unknown[]) => zonesMutate(...a) }; },
  // 2026-12-12 — Save is one request (PUT /templates/:id/document) and it carries
  // the layout, so it answers through the same mock as the layout write.
  useSaveTemplateDocument: (o: unknown) => { hookOptions.document = o; return { mutateAsync: (...a: unknown[]) => zonesMutate(...a) }; },
  useCreateTemplate: (o: unknown) => { hookOptions.create = o; return { mutateAsync: (...a: unknown[]) => createMutate(...a) }; },
  useDeleteTemplate: () => ({ mutateAsync: (...a: unknown[]) => deleteMutate(...a) }),
  useTemplateVersions: () => ({ data: versions, isLoading: false, isError: false, refetch: versionsRefetch }),
  useRestoreTemplateVersion: () => ({ mutateAsync: (...a: unknown[]) => restoreMutate(...a) }),
  useTemplate: () => ({ data: undefined, isLoading: false }),
  // usePages (the page strip); the board's pages come from the template.
  useTemplateScenes: () => ({ data: undefined, isFetching: false }),
  useCreateScene: () => ({ mutateAsync: jest.fn(), isPending: false }),
  useUpdateScene: () => ({ mutateAsync: jest.fn(), isPending: false }),
  useDeleteScene: () => ({ mutateAsync: jest.fn(), isPending: false }),
}));
jest.mock('@/lib/put-on-screen', () => ({ usePutOnScreen: () => ({ putOnScreen: jest.fn(), puttingOnScreenId: null }) }));
jest.mock('@/lib/api-client', () => ({ apiFetch: (...a: unknown[]) => apiFetchMock(...a) }));
jest.mock('@/components/ui/app-dialog', () => ({
  appConfirm: (...a: unknown[]) => appConfirmMock(...a),
  appChoose: (...a: unknown[]) => appChooseMock(...a),
  appPrompt: (...a: unknown[]) => appPromptMock(...a),
  appAlert: jest.fn(),
}));
jest.mock('../BuilderToolbar', () => {
  const actual = jest.requireActual('../BuilderToolbar');
  return { ...actual, BuilderToolbar: (p: Record<string, unknown>) => { toolbarProps.push(p); return null; } };
});
jest.mock('../BuilderCanvas', () => ({ BuilderCanvas: () => null }));
jest.mock('../CanvasContextMenu', () => ({ CanvasContextMenu: () => null }));
jest.mock('../VariantPicker', () => ({ VariantPicker: () => null }));
jest.mock('../../apps/AppLibraryPanel', () => ({ AppLibraryPanel: () => null }));
jest.mock('../LayersPanel', () => ({ LayersPanel: () => null }));
jest.mock('../ScenesPanel', () => ({ ScenesPanel: () => null }));
jest.mock('../PropertiesPanel', () => ({ PropertiesPanel: () => null, CanvasBackdropSection: () => null, AssetLibraryModal: () => null, measureZoneFontSize: () => 12 }));
jest.mock('../BrandKitPanel', () => ({ BrandKitPanel: () => null }));
jest.mock('../SuggestionsPanel', () => ({ SuggestionsPanel: () => null }));
jest.mock('../BackgroundPanel', () => ({ BackgroundPanel: () => null }));
jest.mock('../TemplatePreviewModal', () => ({ TemplatePreviewModal: () => null }));

const T0 = '2026-12-12T08:00:00.000Z';
const zoneRow = (text: string, extra: Record<string, unknown> = {}) => ({
  id: 'zone-1', name: 'Title', widgetType: 'TEXT', x: 0, y: 0, width: 50, height: 20, zIndex: 0, sortOrder: 0, defaultConfig: { text }, ...extra,
});
function makeTemplate(over: Partial<Template> = {}, text = 'Original', zoneExtra: Record<string, unknown> = {}): Template {
  return {
    id: 'tpl-1', name: 'Lobby board', description: '', screenWidth: 1920, screenHeight: 1080, bgColor: '#ffffff', bgGradient: '', bgImage: '', isSystem: false,
    zones: [zoneRow(text, zoneExtra)] as unknown as Template['zones'],
    scenes: [], updatedAt: T0,
    ...over,
  } as Template;
}
const flush = () => act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); });
const canvasText = () => (useBuilderStore.getState().zones[0]?.defaultConfig as { text?: string } | undefined)?.text;
const toolbar = () => toolbarProps[toolbarProps.length - 1];
const restoredTemplate = (text: string, updatedAt: string) => ({ ...makeTemplate({ updatedAt }, text) });
async function openHistoryAndRestore() {
  act(() => { toolbar().onOpenHistory(); });
  const history = screen.getByRole('dialog', { name: /version history/i });
  await act(async () => { fireEvent.click(within(history).getByRole('button', { name: /restore/i })); });
  await flush();
}
const stale = () => Object.assign(new Error('stale'), { status: 409, code: 'TEMPLATE_STALE', body: { serverUpdatedAt: '2026-12-12T09:30:00.000Z' } });

beforeEach(() => {
  for (const m of [versionsRefetch, metaMutate, zonesMutate, createMutate, deleteMutate, restoreMutate, routerPush, apiFetchMock, appConfirmMock, appChooseMock, appPromptMock]) m.mockReset();
  apiFetchMock.mockResolvedValue([]);
  toolbarProps.length = 0;
  versions = [{ id: 'v-earlier', createdAt: '2026-12-11T08:00:00.000Z' }];
  window.localStorage.clear();
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2026-12-12T12:00:00.000Z'));
});
afterEach(() => { jest.useRealTimers(); window.localStorage.clear(); });



const T1 = '2026-12-12T08:30:00.000Z';
const T2 = '2026-12-12T09:30:00.000Z';
const unanswered = () => Object.assign(new Error('You appear to be offline.'), { unanswered: true });
const settle = async () => { for (let i = 0; i < 6; i++) await flush(); };
const HELD = '/templates/tpl-1/versions/v-earlier/held';
/** The read-back answers: each call takes the next one (the last one repeats). */
function heldReads(...answers: Array<unknown | Error>) {
  const queue = [...answers];
  apiFetchMock.mockImplementation(async (url: string) => {
    if (url !== HELD) return [];
    const next = queue.length > 1 ? queue.shift() : queue[0];
    if (next instanceof Error) throw next;
    return next;
  });
}
const heldCalls = () => apiFetchMock.mock.calls.filter((c) => c[0] === HELD).length;
const restoreCalls = () => restoreMutate.mock.calls.map((c) => c[0] as { versionId: string; expectedUpdatedAt?: string });
const overwriteButton = () => screen.queryByRole('button', { name: /^overwrite$/i });
const unconfirmedBar = () => screen.queryByTestId('save-unconfirmed-bar');

describe('a version restore whose answer is lost', () => {
  it('landed: the read is its answer; nothing is sent again and no conflict is claimed', async () => {
    restoreMutate.mockRejectedValue(unanswered());
    heldReads({ ...restoredTemplate('Earlier', T1), holdsVersion: true });
    render(<BuilderShell template={makeTemplate()} onBack={() => {}} onSaved={() => {}} />);
    await openHistoryAndRestore();
    await settle();
    expect(restoreMutate).toHaveBeenCalledTimes(1);
    expect(heldCalls()).toBe(1);
    expect(canvasText()).toBe('Earlier');
    expect(useBuilderStore.getState().serverUpdatedAt).toBe(T1);
    expect(useBuilderStore.getState().isDirty).toBe(false);
    expect(overwriteButton()).toBeNull();
    expect(unconfirmedBar()).toBeNull();
  });

  it('did not land (still at the revision it named): sent once more, on that same revision', async () => {
    restoreMutate.mockRejectedValueOnce(unanswered()).mockResolvedValueOnce(restoredTemplate('Earlier', T1));
    heldReads({ ...makeTemplate(), updatedAt: T0, holdsVersion: false });
    render(<BuilderShell template={makeTemplate()} onBack={() => {}} onSaved={() => {}} />);
    await openHistoryAndRestore();
    await settle();
    expect(restoreMutate).toHaveBeenCalledTimes(2);
    expect(restoreCalls().map((c) => c.expectedUpdatedAt)).toEqual([T0, T0]);
    expect(canvasText()).toBe('Earlier');
    expect(overwriteButton()).toBeNull();
  });

  it('the template moved and holds something else: the conflict bar, as before; the canvas is untouched', async () => {
    restoreMutate.mockRejectedValue(unanswered());
    heldReads({ ...makeTemplate({ updatedAt: T2 }, 'Somebody else'), holdsVersion: false });
    render(<BuilderShell template={makeTemplate()} onBack={() => {}} onSaved={() => {}} />);
    await openHistoryAndRestore();
    await settle();
    expect(restoreMutate).toHaveBeenCalledTimes(1);
    expect(overwriteButton()).not.toBeNull();
    expect(canvasText()).toBe('Original');
    expect(useBuilderStore.getState().serverUpdatedAt).toBe(T0);
  });

  it('a resend refused as stale after a lost answer is judged too: the first send landed late', async () => {
    restoreMutate.mockRejectedValueOnce(unanswered()).mockRejectedValueOnce(stale());
    heldReads({ ...makeTemplate(), updatedAt: T0, holdsVersion: false }, { ...restoredTemplate('Earlier', T1), holdsVersion: true });
    render(<BuilderShell template={makeTemplate()} onBack={() => {}} onSaved={() => {}} />);
    await openHistoryAndRestore();
    await settle();
    expect(restoreMutate).toHaveBeenCalledTimes(2);
    expect(canvasText()).toBe('Earlier');
    expect(overwriteButton()).toBeNull();
  });

  it('cannot be read back: "could not confirm", never a conflict; Check again reads first and adopts a restore that landed', async () => {
    restoreMutate.mockRejectedValue(unanswered());
    heldReads(new Error('still offline'));
    render(<BuilderShell template={makeTemplate()} onBack={() => {}} onSaved={() => {}} />);
    await openHistoryAndRestore();
    await settle();
    expect(restoreMutate).toHaveBeenCalledTimes(1);
    expect(overwriteButton()).toBeNull();
    expect(unconfirmedBar()).not.toBeNull();
    expect(unconfirmedBar()!.textContent).toMatch(/could not confirm that the version was restored/i);
    expect(canvasText()).toBe('Original');
    expect(useBuilderStore.getState().serverUpdatedAt).toBe(T0);

    heldReads({ ...restoredTemplate('Earlier', T1), holdsVersion: true });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /check again/i })); });
    await settle();
    expect(restoreMutate).toHaveBeenCalledTimes(1);
    expect(canvasText()).toBe('Earlier');
    expect(useBuilderStore.getState().serverUpdatedAt).toBe(T1);
    expect(unconfirmedBar()).toBeNull();
  });

  it('Check again that finds it did not land sends it then, on the revision it named', async () => {
    restoreMutate.mockRejectedValueOnce(unanswered()).mockResolvedValueOnce(restoredTemplate('Earlier', T1));
    heldReads(new Error('still offline'));
    render(<BuilderShell template={makeTemplate()} onBack={() => {}} onSaved={() => {}} />);
    await openHistoryAndRestore();
    await settle();
    heldReads({ ...makeTemplate(), updatedAt: T0, holdsVersion: false });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /check again/i })); });
    await settle();
    expect(restoreMutate).toHaveBeenCalledTimes(2);
    expect(restoreCalls()[1].expectedUpdatedAt).toBe(T0);
    expect(canvasText()).toBe('Earlier');
  });
});
