/**
 * linear-text.ts — small text helpers for text somebody else wrote.
 *
 * A pattern such as `/[/]+$/` or `/\s*x/` tries again from every character of a
 * long run, so its cost grows with the square of the run. These do the same jobs
 * in one pass. No dependencies.
 */

/**
 * `text` without the characters at its end that are in `chars`, or that match it
 * when it is a pattern (of one character).
 */
export function trimEndOf(text: string, chars: string | RegExp): string {
  const isOne = (c: string) => (typeof chars === 'string' ? chars.includes(c) : chars.test(c));
  let end = text.length;
  while (end > 0 && isOne(text[end - 1])) end--;
  return end === text.length ? text : text.slice(0, end);
}

/** Runs of white space become one space, none at the ends; at most `max` characters are kept. */
export function tidyText(raw: string | null | undefined, max = Infinity): string {
  const text = (raw ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? text.slice(0, max).trim() : text;
}
