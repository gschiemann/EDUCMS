/**
 * Preview draws the page the screen draws (owner-reported bugs, 2026-12-12).
 * The player decides with app/player/pageRotation.ts; Preview must use the
 * same functions, not a copy. Four cases where a copy disagreed:
 *   1. Touch off: a start page whose only widgets are shared is not shown.
 *   2. Touch off, after a tap: the next turn continues from the page on the
 *      glass, not from a separate counter.
 *   3. Touch off: a tap that opens a page with no widgets of its own does not
 *      draw it (the start page if populated, else the first populated page).
 *   4. Touch on: a start page that would draw nothing at all, while another
 *      page has content, gives way to the first populated page.
 * Plus: with no pages and Touch off, a tap action is still followed (the
 * player attaches the tap handler to every zone with an action).
 */
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';

jest.mock('next/dynamic', () => () => {
  const Stub = (props: { config?: { content?: string } }) => <span data-widget="true">{props.config?.content ?? ''}</span>;
  return Stub;
});
jest.mock('next-intl', () => ({
  useTranslations: () => Object.assign((key: string, values?: Record<string, unknown>) => (values ? `${key} ${JSON.stringify(values)}` : key), { rich: (key: string) => key }),
}));

import { TemplatePreviewModal } from '../TemplatePreviewModal';
import type { TemplateScene, Zone } from '../types';

class RO { observe() {} unobserve() {} disconnect() {} }
(global as unknown as { ResizeObserver: typeof RO }).ResizeObserver = RO;

const scene = (id: string, name: string, sortOrder: number, isDefault = false): TemplateScene =>
  ({ id, name, sortOrder, isDefault } as TemplateScene);
const text = (id: string, sceneId: string | null, content: string, over: Partial<Zone> = {}): Zone =>
  ({ id, name: id, widgetType: 'TEXT', x: 0, y: 0, width: 10, height: 10, zIndex: 1, sortOrder: 0, defaultConfig: { content }, sceneId, ...over } as Zone);
const goTo = (target: string) => ({ type: 'goto-scene', target }) as Zone['touchAction'];

function open(zones: Zone[], scenes: TemplateScene[], touchEnabled: boolean) {
  return render(
    <TemplatePreviewModal open onClose={() => {}} zones={zones} scenes={scenes} screenWidth={1920} screenHeight={1080} touchEnabled={touchEnabled} />,
  );
}
const shown = () => screen.queryAllByText(/./, { selector: '[data-widget]' }).map((n) => n.textContent);
const tap = (zoneId: string) => fireEvent.click(document.querySelector(`[data-preview-zone="${zoneId}"]`) as Element);

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

const home = scene('home', 'Home', 0, true);
const events = scene('events', 'Events', 1);
const parking = scene('parking', 'Parking', 2);
const empty = scene('empty', 'Empty', 3);

it('1. touch off: a start page with only shared widgets is skipped', () => {
  open([text('footer', null, 'Footer'), text('e', 'events', 'Concert'), text('p', 'parking', 'Lot')], [home, events, parking], false);
  expect(shown()).toEqual(expect.arrayContaining(['Footer', 'Concert']));
  act(() => { jest.advanceTimersByTime(8000); });
  expect(shown()).toContain('Lot');
  act(() => { jest.advanceTimersByTime(8000); });
  expect(shown()).toContain('Concert'); // never the shared-only Home
});

it('2. touch off: after a tap, the next turn continues from the page on the glass', () => {
  open([
    text('h', 'home', 'Admission'), text('to-parking', 'home', 'To parking', { touchAction: goTo('parking') }),
    text('e', 'events', 'Concert'), text('p', 'parking', 'Lot'),
  ], [home, events, parking], false);
  expect(shown()).toContain('Admission');
  tap('to-parking');
  expect(shown()).toContain('Lot');
  act(() => { jest.advanceTimersByTime(8000); });
  // After Parking comes Home (the loop), not Events (a counter still at Home).
  expect(shown()).toContain('Admission');
});

it('3. touch off: a tap to a page with no widgets of its own does not draw it', () => {
  open([
    text('h', 'home', 'Admission'), text('to-empty', 'home', 'To empty', { touchAction: goTo('empty') }),
    text('e', 'events', 'Concert'),
  ], [home, events, empty], false);
  tap('to-empty');
  expect(shown()).toContain('Admission');
  expect(screen.getByText('Home', { selector: '[data-preview-page-name]' })).toBeTruthy();
});

it('4. touch on: a start page that draws nothing gives way to the first populated page', () => {
  open([text('e', 'events', 'Concert')], [home, events], true);
  expect(shown()).toEqual(['Concert']);
  expect(screen.getByText('Events', { selector: '[data-preview-page-name]' })).toBeTruthy();
});

it('no pages, touch off: a tap action is still followed, as on the player', () => {
  open([text('site', null, 'Our site', { touchAction: { type: 'open-url', target: 'https://example.org' } as Zone['touchAction'] })], [], false);
  tap('site');
  expect(document.querySelector('[data-preview-note]')?.textContent).toBe('previewOtherAction');
});
