import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

function boards(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    if (entry.name.startsWith('_')) return [];
    const file = path.join(dir, entry.name);
    return entry.isDirectory() ? boards(file) : entry.name.endsWith('.html') ? [file] : [];
  });
}

// Discover the full corpus so new template families cannot silently miss the
// media companion. Run each real board with its original apply/POS/kiosk shim.

// Pixel ratio 1 in every engine (2026-10-18). Desktop Safari is
// deviceScaleFactor 2, and Linux CI's WebKit paints these 4K boards in
// software: 4x Chromium's pixels for the same sweep. Measured on the same
// commit, WebKit, one worker (PR #107): holiday boards 8.4 s -> 2.1 s a test,
// and the first-attempt timeouts that hit 2-3 holiday boards in every recent
// run (the 5 s wait for `educms-media-ready` ran out behind the first paint)
// went 1 -> 0. What this spec checks — the companion announces its slots and
// applies rotation and fit — is computed style, the same at any pixel ratio.
// Chromium was already at 1.
test.use({ deviceScaleFactor: 1 });
const corpus = ['templates', 'holiday-templates'].flatMap(directory => {
  const root = path.resolve(__dirname, '../../public', directory);
  return boards(root).map(file => `/${directory}/${path.relative(root, file).split(path.sep).join('/')}`);
});
for (const url of corpus) {
  test(`packaged media controls load and apply: ${url}`, async ({ page, baseURL }) => {
    await page.route(/^https?:\/\//, route => new URL(route.request().url()).origin === new URL(baseURL!).origin ? route.continue() : route.abort());
    await page.addInitScript(() => {
      const state = window as unknown as { boardMediaSlots?: { key: string; kind: string }[] };
      addEventListener('message', event => {
        // Fitness's source runtime also announces this type without slots.
        // Only the editor capability payload describes editable media.
        if (event.data?.type === 'educms-media-ready' && Array.isArray(event.data.slots)) state.boardMediaSlots = event.data.slots;
      });
    });
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => page.evaluate(() => (window as unknown as { boardMediaSlots?: unknown }).boardMediaSlots)).toBeDefined();
    const key = await page.evaluate(() => (window as unknown as { boardMediaSlots: { key: string }[] }).boardMediaSlots[0]?.key);
    if (!key) return; // A board with no media still advertises its empty capability list.
    const replacement = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="coral"/></svg>';
    const read = () => page.evaluate(key => {
      const nodes = document.querySelectorAll<HTMLElement>('[data-imgslot],[data-posterslot],[data-img],[data-widget="image-slot"],[data-videoslot]');
      const slot = Array.from(nodes).find(el => (el.getAttribute('data-videoslot') || el.getAttribute('data-imgslot') || el.getAttribute('data-posterslot') || el.getAttribute('data-slot') || el.getAttribute('data-img')) === key);
      if (!slot) return null;
      const image = slot.matches('img,video') ? slot : slot.querySelector<HTMLElement>('img,video');
      // A turn is drawn on the picture — the media element, or the layer that
      // paints a background slot's picture — never on the slot (the frame).
      const layer = slot.querySelector<HTMLElement>(':scope > [data-educms-turned-picture] > div');
      const picture = layer || image;
      // (An <img>/<video> that IS the slot carries the picture's turn; its frame is its own box, held by its clip-path.)
      const self = slot.matches('img,video');
      return { frameTurned: self ? !/polygon\(/.test(slot.style.getPropertyValue('clip-path')) && slot.style.transform.includes('rotate(') : slot.style.transform.includes('rotate('), turned: !!picture && /rotate\(35deg\)/.test(picture.style.transform),
        fit: (image ? getComputedStyle(image).objectFit : getComputedStyle(slot).backgroundSize).split(',')[0].trim() };
    }, key);
    // The fit applies (read before a turn, which draws the media element stretched to the fitted box).
    await page.evaluate(({ key, replacement }) => window.postMessage({ type: 'educms-overrides',
      img: { [key]: replacement }, mediaStyles: { [key]: { fit: 'contain' } } }, '*'), { key, replacement });
    await expect.poll(read).toEqual({ frameTurned: false, turned: false, fit: 'contain' });
    await page.evaluate(({ key, replacement }) => window.postMessage({ type: 'educms-overrides',
      img: { [key]: replacement }, mediaStyles: { [key]: { rotation: 35, fit: 'contain' } } }, '*'), { key, replacement });
    await expect.poll(async () => { const r = await read(); return r && { frameTurned: r.frameTurned, turned: r.turned }; }).toEqual({ frameTurned: false, turned: true });
  });
}
