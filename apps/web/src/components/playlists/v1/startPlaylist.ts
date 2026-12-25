"use client";

/**
 * Starting a whole playlist ("Start" on its card, "Play everywhere" in the
 * workspace). It switches on every parked rule the playlist owns, so it asks
 * the same "one screen, two playlists" question as the other doors, and stands
 * the other playlist down per screen, the way a screen's power button does.
 */
import { askScreenConflicts } from './conflictPrompt';
import {
  describeScreenConflicts, FALLBACK_TIER_PRIORITY, findScreenConflicts, isFallbackTierRule, isTimeLimited,
  type ConflictTranslator, type OpsScheduleRef, type ScreenConflict,
} from './playlistOps';
import type { ReplacementLists } from './confirmReplacement';

export interface StandDownOps {
  setScreenActive: (args: { playlistId: string; screenId: string; active: boolean }) => Promise<unknown>;
  updateSchedule: (args: { id: string; priority: number }) => Promise<unknown>;
  toggleSchedule: (id: string) => Promise<unknown>;
}

/** False = the operator cancelled: nothing was written. */
export async function startPlaylist(opts: {
  lists: ReplacementLists;
  playlistId: string;
  playlistName: string;
  t: ConflictTranslator;
  cancelLabel: string;
  start: () => Promise<unknown>;
  ops: StandDownOps;
  /** The playlist started, but another one could not be switched off somewhere. */
  onStandDownError: (otherName: string, err: unknown) => Promise<unknown>;
}): Promise<boolean> {
  const { playlists, schedules, screens, groups } = opts.lists;
  const now = Date.now();
  // What this press switches on: the parked rules. Not one still waiting for
  // its playback copy (the server refuses those), not the fallback tier.
  const parked = schedules.filter(
    (s) => s.playlistId === opts.playlistId && !s.isActive && !(s as { pendingMedia?: boolean }).pendingMedia
      && !isFallbackTierRule(s) && !(s.endTime && new Date(s.endTime).getTime() <= now),
  );
  const rulesByScreen = new Map<string, OpsScheduleRef[]>();
  for (const rule of parked) {
    const ids = rule.screenId
      ? [rule.screenId]
      : (groups.find((g) => g.id === rule.screenGroupId)?.screens
          ?? screens.filter((s) => s.screenGroupId === rule.screenGroupId)).map((s) => s.id);
    for (const id of ids) rulesByScreen.set(id, [...(rulesByScreen.get(id) ?? []), rule]);
  }

  // Per screen, so each screen is judged by the hours this playlist has THERE.
  const perScreen: Array<{ screenId: string; mine: OpsScheduleRef[]; conflicts: ScreenConflict[] }> = [];
  const merged = new Map<string, ScreenConflict>();
  const union = (a: string[] = [], b: string[] = []) => [...new Set([...a, ...b])];
  for (const [screenId, mine] of rulesByScreen) {
    const conflicts = findScreenConflicts({
      targetScreenIds: [screenId],
      windows: mine,
      limited: mine.every((r) => isTimeLimited(r)),
      excludePlaylistId: opts.playlistId,
      playlists, schedules, screens, groups,
    });
    if (conflicts.length === 0) continue;
    perScreen.push({ screenId, mine, conflicts });
    for (const c of conflicts) {
      const m = merged.get(c.playlistId);
      merged.set(c.playlistId, m ? {
        ...m,
        scheduleIds: union(m.scheduleIds, c.scheduleIds),
        screenNames: union(m.screenNames, c.screenNames),
        fallbackScheduleIds: union(m.fallbackScheduleIds, c.fallbackScheduleIds),
        fallbackScreenNames: union(m.fallbackScreenNames, c.fallbackScreenNames),
      } : c);
    }
  }

  const answer = await askScreenConflicts(
    describeScreenConflicts([...merged.values()], opts.playlistName, 'switch-on', { t: opts.t }),
    { cancelLabel: opts.cancelLabel },
  );
  if (!answer.proceed) return false;

  // Start first: a refused start must not leave a screen with nothing on it.
  const result = await opts.start();
  // Rules held for a playback copy publish later, and that publish stands the
  // other playlist down itself; until then the screen keeps what it shows.
  if ((result as { heldForPlaybackCopy?: number } | null | undefined)?.heldForPlaybackCopy) return true;

  const done = new Set<string>();
  for (const { screenId, mine, conflicts } of perScreen) {
    for (const c of conflicts) {
      const kept = answer.replaceAlwaysOn ? [] : (c.fallbackScheduleIds ?? []);
      try {
        if (kept.length === 0) {
          await opts.ops.setScreenActive({ playlistId: c.playlistId, screenId, active: false });
          continue;
        }
        // "Keep both": the always-on rule drops to the fallback tier. A group
        // rule is changed only when this playlist plays on the same group
        // (a screen rule of ours already outranks it).
        for (const id of c.scheduleIds) {
          const rule = schedules.find((s) => s.id === id);
          if (!rule || done.has(id)) continue;
          const sameGroup = !!rule.screenGroupId && !rule.screenId
            && mine.some((m) => m.screenGroupId === rule.screenGroupId);
          if (rule.screenId !== screenId && !sameGroup) continue;
          done.add(id);
          if (kept.includes(id)) await opts.ops.updateSchedule({ id, priority: FALLBACK_TIER_PRIORITY });
          else await opts.ops.toggleSchedule(id);
        }
      } catch (err) {
        await opts.onStandDownError(c.playlistName, err);
      }
    }
  }
  return true;
}
