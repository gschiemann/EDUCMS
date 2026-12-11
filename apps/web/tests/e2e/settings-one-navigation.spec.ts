/**
 * One navigation for Settings (2026-12-11).
 *
 * The owner: "when I click on settings, it goes to this … weird overview
 * page. Then I click at any of the buttons, it takes me to a whole nother
 * menu type. Everything completely … different."
 *
 * What was wrong: `/settings` drew itself — its own header, its own search
 * box, six tiles and no rail — and every page under it drew the shell. What
 * this pins:
 *
 *   desktop  the Overview is inside the same shell as every page. The rail
 *            (search, Overview, every area and its pages) has the same rows
 *            in the same place on the Overview and on a page of each area.
 *            Going from the Overview to an area and back moves the highlight
 *            and changes nothing else.
 *   phone    one header row — back, the page select, search — on the Overview
 *            and on every page, with the same entries in the select. Back
 *            works from every address. The first control is on the first
 *            screen.
 *   roles    the menu lists only what the role may open, on the Overview as
 *            on a page; an Editor is still sent to My account.
 *   links    `/settings/overview` still lands on the Overview.
 *
 * Every API call is mocked (helpers/settings-mock.ts); the mock refuses every
 * alert action.
 */
import { test, expect, devices, type Page } from '@playwright/test';
import { installMocks } from './helpers/settings-mock';
import { personaFromId } from './helpers/settings-personas';

const { defaultBrowserType: _engine, ...IPHONE_15 } = devices['iPhone 15'];
void _engine;

async function signIn(page: Page, id: string) {
  const persona = personaFromId(id);
  await installMocks(page, persona);
  return persona.tenant.slug;
}

async function settled(page: Page) {
  await expect(page.getByTestId('settings-shell')).toBeVisible();
  await expect(page.getByTestId('settings-content').locator('[aria-busy="true"]')).toHaveCount(0);
}

/** Everything about the rail that a person could see change: each row's text, address and box. */
async function railSnapshot(page: Page) {
  const rail = page.getByTestId('settings-rail');
  await expect(rail).toBeVisible();
  return rail.evaluate((nav) => {
    const r = nav.getBoundingClientRect();
    const rows = [...nav.querySelectorAll<HTMLElement>('a[href], button')].map((el) => {
      const b = el.getBoundingClientRect();
      return {
        text: (el.textContent ?? '').replace(/\s+/g, ' ').trim(),
        href: el.getAttribute('href'),
        // Relative to the rail, so a page that is scrolled does not count.
        x: Math.round(b.left - r.left), y: Math.round(b.top - r.top), w: Math.round(b.width), h: Math.round(b.height),
      };
    });
    return { left: Math.round(r.left), width: Math.round(r.width), rows };
  });
}

/** The phone header: where its three controls are, and what the select offers. */
async function headerSnapshot(page: Page) {
  const header = page.getByTestId('settings-phone-header');
  await expect(header).toBeVisible();
  return header.evaluate((el) => {
    // Measured from the top of the shell: a notice the dashboard puts above
    // Settings (a trial bar, a sign-in reminder) is not Settings' header.
    const shell = el.closest('[data-testid="settings-shell"]')!.getBoundingClientRect();
    const boxOf = (id: string) => {
      const b = el.querySelector(`[data-testid="${id}"]`)!.getBoundingClientRect();
      return [Math.round(b.left - shell.left), Math.round(b.top - shell.top), Math.round(b.width), Math.round(b.height)];
    };
    const select = el.querySelector<HTMLSelectElement>('[data-testid="settings-tab-select"]')!;
    return {
      controls: [...el.querySelectorAll('button, select, a[href]')].map((c) => c.getAttribute('data-testid')),
      back: boxOf('settings-back'),
      select: boxOf('settings-tab-select'),
      search: boxOf('settings-search-button'),
      height: Math.round(el.getBoundingClientRect().height),
      options: [...select.querySelectorAll('option')].map((o) => `${(o.parentElement as HTMLOptGroupElement).label ?? ''}/${o.textContent}`),
    };
  });
}

const ONE_PAGE_PER_AREA = [
  { path: 'settings/branding', current: 'Logo & colors', value: 'brand' },
  { path: 'settings/emergency', current: 'Emergency', value: 'emergency' },
  { path: 'settings/people', current: 'People', value: 'people' },
  { path: 'settings/ai', current: 'AI', value: 'ai' },
  { path: 'settings/billing', current: 'Plan & billing', value: 'billing' },
  { path: 'settings/developer', current: 'API keys & webhooks', value: 'developer' },
] as const;

test.describe('One navigation — desktop', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('Settings opens in the shell, on Overview: the rail, the search in it, one title, no tiles', async ({ page }) => {
    const schoolId = await signIn(page, 'k12-org');
    await page.goto(`/${schoolId}/settings`);
    await settled(page);
    const shell = page.getByTestId('settings-shell');
    await expect(shell).toHaveAttribute('data-layout', 'desktop');
    await expect(page.getByTestId('settings-title')).toHaveText('Overview');
    await expect(shell.locator('h1')).toHaveCount(1);
    await expect(shell.getByRole('navigation')).toHaveCount(1);

    const rail = page.getByTestId('settings-rail');
    // The first row is Overview, and it is the current one — the only one.
    await expect(rail.getByRole('link').first()).toHaveText('Overview');
    await expect(rail.getByTestId('settings-rail-overview')).toHaveAttribute('aria-current', 'page');
    await expect(shell.locator('[aria-current="page"]')).toHaveCount(1);
    // Search is the rail's, above the rows; the Overview has none of its own.
    const search = rail.getByTestId('settings-search-button');
    await expect(search).toBeVisible();
    await expect(page.getByTestId('settings-search-button')).toHaveCount(1);
    await expect(page.getByTestId('settings-home-search')).toHaveCount(0);
    expect((await search.boundingBox())!.y).toBeLessThan((await rail.getByTestId('settings-rail-overview').boundingBox())!.y);
    // Every area and its pages.
    await expect(rail.getByRole('link')).toHaveText([
      'Overview',
      'Organization', 'Logo & colors', 'Profile', 'Locations', 'Screens', 'Student privacy',
      'Emergency',
      'Team', 'People', 'Single sign-on',
      'Connections', 'All', 'Staff sync (Clever)', 'AI', 'Point of sale', 'Live video',
      'Plan & billing',
      'Support & API', 'VenueOS support', 'API keys & webhooks',
    ]);

    // What needs attention is on the Overview, inside the shell's page.
    const content = page.getByTestId('settings-content');
    await expect(content.getByTestId('settings-home-attention')).toBeVisible();
    await expect(content.getByTestId('settings-home-activity')).toBeVisible();
    // The six area tiles are gone: the rail is the way to an area. (Two areas
    // keep a status line — Emergency readiness and the plan.)
    for (const area of ['organization', 'team', 'connections', 'advanced']) {
      await expect(page.getByTestId(`settings-home-area-${area}`)).toHaveCount(0);
    }
    await expect(content.getByTestId('settings-home-status-emergency')).toBeVisible();
  });

  test('the rail is identical on the Overview and on a page of every area', async ({ page }) => {
    const schoolId = await signIn(page, 'k12-org');
    await page.goto(`/${schoolId}/settings`);
    await settled(page);
    const onOverview = await railSnapshot(page);
    expect(onOverview.rows.length).toBeGreaterThan(20);

    for (const target of ONE_PAGE_PER_AREA) {
      await page.goto(`/${schoolId}/${target.path}`);
      await settled(page);
      await page.evaluate(() => window.scrollTo(0, 0));
      expect(await railSnapshot(page), target.path).toEqual(onOverview);
      await expect(page.getByTestId('settings-rail').locator('[aria-current="page"]'), target.path).toHaveText(target.current);
    }
  });

  test('from the Overview to an area and back: same shell element, same rail, only the highlight and the page change', async ({ page }) => {
    const schoolId = await signIn(page, 'k12-org');
    await page.goto(`/${schoolId}/settings`);
    await settled(page);
    // Mark the live DOM nodes: if the chrome were torn down and drawn again
    // as something else, the marks would be gone.
    await page.evaluate(() => {
      for (const id of ['settings-shell', 'settings-rail', 'settings-search-button', 'settings-content']) {
        document.querySelector(`[data-testid="${id}"]`)!.setAttribute('data-kept', 'yes');
      }
    });
    const before = await railSnapshot(page);
    const titleBox = await page.getByTestId('settings-title').boundingBox();

    const rail = page.getByTestId('settings-rail');
    await rail.getByTestId('settings-rail-team').click();
    await expect(page).toHaveURL(new RegExp(`/${schoolId}/settings/people$`));
    await expect(page.getByTestId('settings-title')).toHaveText('People');
    await settled(page);
    for (const id of ['settings-shell', 'settings-rail', 'settings-search-button', 'settings-content']) {
      await expect(page.getByTestId(id), `${id} is the same element`).toHaveAttribute('data-kept', 'yes');
    }
    expect(await railSnapshot(page)).toEqual(before);
    // The title is the same kind of heading in the same place.
    const titleAfter = await page.getByTestId('settings-title').boundingBox();
    expect([Math.round(titleAfter!.x), Math.round(titleAfter!.y), Math.round(titleAfter!.height)]).toEqual([Math.round(titleBox!.x), Math.round(titleBox!.y), Math.round(titleBox!.height)]);

    await rail.getByRole('link', { name: 'Single sign-on' }).click();
    await expect(page).toHaveURL(new RegExp(`/${schoolId}/settings/people/sso$`));
    expect(await railSnapshot(page)).toEqual(before);

    await rail.getByTestId('settings-rail-overview').click();
    await expect(page).toHaveURL(new RegExp(`/${schoolId}/settings$`));
    await expect(page.getByTestId('settings-title')).toHaveText('Overview');
    await expect(page.getByTestId('settings-rail')).toHaveAttribute('data-kept', 'yes');
    expect(await railSnapshot(page)).toEqual(before);
  });

  test('a status row on the Overview opens its page in the same shell', async ({ page }) => {
    const schoolId = await signIn(page, 'k12-org');
    await page.goto(`/${schoolId}/settings`);
    await settled(page);
    const before = await railSnapshot(page);
    await page.getByTestId('settings-home-area-emergency').click();
    await expect(page).toHaveURL(new RegExp(`/${schoolId}/settings/emergency$`));
    await settled(page);
    await expect(page.getByTestId('settings-title')).toHaveText('Emergency');
    expect(await railSnapshot(page)).toEqual(before);
  });

  test('a location admin gets the same shell with only their rows, on the Overview as on a page', async ({ page }) => {
    const schoolId = await signIn(page, 'k12-local');
    await page.goto(`/${schoolId}/settings`);
    await settled(page);
    const rail = page.getByTestId('settings-rail');
    const rows = (await rail.getByRole('link').allInnerTexts()).map((s) => s.trim());
    expect(rows[0]).toBe('Overview');
    // Organization-admin pages are not listed for a location admin.
    for (const hidden of ['Profile', 'Locations', 'Single sign-on', 'Staff sync (Clever)', 'API keys & webhooks']) expect(rows).not.toContain(hidden);
    // Team and Support & API have one page each for this role, so each is one row.
    for (const shown of ['Logo & colors', 'Screens', 'Emergency', 'Team', 'Plan & billing', 'Support & API']) expect(rows).toContain(shown);
    const onOverview = await railSnapshot(page);
    await page.goto(`/${schoolId}/settings/people`);
    await settled(page);
    expect(await railSnapshot(page)).toEqual(onOverview);
  });

  test('an Editor is still sent to My account, and is shown no Settings menu on the way', async ({ page }) => {
    const schoolId = await signIn(page, 'k12-editor');
    await page.goto(`/${schoolId}/settings`);
    await expect(page).toHaveURL(new RegExp(`/${schoolId}/account`));
    await expect(page.getByTestId('settings-rail')).toHaveCount(0);
  });

  test('/settings/overview still lands on the Overview', async ({ page }) => {
    const schoolId = await signIn(page, 'k12-org');
    await page.goto(`/${schoolId}/settings/overview`);
    await expect(page).toHaveURL(new RegExp(`/${schoolId}/settings$`));
    await settled(page);
    await expect(page.getByTestId('settings-title')).toHaveText('Overview');
    await expect(page.getByTestId('settings-rail-overview')).toHaveAttribute('aria-current', 'page');
  });
});

test.describe('One navigation — phone', () => {
  test.use({ ...IPHONE_15 });

  test('the header row and its page select are identical on the Overview and on a page of every area', async ({ page }) => {
    const schoolId = await signIn(page, 'k12-org');
    await page.goto(`/${schoolId}/settings`);
    await settled(page);
    await expect(page.getByTestId('settings-shell')).toHaveAttribute('data-layout', 'phone');
    const select = page.getByTestId('settings-tab-select');
    await expect(select).toHaveValue('overview');
    await expect(select.locator('option:checked')).toHaveText('Overview');
    const onOverview = await headerSnapshot(page);
    expect(onOverview.controls).toEqual(['settings-back', 'settings-tab-select', 'settings-search-button']);
    expect(onOverview.options).toEqual([
      '/Overview',
      'Organization/Logo & colors', 'Organization/Profile', 'Organization/Locations', 'Organization/Screens', 'Organization/Student privacy',
      '/Emergency',
      'Team/People', 'Team/Single sign-on',
      'Connections/All', 'Connections/Staff sync (Clever)', 'Connections/AI', 'Connections/Point of sale', 'Connections/Live video',
      '/Plan & billing',
      'Support & API/VenueOS support', 'Support & API/API keys & webhooks',
    ]);
    // Each control is a full tap target, and the row is the first thing on the page.
    for (const b of [onOverview.back, onOverview.select, onOverview.search]) expect(b[3]).toBeGreaterThanOrEqual(44);
    expect(onOverview.height).toBeLessThanOrEqual(64);

    for (const target of ONE_PAGE_PER_AREA) {
      await page.goto(`/${schoolId}/${target.path}`);
      await settled(page);
      await page.evaluate(() => window.scrollTo(0, 0));
      expect(await headerSnapshot(page), target.path).toEqual(onOverview);
      await expect(select, target.path).toHaveValue(target.value);
    }
  });

  test('from the Overview to an area and back: the select moves you, Back returns, the header stays', async ({ page }) => {
    const schoolId = await signIn(page, 'k12-org');
    await page.goto(`/${schoolId}/settings`);
    await settled(page);
    await page.evaluate(() => {
      for (const id of ['settings-shell', 'settings-phone-header', 'settings-tab-select', 'settings-content']) {
        document.querySelector(`[data-testid="${id}"]`)!.setAttribute('data-kept', 'yes');
      }
    });
    const before = await headerSnapshot(page);
    const select = page.getByTestId('settings-tab-select');

    await select.selectOption('people');
    await expect(page).toHaveURL(new RegExp(`/${schoolId}/settings/people$`));
    await settled(page);
    for (const id of ['settings-shell', 'settings-phone-header', 'settings-tab-select', 'settings-content']) {
      await expect(page.getByTestId(id), `${id} is the same element`).toHaveAttribute('data-kept', 'yes');
    }
    expect(await headerSnapshot(page)).toEqual(before);
    await expect(select).toHaveValue('people');

    // Straight to a page of another area, with no trip through the Overview.
    await select.selectOption('emergency');
    await expect(page).toHaveURL(new RegExp(`/${schoolId}/settings/emergency$`));
    expect(await headerSnapshot(page)).toEqual(before);

    // Back: to the Overview.
    await expect(page.getByTestId('settings-back')).toHaveAccessibleName('All settings');
    await page.getByTestId('settings-back').click();
    await expect(page).toHaveURL(new RegExp(`/${schoolId}/settings$`));
    await expect(select).toHaveValue('overview');
    expect(await headerSnapshot(page)).toEqual(before);

    // Back on the Overview works too: it leaves Settings for the Dashboard.
    await expect(page.getByTestId('settings-back')).toHaveAccessibleName('Back to Dashboard');
    await page.getByTestId('settings-back').click();
    await expect(page).toHaveURL(new RegExp(`/${schoolId}/dashboard$`));
  });

  test('the Overview lists every area and page under what needs attention, and a row opens its page in the same header', async ({ page }) => {
    const schoolId = await signIn(page, 'k12-org');
    await page.goto(`/${schoolId}/settings`);
    await settled(page);
    // The first control of the Overview is on the first screen.
    const first = page.getByTestId('settings-content').locator('a[href], button').first();
    await expect(first).toBeVisible();
    expect((await first.boundingBox())!.y).toBeLessThan(page.viewportSize()!.height);

    const list = page.getByTestId('settings-all-pages');
    await expect(list.getByRole('link')).toHaveText([
      'Organization', 'Logo & colors', 'Profile', 'Locations', 'Screens', 'Student privacy',
      'Emergency',
      'Team', 'People', 'Single sign-on',
      'Connections', 'All', 'Staff sync (Clever)', 'AI', 'Point of sale', 'Live video',
      'Plan & billing',
      'Support & API', 'VenueOS support', 'API keys & webhooks',
    ]);
    for (const row of await list.getByRole('link').all()) {
      expect(Math.round((await row.boundingBox())!.height)).toBeGreaterThanOrEqual(44);
    }
    const before = await headerSnapshot(page);
    await list.getByRole('link', { name: 'Single sign-on' }).click();
    await expect(page).toHaveURL(new RegExp(`/${schoolId}/settings/people/sso$`));
    await settled(page);
    await page.evaluate(() => window.scrollTo(0, 0));
    expect(await headerSnapshot(page)).toEqual(before);
    await expect(page.getByTestId('settings-tab-select')).toHaveValue('sso');
    // No sideways scroll on either.
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  });

  test('a location admin: the select offers only their pages', async ({ page }) => {
    const schoolId = await signIn(page, 'k12-local');
    await page.goto(`/${schoolId}/settings`);
    await settled(page);
    const options = (await headerSnapshot(page)).options;
    expect(options[0]).toBe('/Overview');
    for (const hidden of ['Profile', 'Locations', 'Single sign-on', 'Staff sync (Clever)', 'API keys & webhooks']) {
      expect(options.some((o) => o.endsWith(`/${hidden}`)), hidden).toBe(false);
    }
    await page.goto(`/${schoolId}/settings/people`);
    await settled(page);
    expect((await headerSnapshot(page)).options).toEqual(options);
  });
});
