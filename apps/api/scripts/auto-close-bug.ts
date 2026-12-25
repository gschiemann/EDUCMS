/**
 * auto-close-bug.ts — close out a bug once its fix is LIVE, and tell the
 * reporter. No UI clicks.
 *
 * Greg's workflow (2026-05-28): "i have a ton of people reporting bugs so
 * i want professional emails as they report and when resolved...just
 * notify me everytime a bug is submitted by anyone and ill then ping you
 * to fix it." This script is the close-out half of that loop:
 *
 *   1. Bug filed → owner-alert email already fires (controller side).
 *   2. Greg pings me in chat.
 *   3. I fix in code, it is merged and deployed.
 *   4. I run THIS script with the bug id + commit sha + analysis.
 *      → asks the running web and API builds which commit they are, and
 *        stops with NOTHING written or mailed while one of them lacks the fix
 *      → writes analysis into the bug record (audit trail)
 *      → flips status to SHIPPED, stamps commitSha + shippedAt
 *      → writes an AuditLog row
 *      → mails the reporter "it's fixed" (EmailService.sendBugFixShipped,
 *        kept in email_logs like every other mail)
 *
 * This is the only place that mails "it's fixed": the text asks the reader to
 * refresh and try again, so it may go out only when that works. Approving a
 * report in the console mails nobody.
 *
 * No JWT, no UI click — runs locally against the production DB using
 * DIRECT_URL + Resend API key, from an up-to-date checkout (`git fetch` first:
 * git answers whether a running build contains the fix).
 *
 * Usage:
 *   pnpm bug:close -- \
 *     --id <bug-uuid> \
 *     --sha <commit-sha> \
 *     --root-cause "one-paragraph explanation" \
 *     --files "path/to/a.ts:reason,path/to/b.ts:reason" \
 *     [--confidence 95]
 *
 * A fix that is not, or not only, in those two builds (a player release, a
 * setting) cannot be checked from here. Say how you checked it; the words go
 * into the audit row:
 *     --live-proof "player 1.2.3 is on the screen, the board plays"
 *
 * Or use the JSON payload form (preferred for long analyses):
 *   pnpm bug:close -- --json scratch/bug-046d73aa.json
 *
 * Where the JSON shape is:
 *   {
 *     "id": "046d73aa-...",
 *     "sha": "9242bc0",
 *     "rootCause": "...",
 *     "filesAffected": [{ "filePath": "...", "reason": "...", "diff": "..." }],
 *     "confidence": 95,
 *     "testPlan": "...",
 *     "liveProof": "..."
 *   }
 */

import * as path from 'path';
import * as fs from 'fs';
import { execFileSync } from 'child_process';
import * as dotenv from 'dotenv';
import type { PrismaClient } from '@cms/database';
import type { EmailService } from '../src/email/email.service';

type BugAnalysisFile = { filePath: string; reason: string; diff?: string };
type BugAnalysis = {
  v: 1;
  rootCause: string;
  filesAffected: BugAnalysisFile[];
  confidence: number;
  alternatives?: { rootCause: string; confidence: number }[];
  testPlan?: string;
  analyzedAt: number;
};

function parseArgs(): {
  id?: string;
  sha?: string;
  rootCause?: string;
  filesArg?: string;
  confidence?: number;
  testPlan?: string;
  liveProof?: string;
  json?: string;
} {
  const out: any = {};
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--id') out.id = argv[++i];
    else if (a === '--sha') out.sha = argv[++i];
    else if (a === '--root-cause') out.rootCause = argv[++i];
    else if (a === '--files') out.filesArg = argv[++i];
    else if (a === '--confidence') out.confidence = Number(argv[++i]);
    else if (a === '--test-plan') out.testPlan = argv[++i];
    else if (a === '--live-proof') out.liveProof = argv[++i];
    else if (a === '--json') out.json = argv[++i];
  }
  return out;
}

interface CloseOut {
  id: string;
  sha: string;
  analysis: BugAnalysis;
  /** How a person checked that the fix is live, when no build here can show it. */
  liveProof?: string;
}

function buildAnalysisFromCli(args: ReturnType<typeof parseArgs>): CloseOut {
  if (args.json) {
    const payload = JSON.parse(fs.readFileSync(args.json, 'utf-8'));
    return {
      id: payload.id,
      sha: payload.sha,
      liveProof: args.liveProof ?? payload.liveProof,
      analysis: {
        v: 1,
        rootCause: payload.rootCause,
        filesAffected: payload.filesAffected || [],
        confidence: payload.confidence ?? 90,
        alternatives: payload.alternatives,
        testPlan: payload.testPlan,
        analyzedAt: Date.now(),
      },
    };
  }
  if (!args.id || !args.sha || !args.rootCause) {
    throw new Error(
      'Required: --id <bug-uuid> --sha <commit-sha> --root-cause "<paragraph>"  (or --json <file>)',
    );
  }
  const filesAffected: BugAnalysisFile[] = (args.filesArg ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const [filePath, ...reasonParts] = s.split(':');
      return { filePath, reason: reasonParts.join(':').trim() || '(see commit)' };
    });
  return {
    id: args.id,
    sha: args.sha,
    liveProof: args.liveProof,
    analysis: {
      v: 1,
      rootCause: args.rootCause,
      filesAffected,
      confidence: args.confidence ?? 90,
      testPlan: args.testPlan,
      analyzedAt: Date.now(),
    },
  };
}

// What each running build is made of: the paths that make Vercel and Railway
// build at all (apps/web/scripts/vercel-ignore-build.sh, .railway/railway.ts).
// A fix outside them leaves that build's commit where it was.
const WEB_BUILD = /^(apps\/web\/|packages\/|pnpm-lock\.yaml$|package\.json$|turbo\.json$)/;
const API_BUILD =
  /^(apps\/api\/|packages\/(database|api-types|scoreboard-cts|signage-design)\/|scripts\/|Dockerfile$|railway\.json$|package\.json$|pnpm-lock\.yaml$|pnpm-workspace\.yaml$|turbo\.json$)/;

/** Shipped on their own (an app release, two other services): no answer about them from here. */
const OTHER_BUILDS = /^apps\/(player|renderer|edge)\//;

/** The commit each build says it is running; null when it could not be read. */
export type RunningBuilds = Record<'web' | 'api', string | null>;

/**
 * What still keeps a fix from being live, in words; empty when it is live.
 * Every build the fix changes must be running a commit that contains it. What
 * cannot be read counts as not live.
 */
export function notLiveYet(
  files: string[],
  running: RunningBuilds,
  contains: (commit: string) => boolean,
): string[] {
  const changed = (['web', 'api'] as const).filter((build) =>
    files.some((file) => (build === 'web' ? WEB_BUILD : API_BUILD).test(file)),
  );
  const other = files.find((file) => OTHER_BUILDS.test(file));
  const reasons = changed
    .filter((build) => !running[build] || !contains(running[build]))
    .map((build) =>
      running[build]
        ? `${build} runs ${running[build].slice(0, 12)}, which does not contain the fix`
        : `the commit ${build} is running could not be read`,
    );
  if (other) reasons.push(`whether ${other} is live cannot be checked from here`);
  else if (changed.length === 0) reasons.push('this commit changes neither the web nor the API build');
  return reasons;
}

const git = (...args: string[]) => execFileSync('git', args, { cwd: __dirname, encoding: 'utf-8' });

async function commitOf(url: string, field: string): Promise<string | null> {
  try {
    const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(10_000) });
    const value = res.ok ? ((await res.json()) as Record<string, unknown>)[field] : null;
    return typeof value === 'string' && /^[0-9a-f]{40}$/.test(value) ? value : null;
  } catch {
    return null;
  }
}

/** Ask the running web and API what they are, and git whether that contains the fix. */
async function checkRunningBuilds(sha: string): Promise<string[]> {
  const [web, api] = await Promise.all([
    commitOf(`${process.env.WEB_ORIGIN || 'https://venue-os.app'}/api/build-info`, 'shaFull'),
    commitOf(`${process.env.OPS_API_BASE || 'https://api-production-39a1.up.railway.app/api/v1'}/health`, 'commit'),
  ]);
  const files = git('show', '--name-only', '--format=', '-m', '--first-parent', sha).split('\n').filter(Boolean);
  return notLiveYet(files, { web, api }, (commit) => {
    try {
      git('merge-base', '--is-ancestor', sha, commit);
      return true;
    } catch {
      return false; // not an ancestor, or a commit this checkout has not fetched
    }
  });
}

export interface CloseOutDeps {
  prisma: Pick<PrismaClient, 'bug' | 'auditLog' | 'user'>;
  /** null when no mail provider is configured: the bug is closed, nobody is mailed. */
  email: Pick<EmailService, 'sendBugFixShipped'> | null;
  checkLive: (sha: string) => Promise<string[]>;
}

export async function closeOutBug(
  { prisma, email, checkLive }: CloseOutDeps,
  { id, sha, analysis, liveProof }: CloseOut,
): Promise<'closed' | 'not-found' | 'not-live'> {
  const bug = await prisma.bug.findUnique({ where: { id } });
  if (!bug) {
    console.error(`No bug found with id ${id}`);
    return 'not-found';
  }

  // 1. The fix must be live. Nothing below runs before that is known.
  const missing = liveProof ? [] : await checkLive(sha);
  if (missing.length > 0) {
    console.error(`Bug ${id.slice(0, 8)} stays ${bug.status}, and the reporter is not told: ${missing.join('; ')}.`);
    console.error('Run this again after the deploy (git fetch first), or pass --live-proof "<how you checked>".');
    return 'not-live';
  }

  console.log(`Closing bug ${id.slice(0, 8)} (status ${bug.status})…`);

  // 2. Write analysis + SHIPPED + ship metadata in one atomic update. An
  //    approval given in the console stays as it was.
  const SUPER_ADMIN_ID = '93f2fede-2bd1-43e7-a445-6b92f2ae7a72'; // the platform owner's account
  const now = new Date();
  await prisma.bug.update({
    where: { id },
    data: {
      aiAnalysis: analysis as any,
      aiAnalyzedAt: now,
      aiProvider: 'claude-via-chat',
      aiModel: null,
      aiCostUsd: 0,
      status: 'SHIPPED',
      approvedById: bug.approvedById ?? SUPER_ADMIN_ID,
      approvedAt: bug.approvedAt ?? now,
      fixCommitSha: sha,
      fixBranchName: `direct-master:${sha}`,
      shippedAt: now,
    },
  });

  // 3. Audit trail. AuditLog.tenantId is required; a report whose tenant was
  //    deleted has none.
  if (bug.tenantId) {
    await prisma.auditLog.create({
      data: {
        tenantId: bug.tenantId,
        userId: SUPER_ADMIN_ID,
        action: 'BUG_SHIPPED',
        targetType: 'BUG',
        targetId: id,
        details: JSON.stringify({
          source: 'auto-close-bug script',
          previousStatus: bug.status,
          commitSha: sha,
          live: liveProof ?? 'the running builds contain the commit',
          confidence: analysis.confidence,
          filesAffected: analysis.filesAffected.length,
        }),
      },
    });
  }

  // 4. Tell the original reporter it is fixed.
  if (bug.userId) {
    const reporter = await prisma.user.findUnique({
      where: { id: bug.userId },
      select: { email: true },
    });
    if (!reporter?.email) {
      console.warn(`⚠  Bug reporter has no email; skipping notification`);
    } else if (!email) {
      console.warn(
        '⚠  No RESEND_API_KEY in env — DB updated but no email fired. ' +
          'Set RESEND_API_KEY locally (copy from Railway) or run this from a box that has it.',
      );
    } else {
      try {
        await email.sendBugFixShipped({ to: reporter.email, bugId: id, description: bug.description });
        console.log('  ✓  the reporter was mailed "it\'s fixed"');
      } catch (e: any) {
        console.warn(`⚠  Email send failed: ${e?.message ?? e}`);
      }
    }
  }

  console.log(`\nDone. https://venue-os.app/super/bugs/${id}`);
  return 'closed';
}

async function main() {
  // Loaded here, not at the top: importing this file must never read an env file.
  dotenv.config({ path: path.join(__dirname, '..', '.env') });
  dotenv.config({ path: path.join(__dirname, '..', '..', '..', '.env') });
  process.env.EMAIL_FROM ||= 'VenueOS <noreply@venue-os.app>';

  const input = buildAnalysisFromCli(parseArgs());
  // After dotenv: both read the environment as they load.
  /* eslint-disable @typescript-eslint/no-require-imports */
  const { prisma } = require('@cms/database') as typeof import('@cms/database');
  const { EmailService: Mailer } = require('../src/email/email.service') as typeof import('../src/email/email.service');
  /* eslint-enable @typescript-eslint/no-require-imports */
  const email = process.env.RESEND_API_KEY ? new Mailer({ client: prisma } as any) : null;
  try {
    const outcome = await closeOutBug({ prisma, email, checkLive: checkRunningBuilds }, input);
    if (outcome !== 'closed') process.exitCode = outcome === 'not-found' ? 2 : 3;
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
}
