/**
 * Floor map (2026-12-11) — the pin logic: positions, what a tap does.
 */
import { floorMapImage, floorPinTap, normalizePins } from '../FloorMapTouchWidget';

describe('normalizePins', () => {
  it('clamps positions to the map, reads numbers typed as text, drops empty pins', () => {
    const pins = normalizePins([
      { label: 'Office', x: 10, y: '20' },
      { label: 'Gym', x: 140, y: -5 },
      { label: '', x: 1, y: 1 },
      { label: '', goToPage: 'p2', x: 'abc' },
      null,
    ]);
    expect(pins).toEqual([
      { label: 'Office', x: 10, y: 20, goToPage: '' },
      { label: 'Gym', x: 100, y: 0, goToPage: '' },
      { label: '', x: 50, y: 50, goToPage: 'p2' },
    ]);
  });
});

describe('floorPinTap', () => {
  const pins = normalizePins([{ label: 'Office', x: 1, y: 1 }, { label: 'Library', x: 2, y: 2, goToPage: 'lib' }]);
  it('a pin with a page opens it', () => {
    expect(floorPinTap(pins, 1, null)).toEqual({ kind: 'page', sceneId: 'lib' });
  });
  it('a pin without a page selects it; tapping it again clears', () => {
    expect(floorPinTap(pins, 0, null)).toEqual({ kind: 'select', index: 0 });
    expect(floorPinTap(pins, 0, 0)).toEqual({ kind: 'select', index: null });
  });
});

describe('floorMapImage', () => {
  it('reads the picked image, then the older field, else none', () => {
    expect(floorMapImage({ mapImageUrl: 'https://x/map.png' })).toBe('https://x/map.png');
    expect(floorMapImage({ mapAsset: 'https://x/old.png' })).toBe('https://x/old.png');
    expect(floorMapImage({})).toBe('');
  });
});
