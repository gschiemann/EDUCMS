/**
 * "This runs in linear time" as a test.
 *
 * The API has one event loop, and it also carries the alerts. Work done on it
 * over text somebody else wrote must therefore cost in proportion to the size
 * of that text, whatever its shape, and a timer must keep firing meanwhile.
 *
 * The limits are above what the work takes, far below what a superlinear pass
 * takes, and grow with the time this machine needs for a fixed piece of work.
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
  /** Processor time the work took, in milliseconds: a neighbour on the machine hardly changes it. */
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
    const start = process.cpuUsage();
    await run();
    const { user, system } = process.cpuUsage(start);
    tick();
    return { ms: (user + system) / 1000, gap, ticks };
  } finally {
    clearInterval(timer);
  }
}

/** How much slower this machine is right now than the one the limits were set on (never less than 1). */
let slowness = 0;
async function measureSlowness(): Promise<number> {
  const text = repeatTo('<b class="x">some words </b>', MB);
  let best = Infinity;
  for (let i = 0; i < 5; i++) {
    best = Math.min(best, (await time(() => text.replace(/<[^>]*>/g, ' ').split(' ').length)).ms);
  }
  return Math.max(1, best / 15);
}

/** A pass over n characters that looks n times takes 16 times as long for 4 times the text. */
const GROWTH = 9;
/** Below this, 1 MB is quick whatever the ratio says: warm-up and garbage collection dominate. */
const QUICK_MS = 300;
const ROUNDS = 6;

/**
 * 1 MB finishes within a second (on the machine the limits were set on), the
 * timer on the main loop is never held up that long either, and four times the
 * text does not take much more than four times as long. Measured again when a
 * round misses, best against best: a busy machine has quiet moments, a
 * superlinear pass has none.
 */
export async function expectLinear(make: (size: number) => string, run: (text: string) => unknown): Promise<void> {
  slowness ||= await measureSlowness();
  const limit = 1000 * slowness;
  const quick = QUICK_MS * slowness;
  const small = make(MB / 4);
  const large = make(MB);
  const best = { quarter: Infinity, whole: Infinity, gap: Infinity };
  for (let round = 0; round < ROUNDS; round++) {
    best.quarter = Math.min(best.quarter, (await time(() => run(small))).ms);
    const whole = await time(() => run(large));
    best.whole = Math.min(best.whole, whole.ms);
    best.gap = Math.min(best.gap, whole.gap);
    if (best.whole < limit && best.gap < limit && best.whole < Math.max(quick, best.quarter * GROWTH)) return;
    if (whole.ms > 10 * limit) break; // nowhere near: do not sit through it again
  }
  expect(best.whole).toBeLessThan(limit);
  expect(best.gap).toBeLessThan(limit);
  expect(best.whole).toBeLessThan(Math.max(quick, best.quarter * GROWTH));
}
