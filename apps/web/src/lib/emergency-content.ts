/**
 * Has this school set up its own alert content? — ONE answer for the chrome.
 *
 * The Sidebar (desktop) and the TopToolbar (phone) show the red trigger once
 * the school has its own content for an alert type, and a "Set up alerts"
 * link before that (a setup nudge, not a safety mechanism: the manifest's
 * fallback board shows every type's standard wording, and /panic is never
 * gated on this).
 *
 * THE GAP THIS CLOSES (2026-12-02). Both surfaces looked at three of the six
 * types (Lockdown, Weather, Evacuate), landscape only. A school that set up
 * only Hold, Secure or Medical — or only a portrait board — was told to set up
 * alerts it already had, and the trigger stayed hidden behind the link.
 *
 * Every type and its portrait twin counts. The field names are the Tenant
 * columns GET /tenants returns (apps/api/src/tenants/tenants.controller.ts,
 * `getTenantInfo`); the readiness service lists the same pairs
 * (emergency-readiness.service.ts). A field the API does not send yet reads
 * as "not set" — the answer can only be the old one or wider, never narrower.
 *
 * PURE — no React, no store, no network.
 */
export const ALERT_CONTENT_FIELDS = [
  'panicHoldPlaylistId',
  'panicHoldPortraitPlaylistId',
  'panicSecurePlaylistId',
  'panicSecurePortraitPlaylistId',
  'panicLockdownPlaylistId',
  'panicLockdownPortraitPlaylistId',
  'panicEvacuatePlaylistId',
  'panicEvacuatePortraitPlaylistId',
  'panicWeatherPlaylistId',
  'panicWeatherPortraitPlaylistId',
  'panicMedicalPlaylistId',
  'panicMedicalPortraitPlaylistId',
] as const;

export type AlertContentField = (typeof ALERT_CONTENT_FIELDS)[number];

/** True when any alert type, landscape or portrait, has a playlist set. */
export function hasAlertContent(tenant: unknown): boolean {
  if (!tenant || typeof tenant !== 'object') return false;
  const row = tenant as Partial<Record<AlertContentField, unknown>>;
  return ALERT_CONTENT_FIELDS.some((field) => typeof row[field] === 'string' && row[field] !== '');
}

/**
 * The chrome's choice: the red trigger, or the "Set up alerts" link?
 *
 * The link is a nudge for someone who can act on it. Delegated staff (alert
 * authority without an administrator role) cannot open Emergency settings, so
 * for them the link was a dead end in place of a trigger the server would
 * honour — and every type already shows its standard wording without content
 * of its own. They get the trigger.
 */
export function showsAlertTrigger(tenant: unknown, canSetUpAlerts: boolean): boolean {
  return !canSetUpAlerts || hasAlertContent(tenant);
}
