/**
 * linear-text.ts — small text helpers for text somebody else wrote.
 *
 * A pattern such as `/[/]+$/` or `/\s*x/` tries again from every character of a
 * long run, so its cost grows with the square of the run. These do the same jobs
 * in one pass. No dependencies.
 */

/** `text` without the characters of `chars` at its end. */
export function trimEndOf(text: string, chars: string): string {
  let end = text.length;
  while (end > 0 && chars.includes(text[end - 1])) end--;
  return end === text.length ? text : text.slice(0, end);
}

/** Runs of white space become one space, none at the ends; at most `max` characters are kept. */
export function tidyText(raw: string | null | undefined, max = Infinity): string {
  const text = (raw ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? text.slice(0, max).trim() : text;
}
