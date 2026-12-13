/**
 * Two owner-reported editor bugs (2026-12-12), one cause: no single place
 * where an edit becomes state.
 *
 *   - A LOCKED layer still moved. Arrow keys were refused (the bulk path
 *     honoured the lock) but Properties → "Position & size (advanced)" →
 *     "Align left" went through the single-zone path, which did not.
 *   - Clicking a text field destroyed Redo: focus opened a transaction, and
 *     opening one pushed a snapshot and cleared the redo chain before a single
 *     character changed.
 *
 * Both are pinned here at the store (the boundary) and through the mounted
 * Properties panel (the exact steps the owner took).
 */
import { render, screen, fireEvent, act } from '@testing-library/react';
import { PropertiesPanel } from '../PropertiesPanel';
import { useBuilderStore } from '../useBuilderStore';
import type { Zone } from '../types';

jest.mock('@/lib/api-client', () => ({
  ...jest.requireActual('@/lib/api-client'),
  apiFetch: jest.fn(() => new Promise(() => undefined)),
}));

function textZone(id: string, content: string, extra: Partial<Zone> = {}): Zone {
  return {
    id,
    name: content,
    widgetType: 'TEXT',
    x: 21,
    y: 20,
    width: 30,
    height: 12,
    zIndex: 1,
    sortOrder: 0,
    defaultConfig: { content },
    ...extra,
  } as Zone;
}

function load(zones: Zone[]) {
  useBuilderStore.getState().init({
    id: 't1',
    isSystem: false,
    zones,
    meta: { name: 'T', description: '', screenWidth: 1920, screenHeight: 1080, bgColor: '', bgGradient: '', bgImage: '' },
    isTouchEnabled: false,
    idleResetMs: 60000,
    scenes: [],
  });
}

const st = () => useBuilderStore.getState();
const zone = (id: string) => st().zones.find((z) => z.id === id) as Zone;
/** What a rejected action must leave untouched. */
const ledger = () => ({ past: st().past.length, future: st().future.length, isDirty: st().isDirty, editRev: st().editRev });

describe('a locked layer keeps its geometry on every path', () => {
  beforeEach(() => {
    load([textZone('west', 'West', { x: 60, zIndex: 1 }), textZone('east', 'East', { x: 21, zIndex: 2, sortOrder: 1 })]);
    act(() => st().toggleLock('east'));
    act(() => st().markClean());
  });

  it('the owner\'s steps: lock East at x=21, "Align left" in Position & size — East does not move and nothing is unsaved', () => {
    act(() => st().select('east'));
    render(<PropertiesPanel />);
    fireEvent.click(screen.getByRole('button', { name: /Position & size \(advanced\)/i }));
    const before = ledger();

    const alignLeft = screen.getByRole('button', { name: 'Align left' });
    expect(alignLeft).toBeDisabled();
    fireEvent.click(alignLeft);

    expect(zone('east').x).toBe(21);
    expect(zone('east').locked).toBe(true);
    expect(ledger()).toEqual(before);
    expect(before.isDirty).toBe(false);
  });

  it('every geometry control in Position & size is disabled for a locked layer, with the reason on screen', () => {
    act(() => st().select('east'));
    render(<PropertiesPanel />);
    fireEvent.click(screen.getByRole('button', { name: /Position & size \(advanced\)/i }));

    expect(screen.getByTestId('geometry-locked-note')).toHaveTextContent('This layer is locked. Unlock it in Layers to move, resize or rotate it.');
    for (const name of ['Align left', 'Center horz', 'Align right', 'Align top', 'Center vert', 'Align bottom', 'Fill Canvas', 'Fit Height']) {
      expect(screen.getByRole('button', { name })).toBeDisabled();
    }
    for (const label of ['X (%)', 'Y (%)', 'Width (%)', 'Height (%)', 'Rotation (°)']) {
      expect(screen.getByLabelText(label)).toBeDisabled();
      expect(screen.getByRole('button', { name: `Decrease ${label}` })).toBeDisabled();
      expect(screen.getByRole('button', { name: `Increase ${label}` })).toBeDisabled();
    }
    // Opacity is not geometry.
    expect(screen.getByLabelText('Opacity (0–1)')).not.toBeDisabled();
  });

  it('the same controls work again once the layer is unlocked', () => {
    act(() => st().toggleLock('east'));
    act(() => st().select('east'));
    render(<PropertiesPanel />);
    fireEvent.click(screen.getByRole('button', { name: /Position & size \(advanced\)/i }));
    expect(screen.queryByTestId('geometry-locked-note')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Align left' }));
    expect(zone('east').x).toBe(0);
  });

  it.each([
    ['x', { x: 0 }],
    ['y', { y: 0 }],
    ['width', { width: 80 }],
    ['height', { height: 80 }],
    ['fill canvas', { x: 0, y: 0, width: 100, height: 100 }],
    ['rotation', { defaultConfig: { content: 'East', _zoneRotation: 45 } }],
  ] as Array<[string, Partial<Zone>]>)('the store refuses a single-zone %s change to a locked layer — no history, redo intact, not unsaved', (_name, patch) => {
    const before = ledger();
    const was = zone('east');
    act(() => st().updateZone('east', patch, true));
    expect(zone('east')).toBe(was);
    expect(ledger()).toEqual(before);
  });

  it('a rejected move keeps a redo chain that was there', () => {
    act(() => st().updateZone('west', { x: 5 }, true));
    act(() => st().undo());
    expect(st().future).toHaveLength(1);
    const before = ledger();
    act(() => st().updateZone('east', { x: 0 }, true));
    act(() => st().updateZones(['east'], () => ({ x: 0, y: 0 }), true));
    expect(ledger()).toEqual(before);
    act(() => st().redo());
    expect(zone('west').x).toBe(5);
  });

  it('a locked layer keeps an existing rotation when the patch tries to clear it', () => {
    load([textZone('east', 'East', { locked: true, defaultConfig: { content: 'East', _zoneRotation: 30 } })]);
    act(() => st().updateZone('east', { defaultConfig: { content: 'East' } }, true));
    expect((zone('east').defaultConfig as Record<string, unknown>)._zoneRotation).toBe(30);
    expect(st().past).toHaveLength(0);
  });

  it('a patch that mixes geometry and content on a locked layer lands the content only', () => {
    act(() => st().updateZone('east', { x: 0, defaultConfig: { content: 'East stand' } }, true));
    expect(zone('east').x).toBe(21);
    expect((zone('east').defaultConfig as Record<string, unknown>).content).toBe('East stand');
    expect(st().past.length).toBeGreaterThan(0);
    expect(st().isDirty).toBe(true);
  });

  it('non-geometry edits, and the lock toggle itself, still work on a locked layer', () => {
    act(() => st().updateZone('east', { name: 'East stand' }, true));
    expect(zone('east').name).toBe('East stand');
    act(() => st().toggleLock('east'));
    expect(zone('east').locked).toBe(false);
    act(() => st().updateZone('east', { x: 0 }, true));
    expect(zone('east').x).toBe(0);
  });

  it('replacing the widget in a locked layer swaps the widget where it stands', () => {
    act(() => st().setZoneWidget('east', 'TOUCH_BUTTON'));
    const z = zone('east');
    expect(z.widgetType).toBe('TOUCH_BUTTON');
    expect([z.x, z.y, z.width, z.height]).toEqual([21, 20, 30, 12]);
  });

  it('in a mixed selection the unlocked layer still moves and the locked one stays (existing multi-select rule)', () => {
    act(() => st().updateZones(['west', 'east'], () => ({ x: 0 }), true));
    expect(zone('west').x).toBe(0);
    expect(zone('east').x).toBe(21);
  });

  it('multi-select align: every layer locked → buttons disabled with the reason; mixed → enabled with a note', () => {
    act(() => st().select(['west', 'east']));
    const { unmount } = render(<PropertiesPanel />);
    expect(screen.getByRole('button', { name: 'Left' })).not.toBeDisabled();
    expect(screen.getByTestId('align-locked-note')).toHaveTextContent('Locked layers stay where they are');
    fireEvent.click(screen.getByRole('button', { name: 'Left' }));
    expect(zone('east').x).toBe(21);
    expect(zone('west').x).toBe(21); // lined up on the group's left edge
    unmount();

    act(() => st().toggleLock('west'));
    const before = ledger();
    render(<PropertiesPanel />);
    for (const name of ['Left', 'Center X', 'Right', 'Top', 'Center Y', 'Bottom', 'Distribute H', 'Distribute V']) {
      expect(screen.getByRole('button', { name })).toBeDisabled();
    }
    expect(screen.getByTestId('align-locked-note')).toHaveTextContent('Every selected layer is locked');
    fireEvent.click(screen.getByRole('button', { name: 'Left' }));
    expect(ledger()).toEqual(before);
  });
});

describe('only a real change costs history', () => {
  beforeEach(() => {
    load([textZone('first', 'First', { x: 10 })]);
  });

  /** Replace the text in Properties the way an operator does: focus, type, blur. */
  function retype(field: HTMLElement, value: string) {
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value } });
    fireEvent.blur(field);
  }

  it('the owner\'s steps: edit, undo, click the text area, Tab away without typing — Redo still works', () => {
    act(() => st().select('first'));
    render(<PropertiesPanel />);
    const field = screen.getByPlaceholderText('Your headline…') as HTMLTextAreaElement;

    retype(field, 'Last admission Friday');
    expect((zone('first').defaultConfig as Record<string, unknown>).content).toBe('Last admission Friday');

    act(() => st().undo());
    expect((zone('first').defaultConfig as Record<string, unknown>).content).toBe('First');
    act(() => st().redo());
    expect((zone('first').defaultConfig as Record<string, unknown>).content).toBe('Last admission Friday');

    act(() => st().undo());
    const before = { past: st().past.length, future: st().future.length };
    expect(before.future).toBe(1);

    fireEvent.focus(field); // click the text area
    fireEvent.blur(field);  // Tab, nothing typed

    expect({ past: st().past.length, future: st().future.length }).toEqual(before);
    act(() => st().redo());
    expect((zone('first').defaultConfig as Record<string, unknown>).content).toBe('Last admission Friday');
  });

  it('a real typing burst is still ONE undo step, and it does discard redo', () => {
    act(() => st().updateZone('first', { x: 40 }, true));
    act(() => st().undo());
    expect(st().future).toHaveLength(1);
    act(() => st().select('first'));
    render(<PropertiesPanel />);
    const field = screen.getByPlaceholderText('Your headline…') as HTMLTextAreaElement;

    fireEvent.focus(field);
    for (const value of ['L', 'La', 'Las', 'Last']) fireEvent.change(field, { target: { value } });
    fireEvent.blur(field);

    expect(st().past).toHaveLength(1);
    expect(st().future).toHaveLength(0);
    act(() => st().undo());
    expect((zone('first').defaultConfig as Record<string, unknown>).content).toBe('First');
  });

  it('replacing the whole document (a restore) inside an open burst is ONE undo step and closes the burst', () => {
    // A field has focus (a burst is open, nothing typed) when a version
    // restore or a recovered draft swaps the document in.
    act(() => st().beginTransaction());
    const pastBefore = st().past.length;
    act(() => st().replaceDocument({ zones: [textZone('first', 'Restored', { x: 55 })] }));
    expect(st().past).toHaveLength(pastBefore + 1);
    expect(st().activeTransaction).toBe(false);
    expect(st().txnOpened).toBe(false);
    expect(st().txnFuture).toBeNull();
    // A stray end / cancel from the field that lost focus changes nothing…
    const after = ledger();
    act(() => { st().endTransaction(); st().cancelTransaction(); });
    expect(ledger()).toEqual(after);
    expect(zone('first').x).toBe(55);
    // …the next edit is its own undo step, and two undos return the original.
    act(() => st().updateZone('first', { x: 70 }, true));
    act(() => st().undo());
    expect(zone('first').x).toBe(55);
    act(() => st().undo());
    expect(zone('first').x).toBe(10);
    expect((zone('first').defaultConfig as Record<string, unknown>).content).toBe('First');
  });

  it('opening and closing a transaction with no change touches nothing', () => {
    act(() => st().updateZone('first', { x: 40 }, true));
    act(() => st().undo());
    act(() => st().markClean());
    const before = ledger();
    act(() => { st().beginTransaction(); st().endTransaction(); });
    expect(ledger()).toEqual(before);
    act(() => { st().beginTransaction(); st().cancelTransaction(); });
    expect(ledger()).toEqual(before);
    expect(st().activeTransaction).toBe(false);
  });

  it('a write of the value already there is not an edit', () => {
    act(() => st().updateZone('first', { x: 40 }, true));
    act(() => st().undo());
    act(() => st().markClean());
    const before = ledger();
    const was = zone('first');
    act(() => st().updateZone('first', { defaultConfig: { content: 'First' } }, true));
    act(() => st().updateZone('first', { x: 10, name: 'First' }, true));
    act(() => st().updateZones(['first'], (z) => ({ y: z.y }), true));
    act(() => st().setMeta({ name: 'T' }));
    act(() => st().updateZone('no-such-zone', { x: 1 }, true));
    expect(zone('first')).toBe(was);
    expect(ledger()).toEqual(before);
  });

  it('a move the canvas edge clamps to nothing is not an edit', () => {
    load([textZone('edge', 'Edge', { x: 70, width: 30 })]);
    act(() => st().updateZone('edge', { y: 50 }, true));
    act(() => st().undo());
    act(() => st().markClean());
    const before = ledger();
    // The arrow-key nudge: one transaction, one bulk move.
    act(() => {
      st().beginTransaction();
      st().updateZones(['edge'], (z) => ({ x: z.x + 10 }));
      st().endTransaction();
    });
    expect(zone('edge').x).toBe(70);
    expect(ledger()).toEqual(before);
  });

  it('a cancelled gesture gives the redo chain back', () => {
    act(() => st().updateZone('first', { y: 50 }, true));
    act(() => st().undo());
    expect(st().future).toHaveLength(1);
    const past = st().past.length;
    act(() => {
      st().beginTransaction();
      st().updateZone('first', { x: 30 });
      st().updateZone('first', { x: 35 });
    });
    expect(st().future).toHaveLength(0); // a real change is in flight
    act(() => st().cancelTransaction());
    expect(zone('first').x).toBe(10);
    expect(st().past).toHaveLength(past);
    expect(st().future).toHaveLength(1);
    act(() => st().redo());
    expect(zone('first').y).toBe(50);
  });

  it('a burst that ends where it began is not an undo step and keeps redo', () => {
    act(() => st().updateZone('first', { y: 50 }, true));
    act(() => st().undo());
    const past = st().past.length;
    act(() => {
      st().beginTransaction();
      st().updateZone('first', { defaultConfig: { content: 'Firsts' } }, true);
      st().updateZone('first', { defaultConfig: { content: 'First' } }, true);
      st().endTransaction();
    });
    expect(st().past).toHaveLength(past);
    expect(st().future).toHaveLength(1);
  });

  it('a drag is still one undo step, however many moves it made', () => {
    act(() => {
      st().beginTransaction();
      for (const x of [11, 12, 13, 14]) st().updateZone('first', { x });
      st().endTransaction();
    });
    expect(st().past).toHaveLength(1);
    act(() => st().undo());
    expect(zone('first').x).toBe(10);
    act(() => st().redo());
    expect(zone('first').x).toBe(14);
  });

  it('a write from outside the store inside a transaction (paste) is one undo step', () => {
    act(() => {
      st().beginTransaction();
      useBuilderStore.setState((s) => ({ zones: [...s.zones, textZone('copy-1', 'Copy 1')], isDirty: true }));
      useBuilderStore.setState((s) => ({ zones: [...s.zones, textZone('copy-2', 'Copy 2')], isDirty: true }));
      st().endTransaction();
    });
    expect(st().zones).toHaveLength(3);
    expect(st().past).toHaveLength(1);
    act(() => st().undo());
    expect(st().zones).toHaveLength(1);
  });
});
