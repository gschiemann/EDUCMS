/** The branding preview's sample words fit the customer's kind of business. */
import { render } from '@testing-library/react';
import { VERTICALS } from '@cms/api-types';
import { BrandingLivePreview } from '../BrandingLivePreview';

class NoopResizeObserver { observe() {} unobserve() {} disconnect() {} }
(globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver ??= NoopResizeObserver;

const words = (vertical?: string) =>
  render(<BrandingLivePreview branding={null} vertical={vertical} />).container.textContent || '';
const SCHOOL = /Cafeteria|Gym Entry|East Hallway|Emergency drills/;

it('a school keeps the school words', () => {
  const text = words('K12');
  for (const w of ['Main Lobby', 'East Hallway', 'Gym Entry', 'Cafeteria A', 'Emergency drills']) expect(text).toContain(w);
});

it.each(VERTICALS.filter((v) => v !== 'K12'))('%s sees no school words', (v) => {
  expect(words(v)).not.toMatch(SCHOOL);
});

it('a restaurant sees restaurant words', () => {
  expect(words('RESTAURANT')).toContain('Dining Room');
});

it.each([undefined, 'MUSEUM'])('an unknown kind (%s) gets neutral words', (v) => {
  const text = words(v);
  expect(text).not.toMatch(SCHOOL);
  for (const w of ['Front entrance', 'Lobby', 'Special events']) expect(text).toContain(w);
});
