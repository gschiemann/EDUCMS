/**
 * A Button is named after its label, and the name follows the label until the
 * operator renames it (2026-12-11). Store-level: the Properties field, the
 * canvas inline edit and every bulk edit all reach the zone through
 * updateZone / updateZones.
 */
import { useBuilderStore } from '../useBuilderStore';
import { nameAfterEdit, nameForNewZone, nameFromLabel } from '../zone-naming';
import { resolveDropSize } from '../drop-sizes';
import type { Zone } from '../types';
import { widgetLabel } from '../constants';

const META = { name: 'T', description: '', screenWidth: 1080, screenHeight: 1920, bgColor: '', bgGradient: '', bgImage: '' };
function init(zones: Zone[] = []) {
  useBuilderStore.getState().init({ id: 'tpl', isSystem: false, zones, meta: META as never, isTouchEnabled: true, scenes: [] });
}
const st = () => useBuilderStore.getState();
const zoneById = (id: string) => st().zones.find((z) => z.id === id)!;
function setLabel(id: string, label: string) {
  st().updateZone(id, { defaultConfig: { ...(zoneById(id).defaultConfig || {}), label } }, true);
}

describe('the rules', () => {
  it('a label becomes a one-line, capped name; an empty one is no name', () => {
    expect(nameFromLabel('  Lunch\n menu ')).toBe('Lunch menu');
    expect(nameFromLabel('')).toBeNull();
    expect(nameFromLabel(undefined)).toBeNull();
    expect(nameFromLabel('x'.repeat(60))!.length).toBe(40);
  });

  it('a new Button takes its label; other widgets keep "<Type> <n>"', () => {
    expect(nameForNewZone('TOUCH_BUTTON', { label: 'Lunch menu' }, 3)).toBe('Lunch menu');
    expect(nameForNewZone('TOUCH_BUTTON', {}, 3)).toBe('Button');
    expect(nameForNewZone('TEXT', { content: 'Hi' }, 3)).toBe(`${widgetLabel('TEXT')} 3`);
  });

  it('an older numbered name still follows; a name the operator typed does not', () => {
    const b = { widgetType: 'TOUCH_BUTTON', defaultConfig: { label: 'Tap' } };
    expect(nameAfterEdit({ ...b, name: 'Button 4' }, { ...b, name: 'Button 4', defaultConfig: { label: 'Staff' } })).toBe('Staff');
    expect(nameAfterEdit({ ...b, name: 'Front door' }, { ...b, name: 'Front door', defaultConfig: { label: 'Staff' } })).toBe('Front door');
    // An edit that names it wins.
    expect(nameAfterEdit({ ...b, name: 'Tap' }, { ...b, name: 'Mine', defaultConfig: { label: 'Staff' } })).toBe('Mine');
    // Other widgets are never renamed by their content.
    const t = { widgetType: 'TEXT', name: 'Text 1' };
    expect(nameAfterEdit({ ...t, defaultConfig: { label: 'a' } }, { ...t, defaultConfig: { label: 'b' } })).toBe('Text 1');
  });
});

describe('in the builder', () => {
  it('a new Button is named after its label, not "Button 1"', () => {
    init();
    const id = st().addZone('TOUCH_BUTTON', undefined, resolveDropSize('TOUCH_BUTTON', 'touch-button-basic'));
    expect(zoneById(id).name).toBe('Button');
  });

  it('the name follows the label while the operator has not renamed it', () => {
    init();
    const id = st().addZone('TOUCH_BUTTON');
    setLabel(id, 'Lunch menu');
    expect(zoneById(id).name).toBe('Lunch menu');
    setLabel(id, 'Lunch and snacks');
    expect(zoneById(id).name).toBe('Lunch and snacks');
    // Clearing the label falls back to the type word, and typing again follows.
    setLabel(id, '');
    expect(zoneById(id).name).toBe('Button');
    setLabel(id, 'Staff');
    expect(zoneById(id).name).toBe('Staff');
    // Undo brings back the name with the label.
    st().undo();
    expect(zoneById(id).name).toBe('Button');
  });

  it('once renamed, the label no longer touches the name', () => {
    init();
    const id = st().addZone('TOUCH_BUTTON');
    setLabel(id, 'Lunch menu');
    st().updateZone(id, { name: 'Cafeteria link' }, true);
    setLabel(id, 'Lunch today');
    expect(zoneById(id).name).toBe('Cafeteria link');
  });

  it('a bulk edit of the label follows too, and a geometry-only bulk edit renames nothing', () => {
    init();
    const id = st().addZone('TOUCH_BUTTON');
    st().updateZones([id], (z) => ({ defaultConfig: { ...(z.defaultConfig || {}), label: 'Map' } }), true);
    expect(zoneById(id).name).toBe('Map');
    st().updateZones([id], () => ({ x: 5 }), true);
    expect(zoneById(id).name).toBe('Map');
  });

  it('filling the blank placeholder with a Button names it after its label', () => {
    init([{ id: 'ph', name: 'Full Screen', widgetType: 'EMPTY', x: 0, y: 0, width: 100, height: 100, zIndex: 1, sortOrder: 0, sceneId: null } as Zone]);
    st().setZoneWidget('ph', 'TOUCH_BUTTON', 'touch-button-basic', { label: 'Start here' });
    expect(zoneById('ph').name).toBe('Start here');
    // …and turning that Button into Text gives it a Text name, not the old label.
    st().setZoneWidget('ph', 'TEXT', 'text-basic', undefined);
    expect(zoneById('ph').name).toBe(`${widgetLabel('TEXT')} 1`);
  });
});
