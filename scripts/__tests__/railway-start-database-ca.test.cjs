/**
 * scripts/railway-start.sh, run for real under `sh`, with the migration step and the API stubbed:
 * what DATABASE_CA_PEM does before migrations, and that unset it does nothing at all.
 * Certificates are throwaway ones made with openssl in a temporary folder.
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const SCRIPT = path.join(__dirname, '..', 'railway-start.sh');
const FIXED_CA_PATH = '/tmp/venueos/database-ca.pem';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-ca-'));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));

const openssl = (...args) => execFileSync('openssl', args, { cwd: root, stdio: 'pipe' });

/** A self-signed certificate; `openssl ca` is the one spelling every openssl takes dates with. */
function makeCert(name, start, end) {
  openssl('req', '-new', '-newkey', 'rsa:2048', '-nodes', '-subj', `/CN=${name}`, '-keyout', `${name}.key`, '-out', `${name}.csr`);
  fs.writeFileSync(path.join(root, `${name}.index`), '');
  fs.writeFileSync(path.join(root, `${name}.serial`), '01\n');
  fs.writeFileSync(
    path.join(root, `${name}.cnf`),
    `[ca]\ndefault_ca=d\n[d]\ndatabase=${name}.index\nnew_certs_dir=.\ndefault_md=sha256\npolicy=p\nserial=${name}.serial\n[p]\ncommonName=supplied\n`,
  );
  openssl('ca', '-batch', '-selfsign', '-notext', '-config', `${name}.cnf`, '-keyfile', `${name}.key`,
    '-in', `${name}.csr`, '-startdate', start, '-enddate', end, '-out', `${name}.pem`);
  return fs.readFileSync(path.join(root, `${name}.pem`), 'utf8');
}

const VALID = makeCert('valid', '20200101000000Z', '20490101000000Z');
const EXPIRED = makeCert('expired', '20000101000000Z', '20010101000000Z');

/** Run the script in a scratch app folder. The only edit: the CA path moves into that folder. */
function boot(extraEnv, { urlQuery } = {}) {
  const app = fs.mkdtempSync(path.join(root, 'app-'));
  const caPath = path.join(app, 'ca', 'database-ca.pem');
  const source = fs.readFileSync(SCRIPT, 'utf8');
  assert.ok(source.includes(`"${FIXED_CA_PATH}"`), 'the script no longer names the documented CA path');
  fs.writeFileSync(path.join(app, 'start.sh'), source.replace(FIXED_CA_PATH, caPath));

  const bin = path.join(app, 'bin');
  const prismaDir = path.join(app, 'packages', 'database', 'node_modules', '.bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.mkdirSync(prismaDir, { recursive: true });
  // `node apps/api/dist/main.js` is stubbed; every other use of node is the real one.
  fs.writeFileSync(
    path.join(bin, 'node'),
    `#!/bin/sh\ncase "$1" in\n  apps/api/dist/main.js) echo STUB-API ;;\n  --version) echo v-stub ;;\n  *) exec "${process.execPath}" "$@" ;;\nesac\n`,
    { mode: 0o755 },
  );
  fs.writeFileSync(
    path.join(prismaDir, 'prisma'),
    `#!/bin/sh\nif [ -f "${caPath}" ]; then echo "STUB-MIGRATE ca=present"; else echo "STUB-MIGRATE ca=absent"; fi\n`,
    { mode: 0o755 },
  );

  const query =
    typeof urlQuery === 'function' ? urlQuery(caPath) : (urlQuery ?? `sslaccept=strict&sslcert=${caPath}`);
  const url = `postgresql://u:not-a-real-password@db.invalid:5432/x?${query}`;
  const run = spawnSync('sh', ['start.sh'], {
    cwd: app,
    encoding: 'utf8',
    env: { PATH: `${bin}:${process.env.PATH}`, DATABASE_URL: url, DIRECT_URL: url, ...extraEnv },
  });
  return { status: run.status, out: run.stdout + run.stderr, caPath, app };
}

const assertStopped = (r, why) => {
  assert.strictEqual(r.status, 1, r.out);
  const fatal = r.out.split('\n').filter((l) => l.includes('FATAL'));
  assert.strictEqual(fatal.length, 1, r.out);
  assert.match(fatal[0], why);
  assert.doesNotMatch(r.out, /STUB-MIGRATE|STUB-API/);
  assert.ok(!fs.existsSync(r.caPath));
};

test('unset: the boot output is exactly what it was, and no file is written', () => {
  for (const env of [{}, { DATABASE_CA_PEM: '' }]) {
    const r = boot(env);
    assert.strictEqual(r.status, 0, r.out);
    assert.deepStrictEqual(r.out.split('\n'), [
      '[railway-start] step 1/3 — boot environment check',
      '  node:          v-stub',
      '  database url:  set',
      '  direct url:    set',
      `  pwd:           ${fs.realpathSync(r.app)}`,
      '[railway-start] step 2/3 — applying pending Prisma migrations',
      '[railway-start] migrate attempt 1/6',
      'STUB-MIGRATE ca=absent',
      '[railway-start] migrations applied successfully',
      '[railway-start] step 3/3 — booting the API',
      'STUB-API',
      '',
    ]);
    assert.ok(!fs.existsSync(path.dirname(r.caPath)));
  }
});

for (const [label, value] of [
  ['PEM text', VALID],
  ['base64 of the PEM', Buffer.from(VALID).toString('base64')],
  ['line-wrapped base64', Buffer.from(VALID).toString('base64').replace(/.{64}/g, '$&\n')],
]) {
  test(`${label}: written privately before migrations run`, () => {
    const r = boot({ DATABASE_CA_PEM: value });
    assert.strictEqual(r.status, 0, r.out);
    assert.match(r.out, /STUB-MIGRATE ca=present/);
    assert.match(r.out, /STUB-API/);
    assert.doesNotMatch(r.out, /WARNING|FATAL|BEGIN CERTIFICATE/);
    assert.strictEqual(fs.readFileSync(r.caPath, 'utf8').trim(), VALID.trim());
    assert.strictEqual(fs.statSync(r.caPath).mode & 0o777, 0o600);
  });
}

test('a private key pasted alongside the certificate is not written to disk', () => {
  const key = fs.readFileSync(path.join(root, 'valid.key'), 'utf8');
  const r = boot({ DATABASE_CA_PEM: key + VALID });
  assert.strictEqual(r.status, 0, r.out);
  assert.doesNotMatch(fs.readFileSync(r.caPath, 'utf8'), /PRIVATE KEY/);
  assert.doesNotMatch(r.out, /PRIVATE KEY/);
});

test('a bundle is written, with a warning that the database client does not read one reliably', () => {
  const r = boot({ DATABASE_CA_PEM: VALID + EXPIRED });
  assert.strictEqual(r.status, 0, r.out);
  assert.match(r.out, /WARNING: DATABASE_CA_PEM holds 2 certificates/);
});

test('garbage stops the boot with one line that does not repeat the value', () => {
  const r = boot({ DATABASE_CA_PEM: 'hunter2-definitely-not-a-certificate' });
  assertStopped(r, /is not a certificate/);
  assert.doesNotMatch(r.out, /hunter2/);
});

test('a PEM block with a broken body stops the boot', () => {
  const r = boot({ DATABASE_CA_PEM: '-----BEGIN CERTIFICATE-----\nnotbase64cert\n-----END CERTIFICATE-----\n' });
  assertStopped(r, /cannot be read as a certificate/);
});

test('an expired certificate stops the boot', () => {
  const r = boot({ DATABASE_CA_PEM: EXPIRED });
  assertStopped(r, /expired on/);
});

test('a URL that does not use the written file is warned about, without printing the URL', () => {
  const r = boot({ DATABASE_CA_PEM: VALID }, { urlQuery: 'sslaccept=strict&sslcert=/etc/elsewhere.crt' });
  assert.strictEqual(r.status, 0, r.out);
  for (const name of ['DATABASE_URL', 'DIRECT_URL']) {
    assert.match(r.out, new RegExp(`WARNING: DATABASE_CA_PEM is set but ${name} does not say sslcert=`));
  }
  assert.doesNotMatch(r.out, /not-a-real-password|db\.invalid/);
});

test('the right file without sslaccept=strict is warned about', () => {
  const r = boot({ DATABASE_CA_PEM: VALID }, { urlQuery: (ca) => `sslcert=${encodeURIComponent(ca)}` });
  assert.strictEqual(r.status, 0, r.out);
  assert.match(r.out, /WARNING: DATABASE_URL names the database CA but not sslaccept=strict/);
});
