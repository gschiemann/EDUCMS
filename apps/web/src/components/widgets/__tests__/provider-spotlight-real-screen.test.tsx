/** A real screen never shows a doctor, patient count or rating nobody typed. */
import React from 'react';
import { render } from '@testing-library/react';
import { RenderSurfaceProvider } from '../render-surface';
import { ProviderSpotlightWidget } from '../v2/HealthcareWidgets';
import { HEALTHCARE_WIDGETS } from '../v2/registry';

const defaults = HEALTHCARE_WIDGETS.find((w) => w.type === 'PROVIDER_SPOTLIGHT')!.defaults as Record<string, unknown>;
const INVENTED = ['Aisha', 'Cardiothoracic', '2,400+', '4.9', 'Board-certified', 'Coronary'];

function textOn(surface: 'player' | 'builder', config: Record<string, unknown>) {
  const ui = <ProviderSpotlightWidget config={config} />;
  const { container } = render(<RenderSurfaceProvider surface={surface}>{ui}</RenderSurfaceProvider>);
  return container.textContent || '';
}

describe('Provider Spotlight', () => {
  it.each([['nothing typed', {}], ['an older zone holding the seeded sample', defaults]])(
    'on a screen, %s shows no invented facts',
    (_label, config) => {
      const text = textOn('player', config as Record<string, unknown>);
      for (const s of INVENTED) expect(text).not.toContain(s);
      expect(text).not.toContain('RATING');
    },
  );

  it('on a screen, shows exactly what was typed', () => {
    const text = textOn('player', { ...defaults, name: 'Dr. Lee', rating: '4.7' });
    expect(text).toContain('Dr. Lee');
    expect(text).toContain('4.7');
    expect(text).not.toContain('2,400+');
  });

  it('in the builder, an unfilled card shows the sample, marked SAMPLE', () => {
    const text = textOn('builder', {});
    expect(text).toContain('Aisha');
    expect(text).toContain('SAMPLE');
  });
});
