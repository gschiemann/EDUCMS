/**
 * Properties fields that hold what is typed until you leave them (2026-12-13,
 * owner-reported): the image URL box of every image/video picker and the
 * weather location box. Text still being typed there must count as unsaved
 * work (indicator, leave/reload warning) and a keyboard save must save it.
 */
import { render as rtlRender, act, fireEvent, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import { BuilderShell } from '../BuilderShell';
import { useBuilderStore } from '../useBuilderStore';
import type { Template, Zone } from '../types';
import { hasUnsavedWork } from '@/lib/unsaved-work';

const metaMutate = jest.fn();
const zonesMutate = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn(), replace: jest.fn() }), useParams: () => ({ schoolId: 's1' }), usePathname: () => '/s1/templates/builder/tpl-1', useSearchParams: () => new URLSearchParams() }));
jest.mock('@/hooks/use-api', () => ({
  ...jest.requireActual('@/hooks/use-api'),
  useTemplateUsageSummary: () => ({ data: undefined }),
  useUpdateTemplate: () => ({ mutateAsync: (...a: unknown[]) => metaMutate(...a) }),
  useUpdateTemplateZones: () => ({ mutateAsync: (...a: unknown[]) => zonesMutate(...a) }),
  // The editor saves in one request; it carries the same `zones` the layout write did.
  useSaveTemplateDocument: () => ({ mutateAsync: (...a: unknown[]) => zonesMutate(...a) }),
  useCreateTemplate: () => ({ mutateAsync: jest.fn() }),
  useDeleteTemplate: () => ({ mutateAsync: jest.fn() }),
  useTemplateVersions: () => ({ data: [], isLoading: false }),
  useRestoreTemplateVersion: () => ({ mutateAsync: jest.fn() }),
  useTemplate: () => ({ data: undefined, isLoading: false }),
}));
jest.mock('@/lib/put-on-screen', () => ({ usePutOnScreen: () => ({ putOnScreen: jest.fn(), puttingOnScreenId: null }) }));
jest.mock('@/lib/api-client', () => ({ ...jest.requireActual('@/lib/api-client'), apiFetch: jest.fn(() => new Promise(() => undefined)) }));
jest.mock('@/components/ui/app-dialog', () => ({ appConfirm: jest.fn(), appPrompt: jest.fn(), appAlert: jest.fn() }));
jest.mock('../BuilderToolbar', () => {
  const actual = jest.requireActual('../BuilderToolbar');
  return { ...actual, BuilderToolbar: () => null };
});
jest.mock('../BuilderCanvas', () => ({ BuilderCanvas: () => null }));
jest.mock('../CanvasContextMenu', () => ({ CanvasContextMenu: () => null }));
jest.mock('../VariantPicker', () => ({ VariantPicker: () => null }));
jest.mock('../../apps/AppLibraryPanel', () => ({ AppLibraryPanel: () => null }));
jest.mock('../LayersPanel', () => ({ LayersPanel: () => null }));
jest.mock('../ScenesPanel', () => ({ ScenesPanel: () => null }));
// BuilderShell's own panel slot is stubbed; the test mounts the REAL panel
// next to it (below) so the field and the save share one store and one window.
jest.mock('../PropertiesPanel', () => ({ PropertiesPanel: () => null, CanvasBackdropSection: () => null, AssetLibraryModal: () => null, measureZoneFontSize: () => 12 }));
jest.mock('../BrandKitPanel', () => ({ BrandKitPanel: () => null }));
jest.mock('../SuggestionsPanel', () => ({ SuggestionsPanel: () => null }));
jest.mock('../BackgroundPanel', () => ({ BackgroundPanel: () => null }));
jest.mock('../TemplatePreviewModal', () => ({ TemplatePreviewModal: () => null }));

const { PropertiesPanel: RealPropertiesPanel } = jest.requireActual('../PropertiesPanel') as typeof import('../PropertiesPanel');


const STAFF: Partial<Zone> = { id: 'zone-1', name: 'Staff', widgetType: 'STAFF_SPOTLIGHT', x: 10, y: 20, width: 30, height: 30, zIndex: 0, sortOrder: 0, defaultConfig: { staffName: 'Ms. Lee', photoUrl: 'https://cdn.example/old.jpg' } };
const WEATHER: Partial<Zone> = { id: 'zone-1', name: 'Weather', widgetType: 'WEATHER', x: 10, y: 20, width: 30, height: 30, zIndex: 0, sortOrder: 0, defaultConfig: { location: '44024' } };

function makeTemplate(z: Partial<Zone>): Template {
  return {
    id: 'tpl-1', name: 'Lobby', description: '', screenWidth: 1920, screenHeight: 1080, bgColor: '', bgGradient: '', bgImage: '', isSystem: false,
    zones: [z] as unknown as Template['zones'], scenes: [], updatedAt: '2026-12-13T00:00:00.000Z',
  };
}

const render = (ui: ReactElement) => rtlRender(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, enabled: false } } })}>{ui}</QueryClientProvider>);
const st = () => useBuilderStore.getState();
const cfg = () => (st().zones.find((z) => z.id === 'zone-1') as Zone).defaultConfig as Record<string, unknown>;
const flush = () => act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); });
const sentCfg = () => (zonesMutate.mock.calls[0][0] as { zones: Array<{ defaultConfig: Record<string, unknown> }> }).zones[0].defaultConfig;
function leaveWarns(): boolean {
  const e = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(e);
  return e.defaultPrevented;
}

const FIELDS = [
  { name: 'the image URL field (AssetPickerField)', zone: STAFF, key: 'photoUrl', before: 'https://cdn.example/old.jpg', typed: 'https://cdn.example/new.jpg',
    input: () => screen.getByPlaceholderText('https://… or pick from library') as HTMLInputElement },
  { name: 'the weather location field (SmartLocationField)', zone: WEATHER, key: 'location', before: '44024', typed: 'Cleveland, OH',
    input: () => screen.getByLabelText('Location') as HTMLInputElement },
];

function mount(z: Partial<Zone>) {
  render(<><BuilderShell template={makeTemplate(z)} onBack={() => {}} onSaved={() => {}} /><RealPropertiesPanel /></>);
  act(() => { st().select('zone-1'); });
}
function typeAndStay(input: HTMLInputElement, text: string) {
  act(() => { input.focus(); });
  fireEvent.change(input, { target: { value: text } });
  expect(document.activeElement).toBe(input);
}

beforeEach(() => {
  metaMutate.mockReset(); zonesMutate.mockReset();
  metaMutate.mockResolvedValue({ id: 'tpl-1', updatedAt: '2026-12-13T00:00:01.000Z' });
  zonesMutate.mockResolvedValue({ updatedAt: '2026-12-13T00:00:01.500Z' });
  try { window.localStorage.clear(); } catch { /* jsdom */ }
});

describe.each(FIELDS)('$name: text still being typed is unsaved work', (f) => {
  it('typing without leaving the field marks the template unsaved and arms the leave warning', () => {
    mount(f.zone);
    typeAndStay(f.input(), f.typed);
    expect(cfg()[f.key]).toBe(f.before); // not written yet: the caret is still in the field
    expect(st().isDirty).toBe(true);
    expect(leaveWarns()).toBe(true);
    expect(hasUnsavedWork()).toBe(true);
  });

  it('Ctrl+S in the field saves the typed text, as one undo step', async () => {
    mount(f.zone);
    const input = f.input();
    typeAndStay(input, f.typed);
    act(() => { fireEvent.keyDown(input, { key: 's', ctrlKey: true }); });
    await flush();
    expect(zonesMutate).toHaveBeenCalledTimes(1);
    expect(sentCfg()[f.key]).toBe(f.typed);
    expect(st().past).toHaveLength(1);
    act(() => st().undo());
    expect(cfg()[f.key]).toBe(f.before);
  });

  it('typing back to what was there and leaving clears the unsaved state it caused', () => {
    mount(f.zone);
    const input = f.input();
    typeAndStay(input, f.typed);
    fireEvent.change(input, { target: { value: f.before } });
    act(() => { input.blur(); });
    fireEvent.blur(input);
    expect(st().isDirty).toBe(false);
    expect(leaveWarns()).toBe(false);
    expect(st().past).toHaveLength(0);
  });

  it('leaving the field writes the text once and the template stays unsaved', () => {
    mount(f.zone);
    const input = f.input();
    typeAndStay(input, f.typed);
    act(() => { input.blur(); });
    fireEvent.blur(input);
    expect(cfg()[f.key]).toBe(f.typed);
    expect(st().past).toHaveLength(1);
    expect(st().isDirty).toBe(true);
  });
});
