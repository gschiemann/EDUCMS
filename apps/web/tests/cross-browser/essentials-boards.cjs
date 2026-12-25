/**
 * The boards written by scripts/build-essentials.cjs, opened the way the
 * builder and the player open them: in a sandboxed frame without an origin.
 * Shared by essentials-cms.cjs and essentials-layout.cjs.
 */
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium, webkit } = require('@playwright/test');

const PUBLIC = path.resolve(__dirname, '../../public');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.jpg': 'image/jpeg', '.png': 'image/png' };
const only = new RegExp(process.env.ESSENTIALS_ONLY || '');

const boards = [];
(function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(file);
    else if (entry.name.endsWith('.html') && fs.readFileSync(file, 'utf8').includes('Written by apps/web/scripts/build-essentials.cjs')) {
      boards.push('/' + path.relative(PUBLIC, file).split(path.sep).join('/'));
    }
  }
})(path.join(PUBLIC, 'templates/signage'));

/** The line a passer-by reads first, and the picture, on each kind of board. */
const LEAD = { 'real-estate': ['feat.name', 'feat.photo'], museum: ['feat.name', 'feat.photo'], bar: ['hours.title', 'venue.photo'] };
const lead = (url) => LEAD[url.split('/')[3]] || ['hero.title', 'hero.photo'];

const encode = (value) => encodeURIComponent(Buffer.from(JSON.stringify(value)).toString('base64'));

async function open(browser, origin, url, { landscape = true, ...edits } = {}) {
  const page = await browser.newPage({ viewport: landscape ? { width: 1920, height: 1080 } : { width: 1080, height: 1920 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('response', (response) => { if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`); });
  // No network: the boards carry their fonts. The shared companion still asks Google for them, as on
  // every board; any other address would be a board that is not self-contained.
  await page.route((to) => to.hostname !== '127.0.0.1', (route) => {
    if (!route.request().url().startsWith('https://fonts.googleapis.com/')) errors.push(`asked for ${route.request().url()}`);
    return route.abort();
  });
  await page.goto(`${origin}/__host__`);
  await page.setContent(`<style>html,body{margin:0;height:100%}iframe{display:block;width:100%;height:100%;border:0}</style>
    <iframe sandbox="allow-scripts" src="${origin}${url}?${Object.entries(edits).map(([name, value]) => `${name}=${encode(value)}`).join('&')}"></iframe>`);
  const frame = await (await page.waitForSelector('iframe')).contentFrame();
  await frame.waitForFunction(() => window.__essentialsReady === true);
  return {
    page, frame, errors,
    async say(message) {
      await page.evaluate((data) => document.querySelector('iframe').contentWindow.postMessage(data, '*'), message);
      await frame.evaluate(() => new Promise((done) => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(done)), 40)));
    },
  };
}

/** Runs `check(browser, engine, origin)` in both engines on a server of its own. */
async function inBothEngines(check) {
  const server = http.createServer((request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost');
    if (pathname === '/__host__') return response.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html>');
    const file = path.join(PUBLIC, decodeURIComponent(pathname));
    if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file)) return response.writeHead(404).end();
    response.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    return fs.createReadStream(file).pipe(response);
  });
  await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
  try {
    for (const [engine, kind] of Object.entries({ chromium, webkit })) {
      const browser = await kind.launch();
      try { await check(browser, engine, `http://127.0.0.1:${server.address().port}`); } finally { await browser.close(); }
    }
  } finally { server.close(); }
}

if (boards.length !== 15) throw new Error(`${boards.length} boards name build-essentials.cjs as their source, not 15`);
module.exports = { boards: boards.filter((url) => only.test(url)), lead, open, inBothEngines };
