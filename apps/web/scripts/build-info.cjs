#!/usr/bin/env node
/**
 * build-info.cjs — compute this build's BUNDLE IDENTITY and hand it to
 * `next build` (2026-09-02, efficiency program).
 *
 * ── THE BUG THIS FIXES ──────────────────────────────────────────────────
 * The stale-bundle detector (`/api/build-info` + the drift effect in
 * `player/page.tsx`) compared the deployed GIT COMMIT SHA against the SHA
 * baked into the running bundle. That identity is wrong in one specific,
 * expensive way: EVERY commit changes it. An API-only fix, an APK change,
 * a docs edit, a test-only commit — each still triggers a Vercel build,
 * each publishes a new commit SHA, and each therefore told EVERY kiosk in
 * the fleet "you are running an old bundle", producing a fleet-wide soft
 * reload and a shell re-download for a bundle whose bytes were identical.
 *
 * `bundleId` is instead a hash of the INPUTS that determine the client
 * bundle. A commit that cannot change what the browser downloads cannot
 * change it, so those deploys stop reloading the fleet.
 *
 * ── WHY INPUTS AND NOT THE BUILT OUTPUT ─────────────────────────────────
 * The value has to be INLINED into the client bundle (the running document
 * must know its own identity without a network call — see the drift effect
 * for why a "fetch it at boot and remember it" scheme has a race). Anything
 * inlined must exist BEFORE the compile, and the output hash by definition
 * does not. So this hashes the closure of build inputs, which is exactly
 * what Turborepo hashes for its own cache key and is the same standard
 * approximation. Failure mode if the closure is short: a genuinely-changed
 * bundle is not detected as drift, and the fleet keeps the older bundle
 * until the next `apps/web/src` change — noticeably better than today's
 * "reload on every unrelated deploy", and REFRESH_WEB (dashboard push +
 * the durable `pendingRefreshAt` manifest field) remains the operator's
 * direct lever either way.
 *
 * ── FAIL-SAFE ───────────────────────────────────────────────────────────
 * If this script does not run, or the value does not reach the bundle, the
 * player falls back to the ORIGINAL git-SHA comparison, byte for byte. The
 * bundle identity is an optimization on top of a mechanism that still
 * works without it — never a new dependency for it.
 *
 * Output: writes/updates `NEXT_PUBLIC_BUNDLE_ID` in `apps/web/.env.production.local`
 * (gitignored via `apps/web/.gitignore`'s `.env*`), which Next loads for
 * `next build` and inlines into both the client bundle and the
 * `/api/build-info` route handler. Prints the id.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const WEB = path.join(__dirname, '..');
const REPO = path.join(WEB, '..', '..');

/**
 * Directories walked in full. `apps/web/public` is DELIBERATELY ABSENT:
 * the ~168 MB of template HTML there is fetched at runtime by sandboxed
 * iframes, never compiled into the client bundle, so a board redesign must
 * not reload the fleet (the board is re-fetched on its own).
 */
const DIRS = [path.join(WEB, 'src')];

/** Individual files whose content changes the compile. */
const FILES = [
  path.join(WEB, 'next.config.ts'),
  path.join(WEB, 'postcss.config.mjs'),
  path.join(WEB, 'tsconfig.json'),
  path.join(WEB, 'package.json'),
  path.join(REPO, 'pnpm-lock.yaml'),
];

/**
 * Workspace packages compiled INTO the web bundle. Their `src` is walked
 * the same way; a shared-package fix is a real bundle change and must
 * reload the fleet.
 */
const PACKAGES_DIR = path.join(REPO, 'packages');

/**
 * Excluded from the walk. Tests never reach the client bundle, so a
 * test-only commit must not reload a single screen — that alone is a large
 * share of the deploys that used to.
 */
const EXCLUDE_RE = /(^|\/)(__tests__|__mocks__|node_modules|\.next)(\/|$)|\.(test|spec)\.[cm]?[jt]sx?$/;

/** @param {string} dir @param {string[]} out */
function walk(dir, out) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return; // a missing optional path is not an error
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    const rel = path.relative(REPO, full).split(path.sep).join('/');
    if (EXCLUDE_RE.test(rel)) continue;
    if (entry.isDirectory()) walk(full, out);
    else if (entry.isFile()) out.push(full);
  }
}

function computeBundleId() {
  /** @type {string[]} */
  const files = [];
  for (const dir of DIRS) walk(dir, files);

  // Workspace packages: only their source, never their build output.
  try {
    for (const entry of fs.readdirSync(PACKAGES_DIR, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      walk(path.join(PACKAGES_DIR, entry.name, 'src'), files);
    }
  } catch {
    /* no packages dir — nothing to add */
  }

  for (const f of FILES) {
    if (fs.existsSync(f)) files.push(f);
  }

  // Sort by REPO-RELATIVE POSIX path so the id is identical on macOS, Linux
  // and a Vercel builder — an absolute-path or readdir-order sort would make
  // the same tree hash differently per machine and reload the fleet on a
  // rebuild of identical code.
  const rows = files
    .map((f) => ({ rel: path.relative(REPO, f).split(path.sep).join('/'), abs: f }))
    .sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));

  const h = crypto.createHash('sha256');
  for (const { rel, abs } of rows) {
    h.update(rel);
    h.update('\0');
    h.update(fs.readFileSync(abs));
    h.update('\0');
  }
  // 12 chars — the width `/api/build-info` and `normalizeBundleSha` already
  // compare on, so the value slots into the existing comparison unchanged.
  return { bundleId: h.digest('hex').slice(0, 12), fileCount: rows.length };
}

/**
 * Write (or replace) one key in `.env.production.local`, preserving every
 * other line. Next loads that file for `next build`, and it is gitignored
 * by `apps/web/.gitignore`'s `.env*`.
 */
function writeEnv(key, value) {
  const envPath = path.join(WEB, '.env.production.local');
  let lines = [];
  try {
    lines = fs
      .readFileSync(envPath, 'utf8')
      .split('\n')
      .filter((l) => l.trim() !== '' && !l.startsWith(`${key}=`));
  } catch {
    /* first run */
  }
  lines.push(`${key}=${value}`);
  fs.writeFileSync(envPath, lines.join('\n') + '\n');
  return envPath;
}

// ═══════════════════════════════════════════════════════════════════════
// BUNDLE HISTORY (2026-12-11) — when was each recent build REPLACED?
// ═══════════════════════════════════════════════════════════════════════
//
// The owner, after a day of web deploys: "I want to make sure our web player
// is auto-updating. I should never even see the status that the player needs
// an update." Every deploy painted the whole fleet "Web player update
// available" until each screen's next off-hours window — a normal,
// self-healing state shown as if it needed someone.
//
// The Screens page should only speak up when a screen has MISSED its window,
// and to know that it needs one date the deploy data never carried: WHEN was
// the build this screen is running replaced by a newer one? Not "when was the
// current build deployed" — with a web deploy every day that clock restarts
// daily, and a panel stuck on a build from three weeks ago would never look
// late. The question is per screen: its own build, and the first newer
// bundle after it.
//
// The screen already reports the commit its bundle was built from
// (`lastBundleSha`). So this step walks the production branch's FIRST-PARENT
// history (one commit per merged PR) and, for every commit whose bundle has
// since been replaced, records the commit time of the first later commit that
// changed a bundle input (the same input closure `computeBundleId` hashes —
// a test, docs, API or APK commit replaces nobody's bundle). The merge
// commit's time is within minutes of its deploy.
//
// Output, one compact env line (`NEXT_PUBLIC_BUNDLE_HISTORY`), read only by
// the `/api/build-info` route handler and only returned to a caller that asks
// (`?history=1` — the dashboard, never a screen's 15-minute check):
//
//   v1;<olderThanSec>;<sha12>:<replacedAtSec>,<sha12>:<replacedAtSec>,…
//
//   replacedAtSec 0 = the commit is in the window and its bundle is current.
//   olderThanSec  the earliest REAL bundle change in the walked window. A
//                 screen whose commit is not in the window is older than all
//                 of it, so its bundle was replaced at or before this time.
//                 Empty when the window holds no bundle change.
//
// FAIL-SAFE: no git, no history, any error → the key is removed, the route
// returns null, and the dashboard reads every pending update as pending
// (quiet). Never a fleet-wide accusation off a build that could not look.
//
// DEPTH: Vercel checks out a depth-10 shallow clone with no remote (see
// `vercel-ignore-build.sh`). Ten commits can be less than a day, which would
// make an old straggler look recent forever, so on Vercel the step first asks
// for HISTORY_DAYS of history from the repository's URL (same anonymous fetch
// the ignore-build step uses), bounded by a timeout. If that fails the window
// is whatever is local; a shallow boundary commit's diff is unknowable and is
// never counted as a bundle change.

/** Width of a stored commit id — the same 12 `/api/build-info` and the player use. */
const BUNDLE_ID_LEN = 12;
/** How far back the history walks. Longer than any window a screen should need. */
const HISTORY_DAYS = 21;
/** Cap on first-parent commits walked (keeps the env line a few KB). */
const HISTORY_MAX_COMMITS = 400;
/** Bound on the one deepening fetch (Vercel only). */
const HISTORY_FETCH_TIMEOUT_MS = 45_000;

const PACKAGE_SRC_RE = /^packages\/[^/]+\/src\//;
const FILE_RELS = new Set(FILES.map((f) => path.relative(REPO, f).split(path.sep).join('/')));

/** Is this repo-relative path an input `computeBundleId` hashes? Mirrors its walk exactly. */
function isBundleInput(rel) {
  if (EXCLUDE_RE.test(rel)) return false;
  if (FILE_RELS.has(rel)) return true;
  if (rel.startsWith('apps/web/src/')) return true;
  return PACKAGE_SRC_RE.test(rel);
}

/**
 * Pure: first-parent commits NEWEST FIRST → the encoded history.
 * @param {{ sha: string, at: number, files: string[] | null }[]} commits
 *   `at` in epoch seconds; `files: null` = unknowable (a shallow boundary).
 */
function encodeBundleHistory(commits) {
  /** @type {string[]} */
  const parts = [];
  /** Commit time of the nearest NEWER commit that changed the bundle. */
  let nextChangeAt = null;
  const seen = new Set();
  for (const c of commits) {
    const sha = String(c.sha || '').toLowerCase().slice(0, BUNDLE_ID_LEN);
    if (!/^[0-9a-f]{12}$/.test(sha) || !Number.isFinite(c.at)) continue;
    // `:0` = in the window and NOT replaced (the current bundle) — so the
    // dashboard never mistakes it for "older than the window".
    if (!seen.has(sha)) parts.push(`${sha}:${nextChangeAt === null ? 0 : nextChangeAt}`);
    seen.add(sha);
    if (Array.isArray(c.files) && c.files.some(isBundleInput)) nextChangeAt = Math.floor(c.at);
  }
  return `v1;${nextChangeAt === null ? '' : nextChangeAt};${parts.join(',')}`;
}


/** Run git, returning stdout or null. Never throws. */
function git(args, opts = {}) {
  try {
    const { spawnSync } = require('child_process');
    const r = spawnSync('git', args, { cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts });
    return r.status === 0 ? r.stdout : null;
  } catch {
    return null;
  }
}

function readBundleHistory() {
  const head = (process.env.VERCEL_GIT_COMMIT_SHA || '').trim() || (git(['rev-parse', 'HEAD']) || '').trim();
  if (!/^[0-9a-f]{40}$/i.test(head)) return null;

  // On Vercel only: ask for enough history (see DEPTH above). Never prints a URL.
  if (process.env.VERCEL === '1' && (git(['rev-parse', '--is-shallow-repository']) || '').trim() === 'true') {
    const owner = process.env.VERCEL_GIT_REPO_OWNER || 'gschiemann';
    const slug = process.env.VERCEL_GIT_REPO_SLUG || 'EDUCMS';
    const ok = git(
      ['fetch', '--quiet', '--no-tags', `--shallow-since=${HISTORY_DAYS + 1}.days.ago`, `https://github.com/${owner}/${slug}.git`, head],
      { timeout: HISTORY_FETCH_TIMEOUT_MS },
    );
    console.log(`[build-info] history fetch ${ok === null ? 'failed — using the local window' : 'ok'}`);
  }

  const out = git([
    'log', '--first-parent', '-m', '--format=%x01%H %ct', '--name-only',
    `--since=${HISTORY_DAYS}.days.ago`, `-n`, String(HISTORY_MAX_COMMITS), head,
  ]);
  if (!out) return null;

  // A shallow boundary's "diff" is against nothing — every file looks added.
  const boundary = new Set();
  const shallowPath = (git(['rev-parse', '--git-path', 'shallow']) || '').trim();
  if (shallowPath) {
    try {
      for (const l of fs.readFileSync(path.resolve(REPO, shallowPath), 'utf8').split('\n')) if (l.trim()) boundary.add(l.trim());
    } catch { /* not shallow */ }
  }

  /** @type {{ sha: string, at: number, files: string[] | null }[]} */
  const commits = [];
  for (const block of out.split('\x01')) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    if (!lines.length) continue;
    const [sha, at] = lines[0].split(' ');
    if (!sha || !at) continue;
    commits.push({ sha, at: Number(at), files: boundary.has(sha) ? null : lines.slice(1) });
  }
  if (!commits.length) return null;
  return encodeBundleHistory(commits);
}

function main() {
  const { bundleId, fileCount } = computeBundleId();
  const envPath = writeEnv('NEXT_PUBLIC_BUNDLE_ID', bundleId);
  console.log(
    `[build-info] bundleId=${bundleId} over ${fileCount} input file(s) → ${path.relative(REPO, envPath)}`,
  );
  let history = null;
  try {
    history = readBundleHistory();
  } catch {
    history = null;
  }
  if (history) {
    writeEnv('NEXT_PUBLIC_BUNDLE_HISTORY', history);
    const n = history.split(';')[2] ? history.split(';')[2].split(',').length : 0;
    console.log(`[build-info] bundle history: ${n} commit(s), ${history.length} bytes`);
  } else {
    writeEnv('NEXT_PUBLIC_BUNDLE_HISTORY', '');
    console.log('[build-info] bundle history unavailable — pending updates stay quiet on the dashboard');
  }
}

if (require.main === module) main();

module.exports = { computeBundleId, encodeBundleHistory, isBundleInput };
