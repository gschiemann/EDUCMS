/**
 * /[schoolId]/settings/test-integrations — the old address always ends
 * somewhere (2026-12-04). Staff reach the tool, a customer reaches Settings,
 * and a session with no role does not wait on a spinner for one.
 */
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';

const replace = jest.fn();
let state: { user: { role?: string } | null; authRestoring: boolean };

jest.mock('next/navigation', () => ({
  useRouter: () => ({ replace }),
  useParams: () => ({ schoolId: 'acme' }),
}));
jest.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
jest.mock('@/store/ui-store', () => ({
  useUIStore: (sel: (s: typeof state) => unknown) => sel(state),
}));

import TestIntegrationsMovedPage from '../page';

beforeEach(() => {
  replace.mockReset();
  state = { user: null, authRestoring: false };
});
afterEach(cleanup);

it('sends staff to the owner console', () => {
  state.user = { role: 'SUPER_ADMIN' };
  render(<TestIntegrationsMovedPage />);
  expect(replace).toHaveBeenCalledTimes(1);
  expect(replace).toHaveBeenCalledWith('/super/test-integrations');
});

it.each(['DISTRICT_ADMIN', 'SCHOOL_ADMIN', 'CONTRIBUTOR', 'RESTRICTED_VIEWER'])('sends a %s to the Settings home', (role) => {
  state.user = { role };
  render(<TestIntegrationsMovedPage />);
  expect(replace).toHaveBeenCalledTimes(1);
  expect(replace).toHaveBeenCalledWith('/acme/settings');
});

it('waits while the sign-in is still being restored, and no longer', () => {
  state.authRestoring = true;
  const { rerender } = render(<TestIntegrationsMovedPage />);
  expect(screen.getByRole('status')).toBeInTheDocument();
  expect(replace).not.toHaveBeenCalled();

  // The restore ends with no user: leave instead of spinning.
  state = { user: null, authRestoring: false };
  rerender(<TestIntegrationsMovedPage />);
  expect(replace).toHaveBeenCalledTimes(1);
  expect(replace).toHaveBeenCalledWith('/acme/account');
});

it('a session with no role goes to My account at once', () => {
  render(<TestIntegrationsMovedPage />);
  expect(replace).toHaveBeenCalledWith('/acme/account');
});

it('a profile with no role is treated the same way', () => {
  state.user = {};
  render(<TestIntegrationsMovedPage />);
  expect(replace).toHaveBeenCalledWith('/acme/account');
});
