/**
 * /signup over a fake API: when the API refuses a submission with 403 `SIGNUP_DISABLED` (its own
 * switch, set separately from this page's), the REAL page replaces the form with its existing
 * closed panel. Any other refusal keeps the form and shows the error under it.
 */
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

jest.mock('@/lib/signup-gate', () => ({ SIGNUP_OPEN: true, REQUEST_INFO_HREF: '/request-info' }));
jest.mock('@/lib/api-url', () => ({ API_URL: 'https://api.example.test/api/v1' }));
const push = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
jest.mock('next/link', () => ({ __esModule: true, default: ({ href, children, ...rest }: any) => <a href={String(href)} {...rest}>{children}</a> }));
const login = jest.fn();
jest.mock('@/store/ui-store', () => ({ useUIStore: (pick: (s: any) => unknown) => pick({ login }) }));
jest.mock('@/components/marketing/BrandMark', () => ({ BrandMark: () => null }));
jest.mock('@/components/ui/AddressAutocomplete', () => ({ AddressAutocomplete: () => null }));
jest.mock('@/components/layout/LanguageMenu', () => ({ LanguageSwitcherInline: () => null }));
jest.mock('@/i18n/I18nProvider', () => ({ useLocaleSwitch: () => ({ locale: 'en' }) }));

import SignupPage from '../page';

const realFetch = (global as any).fetch;
afterEach(() => {
  (global as any).fetch = realFetch;
  jest.clearAllMocks();
});

/** Fill what the page's own checks need, then submit the form. */
function fillAndSubmit(container: HTMLElement) {
  const select = container.querySelector('select')!;
  fireEvent.change(select, { target: { value: 'K12' } });
  const [password, confirm] = Array.from(container.querySelectorAll('input[type="password"]'));
  fireEvent.change(password, { target: { value: 'correct horse battery' } });
  fireEvent.change(confirm, { target: { value: 'correct horse battery' } });
  fireEvent.submit(container.querySelector('form')!);
}

const answer = (status: number, body: unknown) =>
  jest.fn(async () => ({ ok: status >= 200 && status < 300, status, json: async () => body }));

describe('/signup when the API answers', () => {
  it('403 SIGNUP_DISABLED: the form is replaced by the closed panel', async () => {
    // The body exactly as the API's global error envelope sends it.
    const fetchMock = answer(403, { error: true, code: 'SIGNUP_DISABLED', message: 'Sign-up is not open right now. Contact us to get started.' });
    (global as any).fetch = fetchMock;
    const { container } = render(<SignupPage />);
    expect(container.querySelector('form')).not.toBeNull();
    expect(screen.queryByTestId('signup-closed')).toBeNull();

    fillAndSubmit(container);

    await waitFor(() => expect(screen.queryByTestId('signup-closed')).not.toBeNull());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((fetchMock.mock.calls[0] as any[])[0]).toBe('https://api.example.test/api/v1/signup');
    expect(container.querySelector('form')).toBeNull();
    expect(screen.queryByTestId('signup-error')).toBeNull();
    expect(login).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });

  it('any other 403: the form stays and the error shows under it', async () => {
    (global as any).fetch = answer(403, { error: true, code: 'FORBIDDEN', message: 'Forbidden' });
    const { container } = render(<SignupPage />);
    fillAndSubmit(container);
    await waitFor(() => expect(screen.queryByTestId('signup-error')).not.toBeNull());
    expect(container.querySelector('form')).not.toBeNull();
    expect(screen.queryByTestId('signup-closed')).toBeNull();
  });
});
