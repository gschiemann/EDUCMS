/**
 * Safari ignores a minimum height on its native drop-down: `min-h-[44px]` was
 * drawn 19 px tall, less than half of the fields beside it (measured in
 * WebKit, 2026-12-26). A fixed height works in every browser, and so does a
 * drop-down that draws its own arrow (`appearance-none`, like SelectInput).
 */
import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';

const SRC = join(__dirname, '..', '..');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' ? [] : files(path);
    return name.endsWith('.tsx') ? [path] : [];
  });
}

/** The opening tag that starts at `from`: up to the `>` outside quotes and braces. */
function openingTag(source: string, from: number): string {
  let depth = 0;
  let quote = '';
  for (let i = from; i < source.length; i += 1) {
    const c = source[i];
    if (quote) {
      if (c === quote) quote = '';
    } else if (c === '"' || c === "'" || c === '`') quote = c;
    else if (c === '{') depth += 1;
    else if (c === '}') depth -= 1;
    else if (c === '>' && depth === 0) return source.slice(from, i);
  }
  return source.slice(from);
}

const tooFlat = (tag: string) =>
  /\bmin-h-/.test(tag) && !/appearance-none/.test(tag) && !/(^|[^-\w])h-(\d|\[)/.test(tag);

it('no native drop-down relies on a minimum height', () => {
  let seen = 0;
  const found = files(SRC).flatMap((path) => {
    const source = readFileSync(path, 'utf8');
    return Array.from(source.matchAll(/<select\b/g)).flatMap((m) => {
      seen += 1;
      return tooFlat(openingTag(source, m.index!))
        ? [`${relative(SRC, path)}:${source.slice(0, m.index).split('\n').length}`]
        : [];
    });
  });
  expect(seen).toBeGreaterThan(80);
  expect(found).toEqual([]);
});

it('knows a flat one when it sees it', () => {
  expect(tooFlat('<select className="min-h-[44px] px-2"')).toBe(true);
  expect(tooFlat('<select className="h-[44px] px-2"')).toBe(false);
  expect(tooFlat('<select className="appearance-none min-h-[44px] px-2"')).toBe(false);
});
