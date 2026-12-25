/**
 * scripts/storage-copy.mjs against a fake storage server that answers like
 * supabase/storage-api. No real server is ever contacted.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { createHash, randomBytes } = require('node:crypto');
const { pathToFileURL } = require('node:url');

const SCRIPT = path.join(__dirname, '..', 'storage-copy.mjs');
const KEY = 'test-service-key-0123456789';
const load = () => import(pathToFileURL(SCRIPT).href);
const sha = (b) => createHash('sha256').update(b).digest('hex');

// ------------------------------------------------------------ fake server

async function fakeStorage(t, { pageCap = 1000 } = {}) {
  const buckets = new Map(); // id -> { settings, objects: Map(name -> object) }
  const requests = [];
  let version = 0;
  const api = {
    buckets,
    requests,
    fault: null, // (info) => undefined | '500' | 'drop' | 'truncate' | 'short' | 'corrupt' | '401-echo' | 'redirect'
    addBucket(id, settings = {}) {
      buckets.set(id, { settings: { public: true, file_size_limit: null, allowed_mime_types: null, ...settings }, objects: new Map() });
    },
    put(bucket, name, body, meta = {}) {
      if (!buckets.has(bucket)) api.addBucket(bucket);
      const data = Buffer.from(body);
      version++;
      buckets.get(bucket).objects.set(name, {
        data,
        contentType: meta.contentType ?? 'image/png',
        cacheControl: meta.cacheControl ?? 'max-age=31536000',
        etag: `"${createHash('md5').update(data).digest('hex')}"`,
        updatedAt: new Date(1_700_000_000_000 + version * 1000).toISOString(),
      });
    },
    get: (bucket, name) => buckets.get(bucket)?.objects.get(name),
    count: (method, prefix) => requests.filter((r) => r.method === method && r.path.startsWith(prefix)).length,
    writes: () => requests.filter((r) => r.method !== 'GET' && !r.path.startsWith('/storage/v1/object/list/')),
  };

  const json = (res, status, body) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  // storage-api style: HTTP 400 with the real code inside.
  const fail = (res, code, message) => json(res, 400, { statusCode: String(code), error: message, message });

  const listing = (bucket, { prefix = '', limit = 100, offset = 0 }) => {
    const under = prefix ? `${prefix}/` : '';
    const rows = new Map();
    for (const [name, o] of buckets.get(bucket).objects) {
      if (!name.startsWith(under)) continue;
      const rest = name.slice(under.length);
      const slash = rest.indexOf('/');
      if (slash >= 0) rows.set(`d:${rest.slice(0, slash)}`, { name: rest.slice(0, slash), id: null, updated_at: null, metadata: null });
      else {
        rows.set(`f:${rest}`, {
          name: rest,
          id: sha(name).slice(0, 32),
          updated_at: o.updatedAt,
          metadata: { size: o.data.length, mimetype: o.contentType, cacheControl: o.cacheControl, eTag: o.etag },
        });
      }
    }
    const sorted = [...rows.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    const from = api.ignoreOffset ? 0 : offset;
    return sorted.slice(from, from + Math.min(limit, pageCap));
  };

  const server = http.createServer((req, res) => {
    const info = { method: req.method, path: req.url, headers: req.headers };
    requests.push(info);
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('error', () => {});
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const fault = api.fault?.(info);
      if (fault === '500') return json(res, 500, { message: 'boom' });
      if (fault === 'drop') return req.socket.destroy();
      if (fault === 'redirect') {
        res.writeHead(302, { location: 'http://127.0.0.1:1/stolen' });
        return res.end();
      }
      if (fault === '401-echo') return fail(res, 401, `bad token ${req.headers.authorization} apikey=${KEY}`);
      if (req.headers.authorization !== `Bearer ${KEY}`) return fail(res, 403, 'Invalid JWT');

      const route = req.url.replace(/^\/storage\/v1/, '');
      if (route === '/bucket' && req.method === 'GET') {
        return json(res, 200, [...buckets].map(([id, b]) => ({ id, name: id, ...b.settings })));
      }
      if (route === '/bucket' && req.method === 'POST') {
        const { id, name, ...settings } = JSON.parse(body);
        if (buckets.has(id)) return fail(res, 409, 'The resource already exists');
        api.addBucket(id, settings);
        return json(res, 200, { name });
      }
      if (route.startsWith('/object/list/') && req.method === 'POST') {
        const bucket = decodeURIComponent(route.slice('/object/list/'.length));
        if (!buckets.has(bucket)) return fail(res, 404, 'Bucket not found');
        return json(res, 200, listing(bucket, JSON.parse(body)));
      }
      const m = /^\/object\/([^/]+)\/(.+)$/.exec(route);
      if (!m) return fail(res, 404, 'no route');
      const bucket = buckets.get(decodeURIComponent(m[1]));
      const name = m[2].split('/').map(decodeURIComponent).join('/');
      if (!bucket) return fail(res, 404, 'Bucket not found');

      if (req.method === 'GET') {
        const o = bucket.objects.get(name);
        if (!o) return fail(res, 404, 'Object not found');
        const headers = { 'content-type': o.contentType, etag: o.etag };
        if (fault === 'short') {
          // No Content-Length: the answer just ends early.
          res.writeHead(200, headers);
          return res.end(o.data.subarray(0, Math.floor(o.data.length / 2)));
        }
        res.writeHead(200, { ...headers, 'content-length': o.data.length });
        if (fault === 'truncate') {
          return res.write(o.data.subarray(0, Math.floor(o.data.length / 2)), () => res.socket.destroy());
        }
        if (fault === 'corrupt') {
          const bad = Buffer.from(o.data);
          bad[0] ^= 0xff;
          return res.end(bad);
        }
        return res.end(o.data);
      }

      if (req.method === 'POST') {
        const s = bucket.settings;
        const type = req.headers['content-type'];
        if (s.file_size_limit && body.length > s.file_size_limit) return fail(res, 413, 'The object exceeded the maximum allowed size');
        if (s.allowed_mime_types && !s.allowed_mime_types.includes(type)) return fail(res, 415, `mime type ${type} is not supported`);
        if (bucket.objects.has(name) && req.headers['x-upsert'] !== 'true') return fail(res, 409, 'The resource already exists');
        const stored = Buffer.from(body);
        if (fault === 'corrupt') stored[0] ^= 0xff;
        api.put(decodeURIComponent(m[1]), name, stored, { contentType: type, cacheControl: req.headers['cache-control'] ?? 'no-cache' });
        return json(res, 200, { Key: name });
      }
      return fail(res, 405, 'method not allowed');
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  api.url = `http://127.0.0.1:${server.address().port}`;
  return api;
}

// ------------------------------------------------------------ harness

function sandbox(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'storage-copy-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function envFile(dir, name, server, key = KEY) {
  const file = path.join(dir, `${name}.env`);
  fs.writeFileSync(file, `# comment\nDATABASE_URL=postgresql://never:read@example/db\nexport SUPABASE_URL="${server.url}/"\nSUPABASE_SERVICE_ROLE_KEY=${key}\nOTHER=1\n`);
  return file;
}

async function run(dir, args) {
  const { main } = await load();
  const lines = [];
  const code = await main(args, { out: (l) => lines.push(l), backoffMs: 1, timeoutMs: 3000, homeDir: dir });
  return { code, text: lines.join('\n') };
}

/** Every file under a folder, as relative paths. */
function walk(root, rel = '') {
  if (!fs.existsSync(path.join(root, rel))) return [];
  return fs.readdirSync(path.join(root, rel), { withFileTypes: true }).flatMap((d) => {
    const next = path.join(rel, d.name);
    return d.isDirectory() ? walk(root, next) : [next];
  });
}
const manifest = (folder) => fs.readFileSync(path.join(folder, 'manifest.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));

/** Names the real server would partly refuse; the tool must cope with all. */
const AWKWARD = [
  'tenant-a/photos/summer 2026.png',
  'tenant-a/100% #1?.png',
  'tenant-a/a+b&c=d;e,f@g$h.png',
  'tenant-a/%2e%2e%2fnot-a-parent.png',
  'tenant-a/caf\u00e9.png', // composed
  'tenant-a/cafe\u0301.png', // decomposed
  'tenant-a/Logo.PNG',
  'tenant-a/logo.png',
  'tenant-a/sign 😀.png',
  `tenant-a/${'long-'.repeat(120)}name.png`,
  'tenant-a/C:\\Windows\\evil.png',
  'tenant-a/..\\..\\escape.png',
  'tenant-a/line\nbreak.png',
  'top.png',
];

/** A source with the shapes that matter. */
async function seeded(t, options) {
  const source = await fakeStorage(t, options);
  source.addBucket('assets', { public: true, file_size_limit: 1_000_000, allowed_mime_types: ['image/png', 'video/mp4', 'application/pdf'] });
  source.addBucket('floor-plans', { public: false });
  source.addBucket('customer-invoices', { public: false, allowed_mime_types: ['application/pdf'] });
  source.addBucket('device-logs-private', { public: false });
  for (const [i, name] of AWKWARD.entries()) source.put('assets', name, `content ${i} ${name}`);
  source.put('assets', 'tenant-a/deep/er/est/clip.mp4', randomBytes(200_000), { contentType: 'video/mp4', cacheControl: 'max-age=60' });
  source.put('assets', 'tenant-a/empty.png', '');
  for (let i = 0; i < 230; i++) source.put('assets', `many/file-${String(i).padStart(4, '0')}.png`, `n${i}`);
  source.put('floor-plans', 'tenant-a/plan.png', 'private plan', { cacheControl: 'no-cache' });
  source.put('customer-invoices', 't/i/x.pdf', 'invoice', { contentType: 'application/pdf' });
  source.put('device-logs-private', 'log.txt', 'not carried');
  return source;
}
const SEEDED_COUNT = AWKWARD.length + 2 + 230 + 2;

// ------------------------------------------------------------ inventory

test('inventory: every page and folder, totals, a manifest, and nothing written to the source', async (t) => {
  const dir = sandbox(t);
  const source = await seeded(t, { pageCap: 40 }); // the server answers fewer rows than asked
  const out = path.join(dir, 'inv.jsonl');
  const r = await run(dir, ['inventory', '--from', envFile(dir, 'src', source), '--manifest', out]);
  assert.equal(r.code, 0, r.text);
  const rows = fs.readFileSync(out, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(rows.length, SEEDED_COUNT);
  assert.ok(rows.every((x) => x.path && x.bucket && x.size >= 0 && x.etag && x.updatedAt && x.contentType));
  assert.match(r.text, /floor-plans: 1 files/);
  assert.match(r.text, /no "apks" bucket/);
  assert.ok(!rows.some((x) => x.bucket === 'device-logs-private'));
  assert.equal(source.writes().length, 0);

  const all = await run(dir, ['inventory', '--from', envFile(dir, 'src', source), '--all-buckets', '--manifest', out]);
  assert.match(all.text, /device-logs-private: 1 files/);
  const missing = await run(dir, ['inventory', '--from', envFile(dir, 'src', source), '--bucket', 'nope', '--manifest', out]);
  assert.equal(missing.code, 1, missing.text);
});

// ------------------------------------------------------------ backup

test('backup: dry run writes nothing; apply is exact; a second run downloads nothing', async (t) => {
  const dir = sandbox(t);
  const source = await seeded(t);
  const from = envFile(dir, 'src', source);
  const folder = path.join(dir, 'backup');

  const dry = await run(dir, ['copy', '--from', from, '--to-dir', folder]);
  assert.equal(dry.code, 0, dry.text);
  assert.match(dry.text, /DRY RUN\. Would copy or re-check/);
  assert.ok(!fs.existsSync(folder));
  assert.equal(source.count('GET', '/storage/v1/object/'), 0);

  const first = await run(dir, ['copy', '--from', from, '--to-dir', folder, '--apply']);
  assert.equal(first.code, 0, first.text);
  const rows = manifest(folder);
  assert.equal(rows.length, SEEDED_COUNT);
  for (const row of rows) {
    const bytes = fs.readFileSync(path.join(folder, row.file));
    assert.ok(bytes.equals(source.get(row.bucket, row.name).data), row.name);
    assert.equal(row.sha256, sha(bytes));
    // Nothing from the name reaches the disk except a plain extension.
    assert.match(row.file, /^objects\/[a-z-]+\/[0-9a-f]{2}\/[0-9a-f]{64}(\.[a-z0-9]{1,8})?$/);
  }
  assert.equal(new Set(rows.map((x) => x.file.toLowerCase())).size, SEEDED_COUNT, 'no two names share a file, whatever the disk does with case');
  assert.equal(walk(folder).filter((f) => f.startsWith('objects')).length, SEEDED_COUNT);
  assert.equal(source.writes().length, 0);

  const downloads = source.count('GET', '/storage/v1/object/');
  const second = await run(dir, ['copy', '--from', from, '--to-dir', folder, '--apply']);
  assert.equal(second.code, 0, second.text);
  assert.match(second.text, new RegExp(`Copied 0 files .*identical: ${SEEDED_COUNT}\\.`));
  assert.equal(source.count('GET', '/storage/v1/object/'), downloads, 'proven copies are not fetched again');

  const same = await run(dir, ['verify', '--from', from, '--to-dir', folder, '--deep']);
  assert.equal(same.code, 0, same.text);
});

test('backup: a damaged or changed file is not overwritten without --replace-different; verify names what differs', async (t) => {
  const dir = sandbox(t);
  const source = await fakeStorage(t);
  source.put('assets', 'a.png', 'first version');
  source.put('assets', 'b.png', 'stays');
  source.put('assets', 'gone.png', 'deleted later');
  const from = envFile(dir, 'src', source);
  const folder = path.join(dir, 'backup');
  assert.equal((await run(dir, ['copy', '--from', from, '--to-dir', folder, '--apply'])).code, 0);

  source.put('assets', 'a.png', 'SECOND version'); // one byte longer
  source.put('assets', 'new.png', 'new');
  const fileOf = (name) => path.join(folder, manifest(folder).find((x) => x.name === name).file);

  const check = await run(dir, ['verify', '--from', from, '--to-dir', folder]);
  assert.equal(check.code, 1);
  assert.match(check.text, /MISSING from the copy \(1\):\n {2}- assets\/new\.png/);
  assert.match(check.text, /DIFFERENT \(1\):\n {2}- assets\/a\.png/);

  const refused = await run(dir, ['copy', '--from', from, '--to-dir', folder, '--apply']);
  assert.equal(refused.code, 1, refused.text);
  assert.match(refused.text, /1 files on the target differ .*NOT overwritten/);
  assert.equal(fs.readFileSync(fileOf('a.png'), 'utf8'), 'first version');

  source.buckets.get('assets').objects.delete('gone.png');
  const replaced = await run(dir, ['copy', '--from', from, '--to-dir', folder, '--apply', '--replace-different']);
  assert.equal(replaced.code, 0, replaced.text);
  assert.match(replaced.text, /1 files that differed were overwritten/);
  assert.equal(fs.readFileSync(fileOf('a.png'), 'utf8'), 'SECOND version');
  assert.equal(fs.readFileSync(fileOf('gone.png'), 'utf8'), 'deleted later', 'nothing is ever deleted from the backup');

  const after = await run(dir, ['verify', '--from', from, '--to-dir', folder, '--deep']);
  assert.equal(after.code, 0, after.text);
  assert.match(after.text, /keeps 1 files that were removed/);

  // Same size, different bytes: only --deep can see it.
  fs.writeFileSync(fileOf('b.png'), 'stayz');
  assert.equal((await run(dir, ['verify', '--from', from, '--to-dir', folder])).code, 0);
  const deep = await run(dir, ['verify', '--from', from, '--to-dir', folder, '--deep']);
  assert.equal(deep.code, 1);
  assert.match(deep.text, /assets\/b\.png: the copy in the folder is damaged/);
  fs.writeFileSync(path.join(folder, 'objects', 'assets', 'stray.bin'), 'x');
  assert.match((await run(dir, ['verify', '--from', from, '--to-dir', folder])).text, /file not in the manifest/);
});

test('inventory: files that arrive while a folder is read push the rest along; a server stuck on one page is named', async (t) => {
  const dir = sandbox(t);
  const source = await fakeStorage(t, { pageCap: 1 });
  for (const n of ['x', 'y', 'z']) source.put('assets', `${n}.png`, n);
  let arrivals = 3;
  source.fault = ({ path: p }) => {
    // Each new name sorts first, so the next page starts with one already read.
    if (p.startsWith('/storage/v1/object/list/') && arrivals > 0) source.put('assets', `a${arrivals--}.png`, 'new');
  };
  const file = path.join(dir, 'm.jsonl');
  const r = await run(dir, ['inventory', '--from', envFile(dir, 'src', source), '--manifest', file]);
  assert.equal(r.code, 0, r.text);
  for (const n of ['x', 'y', 'z']) assert.match(fs.readFileSync(file, 'utf8'), new RegExp(`"${n}\\.png"`));

  source.ignoreOffset = true;
  const stuck = await run(dir, ['inventory', '--from', envFile(dir, 'src', source), '--manifest', path.join(dir, 'n.jsonl')]);
  assert.equal(stuck.code, 1);
  assert.match(stuck.text, /the server keeps returning the same page/);
});

test('backup: 5xx, dropped connections, truncated and short answers are retried', async (t) => {
  const dir = sandbox(t);
  const source = await fakeStorage(t);
  for (const n of ['a', 'b', 'c', 'd']) source.put('assets', `${n}.png`, `${n} `.repeat(5000));
  const seen = new Map();
  const script = { 'a.png': '500', 'b.png': 'drop', 'c.png': 'truncate', 'd.png': 'short' };
  let listFailures = 2;
  source.fault = ({ method, path: p }) => {
    if (p.startsWith('/storage/v1/object/list/')) return listFailures-- > 0 ? '500' : undefined;
    const name = p.split('/').pop();
    if (method !== 'GET' || !script[name]) return undefined;
    seen.set(name, (seen.get(name) ?? 0) + 1);
    return seen.get(name) <= 2 ? script[name] : undefined;
  };
  const folder = path.join(dir, 'backup');
  const r = await run(dir, ['copy', '--from', envFile(dir, 'src', source), '--to-dir', folder, '--apply']);
  assert.equal(r.code, 0, r.text);
  assert.deepEqual([...seen.values()], [3, 3, 3, 3]);
  for (const row of manifest(folder)) assert.ok(fs.readFileSync(path.join(folder, row.file)).equals(source.get('assets', row.name).data));
});

test('backup: a partly failed run lists every failure, exits 1, keeps no half file, and resumes', async (t) => {
  const dir = sandbox(t);
  const source = await fakeStorage(t);
  for (const n of ['ok', 'bad1', 'bad2']) source.put('assets', `${n}.png`, n.repeat(1000));
  source.fault = ({ method, path: p }) => (method === 'GET' && p.includes('bad') ? 'truncate' : undefined);
  const from = envFile(dir, 'src', source);
  const folder = path.join(dir, 'backup');
  const r = await run(dir, ['copy', '--from', from, '--to-dir', folder, '--apply']);
  assert.equal(r.code, 1);
  assert.match(r.text, /Failures \(2\):/);
  assert.match(r.text, /assets\/bad1\.png: download/);
  assert.match(r.text, /assets\/bad2\.png: download/);
  assert.equal(walk(folder).filter((f) => f.startsWith('objects')).length, 1);
  assert.equal(walk(folder).filter((f) => f.startsWith('tmp')).length, 0);

  // An interrupted run can leave half a manifest line behind.
  fs.appendFileSync(path.join(folder, 'manifest.jsonl'), '{"bucket":"assets","na');
  source.fault = null;
  const again = await run(dir, ['copy', '--from', from, '--to-dir', folder, '--apply']);
  assert.equal(again.code, 0, again.text);
  assert.match(again.text, /Copied 2 files .*identical: 1\./);
  assert.equal(manifest(folder).length, 3);
});

test('backup: a file that changes or disappears between listing and copying', async (t) => {
  const dir = sandbox(t);
  const source = await fakeStorage(t);
  source.put('assets', 'moving.png', 'short');
  source.put('assets', 'vanishing.png', 'here now');
  let changed = false;
  source.fault = ({ method, path: p }) => {
    if (method === 'GET' && p.endsWith('/moving.png') && !changed) {
      changed = true;
      source.put('assets', 'moving.png', 'a much longer replacement');
    }
    if (method === 'GET' && p.endsWith('/vanishing.png')) source.buckets.get('assets').objects.delete('vanishing.png');
    return undefined;
  };
  const folder = path.join(dir, 'backup');
  const r = await run(dir, ['copy', '--from', envFile(dir, 'src', source), '--to-dir', folder, '--apply', '--concurrency', '1']);
  assert.equal(r.code, 1, r.text);
  assert.match(r.text, /vanishing\.png: /);
  const [row] = manifest(folder);
  assert.equal(row.name, 'moving.png');
  assert.equal(row.size, 'a much longer replacement'.length);
  assert.equal(fs.readFileSync(path.join(folder, row.file), 'utf8'), 'a much longer replacement');
});

test('names with ".." or empty parts are refused out loud and nothing leaves the folder', async (t) => {
  const dir = sandbox(t);
  const source = await fakeStorage(t);
  const hostile = ['../../../escaped.txt', 'a/../../b.txt', '/etc/passwd', 'x//y.png', 'a/./b.png'];
  for (const name of hostile) source.put('assets', name, 'hostile');
  source.put('assets', 'fine.png', 'fine');
  const folder = path.join(dir, 'nest', 'backup');
  const r = await run(dir, ['copy', '--from', envFile(dir, 'src', source), '--to-dir', folder, '--apply']);
  assert.equal(r.code, 1, r.text);
  assert.match(r.text, /cannot be requested safely/);
  assert.match(r.text, /Copied 1 files/);
  assert.equal(walk(dir).filter((f) => !f.startsWith(path.join('nest', 'backup')) && f !== 'src.env').length, 0);
  assert.ok(!source.requests.some((x) => x.path.includes('..')));

  const { localFile } = await load();
  for (const name of [...hostile, 'C:\\x', 'nul\0byte', 'x'.repeat(5000)]) {
    const file = localFile(folder, 'assets', name);
    assert.ok(file.startsWith(path.join(folder, 'objects', 'assets') + path.sep), name);
    assert.ok(path.basename(file).length < 80);
  }
  assert.throws(() => localFile(folder, '..', 'x'));
});

// ------------------------------------------------------------ server to server, restore

test('server to server: creates buckets with the same settings, keeps headers, resumes by proof', async (t) => {
  const dir = sandbox(t);
  const source = await seeded(t);
  const target = await fakeStorage(t);
  const from = envFile(dir, 'src', source);
  const to = envFile(dir, 'dst', target);

  const dry = await run(dir, ['copy', '--from', from, '--to', to]);
  assert.equal(dry.code, 0, dry.text);
  assert.match(dry.text, /Would create bucket floor-plans \(private\)/);
  assert.equal(target.writes().length, 0);

  const first = await run(dir, ['copy', '--from', from, '--to', to, '--apply']);
  assert.equal(first.code, 0, first.text);
  for (const bucket of ['assets', 'floor-plans', 'customer-invoices']) {
    assert.deepEqual(target.buckets.get(bucket).settings, source.buckets.get(bucket).settings, bucket);
    for (const [name, o] of source.buckets.get(bucket).objects) {
      const copy = target.get(bucket, name);
      assert.ok(copy?.data.equals(o.data), name);
      assert.equal(copy.contentType, o.contentType);
      assert.equal(copy.cacheControl, o.cacheControl);
    }
  }
  assert.ok(!target.buckets.has('device-logs-private'));
  assert.equal(source.writes().length, 0);
  assert.ok(!target.requests.some((x) => x.method === 'DELETE' || x.method === 'PUT'));

  const before = [source, target].map((s) => s.count('GET', '/storage/v1/object/'));
  const second = await run(dir, ['copy', '--from', from, '--to', to, '--apply']);
  assert.equal(second.code, 0, second.text);
  assert.match(second.text, /Copied 0 files/);
  assert.deepEqual([source, target].map((s) => s.count('GET', '/storage/v1/object/')), before);

  const same = await run(dir, ['verify', '--from', from, '--to', to, '--deep']);
  assert.equal(same.code, 0, same.text);

  target.put('assets', 'only-on-target.png', 'x');
  target.put('floor-plans', 'tenant-a/plan.png', 'PRIVATE PLAN', { cacheControl: 'no-cache' }); // same size
  target.buckets.get('assets').objects.delete('top.png');
  const shallow = await run(dir, ['verify', '--from', from, '--to', to]);
  assert.equal(shallow.code, 1);
  assert.match(shallow.text, /MISSING from the copy \(1\):\n {2}- assets\/top\.png/);
  assert.match(shallow.text, /EXTRA in the copy \(1\):\n {2}- assets\/only-on-target\.png/);
  const deep = await run(dir, ['verify', '--from', from, '--to', to, '--deep']);
  assert.match(deep.text, /floor-plans\/tenant-a\/plan\.png: contents \(hash\)/);

  const third = await run(dir, ['copy', '--from', from, '--to', to, '--apply']);
  assert.equal(third.code, 1, third.text);
  assert.match(third.text, /1 files on the target differ/);
  assert.equal(target.get('floor-plans', 'tenant-a/plan.png').data.toString(), 'PRIVATE PLAN');
  assert.equal(target.get('assets', 'top.png').data.length, source.get('assets', 'top.png').data.length);
  const fourth = await run(dir, ['copy', '--from', from, '--to', to, '--apply', '--replace-different']);
  assert.equal(fourth.code, 0, fourth.text);
  assert.equal(target.get('floor-plans', 'tenant-a/plan.png').data.toString(), 'private plan');
  assert.ok(target.get('assets', 'only-on-target.png'), 'nothing is deleted on the target');
});

test('server to server: a target that stores wrong bytes is caught; 5xx and drops on upload are retried', async (t) => {
  const dir = sandbox(t);
  const source = await fakeStorage(t);
  for (const n of ['wrong', 'flaky', 'dropped']) source.put('assets', `${n}.png`, n.repeat(2000));
  const target = await fakeStorage(t);
  const tries = new Map();
  // The temporary folder the tool passes files through.
  const spools = () => fs.readdirSync(os.tmpdir()).filter((n) => /^storage-copy-[A-Za-z0-9]{6}$/.test(n));
  const spoolsBefore = spools();
  target.fault = ({ method, path: p }) => {
    const name = p.split('/').pop();
    if (method !== 'POST' || !p.startsWith('/storage/v1/object/assets/')) return undefined;
    tries.set(name, (tries.get(name) ?? 0) + 1);
    if (name === 'wrong.png') return 'corrupt';
    if (name === 'flaky.png' && tries.get(name) < 3) return '500';
    if (name === 'dropped.png' && tries.get(name) < 2) return 'drop';
    return undefined;
  };
  const r = await run(dir, ['copy', '--from', envFile(dir, 'src', source), '--to', envFile(dir, 'dst', target), '--apply']);
  assert.equal(r.code, 1, r.text);
  assert.match(r.text, /assets\/wrong\.png: what the target stored is not what was sent/);
  assert.match(r.text, /Copied 2 files .*Failed: 1\./);
  assert.equal(tries.get('wrong.png'), 5);
  assert.deepEqual(spools(), spoolsBefore, 'no customer file is left in the temporary folder');
});

test('server to server: wrong hash from the source, and a private bucket that is public on the target', async (t) => {
  const dir = sandbox(t);
  const source = await fakeStorage(t);
  source.addBucket('floor-plans', { public: false });
  source.put('floor-plans', 'plan.png', 'secret layout');
  source.put('assets', 'big.png', 'z'.repeat(100));
  source.addBucket('assets', { public: true, file_size_limit: 10 });
  source.put('assets', 'big.png', 'z'.repeat(100));
  const target = await fakeStorage(t);
  target.addBucket('floor-plans', { public: true });
  const r = await run(dir, ['copy', '--from', envFile(dir, 'src', source), '--to', envFile(dir, 'dst', target), '--apply']);
  assert.equal(r.code, 1, r.text);
  assert.match(r.text, /floor-plans: it is PRIVATE at the source but PUBLIC on the target/);
  assert.equal(target.buckets.get('floor-plans').objects.size, 0);
  assert.match(r.text, /assets\/big\.png: upload: 413 .*raise its upload limit/);
});

test('a file the listing did not show is never overwritten', async (t) => {
  const dir = sandbox(t);
  const source = await fakeStorage(t);
  source.put('assets', 'a.png', 'from the source');
  const target = await fakeStorage(t);
  target.put('assets', 'a.png', 'already on the target');
  let posts = 0;
  target.fault = ({ method, path: p }) => {
    if (p.startsWith('/storage/v1/object/list/')) return '500';
    if (method === 'POST' && p.startsWith('/storage/v1/object/assets/')) return ++posts === 1 ? '500' : undefined;
    return undefined;
  };
  const r = await run(dir, ['copy', '--from', envFile(dir, 'src', source), '--to', envFile(dir, 'dst', target), '--apply']);
  assert.equal(r.code, 1, r.text);
  assert.match(r.text, /upload: 409/);
  assert.equal(target.get('assets', 'a.png').data.toString(), 'already on the target');
});

test('a key that sees nothing, or a bucket that suddenly lists empty, is a failure and marks nothing removed', async (t) => {
  const dir = sandbox(t);
  const source = await fakeStorage(t);
  source.put('assets', 'a.png', 'a');
  const from = envFile(dir, 'src', source);
  const folder = path.join(dir, 'backup');
  assert.equal((await run(dir, ['copy', '--from', from, '--to-dir', folder, '--apply'])).code, 0);

  source.buckets.get('assets').objects.clear();
  const emptied = await run(dir, ['copy', '--from', from, '--to-dir', folder, '--apply']);
  assert.equal(emptied.code, 1, emptied.text);
  assert.match(emptied.text, /lists as EMPTY/);
  assert.notEqual(manifest(folder)[0].inSource, false);

  source.buckets.clear(); // what a key without rights sees
  for (const args of [['copy', '--from', from, '--to-dir', folder, '--apply'], ['verify', '--from', from, '--to-dir', folder], ['inventory', '--from', from, '--manifest', path.join(dir, 'i.jsonl')]]) {
    const r = await run(dir, args);
    assert.equal(r.code, 1, r.text);
    assert.match(r.text, /none of the buckets are there/);
  }
});

test('restore: from the folder back to an empty server, exactly; a damaged backup file is not uploaded', async (t) => {
  const dir = sandbox(t);
  const source = await seeded(t);
  source.put('assets', 'gone.png', 'removed by a customer');
  const from = envFile(dir, 'src', source);
  const folder = path.join(dir, 'backup');
  assert.equal((await run(dir, ['copy', '--from', from, '--to-dir', folder, '--apply'])).code, 0);
  source.buckets.get('assets').objects.delete('gone.png');
  assert.equal((await run(dir, ['copy', '--from', from, '--to-dir', folder, '--apply'])).code, 0);

  const target = await fakeStorage(t);
  const to = envFile(dir, 'dst', target);
  const dry = await run(dir, ['copy', '--from-dir', folder, '--to', to]);
  assert.equal(dry.code, 0, dry.text);
  assert.equal(target.writes().length, 0);

  const row = manifest(folder).find((x) => x.name === 'top.png');
  const good = fs.readFileSync(path.join(folder, row.file));
  fs.writeFileSync(path.join(folder, row.file), 'rot');
  // A manifest that points elsewhere must not be believed.
  const rows = manifest(folder).map((x) => (x.name === 'many/file-0000.png' ? { ...x, file: '../../src.env' } : x));
  fs.writeFileSync(path.join(folder, 'manifest.jsonl'), rows.map((x) => `${JSON.stringify(x)}\n`).join(''));

  const r = await run(dir, ['copy', '--from-dir', folder, '--to', to, '--apply']);
  assert.equal(r.code, 1, r.text);
  assert.match(r.text, /assets\/top\.png: the file in the backup folder is damaged/);
  assert.match(r.text, /Leaving out 1 files/);
  assert.equal(target.get('assets', 'top.png'), undefined);
  assert.equal(target.get('assets', 'gone.png'), undefined);
  assert.equal(target.get('assets', 'many/file-0000.png').data.toString(), 'n0');

  fs.writeFileSync(path.join(folder, row.file), good);
  const again = await run(dir, ['copy', '--from-dir', folder, '--to', to, '--apply']);
  assert.equal(again.code, 0, again.text);
  assert.match(again.text, /Copied 1 files/);
  for (const [name, o] of source.buckets.get('assets').objects) {
    assert.ok(target.get('assets', name)?.data.equals(o.data), name);
    assert.equal(target.get('assets', name).cacheControl, o.cacheControl);
    assert.equal(target.get('assets', name).contentType, o.contentType);
  }
  assert.equal(target.buckets.get('floor-plans').settings.public, false);
  const proof = await run(dir, ['verify', '--from', to, '--to-dir', folder, '--deep']);
  assert.equal(proof.code, 0, proof.text);

  // A restored server that lacks a whole bucket is not "the same".
  target.buckets.delete('customer-invoices');
  const holed = await run(dir, ['verify', '--from', to, '--to-dir', folder]);
  assert.equal(holed.code, 1, holed.text);
  assert.match(holed.text, /customer-invoices\/t\/i\/x\.pdf/);
});

// ------------------------------------------------------------ refusals and secrets

test('refusals: same server, the repository folder, http elsewhere, unknown arguments', async (t) => {
  const dir = sandbox(t);
  const source = await fakeStorage(t);
  source.put('assets', 'a.png', 'a');
  const from = envFile(dir, 'src', source);
  const twin = path.join(dir, 'twin.env');
  fs.writeFileSync(twin, `SUPABASE_URL=${source.url.replace('127.0.0.1', 'localhost')}\nSUPABASE_SERVICE_ROLE_KEY=${KEY}\n`);
  for (const args of [['copy', '--from', from, '--to', from], ['copy', '--from', from, '--to', twin, '--apply'], ['verify', '--from', from, '--to', twin]]) {
    const r = await run(dir, args);
    assert.equal(r.code, 2, r.text);
    assert.match(r.text, /same server/);
  }
  const inside = await run(dir, ['copy', '--from', from, '--to-dir', path.join(__dirname, 'never-created'), '--apply']);
  assert.equal(inside.code, 2, inside.text);
  assert.ok(!fs.existsSync(path.join(__dirname, 'never-created')));

  const remote = path.join(dir, 'remote.env');
  fs.writeFileSync(remote, `SUPABASE_URL=http://storage.example.invalid\nSUPABASE_SERVICE_ROLE_KEY=${KEY}\n`);
  assert.equal((await run(dir, ['inventory', '--from', remote])).code, 2);

  for (const args of [[], ['delete'], ['copy', '--from', from], ['copy', '--from', from, '--to-dir', dir, '--to', twin], ['inventory', '--from', from, '--apply'], ['copy', KEY]]) {
    const r = await run(dir, args);
    assert.equal(r.code, 2, `${args[0]}: ${r.text}`);
    assert.ok(!r.text.includes(KEY));
  }
  assert.equal(source.writes().length, 0);
});

test('the key is never printed, even when a server echoes it, and a redirect is not followed', async (t) => {
  const dir = sandbox(t);
  const source = await fakeStorage(t);
  source.put('assets', 'a.png', 'a');
  const jwt = 'eyJhbGciOi.eyJyb2xlIjoi.c2lnbmF0dXJl';
  const from = envFile(dir, 'src', source);
  source.fault = () => '401-echo';
  const echoed = await run(dir, ['inventory', '--from', from, '--manifest', path.join(dir, 'i.jsonl')]);
  assert.equal(echoed.code, 1);
  assert.ok(!echoed.text.includes(KEY), echoed.text);
  assert.match(echoed.text, /\[key\]/);

  const other = envFile(dir, 'jwt', source, jwt);
  const rejected = await run(dir, ['inventory', '--from', other, '--manifest', path.join(dir, 'i.jsonl')]);
  assert.ok(!rejected.text.includes(jwt), rejected.text);

  source.fault = () => 'redirect';
  const redirected = await run(dir, ['inventory', '--from', from, '--manifest', path.join(dir, 'i.jsonl')]);
  assert.equal(redirected.code, 1);
  assert.match(redirected.text, /302/);
});

// ------------------------------------------------------------ memory

test('a 50 MB file is streamed, not held in memory (backup and server to server)', async (t) => {
  const dir = sandbox(t);
  const source = await fakeStorage(t);
  const target = await fakeStorage(t);
  source.put('assets', 'big.bin', randomBytes(50 * 1024 * 1024), { contentType: 'video/mp4' });
  const from = envFile(dir, 'src', source);
  const to = envFile(dir, 'dst', target);

  // In its own process, so the fake servers' copies do not count.
  const child = path.join(dir, 'measure.mjs');
  fs.writeFileSync(
    child,
    `import { main } from ${JSON.stringify(pathToFileURL(SCRIPT).href)};
const [from, to, folder, home] = process.argv.slice(2);
const io = { out: (l) => process.stderr.write(l + '\\n'), homeDir: home };
const before = process.resourceUsage().maxRSS;
const a = await main(['copy', '--from', from, '--to-dir', folder, '--apply'], io);
const b = await main(['copy', '--from', from, '--to', to, '--apply'], io);
process.stdout.write(JSON.stringify({ a, b, grewKb: process.resourceUsage().maxRSS - before }));
`,
  );
  const out = await new Promise((resolve, reject) => {
    execFile(process.execPath, ['--max-semi-space-size=1', child, from, to, path.join(dir, 'backup'), dir], (e, stdout, stderr) =>
      e ? reject(new Error(stderr || e.message)) : resolve(stdout),
    );
  });
  const { a, b, grewKb } = JSON.parse(out);
  t.diagnostic(`peak memory grew by ${Math.round(grewKb / 1024)} MB`);
  assert.equal(a, 0);
  assert.equal(b, 0);
  assert.equal(target.get('assets', 'big.bin').data.length, 50 * 1024 * 1024);
  // The file passes through four times (two downloads, one upload, one read-back)
  // plus disk reads; holding it even once per pass would blow well past this.
  assert.ok(grewKb < MEMORY_CEILING_KB, `peak memory grew by ${Math.round(grewKb / 1024)} MB`);
});
const MEMORY_CEILING_KB = 160 * 1024;
