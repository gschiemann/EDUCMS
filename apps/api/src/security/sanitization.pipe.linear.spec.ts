import { MAX_MARKUP_CHARS, MAX_MARKUP_DEPTH, SanitizationPipe } from './sanitization.pipe';
import { expectLinear, HTML_SHAPES, machineSlowness, repeatTo, time } from '../../test/linear-time';

/** The global request sanitizer: linear work, bounded per request, and never weaker past the bound. */
describe('SanitizationPipe — bounded work', () => {
  const pipe = new SanitizationPipe();
  const run = <T>(value: T): T => pipe.transform(value, { type: 'body' });

  it('sanitizes ordinary nesting as before', () => {
    const nested = '<ul>'.repeat(20) + '<li>x</li>' + '</ul>'.repeat(20);
    expect(run(nested)).toBe(nested);
    expect(run(`<div onclick="a()">${nested}</div><script>b()</script>`)).toBe(`<div>${nested}</div>`);
    const deepest = '<b>'.repeat(MAX_MARKUP_DEPTH) + 'x' + '</b>'.repeat(MAX_MARKUP_DEPTH);
    expect(run(deepest)).toBe(deepest);
    // Void elements, and paragraphs that close one another, are not nesting.
    expect(run('<br /><img src="a.png" /><p>x'.repeat(MAX_MARKUP_DEPTH * 2))).not.toContain('&lt;');
  });

  it.each([
    ['nesting past the bound', '<b>'.repeat(MAX_MARKUP_DEPTH + 1) + '<img src=x onerror=a()>'],
    ['markup past the bound', '<script>a()</script>'.repeat(MAX_MARKUP_CHARS / 20 + 1)],
  ])('keeps %s as plain text', (_what, value) => {
    const out = run({ note: value, next: '<i>y</i><script>b()</script>' });
    expect(out.note).not.toMatch(/[<>]/);
    expect(out.note.replace(/&lt;/g, '<').replace(/&gt;/g, '>')).toBe(value);
    expect(out.next).toBe('<i>y</i>'); // what follows is still sanitized
  });

  it('counts every string of one request', () => {
    const out = run(Array.from({ length: 30_000 }, () => '<b>x</b>'));
    expect(out[0]).toBe('<b>x</b>');
    expect(out[29_999]).toBe('&lt;b&gt;x&lt;/b&gt;');
  });

  const shapes: Array<readonly [string, (size: number) => string]> = [
    ...HTML_SHAPES,
    ...['<b>', '<b><p>', '<i><b>', '<a><div>', '<ul><li>', '<div>', '<iframe><b></iframe>', '<svg><style>', '<table><tr><td>', 'x > '].map(
      (piece) => [piece, (size: number) => repeatTo(piece, size)] as const,
    ),
  ];
  it.each(shapes)('takes linear time: %s', async (_what, make) => {
    await expectLinear(make, run);
  });

  it('handles as much markup as one request may carry within a second', async () => {
    const slower = await machineSlowness();
    for (const piece of ['<b></b>', '<iframe><b></iframe>', '<i style="color:red"></i>', '<svg><style></style></svg>', '<']) {
      const value = repeatTo(piece, MAX_MARKUP_CHARS - 1000);
      let best = Infinity;
      for (let i = 0; i < 4 && best > 500; i++) best = Math.min(best, (await time(() => run(value))).ms);
      expect(best).toBeLessThan(1000 * slower);
    }
    let best = Infinity;
    const many = Array.from({ length: 400_000 }, () => '<b>x</b>');
    for (let i = 0; i < 4 && best > 800; i++) best = Math.min(best, (await time(() => run(many))).ms);
    expect(best).toBeLessThan(1500 * slower);
  });
});
