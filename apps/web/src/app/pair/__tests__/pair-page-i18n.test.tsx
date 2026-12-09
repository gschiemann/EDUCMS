/**
 * The installer's phone page (/pair) follows the operator's language
 * (2026-12-05): an installer whose phone is set to Spanish used to read
 * "Pair a Screen", "Start Camera" and "Or type the code" in English.
 */
import { render, screen } from '@testing-library/react';
import { __setTestLocale } from '../../../../test-mocks/next-intl';
import esMessages from '@/i18n/messages/es.json';

jest.mock('jsqr', () => jest.fn(() => null));
jest.mock('@/lib/api-client', () => ({ apiFetch: jest.fn() }));
jest.mock('@/lib/client-logger', () => ({ clog: { info: jest.fn(), error: jest.fn(), warn: jest.fn() } }));
jest.mock('@/components/billing/SeatLimitNotice', () => ({
  SeatLimitNotice: () => null,
  isPairBillingError: () => false,
}));

import PairPage from '../page';
import { useUIStore } from '@/store/ui-store';

// Signed in, so the page renders its form instead of going to sign-in.
beforeEach(() => {
  useUIStore.setState({ token: 't', user: { id: 'u1', tenantSlug: 'lincoln', tenantId: 't1' } as never, authRestoring: false });
});
afterEach(() => __setTestLocale('en'));

it('renders in English by default', () => {
  render(<PairPage />);
  expect(screen.getByRole('heading', { name: 'Pair a Screen' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Start Camera' })).toBeInTheDocument();
});

it('renders no English under the es catalogue', () => {
  __setTestLocale('es', esMessages as Record<string, unknown>);
  render(<PairPage />);
  const text = document.body.textContent ?? '';
  for (const english of ['Pair a Screen', 'Start Camera', 'Or type the code', 'Point your phone camera']) {
    expect(text).not.toContain(english);
  }
  expect(screen.getByRole('heading', { name: 'Vincular una pantalla' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Activar cámara' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Vincular' })).toBeInTheDocument();
});
