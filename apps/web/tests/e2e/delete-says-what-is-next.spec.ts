/**
 * Deleting says what plays on the screens next (2026-12-26).
 *
 * Deleting a playlist put playlists back that had been replaced weeks before,
 * and deleting the only photo of a playlist took its schedule along; neither
 * dialog said so. The server works it out (removal-preview.spec.ts); here the
 * operator reads it before the red button, and both dialogs have to stay inside
 * the window with their longest text, on the desk and on a phone.
 */
import { test, expect, type Locator, type Page, type Route, type TestInfo } from '@playwright/test';
import { E2E_ORIGIN } from './helpers/e2e-origin';

const TENANT = 'e2e-school';
const USER = { id: 'u1', email: 'e2e@example.com', role: 'SCHOOL_ADMIN', tenantId: TENANT, canTriggerPanic: false };
const CORS: Record<string, string> = {
  'Access-Control-Allow-Origin': E2E_ORIGIN,
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with',
};
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64');

const photo = (id: string, name: string) => ({
  id, tenantId: TENANT, originalName: name, mimeType: 'image/png', fileSize: 1000, status: 'PUBLISHED',
  fileUrl: 'https://files.example.test/image.png', createdAt: '2026-10-01T10:00:00Z', folderId: null,
});
const PHOTOS = [photo('a1', 'Pancakes.png'), photo('a2', 'Soup.png')];
const PLAYLIST = {
  id: 'p1', name: 'Lunch loop', updatedAt: '2026-10-01T10:00:00Z', createdBy: { id: 'u1', email: USER.email },
  items: [{ id: 'i1', durationMs: 30_000, asset: { ...PHOTOS[1] } }],
};
const SCREENS = ['Counter left', 'Counter right'].map((name, i) => ({
  id: `s${i + 1}`, name, status: 'ONLINE', screenGroupId: null, renderHealth: 'OK', lastRenderedAt: new Date().toISOString(),
}));
const SINCE = '2026-10-01T10:00:00Z';
const SCHEDULES = SCREENS.map((s, i) => ({ id: `r${i}`, playlistId: 'p1', screenId: s.id, screenGroupId: null, isActive: true, startTime: SINCE }));

const ALL_DAY = { startTime: SINCE, endTime: null, daysOfWeek: null, timeStart: null, timeEnd: null };
const MORNING = { ...ALL_DAY, timeStart: '06:00', timeEnd: '10:00' };
const LONG = 'A playlist whose name somebody made much longer than any line can hold';

const PLAYLIST_REMOVAL = {
  places: [
    { name: 'Counter right', next: 'nothing' },
    { name: 'Dining room', next: 'back', screens: 2, empty: 1 },
    { name: 'Counter left', next: 'back', playlist: 'Happy hour', when: ALL_DAY },
  ],
  more: 0,
  copies: 0,
};
const LONGEST_PLAYLIST_REMOVAL = {
  places: [
    { name: 'Entrance hall, north side, second floor', next: 'nothing' },
    { name: 'Dining room', next: 'back', screens: 12, empty: 3, playlist: LONG, when: MORNING },
    { name: 'Counter left', next: 'limited', playlist: LONG, others: 0, when: { ...MORNING, daysOfWeek: 'Mon,Tue,Wed,Thu,Fri' } },
    { name: 'Counter right', next: 'limited', playlist: LONG, others: 3 },
    { name: 'Drive-through', next: 'back', playlist: LONG, when: { ...MORNING, endTime: '2099-12-31T22:00:00Z' } },
  ],
  more: 7,
  copies: 12,
};
const FILE_REMOVAL = {
  playlists: [{ name: 'Breakfast', schedules: [{ place: 'Counter left', when: MORNING }], more: 0 }],
  morePlaylists: 0,
  places: [{ name: 'Counter left', next: 'back', playlist: 'Red poster', when: ALL_DAY }],
  more: 0,
};
const LONGEST_FILE_REMOVAL = {
  playlists: ['Breakfast', LONG, 'Late night'].map((name) => ({
    name, schedules: ['Counter left', 'Counter right', 'Drive-through'].map((place) => ({ place, when: MORNING })), more: 5,
  })),
  morePlaylists: 2,
  places: LONGEST_PLAYLIST_REMOVAL.places,
  more: 7,
};
const usageOf = (removal: unknown) => ({
  playlists: [
    { id: 'p2', name: 'Breakfast', itemCount: 1, scheduled: true, activeNow: false, screensReached: 1, bookedFrom: null },
    { id: 'p3', name: 'Tonight only', itemCount: 2, scheduled: false, activeNow: false, screensReached: 0, bookedFrom: '2099-01-01T17:00:00Z' },
  ],
  totals: { playlists: 2, screensReached: 1, locations: 1 },
  protectedEmergency: false,
  removal,
});

interface Answers { playlist?: unknown; file?: unknown }

/** A signed-in operator with every request answered here. No `playlist` answer = an older server: 404. */
async function open(page: Page, path: 'playlists' | 'assets', answers: Answers) {
  const asked: string[] = [];
  const deleted: string[] = [];
  const json = (route: Route, body: unknown, status = 200) =>
    route.fulfill({ status, headers: CORS, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route('https://files.example.test/**', (route) => route.fulfill({ status: 200, contentType: 'image/png', body: PIXEL }));
  await page.route(/http:\/\/api\.invalid\/.*/, (route) => route.fulfill({ status: 204, headers: CORS, body: '' }));
  await page.route('**/api/v1/**', (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const at = url.pathname.replace(/^.*\/api\/v1/, '');
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    if (at === '/auth/me') return json(route, USER);
    if (at === '/tenants' || at === '/tenants/accessible') return json(route, [{ id: TENANT, slug: TENANT, name: 'Demo' }]);
    if (request.method() === 'DELETE') { deleted.push(`${at}${url.search}`); return json(route, { deleted: true }); }
    if (/\/removal$|\/usage$|\/preview$/.test(at)) asked.push(at);
    if (at === '/playlists/p1/removal') return answers.playlist ? json(route, answers.playlist) : json(route, { message: 'Cannot GET' }, 404);
    if (at === '/assets/a1/usage') return json(route, usageOf(answers.file));
    if (at === '/assets/bulk-delete/preview') return json(route, { removal: answers.file });
    if (path === 'playlists' && !['/playlists', '/screens', '/schedules'].includes(at)) {
      return ['/screen-groups', '/templates', '/assets'].includes(at) ? json(route, []) : route.fulfill({ status: 204, headers: CORS, body: '' });
    }
    if (at === '/playlists') return json(route, [PLAYLIST]);
    if (at === '/screens') return json(route, SCREENS);
    if (at === '/schedules') return json(route, SCHEDULES);
    if (at === '/assets') return json(route, { assets: PHOTOS, total: PHOTOS.length });
    if (at === '/assets/folders') return json(route, []);
    if (at === '/assets/storage-summary') return json(route, { totalBytes: 2000, totalFiles: 2, images: { bytes: 2000, files: 2 }, videos: { bytes: 0, files: 0 }, other: { bytes: 0, files: 0 } });
    return json(route, at.endsWith('s') ? [] : {});
  });
  await page.addInitScript((user) => {
    const b64 = (o: unknown) => btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
    const token = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: user.id, tenantId: user.tenantId, role: user.role, exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`;
    localStorage.setItem('edu_cms_eula_accepted_v1.0', '1');
    sessionStorage.setItem('edu_cms_token', token);
    sessionStorage.setItem('edu_cms_user', JSON.stringify(user));
  }, USER);
  await page.setViewportSize({ width: 1325, height: 758 }); // the operator's own Safari window
  await page.goto(`/${TENANT}/${path}`, { waitUntil: 'domcontentloaded' });
  return { asked, deleted };
}

/**
 * The title and the red button are both in the window without scrolling, on the
 * desk, on a phone and on a small one. (Not the dialog's own box: the shared
 * dialog's `role` sits on a wrapper that always fills the window.)
 */
async function fits(page: Page, dialog: Locator, redButton: string, name: string, info: TestInfo) {
  for (const [width, height] of [[1325, 758], [390, 844], [375, 667]]) {
    await page.setViewportSize({ width, height });
    for (const part of [dialog.getByRole('heading').first(), dialog.getByRole('button', { name: redButton, exact: true })]) {
      await expect(part, `${name} at ${width}x${height}`).toBeInViewport({ ratio: 1 });
      const box = (await part.boundingBox())!;
      expect(box.x, `${name} at ${width}: left`).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, `${name} at ${width}: right`).toBeLessThanOrEqual(width);
    }
    expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth), `${name} at ${width}: sideways`).toBeLessThanOrEqual(0);
    await page.screenshot({ path: info.outputPath(`${name}-${width}.png`) });
  }
  await page.setViewportSize({ width: 1325, height: 758 });
}

async function askToDeletePlaylist(page: Page) {
  const card = page.getByTestId('playlist-card-v2').first();
  await card.waitFor({ state: 'visible', timeout: 90_000 });
  await card.getByRole('button', { name: 'More actions for Lunch loop' }).click();
  await page.getByRole('menuitem', { name: 'Delete playlist' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('It will be removed from 2 screens.');
  return dialog;
}

async function askToDeletePhoto(page: Page) {
  await page.getByRole('button', { name: 'More actions for Pancakes.png' }).click({ timeout: 90_000 });
  await page.getByRole('menuitem', { name: 'Delete…' }).click();
  return page.getByRole('alertdialog');
}

test.describe('deleting says what plays there next', () => {
  test.setTimeout(150_000);

  test('a playlist: what comes back, and where nothing is left', async ({ page }, info) => {
    const { asked, deleted } = await open(page, 'playlists', { playlist: PLAYLIST_REMOVAL });
    const dialog = await askToDeletePlaylist(page);
    await expect(dialog).toContainText('Counter right: nothing else to play');
    await expect(dialog).toContainText('Dining room: 2 screens go back to their own playlists, 1 stays empty');
    await expect(dialog).toContainText('Counter left: “Happy hour” comes back');
    expect(asked).toEqual(['/playlists/p1/removal']); // only now, and only once
    await fits(page, dialog, 'Delete playlist', 'playlist', info);
    await dialog.getByRole('button', { name: 'Delete playlist' }).click();
    await expect.poll(() => deleted).toEqual(['/playlists/p1?confirm=in-use']);
  });

  test('a playlist: the longest answer still fits', async ({ page }, info) => {
    await open(page, 'playlists', { playlist: LONGEST_PLAYLIST_REMOVAL });
    const dialog = await askToDeletePlaylist(page);
    await expect(dialog).toContainText('…and 7 more');
    await fits(page, dialog, 'Delete playlist', 'playlist-longest', info);
  });

  test('a playlist, and a server that cannot say: the dialog as it was, and the delete works', async ({ page }) => {
    const { deleted } = await open(page, 'playlists', {});
    const dialog = await askToDeletePlaylist(page);
    await expect(dialog).not.toContainText(/comes back|nothing else/);
    await dialog.getByRole('button', { name: 'Delete playlist' }).click();
    await expect.poll(() => deleted).toEqual(['/playlists/p1?confirm=in-use']);
  });

  test('the only photo of a playlist: its schedule goes too', async ({ page }, info) => {
    const { deleted } = await open(page, 'assets', { file: FILE_REMOVAL });
    const dialog = await askToDeletePhoto(page);
    await expect(dialog.getByTestId('asset-removal-preview').getByRole('listitem')).toHaveText([
      '“Breakfast” has no other files. Its schedule on Counter left (6:00 AM–10:00 AM) goes too.',
      'Counter left: “Red poster” comes back',
    ]);
    // Breakfast has its own hours, and the other one is booked for later.
    await expect(dialog).toContainText('Scheduled on 1 screen across 1 location');
    await expect(dialog).toContainText('Scheduled for later');
    await expect(dialog).not.toContainText(/Currently reaching|Not on any screen|Not scheduled/);
    await fits(page, dialog, 'Delete anyway', 'photo', info);
    await dialog.getByRole('button', { name: 'Delete anyway' }).click();
    await expect.poll(() => deleted).toEqual(['/assets/a1?confirm=in-use']);
  });

  test('a photo: the longest answer still fits', async ({ page }, info) => {
    await open(page, 'assets', { file: LONGEST_FILE_REMOVAL });
    await fits(page, await askToDeletePhoto(page), 'Delete anyway', 'photo-longest', info);
  });

  test('several files: the same, asked once for all of them', async ({ page }, info) => {
    const { asked } = await open(page, 'assets', { file: LONGEST_FILE_REMOVAL });
    await page.getByRole('checkbox', { name: 'Select all files shown' }).check({ timeout: 90_000 });
    await page.getByTestId('asset-bulk-bar').getByRole('button', { name: 'Delete', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('“Breakfast” has no other files.');
    expect(asked).toEqual(['/assets/bulk-delete/preview']);
    await fits(page, dialog, 'Delete', 'files-longest', info);
  });
});
