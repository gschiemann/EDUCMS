/**
 * Add screens — the dialog that decides what a customer's screen plays.
 *
 * Driven through the real playlist workspace route in a real browser, every
 * API call answered here, in Chromium AND WebKit. A request the test holds is
 * released by the test itself; nothing is waited out with a delay.
 *
 * The rules each case proves (the steps are only one instance of each):
 *
 *  1. While ANY input of the "who plays there now" check is unknown — loading,
 *     failed, or failed again on retry — nothing that can replace is sent; the
 *     dialog says it is checking, offers Retry, and the submit cannot fire.
 *     Every replacing rule carries `confirmedDisplacedScheduleIds`: what is
 *     switched off, and nothing that was said to keep playing. A 409 from the
 *     server re-asks with the server's own list.
 *  2. Every way out (Cancel, the X, Escape, the backdrop, a successful add)
 *     leaves no selection and no search behind; the selection is always shown
 *     by name, including rows the search hides.
 *  3. The window a new screen gets is shown before submit and carries the
 *     whole campaign: start date, end date, days, hours. When the existing
 *     rules disagree the operator chooses — never a silent default. A campaign
 *     that begins later stops nothing before that, so it asks nothing.
 *  4. After a partial success each target shows its own result, counts stay
 *     true and a retry sends only what failed.
 *  5. While requests are pending the dialog stays, says so, cannot be
 *     dismissed, and announces the result to a screen reader.
 */
import { test, expect, type Page, type Route, type Request } from '@playwright/test';
import { E2E_ORIGIN } from './helpers/e2e-origin';

const SCHOOL_ID = 'e2e-school';
const ORIGIN = E2E_ORIGIN;
const CORS: Record<string, string> = {
  'Access-Control-Allow-Origin': ORIGIN,
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with',
};
const USER = { id: 'u1', email: 'e2e@example.com', role: 'SCHOOL_ADMIN', tenantId: SCHOOL_ID, canTriggerPanic: false };

const DAY = 86_400_000;
/** A campaign that ends three weeks out — local midnight, like the publish sheet writes. */
function localMidnight(offsetDays: number, endOfDay = false): string {
  const d = new Date(Date.now() + offsetDays * DAY);
  d.setHours(endOfDay ? 23 : 0, endOfDay ? 59 : 0, endOfDay ? 59 : 0, 0);
  return d.toISOString();
}
/** It began last week, or (`ahead`) begins next week. */
const RUNNING_SINCE = localMidnight(-7);
const CAMPAIGN_START = localMidnight(6);
const CAMPAIGN_END = localMidnight(22, true);

const PLAYLISTS = [
  {
    id: 'p1', name: 'Winter Campaign',
    items: [{ id: 'i1', durationMs: 10_000, asset: { id: 'a1', originalName: 'snow.jpg', mimeType: 'image/jpeg' } }],
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'p2', name: 'Morning Announcements',
    items: [{ id: 'i2', durationMs: 10_000, asset: { id: 'a2', originalName: 'news.jpg', mimeType: 'image/jpeg' } }],
    updatedAt: new Date().toISOString(),
  },
];
const SCREENS = [
  { id: 's1', name: 'Lobby', status: 'ONLINE', screenGroupId: null },
  { id: 's2', name: 'Studio', status: 'ONLINE', screenGroupId: null },
  { id: 's3', name: 'Gym', status: 'ONLINE', screenGroupId: null },
  { id: 's4', name: 'Office', status: 'ONLINE', screenGroupId: null },
];
/** Winter Campaign runs on the Gym, a dated weekday window; Morning Announcements plays always on Lobby and Studio. */
type Variant = 'agree' | 'differ' | 'ahead';
function schedules(variant: Variant = 'agree') {
  const startTime = variant === 'ahead' ? CAMPAIGN_START : RUNNING_SINCE;
  const rows: Array<Record<string, unknown>> = [
    { id: 'w1', playlistId: 'p1', screenId: 's3', screenGroupId: null, isActive: true, mode: 'replace', priority: 0,
      startTime, endTime: CAMPAIGN_END, daysOfWeek: 'Mon,Tue,Wed,Thu,Fri', timeStart: '08:00', timeEnd: '15:00' },
    { id: 'm1', playlistId: 'p2', screenId: 's1', screenGroupId: null, isActive: true, mode: 'replace', priority: 0,
      startTime: new Date(Date.now() - 30 * DAY).toISOString(), endTime: null, daysOfWeek: null, timeStart: null, timeEnd: null },
    { id: 'm2', playlistId: 'p2', screenId: 's2', screenGroupId: null, isActive: true, mode: 'replace', priority: 0,
      startTime: new Date(Date.now() - 30 * DAY).toISOString(), endTime: null, daysOfWeek: null, timeStart: null, timeEnd: null },
  ];
  if (variant === 'differ') {
    // A second Winter Campaign rule with other hours: there is no one window to copy.
    rows.push({ id: 'w2', playlistId: 'p1', screenId: 's4', screenGroupId: null, isActive: true, mode: 'replace', priority: 0,
      startTime, endTime: CAMPAIGN_END, daysOfWeek: 'Sat,Sun', timeStart: '10:00', timeEnd: '18:00' });
  }
  return rows;
}

type Held = { release: () => void };
/** One POST /schedules body, as the test reads it. */
type Body = Record<string, unknown> & {
  screenId?: string; mode?: string; isActive?: boolean; startTime?: string; endTime?: string;
  confirmedDisplacedScheduleIds?: string[];
};
interface Harness {
  posts: Body[];
  /** Release the held GET /schedules (option `holdSchedules`). */
  releaseSchedules: () => void;
  /** Make the next GET /schedules answers succeed (option `failSchedules`). */
  healSchedules: () => void;
  /** POSTs the server is still holding (option `holdPosts`), oldest first. */
  heldPosts: Held[];
}

interface Options {
  holdSchedules?: boolean;
  failSchedules?: boolean;
  variant?: Variant;
  holdPosts?: boolean;
  /** Decide the answer to one POST /schedules. Default: 201. */
  answerPost?: (body: Body, n: number) => { status: number; body: unknown };
}

async function openWorkspace(page: Page, opts: Options = {}): Promise<Harness> {
  const cors = (route: Route, fn: () => unknown) =>
    route.request().method() === 'OPTIONS' ? route.fulfill({ status: 204, headers: CORS, body: '' }) : fn();
  const json = (route: Route, body: unknown, status = 200) =>
    cors(route, () => route.fulfill({ status, contentType: 'application/json', headers: CORS, body: JSON.stringify(body) }));

  let releaseSchedules: () => void = () => {};
  const schedulesGate = new Promise<void>((res) => { releaseSchedules = res; });
  if (!opts.holdSchedules) releaseSchedules();
  let failing = !!opts.failSchedules;
  const harness: Harness = {
    posts: [],
    releaseSchedules: () => releaseSchedules(),
    healSchedules: () => { failing = false; },
    heldPosts: [],
  };

  await page.route(/http:\/\/api\.invalid\/.*/, (r) => cors(r, () => r.fulfill({ status: 204, headers: CORS, body: '' })));
  await page.route('**/api/v1/**', (r) => cors(r, () => r.fulfill({ status: 204, headers: CORS, body: '' })));
  await page.route('**/api/v1/auth/me', (r) => json(r, USER));
  await page.route('**/api/v1/tenants', (r) => json(r, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID, vertical: 'K12' }]));
  await page.route('**/api/v1/tenants/accessible', (r) => json(r, [{ id: SCHOOL_ID, name: 'E2E School', slug: SCHOOL_ID }]));
  await page.route('**/api/v1/branding/me', (r) => json(r, {}));
  await page.route('**/api/v1/screens', (r) => json(r, SCREENS));
  await page.route('**/api/v1/screen-groups', (r) => json(r, []));
  await page.route('**/api/v1/templates', (r) => json(r, []));
  await page.route('**/api/v1/assets**', (r) => json(r, []));
  await page.route('**/api/v1/playlists', (r) => json(r, PLAYLISTS));
  await page.route('**/api/v1/schedules', async (r: Route) => {
    const req: Request = r.request();
    if (req.method() === 'OPTIONS') return cors(r, () => r.fulfill({ status: 204, headers: CORS, body: '' }));
    if (req.method() === 'GET') {
      await schedulesGate;
      // 500, not 503: the client retries 502/503/504 itself (still "checking" — correct, but slow to reach Retry).
      if (failing) return json(r, { message: 'Internal error' }, 500);
      return json(r, schedules(opts.variant));
    }
    const body = JSON.parse(req.postData() || '{}') as Body;
    harness.posts.push(body);
    const n = harness.posts.length;
    if (opts.holdPosts) {
      await new Promise<void>((res) => { harness.heldPosts.push({ release: res }); });
    }
    const answer = opts.answerPost?.(body, n) ?? { status: 201, body: { id: `new-${n}`, ...body } };
    return json(r, answer.body, answer.status);
  });

  await page.addInitScript((user) => {
    try { localStorage.setItem('edu_cms_eula_accepted_v1.0', '1'); } catch { /* ignore */ }
    try {
      const b64 = (o: unknown) => btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
      const token = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: user.id, tenantId: user.tenantId, role: user.role, exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`;
      sessionStorage.setItem('edu_cms_token', token);
      sessionStorage.setItem('edu_cms_user', JSON.stringify(user));
    } catch { /* ignore */ }
  }, USER);

  await page.setViewportSize({ width: 1325, height: 900 });
  await page.goto(`/${SCHOOL_ID}/playlists/p1?tab=screens`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Add screens', exact: true }).waitFor({ state: 'visible', timeout: 90_000 });
  return harness;
}

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Add screens' });
const submitButton = (page: Page) => dialog(page).getByRole('button', { name: /^(Add|Retry)\b.*screen/ });
const screenCard = (page: Page, name: string) =>
  dialog(page).getByRole('button', { name: new RegExp(`^${name}\\b`) }).first();

/** The "one screen, two playlists" question. A windowed campaign over an always-on playlist asks "Keep … playing?". */
const conflictPrompt = (page: Page) => page.getByRole('dialog', { name: /Replace on \d+ screens?\?|Keep .* playing the rest of the time\?/ });
async function agree(page: Page) {
  await conflictPrompt(page).getByRole('button', { name: /^(Replace|Keep both|Keep them all)$/ }).click();
}

async function openDialog(page: Page, by: 'click' | 'keyboard' = 'click') {
  const button = page.getByRole('button', { name: 'Add screens', exact: true });
  await (by === 'keyboard' ? button.press('Enter') : button.click());
  await expect(dialog(page)).toBeVisible();
}

/** Let the page finish what one click started — two frames, no clock. */
async function settle(page: Page) {
  await page.evaluate(() => new Promise<void>((res) => requestAnimationFrame(() => requestAnimationFrame(() => res()))));
}

const replaceRules = (h: Harness) => h.posts.filter((b) => b.mode !== 'append' && b.isActive !== false);

test.describe('Add screens — nothing replaces while the schedules are unknown', () => {
  test('schedules still loading: no request is sent, it says it is checking, then asks once they arrive', async ({ page }) => {
    test.setTimeout(120_000);
    const h = await openWorkspace(page, { holdSchedules: true });
    await openDialog(page);
    await screenCard(page, 'Lobby').click();
    // The submit is not available while the check cannot run. A forced click
    // proves the control itself cannot fire, not just that it looks grey.
    await submitButton(page).click({ force: true });
    await settle(page);
    expect(replaceRules(h), 'a replacing rule went out while the schedules were still loading').toEqual([]);
    await expect(dialog(page).getByRole('status').filter({ hasText: /checking/i })).toBeVisible();
    await expect(submitButton(page)).toBeDisabled();

    h.releaseSchedules();
    await expect(submitButton(page)).toBeEnabled();
    await submitButton(page).click();
    await expect(conflictPrompt(page)).toBeVisible();
    await expect(conflictPrompt(page)).toContainText('Morning Announcements');
    expect(h.posts).toEqual([]);
    await agree(page);
    await expect.poll(() => h.posts.length).toBe(1);
    // "Keep both": the other playlist stays, so nothing is named as switched off.
    expect(h.posts[0]).toMatchObject({ screenId: 's1', playlistId: 'p1', confirmedDisplacedScheduleIds: [] });
  });

  test('schedules failed to load: nothing is sent, Retry is offered, and a retry that fails again still sends nothing', async ({ page }) => {
    test.setTimeout(120_000);
    const h = await openWorkspace(page, { failSchedules: true });
    await openDialog(page);
    await screenCard(page, 'Lobby').click();
    const retry = dialog(page).getByRole('button', { name: /retry/i }).first();
    await expect(retry).toBeVisible({ timeout: 30_000 });
    await submitButton(page).click({ force: true });
    await settle(page);
    expect(replaceRules(h), 'a replacing rule went out although the schedules failed to load').toEqual([]);
    await expect(submitButton(page)).toBeDisabled();

    // Retry, still failing: still nothing. It goes back to "checking" first —
    // waited for, so the next step reads the answer to THIS retry.
    const checking = dialog(page).getByRole('status').filter({ hasText: /checking/i });
    await retry.click();
    await expect(checking).toBeVisible();
    await expect(retry).toBeVisible({ timeout: 30_000 });
    await submitButton(page).click({ force: true });
    await settle(page);
    expect(replaceRules(h)).toEqual([]);

    h.healSchedules();
    await retry.click();
    await expect(submitButton(page)).toBeEnabled({ timeout: 30_000 });
    await submitButton(page).click();
    await expect(conflictPrompt(page)).toBeVisible();
    expect(h.posts).toEqual([]);
  });

  test('the server finds a rule the page did not show: it answers 409, the dialog asks again with that list, and resends only on yes', async ({ page }) => {
    test.setTimeout(120_000);
    const h = await openWorkspace(page, {
      answerPost: (body, n) => (n === 1
        ? { status: 409, body: { code: 'SCHEDULE_DISPLACEMENT_UNCONFIRMED', message: 'Conflict', displaced: [
          { id: 'late-1', playlistId: 'p9', playlistName: 'Late Lunch Menu', screenId: 's4', screenGroupId: null },
        ] } }
        : { status: 201, body: { id: `new-${n}`, ...body } }),
    });
    await openDialog(page);
    await screenCard(page, 'Office').click();
    await submitButton(page).click();
    // The page knew of no conflict, so the first request goes with an empty list…
    await expect.poll(() => h.posts.length).toBe(1);
    expect(h.posts[0].confirmedDisplacedScheduleIds).toEqual([]);
    // …and the server's answer is put to the operator before anything else is sent.
    const prompt = page.getByRole('dialog', { name: /Replace on 1 screen/ });
    await expect(prompt).toBeVisible();
    await expect(prompt).toContainText('Late Lunch Menu');
    expect(h.posts).toHaveLength(1);
    await prompt.getByRole('button', { name: 'Replace' }).click();
    await expect.poll(() => h.posts.length).toBe(2);
    expect(h.posts[1]).toMatchObject({ screenId: 's4', confirmedDisplacedScheduleIds: ['late-1'] });
    await expect(dialog(page)).toBeHidden();
  });
});

test.describe('Add screens — no hidden selection', () => {
  for (const exit of ['Cancel', 'the X', 'Escape', 'the backdrop'] as const) {
    test(`leaving with ${exit} forgets the search and the picks`, async ({ page }) => {
      test.setTimeout(120_000);
      const h = await openWorkspace(page);
      // By the keyboard: Safari gives a clicked button no focus to return.
      await openDialog(page, 'keyboard');
      const search = dialog(page).getByPlaceholder('Search individual screens…');
      await search.fill('Lobby');
      await screenCard(page, 'Lobby').click();
      if (exit === 'Cancel') await dialog(page).getByRole('button', { name: 'Cancel', exact: true }).click();
      else if (exit === 'the X') await dialog(page).getByRole('button', { name: 'Close', exact: true }).click();
      else if (exit === 'Escape') await page.keyboard.press('Escape');
      else await page.mouse.click(5, 5);
      await expect(dialog(page)).toBeHidden();
      // Focus goes back to the button that opened it (asserted at the end, so a
      // leaked selection is the first thing a failure shows).
      const focusedAfterClose = await page.evaluate(() => (document.activeElement as HTMLElement | null)?.innerText?.trim() ?? '');

      await openDialog(page);
      await expect(dialog(page).getByPlaceholder('Search individual screens…')).toHaveValue('');
      await dialog(page).getByPlaceholder('Search individual screens…').fill('Studio');
      await screenCard(page, 'Studio').click();
      await expect(submitButton(page)).toHaveText(/Add 1 screen$/);
      await submitButton(page).click();
      await expect(conflictPrompt(page)).toBeVisible();
      await agree(page);
      await expect.poll(() => h.posts.length).toBe(1);
      await settle(page);
      expect(h.posts.map((b) => b.screenId)).toEqual(['s2']);
      expect(focusedAfterClose).toBe('Add screens');
    });
  }

  test('the selection is listed by name even when the search hides the row', async ({ page }) => {
    test.setTimeout(120_000);
    await openWorkspace(page);
    await openDialog(page);
    await screenCard(page, 'Lobby').click();
    await screenCard(page, 'Office').click();
    await dialog(page).getByPlaceholder('Search individual screens…').fill('Studio');
    const picked = dialog(page).getByRole('list', { name: /selected/i });
    await expect(picked.getByRole('listitem')).toHaveText([/Lobby/, /Office/]);
    // Each picked row can be taken back out from the list itself.
    await picked.getByRole('button', { name: /Remove Lobby/ }).click();
    await expect(picked.getByRole('listitem')).toHaveText([/Office/]);
    await expect(submitButton(page)).toHaveText(/Add 1 screen$/);
  });

  test('a successful add leaves nothing picked for next time', async ({ page }) => {
    test.setTimeout(120_000);
    const h = await openWorkspace(page);
    await openDialog(page);
    await screenCard(page, 'Office').click();
    await submitButton(page).click();
    await expect(dialog(page)).toBeHidden();
    expect(h.posts).toHaveLength(1);
    await openDialog(page);
    await expect(dialog(page).getByRole('list', { name: /selected/i })).toHaveCount(0);
    await expect(submitButton(page)).toBeDisabled();
  });
});

test.describe('Add screens — the campaign window comes along', () => {
  test('the dates, days, hours and time zone are shown before submit and every one of them is sent', async ({ page }) => {
    test.setTimeout(120_000);
    const h = await openWorkspace(page, { variant: 'ahead' });
    await openDialog(page);
    await screenCard(page, 'Office').click();
    await screenCard(page, 'Lobby').click();
    const plan = dialog(page).getByTestId('add-screens-window');
    await expect(plan).toContainText(new Date(CAMPAIGN_START).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }));
    await expect(plan).toContainText(new Date(CAMPAIGN_END).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }));
    await expect(plan).toContainText(/Mon.*Fri/);
    await expect(plan).toContainText(/8:00/);
    await expect(plan).toContainText(/time zone/i);
    // Another playlist plays on the Lobby: it goes on until next week, so no question.
    await submitButton(page).click();
    await expect.poll(() => h.posts.length).toBe(2);
    await expect(dialog(page)).toBeHidden();
    expect(h.posts.map((b) => b.screenId).sort()).toEqual(['s1', 's4']);
    for (const sent of h.posts) {
      expect(sent).toMatchObject({ daysOfWeek: 'Mon,Tue,Wed,Thu,Fri', timeStart: '08:00', timeEnd: '15:00', confirmedDisplacedScheduleIds: [] });
      // A start in the future stays in the future, and the campaign still ends.
      expect(new Date(sent.startTime!).getTime()).toBe(new Date(CAMPAIGN_START).getTime());
      expect(new Date(sent.endTime!).getTime()).toBe(new Date(CAMPAIGN_END).getTime());
    }
  });

  test('when the existing rules disagree the operator must choose; nothing is sent until they do', async ({ page }) => {
    test.setTimeout(120_000);
    const h = await openWorkspace(page, { variant: 'differ' });
    await openDialog(page);
    await screenCard(page, 'Studio').click();
    const choice = dialog(page).getByRole('radiogroup');
    await expect(choice).toBeVisible();
    await expect(choice.getByRole('radio')).toHaveCount(3); // two windows + always on
    for (const r of await choice.getByRole('radio').all()) await expect(r).not.toBeChecked();
    await submitButton(page).click({ force: true });
    await settle(page);
    expect(h.posts).toEqual([]);
    await choice.getByRole('radio', { name: /Sat.*Sun/ }).check();
    await submitButton(page).click();
    await agree(page);
    await expect.poll(() => h.posts.length).toBe(1);
    expect(h.posts[0]).toMatchObject({ screenId: 's2', daysOfWeek: 'Sat,Sun', timeStart: '10:00', timeEnd: '18:00' });
    expect(new Date(h.posts[0].endTime!).getTime()).toBe(new Date(CAMPAIGN_END).getTime());
  });

  test('all the time over a playlist that plays all the time: it is replaced, and the request names it', async ({ page }) => {
    test.setTimeout(120_000);
    const h = await openWorkspace(page, { variant: 'differ' });
    await openDialog(page);
    await screenCard(page, 'Lobby').click();
    await dialog(page).getByRole('radiogroup').getByRole('radio').last().check(); // always on
    await submitButton(page).click();
    const prompt = page.getByRole('dialog', { name: 'Replace on 1 screen?' });
    await expect(prompt).toContainText('Morning Announcements');
    await prompt.getByRole('button', { name: 'Replace' }).click();
    await expect.poll(() => h.posts.length).toBe(1);
    expect(h.posts[0]).toMatchObject({ screenId: 's1', confirmedDisplacedScheduleIds: ['m1'] });
  });
});

test.describe('Add screens — honest partial results', () => {
  test('one target added and one failed: each says so, counts stay true, a retry sends only the failed one', async ({ page }) => {
    test.setTimeout(120_000);
    let officeAttempts = 0;
    const h = await openWorkspace(page, {
      answerPost: (body, n) => {
        if (body.screenId === 's4' && ++officeAttempts === 1) return { status: 500, body: { message: 'Database busy' } };
        return { status: 201, body: { id: `new-${n}`, ...body } };
      },
    });
    await openDialog(page);
    await screenCard(page, 'Lobby').click();
    await screenCard(page, 'Office').click();
    await expect(submitButton(page)).toHaveText(/Add 2 screens$/);
    await submitButton(page).click();
    await agree(page);
    await expect.poll(() => h.posts.length).toBe(2);

    const results = dialog(page).getByRole('list', { name: /selected/i });
    await expect(results.getByRole('listitem').filter({ hasText: 'Lobby' })).toContainText(/added/i);
    await expect(results.getByRole('listitem').filter({ hasText: 'Office' })).toContainText(/not added/i);
    await expect(submitButton(page)).toHaveText(/Retry 1 screen$/);
    await expect(dialog(page)).not.toContainText(/2 of 1/);

    await submitButton(page).click();
    await expect.poll(() => h.posts.length).toBe(3);
    await settle(page);
    expect(h.posts.map((b) => b.screenId)).toEqual(expect.arrayContaining(['s1', 's4']));
    expect(h.posts.filter((b) => b.screenId === 's1')).toHaveLength(1); // never posted twice
    expect(h.posts[2].screenId).toBe('s4');
    await expect(dialog(page)).toBeHidden();
  });
});

test.describe('Add screens — cannot be dismissed while it is still sending', () => {
  test('Cancel, Escape and the backdrop do nothing until the add finishes; the result is announced', async ({ page }) => {
    test.setTimeout(120_000);
    const h = await openWorkspace(page, { holdPosts: true });
    await openDialog(page);
    await screenCard(page, 'Office').click();
    await submitButton(page).click();
    await expect.poll(() => h.heldPosts.length).toBe(1);

    const live = dialog(page).locator('[aria-live]');
    await expect(live.first()).toContainText(/Adding 1 screen/);
    await expect(dialog(page).getByRole('button', { name: 'Cancel', exact: true })).toBeDisabled();
    await page.keyboard.press('Escape');
    await page.mouse.click(5, 5);
    await settle(page);
    await expect(dialog(page)).toBeVisible();

    h.heldPosts[0].release();
    await expect(page.locator('[aria-live]').filter({ hasText: /Added 1 screen/ })).toHaveCount(1);
    await expect(dialog(page)).toBeHidden();
  });
});
