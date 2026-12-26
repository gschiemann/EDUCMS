/**
 * Owner-reported bugs (2026-12-13) — a template's BACKGROUND must be one thing
 * on the editor canvas, in Preview and on the screen.
 *
 * Bug 1  Black text on white, then a PNG with transparent areas as the
 *        background image: the editor showed dark type on its light grey
 *        workspace, Preview was dark, the player showed black on black.
 *        Applying an image cleared the base colour; each surface then filled
 *        the transparency with its own idea of "nothing".
 * Bug 3  A background given as a CSS `url(...)` value: the canvas and the
 *        player painted it, Preview wrapped it a second time and showed none.
 *
 * Every surface paints from ONE pure helper (lib/template-background.ts); the
 * player half (and bug 2, the square-display slide) is in
 * src/app/player/__tests__/template-scaler-backdrop.test.tsx and in the
 * browser: tests/e2e/background-truth.spec.ts.
 */
import React from 'react';
import { act, fireEvent, render } from '@testing-library/react';
import { DndContext } from '@dnd-kit/core';

jest.mock('next/dynamic', () => () => function WidgetPreviewStub() {
  return <span data-widget="true">widget</span>;
});
jest.mock('next-intl', () => ({
  useTranslations: () => Object.assign((key: string) => key, { rich: (key: string) => key }),
}));
jest.mock('@/components/ui/app-dialog', () => ({ appAlert: jest.fn(), appConfirm: jest.fn(), appPrompt: jest.fn() }));
// Every data hook answers "nothing yet"; the panels under test read none of it.
jest.mock('@/hooks/use-api', () => new Proxy({ __esModule: true }, {
  get: (target: Record<string, unknown>, key: string) =>
    key in target ? target[key] : () => ({ data: undefined, isLoading: false, mutate: jest.fn(), mutateAsync: jest.fn() }),
}));
const uploadAssetDirect = jest.fn();
jest.mock('@/lib/direct-upload', () => {
  const actual = jest.requireActual('@/lib/direct-upload');
  return { ...actual, uploadAssetDirect: (...a: unknown[]) => uploadAssetDirect(...a) };
});

import { useBuilderStore } from '../useBuilderStore';
import { BuilderCanvas } from '../BuilderCanvas';
import { BackgroundPanel } from '../BackgroundPanel';
import { CanvasBackdropSection } from '../PropertiesPanel';
import { TemplatePreviewModal } from '../TemplatePreviewModal';

class RO { observe() {} unobserve() {} disconnect() {} }
(global as unknown as { ResizeObserver: typeof RO }).ResizeObserver = RO;
beforeAll(() => { const w = window as unknown as { PointerEvent?: typeof MouseEvent }; w.PointerEvent = w.PointerEvent || MouseEvent; });

const PNG = 'https://cdn.example.test/half-transparent.png';
const BLACK = 'rgb(0, 0, 0)';
const WHITE = 'rgb(255, 255, 255)';

function setMeta(meta: { bgColor?: string; bgImage?: string; bgGradient?: string }) {
  useBuilderStore.setState((s) => ({
    zones: [], selectedIds: [], past: [], future: [], activeTransaction: false, previewMode: false,
    meta: { ...s.meta, screenWidth: 1920, screenHeight: 1080, bgColor: '', bgImage: '', bgGradient: '', ...meta },
  }));
}

/** The element inside `root` (or root itself) that paints the background image `url`. */
function imagePainter(root: Element, url: string): HTMLElement | null {
  const all = [root, ...Array.from(root.querySelectorAll('*'))] as HTMLElement[];
  return all.find((el) => (el.style?.backgroundImage || '').includes(url)) ?? null;
}

/**
 * What shows through a transparent pixel of the image: the painter's own
 * background colour, else the first ancestor (up to and including `stop`)
 * that paints one. 'none' = the surface behind the template shows through.
 */
function colourUnder(el: HTMLElement, stop: Element): string {
  for (let cur: HTMLElement | null = el; cur; cur = cur.parentElement) {
    const c = cur.style?.backgroundColor;
    if (c && c !== 'transparent') return c;
    if (cur === stop) break;
  }
  return 'none';
}

function canvasPaint(): { painter: HTMLElement | null; under: string } {
  const { container } = render(<DndContext><BuilderCanvas /></DndContext>);
  const frame = container.querySelector('[data-builder-canvas-frame]') as HTMLElement;
  const canvas = container.querySelector('[data-template-canvas]') as HTMLElement;
  const painter = imagePainter(canvas, PNG);
  return { painter, under: painter ? colourUnder(painter, frame) : 'no painter' };
}

function previewPaint(meta: { bgColor?: string; bgImage?: string; bgGradient?: string }): { painter: HTMLElement | null; under: string } {
  render(<TemplatePreviewModal open onClose={() => {}} zones={[]} screenWidth={1920} screenHeight={1080} {...meta} />);
  const dialog = document.querySelector('[role="dialog"]') as HTMLElement;
  const painter = imagePainter(dialog, PNG);
  // Stop below the modal's own dark backdrop: that is Preview's chrome, not the template.
  const stage = dialog.querySelector('.shadow-2xl') as HTMLElement;
  return { painter, under: painter ? colourUnder(painter, stage) : 'no painter' };
}

beforeEach(() => { uploadAssetDirect.mockReset(); setMeta({}); });

describe('bug 1 — applying an image never clears a deliberate base colour', () => {
  async function upload(input: HTMLInputElement) {
    uploadAssetDirect.mockResolvedValue({ id: 'a1', fileUrl: PNG, mimeType: 'image/png' });
    const file = new File([new Uint8Array([137, 80, 78, 71])], 'half.png', { type: 'image/png' });
    await act(async () => { fireEvent.change(input, { target: { files: [file] } }); });
    await act(async () => { await Promise.resolve(); });
  }

  it('Background panel upload keeps the white base under the image', async () => {
    setMeta({ bgColor: '#ffffff' });
    const { container } = render(<BackgroundPanel />);
    await upload(container.querySelector('input[type="file"]') as HTMLInputElement);
    expect(uploadAssetDirect).toHaveBeenCalledTimes(1);
    const meta = useBuilderStore.getState().meta;
    expect(meta.bgImage).toBe(PNG);
    expect(meta.bgColor).toBe('#ffffff');
  });

  it('Properties backdrop upload keeps the white base under the image', async () => {
    const onChange = jest.fn();
    const { container } = render(<CanvasBackdropSection bgColor="#ffffff" bgGradient="" bgImage="" onChange={onChange} />);
    await upload(container.querySelector('input[type="file"]') as HTMLInputElement);
    expect(onChange).toHaveBeenCalledTimes(1);
    const patch = onChange.mock.calls[0][0];
    expect(patch.bgImage).toBe(PNG);
    // The colour is either left alone or written back unchanged — never cleared.
    expect(patch.bgColor === undefined || patch.bgColor === '#ffffff').toBe(true);
  });

  it('canvas: an image over a white base shows WHITE through its transparency', () => {
    setMeta({ bgColor: '#ffffff', bgImage: PNG });
    const { painter, under } = canvasPaint();
    expect(painter).not.toBeNull();
    expect(under).toBe(WHITE);
  });

  it('canvas: an image with NO base colour shows what the screen shows (black), not the light workspace', () => {
    setMeta({ bgImage: PNG });
    const { painter, under } = canvasPaint();
    expect(painter).not.toBeNull();
    expect(under).toBe(BLACK);
  });

  it('Preview: an image over a white base shows WHITE through its transparency', () => {
    const { painter, under } = previewPaint({ bgColor: '#ffffff', bgImage: PNG });
    expect(painter).not.toBeNull();
    expect(under).toBe(WHITE);
  });

  it('Preview: an image with NO base colour composites on black, like the screen', () => {
    const { painter, under } = previewPaint({ bgImage: PNG });
    expect(painter).not.toBeNull();
    expect(under).toBe(BLACK);
  });
});

describe('bug 3 — a background given as url(...) shows on every surface', () => {
  it('canvas paints a wrapped value once', () => {
    setMeta({ bgColor: '#ffffff', bgImage: `url(${PNG})` });
    const { painter } = canvasPaint();
    expect(painter).not.toBeNull();
    expect(painter!.style.backgroundImage).not.toMatch(/url\(\s*["']?url\(/);
  });

  it('Preview paints a wrapped value once (it used to wrap it again and show nothing)', () => {
    const { painter } = previewPaint({ bgColor: '#ffffff', bgImage: `url(${PNG})` });
    expect(painter).not.toBeNull();
    expect(painter!.style.backgroundImage).not.toMatch(/url\(\s*["']?url\(/);
  });

  it('Preview paints a raw URL (the control)', () => {
    const { painter } = previewPaint({ bgColor: '#ffffff', bgImage: PNG });
    expect(painter).not.toBeNull();
  });
});
