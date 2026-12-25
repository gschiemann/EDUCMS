import {
  MAX_TAG_ATTRS,
  MAX_TAG_CHARS,
  removeAttr,
  replaceAttr,
  rewriteHtml,
  rewriteHtmlInTurns,
  setAttrValue,
  type HtmlTag,
  type TagVisitor,
} from './html-tag-walker';
import { expectLinear, HTML_SHAPES, MB, repeatTo, time } from '../../test/linear-time';

/** The tags the visitor is shown, written back in a plain form. */
function tagsOf(html: string): string[] {
  const seen: string[] = [];
  rewriteHtml(html, (tag, inert) => {
    const attrs = tag.attrs.map((a) => (a.value === null ? a.name : `${a.name}=${a.value}`));
    seen.push(`${inert ? '~' : ''}${tag.closing ? '/' : ''}${[tag.name, ...attrs].join(' ')}`);
  });
  return seen;
}

const rewrite = (html: string, visit: TagVisitor): string => rewriteHtml(html, visit).html;
const dropping =
  (...names: string[]): TagVisitor =>
  (tag) =>
    names.includes(tag.name) ? 'drop' : undefined;

describe('html-tag-walker — reads tags the way a browser does', () => {
  it.each<[string, string, string[]]>([
    ['quoted, unquoted and bare values', `<a href="x y" b='z' c=d e>`, ['a href=x y b=z c=d e']],
    ['">" inside quotes does not end the tag', `<a title="1 > 0" href='>'>t</a>`, ['a title=1 > 0 href=>', '/a']],
    ['names in any case', `<IMG SRC=x>`, ['img src=x']],
    ['white space around "="', `<a href = "x"\n b\t=\f'y'>`, ['a href=x b=y']],
    ['"/" between attributes', `<img/src=x/alt=y>`, ['img src=x/alt=y']],
    ['attributes with nothing between them', `<a b="1"c='2'd>`, ['a b=1 c=2 d']],
    ['"<" that is only text', `a < b, 1<2, <3, <>, </ >`, []],
    ['comments of every form', `<!-- <a> --><b><!--><i><!---><u><!-- x --!><p>`, ['~a', 'b', 'i', 'u', 'p']],
    ['a comment that never ends', `<b><!-- <a>`, ['b', '~a']],
    ['the text of raw text elements', `<style><a></style><textarea><b></textarea><title><i></title><p>`, ['style', '~a', '/style', 'textarea', '~b', '/textarea', 'title', '~i', '/title', 'p']],
    ['a script up to its end tag', `<script>if(a<b){x="<i>"}</script foo><p>`, ['script', '/script foo', 'p']],
    ['tags inside a value', `<a title="<b c=d>">`, ['~b c=d', 'a title=<b c=d>']],
  ])('%s', (_what, html, tags) => {
    expect(tagsOf(html)).toEqual(tags);
  });

  it('returns the very same text when nothing is changed', () => {
    const html = `<!doctype html><p class=a>x < y</p><script>a<b</script><!-- <b> --><a title="<i>">\u0000\u{1F600}`;
    expect(rewriteHtml(html, () => undefined).html).toBe(html);
  });

  it('drops an unfinished tag at the end, as browsers do', () => {
    expect(rewrite('<p>done</p><a href="/x', () => undefined)).toBe('<p>done</p>');
    expect(rewrite('<p>done</p><div class="a" ', () => undefined)).toBe('<p>done</p>');
    expect(rewrite('<p>done</p><', () => undefined)).toBe('<p>done</p><');
  });

  it('writes an unfinished tag inside text as text', () => {
    expect(rewrite('<title>a <b c</title><p>x</p>', () => undefined)).toBe('<title>a &lt;b c</title><p>x</p>');
    expect(rewrite('<style>a <b c</style><p>x</p>', () => undefined)).toBe('<style>a < b c</style><p>x</p>');
  });

  it('drops a tag that is past the limits', () => {
    expect(rewrite(`<i>a</i><b${repeatTo(' c', 2 * MAX_TAG_ATTRS + 2)}>d`, () => undefined)).toBe('<i>a</i>d');
    expect(rewrite(`<i>a</i><b c="${repeatTo('x', MAX_TAG_CHARS)}">d`, () => undefined)).toBe('<i>a</i>');
  });
});

describe('html-tag-walker — edits', () => {
  it('removes an attribute and keeps its neighbours apart', () => {
    const noB: TagVisitor = (tag) => tag.attrs.filter((a) => a.name === 'b').forEach(removeAttr);
    expect(rewrite('<a b=1 c=2>', noB)).toBe('<a c=2>');
    expect(rewrite('<a c="1"b="2"d="3">', noB)).toBe('<a c="1" d="3">');
    expect(rewrite('<a c=1 b="2"/>', noB)).toBe('<a c=1 />');
    expect(rewrite('<a/b=1>', noB)).toBe('<a>');
  });

  it('replaces attributes, values and the text after the name', () => {
    expect(
      rewrite(`<a href='1'  title="t">`, (tag) => {
        setAttrValue(tag.attrs[0], '2');
        replaceAttr(tag.attrs[1], ' alt="u"');
        tag.afterName = ' x';
      }),
    ).toBe(`<a x href='2'  alt="u">`);
    expect(rewrite(`<a href='1'>`, (tag) => setAttrValue(tag.attrs[0], '2', '"'))).toBe('<a href="2">');
  });

  it('drops an element with its content, or only the opener when nothing closes it', () => {
    const drop: TagVisitor = (tag) => (tag.name === 'script' ? 'drop-element' : undefined);
    expect(rewrite('a<script>b<p></script c>d', drop)).toBe('ad');
    expect(rewrite('a<script>b<p>d', drop)).toBe('ab<p>d');
  });

  it.each([
    ['<scr<script></script>ipt>a</script>', '</script>ipt>a</script>'],
    ['<<x></x>b>c', '&lt;b>c'],
    ['</<x></x>b>c', '&lt;/b>c'],
    ['<!<x></x>-- b>c', '&lt;!-- b>c'],
    ['<!-<x></x>- b>c', '&lt;!-- b>c'],
  ])('taking a tag out never puts another together: %s', (html, out) => {
    const visit: TagVisitor = (tag) => (tag.name === 'x' || tag.name === 'script' ? (tag.closing ? undefined : 'drop-element') : undefined);
    expect(rewrite(html, visit)).toBe(out);
  });

  it('reads the name of a dropped element as plain text, whatever characters it holds', () => {
    const dropAll: TagVisitor = (tag) => (tag.name === 'b' ? undefined : 'drop-element');
    for (const name of ['a.c', 'a(c', 'a[c', 'a+', 'a|b', 'a\\\\c', 'a$&']) {
      expect(rewrite(`1<${name}>x<b>y</abc></b></${name}>2`, dropAll)).toBe('12');
    }
  });

  it('cleans the tags inside values, comments and raw text too', () => {
    const visit = dropping('b');
    expect(rewrite('<a title="1<b>2">3</a>', visit)).toBe('<a title="12">3</a>');
    expect(rewrite('<!-- 1<b>2 -->', visit)).toBe('<!-- 12 -->');
    expect(rewrite('<style>1<b>2</style>', visit)).toBe('<style>12</style>');
    expect(rewrite('<iframe srcdoc="1<b>2<c d">', visit)).toBe('<iframe srcdoc="12&amp;lt;c d">');
  });

  it('says where a marked tag ended up', () => {
    const { html, marks } = rewriteHtml('<b><i>x</i></b><p class="c">y', (tag: HtmlTag) => {
      if (tag.name === 'b') return 'drop';
      if (tag.name === 'p') tag.mark = 'p';
    });
    expect(html).toBe('<i>x</i><p class="c">y');
    expect(html.slice(0, marks.get('p'))).toBe('<i>x</i><p class="c">');
  });
});

describe('html-tag-walker — linear time, bounded input', () => {
  const visit: TagVisitor = (tag) => {
    if (tag.name === 'script' && !tag.closing) return 'drop-element';
    if (tag.name === 'noscript') return 'drop';
    for (const attr of tag.attrs) if (attr.name.startsWith('on')) removeAttr(attr);
  };

  it.each(HTML_SHAPES)('1 MB of %s', async (_name, make) => {
    await expectLinear(make, (text) => rewriteHtml(text, visit));
  });

  it('gives the event loop its turn during a large document', async () => {
    const text = repeatTo('<b onx=1><i>', 8 * MB);
    const { ticks } = await time(() => rewriteHtmlInTurns(text, visit));
    expect(ticks).toBeGreaterThan(5);
    expect((await rewriteHtmlInTurns(text, visit)).html).toBe(rewriteHtml(text, visit).html);
  }, 60_000); // three passes over 8 MB: longer than the usual 5 s on a busy machine
});
