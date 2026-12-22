/**
 * BUILDER — the copy kept on this device is real before anything is replaced,
 * storage trouble never destroys a recovery copy, and no kept work is hidden
 * without being seen (owner-reported defects, 2026-12-14).
 *
 * Each test replays a reproduction end to end on the real builder route with
 * the API mocked:
 *
 *   1. Move the clock 10 % → 15 %, unsaved; every draft write is refused
 *      (QuotaExceededError); restore a version (clock at 60 %) choosing
 *      "Restore and keep a copy". Seen: the restore ran and the 15 % was gone.
 *      Now: nothing changes, nothing is sent, the editor says why and offers
 *      "Save, then restore" — which saves the 15 % before restoring.
 *      Both a version with different pages (no Undo afterwards) and one with
 *      the same pages.
 *   2. Keep a copy of design A's unsaved 15 % (a restore), open the larger
 *      design B with storage refusing, edit and wait for the autosave. Seen:
 *      A's kept copy was deleted. Now: it is still there and still offered,
 *      and B says its changes are NOT being backed up.
 *   3. Four sessions each leave a draft; the next open shows three with
 *      buttons and one in a line; edit, save, reopen. Seen: none offered.
 *      Now: the one never shown is still offered, marked as older than the
 *      save, and the full list has all four.
 *
 * Storage is refused by wrapping Storage.prototype.setItem in an init script
 * (only for the draft prefix, only while this tab's `e2e-refuse-drafts` flag
 * is set). One more test fills this browser's real storage, reported apart.
 *
 * Unit coverage: src/components/template-builder/__tests__/recovery-copy-before-replace.test.tsx,
 * recovery-storage-failures.test.ts.
 */
import { test, expect, type BrowserContext, type Page, type Route } from '@playwright/test';
import { E2E_ORIGIN } from './helpers/e2e-origin';

const SCHOOL_ID = 'e2e-school';
const A = 'e2e-keep-a';
const B = 'e2e-keep-b';
const PREFIX = 'educms_builder_draft_';
const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': E2E_ORIGIN,
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with',
};
const FAKE_USER = { id: 'u1', email: 'e2e@example.com', role: 'SCHOOL_ADMIN', tenantId: SCHOOL_ID, canTriggerPanic: false };
const HOME = (id: string) => ({ id: `${id}-home`, templateId: id, name: 'Home', sortOrder: 0, isDefault: true });
const MENU = (id: string) => ({ id: `${id}-menu`, templateId: id, name: 'Menu', sortOrder: 1, isDefault: false });

type Design = { x: number; updatedAt: string; pages: boolean; withMenu: boolean };
type Server = { designs: Record<string, Design>; puts: Array<{ id: string; x: number }>; restores: number; creates: number };

function row(id: string, d: Design) {
  const zones: unknown[] = [{
    id: `${id}-clock`, templateId: id, name: 'Clock', widgetType: 'CLOCK', x: d.x, y: 20, width: 20, height: 20, zIndex: 1, sortOrder: 0,
    defaultConfig: {}, sceneId: d.pages ? HOME(id).id : null, touchAction: null, locked: false,
  }];
  // Design B is the larger one: a long text on it (its draft is bigger than A's).
  if (id === B) zones.push({
    id: `${id}-note`, templateId: id, name: 'Note', widgetType: 'TEXT', x: 50, y: 50, width: 30, height: 20, zIndex: 2, sortOrder: 1,
    defaultConfig: { text: 'Lunch menu '.repeat(2000) }, sceneId: null, touchAction: null, locked: false,
  });
  return {
    id, name: id === A ? 'Design A' : 'Design B', tenantId: SCHOOL_ID, isSystem: false, isTouchEnabled: d.pages,
    screenWidth: 1920, screenHeight: 1080, bgColor: '#ffffff', updatedAt: d.updatedAt,
    zones, scenes: d.pages ? (d.withMenu ? [HOME(id), MENU(id)] : [HOME(id)]) : [],
  };
}

async function mockApi(context: BrowserContext, server: Server) {
  const cors = (route: Route, respond: () => unknown) =>
    route.request().method() === 'OPTIONS' ? route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' }) : respond();
  const okJson = (route: Route, body: unknown, status = 200) =>
    cors(route, () => route.fulfill({ status, contentType: 'application/json', headers: CORS_HEADERS, body: JSON.stringify(body) }));
  const empty = (route: Route) => cors(route, () => route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' }));
  await context.route(/http:\/\/api\.invalid\/.*/, empty);
  await context.route('**/api/v1/**', empty);
  await context.route('**/auth/me', (route) => okJson(route, FAKE_USER));
  await context.route('**/tenants', (route) => okJson(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID, vertical: 'K12' }]));
  await context.route('**/tenants/accessible', (route) => okJson(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID }]));
  await context.route('**/templates', (route) => {
    if (route.request().method() === 'POST') { server.creates += 1; return okJson(route, { message: 'not in this test' }, 503); }
    return okJson(route, Object.entries(server.designs).map(([id, d]) => row(id, d)));
  });
  for (const id of Object.keys(server.designs)) {
    const d = () => server.designs[id];
    await context.route(`**/templates/${id}`, (route) => okJson(route, row(id, d())));
    await context.route(`**/templates/${id}/**`, (route) => okJson(route, row(id, d())));
    await context.route(`**/templates/${id}/scenes`, (route) => okJson(route, row(id, d()).scenes));
    // Save is one request: PUT …/document with the whole layout.
    await context.route(`**/templates/${id}/{zones,document}`, (route) => {
      if (route.request().method() !== 'PUT') return okJson(route, []);
      const body = JSON.parse(route.request().postData() || '{}') as { zones: Array<{ name: string; x: number }> };
      const x = body.zones.find((z) => z.name === 'Clock')?.x ?? d().x;
      server.puts.push({ id, x });
      d().x = x;
      d().updatedAt = new Date().toISOString();
      return okJson(route, row(id, d()));
    });
    await context.route(`**/templates/${id}/versions`, (route) =>
      okJson(route, [{ id: 'v-earlier', createdAt: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(), byUser: { email: 'e2e@example.com' } }]));
    await context.route(`**/templates/${id}/versions/v-earlier/restore`, (route) => {
      server.restores += 1;
      d().x = 60;            // the version had the clock at 60 %
      d().withMenu = false;  // and, for a design with pages, Home only
      d().updatedAt = new Date().toISOString();
      return okJson(route, row(id, d()));
    });
  }
  await context.route('**/branding/me', (route) => okJson(route, {}));
  await context.route('**/screens', (route) => okJson(route, []));
  await context.route('**/playlists', (route) => okJson(route, []));
  await context.route('**/assets**', (route) => okJson(route, []));
  await context.addInitScript(() => {
    try { localStorage.setItem('edu_cms_eula_accepted_v1.0', '1'); } catch { /* ignore */ }
  });
}

/** Every draft write throws QuotaExceededError while this tab's flag is set. */
async function installRefusal(context: BrowserContext) {
  await context.addInitScript((prefix) => {
    const real = Storage.prototype.setItem;
    Storage.prototype.setItem = function (this: Storage, key: string, value: string) {
      if (String(key).startsWith(prefix) && window.sessionStorage.getItem('e2e-refuse-drafts') === '1') {
        throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      }
      return real.call(this, key, value);
    };
  }, PREFIX);
}
const refuseDrafts = (page: Page, on: boolean) => page.evaluate((v) => {
  if (v) sessionStorage.setItem('e2e-refuse-drafts', '1'); else sessionStorage.removeItem('e2e-refuse-drafts');
}, on);

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
const newServer = (pages: boolean): Server => ({
  designs: { [A]: { x: 10, updatedAt: minutesAgo(60), pages, withMenu: pages }, [B]: { x: 10, updatedAt: minutesAgo(60), pages: false, withMenu: false } },
  puts: [], restores: 0, creates: 0,
});

async function openDesign(page: Page, id: string) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/${SCHOOL_ID}/templates/builder/${id}`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('tab', { name: /^widgets$/i }).waitFor({ state: 'visible', timeout: 90_000 });
  await expect(page.locator(`[data-zone-id="${id}-clock"]`)).toHaveCount(1);
}

/** The clock's left edge as a percent of the canvas, to the nearest whole. */
const clockX = (page: Page, id: string) => page.locator(`[data-zone-id="${id}-clock"]`).evaluate((el) => {
  const frame = (el as HTMLElement).offsetParent as HTMLElement;
  return Math.round(((el.getBoundingClientRect().left - frame.getBoundingClientRect().left) / frame.getBoundingClientRect().width) * 100);
});

async function moveClockBy(page: Page, id: string, steps: number) {
  const clock = page.locator(`[data-zone-id="${id}-clock"]`);
  await clock.click();
  await expect(clock).toHaveAttribute('aria-pressed', 'true');
  for (let i = 0; i < steps; i++) await page.keyboard.press('ArrowRight');
}

/** Every draft entry this browser holds, by key. */
const stored = (page: Page) => page.evaluate((prefix) => {
  const out: Record<string, { x: number; kind?: string; passedOverAt?: number }> = {};
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i) || '';
    if (!key.startsWith(prefix)) continue;
    try {
      const d = JSON.parse(localStorage.getItem(key) || '{}');
      out[key] = { x: Math.round(d.zones.find((z: { name: string }) => z.name === 'Clock').x), kind: d.kind, passedOverAt: d.passedOverAt };
    } catch { /* unreadable */ }
  }
  return out;
}, PREFIX);

async function restoreFromHistory(page: Page) {
  await page.getByTitle(/version history/i).click();
  await page.getByRole('dialog', { name: /version history/i }).getByRole('button', { name: /^restore$/i }).click();
}

test.describe('builder — the copy kept on this device is real before anything is replaced', () => {
  for (const pages of [true, false]) {
    test(`"Restore and keep a copy" with every draft write refused changes nothing — ${pages ? 'a version with different pages' : 'a version with the same pages'}`, async ({ context, page }) => {
      const server = newServer(pages);
      await mockApi(context, server);
      await installRefusal(context);
      await openDesign(page, A);
      await moveClockBy(page, A, 5);
      await expect.poll(() => clockX(page, A)).toBe(15);
      await refuseDrafts(page, true);

      await restoreFromHistory(page);
      await page.getByRole('button', { name: /restore and keep a copy/i }).click();
      // A restore answers in well under this: give a wrong one time to land
      // before asserting that nothing was restored.
      await page.waitForTimeout(1500);
      expect(server.restores).toBe(0);
      expect(await clockX(page, A)).toBe(15);
      const asked = page.getByRole('dialog').filter({ hasText: 'Your unsaved changes could not be kept on this device' });
      await expect(asked).toContainText("This browser's storage for this site is full");
      await expect(asked).toContainText('Nothing was restored and nothing on the canvas changed');
      await expect(asked.getByRole('button', { name: 'Save, then restore' })).toBeVisible();
      await expect(asked.getByRole('button', { name: 'Restore anyway and lose my changes' })).toBeVisible();
      await asked.getByRole('button', { name: 'Keep editing' }).click();

      expect(server.restores).toBe(0);
      expect(server.puts).toHaveLength(0);
      expect(await clockX(page, A)).toBe(15);
      // The Undo history is as it was: one step back is 14 %.
      await page.keyboard.press('Escape');
      await page.locator(`[data-zone-id="${A}-clock"]`).click();
      await page.keyboard.press('Control+z');
      await expect.poll(() => clockX(page, A)).toBe(14);
      await page.keyboard.press('Control+Shift+z');
      await expect.poll(() => clockX(page, A)).toBe(15);

      // "Save, then restore": the 15 % becomes a saved version first.
      await restoreFromHistory(page);
      await page.getByRole('button', { name: /restore and keep a copy/i }).click();
      await page.getByRole('dialog').filter({ hasText: 'Your unsaved changes could not be kept on this device' })
        .getByRole('button', { name: 'Save, then restore' }).click();
      await expect.poll(() => server.restores).toBe(1);
      expect(server.puts.map((p) => p.x)).toEqual([15]);
      await expect.poll(() => clockX(page, A)).toBe(60);
    });
  }

  test('a failed autosave in design B leaves design A\'s kept copy alone, and B says it is not backed up', async ({ context, page }) => {
    const server = newServer(false);
    await mockApi(context, server);
    await installRefusal(context);
    // In A: keep an unsaved 15 % through "Restore and keep a copy".
    await openDesign(page, A);
    await moveClockBy(page, A, 5);
    await restoreFromHistory(page);
    await page.getByRole('button', { name: /restore and keep a copy/i }).click();
    await expect.poll(() => clockX(page, A)).toBe(60);
    const keptA = Object.entries(await stored(page)).filter(([k, v]) => k.startsWith(`${PREFIX}${A}`) && v.kind === 'replaced');
    expect(keptA.map(([, v]) => v.x)).toEqual([15]);

    // Open the larger design B with storage refusing; move something; wait for the autosave.
    await openDesign(page, B);
    await refuseDrafts(page, true);
    await moveClockBy(page, B, 3);
    // The autosave fires 3 s after the last change: once it has tried, A's
    // kept copy must still be there, exactly as it was.
    await page.waitForTimeout(4000);
    const afterAttempt = await stored(page);
    for (const [k, v] of keptA) expect(afterAttempt[k]).toEqual(v);
    const notice = page.getByTestId('backup-failed-notice');
    await expect(notice).toContainText('Your unsaved changes are NOT being backed up on this device', { timeout: 10_000 });
    await expect(notice).toContainText("this browser's storage for this site is full");
    await expect(notice.getByRole('button', { name: 'Save', exact: true })).toBeVisible();
    await expect(notice.getByRole('button', { name: 'Save as copy' })).toBeVisible();
    // A's kept copy is untouched.
    const after = await stored(page);
    for (const [k, v] of keptA) expect(after[k]).toEqual(v);

    // Free the space and reopen A: its kept copy is still offered.
    await refuseDrafts(page, false);
    await openDesign(page, A);
    const offer = page.getByTestId('draft-offer');
    await expect(offer).toHaveCount(1);
    await expect(offer).toHaveAttribute('data-draft-kind', 'replaced');
    await offer.getByRole('button', { name: /^restore$/i }).click();
    await expect.poll(() => clockX(page, A)).toBe(15);
  });

  test('a save withdraws only the offers that were shown; the fourth draft is still offered and in the full list', async ({ context, page }) => {
    test.setTimeout(240_000);
    const server = newServer(false);
    await mockApi(context, server);
    // Four sessions on the same design: the clock to 13, 15, 17, 19 %, each
    // draft written (the 3 s autosave) before the next open.
    for (const steps of [3, 5, 7, 9]) {
      await openDesign(page, A);
      await moveClockBy(page, A, steps);
      await expect.poll(async () => Object.values(await stored(page)).some((d) => d.x === 10 + steps), { timeout: 10_000 }).toBe(true);
    }
    await openDesign(page, A);
    const bar = page.getByTestId('draft-recovery-bar');
    await expect(page.getByTestId('draft-offer')).toHaveCount(3);
    await expect(bar).toContainText('1 older draft is also kept on this device');
    const hiddenKey = Object.entries(await stored(page)).find(([, d]) => d.x === 13)![0];
    expect(await page.locator(`[data-testid="draft-offer"][data-draft-key="${hiddenKey}"]`).count()).toBe(0);

    // A fifth edit, saved.
    await moveClockBy(page, A, 11);
    await page.keyboard.press('Control+s');
    await expect.poll(() => server.puts.length).toBe(1);
    // The request is in; the editor marks the offers once its answer is back.
    await expect.poll(async () => Object.values(await stored(page)).filter((d) => d.passedOverAt).map((d) => d.x).sort()).toEqual([15, 17, 19]);
    const afterSave = await stored(page);
    expect(afterSave[hiddenKey].passedOverAt).toBeUndefined();

    // Reopen: the one never shown is offered, marked as older than the save.
    await openDesign(page, A);
    const offer = page.getByTestId('draft-offer');
    await expect(offer).toHaveCount(1);
    await expect(offer).toHaveAttribute('data-draft-key', hiddenKey);
    await expect(offer).toContainText('The saved copy was changed after that');

    // And everything kept is listed, from the bar and from History.
    await bar.getByRole('button', { name: /show everything kept on this device \(4\)/i }).click();
    const list = page.getByRole('dialog', { name: 'Kept on this device' });
    await expect(list.getByTestId('kept-item')).toHaveCount(4);
    await expect(list.getByRole('button', { name: /^Restore:/ })).toHaveCount(4);
    await page.keyboard.press('Escape');
    await expect(list).toHaveCount(0);
    await page.getByTitle(/version history/i).click();
    await page.getByRole('dialog', { name: /version history/i }).getByRole('button', { name: /kept on this device \(4\)/i }).click();
    await expect(page.getByRole('dialog', { name: 'Kept on this device' }).getByTestId('kept-item')).toHaveCount(4);
    // Opening and closing the list wrote nothing.
    const before = await stored(page);
    await page.keyboard.press('Escape');
    expect(await stored(page)).toEqual(before);
  });
});

test.describe('builder — real storage filled to its limit (reported separately)', () => {
  test('an autosave into a really full store says so and removes nothing readable', async ({ context, page }) => {
    const server = newServer(false);
    await mockApi(context, server);
    await openDesign(page, A);
    // Another design's kept copy, then fill what is left of this origin's storage.
    await page.evaluate((prefix) => {
      localStorage.setItem(`${prefix}other-design::s::kept-1`, JSON.stringify({ templateId: 'other-design', sessionId: 's', savedAt: Date.now(), zones: [{ name: 'Clock', x: 33 }], meta: {}, kind: 'replaced' }));
      let size = 1024 * 1024;
      for (let i = 0; size >= 16; i++) {
        try { localStorage.setItem(`e2e-fill-${i}`, 'x'.repeat(size)); } catch { size = Math.floor(size / 2); }
      }
    }, PREFIX);
    const before = await stored(page);
    await moveClockBy(page, A, 5);
    await page.waitForTimeout(4000); // the autosave has tried
    expect(await stored(page)).toEqual(before);
    await expect(page.getByTestId('backup-failed-notice')).toContainText('NOT being backed up', { timeout: 10_000 });
    expect(await stored(page)).toEqual(before);
    await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('e2e-fill-')) localStorage.removeItem(k); });
  });
});
