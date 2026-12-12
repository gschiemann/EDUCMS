# 2026-12-12 — Review and Preview tell the truth (three owner-reported bugs)

Branch `claude/review-preview-truth`, cut from `origin/master` d0892f441. Client only:
`apps/web/src/components/template-builder/` plus the three message catalogs. The player, the
API, emergency code, auth and CI are untouched.

Render tree, checked before editing: the Review tab is `SuggestionsPanel` (mounted by
`BuilderShell` as `panel === 'review'`), which calls `computeSuggestions` (`suggestions.ts`);
the fullscreen Preview is `TemplatePreviewModal`, mounted once by `BuilderShell` (dynamic
import). The Button list row editor is the `TOUCH_MENU` case of `PropertiesPanel`. The browser
spec drives all three through the real builder route.

## What the player really does with Touch off (read from `app/player/page.tsx`)

- **Rotation** — the "PASSIVE multi-scene auto-advance" effect (as on master d0892f441): when
  `template.isTouchEnabled` is false and there are two or more pages, it sorts the pages by
  `sortOrder`, keeps those with widgets (a zone whose `sceneId` is the page, or — for the page
  marked `isDefault` only — a shared zone; the intended rule drops that exception, see below), starts at the default page if it is in that list,
  otherwise the first in it, and moves on every 8 000 ms in a loop, from its own local counter.
- **Taps still work.** The zone click handler (`onZoneClick`, which calls
  `dispatchTouchAction`) is attached to every zone with a `touchAction` whatever the Touch
  setting, and the `edu:touch-scene-change` listener is registered globally ("not gated on
  isTouchTemplate"). So on a touch-off screen that takes taps, a linked widget or Button list
  row opens its page, and URL actions open too. The rotation then continues from its own
  counter on its next tick; there is no idle return (the idle timer runs only for touch
  templates). The pointer is hidden (`cursor-none`), but a touch panel still delivers taps.

So the brief's "tapping linked text in Preview also works with Touch off" is what the player
does as well. Preview keeps following taps in touch-off mode and **says so**, instead of
pretending taps do nothing. If the product should ignore taps on a touch-off screen, that is a
player change (out of scope here, and a behaviour change operators would notice).

## Bug 1 — Preview did not match a touch-off screen

- **Reproduced:** yes. On master, a touch-off two-page template opened Preview showing "Tap
  the buttons to test your pages", stayed on Home ("Admission") and never moved to Events.
- **Red:** `tests/e2e/review-preview-truth.spec.ts` › "touch off: Preview plays the pages in
  turn…" failed on master: `getByText(/Tap the buttons/)` expected 0, received 1. The Jest
  helpers it relies on (`playbackPages`, `playbackStartIndex`) failed as missing (4 tests).
- **Cause:** `BuilderShell` passed `interactive = isInteractiveTemplate(s)` to Preview, which
  is true for any template with two or more pages or any tap action. That flag exists to keep
  the Pages tab open; it is not the stored Touch setting. Preview had no rotation at all.
- **Fix:** Preview now takes `touchEnabled` (the stored `isTouchEnabled`; one selector and
  one prop line in `BuilderShell.tsx`, nothing near save/draft/conflict code). With Touch off
  and two or more pages it plays the rotation: `pages.ts` `playbackPages` (same filter and
  order as the player) and `playbackStartIndex`, `PLAYBACK_PAGE_MS = 8000`, a timer with its
  own counter. The page walk (`PageNav`) is kept apart from the page on the glass, as the
  player keeps `pageNavRef` apart from `currentSceneId`, so a tap and Back behave as on the
  screen. Touch on: unchanged tap-to-test Preview.
- **What the operator sees (touch off):** "Touch is off: the screen shows each page that has
  widgets of its own for 8 seconds, in order" (or "only this page has widgets of its own, so the
  screen stays on it" / "no page has widgets of its own yet"), the page name, "Play like the screen" (restarts from the start),
  a note "If the screen takes taps, a linked button still opens its page until the next page
  turn.", and an **"Editor only"** page picker whose accessible name says "This is an editor
  control; visitors cannot do this." Picking a page pauses playback ("Paused — play like the
  screen"). The touch-on Preview gains the same Editor-only picker.

### The player function Preview mirrors (for the Lead to line up)

`app/player/page.tsx`, the `useEffect` commented "Wave 2a (2026-06-27) — PASSIVE multi-scene
auto-advance" (deps `[isTouchTemplate, playlist?.template?.id]`). Preview's copy is
`pages.ts` `playbackPages` + `playbackStartIndex` + `PLAYBACK_PAGE_MS`, used by the rotation
effect in `TemplatePreviewModal.tsx`. Preview implements the **intended** rule, which differs
from master's player in two places the other builder is fixing:

1. Exactly one populated page that is not the start page: Preview shows that page; master's
   player returns early (`ordered.length < 2`) and stays on the empty start page.
2. Content change: Preview re-derives the list when the zones or pages change (it restarts
   the rotation); master's player only re-runs on a new template id.

3. "Populated" (rule confirmed by the player builder): a page with at least one widget of its
   OWN. Shared every-page widgets alone never qualify — not even for the start page. Master's
   player still counts shared widgets for the page marked as start; Preview follows the new
   rule.

The player's rule is moving into a new pure module, `apps/web/src/app/player/pageRotation.ts`
(`playablePages`, `resolveActivePage`, `nextRotationPage`), which is not on master yet.
`playbackPages` / `playbackStartIndex` are written to the same rule and should import that
module once it lands, instead of restating it (a note in `pages.ts` says so).

## Bug 2 — Review missed pages that only link to each other

- **Reproduced:** yes. Home ↔ Events, Parking ↔ Directions, Catering unlinked: master
  flagged Catering only; without Catering master's Review said "No layout issues detected by
  these checks" (seen in the browser too).
- **Red:** `__tests__/review-preview-truth.test.ts` › "flags Parking and Directions as well as
  Catering" — received `["unreachable:catering"]`; "still flags Parking and Directions once
  Catering is removed" — received `[]`. E2E › "Review flags pages that only link to each
  other" failed on master.
- **Cause:** `unreachablePages` collected every link target from every zone, never asking
  whether the page holding the link was itself reachable.
- **Fix:** `pages.ts` `reachablePageIds`: a walk from the start page. Links on a page are its
  own widgets' plus the shared layer's (shown on every page). Link kinds counted — the same set
  the player follows: a zone's own Go to page, a Button list row (`goToPage` or an older row
  `action`), an older Button's own `action`, Directory entries, Floor map pins, and a kiosk
  board's wired buttons (`actionOverrides`, which the player runs through
  `dispatchTouchAction`). Back (`__previous__`) opens only pages already reached, so it adds
  none. `unreachablePages` now returns every page outside the walk.
- **Touch off:** the rotation shows every populated page, so "unreachable" does not apply and
  Review does not warn (the touch-wiring checks already ran only with Touch on; a test pins it).
- **What the operator sees:** "Visitors can’t reach: Parking" — "No button on the start page,
  or on a page it leads to, opens this page. Link it from a page visitors can reach." (The old
  title "No button opens: …" was false for Parking.) Linking Home to Parking clears both.

## Bug 3 — a Button list row that does nothing got no warning

- **Reproduced:** yes. Home with a Button list "See music" → Events and "Find food" unassigned:
  master's Review was empty.
- **Red:** Jest › '"Find food" with no page is flagged by name' (no suggestion found), "a row
  is flagged again once its page is deleted", "a row whose page is gone is reported once…";
  E2E › "Review names the Button list row that opens nothing" failed on master.
- **Cause:** only standalone buttons were checked for a missing action; list rows were checked
  only when they had a link (dead-link check).
- **Plain label:** there was no way to mark a row as a label. Added the smallest thing: a
  per-row boolean `labelOnly`, edited as one toggle ("Just a label (does nothing when tapped)")
  in the existing row editor (`ListItemsEditor` already supports `toggle` fields — one line in
  `PropertiesPanel.tsx`). Nothing reads it except Review; the widget still renders the row the
  same way.
- **Fix:** `suggestions.ts` `idleMenuRows` → `norow:<zone>:<row>` warnings. A row works if it
  has a page (`goToPage`) or any saved `action` with a type (the row editor offers only "Opens
  page"; older rows may carry a URL or other action, which TouchMenuWidget fires) — such a row
  is never flagged. A page delete clears the row's link (`zonesAfterPageDelete`), so the row is
  flagged again unless it is marked a label. A row whose page is gone is reported once, as gone.
- **What the operator sees:** "Row does nothing: Main menu › Find food" — "Tapping this row
  does nothing. Pick a page for it under “Opens page”, or mark it “Just a label”." Ticking the
  toggle clears it (driven in the browser spec).

## Checks

Red on master (product code stashed, tests present):

- Jest `__tests__/review-preview-truth.test.ts`: **12 failed, 6 passed** of 18.
- Browser `tests/e2e/review-preview-truth.spec.ts`, Chromium: **4 failed** of 4 — "Tap the
  buttons" shown on a touch-off Preview (expected 0, received 1); "Visitors can’t reach:
  Parking" not found (master's panel read "No layout issues detected by these checks");
  "Row does nothing: Main menu › Find food" not found (×2).

Green on this branch:

- Jest `npx jest src/components/template-builder --maxWorkers=2`: **108 suites, 1033 tests,
  all passed** (19 new ones; 1032 before the populated-rule follow-up added one).
- Browser, one dev server (`next dev -p 3111`, `NEXT_PUBLIC_API_URL=http://api.invalid/api/v1`),
  `playwright.sandbox.config.ts`, `--workers=1 --trace off`:
  - `review-preview-truth.spec.ts`: **Chromium 4/4, WebKit 4/4.**
  - `builder-preview-rotation.spec.ts`: Chromium 2/2, WebKit 2/2.
  - `touch-template-from-scratch.spec.ts`: Chromium all passed in the clean run; WebKit all
    passed after one assertion was updated to the new title ("No button opens: Visitor Info" →
    "Visitors can’t reach: Visitor Info" — the old title is no longer shown; nothing loosened).
    In the first Chromium run the "whole journey" test timed out at its first navigation into
    the builder (cold compile) and passed when run alone.
  - `template-preview-and-startup.spec.ts`: Chromium 9 passed / 4 failed, WebKit 9 / 4 (the
    tests at lines 56 ×2, 112 and 267, all on the screen-details card). **The same 4 fail on
    master** in this sandbox (run with the product code stashed: 4 failed, 9 passed); that
    surface does not import anything this change touches (it uses only `zonesForPage` and
    `startPage`, unchanged).
  - Totals over these four specs: **Chromium 45 passed / 4 failed** (clean run), **WebKit
    44 passed / 5 failed** (full run; the fifth was the old-title assertion, then 5/5 on the
    rerun of that test and the new spec).
- `NODE_OPTIONS=--max-old-space-size=4096 npx tsc --noEmit -p apps/web`: exit 0, no output.
- `node apps/web/tools/check-i18n-parity.cjs`: OK — en, es, zh agree on 8982 keys.
- `node apps/web/tools/check-scene-css.cjs`: OK (237 `<style>` tags in 169 widget files).
- ESLint on the changed files: clean.
- `pnpm --filter web build`: exit 0. `node apps/web/tools/check-bundle-budget.cjs`:
  "Bundle budget: 2182 chunks, total 20.31 MB, largest 0.84 MB (1hjr6lpsi-8bu.js), largest
  gzipped 206 KB (1hjr6lpsi-8bu.js). OK: bundle sizes within the ratcheted ceiling." No new
  dependency; `bundle-budget-baseline.json` untouched.

How the browsers ran here: Chromium is the pre-installed one, launched through
`executablePath: '/opt/pw-browsers/chromium'` from a throwaway config (not committed), because
the repo's Playwright 1.59.1 wants a headless shell that is not installed. WebKit was installed
with `PLAYWRIGHT_BROWSERS_PATH=<scratch> npx playwright install webkit` plus
`npx playwright install-deps webkit` (done before the Lead asked builders not to install it).

Follow-up commit (the "populated" rule: own widgets only, plus copy): Jest, i18n parity and tsc
re-run; the browser specs were not re-run after it (the touch-off fixture's pages all have
widgets of their own, so the spec does not depend on the change).

## Unverified / not done

- WebKit and Chromium here are a sandbox (Playwright's WebKit build with apt-installed deps;
  the pre-installed Chromium via `executablePath`, because the repo pins Playwright 1.59.1
  whose headless shell is not installed). Not real Safari.
- No player-side check: Preview mirrors the player's rotation by reading the code, not by a
  side-by-side run on a screen.
- The Review panel's empty-state line ("Checked, per page: off-screen elements, hairline sizes,
  tap-target size, overlapping text") is pre-existing English-only text and does not list the
  touch-wiring checks; left as it is (outside this change).
- `touch-template-from-scratch.spec.ts` needs the dev server started with
  `NEXT_PUBLIC_API_URL=http://api.invalid/api/v1` (as `playwright.config.ts` sets for its own
  server); started without it, every test there fails at "Template not found" before any
  builder code runs.
