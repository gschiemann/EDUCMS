/**
 * Owner-reported bug (2026-12-13): on a 1080×1080 design the toolbar's
 * "Flip to portrait" did nothing visible but marked the design changed (the
 * save payload then said LANDSCAPE). On a square the control is disabled with
 * a reason, and the store action is a true no-op as defence.
 */
import { render, screen, fireEvent, act } from '@testing-library/react';
import { BuilderToolbar } from '../BuilderToolbar';
import { useBuilderStore } from '../useBuilderStore';

jest.mock('@/lib/api-client', () => ({
  ...jest.requireActual('@/lib/api-client'),
  apiFetch: jest.fn(() => new Promise(() => undefined)),
}));

function init(screenWidth: number, screenHeight: number) {
  useBuilderStore.getState().init({
    id: 't-sq', isSystem: false, zones: [],
    meta: { name: 'Sq', description: '', screenWidth, screenHeight, bgColor: '', bgGradient: '', bgImage: '' },
    isTouchEnabled: false, idleResetMs: 60000, scenes: [],
  });
}
const noop = () => undefined;
const toolbar = () => render(
  <BuilderToolbar onBack={noop} onSave={noop} onPreview={noop} saveStatus="idle" />,
);
const REASON = 'This canvas is square, so turning it would not change anything.';

describe('orientation flip on a square canvas', () => {
  it('the store action is a no-op: no swap, no dirty flag, no undo entry', () => {
    init(1080, 1080);
    act(() => { useBuilderStore.getState().flipCanvas(); });
    const s = useBuilderStore.getState();
    expect(s.meta.screenWidth).toBe(1080);
    expect(s.meta.screenHeight).toBe(1080);
    expect(s.isDirty).toBe(false);
    expect(s.past).toHaveLength(0);
  });

  it('the toolbar control is disabled with a reason, and pressing it changes nothing', () => {
    init(1080, 1080);
    toolbar();
    const btn = screen.getByRole('button', { name: REASON });
    expect(btn).toHaveAttribute('aria-disabled', 'true');
    expect(btn).toHaveAttribute('title', REASON);
    expect(screen.getByRole('tooltip')).toHaveTextContent(REASON);
    act(() => { fireEvent.click(btn); });
    expect(useBuilderStore.getState().isDirty).toBe(false);
    expect(useBuilderStore.getState().past).toHaveLength(0);
  });

  it('a non-square design still flips, as one undo step', () => {
    init(1920, 1080);
    toolbar();
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'Flip to portrait' })); });
    const s = useBuilderStore.getState();
    expect([s.meta.screenWidth, s.meta.screenHeight]).toEqual([1080, 1920]);
    expect(s.isDirty).toBe(true);
    expect(s.past).toHaveLength(1);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  // The label next to the size used to read "Landscape" for a square.
  it.each([
    [1080, 1080, 'square', 'Square'],
    [1920, 1080, 'landscape', 'Landscape'],
    [1080, 1920, 'portrait', 'Portrait'],
  ])('a %i×%i canvas is labelled as what it is', (w, h, kind, text) => {
    init(w, h);
    toolbar();
    const label = document.querySelector('[data-canvas-orientation]') as HTMLElement;
    expect(label.getAttribute('data-canvas-orientation')).toBe(kind);
    expect(label).toHaveTextContent(text);
  });

  it('after a flip the label and the flip control both follow', () => {
    init(1920, 1080);
    toolbar();
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'Flip to portrait' })); });
    expect(document.querySelector('[data-canvas-orientation]')).toHaveTextContent('Portrait');
    expect(screen.getByRole('button', { name: 'Flip to landscape' })).toBeInTheDocument();
  });
});
