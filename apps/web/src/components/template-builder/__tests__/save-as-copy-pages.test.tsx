/**
 * "Save as copy" of a multi-page touch board (2026-12-11).
 *
 * POST /templates writes no page, so GET /templates/:new/scenes returns [].
 * The copy must still get EVERY source page, with the copy of the source's
 * start page marked as the start page, and every page link pointed at the
 * copy's pages. The first POST must not carry the source board's page ids
 * (if the follow-up zones PUT fails, the copy would keep them).
 */
import { render, act, fireEvent, screen } from '@testing-library/react';
import { BuilderShell } from '../BuilderShell';
import type { Template } from '../types';

const metaMutate = jest.fn();
const zonesMutate = jest.fn();
const createMutate = jest.fn();
const deleteMutate = jest.fn();
const routerPush = jest.fn();
const apiFetch = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: routerPush, replace: jest.fn() }), useParams: () => ({ schoolId: 's1' }), usePathname: () => '/s1/templates/builder/tpl-1', useSearchParams: () => new URLSearchParams() }));
jest.mock('@/hooks/use-api', () => ({
  useTemplateUsageSummary: () => ({ data: undefined }),
  useUpdateTemplate: () => ({ mutateAsync: (...a: unknown[]) => metaMutate(...a) }),
  useUpdateTemplateZones: () => ({ mutateAsync: (...a: unknown[]) => zonesMutate(...a) }),
  // 2026-12-12 — Save is one request (PUT /templates/:id/document) and it carries
  // the layout, so it answers through the same mock as the layout write.
  useSaveTemplateDocument: () => ({ mutateAsync: (...a: unknown[]) => zonesMutate(...a) }),
  useCreateTemplate: () => ({ mutateAsync: (...a: unknown[]) => createMutate(...a) }),
  useDeleteTemplate: () => ({ mutateAsync: (...a: unknown[]) => deleteMutate(...a) }),
  useTemplateVersions: () => ({ data: [], isLoading: false }),
  useRestoreTemplateVersion: () => ({ mutateAsync: jest.fn() }),
  useTemplate: () => ({ data: undefined, isLoading: false }),
  // usePages (the page strip); the board's pages come from the template.
  useTemplateScenes: () => ({ data: undefined, isFetching: false }),
  useCreateScene: () => ({ mutateAsync: jest.fn(), isPending: false }),
  useUpdateScene: () => ({ mutateAsync: jest.fn(), isPending: false }),
  useDeleteScene: () => ({ mutateAsync: jest.fn(), isPending: false }),
}));
jest.mock('@/lib/put-on-screen', () => ({ usePutOnScreen: () => ({ putOnScreen: jest.fn(), puttingOnScreenId: null }) }));
jest.mock('@/lib/api-client', () => ({ apiFetch: (...a: unknown[]) => apiFetch(...a) }));
jest.mock('@/components/ui/app-dialog', () => ({ appConfirm: jest.fn(), appPrompt: jest.fn().mockResolvedValue('Kiosk copy'), appAlert: jest.fn() }));
// The toolbar shows the save error; the stand-in shows only that.
jest.mock('../BuilderToolbar', () => ({ BuilderToolbar: (p: { saveError?: string }) => (p.saveError ? <div role="alert" data-testid="toolbar-save-error">{p.saveError}</div> : null) }));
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

type Z = Template['zones'][number];
const zone = (id: string, sceneId: string | null, extra: Record<string, unknown>) =>
  ({ id, name: id, widgetType: 'TOUCH_POINT', x: 0, y: 0, width: 20, height: 20, zIndex: 1, sortOrder: 0, sceneId, ...extra }) as unknown as Z;

function kiosk(): Template {
  return {
    id: 'tpl-1', name: 'Kiosk', description: '', screenWidth: 1080, screenHeight: 1920, bgColor: '', bgGradient: '', bgImage: '', isSystem: false,
    isTouchEnabled: true,
    scenes: [
      { id: 'home', templateId: 'tpl-1', name: 'Home', sortOrder: 0, isDefault: true },
      { id: 'menu', templateId: 'tpl-1', name: 'Menu', sortOrder: 1, isDefault: false },
      { id: 'map', templateId: 'tpl-1', name: 'Map', sortOrder: 2, isDefault: false },
    ],
    zones: [
      zone('title', 'home', { widgetType: 'TEXT', defaultConfig: { content: 'Welcome' } }),
      zone('dir', 'home', { defaultConfig: { variant: 'directory-search', entries: [{ name: 'Cafe', goToPage: 'menu' }, { name: 'Back', goToPage: '__previous__' }] } }),
      zone('go-map', 'home', { touchAction: { type: 'goto-scene', target: 'map' } }),
      zone('back-home', 'map', { touchAction: { type: 'goto-scene', target: 'home' }, defaultConfig: { variant: 'wayfinding-floor-map', pins: [{ label: 'Start', x: 1, y: 1, goToPage: 'home' }] } }),
    ],
    updatedAt: '2026-12-11T00:00:00.000Z',
  } as unknown as Template;
}
const COPY_MADE = '2026-12-11T00:00:01.000Z';
const flush = async () => { for (let i = 0; i < 12; i++) await act(async () => { await Promise.resolve(); }); };

describe('Save as copy of a multi-page board', () => {
  let made: Array<{ id: string; name: string }>;
  let defaults: string[];

  beforeEach(() => {
    metaMutate.mockReset().mockResolvedValue({});
    deleteMutate.mockReset().mockResolvedValue({});
    routerPush.mockReset();
    zonesMutate.mockReset().mockResolvedValue({});
    // As the API answers a create: the copy, with its revision (created = updated).
    createMutate.mockReset().mockResolvedValue({ id: 'copy', createdAt: COPY_MADE, updatedAt: COPY_MADE });
    made = [];
    defaults = [];
    apiFetch.mockReset().mockImplementation(async (url: string, init?: { method?: string; body?: string }) => {
      if (url === '/templates/copy/scenes' && !init?.method) return []; // POST /templates wrote no page
      if (url === '/templates/copy' && !init?.method) return { id: 'copy', createdAt: COPY_MADE, updatedAt: COPY_MADE, scenes: made }; // the copy as it is now
      if (url === '/templates/copy/scenes' && init?.method === 'POST') {
        const { name } = JSON.parse(init.body || '{}');
        const s = { id: `new-${name.toLowerCase()}`, name };
        made.push(s);
        return s;
      }
      const m = /^\/templates\/copy\/scenes\/([^/]+)$/.exec(url);
      if (m && init?.method === 'PUT' && JSON.parse(init.body || '{}').isDefault === true) { defaults.push(m[1]); return {}; }
      return {};
    });
  });

  async function saveAs() {
    render(<BuilderShell template={kiosk()} onBack={() => {}} onSaved={() => {}} />);
    await act(async () => { fireEvent.keyDown(window, { key: 's', metaKey: true, shiftKey: true }); });
    await flush();
  }

  it('creates every source page, start page included, and marks the copy of the start page', async () => {
    await saveAs();
    expect(made.map((s) => s.name)).toEqual(['Home', 'Menu', 'Map']);
    expect(defaults).toEqual(['new-home']);
  });

  it('every zone lands on its copied page and every page link points at the copy', async () => {
    await saveAs();
    expect(zonesMutate).toHaveBeenCalledTimes(1);
    const zones = (zonesMutate.mock.calls[0][0] as { zones: Array<Record<string, any>> }).zones;
    expect(zones.map((z) => z.sceneId)).toEqual(['new-home', 'new-home', 'new-home', 'new-map']);
    expect(zones[1].defaultConfig.entries).toEqual([{ name: 'Cafe', goToPage: 'new-menu' }, { name: 'Back', goToPage: '__previous__' }]);
    expect(zones[2].touchAction).toEqual({ type: 'goto-scene', target: 'new-map' });
    expect(zones[3].touchAction).toEqual({ type: 'goto-scene', target: 'new-home' });
    expect(zones[3].defaultConfig.pins[0].goToPage).toBe('new-home');
  });

  it('the first POST carries no page id of the source board', async () => {
    await saveAs();
    const sent = JSON.stringify(createMutate.mock.calls[0][0]);
    for (const id of ['"home"', '"menu"', '"map"']) expect(sent).not.toContain(id);
    // The Back sentinel is not a page id; it stays.
    expect(sent).toContain('__previous__');
  });

  it('a kiosk with no background still keeps touch mode and its idle reset', async () => {
    await saveAs();
    // 2026-12-13 — the copy's settings ride its one design write (the document
    // route, answered here through the layout mock) instead of a separate
    // settings request.
    expect(zonesMutate).toHaveBeenCalledWith(expect.objectContaining({ id: 'copy', isTouchEnabled: true, idleResetMs: 60000 }));
  });

  // Owner-reported bug (2026-12-12): a page the copy could not get was skipped
  // silently — its widgets became shared, every link to it was cleared, and
  // the copy opened as if it were whole.
  it('a page the copy cannot get fails the save loudly and removes the half copy', async () => {
    const base = apiFetch.getMockImplementation()!;
    apiFetch.mockImplementation(async (url: string, init?: { method?: string; body?: string }) => {
      if (url === '/templates/copy/scenes' && init?.method === 'POST' && JSON.parse(init.body || '{}').name === 'Menu') {
        throw Object.assign(new Error('boom'), { status: 500 });
      }
      return base(url, init);
    });
    await saveAs();
    // No zones written against a copy with a page missing, and it is not opened.
    expect(zonesMutate).not.toHaveBeenCalled();
    expect(routerPush).not.toHaveBeenCalled();
    expect(deleteMutate).toHaveBeenCalledWith('copy');
    expect(screen.getByTestId('toolbar-save-error').textContent).toContain('“Menu”');
    expect(screen.getByTestId('toolbar-save-error').textContent).toContain('was not kept');
  });

  it('if the half copy cannot be removed either, the message names it', async () => {
    const base = apiFetch.getMockImplementation()!;
    apiFetch.mockImplementation(async (url: string, init?: { method?: string; body?: string }) => {
      if (url === '/templates/copy/scenes' && init?.method === 'POST') return {}; // no id back
      return base(url, init);
    });
    deleteMutate.mockRejectedValue(new Error('nope'));
    await saveAs();
    expect(zonesMutate).not.toHaveBeenCalled();
    const text = screen.getByTestId('toolbar-save-error').textContent || '';
    expect(text).toContain('3 pages');
    expect(text).toContain('“Kiosk copy”');
  });
});
