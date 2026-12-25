/**
 * A GOOGLE SLIDES ZONE PLAYS ITS DECK.
 *
 * The app promises an "Auto-advancing slideshow". Until 2026-12-25 a screen
 * showed the deck through our proxy in static mode, which takes every script
 * out of the page: the first slide, for ever.
 *
 *   1. A zone saved before this change plays, as a full-screen template and as
 *      a slide of a mixed playlist, with nothing to edit.
 *   2. When it cannot play: a deck that is not shared says so; a deck Google
 *      does not let others frame, and a network without Google, keep the still
 *      page of before.
 *   3. Sheets, Calendar, Maps, PowerPoint and a Docs link are drawn exactly as
 *      before, and never ask Google from the screen.
 *   4. An alert covers a playing deck, read from the picture itself.
 *
 * No test calls Google: helpers/google-deck.ts. The preview in the editor is in
 * builder-apps-functional.spec.ts; the rules in detail in
 * src/lib/__tests__/slides-deck.test.ts and
 * src/components/widgets/__tests__/google-slides-deck.test.tsx.
 */
import { test, expect, type Page } from '@playwright/test';
import { getApp } from '../../src/components/apps/app-registry';
import { deckPixels, expectDeckPlays, mockGoogle, slideAt, type Google } from './helpers/google-deck';
import { bootMockPlayer, ok, playerManifest, type BootOptions } from './helpers/mock-player';

// Ids of the real shape: a screen keeps its content over a restart only under those.
const SCREEN_ID = '00000000-0000-4000-8000-0000000000c2';
const TENANT_ID = '00000000-0000-4000-8000-0000000000d2';
const DEVICE = Buffer.from(JSON.stringify({ kind: 'device', sub: SCREEN_ID, tenantId: TENANT_ID, exp: 4_102_444_800 })).toString('base64url');
const IDENTITY = { screenId: SCREEN_ID, fingerprint: 'test-fp-google-deck', deviceToken: `test.${DEVICE}.not-a-real-signature` };

/** A Slides zone as it is stored: the app has written this address since its first release. */
const saved = (over = '') => ({ url: `https://docs.google.com/presentation/d/1StandInDeckForTests/embed?start=true&loop=true&delayms=1000${over}`, staticMode: true });

type Kind = 'template' | 'slide';
const KINDS: Kind[] = ['template', 'slide'];
const ON_SCREEN: Record<Kind, string> = { template: '[data-edu-player-root="template"]', slide: '[data-slide-kind="template"]' };

const template = (defaultConfig: unknown) => ({
  id: 'e2e-google-deck', name: 'Google deck', isTouchEnabled: false, screenWidth: 1920, screenHeight: 1080,
  bgColor: '#202020', bgGradient: null, bgImage: null, scenes: [],
  zones: [{ id: 'zone-deck', name: 'Deck', widgetType: 'WEBPAGE', x: 0, y: 0, width: 100, height: 100, zIndex: 1, sortOrder: 0, sceneId: null, touchAction: null, defaultConfig }],
});
const SCHEDULE = { daysOfWeek: null, timeStart: null, timeEnd: null, mutedOverride: null };
const slide = (config: unknown, over: Record<string, unknown> = {}) => ({
  item_id: 'item-deck', asset_id: null, kind: 'template', template_id: 'e2e-google-deck', template_rev: 'r1', url: '',
  duration_ms: 3_600_000, sequence: 0, mime_type: 'application/x-venueos-template', transition_type: 'NONE', template: template(config), ...over,
});
const manifest = (playlist: Record<string, unknown>, over: Record<string, unknown> = {}) => ({
  ...playerManifest(SCREEN_ID, 'images'), tenantId: TENANT_ID,
  playlists: [{ id: 'pl-deck', name: 'Google deck', contentRev: 'r1', schedule: SCHEDULE, items: [], ...playlist }], ...over,
});
const showing = (kind: Kind, config: unknown) => manifest(kind === 'template' ? { template: template(config) } : { items: [slide(config)] });

async function bootScreen(page: Page, first: unknown, now: Google = 'shared', extraRoutes?: BootOptions['extraRoutes']) {
  const boot = { kind: 'images', tag: 'deck', identity: IDENTITY, manifest: first } as BootOptions;
  let google!: Awaited<ReturnType<typeof mockGoogle>>;
  boot.extraRoutes = async (p) => {
    // While an alert is up the player asks with `?_eb=…`, which the helper's own route does not match.
    await p.route(/\/screens\/[^/]+\/manifest\?/, (route) => ok(route, boot.manifest));
    google = await mockGoogle(p, now);
    await extraRoutes?.(p);
  };
  await bootMockPlayer(page, boot);
  let n = 0;
  return {
    google,
    async push(type: string, payload: unknown = {}, next?: unknown) {
      if (next) boot.manifest = next as BootOptions['manifest'];
      await page.evaluate((m) => (window as unknown as { __eduTestRealtime: { deliver(m: unknown): void } }).__eduTestRealtime.deliver({ ...m, timestamp: Date.now() }),
        { type, eventId: `evt-deck-${++n}`, signature: 'fake-sig', payload });
    },
  };
}

const CENTRE = [640, 330] as const;
const expectPlays = (page: Page, where: string) => expectDeckPlays(page, CENTRE, where);
/** The slides seen for `ms`, in order ("0" is anything that is not the deck). */
async function seen(page: Page, ms: number): Promise<string> {
  const out: number[] = [];
  for (const end = Date.now() + ms; Date.now() < end;) {
    const n = await slideAt(page, ...CENTRE);
    if (n !== out[out.length - 1]) out.push(n);
  }
  return out.join(' ');
}
const stillPage = (page: Page) => page.locator('iframe[src*="/api/v1/proxy/web?"]');
const notShared = (page: Page) => page.getByText('This Google Slides deck can\'t be shown');

test.use({ viewport: { width: 1280, height: 720 } });
test.setTimeout(120_000);

// ── 1. it plays ──────────────────────────────────────────────────────────

test.describe('a Google Slides zone saved before', () => {
  for (const kind of KINDS) {
    test(`plays its deck, as a ${kind}`, async ({ page }) => {
      const { google } = await bootScreen(page, showing(kind, saved()));
      await expectPlays(page, 'the screen');
      // Google's bar with the controls is not on a screen.
      expect(await slideAt(page, 640, 700), 'the deck reaches the bottom edge').toBeGreaterThan(0);
      expect(google.checks, 'one question to our server').toBe(1);
      expect(await page.evaluate(() => document.activeElement?.tagName), 'the remote stays with the player').toBe('BODY');
    });
  }

  test('in a mixed playlist it starts on its first slide each time its turn comes', async ({ page }) => {
    const { google } = await bootScreen(page, manifest({
      items: [
        { item_id: 'item-0', asset_id: 'asset-0', url: 'http://api.invalid/assets/slide-0.png', duration_ms: 3_500, sequence: 0, mime_type: 'image/png', transition_type: 'NONE', muted: true },
        slide({ ...saved(), url: saved().url.replace('loop=true', 'loop=false') }, { sequence: 1, duration_ms: 5_000 }),
      ],
    }));
    await expect.poll(() => slideAt(page, ...CENTRE), { timeout: 30_000, intervals: [100] }).toBeGreaterThan(0);
    const slides = await seen(page, 18_000);
    expect(slides, 'two whole turns').toMatch(/1 2 3 0 1 2 3/);
    expect(slides, 'never from the middle').not.toMatch(/0 [23]/);
    expect(google.checks, 'one question to our server for every turn').toBe(1);
  });
});

// ── 2. it cannot play ────────────────────────────────────────────────────

test.describe('a Google Slides deck that cannot play', () => {
  test('one that is not shared says so', async ({ page }) => {
    await bootScreen(page, showing('template', saved()), 'private');
    await expect(notShared(page)).toBeVisible({ timeout: 30_000 });
    await expect(page.locator(`${ON_SCREEN.template} iframe`), 'and no page of Google\'s about it').toHaveCount(0);
  });

  test('one Google does not let others frame is the still page of before', async ({ page }) => {
    await bootScreen(page, showing('template', saved()), 'no-frames');
    await expect(stillPage(page)).toHaveCount(1, { timeout: 30_000 });
    await expect.poll(() => slideAt(page, ...CENTRE), { message: 'the first slide is on the glass', timeout: 10_000 }).toBe(1);
  });

  test('a network that does not reach Google has the still page of before', async ({ page }) => {
    // Our server reaches it, and says the deck may be shown.
    await bootScreen(page, showing('template', saved()), 'shared', async (p) => {
      await p.route('https://docs.google.com/**', (route) => route.abort('connectionrefused'));
    });
    await expect(stillPage(page)).toHaveCount(1, { timeout: 30_000 });
    await expect.poll(() => slideAt(page, ...CENTRE), { message: 'the first slide is on the glass', timeout: 10_000 }).toBe(1);
  });

  test('a restart without a network shows what it showed before; the deck plays when the network is back', async ({ page }) => {
    const { google } = await bootScreen(page, showing('template', saved()));
    await expectPlays(page, 'the screen');

    const cut = (route: { abort(code: string): Promise<void> }) => route.abort('internetdisconnected');
    google.now = 'blocked';
    await page.route('**/api/v1/**', cut);
    await page.reload();
    await expect(stillPage(page), 'the frame of before').toHaveCount(1, { timeout: 30_000 });
    expect(await deckPixels(page)).toBe(0);

    google.now = 'shared';
    await page.unroute('**/api/v1/**', cut);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expectPlays(page, 'after the network came back');
  });
});

// ── 3. the other apps ────────────────────────────────────────────────────

const proxied = (url: string, more = '') => `http://api.invalid/api/v1/proxy/web?url=${encodeURIComponent(url)}&v=3${more}`;
const OTHERS: Array<{ app: string; name: string; values: Record<string, string>; src: string }> = [
  {
    app: 'google-sheets', name: 'Google Sheets', values: { url: 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIj/edit#gid=0' },
    src: proxied('https://docs.google.com/spreadsheets/d/1AbCdEfGhIj/pubhtml?widget=true&headers=false'),
  },
  {
    app: 'web-url', name: 'a Google Docs link', values: { url: 'https://docs.google.com/document/d/e/2PACX-AbCd/pub?embedded=true' },
    src: proxied('https://docs.google.com/document/d/e/2PACX-AbCd/pub?embedded=true', '&interactive=true'),
  },
  {
    app: 'calendar', name: 'Google Calendar', values: { url: 'https://calendar.google.com/calendar/embed?src=abc%40group.calendar.google.com' },
    src: proxied('https://calendar.google.com/calendar/embed?src=abc%40group.calendar.google.com'),
  },
  {
    app: 'google-maps', name: 'Google Maps', values: { query: '1 Main St, Springfield, IL' },
    src: proxied('https://maps.google.com/maps?q=1%20Main%20St%2C%20Springfield%2C%20IL&z=14&output=embed'),
  },
  {
    app: 'powerpoint-onedrive', name: 'PowerPoint', values: { url: 'https://onedrive.live.com/embed?resid=ABC123&authkey=XYZ' },
    src: proxied('https://onedrive.live.com/embed?resid=ABC123&authkey=XYZ'),
  },
];

test.describe('drawn exactly as before', () => {
  for (const o of OTHERS) {
    test(o.name, async ({ page }) => {
      const outside: string[] = [];
      page.on('request', (r) => { if (/^https:\/\/([\w-]+\.)*(google|live)\.com\//.test(r.url())) outside.push(r.url()); });
      const { google } = await bootScreen(page, showing('template', getApp(o.app)!.build(o.values).defaultConfig));
      const frame = page.locator(`${ON_SCREEN.template} iframe`);
      await expect(frame).toHaveCount(1, { timeout: 30_000 });
      await expect(frame).toHaveAttribute('src', o.src);
      await expect(frame).toHaveAttribute('sandbox', 'allow-scripts allow-popups-to-escape-sandbox');
      await page.waitForTimeout(2_000);
      expect(outside, 'the screen asks only our server').toEqual([]);
      expect(google.checks).toBe(0);
    });
  }
});

// ── 4. an alert ──────────────────────────────────────────────────────────

test.describe('an alert and a playing deck', () => {
  /** Nothing of the deck in the picture, for longer than a whole round of its slides. */
  async function expectCovered(page: Page, where: string, clip?: { x: number; y: number; width: number; height: number }) {
    for (let i = 0; i < 4; i++) {
      expect(await deckPixels(page, clip), where).toBe(0);
      await page.waitForTimeout(1_000);
    }
  }

  for (const kind of KINDS) {
    test(`as a ${kind}: a banner stays above it, a drill covers it, and it plays again after the all-clear`, async ({ page }) => {
      const messages = { tenantStatus: 'INACTIVE', active: [] as unknown[] };
      const normal = showing(kind, saved());
      const screen = await bootScreen(page, normal, 'shared', async (p) => {
        await p.route('**/api/v1/emergency/messages*', (route) =>
          ok(route, { tenantId: TENANT_ID, tenantStatus: messages.tenantStatus, tenantPlaylistId: null, active: messages.active }));
      });
      await expectPlays(page, 'before the alert');

      // A broadcast: its banner is above the deck, which keeps playing beside it.
      const expiresAt = Math.floor(Date.now() / 1000) + 600;
      const text = 'Early dismissal at 1 PM';
      messages.active = [{ id: 'bcast-deck', type: 'TEXT_BROADCAST', severity: 'INFO', textBlob: text, mediaUrls: [], audioUrl: null, scopeType: 'tenant', scopeId: TENANT_ID, expiresAt, createdAt: new Date().toISOString(), triggeredByUserId: 'u1' }];
      await screen.push('TEXT_BROADCAST', { messageId: 'bcast-deck', severity: 'INFO', text, expiresAt });
      const banner = page.locator('[data-edu-emergency-root="banner"]');
      await expect(banner).toBeVisible({ timeout: 10_000 });
      await expectPlays(page, 'beside the banner');
      await expectCovered(page, 'the banner', (await banner.boundingBox())!);

      // A drill takes the whole glass.
      messages.tenantStatus = 'ACTIVE';
      await screen.push('OVERRIDE', { overrideId: 'or-deck', severity: 'CRITICAL', textBlob: '', expiresAt: 0, isDrill: true }, manifest({ template: null }, {
        isEmergency: true, emergencyType: 'LOCKDOWN', emergencySeverity: 'CRITICAL', emergencyScopeNote: null, emergencyScope: 'tenant', isDrill: true,
      }));
      const drill = page.locator('[data-edu-emergency-root="fallback"][data-edu-emergency-drill="true"]');
      await expect(drill).toBeVisible({ timeout: 10_000 });
      await expectCovered(page, 'the drill');
      await expect(drill).toBeVisible();

      messages.tenantStatus = 'INACTIVE';
      messages.active = [];
      await screen.push('ALL_CLEAR', {}, normal);
      await expect(drill).toHaveCount(0, { timeout: 20_000 });
      await expectPlays(page, 'after the all-clear');
    });
  }
});
