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
 * Text is matched the way a page shows it: a line break inside a paragraph is
 * a space on the page, so each paragraph is collapsed to one line before it
 * is matched. A phrase wrapped over two source lines is still found.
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

/**
 * Markup tags removed until none is left, so a tag split by another tag
 * (`<<b>em>`) cannot reassemble into one after a single pass.
 */
function stripTags(text) {
  let previous;
  let current = text;
  do {
    previous = current;
    current = current.replace(/<\/?[A-Za-z][\w.-]*(\s[^<>]*)?\/?>/g, '');
  } while (current !== previous);
  return current;
}

/**
 * Typographic, HTML-entity and JSX-expression apostrophes read as a plain
 * one, and a string split with `' + '` reads as one string.
 */
function normalize(text) {
  const withoutTags = stripTags(
    text
      .replace(/\{\s*(["'`])(?:\\?')\1\s*\}/g, "'")
      .replace(/&rsquo;|&lsquo;|&#8217;|&#8216;|&#0?39;|&#x0*27;|&#x2019;|&#x2018;|&apos;|[\u2018\u2019]/gi, "'")
      .replace(/&nbsp;|&#160;|\u00a0/g, ' ')
      .replace(/\{\s*(["'`])\s+\1\s*\}/g, ' '),
  );
  return withoutTags
    .replace(/\*{1,3}|__/g, '')
    .replace(/(['"`])[ \t]*\+[ \t]*\r?\n?[ \t]*\1/g, '');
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
  { name: 'Clever + roster (any order)', re: /\bclever\b[^.]{0,40}\broster(ing|s)?\b|\broster(ing|s)?\b[^.]{0,40}\bclever\b/i },
  { name: 'alert in a tap', re: /(alert|lockdown|emergency|panic)[^.]*\b(in|with) a (single )?tap\b/i },
  { name: 'message in seconds', re: /\bmessage[^.]*\b(with)?in seconds\b/i },
  { name: 'mensaje en segundos (es)', re: /mensaje[^.]*\ben segundos\b/i },
  { name: '消息 几秒内 (zh)', re: /几秒内[^。]*消息/ },
  { name: 'instant (en adj) / inmediato (es) / 立即 即时 (zh)', re: /de inmediato|inmediatamente|instant[áa]ne[oa]|立即|立刻|即时/i },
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

/**
 * Paragraphs of `text` as the page shows them: split on blank lines, with
 * every run of whitespace (line breaks included) collapsed to one space.
 * Each paragraph keeps the 1-based source line it starts on.
 */
function paragraphs(text) {
  const out = [];
  let current = [];
  let start = 0;
  const flush = () => {
    if (current.length) out.push({ line: start, text: current.join(' ').replace(/\s+/g, ' ').trim() });
    current = [];
  };
  normalize(text)
    .split('\n')
    .forEach((line, i) => {
      if (line.trim() === '') return flush();
      if (!current.length) start = i + 1;
      current.push(line);
    });
  flush();
  return out;
}

function findBanned(text) {
  const hits = [];
  for (const para of paragraphs(text)) {
    for (const b of BANNED) {
      const m = b.re.exec(para.text);
      if (!m) continue;
      const from = Math.max(0, m.index - 40);
      hits.push({ line: para.line, phrase: b.name, text: para.text.slice(from, from + 140) });
    }
  }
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
    // The same phrases wrapped over two source lines, as JSX and markdown
    // wrap prose: the page shows a space where the source has a line break.
    'K-12 districts get Clever\n          rostering with staff sync built in.',
    'Also works on Apple\nTV.',
    'Fire TV sticks and\nRoku players',
    'VenueOS can flash a lockdown, weather, or fire / evacuation message\n          across every screen in your venue within seconds.',
    'A lockdown alert reaches\nevery screen in seconds.',
    'When seconds matter, it\ndoesn&rsquo;t miss.',
    // Every way a page can spell the apostrophe.
    'it doesn&#39;t miss',
    'it doesn&#x27;t miss',
    'it doesn&lsquo;t miss',
    'it doesn‘t miss',
    'it doesn{"\'"}t miss',
    "it doesn{'\\''}t miss",
    // A phrase split across a string concatenation.
    "'K-12 districts get Clever ' +\n      'rostering'",
  ];
  for (const s of samples) {
    assert.ok(findBanned(s).length > 0, `not detected: ${s}`);
  }
  assert.deepEqual(findBanned('A signed push to every connected screen, with an automatic polling backup.'), []);
  assert.deepEqual(findBanned('layouts scale gracefully to any screen resolution.'), []);
  // A blank line ends a paragraph: two separate paragraphs are not one claim.
  assert.deepEqual(findBanned('## Emergency alerts\n\nA page loads in seconds'), []);
  // A hit is reported at the line its paragraph starts on.
  assert.equal(findBanned('Intro.\n\nAlso works on Apple\nTV.')[0].line, 3);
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
  // publicSite covers publicSite.help, the help-center chrome and categories.
  assert.ok(PUBLIC_NAMESPACES.includes('signup'), 'the sign-up catalog namespace is in the scan');
  assert.ok(PUBLIC_NAMESPACES.includes('publicSite'), 'the public-site catalog namespace is in the scan');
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

test('the pricing page, the landing page and the billing help publish no price, trial or service level', () => {
  // Owner, 2026-12-24: customers are quoted and invoiced for 12 months; the website makes no promise.
  const banned = /\$\d|cancel anytime|two months free|prorat|\bSLA\b|money[- ]back|\bguarantee/i;
  for (const p of ['app/pricing/page.tsx', 'content/help/billing.md', 'content/help/generate-with-ai.md']) {
    const text = normalize(fs.readFileSync(path.join(WEB, p), 'utf8'));
    assert.doesNotMatch(text, banned, p);
    assert.doesNotMatch(text, /free trial/i, p);
  }
  assert.doesNotMatch(normalize(fs.readFileSync(path.join(WEB, 'app/page.tsx'), 'utf8')), banned);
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
    const tab = { en: /^Staff sync \(Clever\)$/, es: /personal.*\(Clever\)/i, zh: /教职员工.*Clever/ }[locale];
    assert.match(catalog.settings.shell.tabs.rosters, tab, `${locale}: the Settings entry is named as a staff sync`);
  }
});

test('the Clever names outside the catalogs describe a staff sync too', () => {
  const fallback = fs.readFileSync(path.join(WEB, 'components', 'settings', 'integrations', 'catalog.ts'), 'utf8');
  const name = /export function cleverEntry\([^)]*?name = '([^']+)'/s.exec(fallback);
  assert.ok(name, 'the Clever row has a fallback name');
  assert.match(name[1], /staff/i);
  assert.doesNotMatch(name[1], /student|roster/i);
  const controller = fs.readFileSync(
    path.join(ROOT, 'apps', 'api', 'src', 'integrations', 'clever', 'clever.controller.ts'),
    'utf8',
  );
  assert.doesNotMatch(controller, /Connections → Student rosters/);
  assert.match(controller, /Connections → Staff sync \(Clever\)/);
});

test('the Clever help promises no classroom, bell-schedule or live-notification sync', () => {
  const body = fs.readFileSync(path.join(WEB, 'content', 'help', 'clever.md'), 'utf8');
  const start = body.indexOf('## What it does not do');
  assert.ok(start > 0, 'the article keeps its "What it does not do" section');
  const end = body.indexOf('\n## ', start + 1);
  const notDone = body.slice(start, end);
  assert.match(notDone, /does not import classrooms, sections, bell schedules/);
  assert.match(notDone, /does not receive live change notifications/);
  // Outside that section the article does not mention them at all.
  const rest = body.slice(0, start) + body.slice(end);
  assert.doesNotMatch(rest, /webhook|classroom|bell[- ]schedule|\bsections?\b/i);
});

test('the supported-devices help lists two tiers and an ask-us fallback', () => {
  const body = fs.readFileSync(path.join(WEB, 'content', 'help', 'pair-a-screen.md'), 'utf8');
  assert.match(body, /\*\*Supported — Android displays/);
  assert.match(body, /\*\*Best effort — desktop and ChromeOS browsers/);
  assert.match(body, /cannot wake it from standby/);
  assert.match(body, /ask us first/i);
  assert.doesNotMatch(body, /certified/i);
  assert.doesNotMatch(body, /fire\s*tv/i);
});
