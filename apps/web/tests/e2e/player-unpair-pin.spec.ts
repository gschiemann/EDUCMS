import { test, expect, type Page, type Route } from '@playwright/test';
import { bootMockPlayer, ok, playerIds, playerManifest } from './helpers/mock-player';

/**
 * THE ON-SCREEN UNPAIR — the warning, the PIN, and the no-PIN default
 * (2026-12-05; apps/web/src/app/player/CLAUDE.md rule 19, apps/player/CLAUDE.md rule 15).
 *
 * Driven with the remote's keys only (arrows, OK = Enter, Back = Escape or
 * the APK's `edu-show-stop-overlay`) on chromium AND webkit:
 *  1. the question says plainly that the screen stops receiving emergency
 *     alerts;
 *  2. NO PIN SET: the server refuses (`SCREEN_UNPAIR_PIN_NOT_SET`) — nothing
 *     is torn down, the credential stays, and a one-answer notice says to
 *     unpair from the dashboard: parked on OK, visibly; Back closes it and the
 *     remote is back on "Unpair device";
 *  3. NO PIN SET, OFFLINE: refused too (a local-only teardown would drop the
 *     screen off the alert channel) — the notice says the server cannot be
 *     reached;
 *  4. A PIN SET: the keypad opens parked on "1", visibly; a D-pad walk moves
 *     the highlight and OK presses keys; Back escapes the keypad with no
 *     request and the remote is back on "Unpair device"; a wrong PIN is
 *     refused and says so; the right PIN unpairs, carried in the body.
 *
 * Harness rules (player rule 14) as in player-unpair-confirm.spec.ts: the
 * shared mock player, mocks keyed on state, and the hydration gate before
 * any key.
 */

test.use({ serviceWorkers: 'block' });

const SLIDES = 'img[data-slide-id]';
const paused = (page: Page) => page.getByRole('heading', { name: 'Playback Paused' });
const resume = (page: Page) => page.getByRole('button', { name: /Resume/ });
const question = (page: Page) => page.getByRole('alertdialog', { name: 'Unpair this screen?' });
const notice = (page: Page) => page.getByRole('alertdialog', { name: 'Unpair from the dashboard' });
const unpairLink = (page: Page) => page.getByRole('button', { name: 'Unpair device' });
const pad = (page: Page) => page.getByRole('dialog', { name: 'Enter the screen PIN' });
const padKey = (page: Page, key: string) => page.locator(`[data-edu-unpair-pin] [data-pin-key="${key}"]`);
const waitForMount = (page: Page) => expect(page.locator('html[data-edu-booted="1"]')).toHaveCount(1, { timeout: 30_000 });
const storedToken = (page: Page) => page.evaluate(() => localStorage.getItem('edu_device_token'));

/** Tab walk to an attribute (WebKit walks buttons with Option+Tab, like Safari). */
async function walkTo(page: Page, browserName: string, attr: string) {
  const step = `${browserName === 'webkit' ? 'Alt+' : ''}Tab`;
  const there = () => page.evaluate((a) => !!document.activeElement?.hasAttribute(a), attr);
  for (let i = 0; i < 12 && !(await there()); i++) await page.keyboard.press(step);
  expect(await there(), `remote focus never reached [${attr}]`).toBe(true);
}

type UnpairCall = { body: string | null };
type Answer = (route: Route, call: UnpairCall) => Promise<void>;

async function boot(page: Page, tag: string, answer: Answer, manifestExtra: Record<string, unknown> = {}) {
  const id = playerIds(tag);
  const manifest = { ...playerManifest(id.screenId, 'images'), ...manifestExtra };
  const calls: UnpairCall[] = [];
  await bootMockPlayer(page, {
    tag,
    kind: 'images',
    manifest: manifest as ReturnType<typeof playerManifest>,
    extraRoutes: async (p) => {
      await p.route('**/api/v1/screens/unpair/**', async (route) => {
        const call = { body: route.request().postData() };
        calls.push(call);
        await answer(route, call);
      });
    },
  });
  await waitForMount(page);
  await expect(page.locator(SLIDES)).toHaveCount(3, { timeout: 30_000 });
  await page.keyboard.press('Escape');
  await expect(paused(page)).toBeVisible({ timeout: 5_000 });
  await expect(resume(page)).toBeFocused();
  return { id, calls };
}

/** Menu → "Unpair device" → the question → ArrowRight to "Unpair" → OK. */
async function confirmUnpair(page: Page, browserName: string, shot?: string) {
  await walkTo(page, browserName, 'data-edu-unpair');
  await page.keyboard.press('Enter');
  await expect(question(page)).toBeVisible();
  // 1. The warning, plainly.
  await expect(question(page)).toContainText('This screen will stop receiving emergency alerts and stop showing your content.');
  if (shot) await page.screenshot({ path: test.info().outputPath(shot), animations: 'disabled' });
  await page.keyboard.press('ArrowRight');
  await expect(question(page).getByRole('button', { name: 'Unpair', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(question(page)).toHaveCount(0);
}

const outline = (page: Page, sel: ReturnType<Page['locator']>) => sel.evaluate((el) => getComputedStyle(el).outlineStyle);

test('1 + 2. the question warns about alerts; with NO PIN set the server refuses, nothing is torn down, and the notice is remote-operable', async ({ page, browserName }) => {
  test.setTimeout(120_000);
  const { calls, id } = await boot(page, 'unpair-notset', (route) =>
    ok(route, { code: 'SCREEN_UNPAIR_PIN_NOT_SET', message: 'This screen can only be unpaired from the dashboard.' }, 403),
  );
  await confirmUnpair(page, browserName, 'unpair-question-warning.png');

  await expect(notice(page)).toBeVisible({ timeout: 10_000 });
  await expect(notice(page)).toContainText('still receives emergency alerts');
  // Parked on its one answer, visibly.
  const okBtn = notice(page).getByRole('button', { name: 'OK' });
  await expect(okBtn).toBeFocused();
  await expect(okBtn).toHaveAttribute('data-remote-parked', 'true');
  expect(await outline(page, okBtn)).toBe('solid');
  await page.screenshot({ path: test.info().outputPath('unpair-notice-not-set.png'), animations: 'disabled' });

  // One request, no body (no PIN), and the screen is still paired.
  expect(calls).toHaveLength(1);
  expect(calls[0].body).toBeNull();
  expect(await storedToken(page)).toBe(id.deviceToken);

  // The arrows have nowhere to go; Back closes ONLY the notice.
  await page.keyboard.press('ArrowRight');
  await expect(okBtn).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(notice(page)).toHaveCount(0);
  await expect(paused(page)).toBeVisible();
  await expect(unpairLink(page)).toBeFocused();

  // Back to playback: still the same paired screen.
  await resume(page).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator(SLIDES)).toHaveCount(3);
  expect(await storedToken(page)).toBe(id.deviceToken);
});

test('2b. the notice also closes with OK and with the APK Back event', async ({ page, browserName }) => {
  test.setTimeout(120_000);
  await boot(page, 'unpair-notset-ok', (route) => ok(route, { code: 'SCREEN_UNPAIR_PIN_NOT_SET' }, 403));
  await confirmUnpair(page, browserName);
  await expect(notice(page)).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press('Enter');
  await expect(notice(page)).toHaveCount(0);
  await expect(unpairLink(page)).toBeFocused();
  await confirmUnpair(page, browserName);
  await expect(notice(page)).toBeVisible({ timeout: 10_000 });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('edu-show-stop-overlay')));
  await expect(notice(page)).toHaveCount(0);
  await expect(paused(page)).toBeVisible();
});

test('3. NO PIN set and OFFLINE: refused, the credential stays, the notice says the server cannot be reached', async ({ page, browserName }) => {
  test.setTimeout(120_000);
  const { id } = await boot(page, 'unpair-offline', (route) => route.abort('internetdisconnected'));
  await confirmUnpair(page, browserName);
  await expect(notice(page)).toBeVisible({ timeout: 10_000 });
  await expect(notice(page)).toContainText('Cannot reach the server');
  await expect(notice(page).getByRole('button', { name: 'OK' })).toBeFocused();
  expect(await storedToken(page)).toBe(id.deviceToken);
  await page.keyboard.press('Escape');
  await expect(notice(page)).toHaveCount(0);
  await expect(unpairLink(page)).toBeFocused();
});

test('4. a PIN set: the keypad is a D-pad surface, Back escapes it, a wrong PIN is refused, the right one unpairs', async ({ page, browserName }) => {
  test.setTimeout(150_000);
  const PIN = '2580';
  const { calls } = await boot(
    page,
    'unpair-pin',
    (route, call) => {
      let pin: unknown = null;
      try { pin = JSON.parse(call.body || '{}').pin; } catch { /* no body */ }
      if (pin === PIN) return ok(route, { ok: true, screenId: 'x', newPairingCode: 'ABC123' });
      if (pin === undefined || pin === null) return ok(route, { code: 'SCREEN_UNPAIR_PIN_REQUIRED' }, 403);
      return ok(route, { code: 'SCREEN_UNPAIR_PIN_WRONG', attemptsLeft: 4 }, 403);
    },
    { unpairPinRequired: true },
  );

  // The keypad opens BEFORE any request, parked on "1", visibly.
  await confirmUnpair(page, browserName);
  await expect(pad(page)).toBeVisible();
  expect(calls).toHaveLength(0);
  await expect(padKey(page, '1')).toBeFocused();
  await expect(padKey(page, '1')).toHaveAttribute('data-remote-parked', 'true');
  expect(await outline(page, padKey(page, '1'))).not.toBe('none');
  await page.screenshot({ path: test.info().outputPath('unpair-pin-pad.png'), animations: 'disabled' });

  // D-pad walk: right → "2", down → "5", down → "8", down → "0"; OK presses each.
  await page.keyboard.press('ArrowRight');
  await expect(padKey(page, '2')).toHaveAttribute('data-remote-parked', 'true');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await expect(padKey(page, '5')).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await expect(padKey(page, '0')).toHaveAttribute('data-remote-parked', 'true');
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-edu-unpair-pin-dots]')).toHaveText('●●●●');

  // Back escapes — even with a PIN typed — and nothing was sent.
  await page.keyboard.press('Escape');
  await expect(pad(page)).toHaveCount(0);
  await expect(paused(page)).toBeVisible();
  await expect(unpairLink(page)).toBeFocused();
  expect(calls).toHaveLength(0);

  // A wrong PIN, typed: refused, and the pad says so.
  await confirmUnpair(page, browserName);
  await expect(pad(page)).toBeVisible();
  await page.keyboard.type('1111');
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-edu-unpair-pin-message="wrong"]')).toBeVisible({ timeout: 10_000 });
  expect(calls).toHaveLength(1);
  expect(JSON.parse(calls[0].body || '{}')).toEqual({ pin: '1111' });

  // The right PIN, typed: the server says yes, the pad closes, the screen unpairs.
  await page.keyboard.type(PIN);
  await page.keyboard.press('Enter');
  await expect.poll(() => calls.length, { timeout: 10_000 }).toBe(2);
  expect(JSON.parse(calls[1].body || '{}')).toEqual({ pin: PIN });
  await expect(pad(page)).toHaveCount(0);
  await expect(paused(page)).toHaveCount(0, { timeout: 10_000 });
});
