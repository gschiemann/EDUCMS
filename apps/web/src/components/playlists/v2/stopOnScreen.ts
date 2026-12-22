/**
 * "Stop playing on <screen>" from a Playlists card — what the confirmation
 * needs to know before it asks.
 *
 * The action itself is the Screens tab's trash button (DELETE
 * /playlists/:id/screens/:screenId — a group rule is split so only that screen
 * changes). This module only answers three questions from data the Playlists
 * page already holds, with no new request:
 *
 *   • preparing    — the screen's own rule is held for a 1080p copy; stopping
 *                    cancels that copy too, and the dialog says so.
 *   • groupLocked  — the screen is reached only through a group rule that is
 *                    preparing; the server refuses any per-screen change
 *                    until it finishes, so the action waits.
 *   • outrankedBy  — another playlist's schedule wins on this screen right now
 *                    (a group schedule, or a higher-priority rule). Stopping
 *                    this playlist there does not change what is on the glass,
 *                    and the dialog names the schedule that does.
 *
 * Precedence is `deriveExpectedContent` (screens/v3/screenOps.ts), the
 * dashboard's one mirror of the manifest's order — never a second copy.
 */

import { derivePlaybackCopyStates, type OpsGroupRef, type OpsScheduleRef, type OpsScreenRef } from '../v1/playlistOps';
import { deriveExpectedContent, type OpsPlaylist, type OpsSchedule, type OpsScreen } from '../../screens/v3/screenOps';

export interface StopOnScreenPlan {
  preparing: boolean;
  groupLocked: boolean;
  /** The group whose preparing rule holds the screen, for the label. */
  groupName: string | null;
  outrankedBy: {
    playlistId: string;
    playlistName: string;
    /** True when the winning schedule reaches this screen through its group. */
    viaGroup: boolean;
  } | null;
}

export function planStopOnScreen(input: {
  playlistId: string;
  screenId: string;
  schedules: OpsScheduleRef[];
  screens: OpsScreenRef[];
  groups: OpsGroupRef[];
  playlists: Array<{ id: string; name?: string | null }>;
  now: number;
}): StopOnScreenPlan {
  const { playlistId, screenId, schedules, screens, groups, playlists, now } = input;
  const mine = schedules.filter((s) => s.playlistId === playlistId);
  const copy = derivePlaybackCopyStates(mine, groups, screens).get(screenId) ?? null;

  let outrankedBy: StopOnScreenPlan['outrankedBy'] = null;
  const screen = screens.find((s) => s.id === screenId);
  if (screen) {
    const playlistById = new Map(playlists.map((p) => [p.id, p as unknown as OpsPlaylist]));
    const expected = deriveExpectedContent(
      screen as unknown as OpsScreen,
      schedules as unknown as OpsSchedule[],
      playlistById,
      now,
    );
    // Only a schedule whose window is open right now, for another playlist,
    // counts — a closed window or a pushed game is not "a schedule outranks it".
    if (expected.playlistId && expected.playlistId !== playlistId && !expected.windowClosed && !expected.game) {
      outrankedBy = {
        playlistId: expected.playlistId,
        playlistName: expected.name || playlists.find((p) => p.id === expected.playlistId)?.name || '',
        viaGroup: !!expected.viaGroup,
      };
    }
  }

  return {
    preparing: copy?.state === 'preparing',
    groupLocked: copy?.state === 'group-preparing',
    groupName: copy?.groupName ?? null,
    outrankedBy,
  };
}
