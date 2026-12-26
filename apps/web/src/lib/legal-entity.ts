/**
 * ONE place for the facts the public legal pages (/terms, /privacy, /dpa,
 * /ferpa, /coppa, /terms/eula) state about the company itself.
 *
 * Every page reads the legal entity name and mailing address from here, so
 * changing the strings below updates every document at once. Do not hard-code
 * the entity or address into a page.
 *
 * The contact addresses: privacy@, security@ and support@ are forwarded
 * (Forward Email, 2026-10-10). There is no legal@ mailbox, so legal notices
 * go to support@ (2026-10-22) — never name an address that is not forwarded.
 *
 * Nothing here is legal advice; the documents need attorney review.
 */

export const LEGAL_ENTITY = {
  /**
   * The contracting legal entity. Owner rule (2026-10-11): customers see
   * "VenueOS" everywhere; this name appears ONCE per legal document, in the
   * clause that names the parties (required for an enforceable contract and
   * for identifying the data controller). Never in footers, emails, invoices
   * or contact blocks.
   */
  companyLegalName: 'Twin Oaks Farm & Tech LLC',
  /** Postal address for legal notices. */
  mailingAddress: '7575 State Highway 134 E., Columbia, AL 36319',
  /** The product / brand name used throughout the documents. */
  productName: 'VenueOS',
} as const;

/**
 * The state whose law governs the Terms of Service AND the EULA, and whose
 * courts hear disputes: the state where the company is organized
 * (owner decision, 2026-10-11). ONE source for both documents — never write a
 * state name into either page. Public schools, districts, universities and
 * other government customers get the public-entity exception written next to
 * it on each page.
 */
export const GOVERNING_STATE = 'Alabama';

export const LEGAL_CONTACTS = {
  // Legal notices (/terms, /terms/eula). legal@ is not a forwarded alias —
  // support@ is, so notices sent here reach a person (2026-10-22).
  legal: 'support@venue-os.app',
  privacy: 'privacy@venue-os.app',
  security: 'security@venue-os.app',
  support: 'support@venue-os.app',
  // sales@ and billing@ are not proven to be forwarded (2026-12-24), so quotes and
  // renewals go to the address that reaches a person.
  sales: 'support@venue-os.app',
} as const;

/** Shown as "Last updated" on /terms, /privacy, /ferpa, /coppa and /terms/eula. */
export const LEGAL_LAST_UPDATED = 'October 22, 2026';

/** Shown as "Last updated" on /dpa, whose Annex B changes on its own. Never older than the date above. */
export const DPA_LAST_UPDATED = 'December 25, 2026';

export interface Subprocessor {
  name: string;
  purpose: string;
  /** Where the data is processed or stored. */
  location: string;
  /** When the provider receives Customer Data. */
  when: string;
}

/**
 * The providers that process Customer Data on our behalf. Each entry was
 * checked against the code / env names on 2026-10-11, and re-checked on
 * 2026-10-29 (weather requests are proxied through our API to MET Norway /
 * the U.S. National Weather Service; no screen IP geolocation) (see
 * docs/research/2026-10-11-greg-decisions/02-legal-api-docs.md for the
 * evidence). 2026-12-25: added Google Fonts, website pictures, map pictures,
 * and the ZIP code and news services; `outside-hosts.test.ts` names the code
 * that calls each. Add a provider here BEFORE it receives customer data.
 */
export const SUBPROCESSORS: readonly Subprocessor[] = [
  {
    name: 'Supabase (on Amazon Web Services)',
    purpose: 'Database and file storage for accounts, settings and uploaded content',
    location: 'United States (US East)',
    when: 'Always',
  },
  {
    name: 'Railway',
    purpose: 'Application service hosting and real-time messaging to screens',
    location: 'United States (US West)',
    when: 'Always',
  },
  {
    name: 'Vercel',
    purpose: 'Web dashboard and screen-player application hosting and delivery',
    location: 'Global edge network',
    when: 'Always',
  },
  {
    name: 'GitHub',
    purpose: 'Storage of encrypted database backups',
    location: 'United States',
    when: 'Always (encrypted backups only)',
  },
  {
    name: 'Resend',
    purpose: 'Transactional email (sign-in codes, invitations, notifications)',
    location: 'United States',
    when: 'Always',
  },
  {
    name: 'Forward Email',
    purpose:
      'Inbound email forwarding for support@venue-os.app and security@venue-os.app, including the content of messages sent to those addresses',
    location: 'United States / European Union',
    when: 'When someone emails a VenueOS support or security address',
  },
  {
    name: 'Sentry',
    purpose: 'Error monitoring, with sensitive values removed before sending',
    location: 'United States',
    when: 'Always',
  },
  {
    name: 'Stripe',
    purpose: 'Subscription billing and card payments on Stripe-hosted pages',
    location: 'United States',
    when: 'When the Customer pays by card',
  },
  {
    name: 'OpenAI, Google (Gemini) and Anthropic',
    purpose: 'AI features such as generating designs, copy and image descriptions',
    location: 'United States',
    when: 'Only when an AI feature is used with VenueOS-provided AI',
  },
  {
    name: 'Google Maps Platform',
    purpose: 'Address lookup when setting a location, and the Google Reviews app',
    location: 'United States',
    when: 'When an address is looked up or the Reviews app is used',
  },
  {
    name: 'OpenStreetMap Foundation (Nominatim)',
    purpose: 'Address lookup and weather location lookup',
    location: 'European Union / United Kingdom',
    when: 'When a weather location is resolved, or the primary address lookup is unavailable',
  },
  {
    name: 'OpenStreetMap Foundation (map pictures)',
    purpose:
      'Map pictures on the dashboard, requested directly by the browser, which sends its IP address and the map area and zoom level being viewed',
    location: 'Global',
    when: 'When someone opens a map of screens or locations in the dashboard',
  },
  {
    name: 'U.S. Census Bureau Geocoder',
    purpose: 'Fallback address lookup (the address being looked up only)',
    location: 'United States',
    when: 'Only when the primary address lookup cannot find an address',
  },
  {
    name: 'Norwegian Meteorological Institute (MET Norway)',
    purpose: 'Current-hour weather forecasts using the configured coordinates, requested through our API',
    location: 'Norway',
    when: 'When a widget has a weather location configured',
  },
  {
    name: 'U.S. National Weather Service',
    purpose: 'U.S. multi-day weather outlook using the configured coordinates, requested through our API',
    location: 'United States',
    when: 'When a U.S. forecast outlook widget is configured',
  },
  {
    name: 'Zippopotam.us and the GDELT Project',
    purpose:
      'Finding the town for a ZIP code (Zippopotam.us, the ZIP code only) and news search (GDELT, the town and the chosen news websites), requested through our API',
    location: 'Global',
    when: 'When a news widget is used; the ZIP code or town only for local news',
  },
  {
    name: 'Google Fonts',
    purpose:
      'Web fonts for designs and brand fonts, requested directly by the screen or browser, which sends its IP address and the names of the fonts',
    location: 'Global',
    when: 'When a design or brand that uses these fonts is shown on a screen or in the dashboard',
  },
  {
    name: 'WordPress.com (website pictures)',
    purpose:
      'Preview pictures of websites added as content, requested directly by the browser, which sends its IP address and the web address of the website',
    location: 'Global',
    when: 'When the dashboard shows a preview of a website the Customer added',
  },
  {
    name: 'Pexels',
    purpose: 'Stock-photo search for AI-designed boards (search words only)',
    location: 'Global',
    when: 'Only when an AI board design looks for a stock photo',
  },
  {
    name: 'Meta Platforms (Instagram, Facebook)',
    purpose: 'Displaying posts from accounts the Customer connects',
    location: 'United States',
    when: 'Only when the Customer connects an Instagram or Facebook account',
  },
];
