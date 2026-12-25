#!/usr/bin/env node
/**
 * Builds fifteen boards: the three Guest Essentials designs for four kinds of
 * business, and Availability, Museum Today and Bar Hours, redrawn with them.
 *
 *   node apps/web/scripts/build-essentials.cjs
 *
 * A layout in essentials/*.html is the board's markup and styles behind a
 * comment that names its fonts, theme and pictures. This script adds what every
 * board needs (embedded fonts, theme and picture settings, the engine) and then
 * runs the shared editing injectors on the result. Change the sources, not the
 * boards it writes.
 *
 * Fonts travel inside the board: it is drawn in a frame without an origin, on a
 * screen that may be offline. How they were cut: essentials/fonts/cut-fonts.py.
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const copy = require('./essentials/copy.cjs');

const PUBLIC = path.resolve(__dirname, '../public');
const SOURCES = path.join(__dirname, 'essentials');
const DESIGNS = { 'the-guest-edit': 'guest-edit', 'easy-days': 'easy-days', 'city-guide': 'city-guide' };
const STANDALONE = {
  availability: 'templates/signage/real-estate/01-availability-flagship.html',
  'museum-today': 'templates/signage/museum/01-today-flagship.html',
  'bar-hours': 'templates/signage/bar/09-hours-location.html',
};

// name in a layout -> [family, file, weights, style, characters]
const LATIN = 'U+0-FF,U+131,U+152-153,U+2BB-2BC,U+2C6,U+2DA,U+2DC,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212';
const LATIN_EXT = 'U+100-130,U+132-151,U+154-2BA,U+2BD-2C5,U+2C7-2CC,U+2CE-2D7,U+2DD-2FF,U+1E00-1EFF,U+20A0-20AB,U+20AD-20C0';
const FONTS = {
  Newsreader: [['Newsreader', 'Newsreader', '400 700']],
  Syne: [['Syne', 'Syne', '400 800']],
  Manrope: [['Manrope', 'Manrope', '400 800']],
  'Space Mono': [['Space Mono', 'SpaceMono', '400']],
  'Cormorant Garamond': [['Cormorant Garamond', 'CormorantGaramond', '500 700']],
  'Cormorant Garamond Italic': [
    ['Cormorant Garamond', 'CormorantGaramond-Italic', '500 700', 'italic', LATIN],
    ['Cormorant Garamond', 'CormorantGaramond-Italic-ext', '500 700', 'italic', LATIN_EXT],
  ],
  Fraunces: [['Fraunces', 'Fraunces', '400 700']],
  'Fraunces Italic': [
    ['Fraunces', 'Fraunces-Italic', '400 700', 'italic', LATIN],
    ['Fraunces', 'Fraunces-Italic-ext', '400 700', 'italic', LATIN_EXT],
  ],
};
const TOKENS = [
  ['brand'], ['brand2'], ['accent'], ['accent2'], ['ink'], ['bg'], ['pos', '#2f8f5b'], ['neg', '#c2483c'],
  ['fDisplay', null, '--f-display'], ['fHead', null, '--f-head'], ['fBody', 'Manrope', '--f-body'], ['fMono', 'Manrope', '--f-mono'], ['scale', '1'],
];
// Sixteen shallow scallops: the outline of a paper seal.
const SEAL = (() => {
  const at = (i) => { const turn = (Math.PI * i) / 8; return `${(100 + 84 * Math.cos(turn)).toFixed(1)} ${(100 + 84 * Math.sin(turn)).toFixed(1)}`; };
  return `M${at(0)}${Array.from({ length: 16 }, (_, i) => `A17.4 17.4 0 0 1 ${at(i + 1)}`).join('')}Z`;
})();

const read = (name) => fs.readFileSync(path.join(SOURCES, name), 'utf8');
const escape = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const field = (key, value) => `<span data-field="${key}">${escape(value)}</span>`;
const embedded = {};

function fontFaces(names) {
  return names.flatMap((name) => FONTS[name]).map(([family, file, weight, style = 'normal', range]) => {
    embedded[file] = embedded[file] || fs.readFileSync(path.join(SOURCES, 'fonts', `${file}.woff2`)).toString('base64');
    return `@font-face{font-family:"${family}";font-style:${style};font-weight:${weight};${range ? `unicode-range:${range};` : ''}src:url(data:font/woff2;base64,${embedded[file]}) format("woff2")}`;
  }).join('\n');
}

function board(layout, { title, photos, logo, fill = (body) => body }) {
  const source = read(`${layout}.html`);
  const [, settings, styles, markup] = source.match(/^<!--board ([\s\S]*?)-->\s*<style>([\s\S]*?)<\/style>\s*([\s\S]*)$/);
  const design = JSON.parse(settings);
  const pictures = photos || design.photos;
  const theme = TOKENS.map(([token, fallback, variable]) => {
    const value = design.theme[token] || (token === 'fHead' ? design.theme.fDisplay : fallback);
    if (!value) throw new Error(`${layout}: the theme has no ${token}`);
    return { token, value, css: `${variable || `--${token}`}:${variable ? `"${value}"` : value}` };
  });
  const slots = { 'brand.logo': { alt: logo || design.logo }, ...pictures };

  const body = fill(markup)
    .replace(/data-imgslot="([^"]+)"/g, (whole, key) => {
      if (!slots[key]) throw new Error(`${layout}: nothing is known about the picture ${key}`);
      return `${whole} data-img="${slots[key].src || ''}" role="img" aria-label="${escape(slots[key].alt)}"`;
    })
    .replace('@seal', SEAL)
    // ~ in the copy is a space no line is broken at.
    .replace(/>[^<]*</g, (text) => text.replace(/~/g, '\u00a0'))
    .replace(/\n\s*/g, '')
    .trim();
  const left = body.match(/["\s]@[\w.]+/);
  if (left) throw new Error(`${layout}: ${left[0]} was not filled in`);

  // The focus of a picture is part of the drawing, one per orientation; an
  // empty position setting is what the editor shows as "As designed".
  const focus = Object.values(pictures).filter((picture) => picture.focus)
    .map(({ focus: [landscape, portrait] }) => `.photo{background-position:${landscape}}[data-orient=portrait] .photo{background-position:${portrait}}`).join('');
  const controls = [
    ...(/data-live/.test(body) ? [['clock.mode', 'live'], ['clock.timeZone', ''], ['clock.locale', 'en-US'], ['clock.hour12', 'yes']] : []),
    ['carousel.autoplay', 'yes'], ['carousel.transition', 'fade'], ['carousel.intervalSeconds', '10'],
    ...Object.entries(slots).flatMap(([key, { src, alt }]) => [
      [`media.${key}.slides`, JSON.stringify(src ? [src] : [])], [`media.${key}.mode`, 'single'],
      [`media.${key}.fit`, src ? 'cover' : 'contain'], [`media.${key}.position`, src ? '' : 'center'], [`media.${key}.alt`, alt],
    ]),
  ];

  return `<!doctype html>
<html lang="en" data-native-carousels="true">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escape(title || design.name)}</title>
<!-- Written by apps/web/scripts/build-essentials.cjs from apps/web/scripts/essentials/${layout}.html: change it there.
     ${[...new Set(design.fonts.map((name) => FONTS[name][0][0]))].join(', ')}: SIL Open Font License 1.1, https://openfontlicense.org, notices in apps/web/scripts/essentials/fonts/OFL.txt -->
<style>
${fontFaces(design.fonts)}
</style>
<style>
:root{--stage-w:3840px;--stage-h:2160px;--stage-scale:.5;${theme.map(({ css }) => css).join(';')}}
${read('base.css').trim()}
${styles.trim()}
${focus}
</style>
</head>
<body>
<div data-widget="theme" hidden>${theme.map(({ token, value }) => field(`theme.${token}`, value)).join('')}</div>
<div data-controls hidden>${controls.map(([key, value]) => field(key, value)).join('')}</div>
${body}
<script>
${read('runtime.js').trim()}
</script>
<script defer src="/templates/_native-image-carousel.js"></script>
</body>
</html>
`;
}

/** Puts one business's words into a shared layout. */
function words(business, slug) {
  const { topics, text, [slug]: own = {} } = copy[business];
  const said = { ...text, ...own };
  const names = Object.fromEntries(['one', 'two', 'three', 'four', 'five'].map((word, i) => [word, topics[i]]));
  return (markup) => markup
    .replace(/data-field="@(\w+)\./g, (_, word) => `data-field="${names[word]}.`)
    // A second line of facts is drawn only where a business has one to say.
    .replace(/<p class="fact" data-field="([^"]+)"[^>]*><\/p>/g, (whole, key) => (key in said ? whole : ''))
    .replace(/(data-field="([^"]+)"[^>]*>)(<\/)/g, (whole, open, key, close) => {
      if (!(key in said)) throw new Error(`${business}/${slug}: nothing is written for ${key}`);
      return open + escape(said[key]) + close;
    });
}

const boards = Object.keys(copy).flatMap((business) => Object.entries(DESIGNS).map(([slug, layout]) => {
  const { title, logo, photo, [slug]: own = {} } = copy[business];
  const name = JSON.parse(read(`${layout}.html`).match(/^<!--board ([\s\S]*?)-->/)[1]).name;
  return [`templates/signage/essentials/${business}/${slug}.html`, board(layout, {
    title: `${title} · ${name}`, logo, photos: { 'hero.photo': own.photo || photo }, fill: words(business, slug),
  })];
})).concat(Object.entries(STANDALONE).map(([layout, file]) => [file, board(layout, {})]));

for (const [file, html] of boards) {
  fs.mkdirSync(path.dirname(path.join(PUBLIC, file)), { recursive: true });
  fs.writeFileSync(path.join(PUBLIC, file), html);
}
const inject = (script, args) => execFileSync(process.execPath, [path.join(__dirname, script), ...args], { stdio: ['ignore', 'pipe', 'inherit'] });
for (const [file] of boards) inject('inject-shim-v2.cjs', [file.replace('templates/', '')]);
inject('inject-media-controls.cjs', boards.map(([file]) => file));
console.log(`${boards.length} boards written, ${Math.round(boards.reduce((sum, [file]) => sum + fs.statSync(path.join(PUBLIC, file)).size, 0) / 1024)} KB together`);
