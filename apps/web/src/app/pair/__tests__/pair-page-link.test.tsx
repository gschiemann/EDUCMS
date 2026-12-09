/**
 * The dashboard's "Scan instead with phone" QR encodes /pair?code=XXXXXX.
 * A phone camera opens that link directly, so the page must arrive with the
 * code filled in, and a phone that is not signed in must go to sign-in and
 * come back with the code kept (2026-12-09).
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

jest.mock('jsqr', () => jest.fn(() => null));
jest.mock('@/lib/api-client', () => ({ apiFetch: jest.fn() }));
jest.mock('@/lib/client-logger', () => ({ clog: { info: jest.fn(), error: jest.fn(), warn: jest.fn() } }));
jest.mock('@/components/billing/SeatLimitNotice', () => ({
  SeatLimitNotice: () => null,
  isPairBillingError: () => false,
}));

const replace = jest.fn();
jest.mock('@/lib/pair-link', () => ({
  ...jest.requireActual('@/lib/pair-link'),
  replaceLocation: (url: string) => replace(url),
}));

import { apiFetch } from '@/lib/api-client';
import { useUIStore } from '@/store/ui-store';
import PairPage from '../page';
import {
  isPairReturnPath,
  pairReturnPath,
  pairSignInUrl,
  readPairCodeFromSearch,
} from '@/lib/pair-link';

function setUrl(search: string) {
  window.history.replaceState(null, '', `/pair${search}`);
}

function signIn() {
  useUIStore.setState({
    token: 't',
    user: { id: 'u1', tenantSlug: 'lincoln', tenantId: 't1' } as never,
    authRestoring: false,
  });
}

function signOut(restoring = false) {
  useUIStore.setState({ token: null, user: null, authRestoring: restoring });
}

beforeEach(() => {
  replace.mockReset();
  (apiFetch as jest.Mock).mockReset();
});

afterAll(() => {
  window.history.replaceState(null, '', '/');
});

describe('pair-link helpers', () => {
  it('reads and normalises a valid code, rejects anything else', () => {
    expect(readPairCodeFromSearch('?code=abc123')).toBe('ABC123');
    expect(readPairCodeFromSearch('?pairingCode=XY12')).toBe('XY12');
    expect(readPairCodeFromSearch('?code=')).toBeNull();
    expect(readPairCodeFromSearch('?code=AB')).toBeNull();
    expect(readPairCodeFromSearch('?code=%3Cscript%3E')).toBeNull();
    expect(readPairCodeFromSearch('?code=ABC123%2F%2Fevil')).toBeNull();
    expect(readPairCodeFromSearch('')).toBeNull();
  });

  it('builds the sign-in URL that returns to /pair with the code', () => {
    expect(pairReturnPath('abc123')).toBe('/pair?code=ABC123');
    expect(pairReturnPath(null)).toBe('/pair');
    expect(pairReturnPath('bad code!')).toBe('/pair');
    expect(pairSignInUrl('ABC123')).toBe('/login?redirect=%2Fpair%3Fcode%3DABC123');
  });

  it('accepts only the exact /pair return shapes', () => {
    expect(isPairReturnPath('/pair')).toBe(true);
    expect(isPairReturnPath('/pair?code=ABC123')).toBe(true);
    expect(isPairReturnPath('/pair?code=abc123')).toBe(false);
    expect(isPairReturnPath('/pair?code=ABC123&next=//evil.com')).toBe(false);
    expect(isPairReturnPath('/pairing')).toBe(false);
    expect(isPairReturnPath('/pair/../other-org/screens')).toBe(false);
    expect(isPairReturnPath('//evil.com/pair')).toBe(false);
    expect(isPairReturnPath(null)).toBe(false);
  });
});

describe('/pair opened from the dashboard QR', () => {
  it('fills the code field from ?code= for a signed-in operator', async () => {
    signIn();
    setUrl('?code=abc123');
    render(<PairPage />);
    await waitFor(() => expect(screen.getByTestId('manual-pair-code')).toHaveValue('ABC123'));
    expect(replace).not.toHaveBeenCalled();
  });

  it('ignores a malformed ?code=', async () => {
    signIn();
    setUrl('?code=%3Cb%3Ex%3C%2Fb%3E');
    render(<PairPage />);
    await act(async () => {});
    expect(screen.getByTestId('manual-pair-code')).toHaveValue('');
  });

  it('sends a signed-out phone to sign in, returning to /pair with the code', async () => {
    signOut();
    setUrl('?code=ABC123');
    render(<PairPage />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/login?redirect=%2Fpair%3Fcode%3DABC123'));
    expect(replace).toHaveBeenCalledTimes(1);
  });

  it('waits for the remembered-session restore before deciding', async () => {
    signOut(true);
    setUrl('?code=ABC123');
    render(<PairPage />);
    await act(async () => {});
    expect(replace).not.toHaveBeenCalled();
    act(() => signIn());
    await act(async () => {});
    expect(replace).not.toHaveBeenCalled();
  });

  it('a 401 on submit goes to sign-in with the code instead of a bare "Unauthorized"', async () => {
    signIn();
    setUrl('');
    const err = Object.assign(new Error('Unauthorized'), { status: 401 });
    (apiFetch as jest.Mock).mockRejectedValue(err);
    render(<PairPage />);
    fireEvent.change(screen.getByTestId('manual-pair-code'), { target: { value: 'xyz789' } });
    fireEvent.click(screen.getByRole('button', { name: 'Pair' }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/login?redirect=%2Fpair%3Fcode%3DXYZ789'));
    expect(screen.queryByText('Unauthorized')).not.toBeInTheDocument();
  });

  it('a non-auth failure still shows its message', async () => {
    signIn();
    setUrl('?code=ABC123');
    (apiFetch as jest.Mock).mockRejectedValue(new Error('Invalid pairing code'));
    render(<PairPage />);
    await waitFor(() => expect(screen.getByTestId('manual-pair-code')).toHaveValue('ABC123'));
    fireEvent.click(screen.getByRole('button', { name: 'Pair' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid pairing code');
    expect(replace).not.toHaveBeenCalled();
  });
});
