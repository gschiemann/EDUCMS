// apps/web/Dockerfile is not built by CI, so these cheap checks keep it from
// rotting: a new workspace dependency, a new NEXT_PUBLIC_* variable or a moved
// base image fails here instead of on someone's own server.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const dockerfile = read('apps/web/Dockerfile');

/** name → directory of every workspace package. */
const workspace = new Map(
  fs.readdirSync(path.join(ROOT, 'packages'))
    .filter((d) => fs.existsSync(path.join(ROOT, 'packages', d, 'package.json')))
    .map((d) => [JSON.parse(read(`packages/${d}/package.json`)).name, `packages/${d}`]),
);

/** Directories of every workspace package apps/web needs, transitively. */
function webWorkspaceDirs() {
  const seen = new Set();
  const visit = (dir) => {
    const pkg = JSON.parse(read(`${dir}/package.json`));
    for (const [name, range] of Object.entries({ ...pkg.dependencies, ...(dir === 'apps/web' ? pkg.devDependencies : {}) })) {
      if (!String(range).startsWith('workspace:')) continue;
      const next = workspace.get(name);
      assert.ok(next, `${name} is not under packages/`);
      if (!seen.has(next)) { seen.add(next); visit(next); }
    }
  };
  visit('apps/web');
  return [...seen];
}

test('copies and builds every workspace package the web app depends on', () => {
  const dirs = webWorkspaceDirs();
  assert.ok(dirs.length > 0);
  for (const dir of dirs) {
    assert.ok(dockerfile.includes(`COPY ${dir}/package.json ./${dir}/package.json`), `manifest of ${dir} is not copied before the install`);
    assert.ok(dockerfile.includes(`COPY ${dir}/ ./${dir}/`), `sources of ${dir} are not copied`);
    if (JSON.parse(read(`${dir}/package.json`)).scripts?.build) {
      assert.ok(dockerfile.includes(`RUN cd ${dir} && pnpm run build`), `${dir} is not built`);
    }
  }
});

test('copies the sources the bundle id hashes (every packages/*/src)', () => {
  for (const dir of workspace.values()) {
    if (!fs.existsSync(path.join(ROOT, dir, 'src'))) continue;
    assert.ok(
      dockerfile.includes(`COPY ${dir}/ ./${dir}/`) || dockerfile.includes(`COPY ${dir}/src/ ./${dir}/src/`),
      `${dir}/src is not copied, so the bundle id would differ from Vercel's`,
    );
  }
});

test('uses the same pinned Node image as the other two images, and patches', () => {
  const image = (p) => /^ARG NODE_IMAGE=(\S+)$/m.exec(read(p))[1];
  assert.match(image('apps/web/Dockerfile'), /@sha256:[0-9a-f]{64}$/);
  assert.strictEqual(image('apps/web/Dockerfile'), image('Dockerfile'));
  assert.strictEqual(image('apps/web/Dockerfile'), image('apps/renderer/Dockerfile'));
  assert.ok(dockerfile.includes('COPY patches/ ./patches/'));
});

test('declares every NEXT_PUBLIC_* variable the web build reads as a build argument', () => {
  // Set by Vercel, or computed by scripts/build-info.cjs, or set from GIT_SHA.
  const notArguments = new Set([
    'NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA', 'NEXT_PUBLIC_VERCEL_GIT_COMMIT_DATE',
    'NEXT_PUBLIC_BUNDLE_ID', 'NEXT_PUBLIC_BUNDLE_HISTORY',
    'NEXT_PUBLIC_BUILD_SHA', 'NEXT_PUBLIC_GIT_COMMIT', 'NEXT_PUBLIC_GIT_COMMIT_SHA',
  ]);
  const names = new Set();
  const scan = (file) => {
    for (const m of fs.readFileSync(file, 'utf8').matchAll(/process\.env(?:\.|\[['"])(NEXT_PUBLIC_[A-Z0-9_]*[A-Z0-9])/g)) names.add(m[1]);
  };
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== '__tests__') walk(full); }
      else if (/\.tsx?$/.test(e.name) && !/\.(test|spec)\./.test(e.name)) scan(full);
    }
  };
  walk(path.join(ROOT, 'apps/web/src'));
  scan(path.join(ROOT, 'apps/web/next.config.ts'));
  for (const name of names) {
    if (notArguments.has(name)) continue;
    assert.match(dockerfile, new RegExp(`^ARG ${name}$`, 'm'), `add "ARG ${name}" to apps/web/Dockerfile and a row to docs/WEB-CONTAINER.md`);
  }
});

test('runs as a non-root user and keeps env files out of the context', () => {
  assert.match(dockerfile, /^USER node$/m);
  const ignore = read('apps/web/Dockerfile.dockerignore');
  for (const line of ['**/.env', '**/.env.*', '**/node_modules', '**/.next']) {
    assert.ok(ignore.split('\n').includes(line), `${line} missing from apps/web/Dockerfile.dockerignore`);
  }
});

test('standalone output is switched on by the container build only', () => {
  assert.ok(dockerfile.includes('WEB_STANDALONE=1'));
  assert.match(read('apps/web/next.config.ts'), /process\.env\.WEB_STANDALONE === '1'/);
});

test('the image fetches its own player document over loopback (old WebViews behind a TLS proxy)', () => {
  assert.match(dockerfile, /WEB_SELF_FETCH=loopback/);
  assert.match(read('apps/web/src/proxy.ts'), /process\.env\.WEB_SELF_FETCH !== 'loopback'/);
});
