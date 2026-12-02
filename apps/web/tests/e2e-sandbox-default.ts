/**
 * Side-effect module for playwright.sandbox.config.ts: the sandbox stack's web
 * dev server is on :3100, not the prebuilt server's :3000. Imported BEFORE
 * playwright.config.ts so the base config resolves that as the run's origin
 * (tests/e2e-base.ts). An explicit E2E_BASE or E2E_PORT wins.
 */
if (!process.env.E2E_BASE && !process.env.E2E_PORT) {
  process.env.E2E_BASE = 'http://localhost:3100';
}

export {};
