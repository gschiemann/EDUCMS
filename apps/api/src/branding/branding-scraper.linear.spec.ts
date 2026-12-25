/**
 * The website reader works on text a website chose. Titles and names are
 * collapsed and cut before any pattern runs on them, the page is parsed in turns,
 * and every shape below costs in proportion to its size.
 */
jest.mock('./safe-fetch', () => ({ ...jest.requireActual('./safe-fetch'), safeFetch: jest.fn() }));

import { BrandingScraperService, hasAtMostNodes, nearest, pageText, PAGE_TEXT_MAX, pickBrandSegment, textUpTo } from './branding-scraper.service';
import { safeFetch } from './safe-fetch';
import { extractSiteMeta } from '../proxy/site-check';
import { loadPage } from '../common/page-dom';
import { expectLinear, repeatTo } from '../../test/linear-time';

const site = 'https://www.example.com/';
const scrape = (html: string, css = '') => {
  jest.mocked(safeFetch).mockImplementation(async (url) => {
    if (url === site) return { status: 200, contentType: 'text/html', body: Buffer.from(html), finalUrl: site } as never;
    if (url.endsWith('.css')) return { status: 200, contentType: 'text/css', body: Buffer.from(css), finalUrl: url } as never;
    throw new Error('not found');
  });
  return new BrandingScraperService().scrape(site, 20_000);
};
const page = (body: string, head = '') => `<html><head>${head}</head><body>${body}</body></html>`;

describe('website reader — bounded page text', () => {
  it('collapses white space in names and titles, and cuts them', async () => {
    expect(pageText('  Lincoln \n High\t School ')).toBe('Lincoln High School');
    expect(pageText(undefined)).toBe('');
    expect(pageText(`${'a'.repeat(PAGE_TEXT_MAX - 1)} b`)).toBe('a'.repeat(PAGE_TEXT_MAX - 1));

    const { displayName, rawSnapshot } = await scrape(page('', '<title>  Lincoln \n  High School  |  Home </title>'));
    expect(displayName).toBe('Lincoln High School');
    expect(rawSnapshot.title).toBe('Lincoln High School | Home');
    expect((await scrape(page('', `<title>${'long '.repeat(500)}</title>`))).displayName!.length).toBeLessThanOrEqual(PAGE_TEXT_MAX);
  });

  it('still finds the mark, the motto, the headings and the colors', async () => {
    const kit = await scrape(
      page(
        `<header><div><a href="/x"><svg viewBox="0 0 300 80"><path d="M0 0"/></svg></a></div><p> Fresh   every day,
           by hand </p></header>
         <div class="site-brand"><span><svg viewBox="0 0 90 90"><rect/></svg></span></div>
         <footer><svg viewBox="0 0 90 90"><circle/></svg></footer>
         <h1>Pizza <b>by the</b> slice</h1><h2>Order  now
           today</h2>`,
        '<title>Acme Pizza</title><link rel="stylesheet" href="/a.css">',
      ),
      '.btn-primary{background:#c81e1e} body{font-family:"Poppins",sans-serif}',
    );
    expect(kit.logos.map((l) => l.svgInline).join()).toMatch(/<path.*<rect/s);
    expect(kit.logos.map((l) => l.svgInline).join()).not.toContain('<circle');
    expect(kit.tagline).toBe('Fresh every day, by hand');
    expect(kit.keyMessages).toEqual(['Pizza by the slice', 'Order now today']);
    expect(kit.colors[0].hex).toBe('#c81e1e');
    expect(kit.fonts.body?.family ?? kit.fonts.heading?.family).toBe('Poppins');
  });

  it('reads the text and the size of a node only as far as asked', () => {
    const $ = loadPage('<div><p>ab<b>cd</b></p>ef<!-- x --><i></i></div>gh');
    const div = $('div')[0];
    expect(textUpTo(div, 100)).toBe('abcdef');
    expect(textUpTo(div, 3)).toBe('abcd');
    // p, ab, b, cd, ef, the comment, i
    expect([5, 6, 7, 8].map((max) => hasAtMostNodes(div, max))).toEqual([false, false, true, true]);
    expect(nearest($('b')[0], (el) => el.name === 'div')).toBe(div);
    expect(nearest($('b')[0], (el) => el.name === 'span')).toBeNull();
  });
});

describe('website reader — linear time through scrape()', () => {
  const shapes: Array<[string, (size: number) => string]> = [
    ['a title of white space', (n) => page('', `<title>a${repeatTo(' ', n)}b</title>`)],
    ['a title of separators', (n) => page('', `<title>${repeatTo('| ', n)}x</title>`)],
    ['a title of dashes', (n) => page('', `<title>${repeatTo('-', n)}x</title>`)],
    ['a title that repeats "Home"', (n) => page('', `<title>${repeatTo('a | Home', n)}\n</title>`)],
    ['an og:title of white space', (n) => page('', `<meta property="og:title" content="a${repeatTo(' ', n)}b">`)],
    ['a site name of white space', (n) => page('', `<meta property="og:site_name" content="a${repeatTo('\t', n)}b"><title>x</title>`)],
    ['a page of white space', (n) => page(`Home of A${repeatTo(' ', n)}b`)],
    ['a page that repeats "Home of the"', (n) => page(repeatTo('Home of the A ', n))],
    ['a long paragraph in an unclosed tag', (n) => page(`<b><p>${repeatTo('x<br>', n)}</b>`)],
    ['nested headings', (n) => page(repeatTo('<h1><div>ab ', n))],
    ['paragraphs inside deep boxes', (n) => page('<div>'.repeat(900) + repeatTo('<p>x</p>', n))],
    ['marks inside deep boxes', (n) => page('<div>'.repeat(900) + repeatTo('<svg class=x></svg>', n))],
    ['a source set of commas', (n) => page(repeatTo(`<img srcset="a${','.repeat(19000)} x">`, n))],
  ];
  it.each(shapes)('%s', async (_what, make) => {
    await expectLinear(make, (html) => scrape(html));
  });

  const sheets: Array<[string, (size: number) => string]> = [
    ['a selector of white space', (n) => `a${repeatTo(' ', n)}b{color:red}`],
    ['one long selector list', (n) => `${repeatTo('a,', n)}b{color:red;font:1px x}`],
    ['a font of numbers', (n) => `a{font:${repeatTo('1 ', n)}\n}`],
    ['nested color functions', (n) => `a{color:${repeatTo('rgb(', n)}${repeatTo(')', n / 4)}}`],
    ['nested rules', (n) => 'a{'.repeat(15) + repeatTo('b{color:red}', n)],
  ];
  it.each(sheets)('a stylesheet with %s', async (_what, make) => {
    const html = page('', '<link rel=stylesheet href=/a.css>');
    await expectLinear((size) => make(size / 2), (css) => scrape(html, css)); // files are at most 512 KB
  });
});

describe('website reader — a drawing under another name', () => {
  it('is read as the text it is, not rendered', async () => {
    // Nothing of it would show: the one shape is only defined.
    const drawing = '<svg xmlns="http://www.w3.org/2000/svg" width="90" height="40"><defs><path fill="#c81e1e" d="M0 0h90v40z"/></defs></svg>';
    jest.mocked(safeFetch).mockImplementation(async (url) => {
      if (url === site) return { status: 200, contentType: 'text/html', body: Buffer.from(page('<header><img class="logo" src="/logo.png" alt="Acme logo"></header>')), finalUrl: site } as never;
      if (url.endsWith('/logo.png')) return { status: 200, contentType: 'image/png', body: Buffer.from(drawing), finalUrl: url } as never;
      throw new Error('not found');
    });
    const { logos } = await new BrandingScraperService().scrape(site, 20_000);
    expect(logos.map((logo) => [logo.url, logo.brandColors])).toEqual([[`${site}logo.png`, ['#c81e1e']]]);
  });
});

describe('site check and name helpers — linear time', () => {
  it.each([
    ['white space', (n: number) => `a${repeatTo(' ', n)}b`],
    ['separators', (n: number) => `${repeatTo(' | ', n)}x`],
    ['dots', (n: number) => `${repeatTo('.', n)}x`],
  ])('pickBrandSegment on %s', async (_what, make) => {
    await expectLinear(make, (name) => pickBrandSegment(name));
  });

  it.each([
    ['a title of white space', (n: number) => `<title>a${repeatTo(' ', n)}b</title>`],
    ['icon sizes of digits', (n: number) => `<link rel=icon href=/a.png sizes="${repeatTo('1', n)}">`],
    ['tables', (n: number) => repeatTo('<table>x', n)],
  ])('extractSiteMeta on %s', async (_what, make) => {
    await expectLinear(make, (html) => extractSiteMeta(html, site));
  });
});
