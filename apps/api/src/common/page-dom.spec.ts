import * as cheerio from 'cheerio';
import { loadPage, loadPageInTurns, MAX_NODES, MAX_OPEN_ELEMENTS, staysWithin } from './page-dom';
import { expectLinear, MB, repeatTo, time } from '../../test/linear-time';

const count = ($: cheerio.CheerioAPI) => {
  let nodes = 0;
  let deepest = 0;
  const visit = (list: ReturnType<ReturnType<cheerio.CheerioAPI>['toArray']>, depth: number) => {
    for (const node of list) {
      nodes++;
      deepest = Math.max(deepest, depth);
      if ('children' in node) visit(node.children as typeof list, depth + 1);
    }
  };
  visit($.root().contents().toArray() as never, 1);
  return { nodes, deepest };
};

describe('page-dom', () => {
  it.each([
    ['an ordinary page', '<!doctype html><html lang=en><head><title>A &amp; B</title><style>a>b{}</style></head><body><!-- c --><p class=x>1<p>2<br>3</body></html>'],
    ['text and elements beside an open table', '<p>a<table>b<i>c</i>d<tr><td>1<td>2</tr>e<b>f</table>g'],
    ['inline tags that overlap blocks', '<b><p>1<i>2</b>3</i>4</p><a>5<div>6<a>7</div></a>8'],
    ['a long paragraph in an unclosed tag', `<b><p>${'x<br>'.repeat(200)}</b>y`],
    ['templates, svg and math', '<template><tr><td>1</template><svg><g><title>2</title></g><p>3<math><mi>4</mi></math>'],
    ['frames, forms, selects', '<form><select><option>1<option>2</select><form><input></form>3'],
    ['nothing', ''],
  ])('reads %s exactly as cheerio does, at once or in turns', async (_what, html) => {
    const expected = cheerio.load(html).html();
    expect(loadPage(html).html()).toBe(expected);
    expect((await loadPageInTurns(html)).html()).toBe(expected);
  });

  it('reads a page that nests too deep, or never ends, up to that point', async () => {
    for (const [html, piece] of [
      ['<title>t</title>' + '<div>x'.repeat(MAX_OPEN_ELEMENTS * 3), 'deep'],
      ['<title>t</title>' + '<br>x'.repeat(MAX_NODES), 'wide'],
    ]) {
      for (const $ of [loadPage(html), await loadPageInTurns(html)]) {
        const { nodes, deepest } = count($);
        expect($('title').text()).toBe('t');
        expect($('body').text()).toContain('xx');
        expect(nodes).toBeLessThanOrEqual(MAX_NODES);
        expect(deepest).toBeLessThanOrEqual(MAX_OPEN_ELEMENTS + 2);
        if (piece === 'deep') expect(deepest).toBeGreaterThan(MAX_OPEN_ELEMENTS / 2);
        else expect(nodes).toBeGreaterThan(MAX_NODES / 2);
      }
    }
  });

  const shapes: Array<[string, (size: number) => string]> = [
    ...['<table>x', '<table><b>', '<b><p>', '<b>', '<div>', '<h1><div>', '<li>', 'x<br>', '<svg><g>', '<b></i>', '<a ', '<', ' '].map(
      (piece): [string, (size: number) => string] => [piece, (size) => repeatTo(piece, size)],
    ),
    ['a long paragraph in an unclosed <b>', (size) => `<b><p>${repeatTo('x<br>', size)}</b>`],
    ['a long run beside an open table', (size) => `<table>${repeatTo('x<br>', size)}`],
    ['tables after a long run', (size) => repeatTo('x<br>', size / 2) + repeatTo('<table>x</table>', size / 2)],
  ];
  it.each(shapes)('takes linear time: %s', async (_what, make) => {
    await expectLinear(make, loadPage);
  });

  it('lets a timer fire while a long page is read', async () => {
    const { gap, ticks } = await time(() => loadPageInTurns(repeatTo('<p>x</p>text ', 4 * MB)));
    expect(ticks).toBeGreaterThan(4);
    expect(gap).toBeLessThan(500);
  });
});

describe('staysWithin', () => {
  const roomy = { nodes: 100, open: 100, attributes: 100, attributesOfOne: 100 };
  // <html>, <head> and <body> count as well.
  it.each([
    ['elements, texts and comments', '<b>x</b><!--y--><i></i>', { nodes: 7 }],
    ['elements in one another', '<b><i><u></u></i></b>', { open: 5 }],
    ['attributes', '<b x="" y=""></b><i z=""></i>', { attributes: 3 }],
    ['the attributes of one element', '<b x="" y=""></b><i z=""></i>', { attributesOfOne: 2 }],
    ['what a second <body> adds to the first', '<body><p></p><body b="" c="">', { attributesOfOne: 2 }],
    ['each text moved out of a table', '<table>x<tr>y<tr>z</table>', { nodes: 10 }],
    ['what <noscript> holds where no script runs', '<body><noscript><b></b><i></i></noscript>', { nodes: 6 }],
  ])('counts %s as the parser makes them', (_what, html, exact) => {
    const [[bound, most]] = Object.entries(exact);
    expect(staysWithin(html, { ...roomy, [bound]: most })).toBe(true);
    expect(staysWithin(html, { ...roomy, [bound]: most - 1 })).toBe(false);
  });
});
