/**
 * resolveConciergeConnections (2026-12-05): discover's business-system candidates become a
 * tenant-scoped "connect" link when the API says they are connectable, else an honest no-link entry.
 */
import { resolveConciergeConnections } from '../concierge-map';

const c = (id: string, category: string, status: 'AVAILABLE' | 'COMING_SOON', connectHref: string | null, name = id) => ({
  id, name, category, status, connectHref,
});

describe('resolveConciergeConnections', () => {
  it("POS: links to the POS page with that provider's connect form, mapping catalog ids", () => {
    const out = resolveConciergeConnections(
      [c('lightspeed', 'pos', 'AVAILABLE', '/settings/pos', 'Lightspeed'), c('shopify', 'pos', 'AVAILABLE', '/settings/pos', 'Shopify')],
      'taco',
    );
    expect(out).toEqual([
      { id: 'lightspeed', name: 'Lightspeed', href: '/taco/settings/pos?connect=lightspeed-retail' },
      { id: 'shopify', name: 'Shopify', href: '/taco/settings/pos?connect=shopify-pos' },
    ]);
  });

  it('SIS: Clever links to its settings page', () => {
    expect(resolveConciergeConnections([c('clever', 'sis', 'AVAILABLE', '/settings/integrations/clever', 'Clever')], 'lincoln')).toEqual([
      { id: 'clever', name: 'Clever', href: '/lincoln/settings/integrations/clever' },
    ]);
  });

  it('giving, reservations, sports data, class booking and NFHS with no connector: listed, no link', () => {
    const out = resolveConciergeConnections(
      [
        c('tithely', 'giving', 'COMING_SOON', null),
        c('opentable', 'reservations', 'COMING_SOON', null),
        c('maxpreps', 'sports-data', 'COMING_SOON', null),
        c('mindbody', 'fitness', 'COMING_SOON', null),
        c('nfhs', 'streaming', 'COMING_SOON', null),
      ],
      'x',
    );
    expect(out.map((o) => o.id)).toEqual(['tithely', 'opentable', 'maxpreps', 'mindbody', 'nfhs']);
    expect(out.every((o) => o.href === null)).toBe(true);
  });

  it('skips App Library content and other categories; connectable entries come first', () => {
    const out = resolveConciergeConnections(
      [
        c('youtube', 'streaming', 'AVAILABLE', '/templates'),
        c('mailchimp', 'email', 'COMING_SOON', null),
        c('resy', 'reservations', 'COMING_SOON', null),
        c('square', 'pos', 'AVAILABLE', '/settings/pos'),
      ],
      'x',
    );
    expect(out.map((o) => o.id)).toEqual(['square', 'resy']);
  });

  it('never links without an organisation to scope it to, or to a non-settings route', () => {
    expect(resolveConciergeConnections([c('square', 'pos', 'AVAILABLE', '/settings/pos')], null)[0].href).toBeNull();
    expect(resolveConciergeConnections([c('square', 'pos', 'AVAILABLE', 'https://evil.example')], 'x')[0].href).toBeNull();
  });
});
