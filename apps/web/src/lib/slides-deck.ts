/**
 * A Google Slides deck on a screen: the page that is played, and whether it can be.
 *
 * Google's page changes the slides itself, so it has to run, as Google's page:
 * our proxy takes its scripts out (apps/api/src/proxy/proxy-html.ts), and in a
 * frame without an origin of its own Google refuses it the pictures and it
 * stops at the first slide (measured 2026-12-25).
 *
 * A frame from another site tells the page around it nothing, not even that it
 * failed. So two questions come first. Our server opens the deck's page: is it
 * shared, and may it be framed? And this device asks whether it reaches Google.
 */
import { proxyRequest } from '@/lib/render-capability';

/** The page to play for an address the Google Slides app saves (`toGoogleSlidesEmbedUrl`), or null for any other address. */
export function slidesDeckUrl(raw: unknown): string | null {
  let url: URL;
  try { url = new URL(String(raw).trim()); } catch { return null; }
  if (url.origin !== 'https://docs.google.com' || url.username || url.password) return null;
  if (!/^\/presentation\/d\/(?:e\/)?[\w-]+\/embed$/.test(url.pathname)) return null;
  url.hash = '';
  url.searchParams.set('rm', 'minimal'); // without Google's bar of controls
  return url.href;
}

/**
 * play      — it plays
 * private   — it is not shared or published, or there is no such deck
 * refused   — Google does not let other sites frame it
 * unreached — this device does not reach Google
 */
export type DeckAnswer = 'play' | 'private' | 'refused' | 'unreached';

/** What this reads of `POST /proxy/site-check` (apps/api/src/proxy/site-check.ts). */
export interface SiteCheck {
  status: number | null;
  finalUrl: string | null;
  embed: 'ok' | 'blocked' | 'unreachable';
  reason: string | null;
}

/** `site` is null when our server gave no answer; the deck then plays if Google is reached. */
export function deckAnswer(site: SiteCheck | null, reached: boolean): DeckAnswer {
  if (site && (
    site.reason === 'sign-in' || site.status === 401 || site.status === 404 || site.status === 410
    || /^https:\/\/accounts\.google\.com\//.test(site.finalUrl ?? '')
  )) return 'private';
  if (!reached) return 'unreached';
  return site?.embed === 'blocked' ? 'refused' : 'play';
}

/** One request with an end: its answer and body together get 10 seconds. Null when it failed. */
async function request<T>(url: string, init: RequestInit, read: (res: Response) => T | Promise<T>): Promise<T | null> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 10_000);
  try {
    return await read(await fetch(url, { ...init, signal: stop.signal }));
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Does this device reach the page? Any answer counts; a page may not read another site's. */
export async function canReach(url: string): Promise<boolean> {
  const init: RequestInit = { method: 'HEAD', mode: 'no-cors', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' };
  return (await request(url, init, () => true)) === true;
}

/** How long a good answer holds: as long as the lease that reloaded this zone's page before (render-capability.ts). */
export const DECK_HOLD_MS = 5.5 * 3_600_000;
const FIRST_RETRY_MS = 10 * 60_000;
const LAST_RETRY_MS = 60 * 60_000;
const MAX_DECKS = 64;

/** `misses`: how many answers in a row were not a good one from our server. */
interface Asked { answer: DeckAnswer; at: number; misses: number }
const asked = new Map<string, Asked>();
const asking = new Map<string, Promise<DeckAnswer>>();

/** The last answer about this deck, however old. */
export function lastDeckAnswer(url: string): DeckAnswer | null {
  return asked.get(url)?.answer ?? null;
}

async function ask(url: string, misses: number): Promise<DeckAnswer> {
  const check = proxyRequest('/proxy/site-check', { url });
  const [site, reached] = await Promise.all([
    check && request<SiteCheck | null>(check[0], check[1], (res) => (res.ok ? res.json() : null)),
    canReach(url),
  ]);
  const answer = deckAnswer(site, reached);
  if (!asked.has(url) && asked.size >= MAX_DECKS) asked.delete(asked.keys().next().value as string);
  asked.set(url, { answer, at: performance.now(), misses: site && answer === 'play' ? 0 : misses + 1 });
  return answer;
}

/**
 * What the deck can do. An answer holds, so a playlist that comes back to the
 * deck every minute asks once: a good answer for 5.5 hours, any other for 10
 * minutes, then 20, 40, and an hour each time. `now` asks at once, and starts
 * that count over: a network that comes and goes must not end in a long wait.
 */
export function askAboutDeck(url: string, now = false): Promise<DeckAnswer> {
  const known = asked.get(url);
  if (known && !now) {
    const holdMs = known.misses ? Math.min(LAST_RETRY_MS, FIRST_RETRY_MS * 2 ** (known.misses - 1)) : DECK_HOLD_MS;
    if (performance.now() - known.at < holdMs) return Promise.resolve(known.answer);
  }
  let pending = asking.get(url);
  if (!pending) {
    pending = ask(url, now ? 0 : known?.misses ?? 0).finally(() => asking.delete(url));
    asking.set(url, pending);
  }
  return pending;
}

/** Test-only. */
export function _forgetDecksForTests(): void {
  asked.clear();
  asking.clear();
}
