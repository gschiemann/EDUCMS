import { render, act, fireEvent, screen } from '@testing-library/react';
import { BuilderShell } from '../BuilderShell';
import { useBuilderStore } from '../useBuilderStore';
import type { Template } from '../types';

// ---- next/navigation ----
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
  useParams: () => ({ schoolId: 'school-1' }),
}));

// ---- data hooks (never actually fired in this test — mount only) ----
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

// ---- heavy child panels: stub to keep this test scoped to the init
// effect / mount behavior, not their internals ----
// The toolbar stub keeps ONE real affordance: the Preview button, wired to
// the shell's real `onPreview` (it opens the fullscreen TemplatePreviewModal).
jest.mock('../BuilderToolbar', () => ({
  BuilderToolbar: ({ onPreview }: { onPreview?: () => void }) => (
    <button type="button" data-testid="open-preview" onClick={onPreview}>Preview</button>
  ),
}));
jest.mock('../BuilderCanvas', () => ({ BuilderCanvas: () => null }));
jest.mock('../CanvasContextMenu', () => ({ CanvasContextMenu: () => null }));
jest.mock('../VariantPicker', () => ({ VariantPicker: () => null }));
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

function makeTemplate(overrides: Partial<Template> = {}): Template {
  return {
    id: 'tpl-1',
    name: 'Cafeteria Menu',
    description: '',
    screenWidth: 1920,
    screenHeight: 1080,
    bgColor: '',
    bgGradient: '',
    bgImage: '',
    isSystem: false,
    zones: [
      {
        id: 'zone-1',
        name: 'Title',
        widgetType: 'TEXT',
        x: 0,
        y: 0,
        width: 50,
        height: 20,
        zIndex: 0,
        sortOrder: 0,
        defaultConfig: { text: 'Original' },
      } as unknown as Template['zones'][number],
      {
        id: 'zone-2',
        name: 'Logo',
        widgetType: 'IMAGE',
        x: 60,
        y: 10,
        width: 20,
        height: 20,
        zIndex: 1,
        sortOrder: 1,
        defaultConfig: { url: 'https://example.test/logo.png' },
      } as unknown as Template['zones'][number],
    ],
    scenes: [],
    updatedAt: '2026-07-03T00:00:00.000Z',
    ...overrides,
  };
}

/**
 * Owner-reported bug (2026-12-12): pressing Delete (or Backspace) while the
 * template was in Preview removed design elements. The builder's window-level
 * keyboard handler kept running behind the fullscreen Preview, acting on the
 * selection the operator had before opening it. In Preview no editing
 * shortcut may change the design.
 */
const noop = () => {};

function key(k: string, init: KeyboardEventInit = {}, target: Document | Node | Element | Window = window) {
  act(() => {
    fireEvent.keyDown(target, { key: k, ...init });
  });
}

function mountWithSelection() {
  render(<BuilderShell template={makeTemplate()} onBack={noop} onSaved={noop} />);
  act(() => { useBuilderStore.getState().select(['zone-2']); });
}

const ids = () => useBuilderStore.getState().zones.map((z) => z.id);
const zone2 = () => useBuilderStore.getState().zones.find((z) => z.id === 'zone-2');

describe('BuilderShell keyboard shortcuts — Preview never edits the design', () => {
  beforeEach(() => { useBuilderStore.setState({ previewMode: false, selectedIds: [], past: [], future: [] }); });
  it('baseline: in edit mode Delete removes the selected zone', () => {
    mountWithSelection();
    key('Delete');
    expect(ids()).toEqual(['zone-1']);
  });

  it.each(['Delete', 'Backspace'])('%s while the fullscreen Preview is open removes nothing', (k) => {
    mountWithSelection();
    fireEvent.click(screen.getByTestId('open-preview'));
    key(k);
    expect(ids()).toEqual(['zone-1', 'zone-2']);
    expect(useBuilderStore.getState().isDirty).toBe(false);
  });

  it('arrow nudge, duplicate, paste, undo and redo do nothing while Preview is open', () => {
    mountWithSelection();
    // Give undo/redo something to act on, and put the zone on the clipboard,
    // BEFORE opening Preview.
    act(() => {
      useBuilderStore.getState().updateZone('zone-2', { x: 61 }, true);
      useBuilderStore.getState().endTransaction();
    });
    key('c', { ctrlKey: true });
    const before = JSON.stringify(useBuilderStore.getState().zones);
    fireEvent.click(screen.getByTestId('open-preview'));

    key('ArrowLeft');
    key('ArrowDown', { shiftKey: true });
    key('d', { ctrlKey: true });
    key('v', { ctrlKey: true });
    key('z', { ctrlKey: true });
    key('y', { ctrlKey: true });
    key('z', { metaKey: true, shiftKey: true });

    expect(JSON.stringify(useBuilderStore.getState().zones)).toBe(before);
    expect(zone2()?.x).toBe(61);
  });

  it('a selection carried into store previewMode cannot be deleted or nudged', () => {
    mountWithSelection();
    act(() => { useBuilderStore.setState({ previewMode: true, selectedIds: ['zone-2'] }); });
    key('Delete');
    key('Backspace');
    key('ArrowRight');
    expect(ids()).toEqual(['zone-1', 'zone-2']);
    expect(zone2()?.x).toBe(60);
  });

  it('editing works again after Preview closes (the gate is not sticky)', () => {
    mountWithSelection();
    act(() => { useBuilderStore.setState({ previewMode: true }); });
    key('Delete');
    act(() => { useBuilderStore.setState({ previewMode: false, selectedIds: ['zone-2'] }); });
    key('Delete');
    expect(ids()).toEqual(['zone-1']);
  });

  it('typing Backspace/Delete in an input never deletes a zone', () => {
    mountWithSelection();
    const input = document.createElement('input');
    document.body.appendChild(input);
    key('Backspace', {}, input);
    key('Delete', {}, input);
    expect(ids()).toEqual(['zone-1', 'zone-2']);
    input.remove();
  });

  it('typing Backspace/Delete inside a contenteditable (including a nested node) never deletes a zone', () => {
    mountWithSelection();
    const host = document.createElement('div');
    host.setAttribute('contenteditable', 'true');
    const inner = document.createElement('span');
    host.appendChild(inner);
    document.body.appendChild(host);
    key('Backspace', {}, host);
    key('Delete', {}, inner);
    expect(ids()).toEqual(['zone-1', 'zone-2']);
    host.remove();
  });
});
