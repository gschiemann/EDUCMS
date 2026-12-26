/**
 * device-menu.ts — player-side, device-authed menu fetch for the
 * MenuBoardWidget.
 * ──────────────────────────────────────────────────────────────────
 *
 * THE TIER-0 UNBLOCK (see docs/research/2026-05-29-menu-mgmt-scale/
 * 01-codebase-reality.md §"Tier 0"). Before this, MenuBoardWidget
 * called the session-authed `/pos/items` endpoint. On a real Pi /
 * kiosk the player only holds a DEVICE token (no role) → `/pos/items`
 * is RBAC-admin-locked → 403 → the widget silently fell back to
 * hardcoded DEMO_ITEMS *on every actual wall*. It demoed perfectly in
 * the admin preview (which carries a user-session token) and was dead
 * on the screen — the classic apps/web/CLAUDE.md rule 9 "looks right on the laptop,
 * dead on the wall" failure.
 *
 * The fix is a device-authed read of `GET /api/v1/screens/:id/menu`
 * (the endpoint the API agent ships — DEVICE token auth, resolves the
 * screen's location via the tenant hierarchy and returns a
 * MenuBoardWidget-shaped payload). This module:
 *   1. Resolves the screenId WITHOUT touching the player page (which a
 *      sibling owns): URL `?screenId=` → cached manifest
 *      (`edu_manifest_cache_v1`, which the player already writes and
 *      whose JSON carries `screenId`) → a `window.__VENUEOS_SCREEN_ID__`
 *      hook a future player build may set.
 *   2. Resolves the device JWT from `localStorage['edu_device_token']`
 *      (the key the player mints + caches at /register time) or the
 *      `?token=` URL param (same precedence the player itself uses).
 *   3. Calls `/screens/:id/menu` with `Authorization: Bearer <jwt>`.
 *   4. Falls back to the legacy session path `/pos/items` so the
 *      DASHBOARD PREVIEW (no device token, but a user session) keeps
 *      working unchanged.
 *
 * Forward-compatible: the moment the API agent's `/screens/:id/menu`
 * lands, the player path lights up. Until then, the dashboard preview
 * path keeps the widget editable + previewing exactly as today.
 *
 * Chromium-83 / Taurus-safe: pure fetch + JSON, no modern-only APIs.
 */

import type { MenuBoardItem } from '@/components/widgets/restaurant/MenuBoardWidget';

const LS_DEVICE_TOKEN = 'edu_device_token';
const LS_MANIFEST_CACHE = 'edu_manifest_cache_v1';

/** Shape of one item returned by either menu source. Both the device
 *  endpoint and the legacy `/pos/items` endpoint return this superset;
 *  we map it to the widget's MenuBoardItem. */
interface RawMenuItem {
  externalId?: string;
  category?: string;
  name?: string;
  description?: string;
  desc?: string;
  /** integer cents (canonical) */
  priceCents?: number;
  /** pre-formatted string (the device endpoint may send this directly) */
  price?: string;
  salePriceCents?: number;
  badges?: string[];
  dietary?: string[];
  emoji?: string;
  imageUrl?: string;
  available?: boolean;
  /** Size / option price variants from the resolved feed. priceCents is
   *  canonical; price (pre-formatted) accepted as a fallback. */
  variants?: { label?: string; priceCents?: number; price?: string }[];
}

const sourceConfiguredByRows = new WeakMap<object, boolean>();
export function menuSourceConfigured(rows: object | null): boolean | undefined {
  return rows ? sourceConfiguredByRows.get(rows) : undefined;
}

/** Answers in which the API itself told the device "no source is configured".
 *  Kept apart from the flag above: the dashboard preview also sets that one to
 *  false for any empty list, which may just as well be an empty section. */
const noSourceAnswers = new WeakSet<object>();
/** True when this answer means "there is no live menu", not "the menu is empty". */
export function isNoMenuSourceAnswer(rows: object | null): boolean {
  return rows !== null && noSourceAnswers.has(rows);
}

function getQueryParam(name: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return new URLSearchParams(window.location.search).get(name);
  } catch {
    return null;
  }
}

/** Resolve the current screenId on the player without editing the
 *  player page. Order: URL param → cached manifest → global hook. */
export function resolvePlayerScreenId(): string | null {
  if (typeof window === 'undefined') return null;
  const fromUrl = getQueryParam('screenId') || getQueryParam('screen');
  if (fromUrl) return fromUrl;
  // The player caches its last good manifest (which includes screenId)
  // so it survives a cold offline reboot — read it back here.
  try {
    const raw = localStorage.getItem(LS_MANIFEST_CACHE);
    if (raw) {
      const parsed = JSON.parse(raw);
      const sid = parsed?.m?.screenId || parsed?.screenId;
      if (typeof sid === 'string' && sid) return sid;
    }
  } catch {
    /* ignore parse / storage errors */
  }
  const glob = (window as any).__VENUEOS_SCREEN_ID__;
  if (typeof glob === 'string' && glob) return glob;
  return null;
}

/** Resolve the device JWT. Mirrors the player's own getDeviceToken()
 *  precedence (URL `?token=` → localStorage) so the two never disagree. */
export function resolveDeviceToken(): string | null {
  if (typeof window === 'undefined') return null;
  const fromUrl = getQueryParam('token');
  if (fromUrl) return fromUrl;
  try {
    return localStorage.getItem(LS_DEVICE_TOKEN);
  } catch {
    return null;
  }
}

/** Are we running as a real device (have both a screenId and a device
 *  JWT)? If not, the widget should use the session/dashboard path. */
export function hasDeviceContext(): boolean {
  return !!resolvePlayerScreenId() && !!resolveDeviceToken();
}

/** Is this page the screen itself? A dashboard browser that once opened the
 *  player keeps its device token, so the token alone does not tell; and the
 *  player opened as a preview (`?preview=1`) runs on the user's session. */
function isScreenPage(): boolean {
  return typeof window !== 'undefined'
    && /^\/player(\/|$)/.test(window.location.pathname)
    && getQueryParam('preview') !== '1';
}

function getApiRoot(): string {
  // Mirror the player's getApiRoot(): prefer the configured public API
  // URL, else same-origin (dev). Trim a trailing slash so we can append
  // a path cleanly.
  //
  // ── THE DEAD PATH (2026-09-12) ─────────────────────────────────────
  // `NEXT_PUBLIC_API_URL` is documented — and set in production — as
  // `https://<api>/api/v1` (see `lib/api-url.ts`). This function used to
  // return it VERBATIM, and the caller below appends `/api/v1/screens/…`,
  // so every real kiosk asked for `…/api/v1/api/v1/screens/:id/menu`, got a
  // 404, fell through to the session path a kiosk does not have, and showed
  // the STATIC menu. POS-synced menus never reached the glass through this
  // path. Found independently by two review agents on the same day; the
  // player's own getApiRoot (app/player/page.tsx) already strips the suffix
  // — this one now does the same, and the test pins the built URL.
  //
  // ── THE LITERAL (2026-12-25) ───────────────────────────────────────
  // Next.js bakes the address in only where the source says exactly
  // `process.env.NEXT_PUBLIC_API_URL`. Any other spelling (a cast, optional
  // chaining, a computed key) stays a run-time read of an empty object, and
  // every screen then asked the WEB address, which has no menu route.
  const fromEnv = process.env.NEXT_PUBLIC_API_URL || '';
  const root = fromEnv || (typeof window !== 'undefined' ? window.location.origin : '');
  return root.replace(/\/$/, '').replace(/\/api\/v1$/, '');
}

function mapRawItems(rows: RawMenuItem[], opts?: { keepUnavailable?: boolean }): MenuBoardItem[] {
  const keepUnavailable = opts?.keepUnavailable === true;
  const fmtCents = (c: number) => `$${(c / 100).toFixed(2)}`;
  return rows
    .filter((r) => r && (r.name ?? '').toString().trim().length > 0)
    // Normally drop 86'd items (the endpoint already does). When the caller
    // asked for them (includeUnavailable) keep them so the board can grey
    // them out — they carry `available:false`.
    .filter((r) => keepUnavailable || r.available !== false)
    .map((r) => {
      // Price: prefer the server's pre-formatted string; else format
      // cents (sale price wins when present + lower).
      let price = '';
      if (typeof r.price === 'string' && r.price.trim()) {
        price = r.price.trim();
      } else if (typeof r.salePriceCents === 'number' && r.salePriceCents >= 0 &&
                 (typeof r.priceCents !== 'number' || r.salePriceCents < r.priceCents)) {
        price = fmtCents(r.salePriceCents);
      } else if (typeof r.priceCents === 'number' && r.priceCents >= 0) {
        price = fmtCents(r.priceCents);
      }
      // Size/option variants → pre-formatted price strings.
      const variants = Array.isArray(r.variants)
        ? r.variants
            .map((v) => {
              const label = String(v?.label ?? '').trim();
              let vp = '';
              if (typeof v?.price === 'string' && v.price.trim()) vp = v.price.trim();
              else if (typeof v?.priceCents === 'number' && v.priceCents >= 0) vp = fmtCents(v.priceCents);
              return label && vp ? { label, price: vp } : null;
            })
            .filter((x): x is { label: string; price: string } => x != null)
        : undefined;
      return {
        externalId: r.externalId,
        category: r.category,
        name: String(r.name),
        desc: r.description ?? r.desc ?? undefined,
        price,
        dietary: Array.isArray(r.badges) ? r.badges : (Array.isArray(r.dietary) ? r.dietary : undefined),
        emoji: r.emoji ?? undefined,
        imageUrl: r.imageUrl ?? undefined,
        available: r.available,
        ...(variants && variants.length ? { variants } : {}),
      } as MenuBoardItem;
    });
}

export interface FetchMenuOptions {
  /** Optional category filter (matches MenuBoardWidget's posCategory). */
  category?: string;
  connectionId?: string;
  providerId?: string;
  /** Abort signal so the polling loop can cancel an in-flight request. */
  signal?: AbortSignal;
  /** Include 86'd / sold-out items (flagged available:false) instead of
   *  dropping them — used by fixed-slot HTML boards that grey them out. */
  includeUnavailable?: boolean;
  /** Called when a SCREEN is told there is no menu source behind it, so the
   *  polling loop can wait much longer before it asks again. */
  onNoSource?: () => void;
}

/**
 * Fetch the live menu for THIS device.
 *
 * On a real player: `GET /api/v1/screens/:id/menu` with the device JWT
 * (location-resolved server-side). On the dashboard preview (no device
 * context): falls back to the legacy session-authed `/pos/items`, which
 * `apiFetchFallback` is responsible for (we inject it to avoid a hard
 * dependency cycle with api-client and to keep this module player-safe).
 *
 * Returns `null` for a FAILURE (network error, non-200, nothing configured) and
 * an ARRAY for a success — including an EMPTY array.
 *
 * 2026-09-11 — that distinction is the fix, not a detail. This used to collapse
 * a successful empty response to `null` exactly like a network error, and two
 * layers above did the same, so a category whose every item had been removed or
 * sold out kept yesterday's items — and their PRICES — on the menu board. An
 * empty result is DATA; only a failure is an absence of data, and only a failure
 * may fall back to the last known good list.
 */
export async function fetchDeviceMenu(
  opts: FetchMenuOptions,
  apiFetchFallback: (path: string, init?: { signal?: AbortSignal }) => Promise<any>,
): Promise<MenuBoardItem[] | null> {
  const screenId = resolvePlayerScreenId();
  const deviceToken = resolveDeviceToken();

  // ── Player path: device-authed /screens/:id/menu ──
  if (screenId && deviceToken) {
    try {
      const params = new URLSearchParams();
      if (opts.category) params.set('category', opts.category);
      if (opts.connectionId) params.set('connectionId', opts.connectionId);
      else if (opts.providerId) params.set('providerId', opts.providerId);
      if (opts.includeUnavailable) params.set('includeUnavailable', '1');
      const qs = params.toString() ? `?${params.toString()}` : '';
      const url = `${getApiRoot()}/api/v1/screens/${encodeURIComponent(screenId)}/menu${qs}`;
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${deviceToken}` },
        cache: 'no-store',
        signal: opts.signal,
      });
      if (res.ok) {
        const body = await res.json();
        // Accept either a bare array OR { items: [...] } so we match
        // whichever envelope the API agent ships.
        const rows: RawMenuItem[] = Array.isArray(body)
          ? body
          : Array.isArray(body?.items)
            ? body.items
            : [];
        const mapped = mapRawItems(rows, { keepUnavailable: !!opts.includeUnavailable });
        const configured = body?.sourceConfigured !== false;
        sourceConfiguredByRows.set(mapped, configured);
        if (!configured) noSourceAnswers.add(mapped);
        if (!configured && isScreenPage() && opts.onNoSource) opts.onNoSource();
        // Empty is a SUCCESSFUL answer — the category really has nothing in it.
        // Returning null here is what put sold-out items back on the board.
        return mapped;
      }
      // 404 = no menu behind this screen. On the screen itself that is the
      // answer: `/pos/items` is a signed-in user's route and can only refuse
      // a device. In a dashboard browser, fall through to the session path so
      // the preview still works.
      if (res.status !== 404) return null;
      if (isScreenPage()) {
        if (opts.onNoSource) opts.onNoSource();
        return null;
      }
    } catch {
      // Network error / aborted — let the caller keep the last good list.
      return null;
    }
  }

  // A screen without its credential yet has no session either.
  if (isScreenPage()) return null;

  // ── Dashboard-preview path: legacy session-authed /pos/items ──
  try {
    const params = new URLSearchParams();
    if (opts.category) params.set('category', opts.category);
    if (opts.connectionId) params.set('connectionId', opts.connectionId);
    else if (opts.providerId) params.set('providerId', opts.providerId);
    const path = `/pos/items${params.toString() ? `?${params}` : ''}`;
    const rows = await apiFetchFallback(path, { signal: opts.signal });
    // Not an array = malformed/failed. An EMPTY array is a real, empty menu.
    if (!Array.isArray(rows)) return null;
    if (rows.length === 0) {
      const empty: MenuBoardItem[] = [];
      sourceConfiguredByRows.set(empty, false);
      return empty;
    }
    const mapped = mapRawItems(rows as RawMenuItem[]);
    sourceConfiguredByRows.set(mapped, mapped.length > 0);
    return mapped.length > 0 ? mapped : null;
  } catch {
    return null;
  }
}

/** Poll interval for live menu re-render. Menus are not life-safety;
 *  a 30s cadence is snappy enough (competitors' "instant" is a few
 *  seconds in practice — see 02-competitor-architecture.md) and keeps
 *  fleet request volume sane. */
export const MENU_POLL_INTERVAL_MS = 30_000;

/** How long a screen waits before it asks again when there is no menu source
 *  behind it (no point-of-sale connection). A connection made later is picked
 *  up on the next ask. */
export const MENU_NO_SOURCE_RETRY_MS = 15 * 60_000;
