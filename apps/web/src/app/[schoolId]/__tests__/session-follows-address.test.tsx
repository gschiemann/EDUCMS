/**
 * The session follows the address, proven through the REAL school layout, the
 * real store, the real switch hook and a real query cache. Only the network
 * (`apiFetch`), the shell and the router are stand-ins. The router stand-in
 * does what Next does: a new first segment re-creates the layout.
 */
import * as React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

let show: (pathname: string) => void = () => {};
const PathContext = React.createContext('/');
function go(url: string, how: 'pushState' | 'replaceState') {
  window.history[how]({}, '', url);
  show(window.location.pathname);
}
const push = jest.fn((url: string) => go(url, 'pushState'));
const replace = jest.fn((url: string, _options?: unknown) => go(url, 'replaceState'));
const router = { push, replace };
jest.mock('next/navigation', () => ({
  usePathname: () => React.useContext(PathContext),
  useParams: () => ({ schoolId: React.useContext(PathContext).split('/')[1] }),
  useRouter: () => router,
}));

jest.mock('@/components/layout/DashboardLayout', () => ({
  DashboardLayout: ({ children }: { children: React.ReactNode }) => <div data-testid="shell">{children}</div>,
}));
jest.mock('@/hooks/use-encode-target', () => ({
  EncodeTargetProvider: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('@/components/auth/TermsGate', () => ({ TermsGate: () => null }));
jest.mock('@/lib/client-logger', () => ({ clog: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));

const toastError = jest.fn();
jest.mock('sonner', () => ({ toast: { error: (...args: unknown[]) => toastError(...args) } }));

const apiFetch = jest.fn();
jest.mock('@/lib/api-client', () => ({ apiFetch: (...args: unknown[]) => apiFetch(...args) }));

import SchoolLayout from '../layout';
import { FOLLOW_ADDRESS_MAX_WAIT_MS, FOLLOW_ADDRESS_SAY_SO_MS, __resetRefusedOrganizations } from '@/components/layout/SessionFollowsAddress';
import { useTenantSwitch } from '@/hooks/use-tenant-switch';
import { useUIStore } from '@/store/ui-store';
import { __setTestLocale } from '../../../../test-mocks/next-intl';
import es from '@/i18n/messages/es.json';
import zh from '@/i18n/messages/zh.json';

type Org = { id: string; slug: string; name: string; parentId: string | null; supportAccess?: string | null };
const DISTRICT: Org = { id: 'id-district', slug: 'river-district', name: 'River District', parentId: null };
const CEDAR: Org = { id: 'id-cedar', slug: 'cedar', name: 'Cedar Elementary', parentId: DISTRICT.id };
const OAK: Org = { id: 'id-oak', slug: 'oak', name: 'Oak Middle', parentId: DISTRICT.id };
const ALL = [DISTRICT, CEDAR, OAK];

const userOf = (org: Org) => ({
  id: 'person', email: 'p@example.test', role: 'DISTRICT_ADMIN', tenantId: org.id, tenantSlug: org.slug, tenantName: org.name,
});
const refusal = (code = 'TENANT_SWITCH_NOT_AUTHORIZED') => Object.assign(new Error('Refused'), { status: 403, code });
const sessionOrg = () => ALL.find((o) => o.id === useUIStore.getState().user?.tenantId) as Org;

let accessible: () => Promise<unknown>;
let tenantRead: () => Promise<unknown>;
let answerSwitch: (id: string) => Promise<unknown>;
const switched = (id: string) => {
  const org = ALL.find((o) => o.id === id) as Org;
  return { access_token: `token-${id}`, user: userOf(org) };
};
const switchCalls = () =>
  apiFetch.mock.calls.filter(([path]) => path === '/tenants/switch').map(([, init]) => JSON.parse(init.body).tenantId);
function deferred<T = unknown>() {
  let resolve!: (v: T) => void; let reject!: (e: unknown) => void;
  const promise = new Promise<T>((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
}

let mismatches: string[] = [];
let switchFromPage: ReturnType<typeof useTenantSwitch>['switchToTenant'];
/** The page: what it is headed, and whose session a click on it would use. */
function Page() {
  const segment = React.useContext(PathContext).split('/')[1];
  const session = useUIStore((s) => s.user);
  const { switchToTenant } = useTenantSwitch();
  React.useLayoutEffect(() => {
    switchFromPage = switchToTenant;
    if (session && segment !== session.tenantSlug && segment !== session.tenantId) {
      mismatches.push(`${segment} as ${session.tenantSlug}`);
    }
  });
  return <button data-testid="page">{`${segment}:${session?.tenantSlug}`}</button>;
}

let rerenderAll: () => void = () => {};
function App() {
  const [pathname, setPathname] = React.useState(window.location.pathname);
  const [, bump] = React.useReducer((n: number) => n + 1, 0);
  React.useLayoutEffect(() => { show = setPathname; rerenderAll = bump; }, []);
  return (
    <PathContext.Provider value={pathname}>
      <SchoolLayout key={pathname.split('/')[1]}><Page /></SchoolLayout>
    </PathContext.Provider>
  );
}

const settle = () => act(async () => { for (let i = 0; i < 5; i += 1) await new Promise((r) => setTimeout(r, 0)); });
async function open(url: string, session: Org | null, { strict = false } = {}) {
  window.history.pushState({}, '', url);
  useUIStore.setState({ token: session ? 'token-start' : null, user: session ? userOf(session) : null });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = <QueryClientProvider client={client}><App /></QueryClientProvider>;
  render(strict ? <React.StrictMode>{tree}</React.StrictMode> : tree);
  await settle();
}
const address = () => window.location.pathname + window.location.search + window.location.hash;

beforeEach(() => {
  jest.clearAllMocks();
  __resetRefusedOrganizations();
  localStorage.clear(); sessionStorage.clear();
  mismatches = [];
  accessible = async () => ({ current: sessionOrg()?.id, tenants: ALL });
  tenantRead = async () => sessionOrg() ?? null;
  answerSwitch = async (id) => switched(id);
  apiFetch.mockImplementation((path: string, init?: { body: string }) => {
    if (path === '/tenants') return tenantRead();
    if (path === '/tenants/accessible') return accessible();
    if (path === '/tenants/switch') return answerSwitch(JSON.parse(init!.body).tenantId);
    return Promise.reject(new Error(`unexpected ${path}`));
  });
});
// Nothing on a page was ever reachable while its heading and its session disagreed.
afterEach(() => { expect(mismatches).toEqual([]); });

it('switches a district session to the school in the address, and shows nothing until it has', async () => {
  const answer = deferred();
  answerSwitch = () => answer.promise;
  await open('/cedar/screens?filter=offline#row-3', DISTRICT);

  expect(switchCalls()).toEqual([CEDAR.id]);
  expect(screen.queryByTestId('shell')).toBeNull();
  expect(screen.queryByTestId('page')).toBeNull();

  answer.resolve(switched(CEDAR.id));
  await settle();
  expect(screen.getByTestId('page')).toHaveTextContent('cedar:cedar');
  expect(useUIStore.getState().token).toBe(`token-${CEDAR.id}`);
  expect(address()).toBe('/cedar/screens?filter=offline#row-3');
  expect(switchCalls()).toHaveLength(1);
  expect(push).not.toHaveBeenCalled();
  expect(toastError).not.toHaveBeenCalled();
});

it('does the same from a school session on the district address', async () => {
  await open('/river-district/dashboard', CEDAR);
  expect(switchCalls()).toEqual([DISTRICT.id]);
  expect(screen.getByTestId('page')).toHaveTextContent('river-district:river-district');
});

it('writes the slug in place of an id, keeping the rest of the address', async () => {
  await open('/id-cedar/playlists/p1?tab=items#top', DISTRICT);
  expect(switchCalls()).toEqual([CEDAR.id]);
  expect(address()).toBe('/cedar/playlists/p1?tab=items#top');
  expect(screen.getByTestId('page')).toHaveTextContent('cedar:cedar');
});

it('asks once however often the layout renders, and under StrictMode', async () => {
  const answer = deferred();
  answerSwitch = () => answer.promise;
  await open('/cedar/screens', DISTRICT, { strict: true });
  for (let i = 0; i < 25; i += 1) act(() => rerenderAll());
  act(() => useUIStore.getState().setUser({ ...userOf(DISTRICT), firstName: 'Pat' }));
  await settle();
  expect(switchCalls()).toHaveLength(1);
  answer.resolve(switched(CEDAR.id));
  await settle();
  expect(screen.getByTestId('page')).toBeInTheDocument();
  expect(switchCalls()).toHaveLength(1);
});

it('goes to the same page of the session’s own organization when refused, says so, and never asks again', async () => {
  answerSwitch = async () => { throw refusal(); };
  await open('/cedar/screens?filter=offline#row-3', DISTRICT);

  expect(address()).toBe('/river-district/screens?filter=offline#row-3');
  expect(replace).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId('page')).toHaveTextContent('river-district:river-district');
  expect(toastError).toHaveBeenCalledWith(
    'That organization could not be opened. You are still in River District.', { id: 'organization-not-opened' },
  );
  expect(useUIStore.getState().token).toBe('token-start');

  // A link to it later in the same visit: told again, not asked again.
  await act(async () => push('/cedar/dashboard'));
  await settle();
  expect(address()).toBe('/river-district/dashboard');
  expect(switchCalls()).toHaveLength(1);
  expect(toastError).toHaveBeenCalledTimes(2);
});

it.each([
  ['es', es, 'No se pudo abrir esa organización. Sigues en River District.'],
  ['zh', zh, '无法打开该组织。你仍在 River District。'],
])('says it in %s', async (locale, messages, line) => {
  __setTestLocale(locale, messages as Record<string, unknown>);
  try {
    answerSwitch = async () => { throw refusal(); };
    await open('/cedar/screens', DISTRICT);
    expect(toastError).toHaveBeenCalledWith(line, expect.anything());
  } finally { __setTestLocale('en'); }
});

it('does not ask for an organization the list says needs the customer’s approval', async () => {
  accessible = async () => ({ current: DISTRICT.id, tenants: [DISTRICT, { ...CEDAR, supportAccess: null }] });
  await open('/cedar/screens', DISTRICT);
  expect(switchCalls()).toEqual([]);
  expect(address()).toBe('/river-district/screens');
  expect(toastError).toHaveBeenCalledTimes(1);
});

it('stays out of the way when the API client is already leaving for the page that explains the refusal', async () => {
  answerSwitch = async () => { throw refusal('SUPPORT_ACCESS_REQUIRED'); };
  await open('/cedar/screens', DISTRICT);
  expect(replace).not.toHaveBeenCalled();
  expect(toastError).not.toHaveBeenCalled();
  expect(screen.queryByTestId('page')).toBeNull();
});

it('asks for nothing until the list has loaded', async () => {
  const list = deferred();
  accessible = () => list.promise;
  await open('/cedar/screens', DISTRICT);
  expect(switchCalls()).toEqual([]);
  expect(screen.queryByTestId('page')).toBeNull();
  accessible = async () => ({ current: sessionOrg().id, tenants: ALL });
  list.resolve({ current: DISTRICT.id, tenants: ALL });
  await settle();
  expect(switchCalls()).toEqual([CEDAR.id]);
  expect(screen.getByTestId('page')).toHaveTextContent('cedar:cedar');
});

it('asks for nothing until the session’s own organization is known', async () => {
  tenantRead = () => new Promise(() => {});
  await open('/cedar/screens', DISTRICT);
  expect(switchCalls()).toEqual([]);
  expect(screen.queryByTestId('page')).toBeNull();
});

it('reads a failed list once more, then opens the session’s own organization', async () => {
  let reads = 0;
  accessible = async () => { reads += 1; throw new Error('down'); };
  await open('/cedar/screens', DISTRICT);
  await waitFor(() => expect(address()).toBe('/river-district/screens'));
  expect(reads).toBeGreaterThanOrEqual(2);
  expect(reads).toBeLessThanOrEqual(3); // the third is the next page's own first read
  expect(switchCalls()).toEqual([]);
  expect(toastError).toHaveBeenCalledTimes(1);
});

it('leaves a person with one organization alone, and still re-labels their old address', async () => {
  accessible = async () => ({ current: CEDAR.id, tenants: [CEDAR] });
  await open('/cedar/screens', CEDAR);
  expect(screen.getByTestId('page')).toHaveTextContent('cedar:cedar');
  expect(replace).not.toHaveBeenCalled();

  mismatches = [];
  await act(async () => push('/cedar-old-name/screens?x=1'));
  await settle();
  mismatches = []; // the old label of their own organization, for the instant before the re-label
  expect(address()).toBe('/cedar/screens?x=1');
  expect(switchCalls()).toEqual([]);
  expect(toastError).not.toHaveBeenCalled();
});

it('shows the page at once when address and session already agree', async () => {
  accessible = () => new Promise(() => {});
  tenantRead = () => new Promise(() => {});
  await open('/cedar/screens', CEDAR);
  expect(screen.getByTestId('page')).toBeInTheDocument();
});

it('follows each arrival: to a school by a link, and back to the district', async () => {
  await open('/river-district/dashboard', DISTRICT);
  expect(switchCalls()).toEqual([]);
  await act(async () => push('/cedar/screens'));
  await settle();
  expect(screen.getByTestId('page')).toHaveTextContent('cedar:cedar');
  await act(async () => go('/river-district/dashboard', 'pushState'));
  await settle();
  expect(screen.getByTestId('page')).toHaveTextContent('river-district:river-district');
  expect(switchCalls()).toEqual([CEDAR.id, DISTRICT.id]);
});

it('does not undo the switcher while its own navigation is still on the way', async () => {
  await open('/river-district/screens', DISTRICT);
  push.mockImplementationOnce(() => {}); // the route has not landed yet
  await act(async () => { await switchFromPage({ id: CEDAR.id, slug: CEDAR.slug }, '/cedar/screens'); });
  await settle();
  expect(useUIStore.getState().user?.tenantId).toBe(CEDAR.id);
  expect(screen.queryByTestId('page')).toBeNull();
  expect(switchCalls()).toEqual([CEDAR.id]);

  await act(async () => go('/cedar/screens', 'pushState'));
  await settle();
  expect(screen.getByTestId('page')).toHaveTextContent('cedar:cedar');
  expect(switchCalls()).toEqual([CEDAR.id]);
  expect(replace).not.toHaveBeenCalled();
});

it('drops an answer that comes after the person went Back', async () => {
  const answer = deferred();
  answerSwitch = () => answer.promise;
  await open('/cedar/screens', DISTRICT);
  await act(async () => go('/river-district/dashboard', 'pushState'));
  await settle();
  answer.resolve(switched(CEDAR.id));
  await settle();
  expect(useUIStore.getState().token).toBe('token-start');
  expect(address()).toBe('/river-district/dashboard');
  expect(screen.getByTestId('page')).toHaveTextContent('river-district:river-district');
  expect(replace).not.toHaveBeenCalled();
});

it('drops an answer that comes after a sign-out, and shows the shell that sends them to sign-in', async () => {
  const answer = deferred();
  answerSwitch = () => answer.promise;
  await open('/cedar/screens', DISTRICT);
  act(() => useUIStore.setState({ token: null, user: null }));
  answer.resolve(switched(CEDAR.id));
  await settle();
  expect(useUIStore.getState().token).toBeNull();
  expect(screen.getByTestId('shell')).toBeInTheDocument();
});

it('switches once a remembered session is back in a new tab', async () => {
  // Both reads were refused while nobody was signed in; they are read again.
  const signedIn = (value: () => unknown) => async () => {
    if (!sessionOrg()) throw Object.assign(new Error('Unauthorized'), { status: 401 });
    return value();
  };
  tenantRead = signedIn(sessionOrg);
  accessible = signedIn(() => ({ current: sessionOrg().id, tenants: ALL }));
  await open('/cedar/screens', null);
  expect(switchCalls()).toEqual([]);
  act(() => useUIStore.getState().login('token-restored', userOf(DISTRICT), true));
  await settle();
  expect(switchCalls()).toEqual([CEDAR.id]);
  expect(screen.getByTestId('page')).toHaveTextContent('cedar:cedar');
});

it('never leaves the backdrop up for good when nothing answers', async () => {
  const realSetTimeout = global.setTimeout;
  let ring: () => void = () => {};
  const spy = jest.spyOn(global, 'setTimeout').mockImplementation(((fn: () => void, ms?: number) => {
    if (ms === FOLLOW_ADDRESS_MAX_WAIT_MS) { ring = fn; return 0; }
    return realSetTimeout(fn, ms);
  }) as typeof setTimeout);
  try {
    const answer = deferred();
    answerSwitch = () => answer.promise;
    await open('/cedar/screens', DISTRICT);
    expect(screen.queryByTestId('page')).toBeNull();
    act(() => ring());
    await settle();
    expect(address()).toBe('/river-district/screens');
    expect(toastError).toHaveBeenCalledTimes(1);
    answer.resolve(switched(CEDAR.id)); // too late
    await settle();
    expect(useUIStore.getState().token).toBe('token-start');
    expect(screen.getByTestId('page')).toHaveTextContent('river-district:river-district');
  } finally { spy.mockRestore(); }
});

it('says which organization it is opening once the wait is noticeable, and not before', async () => {
  const realSetTimeout = global.setTimeout;
  let ring: () => void = () => {};
  const spy = jest.spyOn(global, 'setTimeout').mockImplementation(((fn: () => void, ms?: number) => {
    if (ms === FOLLOW_ADDRESS_SAY_SO_MS) { ring = fn; return 0; }
    return realSetTimeout(fn, ms);
  }) as typeof setTimeout);
  try {
    const answer = deferred();
    answerSwitch = () => answer.promise;
    await open('/cedar/screens', DISTRICT);
    // A switch that lands quickly never shows the line: the page just appears.
    expect(screen.queryByTestId('opening-organization')).toBeNull();
    act(() => ring());
    expect(screen.getByTestId('opening-organization')).toHaveTextContent(`Opening ${CEDAR.name}…`);
    expect(screen.queryByTestId('page')).toBeNull();
    answer.resolve(switched(CEDAR.id));
    await settle();
    expect(screen.queryByTestId('opening-organization')).toBeNull();
    expect(screen.getByTestId('page')).toHaveTextContent('cedar:cedar');
  } finally { spy.mockRestore(); }
});
