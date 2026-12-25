import {
  PREVIOUS_PAGE,
  PAGE_HISTORY_LIMIT,
  EMPTY_PAGE_NAV,
  navigatePage,
  resetPageNav,
  startPageId,
  stillThereLeadMs,
  tapTargetForZone,
  type PageNav,
} from '../touchPageHistory';

const pages = [
  { id: 'home', isDefault: true, sortOrder: 0 },
  { id: 'menu', isDefault: false, sortOrder: 1 },
  { id: 'item', isDefault: false, sortOrder: 2 },
  { id: 'map', isDefault: false, sortOrder: 3 },
];

function walk(steps: string[], from: PageNav = EMPTY_PAGE_NAV): PageNav {
  return steps.reduce((nav, step) => navigatePage(nav, step, pages).nav, from);
}

describe('startPageId', () => {
  it('is the default page, else the first by sort order, else null', () => {
    expect(startPageId(pages)).toBe('home');
    expect(startPageId([{ id: 'b', sortOrder: 2 }, { id: 'a', sortOrder: 1 }])).toBe('a');
    expect(startPageId([])).toBeNull();
    expect(startPageId(null)).toBeNull();
  });
});

describe('navigatePage — Back is the previous page', () => {
  it('Back goes to the page the visitor came from, not the start page', () => {
    const nav = walk(['menu', 'item']);
    expect(nav).toEqual({ current: 'item', history: ['home', 'menu'] });
    const back = navigatePage(nav, PREVIOUS_PAGE, pages);
    expect(back.outcome).toBe('moved');
    expect(back.nav.current).toBe('menu');
  });

  it('Back walks the whole history, then lands on the start page', () => {
    const nav = walk(['menu', 'item', 'map', PREVIOUS_PAGE, PREVIOUS_PAGE]);
    expect(nav.current).toBe('menu');
    const home = walk([PREVIOUS_PAGE], nav);
    expect(home).toEqual({ current: null, history: [] });
  });

  it('Back with no history falls back to the start page', () => {
    const r = navigatePage({ current: 'map', history: [] }, PREVIOUS_PAGE, pages);
    expect(r).toEqual({ nav: { current: null, history: [] }, outcome: 'moved' });
  });

  it('Back on the start page does nothing', () => {
    expect(navigatePage(EMPTY_PAGE_NAV, PREVIOUS_PAGE, pages).outcome).toBe('same');
  });

  it('opening the start page (Home) starts the visit over', () => {
    const nav = walk(['menu', 'item', 'home']);
    expect(nav).toEqual({ current: null, history: [] });
    expect(navigatePage(nav, PREVIOUS_PAGE, pages).outcome).toBe('same');
  });

  it('re-opening the page on the glass adds no history', () => {
    const nav = walk(['menu']);
    const again = navigatePage(nav, 'menu', pages);
    expect(again.outcome).toBe('same');
    expect(again.nav).toBe(nav);
  });

  it('skips history entries for pages the template no longer has', () => {
    const r = navigatePage({ current: 'item', history: ['home', 'gone'] }, PREVIOUS_PAGE, pages);
    expect(r.nav).toEqual({ current: null, history: [] });
  });

  it('caps the history', () => {
    const steps: string[] = [];
    for (let i = 0; i < PAGE_HISTORY_LIMIT * 3; i++) steps.push(i % 2 ? 'menu' : 'item');
    expect(walk(steps).history.length).toBeLessThanOrEqual(PAGE_HISTORY_LIMIT);
  });

  it('the idle return clears the history', () => {
    expect(resetPageNav()).toEqual({ current: null, history: [] });
  });
});

describe('navigatePage — an unknown page id is ignored safely', () => {
  it('stays put and says unknown', () => {
    const nav = walk(['menu']);
    for (const bad of ['deleted-page', '', null, undefined, 42, { id: 'menu' }]) {
      const r = navigatePage(nav, bad, pages);
      expect(r.outcome).toBe('unknown');
      expect(r.nav).toBe(nav);
    }
  });

  it('a template with no pages ignores every page id', () => {
    expect(navigatePage(EMPTY_PAGE_NAV, 'anything', []).outcome).toBe('unknown');
    expect(navigatePage(EMPTY_PAGE_NAV, PREVIOUS_PAGE, []).outcome).toBe('same');
  });
});

describe('tapTargetForZone', () => {
  const toStart = { type: 'goto-scene', target: 'home' };
  it('a Back tile linked to the start page goes back', () => {
    expect(tapTargetForZone(toStart, { variant: 'back' }, pages)).toBe(PREVIOUS_PAGE);
    expect(tapTargetForZone(toStart, { variant: 'touch-back' }, pages)).toBe(PREVIOUS_PAGE);
  });
  it('a Back tile pointed at another page keeps it; Home stays Home', () => {
    expect(tapTargetForZone({ type: 'goto-scene', target: 'map' }, { variant: 'back' }, pages)).toBe('map');
    expect(tapTargetForZone(toStart, { variant: 'home' }, pages)).toBe('home');
    expect(tapTargetForZone(toStart, null, pages)).toBe('home');
  });
});

describe('stillThereLeadMs', () => {
  it('warns 10 s before a 60 s idle return', () => {
    expect(stillThereLeadMs(60_000)).toBe(10_000);
  });
  it('scales down for short idle returns and is off below 15 s', () => {
    expect(stillThereLeadMs(20_000)).toBe(5_000);
    expect(stillThereLeadMs(10_000)).toBe(0);
    expect(stillThereLeadMs(Number.NaN)).toBe(0);
  });
});
