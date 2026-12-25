/**
 * Scene widgets read flat dotted keys (`config['school.name']`). Rows saved by
 * an earlier inline edit hold the text nested ({ school: { name } }); those
 * must still draw it, and a flat value wins over the nested one.
 */
import { render, screen } from '@testing-library/react';
import { WidgetPreview } from '../WidgetRenderer';

beforeAll(() => {
  (window as unknown as { ResizeObserver: unknown }).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
});

const draw = (config: Record<string, unknown>) =>
  render(<WidgetPreview widgetType="MS_STUDIO" config={config} width={100} height={100} />);

describe('MS_STUDIO school name', () => {
  it('draws the flat key', async () => {
    draw({ 'school.name': 'OAKHILL' });
    expect(await screen.findByText('OAKHILL')).toBeTruthy();
  });

  it('draws a name saved nested', async () => {
    draw({ school: { name: 'MAPLEWOOD' } });
    expect(await screen.findByText('MAPLEWOOD')).toBeTruthy();
  });

  it('the flat key wins over a nested one', async () => {
    draw({ 'school.name': 'OAKHILL', school: { name: 'MAPLEWOOD' } });
    expect(await screen.findByText('OAKHILL')).toBeTruthy();
    expect(screen.queryByText('MAPLEWOOD')).toBeNull();
  });
});
