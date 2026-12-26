/**
 * The system drill board (the live instruction between the DRILL mark and a
 * closing line) is taller than the live board. The TEXT widget scales text down
 * to its zone, so it is never cut off. jsdom has no layout, so the row counts
 * below are the ones measured for each type with the real font (Inter 800, the
 * size and leading of apps/api emergency-boards.ts `systemEmergencyBoard`).
 */
import * as React from 'react';
import { render, screen } from '@testing-library/react';
import { EMERGENCY_WORDING_KINDS, systemEmergencyBoardText, type EmergencyWordingKind } from '@cms/api-types';
import { WidgetPreview } from '../WidgetRenderer';

const LEADING = 1.15;
const SCREENS = [
  { name: '1920x1080', w: 1920, h: 1080, fontSize: 100, rows: { lockdown: 8, secure: 8, hold: 8, evacuate: 8, weather: 8, medical: 8 } },
  { name: '1080x1920', w: 1080, h: 1920, fontSize: 140, rows: { lockdown: 12, secure: 13, hold: 11, evacuate: 11, weather: 13, medical: 12 } },
] as const;

let box = { w: 0, h: 0, natural: 0 };
const PROPS = ['clientWidth', 'clientHeight', 'scrollWidth', 'scrollHeight'] as const;
const saved = PROPS.map((p) => [p, Object.getOwnPropertyDescriptor(Element.prototype, p)!] as const);
beforeAll(() => {
  const read = { clientWidth: () => box.w, clientHeight: () => box.h, scrollWidth: () => box.w, scrollHeight: () => box.natural };
  for (const p of PROPS) Object.defineProperty(Element.prototype, p, { configurable: true, get: read[p] });
});
afterAll(() => {
  for (const [p, d] of saved) Object.defineProperty(Element.prototype, p, d);
});

const CASES = SCREENS.flatMap((s) => EMERGENCY_WORDING_KINDS.map((kind) => [s.name, kind, s] as [string, EmergencyWordingKind, (typeof SCREENS)[number]]));

it.each(CASES)('%s: the whole %s drill board is on the screen', (_name, kind, s) => {
  const content = systemEmergencyBoardText({ type: kind.toUpperCase(), isDrill: true });
  const natural = s.rows[kind] * s.fontSize * LEADING;
  box = { w: s.w, h: s.h, natural };
  render(
    <WidgetPreview
      widgetType="TEXT"
      width={100}
      height={100}
      live
      config={{ sizeMode: 'absolute', content, fontSize: s.fontSize, fontWeight: 800, color: 'white', alignment: 'center', lineHeight: LEADING }}
    />,
  );
  const p = screen.getByText((_t, el) => el?.tagName === 'P' && el.textContent === content);
  const transform = (p.parentElement as HTMLElement).style.transform;
  const scale = transform ? Number(/scale\(([\d.]+)\)/.exec(transform)![1]) : 1;
  expect(natural * scale).toBeLessThanOrEqual(s.h * 1.004); // the widget ignores a change under 0.4%
  expect(scale).toBeGreaterThan(0.9); // still about the size of the live board
  if (natural <= s.h) expect(scale).toBe(1);
});
