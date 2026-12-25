/**
 * Every word, picture, colour and font of the Guest Essentials boards, and of
 * the three boards redrawn with them, can be changed, saved, reopened and given
 * back. Both engines.
 *
 *   node apps/web/tests/cross-browser/essentials-cms.cjs     ESSENTIALS_ONLY=museum for one of them
 */
const assert = require('node:assert/strict');
const { boards, inBothEngines, lead, open } = require('./essentials-boards.cjs');

const PHOTO = '/templates/signage/hospitality/assets/hospitality-lobby-goldenhour-pool-v1.jpg';

(async () => {
  let checked = 0;
  await inBothEngines(async (browser, engine, origin) => {
    for (const url of boards) {
      const [title, photo] = lead(url);
      const board = await open(browser, origin, url);
      let { page, frame, say } = board;
      const text = (key) => frame.locator(`[data-field="${key}"]`).first().textContent();
      const size = () => frame.locator(`[data-field="${title}"]`).evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      const token = (name) => frame.locator('.stage').evaluate((el, key) => getComputedStyle(el).getPropertyValue(key).trim(), name);
      const shown = (selector) => frame.locator(selector).first().evaluate((el) => el.getClientRects().length > 0);
      const picture = async (expected) => {
        await frame.waitForFunction(([key, src]) => {
          const image = document.querySelector(`[data-imgslot="${key}"] img`);
          return image && image.complete && image.naturalWidth > 0 && (!src || new URL(image.src, location.href).pathname === src);
        }, [photo, expected]);
        return frame.locator(`[data-imgslot="${photo}"] img`).first().evaluate((image) => new URL(image.src, location.href).pathname);
      };
      const drawn = { title: await text(title), size: await size(), photo: await picture(), accent: await token('--accent'), bg: await token('--bg') };

      // A click in the editor names what was clicked.
      await page.evaluate(() => { window.clicks = []; addEventListener('message', (event) => { if (event.data?.type === 'educms-field-click') window.clicks.push([event.data.key, event.data.kind]); }); });
      await say({ type: 'educms-edit-mode', on: true });
      await frame.locator(`[data-field="${title}"]`).click();
      const spot = await frame.locator(`[data-imgslot="${photo}"]`).evaluate((slot) => {
        const box = slot.getBoundingClientRect();
        for (let y = 0.2; y < 1; y += 0.1) for (let x = 0.5; x < 0.9; x += 0.1) {
          const at = [box.left + box.width * x, box.top + box.height * y];
          if (slot.contains(document.elementFromPoint(...at))) return at;
        }
        throw new Error('the photo is covered everywhere');
      });
      await page.mouse.click(...spot);
      await page.waitForFunction(() => window.clicks.length >= 2);
      assert.deepEqual(await page.evaluate(() => window.clicks), [[title, 'text'], [photo, 'img']]);

      // A brand kit recolours the board; the operator's own colour wins over it, and editing a text undoes neither.
      const brand = { background: '#ffffff', text: '#1b1b1b', primary: '#0b3d91', accent: '#f2a900' };
      await say({ type: 'educms-overrides', brand });
      assert.deepEqual([await token('--bg'), await token('--accent')], ['#ffffff', '#f2a900']);
      const edits = {
        text: { [title]: 'Two lines\nof our own', 'theme.accent': '#a7d5cb', 'theme.fDisplay': 'Manrope', 'theme.scale': '1.1' },
        textStyles: { [title]: { fontSize: 105, color: '#225566' } },
        img: { [photo]: PHOTO },
      };
      const edited = async (step) => {
        assert.equal(await text(title), edits.text[title], step);
        assert.equal(await size(), 105, step);
        assert.equal(await token('--accent'), '#a7d5cb', step);
        assert.match(await token('--f-display'), /Manrope/, step);
        assert.equal(await picture(PHOTO), PHOTO, step);
      };
      await say({ type: 'educms-overrides', ...edits });
      await edited('edited');
      assert.equal(await token('--bg'), '#ffffff');

      // A message speaks only for what it carries: live menu, brand and picture updates keep the rest.
      await say({ type: 'educms-overrides', menu: { items: [], configured: false }, brand: {} });
      await edited('after a menu message');
      await say({ type: 'educms-overrides', img: edits.img, mediaStyles: {} });
      await edited('after a picture message');

      // Empty means "as it was drawn"; an empty list of pictures means "no picture".
      await say({ type: 'educms-overrides', text: {}, textStyles: {}, img: {} });
      assert.deepEqual([await text(title), await size(), await picture(drawn.photo)], [drawn.title, drawn.size, drawn.photo]);
      await say({ type: 'educms-overrides', img: { [photo]: [] } });
      assert.equal(await frame.locator(`[data-imgslot="${photo}"] img`).count(), 0);
      await say({ type: 'educms-overrides', img: {} });
      await picture(drawn.photo);

      // What has no words left leaves no empty frame behind.
      const frames = { 'city-guide': ['.stop:last-child', '.what [data-field],.facts [data-field]'], 'easy-days': ['.seal', '[data-field]'], 'real-estate': ['.door', '[data-field]'], museum: ['.pill', '[data-field]'], bar: ['.plaque', '[data-field]'] };
      const [part, words] = Object.entries(frames).find(([name]) => url.includes(name))?.[1] || ['.band .card', '[data-field]'];
      const keys = await frame.locator(part).first().evaluate((el, inner) => [...el.querySelectorAll(inner)].map((field) => field.dataset.field), words);
      await say({ type: 'educms-overrides', text: Object.fromEntries(keys.map((key) => [key, ''])) });
      assert.equal(await shown(part), false, `${part} is still drawn without a word in it`);
      await say({ type: 'educms-overrides', text: {} });
      assert.equal(await shown(part), true, `${part} did not come back with its words`);

      // The clock: another zone, 24 hours, a fixed text, and live again.
      if (await frame.locator('[data-live="clock"]').count()) {
        const clock = () => text('clock.hhmm');
        await say({ type: 'educms-overrides', text: { 'clock.hour12': 'no', 'clock.timeZone': 'Asia/Tokyo' } });
        const [hour, minute] = (await clock()).split(':').map(Number);
        const tokyo = new Date(Date.now() + 9 * 3600000);
        const late = tokyo.getUTCHours() * 60 + tokyo.getUTCMinutes() - (hour % 24) * 60 - minute;
        assert([0, 1, -1439].includes(late), `${await clock()} is not the time in Tokyo`);
        await say({ type: 'educms-overrides', text: { 'clock.mode': 'manual', 'clock.time': 'Open late' } });
        assert.equal(await clock(), 'Open late');
        await say({ type: 'educms-overrides', text: {} });
        assert.match(await clock(), /^\d{1,2}:\d\d\s[AP]M$/);
      }

      // A list grows to what the board has room for; a new row is edited like the others; the drawn rows come back.
      const list = frame.locator('[data-repeat-max]');
      if (await list.count()) {
        const rows = () => list.evaluate((el) => [...el.children].map((row) => [...row.querySelectorAll('[data-field]')].map((words) => [words.dataset.field, words.textContent])));
        const asDrawn = await rows();
        const [group, , leaf] = asDrawn[0][0][0].split('.');
        const most = Number(await list.getAttribute('data-repeat-max'));
        assert(most > asDrawn.length);
        const last = `${group}.${most - 1}.${leaf}`;
        await say({ type: 'educms-overrides', text: {}, repeat: { [group]: 12 } });
        await say({ type: 'educms-overrides', text: { [last]: 'Ours' } });
        const grown = await rows();
        assert.deepEqual([grown.length, grown[most - 1][0]], [most, [last, 'Ours']]);
        await say({ type: 'educms-overrides', text: {} });
        assert.equal((await rows())[most - 1][0][1], asDrawn.at(-1)[0][1], 'a new row starts as a copy of the last one, and goes back to that');
        await say({ type: 'educms-overrides', text: {}, repeat: { [group]: 1 } });
        assert.deepEqual(await rows(), asDrawn.slice(0, 1));
        await say({ type: 'educms-overrides', text: {}, repeat: { [group]: asDrawn.length } });
        assert.deepEqual(await rows(), asDrawn);
      }

      // The board turns with its screen.
      await page.setViewportSize({ width: 1080, height: 1920 });
      await frame.waitForFunction(() => document.querySelector('.stage').dataset.orient === 'portrait');
      await page.setViewportSize({ width: 1920, height: 1080 });
      await frame.waitForFunction(() => document.querySelector('.stage').dataset.orient === 'landscape');
      assert.deepEqual(board.errors, []);
      await page.close();

      // Saved and opened again: the player and the builder get the same edits in the address.
      const again = await open(browser, origin, url, { ...edits, brand });
      ({ page, frame, say } = again);
      await edited('reopened');
      assert.equal(await token('--bg'), '#ffffff');

      // Several pictures take turns, and stand still when told to.
      if (url === boards[0]) {
        const slides = { [photo]: [drawn.photo, PHOTO] };
        const index = () => frame.locator('[data-carousel-index]').first().getAttribute('data-carousel-index');
        await say({ type: 'educms-overrides', img: slides, text: { 'carousel.intervalSeconds': '2' } });
        await frame.waitForFunction(() => document.querySelector('[data-carousel-index]')?.getAttribute('data-carousel-index') === '1', null, { timeout: 6000 });
        await say({ type: 'educms-overrides', img: slides, text: { 'carousel.autoplay': 'no', 'carousel.intervalSeconds': '2' } });
        const still = await index();
        await page.waitForTimeout(2500);
        assert.equal(await index(), still);
      }
      assert.deepEqual(again.errors, []);
      await page.close();
      checked += 1;
      console.log(engine, url, 'ok');
    }
  });
  console.log(`essentials-cms: ${checked} board and browser pairs, all editable`);
})().catch((error) => { console.error(error); process.exit(1); });
