"use client";

/**
 * The one question every door that sends a replacing rule asks first, from
 * lists that really arrived (`Known`, see replacingRules.ts):
 *
 *   unknown   — a list is loading or failed: nothing may be sent; the caller
 *               says so (and `retry` refetches what failed).
 *   cancelled — the operator said no: nothing may be sent.
 *   confirmed — send, carrying `confirmed` as `confirmedDisplacedScheduleIds`
 *               (and `replaceAlwaysOn` when they chose "Replace everything").
 *
 * `askAgain` words the server's 409 list the same way, for sendReplacingRules.
 */
import { askScreenConflicts } from './conflictPrompt';
import {
  describeScreenConflicts,
  findScreenConflicts,
  isTimeLimited,
  type ConflictTranslator,
  type OpsGroupRef,
  type OpsPlaylistRef,
  type OpsScheduleRef,
  type OpsScreenRef,
} from './playlistOps';
import {
  confirmedIdsFor,
  conflictsFromRefusal,
  predictDisplaced,
  type DisplacedRule,
  type Known,
  type RuleTarget,
} from './replacingRules';

export interface ReplacementLists {
  playlists: OpsPlaylistRef[];
  schedules: OpsScheduleRef[];
  screens: OpsScreenRef[];
  groups: OpsGroupRef[];
}

export type ReplacementAnswer =
  | { state: 'unknown'; retry?: () => void }
  | { state: 'cancelled' }
  | { state: 'confirmed'; confirmed: string[]; replaceAlwaysOn: boolean };

export async function confirmReplacement(opts: {
  lists: Known<ReplacementLists>;
  targets: RuleTarget[];
  window: {
    daysOfWeek?: string | null; timeStart?: string | null; timeEnd?: string | null;
    startTime?: string | null; endTime?: string | null;
  };
  excludePlaylistId: string;
  playlistName: string;
  t: ConflictTranslator;
  cancelLabel: string;
  allowReplaceEverything?: boolean;
}): Promise<ReplacementAnswer> {
  if (opts.lists.state === 'failed') return { state: 'unknown', retry: opts.lists.retry };
  if (opts.lists.state !== 'ready') return { state: 'unknown' };
  const { playlists, schedules, screens, groups } = opts.lists.data;
  const groupById = new Map(groups.map((g) => [g.id, g]));
  const targetScreenIds = new Set<string>();
  for (const t of opts.targets) {
    if (t.screenId) targetScreenIds.add(t.screenId);
    if (t.screenGroupId) {
      const members = groupById.get(t.screenGroupId)?.screens ?? screens.filter((s) => s.screenGroupId === t.screenGroupId);
      for (const m of members) if (m?.id) targetScreenIds.add(m.id);
    }
  }
  const window = {
    daysOfWeek: opts.window.daysOfWeek ?? null,
    timeStart: opts.window.timeStart ?? null,
    timeEnd: opts.window.timeEnd ?? null,
  };
  const conflicts = findScreenConflicts({
    windows: [window],
    limited: isTimeLimited({
      ...window,
      startTime: opts.window.startTime ?? new Date().toISOString(),
      endTime: opts.window.endTime ?? null,
    }),
    targetScreenIds,
    excludePlaylistId: opts.excludePlaylistId,
    playlists,
    schedules,
    screens,
    groups,
  });
  const answer = await askScreenConflicts(
    describeScreenConflicts(conflicts, opts.playlistName, 'add-screens', { t: opts.t }),
    { cancelLabel: opts.cancelLabel, allowReplaceEverything: opts.allowReplaceEverything },
  );
  if (!answer.proceed) return { state: 'cancelled' };
  return {
    state: 'confirmed',
    confirmed: confirmedIdsFor(conflicts, predictDisplaced({ targets: opts.targets, window, schedules, screens, groups })),
    replaceAlwaysOn: answer.replaceAlwaysOn,
  };
}

/** Put the server's list to the operator, in the same words. True = send again with it. */
export async function askAgain(
  displaced: DisplacedRule[],
  opts: { screens: OpsScreenRef[]; groups: OpsGroupRef[]; playlistName: string; t: ConflictTranslator; cancelLabel: string },
): Promise<boolean> {
  const answer = await askScreenConflicts(
    describeScreenConflicts(conflictsFromRefusal(displaced, opts.screens, opts.groups), opts.playlistName, 'add-screens', { t: opts.t }),
    { cancelLabel: opts.cancelLabel, allowReplaceEverything: false },
  );
  return answer.proceed;
}
