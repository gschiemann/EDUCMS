/**
 * The older `bug-screenshots` bucket is made private at boot (2026-12-25).
 *
 * A bug screenshot is a capture of an operator's dashboard. New ones go to the
 * private bucket, and every reader signs both buckets, so the older bucket has
 * no use for public links. These tests drive the real boot path against a fake
 * storage client: the flag is changed, nothing is moved or removed, and no
 * storage answer can stop the API from starting.
 */
type Call = { fn: string; id: string; options?: Record<string, unknown> };
const calls: Call[] = [];
let legacy: { data: { public: boolean } | null; error: { message: string } | null } = { data: null, error: null };
let legacyUpdateError: { message: string } | null = null;
let legacyReadThrows = false;

jest.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    storage: {
      createBucket: (id: string, options: Record<string, unknown>) => {
        calls.push({ fn: 'createBucket', id, options });
        return Promise.resolve({ data: null, error: { message: 'The resource already exists' } });
      },
      updateBucket: (id: string, options: Record<string, unknown>) => {
        calls.push({ fn: 'updateBucket', id, options });
        return Promise.resolve({ data: {}, error: id === 'bug-screenshots' ? legacyUpdateError : null });
      },
      getBucket: (id: string) => {
        calls.push({ fn: 'getBucket', id });
        if (id !== 'bug-screenshots') return Promise.resolve({ data: { public: true }, error: null });
        if (legacyReadThrows) return Promise.reject(new Error('storage unreachable'));
        return Promise.resolve(legacy);
      },
      from: (id: string) => {
        calls.push({ fn: 'from', id });
        return {};
      },
    },
  }),
}));

import { SupabaseStorageService } from './supabase-storage.service';

const on = (id: string) => calls.filter((c) => c.id === id);

describe('older bug-screenshot bucket at boot', () => {
  const env = { ...process.env };
  beforeEach(() => {
    calls.length = 0;
    legacy = { data: { public: true }, error: null };
    legacyUpdateError = null;
    legacyReadThrows = false;
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
  });
  afterAll(() => {
    process.env = env;
  });

  const boot = async () => {
    const service = new SupabaseStorageService();
    for (const level of ['log', 'warn', 'error'] as const) {
      jest.spyOn((service as unknown as { logger: Record<string, () => void> }).logger, level as never).mockImplementation((() => undefined) as never);
    }
    await service.onModuleInit();
  };

  it('makes a public bucket private and changes nothing else about it', async () => {
    await boot();
    expect(on('bug-screenshots').filter((c) => c.fn === 'updateBucket')).toEqual([
      { fn: 'updateBucket', id: 'bug-screenshots', options: { public: false } },
    ]);
    // No object is read, moved or removed, and the bucket is not re-created.
    expect(on('bug-screenshots').map((c) => c.fn)).toEqual(['getBucket', 'updateBucket']);
  });

  it('leaves a bucket that is already private alone', async () => {
    legacy = { data: { public: false }, error: null };
    await boot();
    expect(on('bug-screenshots').map((c) => c.fn)).toEqual(['getBucket']);
  });

  it('does not create the bucket where it never existed', async () => {
    legacy = { data: null, error: { message: 'Bucket not found' } };
    await boot();
    expect(on('bug-screenshots').map((c) => c.fn)).toEqual(['getBucket']);
  });

  it.each([
    ['the read throws', () => { legacyReadThrows = true; }],
    ['the change is refused', () => { legacyUpdateError = { message: 'not allowed' }; }],
  ])('still starts, and still prepares the later buckets, when %s', async (_name, arrange) => {
    arrange();
    await expect(boot()).resolves.toBeUndefined();
    expect(on('branding-logos').some((c) => c.fn === 'updateBucket')).toBe(true);
    expect(on('device-logs-private').some((c) => c.fn === 'updateBucket')).toBe(true);
  });
});
