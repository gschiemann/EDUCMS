/**
 * "Put on a screen" publishes what the operator reviewed. Run in BOTH engines:
 *   E2E_BASE=http://localhost:3100 pnpm exec playwright test -c playwright.sandbox.config.ts \
 *     tests/e2e/builder-put-on-screen-reviewed.spec.ts --project=chromium --trace off
 *   (then --project=webkit)
 *
 * The acceptance rule: publishing names the revision that was on the canvas
 * (or in the gallery row). One fake server, shared by every browser context,
 * enforces the API's rule: POST /playlists with an `expectedTemplateUpdatedAt`
 * that is not the template's current revision creates nothing and answers 409
 * PLAYLIST_TEMPLATE_CHANGED; without the field it creates (an older bundle).
 *
 *   1  Editor, nothing unsaved: another tab saved a bigger clock (10 % → 30 %
 *      wide). "Put on a screen" is refused; nothing is created; Enter only
 *      loads the newer version; after it is on the canvas the operator can
 *      publish it, and the request names that revision.
 *   2  Editor, unsaved edit: the edit is saved first and the publish names the
 *      revision that save produced (what is published is what is shown).
 *   3  Editor, an edit made while the playlist is being created: the editor
 *      asks with its own dialog before leaving. Keep editing → the button
 *      works, a second press saves and goes on with the SAME playlist; Save
 *      and continue → saved, then the playlist page.
 *   3b The browser's own "Leave site?" (another guard on the page), a real
 *      prompt answered by the test: Stay → the button works again and a
 *      second press goes on with the same playlist (exactly one, no
 *      schedule); Leave → the playlist page opens.
 *   4  Gallery: the row is older than the template. Refused; the row is
 *      refreshed; the operator is shown the current version and publishes it
 *      from there.
 *
 * The playlist page itself is not under test: its document is answered by a
 * stub so a navigation is observable without compiling that route.
 */
import { test, expect, type BrowserContext, type Page, type Route } from '@playwright/test';
import { E2E_ORIGIN } from './helpers/e2e-origin';

const SCHOOL_ID = 'e2e-school';
const TEMPLATE_ID = 'e2e-reviewed-template';
const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': E2E_ORIGIN,
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with,cache-control',
};
const FAKE_USER = { id: 'u1', email: 'e2e@example.com', role: 'SCHOOL_ADMIN', tenantId: SCHOOL_ID, canTriggerPanic: false };
const BASE_REV = Date.parse('2026-12-14T08:00:00.000Z');

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- a request body as the browser sent it
type Body = Record<string, any>;
type Server = {
  width: number;             // the clock's saved width, percent
  x: number;                 // the clock's saved left edge, percent
  rev: number;
  updatedAt: string;
  posts: Body[];             // every POST /playlists body
  playlists: Array<{ id: string; templateId?: string; expected?: string }>;
  refusedPublishes: number;
  schedules: number;         // any schedule write
  holdCreate: Promise<void> | null;
  createStarted: () => void;
};
const newServer = (): Server => ({
  width: 10, x: 10, rev: 0, updatedAt: new Date(BASE_REV).toISOString(),
  posts: [], playlists: [], refusedPublishes: 0, schedules: 0, holdCreate: null, createStarted: () => {},
});
/** Another editor's save: a new revision with a bigger clock. */
function saveElsewhere(server: Server, width: number) {
  server.width = width;
  server.rev += 1;
  server.updatedAt = new Date(BASE_REV + server.rev * 60_000).toISOString();
}

function templateRow(server: Server) {
  return {
    id: TEMPLATE_ID, name: 'E2E reviewed board', tenantId: SCHOOL_ID, isSystem: false, isTouchEnabled: false,
    screenWidth: 1920, screenHeight: 1080, bgColor: '#ffffff', bgGradient: '', bgImage: '', description: '',
    updatedAt: server.updatedAt,
    zones: [{
      id: 'zone-clock', templateId: TEMPLATE_ID, name: 'Clock', widgetType: 'CLOCK',
      x: server.x, y: 10, width: server.width, height: 20, zIndex: 1, sortOrder: 0,
      defaultConfig: {}, sceneId: null, touchAction: null, locked: false,
    }],
    scenes: [],
  };
}

async function mockApi(context: BrowserContext, server: Server) {
  const cors = (route: Route, respond: () => unknown) =>
    route.request().method() === 'OPTIONS'
      ? route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' })
      : respond();
  const okJson = (route: Route, body: unknown, status = 200) =>
    cors(route, () => route.fulfill({ status, contentType: 'application/json', headers: CORS_HEADERS, body: JSON.stringify(body) }));
  const empty = (route: Route) => cors(route, () => route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' }));

  await context.route(/http:\/\/api\.invalid\/.*/, empty);
  await context.route('**/api/v1/**', empty);
  await context.route('**/auth/me', (route) => okJson(route, FAKE_USER));
  await context.route('**/tenants', (route) => okJson(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID, vertical: 'K12' }]));
  await context.route('**/tenants/accessible', (route) => okJson(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID }]));
  await context.route(/api\.invalid\/api\/v1\/templates(\?.*)?$/, (route) => okJson(route, [templateRow(server)]));
  await context.route(`**/templates/${TEMPLATE_ID}`, (route) => okJson(route, templateRow(server)));
  await context.route(`**/templates/${TEMPLATE_ID}/**`, (route) => okJson(route, []));
  await context.route(`**/templates/${TEMPLATE_ID}/document`, (route) => {
    if (route.request().method() !== 'PUT') return okJson(route, templateRow(server));
    const body = JSON.parse(route.request().postData() || '{}') as Body;
    if (body.expectedUpdatedAt && Date.parse(server.updatedAt) > Date.parse(body.expectedUpdatedAt)) {
      return okJson(route, { code: 'TEMPLATE_STALE', message: 'stale', serverUpdatedAt: server.updatedAt }, 409);
    }
    server.x = body.zones?.[0]?.x ?? server.x;
    server.width = body.zones?.[0]?.width ?? server.width;
    server.rev += 1;
    server.updatedAt = new Date(BASE_REV + server.rev * 60_000).toISOString();
    return okJson(route, templateRow(server));
  });
  // POST /playlists: the API's rule for the reviewed revision.
  await context.route(/api\.invalid\/api\/v1\/playlists(\?.*)?$/, async (route) => {
    if (route.request().method() !== 'POST') return okJson(route, []);
    const body = JSON.parse(route.request().postData() || '{}') as Body;
    server.posts.push(body);
    server.createStarted();
    if (server.holdCreate) await server.holdCreate;
    const expected = body.expectedTemplateUpdatedAt;
    if (body.templateId && expected !== undefined && Date.parse(expected) !== Date.parse(server.updatedAt)) {
      server.refusedPublishes += 1;
      return okJson(route, { code: 'PLAYLIST_TEMPLATE_CHANGED', message: 'changed', updatedAt: server.updatedAt }, 409);
    }
    const created = { id: `pl-${server.playlists.length + 1}`, name: body.name, templateId: body.templateId, expected };
    server.playlists.push(created);
    return okJson(route, created, 201);
  });
  await context.route('**/schedules**', (route) => {
    if (route.request().method() !== 'GET' && route.request().method() !== 'OPTIONS') server.schedules += 1;
    return okJson(route, []);
  });
  await context.route('**/branding/me', (route) => okJson(route, {}));
  await context.route('**/screens', (route) => okJson(route, []));
  await context.route('**/assets**', (route) => okJson(route, []));
  // The playlist page the flow opens: a stub document, so arriving is observable.
  await context.route(new RegExp(`^${E2E_ORIGIN.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/${SCHOOL_ID}/playlists/`), (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>playlist</title><h1 id="arrived">playlist page</h1>' }));
  await context.addInitScript(() => {
    try { localStorage.setItem('edu_cms_eula_accepted_v1.0', '1'); } catch { /* ignore */ }
  });
}

async function openBuilder(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/${SCHOOL_ID}/templates/builder/${TEMPLATE_ID}`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('tab', { name: /^widgets$/i }).waitFor({ state: 'visible', timeout: 90_000 });
  await expect(page.locator('[data-zone-id="zone-clock"]')).toHaveCount(1);
}

const clock = (page: Page) => page.locator('[data-zone-id="zone-clock"]');
/** The clock's width as a percent of the canvas, to the nearest whole. */
const clockWidth = (page: Page) => clock(page).evaluate((el) => {
  const frame = (el as HTMLElement).offsetParent as HTMLElement;
  return Math.round((el.getBoundingClientRect().width / frame.getBoundingClientRect().width) * 100);
});
const putOnScreenButton = (page: Page) => page.getByRole('button', { name: /put on a screen/i }).first();
const arrived = (page: Page) => page.locator('#arrived');

async function nudge(page: Page) {
  await clock(page).click();
  await expect(clock(page)).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('ArrowRight');
}

test.describe('Put on a screen — the reviewed revision', () => {
  test.setTimeout(150_000);
  test('a clean editor whose design was saved elsewhere publishes nothing until the newer version is on the canvas', async ({ browser }, info) => {
    const server = newServer();
    const context = await browser.newContext();
    await mockApi(context, server);
    const page = await context.newPage();
    await openBuilder(page);
    expect(await clockWidth(page)).toBe(10);
    const reviewed = server.updatedAt;

    saveElsewhere(server, 30); // tab B saves 30 %; this tab still shows 10 %

    await putOnScreenButton(page).click();
    await expect.poll(() => server.posts.length).toBe(1);
    // The request names the revision on this canvas.
    expect(server.posts[0].expectedTemplateUpdatedAt).toBe(reviewed);
    const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog')).filter({ hasText: /changed/i });
    await expect(dialog).toBeVisible();
    await page.screenshot({ path: info.outputPath('put-on-screen-changed-elsewhere.png') });
    expect(server.playlists).toHaveLength(0);
    await expect(arrived(page)).toHaveCount(0);

    // Enter on the dialog loads the newer version — it never publishes.
    await page.keyboard.press('Enter');
    await expect.poll(() => clockWidth(page)).toBe(30);
    expect(server.posts).toHaveLength(1);
    expect(server.playlists).toHaveLength(0);
    // The offer to publish what is now on the canvas: Enter is "Look first".
    const offer = page.getByRole('alertdialog').or(page.getByRole('dialog')).filter({ hasText: /newer version is on the canvas/i });
    await expect(offer).toBeVisible();
    await page.waitForTimeout(400); // the dialog fades in
    await page.screenshot({ path: info.outputPath('put-on-screen-newer-loaded.png') });
    await page.keyboard.press('Enter');
    await expect(offer).toHaveCount(0);
    await page.waitForTimeout(300);
    expect(server.playlists).toHaveLength(0);

    // Now it is on the canvas: the offer to publish it rests on "Look first"
    // (the second Enter above chose it), so ask again with the button.
    expect(server.posts).toHaveLength(1);
    await putOnScreenButton(page).click();
    // Unchanged since it was loaded: published, naming THIS revision.
    await expect(arrived(page)).toBeVisible();
    expect(server.posts).toHaveLength(2);
    expect(server.posts[1].expectedTemplateUpdatedAt).toBe(server.updatedAt);
    await expect(arrived(page)).toBeVisible();
    expect(server.playlists).toHaveLength(1);
    expect(server.playlists[0].expected).toBe(server.updatedAt);
    expect(server.refusedPublishes).toBe(1);
    expect(server.schedules).toBe(0);
    await context.close();
  });

  test('the offer after loading the newer version publishes that version', async ({ browser }) => {
    const server = newServer();
    const context = await browser.newContext();
    await mockApi(context, server);
    const page = await context.newPage();
    await openBuilder(page);
    saveElsewhere(server, 30);
    await putOnScreenButton(page).click();
    await page.getByRole('button', { name: /load the newer version/i }).click();
    await expect.poll(() => clockWidth(page)).toBe(30);
    await page.getByRole('button', { name: /put this version on a screen/i }).click();
    await expect(arrived(page)).toBeVisible();
    expect(server.posts.map((b) => b.expectedTemplateUpdatedAt)).toEqual([new Date(BASE_REV).toISOString(), server.updatedAt]);
    expect(server.playlists).toHaveLength(1);
    expect(server.playlists[0].expected).toBe(server.updatedAt);
    await context.close();
  });

  test('unsaved work is saved first and the publish names the revision that save produced', async ({ browser }) => {
    const server = newServer();
    const context = await browser.newContext();
    await mockApi(context, server);
    const page = await context.newPage();
    await openBuilder(page);
    await nudge(page);
    const unexpected: string[] = [];
    page.on('dialog', (d) => { unexpected.push(d.type()); void d.accept(); });

    await putOnScreenButton(page).click();
    await expect(arrived(page)).toBeVisible();
    expect(server.rev).toBe(1); // the edit was saved
    expect(server.x).toBeGreaterThan(10);
    expect(server.playlists).toHaveLength(1);
    expect(server.playlists[0].expected).toBe(server.updatedAt);
    // Nothing asked "Leave site?": the work was saved before leaving.
    expect(unexpected).toEqual([]);
    await context.close();
  });

  for (const choice of ['keep editing', 'save and continue'] as const) {
    test(`an edit made while the playlist is being created is asked about first — ${choice}`, async ({ browser }) => {
      const server = newServer();
      let release!: () => void;
      server.holdCreate = new Promise<void>((r) => { release = r; });
      const started = new Promise<void>((r) => { server.createStarted = r; });
      const context = await browser.newContext();
      await mockApi(context, server);
      const page = await context.newPage();
      await openBuilder(page);
      const prompts: string[] = [];
      page.on('dialog', (d) => { prompts.push(d.type()); void d.dismiss(); });

      await putOnScreenButton(page).click();
      await started;
      await nudge(page); // the operator keeps working while the request is out
      release();

      // The editor asks with its own words before anything leaves the page.
      const question = page.getByRole('alertdialog').or(page.getByRole('dialog')).filter({ hasText: /changed the design while/i });
      await expect(question).toBeVisible();
      expect(server.playlists).toHaveLength(1);

      if (choice === 'save and continue') {
        await question.getByRole('button', { name: /save and continue/i }).click();
        await expect(arrived(page)).toBeVisible();
        expect(server.x).toBeGreaterThan(10); // the edit was saved first
        expect(server.playlists).toHaveLength(1);
        expect(server.schedules).toBe(0);
        expect(prompts).toEqual([]);
        await context.close();
        return;
      }

      await question.getByRole('button', { name: /keep editing/i }).click();
      // The operator carries on without a reload: nothing spins, the button works.
      await expect(arrived(page)).toHaveCount(0);
      await expect(putOnScreenButton(page)).toBeEnabled();
      await expect(page.locator('header .animate-spin, [data-put-on-screen] .animate-spin')).toHaveCount(0);
      expect(server.rev).toBe(0); // the edit is still only on the canvas

      // A second press saves the edit and goes on with the SAME playlist.
      await putOnScreenButton(page).click();
      await expect(arrived(page)).toBeVisible();
      await expect(page).toHaveURL(new RegExp(`/playlists/${server.playlists[0].id}\\?addScreens=1`));
      expect(server.rev).toBe(1);
      expect(server.playlists).toHaveLength(1);
      expect(server.posts).toHaveLength(1);
      expect(server.schedules).toBe(0);
      expect(prompts).toEqual([]);
      await context.close();
    });
  }

  // A navigation the browser itself cancels: another guard on the page holds
  // work and the browser asks "Leave site?". Real prompt, answered by the test.
  for (const answer of ['stay', 'leave'] as const) {
    test(`the browser's "Leave site?" answered ${answer}: one playlist, and the button works after Stay`, async ({ browser }) => {
      const server = newServer();
      const context = await browser.newContext();
      await mockApi(context, server);
      const page = await context.newPage();
      await openBuilder(page);
      await page.evaluate(() => {
        (window as unknown as { __holdLeave: boolean }).__holdLeave = true;
        window.addEventListener('beforeunload', (e) => {
          if ((window as unknown as { __holdLeave: boolean }).__holdLeave) { e.preventDefault(); e.returnValue = ''; }
        });
      });
      const prompts: string[] = [];
      let respond: 'stay' | 'leave' = answer;
      page.on('dialog', (d) => {
        prompts.push(d.type());
        if (d.type() === 'beforeunload' && respond === 'leave') void d.accept(); else void d.dismiss();
      });

      await putOnScreenButton(page).click();
      await expect.poll(() => prompts.filter((p) => p === 'beforeunload').length).toBe(1);
      expect(server.playlists).toHaveLength(1);
      if (answer === 'leave') {
        await expect(arrived(page)).toBeVisible();
        expect(server.schedules).toBe(0);
        await context.close();
        return;
      }

      // Stay: no reload needed, nothing left spinning.
      await expect(arrived(page)).toHaveCount(0);
      await expect(putOnScreenButton(page)).toBeEnabled({ timeout: 5_000 });
      await expect(page.locator('header .animate-spin, [data-put-on-screen] .animate-spin')).toHaveCount(0);

      // Pressed again: the same playlist, never a second one.
      respond = 'leave';
      await putOnScreenButton(page).click();
      await expect(arrived(page)).toBeVisible();
      await expect(page).toHaveURL(new RegExp(`/playlists/${server.playlists[0].id}\\?addScreens=1`));
      expect(prompts.filter((p) => p === 'beforeunload')).toHaveLength(2);
      expect(server.playlists).toHaveLength(1);
      expect(server.posts).toHaveLength(1);
      expect(server.schedules).toBe(0);
      await context.close();
    });
  }

  test('the gallery names the row it shows; a changed design is shown before it can be published', async ({ browser }, info) => {
    const server = newServer();
    const context = await browser.newContext();
    await mockApi(context, server);
    const page = await context.newPage();
    // A signed-in session for the dashboard route (as templates-delete-in-use.spec.ts).
    await page.addInitScript((user) => {
      const b64 = (o: unknown) => btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
      const token = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: user.id, tenantId: user.tenantId, role: user.role, exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`;
      try { sessionStorage.setItem('edu_cms_token', token); sessionStorage.setItem('edu_cms_user', JSON.stringify(user)); } catch { /* ignore */ }
    }, FAKE_USER);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/${SCHOOL_ID}/templates`, { waitUntil: 'domcontentloaded' });
    const more = page.getByRole('button', { name: 'More actions for E2E reviewed board' }).first();
    await more.waitFor({ state: 'visible', timeout: 90_000 });
    const reviewed = server.updatedAt;

    saveElsewhere(server, 30); // saved in the editor in another tab; this row is older

    await more.click();
    await page.getByRole('menuitem', { name: /put on a screen/i }).click();
    await expect.poll(() => server.posts.length).toBe(1);
    expect(server.posts[0].expectedTemplateUpdatedAt).toBe(reviewed);
    const question = page.getByRole('alertdialog').or(page.getByRole('dialog')).filter({ hasText: /changed/i });
    await expect(question).toBeVisible();
    await page.screenshot({ path: info.outputPath('gallery-put-on-screen-changed.png') });
    expect(server.playlists).toHaveLength(0);

    // Enter only shows the current version.
    await page.keyboard.press('Enter');
    const preview = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: /put on a screen/i }) });
    await expect(preview).toBeVisible();
    expect(server.playlists).toHaveLength(0);

    // Published from the preview of the current row: its revision.
    await preview.getByRole('button', { name: /put on a screen/i }).click();
    await expect(arrived(page)).toBeVisible();
    expect(server.playlists).toHaveLength(1);
    expect(server.playlists[0].expected).toBe(server.updatedAt);
    expect(server.schedules).toBe(0);
    await context.close();
  });
});
