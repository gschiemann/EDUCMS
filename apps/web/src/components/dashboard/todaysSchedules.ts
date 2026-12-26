/**
 * The dashboard's two questions about a schedule, answered by the player's own
 * check. 17:00 to 02:00 runs past midnight and belongs to the evening it began.
 */
import { isOnByDate } from '@cms/api-types';
import { isWindowOpen } from '@/app/player/scheduleWindow';

type Rule = {
  daysOfWeek?: string | null;
  timeStart?: string | null;
  timeEnd?: string | null;
  startTime?: Date | string | null;
  endTime?: Date | string | null;
};

/** On at this moment: its dates, its weekdays and its hours. */
export function isPlayingNow(rule: Rule, now: Date): boolean {
  return isOnByDate(rule, now.getTime()) && isWindowOpen(rule, now);
}

/** One of today's: today is one of its weekdays, or it is still on from last night. */
export function isTodays(rule: Rule, now: Date): boolean {
  return isPlayingNow(rule, now)
    || (isOnByDate(rule, now.getTime()) && isWindowOpen({ daysOfWeek: rule.daysOfWeek }, now));
}
