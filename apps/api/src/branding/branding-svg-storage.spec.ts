/**
 * Storage-layer regression test for task #223 (the Domino's SVG-rasterization
 * bug) — round 2.
 *
 * The vector-preservation LOGIC (select-vector-logo.ts) was fixed and tested
 * in `branding-adopt-vector.spec.ts` on 2026-06-27 (a0048255). But a month
 * EARLIER (2026-05-29, e9cd7a2a), `image/svg+xml` was removed from the
 * general Supabase `assets` bucket's `allowedMimeTypes` as a stored-XSS
 * hardening for the media library's presign-upload path. Nobody noticed that
 * BrandingController's logo rehost ALSO wrote to that same bucket with
 * `image/svg+xml` — so every branding SVG upload started failing server-side
 * with Supabase's "mime type not allowed" and silently fell through to the
 * raster fallback (og:image / favicon). A logo scraped as a crisp SVG
 * (Domino's) still came out rasterized/blurry on adopt, DESPITE the
 * vector-preservation logic picking the right candidate — the bug moved one
 * layer down, from "which candidate do we pick" to "can we actually store
 * what we picked."
 *
 * Fix: give branding logos their own bucket (`branding-logos`, task #223)
 * that allows image/svg+xml — safe because that bucket is written ONLY by
 * server-mediated `storage.uploadLogo()` calls (never a presigned direct
 * browser→Supabase upload), so the stored-XSS threat model the media-library
 * hardening was defending against doesn't apply here.
 *
 * These tests exercise BrandingController.adopt() / manualAdopt() end-to-end
 * (real class, mocked collaborators) and assert:
 *   1. An inline-SVG adopt calls storage.uploadLogo (the SVG-capable bucket),
 *      NEVER storage.upload (the SVG-incapable general bucket), with
 *      content-type image/svg+xml.
 *   2. The persisted TenantBranding row's logoUrl is a `.svg` path — proof
 *      the SVG source survived adopt AS an SVG, not a rasterized fallback.
 *   3. The vector-preservation fallback path (rejected/unpinned SVG behind a
 *      raster candidate) ALSO routes through uploadLogo, not upload.
 *   4. A raster-only adopt (no vector anywhere) also uses uploadLogo, staying
 *      off the general assets bucket entirely.
 *   5. The manual-adopt (`/me/manual`) pasted-SVG-URL path routes through
 *      uploadLogo too — it shares the exact same regression class.
 */

// `isomorphic-dompurify` (via sanitize-svg.ts, imported by branding.controller.ts)
// pulls in jsdom -> an ESM-only transitive dep (@exodus/bytes) that jest's
// default CJS transform can't parse — a pre-existing gap, since no spec in
// this package has imported the full controller before. Stub it with a
// lightweight passthrough that strips the handful of dangerous constructs
// our own sanitizeLogoSvg() cares about, scoped to THIS test file only (no
// global jest config change, no effect on any other suite).
jest.mock('isomorphic-dompurify', () => ({
  __esModule: true,
  default: {
    sanitize: (raw: string) =>
      String(raw)
        .replace(/<script[\s\S]*?<\/script>/gi, '')
        .replace(/\son\w+="[^"]*"/gi, '')
        .replace(/\son\w+='[^']*'/gi, '')
        .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, ''),
  },
}));

// manualAdopt's pasted-URL branch calls the real network via safeFetch.
// Mock it so the suite stays a pure, offline unit test; each test configures
// the resolved value it needs via `safeFetchMock.mockResolvedValueOnce(...)`.
const safeFetchMock = jest.fn();
jest.mock('./safe-fetch', () => ({
  ...jest.requireActual('./safe-fetch'),
  safeFetch: (...args: unknown[]) => safeFetchMock(...args),
}));

import { BrandingController } from './branding.controller';
import type { PrismaService } from '../prisma/prisma.service';
import type { BrandingScraperService } from './branding-scraper.service';
import type { BrandingRateLimiter } from './branding-rate-limiter';
import type { SupabaseStorageService } from '../storage/supabase-storage.service';

// A minimal, valid wordmark SVG — passes the controller's isRealSvg gate
// (>=200 chars, has a shape primitive) without tripping DOMPurify.
const VALID_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 100">' +
  '<path d="M10 10 H 390 V 90 H 10 Z" fill="#e8112d"/>' +
  '<rect x="20" y="20" width="60" height="60" fill="#0b6efd"/>' +
  '</svg>' +
  '<!-- padding so the 200-char minimum-length validator passes -->';

interface StorageMock {
  upload: jest.Mock;
  uploadLogo: jest.Mock;
}

function makeStorageMock(): { storage: SupabaseStorageService; mock: StorageMock } {
  const mock: StorageMock = {
    // Both resolve to a URL so callers don't throw; the tests assert on
    // WHICH one was called + with what content-type, not on URL shape.
    upload: jest.fn().mockImplementation(async (path: string) => `https://supabase.test/storage/v1/object/public/assets/${path}`),
    uploadLogo: jest.fn().mockImplementation(async (path: string) => `https://supabase.test/storage/v1/object/public/branding-logos/${path}`),
  };
  return { storage: mock as unknown as SupabaseStorageService, mock };
}

function makePrismaMock() {
  const upsert = jest.fn().mockImplementation(async ({ create, update }: any) => ({
    tenantId: 'tenant-1',
    ...create,
    ...update,
  }));
  const findUnique = jest.fn().mockResolvedValue(null);
  const auditCreate = jest.fn().mockResolvedValue({});
  const prisma = {
    client: {
      tenantBranding: { upsert, findUnique, deleteMany: jest.fn() },
      auditLog: { create: auditCreate },
      template: { findFirst: jest.fn(), findMany: jest.fn(), update: jest.fn() },
    },
  };
  return { prisma: prisma as unknown as PrismaService, upsert, findUnique, auditCreate };
}

function makeController(storage: SupabaseStorageService, prisma: PrismaService) {
  const scraper = { scrape: jest.fn() } as unknown as BrandingScraperService;
  const limiter = { check: jest.fn() } as unknown as BrandingRateLimiter;
  return new BrandingController(prisma, scraper, limiter, storage);
}

const req = { user: { tenantId: 'tenant-1', id: 'user-1' } };

afterEach(() => {
  safeFetchMock.mockReset();
});

describe('BrandingController.adopt — SVG survives adopt via the logo bucket (task #223, storage layer)', () => {
  it('routes a valid inline-SVG logo through storage.uploadLogo (never storage.upload), content-type image/svg+xml', async () => {
    const { storage, mock } = makeStorageMock();
    const { prisma, upsert } = makePrismaMock();
    const controller = makeController(storage, prisma);

    const result = await controller.adopt(req, {
      sourceUrl: 'https://dominos.com',
      logos: [{ url: '', kind: 'svg-inline', score: 90, isSvg: true, svgInline: VALID_SVG }],
      palette: { primary: '#e8112d' },
    } as any);

    // The SVG-incapable general bucket must NEVER be used for this logo.
    expect(mock.upload).not.toHaveBeenCalled();

    // The SVG-capable branding-logos bucket gets the raw SVG + the correct
    // mime type — this is the exact call that used to be rejected by
    // Supabase's bucket policy once image/svg+xml left the general allowlist.
    expect(mock.uploadLogo).toHaveBeenCalledTimes(1);
    const [path, , contentType] = mock.uploadLogo.mock.calls[0];
    expect(contentType).toBe('image/svg+xml');
    // Content-addressed (never a fixed `logo.svg`): storage caches a name for a year.
    expect(path).toMatch(/logo-[0-9a-f]{12}\.svg$/);

    // The persisted row's logoUrl must be the SVG object, not a raster.
    expect(upsert).toHaveBeenCalledTimes(1);
    expect(result.branding.logoUrl).toMatch(/\.svg$/);
    expect(result.branding.logoSvgInline).toContain('<svg');
    expect(result.branding.logoSvgInline).toContain('<path');
  });

  it('vector-preservation fallback (NO pin: raster first in the list, a real SVG behind it) also routes through uploadLogo', async () => {
    const { storage, mock } = makeStorageMock();
    const { prisma } = makePrismaMock();
    const controller = makeController(storage, prisma);

    // A raster og:image is candidate #0 and NO pin was sent (the template /
    // "adopt what you found" path); the real vector sits behind it. Adopt must
    // still find + preserve the vector (select-vector-logo.ts), and the rehost
    // of that vector must go to the SVG-capable bucket. (With an explicit pin
    // the operator's pick is never swapped for a vector — see
    // branding-adopt-selection.spec.ts, "a pick is never substituted".)
    const result = await controller.adopt(req, {
      sourceUrl: 'https://dominos.com',
      logos: [
        { url: 'https://dominos.com/og-image.png', kind: 'og', score: 60, isSvg: false },
        { url: '', kind: 'svg-inline', score: 90, isSvg: true, svgInline: VALID_SVG },
      ],
      palette: { primary: '#e8112d' },
    } as any);

    expect(mock.upload).not.toHaveBeenCalled();
    expect(mock.uploadLogo).toHaveBeenCalledTimes(1);
    const [, , contentType] = mock.uploadLogo.mock.calls[0];
    expect(contentType).toBe('image/svg+xml');
    expect(result.branding.logoUrl).toMatch(/\.svg$/);
  });

  it('a raster-only adopt (no vector candidate anywhere) still uses uploadLogo, staying off the general assets bucket', async () => {
    const { storage, mock } = makeStorageMock();
    const { prisma } = makePrismaMock();
    const controller = makeController(storage, prisma);

    safeFetchMock.mockResolvedValueOnce({
      status: 200,
      body: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), // PNG magic bytes
      contentType: 'image/png',
      finalUrl: 'https://example.com/logo.png',
    });

    const result = await controller.adopt(req, {
      sourceUrl: 'https://example.com',
      logos: [{ url: 'https://example.com/logo.png', kind: 'img-logo', score: 60, isSvg: false }],
      palette: { primary: '#123456' },
    } as any);

    // Even the raster fallback should live in the branding-logos bucket now
    // (small, server-mediated, no reason to split raster vs vector storage).
    expect(mock.upload).not.toHaveBeenCalled();
    expect(mock.uploadLogo).toHaveBeenCalled();
    const [, , contentType] = mock.uploadLogo.mock.calls[0];
    expect(contentType).toBe('image/png');
    expect(result.branding.logoUrl).toMatch(/logo/);
  });
});

describe('BrandingController.manualAdopt — pasted SVG URL also routes through uploadLogo', () => {
  it('rehosts a pasted .svg URL through uploadLogo, not the general assets bucket', async () => {
    const { storage, mock } = makeStorageMock();
    const { prisma } = makePrismaMock();
    const controller = makeController(storage, prisma);

    safeFetchMock.mockResolvedValueOnce({
      status: 200,
      body: Buffer.from(VALID_SVG, 'utf-8'),
      contentType: 'image/svg+xml',
      finalUrl: 'https://example.com/logo.svg',
    });

    await controller.manualAdopt(req, {
      displayName: 'Example Co',
      primaryHex: '#123456',
      logoUrl: 'https://example.com/logo.svg',
    });

    expect(mock.upload).not.toHaveBeenCalled();
    expect(mock.uploadLogo).toHaveBeenCalledTimes(1);
    const [path, , contentType] = mock.uploadLogo.mock.calls[0];
    expect(contentType).toBe('image/svg+xml');
    expect(path).toMatch(/\.svg$/);
  });

  it('rehosts an uploaded SVG data URL through uploadLogo, not the general assets bucket', async () => {
    const { storage, mock } = makeStorageMock();
    const { prisma } = makePrismaMock();
    const controller = makeController(storage, prisma);

    const dataUrl = `data:image/svg+xml;base64,${Buffer.from(VALID_SVG, 'utf-8').toString('base64')}`;

    await controller.manualAdopt(req, {
      displayName: 'Example Co',
      primaryHex: '#123456',
      logoDataUrl: dataUrl,
    });

    expect(mock.upload).not.toHaveBeenCalled();
    expect(mock.uploadLogo).toHaveBeenCalledTimes(1);
    const [path, , contentType] = mock.uploadLogo.mock.calls[0];
    expect(contentType).toBe('image/svg+xml');
    expect(path).toMatch(/\.svg$/);
  });
});

// An SVG carrying active content. The stored file must be the sanitized one.
const ACTIVE_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 100" onload="alert(1)">' +
  '<script>alert(2)</script>' +
  '<path d="M10 10 H 390 V 90 H 10 Z" fill="#e8112d"/>' +
  '<rect x="20" y="20" width="60" height="60" fill="#0b6efd"/>' +
  '</svg>' +
  '<!-- padding so the 200-char minimum-length validator passes -->';

function uploadedText(mock: StorageMock, i = 0): string {
  return Buffer.from(mock.uploadLogo.mock.calls[i][1]).toString('utf8');
}

describe('branding-logos bucket only ever receives sanitized SVG', () => {
  it('adopt (inline SVG) stores the sanitized SVG, not the input', async () => {
    const { storage, mock } = makeStorageMock();
    const { prisma } = makePrismaMock();
    const controller = makeController(storage, prisma);
    await controller.adopt(req, {
      sourceUrl: 'https://example.com',
      logos: [{ url: '', kind: 'svg-inline', score: 90, isSvg: true, svgInline: ACTIVE_SVG }],
      palette: { primary: '#e8112d' },
    } as any);
    expect(mock.uploadLogo).toHaveBeenCalledTimes(1);
    const stored = uploadedText(mock);
    expect(stored).toContain('<path');
    expect(stored).not.toMatch(/<script/i);
    expect(stored).not.toMatch(/onload/i);
  });

  it('adopt vector fallback stores the sanitized SVG', async () => {
    const { storage, mock } = makeStorageMock();
    const { prisma } = makePrismaMock();
    const controller = makeController(storage, prisma);
    await controller.adopt(req, {
      sourceUrl: 'https://example.com',
      logos: [
        { url: 'https://example.com/og-image.png', kind: 'og', score: 60, isSvg: false },
        { url: '', kind: 'svg-inline', score: 90, isSvg: true, svgInline: ACTIVE_SVG },
      ],
      palette: { primary: '#e8112d' },
    } as any);
    expect(mock.uploadLogo).toHaveBeenCalledTimes(1);
    const stored = uploadedText(mock);
    expect(stored).not.toMatch(/<script/i);
    expect(stored).not.toMatch(/onload/i);
  });

  it('manualAdopt data URL stores the sanitized SVG', async () => {
    const { storage, mock } = makeStorageMock();
    const { prisma } = makePrismaMock();
    const controller = makeController(storage, prisma);
    await controller.manualAdopt(req, {
      displayName: 'Example Co',
      primaryHex: '#123456',
      logoDataUrl: `data:image/svg+xml;base64,${Buffer.from(ACTIVE_SVG).toString('base64')}`,
    });
    expect(mock.uploadLogo).toHaveBeenCalledTimes(1);
    const stored = uploadedText(mock);
    expect(stored).toContain('<path');
    expect(stored).not.toMatch(/<script/i);
    expect(stored).not.toMatch(/onload/i);
  });

  it('manualAdopt pasted URL stores the sanitized SVG', async () => {
    const { storage, mock } = makeStorageMock();
    const { prisma } = makePrismaMock();
    const controller = makeController(storage, prisma);
    safeFetchMock.mockResolvedValueOnce({
      status: 200,
      body: Buffer.from(ACTIVE_SVG, 'utf-8'),
      contentType: 'image/svg+xml',
      finalUrl: 'https://example.com/logo.svg',
    });
    await controller.manualAdopt(req, {
      displayName: 'Example Co',
      primaryHex: '#123456',
      logoUrl: 'https://example.com/logo.svg',
    });
    expect(mock.uploadLogo).toHaveBeenCalledTimes(1);
    const stored = uploadedText(mock);
    expect(stored).not.toMatch(/<script/i);
    expect(stored).not.toMatch(/onload/i);
  });

  it('an HTML page that merely contains an <svg> is never stored as image/svg+xml', async () => {
    const { storage, mock } = makeStorageMock();
    const { prisma } = makePrismaMock();
    const controller = makeController(storage, prisma);
    safeFetchMock.mockResolvedValueOnce({
      status: 200,
      body: Buffer.from('<html><body><svg><path d="M0 0"/></svg><p>hi</body></html>', 'utf-8'),
      contentType: 'image/svg+xml',
      finalUrl: 'https://example.com/logo.svg',
    });
    await expect(
      controller.manualAdopt(req, {
        displayName: 'Example Co',
        primaryHex: '#123456',
        logoUrl: 'https://example.com/logo.svg',
      }),
    ).rejects.toThrow();
    const svgCalls = mock.uploadLogo.mock.calls.filter((c) => c[2] === 'image/svg+xml');
    expect(svgCalls).toHaveLength(0);
  });
});

describe('a drawing with more in it than a logo has', () => {
  const MESSAGE =
    'This SVG is too large or too detailed to use as a logo. Simplify it in your design tool, or upload the logo as a PNG instead.';
  // 150 levels are still read as an SVG, so that both get the same answer.
  const DETAILED: Array<[string, string]> = [
    ['many parts', VALID_SVG.split('</svg>').join(`${'<g/>'.repeat(6_000)}</svg>`)],
    ['many levels', VALID_SVG.split('</svg>').join(`${'<g>'.repeat(150)}${'</g>'.repeat(150)}</svg>`)],
  ];
  const upload = (svg: string) => `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
  const served = (svg: string) =>
    safeFetchMock.mockResolvedValue({ status: 200, body: Buffer.from(svg), contentType: 'image/svg+xml', finalUrl: '' });
  const setUp = () => {
    const { storage, mock } = makeStorageMock();
    const { prisma, upsert } = makePrismaMock();
    (prisma.client.template.findFirst as unknown as jest.Mock).mockResolvedValue({ id: 't1', isSystem: false });
    return { controller: makeController(storage, prisma), mock, upsert };
  };
  const answer = async (work: Promise<unknown>) => {
    const e = await work.then(() => null, (thrown) => thrown);
    return { status: e?.getStatus?.(), ...e?.getResponse?.() };
  };
  const site = 'https://example.com';
  const url = `${site}/logo.svg`;

  it.each(DETAILED)('%s: every route says so, stores nothing and keeps running', async (_what, svg) => {
    const { controller, mock, upsert } = setUp();
    served(svg);
    const refusal = { status: 400, code: 'BRANDING_LOGO_TOO_DETAILED', message: MESSAGE };
    const picked: any[] = [
      { sourceUrl: site, logoOverride: { svgInline: svg } },
      { sourceUrl: site, logoOverride: { url } },
    ];
    for (const body of [...picked, { sourceUrl: site, logoDataUrl: upload(svg) } as any]) {
      expect(await answer(controller.adopt(req, body))).toEqual(refusal);
    }
    for (const body of picked) {
      expect(await answer(controller.adoptTemplateBranding(req, 't1', body))).toEqual(refusal);
    }
    expect(await answer(controller.manualAdopt(req, { primaryHex: '#123456', logoDataUrl: upload(svg) }))).toEqual({
      status: 400,
      code: 'BRANDING_LOGO_UPLOAD_FAILED',
      message: `Logo upload failed: ${MESSAGE}`,
    });
    expect(await answer(controller.manualAdopt(req, { primaryHex: '#123456', logoUrl: url }))).toEqual({
      status: 400,
      code: 'BRANDING_LOGO_URL_FETCH_FAILED',
      message: `Logo URL fetch failed: ${MESSAGE}`,
    });
    expect(mock.uploadLogo).not.toHaveBeenCalled();
    expect(upsert).not.toHaveBeenCalled();
  });

  it.each(DETAILED)('%s: one that nobody picked is passed over for the picture at its address', async (_what, svg) => {
    const { controller } = setUp();
    safeFetchMock.mockResolvedValue({
      status: 200,
      body: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      contentType: 'image/png',
      finalUrl: '',
    });
    const body: any = { sourceUrl: site, logos: [{ url: `${site}/logo.png`, kind: 'svg-inline', svgInline: svg }] };
    expect((await controller.adopt(req, body)).branding.logoUrl).toMatch(/\.png$/);
  });
});
