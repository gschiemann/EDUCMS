import { readFileSync } from 'fs';
import { join } from 'path';
import en from '@/i18n/messages/en.json';
import es from '@/i18n/messages/es.json';
import zh from '@/i18n/messages/zh.json';

/**
 * The New webhook form offers only events the API delivers. Nothing sends
 * `emergency.cleared`, so it is not offered (the API also refuses it); a
 * webhook saved earlier with it still lists it, marked as not delivered.
 *
 * Page modules cannot export helpers (Next.js page export rules), so this
 * reads the offered-event list from the source.
 */
const source = readFileSync(join(__dirname, '..', 'page.tsx'), 'utf8');

function offeredEvents(): string[] {
  const start = source.indexOf('const ALLOWED_WEBHOOK_EVENTS');
  const end = source.indexOf('] as const;', start);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  const block = source.slice(start, end);
  return [...block.matchAll(/value:\s*'([^']+)'/g)].map((m) => m[1]);
}

describe('Developer settings webhook events', () => {
  it('offers emergency.triggered and not emergency.cleared', () => {
    expect(offeredEvents()).toEqual(['emergency.triggered']);
  });

  it('marks a saved emergency.cleared subscription as not delivered, in en, es and zh', () => {
    expect(source).toMatch(/settings\.cc\.developer\.eventNotDelivered/);
    for (const catalog of [en, es, zh] as any[]) {
      const v = catalog.settings.cc.developer.eventNotDelivered;
      expect(typeof v).toBe('string');
      expect(v.trim()).not.toBe('');
    }
  });
});
