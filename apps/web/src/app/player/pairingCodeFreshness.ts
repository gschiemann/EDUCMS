/**
 * pairingCodeFreshness.ts — is the pairing code on this splash still the
 * screen's code? (2026-12-02)
 *
 * The server keeps ONE pairing code per unpaired screen and issues it together
 * with a short-lived credential. When some other registration for the same
 * device identity arrives without that credential, the server replaces the
 * code and moves the row's epoch, so the code this splash is showing no longer
 * pairs. Nothing on the glass changes by itself: the code came from the
 * register response and the status poll does not carry it.
 *
 * The status poll does carry `pairingEpoch` — the epoch the current code was
 * issued at. This module compares it with the epoch of the credential this
 * page holds and says when to register again, which makes this screen the
 * holder of a fresh code.
 *
 * It also says "register again" once for a credential without the `prepair`
 * marker, when the server reports `pairingEpoch` (so it is a server that
 * issues the marker). Such a credential was minted before the marker
 * existed, and the server no longer lets it keep the code; registering now
 * puts the new code on the glass before an operator reads the old one.
 *
 * No timer of its own: it is asked on the pairing poll's existing tick, and
 * answers "yes" at most once per `PAIRING_CODE_REFRESH_MIN_MS`.
 *
 * FAILURE DIRECTION. An older server (no `pairingEpoch`), a credential that
 * cannot be read, or a refused register: this answers "no" or the register
 * simply fails, and the splash keeps the code it has — today's behaviour.
 *
 * Pure module — no React, no DOM, no network.
 */
import { decodeDeviceToken } from './deviceCredential';

/** At most one refresh per this interval, however often the poll ticks. */
export const PAIRING_CODE_REFRESH_MIN_MS = 15_000;

/** Does the status answer say this page's code was replaced? */
export function pairingCodeSuperseded(
  statusPairingEpoch: unknown,
  token: string | null | undefined,
): boolean {
  if (typeof statusPairingEpoch !== 'number' || !Number.isFinite(statusPairingEpoch)) return false;
  const decoded = decodeDeviceToken(token);
  // No readable credential: there is nothing to compare, and the boot
  // registration loop owns the "no credential at all" case.
  if (!decoded) return false;
  // Minted before the marker: the server will issue a new code for it.
  if (!decoded.prePair) return true;
  // A credential minted before the epoch claim existed reads as epoch 0 on
  // the server, so it reads as 0 here.
  return (decoded.epoch ?? 0) !== statusPairingEpoch;
}

export function shouldRefreshPairingCode(opts: {
  statusPairingEpoch: unknown;
  token: string | null | undefined;
  nowMs: number;
  /** When the last refresh was attempted (0 = never). */
  lastAttemptAtMs: number;
}): boolean {
  if (!pairingCodeSuperseded(opts.statusPairingEpoch, opts.token)) return false;
  return opts.nowMs - opts.lastAttemptAtMs >= PAIRING_CODE_REFRESH_MIN_MS;
}
