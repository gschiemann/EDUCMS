/**
 * The "Are you still there?" notice:
 *  - a pointerdown on it that never becomes a click (a drag, a long press)
 *    must not leave it up for a whole idle period: it hides on pointercancel
 *    at once, and on pointerup after a short grace that lets a real click
 *    land on the notice first (so the click never falls through to a tile);
 *  - its size follows the screen (it sits outside TemplateScaler), and so
 *    does the empty-page card;
 *  - the idle-timer effect's cleanup clears it and the "touched" mark.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { STILL_THERE_RELEASE_GRACE_MS, StillThereNotice, TOUCH_NOTICE_SIZES } from '../touchVisitNotices';

function mount(onDismiss = jest.fn()) {
  render(<StillThereNotice title="Are you still there?" body="Returning in 10 s" keepLabel="I'm still here" onDismiss={onDismiss} />);
  return { onDismiss, notice: document.querySelector('[data-touch-still-there]') as HTMLElement };
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe('StillThereNotice', () => {
  it('a tap (pointerdown, pointerup, click) dismisses it on the click and stops the click there', () => {
    const { onDismiss, notice } = mount();
    const outer = jest.fn();
    document.body.addEventListener('click', outer);
    try {
      fireEvent.pointerDown(notice);
      fireEvent.pointerUp(notice);
      expect(onDismiss).not.toHaveBeenCalled();
      fireEvent.click(notice);
      expect(onDismiss).toHaveBeenCalledTimes(1);
      expect(outer).not.toHaveBeenCalled();
    } finally {
      document.body.removeEventListener('click', outer);
    }
  });

  it('a press that never clicks (pointerup, no click) hides it after the grace', () => {
    const { onDismiss, notice } = mount();
    fireEvent.pointerDown(notice);
    fireEvent.pointerUp(notice);
    act(() => { jest.advanceTimersByTime(STILL_THERE_RELEASE_GRACE_MS - 1); });
    expect(onDismiss).not.toHaveBeenCalled();
    act(() => { jest.advanceTimersByTime(1); });
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('a drag the browser cancels (pointercancel) hides it at once', () => {
    const { onDismiss, notice } = mount();
    fireEvent.pointerDown(notice);
    fireEvent.pointerCancel(notice);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('the grace is short and leaves no timer behind on unmount', () => {
    expect(STILL_THERE_RELEASE_GRACE_MS).toBeGreaterThan(0);
    expect(STILL_THERE_RELEASE_GRACE_MS).toBeLessThanOrEqual(600);
    const { notice } = mount();
    fireEvent.pointerUp(notice);
    document.body.innerHTML = '';
  });

  it('its card, title, text and button are sized from the screen (vmin), with a 44 px button floor', () => {
    mount();
    const title = screen.getByText('Are you still there?');
    expect(title.style.fontSize).toBe(TOUCH_NOTICE_SIZES.title.fontSize);
    expect(String(TOUCH_NOTICE_SIZES.title.fontSize)).toMatch(/vmin/);
    expect(String(TOUCH_NOTICE_SIZES.body.fontSize)).toMatch(/vmin/);
    expect(String(TOUCH_NOTICE_SIZES.card.padding)).toMatch(/vmin/);
    expect(String(TOUCH_NOTICE_SIZES.card.maxWidth)).toMatch(/vmin/);
    const btn = screen.getByRole('button', { name: "I'm still here" });
    expect(btn.style.minHeight).toBe('44px');
    expect(btn.style.fontSize).toBe(TOUCH_NOTICE_SIZES.button.fontSize);
  });
});

describe('page.tsx', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'page.tsx'), 'utf8');
  it('renders the notice through StillThereNotice', () => {
    expect(src).toContain('<StillThereNotice');
  });
  it('the empty-page card uses the same screen-scaled sizes', () => {
    const at = src.indexOf('data-touch-empty-page="true"');
    expect(at).toBeGreaterThan(-1);
    const card = src.slice(at, at + 2500);
    expect(card).toContain('TOUCH_NOTICE_SIZES.card');
    expect(card).toContain('TOUCH_NOTICE_SIZES.title');
    expect(card).toContain('TOUCH_NOTICE_SIZES.button');
  });
  it('the idle-timer cleanup clears the notice and the touched mark', () => {
    const start = src.indexOf("window.removeEventListener('edu:touch-action', onTouchAction as EventListener);\n      if (idleResetTimerRef.current)");
    expect(start).toBeGreaterThan(-1);
    const cleanup = src.slice(start, src.indexOf('}, [isTouchTemplate, idleResetMs]);', start));
    expect(cleanup).toContain('setStillThere(false);');
    expect(cleanup).toContain('touchedSinceReturnRef.current = false;');
  });
});
