#!/usr/bin/env node
/**
 * rehearsal-storage.cjs — the file storage of the private copy (rehearsal.sh).
 *
 *   node scripts/rehearsal-storage.cjs <port> <folder>
 *
 * The API and the browser talk to Supabase Storage. This answers the calls they
 * make — buckets, whole files, ranges, resized pictures, signed addresses,
 * resumable uploads — from a folder, so that a person can upload a picture or a video, see it, put
 * it on a screen and delete it, with no account and no network.
 *
 * It is not a test of Supabase: no file type or size is refused, a token is
 * never checked, and a picture asked for at a size (render/image/public) comes
 * back as it was stored. Not answered: copy, move, render/image/sign; `list`
 * is always empty. What it does keep is the one refusal the product relies on: a
 * second file at an address that is taken. It listens on this machine only, and
 * whoever is on this machine may read and write it: never for real content.
 */
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { pipeline } = require('node:stream/promises');

const port = Number(process.argv[2]);
const root = process.argv[3] && path.resolve(process.argv[3]);
if (!port || !root) {
  console.error('usage: node scripts/rehearsal-storage.cjs <port> <folder>');
  process.exit(2);
}

/** What each stored file is, by "bucket/path". The copy starts empty every time. */
const types = new Map();
/** Resumable uploads under way: id → { key, type, total, part }. */
const uploads = new Map();

const fileOf = (key) => {
  const file = path.resolve(root, 'objects', key);
  if (!file.startsWith(path.join(root, 'objects') + path.sep)) throw Object.assign(new Error('bad path'), { status: 400 });
  return file;
};
const has = (key) => fs.existsSync(fileOf(key));
const taken = { statusCode: '409', error: 'Duplicate', message: 'The resource already exists' };

function json(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

async function readJson(req) {
  const parts = [];
  for await (const c of req) parts.push(c);
  try { return JSON.parse(Buffer.concat(parts).toString('utf8') || '{}'); } catch { return {}; }
}

/** Written beside its place and moved there whole, so nobody reads half a file. */
async function store(req, key) {
  const part = path.join(root, 'parts', randomUUID());
  await pipeline(req, fs.createWriteStream(part));
  keep(part, key, req.headers['content-type']);
}
function keep(part, key, type) {
  fs.mkdirSync(path.dirname(fileOf(key)), { recursive: true });
  fs.renameSync(part, fileOf(key));
  types.set(key, type || 'application/octet-stream');
}

async function send(req, res, key) {
  if (!has(key)) return json(res, 400, { statusCode: '404', error: 'not_found', message: 'Object not found' });
  const file = fileOf(key);
  const { size, mtime } = fs.statSync(file);
  const headers = {
    'content-type': types.get(key),
    'cache-control': 'max-age=31536000',
    'accept-ranges': 'bytes',
    'last-modified': mtime.toUTCString(),
    etag: `"${size}-${mtime.getTime()}"`,
  };
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  let [from, to] = [0, size - 1];
  if (range && (range[1] || range[2])) {
    from = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    to = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (from > to) {
      res.writeHead(416, { 'content-range': `bytes */${size}` });
      return res.end();
    }
    headers['content-range'] = `bytes ${from}-${to}/${size}`;
  }
  res.writeHead(range ? 206 : 200, { ...headers, 'content-length': to - from + 1 });
  if (req.method === 'HEAD' || size === 0) return res.end();
  await pipeline(fs.createReadStream(file, { start: from, end: to }), res);
}

/** The resumable protocol (TUS 1.0.0), as Supabase speaks it. */
async function resumable(req, res, id) {
  res.setHeader('tus-resumable', '1.0.0');
  if (!id) {
    const meta = Object.fromEntries((req.headers['upload-metadata'] || '').split(',').map((pair) => {
      const [name, value] = pair.trim().split(' ');
      return [name, Buffer.from(value || '', 'base64').toString('utf8')];
    }));
    const key = `${meta.bucketName}/${meta.objectName}`;
    fileOf(key);
    const newId = randomUUID();
    const part = path.join(root, 'parts', newId);
    fs.writeFileSync(part, '');
    uploads.set(newId, { key, type: meta.contentType, total: Number(req.headers['upload-length']), part });
    res.writeHead(201, { location: `/storage/v1/upload/resumable/sign/${newId}` });
    return res.end();
  }
  const up = uploads.get(id);
  if (!up) return json(res, 404, { message: 'no such upload' });
  const offset = fs.existsSync(up.part) ? fs.statSync(up.part).size : up.total;
  if (req.method === 'HEAD') {
    res.writeHead(200, { 'upload-offset': offset, 'upload-length': up.total });
    return res.end();
  }
  if (Number(req.headers['upload-offset']) !== offset) return json(res, 409, { message: 'offset mismatch' });
  await pipeline(req, fs.createWriteStream(up.part, { flags: 'a' }));
  const now = fs.statSync(up.part).size;
  if (now === up.total) {
    if (has(up.key)) return json(res, 409, taken);
    keep(up.part, up.key, up.type);
  }
  res.writeHead(204, { 'upload-offset': now });
  res.end();
}

async function answer(req, res) {
  res.setHeader('access-control-allow-origin', '*');
  res.setHeader('access-control-expose-headers', 'location, upload-offset, upload-length, tus-resumable, content-length, content-range, accept-ranges, etag');
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'access-control-allow-methods': 'GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS',
      'access-control-allow-headers': req.headers['access-control-request-headers'] || '*',
      'access-control-max-age': '600',
    });
    return res.end();
  }
  const url = new URL(req.url, 'http://storage');
  const [area, ...rest] = url.pathname.replace(/^\/storage\/v1\//, '').split('/').map(decodeURIComponent);

  if (area === 'bucket') {
    if (req.method !== 'GET') await readJson(req);
    return json(res, 200, { id: rest[0], name: rest[0], public: true, message: 'ok' });
  }
  if (area === 'upload' && rest[0] === 'resumable') return resumable(req, res, rest[2]);
  // The dashboard asks for thumbnails here (lib/asset-image.ts). Nothing on this
  // machine resizes, so the stored file is the answer.
  if (area === 'render' && rest[0] === 'image' && rest[1] === 'public' && (req.method === 'GET' || req.method === 'HEAD')) {
    return send(req, res, rest.slice(2).join('/'));
  }
  if (area !== 'object') return json(res, 404, { message: 'not here' });

  const verbs = rest[0] === 'upload' ? 2 : ['public', 'authenticated', 'sign', 'list'].includes(rest[0]) ? 1 : rest[0] === 'info' ? (rest[1] === 'public' ? 2 : 1) : 0;
  const [verb, key] = [rest[0], rest.slice(verbs).join('/')];
  const signed = (kind) => `/object/${kind}/${key.split('/').map(encodeURIComponent).join('/')}?token=rehearsal`;

  if (verb === 'list') return json(res, 200, []);
  if (verb === 'info') {
    return has(key)
      ? json(res, 200, { name: key, size: fs.statSync(fileOf(key)).size, content_type: types.get(key) })
      : json(res, 404, { message: 'Object not found' });
  }
  if (req.method === 'GET' || req.method === 'HEAD') return send(req, res, key);
  if (req.method === 'DELETE') {
    const { prefixes = [] } = await readJson(req);
    const gone = prefixes.map((p) => `${key}/${p}`).filter(has);
    for (const k of gone) { fs.unlinkSync(fileOf(k)); types.delete(k); }
    return json(res, 200, gone.map((name) => ({ name })));
  }
  if (verb === 'sign') return json(res, 200, { signedURL: signed('sign') });
  if (verb === 'upload' && req.method === 'POST') return has(key) ? json(res, 400, taken) : json(res, 200, { url: signed('upload/sign') });
  if (req.headers['x-upsert'] !== 'true' && has(key)) return json(res, 400, taken);
  await store(req, key);
  return json(res, 200, { Key: key });
}

fs.mkdirSync(path.join(root, 'objects'), { recursive: true });
fs.mkdirSync(path.join(root, 'parts'), { recursive: true });
http.createServer((req, res) => {
  answer(req, res).catch((err) => {
    if (res.headersSent) return res.destroy();
    json(res, err.status || 500, { message: err.message });
  });
}).listen(port, 'localhost', () => console.log(`rehearsal storage on ${port}, files in ${root}`));
