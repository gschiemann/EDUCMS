/**
 * Page links kept inside the Directory search (`entries[].goToPage`) and the
 * Floor map (`pins[].goToPage`) are page links like a Button list row's: a
 * page delete names and clears them, and "Save as copy" points them at the
 * copy's own pages. Before this, a deleted page left the row or pin pointing
 * at nothing, and a copy kept links to the source board's pages.
 *
 * Also: dropping any of the four working touch widgets turns touch on for
 * the board, so the visitor's language / accessibility choice is reset by the
 * player's touch idle return (which only runs on a touch board).
 */
import {
  configPageLinks, configWithoutPageLinks, configWithPageLinksRemapped, touchActionRemapped,
  zonesAfterPageDelete, zonesLinkingTo,
} from '../pages';
import { useBuilderStore } from '../useBuilderStore';
import { resolveDropSize } from '../drop-sizes';
import type { TemplateScene, Zone } from '../types';

const scene = (id: string, name: string, sortOrder: number, isDefault = false): TemplateScene =>
  ({ id, templateId: 't', name, sortOrder, isDefault });
const zone = (id: string, sceneId: string | null, extra: Partial<Zone> = {}): Zone =>
  ({ id, name: id, widgetType: 'TEXT', x: 10, y: 10, width: 30, height: 10, zIndex: 1, sortOrder: 0, sceneId, ...extra });
const META = { name: 'T', description: '', screenWidth: 1080, screenHeight: 1920, bgColor: '', bgGradient: '', bgImage: '' };

const directory = zone('dir', 'home', { widgetType: 'TOUCH_POINT', defaultConfig: { variant: 'directory-search', entries: [
  { name: 'Dr. Park', department: 'Pediatrics', goToPage: 'peds' },
  { name: 'Dr. Chen', department: 'Cardiology', goToPage: 'cardio', directions: 'Floor 4' },
  { name: 'Gift shop', directions: 'Lobby', goToPage: '' },
] } });
const floorMap = zone('map', 'home', { widgetType: 'TOUCH_POINT', defaultConfig: { variant: 'wayfinding-floor-map', mapImageUrl: 'https://x/map.png', pins: [
  { label: 'Pediatrics', x: 20, y: 30, goToPage: 'peds' },
  { label: 'Cafe', x: 60, y: 70 },
] } });

describe('Directory search and Floor map page links', () => {
  it('are listed as page links, named by the entry or pin', () => {
    expect(configPageLinks(directory.defaultConfig)).toEqual([
      { target: 'peds', row: 0, label: 'Dr. Park' },
      { target: 'cardio', row: 1, label: 'Dr. Chen' },
    ]);
    expect(configPageLinks(floorMap.defaultConfig)).toEqual([{ target: 'peds', row: 0, label: 'Pediatrics' }]);
  });

  it('the delete dialog finds them', () => {
    expect(zonesLinkingTo([directory, floorMap], 'peds').map((z) => z.id)).toEqual(['dir', 'map']);
    expect(zonesLinkingTo([directory, floorMap], 'cardio').map((z) => z.id)).toEqual(['dir']);
  });

  it('a page delete clears them and keeps everything else about the entry or pin', () => {
    const after = zonesAfterPageDelete([directory, floorMap], 'peds');
    expect(after.find((z) => z.id === 'dir')?.defaultConfig).toEqual({ variant: 'directory-search', entries: [
      { name: 'Dr. Park', department: 'Pediatrics' },
      { name: 'Dr. Chen', department: 'Cardiology', goToPage: 'cardio', directions: 'Floor 4' },
      { name: 'Gift shop', directions: 'Lobby', goToPage: '' },
    ] });
    expect(after.find((z) => z.id === 'map')?.defaultConfig).toEqual({ variant: 'wayfinding-floor-map', mapImageUrl: 'https://x/map.png', pins: [
      { label: 'Pediatrics', x: 20, y: 30 },
      { label: 'Cafe', x: 60, y: 70 },
    ] });
    // Not mutated; untouched config is the same object.
    expect((directory.defaultConfig as { entries: Array<{ goToPage?: string }> }).entries[0].goToPage).toBe('peds');
    expect(configWithoutPageLinks(floorMap.defaultConfig, 'cardio')).toBe(floorMap.defaultConfig);
  });

  it('the store clears them when the page goes', () => {
    useBuilderStore.getState().init({
      id: 'tpl', isSystem: false, zones: [directory, floorMap], meta: META as never, isTouchEnabled: true,
      scenes: [scene('home', 'Home', 0, true), scene('peds', 'Pediatrics', 1), scene('cardio', 'Cardiology', 2)],
    });
    useBuilderStore.getState().removePage('peds');
    const zones = useBuilderStore.getState().zones;
    expect(configPageLinks(zones.find((z) => z.id === 'dir')?.defaultConfig).map((l) => l.target)).toEqual(['cardio']);
    expect(configPageLinks(zones.find((z) => z.id === 'map')?.defaultConfig)).toEqual([]);
  });
});

describe('Save as copy points every page link at the copy\'s own pages', () => {
  const ids = new Map([['home', 'home-2'], ['peds', 'peds-2'], ['cardio', 'cardio-2']]);

  it('Directory search entries and Floor map pins', () => {
    expect(configPageLinks(configWithPageLinksRemapped(directory.defaultConfig, ids)).map((l) => l.target)).toEqual(['peds-2', 'cardio-2']);
    expect(configPageLinks(configWithPageLinksRemapped(floorMap.defaultConfig, ids)).map((l) => l.target)).toEqual(['peds-2']);
  });

  it('Button list rows and an older Button\'s own action, as well', () => {
    const menu = { gap: 8, buttons: [
      { label: 'Peds', goToPage: 'peds' },
      { label: 'Old', action: { type: 'goto-scene', target: 'cardio' } },
      { label: 'Site', action: { type: 'url', target: 'https://example.com' } },
    ] };
    expect(configWithPageLinksRemapped(menu, ids)).toEqual({ gap: 8, buttons: [
      { label: 'Peds', goToPage: 'peds-2' },
      { label: 'Old', action: { type: 'goto-scene', target: 'cardio-2' } },
      { label: 'Site', action: { type: 'url', target: 'https://example.com' } },
    ] });
    expect(configWithPageLinksRemapped({ label: 'Go', action: { type: 'goto-scene', target: 'home' } }, ids))
      .toEqual({ label: 'Go', action: { type: 'goto-scene', target: 'home-2' } });
  });

  it('a link to a page the copy does not have is cleared, never left pointing at the source board', () => {
    const cfg = { entries: [{ name: 'A', goToPage: 'elsewhere' }] };
    expect(configWithPageLinksRemapped(cfg, ids)).toEqual({ entries: [{ name: 'A' }] });
    // Nothing to change: the same object back.
    const plain = { entries: [{ name: 'B', goToPage: '' }] };
    expect(configWithPageLinksRemapped(plain, ids)).toBe(plain);
  });

  it('the Back sentinel is not a page id: delete and copy both leave it alone', () => {
    const cfg = { pins: [{ label: 'Back', goToPage: '__previous__' }], buttons: [{ label: 'Back', action: { type: 'goto-scene', target: '__previous__' } }] };
    expect(configWithPageLinksRemapped(cfg, ids)).toBe(cfg);
    expect(configWithoutPageLinks(cfg, '__previous__')).toBe(cfg);
    const back = { type: 'goto-scene', target: '__previous__' };
    expect(touchActionRemapped(back, ids)).toBe(back);
  });

  it('a padded id is the same page, as the widgets read it (trimmed), on delete and on copy', () => {
    const cfg = { entries: [{ name: 'A', goToPage: ' peds ' }] };
    expect(configWithPageLinksRemapped(cfg, ids)).toEqual({ entries: [{ name: 'A', goToPage: 'peds-2' }] });
    expect(configWithoutPageLinks(cfg, 'peds')).toEqual({ entries: [{ name: 'A' }] });
    expect(configPageLinks(cfg)).toEqual([{ target: 'peds', row: 0, label: 'A' }]);
  });

  it('the zone\'s own Go to page is remapped the same way', () => {
    expect(touchActionRemapped({ type: 'goto-scene', target: 'peds' }, ids)).toEqual({ type: 'goto-scene', target: 'peds-2' });
    expect(touchActionRemapped({ type: 'goto-scene', target: 'gone' }, ids)).toBeNull();
    const web = { type: 'open-url', target: 'https://example.com' };
    expect(touchActionRemapped(web, ids)).toBe(web);
    expect(touchActionRemapped(null, ids)).toBeNull();
  });
});

describe('the four working touch widgets turn touch on when added', () => {
  it.each(['directory-search', 'language-picker', 'accessibility-tray', 'wayfinding-floor-map'])('%s, dropped on a board with touch off', (variant) => {
    useBuilderStore.getState().init({ id: 'tpl', isSystem: false, zones: [zone('t', null)], meta: META as never, isTouchEnabled: false, scenes: [] });
    // The palette tile is a TOUCH_POINT variant (variants-register, "Touch & Engage").
    useBuilderStore.getState().addZone('TOUCH_POINT', undefined, resolveDropSize('TOUCH_POINT', variant));
    expect(useBuilderStore.getState().isTouchEnabled).toBe(true);
  });

  it.each(['directory-search', 'language-picker', 'accessibility-tray', 'wayfinding-floor-map'])('%s, filling the blank placeholder', (variant) => {
    useBuilderStore.getState().init({ id: 'tpl', isSystem: false, zones: [zone('blank', null, { widgetType: 'EMPTY' })], meta: META as never, isTouchEnabled: false, scenes: [] });
    useBuilderStore.getState().setZoneWidget('blank', 'TOUCH_POINT', variant, { variant });
    expect(useBuilderStore.getState().isTouchEnabled).toBe(true);
  });
});
