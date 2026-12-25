# 2026-12-15 — Editor batch 7: three builder branches on one base

Branch `claude/editor-batch-7`, cut from `8725f7c` (the head of `claude/editor-fixes-and-web-pages`, pull request #480). Integrated and tested by Claude Opus 5.5 in a Claude Code cloud session; not a pull request, not reviewed. The Lead reviews, gates and merges.

**Two red results remain on this branch and need a decision (see "Decision needed").** Everything else listed below passed.

## What merged (merge commits, no rebase, no squash; each builder's commits keep their authorship)

| Branch | Head | Cut from | What it does |
|---|---|---|---|
| `claude/toolbar-looking-is-not-editing` | `f5edd82` | `818767d` | Looking at the editor's toolbars writes nothing; a typed value is one Undo step. Editor source, a Jest sweep in seven files, one browser spec. Handoff: `docs/handoffs/2026-12-14-toolbar-looking-is-not-editing.md`. |
| `claude/visible-text-answers-its-click` | `84ce0bd` | `65dc04b` | An edit-mode-only click resolver (`EDUCMS-CLICK-RESOLVE-V1`) baked into 26 boards, so a click on visible text reaches that text. Handoff: `docs/handoffs/2026-12-14-visible-text-answers-its-click.md`. |

Commits on top of `8725f7c`: `b2062af` (merge, toolbar branch), `28d045e` (merge, click branch), `10af8b4` (designer exemplars rebuilt), and this handoff.

## Conflicts and how each was resolved

- `apps/web/src/components/template-builder/BuilderShell.tsx` (imports only): both sides kept. The React import carries `useMemo` (base) and `useId` (toolbar branch); `save-request` (base) sits beside `edit-burst` and `held-text-field` (toolbar branch).
- `apps/web/public/templates/school/elem-bell-color-hop.html`, `school/ms-bell-locker-line.html`: never hand-merged. **Every** board the click branch touched (all 26, conflicting or not) was taken from the base, which carries media companion V3. Then the resolver was baked again by its injector (below).
- `apps/web/public/templates/_thumbs/poster-manifest.json`: the base's file, with the 26 boards' provenance recomputed by the command in the click branch's handoff. Before that, all 330 base entries matched their boards' HTML (sha256, first 16 hex); afterwards the only mismatches were the 26 changed boards, and the recomputation fixed exactly those.
- `apps/web/public/templates/CLAUDE.md`: merged cleanly. Both the base's lines and the click branch's added rule are present.
- No i18n file changed on either branch.

## Injector runs (from the repository root unless noted)

| Injector | Result on the merged tree | Run? |
|---|---|---|
| `node apps/web/scripts/inject-media-controls.cjs` | `EDUCMS-MEDIA-CONTROLS-V3: updated 0 boards`. Already current everywhere. | yes (no-op) |
| `node apps/web/scripts/inject-click-shim.cjs signage` | injected 0, skipped 221 of 221. Already current. | yes (no-op) |
| `node apps/web/scripts/inject-shim-v2.cjs` | **would replace V15 with V16 on 212 boards** (2,756 insertions, 1,908 deletions). V16 also changes how saved overrides are applied, so this would change played boards. The click branch's handoff left them on V15 for that reason. | **no**, reverted. The Lead's or owner's call, separately. |
| `cd apps/web && node scripts/inject-click-resolver.cjs <the 26 boards>` | injected 26; a second run skipped 26; `--list` prints exactly the 26 boards listed in the click branch's handoff. | yes |

**Board-diff proof** (a script run against `8725f7c`, over every `.html` under `apps/web/public/templates` and `apps/web/public/holiday-templates`): 391 boards; 390 carry companion V3 on the base and all 390 carry it byte-identical here; 26 boards changed, exactly the click branch's list; removing the resolver block (`BLOCK` from `apps/web/scripts/board-click-resolver.cjs`, plus its newline) from each gives the base file byte for byte; no board added; 0 problems.

- `node apps/web/tools/check-board-editability.cjs`: OK, 332 boards click-editable.
- `node apps/web/tools/check-poster-freshness.cjs 8725f7c98`: OK, 26 boards changed, every poster updated.
- `node apps/api/scripts/build-designer-exemplars.cjs --check` was STALE after the merge, as the click branch's handoff predicted: `signage/retail/02-storefront-aperture` is a designer exemplar. Rebuilt in `10af8b4`: `apps/api/src/ai/designer-exemplars.generated.ts` changes four lines (`sourceSha256` ×2, `strippedRuntimes` gains `EDUCMS-CLICK-RESOLVE-V1` ×2). The compiled exemplar HTML is unchanged. `--check` is now up to date.

## Posters: measured, none regenerated

The resolver runs in edit mode only, and the poster capture never sends edit mode. Measured with `gen-template-posters.cjs` in this container, on static copies of `apps/web/public` (one with the base's 26 boards, one with this branch's), two captures each:

| Pair | Posters with any pixel different (of 28 PNGs for the 26 boards) |
|---|---|
| this branch vs base | 14 and 18 |
| base vs base (same HTML, two runs) | 17 |
| this branch vs this branch | 15 |
| base vs the committed PNGs | 17 |

Every difference is 0–1.2 % of pixels, on boards that draw a live clock, period or date. The noise between two captures of the same HTML is as large as the before/after difference, so there is no evidence the block changes a drawn pixel. No PNG is committed and `POSTER_VERSION` is not bumped; only the provenance changes.

## Checks (this container: 4 cores, Linux, Node 22.23.5)

- `pnpm --filter "./packages/*" build`, then `pnpm --filter web exec tsc --noEmit`: **0 errors**.
- ESLint on the 19 changed `.ts`/`.tsx` files under `apps/web`: no new findings. `BuilderShell.tsx` has 41 errors and 6 warnings, and `BackgroundPanel.tsx` 3 errors (`no-explicit-any`, `exhaustive-deps`), the same counts as the base's files. The other 17 files are clean.
- `node scripts/venueos.cjs verify`: 37 gates (1 skipped, `apk-debuggable`). First run: 7 failed. Four of them needed a production build (`bundle-budget`, `client-sentry`, `csp-prerender`, `help-prerender`). After `pnpm --filter web build` (exit 0) all four are green: bundle 2,242 chunks, 19.88 MB, within the ceiling; client-sentry OK; 61 prerendered routes OK; 29 of 29 help articles. **Red locally, not caused by this branch:** `doc-age` (docs older than their limit), `node-security` (Node 22.24.0 security release is newer than the pinned 22.23.5 in both Dockerfiles), `player-test-execution` (needs the Android test results). The bundle-budget baseline was not touched.
- **Jest, targeted** (the seven `toolbar-sweep-*` files, `toolbar-sweep-groups`, `bar-popover-disclosure`, `properties-focus-blur-sweep`, `number-field-unsaved`, `async-writers-registry`, `recovery-copy-before-replace`, `recovery-storage-failures`): 14 suites, 131 tests, **123 passed, 8 failed** (`toolbar-sweep-boards` 2, `-inputs` 4, `-panels` 2). All 8 are the Ctrl+S case below.
- **Jest, whole web suite once:** 907 suites, 13,961 tests: **13,953 passed, 8 failed** (the same 8). `toolbar-sweep-text` was killed by the container out of memory (SIGKILL) in the full run. It passes alone (and in the targeted run).
- **Browser**, `apps/web/playwright.sandbox.config.ts` against `next dev -p 3100` with `NEXT_PUBLIC_API_URL=http://api.invalid/api/v1`, three workers, `--trace off`, no retries. Specs: `builder-toolbar-looking-is-not-editing`, `board-text-click-sweep`, `board-text-click-target`, `board-photo-rotation-frame`, `board-photo-rotation-sweep`, `homebuilder-image-controls`, `builder-media-editing`. Result: 276 tests, **272 passed, 4 failed**: `builder-toolbar-looking-is-not-editing` "a web page address typed in its popover is saved by Ctrl/Cmd+S while still typing" and "a countdown date typed in the bar's popover is saved by Ctrl/Cmd+S while still typing", in both engines. `homebuilder-image-controls` passed in both engines here (the click branch reported it failing in its own container on master).
  - Browsers: the repository pins Playwright 1.59.1 (Chromium headless shell 1217, WebKit 2272). The container's preinstalled build is 1243 and it has no WebKit. Both were installed with the repository's own Playwright into a separate `PLAYWRIGHT_BROWSERS_PATH`, plus WebKit's system libraries (`playwright install-deps webkit`).
  - Fonts: the repository has no fontconfig file under `tools` or anywhere else. The runs used the container's default fonts, not a CI-matched set.

## Red/green

The new specs were run with the base's product code and kept as is, then on this branch. "Base" means the branch's test files over the base's product code: for the toolbar branch, `BackgroundPanel.tsx`, `BuilderShell.tsx`, `SelectionControls.tsx`, `usePages.ts` and `ui/date-field.tsx` checked out from `8725f7c`; for the click branch, the 26 boards checked out from `8725f7c` (no resolver).

| Spec | Base | This branch |
|---|---|---|
| `builder-toolbar-looking-is-not-editing.spec.ts` (11 tests × 2 engines) | **20 failed**, 2 passed ("Tab across the whole editor" in each engine) | 18 passed, 4 failed (the Ctrl+S-in-popover tests) |
| Jest: the toolbar sweep + `bar-popover-disclosure` (35 tests) | **27 failed**, 8 passed; `bar-popover-disclosure` fails | 27 passed, 8 failed (Ctrl+S in a popover) |
| `board-text-click-sweep.spec.ts`, default sample, both engines | **6 boards fail in each engine**: `hs/hall-bulletin`, `kiosk/qsr`, `school/ms-bell-rotation-radar`, `signage/bar/02-cocktail-menu`, `signage/church/01-welcome-flagship`, `signage/retail/02-storefront-aperture`, the six baked boards in the sample | none fail |

The full `BOARD_TEXT_SWEEP=all` corpus was not re-run here; the click branch's handoff records it.

## Decision needed: Ctrl/Cmd+S while typing inside a toolbar popover

**The product rule and the new test disagree; neither is a merge mistake.**

- The base has commit `86edc3c` ("Ctrl+S and Ctrl+Shift+S do nothing while Preview shows or an overlay owns the keyboard"). `overlayLocksDesignEditing` (`builder-shortcuts.ts`) treats a key pressed inside **any** dialog, menu or popover as locked, and the `BUILDER_SHORTCUTS` comment says so in words ("a dialog, menu or popover owns the keyboard, every one of them does nothing to the design and sends nothing").
- The toolbar branch, cut before that commit, asserts the opposite for fields inside a bar popover (the web page address, the countdown date, the hex colour picker, the rotation and font size in the canvas right-click menu and in "Rotate, order and delete"): Ctrl+S while typing there must save, carrying the typed value.
- What the operator sees today on this branch: Ctrl+S in such a field does nothing and says nothing. Nothing typed is lost: the value is written when the field is left and the design shows Unsaved.
- **Evidence that this is the only cause:** in a scratch run with the overlay lock lifted for the save key alone (`(snapshot.locked && !saveKey)` in `BuilderShell.tsx`'s key handler; not committed), `toolbar-sweep-boards` and `-inputs` passed in full. `-panels` then failed one test on something else: the sweep's `usePutOnScreen` mock returns `undefined`, while the base's `put-on-screen-from-editor.ts` reads `outcome.kind` from it (`TypeError` at line 96). That mock is out of date with the base's put-on-screen API (it should return an outcome object) and only shows once a save goes through.

Options:
1. **Allow the save key in a non-blocking popover** (commit the focused field, then save), and keep it locked in Preview and behind a blocking dialog; fix the sweep's put-on-screen mock. Recommended: it is what invariant 2 ("what is typed is what is saved") asks, and Ctrl+S is the one shortcut that writes nothing to the canvas.
2. **Keep the base rule** and change the toolbar branch's sweep and spec to assert it: Ctrl+S inside a popover sends nothing and the typed value stays unsaved for the next save.

Either way it changes either product behaviour or a test's assertion, so this branch does neither. Until it is decided, the 8 Jest tests and 4 browser tests above stay red, and the required `Build, Lint & Test` job is expected to fail on them.

## Not verified here

- The full `BOARD_TEXT_SWEEP=all` corpus, and the click branch's played-board comparison (`compare-played-boards.cjs`), were not repeated on the merged tree.
- No real builder session on a bench screen or an LED controller.
- CI was not run (nothing is a pull request); local preflight is not proof CI passes.

## The Lead's ruling and integration (2026-12-15)

**Option 1, with the line drawn at modal overlays.** The save keys are held
by Preview and by a modal overlay (`aria-modal`, an open `<dialog>`, an alert
dialog, `data-builder-overlay="modal"`): a confirm, the "Save as copy" name,
Keyboard shortcuts, the asset library, "Kept on this device". In an editing
tool that floats over the design they commit what is typed and save. That
covers the toolbar popovers, the colour pickers (non-modal `role="dialog"`),
the right-click menu with its size and rotation fields, and Version history.
"Blocking" was not the right line. With the save key let through only in
non-blocking popovers, two sweep tests stayed red: the colour picker and the
right-click menu are blocking overlays but editing tools. Every other
shortcut keeps the overlay lock as it was (`overlayLocksSave` in
`builder-shortcuts.ts`; `BuilderShell.tsx` key handler). This is what the
recorded rule for the Preview fix said: Preview or a blocking dialog, never
a popover.

The sweep's put-on-screen mock now answers like the real hook.

Red/green, run by the Lead: `toolbar-sweep-inputs`, `-panels` and `-boards`
on the product code before the fix (with the corrected mock): **8 failed**,
3 passed. After the fix all pass, and so do `BuilderShell.overlay-keyboard`
and `BuilderShell.preview-keyboard` (Preview and a modal dialog still hold
Ctrl+S): 120/120.

Integration: `origin/master` (with #481) and the lost-work branch
(`lead/lost-work`, PR #482) are merged in. The only conflict was the
`save-request` import line in `BuilderShell.tsx`, and both sides were kept.
The first-paint branch (F) is not part of this pull request: it changes what
screens draw and waits for the owner's go.

---

# The stacked branch: `claude/editor-batch-7-first-paint`

`claude/editor-batch-7` plus `claude/moved-text-first-paint` @ `27b2d6e` (cut from `65dc04b`). On the 28 homebuilder and brookfield photo boards, a moved text is drawn at its saved place from the first frame (handoff `docs/handoffs/2026-12-14-moved-text-first-paint.md`). **This changes what a played board draws when it has a moved text, so it needs the owner's go.** It is kept on its own branch for that reason.

Commits on top of `claude/editor-batch-7`: `79d3758` (merge of the first-paint branch), then a merge of `claude/editor-batch-7` that brings this handoff, then this section.

## Merge

- No textual conflict. `apps/web/CLAUDE.md` merged cleanly; both sides' text is present (the base's rules and the first-paint rule under "An edit that changes a board's address reloads its frame").
- Board files were **not** taken from git's merge. All 28 boards were taken from `claude/editor-batch-7` (the base's V3 files; the click branch touches none of them). Then, from the repository root:
  1. `node apps/web/scripts/build-homebuilder-carousel.cjs`. Its output `_native-image-carousel.js` is byte-identical to the bundle committed on the first-paint branch.
  2. `node apps/web/scripts/inject-text-first-paint.cjs`: 28 updated; a second run updated 0; `--check`: 28 boards current.
  3. `node apps/web/tools/check-board-editability.cjs`: OK, 332 boards.
- **Board-diff proof** (a script run against `claude/editor-batch-7`): 391 boards; exactly the 28 listed boards changed; removing the two `EDUCMS-TEXT-FIRST-PAINT-*` blocks from each gives the batch-7 file byte for byte; each board's two blocks equal the ones on the first-paint branch; companion V3 byte-identical on all 390 boards that carry it; the click resolver byte-identical on its 26 boards; 0 problems.
- `inject-shim-v2.cjs` and `inject-media-controls.cjs` were not re-run on these boards, for the reasons in the first part.

## Posters: measured, none regenerated

`gen-template-posters.cjs` for the 28 boards, in this container, from a static copy with the batch-7 HTML and from one with this branch's HTML: **both runs wrote PNGs byte-identical to the committed posters** (git saw no PNG change). The change draws nothing different on a poster (a poster has no moved text), and this container reproduces these posters exactly. Only the 28 provenance entries in `poster-manifest.json` change; the file equals the one the poster tool wrote from this branch's HTML. `check-poster-freshness.cjs 8725f7c98`: OK, 54 boards changed (26 + 28), every poster updated. `build-designer-exemplars.cjs --check`: up to date (no exemplar among the 28).

## Checks

- `pnpm --filter web exec tsc --noEmit`: **0 errors**. No `apps/web/src` file changes on this branch over batch-7, so ESLint is as in the first part. The new `apps/web/scripts/*.ts` and `.cjs` files are not in the web lint set.
- `node scripts/venueos.cjs verify`: 37 gates, **3 failed**: `doc-age`, `node-security`, `player-test-execution`, the same local reds as above. The four build-dependent gates read the production build made on `claude/editor-batch-7`; this branch changes no source the build compiles, so it was not rebuilt.
- **Jest, whole web suite once:** 907 suites, 13,955 tests: **13,947 passed, 8 failed** (the same Ctrl+S-in-popover 8). `sw-playlist-quota.test.ts` and `properties-focus-blur-sweep.test.tsx` were killed by the container out of memory (SIGKILL) in the full run. Re-run alone with `toolbar-sweep-text`: 3 suites, 14 of 14 passed.
- **Browser**, same setup as above, the seven specs plus `moved-text-first-paint`: 314 tests, **310 passed, 4 failed** (the same two Ctrl+S-in-popover tests in each engine). All 38 `moved-text-first-paint` results passed (19 per engine).

## Red/green

`moved-text-first-paint.spec.ts`, both engines, with `_native-image-carousel.js` and the 28 boards checked out from `claude/editor-batch-7` (the spec kept): **26 of 38 failed**. Chromium: every top-level, builder canvas, Preview and player frame recording, and "the hold is released after the bound". WebKit: the same surfaces where WebKit paints before the delayed script arrives, plus "final placement" on `portrait/06-community-story` `community.caption` (no `!important` inline transform when read). The first-paint branch's handoff says final placement passed on master in both engines; this one WebKit failure was seen only on that red run and was not looked into. On this branch: **38 of 38 passed**.

## Still owed (from the first-paint handoff)

- A look on a real bench screen and on an LED controller (Chromium 83–87).
- The homebuilder install manifest `docs/templates/homebuilder-install-manifest.json` matched none of the 28 boards before this change either; not changed.
- ~~The owner's go to ship a change to what a played board draws.~~ Given 2026-12-15 ("Yes on the other 4 items": ship it). The Lead merged the batch pull request's head (#483) into this branch and opened its own pull request.
