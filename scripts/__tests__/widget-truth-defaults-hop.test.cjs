/**
 * The widget-truth guard must see a renderer's sample content wherever the
 * renderer keeps it.
 *
 * When the scene widgets' DEFAULTS moved into sibling `Name.defaults.ts`
 * modules, the guard read only the renderer file, found no fabricated record
 * there, and its ratchet deleted 17 known findings from the baseline as
 * "fixed" — though every screen still painted the same content. The invariant
 * pinned here: moving the defaults next door changes nothing the guard reports.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { findFabricatedFallbacks } = require('../../apps/web/tools/check-widget-truth.cjs');

const RECORD = `{
  title: 'Welcome back to Westridge High School',
  subtitle: 'Home of the mighty Wildcats since nineteen sixty two',
  note: 'Bus fourteen leaves ten minutes late this afternoon',
}`;

const body = (name) => `
export function Demo({ config }: { config?: Record<string, unknown> }) {
  const c = { ...${name}, ...(config || {}) };
  return <div>{String(c.title)}</div>;
}
`;

function scan(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'widget-truth-'));
  try {
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
    return findFabricatedFallbacks(path.join(dir, 'Demo.tsx')).map(({ reason, shape }) => ({ reason, shape }));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const inline = () => scan({ 'Demo.tsx': `const DEFAULTS = ${RECORD};\n${body('DEFAULTS')}` });

test('control: a fabricated record merged under operator data is reported', () => {
  const hits = inline();
  assert.equal(hits.length, 1);
  assert.match(hits[0].reason, /merged under operator data/);
});

test('the same record in a sibling .defaults module is reported identically', () => {
  const split = scan({
    'Demo.defaults.ts': `export const DEFAULTS = ${RECORD};\n`,
    'Demo.tsx': `import { DEFAULTS } from './Demo.defaults';\n${body('DEFAULTS')}`,
  });
  assert.deepEqual(split, inline());
});

test('an aliased import of the defaults is followed too', () => {
  const split = scan({
    'Demo.defaults.ts': `export const DEFAULTS = ${RECORD};\n`,
    'Demo.tsx': `import { DEFAULTS as SAMPLE } from './Demo.defaults';\n${body('SAMPLE')}`,
  });
  assert.deepEqual(split, inline());
});

test('defaults built from another const in the defaults module are still seen', () => {
  const split = scan({
    'Demo.defaults.ts': `const BASE = ${RECORD};\nexport const DEFAULTS = { ...BASE };\n`,
    'Demo.tsx': `import { DEFAULTS } from './Demo.defaults';\n${body('DEFAULTS')}`,
  });
  assert.equal(split.length, 1);
  assert.match(split[0].reason, /merged under operator data/);
});

test('a renderer with honest defaults next door reports nothing', () => {
  const hits = scan({
    'Demo.defaults.ts': `export const DEFAULTS = { columns: 3, accent: '#0a7' };\n`,
    'Demo.tsx': `import { DEFAULTS } from './Demo.defaults';\n${body('DEFAULTS')}`,
  });
  assert.deepEqual(hits, []);
});
