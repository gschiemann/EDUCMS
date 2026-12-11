/**
 * Directory search on the screen (2026-12-11) — tapped through the player's
 * own zone renderer (rendererBundle, render surface "player"), the way a
 * visitor uses it: tap a department, open the keyboard, type, tap a row.
 *
 * A row with a page sends the same `edu:touch-scene-change` a Button's
 * "Go to page" sends; a row without one shows its directions.
 */
import * as React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import PlayerZoneWidget from '../rendererBundle';

const realOffsetH = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
const realOffsetW = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth');
beforeAll(() => {
  // The touch widgets are fitted to their zone box (withScaleToFit), which
  // measures the box's width and height; jsdom reports 0 for both. A 16:9 box.
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 720 });
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => 1280 });
});
afterAll(() => {
  if (realOffsetH) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', realOffsetH);
  if (realOffsetW) Object.defineProperty(HTMLElement.prototype, 'offsetWidth', realOffsetW);
});
afterEach(cleanup);

const config = {
  variant: 'directory-search',
  entries: [
    { name: 'Ana Ruiz', department: 'Science', room: 'Room 204', goToPage: 'page-science' },
    { name: 'Ben Ode', department: 'Math', room: 'Room 110', directions: 'Second floor, turn left.' },
    { name: 'Bea Cole', department: 'Science', room: 'Lab 3', directions: 'Ground floor, east hall.' },
  ],
};

function renderZone() {
  return render(<PlayerZoneWidget zoneId="z1" widgetType="TOUCH_POINT" config={config} width={100} height={100} />);
}

const rowNames = () => screen.getAllByTestId('directory-row').map((r) => r.textContent || '');

jest.setTimeout(30000);

it('chip → type → open row: a page row opens its page', async () => {
  const sceneChanges: string[] = [];
  const onScene = (e: Event) => sceneChanges.push((e as CustomEvent<{ sceneId: string }>).detail.sceneId);
  window.addEventListener('edu:touch-scene-change', onScene);
  try {
    renderZone();
    await screen.findByTestId('directory-search', undefined, { timeout: 15000 });
    expect(screen.getAllByTestId('directory-row')).toHaveLength(3);

    // Department chips are the distinct departments (plus "All").
    const chips = screen.getAllByTestId('directory-chip').map((c) => c.textContent);
    expect(chips).toEqual(['All', 'Science', 'Math']);
    fireEvent.click(screen.getByRole('button', { name: 'Science' }));
    expect(rowNames()).toEqual([expect.stringContaining('Ana Ruiz'), expect.stringContaining('Bea Cole')]);

    // The search box opens the on-screen keyboard; typing filters by name.
    fireEvent.click(screen.getByTestId('directory-search-box'));
    const kb = screen.getByTestId('directory-keyboard');
    fireEvent.click(within(kb).getByRole('button', { name: 'Key A' }));
    fireEvent.click(within(kb).getByRole('button', { name: 'Key N' }));
    expect(screen.getByTestId('directory-query').textContent).toBe('AN');
    expect(rowNames()).toEqual([expect.stringContaining('Ana Ruiz')]);
    fireEvent.click(screen.getByTestId('directory-keyboard-done'));
    expect(screen.queryByTestId('directory-keyboard')).toBeNull();

    fireEvent.click(screen.getAllByTestId('directory-row')[0]);
    expect(sceneChanges).toEqual(['page-science']);
  } finally {
    window.removeEventListener('edu:touch-scene-change', onScene);
  }
});

it('a row without a page shows its directions, and Close goes back to the list', async () => {
  renderZone();
  await screen.findByTestId('directory-search', undefined, { timeout: 15000 });
  fireEvent.click(screen.getByRole('button', { name: 'Math' }));
  fireEvent.click(screen.getAllByTestId('directory-row')[0]);
  expect(screen.getByTestId('directory-directions-text').textContent).toBe('Second floor, turn left.');
  fireEvent.click(screen.getByTestId('directory-directions-close'));
  expect(screen.queryByTestId('directory-directions')).toBeNull();
});

it('a real screen with no entries shows no invented names', async () => {
  render(<PlayerZoneWidget zoneId="z2" widgetType="TOUCH_POINT" config={{ variant: 'directory-search' }} width={100} height={100} />);
  await screen.findByTestId('directory-search', undefined, { timeout: 15000 });
  expect(screen.queryAllByTestId('directory-row')).toHaveLength(0);
  expect(screen.queryByText(/Pereira/)).toBeNull();
});
