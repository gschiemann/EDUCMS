/**
 * Media Library — upload polish (2026-12-11, owner report).
 *
 *   1. After a ten-file upload one tile had no preview until a remount.
 *   2. The uploads window never went away.
 *   3. Folders: most recently opened / touched first.
 *   4. Orientation filter beside the type tabs and search.
 *
 * Mounts the REAL page (the module-graph lesson in apps/web/CLAUDE.md), with
 * the same mock surface as media-library-v1.test.tsx.
 */
import * as React from 'react';
import { render, screen as rtl, fireEvent, within, act } from '@testing-library/react';
import * as DirectUpload from '@/lib/direct-upload';
jest.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));

const NOW = Date.now();
const iso = (minsAgo: number) => new Date(NOW - minsAgo * 60_000).toISOString();

const ASSET = (over: Record<string, unknown> = {}) => ({
  id: 'a1',
  originalName: 'Recovery-Lounge-August.jpg',
  fileUrl: 'https://cdn.example.com/a1.jpg',
  mimeType: 'image/jpeg',
  fileSize: 1_258_291,
  status: 'PUBLISHED',
  folderId: null,
  createdAt: iso(30),
  uploadedBy: { id: 'u1', email: 'marketing@example.com' },
  processingMeta: { processedDimensions: { w: 1920, h: 1080 } },
  ...over,
});

const ASSETS = [
  ASSET(),
  // A video the server has probed (VideoPosterService → ffprobe): dimensions
  // land in originalDimensions (processedDimensions stays null — a video is
  // never re-encoded at upload) and the duration beside them.
  ASSET({ id: 'a2', originalName: 'Trainer-Tips-01.mp4', mimeType: 'video/mp4', fileSize: 28_700_000, createdAt: iso(60), processingMeta: { originalDimensions: { w: 1920, h: 1080 }, processedDimensions: null, durationMs: 75_400 } }),
  ASSET({ id: 'a3', originalName: 'Member-Welcome.pdf', mimeType: 'application/pdf', fileSize: 2_300_000, createdAt: iso(90), processingMeta: null }),
  ASSET({ id: 'a4', originalName: 'New-Signup-Flyer.png', mimeType: 'image/png', fileSize: 1_100_000, createdAt: iso(10), status: 'PENDING_APPROVAL' }),
];

const FOLDERS = [
  { id: 'f1', name: 'Campaigns', parentId: null, updatedAt: iso(60 * 24 * 2), _count: { assets: 42, children: 0 } },
  { id: 'f2', name: 'Club photography', parentId: null, updatedAt: iso(60 * 24), _count: { assets: 28, children: 0 } },
];

// ── Mock surface ─────────────────────────────────────────────────────
// `assetsResponse` is swapped per-test so the same page can be exercised in
// legacy (bare array) and paginated ({assets,total}) API modes.
let assetsResponse: unknown = ASSETS;
let foldersResponse: unknown = FOLDERS;
/** Every `useAssets` argument the page asked for, in order. */
let assetRequests: Array<Record<string, unknown> | undefined> = [];
let usageResponse: { data?: unknown; isLoading?: boolean; isError?: boolean } = { data: undefined, isLoading: false, isError: true };
/** What `useAssetStorageUsage` (GET /assets/storage, the organisation's allowance) answers. */
let storageUsageResponse: { data?: unknown; isLoading?: boolean; isError?: boolean } = { data: undefined, isLoading: false, isError: false };
/** Every `enabled` the page passed to `useAssetStorageUsage`, in order. */
let storageUsageEnabled: boolean[] = [];
/** What POST /assets/folders resolves to — or an Error it rejects with. */
let createFolderResult: unknown = { id: 'x' };

const mutation = () => ({ mutateAsync: jest.fn().mockResolvedValue({ id: 'x' }), mutate: jest.fn(), isPending: false });

jest.mock('@/hooks/use-api', () => {
  const actual = jest.requireActual('@/hooks/use-api');
  return {
    normalizeAssetList: actual.normalizeAssetList,
    invalidateAssetLibrary: jest.fn().mockResolvedValue(undefined),
    assetUsageQueryKey: actual.assetUsageQueryKey,
    fetchAssetUsage: jest.fn().mockRejectedValue(new Error('no usage endpoint')),
    useAssets: (params?: Record<string, unknown>) => {
      assetRequests.push(params);
      return { data: assetsResponse, isLoading: false, isError: false, isFetching: false, refetch: jest.fn() };
    },
    useAssetFolders: () => ({ data: foldersResponse, isLoading: false, isError: false, isFetching: false, refetch: jest.fn() }),
    useAssetUsage: () => ({
      data: usageResponse.data,
      isLoading: !!usageResponse.isLoading,
      isError: !!usageResponse.isError,
      refetch: jest.fn(),
    }),
    useAddWebUrl: mutation,
    useDeleteAsset: mutation,
    useCreateAssetFolder: () => ({
      mutateAsync: jest.fn(async () => {
        if (createFolderResult instanceof Error) throw createFolderResult;
        return createFolderResult;
      }),
      mutate: jest.fn(),
      isPending: false,
    }),
    useRenameAssetFolder: mutation,
    useDeleteAssetFolder: mutation,
    useMoveAsset: mutation,
    useGenerateAltText: mutation,
    useUpdateAltText: mutation,
    useUpdateWebRefresh: mutation,
    useCheckAssetPlayback: mutation,
    useAssetStorageSummary: () => ({ data: { totalBytes: 309_900_000, totalFiles: 5, videos: { bytes: 306_400_000, files: 2 }, images: { bytes: 1_200_000, files: 1 }, other: { bytes: 2_300_000, files: 2 } }, isLoading: false }),
    useAssetStorageUsage: (enabled: boolean) => {
      storageUsageEnabled.push(enabled);
      return { data: storageUsageResponse.data, isLoading: !!storageUsageResponse.isLoading, isError: !!storageUsageResponse.isError };
    },
  };
});
jest.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: jest.fn(), refetchQueries: jest.fn(), fetchQuery: jest.fn().mockRejectedValue(new Error('no usage endpoint')) }),
}));
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }), useParams: () => ({ schoolId: 's1' }) }));
jest.mock('@/components/ui/app-dialog', () => ({
  appConfirm: jest.fn().mockResolvedValue(true),
  appAlert: jest.fn().mockResolvedValue(true),
}));
jest.mock('@/hooks/use-overlay-lock', () => ({ useOverlayLock: () => {} }));
jest.mock('@/store/ui-store', () => ({
  useUIStore: Object.assign(
    (sel: (s: unknown) => unknown) => sel({ user: { role: 'SCHOOL_ADMIN', id: 'u1', tenantId: 's1' }, token: 't' }),
    { getState: () => ({ user: { id: 'u1', tenantId: 's1' }, token: 't' }), subscribe: jest.fn(() => () => {}) },
  ),
}));
// The AI affordance self-gates on a network probe; keep it out of these tests.
jest.mock('@/components/ai/AiImageGenerateButton', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- jest.mock factories cannot import
  const R = require('react');
  return {
    useAiImageAvailable: () => true,
    AiImageModal: ({ onClose }: { onClose: () => void }) =>
      R.createElement('div', { role: 'dialog', 'aria-label': 'Generate an image with AI' },
        R.createElement('button', { type: 'button', onClick: onClose }, 'Close')),
  };
});
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }));
// 2026-09-23 — the transcode poll uses react-query's useQuery, which this file's
// react-query mock does not provide. Keep the PURE helpers real (they decide
// what a tile says) and stub only the network poll with a controllable map.
let liveOptimization = new Map<string, unknown>();
jest.mock('@/hooks/use-video-optimization', () => {
  const actual = jest.requireActual('@/hooks/use-video-optimization');
  return { ...actual, useVideoOptimizationStatus: () => liveOptimization };
});

import { toast } from 'sonner';
import AssetsPage from '../page';
import { __setTestLocale } from '../../../../../test-mocks/next-intl';
import esMessages from '@/i18n/messages/es.json';
import zhMessages from '@/i18n/messages/zh.json';
import { clearUploadJobs, useUploadJobStore } from '@/lib/upload-job-store';

function mount() {
  return render(<AssetsPage />);
}

beforeEach(async () => {
  clearUploadJobs(useUploadJobStore.getState().items.map(item => item.id));
  for (let i = 0; i < 12; i++) await Promise.resolve();
  assetsResponse = ASSETS;
  foldersResponse = FOLDERS;
  assetRequests = [];
  usageResponse = { data: undefined, isLoading: false, isError: true };
  storageUsageResponse = { data: undefined, isLoading: false, isError: false };
  storageUsageEnabled = [];
  createFolderResult = { id: 'x' };
  liveOptimization = new Map();
  (toast.error as jest.Mock).mockClear();
  try { window.localStorage.clear(); } catch { /* ignore */ }
});

/** The <img> inside the tile that opens `name`'s details. */
function tileImage(name: string): HTMLImageElement | null {
  const tile = rtl.getByRole('button', { name: `View details for ${name}` });
  return tile.querySelector('img');
}

describe('#1 — every uploaded image keeps its preview', () => {
  it('a tile whose first URL failed shows the preview once the list hands it the real URL (no remount)', () => {
    // The list fetched while complete-upload was between "row created at the
    // original path" and "row repointed at the optimized copy" carries the
    // original URL — which the server deletes a moment later.
    assetsResponse = [ASSET({ id: 'b1', originalName: 'Photo-07.jpg', fileUrl: 'https://cdn.example.com/original/b1.jpg' })];
    const view = mount();
    const first = tileImage('Photo-07.jpg')!;
    expect(first).toHaveAttribute('src', 'https://cdn.example.com/original/b1.jpg');
    fireEvent.error(first);

    // The refetch after that upload's own completion carries the final URL.
    assetsResponse = [ASSET({ id: 'b1', originalName: 'Photo-07.jpg', fileUrl: 'https://cdn.example.com/optimized/b1.webp' })];
    view.rerender(<AssetsPage />);
    const img = tileImage('Photo-07.jpg');
    expect(img).not.toBeNull();
    expect(img).toHaveAttribute('src', 'https://cdn.example.com/optimized/b1.webp');
    expect(img!.style.display).not.toBe('none');
  });
});

describe('#1 — the thumbnail retries, then falls back to the type icon', () => {
  afterEach(() => jest.useRealTimers());

  it('a first failure retries with backoff; a later success shows the image', () => {
    jest.useFakeTimers();
    assetsResponse = [ASSET({ id: 'b2', originalName: 'Photo-02.jpg' })];
    mount();
    fireEvent.error(tileImage('Photo-02.jpg')!);
    // Still an image (being retried), not a hidden node or an icon.
    act(() => { jest.advanceTimersByTime(1_000); });
    const retried = tileImage('Photo-02.jpg')!;
    expect(retried).not.toBeNull();
    fireEvent.load(retried);
    expect(retried.style.display).not.toBe('none');
  });

  it('after every retry fails the tile shows the type icon, never an empty box', () => {
    jest.useFakeTimers();
    assetsResponse = [ASSET({ id: 'b3', originalName: 'Photo-03.jpg' })];
    mount();
    for (const wait of [1_000, 3_000, 8_000]) {
      fireEvent.error(tileImage('Photo-03.jpg')!);
      act(() => { jest.advanceTimersByTime(wait); });
    }
    fireEvent.error(tileImage('Photo-03.jpg')!);
    const tile = rtl.getByRole('button', { name: 'View details for Photo-03.jpg' });
    expect(tile.querySelector('img')).toBeNull();
    expect(tile.querySelector('svg')).not.toBeNull();
  });
});

const completed = (name: string): DirectUpload.CompletedAsset => ({
  id: `new-${name}`, fileUrl: `https://cdn.example.com/${name}`, mimeType: 'image/jpeg',
  fileSize: 5, fileHash: null, originalName: name, status: 'PUBLISHED', altText: null, posterUrl: null,
});

describe('#2 — the uploads window tidies itself away', () => {
  afterEach(() => jest.useRealTimers());

  it('disappears a few seconds after every upload succeeded', async () => {
    const upload = jest.spyOn(DirectUpload, 'uploadAssetDirect').mockImplementation(
      async (file: File) => completed(file.name),
    );
    try {
      mount();
      const input = document.querySelector('input[type="file"]') as HTMLInputElement;
      jest.useFakeTimers();
      await act(async () => {
        fireEvent.change(input, { target: { files: [
          new File(['a'], 'one.jpg', { type: 'image/jpeg' }),
          new File(['b'], 'two.jpg', { type: 'image/jpeg' }),
        ] } });
      });
      for (let i = 0; i < 30; i++) await act(async () => { await Promise.resolve(); });
      expect(rtl.getByTestId('upload-queue')).toHaveTextContent('Ready');
      expect(rtl.getByTestId('upload-queue')).not.toHaveTextContent('Uploading');
      act(() => { jest.advanceTimersByTime(3_000); });
      expect(rtl.getByTestId('upload-queue')).toBeInTheDocument();
      act(() => { jest.advanceTimersByTime(1_500); });
      expect(rtl.queryByTestId('upload-queue')).not.toBeInTheDocument();
    } finally {
      upload.mockRestore();
    }
  });

  it('stays open when one failed, and its close button dismisses it', async () => {
    const upload = jest.spyOn(DirectUpload, 'uploadAssetDirect').mockImplementation(async (file: File) => {
      if (file.name === 'bad.jpg') throw new DirectUpload.DirectUploadError('server', 'Storage said no.', 500, 'api');
      return completed(file.name);
    });
    try {
      mount();
      const input = document.querySelector('input[type="file"]') as HTMLInputElement;
      jest.useFakeTimers();
      await act(async () => {
        fireEvent.change(input, { target: { files: [
          new File(['a'], 'good.jpg', { type: 'image/jpeg' }),
          new File(['b'], 'bad.jpg', { type: 'image/jpeg' }),
        ] } });
      });
      for (let i = 0; i < 30; i++) await act(async () => { await Promise.resolve(); });
      expect(rtl.getByTestId('upload-queue')).toHaveTextContent('Failed');
      expect(rtl.getByTestId('upload-queue')).toHaveTextContent('Ready');
      act(() => { jest.advanceTimersByTime(60_000); });
      expect(rtl.getByTestId('upload-queue')).toBeInTheDocument();
      fireEvent.click(rtl.getByRole('button', { name: 'Close uploads' }));
      expect(rtl.queryByTestId('upload-queue')).not.toBeInTheDocument();
    } finally {
      upload.mockRestore();
    }
  });

  it('offers no close button while a file is still sending', async () => {
    const upload = jest.spyOn(DirectUpload, 'uploadAssetDirect').mockImplementation(() => new Promise(() => {}));
    try {
      mount();
      const input = document.querySelector('input[type="file"]') as HTMLInputElement;
      await act(async () => {
        fireEvent.change(input, { target: { files: [new File(['a'], 'slow.jpg', { type: 'image/jpeg' })] } });
      });
      expect(rtl.getByTestId('upload-queue')).toBeInTheDocument();
      expect(rtl.queryByRole('button', { name: 'Close uploads' })).not.toBeInTheDocument();
    } finally {
      upload.mockRestore();
    }
  });
});

const folderNames = () =>
  rtl.getAllByRole('button', { name: /^Open folder / }).map((b) => b.getAttribute('aria-label')!.replace('Open folder ', ''));

describe('#3 — folders: most recently opened or touched first', () => {
  const FOLDERS3 = [
    { id: 'fa', name: 'Archive', parentId: null, createdAt: iso(60 * 24 * 300), updatedAt: iso(60 * 24 * 30), _count: { assets: 1, children: 0 } },
    { id: 'fb', name: 'Banners', parentId: null, createdAt: iso(60 * 24 * 10), updatedAt: iso(60), _count: { assets: 1, children: 0 } },
    { id: 'fc', name: 'Campaigns', parentId: null, createdAt: iso(60 * 24 * 200), updatedAt: iso(60 * 24 * 5), _count: { assets: 1, children: 0 } },
  ];

  it('defaults to Recently used — the server touch (rename / content in) orders them', () => {
    foldersResponse = FOLDERS3;
    mount();
    expect(rtl.getByTestId('folder-order')).toHaveValue('recent');
    expect(folderNames()).toEqual(['Banners', 'Campaigns', 'Archive']);
  });

  it('a folder this user opened moves to the front, and stays there after a remount', () => {
    foldersResponse = FOLDERS3;
    const view = mount();
    fireEvent.click(rtl.getByRole('button', { name: 'Open folder Archive' }));
    fireEvent.click(within(rtl.getByRole('navigation', { name: 'Folder path' })).getByRole('button', { name: 'All Files' }));
    expect(folderNames()).toEqual(['Archive', 'Banners', 'Campaigns']);
    view.unmount();
    mount();
    expect(folderNames()).toEqual(['Archive', 'Banners', 'Campaigns']);
  });

  it('keeps the other orders: name A–Z, Z–A and newest created', () => {
    foldersResponse = FOLDERS3;
    mount();
    const order = rtl.getByTestId('folder-order');
    fireEvent.change(order, { target: { value: 'nameAsc' } });
    expect(folderNames()).toEqual(['Archive', 'Banners', 'Campaigns']);
    fireEvent.change(order, { target: { value: 'nameDesc' } });
    expect(folderNames()).toEqual(['Campaigns', 'Banners', 'Archive']);
    fireEvent.change(order, { target: { value: 'newest' } });
    expect(folderNames()).toEqual(['Banners', 'Campaigns', 'Archive']);
  });

  it('still renders when storage throws (private window)', () => {
    const get = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    const set = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    try {
      foldersResponse = FOLDERS3;
      mount();
      fireEvent.click(rtl.getByRole('button', { name: 'Open folder Archive' }));
      expect(within(rtl.getByRole('navigation', { name: 'Folder path' })).getByText('Archive')).toBeInTheDocument();
    } finally {
      get.mockRestore(); set.mockRestore();
    }
  });
});

describe('#4 — shape filter, with type and search', () => {
  const SHAPES = [
    ASSET({ id: 's1', originalName: 'Wide-Banner.jpg', processingMeta: { processedDimensions: { w: 1920, h: 1080 } } }),
    ASSET({ id: 's2', originalName: 'Tall-Poster.jpg', processingMeta: { processedDimensions: { w: 1080, h: 1920 } } }),
    ASSET({ id: 's3', originalName: 'Square-Post.jpg', processingMeta: { processedDimensions: { w: 1080, h: 1080 } } }),
    ASSET({ id: 's4', originalName: 'Tall-Clip.mp4', mimeType: 'video/mp4', processingMeta: { originalDimensions: { w: 1080, h: 1920 }, processedDimensions: null } }),
    ASSET({ id: 's5', originalName: 'Unmeasured.jpg', processingMeta: null }),
  ];
  const shown = () => ['Wide-Banner.jpg', 'Tall-Poster.jpg', 'Square-Post.jpg', 'Tall-Clip.mp4', 'Unmeasured.jpg'].filter((n) => rtl.queryByText(n));

  it('filters by server-measured shape; an unmeasured file matches no shape', () => {
    assetsResponse = SHAPES;
    mount();
    const shape = rtl.getByLabelText('Shape');
    expect(shown()).toHaveLength(5);
    fireEvent.change(shape, { target: { value: 'portrait' } });
    expect(shown()).toEqual(['Tall-Poster.jpg', 'Tall-Clip.mp4']);
    fireEvent.change(shape, { target: { value: 'landscape' } });
    expect(shown()).toEqual(['Wide-Banner.jpg']);
    fireEvent.change(shape, { target: { value: 'square' } });
    expect(shown()).toEqual(['Square-Post.jpg']);
  });

  it('combines with the type tabs and the search box', () => {
    assetsResponse = SHAPES;
    mount();
    fireEvent.change(rtl.getByLabelText('Shape'), { target: { value: 'portrait' } });
    fireEvent.click(rtl.getByRole('tab', { name: /Videos/ }));
    expect(shown()).toEqual(['Tall-Clip.mp4']);
    fireEvent.click(rtl.getByRole('tab', { name: /^All/ }));
    fireEvent.change(rtl.getByLabelText('Search assets'), { target: { value: 'poster' } });
    expect(shown()).toEqual(['Tall-Poster.jpg']);
  });

  it('widens the window to a full scan, like the type filter does', () => {
    assetsResponse = SHAPES;
    mount();
    fireEvent.change(rtl.getByLabelText('Shape'), { target: { value: 'square' } });
    expect(assetRequests.at(-1)).toMatchObject({ take: 500 });
  });

  it('a shape with no matches offers the way out, and it clears the shape too', () => {
    assetsResponse = SHAPES.slice(0, 2);
    mount();
    fireEvent.change(rtl.getByLabelText('Shape'), { target: { value: 'square' } });
    expect(shown()).toEqual([]);
    fireEvent.click(rtl.getByRole('button', { name: /Clear filters/i }));
    expect(rtl.getByLabelText('Shape')).toHaveValue('all');
    expect(shown()).toHaveLength(2);
  });
});

describe('the new words speak es and zh', () => {
  afterAll(() => __setTestLocale('en'));
  it('es', () => {
    __setTestLocale('es', esMessages as Record<string, unknown>);
    mount();
    expect(rtl.getByLabelText('Forma')).toBeInTheDocument();
    expect(rtl.getByLabelText('Orden de carpetas')).toHaveDisplayValue('Usadas recientemente');
  });
  it('zh', () => {
    __setTestLocale('zh', zhMessages as Record<string, unknown>);
    mount();
    expect(rtl.getByLabelText('形状')).toBeInTheDocument();
    expect(rtl.getByLabelText('文件夹排序')).toHaveDisplayValue('最近使用');
  });
});
