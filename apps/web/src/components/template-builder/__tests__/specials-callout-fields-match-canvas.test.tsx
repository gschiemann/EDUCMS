/**
 * The Specials callout's Properties panel shows exactly the text the widget
 * renders (2026-12-09).
 *
 * A freshly added callout has no config. The widget rendered a sample item
 * and a $5.99 price while the panel's Item name and Sale price fields were
 * empty with grey placeholders, so a price the customer never typed could be
 * published without ever appearing in the editor. The panel must show the
 * values on the canvas, and a field the customer clears must render empty.
 */
import { render, screen } from '@testing-library/react';
import { PropertiesPanel } from '../PropertiesPanel';
import { useBuilderStore } from '../useBuilderStore';
import { SpecialsCalloutWidget } from '../../widgets/restaurant/SpecialsCalloutWidget';
import type { Zone } from '../types';

jest.mock('@/lib/api-client', () => ({
  ...jest.requireActual('@/lib/api-client'),
  apiFetch: jest.fn(() => new Promise(() => undefined)),
}));

function mountPanel(defaultConfig: Record<string, unknown>) {
  const zone = {
    id: 'z1', name: 'Specials', widgetType: 'RESTAURANT_SPECIALS_CALLOUT',
    x: 10, y: 10, width: 40, height: 40, zIndex: 1, sortOrder: 0, defaultConfig,
  } as Zone;
  useBuilderStore.getState().init({
    id: 't1', isSystem: false, zones: [zone],
    meta: { name: 'T', description: '', screenWidth: 1920, screenHeight: 1080, bgColor: '', bgGradient: '', bgImage: '' },
    isTouchEnabled: false, idleResetMs: 60000, scenes: [],
  });
  useBuilderStore.setState({ selectedIds: [zone.id] });
  return render(<PropertiesPanel />);
}

const input = (label: string) => screen.getByLabelText(label) as HTMLInputElement;

describe('Specials callout: panel fields match the canvas', () => {
  it('a new callout shows the rendered item, price and emoji in its fields', () => {
    const canvas = render(<SpecialsCalloutWidget config={{}} />);
    const rendered = canvas.container.textContent || '';
    canvas.unmount();

    mountPanel({});
    for (const label of ['Top headline', 'Subhead', 'Item name', 'Item description', 'Sale price', 'Emoji']) {
      const v = input(label).value;
      expect(v).not.toBe('');
      expect(rendered).toContain(v);
    }
    expect(input('Sale price').value).toBe('$5.99');
  });

  it('a cleared price or item name renders empty, not the sample', () => {
    const { container } = render(
      <SpecialsCalloutWidget config={{ itemName: '', itemDesc: '', price: '', emoji: '' }} />,
    );
    const text = container.textContent || '';
    expect(text).not.toContain('$5.99');
    expect(text).not.toContain('Smash Burger Combo');
    expect(text).not.toContain('🍔');
  });

  it('typed values render and show in the fields', () => {
    const cfg = { itemName: 'Fish Tacos', price: '$9.50' };
    const { container, unmount } = render(<SpecialsCalloutWidget config={cfg} />);
    expect(container.textContent).toContain('Fish Tacos');
    expect(container.textContent).toContain('$9.50');
    unmount();
    mountPanel(cfg);
    expect(input('Item name').value).toBe('Fish Tacos');
    expect(input('Sale price').value).toBe('$9.50');
  });
});
