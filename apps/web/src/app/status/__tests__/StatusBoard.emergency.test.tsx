import { render, screen, waitFor } from '@testing-library/react';
import { StatusBoard } from '../StatusBoard';

/**
 * /health/emergency-path answers 200 while the instant push channel is down
 * (body status 'degraded', checks.push 'degraded') and 503 only when the
 * database or the signer fails. The status page must read the body, not
 * only the HTTP status, so a lost push channel shows amber, never green.
 */
function mockApi(emergency: { ok: boolean; body: unknown }) {
  global.fetch = jest.fn(async (url: string) => {
    const u = String(url);
    if (u.endsWith('/health/emergency-path')) {
      return { ok: emergency.ok, json: async () => emergency.body } as Response;
    }
    if (u.endsWith('/health/storage')) {
      return { ok: true, json: async () => ({ status: 'ok' }) } as Response;
    }
    return { ok: true, json: async () => ({ db: 'ok', redis: 'ok' }) } as Response;
  }) as unknown as typeof fetch;
}

describe('StatusBoard emergency alert path row', () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
  });

  it.each([
    [{ ok: true, body: { status: 'ok', checks: { db: 'ok', push: 'ok', ws_signer: 'ok' } } }, 'Trigger chain verified'],
    [{ ok: true, body: { status: 'ok', checks: { db: 'ok', push: 'off', ws_signer: 'ok' } } }, 'Trigger chain verified'],
    [
      { ok: true, body: { status: 'degraded', checks: { db: 'ok', push: 'degraded', ws_signer: 'ok' } } },
      'Instant push delayed — screens still receive alerts when they check in',
    ],
    [
      { ok: true, body: { status: 'ok', checks: { db: 'ok', push: 'degraded', ws_signer: 'ok' } } },
      'Instant push delayed — screens still receive alerts when they check in',
    ],
    [{ ok: false, body: { status: 'degraded', checks: { db: 'fail' } } }, 'Trigger chain check failing'],
  ])('%j → %s', async (emergency, text) => {
    mockApi(emergency);
    render(<StatusBoard />);
    await waitFor(() => expect(screen.getByText(text)).toBeInTheDocument());
  });

  it('marks the overall banner degraded when only the push channel is down', async () => {
    mockApi({ ok: true, body: { status: 'degraded', checks: { db: 'ok', push: 'degraded', ws_signer: 'ok' } } });
    render(<StatusBoard />);
    await waitFor(() =>
      expect(screen.getByText('Instant push delayed — screens still receive alerts when they check in')).toBeInTheDocument(),
    );
    expect(screen.queryByText('Trigger chain verified')).not.toBeInTheDocument();
  });
});
