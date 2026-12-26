import { notificationHref } from '../notificationHref';

describe('the address a notification opens', () => {
  it('a decision sent before 2026-12-26 opens the submission, not a page that never existed', () => {
    expect(notificationHref('/submissions/3f2a-9', 'cafe')).toBe('/cafe/reviews?id=3f2a-9');
  });

  it('every other link stays as it came: inside the place, or outside the app', () => {
    expect(notificationHref('/reviews?id=s1', 'cafe')).toBe('/cafe/reviews?id=s1');
    expect(notificationHref('/screens', 'cafe')).toBe('/cafe/screens');
    expect(notificationHref('/screens', null)).toBe('/screens');
    expect(notificationHref('https://railway.com/dashboard', 'cafe')).toBe('https://railway.com/dashboard');
  });
});
