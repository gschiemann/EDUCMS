/**
 * Owner-reported bug B09 (2026-12-12): the Properties "Alignment" select read
 * and wrote only `alignment`, while the bottom bar wrote `textAlign` + `align`
 * and the canvas, Preview and screens draw `textAlign`. Set Right in the bar,
 * Left here, save, reopen: Properties said Left, every surface stayed Right.
 * The select now reads the one effective value and writes every alias.
 */
import { render, screen, fireEvent, act } from '@testing-library/react';
import { PropertiesPanel } from '../PropertiesPanel';
import { useBuilderStore } from '../useBuilderStore';
import type { Zone } from '../types';

jest.mock('@/lib/api-client', () => ({
  ...jest.requireActual('@/lib/api-client'),
  apiFetch: jest.fn(() => new Promise(() => undefined)),
}));

function mountPanel(defaultConfig: Record<string, unknown>) {
  const zone = { id: 'z1', name: 'Label', widgetType: 'TEXT', x: 10, y: 10, width: 40, height: 20, zIndex: 1, sortOrder: 0, defaultConfig } as Zone;
  useBuilderStore.getState().init({
    id: 't1', isSystem: false, zones: [zone],
    meta: { name: 'T', description: '', screenWidth: 1920, screenHeight: 1080, bgColor: '', bgGradient: '', bgImage: '' },
    isTouchEnabled: false, idleResetMs: 60000, scenes: [],
  });
  useBuilderStore.setState({ selectedIds: [zone.id] });
  return render(<PropertiesPanel />);
}
const cfg = () => useBuilderStore.getState().zones[0].defaultConfig as Record<string, unknown>;
const select = () => screen.getByLabelText('Alignment') as HTMLSelectElement;

describe('Properties alignment agrees with the bottom bar and the canvas', () => {
  it('shows what the canvas draws for the reported payload (textAlign wins)', () => {
    mountPanel({ content: 'Gates open', alignment: 'left', textAlign: 'right', align: 'right' });
    expect(select().value).toBe('right');
  });

  it('reads an older template that only has `alignment`', () => {
    mountPanel({ content: 'Gates open', alignment: 'left' });
    expect(select().value).toBe('left');
  });

  it('a change writes every alias with one value', () => {
    mountPanel({ content: 'Gates open', textAlign: 'right', align: 'right' });
    act(() => { fireEvent.change(select(), { target: { value: 'left' } }); });
    expect(cfg()).toMatchObject({ alignment: 'left', textAlign: 'left', align: 'left' });
    expect(useBuilderStore.getState().isDirty).toBe(true);
  });
});
