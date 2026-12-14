/**
 * BUILDER — retrying "Save as copy" never writes over work somebody else saved
 * into that copy (an owner-reported defect, 2026-12-14).
 *
 * The reproduction: "Save as copy" on a design with a clock at x = 10 %. The
 * create succeeds; the copy's design write fails with 503, and the error bar
 * offers "Try again". A second tab opens the new copy, moves the clock to
 * 18 % and saves (guarded, accepted). The first tab presses "Try again". It
 * used to fetch the copy, use only its id, and send 10 % with no revision
 * check: the 18 % was gone, silently.
 *
 * Now: the retry sees the copy changed since this operation last wrote it,
 * writes nothing, and asks. Each answer does what it says. A plain 503 retry
 * with nobody else involved still finishes the one copy without a question.
 *
 * The fake server enforces `expectedUpdatedAt` the way the API does (a write
 * naming an older revision is refused 409 TEMPLATE_STALE; a write naming none
 * is accepted — that is the hole), moves the revision strictly forward on every
 * design write, and keeps ONE record per idempotency key (a repeated create
 * answers with the copy as it is now, `createdAt` and `updatedAt` included).
 * A mock that imitates the server proves the editor only; the server's rules
 * are proven by apps/api/src/templates/template-copy-revision.postgres.spec.ts.
 *
 * Unit coverage: src/lib/__tests__/copy-operation.test.ts,
 * src/components/template-builder/__tests__/save-as-copy-retry-keeps-newer-work.test.tsx.
 */
import { test, expect, type BrowserContext, type Page, type Route } from '@playwright/test';
import { E2E_ORIGIN } from './helpers/e2e-origin';

const SCHOOL_ID = 'e2e-school';
const SOURCE_ID = 'e2e-retry-source';
const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': E2E_ORIGIN,
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with',
};
const FAKE_USER = { id: 'u1', email: 'e2e@example.com', role: 'SCHOOL_ADMIN', tenantId: SCHOOL_ID, canTriggerPanic: false };

type ZoneRow = { name: string; widgetType: string; x: number; y: number; width: number; height: number; [k: string]: unknown };
/** A request body as the editor sends it. */
type Body = { name?: string; idempotencyKey?: string; expectedUpdatedAt?: string; zones?: ZoneRow[] };
type Row = { id: string; name: string; zones: ZoneRow[]; createdAt: number; rev: number; isSource?: boolean };
type Server = {
  rows: Map<string, Row>;
  /** idempotency key → the copy's id: one record per key, as the API derives it. */
  byKey: Map<string, string>;
  creates: Body[];
  /** Every design write, as asked: which record, with which guard, what x. */
  writes: Array<{ id: string; expectedUpdatedAt?: string; x: number; outcome: 'ok' | 'stale' | 'failed' }>;
  deletes: string[];
  /** How many design writes to a COPY still fail with 503. */
  failCopyWrites: number;
};
let clockTick = Date.parse('2026-12-14T08:00:00.000Z');
const tick = () => (clockTick += 1000);

const clock = (x: number): ZoneRow => ({
  name: 'Clock', widgetType: 'CLOCK', x, y: 20, width: 20, height: 20,
  zIndex: 1, sortOrder: 0, defaultConfig: {}, sceneId: null, touchAction: null, locked: false,
});

function newServer(sourceX = 10): Server {
  const created = tick();
  const rows = new Map<string, Row>();
  rows.set(SOURCE_ID, { id: SOURCE_ID, name: 'E2E lobby', zones: [clock(sourceX)], createdAt: created, rev: created, isSource: true });
  return { rows, byKey: new Map(), creates: [], writes: [], deletes: [], failCopyWrites: 0 };
}
const copies = (server: Server) => [...server.rows.values()].filter((r) => !r.isSource);

function answer(row: Row) {
  return {
    id: row.id, name: row.name, description: null, tenantId: SCHOOL_ID, isSystem: false, isTouchEnabled: false,
    screenWidth: 1920, screenHeight: 1080, bgColor: '#ffffff',
    createdAt: new Date(row.createdAt).toISOString(),
    updatedAt: new Date(row.rev).toISOString(),
    zones: row.zones.map((z, i) => ({ ...z, id: `${row.id}-zone-${i + 1}`, templateId: row.id })),
    scenes: [],
  };
}

async function mockApi(context: BrowserContext, server: Server) {
  const cors = (route: Route, respond: () => unknown) =>
    route.request().method() === 'OPTIONS'
      ? route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' })
      : respond();
  const json = (route: Route, body: unknown, status = 200) =>
    cors(route, () => route.fulfill({ status, contentType: 'application/json', headers: CORS_HEADERS, body: JSON.stringify(body) }));
  const empty = (route: Route) => cors(route, () => route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' }));

  await context.route(/http:\/\/api\.invalid\/.*/, empty);
  await context.route('**/api/v1/**', empty);
  await context.route('**/auth/me', (route) => json(route, FAKE_USER));
  await context.route('**/tenants', (route) => json(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID, vertical: 'K12' }]));
  await context.route('**/tenants/accessible', (route) => json(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID }]));
  await context.route('**/branding/me', (route) => json(route, {}));
  await context.route('**/screens', (route) => json(route, []));
  await context.route('**/playlists', (route) => json(route, []));
  await context.route('**/assets**', (route) => json(route, []));

  await context.route(/\/api\/v1\/templates(\/[^?]*)?(\?.*)?$/, (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return empty(route);
    const path = new URL(req.url()).pathname.replace(/^.*\/api\/v1/, '');
    const parts = path.split('/').filter(Boolean); // ['templates', id?, sub?]
    const method = req.method();
    const body = () => JSON.parse(req.postData() || '{}') as Body;

    if (parts.length === 1) {
      if (method !== 'POST') return json(route, [answer(server.rows.get(SOURCE_ID)!)]);
      const b = body();
      server.creates.push(b);
      const key = String(b.idempotencyKey ?? '');
      const existing = key && server.byKey.get(key);
      if (existing && server.rows.has(existing)) return json(route, answer(server.rows.get(existing)!), 201);
      const id = `e2e-copy-${server.byKey.size + 1}`;
      if (key) server.byKey.set(key, id);
      const at = tick();
      server.rows.set(id, { id, name: b.name ?? '', zones: (b.zones ?? []) as ZoneRow[], createdAt: at, rev: at });
      return json(route, answer(server.rows.get(id)!), 201);
    }
    const id = parts[1];
    const row = server.rows.get(id);
    const sub = parts[2];
    if (['usage-summary', 'backdrops'].includes(id)) return json(route, id === 'usage-summary' ? {} : []);
    if (!row) return json(route, { code: 'TEMPLATE_NOT_FOUND', message: 'Not found' }, 404);
    if (!sub) {
      if (method === 'DELETE') { server.deletes.push(id); server.rows.delete(id); return json(route, { ok: true }); }
      if (method === 'GET') return json(route, answer(row));
    }
    if (sub === 'scenes' && method === 'GET') return json(route, []);
    if (sub === 'versions') return json(route, []);
    const isDesignWrite = method === 'PUT' && (sub === 'document' || sub === 'zones' || !sub);
    if (!isDesignWrite) return json(route, []);
    const b = body();
    const x = Array.isArray(b.zones) ? Number(b.zones[0]?.x) : NaN;
    const expected = typeof b.expectedUpdatedAt === 'string' ? b.expectedUpdatedAt : undefined;
    if (!row.isSource && server.failCopyWrites > 0) {
      server.failCopyWrites -= 1;
      server.writes.push({ id, expectedUpdatedAt: expected, x, outcome: 'failed' });
      return json(route, { message: 'Service unavailable' }, 503);
    }
    // The API's guard: a named revision older than the row's is refused; no
    // name at all is accepted (assertNotStale opts out).
    if (expected && row.rev > Date.parse(expected)) {
      server.writes.push({ id, expectedUpdatedAt: expected, x, outcome: 'stale' });
      return json(route, { code: 'TEMPLATE_STALE', message: 'Someone else saved', serverUpdatedAt: new Date(row.rev).toISOString() }, 409);
    }
    if (typeof b.name === 'string' && b.name) row.name = b.name;
    if (Array.isArray(b.zones)) row.zones = b.zones as ZoneRow[];
    row.rev = Math.max(tick(), row.rev + 1);
    server.writes.push({ id, expectedUpdatedAt: expected, x, outcome: 'ok' });
    return json(route, answer(row));
  });
  await context.addInitScript(() => {
    try { localStorage.setItem('edu_cms_eula_accepted_v1.0', '1'); } catch { /* ignore */ }
  });
}

async function openBuilder(page: Page, id: string) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/${SCHOOL_ID}/templates/builder/${id}`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('tab', { name: /^widgets$/i }).waitFor({ state: 'visible', timeout: 90_000 });
  await expect(page.locator('[data-zone-id]')).toHaveCount(1);
}

/** The clock's left edge as a percent of the canvas, to the nearest whole. */
async function clockX(page: Page): Promise<number> {
  return page.locator('[data-zone-id]').first().evaluate((el) => {
    const frame = (el as HTMLElement).offsetParent as HTMLElement;
    const a = el.getBoundingClientRect();
    const b = frame.getBoundingClientRect();
    return Math.round(((a.left - b.left) / b.width) * 100);
  });
}

async function nudgeRight(page: Page, times: number) {
  const zone = page.locator('[data-zone-id]').first();
  await zone.click();
  await expect(zone).toHaveAttribute('aria-pressed', 'true');
  for (let i = 0; i < times; i++) await page.keyboard.press('ArrowRight');
}

/** Tab A: "Save as copy" whose design write fails — the error bar offers "Try again". */
async function saveAsCopyThatFails(page: Page, server: Server) {
  server.failCopyWrites = 1;
  await page.locator('[data-zone-id]').first().click();
  await page.keyboard.press('Control+Shift+S');
  await page.getByRole('button', { name: /create copy/i }).click();
  await expect(page.getByTestId('save-error-bar')).toBeVisible();
  expect(copies(server)).toHaveLength(1);
  return copies(server)[0].id;
}

/** Tab B: opens the copy, moves the clock to 18 % and saves (guarded, accepted). */
async function otherTabMovesClockTo18(context: BrowserContext, server: Server, copyId: string) {
  const b = await context.newPage();
  await openBuilder(b, copyId);
  await expect.poll(() => clockX(b)).toBe(10);
  await nudgeRight(b, 8);
  await expect.poll(() => clockX(b)).toBe(18);
  await b.keyboard.press('Control+s');
  await expect.poll(() => server.rows.get(copyId)!.zones[0].x).toBe(18);
  const theirs = server.writes.filter((w) => w.id === copyId && w.outcome === 'ok');
  expect(theirs).toHaveLength(1);
  expect(theirs[0].expectedUpdatedAt).toBeTruthy(); // the other tab's save carried its revision check
  await b.close();
}

const question = (page: Page) => page.getByRole('dialog').filter({ hasText: /changed somewhere else/i });

test.describe('Save as copy — "Try again" keeps work saved into the copy elsewhere', () => {
  test.describe.configure({ timeout: 180_000 });

  test('the reproduction: after "Try again" the copy still holds 18 %, nothing was written, and the question is on screen', async ({ context, page }) => {
    const server = newServer();
    await mockApi(context, server);
    await openBuilder(page, SOURCE_ID);
    const copyId = await saveAsCopyThatFails(page, server);
    await otherTabMovesClockTo18(context, server, copyId);

    const writesBefore = server.writes.length;
    await page.getByTestId('save-error-bar').getByRole('button', { name: /try again/i }).click();
    // The retry has settled: it asked, or it finished and opened the copy.
    await expect.poll(async () => (await question(page).count()) > 0 || page.url().endsWith(`/templates/builder/${copyId}`), { timeout: 30_000 }).toBe(true);
    // The copy still holds the other tab's 18 %, nothing was written to it,
    // and no copy was removed.
    expect(server.rows.get(copyId)!.zones[0].x).toBe(18);
    expect(server.writes.slice(writesBefore).filter((w) => w.id === copyId)).toEqual([]);
    expect(server.deletes).toEqual([]);
    expect(copies(server)).toHaveLength(1);
    await expect(question(page)).toBeVisible();
    await expect(question(page)).toContainText(copies(server)[0].name);
  });

  test('"Save my work as a separate copy": two records, the changed copy untouched', async ({ context, page }) => {
    const server = newServer();
    await mockApi(context, server);
    await openBuilder(page, SOURCE_ID);
    const copyId = await saveAsCopyThatFails(page, server);
    await otherTabMovesClockTo18(context, server, copyId);
    await page.getByTestId('save-error-bar').getByRole('button', { name: /try again/i }).click();
    await question(page).getByRole('button', { name: /separate copy/i }).click();

    await expect.poll(() => copies(server).length, { timeout: 30_000 }).toBe(2);
    const second = copies(server).find((r) => r.id !== copyId)!;
    await expect(page).toHaveURL(new RegExp(`/templates/builder/${second.id}$`), { timeout: 30_000 });
    expect(server.rows.get(copyId)!.zones[0].x).toBe(18);
    expect(second.zones[0].x).toBe(10);
    // A new operation: a new idempotency key.
    expect(server.creates).toHaveLength(2);
    expect(server.creates[1].idempotencyKey).not.toBe(server.creates[0].idempotencyKey);
    expect(server.writes.filter((w) => w.id === copyId && w.outcome !== 'failed').map((w) => w.x)).toEqual([18]);
  });

  test('"Replace that copy with my work": one record at 10 %, written on the revision the question was asked about', async ({ context, page }) => {
    const server = newServer();
    await mockApi(context, server);
    await openBuilder(page, SOURCE_ID);
    const copyId = await saveAsCopyThatFails(page, server);
    await otherTabMovesClockTo18(context, server, copyId);
    const askedAbout = new Date(server.rows.get(copyId)!.rev).toISOString();
    await page.getByTestId('save-error-bar').getByRole('button', { name: /try again/i }).click();
    await question(page).getByRole('button', { name: /replace that copy/i }).click();

    await expect(page).toHaveURL(new RegExp(`/templates/builder/${copyId}$`), { timeout: 30_000 });
    expect(copies(server)).toHaveLength(1);
    expect(server.rows.get(copyId)!.zones[0].x).toBe(10);
    const mine = server.writes.filter((w) => w.id === copyId && w.outcome === 'ok' && w.x === 10);
    expect(mine).toHaveLength(1);
    expect(mine[0].expectedUpdatedAt).toBe(askedAbout); // still guarded
  });

  test('"Replace" when a third change lands meanwhile asks again instead of overwriting it', async ({ context, page }) => {
    const server = newServer();
    await mockApi(context, server);
    await openBuilder(page, SOURCE_ID);
    const copyId = await saveAsCopyThatFails(page, server);
    await otherTabMovesClockTo18(context, server, copyId);
    await page.getByTestId('save-error-bar').getByRole('button', { name: /try again/i }).click();
    await expect(question(page)).toBeVisible({ timeout: 30_000 });
    // A third change, saved while the question is open.
    const row = server.rows.get(copyId)!;
    row.zones = [clock(30)];
    row.rev = Math.max(tick(), row.rev + 1);
    const writesBefore = server.writes.length;
    await question(page).getByRole('button', { name: /replace that copy/i }).click();

    // Asked again (the retry re-reads the copy before writing); nothing sent.
    await expect.poll(() => server.writes.length, { timeout: 5_000 }).toBe(writesBefore);
    await expect(question(page)).toBeVisible({ timeout: 30_000 });
    expect(server.rows.get(copyId)!.zones[0].x).toBe(30);
    expect(server.writes.slice(writesBefore)).toEqual([]);
    await expect(page).toHaveURL(new RegExp(`/templates/builder/${SOURCE_ID}$`));
  });

  test('"Keep editing": nothing is written, one record at 18 %, the source design stays open with its unsaved work', async ({ context, page }) => {
    // The source is saved at 8 %; the operator moves the clock to 10 % and does
    // not save the source — that is the unsaved work that must stay unsaved.
    const server = newServer(8);
    await mockApi(context, server);
    await openBuilder(page, SOURCE_ID);
    await nudgeRight(page, 2);
    await expect.poll(() => clockX(page)).toBe(10);
    const copyId = await saveAsCopyThatFails(page, server);
    expect(server.rows.get(copyId)!.zones[0].x).toBe(10);
    await otherTabMovesClockTo18(context, server, copyId);
    const writesBefore = server.writes.length;
    await page.getByTestId('save-error-bar').getByRole('button', { name: /try again/i }).click();
    await question(page).getByRole('button', { name: /keep editing/i }).click();

    await expect(question(page)).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`/templates/builder/${SOURCE_ID}$`));
    expect(await clockX(page)).toBe(10);
    await expect(page.getByText(/^\s*unsaved\s*$/i).first()).toBeVisible();
    expect(server.writes.slice(writesBefore)).toEqual([]);
    expect(server.rows.get(SOURCE_ID)!.zones[0].x).toBe(8); // the source was not saved either
    expect(copies(server)).toHaveLength(1);
    expect(server.rows.get(copyId)!.zones[0].x).toBe(18);
  });

  test('a plain 503 retry with nobody else involved: one record, no question, the design complete and guarded', async ({ page, context }) => {
    const server = newServer();
    await mockApi(context, server);
    await openBuilder(page, SOURCE_ID);
    const copyId = await saveAsCopyThatFails(page, server);
    const createdRev = new Date(server.rows.get(copyId)!.rev).toISOString();
    await page.getByTestId('save-error-bar').getByRole('button', { name: /try again/i }).click();

    await expect(page).toHaveURL(new RegExp(`/templates/builder/${copyId}$`), { timeout: 30_000 });
    await expect(question(page)).toHaveCount(0);
    expect(copies(server)).toHaveLength(1);
    expect(server.creates).toHaveLength(1);
    expect(server.rows.get(copyId)!.zones[0].x).toBe(10);
    const ok = server.writes.filter((w) => w.id === copyId && w.outcome === 'ok');
    expect(ok).toHaveLength(1);
    expect(ok[0].expectedUpdatedAt).toBe(createdRev); // on the revision its own create was given
  });
});
