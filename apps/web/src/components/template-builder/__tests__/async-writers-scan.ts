/**
 * Finds the template builder's ASYNCHRONOUS WRITERS: code that writes into the
 * template, or the builder's record of it, after it has waited for something
 * (an `await`, or a `.then` / `.catch` / `.finally` callback). Used by
 * `async-writers-registry.test.ts`, which requires every one of them to take
 * a token from `upload-intent.ts` or be listed there with its equivalent.
 *
 * A writer is a call to one of WRITER_NAMES. It is GUARDED when the function
 * it is in (or one around it) calls one of GUARD_NAMES — the checks
 * `upload-intent.ts` exports.
 */
import * as ts from 'typescript';

export const WRITER_NAMES = new Set([
  // the builder store's writers of the document and its record
  'setMeta', 'updateZone', 'updateZones', 'addZone', 'addMediaZone', 'addTouchPoint', 'setZoneWidget',
  'applyLayout', 'replaceDocument', 'removeSelected', 'duplicateZone', 'duplicateZones', 'setScenes',
  'setActiveSceneId', 'removePage', 'adoptZonesIntoPage', 'assignZonesToScene', 'setServerUpdatedAt',
  'markClean', 'init', 'setState', 'setTouchEnabled', 'setIdleResetMs', 'toggleLock', 'moveLayer', 'flipCanvas',
  // helpers and props that end in one of those
  'onConfigChange', 'setField', 'setMediaField', 'assignMediaSource', 'replaceBoardMedia', 'applyBrandToAll',
  'applyStarterLayout', 'removeAppZone', 'addZoneFromPanel', 'handleBrandTemplate', 'onPick', 'onChange', 'onGenerated',
]);

export const GUARD_NAMES = new Set([
  'backgroundUploadStillWanted', 'zoneUploadStillWanted', 'zoneUploadTarget', 'designStillOpen', 'designWorkPage',
]);

export interface LateWrite {
  /** `<file>::<enclosing named function chain>` — stable across line moves. */
  key: string;
  writer: string;
  line: number;
  guarded: boolean;
}

const LATE_CALLBACKS = new Set(['then', 'catch', 'finally']);

function nameOf(node: ts.Node): string | null {
  if (ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) return node.name ? node.name.getText() : null;
  if ((ts.isArrowFunction(node) || ts.isFunctionExpression(node))) {
    const p = node.parent;
    if (p && ts.isVariableDeclaration(p)) return p.name.getText();
    if (p && ts.isPropertyAssignment(p)) return p.name.getText();
    if (p && ts.isCallExpression(p)) {
      // useCallback(async () => …) / useEffect(() => …): name it after what holds it
      const holder = p.parent;
      if (holder && ts.isVariableDeclaration(holder)) return holder.name.getText();
      const callee = p.expression;
      const calleeName = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : null;
      if (calleeName && /^use[A-Z]/.test(calleeName)) return calleeName;
    }
    if (p && ts.isJsxExpression(p) && p.parent && ts.isJsxAttribute(p.parent)) return p.parent.name.getText();
  }
  return null;
}

const isFn = (n: ts.Node): n is ts.FunctionLikeDeclaration =>
  ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n) || ts.isArrowFunction(n) || ts.isFunctionExpression(n);

function calleeName(call: ts.CallExpression): string | null {
  const e = call.expression;
  // A bare `setState(…)` is a component's own React state, not the template.
  if (ts.isIdentifier(e)) return e.text === 'setState' ? null : e.text;
  if (ts.isPropertyAccessExpression(e)) {
    // `setState` is a writer only on the builder store (a component's own
    // React state is not the template).
    if (e.name.text === 'setState' && !/useBuilderStore/.test(e.expression.getText())) return null;
    return e.name.text;
  }
  return null;
}

/** A function declared in this file by name (`function f`, `const f = () =>`). */
function declaredFunctions(sf: ts.SourceFile): Map<string, ts.Node> {
  const out = new Map<string, ts.Node>();
  const walk = (n: ts.Node) => {
    if (ts.isFunctionDeclaration(n) && n.name) out.set(n.name.text, n);
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) {
      let init: ts.Node = n.initializer;
      // const f = useCallback(async () => …, [])
      if (ts.isCallExpression(init) && init.arguments[0] && isFn(init.arguments[0])) init = init.arguments[0];
      if (isFn(init)) out.set(n.name.text, init);
    }
    ts.forEachChild(n, walk);
  };
  walk(sf);
  return out;
}

/**
 * The writer names for one file: WRITER_NAMES plus every function declared in
 * the file that (directly, or through another such function) calls one — so
 * `applyImage(url)` after an await counts when `applyImage` calls `setMeta`.
 */
function writerNamesFor(sf: ts.SourceFile): Set<string> {
  const names = new Set(WRITER_NAMES);
  const decls = declaredFunctions(sf);
  for (let changed = true; changed;) {
    changed = false;
    for (const [name, fn] of decls) {
      if (names.has(name)) continue;
      let calls = false;
      const walk = (n: ts.Node) => {
        if (calls) return;
        if (ts.isCallExpression(n)) { const c = calleeName(n); if (c && names.has(c)) { calls = true; return; } }
        ts.forEachChild(n, walk);
      };
      walk(fn);
      if (calls) { names.add(name); changed = true; }
    }
  }
  return names;
}

function containsGuard(fn: ts.Node): boolean {
  let found = false;
  const walk = (n: ts.Node) => {
    if (found) return;
    if (ts.isCallExpression(n)) {
      const name = calleeName(n);
      if (name && GUARD_NAMES.has(name)) { found = true; return; }
    }
    ts.forEachChild(n, walk);
  };
  walk(fn);
  return found;
}

/** Scan one source file. `file` is the label used in keys. */
export function scanSource(file: string, text: string): LateWrite[] {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out: LateWrite[] = [];
  const writers = writerNamesFor(sf);

  const chainOf = (n: ts.Node): string => {
    const names: string[] = [];
    for (let p: ts.Node | undefined = n; p; p = p.parent) {
      if (isFn(p)) { const nm = nameOf(p); if (nm) names.unshift(nm); }
    }
    return names.join('>') || '<module>';
  };
  // The guard must be in the function that does the work: the nearest NAMED
  // function around the write (and any callbacks inside it). Climbing further
  // would find a guard anywhere in the whole component and prove nothing.
  const guardedFrom = (n: ts.Node): boolean => {
    for (let p: ts.Node | undefined = n; p; p = p.parent) {
      if (!isFn(p)) continue;
      if (containsGuard(p)) return true;
      if (nameOf(p)) return false;
    }
    return false;
  };

  /**
   * Walk a function body in source order. `late` turns true after the first
   * `await` of THIS function; a nested function starts its own walk, but a
   * callback handed to `.then` / `.catch` / `.finally` starts late.
   */
  const walkFn = (fn: ts.FunctionLikeDeclaration, startLate: boolean) => {
    let late = startLate;
    const visit = (n: ts.Node) => {
      if (n !== fn && isFn(n)) {
        const p = n.parent;
        const handedToLater = p && ts.isCallExpression(p) && p.arguments.includes(n as ts.Expression)
          && ts.isPropertyAccessExpression(p.expression) && LATE_CALLBACKS.has(p.expression.name.text);
        walkFn(n, late || !!handedToLater);
        return;
      }
      // Children first: in `x = await f()` the await is inside; in
      // `write(await f())` the write happens after the await.
      ts.forEachChild(n, visit);
      if (ts.isAwaitExpression(n)) late = true;
      if (ts.isCallExpression(n) && late) {
        const name = calleeName(n);
        // A same-file helper counts only when called by its own name
        // (`applyImage(url)`), never as a method of something else (`map.set`).
        const isWriter = !!name && (WRITER_NAMES.has(name) || (writers.has(name) && ts.isIdentifier(n.expression)));
        if (name && isWriter) {
          out.push({ key: `${file}::${chainOf(n)}`, writer: name, line: sf.getLineAndCharacterOfPosition(n.getStart()).line + 1, guarded: guardedFrom(n) });
        }
      }
    };
    if (fn.body) visit(fn.body);
  };

  const top = (n: ts.Node) => {
    if (isFn(n)) { walkFn(n, false); return; }
    ts.forEachChild(n, top);
  };
  top(sf);
  return out;
}
