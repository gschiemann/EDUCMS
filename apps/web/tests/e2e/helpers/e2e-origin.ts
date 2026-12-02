/**
 * The web origin of this run, for specs: the origin the page is served from
 * and therefore the only value a credentialed mocked API response may put in
 * `Access-Control-Allow-Origin`.
 *
 * Resolved once in tests/e2e-base.ts from `E2E_BASE` / `E2E_PORT` (default
 * http://localhost:3000) and exported to the workers by playwright.config.ts.
 * Do not write the port in a spec: `E2E_PORT=3201` then serves :3201 while the
 * mock allows :3000, and the browser refuses every mocked response.
 * `e2e-origin-contract.spec.ts` fails the suite on a literal.
 */
import { resolveE2EBase } from '../../e2e-base';

export const E2E_ORIGIN: string = resolveE2EBase().origin;
