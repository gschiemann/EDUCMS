/**
 * The API keeps an explicitly empty name / tagline (owner, 2026-12-11: "it
 * doesn't allow me to not have one"). '' means "the operator cleared it" and
 * is stored as ''; null / absent still means "never set". No validation
 * demands a value on either save path.
 */
jest.mock('isomorphic-dompurify', () => ({
  __esModule: true,
  default: { sanitize: (raw: string) => String(raw) },
}));
jest.mock('./safe-fetch', () => ({
  ...jest.requireActual('./safe-fetch'),
  safeFetch: jest.fn(),
}));

import { BrandingController } from './branding.controller';
import type { PrismaService } from '../prisma/prisma.service';
import type { BrandingScraperService } from './branding-scraper.service';
import type { BrandingRateLimiter } from './branding-rate-limiter';
import type { SupabaseStorageService } from '../storage/supabase-storage.service';

function setup() {
  const upsert = jest.fn(async ({ create, update }: any) => ({
    tenantId: 'tenant-1',
    ...create,
    ...update,
  }));
  const prisma = {
    client: {
      tenantBranding: {
        upsert,
        findUnique: jest.fn(async () => null),
        deleteMany: jest.fn(),
      },
      auditLog: { create: jest.fn(async () => ({})) },
      template: {
        findFirst: jest.fn(),
        findMany: jest.fn(),
        update: jest.fn(),
      },
    },
  } as unknown as PrismaService;
  const storage = {
    upload: jest.fn(),
    uploadLogo: jest.fn(),
  } as unknown as SupabaseStorageService;
  const controller = new BrandingController(
    prisma,
    { scrape: jest.fn() } as unknown as BrandingScraperService,
    { check: jest.fn() } as unknown as BrandingRateLimiter,
    storage,
  );
  return { controller, upsert };
}

const req = { user: { tenantId: 'tenant-1', id: 'user-1' } };

describe('adopt — an explicitly empty name / tagline is stored as empty', () => {
  it("stores '' (not null, not the scanned value) for both fields", async () => {
    const { controller, upsert } = setup();
    await controller.adopt(req, {
      sourceUrl: 'https://example.com',
      logos: [],
      palette: { primary: '#123456' },
      displayName: '',
      tagline: '',
    } as any);
    const { create, update } = upsert.mock.calls[0][0];
    expect(create.displayName).toBe('');
    expect(create.tagline).toBe('');
    expect(update.displayName).toBe('');
    expect(update.tagline).toBe('');
  });

  it('a whitespace-only value is a cleared field too', async () => {
    const { controller, upsert } = setup();
    await controller.adopt(req, {
      sourceUrl: 'https://example.com',
      logos: [],
      palette: { primary: '#123456' },
      tagline: '   ',
    } as any);
    expect(upsert.mock.calls[0][0].update.tagline).toBe('');
  });
});

describe('manualAdopt — an explicitly empty name / tagline is stored as empty', () => {
  it("first save (create) keeps '' instead of turning it into null", async () => {
    const { controller, upsert } = setup();
    await controller.manualAdopt(req, {
      primaryHex: '#123456',
      displayName: '',
      tagline: '',
    } as any);
    const { create, update } = upsert.mock.calls[0][0];
    expect(create.displayName).toBe('');
    expect(create.tagline).toBe('');
    expect(update.displayName).toBe('');
    expect(update.tagline).toBe('');
  });

  it('absent fields leave the stored values alone', async () => {
    const { controller, upsert } = setup();
    await controller.manualAdopt(req, { primaryHex: '#123456' } as any);
    const { create, update } = upsert.mock.calls[0][0];
    expect(update.displayName).toBeUndefined();
    expect(update.tagline).toBeUndefined();
    expect(create.displayName).toBeNull();
  });
});
