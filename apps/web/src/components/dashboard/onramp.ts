/**
 * The day-1 onramp: ONE list of first steps on the dashboard, each ticked from
 * data the dashboard has already loaded, showing only what the signed-in role
 * can actually do.
 *
 * Before this, a new owner saw two stories at once — a fixed "1. Connect a
 * Screen 2. Upload an asset 3. Create a playlist" card that never marked
 * anything done, and directly under it "Your first board is ready", which says
 * the opposite — and a Viewer was shown the same three admin steps although
 * every one of them answers 403 for that role. The first-run branding wizard
 * (paste your website → colors → suggested apps) was only ever entered from the
 * self-serve sign-up form, so nobody created by claim link, set-up link or
 * invite could find it.
 *
 * What each role can do is the API's own gate, not a guess:
 *   - pair a screen: POST /screens/pair — admins only;
 *   - publish live: admins, and Editors unless the organization has "require
 *     approval" on: then an Editor's schedule is a draft until an admin
 *     approves the submission (schedules.controller);
 *   - edit a board / upload / create a playlist: admins and Editors;
 *   - branding scrape + adopt: admins only (branding.controller);
 *   - a Viewer (RESTRICTED_VIEWER) is read-only: no onramp at all.
 *
 * Pure: no hooks, no requests. Everything it reads is already mounted on the
 * dashboard, so the onramp adds no network call and no timer (rulebook §13).
 */

export type OnrampStepId = 'brand' | 'board' | 'pair' | 'publish' | 'submit' | 'profile';

export interface OnrampStep {
  id: OnrampStepId;
  done: boolean;
  href: string;
  /** For `board`: whether we already built one (title/description differ). */
  variant?: 'ready' | 'make';
}

export interface OnrampInput {
  role: string | null | undefined;
  /** `/<tenant>` prefix for in-app links. */
  tenantBase: string;
  /** The existing AUTO_BRANDING flag — the wizard's own switch. */
  autoBrandingEnabled: boolean;
  /** The tenant has adopted a brand (a scraped source URL or a display name). */
  brandingAdopted: boolean;
  /** The seeded starter board's template id, when there is one. */
  starterTemplateId: string | null;
  /** The tenant has content of its own (an asset, or playlists beyond the seed). */
  hasOwnContent: boolean;
  screensCount: number;
  /** Any schedule that is live (isActive !== false). */
  hasLiveSchedule: boolean;
  /** The organization's "require approval before content goes live". */
  approvalRequired: boolean;
  /** Submissions this person has sent for review. */
  submissionsCount: number;
  /**
   * The signed-in person has a first or last name on file. When given, a last
   * step points at My account (name + language) — an owner opened by a claim
   * or set-up link has no name, and the setup screen cannot save one (that
   * account may reach only the setup routes). Omitted: no such step.
   */
  hasName?: boolean;
}

const ADMIN_ROLES = new Set(['SUPER_ADMIN', 'DISTRICT_ADMIN', 'SCHOOL_ADMIN']);

export function isOnrampAdmin(role: string | null | undefined): boolean {
  return !!role && ADMIN_ROLES.has(role);
}

export function onrampSteps(input: OnrampInput): OnrampStep[] {
  const { role, tenantBase } = input;
  const admin = isOnrampAdmin(role);
  const editor = role === 'CONTRIBUTOR';
  if (!admin && !editor) return [];

  const board: OnrampStep = input.starterTemplateId
    ? {
        id: 'board',
        variant: 'ready',
        done: true,
        href: `${tenantBase}/templates/builder/${input.starterTemplateId}`,
      }
    : { id: 'board', variant: 'make', done: input.hasOwnContent, href: `${tenantBase}/templates` };

  const profile: OnrampStep[] =
    input.hasName === undefined ? [] : [{ id: 'profile', done: input.hasName, href: `${tenantBase}/account` }];

  const publish: OnrampStep = { id: 'publish', done: input.hasLiveSchedule, href: `${tenantBase}/playlists` };

  if (editor) {
    const last: OnrampStep = input.approvalRequired
      ? { id: 'submit', done: input.submissionsCount > 0, href: `${tenantBase}/playlists` }
      : publish;
    return [board, last, ...profile];
  }

  const steps: OnrampStep[] = [];
  if (input.autoBrandingEnabled) {
    steps.push({ id: 'brand', done: input.brandingAdopted, href: '/onboarding/branding' });
  }
  steps.push(board);
  steps.push({ id: 'pair', done: input.screensCount > 0, href: `${tenantBase}/screens` });
  steps.push(publish);
  steps.push(...profile);
  return steps;
}

export function onrampProgress(steps: OnrampStep[]): { done: number; total: number; complete: boolean; next: OnrampStep | null } {
  const done = steps.filter((s) => s.done).length;
  return {
    done,
    total: steps.length,
    complete: steps.length > 0 && done === steps.length,
    next: steps.find((s) => !s.done) ?? null,
  };
}

/**
 * The status line's headline — a claim no bigger than what was measured.
 * "All systems normal" used to show in green with zero screens paired: nothing
 * had been measured at all. Screen status and pending approvals are all this
 * line reads, so that is all it says.
 */
export type FleetStatusKind = 'noScreens' | 'attention' | 'noneExpected' | 'someSlow' | 'allOnline';

export function fleetStatusKind(f: {
  total: number;
  activeTotal: number;
  incidentCount: number;
  stale: number;
}): FleetStatusKind {
  if (f.incidentCount > 0) return 'attention';
  if (f.total === 0) return 'noScreens';
  if (f.activeTotal === 0) return 'noneExpected';
  if (f.stale > 0) return 'someSlow';
  return 'allOnline';
}
