/**
 * BUILDER — one Save, one revision (owner-reported bugs, 2026-12-12).
 *
 *   1. A second editor who opens the template while the first editor's save is
 *      in flight cannot silently undo the first editor's change: it either
 *      sees the completed save or is asked to resolve a conflict. Two browser
 *      contexts (two people) against ONE fake server.
 *   2. A save that half-failed (settings written, layout refused) leaves the
 *      pending layout discoverable: reopening offers it as unsaved work on the
 *      saved copy, and Restore brings it back.
 *   3. "Try again" after that half-failure is not reported as a competing
 *      editor; both edits land once.
 *   4. Clearing the description saves.
 *
 * The fake server models the revision rules the API implements
 * (templates.controller.ts, "SAVE — one design revision per write"): every
 * design write — settings, layout, or the one-request document — advances the
 * revision; a write carrying `expectedUpdatedAt` older than the current
 * revision is a 409 TEMPLATE_STALE and writes nothing; a failed request writes
 * nothing. `docRoute: false` models an API deployed before PUT /:id/document
 * (the editor falls back to the two requests).
 *
 * Real builder route, API mocked (same harness as builder-recovery-safety.spec.ts).
 * Unit coverage: src/components/template-builder/__tests__/editor-atomic-save.test.tsx;
 * API against Postgres: apps/api/src/templates/template-document-save.postgres.spec.ts.
 */
import { test, expect, type BrowserContext, type Page, type Route } from '@playwright/test';
import { E2E_ORIGIN } from './helpers/e2e-origin';

const SCHOOL_ID = 'e2e-school';
const TEMPLATE_ID = 'e2e-atomic-template';
const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': E2E_ORIGIN,
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with',
};
const FAKE_USER = { id: 'u1', email: 'e2e@example.com', role: 'SCHOOL_ADMIN', tenantId: SCHOOL_ID, canTriggerPanic: false };

type ZoneRow = { name: string; widgetType: string; x: number; y: number; width: number; height: number; [k: string]: unknown };
type Kind = 'settings' | 'zones' | 'document';
type Server = {
  rev: number;               // ms since epoch; the template's updatedAt
  name: string;
  description: string | null;
  zones: ZoneRow[];
  docRoute: boolean;
  /** Writes refused by status (nothing written), by kind, consumed in order. */
  fail: Partial<Record<Kind, number[]>>;
  /** Hold the next write of this kind until the test releases it. */
  hold?: { kind: Kind; release: Promise<void>; reached: () => void };
  writes: Array<{ kind: Kind; status: number }>;
};
const BASE_REV = Date.parse('2026-12-12T08:00:00.000Z');
const newServer = (): Server => ({
  rev: BASE_REV,
  name: 'E2E atomic board',
  description: 'Front entrance',
  zones: [
    { name: 'Box 1', widgetType: 'CLOCK', x: 10, y: 10, width: 20, height: 20, zIndex: 1, sortOrder: 0, defaultConfig: {}, sceneId: null, touchAction: null, locked: false },
    { name: 'Box 2', widgetType: 'CLOCK', x: 10, y: 60, width: 20, height: 20, zIndex: 2, sortOrder: 1, defaultConfig: {}, sceneId: null, touchAction: null, locked: false },
  ],
  docRoute: true,
  fail: {},
  writes: [],
});

function template(server: Server) {
  return {
    id: TEMPLATE_ID, name: server.name, description: server.description, tenantId: SCHOOL_ID, isSystem: false, isTouchEnabled: false,
    screenWidth: 1920, screenHeight: 1080, bgColor: '#ffffff', updatedAt: new Date(server.rev).toISOString(),
    zones: server.zones.map((z, i) => ({ ...z, id: `zone-${i + 1}`, templateId: TEMPLATE_ID })),
    scenes: [],
  };
}

/** Hold the next write of `kind`; resolves `reached` when the request arrives. */
function holdNext(server: Server, kind: Kind) {
  let release!: () => void;
  let reached!: () => void;
  const reachedP = new Promise<void>((r) => { reached = r; });
  server.hold = { kind, release: new Promise<void>((r) => { release = r; }), reached };
  return { release, reached: reachedP };
}

async function mockApi(context: BrowserContext, server: Server) {
  const cors = (route: Route, respond: () => unknown) =>
    route.request().method() === 'OPTIONS'
      ? route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' })
      : respond();
  const okJson = (route: Route, body: unknown, status = 200) =>
    cors(route, () => route.fulfill({ status, contentType: 'application/json', headers: CORS_HEADERS, body: JSON.stringify(body) }));
  const empty = (route: Route) => cors(route, () => route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' }));

  /** One design write, under the revision rules. */
  const write = async (route: Route, kind: Kind) => {
    if (route.request().method() === 'OPTIONS') return empty(route);
    if (route.request().method() !== 'PUT') return okJson(route, template(server));
    if (kind === 'document' && !server.docRoute) {
      server.writes.push({ kind, status: 404 });
      return okJson(route, { error: true, code: 'NOT_FOUND', message: `Cannot PUT /templates/${TEMPLATE_ID}/document` }, 404);
    }
    const body = JSON.parse(route.request().postData() || '{}') as Record<string, any>;
    if (server.hold?.kind === kind) {
      const { release, reached } = server.hold;
      server.hold = undefined;
      reached();
      await release;
    }
    const failStatus = server.fail[kind]?.shift();
    if (failStatus) {
      server.writes.push({ kind, status: failStatus });
      return okJson(route, { error: true, message: 'Service unavailable' }, failStatus);
    }
    if (body.expectedUpdatedAt && Date.parse(body.expectedUpdatedAt) < server.rev) {
      server.writes.push({ kind, status: 409 });
      return okJson(route, { error: true, code: 'TEMPLATE_STALE', message: 'stale', serverUpdatedAt: new Date(server.rev).toISOString() }, 409);
    }
    if (kind !== 'zones') {
      if (typeof body.name === 'string' && body.name) server.name = body.name;
      if (body.description !== undefined) server.description = body.description;
    }
    if (kind !== 'settings') server.zones = body.zones;
    server.rev = Math.max(Date.now(), server.rev + 1);
    server.writes.push({ kind, status: 200 });
    return okJson(route, template(server));
  };

  await context.route(/http:\/\/api\.invalid\/.*/, empty);
  await context.route('**/api/v1/**', empty);
  await context.route('**/auth/me', (route) => okJson(route, FAKE_USER));
  await context.route('**/tenants', (route) => okJson(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID, vertical: 'K12' }]));
  await context.route('**/tenants/accessible', (route) => okJson(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID }]));
  await context.route('**/templates', (route) => okJson(route, [template(server)]));
  await context.route(`**/templates/${TEMPLATE_ID}`, (route) => write(route, 'settings'));
  await context.route(`**/templates/${TEMPLATE_ID}/**`, (route) => okJson(route, template(server)));
  await context.route(`**/templates/${TEMPLATE_ID}/scenes`, (route) => okJson(route, []));
  await context.route(`**/templates/${TEMPLATE_ID}/versions`, (route) => okJson(route, []));
  await context.route(`**/templates/${TEMPLATE_ID}/zones`, (route) => write(route, 'zones'));
  await context.route(`**/templates/${TEMPLATE_ID}/document`, (route) => write(route, 'document'));
  await context.route('**/branding/me', (route) => okJson(route, {}));
  await context.route('**/screens', (route) => okJson(route, []));
  await context.route('**/playlists', (route) => okJson(route, []));
  await context.route('**/assets**', (route) => okJson(route, []));
  await context.addInitScript(() => {
    try { localStorage.setItem('edu_cms_eula_accepted_v1.0', '1'); } catch { /* ignore */ }
  });
}

async function openBuilder(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/${SCHOOL_ID}/templates/builder/${TEMPLATE_ID}`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('tab', { name: /^widgets$/i }).waitFor({ state: 'visible', timeout: 90_000 });
  await expect(page.locator('[data-zone-id]')).toHaveCount(2);
}

const zoneAt = (page: Page, i: number) => page.locator('[data-zone-id]').nth(i);

/** A zone's left edge as a percent of the canvas, to the nearest whole. */
async function zoneX(page: Page, i: number): Promise<number> {
  return zoneAt(page, i).evaluate((el) => {
    const frame = (el as HTMLElement).offsetParent as HTMLElement;
    const a = el.getBoundingClientRect();
    const b = frame.getBoundingClientRect();
    return Math.round(((a.left - b.left) / b.width) * 100);
  });
}

/** An edit: nudge zone `i` right. Returns where it ended. */
async function nudge(page: Page, i: number, times = 5): Promise<number> {
  const zone = zoneAt(page, i);
  await zone.click();
  await expect(zone).toHaveAttribute('aria-pressed', 'true');
  for (let n = 0; n < times; n++) await page.keyboard.press('ArrowRight');
  const x = await zoneX(page, i);
  expect(x).toBeGreaterThan(10);
  return x;
}

async function save(page: Page) {
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+s');
}

const conflictBar = (page: Page) => page.getByRole('button', { name: /reload theirs/i });
const savedX = (server: Server, i: number) => Math.round(server.zones[i].x);

test.describe('builder — one Save, one revision', () => {
  // Two editors, reloads and a 3 s autosave wait per test, against a dev server
  // that compiles on demand: more than the default minute on a loaded machine.
  test.describe.configure({ timeout: 180_000 });

  test('owner-reported bug 1: a second editor who opens mid-save is asked to resolve a conflict, never silently undoes the first', async ({ browser }) => {
    const server = newServer();
    const a = await browser.newContext();
    const b = await browser.newContext();
    try {
      await mockApi(a, server);
      await mockApi(b, server);
      const pageA = await a.newPage();
      const pageB = await b.newPage();
      await openBuilder(pageA);

      // A edits box 1 and saves; the save is held in flight.
      const aX = await nudge(pageA, 0);
      const held = holdNext(server, 'document');
      await save(pageA);
      await held.reached;
      // B opens NOW — the saved copy as it is before A's save commits.
      await openBuilder(pageB);
      held.release();
      await expect.poll(() => savedX(server, 0)).toBe(aX);

      // B changes a DIFFERENT box and saves.
      await nudge(pageB, 1);
      await save(pageB);
      await expect(conflictBar(pageB)).toBeVisible();
      expect(savedX(server, 0)).toBe(aX);   // A's change is still there
      expect(savedX(server, 1)).toBe(10);   // B's stale save wrote nothing
    } finally {
      await a.close();
      await b.close();
    }
  });

  test('owner-reported bug 1, against an API without the one-request save: the legacy two requests are refused the same way', async ({ browser }) => {
    const server = newServer();
    server.docRoute = false;
    const a = await browser.newContext();
    const b = await browser.newContext();
    try {
      await mockApi(a, server);
      await mockApi(b, server);
      const pageA = await a.newPage();
      const pageB = await b.newPage();
      await openBuilder(pageA);

      const aX = await nudge(pageA, 0);
      // A's settings write lands; its layout write is held.
      const held = holdNext(server, 'zones');
      await save(pageA);
      await held.reached;
      // B opens in that window: the OLD layout with the NEW settings revision.
      await openBuilder(pageB);
      held.release();
      await expect.poll(() => savedX(server, 0)).toBe(aX);

      await nudge(pageB, 1);
      await save(pageB);
      await expect(conflictBar(pageB)).toBeVisible();
      expect(savedX(server, 0)).toBe(aX);
      expect(savedX(server, 1)).toBe(10);
    } finally {
      await a.close();
      await b.close();
    }
  });

  for (const route of ['document', 'legacy'] as const) {
    test(`owner-reported bug 3 (${route} save): Try again after a failed save is not a conflict, and the edit lands once`, async ({ context, page }) => {
      const server = newServer();
      if (route === 'legacy') { server.docRoute = false; server.fail.zones = [503]; } else { server.fail.document = [503]; }
      await mockApi(context, server);
      await openBuilder(page);
      const x = await nudge(page, 0);
      await save(page);
      const errorBar = page.getByTestId('save-error-bar');
      await expect(errorBar).toBeVisible();
      await errorBar.getByRole('button', { name: /try again/i }).click();
      await expect(errorBar).toBeHidden();
      await expect(conflictBar(page)).toHaveCount(0);
      await expect.poll(() => savedX(server, 0)).toBe(x);
      const layoutWrites = server.writes.filter((w) => w.kind !== 'settings' && w.status === 200);
      expect(layoutWrites).toHaveLength(1);
    });

    test(`owner-reported bug 2 (${route} save): after a failed save, reopening offers the pending layout as unsaved work and Restore brings it back`, async ({ context, page }) => {
      const server = newServer();
      if (route === 'legacy') { server.docRoute = false; server.fail.zones = [503]; } else { server.fail.document = [503]; }
      await mockApi(context, server);
      await openBuilder(page);
      const x = await nudge(page, 0);
      await page.waitForTimeout(3500); // the local draft writes (3 s idle)
      await save(page);
      await expect(page.getByTestId('save-error-bar')).toBeVisible();

      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.getByRole('tab', { name: /^widgets$/i }).waitFor({ state: 'visible', timeout: 90_000 });
      expect(await zoneX(page, 0)).toBe(10); // the saved copy
      const offer = page.getByTestId('draft-offer');
      await expect(offer).toHaveAttribute('data-draft-standing', 'current');
      await page.getByTestId('draft-recovery-bar').getByRole('button', { name: /^restore$/i }).click();
      await expect.poll(() => zoneX(page, 0)).toBe(x);
    });
  }

  test('owner-reported bug 4: clearing the description saves, and reopening shows it empty', async ({ context, page }) => {
    const server = newServer();
    await mockApi(context, server);
    await openBuilder(page);
    await page.keyboard.press('Escape');
    await page.getByRole('tab', { name: /^properties$/i }).click();
    const description = page.getByLabel('Description', { exact: true });
    await expect(description).toHaveValue('Front entrance');
    await description.fill('');
    await description.blur();
    await page.keyboard.press('Control+s');
    await expect.poll(() => server.description).toBe('');

    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByRole('tab', { name: /^widgets$/i }).waitFor({ state: 'visible', timeout: 90_000 });
    await page.getByRole('tab', { name: /^properties$/i }).click();
    await expect(page.getByLabel('Description', { exact: true })).toHaveValue('');
  });
});
