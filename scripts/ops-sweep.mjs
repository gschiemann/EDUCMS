#!/usr/bin/env node
/**
 * OPS SWEEP — the standing check that finds what nobody is watching.
 *
 * ── WHY (2026-09-13) ──────────────────────────────────────────────────
 * Greg found "DB Backup / dump — Failed in 16 seconds" and asked: "Why do I
 * have to find this? What tools do you need to always find every error?"
 *
 * The nightly backup had failed for NINE nights. Nobody noticed because the
 * only thing anyone watched was CI on a push. Two different causes hid behind
 * the same red icon: the database password rotated on 2026-09-04 while the
 * `SUPABASE_DB_URL` secret still carried the old one (dated 2026-07-30), and
 * — separately — the GitHub Actions spending limit, which refuses every job
 * with ZERO steps and the message "recent account payments have failed or
 * your spending limit needs to be increased" written on the check run, never
 * in a log.
 *
 * This script is the answer to the question. It checks every surface that
 * fails silently, in one run, and exits non-zero on any red:
 *   1. every GitHub workflow's latest run (scheduled ones especially; one whose
 *      file has been deleted is left out, and the report says how many), and
 *      whether a failure is a BILLING refusal (0 steps) or a real one;
 *      and, for the scheduled ones, whether the schedule is still firing
 *      (newest scheduled run older than twice its period is red);
 *   2. the age of the newest successful encrypted DB backup artifact;
 *   3. production liveness, readiness and the emergency-path probe, and whether
 *      production can name the newest Player version (`checks.updates`);
 *   4. the Vercel keepwarm cron's last pings, via the Keep API warm workflow.
 * It writes `docs/research/ops/<date>.md` (gitignored, like all research)
 * and prints the same table. Run it every morning — or better, let a scheduled
 * task run it and hand the report to whoever is on duty:
 *
 *   node scripts/ops-sweep.mjs            # human summary + report file
 *   node scripts/ops-sweep.mjs --json     # machine-readable
 *
 * Needs `gh` authenticated (read) and network access to the API. No secrets.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const REPO = process.env.OPS_REPO || 'gschiemann/EDUCMS';
const API = process.env.OPS_API_BASE || 'https://api-production-39a1.up.railway.app/api/v1';
const BACKUP_MAX_AGE_H = Number(process.env.OPS_BACKUP_MAX_AGE_H || 36);
const JSON_OUT = process.argv.includes('--json');

const gh = (args) => execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const ghJson = (args) => JSON.parse(gh(args));
const hoursAgo = (iso) => (Date.now() - new Date(iso).getTime()) / 36e5;

const findings = []; // { level: 'red'|'amber'|'ok', area, message }
const say = (level, area, message) => findings.push({ level, area, message });

// ── 1. Every workflow's latest run ─────────────────────────────────────
try {
  const workflows = ghJson(['api', `repos/${REPO}/actions/workflows?per_page=100`, '-q', '.workflows']);
  // (2026-12-24) GitHub keeps listing a workflow as "active" after its file is deleted, so a
  // retired one was judged on its last run for ever. What exists is what the default branch holds
  // in .github/workflows. If that cannot be read, every workflow is judged, as before. GitHub's own
  // workflows (path "dynamic/…") have no file and are always judged.
  let files = null;
  try {
    const listed = ghJson(['api', `repos/${REPO}/contents/.github/workflows`, '-q', '[.[].path]']);
    if (listed.length) files = new Set(listed);
  } catch (e) {
    say('amber', 'actions', `could not list the workflow files, so retired workflows are judged too: ${String(e.message || e).slice(0, 120)}`);
  }
  const retired = [];
  let billingRefusals = 0;
  for (const wf of workflows) {
    if (wf.state !== 'active') continue;
    if (files && wf.path?.startsWith('.github/workflows/') && !files.has(wf.path)) { retired.push(wf.name); continue; }
    const runs = ghJson(['api', `repos/${REPO}/actions/workflows/${wf.id}/runs?per_page=1`, '-q', '.workflow_runs']);
    const run = runs[0];
    if (!run) { say('amber', 'actions', `${wf.name}: no runs yet`); continue; }
    const age = hoursAgo(run.created_at).toFixed(1);
    if (run.status !== 'completed') { say('ok', 'actions', `${wf.name}: ${run.status} (${age}h ago)`); continue; }
    if (run.conclusion === 'success') { say('ok', 'actions', `${wf.name}: success ${age}h ago (${run.event})`); continue; }
    // The failure responder runs on EVERY completed workflow and skips itself when that run was green —
    // a skipped responder is the healthy state, not a warning (2026-09-14).
    if (run.conclusion === 'skipped' && /Workflow failure/.test(wf.name)) { say('green', 'actions', `${wf.name}: idle (last watched run was green, ${age}h ago)`); continue; }
    if (run.conclusion === 'cancelled' || run.conclusion === 'skipped') { say('amber', 'actions', `${wf.name}: ${run.conclusion} ${age}h ago (${run.event}) — not a failure, but not a pass either`); continue; }
    // Distinguish a BILLING refusal (job never started: 0 steps) from a real failure.
    const jobs = ghJson(['api', `repos/${REPO}/actions/runs/${run.id}/jobs`, '-q', '.jobs']);
    const zeroStep = jobs.length > 0 && jobs.every((j) => (j.steps || []).length === 0 && j.conclusion === 'failure');
    if (zeroStep) {
      billingRefusals++;
      say('red', 'actions', `${wf.name}: REFUSED (0 steps) ${age}h ago — Actions spending limit / billing. Fix in GitHub → Settings → Billing & plans. Run ${run.html_url}`);
    } else {
      say('red', 'actions', `${wf.name}: ${run.conclusion} ${age}h ago (${run.event}). Run ${run.html_url}`);
    }
  }
  if (retired.length) say('ok', 'actions', `${retired.length} retired workflow(s) left out (no file in .github/workflows any more): ${retired.join(', ')}`);
  if (billingRefusals) say('red', 'actions', `${billingRefusals} workflow(s) refused for billing — every push's CI is blocked too, while Railway still deploys the push. DO NOT PUSH until it is lifted.`);
} catch (e) {
  say('red', 'actions', `could not list workflows: ${String(e.message || e).slice(0, 160)}`);
}

// ── 1b. Scheduled workflows that have stopped running ──────────────────
// (2026-12-05) The loop above reads each workflow's latest run of ANY event,
// so a scheduled job that silently stops firing still shows its last green
// push or PR run as "ok". Here only `event=schedule` runs count, and a
// workflow whose newest scheduled run is older than twice its period is red.
// The DB Backup has its own stricter check in section 2.
// GitHub delays and drops scheduled runs under load: the keep-warm cron says
// every 5 minutes but has run about 1 to 4 times a day since 2026-11, so its
// period here is what GitHub delivers (a day), not what the cron asks for.
const SCHEDULED = [
  { file: 'db-restore-drill.yml', name: 'DB Restore Drill', periodH: 24 * 7 },
  { file: 'emergency-path.yml', name: 'Emergency Path', periodH: 24 },
  { file: 'prod-smoke.yml', name: 'Prod Smoke', periodH: 24 },
  { file: 'keep-warm.yml', name: 'Keep API warm', periodH: 24 },
  { file: 'ops-sweep.yml', name: 'Ops sweep', periodH: 24 },
];
for (const s of SCHEDULED) {
  const limitH = 2 * s.periodH;
  try {
    const runs = ghJson(['api', `repos/${REPO}/actions/workflows/${s.file}/runs?event=schedule&per_page=1`, '-q', '.workflow_runs']);
    if (!runs[0]) { say('red', 'schedule', `${s.name}: no scheduled run on record. Threshold ${limitH}h.`); continue; }
    const age = hoursAgo(runs[0].created_at);
    say(age > limitH ? 'red' : 'ok', 'schedule', `${s.name}: newest scheduled run started ${age.toFixed(0)}h ago (${runs[0].created_at.slice(0, 16)}Z, ${runs[0].conclusion ?? runs[0].status}). Threshold ${limitH}h.`);
  } catch (e) {
    say('red', 'schedule', `${s.name}: could not read scheduled runs: ${String(e.message || e).slice(0, 160)}`);
  }
}

// ── 2. Newest successful encrypted DB backup ───────────────────────────
try {
  const runs = ghJson(['api', `repos/${REPO}/actions/workflows/db-backup.yml/runs?status=success&per_page=1`, '-q', '.workflow_runs']);
  if (!runs[0]) say('red', 'backup', 'no successful DB Backup run on record');
  else {
    const age = hoursAgo(runs[0].created_at);
    const arts = ghJson(['api', `repos/${REPO}/actions/artifacts?name=venueos-db-backup-${runs[0].id}`, '-q', '.artifacts']);
    const a = arts[0];
    const detail = a ? `${(a.size_in_bytes / 1e6).toFixed(1)} MB, expires ${a.expires_at.slice(0, 10)}${a.expired ? ' (EXPIRED)' : ''}` : 'artifact not found';
    say(age > BACKUP_MAX_AGE_H ? 'red' : 'ok', 'backup', `newest good backup is ${age.toFixed(0)}h old (${runs[0].created_at.slice(0, 10)}) — ${detail}. Threshold ${BACKUP_MAX_AGE_H}h.`);
  }
} catch (e) {
  say('red', 'backup', `could not read backup runs: ${String(e.message || e).slice(0, 160)}`);
}

// ── 3. Production health ───────────────────────────────────────────────
const probe = async (p, expectOk) => {
  try {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 12_000);
    const res = await fetch(`${API}${p}`, { signal: ctl.signal }); clearTimeout(t);
    let body = null; try { body = await res.json(); } catch { /* not json */ }
    const summary = body ? `db=${body.db ?? body.checks?.db ?? '?'} redis=${body.redis ?? body.checks?.redis ?? '?'} status=${body.status ?? '?'}` : `HTTP ${res.status}`;
    say(res.ok === expectOk ? 'ok' : 'red', 'prod', `${p} → HTTP ${res.status} ${summary}`);
    return body;
  } catch (e) {
    say('red', 'prod', `${p} → ${String(e.message || e).slice(0, 100)}`);
    return null;
  }
};
// (2026-12-25) "unknown" = the API cannot read the list of Player releases. After two hours of that no
// screen is offered an update, and nothing else looks wrong. The liveness body carries it; an API that
// does not is not judged.
const judgeUpdates = (health) => {
  const updates = health?.checks?.updates;
  if (updates === 'ok') say('ok', 'updates', 'production can name the newest Player version');
  if (updates === 'unknown') say('red', 'updates', 'production cannot read the list of Player releases. After two hours of that no screen is offered an update (screens keep playing, alerts are not affected). The cause and since when: owner console → Player updates. Usual cause: GH_TOKEN on the API is missing, expired or cannot read the repository.');
};
judgeUpdates(await probe('/health', true));
await probe('/health/ready', true);
await probe('/health/emergency-path', true);

// ── Report ─────────────────────────────────────────────────────────────
const red = findings.filter((f) => f.level === 'red');
const amber = findings.filter((f) => f.level === 'amber');
const date = new Date().toISOString().slice(0, 10);
const lines = [
  `# Ops sweep — ${date}`, '',
  `**${red.length} red · ${amber.length} amber · ${findings.length - red.length - amber.length} ok**`, '',
  ...['red', 'amber', 'ok'].flatMap((lvl) => findings.filter((f) => f.level === lvl).map((f) => `- ${lvl === 'red' ? '🔴' : lvl === 'amber' ? '🟠' : '🟢'} **${f.area}** — ${f.message}`)),
];
const outDir = path.join(process.cwd(), 'docs', 'research', 'ops');
try { fs.mkdirSync(outDir, { recursive: true }); fs.writeFileSync(path.join(outDir, `${date}.md`), lines.join('\n') + '\n'); } catch { /* report dir optional */ }
if (JSON_OUT) console.log(JSON.stringify({ date, red, amber, findings }, null, 1));
else console.log(lines.join('\n'));
process.exit(red.length ? 1 : 0);
