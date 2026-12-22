import { revealTargetOptions } from '../reveal-targets';

const words = { none: 'Nothing', missing: (id: string) => `Not on this template (${id})`, unnamed: 'Unnamed widget' };

describe('"Show a widget when tapped" choices', () => {
  it('lists the other widgets by name, after "Nothing"; never itself or the placeholder', () => {
    const zones = [
      { id: 'self', name: 'Room finder' },
      { id: 'map-a', name: 'Floor 1 map' },
      { id: 'ph', name: 'Full Screen', widgetType: 'EMPTY' },
      { id: 'map-b', name: '  ' },
    ];
    expect(revealTargetOptions(zones, 'self', [], words)).toEqual([
      ['', 'Nothing'], ['map-a', 'Floor 1 map'], ['map-b', 'Unnamed widget'],
    ]);
  });

  it('keeps an id typed before this change selectable, saying it is gone', () => {
    const out = revealTargetOptions([{ id: 'map-a', name: 'Map' }], 'self', ['map-a', 'old-id', '', undefined], words);
    expect(out).toEqual([['', 'Nothing'], ['map-a', 'Map'], ['old-id', 'Not on this template (old-id)']]);
  });
});
