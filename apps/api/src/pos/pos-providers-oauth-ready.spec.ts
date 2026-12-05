/**
 * GET /pos/providers tells the tile whether a self-serve sign-in can really
 * happen on this deploy (2026-12-05). The tile used to badge every DIRECT
 * OAuth provider "Set up yourself" even when the deploy had no OAuth app for
 * it, so the customer met an error after clicking. `oauthConfigured` mirrors
 * the authorize route's own check; `oauthSandbox` says Square / Clover are
 * pointed at the provider's test environment.
 */
import { PosService } from './pos.service';

const ENV_KEYS = [
  'SQUARE_CLIENT_ID', 'SQUARE_CLIENT_SECRET', 'SQUARE_ENV',
  'CLOVER_CLIENT_ID', 'CLOVER_CLIENT_SECRET', 'CLOVER_ENV',
  'SHOPIFY_CLIENT_ID', 'SHOPIFY_CLIENT_SECRET',
  'LIGHTSPEED_CLIENT_ID', 'LIGHTSPEED_CLIENT_SECRET',
];

describe('PosService.listProviders — self-serve readiness', () => {
  const saved: Record<string, string | undefined> = {};
  beforeEach(() => {
    for (const k of ENV_KEYS) { saved[k] = process.env[k]; delete process.env[k]; }
  });
  afterEach(() => {
    for (const k of ENV_KEYS) {
      if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
    }
  });

  const list = () => {
    const svc = new PosService({} as any, {} as any);
    return Object.fromEntries(svc.listProviders().map((p: any) => [p.id, p]));
  };

  it('marks a self-serve OAuth provider without client credentials as not configured', () => {
    const byId = list();
    expect(byId.square.oauthConfigured).toBe(false);
    expect(byId.clover.oauthConfigured).toBe(false);
    expect(byId['shopify-pos'].oauthConfigured).toBe(false);
    expect(byId['lightspeed-retail'].oauthConfigured).toBe(false);
  });

  it('marks it configured once both client variables are set, and live only on production', () => {
    process.env.SQUARE_CLIENT_ID = 'id';
    process.env.SQUARE_CLIENT_SECRET = 'secret';
    expect(list().square).toMatchObject({ oauthConfigured: true, oauthSandbox: true });
    process.env.SQUARE_ENV = 'production';
    expect(list().square).toMatchObject({ oauthConfigured: true, oauthSandbox: false });
  });

  it('a client id alone is not configured', () => {
    process.env.CLOVER_CLIENT_ID = 'id';
    expect(list().clover.oauthConfigured).toBe(false);
  });

  it('carries no readiness flags on providers that do not sign in through OAuth here', () => {
    const byId = list();
    for (const id of ['toast', 'custom-webhook', 'aloha-ncr', 'mindbody']) {
      expect(byId[id]).toBeDefined();
      expect(byId[id]).not.toHaveProperty('oauthConfigured');
      expect(byId[id]).not.toHaveProperty('oauthSandbox');
    }
    // Shopify / Lightspeed have no sandbox switch.
    expect(byId['shopify-pos'].oauthSandbox).toBeUndefined();
  });
});
