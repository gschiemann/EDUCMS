import { act, renderHook } from '@testing-library/react';
const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockRouter = { push: mockPush, replace: mockReplace };
const mockClear = jest.fn();
const mockQueryClient = { clear: mockClear };
jest.mock('next/navigation', () => ({ useRouter: () => mockRouter }));
jest.mock('@tanstack/react-query', () => ({ useQueryClient: () => mockQueryClient }));
jest.mock('@/lib/api-client', () => ({ apiFetch: jest.fn() }));
import { apiFetch } from '@/lib/api-client';
import { useTenantSwitch } from '../use-tenant-switch';
import { setRememberMarker, hasRememberMarker } from '@/lib/session-client';
import { useUIStore } from '@/store/ui-store';
beforeEach(() => {
  jest.clearAllMocks(); localStorage.clear();
  useUIStore.setState({ user: { id: 'operator', tenantId: 'home' } as never, token: 'old' });
  (apiFetch as jest.Mock).mockResolvedValue({ access_token: 'new', user: { id: 'operator', tenantId: 'child', tenantSlug: 'child' } });
});
for (const remembered of [true, false]) {
  it(`switching keeps the original remember choice (${remembered}) and records the last workspace`, async () => {
    setRememberMarker(remembered);
    const { result } = renderHook(() => useTenantSwitch());
    await act(async () => { expect(await result.current.switchToTenant({ id: 'child', slug: 'child' })).toEqual({ ok: true }); });
    expect(hasRememberMarker()).toBe(remembered);
    expect(useUIStore.getState().user?.tenantId).toBe('child');
    expect(localStorage.getItem('edu_cms_last_school')).toBe('child');
    expect(mockClear).toHaveBeenCalledTimes(1);
    expect(mockPush).toHaveBeenCalledWith('/child/dashboard');
  });
}

it('takes the history entry’s place when asked, at an address read after the answer', async () => {
  const { result } = renderHook(() => useTenantSwitch());
  await act(async () => { await result.current.switchToTenant({ id: 'child', slug: 'child' }, () => '/child/screens?x=1', { replace: true }); });
  expect(mockReplace).toHaveBeenCalledWith('/child/screens?x=1', { scroll: false });
  expect(mockPush).not.toHaveBeenCalled();
});
it('changes nothing when the switch is no longer wanted by the time it is answered', async () => {
  const { result } = renderHook(() => useTenantSwitch());
  await act(async () => {
    expect(await result.current.switchToTenant({ id: 'child', slug: 'child' }, undefined, { isCurrent: () => false }))
      .toEqual({ ok: false, superseded: true });
  });
  expect(useUIStore.getState().token).toBe('old');
  expect(mockClear).not.toHaveBeenCalled();
  expect(mockPush).not.toHaveBeenCalled();
});
it('hands on the API’s code for a refusal', async () => {
  (apiFetch as jest.Mock).mockRejectedValue(Object.assign(new Error('No'), { code: 'TENANT_SWITCH_NOT_AUTHORIZED' }));
  const { result } = renderHook(() => useTenantSwitch());
  await act(async () => {
    expect(await result.current.switchToTenant({ id: 'child', slug: 'child' }))
      .toEqual({ ok: false, error: 'No', code: 'TENANT_SWITCH_NOT_AUTHORIZED' });
  });
});
