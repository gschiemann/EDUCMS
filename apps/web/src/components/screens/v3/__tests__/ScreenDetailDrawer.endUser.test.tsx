/**
 * The drawer for an end user (2026-10-22). Greg, on L55VEC's Overview: "the
 * overview screen has so much shit in it again, make sure we only show useful
 * items here to an end user". These pin the rules: a silent live channel is
 * not a banner, an old or invisible video blip is not red, one video verdict,
 * and the support material lives under Technical details — closed, and
 * fetching nothing until opened. Real problems keep their banner. Every
 * fixture is made up.
 */
import * as React from 'react';
import { act, cleanup, fireEvent, render, screen as rtl, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { __setTestLocale } from '../../../../../test-mocks/next-intl';
import es from '@/i18n/messages/es.json';
import zh from '@/i18n/messages/zh.json';
import { ScreenDetailDrawer } from '../ScreenDetailDrawer';
import { appConfirm } from '@/components/ui/app-dialog';
import { buildScreenOps, type OpsScreen } from '../screenOps';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let playbackData: any;
const interruptionsCalls: unknown[][] = [];
const usbCalls: unknown[][] = [];

jest.mock('@/hooks/use-api', () => ({
  useRefreshWeb: () => ({ mutate: jest.fn(), isPending: false }),
  useUpdateScreen: () => ({ mutate: jest.fn(), mutateAsync: jest.fn(), isPending: false }),
  useSetScreenOrientation: () => ({ mutate: jest.fn(), isPending: false }),
  useForceApkUpdate: () => ({ mutate: jest.fn(), isPending: false }),
  useDeleteScreen: () => ({ mutate: jest.fn(), isPending: false }),
  useScreenEvents: () => ({ data: { events: [] }, isLoading: false, isError: false }),
  useScreenDeviceInventory: () => ({ data: undefined, isLoading: false, isError: false }),
  useScreenPlaybackCapability: (_id: string, enabled: boolean) => ({ data: enabled ? playbackData : undefined, isLoading: false, isError: false }),
  // The Overview's interruptions section (2026-10-18): nothing recorded yet.
  useScreenInterruptions: (...args: unknown[]) => { interruptionsCalls.push(args); return { data: undefined, isLoading: false, isError: false }; },
  // The USB drive line (2026-10-26): nothing reported yet.
  useScreenUsbEvents: (...args: unknown[]) => { usbCalls.push(args); return { data: undefined, isLoading: false, isError: false }; },
  useClearPlaybackDemotion: () => ({ mutate: jest.fn(), isPending: false }),
}));
jest.mock('@/lib/store', () => ({
  useAppStore: (sel: (s: unknown) => unknown) => sel({ user: { id: 'u1', role: 'SCHOOL_ADMIN' } }),
}));
// The Settings tab mounts the shared settings sections through next/dynamic;
// these suites are about the drawer itself.
jest.mock('next/dynamic', () => () => () => null);
jest.mock('@/hooks/use-overlay-lock', () => ({ useOverlayLock: () => {} }));
jest.mock('@/lib/api-client', () => ({ apiFetch: jest.fn(async () => ({ success: true })) }));
jest.mock('@/components/ui/app-dialog', () => ({ appConfirm: jest.fn(async () => true) }));

const NOW = Date.parse('2026-10-22T15:00:00.000Z');
const HOUR = 3_600_000;
const ago = (ms: number) => new Date(NOW - ms).toISOString();

/** The playlist this screen is scheduled to play: one video, `clip.mp4`. */
const CLIP_PLAYLIST = {
  id: 'pl-1', name: 'Lobby loop',
  items: [{ id: 'it-1', sequenceOrder: 0, durationMs: 10_000,
    asset: { id: 'as-1', fileUrl: 'https://example.test/media/clip.mp4', mimeType: 'video/mp4', originalName: 'clip.mp4', fileHash: 'c'.repeat(64) } }],
};

function screenRow(over: Partial<OpsScreen> = {}, opts: { withVideo?: boolean } = { withVideo: true }) {
  const screen: OpsScreen = {
    id: 'scr-test-1', name: 'Test lobby screen', status: 'ONLINE',
    lastPingAt: new Date(NOW - 8_000).toISOString(),
    renderHealth: 'OK', renderStale: false,
    lastRenderedAt: new Date(NOW - 20_000).toISOString(), lastRenderedHash: 'content:9f2',
    pendingRefreshAt: null, pushChannel: 'live', authState: 'PROVEN',
    hardwareModel: 'Test Wall Display', resolution: '3840x2160',
    ...over,
  };
  const schedules = opts.withVideo ? [{ id: 'sc-1', playlistId: 'pl-1', screenId: 'scr-test-1', priority: 0, isActive: true }] : [];
  const playlists = opts.withVideo ? [CLIP_PLAYLIST] : [];
  return buildScreenOps({ screens: [screen], schedules, playlists, deployedSha: null, now: NOW }).rows[0];
}

function renderDrawer(row: ReturnType<typeof screenRow>) {
  const qc = new QueryClient({ defaultOptions: { mutations: { retry: false }, queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ScreenDetailDrawer
        row={row}
        placeName="Test group"
        previewHref={null}
        canControl
        groups={[]}
        now={NOW}
        onClose={jest.fn()}
        onOpenDisplaySchedule={jest.fn()}
        pushState={undefined}
        onPushApk={jest.fn()}
        apkPending={false}
        onRefreshWeb={jest.fn()}
        refreshWebPending={false}
      />
    </QueryClientProvider>,
  );
}


/**
 * Device details and measurements (was the Overview's Technical details) live
 * in Settings → Support tools since 2026-12-11. Both disclosures start closed
 * and render nothing until opened.
 */
function openTechnicalDetails() {
  fireEvent.click(rtl.getByRole('tab', { name: 'Settings' }));
  for (const id of ['screen-support-tools', 'screen-technical-details']) {
    const d = rtl.getByTestId(id) as HTMLDetailsElement;
    act(() => {
      d.open = true;
      d.dispatchEvent(new Event('toggle'));
    });
  }
}


/** L55VEC's sample: 5 of 1,032 frames, three pauses worth 0.1 s, two days old. */
const OLD_BLIP = {
  url: 'https://example.test/media/clip.mp4', totalFrames: 1032, droppedFrames: 5,
  stalls: 3, stalledMs: 100, width: 2160, height: 3338, at: ago(49 * HOUR),
};

const SMOOTH = {
  screenId: 'scr-test-1', summary: 'smooth', declared: null, demotions: [],
  capability: {
    deviceClass: null, maxShortEdge: 2160, stuttersAtShortEdge: null, maxFps: null, maxUnitConcurrentVideos: null,
    evidence: 'measured-screen', concurrencyEvidence: 'unknown', evidenceAt: null, classScreens: 1, stale: false,
  },
  files: [{ sha256: 'a'.repeat(64), name: 'Promo.mp4', verdict: 'smooth', droppedPct: 0.1, samples: 100, settledSamples: 100,
    excludedSamples: 0, excludedReason: null, copy: null, width: 1920, height: 1080, unitConcurrentMax: 1 }],
};

beforeEach(() => {
  Element.prototype.scrollIntoView = jest.fn();
  playbackData = undefined;
  interruptionsCalls.length = 0;
  usbCalls.length = 0;
});

describe('ScreenDetailDrawer for an end user (2026-10-22)', () => {
  it('removing a screen says it stops receiving emergency alerts, on the button and in the question', async () => {
    renderDrawer(screenRow());
    fireEvent.click(rtl.getByRole('tab', { name: 'Settings' }));
    const remove = rtl.getByRole('button', { name: /Remove this screen/ });
    expect(remove).toHaveTextContent('Stops content and emergency alerts until it is paired again.');
    await act(async () => { fireEvent.click(remove); });
    expect(appConfirm).toHaveBeenCalledWith(expect.objectContaining({
      message: expect.stringContaining('no longer receives emergency alerts until you pair it again'),
    }));
  });

  it('a silent live channel is no banner; the fact waits under Technical details', () => {
    renderDrawer(screenRow({ pushChannel: 'stale', lastPushConnectedAt: ago(14 * HOUR) }));
    expect(rtl.queryByText(/Push delayed/)).not.toBeInTheDocument();
    openTechnicalDetails();
    expect(rtl.getByTestId('screen-live-link')).toHaveTextContent('Live connection: down since 14h ago.');
  });

  it('a real problem still gets its banner: offline', () => {
    renderDrawer(screenRow({ status: 'OFFLINE', lastPingAt: ago(2 * HOUR) }));
    const dialog = rtl.getByRole('dialog');
    expect(within(dialog).getByTestId('screen-status-sentence')).toHaveTextContent('Offline · 2 hours');
  });

  it.each([['es', es, 'Sin conexión · 31 minutos'], ['zh', zh, '离线 · 31 分钟']])('how long it has been offline follows the page language (%s)', (locale, messages, line) => {
    __setTestLocale(locale, messages as Record<string, unknown>);
    try {
      renderDrawer(screenRow({ status: 'OFFLINE', lastPingAt: ago(31 * 60_000) }));
      expect(rtl.getByTestId('screen-status-sentence')).toHaveTextContent(line);
      expect(rtl.getByRole('dialog')).not.toHaveTextContent(/minutes/);
    } finally {
      cleanup();
      __setTestLocale('en');
    }
  });

  it('an old, invisible video blip is never red on the Overview', () => {
    renderDrawer(screenRow({ lastVideoReport: OLD_BLIP }));
    expect(rtl.queryByText('Stuttered on this screen')).not.toBeInTheDocument();
    expect(rtl.queryByTestId('screen-video-playback')).not.toBeInTheDocument();
    openTechnicalDetails();
    const sample = rtl.getByTestId('screen-video-playback');
    expect(sample).toHaveAttribute('data-video-news', 'false');
    expect(sample.className).not.toMatch(/rose|amber/);
    // Plain line up top; the raw counters wait under "For support".
    expect(rtl.getByTestId('screen-video-plain')).toHaveTextContent('Stuttered on this screen');
    expect(sample).not.toHaveTextContent('frames dropped (');
    expect(rtl.getByTestId('screen-support-video')).toHaveTextContent('5 of 1,032 frames dropped (0.5%)');
    expect(within(sample).queryByText(/Open this file in Assets/)).not.toBeInTheDocument();
  });

  it('a recent, visible stutter is news: it stays on the Overview, in colour', () => {
    renderDrawer(screenRow({
      lastVideoReport: { url: 'https://example.test/media/clip.mp4', totalFrames: 1000, droppedFrames: 80, at: ago(10 * 60_000) },
    }));
    const card = rtl.getByTestId('screen-content-card');
    const sample = within(card).getByTestId('screen-video-playback');
    expect(sample).toHaveAttribute('data-video-news', 'true');
    expect(sample).toHaveTextContent('Stuttered on this screen');
    expect(sample.className).toMatch(/rose/);
  });

  it('a measurement of a video the screen is NOT playing now is hidden (the current-file match)', () => {
    // Scheduled: clip.mp4. The sample is from an older playlist's old.mp4.
    renderDrawer(screenRow({
      lastVideoReport: { url: 'https://example.test/media/old.mp4', totalFrames: 1000, droppedFrames: 80, at: ago(10 * 60_000) },
    }));
    expect(rtl.queryByTestId('screen-video-playback')).not.toBeInTheDocument();
    openTechnicalDetails();
    expect(rtl.queryByTestId('screen-video-playback')).not.toBeInTheDocument();
    expect(rtl.queryByTestId('screen-support-video')).not.toBeInTheDocument();
    // And the file playing now does show.
    cleanup();
    renderDrawer(screenRow({
      lastVideoReport: { url: 'https://example.test/media/clip.mp4?x=1', totalFrames: 1000, droppedFrames: 0, at: ago(60_000) },
    }));
    openTechnicalDetails();
    expect(rtl.getByTestId('screen-video-playback')).toHaveTextContent('Playing smoothly — no dropped frames reported');
  });

  it('with no video scheduled, no old measurement is shown as current', () => {
    renderDrawer(screenRow({
      lastVideoReport: { url: 'https://example.test/media/clip.mp4', totalFrames: 1000, droppedFrames: 0, at: ago(60_000) },
    }, { withVideo: false }));
    openTechnicalDetails();
    expect(rtl.queryByTestId('screen-video-playback')).not.toBeInTheDocument();
  });

  it('older per-file measurements sit behind "Earlier videos"; the disclaimer appears once, under For support', () => {
    playbackData = { ...SMOOTH, files: [
      { ...SMOOTH.files[0], sha256: 'c'.repeat(64), name: 'clip.mp4' },
      { ...SMOOTH.files[0], sha256: 'd'.repeat(64), name: 'old.mp4' },
    ] };
    renderDrawer(screenRow());
    openTechnicalDetails();
    const now = within(rtl.getByTestId('screen-playback-files'));
    expect(now.getByText('clip.mp4')).toBeInTheDocument();
    expect(now.queryByText('old.mp4')).not.toBeInTheDocument();
    const earlier = rtl.getByTestId('screen-playback-earlier') as HTMLDetailsElement;
    expect(earlier.open).toBe(false);
    expect(within(earlier).getByText('old.mp4')).toBeInTheDocument();
    const tech = rtl.getByTestId('screen-technical-details');
    expect(within(tech).getAllByText(/we can’t see the panel itself/)).toHaveLength(1);
    expect(within(rtl.getByTestId('screen-support-details')).getByTestId('screen-support-disclaimer')).toBeInTheDocument();
  });

  it('one video verdict on the Overview; the per-file list only under Technical details', () => {
    playbackData = { ...SMOOTH, files: [{ ...SMOOTH.files[0], sha256: 'c'.repeat(64), name: 'clip.mp4' }] };
    renderDrawer(screenRow());
    expect(rtl.getByTestId('screen-playback-summary')).toHaveTextContent('Plays video smoothly');
    expect(rtl.queryByTestId('screen-playback-files')).not.toBeInTheDocument();
    openTechnicalDetails();
    expect(rtl.getByTestId('screen-playback-files')).toBeInTheDocument();
    // The verdict is not drawn twice: it belongs to the Overview alone.
    expect(rtl.queryAllByTestId('screen-playback-summary')).toHaveLength(0);
  });

  it('a screen with nothing measured says nothing about video on the Overview', () => {
    playbackData = { ...SMOOTH, summary: 'unknown', files: [] };
    renderDrawer(screenRow());
    // The panel's own size is a fact and may show; a smoothness claim may not.
    expect(rtl.queryByTestId('screen-playback-summary')).not.toBeInTheDocument();
  });

  it('Device details and measurements start closed and fetch nothing until opened', () => {
    renderDrawer(screenRow());
    fireEvent.click(rtl.getByRole('tab', { name: 'Settings' }));
    const support = rtl.getByTestId('screen-support-tools') as HTMLDetailsElement;
    expect(support.open).toBe(false);
    expect(rtl.queryByTestId('screen-technical-details')).not.toBeInTheDocument();
    expect(interruptionsCalls).toHaveLength(0);
    expect(usbCalls).toHaveLength(0);
    openTechnicalDetails();
    expect(interruptionsCalls.length).toBeGreaterThan(0);
    expect(usbCalls.length).toBeGreaterThan(0);
  });
});
