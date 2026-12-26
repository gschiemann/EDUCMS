/**
 * Reviews in a real browser (2026-12-26): a reviewer sees what they approve.
 *
 * A walk through a customer's second week found that the page listed file
 * names, six at most, and that approving could leave the screen black or put
 * up a file nobody had looked at. The jsdom suite pins the words; here is what
 * only a layout engine can answer, at the owner's window (1325×758) and on a
 * phone (390×844), in both engines:
 *
 *   1. every item is a whole picture, none cut, and none ends up under the
 *      box with the buttons;
 *   2. on a phone the list and the submission are two steps, and the
 *      browser's Back returns to the list;
 *   3. a notification from before the change opens the submission it is about;
 *   4. the queue of uploaded files is readable and tappable on a phone;
 *   5. a press decides what was under the pointer when it began: not the newer
 *      version that arrived meanwhile, not the file that moved up in the list.
 *
 * Every API call is intercepted. `REVIEWS_SHOTS=<dir>` also saves pictures.
 */
import { test, expect, type Page } from '@playwright/test';
import { E2E_ORIGIN } from './helpers/e2e-origin';

const PLACE = 'riverside-grill';
const SHOTS = process.env.REVIEWS_SHOTS;
const HOUR = 3_600_000;
const iso = (ago: number) => new Date(Date.now() - ago).toISOString();
const DESK = { width: 1325, height: 758 };
const PHONE = { width: 390, height: 844 };

/** `name-<w>x<h>.jpg`: the stand-in file server draws it in exactly that shape, with a red frame. */
const file = (name: string, status = 'PUBLISHED', over: Record<string, unknown> = {}) => ({
  id: name, originalName: name, fileUrl: `https://files.example.test/${name}`, mimeType: 'image/jpeg', status, fileSize: 2_400_000,
  createdAt: iso(5 * HOUR), uploadedBy: { email: 'leo.martinez@riverside-grill.example' }, folder: null, ...over,
});
const PHOTOS = [
  file('Mulled wine at the fireplace, evening, final version 2-1080x1920.jpg', 'PENDING_APPROVAL'),
  file('Hot chocolate-1920x1080.jpg', 'PENDING_APPROVAL'),
  file('Winter menu page 1-1080x1920.jpg'),
  file('Winter menu page 2-1080x1920.jpg'),
  file('Terrace in the snow-1600x1200.jpg'),
  file('Old price list-1920x1080.jpg', 'ARCHIVED'),
  file('Cocktail of the week-1080x1080.jpg'),
  file('Opening hours over the holidays-1920x1080.jpg'),
];
const item = (asset: unknown, i: number, over: Record<string, unknown> = {}) => ({
  id: `item-${i}`, playlistId: 'winter', assetId: null, asset, templateId: null, template: null, durationMs: 10_000, sequenceOrder: i,
  daysOfWeek: null, timeStart: null, timeEnd: null, ...over,
});
const TEMPLATE = {
  id: 'board', name: 'Winter specials board', orientation: 'LANDSCAPE', screenWidth: 1920, screenHeight: 1080, bgColor: '#7f1d1d', bgImage: null, bgGradient: null, scenes: [],
  zones: [{ id: 'z1', templateId: 'board', name: 'Title', widgetType: 'TEXT', x: 10, y: 35, width: 80, height: 30, zIndex: 1, sortOrder: 0, sceneId: null, touchAction: null, locked: false, defaultConfig: { content: 'Winter specials' } }],
};
const rule = (id: string, name: string, over: Record<string, unknown> = {}) => ({
  id, playlistId: 'winter', mode: 'replace', startTime: iso(HOUR), endTime: null, daysOfWeek: null, timeStart: null, timeEnd: null,
  screen: { id: name, name }, screenGroup: null, ...over,
});
const LEO = { id: 'leo', email: 'leo.martinez@riverside-grill.example' };
const NORA = { id: 'nora', email: 'nora@riverside-grill.example' };
const row = (id: string, name: string, over: Record<string, unknown> = {}) => ({
  id, tenantId: PLACE, submittedById: 'leo', submittedBy: LEO, status: 'PENDING', note: null, reviewerNote: null, notifyUserIds: [], assetIds: [],
  playlistIds: ['winter'], scheduleIds: ['r1'], playlistNames: [name], createdAt: iso(5 * HOUR), decidedAt: null, decidedById: null, decidedBy: null, ...over,
});
const LUNCH = { daysOfWeek: 'Mon,Tue,Wed,Thu,Fri', timeStart: '11:00', timeEnd: '14:00' };
const WINTER = row('winter-request', 'Winter drinks and specials', { note: 'New photos for the counter. The old price list can go, I think?' });
const DETAILS: Record<string, unknown> = {
  'winter-request': {
    ...WINTER, revision: 'rev-7', nothingToShowPlaylistIds: [], assets: [],
    playlists: [{ id: 'winter', name: 'Winter drinks and specials', template: null, items: [...PHOTOS.map((a, i) => item(a, i)), item(null, 8, { templateId: 'board', template: TEMPLATE })] }],
    schedules: [rule('r1', 'Counter', LUNCH), rule('r2', 'Bar left', LUNCH), rule('r3', 'Front window')],
  },
  'black-request': {
    ...row('black-request', 'Patio special'), revision: 'rev-1', nothingToShowPlaylistIds: ['winter'], assets: [],
    playlists: [{ id: 'winter', name: 'Patio special', template: null, items: [item(PHOTOS[5], 0)] }], schedules: [rule('r1', 'Counter')],
  },
  'autumn-request': {
    ...row('autumn-request', 'Autumn menu', { status: 'APPROVED', decidedAt: iso(30 * HOUR), decidedBy: NORA, reviewerNote: 'Lovely, thank you!' }), revision: 'rev-2',
    nothingToShowPlaylistIds: [], assets: [], playlists: [{ id: 'winter', name: 'Autumn menu', template: null, items: [item(PHOTOS[2], 0)] }], schedules: [rule('r1', 'Counter')],
  },
};
const ROWS = [WINTER, DETAILS['black-request'], DETAILS['autumn-request']] as Array<{ status: string }>;
/** The author took other photos while the reviewer was reading. */
const NEWER = {
  ...(DETAILS['winter-request'] as object), revision: 'rev-8',
  playlists: [{ id: 'winter', name: 'Winter drinks and specials', template: null, items: [item(file('Punch bowl-1920x1080.jpg', 'PENDING_APPROVAL'), 0), item(PHOTOS[2], 1)] }],
};
/** The playlist has a design of its own; its files are published as well. */
const DESIGN = {
  ...(DETAILS['winter-request'] as object),
  playlists: [{ id: 'winter', name: 'Winter drinks and specials', template: TEMPLATE, items: PHOTOS.slice(0, 3).map((a, i) => item(a, i)) }],
};

/** What the page sent when it decided. */
let decided: Array<{ path: string; body: any }> = [];
let refuse: { status: number; body: unknown } | null = null;
type Answer = { status?: number; body?: unknown };
/** For one test: path → another answer than the usual one, asked each time. It may wait. */
let instead: Record<string, () => Answer | Promise<Answer>> = {};
/** The files that wait by themselves. */
let queue = PHOTOS.slice(0, 2);

async function open(page: Page, role: string, path: string, size: { width: number; height: number }, locale = 'en') {
  decided = []; refuse = null; instead = {}; queue = PHOTOS.slice(0, 2);
  const user = { id: 'me', email: 'nora@riverside-grill.example', role, tenantId: PLACE };
  await page.setViewportSize(size);
  await page.context().addCookies([{ name: 'venueos_locale', value: locale, url: E2E_ORIGIN }]);
  await page.route('https://files.example.test/**', (route) => {
    const [, w, h] = /-(\d+)x(\d+)\.jpg/.exec(decodeURIComponent(route.request().url()))!;
    const s = Math.min(+w, +h) / 12;
    return route.fulfill({
      contentType: 'image/svg+xml',
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#fde68a"/><rect x="${s / 2}" y="${s / 2}" width="${+w - s}" height="${+h - s}" fill="none" stroke="#dc2626" stroke-width="${s}"/><circle cx="${+w / 2}" cy="${+h / 2}" r="${s * 2.5}" fill="#0f766e"/></svg>`,
    });
  });
  await page.route('**/api/v1/**', async (route) => {
    const headers = {
      'Access-Control-Allow-Origin': E2E_ORIGIN, 'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with', 'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
    };
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers, body: '' });
    const url = new URL(request.url());
    const p = url.pathname.replace(/^.*\/api\/v1/, '');
    let status = 200;
    let body: unknown = p.endsWith('s') ? [] : {};
    if (p === '/auth/me') body = user;
    if (p === '/tenants') body = { id: PLACE, name: 'Riverside Grill', slug: PLACE, vertical: 'RESTAURANT', emergencyStatus: 'INACTIVE' };
    if (p === '/tenants/accessible') body = [{ id: PLACE, name: 'Riverside Grill', slug: PLACE }];
    if (p === '/branding/me') body = { displayName: 'Riverside Grill', primaryColor: '#b91c1c' };
    if (p === '/audit' || p === '/audit/recent') body = p === '/audit' ? { items: [], total: 0, limit: 1, offset: 0 } : [];
    if (p === '/assets') body = PHOTOS;
    if (p === '/assets/pending') body = queue;
    if (p === '/submissions') body = url.searchParams.get('status') ? ROWS.filter((r) => r.status === url.searchParams.get('status')) : ROWS;
    if (p === '/notifications') {
      body = { items: [{ id: 'n1', kind: 'INFO', title: 'Your submission was approved', body: 'Lovely, thank you!', link: '/submissions/autumn-request', isRead: false, createdAt: iso(30 * HOUR) }], unreadCount: 1 };
    }
    const one = /^\/submissions\/([^/]+)(\/approve|\/reject)?$/.exec(p);
    if (one && one[2]) {
      decided.push({ path: p, body: request.postDataJSON() });
      if (refuse) { status = refuse.status; body = refuse.body; } else body = { ...(DETAILS[one[1]] as object), status: 'APPROVED', outcome: 'AT_ITS_TIMES' };
    } else if (one) { status = DETAILS[one[1]] ? 200 : 404; body = DETAILS[one[1]] ?? { message: 'Submission not found' }; }
    if (request.method() === 'PUT') {
      const id = decodeURIComponent(p.split('/')[2]);
      decided.push({ path: id, body: undefined });
      queue = queue.filter((f) => f.id !== id);
    }
    if (instead[p]) { const answer = await instead[p](); status = answer.status ?? 200; body = answer.body ?? {}; }
    return route.fulfill({ status, contentType: 'application/json', headers, body: JSON.stringify(body) });
  });
  await page.route('**/api/build-info', (route) => route.fulfill({ contentType: 'application/json', body: '{}' }));
  await page.addInitScript((u) => {
    localStorage.setItem('edu_cms_eula_accepted_v1.0', '1');
    const b64 = (v: unknown) => btoa(JSON.stringify(v)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
    sessionStorage.setItem('edu_cms_token', `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: u.id, tenantId: u.tenantId, role: u.role, exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`);
    sessionStorage.setItem('edu_cms_user', JSON.stringify(u));
  }, user);
  await page.goto(`/${PLACE}${path}`);
}

async function shot(page: Page, name: string, engine: string) {
  if (!SHOTS) return;
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/${name}-${engine}.png` });
}

/** Nothing on the page is wider than the window. */
const noSideways = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

/** The frame is the one thing that scrolls: nothing inside it has a scroll bar of its own. */
async function toTheEnd(page: Page) {
  const frame = page.locator('#main-content');
  await frame.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  expect(await page.getByTestId('review-decision').evaluate((box) => {
    let el = box.parentElement;
    while (el && el.scrollHeight - el.clientHeight <= 1) el = el.parentElement;
    return el?.id;
  })).toBe('main-content');
}

/** Nothing lies over the approve button: not the tab bar, not the round button that floats over the window's corner. */
const uncovered = async (page: Page) =>
  expect(await page.getByRole('button', { name: 'Approve & publish' }).evaluate((b) => {
    const r = b.getBoundingClientRect();
    return [0.02, 0.5, 0.98].every((x) => [0.1, 0.9].every((y) => b.contains(document.elementFromPoint(r.x + r.width * x, r.y + r.height * y))));
  })).toBe(true);

/** Every picture shows its whole file: it keeps the file's shape inside the tile. */
async function wholePictures(page: Page, testId: string, count: number) {
  const images = page.getByTestId(testId).locator('img');
  await expect(images).toHaveCount(count);
  await expect.poll(() => images.evaluateAll((all) => all.every((i) => (i as HTMLImageElement).complete && (i as HTMLImageElement).naturalWidth > 0))).toBe(true);
  expect(await images.evaluateAll((all) => all.map((i) => getComputedStyle(i).objectFit))).toEqual(Array(count).fill('contain'));
}

test.describe('at the desk', () => {
  test('a reviewer sees every item whole, where and when it plays, and approves that', async ({ page, browserName }) => {
    await open(page, 'SCHOOL_ADMIN', '/reviews', DESK);
    await expect(page.getByTestId('review-row')).toHaveCount(2);
    await expect(page.getByTestId('reviews-waiting-files')).toContainText('2 uploaded files are waiting');
    await page.getByTestId('review-row').first().click();
    await expect(page).toHaveURL(/\/reviews\?id=winter-request$/);

    await expect(page.getByTestId('review-picture')).toHaveCount(9);
    for (const line of await page.getByTestId('review-picture').all()) await line.scrollIntoViewIfNeeded();
    await wholePictures(page, 'review-picture', 8);
    await expect(page.getByTestId('review-places').getByRole('listitem')).toHaveText([
      'Counter and Bar left · Weekdays · 11:00 AM–2:00 PM', 'Front window · Always',
    ]);
    await noSideways(page);
    // The box with the buttons is in reach from the top, and hides nothing at the end.
    await page.locator('#main-content').evaluate((frame) => { frame.scrollTop = 0; });
    await expect(page.getByRole('heading', { level: 2, name: 'Winter drinks and specials' })).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('button', { name: 'Approve & publish' })).toBeInViewport({ ratio: 1 });
    await uncovered(page);
    await shot(page, 'desk-top', browserName);
    await toTheEnd(page);
    const last = (await page.getByTestId('review-picture').last().boundingBox())!;
    const box = (await page.getByTestId('review-decision').boundingBox())!;
    expect(last.y + last.height).toBeLessThanOrEqual(box.y);
    await shot(page, 'desk-end', browserName);

    await page.getByRole('button', { name: /^Open Hot chocolate/ }).click();
    const view = page.getByTestId('playlist-item-preview');
    await expect(view).toContainText('2 of 8');
    await shot(page, 'desk-full-size', browserName);
    await page.keyboard.press('ArrowRight');
    await expect(view).toContainText('3 of 8');
    await page.keyboard.press('Escape');
    await expect(view).toHaveCount(0);

    await page.getByLabel('Note to submitter (optional)').fill('Lovely');
    await page.getByRole('button', { name: 'Approve & publish' }).click();
    await expect(page.getByText('Approved. It plays on its screens at the chosen times.')).toBeVisible();
    await expect(page).toHaveURL(/\/reviews$/);
    expect(decided).toEqual([{ path: '/submissions/winter-request/approve', body: { reviewerNote: 'Lovely', revision: 'rev-7' } }]);
  });

  test('what would leave a screen black cannot be approved, and the page says why', async ({ page, browserName }) => {
    await open(page, 'SCHOOL_ADMIN', '/reviews?id=black-request', DESK);
    await expect(page.getByTestId('review-nothing-to-show')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Approve & publish' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Reject' })).toBeEnabled();
    await shot(page, 'desk-black', browserName);
  });

  test('an approval the server refuses keeps the note and says what to do', async ({ page, browserName }) => {
    await open(page, 'SCHOOL_ADMIN', '/reviews?id=winter-request', DESK);
    refuse = { status: 409, body: { code: 'SUBMISSION_CHANGED', message: 'x' } };
    await page.getByLabel('Note to submitter (optional)').fill('Lovely');
    await page.getByRole('button', { name: 'Approve & publish' }).click();
    await expect(page.getByTestId('review-decision').getByRole('alert')).toContainText('has changed since you opened it');
    await expect(page.getByLabel('Note to submitter (optional)')).toHaveValue('Lovely');
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
    await shot(page, 'desk-changed', browserName);
  });

  test('a design is shown with the files that are published behind it', async ({ page, browserName }) => {
    await open(page, 'SCHOOL_ADMIN', '/reviews', DESK);
    instead['/submissions/winter-request'] = () => ({ body: DESIGN });
    await page.goto(`/${PLACE}/reviews?id=winter-request`);
    await expect(page.getByText('The screens show this design, not the files below.')).toBeVisible();
    for (const photo of PHOTOS.slice(0, 3)) await expect(page.getByRole('button', { name: `Open ${photo.originalName}` })).toBeVisible();
    await shot(page, 'desk-design', browserName);
  });

  test('a list that cannot be loaded says so, and Try again loads it', async ({ page, browserName }) => {
    await open(page, 'SCHOOL_ADMIN', '/dashboard', DESK);
    let up = false;
    instead['/submissions'] = () => (up ? { body: ROWS.slice(0, 1) } : { status: 500, body: { message: 'x' } });
    await page.goto(`/${PLACE}/reviews`);
    await expect(page.getByText('This list could not be loaded.')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/^No .* submissions/)).toHaveCount(0);
    await shot(page, 'desk-list-failed', browserName);
    up = true;
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByTestId('review-row')).toHaveCount(1);
  });

  test('a newer version that arrives while the pointer is down on Approve is not approved', async ({ page, browserName }) => {
    await open(page, 'SCHOOL_ADMIN', '/reviews?id=winter-request', DESK);
    const approve = page.getByRole('button', { name: 'Approve & publish' });
    const note = page.getByLabel('Note to submitter (optional)');
    await note.fill('Lovely');
    // The screens are busy. Told so, the page reads the submission again; that answer waits here.
    let arrive!: () => void;
    const onItsWay = new Promise<void>((r) => { arrive = r; });
    instead['/submissions/winter-request'] = async () => { await onItsWay; return { body: NEWER }; };
    refuse = { status: 503, body: { code: 'SCHEDULE_TARGET_BUSY', message: 'x' } };
    await approve.click();
    await expect(page.getByTestId('review-decision').getByRole('alert')).toContainText('Someone else is changing these screens');
    refuse = null;

    // The reviewer presses again, and in the middle of the press the new version is there.
    await approve.hover();
    await page.mouse.down();
    arrive();
    const show = page.getByRole('button', { name: 'Show the new version' });
    const newPhoto = page.getByRole('button', { name: /^Open Punch bowl/ });
    await expect(show.or(newPhoto)).toBeVisible();
    await page.mouse.up();
    await page.waitForTimeout(700);
    expect(decided.map((d) => d.body.revision)).toEqual(['rev-7']);
    await expect(note).toHaveValue('Lovely');
    await expect(newPhoto).toHaveCount(0);
    await expect(show).toBeVisible();
    await shot(page, 'desk-newer', browserName);
    // Asked for, it is there, and only now it can be approved.
    await show.click();
    await expect(newPhoto).toBeVisible();
    await approve.click();
    await expect.poll(() => decided.map((d) => d.body.revision)).toEqual(['rev-7', 'rev-8']);
  });

  test('the second click of a double click does not decide the file that moved up', async ({ page }) => {
    await open(page, 'SCHOOL_ADMIN', '/dashboard', DESK);
    queue = ['One', 'Two', 'Three'].map((name) => file(`${name}-1920x1080.jpg`, 'PENDING_APPROVAL'));
    await page.goto(`/${PLACE}/assets/review`);
    const files = page.getByTestId('queued-file');
    await expect(files).toHaveCount(3);
    await files.first().getByRole('button', { name: 'Approve' }).hover();
    await page.mouse.down({ clickCount: 1 });
    await page.mouse.up({ clickCount: 1 });
    await expect(files).toHaveCount(2);
    // The next file's button is where the first one's was.
    await expect(files.first().locator('button:hover')).toHaveText('Approve');
    await expect(files.first().getByRole('button', { name: 'Approve' })).toBeEnabled();
    await page.mouse.down({ clickCount: 2 });
    await page.mouse.up({ clickCount: 2 });
    await page.waitForTimeout(700);
    expect(decided.map((d) => d.path)).toEqual(['One-1920x1080.jpg']);
  });

  test('a double click on the dashboard\'s own list approves one file as well', async ({ page }) => {
    await open(page, 'SCHOOL_ADMIN', '/dashboard', DESK);
    queue = ['One', 'Two', 'Three'].map((name) => file(`${name}-1920x1080.jpg`, 'PENDING_APPROVAL'));
    instead['/assets'] = () => ({ body: queue });
    await page.reload();
    const approve = page.locator('main').getByRole('button', { name: 'Approve', exact: true });
    await expect(approve).toHaveCount(3);
    await approve.first().hover();
    await page.mouse.down({ clickCount: 1 });
    await page.mouse.up({ clickCount: 1 });
    await expect(approve).toHaveCount(2);
    await expect(page.locator('button:hover')).toHaveText('Approve');
    await expect(approve.first()).toBeEnabled();
    await page.mouse.down({ clickCount: 2 });
    await page.mouse.up({ clickCount: 2 });
    await page.waitForTimeout(700);
    expect(decided.map((d) => d.path)).toEqual(['One-1920x1080.jpg']);
  });

  test('the dashboard leads to the files that wait, and names an Editor\'s submissions', async ({ page, browserName }) => {
    await open(page, 'SCHOOL_ADMIN', '/dashboard', DESK);
    await expect(page.locator(`main a[href="/${PLACE}/assets/review"]`).first()).toBeVisible();
    await expect(page.getByText('leo.martinez@riverside-grill.example').first()).toBeVisible();
    await shot(page, 'desk-dashboard-admin', browserName);
  });

  test('an Editor opens each of their submissions from the dashboard', async ({ page, browserName }) => {
    await open(page, 'CONTRIBUTOR', '/dashboard', DESK);
    const mine = page.locator(`main a[href="/${PLACE}/reviews?id=winter-request"]`);
    await mine.scrollIntoViewIfNeeded();
    await expect(mine).toContainText('Winter drinks and specials');
    await shot(page, 'desk-dashboard-editor', browserName);
    // An admin approves; an Editor is not offered a button that answers with an error.
    await expect(page.locator('main').getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0);
    await expect(page.locator(`main a[href="/${PLACE}/assets/review"]`)).toHaveCount(0);
    await mine.click();
    await expect(page.getByRole('heading', { level: 2, name: 'Winter drinks and specials' })).toBeVisible();
    await expect(page.getByTestId('review-decision')).toHaveCount(0);
    await shot(page, 'desk-editor', browserName);
  });
});

test.describe('on a phone', () => {
  test('the list and the submission are two steps; Back returns to the list', async ({ page, browserName }) => {
    await open(page, 'SCHOOL_ADMIN', '/reviews', PHONE);
    await expect(page.getByTestId('review-row').first()).toBeVisible();
    await noSideways(page);
    await shot(page, 'phone-list', browserName);
    await page.getByTestId('review-row').first().click();
    await expect(page.getByTestId('review-row').first()).toBeHidden();
    await expect(page.getByRole('heading', { level: 2, name: 'Winter drinks and specials' })).toBeInViewport({ ratio: 1 });
    await noSideways(page);
    await shot(page, 'phone-top', browserName);
    // The box takes its place after the pictures: it would cover half a phone.
    const approve = page.getByRole('button', { name: 'Approve & publish' });
    await expect(approve).not.toBeInViewport();
    await toTheEnd(page);
    for (const name of ['Approve & publish', 'Reject']) expect((await page.getByRole('button', { name }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    // …clear of the tab bar and of the round button that float over the window's end.
    await uncovered(page);
    await shot(page, 'phone-end', browserName);
    await page.goBack();
    await expect(page.getByTestId('review-row').first()).toBeVisible();
    await expect(page).toHaveURL(/\/reviews$/);
  });

  test('a notification from before the change opens the submission it is about', async ({ page, browserName }) => {
    await open(page, 'CONTRIBUTOR', '/notifications', PHONE);
    await page.getByTestId('notification-row').first().click();
    await expect(page).toHaveURL(new RegExp(`/${PLACE}/reviews\\?id=autumn-request$`));
    await expect(page.getByText(/^Approved by nora@riverside-grill\.example/)).toBeVisible();
    await expect(page.getByText('Reviewer note').locator('..')).toContainText('Lovely, thank you!');
    await expect(page.getByTestId('review-decision')).toHaveCount(0);
    await shot(page, 'phone-editor', browserName);
  });

  for (const locale of ['en', 'es', 'zh']) {
    test(`the queue of uploaded files is readable and tappable (${locale})`, async ({ page, browserName }) => {
      await open(page, 'SCHOOL_ADMIN', '/assets/review', PHONE, locale);
      const files = page.getByTestId('queued-file');
      await expect(files).toHaveCount(2);
      await noSideways(page);
      await wholePictures(page, 'queued-file', 2);
      const long = files.filter({ hasText: 'Mulled wine at the fireplace' });
      expect((await long.getByText(/^Mulled wine/).boundingBox())!.width).toBeGreaterThan(150);
      const [reject, approve] = [long.getByRole('button').nth(1), long.getByRole('button').nth(2)];
      const [a, b] = [(await reject.boundingBox())!, (await approve.boundingBox())!];
      expect(Math.min(a.height, b.height)).toBeGreaterThanOrEqual(44);
      expect(a.y).toBe(b.y);
      await shot(page, `phone-files-${locale}`, browserName);
      await long.getByRole('button').first().click();
      await expect(page.getByTestId('playlist-item-preview')).toBeVisible();
    });
  }
});
