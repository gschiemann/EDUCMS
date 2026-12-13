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
 * `zoneIntent`, `loadEpoch` — see useBuilderStore.ts), not a comparison of
 * values: choosing the same gradient again, or undoing back to the old
 * background, still counts as a later choice. Starting another upload for the
 * same target is a later choice too, so of two overlapping uploads only the
 * newer one applies.
 *
 * A result that lost is NOT deleted — it is already in the media library —
 * and the handler says so calmly (`builderPanel.bgUploadKeptInLibrary` /
 * `mediaUploadKeptInLibrary`).
 */
import { useBuilderStore } from './useBuilderStore';

export interface BackgroundUploadToken { templateId: string; rev: number }
export interface ZoneUploadToken { templateId: string; loadEpoch: number; zoneId: string; rev: number }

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

/** Call when an upload that will replace a zone's media starts. */
export function beginZoneUpload(zoneId: string): ZoneUploadToken {
  const st = useBuilderStore.getState();
  const rev = (st.zoneIntent[zoneId] ?? 0) + 1;
  useBuilderStore.setState({ zoneIntent: { ...st.zoneIntent, [zoneId]: rev } });
  return { templateId: st.templateId, loadEpoch: st.loadEpoch, zoneId, rev };
}

/** True when the zone is still there and nothing has changed it since the upload began. */
export function zoneUploadStillWanted(token: ZoneUploadToken): boolean {
  const st = useBuilderStore.getState();
  return st.templateId === token.templateId
    && st.loadEpoch === token.loadEpoch
    && (st.zoneIntent[token.zoneId] ?? 0) === token.rev
    && st.zones.some((z) => z.id === token.zoneId);
}
