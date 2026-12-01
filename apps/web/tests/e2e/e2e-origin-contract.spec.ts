/**
 * One web origin per run (2026-11-27).
 *
 * The server's port, the browser's `baseURL` and the origin the specs' mocked
 * API answers CORS for must be the same thing. They used to be resolved in
 * three places, so `E2E_PORT=3201` served and browsed :3201 while the mocks
 * allowed :3000 and every credentialed mock was refused by the browser: specs
 * red for a reason that was not the code. See tests/e2e-base.ts.
 *
 * No page is opened here; these are checks on the harness itself.
 */
import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { resolveE2EBase, exportE2EBase } from '../e2e-base';
import { E2E_ORIGIN } from './helpers/e2e-origin';

test.describe('E2E origin: one derived base', () => {
  test('the origin specs answer CORS for is the origin the browser is sent to', ({ baseURL }) => {
    expect(baseURL, 'the config sets a baseURL').toBeTruthy();
    const page = new URL(baseURL!);
    expect(E2E_ORIGIN).toBe(page.origin);
    // What the config exported for the workers, global-setup and the web server.
    expect(new URL(process.env.E2E_BASE!).origin).toBe(E2E_ORIGIN);
    expect(new URL(process.env.PLAYWRIGHT_BASE_URL!).origin).toBe(E2E_ORIGIN);
    expect(process.env.E2E_PORT).toBe(page.port || (page.protocol === 'https:' ? '443' : '80'));
  });

  test('E2E_PORT and E2E_BASE resolve to one answer, and a disagreement is an error', () => {
    // Nothing set: CI's origin, unchanged.
    expect(resolveE2EBase({})).toEqual({ port: '3000', baseURL: 'http://localhost:3000', origin: 'http://localhost:3000' });
    // The port alone moves the origin with it (this was the gap).
    expect(resolveE2EBase({ E2E_PORT: '3201' })).toEqual({ port: '3201', baseURL: 'http://localhost:3201', origin: 'http://localhost:3201' });
    // The base alone names the port.
    expect(resolveE2EBase({ E2E_BASE: 'http://127.0.0.1:3417/' })).toEqual({ port: '3417', baseURL: 'http://127.0.0.1:3417', origin: 'http://127.0.0.1:3417' });
    expect(resolveE2EBase({ E2E_BASE: 'http://localhost' }).port).toBe('80');
    // Both, agreeing: the base wins the host.
    expect(resolveE2EBase({ E2E_PORT: '3201', E2E_BASE: 'http://127.0.0.1:3201' }).origin).toBe('http://127.0.0.1:3201');
    // Both, disagreeing: refuse, rather than serve one port and allow another.
    expect(() => resolveE2EBase({ E2E_PORT: '3201', E2E_BASE: 'http://localhost:3999' })).toThrow(/different ports/);
    expect(() => resolveE2EBase({ E2E_BASE: 'localhost:3201' })).toThrow(/http\(s\) URL|absolute URL/);
    expect(() => resolveE2EBase({ E2E_PORT: 'abc' })).toThrow(/port number/);

    // Exporting writes the one answer back, and leaves a preset PLAYWRIGHT_BASE_URL alone.
    const env: Record<string, string | undefined> = { E2E_PORT: '3201' };
    exportE2EBase(env);
    expect(env).toEqual({ E2E_PORT: '3201', E2E_BASE: 'http://localhost:3201', PLAYWRIGHT_BASE_URL: 'http://localhost:3201' });
    const preset: Record<string, string | undefined> = { PLAYWRIGHT_BASE_URL: 'http://localhost:9' };
    exportE2EBase(preset);
    expect(preset.PLAYWRIGHT_BASE_URL).toBe('http://localhost:9');
  });

  test('the helper specs import follows the environment, in a process of its own', () => {
    // In CI every origin is the default, so the first test compares :3000 with
    // :3000 and would pass on a helper that ignores the environment. Load the
    // real helper in a fresh process on another port, and on none.
    const webRoot = path.resolve(__dirname, '..', '..');
    const originWith = (vars: Record<string, string>) => {
      const env: NodeJS.ProcessEnv = { ...process.env, ...vars };
      for (const name of ['E2E_BASE', 'E2E_PORT', 'PLAYWRIGHT_BASE_URL', 'NODE_OPTIONS']) {
        if (!(name in vars)) delete env[name];
      }
      return execFileSync(
        process.execPath,
        ['--import', 'tsx', '-e', "console.log(require('./tests/e2e/helpers/e2e-origin.ts').E2E_ORIGIN)"],
        { cwd: webRoot, env, encoding: 'utf8', timeout: 30_000 },
      ).trim();
    };
    expect(originWith({ E2E_PORT: '3299' })).toBe('http://localhost:3299');
    expect(originWith({ E2E_BASE: 'http://127.0.0.1:3417' })).toBe('http://127.0.0.1:3417');
    expect(originWith({})).toBe('http://localhost:3000');
  });

  test('no spec, helper or fixture writes the web origin itself', () => {
    const dir = __dirname;
    const testsRoot = path.resolve(dir, '..');
    const files: string[] = [];
    const walk = (d: string) => {
      for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
        const full = path.join(d, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(ts|tsx|cjs|mjs|js)$/.test(entry.name)) files.push(full);
      }
    };
    // Specs and their helpers, and the fixtures specs import.
    walk(dir);
    walk(path.join(testsRoot, 'fixtures'));
    // Only this file, which names the patterns. The helper every spec imports
    // (helpers/e2e-origin.ts) is held to the rule too: it is one line that
    // calls the resolver, and a literal there would be invisible at the
    // default port, which is the only port CI runs.
    const exempt = new Set([__filename]);
    // A literal web origin on the default port (written out, or as a template
    // expression), any template-expression port after localhost (a spec's own
    // `const PORT = '3000'` reaches the origin that way; the specs' own servers
    // use 127.0.0.1:${port} and stay allowed), or a private read of the two
    // variables (member, optional member, index or destructuring).
    const literal = /(?:localhost|127\.0\.0\.1):(?:3000\b|\$\{\s*['"`]?3000\b)|localhost:\$\{/;
    const envRead = new RegExp(
      [
        String.raw`process\.env\??\.(?:E2E_BASE|E2E_PORT)\b`,
        String.raw`process\.env(?:\?\.)?\[\s*['"\`](?:E2E_BASE|E2E_PORT)['"\`]\s*\]`,
        String.raw`\{[^}]*\bE2E_(?:BASE|PORT)\b[^}]*\}\s*=\s*process\.env\b`,
      ].join('|'),
    );
    const offenders: string[] = [];
    for (const file of files) {
      if (exempt.has(file)) continue;
      let inBlock = false;
      fs.readFileSync(file, 'utf8').split('\n').forEach((line, index) => {
        const trimmed = line.trim();
        // Comments may show a command line; only code is held to the rule.
        if (inBlock) { if (trimmed.includes('*/')) inBlock = false; return; }
        if (trimmed.startsWith('/*')) { if (!trimmed.includes('*/')) inBlock = true; return; }
        if (trimmed.startsWith('//') || trimmed.startsWith('*')) return;
        if (literal.test(line) || envRead.test(line)) offenders.push(`${path.relative(testsRoot, file)}:${index + 1}: ${trimmed.slice(0, 120)}`);
      });
    }
    expect(files.length, 'the scan found the suite').toBeGreaterThan(50);
    expect(files, 'the helper every spec imports is scanned').toContain(path.join(dir, 'helpers', 'e2e-origin.ts'));
    expect(files.some((f) => f.startsWith(path.join(testsRoot, 'fixtures') + path.sep)), 'the fixtures are scanned').toBe(true);
    expect(offenders, 'use E2E_ORIGIN from tests/e2e/helpers/e2e-origin.ts (or the baseURL fixture) instead').toEqual([]);
  });
});
