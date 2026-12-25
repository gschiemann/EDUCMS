/**
 * Version history keeps the version the operator asked for, and a save with
 * nothing to save sends nothing (2026-12-14, owner-reported defects).
 *
 *  - Ctrl+S on a design with nothing unsaved (the Save button disabled) sent a
 *    save every time; each one added a version, and five presses replaced the
 *    whole history with five copies of the same design.
 *  - "Save, then restore" on the oldest of five versions: the save pushed the
 *    chosen version out of the history and the restore then failed with a
 *    generic error.
 *
 * The mounted BuilderShell, the real store and draft storage; the API hooks
 * are mocked (the server's own rules are proven by the API specs).
 */
import type React from 'react';
import { render, act, fireEvent, screen, within } from '@testing-library/react';
import { BuilderShell } from '../BuilderShell';
import { useBuilderStore } from '../useBuilderStore';
import type { Template } from '../types';
import { registerPendingFieldCommit } from '../pending-field-commit';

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
const type = (text: string) => act(() => { useBuilderStore.getState().updateZone('zone-1', { defaultConfig: { text } }, true); });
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


type SaveBody = { id?: string; keepVersionId?: string; expectedUpdatedAt?: string; zones: Array<{ defaultConfig: { text?: string } }> };
const saveCalls = () => zonesMutate.mock.calls.map((c) => c[0] as SaveBody);
const ctrlS = async () => { await act(async () => { fireEvent.keyDown(window, { key: 's', ctrlKey: true }); }); await flush(); };
const saved = (updatedAt: string, text = 'Original') => ({ ...makeTemplate({ updatedAt }, text) });
const gone = () => Object.assign(new Error('Version not found'), { status: 404, code: 'TEMPLATE_VERSION_NOT_FOUND', body: { code: 'TEMPLATE_VERSION_NOT_FOUND' } });

describe('a save with nothing unsaved sends nothing', () => {
  it('five Ctrl+S on a clean design: no request at all, and each press still answers "Saved"', async () => {
    render(<BuilderShell template={makeTemplate()} onBack={() => {}} onSaved={() => {}} />);
    expect(useBuilderStore.getState().isDirty).toBe(false);
    for (let i = 0; i < 5; i++) {
      await ctrlS();
      expect(toolbar().saveStatus).toBe('saved');
      act(() => { jest.advanceTimersByTime(3000); });
    }
    expect(zonesMutate).not.toHaveBeenCalled();
    expect(metaMutate).not.toHaveBeenCalled();
    expect(useBuilderStore.getState().serverUpdatedAt).toBe(T0);
  });

  it('the Save button (and every caller of the same save) follows the same rule', async () => {
    render(<BuilderShell template={makeTemplate()} onBack={() => {}} onSaved={() => {}} />);
    await act(async () => { await toolbar().onSave(); });
    await flush();
    expect(zonesMutate).not.toHaveBeenCalled();
  });

  it('a value still being typed in a field is committed first, and then exactly one save carries it', async () => {
    zonesMutate.mockResolvedValue(saved('2026-12-14T09:00:00.000Z', 'Typed, not yet left'));
    render(<BuilderShell template={makeTemplate()} onBack={() => {}} onSaved={() => {}} />);
    const unregister = registerPendingFieldCommit(() => {
      useBuilderStore.getState().updateZone('zone-1', { defaultConfig: { text: 'Typed, not yet left' } }, true);
    });
    try {
      await ctrlS();
    } finally {
      unregister();
    }
    expect(zonesMutate).toHaveBeenCalledTimes(1);
    expect(saveCalls()[0].zones[0].defaultConfig.text).toBe('Typed, not yet left');
    expect(useBuilderStore.getState().isDirty).toBe(false);
  });

  it('a design with unsaved work still saves on Ctrl+S, with no keepVersionId', async () => {
    zonesMutate.mockResolvedValue(saved('2026-12-14T09:00:00.000Z', 'Edited'));
    render(<BuilderShell template={makeTemplate()} onBack={() => {}} onSaved={() => {}} />);
    type('Edited');
    await ctrlS();
    expect(zonesMutate).toHaveBeenCalledTimes(1);
    expect(saveCalls()[0]).not.toHaveProperty('keepVersionId');
  });

  it('"Overwrite" on the conflict bar is not a plain save: it goes, without the guard', async () => {
    zonesMutate.mockRejectedValueOnce(stale()).mockResolvedValueOnce(saved('2026-12-14T09:05:00.000Z', 'Mine'));
    render(<BuilderShell template={makeTemplate()} onBack={() => {}} onSaved={() => {}} />);
    type('Mine');
    await ctrlS();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^overwrite$/i })); });
    await flush();
    expect(zonesMutate).toHaveBeenCalledTimes(2);
    expect(saveCalls()[1].expectedUpdatedAt).toBeUndefined();
  });

  it('a starter (system) template: Ctrl+S still makes the operator\'s own copy, as before', async () => {
    createMutate.mockResolvedValue({ id: 'tpl-copy', updatedAt: '2026-12-14T09:00:00.000Z' });
    render(<BuilderShell template={makeTemplate({ isSystem: true })} onBack={() => {}} onSaved={() => {}} />);
    await ctrlS();
    expect(createMutate).toHaveBeenCalledTimes(1);
    // The copy's own layout may be written; the starter itself never is.
    expect(saveCalls().filter((c) => c.id === 'tpl-1')).toEqual([]);
  });
});

describe('"Save, then restore" names the version being restored', () => {
  it('the save carries the chosen version\'s id; nothing else sends it', async () => {
    appChooseMock.mockResolvedValue('confirm');
    zonesMutate.mockResolvedValue(saved('2026-12-14T09:00:00.000Z', 'Clock at 15'));
    restoreMutate.mockResolvedValue(restoredTemplate('Earlier', '2026-12-14T09:00:05.000Z'));
    render(<BuilderShell template={makeTemplate()} onBack={() => {}} onSaved={() => {}} />);
    type('Clock at 15');
    await openHistoryAndRestore();
    expect(zonesMutate).toHaveBeenCalledTimes(1);
    expect(saveCalls()[0].keepVersionId).toBe('v-earlier');
    expect(saveCalls()[0].zones[0].defaultConfig.text).toBe('Clock at 15');
    expect(restoreMutate).toHaveBeenCalledTimes(1);
    expect((restoreMutate.mock.calls[0][0] as { versionId?: string }).versionId).toBe('v-earlier');
    expect(canvasText()).toBe('Earlier');
  });
});

describe('a version that is no longer in the history', () => {
  it('says so in plain words, says the work is saved, refreshes the list and leaves the canvas alone', async () => {
    restoreMutate.mockRejectedValue(gone());
    render(<BuilderShell template={makeTemplate()} onBack={() => {}} onSaved={() => {}} />);
    await openHistoryAndRestore();
    const history = screen.getByRole('dialog', { name: /version history/i });
    expect(within(history).getByText(/no longer in the history/i)).toBeInTheDocument();
    expect(within(history).getByText(/nothing was changed/i)).toBeInTheDocument();
    expect(within(history).getByText(/your work is saved/i)).toBeInTheDocument();
    expect(versionsRefetch).toHaveBeenCalled();
    expect(canvasText()).toBe('Original');
    expect(useBuilderStore.getState().isDirty).toBe(false);
    expect(useBuilderStore.getState().serverUpdatedAt).toBe(T0);
  });

  it('gone by the time "restore as a separate copy" is answered: the same words, not "the copy could not be made" (found in review)', async () => {
    const pagesMissing = Object.assign(new Error('pages'), { status: 409, code: 'TEMPLATE_VERSION_PAGES_MISSING', body: { impact: { missingPages: 1, widgetsOnMissingPages: 2, linksToMissingPages: 0 } } });
    restoreMutate.mockRejectedValueOnce(pagesMissing).mockRejectedValueOnce(gone());
    appConfirmMock.mockResolvedValue(true);
    render(<BuilderShell template={makeTemplate()} onBack={() => {}} onSaved={() => {}} />);
    await openHistoryAndRestore();
    expect(restoreMutate).toHaveBeenCalledTimes(2);
    expect((restoreMutate.mock.calls[1][0] as { asCopy?: boolean }).asCopy).toBe(true);
    const history = screen.getByRole('dialog', { name: /version history/i });
    expect(within(history).getByText(/no longer in the history/i)).toBeInTheDocument();
    expect(within(history).getByText(/your work is saved/i)).toBeInTheDocument();
    expect(versionsRefetch).toHaveBeenCalled();
    expect(routerPush).not.toHaveBeenCalled();
    expect(canvasText()).toBe('Original');
  });

  it('with unsaved work kept on the canvas ("restore and keep a copy"), it says the changes are still there and not saved yet', async () => {
    appChooseMock.mockResolvedValue('alternate');
    restoreMutate.mockRejectedValue(gone());
    render(<BuilderShell template={makeTemplate()} onBack={() => {}} onSaved={() => {}} />);
    type('Not yet saved');
    await openHistoryAndRestore();
    const history = screen.getByRole('dialog', { name: /version history/i });
    expect(within(history).getByText(/no longer in the history/i)).toBeInTheDocument();
    expect(within(history).getByText(/still on the canvas/i)).toBeInTheDocument();
    expect(within(history).queryByText(/your work is saved/i)).toBeNull();
    expect(canvasText()).toBe('Not yet saved');
    expect(useBuilderStore.getState().isDirty).toBe(true);
    expect(storedDraftTexts()).toContain('Not yet saved');
  });
});
