# 2026-12-12 — Review and Preview tell the truth (three owner-reported bugs)

Branch `claude/review-preview-truth`, cut from `origin/master` d0892f441, with `origin/master`
merged in after the player's page-rotation fix landed (merge f234cadbb). Client only:
`apps/web/src/components/template-builder/`, the Button list widget in
`apps/web/src/components/widgets/WidgetRenderer.tsx` (`TouchMenuWidget`) and the three message
catalogs. The player, the API, emergency code, auth and CI are untouched.

Render tree, checked before editing: the Review tab is `SuggestionsPanel` (mounted by
`BuilderShell` as `panel === 'review'`), which calls `computeSuggestions` (`suggestions.ts`);
the fullscreen Preview is `TemplatePreviewModal`, mounted once by `BuilderShell` (dynamic
import). The Button list row editor is the `TOUCH_MENU` case of `PropertiesPanel`; the row
itself is drawn by `TouchMenuWidget`, which the player and Preview both render. The browser spec
drives Review, Preview and the row editor through the real builder route.

## What the player does with Touch off (read from `app/player/page.tsx`)

- **Taps still work.** The zone click handler (`onZoneClick` → `dispatchTouchAction`) is
  attached to every zone with a `touchAction` whatever the Touch setting or the page count,
  and the `edu:touch-scene-change` listener is registered globally ("not gated on
  isTouchTemplate"). So on a touch-off screen that takes taps, a linked widget or Button list
  row opens its page (URL actions open too); the rotation's next turn continues from that page.
  There is no idle return (the idle timer runs only for touch templates). Preview follows taps
  the same way and says so: "If the screen takes taps, a linked button still opens its page
  until the next page turn." Making a touch-off screen ignore taps would be a player change.
- **Which page is drawn and how it rotates** is `app/player/pageRotation.ts` (on master since
  f234cadbb). Preview imports it — see Bug 1.

## Bug 1 — Preview did not match a touch-off screen

- **Reproduced:** yes. On master, a touch-off two-page template opened Preview showing "Tap
  the buttons to test your pages", stayed on Home ("Admission") and never moved to Events.
- **Red:** `tests/e2e/review-preview-truth.spec.ts` › "touch off: Preview plays the pages in
  turn…" failed on master: `getByText(/Tap the buttons/)` expected 0, received 1.
- **Cause:** `BuilderShell` passed `interactive = isInteractiveTemplate(s)` to Preview, which
  is true for any template with two or more pages or any tap action. That flag exists to keep
  the Pages tab open; it is not the stored Touch setting. Preview had no rotation at all.
- **Fix:** Preview takes `touchEnabled` (the stored `isTouchEnabled`; one selector and one prop
  line in `BuilderShell.tsx`, nothing near save/draft/conflict code) and is driven by the
  player's own functions, imported from `@/app/player/pageRotation` — no copy of the rule:
  - state `requested` = the player's `currentSceneId` (null = the start page);
  - the page drawn = `resolveActivePage({ pages, zones, requested, isTouch: touchEnabled })`;
  - the rotation timer is keyed on `rotationKey(pages, zones, isTouch)` and every
    `PAGE_ROTATION_MS` sets `requested` to `nextRotationPage({ …, requested: prev, isTouch:
    false }) ?? prev` — the same effect as page.tsx;
  - the cue ("each page…" / "only this page…" / "no page…") counts `playablePages`;
  - a tap goes through `navigatePage` (touchPageHistory) and, when it moves, sets `requested`
    to the walk's current page, exactly as the player's scene-change listener does;
  - taps are followed on every zone with a `touchAction`, whatever the Touch setting or page
    count (the earlier gate `hasPages || touchEnabled` is gone, matching page.tsx).
  The earlier same-rule copy in `pages.ts` (`playbackPages`, `playbackStartIndex`,
  `PLAYBACK_PAGE_MS`) and its tests are deleted.
- **The four cases where a copy disagreed with the player**, each a test against the modal
  (`__tests__/preview-follows-player-rotation.test.tsx`):
  1. Touch off: a start page whose only widgets are shared is skipped.
  2. Touch off: after a tap, the next turn continues from the page on the glass.
  3. Touch off: a tap to a page with no widgets of its own does not draw it (start page).
  4. Touch on: a start page that would draw nothing, while another page has content, gives way
     to the first populated page.
  Plus: no pages, Touch off — a tap action is still followed.
- **The editor's page picker** ("Editor only"; accessible name "Show a page. This is an editor
  control; visitors cannot do this.") shows the picked page as it is — even one the screen would
  not draw — and pauses the rotation. A tap, "Play like the screen" or reopening Preview hands
  the page back to the player's rule.
- **What the operator sees (touch off):** "Touch is off: the screen shows each page that has
  widgets of its own for 8 seconds, in order" (or "only this page has widgets of its own, so the
  screen stays on it" / "no page has widgets of its own yet"), the page name, "Play like the
  screen", the taps note above, and the Editor-only picker ("Paused — play like the screen"
  while it is in use). Touch on: the tap-to-test Preview, now also drawing the page the player
  draws, with the same Editor-only picker.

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
  own widgets' plus the shared layer's (shown on every page). Link kinds counted — the set the
  player follows: a zone's own Go to page, a Button list row (`goToPage` or an older row
  `action`), an older Button's own `action`, Directory entries, Floor map pins, and a kiosk
  board's wired buttons (`actionOverrides`, which the player runs through
  `dispatchTouchAction`). Back (`__previous__`) opens only pages already reached, so it adds
  none. `unreachablePages` returns every page outside the walk.
- **Touch off:** the rotation shows every populated page, so "unreachable" does not apply and
  Review does not warn (a test pins it).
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
- **Fix:** `suggestions.ts` `idleMenuRows` → `norow:<zone>:<row>` warnings. A row works if it
  has a page (`goToPage`) or any saved `action` with a type (the row editor offers only "Opens
  page"; older rows may carry a URL or other action, which TouchMenuWidget fires) — such a row
  is never flagged. A page delete clears the row's link (`zonesAfterPageDelete`), so the row is
  flagged again unless it is marked a label. A row whose page is gone is reported once, as gone.
- **"Just a label":** there was no way to mark a row as a label, so a per-row boolean
  `labelOnly` was added, edited as one toggle ("Just a label (does nothing when tapped)") in the
  existing row editor (`ListItemsEditor` already supports `toggle` fields).
  - **The widget honours it:** `TouchMenuWidget` draws a `labelOnly` row that opens nothing as
    a plain `div` (`data-touch-menu-label`) in its place and colours — no button role, not
    focusable, no press feedback, no raised shadow, and a tap dispatches nothing. Preview uses
    the same widget. Taurus-safe: margins, no flex `gap`, no `inset`.
  - **A row with both a page and `labelOnly`: a link always wins.** The row stays a button and
    opens its page (widget); Review counts the link and does not flag the row; the row editor
    shows the toggle unticked for a row with a page and drops the flag when it saves such a row.
    A link is never silently disabled by the flag.
- **What the operator sees:** "Row does nothing: Main menu › Find food" — "Tapping this row
  does nothing. Pick a page for it under “Opens page”, or mark it “Just a label”." Ticking the
  toggle clears the warning (driven in the browser spec) and the row stops being a button.

## Checks

Red, before each fix (tests present, product code as it was):

- Jest `__tests__/review-preview-truth.test.ts` on master: **12 failed, 6 passed** of 18.
- Browser `tests/e2e/review-preview-truth.spec.ts` on master, Chromium: **4 failed** of 4 —
  "Tap the buttons" shown on a touch-off Preview (expected 0, received 1); "Visitors can’t
  reach: Parking" not found (master's panel read "No layout issues detected by these checks");
  "Row does nothing: Main menu › Find food" not found (×2).
- Jest `__tests__/preview-follows-player-rotation.test.tsx` on the previous head (349bf04, a
  same-rule copy in pages.ts): **4 failed, 1 passed** of 5 — cases 2, 3, 4 and the no-pages tap
  failed; case 1 already passed there (349bf04 had adopted the own-widgets rule).
- Jest `widgets/__tests__/touch-widgets.test.tsx` before the widget change: **1 failed, 17
  passed** — the "Just a label" row was still a button.

Green on this branch:

- Jest `npx jest src/components/template-builder --maxWorkers=2`: **110 suites, 1037 tests,
  all passed**. With `src/components/widgets` and `src/app/player`: **345 suites, 4985 tests,
  all passed**.
- Browser (after the merge of master), one dev server (`next dev -p 3111`,
  `NEXT_PUBLIC_API_URL=http://api.invalid/api/v1`), `playwright.sandbox.config.ts`,
  `--workers=1 --trace off`, three specs (`review-preview-truth`, `builder-preview-rotation`,
  `touch-template-from-scratch`): **Chromium 35 passed / 1 failed, WebKit 35 passed / 1
  failed.**
  - `review-preview-truth.spec.ts`: **Chromium 4/4, WebKit 4/4** (now also checks that after
    a tap on a touch-off Preview the next turn continues from the tapped page — case 2).
  - `builder-preview-rotation.spec.ts`: 2/2 in each.
  - The one failure in each engine is `touch-template-from-scratch.spec.ts` › "deleting a page
    deletes its widgets…" (line 1180): it expects the delete request
    `scene-lunch?zones=delete`, but master's `usePages.ts` now sends
    `scene-lunch?zones=delete&expectZones=2`. That spec line and that code are both master's
    (not touched here), so this is a stale assertion on master itself, not a regression from
    this branch.
  - Earlier, before the merge: the same specs plus `template-preview-and-startup.spec.ts` gave
    Chromium 45 / 4 and WebKit 44 / 5; the 4 were screen-details tests that fail identically
    on master in this sandbox, the fifth an old-title assertion since updated
    ("No button opens: Visitor Info" → "Visitors can’t reach: Visitor Info").
- `NODE_OPTIONS=--max-old-space-size=4096 npx tsc --noEmit -p apps/web`: exit 0, no output.
- `node apps/web/tools/check-i18n-parity.cjs`: OK — en, es, zh agree on 8991 keys.
- `node apps/web/tools/check-scene-css.cjs`: OK. ESLint on the changed files: clean.
- Taurus: `node apps/web/tools/check-inset-serialization.cjs` clean (0 confirmed landmines);
  the `inset` grep from apps/web/CLAUDE.md returns 21 hits before and after this change (none
  added).
- `pnpm --filter web build`: exit 0. `node apps/web/tools/check-bundle-budget.cjs`:
  "Bundle budget: 2182 chunks, total 20.32 MB, largest 0.84 MB (29gy4k53hf9za.js), largest
  gzipped 206 KB (29gy4k53hf9za.js). OK: bundle sizes within the ratcheted ceiling."
  Largest chunk exact: **211,339 bytes** gzipped as the budget tool computes it
  (`zlib.gzipSync(buf, { level: 9 })`), raw 880,716 bytes; `gzip -9 -c | wc -c` gives 210,780.
  Ceiling 211,807 bytes: 468 bytes under before the tool's 2% tolerance.
  `bundle-budget-baseline.json` untouched; no new dependency.

How the browsers ran here: Chromium is the pre-installed one, launched through
`executablePath: '/opt/pw-browsers/chromium'` from a throwaway config (not committed), because
the repo's Playwright 1.59.1 wants a headless shell that is not installed. WebKit is
Playwright's build in a scratch folder with `npx playwright install-deps webkit` (installed
before builders were asked not to install it). The dev server must be started with
`NEXT_PUBLIC_API_URL=http://api.invalid/api/v1` (as `playwright.config.ts` sets for its own
server), or every test in `touch-template-from-scratch.spec.ts` fails at "Template not found".

## Unverified / not done

- Sandbox browsers, not real Safari or a real screen; Preview and the player agree because
  Preview calls the player's functions, not because they were run side by side on a screen.
- The Review panel's empty-state line ("Checked, per page: off-screen elements, hairline sizes,
  tap-target size, overlapping text") is pre-existing English-only text and does not list the
  touch-wiring checks; left as it is.
- The row editor's "a link wins" behaviour (toggle shown unticked on a row with a page, flag
  dropped on save) has no unit test of its own; the widget and Review rules do.
