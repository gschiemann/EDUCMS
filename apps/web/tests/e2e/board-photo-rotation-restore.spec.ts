import { test, expect, type Page } from '@playwright/test';

/**
 * Turning a picture inside its frame changes styles on the board only while a
 * turn is saved. Undo, a change of fit, a change of picture, hiding and showing
 * the slot, and removing the turn each bring the slot back to exactly what the
 * board draws without the turn: the slot and every element inside it, inline
 * declarations and computed styles alike, and nothing the turn added left
 * behind. One board for each slot kind.
 *
 * Each sequence of messages is played twice on a fresh board: with the turn,
 * and as its twin without (the same messages, `rotation` left out). The ends
 * must be identical. The twin carries what the board itself does with a new
 * picture and its Undo (a source written back inline, a news board hiding a
 * video whose play() was cut short), which is not the turn's to undo.
 */
test.use({ deviceScaleFactor: 1, viewport: { width: 1920, height: 1080 } });

const CASES = [
  { board: '/templates/signage/bar/05-now-pouring.html', key: 'now-pouring', kind: 'background-painted slot with text inside' },
  { board: '/templates/hs/caf-today.html', key: 'school.logo', kind: 'background slot whose board hides its child divs' },
  { board: '/holiday-templates/es-halloween-storybook.html', key: 'school.logo', kind: 'round background slot with a border' },
  { board: '/templates/signage/corporate/12-signal-ribbon.html', key: 'hero.image', kind: 'background slot with its own animation' },
  { board: '/templates/hs/achievement-stage-call.html', key: 'feature.image', kind: '<img> slot with its own clip-path' },
  { board: '/templates/school/ms-lunch-campus-lineup.html', key: 'choice.1.photo', kind: '<img> slot with its own transform' },
  { board: '/templates/custom/brookfield/07-tour-takeaway.html', key: 'tour.image', kind: 'native carousel layers' },
  { board: '/templates/school/ms-news-studio-switcher.html', key: 'story.video', kind: '<video> slot' },
] as const;

const PROPS = ['transform', 'transform-origin', 'clip-path', 'object-fit', 'object-position', 'background-image', 'background-size', 'background-position', 'background-repeat',
  'position', 'isolation', 'display', 'overflow', 'border-radius', 'width', 'height', 'left', 'top', 'opacity', 'z-index', 'visibility', 'filter'];

/** The slot and everything inside it: inline declarations (sorted) and computed styles. */
async function snapshot(page: Page, key: string) {
  // Transitions run on the document's own timeline: wait for them to end.
  await expect.poll(() => page.evaluate(() => document.getAnimations().filter(a => a.constructor.name === 'CSSTransition' && a.playState === 'running').length), { timeout: 5_000 }).toBe(0);
  // A news board marks its video frame `failed` (hidden) when a play() is cut
  // short by a new source — the board's own race, met with or without a turn
  // (reported in the handoff). Cleared before reading, in both runs.
  await page.evaluate(() => document.querySelectorAll('.failed').forEach(el => { if (el.querySelector('video')) el.classList.remove('failed'); }));
  return page.evaluate(({ key, PROPS }) => {
    const keyOf = (el: Element) => el.getAttribute('data-videoslot') || el.getAttribute('data-imgslot') || el.getAttribute('data-posterslot') || el.getAttribute('data-slot') || el.getAttribute('data-img') || '';
    const slots = Array.from(document.querySelectorAll<HTMLElement>('[data-imgslot],[data-posterslot],[data-img],[data-widget="image-slot"],[data-videoslot]')).filter(el => keyOf(el) === key);
    const one = (el: Element) => {
      const cs = getComputedStyle(el);
      // A board's endless animation (a slow zoom) is read at no fixed moment: its
      // animated values are left out; everything else is compared.
      const looping = el.getAnimations().some(a => a.constructor.name === 'CSSAnimation');
      const inline = (el.getAttribute('style') || '').split(';').map(d => d.trim()).filter(Boolean).sort().join('; ');
      return `${el.tagName}|${PROPS.map(p => looping && (p === 'transform' || p === 'opacity') ? '~' : cs.getPropertyValue(p)).join('|')}|${inline}`;
    };
    return slots.map(slot => [one(slot), ...Array.from(slot.querySelectorAll('*')).map(one)].join('\n')).join('\n===\n');
  }, { key, PROPS });
}

const PICTURE = 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22400%22 height=%22800%22%3E%3Crect width=%22400%22 height=%22800%22 fill=%22%23f0f%22/%3E%3C/svg%3E';
const OTHER = 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22800%22 height=%22400%22%3E%3Crect width=%22800%22 height=%22400%22 fill=%22%230ff%22/%3E%3C/svg%3E';

async function open(page: Page, board: string) {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.route(url => !/^(localhost|127\.0\.0\.1)$/.test(url.hostname), route => route.abort());
  // Frozen time and paused motion: what differs is what the messages did.
  await page.clock.install({ time: new Date('2026-12-14T15:00:00Z') });
  await page.addInitScript(() => {
    const style = document.createElement('style');
    style.textContent = '*,*::before,*::after{animation-play-state:paused!important;animation-delay:0s!important;transition:none!important}';
    (document.head || document.documentElement).appendChild(style);
  });
  await page.goto(board, { waitUntil: 'load' });
  await page.clock.runFor(1500);
}
async function send(page: Page, payload: Record<string, unknown>) {
  await page.evaluate(p => window.postMessage({ type: 'educms-overrides', ...p }, '*'), payload);
  await page.clock.runFor(50);
  await page.waitForTimeout(150);
  await page.clock.runFor(50);
}

type Step = Record<string, unknown>;
/** Play the steps; return the slot's snapshot after each step marked `check`. */
async function play(page: Page, board: string, key: string, steps: { payload: Step; check?: boolean }[], turned: boolean) {
  await open(page, board);
  const out: string[] = [];
  for (const step of steps) {
    const payload = JSON.parse(JSON.stringify(step.payload)) as Step & { mediaStyles?: Record<string, Record<string, unknown>> };
    if (!turned && payload.mediaStyles) for (const k of Object.keys(payload.mediaStyles)) delete payload.mediaStyles[k].rotation;
    await send(page, payload);
    if (step.check) out.push(await snapshot(page, key));
  }
  return out;
}

for (const c of CASES) {
  test(`every way back from a turn returns the authored slot: ${c.kind} (${c.board})`, async ({ browser }) => {
    test.setTimeout(180_000);
    const media = c.key === 'story.video' ? 'video' : 'img';
    const source = (url: string) => ({ [media]: { [c.key]: url } });
    const none = { img: {}, video: {} };
    const style = (s: Record<string, unknown>) => ({ mediaStyles: { [c.key]: s } });
    const steps: { payload: Step; check?: boolean; name?: string }[] = [
      // Undo: a turned picture with a new source, then the empty design again.
      { payload: { ...source(PICTURE), ...style({ rotation: 90 }) } },
      { payload: { ...none, mediaStyles: {} }, check: true, name: 'Undo' },
      // Fit, picture, hidden and shown, all while turned; then everything removed.
      { payload: { ...source(PICTURE), ...style({ rotation: 270, fit: 'contain' }) } },
      { payload: { ...source(PICTURE), ...style({ rotation: 270, fit: 'cover' }) } },
      { payload: { ...source(OTHER), ...style({ rotation: 270, fit: 'cover' }) } },
      { payload: { ...source(OTHER), ...style({ rotation: 270, fit: 'cover', hidden: true }) } },
      { payload: { ...source(OTHER), ...style({ rotation: 270, fit: 'cover', hidden: false }) } },
      { payload: { ...none, mediaStyles: {} }, check: true, name: 'picture changed, shown again, then all removed' },
      // Removing only the turn: what the same fit and picture draw unturned.
      { payload: { ...source(OTHER), ...style({ fit: 'contain', rotation: 180 }) } },
      { payload: { ...source(OTHER), ...style({ fit: 'contain', rotation: 0 }) }, check: true, name: 'turn removed, fit and picture kept' },
      { payload: { ...none, mediaStyles: {} }, check: true, name: 'back to the board' },
    ];
    const run = async (turned: boolean) => {
      const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
      try { return await play(await ctx.newPage(), c.board, c.key, steps, turned); } finally { await ctx.close(); }
    };
    const withTurn = await run(true);
    const twin = await run(false);
    const names = steps.filter(s => s.check).map(s => s.name);
    names.forEach((name, i) => expect(withTurn[i], `${name}: the same as the twin without a turn`).toBe(twin[i]));
    // And the turn was really drawn in between (a test that turns nothing proves nothing).
    const page = await (await browser.newContext()).newPage();
    await open(page, c.board);
    const before = await snapshot(page, c.key);
    await send(page, { ...source(PICTURE), ...style({ rotation: 90 }) });
    expect(await snapshot(page, c.key), 'a turn is drawn').not.toBe(before);
    await page.context().close();
  });
}
