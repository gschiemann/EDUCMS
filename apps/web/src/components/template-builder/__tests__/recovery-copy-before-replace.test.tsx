/**
 * The copy kept on this device is real before anything is replaced, storage
 * trouble never destroys a recovery copy, and no kept work is hidden without
 * being seen (owner-reported defects).
 *
 * 1. "Restore and keep a copy" replaced the unsaved work when the copy could
 *    not be written (every draft write refused): the restore ran, no copy and
 *    no offer existed, and after a restore that changed the pages Undo could
 *    not bring the work back. "Reload theirs" had the same hole, and so did
 *    the second copy a restore writes after the request returns.
 * 2. A failed autosave said nothing: the operator kept working with nothing
 *    backed up on this device.
 * 3. A save marked every recovery offer as passed over — including one that
 *    was never shown with buttons — and none was offered again.
 *
 * The rule for 1: nothing replaces unsaved work unless a copy of exactly that
 * work is verified to be stored, or the operator has just said, in so many
 * words, to discard it.
 *
 * The mounted BuilderShell, the real store and the real draft code on a
 * storage double that refuses writes the ways browsers do; API hooks mocked.
 */
import type React from 'react';
import { render, act, fireEvent, screen, within, cleanup } from '@testing-library/react';
import { BuilderShell } from '../BuilderShell';
import { useBuilderStore } from '../useBuilderStore';
import type { Template } from '../types';
import { StorageDouble, install, restore } from './storage-double';

const metaMutate = jest.fn();
const zonesMutate = jest.fn();
const createMutate = jest.fn();
const restoreMutate = jest.fn();
const apiFetchMock = jest.fn();
const appConfirmMock = jest.fn();
const appChooseMock = jest.fn();
const appPromptMock = jest.fn();
let versions: Array<{ id: string; createdAt: string }> = [];
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the toolbar's props, as the shell passes them
const toolbarProps: Array<Record<string, any>> = [];
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn(), replace: jest.fn() }), useParams: () => ({ schoolId: 's1' }), usePathname: () => '/s1/templates/builder/tpl-1', useSearchParams: () => new URLSearchParams() }));
jest.mock('@/hooks/use-api', () => ({
  useTemplateUsageSummary: () => ({ data: undefined }),
  useUpdateTemplate: () => ({ mutateAsync: (...a: unknown[]) => metaMutate(...a) }),
  useUpdateTemplateZones: () => ({ mutateAsync: (...a: unknown[]) => zonesMutate(...a) }),
  useSaveTemplateDocument: () => ({ mutateAsync: (...a: unknown[]) => zonesMutate(...a) }),
  useCreateTemplate: () => ({ mutateAsync: (...a: unknown[]) => createMutate(...a) }),
  useDeleteTemplate: () => ({ mutateAsync: jest.fn() }),
  useTemplateVersions: () => ({ data: versions, isLoading: false, isError: false }),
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

const T0 = '2026-12-14T08:00:00.000Z';
const V1 = '2026-12-14T09:00:00.000Z';
const PREFIX = 'educms_builder_draft_';
const HOME = { id: 'home', templateId: 'tpl-1', name: 'Home', sortOrder: 0, isDefault: true };
const MENU = { id: 'menu', templateId: 'tpl-1', name: 'Menu', sortOrder: 1, isDefault: false };
const META = { name: 'Lobby board', description: '', screenWidth: 1920, screenHeight: 1080, bgColor: '#ffffff', bgGradient: '', bgImage: '' };

/** The clock, at x = `pct` %. */
const clock = (pct: number, extra: Record<string, unknown> = {}) => ({
  id: 'clock', name: 'Clock', widgetType: 'CLOCK', x: pct, y: 10, width: 20, height: 10, zIndex: 0, sortOrder: 0, defaultConfig: {}, ...extra,
});
function design(pct: number, opts: { pages?: boolean; updatedAt?: string; extraZones?: unknown[] } = {}): Template {
  return {
    id: 'tpl-1', ...META, isSystem: false,
    zones: [clock(pct, opts.pages ? { sceneId: 'home' } : {}), ...(opts.extraZones ?? [])] as unknown as Template['zones'],
    scenes: (opts.pages ? [HOME, MENU] : []) as unknown as Template['scenes'],
    updatedAt: opts.updatedAt ?? T0,
  } as Template;
}
/** The version in History: different pages (Home only) when `pages`, the clock at 60 %. */
const version = (pages: boolean) => ({
  ...design(60, { updatedAt: V1 }),
  zones: [clock(60, pages ? { sceneId: 'home' } : {})],
  scenes: pages ? [HOME] : [],
});

const st = () => useBuilderStore.getState();
const clockAt = () => st().zones.find((z) => z.id === 'clock')?.x;
const flush = () => act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); });
const moveClock = (pct: number) => act(() => { st().updateZone('clock', { x: pct }, true); });
const undo = () => act(() => { fireEvent.keyDown(window, { key: 'z', ctrlKey: true }); });
const toolbar = () => toolbarProps[toolbarProps.length - 1];
const waitForAutosave = () => act(() => { jest.advanceTimersByTime(3100); });
const draftEntries = (s: StorageDouble) => Object.fromEntries(Object.entries(s.snapshot()).filter(([k]) => k.startsWith(PREFIX)));
const keptCopies = (s: StorageDouble) => Object.entries(draftEntries(s)).filter(([, v]) => JSON.parse(v).kind === 'replaced');

async function clickHistoryRestore() {
  act(() => { toolbar().onOpenHistory(); });
  const history = screen.getByRole('dialog', { name: /version history/i });
  await act(async () => { fireEvent.click(within(history).getByRole('button', { name: /^restore$/i })); });
  await flush();
}

let store: StorageDouble;
beforeEach(() => {
  for (const m of [metaMutate, zonesMutate, createMutate, restoreMutate, apiFetchMock, appConfirmMock, appChooseMock, appPromptMock]) m.mockReset();
  apiFetchMock.mockResolvedValue([]);
  toolbarProps.length = 0;
  versions = [{ id: 'v-earlier', createdAt: '2026-12-13T08:00:00.000Z' }];
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2026-12-14T12:00:00.000Z'));
  store = install(new StorageDouble());
});
afterEach(() => { cleanup(); restore(); jest.useRealTimers(); });

/** Open, move the clock 10 % → 15 % and let its draft be written; then make
 *  every draft write fail the way `cause` says. */
function openWithUnsavedClock(opts: { pages?: boolean; cause?: 'full' | 'too-large' | 'blocked' } = {}) {
  const big = opts.cause === 'too-large' ? [{ id: 'note', name: 'Note', widgetType: 'TEXT', x: 0, y: 0, width: 5, height: 5, zIndex: 1, sortOrder: 1, defaultConfig: { text: 'x'.repeat(2 * 1024 * 1024 + 10) }, ...(opts.pages ? { sceneId: 'home' } : {}) }] : [];
  render(<BuilderShell template={design(10, { pages: opts.pages, extraZones: big })} onBack={() => {}} onSaved={() => {}} />);
  act(() => { st().select('clock'); });
  moveClock(15);
  waitForAutosave();
  if (opts.cause === 'full') { store.refuse = 'quota'; store.refusePrefix = PREFIX; }
  if (opts.cause === 'blocked') { store.refuse = 'security'; store.refusePrefix = PREFIX; }
}

describe.each([
  ['a restore that changes the pages (no Undo afterwards)', true],
  ['a restore with the same pages (Undo exists)', false],
])('Restore and keep a copy, when the copy cannot be kept — %s', (_label, pages) => {
  it('changes nothing, sends nothing, and asks', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    appChooseMock.mockResolvedValueOnce('alternate').mockResolvedValueOnce('cancel');
    restoreMutate.mockResolvedValue(version(pages));
    openWithUnsavedClock({ pages, cause: 'full' });
    const before = { drafts: draftEntries(store), past: st().past.length, selected: [...st().selectedIds], dirty: st().isDirty };
    await clickHistoryRestore();
    expect(restoreMutate).not.toHaveBeenCalled();
    expect(clockAt()).toBe(15);
    expect(st().isDirty).toBe(before.dirty);
    expect(st().past.length).toBe(before.past);
    expect(st().selectedIds).toEqual(before.selected);
    expect(draftEntries(store)).toEqual(before.drafts);
    expect(appChooseMock).toHaveBeenCalledTimes(2);
    const asked = appChooseMock.mock.calls[1][0];
    expect(asked.message).toMatch(/storage for this site is full/i);
    expect(asked.confirmLabel).toBe('Save, then restore');
    expect(asked.alternateLabel).toMatch(/lose my changes/i);
    expect(asked.cancelLabel).toBe('Keep editing');
    // Undo still steps back through the work, not through a restore.
    act(() => { st().undo(); });
    expect(clockAt()).toBe(10);
  });

  it('"Restore anyway and lose my changes" restores — the operator said so', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    appChooseMock.mockResolvedValueOnce('alternate').mockResolvedValueOnce('alternate');
    restoreMutate.mockResolvedValue(version(pages));
    openWithUnsavedClock({ pages, cause: 'full' });
    await clickHistoryRestore();
    expect(restoreMutate).toHaveBeenCalledTimes(1);
    expect(clockAt()).toBe(60);
    undo();
    expect(clockAt()).toBe(pages ? 60 : 15);
  });

  it('"Save, then restore" saves the work first through the same path, then restores', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    appChooseMock.mockResolvedValueOnce('alternate').mockResolvedValueOnce('confirm');
    zonesMutate.mockResolvedValue({ id: 'tpl-1', updatedAt: '2026-12-14T08:30:00.000Z' });
    restoreMutate.mockResolvedValue(version(pages));
    openWithUnsavedClock({ pages, cause: 'full' });
    await clickHistoryRestore();
    await flush();
    expect(zonesMutate).toHaveBeenCalledTimes(1);
    const sent = zonesMutate.mock.calls[0][0] as { zones: Array<{ name: string; x: number }> };
    expect(sent.zones.find((z) => z.name === 'Clock')?.x).toBe(15);
    expect(restoreMutate).toHaveBeenCalledWith(expect.objectContaining({ versionId: 'v-earlier', expectedUpdatedAt: '2026-12-14T08:30:00.000Z' }));
    expect(appChooseMock).toHaveBeenCalledTimes(2); // the first question is not asked again
    expect(clockAt()).toBe(60);
  });
});

describe('the reason is said in plain words', () => {
  it.each([
    ['full', /storage for this site is full/i],
    ['too-large', /too large to keep/i],
    ['blocked', /not allowing this site to store/i],
  ] as const)('%s', async (cause, said) => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    appChooseMock.mockResolvedValueOnce('alternate').mockResolvedValueOnce('cancel');
    restoreMutate.mockResolvedValue(version(false));
    openWithUnsavedClock({ cause });
    await clickHistoryRestore();
    expect(restoreMutate).not.toHaveBeenCalled();
    expect(clockAt()).toBe(15);
    expect(appChooseMock.mock.calls[1][0].message).toMatch(said);
  });
});

describe('the second copy a restore writes, for work typed while it was out', () => {
  it('cannot be kept: the newer work stays on the canvas, and the operator is asked', async () => {
    let answer!: (v: unknown) => void;
    appChooseMock.mockResolvedValueOnce('alternate').mockResolvedValueOnce('cancel');
    restoreMutate.mockReturnValue(new Promise((r) => { answer = r; }));
    openWithUnsavedClock({ pages: true });
    act(() => { toolbar().onOpenHistory(); });
    await act(async () => { fireEvent.click(within(screen.getByRole('dialog', { name: /version history/i })).getByRole('button', { name: /^restore$/i })); });
    await flush();
    expect(keptCopies(store)).toHaveLength(1); // the copy at the click: 15 %
    moveClock(17); // typed while the restore was out
    store.refuse = 'quota'; store.refusePrefix = PREFIX;
    await act(async () => { answer(version(true)); });
    await flush();
    expect(clockAt()).toBe(17);
    expect(st().isDirty).toBe(true);
    expect(appChooseMock).toHaveBeenCalledTimes(2);
    expect(appChooseMock.mock.calls[1][0].message).toMatch(/still on the canvas/i);
  });

  it('when the operator says to lose the newest work, the restored version is shown and the copy from the click stays', async () => {
    let answer!: (v: unknown) => void;
    appChooseMock.mockResolvedValueOnce('alternate').mockResolvedValueOnce('alternate');
    restoreMutate.mockReturnValue(new Promise((r) => { answer = r; }));
    openWithUnsavedClock({ pages: true });
    act(() => { toolbar().onOpenHistory(); });
    await act(async () => { fireEvent.click(within(screen.getByRole('dialog', { name: /version history/i })).getByRole('button', { name: /^restore$/i })); });
    await flush();
    moveClock(17);
    store.refuse = 'quota'; store.refusePrefix = PREFIX;
    await act(async () => { answer(version(true)); });
    await flush();
    expect(clockAt()).toBe(60);
    expect(keptCopies(store).map(([, v]) => JSON.parse(v).zones[0].x)).toEqual([15]);
    expect(screen.getByTestId('draft-recovery-bar')).toBeInTheDocument();
  });
});

describe('Reload theirs, when the copy cannot be kept', () => {
  async function conflictThenReload(answer: 'cancel' | 'alternate' | 'confirm') {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    zonesMutate.mockRejectedValueOnce(Object.assign(new Error('stale'), { status: 409, code: 'TEMPLATE_STALE', body: { serverUpdatedAt: '2026-12-14T09:30:00.000Z' } }));
    apiFetchMock.mockImplementation(async (path: string) => (path === '/templates/tpl-1' ? { ...design(40, { pages: true, updatedAt: '2026-12-14T09:30:00.000Z' }), scenes: [HOME] } : []));
    appChooseMock.mockResolvedValueOnce(answer);
    appPromptMock.mockResolvedValue(null);
    openWithUnsavedClock({ pages: true });
    await act(async () => { await toolbar().onSave(); });
    await flush();
    expect(screen.getByTestId('save-conflict-bar')).toBeInTheDocument();
    store.refuse = 'quota'; store.refusePrefix = PREFIX;
    const before = { drafts: draftEntries(store), past: st().past.length };
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /reload theirs/i })); });
    await flush();
    return before;
  }

  it('changes nothing, writes nothing to the server, and asks', async () => {
    const before = await conflictThenReload('cancel');
    expect(clockAt()).toBe(15);
    expect(st().isDirty).toBe(true);
    expect(st().past.length).toBe(before.past);
    expect(draftEntries(store)).toEqual(before.drafts);
    expect(zonesMutate).toHaveBeenCalledTimes(1); // only the save that met the conflict
    expect(screen.getByTestId('save-conflict-bar')).toBeInTheDocument();
    const asked = appChooseMock.mock.calls[0][0];
    expect(asked.message).toMatch(/storage for this site is full/i);
    expect(asked.confirmLabel).toBe('Save as copy');
    expect(asked.alternateLabel).toMatch(/load the saved copy and lose my changes/i);
    expect(asked.cancelLabel).toBe('Keep editing');
  });

  it('"Save as copy" starts a copy of the work; nothing is loaded', async () => {
    await conflictThenReload('confirm');
    expect(appPromptMock).toHaveBeenCalledTimes(1); // "What should we call this copy?"
    expect(clockAt()).toBe(15);
  });

  it('"Load the saved copy and lose my changes" loads it', async () => {
    await conflictThenReload('alternate');
    expect(clockAt()).toBe(40);
  });
});

describe('restoring kept changes over newer unsaved work (a sibling: the draft restore)', () => {
  it('the newer work is kept, verified, before it is replaced — or nothing happens', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    store.setItem(`${PREFIX}tpl-1::earlier`, JSON.stringify({
      templateId: 'tpl-1', sessionId: 'earlier', savedAt: Date.now() - 60_000, baseUpdatedAt: T0, zones: [clock(13)], meta: META,
    }));
    appConfirmMock.mockResolvedValue(true);
    appChooseMock.mockResolvedValueOnce('cancel');
    render(<BuilderShell template={design(10)} onBack={() => {}} onSaved={() => {}} />);
    moveClock(15);
    waitForAutosave();
    store.refuse = 'quota'; store.refusePrefix = PREFIX;
    const before = draftEntries(store);
    await act(async () => { fireEvent.click(within(screen.getByTestId('draft-recovery-bar')).getByRole('button', { name: /^restore$/i })); });
    await flush();
    expect(clockAt()).toBe(15);
    expect(draftEntries(store)).toEqual(before);
    expect(appChooseMock.mock.calls[0][0].message).toMatch(/storage for this site is full/i);
  });

  it('with room, the newer work becomes a kept copy before the earlier changes go on the canvas', async () => {
    store.setItem(`${PREFIX}tpl-1::earlier`, JSON.stringify({
      templateId: 'tpl-1', sessionId: 'earlier', savedAt: Date.now() - 60_000, baseUpdatedAt: T0, zones: [clock(13)], meta: META,
    }));
    appConfirmMock.mockResolvedValue(true);
    render(<BuilderShell template={design(10)} onBack={() => {}} onSaved={() => {}} />);
    moveClock(15);
    await act(async () => { fireEvent.click(within(screen.getByTestId('draft-recovery-bar')).getByRole('button', { name: /^restore$/i })); });
    await flush();
    expect(clockAt()).toBe(13);
    expect(keptCopies(store).map(([, v]) => JSON.parse(v).zones[0].x)).toEqual([15]);
  });
});

describe('a failed autosave is said while it matters', () => {
  const notice = () => screen.queryByTestId('backup-failed-notice');

  it('storage full: a standing notice says the changes are NOT backed up, with Save and Save as copy', () => {
    render(<BuilderShell template={design(10)} onBack={() => {}} onSaved={() => {}} />);
    store.refuse = 'quota'; store.refusePrefix = PREFIX;
    moveClock(15);
    waitForAutosave();
    expect(notice()).toHaveTextContent(/NOT being backed up on this device/);
    expect(notice()).toHaveTextContent(/storage for this site is full/i);
    expect(within(notice()!).getByRole('button', { name: /^save$/i })).toBeInTheDocument();
    expect(within(notice()!).getByRole('button', { name: /save as copy/i })).toBeInTheDocument();
    act(() => { jest.advanceTimersByTime(60_000); });
    expect(notice()).not.toBeNull(); // not a toast that leaves
  });

  it('full even after the rubbish is removed: still said, and nothing readable was removed', () => {
    store.setItem(`${PREFIX}tpl-other::s`, JSON.stringify({ templateId: 'tpl-other', sessionId: 's', savedAt: Date.now() - 1000, zones: [clock(5)], meta: {}, kind: 'replaced' }));
    store.setItem(`${PREFIX}tpl-gone::s`, '{unreadable');
    render(<BuilderShell template={design(10)} onBack={() => {}} onSaved={() => {}} />);
    store.capacity = store.used(); // removing the one unreadable entry is not enough
    moveClock(15);
    waitForAutosave();
    expect(notice()).toHaveTextContent(/storage for this site is full/i);
    expect(store.getItem(`${PREFIX}tpl-other::s`)).not.toBeNull();
  });

  it('it goes away when a later autosave succeeds', () => {
    render(<BuilderShell template={design(10)} onBack={() => {}} onSaved={() => {}} />);
    store.refuse = 'quota'; store.refusePrefix = PREFIX;
    moveClock(15);
    waitForAutosave();
    expect(notice()).not.toBeNull();
    store.refuse = 'none';
    moveClock(16);
    waitForAutosave();
    expect(notice()).toBeNull();
  });

  it('it goes away when the design is saved; its Save button saves', async () => {
    zonesMutate.mockResolvedValue({ id: 'tpl-1', updatedAt: '2026-12-14T08:30:00.000Z' });
    render(<BuilderShell template={design(10)} onBack={() => {}} onSaved={() => {}} />);
    store.refuse = 'security'; store.refusePrefix = PREFIX;
    moveClock(15);
    waitForAutosave();
    expect(notice()).toHaveTextContent(/not allowing this site to store/i);
    await act(async () => { fireEvent.click(within(notice()!).getByRole('button', { name: /^save$/i })); });
    await flush();
    expect(zonesMutate).toHaveBeenCalledTimes(1);
    expect(notice()).toBeNull();
  });
});

/** Four earlier sessions left unsaved work: the bar shows three, newest first. */
function seedFourSessions() {
  [13, 15, 17, 19].forEach((pct, i) => {
    store.setItem(`${PREFIX}tpl-1::session-${pct}`, JSON.stringify({
      templateId: 'tpl-1', sessionId: `session-${pct}`, savedAt: Date.now() - (4 - i) * 60_000, baseUpdatedAt: T0, zones: [clock(pct)], meta: META, kind: 'autosave',
    }));
  });
}
const offered = () => screen.queryAllByTestId('draft-offer').map((el) => el.getAttribute('data-draft-key'));
const passedOver = (pct: number) => !!JSON.parse(store.getItem(`${PREFIX}tpl-1::session-${pct}`) || '{}').passedOverAt;
const sessionKey = (pct: number) => `${PREFIX}tpl-1::session-${pct}`;

describe('a save withdraws only the offers the operator had in front of them', () => {
  it('the one that never had buttons is not passed over, is offered on the next open marked as older, and stays in the full list', async () => {
    seedFourSessions();
    zonesMutate.mockResolvedValue({ id: 'tpl-1', updatedAt: '2026-12-14T11:00:00.000Z' });
    const first = render(<BuilderShell template={design(10)} onBack={() => {}} onSaved={() => {}} />);
    expect(screen.getAllByTestId('draft-offer')).toHaveLength(3);
    moveClock(21);
    await act(async () => { await toolbar().onSave(); });
    await flush();
    expect([19, 17, 15].map(passedOver)).toEqual([true, true, true]);
    expect(passedOver(13)).toBe(false);
    first.unmount();

    render(<BuilderShell template={design(21, { updatedAt: '2026-12-14T11:00:00.000Z' })} onBack={() => {}} onSaved={() => {}} />);
    expect(offered()).toEqual([`${PREFIX}tpl-1::session-13`]);
    const offer = screen.getByTestId('draft-offer');
    expect(offer.getAttribute('data-draft-standing')).toBe('diverged');
    expect(offer).toHaveTextContent(/saved copy was changed after that/i);

    // Everything kept on this device for the design, from the bar...
    fireEvent.click(within(screen.getByTestId('draft-recovery-bar')).getByRole('button', { name: /show everything kept on this device/i }));
    const list = screen.getByRole('dialog', { name: /kept on this device/i });
    expect(within(list).getAllByTestId('kept-item')).toHaveLength(4);
    expect(within(list).getAllByTestId('kept-item').every((el) => /before the current saved copy/i.test(el.textContent || ''))).toBe(true);
    expect(within(list).getAllByRole('button', { name: /^restore/i })).toHaveLength(4);
    expect(within(list).getAllByRole('button', { name: /^discard/i })).toHaveLength(4);
  });

  it('the full list is reachable from History when the bar is not showing; opening and closing it writes nothing', () => {
    seedFourSessions();
    for (const pct of [13, 15, 17, 19]) {
      const k = `${PREFIX}tpl-1::session-${pct}`;
      store.setItem(k, JSON.stringify({ ...JSON.parse(store.getItem(k) as string), passedOverAt: Date.now() }));
    }
    render(<BuilderShell template={design(10, { updatedAt: '2026-12-14T11:00:00.000Z' })} onBack={() => {}} onSaved={() => {}} />);
    expect(screen.queryByTestId('draft-recovery-bar')).toBeNull();
    const before = store.snapshot();
    const writes = store.writes.length;
    act(() => { toolbar().onOpenHistory(); });
    fireEvent.click(within(screen.getByRole('dialog', { name: /version history/i })).getByRole('button', { name: /kept on this device/i }));
    const list = screen.getByRole('dialog', { name: /kept on this device/i });
    expect(within(list).getAllByTestId('kept-item')).toHaveLength(4);
    expect(within(list).getAllByTestId('kept-item')[0]).toHaveTextContent(/no longer shown above the canvas/i);
    fireEvent.keyDown(list, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: /kept on this device/i })).toBeNull();
    expect(store.snapshot()).toEqual(before);
    expect(store.writes.length).toBe(writes);
    expect(st().isDirty).toBe(false);
  });

  it('Restore from the list keeps the save protection; Discard of one never shown asks first', async () => {
    seedFourSessions();
    appConfirmMock.mockResolvedValueOnce(false);
    render(<BuilderShell template={design(10, { updatedAt: '2026-12-14T11:00:00.000Z' })} onBack={() => {}} onSaved={() => {}} />);
    fireEvent.click(within(screen.getByTestId('draft-recovery-bar')).getByRole('button', { name: /show everything kept on this device/i }));
    const list = () => screen.getByRole('dialog', { name: /kept on this device/i });
    const items = () => within(list()).getAllByTestId('kept-item');
    const oldest = items()[items().length - 1];
    await act(async () => { fireEvent.click(within(oldest).getByRole('button', { name: /^discard/i })); });
    expect(appConfirmMock).toHaveBeenCalledTimes(1);
    expect(store.getItem(`${PREFIX}tpl-1::session-13`)).not.toBeNull(); // they said no
    await act(async () => { fireEvent.click(within(items()[items().length - 1]).getByRole('button', { name: /^restore/i })); });
    await flush();
    expect(clockAt()).toBe(13);
    // Made on T0, the saved copy is newer: the next Save asks instead of overwriting.
    expect(st().serverUpdatedAt).toBe(T0);
  });
});

/**
 * Found by the seeded lost-work hunt: a version restore took EVERY ordinary
 * recovery offer off the bar — the three with buttons and the ones never
 * shown — without a word. With none left the whole bar went, and with it the
 * "show everything kept on this device" link, until the design was opened
 * again. A restore from History is not an answer to those offers: they stay
 * where they were, marked as made before the saved copy now on screen, and
 * nothing puts them on the way out.
 */
describe('a version restore hides no recovery offer', () => {
  it('nothing unsaved: every offer is still on the bar afterwards, none passed over, and the full list is one press away', async () => {
    seedFourSessions();
    restoreMutate.mockResolvedValue(version(false));
    render(<BuilderShell template={design(10)} onBack={() => {}} onSaved={() => {}} />);
    expect(offered()).toEqual([19, 17, 15].map(sessionKey));
    const stored = draftEntries(store);
    await clickHistoryRestore();
    expect(restoreMutate).toHaveBeenCalledTimes(1);
    expect(clockAt()).toBe(60);
    expect(offered()).toEqual([19, 17, 15].map(sessionKey));
    expect(screen.getAllByTestId('draft-offer').map((el) => el.getAttribute('data-draft-standing'))).toEqual(['diverged', 'diverged', 'diverged']);
    expect([13, 15, 17, 19].map(passedOver)).toEqual([false, false, false, false]);
    expect(draftEntries(store)).toEqual(stored);
    fireEvent.click(within(screen.getByTestId('draft-recovery-bar')).getByRole('button', { name: /show everything kept on this device/i }));
    expect(within(screen.getByRole('dialog', { name: /kept on this device/i })).getAllByTestId('kept-item')).toHaveLength(4);
  });

  it('with unsaved work: the copy kept by the restore leads the bar and the earlier offers stay behind it', async () => {
    seedFourSessions();
    appChooseMock.mockResolvedValueOnce('alternate'); // "Restore and keep a copy"
    restoreMutate.mockResolvedValue(version(false));
    render(<BuilderShell template={design(10)} onBack={() => {}} onSaved={() => {}} />);
    moveClock(21);
    await clickHistoryRestore();
    expect(clockAt()).toBe(60);
    const kept = keptCopies(store);
    expect(kept.map(([, v]) => JSON.parse(v).zones[0].x)).toEqual([21]);
    expect(offered()).toEqual([kept[0][0], sessionKey(19), sessionKey(17)]);
    expect([13, 15, 17, 19].map(passedOver)).toEqual([false, false, false, false]);
    // The one pushed off the bar is counted on it, and nothing was removed.
    expect(screen.getByTestId('draft-recovery-bar')).toHaveTextContent(/2 older drafts are also kept on this device/i);
    for (const pct of [13, 15, 17, 19]) expect(store.getItem(sessionKey(pct))).not.toBeNull();
  });

  it('a restored draft is still guarded: made before the restored version, its next Save asks', async () => {
    seedFourSessions();
    restoreMutate.mockResolvedValue(version(false));
    render(<BuilderShell template={design(10)} onBack={() => {}} onSaved={() => {}} />);
    await clickHistoryRestore();
    expect(st().serverUpdatedAt).toBe(V1);
    await act(async () => { fireEvent.click(within(screen.getAllByTestId('draft-offer')[0]).getByRole('button', { name: /^restore$/i })); });
    await flush();
    expect(clockAt()).toBe(19);
    expect(st().serverUpdatedAt).toBe(T0); // the draft's own base: a Save on it is a stale write the server refuses
  });
});

/**
 * Found by the seeded lost-work hunt: a draft's age was counted from its last
 * write and every open pruned before it offered, so unsaved work left in a tab
 * over a school break was deleted by the next open without ever being offered.
 * And a phone that puts the browser in the background sends no `pagehide`: an
 * edit made in the last three seconds was in no draft if the tab was then
 * closed by the system.
 */
describe('unsaved work nobody answered is offered however long it waited', () => {
  it('ten weeks later, on the next open, it is on the bar with its buttons', () => {
    const tenWeeks = 70 * 24 * 60 * 60 * 1000;
    store.setItem(sessionKey(13), JSON.stringify({
      templateId: 'tpl-1', sessionId: 'session-13', savedAt: Date.now() - tenWeeks, baseUpdatedAt: T0, zones: [clock(13)], meta: META, kind: 'autosave',
    }));
    render(<BuilderShell template={design(10)} onBack={() => {}} onSaved={() => {}} />);
    expect(offered()).toEqual([sessionKey(13)]);
    expect(within(screen.getByTestId('draft-offer')).getByRole('button', { name: /^restore$/i })).toBeInTheDocument();
    expect(store.getItem(sessionKey(13))).not.toBeNull();
  });

  it('opening ANOTHER design does not remove it either', () => {
    const tenWeeks = 70 * 24 * 60 * 60 * 1000;
    store.setItem(sessionKey(13), JSON.stringify({
      templateId: 'tpl-1', sessionId: 'session-13', savedAt: Date.now() - tenWeeks, baseUpdatedAt: T0, zones: [clock(13)], meta: META, kind: 'autosave',
    }));
    render(<BuilderShell template={{ ...design(10), id: 'tpl-2' } as Template} onBack={() => {}} onSaved={() => {}} />);
    expect(store.getItem(sessionKey(13))).not.toBeNull();
  });
});

describe('the page going to the background writes the draft a timer was about to write', () => {
  const setVisibility = (state: 'hidden' | 'visible') => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
  };
  afterEach(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' }); });
  const ownDraftX = () => Object.values(draftEntries(store)).map((v) => JSON.parse(v)).filter((d) => d.kind === 'autosave').map((d) => d.zones[0].x);

  it('an edit made a moment before the tab is hidden is in the draft at once', () => {
    render(<BuilderShell template={design(10)} onBack={() => {}} onSaved={() => {}} />);
    moveClock(15);
    expect(ownDraftX()).toEqual([]); // the three-second pause has not passed
    setVisibility('hidden');
    expect(ownDraftX()).toEqual([15]);
  });

  it('nothing unsaved, or nothing new since the last write: hiding the tab writes nothing', () => {
    render(<BuilderShell template={design(10)} onBack={() => {}} onSaved={() => {}} />);
    const writes = () => store.writes.filter((k) => k.startsWith(PREFIX)).length;
    setVisibility('hidden');
    expect(writes()).toBe(0);
    setVisibility('visible');
    moveClock(15);
    waitForAutosave();
    const afterAutosave = writes();
    setVisibility('hidden');
    setVisibility('visible');
    expect(writes()).toBe(afterAutosave);
  });
});

describe('Overwrite on a restore conflict, when the copy cannot be kept (found in review)', () => {
  /** A restore that kept its copy and met a conflict; then storage refuses. */
  async function restoreMeetsConflictThenStorageRefuses() {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    restoreMutate.mockRejectedValueOnce(Object.assign(new Error('stale'), { status: 409, code: 'TEMPLATE_STALE', body: { serverUpdatedAt: '2026-12-14T09:30:00.000Z' } }));
    appChooseMock.mockResolvedValueOnce('alternate'); // "Restore and keep a copy"
    openWithUnsavedClock();
    await clickHistoryRestore();
    expect(screen.getByTestId('save-conflict-bar')).toHaveTextContent(/your restore was blocked/i);
    store.refuse = 'quota'; store.refusePrefix = PREFIX;
    return { drafts: draftEntries(store), past: st().past.length };
  }
  const overwrite = async () => {
    await act(async () => { fireEvent.click(within(screen.getByTestId('save-conflict-bar')).getByRole('button', { name: /^overwrite$/i })); });
    await flush();
  };

  it('"Keep editing": the conflict is still there to answer, and nothing was sent or changed', async () => {
    const before = await restoreMeetsConflictThenStorageRefuses();
    appChooseMock.mockResolvedValueOnce('cancel');
    await overwrite();
    expect(restoreMutate).toHaveBeenCalledTimes(1); // only the restore that met the conflict
    expect(screen.getByTestId('save-conflict-bar')).toHaveTextContent(/your restore was blocked/i);
    expect(clockAt()).toBe(15);
    expect(st().isDirty).toBe(true);
    expect(st().past.length).toBe(before.past);
    expect(draftEntries(store)).toEqual(before.drafts);
    expect(appChooseMock.mock.calls[1][0].message).toMatch(/storage for this site is full/i);
    // The bar still works: with room again, Overwrite restores and keeps the copy.
    store.refuse = 'none';
    restoreMutate.mockResolvedValueOnce(version(false));
    await overwrite();
    expect(restoreMutate).toHaveBeenCalledTimes(2);
    expect(restoreMutate.mock.calls[1][0]).toEqual(expect.objectContaining({ versionId: 'v-earlier', expectedUpdatedAt: undefined }));
    expect(clockAt()).toBe(60);
    expect(screen.queryByTestId('save-conflict-bar')).toBeNull();
    expect(keptCopies(store).map(([, v]) => JSON.parse(v).zones[0].x)).toEqual([15]);
  });

  it('"Restore anyway and lose my changes": the restore goes ahead and the bar goes with it', async () => {
    await restoreMeetsConflictThenStorageRefuses();
    appChooseMock.mockResolvedValueOnce('alternate');
    restoreMutate.mockResolvedValueOnce(version(false));
    await overwrite();
    expect(restoreMutate).toHaveBeenCalledTimes(2);
    expect(clockAt()).toBe(60);
    expect(screen.queryByTestId('save-conflict-bar')).toBeNull();
  });
});

describe('the full list, with this design open in another tab (found in review)', () => {
  // A same-thread stand-in for BroadcastChannel (jsdom has none): a message
  // reaches every OTHER channel of the same name.
  class FakeChannel {
    static all = new Set<FakeChannel>();
    onmessage: ((ev: MessageEvent) => void) | null = null;
    constructor(public name: string) { FakeChannel.all.add(this); }
    postMessage(data: unknown) {
      for (const c of FakeChannel.all) if (c !== this && c.name === this.name) c.onmessage?.({ data } as MessageEvent);
    }
    close() { FakeChannel.all.delete(this); }
  }
  type G = { BroadcastChannel?: unknown };
  beforeEach(() => { FakeChannel.all.clear(); (globalThis as G).BroadcastChannel = FakeChannel; });
  afterEach(() => { delete (globalThis as G).BroadcastChannel; });

  /** The other tab: it answers the roll-call the way createTabPresence does. */
  function openOtherTab(sessionId: string) {
    const ch = new FakeChannel('educms_builder_presence');
    const say = (t: string) => ch.postMessage({ t, templateId: 'tpl-1', sessionId });
    ch.onmessage = (ev) => { if ((ev.data as { t?: string })?.t === 'hello') say('here'); };
    return { close: () => act(() => { say('bye'); ch.close(); }) };
  }
  const seed = (sessionId: string, pct: number, extra: Record<string, unknown> = {}) => store.setItem(`${PREFIX}tpl-1::${sessionId}`, JSON.stringify({
    templateId: 'tpl-1', sessionId, savedAt: Date.now() - 60_000, baseUpdatedAt: T0, zones: [clock(pct)], meta: META, kind: 'autosave', ...extra,
  }));
  const openList = () => {
    act(() => { toolbar().onOpenHistory(); });
    fireEvent.click(within(screen.getByRole('dialog', { name: /version history/i })).getByRole('button', { name: /kept on this device/i }));
    return screen.getByRole('dialog', { name: /kept on this device/i });
  };
  const row = (list: HTMLElement, sessionId: string) => within(list).getAllByTestId('kept-item').find((el) => el.getAttribute('data-draft-key') === `${PREFIX}tpl-1::${sessionId}`) as HTMLElement;

  it('what the other tab is writing is listed and named, with no Restore and no Discard; a closed session keeps both', () => {
    seed('other-tab', 33);
    seed('closed-tab', 44);
    const other = openOtherTab('other-tab');
    render(<BuilderShell template={design(10)} onBack={() => {}} onSaved={() => {}} />);
    const before = store.snapshot();
    const list = openList();
    expect(within(list).getAllByTestId('kept-item')).toHaveLength(2);
    const theirs = row(list, 'other-tab');
    expect(theirs).toHaveTextContent(/another tab that has this design open/i);
    expect(theirs).toHaveTextContent(/restore or discard it there/i);
    expect(within(theirs).queryAllByRole('button')).toHaveLength(0);
    const closed = row(list, 'closed-tab');
    expect(closed).not.toHaveTextContent(/another tab/i);
    expect(within(closed).getByRole('button', { name: /^restore/i })).toBeInTheDocument();
    expect(within(closed).getByRole('button', { name: /^discard/i })).toBeInTheDocument();
    expect(store.snapshot()).toEqual(before);
    other.close();
  });

  it('when that tab closes, its entry gets its buttons back', () => {
    seed('other-tab', 33);
    const other = openOtherTab('other-tab');
    render(<BuilderShell template={design(10)} onBack={() => {}} onSaved={() => {}} />);
    const list = openList();
    expect(within(row(list, 'other-tab')).queryAllByRole('button')).toHaveLength(0);
    other.close();
    const after = row(screen.getByRole('dialog', { name: /kept on this device/i }), 'other-tab');
    expect(after).not.toHaveTextContent(/another tab/i);
    expect(within(after).getByRole('button', { name: /^restore/i })).toBeInTheDocument();
    expect(within(after).getByRole('button', { name: /^discard/i })).toBeInTheDocument();
  });

  it('a copy the other tab kept before a restore is its to answer too', () => {
    // A kept copy's key: <design>::<session>::kept-<when>.
    const savedAt = Date.now() - 60_000;
    store.setItem(`${PREFIX}tpl-1::other-tab::kept-${savedAt}`, JSON.stringify({
      templateId: 'tpl-1', sessionId: 'other-tab', savedAt, baseUpdatedAt: T0, zones: [clock(33)], meta: META, kind: 'replaced',
    }));
    const other = openOtherTab('other-tab');
    render(<BuilderShell template={design(10)} onBack={() => {}} onSaved={() => {}} />);
    const list = openList();
    const items = within(list).getAllByTestId('kept-item');
    expect(items).toHaveLength(1);
    expect(items[0]).toHaveTextContent(/before restoring a version/i);
    expect(items[0]).toHaveTextContent(/restore or discard it there/i);
    expect(within(items[0]).queryAllByRole('button')).toHaveLength(0);
    other.close();
  });
});
