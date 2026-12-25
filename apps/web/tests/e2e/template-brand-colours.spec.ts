/**
 * A TEMPLATE'S BRAND COLOURS ARE ONE THING EVERYWHERE.
 *
 * The editor stores "Brand primary" and "Brand accent" as
 * `var(--brand-primary)` and `var(--brand-accent)`. Until 2026-12-25 every
 * surface filled them in its own way: a thumbnail took the dashboard's theme,
 * the canvas the copy of the brand the template held, Preview and every screen
 * the defaults (#4f46e5 and #ec4899).
 *
 * The rule (packages/api-types/src/template-brand.ts): the template's own
 * brand, else the organisation's as it is now, else the defaults.
 *
 *   1. The canvas, Preview, the gallery thumbnail and the screen (full screen,
 *      and as a slide of a mixed playlist) draw the same background and text
 *      for every kind of brand, and the editor's colour swatches show them.
 *   2. On a screen the colours stay on the template: the page around it, where
 *      the alert layer and the splash live, keeps its own; alert content takes
 *      no brand; a restart without a network keeps them.
 *
 * It runs against the BUILT stylesheet, whose rules weigh more than the source
 * says (postcss.config.mjs): a unit test cannot see which rule wins.
 *
 * Every request is answered here; the manifest is built with the functions the
 * API builds it with. Unit coverage: src/lib/__tests__/template-brand.test.ts,
 * src/app/player/__tests__/{brandPalette.test.ts,template-brand-surfaces.test.tsx},
 * src/components/branding/__tests__/TemplateBrandStyle.test.tsx,
 * apps/api/src/screens/screens.brand-palette-manifest.spec.ts.
 */
import { test, expect, type Browser, type Locator, type Page, type Route } from '@playwright/test';
import { ownTemplateBrandPalette, templateBrandPalette } from '@cms/api-types';
import { E2E_ORIGIN } from './helpers/e2e-origin';
import { bootMockPlayer, ok, playerManifest, type BootOptions } from './helpers/mock-player';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { PNG } = require('pngjs') as { PNG: { sync: { read(data: Buffer): { width: number; height: number; data: Buffer } } } };

type Palette = { primary: string; accent: string };
const ORG: Palette = { primary: '#0b6e4f', accent: '#f2a900' };
const OWN: Palette = { primary: '#c2185b', accent: '#00897b' };
const OLD_ORG: Palette = { primary: '#5d4037', accent: '#90a4ae' };
const DEFAULTS: Palette = { primary: '#4f46e5', accent: '#ec4899' };

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

// ── the template: a brand-coloured background, a brand-coloured text ─────

const TEMPLATE_ID = 'e2e-brand-colours';
const SCHOOL_ID = 'e2e-school';
const WORDS = 'Accent words';
function template(brandKit: unknown, over: Record<string, unknown> = {}) {
  return {
    id: TEMPLATE_ID, name: 'Brand colours', tenantId: SCHOOL_ID, isSystem: false, isTouchEnabled: false, category: 'CUSTOM',
    screenWidth: 1920, screenHeight: 1080, updatedAt: '2026-12-25T00:00:00.000Z',
    bgColor: 'var(--brand-primary)', bgGradient: null, bgImage: null, brandKit,
    zones: [{
      id: 'zone-words', templateId: TEMPLATE_ID, name: 'Words', widgetType: 'TEXT',
      x: 20, y: 40, width: 60, height: 20, zIndex: 1, sortOrder: 0, sceneId: null, touchAction: null,
      defaultConfig: { sizeMode: 'absolute', content: WORDS, fontSize: 120, fontWeight: 800, color: 'var(--brand-accent)', alignment: 'center' },
    }],
    scenes: [] as unknown[],
    ...over,
  };
}
type Template = ReturnType<typeof template>;

// ── what is drawn ────────────────────────────────────────────────────────

async function pixelAt(page: Page, x: number, y: number): Promise<number[]> {
  // The dev server's own indicator (`next dev` only) is not the page under test.
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' }).catch(() => undefined);
  const s = PNG.sync.read(await page.screenshot({ clip: { x: Math.round(x) - 1, y: Math.round(y) - 1, width: 3, height: 3 } }));
  const i = (Math.floor(s.height / 2) * s.width + Math.floor(s.width / 2)) * 4;
  return [s.data[i], s.data[i + 1], s.data[i + 2]];
}

/** The surface draws the template's background and text in `want`. */
async function expectDrawnIn(page: Page, surface: Locator, want: Palette, where: string) {
  const words = surface.getByText(WORDS).first();
  await expect(words, `${where}: the template is drawn`).toBeVisible({ timeout: 60_000 });
  await expect.poll(() => words.evaluate((el) => getComputedStyle(el).color), { message: `${where}: the text`, timeout: 10_000 })
    .toBe(`rgb(${rgb(want.accent).join(', ')})`);
  // A point of the background clear of the text and of the editor's grid lines.
  const box = (await surface.boundingBox())!;
  await expect.poll(async () => {
    const got = await pixelAt(page, box.x + box.width * 0.113, box.y + box.height * 0.137);
    return got.every((v, i) => Math.abs(v - rgb(want.primary)[i]) <= 8) ? want.primary : `rgb(${got.join(', ')})`;
  }, { message: `${where}: the background`, timeout: 10_000 }).toBe(want.primary);
}

/** The editor's own controls name a stored colour by the colour the canvas draws. */
async function expectSwatchesIn(page: Page, want: Palette) {
  const drawn = (el: Locator) => el.evaluate((n) => getComputedStyle(n).backgroundColor);
  const css = (hex: string) => `rgb(${rgb(hex).join(', ')})`;
  await page.locator('[data-template-canvas]').getByText(WORDS).first().click();
  await expect.poll(() => drawn(page.getByRole('button', { name: 'Text color', exact: true }).locator('span').first()),
    { message: 'the text colour in Properties' }).toBe(css(want.accent));
  await expect.poll(() => drawn(page.locator('label[aria-label="Text color"] > span')),
    { message: 'the text colour in the toolbar' }).toBe(css(want.accent));
  await page.getByRole('tab', { name: /^background$/i }).click();
  await expect.poll(() => drawn(page.getByRole('button', { name: 'Open color picker' })),
    { message: 'the colour in Background' }).toBe(css(want.primary));
}

// ── the dashboard ────────────────────────────────────────────────────────

const USER = { id: 'u1', email: 'e2e@example.com', role: 'SCHOOL_ADMIN', tenantId: SCHOOL_ID, canTriggerPanic: false };
const CORS = {
  'Access-Control-Allow-Origin': E2E_ORIGIN,
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with',
};

async function mockDashboard(page: Page, tpl: Template, branding: unknown) {
  const json = (route: Route, body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: JSON.stringify(body) });
  await page.route((url) => !/^(localhost|127\.0\.0\.1|api\.invalid)$/.test(url.hostname), (route) => route.abort());
  await page.route(/(?:http:\/\/api\.invalid\/|\/api\/v1\/)/, (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const path = new URL(route.request().url()).pathname.replace('/api/v1', '');
    if (path === '/auth/me') return json(route, USER);
    if (path === '/auth/csrf') return json(route, { token: 'e2e-csrf' });
    if (path === '/tenants' || path === '/tenants/accessible') return json(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID, vertical: 'K12' }]);
    if (path === '/branding/me') return json(route, branding);
    if (path === `/templates/${TEMPLATE_ID}/scenes`) return json(route, []);
    if (path === `/templates/${TEMPLATE_ID}`) return json(route, tpl);
    // A list leaves the brand kit out, as the API's does.
    if (path === '/templates') return json(route, [{ ...tpl, brandKit: undefined }]);
    return json(route, []);
  });
  await page.addInitScript((user) => {
    const b64 = (o: unknown) => btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
    try {
      localStorage.setItem('edu_cms_eula_accepted_v1.0', '1');
      sessionStorage.setItem('edu_cms_token', `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: user.id, exp: 4102444800 })}.e2e`);
      sessionStorage.setItem('edu_cms_user', JSON.stringify(user));
    } catch { /* ignore */ }
  }, USER);
  await page.setViewportSize({ width: 1440, height: 900 });
}

// ── the screen ───────────────────────────────────────────────────────────

type Kind = 'template' | 'slide';
const KINDS: Kind[] = ['template', 'slide'];
const ON_SCREEN: Record<Kind, string> = { template: '[data-edu-player-root="template"]', slide: '[data-slide-kind="template"]' };

// Ids of the real shape: a screen keeps its content over a restart only under those.
const SCREEN_ID = '00000000-0000-4000-8000-0000000000c1';
const TENANT_ID = '00000000-0000-4000-8000-0000000000d1';
const DEVICE = Buffer.from(JSON.stringify({ kind: 'device', sub: SCREEN_ID, tenantId: TENANT_ID, exp: 4_102_444_800 })).toString('base64url');
const IDENTITY = { screenId: SCREEN_ID, fingerprint: 'test-fp-brand-colours', deviceToken: `test.${DEVICE}.not-a-real-signature` };

/** The manifest the API sends this screen: apps/api/src/screens/{manifest-brand,manifest-template}.ts. */
function screenManifest(kind: Kind, tpl: Template, orgPalette: unknown) {
  const { brandKit, ...row } = tpl;
  const own = ownTemplateBrandPalette(brandKit);
  const org = templateBrandPalette(orgPalette);
  const drawn = { ...row, ...(own ? { brandPalette: own } : {}) };
  const schedule = { daysOfWeek: null, timeStart: null, timeEnd: null, mutedOverride: null };
  return {
    ...playerManifest(SCREEN_ID, 'images'),
    tenantId: TENANT_ID,
    ...(org ? { brandPalette: org } : {}),
    playlists: [kind === 'template'
      ? { id: 'pl-brand', name: 'Brand colours', contentRev: 'r1', schedule, template: drawn, items: [] }
      : {
        id: 'pl-brand-mixed', name: 'Brand colours, mixed', contentRev: 'r1', schedule,
        items: [{
          item_id: 'item-brand', asset_id: null, kind: 'template', template_id: tpl.id, template_rev: 'r1', url: '',
          duration_ms: 3_600_000, sequence: 0, mime_type: 'application/x-venueos-template', transition_type: 'NONE', template: drawn,
        }],
      }],
  };
}

/** Starts a screen; `show` gives it its next manifest. */
async function bootScreen(page: Page, manifest: unknown, extraRoutes?: BootOptions['extraRoutes']) {
  const boot = { kind: 'images', tag: 'brand', identity: IDENTITY, manifest } as BootOptions;
  boot.extraRoutes = async (p) => {
    // While an alert is up the player asks with `?_eb=…`, which the helper's own route does not match.
    await p.route(/\/screens\/[^/]+\/manifest\?/, (route) => ok(route, boot.manifest));
    await extraRoutes?.(p);
  };
  await bootMockPlayer(page, boot);
  let n = 0;
  return {
    async show(next: unknown, type: 'SYNC' | 'OVERRIDE' | 'ALL_CLEAR' = 'SYNC') {
      boot.manifest = next as BootOptions['manifest'];
      await page.evaluate((m) => (window as unknown as { __eduTestRealtime: { deliver(m: unknown): void } }).__eduTestRealtime.deliver({ ...m, timestamp: Date.now() }),
        { type, eventId: `evt-brand-${++n}`, signature: 'fake-sig', payload: {} });
    },
  };
}

async function openScreen(browser: Browser, manifest: unknown) {
  const context = await browser.newContext({ baseURL: E2E_ORIGIN, viewport: { width: 1920, height: 1080 }, serviceWorkers: 'block' });
  const page = await context.newPage();
  await bootScreen(page, manifest);
  return { page, close: () => context.close() };
}

// ── 1. every surface, for every kind of brand ────────────────────────────

const CASES: Array<{ name: string; branding: Record<string, unknown> | null; brandKit: unknown; want: Palette; thumbnail?: Palette }> = [
  { name: 'the organisation has a brand', branding: { displayName: 'Riverside', palette: ORG }, brandKit: null, want: ORG },
  { name: 'the organisation has a brand and its dashboard is neutral', branding: { displayName: 'Riverside', palette: ORG, appearanceMode: 'neutral' }, brandKit: null, want: ORG },
  { name: 'nobody has a brand', branding: null, brandKit: null, want: DEFAULTS },
  {
    name: 'the template has a brand of its own', branding: { displayName: 'Riverside', palette: ORG }, brandKit: { palette: OWN, sourceUrl: 'https://example.com' }, want: OWN,
    // The gallery's list does not carry a template's own brand (5 to 20 KB a
    // row), so its thumbnail takes the organisation's. Named, not wanted.
    thumbnail: ORG,
  },
  { name: 'the template holds an old copy of the organisation\'s brand', branding: { displayName: 'Riverside', palette: ORG }, brandKit: { palette: OLD_ORG, inheritedFrom: 'tenant-branding' }, want: ORG },
];

test.describe('the editor, Preview, the thumbnail and the screen draw a template in the same brand colours', () => {
  test.setTimeout(300_000);
  for (const c of CASES) {
    test(c.name, async ({ page, browser }) => {
      const tpl = template(c.brandKit);
      await mockDashboard(page, tpl, c.branding);

      await page.goto(`/${SCHOOL_ID}/templates/builder/${TEMPLATE_ID}`, { waitUntil: 'domcontentloaded' });
      await page.getByRole('tab', { name: /^widgets$/i }).waitFor({ state: 'visible', timeout: 90_000 });
      await expectDrawnIn(page, page.locator('[data-template-canvas]').first(), c.want, 'the canvas');
      await expectSwatchesIn(page, c.want);

      await page.getByRole('button', { name: /fullscreen preview/i }).click();
      await expectDrawnIn(page, page.getByRole('dialog', { name: /^Preview:/ }).locator('.shadow-2xl').first(), c.want, 'Preview');

      await page.goto(`/${SCHOOL_ID}/templates`, { waitUntil: 'domcontentloaded' });
      await expectDrawnIn(page, page.locator('[data-tpl-frozen="1"]').first(), c.thumbnail ?? c.want, 'the thumbnail');

      for (const kind of KINDS) {
        const screen = await openScreen(browser, screenManifest(kind, tpl, c.branding?.palette));
        await expectDrawnIn(screen.page, screen.page.locator(ON_SCREEN[kind]).first(), c.want, `the screen, as a ${kind}`);
        await screen.close();
      }
    });
  }
});

// ── 2. on a screen, only the template ────────────────────────────────────

/** `--brand-primary` where the alert layer and the splash read it: the page, and the element that holds the overlays. */
const pageColours = (page: Page) => page.evaluate(() => Array.from(new Set(
  [document.documentElement, document.body, ...Array.from(document.querySelectorAll('[data-edu-player-root]'))]
    .map((el) => getComputedStyle(el).getPropertyValue('--brand-primary').trim()),
)));

for (const kind of KINDS) {
  test.describe(`on a screen, as a ${kind}`, () => {
    test.setTimeout(180_000);

    test('the page around the template keeps its own colours', async ({ page }) => {
      await bootScreen(page, screenManifest(kind, template(null), ORG));
      await expectDrawnIn(page, page.locator(ON_SCREEN[kind]).first(), ORG, 'the screen');
      expect(await pageColours(page)).toEqual([DEFAULTS.primary]);
    });

    test('a design that does not fill the display has its own colour around it', async ({ page }) => {
      await page.setViewportSize({ width: 1080, height: 1080 });
      await bootScreen(page, screenManifest(kind, template(null), ORG));
      await expectDrawnIn(page, page.locator(ON_SCREEN[kind]).first(), ORG, 'the screen'); // this point is above the 16:9 design
      expect(await pixelAt(page, 540, 1040), 'below the design').toEqual(await pixelAt(page, 540, 40));
    });

    test('a new organisation colour reaches the template on the glass without redrawing it; taking the brand away gives the defaults', async ({ page }) => {
      const screen = await bootScreen(page, screenManifest(kind, template(null), ORG));
      const glass = page.locator(ON_SCREEN[kind]).first();
      await expectDrawnIn(page, glass, ORG, 'the screen');
      await glass.getByText(WORDS).first().evaluate((el) => el.setAttribute('data-same-element', '1'));
      await screen.show(screenManifest(kind, template(null), OWN));
      await expectDrawnIn(page, glass, OWN, 'after the change');
      await screen.show(screenManifest(kind, template(null), null));
      await expectDrawnIn(page, glass, DEFAULTS, 'after the brand was taken away');
      await expect(glass.locator('[data-same-element]')).toHaveCount(1);
    });

    test('alert content is drawn as before, without the brand, and the template returns in its colours', async ({ page }) => {
      const normal = screenManifest(kind, template(null), ORG);
      const screen = await bootScreen(page, normal);
      await expectDrawnIn(page, page.locator(ON_SCREEN[kind]).first(), ORG, 'before the alert');

      const board = template(null, { id: 'e2e-alert-board', name: 'Alert board' });
      const { brandPalette: _none, ...withoutBrand } = screenManifest('template', board, ORG) as Record<string, unknown>;
      await screen.show({
        ...withoutBrand, isEmergency: true, emergencyType: 'LOCKDOWN', emergencySeverity: 'CRITICAL', isDrill: true,
        emergencyScopeNote: null, emergencyScope: 'tenant', emergencyExpiresAt: null,
      }, 'OVERRIDE');
      await expect(page.locator(`${ON_SCREEN.template}[data-edu-emergency-root="template"]`)).toBeVisible({ timeout: 20_000 });
      await expectDrawnIn(page, page.locator(ON_SCREEN.template).first(), DEFAULTS, 'the alert board');
      expect(await pageColours(page)).toEqual([DEFAULTS.primary]);

      await screen.show(normal, 'ALL_CLEAR');
      await expect(page.locator('[data-edu-emergency-root]')).toHaveCount(0, { timeout: 20_000 });
      await expectDrawnIn(page, page.locator(ON_SCREEN[kind]).first(), ORG, 'after the all-clear');
    });

    test('a restart without a network keeps the colours', async ({ page }) => {
      await bootScreen(page, screenManifest(kind, template(null), ORG));
      await expectDrawnIn(page, page.locator(ON_SCREEN[kind]).first(), ORG, 'the screen');
      let refused = 0;
      await page.route('**/api/v1/**', (route) => { refused++; return route.abort('internetdisconnected'); });
      await page.reload();
      await expectDrawnIn(page, page.locator(ON_SCREEN[kind]).first(), ORG, 'after the restart');
      expect(refused, 'the server answered nothing').toBeGreaterThan(0);
    });
  });
}

test.describe('on a screen, a template a visitor taps to', () => {
  test.setTimeout(180_000);
  for (const [name, brandKit, want] of [
    ['takes the organisation\'s colours', null, ORG],
    ['takes its own when it has a brand', { palette: OWN }, OWN],
  ] as const) {
    test(name, async ({ page }) => {
      await page.setViewportSize({ width: 1920, height: 1080 }); // the point read is then clear of the Back button
      const start = template(null, {
        id: 'e2e-start', isTouchEnabled: true,
        zones: [{
          id: 'zone-go', name: 'Go', widgetType: 'TEXT', x: 30, y: 30, width: 40, height: 40, zIndex: 1, sortOrder: 0, sceneId: null,
          touchAction: { type: 'goto-template', target: TEMPLATE_ID },
          defaultConfig: { sizeMode: 'absolute', content: 'Tap here', fontSize: 120, color: 'var(--brand-accent)', alignment: 'center' },
        }],
      });
      await bootScreen(page, screenManifest('template', start, ORG), async (p) => {
        // GET /templates/:id/playback answers with the row as it is stored.
        await p.route(`**/api/v1/templates/${TEMPLATE_ID}/playback*`, (route) => ok(route, template(brandKit)));
      });
      await page.getByText('Tap here').click({ timeout: 60_000 });
      await expectDrawnIn(page, page.getByRole('dialog'), want, 'the template that was opened');
    });
  }
});
