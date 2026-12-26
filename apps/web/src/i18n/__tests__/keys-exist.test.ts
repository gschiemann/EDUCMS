/**
 * Every translation key written in the code exists in the catalog.
 *
 * The parity check compares the catalogs with each other, so a key that is in
 * none of them passes it and the page prints `builderShell.someKey`. A key that
 * exists but is read without a value it needs prints its path too. This test
 * reads the source of apps/web/src and fails on both.
 *
 * It is a static read. The namespace is resolved per file, by scope:
 *   const tx = useTranslations('ns')      const { t: fleetT } = useFleetText()
 * A key built at run time, or a translator that arrives as a parameter, cannot
 * be resolved here. Those calls are counted in the output, never failed.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';
import mainEn from '../messages/en.json';
import consoleEn from '../messages/console/en.json';

const en = { ...mainEn, ...consoleEn };

const SRC = path.join(__dirname, '..', '..');

/** Hooks of ours that hand out a translator: the property, and its namespace. */
const WRAPPERS: Record<string, Record<string, string>> = {
  useFleetText: { t: 'fleetCommand' },
  usePlaylistWords: { say: 'playlistsPage.words' },
};
/** Parameter types that always mean one namespace. */
const TYPED: Record<string, string> = { FleetT: 'fleetCommand', PlaylistSay: 'playlistsPage.words' };

/**
 * Problems that were there before this test (`file key`). Each prints a raw key
 * or path today; remove the line when it is fixed. Do not add one for new code.
 */
const KNOWN: string[] = [];

type Binding = string | null; // a namespace, or null: something this read cannot resolve
interface Result { problems: string[]; checked: number; dynamicKey: number; unknownTranslator: number }

/** The names a message needs a value for (plural and select arguments included, at any depth). */
function requiredValues(message: string): string[] {
  const names = new Set<string>();
  const text = message.replace(/''/g, '').replace(/'[{}<][^']*'/g, '');
  // An argument is `{name}` or `{name, type …}`; an option body `{# items}` or `{text}` follows a selector word.
  const walk = (s: string, inOptions: boolean): void => {
    for (let i = 0; i < s.length; i++) {
      if (s[i] !== '{') continue;
      let depth = 1; let j = i + 1;
      for (; j < s.length && depth; j++) depth += s[j] === '{' ? 1 : s[j] === '}' ? -1 : 0;
      const body = s.slice(i + 1, j - 1);
      if (inOptions) walk(body, false);
      else {
        const m = /^\s*(\w+)\s*(?:,\s*(\w+)([\s\S]*))?$/.exec(body);
        if (m) { names.add(m[1]); if (m[3] && /^(plural|select|selectordinal)$/.test(m[2])) walk(m[3], true); }
      }
      i = j - 1;
    }
  };
  walk(text, false);
  return [...names];
}

function lookup(key: string): unknown {
  return key.split('.').reduce<unknown>((o, p) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[p] : undefined), en);
}

const bare = (e: ts.Expression): ts.Expression =>
  ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e) ? bare(e.expression) : e;

/** The namespace of `useTranslations(…)`; undefined when `e` is not that call. */
function namespaceOf(e: ts.Expression | undefined): Binding | undefined {
  const c = e && bare(e);
  if (!c || !ts.isCallExpression(c) || !ts.isIdentifier(c.expression) || c.expression.text !== 'useTranslations') return undefined;
  if (!c.arguments.length) return '';
  const a = bare(c.arguments[0]);
  return ts.isStringLiteralLike(a) ? a.text : null;
}

/** The literal keys an argument can be; `complete` is false when a branch is built at run time. */
function literalKeys(e: ts.Expression): { keys: string[]; complete: boolean } {
  const c = bare(e);
  if (ts.isStringLiteralLike(c)) return { keys: [c.text], complete: true };
  if (ts.isConditionalExpression(c)) {
    const a = literalKeys(c.whenTrue); const b = literalKeys(c.whenFalse);
    return { keys: [...a.keys, ...b.keys], complete: a.complete && b.complete };
  }
  return { keys: [], complete: false };
}

function scan(file: string, source: string, out: Result): void {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, false, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const scopes: Array<Map<string, Binding>> = [];
  const find = (name: string): Binding | undefined => {
    for (let i = scopes.length - 1; i >= 0; i--) if (scopes[i].has(name)) return scopes[i].get(name);
    return undefined;
  };

  const declare = (d: ts.VariableDeclaration | ts.ParameterDeclaration, scope: Map<string, Binding>) => {
    if (ts.isIdentifier(d.name)) {
      const type = d.type && ts.isTypeReferenceNode(d.type) && ts.isIdentifier(d.type.typeName) ? TYPED[d.type.typeName.text] : undefined;
      const from = d.initializer && bare(d.initializer);
      const hook = from && ts.isCallExpression(from) && ts.isIdentifier(from.expression) ? WRAPPERS[from.expression.text] : undefined;
      if (hook) for (const [prop, ns] of Object.entries(hook)) scope.set(`${d.name.text}.${prop}`, ns);
      scope.set(d.name.text, type ?? namespaceOf(d.initializer) ?? null);
      return;
    }
    const init = d.initializer && bare(d.initializer);
    const props = init && ts.isCallExpression(init) && ts.isIdentifier(init.expression) ? WRAPPERS[init.expression.text] : undefined;
    const bindAll = (p: ts.BindingName) => {
      if (ts.isIdentifier(p)) { scope.set(p.text, null); return; }
      for (const el of p.elements) if (ts.isBindingElement(el)) bindAll(el.name);
    };
    bindAll(d.name);
    if (props && ts.isObjectBindingPattern(d.name)) {
      for (const el of d.name.elements) {
        const from = el.propertyName ?? el.name;
        if (ts.isIdentifier(from) && ts.isIdentifier(el.name) && props[from.text]) scope.set(el.name.text, props[from.text]);
      }
    }
  };

  const enter = (node: ts.Node): Map<string, Binding> | null => {
    const scope = new Map<string, Binding>();
    if (ts.isFunctionLike(node)) node.parameters.forEach((p) => declare(p, scope));
    else if (ts.isBlock(node) || ts.isSourceFile(node) || ts.isModuleBlock(node) || ts.isCaseClause(node) || ts.isDefaultClause(node)) {
      for (const s of node.statements) if (ts.isVariableStatement(s)) s.declarationList.declarations.forEach((d) => declare(d, scope));
    } else if ((ts.isForOfStatement(node) || ts.isForStatement(node) || ts.isForInStatement(node)) && node.initializer && ts.isVariableDeclarationList(node.initializer)) {
      node.initializer.declarations.forEach((d) => declare(d, scope));
    } else return null;
    return scope;
  };

  const check = (call: ts.CallExpression, ns: string, method: string) => {
    const { keys, complete } = literalKeys(call.arguments[0]);
    if (!complete) out.dynamicKey += 1;
    for (const k of keys) {
      out.checked += 1;
      const key = ns ? `${ns}.${k}` : k;
      const at = () => `${file}:${sf.getLineAndCharacterOfPosition(call.getStart(sf)).line + 1}`;
      const message = lookup(key);
      if (message === undefined || (typeof message !== 'string' && method !== 'raw')) {
        out.problems.push(`${at()} ${key} (not in the catalog)`);
        continue;
      }
      if (typeof message !== 'string' || method === 'raw') continue;
      const values = call.arguments[1] && bare(call.arguments[1]);
      if (values && (!ts.isObjectLiteralExpression(values) || values.properties.some(ts.isSpreadAssignment))) continue;
      const given = new Set((values as ts.ObjectLiteralExpression | undefined)?.properties.map((p) =>
        (p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) ? p.name.text : '')) ?? []);
      const missing = requiredValues(message).filter((n) => !given.has(n));
      if (missing.length) out.problems.push(`${at()} ${key} (no value for ${missing.join(', ')})`);
    }
  };

  const visit = (node: ts.Node) => {
    const scope = enter(node);
    if (scope) scopes.push(scope);
    if (ts.isCallExpression(node) && node.arguments.length) {
      let target = node.expression as ts.Expression;
      let method = '';
      if (ts.isPropertyAccessExpression(target) && ['rich', 'markup', 'raw'].includes(target.name.text)) {
        method = target.name.text;
        target = target.expression;
      }
      const inline = namespaceOf(target);
      const ns = inline !== undefined ? inline : ts.isIdentifier(target) ? find(target.text)
        : ts.isPropertyAccessExpression(target) && ts.isIdentifier(target.expression) ? find(`${target.expression.text}.${target.name.text}`) : undefined;
      if (typeof ns === 'string') check(node, ns, method);
      else if (ts.isIdentifier(target) && /^(t|tx|tr|say|t[A-Z]\w*)$/.test(target.text) && literalKeys(node.arguments[0]).keys.length) out.unknownTranslator += 1;
    }
    ts.forEachChild(node, visit);
    if (scope) scopes.pop();
  };
  visit(sf);
}

const empty = (): Result => ({ problems: [], checked: 0, dynamicKey: 0, unknownTranslator: 0 });
const scanText = (source: string) => { const r = empty(); scan('x.tsx', source, r); return r; };

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === '__tests__' || e.name === 'node_modules') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) sourceFiles(p, out);
    else if (/\.tsx?$/.test(e.name) && !/\.(test|spec|d)\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}

it('every key in apps/web/src is in the catalog and gets the values it needs', () => {
  const total = empty();
  let files = 0;
  for (const p of sourceFiles(SRC)) {
    const source = fs.readFileSync(p, 'utf8');
    if (!/useTranslations|useFleetText|usePlaylistWords|FleetT\b|\b(?:t|tx|tr|say)(?:\.rich)?\(\s*['"`]/.test(source)) continue;
    files += 1;
    scan(path.relative(SRC, p).split(path.sep).join('/'), source, total);
  }
  // Line numbers move; the allow-list names the file and the key only.
  const id = (p: string) => p.replace(/:\d+ /, ' ').replace(/ \(.*$/, '');
  const found = new Set(total.problems.map(id));
  process.stdout.write(
    `[i18n keys] ${files} files, ${total.checked} keys checked; skipped: ${total.dynamicKey} built at run time, ` +
    `${total.unknownTranslator} through a translator passed in; allow-listed: ${KNOWN.length}\n`,
  );
  expect(total.problems.filter((p) => !KNOWN.includes(id(p)))).toEqual([]);
  // A fixed problem leaves the list, so it cannot come back unseen.
  expect(KNOWN.filter((k) => !found.has(k))).toEqual([]);
  // The read itself still works: a refactor that hides the calls must not pass as "no problems".
  expect(total.checked).toBeGreaterThan(5000);
});

it('the owner console\'s own sentences are read only inside the console, where they are loaded', () => {
  const names = Object.keys(consoleEn);
  expect(names.filter((n) => n in mainEn)).toEqual([]);
  const read = new RegExp(`useTranslations\\(\\s*['"\`](?:${names.join('|')})\\b|['"\`](?:${names.join('|')})\\.`);
  const outside = sourceFiles(SRC)
    .map((p) => path.relative(SRC, p).split(path.sep).join('/'))
    .filter((p) => !/^(app|components)\/super\//.test(p) && read.test(fs.readFileSync(path.join(SRC, p), 'utf8')));
  expect(outside).toEqual([]);
});

describe('what the read catches', () => {
  const c = (body: string) => scanText(`function C({ q }) { ${body} }`);
  it('a key in no catalog, also through .rich and in one branch of a choice', () => {
    expect(c(`const tx = useTranslations('builderShell'); return tx('noSuchKey');`).problems).toEqual(['x.tsx:1 builderShell.noSuchKey (not in the catalog)']);
    expect(c(`const t = useTranslations(); return t.rich('builderShell.noSuchKey');`).problems).toHaveLength(1);
    expect(c(`const tx = useTranslations('uiKit.dialog'); return tx(q ? 'cancel' : 'noSuchKey');`).problems).toHaveLength(1);
    expect(c(`const { t: fleetT } = useFleetText(); return fleetT('noSuchKey');`).problems).toHaveLength(1);
    expect(c(`const words = usePlaylistWords(); return words.say('noSuchKey');`).problems).toHaveLength(1);
  });
  it('a value the message needs and does not get', () => {
    expect(c(`const tx = useTranslations('fleetCommand.rollup'); return tx('offline');`).problems[0]).toContain('no value for offlineCount');
    expect(c(`const tx = useTranslations('fleetCommand.rollup'); return tx('offline', { offlineCount: 1 });`).problems).toEqual([]);
  });
  it('the namespace follows the scope, and what cannot be read is counted', () => {
    expect(c(`const t = useTranslations('uiKit.dialog'); return [1].map((t) => t('noSuchKey'));`)).toMatchObject({ problems: [], unknownTranslator: 1 });
    expect(c('const t = useTranslations("uiKit.dialog"); return t(`x.${q}`);')).toMatchObject({ problems: [], dynamicKey: 1 });
  });
  it('option text of a plural is not a value', () => {
    expect(requiredValues('{n, plural, one {# item in {place}} other {items}} {x, select, a {left} other {{y}}}').sort()).toEqual(['n', 'place', 'x', 'y']);
  });
});
