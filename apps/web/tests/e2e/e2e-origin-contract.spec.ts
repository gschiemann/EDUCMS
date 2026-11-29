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

  test('no spec or helper writes the web origin itself', () => {
    const dir = __dirname;
    const files: string[] = [];
    const walk = (d: string) => {
      for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
        const full = path.join(d, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(ts|tsx|cjs|mjs|js)$/.test(entry.name)) files.push(full);
      }
    };
    walk(dir);
    // The file that resolves the origin for specs, and this one (which names the patterns).
    const exempt = new Set([path.join(dir, 'helpers', 'e2e-origin.ts'), __filename]);
    // A literal web origin on the default port, or a private read of the two variables.
    const literal = /(?:localhost|127\.0\.0\.1):3000\b/;
    const envRead = /process\.env\.(?:E2E_BASE|E2E_PORT)\b|process\.env\[['"](?:E2E_BASE|E2E_PORT)['"]\]/;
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
        if (literal.test(line) || envRead.test(line)) offenders.push(`${path.relative(dir, file)}:${index + 1}: ${trimmed.slice(0, 120)}`);
      });
    }
    expect(files.length, 'the scan found the suite').toBeGreaterThan(50);
    expect(offenders, 'use E2E_ORIGIN from tests/e2e/helpers/e2e-origin.ts (or the baseURL fixture) instead').toEqual([]);
  });
});
