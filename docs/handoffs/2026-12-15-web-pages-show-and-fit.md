# Web pages show and fit — Google display forms (2026-12-15)

> **Reverted on 2026-12-15 at the owner's request.** The owner reported that Google Sheets on screens was worse after this change than before it. The code described below (`display-url.ts`, `FitWebFrame.tsx`, the `WEB_DISPLAY_FORMS_DISABLED` switch) is no longer on master. This record is kept for the next attempt, which starts from what the owner saw on the glass.

Branch `claude/web-pages-show-and-fit`, cut from `origin/master` at `5dd06e9`. Model: Claude Opus 5.5, Claude Code (cloud session).

## Situation

The owner (2026-12-14) pushed a link-shared Google Sheet to an Android signage panel (our APK, native web overlay, system WebView Chrome 95, a 4K panel whose CSS viewport is narrower than the sheet). It showed "giant", scrolled off to the right, under Google's "Get the app / No thanks" prompt. "By default it should try to fit it to screen."

Cause, measured by the Lead: an Android user agent on `/spreadsheets/d/<id>/edit` gets a 302 to `/htmlview`, Google's mobile page — the app prompt in 25 of 26 loads and an app bar over row 1. Google's `/preview` form of the same sheet has none of that, needs no sign-in or publishing for a link-shared file, and sends no framing headers. The App Library's Google Sheets app made it worse: it rewrote every link to `/pubhtml` (401 unless published) and dropped `gid`.

## What changed, by rule

1. **One pure function**: `apps/web/src/lib/web-content/display-url.ts`.
   - `webDisplayUrl(url)` maps a typed link to its display form:
     - Sheets `/spreadsheets(/u/N)?/d/<id>/<any>` → `https://docs.google.com/spreadsheets/d/<id>/preview`, plus `?gid=` (taken from the query first, then the hash; digits only).
     - Docs `/document/d/<id>/…` → `/preview`.
     - Drive `drive.google.com/file/d/<id>/…` → `/preview`.
     - Slides `/presentation/d/<id>/…` → `/embed?start=true&loop=true&delayms=N`. The operator's own `delayms` is kept when it is 1 s to 1 h; otherwise it is 10 000 ms.
   - The rules hold only for the exact hosts `docs.google.com` / `drive.google.com`, `https:`, no port and no credentials. Everything else comes back byte-identical: lookalikes, `http:`, Forms, folders, `/open?id=`, and non-Google sites.
   - **A published link stays published**: `/d/e/<pubid>/…`, and any `/pub…` / `/pubhtml…` form, even on a normal id. Publishing can reach people a link-share does not, so swapping it for `/preview` could break a sheet that works today.
   - Helpers in the same module:
     - `isGoogleDisplayForm(url)` lists the forms that are framed directly — only the measured ones: Sheets/Docs/Drive `/preview` and Slides `/embed`.
     - `googleFitSource(url)` maps first, then decides.
     - `playDisplayUrl(url)` maps only while the feature is switched on.
     - `fitFrameLayout(zoneW, zoneH)` holds the fit math.
2. **Used at play time on every surface.** The stored URL is never rewritten.
   - URL assets on the player (`apps/web/src/app/player/page.tsx`, iframe branch): the Google branch runs ahead of both the native-overlay placeholder and the proxy.
   - The native overlay target: `displayBlankSignal.ts` `nativeWebsiteTarget` has a new `inPage` input. A URL the page fits itself returns null, so the overlay stays down.
   - WEBPAGE zones (`WidgetRenderer.tsx` `WebpageWidget`). This also covers template slides, which render web content through the WEBPAGE widget; `TemplateSlide.tsx` has no web branch of its own.
   - Website Tabs: the tab URL is mapped for both the native `webTabsShow` payload and the iframe. It is not fitted, because a touch-tabs site area is interactive. The allowlist is still built from the typed URL, and the host is the same.
   - The dashboard's URL-asset preview: the asset detail iframe in `apps/web/src/app/[schoolId]/assets/page.tsx`.
   - The App Library's Google Sheets app (`url-transforms.ts` `toGoogleSheetsEmbedUrl`): an unpublished link → `/preview` with `gid` kept; a published one stays published.
3. **Fitted, direct frame** (`apps/web/src/components/widgets/FitWebFrame.tsx`):
   - The iframe is direct (not the API proxy), with sandbox exactly `allow-scripts allow-popups-to-escape-sandbox` and `referrerPolicy="no-referrer"`.
   - It is laid out at max(1280, zone width) CSS px and scaled down to the zone with a transform — never up — at the zone's full height in virtual px.
   - The zone is measured by `clientWidth`/`clientHeight`, so a parent transform (TemplateScaler) does not change the result. A ResizeObserver tracks changes, with a window-resize fallback.
   - The same `<iframe>` stays mounted from the first paint, so restyling never reloads it.
   - Refresh is unchanged: on the player the `web_refresh_minutes` epoch re-keys the slide, as for the proxied frame. In a WEBPAGE zone, `refreshIntervalMs` re-sets the frame's `src`.
   - The spatial-nav bridge is not attached: no shim is injected into Google's document, and remote control was out of scope.
4. **Kill switch**: `WEB_DISPLAY_FORMS_DISABLED` (`1 | true | yes`, case-insensitive), declared in `apps/api/src/config/env-schema.ts`, with `docs/ENVIRONMENT.md` and `.env.example` regenerated.
   - `resolvePlaybackConfig` adds `playback.webDisplayForms: 'off'` only when the switch is set. When unset the key is absent, so no screen's ETag moves.
   - The player calls `setWebDisplayFormsEnabled(...)` on every manifest apply. The widgets subscribe through `useSyncExternalStore`.
   - Off: today's behaviour exactly. Nothing is mapped and nothing is framed directly — a Google link goes through the proxy, or the APK's native viewer, as typed.
   - Failure direction: open (an unparseable URL is shown as typed).
   - Not covered by the switch, because no manifest reaches them: the dashboard preview, and a Sheets app added from the App Library (add-time).
   - Player rule 21 in `apps/web/src/app/player/CLAUDE.md` records all of this.
5. **Constraints**:
   - No `inset` and no flex `gap` (top/left plus explicit width/height only).
   - No new periodic network call: the request budget is unchanged and its check is green.
   - No new user-facing words; the frame title "Web content" already existed.

## Owner decisions to confirm

- **On an APK, Google display forms take the in-page fitted iframe instead of the native URL overlay.** Showing the sheet needs no on-screen interaction, and the native overlay is a separate top-level WebView that cannot be fitted from the web side. The cost: on an APK, a Google link loses the native viewer's remote-control browsing. Every other URL is unchanged on the native viewer.
- **The 1280 layout width.** Google's grid is ~1234 CSS px. At 1280 it fits with its margin. A 960-wide zone shows it at 0.75 (smallest cell text ~11.4 px — legible on a 55" panel), and a 1920 zone at 1.
- **Slides default 10 s per slide** when the link carries no `delayms`. The App Library's Slides app already writes 5 s, which is kept.
- **Existing App Library Sheets zones** saved with `/d/<id>/pubhtml?widget=true&headers=false` are left alone, because published means published. Those that never worked (an unpublished sheet) still 401. The operator re-adds the sheet and gets `/preview`. A one-off rewrite of that exact signature is possible but would break a sheet that was published and not link-shared. Your call.
- **App Library copy proposal (not shipped):** the Sheets setup steps still say "Publish to web". It still works, but it is no longer needed for a link-shared sheet. Suggested step: "Share → Anyone with the link can view, then paste the link". It needs en/es/zh.

## Measurements

Headless Chromium 1243, user agent `Android 11; T982 … wv … Chrome/95.0.4638.74`, a `sandbox="allow-scripts allow-popups-to-escape-sandbox"` frame on a blank page, 7 s settle. Slides were checked for an advance by comparing screenshots 8 s apart. Sample files are Google's own API-documentation samples (the Slides quickstart deck, the Docs quickstart document, the Sheets "Example Spreadsheet"); no customer file.

How to read the table:
- `status chain` lists the document responses in order.
- No response carried `frame-ancestors`; the only X-Frame-Options was on `/present`.
- Prompt = a visible "Get the app / No thanks / Open in app / Use the app / Not now".
- Each cell reads (count of runs) / (runs).

| Form | Viewport | Runs | Status chain | Prompt | Sign-in | H-scroll | Advances | Notes |
|---|---|---|---|---|---|---|---|---|
| Slides `/edit` | 1920×1080 | 3 | 302 → `/mobilepresent` 403 | 0 | 0 | 0 | 0 | "You need access" in the null-origin frame |
| Slides `/preview` | 1920×1080 | 3 | 200 | 0 | 0 | 0 | **0/3** | static first slide |
| Slides `/embed?start=true&loop=true&delayms=3000` | 1920×1080 | 3 | 200 | 0 | 0 | 0 | **3/3** | full-frame, self-advancing — **chosen** |
| Slides `/embed?…` | 960×540 | 5 | 200 | 0 | 0 | 0 | **5/5** | |
| Slides `/present` | 1920×1080 | 3 | 200, **X-Frame-Options SAMEORIGIN** | — | — | — | 0 | blank: refused framing |
| Docs `/edit` | 1920×1080 | 3 | 302 → `/mobilebasic` 200 | 0 | 0 | 0 | — | |
| Docs `/preview` | 1920×1080 | 3 | 302 → `/mobilebasic` 200 | 0 | 0 | 0 | — | **chosen** (Google picks the page for the UA) |
| Docs `/preview` | 960×540 | 5 | 302 → `/mobilebasic` 200 | 0 | 0 | 0 | — | |
| Docs `/pub` (unpublished) | 1920×1080 | 3 | 401 | — | — | — | — | cookie wall: needs publishing |
| Drive `/file/d/<sheet>/view` | 1920×1080 | 3 | 403 | — | — | — | — | "You need access" |
| Drive `/file/d/<sheet>/preview` | 1920×1080 | 3 | 200 → … → `spreadsheets/d/<id>/preview/sheet` 200 | 0 | 0 | 0 | — | renders — **chosen** |
| Drive `/file/d/<sheet>/preview` | 960×540 | 5 | same | 0 | 0 | 0 | — | |
| Drive `/file/d/<doc>/preview` | 1920×1080 | 3 | 200 | 0 | 0 | 0 | — | "Could not preview the file" for a Docs-native id |
| Sheets `/preview` | 1920×1080 | 3 | 200 → `/preview/sheet?gid=0` 200 | 0 | 0 | 0 | — | the Lead's earlier numbers: 0/10 prompt |
| Sheets `/preview` | 960×540 | 5 | same | 0 | 0 | 0 | — | |

Not measured: a Drive *binary* file (PDF, image or video). I found no public sample in Google's own documentation, so the Drive rule rests on Drive's `/preview` being the same viewer for a Workspace-hosted file. Measure one on the bench before relying on it for PDFs.

## Tests — red on `origin/master`'s code, then green

Each red result was recorded with this branch's tests run against master's code: master files restored by `git stash` of `src/app` and `src/components`, or before the module existed.

| Test | On master | On this branch |
|---|---|---|
| `apps/web/src/lib/web-content/__tests__/display-url.test.ts` | red: suite cannot load (`Cannot find module '../display-url'`) | 48/48 green |
| `apps/web/src/app/player/__tests__/webDisplayFormsNative.test.ts` | 2 of 5 red (a Sheets link and Docs/Drive/Slides links went to the native viewer) | 5/5 green |
| `apps/web/src/components/apps/__tests__/google-sheets-display-form.test.ts` | 4 of 6 red (`/pubhtml`, `gid` dropped, a lookalike host rewritten) | 6/6 green |
| `apps/api/src/screens/playback-config.spec.ts` (new block) | 13 of 32 red (no `webDisplayFormsDisabled`, no `webDisplayForms` key) | 32/32 green |
| `apps/web/tests/e2e/web-display-forms.spec.ts`, chromium | 5 of 8 red | 8/8 green |
| `apps/web/tests/e2e/web-display-forms.spec.ts`, webkit | 5 of 8 red | 8/8 green |

In the e2e spec, the 3 tests that are green on master are the guards for today's behaviour: a non-Google URL is still proxied, the switched-off Sheets link is proxied as typed, and a non-Google URL on an APK still goes to the native viewer. The 5 red ones:
- a Sheets URL asset at 960×540 (frame direct; laid out 1280×720; `scale(0.75)`; box 960×540; neither the page nor the frame scrolls sideways);
- the same at 1920×1080 (1920×1080, no transform);
- the APK case (fitted frame, no `showUrlOverlay` posted);
- a WEBPAGE zone at 50 % × 50 % of a 1920×1080 template (0.75);
- a Website Tabs tab (its frame loads `/preview?gid=7`).

Google is never contacted from the test. Every `https://docs.google.com` / `drive.google.com` request is answered by `tests/e2e/fixtures/google-sheet-standin.html` (a 1234-px table) and recorded. The test checks that the only address requested is `/spreadsheets/d/<id>/preview?gid=7`.

## Numbers per engine

Final run: the prebuilt production server (`next build` → `next start`, the suite's own `webServer`), with the new spec and its neighbours.

| Spec | chromium | webkit |
|---|---|---|
| `web-display-forms.spec.ts` (new) | 8/8 | 8/8 |
| `url-asset-ledfit.spec.ts` | 2/2 | 2/2 |
| `website-tabs.spec.ts` | 4/4 | 4/4 |
| `builder-apps-functional.spec.ts` | 5/5 | 5/5 |
| **Total** | **19/19** | **19/19** |

38 tests, 0 failed, 0 flaky, 4.6 min, 3 workers. WebKit is the Playwright build pinned by the repo, installed for this run; Chromium is the container's build.

Other checks:
- **Web Jest**, one run over the touched directories (`src/lib/web-content src/app/player src/components/widgets src/components/apps`): 247 suites, 4227 tests, all green. Separately, `src/app/[schoolId]/assets`: 127/127.
- **API Jest**: `src/screens/playback-config.spec.ts` + `src/config`: 60/60.
- **Typecheck**: web `tsc --noEmit` exit 0; API `tsc --noEmit -p tsconfig.build.json` exit 0.
- **Guards**, all exit 0:
  - `check-taurus-safety` — within baseline;
  - `check-inset-serialization` — 0 landmines, none of the conservative flags in touched files;
  - `check-scene-css`, `check-widget-truth`, `check-mobile-perf`;
  - `check-request-budget` and its `--self-test`;
  - `check-i18n-parity` (9116 keys);
  - `generate-env-docs --check`, `check-env-declared` (0 errors);
  - `scripts/check-rulebook.cjs`.
- **ESLint**: no new findings. `page.tsx` 339/339, `WidgetRenderer.tsx` 115/115, assets page 60/60 and `WebsiteTabsWidget.tsx` 6/6 — the same counts as master, all pre-existing. The new files are clean.

## Not done / follow-ups

- Hardware: not on glass. The APK path is proven in the browser with the native channel simulated; a bench panel (the T982 / WebView 95 class) should confirm that the fitted frame paints and that Google's `/preview` behaves the same inside the real WebView. **Unverified on hardware.**
- iCloud (Numbers/Pages/Keynote), OneDrive, Canva and similar: not mapped. `webDisplayUrl` is the place to add each, measured the same way.
- Remote-control browsing inside a Google frame: none (no shim). That belongs to the separate remote-OK work.

## Rollback

Set `WEB_DISPLAY_FORMS_DISABLED=1` on the API (screens return to today's path on their next manifest poll after the restart), or revert the merge. There is no schema change, no stored data change and no migration.
