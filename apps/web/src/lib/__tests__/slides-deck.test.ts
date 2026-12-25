/**
 * Which address plays as a Google Slides deck, what the two checks mean, and
 * how often they are asked. The zone itself:
 * src/components/widgets/__tests__/google-slides-deck.test.tsx; in a browser:
 * tests/e2e/google-slides-deck.spec.ts.
 */
import { getApp } from '@/components/apps/app-registry';
import { DEVICE_TOKEN_STORAGE_KEY } from '@/app/player/trustGuards';
import { _resetRenderCapabilityForTests, renderCapabilityParam } from '../render-capability';
import { DECK_HOLD_MS, _forgetDecksForTests, askAboutDeck, deckAnswer, lastDeckAnswer, slidesDeckUrl, type SiteCheck } from '../slides-deck';

const built = (app: string, values: Record<string, string>) => getApp(app)!.build(values).defaultConfig.url;

describe('slidesDeckUrl: the addresses that play', () => {
  it.each([
    ['a sharing link', { url: 'https://docs.google.com/presentation/d/1AbC-d_E/edit?usp=sharing#slide=id.p' }, '/d/1AbC-d_E/embed?start=true&loop=true&delayms=5000&rm=minimal'],
    ['a link from Publish to web', { url: 'https://docs.google.com/presentation/d/e/2PACX-1vT_x/pub?start=false&loop=false&delayms=3000', delaySeconds: '8' }, '/d/e/2PACX-1vT_x/embed?start=true&loop=true&delayms=8000&rm=minimal'],
    ['a deck that does not loop', { url: 'https://docs.google.com/presentation/d/1AbC/edit', loop: 'false' }, '/d/1AbC/embed?start=true&loop=false&delayms=5000&rm=minimal'],
  ])('%s, as the app saves it', (_name, values, want) => {
    expect(slidesDeckUrl(built('google-slides', values as Record<string, string>))).toBe(`https://docs.google.com/presentation${want}`);
  });

  it.each([
    ['Google Sheets', built('google-sheets', { url: 'https://docs.google.com/spreadsheets/d/1AbC/edit' })],
    ['a Google Docs link', built('web-url', { url: 'https://docs.google.com/document/d/e/2PACX-1/pub?embedded=true' })],
    ['Google Calendar', built('calendar', { url: 'https://calendar.google.com/calendar/embed?src=a%40group.calendar.google.com' })],
    ['Google Maps', built('google-maps', { query: '1 Main St' })],
    ['PowerPoint', built('powerpoint-onedrive', { url: 'https://onedrive.live.com/embed?resid=A&authkey=B' })],
    ['Canva', built('canva', { url: 'https://www.canva.com/design/DAF123abc/view' })],
    ['a deck\'s editor', 'https://docs.google.com/presentation/d/1AbC/edit'],
    ['another site with the same path', 'https://docs.google.com.example.com/presentation/d/1AbC/embed'],
    ['another port', 'https://docs.google.com:8443/presentation/d/1AbC/embed'],
    ['a sign-in in the address', 'https://docs.google.com@example.com/presentation/d/1AbC/embed'],
    ['no https', 'http://docs.google.com/presentation/d/1AbC/embed'],
    ['nothing', undefined],
  ])('not %s', (_name, url) => {
    expect(slidesDeckUrl(url)).toBeNull();
  });
});

const site = (over: Partial<SiteCheck> = {}): SiteCheck => ({ status: 200, finalUrl: 'https://docs.google.com/presentation/d/1/embed', embed: 'ok', reason: null, ...over });

describe('deckAnswer', () => {
  it.each<[string, SiteCheck | null, boolean, string]>([
    ['anyone may see it', site(), true, 'play'],
    ['not published (401)', site({ status: 401, embed: 'unreachable', reason: 'http-status' }), true, 'private'],
    ['no such deck (404)', site({ status: 404, embed: 'unreachable', reason: 'http-status' }), true, 'private'],
    ['Google asks for an account', site({ finalUrl: null, embed: 'blocked', reason: 'sign-in' }), true, 'private'],
    ['Google asks for an account, at its own address', site({ finalUrl: 'https://accounts.google.com/ServiceLogin?x=1', embed: 'blocked', reason: 'x-frame-options' }), true, 'private'],
    ['not shared, on a network without Google', site({ status: 401 }), false, 'private'],
    ['Google refuses frames', site({ embed: 'blocked', reason: 'frame-ancestors' }), true, 'refused'],
    ['a network without Google', site(), false, 'unreached'],
    ['no network at all', null, false, 'unreached'],
    ['our server is away', null, true, 'play'],
    ['Google turned our server away', site({ status: 429, embed: 'unreachable', reason: 'http-status' }), true, 'play'],
    ['Google did not answer our server', site({ status: null, finalUrl: null, embed: 'unreachable', reason: 'network' }), true, 'play'],
  ])('%s', (_name, s, reached, want) => {
    expect(deckAnswer(s, reached)).toBe(want);
  });
});

describe('askAboutDeck', () => {
  const DECK = 'https://docs.google.com/presentation/d/1AbC/embed?start=true&loop=true&delayms=5000&rm=minimal';
  const HOUR = 3_600_000;
  const MIN = 60_000;
  let server: () => Promise<unknown>;
  let google: () => Promise<unknown>;
  let sent: Array<{ url: string; init: RequestInit }>;
  const checks = () => sent.filter((s) => s.url.endsWith('/api/v1/proxy/site-check')).length;
  const says = (s: SiteCheck) => async () => ({ ok: true, json: async () => s });
  const realFetch = global.fetch;

  beforeEach(() => {
    jest.useFakeTimers();
    _forgetDecksForTests();
    localStorage.setItem(DEVICE_TOKEN_STORAGE_KEY, 'screen-token');
    server = says(site());
    google = async () => ({ type: 'opaque' });
    sent = [];
    global.fetch = ((url: string, init: RequestInit) => {
      sent.push({ url, init });
      return url.startsWith('https://docs.google.com/') ? google() : server();
    }) as unknown as typeof fetch;
  });
  afterEach(() => { jest.useRealTimers(); global.fetch = realFetch; localStorage.clear(); });

  it('asks our server with the screen\'s own token, and Google with nothing of ours', async () => {
    expect(await askAboutDeck(DECK)).toBe('play');
    const [ours, theirs] = sent;
    expect(ours.url).toMatch(/\/api\/v1\/proxy\/site-check$/);
    expect(ours.init).toMatchObject({ method: 'POST', headers: { Authorization: 'Bearer screen-token' }, body: JSON.stringify({ url: DECK }) });
    expect(theirs).toMatchObject({ url: DECK, init: { method: 'HEAD', mode: 'no-cors', credentials: 'omit', referrerPolicy: 'no-referrer' } });
    expect(theirs.init.headers).toBeUndefined();
  });

  it('two zones that ask together send one question; the answer holds for 5.5 hours', async () => {
    await Promise.all([askAboutDeck(DECK), askAboutDeck(DECK)]);
    expect(checks()).toBe(1);
    jest.advanceTimersByTime(DECK_HOLD_MS - MIN);
    await askAboutDeck(DECK);
    expect(sent).toHaveLength(2); // the one question: our server, and Google
    jest.advanceTimersByTime(MIN);
    await askAboutDeck(DECK);
    expect(checks()).toBe(2);
  });

  it('a bad answer is asked again later and later, and at once when told to', async () => {
    server = says(site({ status: 401 }));
    const asksAfter = async (ms: number) => { jest.advanceTimersByTime(ms); const n = checks(); expect(await askAboutDeck(DECK)).toBe('private'); return checks() > n; };
    expect(await asksAfter(0)).toBe(true);
    expect(await asksAfter(9 * MIN)).toBe(false);
    expect(await asksAfter(1 * MIN)).toBe(true); // 10 minutes
    expect(await asksAfter(19 * MIN)).toBe(false);
    expect(await asksAfter(1 * MIN)).toBe(true); // then 20
    for (const m of [40, 60, 60]) expect(await asksAfter(m * MIN)).toBe(true); // 40, and then every hour
    expect(await asksAfter(59 * MIN)).toBe(false);

    // The network came back, but not all of it: the next question is 10 minutes away, not an hour.
    expect(await askAboutDeck(DECK, true)).toBe('private');
    expect(await asksAfter(9 * MIN)).toBe(false);
    expect(await asksAfter(1 * MIN)).toBe(true);

    server = says(site());
    expect(await askAboutDeck(DECK, true)).toBe('play');
    expect(lastDeckAnswer(DECK)).toBe('play');
  });

  it('without our server\'s word it asks later and later too, and a good answer starts over', async () => {
    server = async () => ({ ok: false, status: 429, json: async () => ({}) });
    const asksAfter = async (ms: number) => { jest.advanceTimersByTime(ms); const n = checks(); expect(await askAboutDeck(DECK)).toBe('play'); return checks() > n; };
    expect(await asksAfter(0)).toBe(true);
    expect(await asksAfter(9 * MIN)).toBe(false);
    expect(await asksAfter(1 * MIN)).toBe(true);
    expect(await asksAfter(10 * MIN)).toBe(false);
    server = says(site());
    expect(await asksAfter(10 * MIN)).toBe(true);
    expect(await asksAfter(5 * HOUR)).toBe(false);
    server = async () => { throw new TypeError('Failed to fetch'); };
    google = server;
    jest.advanceTimersByTime(HOUR);
    expect(await askAboutDeck(DECK)).toBe('unreached');
    expect(lastDeckAnswer(DECK)).toBe('unreached');
    google = async () => ({ type: 'opaque' });
    jest.advanceTimersByTime(10 * MIN);
    expect(await askAboutDeck(DECK)).toBe('play');
  });

  it('a server that starts to answer and stops is given 10 seconds', async () => {
    const signals: AbortSignal[] = [];
    server = async () => {
      const { signal } = sent[sent.length - 1].init;
      signals.push(signal!);
      return { ok: true, json: () => new Promise((_, no) => signal!.addEventListener('abort', () => no(new Error('aborted')))) };
    };
    let answer: string | undefined;
    void askAboutDeck(DECK).then((a) => { answer = a; });
    await jest.advanceTimersByTimeAsync(9_900);
    expect(answer).toBeUndefined();
    await jest.advanceTimersByTimeAsync(200);
    expect(answer).toBe('play');
    expect(signals[0].aborted).toBe(true);
  });

  it('a page with no credential asks Google only', async () => {
    localStorage.clear();
    expect(await askAboutDeck(DECK)).toBe('play');
    expect(sent.map((s) => s.url)).toEqual([DECK]);
  });
});

describe('renderCapabilityParam, which shares the request', () => {
  const realFetch = global.fetch;
  afterEach(() => { global.fetch = realFetch; localStorage.clear(); _resetRenderCapabilityForTests(); });

  it('sends what it sent before', async () => {
    localStorage.setItem(DEVICE_TOKEN_STORAGE_KEY, 'screen-token');
    const fetched = jest.fn(async () => ({ ok: true, json: async () => ({ capability: 'a b', expiresAt: Date.now() + 6 * 3_600_000 }) }));
    global.fetch = fetched as unknown as typeof fetch;
    expect(await renderCapabilityParam('https://example.com/', 'https://api.example/api/v1/')).toBe('&cap=a%20b');
    expect(await renderCapabilityParam('https://example.com/', 'https://api.example')).toBe('&cap=a%20b');
    expect(fetched.mock.calls).toEqual([['https://api.example/api/v1/proxy/render-capability', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer screen-token' },
      body: '{"url":"https://example.com/"}',
    }]]);
  });
});
