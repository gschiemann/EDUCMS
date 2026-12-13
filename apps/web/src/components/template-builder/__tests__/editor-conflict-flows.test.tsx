/**
 * 2026-12-12 — two owner-reported bugs in the editor's conflict flows.
 *
 * A  Restoring a draft after a save conflict let the next ORDINARY Save
 *    overwrite the other person's work. Editors A and B open the template;
 *    A saves "North hall" in text box 1; B (stale) changes text box 2 to
 *    "Saturday" and is refused (409). B reloads the page, restores its local
 *    draft and presses Save: the save carried the revision loaded at reopen,
 *    replaced every zone and removed "North hall". Nobody chose Overwrite.
 * B  A slow "Reload theirs" replaced edits made after the click: the server
 *    copy landed over them, the draft was cleared, and Undo did not help.
 *
 * The mounted BuilderShell, the real store and the real draft storage; the
 * API hooks are mocked by a small fake server that enforces the revision rule
 * the API enforces (assertNotStale: a save whose expectedUpdatedAt is older
 * than the row is refused with 409 TEMPLATE_STALE).
 */
import { render, act, fireEvent, screen, within } from '@testing-library/react';
import { BuilderShell } from '../BuilderShell';
import { useBuilderStore } from '../useBuilderStore';
import type { Template } from '../types';

const metaMutate = jest.fn();
const zonesMutate = jest.fn();
const documentMutate = jest.fn();
const restoreMutate = jest.fn();
const apiFetchMock = jest.fn();
const appConfirmMock = jest.fn();
const appChooseMock = jest.fn();
const toolbarProps: Array<Record<string, any>> = [];
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn(), replace: jest.fn() }), useParams: () => ({ schoolId: 's1' }), usePathname: () => '/s1/templates/builder/tpl-1', useSearchParams: () => new URLSearchParams() }));
jest.mock('@/hooks/use-api', () => ({
  useTemplateUsageSummary: () => ({ data: undefined }),
  useUpdateTemplate: () => ({ mutateAsync: (...a: unknown[]) => metaMutate(...a) }),
  useUpdateTemplateZones: () => ({ mutateAsync: (...a: unknown[]) => zonesMutate(...a) }),
  // The one-request Save another change introduces (settings + layout); the
  // fake server answers it with the same rule, so these tests hold either way.
  useSaveTemplateDocument: () => ({ mutateAsync: (...a: unknown[]) => documentMutate(...a) }),
  useCreateTemplate: () => ({ mutateAsync: jest.fn() }),
  useDeleteTemplate: () => ({ mutateAsync: jest.fn() }),
  useTemplateVersions: () => ({ data: [{ id: 'v-earlier', createdAt: '2026-12-11T08:00:00.000Z' }], isLoading: false, isError: false }),
  useRestoreTemplateVersion: () => ({ mutateAsync: (...a: unknown[]) => restoreMutate(...a) }),
  useTemplate: () => ({ data: undefined, isLoading: false }),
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
  appPrompt: jest.fn(),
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

const T0 = '2026-12-12T08:00:00.000Z'; // both editors opened this copy
const T1 = '2026-12-12T08:10:00.000Z'; // A saved "North hall"
const META = { name: 'Lobby board', description: '', screenWidth: 1920, screenHeight: 1080, bgColor: '#ffffff', bgGradient: '', bgImage: '' };
const zone = (id: string, text: string, x: number) => ({
  id, name: id, widgetType: 'TEXT', x, y: 0, width: 40, height: 20, zIndex: 0, sortOrder: 0, defaultConfig: { text },
});
const zonesOf = (box1: string, box2: string) => [zone('box-1', box1, 0), zone('box-2', box2, 50)];

/** The fake API: one saved row, guarded the way the real API guards it. */
const server = { box1: 'Welcome', box2: 'Friday', updatedAt: T0, tick: 0, layoutWrites: 0 };
function asTemplate(over: Partial<Template> = {}): Template {
  return {
    id: 'tpl-1', ...META, isSystem: false, scenes: [],
    zones: zonesOf(server.box1, server.box2) as unknown as Template['zones'],
    updatedAt: server.updatedAt, ...over,
  } as Template;
}
const staleError = () => Object.assign(new Error('This template was changed since you opened it.'), {
  status: 409, code: 'TEMPLATE_STALE', body: { serverUpdatedAt: server.updatedAt },
});
function guard(expected: string | undefined) {
  if (expected && Date.parse(server.updatedAt) > Date.parse(expected)) throw staleError();
}
function bump() {
  server.tick += 1;
  server.updatedAt = new Date(Date.parse(T1) + server.tick * 60_000).toISOString();
}
function wireServer() {
  metaMutate.mockImplementation(async (body: { expectedUpdatedAt?: string }) => {
    guard(body.expectedUpdatedAt);
    bump();
    return { id: 'tpl-1', updatedAt: server.updatedAt };
  });
  const writeLayout = async (body: { expectedUpdatedAt?: string; zones: Array<{ defaultConfig: { text: string } }> }) => {
    guard(body.expectedUpdatedAt);
    server.box1 = body.zones[0].defaultConfig.text;
    server.box2 = body.zones[1].defaultConfig.text;
    server.layoutWrites += 1;
    bump();
    return { id: 'tpl-1', updatedAt: server.updatedAt };
  };
  zonesMutate.mockImplementation(writeLayout);
  documentMutate.mockImplementation(writeLayout);
  apiFetchMock.mockImplementation(async (path: string) => (path === '/templates/tpl-1' ? asTemplate() : []));
}

const flush = () => act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); });
const textOf = (id: string) => (useBuilderStore.getState().zones.find((z) => z.id === id)?.defaultConfig as { text?: string } | undefined)?.text;
const type = (id: string, text: string) => act(() => { useBuilderStore.getState().updateZone(id, { defaultConfig: { text } }, true); });
const undo = () => act(() => { fireEvent.keyDown(window, { key: 'z', ctrlKey: true }); });
const save = async () => { await act(async () => { fireEvent.keyDown(window, { key: 's', ctrlKey: true }); }); await flush(); };
const waitForLocalAutosave = () => act(() => { jest.advanceTimersByTime(3100); });
const conflictBar = () => screen.queryByTestId('save-conflict-bar');
const draftTexts = (): string[][] => {
  const out: string[][] = [];
  for (let i = 0; i < window.localStorage.length; i++) {
    const key = window.localStorage.key(i) || '';
    if (!key.startsWith('educms_builder_draft_tpl-1')) continue;
    const d = JSON.parse(window.localStorage.getItem(key) || '{}');
    out.push((d.zones || []).map((z: { defaultConfig?: { text?: string } }) => z.defaultConfig?.text));
  }
  return out;
};
/** A draft an earlier session (B before its page reload) left behind. */
const seedDraft = (box1: string, box2: string, over: Record<string, unknown> = {}) => {
  window.localStorage.setItem('educms_builder_draft_tpl-1::earlier-session', JSON.stringify({
    templateId: 'tpl-1', sessionId: 'earlier-session', savedAt: Date.now() - 60_000, baseUpdatedAt: T0,
    zones: zonesOf(box1, box2), meta: META, isTouchEnabled: false, idleResetMs: 60000, kind: 'autosave', ...over,
  }));
};
const restoreOffer = async () => {
  await act(async () => { fireEvent.click(within(screen.getByTestId('draft-recovery-bar')).getByRole('button', { name: /^restore$/i })); });
  await flush();
};

beforeEach(() => {
  for (const m of [metaMutate, zonesMutate, documentMutate, restoreMutate, apiFetchMock, appConfirmMock, appChooseMock]) m.mockReset();
  Object.assign(server, { box1: 'Welcome', box2: 'Friday', updatedAt: T0, tick: 0, layoutWrites: 0 });
  toolbarProps.length = 0;
  window.localStorage.clear();
  wireServer();
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2026-12-12T12:00:00.000Z'));
});
afterEach(() => { jest.useRealTimers(); window.localStorage.clear(); });

describe('Bug A — a draft restored after a conflict never silently overwrites newer saved work', () => {
  /** The reported sequence up to B's page reload: A saved T1, B's save was refused. */
  function aSavesThenBIsRefused() {
    server.box1 = 'North hall';
    server.updatedAt = T1;
    seedDraft('Welcome', 'Saturday'); // B's unsaved edit, made on T0
  }

  it('the reported steps: restore, then an ordinary Save is refused and the conflict choices appear', async () => {
    aSavesThenBIsRefused();
    render(<BuilderShell template={asTemplate()} onBack={() => {}} onSaved={() => {}} />);
    expect(textOf('box-1')).toBe('North hall');
    expect(screen.getByTestId('draft-offer')).toHaveAttribute('data-draft-standing', 'diverged');
    await restoreOffer();
    expect(textOf('box-2')).toBe('Saturday');
    await save();
    // The server still holds A's work: nothing was replaced without a choice.
    expect(server.box1).toBe('North hall');
    expect(server.box2).toBe('Friday');
    expect(server.layoutWrites).toBe(0);
    expect(conflictBar()).toBeInTheDocument();
    // The draft is still on screen and still unsaved.
    expect(textOf('box-2')).toBe('Saturday');
    expect(useBuilderStore.getState().isDirty).toBe(true);
  });

  it('a second ordinary Save is refused again (the guard is not spent by the first refusal)', async () => {
    aSavesThenBIsRefused();
    render(<BuilderShell template={asTemplate()} onBack={() => {}} onSaved={() => {}} />);
    await restoreOffer();
    await save();
    await save();
    expect(server.layoutWrites).toBe(0);
    expect(server.box1).toBe('North hall');
    expect(conflictBar()).toBeInTheDocument();
  });

  it('Overwrite on that bar is the explicit "keep mine": it saves the draft as it is', async () => {
    aSavesThenBIsRefused();
    render(<BuilderShell template={asTemplate()} onBack={() => {}} onSaved={() => {}} />);
    await restoreOffer();
    await save();
    await act(async () => { fireEvent.click(within(conflictBar()!).getByRole('button', { name: /^overwrite$/i })); });
    await flush();
    expect(server.box2).toBe('Saturday');
    expect(server.box1).toBe('Welcome'); // the operator chose this, having been told
    expect(useBuilderStore.getState().isDirty).toBe(false);
  });

  it('the recovery bar says, before restoring, that the next Save will ask', () => {
    aSavesThenBIsRefused();
    render(<BuilderShell template={asTemplate()} onBack={() => {}} onSaved={() => {}} />);
    const offer = screen.getByTestId('draft-offer');
    expect(offer).toHaveTextContent(/saved copy was changed after that/i);
    expect(offer).toHaveTextContent(/save will ask/i);
    expect(offer).not.toHaveTextContent(/replaces it when you next save/i);
  });

  it('a draft whose base IS the loaded copy restores and saves with no conflict', async () => {
    seedDraft('Welcome', 'Saturday'); // base T0, server still T0
    render(<BuilderShell template={asTemplate()} onBack={() => {}} onSaved={() => {}} />);
    expect(screen.getByTestId('draft-offer')).toHaveAttribute('data-draft-standing', 'current');
    await restoreOffer();
    await save();
    expect(conflictBar()).toBeNull();
    expect(server.box2).toBe('Saturday');
    expect(useBuilderStore.getState().isDirty).toBe(false);
  });

  it('a draft with no recorded base (older format) that the clock calls newer: the next Save asks too', async () => {
    server.box1 = 'North hall';
    server.updatedAt = T1;
    seedDraft('Welcome', 'Saturday', { baseUpdatedAt: undefined, savedAt: Date.parse(T1) + 60_000 });
    render(<BuilderShell template={asTemplate()} onBack={() => {}} onSaved={() => {}} />);
    await restoreOffer();
    await save();
    expect(server.layoutWrites).toBe(0);
    expect(server.box1).toBe('North hall');
    expect(conflictBar()).toBeInTheDocument();
  });

  it('a restored diverged draft keeps its base across another page reload', async () => {
    aSavesThenBIsRefused();
    const first = render(<BuilderShell template={asTemplate()} onBack={() => {}} onSaved={() => {}} />);
    await restoreOffer();
    first.unmount();
    render(<BuilderShell template={asTemplate()} onBack={() => {}} onSaved={() => {}} />);
    expect(screen.getByTestId('draft-offer')).toHaveAttribute('data-draft-standing', 'diverged');
    await restoreOffer();
    await save();
    expect(server.layoutWrites).toBe(0);
    expect(server.box1).toBe('North hall');
  });

  it('"Reload theirs" after the restore: theirs on screen, and the draft comes back with Undo and from the recovery bar', async () => {
    aSavesThenBIsRefused();
    render(<BuilderShell template={asTemplate()} onBack={() => {}} onSaved={() => {}} />);
    await restoreOffer();
    await save();
    await act(async () => { fireEvent.click(within(conflictBar()!).getByRole('button', { name: /reload theirs/i })); });
    await flush();
    expect(textOf('box-1')).toBe('North hall');
    expect(textOf('box-2')).toBe('Friday');
    expect(useBuilderStore.getState().isDirty).toBe(false);
    expect(conflictBar()).toBeNull();
    // A way back: kept on this device and offered…
    expect(draftTexts()).toContainEqual(['Welcome', 'Saturday']);
    expect(screen.getByTestId('draft-offer')).toHaveAttribute('data-draft-kind', 'replaced');
    // …and Undo.
    undo();
    expect(textOf('box-2')).toBe('Saturday');
  });
});

describe('the save baseline follows Undo and Redo across a whole-document replacement', () => {
  it('Undo after "Reload theirs" puts the older baseline back: the next ordinary Save asks again', async () => {
    server.box1 = 'North hall';
    server.updatedAt = T1;
    seedDraft('Welcome', 'Saturday');
    render(<BuilderShell template={asTemplate()} onBack={() => {}} onSaved={() => {}} />);
    await restoreOffer();
    await save();
    await act(async () => { fireEvent.click(within(conflictBar()!).getByRole('button', { name: /reload theirs/i })); });
    await flush();
    expect(useBuilderStore.getState().serverUpdatedAt).toBe(T1);
    undo();
    expect(textOf('box-2')).toBe('Saturday');
    expect(useBuilderStore.getState().serverUpdatedAt).toBe(T0);
    await save();
    expect(server.layoutWrites).toBe(0);
    expect(server.box1).toBe('North hall');
    expect(conflictBar()).toBeInTheDocument();
    // Redo returns to the copy just loaded, and to its baseline.
    act(() => { fireEvent.keyDown(window, { key: 'y', ctrlKey: true }); });
    expect(textOf('box-1')).toBe('North hall');
    expect(useBuilderStore.getState().serverUpdatedAt).toBe(T1);
  });

  it('Undo after restoring a diverged draft returns to the loaded copy and its baseline: Save does not conflict', async () => {
    server.box1 = 'North hall';
    server.updatedAt = T1;
    seedDraft('Welcome', 'Saturday');
    render(<BuilderShell template={asTemplate()} onBack={() => {}} onSaved={() => {}} />);
    await restoreOffer();
    expect(useBuilderStore.getState().serverUpdatedAt).toBe(T0);
    undo();
    expect(useBuilderStore.getState().serverUpdatedAt).toBe(T1);
    type('box-2', 'Sunday');
    await save();
    expect(conflictBar()).toBeNull();
    expect(server.box1).toBe('North hall');
    expect(server.box2).toBe('Sunday');
  });

  it('a copy kept by a version restore, restored again and saved, does not conflict with that restore', async () => {
    render(<BuilderShell template={asTemplate()} onBack={() => {}} onSaved={() => {}} />);
    type('box-2', 'Mine');
    appChooseMock.mockResolvedValue('alternate');
    restoreMutate.mockImplementation(async (body: { expectedUpdatedAt?: string }) => {
      guard(body.expectedUpdatedAt);
      server.box1 = 'Earlier'; server.box2 = 'Earlier'; bump();
      return asTemplate();
    });
    act(() => { toolbarProps[toolbarProps.length - 1].onOpenHistory(); });
    const history = screen.getByRole('dialog', { name: /version history/i });
    await act(async () => { fireEvent.click(within(history).getByRole('button', { name: /restore/i })); });
    await flush();
    expect(textOf('box-1')).toBe('Earlier');
    await restoreOffer(); // the kept copy
    expect(textOf('box-2')).toBe('Mine');
    await save();
    expect(conflictBar()).toBeNull();
    expect(server.box2).toBe('Mine');
  });
});

describe('Bug B — a slow "Reload theirs" never replaces edits made after the click without asking', () => {
  /** Mine is unsaved and refused; theirs is "West hall". */
  async function reachConflict() {
    render(<BuilderShell template={asTemplate()} onBack={() => {}} onSaved={() => {}} />);
    server.box1 = 'West hall';
    server.updatedAt = T1;
    type('box-2', 'Mine');
    await save();
    expect(conflictBar()).toBeInTheDocument();
  }
  function holdTheGet() {
    let release!: () => void;
    let fail!: (e: unknown) => void;
    apiFetchMock.mockImplementation((path: string) => (path === '/templates/tpl-1'
      ? new Promise((res, rej) => { release = () => res(asTemplate()); fail = rej; })
      : Promise.resolve([])));
    return { release: async () => { await act(async () => { release(); }); await flush(); }, fail: async (e: unknown) => { await act(async () => { fail(e); }); await flush(); } };
  }
  const clickReload = async () => {
    await act(async () => { fireEvent.click(within(conflictBar()!).getByRole('button', { name: /reload theirs/i })); });
    await flush();
  };

  it('the reported steps: edits typed while the GET is held survive when the operator keeps them', async () => {
    await reachConflict();
    const get = holdTheGet();
    await clickReload();
    type('box-1', 'New');
    waitForLocalAutosave();
    appConfirmMock.mockResolvedValue(false); // "Keep editing"
    await get.release();
    expect(appConfirmMock).toHaveBeenCalledTimes(1);
    expect(textOf('box-1')).toBe('New');
    expect(useBuilderStore.getState().isDirty).toBe(true);
    expect(draftTexts()).toContainEqual(['New', 'Mine']); // the draft was not cleared
    expect(conflictBar()).toBeInTheDocument();
  });

  it('confirming the replacement: theirs lands as ONE undo step, and the newer words are kept on this device', async () => {
    await reachConflict();
    const get = holdTheGet();
    await clickReload();
    type('box-1', 'New');
    waitForLocalAutosave();
    appConfirmMock.mockResolvedValue(true);
    await get.release();
    expect(textOf('box-1')).toBe('West hall');
    expect(draftTexts()).toContainEqual(['New', 'Mine']);
    undo();
    expect(textOf('box-1')).toBe('New');
    expect(textOf('box-2')).toBe('Mine');
  });

  it('with nothing typed during the load it does not ask, and Undo still returns what was on screen', async () => {
    await reachConflict();
    await clickReload();
    expect(appConfirmMock).not.toHaveBeenCalled();
    expect(textOf('box-1')).toBe('West hall');
    expect(textOf('box-2')).toBe('Friday');
    expect(useBuilderStore.getState().serverUpdatedAt).toBe(T1);
    undo();
    expect(textOf('box-2')).toBe('Mine');
  });

  it('while the saved copy loads the bar says so and its buttons cannot be pressed again', async () => {
    await reachConflict();
    const get = holdTheGet();
    await clickReload();
    const bar = conflictBar()!;
    expect(bar).toHaveTextContent(/loading the saved copy/i);
    expect(within(bar).getByRole('button', { name: /reload theirs/i })).toBeDisabled();
    expect(within(bar).getByRole('button', { name: /^overwrite$/i })).toBeDisabled();
    await get.release();
  });

  it('a failed GET changes nothing: the text, the dirty flag, the draft and the conflict bar all stay, and it says so', async () => {
    await reachConflict();
    waitForLocalAutosave();
    const get = holdTheGet();
    await clickReload();
    await get.fail(new Error('Failed to fetch'));
    expect(textOf('box-2')).toBe('Mine');
    expect(useBuilderStore.getState().isDirty).toBe(true);
    expect(draftTexts()).toContainEqual(['Welcome', 'Mine']);
    expect(conflictBar()).toBeInTheDocument();
    expect(screen.getByTestId('reload-error')).toBeInTheDocument();
  });

  it('Discard (which reloads the saved copy) has the same protection', async () => {
    render(<BuilderShell template={asTemplate()} onBack={() => {}} onSaved={() => {}} />);
    type('box-2', 'Mine');
    const get = holdTheGet();
    appConfirmMock.mockResolvedValueOnce(true); // "Discard changes?"
    await act(async () => { toolbarProps[toolbarProps.length - 1].onDiscard(); });
    await flush();
    type('box-1', 'New');
    appConfirmMock.mockResolvedValueOnce(false); // edits made during the load: keep them
    await get.release();
    expect(appConfirmMock).toHaveBeenCalledTimes(2);
    expect(textOf('box-1')).toBe('New');
    expect(useBuilderStore.getState().isDirty).toBe(true);
  });

  it('Discard with nothing typed during the load is one undo step back to the discarded work', async () => {
    render(<BuilderShell template={asTemplate()} onBack={() => {}} onSaved={() => {}} />);
    type('box-2', 'Mine');
    appConfirmMock.mockResolvedValueOnce(true);
    await act(async () => { toolbarProps[toolbarProps.length - 1].onDiscard(); });
    await flush();
    expect(textOf('box-2')).toBe('Friday');
    expect(useBuilderStore.getState().isDirty).toBe(false);
    undo();
    expect(textOf('box-2')).toBe('Mine');
  });

  it('a slow version restore: words typed while it runs are kept on this device, and Undo returns them', async () => {
    render(<BuilderShell template={asTemplate()} onBack={() => {}} onSaved={() => {}} />);
    type('box-2', 'Mine');
    appChooseMock.mockResolvedValue('alternate'); // restore and keep a copy
    let release!: () => void;
    restoreMutate.mockImplementation(() => new Promise((res) => {
      release = () => res({ ...asTemplate({ updatedAt: '2026-12-12T09:00:00.000Z' }), zones: zonesOf('Earlier', 'Earlier') });
    }));
    act(() => { toolbarProps[toolbarProps.length - 1].onOpenHistory(); });
    const history = screen.getByRole('dialog', { name: /version history/i });
    await act(async () => { fireEvent.click(within(history).getByRole('button', { name: /restore/i })); });
    await flush();
    type('box-1', 'New');
    await act(async () => { release(); });
    await flush();
    expect(textOf('box-1')).toBe('Earlier');
    expect(draftTexts()).toContainEqual(['New', 'Mine']);
    undo();
    expect(textOf('box-1')).toBe('New');
  });
});
