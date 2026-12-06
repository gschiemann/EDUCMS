import { otaTargetVersion, isStaleOtaMessage, isNewerThanRunning } from '../otaTargetVersion';

describe('otaTargetVersion — the update label names the build being installed', () => {
  it('reads the pushed field build from the NEEDS_TAP message, not the stable release', () => {
    // The Player's own words today (OtaInstallReceiver.needsTapMessage, a staged commit).
    const msg = 'v1.1.45-field.1 is downloaded and waiting for a person: on the screen press Back, choose Install v1.1.45-field.1, then select Install (OK on the remote, or tap it).';
    expect(otaTargetVersion(msg, '1.1.29')).toBe('1.1.45-field.1');
  });

  it('reads it from every wording of the waiting-for-a-person message — new, older players and the server\'s own', () => {
    // A raised dialog (the Player today, then an older Player's sentence).
    expect(otaTargetVersion("Android's Install dialog for v1.1.46 is open on the screen — select Install (OK on the remote, or tap it).", '1.1.29')).toBe('1.1.46');
    expect(otaTargetVersion('Android on this screen needs someone to tap Install for v1.1.45-field.1. Press Install now on the screen, then tap Install.', '1.1.29')).toBe('1.1.45-field.1');
    // The sentence the API stores when it holds the push (apps/api push-tracking.ts).
    expect(otaTargetVersion(
      'Android on this screen is waiting for someone to confirm the install of v1.1.29. At the screen: press Back, choose Install v1.1.29, then select Install (OK on the remote, or tap it).',
      null,
    )).toBe('1.1.29');
    expect(otaTargetVersion(
      'v1.1.29 (offered 2026-10-26T09:00:00.000Z) did not install; the screen is still on v1.1.23. Android on this screen needs someone to confirm the install. At the screen: press Back, choose Install v1.1.29, then select Install (OK on the remote, or tap it).',
      null,
    )).toBe('1.1.29');
  });

  it('reads a plain progress message', () => {
    expect(otaTargetVersion('v1.1.46', '1.1.29')).toBe('1.1.46');
    expect(otaTargetVersion('Installing v1.1.46-field.2 now', null)).toBe('1.1.46-field.2');
  });

  it('falls back to the public latest version when no OTA message names one', () => {
    expect(otaTargetVersion(null, '1.1.29')).toBe('1.1.29');
    expect(otaTargetVersion('Update failed — will retry', '1.1.29')).toBe('1.1.29');
    expect(otaTargetVersion(undefined, null)).toBeNull();
  });
});

describe('otaTargetVersion — a stored message never offers a build the screen has passed (2026-12-04)', () => {
  // LED Poster 3: a 2026-10-26 push of v1.1.54-field.1, held FAILED and never
  // cancelled, outlived a clean install of v1.1.68.
  const ledPoster3 = 'Android on this screen needs someone to tap Install for v1.1.54-field.1. Press Install now on the screen, then tap Install.';

  it('ignores an older build named in the message and does not fall back to a build that is not newer', () => {
    expect(otaTargetVersion(ledPoster3, '1.1.68', '1.1.68')).toBeNull();
    expect(isStaleOtaMessage(ledPoster3, '1.1.68')).toBe(true);
  });

  it('falls back to the public latest when it is newer than the running build', () => {
    expect(otaTargetVersion(ledPoster3, '1.1.68', '1.1.60')).toBe('1.1.68');
  });

  it('still names a newer pushed field build', () => {
    expect(otaTargetVersion('v1.1.70-field.1 is downloaded and waiting for a person', '1.1.68', '1.1.68')).toBe('1.1.70-field.1');
    expect(isStaleOtaMessage('v1.1.70-field.1 is downloaded', '1.1.68')).toBe(false);
  });

  it('the build already running is never an update; another field candidate of the same line is', () => {
    expect(isNewerThanRunning('1.1.68', '1.1.68')).toBe(false);
    expect(isNewerThanRunning('v1.1.68', '1.1.68')).toBe(false);
    expect(isNewerThanRunning('1.1.54-field.1', '1.1.68')).toBe(false);
    expect(isNewerThanRunning('1.1.45-field.2', '1.1.45-field.1')).toBe(true);
    expect(isStaleOtaMessage('Installed v1.1.68', '1.1.68')).toBe(true);
  });

  it('without a known running version keeps the old behaviour (cannot prove stale)', () => {
    expect(otaTargetVersion(ledPoster3, '1.1.68')).toBe('1.1.54-field.1');
    expect(otaTargetVersion(ledPoster3, '1.1.68', null)).toBe('1.1.54-field.1');
    expect(isStaleOtaMessage(ledPoster3, null)).toBe(false);
    expect(isStaleOtaMessage('Update failed — will retry', '1.1.68')).toBe(false);
  });
});
