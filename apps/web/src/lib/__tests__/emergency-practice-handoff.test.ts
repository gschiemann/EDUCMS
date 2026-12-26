/**
 * "Practice with a drill" asks the trigger page for DRILL once.
 *
 * The danger on both sides: before, a first practice could go out LIVE (the
 * page opened in LIVE and trusted the person to flip the switch); a request
 * that lingers, or that sits in the address, could turn a later REAL press
 * into a drill. So: taken once, within a minute, and never in the URL.
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { PRACTICE_HANDOFF_MS, askForPracticeOpen, takePracticeOpen } from '../emergency-target';

const KEY = 'venueos.panic.practice';

beforeEach(() => window.sessionStorage.clear());
afterEach(() => jest.restoreAllMocks());

describe('the practice request', () => {
  it('nobody asked: the page opens in LIVE', () => {
    expect(takePracticeOpen()).toBe(false);
  });

  it('is honoured once, then it is gone', () => {
    askForPracticeOpen(1_000);
    expect(takePracticeOpen(1_500)).toBe(true);
    expect(takePracticeOpen(1_600)).toBe(false);
    expect(window.sessionStorage.getItem(KEY)).toBeNull();
  });

  it('still counts at one minute, and no longer after it', () => {
    askForPracticeOpen(0);
    expect(takePracticeOpen(PRACTICE_HANDOFF_MS)).toBe(true);
    askForPracticeOpen(0);
    expect(takePracticeOpen(PRACTICE_HANDOFF_MS + 1)).toBe(false);
  });

  it('a late request is removed, not kept for the next visit', () => {
    askForPracticeOpen(0);
    expect(takePracticeOpen(PRACTICE_HANDOFF_MS + 1)).toBe(false);
    expect(window.sessionStorage.getItem(KEY)).toBeNull();
    expect(takePracticeOpen(PRACTICE_HANDOFF_MS + 2)).toBe(false);
  });

  it.each([['from the future', '9999999999999'], ['not a number', 'yes'], ['empty', ''], ['a space', ' ']])(
    'a value that is %s opens in LIVE',
    (_name, value) => {
      window.sessionStorage.setItem(KEY, value);
      expect(takePracticeOpen(5_000)).toBe(false);
      expect(window.sessionStorage.getItem(KEY)).toBeNull();
    },
  );

  it('blocked storage: asking does not throw and the page opens in LIVE', () => {
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(() => askForPracticeOpen()).not.toThrow();
    expect(takePracticeOpen()).toBe(false);
  });
});

describe('where the request may and may not live', () => {
  const read = (rel: string) => readFileSync(join(__dirname, '..', '..', rel), 'utf8');

  it('the practice link keeps the plain address: nothing bookmarkable opens in DRILL', () => {
    const settings = read('app/[schoolId]/settings/emergency/page.tsx');
    expect(settings).toContain('href={`/panic?schoolId=${encodeURIComponent(schoolId)}`}');
    expect(settings).not.toMatch(/panic\?[^`'"]*(mode|drill|practice)=/i);
  });

  it('the trigger page takes its mode from the request only, never from the address', () => {
    const page = read('app/panic/page.tsx');
    expect(page).toContain('useState<EmergencyMode>(DEFAULT_EMERGENCY_MODE)');
    expect(page).toContain("if (takePracticeOpen()) setMode('drill');");
    expect(page).not.toMatch(/searchParams[^\n]*(mode|drill|practice)/i);
    expect(page).not.toMatch(/get\((['"])(mode|drill|practice)\1\)/i);
  });

  it('only session storage holds it: closing the tab forgets it', () => {
    const lib = read('lib/emergency-target.ts');
    expect(lib).not.toMatch(/localStorage/);
    expect(lib).not.toMatch(/document\.cookie/);
  });
});
