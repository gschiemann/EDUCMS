import { render, act, fireEvent, screen } from '@testing-library/react';
import { BuilderShell } from '../BuilderShell';
import { useBuilderStore } from '../useBuilderStore';
import type { Template } from '../types';

// ---- next/navigation ----
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
  useParams: () => ({ schoolId: 'school-1' }),
}));

// ---- data hooks: every write the shell can send is a spy, so a test can
// assert that a key press sent nothing ----
const mockWrites = {
  updateTemplate: jest.fn(async () => ({})),
  updateZones: jest.fn(async () => ({})),
  saveDocument: jest.fn(async () => ({ id: 'tpl-1', updatedAt: '2026-07-03T00:00:01.000Z' })),
  createTemplate: jest.fn(async () => ({ id: 'tpl-copy' })),
  deleteTemplate: jest.fn(async () => ({})),
  restoreVersion: jest.fn(async () => ({})),
};
jest.mock('@/hooks/use-api', () => ({
  useTemplateUsageSummary: () => ({ data: undefined }),
  useUpdateTemplate: () => ({ mutateAsync: (...a: unknown[]) => (mockWrites.updateTemplate as any)(...a) }),
  useUpdateTemplateZones: () => ({ mutateAsync: (...a: unknown[]) => (mockWrites.updateZones as any)(...a) }),
  useSaveTemplateDocument: () => ({ mutateAsync: (...a: unknown[]) => (mockWrites.saveDocument as any)(...a) }),
  useCreateTemplate: () => ({ mutateAsync: (...a: unknown[]) => (mockWrites.createTemplate as any)(...a) }),
  useDeleteTemplate: () => ({ mutateAsync: (...a: unknown[]) => (mockWrites.deleteTemplate as any)(...a) }),
  useTemplateVersions: () => ({ data: undefined, isLoading: false }),
  useRestoreTemplateVersion: () => ({ mutateAsync: (...a: unknown[]) => (mockWrites.restoreVersion as any)(...a) }),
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
// The Preview stub keeps its close affordance, wired to the shell's onClose.
jest.mock('../TemplatePreviewModal', () => ({
  TemplatePreviewModal: ({ open, onClose }: { open: boolean; onClose: () => void }) => (open
    ? <button type="button" data-testid="close-preview" onClick={onClose}>Close preview</button>
    : null),
}));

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

/*
 * Every shortcut the builder knows, while Preview is showing or a blocking
 * overlay owns the keyboard: nothing changes in the design and nothing is
 * sent — Ctrl/Cmd+S and Ctrl/Cmd+Shift+S included (no save, no copy, no
 * "Save as copy" name dialog), and the browser's own "save page" never opens.
 * The table is the code's own list (BUILDER_SHORTCUTS, which the Keyboard
 * shortcuts dialog renders); a key the handler reads that the list does not
 * carry fails the last test here, so a new shortcut must be listed — and is
 * then walked by this table.
 */
import * as fs from 'fs';
import * as path from 'path';
import { BUILDER_SHORTCUTS, type ShortcutPress } from '../builder-shortcuts';
import { apiFetch } from '@/lib/api-client';
import { appConfirm, appPrompt } from '@/components/ui/app-dialog';

const KEYED = BUILDER_SHORTCUTS.flatMap((sc) => sc.presses.map((p) => ({ shortcut: sc, press: p })));
const pressName = (p: ShortcutPress) =>
  [p.ctrlKey && 'Ctrl', p.metaKey && 'Cmd', p.shiftKey && 'Shift', p.altKey && 'Alt', p.key].filter(Boolean).join('+');

function sentNothing() {
  for (const [name, fn] of Object.entries(mockWrites)) {
    if ((fn as jest.Mock).mock.calls.length) throw new Error(`${name} was sent`);
  }
  expect(apiFetch).not.toHaveBeenCalled();
  expect(appPrompt).not.toHaveBeenCalled();
  expect(appConfirm).not.toHaveBeenCalled();
}

/** An edited, selected text zone on the clipboard, with Undo history: every shortcut has something to act on. */
function mountEditedDesign(template: Template = makeTemplate()) {
  render(<BuilderShell template={template} onBack={noop} onSaved={noop} />);
  act(() => {
    const st = useBuilderStore.getState();
    st.select(['zone-1']);
    st.updateZone('zone-1', { x: 13 }, true);
    st.endTransaction();
  });
  key('c', { ctrlKey: true });
  act(() => { useBuilderStore.getState().select(['zone-1']); });
  for (const fn of Object.values(mockWrites)) (fn as jest.Mock).mockClear();
  (apiFetch as jest.Mock).mockClear();
  (appPrompt as jest.Mock).mockClear();
  (appConfirm as jest.Mock).mockClear();
}

const designSnapshot = () => {
  const s = useBuilderStore.getState();
  return JSON.stringify({ zones: s.zones, meta: s.meta, isDirty: s.isDirty, editRev: s.editRev, past: s.past.length, future: s.future.length });
};

function pressAndCheck(press: ShortcutPress) {
  const before = designSnapshot();
  const shortcutsDialogs = document.querySelectorAll('[data-builder-overlay-id="shortcuts"]').length;
  let defaultPrevented = false;
  act(() => {
    const ev = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...press });
    window.dispatchEvent(ev);
    defaultPrevented = ev.defaultPrevented;
  });
  expect(designSnapshot()).toBe(before);
  expect(document.querySelectorAll('[data-builder-overlay-id="shortcuts"]')).toHaveLength(shortcutsDialogs);
  sentNothing();
  return defaultPrevented;
}

async function flush() {
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

describe('every builder shortcut, while Preview shows or an overlay owns the keyboard', () => {
  beforeEach(() => {
    useBuilderStore.setState({ previewMode: false, selectedIds: [], past: [], future: [] });
    jest.clearAllMocks();
  });

  it('the table covers every listed key press (the list is not empty)', () => {
    expect(KEYED.length).toBeGreaterThan(20);
    expect(KEYED.some(({ press }) => press.key.toLowerCase() === 's' && press.ctrlKey && !press.shiftKey)).toBe(true);
  });

  it.each(KEYED.map(({ shortcut, press }) => [shortcut.label, pressName(press), press] as const))(
    '%s (%s) in the fullscreen Preview does nothing and sends nothing',
    async (_label, _name, press) => {
      mountEditedDesign();
      fireEvent.click(screen.getByTestId('open-preview'));
      const prevented = pressAndCheck(press);
      await flush();
      sentNothing();
      if (press.key.toLowerCase() === 's') expect(prevented).toBe(true); // the browser's "save page" never opens
    },
  );

  it.each(KEYED.map(({ shortcut, press }) => [shortcut.label, pressName(press), press] as const))(
    '%s (%s) in the store\'s preview mode does nothing and sends nothing',
    async (_label, _name, press) => {
      mountEditedDesign();
      act(() => { useBuilderStore.setState({ previewMode: true }); });
      const prevented = pressAndCheck(press);
      await flush();
      sentNothing();
      if (press.key.toLowerCase() === 's') expect(prevented).toBe(true);
    },
  );

  it.each(KEYED.map(({ shortcut, press }) => [shortcut.label, pressName(press), press] as const))(
    '%s (%s) behind an open blocking dialog does nothing and sends nothing',
    async (_label, _name, press) => {
      mountEditedDesign();
      const dialog = document.createElement('div');
      dialog.setAttribute('role', 'dialog');
      dialog.setAttribute('aria-modal', 'true');
      document.body.appendChild(dialog);
      try {
        const prevented = pressAndCheck(press);
        await flush();
        sentNothing();
        if (press.key.toLowerCase() === 's') expect(prevented).toBe(true);
      } finally {
        dialog.remove();
      }
    },
  );

  it('a starter in Preview: Ctrl+S makes no copy and opens no name dialog', async () => {
    mountEditedDesign(makeTemplate({ isSystem: true }));
    fireEvent.click(screen.getByTestId('open-preview'));
    pressAndCheck({ key: 's', ctrlKey: true });
    pressAndCheck({ key: 'S', ctrlKey: true, shiftKey: true });
    await flush();
    sentNothing();
  });

  it('after Preview closes the design is still unsaved and Ctrl+S saves it', async () => {
    mountEditedDesign();
    fireEvent.click(screen.getByTestId('open-preview'));
    pressAndCheck({ key: 's', ctrlKey: true });
    fireEvent.click(screen.getByTestId('close-preview'));
    expect(useBuilderStore.getState().isDirty).toBe(true);
    key('s', { ctrlKey: true });
    await flush();
    expect(mockWrites.saveDocument).toHaveBeenCalledTimes(1);
    const body = (mockWrites.saveDocument.mock.calls[0] as unknown[])[0] as { zones: Array<{ x: number }> };
    expect(body.zones[0].x).toBe(13);
  });

  it('every key the shell\'s key handler reads is in BUILDER_SHORTCUTS', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'BuilderShell.tsx'), 'utf8');
    const start = src.indexOf('const handler = (e: KeyboardEvent) => {');
    const end = src.indexOf("window.addEventListener('keydown', handler);", start);
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    const body = src.slice(start, end);
    const read = new Set<string>();
    for (const m of body.matchAll(/e\.key(?:\.toLowerCase\(\))?\s*===\s*'([^']+)'/g)) read.add(m[1].toLowerCase());
    for (const m of body.matchAll(/\[([^\]]+)\]\.includes\(e\.key\)/g)) {
      for (const lit of m[1].matchAll(/'([^']+)'/g)) read.add(lit[1].toLowerCase());
    }
    if (body.includes('textFormatShortcut(e)')) {
      const fmt = fs.readFileSync(path.join(__dirname, '..', 'text-format-shortcuts.ts'), 'utf8');
      for (const m of fmt.matchAll(/k === '([a-z])'/g)) read.add(m[1]);
    }
    if (body.includes('isSaveShortcut(e)')) read.add('s');
    expect(read.size).toBeGreaterThan(10);
    const listed = new Set(KEYED.map(({ press }) => press.key.toLowerCase()));
    const unlisted = [...read].filter((k) => !listed.has(k));
    expect(unlisted).toEqual([]);
  });
});
