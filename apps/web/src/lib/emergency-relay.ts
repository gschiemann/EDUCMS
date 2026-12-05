/**
 * The same-origin relay for the alert trigger and the all-clear (2026-12-05).
 *
 * WHY IT EXISTS. `emergency-send.ts` posts straight from the browser to
 * `${API_URL}/emergency/...`. A browser that reaches the web origin but not
 * the API host (a school web filter that blocks the API's domain, a captive
 * network) cannot do that. Before the direct send, the alert went through a
 * Next Server Action, so the web server carried it. This relay keeps that
 * path: `POST /api/emergency/send`, a route handler whose URL is the same for
 * every build (a Server Action id is not, which is why the action was
 * removed). `emergency-send.ts` uses it once, only when the direct request
 * failed before any HTTP response (see the policy there).
 *
 * WHAT IT IS NOT: a proxy of the API. It knows exactly two operations, builds
 * the upstream path itself from a fixed base, validates the one path segment
 * it takes from the caller, forwards only `Content-Type` and the caller's own
 * `Authorization: Bearer` header (never a cookie), and re-serialises the JSON
 * body. The API does every authorization decision, as it did for the action.
 *
 * Pure: no Next, no fetch. Tested through the real route in
 * `app/api/emergency/__tests__/emergency-send-route.test.ts`.
 */

/** The relay's URL on the web origin. Stable across deploys. */
export const EMERGENCY_RELAY_PATH = '/api/emergency/send';

/** The custom header a cross-site HTML form cannot send (same CSRF gate as the session and panic routes). */
export const EMERGENCY_RELAY_REQUEST_HEADER = 'x-venueos-session';
export const EMERGENCY_RELAY_REQUEST_HEADER_VALUE = '1';

/**
 * Set by the relay on its OWN answer when it could not get one from the API
 * (unreachable, timed out). Never copied from the API's response, so the
 * browser can tell "the API said no" from "the relay could not reach the API".
 */
export const EMERGENCY_RELAY_UPSTREAM_HEADER = 'x-venueos-emergency-upstream';
export const EMERGENCY_RELAY_UPSTREAM_UNREACHABLE = 'unreachable';

/** The two operations, and nothing else. */
export type EmergencyRelayOp = 'trigger' | 'all-clear';

/** What the browser posts to the relay. */
export interface EmergencyRelayRequest {
  op: EmergencyRelayOp;
  /** The all-clear's `:overrideId` path segment (a real alert id or a `clear_<uuid>`). Absent for a trigger. */
  alertId?: string;
  /** The exact JSON body the direct request carried. */
  body: Record<string, unknown>;
}

/**
 * An alert id as it may appear in the all-clear's path: the API's `Id`
 * (1–128 characters) narrowed to the characters the ids it mints and the
 * client mints use (`ovr_<uuid>`, `clear_<uuid>`, uuids, cuids). No `/`, `.`,
 * `%`, `?` or `#`, so the segment can never change the upstream path.
 */
const ALERT_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

/** Largest relay request body accepted (a trigger's text is at most 5,000 characters). */
export const EMERGENCY_RELAY_MAX_BODY_BYTES = 32 * 1024;

export type RelayParse =
  | { ok: true; op: EmergencyRelayOp; upstreamPath: string; body: Record<string, unknown> }
  | { ok: false; reason: string };

/**
 * Validate a relay request and build the upstream path (relative to the API
 * base, starting with `/emergency/`). Anything that is not exactly one of the
 * two operations is refused.
 */
export function parseRelayRequest(raw: unknown): RelayParse {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, reason: 'bad-request' };
  const r = raw as Record<string, unknown>;
  const allowed = new Set(['op', 'alertId', 'body']);
  for (const k of Object.keys(r)) if (!allowed.has(k)) return { ok: false, reason: 'bad-request' };
  const body = r.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, reason: 'bad-body' };
  if (r.op === 'trigger') {
    if (r.alertId !== undefined) return { ok: false, reason: 'bad-request' };
    return { ok: true, op: 'trigger', upstreamPath: '/emergency/trigger', body: body as Record<string, unknown> };
  }
  if (r.op === 'all-clear') {
    if (typeof r.alertId !== 'string' || !ALERT_ID_RE.test(r.alertId)) return { ok: false, reason: 'bad-alert-id' };
    return {
      ok: true,
      op: 'all-clear',
      upstreamPath: `/emergency/${encodeURIComponent(r.alertId)}/all-clear`,
      body: body as Record<string, unknown>,
    };
  }
  return { ok: false, reason: 'unknown-op' };
}

/** True for a well-formed `Bearer <token>` header value. */
export function isBearer(value: string | null | undefined): value is string {
  return typeof value === 'string' && /^Bearer [^\s,]+$/.test(value) && value.length <= 8192;
}
