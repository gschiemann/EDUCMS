/**
 * Pending vs MISSED web player update (2026-12-11).
 *
 * The build stamps when each recent commit's bundle was replaced
 * (`scripts/build-info.cjs` → `/api/build-info?history=1`); the dashboard looks
 * the screen's own commit up in it. These pin both halves against each other:
 * the encoder the build runs and the parser the dashboard runs.
 */
import {
  bundleReplacedAtMs,
  missedBundleUpdateSinceMs,
  parseBundleHistory,
  UPDATE_MISSED_AFTER_MS,
} from '../bundleSkew';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { encodeBundleHistory, isBundleInput } = require('../../../../scripts/build-info.cjs') as {
  encodeBundleHistory: (c: { sha: string; at: number; files: string[] | null }[]) => string;
  isBundleInput: (rel: string) => boolean;
};

const HOUR = 3_600_000;
const sha = (c: string) => c.repeat(40).slice(0, 40);

describe('build side: encodeBundleHistory', () => {
  // First-parent commits, NEWEST first — the order `git log` prints.
  const commits = [
    { sha: sha('e'), at: 5000, files: ['docs/x.md'] }, // docs: replaces nobody
    { sha: sha('d'), at: 4000, files: ['apps/web/src/app/player/page.tsx'] }, // bundle change → current generation starts here
    { sha: sha('c'), at: 3000, files: ['apps/api/src/a.ts', 'apps/web/src/x/__tests__/a.test.ts'] }, // API + a test: no bundle change
    { sha: sha('b'), at: 2000, files: ['packages/signage-design/src/t.ts'] }, // a workspace package compiled in → bundle change
    { sha: sha('a'), at: 1000, files: null }, // a shallow boundary: unknowable, never counted as a change
  ];

  it('dates each commit by the first LATER bundle change, marks the current generation 0', () => {
    expect(encodeBundleHistory(commits)).toBe(
      `v1;2000;${'e'.repeat(12)}:0,${'d'.repeat(12)}:0,${'c'.repeat(12)}:4000,${'b'.repeat(12)}:4000,${'a'.repeat(12)}:2000`,
    );
  });

  it('a window with no bundle change has no "older than" bound', () => {
    expect(encodeBundleHistory([{ sha: sha('1'), at: 10, files: ['docs/a.md'] }])).toBe(`v1;;${'1'.repeat(12)}:0`);
  });

  it('isBundleInput mirrors the bundle-id walk: src and packages/*/src, never tests or public/', () => {
    expect(isBundleInput('apps/web/src/app/player/page.tsx')).toBe(true);
    expect(isBundleInput('packages/api-types/src/index.ts')).toBe(true);
    expect(isBundleInput('pnpm-lock.yaml')).toBe(true);
    expect(isBundleInput('apps/web/next.config.ts')).toBe(true);
    expect(isBundleInput('apps/web/src/components/__tests__/a.test.tsx')).toBe(false);
    expect(isBundleInput('apps/web/src/lib/a.spec.ts')).toBe(false);
    expect(isBundleInput('apps/web/public/templates/board.html')).toBe(false);
    expect(isBundleInput('apps/api/src/main.ts')).toBe(false);
    expect(isBundleInput('apps/player/app/build.gradle.kts')).toBe(false);
  });

  it('round-trips through the dashboard parser', () => {
    const h = parseBundleHistory(encodeBundleHistory(commits))!;
    expect(bundleReplacedAtMs(h, 'cccccccccccc')).toBe(4_000_000);
    expect(bundleReplacedAtMs(h, 'dddddddddddd')).toBeNull(); // current
    expect(bundleReplacedAtMs(h, '999999999999')).toBe(2_000_000); // older than the window
  });
});

describe('dashboard side', () => {
  it('rejects anything that is not the v1 line', () => {
    for (const raw of [null, undefined, '', 'v2;1;', 'v1;abc;', 'garbage', 42]) expect(parseBundleHistory(raw)).toBeNull();
    expect(parseBundleHistory('v1;;')).toEqual({ olderThanMs: null, replacedAtMs: new Map() });
  });

  it('skips a malformed entry without losing the rest', () => {
    const h = parseBundleHistory('v1;100;abcabcabcabc:200,bad,???:5,defdefdefdef:-1')!;
    expect([...h.replacedAtMs.entries()]).toEqual([['abcabcabcabc', 200_000]]);
  });

  const NOW = Date.parse('2026-12-11T16:20:00Z');
  const sec = (ms: number) => Math.floor(ms / 1000);
  const base = { status: 'ONLINE', reportedSha: 'be4f5a10eba5', reportedBundleId: 'e59f67d94489', deployedSha: 'c6a33078bf72', deployedBundleId: 'ae0eb63cbfe4' };

  it('production, 2026-12-11: 21 screens on yesterday\'s build, replaced at 14:24 today → waiting, not missed', () => {
    const history = parseBundleHistory(`v1;${sec(NOW - 20 * 24 * HOUR)};c6a33078bf72:0,be4f5a10eba5:1796999045`);
    expect(missedBundleUpdateSinceMs({ ...base, history }, NOW)).toBeNull();
    // …and if one of them is still on it 30 h after that, it is missed.
    expect(missedBundleUpdateSinceMs({ ...base, history }, 1796999045_000 + UPDATE_MISSED_AFTER_MS)).toBe(1796999045_000);
  });

  it('never a verdict for a screen that is current, offline, or has nothing to compare', () => {
    const history = parseBundleHistory(`v1;${sec(NOW - 20 * 24 * HOUR)};`);
    expect(missedBundleUpdateSinceMs({ ...base, reportedBundleId: base.deployedBundleId, history }, NOW)).toBeNull();
    expect(missedBundleUpdateSinceMs({ ...base, status: 'OFFLINE', history }, NOW)).toBeNull();
    expect(missedBundleUpdateSinceMs({ ...base, reportedSha: null, history }, NOW)).toBeNull();
    expect(missedBundleUpdateSinceMs({ ...base, history: null }, NOW)).toBeNull();
  });
});
