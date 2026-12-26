/**
 * The phone header on a new school (2026-12-25): the administrator has the
 * alert trigger before anyone opened Emergency settings. The set-up link
 * stands beside it where the header has room, and alone only where alerts are
 * switched off. The real TopToolbar and the real rule.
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
let mockTenant: Record<string, unknown> | undefined;
jest.mock('@/hooks/use-api', () => ({
  useTenantBranding: () => ({ data: undefined }),
  useTenantStatus: () => ({ data: mockTenant }),
  usePasskeys: () => ({ data: { passkeys: [], max: 10 } }),
}));
let mockShell = 'v1';
jest.mock('@/lib/mobile-shell-pref', () => ({ useMobileShell: () => ({ shell: mockShell, loaded: true }) }));
jest.mock('@/hooks/use-tenant-copy', () => ({ useTenantCopy: () => ({ vertical: 'K12', roleLabel: (r: string) => r }) }));
jest.mock('@/components/emergency/EmergencyTriggerModal', () => ({ EmergencyTriggerModal: () => null }));
jest.mock('../SchoolSwitcher', () => ({ SchoolSwitcher: () => null }));
jest.mock('../NotificationsBell', () => ({ NotificationsBell: () => null }));
jest.mock('../ProfileEditModal', () => ({ ProfileEditModal: () => null }));
jest.mock('../../help/HelpDrawer', () => ({ HelpDrawer: () => null }));

import { TopToolbar } from '../TopToolbar';
import { useAppStore } from '@/lib/store';

const trigger = () => screen.queryByLabelText('Trigger emergency');
const setup = () => screen.queryByLabelText('Set up emergency alerts');

beforeEach(() => {
  mockShell = 'v1';
  mockTenant = { emergencyEnabledEffective: true, panicLockdownPlaylistId: null };
  act(() => {
    useAppStore.setState({
      user: { id: 'u1', email: 'a', role: 'SCHOOL_ADMIN', tenantId: 't1' } as never,
      activeTenant: 'school-1',
      isEmergencyActive: false,
      emergencyDrillOnly: null,
    });
  });
});

it('a new school has the trigger, with the set-up link beside it', () => {
  render(<TopToolbar />);
  expect(trigger()).toBeInTheDocument();
  expect(setup()).toHaveAttribute('href', '/school-1/settings/emergency');
});

it('the classic header has the trigger alone; its menu carries the link', () => {
  mockShell = 'classic';
  render(<TopToolbar />);
  expect(trigger()).toBeInTheDocument();
  expect(setup()).toBeNull();
});

it('alerts switched off and nothing set up: the link alone', () => {
  mockTenant = { emergencyEnabledEffective: false };
  render(<TopToolbar />);
  expect(trigger()).toBeNull();
  expect(setup()).toBeInTheDocument();
});

it('during an alert the header shows the alert, not the set-up link', () => {
  act(() => useAppStore.setState({ isEmergencyActive: true }));
  render(<TopToolbar />);
  expect(setup()).toBeNull();
  expect(screen.getByTestId('toolbar-emergency-pill')).toBeInTheDocument();
});
