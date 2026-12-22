/**
 * Text still being typed on the canvas is unsaved work (2026-12-13,
 * owner-reported).
 *
 * A canvas text field holds what the operator types in the DOM
 * (contenteditable) and writes it to the store only on blur / Enter. Until
 * then the editor did not count it: no unsaved indicator, no leave/reload
 * warning, no local draft, so a reload or a closed tab lost it silently.
 *
 * Now, from the first keystroke: the template is unsaved, the warning is
 * armed, the autosave draft carries the in-progress text and a reopen offers
 * it. Ctrl/Cmd+S or any save commits the text first, still as ONE undo step.
 * Escape cancels the edit and clears the unsaved state it caused when nothing
 * else is unsaved.
 *
 * Mounted: the real BuilderShell and the real BuilderCanvas / BuilderZone
 * (the widget body is a stub carrying one `[data-field]`, as a TEXT widget's).
 */
import { render, act, fireEvent } from '@testing-library/react';
import { BuilderShell } from '../BuilderShell';
import { useBuilderStore } from '../useBuilderStore';
import { hasUnsavedWork } from '@/lib/unsaved-work';
import { offerableDrafts } from '../draft-sessions';
import type { Template } from '../types';

const zonesMutate = jest.fn();
jest.mock('next/dynamic', () => () => function WidgetPreviewStub() {
  const cfg = ((jest.requireActual('../useBuilderStore') as typeof import('../useBuilderStore')).useBuilderStore.getState().zones[0]?.defaultConfig || {}) as Record<string, unknown>;
  return <div data-widget-content="stub"><p data-field="content">{String(cfg.content ?? '')}</p></div>;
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

const UPDATED_AT = '2026-12-13T00:00:00.000Z';
function makeTemplate(): Template {
  return {
    id: 'tpl-1', name: 'Gate sign', description: '', screenWidth: 1920, screenHeight: 1080, bgColor: '', bgGradient: '', bgImage: '', isSystem: false,
    zones: [{ id: 'zone-1', name: 'Label', widgetType: 'TEXT', x: 10, y: 10, width: 50, height: 20, zIndex: 0, sortOrder: 0, defaultConfig: { content: 'Gates open at six', color: '#123456', fontSize: 64 } }] as unknown as Template['zones'],
    scenes: [], updatedAt: UPDATED_AT,
  };
}

const st = () => useBuilderStore.getState();
const content = () => (st().zones[0].defaultConfig as Record<string, unknown>).content;
const flush = () => act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); });
/** Would a `beforeunload` now be stopped (the browser's leave/reload prompt)? */
function leaveWarns(): boolean {
  const e = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(e);
  return e.defaultPrevented;
}
/** Drafts a reopen of the template would offer (from another writing session). */
const offers = () => offerableDrafts('tpl-1', UPDATED_AT, { ownSessionId: 'someone-else' });
const offeredContent = () => offers().map((o) => ((o.draft.zones[0] as { defaultConfig: Record<string, unknown> }).defaultConfig.content));

beforeAll(() => {
  const w = window as unknown as { ResizeObserver?: unknown; PointerEvent?: unknown };
  w.ResizeObserver = w.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };
  w.PointerEvent = w.PointerEvent || MouseEvent;
});

let unmount: () => void;
function openAndStartTyping(text: string): HTMLElement {
  ({ unmount } = render(<BuilderShell template={makeTemplate()} onBack={() => {}} onSaved={() => {}} />));
  const field = document.querySelector('[data-zone-id="zone-1"] [data-field="content"]') as HTMLElement;
  expect(field).toBeTruthy();
  act(() => { fireEvent.doubleClick(field); });
  expect(field.isContentEditable || field.getAttribute('contenteditable') === 'true').toBe(true);
  // A keystroke: the DOM text changes and the browser fires `input`.
  act(() => { field.textContent = text; field.dispatchEvent(new Event('input', { bubbles: true })); });
  return field;
}

beforeEach(() => {
  jest.useFakeTimers();
  zonesMutate.mockReset();
  zonesMutate.mockResolvedValue({ updatedAt: '2026-12-13T00:00:01.500Z' });
  try { window.localStorage.clear(); } catch { /* jsdom */ }
});
afterEach(() => {
  try { unmount?.(); } catch { /* already gone */ }
  jest.useRealTimers();
});

describe('text being typed on the canvas is unsaved work', () => {
  it('the owner\'s steps: type into a canvas text and do not click away — unsaved, warned, drafted, offered on reopen', () => {
    const field = openAndStartTyping('Gates open at seven');
    expect(document.activeElement === field || field.getAttribute('contenteditable') === 'true').toBe(true);
    expect(content()).toBe('Gates open at six'); // not committed yet: the caret is still in the text

    expect(st().isDirty).toBe(true);        // the unsaved indicator (toolbar chip / Save button) reads this
    expect(leaveWarns()).toBe(true);        // reload / leave asks first
    expect(hasUnsavedWork()).toBe(true);    // and an automatic reload holds off

    act(() => { jest.advanceTimersByTime(3_500); }); // the autosave debounce
    expect(offeredContent()).toEqual(['Gates open at seven']);
    // The rest of the text's settings travel with it.
    expect((offers()[0].draft.zones[0] as { defaultConfig: Record<string, unknown> }).defaultConfig).toEqual({ content: 'Gates open at seven', color: '#123456', fontSize: 64 });
  });

  it('Ctrl+S while typing saves the typed text, as one undo step', async () => {
    const field = openAndStartTyping('Gates open at seven');
    act(() => { fireEvent.keyDown(field, { key: 's', ctrlKey: true }); });
    await flush();
    expect(zonesMutate).toHaveBeenCalledTimes(1);
    expect((zonesMutate.mock.calls[0][0] as { zones: Array<{ defaultConfig: Record<string, unknown> }> }).zones[0].defaultConfig.content).toBe('Gates open at seven');
    expect(st().past).toHaveLength(1);
    act(() => st().undo());
    expect(content()).toBe('Gates open at six');
  });

  it('a save started any other way (the toolbar, Put on screen) commits the text being typed first', async () => {
    openAndStartTyping('Gates open at seven');
    const { commitPendingFieldEdits } = jest.requireActual('../pending-field-commit') as typeof import('../pending-field-commit');
    act(() => { commitPendingFieldEdits(); });
    expect(content()).toBe('Gates open at seven');
    expect(st().past).toHaveLength(1);
  });

  it('Escape cancels the edit and clears the unsaved state it caused', () => {
    const field = openAndStartTyping('Gates open at seven');
    act(() => { jest.advanceTimersByTime(3_500); });
    act(() => { fireEvent.keyDown(field, { key: 'Escape' }); });
    expect(content()).toBe('Gates open at six');
    expect(field.textContent).toBe('Gates open at six');
    expect(st().isDirty).toBe(false);
    expect(leaveWarns()).toBe(false);
    expect(hasUnsavedWork()).toBe(false);
    expect(st().past).toHaveLength(0);
    expect(offers()).toHaveLength(0); // the draft of the cancelled text is gone
  });

  it('Escape keeps the template unsaved when it already had other unsaved edits', () => {
    ({ unmount } = render(<BuilderShell template={makeTemplate()} onBack={() => {}} onSaved={() => {}} />));
    act(() => { st().updateZone('zone-1', { x: 20 }, true); });
    const field = document.querySelector('[data-zone-id="zone-1"] [data-field="content"]') as HTMLElement;
    act(() => { fireEvent.doubleClick(field); });
    act(() => { field.textContent = 'Gates open at seven'; field.dispatchEvent(new Event('input', { bubbles: true })); });
    act(() => { fireEvent.keyDown(field, { key: 'Escape' }); });
    expect(st().isDirty).toBe(true);
    expect(st().zones[0].x).toBe(20);
    expect(leaveWarns()).toBe(true);
  });

  it('Enter commits as one undo step and the template stays unsaved until saved', () => {
    const field = openAndStartTyping('Gates open at seven');
    act(() => { fireEvent.keyDown(field, { key: 'Enter' }); });
    expect(content()).toBe('Gates open at seven');
    expect(st().past).toHaveLength(1);
    expect(st().isDirty).toBe(true);
    act(() => st().undo());
    expect(content()).toBe('Gates open at six');
  });

  it('opening a text for editing without typing changes nothing', () => {
    ({ unmount } = render(<BuilderShell template={makeTemplate()} onBack={() => {}} onSaved={() => {}} />));
    const field = document.querySelector('[data-zone-id="zone-1"] [data-field="content"]') as HTMLElement;
    act(() => { fireEvent.doubleClick(field); });
    expect(st().isDirty).toBe(false);
    expect(leaveWarns()).toBe(false);
  });
});
