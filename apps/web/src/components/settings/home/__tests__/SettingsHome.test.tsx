/**
 * The Settings Overview — the body of `/settings`, drawn inside the shell
 * (one navigation, 2026-12-11; first written for the 2026-10-26 home).
 *
 *   - it draws no title, no search box and no area tiles of its own: the
 *     shell's header and menu are the only ones (the shell's own tests cover
 *     those);
 *   - on a phone, where no rail sits beside the page, it lists the same menu
 *     rows the rail has;
 *   - an admin sees ONE clear link to Activity (owner decision 4: not in the
 *     sidebar);
 *   - an Editor or Viewer is sent to My account (owner decision 1);
 *   - "Needs attention" quotes the server, at most three lines, each with
 *     its fix as the button;
 *   - the Emergency card's status is the server's verdict, never invented.
 */
import { render, screen, within } from '@testing-library/react';
import { SettingsShellProvider } from '../../shell/SettingsShellContext';

const replace = jest.fn();
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace, prefetch: jest.fn() }),
  usePathname: () => '/springfield/settings',
  useParams: () => ({ schoolId: 'springfield' }),
}));
jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));

let role = 'DISTRICT_ADMIN';
jest.mock('@/store/ui-store', () => ({
  useUIStore: Object.assign((sel: any) => sel({ user: { role } }), { getState: () => ({}), setState: () => {} }),
}));
let mobile = false;
jest.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => mobile }));
let vertical = 'K12';
jest.mock('@/hooks/use-tenant-copy', () => ({ useTenantCopy: () => ({ vertical }) }));
jest.mock('@/hooks/use-api', () => ({ useTenant: () => ({ data: { name: 'Lincoln Unified' } }) }));

let readiness: any = null;
const readinessEnabled = jest.fn();
jest.mock('@/hooks/use-settings-cc', () => ({
  useEmergencyReadiness: (opts: { enabled: boolean }) => {
    readinessEnabled(opts.enabled);
    return { data: opts.enabled ? readiness : undefined, isLoading: false };
  },
}));
let billing: any = null;
jest.mock('@/components/billing/billing-summary', () => ({
  useBillingSummary: (enabled: boolean) => ({ data: enabled ? billing : undefined }),
}));

import { SettingsHome } from '../SettingsHome';

function mount() {
  return render(
    <SettingsShellProvider>
      <SettingsHome />
    </SettingsShellProvider>,
  );
}

beforeEach(() => {
  role = 'DISTRICT_ADMIN';
  vertical = 'K12';
  mobile = false;
  readiness = null;
  billing = null;
  replace.mockReset();
  readinessEnabled.mockReset();
});

it('an admin sees the organization, Activity and My account — and no second title, search or menu', () => {
  mount();
  expect(screen.getByText('Lincoln Unified')).toBeInTheDocument();
  // The shell draws the title, the search and the menu. A second copy here is
  // what made the home a different kind of page from the ones it led to.
  expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
  expect(screen.queryByTestId('settings-home-search')).toBeNull();
  expect(screen.queryByRole('navigation')).toBeNull();
  const activity = screen.getByTestId('settings-home-activity');
  expect(activity).toHaveAttribute('href', '/springfield/audit');
  expect(activity).toHaveTextContent('Activity');
  expect(screen.getByTestId('settings-home-account')).toHaveAttribute('href', '/springfield/account');
  expect(replace).not.toHaveBeenCalled();
});

it('on a phone it lists every area and its pages: the rows of the desktop rail', () => {
  mobile = true;
  mount();
  const list = screen.getByTestId('settings-all-pages');
  for (const [id, name, href] of [
    ['organization', 'Organization', '/springfield/settings/branding'],
    ['emergency', 'Emergency', '/springfield/settings/emergency'],
    ['team', 'Team', '/springfield/settings/people'],
    ['connections', 'Connections', '/springfield/settings/integrations'],
    ['billing', 'Plan & billing', '/springfield/settings/billing'],
    ['advanced', 'Support & API', '/springfield/settings/support-access'],
  ]) {
    const row = within(list).getByTestId(`settings-rail-${id}`);
    expect(row).toHaveTextContent(name);
    expect(row).toHaveAttribute('href', href);
  }
  expect(within(list).getByRole('link', { name: 'Single sign-on' })).toHaveAttribute('href', '/springfield/settings/people/sso');
  // You are on the Overview, and search is in the header: neither is repeated.
  expect(within(list).queryByTestId('settings-rail-overview')).toBeNull();
  expect(within(list).queryByTestId('settings-search-button')).toBeNull();
});

it('a location admin is listed only the pages a location admin can open', () => {
  role = 'SCHOOL_ADMIN';
  mobile = true;
  mount();
  const list = screen.getByTestId('settings-all-pages');
  expect(within(list).getByTestId('settings-rail-organization')).toHaveAttribute('href', '/springfield/settings/branding');
  expect(within(list).queryByRole('link', { name: 'Single sign-on' })).toBeNull();
  expect(within(list).queryByRole('link', { name: 'Locations' })).toBeNull();
  expect(within(list).queryByRole('link', { name: 'API keys & webhooks' })).toBeNull();
});

it.each(['CONTRIBUTOR', 'RESTRICTED_VIEWER'])('%s is sent to My account and fires no admin reads', (r) => {
  role = r;
  mount();
  expect(replace).toHaveBeenCalledWith('/springfield/account');
  expect(screen.queryByTestId('settings-all-pages')).toBeNull();
  expect(screen.queryByTestId('settings-home-activity')).toBeNull();
  expect(readinessEnabled).toHaveBeenCalledWith(false);
});

it('quotes the server under "Needs attention", fix first, at most three lines', () => {
  readiness = {
    verdict: 'NEEDS_ATTENTION',
    items: [
      { key: 'content', status: 'ok', code: 'content.allStandard' },
      { key: 'delivery', status: 'ok', code: 'delivery.ok' },
      { key: 'screens', status: 'missing', code: 'screens.none', params: { total: 0, online: 0 } },
      { key: 'staff', status: 'warn', code: 'staff.one', params: { count: 1 } },
      { key: 'exercise', status: 'warn', code: 'exercise.never' },
    ],
  };
  billing = { state: 'trial', daysLeft: 3, prices: { monthlyCents: 0, annualCents: 0 } };
  mount();
  const list = screen.getByTestId('settings-home-attention');
  const lines = within(list).getAllByRole('listitem');
  expect(lines).toHaveLength(3);
  expect(within(lines[0]).getByText('Only one person can send an alert.')).toBeInTheDocument();
  expect(within(lines[0]).getByRole('link', { name: 'Choose people' })).toHaveAttribute('href', '/springfield/settings/people');
  expect(within(lines[1]).getByText('No screens are paired yet, so an alert would reach no one.')).toBeInTheDocument();
  expect(within(lines[1]).getByRole('link', { name: 'Pair a screen' })).toHaveAttribute('href', '/springfield/screens');
  // The Emergency status row says what the server said, and opens Emergency.
  expect(screen.getByTestId('settings-home-area-emergency')).toHaveAttribute('href', '/springfield/settings/emergency');
  expect(screen.getByTestId('settings-home-status-emergency')).toHaveTextContent('Needs attention');
  expect(screen.getByTestId('settings-home-status-billing')).toHaveTextContent('Free trial · 3 days left');
});

it('a ready organization shows no attention list and a Ready emergency card', () => {
  readiness = { verdict: 'READY', items: [] };
  billing = { state: 'active', prices: { monthlyCents: 0, annualCents: 0 } };
  mount();
  expect(screen.queryByTestId('settings-home-attention')).toBeNull();
  expect(screen.getByTestId('settings-home-status-emergency')).toHaveTextContent('Ready');
  expect(screen.getByTestId('settings-home-status-billing')).toHaveTextContent('Active');
});
