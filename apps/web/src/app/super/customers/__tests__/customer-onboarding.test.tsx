import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import NewCustomerPage from '../new/page';

const calls: Array<{ path: string; body: Record<string, unknown> }> = [];
let deliveryFails = false;
const apiFetch = jest.fn(async (path: string, options: RequestInit) => {
  calls.push({ path, body: JSON.parse(String(options.body)) });
  if (path.endsWith('/starter-link/email')) {
    if (deliveryFails) throw new Error('Email unavailable');
    return { url: 'https://example.invalid/claim-account/emailed', expiresAt: '2026-10-25T00:00:00Z', emailDelivered: true };
  }
  return { id: 'created', slug: 'sample', starterLink: { url: 'https://example.invalid/claim-account/created', expiresAt: '2026-10-25T00:00:00Z' } };
});
jest.mock('@/lib/api-client', () => ({ apiFetch: (p: string, o: RequestInit) => apiFetch(p, o) }));
jest.mock('@/lib/store', () => ({ useAppStore: (selector: (s: unknown) => unknown) => selector({ user: { role: 'SUPER_ADMIN' } }) }));
jest.mock('next/link', () => ({ __esModule: true, default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));
function mount() {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  render(<QueryClientProvider client={client}><NewCustomerPage /></QueryClientProvider>);
  fireEvent.change(screen.getByLabelText('Organization name'), { target: { value: 'Sample customer' } });
  fireEvent.change(screen.getByLabelText(/^Owner email/), { target: { value: 'owner@example.invalid' } });
}
beforeEach(() => { calls.length = 0; deliveryFails = false; });
afterEach(cleanup);

it('creates full branding/package terms, then emails an authoritative one-time setup URL', async () => {
  mount();
  fireEvent.change(screen.getByLabelText('Logo URL'), { target: { value: 'https://example.invalid/logo.png' } });
  fireEvent.change(screen.getByLabelText('Custom package name'), { target: { value: 'Campus Plus' } });
  fireEvent.change(screen.getByLabelText('Fixed package / month (USD)'), { target: { value: '450' } });
  fireEvent.click(screen.getByLabelText('Corporate billing across locations'));
  fireEvent.click(screen.getByRole('button', { name: 'Create customer' }));
  await screen.findByTestId('customer-created');
  expect(calls[0]).toMatchObject({ path: '/super/customers', body: { name: 'Sample customer', logoUrl: 'https://example.invalid/logo.png', packageName: 'Campus Plus', packagePriceCents: 45000, pooledSeats: true } });
  expect(calls[1]).toEqual({ path: '/super/customers/created/starter-link/email', body: { email: 'owner@example.invalid' } });
  expect(screen.getByDisplayValue('https://example.invalid/claim-account/emailed')).toBeInTheDocument();
  // The link is introduced once, not in two sentences that say the same.
  expect(screen.getByTestId('customer-created').textContent?.match(/one-time/gi)).toHaveLength(1);
});

it('preserves created customer and copyable link when email delivery fails', async () => {
  deliveryFails = true;
  mount();
  fireEvent.click(screen.getByRole('button', { name: 'Create customer' }));
  await screen.findByTestId('customer-created');
  expect(screen.getByText('Customer created. The invitation email could not be delivered; share the set-up link below.')).toBeInTheDocument();
  expect(screen.getByDisplayValue('https://example.invalid/claim-account/created')).toBeInTheDocument();
  expect(calls.filter(c => c.path === '/super/customers')).toHaveLength(1);
});

it('rejects unsafe logo URLs before creating a customer', async () => {
  mount();
  fireEvent.change(screen.getByLabelText('Logo URL'), { target: { value: 'http://example.invalid/logo.png' } });
  fireEvent.submit(screen.getByRole('button', { name: 'Create customer' }).closest('form')!);
  await waitFor(() => expect(screen.getByText('Enter an HTTPS logo URL, or leave it blank.')).toBeInTheDocument());
  expect(calls).toHaveLength(0);
});

/** Every field of the form with its value, in page order. */
function formValues() {
  const form = screen.getByRole('button', { name: 'Create customer' }).closest('form')!;
  return Array.from(form.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select')).map((f) =>
    f instanceof HTMLInputElement && (f.type === 'checkbox' || f.type === 'radio') ? f.checked : f.value,
  );
}

it('"Create another" opens the form as it was before the first customer, every field', async () => {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  render(<QueryClientProvider client={client}><NewCustomerPage /></QueryClientProvider>);
  const untouched = formValues();
  const form = screen.getByRole('button', { name: 'Create customer' }).closest('form')!;
  // The colour boxes only exist once the switch is on.
  form.querySelectorAll<HTMLInputElement>('input[type="checkbox"]').forEach((box) => fireEvent.click(box));
  form.querySelectorAll<HTMLInputElement>('input').forEach((field) => {
    if (field.type === 'checkbox') return;
    const value =
      field.type === 'color' ? '#123456'
        : field.type === 'date' ? '2027-07-01'
        : field.type === 'email' ? 'owner@example.invalid'
        : /logo/i.test(field.closest('label')?.textContent ?? '') ? 'https://example.invalid/logo.png'
        : '42';
    fireEvent.change(field, { target: { value } });
  });
  expect(formValues()).not.toEqual(untouched);
  fireEvent.submit(form);
  await screen.findByTestId('customer-created');
  fireEvent.click(screen.getByRole('button', { name: 'Create another' }));
  expect(formValues()).toEqual(untouched);
});

it('a second press while the first is on its way, or while the invitation is being sent, creates no second customer', async () => {
  let sendInvitation!: () => void;
  const invitation = new Promise<void>((resolve) => { sendInvitation = resolve; });
  const real = apiFetch.getMockImplementation()!;
  apiFetch.mockImplementation(async (path, options) => {
    const answer = await real(path, options);
    if (path.endsWith('/starter-link/email')) await invitation;
    return answer;
  });
  try {
    mount();
    const form = screen.getByRole('button', { name: 'Create customer' }).closest('form')!;
    fireEvent.submit(form);
    fireEvent.submit(form);
    await waitFor(() => expect(calls.some((c) => c.path.endsWith('/starter-link/email'))).toBe(true));
    // The customer exists, the invitation is still on its way: the button stays off.
    await waitFor(() => expect(form.querySelector('button[type="submit"]')).toBeDisabled());
    fireEvent.submit(form);
    sendInvitation();
    await screen.findByTestId('customer-created');
    expect(calls.filter((c) => c.path === '/super/customers')).toHaveLength(1);
  } finally {
    apiFetch.mockImplementation(real);
  }
});
