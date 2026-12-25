import { test, expect, type Locator, type Page, type Route } from '@playwright/test';
import { E2E_ORIGIN } from './helpers/e2e-origin';
import fs from 'node:fs';
import path from 'node:path';
import { resolveCarouselFit } from '../../src/components/widgets/carousel-fit';

/**
 * The Image Carousel in the template builder, through the real builder route
 * with a mocked API (harness copied from builder-media-editing.spec.ts):
 *
 *  - owner-reported bug: the bottom bar's "Replace image" stored the new file
 *    under `assetUrl` while the carousel kept playing its `urls` list;
 *  - owner-reported bug: the bar's Fit, the Properties "Image fit" and the
 *    drawn picture each read a different key with a different fallback;
 *  - owner-reported bug: the bar's file chooser opened below the visible
 *    screen (a fixed overlay inside the transformed bottom bar).
 */
const ORIGIN = E2E_ORIGIN;
test.use({ deviceScaleFactor: 1 });
const CORS = {
  'Access-Control-Allow-Origin': ORIGIN,
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with',
};
const media = ['landscape', 'portrait', 'square'].map(name => ({ id: name, mimeType: 'image/png', originalName: `${name}.png`, fileUrl: `${ORIGIN}/test-media/${name}.png` }));
const url = (name: 'landscape' | 'portrait' | 'square') => `${ORIGIN}/test-media/${name}.png`;
type Cfg = Record<string, unknown>;
type TestZone = Record<string, unknown> & { defaultConfig: Cfg };

function carousel(defaultConfig: Cfg): TestZone {
  return { id: 'carousel', name: 'Photos', widgetType: 'IMAGE_CAROUSEL', x: 10, y: 10, width: 80, height: 80, zIndex: 1, sortOrder: 0, defaultConfig };
}

async function openEditor(page: Page, zones: TestZone[], viewport = { width: 1440, height: 1000 }) {
  let template: Record<string, unknown> & { zones: TestZone[] } = {
    id: 'carousel-editor', name: 'Carousel design', tenantId: 'e2e-school', isSystem: false,
    screenWidth: 1920, screenHeight: 1080, bgColor: '#ffffff', scenes: [], zones,
  };
  await page.setViewportSize(viewport);
  await page.route((u) => !/^(localhost|127\.0\.0\.1|api\.invalid)$/.test(u.hostname), (route) => route.abort());
  await page.addInitScript(() => { if (window === window.top) localStorage.setItem('edu_cms_eula_accepted_v1.0', '1'); });
  await page.route('**/test-media/**', route => {
    const name = new URL(route.request().url()).pathname.split('/').pop()!;
    return route.fulfill({ contentType: 'image/png', body: fs.readFileSync(path.join(__dirname, 'fixtures', `editor-${name}`)) });
  });
  const json = (route: Route, body: unknown) => route.fulfill({ contentType: 'application/json', headers: CORS, body: JSON.stringify(body) });
  await page.route(/(?:http:\/\/api\.invalid\/|\/api\/v1\/)/, route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const endpoint = new URL(route.request().url()).pathname.replace('/api/v1', '');
    // Save is one request (…/document: settings + layout); …/zones is the older-API fallback.
    if (endpoint === '/templates/carousel-editor/document' && route.request().method() === 'PUT') {
      const { zones: sent, ...settings } = route.request().postDataJSON();
      template = { ...template, ...settings, zones: sent.map((z: TestZone, i: number) => ({ ...z, id: `saved-${i}` })) };
      return json(route, template);
    }
    if (endpoint === '/templates/carousel-editor/zones' && route.request().method() === 'PUT') {
      template = { ...template, zones: route.request().postDataJSON().zones.map((z: TestZone, i: number) => ({ ...z, id: `saved-${i}` })) };
      return json(route, template);
    }
    if (endpoint === '/templates/carousel-editor' && route.request().method() === 'PUT') template = { ...template, ...route.request().postDataJSON() };
    if (endpoint === '/auth/me') return json(route, { id: 'editor-user', email: 'editor@example.com', role: 'SCHOOL_ADMIN', tenantId: 'e2e-school', canTriggerPanic: false });
    if (endpoint === '/auth/csrf') return json(route, { token: 'e2e-csrf' });
    if (endpoint.startsWith('/templates/carousel-editor')) return json(route, template);
    if (endpoint === '/tenants' || endpoint === '/tenants/accessible') return json(route, [{ id: 'e2e-school', name: 'Example venue', slug: 'e2e-school', vertical: 'CORPORATE' }]);
    if (endpoint === '/branding/me') return json(route, {});
    if (endpoint.startsWith('/assets')) return json(route, media);
    return json(route, []);
  });
  await page.goto('/e2e-school/templates/builder/carousel-editor', { waitUntil: 'domcontentloaded' });
  await editorReady(page);
  return { saved: () => template };
}

/** The builder has mounted: the bottom bar shows (it auto-selects the sole
 *  zone). Not the Widgets tab — narrow, zoomed layouts fold the rail away. */
async function editorReady(page: Page) {
  await expect(page.locator('[data-builder-bottom-bar]')).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('[data-builder-bottom-bar]').getByRole('button', { name: 'Replace image', exact: true })).toBeVisible({ timeout: 30_000 });
}

async function reloadEditor(page: Page) {
  await page.reload({ waitUntil: 'domcontentloaded' });
  await editorReady(page);
}

async function save(page: Page) {
  await page.getByRole('button', { name: /^Save$/ }).click();
}

const bar = (page: Page) => page.locator('[data-builder-bottom-bar]');
const canvasPhoto = (page: Page) => page.locator('[data-zone-id] [data-native-image-carousel] img:not([aria-hidden="true"])');
const fitOf = (img: Locator) => img.evaluate(el => getComputedStyle(el).objectFit);

async function openPreview(page: Page) {
  await page.getByRole('button', { name: 'Open fullscreen preview at native resolution', exact: true }).click();
  const preview = page.getByRole('dialog', { name: /^Preview:/ });
  await expect(preview).toBeVisible();
  return preview;
}

/** Bug 1 is about WHAT is stored, not where the chooser sits (bug 3): click the
 *  library entry without a pointer so this test fails only for bug 1. */
async function pickInLibrary(page: Page, name: string) {
  const dialog = page.getByRole('dialog').filter({ hasText: 'Pick an image' });
  await expect(dialog).toHaveCount(1);
  await dialog.getByRole('button', { name: `${name}.png`, exact: true }).evaluate(el => (el as HTMLElement).click());
  await expect(dialog).toHaveCount(0);
}

test.describe('owner-reported bug: carousel Replace image keeps playing the old photo', () => {
  test('one photo: Replace image swaps that photo; timing kept; shows after reload, in Preview', async ({ page }) => {
    test.setTimeout(120_000);
    const state = await openEditor(page, [carousel({ urls: [url('portrait')], intervalSec: 7, intervalMs: 7000, transition: 'slide' })]);
    await expect(canvasPhoto(page)).toHaveAttribute('src', /portrait\.png/);
    await bar(page).getByRole('button', { name: 'Replace image', exact: true }).click();
    await pickInLibrary(page, 'landscape');
    await expect(canvasPhoto(page)).toHaveAttribute('src', /landscape\.png/);
    await save(page);
    await expect.poll(() => state.saved().zones[0]?.defaultConfig?.urls).toEqual([url('landscape')]);
    expect(state.saved().zones[0].defaultConfig).toMatchObject({ intervalSec: 7, intervalMs: 7000, transition: 'slide' });
    await reloadEditor(page);
    await expect(canvasPhoto(page)).toHaveAttribute('src', /landscape\.png/);
    const preview = await openPreview(page);
    await expect(preview.locator('[data-native-image-carousel] img:not([aria-hidden="true"])')).toHaveAttribute('src', /landscape\.png/);
  });

  test('several photos: the editor asks which one, replaces only it, keeps the order', async ({ page }) => {
    test.setTimeout(120_000);
    const state = await openEditor(page, [carousel({ urls: [url('portrait'), url('square')], intervalSec: 4, intervalMs: 4000, photos: [{ url: url('portrait'), caption: 'First' }, { url: url('square'), caption: 'Second' }] })]);
    // By the keyboard, here and where the focus is asked about below: Safari gives a clicked button no focus to return.
    await bar(page).getByRole('button', { name: 'Replace image', exact: true }).press('Enter');
    const which = page.getByRole('dialog', { name: 'Which photo do you want to replace?' });
    await expect(which).toBeVisible();
    await expect(which).toBeInViewport({ ratio: 1 });
    await which.getByRole('button', { name: 'Photo 2 of 2', exact: true }).click();
    await pickInLibrary(page, 'landscape');
    await expect(bar(page).getByRole('button', { name: 'Replace image', exact: true })).toBeFocused();
    await save(page);
    await expect.poll(() => state.saved().zones[0]?.defaultConfig?.urls).toEqual([url('portrait'), url('landscape')]);
    expect(state.saved().zones[0].defaultConfig).toMatchObject({
      intervalSec: 4, intervalMs: 4000,
      photos: [{ url: url('portrait'), caption: 'First' }, { url: url('landscape'), caption: 'Second' }],
    });
  });
});

test.describe('owner-reported bug: carousel fit disagrees between the bar, Properties and the screen', () => {
  const barFit = (page: Page) => bar(page).getByRole('button', { name: /^Fit: / });
  const panelFit = (page: Page) => page.getByLabel('Image fit', { exact: true });

  test('cover, then the bar to contain: the whole portrait shows everywhere, including after reload', async ({ page }) => {
    test.setTimeout(120_000);
    const state = await openEditor(page, [carousel({ urls: [url('portrait')], fitMode: 'cover' })]);
    await expect(barFit(page)).toHaveAccessibleName(/^Fit: cover/);
    await barFit(page).click();
    await expect(barFit(page)).toHaveAccessibleName(/^Fit: contain/);
    await expect.poll(() => fitOf(canvasPhoto(page))).toBe('contain');
    await expect(panelFit(page)).toHaveValue('contain');
    await save(page);
    await expect.poll(() => state.saved().zones[0]?.defaultConfig?.fitMode).toBe('contain');
    await reloadEditor(page);
    await expect.poll(() => fitOf(canvasPhoto(page))).toBe('contain');
    await expect(barFit(page)).toHaveAccessibleName(/^Fit: contain/);
    await expect(panelFit(page)).toHaveValue('contain');
    const preview = await openPreview(page);
    await expect.poll(() => fitOf(preview.locator('[data-native-image-carousel] img:not([aria-hidden="true"])'))).toBe('contain');
  });

  test('Properties set to contain: the bar follows', async ({ page }) => {
    await openEditor(page, [carousel({ urls: [url('portrait')], fitMode: 'cover' })]);
    await panelFit(page).selectOption('contain');
    await expect.poll(() => fitOf(canvasPhoto(page))).toBe('contain');
    await expect(barFit(page)).toHaveAccessibleName(/^Fit: contain/);
  });

  test('no explicit fit: both controls report what the screen draws (contain)', async ({ page }) => {
    await openEditor(page, [carousel({ urls: [url('portrait')] })]);
    await expect.poll(() => fitOf(canvasPhoto(page))).toBe('contain');
    await expect(barFit(page)).toHaveAccessibleName(/^Fit: contain/);
    await expect(panelFit(page)).toHaveValue('contain');
  });

  test('a board stored as stretch: the picture stays stretched and both controls say so, not "Fill (crop)"', async ({ page }) => {
    await openEditor(page, [carousel({ urls: [url('portrait')], fitMode: 'stretch' })]);
    await expect.poll(() => fitOf(canvasPhoto(page))).toBe('fill');
    await expect(barFit(page)).toHaveAccessibleName(/^Fit: fill/);
    await expect(panelFit(page)).toHaveValue('fill');
    await expect(panelFit(page).locator('option:checked')).toHaveText('Stretch to the frame');
    // Opening it changed nothing.
    await expect(page.getByRole('button', { name: /^Save$/ })).toBeDisabled();
  });

  test('a board saved by the old bar (objectFit + fit, no fitMode): the picture does not change, both controls report it, and Fit then really applies', async ({ page }) => {
    await openEditor(page, [carousel({ urls: [url('portrait')], objectFit: 'cover', fit: 'cover' })]);
    // No renderer ever drew those keys: the screen has been showing contain.
    await expect.poll(() => fitOf(canvasPhoto(page))).toBe('contain');
    await expect(barFit(page)).toHaveAccessibleName(/^Fit: contain/);
    await expect(panelFit(page)).toHaveValue('contain');
    await barFit(page).click();
    await expect.poll(() => fitOf(canvasPhoto(page))).toBe('cover');
    await expect(barFit(page)).toHaveAccessibleName(/^Fit: cover/);
    await expect(panelFit(page)).toHaveValue('cover');
  });
});

test.describe('the shared fit reader changes no pixel on a screen already running', () => {
  /**
   * Before there was a shared reader the renderer handed
   * `fitMode === 'stretch' ? 'fill' : fitMode || 'contain'` to `object-fit` as
   * an inline style. This asks the REAL engine what it draws for that, value
   * by value (set the way React sets an inline style), and requires the reader
   * to answer the same — including for values no editor ever wrote.
   */
  const STORED: unknown[] = [
    undefined, null, '', 0, false,
    'contain', 'cover', 'fill', 'none', 'scale-down', 'stretch',
    'Cover', 'CONTAIN', ' cover ', 'Scale-Down', 'Stretch',
    'bogus', 'crop', 'fit', 'auto', 'inherit', 'initial', 'unset', 'cover !important', 'contain cover', '   ',
    42, true, 1,
  ];
  test('for every stored value the reader equals what the engine drew before', async ({ page }) => {
    await page.setContent('<div style="width:200px;height:100px"><img id="probe" style="width:100%;height:100%"></div>');
    const drawn = await page.evaluate((stored) => stored.map((value) => {
      const handed = value === 'stretch' ? 'fill' : (value || 'contain');
      const img = document.getElementById('probe') as HTMLImageElement;
      img.style.objectFit = '';
      // React's inline-style rules: a boolean or empty value sets nothing, a
      // number on a non-unitless property gets "px", anything else is trimmed text.
      if (typeof handed === 'number') img.style.objectFit = `${handed}px`;
      else if (typeof handed === 'string') img.style.objectFit = handed.trim();
      return getComputedStyle(img).objectFit;
    }), STORED.map((v) => (v === undefined ? null : v)));
    const read = STORED.map((value) => resolveCarouselFit({ fitMode: value }));
    expect(read).toEqual(drawn);
    // Not vacuous: the engine really distinguishes the values.
    expect(new Set(drawn)).toEqual(new Set(['contain', 'cover', 'fill', 'none', 'scale-down']));
  });
});

test.describe('owner-reported bug: carousel file chooser opens below the visible screen', () => {
  for (const viewport of [{ width: 1440, height: 1000 }, { width: 1024, height: 768 }, { width: 1280, height: 720 }]) {
    test(`chooser is inside the viewport at ${viewport.width}x${viewport.height}; Escape closes it and focus returns`, async ({ page }) => {
      await openEditor(page, [carousel({ urls: [url('portrait')] })], viewport);
      const replace = bar(page).getByRole('button', { name: 'Replace image', exact: true });
      await replace.press('Enter');
      const dialog = page.getByRole('dialog').filter({ hasText: 'Pick an image' });
      await expect(dialog).toBeVisible();
      const panel = dialog.locator(':scope > div').first();
      const box = await panel.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.y).toBeGreaterThanOrEqual(0);
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height + 1);
      expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width + 1);
      expect(box!.height).toBeGreaterThan(200);
      for (const control of [dialog.getByRole('button', { name: 'Close', exact: true }), dialog.getByRole('button', { name: 'landscape.png', exact: true })]) {
        await expect(control).toBeInViewport({ ratio: 1 });
      }
      const search = dialog.getByRole('searchbox').or(dialog.getByRole('textbox')).first();
      await expect(search).toBeInViewport({ ratio: 1 });
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(replace).toBeFocused();
    });
  }

  test('an ordinary pointer click on the first library photo replaces the photo', async ({ page }) => {
    const state = await openEditor(page, [carousel({ urls: [url('portrait')] })]);
    await bar(page).getByRole('button', { name: 'Replace image', exact: true }).press('Enter');
    const dialog = page.getByRole('dialog').filter({ hasText: 'Pick an image' });
    await dialog.getByRole('button', { name: 'landscape.png', exact: true }).click({ timeout: 10_000 });
    await expect(dialog).toHaveCount(0);
    await expect(bar(page).getByRole('button', { name: 'Replace image', exact: true })).toBeFocused();
    await save(page);
    await expect.poll(() => state.saved().zones[0]?.defaultConfig?.urls).toEqual([url('landscape')]);
  });
});
