# 2026-12-14 — the three red browser specs on master, and the WebKit shard that runs out of time

Base: `master` at e5206fdb2. CI run 49256041954. Branch `claude/broader-ci-red-specs`.
Everything below was reproduced locally the way CI runs it: workspace packages built,
`pnpm --filter web build` with `NEXT_PUBLIC_API_URL=http://api.invalid/api/v1`, then
`E2E_PREBUILT=1 … playwright test --config playwright.config.ts`, with the pinned
Playwright 1.59.1 and its own browsers (chromium-headless-shell 1217, WebKit 2272).

| Spec | Verdict | Changed |
|---|---|---|
| `local-dashboard-layout.spec.ts:60` (4 tests × 2 engines) | product regressed when a fifth step was added; the card is made to fit again | `DashboardOnramp.tsx` (phone classes only) |
| `passkey-phone-setup.spec.ts:289` (Chromium) | the spec's sequence is stale; the sign-in page is right | the spec only |
| `streaming-widget.spec.ts:197` (WebKit) | the CI's WebKit cannot present the Mux asset, alone or in pairs; the widget is not at fault | the spec only |

No product code under auth, the player, the emergency path or the streaming widget changed.
No workflow, baseline, timeout, schema, API or dependency changed.

---

## 1. "Getting started" card on a phone: 370 px against `< 330`

**Root cause.** `edea709` (2026-12-09, PR #417, "a name-and-language first step") added a
fifth onramp step, "Add your name and language", for every admin without a name on file.
The card's phone layout was sized for four steps: each row 48 px (10 px padding + a 24 px
circle pushed down 2 px + border) with 8 px between rows. Four rows = 314 px; the fifth row
adds 56 → 370 px. `28c1227` (2026-12-12) updated the spec to expect five links and left the
height budget for the Lead. The limit protects what the owner works on: the phone dashboard
stays compact.

**Decision: (a).** The content gain was intended, but five steps fit under 330 cleanly, so
the product is made to fit again; the spec is unchanged.

**Change** (`apps/web/src/components/dashboard/DashboardOnramp.tsx`, phone only; every
`sm:` value is what it was):
- each step row: `min-h-[44px] items-center px-2.5 py-1.5` (was `items-start p-2.5`), and the
  number circle's `mt-0.5` applies only from `sm` up: the row is 44 px, a full tap target,
  and the title is now centred on the circle (before it sat above the centre)
- between rows `space-y-1` (was `space-y-2`); the list starts `mt-1.5` under the progress line (was `mt-3`)

Every step is still a link, every string comes from the same keys (en/es/zh untouched), a
longer translation grows a row instead of clipping (`min-h`, not `h`).

**Numbers** (expanded card, the spec's fixture):

| | Chromium 320 | Chromium 390 | WebKit 320 | WebKit 390 | desktop 1440 (both) |
|---|---|---|---|---|---|
| before | 370 | 370 | 369.98 | 369.98 | 524 |
| after | 328 | 328 | 327.98 | 327.98 | 524 (unchanged) |

Rows: 48 → 44 px at phone width; 72 px on desktop before and after.

Screenshots (card only, expanded): `2026-12-14-broader-ci-red-specs/{before,after}-{chromium,webkit}-{320,390,1440}-card.png`.

**Red → green.** Master: 4 failed per engine (`Received: 370` / `369.984375`). Branch: all 8
layout tests pass in both engines; `operator-followups.spec.ts` (the other onramp spec) 4 passed.

**Note.** 328 is 2 px under the limit. A sixth step will not fit; at that point the card
needs a different phone design (for example, only the next step plus "show all"), not a
bigger number.

---

## 2. Passkey phone setup: `#login-password` never appears on the "next visit"

**Reproduced** on master, Chromium: the failure is the SECOND `signInWithPassword` (the
next visit, after the passkey was created and `sessionStorage` cleared), not the first.

**What the page shows at that moment** (error-context page snapshot): the step-2 PASSKEY
step: "This device has a passkey for this account…", "Keep me signed in", **Use your
passkey**, **Use your password instead**. No password field.

**Root cause.** `d6a9b40` (2026-12-11), on the owner's instruction ("login should start with
just email and then next page knows if u got passkey or needs password"), made step 2 the
passkey step when this device remembers a passkey for the address
(`PASSKEY_FIRST_ON_KNOWN_DEVICE = true`). The spec had just made this device remember one,
so the page behaves as designed. That commit updated the Jest twin
(`src/app/login/__tests__/passkey-phone-setup.test.tsx`, `toSecondStepOnKnownDevice`) but
not this e2e spec. **The product is right; nothing under auth was changed.**

**Change** (`apps/web/tests/e2e/passkey-phone-setup.spec.ts`): `signInWithPassword(page, { knownDevice: true })`
for the next visit. It now first asserts the passkey step (`sign-in-step-passkey`) with its
"Use your passkey" button and NO password field, then takes "Use your password instead",
the same route as the Jest twin. Everything the test asserted after that (only "Use your
passkey" at the second factor, one tap with the real credential, the same credential id) is
unchanged. The spec now proves more: the passkey-first step on a remembered device.

**Red → green.** Master: 1 failed (`#login-password` not found, 30 s). Branch: the three
tests pass (2 Chromium, 1 WebKit; the other 3 are by-design engine skips).

**For the owner/Lead.** On a remembered device the one tap the owner asked for is now the
step-2 "Use your passkey" (passwordless). No real-browser test drives that path end to end:
this spec's mocks refuse `/auth/passkeys/login/options`. Worth a separate spec (auth area:
needs your go).

---

## 3. Two streams in WebKit: "stream 0 frames advanced (1 → 1)"

**It is not about two streams, and not about the widget.** The CI's WebKit cannot present
the Mux test asset at all.

Evidence, all local, Playwright WebKit 2272 (Linux, GStreamer media stack):

1. **The widget, one stream vs two** (proof sampled every second for 30 s):
   - Mux alone in a half-screen zone: frames stuck at 2 while `currentTime` runs at 1 s/s,
     readyState 4, buffer 30 s, `dropped 1727 / total 72`; phase playing → stalled →
     reconnect (frames +7 during the reconnect) → stalled again, round after round.
   - bipbop alone: 25–30 frames/s, dropped 0.
   - both together: bipbop 25–30 frames/s, Mux exactly as when alone.
   The stall recovery did what it is built to do: after 8 s without a frame it tore the
   session down and reconnected with backoff; each new session hit the same wall.
2. **Bare hls.js, no VenueOS code**, one video, 4 s window, Mux renditions forced:
   184p and 288p (Baseline H.264) +120 frames; 480p and 720p (High H.264) **+0**.
   Chromium 1217, same 480p: +182.
3. **Synthetic 848x480 streams** (ffmpeg/x264, 12 s, through hls.js unless noted), 6 s:
   Baseline 170 frames; Main 6; High 6; High progressive MP4 172; High without B-frames
   170; High with B-frames but **no audio track** 168; High with 1 B-frame + muxed audio 8.
   So: H.264 with B-frames whose audio is muxed in the same segments, through Media Source
   Extensions, is not presented by this WebKit build. The Mux asset is exactly that
   (High, B-frame reorder depth 2, muxed AAC). bipbop has B-frames but its audio is a
   separate rendition, and plays.

**Why it never touches a customer screen.** Playwright's WebKit on Linux has no native HLS,
so the widget's engine choice (`pickHlsEngine`: Apple WebKit with native HLS → native) falls
to hls.js. A real Mac or iPhone plays HLS natively (AVFoundation) and never takes this path;
Chromium, Android WebView and Taurus use hls.js on Chromium's decoder, which plays the asset
(Chromium run above, and the Chromium spec). No product change is warranted, and none was made.

**Why it looked flaky.** On the unchanged spec, 3 repeats in WebKit: 2 failed, 1 passed. The
pass is when the few frames a reconnect produces land inside the 3 s sampling window.

**Change** (`apps/web/tests/e2e/streaming-widget.spec.ts`): the VOD half of the two-stream
test is per engine. Chromium keeps the Mux asset (muxed TS with B-frames through hls.js: the
Android/Taurus path). WebKit plays Shaka's public "Angel One" VOD
(`storage.googleapis.com/shaka-demo-assets/angel-one-hls/hls.m3u8`: multi-bitrate fMP4,
Main H.264, separate audio), which that engine presents. Nothing else in the test changed:
both streams must still advance over 3 s, one proof per stream, the CSS-size cap checks, no
LIVE badge. The reason, with the numbers, is in the spec beside the constant.

**Red → green.** Master, WebKit, 3 repeats: 2 failed. Branch: the whole streaming spec,
3 repeats each engine: 36/36 passed.

**What the WebKit job no longer covers.** In WebKit, hls.js on a muxed-audio B-frame
stream. That combination cannot be presented by this engine build whatever the product
does. It is covered where it is a customer path, in Chromium.

---

## 4. WebKit E2E shard 2 of 4: cancelled at its 30-minute limit (report only, nothing changed)

From the job logs (per-test durations of the `list` reporter, summed per file):

| WebKit shard | tests run / assigned | test time |
|---|---|---|
| 1/4 | 383 / 383 | 668 s (11 min) |
| 2/4 | **290 / 383, cancelled** | ≥ 1677 s (28 min) when the job hit 30 min |
| 3/4 | 383 / 383 (+ retries) | 1635 s |
| 4/4 | 383 / 383 (+ retries) | 1485 s |

Shard 2's time is the builder specs: `builder-media-editing` 588 s for 56 tests (10.5 s
each), `builder-brand-tab` 121 s, `board-media-compatibility` (its share) 96 s,
`builder-apps-functional` 93 s, `builder-canvas-selection` 85 s,
`builder-canvas-drag-precision` 81 s, `builder-atomic-save` 74 s. Shard 1 is mostly the 324
fast `board-media-compatibility` tests. Playwright splits by test COUNT in file order, so
one shard carries most of the slow builder files.

**Proposal (needs the owner's go; a workflow change):** WebKit at 5 shards, or move the
split boundary so the builder files spread over two shards. 1677 s + the 93 unrun tests
(about 9 more minutes at shard 2's average of 5.8 s a test) is about 37 minutes of tests
for shard 2 alone against about 11 for shard 1. The four WebKit shards total about 100
minutes of tests; five average 20, but a split by count in file order will not be even, so
the boundary (or Playwright's ordering) needs checking against these durations either way.
The cap leaves no headroom as the builder suite grows.

---

## Checks run on the branch

- `pnpm --filter web exec tsc --noEmit`: exit 0
- Jest `src/components/dashboard src/app/login src/components/widgets/streaming`: 27 suites, 506 tests passed
- The three specs, both engines, `CI=true`, 1 worker, no retries: 31 passed, 3 skipped (the passkey spec's by-design engine skips), 0 failed
- `operator-followups.spec.ts`, both engines: 4 passed
- `node apps/web/tools/check-mobile-perf.cjs`: clean
- `node apps/web/tools/check-i18n-parity.cjs`: 9067 keys agree

## Decisions for the owner

1. The onramp card's phone layout is tighter (44 px rows, 4 px apart). Screenshots beside this file.
2. A real-browser test of the step-2 passwordless "Use your passkey" on a remembered device (auth area).
3. WebKit E2E shards: 5 instead of 4, or a rebalanced split (workflow change).
