import { test, expect, type Page, type Route } from "@playwright/test";
import { E2E_ORIGIN } from './helpers/e2e-origin';
import fs from "node:fs";
import path from "node:path";

const SCHOOL = "e2e-homebuilder";
const BOARD = "/templates/custom/brookfield/07-tour-takeaway.html";
const ASSETS = "/templates/signage/corporate/homebuilder/_assets/";
const CORS = {
  "Access-Control-Allow-Origin": E2E_ORIGIN,
  "Access-Control-Allow-Credentials": "true",
  "Access-Control-Allow-Headers":
    "authorization,content-type,x-csrf-token,x-requested-with",
  "Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
};
const catalog = JSON.parse(
  fs.readFileSync(
    path.resolve(
      __dirname,
      "../../../../docs/templates/homebuilder-install-manifest.json",
    ),
    "utf8",
  ),
) as Array<{ id: string; url: string; orientation: string }>;

async function openBuilder(page: Page, portrait = false, saved: Record<string, unknown> = {}) {
  const user = {
    id: "homebuilder-user",
    email: "homebuilder@example.com",
    role: "SCHOOL_ADMIN",
    tenantId: SCHOOL,
    canTriggerPanic: false,
  };
  const tpl = {
    id: "homebuilder-board",
    name: "Model tour",
    tenantId: SCHOOL,
    isSystem: false,
    screenWidth: portrait ? 2160 : 3840,
    screenHeight: portrait ? 3840 : 2160,
    bgColor: "#fff",
    scenes: [],
    zones: [
      {
        id: "tour-zone",
        templateId: "homebuilder-board",
        name: "Board",
        widgetType: "EXTERNAL_HTML",
        x: 0,
        y: 0,
        width: 100,
        height: 100,
        zIndex: 1,
        sortOrder: 0,
        defaultConfig: { url: BOARD, ...saved },
        sceneId: null,
      },
    ],
  };
  await page.addInitScript(() =>
    localStorage.setItem("edu_cms_eula_accepted_v1.0", "1"),
  );
  const json = (route: Route, body: unknown) =>
    route.fulfill({
      contentType: "application/json",
      headers: CORS,
      body: JSON.stringify(body),
    });
  let savedConfig: Record<string, unknown> | null = null;
  const currentTemplate = () => ({ ...tpl, zones: tpl.zones.map(z => ({ ...z, defaultConfig: savedConfig ?? z.defaultConfig })) });
  await page.route(/^http:\/\/api\.invalid\//, (route) => {
    if (route.request().method() === "OPTIONS")
      return route.fulfill({ status: 204, headers: CORS });
    const endpoint = new URL(route.request().url()).pathname.replace(
      "/api/v1",
      "",
    );
    // Save is one request since 2026-12-12 (…/document, carrying the layout); …/zones is the older-API fallback.
    if ((endpoint === "/templates/homebuilder-board/zones" || endpoint === "/templates/homebuilder-board/document") && route.request().method() === "PUT") {
      const payload = route.request().postDataJSON();
      savedConfig = payload.zones[0].defaultConfig;
      return json(route, currentTemplate());
    }
    const body =
      endpoint === "/auth/me"
        ? user
        : endpoint === "/branding/me"
          ? {}
          : endpoint.startsWith("/templates/homebuilder-board")
            ? currentTemplate()
            : endpoint === "/templates"
              ? [tpl]
              : endpoint.startsWith("/tenants")
                ? [
                    {
                      id: SCHOOL,
                      name: "Homebuilder test",
                      slug: SCHOOL,
                      vertical: "CORPORATE",
                    },
                  ]
                : [];
    return json(route, body);
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`/${SCHOOL}/templates/builder/homebuilder-board`);
  const frame = page
    .locator('[data-zone-id="tour-zone"] iframe')
    .contentFrame();
  await expect(
    frame.locator('[data-imgslot="tour.image"] img').last(),
  ).toBeVisible({ timeout: 20_000 });
  await frame.locator('[data-imgslot="tour.image"]').click();
  await expect(
    page
      .locator('[data-edit-img="tour.image"]')
      .getByRole("button", { name: "Add photos from library" }),
  ).toBeVisible();
  return frame;
}

test("standard controls change the actual template preview, including reorder, fit, transition, focus and clearing", async ({
  page,
}, info) => {
  const frame = await openBuilder(page);
  const gallery = page.locator('[data-edit-img="tour.image"]');
  expect(
    await gallery.getByRole("button", { name: "Drag to reorder" }).count(),
  ).toBe(3);
  await gallery.getByRole("combobox").first().selectOption("contain");
  await expect
    .poll(() =>
      frame
        .locator('[data-imgslot="tour.image"] img')
        .last()
        .evaluate((img) => getComputedStyle(img).objectFit),
    )
    .toBe("contain");
  const handle = gallery
    .getByRole("button", { name: "Drag to reorder" })
    .first();
  await handle.scrollIntoViewIfNeeded();
  const from = await handle.boundingBox();
  const to = await gallery.getByRole('button', { name: 'Drag to reorder' }).nth(1).boundingBox();
  await page.mouse.move(from!.x + from!.width / 2, from!.y + from!.height / 2);
  await page.mouse.down();
  await page.mouse.move(to!.x + to!.width / 2, to!.y + to!.height / 2 + 5, { steps: 12 });
  await page.mouse.up();
  await expect(gallery.locator("span.font-mono").first()).toHaveText(
    "bonus-room.jpg",
  );
  await expect(
    frame.locator('[data-imgslot="tour.image"] img').last(),
  ).toHaveAttribute("src", `${ASSETS}bonus-room.jpg`);
  const duration = page
    .getByText("Show each photo for (seconds)", { exact: true })
    .locator("..")
    .locator("input");
  await duration.fill("1");
  const transition = page
    .getByText("Transition between photos", { exact: true })
    .locator("..")
    .locator("select");
  await transition.selectOption("slide-right");
  await expect(frame.locator('[data-field="carousel.transition"]')).toHaveText(
    "slide-right",
  );
  await expect
    .poll(() =>
      frame
        .locator('[data-imgslot="tour.image"] [data-native-image-carousel]')
        .getAttribute("data-carousel-index"),
    )
    .not.toBe("0");
  await gallery.getByText("Advanced image settings", { exact: true }).click();
  await gallery
    .getByText("Image focus", { exact: true })
    .locator("..")
    .locator("select")
    .selectOption("right center");
  await expect
    .poll(() =>
      frame
        .locator('[data-imgslot="tour.image"] img')
        .last()
        .evaluate((img) => getComputedStyle(img).objectPosition),
    )
    .toBe("100% 50%");
  await page.screenshot({
    path: info.outputPath("standard-homebuilder-editor.png"),
    fullPage: true,
  });
  for (let i = 0; i < 3; i++)
    await gallery
      .getByRole("button", { name: "Remove", exact: true })
      .first()
      .click();
  await expect(
    frame.locator('[data-imgslot="tour.image"] [data-native-image-carousel]'),
  ).toHaveCount(0);
  await expect
    .poll(() =>
      frame
        .locator('[data-imgslot="tour.image"]')
        .evaluate((el) => getComputedStyle(el).backgroundImage),
    )
    .toBe("none");
});

for (const portrait of [false, true]) {
  test("canvas text moves, deletes, restores and saves independently of its scene (" + (portrait ? "portrait" : "landscape") + ")", async ({ page }, info) => {
    const frame = await openBuilder(page, portrait);
    await expect(frame.locator("html")).toHaveAttribute("data-educms-layout-edit", "");
    const caption = frame.locator('[data-field="tour.photoCaption"]');
    await expect(caption).toBeVisible();
    const bar = page.locator('[data-builder-bottom-bar]');
    const canvas = page.locator('[data-template-canvas]');
    await expect(bar.getByRole('group', { name: 'Media controls', exact: true })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await frame.locator('html').evaluate(() => document.fonts.ready);
    // Let the toolbar's ResizeObserver and the board's fit pass both paint.
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await expect.poll(() => frame.locator('.stage').evaluate(el => Math.abs(el.getBoundingClientRect().width - innerWidth))).toBeLessThan(1);
    const imageCanvas = (await canvas.boundingBox())!;
    await caption.click();
    // A selected text element keeps rotate, order and Delete behind one "Rotate, order and delete"
    // button, so the bar stays on one row (b8e294f3b, 2026-12-11 — before that Delete sat in the bar).
    await expect(bar.getByRole('button', { name: 'Rotate, order and delete', exact: true })).toBeVisible();
    await frame.locator('html').evaluate(() => document.fonts.ready);
    await expect.poll(() => frame.locator('.stage').evaluate(el => Math.abs(el.getBoundingClientRect().width - innerWidth))).toBeLessThan(1);
    // Changing selection controls must not enlarge the portrait canvas.
    await expect.poll(async () => (await canvas.boundingBox())!.height - imageCanvas.height).toBeLessThan(1);
    const before = (await caption.boundingBox())!;
    const stage = (await frame.locator('.stage').boundingBox())!;
    // Wide captions have less than 40 screen pixels of room in portrait.
    // Exercise an exact drag inside the board rather than its edge clamp.
    const dx = Math.min(40, Math.floor(stage.x + stage.width - before.x - before.width) - 2);
    expect(dx).toBeGreaterThan(10);
    const positionError = (x: number, y: number) => async () => {
      const current = await caption.boundingBox();
      // A saved text override reloads the iframe; poll until it paints again.
      return current ? Math.max(Math.abs(current.x - before.x - x), Math.abs(current.y - before.y - y)) : Infinity;
    };
    const relativePosition = async () => {
      const current = await caption.boundingBox();
      const currentStage = await frame.locator('.stage').boundingBox();
      return current && currentStage ? {
        x: (current.x - currentStage.x) / currentStage.width,
        y: (current.y - currentStage.y) / currentStage.height,
      } : null;
    };
    await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
    await page.mouse.down();
    await page.mouse.move(before.x + before.width / 2 + dx, before.y + before.height / 2 - 15, { steps: 12 });
    await page.mouse.up();
    await expect.poll(positionError(dx, -15)).toBeLessThan(2);
    // The move is saved as a text style, and a text style is part of the
    // board's address: the frame is loaded again, and the board's own script
    // places the text a moment after the new document paints. The drag has
    // already moved the text in the OLD document, so the poll above passes
    // there. A position read in the new document before its script ran is the
    // text's AUTHORED position, and the comparison after the reload was then
    // off by exactly the drag — now and then, when the machine was busy. So:
    // the reloaded frame first, its script ready, the text placed — then the
    // position, which must be where the drag put it.
    await expect(page.locator('[data-zone-id="tour-zone"] iframe')).toHaveAttribute('src', /[?&]textStyles=/);
    await expect(frame.locator("html")).toHaveAttribute("data-educms-layout-edit", "");
    await expect.poll(positionError(dx, -15)).toBeLessThan(2);
    const moved = (await relativePosition())!;
    const dragged = { x: (before.x + dx - stage.x) / stage.width, y: (before.y - 15 - stage.y) / stage.height };
    expect(Math.max(Math.abs(moved.x - dragged.x) * stage.width, Math.abs(moved.y - dragged.y) * stage.height)).toBeLessThan(2);
    await bar.getByRole('button', { name: 'Undo (Ctrl/⌘+Z)', exact: true }).click();
    await expect.poll(positionError(0, 0)).toBeLessThan(2);
    await bar.getByRole('button', { name: 'Redo (Ctrl/⌘+Y)', exact: true }).click();
    await expect.poll(positionError(dx, -15)).toBeLessThan(2);
    // Redo loaded the frame again; a press before it is armed selects nothing.
    await expect(frame.locator("html")).toHaveAttribute("data-educms-layout-edit", "");
    await caption.click();
    await bar.getByRole('button', { name: 'Rotate, order and delete', exact: true }).click();
    await bar.getByRole('group', { name: 'Rotate, order and delete' }).getByRole('button', { name: 'Delete text element', exact: true }).click();
    await expect(caption).not.toBeVisible();
    await expect(frame.locator('.stage')).toHaveCount(1);
    await expect(frame.locator('[data-field="tour.title"]')).toBeVisible();
    const saving = page.waitForRequest(r => /\/templates\/homebuilder-board\/(zones|document)$/.test(r.url()) && r.method() === 'PUT');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    const payload = (await saving).postDataJSON();
    expect(payload.zones).toHaveLength(1);
    const savedStyle = payload.zones[0].defaultConfig._styles['tour.photoCaption'];
    expect(savedStyle).toMatchObject({ hidden: true, offsetX: expect.any(Number), offsetY: expect.any(Number) });
    // What is saved is the drag itself, in the design's own pixels — not
    // merely "a number": the board is drawn at design size and scaled to fit.
    const designPerScreenPx = (portrait ? 2160 : 3840) / stage.width;
    expect(Math.abs(savedStyle.offsetX - dx * designPerScreenPx)).toBeLessThan(1);
    expect(Math.abs(savedStyle.offsetY - -15 * designPerScreenPx)).toBeLessThan(1);
    await expect(page.getByRole('button', { name: 'Saved · Put on a screen', exact: true })).toBeVisible();
    await page.reload();
    await expect(page.locator('[data-edit-field="tour.photoCaption"]')).toBeVisible({ timeout: 20_000 });
    await expect(caption).not.toBeVisible();
    await page.locator('[data-edit-field="tour.photoCaption"]').getByRole('button', { name: /^Restore / }).click();
    await expect(caption).toBeVisible();
    // Reopening fits the canvas to its current toolbar. The text's saved
    // position within the actual rendered board must remain identical.
    await expect.poll(async () => {
      const current = await relativePosition();
      return current ? Math.max(Math.abs(current.x - moved.x), Math.abs(current.y - moved.y)) : Infinity;
    }).toBeLessThan(0.001);
    await page.screenshot({ path: info.outputPath('canvas-text-moved-' + (portrait ? 'portrait' : 'landscape') + '.png'), fullPage: true });
  });
}

test("a moved text stays moved on a board whose photo was replaced", async ({ page }) => {
  // A replaced photo makes the renderer post the pictures into the board on
  // every frame load. The board's text layout used to read that message as
  // "there are no text styles" and put every moved text back.
  const frame = await openBuilder(page, false, {
    imageOverrides: { "tour.image": `${ASSETS}bonus-room.jpg` },
    textOverrides: { "media.tour.image.slides": JSON.stringify([`${ASSETS}bonus-room.jpg`]) },
    _styles: { "tour.photoCaption": { offsetX: 240, offsetY: -180 } },
  });
  const caption = frame.locator('[data-field="tour.photoCaption"]');
  await expect(caption).toBeVisible();
  await expect(
    frame.locator('[data-imgslot="tour.image"] img').last(),
  ).toHaveAttribute("src", `${ASSETS}bonus-room.jpg`);
  const offset = () =>
    caption.evaluate((el) => {
      const m = new DOMMatrix(getComputedStyle(el).transform);
      return [m.e, m.f];
    });
  // The pictures are posted on the frame's load event and again when the
  // board announces itself; both have landed well inside this wait.
  await page.waitForTimeout(750);
  expect(await offset()).toEqual([240, -180]);
  // A later picture change (fit) posts the pictures again without reloading
  // the frame; the text must still be where it was saved.
  const gallery = page.locator('[data-edit-img="tour.image"]');
  await gallery.getByRole("combobox").first().selectOption("contain");
  await expect
    .poll(() =>
      frame
        .locator('[data-imgslot="tour.image"] img')
        .last()
        .evaluate((img) => getComputedStyle(img).objectFit),
    )
    .toBe("contain");
  await page.waitForTimeout(300);
  expect(await offset()).toEqual([240, -180]);
});

test("all newly installed designs paint photos, logos and floor plans in the real opaque-origin sandbox", async ({
  page,
}) => {
  test.setTimeout(120_000);
  // A static host keeps the marketing page's delayed React hydration from
  // replacing the iframe inserted by setContent during this board-only check.
  await page.route('**/__homebuilder_test_host', route => route.fulfill({
    contentType: 'text/html', body: '<!doctype html><title>Board test host</title>',
  }));
  await page.goto('/__homebuilder_test_host');
  for (const record of catalog) {
    await page.setViewportSize(
      record.orientation === "PORTRAIT"
        ? { width: 720, height: 1280 }
        : { width: 1280, height: 720 },
    );
    await page.setContent(
      `<iframe title="Board" sandbox="allow-scripts" src="${E2E_ORIGIN}${record.url}?freeze=1" style="position:absolute;top:0;left:0;width:100%;height:100%;border:0"></iframe>`,
    );
    const frame = page.frameLocator("iframe");
    await expect(
      frame.locator("[data-native-image-carousel]").first(),
      record.id,
    ).toBeAttached();
    await expect
      .poll(
        () =>
          frame
            .locator("[data-native-image-carousel] img")
            .evaluateAll(
              (imgs) =>
                imgs.length > 0 &&
                imgs.every(
                  (img) =>
                    (img as HTMLImageElement).complete &&
                    (img as HTMLImageElement).naturalWidth > 0,
                ),
            ),
        { message: record.id },
      )
      .toBe(true);
    await expect
      .poll(
        () =>
          frame.locator("[data-native-image-carousel]").evaluateAll((nodes) =>
            nodes.some(node => node.getBoundingClientRect().width > 0) && nodes.every((node) => {
              const img = node.querySelector("img:last-of-type")!;
              const box = img.getBoundingClientRect();
              if (node.getBoundingClientRect().width === 0) return true; // Authored portrait-only logo is hidden in landscape.
              return (
                box.width > 0 &&
                box.height > 0 &&
                getComputedStyle(img).opacity === "1"
              );
            }),
          ),
        { message: `${record.id} visible image frame` },
      )
      .toBe(true);
  }
});

test("a slow next photo holds the decoded current frame until the replacement is ready", async ({
  page,
}) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/delayed-slide.svg", async (route) => {
    await gate;
    await route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><rect width="300" height="200" fill="red"/></svg>',
    });
  });
  const enc = (value: unknown) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  await page.goto(
    `${BOARD}?img=${enc({ "tour.image": [`${ASSETS}bedroom.jpg`, "/delayed-slide.svg"] })}&text=${enc({ "carousel.intervalSeconds": "1", "carousel.transition": "cut" })}`,
    { waitUntil: "domcontentloaded" },
  );
  const carousel = page.locator(
    '[data-imgslot="tour.image"] [data-native-image-carousel]',
  );
  await expect(carousel).toHaveAttribute("data-carousel-index", "0");
  await expect
    .poll(() =>
      carousel
        .locator("img")
        .last()
        .evaluate((img) => (img as HTMLImageElement).naturalWidth),
    )
    .toBeGreaterThan(0);
  await page.waitForTimeout(1500); // Cross the configured interval while the next request remains blocked.
  await expect(carousel).toHaveAttribute("data-carousel-index", "0");
  await expect(carousel.locator("img").last()).toHaveAttribute(
    "src",
    `${ASSETS}bedroom.jpg`,
  );
  release();
  await expect(carousel).toHaveAttribute("data-carousel-index", "1");
  await expect(carousel.locator("img").last()).toHaveAttribute(
    "src",
    "/delayed-slide.svg",
  );
});
