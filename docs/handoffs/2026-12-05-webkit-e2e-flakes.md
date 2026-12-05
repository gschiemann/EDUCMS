# Two WebKit e2e failures: one fixed, one needs a decision

**Status.** Branch `claude/webkit-e2e-flakes`, cut from `origin/master` `0bbd362a7`. One commit, test-only. Not pushed, no pull request. Model: Claude Fable 5.2 (Claude Code). No product code changed; nothing here touches the emergency path.

| Item | Outcome |
|---|---|
| `settings-emergency.spec.ts`, "desktop: shell header, §7.5 section order" | Fixed in the test: it now waits for the section that renders late. |
| `streaming-widget.spec.ts`, "two streams on one board both play" | **Not changed.** The evidence points at CI's WebKit build, not at the player. The owner decides what the test should assert there. |

## 1. `settings-emergency`: the section list was read before the page finished

**Root cause.** `SetupSteps` in `apps/web/src/app/[schoolId]/settings/emergency/page.tsx` returns `null` while the tenant's enablement is loading, so `#emergency-setup` joins the page one commit after the other sections. The test read every `section[id^="emergency-"]` once, straight after the heading was visible. When that read landed before the enablement answer, it saw the list without `emergency-setup`.

**Fix (test only).** Wait for `#emergency-setup` to be visible, then read the list with `expect.poll` until it equals the full ordered list. The expected list is unchanged and still strict.

**Evidence.**

| Run | Result |
|---|---|
| The test, WebKit, `--repeat-each=30` | 30/30 passed |
| The test, Chromium + WebKit, `--repeat-each=10` | 20/20 passed |
| The whole file, Chromium + WebKit | 14/14 passed |
| Negative control: a scratch copy with the mocked `/tenants` answer delayed 400 ms, WebKit, 5 repeats each | old assertion 0/5, new assertion 5/5 |

Chromium here was build 1243 through a symlinked browsers directory; the repo's Playwright 1.59.1 pins 1217, which is not installed in this environment. WebKit was the pinned build (2272).

## 2. `streaming-widget` two streams: what was found

**The CI failure** (job 145443495860, all three attempts): `stream 0 frames advanced (1 → 1)` or `(2 → 2)`, where stream 0 is the Mux VOD. The proof in the message: engine `hlsjs`, phase `stalled`, `currentTime` 3.5 to 4.8 and moving, `readyState` 4, rendition 848×480 playing and capped (so the 2026-11-23 size-cap fix is working), no non-fatal hls.js errors.

So the media clock runs and the buffer is full, but after the first one or two frames no further video frame is presented during the test's 3 s window.

**What was measured here** (Linux, Playwright WebKit 2272, the same build family as CI):

- **The engine is not Safari's.** This WebKit build answers `canPlayType('application/vnd.apple.mpegurl')` with an empty string, so `pickHlsEngine` chooses hls.js over MSE. Real Safari and iPadOS answer non-empty and take the native HLS path; `pickHlsEngine` only hands them to hls.js after a native error. The failing path is hls.js on the GStreamer-based WebKit ports.
- **The freeze ends at the fixture's next keyframe.** In the runs that froze locally, the Mux video's `totalVideoFrames` stayed at 1 while `currentTime` advanced, then counted normally from about 4.5 to 4.8 s of content. `ffprobe` on the Mux 480p rendition's first segment: 60 fps, H.264 High, keyframes at 0.02 s and 4.47 s. The picture resumes at the second keyframe. The test's 3 s window, which starts at the first frame, sits inside that 4.45 s gap.
- **One trigger seen locally:** hls.js's start-gap seek (`bufferSeekOverHole`, a seek from 0 to 0.1 s because the buffer starts at 0.02 s). After it, the video sometimes stayed on one frame until the next keyframe; in one run the seek never completed (`seeking` with no `seeked`) for the 10 s sampled.
- **The CI proofs show no such seek**, so CI reaches the same symptom another way. A decoder that falls behind at start and discards frames until the next keyframe would look exactly like CI's proof, but that step is an inference, not a measurement.
- **The page's rendering rate also collapses under load.** Pinned to two CPUs, `requestAnimationFrame` ran at roughly 3 per second with both streams playing (about 60 with one stream on four CPUs). The frame counter uses `requestVideoFrameCallback`, which follows the same rendering updates. This WebKit build decodes and composites in software, at device scale factor 2.
- **Each stream alone played** in this WebKit: Mux half-zone, Mux full-zone and bipbop.

**Reproduction rate.** CI: every attempt. Here: 1 failure in about 30 runs of the unmodified test on four CPUs (that one with the seek signature), 0/6 pinned to two CPUs, 0/5 pinned to one CPU, 0/5 on two CPUs with four busy loops competing. Chromium (build 1243): 5/5 passed. CI's every-attempt failure was not reproduced here.

**Assessment.** No evidence of a player bug on a shipped engine: Chromium passes, real Safari does not take this path for these URLs, and the product's own watchdog treats this as a soft stall (the stall-to-reconnect threshold is 8 s; the freeze seen here ended before that). Evidence for a limit of the CI WebKit build: no native HLS, software decode and compositing, and a first frame followed by nothing until the fixture's next keyframe 4.45 s later.

**Not changed, on purpose.** The test was not skipped, loosened or edited, and the player was not changed: a change to the player's start-up for an engine no customer runs would be a guess.

**Options for the owner.**

1. Keep the test as it is and accept the red WebKit shard. The rulebook's list of required checks does not name the e2e shards, so this does not block a merge; it does keep the shard red.
2. Change what the test waits for: poll for the frame count to advance within the product's own stall budget (`STALL_AFTER_MS`, 8 s) instead of a fixed 3 s sleep. This still fails on a stream that never resumes, and it would pass the freeze-to-next-keyframe case. It is a wider bound than today's, so it is the owner's call.
3. Use a VOD fixture with a short keyframe interval for this test (bipbop's is short and never froze here). This changes what the test covers.
4. Run a macOS WebKit shard for this spec, where Playwright's WebKit is expected to have native HLS (unverified).

## Gates

| Gate | Result |
|---|---|
| `node apps/web/tools/check-inset-serialization.cjs` | clean, 0 confirmed landmines |
| `node apps/web/tools/check-taurus-safety.cjs` | within baseline |
| `node apps/web/tools/check-i18n-parity.cjs` | en, es, zh agree on 7914 keys |
| `tsc --noEmit` (apps/web), `eslint` on the changed spec | clean |

## Unverified

- CI. Nothing was pushed, so no CI run exists for this commit.
- That CI's streaming failure is the keyframe mechanism. It matches the proofs, but the CI run could not be reproduced here and its `stream-proofs.json` attachment was not read.
- Anything about real Safari or iPadOS on hardware. The claim that they take the native path comes from reading `pickHlsEngine` and `isAppleWebKitUA`, not from a device.
- Chromium results used build 1243, not the pinned 1217.
- The other tests in `settings-emergency.spec.ts` were not audited for the same late-render race; they passed in every run here.
