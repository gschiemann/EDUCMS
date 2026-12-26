'use strict';
/**
 * scripts/archive-test-tenants.cjs over a stand-in database client. Nothing
 * here connects to anything.  Run: node --test scripts/__tests__/archive-test-tenants.test.cjs
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { main, SYSTEM_TENANT, REMOTE_FLAG } = require('../archive-test-tenants.cjs');

const LOCAL = 'postgresql://x:x@localhost:5432/x';
const REMOTE = 'postgresql://x:hunter2@db.example.com:5432/x';

const tenants = () => [
  { id: SYSTEM_TENANT, slug: 'system', name: 'System' },
  { id: 'a', slug: 'old-demo', name: 'Old demo' },
  { id: 'b', slug: 'second-demo', name: 'Second demo' },
  { id: 'real', slug: 'real-school', name: 'Real School', paired: 0 },
  { id: 'real-east', slug: 'real-east', name: 'East campus', parent_id: 'real', paired: 3 },
  { id: 'alert', slug: 'alert-school', name: 'Alert School', emergency_status: 'CRITICAL' },
  { id: 'note', slug: 'note-school', name: 'Note School', messages: 1 },
  { id: 'gone', slug: 'gone', name: 'Gone', archived_at: '2026-07-23' },
];

/** The queries the script sends, answered from an array. */
function world({ url = LOCAL, host, onLock } = {}) {
  const rows = tenants();
  const log = [];
  const lines = [];
  const state = { connected: false, ended: false };
  let undo = null;
  const client = {
    host: host ?? new URL(url).hostname,
    connect: async () => { state.connected = true; },
    end: async () => { state.ended = true; },
    query: async (sql, params = []) => {
      log.push(sql);
      if (sql === 'BEGIN') { undo = rows.map((r) => ({ ...r })); return { rows: [] }; }
      if (sql === 'COMMIT') return { rows: [] };
      if (sql === 'ROLLBACK') { rows.splice(0, rows.length, ...undo); return { rows: [] }; }
      if (sql.includes('FOR UPDATE')) { onLock?.(rows); return { rows: [] }; }
      if (sql.startsWith('SELECT id, name, slug')) return { rows: rows.filter((r) => r.id === params[0] || r.slug === params[0]) };
      if (sql.startsWith('WITH RECURSIVE')) {
        const ids = new Set([params[0]]);
        for (let grew = true; grew;) {
          grew = false;
          for (const r of rows) if (ids.has(r.parent_id) && !ids.has(r.id)) { ids.add(r.id); grew = true; }
        }
        return {
          rows: rows.filter((r) => ids.has(r.id)).map((r) => ({
            name: r.name, emergency_status: r.emergency_status ?? 'INACTIVE', paired: r.paired ?? 0, messages: r.messages ?? 0,
          })),
        };
      }
      if (sql.startsWith('INSERT INTO audit_logs')) { state.audit = [...(state.audit ?? []), params]; return { rows: [] }; }
      if (sql.startsWith('UPDATE tenants')) {
        rows.find((r) => r.id === params[0]).archived_at = sql.includes('NULL') ? null : 'now';
        return { rows: [] };
      }
      throw new Error(`not modelled: ${sql}`);
    },
  };
  const run = (...args) => main({
    args, env: { DATABASE_URL: url }, createClient: () => client,
    out: (s) => lines.push(s), err: (s) => lines.push(s),
  });
  const archived = () => rows.filter((r) => r.archived_at).map((r) => r.id);
  const wrote = () => log.some((q) => /^(BEGIN|INSERT|UPDATE|DELETE)/.test(q));
  return { run, archived, wrote, state, text: () => lines.join('\n') };
}

test('--apply without a name archives nobody and does not connect', async () => {
  const w = world();
  assert.equal(await w.run('--apply'), 2);
  assert.equal(w.state.connected, false);
});

test('a mistyped option stops it', async () => {
  const w = world();
  assert.equal(await w.run('a', '--aply'), 2);
  assert.equal(w.state.connected, false);
});

test('the dry run is the default and writes nothing', async () => {
  const w = world();
  assert.equal(await w.run('old-demo'), 0);
  assert.match(w.text(), /Old demo {2}a/);
  assert.match(w.text(), /DRY RUN/);
  assert.equal(w.wrote(), false);
});

test('--apply archives the named customers only, with an activity row each', async () => {
  const w = world();
  assert.equal(await w.run('old-demo', 'b', '--apply'), 0);
  assert.deepEqual(w.archived(), ['a', 'b', 'gone']);
  assert.deepEqual(w.state.audit.map((p) => [p[1], p[2]]), [['TENANT_ARCHIVED', 'a'], ['TENANT_ARCHIVED', 'b']]);
  assert.equal(w.state.ended, true);
});

for (const [name, why] of [
  ['real-east', /3 paired screens/],
  ['real', /East campus has 3 paired screens/],
  ['alert', /alert or a message on/],
  ['note', /alert or a message on/],
  [SYSTEM_TENANT, /platform's own record/],
  ['gone', /archived already/],
  ['nobody', /no such customer/],
]) {
  test(`refuses "${name}", and archives none of the others named with it`, async () => {
    const w = world();
    assert.equal(await w.run('a', name, '--apply'), 1);
    assert.match(w.text(), why);
    assert.deepEqual(w.archived(), ['gone']);
    assert.equal(w.wrote(), false);
  });
}

test('a screen paired between the check and the change stops the change', async () => {
  const w = world({ onLock: (rows) => { rows.find((r) => r.id === 'a').paired = 1; } });
  assert.equal(await w.run('a', '--apply'), 1);
  assert.equal(w.state.audit, undefined);
  assert.match(w.text(), /not changed: Old demo/);
});

test('a database elsewhere needs its own flag, also for a dry run, and no password is printed', async () => {
  for (const args of [['a'], ['a', '--apply']]) {
    const w = world({ url: REMOTE });
    assert.equal(await w.run(...args), 1);
    assert.equal(w.state.connected, false);
    assert.match(w.text(), /db\.example\.com/);
    assert.doesNotMatch(w.text(), /hunter2/);
  }
  const w = world({ url: REMOTE });
  assert.equal(await w.run('a', '--apply', REMOTE_FLAG), 0);
  assert.deepEqual(w.archived(), ['a', 'gone']);
});

test('a local address that makes the driver dial another host is a database elsewhere', async () => {
  const w = world({ url: `${LOCAL}?host=db.example.com`, host: 'db.example.com' });
  assert.equal(await w.run('a', '--apply'), 1);
  assert.equal(w.state.connected, false);
  // The real driver is what tells us: it reports the host it would dial.
  const { Client } = require('pg');
  assert.equal(new Client({ connectionString: `${LOCAL}?host=db.example.com` }).host, 'db.example.com');
});

test('--restore is a dry run too, then brings one back with an activity row', async () => {
  const dry = world();
  assert.equal(await dry.run('--restore', 'gone'), 0);
  assert.equal(dry.wrote(), false);
  const w = world();
  assert.equal(await w.run('--restore', 'gone', '--apply'), 0);
  assert.deepEqual(w.archived(), []);
  assert.deepEqual(w.state.audit.map((p) => [p[1], p[2]]), [['TENANT_UNARCHIVED', 'gone']]);
  const not = world();
  assert.equal(await not.run('--restore', 'a', '--apply'), 1);
});

test('without DATABASE_URL anywhere it stops', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'archive-'));
  try {
    const lines = [];
    const code = await main({ args: ['a'], env: {}, root, createClient: () => assert.fail('must not connect'), err: (s) => lines.push(s) });
    assert.equal(code, 2);
    assert.match(lines.join('\n'), /DATABASE_URL is not set/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
