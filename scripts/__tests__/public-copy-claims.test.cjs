#!/usr/bin/env node
/**
 * Public copy claims guard.
 *
 * The public pages (landing, sign-up, pricing, the printable guide), the
 * marketing components and the help center may only say what the product is
 * shown to do. This test reads that copy from disk and fails when a phrase
 * the product cannot back up comes back:
 *
 *   - devices that cannot run the player (Apple TV, Roku, "any smart TV",
 *     "any screen")
 *   - a Clever rostering promise (the connection syncs staff accounts only)
 *   - absolute delivery wording ("instantly", "doesn't miss", "never miss",
 *     "logged forever", "one-tap" alerts, an alert "in seconds") in en, es
 *     and zh
 *
 * Plain `node:test` — no jest, no deps, runnable as:
 *   node scripts/__tests__/public-copy-claims.test.cjs
 *   node --test scripts/__tests__/*.test.cjs
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const WEB = path.join(ROOT, 'apps', 'web', 'src');

/** Public source files whose text reaches a visitor. */
function publicSourceFiles() {
  const fixed = [
    'app/page.tsx',
    'app/signup/page.tsx',
    'app/pricing/page.tsx',
    'app/guide/getting-started/page.tsx',
  ].map((p) => path.join(WEB, p));
  const marketingDir = path.join(WEB, 'components', 'marketing');
  const marketing = fs
    .readdirSync(marketingDir)
    .filter((f) => f.endsWith('.tsx'))
    .map((f) => path.join(marketingDir, f));
  const helpDir = path.join(WEB, 'content', 'help');
  const help = fs
    .readdirSync(helpDir)
    .filter((f) => f.endsWith('.md'))
    .map((f) => path.join(helpDir, f));
  return [...fixed, ...marketing, ...help];
}

/** Message-catalog namespaces rendered on the public pages. */
const PUBLIC_NAMESPACES = ['signup', 'publicSite'];
const LOCALES = ['en', 'es', 'zh'];

/** Typographic and HTML-entity apostrophes read as a plain one. */
function normalize(text) {
  return text
    .replace(/&rsquo;|&#8217;|&apos;|’/g, "'")
    .replace(/&nbsp;| /g, ' ');
}

const BANNED = [
  { name: 'Apple TV', re: /apple\s*tv/i },
  { name: 'Roku', re: /\broku\b/i },
  { name: 'any smart TV', re: /\bany (modern )?smart tvs?\b/i },
  // "any screen resolution" (a layout statement) is not a device claim.
  { name: 'any screen', re: /\b(on|to) any screen\b(?! resolution)/i },
  { name: 'cualquier pantalla (es)', re: /cualquier pantalla/i },
  { name: '任何屏幕 (zh)', re: /任何屏幕|任意屏幕/ },
  { name: 'Clever rostering', re: /clever\s+rostering/i },
  { name: 'Student rosters', re: /student rosters/i },
  { name: 'instantly', re: /\binstantly\b/i },
  { name: "doesn't miss", re: /does(n't| not) miss/i },
  { name: 'never miss', re: /never miss(es)?\b/i },
  { name: 'logged forever', re: /\b(logged|kept|stored|recorded) forever\b/i },
  { name: 'one-tap alert', re: /one[- ]tap (lockdown|alert|emergency|panic)/i },
  { name: 'al instante (es)', re: /al instante|instant[áa]neamente/i },
  // "in seconds" is only a problem next to an alert: delivery time is not a
  // number the product has measured across a fleet.
  { name: 'alert in seconds', re: /(alert|lockdown|emergency|evacuat)[^.]*\b(with)?in seconds\b/i },
  { name: 'alerta en segundos (es)', re: /(alerta|confinamiento|emergencia|evacuaci)[^.]*\ben segundos\b/i },
  { name: '几秒内 警报 (zh)', re: /(警报|封锁|紧急|疏散)[^。]*几秒内|几秒内[^。]*(警报|封锁|紧急|疏散)/ },
  { name: 'un toque (es)', re: /(alerta|emergencia)[^.]*con un toque/i },
  { name: '一键警报 (zh)', re: /一键[^。]{0,8}(警报|封锁)/ },
  { name: '瞬间 / 即刻 (zh)', re: /瞬间|即刻|瞬時/ },
];

function findBanned(text) {
  const hits = [];
  const lines = normalize(text).split('\n');
  lines.forEach((line, i) => {
    for (const b of BANNED) {
      if (b.re.test(line)) hits.push({ line: i + 1, phrase: b.name, text: line.trim().slice(0, 140) });
    }
  });
  return hits;
}

function flatten(node, prefix, out) {
  for (const [k, v] of Object.entries(node)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object') flatten(v, key, out);
    else out.push([key, String(v)]);
  }
  return out;
}

test('the scanner recognises every banned phrase (the guard is not vacuous)', () => {
  const samples = [
    'Works on Apple TV',
    'Fire TV sticks, Roku (with web browser)',
    'Any modern smart TV with a browser',
    'Runs on any screen',
    'then drop it on any screen.',
    'listas para cualquier pantalla',
    '任何屏幕都能运行',
    'K-12 districts get Clever rostering',
    'Settings → Connections → Student rosters',
    'A triggered alert instantly replaces the content',
    'When seconds matter, it doesn&rsquo;t miss.',
    'When seconds matter, it doesn’t miss.',
    'You will never miss an alert',
    'Every action logged forever',
    'One-tap lockdown on every screen',
    'las alertas llegan al instante',
    'Lockdown, fire / evacuate, and weather messages flip every screen in seconds.',
    'trigger an emergency alert across all of them in seconds',
    'activa una alerta de emergencia en todas ellas en segundos',
    '并在几秒内向所有屏幕发出紧急警报',
    'Alertas de emergencia con un toque',
    '一键发出紧急警报',
    '警报瞬间送达',
  ];
  for (const s of samples) {
    assert.ok(findBanned(s).length > 0, `not detected: ${s}`);
  }
  assert.deepEqual(findBanned('A signed push to every connected screen, with an automatic polling backup.'), []);
  assert.deepEqual(findBanned('layouts scale gracefully to any screen resolution.'), []);
});

test('the scan covers the public pages, the marketing components and the help center', () => {
  const files = publicSourceFiles();
  for (const f of files) assert.ok(fs.existsSync(f), `missing: ${path.relative(ROOT, f)}`);
  const rel = files.map((f) => path.relative(ROOT, f).split(path.sep).join('/'));
  assert.ok(rel.includes('apps/web/src/app/page.tsx'));
  assert.ok(rel.includes('apps/web/src/components/marketing/IndustryShowcase.tsx'));
  assert.ok(rel.includes('apps/web/src/content/help/pair-a-screen.md'));
  assert.ok(rel.includes('apps/web/src/content/help/clever.md'));
  assert.ok(rel.filter((r) => r.endsWith('.md')).length >= 30, 'help articles are in the scan');
});

test('public pages and help content make no claim the product cannot back up', () => {
  const failures = [];
  for (const file of publicSourceFiles()) {
    for (const hit of findBanned(fs.readFileSync(file, 'utf8'))) {
      failures.push(`${path.relative(ROOT, file)}:${hit.line} [${hit.phrase}] ${hit.text}`);
    }
  }
  assert.deepEqual(failures, []);
});

test('the public message catalogs (en, es, zh) make no such claim either', () => {
  const failures = [];
  for (const locale of LOCALES) {
    const catalog = JSON.parse(fs.readFileSync(path.join(WEB, 'i18n', 'messages', `${locale}.json`), 'utf8'));
    for (const ns of PUBLIC_NAMESPACES) {
      assert.ok(catalog[ns], `${locale}.json has the ${ns} namespace`);
      for (const [key, value] of flatten(catalog[ns], ns, [])) {
        for (const hit of findBanned(value)) failures.push(`${locale}.json ${key} [${hit.phrase}] ${hit.text}`);
      }
    }
  }
  assert.deepEqual(failures, []);
});

test('the Clever settings labels describe a staff sync in every language', () => {
  for (const locale of LOCALES) {
    const catalog = JSON.parse(fs.readFileSync(path.join(WEB, 'i18n', 'messages', `${locale}.json`), 'utf8'));
    const labels = [
      catalog.settings.shell.tabs.rosters,
      catalog.settings.shell.jobs.clever.label,
      catalog.settings.cc.integrations.families.clever,
      catalog.settings.cc.integrations.pages.clever.title,
      catalog.settings.cc.integrations.pages.clever.description,
      catalog.settings.cc.integrations.blurbs.roster,
    ];
    for (const label of labels) {
      assert.doesNotMatch(label, /student|estudiante|学生/i, `${locale}: ${label}`);
    }
  }
});

test('the supported-devices help lists two tiers and an ask-us fallback', () => {
  const body = fs.readFileSync(path.join(WEB, 'content', 'help', 'pair-a-screen.md'), 'utf8');
  assert.match(body, /\*\*Supported — Android displays/);
  assert.match(body, /\*\*Best effort — desktop and ChromeOS browsers/);
  assert.match(body, /cannot wake it from standby/);
  assert.match(body, /ask us first/i);
  assert.doesNotMatch(body, /certified/i);
});
