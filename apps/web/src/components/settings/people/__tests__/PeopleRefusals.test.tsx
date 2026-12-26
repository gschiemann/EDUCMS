/**
 * People & access — how the page words a refusal it knows (2026-12-25).
 *
 * The API names each refusal with a machine code; the page says it in its own
 * words, in the operator's language, and says the same thing wherever the
 * refusal comes up. Mocked at `apiFetch`, so the REAL hooks run with their REAL
 * URLs, and an error has the exact shape `api-client.ts` attaches to a non-2xx
 * answer (`status`, `code`, the server's English `message`).
 */
import { render, screen, fireEvent, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { __setTestLocale } from '../../../../../test-mocks/next-intl';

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
jest.mock('@/components/ui/app-dialog', () => ({ appConfirm: async () => true }));
jest.mock('@/store/ui-store', () => ({
  useUIStore: (sel: (s: unknown) => unknown) => sel({ user: { id: 'me', role: 'SCHOOL_ADMIN', tenantVertical: 'K12' } }),
}));

import { PeopleAccessEditor } from '../PeopleAccessEditor';
import { refusalKey } from '../people-roles';

type ApiError = { status: number; code?: string; message: string };
const refusal = (e: ApiError) => Object.assign(new Error(e.message), e);
// eslint-disable-next-line @typescript-eslint/no-require-imports
const peopleCopy = (locale: string) => require(`../../../../i18n/messages/${locale}.json`).settings.cc.people as Record<string, string>;

const base = { firstName: null, lastName: null, mfaRequired: false, mfaEnrolled: false, status: 'ACTIVE' };
/** A colleague with an authenticator app, so every action on a person is offered. */
const EDITOR = { ...base, id: 'ed', email: 'frontdesk@x.edu', role: 'CONTRIBUTOR', canTriggerPanic: false, mfaEnrolled: true, mfaMethods: ['totp'], extraLocationCount: 1 };
const VIEWER = { ...base, id: 'vw', email: 'viewer@x.edu', role: 'RESTRICTED_VIEWER', canTriggerPanic: false, extraLocationCount: 1 };
const HELD_TO_TWO_STEP = { ...base, id: 'ts', email: 'office@x.edu', role: 'CONTRIBUTOR', mfaRequired: true, extraLocationCount: 1 };
const STARTER = { ...base, id: 'st', email: 'starter@x.edu', role: 'CONTRIBUTOR', mustSetupCredentials: true, extraLocationCount: 1 };
const WAITING = { ...base, id: 'wt', email: 'waiting@x.edu', role: 'CONTRIBUTOR', status: 'INVITED', extraLocationCount: 1 };

/** Reads answer normally; the one WRITE under test is refused. */
function mockApi(user: unknown, path: string, error: ApiError) {
  apiFetch.mockImplementation(async (p: string, opts?: { method?: string }) => {
    if (opts?.method && opts.method !== 'GET') {
      if (p === path) throw refusal(error);
      return {};
    }
    if (p === '/users') return [user];
    if (p === '/invites') return { invites: [] };
    if (p === '/users/setup-links') return { accounts: [] };
    if (p === '/tenants/me/content-approval') return { enabled: false };
    return {};
  });
}

async function openRow(email: string): Promise<HTMLElement> {
  const cell = (await screen.findAllByText(email))[0];
  const li = cell.closest('li') as HTMLElement;
  const manage = within(li).getByTestId(/^people-row-menu-/);
  if (manage.getAttribute('aria-expanded') !== 'true') fireEvent.click(manage);
  return li;
}

function renderEditor() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <PeopleAccessEditor ssoManageable={false} ssoHref="/t1/settings/people/sso" securityHref="/t1/account" />
    </QueryClientProvider>,
  );
}

beforeEach(() => apiFetch.mockReset());
afterEach(() => __setTestLocale('en'));

describe('a person who also has access to another location', () => {
  const HAS_OTHER_LOCATIONS: ApiError = {
    status: 403,
    code: 'USER_HAS_OTHER_LOCATIONS',
    message: 'This person also has access to another location. Ask an organization admin to do this.',
  };

  const actions: Array<[string, unknown, string, () => Promise<void>]> = [
    ['raising the role', VIEWER, '/users/vw/role', async () => {
      const row = await openRow('viewer@x.edu');
      fireEvent.change(within(row).getByRole('combobox'), { target: { value: 'CONTRIBUTOR' } });
    }],
    ['turning emergency-alert permission on', EDITOR, '/users/ed/can-trigger-panic', async () => {
      fireEvent.click(within(await openRow('frontdesk@x.edu')).getByRole('switch'));
    }],
    ['resetting two-step sign-in', EDITOR, '/users/ed/mfa/reset', async () => {
      fireEvent.click(within(await openRow('frontdesk@x.edu')).getByRole('button', { name: 'Reset 2FA' }));
      fireEvent.change(screen.getByLabelText('Your password'), { target: { value: 'my-own-pw' } });
      fireEvent.click(screen.getByRole('button', { name: 'Reset two-factor sign-in' }));
    }],
    ['no longer requiring two-step sign-in', HELD_TO_TWO_STEP, '/users/ts/mfa-required', async () => {
      fireEvent.click(within(await openRow('office@x.edu')).getByText('Release 2FA'));
    }],
    ['changing the email', EDITOR, '/users/ed/email/code', async () => {
      const row = await openRow('frontdesk@x.edu');
      fireEvent.click(within(row).getByRole('button', { name: /change email/i }));
      fireEvent.change(within(row).getByLabelText('New email'), { target: { value: 'new@x.edu' } });
      fireEvent.change(within(row).getByLabelText('Your password'), { target: { value: 'my-own-pw' } });
      fireEvent.click(within(row).getAllByRole('button', { name: /^change email$/i }).find((b) => b.getAttribute('type') === 'submit')!);
    }],
    ['making a setup link', STARTER, '/users/st/setup-link', async () => {
      const row = await openRow('starter@x.edu');
      fireEvent.click(within(row).getByRole('button', { name: /set-up link/i }));
      fireEvent.change(within(row).getByLabelText('Your password'), { target: { value: 'my-own-pw' } });
      fireEvent.click(within(row).getByRole('button', { name: /make link/i }));
    }],
    ['sending the invitation again', WAITING, '/invites', async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Send again' }));
    }],
  ];

  it.each(actions)('%s says who can do it, once, and keeps the page as it was', async (_name, user, path, act) => {
    mockApi(user, path, HAS_OTHER_LOCATIONS);
    renderEditor();
    await act();
    expect(await screen.findAllByText('This person also has access to another location. Ask a Super Admin in your organization to do this.')).toHaveLength(1);
    // The server's own wording is not shown beside it.
    expect(screen.queryByText(HAS_OTHER_LOCATIONS.message)).toBeNull();
  });

  it.each(['es', 'zh'])('reads in the operator\'s language (%s)', async (locale) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    __setTestLocale(locale, require(`../../../../i18n/messages/${locale}.json`));
    mockApi(VIEWER, '/users/vw/role', HAS_OTHER_LOCATIONS);
    renderEditor();
    fireEvent.change(within(await openRow('viewer@x.edu')).getByRole('combobox'), { target: { value: 'CONTRIBUTOR' } });
    expect(peopleCopy(locale).hasOtherLocations).not.toBe(peopleCopy('en').hasOtherLocations);
    expect(await screen.findByText(peopleCopy(locale).hasOtherLocations)).toBeInTheDocument();
  });
});

describe('an invitation that is one too many', () => {
  const LIMITS: Array<[string, ApiError, string]> = [
    ['for the address', { status: 429, code: 'INVITE_ADDRESS_LIMIT', message: 'This address was sent 3 invitations in the last hour.' }, 'inviteAddressLimit'],
    ['for the organization that day', { status: 429, code: 'INVITE_ORG_DAILY_LIMIT', message: 'This organization has sent as many invitations as it can in one day.' }, 'inviteDailyLimit'],
    ['for one minute', { status: 429, code: 'TOO_MANY_REQUESTS', message: 'ThrottlerException: Too Many Requests' }, 'adminTooMany'],
  ];

  it.each(LIMITS)('%s: "Send again" says so in the page\'s words, and can be pressed again', async (_name, error, key) => {
    mockApi(WAITING, '/invites', error);
    renderEditor();
    fireEvent.click(await screen.findByRole('button', { name: 'Send again' }));
    expect(await screen.findAllByText(peopleCopy('en')[key])).toHaveLength(1);
    expect(screen.queryByText(error.message)).toBeNull();
    expect(screen.getByRole('button', { name: 'Send again' })).toBeEnabled();
  });

  it.each(LIMITS)('%s: the invite form says so and keeps what was typed', async (_name, error, key) => {
    mockApi(EDITOR, '/invites', error);
    renderEditor();
    fireEvent.click(await screen.findByRole('button', { name: peopleCopy('en').inviteUser }));
    fireEvent.change(screen.getByLabelText(peopleCopy('en').emailAddress), { target: { value: 'new@x.edu' } });
    fireEvent.click(screen.getByRole('button', { name: peopleCopy('en').addUserSubmit }));
    expect(await screen.findAllByText(peopleCopy('en')[key])).toHaveLength(1);
    expect(screen.getByLabelText(peopleCopy('en').emailAddress)).toHaveValue('new@x.edu');
  });
});

describe('refusalKey', () => {
  it('names a sentence for the refusals the page knows, and only those', () => {
    expect(refusalKey(refusal({ status: 403, code: 'USER_HAS_OTHER_LOCATIONS', message: 'x' }))).toBe('hasOtherLocations');
    expect(refusalKey(refusal({ status: 403, message: "Your role (SCHOOL_ADMIN) cannot assign role 'SCHOOL_ADMIN'." }))).toBe('roleRankRefused');
    expect(refusalKey(refusal({ status: 409, code: 'USER_EMAIL_ALREADY_EXISTS', message: 'A user with that email already exists.' }))).toBeNull();
    for (const nothing of [null, undefined, new Error('offline'), 'text', { code: 42 }]) expect(refusalKey(nothing)).toBeNull();
  });

  it('every sentence it can name exists in all three languages', () => {
    for (const locale of ['en', 'es', 'zh']) {
      for (const key of ['hasOtherLocations', 'inviteAddressLimit', 'inviteDailyLimit', 'adminTooMany', 'roleRankRefused']) {
        expect(peopleCopy(locale)[key]).toEqual(expect.any(String));
      }
    }
  });
});
