import { render, act, fireEvent, screen } from '@testing-library/react';
import { BuilderShell } from '../BuilderShell';
import { useBuilderStore } from '../useBuilderStore';
import { AppDialogHost, appConfirm } from '@/components/ui/app-dialog';
import type { Template } from '../types';

/**
 * Owner-reported bug (2026-12-12): pressing Delete (or Backspace, an arrow,
 * Ctrl+D / V / Z / Y, a text-format shortcut) while a dialog, menu or popover
 * was open over the editor edited the design BEHIND it. Repro: select
 * "Original" in Layers, open Keyboard shortcuts with Ctrl+/, press Delete,
 * close, save — the saved template had lost "Original". Same with Version
 * history open. Escape must close the overlay only, never also deselect.
 *
 * Every overlay below is the REAL one, mounted through BuilderShell (or the
 * app-level AppDialogHost that floats over it): the Keyboard shortcuts
 * dialog, the Version history panel, the canvas right-click menu, an app
 * confirm dialog, and the bottom bar's View popover.
 */

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
  useParams: () => ({ schoolId: 'school-1' }),
}));

// Every save the builder sends: the save keys are judged by it below.
const mockSaveDocument = jest.fn(async (body: { zones?: unknown }) => ({
  id: 'tpl-1', updatedAt: '2026-07-03T00:00:01.000Z', zones: body.zones ?? [],
}));

jest.mock('@/hooks/use-api', () => ({
  useTemplateUsageSummary: () => ({ data: undefined }),
  useUpdateTemplate: () => ({ mutateAsync: jest.fn() }),
  useUpdateTemplateZones: () => ({ mutateAsync: jest.fn() }),
  useSaveTemplateDocument: () => ({ mutateAsync: mockSaveDocument }),
  useCreateTemplate: () => ({ mutateAsync: jest.fn() }),
  useDeleteTemplate: () => ({ mutateAsync: jest.fn() }),
  useTemplateVersions: () => ({ data: [], isLoading: false, isError: false }),
  useRestoreTemplateVersion: () => ({ mutateAsync: jest.fn() }),
  useTemplate: () => ({ data: undefined }),
}));

jest.mock('@/lib/put-on-screen', () => ({
  usePutOnScreen: () => ({ putOnScreen: jest.fn(), puttingOnScreenId: null }),
}));

jest.mock('@/lib/api-client', () => ({ apiFetch: jest.fn() }));

// The toolbar stub keeps the shell's real History affordance.
jest.mock('../BuilderToolbar', () => ({
  BuilderToolbar: ({ onOpenHistory }: { onOpenHistory?: () => void }) => (
    <button type="button" data-testid="open-history" onClick={onOpenHistory}>History</button>
  ),
}));
// A minimal canvas carrying the attributes the real context menu keys off.
jest.mock('../BuilderCanvas', () => ({
  BuilderCanvas: () => (
    <div data-template-canvas="true" data-builder-canvas-frame="true">
      <div data-zone-id="zone-1" data-testid="canvas-zone-1">Original</div>
      <div data-zone-id="zone-2" data-testid="canvas-zone-2">Other</div>
    </div>
  ),
}));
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

function makeTemplate(): Template {
  return {
    id: 'tpl-1',
    name: 'Two objects',
    description: '',
    screenWidth: 1920,
    screenHeight: 1080,
    bgColor: '',
    bgGradient: '',
    bgImage: '',
    isSystem: false,
    zones: [
      {
        id: 'zone-1', name: 'Original', widgetType: 'TEXT',
        x: 10, y: 10, width: 30, height: 20, zIndex: 0, sortOrder: 0,
        defaultConfig: { text: 'Original' },
      } as unknown as Template['zones'][number],
      {
        id: 'zone-2', name: 'Other', widgetType: 'TEXT',
        x: 60, y: 10, width: 20, height: 20, zIndex: 1, sortOrder: 1,
        defaultConfig: { text: 'Other' },
      } as unknown as Template['zones'][number],
    ],
    scenes: [],
    updatedAt: '2026-07-03T00:00:00.000Z',
  };
}

const noop = () => {};

/** Fire a key where a browser would: at the focused element (or body). */
function key(k: string, init: KeyboardEventInit = {}, target?: Element | null) {
  act(() => {
    fireEvent.keyDown(target ?? document.activeElement ?? document.body, { key: k, ...init });
  });
}

function mountWithOriginalSelected() {
  const utils = render(
    <>
      <BuilderShell template={makeTemplate()} onBack={noop} onSaved={noop} />
      <AppDialogHost />
    </>,
  );
  act(() => {
    // Give undo/redo something to act on, and fill the clipboard, first.
    useBuilderStore.getState().updateZone('zone-1', { y: 11 }, true);
    useBuilderStore.getState().endTransaction();
    useBuilderStore.getState().select(['zone-1']);
  });
  key('c', { ctrlKey: true }, document.body);
  act(() => { useBuilderStore.setState({ isDirty: false }); });
  return utils;
}

const ids = () => useBuilderStore.getState().zones.map((z) => z.id);
const zonesJson = () => JSON.stringify(useBuilderStore.getState().zones);
const selected = () => useBuilderStore.getState().selectedIds;

/** Every design-editing shortcut, pressed at `target` (default: focus). */
function pressEveryEditingShortcut(target?: () => Element | null) {
  const t = () => (target ? target() : null);
  key('Delete', {}, t());
  key('Backspace', {}, t());
  key('ArrowLeft', {}, t());
  key('ArrowDown', { shiftKey: true }, t());
  key('d', { ctrlKey: true }, t());
  key('v', { ctrlKey: true }, t());
  key('x', { ctrlKey: true }, t());
  key('z', { ctrlKey: true }, t());
  key('y', { ctrlKey: true }, t());
  key('z', { metaKey: true, shiftKey: true }, t());
  key('b', { ctrlKey: true }, t());
  key('i', { metaKey: true }, t());
}

function expectDesignUntouched(before: string) {
  expect(ids()).toEqual(['zone-1', 'zone-2']);
  expect(zonesJson()).toBe(before);
  expect(useBuilderStore.getState().isDirty).toBe(false);
}

describe('BuilderShell — no design shortcut acts behind an open overlay', () => {
  beforeEach(() => {
    useBuilderStore.setState({ previewMode: false, selectedIds: [], past: [], future: [] });
  });

  it('baseline: with nothing open, Delete removes the selection and Escape deselects', () => {
    mountWithOriginalSelected();
    key('Escape');
    expect(selected()).toEqual([]);
    act(() => { useBuilderStore.getState().select(['zone-1']); });
    key('Delete');
    expect(ids()).toEqual(['zone-2']);
  });

  describe('Keyboard shortcuts dialog (Ctrl+/)', () => {
    it('owner repro: Delete while it is open keeps "Original"', () => {
      mountWithOriginalSelected();
      key('/', { ctrlKey: true }, document.body);
      expect(screen.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeTruthy();
      key('Delete', {}, document.body);
      // Close it, then the save payload is the store's zones.
      fireEvent.click(screen.getByRole('button', { name: 'Close shortcuts' }));
      expect(ids()).toEqual(['zone-1', 'zone-2']);
    });

    it('no editing shortcut acts — at the body or inside the dialog', () => {
      mountWithOriginalSelected();
      const before = zonesJson();
      key('/', { ctrlKey: true }, document.body);
      pressEveryEditingShortcut(() => document.body);
      pressEveryEditingShortcut(() => screen.getByRole('button', { name: 'Close shortcuts' }));
      expectDesignUntouched(before);
      expect(selected()).toEqual(['zone-1']);
    });

    it('Escape closes the dialog only; the selection survives and editing resumes', () => {
      mountWithOriginalSelected();
      key('/', { ctrlKey: true }, document.body);
      key('Escape', {}, document.body);
      expect(screen.queryByRole('dialog', { name: 'Keyboard shortcuts' })).toBeNull();
      expect(selected()).toEqual(['zone-1']);
      key('Delete', {}, document.body);
      expect(ids()).toEqual(['zone-2']);
    });
  });

  describe('Version history panel', () => {
    it('no editing shortcut acts while it is open', () => {
      mountWithOriginalSelected();
      const before = zonesJson();
      fireEvent.click(screen.getByTestId('open-history'));
      const panel = screen.getByRole('dialog', { name: 'Version history' });
      pressEveryEditingShortcut(() => document.body);
      pressEveryEditingShortcut(() => panel.querySelector('button'));
      expectDesignUntouched(before);
    });

    it('Escape closes the panel only; the selection survives', () => {
      mountWithOriginalSelected();
      fireEvent.click(screen.getByTestId('open-history'));
      key('Escape', {}, document.body);
      expect(screen.queryByRole('dialog', { name: 'Version history' })).toBeNull();
      expect(selected()).toEqual(['zone-1']);
    });
  });

  describe('Canvas right-click menu', () => {
    it('no editing shortcut acts while it is open; Escape closes it only', () => {
      mountWithOriginalSelected();
      const before = zonesJson();
      act(() => { fireEvent.contextMenu(screen.getByTestId('canvas-zone-1'), { clientX: 20, clientY: 20 }); });
      expect(screen.getByRole('menu')).toBeTruthy();
      pressEveryEditingShortcut(() => document.body);
      pressEveryEditingShortcut(() => screen.getByRole('menu'));
      expectDesignUntouched(before);
      key('Escape', {}, document.body);
      expect(screen.queryByRole('menu')).toBeNull();
      expect(selected()).toEqual(['zone-1']);
    });
  });

  describe('App confirm dialog floating over the builder', () => {
    it('no editing shortcut acts; Escape cancels the dialog only', async () => {
      mountWithOriginalSelected();
      const before = zonesJson();
      let answer: Promise<boolean> | null = null;
      act(() => { answer = appConfirm({ title: 'Leave?', message: 'Unsaved changes.' }); });
      const dialog = await screen.findByRole('dialog', { name: 'Leave?' });
      const button = dialog.querySelector('button');
      pressEveryEditingShortcut(() => button);
      pressEveryEditingShortcut(() => document.body);
      expectDesignUntouched(before);
      key('Escape', {}, button);
      await expect(answer).resolves.toBe(false);
      expect(screen.queryByRole('dialog', { name: 'Leave?' })).toBeNull();
      expect(selected()).toEqual(['zone-1']);
    });
  });

  describe('Bottom bar popover', () => {
    it('a key pressed inside the open View popover never edits; Escape closes it without deselecting', () => {
      mountWithOriginalSelected();
      const before = zonesJson();
      fireEvent.click(screen.getByRole('button', { name: 'View and zoom' }));
      const pop = screen.getByRole('group', { name: 'View and zoom' });
      const inside = pop.querySelector('button');
      expect(inside).toBeTruthy();
      pressEveryEditingShortcut(() => inside);
      expectDesignUntouched(before);
      key('Escape', {}, document.body);
      expect(screen.queryByRole('group', { name: 'View and zoom' })).toBeNull();
      expect(selected()).toEqual(['zone-1']);
    });
  });

  describe('any other open overlay (generic rule, not per dialog)', () => {
    it.each([
      ['an open <dialog>', () => { const d = document.createElement('dialog'); d.setAttribute('open', ''); return d; }],
      ['an aria-modal element', () => { const d = document.createElement('div'); d.setAttribute('aria-modal', 'true'); return d; }],
      ['a floating role=dialog popover', () => { const d = document.createElement('div'); d.setAttribute('role', 'dialog'); return d; }],
      ['an open role=listbox dropdown', () => { const d = document.createElement('div'); d.setAttribute('role', 'listbox'); return d; }],
    ])('%s blocks Delete everywhere, and Escape does not deselect', (_label, make) => {
      mountWithOriginalSelected();
      const before = zonesJson();
      const overlay = make();
      overlay.appendChild(document.createElement('button'));
      document.body.appendChild(overlay);
      pressEveryEditingShortcut(() => document.body);
      pressEveryEditingShortcut(() => overlay.querySelector('button'));
      expectDesignUntouched(before);
      key('Escape', {}, document.body);
      expect(selected()).toEqual(['zone-1']);
      overlay.remove();
      key('Delete', {}, document.body);
      expect(ids()).toEqual(['zone-2']);
    });

    it('a dialog-like element INSIDE the design (a widget preview) does not lock editing', () => {
      mountWithOriginalSelected();
      const frame = document.querySelector('[data-builder-canvas-frame]')!;
      const widgetDialog = document.createElement('div');
      widgetDialog.setAttribute('role', 'dialog');
      frame.appendChild(widgetDialog);
      key('Delete', {}, document.body);
      expect(ids()).toEqual(['zone-2']);
    });
  });
});

/**
 * Defect found in review (2026-12-15): Ctrl/Cmd+S pressed while typing in an
 * editing tool floating over the design did nothing. The rule since: only
 * Preview and a MODAL overlay hold the save keys (`overlayLocksSave`); a
 * non-modal one — Version history, a popover, the right-click menu — does
 * not, and a save key there saves. Both halves are pinned here with the real
 * overlays, so neither can drift back without a red test.
 */
describe('BuilderShell — the save keys behind an overlay', () => {
  beforeEach(() => {
    useBuilderStore.setState({ previewMode: false, selectedIds: [], past: [], future: [] });
    mockSaveDocument.mockClear();
  });

  function makeUnsaved() {
    act(() => {
      useBuilderStore.getState().updateZone('zone-2', { x: 61 }, true);
      useBuilderStore.getState().endTransaction();
    });
    expect(useBuilderStore.getState().isDirty).toBe(true);
  }

  async function settle() {
    await act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); });
  }

  it('the Keyboard shortcuts dialog (modal) holds Ctrl+S and Cmd+Shift+S: nothing is sent, the work stays unsaved', async () => {
    mountWithOriginalSelected();
    makeUnsaved();
    key('/', { ctrlKey: true }, document.body);
    const dialog = screen.getByRole('dialog', { name: 'Keyboard shortcuts' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    key('s', { ctrlKey: true }, document.body);
    key('s', { metaKey: true }, screen.getByRole('button', { name: 'Close shortcuts' }));
    key('s', { metaKey: true, shiftKey: true }, document.body);
    await settle();
    expect(mockSaveDocument).not.toHaveBeenCalled();
    expect(useBuilderStore.getState().isDirty).toBe(true);
  });

  it('an app confirm (modal) holds Ctrl+S: nothing is sent', async () => {
    mountWithOriginalSelected();
    makeUnsaved();
    act(() => { void appConfirm({ title: 'Leave?', message: 'Unsaved changes.' }); });
    const dialog = await screen.findByRole('dialog', { name: 'Leave?' });
    key('s', { ctrlKey: true }, dialog.querySelector('button'));
    key('s', { ctrlKey: true }, document.body);
    await settle();
    expect(mockSaveDocument).not.toHaveBeenCalled();
    expect(useBuilderStore.getState().isDirty).toBe(true);
  });

  it('Version history (not modal) does not hold Ctrl+S: one save is sent and the work is saved', async () => {
    mountWithOriginalSelected();
    makeUnsaved();
    fireEvent.click(screen.getByTestId('open-history'));
    const panel = screen.getByRole('dialog', { name: 'Version history' });
    expect(panel.getAttribute('aria-modal')).toBeNull();
    key('s', { ctrlKey: true }, document.body);
    await settle();
    expect(mockSaveDocument).toHaveBeenCalledTimes(1);
    // The save body carries zones by name (ids are the server's to give).
    const body = mockSaveDocument.mock.calls[0][0] as { zones: Array<{ name: string; x: number }> };
    expect(body.zones.find((z) => z.name === 'Other')?.x).toBe(61);
  });
});

describe('Backspace and a browser that goes back a page on it', () => {
  it('is held everywhere but in a field', () => {
    mountWithOriginalSelected();
    act(() => { useBuilderStore.getState().select([]); });
    /** What the browser would do itself with the key pressed here. */
    const browserActs = (at: Element) => {
      let acts = false;
      act(() => { acts = fireEvent.keyDown(at, { key: 'Backspace' }); });
      return acts;
    };
    expect(browserActs(document.body)).toBe(false);
    key('/', { ctrlKey: true });
    expect(screen.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeTruthy();
    expect(browserActs(document.body)).toBe(false);
    const field = document.body.appendChild(document.createElement('input'));
    expect(browserActs(field)).toBe(true);
    field.remove();
  });
});
