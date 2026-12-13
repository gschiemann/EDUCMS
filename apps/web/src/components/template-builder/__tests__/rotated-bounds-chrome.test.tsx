/**
 * Owner-reported bug (2026-12-12): a rotated image could overlap neighbouring
 * text. The selection chrome of a rotated zone draws its rotated bounds — the
 * box it really covers on the glass — so the operator sees the footprint.
 */
import { render } from '@testing-library/react';
import { SelectionChrome } from '../SelectionChrome';
import { useBuilderStore } from '../useBuilderStore';
import type { Zone } from '../types';

const zone = (rot: number): Zone =>
  ({ id: 'img', name: 'img', widgetType: 'IMAGE', x: 40, y: 40, width: 20, height: 20, zIndex: 1, sortOrder: 0,
    defaultConfig: rot ? { _zoneRotation: rot } : {} }) as Zone;

describe('SelectionChrome — rotated bounds outline', () => {
  beforeEach(() => {
    useBuilderStore.setState((s) => ({ meta: { ...s.meta, screenWidth: 1920, screenHeight: 1080 } }));
  });

  it('a rotated zone shows its true (rotated) footprint, larger than the stored box', () => {
    const { container } = render(<SelectionChrome zone={zone(90)} onResizePointerDown={() => {}} />);
    const outline = container.querySelector('[data-rotated-bounds="img"]') as HTMLElement;
    expect(outline).not.toBeNull();
    // 20% × 20% of 1920×1080 rotated 90° → 11.25% × 35.56%, same centre.
    expect(parseFloat(outline.style.left)).toBeCloseTo(44.375);
    expect(parseFloat(outline.style.height)).toBeCloseTo(35.5556, 3);
    expect(outline.style.pointerEvents).toBe('none');
  });

  it('an unrotated zone draws no extra outline', () => {
    const { container } = render(<SelectionChrome zone={zone(0)} onResizePointerDown={() => {}} />);
    expect(container.querySelector('[data-rotated-bounds]')).toBeNull();
  });
});
