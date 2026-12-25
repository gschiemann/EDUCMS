#!/usr/bin/env node
/**
 * storage-copy.mjs - back up, restore, move and prove the files in storage.
 * Zero dependencies, Node 22. How to use it: docs/STORAGE-BACKUP.md.
 *
 *   inventory --from FILE.env [--bucket NAME ...] [--manifest FILE]
 *   copy      --from FILE.env --to-dir FOLDER      (backup)
 *   copy      --from FILE.env --to FILE.env        (server to server)
 *   copy      --from-dir FOLDER --to FILE.env      (restore)
 *   verify    --from FILE.env (--to-dir FOLDER | --to FILE.env) [--deep]
 *
 * copy is a dry run until --apply. The source is only ever read. Nothing on a
 * target is deleted. Exit 0 = done, 1 = something failed or differs, 2 = the
 * command was refused before it touched anything.
 *
 * It speaks the storage REST dialect the API uses (supabase/storage-api):
 * GET/POST /storage/v1/bucket, POST /storage/v1/object/list/{bucket},
 * GET/POST /storage/v1/object/{bucket}/{name}.
 */
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { Transform, Writable } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';

/**
 * The buckets that hold something we cannot make again. Left out on purpose:
 * import-staging, device-logs-private and both bug-screenshot buckets
 * (temporary or diagnostic). --all-buckets takes everything.
 */
export const DEFAULT_BUCKETS = ['assets', 'branding-logos', 'floor-plans', 'customer-invoices', 'apks'];

const PAGE_SIZE = 100;
const MAX_DEPTH = 64;
const ATTEMPTS = 5;
const RECORD = 'manifest.jsonl';
const BUCKETS_FILE = 'buckets.json';
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** A refusal: bad arguments or an unsafe request. Exit code 2. */
class Refusal extends Error {}

class TransferError extends Error {
  constructor(message, { status = null, retry = false, sizeMismatch = false } = {}) {
    super(message);
    this.status = status;
    this.retry = retry;
    this.sizeMismatch = sizeMismatch;
  }
}

// ---------------------------------------------------------------- arguments

const VALUE_FLAGS = new Set(['from', 'to', 'to-dir', 'from-dir', 'bucket', 'manifest', 'concurrency']);
const BOOL_FLAGS = new Set(['apply', 'deep', 'all-buckets', 'replace-different', 'include-removed', 'allow-http']);
const ALLOWED = {
  inventory: ['from', 'bucket', 'all-buckets', 'manifest', 'concurrency', 'allow-http'],
  copy: ['from', 'to', 'to-dir', 'from-dir', 'bucket', 'all-buckets', 'manifest', 'concurrency', 'apply', 'replace-different', 'include-removed', 'allow-http'],
  verify: ['from', 'to', 'to-dir', 'bucket', 'all-buckets', 'manifest', 'concurrency', 'deep', 'allow-http'],
};

const USAGE = `Usage:
  node scripts/storage-copy.mjs inventory --from FILE.env [--bucket NAME ...] [--all-buckets] [--manifest FILE]
  node scripts/storage-copy.mjs copy   --from FILE.env --to-dir FOLDER [--apply]
  node scripts/storage-copy.mjs copy   --from FILE.env --to FILE.env   [--apply]
  node scripts/storage-copy.mjs copy   --from-dir FOLDER --to FILE.env [--apply] [--include-removed]
  node scripts/storage-copy.mjs verify --from FILE.env (--to-dir FOLDER | --to FILE.env) [--deep]
Also: --replace-different  --concurrency N (1-16, default 4)  --manifest FILE  --allow-http`;

function parseArgs(argv) {
  const [command, ...rest] = argv;
  if (!ALLOWED[command]) throw new Refusal(USAGE);
  const opts = { command, bucket: [] };
  for (let i = 0; i < rest.length; i++) {
    const m = /^--([a-z-]+)(?:=(.*))?$/s.exec(rest[i]);
    if (!m || !ALLOWED[command].includes(m[1])) {
      // Only the flag name is echoed: a mistyped argument may be a secret.
      throw new Refusal(`Argument ${i + 1} is not one "${command}" understands${m ? ` (--${m[1]})` : ''}.\n${USAGE}`);
    }
    const [, name, inline] = m;
    if (BOOL_FLAGS.has(name)) {
      if (inline !== undefined) throw new Refusal(`--${name} takes no value.`);
      opts[name] = true;
    } else if (VALUE_FLAGS.has(name)) {
      const value = inline ?? rest[++i];
      if (value === undefined || value === '' || value.startsWith('--')) throw new Refusal(`--${name} needs a value.`);
      if (name === 'bucket') opts.bucket.push(value);
      else opts[name] = value;
    }
  }
  const n = opts.concurrency === undefined ? 4 : Number(opts.concurrency);
  if (!Number.isInteger(n) || n < 1 || n > 16) throw new Refusal('--concurrency must be a whole number from 1 to 16.');
  opts.concurrency = n;
  for (const b of opts.bucket) {
    if (!safeBucketName(b)) throw new Refusal('A --bucket name has characters a bucket cannot have.');
  }
  if (opts.bucket.length && opts['all-buckets']) throw new Refusal('Use --bucket or --all-buckets, not both.');
  return opts;
}

const safeBucketName = (b) => typeof b === 'string' && /^[A-Za-z0-9][A-Za-z0-9._ -]{0,99}$/.test(b) && !b.includes('..');

// ---------------------------------------------------------------- connection

/** Only SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are read; other lines are ignored. */
function readConnection(file, opts) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    throw new Refusal(`Cannot read the env file ${file} (${e.code ?? 'error'}).`);
  }
  const found = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?(SUPABASE_URL|SUPABASE_SERVICE_ROLE_KEY)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m) continue;
    const quoted = /^(["'])(.*)\1(?:\s+#.*)?$/.exec(m[2]);
    found[m[1]] = quoted ? quoted[2] : m[2].replace(/\s+#.*$/, '');
  }
  const key = (found.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();
  if (!found.SUPABASE_URL || !key) throw new Refusal(`${file} needs both SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.`);
  if (/[^\x21-\x7e]/.test(key)) throw new Refusal(`The key in ${file} has spaces or unusual characters in it.`);
  let url;
  try {
    url = new URL(found.SUPABASE_URL.trim());
  } catch {
    throw new Refusal(`SUPABASE_URL in ${file} is not a web address.`);
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Refusal(`SUPABASE_URL in ${file} must be a plain http or https address.`);
  }
  if (url.protocol === 'http:' && !isLoopback(url.hostname) && !opts['allow-http']) {
    throw new Refusal(`SUPABASE_URL in ${file} is http: the key would travel unencrypted. Add --allow-http only on a private network.`);
  }
  return { url, key, host: url.host, base: `${url.pathname.replace(/\/+$/, '')}/storage/v1` };
}

const bareHost = (h) => h.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
const isLoopback = (h) => ['localhost', '127.0.0.1', '::1'].includes(bareHost(h));

function sameHost(a, b) {
  const x = bareHost(a.url.hostname);
  const y = bareHost(b.url.hostname);
  if (isLoopback(x) && isLoopback(y)) return a.url.port === b.url.port;
  return x === y;
}

// ---------------------------------------------------------------- transport

/**
 * One request. node:http with a ready-made path string, so nothing rewrites
 * the object name on the way out, and no redirect is ever followed (the key
 * goes only to the host in the env file).
 */
function send(ctx, conn, method, route, { headers = {}, body, file, size } = {}) {
  return new Promise((resolve, reject) => {
    const lib = conn.url.protocol === 'http:' ? http : https;
    const h = { Authorization: `Bearer ${conn.key}`, apikey: conn.key, 'Accept-Encoding': 'identity', ...headers };
    if (body !== undefined) h['Content-Length'] = String(body.length);
    if (file !== undefined) h['Content-Length'] = String(size);
    let answered = false;
    const req = lib.request(
      { protocol: conn.url.protocol, hostname: conn.url.hostname.replace(/^\[|\]$/g, ''), port: conn.url.port || undefined, path: conn.base + route, method, headers: h, agent: false },
      (res) => {
        answered = true;
        // A response nobody has started reading must not crash the process.
        res.on('error', () => {});
        resolve(res);
      },
    );
    req.setTimeout(ctx.timeoutMs, () => req.destroy(new TransferError(`no data for ${ctx.timeoutMs} ms`, { retry: true })));
    req.on('error', (e) => {
      if (!answered) reject(e instanceof TransferError ? e : new TransferError(`connection failed (${e.code ?? e.message})`, { retry: true }));
    });
    if (file !== undefined) {
      pipeline(fs.createReadStream(file), req).catch((e) => {
        if (!answered) reject(new TransferError(`upload failed (${e.code ?? e.message})`, { retry: true }));
      });
    } else {
      req.end(body);
    }
  });
}

async function readText(res, cap = 16 * 1024 * 1024) {
  const chunks = [];
  let total = 0;
  try {
    for await (const chunk of res) {
      total += chunk.length;
      if (total > cap) throw new TransferError('the server answer is far too large');
      chunks.push(chunk);
    }
  } catch (e) {
    if (e instanceof TransferError) throw e;
    throw new TransferError(`connection dropped (${e.code ?? e.message})`, { retry: true });
  }
  if (!res.complete) throw new TransferError('the answer was cut short', { retry: true });
  return Buffer.concat(chunks).toString('utf8');
}

const retryable = (status) => status === 408 || status === 429 || status >= 500;

async function httpFailure(res, what) {
  const text = await readText(res, 64 * 1024).catch(() => '');
  let message = text;
  let inner = res.statusCode;
  try {
    const j = JSON.parse(text);
    message = j.message ?? j.error ?? text;
    // storage-api answers some errors as HTTP 400 with the real code inside.
    inner = Number(j.statusCode) || res.statusCode;
  } catch {
    /* not JSON */
  }
  return new TransferError(`${what}: ${inner} ${String(message).replace(/\s+/g, ' ').slice(0, 200)}`, {
    status: inner,
    retry: retryable(res.statusCode) || retryable(inner),
  });
}

async function withRetry(ctx, fn) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn(attempt);
    } catch (e) {
      if (!(e instanceof TransferError) || !e.retry || attempt >= ATTEMPTS) throw e;
      await new Promise((r) => setTimeout(r, ctx.backoffMs * 2 ** (attempt - 1) * (1 + Math.random() / 4)));
    }
  }
}

function jsonCall(ctx, conn, method, route, payload, what) {
  return withRetry(ctx, async () => {
    const res = await send(ctx, conn, method, route, {
      body: payload === undefined ? undefined : Buffer.from(JSON.stringify(payload)),
      headers: payload === undefined ? {} : { 'Content-Type': 'application/json' },
    });
    if (res.statusCode < 200 || res.statusCode >= 300) throw await httpFailure(res, what);
    const text = await readText(res);
    try {
      return JSON.parse(text);
    } catch {
      throw new TransferError(`${what}: the answer was not readable`, { retry: true });
    }
  });
}

// ---------------------------------------------------------------- storage calls

/**
 * A name with "." or ".." or empty parts cannot be put in a web address without
 * a server or proxy being free to read it as a different object. Refuse it.
 */
function objectRoute(bucket, name) {
  const parts = name.split('/');
  if (parts.some((p) => p === '' || p === '.' || p === '..') || name.includes('\0')) {
    throw new TransferError('this name cannot be requested safely (it has ".", "..", an empty part or a NUL in it): copy it by hand');
  }
  let encoded;
  try {
    encoded = parts.map((p) => encodeURIComponent(p)).join('/');
  } catch {
    throw new TransferError('this name is not valid Unicode: copy it by hand');
  }
  return `/object/${encodeURIComponent(bucket)}/${encoded}`;
}

async function listBuckets(ctx, conn) {
  const rows = await jsonCall(ctx, conn, 'GET', '/bucket', undefined, 'listing the buckets');
  if (!Array.isArray(rows)) throw new TransferError('listing the buckets: unexpected answer');
  return new Map(
    rows.map((b) => [
      String(b.id ?? b.name),
      { public: b.public === true, fileSizeLimit: b.file_size_limit ?? null, allowedMimeTypes: b.allowed_mime_types ?? null },
    ]),
  );
}

/** Which buckets to work on, out of the ones that exist on this side. */
function chooseBuckets(ctx, opts, existing, failures) {
  const wanted = opts['all-buckets'] ? [...existing.keys()] : opts.bucket.length ? opts.bucket : DEFAULT_BUCKETS;
  if (!wanted.some((b) => existing.has(b))) {
    failures.push('none of the buckets are there. Is the key the SERVICE ROLE key, and is this the right server?');
  }
  return wanted.filter((b) => {
    if (existing.has(b) && !safeBucketName(b)) {
      failures.push(`bucket ${show(b)}: its name cannot be used safely`);
      return false;
    }
    if (existing.has(b)) return true;
    if (opts.bucket.length) failures.push(`bucket ${b}: it does not exist there`);
    else ctx.out(`Note: there is no "${b}" bucket there, so nothing to do for it.`);
    return false;
  });
}

/** A server that ignores the page asked for would be read for ever; this many repeated pages say so. */
const MAX_REPEATED_PAGES = 20;

/**
 * One folder, every page. Stops on an empty page, so a lower server page cap is
 * safe. Files that arrive while the folder is read (this copy writes several at
 * once) push the rest along, so a page may hold only names already seen: read on.
 */
async function listFolder(ctx, conn, bucket, prefix) {
  const seen = new Map();
  let repeated = 0;
  for (let offset = 0; ; ) {
    const page = await jsonCall(
      ctx, conn, 'POST', `/object/list/${encodeURIComponent(bucket)}`,
      { prefix, limit: PAGE_SIZE, offset, sortBy: { column: 'name', order: 'asc' } },
      `listing ${bucket}`,
    );
    if (!Array.isArray(page)) throw new TransferError(`listing ${bucket}: unexpected answer`);
    if (page.length === 0) break;
    let fresh = 0;
    for (const row of page) {
      const id = `${row.id == null ? 'd' : 'f'}:${row.name}`;
      if (!seen.has(id)) fresh++;
      seen.set(id, row);
    }
    repeated = fresh === 0 ? repeated + 1 : 0;
    if (repeated > MAX_REPEATED_PAGES) throw new TransferError(`listing ${bucket}: the server keeps returning the same page`);
    offset += page.length;
  }
  return [...seen.values()];
}

function toObject(bucket, name, row) {
  const m = row.metadata ?? {};
  const size = Number(m.size ?? m.contentLength);
  return {
    bucket,
    name,
    size: Number.isSafeInteger(size) && size >= 0 ? size : null,
    contentType: m.mimetype ?? null,
    cacheControl: m.cacheControl ?? null,
    updatedAt: row.updated_at ?? m.lastModified ?? null,
    etag: m.eTag ?? null,
  };
}

/**
 * Every object in a bucket. A row without an id is a folder. Something that
 * cannot be listed is added to `problems`; it never passes for an empty bucket.
 */
async function listBucket(ctx, conn, bucket, problems) {
  const objects = [];
  const queue = [{ prefix: '', depth: 0 }];
  const visited = new Set(['']);
  while (queue.length) {
    const { prefix, depth } = queue.shift();
    for (const row of await listFolder(ctx, conn, bucket, prefix)) {
      const name = prefix ? `${prefix}/${row.name}` : String(row.name);
      if (row.id != null) objects.push(toObject(bucket, name, row));
      else if (row.name === '') problems.push(`bucket ${bucket}: a folder with an empty name under "${show(prefix)}" (a name with "//" or a leading "/"): what is in it was NOT copied`);
      else if (depth >= MAX_DEPTH || visited.has(name)) throw new TransferError(`listing ${bucket}: folders nest too deep or loop`);
      else {
        visited.add(name);
        queue.push({ prefix: name, depth: depth + 1 });
      }
    }
  }
  return objects;
}

/** The listing entry for one object as it is NOW, or null. */
async function statObject(ctx, conn, bucket, name) {
  const cut = name.lastIndexOf('/');
  const prefix = cut < 0 ? '' : name.slice(0, cut);
  const leaf = name.slice(cut + 1);
  const row = (await listFolder(ctx, conn, bucket, prefix)).find((r) => r.id != null && r.name === leaf);
  return row ? toObject(bucket, name, row) : null;
}

/** SHA-256 and byte count of everything that flows through. */
function meter() {
  const hash = createHash('sha256');
  const t = new Transform({
    transform(chunk, _enc, cb) {
      t.bytes += chunk.length;
      hash.update(chunk);
      cb(null, chunk);
    },
  });
  t.bytes = 0;
  t.digest = () => hash.digest('hex');
  return t;
}

const discard = () => new Writable({ write: (_c, _e, cb) => cb() });

/** GET one object once, into a file or nowhere. Checks it arrived whole. */
async function fetchOnce(ctx, conn, obj, dest) {
  const res = await send(ctx, conn, 'GET', objectRoute(obj.bucket, obj.name));
  if (res.statusCode !== 200) throw await httpFailure(res, 'download');
  const declared = res.headers['content-length'] === undefined ? null : Number(res.headers['content-length']);
  const m = meter();
  try {
    await pipeline(res, m, dest ? fs.createWriteStream(dest, { mode: 0o600 }) : discard());
  } catch (e) {
    if (e.code && /^E(NOSPC|ACCES|PERM|ROFS|DQUOT)$/.test(e.code)) throw new TransferError(`cannot write to disk (${e.code})`);
    throw new TransferError(`download broke off (${e.code ?? e.message})`, { retry: true });
  }
  if (!res.complete || (declared !== null && m.bytes !== declared)) {
    throw new TransferError(`download cut short at ${m.bytes} bytes`, { retry: true });
  }
  if (obj.size !== null && m.bytes !== obj.size) {
    throw new TransferError(`got ${m.bytes} bytes, the listing says ${obj.size}`, { retry: true, sizeMismatch: true });
  }
  return { size: m.bytes, sha256: m.digest() };
}

/**
 * Download with retries. If the size does not match the listing, ask again what
 * the object looks like now: it may have changed since it was listed.
 */
function download(ctx, conn, item, dest) {
  let obj = item;
  return withRetry(ctx, async () => {
    try {
      return { ...(await fetchOnce(ctx, conn, obj, dest)), object: obj };
    } catch (e) {
      if (e.sizeMismatch) {
        const now = await statObject(ctx, conn, obj.bucket, obj.name);
        if (!now) throw new TransferError('it was removed from the source while copying');
        obj = now;
      }
      throw e;
    }
  });
}

async function hashFile(file) {
  const m = meter();
  await pipeline(fs.createReadStream(file), m, discard());
  return { size: m.bytes, sha256: m.digest() };
}

/**
 * Upload a local file and prove the target holds exactly those bytes by reading
 * them back. A retry after a lost answer finds the object already there.
 */
function upload(ctx, conn, obj, file, proof, replace) {
  let ours = false; // true once the target has accepted OUR bytes for this name
  const matches = async () => {
    const back = await fetchOnce(ctx, conn, { ...obj, size: null }, null);
    return back.size === proof.size && back.sha256 === proof.sha256;
  };
  return withRetry(ctx, async () => {
    const headers = {
      'Content-Type': obj.contentType || 'application/octet-stream',
      'x-upsert': replace || ours ? 'true' : 'false',
    };
    if (obj.cacheControl) headers['cache-control'] = obj.cacheControl;
    const res = await send(ctx, conn, 'POST', objectRoute(obj.bucket, obj.name), { headers, file, size: proof.size });
    if (res.statusCode < 200 || res.statusCode >= 300) {
      const failure = await httpFailure(res, 'upload');
      // Already there: fine if it is exactly this file (a lost answer to an
      // earlier try), otherwise it is someone else's and stays.
      if (failure.status === 409 && (await matches())) return;
      if (failure.status === 413) failure.message += ' (the target refuses a file this big: raise its upload limit and the bucket size limit)';
      if (failure.status === 415 || /mime/i.test(failure.message)) failure.message += ' (the target bucket does not allow this content type: add it to the allowed types)';
      throw failure;
    }
    ours = true;
    await readText(res, 64 * 1024);
    if (!(await matches())) {
      throw new TransferError('what the target stored is not what was sent (size or hash differs)', { retry: true });
    }
  });
}

// ---------------------------------------------------------------- local files

/**
 * Where an object lives in a backup folder. The file name is a hash of the true
 * name, so no name can leave the folder, be too long, or collide with another
 * on a disk that ignores case or rewrites Unicode. The true name is in the
 * manifest.
 */
export function localFile(folder, bucket, name) {
  if (!safeBucketName(bucket)) throw new TransferError('the bucket name cannot be used as a folder name');
  const id = createHash('sha256').update(name, 'utf8').digest('hex');
  const ext = /\.[A-Za-z0-9]{1,8}$/.exec(name)?.[0].toLowerCase() ?? '';
  return path.join(folder, 'objects', bucket, id.slice(0, 2), id + ext);
}

function lstat(file) {
  try {
    return fs.lstatSync(file);
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}

const keyOf = (o) => `${o.bucket}\0${o.name}`;

function loadRecord(file) {
  const entries = new Map();
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return entries;
    throw new Refusal(`Cannot read the manifest ${file} (${e.code ?? 'error'}).`);
  }
  for (const line of text.split('\n')) {
    try {
      const e = JSON.parse(line);
      if (typeof e.bucket === 'string' && typeof e.name === 'string') entries.set(keyOf(e), e);
    } catch {
      /* a line cut off by an interrupted run */
    }
  }
  return entries;
}

function writeAtomic(file, text) {
  const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, text, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

const jsonLines = (rows) => rows.map((r) => `${JSON.stringify(r)}\n`).join('');

/** The manifest: one line added as each file is proven, tidied at the end. */
function openRecord(file) {
  const entries = loadRecord(file);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeAtomic(file, jsonLines([...entries.values()]));
  return {
    entries,
    put(entry) {
      entries.set(keyOf(entry), entry);
      fs.appendFileSync(file, `${JSON.stringify(entry)}\n`);
    },
    close: () => writeAtomic(file, jsonLines([...entries.values()])),
  };
}

/** Customers' files and names must never land in this (public) repository. */
function refuseInsideRepo(target) {
  if (!fs.existsSync(path.join(REPO_ROOT, '.git'))) return; // the script was copied elsewhere
  let dir = path.resolve(target);
  const missing = [];
  while (!fs.existsSync(dir)) {
    missing.unshift(path.basename(dir));
    dir = path.dirname(dir);
  }
  const real = path.join(fs.realpathSync(dir), ...missing);
  const rel = path.relative(fs.realpathSync(REPO_ROOT), real);
  if (rel === '' || (!rel.startsWith(`..${path.sep}`) && rel !== '..' && !path.isAbsolute(rel))) {
    throw new Refusal('That path is inside the code repository. Keep customer files and their names somewhere else.');
  }
}

// ---------------------------------------------------------------- helpers

/** A name is printed with any control characters escaped. */
const show = (s) => (/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/.test(s) ? JSON.stringify(s).replace(/[\u007f-\u009f\u2028-\u202e\u2066-\u2069]/g, '?') : s);
const label = (o) => `${o.bucket}/${show(o.name)}`;

function bytes(n) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  return `${i ? n.toFixed(1) : n} ${units[i]}`;
}
const total = (rows) => rows.reduce((sum, r) => sum + (r.size ?? 0), 0);

async function pool(items, width, fn) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(width, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        await fn(items[i], i);
      }
    }),
  );
}

/** List the chosen buckets; a bucket that cannot be listed is a failure, not an empty one. */
async function listAll(ctx, conn, buckets, failures) {
  const objects = [];
  const listed = [];
  for (const bucket of buckets) {
    try {
      const rows = await listBucket(ctx, conn, bucket, failures);
      objects.push(...rows);
      listed.push(bucket);
      ctx.out(`  ${bucket}: ${rows.length} files, ${bytes(total(rows))}`);
    } catch (e) {
      failures.push(`bucket ${bucket}: ${e.message}`);
    }
  }
  return { objects, listed };
}

/** Make sure the target has the bucket. Never changes a bucket that exists. */
async function prepareBuckets(ctx, conn, wanted, settings, apply, failures) {
  const there = await listBuckets(ctx, conn);
  const usable = new Set();
  for (const bucket of wanted) {
    const want = settings.get(bucket);
    if (!want) {
      failures.push(`bucket ${bucket}: its settings are unknown, so it was not created`);
      continue;
    }
    const have = there.get(bucket);
    if (have) {
      if (!want.public && have.public) {
        failures.push(`bucket ${bucket}: it is PRIVATE at the source but PUBLIC on the target. Nothing was copied into it.`);
        continue;
      }
      if (JSON.stringify(have) !== JSON.stringify(want)) ctx.out(`Note: bucket ${bucket} already exists on the target with different settings; they are left as they are.`);
      usable.add(bucket);
    } else if (!apply) {
      ctx.out(`Would create bucket ${bucket} (${want.public ? 'public' : 'private'}).`);
      usable.add(bucket);
    } else {
      const body = { id: bucket, name: bucket, public: want.public };
      if (want.fileSizeLimit != null) body.file_size_limit = want.fileSizeLimit;
      if (want.allowedMimeTypes != null) body.allowed_mime_types = want.allowedMimeTypes;
      try {
        await jsonCall(ctx, conn, 'POST', '/bucket', body, `creating bucket ${bucket}`);
        ctx.out(`Created bucket ${bucket} (${want.public ? 'public' : 'private'}).`);
        usable.add(bucket);
      } catch (e) {
        failures.push(`bucket ${bucket}: ${e.message}`);
      }
    }
  }
  return usable;
}

/** Run one step per item with progress lines; collect every failure. */
async function runItems(ctx, opts, items, failures, step) {
  const tally = { copied: 0, copiedBytes: 0, same: 0, different: 0, replaced: 0 };
  let done = 0;
  await pool(items, opts.concurrency, async (item) => {
    let line;
    try {
      const r = await step(item);
      if (r.result === 'copied') {
        tally.copied++;
        tally.copiedBytes += r.size;
        if (r.replaced) tally.replaced++;
        line = `copied ${label(item)} (${bytes(r.size)})`;
      } else if (r.result === 'same') {
        tally.same++;
        line = `already there, identical: ${label(item)}`;
      } else {
        tally.different++;
        line = `DIFFERENT on the target, left alone: ${label(item)}`;
      }
    } catch (e) {
      const why = e instanceof TransferError ? e.message : `${e.code ?? e.message}`;
      failures.push(`${label(item)}: ${why}`);
      line = `FAILED ${label(item)}: ${why}`;
    }
    ctx.out(`[${++done}/${items.length}] ${line}`);
  });
  return tally;
}

function finish(ctx, tally, failures) {
  ctx.out('');
  ctx.out(`Copied ${tally.copied} files (${bytes(tally.copiedBytes)}). Already identical: ${tally.same}. Failed: ${failures.length}.`);
  if (tally.replaced) ctx.out(`--replace-different: ${tally.replaced} files that differed were overwritten.`);
  if (tally.different) {
    ctx.out(`${tally.different} files on the target differ from the source and were NOT overwritten. --replace-different overwrites them.`);
  }
  report(ctx, failures);
  if (failures.length || tally.different) {
    ctx.out('Not finished. Fix the cause and run the same command again: it resumes.');
    return 1;
  }
  ctx.out('Done.');
  return 0;
}

function report(ctx, failures) {
  if (!failures.length) return;
  ctx.out(`Failures (${failures.length}):`);
  for (const f of failures) ctx.out(`  - ${f}`);
}

const unchanged = (a, b) => a.size === b.size && a.etag === b.etag && a.updatedAt === b.updatedAt && (a.etag !== null || a.updatedAt !== null);
/** Does `have` carry what `want` states? */
const sameHeaders = (want, have) =>
  (want.contentType == null || want.contentType === have.contentType) && (want.cacheControl == null || want.cacheControl === have.cacheControl);

function dryRunEnd(ctx, differ) {
  if (differ) ctx.out(`${differ} files already there have a different size: they are left alone unless --replace-different is given.`);
  ctx.out('Nothing was written. Add --apply to do it.');
}

// ---------------------------------------------------------------- inventory

async function inventory(ctx, opts) {
  if (!opts.from) throw new Refusal('inventory needs --from FILE.env.');
  const conn = ctx.connect(opts.from, opts);
  const file = path.resolve(opts.manifest ?? path.join(ctx.homeDir, `venueos-storage-inventory-${Date.now()}.jsonl`));
  refuseInsideRepo(file);
  const failures = [];
  const buckets = chooseBuckets(ctx, opts, await listBuckets(ctx, conn), failures);
  ctx.out(`Listing ${conn.host}:`);
  const { objects } = await listAll(ctx, conn, buckets, failures);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeAtomic(file, jsonLines(objects.map((o) => ({ ...o, path: o.name }))));
  ctx.out(`Total: ${objects.length} files, ${bytes(total(objects))}. Manifest: ${file}`);
  report(ctx, failures);
  return failures.length ? 1 : 0;
}

// ---------------------------------------------------------------- copy

/** Server to folder. */
async function backup(ctx, opts) {
  const conn = ctx.connect(opts.from, opts);
  const folder = path.resolve(opts['to-dir']);
  refuseInsideRepo(folder);
  const recordFile = path.resolve(opts.manifest ?? path.join(folder, RECORD));
  refuseInsideRepo(recordFile);
  const failures = [];
  const settings = await listBuckets(ctx, conn);
  const buckets = chooseBuckets(ctx, opts, settings, failures);
  ctx.out(`Listing ${conn.host}:`);
  const { objects, listed } = await listAll(ctx, conn, buckets, failures);

  if (!opts.apply) {
    const known = loadRecord(recordFile);
    const fresh = [];
    let recorded = 0;
    for (const o of objects) {
      const e = known.get(keyOf(o));
      const there = lstat(localFile(folder, o.bucket, o.name));
      if (e && there?.isFile() && there.size === o.size && unchanged(e, o)) recorded++;
      else fresh.push(o);
    }
    ctx.out(`DRY RUN. Would copy or re-check ${fresh.length} files (${bytes(total(fresh))}) into ${folder}; ${recorded} look already copied.`);
    const differ = fresh.filter((o) => {
      const there = lstat(localFile(folder, o.bucket, o.name));
      return there && there.size !== o.size;
    });
    dryRunEnd(ctx, differ.length);
    report(ctx, failures);
    return failures.length ? 1 : 0;
  }

  fs.rmSync(path.join(folder, 'tmp'), { recursive: true, force: true });
  fs.mkdirSync(path.join(folder, 'tmp'), { recursive: true, mode: 0o700 });
  const bucketsFile = path.join(folder, BUCKETS_FILE);
  const saved = fs.existsSync(bucketsFile) ? JSON.parse(fs.readFileSync(bucketsFile, 'utf8')) : {};
  for (const b of buckets) saved[b] = settings.get(b);
  writeAtomic(bucketsFile, `${JSON.stringify(saved, null, 2)}\n`);
  const record = openRecord(recordFile);

  // Remember what has left the source, so a restore does not bring it back
  // unasked. Only for buckets whose listing was complete.
  // A bucket that comes back EMPTY when the backup holds files from it is far
  // more likely a wrong key or a broken listing than a real clear-out.
  const present = new Set(objects.map(keyOf));
  const nonEmpty = new Set(objects.map((o) => o.bucket));
  const emptied = listed.filter((b) => !nonEmpty.has(b) && [...record.entries.values()].some((e) => e.bucket === b));
  for (const b of emptied) failures.push(`bucket ${b}: it lists as EMPTY but the backup holds files from it. Nothing was marked as removed.`);
  for (const e of [...record.entries.values()]) {
    if (!listed.includes(e.bucket) || emptied.includes(e.bucket) || e.sourceHost !== conn.host) continue;
    const inSource = present.has(keyOf(e));
    if ((e.inSource !== false) !== inSource) record.put({ ...e, inSource });
  }

  const tally = await runItems(ctx, opts, objects, failures, async (item) => {
    const dest = localFile(folder, item.bucket, item.name);
    const old = record.entries.get(keyOf(item));
    const there = lstat(dest);
    if (there && !there.isFile()) throw new TransferError('something that is not an ordinary file is in its place in the backup folder');
    const local = there ? await hashFile(dest) : null;
    if (local && old && local.sha256 === old.sha256 && local.size === item.size && unchanged(old, item)) return { result: 'same' };

    const entry = (got) => ({
      ...got.object,
      path: got.object.name,
      sha256: got.sha256,
      sourceHost: conn.host,
      file: path.relative(folder, dest).split(path.sep).join('/'),
      inSource: true,
    });
    const tmp = path.join(folder, 'tmp', randomBytes(12).toString('hex'));
    try {
      const got = await withRetry(ctx, async () => {
        const down = await download(ctx, conn, item, tmp);
        const written = await hashFile(tmp);
        if (written.sha256 !== down.sha256 || written.size !== down.size) {
          throw new TransferError('the file on disk does not match what was downloaded', { retry: true });
        }
        return down;
      });
      if (local && local.sha256 === got.sha256) {
        record.put(entry(got));
        return { result: 'same' };
      }
      if (local && !opts['replace-different']) return { result: 'different' };
      fs.mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 });
      const handle = fs.openSync(tmp, 'r+');
      try {
        fs.fsyncSync(handle);
      } finally {
        fs.closeSync(handle);
      }
      fs.renameSync(tmp, dest);
      record.put(entry(got));
      return { result: 'copied', size: got.size, replaced: Boolean(local) };
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  });
  record.close();
  ctx.out(`Manifest: ${recordFile}`);
  return finish(ctx, tally, failures);
}

/** What is already on the target, by key. */
async function listTarget(ctx, conn, buckets, failures) {
  const there = await listBuckets(ctx, conn);
  const map = new Map();
  for (const bucket of buckets) {
    if (!there.has(bucket)) continue;
    try {
      for (const o of await listBucket(ctx, conn, bucket, failures)) map.set(keyOf(o), o);
    } catch (e) {
      failures.push(`target bucket ${bucket}: ${e.message}`);
    }
  }
  return map;
}

/** Server to server, through one temporary file per transfer. */
async function serverCopy(ctx, opts) {
  const source = ctx.connect(opts.from, opts);
  const target = ctx.connect(opts.to, opts);
  if (sameHost(source, target)) throw new Refusal(`Source and target are the same server (${source.host}). Refused.`);
  const recordFile = path.resolve(opts.manifest ?? path.join(ctx.homeDir, `venueos-storage-copy-${target.host.replace(/[^A-Za-z0-9.-]/g, '_')}.jsonl`));
  refuseInsideRepo(recordFile);
  const failures = [];
  const settings = await listBuckets(ctx, source);
  const buckets = chooseBuckets(ctx, opts, settings, failures);
  ctx.out(`Listing ${source.host}:`);
  const { objects } = await listAll(ctx, source, buckets, failures);
  const usable = await prepareBuckets(ctx, target, buckets, settings, opts.apply, failures);
  const existing = await listTarget(ctx, target, [...usable], failures);
  const work = objects.filter((o) => usable.has(o.bucket));

  if (!opts.apply) {
    const missing = work.filter((o) => !existing.has(keyOf(o)));
    ctx.out(`DRY RUN. Would copy ${missing.length} files (${bytes(total(missing))}) to ${target.host}; ${work.length - missing.length} already there would be checked by hash.`);
    dryRunEnd(ctx, work.filter((o) => existing.has(keyOf(o)) && existing.get(keyOf(o)).size !== o.size).length);
    report(ctx, failures);
    return failures.length ? 1 : 0;
  }

  const record = openRecord(recordFile);
  const spool = fs.mkdtempSync(path.join(os.tmpdir(), 'storage-copy-'));
  const dropSpool = () => fs.rmSync(spool, { recursive: true, force: true });
  const onSignal = () => {
    dropSpool();
    process.exit(130);
  };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);
  let tally;
  try {
    tally = await runItems(ctx, opts, work, failures, async (item) => {
      const there = existing.get(keyOf(item));
      const old = record.entries.get(keyOf(item));
      // Proven before, and neither side has changed since.
      if (there && old?.targetHost === target.host && unchanged(old, item) && old.target && unchanged(old.target, there) && sameHeaders(item, there)) {
        return { result: 'same' };
      }
      const tmp = path.join(spool, randomBytes(12).toString('hex'));
      try {
        const got = await download(ctx, source, item, tmp);
        const obj = got.object;
        const remember = async () => {
          const now = await statObject(ctx, target, obj.bucket, obj.name);
          record.put({
            ...obj,
            path: obj.name,
            sha256: got.sha256,
            targetHost: target.host,
            target: now && { size: now.size, etag: now.etag, updatedAt: now.updatedAt },
          });
        };
        if (there) {
          const held = await download(ctx, target, there, null);
          if (held.sha256 === got.sha256 && sameHeaders(obj, there)) {
            await remember();
            return { result: 'same' };
          }
          if (!opts['replace-different']) return { result: 'different' };
        }
        await upload(ctx, target, obj, tmp, got, Boolean(there));
        await remember();
        return { result: 'copied', size: got.size, replaced: Boolean(there) };
      } finally {
        fs.rmSync(tmp, { force: true });
      }
    });
  } finally {
    dropSpool();
    process.removeListener('SIGINT', onSignal);
    process.removeListener('SIGTERM', onSignal);
  }
  record.close();
  ctx.out(`Manifest: ${recordFile}`);
  return finish(ctx, tally, failures);
}

/** Folder to server. */
async function restore(ctx, opts) {
  const target = ctx.connect(opts.to, opts);
  const folder = path.resolve(opts['from-dir']);
  const recordFile = path.resolve(opts.manifest ?? path.join(folder, RECORD));
  const entries = [...loadRecord(recordFile).values()];
  if (!entries.length) throw new Refusal(`No manifest entries in ${recordFile}. Is that a backup folder?`);
  let settings;
  try {
    settings = new Map(Object.entries(JSON.parse(fs.readFileSync(path.join(folder, BUCKETS_FILE), 'utf8'))));
  } catch {
    throw new Refusal(`${BUCKETS_FILE} is missing or unreadable in ${folder}.`);
  }
  const failures = [];
  const chosen = entries.filter((e) => !opts.bucket.length || opts.bucket.includes(e.bucket));
  for (const b of opts.bucket) {
    if (!chosen.some((e) => e.bucket === b)) failures.push(`bucket ${b}: the backup holds nothing from it`);
  }
  const removed = chosen.filter((e) => e.inSource === false);
  const work = opts['include-removed'] ? chosen : chosen.filter((e) => e.inSource !== false);
  if (removed.length && !opts['include-removed']) {
    ctx.out(`Leaving out ${removed.length} files that had been removed from the source by the last backup (--include-removed restores them too).`);
  }
  const buckets = [...new Set(work.map((e) => e.bucket))].filter((b) => safeBucketName(b) || (failures.push(`bucket ${show(b)}: its name cannot be used safely`), false));
  const usable = await prepareBuckets(ctx, target, buckets, settings, opts.apply, failures);
  const existing = await listTarget(ctx, target, [...usable], failures);
  const items = work.filter((e) => usable.has(e.bucket));

  if (!opts.apply) {
    const missing = items.filter((o) => !existing.has(keyOf(o)));
    ctx.out(`DRY RUN. Would upload ${missing.length} files (${bytes(total(missing))}) to ${target.host}; ${items.length - missing.length} already there would be checked by hash.`);
    dryRunEnd(ctx, items.filter((o) => existing.has(keyOf(o)) && existing.get(keyOf(o)).size !== o.size).length);
    report(ctx, failures);
    return failures.length ? 1 : 0;
  }

  const tally = await runItems(ctx, opts, items, failures, async (entry) => {
    // The file's place is worked out from the name, never taken from the manifest.
    const file = localFile(folder, entry.bucket, entry.name);
    if (!lstat(file)?.isFile()) throw new TransferError('its file is missing from the backup folder');
    const local = await hashFile(file);
    if (local.sha256 !== entry.sha256) throw new TransferError('the file in the backup folder is damaged (hash differs from the manifest)');
    const there = existing.get(keyOf(entry));
    if (there) {
      const held = await download(ctx, target, there, null);
      if (held.sha256 === local.sha256 && sameHeaders(entry, there)) return { result: 'same' };
      if (!opts['replace-different']) return { result: 'different' };
    }
    await upload(ctx, target, entry, file, local, Boolean(there));
    return { result: 'copied', size: local.size, replaced: Boolean(there) };
  });
  return finish(ctx, tally, failures);
}

async function copy(ctx, opts) {
  const shape = ['from', 'from-dir', 'to', 'to-dir'].filter((k) => opts[k] !== undefined).join('+');
  if (opts['include-removed'] && shape !== 'from-dir+to') throw new Refusal('--include-removed only applies to a restore.');
  if (shape === 'from+to-dir') return backup(ctx, opts);
  if (shape === 'from+to') return serverCopy(ctx, opts);
  if (shape === 'from-dir+to') return restore(ctx, opts);
  throw new Refusal(`copy needs one of: --from + --to-dir, --from + --to, --from-dir + --to.\n${USAGE}`);
}

// ---------------------------------------------------------------- verify

function strayFiles(folder, buckets, known) {
  const stray = [];
  const walk = (dir) => {
    let names;
    try {
      names = fs.readdirSync(dir, { withFileTypes: true });
    } catch (e) {
      if (e.code === 'ENOENT') return;
      throw e;
    }
    for (const d of names) {
      const full = path.join(dir, d.name);
      if (d.isDirectory()) walk(full);
      else if (!known.has(full)) stray.push(path.relative(folder, full));
    }
  };
  for (const b of buckets) walk(path.join(folder, 'objects', b));
  return stray;
}

async function verify(ctx, opts) {
  if (!opts.from || Boolean(opts.to) === Boolean(opts['to-dir'])) {
    throw new Refusal('verify needs --from FILE.env and exactly one of --to-dir FOLDER or --to FILE.env.');
  }
  const source = ctx.connect(opts.from, opts);
  const target = opts.to ? ctx.connect(opts.to, opts) : null;
  if (target && sameHost(source, target)) throw new Refusal(`Source and target are the same server (${source.host}). Refused.`);
  const folder = target ? null : path.resolve(opts['to-dir']);
  const recordFile = opts.manifest ? path.resolve(opts.manifest) : folder && path.join(folder, RECORD);
  if (recordFile && !fs.existsSync(recordFile)) throw new Refusal(`There is no manifest at ${recordFile}.`);
  const record = recordFile ? loadRecord(recordFile) : new Map();

  const failures = [];
  const missing = [];
  const different = [];
  const extra = [];
  const sourceBuckets = await listBuckets(ctx, source);
  const buckets = chooseBuckets(ctx, opts, sourceBuckets, failures);
  ctx.out(`Listing ${source.host}:`);
  const { objects, listed } = await listAll(ctx, source, buckets, failures);
  const bySource = new Map(objects.map((o) => [keyOf(o), o]));

  let targetObjects = null;
  if (target) {
    const targetBuckets = await listBuckets(ctx, target);
    for (const b of listed) {
      const have = targetBuckets.get(b);
      if (!have) missing.push(`bucket ${b}`);
      else if (JSON.stringify(have) !== JSON.stringify(sourceBuckets.get(b))) different.push(`bucket ${b}: its settings (public, size limit or allowed types)`);
    }
    targetObjects = await listTarget(ctx, target, listed, failures);
    for (const [key, o] of targetObjects) if (!bySource.has(key)) extra.push(label(o));
  }

  let checked = 0;
  await pool(objects, opts.concurrency, async (o) => {
    try {
      const entry = record.get(keyOf(o));
      if (target) {
        const t = targetObjects.get(keyOf(o));
        if (!t) return void missing.push(label(o));
        if (t.size !== o.size) return void different.push(`${label(o)}: size ${o.size} at the source, ${t.size} on the target`);
        if (!sameHeaders(o, t)) return void different.push(`${label(o)}: content type or cache-control`);
        if (opts.deep) {
          const a = await download(ctx, source, o, null);
          const b = await download(ctx, target, t, null);
          if (a.sha256 !== b.sha256) different.push(`${label(o)}: contents (hash)`);
          else if (entry?.sha256 && entry.sha256 !== b.sha256) different.push(`${label(o)}: not the contents the manifest recorded`);
        }
      } else {
        const file = localFile(folder, o.bucket, o.name);
        const there = lstat(file);
        if (!entry || !there?.isFile()) return void missing.push(label(o));
        if (there.size !== o.size) return void different.push(`${label(o)}: size ${o.size} at the source, ${there.size} in the folder`);
        if (!sameHeaders(entry, o)) return void different.push(`${label(o)}: content type or cache-control`);
        if (opts.deep) {
          const local = await hashFile(file);
          if (local.sha256 !== entry.sha256) return void different.push(`${label(o)}: the copy in the folder is damaged`);
          const a = await download(ctx, source, o, null);
          if (a.sha256 !== local.sha256) different.push(`${label(o)}: contents (hash)`);
        } else if (entry.sourceHost === source.host && entry.etag && o.etag && entry.etag !== o.etag) {
          different.push(`${label(o)}: the source has changed since it was copied`);
        }
      }
    } catch (e) {
      failures.push(`${label(o)}: ${e.message ?? e.code}`);
    } finally {
      if (++checked % 100 === 0) ctx.out(`  checked ${checked}/${objects.length}`);
    }
  });

  let kept = 0;
  if (folder) {
    const known = new Set();
    for (const e of record.values()) {
      if (safeBucketName(e.bucket)) known.add(localFile(folder, e.bucket, e.name));
      const inScope = opts['all-buckets'] || (opts.bucket.length ? opts.bucket : DEFAULT_BUCKETS).includes(e.bucket);
      const listingFailed = sourceBuckets.has(e.bucket) && !listed.includes(e.bucket);
      if (!inScope || listingFailed || bySource.has(keyOf(e))) continue;
      if (e.inSource === false) kept++;
      else extra.push(label(e));
    }
    for (const f of strayFiles(folder, listed, known)) extra.push(`file not in the manifest: ${show(f)}`);
  }

  const section = (title, rows) => {
    if (!rows.length) return;
    ctx.out(`${title} (${rows.length}):`);
    for (const r of rows.sort()) ctx.out(`  - ${r}`);
  };
  ctx.out('');
  ctx.out(`Source: ${objects.length} files, ${bytes(total(objects))}.`);
  if (kept) ctx.out(`The folder also keeps ${kept} files that were removed from the source before the last backup (not counted as differences).`);
  section('MISSING from the copy', missing);
  section('DIFFERENT', different);
  section('EXTRA in the copy', extra);
  report(ctx, failures);
  if (missing.length || different.length || extra.length || failures.length) {
    ctx.out('NOT the same.');
    return 1;
  }
  ctx.out(opts.deep ? 'Same: every file, size and SHA-256 matches.' : 'Same names and sizes. Contents were NOT compared byte for byte; add --deep for that.');
  return 0;
}

// ---------------------------------------------------------------- entry

/** Runs one command and returns its exit code. */
export async function main(argv, io = {}) {
  const secrets = [];
  const scrub = (s) => {
    let text = String(s);
    for (const k of secrets) text = text.split(k).join('[key]');
    return text.replace(/eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[token]').replace(/([?&](?:token|apikey|signature)=)[^&\s"']+/gi, '$1[hidden]');
  };
  const write = io.out ?? ((line) => process.stdout.write(`${line}\n`));
  const ctx = {
    out: (line) => write(scrub(line)),
    timeoutMs: io.timeoutMs ?? 120_000,
    backoffMs: io.backoffMs ?? 500,
    homeDir: io.homeDir ?? os.homedir(),
    connect(file, opts) {
      const conn = readConnection(file, opts);
      secrets.push(conn.key);
      return conn;
    },
  };
  try {
    const opts = parseArgs(argv);
    return await { inventory, copy, verify }[opts.command](ctx, opts);
  } catch (e) {
    if (e instanceof Refusal) {
      ctx.out(e.message);
      return 2;
    }
    ctx.out(`Stopped: ${e?.message ?? e}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  process.exitCode = await main(process.argv.slice(2));
}
