# Touch kiosks: fixes from the independent review (2026-12-11)

Branch `claude/touch-review-fixes`, cut from `origin/master` 3dd366d22. It fixes what an independent
review found in the touch-kiosk work merged earlier today (merge 7cf82c116). Written by Claude Opus 5.5
in Claude Code. Committed locally only: not pushed, no pull request, CI has not run.

Scope: the web player's touch side, the touch widgets, the builder toolbar chip, the visitor-language
provider and `pair-return.ts`. Not touched: the API, the schema, migrations, environment variables, CI.
No new periodic network call. Every fix started with a failing test.

Two other agents worked in parallel: one on page links in the directory and floor-map config, one on
the builder bottom bar. This branch stays out of both. In files they may share (`BuilderShell.tsx`,
`TouchDirectoryEditors.tsx`'s test), the edits are a few lines.

## 1. An alert ends the visitor's choices before it paints (life-safety change class)

**Problem.** The visitor's language, high contrast and the "Are you still there?" notice ended only
on the idle return, or when the template id changed. The second case runs in a passive effect
cleanup, which happens after paint. While an alert was up on a touch board, the player's own
emergency strings could render in the visitor's language. The alert template could also paint one
frame with the visitor's settings.

**Fix.** This change only reads emergency signals; it does not change how an alert works.
- `apps/web/src/app/player/page.tsx` lines 12065–12075 compute `touchAlertUp` with `alertTakesScreen`.
  It reads these existing values and nothing else:
  - line 12066: `activeEmergency` (page state)
  - line 12067: `emergencyRenderHold` (display hold store)
  - line 12068: `emergencyPlaybackHold` (display hold store)
  - line 12069: `pushedEmergencyMessage` (shown pushed message)
  - line 12070: `polledEmergencyHeld`
  - line 12071: `polledEmergencyTakeover`
  - line 12072: `playlist?.isEmergency`
  - line 12073: `emergencyTemplateReady`
- Line 12075 calls `useEndVisitOnAlert(touchAlertUp, () => setStillThere(false))`
  (`touchVisitNotices.tsx`). This hook hides the notice and calls `announceTouchBoardReset()` from a
  layout effect, so the reset happens before paint.
- Line 14680 adds a second guard: the notice is not drawn while `touchAlertUp` is true. Before, it
  checked `activeEmergency` only.
- `I18nProvider.tsx` used to restore the screen's language through an async catalog load, which
  painted at least one more frame in the visitor's language. It now keeps the catalog it had before
  the visitor's choice and puts it back in the same commit, cancelling any visitor load still in
  flight.
- The high-contrast stylesheet now resets any zone inside `[data-edu-emergency-root]` to
  `filter: none`. That attribute marks every emergency surface: the crash, fallback, template and
  media roots. The reset is an override rule, not a complex `:not()`, so it works on Chromium 83.
- Unchanged: `applyManifest`, the interlock, the emergency renderers, signatures and ordering.

**Evidence.**
- `touchVisitEndsOnAlert.test.tsx` checks three things:
  - Any single signal is enough to end the visit.
  - The visit ends once per alert, and immediately when a screen boots into an alert.
  - The reset runs in a layout effect: a later sibling's layout effect already sees it. As a
    negative control, the test was run against a passive-effect version of the hook, and it fails
    there.
- A source check pins the eight signal reads.
- `visitor-locale-sync-reset.test.tsx`: inside a synchronous `act`, the language and `html[lang]` are
  back to English and nothing is fetched.
- `accessibility-tray-touch.test.tsx`: `getComputedStyle` gives `filter: none` inside an emergency
  root and `contrast(1.5)` outside one.

**Unverified on glass.** This needs a bench drill. On a touch board, switch the language with the
Language picker and turn on high contrast, then raise a drill on that bench screen. The drill must
paint in the screen's own language, with no contrast filter and no still-there notice, from its first
frame. Also check the all-clear: after it, the board comes back with the screen's language and
contrast off.

## 2. "Live on N screens" overclaimed

**Problem.** The number is schedule reach, but the chip called the template "live".

**Fix.** The chip beside Save now shows the gallery's wording (`usagePillLabel`: "Active · N
screens") in en/es/zh. Its hint says it counts schedules, not what each screen shows; "plays right
now" is gone. The prop is renamed `scheduledScreens`.

**Evidence.** `toolbar-put-on-screen-live.test.tsx` checks that:
- the chip text equals `usagePillLabel`'s output, in singular and plural;
- the word "live" never appears;
- the hint mentions schedules, and does not say "right now" or "plays".

## 3. Smileys and the spin wheel said answers were "counted"

**Problem.** The smileys and spin wheel said a visitor's answer was counted, but nothing reads that
count.

**Fix.**
- On the screen, the smiley thank-you now says "Answers are not stored or reported yet." It used to
  say "Your answer was counted."
- The smiley and spin-wheel editor help says the same. The spin wheel's screen text never claimed a
  count, so it is unchanged.
- Trivia's on-screen score is unchanged.
- All copy is in en/es/zh.

**Evidence.** Tests in `touch-engage-interactive.test.tsx` and `touch-engage-builder.test.tsx`.

## 4. "Larger text" is removed from the tray

**Problem.** `zoom: 1.25` on each zone had no net effect on widgets that size from their height,
because they measured the zoomed box as smaller. Text set in px clipped.

**Why it could not be fixed here.** A widget whose sizes are all fractions of its height looks the
same at any uniform scale that fits the zone. Scaling around the widget, or passing a scale factor to
its wrapper, cannot make its text bigger without clipping. A real "Larger text" needs each widget to
reflow its own layout, which is a per-widget design job.

**Fix.** Per the brief ("remove the toggle rather than leave a control that lies"), the toggle is
removed from:
- the tray;
- the Properties checkbox list;
- the stylesheet;
- the registry description;
- the help copy, in all three languages.

A board saved with `controls: ['largeText']` no longer shows the toggle; a tray saved with only that
control now shows no toggles.

**Evidence.** `accessibility-tray-touch.test.tsx`:
- no Larger text toggle, even for a saved board that lists it;
- no `zoom` in the stylesheet.

**Test changed.** In `touch-directory-editors.test.tsx`, "Accessibility tray: ticks the settings to
offer" used to click the Larger text checkbox. It now asserts that checkbox is absent and toggles High
contrast instead.

**Playwright.** No measurement was taken, because there is no longer anything to measure.

## 5. Floor-map pins placed against the image

**Problem.** Pins were positioned as a share of the whole box, but the map image is letterboxed
inside it, so pins could land in the empty bands.

**Fix.**
- Pins now sit in a layer sized to the image's rendered rectangle. `containRect` works it out from the
  image's natural size and the area's `offsetWidth`/`offsetHeight`. It is measured again on image
  load, with ResizeObserver, or on window resize where ResizeObserver is missing.
- The pin button is now only the dot's hit area (44 px minimum). The label hangs below it out of
  flow, so `translate(-50%, -50%)` centres the dot.
- Uses no `inset`, no flex `gap` and no `aspect-ratio`, so it is safe on Chromium 83.

**Evidence.** `floor-map-pins-on-image.test.tsx`:
- `containRect` for letterbox, pillarbox, exact fit and unknown sizes;
- after the image loads in jsdom, the pin layer is 0/100/400/200 px for a 2:1 map in a 400 px square;
- the label is absolutely positioned.

**Unverified.** Not measured in a real browser.

## 6. The still-there notice leaked state

**Fix.**
- The idle-timer effect cleanup now clears the notice, the notice timer and the "touched" mark.
- The notice was moved to `touchVisitNotices.tsx`.
- A press on it that never clicks no longer leaves it up for a whole idle period:
  - `pointercancel` hides it at once;
  - `pointerup` hides it after 350 ms. A real click always arrives sooner and is still swallowed by
    the notice, so the tap never falls through to the tile underneath.

**Evidence.** `touchStillThereNotice.test.tsx` covers click, pointerup without a click, pointercancel
and the cleanup.

**Test changed.** `touchStillThereTap.test.ts` used to look for the notice's onClick in `page.tsx`. It
now looks in `touchVisitNotices.tsx`. The behaviour is the same; only the file it checks moved.

**Unverified.** The 350 ms grace was not tested on a real touch panel. If a slow WebView delivers its
click later than that, a tap on the notice could reach the tile underneath. The bench check: tap
"I'm still here" over a Back tile and confirm the page does not change.

## 7. The directory's on-screen keyboard

**Fix.**
- `directoryKeyboardMetrics(height)` sizes the keys from the widget's height, with a 44 px minimum
  and a 96 px maximum. It also sizes the spacing, padding, query row and text.
- The panel has an explicit height. In a zone too short, or too narrow, for 44 px keys (narrow is
  checked against the 1.6 × height box that `withScaleToFit` guarantees), the panel is scaled from its
  bottom edge, so the bottom row is never cut off.
- `OnScreenKeyboard` gained optional `keyHeight`, `keySpace` and `fontSize` props. Its other callers
  are unchanged.
- The search folds diacritics on both sides (NFD, then the combining marks U+0300–U+036F are
  stripped; this works on Chromium 83). It matches name, department and room.

**Evidence.** `directory-keyboard-fit.test.tsx`:
- for every height from 60 to 2400 px, the panel fits in height and the top row fits in width;
- keys are never under 44 px;
- in the rendered widget, key sizes match the metrics, and the panel is scaled in a 150 px zone;
- "Núñez" matches "NUNEZ"; department and room match.

**Unverified.** Not run in Chromium 83 or WebKit.

## 8. Nits

- **One start page.** `startPage()` in `touchPageHistory.ts` is the one rule. `page.tsx`'s
  `defaultScene` calls it. Before, the renderer took the first page in the array and the page walk
  took the lowest `sortOrder`. They agree for any manifest the API sends today, because pages arrive
  sorted. Evidence: `touchStartPageOneSource.test.ts`.
- **`safeReturnTo`.** It now rejects `.` and `..` path segments, in plain form, `%2e` in any case,
  `%252e`, and `..%2f`. A path that cannot be decoded is also rejected. Dots that are not a whole
  segment are still allowed. Evidence: `pair-return.test.ts`.
- **Spin wheel.**
  - New `cooldownSec` field: default 3 s, range 0–30. In Properties it is "Seconds before the next
    spin", in en/es/zh. The wheel and its button stay locked for that long after a result.
  - The wheel listens for the touch-board reset, so an idle return during a spin leaves it ready, and
    the interrupted spin never lands a result.
  - Evidence: `touch-engage-interactive.test.tsx`.
- **Back taps in touch analytics.** A Back tap now reports the page it opens. `analyticsTargetFor`
  works this out from the visitor's page walk at the moment of the tap; the analytics listener runs
  before the scene-change listener moves the walk. With no pages known, it keeps `__previous__`.
  Evidence: `touchBackAnalytics.test.ts`.
- **Notice sizes.** The notice and the empty-page card are sized in `vmin`, with a `max()` floor and
  a 44 px button minimum (`TOUCH_NOTICE_SIZES`).
  - Before, the title was a fixed 36 px; it is now 4.4 vmin, about 47 px at 1080p.
  - Unverified on a 4K or an LED poster canvas.

## Gates

- `npx tsc --noEmit -p apps/web`: clean.
- jest for `src/app/player`, `src/components/widgets`, `src/components/template-builder`, `src/lib`
  and `src/i18n` (441 suites), run twice in full:
  - First run: 6851/6851 tests passed. Two suites failed to complete: `homebuilder-image-controls`
    and `repeat-groups-editor`.
  - Second run (`--maxWorkers=50%`): 6855 of 6856 tests passed. `website-tabs-editor` hit a 5 s
    timeout, and `mp4-inspect` failed to run.
  - Each of those four suites passes when run alone (11/11 and 13/13 tests).
  - None of the four is touched by this branch. The failures look like timeouts under load, not
    regressions.
- `check-i18n-parity`: OK, 8667 keys.
- `check-inset-serialization`: clean, 0 confirmed landmines.
- `check-taurus-safety`: OK, within baseline.
- `check-rulebook`: PASS.
- `mobile-perf-guard`: clean.

## Not done

- No Playwright run for the keyboard, the floor map or the notice.
- `components/player/TouchOverlay.tsx` still picks its own start page with
  `scenes.find(isDefault) || scenes[0]`. It is a cross-template overlay, outside this brief.

## Rollback

Revert the commits. No stored data changes. A board saved with the new `cooldownSec` keeps the field;
an older build ignores it.
