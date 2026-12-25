import { ALL_PRESETS, SUPERSEDED_PRESET_IDS } from './ensure-system-presets';

/** The room panel confirms bookings it never saves, so it is not offered. */
describe('meeting room panel', () => {
  it('is a real preset that is out of the gallery', () => {
    expect(ALL_PRESETS.some((p: any) => p.id === 'preset-kiosk-office-room')).toBe(true);
    expect(SUPERSEDED_PRESET_IDS.has('preset-kiosk-office-room')).toBe(true);
  });
});
