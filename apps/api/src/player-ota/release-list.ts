/**
 * THE UPDATE LIST: the one reader of GitHub's release list. (2026-12-25)
 *
 * The update check, the dashboard's "latest version", the download button and
 * the companion lookup all need the same list. They share this read:
 *
 *   - one GitHub call per RELEASE_LIST_TTL_MS however many callers ask, one at
 *     a time, answered within READ_TIMEOUT_MS;
 *   - a failed read is remembered for RETRY_MS, so an outage never costs one
 *     call per screen;
 *   - the outcome is kept in words: the list, or why there is none and since
 *     when. "Checked, nothing newer" and "could not check" are two answers.
 *
 * FAILURE DIRECTION: no list, no offer. Every screen keeps the version it has,
 * and the update answer, the dashboard, `checks.updates` on /api/v1/health and
 * the owner's mail (update-list-alarm.service.ts) say that the list could not
 * be read. The last version this server named is kept for people to read;
 * nothing is ever offered from it.
 *
 * In memory and per process on purpose: every screen's check answers from here,
 * and each replica judges its own reach.
 */
import { Logger } from '@nestjs/common';

export const RELEASE_LIST_TTL_MS = 5 * 60 * 1000;
/** Well under the 15 s an installed Player waits for its update answer. */
const READ_TIMEOUT_MS = 8_000;

/** Why GitHub gave no list. */
export type ReleaseListProblem =
  /** 401, 404 or a plain 403: no token, an expired or wrong one, or a wrong repository name. */
  | 'no-access'
  /** 429, or a 403 with the allowance used up. */
  | 'rate-limited'
  /** No answer in time, a 5xx, or an answer that is not a release list. */
  | 'unreachable';

/** Why the newest player version has no name: no list, or a list that names none. */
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
  /** Epoch ms since when the newest version cannot be named. */
  since: number | null;
  /** The newest player version named so far, and when. For people to read, never for an offer. */
  lastKnown: { versionName: string; at: number } | null;
}

const logger = new Logger('PlayerOTA');

let current: ReleaseList | null = null;
let failure: { problem: ReleaseListProblem; retryAt: number; threw: boolean; error: unknown } | null = null;
let inFlight: Promise<ReleaseList | null> | null = null;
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
 * The newest releases. Resolves to null when GitHub answered without a list,
 * and rejects when it could not be reached or its answer could not be parsed.
 * Both are remembered: asking again within RETRY_MS costs no call.
 */
export async function readReleaseList(): Promise<ReleaseList | null> {
  const now = Date.now();
  if (current && now - current.readAt < RELEASE_LIST_TTL_MS) return current;
  if (failure && now < failure.retryAt) {
    if (failure.threw) throw failure.error;
    return null;
  }
  inFlight ??= fetchReleaseList(now).finally(() => {
    inFlight = null;
  });
  return inFlight;
}

/** Why the list cannot be read right now; null when the last read worked (or none ran yet). */
export function releaseListProblem(): ReleaseListProblem | null {
  return failure?.problem ?? null;
}

async function fetchReleaseList(startedAt: number): Promise<ReleaseList | null> {
  const repo = releaseRepo();
  let resp: Response;
  let body: unknown = null;
  try {
    resp = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=30`, {
      headers: githubApiHeaders(),
      signal: AbortSignal.timeout(READ_TIMEOUT_MS),
    });
    if (resp.ok) body = await resp.json();
  } catch (e: unknown) {
    logger.warn(
      `[ota] release-list fetch failed: ${e instanceof Error ? e.message : String(e)} ` +
        `reason=unreachable authed=${hasGithubToken()} repo=${repo}`,
    );
    failed({ problem: 'unreachable', httpStatus: null, threw: true, error: e }, startedAt);
    throw e;
  }
  if (!resp.ok || !Array.isArray(body)) {
    const problem = resp.ok ? 'unreachable' : await problemOf(resp);
    logger.warn(
      `[ota] release-list fetch failed: HTTP ${resp.status} reason=${problem} authed=${hasGithubToken()} ` +
        `repo=${repo}; a 404 with authed=false means GH_TOKEN is missing on a PRIVATE repo`,
    );
    failed({ problem, httpStatus: resp.status, threw: false, error: null }, startedAt);
    return null;
  }
  current = { releases: body.map(trimRelease), readAt: startedAt };
  failure = null;
  return current;
}

async function problemOf(resp: Response): Promise<ReleaseListProblem> {
  if (resp.status === 429) return 'rate-limited';
  if (resp.status >= 500) return 'unreachable';
  if (resp.status === 403) {
    // GitHub uses 403 for "allowance used up" and for "not yours to read".
    if (resp.headers?.get('x-ratelimit-remaining') === '0' || resp.headers?.get('retry-after')) return 'rate-limited';
    const text = await resp.text().catch(() => '');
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

// ─── Can this server name the newest player version? ───────────────────────

/** The newest player version was named from a list read at `at`. */
export function noteNewestPlayer(versionName: string, at: number): void {
  status = { state: 'ok', problem: null, httpStatus: null, since: null, lastKnown: { versionName, at } };
}

/** The newest player version cannot be named. The first moment of an unbroken run is kept. */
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
