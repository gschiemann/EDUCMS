/**
 * 2026-12-12 — four owner-reported template-builder bugs about text.
 *
 * B03  Ctrl/Cmd+S with the caret still in a canvas text field sent no save and
 *      kept the old text (inline-text-edit.ts swallowed the chord).
 * B04  A Text widget the operator emptied came back as "Your text here" in the
 *      editor, in Preview and on screens.
 * B09  The bottom-bar alignment button wrote textAlign/align, the Properties
 *      select wrote alignment, and the canvas drew textAlign — they disagreed.
 * B10  Ctrl/Cmd+B / I / U and Ctrl/Cmd+Shift+X were advertised but did nothing
 *      for a text widget selected from Layers.
 */
import { render, act, fireEvent, screen } from '@testing-library/react';
import { BuilderShell } from '../BuilderShell';
import { useBuilderStore } from '../useBuilderStore';
import { beginInlineTextEdit } from '@/lib/inline-text-edit';
import { TextWidget } from '@/components/widgets/WidgetRenderer';
import { textWidgetAlignment, textWidgetAlignmentPatch } from '@/components/widgets/text-alignment';
import { buildTextStyleRules } from '@/components/widgets/text-style-contract';
import { textFormatShortcut, nextToggleValue, supportsTextFormatShortcut } from '../text-format-shortcuts';
import type { Template } from '../types';

const metaMutate = jest.fn();
const zonesMutate = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn(), replace: jest.fn() }), useParams: () => ({ schoolId: 's1' }), usePathname: () => '/s1/templates/builder/tpl-1', useSearchParams: () => new URLSearchParams() }));
jest.mock('@/hooks/use-api', () => ({
  useTemplateUsageSummary: () => ({ data: undefined }),
  useUpdateTemplate: () => ({ mutateAsync: (...a: unknown[]) => metaMutate(...a) }),
  useUpdateTemplateZones: () => ({ mutateAsync: (...a: unknown[]) => zonesMutate(...a) }),
  // 2026-12-12 — Save is one request (PUT /templates/:id/document) and it carries
  // the layout, so it answers through the same mock as the layout write.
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
function makeTemplate(zones: Array<Partial<Z>>): Template {
  return {
    id: 'tpl-1', name: 'Gate sign', description: '', screenWidth: 1920, screenHeight: 1080, bgColor: '', bgGradient: '', bgImage: '', isSystem: false,
    zones: zones as unknown as Template['zones'], scenes: [], updatedAt: '2026-12-12T00:00:00.000Z',
  };
}
const textZone = (cfg: Record<string, unknown>, over: Partial<Z> = {}): Partial<Z> => ({
  id: 'zone-1', name: 'Label', widgetType: 'TEXT', x: 0, y: 0, width: 50, height: 20, zIndex: 0, sortOrder: 0, defaultConfig: cfg, ...over,
});
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
const cfgOf = (id = 'zone-1') => (useBuilderStore.getState().zones.find((z) => z.id === id)?.defaultConfig || {}) as Record<string, unknown>;

beforeEach(() => {
  metaMutate.mockReset(); zonesMutate.mockReset();
  metaMutate.mockResolvedValue({ id: 'tpl-1', updatedAt: '2026-12-12T00:00:01.000Z' });
  zonesMutate.mockResolvedValue({ updatedAt: '2026-12-12T00:00:01.500Z' });
  try { window.localStorage.clear(); } catch { /* jsdom */ }
});
afterEach(() => { document.body.replaceChildren(); });

// ─── B03 ───────────────────────────────────────────────────────────────────
describe('B03 — Ctrl/Cmd+S while typing on the canvas', () => {
  /** What BuilderZone does on a click of a [data-field] text: start the shared
   *  inline editor and route its commit through the store like BuilderCanvas. */
  function startTyping() {
    const node = document.createElement('p'); node.textContent = 'Gates open at six';
    document.body.append(node);
    beginInlineTextEdit(node, (v) => {
      const z = useBuilderStore.getState().zones.find((zz) => zz.id === 'zone-1')!;
      useBuilderStore.getState().updateZone('zone-1', { defaultConfig: { ...(z.defaultConfig || {}), content: v } }, true);
    });
    return node;
  }

  it('commits the typed text and sends exactly one save that carries it', async () => {
    render(<BuilderShell template={makeTemplate([textZone({ content: 'Gates open at six' })])} onBack={() => {}} onSaved={() => {}} />);
    expect(useBuilderStore.getState().isDirty).toBe(false);
    const node = startTyping();
    node.textContent = 'Gates open at seven';
    act(() => { fireEvent.keyDown(node, { key: 's', ctrlKey: true }); });
    await flush();
    expect(zonesMutate).toHaveBeenCalledTimes(1);
    const sent = (zonesMutate.mock.calls[0][0] as { zones: Array<{ defaultConfig: Record<string, unknown> }> }).zones;
    expect(sent[0].defaultConfig.content).toBe('Gates open at seven');
    expect(useBuilderStore.getState().isDirty).toBe(false);
    // Undo still has the edit as one step.
    act(() => { useBuilderStore.getState().undo(); });
    expect(cfgOf().content).toBe('Gates open at six');
  });

  it('during IME composition the save waits for compositionend, then saves the composed text once', async () => {
    render(<BuilderShell template={makeTemplate([textZone({ content: 'Gates open at six' })])} onBack={() => {}} onSaved={() => {}} />);
    const node = startTyping();
    node.textContent = '七時';
    act(() => { fireEvent.keyDown(node, { key: 's', ctrlKey: true, isComposing: true }); });
    await flush();
    expect(zonesMutate).not.toHaveBeenCalled();
    node.textContent = '七時に開門';
    act(() => { node.dispatchEvent(new Event('compositionend')); });
    await flush();
    expect(zonesMutate).toHaveBeenCalledTimes(1);
    expect((zonesMutate.mock.calls[0][0] as { zones: Array<{ defaultConfig: Record<string, unknown> }> }).zones[0].defaultConfig.content).toBe('七時に開門');
  });
});

// ─── B04 ───────────────────────────────────────────────────────────────────
describe('B04 — an explicitly blank Text widget stays blank', () => {
  it('Preview / screens (no onConfigChange) draw nothing for content ""', () => {
    const { container } = render(<TextWidget config={{ content: '' }} />);
    expect(container.textContent).toBe('');
    expect(container.querySelector('style')).toBeNull();
    expect(container.querySelector('[data-field="content"]')!.className).toBe('');
  });

  it('the editor shows a faint hint that is chrome, not content', () => {
    const { container } = render(<TextWidget config={{ content: '' }} onConfigChange={() => {}} />);
    const p = container.querySelector('[data-field="content"]')!;
    expect(p.textContent).toBe('');                       // inline editing starts from ''
    expect(p.className).toBe('vos-blank-text-hint');
    const css = container.querySelector('style')!.textContent || '';
    expect(css).toContain(':empty::before');
    expect(css).toContain('Empty text');
    expect(container.textContent).not.toContain('Your text here');
  });

  it('never-set content keeps the old sample wording, and real text is unchanged', () => {
    expect(render(<TextWidget config={{}} />).container.textContent).toBe('Your text here');
    expect(render(<TextWidget config={{ content: 'Click to edit text' }} />).container.textContent).toBe('Click to edit text');
    const withText = render(<TextWidget config={{ content: 'Hello' }} onConfigChange={() => {}} />).container;
    expect(withText.querySelector('style')).toBeNull();
  });
});

// ─── B09 ───────────────────────────────────────────────────────────────────
describe('B09 — one effective alignment', () => {
  it('reads older templates whichever key they used, textAlign first (what screens draw)', () => {
    expect(textWidgetAlignment({})).toBe('center');
    expect(textWidgetAlignment({ alignment: 'left' })).toBe('left');
    expect(textWidgetAlignment({ textAlign: 'right', align: 'right' })).toBe('right');
    expect(textWidgetAlignment({ align: 'right' })).toBe('right');
    // The reported payload: Properties said Left, every surface drew Right.
    const reported = { alignment: 'left', textAlign: 'right', align: 'right' };
    expect(textWidgetAlignment(reported)).toBe('right');
    expect(buildTextStyleRules(reported).join(';')).toContain('text-align: right');
  });

  it('a write sets every alias, so the widget and the zone style contract agree', () => {
    const reported: Record<string, unknown> = { alignment: 'left', textAlign: 'right', align: 'right' };
    const cfg = { ...reported, ...textWidgetAlignmentPatch('left') };
    expect(cfg).toMatchObject({ alignment: 'left', textAlign: 'left', align: 'left' });
    expect(buildTextStyleRules(cfg).join(';')).toContain('text-align: left');
    const { container } = render(<TextWidget config={cfg} />);
    expect((container.querySelector('[data-field="content"]') as HTMLElement).style.textAlign).toBe('left');
  });

  it('the bottom-bar button reads the effective value and writes all aliases', () => {
    render(<BuilderShell template={makeTemplate([textZone({ content: 'Hi', alignment: 'left', textAlign: 'right', align: 'right' })])} onBack={() => {}} onSaved={() => {}} />);
    act(() => { useBuilderStore.getState().select(['zone-1']); });
    const btn = screen.getByRole('button', { name: /^Align: right/ });
    act(() => { fireEvent.click(btn); });               // right → left
    expect(cfgOf()).toMatchObject({ alignment: 'left', textAlign: 'left', align: 'left' });
    act(() => { fireEvent.click(screen.getByRole('button', { name: /^Align: left/ })); });
    expect(cfgOf()).toMatchObject({ alignment: 'center', textAlign: 'center', align: 'center' });
  });

  it('a Text widget with no alignment key shows Center on the button (what it draws), not Left', () => {
    render(<BuilderShell template={makeTemplate([textZone({ content: 'Hi' })])} onBack={() => {}} onSaved={() => {}} />);
    act(() => { useBuilderStore.getState().select(['zone-1']); });
    expect(screen.getByRole('button', { name: /^Align: center/ })).toBeTruthy();
  });
});

// ─── B10 ───────────────────────────────────────────────────────────────────
describe('B10 — Ctrl/Cmd+B / I / U / Shift+X on a selected text widget', () => {
  it('maps exactly the four advertised chords', () => {
    const k = (key: string, o: Partial<KeyboardEvent> = {}) => textFormatShortcut({ key, code: '', ctrlKey: true, metaKey: false, shiftKey: false, altKey: false, ...o });
    expect(k('b')).toBe('bold'); expect(k('i')).toBe('italic'); expect(k('u')).toBe('underline');
    expect(k('X', { shiftKey: true })).toBe('strikethrough');
    expect(k('b', { ctrlKey: false, metaKey: true })).toBe('bold');
    expect(k('x')).toBeNull(); expect(k('b', { ctrlKey: false })).toBeNull(); expect(k('b', { altKey: true })).toBeNull();
    expect(supportsTextFormatShortcut('TEXT')).toBe(true); expect(supportsTextFormatShortcut('IMAGE')).toBe(false);
    expect(nextToggleValue([{ bold: true }, {}], 'bold')).toBe(true);
    expect(nextToggleValue([{ bold: true }, { bold: true }], 'bold')).toBe(false);
  });

  it('each shortcut toggles like its button, marks dirty, one undo step each, and reaches the save', async () => {
    render(<BuilderShell template={makeTemplate([textZone({ content: 'Hi' })])} onBack={() => {}} onSaved={() => {}} />);
    act(() => { useBuilderStore.getState().select(['zone-1']); });   // as a Layers click does: no caret
    const past0 = useBuilderStore.getState().past.length;
    act(() => { fireEvent.keyDown(window, { key: 'b', ctrlKey: true }); });
    expect(cfgOf().bold).toBe(true);
    expect(useBuilderStore.getState().isDirty).toBe(true);
    expect(useBuilderStore.getState().past.length).toBe(past0 + 1);
    // Same weight the Bold button produces (800).
    const p = render(<TextWidget config={cfgOf()} />).container.querySelector('[data-field="content"]') as HTMLElement;
    expect(p.style.fontWeight).toBe('800');
    act(() => { fireEvent.keyDown(window, { key: 'i', metaKey: true }); });
    act(() => { fireEvent.keyDown(window, { key: 'u', ctrlKey: true }); });
    act(() => { fireEvent.keyDown(window, { key: 'X', ctrlKey: true, shiftKey: true }); });
    expect(cfgOf()).toMatchObject({ bold: true, italic: true, underline: true, strikethrough: true });
    expect(useBuilderStore.getState().past.length).toBe(past0 + 4);
    act(() => { fireEvent.keyDown(window, { key: 'b', ctrlKey: true }); });   // toggles back off
    expect(cfgOf().bold).toBe(false);
    act(() => { useBuilderStore.getState().undo(); });
    expect(cfgOf().bold).toBe(true);
    act(() => { fireEvent.keyDown(window, { key: 's', ctrlKey: true }); });
    await flush();
    expect(zonesMutate).toHaveBeenCalledTimes(1);
    expect((zonesMutate.mock.calls[0][0] as { zones: Array<{ defaultConfig: Record<string, unknown> }> }).zones[0].defaultConfig)
      .toMatchObject({ bold: true, italic: true, underline: true, strikethrough: true });
  });

  it('applies to every selected text widget and leaves other widgets alone', () => {
    render(<BuilderShell template={makeTemplate([
      textZone({ content: 'A', bold: true }),
      textZone({ content: 'B' }, { id: 'zone-2', y: 30 }),
      { id: 'img', name: 'Photo', widgetType: 'IMAGE', x: 60, y: 0, width: 30, height: 30, zIndex: 1, sortOrder: 2, defaultConfig: {} },
    ])} onBack={() => {}} onSaved={() => {}} />);
    act(() => { useBuilderStore.getState().select(['zone-1', 'zone-2', 'img']); });
    const past0 = useBuilderStore.getState().past.length;
    act(() => { fireEvent.keyDown(window, { key: 'b', ctrlKey: true }); });
    expect(cfgOf('zone-1').bold).toBe(true);
    expect(cfgOf('zone-2').bold).toBe(true);
    expect(cfgOf('img').bold).toBeUndefined();
    expect(useBuilderStore.getState().past.length).toBe(past0 + 1);
  });

  it('does nothing in Preview, while typing in a field, or with no text widget selected', () => {
    render(<BuilderShell template={makeTemplate([
      textZone({ content: 'Hi' }),
      { id: 'img', name: 'Photo', widgetType: 'IMAGE', x: 60, y: 0, width: 30, height: 30, zIndex: 1, sortOrder: 1, defaultConfig: {} },
    ])} onBack={() => {}} onSaved={() => {}} />);
    // Typing in a form field: the browser keeps the chord.
    act(() => { useBuilderStore.getState().select(['zone-1']); });
    const input = document.createElement('input'); document.body.append(input);
    const typed = new KeyboardEvent('keydown', { key: 'b', ctrlKey: true, bubbles: true, cancelable: true });
    act(() => { input.dispatchEvent(typed); });
    expect(cfgOf().bold).toBeUndefined();
    expect(typed.defaultPrevented).toBe(false);
    // Only an image selected: not ours, leave the browser default alone.
    act(() => { useBuilderStore.getState().select(['img']); });
    const onImage = new KeyboardEvent('keydown', { key: 'b', ctrlKey: true, bubbles: true, cancelable: true });
    act(() => { window.dispatchEvent(onImage); });
    expect(onImage.defaultPrevented).toBe(false);
    expect(useBuilderStore.getState().isDirty).toBe(false);
    // Preview: the design is locked (designEditingLocked).
    act(() => { useBuilderStore.getState().select(['zone-1']); useBuilderStore.setState({ previewMode: true }); });
    act(() => { fireEvent.keyDown(window, { key: 'b', ctrlKey: true }); });
    expect(cfgOf().bold).toBeUndefined();
    act(() => { useBuilderStore.setState({ previewMode: false }); });
  });
});
