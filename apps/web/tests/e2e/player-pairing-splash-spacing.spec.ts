import { test, expect, type Page, type Route } from '@playwright/test';

/**
 * PAIRING SPLASH — its spacing survives the production stylesheet.
 *
 * The build flattens Tailwind's cascade layers for Chromium 95 panels, which
 * leaves the reset (`margin:0; padding:0; border:0 solid`, transparent
 * buttons) at two IDs of specificity. The splash ships its own CSS in an
 * inline <style>; at plain class specificity every margin, padding and border
 * in it lost to that reset, so the instruction line sat on the code tiles and
 * the orientation choices read as one unspaced word.
 *
 * Only a real engine resolves the cascade, and only the production bundle
 * carries the flattened reset — which is what this suite serves. The values
 * below are the ones the splash CSS declares at 1920×1080.
 *
 * Harness rules as in player-poster-canvas.spec.ts (mocks keyed on the fake
 * screen, fake API base only).
 */

const FAKE_SCREEN_ID = 'test-screen-00000000spac';
const FAKE_FINGERPRINT = 'test-fp-splash-spacing';
const PAIRING_CODE = 'K7M4QX';

async function installMocks(page: Page) {
  const ok = (route: Route, body: unknown, status = 200) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route('**/api/v1/screens/register', (route) =>
    ok(route, { paired: false, screenId: FAKE_SCREEN_ID, pairingCode: PAIRING_CODE }));
  await page.route(`**/api/v1/screens/${FAKE_SCREEN_ID}/pairing-status*`, (route) => ok(route, { paired: false }));
  await page.route(`**/api/v1/screens/${FAKE_SCREEN_ID}/status`, (route) => ok(route, { ok: true }));
  await page.route('**/api/v1/emergency/status*', (route) => ok(route, { active: [] }));
  await page.route('**/api/v1/emergency/messages*', (route) => ok(route, { active: [] }));
  await page.route('**/api/v1/notifications/**', (route) => route.fulfill({ status: 204, body: '' }));
  await page.route('**/api/v1/player/latest-version-public', (route) => ok(route, {}));
  await page.route('**/api/v1/player/update-check', (route) => ok(route, { available: false }));
  await page.route('**/api/v1/realtime/time*', (route) => ok(route, { serverTime: Date.now() }));
}

const px = (v: string) => parseFloat(v) || 0;

/** Computed values of the rules that used to collapse. */
const measure = (page: Page) =>
  page.evaluate(() => {
    const cs = (sel: string) => {
      const el = document.querySelector(sel);
      return el ? getComputedStyle(el) : null;
    };
    const rect = (sel: string) => document.querySelector(sel)?.getBoundingClientRect() ?? null;
    const btns = Array.from(document.querySelectorAll('.kiosk-orient-btn'));
    return {
      btnPaddingTop: cs('.kiosk-orient-btn')?.paddingTop ?? '',
      btnPaddingLeft: cs('.kiosk-orient-btn')?.paddingLeft ?? '',
      secondBtnMarginLeft: btns[1] ? getComputedStyle(btns[1]).marginLeft : '',
      activeBtnBackground: cs('.kiosk-orient-btn-active')?.backgroundColor ?? '',
      pillPaddingTop: cs('.kiosk-orient-buttons')?.paddingTop ?? '',
      pillBorderTop: cs('.kiosk-orient-buttons')?.borderTopWidth ?? '',
      instructionsMarginBottom: cs('.kiosk-instructions')?.marginBottom ?? '',
      codeRowMarginBottom: cs('.kiosk-code-row')?.marginBottom ?? '',
      brandMarginBottom: cs('.kiosk-brand')?.marginBottom ?? '',
      stagePaddingTop: cs('.kiosk-stage')?.paddingTop ?? '',
      instructionsBottom: rect('.kiosk-instructions')?.bottom ?? 0,
      codeRowTop: rect('.kiosk-code-row')?.top ?? 0,
      stageOverflow: (() => {
        const s = document.querySelector('.kiosk-stage');
        return s ? s.scrollHeight - s.clientHeight : -1;
      })(),
    };
  });

test.describe('pairing splash — spacing', () => {
  test.use({ viewport: { width: 1920, height: 1080 } });

  test('margins, padding and borders are the ones the splash declares', async ({ page }) => {
    test.setTimeout(120_000);
    await installMocks(page);
    await page.goto(`/player?fp=${FAKE_FINGERPRINT}`);
    await expect(page.locator('.kiosk-code-row')).toBeVisible({ timeout: 60_000 });
    await expect(page.locator('.kiosk-orient-btn')).toHaveCount(3);

    const m = await measure(page);
    // .kiosk-orient-btn { padding: 8px 18px } and + sibling { margin-left: 8px }
    expect(m.btnPaddingTop).toBe('8px');
    expect(m.btnPaddingLeft).toBe('18px');
    expect(m.secondBtnMarginLeft).toBe('8px');
    // .kiosk-orient-buttons { padding: 4px; border: 1px solid … }
    expect(m.pillPaddingTop).toBe('4px');
    expect(m.pillBorderTop).toBe('1px');
    // The chosen orientation is a filled pill, not transparent text.
    expect(m.activeBtnBackground).toBe('rgb(99, 102, 241)');
    // clamp()ed block margins: non-zero, so the blocks no longer touch.
    expect(px(m.instructionsMarginBottom)).toBeGreaterThanOrEqual(20);
    expect(px(m.codeRowMarginBottom)).toBeGreaterThan(0);
    expect(px(m.brandMarginBottom)).toBeGreaterThan(0);
    expect(px(m.stagePaddingTop)).toBeGreaterThan(0);
    expect(m.codeRowTop - m.instructionsBottom).toBeGreaterThanOrEqual(20);
    // …and the restored spacing still fits the panel.
    expect(m.stageOverflow).toBeLessThanOrEqual(0);
  });
});
