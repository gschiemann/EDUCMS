/**
 * A customer's first day, against the REAL server. Nothing is mocked.
 *
 * Every spec in tests/e2e answers the API itself, so none of them can notice
 * that the server says something else. That is how the owner console went out
 * with "42 customers have not put anything on a screen yet" where there was one
 * (2026-12-26): each side was right about its own fixture.
 *
 *   scripts/rehearsal.sh all     build, start, walk, stop
 *
 * Runs on that private copy only, never against a deployed server: it creates a
 * customer, marks an invoice paid and pairs a screen.
 */
import { createHmac, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, expect, test, type Locator, type Page } from '@playwright/test';

type Person = { email: string; password: string; secret?: string };

const WEB = process.env.REHEARSAL_WEB || 'http://localhost:3210';
const STATE = process.env.REHEARSAL_STATE || '';
const saved = (name: string) => (existsSync(join(STATE, name)) ? readFileSync(join(STATE, name), 'utf8').trim() : '');
/** The seed's owner. Both files are made for this copy and leave with it. */
const owner: Person = { email: 'admin@springfield.edu', password: saved('owner-password'), secret: saved('owner-totp') || undefined };

/** The six digits of an authenticator app (RFC 6238, SHA-1, 30 s). */
function totp(secret: string, at = Date.now()): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bits = [...secret].map((c) => alphabet.indexOf(c).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)));
  const step = Buffer.alloc(8);
  step.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const mac = createHmac('sha1', key).update(step).digest();
  const at4 = mac[mac.length - 1] & 15;
  return String((mac.readUInt32BE(at4) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

const isInside = (page: Page) => !/^\/(login|claim-account)/.test(new URL(page.url()).pathname);
const keyOnPage = async (page: Page) => {
  const key = (await page.locator('body').innerText()).match(/\b((?:[A-Z2-7]{4} ?){6,16})(?=\s|$)/);
  expect(key, 'the page shows a key to type into the authenticator app').not.toBeNull();
  return key![1].replace(/\s/g, '');
};

/** Whatever second step the product asks for after the password, until the person is in. */
async function secondStep(page: Page, who: Person) {
  const enroll = page.locator('#mfa-enroll-code');
  const code = page.locator('input[autocomplete="one-time-code"]').first();
  await expect.poll(async () => isInside(page) || (await enroll.isVisible()) || (await code.isVisible()), { timeout: 30_000 }).toBe(true);
  if (isInside(page)) return;
  if (await enroll.isVisible()) {
    who.secret = await keyOnPage(page);
    await enroll.fill(totp(who.secret));
    await page.getByRole('button', { name: 'Finish sign-in' }).click();
    await page.getByRole('button', { name: /saved/i }).click();
  } else {
    // A code counts once. Right after another sign-in, the next half minute has a new one.
    for (let tries = 0; tries < 2 && !isInside(page); tries += 1) {
      if (tries) await page.waitForTimeout(30_500 - (Date.now() % 30_000));
      await code.fill(totp(who.secret!));
      const go = page.getByRole('button', { name: /verify|finish sign-in/i }).first();
      if (await go.isVisible()) await go.click().catch(() => {});
      await expect.poll(() => isInside(page), { timeout: 8_000 }).toBe(true).catch(() => {});
    }
  }
  await expect.poll(() => isInside(page), { timeout: 30_000 }).toBe(true);
}

/** Every "no" from the API, the file storage or the language files, and every script error. */
function watch(page: Page) {
  const wrong: string[] = [];
  page.on('pageerror', (e) => {
    // Safari's words for a request that was cut off because the page was left.
    if (!/due to access control checks/.test(String(e))) wrong.push(`script error: ${String(e).slice(0, 200)}`);
  });
  page.on('response', (r) => {
    // 429: this walk does in seconds what people do in half an hour.
    if (r.status() >= 400 && r.status() !== 429 && /\/(api\/v1|storage\/v1|locales)\//.test(r.url())) wrong.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`);
  });
  return wrong;
}

/** Press until it opens, as a person would, and say so when once was not enough. */
async function open(button: Locator, opens: Locator) {
  for (let press = 1; press <= 3; press += 1) {
    await button.click();
    if (await opens.waitFor({ timeout: 5_000 }).then(() => true, () => false)) {
      if (press > 1) console.log(`LOOK: ${button} opened only at press ${press}`);
      return;
    }
  }
  throw new Error(`${button} did not open ${opens}`);
}

/** Press the last button of the question on the page: the one that says yes. */
async function sayYes(page: Page) {
  const question = page.locator('[role=dialog], [role=alertdialog]').filter({ visible: true }).last();
  await question.getByRole('button').last().click();
  await expect(question).toHaveCount(0);
}

/** A small PNG no other picture on the page has the size of. */
const PHOTO = { name: 'walk-photo.png', width: 613, height: 347 };
async function makePhoto(page: Page): Promise<Buffer> {
  const url = await page.evaluate(({ width, height }) => {
    const c = Object.assign(document.createElement('canvas'), { width, height });
    const g = c.getContext('2d')!;
    g.fillStyle = '#b45309';
    g.fillRect(0, 0, width, height);
    g.fillStyle = '#fde68a';
    g.beginPath();
    g.arc(width / 2, height / 2, height / 3, 0, Math.PI * 2);
    g.fill();
    return c.toDataURL('image/png');
  }, PHOTO);
  return Buffer.from(url.split(',')[1], 'base64');
}

/** The pictures of the photo's size that have loaded, in any frame of the player page. */
async function photoOnGlass(glass: Page): Promise<string[]> {
  const found = await Promise.all(glass.frames().map((f) => f.evaluate(({ width, height }) =>
    [...document.images]
      .filter((i) => i.complete && i.naturalWidth === width && i.naturalHeight === height && i.getBoundingClientRect().width > 200)
      .map((i) => i.currentSrc), PHOTO).catch(() => [] as string[])));
  return found.flat();
}

/** How many customers the owner's first page says have nothing on a screen. */
async function notStarted(page: Page): Promise<number> {
  await page.goto('/super');
  await expect(page.getByText('Does anything need me?')).toBeVisible();
  const line = page.getByText(/customers? ha(s|ve) not put anything on a screen yet|every customer has/i).first();
  await expect(line).toBeVisible();
  return Number((await line.innerText()).match(/^(\d+)/)?.[1] ?? 0);
}

test('a customer’s first day, from "New customer" to a board on the glass', async ({ browser }) => {
  expect(['localhost', '127.0.0.1'], 'this walk changes data: only on this machine').toContain(new URL(WEB).hostname);
  expect(owner.password, 'start it with scripts/rehearsal.sh').not.toBe('');
  const stamp = Date.now().toString(36);
  const name = `Walk Bakery ${stamp}`;
  const customer: Person = { email: `baker-${stamp}@rehearsal.test`, password: `Wb!${randomBytes(12).toString('base64url')}7a` };

  const desk = await (await browser.newContext()).newPage();
  const shop = await (await browser.newContext()).newPage();
  let ownerErrors: string[] = [];
  let customerErrors: string[] = [];
  let link = '';
  let page = '';
  let before = 0;

  await test.step('the owner signs in', async () => {
    await desk.goto('/login');
    const password = desk.locator('input[type=password]');
    // The page is there before it listens: what is typed too early is lost.
    await expect(async () => {
      await desk.locator('#login-email').fill(owner.email);
      await desk.getByRole('button', { name: 'Continue', exact: true }).click();
      await expect(password).toBeVisible({ timeout: 5_000 });
    }).toPass({ timeout: 40_000 });
    await password.fill(owner.password);
    // Asked once on every new device.
    const terms = desk.getByRole('checkbox', { name: /I have read and agree/ });
    if (await terms.isVisible()) await terms.check();
    await desk.getByRole('button', { name: /^sign in$/i }).click();
    await secondStep(desk, owner);
    if (!owner.secret) {
      // Support access asks for two-step sign-in on the owner's own account.
      const home = new URL(desk.url()).pathname.split('/')[1];
      await desk.goto(`/${home}/account#sec-mfa`);
      await open(desk.getByRole('button', { name: 'Enable 2FA' }), desk.locator('#mfa-enable-password'));
      await desk.locator('#mfa-enable-password').fill(owner.password);
      await desk.getByRole('main').getByRole('button', { name: 'Continue', exact: true }).click();
      const code = desk.locator('input[autocomplete="one-time-code"], input[inputmode="numeric"]').first();
      await code.waitFor();
      owner.secret = await keyOnPage(desk);
      await code.fill(totp(owner.secret));
      await desk.getByRole('button', { name: /verify & turn on/i }).click();
      await desk.getByRole('button', { name: /saved/i }).click();
      writeFileSync(join(STATE, 'owner-totp'), owner.secret, { mode: 0o600 });
    }
    ownerErrors = watch(desk);
  });

  await test.step('creates the customer', async () => {
    const was = await notStarted(desk);
    await desk.goto('/super/customers/new');
    await desk.getByLabel('Organization name').fill(name);
    await desk.getByLabel('Industry').selectOption({ label: 'Restaurant' });
    await desk.getByLabel('Screen licenses').fill('3');
    await desk.getByRole('button', { name: 'Create customer' }).click();
    const done = desk.getByTestId('customer-created');
    link = await done.locator('input').first().inputValue();
    expect(link).toMatch(/\/claim-account\//);
    page = (await done.locator('a[href^="/super/customers/"]').first().getAttribute('href'))!;
    before = await notStarted(desk);
    expect(before, 'a customer without a screen is one more that has not started').toBe(was + 1);
  });

  await test.step('invoices them and marks 12 months as paid', async () => {
    await desk.goto(page);
    await desk.getByLabel(/^Invoice #/).fill(`W-${stamp}`);
    await desk.getByLabel(/^Amount \(USD\)/).fill('720');
    await desk.getByRole('button', { name: 'Add invoice' }).click();
    await desk.getByRole('button', { name: /^Paid . 12 months$/ }).click();
    await sayYes(desk);
    const inAYear = new Date().getFullYear() + 1;
    await expect(desk.getByText(new RegExp(`^Paid through .*${inAYear}`))).toBeVisible();
  });

  await test.step('the customer sets up their sign-in from the link', async () => {
    await shop.goto(new URL(link).pathname);
    await open(shop.getByRole('button', { name: 'Get started' }), shop.locator('#setup-email'));
    await shop.locator('#setup-email').fill(customer.email);
    await shop.locator('#setup-confirm-email').fill(customer.email);
    await shop.locator('#setup-password').fill(customer.password);
    await shop.locator('#setup-confirm').fill(customer.password);
    await shop.getByRole('button', { name: 'Save and continue' }).click();
    await shop.locator('#mfa-enroll-code').waitFor();
    await secondStep(shop, customer);
    const terms = shop.getByTestId('terms-gate');
    await terms.getByTestId('terms-gate-checkbox').check();
    await terms.locator('button[type=submit]').click();
    await expect(terms).toHaveCount(0);
    await expect(shop.getByText('Getting started').filter({ visible: true }).first()).toBeVisible();
    customerErrors = watch(shop);
  });

  const tv = await chromium.launch();
  try {
    const glass = await (await tv.newContext({ viewport: { width: 1280, height: 720 }, baseURL: WEB })).newPage();
    const onGlass = async () => (await Promise.all(glass.frames().map((f) => f.evaluate(() => document.body?.innerText ?? '').catch(() => '')))).join('\n');
    const home = new URL(shop.url()).pathname.split('/')[1];

    await test.step('pairs a screen', async () => {
      await glass.goto('/player');
      const shown = /enter the code below\s+((?:[A-Z0-9]\s+){6})/i;
      await expect.poll(onGlass, { timeout: 40_000 }).toMatch(shown);
      const code = (await onGlass()).match(shown)![1].replace(/\s/g, '');
      await shop.goto(`/${home}/screens`);
      await open(shop.getByRole('button', { name: 'Pair screen', exact: true }).first(), shop.locator('#pair-code-input'));
      await shop.locator('#pair-code-input').fill(code);
      await shop.locator('#pair-name-input').fill('Counter');
      await shop.getByRole('dialog').getByRole('button', { name: 'Pair Screen', exact: true }).click();
      await expect(shop.getByText('Counter', { exact: true }).first()).toBeVisible();
      await expect.poll(onGlass, { timeout: 30_000 }).toContain('Screen Paired Successfully');
    });

    await test.step('a photo: uploads it, makes a playlist of it, sees it on the screen, takes it off', async () => {
      await shop.goto(`/${home}/assets`);
      const photo = await makePhoto(shop);
      await expect(shop.getByRole('button', { name: /upload|add/i }).first()).toBeVisible();
      await shop.locator('input[type=file]').first().setInputFiles({ name: PHOTO.name, mimeType: 'image/png', buffer: photo });
      // The card in the library, not the line in the list of uploads.
      const card = shop.getByRole('button', { name: `View details for ${PHOTO.name}` }).first();
      await expect(card).toBeVisible({ timeout: 40_000 });
      const make = shop.getByRole('button', { name: 'Create playlist', exact: true });
      await open(card, make);
      await make.click();

      const wizard = shop.getByRole('dialog', { name: 'Create new playlist' });
      await wizard.getByRole('textbox').first().fill('Walk photo');
      const next = wizard.getByRole('button', { name: /Next/ });
      await next.click(); // the photo is already chosen
      await next.click();
      await wizard.getByText('Counter', { exact: true }).first().click();
      await next.click(); // when: now
      await next.click();
      await wizard.getByRole('button', { name: /^create playlist$/i }).click();
      await expect(wizard).toHaveCount(0);

      // THAT picture: its own file, loaded whole at its own size, filling the screen.
      await expect.poll(() => photoOnGlass(glass), { message: 'the photo is on the glass', timeout: 60_000 })
        .toEqual(expect.arrayContaining([expect.stringMatching(/\/storage\/v1\/object\/public\/assets\//)]));
      await glass.screenshot({ path: 'test-results/real-photo-on-glass.png' });

      await shop.goto(`/${home}/playlists`);
      const stop = shop.getByRole('button', { name: 'Stop playing on Counter' });
      await open(shop.getByRole('button', { name: /Counter/ }).first(), stop);
      await stop.click();
      await sayYes(shop);
      await expect.poll(async () => (await photoOnGlass(glass)).length, { message: 'the photo has left the glass', timeout: 60_000 }).toBe(0);
    });

    await test.step('puts the first board on it', async () => {
      await shop.goto(`/${home}/dashboard`);
      const board = shop.locator('a[href*="/templates/builder/"]').first();
      await shop.goto((await board.getAttribute('href'))!);
      const dialog = shop.getByRole('dialog').last();
      await open(shop.locator('[data-put-on-screen="true"]').first(), dialog);
      await dialog.getByText('Counter').first().click();
      await dialog.getByRole('button', { name: 'Add 1 screen' }).click();
      const words = async () => {
        const text = (await onGlass()).replace(/\s+/g, ' ').trim();
        return /Waiting for a schedule|Loading content|Paired Successfully/.test(text) ? 0 : text.length;
      };
      await expect.poll(words, { message: 'the board’s words are on the glass', timeout: 60_000 }).toBeGreaterThan(60);
    });
  } finally {
    await tv.close();
  }

  await test.step('the owner’s first page follows, and a second location is not a new customer', async () => {
    expect(await notStarted(desk)).toBe(before - 1);
    const home = new URL(shop.url()).pathname.split('/')[1];
    await shop.goto(`/${home}/settings/locations`);
    await open(shop.getByRole('button', { name: 'Add a location' }).first(), shop.getByLabel('Location name'));
    await shop.getByLabel('Location name').fill(`${name} East`);
    await shop.getByRole('button', { name: 'Create location' }).click();
    await expect(shop.getByText(`${name} East`).first()).toBeVisible();
    // It said 42 once, where one customer had 41 locations.
    expect(await notStarted(desk)).toBe(before - 1);
    // The next step goes on from the customer's dashboard.
    await shop.goto(`/${home}/dashboard`);
  });

  await test.step('the customer reads it in Spanish, and goes back', async () => {
    const me = shop.getByTitle(customer.email);
    const spanish = shop.getByRole('link', { name: 'Medios', exact: true });
    await me.click();
    await shop.getByRole('button', { name: 'Español' }).click();
    await expect(spanish.first()).toBeVisible();
    await me.click();
    await shop.getByRole('button', { name: 'English' }).click();
    await expect(shop.getByRole('link', { name: 'Assets', exact: true }).first()).toBeVisible();
    await expect(spanish).toHaveCount(0);
  });

  await test.step('support comes in only with the customer’s yes, and leaves again', async () => {
    await desk.goto(`${page}#customer-access`);
    await expect(desk.getByRole('button', { name: 'Open their dashboard' })).toHaveCount(0);
    await desk.getByLabel(/^Reason/).fill('Help with the first menu');
    await desk.getByRole('button', { name: 'Send request' }).click();
    await expect(desk.getByText(/waiting for the customer/)).toBeVisible();
    await shop.reload();
    await shop.getByRole('link', { name: 'Review', exact: true }).click();
    await shop.getByRole('button', { name: 'Approve', exact: true }).click();
    await expect(shop.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0);
    await desk.reload();
    await desk.getByRole('button', { name: 'Open their dashboard' }).click();
    await expect(desk.getByText(`You are in ${name} as VenueOS support`)).toBeVisible();
    await desk.getByRole('button', { name: 'Leave' }).click();
    await expect(desk).toHaveURL(new RegExp(`${page}`));
  });

  expect(ownerErrors, 'the owner met no error').toEqual([]);
  expect(customerErrors, 'the customer met no error').toEqual([]);
});
