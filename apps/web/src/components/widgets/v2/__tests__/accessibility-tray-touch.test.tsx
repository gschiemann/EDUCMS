/**
 * Accessibility tray (2026-12-11) — high contrast applies to the board on a
 * real screen, never to the dashboard around the builder, never inside an
 * emergency surface, and switches off when the player announces the visitor
 * is gone.
 *
 * "Larger text" was removed (same day, after review): it set `zoom: 1.25` on
 * each zone, and every widget that sizes from its measured height measured
 * the zoomed box smaller and drew the same size, while px text clipped. A
 * widget whose sizes are all fractions of its height looks the same at any
 * uniform scale that fits the zone, so no wrapper-level scale can enlarge it
 * without clipping; the toggle was a control that did not do what it said.
 */
import * as React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { RenderSurfaceProvider } from '../../render-surface';
import { AccessibilityTrayTouchWidget, offeredControls } from '../AccessibilityTrayTouchWidget';
import {
  HIGH_CONTRAST_ATTR, TOUCH_BOARD_PREFS_CSS, getTouchBoardPrefs, resetTouchBoardPrefs, togglePref,
} from '../touch-board-prefs';
import { announceTouchBoardReset } from '@/lib/touch-board-reset';

const html = () => document.documentElement;

afterEach(() => {
  cleanup();
  act(() => resetTouchBoardPrefs());
});

describe('state logic', () => {
  it('togglePref flips one setting', () => {
    expect(togglePref({ highContrast: false }, 'highContrast')).toEqual({ highContrast: true });
  });
  it('offers high contrast only; a saved "largeText" is ignored', () => {
    expect(offeredControls(undefined)).toEqual(['highContrast']);
    expect(offeredControls({ controls: ['largeText', 'highContrast', 'readAloud'] })).toEqual(['highContrast']);
    expect(offeredControls({ controls: ['largeText'] })).toEqual([]);
  });
});

describe('no Larger text control', () => {
  it('the tray draws no Larger text toggle, even for a board saved with it', () => {
    render(<RenderSurfaceProvider surface="player"><AccessibilityTrayTouchWidget config={{ controls: ['largeText', 'highContrast'] }} height={600} /></RenderSurfaceProvider>);
    expect(screen.queryByTestId('a11y-largeText')).toBeNull();
    expect(screen.queryByText('Larger text')).toBeNull();
    expect(screen.getByTestId('a11y-highContrast')).toBeTruthy();
  });
  it('the board stylesheet sets no zoom', () => {
    expect(TOUCH_BOARD_PREFS_CSS).not.toMatch(/zoom/);
  });
});

describe('on a real screen', () => {
  it('a tap applies to the board, and the reset (idle return) puts it back', () => {
    render(<RenderSurfaceProvider surface="player"><AccessibilityTrayTouchWidget height={600} /></RenderSurfaceProvider>);
    fireEvent.click(screen.getByTestId('a11y-highContrast'));
    expect(html().hasAttribute(HIGH_CONTRAST_ATTR)).toBe(true);
    expect(document.getElementById('venueos-touch-board-prefs')?.textContent).toContain('[data-zone-id]');
    expect(screen.getByTestId('a11y-highContrast').getAttribute('aria-checked')).toBe('true');

    act(() => announceTouchBoardReset());
    expect(html().hasAttribute(HIGH_CONTRAST_ATTR)).toBe(false);
    expect(screen.getByTestId('a11y-highContrast').getAttribute('aria-checked')).toBe('false');
  });

  it('the setting outlives the tray leaving the page (another page of the board) until the reset', () => {
    const { unmount } = render(<RenderSurfaceProvider surface="player"><AccessibilityTrayTouchWidget height={600} /></RenderSurfaceProvider>);
    fireEvent.click(screen.getByTestId('a11y-highContrast'));
    unmount();
    expect(html().hasAttribute(HIGH_CONTRAST_ATTR)).toBe(true);
    act(() => announceTouchBoardReset());
    expect(html().hasAttribute(HIGH_CONTRAST_ATTR)).toBe(false);
  });

  it('never applies inside an emergency surface (data-edu-emergency-root), even while on', () => {
    render(<RenderSurfaceProvider surface="player"><AccessibilityTrayTouchWidget height={600} /></RenderSurfaceProvider>);
    fireEvent.click(screen.getByTestId('a11y-highContrast'));
    const host = document.createElement('div');
    host.innerHTML = `
      <div data-zone-id="board-zone" id="board"></div>
      <div data-edu-emergency-root="template"><div data-zone-id="alert-zone" id="alert"></div></div>
      <div data-edu-emergency-root="media"><div><div data-zone-id="alert-zone-2" id="alert2"></div></div></div>`;
    document.body.appendChild(host);
    try {
      expect(getComputedStyle(document.getElementById('board') as Element).filter).toBe('contrast(1.5)');
      expect(getComputedStyle(document.getElementById('alert') as Element).filter).toBe('none');
      expect(getComputedStyle(document.getElementById('alert2') as Element).filter).toBe('none');
    } finally {
      host.remove();
    }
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
