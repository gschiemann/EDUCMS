/**
 * THE UPDATE LIST: the one reader of GitHub's release list. (2026-12-25)
 *
 * The update check, the dashboard's "latest version", the download button and
 * the companion lookup all need the same list. They share this read:
 *
 *   - one GitHub call per RELEASE_LIST_TTL_MS however many callers ask, one at
 *     a time, answered within READ_TIMEOUT_MS: the wait ends at the limit even
 *     if the call itself never comes back (boundedBy);
 *   - a failed read is remembered for RETRY_MS, so an outage never costs one
 *     call per screen;
 *   - while reads fail, the last good list stands in for LAST_GOOD_FOR_MS: a
 *     blip, or a used-up hourly allowance, changes nothing for a screen;
 *   - the outcome is kept in words: the list, or why there is none and since
 *     when. "Checked, nothing newer" and "could not check" are two answers.
 *
 * FAILURE DIRECTION: no list that still counts, no offer. Every screen keeps the
 * version it has, and the update answer and the dashboard say that the list
 * could not be read. The owner's own places say it from the first failed read:
 * `checks.updates` on /api/v1/health and the owner console; the mail follows
 * (update-list-alarm.service.ts). The last version named is kept for people to
 * read; nothing is ever offered from it.
 *
 * In memory and per process on purpose: every screen's check answers from here,
 * and each replica judges its own reach.
 */
import { Logger } from '@nestjs/common';

export const RELEASE_LIST_TTL_MS = 5 * 60 * 1000;
/**
 * How long the last good list stands in while GitHub gives none. Longer than
 * GitHub's one-hour allowance window, so a used-up allowance holds back no
 * update; short, because a release withdrawn on GitHub meanwhile is not seen
 * (PLAYER_APK_QUARANTINE withdraws one without GitHub).
 */
export const LAST_GOOD_FOR_MS = 2 * 60 * 60 * 1000;
/** Well under the 15 s an installed Player waits for its update answer. */
const READ_TIMEOUT_MS = 8_000;
/** How long the text of a refusal is waited for; without it a 403 reads as "no access". */
const REFUSAL_BODY_TIMEOUT_MS = 2_000;

/** Why GitHub gave no list. */
export type ReleaseListProblem =
  /** 401, 404 or a plain 403: no token, an expired or wrong one, or a wrong repository name. */
  | 'no-access'
  /** 429, or a 403 with the allowance used up. */
  | 'rate-limited'
  /** No answer in time, a 5xx, or an answer that is not a release list. */
  | 'unreachable';

/** Why the newest player version cannot be read: no list, or a list that names none. */
export type UpdateListProblem = ReleaseListProblem | 'no-release';

/** How long a failed read is remembered before GitHub is asked again. */
const RETRY_MS: Record<ReleaseListProblem, number> = {
  unreachable: 60 * 1000,
  'rate-limited': RELEASE_LIST_TTL_MS,
  'no-access': RELEASE_LIST_TTL_MS,
};

export interface ReleaseAsset {
  name: string;
  browser_download_url: string;
}

export interface Release {
  tag_name?: string;
  name?: string;
  draft?: boolean;
  prerelease?: boolean;
  assets?: ReleaseAsset[];
}

export interface ReleaseList {
  releases: Release[];
  /** Epoch ms of the read. Anything derived from this list ages from here. */
  readAt: number;
}

export interface UpdateListStatus {
  state: 'ok' | 'unknown';
  problem: UpdateListProblem | null;
  /** The HTTP status GitHub answered with, when it answered. */
  httpStatus: number | null;
  /** Epoch ms of the first failed read of an unbroken run. */
  since: number | null;
  /** The newest player version named so far, and when. For people to read, never for an offer. */
  lastKnown: { versionName: string; at: number } | null;
}

const logger = new Logger('PlayerOTA');

let current: ReleaseList | null = null;
let failure: { problem: ReleaseListProblem; retryAt: number; threw: boolean; error: unknown } | null = null;
let inFlight: Promise<void> | null = null;
let status: UpdateListStatus | null = null;

/** User-Agent on every GitHub API call from the OTA lane (was `edu-cms-player-ota`). */
export const OTA_USER_AGENT = 'venueos-player-ota';

/**
 * Headers for every GitHub API call of the OTA lane. A private repository
 * answers an unauthenticated call with 404, so the token is not optional there;
 * without one the callers fail closed (no offer) and every failure log says
 * whether a token was present, which separates "no GH_TOKEN" from an outage.
 */
export function githubApiHeaders(accept = 'application/vnd.github+json'): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': OTA_USER_AGENT,
    'Accept': accept,
  };
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  if (token) headers['Authorization'] = `Bearer ${token}`;
  return headers;
}

export function hasGithubToken(): boolean {
  return !!(process.env.GH_TOKEN || process.env.GITHUB_TOKEN);
}

/** owner/repo whose Releases are the catalogue. */
export function releaseRepo(): string {
  return process.env.PLAYER_APK_GITHUB_REPO || 'gschiemann/EDUCMS';
}

/**
 * The newest releases: the current list, or the last good one while it still
 * counts. With neither: null when GitHub answered without a list, and a
 * rejection when it could not be reached or its answer could not be parsed.
 * A failure is remembered: asking again within RETRY_MS costs no call.
 */
export async function readReleaseList(): Promise<ReleaseList | null> {
  if (current && Date.now() - current.readAt < RELEASE_LIST_TTL_MS) return current;
  if (!failure || Date.now() >= failure.retryAt) {
    inFlight ??= fetchReleaseList(Date.now()).finally(() => {
      inFlight = null;
    });
    await inFlight;
  }
  if (!failure || lastGoodCounts()) return current;
  if (failure.threw) throw failure.error;
  return null;
}

/** The newest releases as last read, however long ago. Never a GitHub call. */
export function heldReleases(): Release[] {
  return current?.releases ?? [];
}

/** Why there is no list to go by; null while there is one, the last good one included. */
export function releaseListProblem(): ReleaseListProblem | null {
  return lastGoodCounts() ? null : (failure?.problem ?? null);
}

function lastGoodCounts(): boolean {
  return !!current && Date.now() - current.readAt < LAST_GOOD_FOR_MS;
}

/** One read. It sets `current` or `failure`; it never rejects. */
async function fetchReleaseList(startedAt: number): Promise<void> {
  const repo = releaseRepo();
  let answer: { resp: Response; body: unknown };
  try {
    answer = await askForReleases('per_page=30');
  } catch (e: unknown) {
    logger.warn(
      `[ota] release-list fetch failed: ${e instanceof Error ? e.message : String(e)} ` +
        `reason=unreachable authed=${hasGithubToken()} repo=${repo}`,
    );
    failed({ problem: 'unreachable', httpStatus: null, threw: true, error: e }, startedAt);
    return;
  }
  const { resp, body } = answer;
  if (!resp.ok || !Array.isArray(body)) {
    const problem = resp.ok ? 'unreachable' : await problemOf(resp);
    logger.warn(
      `[ota] release-list fetch failed: HTTP ${resp.status} reason=${problem} authed=${hasGithubToken()} ` +
        `repo=${repo}; a 404 with authed=false means GH_TOKEN is missing on a PRIVATE repo`,
    );
    failed({ problem, httpStatus: resp.status, threw: false, error: null }, startedAt);
    return;
  }
  current = { releases: body.map(trimRelease), readAt: startedAt };
  failure = null;
}

/**
 * `work`, or a rejection the moment `signal` fires. A limit handed to `fetch`
 * is a request to stop, and a call can still never come back (seen 2026-12-25
 * on a starved machine: no socket, no pending request, the limit long past).
 * Every caller of a shared read waits on that one promise, so the wait itself
 * must end: with this, it ends at the limit whatever the call does.
 */
export function boundedBy<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(signal.reason ?? new Error('The operation was aborted.'));
    if (signal.aborted) {
      work.catch(() => undefined); // nobody is left to hear a late failure
      stop();
      return;
    }
    signal.addEventListener('abort', stop, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

async function askForReleases(query: string): Promise<{ resp: Response; body: unknown }> {
  const signal = AbortSignal.timeout(READ_TIMEOUT_MS);
  return boundedBy(
    (async () => {
      const resp = await fetch(`https://api.github.com/repos/${releaseRepo()}/releases?${query}`, {
        headers: githubApiHeaders(),
        signal,
      });
      return { resp, body: resp.ok ? await resp.json() : null };
    })(),
    signal,
  );
}

/** How long to leave GitHub alone after this refusal. */
export async function retryDelayMs(resp: Response): Promise<number> {
  return RETRY_MS[await problemOf(resp)];
}

async function problemOf(resp: Response): Promise<ReleaseListProblem> {
  if (resp.status === 429) return 'rate-limited';
  if (resp.status >= 500) return 'unreachable';
  if (resp.status === 403) {
    // GitHub uses 403 for "allowance used up" and for "not yours to read".
    if (resp.headers?.get('x-ratelimit-remaining') === '0' || resp.headers?.get('retry-after')) return 'rate-limited';
    // The refusal's own words, read within the limit: a body that never arrives says nothing.
    const text = await boundedBy(resp.text(), AbortSignal.timeout(REFUSAL_BODY_TIMEOUT_MS)).catch(() => '');
    if (/rate limit/i.test(text)) return 'rate-limited';
  }
  return 'no-access';
}

function failed(
  f: { problem: ReleaseListProblem; httpStatus: number | null; threw: boolean; error: unknown },
  at: number,
): void {
  failure = { problem: f.problem, retryAt: Date.now() + RETRY_MS[f.problem], threw: f.threw, error: f.error };
  noteUpdateListUnknown(f.problem, at, f.httpStatus);
}

/** Keep the fields the resolvers read; a release also carries its notes and its uploaders. */
function trimRelease(r: Release): Release {
  return {
    tag_name: r?.tag_name,
    name: r?.name,
    draft: r?.draft,
    prerelease: r?.prerelease,
    assets: (Array.isArray(r?.assets) ? r.assets : []).map((a) => ({
      name: a?.name,
      browser_download_url: a?.browser_download_url,
    })),
  };
}

// ─── Every release, for the download of an older version ───────────────────

const ALL_TTL_MS = 60 * 60 * 1000;
const ALL_PAGES = 5; // of 100 releases

let all: { releases: Release[]; retryAt: number } | null = null;
let allInFlight: Promise<Release[]> | null = null;

/**
 * Every published release, where the list above ends at the newest thirty. For
 * downloads only: no screen is offered a version from here. Read at most once
 * an hour (after a failure, every RELEASE_LIST_TTL_MS), and a failed read
 * keeps what the last good one knew.
 */
export async function readAllReleases(): Promise<Release[]> {
  if (all && Date.now() < all.retryAt) return all.releases;
  allInFlight ??= fetchAllReleases().finally(() => {
    allInFlight = null;
  });
  return allInFlight;
}

async function fetchAllReleases(): Promise<Release[]> {
  const found: Release[] = [];
  let complete = false;
  let why = '';
  try {
    for (let page = 1; !complete; page++) {
      const { resp, body } = await askForReleases(`per_page=100&page=${page}`);
      if (!Array.isArray(body)) {
        why = `HTTP ${resp.status}`;
        break;
      }
      found.push(...body.map(trimRelease));
      complete = body.length < 100 || page === ALL_PAGES;
    }
  } catch (e: unknown) {
    why = e instanceof Error ? e.message : String(e);
  }
  if (!complete) {
    logger.warn(`[ota] full release list not read: ${why} authed=${hasGithubToken()}; an older version may answer 404`);
  }
  all = {
    releases: complete ? found : (all?.releases ?? found),
    retryAt: Date.now() + (complete ? ALL_TTL_MS : RELEASE_LIST_TTL_MS),
  };
  return all.releases;
}

// ─── Can this server name the newest player version? ───────────────────────

/**
 * The newest player version was named from a list read at `at`. While reads are
 * failing that list is only standing in, so the problem stays on record.
 */
export function noteNewestPlayer(versionName: string, at: number): void {
  const lastKnown = { versionName, at };
  status =
    failure && status
      ? { ...status, lastKnown }
      : { state: 'ok', problem: null, httpStatus: null, since: null, lastKnown };
}

/** The newest player version cannot be read. The first moment of an unbroken run is kept. */
export function noteUpdateListUnknown(problem: UpdateListProblem, at: number, httpStatus: number | null = null): void {
  status = {
    state: 'unknown',
    problem,
    httpStatus,
    since: status?.state === 'unknown' ? status.since : at,
    lastKnown: status?.lastKnown ?? null,
  };
}

/** Null until the first read since this process started. Answered from memory. */
export function updateListStatus(): UpdateListStatus | null {
  return status;
}

/**
 * Give a freshly started process what the one before it knew, so a deploy in
 * the middle of an outage neither loses the last known version nor restarts
 * the clock. What this process has read itself always wins.
 */
export function recallUpdateList(prior: Pick<UpdateListStatus, 'since' | 'lastKnown'>): void {
  if (!status || status.lastKnown) return;
  const since =
    status.since !== null && prior.since !== null ? Math.min(status.since, prior.since) : status.since;
  status = { ...status, since, lastKnown: prior.lastKnown };
}
