/**
 * Render-level proof for the Calm Operations v3 Screens surface.
 *
 * The derivation matrix is pinned in screenOps.test.ts; THIS suite proves the
 * operator actually SEES it — worst-first grouping with healthy groups
 * collapsed, single-select chips with a path back to All, the drawer's tabs
 * and focus behaviour, and the `?screen=` deep link. "Verify the render tree"
 * (apps/web/CLAUDE.md rule 9 / docs/governance/AUDIT-SURFACE.md §21): a green derivation that nothing mounts is not a
 * feature.
 */
import * as React from 'react';
import { render, screen as rtl, fireEvent, within, act, cleanup, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ScreenOperationsV3 } from '../ScreenOperationsV3';
import type { OpsScreen } from '../screenOps';
import { __setTestLocale } from '../../../../../test-mocks/next-intl';
import esMessages from '@/i18n/messages/es.json';

const refreshMutate = jest.fn();
const createGroupMutate = jest.fn();
const uploadFloorMutate = jest.fn(async () => ({ id: 'fp1' }));
const updateGroupMutate = jest.fn();
const deleteGroupMutate = jest.fn();
const updateScreenMutate = jest.fn();
const setOrientationMutate = jest.fn();
const forceApkMutate = jest.fn();
const deleteScreenMutate = jest.fn();

const setCanvasMutate = jest.fn();
const setConsoleMutate = jest.fn();
const setHardwareMutate = jest.fn();
const setSyncOffsetMutate = jest.fn();

// The group ⋮'s "Calibrate sync…" entry is a link built from the route's
// schoolId, so the surface needs a route to render it at all.
jest.mock('next/navigation', () => ({ useParams: () => ({ schoolId: 'riot' }) }));
jest.mock('@/components/ui/AddressAutocomplete', () => ({
  AddressAutocomplete: (p: { value: string; onChange: (v: string) => void; ariaLabel?: string; placeholder?: string }) => (
    <input aria-label={p.ariaLabel} placeholder={p.placeholder} value={p.value} onChange={(e) => p.onChange(e.target.value)} />
  ),
}));
jest.mock('@/hooks/use-api', () => ({
  useAllDisplaySchedules: () => ({ data: [] }),
  useRefreshWeb: () => ({ mutate: refreshMutate, isPending: false }),
  useCreateScreenGroup: () => ({ mutate: createGroupMutate, mutateAsync: createGroupMutate, isPending: false }),
  useUploadFloorPlan: () => ({ mutateAsync: uploadFloorMutate, isPending: false }),
  useUpdateScreenGroup: () => ({ mutate: updateGroupMutate, isPending: false }),
  useDeleteScreenGroup: () => ({ mutate: deleteGroupMutate, isPending: false }),
  useUpdateScreen: () => ({ mutate: updateScreenMutate, mutateAsync: updateScreenMutate, isPending: false }),
  useSetScreenOrientation: () => ({ mutate: setOrientationMutate, isPending: false }),
  useForceApkUpdate: () => ({ mutate: forceApkMutate, isPending: false }),
  useDeleteScreen: () => ({ mutate: deleteScreenMutate, isPending: false }),
  useScreenEvents: () => ({ data: { events: [] }, isLoading: false, isError: false }),
  useScreenDeviceInventory: () => ({ data: undefined, isLoading: false, isError: false }),
  useScreenPlaybackCapability: () => ({ data: undefined, isLoading: false, isError: false }),
  // The Overview's interruptions section (2026-10-18): nothing recorded yet.
  useScreenInterruptions: () => ({ data: undefined, isLoading: false, isError: false }),
  useScreenUsbEvents: () => ({ data: undefined, isLoading: false, isError: false }),
  // ── the "Full settings" popover's own reads/writes (2026-09-01) ──
  // It mounts INSIDE this surface now instead of behind a hop into the classic
  // page, so its hooks have to exist in this mock or the module throws on load.
  useHardwareCatalog: () => ({ data: { models: [] }, isLoading: false }),
  useLatestPlayerVersion: () => ({ data: { versionName: '1.1.11' } }),
  useSetScreenCanvas: () => ({ mutate: setCanvasMutate, isPending: false, isError: false }),
  useSetScreenConsoleProfile: () => ({ mutate: setConsoleMutate, isPending: false, isError: false }),
  useSetScreenHardwareModel: () => ({ mutate: setHardwareMutate, isPending: false, isError: false }),
  useSetScreenSyncOffset: () => ({ mutate: setSyncOffsetMutate, isPending: false, isError: false }),
  useSyncTrimSuggestions: () => ({ data: { suggestions: [] } }),
  // The LED-canvas section reads the tenant's standard poster size (2026-09-01).
  useTenantPosterStandard: () => ({
    w: 320, h: 1080, isDefault: true, storedW: null, storedH: null,
    isLoading: false, isError: false,
  }),
  // 2026-09-16 — double-sided displays. The drawer's Sides section renders
  // NOTHING unless the display has a second side or its own probe reports
  // one, and no screen in this fixture does — so these only have to exist
  // for the component to mount.
  useScreenFaces: () => ({ data: undefined, isLoading: false, refetch: jest.fn() }),
  useCreateScreenFace: () => ({ mutate: jest.fn(), isPending: false, isError: false }),
  useSetScreenFaceMode: () => ({ mutate: jest.fn(), isPending: false, isError: false }),
  // 2026-10-11 — per-screen automatic-update switch (AutoUpdateSection).
  useScreenAutoUpdate: () => ({ data: undefined, isLoading: false }),
  useSetScreenAutoUpdate: () => ({ mutate: jest.fn(), isPending: false, isError: false }),
}));
jest.mock('@/hooks/use-overlay-lock', () => ({ useOverlayLock: () => {} }));
// The drawer's Restore trust action posts directly (its only caller, so it
// composes useMutation + apiFetch rather than adding a shared hook).
const apiFetchMock = jest.fn();
jest.mock('@/lib/api-client', () => ({
  apiFetch: (...args: any[]) => apiFetchMock(...args),
}));
// The display-control panel's own behaviour is pinned in its suite; here it
// only has to mount inside the Settings tab.
jest.mock('@/components/screens/ScreenDisplayControls', () => ({
  // It renders the rows the menu slots in before Restart (Sides, Which way it
  // faces, LED size — 2026-12-11) so they stay reachable here.
  ScreenDisplayControls: ({ beforeRestart }: { beforeRestart?: React.ReactNode }) => (
    <div data-testid="display-controls">{beforeRestart}</div>
  ),
}));
jest.mock('@/components/screens/ScreenSetupSection', () => ({
  ScreenSetupSection: () => <div data-testid="setup-section" />,
}));
jest.mock('@/components/ui/app-dialog', () => ({ appConfirm: jest.fn(async () => true) }));

const NOW = Date.parse('2026-08-31T17:00:00.000Z');
const MIN = 60_000;
const SHA = 'abc123def456';

function scr(over: Partial<OpsScreen> = {}): OpsScreen {
  return {
    id: 'x', name: 'Screen', status: 'ONLINE',
    lastPingAt: new Date(NOW - 8_000).toISOString(),
    renderHealth: 'OK', renderStale: false,
    lastRenderedAt: new Date(NOW - 20_000).toISOString(),
    lastRenderedHash: 'content:9f2',
    lastBundleSha: SHA, pendingRefreshAt: null, pushChannel: 'live',
    authState: 'PROVEN', hardwareModel: 'Wall Mount',
    ...over,
  };
}

const SAC = { id: 'sac', name: 'RIOT Sacramento' };
const HEN = { id: 'hen', name: 'RIOT Henderson' };

const FLEET: OpsScreen[] = [
  scr({ id: 'g43', name: 'G43', screenGroupId: 'sac', screenGroup: SAC, pendingRefreshAt: new Date(NOW - 18 * MIN).toISOString() }),
  scr({ id: 'm43', name: 'M43', screenGroupId: 'sac', screenGroup: SAC, pushChannel: 'stale', lastPushConnectedAt: new Date(NOW - 42 * MIN).toISOString() }),
  scr({ id: 'aframe', name: 'Mobile A-Frame', screenGroupId: 'sac', screenGroup: SAC }),
  scr({ id: 'hen1', name: 'Henderson Lobby', screenGroupId: 'hen', screenGroup: HEN }),
  scr({ id: 'hen2', name: 'Henderson Cardio', screenGroupId: 'hen', screenGroup: HEN }),
  scr({ id: 'back', name: 'Back Office', status: 'OFFLINE', lastPingAt: new Date(NOW - 3 * 3600_000).toISOString() }),
];

const onPairScreen = jest.fn();

/**
 * Every group with a screen starts expanded (2026-09-14, Greg: "expand the
 * ones that have screens in them and keep the others closed by default"), so
 * the rows most tests look at are on screen exactly as the page first paints.
 */
function renderPage(over: Partial<React.ComponentProps<typeof ScreenOperationsV3>> = {}) {
  // The drawer's Restore trust action is a real React Query mutation, so the
  // tree needs a client. Retries off so an error case resolves in one tick.
  const qc = new QueryClient({ defaultOptions: { mutations: { retry: false }, queries: { retry: false } } });
  const utils = render(
    <QueryClientProvider client={qc}>
    <ScreenOperationsV3
      screens={FLEET}
      groups={[SAC, HEN]}
      schedules={[
        { id: 's1', playlistId: 'pl', screenGroupId: 'sac', isActive: true, mode: 'replace', startTime: new Date(NOW - 3600_000).toISOString(), playlist: { id: 'pl', name: 'Summer Strength' } },
      ]}
      playlists={[{ id: 'pl', name: 'Summer Strength', items: [{ asset: { fileUrl: '/a.png', mimeType: 'image/png' } }] }]}
      deployedSha={SHA}
isLoading={false}
      isError={false}
      onRetry={jest.fn()}
      canControl
      viewMode="list"
      onViewMode={jest.fn()}
      onPairScreen={onPairScreen}
      onSetGroupLocation={jest.fn()}
      onOpenDisplaySchedule={jest.fn()}
      onChanged={jest.fn()}
      buildPreviewHref={(s) => `/player?deviceId=${s.id}`}
      now={NOW}
      {...over}
    />
    </QueryClientProvider>,
  );
  return utils;
}

/**
 * The drawer's Overview reads the screen's storage grade (GET
 * /screens/:id/diagnostics, admin-only) for its "Needs you" card
 * (2026-12-11); every other call answers a plain success.
 */
function defaultApi(path: string): unknown {
  if (String(path).endsWith('/diagnostics')) {
    return { enabled: true, canRequestLogs: true, retentionDays: 7, storage: null, selfTest: null, logs: [] };
  }
  return { success: true };
}

beforeEach(() => {
  refreshMutate.mockClear();
  onPairScreen.mockClear();
  apiFetchMock.mockReset();
  apiFetchMock.mockImplementation(async (path: string) => defaultApi(path));
  // scrollIntoView / rAF are not implemented in jsdom.
  Element.prototype.scrollIntoView = jest.fn();
});

// ═══════════════════════════════════════════════════════════════════
describe('grouped table (§8)', () => {
  it('groups with screens start expanded; the bar still carries the verdict (2026-09-14)', () => {
    // Greg, once each group became its own card: "expand the ones that have
    // screens in them and keep the others closed by default".
    renderPage();
    expect(rtl.getAllByText('G43').length).toBeGreaterThan(0);
    expect(rtl.getAllByText('Henderson Lobby').length).toBeGreaterThan(0);
    expect(rtl.getByRole('button', { name: /Collapse RIOT Sacramento/i })).toHaveAttribute('aria-expanded', 'true');
    // …and the bar says what is wrong inside without reading the rows.
    expect(rtl.getAllByText(/need(s)? attention/).length).toBeGreaterThan(0);
  });

  it('each group is its own card with its own table; a collapsed group is just its bar (2026-09-14)', () => {
    renderPage();
    const desktop = rtl.getByTestId('screens-desktop');
    const hen = within(desktop).getByRole('region', { name: 'RIOT Henderson' });
    // Open by default: the card's own table, headed by its own columns.
    const table = within(hen).getByRole('table');
    expect(within(table).getByRole('columnheader', { name: 'Screen' })).toBeInTheDocument();
    expect(within(table).getByText('Henderson Lobby')).toBeInTheDocument();
    fireEvent.click(within(hen).getByRole('button', { name: /Collapse RIOT Henderson/i }));
    // Collapsed: just the bar, verdict included.
    expect(within(hen).queryByRole('table')).not.toBeInTheDocument();
    expect(within(hen).getByText(/need(s)? attention|All screens current/)).toBeInTheDocument();
    // The other card is untouched — still open with its own table.
    expect(within(within(desktop).getByRole('region', { name: 'RIOT Sacramento' })).getByRole('table')).toBeInTheDocument();
  });

  it('a healthy group carries one quiet summary instead of five badges', () => {
    renderPage();
    expect(rtl.getAllByText('All screens current').length).toBeGreaterThan(0);
  });

  it('collapsing a group hides its screens; expanding brings them back', () => {
    renderPage();
    fireEvent.click(rtl.getByRole('button', { name: /Collapse RIOT Henderson/i }));
    expect(rtl.queryByText('Henderson Lobby')).not.toBeInTheDocument();
    fireEvent.click(rtl.getByRole('button', { name: /Expand RIOT Henderson/i }));
    expect(rtl.getAllByText('Henderson Lobby').length).toBeGreaterThan(0);
  });

  it('shows ONE dominant status per row, with its action verb', () => {
    renderPage();
    const table = rtl.getByTestId('screens-desktop');
    expect(within(table).getByText('Content behind · 18m')).toBeInTheDocument();
    // A silent live channel is not a row status (2026-10-22): M43's own
    // check-ins still deliver, so it reads like any healthy screen.
    expect(within(table).queryByText(/Push delayed/)).not.toBeInTheDocument();
    expect(within(table).getByRole('button', { name: 'Resync' })).toBeInTheDocument();
    expect(within(table).queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
  });

  it('the row action fires only that action — it does not also open the drawer', () => {
    renderPage();
    fireEvent.click(within(rtl.getByTestId('screens-desktop')).getByRole('button', { name: 'Resync' }));
    expect(refreshMutate).toHaveBeenCalledTimes(1);
    expect(refreshMutate.mock.calls[0][0]).toEqual({ screenId: 'g43' });
    expect(rtl.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('names the scheduled content, never a made-up revision label', () => {
    renderPage();
    expect(rtl.getAllByText('Summer Strength').length).toBeGreaterThan(0);
    expect(rtl.queryByText(/\bv1[12]\b/)).not.toBeInTheDocument();
  });
});

describe('status filter: tabs + one Filter menu (§7, pill cleanup 2026-11-02)', () => {
  const tabs = () => within(rtl.getByRole('tablist', { name: 'Filter screens' }));
  const openFilter = () => fireEvent.click(rtl.getByTestId('screens-filter-menu'));
  const filterOption = (name: RegExp) => within(rtl.getByTestId('screens-filter-menu-panel')).getByRole('radio', { name });

  it('renders an All tab so there is always a path back to the full fleet', () => {
    renderPage();
    expect(tabs().getByRole('tab', { name: /^All/ })).toHaveAttribute('aria-selected', 'true');
  });

  it('is single-select: picking one tab releases the previous one', () => {
    renderPage();
    fireEvent.click(tabs().getByRole('tab', { name: /Needs attention/ }));
    expect(tabs().getByRole('tab', { name: /Needs attention/ })).toHaveAttribute('aria-selected', 'true');
    expect(tabs().getByRole('tab', { name: /^All/ })).toHaveAttribute('aria-selected', 'false');
    fireEvent.click(tabs().getByRole('tab', { name: /^Offline/ }));
    expect(tabs().getByRole('tab', { name: /Needs attention/ })).toHaveAttribute('aria-selected', 'false');
    expect(tabs().getByRole('tab', { name: /^Offline/ })).toHaveAttribute('aria-selected', 'true');
  });

  it('a status that has a tab, picked in Filter, underlines that tab and adds no Filter count', () => {
    renderPage();
    openFilter();
    fireEvent.click(filterOption(/^Offline/));
    expect(tabs().getByRole('tab', { name: /^Offline/ })).toHaveAttribute('aria-selected', 'true');
    expect(rtl.getByTestId('screens-filter-menu')).toHaveAccessibleName(/none active/);
    expect(filterOption(/^Offline/)).toHaveAttribute('aria-checked', 'true');
  });

  it('a status with no tab underlines NO tab and shows as the Filter count', () => {
    renderPage();
    openFilter();
    fireEvent.click(filterOption(/^Content behind/));
    for (const tab of tabs().getAllByRole('tab')) expect(tab).toHaveAttribute('aria-selected', 'false');
    expect(rtl.getByTestId('screens-filter-menu')).toHaveAccessibleName(/1 active/);
    // Clear in the menu goes back to All.
    fireEvent.click(within(rtl.getByTestId('screens-filter-menu-panel')).getByRole('button', { name: 'Clear filters' }));
    expect(tabs().getByRole('tab', { name: /^All/ })).toHaveAttribute('aria-selected', 'true');
  });

  it('filtering to Needs attention hides the healthy screens, and All brings them back', () => {
    renderPage();
    fireEvent.click(tabs().getByRole('tab', { name: /Needs attention/ }));
    expect(rtl.queryByText('Mobile A-Frame')).not.toBeInTheDocument();
    expect(rtl.getByText(/Showing 2 of 6 screens/)).toBeInTheDocument();
    fireEvent.click(tabs().getByRole('tab', { name: /^All/ }));
    expect(rtl.getAllByText('Mobile A-Frame').length).toBeGreaterThan(0);
  });

  it('honours a preselected filter from a dashboard exception link', () => {
    renderPage({ deepLinkFilter: 'attention' });
    expect(tabs().getByRole('tab', { name: /Needs attention/ })).toHaveAttribute('aria-selected', 'true');
  });

  it('no results offers a way out instead of a dead end', () => {
    renderPage();
    fireEvent.change(rtl.getByLabelText(/Search screens/i), { target: { value: 'zzzz' } });
    expect(rtl.getByText('No screens match')).toBeInTheDocument();
    fireEvent.click(rtl.getByRole('button', { name: 'Clear filters' }));
    expect(rtl.getAllByText('G43').length).toBeGreaterThan(0);
  });

  it('search composes with the selected status', () => {
    renderPage();
    fireEvent.click(within(rtl.getByRole('tablist', { name: 'Filter screens' })).getByRole('tab', { name: /Needs attention/ }));
    fireEvent.change(rtl.getByLabelText(/Search screens/i), { target: { value: 'Back' } });
    expect(rtl.getAllByText('Back Office').length).toBeGreaterThan(0);
    expect(rtl.queryByText('G43')).not.toBeInTheDocument();
  });
});

/**
 * Device details and measurements (the Overview's old Technical details) live
 * in Settings → Support tools since 2026-12-11; both start closed and render
 * nothing until opened.
 */
function openTechnicalDetails() {
  fireEvent.click(within(rtl.getByRole('dialog')).getByRole('tab', { name: 'Settings' }));
  for (const id of ['screen-support-tools', 'screen-technical-details']) {
    const d = rtl.getByTestId(id) as HTMLDetailsElement;
    act(() => {
      d.open = true;
      d.dispatchEvent(new Event('toggle'));
    });
  }
}

/** A Settings row is closed until tapped; its controls mount on open. */
function openRow(testId: string) {
  fireEvent.click(rtl.getByTestId(testId).querySelector('button[aria-expanded]')!);
}

describe('detail drawer (§10 / §14)', () => {
  const open = (name = 'G43') => {
    renderPage();
    fireEvent.click(within(rtl.getByTestId('screens-desktop')).getAllByRole('button', { name })[0]);
    return rtl.getByRole('dialog');
  };

  it('opens on the screen name with the location in the title and ONE status sentence', () => {
    const dialog = open();
    expect(within(dialog).getByText(/G43/)).toBeInTheDocument();
    expect(within(dialog).getByText(/RIOT Sacramento/)).toBeInTheDocument();
    // 2026-12-11 — connectivity and the issue are one sentence, not a green
    // line over an amber banner.
    expect(within(dialog).getByTestId('screen-status-sentence')).toHaveTextContent('Online · Content behind · 18 minutes');
  });

  it('one Content card: what is scheduled and, under it, what the player reports — never "On screen" (2026-09-24)', () => {
    const dialog = open();
    const card = within(dialog).getByTestId('screen-content-card');
    expect(within(card).getByText('Playing')).toBeInTheDocument();
    // G43 takes its playlist from the Sacramento group's schedule.
    expect(within(card).getByText('Summer Strength')).toBeInTheDocument();
    expect(within(card).getByText(/Scheduled for this group/)).toBeInTheDocument();
    // G43 has an unconfirmed refresh outstanding, so the card wears that state.
    expect(card).toHaveAttribute('data-reported-state', 'behind');
    // The disclaimer lives under Technical details, not the default view.
    expect(within(card).queryByText(/As reported by the player/)).not.toBeInTheDocument();
    expect(within(card).getByText('Still updating — check the screen')).toBeInTheDocument();
    // The two-card split is gone, and so are the words it used.
    expect(within(dialog).queryByText('Scheduled')).not.toBeInTheDocument();
    expect(within(dialog).queryByText('Playing now')).not.toBeInTheDocument();
    expect(within(dialog).queryByText('On screen')).not.toBeInTheDocument();
    expect(within(dialog).queryByText('Reported content')).not.toBeInTheDocument();
  });

  it('a Device card built only from facts the screen reported (2026-09-24)', () => {
    const dialog = open();
    openTechnicalDetails();
    const card = within(dialog).getByTestId('screen-device-card');
    expect(within(card).getByText('Device')).toBeInTheDocument();
    // The fixture reports a hardware model, a live push channel and a ping —
    // and NOT a resolution, OS, browser or IP, so those rows do not exist.
    expect(within(card).getByText('Wall Mount')).toBeInTheDocument();
    expect(within(card).getByText('live push')).toBeInTheDocument();
    expect(within(card).getByText('8 seconds ago')).toBeInTheDocument();
    expect(within(card).queryByText('Panel')).not.toBeInTheDocument();
    expect(within(card).queryByText('Browser')).not.toBeInTheDocument();
    expect(within(card).queryByText('Paired')).not.toBeInTheDocument();
    // The web bundle's state rides the Player app row, not the content card.
    expect(within(card).getByText('Current build')).toBeInTheDocument();
  });

  it.each([
    ['pending (12 s): one Updating line with a spinner, no warning, no timestamps', new Date(NOW - 12_000).toISOString(), true],
    ['confirmed (nothing pending): back to the normal state', null, false],
  ])('resync %s', (_n, pendingRefreshAt, pending) => {
    renderPage({ screens: FLEET.map((s) => (s.id === 'g43' ? { ...s, pendingRefreshAt } : s)) });
    fireEvent.click(within(rtl.getByTestId('screens-desktop')).getAllByRole('button', { name: 'G43' })[0]);
    const card = within(rtl.getByRole('dialog')).getByTestId('screen-content-card');
    if (pending) {
      expect(within(card).getAllByText('Updating…')).toHaveLength(1);
      expect(card.querySelector('.animate-spin')).not.toBeNull();
      expect(card).toHaveAttribute('data-reported-state', 'updating');
      expect(card.className).not.toMatch(/amber/);
      expect(within(card).queryByText(/ago|waiting for/)).not.toBeInTheDocument();
    } else {
      expect(within(card).queryByText('Updating…')).not.toBeInTheDocument();
      expect(card).not.toHaveAttribute('data-reported-state', 'updating');
    }
  });

  it('the Device card shows the panel, OS, browser, IP and cache when the screen reported them', () => {
    renderPage({
      screens: FLEET.map((s) =>
        s.id === 'g43'
          ? {
              ...s,
              resolution: '3840x2160',
              orientation: 'portrait',
              hardwareModel: 'goodview-ep6n',
              osInfo: 'Android 11',
              browserInfo: 'Chrome/120.0.6099.230 Mobile WebView',
              playerVersion: '1.1.12',
              managerVersion: '1.0.4',
              ipAddress: '10.20.30.40',
              pairedAt: '2026-08-01T15:00:00.000Z',
              lastCacheReport: { playlist: { count: 12, bytes: 480 * 1024 * 1024 }, emergency: { count: 3, bytes: 2_400_000 } },
              lastCacheReportAt: new Date(NOW - 10_000).toISOString(),
            }
          : s,
      ),
    });
    fireEvent.click(within(rtl.getByTestId('screens-desktop')).getAllByRole('button', { name: 'G43' })[0]);
    openTechnicalDetails();
    const card = within(rtl.getByRole('dialog')).getByTestId('screen-device-card');
    expect(within(card).getByText('3840 × 2160 · portrait')).toBeInTheDocument();
    expect(within(card).getByText('Goodview EP6N · Android 11')).toBeInTheDocument();
    expect(within(card).getByText('Chrome 120 (WebView)')).toBeInTheDocument();
    expect(within(card).getByText('Player 1.1.12 · Manager 1.0.4')).toBeInTheDocument();
    expect(within(card).getByText('10.20.30.40 · live push')).toBeInTheDocument();
    expect(within(card).getByText('Aug 1, 2026')).toBeInTheDocument();
    expect(within(card).getByText('Content 12 files (480 MB) · Alerts 3 files (2.3 MB)')).toBeInTheDocument();
  });

  it('content owns delivery status — no separate card or indefinite spinner', () => {
    const dialog = open();
    expect(within(dialog).queryByText('Delivery')).not.toBeInTheDocument();
    const content = within(dialog).getByTestId('screen-content-card');
    expect(within(content).queryByText(/Request recorded|Update not confirmed|waiting for this screen/)).not.toBeInTheDocument();
    expect(content.querySelector('.animate-spin')).toBeNull();
    expect(within(dialog).queryByText('How far the update got')).not.toBeInTheDocument();
    expect(within(dialog).queryByText('Physical display')).not.toBeInTheDocument();
    expect(within(dialog).queryByText('Downloaded')).not.toBeInTheDocument();
    expect(within(dialog).queryByText('Not instrumented')).not.toBeInTheDocument();
  });

  it('shows the recovery card only from a real outstanding command', () => {
    const dialog = open();
    // 18 minutes old: past the 2-minute window, so it is the warning line, once.
    const card = within(dialog).getByTestId('screen-content-card');
    expect(within(card).getAllByText(/Still updating/)).toHaveLength(1);
    // Never claims a milestone the player did not emit.
    expect(within(dialog).queryByText(/fetched/i)).not.toBeInTheDocument();
  });

  it('takes initial focus on Close and closes on Escape', () => {
    const dialog = open();
    const close = within(dialog).getByRole('button', { name: 'Close details' });
    expect(document.activeElement).toBe(close);
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(rtl.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('traps Tab inside the panel', () => {
    const dialog = open();
    const focusables = within(dialog).getAllByRole('button');
    const last = focusables[focusables.length - 1];
    last.focus();
    fireEvent.keyDown(dialog, { key: 'Tab' });
    // Wrapped back to the top of the panel rather than escaping to the table.
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it('switches tabs by click and by arrow key (ARIA tabs pattern)', () => {
    const dialog = open();
    const tabs = within(dialog).getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(['Overview', 'Settings', 'History']);
    fireEvent.click(within(dialog).getByRole('tab', { name: 'Settings' }));
    expect(within(dialog).getByRole('tab', { name: 'Settings' })).toHaveAttribute('aria-selected', 'true');
    // The pattern keeps focus on the TAB, so the arrow key is delivered there.
    fireEvent.keyDown(within(dialog).getByRole('tab', { name: 'Settings' }), { key: 'ArrowRight' });
    expect(within(dialog).getByRole('tab', { name: 'History' })).toHaveAttribute('aria-selected', 'true');
  });

  it('groups the Settings tab in plain groups and keeps the display/restart panel reachable', async () => {
    const dialog = open();
    fireEvent.click(within(dialog).getByRole('tab', { name: 'Settings' }));
    expect(within(dialog).queryByText('Safe')).not.toBeInTheDocument();
    expect(within(dialog).getAllByRole('button', { name: /^Resync content/ })).toHaveLength(1);
    expect(within(dialog).getAllByRole('link', { name: 'Open live preview' })).toHaveLength(1);
    // 2026-12-11 — Basics, Screen, App and setup, Support tools (closed);
    // the old Configuration / Disruptive labels are gone.
    expect(within(dialog).getByTestId('settings-group-basics')).toBeInTheDocument();
    expect(await within(dialog).findByTestId('settings-group-screen')).toBeInTheDocument();
    expect(within(dialog).getByTestId('screen-support-tools')).not.toHaveAttribute('open');
    expect(within(dialog).queryByText('Configuration')).not.toBeInTheDocument();
    expect(within(dialog).queryByText('Disruptive')).not.toBeInTheDocument();
    expect(await within(dialog).findByTestId('display-controls')).toBeInTheDocument();
  });

  /**
   * 2026-09-01 — the operator asked for the separate full-settings popover to
   * be folded into this tab ("just dont miss any settings"). These assert the
   * sections that ONLY that popover used to carry are now here, and that the
   * old escape hatch to a second surface is gone.
   */
  it('carries every setting the separate popover used to own, on this tab', async () => {
    renderPage({ screens: FLEET.map(screen => ({ ...screen, osInfo: 'Android 11', playerVersion: '1.1.0' })) });
    fireEvent.click(within(rtl.getByTestId('screens-desktop')).getAllByRole('button', { name: 'G43' })[0]);
    const dialog = rtl.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('tab', { name: 'Settings' }));
    // The shared sections load lazily; wait for the first of them.
    expect(await within(dialog).findByTestId('display-controls')).toBeInTheDocument();
    // Orientation ("Which way it faces") — one row, one control.
    openRow('orientation-section');
    expect(within(dialog).getByRole('button', { name: 'Portrait' })).toBeInTheDocument();
    // The app-update control, with the popover's real push reporting behind it.
    expect(await within(dialog).findByTestId('apk-push')).toBeInTheDocument();
    // Support tools (closed) hold the diagnostics: Android settings, network, device details.
    expect(within(dialog).getByTestId('screen-support-tools')).toBeInTheDocument();
  });

  /**
   * Operator, 2026-09-01: "dont miss the taurus controls that show up and
   * allow for the poster selection." The LED-canvas panel-count picker renders
   * ONLY on LED-controller hardware, so a fixture of generic Android screens
   * cannot see it — and a regression would ship silently. This uses a real
   * NovaStar Taurus.
   */
  it('shows the Taurus LED-canvas panel picker for LED-controller hardware', async () => {
    renderPage({
      screens: FLEET.map((s) =>
        s.id === 'g43'
          ? { ...s, hardwareModel: 'novastar-taurus', osInfo: 'Android 8.1 (NovaStar Taurus)', playerVersion: '1.1.12' }
          : s) as any,
    });
    fireEvent.click(within(rtl.getByTestId('screens-desktop')).getAllByRole('button', { name: 'G43' })[0]);
    const dialog = rtl.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('tab', { name: 'Settings' }));
    expect(await within(dialog).findByTestId('led-canvas-section')).toHaveTextContent('LED size');
    openRow('led-canvas-section');
    // Off + one button per daisy-chained 320×1080 panel.
    for (const label of ['Off', '1', '2', '3', '4', '5', '6']) {
      expect(within(dialog).getByRole('button', { name: label })).toBeInTheDocument();
    }
  });

  it('does NOT show the LED-canvas picker on hardware that has no LED canvas', async () => {
    const dialog = open();
    fireEvent.click(within(dialog).getByRole('tab', { name: 'Settings' }));
    await within(dialog).findByTestId('display-controls');
    expect(within(dialog).queryByTestId('led-canvas-section')).not.toBeInTheDocument();
  });

  it('no longer sends the operator to a second settings surface', async () => {
    const dialog = open();
    fireEvent.click(within(dialog).getByRole('tab', { name: 'Settings' }));
    await within(dialog).findByTestId('display-controls');
    expect(within(dialog).queryByRole('button', { name: /Full settings/ })).not.toBeInTheDocument();
    expect(rtl.queryByTestId('screen-settings-popover')).not.toBeInTheDocument();
    // The drawer stays open — there is nothing left to navigate away to.
    expect(rtl.getByRole('dialog')).toBeInTheDocument();
  });

  it('an offline screen is told the truth about what a resync can do', () => {
    renderPage();
    fireEvent.click(within(rtl.getByTestId('screens-desktop')).getAllByRole('button', { name: 'Back Office' })[0]);
    const dialog = rtl.getByRole('dialog');
    expect(within(dialog).getByText(/Offline · 3 hours/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Check its power and network/)).toBeInTheDocument();
    // §13: never offer Resync as though it can land — it queues, and says so.
    expect(within(dialog).getByRole('button', { name: /Queue a resync/ })).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: /^Resync content/ })).not.toBeInTheDocument();
  });
});

// ═══════════════════════════════════════════════════════════════════
// Restore trust (2026-09-01) — the operator half of deep-audit B-P1-7.
//
// Before this, the fleet chip and the on-glass banner both told the operator
// to "re-pair from the dashboard" and the dashboard had no control that did
// it: a REPAIR_REQUIRED screen never shows a pairing code, because it is
// still happily playing content on renewed 1-hour unproven tokens.
// ═══════════════════════════════════════════════════════════════════
describe('Verify this screen (was Restore trust; 2026-12-11)', () => {
  const REPAIR_FLEET: OpsScreen[] = [
    scr({ id: 'g43', name: 'G43', screenGroupId: 'sac', screenGroup: SAC, authState: 'REPAIR_REQUIRED' }),
    scr({ id: 'hen1', name: 'Henderson Lobby', screenGroupId: 'hen', screenGroup: HEN }),
  ];

  /** Open the drawer from the row name, then the Overview's one "Needs you" button. */
  const openVerify = (name: string, over: Partial<React.ComponentProps<typeof ScreenOperationsV3>> = {}) => {
    renderPage({ screens: REPAIR_FLEET, ...over });
    fireEvent.click(within(rtl.getByTestId('screens-desktop')).getAllByRole('button', { name })[0]);
    const dialog = rtl.getByRole('dialog');
    fireEvent.click(within(dialog).getByTestId('needs-you-button'));
    return dialog;
  };

  /** 2026-12-02 — the operator types the restore code shown on the screen. */
  const typeCode = (dialog: HTMLElement, code = 'k7qp2m') =>
    fireEvent.change(within(dialog).getByLabelText('Code shown on the screen'), { target: { value: code } });
  const submit = (dialog: HTMLElement) => within(dialog).getByTestId('restore-trust-submit');
  /** Requests other than this flow's two POSTs (the diagnostics read) are not counted. */
  const verifyCalls = () => apiFetchMock.mock.calls.filter(([path]) => String(path).includes('/restore-trust'));

  it('is the Overview’s one "Needs you" button for a screen that needs verifying, in three steps', () => {
    renderPage({ screens: REPAIR_FLEET });
    fireEvent.click(within(rtl.getByTestId('screens-desktop')).getAllByRole('button', { name: 'G43' })[0]);
    const dialog = rtl.getByRole('dialog');
    const card = within(dialog).getByTestId('needs-you-card');
    expect(card).toHaveAttribute('data-need', 'verify');
    expect(within(card).getByText(/It keeps playing/)).toBeInTheDocument();
    fireEvent.click(within(card).getByTestId('needs-you-button'));
    const flow = within(dialog).getByTestId('verify-screen-flow');
    expect(within(flow).getByText('Show the code on the screen')).toBeInTheDocument();
    expect(within(flow).getByText('Type the code')).toBeInTheDocument();
    expect(within(flow).getByText('Wait for the screen to confirm')).toBeInTheDocument();
    // One name for the condition: no "Re-pair", no "Restore trust", no "Credential".
    expect(within(dialog).queryByText(/Re-pair|Restore trust|Credential/)).not.toBeInTheDocument();
  });

  it('is ABSENT on a healthy screen — no button for a problem that is not there', () => {
    // Default FLEET: every screen is authState PROVEN, and G43 is expanded
    // because it is behind on content — a different problem entirely.
    renderPage();
    fireEvent.click(within(rtl.getByTestId('screens-desktop')).getAllByRole('button', { name: 'G43' })[0]);
    const dialog = rtl.getByRole('dialog');
    expect(within(dialog).queryByTestId('verify-screen-flow')).not.toBeInTheDocument();
    expect(within(dialog).queryByTestId('restore-trust-submit')).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('tab', { name: 'Settings' }));
    expect(within(dialog).queryByTestId('restore-trust-submit')).not.toBeInTheDocument();
  });

  it('is where the row’s own "Verify" action lands — the Overview, steps already open', () => {
    renderPage({ screens: REPAIR_FLEET });
    fireEvent.click(within(rtl.getByTestId('screens-desktop')).getByRole('button', { name: 'Verify' }));
    const dialog = rtl.getByRole('dialog');
    expect(within(dialog).getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
    expect(within(dialog).getByTestId('verify-screen-flow')).toBeInTheDocument();
  });

  it('POSTs to the narrow endpoint for THAT screen, with the restore code read off its glass', async () => {
    const dialog = openVerify('G43');
    typeCode(dialog, ' k7qp 2m ');
    fireEvent.click(submit(dialog));
    await waitFor(() => expect(verifyCalls()).toHaveLength(1));
    expect(apiFetchMock).toHaveBeenCalledWith('/screens/g43/restore-trust', {
      method: 'POST',
      body: JSON.stringify({ restoreCode: 'K7QP2M' }),
    });
  });

  it('step 1 asks the screen to show its code and can only say when it asked (2026-12-04)', async () => {
    const dialog = openVerify('G43');
    fireEvent.click(within(dialog).getByTestId('restore-trust-show-code'));
    await waitFor(() => expect(verifyCalls()).toHaveLength(1));
    expect(apiFetchMock).toHaveBeenCalledWith('/screens/g43/restore-trust/show-code', { method: 'POST' });
    await waitFor(() =>
      expect(within(dialog).getByTestId('restore-trust-show-code-result')).toHaveTextContent(/^Asked .* ago$/),
    );
    // It is not a verification: the Verify button still needs the code.
    expect(submit(dialog)).toBeDisabled();
  });

  it('honours alreadyProven from show-code: says so and offers no code to type', async () => {
    apiFetchMock.mockImplementation(async (path: string) =>
      String(path).endsWith('/show-code') ? { success: true, alreadyProven: true } : defaultApi(path));
    const dialog = openVerify('G43');
    fireEvent.click(within(dialog).getByTestId('restore-trust-show-code'));
    await waitFor(() =>
      expect(within(dialog).getByTestId('restore-trust-show-code-result')).toHaveTextContent('This screen is already verified.'),
    );
    expect(within(dialog).queryByLabelText('Code shown on the screen')).not.toBeInTheDocument();
  });

  it('sends nothing until a well-formed restore code is typed', () => {
    const dialog = openVerify('G43');
    const button = submit(dialog);
    expect(button).toBeDisabled();
    for (const partial of ['', 'K7', 'K7QP2', 'K7QP2M-TOO-LONG']) {
      typeCode(dialog, partial);
      expect(button).toBeDisabled();
      fireEvent.click(button);
    }
    expect(verifyCalls()).toHaveLength(0);
    typeCode(dialog);
    expect(button).not.toBeDisabled();
  });

  it('a corrected code can be sent after the first one was accepted', async () => {
    const dialog = openVerify('G43');
    typeCode(dialog, 'WRONG1');
    fireEvent.click(submit(dialog));
    await waitFor(() => expect(submit(dialog)).toHaveTextContent('Sent'));
    expect(submit(dialog)).toBeDisabled();
    typeCode(dialog, 'K7QP2M');
    expect(submit(dialog)).not.toBeDisabled();
    fireEvent.click(submit(dialog));
    await waitFor(() => expect(verifyCalls()).toHaveLength(2));
    expect(apiFetchMock).toHaveBeenLastCalledWith('/screens/g43/restore-trust', {
      method: 'POST',
      body: JSON.stringify({ restoreCode: 'K7QP2M' }),
    });
  });

  it('never claims the screen is verified — step 3 waits for the DEVICE to check in', async () => {
    const dialog = openVerify('G43');
    typeCode(dialog);
    fireEvent.click(submit(dialog));
    await waitFor(() =>
      expect(within(dialog).getByText(/Waiting for the screen’s next check-in/)).toBeInTheDocument(),
    );
    expect(within(dialog).queryByText('The screen confirmed. It is verified.')).not.toBeInTheDocument();
    // …and the button latches so a second click can't churn the credential.
    expect(submit(dialog)).toBeDisabled();
  });

  it('re-pulls the fleet payload on success (the badge clears only when the device heals)', async () => {
    const onChanged = jest.fn();
    const dialog = openVerify('G43', { onChanged });
    typeCode(dialog);
    fireEvent.click(submit(dialog));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it('surfaces a failure instead of a silent no-op', async () => {
    apiFetchMock.mockImplementation(async (path: string) => {
      if (String(path).endsWith('/restore-trust')) throw new Error('Not found');
      return defaultApi(path);
    });
    const dialog = openVerify('G43');
    typeCode(dialog);
    fireEvent.click(submit(dialog));
    await waitFor(() =>
      // Twice, deliberately: the visible line in the step AND the drawer's
      // aria-live region, so a screen-reader user hears the failure too.
      expect(within(dialog).getAllByText(/Couldn’t verify: Not found/)).toHaveLength(2),
    );
    // Still offerable — a failed attempt must not latch the button closed.
    expect(submit(dialog)).not.toBeDisabled();
  });

  it('says so plainly when the server was already trusting the screen', async () => {
    apiFetchMock.mockImplementation(async (path: string) =>
      String(path).endsWith('/restore-trust') ? { success: true, alreadyProven: true } : defaultApi(path));
    const dialog = openVerify('G43');
    typeCode(dialog);
    fireEvent.click(submit(dialog));
    await waitFor(() =>
      expect(within(dialog).getAllByText(/This screen is already verified/).length).toBeGreaterThan(0),
    );
  });

  it('is admin-gated, exactly like every other write in this drawer', () => {
    const dialog = openVerify('G43', { canControl: false });
    expect(within(dialog).getByLabelText('Code shown on the screen')).toBeDisabled();
    expect(within(dialog).getByTestId('restore-trust-show-code')).toBeDisabled();
    expect(submit(dialog)).toBeDisabled();
  });
});

describe('deep link + rollback', () => {
  it('?screen=<id> opens THAT screen’s settings — the one place they now live', async () => {
    // The link is the dashboard device drawer's "Full settings". Since
    // 2026-09-01 every per-screen setting is on this drawer's Settings tab, so
    // that is where it lands; there is no second settings surface left for one
    // link to mean two different things.
    renderPage({ deepLinkScreenId: 'hen1' });
    // Its group is open (every group with screens starts open), so closing the drawer
    // does not strand the operator on a list without the screen they just left.
    expect(rtl.getByRole('button', { name: /Collapse RIOT Henderson/i })).toBeInTheDocument();
    const dialog = rtl.getByRole('dialog');
    expect(within(dialog).getByRole('tab', { name: 'Settings' })).toHaveAttribute('aria-selected', 'true');
    expect(await within(dialog).findByTestId('display-controls')).toBeInTheDocument();
  });

  it('New group is a visible header button that opens a form with optional address + floor map (2026-09-14)', () => {
    // Greg: "adding a new group should not be hidden behind the 3 dots".
    renderPage();
    const btn = rtl.getByRole('button', { name: /New group/ });
    expect(btn).toBeInTheDocument();
    fireEvent.click(btn);
    const form = rtl.getByRole('form', { name: 'New group' });
    expect(within(form).getByLabelText('New group name')).toBeInTheDocument();
    expect(within(form).getByLabelText('New group address')).toBeInTheDocument();
    expect(within(form).getByLabelText('New group floor map')).toBeInTheDocument();
    // And there is no overflow menu left to hide anything in (classic retired 2026-09-14).
    expect(rtl.queryByRole('button', { name: 'More screen actions' })).not.toBeInTheDocument();
  });

  it('refuses a name another group already has (QA 2026-10-23)', () => {
    createGroupMutate.mockClear();
    renderPage();
    fireEvent.click(rtl.getByRole('button', { name: /New group/ }));
    const form = rtl.getByRole('form', { name: 'New group' });
    fireEvent.change(within(form).getByLabelText('New group name'), { target: { value: '  riot henderson ' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Create group' }));
    expect(within(form).getByRole('alert')).toHaveTextContent('A group named “riot henderson” already exists');
    expect(createGroupMutate).not.toHaveBeenCalled();
  });
});

describe('the status filter carries only what has screens behind it (2026-09-14)', () => {
  it('Offline has no tab at zero; an empty problem is disabled in Filter; All and Needs attention always show', () => {
    // Nothing offline → no Offline tab. The push-delayed and behind screens remain.
    renderPage({ screens: FLEET.filter((s: any) => s.status !== 'OFFLINE') });
    const tabs = within(rtl.getByRole('tablist', { name: 'Filter screens' }));
    expect(tabs.getByRole('tab', { name: /^All/ })).toBeInTheDocument();
    expect(tabs.getByRole('tab', { name: /Needs attention/ })).toBeInTheDocument();
    expect(tabs.queryByRole('tab', { name: /Offline/ })).not.toBeInTheDocument();
    fireEvent.click(rtl.getByTestId('screens-filter-menu'));
    const panel = within(rtl.getByTestId('screens-filter-menu-panel'));
    expect(panel.getByRole('radio', { name: /Content behind/ })).toBeEnabled();
    expect(panel.getByRole('radio', { name: /^Offline/ })).toBeDisabled();
  });
});

describe('the connect how-to (2026-09-14)', () => {
  it('lives behind an info button beside Pair screen and opens in a dialog', () => {
    renderPage({ connectSlot: <div data-testid="howto">steps</div> });
    expect(rtl.queryByTestId('howto')).not.toBeInTheDocument();
    fireEvent.click(rtl.getByRole('button', { name: 'How to connect a screen' }));
    const dlg = rtl.getByRole('dialog', { name: 'How to connect a screen' });
    expect(within(dlg).getByTestId('howto')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(rtl.queryByRole('dialog', { name: 'How to connect a screen' })).not.toBeInTheDocument();
  });
});

describe('groups with no screens (ported from classic, 2026-09-14)', () => {
  const EMPTY = { id: 'reno', name: 'RIOT Reno', address: null, syncMode: null };
  it('an empty group is still a row, with a way to pair into it', () => {
    renderPage({ groups: [SAC, HEN, EMPTY] });
    const rows = rtl.getAllByTestId('empty-group');
    expect(rows.length).toBeGreaterThan(0);
    expect(within(rows[0]).getByText('RIOT Reno')).toBeInTheDocument();
    expect(within(rows[0]).getByText('No screens yet')).toBeInTheDocument();
    // Pair / Add live under the row's ⋮ (Greg: "just hide pair and add screen under the dots").
    expect(within(rows[0]).queryByRole('button', { name: /^Pair$/ })).not.toBeInTheDocument();
    fireEvent.click(within(rows[0]).getByRole('button', { name: 'More actions for RIOT Reno' }));
    fireEvent.click(rtl.getByRole('button', { name: 'Pair a screen here…' }));
    expect(onPairScreen).toHaveBeenCalledWith('reno');
  });
  it('"Add screens…" on an empty group picks from unassigned screens and other groups, never its own (2026-09-14)', async () => {
    renderPage({ groups: [SAC, HEN, EMPTY] });
    fireEvent.click(within(rtl.getAllByTestId('empty-group')[0]).getByRole('button', { name: 'More actions for RIOT Reno' }));
    fireEvent.click(rtl.getByRole('button', { name: 'Add screens…' }));
    const dlg = rtl.getByRole('dialog', { name: 'Add screens to RIOT Reno' });
    // Unassigned first, then the other groups by name.
    const headings = within(dlg).getAllByText(/·\s*\d+$/).map((el) => el.textContent?.replace(/\s+/g, ' ').trim());
    expect(headings[0]).toMatch(/^Not in a group/);
    fireEvent.click(within(dlg).getByRole('checkbox', { name: 'Add G43' }));
    fireEvent.click(within(dlg).getByRole('checkbox', { name: 'Add Back Office' }));
    fireEvent.click(within(dlg).getByRole('button', { name: /^Add 2 screens$/ }));
    await waitFor(() => expect(updateScreenMutate).toHaveBeenCalledWith({ id: 'g43', screenGroupId: 'reno' }));
    expect(updateScreenMutate).toHaveBeenCalledWith({ id: 'back', screenGroupId: 'reno' });
  });
  it('the group menu offers "Add screens…" for a group that already has screens, listing only outsiders', () => {
    renderPage();
    fireEvent.click(rtl.getAllByRole('button', { name: 'More actions for RIOT Sacramento' })[0]);
    fireEvent.click(rtl.getByRole('button', { name: 'Add screens…' }));
    const dlg = rtl.getByRole('dialog', { name: 'Add screens to RIOT Sacramento' });
    expect(within(dlg).queryByRole('checkbox', { name: 'Add G43' })).not.toBeInTheDocument();   // already in Sacramento
    expect(within(dlg).getByRole('checkbox', { name: 'Add Henderson Lobby' })).toBeInTheDocument();
  });
  it('the header Pair screen button opens the modal with no group preselected', () => {
    renderPage();
    fireEvent.click(rtl.getByRole('button', { name: /^Pair screen$/ }));
    expect(onPairScreen).toHaveBeenLastCalledWith();
  });
  it('no longer offers a group-level sync switch — the setting moved to the playlist (2026-09-16)', () => {
    // Greg: "if i have different playlists assigned to screens in the same
    // group it doesnt make sense saying to keep them in sync...we just need to
    // move the setting into playlist and not screen groups". A group holds
    // several playlists, so it can never be the thing that holds this switch.
    renderPage();
    fireEvent.click(rtl.getAllByRole('button', { name: 'More actions for RIOT Sacramento' })[0]);
    expect(rtl.queryByRole('button', { name: 'Sync playback across the group' })).not.toBeInTheDocument();
    expect(rtl.queryByRole('button', { name: 'Turn off synced playback' })).not.toBeInTheDocument();
    expect(updateGroupMutate).not.toHaveBeenCalled();
    // Nothing here is frame-locked, so calibration has nothing to measure.
    expect(rtl.queryByRole('link', { name: /Calibrate sync/ })).not.toBeInTheDocument();
  });

  it('offers Calibrate once the group actually HAS frame-locked screens', () => {
    // Calibration stays GROUP-scoped on purpose: it measures physical displays
    // standing next to each other with a phone camera. What changed is the
    // gate — the server's derived verdict, not a flag stored on the group.
    renderPage({ groups: [{ ...SAC, syncActive: true }, HEN] });
    fireEvent.click(rtl.getAllByRole('button', { name: 'More actions for RIOT Sacramento' })[0]);
    expect(rtl.getByRole('link', { name: /Calibrate sync/ }))
      .toHaveAttribute('href', '/riot/screens/sync-calibrate?groupId=sac');
  });
});

describe('states (§13)', () => {
  it('loading keeps the table geometry instead of a centred spinner', () => {
    renderPage({ isLoading: true });
    expect(rtl.getByLabelText('Loading screens')).toBeInTheDocument();
  });

  it('an empty fleet invites the first pairing', () => {
    renderPage({ screens: [] });
    expect(rtl.getByText('Connect your first screen')).toBeInTheDocument();
    // One "Pair screen" (the header) — the empty state has a name of its own.
    expect(rtl.getAllByRole('button', { name: 'Pair screen' })).toHaveLength(1);
    fireEvent.click(rtl.getByRole('button', { name: 'Pair your first screen' }));
    expect(onPairScreen).toHaveBeenCalled();
  });

  it('a failed load says so instead of showing an empty fleet', () => {
    renderPage({ isError: true });
    expect(rtl.getByText(/Couldn’t load your screens/)).toBeInTheDocument();
  });
});

// ═══════════════════════════════════════════════════════════════════
// 2026-09-27 — a screen that is downloading content says so, on the row and
// in the Overview. A large file plays only once it is whole on the screen
// (player rule 17); these rows used to read "nothing scheduled" / "Current".
describe('download visibility (2026-09-27)', () => {
  const MB = 1024 * 1024;
  const SIZE = 141 * MB;
  const snapshot = (over: Record<string, unknown> = {}, ageMs = 20_000) => ({
    lastCacheReport: {
      playlist: { count: 2, bytes: 10 },
      downloading: { file: 'Promo%204K.mp4', bytesLoaded: Math.ceil(SIZE * 0.62), bytesTotal: SIZE, deferredCommit: false, ...over },
    } as OpsScreen['lastCacheReport'],
    lastCacheReportAt: new Date(NOW - ageMs).toISOString(),
  });
  const fleet = (over: Record<string, Partial<OpsScreen>>) => FLEET.map((s) => (over[s.id] ? { ...s, ...over[s.id] } : s));
  const desktopRow = (name: string) =>
    within(rtl.getByTestId('screens-desktop')).getAllByRole('button', { name })[0].closest('tr') as HTMLElement;

  it('the row: nothing on glass → the live progress and the file; previous content held → says so', () => {
    renderPage({
      screens: fleet({
        hen1: { lastRenderedHash: 'idle:content-downloading', ...snapshot() },
        hen2: { lastRenderedHash: 'pl:0|10000|old', ...snapshot({ deferredCommit: true }) },
      }),
    });
    const lobby = desktopRow('Henderson Lobby');
    const lobbyStatus = within(lobby).getByText('Downloading new content · 62% of 141 MB').closest('td') as HTMLElement;
    expect(within(lobbyStatus).getByText('Promo 4K.mp4')).toBeInTheDocument();
    // The STATUS cell. (The Content column beside it says what is scheduled,
    // which for this group is genuinely nothing.)
    expect(lobbyStatus).not.toHaveTextContent(/nothing scheduled/i);
    const cardio = desktopRow('Henderson Cardio');
    const cardioStatus = within(cardio).getByText('Still showing previous content · new content 62% of 141 MB').closest('td') as HTMLElement;
    expect(cardioStatus).not.toHaveTextContent(/^Current/);
  });

  it('a stale snapshot is never shown as progress', () => {
    renderPage({
      screens: fleet({
        hen1: { lastRenderedHash: 'idle:content-downloading', ...snapshot({}, 10 * MIN) },
        hen2: { lastRenderedHash: 'pl:0|10000|old', ...snapshot({ deferredCommit: true }, 10 * MIN) },
      }),
    });
    const lobby = desktopRow('Henderson Lobby');
    expect(within(lobby).getByText('Downloading new content')).toBeInTheDocument();
    expect(within(lobby).queryByText(/62%/)).not.toBeInTheDocument();
    expect(within(desktopRow('Henderson Cardio')).queryByText(/Still showing previous content/)).not.toBeInTheDocument();
  });

  it('"Content unavailable" is its own row status, never "nothing scheduled"', () => {
    renderPage({ screens: fleet({ hen1: { lastRenderedHash: 'idle:content-unavailable' } }) });
    const lobby = desktopRow('Henderson Lobby');
    const statusCell = within(lobby).getByText('Content unavailable').closest('td') as HTMLElement;
    expect(statusCell).not.toHaveTextContent(/nothing scheduled/i);
  });

  it('the Overview: one content card carries download status, progress and the file', () => {
    renderPage({ screens: fleet({ hen1: { lastRenderedHash: 'idle:content-downloading', ...snapshot() } }) });
    fireEvent.click(within(rtl.getByTestId('screens-desktop')).getAllByRole('button', { name: 'Henderson Lobby' })[0]);
    const dialog = rtl.getByRole('dialog');
    const card = within(dialog).getByTestId('screen-content-card');
    expect(card).toHaveAttribute('data-reported-state', 'downloading');
    expect(within(card).getByText('Downloading new content · 62% of 141 MB')).toBeInTheDocument();
    expect(within(card).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '62');
    expect(within(card).getByText('Promo 4K.mp4')).toBeInTheDocument();
    expect(within(card).getByText(/starts playing once the download finishes/)).toBeInTheDocument();
    // The Delivery card: the download is what is waiting, never "Nothing waiting".
    expect(within(dialog).getAllByText('Downloading new content · 62% of 141 MB').length).toBe(1);
    expect(within(dialog).queryByText(/Nothing waiting/)).not.toBeInTheDocument();
    // …and the explanation is said once, not twice.
    expect(within(dialog).getAllByText(/starts playing once the download finishes/).length).toBe(1);
  });

  it('the Overview with a stale snapshot shows no bar and no number', () => {
    renderPage({ screens: fleet({ hen1: { lastRenderedHash: 'idle:content-downloading', ...snapshot({}, 10 * MIN) } }) });
    fireEvent.click(within(rtl.getByTestId('screens-desktop')).getAllByRole('button', { name: 'Henderson Lobby' })[0]);
    const dialog = rtl.getByRole('dialog');
    expect(within(dialog).queryByRole('progressbar')).not.toBeInTheDocument();
    expect(within(dialog).queryByText(/62%/)).not.toBeInTheDocument();
  });
});

// ═══════════════════════════════════════════════════════════════════
/**
 * A control must never be enabled for a role the API will answer with 403.
 *
 * `canControl` mirrors `@RequireRoles(SUPER_ADMIN, DISTRICT_ADMIN,
 * SCHOOL_ADMIN)` — the decorator on every write route this surface reaches.
 * The bug this pins: these gates used to read a separate `readOnly` prop wired
 * to `userRole === 'RESTRICTED_VIEWER'`, so a CONTRIBUTOR (neither admin nor
 * viewer) saw every button enabled and collected a 403 on click. Both
 * non-admin roles resolve to `canControl: false`, which is why one matrix
 * covers them.
 */
describe('write gates match the API’s @RequireRoles', () => {
  const openDrawer = (canControl: boolean) => {
    // An ANDROID screen: the app-update control is deliberately absent on a
    // browser player (it has no APK), so gating it can only be asserted on a
    // device that is actually offered it.
    renderPage({
      canControl,
      screens: FLEET.map((s) =>
        s.id === 'g43' ? { ...s, osInfo: 'Android 11', playerVersion: '1.1.0' } : s) as any,
    });
    fireEvent.click(within(rtl.getByTestId('screens-desktop')).getAllByRole('button', { name: 'G43' })[0]);
    const dialog = rtl.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('tab', { name: 'Settings' }));
    return dialog;
  };

  describe.each([
    ['a CONTRIBUTOR / RESTRICTED_VIEWER', false, true],
    ['a SCHOOL_ADMIN', true, false],
  ])('%s', (_label, canControl, expectDisabled) => {
    const check = (el: HTMLElement) =>
      expectDisabled ? expect(el).toBeDisabled() : expect(el).toBeEnabled();

    it('gates Pair screen (POST /screens/pair)', () => {
      renderPage({ canControl });
      check(rtl.getByRole('button', { name: /Pair screen/ }));
    });

    it('gates the empty-fleet Pair screen button', () => {
      renderPage({ canControl, screens: [] });
      check(rtl.getByRole('button', { name: 'Pair your first screen' }));
    });

    it('gates the row Resync (POST /screens/:id/refresh-web)', () => {
      renderPage({ canControl });
      const resync = within(rtl.getByTestId('screens-desktop')).getByRole('button', { name: 'Resync' });
      check(resync);
      fireEvent.click(resync);
      expect(refreshMutate).toHaveBeenCalledTimes(expectDisabled ? 0 : 1);
    });

    it('gates New group (POST /screen-groups)', () => {
      renderPage({ canControl });
      check(rtl.getByRole('button', { name: /New group/ }));
    });

    it('gates the group menu’s writes (PUT/DELETE /screen-groups/:id)', () => {
      renderPage({ canControl });
      fireEvent.click(rtl.getAllByRole('button', { name: 'More actions for RIOT Sacramento' })[0]);
      check(rtl.getByRole('button', { name: 'Rename group' }));
      check(rtl.getByRole('button', { name: 'Set group address' }));
      check(rtl.getByRole('button', { name: 'Delete group' }));
      // Read-only escapes stay open to every role that can see the page.
      expect(rtl.getByRole('button', { name: 'On/off schedule' })).toBeEnabled();
    });

    it('gates the drawer’s rename (PUT /screens/:id)', () => {
      const dialog = openDrawer(canControl);
      openRow('basics-name');
      check(within(dialog).getByLabelText('Screen name'));
      // The Save button also waits on a dirty draft, so drive a real edit.
      fireEvent.change(within(dialog).getByLabelText('Screen name'), { target: { value: 'G43 North' } });
      check(within(dialog).getByRole('button', { name: 'Save' }));
    });

    it('gates the drawer’s orientation (PUT /screens/:id/orientation)', async () => {
      const dialog = openDrawer(canControl);
      await within(dialog).findByTestId('orientation-section');
      openRow('orientation-section');
      check(within(dialog).getByRole('button', { name: 'Portrait' }));
    });

    it('gates the drawer’s group move (PUT /screens/:id)', () => {
      const dialog = openDrawer(canControl);
      openRow('basics-group');
      check(within(dialog).getByLabelText('Group'));
    });

    it('gates Push app update (POST /screens/:id/force-update)', async () => {
      const dialog = openDrawer(canControl);
      check(await within(dialog).findByTestId('apk-push'));
    });

    it('gates Remove screen (DELETE /screens/:id)', () => {
      const dialog = openDrawer(canControl);
      check(within(dialog).getByRole('button', { name: /Remove this screen/ }));
    });

    it('gates both of the drawer’s resync buttons', () => {
      const dialog = openDrawer(canControl);
      // The sticky footer is the only copy of the command.
      const resyncs = within(dialog).getAllByRole('button', { name: /Resync content/ });
      expect(resyncs).toHaveLength(1);
      resyncs.forEach(check);
    });

    it('never gates the read-only escapes', () => {
      const dialog = openDrawer(canControl);
      // Reading is never gated: the live preview link and the History tab stay
      // open to anyone who can see the screen at all.
      // The sticky footer carries it.
      expect(within(dialog).getAllByRole('link', { name: /Open live preview/ }).length).toBeGreaterThan(0);
      expect(within(dialog).getByRole('tab', { name: 'History' })).toBeEnabled();
    });
  });
});

// ═══════════════════════════════════════════════════════════════════
// The row ⋮ menu (2026-09-01 — operator: "none of these buttons hidden
// under the 3 dots do anything")
//
// ⚠️ HONESTY NOTE about what this suite can and cannot prove. The live bug
// was environment-specific: under the App Router, React hydrates the whole
// document, so React's listener and the dismiss listener sat on the SAME
// node, `stopPropagation` could not stop a same-node sibling listener, and
// the panel unmounted on pointerdown before the click landed. Under RTL,
// React attaches to the render container instead, so `stopPropagation`
// DOES work and the old code passes these tests. jsdom cannot reproduce it.
//
// So this suite guards two things it CAN prove: every item still invokes
// its handler (the symptom, for any future refactor), and the structural
// attributes the fix depends on are present (the fix, since stripping them
// silently restores the bug).
// ═══════════════════════════════════════════════════════════════════

describe('row overflow menu', () => {
  const openRowMenu = () => {
    renderPage();
    fireEvent.click(rtl.getAllByRole('button', { name: /More actions for G43/ })[0]);
  };

  it('Open details opens the drawer on Overview', () => {
    openRowMenu();
    fireEvent.click(rtl.getByRole('button', { name: 'Open details' }));
    expect(rtl.getByRole('dialog')).toBeInTheDocument();
    expect(rtl.getByRole('tab', { name: /Overview/ })).toHaveAttribute('aria-selected', 'true');
  });

  it('Settings opens the drawer on the Settings tab', () => {
    openRowMenu();
    fireEvent.click(rtl.getByRole('button', { name: 'Settings' }));
    expect(rtl.getByRole('dialog')).toBeInTheDocument();
    expect(rtl.getByRole('tab', { name: /Settings/ })).toHaveAttribute('aria-selected', 'true');
  });

  it('has no separate Full settings item — Settings is where they live', async () => {
    openRowMenu();
    expect(rtl.queryByRole('button', { name: 'Full settings' })).not.toBeInTheDocument();
    fireEvent.click(rtl.getByRole('button', { name: 'Settings' }));
    const dialog = rtl.getByRole('dialog');
    expect(within(dialog).getByRole('tab', { name: 'Settings' })).toHaveAttribute('aria-selected', 'true');
    // The surface it was clicked on is still the surface it is on: nothing
    // asked the page to roll back to classic (the 2026-09-01 report).
    // And the row menu that launched it steps out of the way.
    expect(rtl.queryByRole('button', { name: 'Open details' })).not.toBeInTheDocument();
  });

  it('Open live preview is a real link, not a dead button', () => {
    openRowMenu();
    expect(rtl.getByRole('link', { name: 'Open live preview' })).toHaveAttribute(
      'href', '/player?deviceId=g43',
    );
  });

  it('the panel and trigger carry the markers the dismiss handler keys on', () => {
    // Removing either attribute silently restores the "nothing happens" bug:
    // the document-level pointerdown listener would close the panel before
    // the click could land. See the useEffect in ScreenOperationsV3.
    openRowMenu();
    const item = rtl.getByRole('button', { name: 'Open details' });
    expect(item.closest('[data-popover-panel]')).not.toBeNull();
    expect(
      rtl.getAllByRole('button', { name: /More actions for G43/ })[0]
        .closest('[data-popover-trigger]'),
    ).not.toBeNull();
  });

  it('a pointerdown inside the panel does not dismiss it', () => {
    openRowMenu();
    const item = rtl.getByRole('button', { name: 'Open details' });
    fireEvent.pointerDown(item);
    expect(rtl.getByRole('button', { name: 'Open details' })).toBeInTheDocument();
  });

  it('a pointerdown outside closes it', () => {
    openRowMenu();
    fireEvent.pointerDown(document.body);
    expect(rtl.queryByRole('button', { name: 'Open details' })).not.toBeInTheDocument();
  });
});

// ═══════════════════════════════════════════════════════════════════
// "Full settings" (2026-09-01 — operator: "it reverts the entire screen back
// to the classic layout and it pulls up the menu but moves it to the top of
// the screen instead of it being next to the actual screen im working on")
//
// Two separate failures, two separate guards below:
//   1. The action swapped the whole page for the classic surface. It now
//      mounts the SAME popover in place (the tests above pin that).
//   2. The panel was anchored off a rect measured BEFORE the row had been
//      scrolled into view, so a row below the fold anchored the panel to
//      wherever it used to be. jsdom does no layout, so the rect is staged by
//      hand: off-screen until `scrollIntoView` runs, on-screen after. An
//      implementation that measures first can only produce the off-screen
//      answer, and the assertion below names the on-screen one.
// ═══════════════════════════════════════════════════════════════════

/** A button-sized rect at `top`, on the right-hand side of the row. */
function stagedRect(top: number): DOMRect {
  const height = 32;
  const right = 900;
  return {
    top, bottom: top + height, left: right - height, right,
    width: height, height, x: right - height, y: top, toJSON: () => ({}),
  } as DOMRect;
}


describe('location details agree with the fleet map', () => {
  const address = '100 Market Street, Sacramento, CA';
  it('shows the saved group address and offers Edit group address', () => {
    renderPage({ groups: [{ ...SAC, address }, HEN] });
    expect(rtl.getAllByText(address).length).toBeGreaterThan(0);
    fireEvent.click(rtl.getAllByRole('button', { name: 'More actions for RIOT Sacramento' })[0]);
    expect(rtl.getByRole('button', { name: 'Edit group address' })).toBeEnabled();
    expect(rtl.queryByRole('button', { name: 'Set group address' })).not.toBeInTheDocument();
  });
  it('shows the inherited group address in screen Settings without storing a screen override', () => {
    updateScreenMutate.mockClear();
    renderPage({ groups: [{ ...SAC, address }, HEN], onSetScreenLocation: jest.fn() });
    fireEvent.click(within(rtl.getByTestId('screens-desktop')).getAllByRole('button', { name: 'G43' })[0]);
    const dialog = rtl.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('tab', { name: 'Settings' }));
    openRow('basics-address');
    expect(within(dialog).getByText(address)).toBeInTheDocument();
    expect(within(dialog).getByText('From group address')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Override' })).toBeEnabled();
    expect(updateScreenMutate).not.toHaveBeenCalled();
  });
  it('uses the API effective address, including an account location', () => {
    renderPage({ screens: [scr({ id: 'located', name: 'Located', effectiveAddress: address, geoSource: 'tenant' })], onSetScreenLocation: jest.fn() });
    fireEvent.click(within(rtl.getByTestId('screens-desktop')).getByRole('button', { name: 'Located' }));
    const dialog = rtl.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('tab', { name: 'Settings' }));
    // The row's one line carries the address and the screen's clock…
    expect(within(rtl.getByTestId('basics-address')).getByText(/^100 Market Street, Sacramento, CA · /)).toBeInTheDocument();
    openRow('basics-address');
    expect(within(dialog).getByText(address)).toBeInTheDocument();
    expect(within(dialog).getByText('From account location')).toBeInTheDocument();
  });
});

// ═══════════════════════════════════════════════════════════════════
// 2026-12-05 — the status words are the words that say whether a screen
// works; a Spanish operator must not read them in English.
describe('under the es catalogue', () => {
  beforeAll(() => __setTestLocale('es', esMessages as Record<string, unknown>));
  afterAll(() => __setTestLocale('en'));

  const ENGLISH = [
    'Needs attention', 'Offline', 'Content behind', 'Push delayed', 'Nothing scheduled', 'Troubleshoot',
    'Resync', 'Current', 'Never', 'All good', 'Scheduled', 'Online', 'Unnamed screen', 'Can’t confirm picture yet',
  ];

  it('renders no known English status word', () => {
    renderPage();
    const text = document.body.textContent ?? '';
    for (const word of ENGLISH) expect(text).not.toContain(word);
    expect(text).toContain('Sin conexión');
    expect(text).toContain('Requiere atención');
  });
});

describe('small text reads at WCAG AA contrast (4.5:1)', () => {
  // These shades measure under 4.5:1 on the white and slate-50 surfaces the
  // list sits on (slate-400 2.6:1, emerald-600 3.7:1, amber-600 3.2:1). They
  // stay fine for icons and dots; text carries the 500/700 shades instead.
  const LOW_CONTRAST_TEXT = /(?:^|\s)text-(?:slate-400|emerald-600|amber-600|rose-600)(?:\s|$)/;
  const ownText = (el: Element) =>
    Array.from(el.childNodes).some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim() !== '');

  it('no element that carries its own text uses a sub-AA shade, on desktop or phone', () => {
    const { container } = renderPage();
    const offenders = Array.from(container.querySelectorAll('[class]'))
      .filter((el) => !(el instanceof SVGElement) && LOW_CONTRAST_TEXT.test(el.getAttribute('class') ?? '') && ownText(el))
      .map((el) => `${el.tagName.toLowerCase()}: ${(el.textContent ?? '').trim().slice(0, 40)}`);
    expect(offenders).toEqual([]);
  });
});

describe('"Report a problem" on a phone sits under the list, not over the row actions', () => {
  const setWidth = (w: number) => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: w });
    window.dispatchEvent(new Event('resize'));
  };
  afterEach(() => act(() => setWidth(1024)));

  it('a phone-width Screens page offers the in-flow slot', () => {
    setWidth(390);
    renderPage();
    expect(rtl.getByTestId('screens-report-slot')).toBeInTheDocument();
  });

  it('a desktop-width page does not (the floating button sits clear of the table there)', () => {
    setWidth(1280);
    renderPage();
    expect(rtl.queryByTestId('screens-report-slot')).not.toBeInTheDocument();
  });
});

describe('no control inside another control (phone cards and desktop rows)', () => {
  const INTERACTIVE = 'button, a[href], input, select, textarea, [role="button"], [role="link"], [tabindex]:not([tabindex="-1"])';

  it('no interactive element contains another one', () => {
    const { container } = renderPage();
    const nested = Array.from(container.querySelectorAll(INTERACTIVE))
      .filter((el) => el.querySelector(INTERACTIVE))
      .map((el) => `${el.tagName.toLowerCase()}[${el.getAttribute('role') ?? ''}]: ${(el.textContent ?? '').trim().slice(0, 40)}`);
    expect(nested).toEqual([]);
  });

  it('on a phone the screen’s own button opens the drawer, and the action beside it runs only the action', () => {
    renderPage();
    const open = rtl.getAllByTestId('mobile-screen-open').find((b) => b.textContent?.includes('G43'))!;
    expect(open.tagName).toBe('BUTTON');
    const card = open.parentElement!;
    fireEvent.click(within(card).getByRole('button', { name: 'Resync' }));
    expect(refreshMutate).toHaveBeenCalledTimes(1);
    expect(rtl.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.click(open);
    expect(rtl.getByRole('dialog')).toBeInTheDocument();
  });
});

