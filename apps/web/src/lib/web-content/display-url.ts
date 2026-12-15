/**
 * display-url — what a screen should load for a web address an operator typed
 * (2026-12-15).
 *
 * The owner pushed a link-shared Google Sheet to an Android panel: the system
 * WebView got Google's mobile page (`/edit` → 302 `/htmlview`), "Get the app /
 * No thanks" in 25 of 26 loads, an app bar over row 1, and a sheet laid out
 * wider than the panel's CSS viewport — "giant", scrolling off to the right.
 * Google serves a DISPLAY form of the same document that has none of that and
 * needs no sign-in or publishing for a link-shared file. This module maps the
 * typed address to that form at PLAY time; the stored URL stays what the
 * operator typed.
 *
 * Measured (headless Chromium, Android 11 / Chrome 95 WebView user agent, in a
 * `sandbox="allow-scripts allow-popups-to-escape-sandbox"` frame; the numbers
 * are in docs/handoffs/2026-12-15-web-pages-show-and-fit.md):
 *   - Sheets `/preview`  — 200, no prompt, no app bar, no X-Frame-Options.
 *   - Docs   `/preview`  — 302 to `/mobilebasic` 200, no prompt.
 *   - Drive  `/preview`  — 200, Google's own file viewer.
 *   - Slides `/embed?start=true&loop=true&delayms=N` — 200, plays full-frame
 *     and advances on its own; `/preview` does not advance, `/present` sends
 *     X-Frame-Options SAMEORIGIN, `/edit` is a 403 "You need access" in the
 *     null-origin frame.
 *
 * Rules: exact hosts only (`docs.google.com`, `drive.google.com`), `https:`
 * only, no port, no credentials; anything else — including every lookalike —
 * comes back BYTE-IDENTICAL. A published link (`/d/e/<pubid>/…`, or a `/pub…`
 * form) is left as published: publishing can reach people a link-share does
 * not, so swapping it for `/preview` could break a sheet that works today.
 *
 * Kill switch: `WEB_DISPLAY_FORMS_DISABLED` on the API → manifest
 * `playback.webDisplayForms: 'off'` → the player calls
 * `setWebDisplayFormsEnabled(false)`, and `playDisplayUrl` / `googleFitSource`
 * return today's behaviour exactly (no mapping, no in-page fit). Unset = on.
 * Failure direction: open — a URL this module cannot parse is shown as typed.
 *
 * React-free and DOM-free: imported by the player, the widgets and the
 * dashboard alike.
 */

const DOCS_HOST = 'docs.google.com';
const DRIVE_HOST = 'drive.google.com';

/** Slide time for a deck link that carries none (ms). */
export const SLIDES_DEFAULT_DELAY_MS = 10_000;
const SLIDES_MIN_DELAY_MS = 1_000;
const SLIDES_MAX_DELAY_MS = 3_600_000;

// `/<kind>(/u/N)?/d/<id>(/<rest>)?` — the id is Google's url-safe alphabet.
const DOC_PATH = /^\/(spreadsheets|document|presentation|file)(?:\/u\/\d+)?\/d\/([A-Za-z0-9_-]+)(\/[^?#]*)?$/;

function parseHttpsGoogle(raw: string): URL | null {
  if (typeof raw !== 'string' || !raw) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.port || u.username || u.password) return null;
  if (u.hostname !== DOCS_HOST && u.hostname !== DRIVE_HOST) return null;
  return u;
}

function digits(v: string | null | undefined): string | null {
  return v && /^\d{1,19}$/.test(v) ? v : null;
}

/** The sheet tab: `?gid=` wins, then `#gid=` (Google's own share links put it in the hash). */
function sheetGid(u: URL): string | null {
  const q = digits(u.searchParams.get('gid'));
  if (q) return q;
  const hash = u.hash.replace(/^#/, '');
  if (!hash) return null;
  try {
    return digits(new URLSearchParams(hash).get('gid'));
  } catch {
    return null;
  }
}

function slidesDelay(u: URL): number {
  const raw = u.searchParams.get('delayms');
  if (!raw || !/^\d{1,10}$/.test(raw)) return SLIDES_DEFAULT_DELAY_MS;
  const n = Number(raw);
  return n >= SLIDES_MIN_DELAY_MS && n <= SLIDES_MAX_DELAY_MS ? n : SLIDES_DEFAULT_DELAY_MS;
}

/** `/pub`, `/pubhtml`, `/pub?output=html` … — a "Publish to the web" form. */
function isPublishedRest(rest: string): boolean {
  return /^\/pub(html)?(\/|$)/.test(rest);
}

/**
 * The display form of a typed web address, or the address itself, unchanged.
 * Pure — never consults the kill switch (that is `playDisplayUrl`).
 */
export function webDisplayUrl(url: string): string {
  const u = parseHttpsGoogle(url);
  if (!u) return url;
  const m = DOC_PATH.exec(u.pathname);
  if (!m) return url;
  const kind = m[1];
  const id = m[2];
  const rest = m[3] || '';
  // `/d/e/<pubid>/…` is a published document: leave it exactly as it is.
  if (id === 'e') return url;

  if (kind === 'file') {
    if (u.hostname !== DRIVE_HOST) return url;
    return `https://${DRIVE_HOST}/file/d/${id}/preview`;
  }
  if (u.hostname !== DOCS_HOST) return url;

  if (kind === 'spreadsheets') {
    if (isPublishedRest(rest)) return url;
    const gid = sheetGid(u);
    return `https://${DOCS_HOST}/spreadsheets/d/${id}/preview${gid ? `?gid=${gid}` : ''}`;
  }
  if (kind === 'document') {
    if (isPublishedRest(rest)) return url;
    return `https://${DOCS_HOST}/document/d/${id}/preview`;
  }
  // presentation — a link-shared deck as a self-advancing, looping slideshow.
  return `https://${DOCS_HOST}/presentation/d/${id}/embed?start=true&loop=true&delayms=${slidesDelay(u)}`;
}

/**
 * Is this (already mapped) address one of the Google display forms that a
 * screen shows in a direct, sandboxed, fitted frame? Only the forms measured
 * to frame cleanly (no X-Frame-Options, no prompt, no sign-in) qualify;
 * published HTML keeps today's path.
 */
export function isGoogleDisplayForm(url: string): boolean {
  const u = parseHttpsGoogle(url);
  if (!u) return false;
  const p = u.pathname;
  if (u.hostname === DRIVE_HOST) return /^\/file\/d\/[A-Za-z0-9_-]+\/preview$/.test(p);
  return (
    /^\/spreadsheets\/d\/(?!e\/)[A-Za-z0-9_-]+\/preview$/.test(p) ||
    /^\/document\/d\/(?!e\/)[A-Za-z0-9_-]+\/preview$/.test(p) ||
    /^\/presentation\/d\/(?:e\/)?[A-Za-z0-9_-]+\/embed$/.test(p)
  );
}

// ── The kill switch (set by the player from the manifest) ─────────────────

let enabled = true;
const listeners = new Set<() => void>();

/** The player calls this on every manifest apply: `playback.webDisplayForms === 'off'` → false. */
export function setWebDisplayFormsEnabled(on: boolean): void {
  const next = on !== false;
  if (next === enabled) return;
  enabled = next;
  listeners.forEach((fn) => {
    try { fn(); } catch { /* a listener never breaks the switch */ }
  });
}

export function webDisplayFormsEnabled(): boolean {
  return enabled;
}

/** For `useSyncExternalStore`: widgets re-render when the switch moves. */
export function subscribeWebDisplayForms(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** What to load for a typed address right now: the display form, or (switched off) the address as typed. */
export function playDisplayUrl(url: string): string {
  return enabled ? webDisplayUrl(url) : url;
}

/**
 * The direct-frame source for a typed address, or null for "today's path"
 * (the API proxy in a browser, the native viewer on an APK). Null whenever the
 * kill switch is off.
 */
export function googleFitSource(url: string): string | null {
  if (!enabled || typeof url !== 'string' || !url) return null;
  const mapped = webDisplayUrl(url);
  return isGoogleDisplayForm(mapped) ? mapped : null;
}

// ── Fit to the zone ───────────────────────────────────────────────────────

/**
 * The narrowest CSS width a display form is laid out at. Google's sheet grid
 * is ~1234 px wide; at 1280 it fits with its margin, and a 960-wide zone shows
 * it at 0.75 — smallest cell text ~11 px on the glass, legible on a 55" panel.
 */
export const FIT_LAYOUT_MIN_WIDTH = 1280;

export interface FitLayout {
  /** The frame's own CSS width (what the page inside sees as its viewport). */
  layoutW: number;
  /** The frame's own CSS height: the zone's height in virtual pixels. */
  layoutH: number;
  /** ≤ 1 — never scaled up. */
  scale: number;
}

/**
 * Lay the frame out at max(minW, zone width) and scale it down to the zone —
 * never up; the zone's full height is filled in virtual pixels, so nothing is
 * letterboxed. Null for a zone that has not been measured yet.
 */
export function fitFrameLayout(zoneW: number, zoneH: number, minW: number = FIT_LAYOUT_MIN_WIDTH): FitLayout | null {
  if (!Number.isFinite(zoneW) || !Number.isFinite(zoneH) || zoneW <= 0 || zoneH <= 0) return null;
  const layoutW = Math.max(minW, Math.round(zoneW));
  const scale = Math.min(1, zoneW / layoutW);
  const layoutH = Math.round(zoneH / scale);
  return { layoutW, layoutH, scale };
}
