/**
 * BUILDER — "looking is not editing" for the controls outside Properties, in
 * a real browser (editor invariant 1; the jsdom sweep is
 * src/components/template-builder/__tests__/toolbar-focus-blur-sweep.test.tsx).
 *
 * On a saved (clean) design:
 *  1. Tab across the whole editor — top toolbar, panel tabs, the Layers list,
 *     the bar that appears for a selection — and nothing is unsaved after.
 *  2. Every field of that bar (found by role: spinbutton, combobox, textbox)
 *     focused and left with Tab, and with Escape, writes nothing.
 *  3. Every popover of that bar opened and closed without choosing — by
 *     Escape and by its own button — writes nothing; a native select opened
 *     and dismissed with Escape writes nothing.
 *  4. The other half: a font size or rotation really typed is ONE Undo step,
 *     and Ctrl/Cmd+S pressed while still typing saves the typed value. The
 *     web page address typed in its popover is saved the same way.
 * "Writes nothing" = Save stays "No changes to save", Undo stays disabled,
 * no "Unsaved" chip, and no save request.
 *
 * Both engines, one at a time:
 *   E2E_BASE=http://localhost:3100 pnpm exec playwright test -c playwright.sandbox.config.ts \
 *     tests/e2e/builder-toolbar-looking-is-not-editing.spec.ts --project=chromium --workers=1 --trace off
 *   (and --project=webkit)
 */
import { test, expect, type Page, type Route, type Locator } from '@playwright/test';
import { E2E_ORIGIN } from './helpers/e2e-origin';

const SCHOOL_ID = 'e2e-school';
const TEMPLATE_ID = 'e2e-toolbar-looking-template';
const ORIGIN = E2E_ORIGIN;
const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': ORIGIN,
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with',
};
const FAKE_USER = { id: 'u1', email: 'e2e@example.com', role: 'SCHOOL_ADMIN', tenantId: SCHOOL_ID, canTriggerPanic: false };

type Z = { id: string; name: string; widgetType: string; x: number; y: number; width: number; height: number; defaultConfig: Record<string, unknown> };
const zone = (id: string, widgetType: string, x: number, y: number, defaultConfig: Record<string, unknown> = {}): Z =>
  ({ id, name: id, widgetType, x, y, width: 28, height: 22, defaultConfig });

function templateWith(zones: Z[]) {
  return {
    id: TEMPLATE_ID, name: 'E2E looking board', tenantId: SCHOOL_ID, isSystem: false,
    screenWidth: 1920, screenHeight: 1080, bgColor: '#ffffff', updatedAt: '2026-12-14T00:00:00.000Z',
    zones: zones.map((z, i) => ({ ...z, templateId: TEMPLATE_ID, zIndex: i + 1, sortOrder: i, sceneId: null })),
    scenes: [],
  };
}

async function openBuilder(page: Page, zones: Z[]) {
  const TEMPLATE = templateWith(zones);
  const saves: Array<Record<string, unknown>> = [];
  const cors = (route: Route, respond: () => unknown) =>
    route.request().method() === 'OPTIONS'
      ? route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' })
      : respond();
  const okJson = (route: Route, b: unknown, status = 200) =>
    cors(route, () => route.fulfill({ status, contentType: 'application/json', headers: CORS_HEADERS, body: JSON.stringify(b) }));
  const empty = (route: Route) => cors(route, () => route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' }));
  await page.route(/http:\/\/api\.invalid\/.*/, empty);
  await page.route('**/api/v1/**', empty);
  await page.route('**/auth/me', (route) => okJson(route, FAKE_USER));
  await page.route('**/tenants', (route) => okJson(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID, vertical: 'K12' }]));
  await page.route('**/tenants/accessible', (route) => okJson(route, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID }]));
  await page.route(`**/templates/${TEMPLATE_ID}`, (route) => okJson(route, TEMPLATE));
  await page.route(`**/templates/${TEMPLATE_ID}/**`, (route) => {
    const req = route.request();
    // Save is one request, PUT /templates/:id/document (the older
    // PUT /templates/:id + /zones pair is the fallback for an older API).
    if (req.method() === 'PUT' && /\/(zones|document)(\?|$)/.test(req.url())) {
      saves.push(req.postDataJSON() as Record<string, unknown>);
      return okJson(route, { ...TEMPLATE, updatedAt: `2026-12-14T00:00:0${saves.length}.000Z` });
    }
    return okJson(route, req.url().includes('/versions') ? [] : TEMPLATE);
  });
  await page.route('**/templates', (route) => okJson(route, [TEMPLATE]));
  await page.route('**/branding/me', (route) => okJson(route, {}));
  await page.route('**/screens', (route) => okJson(route, []));
  await page.route('**/playlists', (route) => okJson(route, []));
  await page.route('**/assets**', (route) => okJson(route, []));
  await page.addInitScript(() => {
    try { localStorage.setItem('edu_cms_eula_accepted_v1.0', '1'); } catch { /* ignore */ }
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/${SCHOOL_ID}/templates/builder/${TEMPLATE_ID}`, { waitUntil: 'domcontentloaded' });
  await page.locator(`[data-template-canvas] [data-zone-id="${zones[0].id}"]`).first().waitFor({ state: 'visible', timeout: 120_000 });
  return { saves };
}

async function select(page: Page, zoneId: string) {
  const z = page.locator(`[data-template-canvas] [data-zone-id="${zoneId}"]`).first();
  await z.click();
  await expect(z).toHaveAttribute('aria-pressed', 'true');
  // Layers, not Properties: the Properties fields have their own sweep.
  await page.getByRole('tab', { name: 'Layers' }).click();
}

const bar = (page: Page) => page.locator('[data-builder-bottom-bar]');
const saveButton = (page: Page) => page.getByRole('button', { name: 'Save', exact: true });
const undoButton = (page: Page) => page.getByRole('button', { name: 'Undo (Ctrl/⌘+Z)' });

/** The design is as it was saved: nothing unsaved, nothing to undo, no save sent. */
async function expectClean(page: Page, saves: unknown[], what: string) {
  await expect(saveButton(page), `${what}: Save`).toHaveAttribute('title', 'No changes to save');
  await expect(undoButton(page), `${what}: Undo`).toBeDisabled();
  await expect(page.getByText('Unsaved', { exact: true }), `${what}: Unsaved chip`).toHaveCount(0);
  expect(saves, `${what}: save requests`).toHaveLength(0);
}

/** Every field of the bar, found by role. */
async function barFields(page: Page): Promise<Locator[]> {
  const fields = bar(page).locator('input:not([type="hidden"]):not([type="color"]), select, textarea');
  const n = await fields.count();
  const out: Locator[] = [];
  for (let i = 0; i < n; i++) if (await fields.nth(i).isEnabled()) out.push(fields.nth(i));
  return out;
}

test.describe('builder — looking at the toolbars writes nothing', () => {
  test.setTimeout(300_000); // a cold dev server compiles the builder route

  test('Tab across the whole editor with a text widget selected writes nothing', async ({ page }) => {
    const { saves } = await openBuilder(page, [zone('text-1', 'TEXT', 8, 10, { content: 'Welcome', fontSize: 40 }), zone('clock-1', 'CLOCK', 60, 50)]);
    await select(page, 'text-1');
    await page.getByRole('button', { name: 'Back to template gallery' }).focus();
    for (let i = 0; i < 80; i++) await page.keyboard.press('Tab');
    await expectClean(page, saves, 'after 80 Tabs');
  });

  // [what, zone, the popovers its bar must offer]
  for (const [what, z, popovers] of [
    ['text widget', zone('w', 'TEXT', 8, 10, { content: 'Welcome', fontSize: 40, _zoneRotation: 12 }), ['View and zoom']],
    ['web page with no address yet', zone('w', 'WEBPAGE', 8, 10, {}), ['Edit URL', 'View and zoom']],
    ['countdown', zone('w', 'COUNTDOWN', 8, 10, { targetDate: '2027-01-01' }), ['Set target date', 'View and zoom']],
    ['picture', zone('w', 'IMAGE', 8, 10, { assetUrl: 'https://example.com/a.png' }), ['View and zoom']],
  ] as const) {
    test(`${what}: every bar field focused and left, every popover opened and closed, writes nothing`, async ({ page }) => {
      const { saves } = await openBuilder(page, [z, zone('clock-1', 'CLOCK', 60, 50)]);
      await select(page, 'w');

      // Popovers: open by their button, close by Escape and by the button.
      // A popover button is a disclosure: aria-expanded, and aria-controls
      // naming the popover it shows (not aria-haspopup, which announces a
      // menu or a dialog these popovers are not).
      const openers = bar(page).locator('button[aria-expanded]');
      const nOpeners = await openers.count();
      // Found by role, never assumed: a popover button without
      // aria-expanded would otherwise be skipped silently.
      expect(await openers.evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))).toEqual(popovers);
      expect(await bar(page).locator('button[aria-haspopup]').count(), 'no popover button claims a menu or dialog').toBe(0);
      for (let i = 0; i < nOpeners; i++) {
        const opener = openers.nth(i);
        const name = await opener.getAttribute('aria-label');
        await opener.click();
        await expect(opener, `${name} opens`).toHaveAttribute('aria-expanded', 'true');
        const controls = await opener.getAttribute('aria-controls');
        expect(controls, `${name} names the popover it shows`).toBeTruthy();
        await expect(page.locator(`[id="${controls}"]`), `${name}: the popover it names is shown`).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(opener, `${name} closes on Escape`).toHaveAttribute('aria-expanded', 'false');
        await expectClean(page, saves, `${name} opened, Escape`);
        await opener.click();
        await opener.click();
        await expect(opener).toHaveAttribute('aria-expanded', 'false');
        await expectClean(page, saves, `${name} opened, closed by its button`);
        // Its fields too: focused and left without typing.
        await opener.click();
        const inner = page.locator('[data-builder-overlay="popover"]').locator('input:not([type="hidden"]), select, textarea');
        for (let j = 0; j < await inner.count(); j++) {
          await inner.nth(j).focus();
          await page.keyboard.press('Tab');
          await expectClean(page, saves, `${name} › field ${j + 1}, Tab`);
        }
        await page.keyboard.press('Escape');
        if (await opener.getAttribute('aria-expanded') === 'true') await opener.click();
      }

      // The bar's own fields: focus + Tab, focus + Escape; a native select
      // opened and dismissed.
      for (const f of await barFields(page)) {
        const label = await f.getAttribute('aria-label');
        await f.focus();
        await page.keyboard.press('Tab');
        await expectClean(page, saves, `${label}: focus, Tab`);
        await f.focus();
        await page.keyboard.press('Escape');
        await expectClean(page, saves, `${label}: focus, Escape`);
        if (await f.evaluate((el) => el.tagName === 'SELECT')) {
          await f.click();
          await page.keyboard.press('Escape');
          await expectClean(page, saves, `${label}: opened, Escape`);
        }
      }
    });
  }

  for (const [label, typed, key] of [['Font size', '73', 'fontSize'], ['Rotation in degrees', '173', '_zoneRotation']] as const) {
    test(`${label} typed in the bar is one Undo step, and Ctrl/Cmd+S mid-typing saves it`, async ({ page }) => {
      const { saves } = await openBuilder(page, [zone('text-1', 'TEXT', 8, 10, { content: 'Welcome', fontSize: 40 }), zone('clock-1', 'CLOCK', 60, 50)]);
      await select(page, 'text-1');
      const f = bar(page).getByLabel(label, { exact: true });
      const was = await f.inputValue();
      // Select what is there and type over it, as an operator does (emptying
      // the font size shows the measured size again).
      await f.click();
      await page.keyboard.press('ControlOrMeta+a');
      await page.keyboard.type(typed);
      await page.keyboard.press('Tab');
      await expect(f).toHaveValue(typed);
      await undoButton(page).click();
      await expect(f, `${label}: one Undo brings back what was there`).toHaveValue(was);
      await expect(undoButton(page), `${label}: one Undo step only`).toBeDisabled();
      // Mid-typing save.
      await f.click();
      await page.keyboard.press('ControlOrMeta+a');
      await page.keyboard.type(typed);
      await expect(f).toBeFocused();
      await page.keyboard.press('ControlOrMeta+s');
      await expect.poll(() => saves.length, { timeout: 30_000 }).toBe(1);
      const zones = (saves[0].zones as Array<{ defaultConfig: Record<string, unknown> }>);
      expect(String(zones[0].defaultConfig[key])).toBe(typed);
    });
  }

  test('a web page address typed in its popover is saved by Ctrl/Cmd+S while still typing', async ({ page }) => {
    const { saves } = await openBuilder(page, [zone('w', 'WEBPAGE', 8, 10, {}), zone('clock-1', 'CLOCK', 60, 50)]);
    await select(page, 'w');
    await bar(page).getByRole('button', { name: 'Edit URL' }).click();
    const url = page.getByLabel('Page URL');
    await url.click();
    await page.keyboard.type('https://typed.example/page');
    await expect(page.getByText('Unsaved', { exact: true })).toHaveCount(1);
    await page.keyboard.press('ControlOrMeta+s');
    await expect.poll(() => saves.length, { timeout: 30_000 }).toBe(1);
    const zones = (saves[0].zones as Array<{ defaultConfig: Record<string, unknown> }>);
    expect(zones[0].defaultConfig.url).toBe('https://typed.example/page');
  });

  test('the Background "Solid color" typed is one Undo step, and looking at it writes nothing', async ({ page }) => {
    const { saves } = await openBuilder(page, [zone('text-1', 'TEXT', 8, 10, { content: 'Welcome' }), zone('clock-1', 'CLOCK', 60, 50)]);
    await page.getByRole('tab', { name: 'Background' }).click();
    await page.getByRole('button', { name: /Advanced/ }).click();
    const solid = page.getByLabel('Solid color (hex)');
    await solid.focus();
    await page.keyboard.press('Tab');
    await expectClean(page, saves, 'Solid color: focus, Tab');
    await solid.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('#3a7bd5');
    await page.keyboard.press('Tab');
    await expect(solid).toHaveValue('#3a7bd5');
    await undoButton(page).click();
    await expect(solid, 'one Undo brings back the saved colour').toHaveValue('#ffffff');
    await expect(undoButton(page), 'one Undo step only').toBeDisabled();
  });

  test('a countdown date typed in the bar\'s popover is saved by Ctrl/Cmd+S while still typing', async ({ page }) => {
    const { saves } = await openBuilder(page, [zone('w', 'COUNTDOWN', 8, 10, { targetDate: '2027-01-01' }), zone('clock-1', 'CLOCK', 60, 50)]);
    await select(page, 'w');
    await bar(page).getByRole('button', { name: 'Set target date' }).click();
    const date = page.getByRole('textbox', { name: 'Target date' });
    await date.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('2027-03-04');
    await expect(date).toBeFocused();
    await page.keyboard.press('ControlOrMeta+s');
    await expect.poll(() => saves.length, { timeout: 30_000 }).toBe(1);
    const zones = (saves[0].zones as Array<{ defaultConfig: Record<string, unknown> }>);
    expect(zones[0].defaultConfig.targetDate).toBe('2027-03-04');
  });

  // Records today's behaviour (unchanged by this work; a decision for the
  // owner, see the handoff): Escape closes the popover and discards what was
  // typed in it — nothing is written and the design is clean again.
  test('Escape in the web page address popover discards the typed address', async ({ page }) => {
    const { saves } = await openBuilder(page, [zone('w', 'WEBPAGE', 8, 10, {}), zone('clock-1', 'CLOCK', 60, 50)]);
    await select(page, 'w');
    const opener = bar(page).getByRole('button', { name: 'Edit URL' });
    await opener.click();
    const url = page.getByLabel('Page URL');
    await url.click();
    await page.keyboard.type('https://typed.example/page');
    await expect(page.getByText('Unsaved', { exact: true })).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(opener).toHaveAttribute('aria-expanded', 'false');
    await expectClean(page, saves, 'after Escape');
    await opener.click();
    await expect(page.getByLabel('Page URL')).toHaveValue('');
  });
});

