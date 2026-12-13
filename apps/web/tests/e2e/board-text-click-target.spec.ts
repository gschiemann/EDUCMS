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
