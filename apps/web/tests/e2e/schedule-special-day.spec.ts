/**
 * A special beside the daily menus, through the new-playlist wizard, in
 * Chromium and WebKit; every API call is answered here.
 *
 *  1. A window starts as every day.
 *  2. A special booked for a later day stops nothing: no question, whole-day
 *     dates, and no rule named as switched off.
 *  3. A special for today asks. "Keep both" names nothing; only "Replace
 *     everything" names the daily menus.
 *  4. A date that is none of the days picked cannot be published, and the
 *     message names the date.
 */
import { test, expect, type Page, type TestInfo } from '@playwright/test';

const SCHOOL = { id: 'special-day', slug: 'special-day', name: 'Test School' };
const USER = { id: 'u1', email: 'e2e@example.test', role: 'SCHOOL_ADMIN', tenantId: SCHOOL.id };
const SCREEN = { id: 's1', name: 'Cafeteria', status: 'ONLINE', screenGroupId: null };
const MENUS = { id: 'menus', name: 'Daily Menus', items: [] };
const daily = (id: string, timeStart: string, timeEnd: string) => ({
  id, playlistId: MENUS.id, screenId: SCREEN.id, screenGroupId: null, isActive: true, mode: 'replace', priority: 0,
  startTime: '2026-01-05T08:00:00.000Z', endTime: null, daysOfWeek: 'Mon,Tue,Wed,Thu,Fri,Sat,Sun', timeStart, timeEnd,
});
const SCHEDULES = [daily('lunch', '11:00', '14:00'), daily('dinner', '17:00', '21:00')];

/** The first Saturday at least two days from now. */
const SATURDAY = (() => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  do d.setDate(d.getDate() + 1); while (d.getDay() !== 6 || d.getTime() - Date.now() < 2 * 86_400_000);
  return d;
})();
const TODAY = new Date();
const typed = (d: Date) => `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`;
const at = (d: Date, ...time: [number, number, number]) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), ...time).getTime();

type Post = Record<string, unknown> & { startTime: string; endTime: string };

/** The wizard, walked to its window step with the Cafeteria picked. */
async function windowStep(page: Page, size = { width: 1325, height: 758 }) {
  const posts: Post[] = [];
  await page.setViewportSize(size);
  await page.route('**/special.png', (route) => route.fulfill({ contentType: 'image/png',
    body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jWZkAAAAASUVORK5CYII=', 'base64') }));
  await page.route('**/api/v1/**', (route) => {
    const request = route.request();
    const headers = { 'Access-Control-Allow-Origin': new URL(page.url()).origin, 'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with',
      'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS' };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers, body: '' });
    const path = new URL(request.url()).pathname.replace('/api/v1', '');
    let body: unknown = [];
    if (request.method() !== 'GET') {
      if (path === '/schedules') posts.push(request.postDataJSON());
      body = { id: path === '/playlists' ? 'special' : 'new', name: 'Holiday Special' };
    } else {
      if (path === '/auth/me') body = USER;
      if (path === '/tenants') body = [{ ...SCHOOL, vertical: 'K12' }];
      if (path === '/tenants/accessible') body = [SCHOOL];
      if (path === '/branding/me') body = {};
      if (path === '/screens') body = [SCREEN];
      if (path === '/playlists') body = [MENUS];
      if (path === '/schedules') body = SCHEDULES;
      if (path === '/assets') body = [{ id: 'a1', originalName: 'Special.png', mimeType: 'image/png', folderId: null, fileUrl: new URL('/special.png', page.url()).href }];
      if (path === '/notifications') body = { items: [], unreadCount: 0 };
    }
    return route.fulfill({ status: 200, headers, contentType: 'application/json', body: JSON.stringify(body) });
  });
  await page.route('**/api/build-info', (route) => route.fulfill({ contentType: 'application/json', body: '{}' }));
  await page.addInitScript((user) => {
    localStorage.setItem('edu_cms_eula_accepted_v1.0', '1');
    const b64 = (value: unknown) => btoa(JSON.stringify(value)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
    sessionStorage.setItem('edu_cms_token', `${b64({ alg: 'none' })}.${b64({ sub: user.id, tenantId: user.tenantId, role: user.role, exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`);
    sessionStorage.setItem('edu_cms_user', JSON.stringify(user));
  }, USER);
  await page.goto(`/${SCHOOL.id}/playlists?newPlaylist=1`);
  const wizard = page.getByRole('dialog', { name: 'Create new playlist' });
  await wizard.getByPlaceholder(/e\.g\.|name/i).fill('Holiday Special');
  await wizard.getByText('Media Playlist', { exact: true }).click();
  await wizard.getByRole('button', { name: /^Next/ }).click();
  await wizard.getByText('Special.png', { exact: true }).click();
  await wizard.getByRole('button', { name: /Next/ }).click();
  await wizard.getByText('Cafeteria', { exact: true }).first().click();
  await wizard.getByRole('button', { name: /^Next/ }).click();
  await wizard.getByText('Schedule a window').click();
  return { wizard, posts };
}

/** All day long on one date, 10:00 to 22:00, over both menus. */
async function onDay(page: Page, day: Date) {
  for (const [id, value] of [['swf-time-start', '10:00 AM'], ['swf-time-end', '10:00 PM'], ['swf-date-start', typed(day)], ['swf-date-end', typed(day)]]) {
    await page.locator(`#${id}`).fill(value);
    await page.locator(`#${id}`).blur();
  }
}

/** After the dialog's fade: `animations: 'disabled'` finishes it first. */
const picture = (page: Page, info: TestInfo, name: string) => page.screenshot({ path: info.outputPath(name), animations: 'disabled' });

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const expectWholeDay = (post: Post, day: Date) => {
  expect(new Date(post.endTime).getTime()).toBe(at(day, 23, 59, 59));
  expect(post).toMatchObject({ screenId: SCREEN.id, daysOfWeek: DAYS.join(','), timeStart: '10:00', timeEnd: '22:00' });
};

for (const size of [{ width: 1325, height: 758 }, { width: 390, height: 844 }]) {
  test(`a special for a later Saturday, ${size.width} px: every day by default, no question, nothing switched off`, async ({ page }, info) => {
    test.setTimeout(120_000);
    const { wizard, posts } = await windowStep(page, size);
    for (const d of DAYS) await expect(wizard.getByRole('button', { name: d, exact: true })).toHaveAttribute('aria-pressed', 'true');
    await onDay(page, SATURDAY);
    await picture(page, info, 'later-window.png');
    await wizard.getByRole('button', { name: /^Next/ }).click();
    await picture(page, info, 'later-review.png');
    await wizard.getByRole('button', { name: 'Create Playlist', exact: true }).click();
    // The wizard closes by itself: a question would have held it.
    await expect(wizard).toHaveCount(0);
    expect(posts).toHaveLength(1);
    expectWholeDay(posts[0], SATURDAY);
    expect(new Date(posts[0].startTime).getTime()).toBe(at(SATURDAY, 0, 0, 0));
    expect(posts[0].confirmedDisplacedScheduleIds).toEqual([]);
    expect(posts[0].replaceAlwaysOn).not.toBe(true);
  });

  test(`weekdays only and a Saturday, ${size.width} px: blocked, and the message names the date`, async ({ page }, info) => {
    test.setTimeout(120_000);
    const { wizard, posts } = await windowStep(page, size);
    for (const d of ['Sat', 'Sun']) await wizard.getByRole('button', { name: d, exact: true }).click();
    await onDay(page, SATURDAY);
    // The date as the field above shows it: "Sat, Jan 2, 2027".
    const words = wizard.getByText(/This will not appear on any screen: Sat, .* is not one of the days picked/);
    await expect(words.first()).toBeVisible();
    await words.first().scrollIntoViewIfNeeded();
    await picture(page, info, 'blocked-window.png');
    await wizard.getByRole('button', { name: /^Next/ }).click();
    await expect(words.first()).toBeVisible();
    await expect(wizard.getByRole('button', { name: 'Create Playlist', exact: true })).toBeDisabled();
    await picture(page, info, 'blocked-review.png');
    expect(posts).toEqual([]);
  });

  test(`a special for today, ${size.width} px: the question keeps both menus`, async ({ page }, info) => {
    test.setTimeout(120_000);
    const { wizard, posts } = await windowStep(page, size);
    await onDay(page, TODAY);
    await wizard.getByRole('button', { name: /^Next/ }).click();
    await wizard.getByRole('button', { name: 'Create Playlist', exact: true }).click();
    const question = page.getByRole('dialog', { name: 'Keep “Daily Menus” playing the rest of the time?' });
    await expect(question).toContainText('“Daily Menus” keeps playing on Cafeteria as before.');
    await expect(question).not.toContainText('fallback');
    await picture(page, info, 'today-question.png');
    await question.getByRole('button', { name: 'Keep both', exact: true }).click();
    await expect(wizard).toHaveCount(0);
    expect(posts).toHaveLength(1);
    expectWholeDay(posts[0], TODAY);
    expect(posts[0].confirmedDisplacedScheduleIds).toEqual([]);
    expect(posts[0].replaceAlwaysOn).not.toBe(true);
  });
}

test('a special for today, "Replace everything": both menus are named as switched off', async ({ page }) => {
  test.setTimeout(120_000);
  const { wizard, posts } = await windowStep(page);
  await onDay(page, TODAY);
  await wizard.getByRole('button', { name: /^Next/ }).click();
  await wizard.getByRole('button', { name: 'Create Playlist', exact: true }).click();
  await page.getByRole('button', { name: 'Replace everything', exact: true }).click();
  await expect(wizard).toHaveCount(0);
  expect(posts).toHaveLength(1);
  expect(posts[0]).toMatchObject({ replaceAlwaysOn: true, confirmedDisplacedScheduleIds: ['lunch', 'dinner'] });
});
