# Player page rotation — three owner-reported bugs (2026-12-12)

Branch `claude/player-page-rotation`, cut from `origin/master` at `d0892f441`. Builder session; the Lead reviews, opens the pull request and merges.

## Summary

Multi-page templates ("scenes") on the web player. All three owner-reported bugs reproduced in Chromium on unchanged master. One fix covers them: the page on the glass and the Touch-off rotation order are now worked out by a small pure module, `apps/web/src/app/player/pageRotation.ts`, from the **current** content (pages, zones, start page, touch mode). `page.tsx` works them out again on every render and every content revision. Before, they depended on the template id alone.

## The bugs

### 1. A screen shows nothing although a page has content: reproduced

- **Red test** (`apps/web/tests/e2e/player-page-rotation.spec.ts`, "bug 1 — touch off, empty start page…", Chromium, master `d0892f441`): `expect.poll(zonesOnGlass).toEqual(['z-events'])` timed out after 20 s, receiving `[]` the whole time.
- **Shared-footer variant**: green on master at first, but only because the old rotation counted a shared footer as "content" for the default page. The screen alternated between a page with only the footer on it and Events. I added a 10-sample check that the footer-only page is never shown. That check is red on master (`samples.every(… 'z-events,z-footer')` → `false`) and green with the fix.
- **Cause**: the reporter was right. The rotation effect dropped empty pages and returned early when fewer than two were left. The renderer then drew `currentSceneId || startPage`, which was the empty start page.
- **Fix**: `resolveActivePage`. With Touch off, only populated pages are drawn, in this order of preference: the requested page if it is populated, else the start page if it is populated, else the first populated page. With no populated page at all, the start page is drawn with its shared zones. This choice is made before any timer is considered, and it covers a deleted start page.

### 2. Removing the visitor's page leaves only the shared footer: reproduced

- **Red test** ("bug 2 — touch on, the visitor's page is removed…"): the new footer `Footer v2` was visible, which proves the revision arrived. Then `zonesOnGlass` stayed at `['z-footer']` instead of `['z-footer','z-home2']`.
- **Cause**: the reporter was right. `setCurrentSceneId(null)` and `resetPageNav()` ran only when `playlist.template.id` changed. The stale `events` id filtered out every page zone. The empty-page notice needed `zones.length === 0`, so the shared footer suppressed it.
- **Fix**:
  - The renderer ignores a requested page id that the current content does not have, and falls back to the start page in the same render.
  - A new effect keyed on the list of page ids runs `reconcilePageNav` (current page gone: start page, history cleared; otherwise the visit is kept and removed pages are dropped from Back) and `reconcileRequestedPage`.
  - The empty-page notice now asks whether the active page has zones of its own, so a shared footer no longer hides it.
- **Companion test** ("a revision that keeps the visitor's page keeps the visit"): green before and after. It proves that a page that still exists, and its Back history, survive a revision.

### 3. Adding a second slide does not start rotation: reproduced

- **Red test** ("bug 3 — …starts rotation without a reload"): in 11 one-second samples after the revision, `z-events` never appeared.
- **Cause**: the reporter was right. The rotation effect's dependencies were `[isTouchTemplate, playlist?.template?.id]`.
- **Fix**: the effect is keyed on `rotationKey(pages, zones, isTouch)`, which is the touch mode, the start page and the ordered populated pages. It is empty when no timer is needed.
  - Going from one page to two, two to one, reordering, removing a page or changing the start page changes the key. The single interval is then cleared and set up again.
  - A revision that only edits a page keeps the key: no restart and no duplicate timer.
  - Each tick asks `nextRotationPage`, which continues from the page actually drawn, even when the request is stale. A tick never lands on a blank page.
  - The interval is still `PAGE_ROTATION_MS` = 8000.
- The same spec then sends a two→one revision and checks that the board stays on the remaining page for 10 samples.

## A behaviour decision to flag

A page is **populated** only if it has at least one zone of its own. A zone with no page is shared and drawn on every page, but it does not make a page worth showing.

- **Touch off**: an empty start page with a shared footer is no longer rotated onto as a footer-only screen.
- **Touch on**: a start page with only shared zones (a shared navigation bar, for example) is still a real start page. The kiosk falls through to the first populated page only when the start page would draw **nothing at all**.

## Sync

Page rotation does **not** take part in playlist sync, today or after this change. The sync conductor (`page.tsx`, the rAF effect that sets `syncActiveRef`) moves playlist items only. Template page rotation was, and still is, a free-running local `setInterval` that starts when the effect mounts. So page timing was already tied to when content arrived, not to `syncedNow`, and I did not change that. Making pages sync is separate work: it would mean deriving the page index from the sync timeline.

## Hands off

I did not touch `applyManifest`, emergency logic, `emergencyInterlock.ts`, `emergency-proof.ts`, the device credential, the manifest gate, the service worker, or any timer or poll that uses the network. The change adds no network call.

## Checks (exact counts)

| Check | Result |
|---|---|
| New jest suite `src/app/player/__tests__/pageRotation.test.ts` | 33 passed / 33 |
| Player jest suites `npx jest src/app/player --maxWorkers=2` | 154 suites, 2287 tests passed |
| Browser spec, **Chromium**, master `d0892f441` | 3 failed, 2 passed. With the strengthened footer case: 4 failed, 1 passed (the companion "keeps the visit" case) |
| Browser spec, **Chromium**, with the fix | 5 passed / 5 |
| Browser spec, **WebKit** | **not run**: WebKit is not installed in this container, and the environment forbids `playwright install`. The Lead owes this run. |
| `tsc --noEmit -p apps/web` | exit 0 |
| `check-inset-serialization.cjs` | clean: 689 files scanned, 0 confirmed landmines |
| Rule 10 grep | 21 hits before and after (all pre-existing, documented kinds); no `inset` or flex `gap` in the diff |
| `check-scene-css.cjs` | clean |
| `check-request-budget.cjs` | OK |
| i18n | no new strings |
| eslint, new module and its test | 0 problems |
| eslint, `page.tsx` | 0 errors, the same 13 fixable warnings as master |
| eslint, new e2e spec | 17 `no-explicit-any` errors, all from the WebSocket stub copied verbatim from `player-canvas-geometry.spec.ts`, which has the same 17 |
| `pnpm --filter web build` + `check-bundle-budget.cjs` | `Bundle budget: 2181 chunks, total 20.31 MB, largest 0.84 MB (27ua9pkh3zkkj.js), largest gzipped 206 KB (27ua9pkh3zkkj.js). OK: bundle sizes within the ratcheted ceiling.` |

The Chromium runs used the container's Chromium at `/opt/pw-browsers/chromium-1243`. The repository pins a Playwright version whose headless shell is not installed here, so I ran through an untracked config that only sets `executablePath`. That config has been deleted.

## Unverified

- **WebKit**: not run (see above).
- **Physical player**: not tested. A bench check on real hardware is owed: an APK WebView and a Taurus unit, Touch on and Touch off, with a live content revision.
