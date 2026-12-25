/**
 * A starter (system template) cannot be saved in place: Ctrl+S and "Save to my
 * templates" make the operator's own copy carrying the edits. Until that copy
 * exists on the server with the edits in it, the edits are unsaved work like
 * any other (editor invariants 7 and 8): kept on this device and read back,
 * a refresh or a closed tab prompts, Back asks, and reopening the starter
 * offers the work back. A failed copy changes none of that, and the starter
 * itself is never written.
 *
 * Also here: the page-leave prompt depends on unsaved work alone — edits made
 * before Preview opened are still unsaved while Preview shows.
 *
 * The real BuilderShell, the real store and the real draft storage; the API
 * hooks are mocked and record every write.
 */
import { render, act, cleanup } from '@testing-library/react';
import { BuilderShell } from '../BuilderShell';
import { useBuilderStore } from '../useBuilderStore';
import type { Template } from '../types';

const writes: Array<{ hook: string; args: unknown }> = [];
const createMutate = jest.fn();
const documentMutate = jest.fn();
const appConfirmMock = jest.fn();
const appPromptMock = jest.fn();
const apiFetchMock = jest.fn();
const routerPush = jest.fn();
const toolbarProps: Array<Record<string, any>> = [];
let routeSchool = 's1';
const record = (hook: string, fn: jest.Mock) => (...a: unknown[]) => { writes.push({ hook, args: a[0] }); return fn(...a); };

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: routerPush, replace: jest.fn() }),
  useParams: () => ({ schoolId: routeSchool }),
  usePathname: () => '/s1/templates/builder/sys-lobby',
  useSearchParams: () => new URLSearchParams(),
}));
jest.mock('@/hooks/use-api', () => ({
  useTemplateUsageSummary: () => ({ data: undefined }),
  useUpdateTemplate: () => ({ mutateAsync: record('updateTemplate', jest.fn(async () => ({}))) }),
  useUpdateTemplateZones: () => ({ mutateAsync: record('updateZones', jest.fn(async () => ({}))) }),
  useSaveTemplateDocument: () => ({ mutateAsync: record('saveDocument', documentMutate) }),
  useCreateTemplate: () => ({ mutateAsync: record('createTemplate', createMutate) }),
  useDeleteTemplate: () => ({ mutateAsync: record('deleteTemplate', jest.fn(async () => ({}))) }),
  useTemplateVersions: () => ({ data: [], isLoading: false, isError: false }),
  useRestoreTemplateVersion: () => ({ mutateAsync: record('restoreVersion', jest.fn(async () => ({}))) }),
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
  appChoose: jest.fn(),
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

const STARTER_ID = 'sys-lobby';
const T0 = '2026-12-01T08:00:00.000Z';
function starter(over: Partial<Template> = {}): Template {
  return {
    id: STARTER_ID, name: 'Lobby welcome', description: '', screenWidth: 1920, screenHeight: 1080,
    bgColor: '#ffffff', bgGradient: '', bgImage: '', isSystem: true,
    zones: [{ id: 'zone-heading', name: 'Heading', widgetType: 'TEXT', x: 12, y: 10, width: 40, height: 15, zIndex: 1, sortOrder: 0, defaultConfig: { text: 'Welcome' } }] as unknown as Template['zones'],
    scenes: [], updatedAt: T0,
    ...over,
  } as Template;
}
const custom = () => starter({ id: 'tpl-own', isSystem: false });

const flush = () => act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); });
const toolbar = () => toolbarProps[toolbarProps.length - 1];
const headingX = () => useBuilderStore.getState().zones.find((z) => z.id === 'zone-heading')?.x;
/** Move the heading right, 12 % → 13 %, as one edit. */
function moveHeadingRight() {
  act(() => {
    const st = useBuilderStore.getState();
    st.updateZone('zone-heading', { x: 13 }, true);
    st.endTransaction();
  });
  expect(headingX()).toBe(13);
  expect(useBuilderStore.getState().isDirty).toBe(true);
}
/** True when leaving the page now would show the browser's "Leave site?". */
function leavePrompts(): boolean {
  const ev = new Event('beforeunload', { cancelable: true }) as BeforeUnloadEvent;
  window.dispatchEvent(ev);
  return ev.defaultPrevented;
}
/** Every heading position this device holds for the template, in any stored draft. */
function storedHeadingXs(templateId: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < window.localStorage.length; i++) {
    const key = window.localStorage.key(i) || '';
    if (!key.includes(templateId)) continue;
    try {
      const zones = JSON.parse(window.localStorage.getItem(key) || '{}').zones as Array<{ id: string; x: number }> | undefined;
      const h = zones?.find((z) => z.id === 'zone-heading');
      if (h) out.push(h.x);
    } catch { /* not a draft */ }
  }
  return out;
}
const unavailable = () => Object.assign(new Error('Service unavailable'), { status: 503 });
const keyOf = (w: { args: unknown }) => (w.args as { idempotencyKey?: string }).idempotencyKey;
const writesTo = (id: string) => writes.filter((w) => JSON.stringify(w.args).includes(`"${id}"`) && w.hook !== 'createTemplate');

beforeEach(() => {
  writes.length = 0;
  toolbarProps.length = 0;
  for (const m of [createMutate, documentMutate, appConfirmMock, appPromptMock, apiFetchMock, routerPush]) m.mockReset();
  apiFetchMock.mockResolvedValue([]);
  documentMutate.mockResolvedValue({ id: 'tpl-copy', updatedAt: '2026-12-14T10:00:01.000Z' });
  appConfirmMock.mockResolvedValue(false);
  window.localStorage.clear();
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2026-12-14T10:00:00.000Z'));
});
afterEach(() => { cleanup(); jest.useRealTimers(); window.localStorage.clear(); });

describe('a changed starter is unsaved work from its first edit', () => {
  it('the edit is written to this device and read back', () => {
    render(<BuilderShell template={starter()} onBack={() => {}} onSaved={() => {}} />);
    moveHeadingRight();
    act(() => { jest.advanceTimersByTime(3100); }); // the local autosave's idle write
    expect(storedHeadingXs(STARTER_ID)).toContain(13);
  });

  it('a refresh or a closed tab prompts', () => {
    render(<BuilderShell template={starter()} onBack={() => {}} onSaved={() => {}} />);
    expect(leavePrompts()).toBe(false); // nothing changed yet: no prompt
    moveHeadingRight();
    expect(leavePrompts()).toBe(true);
  });

  it('Back asks before leaving, and "Keep editing" stays', async () => {
    const onBack = jest.fn();
    render(<BuilderShell template={starter()} onBack={onBack} onSaved={() => {}} />);
    moveHeadingRight();
    await act(async () => { await toolbar().onBack(); });
    await flush();
    expect(appConfirmMock).toHaveBeenCalled();
    expect(onBack).not.toHaveBeenCalled();
    expect(headingX()).toBe(13);
  });

  it('reopening the starter on this device offers the work back', () => {
    const first = render(<BuilderShell template={starter()} onBack={() => {}} onSaved={() => {}} />);
    moveHeadingRight();
    act(() => { window.dispatchEvent(new Event('pagehide')); }); // the page going away
    first.unmount();
    render(<BuilderShell template={starter()} onBack={() => {}} onSaved={() => {}} />);
    expect(document.querySelectorAll('[data-testid="draft-offer"]').length).toBe(1);
  });
});

describe('a failed copy leaves the work protected; Try again makes exactly one copy', () => {
  async function failFirstCopy() {
    createMutate.mockRejectedValueOnce(unavailable());
    render(<BuilderShell template={starter()} onBack={() => {}} onSaved={() => {}} />);
    moveHeadingRight();
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true })); });
    await flush();
    expect(createMutate).toHaveBeenCalledTimes(1);
    expect(toolbar().saveStatus).toBe('error');
  }

  it('after the error the edit is still on screen, kept on this device, and leaving prompts', async () => {
    await failFirstCopy();
    expect(headingX()).toBe(13);
    expect(useBuilderStore.getState().isDirty).toBe(true);
    expect(leavePrompts()).toBe(true);
    act(() => { window.dispatchEvent(new Event('pagehide')); });
    expect(storedHeadingXs(STARTER_ID)).toContain(13);
  });

  it('Try again continues the same copy: one create operation, holding 13 %, and the starter gets no write', async () => {
    await failFirstCopy();
    // The API's answer to a create: a new record nobody has written since it was made.
    createMutate.mockResolvedValueOnce({ id: 'tpl-copy', createdAt: '2026-12-14T10:00:00.500Z', updatedAt: '2026-12-14T10:00:00.500Z' });
    await act(async () => { await toolbar().onRetrySave?.(); });
    // The error bar's "Try again" when the toolbar has none.
    if (createMutate.mock.calls.length === 1) {
      const retry = Array.from(document.querySelectorAll('button')).find((b) => /try again/i.test(b.textContent || ''));
      expect(retry).toBeTruthy();
      await act(async () => { retry!.click(); });
    }
    await flush();
    const creates = writes.filter((w) => w.hook === 'createTemplate');
    expect(creates).toHaveLength(2); // the failed attempt and the retry …
    expect(new Set(creates.map(keyOf)).size).toBe(1); // … of ONE operation (one idempotency key: one template)
    const body = creates[1].args as { zones: Array<{ name: string; x: number }> };
    expect(body.zones.find((z) => z.name === 'Heading')?.x).toBe(13);
    expect(writesTo(STARTER_ID)).toEqual([]);
    expect([toolbar().saveStatus, toolbar().saveError]).toEqual(['saved', undefined]);
    expect(routerPush).toHaveBeenCalledWith('/s1/templates/builder/tpl-copy');
  });
});

describe('the page-leave prompt depends on unsaved work alone', () => {
  it('edits made before Preview are still protected while Preview shows', () => {
    render(<BuilderShell template={custom()} onBack={() => {}} onSaved={() => {}} />);
    moveHeadingRight();
    act(() => { useBuilderStore.setState({ previewMode: true }); });
    expect(leavePrompts()).toBe(true);
  });

  it('a starter in Preview with edits made before it: still protected', () => {
    render(<BuilderShell template={starter()} onBack={() => {}} onSaved={() => {}} />);
    moveHeadingRight();
    act(() => { useBuilderStore.setState({ previewMode: true }); });
    expect(leavePrompts()).toBe(true);
  });

  it('nothing unsaved: no prompt, in Preview or not', () => {
    render(<BuilderShell template={custom()} onBack={() => {}} onSaved={() => {}} />);
    expect(leavePrompts()).toBe(false);
    act(() => { useBuilderStore.setState({ previewMode: true }); });
    expect(leavePrompts()).toBe(false);
  });
});

describe('a draft belongs to the person who made it on this device', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { useAppStore } = require('@/lib/store') as typeof import('@/lib/store');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const sessions = require('../draft-sessions') as typeof import('../draft-sessions');
  const signIn = (id: string, tenant = 's1') => act(() => {
    routeSchool = tenant;
    useAppStore.setState({ user: { id, email: `${id}@example.test`, role: 'SCHOOL_ADMIN', tenantId: tenant } as never });
  });
  afterEach(() => act(() => { routeSchool = 's1'; useAppStore.setState({ user: null } as never); }));
  const offers = () => document.querySelectorAll('[data-testid="draft-offer"]').length;
  /** Work left on the device by the signed-in person: edit, the page goes away. */
  function leaveWork(template: Template) {
    const view = render(<BuilderShell template={template} onBack={() => {}} onSaved={() => {}} />);
    moveHeadingRight();
    act(() => { window.dispatchEvent(new Event('pagehide')); });
    view.unmount();
  }
  /** What the shell offers, and what "Kept on this device" lists and counts, for the signed-in person. */
  function seenBy(template: Template, user: string, tenant: string) {
    const view = render(<BuilderShell template={template} onBack={() => {}} onSaved={() => {}} />);
    const offered = offers();
    view.unmount();
    const id = sessions.draftsIdFor(template.id, { isSystem: !!template.isSystem, tenantId: tenant, userId: user });
    const owner = sessions.draftOwner(tenant, user);
    return { offered, listed: sessions.listDrafts(id, owner).length, counted: sessions.countDrafts(id, owner) };
  }

  it.each([
    ['a starter', starter],
    ['a template of the tenant\'s own', custom],
  ] as const)('%s: user A\'s work on a shared browser is not offered, listed or counted for user B, and is still there for A', (_name, make) => {
    signIn('user-a');
    leaveWork(make());
    expect(storedHeadingXs(make().id)).toContain(13);

    signIn('user-b');
    expect(seenBy(make(), 'user-b', 's1')).toEqual({ offered: 0, listed: 0, counted: 0 });
    // B's own open pruned the store; A's unanswered work is still there.
    act(() => { sessions.pruneDrafts(Date.now() + 365 * 24 * 60 * 60 * 1000); });
    expect(storedHeadingXs(make().id)).toContain(13);

    signIn('user-a');
    expect(seenBy(make(), 'user-a', 's1')).toEqual({ offered: 1, listed: 1, counted: 1 });
  });

  it('a starter: the same person in another tenant is not offered the first tenant\'s work', () => {
    signIn('user-a', 's1');
    leaveWork(starter());
    signIn('user-a', 's2');
    expect(seenBy(starter(), 'user-a', 's2').offered).toBe(0);
    signIn('user-a', 's1');
    expect(seenBy(starter(), 'user-a', 's1').offered).toBe(1);
  });

  it('B filling the store does not push A\'s passed-over draft out of the per-design count', () => {
    // A was shown this draft and saved past it: the one kind the count may
    // remove — but only to make room among A's OWN drafts of the design.
    const now = Date.now();
    window.localStorage.setItem('educms_builder_draft_tpl-own::s-a', JSON.stringify({
      templateId: 'tpl-own', owner: sessions.draftOwner('s1', 'user-a'), sessionId: 's-a', savedAt: now - 60_000, passedOverAt: now - 60_000,
      zones: [{ id: 'zone-heading', name: 'Heading', widgetType: 'TEXT', x: 13, y: 10, width: 40, height: 15 }], meta: {},
    }));
    for (let i = 0; i < sessions.MAX_DRAFTS_PER_TEMPLATE + 2; i++) {
      window.localStorage.setItem(`educms_builder_draft_tpl-own::b-${i}`, JSON.stringify({
        templateId: 'tpl-own', owner: sessions.draftOwner('s1', 'user-b'), sessionId: `b-${i}`, savedAt: now - i, passedOverAt: now - i,
        zones: [], meta: {},
      }));
    }
    act(() => { sessions.pruneDrafts(now); });
    expect(storedHeadingXs('tpl-own')).toContain(13);
  });

  it('a draft written before owners were recorded stays visible, as it was', () => {
    window.localStorage.setItem('educms_builder_draft_tpl-own::s-old', JSON.stringify({
      templateId: 'tpl-own', sessionId: 's-old', savedAt: Date.now(), baseUpdatedAt: T0,
      zones: [{ id: 'zone-heading', name: 'Heading', widgetType: 'TEXT', x: 20, y: 10, width: 40, height: 15 }], meta: {},
    }));
    signIn('user-b');
    expect(seenBy(custom(), 'user-b', 's1').offered).toBe(1);
  });

  it('a design of the tenant\'s own keeps its drafts under its own id, as before', () => {
    signIn('user-a');
    leaveWork(custom());
    const keys = Array.from({ length: window.localStorage.length }, (_, i) => window.localStorage.key(i) || '').filter((k) => k.includes('tpl-own'));
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatch(/^educms_builder_draft_tpl-own::/);
  });
});

describe('work made before the person is known is never hidden from them', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { useAppStore } = require('@/lib/store') as typeof import('@/lib/store');
  const signIn = (id: string | null, tenant = 's1', slug?: string) => act(() => {
    useAppStore.setState({ user: id ? { id, email: `${id}@example.test`, role: 'SCHOOL_ADMIN', tenantId: tenant, tenantSlug: slug } as never : null } as never);
  });
  afterEach(() => act(() => { routeSchool = 's1'; useAppStore.setState({ user: null } as never); }));
  const offers = () => document.querySelectorAll('[data-testid="draft-offer"]').length;
  function offeredOnOpen(template: Template): number {
    const view = render(<BuilderShell template={template} onBack={() => {}} onSaved={() => {}} />);
    const n = offers();
    view.unmount();
    return n;
  }

  it.each([
    ['a starter', starter],
    ['a template of the tenant\'s own', custom],
  ] as const)('%s: edited while nobody is signed in yet, the page goes away; then user A signs in and is offered it', (_n, make) => {
    signIn(null);
    const view = render(<BuilderShell template={make()} onBack={() => {}} onSaved={() => {}} />);
    moveHeadingRight();
    act(() => { window.dispatchEvent(new Event('pagehide')); });
    view.unmount();
    expect(storedHeadingXs(make().id)).toContain(13);
    signIn('user-a');
    expect(offeredOnOpen(make())).toBe(1);
  });

  it.each([
    ['written before', true],
    ['still pending', false],
  ] as const)('a starter: the person becomes known mid-session (the draft %s), and the work is theirs — offered on the next open, nothing left under no one', (_n, writtenFirst) => {
    signIn(null);
    const view = render(<BuilderShell template={starter()} onBack={() => {}} onSaved={() => {}} />);
    moveHeadingRight();
    if (writtenFirst) act(() => { jest.advanceTimersByTime(3100); });
    signIn('user-a'); // the remembered session's account arrives
    act(() => { window.dispatchEvent(new Event('pagehide')); });
    view.unmount();
    const keys = Array.from({ length: window.localStorage.length }, (_, i) => window.localStorage.key(i) || '').filter((k) => k.includes(STARTER_ID));
    expect(keys).toHaveLength(1);
    expect(keys[0]).toContain('~user-user-a');
    expect(offeredOnOpen(starter())).toBe(1);
  });

  it('a starter: one tenant, two spellings — work made under the slug is found under the id, and the reverse', () => {
    signIn('user-a', 's1', 'lincoln');
    routeSchool = 'lincoln';
    const first = render(<BuilderShell template={starter()} onBack={() => {}} onSaved={() => {}} />);
    moveHeadingRight();
    act(() => { window.dispatchEvent(new Event('pagehide')); });
    first.unmount();
    routeSchool = 's1';
    expect(offeredOnOpen(starter())).toBe(1);
  });

  it('a starter: no-person work filed under the slug is found by a person of that tenant opening it under its id', () => {
    signIn(null);
    routeSchool = 'lincoln';
    const first = render(<BuilderShell template={starter()} onBack={() => {}} onSaved={() => {}} />);
    moveHeadingRight();
    act(() => { window.dispatchEvent(new Event('pagehide')); });
    first.unmount();
    signIn('user-a', 's1', 'lincoln');
    routeSchool = 's1';
    expect(offeredOnOpen(starter())).toBe(1);
  });

  it('a starter: no-person work in one tenant is not offered to a person of another tenant', () => {
    signIn(null);
    routeSchool = 'lincoln';
    const first = render(<BuilderShell template={starter()} onBack={() => {}} onSaved={() => {}} />);
    moveHeadingRight();
    act(() => { window.dispatchEvent(new Event('pagehide')); });
    first.unmount();
    signIn('user-b', 's2', 'roosevelt');
    routeSchool = 'roosevelt';
    expect(offeredOnOpen(starter())).toBe(0);
  });
});

describe('Discard on a starter puts the starter back as published, only when asked', () => {
  it('asks first; on yes the edit is gone and nothing is written to the starter', async () => {
    apiFetchMock.mockImplementation(async (url: string) => (url === `/templates/${STARTER_ID}` ? starter() : []));
    render(<BuilderShell template={starter()} onBack={() => {}} onSaved={() => {}} />);
    moveHeadingRight();
    expect(typeof toolbar().onDiscard).toBe('function');
    appConfirmMock.mockResolvedValueOnce(true);
    await act(async () => { await toolbar().onDiscard(); });
    await flush();
    expect(appConfirmMock).toHaveBeenCalledTimes(1);
    expect(headingX()).toBe(12);
    expect(useBuilderStore.getState().isDirty).toBe(false);
    expect(writesTo(STARTER_ID)).toEqual([]);
  });
});

describe('"Kept on this device" is reachable for a starter', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { useAppStore } = require('@/lib/store') as typeof import('@/lib/store');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const sessions = require('../draft-sessions') as typeof import('../draft-sessions');
  beforeEach(() => act(() => {
    useAppStore.setState({ user: { id: 'user-a', email: 'a@example.test', role: 'SCHOOL_ADMIN', tenantId: 's1' } as never });
  }));
  afterEach(() => act(() => { useAppStore.setState({ user: null } as never); }));

  it('a starter with one passed-over copy and no offers: the list opens from the starter notice and shows it', () => {
    const id = sessions.draftsIdFor(STARTER_ID, { isSystem: true, tenantId: 's1', userId: 'user-a' });
    const now = Date.now();
    window.localStorage.setItem(`educms_builder_draft_${id}::s-earlier`, JSON.stringify({
      templateId: id, owner: sessions.draftOwner('s1', 'user-a'), sessionId: 's-earlier', kind: 'autosave',
      savedAt: now - 60_000, passedOverAt: now - 30_000, baseUpdatedAt: T0,
      zones: [{ id: 'zone-heading', name: 'Heading', widgetType: 'TEXT', x: 13, y: 10, width: 40, height: 15 }], meta: {},
    }));
    render(<BuilderShell template={starter()} onBack={() => {}} onSaved={() => {}} />);
    expect(document.querySelectorAll('[data-testid="draft-offer"]').length).toBe(0); // passed over: not offered
    const link = document.querySelector<HTMLButtonElement>('[data-testid="starter-kept-on-device"]');
    expect(link).not.toBeNull();
    act(() => { link!.click(); });
    const list = document.querySelector('[role="dialog"][aria-labelledby="kept-on-device-title"]');
    expect(list).not.toBeNull();
    expect(list!.querySelectorAll('[data-testid="kept-item"]').length).toBe(1);
  });

  it('nothing kept: no link', () => {
    render(<BuilderShell template={starter()} onBack={() => {}} onSaved={() => {}} />);
    expect(document.querySelector('[data-testid="starter-kept-on-device"]')).toBeNull();
  });
});
