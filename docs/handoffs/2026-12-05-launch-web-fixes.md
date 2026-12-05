# Three web fixes: board click focus, pairing splash spacing, Settings > AI plan line

**Status.** Branch `claude/launch-web-fixes`, cut from `origin/master` `3d3db7f25`. Three fix commits plus this handoff, committed locally, not pushed, no pull request. Model: Claude Opus 5.5 (Claude Code). Nothing here touches the emergency path, auth, schema or CI. Fix 2 is player code (ships to the APK's web view and to Taurus panels): it changes selector specificity only, no property values.

| Commit | Fix |
|---|---|
| `afe1d3eb9` | Builder: clicking a text on a board focuses the field's text box, not its Hide button |
| `5091f7184` | Player: the pairing splash keeps its margins, padding and borders in a production build |
| `504e16f15` | Settings > AI: the line shown to an organisation with no key of its own matches its plan |

## 1. Board click focuses the text box (`PropertiesPanel.tsx`)

**Cause.** The `educms-field-click` handler in `ExternalHtmlTextEditor` focused `row.querySelector('input,textarea,select,button')`. Text rows render their Hide toggle before the input, so focus landed on Hide; typed letters were dropped and the first Space or Enter hid the text on the board.

**Fix.** Prefer a text-entry control (`BOARD_ROW_TEXT_ENTRY`: text-like inputs, textarea, contenteditable), falling back to the old selector for rows without one (photo, video, action, media).

**Evidence.** `apps/web/src/components/template-builder/__tests__/board-click-focuses-text-input.test.tsx` mounts `ContentFields` with a two-field board, replays the board's click message and checks `document.activeElement`. On the old selector 3/3 fail (focus is `<button aria-label="Hide Brand & Identity · Name">`); with the fix 3/3 pass. All 84 template-builder suites pass (833 tests).

**Reachability (module graph, not grep).** `src/app/[schoolId]/templates/builder/[id]/page.tsx` → `BuilderShell.tsx` → `PropertiesPanel.tsx`; inside, `PropertiesPanel` renders `ContentFields`, which pushes `ExternalHtmlTextEditor`. Negative control: `BottomToolbar.tsx` comes back unreachable from the same route.

**Follow-up.** The unmerged `claude/builder-field-jump` branch moves this handler into `board-field-jump.ts` with the same first-match selector. Whichever lands second must carry the text-entry preference, or the defect returns. Not covered here: a browser e2e that types into the field after a real iframe click (the jest test proves where focus lands).

## 2. Pairing splash spacing (`KioskSplash.tsx`)

**Cause.** `postcss.config.mjs` flattens Tailwind's cascade layers for Chromium 95 panels, leaving the preflight reset at two IDs of specificity (`:not(#\#):not(#\#){margin:0;padding:0;border:0 solid}`). The splash ships its CSS in an inline `<style>` at class specificity, so in production every margin, padding and border on it computed to zero. `SplashNetworkCard` had already been moved onto `sceneCss()` for the same reason; the main splash had not.

**Fix.** The sheet is emitted as `sceneCss(SPLASH_CSS)`: each selector gets the `SCENE_BOOST` prefix (three IDs: above the reset, below Tailwind utilities). The `[data-led-narrow]` rules are keyed on `<html>`, which has no ancestor, so they are rewritten to `html[data-led-narrow]<SCENE_BOOST> …` and stay above the base and small-viewport rules they override. No property changed; no `inset`, no new flex `gap`.

**Evidence.**
- Production builds (`next build` with `NEXT_PUBLIC_API_URL=http://api.invalid/api/v1`, then `next start`), API mocked, Chromium 1217 and WebKit 2272, 1920×1080 and 1080×1920. Before: `.kiosk-orient-btn` padding `0px`, `.kiosk-instructions` margin-bottom `0px`, orientation pill border `0px`, active button transparent, in all four. After: `8px 18px`, `32px` (landscape) / `36px` (portrait), `1px`, `rgb(99, 102, 241)`, no stage overflow, in all four.
- `apps/web/tests/e2e/player-pairing-splash-spacing.spec.ts`: fails on the old build in both engines (`Expected "8px", Received "0px"`), passes on the new one in both.
- On the new build, `player-poster-canvas.spec.ts` and `player-chromium83-shim.spec.ts` pass in both engines (20/20), including the 320-wide narrow-LED poster.
- `apps/web/src/components/player/__tests__/KioskSplashCss.test.tsx` pins that every rule is boosted and the narrow-LED rules stay anchored on `html`.
- `check-taurus-safety`, `check-inset-serialization`, `check-scene-css` clean.

**Reachability.** `src/app/player/page.tsx` → `components/player/KioskSplash.tsx` → `components/widgets/scene-css.ts`. Negative control: `AiKeyCard.tsx` is unreachable from `/player`.

**Not verified.** No on-glass check on a Chromium 83 (Taurus) or Chromium 95 panel. `LEGACY_SPLASH_CSS` in `apps/web/src/app/player/legacyPolyfills.ts` (served only below Chrome 79) is unboosted: its non-`!important` margin and padding rules would still lose to the reset on those engines. Separately, the splash's existing flex `gap` rules (within the taurus-safety baseline) do not apply on Chromium 83; this change neither adds nor fixes them.

## 3. Settings > AI plan line (`AiKeyCard.tsx`)

**Cause.** The no-key banner showed "You're on our free trial" whenever `platformFallbackAvailable` was true, a deploy-wide fact, without reading `usage.plan` / `usage.planRequired`, which `GET /ai/key` already returns.

**Fix.** `aiKeyBanner(status)` picks one line:

| State (from `GET /ai/key`) | Line |
|---|---|
| `usage.planRequired` or `usage.plan === 'none'` | `planRequiredBanner` with the add-on price (`aiAddonPrice`) and a "See plans" link (`billingPlansHref`) |
| no platform key, or `usage.source === 'none'` | `addKeyBanner` (unchanged) |
| `usage.plan === 'ai'` | `planIncludedBanner` |
| `usage.plan === 'trial'` | `freeTrialBanner` (unchanged text) |
| our key, plan not reported (allowance service off) | `platformKeyBanner`, no plan or trial wording |
| own key, or covered by the parent organisation's | no line (unchanged) |

Four new keys in en, es and zh.

**Evidence.** `apps/web/src/components/settings/__tests__/AiKeyCard.test.tsx` asserts exactly one line per state by walking the card's text. On the previous card 6 of the new cases fail (it shows the trial line for the AI-plan, plan-required and unreported-plan states, and has no `aiKeyBanner`); the trial and no-platform-key cases pass both before and after, as they should. With the fix 12/12 pass.

**Reachability.** `src/app/[schoolId]/settings/ai/page.tsx` → `components/settings/AiKeyCard.tsx` → `lib/ai-plan.ts`.

**Not done.** Not rendered in a browser. The AI boards card showing a bare "plan" in the plan-required state was not investigated.

## Gates run on the final tree

Targeted jest (player, settings, scene-css, legacyPolyfills, the new builder test): 40 suites, 465 tests passed. Template-builder jest: 84 suites, 833 passed. `tsc --noEmit` (apps/web): clean. `check-i18n-parity`, `check-pill-rules`, `check-taurus-safety`, `check-inset-serialization`, `check-scene-css`, `pnpm mobile-perf-guard`: all exit 0. ESLint on the changed files reports only findings on lines this branch did not touch.

CI has not run on this branch; nothing here is deployed.
