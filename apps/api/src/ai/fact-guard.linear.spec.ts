/**
 * A board is read once by the price guard and the menu binder: whatever its
 * shape, the work follows its size. 1 MB is well above the largest board either
 * is given (400,000 characters).
 */
import { collectGroundedFacts, enforceGroundedFactsInHtml, findUngroundedClaims, parseMenuRowFacts, stripUngroundedMoney } from './fact-guard';
import { bindMenuRows, readMenuBindings, setTagAttrs, validateBoundBoard, type BindingPlan } from './menu-binding';
import { expectLinear, repeatTo } from '../../test/linear-time';

const plan: BindingPlan = {
  providerId: 'square',
  providerName: 'Square',
  connectionId: 'c1',
  itemPhotos: true,
  items: Array.from({ length: 40 }, (_, i) => ({
    n: i + 1, externalId: `X${i + 1}`, name: `Dish ${i + 1}`, priceCents: 100, priceText: '$1.00', section: 'Mains', imageUrl: `https://cdn.example/${i + 1}.png`,
  })),
};
const facts = collectGroundedFacts(['menu board'], {
  menuContent: plan.items.map((it) => `Mains — ${it.name} — $${it.n}.50`).join('\n'),
});
const NO_FACTS = collectGroundedFacts([]);
const board = (body: string) => `<html><body><div class="stage">${body}</div></body></html>`;
const nest = (open: string, close: string, middle: string, size: number) => {
  const times = Math.floor(size / (open.length + close.length));
  return open.repeat(times) + middle + close.repeat(times);
};
const rows = (size: number) => {
  let out = '';
  for (let i = 0; out.length < size; i++) {
    const n = (i % 9999) + 1;
    out += `<div><b data-field="item.${n}.name">Dish ${n}</b><b data-field="item.${n}.price">$${n}.10</b></div>`;
  }
  return out;
};

const SHAPES: Array<[string, (size: number) => string]> = [
  ['rows', rows],
  ['price fields that never close', (n) => repeatTo('<b data-field="item.1.price">$1', n)],
  ['price fields inside one another', (n) => nest('<b data-field="item.1.price">', '</b>', '$1', n)],
  ['name fields inside one another', (n) => nest('<b data-field="item.1.name">', '</b>', '$1', n)],
  ['boxes around tags that never close', (n) => nest('<div><b>', '</div>', `$5 ${'x '.repeat(100)}`, n)],
  ['fields around tags that never close', (n) => nest('<div data-field="item.1.name"><b>', '</div>', '$5', n)],
  ['marked rows inside one another', (n) => nest('<div data-menu-row=1>', '</div>', '<b data-field="item.1.name">x</b><b data-field="headline">$5</b>', n)],
  ['bound rows inside one another', (n) => nest('<div data-pos-item=X>', '</div>', '<b data-field="item.1.name">x</b><b data-field="item.2.name">$5</b>', n)],
  ['end tags of nothing', (n) => `${repeatTo('<b>', n / 2)}${repeatTo('</i>', n / 2)}$5`],
  ['styles that never end', (n) => `$5${repeatTo('<style>', n)}`],
  ['comments that never end', (n) => `$5${repeatTo('<!--', n)}`],
  ['a "<" in every text', (n) => nest('<b>', 'x < </b>', '$5', n)],
  ['photo slots in deep boxes', (n) => `$5${'<div>'.repeat(2000)}${repeatTo('<img data-imgslot="item.1.photo" src=x>', n)}${'</div>'.repeat(2000)}`],
  ['a tag of white space', (n) => `<b>$5</b><div data-menu-row=1${repeatTo(' ', n)}>x</div>`],
  ['a style of addresses that never close', (n) => `$5<div data-menu-row=1><b data-field="item.1.name">x</b><i style="background:${repeatTo("url('", n)}">x</i></div>`],
  ['a name of white space', (n) => `$5<b data-field="item.1.name"><i data-field=x></i>a${repeatTo(' ', n)}b</b>`],
  ['digits', (n) => `<b>${repeatTo('1', n)}</b>`],
];

describe('price guard and menu binder — linear time', () => {
  it.each(SHAPES)('the price guard: %s', async (_what, make) => {
    await expectLinear((size) => board(make(size)), (html) => enforceGroundedFactsInHtml(html, facts));
  });

  it.each(SHAPES)('the binder: %s', async (_what, make) => {
    await expectLinear((size) => board(make(size)), (html) => bindMenuRows(html, plan));
  });

  it.each(SHAPES)('reading and checking bindings: %s', async (_what, make) => {
    await expectLinear((size) => board(make(size)), (html) => {
      readMenuBindings(html);
      validateBoundBoard(html, plan);
    });
  });

  it.each([
    ['separators', (n: number) => `$5${repeatTo('-', n)}x`],
    ['white space', (n: number) => `$5${repeatTo(' ', n)}x`],
    ['digits', (n: number) => repeatTo('1', n)],
    ['digits and commas', (n: number) => repeatTo('1,', n)],
  ])('copy and content of %s', async (_what, make) => {
    await expectLinear(make, (text) => {
      findUngroundedClaims(text, NO_FACTS);
      stripUngroundedMoney(text, NO_FACTS);
      collectGroundedFacts([text], { menuContent: text });
    });
  });
});

describe('price guard and menu binder — shapes ordinary boards do not have', () => {
  it('a price field inside another one becomes one empty slot', () => {
    const res = enforceGroundedFactsInHtml(
      board('<p>Menu</p><b data-field="combo.price">Now <i data-field="item.1.price">$5</i> only</b>'), NO_FACTS, { sampleSlots: true },
    );
    expect(res.html).toBe(board('<p>Menu</p><b data-field="combo.price" data-vos-sample-price="1">$ —</b>'));
    expect(res.slottedPrices).toBe(1);
  });

  it('a price key on the whole board does not make it one price', () => {
    const long = `<p>${'words '.repeat(120)}</p>`;
    const res = enforceGroundedFactsInHtml(
      `<body data-field="special.price"><div>${long}<ul><li><b>Taco</b><i>$3</i></li></ul></div></body>`, NO_FACTS, { sampleSlots: true },
    );
    expect(res.html).toContain(long);
    expect(res.html).not.toContain('$3');
  });

  it('reads the price after a "<" that is text, and in a tag that never closes', () => {
    expect(enforceGroundedFactsInHtml(board('<ul><li>x</li><li>Kids < 12 eat <p>for $4</li></ul>'), NO_FACTS).html).not.toContain('$4');
  });

  it('keeps nested fields and the white space around the words it replaces', () => {
    const html = board('<div data-menu-row="1"><b data-field="item.1.name"> Old name\n<i data-field="item.1.desc">hot</i> and more </b><b data-field="item.1.price">$9</b></div>');
    const out = bindMenuRows(html, { ...plan, itemPhotos: false, items: plan.items.slice(0, 1) }).html;
    expect(out).toContain('<b data-field="item.1.name"> Dish 1\n<i data-field="item.1.desc">hot</i></b><b data-field="item.1.price">$1.00</b>');
  });

  it('rewrites a tag without touching the white space of its other attributes', () => {
    expect(setTagAttrs('<div  class="a"\n  data-seed="x"   data-menu-row=3 id=b   >', { 'data-seed': null, 'data-menu-row': '4' })).toBe(
      '<div  class="a" id=b    data-menu-row="4">',
    );
    expect(setTagAttrs('<img src="a"   />', { src: 'b' })).toBe('<img src="b"   />');
  });

  it('content rows keep their names whatever the spacing', () => {
    const [row] = parseMenuRowFacts('Mains  —   Al  Pastor —  $ 4.25  — with pineapple');
    expect({ ...row, amounts: [...row.amounts] }).toEqual({ n: null, nameKey: 'al pastor', amounts: ['4.25'] });
  });
});
