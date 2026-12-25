import * as fs from 'fs';
import * as path from 'path';
import {
  REMOTE_OK_CORE_JS,
  buildSpatialNavShim,
  resolveParentOrigins,
  VOSNAV_COMMANDS,
  VOSNAV_NS,
  OPAQUE_STORAGE_POLYFILL,
} from './spatial-nav-shim';

/**
 * INJ-001a (2026-08-02) — the spatial-nav shim moved server-side so the
 * WEBPAGE proxy iframe could be sandboxed WITHOUT `allow-same-origin`
 * (which killed the old `iframe.contentWindow.eval(SHIM_JS)` injector).
 *
 * These specs pin the properties that make the replacement safe. The
 * behavioural half (does an `arm`/`down` actually move focus, is a bad source
 * rejected) lives in
 * apps/web/src/components/widgets/__tests__/spatial-nav-protocol.test.ts,
 * which executes THIS shim inside jsdom.
 */
describe('resolveParentOrigins', () => {
  it('normalises and de-dupes ALLOWED_ORIGINS entries', () => {
    expect(
      resolveParentOrigins(
        'https://app.example.com/, https://app.example.com , https://b.example.com',
      ),
    ).toEqual(['https://app.example.com', 'https://b.example.com']);
  });

  it('drops malformed entries instead of throwing at request time', () => {
    expect(resolveParentOrigins('not a url, https://ok.example.com')).toEqual([
      'https://ok.example.com',
    ]);
  });

  it('falls back to the local dev origins when ALLOWED_ORIGINS is unset/empty', () => {
    expect(resolveParentOrigins('')).toEqual([
      'http://localhost:3000',
      'http://127.0.0.1:3000',
    ]);
  });

  it('never returns an empty allowlist (an empty list would silently disable nav)', () => {
    expect(
      resolveParentOrigins('garbage, also-garbage').length,
    ).toBeGreaterThan(0);
  });
});

describe('buildSpatialNavShim', () => {
  const shim = buildSpatialNavShim(['https://app.example.com']);

  it('bakes the server-controlled allowlist in, not anything request-derived', () => {
    expect(shim).toContain('"https://app.example.com"');
  });

  it('contains NO code-execution primitive — the channel can never carry code', () => {
    // A command payload is a bare enum string; there is deliberately no path
    // from a message to script execution. If any of these ever appear here,
    // the postMessage channel has become an RCE surface.
    expect(shim).not.toMatch(/\beval\s*\(/);
    expect(shim).not.toMatch(/new\s+Function\s*\(/);
    expect(shim).not.toMatch(/\bdocument\.write\b/);
    expect(shim).not.toMatch(/\.innerHTML\s*=/);
    expect(shim).not.toMatch(/setTimeout\s*\(\s*["']/);
  });

  it('checks BOTH the message source and the origin allowlist', () => {
    expect(shim).toContain('e.source!==window.parent');
    expect(shim).toContain('PARENTS.indexOf(e.origin)===-1');
  });

  it('gates on the versioned namespace and the fixed command enum', () => {
    expect(shim).toContain(`var NS=${JSON.stringify(VOSNAV_NS)}`);
    expect(shim).toContain('d.vosnav!==NS');
    expect(shim).toContain('CMDS.indexOf(cmd)===-1');
    for (const cmd of VOSNAV_COMMANDS) expect(shim).toContain(`"${cmd}"`);
  });

  it('installs INERT — no focus stealing until an allowlisted parent arms it', () => {
    // The 2026-06-08 "every menu click needs two clicks" fire was the shim
    // auto-focusing inside dashboard preview iframes. The MutationObserver and
    // the initial focus timer must both live inside arm().
    const armBody = shim.slice(
      shim.indexOf('function arm()'),
      shim.indexOf('function disarm()'),
    );
    expect(armBody).toContain('MutationObserver');
    expect(armBody).toContain('focusFirstIfIdle');
    // and the keydown handler must be a no-op while disarmed
    expect(shim).toContain(
      "document.addEventListener('keydown',function(e){if(!armed)return;",
    );
  });

  it('is ES5 / Chromium-83 safe (Taurus LED controllers)', () => {
    expect(shim).not.toMatch(/=>/);
    expect(shim).not.toMatch(/\b(const|let)\s/);
    expect(shim).not.toMatch(/`/);
    expect(shim).not.toMatch(/\?\./);
    expect(shim).not.toMatch(/\.includes\(/);
  });

  it('cannot break out of the <script> element it is embedded in', () => {
    expect(shim.slice(8, -9)).not.toMatch(/<\/script/i);
  });
});

describe('OPAQUE_STORAGE_POLYFILL', () => {
  it('only installs a shim when real storage is unavailable', () => {
    // A null-origin document throws SecurityError on localStorage; the probe
    // + try/catch means a normal same-origin document keeps REAL storage.
    expect(OPAQUE_STORAGE_POLYFILL).toContain('__vos_probe');
    expect(OPAQUE_STORAGE_POLYFILL).toContain('if(ok)return;');
  });

  it('is ES5 safe', () => {
    expect(OPAQUE_STORAGE_POLYFILL).not.toMatch(/=>/);
    expect(OPAQUE_STORAGE_POLYFILL).not.toMatch(/\b(const|let)\s/);
  });
});

describe('the remote OK core — one behaviour in both shims', () => {
  const BEGIN = '/*VOS-REMOTE-OK-CORE:BEGIN*/';
  const END = '/*VOS-REMOTE-OK-CORE:END*/';
  const KT = path.resolve(
    __dirname,
    '../../../player/app/src/main/java/com/educms/player/SpatialNavigation.kt',
  );
  const body = (src: string) =>
    src
      .slice(src.indexOf(BEGIN) + BEGIN.length, src.indexOf(END))
      .split('\n')
      .map((l) => l.trim());

  it('the APK overlay shim carries the same core, line for line', () => {
    const kt = fs.readFileSync(KT, 'utf8');
    expect(kt.split(BEGIN).length).toBe(2);
    expect(body(kt)).toEqual(body(REMOTE_OK_CORE_JS));
  });

  it('the proxy shim carries the core once and installs it gated on arm', () => {
    const shim = buildSpatialNavShim(['https://app.example.com']);
    expect(shim.split(BEGIN).length).toBe(2);
    expect(shim).toContain('vosOk.install(function(){return armed;});');
  });

  it('the in-frame key listener never cancels or clicks an OK on a focused control', () => {
    const shim = buildSpatialNavShim(['https://app.example.com']);
    const listener = shim.slice(
      shim.indexOf("document.addEventListener('keydown'"),
      shim.indexOf("window.addEventListener('message'"),
    );
    const okArm = listener.slice(listener.indexOf('vosOk.okCode(e)'));
    // preventDefault only on the "nothing focused" arm, never a click.
    expect(okArm).toContain(
      'if(!ae||ae===document.body||ae===document.documentElement)',
    );
    expect(okArm).not.toContain('.click(');
  });

  it('is ES5 and holds nothing a Kotlin raw string or a template would mangle', () => {
    expect(REMOTE_OK_CORE_JS).not.toMatch(/=>/);
    expect(REMOTE_OK_CORE_JS).not.toMatch(/\$/);
    expect(REMOTE_OK_CORE_JS).not.toMatch(/`/);
    expect(REMOTE_OK_CORE_JS).not.toMatch(/"""/);
    expect(REMOTE_OK_CORE_JS).not.toMatch(/<\/script/i);
  });

  it("accepts the same OK keys as the player's own isRemoteOkKey", () => {
    // eslint-disable-next-line @typescript-eslint/no-implied-eval, @typescript-eslint/no-unsafe-call
    const vosOk = new Function(REMOTE_OK_CORE_JS + '\nreturn vosOk;')() as {
      okCode: (e: object) => number;
    };
    const ok = [
      { key: 'Enter' },
      { key: 'NumpadEnter' },
      { key: 'Select' },
      { key: 'Accept' },
      { key: ' ' },
      { key: 'Spacebar' },
      { key: 'Enter', keyCode: 23 },
      { key: 'Unidentified', keyCode: 23 },
      { keyCode: 13 },
      { key: 'Unidentified', keyCode: 66 },
    ];
    const notOk = [
      { key: 'ArrowUp' },
      { key: 'Escape' },
      { key: 'a' },
      { key: 'Unidentified', keyCode: 4 },
      { keyCode: 32 },
    ];
    for (const e of ok) expect(vosOk.okCode(e)).toBeGreaterThan(0);
    for (const e of notOk) expect(vosOk.okCode(e)).toBe(0);
  });
});
