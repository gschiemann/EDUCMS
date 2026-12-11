/**
 * The pure rules behind "a basic user builds a touch template from scratch"
 * (2026-12-02). The journey itself is tests/e2e/touch-template-from-scratch
 * .spec.ts; these pin each rule where a regression is cheapest to read.
 */
import {
  configPageLinks, configWithoutPageLinks, defaultTapActionFor, rowPageTarget, startPage, unreachablePages,
  zonesAfterPageDelete, zonesForPage, zonesLinkingTo,
} from '../pages';
import { CANVAS_SCALE_VAR, canvasScale, designSizeBodyStyle } from '../canvas-scale';
import { measureZoneFontSize } from '../measure-font-size';
import { canonicalWidgetType, isTouchPointTile, seedDefaultConfig, useBuilderStore } from '../useBuilderStore';
import { widgetLabel } from '../constants';
import { resolveDropSize } from '../drop-sizes';
import { createAutosaveScheduler, readDraft, type BuilderDraft } from '../autosave-draft';
import { computeSuggestions } from '../suggestions';
import { pageThumbSize } from '../PageStrip';
import { buildZoneStyleCss } from '@/components/widgets/zone-style-css';
import { buildTextStyleRules } from '@/components/widgets/text-style-contract';
import type { TemplateScene, Zone } from '../types';

const scene = (id: string, name: string, sortOrder: number, isDefault = false): TemplateScene =>
  ({ id, templateId: 't', name, sortOrder, isDefault });
const zone = (id: string, sceneId: string | null, extra: Partial<Zone> = {}): Zone =>
  ({ id, name: id, widgetType: 'TEXT', x: 10, y: 10, width: 30, height: 10, zIndex: 1, sortOrder: 0, sceneId, ...extra });
const goTo = (target: string) => ({ type: 'goto-scene', target }) as Zone['touchAction'];

const META = { name: 'T', description: '', screenWidth: 1080, screenHeight: 1920, bgColor: '', bgGradient: '', bgImage: '' };
function initStore(zones: Zone[] = [], scenes: TemplateScene[] = [], meta = META) {
  useBuilderStore.getState().init({ id: 'tpl', isSystem: false, zones, meta: meta as never, isTouchEnabled: true, scenes });
}

describe('which page a screen opens on, and what it draws there', () => {
  const pages = [scene('lunch', 'Lunch', 1), scene('home', 'Home', 0, true), scene('staff', 'Staff', 2)];
  const zones = [zone('logo', null), zone('title', 'home'), zone('pizza', 'lunch'), zone('desk', 'staff')];

  it('the start page is the marked one; with none marked, the first in order (as the player does)', () => {
    expect(startPage(pages)?.id).toBe('home');
    expect(startPage([scene('b', 'B', 1), scene('a', 'A', 0)])?.id).toBe('a');
    expect(startPage([])).toBeNull();
  });

  it('one page at a time: its own widgets plus the shared ones — never every page stacked', () => {
    expect(zonesForPage(zones, pages, null).map((z) => z.id)).toEqual(['logo', 'title']);
    expect(zonesForPage(zones, pages, 'lunch').map((z) => z.id)).toEqual(['logo', 'pizza']);
  });

  it('a template with no pages draws everything, exactly as before', () => {
    expect(zonesForPage(zones, [], null)).toHaveLength(4);
    expect(zonesForPage(zones, undefined, null)).toHaveLength(4);
  });
});

describe('deleting a page', () => {
  const zones = [
    zone('go-lunch', 'home', { touchAction: goTo('lunch') }),
    zone('go-staff', 'home', { touchAction: goTo('staff') }),
    zone('pizza', 'lunch'),
    zone('back', 'lunch', { touchAction: goTo('home') }),
    zone('logo', null),
  ];

  it('names the buttons that open it', () => {
    expect(zonesLinkingTo(zones, 'lunch').map((z) => z.id)).toEqual(['go-lunch']);
  });

  it('takes its widgets with it and clears the buttons that opened it — nothing moves onto Home', () => {
    const after = zonesAfterPageDelete(zones, 'lunch');
    expect(after.map((z) => [z.id, z.sceneId ?? null])).toEqual([['go-lunch', 'home'], ['go-staff', 'home'], ['logo', null]]);
    expect(after.find((z) => z.id === 'go-lunch')?.touchAction).toBeNull();
    expect(after.find((z) => z.id === 'go-staff')?.touchAction).toEqual(goTo('staff'));
  });

  // 2026-12-03 — a Button list row ("Opens page"), an older row's own action
  // and an older Button's own action are page links too. They were left
  // pointing at the deleted page: the dialog did not name them, nothing
  // cleared them, and on the screen the tap landed on a page that was gone.
  const menu = zone('menu', 'home', { widgetType: 'TOUCH_MENU', defaultConfig: { gap: 8, buttons: [
    { label: 'Lunch', goToPage: 'lunch', bgColor: '#111111' },
    { label: 'Staff', goToPage: 'staff' },
    { label: 'Old lunch', action: { type: 'goto-scene', target: 'lunch' } },
    { label: 'Site', action: { type: 'url', target: 'https://example.com' }, goToPage: 'lunch' },
  ] } });
  const oldButton = zone('old-btn', 'home', { widgetType: 'TOUCH_BUTTON', defaultConfig: { label: 'Lunch', action: { type: 'goto-scene', target: 'lunch' } } });
  const staffMenu = zone('staff-menu', 'home', { widgetType: 'TOUCH_MENU', defaultConfig: { buttons: [{ label: 'Staff', goToPage: 'staff' }] } });

  it('a row opens the page its own action names, else its "Opens page" — as the screen fires it', () => {
    expect(rowPageTarget({ goToPage: 'lunch' })).toBe('lunch');
    expect(rowPageTarget({ action: { type: 'goto-scene', target: 'staff' }, goToPage: 'lunch' })).toBe('staff');
    expect(rowPageTarget({ action: { type: 'url', target: 'https://example.com' }, goToPage: 'lunch' })).toBe('');
    expect(rowPageTarget({ label: 'x' })).toBe('');
    expect(rowPageTarget(null)).toBe('');
    expect(configPageLinks(menu.defaultConfig)).toEqual([
      { target: 'lunch', row: 0, label: 'Lunch' },
      { target: 'staff', row: 1, label: 'Staff' },
      { target: 'lunch', row: 2, label: 'Old lunch' },
    ]);
    expect(configPageLinks(oldButton.defaultConfig)).toEqual([{ target: 'lunch', row: -1, label: 'Lunch' }]);
    expect(configPageLinks(null)).toEqual([]);
  });

  it('names the Button lists and older Buttons that open it, too', () => {
    expect(zonesLinkingTo([...zones, menu, oldButton, staffMenu], 'lunch').map((z) => z.id)).toEqual(['go-lunch', 'menu', 'old-btn']);
  });

  it('clears those rows and keeps everything else about them', () => {
    const after = zonesAfterPageDelete([...zones, menu, oldButton, staffMenu], 'lunch');
    expect(after.find((z) => z.id === 'menu')?.defaultConfig).toEqual({ gap: 8, buttons: [
      { label: 'Lunch', bgColor: '#111111' },
      { label: 'Staff', goToPage: 'staff' },
      { label: 'Old lunch' },
      // Its own action (a web link) is what the screen fires; that stays. The
      // dead "Opens page" underneath it goes.
      { label: 'Site', action: { type: 'url', target: 'https://example.com' } },
    ] });
    expect(after.find((z) => z.id === 'old-btn')?.defaultConfig).toEqual({ label: 'Lunch' });
    // Untouched zones are the same objects: no needless re-render, no false edit.
    expect(after.find((z) => z.id === 'staff-menu')).toBe(staffMenu);
    expect(configWithoutPageLinks(staffMenu.defaultConfig, 'lunch')).toBe(staffMenu.defaultConfig);
    // The originals are not mutated.
    expect((menu.defaultConfig as { buttons: Array<{ goToPage?: string }> }).buttons[0].goToPage).toBe('lunch');
  });

  it('the store clears the rows when the page goes', () => {
    initStore([...zones, menu], [scene('home', 'Home', 0, true), scene('lunch', 'Lunch', 1), scene('staff', 'Staff', 2)]);
    useBuilderStore.getState().removePage('lunch');
    const rows = (useBuilderStore.getState().zones.find((z) => z.id === 'menu')?.defaultConfig as { buttons: unknown[] }).buttons;
    expect(rows[0]).toEqual({ label: 'Lunch', bgColor: '#111111' });
    expect(rows[1]).toEqual({ label: 'Staff', goToPage: 'staff' });
  });

  it('the store applies the same change without inventing unsaved work', () => {
    initStore(zones, [scene('home', 'Home', 0, true), scene('lunch', 'Lunch', 1)]);
    useBuilderStore.getState().setActiveSceneId('lunch');
    useBuilderStore.getState().removePage('lunch');
    const s = useBuilderStore.getState();
    expect(s.scenes.map((p) => p.id)).toEqual(['home']);
    expect(s.zones.map((z) => z.id)).toEqual(['go-lunch', 'go-staff', 'logo']);
    expect(s.activeSceneId).toBe('home');
    expect(s.isDirty).toBe(false);
  });

  it('Undo cannot bring back a deleted page\'s widgets (the page is gone on the server)', () => {
    initStore(zones, [scene('home', 'Home', 0, true), scene('lunch', 'Lunch', 1)]);
    // An edit before the delete leaves an undo step that still holds the page's widgets.
    useBuilderStore.getState().updateZone('logo', { x: 30 }, true);
    expect(useBuilderStore.getState().past.length).toBeGreaterThan(0);
    useBuilderStore.getState().removePage('lunch');
    expect(useBuilderStore.getState().past).toEqual([]);
    expect(useBuilderStore.getState().future).toEqual([]);
    useBuilderStore.getState().undo();
    expect(useBuilderStore.getState().zones.some((z) => z.sceneId === 'lunch')).toBe(false);
  });
});

describe('Home / Back / Close tiles land already linked to the start page', () => {
  const pages = [scene('home', 'Home', 0, true), scene('lunch', 'Lunch', 1)];
  it.each(['touch-home', 'touch-back', 'touch-close', 'home'])('%s → Go to page: Home', (variant) => {
    expect(defaultTapActionFor(variant, pages)).toEqual({ type: 'goto-scene', target: 'home' });
  });
  it('every other tile starts with no action, and so does a template with no pages', () => {
    expect(defaultTapActionFor('touch-next', pages)).toBeNull();
    expect(defaultTapActionFor('touch-button-basic', pages)).toBeNull();
    expect(defaultTapActionFor('touch-home', [])).toBeNull();
  });
});

describe('the "Touch Button" and "Touch Menu" tiles are real widgets, not hotspots', () => {
  it('only tap tiles collapse to TOUCH_POINT', () => {
    expect(canonicalWidgetType('TOUCH_BUTTON')).toBe('TOUCH_BUTTON');
    expect(canonicalWidgetType('TOUCH_MENU')).toBe('TOUCH_MENU');
    expect(canonicalWidgetType('TOUCH_HOME')).toBe('TOUCH_POINT');
    expect(canonicalWidgetType('TOUCH_POINT')).toBe('TOUCH_POINT');
    expect(isTouchPointTile('TOUCH_BUTTON')).toBe(false);
    expect(isTouchPointTile('TOUCH_QR')).toBe(true);
  });

  it('a dropped Button is wide, labelled, named in plain words, and turns touch on', () => {
    useBuilderStore.getState().init({ id: 'tpl', isSystem: false, zones: [], meta: META as never, isTouchEnabled: false, scenes: [] });
    const id = useBuilderStore.getState().addZone('TOUCH_BUTTON', undefined, resolveDropSize('TOUCH_BUTTON', 'touch-button-basic'));
    const s = useBuilderStore.getState();
    const z = s.zones.find((x) => x.id === id)!;
    expect(z).toMatchObject({ widgetType: 'TOUCH_BUTTON', name: 'Button 1', width: 40, height: 10, defaultConfig: { label: 'Button' } });
    expect(s.isTouchEnabled).toBe(true);
    // …and the store can tell that touch was switched on HERE, which is what
    // lets the builder make the Home page (usePages) without ever doing so
    // for a touch template that was simply opened.
    expect(s.touchOnAtOpen).toBe(false);
  });

  it('remembers touch mode as the template was opened; edits never change it', () => {
    useBuilderStore.getState().init({ id: 'tpl', isSystem: false, zones: [], meta: META as never, isTouchEnabled: true, scenes: [] });
    expect(useBuilderStore.getState().touchOnAtOpen).toBe(true);
    useBuilderStore.getState().setTouchEnabled(false);
    expect(useBuilderStore.getState().touchOnAtOpen).toBe(true);
    useBuilderStore.getState().init({ id: 'tpl', isSystem: false, zones: [], meta: META as never, scenes: [] });
    expect(useBuilderStore.getState().touchOnAtOpen).toBe(false);
  });

  it('a Button list starts with rows to edit', () => {
    expect((seedDefaultConfig('TOUCH_MENU').buttons as unknown[]).length).toBeGreaterThan(1);
  });

  it('filling the blank board\'s placeholder with a button does not make a screen-sized button', () => {
    initStore([zone('ph', 'home', { widgetType: 'EMPTY', x: 0, y: 0, width: 100, height: 100 })], [scene('home', 'Home', 0, true)]);
    useBuilderStore.getState().setZoneWidget('ph', 'TOUCH_BUTTON', 'touch-button-basic', undefined);
    const z = useBuilderStore.getState().zones[0];
    expect(z).toMatchObject({ widgetType: 'TOUCH_BUTTON', width: 40, height: 10, sceneId: 'home' });
    // …while a text block still takes the placeholder's whole box.
    initStore([zone('ph', 'home', { widgetType: 'EMPTY', x: 0, y: 0, width: 100, height: 100 })], [scene('home', 'Home', 0, true)]);
    useBuilderStore.getState().setZoneWidget('ph', 'TEXT', 'text-basic', undefined);
    expect(useBuilderStore.getState().zones[0]).toMatchObject({ width: 100, height: 100 });
    // …and a slot the user placed and sized keeps its place for a button too.
    initStore([zone('slot', 'home', { widgetType: 'EMPTY', x: 5, y: 70, width: 30, height: 20 })], [scene('home', 'Home', 0, true)]);
    useBuilderStore.getState().setZoneWidget('slot', 'TOUCH_BUTTON', 'touch-button-basic', undefined);
    expect(useBuilderStore.getState().zones[0]).toMatchObject({ widgetType: 'TOUCH_BUTTON', x: 5, y: 70, width: 30, height: 20 });
  });

  it('a tap tile on a portrait canvas is square, not a tall sliver; landscape is unchanged', () => {
    initStore();
    const p = useBuilderStore.getState().addZone('TOUCH_HOME');
    const pz = useBuilderStore.getState().zones.find((z) => z.id === p)!;
    expect(Math.abs(pz.width * 1080 - pz.height * 1920)).toBeLessThan(150); // square to within 1.5 px on the glass
    initStore([], [], { ...META, screenWidth: 1920, screenHeight: 1080 });
    const l = useBuilderStore.getState().addZone('TOUCH_HOME');
    expect(useBuilderStore.getState().zones.find((z) => z.id === l)).toMatchObject({ width: 15, height: 15 });
  });

  it('no zone is ever named after a raw type', () => {
    for (const type of ['TOUCH_BUTTON', 'TOUCH_MENU', 'QR_CODE', 'ROOM_FINDER', 'ON_SCREEN_KEYBOARD', 'SOME_NEW_THING']) {
      expect(widgetLabel(type)).not.toMatch(/_/);
      expect(widgetLabel(type)).not.toBe(type);
    }
    expect(widgetLabel('TOUCH_BUTTON')).toBe('Button');
    expect(widgetLabel('SOME_NEW_THING')).toBe('Some new thing');
  });
});

describe('the canvas is a scale model of the screen', () => {
  it('scale = canvas width ÷ design width', () => {
    expect(canvasScale(270, 1080)).toBe(0.25);
    expect(canvasScale(0, 1080)).toBe(1);
    expect(canvasScale(270, 0)).toBe(1);
  });

  // 2026-12-03 — the widget body is laid out at the size the SCREEN gives the
  // zone and shrunk as a whole, so no rule inside it needs arithmetic. (The
  // first version multiplied only the sizes somebody had SET; its per-rule
  // rewriter, its measured-size divider and its design-stage detector, and the
  // tests that pinned them, went with it.)
  it('a widget body is the zone box ÷ the factor, shrunk by the factor, pinned top-left by two sides', () => {
    const style = designSizeBodyStyle();
    expect(style.width).toBe(`calc(100% / var(${CANVAS_SCALE_VAR}, 1))`);
    expect(style.height).toBe(`calc(100% / var(${CANVAS_SCALE_VAR}, 1))`);
    expect(style.transform).toBe(`scale(var(${CANVAS_SCALE_VAR}, 1))`);
    expect(style.transformOrigin).toBe('0 0');
    expect(style).toMatchObject({ position: 'absolute', top: 0, left: 0 });
    // Four sides in one style object re-serialise to the `inset` shorthand.
    expect(style).not.toHaveProperty('right');
    expect(style).not.toHaveProperty('bottom');
  });

  it('font rules inside the body are the player\'s own: a set size is that many px, untouched', () => {
    expect(buildTextStyleRules({ fontSize: 48, color: '#111', bold: true })).toEqual([
      'font-size: 48px !important',
      'color: #111 !important',
      'font-weight: 800 !important',
    ]);
  });
});

describe('the font-size stepper starts from the size the screen draws', () => {
  afterEach(() => { document.body.innerHTML = ''; });
  const mount = (body: string) => {
    document.body.innerHTML = `<div data-zone-id="z1" style="font-size: 16px"><span style="font-size: 90px">chrome badge</span><div data-widget-content="true">${body}</div></div>`;
  };

  it('a Text box with no size set reads its default (24), so one "+" is 26', () => {
    // (jsdom does not inherit font-size, so each text element states its own.)
    mount('<div><span data-field="content" style="font-size: 24px">Hello</span></div>');
    expect(measureZoneFontSize('z1')).toBe(24);
  });

  it('measures the label, not a wrapper that only contains it (a Button once read 16 from its wrapper)', () => {
    // The wrapper is larger than the label and holds no text of its own.
    mount('<div style="font-size: 60px"><button style="font-size: 16px"><span data-field="label" style="font-size: 32px">Lunch</span></button></div>');
    expect(measureZoneFontSize('z1')).toBe(32);
  });

  it('never measures the builder\'s own chrome on the zone, and takes the largest text in the body', () => {
    mount('<p style="font-size: 12px">caption</p><h2 style="font-size: 40px">Headline</h2>');
    expect(measureZoneFontSize('z1')).toBe(40);
  });

  it('a named field is measured itself; an unknown zone is null', () => {
    mount('<h2 style="font-size: 40px">Headline</h2><span data-field="sub" style="font-size: 18px">Sub</span>');
    expect(measureZoneFontSize('z1', 'sub')).toBe(18);
    expect(measureZoneFontSize('nope')).toBeNull();
  });
});

describe('Preview draws the operator\'s text styles, as the screen does', () => {
  it('zone-wide size, background, and a per-field override', () => {
    const css = buildZoneStyleCss('[data-preview-zone="z1"]', 'TOUCH_POINT', {
      fontSize: 72, bgColor: '#3b82f6', _styles: { label: { color: 'red' } },
    });
    expect(css).toContain('[data-preview-zone="z1"] *:not(svg):not(svg *) { font-size: 72px !important }');
    expect(css).toContain('[data-preview-zone="z1"] [data-field="label"]');
    // A widget's background fills its zone box, on the screen and in Preview.
    const text = buildZoneStyleCss('[data-preview-zone="z2"]', 'TEXT', { bgColor: '#3b82f6' });
    expect(text).toContain('[data-preview-zone="z2"], [data-preview-zone="z2"] *:not(svg):not(svg *) { background-color: #3b82f6 !important');
  });
  it('a tap tile paints its background on its own shape only — no zone rectangle behind the disc (2026-12-11)', () => {
    // The tile draws `bgColor` on its disc / pill itself (WidgetRenderer); the
    // zone-wide rule on top made a round tile a filled rectangle with a disc.
    for (const variant of ['home', 'touch-back', 'close', 'square']) {
      const css = buildZoneStyleCss('[data-preview-zone="z1"]', 'TOUCH_POINT', { variant, bgColor: '#3b82f6', fontSize: 40 });
      expect(css).not.toContain('background');
      expect(css).toContain('font-size: 40px !important');
    }
    // An invisible hotspot has no shape of its own: its zone keeps the colour.
    expect(buildZoneStyleCss('[x]', 'TOUCH_POINT', { variant: 'hotspot', bgColor: '#3b82f6' })).toContain('background-color: #3b82f6');
  });
  it('a field key with a backslash or a quote cannot end the attribute selector', () => {
    // `a\"] *{x:y} [b="` un-escaped (or with only the quote escaped) closes the
    // string after the backslash and injects a rule.
    const hostile = 'a\\"] * { color: red } [b="';
    const css = buildZoneStyleCss('[data-preview-zone="z1"]', 'TEXT', { _styles: { [hostile]: { color: 'blue' }, 'back\\slash': { color: 'green' } } });
    // Backslash and quote are written as CSS hex escapes; neither survives raw inside the value.
    expect(css).toContain('[data-field="a\\5c \\22 ] * { color: red } [b=\\22 "]');
    expect(css).toContain('[data-field="back\\5c slash"]');
    for (const line of css.split('\n')) {
      const value = line.slice(line.indexOf('[data-field="') + '[data-field="'.length);
      const end = value.indexOf('"]');
      const inside = value.slice(0, end);
      expect(inside).not.toMatch(/"/);
      expect(inside.replace(/\\[0-9a-f]+ /g, '')).not.toContain('\\');
    }
    // The browser reads the selector back as the original key.
    const sheet = document.createElement('style');
    sheet.textContent = css;
    document.head.appendChild(sheet);
    const host = document.createElement('div');
    host.setAttribute('data-preview-zone', 'z1');
    const field = document.createElement('span');
    field.setAttribute('data-field', hostile);
    host.appendChild(field);
    document.body.appendChild(host);
    const selector = `[data-preview-zone="z1"] [data-field="${css.split('[data-field="')[1].split('"]')[0]}"]`;
    expect(document.querySelector(selector)).toBe(field);
    sheet.remove();
    host.remove();
  });
  it('nothing set → no CSS; a transparent background is not a background', () => {
    expect(buildZoneStyleCss('[x]', 'TEXT', {})).toBe('');
    expect(buildZoneStyleCss('[x]', 'TEXT', { bgColor: 'transparent' })).toBe('');
    expect(buildZoneStyleCss('[x]', 'TEXT', null)).toBe('');
  });
});

describe('a saved template does not leave a "you have unsaved changes" draft behind', () => {
  afterEach(() => { jest.useRealTimers(); window.localStorage.clear(); });

  it('a write armed by an edit is skipped when nothing is unsaved by the time it fires', () => {
    jest.useFakeTimers();
    let dirty = true;
    const draft: BuilderDraft = { templateId: 'tpl-saved', savedAt: Date.now(), zones: [], meta: {} };
    const scheduler = createAutosaveScheduler(() => (dirty ? draft : null));
    scheduler.notifyChange();   // the edit
    dirty = false;              // Save lands inside the 3 s window
    jest.advanceTimersByTime(3_500);
    expect(readDraft('tpl-saved')).toBeNull();

    dirty = true;               // a later, really-unsaved edit is still kept
    scheduler.notifyChange();
    jest.advanceTimersByTime(3_500);
    expect(readDraft('tpl-saved')).not.toBeNull();
    scheduler.dispose();
  });
});

describe('Review checks the touch wiring, not only sizes', () => {
  const pages = [scene('home', 'Home', 0, true), scene('lunch', 'Lunch', 1), scene('lost', 'Visitor Info', 2)];
  const input = (zones: Zone[]) => ({ zones, screenWidth: 1080, screenHeight: 1920, isTouchEnabled: true, scenes: pages });

  it('a button with no action, a button to a deleted page, and a page no button opens', () => {
    const ids = computeSuggestions(input([
      zone('ok', 'home', { widgetType: 'TOUCH_BUTTON', touchAction: goTo('lunch') }),
      zone('dead', 'home', { widgetType: 'TOUCH_BUTTON', touchAction: goTo('gone') }),
      zone('idle', 'home', { widgetType: 'TOUCH_BUTTON' }),
      zone('qr', 'home', { widgetType: 'TOUCH_POINT', defaultConfig: { variant: 'touch-qr' } }),
    ])).map((s) => s.id);
    expect(ids).toEqual(expect.arrayContaining(['deadlink:dead', 'noaction:idle', 'unreachable:lost']));
    expect(ids).not.toContain('noaction:ok');
    expect(ids).not.toContain('noaction:qr');        // a phone scans it; no tap needed
    expect(ids).not.toContain('unreachable:lunch');
    expect(ids).not.toContain('unreachable:home');   // the start page needs no button
  });

  it('a Button list row counts as a way to reach a page', () => {
    const menu = zone('menu', 'home', { widgetType: 'TOUCH_MENU', defaultConfig: { buttons: [{ label: 'Visitors', goToPage: 'lost' }, { label: 'Lunch', goToPage: 'lunch' }] } });
    expect(unreachablePages(pages, [menu])).toEqual([]);
  });

  it('a link saved the older way (a Button\'s own action, a row\'s action) still counts, and is not "does nothing"', () => {
    const legacyButton = zone('old-btn', 'home', { widgetType: 'TOUCH_BUTTON', defaultConfig: { label: 'Visitors', action: { type: 'goto-scene', target: 'lost' } } });
    const legacyMenu = zone('old-menu', 'home', { widgetType: 'TOUCH_MENU', defaultConfig: { buttons: [{ label: 'Lunch', action: { type: 'goto-scene', target: 'lunch' } }] } });
    expect(unreachablePages(pages, [legacyButton, legacyMenu])).toEqual([]);
    const ids = computeSuggestions({ zones: [legacyButton, legacyMenu], screenWidth: 1080, screenHeight: 1920, isTouchEnabled: true, scenes: pages }).map((x) => x.id);
    expect(ids.filter((id) => id.startsWith('noaction:') || id.startsWith('unreachable:'))).toEqual([]);
  });

  it('a Button list row, an older row and an older Button that open a deleted page are flagged, each by name', () => {
    const found = computeSuggestions(input([
      zone('menu', 'home', { name: 'Main menu', widgetType: 'TOUCH_MENU', defaultConfig: { buttons: [
        { label: 'Lunch', goToPage: 'lunch' },
        { label: 'Gym', goToPage: 'gone' },
        { label: '', action: { type: 'goto-scene', target: 'gone-too' } },
      ] } }),
      zone('old-btn', 'home', { name: 'Old button', widgetType: 'TOUCH_BUTTON', defaultConfig: { action: { type: 'goto-scene', target: 'gone' } } }),
      zone('to-lost', 'home', { widgetType: 'TOUCH_BUTTON', touchAction: goTo('lost') }),
    ]));
    const byId = new Map(found.map((x) => [x.id, x]));
    expect(found.map((x) => x.id).filter((id) => id.startsWith('dead'))).toEqual(['deadrow:menu:1', 'deadrow:menu:2', 'deadlink:old-btn']);
    expect(byId.get('deadrow:menu:1')).toMatchObject({ severity: 'warn', zoneId: 'menu', title: 'Opens a page that is gone: Main menu › Gym', i18n: { title: 'reviewDeadRowTitle', detail: 'reviewDeadRowBody', values: { name: 'Main menu', row: 'Gym' } } });
    // A row with no label is named by its position.
    expect(byId.get('deadrow:menu:2')?.i18n?.values).toEqual({ name: 'Main menu', row: '3' });
    // A page only dead links pointed at is not "reached".
    expect(found.map((x) => x.id).filter((id) => id.startsWith('unreachable:'))).toEqual([]);
  });

  it('a row whose page still exists is not flagged', () => {
    const ids = computeSuggestions(input([
      zone('menu', 'home', { widgetType: 'TOUCH_MENU', defaultConfig: { buttons: [{ label: 'Lunch', goToPage: 'lunch' }, { label: 'Visitors', goToPage: 'lost' }] } }),
    ])).map((x) => x.id);
    expect(ids.filter((id) => id.startsWith('dead'))).toEqual([]);
  });

  it('a signage template, or a caller that passes no pages, gets none of these', () => {
    const zones = [zone('idle', null, { widgetType: 'TOUCH_BUTTON' })];
    expect(computeSuggestions({ zones, screenWidth: 1080, screenHeight: 1920, isTouchEnabled: false, scenes: pages })).toEqual([]);
    expect(computeSuggestions({ zones, screenWidth: 1080, screenHeight: 1920, isTouchEnabled: true })).toEqual([]);
  });
});

describe('the page strip leaves a portrait canvas its height', () => {
  it('a portrait thumbnail is height-capped; a landscape one is what it was', () => {
    expect(pageThumbSize(1920 / 1080)).toEqual({ w: 43, h: 76 });
    expect(pageThumbSize(1080 / 1920)).toEqual({ w: 112, h: 63 });
  });
});
