/**
 * The scheduling rule lives in `@cms/api-types` (packages/api-types/src/
 * schedule-rules.ts) since 2026-12-26: the dashboard asks its question with the
 * same functions this server decides with. This file is only the API's door to
 * it, so that the callers here did not all have to change.
 */
export {
  FALLBACK_PRIORITY,
  isAlwaysOn,
  isFallbackRule,
  isOnByDate,
  isTimeLimited,
  keepsAsFallback,
  liveFrom,
  ruleOutcome,
  shouldDisplace,
  START_SLACK_MS,
  windowsCollide,
  type RuleDates,
  type RuleFields,
} from '@cms/api-types';
