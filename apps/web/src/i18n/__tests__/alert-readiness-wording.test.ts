/**
 * Six alert types exist and each has a standard message. The readiness check
 * grades only the types an industry needs (three for a gym), so its sentence
 * must never read as if there were three.
 */
import { createTestTranslator } from '../../../test-mocks/next-intl';

const t = createTestTranslator('emergencyReadiness.detail');

it('never counts three alert types as all of them', () => {
  expect(t('content_allStandard', { own: 0, total: 3 })).toBe('Every alert type is ready. Types without your own picture or video show a standard message.');
  expect(t('content_allOwn', { own: 3, total: 3 })).toMatch(/^The 3 alert types checked for your industry/);
  expect(t('content_someStandard', { own: 1, total: 3 })).toMatch(/^1 of the 3 alert types checked for your industry/);
  expect(t('content_allOwn', { own: 6, total: 6 })).toBe('All 6 alert types use your own picture or video.');
  expect(t('content_someStandard', { own: 4, total: 6 })).toBe('4 of 6 alert types use your own picture or video; the others show their standard message.');
});
