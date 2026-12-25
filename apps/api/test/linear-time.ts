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
export const MB = 1024 * 1024;

/** A busy machine gets its rounds again. The limits below judge the work; this one only ends a test that hangs. */
jest.setTimeout(60_000);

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

/** All in the main thread's processor time, in milliseconds: by the clock, a busy machine fails work that is quick. */
interface Timing {
  ms: number;
  /** The most work done between two turns of a 5 ms timer: what else had to wait for it. */
  gap: number;
  ticks: number;
}

const used = (): number => {
  const { user, system } = (process.threadCpuUsage ?? process.cpuUsage).call(process); // older Node: the whole process
  return (user + system) / 1000;
};

export async function time(run: () => unknown): Promise<Timing> {
  const start = used();
  let last = start;
  let gap = 0;
  let ticks = 0;
  const tick = () => {
    const now = used();
    gap = Math.max(gap, now - last);
    last = now;
    ticks++;
  };
  const timer = setInterval(tick, 5);
  try {
    await run();
    tick();
    return { ms: last - start, gap, ticks };
  } finally {
    clearInterval(timer);
  }
}

/**
 * The kinds of work these passes do, each with the time it takes on the machine
 * the limits were set on. One kind says little about another: a machine that
 * copies text half as fast can be nine times slower at looking ahead in it.
 */
const TEXT = repeatTo('<b class="x">some words </b>', MB);
const DIGITS = repeatTo('1', MB / 4);
interface Leaf {
  text: string;
  parent: Leaf | null;
  children: Leaf[];
}
const YARDSTICKS: ReadonlyArray<readonly [usualMs: number, work: () => unknown]> = [
  [8, () => TEXT.replace(/<[^>]*>/g, ' ').split(' ').length],
  [16, () => DIGITS.replace(/\d[\d,]{0,14}\s?(?:x|yy)\b/gi, '').length],
  [12, () => {
    let at: Leaf = { text: '', parent: null, children: [] };
    for (let i = 0; i < 100_000; i++) {
      const next: Leaf = { text: TEXT.slice(i, i + 20), parent: at, children: [] };
      at.children.push(next);
      if (i % 50) at = next;
    }
    return at;
  }],
];

let slowness = 0;
/** How much slower this machine is than that one, at the work it is slowest at (never less than 1). */
export async function machineSlowness(): Promise<number> {
  return (slowness ||= await measureSlowness());
}
async function measureSlowness(): Promise<number> {
  let worst = 1;
  for (const [usual, work] of YARDSTICKS) {
    let best = Infinity;
    for (let i = 0; i < 5; i++) best = Math.min(best, (await time(work)).ms);
    worst = Math.max(worst, best / usual);
  }
  return worst;
}

/** A pass over n characters that looks n times takes 16 times as long for 4 times the text. */
const GROWTH = 9;
/** Below this, 1 MB is quick whatever the ratio says: warm-up and garbage collection dominate. */
const QUICK_MS = 300;
const ROUNDS = 6;

/**
 * 1 MB takes less than a second of work (on the machine the limits were set on),
 * the timer on the main loop never waits for more than that either, and four times
 * the text does not take much more than four times as long. Measured again when a
 * round misses, best against best: a busy machine has quiet moments, a
 * superlinear pass has none.
 */
export async function expectLinear(make: (size: number) => string, run: (text: string) => unknown): Promise<void> {
  const slower = await machineSlowness();
  const limit = 1000 * slower;
  const quick = QUICK_MS * slower;
  // From small to large: a superlinear pass misses the limit on one of these already, and nobody sits through the rest.
  for (let size = MB / 256; size < MB / 4; size *= 2) {
    const { ms } = await time(() => run(make(size)));
    if (ms > limit) throw new Error(`Not linear: ${size / 1024} KB took ${ms.toFixed(0)} ms of work; 1 MB may take ${limit.toFixed(0)} ms here.`);
  }
  const small = make(MB / 4);
  const large = make(MB);
  const best = { quarter: Infinity, whole: Infinity, gap: Infinity };
  const linear = () => best.whole < limit && best.gap < limit && best.whole < Math.max(quick, best.quarter * GROWTH);
  for (let round = 0; round < ROUNDS; round++) {
    best.quarter = Math.min(best.quarter, (await time(() => run(small))).ms);
    const whole = await time(() => run(large));
    best.whole = Math.min(best.whole, whole.ms);
    best.gap = Math.min(best.gap, whole.gap);
    if (linear()) return;
    if (whole.ms > 10 * limit) break; // nowhere near: do not sit through it again
  }
  throw new Error(
    `Not linear: 1 MB took ${best.whole.toFixed(0)} ms (longest stretch ${best.gap.toFixed(0)} ms), a quarter of it ${best.quarter.toFixed(0)} ms. `
    + `Allowed here: ${limit.toFixed(0)} ms, and ${GROWTH} times the quarter once over ${quick.toFixed(0)} ms (this machine counts as ${slower.toFixed(1)} times slower).`,
  );
}
