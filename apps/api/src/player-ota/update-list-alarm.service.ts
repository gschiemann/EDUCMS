/**
 * The OWNER's update-list alarm. (2026-12-25)
 *
 * Once this server has not been able to read the release list for two hours, no
 * screen is offered an update, and nothing else looks wrong: screens keep
 * playing and alerts are not affected. So somebody has to be told. Every 10
 * minutes:
 *
 *   1. ask for the list through the shared reader (release-list.ts), which
 *      calls GitHub only when its copy has aged out;
 *   2. on the leader: no good read for ALARM_AFTER_MS → one mail to
 *      PLATFORM_ALERT_EMAILS, repeated at most once per QUIET_MS while it
 *      lasts, and one note when the list is back. A short blip never mails.
 *
 * What it knows (since when, the last version named, the last mail) rides in
 * one Redis value, so a deploy in the middle of an outage neither restarts the
 * clock nor repeats the mail, and the new process can still name the last
 * known version. Without Redis it lives in memory.
 *
 * Owner only: no customer is mailed, and a mail carries no token, no address
 * and no repository name. It never influences an offer.
 *
 * Kill switch: UPDATE_LIST_ALARM_DISABLED=1 (nothing is armed). Off under
 * NODE_ENV=test. Failure direction: a failed tick is logged and the next one
 * tries again; a mail that could not be sent is recorded by the mailer.
 */
import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { PlatformAlertMailer } from '../email/platform-alert-mailer.service';
import { fmtDuration, fmtUtc, type RenderedOwnerEmail } from '../notifications/fleet-alarms/fleet-alarm-copy';
import { LEASE, LeaderLeaseService, leadThisTick } from '../realtime/leader-lease.service';
import { RedisService } from '../realtime/redis.service';
import { resolveLatestReleaseInfo } from './player-ota.controller';
import {
  LAST_GOOD_FOR_MS,
  hasGithubToken,
  recallUpdateList,
  updateListStatus,
  type UpdateListProblem,
  type UpdateListStatus,
} from './release-list';

const FIRST_TICK_DELAY_MS = 90_000; // let the boot settle
const TICK_MS = 10 * 60_000;
/**
 * From here on the last good list no longer stands in, so updates have stopped.
 * A blip, or a used-up hourly allowance, never mails; a lost permission does.
 */
export const ALARM_AFTER_MS = LAST_GOOD_FOR_MS;
/** The platform alarms' usual quiet period (storage watchdog, platform health). */
export const QUIET_MS = 6 * 60 * 60_000;
const STATE_KEY = 'venueos:update-list-alarm:v1';
const STATE_TTL_S = 30 * 24 * 60 * 60;

export function updateListAlarmDisabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return /^(1|true|yes)$/i.test((env.UPDATE_LIST_ALARM_DISABLED ?? '').trim());
}

export interface UpdateListAlarmState {
  /** Start of the current run without a good read. */
  failingSinceMs: number | null;
  lastMailAtMs: number;
  /** A problem mail went out and no "it is back" note has followed. */
  alerting: boolean;
  lastKnown: UpdateListStatus['lastKnown'];
}
export type UpdateListAlarmAction = 'none' | 'alert' | 'reminder' | 'recovered';

const INITIAL_STATE: UpdateListAlarmState = {
  failingSinceMs: null,
  lastMailAtMs: 0,
  alerting: false,
  lastKnown: null,
};

/** One evaluation, pure: what to remember and which mail, if any, is due. */
export function stepUpdateListAlarm(
  prior: UpdateListAlarmState,
  status: UpdateListStatus,
  nowMs: number,
): { state: UpdateListAlarmState; action: UpdateListAlarmAction } {
  const lastKnown = status.lastKnown ?? prior.lastKnown;
  if (status.state === 'ok') {
    return {
      state: { failingSinceMs: null, lastMailAtMs: prior.lastMailAtMs, alerting: false, lastKnown },
      action: prior.alerting ? 'recovered' : 'none',
    };
  }
  const began = status.since ?? nowMs;
  // An earlier start still counts, unless the list was read in between.
  const readSince = prior.failingSinceMs !== null && lastKnown !== null && lastKnown.at > prior.failingSinceMs;
  const failingSinceMs = prior.failingSinceMs === null || readSince ? began : Math.min(prior.failingSinceMs, began);
  const due = nowMs - failingSinceMs >= ALARM_AFTER_MS && nowMs - prior.lastMailAtMs >= QUIET_MS;
  return {
    state: {
      failingSinceMs,
      lastMailAtMs: due ? nowMs : prior.lastMailAtMs,
      alerting: prior.alerting || due,
      lastKnown,
    },
    action: !due ? 'none' : prior.alerting ? 'reminder' : 'alert',
  };
}

export function parseUpdateListAlarmState(raw: string | null | undefined): UpdateListAlarmState | null {
  try {
    const o = JSON.parse(raw ?? 'null') as Record<string, any> | null;
    if (!o || typeof o !== 'object') return null;
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
    const at = num(o.lastKnown?.at);
    const versionName = o.lastKnown?.versionName;
    return {
      failingSinceMs: num(o.failingSinceMs),
      lastMailAtMs: num(o.lastMailAtMs) ?? 0,
      alerting: o.alerting === true,
      lastKnown:
        at !== null && typeof versionName === 'string' && /^\d+\.\d+\.\d+[\w.-]{0,20}$/.test(versionName)
          ? { versionName, at }
          : null,
    };
  } catch {
    return null;
  }
}

// ─── The mails (owner only, English) ──────────────────────────────────────

const WHY: Record<UpdateListProblem, string> = {
  'no-access': 'GitHub refused the request: this server has no access, or the repository was not found',
  'rate-limited': 'GitHub is limiting how often this server may ask',
  unreachable: 'GitHub did not answer, or answered with an error',
  'no-release': 'the list was read, but it names no player release with an app file',
};

function whatToDo(problem: UpdateListProblem, token: boolean): string {
  switch (problem) {
    case 'no-access':
      return token
        ? 'The token has expired, was revoked or cannot read this repository. Set GH_TOKEN on the API service to one that can read its releases, and check that PLAYER_APK_GITHUB_REPO names the right repository.'
        : 'A private repository needs a token. Set GH_TOKEN on the API service to one that can read its releases, and check that PLAYER_APK_GITHUB_REPO names the right repository.';
    case 'rate-limited':
      return token
        ? 'This clears by itself within the hour. If it keeps coming back, something else is using the same token.'
        : 'Without a token GitHub allows 60 requests an hour from one address. Set GH_TOKEN on the API service.';
    case 'unreachable':
      return 'Look at githubstatus.com. This clears by itself once GitHub answers again.';
    case 'no-release':
      return 'Check that PLAYER_APK_GITHUB_REPO names the right repository, and that its newest player release has its app file attached.';
  }
}

export function renderUpdateListProblem(input: {
  status: UpdateListStatus;
  state: UpdateListAlarmState;
  reminder: boolean;
  token: boolean;
  nowMs: number;
}): RenderedOwnerEmail {
  const { status, state, reminder, token, nowMs } = input;
  const problem = status.problem ?? 'unreachable';
  const since = state.failingSinceMs ?? nowMs;
  const known = state.lastKnown;
  return {
    subject: `[VenueOS] The update list ${reminder ? 'still ' : ''}cannot be read: no screen is offered an update`,
    body: [
      `This server has not been able to check for a new player version since ${fmtUtc(since)} (${fmtDuration(nowMs - since)}).`,
      '',
      'Until it can, no screen is offered an update. Every screen keeps the version it has and keeps playing,',
      'and alerts are not affected.',
      known
        ? `The last version this server could name is v${known.versionName} (${fmtUtc(known.at)}).`
        : 'No last known version is on record.',
      '',
      `Why: ${WHY[problem]}${status.httpStatus ? ` (HTTP ${status.httpStatus})` : ''}.`,
      `A GitHub token is ${token ? 'set' : 'NOT set'} on this server.`,
      '',
      `What to do: ${whatToDo(problem, token)}`,
      '',
      'Once it is fixed, GET /api/v1/health shows "updates":"ok" within about 10 minutes and one more mail says so.',
      `While it lasts, this mail repeats at most every ${QUIET_MS / 3_600_000} hours.`,
      '',
      '— VenueOS update list',
    ].join('\n'),
  };
}

export function renderUpdateListRecovered(input: {
  prior: UpdateListAlarmState;
  state: UpdateListAlarmState;
  nowMs: number;
}): RenderedOwnerEmail {
  const since = input.prior.failingSinceMs;
  return {
    subject: '[VenueOS] The update list can be read again',
    body: [
      `This server can name the newest player version again${input.state.lastKnown ? `: v${input.state.lastKnown.versionName}` : ''}.`,
      ...(since ? [`It could not since ${fmtUtc(since)} (${fmtDuration(input.nowMs - since)}).`] : []),
      '',
      'Updates are offered as before. Nothing to do.',
      '',
      '— VenueOS update list',
    ].join('\n'),
  };
}

@Injectable()
export class UpdateListAlarmService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(UpdateListAlarmService.name);
  private firstTimer: NodeJS.Timeout | null = null;
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  /** This process's copy of the state; Redis holds the shared one. */
  private state: UpdateListAlarmState = { ...INITIAL_STATE };

  /** Clock seam for tests. */
  now: () => number = () => Date.now();

  constructor(
    @Optional() private readonly redis?: RedisService,
    @Optional() private readonly lease?: LeaderLeaseService,
    @Optional() private readonly mailer?: PlatformAlertMailer,
  ) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    if (updateListAlarmDisabled()) {
      this.logger.log('Update-list alarm disabled (UPDATE_LIST_ALARM_DISABLED)');
      return;
    }
    this.firstTimer = setTimeout(() => void this.tick(), FIRST_TICK_DELAY_MS);
    this.firstTimer.unref?.();
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref?.();
  }

  onModuleDestroy() {
    if (this.firstTimer) clearTimeout(this.firstTimer);
    if (this.timer) clearInterval(this.timer);
    this.firstTimer = null;
    this.timer = null;
  }

  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.evaluate();
    } catch (e: unknown) {
      this.logger.warn(`[update-list-alarm] tick failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      this.running = false;
    }
  }

  /** One evaluation (the tick body; called directly by tests). */
  async evaluate(): Promise<UpdateListAlarmAction> {
    // The resolver records the outcome; an unreachable GitHub is one of them.
    await resolveLatestReleaseInfo().catch(() => null);
    const prior = await this.loadState();
    // Every replica recalls (it answers the dashboard); only the leader mails.
    recallUpdateList({ since: prior.failingSinceMs, lastKnown: prior.lastKnown });
    const status = updateListStatus();
    if (!status) return 'none';
    if (!(await leadThisTick(this.lease, LEASE.UPDATE_LIST_ALARM)).leader) return 'none';

    const nowMs = this.now();
    const { state, action } = stepUpdateListAlarm(prior, status, nowMs);
    if (action === 'alert' || action === 'reminder') {
      const mail = renderUpdateListProblem({
        status,
        state,
        reminder: action === 'reminder',
        token: hasGithubToken(),
        nowMs,
      });
      this.logger.warn(`[update-list-alarm] ${mail.subject} problem=${status.problem} since=${fmtUtc(state.failingSinceMs)}`);
      await this.mailer?.sendAlert(mail.subject, mail.body, 'ALERT_UPDATE_LIST');
    } else if (action === 'recovered') {
      const mail = renderUpdateListRecovered({ prior, state, nowMs });
      this.logger.log(`[update-list-alarm] ${mail.subject}`);
      await this.mailer?.sendAlert(mail.subject, mail.body, 'ALERT_UPDATE_LIST_RECOVERED');
    }
    await this.saveState(state);
    return action;
  }

  private async loadState(): Promise<UpdateListAlarmState> {
    if (this.redis?.isConnected?.()) {
      this.state = parseUpdateListAlarmState(await this.redis.getString(STATE_KEY)) ?? this.state;
    }
    return this.state;
  }

  private async saveState(next: UpdateListAlarmState): Promise<void> {
    this.state = next;
    if (this.redis?.isConnected?.()) await this.redis.setString(STATE_KEY, JSON.stringify(next), STATE_TTL_S);
  }
}
