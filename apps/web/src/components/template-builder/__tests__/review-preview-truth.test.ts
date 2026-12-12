/**
 * Three owner-reported bugs in the template editor (2026-12-12).
 *
 * 1. Preview did not match a touch-off screen: the player rotates through the
 *    populated pages on a timer, Preview stayed on the start page.
 *    `playbackPages` / `playbackStartIndex` are Preview's copy of the player's
 *    page rotation (app/player/page.tsx, the "PASSIVE multi-scene auto-advance"
 *    effect).
 * 2. Review missed pages that only link to each other: a link counted even
 *    when the page it sits on cannot be reached from the start page.
 * 3. A Button list row that opens nothing got no warning.
 */
import { computeSuggestions } from '../suggestions';
import {
  PLAYBACK_PAGE_MS, playbackPages, playbackStartIndex, reachablePageIds, unreachablePages, zonesAfterPageDelete,
} from '../pages';
import type { TemplateScene, Zone } from '../types';

const scene = (id: string, name: string, sortOrder: number, isDefault = false): TemplateScene =>
  ({ id, name, sortOrder, isDefault } as TemplateScene);
const zone = (id: string, sceneId: string | null, over: Partial<Zone> = {}): Zone =>
  ({ id, name: id, widgetType: 'TEXT', x: 10, y: 10, width: 30, height: 20, zIndex: 1, sortOrder: 0, defaultConfig: {}, sceneId, ...over } as Zone);
const goTo = (target: string) => ({ type: 'goto-scene', target }) as Zone['touchAction'];
const review = (zones: Zone[], scenes: TemplateScene[], isTouchEnabled = true) =>
  computeSuggestions({ zones, scenes, screenWidth: 1920, screenHeight: 1080, isTouchEnabled });
const ids = (zones: Zone[], scenes: TemplateScene[], isTouchEnabled = true) => review(zones, scenes, isTouchEnabled).map((s) => s.id);

// ── 2. Pages that only link to each other ──────────────────────────────────
describe('Review walks the page links from the start page', () => {
  const home = scene('home', 'Home', 0, true);
  const events = scene('events', 'Events', 1);
  const parking = scene('parking', 'Parking', 2);
  const directions = scene('directions', 'Directions', 3);
  const catering = scene('catering', 'Catering', 4);
  const all = [home, events, parking, directions, catering];
  const linked = [
    zone('to-events', 'home', { widgetType: 'TOUCH_BUTTON', touchAction: goTo('events') }),
    zone('to-home', 'events', { widgetType: 'TOUCH_BUTTON', touchAction: goTo('home') }),
    zone('to-directions', 'parking', { widgetType: 'TOUCH_BUTTON', touchAction: goTo('directions') }),
    zone('to-parking', 'directions', { widgetType: 'TOUCH_BUTTON', touchAction: goTo('parking') }),
    zone('catering-text', 'catering'),
  ];
  const unreachable = (zones: Zone[], scenes: TemplateScene[]) =>
    ids(zones, scenes).filter((i) => i.startsWith('unreachable:')).sort();

  it('flags Parking and Directions as well as Catering', () => {
    expect(unreachable(linked, all)).toEqual(['unreachable:catering', 'unreachable:directions', 'unreachable:parking']);
  });

  it('still flags Parking and Directions once Catering is removed', () => {
    expect(unreachable(linked.filter((z) => z.sceneId !== 'catering'), all.filter((s) => s.id !== 'catering')))
      .toEqual(['unreachable:directions', 'unreachable:parking']);
  });

  it('linking Home to Parking clears both warnings', () => {
    const zones = [...linked.filter((z) => z.sceneId !== 'catering'), zone('home-parking', 'home', { widgetType: 'TOUCH_BUTTON', touchAction: goTo('parking') })];
    expect(unreachable(zones, all.filter((s) => s.id !== 'catering'))).toEqual([]);
  });

  it('a shared (every-page) button reaches its page from the start', () => {
    const zones = [...linked, zone('shared-parking', null, { widgetType: 'TOUCH_BUTTON', touchAction: goTo('parking') })];
    expect(unreachable(zones, all)).toEqual(['unreachable:catering']);
  });

  it('a Button list row and an older row action count — but only on a page visitors reach', () => {
    const viaRows = [
      zone('menu', 'home', { widgetType: 'TOUCH_MENU', defaultConfig: { buttons: [{ label: 'Parking', goToPage: 'parking' }] } }),
      zone('old-menu', 'catering', { widgetType: 'TOUCH_MENU', defaultConfig: { buttons: [{ label: 'Events', action: { type: 'goto-scene', target: 'events' } }] } }),
    ];
    expect(reachablePageIds(all, viaRows)).toEqual(new Set(['home', 'parking']));
  });

  it('a Directory entry, a Floor map pin and a wired kiosk-board button count', () => {
    const zones = [
      zone('dir', 'home', { widgetType: 'DIRECTORY_SEARCH', defaultConfig: { entries: [{ name: 'Gym', goToPage: 'events' }] } }),
      zone('map', 'events', { widgetType: 'FLOOR_MAP', defaultConfig: { pins: [{ label: 'Lot', goToPage: 'parking' }] } }),
      zone('kiosk', 'parking', { widgetType: 'EXTERNAL_HTML', defaultConfig: { actionOverrides: { 'btn-1': { type: 'goto-scene', target: 'directions' } } } }),
    ];
    expect(unreachablePages(all, zones).map((s) => s.id)).toEqual(['catering']);
  });

  it('Back opens no page a visitor could not already reach', () => {
    const zones = [zone('back', 'home', { widgetType: 'TOUCH_POINT', defaultConfig: { variant: 'back' }, touchAction: goTo('__previous__') })];
    expect(unreachablePages([home, events], zones).map((s) => s.id)).toEqual(['events']);
  });

  it('the message says visitors cannot get there, not that no button opens it', () => {
    const hit = review(linked, all).find((s) => s.id === 'unreachable:parking');
    expect(hit?.title).toBe('Visitors can’t reach: Parking');
    expect(hit?.i18n?.title).toBe('reviewUnreachableTitle');
  });

  it('touch off: every populated page plays in turn, so no page is unreachable', () => {
    expect(ids(linked, all, false).filter((i) => i.startsWith('unreachable:'))).toEqual([]);
  });
});

// ── 3. A Button list row that does nothing ─────────────────────────────────
describe('Review names a Button list row that opens nothing', () => {
  const home = scene('home', 'Home', 0, true);
  const events = scene('events', 'Events', 1);
  const pages = [home, events];
  const menu = (buttons: unknown[]) => zone('menu', 'home', { name: 'Main menu', widgetType: 'TOUCH_MENU', defaultConfig: { buttons } });
  const back = zone('back', 'events', { widgetType: 'TOUCH_BUTTON', touchAction: goTo('home') });

  it('"Find food" with no page is flagged by name', () => {
    const out = review([menu([{ label: 'See music', goToPage: 'events' }, { label: 'Find food' }]), back], pages);
    const hit = out.find((s) => s.id === 'norow:menu:1');
    expect(hit).toMatchObject({
      severity: 'warn', zoneId: 'menu', sceneId: 'home',
      title: 'Row does nothing: Main menu › Find food',
      i18n: { title: 'reviewNoRowTitle', detail: 'reviewNoRowBody', values: { name: 'Main menu', row: 'Find food' } },
    });
    expect(out.map((s) => s.id)).not.toContain('norow:menu:0');
  });

  it('a row marked "Just a label" is not flagged', () => {
    expect(ids([menu([{ label: 'See music', goToPage: 'events' }, { label: 'Find food', labelOnly: true }]), back], pages))
      .not.toContain('norow:menu:1');
  });

  it('a row with any other saved action (a web page) is never flagged', () => {
    expect(ids([menu([{ label: 'Site', action: { type: 'url', target: 'https://example.org' } }]), back], pages))
      .not.toContain('norow:menu:0');
  });

  it('a row is flagged again once its page is deleted', () => {
    const before = [menu([{ label: 'See music', goToPage: 'events' }, { label: 'Find food', labelOnly: true }])];
    expect(ids(before, pages)).not.toContain('norow:menu:0');
    const after = zonesAfterPageDelete(before, 'events');
    expect(ids(after, [home])).toContain('norow:menu:0');
  });

  it('a row whose page is gone is reported once, as gone, not also as "does nothing"', () => {
    const out = ids([menu([{ label: 'Gym', goToPage: 'gone' }, { label: 'Find food' }]), back], pages);
    expect(out).toContain('deadrow:menu:0');
    expect(out).toContain('norow:menu:1');
    expect(out).not.toContain('norow:menu:0');
  });
});

// ── 1. The touch-off rotation Preview plays ────────────────────────────────
describe('playbackPages mirrors the player rotation on a touch-off screen', () => {
  const home = scene('home', 'Home', 0, true);
  const events = scene('events', 'Events', 1);
  const empty = scene('empty', 'Empty', 2);

  it('every page with widgets of its own, in order', () => {
    const zones = [zone('a', 'home'), zone('b', 'events'), zone('shared', null)];
    expect(playbackPages([empty, events, home], zones).map((s) => s.id)).toEqual(['home', 'events']);
    expect(PLAYBACK_PAGE_MS).toBe(8000);
  });

  it('shared (every-page) widgets alone never make a page populated — the start page included', () => {
    const zones = [zone('shared', null), zone('b', 'events')];
    const list = playbackPages([home, events], zones);
    expect(list.map((s) => s.id)).toEqual(['events']);
    expect(playbackStartIndex(list, [home, events])).toBe(0);
  });

  it('starts on the start page when it is populated', () => {
    const list = playbackPages([home, events], [zone('a', 'home'), zone('b', 'events')]);
    expect(playbackStartIndex(list, [home, events])).toBe(0);
  });

  it('an empty start page: starts on the first populated page', () => {
    const list = playbackPages([home, events, empty], [zone('b', 'events'), zone('c', 'empty')]);
    expect(list.map((s) => s.id)).toEqual(['events', 'empty']);
    expect(playbackStartIndex(list, [home, events, empty])).toBe(0);
  });

  it('a populated start page that is not first in order is where it starts', () => {
    const start = scene('late', 'Late', 5, true);
    const first = scene('first', 'First', 0);
    const list = playbackPages([first, start], [zone('a', 'first'), zone('b', 'late')]);
    expect(list.map((s) => s.id)).toEqual(['first', 'late']);
    expect(playbackStartIndex(list, [first, start])).toBe(1);
  });
});
