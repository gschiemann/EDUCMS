# The remote's OK presses buttons on web pages — handoff (2026-12-15)

Branch `claude/remote-ok-presses-page-buttons`, cut from `origin/master` at `5dd06e9`. Code and tests only: no tag, no release, no pull request. An APK release needs the hardware qualification and the owner's go.

## Situation

The owner (2026-12-14): a web page on a screen showed a "Get the app / No thanks" prompt; "you use the remote control, you browse, it moves the cursor over to No thanks. But when you click OK, nothing ever happens." And: "the remote control is not accepting when you hit OK on a button." They want web pages on our screens to be better than anyone else's, and asked for "some way of it fitting to screen".

The device class: a 55-inch Android signage panel (Android 11, system WebView Chrome 95).

## Why OK did nothing

"No thanks" is a `span[role=button][tabindex=0]` with keypress and touch listeners and no click or mouse listener. Both shims handled OK the same way: on the keydown they called `el.click()`, then `preventDefault()` (and, in the APK, `stopPropagation()`). A cancelled keydown makes the browser skip the keypress, which is the only event that control listens to, and the click is ignored. The Lead measured this on the real prompt (headless Chromium, TV user agent): a trusted Enter or a synthetic keypress at the element dismisses it; a click, synthetic mouse events or keydown + keyup with no keypress do not.

The harness found two more defects in the old code: OK on a checkbox never toggled it (the old shim skipped every `input`) and, inside a form, submitted the form instead; and OK on a select dispatched a synthetic click at it.

## What Chromium (WebView 95) does with the remote's OK

Read from Chromium tag `95.0.4638.74` (googlesource), the version that matches system WebView 95:

1. `android_webview/java/src/org/chromium/android_webview/AwContents.java` lines 3998–4013 (`AwViewMethodsImpl.dispatchKeyEvent`): a D-pad key (`isDpadEvent`, which includes `KEYCODE_DPAD_CENTER`, lines 3820–3823) switches Blink's spatial navigation setting on, then forwards the event to `mWebContents.getEventForwarder().dispatchKeyEvent(event)`.
2. `content/public/android/java/src/org/chromium/content/browser/input/ImeAdapterImpl.java` lines 881–905 (`sendKeyEvent`): `ACTION_DOWN` becomes `EventType.KEY_DOWN` (the combined key-down, not `RAW_KEY_DOWN`), sent with `event.getKeyCode()` and `event.getUnicodeChar()`.
3. `content/browser/android/ime_adapter_android.cc` lines 251–269 (`SendKeyEvent`) builds the `NativeWebKeyboardEvent` and sends it to the renderer.
4. `content/browser/renderer_host/input/web_input_event_builders_android.cc` lines 93–108 (`WebKeyboardEventBuilder::Build`): `windows_key_code = KeyboardCodeFromAndroidKeyCode(keycode)`; and when that code is `VKEY_RETURN`, the event's text is forced to `'\r'` ("We need to treat the enter key as a key press of character \r").
5. `ui/events/keycodes/keyboard_code_conversion_android.cc` lines 544–546: `AKEYCODE_DPAD_CENTER` and `AKEYCODE_ENTER` both map to `VKEY_RETURN` (13); lines 92–93: `AKEYCODE_DPAD_CENTER` maps to `DomKey::ENTER`; lines 511–533: a non-zero unicode `'\n'` (ENTER) is read as `'\r'`, and a zero unicode character (DPAD_CENTER) takes the DOM key from the key code.
6. `third_party/blink/renderer/core/input/keyboard_event_manager.cc` lines 289–307: a `kKeyDown` is dispatched to the page as a keydown and, if the page cancels it, handling stops there; lines 317–318: a `kRawKeyDown` stops after the keydown; lines 337–345: otherwise a keypress (`kChar`) is dispatched with the event's text — `'\r'`, charCode 13.
7. `third_party/blink/renderer/core/page/spatial_navigation_controller.cc` lines 197–230 (`HandleEnterKeyboardEvent`): Blink's own spatial navigation adds a simulated click on Enter keyup only under the `FocuslessSpatialNavigation` runtime feature (off by default) and only when both the keydown and the keypress reached it — so it does not add a second activation here.

**Finding:** on WebView 95, DPAD_CENTER reaches the page as keydown `key "Enter"`, `keyCode 13`, followed by a trusted keypress with `charCode 13`, exactly like KEYCODE_ENTER — unless the keydown is cancelled (the old shims' cancel was what removed it) or focus moved to another frame during the keydown. The design does not depend on this: it works whether or not a trusted keypress follows, and also when an OEM WebView leaks key code 23 or 66 with no DOM key.

## The design — one OK behaviour in both shims

One ES5 source, the OK core `vosOk`, sits byte-for-byte in both shims: the APK's website overlay (`apps/player/app/src/main/java/com/educms/player/SpatialNavigation.kt`, raw string `SHIM_JS`) and the web player's proxied pages (`apps/api/src/proxy/spatial-nav-shim.ts`, `REMOTE_OK_CORE_JS`). The text between `/*VOS-REMOTE-OK-CORE:BEGIN*/` and `END` is compared line for line by `spatial-nav-shim.spec.ts` (API Jest) and `SpatialNavigationScriptTest` (JVM).

- **The page's own key handling runs first.** A real OK keydown on a page control is never cancelled. Only trusted key events count; a page dispatching its own Enter keydown activates nothing.
- **Keypress when the browser sent none.** One task after the keydown, if no trusted keypress followed and nothing shows the page handled the key, one synthetic keypress (`key "Enter"`, keyCode / which / charCode 13; 32 for Space) goes to the focused element. Only for non-native elements.
- **Click as the last resort.** At keyup (or 800 ms after the keydown if no keyup arrives), `el.click()` only when nothing shows the page handled the key.
- **"Handled" means any of:** the keydown, keypress (trusted or ours) or keyup was default-prevented; its propagation was stopped before our window bubble listener (re-added at each OK so it stays last); a DOM change made while the page's handlers ran (child list, text, or an attribute other than class / style / data-*, which focus-visible helpers change on every keydown; our own nodes excluded; records gathered only inside the page's handlers, so a ticking clock elsewhere does not count); the element removed; focus moved; a click already dispatched (the browser's own activation or the page's); navigation started (`beforeunload` / `pagehide`, or `location.href` changed).
- **Native controls.** Links, buttons, input buttons and summary take the browser's own activation; a click is added only if none happened (the no-keypress form on a button, an OEM code). Checkbox / radio: the one cancelled OK keydown — Enter on a checkbox submits its form — and one click toggles it once. Select and every text field are left to the browser entirely.
- **OK forwarded by the parent page** (the proxy's `activate` command — the parent had focus, so no key reached the frame): native controls get one click; other elements get synthetic keydown / keypress / keyup with the same evidence rules, then a click only if nothing handled them.
- **The OK key set** is the player's own `isRemoteOkKey` (`apps/web/src/app/player/remoteConfirm.ts`): Enter, NumpadEnter, Select, Accept, Space, Spacebar, and the key-less codes 13 / 23 / 66 (66, Android KEYCODE_ENTER, was added to `isRemoteOkKey`). The parent bridge (`webpage-spatial-nav.ts`) now forwards OK through `commandForKeyEvent`, which uses it. A Jest test pins the core's set to the same table.

Why not just stop cancelling the keydown: a click-only `div[tabindex]` then gets nothing (no keyboard behaviour at all); why not always add the keypress and the click: the common accessible pattern (click and an Enter keydown handler both running the action) would fire twice. The evidence test is what lets both work. Its known limit: a page whose Enter handler acts with no visible sign (no DOM change, no preventDefault, nothing above) gets our fallback click too — two activations. None of the fixtures does that, and the accessible components we know of call `preventDefault` or change the DOM.

## D-pad scroll (website overlay)

When no focusable element lies in the pressed direction, the shim scrolls instead: the focused element's own scroll ancestors first, else the largest scroller that can move that way across the document and its same-origin iframes (three deep), 60 % of its visible size, smooth. The arrow is cancelled only when focus moved or something scrolled.

## Fit to width (website overlay)

Per same-origin document: the ratio of visible width to content width for the document itself and for each horizontal scroller at least half the screen wide; the smallest ratio sets the document's CSS `zoom`. Never up; never below 0.5; a scroller that needs more than 2x (a carousel) is left alone; nothing under 2 %. Measured at injection and once 1.2 s later (late layout), each time from the current zoom. `window.__vosFit = { scale, frames, passes }` and a `eduCmsSpatialNav fit pass=… scale=… frames=…` logcat line (`UrlOverlayWeb`) say what happened.

**Kill switch** (the vendor-backlight pattern): `PLAYER_WEBPAGE_FIT` on the API (`off` / `0` / `false` / `no` / `-all` fleet-wide, `-<screen uuid>` per screen; a positive token or a typo changes nothing) → the manifest's `display.webpageFit: false`, only for a screen it names, so no other screen's ETag moves (`apps/api/src/display/webpage-fit-flag.ts`, `display-manifest.ts`, `packages/api-types` `DisplayManifestBlock.webpageFit`) → `DisplayConfig.webpageFitDisabled` → `SpatialNavigation.script(fitEnabled = false)`, which flips the one `FIT_ON` literal so the fit code never runs: today's page exactly. Failure direction: an unreadable config leaves the fit on — it can only shrink a page that overflows, never hide content. Declared in `env-schema.ts`; `docs/ENVIRONMENT.md` and `.env.example` regenerated.

## Tests — red on master, then green

`apps/web/tests/e2e/remote-ok-page-controls.spec.ts` — runs in the existing sharded e2e job of `ci.yml` (both projects; the listing floor counts it). It extracts `SHIM_JS` from the Kotlin file at test time and imports `buildSpatialNavShim`. The proxy shim runs in a child iframe, armed and driven by a parent page as on a display surface. Key forms: `page.keyboard` (both engines); and in Chromium through the DevTools protocol — `keyDown` with `key "Enter"`, keyCode 13, native code 23 and text `"\r"` (what WebView 95 sends for DPAD_CENTER), the same as `rawKeyDown` (no keypress), and `rawKeyDown` with `key "Unidentified"`, keyCode 23 (an OEM leak); plus the parent-forwarded `activate`. Fixtures, each asserting exactly one activation: the keypress-only `span[role=button]` (the Google case, and the prompt hides), a click-only `div[tabindex]`, a `div[role=button]` with click and an Enter keydown handler and no `preventDefault`, a native button, a link, a checkbox (toggles once, the form is not submitted), a select (nothing added, the keydown not cancelled) and a text input (OK untouched, typing works). Also: page-dispatched keys activate nothing; D-pad scroll of a scroller beside a toolbar and of a sheet viewport inside a same-origin iframe (down and right); fit of a 1234-px table on a 960-px viewport (0.778, expected 960/1234 ≈ 0.78), the same table inside a horizontal scroller, a sheet inside a same-origin iframe (fitted inside the frame), a page that fits (no change), and the kill switch (no change).

| Run (this container) | Chromium | WebKit |
|---|---|---|
| origin/master's two shims | 41 failed, 40 passed (of 81) | 18 failed, 15 passed, 48 skipped |
| this branch | 81 passed | 33 passed, 48 skipped |

WebKit skips the 48 DevTools-protocol cases (WebKit has no raw key API; every target engine is Chromium). On master every Google case fails in both shims and every key form, in both engines; so do the checkbox, the select, the page-dispatched keys, the proxy's double activation on the accessible pattern, scroll and fit.

Other suites (this branch): API Jest `src/proxy` + `webpage-fit-flag.spec.ts` 208 passed, 3 skipped (pre-existing skips); `display-manifest.spec.ts` 53 passed (3 new for the switch); web Jest `spatial-nav-protocol.test.ts` + `remoteConfirm.test.ts` 43 passed. JVM: `SpatialNavigationScriptTest` (the fit flag appears once and the switch flips only it; the fit runs only behind it; the core is present once, installed, and the shim's own key listener never clicks; the core matches the proxy's copy; ES5) and `DisplayConfigWebpageFitTest` (exactly `false` switches it off; anything else does not; the key changes nothing else). The new JVM and Jest suites fail on master by construction (`SpatialNavigation.script`, `FIT_ON_TOKEN`, `webpageFitDisabled`, `REMOTE_OK_CORE_JS`, `webpageFitFlagFor` and `commandForKeyEvent` do not exist there). Full player unit suite on this branch: 1,747 tests, 0 failures.

Guards: `generate-env-docs --check` ok after regenerating; `check-env-declared` 0 errors; `check-rulebook` pass; `check-i18n-parity` ok (no new words); `check-inset-serialization` clean (no style added); `check-apk-versions` ok, also with `--base origin/master` — **no version bump is needed**: only a change under `apps/player/manager` demands one on a non-release PR; the unit version moves at release time.

## What could not be run here

- **No hardware.** Nothing here is a fleet claim; no hardware class is qualified.
- WebKit ran here only after installing its system libraries into this container; CI runs both engines as usual.
- JVM tests DID run here: an Android SDK (platform 34) was installed into a scratch directory and Gradle resolved through a Maven Central mirror via an init script outside the repository (Maven Central answered 429). `:app:testDebugUnitTest` in full: 166 classes, 1,747 tests, 0 failures, 2 skipped (pre-existing assumptions). `lintDebug` was not run here; CI runs both in `android-player-apk.yml`. The container needed `LC_ALL=C.UTF-8` (a test class name holds "—").

## What the bench check on the real panel must confirm before an APK release

On the 55-inch Android 11 panel (system WebView 95), with the overlay showing a URL slide:

1. **OK on Google's "Get the app / No thanks"**: move to "No thanks", press OK once — the prompt goes away. Also "Use the app" does what it says, once.
2. **OK on a native button and a link**: one press, one action (watch for a double navigation or a double submit).
3. **OK on a custom control** of a real site (a menu toggle, an accordion): opens once, not open-then-closed.
4. **Checkbox / select / text field**: OK toggles a checkbox once; OK on a select does whatever WebView 95 does natively (record it); a text field still types and its Enter still submits.
5. **D-pad scroll**: on a page with a scroll area and no links below, Down / Up scroll it; on a spreadsheet view, Down and Right move the sheet.
6. **Fit**: a wide sheet fits the width; text stays readable (not below half size); a normal page is unchanged. Then set `PLAYER_WEBPAGE_FIT=-<that screen's uuid>`, let the manifest refresh, reload the page: unchanged from today.
7. **logcat** (`UrlOverlayWeb`): the `eduCmsSpatialNav key=…` lines show what the remote sends for OK (key / code) — confirm keyCode 13 and that no `fit pass` line appears with the switch off.
8. An OK the page does not cancel now returns to Android as an unhandled key; `MainActivity.onKeyDown` passes DPAD_CENTER / ENTER to `super`, which does nothing with them — confirm no native surface reacts to OK while the overlay is up.

## Files

- `apps/player/app/src/main/java/com/educms/player/SpatialNavigation.kt` — the shim (OK core, scroll, fit, `script(fitEnabled)`); `inject` reads the switch itself, so `MainActivity` is unchanged.
- `apps/player/app/src/main/java/com/educms/player/display/DisplayConfig.kt` — `webpageFitDisabled`.
- `apps/api/src/proxy/spatial-nav-shim.ts` — `REMOTE_OK_CORE_JS`, installed gated on `arm`; in-frame OK and `activate` go through it.
- `apps/api/src/display/webpage-fit-flag.ts`, `display-manifest.ts`, `apps/api/src/config/env-schema.ts`, `packages/api-types/src/display-control.ts`, `docs/ENVIRONMENT.md`, `.env.example`.
- `apps/web/src/components/widgets/webpage-spatial-nav.ts` (`commandForKeyEvent`), `apps/web/src/app/player/remoteConfirm.ts` (66).
- Tests: the e2e spec above, `apps/api/src/proxy/spatial-nav-shim.spec.ts`, `apps/api/src/display/webpage-fit-flag.spec.ts`, `display-manifest.spec.ts`, `spatial-nav-protocol.test.ts`, `remoteConfirm.test.ts`, `SpatialNavigationScriptTest.kt`, `DisplayConfigWebpageFitTest.kt`.
- `apps/player/CLAUDE.md` — a short section with the rules.
- Not touched: `display-url`, the player's `page.tsx`, `WidgetRenderer` (another builder's area).
