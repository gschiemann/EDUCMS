/**
 * Floor map — pins sit on the IMAGE, not on the box around it.
 *
 * The map is drawn with object-fit: contain, so a map whose shape differs
 * from the zone is letterboxed. A pin saved at "50% across, 0% down" must
 * land on the top edge of the picture, not on the top of the letterbox
 * band. And the point a pin marks is the centre of its dot, not the centre
 * of the dot plus its label.
 */
import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { FloorMapTouchWidget, containRect } from '../FloorMapTouchWidget';

describe('containRect', () => {
  it('letterboxes a wide map in a tall box (bands above and below)', () => {
    expect(containRect(400, 400, 2000, 1000)).toEqual({ left: 0, top: 100, width: 400, height: 200 });
  });
  it('pillarboxes a tall map in a wide box (bands left and right)', () => {
    expect(containRect(800, 400, 1000, 1000)).toEqual({ left: 200, top: 0, width: 400, height: 400 });
  });
  it('an exact fit fills the box', () => {
    expect(containRect(1600, 900, 1920, 1080)).toEqual({ left: 0, top: 0, width: 1600, height: 900 });
  });
  it('unknown sizes fill the box (no image yet, or a broken one)', () => {
    expect(containRect(300, 200, 0, 0)).toEqual({ left: 0, top: 0, width: 300, height: 200 });
    expect(containRect(300, 200, NaN, 5)).toEqual({ left: 0, top: 0, width: 300, height: 200 });
  });
});

describe('FloorMapTouchWidget — computed pin layer', () => {
  const sizes = { w: 400, h: 400 };
  let ow: PropertyDescriptor | undefined;
  let oh: PropertyDescriptor | undefined;
  beforeAll(() => {
    ow = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth');
    oh = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get() { return (this as HTMLElement).dataset.testid === 'floor-map-area' ? sizes.w : 0; } });
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get() { return (this as HTMLElement).dataset.testid === 'floor-map-area' ? sizes.h : 0; } });
  });
  afterAll(() => {
    if (ow) Object.defineProperty(HTMLElement.prototype, 'offsetWidth', ow);
    if (oh) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', oh);
  });

  it('sizes the pin layer to the rendered picture once its natural size is known', () => {
    render(<FloorMapTouchWidget config={{ mapImageUrl: 'https://x/map.png', pins: [{ label: 'Gym', x: 50, y: 0 }] }} height={480} />);
    const img = screen.getByTestId('floor-map-image') as HTMLImageElement;
    Object.defineProperty(img, 'naturalWidth', { configurable: true, value: 2000 });
    Object.defineProperty(img, 'naturalHeight', { configurable: true, value: 1000 });
    act(() => { fireEvent.load(img); });
    const layer = screen.getByTestId('floor-map-pins');
    expect(layer.style.left).toBe('0px');
    expect(layer.style.top).toBe('100px');
    expect(layer.style.width).toBe('400px');
    expect(layer.style.height).toBe('200px');
    // The pin is placed in that layer: y 0% is the picture's top edge.
    const pin = screen.getByTestId('floor-map-pin');
    expect(layer.contains(pin)).toBe(true);
    expect(pin.style.left).toBe('50%');
    expect(pin.style.top).toBe('0%');
  });

  it('centres the dot on the point; the label hangs below without moving it', () => {
    render(<FloorMapTouchWidget config={{ mapImageUrl: 'https://x/map.png', pins: [{ label: 'Library', x: 30, y: 40, goToPage: 'lib' }] }} height={480} />);
    const pin = screen.getByTestId('floor-map-pin');
    expect(pin.style.transform).toBe('translate(-50%, -50%)');
    const label = screen.getByTestId('floor-map-pin-label');
    // Out of flow: the label adds nothing to the button's box, so the
    // button's centre is the dot's centre.
    expect(label.style.position).toBe('absolute');
    expect(label.style.top).toBe('100%');
    expect(pin.style.width).toBe(pin.style.height);
  });
});
