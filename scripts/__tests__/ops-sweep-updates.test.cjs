/**
 * ops-sweep.mjs run for real against a stand-in API: the sweep is red when production says it
 * cannot read the list of Player releases, and says nothing about an API that does not report it.
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const SCRIPT = path.join(__dirname, '..', 'ops-sweep.mjs');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ops-sweep-updates-'));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));

/** The sweep's findings when /health answers `checks` (every other route answers a plain "ok"). */
async function sweep(checks) {
  const dir = fs.mkdtempSync(path.join(root, 'run-'));
  // GitHub is not under test: the stand-in `gh` knows nothing.
  fs.writeFileSync(path.join(dir, 'gh'), `#!${process.execPath}\nprocess.exit(1);\n`, { mode: 0o755 });
  const asked = [];
  const server = http.createServer((req, res) => {
    asked.push(req.url);
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ status: 'ok', db: 'ok', checks: req.url === '/health' ? checks : { db: 'ok' } }));
  });
  await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
  try {
    const child = spawn(process.execPath, [SCRIPT, '--json'], {
      cwd: dir,
      env: { PATH: `${dir}:${process.env.PATH}`, OPS_API_BASE: `http://127.0.0.1:${server.address().port}` },
    });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    await new Promise((done) => child.on('close', done));
    return { findings: JSON.parse(out).findings, asked };
  } finally {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  }
}
const about = (findings, area) => findings.filter((f) => f.area === area);

test('"unknown" is red, with what it means and where the cause is', async () => {
  const { findings, asked } = await sweep({ db: 'ok', updates: 'unknown' });
  const [finding, ...more] = about(findings, 'updates');
  assert.strictEqual(more.length, 0);
  assert.strictEqual(finding.level, 'red');
  assert.match(finding.message, /cannot read the list of Player releases\. After two hours of that no screen is offered an update/);
  assert.match(finding.message, /owner console → Player updates/);
  // Read from the answer the sweep already fetches: three production requests, as before.
  assert.deepStrictEqual(asked, ['/health', '/health/ready', '/health/emergency-path']);
  // The health findings themselves are not affected by it.
  assert.deepStrictEqual(about(findings, 'prod').map((f) => f.level), ['ok', 'ok', 'ok']);
});

test('"ok" is one green line', async () => {
  const { findings } = await sweep({ db: 'ok', updates: 'ok' });
  assert.deepStrictEqual(about(findings, 'updates').map((f) => f.level), ['ok']);
});

test('an API that does not report it is not judged', async () => {
  for (const checks of [{ db: 'ok' }, undefined]) {
    const { findings } = await sweep(checks);
    assert.deepStrictEqual(about(findings, 'updates'), []);
  }
});
