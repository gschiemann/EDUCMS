/**
 * Accessibility tray (2026-12-11) — larger text and high contrast apply to the
 * board on a real screen, never to the dashboard around the builder, and
 * switch off when the player announces the visitor is gone.
 */
import * as React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { RenderSurfaceProvider } from '../../render-surface';
import { AccessibilityTrayTouchWidget, offeredControls } from '../AccessibilityTrayTouchWidget';
import {
  HIGH_CONTRAST_ATTR, LARGE_TEXT_ATTR, getTouchBoardPrefs, resetTouchBoardPrefs, togglePref,
} from '../touch-board-prefs';
import { announceTouchBoardReset } from '@/lib/touch-board-reset';

const html = () => document.documentElement;

afterEach(() => {
  cleanup();
  act(() => resetTouchBoardPrefs());
});

describe('state logic', () => {
  it('togglePref flips one setting', () => {
    expect(togglePref({ largeText: false, highContrast: true }, 'largeText')).toEqual({ largeText: true, highContrast: true });
  });
  it('offers both by default, only the ones listed otherwise, nothing unknown', () => {
    expect(offeredControls(undefined)).toEqual(['largeText', 'highContrast']);
    expect(offeredControls({ controls: ['highContrast', 'readAloud'] })).toEqual(['highContrast']);
  });
});

describe('on a real screen', () => {
  it('a tap applies to the board, and the reset (idle return) puts it back', () => {
    render(<RenderSurfaceProvider surface="player"><AccessibilityTrayTouchWidget height={600} /></RenderSurfaceProvider>);
    fireEvent.click(screen.getByTestId('a11y-largeText'));
    fireEvent.click(screen.getByTestId('a11y-highContrast'));
    expect(html().hasAttribute(LARGE_TEXT_ATTR)).toBe(true);
    expect(html().hasAttribute(HIGH_CONTRAST_ATTR)).toBe(true);
    expect(document.getElementById('venueos-touch-board-prefs')?.textContent).toContain('[data-zone-id]');
    expect(screen.getByTestId('a11y-largeText').getAttribute('aria-checked')).toBe('true');

    act(() => announceTouchBoardReset());
    expect(html().hasAttribute(LARGE_TEXT_ATTR)).toBe(false);
    expect(html().hasAttribute(HIGH_CONTRAST_ATTR)).toBe(false);
    expect(screen.getByTestId('a11y-largeText').getAttribute('aria-checked')).toBe('false');
  });

  it('the setting outlives the tray leaving the page (another page of the board) until the reset', () => {
    const { unmount } = render(<RenderSurfaceProvider surface="player"><AccessibilityTrayTouchWidget height={600} /></RenderSurfaceProvider>);
    fireEvent.click(screen.getByTestId('a11y-largeText'));
    unmount();
    expect(html().hasAttribute(LARGE_TEXT_ATTR)).toBe(true);
    act(() => announceTouchBoardReset());
    expect(html().hasAttribute(LARGE_TEXT_ATTR)).toBe(false);
  });
});

describe('in the builder', () => {
  it('a tap shows in the tray only; the page is untouched', () => {
    render(<AccessibilityTrayTouchWidget height={600} />);
    fireEvent.click(screen.getByTestId('a11y-highContrast'));
    expect(screen.getByTestId('a11y-highContrast').getAttribute('aria-checked')).toBe('true');
    expect(html().hasAttribute(HIGH_CONTRAST_ATTR)).toBe(false);
    expect(getTouchBoardPrefs().highContrast).toBe(false);
  });
});
