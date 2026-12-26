/**
 * The dashboard trigger modal names WHERE the alert goes (2026-12-25).
 *
 * The page is named by its address; the alert goes to the session's
 * organisation. A person with several organisations can have the two apart, and
 * the dialog showed only a count. Proven on the real component and catalog:
 *   1. the reach line names the session's organisation, on the type step and
 *      on the confirm step; without a loaded answer it is absent and the alert
 *      still sends;
 *   2. the notice shows only when the page's organisation is another one, by
 *      slug or id, also when the store already holds the session's (a
 *      restored session);
 *   3. "Switch to" calls the shared switch with the current path and closes; a
 *      failed switch says so and leaves the dialog usable;
 *   4. a send in that state still goes to the session's organisation.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const broadcastEmergency = jest.fn();
jest.mock('@/lib/emergency-send', () => ({
  broadcastEmergency: (...args: unknown[]) => broadcastEmergency(...args),
}));
const fetchEmergencyTargets = jest.fn();
jest.mock('@/lib/emergency-api', () => ({
  fetchEmergencyTargets: (...args: unknown[]) => fetchEmergencyTargets(...args),
}));
jest.mock('@sentry/nextjs', () => ({ captureException: jest.fn() }));
const toastError = jest.fn();
jest.mock('sonner', () => ({ toast: { error: (...args: unknown[]) => toastError(...args) } }));

let mockParams: { schoolId?: string } | null = null;
let mockPath = '/maple-valley/screens';
jest.mock('next/navigation', () => ({
  useParams: () => mockParams,
  usePathname: () => mockPath,
}));
let mockTenants: { current: string; tenants: unknown[] } | undefined;
let mockTenantsBroken = false;
jest.mock('@/hooks/use-api', () => ({
  useAccessibleTenants: () => {
    if (mockTenantsBroken) throw new Error('broken');
    return { data: mockTenants };
  },
}));
const switchToTenant = jest.fn();
let mockSwitchError: string | null = null;
jest.mock('@/hooks/use-tenant-switch', () => ({
  useTenantSwitch: () => ({ switchToTenant, switchingId: null, error: mockSwitchError }),
}));

import { EmergencyTriggerModal } from '@/components/emergency/EmergencyTriggerModal';
import { useUIStore } from '@/store/ui-store';

const DISTRICT = { id: 'd1', name: 'Maple Valley School District', slug: 'maple-valley', parentId: null };
const CEDAR = { id: 'c1', name: 'Cedar Elementary', slug: 'cedar', parentId: 'd1' };
const TARGETS = {
  tenantId: 'd1',
  tenantName: DISTRICT.name,
  allScreensCount: 3,
  groups: [{ id: 'g1', name: 'Gym', tenantId: 'd1', tenantName: DISTRICT.name, screenCount: 2 }],
  screens: [
    { id: 's1', name: 'Lobby', location: null, online: true, groupId: null, groupName: null, tenantId: 'c1', tenantName: CEDAR.name, displayScreenCount: 1 },
  ],
};

function openPage(slugOrId: string, store = slugOrId) {
  mockParams = { schoolId: slugOrId };
  mockPath = `/${slugOrId}/screens`;
  useUIStore.setState({ activeTenant: store });
}

const tree = (onClose: () => void) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <EmergencyTriggerModal onClose={onClose} />
  </QueryClientProvider>
);
async function renderModal() {
  const onClose = jest.fn();
  const utils = await act(async () => render(tree(onClose)));
  return { onClose, ...utils };
}
function confirmLockdown() {
  fireEvent.click(screen.getByTestId('emergency-type-lockdown'));
  fireEvent.change(screen.getByPlaceholderText('LOCKDOWN'), { target: { value: 'lockdown' } });
}
async function fire() {
  await act(async () => {
    fireEvent.click(screen.getByTestId('emergency-fire'));
  });
}
const notice = () => screen.queryByTestId('emergency-other-organisation');

beforeEach(() => {
  broadcastEmergency.mockReset().mockResolvedValue({ success: true, overrideId: 'ovr_1' });
  fetchEmergencyTargets.mockReset().mockResolvedValue(TARGETS);
  switchToTenant.mockReset().mockResolvedValue({ ok: true });
  toastError.mockReset();
  mockSwitchError = null;
  mockTenantsBroken = false;
  mockTenants = { current: 'd1', tenants: [DISTRICT, CEDAR] };
  useUIStore.setState({
    token: 'tok',
    user: { id: 'u1', email: 'dana', role: 'DISTRICT_ADMIN', tenantId: 'd1' } as ReturnType<typeof useUIStore.getState>['user'],
    isEmergencyActive: false,
    activeEmergencyOverrideId: null,
  });
  openPage('maple-valley');
});

describe('the reach line', () => {
  it('names the organisation and the count on the type step and on the confirm step', async () => {
    await renderModal();
    const words = 'Goes to Maple Valley School District: all 3 screens';
    await waitFor(() => expect(screen.getByTestId('emergency-reach')).toHaveTextContent(words));
    confirmLockdown();
    expect(screen.getByTestId('emergency-confirm-reach')).toHaveTextContent(words);
    expect(screen.getByPlaceholderText('LOCKDOWN')).toHaveAccessibleDescription(words);
    expect(notice()).toBeNull();
  });

  it('names a chosen target with the organisation', async () => {
    await renderModal();
    await screen.findByTestId('emergency-reach');
    fireEvent.click(screen.getByTestId('emergency-choose-screens'));
    fireEvent.click(screen.getByTestId('target-option-group-g1'));
    expect(screen.getByTestId('emergency-reach')).toHaveTextContent('Goes to Maple Valley School District: Gym group · 2 screens');
  });

  it('names the school too when the chosen screen is at a school below', async () => {
    await renderModal();
    await screen.findByTestId('emergency-reach');
    fireEvent.click(screen.getByTestId('emergency-choose-screens'));
    fireEvent.click(screen.getByTestId('target-option-screen-s1'));
    expect(screen.getByTestId('emergency-reach')).toHaveTextContent(
      'Goes to Maple Valley School District: Lobby · 1 screen, at Cedar Elementary',
    );
  });

  it.each([
    ['has not arrived', () => fetchEmergencyTargets.mockReturnValue(new Promise(() => {}))],
    ['failed', () => fetchEmergencyTargets.mockRejectedValue(new Error('offline'))],
    ['is about another organisation', () => fetchEmergencyTargets.mockResolvedValue({ ...TARGETS, tenantId: 'c1', tenantName: CEDAR.name })],
  ])('is absent when the answer %s, and the alert still sends', async (_label, arrange) => {
    arrange();
    mockTenants = undefined;
    await renderModal();
    expect(screen.queryByTestId('emergency-reach')).toBeNull();
    expect(notice()).toBeNull();
    confirmLockdown();
    await fire();
    expect(broadcastEmergency).toHaveBeenCalledWith({ schoolId: 'd1', type: 'lockdown', triggeredBy: 'u1', token: 'tok' });
  });
});

describe('the page belongs to another organisation', () => {
  const WORDS =
    'You are looking at Cedar Elementary, but you are signed in to Maple Valley School District. This alert goes to Maple Valley School District.';

  it.each([
    ['its slug', 'cedar', 'cedar'],
    ['its id', 'c1', 'c1'],
    ['its slug, with the session already restored into the store', 'cedar', 'maple-valley'],
  ])('says so when the address holds %s', async (_label, address, store) => {
    openPage(address, store);
    await renderModal();
    expect(notice()).toHaveAttribute('role', 'alert');
    expect(notice()).toHaveTextContent(WORDS);
  });

  it('says nothing when the address holds the session organisation, by slug or id', async () => {
    openPage('d1');
    await renderModal();
    expect(notice()).toBeNull();
  });

  it('uses the store when the page has no organisation in its address', async () => {
    mockParams = {};
    useUIStore.setState({ activeTenant: 'cedar' });
    await renderModal();
    expect(notice()).toHaveTextContent(WORDS);
  });

  it('still says so when the session organisation has no known name', async () => {
    openPage('cedar');
    mockTenants = { current: 'd1', tenants: [CEDAR] };
    fetchEmergencyTargets.mockRejectedValue(new Error('offline'));
    await renderModal();
    expect(notice()).toHaveTextContent('This alert goes to the organization you are signed in to.');
  });

  it('a send without switching goes to the session organisation, and the confirm step names it', async () => {
    openPage('cedar');
    await renderModal();
    await screen.findByTestId('emergency-reach');
    confirmLockdown();
    expect(screen.getByTestId('emergency-confirm-reach')).toHaveTextContent('Goes to Maple Valley School District: all 3 screens');
    await fire();
    expect(broadcastEmergency).toHaveBeenCalledWith({ schoolId: 'd1', type: 'lockdown', triggeredBy: 'u1', token: 'tok' });
    expect(switchToTenant).not.toHaveBeenCalled();
  });

  it('"Switch to" switches to the page organisation on the same page, then closes', async () => {
    openPage('c1');
    const { onClose } = await renderModal();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Switch to Cedar Elementary' }));
    });
    expect(switchToTenant).toHaveBeenCalledWith({ id: 'c1', slug: 'cedar' }, '/cedar/screens');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(broadcastEmergency).not.toHaveBeenCalled();
  });

  it('a failed switch says so, stays open, and the alert still sends', async () => {
    openPage('cedar');
    switchToTenant.mockImplementation(async () => {
      mockSwitchError = 'refused';
      return { ok: false, error: 'refused' };
    });
    const { onClose, rerender } = await renderModal();
    await act(async () => {
      fireEvent.click(screen.getByTestId('emergency-switch-organisation'));
    });
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => rerender(tree(onClose)));
    expect(screen.getByTestId('emergency-switch-failed')).toHaveTextContent('Couldn’t switch to Cedar Elementary.');
    confirmLockdown();
    await fire();
    expect(broadcastEmergency).toHaveBeenCalledTimes(1);
  });

  it('a notice that breaks never takes the trigger dialog with it', async () => {
    openPage('cedar');
    mockTenantsBroken = true;
    jest.spyOn(console, 'error').mockImplementation(() => {});
    await renderModal();
    expect(notice()).toBeNull();
    confirmLockdown();
    await fire();
    expect(broadcastEmergency).toHaveBeenCalledTimes(1);
  });

  it('cannot be switched while an alert is being sent', async () => {
    openPage('cedar');
    broadcastEmergency.mockReturnValue(new Promise(() => {}));
    await renderModal();
    confirmLockdown();
    await fire();
    expect(screen.getByTestId('emergency-switch-organisation')).toBeDisabled();
  });

  it('an alert that fails after the page changed is still reported', async () => {
    openPage('cedar');
    let fail: (e: Error) => void = () => {};
    broadcastEmergency.mockReturnValue(new Promise((_, reject) => { fail = reject; }));
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const { unmount } = await renderModal();
    confirmLockdown();
    await fire();
    unmount();
    await act(async () => fail(new Error('no network')));
    expect(toastError).toHaveBeenCalledWith(
      expect.stringContaining('alert was NOT sent to screens'),
      expect.objectContaining({ description: 'no network' }),
    );
  });
});
