import { loadPage, type PageNode } from './page-dom';
import { pageText, plain } from './page-text';
import { expectLinear, HTML_SHAPES } from '../../test/linear-time';

const CHROME = new Set(['nav', 'script', 'template']);
const tidy = (text: string) => text.replace(/\s+/g, ' ').trim();
/** The parts of one element with a space between them, asked of that element alone. */
const partsOf = (node: PageNode): string => {
  if ('data' in node) return node.type === 'text' ? node.data : '';
  return node.children.filter((child) => !('name' in child && CHROME.has(child.name))).map(partsOf).join(' ');
};
/** An amount, with at most one white space after its sign. */
const AMOUNT = /\$\s?\d/;

describe('pageText', () => {
  it('says of every element what the element says when it is asked alone', () => {
    const pieces = [
      ...'div p span b table tr td ul li nav svg template textarea a h2'.split(' ').flatMap((name) => [`<${name}>`, `</${name}>`]),
      'a', 'word ', ' ', '  ', '\n\t', '&nbsp;', '$', '$ ', '5', '&#0;', '<!-- c -->', '<br>', '<script> s </script>',
    ];
    let seed = 11;
    const next = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (let i = 0; i < 1500; i++) {
      const html = Array.from({ length: 1 + Math.floor(next() * 25) }, () => pieces[Math.floor(next() * pieces.length)]).join('');
      const $ = loadPage(html);
      const all = pageText($.root()[0]);
      const read = all.elements.map((el) => plain(all.of(el)));
      expect({ html, read }).toEqual({ html, read: all.elements.map((el) => tidy($(el).text())) });

      const apart = pageText($.root()[0], { apart: true, skip: CHROME });
      const alone = apart.elements.map(partsOf);
      expect({ html, read: apart.elements.map((el) => plain(apart.of(el))) }).toEqual({ html, read: alone.map(tidy) });
      expect({ html, amounts: apart.elements.map((el) => AMOUNT.test(apart.of(el))) }).toEqual({ html, amounts: alone.map((text) => AMOUNT.test(text)) });
      for (const el of apart.elements) {
        const extra = apart.sizeOf(el) - plain(apart.of(el)).length;
        expect(extra).toBeGreaterThanOrEqual(0);
        expect(extra).toBeLessThanOrEqual(2); // a white space at each end
      }
    }
  });

  it('gives the elements in the order of the page, without what is left out', () => {
    const $ = loadPage('<div><p>a<b>b</b></p><nav><i>c</i></nav></div><u>d</u>');
    const names = (skip?: ReadonlySet<string>) => pageText($.root()[0], { skip }).elements.map((el) => el.name);
    expect(names()).toEqual(['html', 'head', 'body', 'div', 'p', 'b', 'nav', 'i', 'u']);
    expect(names(CHROME)).toEqual(['html', 'head', 'body', 'div', 'p', 'b', 'u']);
  });

  it.each([...HTML_SHAPES.filter(([name]) => ['"<b><i>"', '" "', '"&"'].includes(name)), ['short words', (size: number) => 'a '.repeat(size / 2)] as const])(
    'takes time in proportion to the page: %s',
    (_name, make) =>
      expectLinear(make, (html) => {
        const page = pageText(loadPage(html).root()[0], { apart: true });
        for (const el of page.elements) page.of(el);
      }),
  );
});
