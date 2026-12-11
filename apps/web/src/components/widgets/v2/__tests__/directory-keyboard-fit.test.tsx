/**
 * Directory search — the on-screen keyboard is sized from the widget's
 * height like the rest of the widget (44 px minimum keys), its bottom row is
 * never cut off in a small zone, and the search folds accents and matches
 * room and department as well as name.
 */
import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import {
  DirectorySearchTouchWidget, directoryKeyboardMetrics, filterDirectory, foldForSearch, normalizeDirectoryEntries,
} from '../DirectorySearchTouchWidget';
import { TOUCH_MIN_PX } from '../../OnScreenKeyboard';
import { TOUCH_WIDGET_MIN_ASPECT } from '../_shared/scaleToFit';

describe('directoryKeyboardMetrics', () => {
  it('keys are never under 44 px and grow with the widget', () => {
    const small = directoryKeyboardMetrics(400);
    const big = directoryKeyboardMetrics(1080);
    expect(small.key).toBeGreaterThanOrEqual(TOUCH_MIN_PX);
    expect(big.key).toBeGreaterThan(small.key);
    expect(big.fontSize).toBeGreaterThan(small.fontSize);
  });

  it('the whole keyboard panel, bottom row included, fits inside the widget at every height', () => {
    for (let h = 60; h <= 2400; h += 7) {
      const m = directoryKeyboardMetrics(h);
      expect(m.key).toBeGreaterThanOrEqual(TOUCH_MIN_PX);
      // panelHeight is the laid-out height; on the glass it is scaled by m.scale.
      expect(m.panelHeight).toBe(2 * m.pad + m.header + m.space + 4 * m.key + 3 * m.space);
      expect(m.panelHeight * m.scale).toBeLessThanOrEqual(h + 0.5);
      // Ten 44 px keys fit across the narrowest box the widget is laid out in.
      expect(m.minWidth * m.scale).toBeLessThanOrEqual(h * TOUCH_WIDGET_MIN_ASPECT + 0.5);
      expect(m.scale).toBeGreaterThan(0);
      expect(m.scale).toBeLessThanOrEqual(1);
    }
  });

  it('only a zone too short for 44 px keys scales the panel down', () => {
    expect(directoryKeyboardMetrics(600).scale).toBe(1);
    expect(directoryKeyboardMetrics(150).scale).toBeLessThan(1);
  });
});

describe('the rendered keyboard', () => {
  const cfg = { entries: [{ name: 'Ana Ruiz', department: 'Science', room: 'Room 204' }] };

  it('key heights and the panel follow the widget height', () => {
    render(<DirectorySearchTouchWidget config={cfg} height={1080} />);
    fireEvent.click(screen.getByTestId('directory-search-box'));
    const m = directoryKeyboardMetrics(1080);
    const panel = screen.getByTestId('directory-keyboard');
    expect(panel.style.height).toBe(`${m.panelHeight}px`);
    const keyA = within(panel).getByRole('button', { name: 'Key A' });
    expect(keyA.style.minHeight).toBe(`${m.key}px`);
    expect(keyA.style.fontSize).toBe(`${m.fontSize}px`);
    const bottomRowKey = within(panel).getByRole('button', { name: 'Key ␣' });
    expect(bottomRowKey.style.minHeight).toBe(`${m.key}px`);
  });

  it('a small zone scales the panel so the bottom row stays inside', () => {
    render(<DirectorySearchTouchWidget config={cfg} height={150} />);
    fireEvent.click(screen.getByTestId('directory-search-box'));
    const m = directoryKeyboardMetrics(150);
    const panel = screen.getByTestId('directory-keyboard');
    expect(panel.style.transform).toBe(`scale(${m.scale})`);
    expect(panel.style.bottom).toBe('0px');
    expect(panel.style.overflow).toBe('hidden');
  });
});

describe('search folding and fields', () => {
  const entries = normalizeDirectoryEntries([
    { name: 'José Núñez', department: 'Música', room: 'Salle 3' },
    { name: 'Zoë Brontë', department: 'Science', room: 'Lab Éclair' },
    { name: 'Ann Lee', department: 'Office', room: 'Room 204' },
  ]);

  it('folds accents on both sides', () => {
    expect(foldForSearch('Núñez')).toBe('nunez');
    expect(filterDirectory(entries, null, 'NUNEZ').map((e) => e.name)).toEqual(['José Núñez']);
    expect(filterDirectory(entries, null, 'zoë').map((e) => e.name)).toEqual(['Zoë Brontë']);
    expect(filterDirectory(entries, null, 'jose').map((e) => e.name)).toEqual(['José Núñez']);
  });

  it('matches department and room as well as name', () => {
    expect(filterDirectory(entries, null, 'musica').map((e) => e.name)).toEqual(['José Núñez']);
    expect(filterDirectory(entries, null, '204').map((e) => e.name)).toEqual(['Ann Lee']);
    expect(filterDirectory(entries, null, 'eclair').map((e) => e.name)).toEqual(['Zoë Brontë']);
  });
});
