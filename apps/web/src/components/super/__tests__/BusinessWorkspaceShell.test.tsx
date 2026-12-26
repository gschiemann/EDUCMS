/** @jest-environment jsdom */
/**
 * The owner console's frame: the app's own menu parts with the console's
 * entries, the page being looked at marked, the developer pages folded away,
 * and an account to sign out of.
 */
import { act, fireEvent, render, screen, within } from '@testing-library/react';

let mockPath = '/super';
let mockRole = 'SUPER_ADMIN';
const mockLogout = jest.fn();
jest.mock('next/navigation', () => ({ usePathname: () => mockPath }));
jest.mock('@/hooks/use-customer-console', () => ({ useBusinessHydrated: () => true }));
jest.mock('@/hooks/use-api', () => ({ usePasskeys: () => ({ data: undefined }) }));
jest.mock('@/hooks/use-bottom-sheet', () => ({ useBottomSheet: () => undefined }));
jest.mock('@/components/layout/ProfileEditModal', () => ({ ProfileEditModal: () => null }));
jest.mock('@/components/branding/BrandStyleInjector', () => ({ applyBrandDefault: () => undefined }));
jest.mock('@/components/layout/BrandMark', () => ({ BrandMark: () => null }));
jest.mock('@/lib/store', () => {
  const state = () => ({
    user: { email: 'owner@example.invalid', firstName: 'Sam', lastName: 'Owner', role: mockRole, tenantSlug: 'internal' },
    activeTenant: 'internal', logout: mockLogout, overlayOpenCount: 0, setMoreSheetOpen: () => undefined,
  });
  const useAppStore = Object.assign((pick: (s: Record<string, unknown>) => unknown) => pick(state()), { getState: state });
  return { useAppStore };
});

import BusinessWorkspaceShell from '../BusinessWorkspaceShell';
import { OPEN_PLATFORM_TOOLS } from '../console-menu';

const show = () => render(<BusinessWorkspaceShell><p>the page</p></BusinessWorkspaceShell>);
const sideMenu = () => within(within(screen.getByRole('complementary')).getByRole('navigation'));

beforeEach(() => { mockPath = '/super'; mockRole = 'SUPER_ADMIN'; });

it('lists the owner\'s pages in order, each with its own icon', () => {
  show();
  const links = sideMenu().getAllByRole('link');
  expect(links.map((l) => l.textContent)).toEqual(['Overview', 'Customers', 'Invoices', 'Profit', 'Screen updates', 'Field builds', 'Bug reports', 'AI']);
  expect(new Set(links.map((l) => l.querySelector('svg')?.innerHTML)).size).toBe(8);
});

it.each([
  ['/super', 'Overview'], ['/super/customers/c1', 'Customers'], ['/super/bugs/b1', 'Bug reports'], ['/super/efficiency', 'Efficiency monitor'],
])('marks %s as %s and nothing else', (path, name) => {
  mockPath = path;
  show();
  expect(sideMenu().getAllByRole('link').filter((l) => l.getAttribute('aria-current') === 'page').map((l) => l.textContent)).toEqual([name]);
});

it('keeps the developer pages folded until asked, and open around the page being looked at', () => {
  const { unmount } = show();
  const group = sideMenu().getByRole('button', { name: 'For developers' });
  expect(group.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(group);
  expect(sideMenu().getByRole('link', { name: 'Scoreboard simulator' })).toBeTruthy();
  unmount();
  mockPath = '/super/cts-simulator';
  show();
  expect(sideMenu().getByRole('button', { name: 'For developers' }).getAttribute('aria-expanded')).toBe('true');
});

it('the Platform tools entry asks the overview to unfold them', () => {
  const asked = jest.fn();
  window.addEventListener(OPEN_PLATFORM_TOOLS, asked);
  show();
  fireEvent.click(sideMenu().getByRole('button', { name: 'For developers' }));
  fireEvent.click(sideMenu().getByRole('link', { name: 'Platform tools' }));
  window.removeEventListener(OPEN_PLATFORM_TOOLS, asked);
  expect(asked).toHaveBeenCalledTimes(1);
});

it('shows who is signed in and a way out, and the first stop skips to the content', () => {
  const { container } = show();
  const side = within(screen.getByRole('complementary'));
  expect(side.getByText('Sam Owner')).toBeTruthy();
  expect(side.getByRole('button', { name: /^sign out$/i })).toBeTruthy();
  const first = container.querySelector('a, button') as HTMLAnchorElement;
  expect(first.getAttribute('href')).toBe('#main-content');
  expect(container.querySelectorAll('main')).toHaveLength(1);
  expect(container.querySelector('main')?.id).toBe('main-content');
});

it('on a phone the rest of the menu, the language and sign-out are in More, and a choice closes it', () => {
  show();
  fireEvent.click(document.getElementById('mobile-more-tab') as HTMLElement);
  const sheet = within(screen.getByTestId('more-sheet'));
  expect(sheet.getByRole('link', { name: 'Bug reports' })).toBeTruthy();
  expect(sheet.getByRole('button', { name: /Español/ })).toBeTruthy();
  expect(sheet.getByRole('button', { name: /^sign out$/i })).toBeTruthy();
  const link = sheet.getByRole('link', { name: 'AI' });
  link.addEventListener('click', (e) => e.preventDefault());
  act(() => { fireEvent.click(link); });
  expect(screen.queryByTestId('more-sheet')).toBeNull();
});

it('shows no page and no menu to anyone else', () => {
  mockRole = 'DISTRICT_ADMIN';
  show();
  expect(screen.queryByText('the page')).toBeNull();
  expect(screen.queryByRole('navigation')).toBeNull();
});
