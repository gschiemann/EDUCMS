import {
  PAGE_ROTATION_MS,
  nextRotationPage,
  playablePages,
  reconcilePageNav,
  reconcileRequestedPage,
  resolveActivePage,
  rotationKey,
  type PageZone,
} from '../pageRotation';
import type { PageRef } from '../touchPageHistory';

// Owner-reported bugs with multi-page templates on the player (2026-12-12).
const HOME: PageRef = { id: 'home', isDefault: true, sortOrder: 0 };
const EVENTS: PageRef = { id: 'events', sortOrder: 1 };
const MENU: PageRef = { id: 'menu', sortOrder: 2 };
const FOOTER: PageZone = { sceneId: null };
const on = (id: string): PageZone => ({ sceneId: id });

const active = (pages: PageRef[], zones: PageZone[], requested: string | null, isTouch: boolean) =>
  resolveActivePage({ pages, zones, requested, isTouch });

/** Run the rotation the way the player's timer does, from `requested`, `n` ticks. */
function walk(pages: PageRef[], zones: PageZone[], requested: string | null, n: number): Array<string | null> {
  const seen: Array<string | null> = [active(pages, zones, requested, false)];
  let req = requested;
  for (let i = 0; i < n; i++) {
    req = nextRotationPage({ pages, zones, requested: req, isTouch: false }) ?? req;
    seen.push(active(pages, zones, req, false));
  }
  return seen;
}

describe('playablePages', () => {
  it('keeps pages with zones of their own, in sort order (list order among equals)', () => {
    const pages = [{ id: 'c', sortOrder: 2 }, { id: 'a', sortOrder: 0 }, { id: 'b1', sortOrder: 1 }, { id: 'b2', sortOrder: 1 }];
    expect(playablePages(pages, [on('c'), on('a'), on('b2'), on('b1')])).toEqual(['a', 'b1', 'b2', 'c']);
  });
  it('a shared zone alone does not make a page populated', () => {
    expect(playablePages([HOME, EVENTS], [FOOTER, on('events')])).toEqual(['events']);
  });
  it('tolerates missing lists and junk entries', () => {
    expect(playablePages(undefined, undefined)).toEqual([]);
    const junkPages = [null, { id: '' }, EVENTS] as unknown as PageRef[];
    const junkZones = [null, on('events')] as unknown as PageZone[];
    expect(playablePages(junkPages, junkZones)).toEqual(['events']);
  });
});

describe('resolveActivePage — touch off', () => {
  it('no pages (legacy board): null, every zone is drawn', () => {
    expect(active([], [FOOTER], null, false)).toBeNull();
  });
  it('zero populated pages: the start page (its shared zones)', () => {
    expect(active([HOME, EVENTS], [], null, false)).toBe('home');
    expect(active([HOME, EVENTS], [FOOTER], null, false)).toBe('home');
  });
  it('bug 1: empty start page, one populated page — the populated page, not the blank start page', () => {
    expect(active([HOME, EVENTS], [on('events')], null, false)).toBe('events');
  });
  it('bug 1 with a shared footer: still the populated page', () => {
    expect(active([HOME, EVENTS], [on('events'), FOOTER], null, false)).toBe('events');
  });
  it('one populated page that is the start page', () => {
    expect(active([HOME, EVENTS], [on('home')], null, false)).toBe('home');
  });
  it('two populated pages: the start page first', () => {
    expect(active([HOME, EVENTS], [on('home'), on('events')], null, false)).toBe('home');
  });
  it('keeps a requested populated page; ignores a requested empty page', () => {
    expect(active([HOME, EVENTS], [on('home'), on('events')], 'events', false)).toBe('events');
    expect(active([HOME, EVENTS], [on('home')], 'events', false)).toBe('home');
  });
  it('the start page was deleted: the first populated page', () => {
    const pages = [EVENTS, MENU];
    expect(active(pages, [on('menu')], null, false)).toBe('menu');
    expect(active(pages, [on('events'), on('menu')], 'home', false)).toBe('events');
  });
  it('a requested page id from a deleted page or another template is ignored', () => {
    expect(active([HOME, EVENTS], [on('events')], 'gone', false)).toBe('events');
  });
});

describe('resolveActivePage — touch on', () => {
  it('the start page when nothing was asked for', () => {
    expect(active([HOME, EVENTS], [on('home'), on('events')], null, true)).toBe('home');
  });
  it('keeps the visitor\'s page while it exists, even an empty one (the empty-page notice covers it)', () => {
    expect(active([HOME, EVENTS], [on('home')], 'events', true)).toBe('events');
  });
  it('bug 2: the visitor\'s page is gone — the start page, with or without shared widgets', () => {
    expect(active([HOME], [on('home'), FOOTER], 'events', true)).toBe('home');
    expect(active([HOME], [on('home')], 'events', true)).toBe('home');
  });
  it('a start page with only shared zones (a nav bar) is a real start page on a kiosk', () => {
    expect(active([HOME, EVENTS], [FOOTER, on('events')], null, true)).toBe('home');
  });
  it('a start page that would draw nothing at all, while another page has content: that page', () => {
    expect(active([HOME, EVENTS], [on('events')], null, true)).toBe('events');
  });
  it('nothing anywhere: the start page', () => {
    expect(active([HOME, EVENTS], [], null, true)).toBe('home');
  });
});

describe('nextRotationPage / rotationKey', () => {
  it('no timer for touch, zero or one populated page', () => {
    expect(rotationKey([HOME, EVENTS], [on('home'), on('events')], true)).toBe('');
    expect(rotationKey([HOME, EVENTS], [], false)).toBe('');
    expect(rotationKey([HOME, EVENTS], [on('events'), FOOTER], false)).toBe('');
    expect(nextRotationPage({ pages: [HOME, EVENTS], zones: [on('events')], requested: null, isTouch: false })).toBeNull();
    expect(nextRotationPage({ pages: [HOME, EVENTS], zones: [on('home'), on('events')], requested: null, isTouch: true })).toBeNull();
  });
  it('two populated pages rotate start → other → start', () => {
    expect(walk([HOME, EVENTS], [on('home'), on('events')], null, 4)).toEqual(['home', 'events', 'home', 'events', 'home']);
  });
  it('three pages with an empty one in the middle: the empty one is never shown', () => {
    expect(walk([HOME, EVENTS, MENU], [on('home'), on('menu'), FOOTER], null, 3)).toEqual(['home', 'menu', 'home', 'menu']);
  });
  it('an empty start page with two populated pages rotates the populated ones only', () => {
    expect(walk([HOME, EVENTS, MENU], [on('events'), on('menu')], null, 3)).toEqual(['events', 'menu', 'events', 'menu']);
  });
  it('bug 3: one → two pages changes the key (the timer is set up again)', () => {
    const before = rotationKey([HOME], [on('home')], false);
    const after = rotationKey([HOME, EVENTS], [on('home'), on('events')], false);
    expect(before).toBe('');
    expect(after).not.toBe('');
  });
  it('two → one page clears the key (the timer stops), and the board stays on the remaining page', () => {
    expect(rotationKey([HOME], [on('home')], false)).toBe('');
    // The timer had moved to Events; Events is gone: Home, never blank.
    expect(active([HOME], [on('home')], 'events', false)).toBe('home');
  });
  it('a revision that only edits a page keeps the key (no restart, no duplicate timer)', () => {
    const a = rotationKey([HOME, EVENTS], [on('home'), on('events')], false);
    const b = rotationKey([HOME, EVENTS], [on('home'), on('events'), on('events'), FOOTER], false);
    expect(a).toBe(b);
  });
  it('reordering changes the key and the order; the walk continues from the page on the glass', () => {
    const reordered = [{ ...HOME, sortOrder: 5 }, EVENTS, MENU];
    const zones = [on('home'), on('events'), on('menu')];
    expect(rotationKey(reordered, zones, false)).not.toBe(rotationKey([HOME, EVENTS, MENU], zones, false));
    expect(playablePages(reordered, zones)).toEqual(['events', 'menu', 'home']);
    expect(nextRotationPage({ pages: reordered, zones, requested: 'menu', isTouch: false })).toBe('home');
  });
  it('a removed page the timer was on: the walk continues from what is drawn, never a blank tick', () => {
    const pages = [HOME, MENU];
    const zones = [on('home'), on('menu')];
    // `events` was requested, then removed: Home is drawn, next is Menu.
    expect(active(pages, zones, 'events', false)).toBe('home');
    expect(nextRotationPage({ pages, zones, requested: 'events', isTouch: false })).toBe('menu');
  });
  it('a start-page change changes the key', () => {
    const zones = [on('home'), on('events')];
    expect(rotationKey([HOME, EVENTS], zones, false))
      .not.toBe(rotationKey([{ ...HOME, isDefault: false }, { ...EVENTS, isDefault: true }], zones, false));
  });
  it('about 8 s a page', () => {
    expect(PAGE_ROTATION_MS).toBe(8000);
  });
});

describe('reconcilePageNav / reconcileRequestedPage', () => {
  it('bug 2: the visitor\'s page is gone — the start page, history cleared', () => {
    expect(reconcilePageNav({ current: 'events', history: ['menu'] }, [HOME, MENU])).toEqual({ current: null, history: [] });
    expect(reconcileRequestedPage('events', [HOME])).toBeNull();
  });
  it('a page that still exists keeps the visit; removed pages leave the Back history', () => {
    expect(reconcilePageNav({ current: 'menu', history: ['events', 'home'] }, [HOME, MENU])).toEqual({ current: 'menu', history: ['home'] });
    expect(reconcileRequestedPage('menu', [HOME, MENU])).toBe('menu');
  });
  it('returns the same walk when nothing changed', () => {
    const nav = { current: 'events', history: ['home'] };
    expect(reconcilePageNav(nav, [HOME, EVENTS])).toBe(nav);
  });
  it('the start page (null) stays the start page', () => {
    expect(reconcilePageNav({ current: null, history: [] }, [HOME])).toEqual({ current: null, history: [] });
    expect(reconcileRequestedPage(null, [HOME])).toBeNull();
    expect(reconcileRequestedPage(undefined, undefined)).toBeNull();
  });
});
