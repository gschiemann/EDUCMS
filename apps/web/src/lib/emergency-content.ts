/**
 * Has this school set up its own alert content? — ONE answer for the chrome.
 *
 * The Sidebar (desktop) and the TopToolbar (phone) show the red trigger
 * wherever alerts are on, and a "Set up alerts" link until the school has
 * content of its own (a setup nudge, not a safety mechanism: the manifest's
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
 * Does the chrome show the red trigger to someone with alert authority?
 *
 * Yes, unless the server said alerts are switched OFF here and nothing is set
 * up. Every type shows its standard wording without content of its own, so a
 * new school's alert is delivered from day one (2026-12-25). Before that the
 * trigger waited for a content playlist, and the only thing that created one
 * on a new school was opening Emergency settings: its administrator had no
 * button until that visit. A tenant answer that is missing or failed shows
 * the trigger too: not knowing must not take it away.
 *
 * Delegated staff cannot switch alerts on, and the server honours their alert
 * either way, so they always get the trigger.
 */
export function showsAlertTrigger(tenant: unknown, canSetUpAlerts: boolean): boolean {
  if (!canSetUpAlerts || hasAlertContent(tenant)) return true;
  return (tenant as { emergencyEnabledEffective?: unknown } | null | undefined)?.emergencyEnabledEffective !== false;
}

/**
 * The "Set up alerts" link: a nudge for someone who can act on it, while the
 * school has no content of its own. The menu shows it under the trigger; the
 * phone header, which has one control in that slot, shows it only where the
 * trigger does not show (alerts are off).
 */
export function showsAlertSetup(tenant: unknown, canSetUpAlerts: boolean): boolean {
  return canSetUpAlerts && !!tenant && !hasAlertContent(tenant);
}
