'use strict';
// The Player release workflow must attach the APK files it built. player-v1.1.68
// (2026-12-03) was published with NO files: the build job handed the file names
// to publish-release as job outputs, GitHub dropped those outputs as possibly
// secret-bearing, the paths collapsed to directories, a `-s` check passed on a
// non-empty directory, and the release step published an empty release. The API
// then had no APK to serve as "latest". These checks pin the shape that cannot
// fail that way.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const WORKFLOW = path.join(__dirname, '..', '..', '.github', 'workflows', 'android-player-apk.yml');

function readWorkflow(file = process.env.APK_WORKFLOW_FILE || WORKFLOW) {
  return fs.readFileSync(file, 'utf8');
}

/** The text of one top-level job (from `  <id>:` to the next job or EOF). */
function jobText(yml, id) {
  const lines = yml.split('\n');
  const start = lines.findIndex((l) => l === `  ${id}:`);
  assert.ok(start >= 0, `job ${id} not found`);
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^ {2}[A-Za-z0-9_-]+:\s*$/.test(lines[i])) { end = i; break; }
  }
  return lines.slice(start, end).join('\n');
}

/** The text of the step whose `uses:` or `name:` line matches. */
function stepText(job, pattern) {
  const steps = job.split(/\n(?= {6}- )/);
  const step = steps.find((s) => pattern.test(s));
  assert.ok(step, `step ${pattern} not found`);
  return step;
}

test('no APK file name crosses jobs as a job output', () => {
  const yml = readWorkflow();
  const uses = yml.match(/needs\.build-apk\.outputs\.[A-Za-z0-9_]+/g) || [];
  const names = uses.filter((u) => /apk_name|_apk\b|file/i.test(u));
  assert.deepEqual(names, [], 'publish-release must find the files itself, not read their names from build-apk outputs');
  const build = jobText(yml, 'build-apk');
  const outputs = (build.match(/\n {4}outputs:\n((?: {6}.*\n)+)/) || [, ''])[1];
  assert.doesNotMatch(outputs, /apk_name|steps\.locate(-manager)?\.outputs\.(name|apk)\b/, 'build-apk must not export APK file names');
});

test('the release step fails on a pattern that matches no file', () => {
  const publish = jobText(readWorkflow(), 'publish-release');
  const release = stepText(publish, /uses: softprops\/action-gh-release@/);
  assert.match(release, /\n\s+fail_on_unmatched_files:\s*true\b/);
  const files = (release.match(/\n {10}files: \|\n((?: {12}.*\n)+)/) || [, ''])[1]
    .split('\n').map((l) => l.trim()).filter(Boolean);
  assert.deepEqual(files, ['dist/player/*.apk', 'dist/manager/*.apk']);
});

test('the artifact check tests files, exactly one per directory, before the release step', () => {
  const publish = jobText(readWorkflow(), 'publish-release');
  const guard = stepText(publish, /name: Confirm each artifact holds exactly one APK/);
  assert.match(guard, /-type f -name '\*\.apk'/);
  assert.match(guard, /\[ "\$count" -eq 1 \]/);
  assert.match(guard, /\[ -f "\$f" \]/);
  assert.ok(publish.indexOf('Confirm each artifact holds exactly one APK') < publish.indexOf('softprops/action-gh-release@'),
    'the check must run before the release is created');
});

test('the release is read back and must carry the Player APK', () => {
  const publish = jobText(readWorkflow(), 'publish-release');
  const readBack = stepText(publish, /name: Confirm the release carries both APKs/);
  assert.match(readBack, /releases\/tags\/\$\{GITHUB_REF_NAME\}/);
  assert.match(readBack, /no Player APK attached"; exit 1/);
  assert.ok(publish.indexOf('softprops/action-gh-release@') < publish.indexOf('Confirm the release carries both APKs'),
    'the read-back must run after the release step');
});
