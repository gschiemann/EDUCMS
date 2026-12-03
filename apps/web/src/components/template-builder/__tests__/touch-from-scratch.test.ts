/**
 * The pure rules behind "a basic user builds a touch template from scratch"
 * (2026-12-02). The journey itself is tests/e2e/touch-template-from-scratch
 * .spec.ts; these pin each rule where a regression is cheapest to read.
 */
import {
  defaultTapActionFor, startPage, unreachablePages, zonesAfterPageDelete, zonesForPage, zonesLinkingTo,
} from '../pages';
import { CANVAS_SCALE_VAR, canvasScale, findDesignStage, readCanvasScale, scaleFontSizeRules, toDesignPx } from '../canvas-scale';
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

  it('px font sizes follow the canvas; every other rule is untouched', () => {
    const rules = buildTextStyleRules({ fontSize: 48, color: '#111', bold: true });
    expect(scaleFontSizeRules(rules)).toEqual([
      `font-size: calc(48px * var(${CANVAS_SCALE_VAR}, 1)) !important`,
      'color: #111 !important',
      'font-weight: 800 !important',
    ]);
  });

  it('a size measured on the canvas is reported as the screen pixels it stands for', () => {
    expect(toDesignPx(12, 0.25)).toBe(48);
    expect(toDesignPx(48, 1)).toBe(48);
  });

  // jsdom has no layout, so each box states its laid-out size (offset*/client*)
  // and its drawn size (getBoundingClientRect) — the two a transform separates.
  // `fixed` gives it a fixed inline px size, the signature of a design stage.
  const box = (tag: string, laid: [number, number], drawn: [number, number], children: HTMLElement[] = [], fixed = false) => {
    const el = document.createElement(tag);
    Object.defineProperty(el, 'offsetWidth', { value: laid[0] });
    Object.defineProperty(el, 'offsetHeight', { value: laid[1] });
    Object.defineProperty(el, 'clientWidth', { value: laid[0] });
    Object.defineProperty(el, 'clientHeight', { value: laid[1] });
    if (fixed) { el.style.width = `${laid[0]}px`; el.style.height = `${laid[1]}px`; }
    el.getBoundingClientRect = () => ({ width: drawn[0], height: drawn[1], x: 0, y: 0, top: 0, left: 0, right: drawn[0], bottom: drawn[1], toJSON: () => ({}) }) as DOMRect;
    for (const c of children) el.appendChild(c);
    return el;
  };
  const stageBox = (laid: [number, number], drawn: [number, number]) => box('div', laid, drawn, [], true);

  it('finds a design-size stage shrunk to fit the widget (HS boards, scoreboards), several levels down', () => {
    const stage = stageBox([3840, 2160], [400, 225]);
    const body = box('div', [400, 225], [400, 225], [box('div', [400, 225], [400, 225], [box('div', [400, 225], [400, 225], [stage])])]);
    expect(findDesignStage(body)).toBe(stage);
  });

  it('finds a small stage drawn LARGER than its design size (a 300 px rainbow countdown in a wide zone)', () => {
    // Laid out 300 x 300, fitted to a 395 x 200 body: drawn 200 x 200 (scale 0.67)…
    const fitted = stageBox([300, 300], [200, 200]);
    expect(findDesignStage(box('div', [395, 200], [395, 200], [fitted]))).toBe(fitted);
    // …and in a 600 x 520 body: drawn 520 x 520, scale 1.73 — bigger than its layout box.
    const upscaled = stageBox([300, 300], [520, 520]);
    expect(findDesignStage(box('div', [600, 520], [600, 520], [upscaled]))).toBe(upscaled);
  });

  it('finds a stage the canvas happens to draw at exactly its design size (inline scale(1))', () => {
    // A 300 px rainbow stage in a zone 300 px wide on the canvas: measured
    // scale 1, but it still lays its text out in stage pixels.
    const atOne = stageBox([300, 300], [300, 300]);
    atOne.style.transform = 'scale(1)';
    expect(findDesignStage(box('div', [300, 300], [300, 300], [atOne]))).toBe(atOne);
    // The same box with no scale transform is laid out in canvas px: not a stage.
    expect(findDesignStage(box('div', [300, 300], [300, 300], [stageBox([300, 300], [300, 300])]))).toBeNull();
    // Before its first fit (scale(0)) it is still not claimed.
    const unfitted = stageBox([300, 300], [0, 0]);
    unfitted.style.transform = 'scale(0)';
    expect(findDesignStage(box('div', [300, 300], [300, 300], [unfitted]))).toBeNull();
  });

  it('measures the stage against the canvas zoom, not the page', () => {
    // Canvas zoomed 2x: the body is laid out 400 wide and drawn 800 wide.
    const stage = stageBox([3840, 2160], [800, 450]);
    expect(findDesignStage(box('div', [400, 225], [800, 450], [stage]))).toBe(stage);
    // A fixed-size box drawn at its own size under that zoom is not scaled.
    expect(findDesignStage(box('div', [400, 225], [800, 450], [stageBox([400, 225], [800, 450])]))).toBeNull();
  });

  it('text fitters, tickers, lists, small pulsing badges, rotated boxes and unfitted stages are not claimed', () => {
    const ticker = box('div', [5000, 60], [5000, 60]);
    const list = box('ul', [400, 900], [400, 900]);
    // FitScaler / FitOneLine: content laid out in canvas px and shrunk, no fixed size.
    const fitter = box('div', [620, 300], [400, 194]);
    const pulse = stageBox([80, 40], [64, 32]);
    const rotated = stageBox([400, 200], [200, 400]);
    const unscaled = stageBox([400, 225], [400, 225]);
    expect(findDesignStage(box('div', [400, 225], [400, 225], [ticker, list, fitter, pulse, rotated, unscaled]))).toBeNull();
    // Before HsStage measures, the stage is drawn at scale(0): not claimed yet
    // (BuilderZone looks again once it has fitted itself).
    expect(findDesignStage(box('div', [400, 225], [400, 225], [stageBox([3840, 2160], [0, 0])]))).toBeNull();
    // No layout yet (zero-size body): nothing is claimed.
    expect(findDesignStage(box('div', [0, 0], [0, 0], [stageBox([3840, 2160], [400, 225])]))).toBeNull();
  });

  it('the size readers use the factor the element itself inherits (1 inside a stage, 1 off the canvas)', () => {
    const canvas = document.createElement('div');
    canvas.setAttribute('data-template-canvas', '');
    canvas.style.setProperty(CANVAS_SCALE_VAR, '0.25');
    const field = document.createElement('span');
    canvas.appendChild(field);
    document.body.appendChild(canvas);
    try {
      expect(readCanvasScale(canvas)).toBe(0.25);
      field.style.setProperty(CANVAS_SCALE_VAR, '1');
      expect(readCanvasScale(field)).toBe(1);
      expect(toDesignPx(200, readCanvasScale(field))).toBe(200);
      expect(readCanvasScale(document.createElement('span'))).toBe(1);
    } finally {
      canvas.remove();
    }
  });
});

describe('Preview draws the operator\'s text styles, as the screen does', () => {
  it('zone-wide size, background, and a per-field override', () => {
    const css = buildZoneStyleCss('[data-preview-zone="z1"]', 'TOUCH_POINT', {
      fontSize: 72, bgColor: '#3b82f6', _styles: { label: { color: 'red' } },
    });
    expect(css).toContain('[data-preview-zone="z1"] *:not(svg):not(svg *) { font-size: 72px !important }');
    expect(css).toContain('background-color: #3b82f6 !important');
    expect(css).toContain('[data-preview-zone="z1"] [data-field="label"]');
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
