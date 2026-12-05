/**
 * The alert trigger and the all-clear, sent from the browser straight to the
 * API (2026-12-05).
 *
 * RULE: both are plain, bounded `fetch` calls to `${API_URL}/emergency/...`
 * with the operator's own bearer token, the same transport /panic and the
 * dashboard already use for `/emergency/active` and `/emergency/targets`
 * (emergency-api.ts). They are NOT Next.js Server Actions and must never
 * become one again: a Server Action is addressed by an id that belongs to
 * one build of the web app, so a page opened before a web deploy can hold an
 * id the current deployment does not know, and its send fails. A plain URL
 * on the API is the same for every build. `emergency-send.stable-url.test.ts`
 * pins this: no trigger surface may reach a `"use server"` module.
 *
 * Authorization is exactly what the server-side call carried: the
 * `Authorization: Bearer <token>` header the caller passes, and nothing
 * else — `credentials: 'omit'`, so no cookie rides along. The API decides,
 * as before; no guard, CORS rule or exemption changed for this.
 *
 * Every result string, code and field is unchanged, so every surface routes
 * on them exactly as it did (the status first in the error string; a
 * connectivity failure contains "network"/"fetch").
 */
import { API_URL } from '@/lib/api-url';
import { fetchWithTimeout } from '@/lib/fetch-timeout';
// 2026-10-05 — alert targeting. The request bodies are built by pure helpers
// so "All screens" (no `target`) is provably the exact body sent before
// targeting existed (lib/__tests__/emergency-target.test.ts).
import { emergencyAllClearBody, emergencyTriggerBody } from '@/lib/emergency-target';

/**
 * The request options both sends share: JSON, the caller's bearer (when it
 * has one), no cookies and no HTTP cache.
 */
function emergencyPostInit(token: string | undefined, body: unknown): RequestInit {
  return {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
    credentials: 'omit',
    cache: 'no-store',
  };
}

/**
 * A fresh `clear_<uuid>` for an all-clear that names no alert.
 * `crypto.randomUUID` exists only in secure contexts (and newer browsers), so
 * fall back to a v4 id from `getRandomValues`, which every supported browser has.
 */
function freshClearId(): string {
  const c: Crypto | undefined = typeof crypto !== 'undefined' ? crypto : undefined;
  if (c && typeof c.randomUUID === 'function') return `clear_${c.randomUUID()}`;
  const b = new Uint8Array(16);
  if (c && typeof c.getRandomValues === 'function') c.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `clear_${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

// LIFE-SAFETY (2026-06-16): a hung API used to leave the operator stuck on
// "Sending alert to all screens…" forever. Bound every emergency POST so a
// stalled connection fails loudly instead. 12s is long enough to tolerate a
// slow-but-working cellular uplink (aborting too early would falsely report a
// trigger that actually landed) and short enough that it can't hang the
// life-safety moment indefinitely.
const EMERGENCY_FETCH_TIMEOUT_MS = 12000;

// EMG-01 review round 3 — the response BODY, bounded. `fetchWithTimeout`
// bounds the request until the headers arrive and then clears its timer, so
// an unbounded `res.json()` on a body that stalls would hold the operator's
// trigger or all-clear pending — and a caller-side timeout would then read
// as "NOT sent" for a request the server had already accepted. The status
// line is the verdict; the body only adds detail. A body that has not arrived
// within this budget reads as "no JSON body", which every caller below
// already handles (success stays success, a refusal stays a refusal).
const EMERGENCY_BODY_READ_TIMEOUT_MS = 3000;

/**
 * The JSON object `res` carries, or `null` when the body is not a JSON object
 * or does not arrive within the budget. Never throws.
 */
async function readJsonWithin(
  res: Response,
  ms: number = EMERGENCY_BODY_READ_TIMEOUT_MS,
): Promise<Record<string, unknown> | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  try {
    const value: unknown = await Promise.race([
      Promise.resolve()
        .then(() => res.json() as Promise<unknown>)
        .catch(() => null),
      late,
    ]);
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } finally {
    clearTimeout(timer);
  }
}

interface EmergencyPayload {
  schoolId: string;
  type: string;
  playlistId?: string;
  triggeredBy: string;
  token?: string;
  /**
   * One group or one screen. Absent (the default) = All screens: the request
   * is the tenant-scope body this action has always sent, unchanged.
   */
  target?: { scopeType: 'group' | 'device'; scopeId: string };
  /**
   * A DRILL (2026-10-10). Absent/false = a live alert: the request is the
   * body this action has always sent, unchanged.
   */
  isDrill?: boolean;
}

/** What `broadcastEmergency` resolves with. It never throws. */
export interface BroadcastEmergencyResult {
  success: boolean;
  error?: string;
  /** The server's error code when it sent one (e.g. a drill refused over a live alert). */
  code?: string;
  overrideId?: string;
  /** Group / one-screen alerts: how many screens the server took over. */
  affectedScreenCount?: number;
}

export async function broadcastEmergency(payload: EmergencyPayload): Promise<BroadcastEmergencyResult> {
  let res: Response;
  try {
    res = await fetchWithTimeout(
      `${API_URL}/emergency/trigger`,
      emergencyPostInit(payload.token, emergencyTriggerBody(payload)),
      EMERGENCY_FETCH_TIMEOUT_MS,
    );
  } catch (err) {
    // Hung or unreachable API. No DB state is mutated until the API returns,
    // so an abort here cannot leave an orphan trigger. Return a connectivity-
    // flavored error (contains "network"/"fetch") so the /panic page routes to
    // the "NOT broadcast — NOTIFY SECURITY MANUALLY" branch and the desktop
    // modal surfaces its loud red "alert was NOT sent" banner.
    const msg = err instanceof Error ? err.message : String(err);
    return { success: false, error: `Network error reaching the server (fetch): ${msg}` };
  }

  if (!res.ok) {
    // The status stays first in the string (the surfaces route on "401"/"403"
    // and "network"); the server's plain-language reason, when it sent one,
    // follows — a drill refused over a live alert (409) must say WHY.
    let serverMessage = '';
    let code: string | undefined;
    // Bounded (review round 3): a stalled body never holds the operator.
    const body = await readJsonWithin(res);
    if (body && typeof body.message === 'string') serverMessage = body.message;
    if (body && typeof body.code === 'string') code = body.code;
    return {
      success: false,
      error: `Emergency broadcast failed: ${res.status}${serverMessage ? ` — ${serverMessage}` : ''}`,
      ...(code ? { code } : {}),
    };
  }

  // Read overrideId out of the API response so the caller can pair this
  // trigger with its eventual all-clear in the audit log. Falls back to
  // success-only payload if the API ever omits it.
  let overrideId: string | undefined;
  // Group / one-screen alerts: how many screens the server says it took over.
  let affectedScreenCount: number | undefined;
  // Bounded (review round 3): the 2xx is the verdict. A body that is not
  // JSON, or that stalls past the budget, leaves overrideId undefined — the
  // all-clear then names no id and clears exactly as before alert identity.
  const data = await readJsonWithin(res);
  if (data && typeof data.overrideId === 'string') overrideId = data.overrideId;
  if (data && typeof data.affectedScreenCount === 'number') affectedScreenCount = data.affectedScreenCount;

  // React Query on the client handles the dashboard refresh.
  return { success: true, overrideId, ...(affectedScreenCount !== undefined ? { affectedScreenCount } : {}) };
}

/** What `allClearEmergency` resolves with. It never throws. */
export interface AllClearEmergencyResult {
  success: boolean;
  /** Starts with "All clear failed: <status>" — the surfaces route on 401/403/network. */
  error?: string;
  /**
   * The server's error code when it sent one. `ALERT_CHANGED` (EMG-01,
   * 2026-11-21): the alert this all-clear named was replaced by a newer one,
   * and NOTHING was cleared — the newer alert is still on every screen.
   */
  code?: string;
  /** With `ALERT_CHANGED`: the incident type of the alert that is active now ("LOCKDOWN"). */
  currentAlertType?: string | null;
  /**
   * With `ALERT_CHANGED` (review round 2): the alert that is active now, as
   * the server described it — its id, the tenant it is on and whether it is
   * a drill. The surfaces use it to aim the operator's NEXT, freshly
   * confirmed all-clear at that alert, so a list that cannot be re-read does
   * not resend the replaced id forever.
   */
  currentAlert?: { alertId: string; scopeId: string | null; type: string | null; isDrill: boolean } | null;
  /**
   * On success (review round 2): the child locations a district all-clear
   * left alone because each holds its own, different alert. They are still
   * in alert on their screens. Review round 3: one entry per kept ALERT (the
   * server reports the topmost location holding each, the entry its alert
   * list shows), so its length is the number of alerts kept.
   */
  keptTenantIds?: string[];
  /**
   * With `keptTenantIds` (review round 3): true only when the caller's own
   * alert list (/panic, the overlay) shows those alerts. Absent or false =
   * it does not, and the operator is told who can end them instead.
   */
  keptListedForCaller?: boolean;
}

export async function allClearEmergency(payload: {
  schoolId: string;
  token?: string;
  overrideId?: string;
  /**
   * The alert's target (2026-10-05). Absent = the whole tenant, the body this
   * action has always sent. A group / one-screen alert MUST pass its own
   * scope + `overrideId` so the all-clear ends exactly that alert.
   */
  scopeType?: 'tenant' | 'group' | 'device';
  scopeId?: string;
  /** 2026-10-10 — "End Drill": the server may end drill state only, never a live alert. */
  isDrill?: boolean;
}): Promise<AllClearEmergencyResult> {
  // emergency-002 fix: previously this hardcoded the literal string
  // 'global_clear' as the URL path param, which meant every all-clear
  // landed in the AuditLog with the same overrideId, breaking forensic
  // chain-of-custody. Now: if the caller knows which override they're
  // clearing, pass that real id through; otherwise mint a fresh
  // `clear_<uuid>` so this clear event is still uniquely identifiable
  // in the audit log alongside any concurrent clears.
  const overrideIdForUrl =
    payload.overrideId && payload.overrideId.trim().length > 0
      ? payload.overrideId
      : freshClearId();

  let res: Response;
  try {
    res = await fetchWithTimeout(
      `${API_URL}/emergency/${encodeURIComponent(overrideIdForUrl)}/all-clear`,
      emergencyPostInit(payload.token, emergencyAllClearBody(payload)),
      EMERGENCY_FETCH_TIMEOUT_MS,
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { success: false, error: `Network error reaching the server (fetch): ${msg}` };
  }

  if (!res.ok) {
    // EMG-01 (2026-11-21) — a 409 `ALERT_CHANGED` means the alert this
    // all-clear named was replaced by a newer one and nothing was cleared.
    // Pass the code and the newer alert's type through so the overlay and
    // /panic can say so in the operator's language. The error string keeps
    // its "All clear failed: <status>" head exactly as before.
    let code: string | undefined;
    let currentAlertType: string | null | undefined;
    let currentAlert: AllClearEmergencyResult['currentAlert'];
    const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null);
    // Bounded (review round 3): a refusal whose body stalls is still a refusal.
    const body = await readJsonWithin(res);
    if (body && typeof body.code === 'string') code = body.code;
    // The API's method-scoped filter sends the newer alert both nested
    // (`currentAlert.type`) and flat (`currentAlertType`); read either.
    const nested =
      body && body.currentAlert && typeof body.currentAlert === 'object'
        ? (body.currentAlert as { alertId?: unknown; scopeId?: unknown; type?: unknown; isDrill?: unknown })
        : null;
    if (nested) currentAlertType = str(nested.type);
    if (!currentAlertType && body && str(body.currentAlertType)) {
      currentAlertType = str(body.currentAlertType);
    }
    // Review round 2 — the newer alert's own id, nested or flat. Only a 409
    // ALERT_CHANGED carries it; without an id there is nothing to aim at.
    const alertId = str(nested?.alertId) ?? str(body?.currentAlertId);
    if (code === 'ALERT_CHANGED' && alertId) {
      currentAlert = {
        alertId,
        scopeId: str(nested?.scopeId),
        type: currentAlertType ?? null,
        isDrill: nested ? nested.isDrill === true : body?.currentAlertIsDrill === true,
      };
    }
    return {
      success: false,
      error: `All clear failed: ${res.status}`,
      ...(code ? { code } : {}),
      ...(currentAlertType !== undefined ? { currentAlertType } : {}),
      ...(currentAlert ? { currentAlert } : {}),
    };
  }

  // Review round 2 — a district all-clear reports the child locations it
  // left alone (each holds its own, different alert), so the dashboard can
  // say so before its lock comes down. Any other body is plain success.
  //
  // Review round 3 — the 2xx is the verdict, so the body read is BOUNDED
  // (master never read this body; a stalled one must never leave the
  // operator's all-clear pending, nor turn a landed all-clear into "NOT
  // sent"). Past the budget it is plain success. The server reports one
  // entry per kept ALERT, and whether this caller's alert list shows them.
  const body = await readJsonWithin(res);
  const keptTenantIds: string[] =
    body && Array.isArray(body.keptTenantIds)
      ? Array.from(
          new Set<string>(
            body.keptTenantIds.filter((v: unknown): v is string => typeof v === 'string' && v.length > 0),
          ),
        )
      : [];
  if (keptTenantIds.length === 0) return { success: true };
  return { success: true, keptTenantIds, keptListedForCaller: body?.keptListedForCaller === true };
}
