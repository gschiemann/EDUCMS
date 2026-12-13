/**
 * Three owner-reported bugs in the template editor (2026-12-12).
 *
 * 1. Preview did not match a touch-off screen — tested against the modal in
 *    preview-follows-player-rotation.test.tsx (Preview uses the player's
 *    app/player/pageRotation.ts).
 * 2. Review missed pages that only link to each other: a link counted even
 *    when the page it sits on cannot be reached from the start page.
 * 3. A Button list row that opens nothing got no warning.
 */
import { computeSuggestions } from '../suggestions';
import { reachablePageIds, unreachablePages, zonesAfterPageDelete } from '../pages';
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

  it('a row with a page AND marked "Just a label" is a link: it reaches its page and is not flagged', () => {
    const out = ids([menu([{ label: 'See music', goToPage: 'events', labelOnly: true }]), back], pages);
    expect(out).not.toContain('norow:menu:0');
    expect(out.filter((i) => i.startsWith('unreachable:'))).toEqual([]);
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
