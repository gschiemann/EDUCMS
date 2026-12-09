/**
 * @jest-environment node
 *
 * The alert trigger and the all-clear do not depend on a Server Action id
 * (2026-12-05).
 *
 * RULE: a page that sends an alert or an all-clear must reach the API at a
 * URL that is the same for every build of the web app. A Next.js Server
 * Action is addressed by an id tied to one build, so a page opened before a
 * web deploy may hold an id the current deployment does not know. The sends
 * therefore live in `@/lib/emergency-send` as plain `fetch` calls to
 * `${API_URL}/emergency/...`, and no module the trigger surfaces load may be
 * a `"use server"` module.
 *
 * This walks the real module graph (imports, re-exports, dynamic imports)
 * from each surface, so a Server Action reintroduced anywhere under them —
 * directly or through a helper — fails here, not on a stale tab during an
 * incident.
 */
import * as fs from 'fs';
import * as path from 'path';

const SRC = path.resolve(__dirname, '..', '..');

/** Every page and component that sends an alert or an all-clear. */
const SURFACES = [
  'app/panic/page.tsx',
  'components/emergency/EmergencyTriggerModal.tsx',
  'components/layout/EmergencyOverlay.tsx',
];

const EXTS = ['.ts', '.tsx', '.js', '.jsx', '/index.ts', '/index.tsx', '/index.js'];

function resolveSpecifier(from: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith('@/')) base = path.join(SRC, spec.slice(2));
  else if (spec.startsWith('./') || spec.startsWith('../')) base = path.resolve(path.dirname(from), spec);
  else return null; // a package: not ours, cannot be a Server Action of this app
  if (fs.existsSync(base) && fs.statSync(base).isFile()) return base;
  for (const ext of EXTS) {
    const candidate = base + ext;
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

const IMPORT_RE = /(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|import\s+['"]([^'"]+)['"]|require\(\s*['"]([^'"]+)['"]\s*\)/g;

/** True when the file carries a `"use server"` directive at the top or inline. */
function isServerActionModule(source: string): boolean {
  return /^\s*['"]use server['"]\s*;?\s*$/m.test(source);
}

function walk(entry: string): { files: Set<string>; serverActions: string[]; unresolved: string[] } {
  const files = new Set<string>();
  const serverActions: string[] = [];
  const unresolved: string[] = [];
  const stack = [entry];
  while (stack.length) {
    const file = stack.pop()!;
    if (files.has(file)) continue;
    files.add(file);
    const source = fs.readFileSync(file, 'utf8');
    if (isServerActionModule(source)) serverActions.push(path.relative(SRC, file));
    for (const m of source.matchAll(IMPORT_RE)) {
      const spec = m[1] ?? m[2] ?? m[3] ?? m[4];
      if (!spec) continue;
      const resolved = resolveSpecifier(file, spec);
      if (resolved) stack.push(resolved);
      else if (spec.startsWith('@/') || spec.startsWith('.')) {
        if (!/\.(css|json|svg|png|jpe?g|webp|md)$/.test(spec)) unresolved.push(`${path.relative(SRC, file)} -> ${spec}`);
      }
    }
  }
  return { files, serverActions, unresolved };
}

describe('the trigger and the all-clear reach the API at a stable URL, never through a Server Action', () => {
  it.each(SURFACES)('%s loads no "use server" module, directly or transitively', (surface) => {
    const entry = path.join(SRC, surface);
    expect(fs.existsSync(entry)).toBe(true);
    const { files, serverActions, unresolved } = walk(entry);
    expect(serverActions).toEqual([]);
    // The walk really covered the send path (a broken walk must not pass).
    expect(unresolved).toEqual([]);
    expect(files.has(path.join(SRC, 'lib/emergency-send.ts'))).toBe(true);
  });

  it('the send module is a plain module that posts to the API base URL', () => {
    const source = fs.readFileSync(path.join(SRC, 'lib/emergency-send.ts'), 'utf8');
    expect(isServerActionModule(source)).toBe(false);
    expect(source).toMatch(/import \{ API_URL \} from '@\/lib\/api-url'/);
    expect(source).toContain('`${API_URL}/emergency/trigger`');
    expect(source).toContain('`${API_URL}/emergency/${encodeURIComponent(overrideIdForUrl)}/all-clear`');
  });

  // 2026-12-05 (review) — the same-origin fallback is a ROUTE HANDLER at a
  // fixed path, never a Server Action: its URL is the file's location.
  it('the same-origin fallback is a route handler at the fixed path the send module names', () => {
    const relay = fs.readFileSync(path.join(SRC, 'lib/emergency-relay.ts'), 'utf8');
    expect(relay).toContain("export const EMERGENCY_RELAY_PATH = '/api/emergency/send';");
    const routeFile = path.join(SRC, 'app/api/emergency/send/route.ts');
    expect(fs.existsSync(routeFile)).toBe(true);
    const route = fs.readFileSync(routeFile, 'utf8');
    expect(isServerActionModule(route)).toBe(false);
    expect(route).toMatch(/export async function POST\(/);
    const { serverActions } = walk(routeFile);
    expect(serverActions).toEqual([]);
    expect(fs.readFileSync(path.join(SRC, 'lib/emergency-send.ts'), 'utf8')).toContain('EMERGENCY_RELAY_PATH,');
  });
});
