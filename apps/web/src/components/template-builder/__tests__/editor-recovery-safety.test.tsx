/**
 * 2026-12-12 — four owner-reported ways the template editor lost work.
 *
 * B16  Version restore silently destroyed unsaved edits: the first click
 *      replaced the canvas with no warning, the local draft was deleted, and
 *      Undo did not bring the unsaved text back.
 * B17  Draft recovery overwrote newer work: "Restore" on the recovery bar
 *      replaced whatever had been typed since the editor reopened and reset
 *      the undo history; and an offer left on screen still restored the old
 *      draft after a newer Save.
 * B18  A save in one tab deleted another tab's recovery draft (one storage key
 *      per template, shared by every tab).
 * B21  "Try again" after a failed "Save as copy" made a second template.
 *
 * Each block follows the reported steps. The mounted BuilderShell, the real
 * store, the real draft storage; the API hooks are mocked.
 */
import type React from 'react';
import { render, act, fireEvent, screen, within } from '@testing-library/react';
import { BuilderShell } from '../BuilderShell';
import { useBuilderStore } from '../useBuilderStore';
import * as toolbarModule from '../BuilderToolbar';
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
let versions: Array<{ id: string; createdAt: string }> = [];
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
  useTemplateVersions: () => ({ data: versions, isLoading: false, isError: false }),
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
const type = (text: string) => act(() => { useBuilderStore.getState().updateZone('zone-1', { defaultConfig: { text } }, true); });
const undo = () => act(() => { fireEvent.keyDown(window, { key: 'z', ctrlKey: true }); });
const toolbar = () => toolbarProps[toolbarProps.length - 1];
/** Every recovery draft this device holds for the template, whatever its key. */
const storedDraftTexts = (): string[] => {
  const out: string[] = [];
  for (let i = 0; i < window.localStorage.length; i++) {
    const key = window.localStorage.key(i) || '';
    if (!key.startsWith('educms_builder_draft_tpl-1')) continue;
    try { out.push(JSON.parse(window.localStorage.getItem(key) || '{}').zones?.[0]?.defaultConfig?.text); } catch { /* skip */ }
  }
  return out;
};
/** A draft left by an earlier session — the key every version of the editor reads. */
const seedDraft = (text: string, over: Record<string, unknown> = {}) => {
  window.localStorage.setItem('educms_builder_draft_tpl-1', JSON.stringify({
    templateId: 'tpl-1', savedAt: Date.now(), baseUpdatedAt: T0, zones: [zoneRow(text)],
    meta: { name: 'Lobby board', description: '', screenWidth: 1920, screenHeight: 1080, bgColor: '#ffffff', bgGradient: '', bgImage: '' },
    isTouchEnabled: false, idleResetMs: 60000, ...over,
  }));
};
/** Wait out the 3 s local autosave. */
function waitForLocalAutosave() {
  act(() => { jest.advanceTimersByTime(3100); });
}
const restoredTemplate = (text: string, updatedAt: string) => ({ ...makeTemplate({ updatedAt }, text) });
async function openHistoryAndRestore() {
  act(() => { toolbar().onOpenHistory(); });
  const history = screen.getByRole('dialog', { name: /version history/i });
  await act(async () => { fireEvent.click(within(history).getByRole('button', { name: /restore/i })); });
  await flush();
}
const stale = () => Object.assign(new Error('stale'), { status: 409, code: 'TEMPLATE_STALE', body: { serverUpdatedAt: '2026-12-12T09:30:00.000Z' } });

beforeEach(() => {
  for (const m of [metaMutate, zonesMutate, createMutate, deleteMutate, restoreMutate, routerPush, apiFetchMock, appConfirmMock, appChooseMock, appPromptMock]) m.mockReset();
  apiFetchMock.mockResolvedValue([]);
  toolbarProps.length = 0;
  versions = [{ id: 'v-earlier', createdAt: '2026-12-11T08:00:00.000Z' }];
  window.localStorage.clear();
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2026-12-12T12:00:00.000Z'));
});
afterEach(() => { jest.useRealTimers(); window.localStorage.clear(); });

describe('B16 — restoring a version over unsaved edits', () => {
  function openWithUnsavedText() {
    render(<BuilderShell template={makeTemplate()} onBack={() => {}} onSaved={() => {}} />);
    type('Not yet saved');
    waitForLocalAutosave();
    expect(storedDraftTexts()).toContain('Not yet saved');
  }

  it('asks before replacing dirty work; "keep editing" restores nothing', async () => {
    appChooseMock.mockResolvedValue('cancel');
    openWithUnsavedText();
    await openHistoryAndRestore();
    expect(appChooseMock).toHaveBeenCalledTimes(1);
    expect(restoreMutate).not.toHaveBeenCalled();
    expect(canvasText()).toBe('Not yet saved');
    expect(storedDraftTexts()).toContain('Not yet saved');
  });

  it('a successful restore is one undo step, and the unsaved text stays recoverable on this device', async () => {
    appChooseMock.mockResolvedValue('alternate'); // restore, keep a copy
    restoreMutate.mockResolvedValue(restoredTemplate('Earlier', '2026-12-12T09:00:00.000Z'));
    openWithUnsavedText();
    await openHistoryAndRestore();
    expect(appChooseMock).toHaveBeenCalledTimes(1);
    expect(canvasText()).toBe('Earlier');
    // The recoverable copy holds the DIRTY state (a backup of the last saved
    // version could not: the text was never saved).
    expect(storedDraftTexts()).toContain('Not yet saved');
    expect(useBuilderStore.getState().serverUpdatedAt).toBe('2026-12-12T09:00:00.000Z');
    undo();
    expect(canvasText()).toBe('Not yet saved');
    expect(useBuilderStore.getState().isDirty).toBe(true);
  });

  it('the kept copy is offered back at once, and restoring it is itself undoable', async () => {
    appChooseMock.mockResolvedValue('alternate');
    restoreMutate.mockResolvedValue(restoredTemplate('Earlier', '2026-12-12T09:00:00.000Z'));
    openWithUnsavedText();
    await openHistoryAndRestore();
    const bar = screen.getByTestId('draft-recovery-bar');
    await act(async () => { fireEvent.click(within(bar).getByRole('button', { name: /^restore$/i })); });
    await flush();
    expect(canvasText()).toBe('Not yet saved');
    undo();
    expect(canvasText()).toBe('Earlier');
  });

  it('"save, then restore" saves first and restores against the copy it just saved', async () => {
    appChooseMock.mockResolvedValue('confirm');
    metaMutate.mockResolvedValue({ id: 'tpl-1', updatedAt: '2026-12-12T08:30:00.000Z' });
    zonesMutate.mockResolvedValue({ id: 'tpl-1', updatedAt: '2026-12-12T08:30:01.000Z' });
    restoreMutate.mockResolvedValue(restoredTemplate('Earlier', '2026-12-12T09:00:00.000Z'));
    openWithUnsavedText();
    await openHistoryAndRestore();
    expect((zonesMutate.mock.calls[0][0] as any).zones[0].defaultConfig.text).toBe('Not yet saved');
    expect(restoreMutate).toHaveBeenCalledWith(expect.objectContaining({ versionId: 'v-earlier', expectedUpdatedAt: '2026-12-12T08:30:01.000Z' }));
    expect(canvasText()).toBe('Earlier');
  });

  it('"save, then restore" with a save that fails restores nothing', async () => {
    appChooseMock.mockResolvedValue('confirm');
    zonesMutate.mockRejectedValue(new Error('offline')); // the save request (one since 2026-12-12)
    openWithUnsavedText();
    await openHistoryAndRestore();
    expect(restoreMutate).not.toHaveBeenCalled();
    expect(canvasText()).toBe('Not yet saved');
  });

  it('a FAILED restore changes nothing: the text, the dirty flag and the draft all stay', async () => {
    appChooseMock.mockResolvedValue('alternate');
    restoreMutate.mockRejectedValue(Object.assign(new Error('Service unavailable'), { status: 503 }));
    openWithUnsavedText();
    await openHistoryAndRestore();
    expect(canvasText()).toBe('Not yet saved');
    expect(useBuilderStore.getState().isDirty).toBe(true);
    expect(storedDraftTexts()).toEqual(['Not yet saved']); // one draft, not a second "kept" one
    expect(screen.getByTestId('restore-error')).toHaveTextContent('Service unavailable');
  });

  it('a CONFLICTING restore changes nothing; Overwrite then restores without asking twice, still undoable', async () => {
    appChooseMock.mockResolvedValue('alternate');
    restoreMutate.mockRejectedValueOnce(stale()).mockResolvedValueOnce(restoredTemplate('Earlier', '2026-12-12T09:45:00.000Z'));
    openWithUnsavedText();
    await openHistoryAndRestore();
    expect(canvasText()).toBe('Not yet saved');
    expect(useBuilderStore.getState().isDirty).toBe(true);
    expect(storedDraftTexts()).toContain('Not yet saved');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^overwrite$/i })); });
    await flush();
    expect(appChooseMock).toHaveBeenCalledTimes(1);
    expect(restoreMutate).toHaveBeenCalledTimes(2);
    expect((restoreMutate.mock.calls[1][0] as any).expectedUpdatedAt).toBeUndefined();
    expect(canvasText()).toBe('Earlier');
    expect(storedDraftTexts()).toContain('Not yet saved');
    undo();
    expect(canvasText()).toBe('Not yet saved');
  });

  it('with nothing unsaved a restore does not ask, and is still undoable', async () => {
    restoreMutate.mockResolvedValue(restoredTemplate('Earlier', '2026-12-12T09:00:00.000Z'));
    render(<BuilderShell template={makeTemplate()} onBack={() => {}} onSaved={() => {}} />);
    await openHistoryAndRestore();
    expect(appChooseMock).not.toHaveBeenCalled();
    expect(canvasText()).toBe('Earlier');
    expect(useBuilderStore.getState().isDirty).toBe(false);
    undo();
    expect(canvasText()).toBe('Original');
  });
});

describe('B17 — recovering a local draft', () => {
  const restoreButton = () => within(screen.getByTestId('draft-recovery-bar')).getByRole('button', { name: /^restore$/i });

  it('work typed after the offer appeared: Restore warns, replaces in one step, and Undo returns the newer work', async () => {
    appConfirmMock.mockResolvedValue(true);
    seedDraft('My local draft');
    render(<BuilderShell template={makeTemplate()} onBack={() => {}} onSaved={() => {}} />);
    type('New work since reopening');
    await act(async () => { fireEvent.click(restoreButton()); });
    await flush();
    expect(appConfirmMock).toHaveBeenCalledTimes(1);
    expect(canvasText()).toBe('My local draft');
    undo();
    expect(canvasText()).toBe('New work since reopening');
  });

  it('declining that warning keeps the newer work and the offer', async () => {
    appConfirmMock.mockResolvedValue(false);
    seedDraft('My local draft');
    render(<BuilderShell template={makeTemplate()} onBack={() => {}} onSaved={() => {}} />);
    type('New work since reopening');
    await act(async () => { fireEvent.click(restoreButton()); });
    await flush();
    expect(canvasText()).toBe('New work since reopening');
    expect(restoreButton()).toBeInTheDocument();
    expect(storedDraftTexts()).toContain('My local draft');
  });

  it('new work typed while the offer is open never overwrites the offered draft', async () => {
    seedDraft('My local draft');
    render(<BuilderShell template={makeTemplate()} onBack={() => {}} onSaved={() => {}} />);
    type('New work since reopening');
    waitForLocalAutosave();
    expect(storedDraftTexts().sort()).toEqual(['My local draft', 'New work since reopening']);
  });

  it('restoring with nothing changed does not ask, is undoable back to the saved copy, and stays unsaved', async () => {
    seedDraft('My local draft');
    render(<BuilderShell template={makeTemplate()} onBack={() => {}} onSaved={() => {}} />);
    await act(async () => { fireEvent.click(restoreButton()); });
    await flush();
    expect(appConfirmMock).not.toHaveBeenCalled();
    expect(canvasText()).toBe('My local draft');
    expect(useBuilderStore.getState().isDirty).toBe(true);
    expect(storedDraftTexts()).toEqual(['My local draft']); // adopted, not duplicated
    undo();
    expect(canvasText()).toBe('Original');
  });

  it('a Save made before answering the offer withdraws it', async () => {
    metaMutate.mockResolvedValue({ id: 'tpl-1', updatedAt: '2026-12-12T08:30:00.000Z' });
    zonesMutate.mockResolvedValue({ id: 'tpl-1', updatedAt: '2026-12-12T08:30:01.000Z' });
    seedDraft('My local draft');
    render(<BuilderShell template={makeTemplate()} onBack={() => {}} onSaved={() => {}} />);
    expect(restoreButton()).toBeInTheDocument();
    type('A fresh version');
    await act(async () => { fireEvent.keyDown(window, { key: 's', ctrlKey: true }); });
    await flush();
    expect(useBuilderStore.getState().isDirty).toBe(false);
    expect(screen.queryByTestId('draft-recovery-bar')).toBeNull();
    expect(screen.queryByRole('button', { name: /^restore$/i })).toBeNull();
    expect(canvasText()).toBe('A fresh version');
  });

  it('a draft with no recorded base that is older than the saved copy is not offered (and not deleted)', () => {
    seedDraft('Stale draft', { baseUpdatedAt: undefined, savedAt: Date.parse(T0) - 60_000 });
    render(<BuilderShell template={makeTemplate()} onBack={() => {}} onSaved={() => {}} />);
    expect(screen.queryByTestId('draft-recovery-bar')).toBeNull();
    expect(storedDraftTexts()).toEqual(['Stale draft']);
  });

  it('an offer passed over by a Save is not offered again on the next open', async () => {
    metaMutate.mockResolvedValue({ id: 'tpl-1', updatedAt: '2026-12-12T08:30:00.000Z' });
    zonesMutate.mockResolvedValue({ id: 'tpl-1', updatedAt: '2026-12-12T08:30:01.000Z' });
    seedDraft('My local draft');
    const first = render(<BuilderShell template={makeTemplate()} onBack={() => {}} onSaved={() => {}} />);
    type('A fresh version');
    await act(async () => { fireEvent.keyDown(window, { key: 's', ctrlKey: true }); });
    await flush();
    first.unmount();
    render(<BuilderShell template={makeTemplate({ updatedAt: '2026-12-12T08:30:01.000Z' }, 'A fresh version')} onBack={() => {}} onSaved={() => {}} />);
    expect(screen.queryByTestId('draft-recovery-bar')).toBeNull();
    expect(canvasText()).toBe('A fresh version');
  });

  it('a draft newer than a saved copy that changed underneath it is offered as a choice between the two', () => {
    seedDraft('Made on the old copy', { baseUpdatedAt: '2026-12-01T00:00:00.000Z' });
    render(<BuilderShell template={makeTemplate()} onBack={() => {}} onSaved={() => {}} />);
    const offer = screen.getByTestId('draft-offer');
    expect(offer).toHaveAttribute('data-draft-standing', 'diverged');
    expect(offer).toHaveTextContent(/saved copy was changed after that/i);
  });

  it('Discard removes that draft and nothing else', async () => {
    seedDraft('My local draft');
    render(<BuilderShell template={makeTemplate()} onBack={() => {}} onSaved={() => {}} />);
    await act(async () => { fireEvent.click(within(screen.getByTestId('draft-recovery-bar')).getByRole('button', { name: /^discard$/i })); });
    expect(storedDraftTexts()).toEqual([]);
    expect(canvasText()).toBe('Original');
    expect(screen.queryByTestId('draft-recovery-bar')).toBeNull();
  });
});

describe('B18 — two tabs, one template', () => {
  it('tab B\'s save does not delete tab A\'s draft, and A recovers it over B\'s version by choice, undoably', async () => {
    // Tab B (this mount) starts a save whose zone response is delayed.
    metaMutate.mockResolvedValue({ id: 'tpl-1', updatedAt: '2026-12-12T08:30:00.000Z' });
    let releaseB!: (v: unknown) => void;
    zonesMutate.mockImplementationOnce(() => new Promise((res) => { releaseB = res; }));
    const b = render(<BuilderShell template={makeTemplate()} onBack={() => {}} onSaved={() => {}} />);
    type('B version');
    await act(async () => { fireEvent.keyDown(window, { key: 's', ctrlKey: true }); });
    await flush();
    expect(zonesMutate).toHaveBeenCalledTimes(1);
    // Meanwhile tab A edits and its 3 s local autosave lands.
    seedDraft('A draft');
    // B's response arrives.
    const bSavedAt = new Date(Date.now() - 1000).toISOString();
    await act(async () => { releaseB({ id: 'tpl-1', updatedAt: bSavedAt }); });
    await flush();
    expect(useBuilderStore.getState().isDirty).toBe(false);
    expect(storedDraftTexts()).toEqual(['A draft']); // B cleared its own draft only
    b.unmount();

    // Tab A is interrupted and reopened: it loads B's version…
    appConfirmMock.mockResolvedValue(true);
    render(<BuilderShell template={makeTemplate({ updatedAt: bSavedAt }, 'B version')} onBack={() => {}} onSaved={() => {}} />);
    expect(canvasText()).toBe('B version');
    // …and is offered its own newer draft, named as newer than a changed copy.
    const offer = screen.getByTestId('draft-offer');
    expect(offer).toHaveAttribute('data-draft-standing', 'diverged');
    await act(async () => { fireEvent.click(within(offer).getByRole('button', { name: /^restore$/i })); });
    await flush();
    expect(canvasText()).toBe('A draft');
    undo();
    expect(canvasText()).toBe('B version'); // B's work was never silently replaced
  });

  it('each tab writes its own draft: a second session never writes over the first one\'s', () => {
    const a = render(<BuilderShell template={makeTemplate()} onBack={() => {}} onSaved={() => {}} />);
    type('From tab A');
    waitForLocalAutosave();
    a.unmount(); // interrupted: no save, no cleanup
    render(<BuilderShell template={makeTemplate()} onBack={() => {}} onSaved={() => {}} />);
    type('From tab B');
    waitForLocalAutosave();
    expect(storedDraftTexts().sort()).toEqual(['From tab A', 'From tab B']);
  });
});

describe('B21 — "Try again" after a failed Save as copy', () => {
  const lockedTemplate = () => makeTemplate({}, 'Welcome', { locked: true });
  const unavailable = () => Object.assign(new Error('Service unavailable'), { status: 503 });
  // The copy as the API states it: made, and not written since (created =
  // updated), so a retry knows it is still as this operation left it.
  const COPY_MADE = '2026-12-12T09:00:00.000Z';
  const copyAsMade = (id: string) => ({ id, createdAt: COPY_MADE, updatedAt: COPY_MADE });
  function mockApi() {
    apiFetchMock.mockImplementation(async (path: string) => (path === '/templates/copy-1' ? copyAsMade('copy-1') : []));
  }
  async function saveAsCopy() {
    await act(async () => { toolbar().onSaveAs(); });
    await flush();
  }
  async function tryAgain() {
    await act(async () => { fireEvent.click(within(screen.getByTestId('save-error-bar')).getByRole('button', { name: /try again/i })); });
    await flush();
  }

  it('the zone write fails once: the retry finishes the SAME copy — one template, with its lock', async () => {
    mockApi();
    appPromptMock.mockResolvedValue('Lobby board copy');
    createMutate.mockResolvedValue(copyAsMade('copy-1'));
    metaMutate.mockResolvedValue({ id: 'copy-1' });
    zonesMutate.mockRejectedValueOnce(unavailable()).mockResolvedValue({ id: 'copy-1' });
    render(<BuilderShell template={lockedTemplate()} onBack={() => {}} onSaved={() => {}} />);
    await saveAsCopy();
    expect(screen.getByTestId('save-error-bar')).toBeInTheDocument();
    await tryAgain();

    expect(createMutate).toHaveBeenCalledTimes(1); // not a second template
    expect(zonesMutate).toHaveBeenCalledTimes(2);
    for (const call of zonesMutate.mock.calls) expect((call[0] as any).id).toBe('copy-1');
    const finalZones = (zonesMutate.mock.calls[1][0] as any).zones;
    expect(finalZones[0].locked).toBe(true);
    expect(finalZones[0].defaultConfig.text).toBe('Welcome');
    expect(deleteMutate).not.toHaveBeenCalled(); // nothing is rolled back by deleting
    expect(routerPush).toHaveBeenCalledWith('/s1/templates/builder/copy-1');
    expect(screen.queryByTestId('save-error-bar')).toBeNull();
  });

  it('the create response never arrives: the retry sends the SAME idempotency key', async () => {
    mockApi();
    appPromptMock.mockResolvedValue('Lobby board copy');
    createMutate.mockRejectedValueOnce(new Error('Failed to fetch')).mockResolvedValue(copyAsMade('copy-1'));
    metaMutate.mockResolvedValue({ id: 'copy-1' });
    zonesMutate.mockResolvedValue({ id: 'copy-1' });
    render(<BuilderShell template={lockedTemplate()} onBack={() => {}} onSaved={() => {}} />);
    await saveAsCopy();
    await tryAgain();
    const keys = createMutate.mock.calls.map((c) => (c[0] as any).idempotencyKey);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toEqual(expect.stringMatching(/^[A-Za-z0-9_-]{16,128}$/));
    expect(keys[1]).toBe(keys[0]);
  });

  it('asking for the same copy again after dismissing the error continues it; a new copy afterwards is a new one', async () => {
    mockApi();
    appPromptMock.mockResolvedValue('Lobby board copy');
    createMutate.mockResolvedValue(copyAsMade('copy-1'));
    metaMutate.mockResolvedValue({ id: 'copy-1' });
    zonesMutate.mockRejectedValueOnce(unavailable()).mockResolvedValue({ id: 'copy-1' });
    render(<BuilderShell template={lockedTemplate()} onBack={() => {}} onSaved={() => {}} />);
    await saveAsCopy();
    await act(async () => { fireEvent.click(within(screen.getByTestId('save-error-bar')).getByRole('button', { name: /dismiss/i })); });
    await saveAsCopy(); // the operator presses "Save as copy" again, same name
    expect(createMutate).toHaveBeenCalledTimes(1);
    expect(routerPush).toHaveBeenCalledWith('/s1/templates/builder/copy-1');

    createMutate.mockResolvedValue(copyAsMade('copy-2'));
    await saveAsCopy(); // a deliberate second copy
    expect(createMutate).toHaveBeenCalledTimes(2);
    expect((createMutate.mock.calls[1][0] as any).idempotencyKey).not.toBe((createMutate.mock.calls[0][0] as any).idempotencyKey);
  });

  it('a page the first attempt already made is reused by the retry, not made twice', async () => {
    const pages: Array<{ id: string; name: string; isDefault: boolean }> = [];
    const posts: string[] = [];
    apiFetchMock.mockImplementation(async (path: string, init?: { method?: string; body?: string }) => {
      if (path === '/templates/copy-1') return copyAsMade('copy-1');
      if (path === '/templates/copy-1/scenes' && init?.method === 'POST') {
        const name = JSON.parse(init.body || '{}').name as string;
        posts.push(name);
        const page = { id: `copy-page-${pages.length + 1}`, name, isDefault: false };
        pages.push(page);
        return page;
      }
      if (path === '/templates/copy-1/scenes') return pages;
      return {};
    });
    appPromptMock.mockResolvedValue('Kiosk copy');
    createMutate.mockResolvedValue(copyAsMade('copy-1'));
    metaMutate.mockResolvedValue({ id: 'copy-1' });
    zonesMutate.mockRejectedValueOnce(unavailable()).mockResolvedValue({ id: 'copy-1' });
    const kiosk = makeTemplate({
      isTouchEnabled: true,
      scenes: [
        { id: 'p-home', templateId: 'tpl-1', name: 'Home', sortOrder: 0, isDefault: true },
        { id: 'p-map', templateId: 'tpl-1', name: 'Map', sortOrder: 1, isDefault: false },
      ] as unknown as Template['scenes'],
    } as Partial<Template>, 'Welcome', { sceneId: 'p-map' });
    render(<BuilderShell template={kiosk} onBack={() => {}} onSaved={() => {}} />);
    await saveAsCopy();
    await tryAgain();
    expect(posts).toEqual(['Home', 'Map']); // each page once, across both attempts
    const finalZones = (zonesMutate.mock.calls[1][0] as any).zones;
    expect(finalZones[0].sceneId).toBe(pages.find((p) => p.name === 'Map')!.id);
  });

  it('a failed save is reported once: the bar, not the bar and the chip and a toast', async () => {
    mockApi();
    appPromptMock.mockResolvedValue('Lobby board copy');
    createMutate.mockResolvedValue(copyAsMade('copy-1'));
    metaMutate.mockResolvedValue({ id: 'copy-1' });
    zonesMutate.mockRejectedValue(unavailable());
    render(<BuilderShell template={lockedTemplate()} onBack={() => {}} onSaved={() => {}} />);
    await saveAsCopy();
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(toolbar().saveErrorInBar).toBe(true);
    // The save mutations opt out of the global error toast.
    expect(hookOptions.create).toEqual({ suppressGlobalError: true });
    expect(hookOptions.update).toEqual({ suppressGlobalError: true });
    expect(hookOptions.zones).toEqual({ suppressGlobalError: true });
    // And the toolbar chip stays quiet while the bar is up.
    const { SaveStatusChip } = toolbarModule as unknown as { SaveStatusChip: (p: Record<string, unknown>) => React.ReactElement | null };
    const chip = render(<SaveStatusChip status="error" isDirty error="Service unavailable" errorShownElsewhere lastSavedAt={null} />);
    expect(within(chip.container).queryByRole('alert')).toBeNull();
    expect(chip.container).not.toHaveTextContent(/save failed/i);
  });
});

describe('regression guard — "Saved" flips to unsaved the moment something changes', () => {
  it('typing after a save marks the template unsaved immediately', async () => {
    metaMutate.mockResolvedValue({ id: 'tpl-1', updatedAt: '2026-12-12T08:30:00.000Z' });
    zonesMutate.mockResolvedValue({ id: 'tpl-1', updatedAt: '2026-12-12T08:30:01.000Z' });
    render(<BuilderShell template={makeTemplate()} onBack={() => {}} onSaved={() => {}} />);
    type('First version');
    await act(async () => { fireEvent.keyDown(window, { key: 's', ctrlKey: true }); });
    await flush();
    expect(toolbar().saveStatus).toBe('saved');
    expect(toolbarModule.showsPutOnScreenCta('saved', useBuilderStore.getState().isDirty, Date.now())).toBe(true);
    type('Second version');
    expect(useBuilderStore.getState().isDirty).toBe(true);
    expect(toolbarModule.showsPutOnScreenCta(toolbar().saveStatus, useBuilderStore.getState().isDirty, Date.now())).toBe(false);
  });
});

/**
 * 2026-12-13 — a version restore can change WHICH pages the design has: it
 * removes the pages the version did not have and makes the ones it did, under
 * new ids. Pages are saved the moment they change and Undo cannot bring one
 * back. So such a restore starts a fresh undo history (and says so), and a
 * kept copy or draft whose widgets sat on a page that is gone is never applied
 * without saying where they go.
 */
describe('a version restore that changes the pages', () => {
  const HOME = { id: 'home', templateId: 'tpl-1', name: 'Home', sortOrder: 0, isDefault: true };
  const MENU = { id: 'menu', templateId: 'tpl-1', name: 'Menu', sortOrder: 1, isDefault: false };
  const title = (text: string) => zoneRow(text, { sceneId: 'home' });
  const dish = (sceneId: string | null = 'menu') => zoneRow('Soup', { id: 'dish', name: 'Dish', sceneId });
  const toMenu = (target = 'menu') => zoneRow('Menu', { id: 'btn', name: 'Open menu', widgetType: 'TOUCH_BUTTON', sceneId: 'home', touchAction: { type: 'goto-scene', target } });
  const kiosk = (zones: unknown[], scenes: unknown[], updatedAt = T0) =>
    makeTemplate({ zones: zones as Template['zones'], scenes: scenes as Template['scenes'], updatedAt, isTouchEnabled: true } as Partial<Template>);
  const st = () => useBuilderStore.getState();
  const zoneById = (id: string) => st().zones.find((z) => z.id === id);
  const restoreButton = () => within(screen.getByTestId('draft-recovery-bar')).getByRole('button', { name: /^restore$/i });
  const V1 = '2026-12-12T09:00:00.000Z';

  it('the restore REMOVES a page: Ctrl+Z brings nothing back, and the editor says why', async () => {
    restoreMutate.mockResolvedValue(kiosk([title('Earlier')], [HOME], V1));
    render(<BuilderShell template={kiosk([title('Original'), dish(), toMenu()], [HOME, MENU])} onBack={() => {}} onSaved={() => {}} />);
    await openHistoryAndRestore();
    expect(st().scenes.map((s) => s.id)).toEqual(['home']);
    expect(st().zones.map((z) => z.id)).toEqual(['zone-1']);
    undo();
    // Not the Menu page's widget on Home, not an unsaved design whose page is gone.
    expect(st().zones.map((z) => z.id)).toEqual(['zone-1']);
    expect(canvasText()).toBe('Earlier');
    expect(st().isDirty).toBe(false);
    expect(screen.getByTestId('restore-pages-notice')).toHaveTextContent(/undo/i);
    expect(screen.getByTestId('restore-pages-notice')).toHaveTextContent(/version history/i);
  });

  it('the restore MAKES a deleted page again: Undo does not empty it, and the editor says why', async () => {
    const menu2 = { ...MENU, id: 'menu-2' };
    restoreMutate.mockResolvedValue(kiosk([title('Earlier'), dish('menu-2'), toMenu('menu-2')], [HOME, menu2], V1));
    render(<BuilderShell template={kiosk([title('Original')], [HOME])} onBack={() => {}} onSaved={() => {}} />);
    await openHistoryAndRestore();
    expect(zoneById('dish')?.sceneId).toBe('menu-2');
    undo();
    expect(st().zones.map((z) => z.id)).toEqual(['zone-1', 'dish', 'btn']);
    expect(st().isDirty).toBe(false);
    expect(screen.getByTestId('restore-pages-notice')).toBeInTheDocument();
  });

  it('the same pages: the restore is still one undo step and no notice is shown', async () => {
    restoreMutate.mockResolvedValue(kiosk([title('Earlier'), dish()], [HOME, MENU], V1));
    render(<BuilderShell template={kiosk([title('Original'), dish()], [HOME, MENU])} onBack={() => {}} onSaved={() => {}} />);
    await openHistoryAndRestore();
    expect(canvasText()).toBe('Earlier');
    undo();
    expect(canvasText()).toBe('Original');
    expect(screen.queryByTestId('restore-pages-notice')).toBeNull();
  });

  it('unsaved edits + a restore that removes a page: the kept copy is not applied until the editor has said where its widgets go', async () => {
    appChooseMock.mockResolvedValue('alternate'); // restore and keep a copy
    restoreMutate.mockResolvedValue(kiosk([title('Earlier')], [HOME], V1));
    render(<BuilderShell template={kiosk([title('Original'), dish(), toMenu()], [HOME, MENU])} onBack={() => {}} onSaved={() => {}} />);
    type('Not yet saved');
    await openHistoryAndRestore();
    expect(st().zones.map((z) => z.id)).toEqual(['zone-1']);
    expect(screen.getByTestId('restore-pages-notice')).toHaveTextContent(/kept on this device/i);

    // "Keep editing": nothing is applied, the copy is still offered.
    appConfirmMock.mockResolvedValueOnce(false);
    await act(async () => { fireEvent.click(restoreButton()); });
    await flush();
    expect(appConfirmMock).toHaveBeenCalledTimes(1);
    const said = String(appConfirmMock.mock.calls[0][0].message);
    expect(said).toMatch(/1 widget/);
    expect(said).toMatch(/Menu/);
    expect(said).toMatch(/1 button link/);
    expect(st().zones.map((z) => z.id)).toEqual(['zone-1']);
    expect(canvasText()).toBe('Earlier');
    expect(storedDraftTexts()).toContain('Not yet saved');

    // Accepted: every widget of the copy is there, none on a page that is gone.
    appConfirmMock.mockResolvedValueOnce(true);
    await act(async () => { fireEvent.click(restoreButton()); });
    await flush();
    expect(canvasText()).toBe('Not yet saved');
    expect(st().zones.map((z) => z.id).sort()).toEqual(['btn', 'dish', 'zone-1']);
    expect(zoneById('dish')?.sceneId ?? null).toBeNull(); // Shared, as the dialog said
    expect(zoneById('btn')?.touchAction ?? null).toBeNull(); // the link the dialog said would end
    expect(st().zones.some((z) => z.sceneId === 'menu')).toBe(false);
    expect(st().isDirty).toBe(true);
    undo(); // applying the copy is one step back to the restored version
    expect(st().zones.map((z) => z.id)).toEqual(['zone-1']);
    expect(canvasText()).toBe('Earlier');
  });

  it('a draft from an earlier session whose page was removed and made again: its widgets follow the page name, and the editor says so first', async () => {
    const menu2 = { ...MENU, id: 'menu-2' };
    window.localStorage.setItem('educms_builder_draft_tpl-1::earlier-session', JSON.stringify({
      templateId: 'tpl-1', sessionId: 'earlier-session', kind: 'autosave', savedAt: Date.now() - 60_000, baseUpdatedAt: T0,
      zones: [title('Draft text'), dish(), toMenu()], pages: [{ id: 'home', name: 'Home' }, { id: 'menu', name: 'Menu' }],
      meta: { name: 'Lobby board', description: '', screenWidth: 1920, screenHeight: 1080, bgColor: '#ffffff', bgGradient: '', bgImage: '' },
      isTouchEnabled: true, idleResetMs: 60000,
    }));
    appConfirmMock.mockResolvedValue(true);
    render(<BuilderShell template={kiosk([title('Saved')], [HOME, menu2], V1)} onBack={() => {}} onSaved={() => {}} />);
    await act(async () => { fireEvent.click(restoreButton()); });
    await flush();
    expect(appConfirmMock).toHaveBeenCalledTimes(1);
    expect(String(appConfirmMock.mock.calls[0][0].message)).toMatch(/Menu/);
    expect(zoneById('dish')?.sceneId).toBe('menu-2');
    expect((zoneById('btn')?.touchAction as { target?: string } | null)?.target).toBe('menu-2');
  });

  it('a draft whose pages all still exist is applied without that question', async () => {
    window.localStorage.setItem('educms_builder_draft_tpl-1::earlier-session', JSON.stringify({
      templateId: 'tpl-1', sessionId: 'earlier-session', kind: 'autosave', savedAt: Date.now() - 60_000, baseUpdatedAt: T0,
      zones: [title('Draft text'), dish()], pages: [{ id: 'home', name: 'Home' }, { id: 'menu', name: 'Menu' }],
      meta: { name: 'Lobby board', description: '', screenWidth: 1920, screenHeight: 1080, bgColor: '#ffffff', bgGradient: '', bgImage: '' },
      isTouchEnabled: true, idleResetMs: 60000,
    }));
    render(<BuilderShell template={kiosk([title('Saved'), dish()], [HOME, MENU])} onBack={() => {}} onSaved={() => {}} />);
    await act(async () => { fireEvent.click(restoreButton()); });
    await flush();
    expect(appConfirmMock).not.toHaveBeenCalled();
    expect(zoneById('dish')?.sceneId).toBe('menu');
  });

  it('drafts record the pages they were made on', () => {
    render(<BuilderShell template={kiosk([title('Original'), dish()], [HOME, MENU])} onBack={() => {}} onSaved={() => {}} />);
    type('Not yet saved');
    waitForLocalAutosave();
    const key = Object.keys(window.localStorage).find((k) => k.startsWith('educms_builder_draft_tpl-1::')) as string;
    expect(JSON.parse(window.localStorage.getItem(key) || '{}').pages).toEqual([{ id: 'home', name: 'Home' }, { id: 'menu', name: 'Menu' }]);
  });
});

describe('a version that needs deleted pages, restored as a copy, with unsaved edits open', () => {
  const pagesMissing = () => Object.assign(new Error('pages missing'), {
    status: 409, code: 'TEMPLATE_VERSION_PAGES_MISSING', body: { impact: { missingPages: 1, widgetsOnMissingPages: 2, linksToMissingPages: 1 } },
  });
  const draftKeys = () => Object.keys(window.localStorage).filter((k) => k.startsWith('educms_builder_draft_'));

  async function restoreAsCopyWithUnsavedText() {
    appChooseMock.mockResolvedValue('alternate'); // restore and keep a copy
    appConfirmMock.mockResolvedValue(true); // "Restore as a copy"
    restoreMutate.mockRejectedValueOnce(pagesMissing()).mockResolvedValueOnce({ id: 'tpl-copy' });
    const view = render(<BuilderShell template={makeTemplate()} onBack={() => {}} onSaved={() => {}} />);
    type('Not yet saved');
    await openHistoryAndRestore();
    await flush();
    return view;
  }

  it('the original is untouched and its unsaved edits stay on this device, under the original only', async () => {
    await restoreAsCopyWithUnsavedText();
    expect(restoreMutate).toHaveBeenCalledTimes(2);
    expect(restoreMutate.mock.calls[1][0]).toMatchObject({ id: 'tpl-1', asCopy: true });
    expect(routerPush).toHaveBeenCalledWith('/s1/templates/builder/tpl-copy');
    expect(canvasText()).toBe('Not yet saved');
    expect(useBuilderStore.getState().isDirty).toBe(true);
    expect(storedDraftTexts()).toEqual(['Not yet saved']); // one draft, no leftover "kept" copy of a restore that did not happen
    expect(draftKeys().every((k) => k.startsWith('educms_builder_draft_tpl-1::'))).toBe(true);
    expect(draftKeys().some((k) => k.includes('tpl-copy'))).toBe(false);
  });

  it('nothing is offered on the copy; reopening the original offers the unsaved edits — after a reload', async () => {
    const view = await restoreAsCopyWithUnsavedText();
    view.unmount();
    const copy = render(<BuilderShell template={makeTemplate({ id: 'tpl-copy', updatedAt: '2026-12-12T12:00:01.000Z' }, 'Earlier')} onBack={() => {}} onSaved={() => {}} />);
    expect(screen.queryByTestId('draft-recovery-bar')).toBeNull();
    copy.unmount();
    render(<BuilderShell template={makeTemplate()} onBack={() => {}} onSaved={() => {}} />);
    expect(screen.getByTestId('draft-recovery-bar')).toBeInTheDocument();
    await act(async () => { fireEvent.click(within(screen.getByTestId('draft-recovery-bar')).getByRole('button', { name: /^restore$/i })); });
    await flush();
    expect(canvasText()).toBe('Not yet saved');
  });

  it('the same when the editor stays mounted while the route moves to the copy and back', async () => {
    const view = await restoreAsCopyWithUnsavedText();
    view.rerender(<BuilderShell template={makeTemplate({ id: 'tpl-copy', updatedAt: '2026-12-12T12:00:01.000Z' }, 'Earlier')} onBack={() => {}} onSaved={() => {}} />);
    await flush();
    expect(canvasText()).toBe('Earlier');
    expect(screen.queryByTestId('draft-recovery-bar')).toBeNull();
    // Work on the copy is the copy's: it never lands in the original's draft.
    type('Copy edit');
    waitForLocalAutosave();
    expect(draftKeys().filter((k) => k.includes('tpl-copy'))).toHaveLength(1);
    expect(storedDraftTexts()).toEqual(['Not yet saved']);
    view.rerender(<BuilderShell template={makeTemplate()} onBack={() => {}} onSaved={() => {}} />);
    await flush();
    expect(canvasText()).toBe('Original');
    expect(screen.getByTestId('draft-recovery-bar')).toHaveTextContent(/unsaved changes/i);
    await act(async () => { fireEvent.click(within(screen.getByTestId('draft-recovery-bar')).getByRole('button', { name: /^restore$/i })); });
    await flush();
    expect(canvasText()).toBe('Not yet saved');
  });
});
