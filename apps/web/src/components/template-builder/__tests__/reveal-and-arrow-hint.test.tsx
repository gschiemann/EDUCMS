/**
 * Plain words in Properties (2026-12-11):
 *  · a Room finder row / Wayfinding pin picks "Show a widget when tapped" from
 *    this template's widgets by name — no more typing a "Map zone id";
 *  · a one-line hint says the arrow keys move the selected widget.
 */
import { render, screen, fireEvent, within } from '@testing-library/react';

jest.mock('@/lib/api-client', () => ({
  ...jest.requireActual('@/lib/api-client'),
  apiFetch: jest.fn(() => new Promise(() => undefined)),
}));

import { ContentFields } from '../PropertiesPanel';
import { ArrowKeyHint } from '../ArrowKeyHint';
import { useBuilderStore } from '../useBuilderStore';
import type { Zone } from '../types';

const META = { name: 'T', description: '', screenWidth: 1920, screenHeight: 1080, bgColor: '', bgGradient: '', bgImage: '' };
const zone = (id: string, name: string, widgetType: string, defaultConfig: Record<string, unknown> = {}): Zone =>
  ({ id, name, widgetType, x: 0, y: 0, width: 10, height: 10, zIndex: 1, sortOrder: 0, sceneId: null, defaultConfig });

beforeEach(() => {
  useBuilderStore.getState().init({
    id: 'tpl', isSystem: false, meta: META as never, scenes: [],
    zones: [zone('finder', 'Room finder', 'ROOM_FINDER'), zone('map-1', 'Floor 1 map', 'IMAGE'), zone('dir', 'Directions', 'TEXT')],
  });
});

it('a Room finder row picks the widget to show by name and stores its id', () => {
  const updateZone = jest.fn();
  render(<ContentFields zone={zone('finder', 'Room finder', 'ROOM_FINDER', { rooms: [{ name: 'Room 204', location: '', mapZoneId: '' }] })} updateZone={updateZone} />);
  expect(screen.queryByText(/map zone id/i)).toBeNull();
  const select = screen.getByRole('combobox', { name: /show a widget when tapped/i });
  expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual(['Nothing', 'Floor 1 map', 'Directions']);
  fireEvent.change(select, { target: { value: 'map-1' } });
  const cfg = updateZone.mock.calls.at(-1)[1].defaultConfig;
  expect(cfg.rooms[0].mapZoneId).toBe('map-1');
});

it('a Wayfinding pin keeps an id typed before this change, saying it is gone', () => {
  render(<ContentFields zone={zone('finder', 'Map', 'WAYFINDING_MAP', { hotspots: [{ label: 'Office', x: 5, y: 5, roomId: 'old-zone' }] })} updateZone={jest.fn()} />);
  const select = screen.getByRole('combobox', { name: /show a widget when tapped/i }) as HTMLSelectElement;
  expect(select.value).toBe('old-zone');
  expect(within(select).getByRole('option', { name: /not on this template any more/i })).toBeTruthy();
});

it('the arrow-key hint says what the keys do', () => {
  render(<ArrowKeyHint />);
  expect(screen.getByText(/arrow keys move the selected widget/i)).toBeTruthy();
});
