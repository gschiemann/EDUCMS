import {
  PAIRING_CODE_REFRESH_MIN_MS,
  pairingCodeSuperseded,
  shouldRefreshPairingCode,
} from '../pairingCodeFreshness';

/** An unsigned JWT-shaped string; the player only reads its own payload. */
function token(payload: Record<string, unknown>): string {
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${b64({ alg: 'HS256' })}.${b64(payload)}.sig`;
}

describe('pairingCodeSuperseded', () => {
  it('is false when the credential epoch equals the status epoch', () => {
    expect(pairingCodeSuperseded(4, token({ sub: 's', ep: 4, prepair: true }))).toBe(false);
  });
  it('is true when the row moved to another epoch', () => {
    expect(pairingCodeSuperseded(5, token({ sub: 's', ep: 4, prepair: true }))).toBe(true);
    expect(pairingCodeSuperseded(3, token({ sub: 's', ep: 4, prepair: true }))).toBe(true);
  });
  it('reads a credential with no epoch claim as epoch 0', () => {
    expect(pairingCodeSuperseded(0, token({ sub: 's', prepair: true }))).toBe(false);
    expect(pairingCodeSuperseded(1, token({ sub: 's', prepair: true }))).toBe(true);
  });
  it('is true, once per credential, for a credential minted before the prepair marker', () => {
    // Same epoch as the row: only the missing marker makes it superseded.
    expect(pairingCodeSuperseded(4, token({ sub: 's', ep: 4 }))).toBe(true);
    // …and the marked credential the next register hands back settles it.
    expect(pairingCodeSuperseded(5, token({ sub: 's', ep: 5, prepair: true }))).toBe(false);
  });
  it('an unmarked credential is left alone by an older API that sends no epoch', () => {
    expect(pairingCodeSuperseded(undefined, token({ sub: 's', ep: 4 }))).toBe(false);
  });
  it('is false when the server sent no epoch (older API)', () => {
    for (const v of [undefined, null, '5', NaN]) {
      expect(pairingCodeSuperseded(v, token({ sub: 's', ep: 4, prepair: true }))).toBe(false);
    }
  });
  it('is false when there is no readable credential', () => {
    for (const t of [null, undefined, '', 'dev_screen_tenant', 'a.b']) {
      expect(pairingCodeSuperseded(5, t)).toBe(false);
    }
  });
});

describe('shouldRefreshPairingCode', () => {
  const superseded = { statusPairingEpoch: 5, token: token({ sub: 's', ep: 4, prepair: true }) };
  it('refreshes at once the first time', () => {
    expect(shouldRefreshPairingCode({ ...superseded, nowMs: 1_000_000, lastAttemptAtMs: 0 })).toBe(true);
  });
  it('waits out the minimum interval between attempts', () => {
    const last = 1_000_000;
    expect(shouldRefreshPairingCode({ ...superseded, nowMs: last + PAIRING_CODE_REFRESH_MIN_MS - 1, lastAttemptAtMs: last })).toBe(false);
    expect(shouldRefreshPairingCode({ ...superseded, nowMs: last + PAIRING_CODE_REFRESH_MIN_MS, lastAttemptAtMs: last })).toBe(true);
  });
  it('never refreshes a code that is still current', () => {
    expect(shouldRefreshPairingCode({ statusPairingEpoch: 4, token: token({ sub: 's', ep: 4, prepair: true }), nowMs: 9e12, lastAttemptAtMs: 0 })).toBe(false);
  });
});
