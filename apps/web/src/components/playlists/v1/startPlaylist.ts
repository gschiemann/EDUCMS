"use client";

/**
 * Switching a playlist on: all of it ("Start" on its card, "Play everywhere" in
 * the workspace) or on one screen (the power button on that screen's row). It
 * switches on rules the playlist already owns, so it asks the same "one screen,
 * two playlists" question as the other doors, screen by screen, and stands the
 * other playlist down on those screens only.
 */
import { toast } from 'sonner';
import { askScreenConflicts } from './conflictPrompt';
import {
  describeScreenConflicts, FALLBACK_TIER_PRIORITY, findScreenConflicts, isFallbackTierRule, strongestOutcome,
  type ConflictTranslator, type OpsScheduleRef, type ScreenConflict,
} from './playlistOps';
import type { ReplacementLists } from './confirmReplacement';

export interface StandDownOps {
  setScreenActive: (args: { playlistId: string; screenId: string; active: boolean }) => Promise<unknown>;
  /** `isActive: false` SAYS "off": a rule somebody already switched off stays off. */
  updateSchedule: (args: { id: string; priority?: number; isActive?: boolean }) => Promise<unknown>;
  /** Not used any more (it flips, so it could switch a rival back ON); the pages still pass it. */
  toggleSchedule?: (id: string) => Promise<unknown>;
}

/** What both doors answer (PUT /playlists/:id/active and …/screens/:id/active). */
interface StartAnswer {
  heldForPlaybackCopy?: number | boolean;
  /** An Editor's schedules nobody has approved: left off, by id. */
  waitingForReview?: string[];
  /** Play everywhere: the rules switched on and playing now, by id. Not sent by an older server. */
  started?: string[];
}

interface SwitchOn {
  lists: ReplacementLists;
  playlistId: string;
  playlistName: string;
  t: ConflictTranslator;
  cancelLabel: string;
  start: () => Promise<unknown>;
  ops: StandDownOps;
  /** The playlist started, but another one could not be switched off somewhere. */
  onStandDownError: (otherName: string, err: unknown) => Promise<unknown>;
}

/** False = the operator cancelled: nothing was written. */
export async function startPlaylist(opts: SwitchOn): Promise<boolean> {
  const now = Date.now();
  // What this press switches on: the parked rules. Not one still waiting for
  // its playback copy (the server refuses those), not the fallback tier.
  const parked = opts.lists.schedules.filter(
    (s) => s.playlistId === opts.playlistId && !s.isActive && !s.pendingMedia
      && !isFallbackTierRule(s) && !(s.endTime && new Date(s.endTime).getTime() <= now),
  );
  const rulesByScreen = new Map<string, OpsScheduleRef[]>();
  for (const rule of parked) {
    for (const id of screensOf(rule, opts.lists)) rulesByScreen.set(id, [...(rulesByScreen.get(id) ?? []), rule]);
  }
  return switchOn(opts, rulesByScreen);
}

/**
 * One screen. The server gives it rules of its own, also for what it had
 * through its group, so the group's other screens keep what they show.
 */
export async function startPlaylistOnScreen(opts: SwitchOn & { screenId: string }): Promise<boolean> {
  const { screenId } = opts;
  const own = opts.lists.schedules
    .filter((s) => s.playlistId === opts.playlistId && screensOf(s, opts.lists).includes(screenId))
    .map((s) => ({ ...s, screenId, screenGroupId: null }));
  return switchOn(opts, new Map([[screenId, own]]));
}

/** The screens a rule plays on. */
function screensOf(rule: OpsScheduleRef, { screens, groups }: ReplacementLists): string[] {
  if (rule.screenId) return [rule.screenId];
  if (!rule.screenGroupId) return [];
  const members = groups.find((g) => g.id === rule.screenGroupId)?.screens
    ?? screens.filter((s) => s.screenGroupId === rule.screenGroupId);
  return members.map((s) => s.id);
}

/** `rulesByScreen`: what goes on, by the screen it reaches. Dates count: a start that has passed means now. */
async function switchOn(opts: SwitchOn, rulesByScreen: Map<string, OpsScheduleRef[]>): Promise<boolean> {
  const { playlists, schedules, screens, groups } = opts.lists;
  const nowMs = Date.now();

  // Per screen, so each screen is judged by the times this playlist has THERE.
  const perScreen: Array<{ screenId: string; mine: OpsScheduleRef[]; conflicts: ScreenConflict[] }> = [];
  const merged = new Map<string, ScreenConflict>();
  for (const [screenId, mine] of rulesByScreen) {
    const conflicts = findScreenConflicts({
      targetScreenIds: [screenId],
      windows: mine,
      excludePlaylistId: opts.playlistId,
      playlists, schedules, screens, groups, nowMs,
    });
    if (conflicts.length === 0) continue;
    perScreen.push({ screenId, mine, conflicts });
    for (const c of conflicts) merged.set(c.playlistId, mergeConflict(merged.get(c.playlistId), c));
  }

  const answer = await askScreenConflicts(
    describeScreenConflicts([...merged.values()], opts.playlistName, 'switch-on', { t: opts.t }),
    { cancelLabel: opts.cancelLabel },
  );
  if (!answer.proceed) return false;

  // Start first: a refused start must not leave a screen with nothing on it.
  const result = await opts.start() as StartAnswer | null | undefined;
  const leftOff = new Set(result?.waitingForReview);
  if (leftOff.size > 0) toast(opts.t('leftForReview', { count: leftOff.size }));
  // Rules held for a playback copy publish later, and that publish stands the
  // other playlist down itself; until then the screen keeps what it shows.
  // The server names the rules that play NOW: only where one of those plays is
  // the other playlist stood down, so a held rule on one screen no longer
  // leaves the others unhandled, and a rule that was gone or moved since the
  // page was read stands nothing down. An older server names none: as before.
  const started = Array.isArray(result?.started) ? new Set(result.started) : null;
  if (!started && result?.heldForPlaybackCopy) return true;

  const done = new Set<string>();
  for (const { screenId, mine, conflicts } of perScreen) {
    // Where only a schedule waiting for review would play, nothing changed.
    const on = mine.filter((rule) => (started ? started.has(rule.id) : !leftOff.has(rule.id)));
    if (on.length === 0) continue;
    for (const c of conflicts) {
      try {
        await standDown(c.playlistId, screenId, on);
      } catch (err) {
        await opts.onStandDownError(c.playlistName, err);
      }
    }
  }
  return true;

  /** What the answer means for ANOTHER playlist's rules on one screen, now that ours is on there. */
  async function standDown(otherId: string, screenId: string, mine: OpsScheduleRef[]) {
    const ourGroupRules = mine.filter((m) => !m.screenId);
    const theirs = schedules
      .filter((s) => s.isActive && s.playlistId === otherId && screensOf(s, opts.lists).includes(screenId))
      .map((rule) => {
        // Their rule for the same group is changed once, as a whole, and only
        // because of ours for that group. A rule of ours for this one screen
        // goes before any older group rule, so that one can stay: its other
        // screens keep what they show.
        const wholeGroup = !rule.screenId && ourGroupRules.length > 0;
        const outcome = strongestOutcome(rule, wholeGroup ? ourGroupRules : mine, {
          nowMs, replaceEverything: answer.replaceAlwaysOn,
        });
        return { rule, wholeGroup, outcome };
      });
    if (theirs.length === 0) return;
    // Nothing of it stays here: the screen's own switch, which takes one screen
    // out of a group rule. It switches off ALL its rules on this screen, so not
    // when one of them keeps its time (a dinner menu, a special booked ahead,
    // the fallback).
    if (theirs.every((x) => x.outcome === 'replaced' && !x.wholeGroup)) {
      await opts.ops.setScreenActive({ playlistId: otherId, screenId, active: false });
      return;
    }
    for (const { rule, wholeGroup, outcome } of theirs) {
      if (outcome !== 'base' && outcome !== 'replaced') continue;
      if ((!rule.screenId && !wholeGroup) || done.has(rule.id)) continue;
      done.add(rule.id);
      if (outcome === 'base') await opts.ops.updateSchedule({ id: rule.id, priority: FALLBACK_TIER_PRIORITY });
      else await opts.ops.updateSchedule({ id: rule.id, isActive: false });
    }
  }
}

/** One other playlist on several screens is one line in the question. */
function mergeConflict(a: ScreenConflict | undefined, b: ScreenConflict): ScreenConflict {
  if (!a) return b;
  const union = (x: string[] = [], y: string[] = []) => [...new Set([...x, ...y])];
  // Only what is switched off somewhere can be "booked, not playing".
  const replacing = [a, b].filter((c) => c.replacedScreenNames?.length);
  return {
    ...a,
    scheduleIds: union(a.scheduleIds, b.scheduleIds),
    screenNames: union(a.screenNames, b.screenNames),
    fallbackScheduleIds: union(a.fallbackScheduleIds, b.fallbackScheduleIds),
    fallbackScreenNames: union(a.fallbackScreenNames, b.fallbackScreenNames),
    demoteScheduleIds: union(a.demoteScheduleIds, b.demoteScheduleIds),
    replacedScreenNames: union(a.replacedScreenNames, b.replacedScreenNames),
    replacedIsBooked: replacing.length > 0 && replacing.every((c) => c.replacedIsBooked),
  };
}
