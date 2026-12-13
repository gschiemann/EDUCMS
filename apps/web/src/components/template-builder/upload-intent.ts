/**
 * Upload intent tokens — the newest explicit choice wins.
 *
 * Owner-reported bug (2026-12-13): start uploading a large background image on
 * a slow connection, choose the Sunset gradient (or a colour, Remove
 * background, Undo, or open another design) while it is still uploading — and
 * when the upload finished, the image replaced the newer choice.
 *
 * An upload-then-apply handler now takes a token when the upload STARTS and
 * applies its result only if no later choice has been made for the same
 * target since. The token is a counter in the builder store (`bgIntent`,
 * `zoneIntent`, `loadEpoch` — see useBuilderStore.ts): for the background,
 * choosing the same gradient again, or undoing back to the old background,
 * still counts as a later choice. Starting another upload for the same target
 * is a later choice too, so of two overlapping uploads only the newer one
 * applies.
 *
 * "The same target" is precise on purpose. For a zone it is the zone's
 * PICTURE (zone-media-keys.ts): an upload must not be thrown away because the
 * operator set the corner radius while it was running. And a photo dropped on
 * a carousel adds to the list — it is in competition with nothing.
 *
 * A result that lost is NOT deleted — it is already in the media library —
 * and the handler says so calmly (`builderPanel.bgUploadKeptInLibrary` /
 * `mediaUploadKeptInLibrary`).
 */
import { useBuilderStore } from './useBuilderStore';

export interface BackgroundUploadToken { templateId: string; rev: number }
/** `rev` is null for an upload that ADDS to a zone (a carousel photo): it competes with nothing. */
export interface ZoneUploadToken { templateId: string; loadEpoch: number; zoneId: string; widgetType: string; rev: number | null }

/** Call when a background upload starts. It supersedes any earlier pending one. */
export function beginBackgroundUpload(): BackgroundUploadToken {
  const st = useBuilderStore.getState();
  const rev = st.bgIntent + 1;
  useBuilderStore.setState({ bgIntent: rev });
  return { templateId: st.templateId, rev };
}

/** True when nothing has chosen a background for this design since the upload began. */
export function backgroundUploadStillWanted(token: BackgroundUploadToken): boolean {
  const st = useBuilderStore.getState();
  return st.templateId === token.templateId && st.bgIntent === token.rev;
}

/**
 * Call when an upload for a zone starts.
 *  - 'replace' (an image, a logo, a staff photo): the result replaces the
 *    zone's picture, so it loses to any later choice of picture for that zone
 *    — another pick, removing the picture, undo/redo that changes it, or a
 *    newer upload. Changing something else about the zone (fit, radius,
 *    rotation, position) is not a competing choice.
 *  - 'add' (a photo dropped on a carousel): the result is added to the list
 *    as it stands when the upload finishes. Two drops both land.
 * Either way the result is dropped if the zone is gone, became another kind
 * of widget, or the design was reloaded or replaced.
 */
export function beginZoneUpload(zoneId: string, mode: 'replace' | 'add' = 'replace'): ZoneUploadToken {
  const st = useBuilderStore.getState();
  const widgetType = st.zones.find((z) => z.id === zoneId)?.widgetType ?? '';
  if (mode === 'add') return { templateId: st.templateId, loadEpoch: st.loadEpoch, zoneId, widgetType, rev: null };
  const rev = (st.zoneIntent[zoneId] ?? 0) + 1;
  useBuilderStore.setState({ zoneIntent: { ...st.zoneIntent, [zoneId]: rev } });
  return { templateId: st.templateId, loadEpoch: st.loadEpoch, zoneId, widgetType, rev };
}

/** True when the upload's result should still be applied (see beginZoneUpload). */
export function zoneUploadStillWanted(token: ZoneUploadToken): boolean {
  const st = useBuilderStore.getState();
  return st.templateId === token.templateId
    && st.loadEpoch === token.loadEpoch
    && (token.rev === null || (st.zoneIntent[token.zoneId] ?? 0) === token.rev)
    && st.zones.some((z) => z.id === token.zoneId && z.widgetType === token.widgetType);
}
