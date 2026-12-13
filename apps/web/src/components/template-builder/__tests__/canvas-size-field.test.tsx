/**
 * Owner-reported bug (2026-12-13): focusing a canvas dimension and leaving it
 * without typing resized the design (15360×1080 → 10000×1080, 1920×128 →
 * 1920×200). The broad "never writes" rule is swept in
 * properties-focus-blur-sweep.test.tsx; this file pins the canvas fields'
 * own behaviour: the one shared range, typed values, refusals and Escape.
 */
import { render, screen, fireEvent, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PropertiesPanel } from '../PropertiesPanel';
import { useBuilderStore } from '../useBuilderStore';
import { CANVAS_SIZE_MAX, CANVAS_SIZE_MIN } from '@/lib/canvas-size';

jest.mock('@/lib/api-client', () => ({
  ...jest.requireActual('@/lib/api-client'),
  apiFetch: jest.fn(() => new Promise(() => undefined)),
}));

beforeAll(() => {
  const g = globalThis as unknown as Record<string, unknown>;
  g.ResizeObserver = g.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };
});

function mount(screenWidth: number, screenHeight: number) {
  useBuilderStore.getState().init({
    id: 't-canvas', isSystem: false, zones: [],
    meta: { name: 'Wide', description: '', screenWidth, screenHeight, bgColor: '', bgGradient: '', bgImage: '' },
    isTouchEnabled: false, idleResetMs: 60000, scenes: [],
  });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><PropertiesPanel /></QueryClientProvider>);
}
const width = () => screen.getByLabelText('Width (px)') as HTMLInputElement;
const height = () => screen.getByLabelText('Height (px)') as HTMLInputElement;
const st = () => useBuilderStore.getState();

function look(el: HTMLInputElement, key?: 'Enter' | 'Escape' | 'Tab') {
  act(() => {
    el.focus();
    fireEvent.focus(el);
    if (key) fireEvent.keyDown(el, { key });
    fireEvent.blur(el);
  });
}
function type(el: HTMLInputElement, value: string, key: 'Enter' | 'Tab' = 'Enter') {
  act(() => {
    el.focus();
    fireEvent.focus(el);
    fireEvent.change(el, { target: { value } });
    if (key === 'Enter') fireEvent.keyDown(el, { key: 'Enter' });
    fireEvent.blur(el);
  });
}

describe('canvas size fields', () => {
  it('the editor offers exactly the range create allows: 100–15360', () => {
    mount(1920, 1080);
    expect(CANVAS_SIZE_MIN).toBe(100);
    expect(CANVAS_SIZE_MAX).toBe(15360);
    expect(width().min).toBe('100');
    expect(width().max).toBe('15360');
    expect(height().min).toBe('100');
    expect(height().max).toBe('15360');
  });

  it.each([
    ['15360×1080 width', 15360, 1080, 'width'],
    ['1920×128 height', 1920, 128, 'height'],
  ] as const)('%s keeps its size through focus + Tab, Enter and Escape; Save and Undo untouched', (_n, w, h, which) => {
    mount(w, h);
    const field = which === 'width' ? width : height;
    for (const key of ['Tab', 'Enter', 'Escape'] as const) {
      look(field(), key);
      expect(st().meta.screenWidth).toBe(w);
      expect(st().meta.screenHeight).toBe(h);
      expect(st().isDirty).toBe(false);
      expect(st().past).toHaveLength(0);
    }
    expect(field().value).toBe(String(which === 'width' ? w : h));
  });

  it('typing a valid new size still works, as one undo step', () => {
    mount(15360, 1080);
    type(width(), '7680');
    expect(st().meta.screenWidth).toBe(7680);
    expect(st().isDirty).toBe(true);
    expect(st().past).toHaveLength(1);
    act(() => { st().undo(); });
    expect(st().meta.screenWidth).toBe(15360);
  });

  it('a typed size outside the range is refused with a message; the old value stays', () => {
    mount(1920, 128);
    type(height(), '20000');
    expect(st().meta.screenHeight).toBe(128);
    expect(st().isDirty).toBe(false);
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Enter a size from 100 to 15360 pixels. The canvas is still 128 px.');
    expect(height().value).toBe('128');
    expect(height()).toHaveAttribute('aria-invalid', 'true');
    // Typing again clears the refusal; a valid value lands.
    type(height(), '1080', 'Tab');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(st().meta.screenHeight).toBe(1080);
  });

  it('Escape discards what was typed', () => {
    mount(1920, 1080);
    act(() => {
      width().focus();
      fireEvent.change(width(), { target: { value: '3840' } });
      fireEvent.keyDown(width(), { key: 'Escape' });
      fireEvent.blur(width());
    });
    expect(st().meta.screenWidth).toBe(1920);
    expect(st().isDirty).toBe(false);
    expect(width().value).toBe('1920');
  });

  it('typing back the value already shown is not an edit', () => {
    mount(1920, 1080);
    type(width(), '1920');
    expect(st().isDirty).toBe(false);
    expect(st().past).toHaveLength(0);
  });
});
