/**
 * An inline edit of a dotted field on a scene widget (`school.name`) must be
 * saved under the key the widget reads: the flat one. Other widgets keep
 * reading real nested lists (`schedule.0.label`).
 */
import { render, act, fireEvent } from '@testing-library/react';
import { BuilderShell } from '../BuilderShell';
import { useBuilderStore } from '../useBuilderStore';
import type { Template } from '../types';

const zonesMutate = jest.fn();
let field = 'school.name';
jest.mock('next/dynamic', () => () => function WidgetPreviewStub() {
  return <div data-widget-content="stub"><p data-field={field}>Sample</p></div>;
});
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn(), replace: jest.fn() }), useParams: () => ({ schoolId: 's1' }), usePathname: () => '/s1/templates/builder/tpl-1', useSearchParams: () => new URLSearchParams() }));
jest.mock('@/hooks/use-api', () => ({
  useTemplateUsageSummary: () => ({ data: undefined }),
  useUpdateTemplate: () => ({ mutateAsync: jest.fn() }),
  useUpdateTemplateZones: () => ({ mutateAsync: (...a: unknown[]) => zonesMutate(...a) }),
  useSaveTemplateDocument: () => ({ mutateAsync: (...a: unknown[]) => zonesMutate(...a) }),
  useCreateTemplate: () => ({ mutateAsync: jest.fn() }),
  useDeleteTemplate: () => ({ mutateAsync: jest.fn() }),
  useTemplateVersions: () => ({ data: [], isLoading: false }),
  useRestoreTemplateVersion: () => ({ mutateAsync: jest.fn() }),
  useTemplate: () => ({ data: undefined, isLoading: false }),
}));
jest.mock('@/lib/put-on-screen', () => ({ usePutOnScreen: () => ({ putOnScreen: jest.fn(), puttingOnScreenId: null }) }));
jest.mock('@/lib/api-client', () => ({ apiFetch: jest.fn().mockResolvedValue([]) }));
jest.mock('@/components/ui/app-dialog', () => ({ appConfirm: jest.fn(), appPrompt: jest.fn(), appAlert: jest.fn() }));
jest.mock('../BuilderToolbar', () => ({ ...jest.requireActual('../BuilderToolbar'), BuilderToolbar: () => null }));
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


function makeTemplate(widgetType: string): Template {
  return {
    id: 'tpl-1', name: 'Lobby', description: '', screenWidth: 1920, screenHeight: 1080, bgColor: '', bgGradient: '', bgImage: '', isSystem: false,
    zones: [{ id: 'zone-1', name: 'Scene', widgetType, x: 0, y: 0, width: 100, height: 100, zIndex: 0, sortOrder: 0, defaultConfig: {} }] as unknown as Template['zones'],
    scenes: [], updatedAt: '2026-12-13T00:00:00.000Z',
  };
}

beforeAll(() => {
  const w = window as unknown as { ResizeObserver?: unknown; PointerEvent?: unknown };
  w.ResizeObserver = w.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };
  w.PointerEvent = w.PointerEvent || MouseEvent;
});

function typeAndCommit(widgetType: string, key: string): Record<string, unknown> {
  field = key;
  const { unmount } = render(<BuilderShell template={makeTemplate(widgetType)} onBack={() => {}} onSaved={() => {}} />);
  const el = document.querySelector(`[data-zone-id="zone-1"] [data-field="${key}"]`) as HTMLElement;
  act(() => { fireEvent.doubleClick(el); });
  act(() => { el.textContent = 'Oak Hill'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  act(() => { fireEvent.blur(el); });
  const cfg = useBuilderStore.getState().zones[0].defaultConfig as Record<string, unknown>;
  unmount();
  return cfg;
}

describe('saving an inline edit of a dotted field', () => {
  it.each([
    ['MS_STUDIO', 'school.name'],
    ['MS_ARCADE', 'agenda.0.icon'],
    ['FITNESS_IRON', 'header.t1'],
  ])('%s saves %s as the flat key', (widgetType, key) => {
    expect(typeAndCommit(widgetType, key)).toEqual({ [key]: 'Oak Hill' });
  });

  it('a bell schedule still saves a real list', () => {
    expect(typeAndCommit('BELL_SCHEDULE', 'schedule.0.label')).toEqual({ schedule: [{ label: 'Oak Hill' }] });
  });
});
