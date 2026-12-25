/**
 * What a screen carries from one organisation to the next, and what it must
 * not (2026-12-02).
 *
 * A `Screen` row outlives its owner: a device that is unpaired keeps its row
 * (the fingerprint is stable), and the next organisation to enter its pairing
 * code claims that same row. Everything on the row that names the previous
 * owner's content has to go at that moment, in the claim's own transaction:
 *
 *   - the per-screen emergency and drill playlists / single files (48 columns),
 *   - any per-screen alert row (`ScreenEmergencyOverride`),
 *   - the name, and where the previous owner said the screen was,
 *   - which of the previous owner's games the screen was showing,
 *   - the device inventory report filed under the previous owner (the
 *     player sends a fresh one as soon as the claim lets it in).
 *
 * After the reset the screen has no content of its own, so an alert on it
 * resolves to the claiming organisation's own alert content - the same answer
 * a brand-new screen gets.
 *
 * `emergencyContentReadableBy` is the read-side check the manifest applies to
 * a per-screen alert row and to the playlist it is about to serve. It is the
 * backstop for a row that was written before this reset existed.
 *
 * PURE except for the one ancestor read, which the caller injects.
 */

const TYPES = ['Lockdown', 'Evacuate', 'Weather', 'Hold', 'Secure', 'Medical'] as const;
const KINDS = ['PlaylistId', 'AssetUrl', 'PortraitPlaylistId', 'PortraitAssetUrl'] as const;

/** Every per-screen alert content column: live and drill, both orientations. */
export const SCREEN_ALERT_CONTENT_FIELDS: readonly string[] = (['emergency', 'drill'] as const).flatMap(
  (prefix) => TYPES.flatMap((type) => KINDS.map((kind) => `${prefix}${type}${kind}`)),
);

/** Where the previous owner said the screen was. Device-reported facts are not here. */
export const SCREEN_PLACEMENT_FIELDS: readonly string[] = [
  'location',
  'address',
  'latitude',
  'longitude',
  'timezone',
  'photoUrl',
  'floorPlanId',
  'floorX',
  'floorY',
  'posLocationId',
];

/**
 * The game the previous owner last pushed to the screen. It names a game of
 * that organisation, so it is not carried into the next one.
 */
export const SCREEN_GAME_BOARD_FIELDS: readonly string[] = ['activeBoardGameId', 'activeBoardSurface'];

/**
 * True when the row is being claimed by an organisation other than the one it
 * last belonged to. A row whose owner was cleared by an unpair counts: the
 * previous owner is no longer known, so nothing of theirs may be kept.
 */
export function screenOwnerChanged(previousTenantId: string | null | undefined, claimingTenantId: string): boolean {
  return (previousTenantId ?? null) !== claimingTenantId;
}

/**
 * The name a claimed row gets when the claiming admin typed none. A name the
 * device was registered with (`Screen-<code>`) says nothing about a previous
 * owner and is kept, so a brand-new screen pairs exactly as before. Any other
 * name was typed by a previous owner: it is replaced by one derived from the
 * row's id.
 */
export function claimedScreenName(screen: { id: string; name?: string | null }): string {
  const current = String(screen.name ?? '');
  if (/^Screen-[A-Z0-9]{4,12}$/.test(current)) return current;
  const tail = String(screen.id).replace(/[^a-zA-Z0-9]/g, '').slice(-6).toUpperCase();
  return tail ? `Screen-${tail}` : 'Screen';
}

/** The `data` that returns a claimed row to a new screen's state. */
export function screenOwnershipResetData(): Record<string, null> {
  const data: Record<string, null> = {};
  for (const f of SCREEN_ALERT_CONTENT_FIELDS) data[f] = null;
  for (const f of SCREEN_PLACEMENT_FIELDS) data[f] = null;
  for (const f of SCREEN_GAME_BOARD_FIELDS) data[f] = null;
  return data;
}

/** What the reset removed, for the audit row: counts only, never the values. */
export function screenOwnershipResetSummary(row: Record<string, unknown>): {
  alertContentFieldsCleared: number;
  placementFieldsCleared: number;
  gameBoardFieldsCleared: number;
} {
  const isSet = (f: string) => row[f] !== null && row[f] !== undefined && row[f] !== '';
  return {
    alertContentFieldsCleared: SCREEN_ALERT_CONTENT_FIELDS.filter(isSet).length,
    placementFieldsCleared: SCREEN_PLACEMENT_FIELDS.filter(isSet).length,
    gameBoardFieldsCleared: SCREEN_GAME_BOARD_FIELDS.filter(isSet).length,
  };
}

/**
 * May a screen of `screenTenantId` show alert content owned by
 * `ownerTenantId`? Yes for its own organisation and for any organisation
 * above it (a district's alert and a district's board reach its schools).
 *
 * FAILURE DIRECTION: an unknown owner or an ancestor read that fails answers
 * YES. The caller is deciding whether to keep an alert on the glass; when the
 * check cannot run, the alert stays.
 */
export async function emergencyContentReadableBy(
  screenTenantId: string | null | undefined,
  ownerTenantId: string | null | undefined,
  ancestorIds: (tenantId: string) => Promise<ReadonlySet<string>>,
): Promise<boolean> {
  if (!screenTenantId || !ownerTenantId) return true;
  if (screenTenantId === ownerTenantId) return true;
  try {
    return (await ancestorIds(screenTenantId)).has(ownerTenantId);
  } catch {
    return true;
  }
}
