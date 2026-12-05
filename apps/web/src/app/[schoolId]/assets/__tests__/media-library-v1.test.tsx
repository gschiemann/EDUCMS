/**
 * Media Library — "Calm Assets v1" render tests.
 *
 * These mount the REAL page (same pattern as the playlists suites) so a
 * passing test proves the surface is WIRED, not just that a component
 * renders in isolation — the 2026-05-12 "edits landed in a file that was
 * never mounted" lesson.
 *
 * What they lock down, all from the design handoff:
 *   §11/§25  a card carries NO destructive control; management lives behind
 *            the overflow menu.
 *   §13      selecting anything raises the contextual bar — and the page
 *            header does NOT grow bulk buttons.
 *   §17      the footer states loaded-vs-total in BOTH API modes and never
 *            claims a total it wasn't given.
 *   §6/§14   the upload strip says what it accepts, in the operator's words.
 *   §20      empty / no-results states are distinct and never lie about an
 *            unfinished load.
 */

import * as React from 'react';
import { render, screen as rtl, fireEvent, within, act } from '@testing-library/react';
import * as Mp4Inspect from '@/lib/mp4-inspect';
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
/** Every `useAssets` argument the page asked for, in order. */
let assetRequests: Array<Record<string, unknown> | undefined> = [];
let usageResponse: { data?: unknown; isLoading?: boolean; isError?: boolean } = { data: undefined, isLoading: false, isError: true };
/** What `useAssetStorageUsage` (GET /assets/storage, the organisation's allowance) answers. */
let storageUsageResponse: { data?: unknown; isLoading?: boolean; isError?: boolean } = { data: undefined, isLoading: false, isError: false };
/** Every `enabled` the page passed to `useAssetStorageUsage`, in order. */
let storageUsageEnabled: boolean[] = [];
/** What POST /assets/folders resolves to — or an Error it rejects with. */
let createFolderResult: unknown = { id: 'x' };

const query = (data: unknown) => () => ({ data, isLoading: false, isError: false, isFetching: false, refetch: jest.fn() });
const mutation = () => ({ mutateAsync: jest.fn().mockResolvedValue({ id: 'x' }), mutate: jest.fn(), isPending: false });

jest.mock('@/hooks/use-api', () => {
  const actual = jest.requireActual('@/hooks/use-api');
  return {
    normalizeAssetList: actual.normalizeAssetList,
    assetUsageQueryKey: actual.assetUsageQueryKey,
    fetchAssetUsage: jest.fn().mockRejectedValue(new Error('no usage endpoint')),
    useAssets: (params?: Record<string, unknown>) => {
      assetRequests.push(params);
      return { data: assetsResponse, isLoading: false, isError: false, isFetching: false, refetch: jest.fn() };
    },
    useAssetFolders: query(FOLDERS),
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
import { clearUploadJobs, useUploadJobStore } from '@/lib/upload-job-store';

function mount() {
  return render(<AssetsPage />);
}

beforeEach(async () => {
  clearUploadJobs(useUploadJobStore.getState().items.map(item => item.id));
  for (let i = 0; i < 12; i++) await Promise.resolve();
  assetsResponse = ASSETS;
  assetRequests = [];
  usageResponse = { data: undefined, isLoading: false, isError: true };
  storageUsageResponse = { data: undefined, isLoading: false, isError: false };
  storageUsageEnabled = [];
  createFolderResult = { id: 'x' };
  liveOptimization = new Map();
  (toast.error as jest.Mock).mockClear();
});

describe('Media Library v1 — the calm default view', () => {
  it('names the library scope in the subtitle: assets AND folders', () => {
    mount();
    expect(rtl.getByTestId('library-subtitle')).toHaveTextContent('4 assets across 2 folders');
  });

  it('the files heading counts the SCOPE it names, not the rows on screen', () => {
    // 50 rows of a 148-asset library: the heading names the library (the
    // footer says how much of it is loaded)…
    assetsResponse = { assets: Array.from({ length: 50 }, (_, i) => ASSET({ id: `z${i}`, originalName: `Z-${i}.jpg` })), total: 148 };
    const view = mount();
    expect(rtl.getByRole('heading', { name: /Recent files/ })).toHaveTextContent('Recent files 148');
    view.unmount();

    // …and once a search narrows it, the count is the matches.
    assetsResponse = { assets: ASSETS, total: 4 };
    mount();
    fireEvent.change(rtl.getByLabelText('Search the media library'), { target: { value: 'trainer' } });
    expect(rtl.getByRole('heading', { name: /Search results/ })).toHaveTextContent('Search results 1');
  });

  it('the root view renders FOLDERED assets too, not just unfoldered ones (regression)', () => {
    // A library that's mostly organized into folders — Greg's real report:
    // "Showing 50 of 112" in the footer, 3 cards on screen. Root is the
    // library's default view (unnarrowed — see the `narrowed` derivation),
    // so it must show every loaded asset regardless of folderId, and only
    // an actual folder visit narrows the grid.
    assetsResponse = {
      assets: [
        ASSET({ id: 'root-1' }),
        ASSET({ id: 'foldered-1', folderId: 'f1', originalName: 'Campaign-Hero.jpg' }),
        ASSET({ id: 'foldered-2', folderId: 'f2', originalName: 'Club-Floor.jpg' }),
      ],
      total: 3,
    };
    mount();
    expect(rtl.getByText('Campaign-Hero.jpg')).toBeInTheDocument();
    expect(rtl.getByText('Club-Floor.jpg')).toBeInTheDocument();
    expect(rtl.getByTestId('library-footer')).toHaveTextContent('All 3 assets loaded');
  });

  it('shows ONE header control — Add asset — and no bulk buttons (2026-09-14)', () => {
    mount();
    expect(rtl.getByRole('button', { name: /Add asset/i })).toBeInTheDocument();
    // Greg: "add assets, url, and generate from AI should be under one
    // button, not multiple buttons" — the standalone Upload files is gone.
    expect(rtl.queryByRole('button', { name: /^Upload files$/i })).not.toBeInTheDocument();
    // Bulk actions must not exist until something is selected (§13).
    expect(rtl.queryByTestId('asset-bulk-bar')).not.toBeInTheDocument();
  });

  it('Add asset opens a menu with Upload files, Add web URL and Generate image with AI', () => {
    mount();
    fireEvent.click(rtl.getByRole('button', { name: /Add asset/i }));
    const menu = rtl.getByRole('menu', { name: 'Add asset' });
    expect(within(menu).getByRole('menuitem', { name: 'Upload files' })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: 'Add web URL' })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: 'Generate image with AI' })).toBeInTheDocument();
  });

  it('Generate image with AI opens the generator even though the menu closes (2026-09-14)', () => {
    // The modal used to be rendered INSIDE the menu, so the click that
    // opened it also unmounted it — the item did nothing, every time.
    mount();
    fireEvent.click(rtl.getByRole('button', { name: /Add asset/i }));
    fireEvent.click(rtl.getByRole('menuitem', { name: 'Generate image with AI' }));
    expect(rtl.queryByRole('menu', { name: 'Add asset' })).not.toBeInTheDocument();
    expect(rtl.getByRole('dialog', { name: 'Generate an image with AI' })).toBeInTheDocument();
  });

  it('the upload hint is one quiet line; its tooltip lists the real accepted formats (2026-11-02)', () => {
    mount();
    const hint = rtl.getByTestId('upload-hint');
    expect(hint).toHaveTextContent('Drag files onto this page to upload · video up to 500 MB');
    // The permanent drop box is gone; the full list moved to the tooltip.
    expect(rtl.queryByTestId('upload-strip')).not.toBeInTheDocument();
    const formats = hint.getAttribute('title') ?? '';
    // 2026-10-05: the page states what storage takes TODAY — 500 MB (the Supabase
    // project limit the API clamps its 2 GB code ceiling to). It said "2 GB" and
    // then refused a 700 MB file with "Max size is 500 MB" (media beta test, L6).
    // 2026-10-05: the formats are LISTED — read from the same table the uploader
    // and the API enforce — and MOV / HEIC are among them (converted for screens).
    expect(formats).toContain(
      'Photos (JPG, PNG, WebP, GIF, BMP, ICO, HEIC), video (MP4, M4V, WebM, MOV, AVI, MKV, WMV, MPG, 3GP, TS), audio (MP3, OGG, WAV, M4A) and PDF · video up to 500 MB',
    );
    expect(formats).toContain('iPhone photos (HEIC) and videos (MOV) are converted automatically');
    // The uploader rejects SVG, so the hint must never advertise it (§6).
    expect(formats).not.toMatch(/svg/i);
    expect(hint).not.toHaveTextContent(/svg/i);
  });

  it('the file chooser offers every format the table takes — MOV, MKV, HEIC … — and never SVG (2026-10-05)', () => {
    mount();
    const accept = (document.querySelector('input[type="file"]') as HTMLInputElement).accept.split(',');
    for (const ext of ['.mov', '.avi', '.mkv', '.wmv', '.mpg', '.mpeg', '.3gp', '.ts', '.m2ts', '.mts', '.heic', '.heif', '.mp4', '.jpg', '.pdf']) {
      expect(accept).toContain(ext);
    }
    expect(accept.join(',')).not.toMatch(/svg/);
  });

  it('cards carry no destructive control — only a select box and an overflow menu', () => {
    mount();
    expect(rtl.queryByRole('button', { name: 'Delete Recovery-Lounge-August.jpg' })).not.toBeInTheDocument();
    expect(rtl.getByRole('checkbox', { name: 'Select Recovery-Lounge-August.jpg' })).toBeInTheDocument();
    expect(rtl.getByRole('button', { name: 'More actions for Recovery-Lounge-August.jpg' })).toBeInTheDocument();
  });

  it('a card prints the file kind and its SERVER-measured dimensions, never a thumbnail size', () => {
    mount();
    expect(rtl.getByText('JPG · 1920 × 1080')).toBeInTheDocument();
    // The PDF has no measured dimensions — so it prints none rather than a
    // fabricated page size (§22).
    const pdfCard = rtl.getByRole('button', { name: 'View details for Member-Welcome.pdf' });
    expect(pdfCard).toHaveTextContent('PDF');
    expect(pdfCard.textContent).not.toMatch(/×/);
  });

  it('a video still being converted is labelled as what it is — AVI, MPG, TS — not "X-MS" / "MP3" / "MP2T" (2026-10-05)', () => {
    assetsResponse = [
      ASSET({ id: 'v1', originalName: 'old-clip.avi', mimeType: 'video/x-msvideo', processingMeta: null }),
      ASSET({ id: 'v2', originalName: 'tape.mpg', mimeType: 'video/mpeg', processingMeta: null }),
      ASSET({ id: 'v3', originalName: 'broadcast.ts', mimeType: 'video/mp2t', processingMeta: null }),
      ASSET({ id: 'v4', originalName: 'song.mp3', mimeType: 'audio/mpeg', processingMeta: null }),
    ];
    mount();
    const card = (name: string) => rtl.getByRole('button', { name: `View details for ${name}` });
    expect(within(card('old-clip.avi')).getByText('AVI')).toBeInTheDocument();
    expect(within(card('tape.mpg')).getByText('MPG')).toBeInTheDocument();
    expect(within(card('tape.mpg')).queryByText('MP3')).toBeNull();
    expect(within(card('broadcast.ts')).getByText('TS')).toBeInTheDocument();
    expect(within(card('song.mp3')).getByText('MP3')).toBeInTheDocument(); // NEGATIVE CONTROL: audio is still MP3
  });

  it('a video card prints its probed dimensions AND duration (the 2026-09-24 "—" bug)', () => {
    mount();
    // originalDimensions written by ffprobe at upload; nothing client-measured
    // (the client fallback is image-only by design).
    expect(rtl.getByText('MP4 · 1920 × 1080 · 1:15')).toBeInTheDocument();
  });

  it('the detail panel shows a video\'s resolution with its duration beside it', () => {
    mount();
    fireEvent.click(rtl.getByRole('button', { name: 'More actions for Trainer-Tips-01.mp4' }));
    fireEvent.click(rtl.getByRole('menuitem', { name: 'View details' }));
    const dialog = rtl.getByRole('dialog', { name: /Asset details: Trainer-Tips-01\.mp4/ });
    expect(within(dialog).getByText('1920 × 1080 px · 1:15')).toBeInTheDocument();
  });

  it('a video that was never probed still prints an em dash, never a fabricated size', () => {
    assetsResponse = [
      ASSET({ id: 'v9', originalName: 'Unprobed.mp4', mimeType: 'video/mp4', processingMeta: null }),
    ];
    mount();
    const card = rtl.getByRole('button', { name: 'View details for Unprobed.mp4' });
    expect(card).toHaveTextContent('MP4');
    expect(card.textContent).not.toMatch(/×/);
    fireEvent.click(rtl.getByRole('button', { name: 'More actions for Unprobed.mp4' }));
    fireEvent.click(rtl.getByRole('menuitem', { name: 'View details' }));
    const dialog = rtl.getByRole('dialog', { name: /Asset details: Unprobed\.mp4/ });
    expect(dialog.textContent).not.toMatch(/\d+ × \d+/);
    expect(within(dialog).getAllByText('—').length).toBeGreaterThan(0);
  });

  it('flags only the states that change what the operator can do', () => {
    mount();
    expect(rtl.getAllByText('Pending review').length).toBeGreaterThan(0);
    // A healthy PUBLISHED asset gets no badge at all.
    expect(rtl.queryByText('Published')).not.toBeInTheDocument();
  });
});

describe('Media Library v1 — the overflow menu (§11)', () => {
  it('Download requests a storage attachment and does not open a preview tab', () => {
    assetsResponse = [ASSET({ fileUrl: 'https://project.supabase.co/storage/v1/object/public/assets/tenant/a1.jpg' })];
    const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      expect(new URL(this.href).searchParams.get('download')).toBe('Recovery-Lounge-August.jpg');
      expect(this.target).toBe('');
    });
    try {
      mount();
      fireEvent.click(rtl.getByRole('button', { name: 'More actions for Recovery-Lounge-August.jpg' }));
      fireEvent.click(rtl.getByRole('menuitem', { name: 'Download' }));
      expect(click).toHaveBeenCalledTimes(1);
    } finally {
      click.mockRestore();
    }
  });

  it('offers the six management actions, with delete separated and last', () => {
    mount();
    fireEvent.click(rtl.getByRole('button', { name: 'More actions for Recovery-Lounge-August.jpg' }));
    const menu = rtl.getByRole('menu', { name: 'Actions for Recovery-Lounge-August.jpg' });
    const labels = within(menu).getAllByRole('menuitem').map((b) => b.textContent);
    expect(labels).toEqual([
      'View details',
      'Create playlist from asset',
      'Move to folder',
      'Download',
      'Copy asset link',
      'Delete…',
    ]);
    expect(within(menu).getByRole('separator')).toBeInTheDocument();
  });

  it('View details opens the detail dialog for THAT asset', () => {
    mount();
    fireEvent.click(rtl.getByRole('button', { name: 'More actions for Trainer-Tips-01.mp4' }));
    fireEvent.click(rtl.getByRole('menuitem', { name: 'View details' }));
    expect(rtl.getByRole('dialog', { name: /Asset details: Trainer-Tips-01\.mp4/ })).toBeInTheDocument();
  });

  it('Escape closes the menu without firing an action', () => {
    mount();
    const trigger = rtl.getByRole('button', { name: 'More actions for Recovery-Lounge-August.jpg' });
    fireEvent.click(trigger);
    fireEvent.keyDown(rtl.getByRole('menu', { name: /Actions for/ }), { key: 'Escape' });
    expect(rtl.queryByRole('menu', { name: /Actions for/ })).not.toBeInTheDocument();
    expect(rtl.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('Media Library v1 — selection bar (§13)', () => {
  it('appears on the first selection, counts correctly, and clears', () => {
    mount();
    fireEvent.click(rtl.getByRole('checkbox', { name: 'Select Recovery-Lounge-August.jpg' }));
    const bar = rtl.getByTestId('asset-bulk-bar');
    expect(bar).toHaveTextContent('1 selected');

    fireEvent.click(rtl.getByRole('checkbox', { name: 'Select Trainer-Tips-01.mp4' }));
    expect(rtl.getByTestId('asset-bulk-bar')).toHaveTextContent('2 selected');

    fireEvent.click(within(rtl.getByTestId('asset-bulk-bar')).getByRole('button', { name: /Clear selection/ }));
    expect(rtl.queryByTestId('asset-bulk-bar')).not.toBeInTheDocument();
  });

  it('keeps every selection action inline — Delete included, since a one-item More menu was a click for nothing (2026-09-24)', () => {
    mount();
    fireEvent.click(rtl.getByRole('checkbox', { name: 'Select Recovery-Lounge-August.jpg' }));
    const bar = rtl.getByTestId('asset-bulk-bar');
    expect(within(bar).getByRole('button', { name: /Create playlist/ })).toBeInTheDocument();
    expect(within(bar).getByRole('button', { name: /Move to folder/ })).toBeInTheDocument();
    expect(within(bar).getByRole('button', { name: /Download/ })).toBeInTheDocument();
    expect(within(bar).getByRole('button', { name: 'Delete' })).toBeInTheDocument();
    expect(within(bar).queryByRole('button', { name: /More/ })).not.toBeInTheDocument();
  });

  it('Move to folder opens the destination picker for the selection', () => {
    mount();
    fireEvent.click(rtl.getByRole('checkbox', { name: 'Select Recovery-Lounge-August.jpg' }));
    fireEvent.click(within(rtl.getByTestId('asset-bulk-bar')).getByRole('button', { name: /Move to folder/ }));
    expect(rtl.getByText(/to which folder\?/i)).toBeInTheDocument();
  });
});

describe('Media Library v1 — pagination footer (§17)', () => {
  it('paginated API: names the loaded count AND the library total, and offers Load more', () => {
    assetsResponse = { assets: ASSETS, total: 148 };
    mount();
    const footer = rtl.getByTestId('library-footer');
    expect(footer).toHaveTextContent('Showing 4 of 148 assets');
    expect(within(footer).getByRole('button', { name: 'Load more' })).toBeInTheDocument();
  });

  it('paginated API, everything loaded: says so and drops Load more', () => {
    assetsResponse = { assets: ASSETS, total: 4 };
    mount();
    const footer = rtl.getByTestId('library-footer');
    expect(footer).toHaveTextContent('All 4 assets loaded');
    expect(within(footer).queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
  });

  it('legacy API (no total): claims only what it holds — never invents a total', () => {
    assetsResponse = ASSETS; // bare array, the old contract
    mount();
    const footer = rtl.getByTestId('library-footer');
    expect(footer).toHaveTextContent('All 4 assets loaded');
    expect(footer).not.toHaveTextContent(' of ');
  });

  it('legacy API with a filled window: says "loaded so far", not a total', () => {
    // 50 rows back from a 50-row window means there may well be more.
    assetsResponse = Array.from({ length: 50 }, (_, i) => ASSET({ id: `x${i}`, originalName: `File-${i}.jpg` }));
    mount();
    const footer = rtl.getByTestId('library-footer');
    expect(footer).toHaveTextContent('50 assets loaded so far');
    expect(within(footer).getByRole('button', { name: 'Load more' })).toBeInTheDocument();
  });

  it('type-chip counts are withheld while the library is only partly loaded (§7 truth rule)', () => {
    assetsResponse = { assets: ASSETS, total: 148 };
    mount();
    const filters = rtl.getByRole('tablist', { name: 'Media type' });
    // The All chip can show the server's real total…
    expect(within(filters).getByRole('tab', { name: /All 148/ })).toBeInTheDocument();
    // …but a per-type count would describe only the loaded page, so it is absent.
    expect(within(filters).getByRole('tab', { name: /^Images$/ })).toBeInTheDocument();
  });

  it('type-chip counts appear once the whole library is in hand', () => {
    assetsResponse = { assets: ASSETS, total: 4 };
    mount();
    const filters = rtl.getByRole('tablist', { name: 'Media type' });
    expect(within(filters).getByRole('tab', { name: /Images 2/ })).toBeInTheDocument();
    expect(within(filters).getByRole('tab', { name: /Videos 1/ })).toBeInTheDocument();
    expect(within(filters).getByRole('tab', { name: /Documents 1/ })).toBeInTheDocument();
  });
});

describe('Media Library v1 — states (§20)', () => {
  it('an empty library invites the first upload, not a shrug', () => {
    assetsResponse = { assets: [], total: 0 };
    mount();
    const empty = rtl.getByTestId('empty-library');
    expect(empty).toHaveTextContent('Add your first asset');
    expect(empty).toHaveTextContent('Upload an image, video, audio file or PDF to start building content.');
    expect(within(empty).getByRole('button', { name: 'Upload files' })).toBeInTheDocument();
    expect(within(empty).getByRole('button', { name: 'Add web URL' })).toBeInTheDocument();
  });

  it('a search with no hits offers a way out', () => {
    assetsResponse = { assets: ASSETS, total: 4 };
    mount();
    fireEvent.change(rtl.getByLabelText('Search the media library'), { target: { value: 'zzzz-nothing' } });
    const empty = rtl.getByTestId('empty-search');
    expect(empty).toHaveTextContent('No assets match');
    expect(empty).toHaveTextContent('Try another search or clear the active filter.');
    fireEvent.click(within(empty).getByRole('button', { name: 'Clear filters' }));
    expect(rtl.queryByTestId('empty-search')).not.toBeInTheDocument();
  });

  it('an unfinished load is never reported as an empty library', () => {
    // 50 rows of a bigger library, none of which match — we do NOT know the
    // library is empty of matches, and the copy must say exactly that.
    assetsResponse = { assets: Array.from({ length: 50 }, (_, i) => ASSET({ id: `y${i}`, originalName: `Other-${i}.jpg` })), total: 148 };
    mount();
    fireEvent.change(rtl.getByLabelText('Search the media library'), { target: { value: 'zzzz-nothing' } });
    const partial = rtl.getByTestId('empty-partial');
    expect(partial).toHaveTextContent('Nothing here in the 50 assets loaded so far');
    expect(partial).toHaveTextContent('Load the rest of the library to be sure.');
    expect(rtl.queryByTestId('empty-library')).not.toBeInTheDocument();
  });

  it('search covers uploader and alt text, not just the filename (§7)', () => {
    assetsResponse = {
      assets: [ASSET(), ASSET({ id: 'a9', originalName: 'Mystery.png', altText: 'a purple kettlebell', uploadedBy: { id: 'u2', email: 'coach@example.com' } })],
      total: 2,
    };
    mount();
    const box = rtl.getByLabelText('Search the media library');
    fireEvent.change(box, { target: { value: 'kettlebell' } });
    expect(rtl.getByText('Mystery.png')).toBeInTheDocument();
    expect(rtl.queryByText('Recovery-Lounge-August.jpg')).not.toBeInTheDocument();

    fireEvent.change(box, { target: { value: 'coach@example.com' } });
    expect(rtl.getByText('Mystery.png')).toBeInTheDocument();
  });

  it('stops sending q to an API that does not echo it back', async () => {
    // Legacy list endpoint: a bare array, so nothing is ever echoed.
    assetsResponse = ASSETS;
    mount();
    fireEvent.change(rtl.getByLabelText('Search the media library'), { target: { value: 'recovery' } });
    // The debounce fires, the query goes out once…
    await act(async () => { jest.advanceTimersByTime?.(400); await Promise.resolve(); });
    await new Promise((r) => setTimeout(r, 400));
    await act(async () => { await Promise.resolve(); });
    // …and after that unanswered attempt the page stops asking the server,
    // so a second term re-uses the window already in hand.
    fireEvent.change(rtl.getByLabelText('Search the media library'), { target: { value: 'trainer' } });
    await new Promise((r) => setTimeout(r, 400));
    await act(async () => { await Promise.resolve(); });
    const queriesSent = assetRequests.filter((p) => p && p.q !== undefined).map((p) => p!.q);
    expect(queriesSent).not.toContain('trainer');
    // Local filtering still works — this is a capability decision, not a
    // feature switch.
    expect(rtl.queryByText('Recovery-Lounge-August.jpg')).not.toBeInTheDocument();
    expect(rtl.getByText('Trainer-Tips-01.mp4')).toBeInTheDocument();
  });

  it('keeps sending q to an API that DOES search server-side', async () => {
    assetsResponse = { assets: ASSETS, total: 4, q: 'recovery' };
    mount();
    fireEvent.change(rtl.getByLabelText('Search the media library'), { target: { value: 'recovery' } });
    await new Promise((r) => setTimeout(r, 400));
    await act(async () => { await Promise.resolve(); });
    assetsResponse = { assets: ASSETS, total: 4, q: 'trainer' };
    fireEvent.change(rtl.getByLabelText('Search the media library'), { target: { value: 'trainer' } });
    await new Promise((r) => setTimeout(r, 400));
    await act(async () => { await Promise.resolve(); });
    const queriesSent = assetRequests.filter((p) => p && p.q !== undefined).map((p) => p!.q);
    expect(queriesSent).toContain('trainer');
  });

  it('Escape clears the search box', () => {
    assetsResponse = { assets: ASSETS, total: 4 };
    mount();
    const box = rtl.getByLabelText('Search the media library') as HTMLInputElement;
    fireEvent.change(box, { target: { value: 'recovery' } });
    expect(box.value).toBe('recovery');
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(box.value).toBe('');
  });
});

describe('Media Library v1 — folders (§9)', () => {
  it('renders compact folder cards with counts and a last-updated line', () => {
    mount();
    expect(rtl.getByRole('button', { name: 'Open folder Campaigns' })).toHaveTextContent('42 files');
    expect(rtl.getByRole('button', { name: 'Open folder Campaigns' })).toHaveTextContent('Updated 2 days ago');
  });

  it('opening a folder puts it at the end of the breadcrumb as the current page', () => {
    mount();
    fireEvent.click(rtl.getByRole('button', { name: 'Open folder Campaigns' }));
    const nav = rtl.getByRole('navigation', { name: 'Folder path' });
    expect(within(nav).getByText('Campaigns')).toHaveAttribute('aria-current', 'page');
    // The root stays a link back.
    expect(within(nav).getByRole('button', { name: 'All Files' })).toBeInTheDocument();
  });
});

/** Mount the page as `role`, restoring the SCHOOL_ADMIN store afterwards. */
function asRole(role: string, body: () => void) {
  const store = jest.requireMock('@/store/ui-store');
  const original = store.useUIStore;
  store.useUIStore = Object.assign(
    (sel: (s: unknown) => unknown) => sel({ user: { role, id: 'u9' }, token: 't' }),
    { getState: () => ({ user: { id: 'u1', tenantId: 's1' }, token: 't' }), subscribe: jest.fn(() => () => {}) },
  );
  try {
    mount();
    body();
  } finally {
    store.useUIStore = original;
  }
}

describe('Media Library v1 — read-only role', () => {
  it('disables every mutating affordance with the reason spelled out', () => {
    asRole('RESTRICTED_VIEWER', () => {
      expect(rtl.getByRole('button', { name: /Add asset/ })).toBeDisabled();
      expect(rtl.getByRole('button', { name: /Add asset/ })).toHaveAttribute('title', 'Read-only access');
    });
  });
});

/**
 * Deletion is admin-only; the rest of the library is not.
 *
 * `DELETE /assets/:id` and `DELETE /assets/folders/:folderId` are
 * `@RequireRoles(SUPER_ADMIN, DISTRICT_ADMIN, SCHOOL_ADMIN)`, while upload
 * (`POST /assets/upload`), add-by-URL (`POST /assets/url`), move
 * (`PUT /assets/:id/move`), folder create/rename (`POST|PUT /assets/folders`)
 * and create-playlist (`POST /playlists`) all list CONTRIBUTOR.
 *
 * The bug this pins: every delete control gated on `isViewer`, which is only
 * true for RESTRICTED_VIEWER — so a CONTRIBUTOR saw four enabled delete
 * affordances the API answers with 403.
 */
describe('Media Library v1 — deletion is admin-only', () => {
  const openAssetMenu = () =>
    fireEvent.click(rtl.getByRole('button', { name: 'More actions for Recovery-Lounge-August.jpg' }));
  const openFolderMenu = () =>
    fireEvent.click(rtl.getByRole('button', { name: 'Folder actions for Campaigns' }));
  const openBulkBar = () => {
    fireEvent.click(rtl.getByRole('checkbox', { name: 'Select Recovery-Lounge-August.jpg' }));
    return rtl.getByTestId('asset-bulk-bar');
  };
  const openDetail = () =>
    fireEvent.click(rtl.getByRole('button', { name: 'View details for Recovery-Lounge-August.jpg' }));

  it('a CONTRIBUTOR keeps every write it is allowed', () => {
    asRole('CONTRIBUTOR', () => {
      expect(rtl.getByRole('button', { name: /Add asset/ })).toBeEnabled();
      expect(rtl.getByRole('button', { name: /New Folder/i })).toBeEnabled();
      openAssetMenu();
      expect(rtl.getByRole('menuitem', { name: 'Move to folder' })).toBeEnabled();
      expect(rtl.getByRole('menuitem', { name: 'Create playlist from asset' })).toBeEnabled();
      openFolderMenu();
      expect(rtl.getByRole('menuitem', { name: 'Rename' })).toBeEnabled();
    });
  });

  it.each([
    ['CONTRIBUTOR', true],
    ['RESTRICTED_VIEWER', true],
    ['SCHOOL_ADMIN', false],
    ['DISTRICT_ADMIN', false],
    ['SUPER_ADMIN', false],
  ])('%s: every delete affordance disabled=%s', (role, denied) => {
    asRole(role, () => {
      const check = (el: HTMLElement) => (denied ? expect(el).toBeDisabled() : expect(el).toBeEnabled());

      openAssetMenu();
      check(rtl.getByRole('menuitem', { name: 'Delete…' }));

      openFolderMenu();
      check(rtl.getByRole('menuitem', { name: /Delete folder/ }));

      const bar = openBulkBar();
      check(within(bar).getByRole('button', { name: 'Delete' }));

      openDetail();
      check(rtl.getByRole('button', { name: /Delete asset/ }));
    });
  });

  it('names the real reason on the blocked control, not "read-only"', () => {
    asRole('CONTRIBUTOR', () => {
      openAssetMenu();
      expect(rtl.getByRole('menuitem', { name: 'Delete…' }))
        .toHaveAttribute('title', 'Only an admin can delete files');
    });
  });
});

describe('Media Library v1 — upload queue phases (§14)', () => {
  it('shows automatic fast-start preparation as information, not a warning', async () => {
    const inspected = jest.spyOn(Mp4Inspect, 'inspectVideoFile').mockResolvedValue({
      container: 'mp4', facts: { codec: 'h264', profile: 'High', level: 40, pixFmt: 'yuv420p',
        width: 1920, height: 1080, fps: 30, bitrateKbps: 8_000, fastStart: false,
        variableFrameRate: false, audio: null, container: 'mp4' },
    });
    let finish!: (result: DirectUpload.CompletedAsset) => void;
    const upload = jest.spyOn(DirectUpload, 'uploadAssetDirect').mockImplementation(
      () => new Promise((resolve) => { finish = resolve; }),
    );
    try {
      mount();
      const input = document.querySelector('input[type="file"]') as HTMLInputElement;
      await act(async () => {
        fireEvent.change(input, { target: { files: [new File(['video'], 'Canva.mp4', { type: 'video/mp4' })] } });
      });
      const note = rtl.getByTestId('upload-encode');
      expect(note).toHaveAttribute('data-encode-status', 'optimizing');
      expect(note).toHaveTextContent("We'll optimize this video for faster startup after upload.");
      expect(note).not.toHaveTextContent(/May hitch|Technical details|Playback index|Suggested changes/);
      await act(async () => { finish({
        id: 'new-video', fileUrl: 'https://cdn.example.com/new-video.mp4', mimeType: 'video/mp4',
        fileSize: 5, fileHash: null, originalName: 'Canva.mp4', status: 'PUBLISHED',
        altText: null, posterUrl: null,
      }); });
      expect(rtl.queryByTestId('upload-encode')).not.toBeInTheDocument();
    } finally {
      inspected.mockRestore();
      upload.mockRestore();
    }
  });

  it('keeps an actionable playback warning when upload can only fix fast start', async () => {
    const inspected = jest.spyOn(Mp4Inspect, 'inspectVideoFile').mockResolvedValue({
      container: 'mp4', facts: { codec: 'h264', profile: 'High', level: 40, pixFmt: 'yuv420p',
        width: 1920, height: 1080, fps: 60, bitrateKbps: 8_000, fastStart: false,
        variableFrameRate: false, audio: null, container: 'mp4' },
    });
    const upload = jest.spyOn(DirectUpload, 'uploadAssetDirect').mockImplementation(
      (_file, opts) => new Promise((_resolve, reject) => { opts?.signal?.addEventListener('abort', () => reject(new DOMException('Cancelled', 'AbortError')), { once: true }); }),
    );
    try {
      mount();
      const input = document.querySelector('input[type="file"]') as HTMLInputElement;
      await act(async () => {
        fireEvent.change(input, { target: { files: [new File(['video'], 'Canva.mp4', { type: 'video/mp4' })] } });
      });
      const warning = rtl.getByTestId('upload-encode');
      expect(warning).toHaveAttribute('data-encode-status', 'amber');
      expect(warning).toHaveTextContent('May hitch or start slowly on some screens');
      expect(warning).toHaveTextContent("We'll optimize this video for faster startup after upload.");
      expect(warning).toHaveTextContent('Technical details');
      expect(warning).toHaveTextContent('above 30');
      expect(warning).not.toHaveTextContent('Playback index is at the end');
    } finally {
      inspected.mockRestore();
      upload.mockRestore();
    }
  });

  it('a file the server refuses as unplayable shows the plain words on its row (2026-10-05)', async () => {
    // Cut from the producer: complete-upload's 422 for an MP4 cut off mid-way
    // (apps/api/src/assets/upload-content-verdict.ts refusalFor('ends-early')).
    const body = {
      code: 'ASSET_VIDEO_UNPLAYABLE',
      reason: 'ends-early',
      message: "This isn't a playable video — the file may be damaged or incomplete. Export it again and upload the new copy.",
    };
    const upload = jest.spyOn(DirectUpload, 'uploadAssetDirect').mockRejectedValue(
      new DirectUpload.DirectUploadError('server', 'SERVER SENTENCE', 422, 'api', body.code, body),
    );
    try {
      mount();
      const input = document.querySelector('input[type="file"]') as HTMLInputElement;
      await act(async () => {
        fireEvent.change(input, { target: { files: [new File(['cut'], 'gym-loop.mp4', { type: 'video/mp4' })] } });
      });
      await act(async () => { await Promise.resolve(); });
      const queue = rtl.getByTestId('upload-queue');
      expect(queue).toHaveTextContent('gym-loop.mp4');
      expect(queue).toHaveTextContent('Failed');
      expect(queue).toHaveTextContent(body.message);
      expect(queue).not.toHaveTextContent('Ready');
    } finally {
      upload.mockRestore();
    }
  });

  it('a rejected file never enters the queue as Uploading — it names the fix', async () => {
    const upload = jest.spyOn(DirectUpload, 'uploadAssetDirect');
    try {
      mount();
      const input = document.querySelector('input[type="file"]') as HTMLInputElement;
      const svg = new File(['<svg/>'], 'logo.svg', { type: 'image/svg+xml' });
      const flash = new File(['x'], 'old-clip.flv', { type: 'video/x-flv' });
      Object.defineProperty(input, 'files', { value: [svg, flash], configurable: true });
      await act(async () => { fireEvent.change(input); });

      const queue = rtl.getByTestId('upload-queue');
      expect(queue).toHaveTextContent('logo.svg');
      expect(queue).toHaveTextContent('Failed');
      expect(queue).toHaveTextContent("SVG can't be uploaded as content");
      expect(queue).toHaveTextContent('Settings → Organization → Logo & colors takes SVG safely');
      // An unknown kind of file is told what IS taken — the same lists as the strip.
      expect(queue).toHaveTextContent("old-clip.flv can't be uploaded. Upload photos (JPG, PNG, WebP, GIF, BMP, ICO, HEIC), video (MP4, M4V, WebM, MOV, AVI, MKV, WMV, MPG, 3GP, TS)");
      expect(queue).not.toHaveTextContent('Ready');
      expect(upload).not.toHaveBeenCalled();
    } finally {
      upload.mockRestore();
    }
  });

  it('an iPhone video (.mov), an AVCHD clip with NO type and a HEIC photo are TAKEN — sent to the uploader, not refused (2026-10-05)', async () => {
    const upload = jest.spyOn(DirectUpload, 'uploadAssetDirect').mockImplementation((_file, opts) => new Promise((_resolve, reject) => { opts?.signal?.addEventListener('abort', () => reject(new DOMException('Cancelled', 'AbortError')), { once: true }); }));
    try {
      mount();
      const input = document.querySelector('input[type="file"]') as HTMLInputElement;
      const files = [
        new File(['x'], 'IMG_0042.MOV', { type: 'video/quicktime' }),
        new File(['x'], '00012.MTS', { type: '' }),
        new File(['x'], 'IMG_0043.HEIC', { type: 'image/heic' }),
      ];
      Object.defineProperty(input, 'files', { value: files, configurable: true });
      await act(async () => { fireEvent.change(input); });
      await act(async () => { await Promise.resolve(); });

      const queue = rtl.getByTestId('upload-queue');
      for (const f of files) expect(queue).toHaveTextContent(f.name);
      expect(queue).not.toHaveTextContent('Failed');
      expect(upload.mock.calls.map(([f]) => (f as File).name).sort()).toEqual(['00012.MTS', 'IMG_0042.MOV', 'IMG_0043.HEIC']);
    } finally {
      upload.mockRestore();
    }
  });

  it('an oversized file is refused with the real limit, before any network call', async () => {
    mount();
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    // Video over the 2 GB code ceiling: refused here, naming the limit storage
    // takes today (500 MB) — not the ceiling (2026-10-05).
    const big = new File(['x'], 'huge.mp4', { type: 'video/mp4' });
    Object.defineProperty(big, 'size', { value: 2.5 * 1024 * 1024 * 1024 });
    // Anything else keeps the 500 MB outer cap.
    const pdf = new File(['x'], 'scan.pdf', { type: 'application/pdf' });
    Object.defineProperty(pdf, 'size', { value: 600 * 1024 * 1024 });
    // A 0-byte file says it is empty.
    const empty = new File([], 'blank.jpg', { type: 'image/jpeg' });
    Object.defineProperty(input, 'files', { value: [big, pdf, empty], configurable: true });
    await act(async () => { fireEvent.change(input); });

    const queue = rtl.getByTestId('upload-queue');
    expect(queue).toHaveTextContent('File exceeds 500 MB (this one is 2.50 GB)');
    expect(queue).toHaveTextContent('File exceeds 500 MB (this one is 600.0 MB)');
    expect(queue).toHaveTextContent('This file is empty (0 bytes). Export it again and upload the new copy.');
  });
});

describe('Media Library — videos being optimized for screens (2026-09-23)', () => {
  const VIDEO = (job: Record<string, unknown> | null, over: Record<string, unknown> = {}) =>
    ASSET({ id: 'v1', originalName: 'Gym-4K.mp4', mimeType: 'video/mp4', fileSize: 1_503_238_553, transcodeJob: job, processingMeta: null, ...over });

  it('a queued/running transcode says so on the tile, with its progress', () => {
    assetsResponse = [VIDEO({ status: 'running', reason: null, progress: 42, sourceBytes: 1_503_238_553, outputBytes: null, finishedAt: null })];
    mount();
    expect(rtl.getByTestId('video-optimizing')).toHaveTextContent('Optimizing for screens… 42%');
  });

  it('the poll’s fresher answer wins over the list row', () => {
    assetsResponse = [VIDEO({ status: 'queued', reason: null, progress: null, sourceBytes: 1_503_238_553, outputBytes: null, finishedAt: null })];
    liveOptimization = new Map([['v1', { status: 'running', reason: null, progress: 77, sourceBytes: 1_503_238_553, outputBytes: null, finishedAt: null }]]);
    mount();
    expect(rtl.getByTestId('video-optimizing')).toHaveTextContent('Optimizing for screens… 77%');
  });

  it('completed optimization stays off previews and is available in file details', () => {
    assetsResponse = [
      VIDEO({ status: 'done', reason: 'swapped', progress: 100, sourceBytes: 1_000_000_000, outputBytes: 220_000_000, finishedAt: iso(1) }, { fileSize: 220_000_000 }),
      VIDEO({ status: 'skipped', reason: 'not-smaller', progress: null, sourceBytes: 5_000_000, outputBytes: 6_000_000, finishedAt: iso(1) }, { id: 'v2', originalName: 'Small.mp4' }),
    ];
    mount();
    expect(rtl.queryByTestId('video-optimized')).not.toBeInTheDocument();
    expect(rtl.queryByTestId('video-optimizing')).not.toBeInTheDocument();
    fireEvent.click(rtl.getByRole('button', { name: 'View details for Gym-4K.mp4' }));
    expect(rtl.getByTestId('video-optimized-detail')).toHaveTextContent('Optimization complete:');
    expect(rtl.getByText('Ready to use')).toBeInTheDocument();
    expect(rtl.queryByText('Published')).not.toBeInTheDocument();
  });

  it('an open detail panel follows the finished list row after the progress poll stops', () => {
    assetsResponse = [VIDEO({ status: 'running', progress: 48, sourceBytes: 1_000_000_000 })];
    const view = mount();
    fireEvent.click(rtl.getByRole('button', { name: 'View details for Gym-4K.mp4' }));
    expect(rtl.getAllByTestId('video-optimizing')).toHaveLength(2);
    assetsResponse = [VIDEO({ status: 'done', reason: 'swapped', progress: 100, sourceBytes: 1_000_000_000, outputBytes: 220_000_000, finishedAt: iso(1) }, { fileSize: 220_000_000, fileUrl: 'https://cdn.example.com/optimized.mp4' })];
    liveOptimization = new Map();
    view.rerender(<AssetsPage />);
    expect(rtl.queryByTestId('video-optimizing')).not.toBeInTheDocument();
    expect(rtl.getByTestId('video-optimized-detail')).toHaveTextContent('Optimization complete:');
    expect(document.querySelector('video[controls]')).toHaveAttribute('src', 'https://cdn.example.com/optimized.mp4');
    const dialog = rtl.getByRole('dialog', { name: 'Asset details: Gym-4K.mp4' });
    expect(dialog).toHaveTextContent('209.8 MB');
  });
});

describe('a new folder opens itself', () => {
  /** Create a folder from the page's own control, as an operator does. */
  const createFolder = async (name = 'Fall Festival') => {
    fireEvent.click(rtl.getByRole('button', { name: 'New Folder' }));
    fireEvent.change(rtl.getByLabelText('New folder name'), {
      target: { value: name },
    });
    await act(async () => {
      fireEvent.click(rtl.getByRole('button', { name: 'Create' }));
    });
  };

  it('lands the operator inside the folder they just made', async () => {
    // Greg, live-testing: "when i create a new folder in the assets menu
    // it should take me directly into that new folder to upload content."
    // It used to create the folder and leave you standing at the root, so
    // the next thing you did was hunt for what you had just made.
    createFolderResult = { id: 'f2' }; // 'Club photography' in FOLDERS
    mount();
    expect(rtl.getByLabelText('Folder path')).not.toHaveTextContent(
      'Club photography',
    );

    await createFolder();

    const path = rtl.getByLabelText('Folder path');
    expect(path).toHaveTextContent('Club photography');
    // …and it is the folder you are STANDING in, not a link you could
    // follow — which is what makes the next upload land there.
    expect(within(path).getByText('Club photography')).toHaveAttribute(
      'aria-current',
      'page',
    );
  });

  it('counts the folder you are in, not the library you left', async () => {
    // The All chip read the whole library everywhere, so a folder that
    // held one picture showed "All 2" beside "Images 1" — and an empty
    // one showed "All 13" over a grid that said it was empty.
    assetsResponse = {
      assets: [
        ASSET({ id: 'root-1' }),
        ASSET({ id: 'in-f2', folderId: 'f2', originalName: 'Club-Hero.jpg' }),
      ],
      total: 2,
    };
    createFolderResult = { id: 'f2' };
    mount();
    expect(rtl.getByRole('tab', { name: /^All \d+$/ })).toHaveTextContent('2');

    await createFolder();

    expect(rtl.getByRole('tab', { name: /^All \d+$/ })).toHaveTextContent('1');
    expect(rtl.getByRole('tab', { name: /^Images/ })).toHaveTextContent('1');
  });

  it('closes the name box only once the folder really exists', async () => {
    createFolderResult = new Error('A folder called that already exists.');
    mount();
    await createFolder();

    // The old code awaited the create with no catch: the rejection went
    // unhandled, the box stayed open with the name still in it, and
    // nothing on screen said why nothing had happened.
    expect(toast.error).toHaveBeenCalledWith(
      'A folder called that already exists.',
    );
    expect(rtl.getByLabelText('New folder name')).toHaveValue('Fall Festival');
    expect(rtl.getByLabelText('Folder path')).toHaveTextContent('All Files');
  });
});

describe('Media Library — the organisation storage allowance line (2026-09-24)', () => {
  // GET /assets/storage: max(10 GB, 5 GB × paired screens), pooled at the organisation.
  const GiB = 1024 * 1024 * 1024;
  const usage = (over: Record<string, unknown> = {}) => ({
    usedBytes: Math.round(2.3 * GiB),
    includedBytes: 50 * GiB,
    screens: 10,
    percent: 5,
    warn: false,
    ...over,
  });

  it('an admin sees "Storage: 2.3 GB of 50 GB" in the header, with the by-kind breakdown beside it', () => {
    storageUsageResponse = { data: usage() };
    mount();
    const line = rtl.getByTestId('library-storage');
    expect(line).toHaveTextContent('Storage: 2.3 GB of 50 GB');
    expect(line).toHaveTextContent('videos 292.2 MB (2)');
    expect(line).not.toHaveAttribute('data-storage-warn');
    expect(line.className).not.toMatch(/amber/);
    // The page asked for the allowance — an admin may.
    expect(storageUsageEnabled.length).toBeGreaterThan(0);
    expect(storageUsageEnabled.every((v) => v === true)).toBe(true);
  });

  it('at 80 % and above the line is amber and says "almost full"', () => {
    storageUsageResponse = { data: usage({ usedBytes: 42 * GiB, percent: 84, warn: true }) };
    mount();
    const line = rtl.getByTestId('library-storage');
    expect(line).toHaveTextContent('Storage: 42 GB of 50 GB — almost full');
    expect(line).toHaveAttribute('data-storage-warn', 'true');
    expect(line.className).toMatch(/text-amber-700/);
  });

  it('with no allowance answer (a refusal, or still loading) the plain used-by-kind line stays', () => {
    storageUsageResponse = { data: undefined, isError: true };
    mount();
    const line = rtl.getByTestId('library-storage');
    expect(line).toHaveTextContent('295.5 MB used');
    expect(line).not.toHaveTextContent('Storage:');
  });

  it('a CONTRIBUTOR never asks for the allowance — the endpoint is admin-only and would answer 403', () => {
    asRole('CONTRIBUTOR', () => {
      expect(storageUsageEnabled.length).toBeGreaterThan(0);
      expect(storageUsageEnabled.every((v) => v === false)).toBe(true);
    });
  });
});

// 2026-12-05 — a Spanish operator must not meet the library's own words in
// English (file and folder names are customer content and stay as they are).
describe('Media Library v1 — under the es catalogue', () => {
  beforeAll(() => __setTestLocale('es', esMessages as Record<string, unknown>));
  afterAll(() => __setTestLocale('en'));

  it('folder cards, the footer and the search box speak Spanish', () => {
    mount();
    const card = rtl.getByRole('button', { name: 'Abrir la carpeta Campaigns' });
    expect(card).toHaveTextContent('42 archivos');
    expect(card).toHaveTextContent('Actualizada hace 2 días');
    expect(card).not.toHaveTextContent('Updated');
    expect(rtl.getByTestId('library-footer')).not.toHaveTextContent('assets loaded');
    expect(rtl.getByLabelText('Buscar en la biblioteca de medios')).toBeInTheDocument();
    const text = document.body.textContent ?? '';
    for (const english of ['Folders', 'View all folders', 'Load more', 'Couldn’t load the Media Library']) {
      expect(text).not.toContain(english);
    }
  });
});
