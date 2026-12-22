/**
 * Properties number fields hold what is typed until you leave them
 * (2026-12-13, owner-reported). A typed value that differs from what the
 * field showed is unsaved work from the first keystroke, a keyboard save
 * writes it first, and looking at a field without typing changes nothing.
 *
 * The idle-return field is the case that keeps the store honest: its write
 * lands outside the zones and the canvas settings, so "the typing ended and
 * nothing else changed" must be decided by the edit revision, not by
 * comparing those two.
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
// next to it so the field and the save share one store and one window.
jest.mock('../PropertiesPanel', () => ({ PropertiesPanel: () => null, CanvasBackdropSection: () => null, AssetLibraryModal: () => null, measureZoneFontSize: () => 12 }));
jest.mock('../BrandKitPanel', () => ({ BrandKitPanel: () => null }));
jest.mock('../SuggestionsPanel', () => ({ SuggestionsPanel: () => null }));
jest.mock('../BackgroundPanel', () => ({ BackgroundPanel: () => null }));
jest.mock('../TemplatePreviewModal', () => ({ TemplatePreviewModal: () => null }));

const { PropertiesPanel: RealPropertiesPanel } = jest.requireActual('../PropertiesPanel') as typeof import('../PropertiesPanel');

const IMAGE: Partial<Zone> = { id: 'zone-1', name: 'Photo', widgetType: 'IMAGE', x: 10, y: 20, width: 30, height: 30, zIndex: 0, sortOrder: 0, defaultConfig: { assetUrl: 'https://cdn.example/a.jpg', borderRadius: 8 } };

function makeTemplate(extra: Partial<Template> = {}): Template {
  return {
    id: 'tpl-1', name: 'Lobby', description: '', screenWidth: 1920, screenHeight: 1080, bgColor: '', bgGradient: '', bgImage: '', isSystem: false,
    zones: [IMAGE] as unknown as Template['zones'], scenes: [], updatedAt: '2026-12-13T00:00:00.000Z',
    ...extra,
  };
}

const render = (ui: ReactElement) => rtlRender(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, enabled: false } } })}>{ui}</QueryClientProvider>);
const st = () => useBuilderStore.getState();
const cfg = () => (st().zones.find((z) => z.id === 'zone-1') as Zone).defaultConfig as Record<string, unknown>;
const flush = () => act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); });
function leaveWarns(): boolean {
  const e = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(e);
  return e.defaultPrevented;
}
function mount(extra: Partial<Template> = {}, select = true) {
  render(<><BuilderShell template={makeTemplate(extra)} onBack={() => {}} onSaved={() => {}} /><RealPropertiesPanel /></>);
  // The editor opens with a design's only item selected; the template-level
  // fields (canvas size, idle return) show with nothing selected.
  act(() => { st().select(select ? 'zone-1' : null); });
}
function typeAndStay(input: HTMLInputElement, text: string) {
  act(() => { input.focus(); });
  fireEvent.change(input, { target: { value: text } });
  expect(document.activeElement).toBe(input);
}
function leave(input: HTMLInputElement) {
  act(() => { input.blur(); });
  fireEvent.blur(input);
}
const radius = () => document.getElementById('img-radius') as HTMLInputElement;
const idle = () => document.getElementById('tpl-idle-return') as HTMLInputElement;
const width = () => screen.getByLabelText('Width (px)') as HTMLInputElement;

beforeEach(() => {
  metaMutate.mockReset(); zonesMutate.mockReset();
  metaMutate.mockResolvedValue({ id: 'tpl-1', updatedAt: '2026-12-13T00:00:01.000Z' });
  zonesMutate.mockResolvedValue({ updatedAt: '2026-12-13T00:00:01.500Z' });
  try { window.localStorage.clear(); } catch { /* jsdom */ }
});

describe('a number still being typed is unsaved work', () => {
  it('typing without leaving the field marks the template unsaved and arms the leave warning; nothing is written yet', () => {
    mount();
    expect(radius()).not.toBeNull();
    typeAndStay(radius(), '24');
    expect(cfg().borderRadius).toBe(8);
    expect(st().isDirty).toBe(true);
    expect(leaveWarns()).toBe(true);
    expect(hasUnsavedWork()).toBe(true);
    expect(st().past).toHaveLength(0);
  });

  it('Escape discards the typing and gives back the clean state it alone had changed', () => {
    mount();
    const input = radius();
    typeAndStay(input, '24');
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(input.value).toBe('8');
    expect(cfg().borderRadius).toBe(8);
    expect(st().isDirty).toBe(false);
    expect(leaveWarns()).toBe(false);
    leave(input);
    expect(cfg().borderRadius).toBe(8);
    expect(st().isDirty).toBe(false);
    expect(st().past).toHaveLength(0);
  });

  it('typing back to the value that was shown is not unsaved work', () => {
    mount();
    const input = radius();
    typeAndStay(input, '24');
    expect(st().isDirty).toBe(true);
    fireEvent.change(input, { target: { value: '8' } });
    expect(st().isDirty).toBe(false);
    leave(input);
    expect(st().isDirty).toBe(false);
    expect(st().past).toHaveLength(0);
  });

  it('Ctrl+S with the caret still in the field saves the typed number, as one undo step', async () => {
    mount();
    const input = radius();
    typeAndStay(input, '24');
    act(() => { fireEvent.keyDown(input, { key: 's', ctrlKey: true }); });
    await flush();
    expect(zonesMutate).toHaveBeenCalledTimes(1);
    const sent = (zonesMutate.mock.calls[0][0] as { zones: Array<{ defaultConfig: Record<string, unknown> }> }).zones[0].defaultConfig;
    expect(sent.borderRadius).toBe(24);
    expect(st().past).toHaveLength(1);
    act(() => st().undo());
    expect(cfg().borderRadius).toBe(8);
  });

  it('leaving the field writes the number once and the template stays unsaved', () => {
    mount();
    const input = radius();
    typeAndStay(input, '24');
    leave(input);
    expect(cfg().borderRadius).toBe(24);
    expect(st().past).toHaveLength(1);
    expect(st().isDirty).toBe(true);
    expect(leaveWarns()).toBe(true);
  });

  it('looking at a field without typing is not unsaved work', () => {
    mount();
    const input = radius();
    const revBefore = st().editRev;
    act(() => { input.focus(); });
    expect(st().isDirty).toBe(false);
    leave(input);
    expect(st().isDirty).toBe(false);
    expect(st().past).toHaveLength(0);
    expect(st().editRev).toBe(revBefore);
  });
});

describe('a write that lands outside the zones and the canvas settings still leaves the template unsaved', () => {
  it('the idle-return seconds: typed, then left — the new value is stored AND the template is unsaved', () => {
    mount({ isTouchEnabled: true, idleResetMs: 60000 } as Partial<Template>, false);
    const input = idle();
    expect(input).not.toBeNull();
    expect(input.value).toBe('60');
    typeAndStay(input, '30');
    expect(st().idleResetMs).toBe(60000);
    expect(st().isDirty).toBe(true);
    leave(input);
    expect(st().idleResetMs).toBe(30000);
    // The regression this pins: ending the typing must not hand back "clean"
    // over a write it did not look at.
    expect(st().isDirty).toBe(true);
    expect(leaveWarns()).toBe(true);
    expect(hasUnsavedWork()).toBe(true);
  });

  it('the idle-return seconds: Ctrl+S in the field sends the typed value', async () => {
    mount({ isTouchEnabled: true, idleResetMs: 60000 } as Partial<Template>, false);
    const input = idle();
    typeAndStay(input, '30');
    act(() => { fireEvent.keyDown(input, { key: 's', ctrlKey: true }); });
    await flush();
    expect(st().idleResetMs).toBe(30000);
    expect(zonesMutate).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(zonesMutate.mock.calls[0][0])).toContain('30000');
  });
});

describe('a refused canvas size', () => {
  it('typed out of range and left: nothing is written, the reason is shown, and the template is clean again', () => {
    mount({}, false);
    const input = width();
    typeAndStay(input, '50');
    expect(st().isDirty).toBe(true);
    leave(input);
    expect(st().meta.screenWidth).toBe(1920);
    expect(document.querySelector('[data-range-refused="true"]')).not.toBeNull();
    expect(st().isDirty).toBe(false);
    expect(st().past).toHaveLength(0);
  });
});

describe('the store: ending typing gives back "clean" only when nothing else was written', () => {
  it('a write between the typing and its end keeps the template unsaved, whatever it wrote', () => {
    mount();
    act(() => { st().noteTextInProgress(null, null); });
    expect(st().isDirty).toBe(true);
    act(() => { st().setIdleResetMs(45000); });
    act(() => { st().endTextInProgress(true); });
    expect(st().isDirty).toBe(true);
  });

  it('typing that ends with nothing else written is clean again', () => {
    mount();
    act(() => { st().noteTextInProgress(null, null); });
    act(() => { st().noteTextInProgress(null, null); });
    act(() => { st().endTextInProgress(true); });
    expect(st().isDirty).toBe(false);
  });
});
