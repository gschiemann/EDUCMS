/**
 * The alert screens at the sizes people have open (2026-12-25).
 *
 * 1325 × 758 is a 13-inch laptop's Safari window. At that size the Emergency
 * button in the left menu was partly under the name card, and the all-clear
 * control of the full-page alert view was half below the window's edge. This
 * file measures real boxes in both engines, on the production build:
 *
test.describe('/panic', () => {
  const open = async (page: Page, opts: Parameters<typeof setUp>[1] = {}) => {
    const world = await setUp(page, opts);
    await page.goto('/panic', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('panic-identity')).toHaveText(PERSON.email, { timeout: 30_000 });
    await expect(page.getByTestId('emergency-target-label')).toHaveText('All screens (24)');
    await page.waitForTimeout(400);
    return world;
  };
  const triggers = (page: Page) =>
    page.locator('button[data-mode]').evaluateAll((els) =>
      els.map((el) => { const r = el.getBoundingClientRect(); return { w: r.width, h: r.height, bottom: r.bottom }; }));

  // The smallest side of a trigger button on the page as it was before the
  // line, keep-ready card shown and no alert on: it must not get smaller.
  const PHONES = [
    { width: 390, height: 844, least: 143 },
    { width: 390, height: 664, least: 111 },
    { width: 1325, height: 758, least: 156 },
  ];
  for (const phone of PHONES) {
    test(`${phone.width}x${phone.height}: says where an alert goes before a button is pressed, and the buttons keep their size`, async ({ page }) => {
      await page.setViewportSize({ width: phone.width, height: phone.height });
      await open(page);
      await look(page, `panic-${phone.width}x${phone.height}-rest`);
      const six = await triggers(page);
      expect(six).toHaveLength(6);
      for (const b of six) {
        expect.soft(Math.min(b.w, b.h)).toBeGreaterThanOrEqual(phone.least);
        expect.soft(b.bottom).toBeLessThanOrEqual(phone.height);
      }
      await expect(page.getByTestId('panic-reach')).toHaveText(`Goes to ${SCHOOL.name}: all 24 screens`);
      await expect(page.getByTestId('panic-reach')).toBeInViewport({ ratio: 1 });
    });
  }

});
