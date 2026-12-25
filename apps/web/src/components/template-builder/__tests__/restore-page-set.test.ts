/**
 * 2026-12-13 — a version restore can now change WHICH pages a design has (it
 * removes pages the version did not have and makes the ones it did under new
 * ids). Pages are saved the moment they change and Undo cannot bring one
 * back, so two rules follow, pinned here on the store and the page fitter:
 *
 *   - a replacement that changes the set of page ids starts a fresh undo
 *     history: no step is left that could put a widget on a page that is gone;
 *   - a kept copy or draft whose widgets sit on pages that are gone is never
 *     applied silently: the fitter reports what moves and which links end.
 */
import { useBuilderStore } from '../useBuilderStore';
import { fitZonesToPages, samePageSet } from '../pages';
import type { Zone } from '../types';

const META = { name: 'Kiosk', description: '', screenWidth: 1920, screenHeight: 1080, bgColor: '', bgGradient: '', bgImage: '' };
const HOME = { id: 'home', templateId: 'tpl', name: 'Home', sortOrder: 0, isDefault: true };
const MENU = { id: 'menu', templateId: 'tpl', name: 'Menu', sortOrder: 1, isDefault: false };
const zone = (id: string, sceneId: string | null, extra: Partial<Zone> = {}) =>
  ({ id, name: id, widgetType: 'TEXT', x: 0, y: 0, width: 20, height: 10, zIndex: 1, sortOrder: 0, sceneId, ...extra }) as Zone;
const st = () => useBuilderStore.getState();
const open = (zones: Zone[], scenes: unknown[]) =>
  st().init({ id: 'tpl', isSystem: false, zones, meta: META as never, isTouchEnabled: true, scenes: scenes as never, updatedAt: 't0' });

describe('samePageSet', () => {
  it('compares ids only: a rename or a new order is the same set', () => {
    expect(samePageSet([HOME, MENU], [{ ...MENU, name: 'Food', sortOrder: 0 }, HOME])).toBe(true);
    expect(samePageSet([HOME, MENU], [HOME])).toBe(false);
    expect(samePageSet([HOME, MENU], [HOME, { ...MENU, id: 'menu-2' }])).toBe(false);
    expect(samePageSet([], [])).toBe(true);
  });
});

describe('replaceDocument with the pages of the replacement', () => {
  it('a restore that REMOVES a page leaves no undo step, and nothing on the removed page', () => {
    open([zone('title', 'home'), zone('dish', 'menu')], [HOME, MENU]);
    st().updateZone('title', { name: 'edited' }, true); // an older history entry that also knows the Menu page
    st().replaceDocument({ zones: [zone('title', 'home')] }, { clean: true, serverUpdatedAt: 't1', scenes: [HOME] as never });
    expect(st().scenes.map((s) => s.id)).toEqual(['home']);
    expect(st().past).toHaveLength(0);
    expect(st().future).toHaveLength(0);
    st().undo();
    expect(st().zones.map((z) => z.id)).toEqual(['title']);
    expect(st().zones.some((z) => z.sceneId === 'menu')).toBe(false);
    expect(st().isDirty).toBe(false);
  });

  it('a restore that MAKES a page again (under a new id) leaves no undo step either', () => {
    open([zone('title', 'home')], [HOME]);
    const menu2 = { ...MENU, id: 'menu-2' };
    st().replaceDocument({ zones: [zone('title', 'home'), zone('dish', 'menu-2')] }, { clean: true, scenes: [HOME, menu2] as never });
    expect(st().scenes.map((s) => s.id)).toEqual(['home', 'menu-2']);
    expect(st().zones.find((z) => z.id === 'dish')?.sceneId).toBe('menu-2');
    st().undo();
    expect(st().zones.map((z) => z.id)).toEqual(['title', 'dish']);
    expect(st().isDirty).toBe(false);
  });

  it('the same pages (renamed, reordered) keep the restore as one undo step', () => {
    open([zone('title', 'home'), zone('dish', 'menu')], [HOME, MENU]);
    st().updateZone('dish', { name: 'unsaved' }, true);
    st().replaceDocument({ zones: [zone('title', 'home'), zone('dish', 'menu')] }, { clean: true, scenes: [HOME, { ...MENU, name: 'Food' }] as never });
    expect(st().scenes.find((s) => s.id === 'menu')?.name).toBe('Food');
    st().undo();
    expect(st().zones.find((z) => z.id === 'dish')?.name).toBe('unsaved');
    expect(st().zones.find((z) => z.id === 'dish')?.sceneId).toBe('menu');
    expect(st().isDirty).toBe(true);
  });

  it('the page being viewed is removed: the view goes to the start page', () => {
    open([zone('title', 'home'), zone('dish', 'menu')], [HOME, MENU]);
    st().setActiveSceneId('menu');
    st().replaceDocument({ zones: [zone('title', 'home')] }, { clean: true, scenes: [HOME] as never });
    expect(st().activeSceneId).toBe('home');
  });
});

describe('fitZonesToPages — a kept copy or draft against the pages that exist now', () => {
  const button = zone('btn', 'home', { widgetType: 'TOUCH_BUTTON', touchAction: { type: 'goto-scene', target: 'menu' } } as never);
  const list = zone('list', 'home', { defaultConfig: { buttons: [{ label: 'Food', goToPage: 'menu' }, { label: 'Home', goToPage: 'home' }] } } as never);

  it('everything fits: the same zones back, nothing to say', () => {
    const zones = [zone('title', 'home'), zone('dish', 'menu'), button];
    const fit = fitZonesToPages(zones, [HOME, MENU], [HOME, MENU]);
    expect(fit.changed).toBe(false);
    expect(fit.zones).toEqual(zones);
  });

  it('a page that is gone: its widgets are reported and go to Shared, links to it are reported and cleared', () => {
    const fit = fitZonesToPages([zone('title', 'home'), zone('dish', 'menu'), button, list], [HOME, MENU], [HOME]);
    expect(fit.changed).toBe(true);
    expect(fit.toShared).toBe(1);
    expect(fit.goneNames).toEqual(['Menu']);
    expect(fit.linksCleared).toBe(2);
    expect(fit.rejoined).toBe(0);
    expect(fit.zones).toHaveLength(4); // nothing dropped
    expect(fit.zones.find((z) => z.id === 'dish')?.sceneId).toBeNull();
    expect(fit.zones.find((z) => z.id === 'btn')?.touchAction).toBeNull();
    const rows = (fit.zones.find((z) => z.id === 'list')?.defaultConfig as { buttons: Array<{ label: string; goToPage?: string }> }).buttons;
    expect(rows).toEqual([{ label: 'Food' }, { label: 'Home', goToPage: 'home' }]);
  });

  it('a page that was removed and made again under a new id: widgets and links follow the name, and it is reported', () => {
    const menu2 = { ...MENU, id: 'menu-2' };
    const fit = fitZonesToPages([zone('dish', 'menu'), button], [HOME, MENU], [HOME, menu2]);
    expect(fit.changed).toBe(true);
    expect(fit.rejoined).toBe(1);
    expect(fit.rejoinedNames).toEqual(['Menu']);
    expect(fit.toShared).toBe(0);
    expect(fit.linksCleared).toBe(0);
    expect(fit.zones.find((z) => z.id === 'dish')?.sceneId).toBe('menu-2');
    expect((fit.zones.find((z) => z.id === 'btn')?.touchAction as { target: string }).target).toBe('menu-2');
  });

  it('two pages with that name now: no guess, the widgets are reported for Shared', () => {
    const fit = fitZonesToPages([zone('dish', 'menu')], [HOME, MENU], [HOME, { ...MENU, id: 'a' }, { ...MENU, id: 'b' }]);
    expect(fit.rejoined).toBe(0);
    expect(fit.toShared).toBe(1);
  });

  it('a draft written before drafts recorded their pages: counted, with no name to give', () => {
    const fit = fitZonesToPages([zone('dish', 'menu')], undefined, [HOME]);
    expect(fit.toShared).toBe(1);
    expect(fit.goneNames).toEqual([]);
    expect(fit.zones[0].sceneId).toBeNull();
  });

  it('"Back" is not a page: it is left alone and never counted', () => {
    const back = zone('back', 'home', { touchAction: { type: 'goto-scene', target: '__previous__' } } as never);
    const fit = fitZonesToPages([back], [HOME], [HOME]);
    expect(fit.changed).toBe(false);
  });
});
