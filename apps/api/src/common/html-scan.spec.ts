import { applyTextEdits, dropBlocks, dropComments, dropTags, forEachTag, replaceBlocks, replaceTags, type ScannedTag } from './html-scan';
import { expectLinear, HTML_SHAPES, repeatTo } from '../../test/linear-time';

const tags = (html: string) => {
  const out: string[] = [];
  forEachTag(html, ({ name, closing, start, end }: ScannedTag) => {
    out.push(`${closing ? '/' : ''}${name}:${html.slice(start, end)}`);
  });
  return out;
};

const SAMPLES = [
  '', 'plain text', '<p>a</p>', 'a < b', 'a < b <i>c</i> d > e', '<', '>', '<>', '<<b>>', 'a<br/>b<hr>',
  '<style>a>b{}</style>c<STYLE x=1>d</Style >e', '<style>never ends', '<script>a</script><script>b', '<style-x>a</style-x>',
  '<!-- <b> -->x<!-- y', '<script>"</b>"</script foo><p title="a > b">z',
  '<script </script>a</script>b', '<style <script>a</style>b</script>c', '<script><style>a</script>b</style>c<style>d',
  '<iframe><object></iframe>a</object><embed>b', '<object><iframe></object>a</iframe>b', '<script>a</script',
];

describe('html-scan', () => {
  it.each(SAMPLES)('removes tags and blocks as the simple patterns say: %j', (html) => {
    expect(dropTags(html)).toBe(html.replace(/<[^>]*>/g, ' '));
    expect(dropBlocks(html, 'style')).toBe(html.replace(/<style\b[\s\S]*?<\/style\b[^>]*>/gi, ' '));
    expect(dropBlocks(html, 'script', '')).toBe(html.split(/<script\b[\s\S]*?<\/script\b[^>]*>/i).join(''));
    expect(dropBlocks(html, ['iframe', 'object', 'embed'])).toBe(html.replace(/<(iframe|object|embed)\b[\s\S]*?<\/\1\b[^>]*>/gi, ' '));
    const last = (block: string) => block.slice(-3).toUpperCase();
    const parts = html.split(/(<(script|style)\b[^>]*>[\s\S]*?<\/\2\b[^>]*>)/i); // text, block, its name, text, …
    expect(replaceBlocks(html, ['script', 'style'], last)).toBe(parts.map((part, i) => [part, last(part), ''][i % 3]).join(''));
    expect(dropComments(html, '')).toBe(html.split(/<!--[\s\S]*?-->/).join(''));
    const shout = (tag: string, name: string) => (name === 'b' ? '' : tag.toUpperCase());
    expect(replaceTags(html, /<\/?([a-z]+)\b/gi, (tag, begins) => shout(tag, begins[1]))).toBe(
      html.replace(/<\/?([a-z]+)\b[^>]*>/gi, shout),
    );
  });

  it('visits every tag outside comments, styles and scripts', () => {
    expect(tags('<Div class="a"><br/>x</DIV ><x-y></x-y>')).toEqual(['div:<Div class="a">', 'br:<br/>', '/div:</DIV >', 'x-y:<x-y>', '/x-y:</x-y>']);
    expect(tags('<!-- <b> --><i><style>.a>b{}</style><script>"<b>"</script></i>')).toEqual(['i:<i>', '/i:</i>']);
    expect(tags('<!-- <b><style><i></i>')).toEqual(['b:<b>', 'i:<i>', '/i:</i>']); // neither ever ends
    expect(tags('1 < 2 <b')).toEqual([]);
  });

  it('applies edits by their place in the original, the outer one deciding its span', () => {
    expect(applyTextEdits('abcdef', [{ start: 4, end: 5, text: 'E' }, { start: 0, end: 1, text: '' }, { start: 2, end: 2, text: '+' }])).toBe('b+cdEf');
    expect(applyTextEdits('abcdef', [{ start: 2, end: 3, text: 'x' }, { start: 1, end: 4, text: '-' }])).toBe('a-ef');
    expect(applyTextEdits('abc', [])).toBe('abc');
  });

  const shapes = [...HTML_SHAPES, ['styles', (n: number) => repeatTo('<style></style>', n)] as const, ['comments', (n: number) => repeatTo('<!---->', n)] as const];
  it.each(shapes)('takes linear time: %s', async (_what, make) => {
    await expectLinear(make, (html) => {
      dropTags(dropBlocks(dropBlocks(html, 'style'), 'script'));
      replaceTags(dropComments(html), /<\/?[a-z]/gi, (tag) => tag);
      replaceBlocks(html, ['script', 'style', 'iframe'], (block) => block);
      forEachTag(html, () => undefined);
    });
  });
});
