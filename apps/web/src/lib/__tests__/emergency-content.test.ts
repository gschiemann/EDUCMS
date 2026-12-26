import { ALERT_CONTENT_FIELDS, hasAlertContent, showsAlertSetup, showsAlertTrigger } from '../emergency-content';

/**
 * "Has alert content" counts all six types and their portrait twins. The
 * chrome used to look at Lockdown, Weather and Evacuate (landscape) only, so
 * a school with only Hold, Secure or Medical was told to set up alerts.
 */
describe('hasAlertContent', () => {
  it('lists the six types, landscape and portrait — twelve fields', () => {
    expect(ALERT_CONTENT_FIELDS).toHaveLength(12);
    for (const type of ['Hold', 'Secure', 'Lockdown', 'Evacuate', 'Weather', 'Medical']) {
      expect(ALERT_CONTENT_FIELDS).toContain(`panic${type}PlaylistId`);
      expect(ALERT_CONTENT_FIELDS).toContain(`panic${type}PortraitPlaylistId`);
    }
  });

  it.each(ALERT_CONTENT_FIELDS.map((f) => [f]))('%s alone counts as content', (field) => {
    expect(hasAlertContent({ [field]: 'playlist-1' })).toBe(true);
  });

  it('a school that set up only Hold, Secure or Medical has content', () => {
    expect(hasAlertContent({ panicHoldPlaylistId: 'h' })).toBe(true);
    expect(hasAlertContent({ panicSecurePlaylistId: 's' })).toBe(true);
    expect(hasAlertContent({ panicMedicalPlaylistId: 'm' })).toBe(true);
  });

  it('no playlist set is no content', () => {
    expect(hasAlertContent({})).toBe(false);
    expect(
      hasAlertContent(Object.fromEntries(ALERT_CONTENT_FIELDS.map((f) => [f, null]))),
    ).toBe(false);
    expect(hasAlertContent({ panicHoldPlaylistId: '' })).toBe(false);
  });

  it('no tenant answer yet is no content', () => {
    expect(hasAlertContent(undefined)).toBe(false);
    expect(hasAlertContent(null)).toBe(false);
    expect(hasAlertContent('x')).toBe(false);
  });

  it('other fields do not count', () => {
    expect(hasAlertContent({ drillLockdownPlaylistId: 'd', panicDefaultPlaylistId: 'x' })).toBe(false);
  });
});

describe('showsAlertTrigger', () => {
  const NEW_SCHOOL = {
    ...Object.fromEntries(ALERT_CONTENT_FIELDS.map((f) => [f, null])),
    emergencyEnabledEffective: true,
  };

  it('a new school has the trigger before anyone opened Emergency settings, and the setup link with it', () => {
    expect(showsAlertTrigger(NEW_SCHOOL, true)).toBe(true);
    expect(showsAlertSetup(NEW_SCHOOL, true)).toBe(true);
  });

  it('a missing or failed tenant answer never takes the trigger away', () => {
    expect(showsAlertTrigger(undefined, true)).toBe(true);
    expect(showsAlertTrigger(null, true)).toBe(true);
    expect(showsAlertTrigger({}, true)).toBe(true);
    expect(showsAlertSetup(undefined, true)).toBe(false);
  });

  it('alerts switched off: only the setup link, unless content is set up', () => {
    expect(showsAlertTrigger({ emergencyEnabledEffective: false }, true)).toBe(false);
    expect(showsAlertSetup({ emergencyEnabledEffective: false }, true)).toBe(true);
    expect(showsAlertTrigger({ emergencyEnabledEffective: false, panicSecurePortraitPlaylistId: 'p' }, true)).toBe(true);
  });

  it('the setup link goes once any content exists, and is never for delegated staff', () => {
    expect(showsAlertSetup({ panicSecurePortraitPlaylistId: 'p' }, true)).toBe(false);
    expect(showsAlertSetup(NEW_SCHOOL, false)).toBe(false);
  });

  it('delegated staff, who cannot open Emergency settings, always see the trigger', () => {
    expect(showsAlertTrigger({}, false)).toBe(true);
    expect(showsAlertTrigger(undefined, false)).toBe(true);
  });
});
