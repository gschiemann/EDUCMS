/**
 * Who sees the desktop alert trigger (2026-12-02).
 *
 * The Sidebar is the desktop's only trigger (the phone header's is
 * `md:hidden`). It was wrapped in `<RoleGate allowedRoles={['admin']}>`, so
 * staff an administrator had deliberately given alert authority
 * (`canTriggerPanic`) saw nothing — while the server would have honoured
 * their alert. And "has alert content" looked at three of the six types, so
 * a school that set up only Hold, Secure or Medical saw "Set up alerts".
 *
 * Renders the REAL Sidebar with the real store and the real capability rule.
 */
import { act, render, screen } from '@testing-library/react';

jest.mock('next/navigation', () => ({
  usePathname: () => '/school-1/dashboard',
  useParams: () => ({ schoolId: 'school-1' }),
}));
jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ children, ...props }: { children?: React.ReactNode } & Record<string, unknown>) => <a {...props}>{children}</a>,
}));
let mockTenant: Record<string, unknown> | undefined = {};
jest.mock('@/hooks/use-api', () => ({
  useTenantBranding: () => ({ data: undefined }),
  useTenantStatus: () => ({ data: mockTenant }),
  usePendingAssets: () => ({ data: [] }),
  useSubmissions: () => ({ data: [] }),
}));
jest.mock('@/hooks/use-tenant-copy', () => ({
  useTenantCopy: () => ({ vertical: 'K12', roleLabel: (r: string) => r }),
}));
jest.mock('@/components/emergency/EmergencyTriggerModal', () => ({ EmergencyTriggerModal: () => null }));

import { Sidebar } from '../Sidebar';
import { useAppStore } from '@/lib/store';

// By role and name — what a person (and a screen reader) finds — so the same
// assertions read the same on the code before this change.
const trigger = () => screen.queryByRole('button', { name: 'Emergency' });
const setupLink = () => screen.queryByRole('link', { name: 'Set up alerts' });

const ADMIN = { id: 'u1', email: 'a', role: 'SCHOOL_ADMIN', tenantId: 't1' };
const DELEGATED = { id: 'u2', email: 'b', role: 'CONTRIBUTOR', tenantId: 't1', canTriggerPanic: true };
const STAFF = { id: 'u3', email: 'c', role: 'CONTRIBUTOR', tenantId: 't1', canTriggerPanic: false };
const VIEWER_FLAGGED = { id: 'u4', email: 'd', role: 'RESTRICTED_VIEWER', tenantId: 't1', canTriggerPanic: true };

function seed(user: Record<string, unknown>, isEmergencyActive = false) {
  act(() => {
    useAppStore.setState({
      user: user as never,
      activeTenant: 'school-1',
      overlayOpenCount: 0,
      mobileSidebarOpen: false,
      isEmergencyActive,
      emergencyDrillOnly: null,
    });
  });
}

beforeEach(() => {
  window.localStorage.clear();
  mockTenant = { panicLockdownPlaylistId: 'p1' };
});

describe('the desktop trigger follows alert authority, not the admin role', () => {
  it('an administrator sees the trigger', () => {
    seed(ADMIN);
    render(<Sidebar />);
    expect(trigger()).toBeInTheDocument();
  });

  it('delegated staff (a CONTRIBUTOR with canTriggerPanic) see the trigger', () => {
    seed(DELEGATED);
    render(<Sidebar />);
    expect(trigger()).toBeInTheDocument();
  });

  it('staff without the grant see no trigger, no setup link and no emergency block at all', () => {
    seed(STAFF);
    render(<Sidebar />);
    expect(screen.queryByTestId('sidebar-emergency')).toBeNull();
    expect(trigger()).toBeNull();
    expect(setupLink()).toBeNull();
  });

  it('a RESTRICTED_VIEWER sees no trigger even with the flag — the API refuses them', () => {
    seed(VIEWER_FLAGGED);
    render(<Sidebar />);
    expect(screen.queryByTestId('sidebar-emergency')).toBeNull();
    expect(trigger()).toBeNull();
    expect(setupLink()).toBeNull();
  });

  it('delegated staff see the live status pill during an alert, as administrators do', () => {
    seed(DELEGATED, true);
    render(<Sidebar />);
    expect(screen.getByTestId('sidebar-emergency-pill')).toBeInTheDocument();
  });
});

describe('"has alert content" counts all six types and their portrait twins', () => {
  it.each([
    ['Hold', { panicHoldPlaylistId: 'h' }],
    ['Secure', { panicSecurePlaylistId: 's' }],
    ['Medical', { panicMedicalPlaylistId: 'm' }],
    ['a portrait board only', { panicEvacuatePortraitPlaylistId: 'ep' }],
  ])('a school that set up only %s gets the trigger, not "Set up alerts"', (_label, tenant) => {
    mockTenant = tenant;
    seed(ADMIN);
    render(<Sidebar />);
    expect(trigger()).toBeInTheDocument();
    expect(setupLink()).toBeNull();
  });

  it('an administrator of a new school sees the trigger, with "Set up alerts" beside it', () => {
    mockTenant = { emergencyEnabledEffective: true, panicLockdownPlaylistId: null };
    seed(ADMIN);
    render(<Sidebar />);
    expect(trigger()).toBeInTheDocument();
    expect(setupLink()).toHaveAttribute('href', '/school-1/settings/emergency');
  });

  it('an administrator still has the trigger when the tenant answer is missing', () => {
    mockTenant = undefined;
    seed(ADMIN);
    render(<Sidebar />);
    expect(trigger()).toBeInTheDocument();
    expect(setupLink()).toBeNull();
  });

  it('where alerts are switched off and nothing is set up, only "Set up alerts" shows', () => {
    mockTenant = { emergencyEnabledEffective: false };
    seed(ADMIN);
    render(<Sidebar />);
    expect(setupLink()).toBeInTheDocument();
    expect(trigger()).toBeNull();
  });

  it('delegated staff, who cannot open Emergency settings, get the trigger there instead of a dead link', () => {
    mockTenant = {};
    seed(DELEGATED);
    render(<Sidebar />);
    expect(trigger()).toBeInTheDocument();
    expect(setupLink()).toBeNull();
  });
});
