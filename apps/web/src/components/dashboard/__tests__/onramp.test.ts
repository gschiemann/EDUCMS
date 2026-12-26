import { fleetStatusKind, onrampProgress, onrampSteps, type OnrampInput } from '../onramp';

const base: OnrampInput = {
  role: 'SCHOOL_ADMIN',
  tenantBase: '/acme',
  autoBrandingEnabled: false,
  brandingAdopted: false,
  starterTemplateId: null,
  hasOwnContent: false,
  screensCount: 0,
  hasLiveSchedule: false,
  approvalRequired: false,
  submissionsCount: 0,
};
const ids = (input: Partial<OnrampInput>) => onrampSteps({ ...base, ...input }).map((s) => s.id);

describe('onrampSteps — only what the role can do', () => {
  it('gives an administrator board, pair and publish', () => {
    for (const role of ['SUPER_ADMIN', 'DISTRICT_ADMIN', 'SCHOOL_ADMIN']) {
      expect(ids({ role })).toEqual(['board', 'pair', 'publish']);
    }
  });

  it('gives an Editor no pairing; they publish, and send for review only where approval is required', () => {
    expect(ids({ role: 'CONTRIBUTOR' })).toEqual(['board', 'publish']);
    expect(ids({ role: 'CONTRIBUTOR', approvalRequired: true })).toEqual(['board', 'submit']);
    // An administrator's schedule is never held.
    expect(ids({ role: 'SCHOOL_ADMIN', approvalRequired: true })).toEqual(['board', 'pair', 'publish']);
  });

  it('gives a Viewer, or an unknown role, nothing', () => {
    expect(ids({ role: 'RESTRICTED_VIEWER' })).toEqual([]);
    expect(ids({ role: undefined })).toEqual([]);
    expect(ids({ role: 'SOMETHING_NEW' })).toEqual([]);
  });
});

describe('onrampSteps — ticked from data, one story with the starter board', () => {
  it('a seeded starter board is the first step, already done, and links to its builder', () => {
    const [board] = onrampSteps({ ...base, starterTemplateId: 'tpl-1' });
    expect(board).toMatchObject({ id: 'board', variant: 'ready', done: true, href: '/acme/templates/builder/tpl-1' });
  });

  it('without a starter board, the board step is done once the tenant has content of its own', () => {
    expect(onrampSteps(base)[0]).toMatchObject({ variant: 'make', done: false, href: '/acme/templates' });
    expect(onrampSteps({ ...base, hasOwnContent: true })[0].done).toBe(true);
  });

  it('pairing and publishing tick from screens and live schedules', () => {
    const steps = onrampSteps({ ...base, screensCount: 1, hasLiveSchedule: true });
    expect(steps.find((s) => s.id === 'pair')!.done).toBe(true);
    expect(steps.find((s) => s.id === 'publish')!.done).toBe(true);
  });

  it('an Editor’s second step ticks once they have sent something for review', () => {
    const steps = onrampSteps({ ...base, role: 'CONTRIBUTOR', approvalRequired: true, submissionsCount: 2 });
    expect(steps.find((s) => s.id === 'submit')!.done).toBe(true);
    const live = onrampSteps({ ...base, role: 'CONTRIBUTOR', hasLiveSchedule: true });
    expect(live.find((s) => s.id === 'publish')!.done).toBe(true);
  });
});

describe('onrampProgress', () => {
  it('counts, names the next step and retires when all are done', () => {
    const fresh = onrampProgress(onrampSteps({ ...base, starterTemplateId: 't' }));
    expect(fresh).toMatchObject({ done: 1, total: 3, complete: false });
    expect(fresh.next!.id).toBe('pair');
    const finished = onrampProgress(onrampSteps({ ...base, starterTemplateId: 't', screensCount: 2, hasLiveSchedule: true }));
    expect(finished).toMatchObject({ done: 3, total: 3, complete: true, next: null });
  });

  it('an empty list is never "complete" (a Viewer has no onramp, not a finished one)', () => {
    expect(onrampProgress([]).complete).toBe(false);
  });
});

describe('fleetStatusKind — claims only what was measured', () => {
  it('says nothing is paired instead of "all systems normal" with zero screens', () => {
    expect(fleetStatusKind({ total: 0, activeTotal: 0, incidentCount: 0, stale: 0 })).toBe('noScreens');
  });
  it('leads with attention whenever something is down or waiting', () => {
    expect(fleetStatusKind({ total: 0, activeTotal: 0, incidentCount: 2, stale: 0 })).toBe('attention');
    expect(fleetStatusKind({ total: 3, activeTotal: 3, incidentCount: 1, stale: 0 })).toBe('attention');
  });
  it('separates screens off on purpose, slow check-ins, and all online', () => {
    expect(fleetStatusKind({ total: 2, activeTotal: 0, incidentCount: 0, stale: 0 })).toBe('noneExpected');
    expect(fleetStatusKind({ total: 2, activeTotal: 2, incidentCount: 0, stale: 1 })).toBe('someSlow');
    expect(fleetStatusKind({ total: 2, activeTotal: 2, incidentCount: 0, stale: 0 })).toBe('allOnline');
  });
});

describe('onrampSteps — the first-run branding wizard is reachable from the dashboard', () => {
  it('leads an administrator\'s steps with "Make it yours", linking the wizard, behind its flag', () => {
    const steps = onrampSteps({ ...base, autoBrandingEnabled: true });
    expect(steps.map((s) => s.id)).toEqual(['brand', 'board', 'pair', 'publish']);
    expect(steps[0]).toMatchObject({ href: '/onboarding/branding', done: false });
    expect(ids({ autoBrandingEnabled: false })).not.toContain('brand');
  });

  it('is done once a brand is on file', () => {
    expect(onrampSteps({ ...base, autoBrandingEnabled: true, brandingAdopted: true })[0].done).toBe(true);
  });

  it('is never offered to an Editor or a Viewer (the wizard\'s scrape and adopt are admin-only)', () => {
    expect(ids({ role: 'CONTRIBUTOR', autoBrandingEnabled: true })).not.toContain('brand');
    expect(ids({ role: 'RESTRICTED_VIEWER', autoBrandingEnabled: true })).toEqual([]);
  });
});

describe('onrampSteps — your name and language', () => {
  it('ends every role\'s steps with My account while the person has no name, done once they have one', () => {
    const admin = onrampSteps({ ...base, hasName: false });
    expect(admin.map((s) => s.id)).toEqual(['board', 'pair', 'publish', 'profile']);
    expect(admin[3]).toMatchObject({ href: '/acme/account', done: false });
    expect(ids({ role: 'CONTRIBUTOR', hasName: false })).toEqual(['board', 'publish', 'profile']);
    expect(onrampSteps({ ...base, hasName: true })[3].done).toBe(true);
  });

  it('is not offered to a Viewer, and not at all when the caller does not say', () => {
    expect(ids({ role: 'RESTRICTED_VIEWER', hasName: false })).toEqual([]);
    expect(ids({})).not.toContain('profile');
  });
});
