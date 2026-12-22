# Touch & Engage widgets that work on the glass (2026-12-11)

Branch `claude/touch-widgets-engage`, cut from `origin/master` be4f5a10e. Web only: builder palette,
Properties panel, and four widgets the player draws. No API change, no endpoint, no schema change, no
migration, no environment variable, no new periodic network call. Nothing on the emergency path, auth or
billing changed. Written by Claude Opus 5.5 in Claude Code (workflow subagent). Follows
`docs/handoffs/2026-12-02-touch-from-scratch.md`, "Not fixed (with designs)", item 1 and design step 4.

## Situation

Ten "Touch & interactive" widgets in `apps/web/src/components/widgets/v2/TouchEngageWidgets.tsx` were
pictures: no state, no tap handlers, sample content with no editor (Properties showed the tap-target
icon-colour knobs, which change nothing on them). A builder was promised interactions that did not happen.

## What changed

| Widget | Before | After |
|---|---|---|
| Feedback smileys (`nps-smiley`) | Five faces, taps did nothing. | A tap counts the face on this screen, shows a thank-you (own text, 1–30 s), then the question returns. Editor: question, thank-you, seconds. |
| Trivia (`trivia-game`) | Fixed card, a fake "14" timer and "ROUND 3", no right answer. | Up to four answers and a chosen right one; a tap shows "Correct!" or names the right answer, optionally counts right / wrong on this screen and shows the running score, then resets. Editor: question, answers A–D, right answer, count toggle, seconds. |
| Spin-to-Win (`spin-to-win`) | Wheel spun forever as decoration; "Tap to spin" did nothing; segment angles used the full list while drawing at most eight. | A tap spins (CSS transition, 4 s) and stops on a segment chosen up front by `planSpin`, whose rotation puts that segment's middle under the pointer — the wheel and the announced prize cannot disagree. The prize is shown and counted. Editor: headings, 2–8 slices (label + colour), add / remove. |
| Donation thermometer (`donation-thermometer`) | Hard-coded `$`, a decorative checkerboard drawn as a "QR code". | Display widget: goal, raised, currency (Intl formatting in the screen's language), label, title, optional donors / days left; a real QR only when a donation link is set, otherwise "Give at …". |
| Photo Booth, Visitor Sign-In | In the Touch & interactive row as if they worked. | Not built (see below). Moved by variant into a new "Coming soon" palette row, each tile badged "Coming soon — display only"; Properties shows the same notice instead of tap knobs. Boards that use them render exactly as before (the widget code is untouched). |

Every new string is in en / es / zh under `touchEngage.*`.

### The tally path

The task asked to reuse the Quick Poll tally path. Quick Poll (`QuickPollWidget`, `WidgetRenderer.tsx`)
has **no server path**: it counts in component state, "local to this screen", and its own comment names
the missing `POST /polls/:id/vote`. So these widgets use the same model, in `v2/touchTally.ts`: an
anonymous per-choice count on the screen, no endpoint. One deliberate difference: the count lives in the
module for the life of the player page (keyed by the widget's own question / slices), so it survives the
kiosk's idle return to its start page; Quick Poll's resets. Nothing leaves the screen, and no name or
free text is ever counted. Quick Poll itself was not changed.

If the owner wants counts reported centrally later: the player already ships zone tap analytics
(`dispatchTouchAction` with `zoneId`, `app/player/page.tsx`), but sending visitors' answers off the screen
is a privacy decision, so it was not wired here.

### Taps only where they make sense

Taps count only when the widget is `live` and not a palette thumbnail (`_thumb`): the player and the
builder's Preview. On the builder canvas (`live={false}`) a click selects the zone as before.

## Not built, and why

Photo Booth (camera, storing images) and Visitor Sign-In (personal details, and notifying a host) need
owner decisions on camera use, storage and retention, consent wording and who is notified. No data
collection was built. `v2/touchEngageStatus.ts` lists them; removing an id there puts the tile back under
Touch & interactive.

Still pictures, out of this scope: Language picker, Accessibility tray, Directory search, Wayfinding floor
map (designs in the 2026-12-02 handoff).

## Files

- New: `apps/web/src/components/widgets/v2/{NpsSmileyWidget,TriviaGameWidget,SpinToWinWidget,DonationThermometerWidget}.tsx`,
  `v2/touchTally.ts`, `v2/touchEngageStatus.ts`, `template-builder/TouchEngageEditors.tsx`.
- `v2/TouchEngageWidgets.tsx`: the four old implementations removed and re-exported from the new files, so
  `v2/registry.ts`'s import is unchanged. Registry: two descriptions say "Coming soon", trivia seeds
  `correctIndex: 1` (Mercury), donation seeds `currency: 'USD'`.
- `template-builder/PropertiesPanel.tsx`: the TOUCH_POINT case routes these six variants first (additive).
- `template-builder/widget-catalog.ts` (`COMING_SOON_CATEGORY`, `categoryForVariant`) and
  `VariantPicker.tsx` (row by variant, translated row title, tile badge).
- `apps/web/src/i18n/messages/{en,es,zh}.json`: one new `touchEngage` block, inserted before `touchBuild`.

Existing boards: a trivia board saved on the sample question without a chosen answer plays the sample's
real answer (Mercury); any other saved trivia without one treats answer A as right. Old config keys
(`deck`, `timeSec`, `webhookUrl`, `cooldownHrs`, …) are ignored, as they were.

## Evidence

- `apps/web/src/components/widgets/__tests__/touch-engage-interactive.test.tsx` (21 tests): tally maths;
  each widget's tap → `recordTally` (mocked) with the exact key and choice; thank-you / result / reset
  timing with fake timers; no count on the canvas or a thumbnail; `planSpin` lands the chosen segment
  under the pointer for 2–8 segments, several random values and start angles; money formatting; no fake QR.
- `apps/web/src/components/template-builder/__tests__/touch-engage-builder.test.tsx` (11 tests): the real
  `ContentFields` for each editor writes the fields the widget reads; Coming-soon notice and no icon
  knobs; the mounted real `VariantPicker` shows both pictures only in a badged "Coming soon" row and not
  in Touch & interactive (which does list Feedback Smileys).
- Red by construction, not run on master: the modules and fields both suites import do not exist on `origin/master`.
- Also green: `widget-catalog`, `VariantPicker.discovery`, `VariantPicker.elements`,
  `editability-wave-orphans`, `sports-pack-k12-palette`, `variant-registry-integrity`,
  `widget-discovery-truth`, `touch-widgets`, `variant-fallback-integrity`, `widget-hotspots` (132 tests).
- Gates: web `tsc --noEmit` clean; `check-i18n-parity` OK (8595 keys); `check-inset-serialization` OK;
  `check-taurus-safety` OK (within baseline); `check-scene-css` OK; `check-variant-registry` OK;
  `mobile-perf-guard` OK; `scripts/check-rulebook.cjs` PASS. API not touched.

## Unverified

- Not run in a browser: no Playwright run (the touch e2e spec does not cover these widgets), no WebKit
  pass, no real Taurus / Android screen. The spin uses a CSS `transform` transition and the layouts use
  margins (no flex `gap`, no `inset`, no container units), but the on-glass look is unproven.
- Emoji faces render with the device's emoji font; on a screen without one they may show as boxes (as
  before this change).

## Risk / rollback

Widget-level only. Revert the commit; boards keep their config (new keys are ignored by the old code).
