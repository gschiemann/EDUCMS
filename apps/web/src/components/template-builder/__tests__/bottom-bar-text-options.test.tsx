/**
 * 2026-12-11 — with one text field styled (a Button label, a board field), the
 * bottom bar wrapped to two rows at 1440 px for every widget whose text is
 * styled field by field. The brand colors, line height and reset now sit
 * behind one labelled button; they are still one click (or Enter) away and
 * still write the same `_styles` entry. Measured in the browser by
 * tests/e2e/touch-template-from-scratch.spec.ts.
 *
 * Harness: the "real store, stub the rest" pattern of bottom-bar-add-image.
 */
import { render, screen, fireEvent, act } from '@testing-library/react';
import { BuilderShell } from '../BuilderShell';
import { useBuilderStore } from '../useBuilderStore';
import type { Template } from '../types';

beforeAll(() => {
  (globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver =
    (globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver ||
    class { observe() {} unobserve() {} disconnect() {} };
});

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
  useParams: () => ({ schoolId: 'school-1' }),
}));
jest.mock('@/hooks/use-api', () => ({
  useTemplateUsageSummary: () => ({ data: undefined }),
  useUpdateTemplate: () => ({ mutateAsync: jest.fn() }),
  useUpdateTemplateZones: () => ({ mutateAsync: jest.fn() }),
  useSaveTemplateDocument: () => ({ mutateAsync: jest.fn() }),
  useCreateTemplate: () => ({ mutateAsync: jest.fn() }),
  useDeleteTemplate: () => ({ mutateAsync: jest.fn() }),
  useTemplateVersions: () => ({ data: undefined, isLoading: false }),
  useRestoreTemplateVersion: () => ({ mutateAsync: jest.fn() }),
}));
jest.mock('@/lib/put-on-screen', () => ({
  usePutOnScreen: () => ({ putOnScreen: jest.fn(), puttingOnScreenId: null }),
}));
jest.mock('@/lib/api-client', () => ({ apiFetch: jest.fn() }));
jest.mock('@/components/ui/app-dialog', () => ({ appConfirm: jest.fn(), appPrompt: jest.fn() }));
jest.mock('../BuilderToolbar', () => ({ BuilderToolbar: () => null }));
jest.mock('../BuilderCanvas', () => ({ BuilderCanvas: () => null }));
jest.mock('../CanvasContextMenu', () => ({ CanvasContextMenu: () => null }));
jest.mock('../../apps/AppLibraryPanel', () => ({ AppLibraryPanel: () => null }));
jest.mock('../LayersPanel', () => ({ LayersPanel: () => null }));
jest.mock('../ScenesPanel', () => ({ ScenesPanel: () => null }));
jest.mock('../PropertiesPanel', () => ({
  PropertiesPanel: () => null,
  CanvasBackdropSection: () => null,
  AssetLibraryModal: () => null,
  measureZoneFontSize: () => 12,
}));
jest.mock('../BrandKitPanel', () => ({ BrandKitPanel: () => null }));
jest.mock('../SuggestionsPanel', () => ({ SuggestionsPanel: () => null }));
jest.mock('../BackgroundPanel', () => ({ BackgroundPanel: () => null }));
jest.mock('../TemplatePreviewModal', () => ({ TemplatePreviewModal: () => null }));

const template = (): Template => ({
  id: `tpl-${Math.random().toString(36).slice(2)}`,
  name: 'Lobby',
  description: '',
  screenWidth: 1080,
  screenHeight: 1920,
  bgColor: '', bgGradient: '', bgImage: '',
  isSystem: false,
  zones: [{
    id: 'z-btn', name: 'Lunch', widgetType: 'TOUCH_BUTTON',
    x: 5, y: 5, width: 40, height: 10, zIndex: 0, sortOrder: 0,
    defaultConfig: { label: 'Lunch', _styles: { label: { bold: true } } },
  }],
  scenes: [],
  updatedAt: '2026-12-11T00:00:00.000Z',
} as unknown as Template);

const styles = () => (useBuilderStore.getState().zones.find((z) => z.id === 'z-btn')!.defaultConfig as { _styles?: Record<string, Record<string, unknown>> })._styles;

describe('bottom bar with one text field styled', () => {
  it('keeps brand colors, line height and reset behind one labelled button that works and closes on Escape', () => {
    render(<BuilderShell template={template()} onBack={() => {}} onSaved={() => {}} />);
    // The sole zone is selected on load; style its label, as a canvas click does.
    act(() => { useBuilderStore.getState().setActiveFieldName('label'); });

    // Off the bar…
    for (const name of ['Brand primary color', 'Brand accent color', 'Tighter line height', 'Looser line height', 'Reset field overrides']) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
    // …the field's everyday styling stays on it.
    expect(screen.getByRole('button', { name: 'Bold (Ctrl/⌘+B)' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Hide field' })).toBeTruthy();

    const more = screen.getByRole('button', { name: 'Brand colors, line height and reset' });
    fireEvent.click(more);
    const group = screen.getByRole('group', { name: 'Brand colors, line height and reset' });
    expect(group).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Looser line height' }));
    expect(styles()?.label).toEqual({ bold: true, lineHeight: 1.5 });
    fireEvent.click(screen.getByRole('button', { name: 'Brand accent color' }));
    expect(styles()?.label?.color).toBe('var(--brand-accent)');
    fireEvent.click(screen.getByRole('button', { name: 'Reset field overrides' }));
    expect(styles()?.label).toBeUndefined();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('group', { name: 'Brand colors, line height and reset' })).toBeNull();
  });
});
