/**
 * 2026-12-12 — owner-reported bugs in the template editor's Save.
 *
 * Save was TWO requests (settings, then layout). Three of the four bugs came
 * from that split; one from how an empty description was sent:
 *
 *  1. (API side; see template-document-save.postgres.spec.ts.) The editor now
 *     makes ONE request, so there is no half-way state for a second editor to
 *     open into.
 *  2. A save whose settings write landed and whose layout write failed: on
 *     reopen the pending layout must be offered as plain unsaved work on the
 *     saved copy, not as work some other save overtook.
 *  3. "Try again" after that half-failure re-sent the PRE-save revision; the
 *     server (moved by this session's own settings write) answered 409 and the
 *     editor offered "Reload theirs / Overwrite" with no other editor at all.
 *  4. Clearing the description did not save: `description || undefined` turned
 *     "empty" into "leave unchanged".
 *
 * The API is replaced by a tiny model of the server's revision rules (the
 * same rules the controller implements), so a retry that would be refused in
 * production is refused here too.
 */
import { render, act, fireEvent, screen, within } from '@testing-library/react';
import { BuilderShell } from '../BuilderShell';
import { useBuilderStore } from '../useBuilderStore';
import type { Template } from '../types';

const metaMutate = jest.fn();
const zonesMutate = jest.fn();
const docMutate = jest.fn();
const toolbarProps: Array<Record<string, any>> = [];
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn(), replace: jest.fn() }), useParams: () => ({ schoolId: 's1' }), usePathname: () => '/s1/templates/builder/tpl-1', useSearchParams: () => new URLSearchParams() }));
jest.mock('@/hooks/use-api', () => ({
  useTemplateUsageSummary: () => ({ data: undefined }),
  useUpdateTemplate: () => ({ mutateAsync: (...a: unknown[]) => metaMutate(...a) }),
  useUpdateTemplateZones: () => ({ mutateAsync: (...a: unknown[]) => zonesMutate(...a) }),
  useSaveTemplateDocument: () => ({ mutateAsync: (...a: unknown[]) => docMutate(...a) }),
  useCreateTemplate: () => ({ mutateAsync: jest.fn() }),
  useDeleteTemplate: () => ({ mutateAsync: jest.fn() }),
  useTemplateVersions: () => ({ data: [], isLoading: false }),
  useRestoreTemplateVersion: () => ({ mutateAsync: jest.fn() }),
  useTemplate: () => ({ data: undefined, isLoading: false }),
}));
jest.mock('@/lib/put-on-screen', () => ({ usePutOnScreen: () => ({ putOnScreen: jest.fn(), puttingOnScreenId: null }) }));
jest.mock('@/lib/api-client', () => ({ apiFetch: jest.fn().mockResolvedValue([]) }));
jest.mock('@/components/ui/app-dialog', () => ({ appConfirm: jest.fn(), appChoose: jest.fn(), appPrompt: jest.fn(), appAlert: jest.fn() }));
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
type ZoneRow = { id?: string; name: string; widgetType: string; x: number; y: number; width: number; height: number; defaultConfig?: { text?: string } };

/** The server's revision rules, as the controller implements them. */
const server = {
  rev: T0,
  name: 'Lobby board',
  description: 'Front entrance' as string | null,
  zones: [] as ZoneRow[],
  layoutWrites: 0,
  /** Status the NEXT call to that request answers with (nothing written). */
  fail: {} as Partial<Record<'meta' | 'zones' | 'doc', number>>,
  docRoute: true,
};
function resetServer() {
  server.rev = T0;
  server.name = 'Lobby board';
  server.description = 'Front entrance';
  server.zones = [{ id: 'zone-1', name: 'Box 1', widgetType: 'TEXT', x: 0, y: 0, width: 40, height: 20, defaultConfig: { text: 'Hall' } }];
  server.layoutWrites = 0;
  server.fail = {};
  server.docRoute = true;
}
const httpError = (status: number, code?: string, body: Record<string, unknown> = {}) =>
  Object.assign(new Error(`HTTP ${status}`), { status, code, body: { code, ...body } });
function bump() { server.rev = new Date(Date.parse(server.rev) + 1000).toISOString(); }
function guard(expected?: string | null) {
  if (expected && Date.parse(expected) < Date.parse(server.rev)) throw httpError(409, 'TEMPLATE_STALE', { serverUpdatedAt: server.rev });
}
function failIf(which: 'meta' | 'zones' | 'doc') {
  const status = server.fail[which];
  if (status) { delete server.fail[which]; throw httpError(status); }
}
const row = () => ({ id: 'tpl-1', name: server.name, description: server.description, updatedAt: server.rev, zones: server.zones, scenes: [] });
function applySettings(v: Record<string, unknown>) {
  if (typeof v.name === 'string' && v.name) server.name = v.name;
  if (v.description !== undefined) server.description = v.description as string;
}
function wireServer() {
  metaMutate.mockImplementation(async (v: any) => { failIf('meta'); guard(v.expectedUpdatedAt); applySettings(v); bump(); return row(); });
  zonesMutate.mockImplementation(async (v: any) => { failIf('zones'); guard(v.expectedUpdatedAt); server.zones = v.zones; server.layoutWrites += 1; bump(); return row(); });
  docMutate.mockImplementation(async (v: any) => {
    if (!server.docRoute) throw httpError(404, 'NOT_FOUND', { message: 'Cannot PUT /templates/tpl-1/document' });
    failIf('doc'); guard(v.expectedUpdatedAt); applySettings(v); server.zones = v.zones; server.layoutWrites += 1; bump(); return row();
  });
}
/** Another person saves the template (any route). */
function anotherWriterSaves(name: string) { server.name = name; bump(); }

const openTemplate = (): Template => ({
  id: 'tpl-1', name: server.name, description: server.description ?? '', screenWidth: 1920, screenHeight: 1080, bgColor: '#ffffff', bgGradient: '', bgImage: '', isSystem: false,
  zones: server.zones.map((z, i) => ({ ...z, id: z.id ?? `zone-${i + 1}`, zIndex: 0, sortOrder: i })) as unknown as Template['zones'],
  scenes: [], updatedAt: server.rev,
} as Template);

const flush = () => act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); });
const type = (text: string) => act(() => { useBuilderStore.getState().updateZone(useBuilderStore.getState().zones[0].id, { defaultConfig: { text } }, true); });
const save = async () => { await act(async () => { fireEvent.keyDown(window, { key: 's', ctrlKey: true }); }); await flush(); };
const retry = async () => { await act(async () => { fireEvent.click(within(screen.getByTestId('save-error-bar')).getByRole('button', { name: /try again/i })); }); await flush(); };
const conflictShown = () => screen.queryByRole('button', { name: /reload theirs/i }) !== null;
const serverText = () => server.zones[0]?.defaultConfig?.text;
/** Whatever request carried the settings on this save attempt. */
const settingsSent = (n = 0) => (docMutate.mock.calls[n]?.[0] ?? metaMutate.mock.calls[n]?.[0]) as Record<string, unknown> | undefined;

beforeEach(() => {
  for (const m of [metaMutate, zonesMutate, docMutate]) m.mockReset();
  toolbarProps.length = 0;
  resetServer();
  wireServer();
  window.localStorage.clear();
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2026-12-12T12:00:00.000Z'));
});
afterEach(() => { jest.useRealTimers(); window.localStorage.clear(); });

describe('one request per Save', () => {
  it('Save sends settings + layout + the baseline revision in ONE request', async () => {
    render(<BuilderShell template={openTemplate()} onBack={() => {}} onSaved={() => {}} />);
    type('North hall');
    act(() => { useBuilderStore.getState().setMeta({ name: 'Lobby north' }); });
    await save();
    expect(docMutate).toHaveBeenCalledTimes(1);
    expect(metaMutate).not.toHaveBeenCalled();
    expect(zonesMutate).not.toHaveBeenCalled();
    const sent = docMutate.mock.calls[0][0];
    expect(sent).toMatchObject({ id: 'tpl-1', name: 'Lobby north', expectedUpdatedAt: T0 });
    expect(sent.zones[0].defaultConfig).toEqual({ text: 'North hall' });
    expect(serverText()).toBe('North hall');
    expect(useBuilderStore.getState().isDirty).toBe(false);
    expect(useBuilderStore.getState().serverUpdatedAt).toBe(server.rev);
  });

  it('a 503 changes nothing on the server; Try again succeeds with no conflict and writes once', async () => {
    server.fail.doc = 503;
    render(<BuilderShell template={openTemplate()} onBack={() => {}} onSaved={() => {}} />);
    type('North hall');
    await save();
    expect(screen.getByTestId('save-error-bar')).toBeInTheDocument();
    expect(serverText()).toBe('Hall');
    await retry();
    expect(conflictShown()).toBe(false);
    expect(serverText()).toBe('North hall');
    expect(server.layoutWrites).toBe(1);
    expect(useBuilderStore.getState().isDirty).toBe(false);
  });

  it('a REAL intervening writer still raises the conflict bar', async () => {
    server.fail.doc = 503;
    render(<BuilderShell template={openTemplate()} onBack={() => {}} onSaved={() => {}} />);
    type('North hall');
    await save();
    anotherWriterSaves('Their name');
    await retry();
    expect(conflictShown()).toBe(true);
    expect(server.name).toBe('Their name');
    expect(serverText()).toBe('Hall');
  });
});

describe('owner-reported bug 4 — clearing the description', () => {
  it('an emptied description is sent as an explicit empty value', async () => {
    render(<BuilderShell template={openTemplate()} onBack={() => {}} onSaved={() => {}} />);
    act(() => { useBuilderStore.getState().setMeta({ description: '' }); });
    await save();
    expect(settingsSent()).toHaveProperty('description', '');
    expect(server.description).toBe('');
  });
});

describe('deploy skew — a web build newer than the API', () => {
  it('a 404 without TEMPLATE_NOT_FOUND falls back to the two requests for the rest of the session', async () => {
    server.docRoute = false;
    render(<BuilderShell template={openTemplate()} onBack={() => {}} onSaved={() => {}} />);
    type('North hall');
    await save();
    expect(docMutate).toHaveBeenCalledTimes(1);
    expect(metaMutate).toHaveBeenCalledTimes(1);
    expect(zonesMutate).toHaveBeenCalledTimes(1);
    // The layout write is guarded by the revision the settings write returned.
    expect(zonesMutate.mock.calls[0][0].expectedUpdatedAt).toBe((await metaMutate.mock.results[0].value).updatedAt);
    expect(serverText()).toBe('North hall');
    expect(useBuilderStore.getState().isDirty).toBe(false);
    type('South hall');
    await save();
    expect(docMutate).toHaveBeenCalledTimes(1); // not asked again this session
    expect(zonesMutate).toHaveBeenCalledTimes(2);
    expect(serverText()).toBe('South hall');
    expect(conflictShown()).toBe(false);
  });

  it('a TEMPLATE_NOT_FOUND 404 is a real error, not a missing route', async () => {
    docMutate.mockRejectedValue(httpError(404, 'TEMPLATE_NOT_FOUND'));
    render(<BuilderShell template={openTemplate()} onBack={() => {}} onSaved={() => {}} />);
    type('North hall');
    await save();
    expect(metaMutate).not.toHaveBeenCalled();
    expect(screen.getByTestId('save-error-bar')).toBeInTheDocument();
  });

  it('owner-reported bug 3: settings land, the layout write 503s, Try again is NOT a conflict and both edits persist once', async () => {
    server.docRoute = false;
    server.fail.zones = 503;
    render(<BuilderShell template={openTemplate()} onBack={() => {}} onSaved={() => {}} />);
    type('North hall');
    act(() => { useBuilderStore.getState().setMeta({ name: 'Lobby north' }); });
    await save();
    expect(server.name).toBe('Lobby north');
    expect(serverText()).toBe('Hall');
    expect(screen.getByTestId('save-error-bar')).toBeInTheDocument();
    await retry();
    expect(conflictShown()).toBe(false);
    expect(server.name).toBe('Lobby north');
    expect(serverText()).toBe('North hall');
    expect(server.layoutWrites).toBe(1);
    expect(useBuilderStore.getState().isDirty).toBe(false);
  });

  it('…and a REAL writer between the failure and Try again still conflicts', async () => {
    server.docRoute = false;
    server.fail.zones = 503;
    render(<BuilderShell template={openTemplate()} onBack={() => {}} onSaved={() => {}} />);
    type('North hall');
    await save();
    anotherWriterSaves('Their name');
    await retry();
    expect(conflictShown()).toBe(true);
    expect(serverText()).toBe('Hall');
  });

  it('owner-reported bug 2: after that half-failure, reopening offers the pending layout as unsaved work on the saved copy, and Restore brings it back', async () => {
    server.docRoute = false;
    server.fail.zones = 503;
    const first = render(<BuilderShell template={openTemplate()} onBack={() => {}} onSaved={() => {}} />);
    type('North hall');
    act(() => { useBuilderStore.getState().setMeta({ name: 'Lobby north' }); });
    act(() => { jest.advanceTimersByTime(3100); }); // the local draft writes
    await save();
    expect(server.name).toBe('Lobby north');
    expect(serverText()).toBe('Hall');
    act(() => { jest.advanceTimersByTime(3100); });
    first.unmount();

    toolbarProps.length = 0;
    render(<BuilderShell template={openTemplate()} onBack={() => {}} onSaved={() => {}} />);
    await flush();
    const offer = screen.getByTestId('draft-offer');
    expect(offer).toHaveAttribute('data-draft-standing', 'current');
    await act(async () => { fireEvent.click(within(screen.getByTestId('draft-recovery-bar')).getByRole('button', { name: /^restore$/i })); });
    await flush();
    expect(useBuilderStore.getState().zones[0].defaultConfig).toEqual({ text: 'North hall' });
    expect(useBuilderStore.getState().meta.name).toBe('Lobby north');
  });
});
