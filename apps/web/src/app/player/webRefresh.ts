/**
 * Web-page refresh on the glass (2026-12-11).
 *
 * A web-URL slide (text/html) mounts only while it is the active slide, so in
 * a rotation it reloads each time it comes round. A playlist whose ONLY item
 * is a web page — or a long-running one — kept the same document for days.
 * The operator can now set "Refresh every 30 min / 2 h / 24 h" on the URL
 * asset (`Asset.webRefreshMinutes`); the manifest carries it on the item as
 * `web_refresh_minutes`.
 *
 * Rules:
 *  - The timer runs only while the web slide is ON GLASS and normal playback
 *    is running. It starts when the slide mounts, so a slide that comes round
 *    in a rotation (and therefore reloads anyway) is never reloaded twice.
 *  - Each time the interval elapses the epoch goes up by one; the page folds
 *    it into the slide's React key, so the iframe REMOUNTS (a fresh load
 *    through /api/v1/proxy/web), or — on an APK with the native URL overlay —
 *    asks the overlay to hide and show the same URL again (the bridge's only
 *    reload; a repeat show of the visible URL is ignored by the APK).
 *  - Floor 30 minutes, whatever the manifest says. One request per interval
 *    per screen showing the page (request-budget.json, `webRefresh`).
 *  - An error never shortens the interval: the timer is fixed from the mount
 *    and nothing about a failed load re-arms it sooner.
 *  - Never during an emergency (paused: the alert board replaces the slide,
 *    and an alert playlist never carries the field — the API omits it there).
 *
 * Pure helpers + one small hook, so the timing is unit-tested with fake
 * timers without mounting the player page.
 */
import { useEffect, useState } from 'react';

/**
 * The floor. Anything shorter in a manifest is raised to it. A COST floor too:
 * apps/web/tools/request-budget.json reads this literal (`web page refresh`).
 */
export const WEB_REFRESH_FLOOR_MS = 30 * 60_000;
export const WEB_REFRESH_FLOOR_MINUTES = WEB_REFRESH_FLOOR_MS / 60_000;

/**
 * The interval a manifest value asks for, in minutes, or null for never.
 * Missing, non-numeric, zero or negative → never; below the floor → the floor.
 */
export function normalizeWebRefreshMinutes(raw: unknown): number | null {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.max(WEB_REFRESH_FLOOR_MINUTES, Math.round(n));
}

/** True for an item that renders as a web page (never a PDF, never media). */
export function isWebRefreshable(mimeType: string | null | undefined): boolean {
  return mimeType === 'text/html';
}

/**
 * The epoch suffix for a slide's React key. Empty when the item does not
 * refresh, so every other slide keeps exactly the key it had before.
 */
export function webRefreshKeySuffix(minutes: number | null, epoch: number): string {
  return minutes !== null && epoch > 0 ? `#w${epoch}` : '';
}

/**
 * The refresh epoch of the slide on glass. `targetId` is the on-glass web
 * item's id (null when the slide on glass is not a refreshing web page);
 * `paused` holds the timer (emergency, a stopped or blanked screen, not
 * playing). The epoch only ever goes up; a new target or a pause restarts
 * the interval from zero — it never fires early.
 */
export function useWebRefreshEpoch(targetId: string | null, minutes: number | null, paused: boolean): number {
  const [epoch, setEpoch] = useState(0);
  useEffect(() => {
    if (!targetId || minutes === null || paused) return;
    const ms = Math.max(WEB_REFRESH_FLOOR_MS, minutes * 60_000);
    // A display surface keeps its timers off-focus (perf-allow: the player is
    // the screen, not a dashboard tab).
    const t = setTimeout(() => setEpoch((n) => n + 1), ms);
    return () => clearTimeout(t);
    // `epoch` re-arms the one-shot timer after each refresh.
  }, [targetId, minutes, paused, epoch]);
  return epoch;
}
