/**
 * The addresses a brand holds are ours or Google's:
 *   - the web-font stylesheet is built on the server from the font NAMES
 *     (google-fonts.ts `brandFontsCssUrl`), for the organisation's brand and for
 *     a template's own kit; one sent in the body is not read;
 *   - a favicon or og:image is a copy in our storage, or null.
 *
 * The preview these tests adopt is the real scraper's answer to a small page,
 * so "same look as before" is measured against what the wizard sends.
 */
jest.mock('isomorphic-dompurify', () => ({
  __esModule: true,
  default: { sanitize: (raw: string) => String(raw) },
}));

const safeFetchMock = jest.fn();
jest.mock('./safe-fetch', () => ({
  ...jest.requireActual('./safe-fetch'),
  safeFetch: (...args: unknown[]) => safeFetchMock(...args),
}));

import { BrandingController } from './branding.controller';
import { BrandingScraperService } from './branding-scraper.service';
import { GOOGLE_FONTS, brandFontsCssUrl, buildGoogleFontsUrl, matchGoogleFont } from './google-fonts';
import { SupabaseStorageService } from '../storage/supabase-storage.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { BrandingRateLimiter } from './branding-rate-limiter';

const SITE = 'https://school.example';
const OTHER_SHEET = 'https://styles.example/brand.css';
const STORAGE_HOST = 'https://project.supabase.test';
const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);

/** A page that states its two fonts, a favicon and a share image. */
function page(headingFont: string, bodyFont: string): string {
  return `<!doctype html><html><head><title>Oak School</title>
    <meta property="og:site_name" content="Oak School">
    <meta property="og:image" content="${SITE}/share.png">
    <link rel="icon" href="${SITE}/favicon.png">
    <style>
      body { font-family: ${bodyFont}; color: #222; }
      h1, h2 { font-family: ${headingFont}; color: #14532d; }
      .btn-primary { background: #14532d; color: #fff; }
    </style></head><body><h1>Oak School</h1></body></html>`;
}

/** Serve the page; every other address answers `picture`. */
function serve(html: string, picture: () => Promise<unknown>) {
  safeFetchMock.mockImplementation(async (url: string) =>
    url === SITE
      ? { status: 200, body: Buffer.from(html, 'utf-8'), contentType: 'text/html', finalUrl: SITE, headers: {} }
      : picture(),
  );
}
const pictureOk = async () => ({ status: 200, body: PNG_BYTES, contentType: 'image/png', finalUrl: '', headers: {} });
const pictureFails = async () => { throw new Error('no answer'); };

/** The real storage service, with only the network write replaced. */
function storage(): SupabaseStorageService {
  const service = new SupabaseStorageService();
  jest
    .spyOn(service, 'uploadLogo')
    .mockImplementation(async (path: string) => `${STORAGE_HOST}/storage/v1/object/public/branding-logos/${path}`);
  return service;
}

function setup(templateRow: Record<string, unknown> | null = null) {
  const upsert = jest.fn(async ({ create, update }: any) => ({ ...create, ...update }));
  const templateUpdate = jest.fn(async ({ data }: any) => ({ id: 'tpl-1', name: 'Board', brandKit: data.brandKit, updatedAt: new Date() }));
  const tx = { template: { update: templateUpdate }, auditLog: { create: jest.fn(async () => ({})) } };
  const prisma = {
    client: {
      tenantBranding: { upsert, findUnique: jest.fn(async () => null) },
      auditLog: { create: jest.fn(async () => ({})) },
      template: { findFirst: jest.fn(async () => templateRow) },
      $transaction: jest.fn(async (fn: any) => fn(tx)),
    },
  } as unknown as PrismaService;
  const controller = new BrandingController(
    prisma,
    new BrandingScraperService(),
    { check: jest.fn() } as unknown as BrandingRateLimiter,
    storage(),
  );
  return { controller, upsert, templateUpdate };
}

const req = { user: { tenantId: 'tenant-1', id: 'user-1' } };
const TEMPLATE = { id: 'tpl-1', name: 'Board', isSystem: false, brandKit: null };

const envBefore = { url: process.env.SUPABASE_URL, key: process.env.SUPABASE_SERVICE_ROLE_KEY };
beforeAll(() => {
  process.env.SUPABASE_URL = STORAGE_HOST;
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'not-a-key';
});
afterAll(() => {
  if (envBefore.url === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = envBefore.url;
  if (envBefore.key === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY; else process.env.SUPABASE_SERVICE_ROLE_KEY = envBefore.key;
});
afterEach(() => {
  safeFetchMock.mockReset();
  jest.restoreAllMocks();
});

describe('brandFontsCssUrl', () => {
  it('builds one Google Fonts address for the pair', () => {
    expect(brandFontsCssUrl('Playfair Display', 'Open Sans')).toBe(
      'https://fonts.googleapis.com/css2?family=Playfair%20Display:wght@400;600;700&family=Open%20Sans:wght@400;500;600&display=swap',
    );
  });

  it('names a font used for both roles once', () => {
    expect(brandFontsCssUrl('Poppins', 'Poppins')).toBe(buildGoogleFontsUrl([{ name: 'Poppins', weights: [400, 600, 700] }]));
  });

  it('leaves out a font that is not in the catalog', () => {
    expect(brandFontsCssUrl('Proxima Nova', 'Lato')).toBe(buildGoogleFontsUrl([{ name: 'Lato', weights: [400, 500, 600] }]));
    expect(brandFontsCssUrl('Proxima Nova', 'Helvetica Neue')).toBeNull();
    expect(brandFontsCssUrl(null, undefined)).toBeNull();
  });

  it('finds every catalog font by its own name, so a stored name always builds its own sheet', () => {
    expect(GOOGLE_FONTS.filter((name) => matchGoogleFont(name) !== name)).toEqual([]);
  });
});

describe("the organisation's brand", () => {
  it('stores the same stylesheet the scan showed, in both columns', async () => {
    serve(page("'Playfair Display', serif", "'Open Sans', sans-serif"), pictureOk);
    const { controller, upsert } = setup();
    const preview = await new BrandingScraperService().scrape(SITE, 4000);
    expect(preview.fontsCssUrl).toBe(brandFontsCssUrl('Playfair Display', 'Open Sans'));

    await controller.adopt(req, preview as any);
    const { create, update } = upsert.mock.calls[0][0];
    for (const row of [create, update]) {
      expect(row.fontHeading).toBe('Playfair Display');
      expect(row.fontBody).toBe('Open Sans');
      expect(row.fontHeadingUrl).toBe(preview.fontsCssUrl);
      expect(row.fontBodyUrl).toBe(preview.fontsCssUrl);
    }
  });

  it('does not read a stylesheet address from the body', async () => {
    serve(page("'Playfair Display', serif", "'Open Sans', sans-serif"), pictureOk);
    const { controller, upsert } = setup();
    const preview = await new BrandingScraperService().scrape(SITE, 4000);

    await controller.adopt(req, { ...preview, fontsCssUrl: OTHER_SHEET } as any);
    const { create, update } = upsert.mock.calls[0][0];
    expect(JSON.stringify([create, update])).not.toContain('styles.example');
    expect(update.fontHeadingUrl).toBe(preview.fontsCssUrl);
  });

  it('stores no stylesheet when neither font is in the catalog', async () => {
    serve(page('Interphase, serif', 'Zephyrine, sans-serif'), pictureOk);
    const { controller, upsert } = setup();
    await controller.adopt(req, {
      sourceUrl: SITE,
      logos: [],
      palette: { primary: '#14532d' },
      fonts: { heading: { family: 'Zephyrine', googleFont: null, score: 1 }, body: null, all: [] },
      fontsCssUrl: OTHER_SHEET,
    } as any);
    const { create, update } = upsert.mock.calls[0][0];
    for (const row of [create, update]) {
      expect(row.fontHeading).toBe('Zephyrine');
      expect(row.fontHeadingUrl).toBeNull();
      expect(row.fontBodyUrl).toBeNull();
    }
  });
});

describe("a template's own brand kit", () => {
  it('builds the stylesheet from the names, whatever address the body carries', async () => {
    serve(page("'Playfair Display', serif", "'Open Sans', sans-serif"), pictureOk);
    const { controller, templateUpdate } = setup(TEMPLATE);
    const preview = await new BrandingScraperService().scrape(SITE, 4000);

    await controller.adoptTemplateBranding(req, 'tpl-1', { ...preview, fontsCssUrl: OTHER_SHEET } as any);
    const kit = templateUpdate.mock.calls[0][0].data.brandKit;
    expect(kit.fontHeadingUrl).toBe(preview.fontsCssUrl);
    expect(kit.fontBodyUrl).toBe(preview.fontsCssUrl);
    expect(JSON.stringify(kit)).not.toContain('styles.example');
  });

  it('keeps no address of a favicon it could not copy', async () => {
    safeFetchMock.mockImplementation(pictureFails);
    const { controller, templateUpdate } = setup(TEMPLATE);
    await controller.adoptTemplateBranding(req, 'tpl-1', {
      sourceUrl: SITE, logos: [], palette: { primary: '#14532d' }, favicon: `${SITE}/favicon.png`,
    } as any);
    expect(templateUpdate.mock.calls[0][0].data.brandKit.faviconUrl).toBeNull();
  });
});

describe('favicon and og:image', () => {
  const body = (over: Record<string, unknown>) =>
    ({ sourceUrl: SITE, logos: [], palette: { primary: '#14532d' }, ...over }) as any;

  it('are copies in our storage', async () => {
    safeFetchMock.mockImplementation(pictureOk);
    const { controller, upsert } = setup();
    await controller.adopt(req, body({ favicon: `${SITE}/favicon.png`, ogImage: `${SITE}/share.png` }));
    const { create, update } = upsert.mock.calls[0][0];
    for (const row of [create, update]) {
      expect(row.faviconUrl).toMatch(/^https:\/\/project\.supabase\.test\/.*\/branding\/tenant-1\/favicon-/);
      expect(row.ogImageUrl).toMatch(/^https:\/\/project\.supabase\.test\/.*\/branding\/tenant-1\/og-image-/);
    }
  });

  it('are null when they cannot be copied, on a new row and on an existing one', async () => {
    safeFetchMock.mockImplementation(pictureFails);
    const { controller, upsert } = setup();
    await controller.adopt(req, body({ favicon: `${SITE}/favicon.png`, ogImage: `${SITE}/share.png` }));
    const { create, update } = upsert.mock.calls[0][0];
    for (const row of [create, update]) {
      // null, not undefined: the picture of the brand before this one goes too.
      expect(row.faviconUrl).toBeNull();
      expect(row.ogImageUrl).toBeNull();
    }
  });

  it('stay when the address is the copy we already host and the fetch fails', async () => {
    // Settings > Brand sends the stored row back on every re-adopt.
    safeFetchMock.mockImplementation(pictureFails);
    const own = `${STORAGE_HOST}/storage/v1/object/public/branding-logos/branding/tenant-1/favicon-0123456789ab.png`;
    const { controller, upsert } = setup();
    await controller.adopt(req, body({ favicon: own }));
    expect(upsert.mock.calls[0][0].update.faviconUrl).toBe(own);
  });

  it.each([
    ['the same path on another host', 'https://elsewhere.example/storage/v1/object/public/branding-logos/branding/tenant-1/favicon-1.png'],
    ["another organisation's copy", `${STORAGE_HOST}/storage/v1/object/public/branding-logos/branding/tenant-2/favicon-1.png`],
    ['a bucket that is not public', `${STORAGE_HOST}/storage/v1/object/public/floor-plans/branding/tenant-1/favicon-1.png`],
    ['a path that climbs out of the folder', `${STORAGE_HOST}/storage/v1/object/public/branding-logos/branding/tenant-1/../tenant-2/favicon-1.png`],
    ['text that is not an address', 'favicon'],
  ])('are not kept for %s', async (_what, favicon) => {
    safeFetchMock.mockImplementation(pictureFails);
    const { controller, upsert } = setup();
    await controller.adopt(req, body({ favicon }));
    expect(upsert.mock.calls[0][0].update.faviconUrl).toBeNull();
  });

  it('are left alone by an adopt that does not mention them', async () => {
    const { controller, upsert } = setup();
    await controller.adopt(req, body({}));
    const { create, update } = upsert.mock.calls[0][0];
    expect(update.faviconUrl).toBeUndefined();
    expect(update.ogImageUrl).toBeUndefined();
    expect(create.faviconUrl).toBeNull();
    expect(create.ogImageUrl).toBeNull();
  });
});

describe('the public by-slug answer', () => {
  /** Every TenantBranding column, so a new one has to be decided on here. */
  const FULL_ROW = {
    id: 'b-1', tenantId: 'tenant-1', displayName: 'Oak School', tagline: 'Learn',
    logoUrl: `${STORAGE_HOST}/logo.png`, logoSvgInline: '<svg/>', faviconUrl: `${STORAGE_HOST}/f.png`, ogImageUrl: `${STORAGE_HOST}/o.png`,
    palette: { primary: '#14532d' }, fontHeading: 'Lato', fontBody: 'Lato', fontHeadingUrl: 'x', fontBodyUrl: 'x',
    heroImages: [{ url: `${SITE}/hero.jpg` }], sourceUrl: SITE, scrapedAt: new Date(0), confidenceScores: { logo: 1 }, rawSnapshot: { page: 'x' },
    brandVoice: 'Warm and short.', appearanceMode: 'neutral', createdAt: new Date(0), updatedAt: new Date(0),
  };
  const PUBLIC = [
    'appearanceMode', 'displayName', 'faviconUrl', 'fontBody', 'fontBodyUrl', 'fontHeading',
    'fontHeadingUrl', 'logoSvgInline', 'logoUrl', 'ogImageUrl', 'palette', 'tagline',
  ];

  function ask(branding: Record<string, unknown> | null) {
    const findUnique = jest.fn(async () => (branding ? { branding } : null));
    const controller = new BrandingController(
      { client: { tenant: { findUnique } } } as unknown as PrismaService,
      {} as never,
      {} as never,
      {} as never,
    );
    return { findUnique, answer: controller.publicBySlug({ params: { slug: 'oak-school' } }) as Promise<any> };
  }

  it('is exactly the fixed list of fields, whatever the row holds', async () => {
    const { answer } = ask(FULL_ROW);
    const out = await answer;
    expect(Object.keys(out).sort()).toEqual(PUBLIC);
    expect(out.displayName).toBe('Oak School');
    expect(out.palette).toEqual({ primary: '#14532d' });
    expect(out.appearanceMode).toBe('neutral');
  });

  it('asks the database for those fields only', async () => {
    const { answer, findUnique } = ask(FULL_ROW);
    await answer;
    const args = (findUnique.mock.calls[0] as any[])[0];
    expect(Object.keys(args.select.branding.select).sort()).toEqual(PUBLIC);
  });

  it('is null for an organisation with no brand', async () => {
    await expect(ask(null).answer).resolves.toBeNull();
  });
});
