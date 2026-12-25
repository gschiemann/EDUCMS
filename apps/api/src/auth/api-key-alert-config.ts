/**
 * Alert configuration no API key may change (2026-12-02).
 *
 * `/api/v1/emergency/*` has refused every API key since ACC-06
 * (`API_KEY_DENIED_PATH_PREFIXES` in jwt-auth.guard.ts). The routes that
 * decide what an alert shows, how it is wired and where its screens sit live
 * elsewhere, and a key — scoped `content:write` / `screens:write` for a menu
 * or POS integration, or unrestricted — could write them:
 *
 *   • the tenant's alert boards, live and drill        /api/v1/panic-content
 *   • alert media (bound into a screen's alert list)   /api/v1/assets/emergency-upload
 *   • which playlist each alert type plays             /api/v1/tenants/panic-settings
 *   • alerts on / off, location-based alerts           /api/v1/tenants/me/emergency-enabled,
 *                                                      /api/v1/tenants/me/location-based-emergency
 *   • a screen's own emergency and drill content       /api/v1/screens/:id/emergency-content
 *   • GPIO output relays (strobes, horns)              /api/v1/screens/:id/gpio-set
 *   • panic-button (GPIO) wiring                       PUT /api/v1/screens/:id with `config.wiring`,
 *                                                      `config.gpioState`, `config: null`, or a
 *                                                      `hardwareModel` field (the model decides
 *                                                      whether a GPIO press may raise an alert and
 *                                                      how the alert board is laid out)
 *   • floor plans and where screens sit on them        /api/v1/floor-plans
 *   • a playlist or board that IS alert content        /api/v1/playlists/:id/*, /api/v1/templates/:id/*
 *     (protected, a tenant or screen alert playlist,   — looked up, see `alertContentUse`
 *     or a live override's playlist), or whose fleet
 *     copy at a location is (publish-to-fleet rewrites
 *     each copy in place)
 *   • a media file that IS alert content (in such a    /api/v1/assets/:id/* (reject archives it,
 *     playlist, a screen's alert media, a live         and an archived file drops out of the
 *     override or a live message)                      alert's playlist) — looked up
 *
 * These belong to a signed-in person, like the trigger itself. The checks are
 * WRITE-only (a read changes nothing an alert shows), run before scopes so no
 * grant reaches them, and refuse an unrestricted key too. Prefix matching on
 * the normalised path only ever refuses MORE (a spelling variant cannot slip
 * past it). The content lookup fails CLOSED: if it cannot run, the key is
 * refused; a signed-in person is never affected by any of this.
 */
import {
  emergencyContentUse,
  playlistEmergencyUse,
  type EmergencyUseDb,
} from '../emergency/emergency-content-use';

/** Write prefixes refused to every API key (normalised: lower-case, no query). */
export const API_KEY_ALERT_CONFIG_WRITE_PREFIXES: readonly string[] = [
  '/api/v1/panic-content',
  '/api/v1/assets/emergency-upload',
  '/api/v1/tenants/panic-settings',
  '/api/v1/tenants/me/emergency-enabled',
  '/api/v1/tenants/me/location-based-emergency',
  '/api/v1/floor-plans',
];

/** `/api/v1/screens/:id/<route>` routes that write a screen's alert setup. */
const SCREEN_ALERT_ROUTE = /^\/api\/v1\/screens\/[^/]+\/(?:emergency-content|gpio-set)(?:\/|$)/;

/** The generic screen update: `/api/v1/screens/:id` and nothing after it. */
const SCREEN_UPDATE_ROUTE = /^\/api\/v1\/screens\/[^/]+\/?$/;

/**
 * `Screen.config` keys that carry alert wiring. `wiring` maps a GPIO input to
 * a panic button or fire alarm (an active edge raises a real alert);
 * `gpioState` drives the output relays. `config: null` wipes both.
 */
export const SCREEN_CONFIG_ALERT_KEYS: readonly string[] = ['wiring', 'gpioState'];

function isSafeMethod(method: string): boolean {
  const m = String(method || 'GET').toUpperCase();
  return m === 'GET' || m === 'HEAD' || m === 'OPTIONS';
}

/** Lower-case, query stripped, percent-decoded when well formed, slashes collapsed. */
function normalise(path: string): string {
  let p = String(path || '').split('?')[0];
  try {
    p = decodeURIComponent(p);
  } catch {
    /* malformed escape — keep the raw form */
  }
  return p.replace(/\/+/g, '/').toLowerCase();
}

/**
 * Screen-update body fields, outside `config`, that change how a screen's
 * alert behaves. `hardwareModel` decides whether a panic-button press may
 * raise an alert (`hardwareCanRaiseGpioEmergency`, screens/gpio.controller.ts)
 * and how the alert board is laid out (`emergency-layout.ts`); the player's
 * register path fills it only while it is unknown, so a value written by hand
 * stays. Refused whatever the value.
 */
export const SCREEN_ALERT_BODY_KEYS: readonly string[] = ['hardwareModel'];

/** Does this screen-update body touch alert wiring? Anything unreadable counts as yes. */
function bodyTouchesAlertWiring(body: unknown): boolean {
  if (!body || typeof body !== 'object') return false;
  if (SCREEN_ALERT_BODY_KEYS.some((k) => Object.prototype.hasOwnProperty.call(body, k))) return true;
  if (!('config' in (body as object))) return false;
  const config = (body as { config?: unknown }).config;
  if (config === undefined) return false;
  if (config === null || typeof config !== 'object' || Array.isArray(config)) return true;
  return SCREEN_CONFIG_ALERT_KEYS.some((k) => Object.prototype.hasOwnProperty.call(config, k));
}

/**
 * The route-level refusal: a short label naming what the request would change,
 * or null when the request is not an alert-configuration write.
 */
export function apiKeyAlertConfigDenial(method: string, path: string, body: unknown): string | null {
  if (isSafeMethod(method)) return null;
  const p = normalise(path);
  const prefix = API_KEY_ALERT_CONFIG_WRITE_PREFIXES.find((x) => p.startsWith(x));
  if (prefix) return prefix;
  if (SCREEN_ALERT_ROUTE.test(p)) return 'screen alert setup';
  if (SCREEN_UPDATE_ROUTE.test(p) && bodyTouchesAlertWiring(body)) return 'screen alert wiring';
  return null;
}

export type AlertContentKind = 'playlist' | 'template' | 'asset';

/**
 * `/api/v1/assets/<segment>` routes whose segment is a route name, not a file
 * id. Any other segment is looked up as an id — a route added later costs a
 * lookup that finds nothing, never a skipped check.
 */
const ASSET_ROUTE_SEGMENTS: ReadonlySet<string> = new Set([
  'bulk-delete',
  'complete-upload',
  'emergency-upload',
  'folders',
  'optimization',
  'pending',
  'presign',
  'storage',
  'storage-summary',
  'upload',
  'url',
]);

/** The playlist, template or media file a write names, for the alert-content lookup. */
export function alertContentTargetOf(
  method: string,
  path: string,
): { kind: AlertContentKind; id: string } | null {
  if (isSafeMethod(method)) return null;
  // Not lower-cased: ids are case-sensitive. The family segment is matched
  // without regard to case, exactly as the router would route it.
  let p = String(path || '').split('?')[0];
  try {
    p = decodeURIComponent(p);
  } catch {
    /* keep raw */
  }
  p = p.replace(/\/+/g, '/');
  const m = /^\/api\/v1\/(playlists|templates|assets)\/([^/]+)(?:\/|$)/i.exec(p);
  if (!m) return null;
  const family = m[1].toLowerCase();
  if (family === 'assets') {
    return ASSET_ROUTE_SEGMENTS.has(m[2].toLowerCase()) ? null : { kind: 'asset', id: m[2] };
  }
  return { kind: family === 'playlists' ? 'playlist' : 'template', id: m[2] };
}

/** The slice of the Prisma client the lookup reads. */
export interface AlertContentDb extends EmergencyUseDb {
  playlist: EmergencyUseDb['playlist'] & {
    findMany: (args: any) => Promise<Array<{ id: string }>>;
  };
  asset: { findFirst: (args: any) => Promise<{ id: string; fileUrl: string | null } | null> };
}

/**
 * Is the playlist / template / media file this write names alert content of
 * the key's own tenant? A label when it is (or when the check could not run —
 * fail closed), null when it is not, or when the id names nothing in this
 * tenant (the handler answers that request with its own 404).
 */
export async function alertContentUse(
  db: AlertContentDb,
  tenantId: string,
  target: { kind: AlertContentKind; id: string },
): Promise<string | null> {
  try {
    if (target.kind === 'asset') {
      const asset = await db.asset.findFirst({
        where: { id: target.id, tenantId },
        select: { id: true, fileUrl: true },
      });
      // The same check the delete path runs (emergency-content-use.ts).
      return asset ? await emergencyContentUse(db, asset.id, asset.fileUrl ?? '') : null;
    }
    let playlistIds: string[];
    if (target.kind === 'playlist') {
      const row = await db.playlist.findFirst({
        where: { id: target.id, tenantId },
        select: { id: true },
      });
      playlistIds = row ? [row.id] : [];
    } else {
      // A board reaches a screen only through a playlist that carries it.
      const rows = await db.playlist.findMany({
        where: { tenantId, templateId: target.id },
        select: { id: true },
      });
      playlistIds = rows.map((r) => r.id);
    }
    if (playlistIds.length === 0) return null;
    const withCopies = await withFleetCopies(db, playlistIds);
    if (typeof withCopies === 'string') return withCopies;
    return await playlistEmergencyUse(db, withCopies);
  } catch (err) {
    return `the alert-content check could not run: ${err instanceof Error ? err.message : String(err)}`;
  }
}

/** How many generations of fleet copies the lookup follows before it refuses. */
const FLEET_COPY_MAX_DEPTH = 4;

/**
 * The playlists plus every fleet copy made from them, at any location.
 * `POST /api/v1/playlists/:id/publish-to-fleet` rewrites each location's copy
 * in place (playlist-distribution.service.ts), and a location may wire its
 * copy as an alert playlist, so a write to the source is a write to that
 * location's alert content. Copies of copies are followed; a chain deeper
 * than FLEET_COPY_MAX_DEPTH answers with a label, so the key is refused.
 */
async function withFleetCopies(db: AlertContentDb, playlistIds: string[]): Promise<string[] | string> {
  const seen = new Set(playlistIds);
  let frontier = [...seen];
  for (let depth = 0; frontier.length > 0; depth++) {
    if (depth >= FLEET_COPY_MAX_DEPTH) {
      return 'fleet copies deeper than the alert-content check follows';
    }
    // ten-ok: the ids are the key's own tenant's playlists (looked up with tenantId above); the copies sit at other locations by design, and the answer only refuses the write
    const copies = await db.playlist.findMany({
      where: { sourcePlaylistId: { in: frontier } },
      select: { id: true },
    });
    frontier = copies.map((c) => c.id).filter((id) => !seen.has(id));
    for (const id of frontier) seen.add(id);
  }
  return [...seen];
}
