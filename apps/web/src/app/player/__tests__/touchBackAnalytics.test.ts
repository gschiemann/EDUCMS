/**
 * Back tiles in touch analytics. A Back tap carries the goto-scene target
 * "__previous__"; shipped as is, every Back in the report reads the same
 * literal, with no page. The player now sends the page Back opens (it knows
 * the visitor's walk at the moment of the tap), and keeps "__previous__"
 * only when no page is known (a template with no pages).
 */
import * as fs from 'fs';
import * as path from 'path';
import { EMPTY_PAGE_NAV, PREVIOUS_PAGE, analyticsTargetFor, navigatePage, type PageNav } from '../touchPageHistory';

const pages = [
  { id: 'home', isDefault: true, sortOrder: 0 },
  { id: 'menu', sortOrder: 1 },
  { id: 'item', sortOrder: 2 },
];
const walk = (steps: string[]): PageNav => steps.reduce((n, s) => navigatePage(n, s, pages).nav, EMPTY_PAGE_NAV);

describe('analyticsTargetFor', () => {
  it('Back reports the page it opens', () => {
    expect(analyticsTargetFor('goto-scene', PREVIOUS_PAGE, walk(['menu', 'item']), pages)).toBe('menu');
    expect(analyticsTargetFor('goto-scene', PREVIOUS_PAGE, walk(['menu']), pages)).toBe('home');
    expect(analyticsTargetFor('goto-scene', PREVIOUS_PAGE, EMPTY_PAGE_NAV, pages)).toBe('home');
  });
  it('keeps the literal when the template has no pages', () => {
    expect(analyticsTargetFor('goto-scene', PREVIOUS_PAGE, EMPTY_PAGE_NAV, [])).toBe(PREVIOUS_PAGE);
  });
  it('leaves every other target alone', () => {
    expect(analyticsTargetFor('goto-scene', 'item', EMPTY_PAGE_NAV, pages)).toBe('item');
    expect(analyticsTargetFor('open-url', 'https://x', EMPTY_PAGE_NAV, pages)).toBe('https://x');
    expect(analyticsTargetFor(undefined, undefined, EMPTY_PAGE_NAV, pages)).toBeUndefined();
  });
});

it('the player analytics queue reports through it, before the walk moves', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'page.tsx'), 'utf8');
  const start = src.indexOf('// Phase D5 — touch analytics shipping.');
  const body = src.slice(start, src.indexOf("window.addEventListener('edu:touch-action', onTouchAction as EventListener);", start));
  expect(body).toContain('actionTarget: analyticsTargetFor(detail.type, detail.target, pageNavRef.current,');
});
