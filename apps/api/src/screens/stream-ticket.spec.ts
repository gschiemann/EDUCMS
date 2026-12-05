/**
 * Regression tests for the SSE stream ticket (DT-08).
 *
 * The finding: a 180-day fleet credential travelled in `?token=` on the SSE
 * URL, landing in Railway/Vercel HTTP access logs, on-path proxy logs and
 * Android WebView history. `EventSource` cannot set headers, so the fix is a
 * short-lived, single-scope bearer ticket minted at an authenticated POST.
 */

jest.mock('../security/required-secret', () => ({
  requireSecret: (_n: string, o?: { devFallback?: string }) => o?.devFallback ?? 'test_secret',
}));

import * as crypto from 'crypto';
import { mintStreamTicket, verifyStreamTicket, STREAM_TICKET_TTL_MS } from './stream-ticket';
import { deviceSecretKeyCandidates } from '../security/key-ring';

describe('stream tickets', () => {
  it('carries the epoch of the credential that asked beside the row epoch, under the signature (2026-12-04)', () => {
    const { ticket } = mintStreamTicket('screen-1', 7, Date.now(), 6);
    expect(verifyStreamTicket(ticket)).toMatchObject({ ok: true, credentialEpoch: 7, heldEpoch: 6 });
    const parts = ticket.split('.');
    parts[5] = '7';
    expect(verifyStreamTicket(parts.join('.'))).toMatchObject({ ok: false, reason: 'ticket_signature' });
    // Omitted, the held epoch is the row epoch.
    expect(verifyStreamTicket(mintStreamTicket('screen-1', 7).ticket)).toMatchObject({ heldEpoch: 7 });
  });

  it('still verifies a six-part ticket minted by the previous build (at most 60 s old across a deploy)', () => {
    const body = `st1.screen-1.4.${Date.now() + 30_000}.nonce123`;
    const sig = crypto.createHmac('sha256', deviceSecretKeyCandidates('dev_only_device_secret_CHANGE_ME')[0]).update(body).digest('base64url');
    expect(verifyStreamTicket(`${body}.${sig}`)).toMatchObject({ ok: true, credentialEpoch: 4, heldEpoch: 4 });
    // A six-part body under the new version label is not accepted.
    const forged = `st2.screen-1.4.${Date.now() + 30_000}.nonce123`;
    const sig2 = crypto.createHmac('sha256', deviceSecretKeyCandidates('dev_only_device_secret_CHANGE_ME')[0]).update(forged).digest('base64url');
    expect(verifyStreamTicket(`${forged}.${sig2}`)).toMatchObject({ ok: false, reason: 'ticket_version' });
  });

  it('round-trips screenId and credential epoch', () => {
    const { ticket } = mintStreamTicket('screen-1', 7);
    const res = verifyStreamTicket(ticket);
    expect(res).toMatchObject({ ok: true, screenId: 'screen-1', credentialEpoch: 7 });
  });

  it('expires in 60 seconds — stale before anyone reads the log line', () => {
    const now = Date.now();
    const { ticket, expiresAt } = mintStreamTicket('screen-1', 0, now);
    expect(expiresAt - now).toBe(STREAM_TICKET_TTL_MS);
    expect(verifyStreamTicket(ticket, now + STREAM_TICKET_TTL_MS - 1).ok).toBe(true);
    expect(verifyStreamTicket(ticket, now + STREAM_TICKET_TTL_MS)).toMatchObject({
      ok: false,
      reason: 'ticket_expired',
    });
  });

  it('refuses a ticket whose screenId was tampered with', () => {
    const { ticket } = mintStreamTicket('screen-1', 0);
    const forged = ticket.replace('screen-1', 'screen-2');
    expect(verifyStreamTicket(forged)).toMatchObject({ ok: false, reason: 'ticket_signature' });
  });

  it('refuses a ticket whose epoch was tampered with', () => {
    // The epoch is what ties a ticket to the screen's live credential, so a
    // revoke also kills tickets already in flight. It must be signed.
    const { ticket } = mintStreamTicket('screen-1', 3);
    const parts = ticket.split('.');
    parts[2] = '99';
    expect(verifyStreamTicket(parts.join('.'))).toMatchObject({ ok: false, reason: 'ticket_signature' });
  });

  it('refuses a ticket whose expiry was extended', () => {
    const { ticket } = mintStreamTicket('screen-1', 0);
    const parts = ticket.split('.');
    parts[3] = String(Number(parts[3]) + 86_400_000);
    expect(verifyStreamTicket(parts.join('.'))).toMatchObject({ ok: false, reason: 'ticket_signature' });
  });

  it('is unique per mint (nonce), so a log-harvested ticket is not a template', () => {
    const a = mintStreamTicket('screen-1', 0).ticket;
    const b = mintStreamTicket('screen-1', 0).ticket;
    expect(a).not.toBe(b);
  });

  it('rejects junk without throwing', () => {
    for (const junk of [undefined, null, '', 'x', 'a.b.c', 'a.b.c.d.e.f.g', 'x'.repeat(600)]) {
      expect(verifyStreamTicket(junk as any).ok).toBe(false);
    }
  });
});
