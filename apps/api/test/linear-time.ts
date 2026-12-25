/**
 * "This runs in linear time" as a test.
 *
 * The API has one event loop, and it also carries the alerts. Work done on it
 * over text somebody else wrote must therefore cost in proportion to the size
 * of that text, whatever its shape, and a timer must keep firing meanwhile.
 *
 * The limits are far above what the work takes (tens of milliseconds for 1 MB)
 * so that a busy CI machine passes, and far below what a superlinear pass takes.
 */
import { performance } from 'node:perf_hooks';

export const MB = 1024 * 1024;

/** `piece` over and over, cut at `size` characters. */
export const repeatTo = (piece: string, size: number): string =>
  piece.repeat(Math.ceil(size / piece.length)).slice(0, size);

/** Texts of any size, each a repetition that makes a reader look for an end that is far away or never comes. */
export const HTML_SHAPES: ReadonlyArray<readonly [name: string, make: (size: number) => string]> = [
  ...[
    '<', '</', '<!', '<!--', '<a ', "<a href='", '<a href="', '<a href="/x">', '<a target=', 'x</a>',
    '<script', '<script>', '<script>x', '</script', '<noscript', '<noscript>', '<style>', '<textarea>', '<title>',
    '<meta ', '<meta http-equiv="', '<img ', '<img data-src="', '<img src="data:image/', '<iframe srcdoc="',
    '<div onx=1 ', '<div onx=1>', '<x a=b ', '<b><i>', '<svg><style>', '<!-- <a>', ']]>',
    ' ', '\n', '\t', '"', "'", '=', '/', '&', '&#x6a;', '{', '}', '/*', ' onx=1', 'url(', '```',
  ].map((piece) => [JSON.stringify(piece), (size: number) => repeatTo(piece, size)] as const),
  ['one tag of spaces', (size) => `<a${repeatTo(' ', size)}`],
  ['one tag of attributes', (size) => `<a${repeatTo(' b', size)}>`],
  ['one long address', (size) => `<a href="${repeatTo('&#x6a;', size)}">x</a>`],
  ['one stylesheet without a brace', (size) => `<style>${repeatTo('x ', size)}</style>`],
];

interface Timing {
  ms: number;
  /** The longest time a 5 ms timer had to wait. */
  gap: number;
  ticks: number;
}

export async function time(run: () => unknown): Promise<Timing> {
  let last = performance.now();
  let gap = 0;
  let ticks = 0;
  const tick = () => {
    const now = performance.now();
    gap = Math.max(gap, now - last);
    last = now;
    ticks++;
  };
  const timer = setInterval(tick, 5);
  try {
    const start = performance.now();
    await run();
    const ms = performance.now() - start;
    tick();
    return { ms, gap, ticks };
  } finally {
    clearInterval(timer);
  }
}

/**
 * 1 MB finishes within a second, the timer on the main loop is never held up
 * that long either, and four times the text does not take much more than four
 * times as long. The best of three counts: the others measure the neighbours.
 */
export async function expectLinear(make: (size: number) => string, run: (text: string) => unknown): Promise<void> {
  const best = async (size: number): Promise<Timing> => {
    const text = make(size);
    let result = await time(() => run(text));
    for (let i = 0; i < 2 && result.ms > 100; i++) {
      const again = await time(() => run(text));
      if (again.ms < result.ms) result = again;
    }
    return result;
  };
  const quarter = await best(MB / 4);
  const whole = await best(MB);
  expect(whole.ms).toBeLessThan(1000);
  expect(whole.gap).toBeLessThan(1000);
  expect(whole.ms).toBeLessThan(Math.max(250, quarter.ms * 8));
}
