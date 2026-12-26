/**
 * VenueOS staff press a customer with a lock in the organisation list: the page where they ask that
 * customer opens. It used to try the switch, be refused, and say the access "has ended".
 */
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const push = jest.fn();
const switchToTenant = jest.fn(async () => ({ ok: true }));
const tenants = [
  { id: 'v', name: 'VenueOS', slug: 'venueos', parentId: null, supportAccess: 'internal' },
  { id: 'c1', name: 'Alpha Diner', slug: 'alpha', parentId: null, supportAccess: null },
  { id: 'l1', name: 'North', slug: 'north', parentId: 'c1', supportAccess: null },
  { id: 'c2', name: 'Beta', slug: 'beta', parentId: null, supportAccess: 'grant' },
];
jest.mock('next/navigation', () => ({ usePathname: () => '/venueos/screens', useRouter: () => ({ push }) }));
jest.mock('@/hooks/use-api', () => ({ useAccessibleTenants: () => ({ data: { current: 'v', tenants } }) }));
jest.mock('@/lib/store', () => ({ useAppStore: (sel: (s: unknown) => unknown) => sel({ activeTenant: 'venueos' }) }));
jest.mock('@/hooks/use-tenant-switch', () => ({ useTenantSwitch: () => ({ switchToTenant, switchingId: null, error: null }) }));
jest.mock('@/hooks/use-tenant-copy', () => ({ useTenantCopy: () => ({ orgSingular: 'Organization', groupSingular: 'Primary' }) }));

import { SchoolSwitcher } from '../SchoolSwitcher';

beforeEach(() => {
  push.mockClear();
  switchToTenant.mockClear();
  render(<SchoolSwitcher />);
  fireEvent.click(screen.getByRole('button', { name: /VenueOS/ }));
});
afterEach(cleanup);

it('a locked customer opens the page where VenueOS asks them, and nothing is switched', () => {
  fireEvent.click(screen.getByRole('button', { name: /Alpha Diner(?!.*location)/i }));
  expect(push).toHaveBeenCalledWith('/super/customers/c1#customer-access');
  expect(switchToTenant).not.toHaveBeenCalled();
});

it('a locked location opens its organisation’s page', () => {
  fireEvent.click(screen.getByRole('button', { name: /Expand|Show/i }));
  fireEvent.click(screen.getByRole('button', { name: /North/ }));
  expect(push).toHaveBeenCalledWith('/super/customers/c1#customer-access');
  expect(switchToTenant).not.toHaveBeenCalled();
});

it('a customer who said yes is still entered at once', () => {
  fireEvent.click(screen.getByRole('button', { name: /Beta/ }));
  expect(switchToTenant).toHaveBeenCalledWith({ id: 'c2', slug: 'beta' }, '/beta/screens');
  expect(push).not.toHaveBeenCalled();
});
