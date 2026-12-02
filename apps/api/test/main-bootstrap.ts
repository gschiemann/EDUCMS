/**
 * What `bootstrap()` in src/main.ts really runs, read from the syntax tree.
 *
 * The specs that pin the ORDER of main.ts's body-parser mounts used to search
 * the file's text. Text search cannot tell a call from a comment: with
 * `// mountTelemetryBodyParser(app);` the search still found the call, the
 * build still passed (an unused import is not an error here), and telemetry
 * was back on the 5 MB parser. A call inside `if (...) { }` passed too.
 *
 * This parses main.ts with the TypeScript compiler and returns only the
 * statements that sit DIRECTLY in the body of `bootstrap()`: a comment is not
 * a statement, and a call inside a branch, a loop, a callback or a `try` is
 * not a direct statement. Spec-only: nothing under src/ imports it.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';

export interface BootstrapStatement {
  /** The statement's source with whitespace collapsed and the `;` dropped. */
  text: string;
  /** Position in `bootstrap()`'s body, 0-based. */
  index: number;
  /** True for a bare call such as `app.use(x);` (not a declaration, `if`, …). */
  isCall: boolean;
}

export interface MainCall {
  /** What is called, e.g. `app.use` or `expressBody.json`. */
  callee: string;
  /** Each argument's source, whitespace collapsed. */
  args: string[];
  /** Syntax kind of the first argument, when there is one. */
  firstArgKind: ts.SyntaxKind | undefined;
  /** Index of the direct `bootstrap()` statement this call is inside, or -1. */
  statementIndex: number;
}

export interface MainBootstrap {
  statements: BootstrapStatement[];
  /** Every call expression anywhere in main.ts, in source order. */
  calls: MainCall[];
  /** Index of the one direct statement that is exactly `text`. Throws unless exactly one is. */
  indexOfCall(text: string): number;
}

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

export function readMainBootstrap(
  source: string = fs.readFileSync(
    path.join(__dirname, '..', 'src', 'main.ts'),
    'utf8',
  ),
): MainBootstrap {
  const sf = ts.createSourceFile(
    'main.ts',
    source,
    ts.ScriptTarget.Latest,
    true,
  );
  const bootstrap = sf.statements.find(
    (s): s is ts.FunctionDeclaration =>
      ts.isFunctionDeclaration(s) && s.name?.text === 'bootstrap',
  );
  if (!bootstrap?.body) {
    throw new Error('main.ts has no top-level function bootstrap()');
  }
  const direct = bootstrap.body.statements;

  const statements: BootstrapStatement[] = direct.map((s, index) => ({
    text: squash(s.getText(sf)).replace(/;$/, ''),
    index,
    isCall:
      ts.isExpressionStatement(s) &&
      (ts.isCallExpression(s.expression) ||
        (ts.isAwaitExpression(s.expression) &&
          ts.isCallExpression(s.expression.expression))),
  }));

  const calls: MainCall[] = [];
  const visit = (node: ts.Node, statementIndex: number) => {
    if (ts.isCallExpression(node)) {
      calls.push({
        callee: squash(node.expression.getText(sf)),
        args: node.arguments.map((a) => squash(a.getText(sf))),
        firstArgKind: node.arguments[0]?.kind,
        statementIndex,
      });
    }
    ts.forEachChild(node, (child) => visit(child, statementIndex));
  };
  sf.statements.forEach((top) => {
    if (top === bootstrap) {
      direct.forEach((s, i) => visit(s, i));
    } else {
      visit(top, -1);
    }
  });

  return {
    statements,
    calls,
    indexOfCall(text: string): number {
      const want = squash(text);
      const hits = statements.filter((s) => s.isCall && s.text === want);
      if (hits.length !== 1) {
        throw new Error(
          `expected exactly one direct statement \`${want}\` in bootstrap(), found ${hits.length}`,
        );
      }
      return hits[0].index;
    },
  };
}

/** True when `kind` is a RegExp literal or a `new …(…)` expression. */
export function isPatternArgument(kind: ts.SyntaxKind | undefined): boolean {
  return (
    kind === ts.SyntaxKind.RegularExpressionLiteral ||
    kind === ts.SyntaxKind.NewExpression
  );
}
