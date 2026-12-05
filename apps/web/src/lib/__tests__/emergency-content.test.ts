import { ALERT_CONTENT_FIELDS, hasAlertContent, showsAlertTrigger } from '../emergency-content';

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
  it('someone who can set alerts up sees the trigger once any content exists, the setup link before', () => {
    expect(showsAlertTrigger({ panicSecurePortraitPlaylistId: 'p' }, true)).toBe(true);
    expect(showsAlertTrigger({}, true)).toBe(false);
    expect(showsAlertTrigger(undefined, true)).toBe(false);
  });

  it('delegated staff, who cannot open Emergency settings, always see the trigger', () => {
    expect(showsAlertTrigger({}, false)).toBe(true);
    expect(showsAlertTrigger(undefined, false)).toBe(true);
  });
});
