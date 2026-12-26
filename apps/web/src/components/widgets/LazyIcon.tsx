'use client';

/**
 * One lucide icon by name, downloaded with the icons of its first letter
 * (2026-12-26; the files come from scripts/gen-icon-nodes.mjs, which says why).
 *
 * Draws exactly what `DynamicIcon` of `lucide-react/dynamic` drew, and loads
 * like every other widget part: nothing until it is there, and tried again by
 * itself on a screen whose network came up late.
 */
import { Icon, type IconNode, type LucideProps } from 'lucide-react';
import type { IconName } from 'lucide-react/dynamic';
import { useWidgetChunk, type WidgetChunkLoader } from './lazy-widget';
import names from './icon-nodes/names.json';

/** Every name, in the library's order. Some are second names for one drawing. */
export const iconNames = names.names as readonly IconName[];
const ALIASES: Partial<Record<string, string>> = names.aliases;

/** No icon starts with "y". */
export const LETTERS: Record<string, WidgetChunkLoader> = {
  a: () => import('./icon-nodes/a.json'),
  b: () => import('./icon-nodes/b.json'),
  c: () => import('./icon-nodes/c.json'),
  d: () => import('./icon-nodes/d.json'),
  e: () => import('./icon-nodes/e.json'),
  f: () => import('./icon-nodes/f.json'),
  g: () => import('./icon-nodes/g.json'),
  h: () => import('./icon-nodes/h.json'),
  i: () => import('./icon-nodes/i.json'),
  j: () => import('./icon-nodes/j.json'),
  k: () => import('./icon-nodes/k.json'),
  l: () => import('./icon-nodes/l.json'),
  m: () => import('./icon-nodes/m.json'),
  n: () => import('./icon-nodes/n.json'),
  o: () => import('./icon-nodes/o.json'),
  p: () => import('./icon-nodes/p.json'),
  q: () => import('./icon-nodes/q.json'),
  r: () => import('./icon-nodes/r.json'),
  s: () => import('./icon-nodes/s.json'),
  t: () => import('./icon-nodes/t.json'),
  u: () => import('./icon-nodes/u.json'),
  v: () => import('./icon-nodes/v.json'),
  w: () => import('./icon-nodes/w.json'),
  x: () => import('./icon-nodes/x.json'),
  z: () => import('./icon-nodes/z.json'),
};

/** `name` must be one of `iconNames` (IconWidget's `isValidIconName`). */
export function LazyIcon({ name, ...props }: LucideProps & { name: IconName }) {
  const drawing = ALIASES[name] ?? name;
  const letter = useWidgetChunk(LETTERS[drawing[0]]);
  const iconNode = (letter?.default as Record<string, IconNode> | undefined)?.[drawing];
  return iconNode ? <Icon {...props} iconNode={iconNode} /> : null;
}
