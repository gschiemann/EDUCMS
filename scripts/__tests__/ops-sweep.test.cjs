/**
 * ops-sweep.mjs run for real against a stand-in `gh`: a workflow whose file is gone is left out
 * (and counted), every workflow that still has a file is judged as before.
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SCRIPT = path.join(__dirname, '..', 'ops-sweep.mjs');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ops-sweep-'));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));

const WORKFLOWS = [
  { id: 1, name: 'Still here', path: '.github/workflows/ci.yml', state: 'active' },
  { id: 2, name: 'Deleted long ago', path: '.github/workflows/old.yml', state: 'active' },
  { id: 3, name: 'CodeQL', path: 'dynamic/github-code-scanning/codeql', state: 'active' },
];

function sweep(files) {
  const dir = fs.mkdtempSync(path.join(root, 'run-'));
  fs.writeFileSync(
    path.join(dir, 'gh'),
    `#!${process.execPath}
const url = process.argv[3];
const workflows = ${JSON.stringify(WORKFLOWS)};
const files = ${JSON.stringify(files)};
let out = [];
if (url.includes('/actions/workflows?')) out = workflows;
else if (url.endsWith('/contents/.github/workflows')) { if (!files) process.exit(1); out = files; }
else if (/\\/actions\\/workflows\\/\\d+\\/runs/.test(url)) out = [{ id: 9, status: 'completed', conclusion: 'skipped', event: 'push', created_at: '2026-01-01T00:00:00Z' }];
process.stdout.write(JSON.stringify(out));
`,
    { mode: 0o755 },
  );
  const run = spawnSync(process.execPath, [SCRIPT, '--json'], {
    cwd: dir,
    encoding: 'utf8',
    // Nothing listens on port 9: the production probes fail at once and never leave this machine.
    env: { PATH: `${dir}:${process.env.PATH}`, OPS_API_BASE: 'http://127.0.0.1:9' },
  });
  const report = JSON.parse(run.stdout);
  return report.findings.filter((f) => f.area === 'actions');
}

test('a workflow with no file is left out and counted; the others are still judged', () => {
  const found = sweep(['.github/workflows/ci.yml']);
  const judged = found.filter((f) => f.level === 'amber').map((f) => f.message.split(':')[0]);
  assert.deepStrictEqual(judged, ['Still here', 'CodeQL']);
  const note = found.find((f) => f.message.includes('retired'));
  assert.strictEqual(note.level, 'ok');
  assert.match(note.message, /^1 retired workflow\(s\) left out .*: Deleted long ago$/);
});

test('when the file list cannot be read, every workflow is judged as before', () => {
  const found = sweep(null);
  const judged = found.filter((f) => /: skipped /.test(f.message)).map((f) => f.message.split(':')[0]);
  assert.deepStrictEqual(judged, ['Still here', 'Deleted long ago', 'CodeQL']);
  assert.ok(found.some((f) => f.level === 'amber' && f.message.startsWith('could not list the workflow files')));
});
