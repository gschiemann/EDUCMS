import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * How often a web-URL asset reloads while it stays on screen (2026-12-11).
 *
 * The operator picks one of: Never / every 30 minutes / every 2 hours /
 * every 24 hours. Stored on `Asset.webRefreshMinutes` (NULL = never). Only
 * these values are accepted: each reload is one request to our
 * `/api/v1/proxy/web`, so the floor (30 minutes) is a cost limit as well as a
 * product choice — `apps/web/tools/request-budget.json`, the `webRefresh` row.
 * The player applies the same floor (`apps/web/src/app/player/webRefresh.ts`).
 */
export const WEB_REFRESH_MINUTES_ALLOWED: readonly number[] = [30, 120, 1440];

/**
 * Parse an operator-supplied refresh interval.
 *
 * @returns `undefined` when the field was not sent (leave as is), `null` for
 *   "never" (null, 0, '' or 'never'), else one of the allowed minute values.
 * @throws 400 `ASSET_WEB_REFRESH_INVALID` for anything else.
 */
export function parseWebRefreshMinutes(raw: unknown): number | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null || raw === 0 || raw === '' || raw === '0' || raw === 'never') return null;
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && /^\d+$/.test(raw.trim()) ? Number(raw.trim()) : NaN;
  if (Number.isInteger(n) && WEB_REFRESH_MINUTES_ALLOWED.includes(n)) return n;
  throw new HttpException(
    {
      code: 'ASSET_WEB_REFRESH_INVALID',
      message: `Refresh must be never or one of ${WEB_REFRESH_MINUTES_ALLOWED.join(', ')} minutes.`,
    },
    HttpStatus.BAD_REQUEST,
  );
}

/**
 * The manifest field for one playlist item: present only for a web page
 * (text/html) whose asset has an interval, so every other item — and every
 * manifest with no refreshing page — serialises exactly as before (no ETag or
 * contentRev change across the fleet on deploy).
 */
export function manifestWebRefresh(asset: { mimeType?: string | null; webRefreshMinutes?: number | null } | null | undefined): { web_refresh_minutes?: number } {
  if (!asset || asset.mimeType !== 'text/html') return {};
  const m = asset.webRefreshMinutes;
  return typeof m === 'number' && WEB_REFRESH_MINUTES_ALLOWED.includes(m) ? { web_refresh_minutes: m } : {};
}
