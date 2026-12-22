import { test, expect, type Page, type Route } from '@playwright/test';
import { E2E_ORIGIN } from './helpers/e2e-origin';

/**
 * A CLICK ON TEXT EDITS THAT TEXT — even when the text sits inside a photo
 * (owner report, 2026-12-12).
 *
 * Open "Now Pouring" and click "Eagle Rare", or open "Beverages" and click
 * "Brown Sugar Oat Cold Brew": the editor jumped to `hero.photo_url` /
 * `featured.photo_url` instead of the words — at the centre of the text and
 * at both ends of it. On both boards the photo panel is the text's ANCESTOR
 * and is itself marked `data-field` (`<div class="hero" data-slot=…
 * data-field="hero.photo_url">…<span data-field="hero.t1">`).
 *
 * The menu boards' additive click shim (inject-click-shim.cjs) armed every
 * editable element with a CAPTURE-phase click listener that reported its
 * own key and stopped propagation. Capture runs outermost first, so the
 * photo's listener always ran before the text's and swallowed the click.
 * The generic shim fixed the same trap at V12 by resolving the innermost
 * editable element of the real target; the menu shim never got it.
 *
 * This drives the REAL builder route with a mocked API, in Chromium and
 * WebKit, and checks what the operator sees: the panel row whose text box
 * holds the caret. It also proves the photo stays selectable from the part
 * of the panel that has no text on it. The corpus-wide counterpart is
 * board-text-click-sweep.spec.ts.
 */

test.use({ deviceScaleFactor: 1 });

const ORIGIN = E2E_ORIGIN;
const CORS = {
  'Access-Control-Allow-Origin': ORIGIN,
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with',
};

async function openBoard(page: Page, url: string) {
  const template = {
    id: 'text-click', name: 'Text click', tenantId: 'e2e-school', isSystem: false,
    screenWidth: 1920, screenHeight: 1080, bgColor: '#ffffff', scenes: [],
    zones: [{ id: 'board', name: 'Board', widgetType: 'EXTERNAL_HTML', x: 0, y: 0, width: 100, height: 100, zIndex: 1, sortOrder: 0, defaultConfig: { url } }],
  };
  await page.setViewportSize({ width: 1440, height: 1000 });
  // Hermetic: boards fetch web fonts from Google; nothing here measures glyphs.
  await page.route((u) => !/^(localhost|127\.0\.0\.1|api\.invalid)$/.test(u.hostname), (route) => route.abort());
  await page.addInitScript(() => { if (window === window.top) localStorage.setItem('edu_cms_eula_accepted_v1.0', '1'); });
  const json = (route: Route, body: unknown) => route.fulfill({ contentType: 'application/json', headers: CORS, body: JSON.stringify(body) });
  await page.route(/(?:http:\/\/api\.invalid\/|\/api\/v1\/)/, (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const endpoint = new URL(route.request().url()).pathname.replace('/api/v1', '');
    if (endpoint === '/auth/me') return json(route, { id: 'editor-user', email: 'editor@example.com', role: 'SCHOOL_ADMIN', tenantId: 'e2e-school', canTriggerPanic: false });
    if (endpoint === '/auth/csrf') return json(route, { token: 'e2e-csrf' });
    if (endpoint.startsWith('/templates/text-click')) return json(route, template);
    if (endpoint === '/tenants' || endpoint === '/tenants/accessible') return json(route, [{ id: 'e2e-school', name: 'Example venue', slug: 'e2e-school', vertical: 'RESTAURANT' }]);
    if (endpoint === '/branding/me') return json(route, {});
    return json(route, []);
  });
  await page.goto('/e2e-school/templates/builder/text-click', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('tab', { name: /^Widgets$/i })).toBeVisible({ timeout: 60_000 });
  return page.locator('[data-zone-id="board"] iframe').contentFrame();
}

/** The panel row that holds the caret — what the operator is now editing. */
const editingRow = (page: Page) => page.evaluate(() =>
  document.activeElement?.closest('[data-edit-field]')?.getAttribute('data-edit-field') ?? null);

// How each board's photo answers a click today. Now Pouring's panel is a
// registered image slot (`data-widget="image-slot"`), so it opens the photo
// toolbar. Beverages' panel carries `data-slot` without that widget, so the
// media companion does not list it and the click lands on its own
// `featured.photo_url` row — unchanged by this fix, asserted so it stays that way.
for (const { name, url, text, words, photo, photoOpens } of [
  { name: 'Now Pouring', url: '/templates/signage/bar/05-now-pouring.html', text: 'hero.t1', words: 'Eagle Rare', photo: 'hero.photo_url', photoOpens: 'toolbar' },
  { name: 'Beverages', url: '/templates/signage/qsr/06-beverages.html', text: 'featured.name', words: 'Brown Sugar Oat Cold Brew', photo: 'featured.photo_url', photoOpens: 'row' },
] as const) {
  test(`${name}: clicking "${words}" edits the text, and the photo around it stays selectable`, async ({ page }) => {
    test.setTimeout(120_000);
    const frame = await openBoard(page, url);
    const field = frame.locator(`[data-field="${text}"]`);
    await expect(field).toContainText(words);
    // Edit mode armed: the shim marks hot zones with a pointer cursor.
    await expect(field).toHaveCSS('cursor', 'pointer', { timeout: 20_000 });
    const bar = page.locator('[data-builder-bottom-bar]');
    // The photo toolbar: "Choose image" for an empty slot, "Replace image" once filled.
    const photoTools = bar.getByRole('button', { name: /^(Choose|Replace) image$/ });

    const box = (await field.boundingBox())!;
    // Page coordinates (the board is scaled twice: by its own stage and by the
    // builder canvas), so the mouse lands exactly where an operator's would.
    for (const [where, x] of [['left end', box.x + 3], ['centre', box.x + box.width / 2], ['right end', box.x + box.width - 3]] as const) {
      // Reset focus so a stale caret from the previous click cannot pass.
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await page.mouse.click(x, box.y + box.height / 2);
      await expect.poll(() => editingRow(page), { message: `${name}: click at the ${where} of "${words}" should edit ${text}` }).toBe(text);
      expect(await editingRow(page), `${name}: the ${where} click jumped to the photo field`).not.toBe(photo);
      await expect(photoTools).toHaveCount(0);
    }

    // The photo is still selectable from its own area, away from any text.
    const panel = frame.locator(`[data-field="${photo}"]`);
    const point = await panel.evaluate((el) => {
      const r = el.getBoundingClientRect();
      for (let fy = 0.04; fy < 1; fy += 0.04) for (let fx = 0.04; fx < 1; fx += 0.04) {
        const x = r.left + r.width * fx, y = r.top + r.height * fy;
        const hit = document.elementFromPoint(x, y);
        if (hit && el.contains(hit) && hit.closest('[data-field],[data-action]') === el) return { fx, fy };
      }
      return null;
    });
    expect(point, `${name}: the photo has no area free of text to click`).not.toBeNull();
    const pb = (await panel.boundingBox())!;
    await page.mouse.click(pb.x + pb.width * point!.fx, pb.y + pb.height * point!.fy);
    if (photoOpens === 'toolbar') {
      await expect(photoTools).toBeVisible();
      await expect.poll(() => editingRow(page)).not.toBe(text);
    } else {
      await expect.poll(() => editingRow(page), { message: `${name}: a click on the photo should open ${photo}` }).toBe(photo);
    }
  });
}

/**
 * THE FIRST CLICK WAITS FOR ITS ROW (2026-12-14).
 *
 * The row that answers a board click is not always there when the click
 * arrives. The board editor in the Properties panel is a chunk loaded on
 * demand, and it lists a board's texts only after it has read the board's
 * file; from another tab the panel has to mount first. The editor used to
 * drop a click whose row was not rendered, and the builder replayed a click
 * made from another tab once, 60 ms later, to a panel that had to be ready by
 * then. On a local server that is usually enough, which is how this stayed
 * hidden; on a real connection it is not, and the click did nothing.
 *
 * Here the editor's read of the board (not the board's own frame) is held
 * until the test lets it go, so the click always arrives first.
 */
const SLOW_BOARD = '/templates/signage/bar/05-now-pouring.html';
async function holdTheEditorsRead(page: Page) {
  let open: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => { open = resolve; });
  const held = { count: 0, release: () => open() };
  await page.route((u) => u.pathname === SLOW_BOARD, async (route) => {
    // The board's frame is a navigation; the editor's read is a fetch.
    if (!route.request().isNavigationRequest()) { held.count++; await gate; }
    await route.continue();
  });
  return held;
}
const scanning = (page: Page) => page.getByText('Scanning template…');
const clickCentre = async (page: Page, box: { x: number; y: number; width: number; height: number }) =>
  page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);

test('a click made while the panel is still reading the board opens its row when the rows appear', async ({ page }) => {
  test.setTimeout(120_000);
  const held = await holdTheEditorsRead(page);
  const frame = await openBoard(page, SLOW_BOARD);
  const field = frame.locator('[data-field="hero.t1"]');
  await expect(field).toHaveCSS('cursor', 'pointer', { timeout: 20_000 });
  // A board-only design opens on Properties with its board selected: the
  // editor is on screen, and still reading.
  await expect(scanning(page)).toBeVisible({ timeout: 20_000 });
  await clickCentre(page, (await field.boundingBox())!);
  await expect(scanning(page)).toBeVisible();
  expect(await editingRow(page)).toBeNull();
  held.release();
  await expect.poll(() => editingRow(page), { message: 'the click should open hero.t1 once the panel has its rows' }).toBe('hero.t1');
  // The read was really held: a test that delayed nothing proves nothing.
  expect(held.count, 'the editor never read the board through the held route').toBeGreaterThan(0);
});

test('a click made from another tab opens its row: the panel mounts, reads the board, then answers', async ({ page }) => {
  test.setTimeout(120_000);
  const held = await holdTheEditorsRead(page);
  const frame = await openBoard(page, SLOW_BOARD);
  const field = frame.locator('[data-field="hero.t1"]');
  await expect(field).toHaveCSS('cursor', 'pointer', { timeout: 20_000 });
  await page.getByRole('tab', { name: /^Widgets$/i }).click();
  await expect(page.getByRole('tab', { name: /^Widgets$/i })).toHaveAttribute('aria-selected', 'true');
  await expect(scanning(page)).toHaveCount(0);
  const readsBefore = held.count;
  await clickCentre(page, (await field.boundingBox())!);
  // The click brought Properties back, and its editor has to read the board again.
  await expect(page.getByRole('tab', { name: /^Properties$/i })).toHaveAttribute('aria-selected', 'true');
  await expect(scanning(page)).toBeVisible({ timeout: 20_000 });
  // Longer than the old replay waited.
  await page.waitForTimeout(300);
  expect(await editingRow(page)).toBeNull();
  held.release();
  await expect.poll(() => editingRow(page), { message: 'the click should open hero.t1 once the panel has its rows' }).toBe('hero.t1');
  expect(held.count, 'the remounted editor never read the board through the held route').toBeGreaterThan(readsBefore);
});

test('a second click made while the first is still waiting is the one answered', async ({ page }) => {
  test.setTimeout(120_000);
  const held = await holdTheEditorsRead(page);
  const frame = await openBoard(page, SLOW_BOARD);
  const first = frame.locator('[data-field="hero.t1"]');
  await expect(first).toHaveCSS('cursor', 'pointer', { timeout: 20_000 });
  await expect(scanning(page)).toBeVisible({ timeout: 20_000 });
  // Another text of the same board.
  const second = frame.locator('[data-field="hero.lede"]');
  await expect(second).toBeVisible();
  await clickCentre(page, (await first.boundingBox())!);
  await clickCentre(page, (await second.boundingBox())!);
  expect(await editingRow(page)).toBeNull();
  held.release();
  await expect.poll(() => editingRow(page), { message: 'the later click should open hero.lede' }).toBe('hero.lede');
  // And it stays there: the earlier click does not take the caret back.
  await page.waitForTimeout(1200);
  expect(await editingRow(page)).toBe('hero.lede');
  expect(held.count).toBeGreaterThan(0);
});

test('with nothing selected, a click on a board text selects its board and opens the row', async ({ page }) => {
  test.setTimeout(120_000);
  const held = await holdTheEditorsRead(page);
  const frame = await openBoard(page, SLOW_BOARD);
  const field = frame.locator('[data-field="hero.t1"]');
  await expect(field).toHaveCSS('cursor', 'pointer', { timeout: 20_000 });
  await expect(scanning(page)).toBeVisible({ timeout: 20_000 });
  // Properties stays open, on the design's own settings: no board editor.
  await page.keyboard.press('Escape');
  await expect(scanning(page)).toHaveCount(0);
  await expect(page.getByRole('tab', { name: /^Properties$/i })).toHaveAttribute('aria-selected', 'true');
  const readsBefore = held.count;
  await clickCentre(page, (await field.boundingBox())!);
  await expect(scanning(page)).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(300);
  expect(await editingRow(page)).toBeNull();
  held.release();
  await expect.poll(() => editingRow(page), { message: 'the click should open hero.t1 once the panel has its rows' }).toBe('hero.t1');
  expect(held.count, 'the mounted editor never read the board through the held route').toBeGreaterThan(readsBefore);
});

test('a press elsewhere in the builder ends the wait: the late rows do not take the caret', async ({ page }) => {
  test.setTimeout(120_000);
  const held = await holdTheEditorsRead(page);
  const frame = await openBoard(page, SLOW_BOARD);
  const field = frame.locator('[data-field="hero.t1"]');
  await expect(field).toHaveCSS('cursor', 'pointer', { timeout: 20_000 });
  await expect(scanning(page)).toBeVisible({ timeout: 20_000 });
  await clickCentre(page, (await field.boundingBox())!);
  // The operator goes on to something else in the builder's own document —
  // here the tab that is already open, which changes nothing by itself.
  const tab = page.getByRole('tab', { name: /^Properties$/i });
  await tab.click();
  await expect(scanning(page)).toBeVisible();
  held.release();
  await expect(page.locator('[data-edit-field="hero.t1"]')).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(800);
  expect(await editingRow(page), 'a click the operator had moved on from was answered late').toBeNull();
  expect(held.count).toBeGreaterThan(0);
});
