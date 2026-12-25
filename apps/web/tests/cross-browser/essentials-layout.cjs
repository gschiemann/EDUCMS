/**
 * Nothing on the Guest Essentials boards, or on the three boards redrawn with
 * them, is cut off, too small, too close to the edge, on top of its neighbour
 * or hard to read: as shipped, with longer words, with full lists and with
 * other colours. Both orientations, both engines.
 *
 *   node apps/web/tests/cross-browser/essentials-layout.cjs [folder for pictures]
 */
const fs = require('node:fs');
const path = require('node:path');
const { boards, inBothEngines, open } = require('./essentials-boards.cjs');

const shots = process.argv[2];
if (shots) fs.mkdirSync(shots, { recursive: true });

// What people really type: longer than the sample, never a novel.
const LONGER = [
  [/^brand\.name$/, 'The Alder House Collection'],
  [/^brand\.(descriptor|tag|tagline)$/, 'Hotel, garden and conference center'],
  [/^brand\.initial$/, 'AH'],
  [/^hero\.title$/, 'A little guidance. A much warmer welcome.'],
  [/^hero\.intro$/, 'Everything you may need today, gathered in one place for you.'],
  [/^feat\.name$/, 'Residence Tower 2101'],
  [/\.value$/, 'Breakfast from 6:30 AM'],
  [/^(?!feat).*\.detail$/, 'On the second floor, past the reading room and to the left.'],
  [/^avail\.\d\.name$/, '3 bed · penthouse with garden'],
  [/^avail\.\d\.desc$/, '2,200 sq ft, private terrace, two parking places'],
  [/^avail\.\d\.price$/, '$12,250'],
  [/^prog\.\d\.name$/, 'Family art lab: make your own sun print'],
  [/^prog\.\d\.loc$/, 'Learning Studio'],
  [/^h\.\d\.d$/, 'Wednesday – Thursday'],
  [/^h\.\d\.v$/, '11:30 AM – 12:30 AM'],
  [/^(addr|contact)\.(name|line|phone|web)$/, 'The Lantern Bar at Harbor House'],
  [/^foot\.\w+(?<!Label)$/, 'Smart casual, no caps'],
  [/^(date\.dow|clock\.hhmm)$/, null], // set by the clock below
];
const PALETTES = [
  { background: '#ffffff', text: '#1b1b1b', primary: '#ffd200', secondary: '#0033a0', accent: '#ff5a1f' },
  { background: '#101820', text: '#ffffff', primary: '#e4002b', secondary: '#f1f1f1', accent: '#0b0b0b' },
];

const MEASURE = (floor) => {
  const stage = document.querySelector('.stage'), sheet = stage.getBoundingClientRect(), scale = sheet.width / stage.offsetWidth;
  const probe = document.createElement('canvas').getContext('2d');
  const luminance = (colour) => {
    probe.fillStyle = '#000'; probe.fillStyle = colour;
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(probe.fillStyle.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  // The ink of a text, in stage pixels: from the top of its highest letter to the end of its longest tail.
  const ink = (el, css) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const lines = [...range.getClientRects()].filter((r) => r.width > 0);
    probe.font = [css.fontStyle, css.fontWeight, css.fontSize, css.fontFamily].join(' ');
    const letters = probe.measureText(css.textTransform === 'uppercase' ? el.textContent.toUpperCase() : el.textContent);
    return {
      left: Math.min(...lines.map((r) => r.left - sheet.left)) / scale, right: Math.max(...lines.map((r) => r.right - sheet.left)) / scale,
      top: Math.min(...lines.map((r) => r.top - sheet.top)) / scale + letters.fontBoundingBoxAscent - letters.actualBoundingBoxAscent,
      bottom: Math.max(...lines.map((r) => r.bottom - sheet.top)) / scale - letters.fontBoundingBoxDescent + letters.actualBoundingBoxDescent,
    };
  };
  const texts = [...stage.querySelectorAll('[data-field]')].filter((el) => el.offsetWidth && el.textContent.trim()).map((el) => {
    const css = getComputedStyle(el), size = parseFloat(css.fontSize);
    return { el, key: el.dataset.field, size, css, box: ink(el, css), turned: Boolean(el.closest('.seal')) };
  });
  const wrong = [];
  for (const { el, key, size, css, box, turned } of texts) {
    if (size < (el.closest('.logo') ? 30 : floor || Number(el.dataset.fitMin))) wrong.push(`${key} is ${size}px`);
    if (el.scrollWidth > el.clientWidth + 1) wrong.push(`${key} is wider than its column`);
    const room = Math.min(box.left, box.top, stage.offsetWidth - box.right, stage.offsetHeight - box.bottom);
    if (room < 24) wrong.push(`${key} is ${Math.round(room)}px from the edge of the screen`);
    for (let frame = el.parentElement; frame !== stage && !turned; frame = frame.parentElement) {
      const r = frame.getBoundingClientRect(), paint = getComputedStyle(frame), clips = paint.overflow !== 'visible', slack = clips ? 1 : 8;
      if (!clips && paint.backgroundImage === 'none' && /, 0\)$/.test(paint.backgroundColor) && !(parseFloat(paint.borderTopWidth) && parseFloat(paint.borderBottomWidth))) continue; // nothing to see of it
      const over = [box.left - (r.left - sheet.left) / scale, box.top - (r.top - sheet.top) / scale, (r.right - sheet.left) / scale - box.right, (r.bottom - sheet.top) / scale - box.bottom];
      if (over.some((room) => room < -slack)) wrong.push(`${key} ${clips ? 'is cut by' : 'leaves'} .${frame.className || frame.tagName} by ${Math.round(-Math.min(...over))}px`);
      if (paint.position === 'absolute') break; // what it lies on, it lies on by design
    }
    // Words over a photo are judged by eye; every other text has a plain surface under it.
    let surface = el;
    while (surface && /^rgba\(.*, 0\)$|^transparent$/.test(getComputedStyle(surface).backgroundColor)) surface = surface.parentElement;
    const fill = turned ? getComputedStyle(stage.querySelector('.seal svg')).fill : /radial/.test(getComputedStyle(el.closest('.stub,.answer') || stage).backgroundImage) ? getComputedStyle(stage).getPropertyValue(el.closest('.stub') ? '--accent' : '--bg') : getComputedStyle(surface).backgroundColor;
    const [a, b] = [luminance(css.color), luminance(fill)].sort((x, y) => y - x);
    const contrast = (a + 0.05) / (b + 0.05);
    if (contrast < 3) wrong.push(`${key} has a contrast of ${contrast.toFixed(1)} (${css.color} on ${fill})`);
  }
  for (const [i, a] of texts.entries()) for (const b of texts.slice(i + 1)) {
    if (Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left) > 2 && Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top) > 2) wrong.push(`${a.key} runs into ${b.key}`);
  }
  return { wrong, smallest: Math.min(...texts.filter(({ el }) => !el.closest('.logo')).map(({ size }) => size)) };
};

(async () => {
  const failures = [];
  let looked = 0, smallest = Infinity;
  await inBothEngines(async (browser, engine, origin) => {
    for (const url of boards) for (const landscape of [true, false]) {
      const board = await open(browser, origin, url, { landscape });
      const name = `${url.replace(/^\/templates\/signage\/(essentials\/)?|\.html$/g, '').replace(/\//g, '-')}-${landscape ? 'landscape' : 'portrait'}`;
      const keys = await board.frame.locator('.stage [data-field]').evaluateAll((els) => els.map((el) => el.dataset.field));
      const text = Object.fromEntries(keys.map((key) => [key, LONGER.find(([match]) => match.test(key))?.[1]]).filter(([, value]) => value));
      const lists = await board.frame.locator('[data-repeat-max]').evaluateAll((els) => els.map((el) => [el.querySelector('[data-field]').dataset.field.split('.')[0], Number(el.dataset.repeatMax)]));
      const repeat = Object.fromEntries(lists);
      const cases = {
        'as shipped': null,
        longer: { text },
        ...(lists.length ? { 'full list': { text: {}, repeat }, 'full list, longer': { text, repeat } } : {}),
        ...Object.fromEntries(PALETTES.map((brand, i) => [`palette ${i + 1}`, { text: {}, ...(lists.length ? { repeat: Object.fromEntries(lists.map(([key]) => [key, 4])) } : {}), brand }])),
      };
      for (const [step, message] of Object.entries(cases)) {
        if (message) await board.say({ type: 'educms-overrides', ...message });
        const rows = await board.frame.locator('[data-repeat-max]').evaluateAll((els) => els.map((el) => el.childElementCount));
        if (step.startsWith('full list')) lists.forEach(([group, most], i) => { if (rows[i] !== most) failures.push(`${engine} ${name}, ${step}: ${rows[i]} rows of ${group}, not ${most}`); });
        const found = await board.frame.evaluate(MEASURE, /longer/.test(step) ? 50 : 0);
        looked += 1;
        smallest = Math.min(smallest, found.smallest);
        failures.push(...found.wrong.map((what) => `${engine} ${name}, ${step}: ${what}`));
        if (shots) await board.page.screenshot({ path: path.join(shots, `${name}-${step.replace(/\W+/g, '-')}-${engine}.png`) });
      }
      failures.push(...board.errors.map((error) => `${engine} ${name}: ${error}`));
      await board.page.close();
    }
  });
  if (failures.length) { console.error(failures.join('\n')); console.error(`essentials-layout: ${failures.length} faults in ${looked} layouts`); process.exit(1); }
  console.log(`essentials-layout: ${looked} layouts clean, no text under ${smallest}px`);
})().catch((error) => { console.error(error); process.exit(1); });
