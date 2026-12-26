#!/usr/bin/env node
/**
 * build.cjs — builds the VenueOS handover kit (venueos-handover.exe and its
 * Linux / macOS siblings).
 *
 *   node tools/handover-kit/build.cjs            build every target into tools/handover-kit/dist/
 *   node tools/handover-kit/build.cjs --check    generate, validate and test; build nothing
 *   node tools/handover-kit/build.cjs --only windows/amd64
 *
 * WHAT IT DOES, IN ORDER
 *   1. Renders data/envschema.json from apps/api/src/config/env-schema.ts — the
 *      same schema the API's own configuration gate reads — so the kit can never
 *      carry a hand-typed copy of the variable list.
 *   2. Refuses to build if data/catalogue.json (the hand-kept "what happens to
 *      this variable in a move" list) names a variable the schema does not
 *      declare and the catalogue does not list as `outsideSchema`. A renamed or
 *      retired variable therefore breaks this build instead of misleading an
 *      operator in the middle of a cut-over.
 *   3. Copies the handover documents into data/docs/ with an index.
 *   4. Runs gofmt, go vet and go test.
 *   5. Cross-compiles: no cgo, no dependencies, paths trimmed, version stamped.
 *   6. Writes SHA256SUMS next to the binaries.
 *
 * Needs: Node 22, Go 1.22 or newer, and `pnpm install` (the schema is TypeScript).
 * The generated files and dist/ are gitignored: a binary is built from a commit,
 * never committed next to one.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const KIT = __dirname;
const REPO = path.join(KIT, '..', '..');
const DATA = path.join(KIT, 'data');
const DOCS_OUT = path.join(DATA, 'docs');
const DIST = path.join(KIT, 'dist');
const VERSION = '1.0.0';

// The pack, in reading order. The first entry is the front page.
const DOCS = [
  { source: 'docs/HANDOVER-ONE-PAGE.md', title: 'The move on one page', note: 'For the receiving developers: the pieces, the five commands, the three rules, and what we need from you.' },
  { source: 'docs/HANDOVER-FIRST-WEEK.md', title: 'The first week', note: 'Day 1 to day 5 for the receiving team, with the commands and what each should answer; and the page for security auditors.' },
  { source: 'docs/INFRASTRUCTURE-HANDOVER.md', title: 'Infrastructure handover', note: 'Start here: what runs where, what must not change, the order of the move, the runbook and the decisions.' },
  { source: 'docs/handoffs/2026-12-09-infrastructure-handover-evidence.md', title: 'Evidence', note: 'The file-and-line evidence behind every claim in the handover.' },
  { source: 'docs/ENVIRONMENT.md', title: 'Environment variables', note: 'Every variable the API reads: default, what happens when it is unset, kill switches.' },
  { source: 'docs/DEPLOY.md', title: 'Deploy and health', note: 'How a deploy works today, the health endpoints, the CI gates.' },
  { source: 'docs/WEB-CONTAINER.md', title: 'The web app in a container', note: 'How to build and run the web app on a host that is not Vercel, and what to check before screens use it.' },
  { source: 'docs/STORAGE-BACKUP.md', title: 'Copying the uploaded files', note: 'How to copy every customer file to another store and prove the copy.' },
  { source: 'docs/GITHUB-TRANSFER.md', title: 'Moving the code on GitHub', note: 'What moves with the repository, what must be set again, and the order.' },
  { source: 'docs/BACKUP_AND_ROLLBACK.md', title: 'Backup and rollback', note: 'The nightly database backup, the weekly restore drill, how to roll back.' },
  { source: 'docs/SECRET-ROTATION.md', title: 'Secret rotation', note: 'Why the device secrets are carried and never swapped, and how a rotation window works.' },
  { source: 'docs/COST.md', title: 'Hosting cost', note: 'What each provider bills for and the request budget a new platform must not break.' },
  { source: 'docs/spec/INCIDENT_RESPONSE.md', title: 'Incident response', note: 'The severity ladder and the false-or-stuck-alert runbook, for the cut-over window.' },
  { source: 'apps/web/src/content/help/network-requirements.md', title: 'Customer network requirements', note: 'The hosts customers were told to allow on their firewalls — every one is a promise a move must keep.' },
  { source: 'docs/SELF-HOSTING-MIGRATION.md', title: 'September study (superseded)', note: 'The earlier self-hosting study, kept for its reasoning; its numbers are corrected by the handover.' },
];

const TARGETS = [
  { os: 'windows', arch: 'amd64', file: 'venueos-handover.exe' },
  { os: 'windows', arch: 'arm64', file: 'venueos-handover-windows-arm64.exe' },
  { os: 'linux', arch: 'amd64', file: 'venueos-handover-linux-amd64' },
  { os: 'linux', arch: 'arm64', file: 'venueos-handover-linux-arm64' },
  { os: 'darwin', arch: 'arm64', file: 'venueos-handover-macos-arm64' },
  { os: 'darwin', arch: 'amd64', file: 'venueos-handover-macos-amd64' },
];

function fail(message) {
  console.error(`\nhandover-kit build: ${message}\n`);
  process.exit(1);
}

function run(cmd, args, opts = {}) {
  return execFileSync(cmd, args, { cwd: KIT, stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8', ...opts });
}

function git(...args) {
  try {
    return execFileSync('git', args, { cwd: REPO, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
}

// --- 1. the environment schema ----------------------------------------------

function generateSchema(commit) {
  let schema;
  try {
    schema = require(path.join(REPO, 'apps', 'api', 'tools', 'env-scan.cjs')).loadEnvSchema();
  } catch (e) {
    fail(`cannot read the API's environment schema (${e.message}). Run \`pnpm install\` first.`);
  }
  // The kit judges the API's environment file, so settings only the web app or the renderer
  // read are left out: in that file they are still a mistake worth reporting.
  const vars = schema.ENV_VARS.filter((v) => !v.service).map((v) => ({
    name: v.name,
    type: v.type,
    default: v.default === undefined ? null : v.default,
    purpose: v.purpose || '',
    note: v.note || '',
    killSwitch: v.killSwitch === true,
    retired: Boolean(v.retired),
    origin: v.origin || '',
  }));
  const dynamicCovers = [...new Set(schema.DYNAMIC_ENV_READS.flatMap((r) => r.covers || []))].sort();
  const out = { generatedFrom: 'apps/api/src/config/env-schema.ts', commit, vars, dynamicCovers };
  fs.mkdirSync(DATA, { recursive: true });
  fs.writeFileSync(path.join(DATA, 'envschema.json'), JSON.stringify(out, null, 1) + '\n');
  return out;
}

// --- 2. the catalogue must agree with the schema ----------------------------

function validateCatalogue(schema) {
  const cat = JSON.parse(fs.readFileSync(path.join(DATA, 'catalogue.json'), 'utf8'));
  const declared = new Set([...schema.vars.map((v) => v.name), ...schema.dynamicCovers]);
  const outside = new Set(cat.outsideSchema || []);
  const dynamic = (cat.dynamicPatterns || []).map((p) => new RegExp(p));
  const problems = [];
  const seen = new Set();
  for (const v of cat.vars) {
    if (seen.has(v.name)) problems.push(`${v.name} appears twice in the catalogue`);
    seen.add(v.name);
    if (declared.has(v.name) || outside.has(v.name) || dynamic.some((re) => re.test(v.name))) continue;
    problems.push(`${v.name} is in the catalogue but not in env-schema.ts — renamed or retired? Fix the catalogue, or list it under outsideSchema with the reason in its "why".`);
  }
  for (const name of cat.bootRequired) {
    if (name !== 'NODE_ENV' && !declared.has(name)) problems.push(`boot-required ${name} is not declared in env-schema.ts`);
  }
  const retired = new Set(schema.vars.filter((v) => v.retired).map((v) => v.name));
  for (const v of cat.vars) {
    if (retired.has(v.name)) problems.push(`${v.name} is retired in env-schema.ts but the catalogue still tells operators to set it`);
  }
  if (problems.length) fail('the move catalogue disagrees with the environment schema:\n  - ' + problems.join('\n  - '));
  return cat;
}

// --- 3. the documents -------------------------------------------------------

function copyDocs(commit, built) {
  fs.rmSync(DOCS_OUT, { recursive: true, force: true });
  fs.mkdirSync(DOCS_OUT, { recursive: true });
  const index = { commit, built, docs: [] };
  const names = new Set();
  for (const d of DOCS) {
    const from = path.join(REPO, d.source);
    if (!fs.existsSync(from)) fail(`document missing: ${d.source}`);
    let file = path.basename(d.source);
    if (names.has(file.toLowerCase())) fail(`two documents would share the name ${file}`);
    names.add(file.toLowerCase());
    fs.copyFileSync(from, path.join(DOCS_OUT, file));
    index.docs.push({ file, title: d.title, source: d.source, note: d.note });
  }
  fs.writeFileSync(path.join(DOCS_OUT, 'index.json'), JSON.stringify(index, null, 1) + '\n');
  return index;
}

// --- 4–6. check, build, hash ------------------------------------------------

function goChecks() {
  const unformatted = run('gofmt', ['-l', '.']).trim();
  if (unformatted) fail(`gofmt: these files need formatting:\n${unformatted}`);
  run('go', ['vet', './...']);
  run('go', ['test', './...'], { stdio: 'inherit' });
}

function main() {
  const args = process.argv.slice(2);
  const checkOnly = args.includes('--check');
  const onlyAt = args.indexOf('--only');
  const only = onlyAt >= 0 ? args[onlyAt + 1] : null;

  try {
    run('go', ['version']);
  } catch {
    fail('Go is not installed (need 1.22 or newer): https://go.dev/dl/');
  }

  const dirty = git('status', '--porcelain', '--', 'tools/handover-kit', ...DOCS.map((d) => d.source)) !== '';
  const head = git('rev-parse', 'HEAD') || 'unknown';
  const commit = dirty ? `${head}-modified` : head;
  // The commit's own date, so two builds of one commit are byte-identical.
  const built = git('log', '-1', '--format=%cI') || new Date().toISOString();

  const schema = generateSchema(commit);
  const cat = validateCatalogue(schema);
  const index = copyDocs(commit, built);
  console.log(`schema: ${schema.vars.length} variables · catalogue: ${cat.vars.length} move entries · documents: ${index.docs.length}`);

  goChecks();
  if (checkOnly) {
    console.log('check passed (nothing built).');
    return;
  }

  fs.rmSync(DIST, { recursive: true, force: true });
  fs.mkdirSync(DIST, { recursive: true });
  const ldflags = `-s -w -X main.version=${VERSION} -X main.commit=${commit} -X main.buildDate=${built}`;
  const sums = [];
  for (const t of TARGETS) {
    if (only && only !== `${t.os}/${t.arch}`) continue;
    const out = path.join(DIST, t.file);
    run('go', ['build', '-trimpath', '-buildvcs=false', '-ldflags', ldflags, '-o', out, '.'], {
      env: { ...process.env, CGO_ENABLED: '0', GOOS: t.os, GOARCH: t.arch, GOFLAGS: '-mod=mod' },
    });
    const bytes = fs.readFileSync(out);
    const sha = crypto.createHash('sha256').update(bytes).digest('hex');
    sums.push(`${sha}  ${t.file}`);
    console.log(`  ${t.file.padEnd(38)} ${(bytes.length / 1048576).toFixed(1)} MB  ${sha.slice(0, 16)}…`);
  }
  if (!sums.length) fail(`--only ${only} matches no target (${TARGETS.map((t) => `${t.os}/${t.arch}`).join(', ')})`);
  fs.writeFileSync(path.join(DIST, 'SHA256SUMS'), sums.join('\n') + '\n');
  console.log(`\nbuilt ${sums.length} binaries from ${commit.slice(0, 12)}${dirty ? ' (working tree modified)' : ''} into ${path.relative(REPO, DIST)}/`);
  if (dirty) console.log('NOTE: built from uncommitted changes — commit, then rebuild, before handing a binary to anyone.');
}

main();
