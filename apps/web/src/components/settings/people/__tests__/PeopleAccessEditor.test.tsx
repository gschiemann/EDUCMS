/**
 * People & access editor (Settings Command Center §7.8, 2026-09-02).
 *
 * Mocked at `apiFetch` rather than at the hooks, so the REAL use-api hooks
 * run with their REAL URLs and bodies — that is what proves the invite
 * fallback reads the server's `emailDelivered:false` and that the rank
 * mirror decides which row controls exist.
 */
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const apiFetch = jest.fn();
jest.mock('@/lib/api-client', () => ({
  apiFetch: (path: string, opts?: unknown) => apiFetch(path, opts),
}));

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));

let caller = { id: 'me', role: 'DISTRICT_ADMIN', tenantVertical: 'K12' };
jest.mock('@/store/ui-store', () => ({
  useUIStore: (sel: (s: unknown) => unknown) => sel({ user: caller }),
}));

import { PeopleAccessEditor } from '../PeopleAccessEditor';

const ME = { id: 'me', email: 'me@x.edu', role: 'DISTRICT_ADMIN', firstName: 'Dee', lastName: 'Admin', mfaRequired: true, mfaEnrolled: true, status: 'ACTIVE' };
const PEER = { id: 'peer', email: 'peer@x.edu', role: 'DISTRICT_ADMIN', firstName: null, lastName: null, mfaRequired: false, mfaEnrolled: false, status: 'ACTIVE' };
const JUNIOR = { id: 'jr', email: 'jr@x.edu', role: 'CONTRIBUTOR', firstName: 'Jo', lastName: 'Junior', mfaRequired: false, mfaEnrolled: false, status: 'ACTIVE' };
const INVITED = { id: 'inv', email: 'new@x.edu', role: 'CONTRIBUTOR', firstName: null, lastName: null, mfaRequired: false, mfaEnrolled: false, status: 'INVITED' };

function mockApi(users: unknown[], overrides: Record<string, unknown> = {}) {
  apiFetch.mockImplementation(async (path: string) => {
    if (path === '/users') return users;
    if (path === '/tenants/me/content-approval') return { enabled: false };
    if (path in overrides) return overrides[path];
    return {};
  });
}

/**
 * 2026-12-04 (redesign, F-30) — a person's actions sit under the row's one
 * "Manage" button. These tests are about the actions, so every row is opened
 * first; the closed row is pinned in PeopleAccessEditor.test.tsx.
 */
let rowOpener: MutationObserver | null = null;
afterEach(() => { rowOpener?.disconnect(); rowOpener = null; });

function openAllRows() {
  for (const b of screen.queryAllByTestId(/^people-row-menu-/)) {
    if (b.getAttribute('aria-expanded') !== 'true') fireEvent.click(b);
  }
}

function renderEditor() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const view = render(
    <QueryClientProvider client={qc}>
      <PeopleAccessEditor ssoManageable ssoHref="/t1/settings/people/sso" securityHref="/t1/account" />
    </QueryClientProvider>,
  );
  // Rows arrive after the first render; open each as it appears.
  openAllRows();
  rowOpener?.disconnect();
  rowOpener = new MutationObserver(() => openAllRows());
  rowOpener.observe(document.body, { childList: true, subtree: true });
  return view;
}

/** The <li> that holds a given member's row. */
function rowFor(email: string): HTMLElement {
  const cell = screen.getAllByText(email)[0];
  const li = cell.closest('li');
  if (!li) throw new Error(`no row for ${email}`);
  return li as HTMLElement;
}

beforeEach(() => {
  caller = { id: 'me', role: 'DISTRICT_ADMIN', tenantVertical: 'K12' };
  apiFetch.mockReset();
});

it('hides every lifecycle control on a PEER row and on the caller’s own row', async () => {
  mockApi([ME, PEER, JUNIOR]);
  renderEditor();
  await screen.findByText('jr@x.edu');

  // A DISTRICT_ADMIN may not act on another DISTRICT_ADMIN (canAssignRole says
  // no) — the server would 403, so no button is rendered at all.
  const peer = rowFor('peer@x.edu');
  expect(within(peer).queryByRole('button')).toBeNull();
  expect(within(peer).getByRole('combobox')).toBeDisabled();

  // Nor on themselves: self-delete / self-demotion stay blocked.
  const self = rowFor('me@x.edu');
  expect(within(self).queryByRole('button')).toBeNull();
  expect(within(self).getByRole('combobox')).toBeDisabled();

  // A junior row keeps all three actions and an editable role.
  const junior = rowFor('jr@x.edu');
  expect(within(junior).getByRole('combobox')).toBeEnabled();
  // "Manage" (2026-12-04), then under it: 2FA policy, locations & screens
  // (2026-10-11), change email (2026-10-10), disable, remove.
  expect(within(junior).getAllByRole('button').length).toBe(6);
});

it('never offers SUPER_ADMIN in the invite role picker', async () => {
  mockApi([JUNIOR]);
  renderEditor();
  fireEvent.click(screen.getByRole('button', { name: /invite user/i }));
  const select = await screen.findByLabelText('Role');
  const values = Array.from(select.querySelectorAll('option')).map((o) => (o as HTMLOptionElement).value);
  expect(values).not.toContain('SUPER_ADMIN');
  expect(values).toContain('CONTRIBUTOR');
});

// The API lets a caller assign only roles strictly below their own rank
// (apps/api/src/auth/role-assignment.ts). The pickers offer exactly that.
describe('role pickers offer only what the caller can grant', () => {
  const optionValues = (select: HTMLElement) =>
    Array.from(select.querySelectorAll('option')).map((o) => (o as HTMLOptionElement).value);

  it('an organization owner is not offered their own rank when inviting', async () => {
    mockApi([JUNIOR]);
    renderEditor();
    fireEvent.click(screen.getByRole('button', { name: /invite user/i }));
    expect(optionValues(await screen.findByLabelText('Role'))).toEqual(['SCHOOL_ADMIN', 'CONTRIBUTOR', 'RESTRICTED_VIEWER']);
  });

  it('a location admin is offered Editor and Viewer only', async () => {
    caller = { id: 'me', role: 'SCHOOL_ADMIN', tenantVertical: 'K12' };
    mockApi([JUNIOR]);
    renderEditor();
    fireEvent.click(screen.getByRole('button', { name: /invite user/i }));
    expect(optionValues(await screen.findByLabelText('Role'))).toEqual(['CONTRIBUTOR', 'RESTRICTED_VIEWER']);
  });

  it('a member row offers only grantable roles and still shows its own value', async () => {
    mockApi([ME, PEER, JUNIOR]);
    renderEditor();
    await screen.findByText('jr@x.edu');
    expect(optionValues(within(rowFor('jr@x.edu')).getByRole('combobox'))).toEqual(['SCHOOL_ADMIN', 'CONTRIBUTOR', 'RESTRICTED_VIEWER']);
    const peer = within(rowFor('peer@x.edu')).getByRole('combobox');
    expect(peer).toHaveValue('DISTRICT_ADMIN');
    expect(peer).toBeDisabled();
  });

  it('a rank refusal from the API reads as a sentence, never the server text', async () => {
    apiFetch.mockImplementation(async (path: string) => {
      if (path === '/users') return [JUNIOR];
      if (path === '/tenants/me/content-approval') return { enabled: false };
      if (path === '/invites') {
        const err: Error & { status?: number } = new Error("Your role (DISTRICT_ADMIN) cannot assign role 'DISTRICT_ADMIN'. Allowed: SCHOOL_ADMIN");
        err.status = 403;
        throw err;
      }
      return {};
    });
    renderEditor();
    fireEvent.click(screen.getByRole('button', { name: /invite user/i }));
    fireEvent.click(await screen.findByRole('button', { name: /email invite link/i }));
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'new@x.edu' } });
    fireEvent.click(screen.getByRole('button', { name: /^invite$/i }));
    expect(await screen.findByText('You can only give a role below your own. Choose another role.')).toBeInTheDocument();
    expect(screen.queryByText(/DISTRICT_ADMIN/)).toBeNull();
  });
});

// The platform operator's role is not a customer's: it is never listed to a
// customer, and the page names each role one way.
describe('role names on the People page', () => {
  it('a customer never sees the platform role in the filter or the roles list', async () => {
    mockApi([ME, JUNIOR]);
    renderEditor();
    await screen.findByText('jr@x.edu');
    const filter = screen.getByLabelText('Filter by role');
    const values = Array.from(filter.querySelectorAll('option')).map((o) => (o as HTMLOptionElement).value);
    expect(values).not.toContain('SUPER_ADMIN');
    expect(screen.queryByText('Platform Admin')).toBeNull();
    expect(screen.queryByText(/Platform owner/)).toBeNull();
  });

  it('the platform role is listed to a caller who holds it', async () => {
    caller = { id: 'me', role: 'SUPER_ADMIN', tenantVertical: 'K12' };
    mockApi([JUNIOR]);
    renderEditor();
    await screen.findByText('jr@x.edu');
    const filter = screen.getByLabelText('Filter by role');
    expect(Array.from(filter.querySelectorAll('option')).map((o) => (o as HTMLOptionElement).value)).toContain('SUPER_ADMIN');
  });

  it('the page names each role the way its role menus do, in every language', () => {
    // The role labels are Super Admin / Admin / Editor / Viewer
    // (i18n/vertical-copy.ts); the page's own sentences used to call the
    // top role "organization admin(istrator)" and the Editor "Contributor".
    const catalogs = {
      en: [/organization admin/i, /contributor/i],
      es: [/administrador(es)? de la organización/i, /colaborador/i],
      zh: [/组织管理员/, /贡献者/],
    } as const;
    for (const [locale, banned] of Object.entries(catalogs)) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const people = require(`../../../../i18n/messages/${locale}.json`).settings.cc.people;
      // The sentences only — role ids such as CONTRIBUTOR are keys, not copy.
      const values = (o: unknown): string[] =>
        typeof o === 'string' ? [o] : o && typeof o === 'object' ? Object.values(o).flatMap(values) : [];
      const text = values(people).join('\n');
      for (const re of banned) expect({ locale, match: text.match(re)?.[0] ?? null }).toEqual({ locale, match: null });
    }
  });
});

it('shows the copyable accept link when the API reports email was not delivered', async () => {
  mockApi([JUNIOR]);
  apiFetch.mockImplementation(async (path: string) => {
    if (path === '/users') return [JUNIOR];
    if (path === '/tenants/me/content-approval') return { enabled: false };
    if (path === '/invites') return { emailDelivered: false, acceptUrl: 'https://app.example/accept/tok123' };
    return {};
  });
  renderEditor();

  fireEvent.click(screen.getByRole('button', { name: /invite user/i }));
  fireEvent.click(await screen.findByRole('button', { name: /email invite link/i }));
  fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'new@x.edu' } });
  fireEvent.click(screen.getByRole('button', { name: /^invite$/i }));

  const field = await screen.findByLabelText('Invitation accept link');
  expect(field).toHaveValue('https://app.example/accept/tok123');
  expect(screen.getByText(/Email isn't set up/i)).toBeInTheDocument();
});

// 2026-11-18: this test used to pin "no link when the mail was sent". Two
// invitations were accepted by the recipients' mail server and never reached
// an inbox, and the administrator had no link to hand over. "Sent" is not
// "arrived", so the one-time link now stays on screen every time.
it('reports a real invite as sent AND keeps the one-time link on screen', async () => {
  apiFetch.mockImplementation(async (path: string) => {
    if (path === '/users') return [JUNIOR];
    if (path === '/tenants/me/content-approval') return { enabled: false };
    if (path === '/invites') return { emailDelivered: true, acceptUrl: 'https://app.example/accept/tok123' };
    return {};
  });
  renderEditor();

  fireEvent.click(screen.getByRole('button', { name: /invite user/i }));
  fireEvent.click(await screen.findByRole('button', { name: /email invite link/i }));
  fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'new@x.edu' } });
  fireEvent.click(screen.getByRole('button', { name: /^invite$/i }));

  await screen.findByText('Invitation sent to new@x.edu.');
  expect(screen.getByLabelText('Invitation accept link')).toHaveValue('https://app.example/accept/tok123');
  expect(screen.getByText(/If it does not arrive, send them this one-time link yourself/)).toBeInTheDocument();
  // it is the success panel, not the "email isn't set up" warning
  expect(screen.queryByText(/Email isn't set up/i)).toBeNull();
});

describe('pending invitations: delivery state and send again (2026-11-18)', () => {
  const PENDING = (over: Record<string, unknown> = {}) => ({
    invites: [{
      userId: 'inv', email: 'new@x.edu', role: 'CONTRIBUTOR', sentAt: '2026-11-18T17:25:29.000Z',
      expiresAt: '2026-11-25T17:25:29.000Z', expired: false, delivery: 'delivered', deliveryCheckedAt: '2026-11-18T17:30:00.000Z', ...over,
    }],
  });
  function mockInvites(list: unknown, post: (body: any) => unknown = () => ({ emailDelivered: true, acceptUrl: 'https://app.example/accept/fresh' })) {
    apiFetch.mockImplementation(async (path: string, opts?: any) => {
      if (path === '/users') return [ME, INVITED];
      if (path === '/tenants/me/content-approval') return { enabled: false };
      if (path === '/invites' && opts?.method === 'POST') return post(JSON.parse(opts.body));
      if (path === '/invites') return list;
      return {};
    });
  }
  const posts = () => apiFetch.mock.calls.filter((c) => c[0] === '/invites' && (c[1] as any)?.method === 'POST');

  it('says what the mail provider reported and when the invitation expires', async () => {
    mockInvites(PENDING());
    renderEditor();
    const state = await screen.findByTestId('invite-state-inv');
    expect(state).toHaveTextContent('Reached their mail server. If they cannot find it, ask them to check junk or quarantine.');
    expect(state).toHaveTextContent(`Expires ${new Date('2026-11-25T17:25:29.000Z').toLocaleDateString()}.`);
  });

  it.each([
    ['bounced', /Bounced\. Their mail server refused it/],
    ['delayed', /Delayed\. Their mail server has not accepted it yet/],
    ['complained', /Delivered, then marked as spam/],
    ['failed', /Not sent\. The mail provider could not send it/],
    ['not_sent', /Not sent\. The mail provider could not send it/],
    ['sent', /Sent\. Delivery is not confirmed yet/],
    ['unknown', /Sent\. Delivery was not recorded for this one/],
    ['a_new_word', /Sent\. Delivery was not recorded for this one/],
  ])('delivery "%s" has its own sentence', async (delivery, text) => {
    mockInvites(PENDING({ delivery }));
    renderEditor();
    expect(await screen.findByTestId('invite-state-inv')).toHaveTextContent(text);
  });

  it('an expired invitation says so', async () => {
    mockInvites(PENDING({ expired: true, expiresAt: '2026-11-10T00:00:00.000Z' }));
    renderEditor();
    expect(await screen.findByTestId('invite-state-inv')).toHaveTextContent(/Expired /);
  });

  it('Send again re-invites the same address and role, then shows the new one-time link', async () => {
    mockInvites(PENDING());
    renderEditor();
    fireEvent.click(await screen.findByRole('button', { name: 'Send again' }));
    await screen.findByText('A new invitation was sent to new@x.edu. The earlier link no longer works.');
    expect(posts()).toHaveLength(1);
    expect(JSON.parse((posts()[0][1] as any).body)).toEqual({ email: 'new@x.edu', role: 'CONTRIBUTOR' });
    expect(screen.getByLabelText('Invitation accept link')).toHaveValue('https://app.example/accept/fresh');
  });

  it('Send again still hands over the link when the mail could not be sent', async () => {
    mockInvites(PENDING(), () => ({ emailDelivered: false, acceptUrl: 'https://app.example/accept/fresh' }));
    renderEditor();
    fireEvent.click(await screen.findByRole('button', { name: 'Send again' }));
    await screen.findByText(/The mail could not be sent\. Share this one-time link with new@x\.edu yourself/);
    expect(screen.getByLabelText('Invitation accept link')).toHaveValue('https://app.example/accept/fresh');
  });

  it('Send again shows the server refusal and no link', async () => {
    mockInvites(PENDING(), () => { throw new Error('You cannot assign that role.'); });
    renderEditor();
    fireEvent.click(await screen.findByRole('button', { name: 'Send again' }));
    await screen.findByText('You cannot assign that role.');
    expect(screen.queryByLabelText('Invitation accept link')).toBeNull();
  });

  it('a pending row without a listed invitation still offers Send again and shows no state line', async () => {
    mockInvites({ invites: [] });
    renderEditor();
    expect(await screen.findByRole('button', { name: 'Send again' })).toBeInTheDocument();
    expect(screen.queryByTestId('invite-state-inv')).toBeNull();
  });
});

it('stacks a row — who, then role + badges, then a wrapping actions row — so nothing can overlap (2026-10-12)', async () => {
  mockApi([JUNIOR]);
  renderEditor();
  await screen.findByText('jr@x.edu');
  const row = rowFor('jr@x.edu');
  // No <table> and no fixed-column grid: at 1325px the old 4-column grid let
  // the badges and the buttons paint on top of each other.
  expect(document.querySelector('table')).toBeNull();
  expect(row.className).not.toMatch(/grid-cols/);
  const blocks = Array.from(row.children) as HTMLElement[];
  // Line 1: the person. Line 2: role select, status, "Manage". Under it (the
  // row is opened by renderEditor): sign-in methods, then the actions.
  expect(within(blocks[0]).getAllByText('jr@x.edu').length).toBeGreaterThan(0);
  expect(within(blocks[1]).getByRole('combobox')).toBeInTheDocument();
  expect(within(blocks[1]).getByText('Active')).toBeInTheDocument();
  expect(within(blocks[1]).getByRole('button', { name: 'Manage jr@x.edu' })).toHaveAttribute('aria-expanded', 'true');
  const actions = within(row).getByRole('group', { name: 'Actions for jr@x.edu' });
  expect(blocks[2]).toContainElement(actions);
  expect(actions.className).toContain('flex-wrap');
  expect(within(actions).queryByText('Active')).toBeNull();
});

// 2026-12-04 (redesign, F-30) — a closed row is who, role, status and one button.
it('a row shows one button until it is opened; the actions and the sign-in methods are under it', async () => {
  mockApi([JUNIOR]);
  renderEditor();
  await screen.findByText('jr@x.edu');
  const row = rowFor('jr@x.edu');
  const manage = within(row).getByRole('button', { name: 'Manage jr@x.edu' });
  // renderEditor opened it; close it to see the row as an admin first meets it.
  fireEvent.click(manage);
  rowOpener?.disconnect();
  expect(manage).toHaveAttribute('aria-expanded', 'false');
  expect(within(row).getAllByRole('button')).toEqual([manage]);
  expect(within(row).queryByRole('group', { name: 'Actions for jr@x.edu' })).toBeNull();
  expect(within(row).queryByTestId('people-remove-user')).toBeNull();
  expect(within(row).getByText('Active')).toBeInTheDocument();
  expect(within(row).queryByText('Not set up')).toBeNull();

  fireEvent.click(manage);
  expect(manage).toHaveAttribute('aria-expanded', 'true');
  expect(within(row).getByTestId('people-remove-user')).toBeInTheDocument();
  expect(within(row).getByText('Not set up')).toBeInTheDocument();
});

it('filters by search text and by account status', async () => {
  mockApi([JUNIOR, INVITED]);
  renderEditor();
  await screen.findByText('jr@x.edu');

  fireEvent.change(screen.getByLabelText('Search team members'), { target: { value: 'new@' } });
  await waitFor(() => expect(screen.queryByText('jr@x.edu')).toBeNull());
  expect(screen.getAllByText('new@x.edu').length).toBeGreaterThan(0);

  fireEvent.change(screen.getByLabelText('Search team members'), { target: { value: '' } });
  fireEvent.change(screen.getByLabelText('Filter by account status'), { target: { value: 'DISABLED' } });
  await screen.findByText('No team member matches those filters.');
});

it('lists an INVITED account under Pending invitations, in one plain line', async () => {
  mockApi([JUNIOR, INVITED]);
  renderEditor();
  await screen.findByText('jr@x.edu');
  const heading = screen.getByRole('heading', { name: 'Pending invitations' });
  const section = heading.closest('section') as HTMLElement;
  expect(within(section).getAllByText('new@x.edu').length).toBeGreaterThan(0);
  expect(within(section).getByText(/People who haven't signed in yet/i)).toBeInTheDocument();
});

it('states the MFA policy count and points personal enrollment at My account', async () => {
  mockApi([ME, JUNIOR]);
  renderEditor();
  expect(await screen.findByText('1 of 2 accounts are required to use two-factor authentication.')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'My account' })).toHaveAttribute('href', '/t1/account');
});

// ── Per-tenant MFA enforcement (2026-09-11) ────────────────────────────────
// Greg: "i want people to have the options but for my riot accounts, leave it
// turned on, we will keep that security so just new customers."
//
// These run the REAL hook, so they also prove the dashboard resolves the
// posture through the SAME shared `effectiveMfaEnforced` the API gate uses.
it('shows the organization as ENFORCING when the tenant says so, and offers to make it optional', async () => {
  mockApi([JUNIOR], { '/tenants': { id: 't1', mfaEnforced: true, mfaEnforcedEffective: true } });
  renderEditor();
  // The pill is one word (2026-12-04); the section heading says what it is about.
  await waitFor(() => expect(screen.getByTestId('mfa-enforce-state')).toHaveTextContent('Required'));
  expect(screen.getByRole('button', { name: 'Make two-factor optional' })).toBeEnabled();
});

it('shows OPTIONAL for a tenant that never stated a preference (the new-customer default)', async () => {
  // A brand-new tenant's column is NULL. The shared resolver answers
  // "optional", which is the whole operator decision.
  mockApi([JUNIOR], { '/tenants': { id: 't1', mfaEnforced: null, mfaEnforcedEffective: false } });
  renderEditor();
  await waitFor(() => expect(screen.getByTestId('mfa-enforce-state')).toHaveTextContent('Optional'));
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Require two-factor' })).toBeEnabled(),
  );
});

it('never claims "optional" before the answer has arrived', async () => {
  // While the tenant query is in flight the local resolver answers with the
  // shared default (enforced since 2026-12-20). Painting either answer as a
  // posture would state something we have not yet asked the server.
  apiFetch.mockImplementation(
    (path: string) =>
      path === '/tenants' ? new Promise(() => {}) : Promise.resolve(path === '/users' ? [JUNIOR] : {}),
  );
  renderEditor();
  await screen.findByText('jr@x.edu');
  expect(screen.getByTestId('mfa-enforce-state')).not.toHaveTextContent('Optional');
  expect(screen.getByTestId('mfa-enforce-state')).not.toHaveTextContent('Required');
  // Whichever way the switch is labelled, it cannot be pressed yet.
  const toggle = screen.getByRole('button', { name: /^(Require two-factor|Make two-factor optional)$/ });
  expect(toggle).toBeDisabled();
});

it('resolves LOCALLY when an older API build omits the derived field', async () => {
  mockApi([JUNIOR], { '/tenants': { id: 't1', mfaEnforced: true } });
  renderEditor();
  // The pill is one word (2026-12-04); the section heading says what it is about.
  await waitFor(() => expect(screen.getByTestId('mfa-enforce-state')).toHaveTextContent('Required'));
});

it('PUTs the new posture and never shows success optimistically', async () => {
  mockApi([JUNIOR], { '/tenants': { id: 't1', mfaEnforced: false, mfaEnforcedEffective: false } });
  renderEditor();
  const btn = await screen.findByRole('button', { name: 'Require two-factor' });
  await waitFor(() => expect(btn).toBeEnabled());
  fireEvent.click(btn);
  await waitFor(() =>
    expect(apiFetch).toHaveBeenCalledWith(
      '/tenants/me/mfa-enforced',
      expect.objectContaining({ method: 'PUT', body: JSON.stringify({ enabled: true }) }),
    ),
  );
});

it('says plainly that nobody is signed out', async () => {
  mockApi([JUNIOR], { '/tenants': { id: 't1', mfaEnforced: true, mfaEnforcedEffective: true } });
  renderEditor();
  expect(
    await screen.findByText(/doesn't sign anyone out.*next sign-in/i),
  ).toBeInTheDocument();
});

it('a SCHOOL_ADMIN can READ the setting but cannot flip it', async () => {
  // The write is DISTRICT_ADMIN+ (server-enforced): a SCHOOL_ADMIN is inside
  // the set of accounts the policy covers, so they must not repeal it. The
  // control renders DISABLED rather than as a button that 403s.
  caller = { id: 'me', role: 'SCHOOL_ADMIN', tenantVertical: 'K12' };
  mockApi([JUNIOR], { '/tenants': { id: 't1', mfaEnforced: true, mfaEnforcedEffective: true } });
  renderEditor();
  // The pill is one word (2026-12-04); the section heading says what it is about.
  await waitFor(() => expect(screen.getByTestId('mfa-enforce-state')).toHaveTextContent('Required'));
  expect(screen.getByRole('button', { name: 'Make two-factor optional' })).toBeDisabled();
  expect(
    screen.getAllByText('Only a Super Admin can change this for the whole organization.').length,
  ).toBeGreaterThan(0);
});

// ── Reset two-factor sign-in (2026-09-21) ─────────────────────────────────
//
// The lockout lever that did not exist: `mfaTotp*: null` had one writer in the
// product and it acted on the CALLER, so an admin who lost their phone and had
// spent their backup codes was locked out for good.
//
// These run the REAL `useResetUserMfa` against the mocked `apiFetch`, so they
// also prove the URL, the method and the body the server actually receives.

const TOTP_ONLY = { ...JUNIOR, id: 'totp', email: 'totp@x.edu', mfaEnrolled: true, mfaMethods: ['totp'] };
const PASSKEY_ONLY = { ...JUNIOR, id: 'pk', email: 'pk@x.edu', mfaEnrolled: true, mfaMethods: ['passkey'] };
const BOTH = { ...JUNIOR, id: 'both', email: 'both@x.edu', mfaEnrolled: true, mfaMethods: ['totp', 'passkey'] };

/** Open the reset panel on a row and return the row element. */
async function openResetPanel(email: string): Promise<HTMLElement> {
  await screen.findByText(email);
  const row = rowFor(email);
  fireEvent.click(within(row).getByRole('button', { name: 'Reset 2FA' }));
  return row;
}

it('names the second factors a person actually holds, not a bare "2FA"', async () => {
  // A passkey-only account used to read as "not set up" here — the wrong
  // thing to show an admin who is deciding what to reset.
  mockApi([TOTP_ONLY, PASSKEY_ONLY, BOTH, JUNIOR]);
  renderEditor();
  await screen.findByText('totp@x.edu');

  expect(within(rowFor('totp@x.edu')).getByText('Authenticator app')).toBeInTheDocument();
  expect(within(rowFor('pk@x.edu')).getByText('Passkey')).toBeInTheDocument();
  expect(within(rowFor('both@x.edu')).getByText('Authenticator app + passkey')).toBeInTheDocument();
  expect(within(rowFor('jr@x.edu')).getByText('Not set up')).toBeInTheDocument();
});

it('falls back to the old boolean when an older API build omits mfaMethods', async () => {
  // `mfaMethods` is optional on the wire. Reading its absence as "no methods"
  // would hide the reset action from exactly the enrolled user an admin is
  // trying to help.
  mockApi([{ ...JUNIOR, mfaEnrolled: true }]);
  renderEditor();
  const row = await screen.findByText('jr@x.edu').then(() => rowFor('jr@x.edu'));
  expect(within(row).getByText('Authenticator app')).toBeInTheDocument();
  expect(within(row).getByRole('button', { name: 'Reset 2FA' })).toBeInTheDocument();
});

it('offers the reset only on a row with a factor to remove, and never on a peer or on self', async () => {
  mockApi([ME, PEER, JUNIOR, TOTP_ONLY]);
  renderEditor();
  await screen.findByText('totp@x.edu');

  // Nothing to reset → no action (the server would do nothing).
  expect(within(rowFor('jr@x.edu')).queryByRole('button', { name: 'Reset 2FA' })).toBeNull();
  // "Manage", then 2FA policy, locations & screens (2026-10-11), change email, disable, remove.
  expect(within(rowFor('jr@x.edu')).getAllByRole('button').length).toBe(6);

  // Enrolled AND manageable → one more action appears.
  expect(within(rowFor('totp@x.edu')).getAllByRole('button').length).toBe(7);

  // A PEER is enrolled but not manageable; so is the caller's own row (ME is
  // mfaEnrolled). Neither may be reset from here — the server would refuse.
  expect(within(rowFor('peer@x.edu')).queryByRole('button')).toBeNull();
  expect(within(rowFor('me@x.edu')).queryByRole('button')).toBeNull();
});

it('spells out the blast radius, and what does NOT change, before asking for a password', async () => {
  mockApi([TOTP_ONLY]);
  renderEditor();
  await openResetPanel('totp@x.edu');

  expect(screen.getByText('Reset two-factor sign-in for totp@x.edu?')).toBeInTheDocument();
  expect(
    screen.getByText(
      'This removes their authenticator app and passkeys and signs them out. Their password stays the same.',
    ),
  ).toBeInTheDocument();
  expect(screen.getByLabelText('Reason (optional)')).toBeInTheDocument();
  // The admin's OWN password, and it is masked.
  const pw = screen.getByLabelText('Your password');
  expect(pw).toHaveAttribute('type', 'password');
  expect(screen.getByText('Yours, not theirs — it confirms this is really you.')).toBeInTheDocument();
  // Nothing can be submitted until a password is typed.
  expect(screen.getByRole('button', { name: 'Reset two-factor sign-in' })).toBeDisabled();
});

it('POSTs the admin password and the reason, then confirms and refetches the list', async () => {
  let listCalls = 0;
  apiFetch.mockImplementation(async (path: string) => {
    if (path === '/users') { listCalls++; return [TOTP_ONLY]; }
    if (path === '/tenants/me/content-approval') return { enabled: false };
    if (path === '/users/totp/mfa/reset') return { ok: true, hadTotp: true, passkeysRemoved: 0, sessionsRevoked: true };
    return {};
  });
  renderEditor();
  await openResetPanel('totp@x.edu');
  await waitFor(() => expect(listCalls).toBeGreaterThan(0));
  const before = listCalls;

  fireEvent.change(screen.getByLabelText('Reason (optional)'), { target: { value: 'Lost phone' } });
  fireEvent.change(screen.getByLabelText('Your password'), { target: { value: 'my-own-password' } });
  fireEvent.click(screen.getByRole('button', { name: 'Reset two-factor sign-in' }));

  await waitFor(() =>
    expect(apiFetch).toHaveBeenCalledWith(
      '/users/totp/mfa/reset',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ password: 'my-own-password', reason: 'Lost phone' }),
      }),
    ),
  );

  // A plain confirmation, and the panel closes.
  await screen.findByText(
    'Two-factor sign-in was reset for totp@x.edu. They have been signed out everywhere.',
  );
  expect(screen.queryByLabelText('Your password')).toBeNull();
  // The list is refetched, so the row's status cannot stay stale.
  await waitFor(() => expect(listCalls).toBeGreaterThan(before));
});

it('a WRONG password keeps the panel open with the message, and resets nothing', async () => {
  apiFetch.mockImplementation(async (path: string) => {
    if (path === '/users') return [TOTP_ONLY];
    if (path === '/tenants/me/content-approval') return { enabled: false };
    if (path === '/users/totp/mfa/reset') {
      // The exact shape api-client.ts attaches to a non-2xx response.
      throw Object.assign(new Error('Password is incorrect.'), {
        status: 403,
        code: 'USER_MFA_RESET_BAD_PASSWORD',
      });
    }
    return {};
  });
  renderEditor();
  await openResetPanel('totp@x.edu');

  fireEvent.change(screen.getByLabelText('Your password'), { target: { value: 'wrong' } });
  fireEvent.click(screen.getByRole('button', { name: 'Reset two-factor sign-in' }));

  expect(await screen.findByRole('alert')).toHaveTextContent("That password isn't right.");
  // STILL OPEN — a typo is corrected in place, not by re-finding the row. And
  // the success banner never appeared.
  expect(screen.getByLabelText('Your password')).toBeInTheDocument();
  expect(screen.queryByText(/was reset for/)).toBeNull();
});

it('translates the other refusals by CODE, never by message text', async () => {
  type ApiError = Error & { status?: number; code?: string };
  let failure: ApiError | null = null;
  apiFetch.mockImplementation(async (path: string) => {
    if (path === '/users') return [TOTP_ONLY];
    if (path === '/tenants/me/content-approval') return { enabled: false };
    if (path === '/users/totp/mfa/reset') throw failure;
    return {};
  });

  const cases: Array<[ApiError, RegExp]> = [
    [Object.assign(new Error('x'), { status: 409, code: 'PASSWORD_REQUIRED' }), /no password to confirm with/i],
    [Object.assign(new Error('x'), { status: 404, code: 'USER_NOT_FOUND' }), /no longer available/i],
    [Object.assign(new Error('x'), { status: 429 }), /Too many attempts/i],
  ];

  for (const [err, expected] of cases) {
    failure = err;
    const view = renderEditor();
    await openResetPanel('totp@x.edu');
    fireEvent.change(screen.getByLabelText('Your password'), { target: { value: 'pw' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reset two-factor sign-in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(expected);
    view.unmount();
  }
});

it('hides the SSO subsection from a caller who cannot read the SSO config', async () => {
  mockApi([JUNIOR]);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <PeopleAccessEditor ssoManageable={false} ssoHref="/t1/settings/people/sso" securityHref="/t1/account" />
    </QueryClientProvider>,
  );
  await screen.findByText('jr@x.edu');
  expect(screen.queryByRole('link', { name: 'Manage SSO' })).toBeNull();
});

// Muse beta DEV-013: "0 of 0 accounts" while the roster was loading.
it('the two-factor count says Loading — never "0 of 0" — until the roster arrives', async () => {
  let release!: (v: unknown) => void;
  apiFetch.mockImplementation((path: string) => {
    if (path === '/users') return new Promise((r) => { release = r; });
    if (path === '/tenants/me/content-approval') return Promise.resolve({ enabled: false });
    return Promise.resolve({});
  });
  renderEditor();
  const count = await screen.findByTestId('people-mfa-count');
  expect(count).toHaveTextContent('Loading');
  expect(count).not.toHaveTextContent('0 of 0');
  release([ME, PEER]);
  await waitFor(() => expect(screen.getByTestId('people-mfa-count')).toHaveTextContent('1 of 2 accounts'));
});

// 2026-12-04 (review) — required but not set up is said on the closed row.
it('a closed row marks a person who must use two-step and has not set it up', async () => {
  mockApi([{ ...JUNIOR, mfaRequired: true }, { ...JUNIOR, id: 'ok', email: 'ok@x.edu' }]);
  renderEditor();
  await screen.findByText('jr@x.edu');
  rowOpener?.disconnect();
  for (const b of screen.queryAllByTestId(/^people-row-menu-/)) {
    if (b.getAttribute('aria-expanded') === 'true') fireEvent.click(b);
  }
  const mark = screen.getByTestId('people-row-two-step-missing-jr');
  expect(mark).toHaveTextContent('Unprotected');
  expect(mark).toHaveTextContent('Two-step sign-in is required for this person and is not set up yet.');
  // Not required of them: no mark.
  expect(screen.queryByTestId('people-row-two-step-missing-ok')).toBeNull();
});
