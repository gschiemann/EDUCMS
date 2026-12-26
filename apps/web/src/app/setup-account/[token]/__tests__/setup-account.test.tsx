/** The set-up link page says what the next page will ask: a password only, or an email and a password. */
import React, { Suspense } from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';

jest.mock('next/navigation', () => ({ useRouter: () => ({ replace: jest.fn() }) }));

import SetupAccountPage from '../page';

async function open(preview: object) {
  (global as any).fetch = jest.fn(async () => ({
    ok: true, status: 200,
    json: async () => ({ email: 'omar@acme.test', firstName: null, organization: 'Acme', expiresAt: '2099-01-01T00:00:00Z', ...preview }),
  }));
  await act(async () => {
    render(<Suspense fallback={null}><SetupAccountPage params={Promise.resolve({ token: 'tok' })} /></Suspense>);
  });
  await screen.findByText('omar@acme.test');
}
afterEach(cleanup);

it('an account whose email is already set: a password only', async () => {
  await open({ passwordOnly: true });
  expect(screen.getByText(/^Next you’ll choose your own password\./)).toBeInTheDocument();
  expect(document.body).not.toHaveTextContent(/own email/);
});

it('an account with a temporary email: both', async () => {
  await open({ passwordOnly: false });
  expect(screen.getByText(/choose your own email and password/)).toBeInTheDocument();
});
