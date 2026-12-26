/**
 * "Practice with a drill" asks the trigger page for DRILL once.
 *
 * The danger on both sides: before, a first practice could go out LIVE (the
 * page opened in LIVE and trusted the person to flip the switch); a request
 * that lingers, or that sits in the address, could turn a later REAL press
 * into a drill. So one navigation carries a random value AND the tab keeps
 * the same value: both must agree, once, within a minute.
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { PRACTICE_HANDOFF_MS, askForPracticeOpen, newPracticeKey, practiceHref, takePracticeOpen } from '../emergency-target';

const KEY = 'venueos.panic.practice';
const at = (href: string) => window.history.replaceState(null, '', href);

beforeEach(() => {
  window.sessionStorage.clear();
  at('/panic?schoolId=lincoln');
});
afterEach(() => jest.restoreAllMocks());

describe('the practice request', () => {
  it('nobody asked: the page opens in LIVE', () => {
    expect(takePracticeOpen()).toBe('none');
  });

  it('is honoured once for the navigation it was made for, and leaves the address', () => {
    const key = newPracticeKey();
    askForPracticeOpen(key, 1_000);
    at(practiceHref('lincoln', key));
    expect(takePracticeOpen(1_500)).toBe('open');
    expect(window.location.pathname + window.location.search).toBe('/panic?schoolId=lincoln');
    expect(window.sessionStorage.getItem(KEY)).toBeNull();
    expect(takePracticeOpen(1_600)).toBe('none');
  });

  it('every request has its own value', () => {
    expect(newPracticeKey()).not.toBe(newPracticeKey());
    expect(newPracticeKey().length).toBeGreaterThanOrEqual(16);
  });

  it('left behind by an interrupted or new-tab navigation: the next plain visit is LIVE, and the request is gone', () => {
    const key = newPracticeKey();
    askForPracticeOpen(key, 1_000);
    expect(takePracticeOpen(1_500)).toBe('none');
    expect(window.sessionStorage.getItem(KEY)).toBeNull();
    at(practiceHref('lincoln', key));
    expect(takePracticeOpen(1_600)).toBe('refused');
  });

  it('an address alone (a bookmark, a shared link, a new tab) is refused, never DRILL', () => {
    at(practiceHref('lincoln', newPracticeKey()));
    expect(takePracticeOpen()).toBe('refused');
    expect(window.location.search).toBe('?schoolId=lincoln');
  });

  it('two values that differ are refused', () => {
    askForPracticeOpen(newPracticeKey(), 1_000);
    at(practiceHref('lincoln', newPracticeKey()));
    expect(takePracticeOpen(1_100)).toBe('refused');
    expect(window.sessionStorage.getItem(KEY)).toBeNull();
  });

  it('an empty value never agrees with an empty value', () => {
    askForPracticeOpen('', 1_000);
    at('/panic?schoolId=lincoln&practice=');
    expect(takePracticeOpen(1_100)).toBe('refused');
  });

  it('still counts at one minute, and no longer after it, nor from the future', () => {
    const open = (asked: number, now: number) => {
      const key = newPracticeKey();
      askForPracticeOpen(key, asked);
      at(practiceHref('lincoln', key));
      return takePracticeOpen(now);
    };
    expect(open(0, PRACTICE_HANDOFF_MS)).toBe('open');
    expect(open(0, PRACTICE_HANDOFF_MS + 1)).toBe('refused');
    expect(open(9_999_999, 5_000)).toBe('refused');
  });

  it('blocked storage: asking does not throw, and the page opens in LIVE and can say so', () => {
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const key = newPracticeKey();
    expect(() => askForPracticeOpen(key)).not.toThrow();
    at(practiceHref('lincoln', key));
    expect(takePracticeOpen()).toBe('refused');
  });
});

describe('where the request may and may not live', () => {
  const read = (rel: string) => readFileSync(join(__dirname, '..', '..', rel), 'utf8');

  it('the trigger page takes its mode from the agreed request only, never from the address', () => {
    const page = read('app/panic/page.tsx');
    expect(page).toContain('useState<EmergencyMode>(DEFAULT_EMERGENCY_MODE)');
    expect(page).toContain("if (asked === 'open') setMode('drill');");
    expect(page).not.toMatch(/searchParams[^\n]*(mode|drill|practice)/i);
    expect(page).not.toMatch(/get\((['"])(mode|drill|practice)\1\)/i);
  });

  it('only session storage holds it: closing the tab forgets it', () => {
    const lib = read('lib/emergency-target.ts');
    expect(lib).not.toMatch(/localStorage/);
    expect(lib).not.toMatch(/document\.cookie/);
  });
});
