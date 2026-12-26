/**
 * Player & offline (§7.6) — the page contract, rendered.
 *
 * Mocked at `apiFetch`, not at the hooks, so the REAL use-api hooks run with
 * their REAL URLs and bodies. That is what proves the policy writes go to
 * `PUT /tenants/me/ota-window` + `PUT /tenants/me/canary-rollout`, and that
 * "Policy saved" is not spoken until the server has answered AND the
 * authoritative state has been re-read (§13.2).
 */
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const apiFetch = jest.fn();
jest.mock('@/lib/api-client', () => ({
  apiFetch: (path: string, opts?: any) => apiFetch(path, opts),
  getApiUrl: () => 'http://api.test/api/v1',
}));

let role = 'SCHOOL_ADMIN';
jest.mock('@/store/ui-store', () => ({
  useUIStore: (sel: any) => sel({ user: { role }, token: 'tok' }),
}));

jest.mock('next/navigation', () => ({
  useParams: () => ({ schoolId: 't1' }),
  useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
  usePathname: () => '/t1/settings/player',
}));

let confirmAnswer = true;
jest.mock('@/components/ui/app-dialog', () => ({
  appConfirm: jest.fn(async () => confirmAnswer),
}));

import { SettingsShellProvider, useSettingsShell } from '@/components/settings/shell/SettingsShellContext';
import { PlayerUpdatesPanel } from '@/components/settings/player/PlayerUpdatesPanel';
import ScreenUpdatesNotePage from '../page';

/** The owner console's panel, as it renders at /super/player-updates. */
const PlayerSettingsPage = () => <PlayerUpdatesPanel schoolId="t1" />;
import OfflinePage from '../offline/page';
import UsbLegacyPage from '../../usb/page';

const NOW = Date.now();
const iso = (msAgo: number) => new Date(NOW - msAgo).toISOString();
const MIN = 60_000;
const DAY = 24 * 60 * 60_000;

type Fixture = {
  screens?: any[];
  latest?: any;
  canary?: any;
  window?: any;
  autoUpdate?: boolean;
};

function serve(f: Fixture = {}) {
  apiFetch.mockImplementation(async (path: string) => {
    if (path === '/tenants') return { id: 't1', name: 'Springfield' };
    if (path === '/screens') return f.screens ?? [];
    if (path === '/playlists') return [];
    if (path === '/player/latest-version') return f.latest ?? { versionName: '1.1.12', versionCode: 112, source: 'github' };
    if (path === '/tenants/me/auto-update-player') return { enabled: !!f.autoUpdate };
    if (path === '/tenants/me/ota-window') return f.window ?? { start: null, end: null, timezone: null };
    if (path === '/tenants/me/canary-rollout') return f.canary ?? { percent: 100, setAt: null, autoPromote: true, soakHours: 24 };
    if (path === '/tenants/me/usb-ingest') return { enabled: true, hasKey: true, keyRotatedAt: iso(DAY) };
    return {};
  });
}

/** Exposes the shell's registered save contract without mounting the whole shell. */
function SaveHarness() {
  const { page } = useSettingsShell();
  if (!page?.save) return null;
  return (
    <button type="button" data-testid="shell-save" onClick={() => { /* as SettingsSaveBar: a refused save is not an unhandled rejection */ void Promise.resolve(page.save?.onSave?.()).catch(() => {}); }}>
      {`dirty:${page.save.dirty} saving:${page.save.saving ? 'yes' : 'no'}`}
    </button>
  );
}

function renderPage(Page: React.ComponentType) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <SettingsShellProvider>
        <Page />
        <SaveHarness />
      </SettingsShellProvider>
    </QueryClientProvider>,
  );
}

/**
 * Type a maintenance-window time and settle it.
 *
 * 2026-09-22 — Start / End are `TimeField` on a fine pointer (the only path
 * jsdom can take: no matchMedia ⇒ not coarse). It is a text box that reports
 * on blur, not a native `<input type=time>` that reports every keystroke, so
 * a bare `change` leaves a DRAFT the page never receives. The blur is the
 * commit, exactly as it is for the operator. Its DISPLAY is 12-hour; the
 * value it reports — and the body the PUT carries — stays `HH:MM`.
 */
const typeWindow = (label: 'Start' | 'End', hhmm: string) => {
  const field = screen.getByLabelText(label);
  fireEvent.change(field, { target: { value: hhmm } });
  fireEvent.blur(field);
};

const online = (over: any = {}) => ({
  id: 's1',
  name: 'Lobby',
  status: 'ONLINE',
  lastPingAt: iso(20_000),
  playerVersion: '1.1.12',
  playerVersionAt: iso(5 * MIN),
  ...over,
});

beforeEach(() => {
  role = 'SCHOOL_ADMIN';
  confirmAnswer = true;
  apiFetch.mockReset();
});

describe('status model — one label per state, text always present', () => {
  const cases: Array<[string, Fixture, string]> = [
    ['current', { screens: [online()] }, 'Current'],
    ['update available', { screens: [online({ playerVersion: '1.1.9' })] }, 'Update available'],
    [
      'partially deployed',
      { screens: [online(), online({ id: 's2', playerVersion: '1.1.9' })] },
      'Partially deployed',
    ],
    [
      'rollout scheduled',
      {
        screens: [online({ playerVersion: '1.1.9' })],
        autoUpdate: true,
        window: { start: '22:00', end: '04:00', timezone: 'America/Chicago' },
      },
      'Rollout scheduled',
    ],
    [
      'canary in progress',
      {
        screens: [online({ playerVersion: '1.1.9' })],
        canary: { percent: 10, setAt: iso(2 * 3_600_000), autoPromote: true, soakHours: 24 },
      },
      'Canary in progress',
    ],
    [
      'paused',
      {
        screens: [online({ playerVersion: '1.1.9' })],
        canary: { percent: 0, setAt: iso(3_600_000), autoPromote: true, soakHours: 24 },
      },
      'Paused',
    ],
    [
      'failed on devices',
      { screens: [online({ playerVersion: '1.1.9', lastOtaErrorAt: iso(3_600_000) })] },
      'Failed on one or more devices',
    ],
    ['unknown / stale reporting', { screens: [online({ playerVersionAt: iso(3 * DAY) })] }, 'Unknown — stale reporting'],
  ];

  it.each(cases)('renders %s', async (_name, fixture, label) => {
    serve(fixture);
    renderPage(PlayerSettingsPage);
    expect(await screen.findByText(label)).toBeInTheDocument();
  });
});

it('never states a version it cannot evidence', async () => {
  serve({ latest: { versionName: null, versionCode: null, source: 'unknown' }, screens: [online()] });
  renderPage(PlayerSettingsPage);
  expect(await screen.findByText(/Couldn't check for the newest version/i)).toBeInTheDocument();
  expect(
    screen.getByText(/Can't check the rollout yet/i),
  ).toBeInTheDocument();
});

// 2026-12-25 — the server could not read the release list. An API that says so
// sends `couldNotCheck`; to a super admin also why and since when.
describe('the update list could not be read', () => {
  const unread = (over: any = {}) => ({
    versionName: null, versionCode: null, source: 'unknown', managerVersionName: null, managerVersionCode: null,
    couldNotCheck: true,
    updateList: { problem: 'no-access', since: iso(3 * 60 * MIN), lastKnownVersion: '1.1.68', lastKnownAt: iso(DAY) },
    ...over,
  });

  it('says so plainly, with since when, why and the last known version, and does not blame the screens', async () => {
    serve({ latest: unread(), screens: [online()] });
    renderPage(PlayerSettingsPage);
    const detail = await screen.findByTestId('update-list-detail');
    expect(detail).toHaveTextContent(`Checks for the newest version have been failing since ${new Date(iso(3 * 60 * MIN)).toLocaleString()}.`);
    expect(detail).toHaveTextContent("GitHub refused the request or did not find the repository. Check the server's GitHub token.");
    expect(detail).toHaveTextContent('The last version the server could name was v1.1.68');
    expect(screen.getAllByText("Couldn't check for updates").length).toBeGreaterThan(0); // the pill
    // The version itself stays "Unknown"; nothing reads as up to date or as a silent fleet.
    expect(screen.getAllByText('Unknown').length).toBeGreaterThan(0);
    expect(screen.queryByText('Current')).not.toBeInTheDocument();
    expect(screen.queryByText(/stale reporting/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Can't check the rollout yet/)).not.toBeInTheDocument();
  });

  it.each([
    ['rate-limited', 'GitHub is limiting how often this server may ask.'],
    ['unreachable', 'GitHub did not answer, or answered with an error.'],
    ['no-release', 'The release list names no Player release with an app file.'],
  ])('%s has its own words', async (problem, words) => {
    serve({ latest: unread({ updateList: { problem, since: iso(MIN), lastKnownVersion: null, lastKnownAt: null } }) });
    renderPage(PlayerSettingsPage);
    const detail = await screen.findByTestId('update-list-detail');
    expect(detail).toHaveTextContent(words);
    expect(detail).not.toHaveTextContent('The last version');
  });

  it('a cause this page does not know yet shows no raw key', async () => {
    serve({ latest: unread({ updateList: { problem: 'something-new', since: iso(MIN), lastKnownVersion: null, lastKnownAt: null } }) });
    renderPage(PlayerSettingsPage);
    expect(await screen.findByTestId('update-list-detail')).toHaveTextContent(/^Checks for the newest version have been failing since [^.]+\.$/);
  });

  it('while the last good list still names the version, the page stays as it is and the owner sees the cause', async () => {
    serve({
      latest: {
        versionName: '1.1.68', versionCode: 10168, source: 'github', managerVersionName: null, managerVersionCode: null,
        updateList: { problem: 'rate-limited', since: iso(20 * MIN), lastKnownVersion: '1.1.68', lastKnownAt: iso(25 * MIN) },
      },
      screens: [online()],
    });
    renderPage(PlayerSettingsPage);
    expect(await screen.findByTestId('update-list-detail')).toHaveTextContent('GitHub is limiting how often this server may ask.');
    expect(screen.queryByText("Couldn't check for updates")).not.toBeInTheDocument();
    expect(screen.queryByText(/Couldn't check for the newest version/)).not.toBeInTheDocument();
  });

  it('without the cause (not a super admin) only the neutral sentence is shown', async () => {
    serve({ latest: unread({ updateList: undefined }), screens: [online()] });
    renderPage(PlayerSettingsPage);
    expect((await screen.findAllByText(/Couldn't check for the newest version/)).length).toBeGreaterThan(0);
    expect(screen.queryByTestId('update-list-detail')).not.toBeInTheDocument();
    expect(screen.queryByText(/GitHub/)).not.toBeInTheDocument();
  });

  it('a failed install still leads', async () => {
    serve({ latest: unread(), screens: [online({ lastOtaErrorAt: iso(MIN) })] });
    renderPage(PlayerSettingsPage);
    expect((await screen.findAllByText('Failed on one or more devices')).length).toBeGreaterThan(0);
  });
});

it('separates rollout verification from any policy result', async () => {
  serve({ screens: [online(), online({ id: 's2', playerVersion: '1.1.9' })] });
  renderPage(PlayerSettingsPage);
  expect(await screen.findByText('Rollout verified on 1/2 screens.')).toBeInTheDocument();
  // Nothing has been saved, so no policy claim is on screen.
  expect(screen.queryByText(/Saved at .*\./)).not.toBeInTheDocument();
});

it('says "Policy saved" only after the server answers AND the state is re-read', async () => {
  serve({ screens: [online()] });
  renderPage(PlayerSettingsPage);
  await screen.findByText('Current');

  // Make the window editor dirty.
  typeWindow('Start', '22:00');
  typeWindow('End', '04:00');
  fireEvent.change(screen.getByLabelText('Timezone (IANA)'), { target: { value: 'America/Chicago' } });
  await waitFor(() => expect(screen.getByTestId('shell-save')).toHaveTextContent('dirty:1'));

  // Hold the PUT open: while it is in flight nothing may claim success.
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = () => r(); });
  apiFetch.mockImplementation(async (path: string, opts?: any) => {
    if (path === '/tenants/me/ota-window' && opts?.method === 'PUT') {
      await gate;
      return { start: '22:00', end: '04:00', timezone: 'America/Chicago' };
    }
    if (path === '/tenants') return { id: 't1', name: 'Springfield' };
    if (path === '/screens') return [online()];
    if (path === '/player/latest-version') return { versionName: '1.1.12', source: 'github' };
    if (path === '/tenants/me/auto-update-player') return { enabled: false };
    if (path === '/tenants/me/ota-window') return { start: '22:00', end: '04:00', timezone: 'America/Chicago' };
    if (path === '/tenants/me/canary-rollout') return { percent: 100, setAt: null, autoPromote: true, soakHours: 24 };
    if (path === '/tenants/me/usb-ingest') return { enabled: true, hasKey: true, keyRotatedAt: null };
    return {};
  });

  fireEvent.click(screen.getByTestId('shell-save'));
  await waitFor(() => expect(screen.getByTestId('shell-save')).toHaveTextContent('saving:yes'));
  expect(screen.queryByText(/Saved at .*\./)).not.toBeInTheDocument();

  await act(async () => { release(); });
  expect(await screen.findByText(/Saved at .*\./)).toBeInTheDocument();
  const put = apiFetch.mock.calls.find(([p, o]: any[]) => p === '/tenants/me/ota-window' && o?.method === 'PUT');
  expect(JSON.parse(put![1].body)).toEqual({ start: '22:00', end: '04:00', timezone: 'America/Chicago' });
});

it('keeps input and refuses to save a half-configured window', async () => {
  serve({ screens: [online()] });
  renderPage(PlayerSettingsPage);
  await screen.findByText('Current');
  typeWindow('Start', '22:00');
  await waitFor(() => expect(screen.getByTestId('shell-save')).toHaveTextContent('dirty:1'));
  fireEvent.click(screen.getByTestId('shell-save'));
  expect(await screen.findByText('Set start, end and time zone together, or clear all three.')).toBeInTheDocument();
  // The field KEEPS what was entered — displayed 12-hour, held as 22:00.
  expect(screen.getByLabelText('Start')).toHaveValue('10:00 PM');
  expect(apiFetch.mock.calls.some(([p, o]: any[]) => p === '/tenants/me/ota-window' && o?.method === 'PUT')).toBe(false);
});

it('a contributor gets the read-only surface and no save contract', async () => {
  role = 'CONTRIBUTOR';
  serve({ screens: [online()] });
  renderPage(PlayerSettingsPage);
  expect(await screen.findByText(/Changing these policies needs an organization administrator\./)).toBeInTheDocument();
  expect(screen.queryByTestId('shell-save')).not.toBeInTheDocument();
  expect(screen.getByLabelText('Start')).toBeDisabled();
});

describe('the old USB settings URLs send you to Playlists (no USB settings any more)', () => {
  it('at /settings/player/offline', async () => {
    renderPage(OfflinePage);
    expect(await screen.findByText(/USB has no settings any more/)).toBeInTheDocument();
    expect(screen.queryByText('USB ingest security')).not.toBeInTheDocument();
  });

  it('and at the preserved /settings/usb', async () => {
    renderPage(UsbLegacyPage);
    expect(await screen.findByText(/USB has no settings any more/)).toBeInTheDocument();
  });
});

// 2026-10-26 — owner decision 3: "Updates are managed by VenueOS." The URL a
// customer used to manage rollouts at is now one plain note, and the controls
// above render only in the owner console.
describe('customers see a plain note at /settings/player', () => {
  it('says VenueOS manages updates, offers Screens, and shows no rollout controls', () => {
    role = 'SCHOOL_ADMIN';
    renderPage(ScreenUpdatesNotePage);
    // 2026-12-04: this address renders Organization → Screens; the note is one
    // of its sections and still says who manages updates.
    expect(screen.getByTestId('screen-updates-note')).toHaveTextContent('Updates are managed by VenueOS');
    expect(screen.getByRole('link', { name: /Open Screens/ })).toHaveAttribute('href', '/t1/screens');
    expect(screen.getByTestId('player-app-download')).toHaveAttribute('href', '/download/player');
    expect(screen.queryByText(/auto-update|update window/i)).toBeNull();
    expect(screen.queryByText(/cohort|soak|canary/i)).toBeNull();
    expect(screen.queryByTestId('screen-updates-owner-link')).toBeNull();
  });

  it('the owner gets one link to the console', () => {
    role = 'SUPER_ADMIN';
    renderPage(ScreenUpdatesNotePage);
    expect(screen.getByTestId('screen-updates-owner-link')).toHaveAttribute('href', '/super/player-updates');
  });
});

// 2026-12-04 — LED poster defaults show only where there is an LED wall.
describe('hasLedWall', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { hasLedWall } = require('@/components/settings/cc/ScreensSettingsPage');
  it('is false for an account with ordinary screens, or before the list has loaded', () => {
    expect(hasLedWall(undefined, false)).toBe(false);
    expect(hasLedWall([], false)).toBe(false);
    expect(hasLedWall([{ hardwareModel: 'generic-android', canvasW: null, canvasH: null }], false)).toBe(false);
  });
  it('is true for an LED controller, a screen with its own canvas size, or a stored poster size', () => {
    expect(hasLedWall([{ hardwareModel: 'novastar-taurus' }], false)).toBe(true);
    expect(hasLedWall([{ hardwareModel: 'generic-android', canvasW: 3840 }], false)).toBe(true);
    expect(hasLedWall([], true)).toBe(true);
  });
});
