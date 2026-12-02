/**
 * The ONE web origin of an apps/web E2E run.
 *
 * Three things have to name the same origin, or a run fails for a reason that
 * is not the code under test:
 *   1. where the prebuilt server listens   (`E2E_PORT`, read by e2e-webserver.cjs)
 *   2. where the browser goes              (Playwright `baseURL`, global-setup's `PLAYWRIGHT_BASE_URL`)
 *   3. the origin a mocked API answers CORS for (`Access-Control-Allow-Origin`,
 *      which a credentialed request compares to the page origin exactly)
 *
 * Until 2026-11-27 they were resolved separately: `E2E_PORT` moved 1 and 2,
 * while 3 came from `E2E_BASE || 'http://localhost:3000'` (or a literal) in
 * each spec. `E2E_PORT=3201` alone therefore served and browsed :3201 while
 * the mocks allowed :3000, the browser refused every mocked response, and
 * specs such as the builder happy path went red with "can't reach the server".
 *
 * Now both variables resolve here, once:
 *   - neither set          → http://localhost:3000   (CI; unchanged)
 *   - `E2E_PORT=3201`      → http://localhost:3201
 *   - `E2E_BASE=http://…`  → that URL; the port is read from it
 *   - both, same port      → `E2E_BASE` (so 127.0.0.1 vs localhost is the caller's choice)
 *   - both, different port → an error: the run could not have agreed with itself
 *
 * playwright.config.ts exports the result back into the environment
 * (`E2E_BASE`, `E2E_PORT`, `PLAYWRIGHT_BASE_URL`), so workers, global-setup and
 * the web server all read the same answer. Specs take the origin from
 * `tests/e2e/helpers/e2e-origin.ts`; `e2e-origin-contract.spec.ts` fails the
 * suite when a spec goes back to a literal.
 */
export const DEFAULT_E2E_PORT = '3000';

export interface E2EBase {
  /** Port the prebuilt server listens on (`next start -p`). */
  port: string;
  /** Playwright `baseURL`, as given (no trailing slash). */
  baseURL: string;
  /** `scheme://host:port` of `baseURL`: what a page reports as its origin. */
  origin: string;
}

type Env = Record<string, string | undefined>;

function portOf(url: URL): string {
  return url.port || (url.protocol === 'https:' ? '443' : '80');
}

export function resolveE2EBase(env: Env = process.env): E2EBase {
  const explicitPort = (env.E2E_PORT || '').trim();
  const explicitBase = (env.E2E_BASE || '').trim();

  if (explicitPort && !/^\d{1,5}$/.test(explicitPort)) {
    throw new Error(`[e2e-base] E2E_PORT must be a port number, got "${explicitPort}".`);
  }

  if (!explicitBase) {
    const port = explicitPort || DEFAULT_E2E_PORT;
    const baseURL = `http://localhost:${port}`;
    return { port, baseURL, origin: baseURL };
  }

  let url: URL;
  try {
    url = new URL(explicitBase);
  } catch {
    throw new Error(`[e2e-base] E2E_BASE must be an absolute URL such as http://localhost:3201, got "${explicitBase}".`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`[e2e-base] E2E_BASE must be an http(s) URL, got "${explicitBase}".`);
  }
  const port = portOf(url);
  if (explicitPort && explicitPort !== port) {
    throw new Error(
      `[e2e-base] E2E_PORT=${explicitPort} and E2E_BASE=${explicitBase} name different ports. ` +
        'The server would listen on one and the mocked API would answer CORS for the other. ' +
        'Set only one of them (E2E_PORT is enough for a local run), or make them agree.',
    );
  }
  return { port, baseURL: explicitBase.replace(/\/+$/, ''), origin: url.origin };
}

/**
 * Resolve, then write the answer back so every process of the run reads it.
 * `PLAYWRIGHT_BASE_URL` keeps its "only if unset" rule from before.
 */
export function exportE2EBase(env: Env = process.env): E2EBase {
  const resolved = resolveE2EBase(env);
  env.E2E_PORT = resolved.port;
  env.E2E_BASE = resolved.baseURL;
  env.PLAYWRIGHT_BASE_URL ||= resolved.baseURL;
  return resolved;
}
