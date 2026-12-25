jest.mock('../branding/safe-fetch', () => {
  const actual = jest.requireActual('../branding/safe-fetch');
  return { ...actual, safeFetch: jest.fn() };
});

import * as cheerio from 'cheerio';
import { ProxyController } from './proxy.controller';
import { injectIntoHead, MAX_LINK_CHARS, MAX_PAGE_BYTES, rewriteProxiedHtml } from './proxy-html';
import { safeFetch } from '../branding/safe-fetch';
import { expectLinear, HTML_SHAPES, MB, repeatTo, time } from '../../test/linear-time';

const base = 'https://example.com/dir/page.html';
const rewrite = async (html: string, interactive = false, promoteLazy = true) =>
  (await rewriteProxiedHtml(html, { baseUrl: base, interactive, promoteLazy })).html;
const proxied = (url: string) => `/api/v1/proxy/web?url=${encodeURIComponent(url)}&v=2&interactive=true`;

describe('proxy-html — static mode', () => {
  it.each([
    ['scripts', '<script>a</script><p>1</p><SCRIPT src=x></SCRIPT ><script async src="y"/>z', '<p>1</p>z'],
    ['a script that never ends', '<p>1</p><script>a', '<p>1</p>a'],
    ['script tags in pieces', '<scr<script></script>ipt>a</script foo><p>1</p>', '</script>ipt>a</script foo><p>1</p>'],
    ['handlers', `<p onclick="a()" class="b" onLoad = 'c' ONERROR=d>e</p>`, '<p class="b">e</p>'],
    ['handlers after "/", a quote or ">"', '<img/onerror=a><img alt="x"onerror=a><p title="1 > 0" onclick="a">b</p>', '<img><img alt="x"><p title="1 > 0">b</p>'],
    ['noscript tags, not what they hold', '<noscript><img src="/a.png"></noscript>', '<img src="/a.png">'],
  ])('removes %s', async (_what, html, out) => {
    expect(await rewrite(html)).toBe(out);
  });

  it.each([
    ['text that only looks like markup', '<p title="turn one = on">1 < 2, on = off</p><input value="a onx=1">'],
    ['names that only start the same way', '<script-x a="b">c</script-x><a-link href="/x">d</a-link>'],
    ['links', '<a href="/x" target="_blank">y</a>'],
  ])('keeps %s', async (_what, html) => {
    expect(await rewrite(html)).toBe(html);
  });
});

describe('proxy-html — both modes', () => {
  const metas = [
    '<meta http-equiv="refresh" content="0;url=/x">', '<META CONTENT="1" HTTP-EQUIV=Refresh>', '<meta content=">" http-equiv=" refresh ">',
    `<meta http-equiv='Content-Security-Policy' content="default-src 'none'">`, '<meta http-equiv="Content-Security-Policy-Report-Only" content="x">',
    '<meta http-equiv="X-Frame-Options" content="DENY">', '<meta name="color-scheme" content="dark">', '<meta http-equiv="&#114;efresh" content="0">',
  ];
  const kept = '<meta charset="utf-8"><meta name="description" content="refresh your home"><meta http-equiv="X-UA-Compatible" content="IE=edge">';

  it.each([false, true])('removes the metas that would break the frame, and no other (interactive=%s)', async (interactive) => {
    expect(await rewrite(kept + metas.join('') + '<p>a</p>', interactive)).toBe(`${kept}<p>a</p>`);
  });

  it.each([false, true])('loads lazy media at once and removes its placeholder (interactive=%s)', async (interactive) => {
    expect(await rewrite('<img class="lazy" src="data:image/gif;base64,R0" data-src="/a.jpg" alt="b">', interactive)).toBe('<img class="lazy" src="/a.jpg" alt="b">');
    expect(await rewrite(`<img data-lazy-srcset='/a.jpg 1x'><iframe data-src="/m"></iframe><div data-src="/n"></div>`, interactive)).toBe(
      '<img srcset="/a.jpg 1x"><iframe src="/m"></iframe><div data-src="/n"></div>',
    );
  });

  it('leaves lazy media alone when the page came out of a browser', async () => {
    const html = '<img src="data:image/gif;base64,R0" data-src="/a.jpg">';
    expect(await rewrite(html, false, false)).toBe(html);
  });

  it('is stable: a second pass changes nothing', async () => {
    const html = `${metas.join('')}<script>a</script><p onclick="a">b</p><img data-src="/a.jpg"><noscript>c</noscript><title>a <b</title>`;
    const once = await rewrite(html);
    expect(await rewrite(once)).toBe(once);
  });
});

describe('proxy-html — interactive mode', () => {
  it('sends every link through the proxy, inside the frame', async () => {
    expect(await rewrite('<a href="/x">a</a>', true)).toBe(`<a target="_self" href="${proxied('https://example.com/x')}">a</a>`);
    expect(await rewrite(`<a class="b" href='it?q=1' target='_blank'>a</a>`, true)).toBe(`<a class="b" href='${proxied('https://example.com/dir/it?q=1')}' target="_self">a</a>`);
    expect(await rewrite(`<a href='/o"k'>a</a>`, true)).toBe(`<a target="_self" href='/o"k'>a</a>`);
    expect(await rewrite('<a title="1 > 0" href="/x">a</a>', true)).toContain(`href="${proxied('https://example.com/x')}"`);
  });

  it.each(['#top', 'mailto:a@b.example', 'tel:1', 'javascript:void(0)', 'JaVa\tScript:x', ' vbscript:x', 'data:text/plain,x', '/api/v1/proxy/web?url=x', 'http://[bad'])(
    'leaves the address %s as it is',
    async (href) => {
      expect(await rewrite(`<a href="${href}">a</a>`, true)).toBe(`<a target="_self" href="${href}">a</a>`);
    },
  );

  it("does not touch the page's own scripts, comments, or other elements", async () => {
    const html =
      `<script>for(i=0;i<a.length;i++){s='<a href="/x">y</a>'}</script><!-- <a href="/x"> --><p onclick="go()">b</p>` +
      '<link href="/s.css"><area href="/x"><noscript><img data-src="/y"></noscript>';
    expect(await rewrite(html, true)).toBe(html);
  });

  it('stops resolving addresses at a limit and leaves the other links as they are', async () => {
    const link = '<a href="/x">a</a>';
    const out = await rewrite(link.repeat(Math.ceil(MAX_LINK_CHARS / 64)), true);
    expect(out.startsWith(`<a target="_self" href="${proxied('https://example.com/x')}">a</a>`)).toBe(true);
    expect(out.endsWith(link)).toBe(true);
  });
});

describe('proxy-html — head injection', () => {
  const inject = async (html: string) => injectIntoHead(await rewriteProxiedHtml(html, { baseUrl: base, interactive: true, promoteLazy: false }), '[$&]');

  it.each([
    ['<html><head><title>t</title></head>', '<html><head>\n[$&]<title>t</title></head>'],
    ['<HTML><HEAD></HEAD>', '<HTML><HEAD>\n[$&]</HEAD>'],
    ['<html><head lang="a > b"><title>t</title>', '<html><head lang="a > b">[$&]<title>t</title>'],
    ['<html lang="en"><body>x</body></html>', '<html lang="en"><head>[$&]</head><body>x</body></html>'],
    ['<p>x</p>', '[$&]<p>x</p>'],
    ['<!-- <head> --><html><script>s="<head>"</script><head></head>', '<!-- <head> --><html><script>s="<head>"</script><head>\n[$&]</head>'],
  ])('%s', async (html, out) => {
    expect(await inject(html)).toBe(out);
  });
});

describe('proxy-html — judged by an HTML parser', () => {
  // A small seeded sample; what a browser would build from the result holds nothing that runs.
  const pieces = ['<script', '</script', '<script>', '</script>', '<scr', 'ipt>', '>', '<', '"', "'", '=', ' ', '/', '<!--', '-->', '--!>', '<!-->', '<style>', '</style>', '<textarea>', '</textarea>', '<noscript>', '</noscript>', '<svg>', '</svg>', '<math>', '<![CDATA[', ']]>', '<iframe srcdoc="', ' onload=x', "onclick='x'", '/onerror=x', '<img ', '<a href="', '<div ', '<p>', '<meta http-equiv=refresh', '<select>', '<template>', '<xmp>', '<noembed>', '\0', '\n', '\f', 'x', '</', '<!', '<table>', '<body '];

  it('finds no script, handler or refresh in what static mode returns', async () => {
    let seed = 1;
    const next = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (let i = 0; i < 1500; i++) {
      const html = Array.from({ length: 1 + Math.floor(next() * 12) }, () => pieces[Math.floor(next() * pieces.length)]).join('');
      const out = await rewrite(html);
      for (const scriptingEnabled of [true, false]) {
        const $ = cheerio.load(out, { scriptingEnabled } as cheerio.CheerioOptions);
        const active = $('*')
          .toArray()
          .filter((el) => el.name === 'script' || (el.name === 'meta' && /^\s*refresh/i.test(el.attribs['http-equiv'] ?? '')) || Object.entries(el.attribs).some(([k, v]) => /^on[a-z]/.test(k) && v));
        expect({ html, out, active: active.map((el) => el.name) }).toEqual({ html, out, active: [] });
      }
    }
  });
});

describe('page proxy — linear time, bounded input, through the real handler', () => {
  const controller = new ProxyController();
  const fetched = safeFetch as unknown as jest.Mock;

  async function open(html: string, interactive: boolean) {
    fetched.mockResolvedValue({ status: 200, contentType: 'text/html; charset=utf-8', body: Buffer.from(html, 'utf8'), finalUrl: base });
    const res = {
      statusCode: 200,
      body: '',
      setHeader() {},
      removeHeader() {},
      status(code: number) { this.statusCode = code; return this; },
      send(body: string) { this.body = body; return this; },
    };
    await controller.proxyWeb(base, interactive ? 'true' : undefined, undefined, res as any);
    return res;
  }

  it.each(HTML_SHAPES.flatMap(([name, make]) => [[name, 'static', make] as const, [name, 'interactive', make] as const]))('1 MB of %s (%s)', async (_name, mode, make) => {
    await expectLinear(make, async (text) => {
      expect((await open(text, mode === 'interactive')).statusCode).toBe(200);
    });
  });

  it('keeps the timers of the event loop running during a large page', async () => {
    const html = `<html><head></head><body>${repeatTo('<p class="a"><a href="/x">b</a></p>', 6 * MB)}</body></html>`;
    const { ticks } = await time(() => open(html, true));
    expect(ticks).toBeGreaterThan(5);
  });

  it('shows the error page for a page over the size limit, and a page at the limit still opens', async () => {
    const page = '<html><head></head><body>x</body></html>';
    const open12 = await open(page + ' '.repeat(MAX_PAGE_BYTES - page.length), false);
    expect([open12.statusCode, open12.body.includes('<body>x</body>')]).toEqual([200, true]);
    const over = await open(page + ' '.repeat(MAX_PAGE_BYTES - page.length + 1), false);
    expect(over.statusCode).toBe(413);
    expect(over.body).toContain('Website Connection Failed');
  });
});
