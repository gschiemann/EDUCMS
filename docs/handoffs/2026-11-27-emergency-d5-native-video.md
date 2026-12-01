# A playlist committed under a broadcast banner keeps its native engine; a poll-only banner hides the pending words (2026-11-27)

**Status.** Branch `claude/emergency-d5-native-video`, cut from `claude/emergency-over-broadcast` at `f3c6ee381` (PR #359, since merged to `master` as `4234dde0f`, same tree). Web player only: no API, no schema, no APK, no environment variable. **Life-safety CHANGE class**: a different vendor's review, the owner's go, and an on-glass drill are still owed. Nothing here was pushed, deployed or shown on a device.

Both items are the two follow-ups named in `docs/handoffs/2026-11-23-emergency-over-broadcast.md` ("D5" and "Poll-only banner and the pending words").

## Situation

1. **D5.** A media playlist that the manifest apply commits while an INFO / WARN broadcast banner is held was committed with no native-video descriptor. On an app that decides the engine before the mount (native-first, protocol 4) the web `<video>` then mounted and played, and the page's next manifest for the same content restored the descriptor: the glass went from the web engine to the native engine for the same content. The rulebook says one seamless takeover per content, never a flip between web and native on the glass.
2. **Poll-only words.** With a broadcast known only to the overlay's own poll (no push reached this screen) and an app that refuses banner posture, the page shows the full-screen form of the broadcast over the red takeover surface, and that surface also rendered the protective pending words ("EMERGENCY", `role="alert"`) underneath. No alert is up in that state. The same case with a *pushed* broadcast was closed on 2026-11-23; the polled one was left as "transient". It is not transient (Investigation 1).

## What changed

| File | Change |
|---|---|
| `apps/web/src/app/player/nativeMediaCommit.ts` | New pure `commitUnderTakeover({ held, bannerOnly, bannerRefused })`: true for every hold except a banner-only hold whose posture the app accepted |
| `apps/web/src/app/player/page.tsx` (manifest apply) | `commitMediaPlaylist(commit, commitUnderTakeover({ held: holdNow, bannerOnly: bannerHoldFor(!!em), bannerRefused: displayEmergencyBannerRefused() }) \|\| cachedNormalWouldClearLiveAlert)`; it was `holdNow \|\| cachedNormalWouldClearLiveAlert` |
| `apps/web/src/app/player/emergencySurface.ts` | `pendingTextHiddenBy(pushed, tenantAlert, polledBanner = false)`: with no pushed message, a polled banner hides the words when no tenant alert is up. New pure `polledBannerShown({ polledActive, polledTakeover })` |
| `apps/web/src/app/player/page.tsx` (takeover surface) | `polledBannerUp = polledBannerShown({ polledActive: polledEmergencyHeld, polledTakeover: polledEmergencyTakeover })`, passed as the third argument |
| `apps/api/src/emergency/CLAUDE.md` | Rule 6 under "An alert outranks a broadcast banner" |
| Tests | below |

**What did not change.** No hold is raised, released or re-postured differently: `signalDisplayEmergencyHold(holdNow, holdNow, bannerHoldFor(!!em))` is the line above the commit and is untouched, and the new helper reads the same `bannerHoldFor(!!em)` value. The descriptor is still withheld under a manifest alert, a full-screen pushed or polled message, a signed OVERRIDE being confirmed, a cached manifest that would clear a live alert, and a banner whose posture the app refused. A staged emergency board still commits with `true`. The pending words are unchanged under a tenant alert, under a pushed message of any class, and under a poll-only full-screen message (SOS / media / CRITICAL text), where they stay as before.

**Why a boolean and not "the drawn-or-polled message".** The follow-up proposed passing the polled message itself. The page keeps the polled message in a ref (not render state), and passing it would also have hidden the words under a poll-only CRITICAL message, which is a real alert and outside the named gap. The two flags the surface decision already reads (`polledEmergencyHeld`, `polledEmergencyTakeover`) say exactly "a banner-class message is polled", so the change is limited to that class and adds no state.

## Evidence

Machine: this sandbox (Chromium headless shell 1243, WebKit 2272, Playwright 1.59.1), a prebuilt production server on port 3171, one worker, no retries. E2E command shape:

```
E2E_PREBUILT=1 E2E_PORT=3171 E2E_BASE=http://localhost:3171 npx playwright test --config <scratch config> <specs> --project=<chromium|webkit> --workers=1
```

The two new e2e cases:

- `tests/e2e/player-native-dual-video.spec.ts`: "a video playlist committed under a held broadcast banner starts on the native engine and never mounts a web video". A recording native channel (the kind the 8e to 8i cases use) answers `sharedVideoState` as a protocol-4 native-first app and presents what the page intends. An image playlist plays, a signed INFO `TEXT_BROADCAST` raises the banner (first hold post `[true, true]`), the manifest moves to a solo MP4 with its `nativeVideo` descriptor, then a second same-content manifest is applied. It counts every `<video>` that enters the document and every `play()`.
- `tests/e2e/emergency-path.spec.ts` **8j**: the 8i setup (the app answers `broadcastBannerPosture: refused`) with no push at all; the broadcast is only on the device-authed poll. It asserts the full broadcast form is up, no `[data-edu-emergency-pending]` under it, the same 13 s later, and then that a signed OVERRIDE naming no alert still shows its pending words with the broadcast not drawn, and the committed drill owns the glass.

| Step | Unit (`nativeMediaCommit.test.ts` + `emergencySurface.test.ts`) | E2E, the two new cases |
|---|---|---|
| **Red** (tests and helpers written, `page.tsx` untouched) | 3 failed, 32 passed | Chromium: 2 failed, 0 passed. D5: `{videoMounts: 1, webStarts: 1}`, expected `{0, 0}`. 8j: pending words count 1, expected 0 |
| **Green** (the fix) | 35 passed | Chromium: 2 passed (20.0 s). WebKit: 2 passed (21.6 s) |
| **Negative control** (`git checkout HEAD -- apps/web/src/app/player/page.tsx`, nothing else) | 3 failed, 32 passed | Chromium: 2 failed. WebKit: 2 failed. Same two assertions, same values |
| **Fix restored** (`git apply` of the saved diff; `page.tsx` blob `3cea7d1ba`, the one the green build was made from) | 35 passed | (the green build, results above) |

In the red D5 run the `intend` for the file did arrive within the test's 15 s window *after* the web video had mounted and played, without the test sending a second manifest: that is the flip itself, not only its precondition. Which of the page's own manifest fetches delivered the descriptor was not identified.

The negative-control e2e ran against the build made for the red step. That is the same source: with `page.tsx` reverted, every file that enters the build is byte-identical to the red tree (the two helper files were checked by SHA-256 before the run), so it was not rebuilt a third time.

**Gates on the fixed tree** (build of the final source, then):

| Gate | Result |
|---|---|
| The five `emergency-path.yml` specs, **Chromium** | 48 passed, 0 failed, 1 skipped (5.5 min). The skip is the existing Chromium `test.fixme` in `emergency-drill-paint-proof.spec.ts` |
| The same five specs, **WebKit** | 48 passed, 0 failed, 1 skipped (6.2 min). The skip is the existing `test.skip(browserName !== 'chromium')` in `player-offline-lazy-renderer.spec.ts` |
| Web jest, `src/app/player/__tests__` | 133 suites, 2056 tests, all passed |
| `node apps/web/tools/check-inset-serialization.cjs` | clean (616 files, 0 confirmed) |
| `node apps/web/tools/check-taurus-safety.cjs` | OK, within baseline (gap=1187 cq=1023) |
| `tsc --noEmit -p apps/web/tsconfig.json` | exit 0 |
| ESLint | no finding on any added or changed line (the files' existing findings are untouched) |
| `node scripts/check-rulebook.cjs` | PASS, no offences (run after this file existed) |

The existing source pin in `emergencySurface.test.ts` (`pendingTextHiddenBy` takes exactly `pushedEmergencyMessage, tenantAlertUp`) was **changed on purpose**: it now requires the third argument `polledBannerUp`, and a new case pins that `polledBannerUp` is `polledBannerShown(...)` reading the two flags `decideEmergencySurface` reads. The first two arguments are pinned as before. No other existing assertion was edited; nothing was skipped, loosened or given a longer timeout.

## Investigation 1: why the product failed

**D5.** The manifest apply computes `holdNow = !!em || pushed message || polled message || pending OVERRIDE` to raise the display hold, and it passed that same value to `commitMediaPlaylist` as "native is held". Its purpose there, per the comment on the line, is the all-clear: React's alert ref is one render behind the manifest, so the commit must be told what the *current* manifest says. `holdNow` was a convenient value that also happens to be true for an INFO / WARN banner, because a banner raises the display hold too (it refuses blanking). Three readers of the same question disagreed:

- the commit: any hold withholds the descriptor (banner included);
- the same-content path of the same function, a few lines up: only `isEmergencyContent || !!em || alertStaysOnGlass` withholds it (a banner does not), so the very next manifest for the same playlist restored it;
- the engine decision (`nativeFirstHoldRaised` into `decideFaceEngine`): a banner is explicitly not a raised hold, because content plays under a banner.

So a playlist that arrived while a banner was up was the one case that got "web, then native". A playlist already on the glass when the banner arrived kept its descriptor, which is why the 2026-11-23 work did not see it.

**Poll-only words.** `pendingTextHiddenBy` was given only the *pushed* message. The earlier record said the page adopts a polled message into its held set, making the gap transient. Reading the code: it is adopted in exactly two places, `acceptPushedMessage` (only when a push lands) and the 12 s reconcile (which runs only while the pushed set is already non-empty). A screen that booted or reconnected after the broadcast was sent, and receives no other push, keeps it poll-only for the broadcast's whole life. The gap is real and lasts as long as the broadcast. It needs an app that refuses banner posture (or reports `takeover-kept`), and the words sit under the opaque full form, so on the glass it is covered; in the document it is a `role="alert"` "EMERGENCY" with no emergency.

## Investigation 2: why our system let it ship

1. **No test put a native-first app under a banner.** `player-native-dual-video.spec.ts` covered the protocol-2 takeover and alerts; the 8e to 8i cases covered banners with website content. There was no e2e with a protocol-4 app at all, so "which engine does a playlist committed under a banner get" had no observer. The new case is the first, and its fake app is reusable.
2. **One question, three predicates, no shared function.** "Does this hold take content off the glass?" was answered inline in three places. Nothing forces them to agree. `commitUnderTakeover` names it for the commit and a parsed-source test pins the call; the other two sites still answer inline (follow-up below).
3. **A follow-up was closed on a claim nobody ran.** The 2026-11-23 review accepted "transient (the page adopts the polled message)" for the poll-only case. It was written from memory of the push path. The evidence rule (a claim that something is absent or harmless names the search or run that proved it) was not applied to a "not changed" row.
4. **Unit tests of pure helpers passed while the wiring was the defect**, the same shape as the pin added on 2026-11-23. Both fixes here carry a parsed-source pin for their call site.

## Risk

- **D5 changes when the descriptor is present, not whether.** Under a granted banner the page already had the descriptor after its next same-content manifest; it now has it at the commit. No state is reachable that was not reachable one manifest later. On a protocol-2 app (web-first takeover) the takeover simply starts one manifest earlier.
- **The APK decides what native video does under a banner.** The page intends; the app places or refuses (`broadcastBannerPosture`). A refusal makes the page a full takeover and playback is held, as before; the descriptor is then withheld at later commits.
- **Poll-only words: one frame at the end.** The page learns that the overlay's poll emptied one effect flush after the overlay stops drawing. For that frame the surface is red with no words (before this change it was red with a bare "EMERGENCY"). Banner class only, no alert up.
- **A wordless surface during a real alert is not reachable through this change**: the words are hidden by a polled banner only when no tenant alert is up, and 8j asserts that a pending signed OVERRIDE over a poll-only broadcast still shows them.

## Rollback

Revert the commit, or redeploy the previous web build. No schema, no migration, no APK dependency, no flag. The two halves are independent: reverting only the `commitMediaPlaylist` argument restores the old descriptor timing, reverting only the third `pendingTextHiddenBy` argument restores the words.

## Unverified

- **Everything on the glass.** No device was used. The e2e sees the page and what it posts to a recording channel; it cannot see the APK's native surface, its placement under a banner, or a real panel.
- **A real protocol-4 app.** The fake answers `sharedVideoState` and presents on `intend`. Its store block is absent (the `own-copy` path); the store-verified and store-pending paths under a banner were not run.
- **Protocol-2 and protocol-3 apps under a banner** were reasoned about, not run.
- **How long the poll-only words lasted on the unfixed build** beyond the first 5 s is from reading the two adoption sites, not from a timed run.
- **CI.** These are local runs on Chromium 1243, not the pinned CI build. Nothing was pushed.
- **The on-glass drill** this class of change requires.

## Named follow-ups (found by reading, not fixed here)

- The same function's readiness decision still reads `holdNow` in two places: `regularContentOnGlass: … || (!holdNow && presenting())` and `if (!holdNow) adoptPresentingNative()`. A page that boots under a banner while the app presents a native session, and receives a playlist that is not ready, does not count that session as content on the glass and does not adopt it. `adoptPresentingNative` already checks the playback hold itself. Needs its own test with the fake app above.
- The same-content path and the commit readiness (`isEmergencyContent || !!em || alertStaysOnGlass`) do not count a full-screen pushed or polled message, so the descriptor is present under an SOS after one manifest; the engine decision and the app's own refusal under a hold are what keep native off. One shared predicate for all three sites would end the disagreement.
- `sharedVideoEligible` (the protocol-2 path) reads `!!activeEmergency || playlist.isEmergency` only.
- The qualification checklist's drill row still has no broadcast step, and now wants one more: a schedule change to a native video while a banner is up (expect native from the first frame, no web lap).
