/**
 * The limits on invitations that are settings rather than flow (invite-limits.ts). What a refused
 * invitation leaves behind is in onboarding.service.spec.ts, "how many may go out".
 */
import { OnboardingController } from './onboarding.controller';
import { invitesPerOrgPerDay } from './invite-limits';

describe('limits on invitations', () => {
  it('POST /invites takes 20 a minute from one address, like its siblings', () => {
    const limitOf = (handler: unknown) => [
      Reflect.getMetadata('THROTTLER:LIMITdefault', handler as object),
      Reflect.getMetadata('THROTTLER:TTLdefault', handler as object),
    ];
    expect(limitOf(OnboardingController.prototype.createInvite)).toEqual([20, 60_000]);
    expect(limitOf(OnboardingController.prototype.createUserDirect)).toEqual([20, 60_000]);
  });

  it('an organisation sends up to 500 a day unless INVITES_PER_ORG_PER_DAY says otherwise', () => {
    expect(invitesPerOrgPerDay({})).toBe(500);
    expect(invitesPerOrgPerDay({ INVITES_PER_ORG_PER_DAY: '2000' })).toBe(2000);
    expect(invitesPerOrgPerDay({ INVITES_PER_ORG_PER_DAY: '1' })).toBe(1);
  });

  it('a value that is not a whole number above 0 is ignored, so a typo never stops invitations', () => {
    for (const v of ['', ' ', '0', '-5', '12.5', 'lots', '1e999', 'NaN']) {
      expect(invitesPerOrgPerDay({ INVITES_PER_ORG_PER_DAY: v })).toBe(500);
    }
  });
});
