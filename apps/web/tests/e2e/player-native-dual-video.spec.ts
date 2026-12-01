import { test, expect, type Page } from "@playwright/test";
import { bootMockPlayer, playerManifest, ok } from "./helpers/mock-player";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

const screen = "11111111-1111-4111-8111-111111111111";
const tenant = "22222222-2222-4222-8222-222222222222";
const peer = "33333333-3333-4333-8333-333333333333";
const asset = "44444444-4444-4444-8444-444444444444";
const url =
  "https://bhdaxzfalaycfopvcopm.supabase.co/storage/v1/object/public/assets/native-test.mp4";
const clip = fs.readFileSync(path.join(__dirname, "fixtures", "loop-clip.mp4"));
const sha256 = createHash("sha256").update(clip).digest("hex");

async function bootDual(page: Page, lifecycle = false) {
  await page.addInitScript(
    ({ sha256, lifecycle }) => {
      const w = window as any;
      w.__eduCmsBridgeNonce = "fake-test-nonce";
      const d = (w.__dualTest = {
        ready: false,
        committed: false,
        advance: true,
        fail: false,
        frames: 0,
        commits: [] as number[],
        stops: 0,
        prepares: 0,
        available: true,
        epoch: 1,
        reason: "codec-failed",
      });
      w.EduCmsNative = {
        sharedVideoPrepare() {
          d.prepares++;
          if (lifecycle) { d.fail = false; d.committed = false; }
        },
        sharedVideoCommit() {
          d.commits.push(document.querySelectorAll("video").length);
          d.committed = true;
        },
        sharedVideoStop() {
          d.stops++;
        },
        sharedVideoState() {
          if (d.committed && d.advance) d.frames += 15;
          return JSON.stringify({
            version: 1,
            ...(lifecycle ? { protocol: 2, availability: {
              version: 1, foreground: d.available, interactive: true, focused: true,
              focusRequired: true, uiClear: true, ready: d.available, epoch: d.epoch,
            } } : {}),
            state: d.fail
              ? "failed"
              : d.committed
                ? "presenting"
                : d.ready
                  ? "ready"
                  : "preparing",
            sessionId: "55555555-5555-4555-8555-555555555555",
            revision: "test-revision",
            sha256,
            faceIndex: 0,
            reason: d.fail ? d.reason : undefined,
            codecName: "OMX.test.avc",
            elapsedMs: (d.frames * 1000) / 30,
            loops: 0,
            output: {
              attached: true,
              visible: true,
              hardwareAccelerated: true,
              viewUpdates: d.frames,
              uniqueFrames: d.frames,
              sourcePtsUs: d.frames * 33333,
              width: 1280,
              height: 720,
              lastUpdateElapsedMs: 10000,
              ageMs: 0,
            },
          });
        },
      };
    },
    { sha256, lifecycle },
  );
  const manifest = {
    ...playerManifest(screen, "video", { loopMode: "native" }, 1, true),
    tenantId: tenant,
    nativeSharedVideo: {
      version: 1,
      screenId: screen,
      tenantId: tenant,
      primaryScreenId: screen,
      peerScreenId: peer,
      faceIndex: 0,
      revision: "test-revision",
      asset: {
        id: asset,
        url,
        sha256,
        size: clip.length,
        width: 320,
        height: 180,
        fps: 30,
      },
      transform: { orientation: "LANDSCAPE", rotation: 0, fit: "fill" },
    },
  };
  Object.assign(manifest.playlists[0].items[0], {
    asset_id: asset,
    url,
    asset_hash: sha256,
    asset_size: clip.length,
  });
  if (lifecycle) {
    (manifest as any).nativeVideo = { ...manifest.nativeSharedVideo, version: 2 };
    delete (manifest as any).nativeSharedVideo;
  }
  const manifestRef: { value: typeof manifest } = { value: manifest };
  await bootMockPlayer(page, {
    tag: "native-dual",
    kind: "video",
    videoMp4: true,
    manifest,
    identity: {
      screenId: screen,
      fingerprint: "fake-native-dual",
      deviceToken: "fake.native.dual",
    },
    videoFixtures: { [url]: "loop-clip.mp4" },
    extraRoutes: async (p) => {
      await p.route(`**/api/v1/screens/${screen}/manifest*`, (route) =>
        ok(route, manifestRef.value),
      );
      await p.addInitScript(() => {
        const Real = window.WebSocket;
        window.WebSocket = new Proxy(Real, {
          construct(target, args) {
            const socket = Reflect.construct(target, args);
            if (String(args[0]).includes("/realtime"))
              (window as any).__dualSocket = socket;
            return socket;
          },
        });
      });
    },
  });
  return { manifestRef, manifest };
}

test("a real native readiness epoch restores protocol-2 after menu pause without restarting the page", async ({ page }) => {
  await bootDual(page, true);
  await page.evaluate(() => ((window as any).__dualTest.ready = true));
  await expect(page.locator("[data-native-shared-video]")).toHaveAttribute("data-native-shared-video", "presenting");
  const before = page.url();
  await page.evaluate(() => {
    const d = (window as any).__dualTest;
    d.available = false; d.reason = "activity-paused"; d.fail = true;
  });
  await expect(page.locator("video")).toHaveCount(1);
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => (window as any).__dualTest.prepares)).toBe(1);
  await page.evaluate(() => {
    const d = (window as any).__dualTest;
    d.available = true; d.epoch++;
  });
  await expect(page.locator("[data-native-shared-video]")).toHaveAttribute("data-native-shared-video", "presenting");
  await expect(page.locator("video")).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__dualTest.prepares)).toBe(2);
  expect(await page.evaluate(() => (window as any).__dualTest.commits)).toEqual([0, 0]);
  expect(page.url()).toBe(before);
});

test("a solo video's browser element survives descriptor withdrawal and re-admission", async ({ page }) => {
  const { manifestRef } = await bootDual(page, true);
  const video = page.locator('video:visible').first();
  await expect(video).toBeVisible();
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => !v.paused && v.currentTime > 0.25)).toBe(true);
  type StableWindow = {
    __stableBrowser: Element | null;
    __eduTestRealtime: { deliver(message: unknown): void };
    __dualTest: { prepares: number; stops: number };
  };
  await page.evaluate(() => { (window as unknown as StableWindow).__stableBrowser = document.querySelector('video'); });
  const current = manifestRef.value as unknown as Record<string, unknown>;
  const descriptor = current.nativeVideo;
  const stops = await page.evaluate(() => (window as unknown as StableWindow).__dualTest.stops);
  delete current.nativeVideo;
  await page.evaluate(() => (window as unknown as StableWindow).__eduTestRealtime.deliver({ type: 'SYNC', eventId: 'solo-withdraw', timestamp: Date.now(), payload: {} }));
  await expect.poll(() => page.evaluate(() => (window as unknown as StableWindow).__dualTest.stops)).toBeGreaterThan(stops);
  expect(await page.evaluate(() => document.querySelector('video') === (window as unknown as StableWindow).__stableBrowser)).toBe(true);
  const prepares = await page.evaluate(() => (window as unknown as StableWindow).__dualTest.prepares);
  current.nativeVideo = descriptor;
  await page.evaluate(() => (window as unknown as StableWindow).__eduTestRealtime.deliver({ type: 'SYNC', eventId: 'solo-restore', timestamp: Date.now(), payload: {} }));
  await expect.poll(() => page.evaluate(() => (window as unknown as StableWindow).__dualTest.prepares)).toBeGreaterThan(prepares);
  expect(await page.evaluate(() => document.querySelector('video') === (window as unknown as StableWindow).__stableBrowser)).toBe(true);
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => !v.paused && v.currentTime > 0)).toBe(true);
});

async function push(page: Page, type: string) {
  await expect
    .poll(() =>
      page.evaluate(() => {
        const s = (window as any).__dualSocket;
        return s?.readyState === 1 && !!s.onmessage;
      }),
    )
    .toBe(true);
  await page.evaluate((type) => {
    (window as any).__dualSocket.onmessage(
      new MessageEvent("message", {
        data: JSON.stringify({
          type,
          signature: "fake-local-test-signature",
          idempotencyKey: `native-test-${type}`,
          timestamp: Date.now(),
          payload: {},
        }),
      }),
    );
  }, type);
}

test("native handoff releases the HTML decoder, proves own output and restores browser on failure without navigation", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  let navigations = 0;
  page.on("framenavigated", (f) => {
    if (f === page.mainFrame()) navigations++;
  });
  await bootDual(page);
  await expect(page.locator("video")).toHaveCount(1);
  await expect
    .poll(() =>
      page.locator("video").evaluate((v: HTMLVideoElement) => v.currentTime),
    )
    .toBeGreaterThan(0.5);
  expect(await page.evaluate(() => (window as any).__dualTest.commits)).toEqual(
    [],
  );
  const before = navigations;
  await page.evaluate(() => ((window as any).__dualTest.ready = true));
  await expect(page.locator("[data-native-shared-video]")).toHaveAttribute(
    "data-native-shared-video",
    "presenting",
  );
  await expect(page.locator("video")).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__dualTest.commits)).toEqual(
    [0],
  );
  const backgrounds = await page
    .locator("[data-native-shared-video]")
    .evaluate((el) => {
      const values = [];
      for (let node: Element | null = el; node; node = node.parentElement)
        values.push(getComputedStyle(node).backgroundColor);
      return values;
    });
  expect(backgrounds.every((x) => x === "rgba(0, 0, 0, 0)")).toBe(true);
  await page.screenshot({ path: "/tmp/dh43-native-handoff.png" });
  await page.evaluate(() => ((window as any).__dualTest.fail = true));
  await expect(page.locator("[data-native-shared-video]")).toHaveAttribute(
    "data-native-shared-video",
    "browser",
  );
  await expect(page.locator("video")).toHaveCount(1);
  await expect
    .poll(() =>
      page
        .locator("video")
        .evaluate((v: HTMLVideoElement) => !v.paused && v.currentTime > 0.5),
    )
    .toBe(true);
  await expect(page.locator('[data-edu-player-root="media"]')).toHaveCSS(
    "background-color",
    "rgb(0, 0, 0)",
  );
  await page.screenshot({ path: "/tmp/dh43-native-browser-restored.png" });
  expect(await page.evaluate(() => (window as any).__dualTest.stops)).toBe(1);
  expect(navigations).toBe(before);
  expect(errors).toEqual([]);
});

test("an emergency manifest retires active native video and all-clear restores the assigned browser video", async ({
  page,
}) => {
  const { manifestRef, manifest } = await bootDual(page);
  await page.evaluate(() => ((window as any).__dualTest.ready = true));
  await expect(page.locator("[data-native-shared-video]")).toHaveAttribute(
    "data-native-shared-video",
    "presenting",
  );
  manifestRef.value = {
    ...manifest,
    isEmergency: true,
    emergencyType: "LOCKDOWN",
    emergencySeverity: "CRITICAL",
    emergencyScope: "tenant",
    playlists: [],
  } as typeof manifest;
  await push(page, "OVERRIDE");
  await expect
    .poll(() =>
      page.evaluate(() => {
        const value = localStorage.getItem("edu_emergency_cache_v1");
        return value ? JSON.parse(value).payload?.type : null;
      }),
    )
    .toBe("LOCKDOWN");
  await expect(page.locator("[data-native-shared-video]")).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__dualTest.stops)).toBe(1);
  await expect(page.locator('[data-edu-emergency-root="fallback"]')).toBeVisible();
  await expect(page.locator("video")).toHaveCount(0);
  // The clear manifest intentionally removes the native admission. Existing browser playback is the recovery.
  const { nativeSharedVideo: _native, ...normal } = manifest;
  manifestRef.value = normal as typeof manifest;
  await push(page, "ALL_CLEAR");
  await expect(page.locator("video")).toHaveCount(1);
  await expect
    .poll(() =>
      page
        .locator("video")
        .evaluate((v: HTMLVideoElement) => !v.paused && v.currentTime > 0.5),
    )
    .toBe(true);
  await expect
    .poll(() =>
      page.evaluate(() => localStorage.getItem("edu_emergency_cache_v1")),
    )
    .toBeNull();
});

for (const source of ['native-v1', 'native-v2', 'websocket'] as const) {
  test(`emergency handoff from ${source} never mounts a regular browser video while alert details are pending`, async ({ page }) => {
    const { manifest } = await bootDual(page, source !== 'native-v1');
    await page.evaluate(() => ((window as any).__dualTest.ready = true));
    await expect(page.locator('[data-native-shared-video]')).toHaveAttribute('data-native-shared-video', 'presenting');
    await expect(page.locator('video')).toHaveCount(0);
    await page.evaluate(() => {
      const w = window as any;
      w.__emergencyWebStarts = 0;
      w.__emergencyVideoMounts = 0;
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function () { w.__emergencyWebStarts++; return play.call(this); };
      new MutationObserver(records => {
        for (const record of records) for (const node of record.addedNodes) {
          if (node instanceof Element) w.__emergencyVideoMounts += (node.matches('video') ? 1 : 0) + node.querySelectorAll('video').length;
        }
      }).observe(document.body, { childList: true, subtree: true });
    });
    const emergency = { ...manifest, isEmergency: true, emergencyType: 'LOCKDOWN', emergencySeverity: 'CRITICAL', emergencyScope: 'tenant', playlists: [] };
    await page.route(`**/api/v1/screens/${screen}/manifest*`, async route => {
      await new Promise(resolve => setTimeout(resolve, 900));
      await ok(route, emergency);
    });
    if (source === 'websocket') await push(page, 'OVERRIDE');
    else await page.evaluate(() => {
      const d = (window as any).__dualTest;
      d.reason = 'emergency-held'; d.fail = true;
    });
    // The protective surface is up and nothing regular is on the glass.
    await expect(page.locator('[data-edu-emergency-transition]')).toBeVisible();
    if (source === 'websocket') {
      // A signed OVERRIDE whose payload names no alert opens the confirmation
      // window: the pending surface (red, "EMERGENCY") until the manifest lands.
      await expect(page.locator('[data-edu-emergency-pending]')).toBeVisible();
    } else {
      // 2026-10-26 — the native watch raised the hold and the page has no
      // alert to name yet: a BLACK hold, never a red claim the page cannot
      // back (rule 10) — least of all during a drill. No pending text.
      await expect(page.locator('[data-edu-emergency-hold="true"]')).toBeVisible();
      await expect(page.locator('[data-edu-emergency-hold="true"]')).toHaveCSS('background-color', 'rgb(0, 0, 0)');
      await expect(page.locator('[data-edu-emergency-pending]')).toHaveCount(0);
    }
    await expect(page.locator('[data-edu-player-root]')).toHaveCount(0);
    // Still graded as an emergency hold by the render-proof lane.
    await expect.poll(() => page.evaluate(() => (window as any).__eduRenderProof?.().sig ?? '')).toMatch(/^pending\|em:/);
    await expect(page.locator('video')).toHaveCount(0);
    // Native watch can win the race against the page's independent alert lane.
    if (source !== 'websocket') await push(page, 'OVERRIDE');
    await expect(page.locator('[data-edu-emergency-root="fallback"]')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'LOCKDOWN', exact: true })).toBeVisible();
    expect(await page.evaluate(() => ({ starts: (window as any).__emergencyWebStarts, mounts: (window as any).__emergencyVideoMounts }))).toEqual({ starts: 0, mounts: 0 });
    await page.screenshot({ path: test.info().outputPath('direct-emergency-handoff.png'), animations: 'disabled' });
  });
}

test('a poll-only message survives the render hold without remounting its overlay', async ({ page }) => {
  await bootDual(page, true);
  await page.evaluate(() => ((window as any).__dualTest.ready = true));
  await expect(page.locator('[data-native-shared-video]')).toHaveAttribute('data-native-shared-video', 'presenting');
  await page.route('**/api/v1/emergency/messages*', route => ok(route, { active: [{
    id: 'synthetic-polled-message', type: 'TEXT_BROADCAST', severity: 'CRITICAL', textBlob: 'Synthetic emergency message', mediaUrls: [], createdAt: '2026-01-01T00:00:00Z',
  }] }));
  const message = page.getByText('Synthetic emergency message', { exact: true });
  await expect(message).toBeVisible({ timeout: 15_000 });
  await page.evaluate(() => { (window as any).__polledEmergencyRoot = document.querySelector('[data-edu-emergency-root="full"], [data-edu-emergency-root="banner"]'); });
  await expect(page.locator('[data-edu-emergency-transition]')).toBeVisible();
  await page.waitForTimeout(750); // span the paint monitor's independent scan and two paint samples
  await expect(message).toBeVisible();
  await expect(page.locator('video')).toHaveCount(0);
  expect(await page.evaluate(() => {
    const root = (window as any).__polledEmergencyRoot;
    return !!root?.isConnected && root === document.querySelector('[data-edu-emergency-root="full"], [data-edu-emergency-root="banner"]');
  })).toBe(true);
});

// 2026-11-27 — a media playlist committed WHILE a broadcast banner is held.
// Content keeps playing under an INFO / WARN banner, and on a native-first app
// (protocol 4) the engine is decided before the mount: the hardware engine
// from frame 0, never a web lap first. The manifest apply used to commit that
// playlist with no native descriptor (it read "any hold", and a banner raises
// the display hold too), so the web <video> mounted and played, and the next
// same-content manifest restored the descriptor: the glass went from web to
// native for the same content. One takeover per content, never a flip.
//
// The app here is a recording native channel (as emergency-path.spec.ts 8e–8i
// use): it records every post with its time, answers `sharedVideoState` as a
// protocol-4 native-first app, and presents whatever the page intends.
test("a video playlist committed under a held broadcast banner starts on the native engine and never mounts a web video", async ({ page }) => {
  test.setTimeout(120_000);
  type Post = { method: string; args: unknown[]; at: number };
  type D5Window = {
    __d5: { posted: Post[]; videoMounts: number; webStarts: number };
    __eduTestRealtime: { deliver(message: unknown): void };
  };
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    const d5 = { posted: [] as Array<Record<string, unknown>>, videoMounts: 0, webStarts: 0 };
    w.__d5 = d5;
    let listener: ((ev: { data: string }) => void) | null = null;
    let session: { screenId: string; revision: string; sha256: string; assetId: string; lease: string } | null = null;
    let frames = 0;
    w.EduCmsNativeChannel = {
      postMessage: (m: string) => {
        let p: { id?: unknown; method?: unknown; args?: unknown[] };
        try { p = JSON.parse(m); } catch { return; /* not JSON: ignore */ }
        d5.posted.push({ ...p, at: Date.now() });
        if (p.method === 'sharedVideoPrepare') {
          let c: Record<string, string> = {};
          try { c = JSON.parse(String((p.args ?? [])[(p.args ?? []).length - 1])); } catch { /* a non-JSON argument is not a v4 command */ }
          if (c.op === 'intend') session = { screenId: c.screenId, revision: c.revision, sha256: c.sha256, assetId: c.assetId, lease: c.lease };
          if (c.op === 'release') session = null;
        }
        if (p.method === 'sharedVideoState' && typeof p.id === 'string') {
          if (session) frames += 15;
          const state = {
            version: 1, protocol: 2, protocolMax: 4, broadcastBannerVersion: 1,
            device: { nativeSolo: true, nativeFirst: true },
            ...(session ? {
              state: 'presenting', sessionId: '55555555-5555-4555-8555-555555555555',
              revision: session.revision, sha256: session.sha256, faceIndex: 0, lease: session.lease,
              intent: { screenId: session.screenId, revision: session.revision, sha256: session.sha256, assetId: session.assetId, start: 'now' },
              output: { attached: true, visible: true, hardwareAccelerated: true, viewUpdates: frames, uniqueFrames: frames,
                sourcePtsUs: frames * 33333, width: 320, height: 180, lastUpdateElapsedMs: 10000, ageMs: 0 },
            } : { state: 'idle' }),
          };
          const reply = JSON.stringify({ id: p.id, ok: true, result: JSON.stringify(state) });
          setTimeout(() => listener?.({ data: reply }), 0);
        }
      },
      addEventListener: (type: string, fn: (ev: { data: string }) => void) => { if (type === 'message') listener = fn; },
    };
    w.__eduCmsNativeChannelMethods = ['sharedVideoState', 'sharedVideoPrepare', 'sharedVideoCommit', 'sharedVideoStop', 'displayEmergencyHold', 'heartbeat'];
    // Every web <video> that ever enters this document, and every play() on one.
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () { d5.webStarts++; return play.call(this); };
    new MutationObserver((records) => {
      for (const record of records) for (const node of Array.from(record.addedNodes)) {
        if (node instanceof Element) d5.videoMounts += (node.matches('video') ? 1 : 0) + node.querySelectorAll('video').length;
      }
    }).observe(document, { childList: true, subtree: true });
  });

  const images = { ...playerManifest(screen, "images"), tenantId: tenant, sync: { enabled: false } };
  const video = {
    ...playerManifest(screen, "video", { loopMode: "native" }, 1, true), tenantId: tenant, sync: { enabled: false },
    nativeVideo: {
      version: 2, screenId: screen, tenantId: tenant, faceIndex: 0, revision: "d5-revision", nativeFirst: true,
      asset: { id: asset, url, sha256, size: clip.length, width: 320, height: 180, fps: 30 },
      transform: { orientation: "LANDSCAPE", rotation: 0, fit: "fill" },
    },
  };
  Object.assign(video.playlists[0].items[0], { asset_id: asset, url, asset_hash: sha256, asset_size: clip.length });
  let current: typeof images | typeof video = images;
  let manifestRequests = 0;
  const BANNER = "Early dismissal at 1 PM";
  const expiresAt = Math.floor(Date.now() / 1000) + 300;
  const messages = { active: [] as unknown[] };
  await bootMockPlayer(page, {
    tag: "native-d5", kind: "images", manifest: images, query: "&client=android",
    identity: { screenId: screen, fingerprint: "fake-native-d5", deviceToken: "fake.native.d5" },
    videoFixtures: { [url]: "loop-clip.mp4" },
    extraRoutes: async (p) => {
      await p.route(`**/api/v1/screens/${screen}/manifest*`, (route) => {
        manifestRequests++;
        return route.fulfill({
          status: 200, contentType: "application/json",
          headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Expose-Headers": "ETag", ETag: current === images ? '"d5-images"' : '"d5-video"' },
          body: JSON.stringify(current),
        });
      });
      await p.route("**/api/v1/emergency/messages*", (route) =>
        ok(route, { tenantId: tenant, tenantStatus: "INACTIVE", tenantPlaylistId: null, active: messages.active }));
    },
  });
  const d5 = () => page.evaluate(() => {
    const d = (window as unknown as D5Window).__d5;
    return { videoMounts: d.videoMounts, webStarts: d.webStarts };
  });
  const postsSince = (t: number) => page.evaluate((since) => (window as unknown as D5Window).__d5.posted.filter((p) => p.at > since), t);
  const v4 = (posts: Post[]) => posts.filter((p) => p.method === "sharedVideoPrepare").map((p) => {
    try { return JSON.parse(String(p.args[p.args.length - 1])) as Record<string, unknown>; } catch { return {}; }
  });
  const intends = (posts: Post[]) => v4(posts).filter((c) => c.version === 4 && c.op === "intend");
  const holds = (posts: Post[]) => posts.filter((p) => p.method === "displayEmergencyHold").map((p) => p.args);
  const deliver = (message: Record<string, unknown>) => page.evaluate((m) => (window as unknown as D5Window).__eduTestRealtime.deliver(m), message);

  // Baseline: an image playlist is on the glass, nothing native.
  await expect(page.locator('img[src*="slide-"]:visible').first()).toBeVisible({ timeout: 30_000 });
  expect(await d5()).toEqual({ videoMounts: 0, webStarts: 0 });

  // The broadcast: a banner over the running content, banner posture on the app.
  const tBanner = Date.now();
  messages.active = [{ id: "bcast-d5", type: "TEXT_BROADCAST", severity: "INFO", textBlob: BANNER, mediaUrls: [], audioUrl: null,
    scopeType: "tenant", scopeId: tenant, expiresAt, createdAt: new Date().toISOString(), triggeredByUserId: "u1" }];
  await deliver({ type: "TEXT_BROADCAST", timestamp: Date.now(), eventId: "d5-banner", signature: "fake-sig",
    payload: { messageId: "bcast-d5", severity: "INFO", text: BANNER, expiresAt } });
  const banner = page.locator('[data-edu-emergency-root="banner"]');
  await expect(banner).toBeVisible({ timeout: 5_000 });
  await expect.poll(async () => holds(await postsSince(tBanner))[0] ?? null).toEqual([true, true]);
  await expect(page.locator("[data-edu-emergency-transition]")).toHaveCount(0);

  // The schedule moves to a solo video while the banner is held.
  const tVideo = Date.now();
  const before = manifestRequests;
  current = video;
  await deliver({ type: "SYNC", eventId: "d5-video", timestamp: Date.now(), payload: {} });
  await expect.poll(() => manifestRequests).toBeGreaterThan(before);
  await expect.poll(async () => intends(await postsSince(tVideo)).map((c) => [c.sha256, c.revision, c.start]), {
    message: "the playlist committed under the banner must start on the native engine: one intend for its file, at once",
    timeout: 15_000,
  }).toEqual([[sha256, "d5-revision", "now"]]);
  await expect(page.locator("[data-native-first]")).toHaveAttribute("data-native-first", "presenting", { timeout: 15_000 });
  expect(await d5(), "no web <video> may ever mount (or play) for content the native engine shows").toEqual({ videoMounts: 0, webStarts: 0 });
  // The hold itself is untouched: still raised, still banner posture, the banner still on the glass.
  await expect(banner).toBeVisible();
  await expect(banner).toContainText(BANNER);
  const afterCommit = holds(await postsSince(tVideo));
  expect(afterCommit.length).toBeGreaterThan(0);
  expect(afterCommit.every((a) => a[0] === true && a[1] === true), "every hold post under the banner is a banner-posture raise").toBe(true);

  // The next same-content manifest (what used to restore the descriptor and flip the glass): nothing changes.
  const tAgain = Date.now();
  const again = manifestRequests;
  await deliver({ type: "SYNC", eventId: "d5-video-again", timestamp: Date.now(), payload: {} });
  await expect.poll(() => manifestRequests).toBeGreaterThan(again);
  await page.waitForTimeout(1_500); // three native polls: an engine change would have happened by now
  await expect(page.locator("[data-native-first]")).toHaveAttribute("data-native-first", "presenting");
  expect(await d5(), "still no web <video> after the next manifest").toEqual({ videoMounts: 0, webStarts: 0 });
  const later = v4(await postsSince(tAgain));
  expect(later.filter((c) => c.op === "release"), "the page never releases the session it started").toEqual([]);
  expect(later.filter((c) => c.op === "intend").every((c) => c.sha256 === sha256 && c.revision === "d5-revision")).toBe(true);
  await expect(banner).toBeVisible();
});
