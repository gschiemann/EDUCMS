#!/usr/bin/env node
// Makes the corporate directory and touch boards run on old Android system
// WebViews (Chrome 66, Android 9). Idempotent: run it again after the boards
// are rebuilt, then regenerate their posters.
//   1. lower script syntax Chrome 66 cannot parse (`?.`, `??`);
//   2. add the functions it does not have;
//   3. write out `:is()` selectors, which it drops rule and all.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { transformSync, buildSync } = require('esbuild');
const root = path.resolve(__dirname, '../../..');
const base = path.join(root, 'apps/web/public/templates/signage/corporate');
const MARK = '/*EDUCMS-OLD-ENGINE-V1*/';

const POLYFILL = `
var G = window;
if (typeof G.globalThis === 'undefined') G.globalThis = G;
function def(obj, key, value) {
  if (obj && !obj[key]) Object.defineProperty(obj, key, { value: value, writable: true, configurable: true });
}
def(Array.prototype, 'at', function (i) { i = Math.trunc(i) || 0; return this[i < 0 ? this.length + i : i]; });
def(String.prototype, 'at', function (i) { i = Math.trunc(i) || 0; var c = this.charAt(i < 0 ? this.length + i : i); return c === '' ? undefined : c; });
def(Array.prototype, 'flat', function flat(depth) {
  var d = depth === undefined ? 1 : Math.trunc(depth) || 0;
  return Array.prototype.reduce.call(this, function (out, v) {
    if (d > 0 && Array.isArray(v)) out.push.apply(out, flat.call(v, d - 1)); else out.push(v);
    return out;
  }, []);
});
def(Object, 'fromEntries', function (entries) {
  var out = {};
  Array.from(entries).forEach(function (e) { out[e[0]] = e[1]; });
  return out;
});
def(Promise, 'allSettled', function (list) {
  return Promise.all(Array.from(list).map(function (p) {
    return Promise.resolve(p).then(
      function (value) { return { status: 'fulfilled', value: value }; },
      function (reason) { return { status: 'rejected', reason: reason }; });
  }));
});
[window.Element, window.Document, window.DocumentFragment].forEach(function (C) {
  def(C && C.prototype, 'replaceChildren', function () {
    while (this.firstChild) this.removeChild(this.firstChild);
    this.append.apply(this, arguments);
  });
});
`;
// Flex `gap` (Chrome 84): the player's own feature-detected stand-in.
const flexGap = buildSync({
  stdin: {
    contents: `import { applyFlexGapPolyfill, isFlexGapSupported } from './flex-gap-polyfill';
      addEventListener('load', function () {
        if (isFlexGapSupported()) return;
        var queued = false;
        function run() { queued = false; applyFlexGapPolyfill(document.body); }
        run();
        new MutationObserver(function () { if (!queued) { queued = true; setTimeout(run, 100); } })
          .observe(document.body, { childList: true, subtree: true });
      });`,
    resolveDir: path.join(root, 'apps/web/src/lib'), loader: 'ts',
  },
  bundle: true, minify: true, format: 'iife', target: 'chrome66', charset: 'utf8', write: false,
}).outputFiles[0].text.trim();
const prelude = '<script>' + MARK + '(function(){' +
  transformSync(POLYFILL, { target: 'chrome66', minify: true }).code.trim() + '})();' + flexGap + '</script>';

/** Lowered code, or the input untouched when Chrome 66 already reads it. */
function lower(code) {
  const print = (source, target) => transformSync(source, { target, charset: 'utf8', minifyWhitespace: true }).code;
  if (print(code, 'chrome66') === print(code, 'esnext')) return code;
  return transformSync(code, { target: 'chrome66', charset: 'utf8', minifyWhitespace: true }).code;
}

/** Split on top-level commas (not those inside (), [] or quotes). */
function splitList(text) {
  const out = [];
  let depth = 0, quote = '', last = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) { if (ch === quote) quote = ''; }
    else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    else if (ch === ',' && !depth) { out.push(text.slice(last, i)); last = i + 1; }
  }
  out.push(text.slice(last));
  return out;
}
function expandSelector(selector) {
  const at = selector.indexOf(':is(');
  if (at < 0) return [selector];
  let depth = 1, i = at + 4;
  for (; i < selector.length && depth; i++) {
    if (selector[i] === '(') depth++;
    else if (selector[i] === ')') depth--;
  }
  return splitList(selector.slice(at + 4, i - 1)).flatMap((option) =>
    expandSelector(selector.slice(0, at) + option.trim() + selector.slice(i)));
}
/** Every option these boards use is a plain attribute or class, so the written-out list weighs the same. */
function expandIs(css) {
  // Split at braces and semicolons: a regex over the megabyte font data is quadratic.
  return css.split(/([{}])/).map((part, i, all) => {
    if (all[i + 1] !== '{' || part.indexOf(':is(') < 0) return part;
    const head = /^(?:\s|\/\*[\s\S]*?\*\/)*/.exec(part)[0];
    return head + splitList(part.slice(head.length)).flatMap(expandSelector).join(',');
  }).join('');
}

function adapt(html) {
  let next = html.replace(/(<style[^>]*>)([\s\S]*?)(<\/style>)/g, (_, a, css, b) => a + expandIs(css) + b);
  next = next.replace(/(<script(\s[^>]*)?>)([\s\S]*?)(<\/script\b[^>]*>)/gi, (all, open, attrs, code, close) =>
    /type="application/.test(attrs || '') || !code.trim() || code.startsWith(MARK) ? all : open + lower(code) + close);
  next = next.replace(/<script>\/\*EDUCMS-OLD-ENGINE-V1\*\/[\s\S]*?<\/script>/, '');
  return next.replace(/<meta charset="utf-8">/i, (meta) => meta + prelude);
}

const changed = new Map();
function write(file, next) {
  if (next === fs.readFileSync(file, 'utf8')) return;
  fs.writeFileSync(file, next);
  const url = '/templates/signage/corporate/' + path.relative(base, file).split(path.sep).join('/');
  changed.set(url, 'sha256-' + createHash('sha256').update(next).digest('base64'));
}
for (const folder of ['directory', 'commercial-touch']) {
  for (const name of fs.readdirSync(path.join(base, folder))) {
    if (!name.endsWith('.html') || name.startsWith('_')) continue;
    const file = path.join(base, folder, name);
    write(file, adapt(fs.readFileSync(file, 'utf8')));
  }
}
for (const name of ['app.js', 'core.js']) {
  const file = path.join(base, 'commercial-touch/shared', name);
  write(file, lower(fs.readFileSync(file, 'utf8')));
}
const manifestPath = path.join(root, 'docs/templates/corporate-directory-touch-install-manifest.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath));
for (const item of [...manifest.assets, ...manifest.records]) if (changed.has(item.url)) item.sha256 = changed.get(item.url);
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
console.log(`Adapted ${changed.size} files for old WebViews.`);
