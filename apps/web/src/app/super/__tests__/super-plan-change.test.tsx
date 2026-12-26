/**
 * The older plan buttons on /super (2026-12-25): nothing is sent until the owner
 * has read which customer changes and every value that changes, and the request
 * holds only those values.
 */
import * as React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { SuperTenantRow } from '@/hooks/use-api';

const PAID: SuperTenantRow = {
  id: 't1', name: 'Lincoln High', slug: 'lincoln', vertical: 'K12', parentId: null, createdAt: '2026-09-01T00:00:00Z',
  tier: 'ANNUAL', status: 'PAST_DUE', billingMode: 'PURCHASE_ORDER', seatLimit: 40, seatsUsed: 4, atLimit: false,
  monthlyPriceCents: 2000, expiresAt: '2027-07-01T00:00:00.000Z', notes: 'On paper', screensOnline: 4,
};
let row = PAID;
const comp = jest.fn();
const upsert = jest.fn();
const appConfirm = jest.fn(async (_: any) => true);
const appPrompt = jest.fn(async (_: any): Promise<string | null> => '25');
const appAlert = jest.fn(async (_: any) => true);
jest.mock('next/navigation', () => ({ useRouter: () => ({ back: jest.fn() }), useSearchParams: () => new URLSearchParams() }));
jest.mock('@/lib/store', () => ({ useAppStore: (sel: (s: unknown) => unknown) => sel({ user: { id: 'owner', role: 'SUPER_ADMIN' } }) }));
jest.mock('@/hooks/use-api', () => ({
  useSuperTenants: () => ({ data: [row], isLoading: false }),
  useCompSeats: () => ({ mutate: comp }),
  useUpsertLicense: () => ({ mutate: upsert }),
}));
jest.mock('@/components/ui/app-dialog', () => ({
  appConfirm: (o: unknown) => appConfirm(o), appPrompt: (o: unknown) => appPrompt(o), appAlert: (o: unknown) => appAlert(o),
}));
jest.mock('@/lib/api-client', () => ({ apiFetch: jest.fn() }));
jest.mock('@/components/super/BusinessOverview', () => ({ BusinessOverview: () => null }));
jest.mock('../ActivationFunnelPanel', () => ({ __esModule: true, default: () => null }));

import SuperPage from '../page';

const press = (name: string) => {
  render(<SuperPage />);
  fireEvent.click(screen.getByText('Advanced platform tools'));
  fireEvent.click(screen.getByRole('button', { name }));
};
beforeEach(() => { jest.clearAllMocks(); row = PAID; });

it('"Standard" names the customer, each change and what stays, then sends only the changes', async () => {
  press('Standard');
  await waitFor(() => expect(upsert).toHaveBeenCalled());
  const asked = appConfirm.mock.calls[0][0];
  expect(asked.title).toBe('Change the plan of Lincoln High?');
  expect(asked.message.split('\n')).toEqual([
    'Plan: Annual → Standard',
    'Screen licenses: 40 → 25',
    'Billing method: Purchase order → Invoice',
    'License status: Past due → Active',
    '',
    'The paid-until date (Jul 1, 2027), the price and the notes stay as they are.',
  ]);
  expect(upsert.mock.calls[0][0]).toEqual({ tenantId: 't1', tier: 'STANDARD', seatLimit: 25, billingMode: 'INVOICE', status: 'ACTIVE' });
});

it('"Comp seats" does not name a plan change, and sends no plan', async () => {
  row = { ...PAID, tier: 'STANDARD' };
  press('Comp seats');
  await waitFor(() => expect(comp).toHaveBeenCalled());
  expect(appConfirm.mock.calls[0][0].message).not.toContain('Plan:');
  expect(appConfirm.mock.calls[0][0].message).toContain('Purchase order → Comp (free)');
  expect(comp.mock.calls[0][0]).toEqual({ tenantId: 't1', seatLimit: 25 });
});

const FREE = 'Free, with no end date. The price becomes 0. The plan and the notes stay.';
it.each([
  ['with a paid-until date', PAID.expiresAt, `${FREE} The paid-until date (Jul 1, 2027) is removed.`],
  ['without one', null, FREE],
])('"Comp seats" says it is free with no end date, %s', async (_name, expiresAt, sentence) => {
  row = { ...PAID, tier: 'STANDARD', expiresAt };
  press('Comp seats');
  await waitFor(() => expect(comp).toHaveBeenCalled());
  const lines = appConfirm.mock.calls[0][0].message.split('\n');
  expect(lines[lines.length - 1]).toBe(sentence);
  expect(lines.join()).not.toMatch(/stay as they are|card subscription/);
});

it.each(['Standard', 'Enterprise', 'Comp seats'])('%s on a card customer says the card subscription is not cancelled', async (name) => {
  row = { ...PAID, tier: 'PILOT', billingMode: 'CARD' };
  press(name);
  await waitFor(() => expect(appConfirm).toHaveBeenCalled());
  expect(appConfirm.mock.calls[0][0].message).toContain('This button does not cancel a card subscription.');
});

it.each(['Standard', 'Enterprise', 'Comp seats'])('%s: Cancel sends nothing', async (name) => {
  row = { ...PAID, tier: 'PILOT' };
  appConfirm.mockResolvedValueOnce(false);
  press(name);
  await waitFor(() => expect(appConfirm).toHaveBeenCalled());
  await Promise.resolve();
  expect(comp).not.toHaveBeenCalled();
  expect(upsert).not.toHaveBeenCalled();
});

it('keeps asking, and says why, when the seat count is not a whole number', async () => {
  appPrompt.mockResolvedValueOnce('abc');
  press('Standard');
  await waitFor(() => expect(appPrompt).toHaveBeenCalledTimes(2));
  expect(appPrompt.mock.calls[1][0]).toMatchObject({ message: expect.stringContaining('Enter a whole number of screens.'), defaultValue: 'abc' });
  await waitFor(() => expect(upsert.mock.calls[0][0]).toMatchObject({ seatLimit: 25 }));
});

it('"Comp seats" on a plan it does not take says so in plain words and sends nothing', async () => {
  press('Comp seats');
  await waitFor(() => expect(appAlert).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('Lincoln High is on the Annual plan') })));
  expect(appPrompt).not.toHaveBeenCalled();
  expect(comp).not.toHaveBeenCalled();
});
