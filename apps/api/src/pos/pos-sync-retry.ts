/**
 * When the scheduled POS sync tries a failed connection again, and which
 * failures it never tries again.
 *
 * A sync failure leaves the connection in one of two states:
 *
 *   ERROR    the provider or our side had a problem that can clear without
 *            anyone doing anything (5xx, 429, a network error). The schedule
 *            retries it, more slowly the longer it has been failing.
 *   EXPIRED  the provider rejected the saved credentials (401 / 403) and a
 *            token refresh could not fix it. Only the customer reconnecting
 *            fixes this, so the schedule leaves it alone.
 *
 * The retry state is derived from columns the row already has, so it survives
 * a restart and needs no counter: `lastSyncedAt` (or `createdAt` for a
 * connection that never synced) is when the outage began, and `updatedAt` is
 * the last failed attempt, because every failure rewrites the row.
 */

const HOUR_MS = 60 * 60 * 1000;

/**
 * Hours between attempts, by how long the connection has been failing.
 * The healthy cadence is hourly, so the first step is the same pace and every
 * later step is slower. The last step is the cap: retries never stop.
 */
export const POS_ERROR_RETRY_STEPS: ReadonlyArray<{ outageUnderHours: number; everyHours: number }> = [
  { outageUnderHours: 6, everyHours: 1 },
  { outageUnderHours: 24, everyHours: 3 },
  { outageUnderHours: Infinity, everyHours: 6 },
];

/** Statuses the scheduled sync polls. */
export function posSyncStatuses(): string[] {
  return posErrorRetryDisabled() ? ['ACTIVE'] : ['ACTIVE', 'ERROR'];
}

/** Kill switch: `POS_ERROR_RETRY_DISABLED=1` polls ACTIVE connections only. */
export function posErrorRetryDisabled(): boolean {
  return process.env.POS_ERROR_RETRY_DISABLED === '1';
}

export function posErrorRetryIntervalHours(outageMs: number): number {
  const outageHours = Math.max(0, outageMs) / HOUR_MS;
  const step = POS_ERROR_RETRY_STEPS.find((s) => outageHours < s.outageUnderHours);
  return (step ?? POS_ERROR_RETRY_STEPS[POS_ERROR_RETRY_STEPS.length - 1]).everyHours;
}

function toMs(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const ms = new Date(value as any).getTime();
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Is an ERROR connection due for another attempt on this hourly run?
 * Compared in whole clock hours, the unit the schedule runs in, so an attempt
 * that finished a few seconds after the hour does not skip the next one.
 */
export function isPosErrorRetryDue(
  conn: { lastSyncedAt?: unknown; createdAt?: unknown; updatedAt?: unknown },
  nowMs: number,
): boolean {
  const lastAttemptMs = toMs(conn.updatedAt);
  if (lastAttemptMs === null) return true;
  const outageStartMs = toMs(conn.lastSyncedAt) ?? toMs(conn.createdAt) ?? lastAttemptMs;
  const everyHours = posErrorRetryIntervalHours(nowMs - outageStartMs);
  const hoursSinceAttempt = Math.floor(nowMs / HOUR_MS) - Math.floor(lastAttemptMs / HOUR_MS);
  return hoursSinceAttempt >= everyHours;
}

/**
 * The HTTP status a provider module reported, read from its error text
 * ("Clover items fetch failed: 401 ...", "Toast authentication failed (401).",
 * "Toast menu fetch failed for Main St (403)."). Null when the error carries
 * none, such as a network failure. Only the status directly after "failed" is
 * read, so digits inside a response body are never mistaken for one.
 */
export function posProviderErrorStatus(err: unknown): number | null {
  const message = String((err as any)?.message ?? err ?? '');
  const match = /failed(?: for .*?)?(?::\s*|\s*\()(\d{3})\b/.exec(message);
  return match ? Number(match[1]) : null;
}

/** The provider refused the access token or the account's permission. */
export function isPosCredentialRejection(err: unknown): boolean {
  const status = posProviderErrorStatus(err);
  return status === 401 || status === 403;
}

/** The provider refused the refresh token itself (OAuth answers 400 invalid_grant). */
export function isPosRefreshRejection(err: unknown): boolean {
  const status = posProviderErrorStatus(err);
  return status === 400 || status === 401 || status === 403;
}

/** The status reason shown to the customer when only reconnecting will help. */
export function posReconnectReason(providerName: string, err: unknown): string {
  const status = posProviderErrorStatus(err);
  const detail = status ? ` (HTTP ${status})` : '';
  return `${providerName} rejected the saved credentials${detail}. Menu sync is paused and will not retry by itself. Reconnect ${providerName} to resume.`;
}
