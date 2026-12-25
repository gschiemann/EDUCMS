import * as cheerio from 'cheerio';
import { injectDesignerEditShim, stripInjectedRuntime } from './designer-edit-shim';
import { auditDesignerHtmlTaurus, sanitizeDesignerHtml, stripGuessedStockPhotos } from './designer-prompt';
import { expectLinear, HTML_SHAPES, repeatTo } from '../../test/linear-time';

const board = (body: string) => `<!doctype html><html><head><title>t</title></head><body><div class="stage">${'Lunch menu '.repeat(20)}</div>${body}</body></html>`;
const clean = (body: string) => sanitizeDesignerHtml(board(body)).html;

describe('sanitizeDesignerHtml — one linear pass', () => {
  it.each([
    ['scripts, frames and plugins, with what they hold', '<script>a</script ><iframe src="x">b</iframe><object data="c"><param></object><embed src="d"><p>e</p>', '<p>e</p>'],
    ['base and refresh', '<base href="/x"><META content=">" http-equiv="Refresh"><p>e</p>', '<p>e</p>'],
    ['handlers in any case and place', `<p ONCLICK="a" class="b">c</p><img/onerror=a><p title="1 > 0" onclick='a'>d</p>`, '<p class="b">c</p><img><p title="1 > 0">d</p>'],
    ['script addresses, however they are spelled', `<a href="javascript:a">1</a><a href="&#106;ava&Tab;script&colon;a('b')">2</a><a xlink:href=" VBScript:a">3</a><form action='java\nscript:a'></form>`, `<a href="#">1</a><a href="#">2</a><a xlink:href="#">3</a><form action='#'></form>`],
  ])('removes %s', (_what, body, out) => {
    expect(clean(body)).toBe(board(out));
  });

  it('keeps ordinary content byte for byte', () => {
    const body = '<style>.a>b{color:red}</style><svg viewBox="0 0 1 1"><path d="M0 0"/></svg><a href="/menu?a=1&amp;b=2" title="turn one = on">1 < 2</a><p data-field="price">$4.50</p>';
    expect(clean(body)).toBe(board(body));
  });

  it.each(['<p>a</p><p title="b>c</p>', '<p>a</p><textarea><b title="c', '<p>a</p><title><b title="c>', '<p>a</p><!-- <b title="c'])(
    'gives a document it accepts back complete, so keeping the board accepts it too: %s',
    (body) => {
      const once = clean(body);
      expect(once).toContain('<p>a</p>');
      expect(once.endsWith('</body></html>')).toBe(true);
      expect(sanitizeDesignerHtml(once).html).toBe(once);
    },
  );

  it('leaves nothing that runs, as an HTML parser reads it', () => {
    const pieces = ['<script', '</script', '<script>', '</script>', '<scr', 'ipt>', '>', '<', '"', "'", '=', ' ', '/', '<!--', '-->', '<style>', '</style>', '<textarea>', '</textarea>', '<svg>', '</svg>', '<iframe srcdoc="', ' onload=x', "onclick='x'", '<img ', '<a href="', 'javascript:x', '<base href=x>', '<object', '<div ', '<p>', '<meta http-equiv=refresh', '<template>', '<noembed>', '\0', '\n', 'x', '</', '<!'];
    let seed = 7;
    const next = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (let i = 0; i < 1500; i++) {
      const body = Array.from({ length: 1 + Math.floor(next() * 12) }, () => pieces[Math.floor(next() * pieces.length)]).join('');
      const out = clean(body);
      const active = cheerio
        .load(out)('*')
        .toArray()
        .filter(
          (el) =>
            ['script', 'iframe', 'object', 'embed', 'base'].includes(el.name) ||
            (el.name === 'meta' && /^\s*refresh/i.test(el.attribs['http-equiv'] ?? '')) ||
            Object.entries(el.attribs).some(([k, v]) => (/^on[a-z]/.test(k) && v) || (k === 'href' && /^\s*javascript:/i.test(v))),
        );
      expect({ body, out, active: active.map((el) => el.name) }).toEqual({ body, out, active: [] });
      expect(sanitizeDesignerHtml(out).html).toBe(out);
    }
  });
});

describe('designer HTML — linear time, bounded input', () => {
  // A document that is refused (too short, cut off) was still read.
  const tolerant = (run: () => unknown) => {
    try {
      run();
    } catch (error) {
      expect((error as Error).message).toMatch(/Designer HTML is/);
    }
  };

  it.each(HTML_SHAPES)('1 MB of %s', async (_name, make) => {
    await expectLinear(make, (text) => tolerant(() => sanitizeDesignerHtml(board(text))));
  });

  it.each([
    ['background images', (size: number) => repeatTo('background:url(', size)],
    ['background images with spaces', (size: number) => repeatTo('background    ', size)],
    ['stock photo addresses', (size: number) => repeatTo('<img src="https://images.unsplash.com/x">', size)],
  ])('1 MB of %s', async (_name, make) => {
    await expectLinear(make, (text) => stripGuessedStockPhotos(text));
  });

  it.each([
    ['open rules', '.a{'], ['rules', '.a{gap:1px}'], ['selectors', '.a,'], ['comments', '/*'], ['closed comments', '/**/'], ['declarations', '.a{display:flex;gap:1px;'],
  ])('1 MB of %s in a stylesheet', async (_name, piece) => {
    await expectLinear((size) => `<style>${repeatTo(piece, size)}</style>`, (text) => auditDesignerHtmlTaurus(text));
  });

  it.each(['<script>/*VOS-FIT-ENGINE*/', '<script>/*EDUCMS-SHIM-V7*/', '<script>/*EDUCMS-SHIM-V6*/', '<script>/*VOS-CANVAS*/', '<script'])(
    '1 MB of %s, our own scripts left open',
    async (piece) => {
      await expectLinear((size) => repeatTo(piece, size), (text) => [stripInjectedRuntime(text), injectDesignerEditShim(text)]);
    },
  );
});
