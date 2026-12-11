/**
 * bundleSkew.ts — is this panel running the page bundle we just deployed?
 * (2026-08-25, "the dashboard lied to me")
 *
 * ── Why this exists ──────────────────────────────────────────────────
 * Player fixes ship in the WEB bundle, and each panel reloads onto a new one
 * on its OWN schedule — the drift detector in `app/player/page.tsx` polls
 * `/api/build-info` every ~5 min, then DEFERS the reload while content plays
 * (up to a ~12 min staleness cap) and skips it entirely during an emergency.
 * For up to ~20 minutes after a deploy, therefore, "the fix is deployed" and
 * "the fix is on that screen" are DIFFERENT facts, and the dashboard showed
 * only the first. A freshly-fixed button looked exactly like a dead one, and
 * the only way to reason about it was to infer panel state from deploy
 * timestamps. That inference is what turned a one-line player bug into an
 * hour of the operator believing his whole fleet was broken.
 *
 * The player reports its own bundle identity on the telemetry POST
 * (`Screen.lastBundleSha` / `Screen.lastBundleId`, surfaced by `GET /screens`).
 * This module compares it to whatever `/api/build-info` says is deployed RIGHT
 * NOW — the same authority the panel itself compares against, so the chip's
 * verdict and the panel's own reload decision can never disagree.
 *
 * ⚠️ 2026-09-21 — "can never disagree" was ASPIRATIONAL until this date, and
 * the gap was the whole bug. The panel reloads on `bundleId`; this module
 * graded on the commit SHA. See `deriveBundleSkew` for what that cost.
 *
 * ── Restraint is a feature ───────────────────────────────────────────
 * Hours before this shipped, the render-proof chip next door was graded DOWN
 * for crying wolf (operator: "why do i get these bright ass red alerts all
 * the time now"). A stale bundle is a NORMAL, SELF-HEALING state that every
 * panel passes through after every deploy — it is never an alarm, and the
 * only cases that render anything at all are the ones an operator can act on:
 *
 *   current  → renders NOTHING. The common case; a chip here would be noise
 *              on every row forever.
 *   unknown  → renders NOTHING. No SHA reported (older player build, screen
 *              that just paired, no render-proof yet) or no deployed SHA to
 *              compare against (local dev, self-hosted). Absence of evidence
 *              is not evidence — this is the same never-false-alarm rule
 *              `renderTrust.ts` follows for UNKNOWN.
 *   offline  → renders NOTHING. The OFFLINE/PENDING/REVOKED badge already
 *              owns that row's message, and a panel that isn't running can't
 *              usefully be told to refresh.
 *   stale    → the ONE actionable case: a quiet neutral chip that names the
 *              condition and points at the existing Refresh-web action.
 *
 * Pure function — no React, no network, no wall-clock dependency. Unit-tested
 * without mounting the 3k-line Screens page.
 */

/** Comparison width. Mirrors `/api/build-info` (which slices to 12) and the
 *  player's own `BUNDLE_SHA_LENGTH`. */
export const BUNDLE_SHA_COMPARE_LENGTH = 12;

/**
 * Normalize any build identifier (server or panel-reported) to the single
 * form both sides compare on.
 *
 * Mirrors `app/player/bundleSha.ts::normalizeBundleSha` EXACTLY — including
 * its deliberately permissive charset, which exists because that function
 * also gates the player's bundle-drift auto-reload and a hex-only rule would
 * switch that off for self-hosted builds. If one changes, change both in the
 * same commit: a divergence here would show a healthy panel as permanently
 * "out of date", which is a new version of the lie this feature exists to
 * kill. `app/player/__tests__/bundleSha.test.ts` asserts the two agree on
 * every shape rather than trusting this comment.
 */
export function normalizeSha(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(s)) return null;
  return s.toLowerCase().slice(0, BUNDLE_SHA_COMPARE_LENGTH);
}

export type BundleSkewVariant =
  | 'stale' // panel is on a DIFFERENT bundle than the one deployed now
  | 'current' // panel is on the deployed bundle — render nothing
  | 'unknown' // nothing to compare — render nothing, never an alarm
  | 'offline'; // screen isn't live-online — render nothing

export interface BundleSkewInput {
  /** Live-computed `Screen.status` (ONLINE / OFFLINE / PENDING / REVOKED). */
  status?: string | null;
  /** `Screen.lastBundleSha` as reported by the player's render-proof POST. */
  reportedSha?: string | null;
  /** The SHA `/api/build-info` currently reports as deployed. */
  deployedSha?: string | null;
  /**
   * `Screen.lastBundleId` — the identity the player actually decides to
   * RELOAD on, as reported by its telemetry POST (2026-09-21). Null on any
   * screen that has not reported since this shipped, and on a build that
   * never stamped one.
   */
  reportedBundleId?: string | null;
  /** The `bundleId` `/api/build-info` currently reports as deployed. */
  deployedBundleId?: string | null;
}

/**
 * Derive the bundle-skew display variant for one screen row.
 *
 * Precedence (mirrors `renderTrust.ts::deriveRenderTrust`):
 *   1. status !== ONLINE  → 'offline'. A screen that isn't running has no
 *      opinion about bundles, and its own badge already owns the row.
 *   2. BOTH sides report a bundleId → compare THOSE (see below).
 *   3. otherwise either SHA missing or unparseable → 'unknown'. NEVER guess:
 *      an older player build that doesn't report, a screen that just paired,
 *      or a deploy with no build-info env var must all stay silent rather
 *      than accuse a healthy panel.
 *   4. SHAs equal → 'current'.
 *   5. SHAs differ → 'stale' — the one actionable state.
 *
 * ── WHY bundleId WINS WHEN IT IS AVAILABLE (2026-09-21) ──────────────────
 * Greg: "why does every screen say resync on it…our app needs to self heal."
 *
 * This module graded skew by GIT SHA equality, but since the 2026-09-02
 * efficiency work the player does not reload on the SHA. It reloads when
 * `bundleId` moves — a hash of the client-bundle build inputs — precisely so
 * that an API-only, docs, APK or test commit, which cannot change a single
 * downloaded byte, reloads nobody.
 *
 * Those two facts together were the bug. After any such commit the deployed
 * SHA moved, every player correctly did NOT reload, and every online screen
 * therefore graded `stale` — forever, until the next bundle-changing deploy.
 * "App current 5/18" on a completely healthy fleet. And Resync could not
 * clear it: the screen reloads the identical bundle and reports the identical
 * SHA, so the accusation survives the only remedy offered for it.
 *
 * Comparing the identity the reload decision is actually made on makes
 * `current` mean what the operator reads it to mean: THIS SCREEN WILL NOT
 * RELOAD — there is nothing newer for it to pick up.
 *
 * ── TRANSITIONAL BEHAVIOUR, AND WHY IT IS CORRECT ───────────────────────
 * Immediately after this ships, no screen has reported a bundleId yet, so
 * every row falls back to the SHA comparison and grades `stale`. That is
 * TRUE, not a regression: this change edits `apps/web/src`, so it changes
 * the bundle inputs, so it moves `bundleId` — those screens really are on an
 * older bundle and really will reload onto this one on their own. They start
 * reporting a bundleId as soon as they do. From the NEXT deploy onward, a
 * commit that leaves the client bundle untouched leaves them `current`,
 * which is the whole point. Pinned by `bundleSkew.test.ts`.
 *
 * The fallback is deliberately kept rather than replaced: a self-hosted
 * build that never runs the prebuild step stamps no bundleId at all, and a
 * one-sided value (new dashboard, old player, or vice versa) is not evidence
 * of anything. Never a verdict off a value only one side can see.
 */
export function deriveBundleSkew(input: BundleSkewInput): BundleSkewVariant {
  if (input.status !== 'ONLINE') return 'offline';

  // Prefer the identity the player actually reloads on — but only when BOTH
  // sides have one. A one-sided bundleId is silence, not a verdict, so it
  // falls through to the SHA comparison rather than grading off half an
  // answer.
  const mineId = normalizeSha(input.reportedBundleId);
  const deployedId = normalizeSha(input.deployedBundleId);
  if (mineId && deployedId) return mineId === deployedId ? 'current' : 'stale';

  const mine = normalizeSha(input.reportedSha);
  const deployed = normalizeSha(input.deployedSha);
  if (!mine || !deployed) return 'unknown';

  return mine === deployed ? 'current' : 'stale';
}

// ═══════════════════════════════════════════════════════════════════
// PENDING vs MISSED (2026-12-11)
// ═══════════════════════════════════════════════════════════════════
//
// The owner, after a day of web deploys painted every row "Web player update
// available": "I want to make sure our web player is auto-updating. I should
// never even see the status that the player needs an update."
//
// He is right about the normal case, and production says so: every screen
// that was running took yesterday's build in its own window (display-off
// windows within minutes, 03:00 local for the rest — screen_events
// `update-applied`, all converged). A newer build waiting for that window is
// the auto-update WORKING. It is not a status.
//
// What still has to be visible is the opposite: a screen that has had its
// chance and did not take it (the 2026-06-27 launch blocker was a panel stuck
// on old code, which is why "silent" was rejected when this was last
// discussed). So the question becomes per screen: how long ago was the build
// it is running REPLACED? The build stamps that (scripts/build-info.cjs →
// `/api/build-info?history=1`), keyed by the commit the screen reports.

/** How long a replaced build may keep running before the screen has missed
 *  its window. Every screen gets one nightly window per day (03:00–04:00 local
 *  plus up to 20 min of jitter and a 10-minute boundary wait), so 24 h covers
 *  the worst-placed deploy; 6 h more absorbs a convergence hold or a slow
 *  first clock measurement without calling a healthy screen late. */
export const UPDATE_MISSED_AFTER_MS = 30 * 60 * 60_000;

export interface BundleHistory {
  /** A commit older than the whole stamped window was replaced at or before this. */
  olderThanMs: number | null;
  /** Commit (12-char) in the stamped window → when its bundle was replaced
   *  (ms), or null when it was not (it builds the current bundle). */
  replacedAtMs: Map<string, number | null>;
}

/**
 * Parse the build's `v1;<olderThanSec>;<sha>:<sec>,…` line. Anything else —
 * null, an older format, garbage — is null: no history, no verdict.
 */
export function parseBundleHistory(raw: unknown): BundleHistory | null {
  if (typeof raw !== 'string') return null;
  const parts = raw.trim().split(';');
  if (parts.length !== 3 || parts[0] !== 'v1') return null;
  const older = parts[1] === '' ? null : Number(parts[1]);
  if (older !== null && !(Number.isFinite(older) && older > 0)) return null;
  const replacedAtMs = new Map<string, number | null>();
  for (const entry of parts[2] ? parts[2].split(',') : []) {
    const [sha, sec] = entry.split(':');
    const id = normalizeSha(sha);
    const t = Number(sec);
    if (!id || !Number.isFinite(t) || t < 0) continue;
    replacedAtMs.set(id, t === 0 ? null : t * 1000);
  }
  return { olderThanMs: older === null ? null : older * 1000, replacedAtMs };
}

/**
 * When was the bundle built from `reportedSha` replaced? The stamped time when
 * the commit is in the window (null if it builds the current bundle); the window's earliest bundle change when it is
 * older than the whole window (it cannot have been replaced later than that);
 * null when there is no history or no commit to look up — never a guess.
 */
export function bundleReplacedAtMs(history: BundleHistory | null | undefined, reportedSha: string | null | undefined): number | null {
  if (!history) return null;
  const sha = normalizeSha(reportedSha);
  if (!sha) return null;
  // In the window: its own answer, including "not replaced" (null).
  if (history.replacedAtMs.has(sha)) return history.replacedAtMs.get(sha) ?? null;
  return history.olderThanMs;
}

/**
 * The instant this screen's build was replaced, when that is longer ago than
 * `UPDATE_MISSED_AFTER_MS` — i.e. the screen has missed its update window.
 * Null for every other case: current, unknown, offline, or replaced recently
 * (still waiting for its window, which is the auto-update working).
 */
export function missedBundleUpdateSinceMs(
  input: BundleSkewInput & { history?: BundleHistory | null },
  now: number,
): number | null {
  if (deriveBundleSkew(input) !== 'stale') return null;
  const at = bundleReplacedAtMs(input.history, input.reportedSha);
  if (at == null || !Number.isFinite(now)) return null;
  return now - at >= UPDATE_MISSED_AFTER_MS ? at : null;
}
